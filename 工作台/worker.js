'use strict';
// 构建时注入标准、开源库与纯虚构样表。此 Worker 没有任何网络操作。
const db=GALAXY_DB,kit=createKit(db);
const sha=async bytes=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(v=>v.toString(16).padStart(2,'0')).join('');
let lastUpdate=0;
function notify(title,n,total){
  if(Date.now()-lastUpdate<120&&(!total||n!==total))return;
  lastUpdate=Date.now();
  self.postMessage({progress:{title,n,total}});
}
const deps={photoSchema:GALAXY_PHOTO_SCHEMA,createReviewWorkbook,Papa,XLSX,fflate,sha,zip,GalaxySax,GalaxyHash,notify};
const cat=makeCatalog(db,kit);
const streams=makeStreams(cat,deps);
const intake=makeIntake(db,kit,cat,deps,streams,makeXlsxReader);
const engine=makeCleaner(db,kit,cat);
const output=makeOutput(db,cat,engine,deps);
const mapping=makeRules(db,cat,engine,sha);
const ai=makeInference(ort,GALAXY_REFERENCES,localWeight,notify);
const learned=makeUnderstanding(db,cat,ai),assistant=makeDeskAssistant();
const checker=makeImageCheck(cat,deps,streams);
const album=makeAlbum(cat,engine,deps,streams,checker);
const registry=makeRegistry(db,cat,engine,learned,deps),vault=makeVault(registry,cat,deps);
const desk=makeWorkspace(registry,vault,makeVision(ai,cat,checker,notify),engine.linker,learned,cat);
const localOptions=opts=>({...opts,book:desk.book()});
let parts=[],plans={},result=null,current=null,previewSeq=0;
const tagFeatures=makeFeatureStream(cat.tags,ai,makeFeatureVision(GALAXY_FEATURES),()=>current);
// 预览有独立消息通道，不占用清洗的应答。切换行、表或批次后抛弃上一个请求的结果。
let comparison,visible,renderSeq=0,zoomSeq=0;
const tagPictures=makeTagPictures(()=>comparison??=makeComparison(cat,engine,album,checker,parts,plans,current,desk.book()));
function forgetComparison(){
  tagFeatures({type:'tagCancel'});
  tagPictures({type:'tagStop'});
  comparison=null;visible=null;renderSeq++;zoomSeq++;
}
async function compare(msg){
  const token=msg.token;
  if(msg.type==='compareZoom'){
    const view=visible,seq=++zoomSeq;
    if(view?.token!==token)return;
    let blob;
    try{blob=await view.page.preview(msg.key,true)}catch{}
    if(view===visible&&seq===zoomSeq)self.postMessage({compare:token,zoom:msg.key,blob});
    return;
  }
  const seq=++renderSeq;
  visible=null;
  if(msg.type==='compareStop')return;
  try{
    comparison??=makeComparison(cat,engine,album,checker,parts,plans,current,desk.book());
    const page=comparison.page(msg);
    visible={token,page};
    self.postMessage({compare:token,manifest:page.manifest});
    const uncertain=new Set(msg.mode==='sheet'&&cat.pictureTable(plans[msg.part]?.table)?
      page.manifest.groups.flatMap(g=>g.pics.filter(p=>!p.view).map(p=>p.key)):[]);
    const suggest=[];
    for(const key of page.keys){
      if(seq!==renderSeq)break;
      let blob;
      try{blob=await page.preview(key)}catch{}
      if(seq===renderSeq)self.postMessage({compare:token,key,blob});
      if(blob&&uncertain.has(key)&&await page.canSuggest(key))suggest.push([key,blob]);
    }
    if(seq===renderSeq&&msg.mode==='rows'&&page.manifest.groups[0]?.raw){
      const hit=await page.samePhoto();
      if(hit&&seq===renderSeq)self.postMessage({compare:token,hit});
    }
    // 先显示本行所有图片，再用本机模型给未标类型的样图提供建议，不写回列映射。
    for(const [key,blob] of suggest){
      if(seq!==renderSeq)break;
      try{
        const f=await ai.picture(blob),view=cat.views[f.view];
        if(seq===renderSeq&&view)self.postMessage({compare:token,key,suggest:cat.photoKind(view)});
      }catch{break}
    }
  }catch{if(seq===renderSeq)self.postMessage({compare:token,failed:true})}
}
const media=()=>({only:!parts.length&&!!parts.media?.loose.length,count:parts.media?.loose.length||0,ignored:parts.media?.ignored||0,bytes:parts.media?.total||0,
  zips:parts.media?.zips||0,placements:parts.reduce((n,p)=>n+(p.pics?.length||0),0)});
const info=()=>({plans,media:media(),info:parts.map(p=>mapping.describe(p,plans[p.id]))});
async function invoke(msg){
  if(['load','plan','apply','check','addPhotos','nextBatch','libOpen','libSave','libUndo','libDelete','libAdopt'].includes(msg.type))forgetComparison();
  if(msg.type==='pauseVision'){desk.pause();return}
  if(msg.type==='libOpen'&&parts.length)throw Error('请先清空当前批次，再切换品牌。');
  if(['libDelete','libUndo','libResolve'].includes(msg.type))cat.assert(!parts.length&&!parts.media?.loose.length,'请先清空当前批次。');
  if(msg.type==='libAdopt'){
    const lib=await desk.run(msg);
    await cat.tags.identify(result,sha);
    return {...lib,tagProof:result.tagProof};
  }
  if(/^lib|^match|^vision/.test(msg.type))return desk.run(msg);
  switch(msg.type){
    case 'suggestTask':{
      if(typeof msg.text!=='string'||msg.text.length>100||assistant.interpret(msg.text).kind!=='unknown')return '';
      try{return assistant.suggest(await ai.rankTasks(msg.text,assistant.anchors))}
      catch{return ''}
    }
    case 'reviewTasks':{
      if(!result?.zones.common)return [];
      const groups=output.reviewGroups(result.rows.filter(r=>r.zone==='common'));
      return groups.filter(g=>msg.unbound?g.state==='可用未配款':g.state==='待核').slice(0,6);
    }
    case 'needPhotos':return output.imageChecklist(result,msg.category);
    case 'nextBatch':{
      parts=[];plans={};current=null;result=null;desk.reset();
      return desk.info();
    }
    case 'ready':return {catalog:cat.catalog,zones:cat.zoneNames,lexicon:engine.lexicon,reasons:engine.reasons,
      departments:[...db.departments,...db.specialists].map(({name,start,boundary,ids})=>{
        const reports=ids.map(id=>{
          const {name:title,report,required,oneOf,paths,software,scope,localOnly}=db.sources.find(s=>s.id===id);
          return {id,title,report,required,oneOf,paths,software,scope,localOnly};
        });
        return {name,start,boundary,reports};
      }),
      views:cat.views,maxPerStyle:cat.maxPerStyle,detailLimit:cat.detailLimit,version:output.version,standard:db.version,results:db.results};
    case 'load':{
      if(msg.demo&&desk.book())throw Error('请先锁定当前品牌库，再进入练习。');
      const next=msg.demo?GALAXY_DEMO.map(f=>({name:f.name,bytes:f.png?Uint8Array.from(atob(f.png),x=>x.charCodeAt(0)):new TextEncoder().encode(f.text)})):
        msg.files;
      const parsed=await intake.loadBatch(next,msg.add?parts:[],{book:desk.book(),task:msg.task});
      const updated={};
      for(const p of parsed)if(!msg.add||!plans[p.id])updated[p.id]=await learned.understand(p,desk.book()?.rules);
      if(msg.add)Object.assign(updated,plans);
      parts=parsed;plans=updated;result=null;current=null;
      desk.reset();
      return info();
    }
    case 'plan':{
      const part=parts.find(p=>p.id===msg.id);
      if(!part)throw Error('请选择工作表。');
      const old=plans[msg.id];
      const p=msg.detect?{...await learned.understand(part,null,msg.header,msg.table),use:old.use}:msg.plan;
      const row=mapping.describe(part,p);
      plans[msg.id]=p;result=null;current=null;
      return {plan:p,row};
    }
    case 'check':{
      const candidate=await album.organize(parts,plans,localOptions(msg.options));
      desk.accepted(msg.options.attach);
      current=candidate;result=candidate.result;
      desk.pin(current,parts,plans);
      return result;
    }
    case 'addPhotos':{
      if(!result||msg.files.some(f=>!streams.isPhoto(f.name)&&streams.ext(f.name)!=='zip'))throw Error('此处请只补选 JPG、PNG、WebP 或图片 ZIP。');
      const next=await intake.loadBatch(msg.files,parts,{book:desk.book()});
      const candidate=await album.organize(next,plans,localOptions(msg.options));
      parts=next;current=candidate;result=current.result;
      desk.pin(current,parts,plans);
      return {result,media:media()};
    }
    case 'locate':{
      // 仅查当前待核项。绝对路径、工作簿内文件名和受保护名称不回显，不写入交付包。
      const wanted=new Set(msg.refs.slice(0,15));
      const permitted=new Set((result?.photos?.issues||[]).map(x=>x.位置.split(' · ').at(-1)));
      const list=[];
      for(const f of parts.media?.loose||[]){
        if(!wanted.has(f.ref)||!permitted.has(f.ref))continue;
        const name=f.name.split(/[\\/]/).at(-1);
        list.push([f.ref,cat.safeLabel(name)&&!cat.unsafeValue(name,true)?name:'名称已隐藏']);
      }
      return list;
    }
    case 'volume':{
      if(!current?.volume)throw Error('此批还没有可下载的原图。');
      const sink=msg.handle?await msg.handle.createWritable():undefined;
      return await current.volume(msg.no,sink);
    }
    case 'previews':{
      const session=current,seq=++previewSeq;
      for(const id of msg.ids.slice(0,12)){
        if(seq!==previewSeq||session!==current)break;
        try{
          const blob=await session.preview(id);
          if(seq===previewSeq)self.postMessage({thumb:msg.token,id,blob});
        }catch{self.postMessage({thumb:msg.token,id,error:true})}
      }
      return null;
    }
    case 'journey':{
      if(msg.library){
        if(!desk.book())throw Error('请先打开款式库。');
        return engine.journey.report([...desk.book().rows.values()]);
      }
      if(!result?.zones.common)throw Error('请先整理普通业务资料。');
      return engine.journey.report(result.rows);
    }
    case 'bundle':return await output.bundle(msg.zone==='common'?cat.tags.apply(result,msg.tags):result,msg.zone);
    case 'excel':return output.excel(msg.zone==='common'?cat.tags.apply(result,msg.tags):result,msg.zone);
    case 'checkpoint':return mapping.checkpoint(result,msg.options,msg.zone,msg.tags);
    case 'restore':{
      const {styleTags,...file}=msg.file||{};
      const snapshot=await mapping.restore(result,msg.options,file);
      if(styleTags){
        cat.assert(file.zone==='common','款式打标只能用于普通资料。');
        const candidate=await album.organize(parts,plans,localOptions({...msg.options,...snapshot}));
        const prior=msg.tags?cat.tags.read(result,msg.tags):new Map();
        snapshot.tagEdits=cat.tags.read(candidate.result,styleTags,prior);
        snapshot.tagCursor=styleTags.cursor;
        return snapshot;
      }
      // 二次运行全套校验后才向界面返回可应用的进度，不传递原文件。
      engine.clean(parts,plans,localOptions({...msg.options,...snapshot}));
      return snapshot;
    }
    case 'save':return mapping.recipe(parts,plans,msg.options);
    case 'apply':{
      const applied=await mapping.applyRecipe(parts,plans,msg.recipe,msg.scope);
      plans=applied.plans;result=null;current=null;
      return {...info(),matched:applied.matched,rules:applied.rules};
    }
    default:throw Error('操作未识别。');
  }
}
self.onmessage=async ({data})=>{
  if(data.asset){
    pendingAssets.get(data.asset)?.(data.value);pendingAssets.delete(data.asset);return;
  }
  if(data.type==='pauseVision'){desk.pause();return}
  if(['tagPredict','tagCancel'].includes(data.type))return tagFeatures(data);
  if(['tagPhoto','tagStop'].includes(data.type))return tagPictures(data);
  if(['compare','compareZoom','compareStop'].includes(data.type))return compare(data);
  try{
    const response=await invoke(data);
    if(data.type==='previews')return;
    self.postMessage({ok:true,response},response instanceof Uint8Array?[response.buffer]:[]);
  }catch(e){
    if(data.type==='previews')return;
    const reason=typeof e?.message==='string'&&/[\u4e00-\u9fff]/.test(e.message)?e.message:'暂时无法完成。请核对文件、工作表和列名，或将大表拆小。';
    self.postMessage({ok:false,reason});
  }
};
