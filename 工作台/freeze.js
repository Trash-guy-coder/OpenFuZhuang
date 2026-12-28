'use strict';
// 历史冻结与独立测款导出：按预测时刻先筛可见事件，再重建索引、配款、标签与款图，
// 将预测输入与事后结果严格隔离，并保证相同输入可重放、新补录不覆盖旧冻结。
function makeFreeze(db,cat,engine,registry,metrics,{fflate,sha}){
  const {assert,plain}=cat;
  const cmp=(a,b)=>a<b?-1:a>b?1:0;
  const ISO_OFFSET=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
  function parseInstant(value,label){
    assert(typeof value==='string'&&ISO_OFFSET.test(value.trim()),label+' 须为带时区偏移或 Z 的完整 ISO 时刻。');
    const iso=value.trim(),day=iso.slice(0,10),local=Date.parse(day+'T00:00:00Z');
    const offset=iso.match(/[+-](\d\d):(\d\d)$/);
    assert(Number.isFinite(local)&&new Date(local).toISOString().slice(0,10)===day&&+iso.slice(11,13)<24&&
      (!offset||+offset[2]<60&&+offset[1]*60+ +offset[2]<=840),label+' 本地日期、时钟或时区偏移无效。');
    const ms=Date.parse(iso);
    assert(Number.isFinite(ms),label+' 时间戳无效：'+value);
    return ms;
  }
  const {rowEventTime}=registry;
  const afterCutoff=(raw,cutoffDay,cutoffStamp)=>!!raw&&(raw.length>10?raw>cutoffStamp:raw>cutoffDay);
  function buildVisibleBook(book,cutoffMs,cutoffDay,cutoffStamp,exclusions,visibleBatches,excludedBatches,dayZone=null){
    const journal=Array.isArray(book.journal)?book.journal:[];
    const ordered=journal.map((ev,order)=>({ev,order})).sort((a,b)=>{
      const ta=Date.parse(a.ev?.meta?.at||''),tb=Date.parse(b.ev?.meta?.at||'');
      if(Number.isFinite(ta)&&Number.isFinite(tb)&&ta!==tb)return ta-tb;
      return a.order-b.order;
    });
    const frozen=registry.empty(book.scope);
    const knownStyles=new Set();
    for(const {ev} of ordered){
      const meta=ev.meta||{};
      const availMs=typeof meta.at==='string'?Date.parse(meta.at):NaN;
      if(!Number.isFinite(availMs)){
        excludedBatches.push({id:meta.id||'unknown',day:meta.day||null,firstAvailableAt:null,
          reason:'首次可用时间不明，无法证明预测时刻前可见'});
        for(const r of ev.rows||[])exclusions.push({ref:r.id,table:r.table,batch:meta.id||'unknown',
          businessDay:rowEventTime(r)?.slice(0,10)||null,observationDay:r.values?.观察日||null,firstAvailableAt:null,
          reason:'首次可用时间不明，无法证明预测时刻前可见'});
        continue;
      }
      if(availMs>cutoffMs||dayZone&&metrics.instantToDay(availMs,dayZone)>cutoffDay){
        excludedBatches.push({id:meta.id,day:meta.day||null,firstAvailableAt:meta.at,
          reason:'批次首次可用时间晚于预测时刻'});
        for(const r of ev.rows||[])exclusions.push({ref:r.id,table:r.table,batch:meta.id,
          businessDay:rowEventTime(r)?.slice(0,10)||null,observationDay:r.values?.观察日||null,firstAvailableAt:meta.at,
          reason:'首次可用时间晚于预测时刻'});
        continue;
      }
      const keptRows=[];
      for(const r of ev.rows||[]){
        const evTime=rowEventTime(r),obsDay=r.values?.观察日||null;
        if(afterCutoff(evTime,cutoffDay,cutoffStamp)||(obsDay&&obsDay>cutoffDay)){
          exclusions.push({ref:r.id,table:r.table,batch:meta.id,businessDay:evTime?.slice(0,10)||null,observationDay:obsDay,
            firstAvailableAt:meta.at,reason:'业务发生、生效或观察时间晚于预测时刻'});
          continue;
        }
        keptRows.push(structuredClone(r));
        if(r.table==='B02'||r.table==='D05')knownStyles.add(r.values.款号);
      }
      const keptPhotos=(ev.photos||[]).filter(p=>knownStyles.has(p.style)).map(p=>structuredClone(p));
      const keptMarks=[];
      for(const raw of ev.marks||[]){
        if(!knownStyles.has(raw.style))continue;
        const m=structuredClone(raw);
        // 旧库无标签行证据。若同批有被截断的行，无法核准标签的可见性。
        const visible=x=>!afterCutoff(x.time,cutoffDay,cutoffStamp)&&!(x.obs&&x.obs>cutoffDay);
        const clipped=k=>m.proof?m.proof[k].some(x=>!visible(x)):keptRows.length!==(ev.rows||[]).length;
        if(clipped('role')){
          if(m.role?.source!=='原表'||!m.proof?.role.some(visible))delete m.role;
          if(m.proof)m.proof.role=m.proof.role.filter(visible);
        }
        if(clipped('features')){
          // 每个已确认的原表特征分别取当时证据。人工合并、异色冲突等不能按词拆分。
          const source=m.features?.source==='原表'&&m.proof?.features.every(x=>Array.isArray(x.labels));
          if(m.proof)m.proof.features=m.proof.features.filter(visible);
          if(source){
            const labels=new Set(m.proof.features.flatMap(x=>x.labels));
            m.features.value=m.features.value.filter(k=>labels.has(k));
            if(!m.features.value.length)delete m.features;
          }else delete m.features;
          delete m.hold;delete m.empty;delete m.colors;delete m.review;
        }
        if(m.role||m.features||m.review||m.hold||m.empty)keptMarks.push(m);
      }
      const keptRules=(ev.rules||[]).map(x=>structuredClone(x));
      const filteredMeta={...structuredClone(meta),stats:{...meta.stats,tagChanges:keptMarks.length}};
      if(filteredMeta.saleReviews)filteredMeta.saleReviews=filteredMeta.saleReviews.filter(x=>x.day<=cutoffDay);
      registry.replay(frozen,{meta:filteredMeta,rows:keptRows,photos:keptPhotos,rules:keptRules,marks:keptMarks},{freezeReplay:true});
      visibleBatches.push({
        id:meta.id,day:meta.day,firstAvailableAt:meta.at,
        sources:(meta.sources||[]).map(s=>({part:s.part,table:s.table,sha256:s.sha256})).sort((a,b)=>cmp(a.part,b.part))
      });
    }
    // 只在重放后按查询日剔除，不能让更早的同键答复重新生效。
    for(const [key,r] of frozen.rows)if(r.table==='C02'&&r.values.失效日&&r.values.失效日<=cutoffDay){
      frozen.rows.delete(key);
      exclusions.push({ref:r.id,table:r.table,batch:r.id.split('/')[0],reason:'答复已失效'});
    }
    registry.rebuild(frozen,{asOfDay:cutoffDay});
    return frozen;
  }
  function cardFeatureState(card,book){
    const marks=card.labels||book.styleTags.get(card.no)||null;
    const rawFeatures=marks?.features?.value||[];
    const featureSource=marks?.features?.source||'';
    const synthetic={款号:card.no,款式特征:rawFeatures,特征来源:featureSource,
      特征待核:!!marks?.hold,特征待核原因:marks?.hold?.reason,特征留空:!!marks?.empty};
    const fv=cat.tags.featureVector(synthetic);
    return {
      designFeatures:rawFeatures.slice(),
      designFeatureVector:fv.vector,
      designFeatureStatus:fv.status,
      designFeatureSource:featureSource||null,
      designFeatureBatch:marks?.featureBatch||marks?.features?.batch||null,
      designFeatureReason:fv.reason||null,
      styleRole:marks?.role?.value||null,
      styleRoleSource:marks?.role?.source||null,
      styleRoleBatch:marks?.role?.batch||null
    };
  }
  function canonicalIdentityMap(frozen){
    const styles=[...frozen.cards.values()].sort((a,b)=>cmp(a.no,b.no)).map(c=>({
      style:c.no,
      skus:c.skus.map(r=>({sku:r.values.SKU编码,color:r.values.颜色||'',size:r.values.尺码||'',proof:r.id}))
        .sort((a,b)=>cmp(a.sku,b.sku))
    }));
    const periods=[];
    for(const r of frozen.rows.values()){
      if(r.table==='B01')periods.push({source:r.values.来源,shop:r.values.店铺||'',code:r.values.来源编号,
        style:r.values.款号,from:r.values.生效日,to:r.values.失效日||null,proof:r.id});
    }
    periods.sort((a,b)=>cmp(a.source,b.source)||cmp(a.shop,b.shop)||cmp(a.code,b.code)||cmp(a.from,b.from));
    const aliases=[...frozen.aliases.values()].map(a=>({id:a.id,style:a.style,from:a.from||null,to:a.to||null,proof:a.proof}))
      .sort((a,b)=>cmp(JSON.stringify(a.id),JSON.stringify(b.id))||cmp(a.from||'',b.from||''));
    const rules=[...frozen.rules.values()].map(x=>({table:x.table,head:x.head,map:x.map,photos:x.photos}))
      .sort((a,b)=>cmp(a.table,b.table)||cmp(a.head,b.head));
    return {styles,periods,aliases,rules};
  }
  function modelUse(spec){
    const purpose=spec.imagePurpose??'训练';
    assert(['本机识别','外部模型','训练','公开展示'].includes(purpose),'请明确测款图片用途。');
    return purpose;
  }
  function buildPredictionSamples(frozen,{scope,asOf,asOfDay,timeZone,ruleVersion,imagePurpose,current}){
    const rights=cat.tags.rightsIndex(frozen.rows.values()),now=cat.tags.rightsIndex(current.rows.values());
    const reviews=new Map();
    for(const item of frozen.featureReviews.values()){
      if(!reviews.has(item.style))reviews.set(item.style,[]);
      reviews.get(item.style).push(item);
    }
    const inputs=[],reconciliation=[];
    const cards=[...frozen.cards.values()].sort((a,b)=>cmp(a.no,b.no));
    for(const c of cards){
      const tagState=cardFeatureState(c,frozen);
      const colors=[...new Set(c.skus.map(r=>r.values.颜色).filter(Boolean))].sort(cmp);
      const sizes=[...new Set(c.skus.map(r=>r.values.尺码).filter(Boolean))].sort(cmp);
      const photoHashes=[],expiry=[];
      for(const p of c.images){
        const then=rights(p.hash,c.no,asOfDay),grant=now(p.hash,c.no);
        if(!cat.tags.permitted(then,imagePurpose,asOfDay)||!cat.tags.permitted(grant,imagePurpose))continue;
        photoHashes.push(p.hash);expiry.push(grant.until);
      }
      photoHashes.sort(cmp);
      const history=reviews.get(c.no)||[];
      if(history.some(x=>x.batch===tagState.designFeatureBatch&&!x.evidence.hashes.every(h=>photoHashes.includes(h)))){
        tagState.designFeatureVector=null;tagState.designFeatures=[];tagState.designFeatureStatus='hold';
        tagState.designFeatureReason='图像衍生特征用途待核';
      }
      const preCutoffReviews=c.refs.filter(r=>r.table==='D01').map(r=>({
        ref:r.id,version:r.values.版次||null,time:r.values.评审时间||null,
        stage:r.values.评审阶段||null,result:r.values.结果||null
      })).sort((a,b)=>cmp(a.time||'',b.time||'')||cmp(a.ref,b.ref));
      const reviewEvidence=history.filter(x=>
        tagState.designFeatureStatus==='confirmed'&&x.evidence.hashes.every(h=>photoHashes.includes(h))).map(x=>({
        batch:x.batch,day:x.day,model:x.evidence.model,suggested:x.evidence.suggested,
        final:x.evidence.final,verdict:cat.tags.verdict(x.evidence,x.evidence.final),hashes:x.evidence.hashes
      })).sort((a,b)=>cmp(a.batch,b.batch));
      const exclusionReasons=[];
      if(!tagState.designFeatureVector)exclusionReasons.push(tagState.designFeatureReason||'未确认设计特征');
      const modelingEligible=tagState.designFeatureVector!==null;
      const sample={
        scope,style:c.no,name:c.name||'',asOf,asOfDay,timeZone,ruleVersion,
        sampleWeight:1,sampleCount:1,
        skuCount:c.skus.length,colorCount:colors.length,colors,sizes,
        photoCount:photoHashes.length,photoHashes,imagePurpose,photoUseUntil:expiry.sort()[0]||null,
        reviewCountAtCutoff:preCutoffReviews.length,
        preCutoffReviews,
        styleRole:tagState.styleRole,
        styleRoleSource:tagState.styleRoleSource,
        styleRoleBatch:tagState.styleRoleBatch,
        designFeatures:tagState.designFeatures,
        designFeatureVector:tagState.designFeatureVector,
        designFeatureStatus:tagState.designFeatureStatus,
        designFeatureSource:tagState.designFeatureSource,
        designFeatureBatch:tagState.designFeatureBatch,
        designFeatureReason:tagState.designFeatureReason,
        featureReviewEvidence:reviewEvidence,
        modelingEligible
      };
      inputs.push(sample);
      reconciliation.push({
        scope,style:c.no,asOf,asOfDay,ruleVersion,
        inPredictionInputs:true,modelingEligible,
        designFeatureStatus:tagState.designFeatureStatus,
        designFeatureVector:tagState.designFeatureVector,
        styleRole:tagState.styleRole,
        skuCount:c.skus.length,photoCount:photoHashes.length,withheldPhotos:c.images.length-photoHashes.length,
        exclusionReasons
      });
    }
    return {inputs,reconciliation};
  }
  async function freezeAt(book,spec){
    assert(book&&book.scope,'请提供有效的品牌款式库。');
    assert(plain(spec),'请提供完整的冻结导出参数。');
    const scope=spec.scope||book.scope;
    assert(scope===book.scope,'冻结导出品牌代号与款式库不一致。');
    const timeZone=metrics.resolveTimeZone(spec.timeZone);
    const asOfMs=parseInstant(spec.asOf,'预测时刻 asOf');
    const asOf=new Date(asOfMs).toISOString();
    const asOfDay=metrics.instantToDay(asOfMs,timeZone);
    const asOfStamp=metrics.instantToStamp(asOfMs,timeZone);
    const ruleVersion=String(spec.ruleVersion||db.version);
    assert(ruleVersion.trim().length>0,'请提供规则版本 ruleVersion。');
    const exportAt=typeof spec.exportAt==='string'?spec.exportAt:new Date().toISOString();
    const visibleBatches=[],excludedBatches=[],exclusions=[];
    const frozenBook=buildVisibleBook(book,asOfMs,asOfDay,asOfStamp,exclusions,visibleBatches,excludedBatches);
    exclusions.sort((a,b)=>cmp(a.batch||'',b.batch||'')||cmp(a.ref||'',b.ref||''));
    excludedBatches.sort((a,b)=>cmp(a.id||'',b.id||''));
    const identityMap=canonicalIdentityMap(frozenBook);
    const {inputs,reconciliation}=buildPredictionSamples(frozenBook,{scope,asOf,asOfDay,timeZone,ruleVersion,imagePurpose:modelUse(spec),current:book});
    const boundRows=[...frozenBook.rows.values()].map(r=>({
      ref:r.id,table:r.table,style:r.table==='B02'||r.table==='D05'?r.values.款号:(r.link?.款号||null),
      basis:r.link?.依据||r.unbound||null,proof:r.link?.对照||null
    })).sort((a,b)=>cmp(a.ref,b.ref));
    // contentHash 仅对预测时刻可见的确定性业务内容签名，忽略导出时间、文件路径及未来批次排除列表。
    const canonicalPayload={
      format:'openfuzhuang-frozen-dataset/1',
      scope,asOf,asOfDay,timeZone,ruleVersion,
      visibleBatches,identityMap,boundRows,
      predictionInputs:inputs,reconciliation
    };
    const contentHash=await sha(new TextEncoder().encode(JSON.stringify(canonicalPayload)));
    const auditHash=await sha(new TextEncoder().encode(JSON.stringify({contentHash,excludedBatches,exclusions})));
    let outcomes=null,outcomesHash=null,outcomeRules=null,unassignedDiscrepancies=[];
    if(spec.outcomeAsOf){
      const outMs=parseInstant(spec.outcomeAsOf,'事后观察截止时刻 outcomeAsOf');
      assert(outMs>=asOfMs,'事后观察截止时刻不能早于预测时刻。');
      const outDay=metrics.instantToDay(outMs,timeZone);
      const outStamp=metrics.instantToStamp(outMs,timeZone);
      const outExcl=[],outVis=[],outExBat=[];
      const outcomeBook=buildVisibleBook(book,outMs,outDay,outStamp,outExcl,outVis,outExBat);
      const expectedSkusByStyle=new Map(),skuFirstSeen=new Map();
      for(const [key,r] of outcomeBook.rows)if(r.table==='B02'){
        const at=outcomeBook.firstSeen.get(key)?.at;
        if(at)skuFirstSeen.set(r.values.SKU编码,metrics.instantToDay(Date.parse(at),timeZone));
      }
      outcomeRules=structuredClone(Object.fromEntries(['targetBasis','channel','channelByShop','shopCalendar','skuPeriods','erpRanges',
        'returnBasis','inventoryCoverage','presaleProof','actualSellableDays','plannedLaunchDays','coverageStart','requireCompleteSkus',
        'fulfillmentWarehouses','refundBackfillCutoff'].filter(k=>spec[k]!=null).map(k=>[k,spec[k]])));
      for(const c of outcomeBook.cards.values())expectedSkusByStyle.set(c.no,c.skus.map(r=>r.values.SKU编码));
      let allOutcomeRows=[...outcomeBook.rows.values()];
      const refundDay=spec.refundBackfillCutoff;
      if(refundDay&&refundDay<outDay){
        // 回补截止还要限制“首次可用”及同键替换，不把后来补录的旧观察日带回去。
        const earlier=buildVisibleBook(book,outMs,refundDay,refundDay+' 23:59:59',[],[],[],timeZone);
        allOutcomeRows=allOutcomeRows.filter(r=>r.table!=='C01')
          .concat([...earlier.rows.values()].filter(r=>r.table==='C01'));
      }
      outcomes=metrics.computeOutcomes(inputs.map(s=>s.style),allOutcomeRows,{
        ...outcomeRules,skuFirstSeen,onUnassigned:items=>{unassignedDiscrepancies=items},
        saleReviews:outcomeBook.events.flatMap(e=>(e.saleReviews||[]).map(r=>({...r,batch:e.id}))),
        timeZone,outcomeAsOf:spec.outcomeAsOf,
        expectedSkusByStyle
      });
      outcomesHash=await sha(new TextEncoder().encode(JSON.stringify({scope,asOf,outcomeAsOf:spec.outcomeAsOf,timeZone,outcomeRules,unassignedDiscrepancies,outcomes})));
    }
    const manifest={
      format:'openfuzhuang-frozen-dataset/1',
      snapshotKey:JSON.stringify([scope,asOf,timeZone,ruleVersion]),
      scope,asOf,asOfDay,timeZone,ruleVersion,
      contentHash,auditHash,
      ...(outcomesHash?{outcomeAsOf:spec.outcomeAsOf,outcomesHash,outcomeRules,unassignedDiscrepancies}:{}),
      exportAt,
      visibleBatches,
      excludedBatches,
      counts:{
        totalStyles:inputs.length,
        modelingEligibleStyles:inputs.filter(x=>x.modelingEligible).length,
        unlabeledOrExcludedStyles:inputs.filter(x=>!x.modelingEligible).length,
        visibleBatches:visibleBatches.length,
        excludedBatches:excludedBatches.length,
        visibleRows:frozenBook.rows.size,
        excludedRows:exclusions.length
      },
      exclusions,
      identityMap
    };
    return {manifest,frozenBook,predictionInputs:inputs,reconciliation,outcomes,contentHash,auditHash,outcomesHash};
  }
  // 单批结果的可选独立测款导出（一款一行，保留四类多热向量、色款差异与未确认排除对账）。
  function exportBatchModeling(result,spec={}){
    assert(result&&Array.isArray(result.cards),'请提供已清洗的批次结果。');
    const ruleVersion=String(spec.ruleVersion||db.version);
    const timeZone=spec.timeZone?metrics.resolveTimeZone(spec.timeZone):null;
    const inputs=[],reconciliation=[];
    const cards=[...result.cards].sort((a,b)=>cmp(a.款号,b.款号));
    for(const c of cards){
      const imagePurpose=modelUse(spec);
      const photoHashes=(c.图片||[]).map(p=>p.SHA256).filter(h=>cat.tags.allows(c,h,imagePurpose)).sort(cmp);
      const derived=c.特征复核&&cat.tags.inputs({...c,款式特征:[],特征来源:''}).map(p=>p.SHA256);
      const blocked=derived&&(!derived.length||derived.some(h=>!photoHashes.includes(h)));
      const fv=blocked?{vector:null,status:'hold',reason:'图像衍生特征用途待核'}:cat.tags.featureVector(c);
      const colors=[...new Set((c.色码||[]).map(x=>x.颜色).filter(Boolean))].sort(cmp);
      const sizes=[...new Set((c.色码||[]).map(x=>x.尺码).filter(Boolean))].sort(cmp);
      const modelingEligible=fv.vector!==null;
      const sample={
        scope:result.scope,style:c.款号,name:c.款名||'',day:result.day,timeZone,ruleVersion,
        sampleWeight:1,sampleCount:1,
        skuCount:(c.色码||[]).length,colorCount:colors.length,colors,sizes,
        photoCount:photoHashes.length,photoHashes,imagePurpose,reviewCount:(c.评审||[]).length,
        styleRole:c.款式角色||null,styleRoleSource:c.角色来源||null,
        designFeatures:blocked?[]:c.款式特征||[],
        designFeatureVector:fv.vector,
        designFeatureStatus:fv.status,
        designFeatureSource:c.特征来源||null,
        designFeatureReason:fv.reason||null,
        ...(c.色款特征差异?.length?{colorDiffs:c.色款特征差异}:{}),
        ...(c.未独立标注颜色?.length?{untaggedColors:c.未独立标注颜色}:{}),
        ...(!blocked&&c.特征复核?{featureReview:c.特征复核}:{}),
        modelingEligible
      };
      inputs.push(sample);
      reconciliation.push({
        scope:result.scope,style:c.款号,day:result.day,ruleVersion,
        modelingEligible,designFeatureStatus:fv.status,designFeatureVector:fv.vector,
        styleRole:c.款式角色||null,skuCount:(c.色码||[]).length,
        exclusionReasons:modelingEligible?[]:[fv.reason||'未确认设计特征']
      });
    }
    return {format:'openfuzhuang-modeling-export/1',scope:result.scope,day:result.day,timeZone,ruleVersion,
      counts:{totalStyles:inputs.length,modelingEligibleStyles:inputs.filter(x=>x.modelingEligible).length,
        unlabeledOrExcludedStyles:inputs.filter(x=>!x.modelingEligible).length},
      predictionInputs:inputs,reconciliation};
  }
  // 默认仅供当前实例演练。需要跨进程保留时由 Node 入口提供目录存储。
  function createFreezeStore(snapshots=new Map()){
    return {
      storage:snapshots.storage||'memory',
      has(key){return snapshots.has(key)},
      get(key){return snapshots.has(key)?structuredClone(snapshots.get(key)):null},
      list(){return [...snapshots.keys()]},
      appendOutcomes(snapshot){
        const base=snapshot?.manifest?.snapshotKey,old=snapshots.get(base);
        assert(old&&old.contentHash===snapshot.contentHash&&snapshot.outcomesHash&&snapshot.outcomes,
          '事后版本必须关联已冻结且未改变的预测输入。');
        assert(old.outcomesHash!==snapshot.outcomesHash,'该事后版本已存在。');
        const snapshotKey=JSON.stringify([base,snapshot.outcomesHash]);
        return this.commit({...snapshot,manifest:{...snapshot.manifest,snapshotKey,baseSnapshotKey:base}});
      },
      commit(snapshot){
        assert(snapshot?.manifest?.snapshotKey&&snapshot.contentHash,'无效的冻结快照。');
        const k=snapshot.manifest.snapshotKey;
        assert(!snapshots.has(k),'该预测时刻的冻结产物已存在，禁止用新补录覆盖历史冻结快照。');
        const stored={manifest:structuredClone(snapshot.manifest),predictionInputs:structuredClone(snapshot.predictionInputs),
          reconciliation:structuredClone(snapshot.reconciliation),outcomes:structuredClone(snapshot.outcomes),
          contentHash:snapshot.contentHash,outcomesHash:snapshot.outcomesHash};
        snapshots.set(k,stored);
        return {stored:true,snapshotKey:k,contentHash:snapshot.contentHash};
      }
    };
  }
  function exportFrozenZip(snapshot){
    assert(snapshot?.manifest&&Array.isArray(snapshot.predictionInputs),'请先生成冻结快照。');
    for(const sample of snapshot.predictionInputs)if(sample.photoHashes?.length)
      assert(sample.photoUseUntil>cat.tags.today()&&sample.imagePurpose,'冻结包含未核准或已到期的图片，请重新核实授权。');
    const enc=s=>new TextEncoder().encode(s);
    const jsonl=list=>enc(list.map(x=>JSON.stringify(x)).join('\n')+(list.length?'\n':''));
    const files=Object.create(null);
    files['冻结清单.json']=enc(JSON.stringify(snapshot.manifest,null,2)+'\n');
    files['预测输入.jsonl']=jsonl(snapshot.predictionInputs);
    files['对账总表.jsonl']=jsonl(snapshot.reconciliation);
    if(snapshot.outcomes)files['事后结果.jsonl']=jsonl(snapshot.outcomes);
    return fflate.zipSync(files,{level:5,mtime:new Date(2000,0,1)});
  }
  return {freezeAt,createFreezeStore,exportFrozenZip,exportBatchModeling,dailyReview:registry.dailyReview};
}
if(typeof module!=='undefined')module.exports={makeFreeze};
