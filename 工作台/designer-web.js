'use strict';
// 生成按人分发的单文件。只写任务所需的款号、标题、标签和本批允许的对照图。
async function designerWebPage(assets,sha,owner,proof,day,cards,photos){
  const ids=new Map(),media=[],encode=s=>new TextEncoder().encode(s);
  function preview(p){
    if(!ids.has(p)){
      let binary='';
      for(let i=0;i<p.bytes.length;i+=16384)binary+=String.fromCharCode(...p.bytes.subarray(i,i+16384));
      const src='data:image/'+(p.ext==='png'?'png':'jpeg')+';base64,'+btoa(binary);
      ids.set(p,media.length);media.push(src);
    }
    return ids.get(p);
  }
  for(const [i,c] of cards.entries()){
    c.photos=photos[i].images.map(preview);
    c.note=photos[i].note;
  }
  const tagProof=await sha(encode(JSON.stringify(['ofz-designer-page/1',proof,owner,cards])));
  const data=JSON.stringify({owner,proof,day,tagProof,cards}).replace(/</g,'\\u003c');
  // 避免把图片拼接进一个巨大的 JSON 字符串，切款时仅解码本款的可见图。
  const header=`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; base-uri 'none'; form-action 'none'">
<title>我的打标任务 · OpenFuZhuang</title><style>body{margin:0}${assets.css}
.tagger .tgLead{min-width:0}.tagger .tgLead h1{overflow:hidden;text-overflow:ellipsis}
.tagger .tgActions,.tagger .tgLead b{flex-shrink:0}.tagger .tgHint{flex-wrap:wrap}
.tagger .tgRail .tgThumbs button{min-width:0}
.tagger .tgFoot .tgText{font-size:13px}.tagger .tgEnd button{margin:4px 8px 4px 0}
.tagger .tgFoot .tgDraft{font-size:12px;margin-top:6px;color:#52657c}
.tagger .tgIssue{overflow-wrap:anywhere}#tgLicense{width:min(720px,83vw);max-height:80dvh;border:1px solid #dde5ef}
#tgLicense pre{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.65}
@media(max-width:850px){.tagger .tgLead b,.tagger .tgLead .tgSlash{display:none}}
</style></head><body><main id="task"><noscript>请用 Edge 或 Chrome 打开此网页并允许 JavaScript。</noscript></main>
<dialog id="tgLicense"><button type="button">关闭</button><pre>${assets.license.replace(/&/g,'&amp;').replace(/</g,'&lt;')}</pre></dialog>
<script id="assignment" type="application/json">${data}</script>`;
  const files=media.map((src,i)=>'<script type="application/octet-stream" id="pic'+i+'">'+src+'</script>');
  return new Blob([header,...files,'<script>',assets.script,'\n;(',startDesignerTask.toString(),')();</script></body></html>'],{type:'text/html;charset=utf-8'});
}

// 此函数也在导出的网页里运行。无需服务器、账号、模型或外部依赖。
function startDesignerTask(){
  const read=id=>document.getElementById(id).textContent;
  const {owner,proof,day,tagProof,cards}=JSON.parse(read('assignment'));
  const batch={scope:owner,day,tagProof,cards},tags=makeStyleTags(),root=document.getElementById('task');
  const index=new Map(cards.map((c,i)=>[c.款号,i]));
  const key='ofz-tags:'+tagProof;
  let edits=new Map(),cursor=cards[0].款号,canSave=true,restored=false,timer;
  // 存储键随批次、分工和发出时的标注变化。本机草稿不保存图片、标题、姓名或实际款号。
  try{
    const raw=localStorage.getItem(key);
    if(raw){
      const d=JSON.parse(raw);
      const file=tags.file(batch,new Map(),cards[d.pos]?.款号||'');
      file.changes=d.changes.map(({i,...v})=>({...v,style:cards[i].款号}));
      edits=tags.read(batch,file);cursor=file.cursor;restored=edits.size>0;
    }
  }catch{canSave=false}
  function note(){
    const label=root.querySelector('.tgDraft');
    if(label)label.textContent=canSave?(restored?'已恢复上次进度 · ':'')+'在此浏览器自动保存':'自动保存不可用，请在「更多」里保存进度';
  }
  function persist(){
    clearTimeout(timer);
    if(!canSave)return;
    try{
      const changes=tags.file(batch,edits).changes.map(({style,...v})=>({i:index.get(style),...v}));
      localStorage.setItem(key,JSON.stringify({pos:index.get(cursor),changes}));
    }catch{canSave=false;note()}
  }
  function schedule(){
    clearTimeout(timer);
    if(canSave)timer=setTimeout(persist,200);
  }
  const task={
    picture:i=>read('pic'+i),
    stored:()=>{persist();return canSave},
    reply(){
      persist();
      const changes=[];
      for(const c of cards){
        const v=tags.current(c,edits);
        if(tags.done(c,v))changes.push({style:c.款号,role:v.role,features:v.features,...(v.empty?{empty:true}:{})});
      }
      return {format:'ofz-designer-reply/1',owner,proof,changes};
    }
  };
  mountStyleTagger(root,batch,{task,edits,cursor,manualOnly:true,owner,
    cursorChanged:code=>{cursor=code;schedule()},change:()=>{restored=false;schedule();note()}});
  note();
  window.addEventListener('pagehide',persist);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)persist()});
}
