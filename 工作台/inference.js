'use strict';
// 所有推理都在离线工作线程内执行。权重嵌入本页，按需要解码。无网络加载器。
function makeInference(ort,reference,assets,notify=()=>{},localLoader=''){
  const unit=x=>{let m=0;for(const n of x)m+=n*n;m=Math.sqrt(m)||1;return Float32Array.from(x,n=>n/m)};
  function dot(a,b){let v=0;for(let i=0;i<a.length;i++)v+=a[i]*b[i];return v}
  let wasm,tokenMap;
  const sessions=new Map(),embeddings=new Map();
  const fields=Object.entries(reference.fields).map(([name,vecs])=>[name,vecs.map(unit)]);
  const views=reference.views.map(unit),cats=reference.categories.map(unit);
  const asset=async name=>{
    const bytes=await assets(name);
    if(!bytes?.length)throw Error('离线模型文件缺失，请重新打开完整版。');
    return bytes;
  };
  async function session(kind){
    if(!wasm)wasm=(async()=>{
      ort.env.logLevel='error';
      ort.env.wasm.numThreads=1;
      ort.env.wasm.proxy=false;
      ort.env.wasm.wasmBinary=await asset('ort-wasm-simd-threaded.wasm');
      if(localLoader){
        ort.env.wasm.wasmPaths={mjs:localLoader};
        return;
      }
      // blob: 没有相对目录。WASM 已作为字节提供，仅替换 Emscripten 的备用相对 URL。
      const original=new TextDecoder().decode(await asset('ort-wasm-simd-threaded.mjs'));
      const loader=original.replace('(new URL("ort-wasm-simd-threaded.wasm",import.meta.url)).href','"ort-wasm-simd-threaded.wasm"');
      if(loader===original)throw Error('本机推理组件版本不一致。');
      ort.env.wasm.wasmPaths={mjs:URL.createObjectURL(new Blob([loader],{type:'text/javascript'}))};
    })();
    await wasm;
    if(!sessions.has(kind)){
      notify(kind==='zh'?'载入本机中文语义模型':'载入本机图像模型',0,0);
      const promise=asset(kind+'.onnx').then(data=>ort.InferenceSession.create(data,{
        executionProviders:['wasm'],graphOptimizationLevel:'all',enableCpuMemArena:true}));
      sessions.set(kind,promise);
    }
    return sessions.get(kind);
  }
  function tokens(s){
    const ids=[101];
    for(const word of s.normalize('NFKC').toLowerCase().match(/[a-z0-9]+|[^\s]/gu)||[]){
      let i=0;
      while(i<word.length){
        let j=word.length;
        while(i<j&&!tokenMap.has((i?'##':'')+word.slice(i,j)))j--;
        if(i===j){ids.push(100);break}
        ids.push(tokenMap.get((i?'##':'')+word.slice(i,j)));i=j;
      }
    }
    return ids.slice(0,47).concat(102);
  }
  async function encodeTexts(missing,title,accept){
    if(!missing.length)return;
    const net=await session('zh');
    if(!tokenMap)tokenMap=new Map(new TextDecoder().decode(await asset('vocab.txt')).trim().split(/\r?\n/).map((w,j)=>[w,j]));
    for(let i=0;i<missing.length;i+=8){
      const labels=missing.slice(i,i+8),words=labels.map(tokens),n=words.length,width=Math.max(...words.map(w=>w.length));
      const ids=new BigInt64Array(n*width),mask=new BigInt64Array(n*width);
      words.forEach((list,j)=>list.forEach((v,k)=>{ids[width*j+k]=BigInt(v);mask[width*j+k]=1n}));
      const tensor=v=>new ort.Tensor('int64',v,[n,width]);
      const r=await net.run({input_ids:tensor(ids),attention_mask:tensor(mask),token_type_ids:tensor(new BigInt64Array(n*width))});
      const out=r.last_hidden_state.data;
      for(let j=0;j<n;j++){
        const v=unit(out.subarray(j*width*512,j*width*512+512));
        accept(labels[j],v);
      }
      notify(title,Math.min(i+8,missing.length),missing.length);
    }
  }
  async function language(names){
    const missing=[...new Set(names)].filter(k=>!embeddings.has(k));
    await encodeTexts(missing,'理解陌生表头',(label,v)=>{
        const ranks=fields.map(([k,[literal,group]])=>{
          const a=dot(literal,v),b=dot(group,v);
          return [k,Math.max(.65*a+.35*b,.1*a+.9*b)];
        }).sort((a,b)=>b[1]-a[1]);
        if(embeddings.size>=1800)embeddings.delete(embeddings.keys().next().value);
        embeddings.set(label,ranks);
    });
    return new Map(names.map(k=>[k,embeddings.get(k)]));
  }
  // 与字段识别共用本机模型。缓存的只有公开示例向量，用户的提问既不保存也不进入表头缓存。
  let phrases;
  async function rankTasks(question,anchors){
    if(!phrases){
      const examples=Object.entries(anchors).flatMap(([kind,list])=>list.map(text=>[text,kind]));
      const types=new Map(examples),vecs=[];
      await encodeTexts([...types.keys()],'准备本机问答',(text,v)=>vecs.push([types.get(text),v]));
      phrases=vecs;
    }
    const scores=new Map();
    await encodeTexts([question],'理解这句话',(_,q)=>{
      for(const [kind,v] of phrases)scores.set(kind,Math.max(scores.get(kind)??-1,dot(q,v)));
    });
    return [...scores].sort((a,b)=>b[1]-a[1]);
  }
  function order(vec,refs){
    return refs.map((v,i)=>[i,dot(vec,v)]).sort((a,b)=>b[1]-a[1]);
  }
  // 网页和本机助手共用归一化、模型和参照集合。输入为白底等比缩放的 224 × 224 RGBA。
  async function classify(im){
    if(im.length!==4*224*224)throw Error('图片预处理尺寸不一致。');
    const net=await session('vision');
    const x=new Float32Array(3*224*224);
    const mean=[.48145466,.4578275,.40821073],std=[.26862954,.26130258,.27577711];
    for(let j=0;j<3;j++)for(let i=0;i<224*224;i++)x[j*224*224+i]=(im[4*i+j]/255-mean[j])/std[j];
    const r=await net.run({pixel_values:new ort.Tensor('float32',x,[1,3,224,224])});
    const vec=unit(r.image_embeds.data);
    return {vec,v:order(vec,views),c:order(vec,cats)};
  }
  function frame(bitmap){
    const w=bitmap.width,h=bitmap.height,scale=224/Math.max(w,h);
    const canvas=new OffscreenCanvas(224,224),ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true});
    ctx.imageSmoothingQuality='high';ctx.fillStyle='white';ctx.fillRect(0,0,224,224);
    ctx.drawImage(bitmap,(224-w*scale)/2,(224-h*scale)/2,w*scale,h*scale);
    return {canvas,im:ctx.getImageData(0,0,224,224).data};
  }
  async function pixels(blob){
    const bitmap=await createImageBitmap(blob);
    try{return frame(bitmap).im}finally{bitmap.close()}
  }
  async function picture(blob){
    const bitmap=await createImageBitmap(blob);
    try{
      const w=bitmap.width,h=bitmap.height,{canvas,im}=frame(bitmap);
      const {vec,v,c}=await classify(im);
      // 预览按原始比例生成，独立于模型的正方形输入。限制单图字节以免大库备份过重。
      let jpeg;
      for(const [edge,quality] of [[384,.84],[320,.78],[224,.74],[128,.64]]){
        const k=Math.min(1,edge/Math.max(w,h));
        const thumb=new OffscreenCanvas(Math.max(1,Math.round(w*k)),Math.max(1,Math.round(h*k)));
        const t=thumb.getContext('2d',{alpha:false});
        t.imageSmoothingQuality='high';t.fillStyle='white';t.fillRect(0,0,thumb.width,thumb.height);
        t.drawImage(bitmap,0,0,thumb.width,thumb.height);
        jpeg=await thumb.convertToBlob({type:'image/jpeg',quality});
        if(jpeg.size<=24576)break;
      }
      if(jpeg.size>24576)throw Error('款图预览过大，请检查图片。');
      const small=new OffscreenCanvas(10,10),a=small.getContext('2d');
      a.imageSmoothingQuality='high';a.drawImage(canvas,0,0,10,10);
      const pooled=a.getImageData(0,0,10,10).data.filter((_,i)=>i%4!==3);
      const angle=v[0][0]>=reference.viewNames.length||Math.min(w,h)<40?-1:v[0][0];
      const pack=arr=>btoa(String.fromCharCode(...arr));
      return {model:'clip-b32-q8/3',vec:pack(Uint8Array.from(vec,x=>Math.min(255,Math.max(0,128+Math.round(x*480))))),
        pixels:pack(pooled),thumb:pack(new Uint8Array(await jpeg.arrayBuffer())),
        view:angle,gap:Math.round((v[0][1]-v[1][1])*10000),category:angle<0?'':reference.names[c[0][0]]};
    }finally{bitmap.close()}
  }
  return {language,picture,classify,pixels,rankTasks};
}
if(typeof module!=='undefined')module.exports={makeInference};
