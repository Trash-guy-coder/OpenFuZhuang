'use strict';
function makeVision(ai,cat,imageCheck,notify=()=>{}){
  const cache=new WeakMap();
  const decode=s=>Uint8Array.from(atob(s),x=>x.charCodeAt(0));
  function vectors(sig){
    if(!cache.has(sig)){
      const v=Float32Array.from(decode(sig.vec),x=>x-128);
      let length=0;for(const n of v)length+=n*n;
      const norm=Math.sqrt(length)||1;
      for(let i=0;i<v.length;i++)v[i]/=norm;
      cache.set(sig,{v,rgb:decode(sig.pixels)});
    }
    return cache.get(sig);
  }
  function similarity(a,b){
    const x=vectors(a),y=vectors(b);
    let cos=0,diff=0;
    for(let i=0;i<x.v.length;i++)cos+=x.v[i]*y.v[i];
    for(let i=0;i<x.rgb.length;i++)diff+=(x.rgb[i]-y.rgb[i])**2;
    const mse=Math.sqrt(diff/x.rgb.length)/255;
    return Math.min(99,Math.round(100*(.84*Math.max(0,(cos-.48)/.52)+.16*Math.max(0,1-3.5*mse))));
  }
  const view=s=>s.view<0?'':cat.views[s.view];
  const summary=s=>({thumb:s.thumb,view:view(s),category:s.category,uncertain:s.gap<70||!view(s)});
  async function feature(src){
    try{return await ai.picture(src.blob)}catch(e){
      throw Error('本机看图失败，请检查静态图片、浏览器内存和模型文件。'+(/本机模型/.test(e.message)?e.message:''));
    }
  }
  async function readAsset(asset){
    const meta=await imageCheck.inspect(asset);cat.assert(!meta.problem,meta.problem);
    return {blob:new Blob([await imageCheck.checked({asset,meta})],{type:meta.mime}),hash:meta.hash};
  }
  async function fromFile(blob){
    cat.assert(blob&&/^image\/(?:jpeg|png|webp)$/.test(blob.type)&&blob.size<=32*1024*1024,'请选择本机 JPG、PNG 或 WebP 静态图。');
    return readAsset({size:blob.size,read:async()=>new Uint8Array(await blob.arrayBuffer())});
  }
  function licensed(book,current){
    const rights=cat.tags.rightsIndex(current?.result?.rows,book?.rows.values());
    return (hash,style)=>{const grant=rights(hash,style,current?.result?.day);
      return cat.tags.permitted(grant,'本机识别')&&cat.tags.permitted(grant,'内部预览')};
  }
  function entries(book,current,memo){
    const can=licensed(book,current);
    const refs=new Map();
    if(book)for(const p of book.photos.values())if(p.feature&&can(p.hash,p.style))refs.set(p.hash,p);
    for(const p of current?.result?.photos?.items||[]){
      const sig=memo.get(p.SHA256);
      if(sig&&can(p.SHA256,p.款号))refs.set(p.SHA256,{style:p.款号,view:p.角度,hash:p.SHA256,feature:sig});
    }
    return refs;
  }
  async function index(book,current,memo,cap,stop=()=>false,possible=current?.result?.photos?.items||[]){
    const had=entries(book,null,memo);
    let n=0,skipped=0;
    const next=[];
    const can=licensed(book,current);
    for(const p of possible){
      if(!can(p.SHA256,p.款号)){skipped++;continue}
      if(had.has(p.SHA256))memo.set(p.SHA256,had.get(p.SHA256).feature);
      if(!memo.has(p.SHA256))next.push(p);
    }
    const count=Math.min(next.length,cap||next.length);
    for(const p of next.slice(0,count)){
      if(stop())break;
      const src=await current.sourcePicture(p.路径);
      cat.assert(src.hash===p.SHA256,'原图有变化，已暂停图像索引。');
      if(p.宽<40||p.高<40){skipped++;memo.set(p.SHA256,null)}
      else memo.set(p.SHA256,await feature(src));
      notify('提取本机图像特征',++n,count);
    }
    return {built:next.slice(0,n).filter(p=>memo.get(p.SHA256)).length,skipped,pending:next.length-n};
  }
  function nearest(src,sig,refs){
    const best=new Map();
    for(const ref of refs.values()){
      const exact=src.hash===ref.hash;
      const score=exact?100:similarity(sig,ref.feature);
      if(score<24||best.get(ref.style)?.score>=score)continue;
      best.set(ref.style,{style:ref.style,view:ref.view,score,exact,thumb:ref.feature.thumb});
    }
    return [...best.values()].sort((a,b)=>b.score-a.score||a.style.localeCompare(b.style)).slice(0,5);
  }
  async function query(src,book,current,memo,excludeSelf=false){
    const refs=entries(book,current,memo);
    cat.assert(licensed(book,current)(src.hash,src.style),'请先核准该图片的内部预览和本机识别用途。');
    const exact=refs.get(src.hash);
    const sig=exact?.feature||await feature(src);
    if(excludeSelf)refs.delete(src.hash);
    const confirmedView=(!excludeSelf&&exact&&(!src.style||src.style===exact.style))?exact.view:'';
    return {query:summary(sig),hash:src.hash,style:src.style||'',view:src.view||'',confirmedView,
      matches:nearest(src,sig,refs),refs:refs.size,signature:sig};
  }
  function rowImage(r,parts,plans){
    if(!r||!r.unbound||r.zone!=='common'||r.blocked)return null;
    const p=parts.find(p=>p.id===r.part);
    if(!p?.pics?.length||p.locked)return null;
    const labels=cat.headersOf(p,plans[p.id].header);
    const found=p.pics.filter(x=>x.n===r.line&&x.col!==null&&x.asset&&!x.issue&&
      /^(商品主图|商品图片|产品主图|商品图|款图|款式图|主图|货品图片|宝贝图片|产品图片|主图片)$/.test(cat.fold(labels[x.col])));
    return found.length===1?found[0].asset:null;
  }
  return {licensed,query,similarity,nearest,index,readAsset,rowImage,entries,fromFile};
}
if(typeof module!=='undefined')module.exports={makeVision};
