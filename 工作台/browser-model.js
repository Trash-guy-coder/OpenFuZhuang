'use strict';
const pendingAssets=new Map();
async function localWeight(name){
  if(!Object.hasOwn(GALAXY_WEIGHTS,name))throw Error('模型组件名称无效。');
  const file=await new Promise(resolve=>{
    pendingAssets.set(name,resolve);self.postMessage({weight:name});
  });
  if(!file)throw Error('本机模型不完整。');
  const raw=await file.text();
  let value;
  if(Uint8Array.fromBase64)value=Uint8Array.fromBase64(raw);
  else {
    const b=atob(raw);value=new Uint8Array(b.length);
    for(let i=0;i<b.length;i++)value[i]=b.charCodeAt(i);
  }
  if(await sha(value)!==GALAXY_WEIGHTS[name])throw Error('本机模型校验不通过，请使用完整试用包。');
  return value;
}
