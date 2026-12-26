'use strict';
// 助手打标页补看大批原图。只索引已获准的图片摘要，不接收本机路径，也不按文件名推断。
const assert=(ok,msg)=>{if(!ok)throw Error(msg)};
const sha=async bytes=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(v=>v.toString(16).padStart(2,'0')).join('');
const streams=makeStreams({assert},{zip}),checker=makeImageCheck({assert},{sha},streams);
const {limits}=streams;
const refs=new Map();
let serial=0;
// 大批次中未预先计算的款式只从用户重新选择、且摘要相符的原图读取。
let featureStream;
function startFeatures(data){
  const cards=[],index=new Map();
  for(const t of data.tasks.slice(0,3)){
    cards[t.card]={款号:t.style,图片状态:'已配图',图片:t.inputs,图片权限:t.rights};
    for(const p of t.inputs)index.set(p.SHA256,{style:t.style,view:p.角度});
  }
  const job={result:{cards,tagProof:data.proof},async sourcePicture(hash){
    const asset=refs.get(hash);
    assert(asset&&index.has(hash),'缺少本批原图。');
    const meta=await checker.inspect(asset);
    assert(!meta.problem&&meta.hash===hash,'选择的图片已发生变化。');
    const raw=await checker.checked({asset,meta});
    return {...index.get(hash),hash,blob:new Blob([raw],{type:meta.mime})};
  }};
  featureStream.job=job;
  return featureStream(data);
}
if(typeof GALAXY_FEATURES!=='undefined'){
  const ai=makeInference(ort,{fields:{},views:[],categories:[]},localWeight);
  featureStream=makeFeatureStream(makeStyleTags(),ai,makeFeatureVision(GALAXY_FEATURES),()=>featureStream.job);
}
async function scan(files,wanted){
  const targets=new Map(wanted);
  const sizes=new Set(targets.values());
  const assets=[];
  let total=0,archives=0,expanded=0;
  function add(item){
    if(!sizes.has(item.size)||!item.size||item.size>limits.image)return;
    expanded+=item.size;
    assert(assets.length<limits.images&&expanded<=limits.total,'本次图片过多，请分批选择。');
    assets.push(item);
  }
  for(const f of files){
    total+=f.size;
    assert(total<=limits.total&&f.size<=limits.bytes,'单文件最多 8 GiB，本次选择最多 16 GiB。');
    const ext=streams.ext(f.name);
    if(ext==='xlsx'||ext==='zip'){
      assert(++archives<=limits.files,'一次最多选择 18 个压缩包或工作簿。');
      const archive=await streams.archive(f,ext==='xlsx','核对原图');
      for(const path of archive.entries.keys()){
        if(ext==='xlsx'?!/^xl\/media\/[^/]+$/i.test(path):!streams.isPhoto(path))continue;
        add(archive.image(path));
      }
    }else if(streams.isPhoto(f))add({size:f.size,read:async()=>new Uint8Array(await f.arrayBuffer())});
  }
  const hits=new Map();
  let clock=0;
  for(let i=0;i<assets.length&&hits.size<targets.size;){
    if(Date.now()-clock>240){self.postMessage({progress:[i,assets.length]});clock=Date.now()}
    let end=i+1;
    if(assets[i].size<=512*1024)while(end<assets.length&&assets[end].size<=512*1024&&end<i+5)end++;
    await Promise.all(assets.slice(i,end).map(async a=>{
      let digest;
      try{digest=await sha(await a.read())}catch{return}
      if(targets.get(digest)===a.size)hits.set(digest,a);
    }));
    i=end;
  }
  for(const [digest,asset] of hits)refs.set(digest,asset);
  self.postMessage({matched:[...refs.keys()],found:hits.size});
}
self.onmessage=async({data})=>{
  if(data.asset&&featureStream){pendingAssets.get(data.asset)?.(data.value);pendingAssets.delete(data.asset);return}
  if(data.type==='tagCancel')return featureStream?.(data);
  if(data.type==='tagPredict')return featureStream&&startFeatures(data);
  if(data.type==='index'){
    try{await scan(data.files,data.wanted)}catch(e){
      self.postMessage({problem:/[\u4e00-\u9fff]/.test(e.message)?e.message:'原图读取失败，请核对文件格式。'});
    }
    return;
  }
  const turn=++serial;
  if(data.type!=='tagPhoto')return;
  for(const {key,hash} of data.refs){
    if(turn!==serial)return;
    let blob;
    try{if(refs.has(hash))blob=await checker.thumbnail(refs.get(hash),1300)}catch{}
    if(turn===serial)self.postMessage({tagPhoto:data.token,key,blob});
  }
};
