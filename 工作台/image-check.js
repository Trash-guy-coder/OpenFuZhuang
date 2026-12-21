'use strict';
// 只接收静态位图。先读尺寸，避免把超大图片交给解码器。浏览器再做逐张解码检查。
function makeImageCheck(cat,{sha},streams){
  const {assert}=cat,{limits}=streams;
  const mut=new WeakMap(),pending=new WeakMap();
  let largeDecode=Promise.resolve(),recovery,pauses=0;
  // 大批量读取中浏览器偶有短时 I/O 或解码失败。同一组共享冷却时间。
  // 每项最多再试两次，每个检查器最多暂停 12 次。文件头、尺寸和摘要不符合时仍直接待核。
  async function retryBrowserIO(run){
    for(let attempt=0;;attempt++){
      try{return await run()}
      catch(e){
        if(attempt>=2||!['NotReadableError','AbortError','InvalidStateError','OperationError','EncodingError'].includes(e?.name))throw e;
        if(!recovery){
          if(pauses>=12)throw e;
          pauses++;
          recovery=new Promise(resolve=>setTimeout(resolve,attempt?260:65)).finally(()=>{recovery=null});
        }
        await recovery;
      }
    }
  }
  function probe(bytes){
    const dv=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    const u16=(i,le=false)=>dv.getUint16(i,le),u32=(i,le=false)=>dv.getUint32(i,le);
    const ascii=i=>String.fromCharCode(...bytes.subarray(i,i+4));
    const n=bytes.length;
    const bad='图片损坏或格式不支持，请另存 JPG、PNG 或 WebP';
    assert(n>=24,bad);
    let width=0,height=0,ext='';
    if(u32(0)===0x89504e47&&u32(4)===0x0d0a1a0a){
      assert(u32(8)===13&&ascii(12)==='IHDR'&&ascii(n-8)==='IEND'&&u32(n-4)===0xae426082,bad);
      width=u32(16);height=u32(20);ext='png';
      let data=false,off=8;
      for(;off+12<=n;){
        const size=u32(off),type=ascii(off+4);
        if(type==='IDAT')data=true;
        assert(type!=='acTL','不接收动图，请导出静态图片');
        off+=12+size;
        if(type==='IEND')break;
      }
      assert(data&&off===n,bad);
    }else if(u16(0)===0xffd8){
      let off=2,scan=false;
      while(off+4<n&&bytes[off]===0xff){
        while(off<n&&bytes[off]===0xff)off++;
        const marker=bytes[off++];
        if(marker===0xda){scan=true;break}
        const len=u16(off);assert(len>=2&&off+len<=n,bad);
        if([0xc0,0xc1,0xc2].includes(marker)){
          assert(len>=8,bad);height=u16(off+3);width=u16(off+5);
        }
        off+=len;
      }
      assert(scan&&u16(n-2)===0xffd9,bad);
      ext='jpg';
    }else if(ascii(0)==='RIFF'&&ascii(8)==='WEBP'&&u32(4,true)+8===n){
      ext='webp';let content=false;
      for(let i=12;i+8<=n;){
        const name=ascii(i),length=u32(i+4,true),o=i+8;
        assert(o+length<=n,bad);
        if(name==='VP8X'){
          assert(!(bytes[o]&2),'不接收动图，请导出静态图片');
          width=1+(u32(o+3,true)>>>8);height=1+(u32(o+6,true)>>>8);
        }else if(name==='VP8 '||name==='VP8L'){
          const lossless=name==='VP8L';
          assert(lossless?bytes[o]===47:bytes[o+3]===157&&u16(o+4)===0x012a,bad);
          const w=lossless?1+(u32(o+1,true)&16383):u16(o+6,true)&16383;
          const h=lossless?1+((u32(o+1,true)>>>14)&16383):u16(o+8,true)&16383;
          assert(!width||width===w&&height===h,bad);
          width=w;height=h;content=true;
        }
        i=o+length+(length%2);
      }
      assert(content,bad);
    }
    assert(width>0&&height>0&&ext,bad);
    assert(width<=16384&&height<=16384&&width*height<=limits.pixels,'图片分辨率过高，请控制在 4800 万像素且单边不超过 16384');
    return {width,height,ext,mime:'image/'+(ext==='jpg'?'jpeg':ext)};
  }
  function inspect(asset){
    if(mut.has(asset))return mut.get(asset);
    if(!pending.has(asset))pending.set(asset,checkOne(asset).finally(()=>pending.delete(asset)));
    return pending.get(asset);
  }
  async function checkOne(asset){
    let info,phase='读取';
    try{
      assert(asset.size>0&&asset.size<=limits.image,'图片为空或大于 32 MiB');
      const bytes=await retryBrowserIO(()=>asset.read());
      assert(bytes.length===asset.size,'图片读取不完整');
      phase='解码';
      const meta=probe(bytes);
      if(typeof createImageBitmap==='function'){
        async function decode(){
          const bitmap=await retryBrowserIO(()=>createImageBitmap(new Blob([bytes],{type:meta.mime}),{resizeWidth:32,resizeHeight:32,resizeQuality:'low'}));
          bitmap.close();
        }
        if(meta.width*meta.height>4000000){
          const task=largeDecode.then(decode);
          largeDecode=task.catch(()=>{});
          await task;
        }else await decode();
      }
      phase='校验';
      info={...meta,size:bytes.length,hash:await retryBrowserIO(()=>sha(bytes))};
    }catch(e){
      const fallback=phase==='解码'?'图片无法解码，请检查或另存为 JPG、PNG 或 WebP':'图片'+phase+'未完成，请检查本机原件后重新选择';
      info={problem:/^(图片|不接收动图)/.test(e.message)?e.message:fallback};
    }
    mut.set(asset,info);return info;
  }
  async function checked({asset,meta}){
    let bytes;
    try{bytes=await retryBrowserIO(()=>asset.read())}catch{throw Error('原图已移动或不可读取，请重新选择。')}
    assert(bytes.length===meta.size&&await retryBrowserIO(()=>sha(bytes))===meta.hash,'原图已改变，请重新导入后再交付。');
    return bytes;
  }
  // 核对页只传缩略图。每次都用已校验的字节，源文件变化时不显示旧图。
  async function thumbnail(asset,edge=1100,known){
    const meta=known||await inspect(asset);
    assert(!meta.problem,meta.problem);
    const bytes=await checked({asset,meta});
    const source=new Blob([bytes],{type:meta.mime});
    if(typeof OffscreenCanvas==='undefined'||typeof createImageBitmap!=='function')return source;
    const bitmap=await createImageBitmap(source);
    try{
      const scale=Math.min(1,edge/Math.max(bitmap.width,bitmap.height));
      const canvas=new OffscreenCanvas(Math.max(1,Math.round(bitmap.width*scale)),Math.max(1,Math.round(bitmap.height*scale)));
      const ctx=canvas.getContext('2d',{alpha:false});
      ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      return await canvas.convertToBlob({type:'image/jpeg',quality:0.88});
    }finally{bitmap.close()}
  }
  return {inspect,checked,probe,thumbnail};
}
if(typeof module!=='undefined')module.exports={makeImageCheck};
