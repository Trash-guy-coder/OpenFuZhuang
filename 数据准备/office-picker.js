'use strict';
// 由当前工作台挂载。只接收本次选表的操作函数，不打开其他网页。
window.mountOfficePicker=function(root,{request,message,onRead,onWorkbook,onScope,hasLocation,ledger,onManual}){
const el=id=>root.getElementById(id);
const node=(tag,text='',cls='')=>{const n=document.createElement(tag);n.textContent=text;n.className=cls;return n};
const notice=el('scopeNotice').textContent,approve=el('approve').textContent;
const formats={sheet:'钉钉表格',aitable:'AI 表格',document:'文字文档',folder:'文件夹',xlsx:'Excel · XLSX',xls:'Excel · XLS',csv:'CSV 表格',tsv:'TSV 表格'};
let scopeTitle='',scopeDetail='',fileType='';
let stopped=false,loading=false,timer,progressTimer,preview='',single=false,selectedSheet='',generation=0,source='',watching=false,checking=false;
let cloudSheets,refreshOnReturn=false;
function refreshFeishu(){
  if(!refreshOnReturn||stopped||loading||el('library').hidden)return;
  refreshOnReturn=false;send('list',{mode:'recent'});
}
function filterLoaded(){
  const word=el('findFile').value.trim().toLowerCase();
  let found=0;
  for(const row of el('files').children){
    row.hidden=!!word&&!row.querySelector('strong').textContent.toLowerCase().includes(word);
    if(!row.hidden)found++;
  }
  el('noFile').hidden=!word||!!found;
}
function ledgerScope(r){
  cloudSheets=new Set(r.tables.filter(t=>!t.problem).map(t=>t.n));
  const download=el('download'),label=el('assetChoice'),approve=el('approve');
  el('designConsent').hidden=el('scopeNotice').hidden=true;
  el('ledgerNotice').hidden=false;
  download.checked=r.download;
  label.replaceChildren(download,document.createTextNode('同步显示候选款图，合并时仅在本机保存采纳的款图'));
  function paint(){
    const n=cloudSheets.size;
    label.hidden=!r.tables.some(t=>cloudSheets.has(t.n)&&t.photos.length);
    approve.disabled=!n;
    approve.textContent=n?'读取 '+n+' 张子表并自动匹配':'请选择可用的台账子表';
    message(r.title,'共 '+r.tables.length+' 张子表，已选中 '+n+' 张可核对编号的子表。尚未读取记录。');
    el('ledgerNotice').textContent=(r.noMedia?'当前飞书账号未授予素材读取权限，可先匹配编号。':'')+
      (n?'请确认所选子表与原批次同品牌，且你有权读取所列字段的全部行。只在本机匹配，不修改飞书。':
       '请选择含正式款号或独立开发号的同品牌表格。');
  }
  el('sheets').replaceChildren(...r.tables.map(t=>{
    const row=node('div','','ledgerRow'),label=node('label'),cb=node('input');
    cb.type='checkbox';cb.checked=!t.problem;cb.disabled=!!t.problem;cb.value=String(t.n);
    cb.onchange=()=>{if(cb.checked)cloudSheets.add(t.n);else cloudSheets.delete(t.n);paint()};
    label.append(cb,node('strong',t.n+' · '+t.title));
    const small=node('small',t.problem?'跳过 · '+t.problem:t.fields.join('、')+(t.photos.length?'　图列 · '+t.photos.join('、'):''));
    row.append(label,small);return row;
  }));
  paint();
}
const apps={feishu:'飞书',dingtalk:'钉钉',wecom:'企业微信'};
const types={feishu:'多维表格',dingtalk:'AI 表格',wecom:'智能表格'};
function show(section){
  el('dingTools').hidden=source!=='dingtalk'||section!=='library';
  if(section)onScope(section==='scope');
  for(const name of ['library','scope','retry'])el(name).hidden=name!==section;
}
function fileButton(f){
  const b=node('button','',f.fresh?'fresh':''),copy=node('span');
  if(f.format)b.dataset.format=f.format;
  b.disabled=!!f.disabled;
  const label=f.disabled?(f.format==='document'?' · 任务中仅可选表格':' · 请使用免安装版'):'';
  copy.append(node('strong',f.title),node('small',(f.fresh?'新近打开 · ':'')+(f.wiki?'知识库 · ':'')+(formats[f.format]||types[source])+label+(f.date?' · '+f.date+' 更新':'')));
  b.append(node('span',f.fresh?'新':({document:'文',folder:'夹',aitable:'AI'})[f.format]||'表','icon'),copy,node('span','→','arrow'));
  b.onclick=()=>send('choose',{id:f.id});
  return b;
}
function paint(r){
  source=r.source;
  const app=apps[source],type=types[source];
  watching=false;
  if(r.state==='list'){
    if(!r.loaded){timer=setTimeout(()=>send('list',{mode:r.tabs[0].mode}),0);return}
    show('library');
    const recent=r.mode==='recent',wecom=source==='wecom';
    fileType='';single=false;selectedSheet='';
    const docs=r.mode==='documents';
    if(docs){
      const count='当前已列出 '+r.files.length+' 项。'+(r.more?'还有下一页。':'');
      message(r.folder?'我的文档 / '+r.folder:'钉钉 · 我的文档',count+
        (r.files.length?'点选文件后核对读取范围。':r.more?'本页没有可选文件，请点「加载更多」。':'当前目录没有可选文件。'));
    }else if(ledger){
      message('从飞书选择款号台账',r.files.length?'选择同品牌的多维表格，先核对可用的子表和列。':'暂时没有可选表格。请切换范围，或在飞书打开台账后刷新。');
      el('cloudTools').hidden=false;el('openFeishu').hidden=!ledger.open;
    }else message('选择'+app+(source==='dingtalk'?' ':'')+type,r.files.length?'点一份文件，核对里面的所有子表。':r.more?'本页没有可选表格，请点「加载更多」。':'暂时没有匹配的表格。可切换范围，或先在'+app+'里打开目标表格。');
    el('modes').replaceChildren(...r.tabs.map(tab=>{
      const b=node('button',tab.title);b.dataset.mode=tab.mode;
      if(source==='dingtalk'&&tab.mode!=='documents')b.title='按名称搜索 AI 表格';
      b.setAttribute('aria-pressed',String(tab.mode===r.mode));
      b.onclick=()=>send('list',{mode:tab.mode});return b;
    }));
    if(r.folder){
      const up=node('button','← 上一级');up.id='up';up.onclick=()=>send('up');
      el('modes').prepend(up);
    }
    el('foot').textContent=source==='dingtalk'?(docs?'仅显示当前目录中可识别的表格、文档和文件夹。点文件夹进入下一层。':'按名称查找 AI 表格，点「我的文档」返回个人目录。'):'这里只显示当前账号可见的'+type+'。'+
      (source==='feishu'?'找不到时，请在飞书打开原表，再点「最近打开」。':'可点部门常用词按表名查找，或先在'+app+'里打开目标表格，再点「最近打开」。');
    el('sync').hidden=!wecom||!recent;
    watching=!!r.watching;
    el('syncInfo').textContent=r.files[0]?.fresh?'已将企微刚打开的智能表格放在首位，点击表名核对。':watching?'可直接点表名，或去企微打开表格。一分钟内自动更新最近一项。':'可直接点表名，或在企微打开表格后刷新。';
    if(watching)timer=setTimeout(refreshRecent,7200);
    el('files').replaceChildren(...r.files.map(fileButton));el('more').hidden=!r.more;
    if(r.mode!=='search')el('dingWord').value='';
    if(source==='dingtalk'&&!docs&&!r.files.length&&!r.more)
      message('没有匹配的 AI 表格','换几个表名关键词试试，或点「我的文档」选择普通表格。');
    if(ledger)filterLoaded();
    if(r.skipped){el('warn').hidden=false;el('warn').textContent='有 '+r.skipped+' 项'+(docs?'格式暂不支持或无法核对':'无法验证为可选择的'+type)+'，已略过。'}
  }else if(r.state==='file'){
    show('scope');preview=r.id;fileType=r.format;window.scrollTo(0,0);
    const doc=fileType==='document';
    single=!!r.sheets;selectedSheet='';
    scopeTitle=r.title;scopeDetail=single?'请选择一张工作表。当前只获取了工作表名称，尚未读取单元格。':formats[fileType]+' · 仅处理选中的这一份文件。';
    const m=r.missing;
    el('missingRows').hidden=!m;
    if(m){
      scopeDetail='已读取 '+m.sheets+' 张工作表，共 '+m.rows+' 行有内容，'+m.cells+' 个非空单元格。未保存或更新进度。';
      el('missingTitle').textContent='读取成功，暂无可整理的明细';
      el('missingHelp').textContent=(m.design?'请在钉钉第一行填写「款号」或「开发号」等列名，从第二行开始填写款式记录。':
        '请在钉钉第一行填写列名，从第二行开始填写记录。')+'保存后点「重新读取」。如果原表已有多行，请核对所选文件和工作表。';
    }
    message(scopeTitle,scopeDetail);
    el('sheets').replaceChildren();el('files').replaceChildren();
    el('designConsent').hidden=el('assetChoice').hidden=el('pictureChoice').hidden=el('ledgerNotice').hidden=true;
    el('download').checked=el('designPhotos').checked=false;
    el('scopeNotice').textContent=doc?'确认后，正文将保存到本机。不会跟随文内链接或下载图片。':
      '确认后，将整份表格临时下载到本机，可能包含隐藏的工作表、行列和图片。请确认有权读取全部内容。预览后再选择要整理的工作表。';
    el('dingSingle').hidden=!r.single;
    el('dingSingle').textContent=single?'改读整份表格':'按工作表读取';
    el('approve').disabled=single;
    el('approve').textContent=doc?'确认读取并保存正文':single?'确认读取这张工作表':'确认读取表格';
    if(m)el('approve').textContent='重新读取';
    if(single){
      el('scopeNotice').textContent='只读取所选工作表的单元格显示值，可能包括隐藏行列。不含图片、公式本身和合并格式。超出钉钉单次读取上限时会停止。';
      el('sheets').replaceChildren(...r.sheets.map((s,index)=>{
        const row=node('div','','ledgerRow'),label=node('label'),radio=node('input');
        radio.type='radio';radio.name='dingSheet';radio.value=s.id;
        if(m?.selected===s.id){radio.checked=true;selectedSheet=s.id;el('approve').disabled=false}
        radio.onchange=()=>{
          if(!radio.checked)return;
          selectedSheet=s.id;el('approve').disabled=false;
          if(m){
            const same=s.id===m.selected;
            el('missingRows').hidden=!same;
            el('approve').textContent=same?'重新读取':'确认读取这张工作表';
            message(scopeTitle,same?scopeDetail:'已更换工作表，确认后读取所选工作表。');
          }
        };
        label.append(radio,node('strong',(index+1)+' · '+s.title));
        row.append(label);return row;
      }));
    }
  }else if(r.state==='confirm'){
    el('missingRows').hidden=true;
    fileType='';single=false;selectedSheet='';el('dingSingle').hidden=true;el('approve').disabled=false;el('scopeNotice').textContent=notice;el('approve').textContent=approve;
    show('scope');preview=r.id;window.scrollTo(0,0);
    const count=r.tables.filter(t=>t.fields.length).length;
    scopeTitle=r.title;
    scopeDetail='共 '+r.tables.length+' 张子表，将读取 '+count+' 张。展开可核对字段。'+(r.ignored?'已略过 '+r.ignored+' 个仪表盘。':'');
    if(r.ledger&&ledger){
      el('files').replaceChildren();ledgerScope(r);return;
    }
    message(scopeTitle,scopeDetail);
    el('sheets').replaceChildren(...r.tables.map((t,i)=>{
      const d=node('details'),head=node('summary',(i+1)+' · '+t.title);
      head.append(node('small',(t.fields.length?t.fields.length+' 列':'无可读取字段，仅留目录')+(t.excluded?' · 已排除 '+t.excluded+' 列敏感或暂不支持的字段':'')));
      d.append(head,node('p',t.fields.join('、')));return d;
    }));
    el('designConsent').hidden=!r.design;
    el('assetChoice').hidden=!r.download;el('download').checked=false;
    el('pictureChoice').hidden=!r.designPictures;el('designPhotos').checked=!!r.designPictures;
    el('download').onchange=()=>{el('pictureChoice').hidden=!r.designPictures||el('download').checked};
    el('files').replaceChildren();
  }else if(r.state==='reading'||r.state==='cleaning'||r.state==='done'){
    onRead();
  }else if(r.state==='error'){
    show('');message('本批未完成',r.hint+' 请返回部门重新选择。');
  }else{
    show('');
    const p=r.progress;
    message(r.state==='cleaning'?'正在按部门清洗':r.state==='loading'?'正在核对文件':'正在读取所有子表',
      p?.attachments!=null?'正在处理附件 '+p.attachments:p?.sheets?'子表 '+(p.index+1)+' / '+p.sheets+
        (r.state==='loading'?'，正在核对表头':'，本表已读取 '+p.rows+' 行'):'请保留此窗口。');
    timer=setTimeout(()=>send('state'),700);
  }
}
async function refreshRecent(){
  if(stopped||checking||loading||!watching)return;
  const pending=generation;
  checking=true;clearTimeout(timer);
  try{
    const r=await request('newest');
    if(generation!==pending||!watching)return;
    if(r.error)throw Error();
    if(r.state==='list'&&r.watching)timer=setTimeout(refreshRecent,7200);
    else paint(r);
  }catch{
    if(generation===pending){watching=false;el('syncInfo').textContent='同步已结束。可手动刷新列表。'}
  }finally{checking=false}
}
async function send(action,params={}){
  if(stopped||loading)return;
  generation++;loading=true;watching=false;clearTimeout(timer);
  el('warn').hidden=true;
  if(['choose','up','list','search','more','confirm','sheetList','whole'].includes(action)){
    const reading=single?'正在读取选中的工作表':fileType==='document'?'正在读取正文':fileType?'正在下载并预览所选表格':
      ledger?'正在读取台账并匹配':'正在读取并清洗';
    const label=action==='sheetList'?'正在获取工作表名称':action==='confirm'?reading:
      action==='choose'||action==='whole'?'正在核对文件':'正在获取表格列表';
    const whole=action==='confirm'&&source==='dingtalk'&&fileType&&fileType!=='document'&&!single;
    show('');message(label,whole?'正在读取钉钉表格并清理本机临时副本。文件暂时被占用时会自动等待，请保留此窗口。':'正在使用已授权的'+apps[source]+'连接。');
  }
  const pending=generation;
  if(action==='choose'){
    const checkProgress=async()=>{
      try{
        const r=await request('state');
        if(generation!==pending||!loading||r.state!=='loading')return;
        if(r.progress?.sheets)message('正在核对子表','正在检查第 '+(r.progress.index+1)+' / '+r.progress.sheets+' 张子表的表头。尚未读取记录。');
        progressTimer=setTimeout(checkProgress,1500);
      }catch{}
    };
    progressTimer=setTimeout(checkProgress,1100);
  }
  try{
    const r=await request(action,params);
    if(stopped||pending!==generation)return;
    if(r.state==='workbook'){await onWorkbook(r);return}
    if(r.error){
      if(action==='confirm'&&r.saveLocation?.unavailable){
        show('scope');message(scopeTitle,scopeDetail);return;
      }
      if(fileType&&['confirm','sheetList','whole'].includes(action)){
        show('scope');el('missingRows').hidden=true;
        message(scopeTitle,'本次读取未完成。请核对下方提示。');
        el('warn').textContent=r.error;
        el('warn').hidden=false;window.scrollTo(0,0);return;
      }
      if(action==='openWecom'){
        el('warn').textContent=r.error;
        el('warn').hidden=false;return;
      }
      const dingList=source==='dingtalk'&&['list','search','more','up'].includes(action);
      show('retry');
      if(dingList)el('dingTools').hidden=false;
      const title=dingList?(action==='search'?'未能按表名查找':'暂时无法加载列表，可按表名查找'):
        action==='choose'?'未能核对所选文件':'暂时无法继续';
      const detail=dingList&&r.error.startsWith('未完成本批。')?
        '这次未取得钉钉文件列表。请核对当前组织、表格权限和钉钉连接工具。':r.error;
      message(title,detail);
      el('retryBack').textContent=dingList?'重新加载我的文档':action==='list'||action==='back'?'重新加载表格':'返回表格列表';
      el('retryBack').onclick=()=>dingList||action==='list'||action==='back'?send('list',{mode:source==='dingtalk'?'documents':params.mode==='updated'?'recent':'updated'}):send('back');
      el('retryChoose').hidden=action!=='choose';
      el('retryChoose').onclick=action==='choose'?()=>send('choose',{id:params.id}):null;
    }else paint(r);
  }catch{if(!stopped){show('');message('本次选表已结束','请返回部门重新选择。')}}
  finally{loading=false;clearTimeout(progressTimer)}
}
if(ledger){
  el('findFile').oninput=filterLoaded;
  el('refreshFeishu').onclick=()=>{el('findFile').value='';send('list',{mode:'recent'})};
  el('openFeishu').onclick=async()=>{
    if(stopped||loading)return;
    el('findFile').value='';el('warn').hidden=true;refreshOnReturn=true;
    try{await ledger.open()}catch(e){
      refreshOnReturn=false;el('warn').textContent=e.safe||'请在飞书打开台账后刷新。';el('warn').hidden=false;
    }
  };
  window.addEventListener('focus',refreshFeishu);
}else{
  el('cloudTools').remove();el('noFile').remove();
}
if(onManual){
  el('dingManual').hidden=false;
  el('dingManual').onclick=()=>{if(!loading&&!stopped&&source==='dingtalk')onManual()};
}
el('dingSearch').onsubmit=e=>{
  e.preventDefault();
  if(source==='dingtalk')send('search',{query:el('dingWord').value.trim()});
};
el('openWecom').onclick=()=>send('openWecom');
el('refresh').onclick=()=>send('list',{mode:'recent'});
window.addEventListener('focus',refreshRecent);
el('more').onclick=()=>send('more');
el('back').onclick=()=>{window.scrollTo(0,0);send('back')};
el('dingSingle').onclick=()=>send(single?'whole':'sheetList',{id:preview});
el('approve').onclick=()=>hasLocation()&&send('confirm',{id:preview,...(single?{sheet:selectedSheet}:{}),download:!el('assetChoice').hidden&&el('download').checked,
  ...(ledger?{sheets:[...cloudSheets]}:!el('pictureChoice').hidden&&el('designPhotos').checked?{picturesOnly:true}:{})});
send('state');
return ()=>{
  stopped=true;watching=false;generation++;
  clearTimeout(timer);clearTimeout(progressTimer);
  window.removeEventListener('focus',refreshRecent);
  window.removeEventListener('focus',refreshFeishu);
  root.replaceChildren();
};
};
