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
const fresh=()=>({step:1,tagEdits:new Map(),tagCursor:'',demo:false,info:[],plans:{},scope:'本地批次',day:today(),part:null,edits:{},rules:[],result:null,attach:{},links:{},saved:false,
  media:{count:0,placements:0,bytes:0},photoChoices:[],bareView:'',requirePhotos:true,photoSearch:'',photoFilter:'',undo:[],redo:[],tab:'hold',filter:'',q:'',page:0,active:null,zone:null,card:0});
let batch=fresh(),catalog={},zones={},meta,worker,workerSrc,busy=false,timer,waitTimer,draft=[],dirty=false;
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
  const dialog=$('dialog');
  dialog.classList.remove('wideModal','lookModal','resourceModal');
  if(dialog.classList.contains("photoDialog"))releasePhotos();
  dialog.innerHTML=`<div class="line head"><h2 id="dlgTitle">${esc(title)}</h2>${btn('close',icon('close',20),'quiet close','aria-label="关闭"')}</div><div class="pile">${html}</div>`;
  if(!dialog.open)dialog.showModal();
  dialog.scrollTop=0;
}
function close(){if($('dialog').open)$('dialog').close()}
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
// 大体积的只读权重从活动 DOM 移到 Blob，避免复制或序列化页面时重复展开数百 MB 文本。
const offlineWeights=new Map();
for(const node of document.querySelectorAll('script[id^="bin-"]')){
  offlineWeights.set(node.id.slice(4),new Blob([node.textContent],{type:'text/plain'}));
  node.remove();
}
function supply(filename){
  worker.postMessage({asset:filename,value:offlineWeights.get(filename)});
}
async function rpc(type,args={},text='正在整理'){
  if(busy)throw Error('上一步还在处理，请稍候。');
  const cancel=$('wait').querySelector('[data-do="cancel"]');
  cancel.hidden=['libSave','libDelete','libUndo','libOpen','libAdopt','libResolve'].includes(type);
  indexing=type==='vision'&&args.mode==='index';
  cancel.textContent=indexing?'先停在这里':'取消并清空';
  $('bar').hidden=true;busy=true;$('view').setAttribute('aria-busy','true');$('waiting').textContent=text;
  $('view').inert=true;waitTimer=setTimeout(()=>$('wait').hidden=false,250);
  try{
    return await new Promise((resolve,reject)=>{
      abortJob=()=>reject(Object.assign(new Error('已取消'),{cancelled:true}));
      worker.onmessage=({data})=>{
        if(data.weight)return supply(data.weight);
        if(data.tagPhoto||data.tagFeature)return;
        if(data.compare)return onCompare(data);
        if(data.thumb)return onThumb(data);
        if(data.progress){
          const {title,n,total}=data.progress,percent=total?Math.floor(n/total*100):0;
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
  if(worker)worker.terminate();
  if(!workerSrc){
    const data=Uint8Array.from(atob($('engine').textContent.trim()),s=>s.charCodeAt(0));
    workerSrc=URL.createObjectURL(new Blob([data],{type:'text/javascript'}));
  }
  worker=new Worker(workerSrc);
  meta=await rpc('ready');catalog=meta.catalog;zones=meta.zones;
  $('ver').textContent='v'+meta.version+'　·　取数标准 '+meta.standard;
  render();
}
async function clear(keep=false){
  close();releasePhotos();$('dialog').replaceChildren();$('folder').value='';$('photos').value='';$('files').value='';$('recipe').value='';$('progress').value='';
  batch=fresh();dirty=false;draft=[];clearAux();
  if(keep&&library){library=await rpc('nextBatch');batch.scope=library.scope;render()}
  else{library=null;await init()}
  window.scrollTo(0,0);
}
function render(){
  reconcileTags();
  clearRowPictures();
  $('steps').innerHTML=['导入资料','核对字段','处理例外','交付数据'].map((t,i)=>{
    const k=i+1,past=k<batch.step,active=batch.step===k;
    const label=`<i aria-hidden="true">${past?icon('check',14):k}</i>${t}`;
    const cls='step '+(active?'active':past?'past':'next');
    // 只允许回到已经做完的核对步骤。清空与前进各有一个明确的操作。
    return past&&k>1?btn('go',label,cls,`data-step="${k}"`):
      `<span class="${cls}" data-step="${k}" ${active?'aria-current="step"':''}>${label}</span>`;
  }).join('');
  $('clear').hidden=!hasInput();
  $('clear').textContent=batch.saved?'导入下一批':'清空批次';
  $('openShelf').hidden=!library&&hasInput();
  document.body.classList.toggle('entrance',batch.step===1);
  $('batch').textContent=hasInput()?(batch.demo?'模拟数据　/　':'')+batch.scope+'　·　'+batch.day:'';
  $('view').innerHTML=(batch.step>1&&library?libBar():'')+[null,home,mapping,review,deliver][batch.step]();
  if(batch.step===3&&!batch.media.only)drawRows();else mountComparison();
}
function go(step){
  if(step===1&&hasInput())return;
  if(step>2&&!batch.result||step===2&&!hasInput())return;
  batch.step=step;render();window.scrollTo(0,0);
}
function askReset(){
  modal('清空这批资料？',`<p>这会移除本机页面里的文件、临时修正与对照。已下载的资料包和原文件保留。</p><div class="btns end">${btn('close','保留当前批次')}${btn('yesClear','清空并重新开始','primary')}</div>`);
}
function home(){
  return `${library?libBar():''}
  <section class="intro importBand" id="dropzone">
    <div class="importCopy">
      <h1>导入报表与款图</h1>
      <p>拖入 Excel、CSV 或图片包，按款号整理。每款最多 ${meta.maxPerStyle} 张，不必填满。</p>
    </div>
    <div class="importActions">
      ${btn('paste','粘贴表格','big pasteKey')}
      ${btn('pick',icon('plus',19)+'选择文件','primary big chooseKey')}
    </div>
  </section>
  ${library?`<section class="libraryHome">
    <div class="panel pad pile"><h2>品牌款图</h2><p>正反平铺可分开或合成一张，上身照不限角度。设计细节默认一张，最多两张。</p>
    ${library.styles?`<div class="btns">${btn('folder',icon('folder')+'补图文件夹')}</div>`:'<small>新建库先导入含款号的表格。支持表内嵌图，也可直接选报表和图片包。</small>'}</div>
    ${libraryAside()}</section>`:lookbook()}
  <div class="prepNotes"><span>${icon('lock',14)}仅导入已授权且已去除个人信息的资料。同一批请使用同一品牌的款号。</span>
  <span>单个 XLSX 或图片 ZIP ≤ 8 GiB　/　每表 ≤ 12 万行</span></div>`;
}
function help(){
  modal('怎样整理一批资料',`<div><h3>1　取一小批已有报表</h3><p>按品牌和编号体系分批，先移除电话、收货信息、私人聊天和无关列。WPS 的 ET 请另存为 XLSX。用公式的报表请复制为值，编号列保留原始文本。</p></div>
  <div><h3>2　核对表头与范围</h3><p>有历史资料时先打开对应款式库。首次导入请确认模型建议、拆出的规格及店铺口径。同库下次遇到相同表头会复用已确认的列对应。</p></div>
  <div><h3>3　处理待核与未配</h3><p>待核行先回原表确认。缺配款的业务可以先保存，等商品表到齐后重配，也可根据标题、规格和参考图核实后人工确认。过稿可用已确认的语音转写。</p></div>
  <div><h3>4　分开交付并备份</h3><p>受限资料分别下载。长期积累时先预览入库变化，确认存入后另存加密备份和高清原图。仅临时清洗可直接交付，关闭即清空。</p></div>
  <div class="btns end">${btn('licenses','项目与第三方许可','link')}</div>`);
}
function validBatch(){
  if(batch.media.only)return !!library?.styles&&!!batch.media.count;
  const chosen=batch.info.filter(i=>selected(i.id).use);
  return chosen.length>0&&chosen.every(i=>!i.errors.length&&(!i.scope||i.scope===batch.scope));
}
function summaryName(id){
  return catalog[id]?catalog[id].title:'请选择资料类型';
}
function mapping(){
  if(batch.media.only)return libraryPhotos();
  const {info,result,part:id}=batch;
  const current=info.find(x=>x.id===id),plan=selected(id),s=catalog[plan.table];
  const chosen=info.filter(i=>selected(i.id).use);
  const issues=chosen.filter(i=>i.errors.length||i.scope&&i.scope!==batch.scope);
  const fixed=!!result,readOnly=fixed||!!current.locked,freeze=readOnly?'disabled':'';
  const check=btn(result?'backResults':'check',result?'回到结果 '+icon('arrow'):'开始清洗 '+icon('arrow'),'primary big');
  const groups={};
  for(const item of Object.values(catalog))(groups[item.dept]??=[]).push(item);
  const title=`<div class="title mapTitle"><div><h1>核对字段</h1><p>已选 ${chosen.length} 张表，共 ${fmt(chosen.reduce((n,x)=>n+x.rows,0))} 条。${issues.length?issues.length+' 张表还需确认。':'未选中的列不会进入标准表。'}</p></div>
  <div class="btns">${fixed?btn('unlock','修改映射'):btn('apply',icon('tune')+'读取列规则')+(!batch.demo?btn('pick',icon('plus')+'添加文件'):'')}${check}</div></div>`;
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
   <label class="stack">原表表头<select id="header" ${freeze}>${current.choices.map(c=>opt(c.i,c.n?'第 '+c.n+' 行'+(c.hint?'　'+c.hint:''):'连接器原始字段',plan.header)).join('')}</select></label></div>`;
  const cautions=[];
  const split=current.derived;
  const insight=(plan.insight||[]).filter(a=>plan.map[a.k]===a.j);
  if(plan.aiUnavailable)cautions.push('中文模型暂不可用。当前依据表头和内容特征，请逐列核实。');
  const suggest=plan.origin||split?`<section class="suggest pile">
    <div class="line"><h3>${esc(plan.origin||'识别到合并规格')}</h3>
    ${plan.confirm&&!readOnly?btn('confirmFields',icon('check')+'确认这张表','primary small'):badge(plan.origin==='库内规则'?'同品牌表头一致':plan.origin==='已自动拆分明确色码'?'自动识别':'已核对')}</div>
    ${insight.length?`<div class="group">${insight.map(a=>badge(current.labels[a.j]+' → '+a.k+(a.rank<78?' · 需留意':''),a.rank<78?'warn':'')).join('')}</div><p class="hint">根据列名、内容特征和必填字段提出。请核对下方示例，有偏差可直接换列。</p>`:''}
    ${split?`<p>从「${esc(current.labels[split.from])}」拆出颜色与尺码，共 ${fmt(split.parsed)} 行。另有 ${fmt(split.bad)} 行需核实。只在本批生成两列，原表不改动。</p>`:''}
    ${plan.origin==='库内规则'?'<p class="hint">沿用上次入库时的列对应。店铺等整表固定值须按本次资料另选。</p>':''}
  </section>`:'';
  if(current.merges)cautions.push('检测到合并单元格，未向下填充空白。');
  if(current.skipped?.length)cautions.push('未读取 '+current.skipped.join('、')+'。');
  if(plan.header>0)cautions.push('表头上方的内容不计入明细。');
  if(current.scope)cautions.push('上游批次 '+current.scope+'，按原序号核对。');
  if(current.scope&&current.scope!==batch.scope)cautions.push('品牌代号不一致。请取消选择这张表或另开一批。');
  if(s&&s.zone!=='common')cautions.push('仅在已经获得授权时使用这张表，结果单独交付。');
  if(current.format==='XLS')cautions.push('旧版 XLS 仅读单元格文字，含图请另存为 XLSX 或单独提供图片。');
  if(current.pictures&&!['B02','D05'].includes(s?.id))cautions.push('检测到 '+current.pictures+' 处图片。非主表图片不自动归档，业务行可在确认后使用主图查找相似款。');
  const splitRef=current.derived;
  const fromSpec=splitRef&&(plan.map.颜色===splitRef.at||plan.map.尺码===splitRef.at+1);
  if(current.tagColumns?.length)cautions.push('已识别款式标签列 '+current.tagColumns.map(x=>colName(x.i+1+current.offset)+' · '+x.field).join('、')+'，按款号汇总。');
  const ignored=current.labels.map((label,i)=>(current.tagColumns?.some(x=>x.i===i)||Object.values(plan.map).includes(i)||plan.photos?.[i]||plan.map.原因===-1&&current.pair?.includes(i)||splitRef&&i>=splitRef.at||fromSpec&&i===splitRef.from)?null:colName(i+1+current.offset)+' · '+(label||'已隔离或未命名')).filter(Boolean);
  const detail=!plan.use?notice('本表已跳过，勾选“本批使用”可恢复。'):`<div>${fields}${s?`<p class="hint">${esc(s.grain)}　·　${esc(s.check)}</p>`:''}</div>
  ${suggest}${cautions.length?notice(cautions.join(' '),true):''}
  ${current.errors.some(x=>!x.startsWith('请确认建议'))?notice(current.errors.filter(x=>!x.startsWith('请确认建议')).join('　/　'),true):''}
  ${s?`<div class="line"><div class="group">${badge(zones[s.zone],s.zone==='common'?'':'warn')}<span class="tiny">＊ 为必取列${s.either.length?'，款号和开发号至少选一项':''}</span></div>${readOnly?'':btn('guess','重新识别','link')}</div>
  <div class="tablewrap mapping"><table><thead><tr><th>标准字段</th><th>原表列名</th><th id="exampleHeader">首个非空示例</th></tr></thead><tbody>
  ${s.fields.map(k=>{
    const j=plan.map[k],f=plan.fixed[k],has=f!==undefined,req=s.req.includes(k),constant=s.basis&&k==='统计口径';
    const missing=(req&&j===undefined&&!constant&&!has)||plan.amb?.includes(k)&&j===undefined;
    const col=constant?`<span class="hint">${esc(s.basis)}</span>`:`<select aria-label="${esc(k)} 来源列" data-map="${esc(k)}" ${freeze}>
      ${opt('',req?'请选择列':'暂不使用',has?'fixed':j??'')}
      ${current.pair&&s.id==='D01'&&k==='原因'?opt(-1,'通过和未过分列 · 合并读取',j):''}
      ${s.defaults.includes(k)?opt('fixed','整表填同一个值',has?'fixed':j):''}
      ${current.labels.map((name,i)=>opt(i,(split&&i>=split.at?'拆分自 '+colName(split.from+current.offset+1):colName(i+current.offset+1))+'　'+(name||'已隔离或空列'),has?'fixed':j,!name||!!(split&&i>=split.at&&name!==k))).join('')}</select>
      ${has?`<input class="smallLine" data-fixed="${esc(k)}" value="${esc(f)}" maxlength="64" placeholder="${s.source?'如 Store01':'整表固定值'}" aria-label="${esc(k)} 固定值" ${freeze}>`:''}`;
    return `<tr class="${missing?'miss':''}"><td>${esc(k)}${req?'<span class="req">＊</span>':''}${s.either.includes(k)?'<small> 二选一</small>':''}</td><td>${col}</td><td${!constant&&!has&&j>=0?' data-example="'+j+'"':''}>${esc(constant?'按平台保留':j===-1?'按行核对两列':has?f||'待填写':current.examples[j]||'—')}</td></tr>`;
  }).join('')}</tbody></table></div>${photoMapping(current,plan,freeze)}${ignored.length?`<details><summary>忽略 ${ignored.length} 列 · 展开核对</summary><p>${esc(ignored.join('　 / 　'))}</p></details>`:''}`:''}`;
  return title+photoImport(fixed)+`<div class="split">${navigation}<section class="pile"><article class="panel pad pile">${header}${detail}</article>${warning}</section></div>`;
}
async function updatePlan(id,args){
  const x=await rpc('plan',{id,...args});
  batch.plans[id]=x.plan;batch.info=batch.info.map(i=>i.id===id?x.row:i);render();
}
async function load(files,demo=false){
  const add=!!hasInput()&&!demo;
  if(!demo&&!files.length)return;
  const data=await rpc('load',{files:demo?null:fileList(files),demo,add},'正在本机读取表格');
  const n=add?batch.info.length:0;
  if(!add)batch=fresh();
  Object.assign(batch,data,{demo,step:2});
  batch.part=data.info.slice(n).find(i=>i.errors.length)?.id||data.info[n]?.id||batch.part||data.info[0]?.id||'';
  const fixedScope=data.info.find(i=>i.scope);
  if(demo){batch.scope='DEMO-A';batch.day='2026-09-30';batch.requirePhotos=false}
  else if(library)batch.scope=library.scope;
  else if(fixedScope)batch.scope=fixedScope.scope;
  close();render();window.scrollTo(0,0);
}
function options(extra={}){return {scope:batch.scope,day:batch.day,edits:batch.edits,rules:batch.rules,attach:batch.attach,links:batch.links,photoChoices:batch.photoChoices,bareView:batch.bareView,requirePhotos:batch.requirePhotos,...extra}}
async function check(){
  if(!validBatch()){
    const first=batch.info.find(i=>selected(i.id).use&&(i.errors.length||i.scope&&i.scope!==batch.scope));
    if(first){batch.part=first.id;render();window.scrollTo(0,0)}
    return toast(first?'请先完成这张表的字段核对。':'请至少选一张工作表。');
  }
  batch.result=await rpc('check',{options:options()},'正在核对编号、口径和重复行');
  batch.tab=batch.result.stats.hold?'hold':batch.result.binding.unbound&&!batch.demo?'unbound':'all';batch.page=0;batch.filter='';batch.q='';batch.active=null;
  batch.zone=Object.keys(batch.result.zones).includes('common')?'common':Object.keys(batch.result.zones)[0];
  dirty=false;batch.card=0;go(3);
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
function progress(){
  const available=Object.entries(batch.result.zones).filter(([key,s])=>s.edited||key==='common'&&(batch.tagEdits.size||batch.rules.length||batch.result.photos?.stats.confirmed||Object.keys(batch.links).length||Object.keys(batch.attach).length));
  const buttons=available.map(([key,s])=>btn('saveProgress',icon('download')+'保存'+zones[key]+'进度 · '+s.edited+' 行','soft',`data-zone="${key}"`)).join('');
  modal('分次核对',`<p>进度文件含人工修正、款式打标、配款编号、已确认的对照和选图摘要，不含原图或整张源表。此文件未加密，请按分区妥善保管，勿对外发送。更改款式库后请重新核对配款。</p>
    ${buttons||notice('打标、逐行修正、配款、词语对照或人工选图后即可保存。')}
    <hr><div><h3>继续之前的核对</h3><p>按原顺序导入同一批文件和图片，使用同一批次代号、列对应和图片类型，开始清洗后在这里读取进度。按当前截止日重新检查。源表变化时，旧修正不会套用。</p></div>
    <div class="btns end">${btn('close','取消')}${btn('loadProgress','读取进度文件','primary')}</div>`);
}
async function saveProgress(zone){
  const data=await rpc('checkpoint',{options:options(),zone,tags:zone==='common'?tagFile():undefined});
  download(JSON.stringify(data)+'\n','Galaxy-'+batch.scope+'-'+zones[zone]+'-工作进度.json','application/json');
  close();toast('进度文件已生成，请将它与对应的原表分开妥善保管。');
}
async function loadProgress(file){
  if(file.size>20*1024*1024)throw Error('进度文件过大，请检查来源。');
  let data;
  try{data=JSON.parse((await file.text()).replace(/^\uFEFF/,''))}catch{throw Error('进度文件无法读取，请选择工作台生成的进度 JSON。')}
  const change=await rpc('restore',{options:options(),file:data,tags:data.zone==='common'?tagFile():undefined},'正在核对原表与进度');
  await commit(change);
  toast('已恢复'+zones[data.zone]+'进度，按当前截止日复核。可撤销。');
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
  const agg=new Map();
  for(const row of batch.result.rows){
    if(batch.tab==='hold'&&row.status==='hold'||batch.tab==='notes'&&row.status==='ok'){
      for(const msg of batch.tab==='notes'?row.notes:row.errors)agg.set(msg,(agg.get(msg)||0)+1);
    }
  }
  if(!agg.has(batch.issue))batch.issue='';
  if(agg.size<2){batch.issue='';return '';}
  return `<div class="filters" style="padding-top:0"><select id="issue" style="max-width:100%;width:100%" aria-label="按问题筛选">${opt('','按问题筛选 · '+agg.size+' 类',batch.issue)}${[...agg.entries()].sort((a,b)=>b[1]-a[1]).map(([msg,n])=>opt(msg,n+' 条 · '+msg,batch.issue)).join('')}</select></div>`;
}
function review(){
  if(batch.media.only)return libraryPhotos(true);
  const stats=batch.result.stats;
  return `<div class="title"><div><h1>处理例外</h1><p>${stats.hold?'待核行可以暂时保留，交付时只列出位置。':'已完成行数核对，交付前请抽查来源与提示。'}</p></div><div class="btns">
    ${btn('profile',icon('table')+'字段概况')}${batch.rules.length||batch.result.sources.some(x=>meta.lexicon[x.table])?btn('dict',icon('swap')+'批量对照'):''}${btn('delivery','查看交付 '+icon('arrow'),'primary big')}</div></div>
    ${tagEntry()}${bindingPanel()}${photoStrip()}
    <div class="stats">${['all','hold','ok','dupe','skip'].map(t=>btn('tab',`<b>${types[t]}</b><strong>${fmt(t==='all'?stats.read:stats[t])}</strong>`,'stat '+(t==='hold'&&stats.hold?'attn ':'')+(batch.tab===t?'on':''),`data-tab="${t}"`)).join('')}</div>
    <div class="strip">${stats.notes?btn('notes','含提示 '+stats.notes+' 条',batch.tab==='notes'?'soft small':'link'):''}${stats.edited?btn('changes','人工处理 '+stats.edited+' 条',batch.tab==='edited'?'soft small':'link'):''}
    <span class="spacer"></span>${btn('progress',icon('clock',15)+'核对进度','small')}${batch.undo.length?btn('undo',icon('undo',15)+'撤销','small'):''}${batch.redo.length?btn('redo',icon('redo',15)+'恢复','small'):''}</div>
    ${batch.demo&&stats.hold?`<div class="smallLine">${notice('练习提示　验货原单已确认实检 4 件，其中 3 件可复架。试着把可复架量改成 3，再保存修正。')}</div>`:''}
    <div class="work"><section class="panel">
      <div class="filters"><select id="which" ${batch.result.sources.length===1?'hidden':''} aria-label="筛选资料表">${opt('','全部资料表',batch.filter)}${batch.result.sources.map(src=>opt(src.part,src.part+' · '+summaryName(src.table),batch.filter)).join('')}</select>
      <input type="search" id="search" value="${esc(batch.q)}" aria-label="查找记录" placeholder="搜款号、SKU 或问题"></div>
      ${issuePick()}<div class="records" id="records"></div><div id="pager" class="line pager"></div></section>
      <aside class="panel pad pile selectedRow" id="detail"></aside></div>`;
}
function filtered(){
  const q=batch.q.trim().toLowerCase();
  return batch.result.rows.filter(r=>(!batch.filter||r.part===batch.filter)&&
    (batch.tab==='all'||batch.tab==='unbound'&&r.unbound||batch.tab==='bound'&&r.link||batch.tab==='chosen'&&r.chosen||batch.tab==='edited'&&r.action||batch.tab==='notes'&&r.status==='ok'&&r.notes.length||r.status===batch.tab)&&
    (!batch.issue||r.errors.includes(batch.issue)||r.notes.includes(batch.issue))&&
    (!q||[r.id,r.table,r.link?.款号,...Object.values(r.values),...r.errors,...r.notes].join(' ').toLowerCase().includes(q)));
}
function drawRows(){
  clearRowPictures();
  const found=filtered(),total=found.length, pages=Math.max(1,Math.ceil(total/pageSize));
  batch.page=Math.max(0,Math.min(batch.page,pages-1));
  const start=batch.page*pageSize;
  const page=found.slice(start,start+pageSize);
  const withPhotos=comparisonAvailable()&&page.some(canCompare);
  const current=page.find(r=>r.id===batch.active)||page[0];
  batch.active=current?.id||null;
  $('records').innerHTML=page.length?`<table class="${withPhotos?'withPhotos':''}"><thead><tr>${withPhotos?'<th class="coverCell">款图</th>':''}<th>资料 / 位置</th><th>原始编号</th><th>核对事项</th><th>状态</th></tr></thead><tbody>${page.map(r=>{
    const key=catalog[r.table].keys;
    const identifiers=r.redacted||r.upstream?[]:[r.values.款号||r.values.开发号,r.values.SKU编码,...key.map(k=>r.values[k])].filter(Boolean);
    const cue=r.errors.join(' · ')||r.notes.join(' · ')||r.action||r.steps.join(' · ')||(r.duplicateOf?'保留 '+r.duplicateOf:'已通过规则');
    return `<tr data-do="select" data-row="${r.id}" tabindex="0" class="${r===current?'active':''}" aria-selected="${r===current}">
      ${withPhotos?`<td class="coverCell"><span data-cover="${r.id}">—</span></td>`:''}
      <td><strong>${esc(summaryName(r.table))}</strong><small class="mono">${r.id}</small></td>
      <td>${esc([...new Set(identifiers)].slice(0,2).join(' / ').slice(0,60)||'—')}</td><td>${esc(cue.slice(0,55))}</td>
      <td>${r.unbound?badge(r.blocked?'归属冲突':'未配款','warn'):badge(types[r.status],r.status==='ok'?'':r.status==='hold'?'warn':'gray')}</td></tr>`;
  }).join('')}</tbody></table>`:empty(batch.tab==='hold'&&!batch.result.stats.hold?'没有待核行':'没有匹配的记录','切换分类或调整筛选条件。');
  $('pager').hidden=pages<=1;
  $('pager').innerHTML=pages<=1?'':`<span>${types[batch.tab]} ${fmt(total)} 条</span><div class="group">${btn('prev','上一页','small',batch.page?'':'disabled')}<span>${batch.page+1} / ${pages}</span>${btn('next','下一页','small',batch.page<pages-1?'':'disabled')}</div>`;
  $('detail').innerHTML=current?detail(current):`<h3>本批核对结果</h3>${notice('已计入 '+batch.result.stats.read+' 条，所有行都有去向。')}<p class="hint">交付时只把可用行写入标准表。重复、待核及人工排除行留在逐行核对中。</p>`;
  dirty=false;
  if(withPhotos)requestCompare({mode:'rows',active:batch.active,rows:page.map(r=>r.id)});
}
function detail(r){
  const s=catalog[r.table],file=batch.info.find(i=>i.id===r.part),viewOnly=r.frozen||r.skip;
  const action=batch.edits[r.id];
  const issues=[...r.errors,...r.notes,...(r.duplicateOf?['已与 '+r.duplicateOf+' 折叠，只保留一次。']:[])];
  const siblings=r.group?batch.result.rows.filter(x=>x.group===r.group&&x.id!==r.id):[];
  return `<div class="line"><h3>${esc(s.title)}</h3>${badge(zones[r.zone],r.zone==='common'?'':'warn')}</div>
    <div><strong class="mono">${r.id}</strong><p class="hint">${esc(file.label)}${file.sheetLabel?'　·　'+esc(file.sheetLabel):''}　·　${file.locked?'序号 ':'第 '}${r.line}${file.locked?'':' 行'}</p></div>
    ${issues.length?notice(issues.join('　/　'),!!r.errors.length):''}
    ${rowPlates(r)}
    ${siblings.length?`<div class="group"><span class="tiny">同组查看</span>${siblings.slice(0,5).map(x=>btn('jump',x.id,'small',`data-row="${x.id}"`)).join('')}</div>`:''}
    ${viewOnly&&!r.skip?`<p class="hint">请在原文件或取数配置中核实后重新导入。此行已隔离，无法在这里放行。</p>`:
    `<div class="editForm">${s.fields.map(k=>{
      const long=/答复|摘要|原因$|范围|任务|停用条件/.test(k);
      const v=r.values[k]??'';
      const lock=viewOnly||s.basis&&k==='统计口径';
      const attr=`data-cell="${esc(k)}" maxlength="1200" ${lock?'disabled':''}`;
      return `<label class="stack ${long?'full':''}"><span>${esc(k)}${s.req.includes(k)?'<i class="req">＊</i>':''}</span>
      ${long?`<textarea rows="2" ${attr}>${esc(v)}</textarea>`:`<input ${attr} value="${esc(v)}" placeholder="未提供">`}</label>`;
    }).join('')}</div>`}
    ${r.link?notice('配款 '+r.link.款号+' · '+r.link.依据+(r.link.对照?' · '+r.link.对照:'')):''}
    ${bindControl(r)}
    ${r.originalResult&&r.originalResult!==r.values.结果?notice('原评审词　'+r.originalResult):''}
    ${r.delta?.length?`<details><summary>查看本行修正</summary>${r.delta.map(d=>`<p>${esc(d.字段)}　${esc(d.原值??'原值未提供')} → ${esc(d.新值??'留空')}</p>`).join('')}</details>`:''}
    ${r.steps.length?`<p class="hint">${esc(r.steps.join(' · '))}</p>`:''}
    ${r.action?`<div class="line">${badge(r.action,'gray')}${btn('revert','撤回本行处理','link')}</div>`:''}
    ${!viewOnly?`<label class="stack">处理依据<select id="reason">${meta.reasons.map(t=>opt(t,t,action?.reason||meta.reasons[0])).join('')}</select></label>
    <div class="line">${btn('skip','排除这行','danger small')}${btn('edit','保存修正','primary')}</div><small>只修改本批副本，原表仍在原处。未说明的原因可以留空。</small>`:''}`;
}
function snapshot(){return {tagEdits:batch.tagEdits,tagCursor:batch.tagCursor,edits:batch.edits,rules:batch.rules,photoChoices:batch.photoChoices,attach:batch.attach,links:batch.links}}
async function commit(change,kind='action'){
  const before=snapshot();
  const {tagEdits,tagCursor,...other}=change;
  const r=await rpc('check',{options:options(other)},'正在重新核对整批');
  if(kind==='action'){batch.undo.push(before);batch.redo=[];if(batch.undo.length>60)batch.undo.shift()}
  if(kind==='undo'){batch.undo.pop();batch.redo.push(before)}
  if(kind==='redo'){batch.redo.pop();batch.undo.push(before)}
  Object.assign(batch,change,{result:r,card:0,saved:false});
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
function reviewDigest(){
  const r=batch.result.review;
  if(batch.zone!=='common'||!r.total)return '';
  return `<section class="panel pad pile"><div class="line"><h2>评审回顾</h2>${badge(fmt(r.total)+' 次评审')}</div>
    <p class="hint">${fmt(r.total-r.missing)} 次有原因，${fmt(r.missing)} 次未说明。${fmt(r.development)} 次只有开发号，仍计入回顾。按评审事件计数，同款多次过稿会分开保留。</p>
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
  const view=card?`<section class="panel pad pile"><div class="line"><h2>款式证据</h2><span class="tiny">${fmt(r.cards.length)} 款，按款查看</span></div>
    ${library&&card.来自款式库?btn('libItem','款号来自库内 · 看历史','link','data-style="'+esc(card.款号)+'"'):''}
    ${r.cards.length>1?cardSelector(r.cards):''}${comparisonAvailable()?'<div id="cardImages" class="compareBlock"></div>':''}${card.图片?`<div class="line"><span class="hint">${card.图片状态} · ${card.图片.length} 张</span>${btn('gallery','查看这款图片','small soft','data-i="'+batch.card+'"')}</div>`:''}
    <div class="story"><div class="line"><h3>${esc(card.款号)}</h3>${badge(card.评审.length+' 次评审')}</div>
    <div class="group smallLine">${badge(card.款式角色||"角色待补",card.款式角色?"":"warn")}${card.款式特征.map(k=>badge(k,"gray")).join("")}</div>
    <div class="group smallLine">${card.色码.slice(0,16).map(x=>badge(x.颜色+' / '+x.尺码,'gray')).join('')}${card.色码.length>16?'<span>…</span>':''}</div>
    ${card.评审.length?card.评审.slice(0,25).map(x=>`<div class="event"><div class="line">${badge(x.结果,x.结果==='通过'?'':'warn')}<span class="tiny">${esc(x.版次)} · ${esc(x.时间)}</span></div><p>${esc(x.原因||'原因未说明')}</p>${btn('jump',x.证据+'　查看来源','link',`data-row="${x.证据}"`)}</div>`).join(''):'<p class="hint">本批没有匹配到已确认的评审记录。</p>'}</div>
    <div class="pile">${Object.entries(card.关联).map(([id,refs])=>`<details><summary>${esc(summaryName(id))} · ${refs.length} 条来源</summary><div class="group">${refs.slice(0,15).map(x=>btn('jump',x,'small',`data-row="${x}"`)).join('')}${refs.length>15?'<small>此处仅列前 15 条，资料包保留全部</small>':''}</div></details>`).join('')}</div>
    <p class="hint">每次评审只记一次。只有开发号或还未配上款的评审保留在单独文件中。零星评审不足以代表品牌长期倾向。</p></section>`:'';
  return `<div class="title"><div><h1>交付数据</h1><p>下载前核实用途与权限。标准表只收录可用行，原始文件保持不变。</p></div><div class="btns">${btn('save',icon('tune')+'保存列规则')}</div></div>
  ${Object.keys(r.zones).length>1?`<div class="scope-buttons">${Object.entries(r.zones).map(([z,c])=>btn('zone',esc(zones[z])+'　'+fmt(c.ok),'small '+(zone===z?'on':''),`data-zone="${z}"`)).join('')}</div>`:''}
  <div class="deliver"><div class="pile">
  <section class="panel delivery pile"><div class="line"><h2>${zones[zone]}</h2><span>${esc(batch.scope)}　·　${batch.day}</span></div>
  <div><span class="headcount">${fmt(stats.ok)}</span>　条可用记录<p>读取 ${fmt(stats.read)} 条　·　待核 ${fmt(stats.hold)}　·　折叠 ${fmt(stats.dupe)}　·　排除 ${fmt(stats.skip)}</p></div>
  <div class="btns">${btn('download',icon('download')+(stats.ok?'下载资料包':'下载核对清单'),'primary big')}${btn('excel',icon('table')+'仅下载 Excel')}</div>
  <p>${!common?'本区独立交付，请保存在受限目录。':'ZIP 内含 Excel、标准表、来源和核对记录。'}</p></section>
  ${common?tagEntry()+bindingPanel(true)+storePanel()+photoDelivery():''}
  ${stats.hold?notice('有 '+stats.hold+' 条仍待核实。资料包仅包含这些行的位置与问题，不会把它们当成可用数据。',true):''}
  <section class="panel pad pile"><h2>逐表对账</h2><div class="tablewrap"><table><thead><tr><th>资料</th><th>读取</th><th>可用</th><th>待核</th><th>折叠 / 排除</th></tr></thead><tbody>${lines}</tbody></table></div>
  <p class="hint">${stats.notes} 条可用记录附有提示。核对文件可按原始行号、取数序号或证据编号定位。</p></section></div>
  <div class="pile">${view}${reviewDigest()}<section class="panel pad"><h2>资料包怎么用</h2><ul class="legend">
  ${item('table','给业务同事','用 Excel 查看可用数据与逐行核对。用文本方式导入 CSV，保留编号的前导零。')}
  ${item('layers','给内部数据工具','用标准记录 JSONL、字段结构和来源定位复核。缺失值保留为空，切勿直接发送给外部模型。')}
  ${item('clock','下一次整理','另存列规则，只包含批次代号、表头指纹、列位置和人工词语对照。新一批先导入报表再读取规则。')}</ul></section>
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
    abortJob?.();await Promise.resolve();return clear();
  }
  if(busy)return;
  if(op==='sampleNext'||op==='samplePrev')return sampleStep(op==='sampleNext'?1:-1);
  if(op==='compareOpen'||op==='rowPlate'&&dirty)return openCompare(el.dataset.ref);
  if(op==='compareTurn')return turnCompare(+i);
  if(dirty&&!['plateZoom','edit','skip','help','close','revert','resources','resourcesPage','template','sample','caseBook','photoDemo','licenses'].includes(op)&&!discard())return;
  if(photoOps.has(op))return photoOperate(op,el);
  if(op.startsWith('lib'))return libOperate(op,el);
  if(op.startsWith('match')||op.startsWith('vision'))return matchOperate(op,el);
  switch(op){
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
    case 'paste':return modal('粘贴一张报表',`<p>从 WPS、飞书或钉钉复制表头和明细。请先删除个人资料与未经授权的列。</p><label class="stack">表格内容<textarea rows="9" id="paste" spellcheck="false" placeholder="从表头开始粘贴，保持列间制表符"></textarea></label><div class="btns end">${btn('close','取消')}${btn('readPaste','核对字段','primary')}</div>`);
    case 'readPaste':{
      const data=$('paste').value;
      if(!data.trim())return;
      const file=new File([data],data.includes('\t')?'粘贴内容.tsv':'粘贴内容.csv');
      return load([file]);
    }
    case 'source':batch.part=part;render();return;
    case 'guess':return updatePlan(batch.part,{detect:true});
    case 'confirmFields':{
      const p=structuredClone(selected(batch.part));delete p.confirm;await updatePlan(batch.part,{plan:p});
      const next=batch.info.find(i=>selected(i.id).use&&i.errors.length);
      if(next&&next.id!==batch.part){batch.part=next.id;render()}
      return toast('已确认本表。'+(next?'请继续核对提示。':'可以开始清洗。'));
    }
    case 'apply':return $('recipe').click();
    case 'save':return saveRecipe();
    case 'check':return check();
    case 'styleTags':return startTags();
    case 'unlock':
      if(batch.tagEdits.size||batch.undo.length||batch.redo.length||Object.keys(batch.edits).length){
        return modal('重新核对字段？','<p>调整列对应后，逐行修正、配款和本批打标将清空。已确认的词语对照保留。</p><div class="btns end">'+btn('close','取消')+btn('unlockYes','继续调整','primary')+'</div>');
      }
    case 'unlockYes':close();batch.tagEdits=new Map();batch.tagCursor='';batch.photoChoices=[];batch.attach={};batch.links={};batch.saved=false;batch.result=null;batch.undo=[];batch.redo=[];batch.edits={};render();return;
    case 'backResults':return go(3);
    case 'delivery':return go(4);
    case 'zone':batch.zone=zone;render();return;
    case 'download':case 'excel':{
      const x=op==='excel',data=await rpc(x?'excel':'bundle',{zone:batch.zone,tags:batch.zone==='common'?tagFile():undefined},'正在生成交付文件');
      download(data,'Galaxy-'+batch.scope+'-'+batch.day+'-'+zones[batch.zone]+(batch.result.zones[batch.zone].hold?'-含待核':'')+(x?'.xlsx':'.zip'));
      return toast('文件已生成，请保存在授权目录。');
    }
    case 'tab':case 'notes':case 'changes':
      batch.tab=tab||(op==='changes'?'edited':op==='notes'?'notes':'all');
      batch.filter='';batch.q='';batch.active=null;batch.page=0;render();return;
    case 'prev':case 'next':batch.page+=op==='next'?1:-1;batch.active=null;drawRows();return;
    case 'select':batch.active=row;drawRows();if(innerWidth<=860)$('detail').scrollIntoView({block:'start'});return;
    case 'jump':batch.tab='all';batch.filter='';batch.q='';batch.active=row;batch.page=Math.floor(batch.result.rows.findIndex(r=>r.id===row)/pageSize);go(3);$('detail').scrollIntoView({block:'nearest'});return;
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
  if(el.id==='queryImg'||el.id==='remLink'||el.id==='selectCue')return matchChange(el);
  if(el.dataset.choice||el.id==='libIndex')return libChange(el);
  if(el.id==='photos'||el.id==='folder')return addPictures(el);
  if(el.id==='bareView'){
    if(!batch.result){batch.bareView=el.value;return}
    const view=el.value;close();
    const result=await rpc('check',{options:options({bareView:view})},'正在按已选类型重新配图');
    batch.result=result;batch.bareView=view;batch.saved=false;render();return;
  }
  if(el.id==='requirePhotos'){batch.requirePhotos=el.checked;return}
  if(el.id==='photoFilter'){batch.photoFilter=el.value;return showAlbum()}
  if(el.id==='files'){const files=[...el.files];el.value='';return load(files)}
  if(el.id==='progress'){const file=el.files[0];el.value='';if(file)return loadProgress(file);return}
  if(el.id==='recipe'){const file=el.files[0];el.value='';if(file)return applyRecipe(file);return}
  if(el.id==='prof'){profile(el.value);return}
  if(el.id==='issue'){
    if(!discard()){el.value=batch.issue||'';return}
    batch.issue=el.value;batch.page=0;batch.active=null;drawRows();return
  }
  if(el.id==='card'){batch.card=+el.value;render();return}
  if(el.id==='dictKey'){dictValues();return}
  if(el.id==='which'){
    if(!discard()){el.value=batch.filter;return}
    batch.filter=el.value;batch.page=0;batch.active=null;drawRows();return;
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
  if(el.dataset.angle!==undefined){
    p.photos??={};
    if(el.value)p.photos[el.dataset.angle]=el.value;else delete p.photos[el.dataset.angle];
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
  if(el.id==='photoSearch'){batch.photoSearch=el.value;return drawAlbum()}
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
document.addEventListener('dragover',e=>{e.preventDefault();if(batch.step===1)document.body.classList.add('drag')});
document.addEventListener('dragleave',e=>{if(!e.relatedTarget)document.body.classList.remove('drag')});
document.addEventListener('drop',async e=>{
  if(e.target.closest('textarea,input')&&!e.dataTransfer.files.length)return;
  e.preventDefault();document.body.classList.remove('drag');
  if(batch.step!==1||busy||$('dialog').open)return;
  try{await load(await dropFiles(e.dataTransfer))}catch(err){error(err)}
});
$('dialog').addEventListener('close',()=>{if(!$('dialog').open){releasePhotos();$('dialog').replaceChildren();releaseCompareZoom()}});
window.addEventListener('pagehide',()=>{clearRowPictures();releasePhotos();plateURLs.forEach(url=>URL.revokeObjectURL(url));worker?.terminate();if(workerSrc)URL.revokeObjectURL(workerSrc)});
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()});
init().catch(error);
})();
