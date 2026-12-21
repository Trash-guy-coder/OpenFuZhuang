'use strict';
(()=>{
  const el=document.querySelector('#tagPage'),input=document.querySelector('#tagInput'),loading=document.querySelector('#tagLoad');
  const txt=loading.querySelector('p'),ok=loading.querySelector('button');
  const bytes=raw=>Uint8Array.fromBase64?Uint8Array.fromBase64(raw):Uint8Array.from(atob(raw),x=>x.charCodeAt(0));
  const embedded=document.querySelector('#tagEngine');
  const url=URL.createObjectURL(new Blob([bytes(embedded.textContent)],{type:'text/javascript'}));
  embedded.remove();
  const supply=tagWeightProvider();
  let editor,worker,reader;
  const pick=()=>input.click();
  function info(text){
    loading.hidden=false;txt.textContent=text;ok.hidden=false;
    ok.textContent=editor?'知道了':'导入表格';
    ok.onclick=()=>editor?loading.hidden=true:pick();
    ok.focus();
  }
  function start(files,demo){
    if(!files.length)return;
    reader?.terminate();
    loading.hidden=false;ok.hidden=true;
    txt.textContent=demo?'正在打开打标示例…':'正在本机按款号整理…';
    const job=reader=new Worker(url);
    supply(job);
    const fail=msg=>{job.terminate();reader=null;info(msg)};
    job.onerror=()=>fail('本机读取组件无法运行，请用新版 Edge 或 Chrome 打开完整页面。');
    job.onmessage=({data})=>{
      if(reader!==job)return;
      if(data.progress){txt.textContent=data.progress;return}
      if(data.error)return fail(data.error);
      if(!data.batch)return;
      editor?.dispose();worker?.terminate();worker=job;reader=null;job.onmessage=null;
      editor=mountStyleTagger(el,data.batch,{worker,demo,pick,paused:()=>!loading.hidden});
      window.scrollTo(0,0);
      if(data.warnings.length)info(data.warnings.join('。')+'。请用清洗工作台进一步核对。');
      else loading.hidden=true;
    };
    job.postMessage({files,scope:demo?'DEMO':'本地批次',day:new Date(Date.now()+28800000).toISOString().slice(0,10)});
  }
  input.onchange=()=>{const files=[...input.files];input.value='';start(files,false)};
  window.addEventListener('pagehide',()=>{editor?.dispose();reader?.terminate();worker?.terminate();URL.revokeObjectURL(url)});
  window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()});
  start(demoInputs.map(x=>new File([bytes(x.data)],x.name)),true);
  demoInputs.length=0;
})();
