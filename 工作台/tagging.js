'use strict';
// 款式标签按原款号收一次。只提取白名单枚举，保留待定原因，不把备注、数字或陌生原文带进款卡。
function makeStyleTags(exampleRights){
  const features=['基础款','图案款','质感款','结构款'];
  const roles=['引流款','动销款','利润款'];
  const format='galaxy-style-tags/1';
  const aliases=new Map();
  for(const k of ['款式角色','款式角色(单选)','款式角色(仅限选一)','商品角色','产品角色','款式角色标签','货品角色','stylerole','style_role'])aliases.set(k,'款式角色');
  for(const k of ['款式标签','款式标签(多选)','款式标签(可多选)','styletag','styletags','style_tag','style_tags','款式特征','款式特征(多选)','款式特征(可多选)','款式特征标签','商品特征','stylefeatures','style_features'])aliases.set(k,'款式特征');
  const label=raw=>aliases.get(String(raw||'').normalize('NFKC').toLowerCase().replace(/\s/g,''));
  function columns(table,plan,headers){
    if(table?.zone!=='common')return [];
    const used=new Set([...Object.values(plan.map),...Object.keys(plan.photos||{}).map(Number)]);
    return headers.flatMap((h,i)=>!used.has(i)&&label(h)?[{i,field:label(h)}]:[]);
  }
  const unique=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
  const pick=(items,v)=>items.find(k=>v===k||v===k.slice(0,-1));
  function extract(cols,cells){
    const out={roles:[],features:[],invalid:false,hasRole:false,hasFeature:false,unknownFeature:false};
    for(const {i,field} of cols){
      const isRole=field==='款式角色',raw=cells[i];
      if(isRole)out.hasRole=true;
      const value=typeof raw==='string'?raw.normalize('NFKC').trim():raw==null?'':'?';
      if(!value||/^(?:-+|—|暂无|待定|未定|待补|未标注|待打标|空|null|n\/a)$/i.test(value))continue;
      if(!isRole)out.hasFeature=true;
      const values=value.split(/[\s,、;|/，；]+/u).filter(Boolean);
      if(isRole&&(!values.length||value.length>80)){out.invalid=true;continue}
      if(!isRole&&(!values.length||value.length>80)){out.unknownFeature=true;continue}
      for(const v of values){
        const k=pick(isRole?roles:features,v);
        if(k)(isRole?out.roles:out.features).push(k);
        else if(isRole)out.invalid=true;
        else out.unknownFeature=true;
      }
    }
    return out;
  }
  function fill(card,data){
    const candidates=roles.filter(k=>data?.roles.has(k));
    const reason=candidates.length>1?'同款角色冲突':data?.invalid?'原表角色无法识别':candidates.length?'':data?.hasRole?'原表角色为空':'原表没有角色列';
    card.款式角色=reason?null:candidates[0];
    card.角色来源=reason?'待补':'原表';
    const validFeaturesList=features.filter(k=>data?.features.has(k));
    const colorEntries=data?[...data.byColor.entries()].map(([color,v])=>({颜色:color,特征:features.filter(k=>v.features.has(k)),证据:v.refs[0]})):[];
    const sizeEntries=data?[...data.byColor].flatMap(([,v])=>v.sizes):[];
    const sizeConflict=!!data&&[...data.byColor.values()].some(v=>!v.additive&&new Set(v.sizes.map(x=>x.特征.join('、'))).size>1);
    if(colorEntries.length)card[Symbol.for('ofz.colorEvidence')]=sizeEntries.length?sizeEntries:colorEntries;
    const colorSigs=new Set(colorEntries.map(x=>x.特征.join('、')));
    const colorConflict=colorEntries.length>1&&colorSigs.size>1;
    const blankOnlyColors=data?[...data.blankColors].filter(c=>!data.byColor.has(c)):[];
    const unknownFeature=!!data?.unknownFeature;
    if(sizeConflict){
      card.款式特征=[];card.特征来源='';
      card.特征待核=true;
      card.特征待核原因=unknownFeature?'同款同色尺码特征不一致且含未映射词':'同款同色尺码特征不一致';
      card.色款特征差异=sizeEntries;
    }else if(colorConflict){
      // 同款异色存在不同特征时，保留各方白名单证据，不自动求并集作为真值。
      card.款式特征=[];
      card.特征来源='';
      card.特征待核=true;
      card.特征待核原因=unknownFeature?'同款异色特征不一致且含未映射词':'同款异色特征不一致';
      card.色款特征差异=colorEntries;
    }else if(unknownFeature){
      // 混填未映射词时保留合法项并置为特征待核，不回显未知原文，也不让识图猜测替换。
      card.款式特征=validFeaturesList;
      card.特征来源='';
      card.特征待核=true;
      card.特征待核原因='原表存在未映射特征词';
    }else if(validFeaturesList.length){
      card.款式特征=validFeaturesList;
      card.特征来源='原表';
      if(blankOnlyColors.length)card.未独立标注颜色=blankOnlyColors;
    }else{
      card.款式特征=[];
      card.特征来源='';
      if(data?.hasFeature){
        card.特征待核=true;
        card.特征待核原因='原表存在未映射特征词';
      }
    }
    if(reason)card.补标原因=reason;
    if(reason&&candidates.length)card.角色候选=candidates;
    if(data?.refs.length)card.标签依据=data.refs;
    // 同一标签的早、晚两次独立评审都要能被历史冻结查到，不依赖原表顺序。
    if(data?.reviewRefs?.length)card[Symbol.for('ofz.reviewRefs')]=data.reviewRefs;
    return card;
  }
  function collect(cards,rows,inputs,pictureTable){
    // 仅收已通过的主表行和有确定归属的普通业务行。折叠副本也参与角色冲突检查。
    const groups=new Map(),targets=new Map(),index=new Map(cards.map(c=>[c.款号,c]));
    for(const row of rows){
      if(row.zone!=='common'||!['ok','dupe'].includes(row.status)||row.frozen||row.redacted)continue;
      const code=pictureTable(row.table)?row.values.款号:row.link?.款号||targets.get(row.duplicateOf);
      const card=index.get(code);
      if(!card)continue;
      if((row.values.款名||row.tagName)&&!card.款名)card.款名=row.values.款名||row.tagName;
      if(!inputs.size)continue;
      const input=inputs.get(row.id);
      if(!pictureTable(row.table)&&row.status==='ok')targets.set(row.id,code);
      if(!input)continue;
      if(!groups.has(code))groups.set(code,{roles:new Set(),features:new Set(),refs:[],byColor:new Map(),blankColors:new Set()});
      const g=groups.get(code);
      if(row.table==='D01'&&(input.roles.length||input.hasFeature))(g.reviewRefs??=[]).push(row.id);
      const before=g.roles.size+g.features.size+Number(!!g.invalid)+Number(!!g.unknownFeature);
      for(const k of input.roles)g.roles.add(k);
      for(const k of input.features)g.features.add(k);
      g.hasRole||=input.hasRole;g.invalid||=input.invalid;g.hasFeature||=input.hasFeature;g.unknownFeature||=input.unknownFeature;
      const color=typeof row.values.颜色==='string'?row.values.颜色.trim():'';
      let colorAdded=false;
      if(color){
        if(input.features.length){
          if(!g.byColor.has(color)){g.byColor.set(color,{features:new Set(),refs:[],sizes:[],additive:true});colorAdded=true}
          const slot=g.byColor.get(color);
          const size=row.values.尺码;
          if(size){
            slot.sizes.push({颜色:color,尺码:size,特征:features.filter(k=>input.features.includes(k)),证据:row.id});
            slot.additive&&=row.values.特征填写方式==='逐行补充且各尺码设计相同';
          }
          const prevSize=slot.features.size;
          for(const k of input.features)slot.features.add(k);
          if(slot.features.size>prevSize||!slot.refs.length){slot.refs.push(row.id);colorAdded=true}
        }else if(!input.unknownFeature){
          g.blankColors.add(color);
        }
      }
      if((g.roles.size+g.features.size+Number(!!g.invalid)+Number(!!g.unknownFeature)>before||colorAdded)&&!g.refs.includes(row.id))
        g.refs.push(row.id);
    }
    for(const card of cards)fill(card,groups.get(card.款号));
  }
  const base=c=>({role:c.款式角色||'',features:c.款式特征||[]});
  const current=(c,edits)=>edits.get(c.款号)||base(c);
  // 严格使用本批确认为此款的原图。未配图、旧库缩略图、参考图不参与识别。
  // 同一款式的授权互不继承。授权清单每行绑定一个文件，合同代号可重复。
  const uses=['内部预览','本机识别','外部模型','训练','公开展示'];
  const useNames={'预览':'内部预览','仅限预览':'内部预览','本机AI识别':'本机识别','AI训练':'训练'};
  function purposes(raw){
    const labels=String(raw||'').split(/[、,，;；|/\s]+/).filter(Boolean).map(s=>Object.hasOwn(useNames,s)?useNames[s]:s);
    return labels.every(s=>uses.includes(s))?new Set(labels):new Set();
  }
  const today=()=>new Date(Date.now()+28800000).toISOString().slice(0,10);
  function rightsIndex(rows=[],prior=[]){
    const map=new Map();
    for(const list of [prior,rows])for(const r of list){
      if(r.table!=='D03'||r.status==='dupe')continue;
      const v=r.values,h=v?.文件摘要?.toLowerCase();
      if(!h)continue;
      const ok=r.status==='ok'&&r.zone==='common'&&!r.skip&&!r.frozen&&!r.redacted&&!r.blocked&&
        v.款号&&v.素材代号&&v.授权版次&&v.文件版本&&v.授权依据&&v.到期日&&/^[a-f\d]{64}$/.test(h);
      const requested=purposes(v.用途),permitted=purposes(v.权限范围);
      const entry={style:v.款号,asset:v.素材代号,version:v.文件版本,license:v.授权版次,
        from:v.生效日||'',until:v.到期日,uses:ok?uses.filter(k=>requested.has(k)&&permitted.has(k)):[]};
      // 同一文件遇到多套冲突凭据，等待负责人核清，不能任选一份扩大用途。
      const prev=map.get(h);
      map.set(h,prev===undefined||JSON.stringify(prev)===JSON.stringify(entry)?entry:null);
    }
    return (hash,style,day=today())=>{
      // 仅随项目发布的自绘或 CC0 练习文件。逐字节匹配，用户给出的 D03 优先。
      if(!map.has(hash)&&exampleRights&&Object.hasOwn(exampleRights.files,hash))
        return {status:'公开练习',uses:exampleRights.uses,from:'',until:exampleRights.until};
      const a=map.get(hash);
      if(!a||style&&a.style!==style||!a.uses.length)return {status:'授权待核',uses:[]};
      if(a.from&&day<a.from||day>=a.until)return {status:day>=a.until?'授权到期':'尚未生效',uses:[]};
      return {status:'已核',uses:a.uses,from:a.from,until:a.until};
    };
  }
  const permitted=(permit,use,day=today())=>!!permit?.uses?.includes(use)&&(!permit.from||permit.from<=day)&&day<permit.until;
  const allows=(card,hash,use)=>permitted(card.图片权限?.[hash],use);
  function inputs(c){
    if(c.图片状态!=='已配图'||c.特征来源||c.特征待核||c.款式特征?.length)return [];
    const pics=(c.图片||[]).filter(p=>allows(c,p.SHA256,'本机识别')&&Math.min(p.宽,p.高)>=96&&p.SHA256&&
      ['平铺图','模特上身多视角','设计细节图'].includes(p.图片类型));
    return pics.some(p=>p.图片类型!=='设计细节图')?pics:[];
  }
  const eligible=c=>inputs(c).length>0;
  const reviewable=c=>!!c.补标原因||eligible(c)||!!c.特征待核;
  const basis=c=>JSON.stringify(inputs(c).map(p=>[p.SHA256,p.角度]));
  const featurePending=(c,v={})=>
    (eligible(c)&&!c.特征复核&&!c.特征留空&&!v.empty&&!(v.features||[]).length&&(!v.review||!!v.review.draft))||
    (!!c.特征待核&&!c.特征留空&&!v.empty&&!v.resolved);
  const done=(c,v=base(c))=>!!v.role&&!featurePending(c,v);
  function featureCounts(cards,edits=new Map()){
    let pending=0,verified=0,corrected=0,only=0;
    for(const c of cards){
      const v=current(c,edits);
      if(featurePending(c,v)){pending++;if(v.role)only++}
      const review=v.review||c.特征复核;
      if(review&&!review.draft){
        verified++;
        if(!unique(review.suggested,v.features))corrected++;
      }
    }
    return {pending,only,verified,corrected};
  }
  const validFeatures=v=>Array.isArray(v)&&v.length<=features.length&&unique(v,features.filter(k=>v.includes(k)));
  const validReview=(v,draft=false)=>!!v&&exact(v,draft?['model','suggested','draft']:['model','suggested'])&&
    v.model==='clip-style/1'&&validFeatures(v.suggested)&&(!draft||validFeatures(v.draft));
  const verdict=(r,f)=>!r?'':unique(r.suggested,f)?(f.length?'确认':'未选'):f.length?'修正':'取消';
  function advance(item,key){
    const {role,features:old}=item;
    if(/^[1-4]$/.test(key)){
      const field=features[Number(key)-1];
      const toggle=xs=>features.filter(k=>k===field?!xs.includes(k):xs.includes(k));
      if(item.empty||item.resolved)return {role,features:toggle(old)};
      return item.review?.draft?{...item,review:{...item.review,draft:toggle(item.review.draft)}}:{...item,features:toggle(old)};
    }
    if(/^[789]$/.test(key))return {...item,role:roles[Number(key)-7]};
    if(key==='clear')return {...item,role:''};
    return item;
  }
  // 草稿和角色选择分开。只有明确确认的候选才进入 features。
  function decide(card,item,suggestion,key){
    if(!card.补标原因&&/^(7|8|9|clear)$/.test(key))return item;
    if(key==='empty'&&item.role&&!item.features.length&&!item.review&&(eligible(card)||!!card.特征待核))
      return {role:item.role,features:[],empty:true,...(eligible(card)?{basis:basis(card)}:{})};
    if(key==='confirm'&&card.特征待核&&!item.review){
      if(!item.role||!item.features.length)return item;
      return {role:item.role,features:item.features,resolved:true};
    }
    let v=item;
    if((key==='confirm'||/^[1-4]$/.test(key))&&suggestion&&eligible(card)&&!v.features.length&&!v.review&&
        suggestion.model==='clip-style/1'&&validFeatures(suggestion.features)&&suggestion.used>0&&
        (!suggestion.basis||suggestion.basis===basis(card))){
      v={...item,review:{model:suggestion.model,suggested:suggestion.features,draft:suggestion.features},basis:basis(card)};
    }
    if(key==='confirm'){
      if(!v.role||!v.review?.draft)return item;
      const {draft,...review}=v.review;
      return {...v,features:draft,review};
    }
    return advance(v,key);
  }
  function update(card,edits,v){
    if(!reviewable(card)||!card.补标原因&&v.role!==card.款式角色)throw Error('已有明确角色的款式无需补标。');
    if(!v.review&&!v.empty&&!v.resolved&&v.role===(card.款式角色||'')&&unique(v.features,card.款式特征))edits.delete(card.款号);
    else edits.set(card.款号,v);
  }
  function project(c,edits){
    const v=edits.get(c.款号);
    if(!v||!reviewable(c))return c;
    if(c.特征待核){
      if(v.resolved&&v.features.length){
        const next={...c,...(c.补标原因?{款式角色:v.role||null,角色来源:v.role?'人工补标':'待补'}:{}),款式特征:v.features,特征来源:'人工补标'};
        delete next.特征待核;delete next.特征待核原因;
        return next;
      }
      if(v.empty&&!v.features.length){
        const next={...c,...(c.补标原因?{款式角色:v.role||null,角色来源:v.role?'人工补标':'待补'}:{}),款式特征:[],特征来源:'',特征留空:true};
        delete next.特征待核;delete next.特征待核原因;
        return next;
      }
      return {...c,...(c.补标原因?{款式角色:v.role||null,角色来源:v.role?'人工补标':'待补'}:{})};
    }
    const verified=v.review&&!v.review.draft&&eligible(c)&&v.basis===basis(c);
    const f=!v.review||verified?v.features:c.款式特征;
    return {...c,...(c.补标原因?{款式角色:v.role||null,角色来源:v.role?'人工补标':'待补'}:{}),款式特征:f,
      特征来源:unique(c.款式特征,f)?c.特征来源:'人工补标',...(verified?{特征复核:v.review}:{}),
      ...(v.empty&&v.basis===basis(c)?{特征留空:true}:{})};
  }
  function statusSummary(cards,edits=new Map()){
    let roleDone=0,rolePending=0,originalValid=0,featureHold=0,manualConfirmed=0,leftEmpty=0,aiPending=0;
    for(const raw of cards){
      const c=project(raw,edits),v=current(raw,edits);
      if(c.款式角色)roleDone++;else rolePending++;
      if(c.特征待核)featureHold++;
      else if(c.特征来源==='原表'&&c.款式特征.length)originalValid++;
      else if(c.特征来源==='人工补标'&&c.款式特征.length)manualConfirmed++;
      else if(c.特征留空)leftEmpty++;
      else if(eligible(raw)&&featurePending(raw,v))aiPending++;
    }
    return {total:cards.length,roleDone,rolePending,originalValid,featureHold,manualConfirmed,leftEmpty,aiPending,
      confirmedForModeling:originalValid+manualConfirmed};
  }
  // 独立、可选的测款多热编码契约：未确认/待核/留空严禁写成 [0,0,0,0] 或自动补基础款。
  function featureVector(card){
    if(card?.特征待核)return {vector:null,status:'hold',reason:card.特征待核原因||'原表特征待核'};
    if(card?.特征留空)return {vector:null,status:'empty',reason:'人工主动留空'};
    if((card?.特征来源==='原表'||card?.特征来源==='人工补标')&&Array.isArray(card.款式特征)&&card.款式特征.length){
      return {vector:features.map(k=>card.款式特征.includes(k)?1:0),status:'confirmed',source:card.特征来源};
    }
    return {vector:null,status:'unconfirmed',reason:'无已确认的款式特征'};
  }
  function counts(cards,edits){
    let imported=0,marked=0,pending=0,conflicts=0,unknown=0;
    for(const card of cards){
      const c=edits?project(card,edits):card;
      if(c.款式角色){
        if(c.角色来源==='原表')imported++;else marked++;
      }else{
        pending++;
        if(c.补标原因==='同款角色冲突')conflicts++;
        if(c.补标原因==='原表角色无法识别')unknown++;
      }
    }
    return {total:cards.length,imported,marked,pending,conflicts,unknown};
  }
  const widths=[23,40,16,15,15,25,32,45,32,16,18,15,42];
  const matrix=cards=>[['款号','款式特征','款式角色','角色来源','特征来源','补标原因','原表角色候选','原表标签依据','AI预选特征','特征复核','识别版本','特征待核','特征待核原因'],...cards.map(c=>[
    c.款号,c.款式特征.join('、'),c.款式角色||'',c.角色来源,c.特征来源,c.补标原因||'',(c.角色候选||[]).join('、'),(c.标签依据||[]).join('、'),
    c.特征复核?.suggested.join('、')||'',c.特征留空?'留空':verdict(c.特征复核,c.款式特征),c.特征复核?.model||'',c.特征待核?'是':'',c.特征待核原因||''
  ])];
  // 将进度绑定到可复核的普通区来源、款号、原表标签和图片，绝不按上一次的行序套用。
  async function identify(result,sha,forTagsOnly=false){
    if(!result.cards.length)return;
    const spec=result.sources.filter(s=>s.zone==='common').map(s=>[s.part,s.sha256,s.table,s.sheet,s.header,s.map,s.fixed,s.photos]);
    const list=result.cards.map(c=>[c.款号,c.款式角色,c.款式特征,c.补标原因,c.图片?.length?c.图片.map(p=>[p.角度,p.SHA256]):[],...(c.特征待核?[c.特征待核原因||true]:[])]);
    result.tagProof=await sha(new TextEncoder().encode(JSON.stringify([format,result.scope,forTagsOnly?'standalone':result.day,spec,list])));
  }
  function file(batch,edits,cursor=''){
    return {format,scope:batch.scope,day:batch.day,proof:batch.tagProof,cursor,
      changes:[...edits].map(([style,v])=>({style,role:v.role,features:v.features,...(v.review?{review:v.review}:v.empty?{empty:true}:v.resolved?{resolved:true}:{})}))};
  }
  const exact=(v,keys)=>!!v&&Object.getPrototypeOf(v)===Object.prototype&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
  function read(batch,data,existing=new Map(),forTagsOnly=false){
    if(!exact(data,['format','scope','day','proof','cursor','changes'])||data.format!==format||!batch.tagProof||
      data.scope!==batch.scope||(!forTagsOnly&&data.day!==batch.day)||typeof data.day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(data.day)||data.proof!==batch.tagProof||!Array.isArray(data.changes)||data.changes.length>batch.cards.length)
      throw Error('打标进度与本批资料、代号或日期不一致，请使用原批次的文件。');
    const valid=new Map(batch.cards.filter(reviewable).map(c=>[c.款号,c])),seen=new Set(),merged=new Map(existing);
    if(data.cursor!==''&&!valid.has(data.cursor))throw Error('打标进度中的停留款号无效。');
    for(const item of data.changes){
      const expectedKeys=item?.review?['style','role','features','review']:item?.empty===true?['style','role','features','empty']:item?.resolved===true?['style','role','features','resolved']:['style','role','features'];
      if(!exact(item,expectedKeys)||!valid.has(item.style)||seen.has(item.style)||
        !(item.role===''||roles.includes(item.role))||!validFeatures(item.features))throw Error('打标文件含重复款号、未经确认的标签或已有角色的款式。');
      const c=valid.get(item.style);
      if(!c.补标原因&&item.role!==c.款式角色)throw Error('打标文件不能更改原表角色。');
      if(item.empty&&(!(eligible(c)||c.特征待核)||item.features.length))throw Error('留空记录与原表不符。');
      if(item.resolved&&(!c.特征待核||!item.features.length))throw Error('特征复核确认与原表待核状态不符。');
      if(item.review&&(!eligible(c)||!validReview(item.review,!!item.review.draft)||item.review.draft&&item.features.length))
        throw Error('打标进度中的图片建议或复核状态无效。');
      const prior=merged.get(item.style);
      if(prior&&(prior.role!==item.role||!unique(prior.features,item.features)||prior.empty!==item.empty||prior.resolved!==item.resolved||JSON.stringify(prior.review)!==JSON.stringify(item.review)))
        throw Error('已有打标与文件不一致，未覆盖本次选择。');
      seen.add(item.style);update(c,merged,{role:item.role,features:item.features,...(item.review?{review:item.review,basis:basis(c)}:item.empty?{empty:true,...(eligible(c)?{basis:basis(c)}:{})}:item.resolved?{resolved:true}:{})});
    }
    return merged;
  }
  function apply(result,data){
    if(!data)return result;
    const edits=read(result,data);
    return {...result,cards:result.cards.map(c=>project(c,edits))};
  }
  return {rightsIndex,permitted,allows,uses,today,features,roles,label,columns,extract,collect,fill,base,current,advance,update,project,counts,statusSummary,featureVector,matrix,identify,file,read,apply,
    inputs,basis,eligible,reviewable,done,decide,featurePending,featureCounts,widths,validReview,verdict};
}
if(typeof module!=='undefined')module.exports={makeStyleTags};
