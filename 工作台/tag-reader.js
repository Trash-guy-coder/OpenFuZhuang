'use strict';
// 独立页只读明确的款号清单和商品色码主表。多表配款、纠错和库内查询用完整工作台。
const db=GALAXY_DB,kit=createKit(db);
const sha=async bytes=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(v=>v.toString(16).padStart(2,'0')).join('');
let lastNotice=0;
function notify(title,n,total){
  if(Date.now()-lastNotice<180)return;
  lastNotice=Date.now();self.postMessage({progress:title+(total?'　'+Math.round(n*100/total)+'%':'')});
}
const deps={zip,XLSX,fflate,GalaxySax,GalaxyHash,Papa,sha,notify};
const cat=makeCatalog(db,kit),streams=makeStreams(cat,deps);
const intake=makeIntake(db,kit,cat,deps,streams,makeXlsxReader);
const check=makeImageCheck(cat,deps,streams),engine=makeCleaner(db,kit,cat);
const album=makeAlbum(cat,engine,deps,streams,check),learned=makeUnderstanding(db,cat);
let current,active;
const ai=makeInference(ort,{fields:{},views:[],categories:[]},localWeight);
const tagFeatures=makeFeatureStream(cat.tags,ai,makeFeatureVision(GALAXY_FEATURES),()=>active);
const sendPhoto=makeTagPictures(()=>current);
self.onmessage=async({data})=>{
  if(data.asset){pendingAssets.get(data.asset)?.(data.value);pendingAssets.delete(data.asset);return}
  if(['tagPredict','tagCancel'].includes(data.type))return tagFeatures(data);
  if(['tagPhoto','tagStop'].includes(data.type))return sendPhoto(data);
  try{
    const parts=await intake.loadBatch(data.files);
    const plans={};
    let ignored=0;
    for(const part of parts){
      let p=plans[part.id]=await learned.understand(part);
      // 只为打标读取明确的款号。尺码明细不完整时也能选标签，不生成缺字段的商品记录。
      if(!part.locked&&(!p.table||p.table==='B02'&&cat.verify(part,p).length)){
        const found=[];
        for(let h=0;h<Math.min(part.data.length-1,12);h++){
          const labels=cat.headersOf(part,h);
          if(labels.some(k=>cat.fold(k)==='货号')&&!labels.includes('款号'))continue;
          const simple=cat.auto(part,h,'D05');
          if(!cat.verify(part,simple).length&&simple.map.款号!==undefined)found.push(simple);
        }
        if(found.length===1)p=plans[part.id]=found[0];
      }
      if(!cat.pictureTable(p.table)&&p.table!=='D03'||part.locked||p.confirm||cat.verify(part,p).length){p.use=false;ignored++}
    }
    cat.assert(parts.some(p=>plans[p.id].use),'没找到可直接使用的款号表。请提供明确的「款号」列，或先用清洗工作台核对列名和资料类型。');
    const job=await album.organize(parts,plans,{day:data.day,scope:data.scope,forTagsOnly:true});
    const r=job.result;
    cat.assert(r.cards.length,'没有可用的原款号。请将编号保留为文本，核对空值和重复行，或使用完整清洗工作台。');
    active=job;current=makeComparison(cat,engine,album,check,parts,plans,job);
    const warnings=[r.photos?.stats.rightsPending?'有图片授权待核，加入 D03 后可预览或识别':'',ignored?'跳过 '+ignored+' 张非主表或需要核实列名的工作表':'',
      r.stats.hold?r.stats.hold+' 条待核记录未纳入':'',
      r.photos?.stats.review||r.photos?.stats.unmatched?'部分图片有冲突或未能配款':''].filter(Boolean);
    self.postMessage({batch:{scope:r.scope,day:r.day,tagProof:r.tagProof,cards:r.cards},warnings});
  }catch(e){
    self.postMessage({error:/[\u4e00-\u9fff]/u.test(e?.message)?e.message:'无法读取，请核对本机文件格式。'});
  }
};
