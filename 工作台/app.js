'use strict';
(()=>{
const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const fmt=n=>Number(n).toLocaleString('zh-CN');
const marks={
  arrow:'M5 12h14m-6-6 6 6-6 6',left:'M19 12H5m6 6-6-6 6-6',
  download:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  check:'M5 12l4 4 10-10',ok:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM7 12l3 3 7-7',
  lock:'M5 10h14v11H5ZM8 10V7a4 4 0 0 1 8 0v3m-4 4v3',
  file:'M5 3h10l4 4v14H5ZM14 3v5h5M8 12h8M8 16h6',
  layers:'m12 3 10 5-10 5L2 8Zm-10 9 10 5 10-5M2 16l10 5 10-5',
  swap:'M4 8h15L15 4m5 12H5l4 4',help:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM9 9a3 3 0 1 1 4 3c-1 .4-1 1-1 2m0 3h.1',
  redo:'M19 5v6h-6m6 0a8 8 0 1 0-1 8',undo:'M5 5v6h6m-6 0a8 8 0 1 1 1 8',
  plus:'M4 12h16M12 4v16',close:'M6 6l12 12M18 6 6 18',warn:'M12 3 1 21h22ZM12 9v5m0 3v.3',
  table:'M3 4h18v16H3ZM3 9h18M3 14h18M10 9v11',folder:'M3 5h7l2 3h9v12H3ZM3 10h18',
  clock:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 6v6l4 2',
  tune:'M3 6h10m4 0h4M3 18h4m4 0h10M3 12h4m4 0h10M13 4h4v4h-4ZM7 10h4v4H7Zm0 6h4v4H7Z'
};
const icon=(name,size=17)=>`<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${marks[name]}"/></svg>`;
const btn=(op,body,cls='',extra='')=>`<button type="button" class="${cls}" data-do="${op}" ${extra}>${body}</button>`;
const opt=(v,text,select,locked=false)=>`<option value="${esc(v)}" ${String(v)===String(select)?'selected':''} ${locked?'disabled':''}>${esc(text)}</option>`;
const badge=(txt,cls='')=>`<span class="pill ${cls}">${esc(txt)}</span>`;
const empty=(title,desc)=>`<div class="empty">${icon('ok',30)}<strong>${esc(title)}</strong>${esc(desc)}</div>`;
const notice=(t,w=false)=>`<div class="notice${w?' warn':''}">${esc(t)}</div>`;
const selected=(id)=>batch.plans[id];
const today=()=>new Date(Date.now()+28800000).toISOString().slice(0,10);
const fresh=()=>({step:1,tagEdits:new Map(),tagCursor:'',demo:false,info:[],plans:{},scope:'本地批次',day:today(),part:null,edits:{},rules:[],result:null,attach:{},links:{},saved:false,kept:new Set(),
  media:{count:0,placements:0,bytes:0},photoChoices:[],bareView:'',requirePhotos:true,photoSearch:'',photoFilter:'',undo:[],redo:[],tab:'hold',filter:'',q:'',page:0,active:null,zone:null,card:0});
const desktopStudio=window.parent!==window&&location.protocol==='http:'&&location.pathname==='/studio';
if(desktopStudio){
  document.querySelector('.gxNotice')?.remove();
  const loading=document.querySelector('#view .notice');
  if(loading)loading.textContent='正在加载本机工作台和内置示例…';
}
let batch=fresh(),catalog={},zones={},meta,worker,workerSrc,busy=false,timer,waitTimer,draft=[],dirty=false;
// 只记住本次打开页面时的选择，离开页面不留品牌或表头信息。
let inspectFirst=false;
const pageSize=10;
const hasInput=()=>!!(batch.info.length||batch.media.only);
const types={all:'全部',hold:'待核',ok:'可用',dupe:'已折叠',skip:'已排除',notes:'有提示',edited:'已处理'};
const colName=n=>n>26?colName(Math.floor((n-1)/26))+String.fromCharCode(65+(n-1)%26):String.fromCharCode(64+n);
/*PHOTOS*/
/*STUDIO*/
/*TAGGER*/
types.unbound='未配款';types.bound='已配款';types.chosen='人工配款';
function toast(msg){
  clearTimeout(timer);$('toast').textContent=msg;$('toast').hidden=false;
  timer=setTimeout(()=>$('toast').hidden=true,4200);
}
function modal(title,html){
  pendingIntake=null;
  const dialog=$('dialog');
  dialog.classList.remove('wideModal','lookModal','resourceModal');
  if(dialog.classList.contains("photoDialog"))releasePhotos();
  dialog.innerHTML=`<div class="line head"><h2 id="dlgTitle">${esc(title)}</h2>${btn('close',icon('close',20),'quiet close','aria-label="关闭"')}</div><div class="pile">${html}</div>`;
  if(!dialog.open)dialog.showModal();
  dialog.scrollTop=0;
}
function close(){pendingIntake=null;if($('dialog').open)$('dialog').close()}
function error(e){
  if(e?.cancelled)return;
  const msg=e?.message||'操作没有完成，请检查文件后重试。';
  modal('这一步需要核对',notice(msg,true));
}
function download(data,name,mime='application/octet-stream'){
  const url=URL.createObjectURL(new Blob([data],{type:mime}));
  const a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
let abortJob;
const readWeight=collectLocalWeights();
function supply(filename){
  worker.postMessage({asset:filename,value:readWeight(filename)});
}
async function rpc(type,args={},text='正在整理'){
  if(busy)throw Error('上一步还在处理，请稍候。');
  const cancel=$('wait').querySelector('[data-do="cancel"]');
  cancel.hidden=['libSave','libDelete','libUndo','libOpen','libAdopt','libResolve','reviewTasks','suggestTask','needPhotos'].includes(type);
  indexing=type==='vision'&&args.mode==='index';
  cancel.textContent=indexing?'先停在这里':'取消并清空';
  $('bar').hidden=true;busy=true;$('view').setAttribute('aria-busy','true');$('waiting').textContent=text;
  $('view').inert=true;waitTimer=setTimeout(()=>$('wait').hidden=false,250);
  try{
    return await new Promise((resolve,reject)=>{
      abortJob=()=>reject(Object.assign(new Error('已取消'),{cancelled:true}));
      worker.onmessage=({data})=>{
        if(desktopStudio&&data.shelf){
          window.parent.postMessage({shelf:data.shelf},location.origin,[data.port]);return;
        }
        if(data.weight)return supply(data.weight);
        if(data.tagPhoto||data.tagFeature)return;
        if(data.compare)return onCompare(data);
        if(data.thumb)return onThumb(data);
        if(data.progress){
          const {title,n,total}=data.progress,percent=total?Math.floor(n/total*100):0;
          if(type==='tagExcel'||type==='tagWeb'){
            const status=$('tagExportStatus')||document.querySelector('#tagRoom .tgMessage');
            if(status){status.hidden=false;status.textContent=title+(total?'　'+fmt(n)+' / '+fmt(total):'')}
          }
          $('waiting').textContent=title+(total?'　'+percent+'%':'');
          $('bar').hidden=!total;
          if(total){$('bar').max=total;$('bar').value=n}
          return;
        }
        data.ok?resolve(data.response):reject(Error(data.reason));
      };
      worker.onerror=()=>reject(Error('本机处理组件启动失败，请使用新版 Edge 或 Chrome 打开完整文件。'));
      worker.postMessage({type,...args});
    });
  }finally{
    clearTimeout(waitTimer);busy=false;indexing=false;abortJob=null;
    $('view').inert=false;$('wait').hidden=true;$('view').setAttribute('aria-busy','false');
  }
}
async function init(){
  // 页首先于本机处理线程渲染，避免启动期间点击菜单却没有响应。
  const header=document.querySelector('.gxHeader');
  header.inert=true;
  if(worker)worker.terminate();
  if(!workerSrc){
    const raw=$('engine').textContent.trim();
    const data=Uint8Array.fromBase64?Uint8Array.fromBase64(raw):Uint8Array.from(atob(raw),s=>s.charCodeAt(0));
    workerSrc=URL.createObjectURL(new Blob([data],{type:'text/javascript'}));
  }
  worker=new Worker(workerSrc,{name:desktopStudio?'ofz-desktop':''});
  meta=await rpc('ready');catalog=meta.catalog;zones=meta.zones;
  $('ver').textContent='v'+meta.version+'　·　取数标准 '+meta.standard;
  render();
  header.inert=false;
}
async function clear(keep=false){
  close();releasePhotos();$('dialog').replaceChildren();$('folder').value='';$('photos').value='';$('files').value='';$('recipe').value='';$('progress').value='';
  batch=fresh();dirty=false;draft=[];clearAux();resetAssistant();
  if(keep&&library){library=await rpc('nextBatch');batch.scope=library.scope;render()}
  else{library=null;await init()}
  window.scrollTo(0,0);
}
function revealActiveSheet(previous){
  const active=$('view').querySelector('.sources .source.selected');
  if(active){
    // 长工作簿调整一列后保持当前表可见，不把整个页面滚回顶部。
    const box=active.parentElement;
    if(previous!==undefined)box.scrollTop=previous;
    const outer=box.getBoundingClientRect(),inner=active.getBoundingClientRect();
    if(inner.top<outer.top||inner.bottom>outer.bottom)box.scrollTop+=inner.top-outer.top-(outer.height-inner.height)/2;
  }
}
window.addEventListener('resize',()=>{if(batch.step===2)revealActiveSheet()});
function render(){
  const previous=$('view').querySelector('.sources')?.scrollTop||0;
  taskReply=null;
  reconcileTags();
  clearRowPictures();
  $('steps').innerHTML=['导入资料','核对字段','检查问题','下载结果'].map((t,i)=>{
    const k=i+1,past=k<batch.step,active=batch.step===k;
    const label=`<i aria-hidden="true">${past?icon('check',14):k}</i>${t}`;
    const cls='step '+(active?'active':past?'past':'next');
    // 只允许回到已经做完的核对步骤。清空与前进各有一个明确的操作。
    return past&&k>1?btn('go',label,cls,`data-step="${k}"`):
      `<span class="${cls}" data-step="${k}" ${active?'aria-current="step"':''}>${label}</span>`;
  }).join('');
  $('clear').hidden=!hasInput();
  $('clear').textContent=batch.demo?'退出示例':batch.saved?'导入下一批':'清空批次';
  $('openShelf').hidden=!library&&hasInput();
  document.body.classList.toggle('entrance',batch.step===1);
  document.body.classList.toggle('exporting',batch.step===4);
  $('batch').textContent=hasInput()?(batch.demo?'模拟数据　/　':'')+batch.scope+'　·　'+batch.day:'';
  $('view').innerHTML=(batch.step>1&&library?libBar():'')+
    (batch.step>1&&!batch.media.only?askForm():'')+[null,home,mapping,review,deliver][batch.step]();
  revealActiveSheet(previous);
  renderTask();
  if(batch.step===3&&!batch.media.only)drawRows();else mountComparison();
}
function go(step){
  if(step===1&&hasInput())return;
  if(step>2&&!batch.result||step===2&&!hasInput())return;
  batch.step=step;render();window.scrollTo(0,0);
}
function askReset(){
  if(batch.demo&&batch.instant&&!batch.tagEdits.size&&!batch.undo.length&&!batch.redo.length&&!Object.keys(batch.edits).length)return clear();
  const pending=outstandingWork();
  modal('清空这批资料？',`<p>这会移除本机页面里的文件、临时修正与对照。已下载的资料包和原文件保留。</p>
    ${pending.length?notice(pending.map(k=>zones[k]).join('、')+'有尚未另存的人工修改。要下次接着做，请先保存进度。',true):''}
    <div class="btns end">${btn('close','保留当前批次')}${btn('yesClear','清空并重新开始',pending.length?'danger':'primary')}${pending.length?btn('progress','先保存进度','primary'):''}</div>`);
}
function home(){
  return `${library?libBar():''}
  <section class="intro importBand" id="dropzone">
    <div class="importCopy">
      <h1>把报表拖到这里</h1>
      <p>自动识别表格、按款号配图。整批资料可以${btn('batchFolder','选择文件夹','link pickBatch')}。</p>
    </div>
    <div class="importActions">
      ${btn('pick',icon('plus',19)+'选择文件','primary big chooseKey')}
      ${btn('paste','粘贴表格 <kbd>Ctrl V</kbd>','big pasteKey')}
    </div>
    ${library?'<span class="modeHint">已打开款式库，导入后先核对字段。</span>':`<div class="startMode"><label><input type="checkbox" id="inspectFirst" ${inspectFirst?'checked':''}>每次先核对字段</label><span>默认自动整理，拿不准时再问你。</span></div>`}
    ${askForm(true)}
  </section>
  ${library?`<section class="libraryHome">
    <div class="panel pad pile"><h2>品牌款图</h2><p>正反平铺可分开或合成一张，上身照不限角度。设计细节默认一张，最多两张。</p>
    ${library.styles?`<div class="btns">${btn('folder',icon('folder')+'补图文件夹')}</div>`:'<small>新建库先导入含款号的表格。支持表内嵌图，也可直接选报表和图片包。</small>'}</div>
    ${libraryAside()}</section>`:lookbook()}
  <div class="prepNotes"><span>${icon('lock',14)}一次只放同一品牌的资料。请先去掉姓名、电话和收货地址。</span>
  <span>每款最多 ${meta.maxPerStyle} 张图　·　单个 XLSX 或图片 ZIP ≤ 8 GiB　·　每表 ≤ 12 万行</span></div>`;
}
function departmentSheets(){
  if(typeof GALAXY_FORMS==='undefined')return;
  modal('部门清单',`<p>选一个部门，把 Excel 发给对应同事。用现有软件按清单导出即可，无需重填。</p>
    <div class="deptFiles">${GALAXY_FORMS.map(({dept,label,total,parent},i)=>parent?'':btn('downloadSheet',esc(label||dept)+icon('download',16),total?'primary':'',`data-i="${i}"`)).join('')}</div>
    <p class="hint">内含客服、直播岗位清单。先用虚构表演练，实操时每批只放一个品牌。</p>`);
}
function help(){
  modal('第一次用，先整理一份表',`<div><h3>1　选文件，或者直接粘贴</h3><p>没准备资料时，先试首页的示例。有表时，从 WPS 复制表头和明细，在首页按 Ctrl + V。款号、SKU 保留为文本，ET 先另存为 XLSX，公式请复制为值。</p></div>
  <div><h3>2　只处理提示你的地方</h3><p>列名清楚会自动整理。看见「核对字段」，先看标出的表和列。待核记录不会算进可用行，未配款的记录也不会随意归到某款。要先看每列或复用规则，导入前勾选「每次先核对字段」。</p></div>
  <div><h3>3　下载 Excel，打开看结果</h3><p>点「使用说明」左列蓝字跳到明细。有问题先看「问题汇总」，点「首条位置」回查。图片只放索引，原图另存。未确认的 AI 预选不算正式特征。</p></div>
  <details><summary>可以直接问什么？</summary><p>按 Ctrl + K，在输入框里说“找出缺图的款”“有哪些重复记录”或“这款为什么没过稿”。可以先说要求再选表，也可以直接拖表。结果只来自本批普通业务资料，原话缺失就留空。保存、上传和修改数据不会因一句问话自动执行。</p></details>
  <details><summary>报表和款图分两次交</summary><p>有表先拖表，有图再拖到结果页。也可以一起选专用文件夹，表和图片 ZIP 放第一层，散图可以放子目录。按款号或 SKU 找到对应款，核对原图。</p></details>
  <details><summary>用办公取数的结果继续配图</summary><p>拖入本机取数生成的单个批次文件夹，确认清单后开始整理。保留原品牌和截止日，核对表和压缩包会自动跳过。真实批次可以继续拖入款图或图片 ZIP。</p></details>
  <details><summary>这批还没做完</summary><p>关闭页面会清空临时资料。先点「核对进度」保存，按原顺序重新选同一批原表和图片，再读取进度文件。修改原表会让旧进度失效。</p></details>
  <details><summary>下批还要用这批的款号</summary><p>先打开对应品牌的款式库，再导入新增资料。检查后预览入库变化，确认存入并另存加密备份。受限资料分开交付。</p></details>
  <div class="btns end">${btn('licenses','项目与第三方许可','link')}</div>`);
}
const blockedSheet=i=>(i.errors.length&&!i.missing?.length)||i.scope&&i.scope!==batch.scope;
function validBatch(){
  if(batch.media.only)return !!library?.styles&&!!batch.media.count;
  const chosen=batch.info.filter(i=>selected(i.id).use);
  return chosen.length>0&&chosen.every(i=>!blockedSheet(i));
}
function summaryName(id){
  return catalog[id]?catalog[id].title:'请选择资料类型';
}
function mapping(){
  if(batch.media.only)return libraryPhotos();
  const {info,result,part:id}=batch;
  const current=info.find(x=>x.id===id),plan=selected(id),s=catalog[plan.table];
  const chosen=info.filter(i=>selected(i.id).use);
  const issues=chosen.filter(blockedSheet),partial=chosen.filter(i=>i.missing?.length);
  const layout=current.layout,wide=layout?.type==='sizes';
  const fixed=!!result,readOnly=fixed||!!current.locked,freeze=readOnly?'disabled':'';
  const check=btn(result?'backResults':'check',result?'回到结果 '+icon('arrow'):issues.length?'定位待核字段 '+icon('arrow'):!chosen.length?'选择工作表':partial.length?'用已有资料继续 '+icon('arrow'):'开始清洗 '+icon('arrow'),'primary big');
  const groups={};
  for(const item of Object.values(catalog))(groups[item.dept]??=[]).push(item);
  const title=`<div class="title mapTitle"><div><h1>${issues.length?'还有 '+issues.length+' 张表要确认':'核对字段'}</h1><p>已选 ${chosen.length} 张表，共 ${fmt(chosen.reduce((n,x)=>n+x.rows,0))} 条。${issues.length?'请核对高亮处。拿不准时可以取消「本批使用」。':partial.length?'缺列可以继续，缺资料的记录会单独列为待核。':fixed?'已整理过这批资料。如需改列名对应或补表，先点「调整字段」。':'请看原表示例，未选中的列不会进入标准表。'}</p></div>
  <div class="btns">${fixed?btn('unlock','调整字段'):btn('apply',icon('tune')+'读取列规则')+(!batch.demo?btn('pick',icon('plus')+'添加文件'):'')}${check}</div></div>`;
  const navigation=`<aside class="sides${info.length===1?' singleSheet':''}">${info.length>1?`<section class="panel sources"><h3>工作表 · ${info.length}</h3>
  ${info.map(i=>{
    const p=selected(i.id),off=!p.use,bad=issues.includes(i);
    return btn('source',`<span class="mark ${bad?'warn':''}">${icon(off?'file':bad?'warn':'ok',17)}</span><span><strong>${esc(i.sheetLabel||i.label)}</strong><small>${esc(i.sheetLabel?i.label+' · ':'')}${i.id} · ${fmt(i.rows)} 条</small><small class="${bad?'warn':'accent'}">${off?'已跳过':bad?'请核对字段':esc(summaryName(p.table))}</small></span>`,'source '+(i.id===id?'selected':''),`data-part="${i.id}"`);
  }).join('')}</section>`:''}
  <section class="panel sideinfo"><label class="stack">${library?'品牌代号':'批次代号'}<input id="scope" value="${esc(batch.scope)}" maxlength="32" ${library||fixed||batch.demo||chosen.some(i=>i.scope)?'disabled':''}></label>
  <label class="stack">资料截止日<input type="date" id="day" value="${esc(batch.day)}" ${fixed?'disabled':''}></label>
  <p class="hint">${batch.demo?'当前为临时练习批次。':'同一品牌复用规则时，沿用同一代号。'}</p></section></aside>`;
  const warning=issues.length&&issues[0].id!==id?`<p class="notice warn">工作表 ${esc(issues[0].id)} 也有字段需要确认。</p>`:'';
  const header=`<div class="line"><div><h2>${esc(current.sheetLabel||current.label)}</h2><p class="hint mono">${info.length===1?esc(current.label)+'　·　':''}${current.id}　·　${current.format}　·　${current.encoding}　·　${fmt(current.rows)} 条</p></div>
    <label class="toggle"><input type="checkbox" id="include" ${plan.use?'checked':''} ${fixed?'disabled':''}>本批使用</label></div>`;
  const fields=`<div class="props"><label class="stack">资料类型<select id="tableKind" ${freeze}>${opt('','请选择资料类型',plan.table)}${Object.entries(groups).map(([g,items])=>`<optgroup label="${esc(g)}">${items.map(t=>opt(t.id,t.title+'  ·  '+t.id,plan.table)).join('')}</optgroup>`).join('')}</select></label>
   <label class="stack">原表表头<select id="header" ${freeze}>${current.choices.filter(c=>!wide||c.i===0).map(c=>opt(c.i,c.n?'第 '+c.n+' 行'+(c.hint?'　'+c.hint:''):'连接器原始字段',plan.header)).join('')}</select></label></div>`;
  const cautions=[];
  const explanation=wide?'订货横表按原表 '+fmt(layout.rows)+' 行展开，共 '+fmt(current.rows)+' 条。'+
    layout.sizes.map(x=>colName(x.column)+' 列 '+x.size).join('、')+(layout.total?'。核对 '+colName(layout.total)+' 列合计。':'。'):
    layout?.type==='ledger'?'已合并第 '+layout.rows.join('、')+' 行的借贷表头。本年累计不计入本期。':
    plan.header>0?'按所选表头读取。上方说明行不进入明细。':'';
  const goodsColumn=current.labels.indexOf('货号');
  const confirmGoods=goodsColumn>=0&&s?.fields.includes('款号')&&!Object.hasOwn(plan.map,'款号');
  if(confirmGoods&&!fieldQuestion()?.goods){
    cautions.push('「货号」需要你确认。若同款不同颜色、尺码都用同一个号，请在「款号」一行选「'+colName(goodsColumn+current.offset+1)+' 货号」。若每个色码的号不同，请先找对应的款号。');
  }
  const split=current.derived;
  const insight=(plan.insight||[]).filter(a=>plan.map[a.k]===a.j);
  if(plan.aiUnavailable)cautions.push('中文模型暂不可用。当前依据表头和内容特征，请逐列核实。');
  const suggest=(plan.origin||split)&&!layout?`<section class="suggest pile">
    <div class="line"><h3>${esc(plan.origin||'识别到合并规格')}</h3>
    ${plan.confirm&&!readOnly?btn('confirmFields',icon('check')+'确认这张表','primary small'):badge(plan.origin==='库内规则'?'同品牌表头一致':plan.origin==='已自动拆分明确色码'?'自动识别':'已核对')}</div>
    ${insight.length?`<div class="group">${insight.map(a=>badge(current.labels[a.j]+' → '+a.k+(a.rank<78?' · 需留意':''),a.rank<78?'warn':'')).join('')}</div><p class="hint">根据列名、内容特征和必填字段提出。请核对下方示例，有偏差可直接换列。</p>`:''}
    ${split?`<p>从「${esc(current.labels[split.from])}」拆出颜色与尺码，共 ${fmt(split.parsed)} 行。另有 ${fmt(split.bad)} 行需核实。只在本批生成两列，原表不改动。</p>`:''}
    ${plan.origin==='库内规则'?'<p class="hint">沿用上次入库时的列对应。店铺等整表固定值须按本次资料另选。</p>':''}
  </section>`:'';
  if(current.merges)cautions.push('原表有合并单元格，空白不会沿用上一行。');
  if(current.skipped?.length)cautions.push('未读取 '+current.skipped.join('、')+'。');
  if(current.scope)cautions.push('上游批次 '+current.scope+'，按原序号核对。');
  if(current.scope&&current.scope!==batch.scope)cautions.push('品牌代号不一致。请取消选择这张表或另开一批。');
  if(s&&s.zone!=='common')cautions.push('仅在已经获得授权时使用这张表，结果单独交付。');
  if(current.format==='XLS')cautions.push('旧版 XLS 仅读单元格文字，含图请另存为 XLSX 或单独提供图片。');
  if(current.pictures&&!['B02','D05'].includes(s?.id))cautions.push('检测到 '+current.pictures+' 处图片。非主表图片不自动归档，业务行可在确认后使用主图查找相似款。');
  if(current.missing?.length)cautions.push('原表未提供「'+current.missing.join('、')+'」，可以留空。请勿用其他编号代填。');
  const splitRef=current.derived;
  const problems=current.missing?.length?[]:current.errors.filter(x=>!x.startsWith('请确认建议')&&!(confirmGoods&&x==='待选 · 款号'));
  const fromSpec=splitRef&&(plan.map.颜色===splitRef.at||plan.map.尺码===splitRef.at+1);
  if(current.tagColumns?.length)cautions.push('已识别款式标签列 '+current.tagColumns.map(x=>colName(x.i+1+current.offset)+' · '+x.field).join('、')+'，按款号汇总。');
  const ignored=current.labels.map((label,i)=>(current.tagColumns?.some(x=>x.i===i)||Object.values(plan.map).includes(i)||plan.photos?.[i]||plan.map.原因===-1&&current.pair?.includes(i)||splitRef&&i>=splitRef.at||fromSpec&&i===splitRef.from)?null:colName(i+1+current.offset)+' · '+(label||'已隔离或未命名')).filter(Boolean);
  const detail=!plan.use?notice('本表已跳过，勾选“本批使用”可恢复。'):`<div>${fields}${s?`<p class="hint">${esc(s.grain)}　·　${esc(s.check)}</p>`:''}</div>
  ${suggest}${explanation?notice(explanation):''}${cautions.length?notice(cautions.join(' '),true):''}
  ${problems.length?notice(problems.join('　/　'),true):''}
  ${s?`<div class="line"><div class="group">${badge(zones[s.zone],s.zone==='common'?'':'warn')}<span class="tiny">${current.missing?.length?'＊ 为正式使用所需，可先留空':'＊ 为必取列'}${s.either.length?'，'+esc(s.either.join('、'))+'至少选一项':''}</span></div>${readOnly?'':btn('guess','重新识别','link')}</div>
  <div class="tablewrap mapping"><table><thead><tr><th>标准字段</th><th>原表列名</th><th id="exampleHeader">首个非空示例</th></tr></thead><tbody>
  ${s.fields.map(k=>{
    const j=plan.map[k],f=plan.fixed[k],has=f!==undefined,req=s.req.includes(k),constant=s.basis&&k==='统计口径';
    const missing=(req&&j===undefined&&!constant&&!has)||plan.amb?.includes(k)&&j===undefined;
    const label=wide&&j!==undefined?(layout.fixed[j]?colName(layout.fixed[j])+' 列 · '+current.labels[j]:
      layout.sizes.map(x=>colName(x.column)).join('、')+' 列 · '+(k==='尺码'?'列标题':'对应数量')):'';
    const lockField=wide&&!fixed&&j===undefined&&s.defaults.includes(k)?'':freeze;
    const col=wide&&label?'<span class="hint">'+esc(label)+'</span>':constant?`<span class="hint">${esc(s.basis)}</span>`:`<select aria-label="${esc(k)} 来源列" data-map="${esc(k)}" ${lockField}>
      ${opt('',req?(current.missing?.length?'未提供，先留空':'请选择列'):'暂不使用',has?'fixed':j??'')}
      ${current.pair&&s.id==='D01'&&k==='原因'?opt(-1,'通过和未过分列 · 合并读取',j):''}
      ${s.defaults.includes(k)?opt('fixed','整表填同一个值',has?'fixed':j):''}
      ${wide?'':current.labels.map((name,i)=>opt(i,(split&&i>=split.at?'拆分自 '+colName(split.from+current.offset+1):colName(i+current.offset+1))+'　'+(name||'已隔离或空列'),has?'fixed':j,!name||!!(split&&i>=split.at&&name!==k))).join('')}</select>
      ${has?`<input class="smallLine" data-fixed="${esc(k)}" value="${esc(f)}" maxlength="64" placeholder="${s.source?'如 Store01':'整表固定值'}" aria-label="${esc(k)} 固定值" ${lockField}>`:''}`;
    return `<tr class="${missing?'miss':''}"><td>${esc(k)}${req?'<span class="req">＊</span>':''}${s.either.includes(k)?'<small> 至少一项</small>':''}</td><td>${col}</td><td${!constant&&!has&&j>=0?' data-example="'+j+'"':''}>${esc(constant?'按平台保留':j===-1?'按行核对两列':has?f||'待填写':current.examples[j]||'—')}</td></tr>`;
  }).join('')}</tbody></table></div>${ignored.length?`<details><summary>忽略 ${ignored.length} 列 · 展开核对</summary><p>${esc(ignored.join('　 / 　'))}</p></details>`:''}`:''}`;
  const candidate=styleCandidate();
  const simple=(!inspectFirst||desktopStudio)&&!fixed&&info.length===1&&!issues.length&&partial.length&&!fieldQuestion();
  const setup=(candidate||simple?'':photoImport(fixed))+`<div class="split">${navigation}<section class="pile"><article class="panel pad pile">${header}${detail}</article>${warning}</section></div>`;
  if(oneGoodsQuestion()){
    return `<section class="quickGoods"><div class="title"><div><h1>只需确认「货号」</h1>
      <p>${esc(current.sheetLabel||current.label)}　·　${fmt(current.rows)} 条。已识别 SKU、颜色和尺码，确认后继续整理。</p>
      </div>${btn('check','查看全部字段','small','aria-controls="mapOptions"')}</div>
      ${questionPanel()}</section>
      <details id="mapOptions"><summary>批次、图片与更多设置</summary>
      <div class="btns">${btn('apply',icon('tune')+'读取列规则')}${btn('pick',icon('plus')+'添加文件')}</div>${setup}</details>`;
  }
  if(candidate){
    const field=colName(candidate.index+current.offset+1);
    return `<section class="quickGoods"><div class="title"><div><h1>已识别为商品报表</h1><p>${esc(current.sheetLabel||current.label)} · ${fmt(current.rows)} 行</p></div></div>
      <section class="fieldQuestion"><div><strong>同一款换颜色或尺码，${field} 列「货号/款号」还一样吗？</strong>
      <p>原表没有明确的 SKU，不用补选。确认同款共用编号后可按款整理。拿不准时可以先看原表，销售和价格不会一起导入。</p></div>
      <div class="btns">${btn('useStyleNumber','一样，用它整理款图','primary','data-part="'+id+'"')}
      ${simple?btn('check','先看原表和图片'):''}</div></section></section>
      ${photoImport(fixed)}
      <details id="mapOptions"><summary>调整识别结果或清洗其他资料</summary>${title}${setup}</details>`;
  }
  if(simple){
    return `<section class="quickGoods"><div class="title"><div><h1>已识别为${esc(s.title)}</h1>
      <p>${fmt(current.rows)} 行 · 缺少${esc(current.missing.join('、'))}。无需补选，缺资料的记录先留在待核区。</p></div>${check}</div></section>
      ${photoImport(fixed)}
      <details id="mapOptions"><summary>调整识别结果或清洗其他资料</summary>${title}${setup}</details>`;
  }
  return title+questionPanel()+setup;
}
async function updatePlan(id,args){
  const stayOpen=$('mapOptions')?.open;
  const x=await rpc('plan',{id,...args});
  batch.plans[id]=x.plan;batch.info=batch.info.map(i=>i.id===id?x.row:i);render();
  if(stayOpen&&$('mapOptions'))$('mapOptions').open=true;
}
async function load(files,demo=false,example='',office=null){
  if((batch.demo||demo||example)&&hasInput())return toast('请先退出当前批次。示例和自己的资料需要分开整理。');
  if((demo||example)&&library)return toast('请先锁定款式库，再试用示例。');
  const add=!!hasInput()&&!demo;
  const typed=!add&&batch.step===1&&$('taskPrompt')?.value.trim();
  const wanted=typed&&assistant.interpret(typed);
  if(!demo&&!files.length)return;
  const data=await rpc('load',{files:demo?null:fileList(files),demo,add,task:office?.task},'正在本机读取表格');
  const n=add?batch.info.length:0;
  if(!add){
    batch=fresh();lastTopic=null;taskDraft='';
    if(typed){
      // 打字后直接拖表也能接续日常查询。不会执行表格内、文件名中或未确认的语义建议。
      queuedTask=!wanted.sample&&['summary','issues','unbound','missing','reviews','duplicates','cards','delivery','tags','evidence','journey'].includes(wanted.kind)?wanted:null;
      if(wanted.kind==='columns')inspectFirst=true;
    }
  }
  Object.assign(batch,data,{demo:demo||!!example,step:2,instant:false,receipt:null});
  batch.part=data.info.slice(n).find(i=>i.errors.length)?.id||data.info[n]?.id||batch.part||data.info[0]?.id||'';
  const fixedScope=data.info.find(i=>i.scope);
  if(demo){batch.scope='DEMO-A';batch.day='2026-09-30';batch.requirePhotos=false}
  else if(example==='DEMO-K17'){batch.scope=example;batch.day='2026-12-23';batch.requirePhotos=false}
  else if(example){batch.scope=example;batch.day='2026-09-30'}
  else if(library)batch.scope=library.scope;
  else if(fixedScope)batch.scope=fixedScope.scope;
  if(office){
    batch.day=office.day;batch.demo=office.demo;
    if(office.legacy)toast('旧版批次没有文件摘要，仅核对来源、表种、品牌和行数。');
  }
  if(!add&&!inspectFirst&&!library&&(!batch.demo||office)&&!batch.media.placements&&!batch.media.count)
    batch.requirePhotos=false;
  const confirmedOffice=office&&!office.legacy&&batch.info.length===files.length&&batch.info.every(i=>
    i.locked&&i.scope===batch.scope&&selected(i.id)?.use&&selected(i.id).table===i.locked&&catalog[i.locked]?.zone==='common');
  // 首页单张商品列表有明确款号时直接查看。只有「货号/款号」时仍需核实含义。
  const product=data.info.length===1&&selected(batch.part)?.localProduct;
  if(product&&!add&&!demo&&!example&&!office&&!library&&(desktopStudio||!inspectFirst)&&
    !data.info[0].errors.length&&!data.info[0].skipped?.length&&!data.info[0].merges&&validBatch()){
    close();
    try{return await check()}
    catch(err){if(!err?.cancelled){batch.result=null;render()}throw err}
  }
  const quick=!add&&!inspectFirst&&!library&&!demo&&(!example||example==='DEMO-JK001'||example==='DEMO-K17')&&
    validBatch()&&(example==='DEMO-K17'||confirmedOffice||canPreviewDirectly(batch.info,batch.plans,catalog,batch.media));
  if(quick){
    close();
    try{return await check(true)}
    catch(err){
      if(err?.cancelled)throw err;
      // 首次试算失败仍保留可编辑的表头，允许用户修正后重试。
      batch.instant=false;batch.result=null;render();window.scrollTo(0,0);throw err;
    }
  }
  close();render();window.scrollTo(0,0);
}
function options(extra={}){return {reviewMissing:true,scope:batch.scope,day:batch.day,edits:batch.edits,rules:batch.rules,attach:batch.attach,links:batch.links,photoChoices:batch.photoChoices,bareView:batch.bareView,requirePhotos:batch.requirePhotos,...extra}}
function locateField(){
  if($('mapOptions'))$('mapOptions').open=true;
  const p=selected(batch.part);
  const pick=!p?.use?$('include'):!p.table?$('tableKind'):
    document.querySelector('.miss select:not(:disabled),[data-fixed]:invalid')||
    document.querySelector('[data-do="confirmFields"]')||document.querySelector('[data-fixed]')||
    document.querySelector('.notice.warn')||$('tableKind');
  if(!pick)return;
  if(!pick.matches('input,button,select'))pick.tabIndex=-1;
  pick.scrollIntoView({block:'center'});pick.focus({preventScroll:true});
}
async function check(instant=false){
  if(!validBatch()){
    if($('mapOptions'))return locateField();
    const first=batch.info.find(i=>selected(i.id).use&&blockedSheet(i));
    if(first){batch.part=first.id;render();window.scrollTo(0,0)}
    locateField();
    return toast(first?'请核对这张表的列名和示例。':'请勾选至少一张表的「本批使用」。');
  }
  batch.result=await rpc('check',{options:options()},'正在核对编号、口径和重复行');
  batch.tab=batch.result.stats.hold?'hold':batch.result.binding.unbound&&!batch.demo?'unbound':styleMerges().only?'ok':'all';batch.page=0;batch.filter='';batch.q='';batch.active=null;
  batch.zone=Object.keys(batch.result.zones).includes('common')?'common':Object.keys(batch.result.zones)[0];
  dirty=false;batch.card=0;batch.instant=instant;batch.receipt=null;
  go(instant?nextPreviewStep(batch.result):3);
  await resumeTask();
}
async function saveRecipe(){
  const config=await rpc('save',{options:options()});
  if(!config.columns.length&&!config.rules.length)return toast('本批为连接器固定字段，暂无需要保存的对照。');
  download(JSON.stringify(config,null,2)+'\n','Galaxy-'+batch.scope+'-列规则.json','application/json');
  toast('已生成规则，整表固定值和逐行修正不随规则保存。');
}
async function applyRecipe(file){
  if(!file||file.size>512*1024)throw Error('请选择有效的列规则 JSON，大小不超过 512 KB。');
  let recipe;
  try{recipe=JSON.parse((await file.text()).replace(/^\uFEFF/,''))}catch{throw Error('列规则不是有效的 JSON。')}
  const r=await rpc('apply',{scope:batch.scope,recipe});
  batch.plans=r.plans;batch.info=r.info;batch.rules=r.rules;render();
  modal('已对照表头',`<p>共匹配 ${r.matched.length} 张表。${r.matched.length?'已套用相同表头的字段规则，固定店铺和账号请重新确认。':'未匹配的表继续使用当前映射，请核对列序和列名。'}</p><p>载入 ${r.rules.length} 条人工对照，清洗后可在「批量对照」里复核或移除。</p><div class="btns end">${btn('close','继续核对','primary')}</div>`);
}
function reviewZones(){
  if(!batch.result)return [];
  return Object.entries(batch.result.zones).filter(([key,s])=>s.edited||key==='common'&&(batch.tagEdits.size||batch.rules.length||batch.result.photos?.stats.confirmed||Object.keys(batch.links).length||Object.keys(batch.attach).length));
}
function outstandingWork(){
  if(batch.demo)return [];
  return reviewZones().map(([zone])=>zone).filter(zone=>!batch.kept.has(zone));
}
function recordOutput(zone){
  // 草稿和仍待核的手改内容不会写入正式数据，不能用一次普通导出清除提醒。
  if(zone==='common'&&[...batch.tagEdits.values()].some(v=>v.review?.draft))return;
  if(batch.result.rows.some(r=>r.zone===zone&&r.action&&r.status==='hold'))return;
  batch.kept.add(zone);
}
function progress(){
  const available=reviewZones();
  const buttons=available.map(([key,s])=>{
    const edits=[s.edited?fmt(s.edited)+' 行修正':'',key==='common'&&batch.tagEdits.size?fmt(batch.tagEdits.size)+' 款打标':''].filter(Boolean);
    return btn('saveProgress',icon('download')+'保存'+zones[key]+'进度'+(edits.length?' · '+edits.join('、'):''),'soft',`data-zone="${key}"`);
  }).join('');
  modal('分次核对',`<p>进度文件含人工修正、款式打标、配款编号、已确认的对照和选图摘要，不含原图或整张源表。此文件未加密，请按分区妥善保管，勿对外发送。更改款式库后请重新核对配款。</p>
    ${buttons||notice('打标、逐行修正、配款、词语对照或人工选图后即可保存。')}
    <hr><div><h3>继续之前的核对</h3><p>按原顺序导入同一批文件和图片，使用相同代号、列对应和图片类型，清洗后再读取进度。含打标时须沿用原截止日。原表有变动就不会套用旧修正。</p></div>
    <div class="btns end">${btn('close','取消')}${btn('loadProgress','读取进度文件','primary')}</div>`);
}
async function saveProgress(zone){
  const data=await rpc('checkpoint',{options:options(),zone,tags:zone==='common'?tagFile():undefined});
  const bytes=new TextEncoder().encode(JSON.stringify(data)+'\n');
  if(bytes.length>20*1024*1024)throw Error('进度超过 20 MiB，请先导出本批结果，再按批次拆分原表。');
  download(bytes,'Galaxy-'+batch.scope+'-'+zones[zone]+'-'+batch.day+'-工作进度.json','application/json');
  batch.kept.add(zone);
  close();toast('进度文件已生成，请将它与对应的原表分开妥善保管。');
}
async function loadProgress(file){
  if(file.size>20*1024*1024)throw Error('进度文件过大，请检查来源。');
  let data;
  try{data=JSON.parse((await file.text()).replace(/^\uFEFF/,''))}catch{throw Error('进度文件无法读取，请选择工作台生成的进度 JSON。')}
  let day=batch.day;
  if(data?.styleTags&&data.zone==='common'&&data.scope===batch.scope&&typeof data.day==='string'&&data.day!==day&&/^\d{4}-\d{2}-\d{2}$/.test(data.day)){
    if(reviewZones().length||Object.keys(batch.result.zones).length!==1||library)
      throw Error('打标进度使用 '+data.day+' 作为截止日。请先保存当前进度，用相同的原表和原截止日重新核对。');
    if(!window.confirm('打标进度的截止日是 '+data.day+'，本批为 '+day+'。按原截止日重新核对这批资料并读取进度吗？'))return;
    day=data.day;
  }
  const change=await rpc('restore',{options:options({day}),file:data,tags:data?.zone==='common'?tagFile():undefined},'正在核对原表与进度');
  const prior=reviewZones().some(([key])=>key===data.zone);
  if(day!==batch.day)change.day=day;
  await commit(change);
  if(!prior)batch.kept.add(data.zone);
  toast('已恢复'+zones[data.zone]+'进度，按 '+batch.day+' 复核。可撤销。');
}
function profile(part=batch.result.sources[0].part){
  const profiles=batch.result.profiles, p=profiles.find(x=>x.part===part);
  modal('字段概况',`<label class="stack">工作表<select id="prof">${profiles.map(x=>opt(x.part,x.part+' · '+summaryName(x.table),p.part)).join('')}</select></label>
  <p>参与统计 ${fmt(p.参与)} 条。未参与 ${fmt(p.未参与)} 条，包括上游待核、整行隐去和人工排除的记录。</p>
  <div class="tablewrap"><table><thead><tr><th>字段</th><th>已提供</th><th>空白</th><th>不同值</th><th>可用中有值</th></tr></thead><tbody>
  ${p.fields.map(f=>`<tr><td>${esc(f.字段)}<br><small>${f.要求}</small></td><td>${fmt(f.提供)}</td>
    <td class="${f.空白&&f.要求==='必取'?'warn':''}">${fmt(f.空白)}</td><td>${fmt(f.不同值)}</td><td>${fmt(f.可用中有值)}</td></tr>`).join('')}
  </tbody></table></div><p class="hint">按整理后的值统计。可选项为空不影响交付，缺失原因不推测。</p>
  `);
}
function issuePick(){
  if(!['hold','notes','unbound'].includes(batch.tab)){batch.issue='';return ''}
  const agg=new Map();
  for(const row of batch.result.rows){
    if(batch.filter&&row.part!==batch.filter)continue;
    const reasons=batch.tab==='unbound'&&row.unbound?[row.unbound]:
      batch.tab==='hold'&&row.status==='hold'?row.errors:batch.tab==='notes'&&row.status==='ok'?row.notes:null;
    if(reasons)for(const msg of reasons)agg.set(msg,(agg.get(msg)||0)+1);
  }
  if(!agg.has(batch.issue))batch.issue='';
  if(agg.size<2){batch.issue='';return '';}
  const title=batch.tab==='unbound'?'按未配款原因筛选':'按问题筛选';
  return `<div class="filters" style="padding-top:0"><select id="issue" style="max-width:100%;width:100%" aria-label="${title}">${opt('',title+' · '+agg.size+' 类',batch.issue)}${[...agg.entries()].sort((a,b)=>b[1]-a[1]).map(([msg,n])=>opt(msg,n+' 条 · '+msg,batch.issue)).join('')}</select></div>`;
}
function reconciliationNotice(result){
  const a=result.reconciliation;
  if(!a?.total)return '';
  const x=a.items[0],details=[x.quantityDiff!=='0'?'合计减分码差 '+x.quantityDiff+' 件':'',
    x.amountDiff&&x.amountDiff!=='0'?'金额不平':'',x.scopeConflict?'归属冲突':''].filter(Boolean);
  return notice('业务对账仍有 '+a.total+' 组待核。首组'+details.join('、')+'。请商品运营核对 '+x.refs.slice(0,2).join(' 与 ')+'，完整来源见 Excel「业务对账」。',true);
}
// 只复用清洗已确认的归并关系。每次重算更换结果对象，原行修正、排除或撤销后不沿用旧分组。
const mergeCache=new WeakMap();
function styleMerges(){
  const result=batch.result;
  if(mergeCache.has(result))return mergeCache.get(result);
  const groups=new Map();
  let count=0;
  if(result.stats.dupe){
    for(const r of result.rows){
      if(r.table!=='D05'||r.status!=='dupe'||!r.duplicateOf)continue;
      if(!groups.has(r.duplicateOf))groups.set(r.duplicateOf,[r.duplicateOf]);
      groups.get(r.duplicateOf).push(r.id);count++;
    }
  }
  const view={groups,count,only:count>0&&result.sources.every(x=>x.table==='D05')};
  mergeCache.set(result,view);
  return view;
}
function styleSourceBar(r){
  const ids=styleMerges().groups.get(r.duplicateOf||r.id);
  if(!ids)return '';
  const i=ids.indexOf(r.id);
  const turn=(label,j)=>btn('styleSource',label,'small',ids[j]?'data-row="'+ids[j]+'"':'disabled');
  return `<div class="line sameStyle"><strong>同款原行　${fmt(i+1)} / ${fmt(ids.length)}</strong>
    <div class="group">${turn('上一条',i-1)}${turn('下一条',i+1)}</div></div>`;
}
function review(){
  if(batch.media.only)return libraryPhotos(true);
  const stats=batch.result.stats;
  const left=batch.result.binding.unbound;
  const merge=styleMerges();
  const tabLabels=merge.only?{...types,all:'全部原行',ok:'可用款',dupe:'已合并'}:types;
  const incomplete=batch.info.filter(i=>selected(i.id).use&&i.missing?.length);
  const onlyMissing=incomplete.length===1&&batch.result.sources.length===1&&stats.hold===stats.read;
  return `<div class="title"><div><h1>${merge.only&&!stats.hold?'已按款号整理为 '+fmt(stats.ok)+' 款':onlyMissing?'已读取 '+fmt(stats.read)+' 行原表':stats.hold?fmt(stats.hold)+' 条记录需要核对':left?fmt(left)+' 条还没配上款':'检查整理结果'}</h1><p>${merge.only&&!stats.hold?'原表 '+fmt(stats.read)+' 行，'+fmt(merge.groups.size)+' 个款号有多条记录，已自动合并。可在右侧切换同款原行。':onlyMissing?'可以直接查看已有内容，无需逐行补填。补齐原表后重新导入即可。':stats.hold?'选中一行，对照原表后保存修正。也可以先下载可用记录。':left?'缺少对应关系时可以先留空。确认款号后，再点「找款并确认」。':'可以点开记录核对来源，再下载结果。'}</p></div><div class="btns">
    ${btn('profile',icon('table')+'字段概况')}${batch.rules.length||batch.result.sources.some(x=>meta.lexicon[x.table])?btn('dict',icon('swap')+'批量对照'):''}${btn('delivery','查看交付 '+icon('arrow'),'primary big')}</div></div>
    ${merge.count&&(!merge.only||stats.hold)?notice('已自动合并 '+fmt(merge.groups.size)+' 个款号下的同款记录，原行仍可查看。'):''}
    ${incomplete.map(i=>notice(summaryName(selected(i.id).table)+' · 还缺少或未确认'+i.missing.join('、')+'。缺项可以留空，待核行不计入可用记录。')).join('')}
    ${reconciliationNotice(batch.result)}${tagEntry()}${bindingPanel()}${photoStrip()}
    <div class="stats">${['all','hold','ok','dupe','skip'].map(t=>btn('tab',`<b>${t==='hold'&&batch.result.reconciliation?.total?'逐行待核':tabLabels[t]}</b><strong>${fmt(t==='all'?stats.read:stats[t])}</strong>`,'stat '+(t==='hold'&&stats.hold?'attn ':'')+(batch.tab===t?'on':''),`data-tab="${t}"`)).join('')}</div>
    <div class="strip">${stats.notes?btn('notes','含提示 '+stats.notes+' 条',batch.tab==='notes'?'soft small':'link'):''}${stats.edited?btn('changes','人工处理 '+stats.edited+' 条',batch.tab==='edited'?'soft small':'link'):''}
    <span class="spacer"></span>${btn('progress',icon('clock',15)+'核对进度','small')}${batch.undo.length?btn('undo',icon('undo',15)+'撤销','small'):''}${batch.redo.length?btn('redo',icon('redo',15)+'恢复','small'):''}</div>
    ${batch.scope==='DEMO-A'&&batch.demo&&stats.hold?`<div class="smallLine">${notice('练习提示　验货原单已确认实检 4 件，其中 3 件可复架。试着把可复架量改成 3，再保存修正。')}</div>`:''}
    <div class="work"><section class="panel">
      <div class="filters"><select id="which" ${batch.result.sources.length===1?'hidden':''} aria-label="筛选资料表">${opt('','全部资料表',batch.filter)}${batch.result.sources.map(src=>opt(src.part,src.part+' · '+summaryName(src.table),batch.filter)).join('')}</select>
      <input type="search" id="search" value="${esc(batch.q)}" aria-label="查找记录" placeholder="搜商品标题、款号、SKU 或问题"></div>
      <div id="issuePick">${issuePick()}</div><div class="records" id="records"></div><div id="pager" class="line pager"></div></section>
      <aside class="panel pad pile selectedRow" id="detail"></aside></div>`;
}
const rowTitle=r=>batch.result.reviewTitles?.get(r.id)||'';
function filtered(){
  const q=batch.q.trim().toLowerCase();
  const byStyle=batch.tab==='ok'&&styleMerges().only;
  const matches=batch.result.rows.filter(r=>(!batch.ordinary||r.zone==='common')&&(!batch.filter||r.part===batch.filter)&&
    (batch.tab==='all'||batch.tab==='unbound'&&r.unbound||batch.tab==='bound'&&r.link||batch.tab==='chosen'&&r.chosen||batch.tab==='edited'&&r.action||batch.tab==='notes'&&r.status==='ok'&&r.notes.length||r.status===batch.tab||byStyle&&r.status==='dupe')&&
    (!batch.issue||(batch.tab==='unbound'?r.unbound===batch.issue:batch.tab==='hold'?r.errors.includes(batch.issue):r.notes.includes(batch.issue)))&&
    (!q||[r.id,r.table,rowTitle(r),r.link?.款号,...Object.values(r.values),...r.errors,...r.notes].join(' ').toLowerCase().includes(q)));
  if(!byStyle)return matches;
  // 搜索所有商品标题。命中合并行时显示命中原行，同一款仍只占一个位置。
  const styles=new Map();
  for(const r of matches){
    const id=r.duplicateOf||r.id;
    if(!styles.has(id)||r.id===batch.active)styles.set(id,r);
  }
  return [...styles.values()];
}
function drawRows(){
  if(!queuedTask)dismissAnswer();
  clearRowPictures();
  const merge=styleMerges();
  const found=filtered(),total=found.length, pages=Math.max(1,Math.ceil(total/pageSize));
  batch.page=Math.max(0,Math.min(batch.page,pages-1));
  const start=batch.page*pageSize;
  const page=found.slice(start,start+pageSize);
  const withPhotos=comparisonAvailable()&&page.some(canCompare);
  const current=page.find(r=>r.id===batch.active)||page[0];
  batch.active=current?.id||null;
  if(current&&current.zone!=='common'){lastTopic=null;dismissAnswer()}
  $('records').innerHTML=page.length?`<table class="${withPhotos?'withPhotos':''}"><thead><tr>${withPhotos?'<th class="coverCell">款图</th>':''}<th>${page.some(rowTitle)?'商品标题 / 位置':'资料 / 位置'}</th><th>原始编号</th><th>核对事项</th><th>状态</th></tr></thead><tbody>${page.map(r=>{
    const key=catalog[r.table].keys,title=rowTitle(r);
    const identifiers=r.redacted||r.upstream?[]:[r.values.款号||r.values.开发号,r.values.SKU编码,...key.map(k=>r.values[k])].filter(Boolean);
    const same=merge.groups.get(r.duplicateOf||r.id);
    const cue=same?fmt(same.length)+' 条原行合为 1 款':r.errors.join(' · ')||r.unbound||r.notes.join(' · ')||r.action||r.steps.join(' · ')||(r.duplicateOf?'保留 '+r.duplicateOf:'已通过规则');
    return `<tr data-do="select" data-row="${r.id}" tabindex="0" class="${r===current?'active':''}" aria-selected="${r===current}">
      ${withPhotos?`<td class="coverCell"><span data-cover="${r.id}">—</span></td>`:''}
      <td>${title?`<strong class="rowTitle" title="${esc(title)}">${esc(title)}</strong>`:`<strong>${esc(summaryName(r.table))}</strong>`}
        <small class="mono">${title?`<span class="rowSource">${esc(summaryName(r.table))} · </span>`:''}${r.id}</small></td>
      <td>${esc([...new Set(identifiers)].slice(0,2).join(' / ').slice(0,60)||'—')}</td><td>${esc(cue.slice(0,55))}</td>
      <td>${r.unbound?badge(r.blocked?'归属冲突':'未配款','warn'):badge(same&&r.status==='dupe'?(merge.only&&batch.tab==='ok'?'可用':'已合并'):types[r.status],r.status==='ok'?'':r.status==='hold'?'warn':'gray')}</td></tr>`;
  }).join('')}</tbody></table>`:empty(batch.tab==='hold'&&!batch.result.stats.hold?'没有待核行':'没有匹配的记录','切换分类或调整筛选条件。');
  $('pager').hidden=pages<=1;
  $('pager').innerHTML=pages<=1?'':`<span>${merge.only&&batch.tab==='ok'?'可用款':merge.only&&batch.tab==='dupe'?'已合并':types[batch.tab]} ${fmt(total)} ${merge.only&&batch.tab==='ok'?'款':'条'}</span><div class="group">${btn('prev','上一页','small',batch.page?'':'disabled')}<span>${batch.page+1} / ${pages}</span>${btn('next','下一页','small',batch.page<pages-1?'':'disabled')}</div>`;
  $('detail').innerHTML=current?detail(current):`<h3>本批核对结果</h3>${notice('已计入 '+batch.result.stats.read+' 条，所有行都有去向。')}<p class="hint">交付时只把可用行写入标准表。重复、待核及人工排除行留在逐行核对中。</p>`;
  dirty=false;
  if(withPhotos)requestCompare({mode:'rows',active:batch.active,rows:page.map(r=>r.id)});
}
function detail(r){
  const s=catalog[r.table],file=batch.info.find(i=>i.id===r.part),viewOnly=r.frozen||r.skip;
  const action=batch.edits[r.id];
  const issues=[...r.errors,...r.notes,...(r.duplicateOf&&r.table!=='D05'?['已与 '+r.duplicateOf+' 折叠，只保留一次。']:[])];
  const siblings=r.group?batch.result.rows.filter(x=>x.group===r.group&&x.id!==r.id):[];
  // 未导出的可选列默认收好。主标识、待修信息和设计原话始终可见。
  const source=batch.plans[r.part],visible=[],extra=[];
  for(const k of s.fields){
    const show=s.req.includes(k)||s.either?.includes(k)||r.values[k]!=null||Object.hasOwn(source?.map||{},k)||
      r.table==='D01'&&k==='原因'||r.errors.some(msg=>msg.includes(k));
    (show?visible:extra).push(k);
  }
  const form=keys=>`<div class="editForm">${keys.map(k=>{
      const long=/答复|摘要|原因$|范围|任务|停用条件/.test(k);
      const v=r.values[k]??'';
      const lock=viewOnly||s.basis&&k==='统计口径';
      const attr=`data-cell="${esc(k)}" maxlength="1200" ${lock?'disabled':''}`;
      return `<label class="stack ${long?'full':''}"><span>${esc(k)}${s.req.includes(k)?'<i class="req">＊</i>':''}</span>
      ${long?`<textarea rows="2" ${attr}>${esc(v)}</textarea>`:`<input ${attr} value="${esc(v)}" placeholder="未提供">`}</label>`;
    }).join('')}</div>`;
  const fields=form(visible)+(extra.length&&!viewOnly?
    `<details class="moreCells"><summary>其他选填项 · ${extra.length} 项未提供，无需补齐</summary>${form(extra)}</details>`:'');
  return `<div class="line"><h3>${esc(s.title)}</h3>${badge(zones[r.zone],r.zone==='common'?'':'warn')}</div>
    ${styleSourceBar(r)}
    ${rowTitle(r)?`<div class="productTitle"><span class="hint">商品标题</span><strong>${esc(rowTitle(r))}</strong></div>`:''}
    <div><strong class="mono">${r.id}</strong><p class="hint">${esc(file.label)}${file.sheetLabel?'　·　'+esc(file.sheetLabel):''}　·　${file.scope?'序号 ':'第 '}${r.line}${file.scope?'':' 行'}${file.layout?.type==='sizes'?' · '+esc(r.values.尺码||'')+' 码':''}</p></div>
    ${issues.length?notice(issues.join('　/　'),!!r.errors.length):''}
    ${rowPlates(r)}
    ${siblings.length?`<div class="group"><span class="tiny">同组查看</span>${siblings.slice(0,5).map(x=>btn('jump',x.id,'small',`data-row="${x.id}"`)).join('')}</div>`:''}
    ${viewOnly&&!r.skip?`<p class="hint">请在原文件或取数配置中核实后重新导入。此行已隔离，无法在这里放行。</p>`:
    fields}
    ${r.link?notice('配款 '+r.link.款号+' · '+r.link.依据+(r.link.对照?' · '+r.link.对照:'')):''}
    ${bindControl(r)}
    ${r.originalResult&&r.originalResult!==r.values.结果?notice('原评审词　'+r.originalResult):''}
    ${r.delta?.length?`<details><summary>查看本行修正</summary>${r.delta.map(d=>`<p>${esc(d.字段)}　${esc(d.原值??'原值未提供')} → ${esc(d.新值??'留空')}</p>`).join('')}</details>`:''}
    ${r.steps.length?`<p class="hint">${esc(r.steps.join(' · '))}</p>`:''}
    ${r.action?`<div class="line">${badge(r.action,'gray')}${btn('revert','撤回本行处理','link')}</div>`:''}
    ${!viewOnly?`<label class="stack">处理依据<select id="reason">${meta.reasons.map(t=>opt(t,t,action?.reason||meta.reasons[0])).join('')}</select></label>
    <div class="line">${btn('skip','排除这行','danger small')}${btn('edit','保存修正','primary')}</div><small>只修改本批副本，原表仍在原处。未说明的原因可以留空。</small>`:''}`;
}
function snapshot(){return {day:batch.day,tagEdits:batch.tagEdits,tagCursor:batch.tagCursor,edits:batch.edits,rules:batch.rules,photoChoices:batch.photoChoices,attach:batch.attach,links:batch.links}}
async function commit(change,kind='action'){
  const before=snapshot();
  const {tagEdits,tagCursor,...other}=change;
  const r=await rpc('check',{options:options(other)},'正在重新核对整批');
  if(kind==='action'){batch.undo.push(before);batch.redo=[];if(batch.undo.length>60)batch.undo.shift()}
  if(kind==='undo'){batch.undo.pop();batch.redo.push(before)}
  if(kind==='redo'){batch.redo.pop();batch.undo.push(before)}
  const current=batch.result.cards[batch.card]?.款号;
  if(change.edits&&change.edits!==before.edits){
    for(const row of r.rows)if(change.edits[row.id]!==before.edits[row.id])batch.kept.delete(row.zone);
  }
  for(const k of ['rules','attach','links','photoChoices','tagEdits','day'])
    if(change[k]!==undefined&&change[k]!==before[k])batch.kept.delete('common');
  const card=Math.max(0,r.cards.findIndex(x=>x.款号===current));
  Object.assign(batch,change,{result:r,card,saved:false});
  if(batch.tab==='unbound'&&!r.binding.unbound){batch.tab='all';batch.page=0}
  const active=r.rows.find(x=>x.id===batch.active);
  if(batch.tab==='hold'&&r.stats.hold===0){batch.tab='all';batch.page=0}
  if(active&&batch.tab==='all'&&!batch.filter&&!batch.q)batch.page=Math.floor(r.rows.indexOf(active)/pageSize);
  close();render();
  toast(kind==='action'?'已重新核对，当前待核 '+fmt(r.stats.hold)+' 条。':kind==='undo'?'已撤销上一步':'已恢复上一步');
}
async function edit(kind){
  const id=batch.active,r=batch.result.rows.find(x=>x.id===id);
  if(!r||r.frozen)return;
  const edits={...batch.edits};
  if(kind==='revert'){delete edits[id];return commit({edits,rules:batch.rules})}
  const set={...edits[id]?.set};
  let changed=false;
  if(kind==='edit'){
    for(const el of document.querySelectorAll('#detail [data-cell]')){
      const k=el.dataset.cell;
      if(!el.disabled&&el.value!==(r.values[k]??'')){set[k]=el.value;changed=true}
    }
    if(!changed)return toast('没有修改内容。请先核实要修正的字段。');
  }
  edits[id]={set,reason:$('reason').value,skip:kind==='skip'};
  return commit({edits,rules:batch.rules});
}
function dictionary(){
  const pairs=Object.entries(meta.lexicon).flatMap(([table,keys])=>keys.map(field=>({table,field}))).filter(x=>batch.result.sources.some(s=>s.table===x.table));
  if(!pairs.length&&!draft.length)return modal('本批无需词语对照','<p>可在设计评审表中对照未知结果，或在商品色码、颜色和尺码表中确认归组。</p>');
  const entries=draft.map((r,i)=>`<div class="line"><span>${esc(r.table)} · ${esc(r.field)}　${esc(r.from)} → ${esc(r.to)}</span>${btn('removeRule','移除','quiet',`data-i="${i}"`)}</div>`).join('');
  modal('批量对照',`<p>确认一次，同一批同一列的完全相同词一起处理。色码只增加归组，原值保留。评审词需按品牌的真实含义确认。</p>
  ${pairs.length?`<label class="stack">资料和字段<select id="dictKey">${pairs.map(x=>opt(x.table+'|'+x.field,summaryName(x.table)+' · '+x.field)).join('')}</select></label>
  <div id="dictValues" class="pile"></div>`:''}
  <div class="pile scroller">${entries||'<small>尚未添加对照</small>'}</div>
  <div class="btns end">${btn('close','取消')}${btn('applyRules','应用并重新核对','primary')}</div>`);
  if(pairs.length)dictValues();
}
function dictValues(){
  const [table,field]=$('dictKey').value.split('|'), counts=new Map();
  for(const r of batch.result.rows){
    if(r.table!==table||r.frozen||r.skip)continue;
    const v=field==='结果'?r.originalResult:r.values[field];
    if(!v||v.length>32||field==='结果'&&Object.hasOwn(meta.results,v)||draft.some(x=>x.table===table&&x.field===field&&x.from===v))continue;
    counts.set(v,(counts.get(v)||0)+1);
  }
  const list=[...counts].sort((a,b)=>b[1]-a[1]);
  const targets=[...new Set(Object.values(meta.results))];
  $('dictValues').innerHTML=list.length?`<div class="fields"><label class="stack">原词<select id="dictFrom">${list.map(([v,n])=>opt(v,v+' · '+n+' 条')).join('')}</select></label><label class="stack">${field==='结果'?'确认为':'归入分组'}${field==='结果'?`<select id="dictTo">${opt('','请选择','')}${targets.map(v=>opt(v,v)).join('')}</select>`:'<input id="dictTo" maxlength="32" placeholder="填写内部归组名">'}</label></div>${btn('addRule',icon('plus')+'添加对照','soft')}`:notice('当前列没有需要再对照的词。');
}
function journeyEntry(){
  const flow=batch.result?.journey;
  if(!flow||!flow.events&&!flow.modes.length)return '';
  const record=flow.events?fmt(flow.events)+' 条历程记录':'本批业务提示';
  const routes=flow.modes.map(item=>item.title).join(' · ');
  return '<section class="panel pad pile journeyEntry"><div class="line"><h2>款式复盘</h2>'+badge(record)+'</div>'+
    (routes?'<p>'+esc(routes)+'</p>':'')+
    (flow.events?'<p class="hint">按款号或开发号查原话、交期和销售反馈。'+(flow.transferred?'已接回 '+fmt(flow.transferred)+' 条仅有开发号的记录。':'')+'</p>'+
     '<div>'+btn('journey','查看款式历程','soft')+'</div>':
     flow.modes.map(item=>'<p class="hint">'+esc(item.tip)+'</p>').join(''))+'</section>';
}
async function showJourney(style='',tab='all',saved=false){
  if(!saved&&(!batch.result?.zones.common||batch.zone!=='common'))return;
  const flow=await rpc('journey',{library:saved},'正在整理款式历程');
  if(!saved&&tab==='plan'&&!flow.delivery.length)return say('这批没有可核对的交付节点','请导入采购单明细，核实采购单号、行号、交付批与交付节点。有改期时保留原修订记录。');
  if(!saved&&tab==='review'&&!flow.decisions)return say('这批没有可回查的评审或商品决定','可以只导入同一品牌的评审记录。还没有正式款号时可保留开发号。');
  modal(saved?'款式库复盘':'本批款式复盘','<div id="journeyHost"></div>');
  $('dialog').classList.add('wideModal');
  const host=$('journeyHost');
  const sheet=document.createElement('style');sheet.textContent=journeyCss();host.before(sheet);
  renderJourney(host,flow,{style,tab,...(saved?{}:{openSource:ref=>{
    if(!batch.result.rows.some(r=>r.id===ref)){
      toast('此证据来自已打开的款式库，请按批次编号在库内回查。');return;
    }
    close();operate({dataset:{do:'jump',row:ref}}).catch(error);
  }})});
}
function reviewDigest(){
  const r=batch.result.review;
  if(batch.zone!=='common'||!r.total)return '';
  return `<section class="panel pad pile"><div class="line"><h2>评审回顾</h2>${badge(fmt(r.total)+' 次评审')}</div>
    <p class="hint">${fmt(r.total-r.missing)} 次有原因，${fmt(r.missing)} 次未说明。${fmt(r.development)} 次原表仅有开发号，仍计入回顾。按评审事件计数，同款多次过稿会分开保留。</p>
    ${r.groups.slice(0,30).map(g=>`<details><summary>${esc(g.波段||'未标波段')}　·　${esc(g.结果)}　${fmt(g.条数)} 次，${fmt(g.有原因)} 次有原因</summary>
      ${g.证据.slice(0,12).map(e=>`<div class="event"><small>${esc(e.评审时间)}　${esc(e.款号||e.开发号)}　${esc(e.版次)}</small>
        <p>${esc(e.原因||'原因未说明')}</p>${btn('jump',e.定位+'　查看来源','link',`data-row="${e.定位}"`)}</div>`).join('')}
      </details>`).join('')}
    <small>此处最多列出 30 个分组，每组展示前 12 条。全部可用记录见资料包内的评审回顾。</small></section>`;
}
function deliver(){
  if(batch.media.only)return libraryPhotoDelivery();
  const {result:r,zone}=batch,stats=r.zones[zone],common=zone==='common';
  const files=r.sources.filter(s=>s.zone===zone),card=common&&r.cards[batch.card]?styleTags.project(r.cards[batch.card],batch.tagEdits):null;
  const item=(i,l,v)=>`<li>${icon(i,20)}<div><strong>${l}</strong><p>${v}</p></div></li>`;
  const lines=files.map(file=>{
    const s=file.stats,source=batch.info.find(f=>f.id===file.part);
    return `<tr><td>${esc(summaryName(file.table))}<br><small>${file.part} · ${esc(source.label)}</small></td><td>${fmt(s.read)}</td><td>${fmt(s.ok)}</td><td>${fmt(s.hold)}</td><td>${fmt(s.dupe+s.skip)}</td></tr>`;
  }).join('');
  const view=card?`<section class="panel pad pile styleProof"><div class="line"><h2>${esc(card.款号)}${batch.demo&&batch.scope==='DEMO-JK001'?'　'+caseName:''}</h2><span class="tiny">${fmt(card.色码.length)} 个色码　·　${card.评审.length} 次评审</span></div>
    ${library&&card.来自款式库?btn('libItem','款号来自库内 · 看历史','link','data-style="'+esc(card.款号)+'"'):''}
    ${r.cards.length>1?cardSelector(r.cards):''}${comparisonAvailable()?'<div id="cardImages" class="compareBlock"></div>':''}${card.图片?`<div class="line"><span class="hint">${card.图片状态} · ${card.图片.length} 张</span>${btn('gallery','查看这款图片','small soft','data-i="'+batch.card+'"')}</div>`:''}
    <div class="story"><div class="group">${badge(card.款式角色||"角色待补",card.款式角色?"":"warn")}${card.款式特征.map(k=>badge(k,"gray")).join("")}${card.色码.slice(0,16).map(x=>badge(x.颜色+' / '+x.尺码,'gray')).join('')}${card.色码.length>16?'<span>…</span>':''}</div>
    ${card.评审.length?`<h3>设计评审　${card.评审.length} 次评审</h3>`:''}
    ${card.评审.length?card.评审.slice(0,25).map(x=>`<div class="event"><div class="line">${badge(x.结果,x.结果==='通过'?'':'warn')}<span class="tiny">${esc(x.版次)} · ${esc(x.时间)}</span></div><p>${esc([x.评审阶段,x.评审岗位,x.原因||'原因未说明'].filter(Boolean).join(' · '))}</p>${btn('jump',x.证据+'　查看来源','link',`data-row="${x.证据}"`)}</div>`).join(''):'<p class="hint">本批没有匹配到已确认的评审记录。</p>'}</div>
    <details class="evidence"><summary>查看来源记录</summary><div class="pile">${Object.entries(card.关联).map(([id,refs])=>`<div><h3>${esc(summaryName(id))} · ${refs.length} 条来源</h3><div class="group">${refs.slice(0,15).map(x=>btn('jump',x,'small',`data-row="${x}"`)).join('')}${refs.length>15?'<small>此处仅列前 15 条，资料包保留全部</small>':''}</div></div>`).join('')}</div>
    <p class="hint">每次评审只记一次。未配款的评审单独保留。零星评审不足以代表品牌长期倾向。</p></details></section>`:'';
  const auditGroups=common?r.reconciliation?.total||0:0;
  const heading=stats.hold?'还有 '+fmt(stats.hold)+' 条待核':auditGroups?'资料可下载，另有 '+fmt(auditGroups)+' 组对账待核':!stats.ok?'请查看核对清单':batch.demo?'示例已整理好':'已整理 '+fmt(stats.ok)+' 条可用记录';
  const compact=common&&batch.instant&&!r.reconciliation?.total&&!stats.hold&&!r.binding.unbound&&!r.photos?.issues?.length;
  const intro=batch.demo&&batch.scope==='DEMO-K17'?'查看 K17 的评审和交期，再下载 Excel。要换成自己的表，请点「退出示例」。':
    batch.demo?'先看款图和评审，再下载 Excel。点「退出示例」就能换成自己的表。':
    batch.instant?'已按原表列名整理，原文件没有改动。要修改对应关系，请回到「核对字段」。':'只把可用行写进标准表。请按权限分别保存，原表不会改动。';
  return `<div class="title exportTitle"><div><h1>${heading}</h1><p>${intro}</p>${common?reconciliationNotice(r):''}</div><div class="btns">${batch.demo?'':btn('progress',icon('clock')+'核对进度')}${batch.demo&&batch.instant?'':btn('save',icon('tune')+'保存列规则')}</div></div>
  ${Object.keys(r.zones).length>1?`<div class="scope-buttons">${Object.entries(r.zones).map(([z,c])=>btn('zone',esc(zones[z])+'　'+fmt(c.ok),'small '+(zone===z?'on':''),`data-zone="${z}"`)).join('')}</div>`:''}
  <div class="deliver${view?' hasProof':''}"><div class="pile exportActions">
  <section class="panel delivery pile"><div class="line"><h2>${zones[zone]}</h2><span>${files.length} 张表${common&&r.cards.length?'　/　'+fmt(r.cards.length)+' 款':''}</span></div>
  <div><span class="headcount">${fmt(stats.ok)}</span>　条可用记录<p>读取 ${fmt(stats.read)} 条　·　${auditGroups?'逐行待核':'待核'} ${fmt(stats.hold)}　·　折叠 ${fmt(stats.dupe)}　·　排除 ${fmt(stats.skip)}</p>${auditGroups?`<p>商品运营对账待核 ${fmt(auditGroups)} 组</p>`:''}</div>
  <div class="btns">${btn('excel',icon('download')+(stats.ok?'下载 Excel':'下载核对表'),'primary big')}${btn('download',icon('layers')+(stats.ok?'完整资料包 ZIP':'核对清单 ZIP'))}</div>
  <p>${!common?'本区独立交付，请保存在受限目录。':'日常看表选 Excel。给内部工具用，选 ZIP。'}${common&&r.photos?.stats?.photos?'原图请另存。':''}</p>
  <div id="downloadReceipt" role="status" hidden></div></section>
  ${common?journeyEntry()+tagEntry()+(compact?'':bindingPanel(true))+photoDelivery()+storePanel():''}
  ${stats.hold?notice('有 '+stats.hold+' 条仍待核实。资料包仅包含这些行的位置与问题，不会把它们当成可用数据。',true):''}
  <details class="panel pad auditDetails" ${compact?'':'open'}><summary>逐表对账${compact&&r.binding.eligible?'　·　已配款 '+fmt(r.binding.bound)+' / '+fmt(r.binding.eligible)+' 条':''}${stats.notes?'　·　'+fmt(stats.notes)+' 条有提示':''}</summary>
  <div class="pile">${compact?bindingPanel(true):''}<div class="tablewrap"><table><thead><tr><th>资料</th><th>读取</th><th>可用</th><th>待核</th><th>折叠 / 排除</th></tr></thead><tbody>${lines}</tbody></table></div>
  <p class="hint">${stats.notes} 条可用记录附有提示。核对文件可按原始行号、取数序号或证据编号定位。</p></div></details></div>
  <div class="pile proofColumn">${view}${compact&&r.review?.total?`<details class="panel pad auditDetails"><summary>按波段回顾评审</summary>${reviewDigest()}</details>`:reviewDigest()}<details class="panel pad"><summary>资料包怎么用</summary><ul class="legend">
  ${item('table','给业务同事','用 Excel 查看可用数据与逐行核对。用文本方式导入 CSV，保留编号的前导零。')}
  ${item('layers','给内部数据工具','用标准记录 JSONL、字段结构和来源定位复核。缺失值保留为空，切勿直接发送给外部模型。')}
  ${item('clock','下一次整理','另存列规则，只包含批次代号、表头指纹、列位置和人工词语对照。新一批先勾选「每次先核对字段」，导入报表后再读取规则。')}</ul></details>
  </div></div>`;
}
function discard(){
  if(!dirty)return true;
  if(!window.confirm('这一行有未保存修正，放弃后继续吗？'))return false;
  dirty=false;return true;
}
async function operate(el){
  const {do:op,row,tab,step,part,zone,i}=el.dataset;
  if(op==='cancel'){
    if(indexing){worker.postMessage({type:'pauseVision'});$('waiting').textContent='正在完成当前图片';return}
    if((dirty||outstandingWork().length)&&!window.confirm('取消将清空整个临时批次，未另存的修改会丢失。仍然取消吗？'))return;
    abortJob?.();await Promise.resolve();return clear();
  }
  if(busy)return;
  if(op==='askTask')return askTask();
  if(op==='roleGuide'&&['C05','L05'].includes(i)){
    queuedTask=null;
    return departmentTask({dept:i==='C05'?'客服售后':'直播投放',report:i});
  }
  if(op==='dismissTask'){queuedTask=null;return dismissAnswer()}
  if(op==='taskChoice'){
    if(!taskGuard())return;
    const action=taskReply?.actions[+i]?.[1];
    if(action){queuedTask=null;dismissAnswer();await action()}
    return;
  }
  if(op==='answerField')return answerField(el);
  if(op==='explainField')return say('先别把货号当成款号','请从商品档案导出款号与 SKU 对应表。若原表另有真实款号列，可直接选那一列。',[['查看来源列',locateField]]);
  if(op==='sampleNext'||op==='samplePrev')return sampleStep(op==='sampleNext'?1:-1);
  if(op==='compareOpen'||op==='rowPlate'&&dirty)return openCompare(el.dataset.ref);
  if(op==='galleryStep')return galleryStep(+i);
  if(op==='compareTurn')return turnCompare(+i);
  if(dirty&&!['plateZoom','edit','skip','help','close','revert','resources','resourcesPage','template','sample','caseBook','photoDemo','licenses'].includes(op)&&!discard())return;
  if(photoOps.has(op))return photoOperate(op,el);
  if(op.startsWith('lib'))return libOperate(op,el);
  if(op.startsWith('match')||op.startsWith('vision'))return matchOperate(op,el);
  switch(op){
    case 'useStyleNumber':{
      const choice=styleCandidate();
      if(!choice||el.dataset.part!==batch.part||busy)return;
      const {sheet,index}=choice;
      const prev=selected(sheet.id);
      if(prev.table!=='D05')await updatePlan(sheet.id,{detect:true,header:prev.header,table:'D05'});
      const p=structuredClone(selected(sheet.id));
      if(p.table!=='D05'||p.header!==prev.header||p.photos?.[index])return;
      p.map.款号=index;
      await updatePlan(sheet.id,{plan:p});
      // 已确认整款编号后直接进入只读核对。不能推断图片类型，也不代替用户保存。
      if(validBatch())return check();
      window.scrollTo(0,0);return;
    }
    case 'departmentSheets':return departmentSheets();
    case 'downloadSheet':{
      if(typeof GALAXY_FORMS==='undefined')return;
      const form=GALAXY_FORMS[Number(i)];
      if(form)download(Uint8Array.from(atob(form.data),c=>c.charCodeAt(0)),form.name,form.total?'application/zip':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      return;
    }
    case 'help':return help();
    case 'resources':return resources('templates');
    case 'resourcesPage':return resources(el.dataset.page);
    case 'licenses':return modal('项目与第三方许可',GALAXY_NOTICES.map((s,i)=>(i===1?'<h3>第三方组件许可与声明</h3>':'')+'<pre style="white-space:pre-wrap;overflow-wrap:anywhere;font-family:inherit;font-size:13px;line-height:1.7">'+esc(s)+'</pre>').join(''));
    case 'close':return close();
    case 'go':return go(Number(step));
    case 'clear':return askReset();
    case 'yesClear':return clear(!!library);
    case 'demo':return load([],true);
    case 'sample':return download(asXlsx('三表练习'),'Galaxy-三表练习.xlsx');
    case 'pick':return $('files').click();
    case 'batchFolder':return $('batchFolder').click();
    case 'retryFolder':close();return $('batchFolder').click();
    case 'acceptIntake':return acceptIntake();
    case 'paste':
      modal('粘贴一张报表',`<p>从 WPS、飞书或钉钉复制表头和明细。先删除个人资料与未经授权的列。</p><label class="stack">表格内容<textarea rows="8" id="paste" spellcheck="false" placeholder="从表头开始粘贴，保持列间制表符"></textarea></label><p id="pasteHint" role="status" class="warn"></p><div class="btns end">${btn('close','取消')}${btn('readPaste','导入表格','primary')}</div>`);
      $('paste').focus();return;
    case 'readPaste':return readPastedTable($('paste').value);
    case 'source':batch.part=part;render();return;
    case 'guess':return updatePlan(batch.part,{detect:true});
    case 'confirmFields':{
      const p=structuredClone(selected(batch.part));delete p.confirm;await updatePlan(batch.part,{plan:p});
      const next=batch.info.find(i=>selected(i.id).use&&blockedSheet(i));
      if(next&&next.id!==batch.part){batch.part=next.id;render()}
      return toast('已确认本表。'+(next?'请继续核对提示。':'可以开始清洗。'));
    }
    case 'apply':return $('recipe').click();
    case 'save':return saveRecipe();
    case 'check':return el.getAttribute('aria-controls')==='mapOptions'?locateField():check();
    case 'assignTags':case 'designerMap':case 'designerTemplate':case 'designerReset':case 'designerCollect':
    case 'leaveDesigner':case 'backDesigner':case 'designerTag':case 'designerWeb':case 'designerWebZip':case 'designerSheet':case 'designerZip':return designerAction(op,+i);
    case 'styleTags':return startTags();
    case 'unlock':
      if(batch.tagEdits.size||batch.undo.length||batch.redo.length||Object.keys(batch.edits).length||batch.photoChoices.length||Object.keys(batch.attach).length||Object.keys(batch.links).length){
        const warn=outstandingWork().length>0;
        return modal('重新核对字段？','<p>调整列对应后，逐行修正、配款、选图和打标将清空。已确认的词语对照保留。原进度只能用于原来的表格和列对应。</p><div class="btns end">'+btn('close','取消')+btn('unlockYes','继续调整',warn?'danger':'primary')+(warn?btn('progress','先保存进度','primary'):'')+'</div>');
      }
    case 'unlockYes':close();batch.kept.clear();batch.tagEdits=new Map();batch.tagCursor='';batch.photoChoices=[];batch.attach={};batch.links={};batch.saved=false;batch.result=null;batch.undo=[];batch.redo=[];batch.edits={};render();return;
    case 'backResults':return go(batch.instant?nextPreviewStep(batch.result):3);
    case 'delivery':return go(4);
    case 'zone':batch.zone=zone;if(zone!=='common')lastTopic=null;render();return;
    case 'journey':return showJourney();
    case 'download':case 'excel':{
      const x=op==='excel',data=await rpc(x?'excel':'bundle',{zone:batch.zone,tags:batch.zone==='common'?tagFile():undefined},'正在生成交付文件');
      const filename='Galaxy-'+batch.scope+'-'+batch.day+'-'+zones[batch.zone]+(batch.result.zones[batch.zone].hold?'-含待核':'')+(x?'.xlsx':'.zip');
      download(data,filename);
      recordOutput(batch.zone);
      const hint=$('downloadReceipt');
      if(hint){
        hint.hidden=false;
        hint.textContent='已请求下载 '+filename+'。按 Ctrl + J 查看浏览器下载记录。'+(x?'打开后先看第一张「使用说明」。点击左列蓝字跳到明细。':'解压后再查看表格。');
      }else toast('文件已生成。按 Ctrl + J 查看浏览器下载记录。');
      return;
    }
    case 'tab':case 'notes':case 'changes':
      batch.ordinary=false;batch.tab=tab||(op==='changes'?'edited':op==='notes'?'notes':'all');
      batch.filter='';batch.issue='';batch.q='';batch.active=null;batch.page=0;render();return;
    case 'prev':case 'next':batch.page+=op==='next'?1:-1;batch.active=null;drawRows();return;
    case 'select':batch.active=row;drawRows();if(innerWidth<=860)$('detail').scrollIntoView({block:'start'});return;
    case 'styleSource':
      if(batch.tab==='ok'&&styleMerges().only&&!batch.filter&&!batch.q.trim()){
        batch.active=row;drawRows();return;
      }
      // 目标原行可能在当前搜索或状态范围以外，按原始位置打开。
    case 'jump':batch.ordinary=false;batch.issue='';batch.tab='all';batch.filter='';batch.q='';batch.active=row;batch.page=Math.floor(batch.result.rows.findIndex(r=>r.id===row)/pageSize);go(3);$('detail').scrollIntoView({block:'nearest'});return;
    case 'edit':case 'skip':case 'revert':return edit(op);
    case 'undo':case 'redo':if(batch[op].length)return commit(batch[op].at(-1),op);return;
    case 'progress':return progress();
    case 'saveProgress':return saveProgress(zone);
    case 'loadProgress':return $('progress').click();
    case 'profile':return profile();
    case 'dict':draft=batch.rules.slice();return dictionary();
    case 'removeRule':draft.splice(+i,1);return dictionary();
    case 'addRule':{
      const [table,field]=$('dictKey').value.split('|'),to=$('dictTo').value.trim();
      if(!to){$('dictTo').focus();return}
      draft.push({table,field,from:$('dictFrom').value,to});dictionary();$('dictKey').value=table+'|'+field;dictValues();return;
    }
    case 'applyRules':return commit({edits:batch.edits,rules:draft.slice()});
  }
}
async function change(e){
  const el=e.target,id=batch.part;
  if(busy)return;
  if(el.id==='designerFile'||el.id==='designerResults')return designerFiles(el);
  if(el.id==='inspectFirst'){inspectFirst=el.checked;return}
  if(el.id==='queryImg'||el.id==='remLink'||el.id==='selectCue')return matchChange(el);
  if(el.dataset.choice||el.id==='libIndex')return libChange(el);
  if(el.id==='photos'||el.id==='folder')return addPictures(el);
  if(el.id==='bareView'){
    if(!batch.result){batch.bareView=el.value;return}
    const view=el.value;close();
    const result=await rpc('check',{options:options({bareView:view})},'正在按已选类型重新配图');
    batch.result=result;batch.bareView=view;batch.saved=false;batch.kept.delete('common');render();return;
  }
  if(el.id==='requirePhotos'){batch.requirePhotos=el.checked;return}
  if(el.id==='photoFilter'){batch.photoFilter=el.value;return showAlbum()}
  if(el.id==='files'||el.id==='batchFolder'){
    const files=[...el.files];el.value='';return receiveFiles(files);
  }
  if(el.id==='extraReport'){const files=[...el.files];el.value='';return attachReport(files)}
  if(el.dataset.pickFile||el.id==='batchImages')return countIntake();
  if(el.id==='progress'){const file=el.files[0];el.value='';if(file)return loadProgress(file);return}
  if(el.id==='recipe'){const file=el.files[0];el.value='';if(file)return applyRecipe(file);return}
  if(el.id==='prof'){profile(el.value);return}
  if(el.id==='issue'){
    if(!discard()){el.value=batch.issue||'';return}
    batch.issue=el.value;batch.page=0;batch.active=null;drawRows();return
  }
  if(el.id==='card'){if(el.value!=='')chooseStyle(+el.value);return}
  if(el.id==='dictKey'){dictValues();return}
  if(el.id==='which'){
    if(!discard()){el.value=batch.filter;return}
    batch.ordinary=false;batch.filter=el.value;batch.page=0;batch.active=null;$('issuePick').innerHTML=issuePick();drawRows();return;
  }
  if(batch.step!==2||batch.result)return;
  const p=structuredClone(batch.plans[id]);
  for(const box of document.querySelectorAll('[data-fixed]'))p.fixed[box.dataset.fixed]=box.value.trim();
  if(el.id==='tableKind')return updatePlan(id,{detect:true,header:p.header,table:el.value});
  if(el.id==='header')return updatePlan(id,{detect:true,header:+el.value});
  if(el.id==='include'){
    p.use=el.checked;
    const scopes=batch.info.filter(i=>i.scope&&(i.id===id?p.use:selected(i.id).use)).map(i=>i.scope);
    if(scopes.length&&!library)batch.scope=scopes[0];
    return updatePlan(id,{plan:p});
  }
  if(el.dataset.map){
    const k=el.dataset.map;
    if(p.origin==='库内规则')p.origin='本批调整';
    if(p.insight)p.insight=p.insight.filter(a=>a.k!==k);
    delete p.map[k];delete p.fixed[k];
    if(el.value==='fixed')p.fixed[k]='';
    else if(el.value!=='')p.map[k]=+el.value;
    await updatePlan(id,{plan:p});
    if(el.value==='fixed')document.querySelector('[data-fixed="'+k+'"]')?.focus();
    return;
  }
}
async function syncFixed(){
  if(batch.step!==2||batch.result||batch.media.only)return;
  const id=batch.part,plan=structuredClone(batch.plans[id]);
  for(const el of document.querySelectorAll('[data-fixed]'))plan.fixed[el.dataset.fixed]=el.value.trim();
  if(JSON.stringify(plan.fixed)!==JSON.stringify(batch.plans[id].fixed))await updatePlan(id,{plan});
}
document.addEventListener('click',async e=>{
  const el=e.target.closest('[data-do]');
  if(!el||el.disabled)return;
  try{
    if(!busy)await syncFixed();
    await operate(el);
  }catch(e){error(e)}
});
document.addEventListener('change',e=>change(e).catch(error));
document.addEventListener('input',e=>{
  const el=e.target;
  if(el.id==='taskPrompt'){taskDraft=el.value;return}
  if(el.id==='photoSearch'){batch.photoSearch=el.value;albumIndex=-1;candidatePage=0;return drawAlbum()}
  if(el.id==='styleSearch')return filterCards(el.value);
  if(el.id==='search'){
    if(!discard()){el.value=batch.q;return}
    batch.q=el.value;batch.page=0;batch.active=null;drawRows();
  }
  if(el.id==='day'||el.id==='scope'){
    batch[el.id]=el.value.trim();
    $('batch').textContent=batch.scope+'　·　'+batch.day;
  }
  if(el.dataset.cell){
    dirty=true;
    if(['款号','SKU编码','商家编码','商品代号','业务日','店铺','开发号'].includes(el.dataset.cell))$('rowImages')?.classList.add('recheck');
  }
});
document.addEventListener('keydown',e=>{
  if(!e.isComposing&&!busy&&!document.querySelector('dialog[open]')&&$('taskPrompt')){
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){
      e.preventDefault();$('taskPrompt').focus();$('taskPrompt').select();return;
    }
    if(e.target.id==='taskPrompt'&&e.key==='Enter'){
      e.preventDefault();if(!e.repeat)askTask().catch(error);return;
    }
    if(e.target.id==='taskPrompt'&&e.key==='Escape'){
      queuedTask=null;taskDraft='';e.target.value='';dismissAnswer();return;
    }
  }
  if(e.key==='Enter'&&!e.isComposing&&e.target.id==='styleSearch'&&!busy){
    e.preventDefault();return filterCards(e.target.value,true);
  }
  if($('dialog').open&&$('compareViewer')&&['ArrowLeft','ArrowRight'].includes(e.key)){
    e.preventDefault();turnCompare(e.key==='ArrowRight'?1:-1);return;
  }
  if($('dialog').open&&$('caseViewer')&&['ArrowLeft','ArrowRight'].includes(e.key)){
    e.preventDefault();turnPlate(e.key==='ArrowRight'?1:-1);return;
  }
  if(e.key==='Escape'&&$('zoomPhoto')&&!$('zoomPhoto').hidden){
    e.preventDefault();$('zoomPhoto').hidden=true;return;
  }
  if(e.key==='Enter'&&e.target.tagName==='TR'&&e.target.dataset.do){e.preventDefault();e.target.click()}
});
async function readPastedTable(data){
  if(!data.trim()||!/\S.*(?:\r\n?|\n)[\s\S]*\S/.test(data)||!/[\t,]/.test(data)){
    if(!$('paste'))await operate({dataset:{do:'paste'}});
    const tip=$('pasteHint');
    if(tip)tip.textContent='请一起复制表头和至少一行明细。也可以关闭后直接选 Excel 文件。';
    $('paste')?.focus();return;
  }
  await load([new File([data],data.includes('\t')?'粘贴内容.tsv':'粘贴内容.csv')]);
}
document.addEventListener('paste',e=>{
  if(busy||document.querySelector('dialog[open]')||e.defaultPrevented)return;
  const data=e.clipboardData?.getData('text/plain');
  const intoTask=e.target.id==='taskPrompt';
  if(intoTask&&data&&/[\t\r\n]/.test(data)){
    e.preventDefault();
    if(batch.step===1&&!hasInput()&&/[\r\n]/.test(data)&&/[\t,]/.test(data))readPastedTable(data).catch(error);
    else toast('这里输入简短要求。新表请在导入页粘贴表头和明细。');
    return;
  }
  if(batch.step!==1||hasInput()||e.target.closest?.('input,textarea,select,[contenteditable]'))return;
  if(!data||!/[\t,\r\n]/.test(data))return;
  e.preventDefault();readPastedTable(data).catch(error);
});
document.addEventListener('dragover',e=>{e.preventDefault();if(batch.step===1&&!$('dialog').open)document.body.classList.add('drag')});
document.addEventListener('dragleave',e=>{if(!e.relatedTarget)document.body.classList.remove('drag')});
document.addEventListener('drop',async e=>{
  if(!e.dataTransfer||e.target.closest?.('textarea,input')&&!e.dataTransfer.files.length)return;
  e.preventDefault();document.body.classList.remove('drag');
  if(busy)return toast('工作台还在整理，完成后请重新拖入。');
  if(document.querySelector('dialog[open]'))return;
  if(batch.demo)return toast('请先退出示例，再导入自己的资料。');
  try{await acceptDrop(e.dataTransfer)}catch(err){error(err)}
});
$('dialog').addEventListener('close',()=>{if(!$('dialog').open){pendingIntake=null;releasePhotos();$('dialog').replaceChildren();releaseCompareZoom()}});
window.addEventListener('beforeunload',e=>{
  if(batch.demo||!dirty&&!outstandingWork().length)return;
  e.preventDefault();e.returnValue='';
});
window.addEventListener('pagehide',()=>{clearRowPictures();releasePhotos();plateURLs.forEach(url=>URL.revokeObjectURL(url));worker?.terminate();if(workerSrc)URL.revokeObjectURL(workerSrc)});
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()});
const initialized=init();
initialized.catch(error);
if(desktopStudio){
  // 只接受同一窗口传来的本次选择。即使用户在工作台内已有未保存的批次也不会替换或混入文件。
  window.acceptLocalBatch=async files=>{
    await initialized;
    if(busy||walking||hasInput()||library||batch.step!==1||document.querySelector('dialog[open]')){
      return 'retained';
    }
    const before=inspectFirst;
    inspectFirst=true;
    try{await receiveFiles(files)}
    catch(e){error(e)}
    finally{inspectFirst=before;if($('inspectFirst'))$('inspectFirst').checked=before}
  };
}
})();
