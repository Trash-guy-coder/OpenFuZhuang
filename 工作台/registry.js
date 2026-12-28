'use strict';
// 款式库按业务键保留当前值。批次日志只追加变化，重新播放可还原任意已提交版本。
function makeRegistry(db,cat,engine,learned,{fflate,createReviewWorkbook,notify=()=>{}}){
  const {assert,own,catalog,unsafeValue,plain}=cat;
  const {bind,main,rowKey,aliasKey,descriptor}=engine.linker;
  const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  // 槽号只保证跨批不覆盖，导出按类型重新连续编号。没有槽号的旧库按原键重放。
  const slot=(s,v,n=0)=>JSON.stringify(n?[s,v,n]:[s,v]);
  const photoSlot=p=>slot(p.style,p.view,p.slot);
  function imageRows(images,project){
    const count=new Map();
    return images.map(p=>{
      const type=cat.photoKind(p.view),serial=(count.get(type)||0)+1;
      count.set(type,serial);
      return project(p,type,serial);
    });
  }
  const empty=scope=>{
    cat.context({scope,day:'2026-01-01'});
    return {scope,brandIdentity:{},rows:new Map(),photos:new Map(),rules:new Map(),aliases:new Map(),events:[],journal:[],firstSeen:new Map(),provenance:new Map(),cards:new Map(),terms:new Map(),styleTags:new Map(),featureReviews:new Map()};
  };
  const label=r=>main(r.table)?r.values.款号:r.link?.款号||'';
  // 旧库中不存在的新选填列与新版空值等价，不让整批老数据要求重新确认。
  const fingerprint=r=>JSON.stringify([catalog[r.table].fields.map(k=>r.values[k]??null),r.originalResult||null,r.tags||{}]);
  const safe=(s,max=1200)=>typeof s==='string'&&s.length<=max&&!unsafeValue(s,true);
  const reviewDay=cat.reviewDay;
  // 标签与 SKU 分开保存。缺列、未决角色不擦除库内值，变更已有值须走与主表相同的冲突核对。
  const reviewKey=(style,hashes)=>JSON.stringify([style,hashes]);
  function rowEventTime(r){
    const v=r.values||{};
    if(r.table==='B01')return v.生效日||null;
    if(r.table==='D01')return v.评审时间||null;
    if(r.table==='M01'||r.table==='O01')return v.快照时间||null;
    if(r.table==='M04'||r.table==='S02.receipt'||r.table==='S04')return v.业务时间||null;
    if(r.table==='L01'||r.table==='compass-L01')return v.开播时间||null;
    if(r.table==='L02')return v.开始时间||null;
    return v.业务日||v.检验日||v.订货日||v.调拨日||v.报工日||null;
  }
  function labelChanges(book,result,rows,conflicts,choose,projected){
    if(!result.cards?.some(c=>c.款式角色||c.特征来源||c.特征复核||c.特征待核||c.特征留空))return [];
    const accepted=new Set(rows.filter(r=>main(r.table)).map(r=>r.values.款号));
    const excluded=new Set(conflicts.filter(x=>x.action!=='new').map(x=>x.ref));
    const byId=new Map(result.rows.map(r=>[r.id,r])),tagInputs=result[Symbol.for('ofz.tagInputs')];
    const marks=[];
    for(const [i,c] of result.cards.entries()){
      const style=c.款号,old=book.styleTags.get(style);
      const refs=c.标签依据||[];
      if(!accepted.has(style)&&!book.cards.has(style)||refs.some(k=>excluded.has(k)))continue;
      // 测款冻结需按标签自己的来源时点筛选。即使该业务行因重复未再次写入，也要留下时间依据。
      const proof={role:[],features:[]};
      for(const ref of new Set([...refs,...(c[Symbol.for('ofz.reviewRefs')]||[])])){
        if(excluded.has(ref))continue;
        const r=byId.get(ref),t=tagInputs?.get(ref);
        if(!r)continue;
        const item={ref,table:r.table,time:rowEventTime(r),obs:r.values.观察日||null};
        if(!t||t.roles.length)proof.role.push(item);
        if(!t||t.hasFeature)proof.features.push(t&&c.特征来源==='原表'?{...item,labels:cat.tags.features.filter(x=>t.features.includes(x))}:item);
      }
      let role=!!c.款式角色&&c.款式角色!==old?.role?.value;
      const hashes=c.特征复核?cat.tags.inputs({...c,款式特征:[],特征来源:''}).map(p=>p.SHA256):[];
      const active=projected.get(style)||book.cards.get(style)?.images||[];
      const approved=hashes.length&&hashes.every(h=>active.some(p=>p.hash===h));
      const evidence=approved?{...c.特征复核,final:c.款式特征,hashes}:null;
      const prior=evidence&&book.featureReviews.get(reviewKey(style,hashes));
      const review=evidence&&!eq(prior?.evidence,evidence);
      const colors=c[Symbol.for('ofz.colorEvidence')]||[];
      const hold=c.特征待核?{reason:c.特征待核原因,colors:c.色款特征差异||[]}:null;
      const newHold=hold&&!eq(hold,old?.hold);
      const empty=!!c.特征留空&&!old?.empty;
      const features=(!c.特征复核||approved)&&!hold&&!!c.特征来源&&!eq(c.款式特征,old?.features?.value||[]);
      if(!role&&!features&&!review&&!newHold&&!empty)continue;
      const fields=[];
      if(role&&old?.role)fields.push(['款式角色',old.role.value,c.款式角色]);
      if((features||empty)&&old?.features)fields.push(['款式特征',old.features.value.join('、'),c.款式特征.join('、')||'清除']);
      if(fields.length&&!choose({ref:'tag-'+i,table:'款式打标',prior:style,fields:[['款号',style,style],...fields]})){
        // 保留旧角色不能同时丢掉已发现的异色冲突。
        if(!newHold)continue;
        role=false;
      }
      marks.push({style,proof,...(review?{review:evidence}:{}),...(role?{role:{value:c.款式角色,source:c.角色来源}}:{}),
        ...(newHold?{hold}:{}),...(empty?{empty:true}:{}),
        ...(features?{features:{value:c.款式特征,source:c.特征来源},colors}:{})});
    }
    return marks;
  }
  function restoreLabels(book,marks,meta){
    const seen=new Set();
    const photos=marks.some(m=>m?.review)?new Map([...book.photos.values()].map(p=>[p.hash,p])):null;
    assert(Array.isArray(marks)&&marks.length<=180000,'款式打标记录数异常。');
    for(const m of marks){
      assert(plain(m)&&Object.keys(m).every(k=>['style','role','features','review','proof','hold','empty','colors'].includes(k))&&m.style&&safe(m.style)&&!seen.has(m.style)&&(m.role||m.features||m.review||m.hold||m.empty),'库内打标款号无效或重复。');
      seen.add(m.style);
      const next={...book.styleTags.get(m.style)};
      if(m.proof)for(const list of [m.proof.role,m.proof.features])
        assert(Array.isArray(list)&&list.every(x=>plain(x)&&safe(x.ref)&&catalog[x.table]?.zone==='common'&&
          (!x.labels||Array.isArray(x.labels)&&eq(x.labels,cat.tags.features.filter(k=>x.labels.includes(k))))&&
          (!x.time||typeof x.time==='string'&&x.time.length<=19)&&(!x.obs||typeof x.obs==='string'&&x.obs.length===10)),'标签来源记录无效。');
      if(m.hold||m.empty||m.features){
        assert([m.hold,m.empty,m.features].filter(Boolean).length===1&&(!m.empty||m.empty===true),'特征状态冲突。');
        const colors=m.hold?.colors||m.colors||[];
        assert(Array.isArray(colors)&&colors.every(c=>plain(c)&&safe(c.颜色)&&(!c.尺码||safe(c.尺码))&&safe(c.证据)&&Array.isArray(c.特征)&&
          eq(c.特征,cat.tags.features.filter(k=>c.特征.includes(k)))),'色款特征依据无效。');
        delete next.features;delete next.empty;delete next.hold;delete next.colors;
        if(m.hold){
          assert(['同款同色尺码特征不一致','同款同色尺码特征不一致且含未映射词','同款异色特征不一致','同款异色特征不一致且含未映射词','原表存在未映射特征词'].includes(m.hold.reason),'特征待核原因异常。');
          next.hold={reason:m.hold.reason,colors};
        }else if(m.empty)next.empty=true;
        else if(colors.length)next.colors=colors;
        next.featureBatch=meta.id;
        next.featureRefs=m.proof?.features.map(x=>meta.id+'/'+x.ref)||[];
      }
      for(const k of ['role','features']){
        if(!own(m,k))continue;
        const v=m[k];
        assert(plain(v)&&Object.keys(v).length===2&&['原表','人工补标'].includes(v.source)&&
          (k==='role'?cat.tags.roles.includes(v.value):Array.isArray(v.value)&&eq(v.value,cat.tags.features.filter(x=>v.value.includes(x)))),'库内款式标签不符合标准。');
        next[k]={value:v.value,source:v.source,batch:meta.id,day:meta.day};
      }
      if(m.review){
        const r=m.review;
        assert(plain(r)&&Object.keys(r).length===4&&cat.tags.validReview({model:r.model,suggested:r.suggested})&&
          Array.isArray(r.final)&&eq(r.final,cat.tags.features.filter(k=>r.final.includes(k)))&&
          (!r.final.length||eq(r.final,next.features?.value))&&Array.isArray(r.hashes)&&r.hashes.length>0&&r.hashes.length<=cat.maxPerStyle&&
          new Set(r.hashes).size===r.hashes.length&&r.hashes.every(h=>photos.get(h)?.style===m.style)&&
          r.hashes.some(h=>cat.photoKind(photos.get(h).view)!=='设计细节图'),'款式特征复核和图片依据不匹配。');
        book.featureReviews.set(reviewKey(m.style,r.hashes),{style:m.style,batch:meta.id,day:meta.day,evidence:r});
      }
      if(m.role||m.features||m.hold||m.empty)book.styleTags.set(m.style,next);
    }
  }
  function validate(r){
    const s=catalog[r.table];
    assert(s?.zone==='common'&&r.status==='ok'&&r.zone==='common'&&plain(r.values)&&!r.errors?.length&&
      !r.frozen&&!r.redacted&&Object.entries(r.values).every(([k,v])=>s.fields.includes(k)&&(v===null||typeof v==='string'&&!unsafeValue(v,db.fields[k].type==='标识文本',k))),'仅允许已核对的普通业务资料入库。');
    assert(s.req.every(k=>r.values[k])&&(!s.either.length||s.either.some(k=>r.values[k])),'款式库记录缺少标识。');
    if(s.id==='C02')assert(cat.approvedAnswer(r.values.审核状态),'请先人工审核答复。');
    if(s.id==='C05')assert(!r.values.草拟答复&&r.values.审核状态==='待审','待审问题不能带入答复草稿。');
    if(r.firstMatch!==undefined)assert(['auto','rule','unbound','unknown'].includes(r.firstMatch),'首次配款判定无效。');
    if(r.chosen)assert(safe(r.chosen.style)&&r.chosen.style,'无效的人工配款。');
  }
  const rowRecord=(r,id)=>({id:id+'/'+r.id,table:r.table,values:r.values,status:'ok',zone:'common',tags:r.tags||{},
    ...(r.table==='L05'&&r.liveTime?{liveTime:r.liveTime}:{}),
    ...(r.firstMatch?{firstMatch:r.firstMatch}:{}),...(r.originalResult?{originalResult:r.originalResult}:{}),...(r.chosen?{chosen:r.chosen}:{}),...(r.action?{action:r.action}:{})});
  const diff=(a,b)=>{
    const data=catalog[a.table].fields.filter(k=>(a.values[k]??null)!==(b.values[k]??null)).map(k=>[k,a.values[k],b.values[k]]);
    if(!eq(a.chosen,b.chosen))data.push(['人工配款',a.chosen?.style||'',b.chosen?.style||'']);
    if(!data.length)data.push(['人工归组或评审原词',a.originalResult||JSON.stringify(a.tags),b.originalResult||JSON.stringify(b.tags)]);
    return data;
  };
  function summarize(book){
    const latest=book.events.at(-1);
    const maxBusinessDay=book.events.reduce((m,e)=>e.day>m?e.day:m,'');
    return {scope:book.scope,count:book.rows.size,styles:book.cards.size,photos:book.photos.size,vectors:book.vectors||0,
      rules:book.rules.size,aliases:book.aliases.size,events:book.events.length,latest:latest?.id||'',
      day:latest?.day||'',latestBatchDay:latest?.day||'',maxBusinessDay,latestWriteAt:latest?.at||'',
      binding:book.binding||null};
  }
  function auditRules(parts,plans,book){
    const seen=new Map();
    for(const p of parts){
      const x=learned.remember(p,plans[p.id]);
      if(!x)continue;
      const old=seen.get(x.head);
      if(seen.has(x.head)&&!eq(old,x))seen.set(x.head,null);
      else seen.set(x.head,x);
    }
    return [...seen.values()].filter(x=>x&&!eq(book.rules.get(x.head),x));
  }
  // 待核销售行不入库。仅把新版观察日与库内已核记录的定位关联，供结果复盘提示。
  function saleReviews(book,rows){
    const holds=new Map(),reviews=[];
    const key=({table,values:v})=>JSON.stringify([table,v.店铺,v.业务日,v.商品代号,v.统计口径]);
    for(const r of rows){
      const v=r.values;
      if(r.zone!=='common'||r.status!=='hold'||r.frozen||r.redacted||
        !['M02','sycm-M02','compass-M02'].includes(r.table)||!v?.店铺||!v.商品代号||!v.业务日||
        !v.统计口径||!/^\d{4}-\d\d-\d\d$/.test(v.观察日||''))continue;
      const k=key(r);
      if(!holds.has(k))holds.set(k,new Set());
      holds.get(k).add(v.观察日);
    }
    if(holds.size)for(const r of book.rows.values()){
      if(!['M02','sycm-M02','compass-M02'].includes(r.table))continue;
      for(const day of holds.get(key(r))||[])if(day>=(r.values.观察日||''))reviews.push({prior:r.id,day});
    }
    return reviews;
  }
  function comparableIdentity(book,identity={}){
    const a=cat.brandProof(book.brandIdentity),b=cat.brandProof(identity);
    if(a.systemHash&&!b.systemHash)return false;
    if(a.idHash&&!b.idHash)return false;
    return ['nameHash','codeHash','idHash'].some(k=>b[k]&&(!book.rows.size&&!Object.keys(a).length||a[k]===b[k]));
  }
  function checkBrand(book,brand={}){
    const old=cat.brandProof(book.brandIdentity),next=cat.brandProof(brand);
    for(const [k,v] of Object.entries(brand))
      assert(typeof v==='string'&&v.trim()&&(cat.brandFields.includes(k)||
        cat.brandFields.some(f=>k===f+'Hash')&&/^[a-f0-9]{64}$/.test(v)),'品牌或编号体系字段无效，请核对原表。');
    for(const [k,v] of Object.entries(next))assert(!old[k]||old[k]===v,
      '原表品牌与已保存的品牌库不符，请核对品牌后重新选择库。');
  }
  const {purchaseKey,cancelled,liveIndex,liveReview}=engine.journey;
  const isPurchase=r=>r.table==='S02.order'||r.table==='S02.receipt';
  const reviewId=r=>JSON.stringify([purchaseKey(r.values),rowKey(r)]);
  // 只保存普通区待核单据的定位与证据行，不把异常数量当成正式记录。
  function purchaseExceptions(rows,id){
    const list=[];
    for(const r of rows){
      if(!isPurchase(r)||r.status!=='hold'||r.zone!=='common'||r.redacted||r.frozen||r.upstream)continue;
      const keys=['采购单号','行号','交付批'];
      if(!keys.every(k=>r.values[k]&&safe(r.values[k])))continue;
      const names=new Set([...keys,...cat.recordKeys(catalog[r.table],r.values)]);
      const values=Object.fromEntries([...names].map(k=>[k,r.values[k]||null]));
      if(Object.values(values).every(v=>v===null||safe(v)))list.push({table:r.table,values,id:id+'/'+r.id});
    }
    return list;
  }
  function queryDay(book,day){
    const zone=book.events.at(-1)?.timeZone||'Asia/Shanghai';
    const today=new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(Date.now());
    const d=day||book.asOfDay||book.events.reduce((d,e)=>e.day>d?e.day:d,today);
    cat.context({scope:book.scope,day:d});
    return d;
  }
  const expired=(r,day)=>r.table==='C02'&&!!r.values.失效日&&r.values.失效日<=day;
  function buildEvent(book,result,parts,plans,memo=new Map(),choice={},id='B'+String(book.events.length+1).padStart(5,'0'),options={}){
    assert(book&&result?.scope===book.scope,'当前批次与已解锁的品牌库不一致。');
    assert(plain(choice),'请重新核对要入库的变更。');
    const at=typeof options?.at==='string'?options.at:new Date(typeof options?.clock==='function'?options.clock():Date.now()).toISOString();
    assert(typeof at==='string'&&!Number.isNaN(Date.parse(at)),'批次写入时间无效。');
    const brand=result[Symbol.for('ofz.brandIdentity')];
    checkBrand(book,brand);
    const handoffs=parts.filter(p=>plans[p.id]?.use&&p.handoff).map(p=>p.handoff);
    for(const h of handoffs)if(h.evidence){
      const identity=h.evidence.identity;
      checkBrand(book,identity);
      assert(Object.keys(identity).every(k=>brand?.[k]===identity[k]),'交接中的品牌证据不一致，请核对原表。');
    }
    const needsScope=handoffs.some(h=>!comparableIdentity(book,h.evidence?.identity));
    const unconfirmed=needsScope&&choice.confirmScope!==book.scope;
    const rows=[],photos=[],conflicts=[],rules=auditRules(parts,plans,book);
    // 旧库可能保留未补零的直播时点。不能把同一时点变成又一条独立卖点。
    const legacyTimes=new Map();
    if(result.rows.some(r=>r.table==='L05'))for(const r of book.rows.values())if(r.table==='L05'){
      const parts=r.values.来源时间点.split(':').map(Number);
      if(parts.length===2)parts.unshift(0);
      const normalized=parts.map(n=>String(n).padStart(2,'0')).join(':');
      if(normalized!==r.values.来源时间点)legacyTimes.set(rowKey({...r,values:{...r.values,来源时间点:normalized}}),r);
    }
    const stats={newRows:0,same:0,updates:0,rejected:0,omitted:0,restricted:0,unbound:0,images:0,vectors:0,ruleChanges:rules.length};
    const choose=(item,stop=false)=>{
      const action=own(choice,item.ref)?choice[item.ref]:choice.retain?'old':'';
      if(action==='new'&&stop)throw Error('该编号归属冲突，须先核实后重新导入。');
      if(action==='old')stats.rejected++;
      conflicts.push({...item,stop,action});
      return action==='new';
    };
    const days=new Map();
    if(result.rows.some(r=>r.table==='D01'&&r.status==='ok')){
      for(const r of book.rows.values())if(r.table==='D01')days.set(reviewDay(r.values),r);
    }
    for(const r of result.rows){
      if(r.zone!=='common'){stats.restricted++;continue}
      if(r.status!=='ok'){stats.omitted++;continue}
      validate(r);
      const k=rowKey(r),old=book.rows.get(k);
      if(r.table==='L05'&&legacyTimes.has(k)){
        const prior=legacyTimes.get(k);
        if(!old&&catalog.L05.fields.every(field=>field==='来源时间点'||prior.values[field]===r.values[field])){stats.same++;continue}
        choose({ref:r.id,table:r.table,prior:prior.id,fields:diff(prior,r),
          reason:'旧库同一讲解时点仍有原记录，请回到场次素材和实物依据核对，不能重复存入。'},true);
        continue;
      }
      if(r.table==='D01'&&!old){
        const previous=days.get(reviewDay(r.values));
        if(previous&&(previous.values.评审时间.length===10||r.values.评审时间.length===10)){
          choose({ref:r.id,table:r.table,prior:previous.id,
            fields:[['同稿同日评审缺少具体时间',previous.values.评审时间,r.values.评审时间]]},true);
          continue;
        }
      }
      const save=rowRecord(r,id);
      if(old&&save.firstMatch)save.firstMatch=old.firstMatch||'unknown';
      if(old?.chosen&&!save.chosen&&eq(descriptor(old),descriptor(save)))save.chosen=old.chosen;
      const cancellation=r.table==='S02.order'&&cancelled(r.values);
      if(cancellation){
        if(!old&&!choose({ref:r.id,table:r.table,prior:'原采购行',fields:[['采购状态','待确认',r.values.采购状态]],
          reason:'请按原单核实撤单。采用后该节点不再计入当前订量。'}))continue;
        save.cancelConfirmed=true;
      }
      const locked=!!(old&&r.table==='B02'&&old.values.款号!==r.values.款号||r.blocked&&!r.developmentHold);
      if(old){
        if(!locked&&fingerprint(old)===fingerprint(save)&&eq(old.chosen,save.chosen)){
          if(isPurchase(r)&&book.purchaseReviews?.has(reviewId(r))){
            // 仅凭另一行可用不能核销异常。重新核对同一单据才允许恢复。
            if(!choose({ref:r.id,table:r.table,prior:old.id,fields:[['待核原行','仍有异常','已核实原单']]}))continue;
            rows.push(save);stats.updates++;continue;
          }
          stats.same++;continue
        }
        if(!choose({ref:r.id,table:r.table,prior:old.id,fields:diff(old,save),
          ...(cancellation&&!locked?{reason:'请跟单核对原单。采用撤单后保留原订量，当前订量为零，暂停预计日。'}:{})},locked))continue;
        stats.updates++;
      }else{
        if(locked){choose({ref:r.id,table:r.table,prior:'库内对照',fields:[['归属冲突','',r.unbound]]},true);continue}
        stats.newRows++;
      }
      if(r.unbound)stats.unbound++;
      rows.push(save);
    }
    const owners=new Map([...book.photos.values()].map(p=>[p.hash,p]));
    const incoming=result.photos?.items||[],used=new Set(book.photos.keys()),projected=new Map(),reserved=new Set();
    for(const p of incoming){
      if(owners.has(p.SHA256))reserved.add(p.SHA256);
      if(!cat.repeatable(p.角度)){
        const paired=book.photos.get(slot(p.款号,p.角度));
        if(paired)reserved.add(paired.hash);
      }
    }
    for(const [i,p] of incoming.entries()){
      const same=owners.get(p.SHA256),multi=cat.repeatable(p.角度),feature=memo.get(p.SHA256)||null;
      if(same&&same.style===p.款号&&cat.compatibleView(same.view,p.角度)){
        if(!same.feature&&feature){photos.push({...same,feature});stats.vectors++}
        continue;
      }
      const item={style:p.款号,view:p.角度,hash:p.SHA256,volume:p.卷,path:p.路径,width:p.宽,height:p.高,bytes:p.字节,
        proof:id+'/'+p.位置,origin:p.来源,manual:p.人工选图,feature};
      const active=projected.get(item.style)||book.cards.get(item.style)?.images||[];
      let old=multi?null:book.photos.get(photoSlot(item));
      // 逐项模拟已确认的变动。只有移除后满足两项限额的历史原图才能作为候选。
      const problem=cat.photoProblem([...active.map(x=>x.view),item.view]);
      if(!old&&!same&&problem){
        const pool=active.filter(x=>!reserved.has(x.hash)&&
          !cat.photoProblem([...active.filter(y=>x!==y).map(y=>y.view),item.view]));
        old=pool.find(x=>x.view===item.view)||pool.find(x=>cat.photoKind(x.view)===p.图片类型)||pool[0];
        if(!old){
          choose({ref:'pic-'+i,table:problem,prior:item.style,fields:[['新增款图','保留原图',item.view]],
            reason:'没有可单独替换的旧图。请保留库内图片，核对后再补图。'},true);
          continue;
        }
        item.drop=old.hash;
      }
      if((old||same)&&!choose({ref:'pic-'+i,table:item.drop?problem:'款图',prior:old?.proof||same?.proof||'其他位置',fields:[
        ['款号与类型',same?'同图已挂在其他款或类型':old.style+' '+old.view,item.style+' '+item.view],
        ['原图位置',(same||old).proof,item.proof],['原图摘要',(same||old).hash.slice(0,16),item.hash.slice(0,16)]]},!!same))continue;
      if(old){reserved.add(old.hash);used.delete(photoSlot(old))}
      if(multi){
        let n=0;
        while(used.has(slot(item.style,item.view,n)))n++;
        if(n)item.slot=n;
      }
      projected.set(item.style,[...active.filter(x=>x!==old),item]);reserved.add(item.hash);used.add(photoSlot(item));
      photos.push(item);stats.images++;if(feature)stats.vectors++;
    }
    const marks=labelChanges(book,result,rows,conflicts,choose,projected);
    if(marks.length)stats.tagChanges=marks.length;
    const pending=Number(unconfirmed)+conflicts.filter(x=>!['new','old'].includes(x.action)).length;
    const sources=result.sources.filter(s=>s.zone==='common').map(s=>({part:s.part,sha256:s.sha256,table:s.table,sheet:s.sheet,header:s.header,map:s.map,
      ...(s.recognition?{recognition:s.recognition}:{}),...(s.layout?{layout:s.layout}:{}),...(s.split?{split:s.split}:{})}));
    const reviews=saleReviews(book,result.rows);
    const exceptions=purchaseExceptions(result.rows,id);
    if(exceptions.length)stats.purchaseHolds=exceptions.length;
    const meta={id,day:result.day,scope:book.scope,at,version:db.version,photoPolicy:3,stats,sources,
      ...(handoffs.length?{handoffs,...(needsScope&&!unconfirmed?{confirmedScope:book.scope}:{})}:{}),
      ...(exceptions.length?{purchaseHolds:exceptions}:{}),
      ...(brand&&(rows.length||stats.same||exceptions.length)?{brand}:{}),...(reviews.length?{saleReviews:reviews}:{}),
      ...(options?.timeZone?{timeZone:options.timeZone}:{}),...(options?.ruleVersion?{ruleVersion:options.ruleVersion}:{})};
    return {meta,rows,photos,rules,marks,conflicts,pending,needsScope,changed:!!(exceptions.length||rows.length||photos.length||rules.length||marks.length||
        meta.brand&&Object.keys(meta.brand).some(k=>!book.brandIdentity[k]))};
  }
  function replay(book,event,options={}){
    const {meta,rows,rules,photos}=event;
    cat.context({scope:meta.scope,day:meta.day});
    assert(meta.scope===book.scope&&meta.version===db.version&&/^B\d{5,9}(?:-[0-9a-f]{8})?$/.test(meta.id)&&
      (options.freezeReplay||+meta.id.slice(1).split('-')[0]===book.events.length+1),'款式库版本、品牌或批次顺序不匹配。');
    assert(Array.isArray(rows)&&Array.isArray(rules)&&Array.isArray(photos)&&!event.pending,'仍有冲突，请明确选择保留或采用。');
    checkBrand(book,meta.brand);
    for(const h of meta.handoffs||[]){
      const identity=h.evidence?.identity||{};
      checkBrand(book,identity);
      assert(Object.keys(identity).every(k=>identity[k]===meta.brand?.[k])&&
        (meta.confirmedScope===book.scope||comparableIdentity(book,identity)),
        '交接品牌或编号体系待核，请逐批确认目标品牌库。');
    }
    if(meta.saleReviews)assert(Array.isArray(meta.saleReviews)&&meta.saleReviews.every(r=>plain(r)&&safe(r.prior)&&
      /^\d{4}-\d\d-\d\d$/.test(r.day)),'待核销售版本的行定位或日期无效。');
    Object.assign(book.brandIdentity,meta.brand);
    book.journal??=[];
    book.firstSeen??=new Map();
    const recordEvent=structuredClone({meta,rows,photos,rules,marks:event.marks||[]});
    for(const r of rows){
      validate(r);
      assert(r.id.startsWith(meta.id+'/')&&(r.table==='M07'?/^F\d+S\d+-\d+(?:-C[1-9]\d{0,2})?$/:/^F\d+S\d+-\d+$/).test(r.id.slice(meta.id.length+1)),'入库来源定位异常。');
      const k=rowKey(r);
      if(r.table==='B02'&&book.rows.has(k))assert(book.rows.get(k).values.款号===r.values.款号,'同一 SKU 的主款不能静默变更。');
      if(book.rows.has(k)&&r.firstMatch)assert(r.firstMatch===(book.rows.get(k).firstMatch||'unknown'),'不能修改首次配款判定。');
      if(isPurchase(r)&&book.purchaseReviews)book.purchaseReviews.delete(reviewId(r));
      if(r.cancelConfirmed)assert(r.table==='S02.order'&&cancelled(r.values),'撤单证据不匹配。');
      book.rows.set(k,r);
      if(!book.firstSeen.has(k))book.firstSeen.set(k,{batch:meta.id,day:meta.day,at:meta.at});
    }
    if(meta.purchaseHolds){
      assert(Array.isArray(meta.purchaseHolds)&&meta.stats.purchaseHolds===meta.purchaseHolds.length,'采购待核计数不符。');
      book.purchaseReviews??=new Map();
      for(const h of meta.purchaseHolds){
        assert(isPurchase(h)&&plain(h.values)&&safe(h.id)&&h.id.startsWith(meta.id+'/')&&
          /^F\d+S\d+-\d+$/.test(h.id.slice(meta.id.length+1))&&
          ['采购单号','行号','交付批'].every(k=>h.values[k]&&safe(h.values[k])),'采购待核证据异常。');
        const names=cat.recordKeys(catalog[h.table],h.values);
        assert(Object.entries(h.values).every(([k,v])=>(names.includes(k)||['采购单号','行号','交付批'].includes(k))&&
          (v===null||safe(v))),'采购待核定位异常。');
        const k=reviewId(h),prev=book.purchaseReviews.get(k);
        book.purchaseReviews.set(k,{group:purchaseKey(h.values),refs:[...(prev?.refs||[]),h.id]});
      }
    }
    const replace=photos.some(p=>p.drop)?new Map([...book.photos.values()].map(p=>[p.hash,p])):null;
    for(const raw of photos){
      const p={...raw,view:cat.canonicalView(raw.view)};
      // 旧库的向量和缩略图可复用。按名称迁移人工位置，模型旧索引 2、3 分别为模特正面、背面。
      if(p.feature?.model==='clip-b32-q8/1')
        p.feature={...p.feature,model:'clip-b32-q8/2',view:[0,1,3,4][p.feature.view]??-1};
      if(p.feature?.model==='clip-b32-q8/2')p.feature={...p.feature,model:'clip-b32-q8/3'};
      assert(cat.views.includes(p.view)&&safe(p.style)&&/^[0-9a-f]{64}$/.test(p.hash)&&
        (p.slot===undefined||cat.repeatable(p.view)&&Number.isInteger(p.slot)&&p.slot>0&&p.slot<cat.maxPerStyle)&&
        (!p.feature||p.feature.model==='clip-b32-q8/3'&&p.feature.vec.length===684&&p.feature.pixels.length===400&&
        /^[A-Za-z0-9+/=]{1,80000}$/.test(p.feature.thumb)),'库内图片索引无效。');
      if(p.drop){
        const prev=replace.get(p.drop);
        assert(prev?.style===p.style&&book.photos.get(photoSlot(prev))?.hash===p.drop,'待替换的历史图片不符。');
        book.photos.delete(photoSlot(prev));delete p.drop;
      }
      book.photos.set(photoSlot(p),p);
    }
    for(const item of rules){
      const s=catalog[item.table];
      assert(s?.zone==='common'&&cat.plain(item.map)&&cat.plain(item.photos)&&typeof item.head==='string'&&item.head.length<20000&&
        Object.keys(item.map).every(k=>s.fields.includes(k)),'库内列规则无效。');
      const pics=Object.entries(item.photos).map(([i,v])=>[i,cat.canonicalView(v)]);
      assert(pics.every(([,v])=>v),'库内图片类型无效。');
      book.rules.set(item.head,{...item,photos:Object.fromEntries(pics)});
    }
    assert((meta.stats.tagChanges||0)===(event.marks?.length||0),'款式标签变更统计不一致。');
    restoreLabels(book,event.marks||[],meta);
    book.events.push(meta);
    book.journal.push(recordEvent);
  }
  function rebuild(book,options={}){
    book.aliases.clear();book.cards.clear();book.terms.clear();
    book.provenance??=new Map();book.provenance.clear();
    const rows=[...book.rows.values()];
    const periods=new Map(),byOwner=new Map(),reviews=new Map();
    for(const r of rows){
      if(r.table==='D01'){
        const k=reviewDay(r.values),date=r.values.评审时间;
        assert(!reviews.has(k)||reviews.get(k).length>10&&date.length>10,'同稿同日评审缺少具体时间，不能重复存入。');
        reviews.set(k,date);
      }
      if(r.chosen?.alias){
        const a=r.chosen.alias,k=aliasKey(a.id,a.from),old=book.aliases.get(k);
        assert(!old||old.style===a.style&&old.to===a.to,'已确认的编号存在两种归属，未入库。');
        book.aliases.set(k,{...a,proof:r.id});
      }
      if(r.table==='B01'){
        const v=r.values,k=JSON.stringify([v.来源,v.店铺,v.来源编号]);
        if(!periods.has(k))periods.set(k,[]);
        periods.get(k).push([v.生效日,v.失效日||'9999-12-31',v.款号,'source']);
      }
      if(main(r.table)){
        const no=r.values.款号;
        if(!book.cards.has(no))book.cards.set(no,{no,name:'',skus:[],refs:[],images:[],tables:{}});
        const c=book.cards.get(no);
        if(r.table==='B02'){
          const v=r.values;c.name||=v.款名||'';c.skus.push(r);
          book.terms.set(v.SKU编码,no);
        }
      }
    }
    for(const a of book.aliases.values()){
      if(a.id[0]==='商品'){
        const k=JSON.stringify(a.id.slice(1));
        if(!periods.has(k))periods.set(k,[]);
        periods.get(k).push([a.from,a.to,a.style,'human']);
      }
      if(a.id[0]==='SKU')assert(!book.terms.has(a.id[1])||book.terms.get(a.id[1])===a.style,'已确认的 SKU 与商品表归属不同，请核对原表。');
    }
    for(const list of periods.values()){
      list.sort((a,b)=>a[0].localeCompare(b[0]));let last=null,sourceEnd='',humanEnd='';
      for(const item of list){
        if(item[3]==='source'){
          assert(sourceEnd<=item[0],'历史编号区间重叠，请在一批内同时修订旧失效日和新生效日。');sourceEnd=item[1];
        }else{
          assert(humanEnd<=item[0],'同店商品的人工确认区间重叠，请缩短有效期。');humanEnd=item[1];
        }
        assert(!last||last[1]<=item[0]||last[2]===item[2],'同店同编号的对照冲突，未入库。');
        if(!last||last[1]<item[1])last=item;
      }
    }
    const snapshotDay=options.asOfDay||book.events.reduce((day,e)=>e.day>day?e.day:day,'0000-01-01');
    book.asOfDay=options.asOfDay||'';
    const sessions=liveIndex(rows),holds=new Map();
    for(const {group,refs} of book.purchaseReviews?.values()||[]){
      if(!holds.has(group))holds.set(group,[]);
      for(const ref of refs)holds.get(group).push(ref);
    }
    for(const r of rows){
      if(r.table==='S02.order')r.purchaseHolds=holds.get(purchaseKey(r.values))||[];
      if(r.table==='L02')r.liveReview=liveReview(r.values,sessions);
      if(r.table==='Q01')r.productionReview=engine.completion(r.values);
    }
    const snapshot={scope:book.scope,day:snapshotDay,rows};
    bind(snapshot,{},true);
    const eventById=new Map(book.events.map(e=>[e.id,e]));
    const styleMaster=new Map();
    for(const r of rows)if(main(r.table)&&!styleMaster.has(r.values.款号))styleMaster.set(r.values.款号,r.id);
    for(const r of rows){
      assert(!r.blocked||r.developmentHold&&!r.link,'同款编号与历史已确认归属冲突，未更改款式库。');
      const c=book.cards.get(label(r));
      if(c){c.tables[r.table]=(c.tables[r.table]||0)+1;c.refs.push(r)}
      const rowBatch=r.id.split('/')[0],rowEv=eventById.get(rowBatch);
      const first=book.firstSeen?.get(rowKey(r));
      const masterProof=r.link?.对照||(r.link?.款号?styleMaster.get(r.link.款号)||null:null);
      const masterBatch=masterProof?masterProof.split('/')[0]:null;
      const masterEv=masterBatch?eventById.get(masterBatch):null;
      const businessDay=r.values.业务日||r.values.评审时间?.slice(0,10)||r.values.业务时间?.slice(0,10)||r.values.快照时间?.slice(0,10)||null;
      const masterMs=masterEv?.at?Date.parse(masterEv.at):NaN,rowMs=rowEv?.at?Date.parse(rowEv.at):NaN;
      const lateBackfill=!!(masterEv&&!main(r.table)&&((Number.isFinite(masterMs)&&Number.isFinite(rowMs)&&masterMs>rowMs)||(businessDay&&masterEv.day>businessDay)));
      book.provenance.set(r.id,{
        rowBatch,rowBatchDay:rowEv?.day||'',
        firstAvailableAt:first?.at||rowEv?.at||null,firstAvailableBatch:first?.batch||rowBatch,
        revisedAt:rowEv?.at||null,businessDay,observationDay:r.values.观察日||null,
        masterProof,masterBatch,masterDay:masterEv?.day||null,masterAt:masterEv?.at||null,lateBackfill
      });
    }
    book.vectors=0;
    for(const [k,p] of book.photos){
      assert(!byOwner.has(p.hash)||byOwner.get(p.hash)===k,'同一张原图不能同时作为两款或两种类型。');
      byOwner.set(p.hash,k);
      const c=book.cards.get(p.style);
      assert(c,'原图没有对应主款，请补入商品表或款号清单。');
      c.images.push(p);if(p.feature)book.vectors++;
    }
    // 老版本允许超过两张细节。保留可回读的历史记录，禁止新批次继续增加。
    const legacy=new Set(book.events.filter(e=>!e.photoPolicy).map(e=>e.id));
    for(const c of book.cards.values()){
      const problem=cat.photoProblem(c.images.map(x=>x.view));
      if(problem){
        const historical=c.images.length<=5&&c.images.filter(x=>x.view===cat.views[2])
          .every(x=>legacy.has(x.proof?.split('/')[0]));
        assert(historical,problem+'，请检查同款的图片组合。');
      }
      c.images.sort((a,b)=>cat.photoOrder.indexOf(a.view)-cat.photoOrder.indexOf(b.view));
    }
    for(const [style,marks] of book.styleTags){
      assert(book.cards.has(style),'款式标签没有对应的原款号。');
      book.cards.get(style).labels=marks;
    }
    book.binding=snapshot.binding;
    return book;
  }
  function stage(book,e){
    assert(!e.pending&&e.changed,'有未处理的冲突或没有需要保存的变化。');
    const copy=empty(book.scope);
    for(const [k,v] of book.rows)copy.rows.set(k,{...v});
    copy.brandIdentity={...book.brandIdentity};
    copy.purchaseReviews=new Map(book.purchaseReviews||[]);
    copy.events=book.events.slice();
    copy.journal=book.journal?book.journal.slice():[];
    copy.firstSeen=new Map(book.firstSeen||[]);
    copy.rules=new Map(book.rules);copy.photos=new Map(book.photos);
    copy.styleTags=new Map(book.styleTags);
    copy.featureReviews=new Map(book.featureReviews);
    replay(copy,e);
    return rebuild(copy);
  }
  function dailyReview(book){
    const info=summarize(book);
    const links=[],day=queryDay(book);
    for(const r of book.rows.values()){
      if(main(r.table)||expired(r,day)||r.liveReview)continue;
      const prov=book.provenance?.get(r.id)||null;
      links.push({id:r.id,table:r.table,style:label(r)||null,basis:r.link?.依据||r.unbound||null,
        masterProof:prov?.masterProof||null,masterBatch:prov?.masterBatch||null,masterDay:prov?.masterDay||null,
        masterAt:prov?.masterAt||null,firstAvailableAt:prov?.firstAvailableAt||null,revisedAt:prov?.revisedAt||null,
        businessDay:prov?.businessDay||null,lateBackfill:!!prov?.lateBackfill});
    }
    return {mode:'daily_review',scope:book.scope,latestBatchDay:info.latestBatchDay,maxBusinessDay:info.maxBusinessDay,
      latestWriteAt:info.latestWriteAt,events:book.events.length,lateBackfillCount:links.filter(x=>x.lateBackfill).length,links};
  }
  // 未配行入库后可以直接确认，不要求再次持有原始文件。与导入共用配款、冲突与事务规则。
  function resolveEvent(book,row,decision,id){
    const old=book.rows.get(rowKey(row));
    assert(old&&old===row&&old.unbound&&!old.blocked,'这条记录已更改，或存在编号冲突。请重新打开未配清单。');
    const [prior,ref]=old.id.split('/');
    const source=book.events.find(e=>e.id===prior),part=ref.split('-')[0];
    const evidence=source?.sources.find(s=>s.part===part&&s.table===old.table);
    assert(evidence,'原始批次定位缺失，不能修改本条配款。');
    const r={...old,id:ref},result={scope:book.scope,day:source.day,rows:[r],sources:[{...evidence,zone:'common'}]};
    bind(result,{book,links:{[ref]:decision}});
    r.chosen.confirmedFor=old.id;
    const x=buildEvent(book,result,[],{},new Map(),{[ref]:'new'},id);
    assert(x.meta.stats.updates===1&&!x.pending&&x.rows.length===1,'未找到可确认的业务行。');
    x.meta.confirmedFor=old.id;
    return x;
  }
  function detail(book,{query='',page=0,style='',offset=0,mode='styles',day}={}){
    const asOf=queryDay(book,day);
    const grants=cat.tags.rightsIndex(book.rows.values());
    const preview=p=>p.feature&&cat.tags.permitted(grants(p.hash,p.style,asOf),'内部预览');
    const txt=cat.fold(query).slice(0,70),list=[],limit=12;
    let count=0;
    const info=summarize(book);
    if(mode==='events')return {info,events:book.events.slice().reverse().slice(page*limit,(page+1)*limit).map(({id,at,day,stats,confirmedFor})=>({id,at,day,stats,confirmedFor})),count:book.events.length};
    const entity=book.cards.get(style);
    if(mode==='unbound'||entity){
      const active=entity?entity.refs:[...book.rows.values()].filter(r=>r.unbound);
      for(let i=active.length-1;i>=0;i--){
        const r=active[i];
        if(txt&&!cat.fold(r.id+catalog[r.table].title+JSON.stringify(r.values)).includes(txt))continue;
        if(count++<offset||list.length>=limit)continue;
        const event=book.events[Number(r.id.split('/')[0].slice(1).split('-')[0])-1];
        const history=expired(r,asOf)?{values:{...r.values,已审答复:null},answerReview:'截至 '+asOf+' 答复已失效，仅供历史追溯'}:{};
        list.push({...r,...history,day:event.day,sha:event.sources.find(s=>s.part===r.id.split('/')[1].split('-')[0])?.sha256});
      }
      return {info,entity:entity?{no:entity.no,name:entity.name,skus:entity.skus.length,tables:entity.tables,labels:entity.labels,
        images:imageRows(entity.images,(x,type,serial)=>({angle:x.view,type,serial,sha:x.hash,thumb:preview(x)?x.feature.thumb:'',origin:x.proof}))}:null,rows:list,count};
    }
    for(const c of book.cards.values()){
      if(txt&&!cat.fold(c.no+' '+c.name).includes(txt)&&!c.skus.some(r=>cat.fold(r.values.SKU编码).includes(txt)))continue;
      if(count++<page*limit||list.length>=limit)continue;
      list.push({no:c.no,name:c.name,skus:c.skus.length,rows:c.refs.length,photos:c.images.length,thumb:c.images.find(preview)?.feature.thumb,review:c.tables.D01||0});
    }
    return {info,styles:list,count};
  }
  function exportBook(book,{day}={}){
    const asOf=queryDay(book,day);
    const active=[],history=[],pending=[],production=[];
    for(const r of book.rows.values()){
      if(expired(r,asOf))history.push(r);
      else if(r.liveReview)pending.push(r);
      else active.push(r);
      if(r.productionReview)production.push(r);
    }
    const encoder=new TextEncoder();
    const files=Object.create(null);
    const jsonl=(name,iter,project)=>{
      const rows=[];
      for(const x of iter)rows.push(JSON.stringify(project(x)));
      files[name]=encoder.encode(rows.join('\n')+(rows.length?'\n':''));
    };
    const wb=createReviewWorkbook(fflate,notify);
    const summary=summarize(book);
    const inUse=r=>!expired(r,asOf)&&!r.liveReview;
    const activeCounts=c=>{
      if(!history.length&&!pending.length)return c.tables;
      const counts={};
      for(const r of c.refs)if(inUse(r))counts[r.table]=(counts[r.table]||0)+1;
      return counts;
    };
    wb.sheet('款式目录',[['款号','款名','色码数','款图数','评审数','当前业务记录含主表'],...[...book.cards.values()].map(c=>[c.no,c.name,c.skus.length,c.images.length,c.tables.D01||0,c.refs.filter(inUse).length])],[20,36,14,14,14,22]);
    const b=summary.binding;
    if(b)wb.sheet('配款统计',[['需配款','首次自动','首次沿用已核规则','首次未配','首次未知','首次自动率（%）','人工确认','最终已配','最终配款率（%）'],
      [b.eligible,b.firstAuto,b.firstRule,b.firstUnbound,b.firstUnknown,b.firstAutoRate??'不可计算',b.manual,b.bound,b.rate??'不可计算']]);
    wb.sheet('批次索引',[['入库批次','资料截止日','入库时间 UTC','新增','更新','跳过相同'],...book.events.map(e=>[e.id,e.day,e.at,e.stats.newRows,e.stats.updates,e.stats.same])],[23,19,28,13,13,13]);
    wb.sheet('业务归属',[['证据','表','归属款号','依据或未配原因','对照证据'],...active.map(r=>[r.id,catalog[r.table].title,label(r),r.link?.依据||r.unbound||(main(r.table)?'主表':'无需配款'),r.link?.对照||''])],[32,28,22,50,32]);
    if(book.styleTags.size)wb.sheet('款式打标',[['款号','款式特征','款式角色','特征来源','角色来源','特征批次','角色批次','特征截止日','角色截止日','特征待核原因','核对状态'],
      ...[...book.styleTags].map(([code,{features:f,role:r,hold,empty,featureBatch}])=>[code,f?.value.join('、')||'',r?.value||'',f?.source||'',r?.source||'',featureBatch||f?.batch||'',r?.batch||'',f?.day||'',r?.day||'',hold?.reason||'',hold?'待核':empty?'留空':f?.value.length?'已确认':'未标注'])],[20,36,16,16,16,25,25,18,18,40,16]);
    if(book.featureReviews.size){
      const reviews=[...book.featureReviews.values()].map(({style,batch,day,evidence:e})=>({
        款号:style,批次:batch,截止日:day,识别版本:e.model,AI预选特征:e.suggested,人工确认特征:e.final,复核结果:cat.tags.verdict(e,e.final),图片摘要:e.hashes
      }));
      wb.sheet('特征复核',[['款号','AI预选特征','人工确认特征','复核结果','识别版本','批次','截止日','依据图数'],
        ...reviews.map(r=>[r.款号,r.AI预选特征.join('、'),r.人工确认特征.join('、'),r.复核结果,r.识别版本,r.批次,r.截止日,r.图片摘要.length])],[23,34,34,14,16,23,18,12]);
      jsonl('款式特征复核.jsonl',reviews,x=>x);
    }
    if(book.purchaseReviews?.size)wb.sheet('采购待核',[['采购单号','行号','交付批','证据','核对方法'],
      ...[...book.purchaseReviews.values()].flatMap(x=>x.refs.map(ref=>[...JSON.parse(x.group),ref,'核实后重交同一原行']))]);
    if(history.length)wb.sheet('失效答复',[['证据','查询日','失效日','状态'],...history.map(r=>[r.id,asOf,r.values.失效日,'已失效，仅供追溯'])]);
    if(pending.length)wb.sheet('过款待核',[['证据','问题'],...pending.map(r=>[r.id,r.liveReview])]);
    if(production.length)wb.sheet('完工待核',[['证据','完工数量','合格入库量','不合格入库量','单位','原因','计入合格率分母'],
      ...production.map(r=>[r.id,r.values.完工数量,r.values.合格入库量,r.values.不合格入库量,r.values.单位,r.productionReview,'否'])]);
    const flow=engine.journey.report([...book.rows.values()]);
    if(flow.materials.length){
      const fields=Object.keys(flow.materials[0]);
      wb.sheet('用料核对',[fields,...flow.materials.map(m=>fields.map(k=>m[k]))]);
    }
    if(flow.delivery.length){
      const fields=['采购单号','行号','交付批','交付节点','供方代号','交付点代号','实到点代号','实际加工厂代号','交付点提示','计入当前订量','本批合格量','验收说明'];
      wb.sheet('交期核对',[fields,...flow.delivery.map(p=>fields.map(k=>Array.isArray(p[k])?p[k].join('、'):p[k]))]);
    }
    files['款式目录.xlsx']=wb.finish();
    if(flow.events||flow.modes.length)engine.journey.write(files,flow);
    files['批次索引.json']=encoder.encode(JSON.stringify({范围:'配款统计覆盖累计库，当前可用记录另按查询日和场次筛选。供企业内部使用，不含原图、缩略图、受限表或模型向量。',汇总:summary,查询日:asOf,当前可用行数:active.length,失效答复:history.length,过款待核:pending.length,批次:book.events.map(({brand,saleReviews,purchaseHolds,...info})=>info)},null,2));
    const current=r=>({证据:r.id,表:r.table,记录:r.values,款号:label(r)||null,配款:r.link||null,...(r.firstMatch?{首次配款:r.firstMatch}:{}),未配原因:r.unbound||null,
      ...(r.chosen?.confirmedFor?{补配原证据:r.chosen.confirmedFor}:{}),...(r.originalResult?{原始评审词:r.originalResult}:{}),...(Object.keys(r.tags||{}).length?{归组:r.tags}:{})});
    const record=r=>({...current(r),...(r.table==='Q01'?{提示:r.productionReview?[r.productionReview]:[],计入合格率分母:!r.productionReview&&+r.values.完工数量>0}:{}),
      ...(r.table==='C02'?{查询日:asOf,答复状态:'有效期内，需核对适用范围'}:{}),
      ...(r.purchaseHolds?.length?{待核证据:r.purchaseHolds}:{}),...(r.cancelConfirmed?{撤单已确认:true}:{})});
    jsonl('有效记录.jsonl',active,record);
    if(history.length)jsonl('失效答复.jsonl',history,r=>({...current(r),查询日:asOf,原因:'已到失效日，仅供历史追溯'}));
    if(pending.length)jsonl('过款待核.jsonl',pending,r=>({...current(r),原因:r.liveReview}));
    if(book.purchaseReviews?.size)jsonl('采购待核.jsonl',book.purchaseReviews.values(),x=>({原单行及交付批:JSON.parse(x.group),证据:x.refs}));
    if(book.journal?.some(e=>e.rows.some(r=>r.cancelConfirmed)))jsonl('采购变更历史.jsonl',
      book.journal.flatMap(e=>e.rows.filter(r=>r.table==='S02.order')),r=>({证据:r.id,记录:r.values,撤单已确认:!!r.cancelConfirmed}));
    jsonl('款式档案.jsonl',book.cards.values(),c=>({款号:c.no,款名:c.name,...(c.labels?{款式角色:c.labels.role?.value||null,款式特征:c.labels.features?.value||[],标签记录:c.labels,
      ...(c.labels.hold?{特征待核:true,特征待核原因:c.labels.hold.reason,色款特征差异:c.labels.hold.colors}:{}),
      ...(c.labels.empty?{特征留空:true}:{})}:{}),色码:c.skus.map(r=>r.values),各表条数:activeCounts(c),证据:c.refs.filter(inUse).map(r=>r.id),款图:imageRows(c.images,(p,图片类型,序号)=>({图片类型,序号,角度:p.view,SHA256:p.hash,来源:p.proof,原图卷:p.volume,路径:p.path}))}));
    jsonl('未配款.jsonl',active.filter(r=>r.unbound),record);
    return fflate.zipSync(files,{level:5,mtime:new Date(2000,0,1)});
  }
  return {rowEventTime,empty,summarize,buildEvent,replay,rebuild,stage,resolveEvent,detail,exportBook,dailyReview};
}
if(typeof module!=='undefined')module.exports={makeRegistry};
