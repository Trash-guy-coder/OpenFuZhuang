'use strict';
(()=>{
const $=id=>document.getElementById(id);
const make=(tag,content,cls)=>{
  const el=document.createElement(tag);
  if(content!==undefined)el.textContent=content;
  if(cls)el.className=cls;
  return el;
};
let ticket=location.hash.slice(1);
try{
  if(ticket){sessionStorage.setItem('office',ticket);history.replaceState(null,'','/')}
  else ticket=sessionStorage.getItem('office')||'';
}catch{}
let settings,draft=[],saved,preview,mappings=[],timer,idleTimer,waiting=false,state='',choosing=true,connected=[],pendingSource='';
const names={feishu:'飞书',dingtalk:'钉钉',wecom:'企业微信'};
let archive=false,allSheets=false,manual=false,prep,erp;
const docLink=a=>archive&&/^https:\/\/(?:[\w.-]+\.feishu\.cn\/docx|doc\.weixin\.qq\.com\/docx?)\//i.test(a||'');
const sourceName=id=>settings.providers[id].name;
const report=id=>settings.reports.find(t=>t.id===id);
function notice(msg='',warn=false){
  $('notice').hidden=!msg;$('notice').className=warn?'warn':'';
  $('notice').textContent=msg;
}
function actionButton(label,onClick,cls=''){
  const b=make('button',label,cls);b.type='button';b.onclick=onClick;return b;
}
function input(title,value,placeholder,oninput,max=2048){
  const e=make('input');e.value=value||'';e.placeholder=placeholder;e.maxLength=max;
  e.autocomplete='off';e.spellcheck=false;e.setAttribute('aria-label',title);
  e.oninput=()=>oninput(e.value.trim());
  const label=make('label',title);label.append(e);return label;
}
function select(title,items,value,onchange){
  const e=make('select');e.setAttribute('aria-label',title);
  for(const [key,text] of items)e.add(new Option(text,key));
  e.value=value;
  e.onchange=()=>onchange(e.value);
  const label=make('label',title);label.append(e);return label;
}
function sourceOf(address){
  let url;
  try{url=new URL(address)}catch{return}
  if(url.protocol!=='https:'||url.port||url.username||url.password)return;
  if(docLink(address))return url.hostname==='doc.weixin.qq.com'?'wecom':'feishu';
  if(/(^|\.)feishu\.cn$/.test(url.hostname)&&/^\/base\/[A-Za-z0-9]+\/?$/.test(url.pathname))return 'feishu';
  if(url.hostname==='alidocs.dingtalk.com')return 'dingtalk';
  if(url.hostname==='doc.weixin.qq.com'&&/^\/smartsheet\/[a-zA-Z0-9_-]+\/?$/.test(url.pathname))return 'wecom';
}
function requiredStep(t){
  const {source:s,address:a,sheet}=t;
  if(allSheets){
    if(!a)return '请粘贴一个表格文件的链接';
    if(docLink(a)||((s==='feishu'||a.includes('/')||a.includes(':'))&&sourceOf(a)!==s))return '请核对平台和表格文件链接';
    if(!connected.includes(s))return '请先连接'+names[s];
    return;
  }
  if(archive&&t.document){
    if(!a)return '请填写指定的文档链接或编号';
    if((s==='feishu'||a.includes('/'))&&sourceOf(a)!==s)return '请核对文档链接和平台';
    if(!connected.includes(s))return '请先连接'+names[s];
    return;
  }
  if(!a)return '请粘贴表格链接或填写编号';
  if(s==='feishu'||a.includes('/')||a.includes(':')){
    if(sourceOf(a)!==s)return '请核对平台和链接，支持飞书 /base/、钉钉原表和企微智能表格';
    const q=new URL(a).searchParams;
    if(s==='feishu'&&(!q.get('table')||!q.get('view')))return '请从要读取的飞书视图复制含 table 和 view 的链接';
    if(s==='dingtalk'&&!sheet&&!q.get('tableId')&&!q.get('sheetId'))return '请补充钉钉数据表 ID';
  }else if(s==='dingtalk'&&!sheet)return '请填写钉钉数据表 ID';
  if(s==='wecom'&&!sheet)return '请填写企微中实际显示的子表名称';
  if(!connected.includes(s))return '请先连接'+names[s];
}
function refresh(){
  const brand=$('brand').value.trim(),i=draft.findIndex(t=>requiredStep(t));
  const reason=!/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(brand)?'请填写字母开头的品牌代号':
    i>=0?'第 '+(i+1)+' 项 · '+requiredStep(draft[i]):allSheets?'只查这一个文件的子表目录和字段，确认后才读记录。':archive?'本步只查表头和文档地址，确认后才取内容。':'只看列名和字段类型。核对后才读取记录。';
  $('firstStep').textContent=reason;
  $('headers').disabled=i>=0||!/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(brand);
  $('add').disabled=allSheets||draft.length>=settings.limits.tables;
}
function pasteList(event,i){
  const text=event.clipboardData?.getData('text/plain')?.trim()||'';
  if(!/[\r\n]/.test(text)&&text.length<=2048)return;
  event.preventDefault();
  const links=text.split(/\r\n?|\n/).map(s=>s.trim()).filter(Boolean);
  if(allSheets&&links.length!==1)return notice('读取全部子表时请只粘贴一份文件。',true);
  if(links.length+draft.length-1>settings.limits.tables)return notice('这批超过 8 张表，请分批粘贴。原来的选表已保留。',true);
  if(links.some(s=>s.length>2048||/\s/.test(s)||!sourceOf(s)))
    return notice('未添加。请每行只放一条完整的办公表格链接，不要带标题或口令。',true);
  if(draft[i].address&&event.target.selectionEnd-event.target.selectionStart!==event.target.value.length)
    return notice('请添加一张空表再粘贴，或先选中整条旧链接。',true);
  const extra=links.map(address=>({address,source:sourceOf(address),document:docLink(address),report:'auto'}));
  if(archive&&draft[i].document&&extra[0].source===draft[i].source)extra[0].document=true;
  if(extra[0].source===draft[i].source)extra[0].report=draft[i].report;
  draft.splice(i,1,...extra);
  draw();
  notice('已填入 '+links.length+(archive?' 项资料':' 张表')+'。请核对平台和资料类型，补齐子表信息。');
  $('tables').children[i].querySelector('input').focus();
}
function connect(source){
  if(waiting)return;
  if(!settings.providers[source]?.installed){
    notice('未找到'+names[source]+'连接工具，请先安装官方工具，再点重新检测。',true);
    $('retryTools').hidden=false;
    return;
  }
  pendingSource=source;
  const personal=source==='feishu'&&settings.providers.feishu.mode==='personal';
  send(personal?'connectFeishuUser':'connect',{source});
}
function access(){
  $('access').replaceChildren();
  const missing=[...new Set(draft.map(t=>t.source))].filter(s=>!connected.includes(s));
  $('access').hidden=!missing.length;
  for(const source of missing){
    const box=make('div',undefined,'setting');
    const personal=source==='feishu'&&settings.providers.feishu.mode==='personal';
    box.append(make('span',personal?$('personalNote').textContent:names[source]+' 尚未连接'),actionButton('连接'+names[source]+' ↗',()=>connect(source)));
    $('access').append(box);
  }
}
function draw(){
  const eligible=archive&&draft.length===1&&!draft[0].document;
  if(!eligible)allSheets=false;
  $('wholeFile').hidden=!eligible;
  $('allSheets').checked=allSheets;
  $('add').hidden=allSheets;
  $('modebar').hidden=!settings.full;
  $('fullMode').setAttribute('aria-pressed',String(archive));
  $('reportMode').setAttribute('aria-pressed',String(!archive));
  $('prior').hidden=archive||!saved;
  $('add').textContent=archive?'＋ 添加表格或文档':'＋ 添加一张表';
  $('headers').textContent=allSheets?'核对全部子表 →':archive?'核对资料范围 →':'识别列名 →';
  const list=$('tables');
  list.replaceChildren();
  draft.forEach((t,i)=>{
    const wrap=make('div',undefined,'slot'),head=make('div',undefined,'subhead');
    const doc=archive&&t.document;
    head.append(make('span',allSheets?'整份表格文件':(archive?'资料 ':'表 ')+String(i+1).padStart(2,'0')+(!archive&&report(t.report)?'　'+report(t.report).name:'')));
    if(archive&&!allSheets){
      const kind=select('资料类型',[['table','表格'],['document','文档正文']],doc?'document':'table',v=>{
        t.document=v==='document';t.sheet='';draw();
      }).querySelector('select');
      kind.className='kind';head.append(kind);
    }
    if(draft.length>1)head.append(actionButton('移除',()=>{draft.splice(i,1);draw()},'text'));
    const form=make('div',undefined,'form'+(t.source==='feishu'||doc||allSheets?'':' split'));
    form.append(select('平台',Object.entries(settings.providers).map(([id,p])=>[id,p.name]),t.source,s=>{
      draft[i]={source:s,report:'auto',document:!!doc};draw();
      list.children[i].querySelector('input').focus();
    }));
    const f=t.source==='feishu',w=t.source==='wecom';
    const box=input(allSheets?'文件链接':doc?'文档链接':f?'表格链接':w?'智能表格链接或文档 ID':'Base ID 或原表链接',t.address,allSheets?'粘贴一个表格文件的原链接':doc?'粘贴一篇已获准的文档链接':f?'粘贴飞书、钉钉或企微链接，可一次粘贴多行':w?'粘贴智能表格链接':'填写原表的 Base ID 或链接',x=>{
      const detected=sourceOf(x);
      if(detected&&(detected!==t.source||(docLink(x)&&!doc))){
        draft[i]={source:detected,report:'auto',address:x,document:docLink(x)||!!doc};
        draw();list.children[i].querySelector('input').focus();notice('已识别为'+sourceName(detected)+'，请核对表格范围。');
        return;
      }
      t.address=x;
      if(t.saved){t.saved=false;t.report='auto';t.sheet='';draw();list.children[i].querySelector('input').focus()}
      refresh();
    });
    box.querySelector('input').onpaste=event=>pasteList(event,i);
    form.append(box);
    if(!f&&!doc&&!allSheets)form.append(input(w?'子表名称':'数据表 ID',t.sheet,w?'例如 退回验货':'链接内已含可省略',v=>{t.sheet=v;refresh()},160));
    const hint=allSheets?'即使链接指向某个视图，也将核对该文件的所有可见子表。无需逐个填子表名称或编号。':doc?'只读这篇文档的全部正文。不追读文内链接或图片。':f?'只取这个视图的记录。请确认视图和权限。':w?'按子表名称读取当前账号可见的记录。界面筛选条件不会带入。':'按当前钉钉账号读取子表。文档请切换为「文档正文」。界面筛选条件不会带入。';
    wrap.append(head,form,make('p',hint,'meta'));
    list.append(wrap);
  });
  access();refresh();
}
function archiveColumns(p){
  preview=p;mappings=[];
  $('columns').replaceChildren();
  $('accept').checked=false;$('download').checked=false;
  $('rememberChoice').hidden=true;
  $('acceptText').textContent=p.file?'我已核对文件和子表清单，确认有权保存各表所选列的全部可读记录，包括被视图筛掉的行。':'我已核对账号和范围，获准在本机保存勾选的列及所列文档全文。工作台只执行读取。';
  if(p.file)$('columns').append(make('p',names[p.file.source]+' · '+p.file.address+(p.file.ignored?'　已排除 '+p.file.ignored+' 个仪表盘':''),'readnote'));
  const types={url:'链接',file:'图片 / 附件',tag:'标签',text:'文本',relation:'关联',lookup:'引用值',formula:'公式结果',boolean:'勾选',date:'时间',number:'数字'};
  p.tables.forEach((t,index)=>{
    const map={columns:t.fields.map((_,n)=>n),keys:t.keys.slice()};mappings.push(map);
    const box=make('div',undefined,p.file?'sheet file-sheet':'sheet');
    const h=make('div',undefined,'subhead'),status=make('span','','check');
    h.append(make('h2',(index+1)+' · '+(t.title||names[t.source]+(t.document?'文档':'表格'))),status);
    box.append(h);
    if(!p.file)box.append(make('p',t.address+(t.sheet?'　/　'+t.sheet:''),'meta'));
    $('columns').append(box);
    if(t.document){status.textContent='仅正文';box.append(make('p','确认后读取全文，另存为本机文本文件。','meta'));return}
    if(t.excluded)box.append(make('p','已排除 '+t.excluded+' 列敏感或暂不支持的字段。','meta'));
    if(!t.fields.length){status.textContent='仅保留目录，不读记录';return}
    if(t.noMedia&&t.fields.some(f=>f.type==='file'))box.append(make('p','当前账号缺少下载权限，本表只能保留附件索引。','readnote'));
    const keys=make('div',undefined,'archive-keys');
    const fields=make('div',undefined,'archive-cols');
    const checks=[];
    const all=actionButton('取消全选',()=>{
      const next=map.columns.length!==checks.length;
      for(const check of checks)check.checked=next;
      update();
    },'text');
    function update(){
      $('accept').checked=false;
      keys.replaceChildren();
      map.columns=checks.flatMap((c,n)=>c.checked?[n]:[]);
      const choices=[['-1','暂不关联'],...map.columns.filter(n=>['tag','text','number'].includes(t.fields[n].type)).map(n=>[String(n),t.fields[n].name])];
      ['款号','颜色','SKU'].forEach((name,j)=>{
        if(!map.columns.includes(map.keys[j]))map.keys[j]=-1;
        keys.append(select(name+' 对应列',choices,String(map.keys[j]),x=>{map.keys[j]=Number(x);update()}));
      });
      const mapped=map.keys.filter(k=>k>=0);
      all.textContent=map.columns.length===checks.length?'取消全选':'全选';
      status.textContent=mapped.length!==new Set(mapped).size?'对应列不能重复':map.columns.length>t.maxColumns?'请选择不超过 '+t.maxColumns+' 列':'已选 '+map.columns.length+' / '+checks.length+' 列';
      confirmReady();
    }
    t.fields.forEach((f,i)=>{
      const label=make('label'),c=make('input');c.type='checkbox';c.checked=true;c.onchange=update;
      c.setAttribute('aria-label','读取列 '+f.name);checks.push(c);
      label.append(c,make('span',f.name),make('small',types[f.type]));fields.append(label);
    });
    if(p.file){
      const extra=make('details');
      extra.append(make('summary','核对列和款色对应'),keys,all,fields);box.append(extra);
    }else box.append(keys,all,fields);
    update();
  });
  confirmReady();
}
function confirmReady(){
  if(preview?.archive){
    const files=mappings.some((m,i)=>!preview.tables[i].noMedia&&m.columns.some(k=>preview.tables[i].fields[k].type==='file'));
    $('fileChoice').hidden=!files;
    if(!files)$('download').checked=false;
    $('read').disabled=!$('accept').checked||!preview.tables.every((t,i)=>{
      const m=mappings[i];if(!m)return false;
      const selected=m.keys.filter(k=>k>=0);
      return t.document||t.whole&&!t.fields.length||m.columns.length>0&&new Set(selected).size===selected.length&&m.columns.length<=t.maxColumns;
    });
    return;
  }
  const ready=preview.tables.map((t,i)=>{
    const spec=report(t.report),map=mappings[i],values=Object.values(map);
    if(!spec)return false;
    const ok=spec.required.every(k=>map[k])&&(!spec.oneOf.length||spec.oneOf.some(k=>map[k]));
    const mixed=map.原因&&(map.通过原因||map.未过原因);
    const unique=!mixed&&new Set(values).size===values.length;
    const q=$('sheet'+i);
    for(const el of q.querySelectorAll('[data-key]')){
      const key=el.dataset.key;
      const missing=!el.value&&(spec.required.includes(key)||spec.oneOf.includes(key)&&!spec.oneOf.some(k=>map[k]));
      el.classList.toggle('empty',!!(missing||el.value&&values.filter(n=>n===el.value).length>1));
    }
    q.querySelector('.check').textContent=!ok?'补选必需的列'+(spec.oneOf.length?'。款号和开发号至少选择一项':''):mixed?'统一原因与分列原因只能用一种':!unique?'同一列不能重复使用':'将读取 '+values.length+' 列';
    const details=q.querySelector('details');
    if(!ok||!unique)details.open=true;
    const labels=Object.entries(map).map(([key,name])=>key===name?key:name+' → '+key);
    q.querySelector('.fields').textContent=labels.length?labels.join('　·　'):'尚未选择列';
    return ok&&unique;
  }).every(Boolean);
  $('read').disabled=!ready||!$('accept').checked;
}
function mapColumns(p,changed){
  $('rememberChoice').hidden=false;$('fileChoice').hidden=true;
  $('acceptText').textContent='我已核对当前账号、品牌和表格范围，有权在本机保存所选列。';
  const priorMaps=mappings;
  preview=p;mappings=[];$('columns').replaceChildren();
  $('accept').checked=false;
  if(changed==null)$('remember').checked=false;
  p.tables.forEach((t,i)=>{
    const spec=report(t.report);
    const section=make('div',undefined,'sheet');section.id='sheet'+i;
    const heading=make('div',undefined,'subhead');
    heading.append(make('h2',spec?spec.name:'这张表记录什么？'),make('span','','check'));
    section.append(heading,make('div',sourceName(t.source)+'　'+t.address+(t.sheet?'　/　'+t.sheet:''),'meta'),
      make('div',t.source==='feishu'?'范围为指定视图。':'范围为账号可见的整张子表，含界面已筛掉的行。','meta'));
    const choices=settings.reports.map(s=>[s.id,s.name]);
    const candidates=t.candidates||[];
    const complete=candidates.some(c=>!c.missing.length);
    if(!spec){
      const ids=candidates.map(c=>c.report);
      choices.sort(([a],[b])=>Number(ids.includes(b))-Number(ids.includes(a)));
      choices.unshift(['auto','请选择资料类型']);
    }
    const type=select('资料类型',choices,t.report,async value=>{
      const box=type.querySelector('select');
      box.value=t.report;
      if(value===t.report||value==='auto'||waiting)return;
      $('accept').checked=false;$('read').disabled=true;
      box.disabled=true;
      await send('type',{change:{index:i,id:p.id,report:value}});
      box.disabled=false;
    });
    type.className='report-choice';
    const map=mappings[i]={};
    if(!spec){
      section.classList.add('uncertain');
      section.append(make('p',complete?'这些列符合多种资料，请选一种。':'必需列尚未对齐，请按原表用途选择。','ambiguity'));
      for(const c of candidates)section.append(make('div',report(c.report).name+' · 对上 '+c.found+' 项'+(c.missing.length?'，待核 '+c.missing.join('、'):''),'meta'));
      const cols=make('details');
      cols.className='available';
      cols.append(make('summary','查看可选列名'),make('p',t.columns.join('　·　'),'meta'));
      section.append(type,cols);$('columns').append(section);
      return;
    }
    const space=make('div',undefined,'mapping');
    const prior=changed!=null&&changed!==i?priorMaps[i]:t.proposed;
    const special=new Set(Object.values(t.extras).flat());
    const plain=t.columns.filter(name=>!special.has(name));
    for(const k of [...spec.required,...spec.optional,...Object.keys(t.extras)]){
      const v=prior[k]||'',required=spec.required.includes(k);
      if(v&&t.columns.includes(v))map[k]=v;
      const options=t.extras[k]||plain;
      const columns=v&&!options.includes(v)?[...options,v]:options;
      const label=select(k+(required?' *':spec.oneOf.includes(k)?'（二选一）':''),[['',required?'请选择原表列':'不取这一列'],...columns.map(c=>[c,c])],map[k]||'',value=>{
        if(value)map[k]=value;else delete map[k];
        $('accept').checked=false;confirmReady();
      });
      label.querySelector('select').dataset.key=k;
      if(required)label.classList.add('required');
      space.append(label);
    }
    const details=make('details');
    details.append(make('summary','调整列'),type,space);
    section.append(make('div','','fields'),details);
    if(t.restored){
      const note=t.changed.length?'上次选过的 '+t.changed.join('、')+' 已变化或缺失，已取消预选，请核对。':
        t.legacy?'旧版记录只能核对列名，请确认列的含义后重新记住。':'已沿用上次选列。';
      section.append(make('p',note,t.changed.length||t.legacy?'ambiguity':'meta'));
    }else if(Object.keys(t.extras).some(k=>!map[k])){
      section.append(make('p','检测到多列可能用于同一项，未代选。需要读取时请在「调整列」中选择。','ambiguity'));
    }
    $('columns').append(section);
  });
  $('accept').checked=false;
  $('read').textContent='确认读取 '+p.tables.length+' 张表 →';
  confirmReady();
  if(changed!=null){
    const target=$('sheet'+changed);
    target.tabIndex=-1;target.focus({preventScroll:true});target.scrollIntoView({block:'nearest'});
  }
}
let selectingFolder=false;
function saveNote(message='',warn=false){
  const note=$('saveMessage');
  note.textContent=message;note.hidden=!message;note.classList.toggle('warn',warn);
}
function updateLocation(r){
  settings.root=r.root;settings.saveLocation=r.saveLocation;
  $('root').textContent=r.root;
  if(!r.saveLocation)return;
  const {unavailable,custom,temporary}=r.saveLocation;
  $('savePath').textContent=unavailable?'上次选择的文件夹不可用':r.root;
  $('resetFolder').hidden=!custom&&!unavailable;
  if(unavailable)saveNote('请重新选择本机文件夹，或点「恢复默认」。',true);
  else if(temporary)saveNote('本批会保存到此处。未能记住位置，下次请重新核对。',true);
}
function showLocation(home,available){
  const panel=$('saveLocation'),visible=!!settings.saveLocation&&available;
  panel.hidden=!visible;
  $('root').hidden=visible;
  if(!visible)return;
  const before=home?$('personalNote'):$('teams');
  if(panel.nextElementSibling!==before)before.before(panel);
  $('selectFolder').disabled=$('resetFolder').disabled=selectingFolder;
}
function hasLocation(){
  if(!settings?.saveLocation?.unavailable)return true;
  saveNote('请先选择保存位置，或点「恢复默认」。',true);
  $('selectFolder').focus();return false;
}
async function changeFolder(action){
  if(!ticket||waiting||selectingFolder||$('saveLocation').hidden)return;
  selectingFolder=true;
  const blocked=['connect','teams','pick','picking','confirm','switch'].map($);
  if(!$('erpWorkspace').hidden)blocked.push($('erpWorkspace'));
  if(!$('prepWorkspace').hidden)blocked.push($('prepToolbar'));
  for(const el of blocked)el.inert=true;
  $('selectFolder').disabled=$('resetFolder').disabled=true;
  saveNote(action==='resetFolder'?'正在恢复默认位置…':'请在系统窗口中选择一个文件夹。');
  try{
    const r=await request(action);
    if(!ticket)return;
    resetPageTimer();
    if(r.error){saveNote(r.error,true);return}
    updateLocation(r);
    if(!r.saveLocation.unavailable&&!r.saveLocation.temporary)
      saveNote(r.cancelled?'已取消，保存位置没有改变。':r.saveLocation.custom?'已记住这个位置。每批会自动新建文件夹。':'已恢复默认保存位置。');
  }catch{
    if(ticket)saveNote('无法更改保存位置。请检查工作台是否仍在运行。',true);
  }finally{
    selectingFolder=false;
    for(const el of blocked)el.inert=false;
    $('selectFolder').disabled=$('resetFolder').disabled=false;
  }
}
let studioFrame,studioReady,studioPing=0;
const studioDialog=$('studioDialog');
function studioActivity(event){
  if(!ticket||!studioDialog.open||!event.isTrusted||Date.now()-studioPing<15000)return;
  studioPing=Date.now();
  request('studioActive').then(r=>{
    if(r.ok)resetPageTimer();
    else finish('本次确认已结束，请重新打开免安装版。');
  }).catch(()=>finish('本机工作台已断开，请重新打开免安装版。'));
}
function showStudio(label='返回首页'){
  resetPageTimer();
  $('studioAlert').hidden=true;
  $('studioBack').textContent='← '+label;
  if(!studioFrame){
    const frame=studioFrame=document.createElement('iframe');
    frame.id='studioFrame';frame.title='工作台';frame.src='/studio';
    studioReady=new Promise(resolve=>frame.addEventListener('load',()=>{
      if(frame!==studioFrame)return;
      for(const name of ['pointerdown','keydown','wheel','drop','change'])
        frame.contentWindow.addEventListener(name,studioActivity,{capture:true,passive:true});
      $('studioStatus').hidden=true;
      resolve();
    },{once:true}));
    $('studioHost').append(frame);
  }
  studioDialog.showModal();
}
// 沿用用户当次点选或拖入的 File，不在两个页面之间复制原表内容或传递磁盘路径。
async function localStudio(files){
  const r=await request('openStudio');
  if(!ticket||!r.opened)throw {safe:r.error||'本机工作台暂时无法打开。'};
  showStudio('返回导入');
  if(!files?.length)return;
  const frame=studioFrame;
  $('studioBack').disabled=true;
  try{
    await studioReady;
    if(!ticket||frame!==studioFrame||!studioDialog.open)return;
    const accept=frame.contentWindow.acceptLocalBatch;
    if(typeof accept!=='function')throw Error();
    if(await accept(files)==='retained'){
      $('studioAlert').textContent='已保留当前工作，没有加入新文件。请先保存并清空当前批次，或锁定已打开的款式库，再返回导入。';
      $('studioAlert').hidden=false;
    }
  }catch{
    studioDialog.close();
    throw {safe:'无法交给工作台核对，请确认已完整解压新版。'};
  }finally{$('studioBack').disabled=false}
}
$('studioBack').onclick=e=>{
  studioActivity(e);studioDialog.close();
  if($('openStudio'))$('openStudio').textContent='继续整理或查看款式库';
};
studioDialog.addEventListener('cancel',e=>{e.preventDefault()});
window.addEventListener('message',async event=>{
  const port=event.ports[0],body=event.data?.shelf;
  if(!ticket||!studioFrame||event.source!==studioFrame.contentWindow||event.origin!==location.origin||
     !port||!(body instanceof Blob)||body.type!=='application/octet-stream')return;
  try{
    const res=await fetch('/studio-shelf',{method:'POST',headers:{'X-Office-Session':ticket},body});
    if(res.ok&&res.headers.get('Content-Type')==='application/octet-stream'){
      const value=new Uint8Array(await res.arrayBuffer());
      port.postMessage({value},[value.buffer]);
    }else port.postMessage(await res.json());
  }catch{port.postMessage({error:'无法连接本机款式库，请重新打开免安装版后核实保存状态。'})}
  finally{port.close()}
});
function resetPageTimer(){
  if(!ticket||!settings)return;
  clearTimeout(idleTimer);
  idleTimer=setTimeout(()=>finish('本次确认已过期，请重新双击「openfuzhuang.cmd」。'),settings.limits.ttl);
}
let unmountPicker,pickerId='',archiveDone=false;
function setFlowStep(index){
  for(const [i,li] of [...$('flow').querySelectorAll('li')].entries()){
    if(i===index)li.setAttribute('aria-current','step');else li.removeAttribute('aria-current');
    li.classList.toggle('past',i<index);
  }
}
function removePicker(){
  unmountPicker?.();unmountPicker=undefined;pickerId='';
  $('pickerTeam').textContent='';
}
function showPicker(selection){
  if(!selection||selection.id===pickerId)return;
  removePicker();
  const {id,source,team}=selection;
  pickerId=id;
  $('pickerTeam').textContent=team+' · '+names[source];
  const host=$('filePicker');
  const root=host.shadowRoot||host.attachShadow({mode:'open'});
  root.replaceChildren($('pickerTemplate').content.cloneNode(true));
  const message=(title,detail)=>{
    if(pickerId!==id)return;
    $('heading').textContent=title;$('intro').textContent=detail;
  };
  message('正在获取表格列表','只显示你有权查看的表格。');
  unmountPicker=window.mountOfficePicker(root,{
    message,hasLocation,
    // 使用已有的单文件核对入口。绑定部门任务或已有输入时，不切换范围或替换草稿。
    onManual:source==='dingtalk'&&!$('manual').hidden&&!draft.some(t=>t.address||t.sheet||t.saved)?async()=>{
      if(waiting||!ticket||id!==pickerId||state!=='picking')return;
      await send('cancelPicker');
      if(!ticket||state!=='idle'||$('teams').hidden||$('manual').hidden)return;
      archive=true;allSheets=true;manual=true;
      draft=[{source,report:'auto'}];draw();
      await send('edit');
      $('brand').focus();
    }:null,
    request:async(action,params={})=>{
      if(!ticket||id!==pickerId||state!=='picking')throw Error();
      const r=await request('picker',{id,command:{action,...params}});
      if(id===pickerId&&!r.error&&!['newest','state'].includes(action))resetPageTimer();
      return r;
    },
    onScope:confirm=>{if(id===pickerId)setFlowStep(confirm?2:1)},
    onWorkbook:async r=>{
      if(id!==pickerId||!ticket)return;
      choosing=true;manual=false;
      await send('state');
      if(!ticket||state!=='idle')return;
      if(r.task)await prep.dingWorkbook(r);
      else erp.dingWorkbook(r);
    },
    onRead:()=>{if(id===pickerId)send('state')}
  });
}
function hideReport(){
  $('archivePreview').hidden=true;$('archivePreview').replaceChildren();
  $('prepEntry').hidden=!prep;
  $('done').hidden=false;$('top').hidden=false;$('privacyFooter').hidden=false;
  $('heading').focus();
}
async function openReport(initial='read'){
  if(!ticket||state!=='done'||!archiveDone||waiting)return;
  waiting=true;notice('正在打开本机资料…');
  try{
    const r=await request('report');
    if(!ticket)return;
    if(!r.report)throw Error();
    const root=$('archivePreview');
    $('prepEntry').hidden=true;
    window.showArchiveView(root,r.report,{
      initial,close:hideReport,
      openWeb:settings.desktop?async index=>{
        if(!ticket||root.hidden)throw Error();
        const result=await request('web',{index});
        if(!result.opened)throw Error();
        resetPageTimer();
      }:undefined,
      readDocument:async number=>{
        if(!ticket||root.hidden)throw Error();
        const data=await request('document',{number});
        if(data.error)throw Error();
        resetPageTimer();
        return data.body;
      },
      readImage:async key=>{
        if(!ticket||root.hidden)return;
        const data=await request('picture',{key});
        if(data.src)resetPageTimer();
        return data.src;
      },
      openDir:()=>send('folder')
    });
    $('top').hidden=true;$('done').hidden=true;$('privacyFooter').hidden=true;
    resetPageTimer();notice();
    root.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
    window.scrollTo(0,0);
  }catch{
    if(ticket){
      hideReport();
      $('more').open=true;
      notice('无法显示本批索引。请在结果文件夹中打开「查看本批资料.html」。',true);
    }
  }finally{waiting=false}
}
function showDone(r){
  const v=r.summary;archiveDone=!!v.archive;
  $('totals').replaceChildren();
  if(v.archive){
    for(const [key,title] of [['read','记录'],['tags','标签'],['files','保存文件'],['links','链接'],['issues','待核事项']]){
      const box=actionButton(title,()=>openReport(key),key==='issues'&&v.issues?'flag':'');
      box.dataset.page=key;box.setAttribute('aria-label','查看'+title+' '+v[key]+' 项');
      box.prepend(make('b',v[key].toLocaleString('zh-CN')));$('totals').append(box);
    }
    $('sheets').replaceChildren();
    v.sheets.forEach((s,i)=>$('sheets').append(make('div',(i+1)+' · '+(preview?.tables?.[i]?.title||names[s.source])+(s.document?'　文档正文':s.skipped?'　未读取，无可归档列':'　'+s.read+' 行 · '+s.columns+' 列 · '+s.attachments+' 个附件引用 · '+s.held+' 行待核'))));
    $('binding').textContent=(v.file?'发现 '+v.file.found+' 张子表，已读取 '+v.file.read+' 张，其中空表 '+v.file.empty+' 张，未读取 '+v.file.skipped+' 张。':'共 '+v.documents+' 篇文档。')+v.relations+' 条记录关联、'+v.attachments+' 个附件引用。'+
      (v.picturesOnly?'本批仅同步款图，其他仅保留索引 '+v.indexOnly+' 项，未取得 '+v.pending+' 项。':v.download?'重复文件复用 '+v.reused+' 次，未取得 '+v.pending+' 个。':'本批只保存附件索引。');
    $('issues').replaceChildren();
    $('todo').textContent=v.issues?'点击「待核事项」查看原因和来源行。原始记录仍按行保留。':'请抽查原始字段、标签和款色对应。';
    if(v.cleaning){
      const c=v.cleaning;
      $('todo').textContent=!c.standardRows?c.team+' · 暂无符合部门标准的输入，标准校验未运行。'+(c.basicRows?c.basicRows+' 行已基础清洗，仍需核对字段或资料类型。':'')+'结果在「部门清洗」文件夹。':c.team+' · 按部门标准清洗 '+c.standardRows+' 行，可用 '+c.ok+' 行，重复折叠 '+c.dupe+' 行，待核 '+c.hold+' 行，排除 '+c.skip+' 行。'+
        (c.basicRows?'另有 '+c.basicRows+' 行已基础清洗，待核资料类型。':'')+'结果在「部门清洗」文件夹。';
    }
    $('openBook').textContent='打开资料索引 →';$('openTags').hidden=true;
    $('resultNote').textContent='以后可双击「查看本批资料.html」查看本批链接和图片。请保留同目录的附件文件夹。';
    $('folder').textContent=r.folder;
    return;
  }
  for(const [key,label] of [['read','读入'],['kept','可用'],['held','待核'],['folded','重复合并'],['skipped','排除']]){
    const box=make('div',label,key==='held'&&v[key]?'flag':'');
    box.prepend(make('b',v[key].toLocaleString('zh-CN')));
    $('totals').append(box);
  }
  $('sheets').replaceChildren();
  for(const sheet of v.sheets){
    const line=make('div');
    line.append(make('strong',report(sheet.report).name),make('span',sourceName(sheet.source)+'　读入 '+sheet.read+' 行，取数时待核 '+sheet.held+' 行'));
    $('sheets').append(line);
  }
  $('binding').textContent=(v.bound+v.unbound?'需要配款的记录中，已配 '+v.bound+' 条，未配 '+v.unbound+' 条。':'本批没有需要配款的记录。')+
    (v.rolesImported?'已沿用 '+v.rolesImported+' 款的原表角色。':'')+(v.roles?'还有 '+v.roles+' 款需要商品负责人补角色。':'');
  const groups=r.review?.items||[],issues=$('issues');
  issues.replaceChildren();
  if(groups.length){
    const total=r.review.total;
    issues.append(make('h2',total>3?'先看这 3 组问题':'需要核对的事项'));
    for(const g of groups.slice(0,3)){
      const box=make('div',undefined,'issue');
      const sheet=report(g.table)?.name||g.table;
      const match=/^F(\d+)S01-(\d+)$/.exec(g.first);
      const source=match&&v.sheets[Number(match[1])-1];
      const at=source?sourceName(source.source)+' · 表 '+Number(match[1])+' · 首条取数序号 '+match[2]+'　':'';
      box.append(make('strong',sheet+' · '+g.issue.replace(/^取数待核 · /,'')+'（'+g.count+' 行）'),
        make('p',g.action),make('div',at+'核对编号 '+g.first,'meta'));
      issues.append(box);
    }
    $('todo').textContent='核对表「问题汇总」共 '+total+' 组，点击首条位置可跳转。'+(total>1?'同一行可能有多个问题。':'');
  }else $('todo').textContent='请在核对表中抽查行数、原始编号和配款依据。';
  $('openTags').hidden=!r.hasTags;
  if(r.hasTags)$('openTags').textContent='补 '+v.roles+' 款角色 ↗';
  $('folder').textContent=r.folder;
  if(r.remembered===false)notice('本批已完成，选表范围未保存。',true);
}
function finish(message){
  studioDialog.close();studioFrame?.remove();studioFrame=null;
  clearTimeout(timer);clearTimeout(idleTimer);ticket='';
  try{sessionStorage.removeItem('office')}catch{}
  for(const n of ['teams','picking','pick','confirm','busy','done','connect','switch','steps','privacyFooter','close','notice','intro'])$(n).hidden=true;
  erp?.destroy();prep?.destroy();removePicker();$('top').hidden=false;
  $('flow').hidden=true;$('connectedName').textContent='';
  $('saveLocation').hidden=true;$('savePath').textContent='';saveNote();
  $('closeWindow').hidden=!settings?.desktop;
  document.body.classList.remove('workflow');
  $('archivePreview').hidden=true;$('archivePreview').replaceChildren();
  $('authLink').removeAttribute('href');drawQr();
  for(const n of ['tables','columns','sheets','folder','access','root','issues','binding','todo','totals'])$(n).replaceChildren();
  $('brand').value='';settings=draft=preview=mappings=saved=null;
  $('heading').textContent=message;
  $('enlarge').hidden=true;
}
// 只有三个连接按钮确实显示出来，才向当前电脑上的启动器确认。无需访问平台。
function fullscreenStatus(){
  const yes=!!document.fullscreenElement||matchMedia('(display-mode: fullscreen)').matches||
    (Math.abs(innerWidth-screen.width)<2&&Math.abs(innerHeight-screen.height)<2);
  $('fullHint').textContent=document.fullscreenElement?'· Esc 退出全屏':'· F11 退出全屏';
  $('fullHint').hidden=!settings?.desktop||!yes;
  $('enlarge').hidden=!settings?.desktop||yes;
  return yes;
}
window.addEventListener('resize',fullscreenStatus);
document.addEventListener('fullscreenchange',fullscreenStatus);
$('enlarge').onclick=()=>document.documentElement.requestFullscreen().catch(()=>notice('按 F11 可进入全屏。'));
function confirmVisible(){
  if(!ticket||$('connect').hidden)return;
  if(document.visibilityState!=='visible'){
    document.addEventListener('visibilitychange',confirmVisible,{once:true});return;
  }
  if(Object.keys(names).every(s=>{
    const button=$('connect-'+s);
    return button&&!button.disabled&&button.getClientRects().length>0;
  }))request('visible',{fullscreen:fullscreenStatus()}).catch(()=>{});
}
function drawQr(rows){
  const canvas=$('wecomQr');
  canvas.hidden=!rows;$('loader').hidden=!!rows;
  if(!rows){canvas.width=canvas.height=0;return}
  const scale=Math.max(1,Math.floor(252/rows.length));
  canvas.width=canvas.height=rows.length*scale;
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle='#000';
  rows.forEach((row,y)=>{
    for(let x=0;x<row.length;x++)if(row[x]==='1')ctx.fillRect(x*scale,y*scale,scale,scale);
  });
}
function consentHint(r){
  const app=names[pendingSource];
  if(r.qr)return '用手机企业微信扫一扫，在手机上确认绑定。请勿转发二维码。';
  if(r.handoff==='manual')return pendingSource==='wecom'?'本机未显示二维码。可手动打开官方扫码页，用手机企业微信确认。':
    '没有找到可用的'+app+'客户端。请检查安装情况，或手动打开官方授权页。';
  if(r.handoff==='client')return '请在'+app+'里核对企业和账号，确认授权后回到这里。';
  if(r.handoff==='opening')return '正在打开'+app+'客户端…';
  return ({feishu:'正在检查飞书只读连接…',dingtalk:'正在准备钉钉授权…',wecom:'正在检查绑定。首次连接时，请用手机企业微信扫码。'})[pendingSource];
}
function paint(r,retyped){
  const stage=r.state,changed=stage!==state;
  const wasLogin=state==='login',wasDept=!!pickerId||(['reading','cleaning'].includes(state)&&!$('flow').hidden);
  state=stage;connected=r.connected||[];
  if(stage==='idle'&&r.selected&&connected.includes(r.selected)&&(wasLogin||!settings.hydrated)){
    if(choosing&&draft.length===1&&!draft[0].address&&draft[0].source!==r.selected)
      draft=[{source:r.selected,report:'auto'}];
    choosing=false;draw();
  }
  if(stage==='error'&&wasLogin)choosing=true;
  if(stage==='login')pendingSource=r.connection;
  // 授权核验期间保留平台卡片。只有收到了实际授权请求，才显示客户端/扫码提示。
  const checking=settings.full&&stage==='login'&&choosing&&!$('connect').hidden&&!r.handoff&&!r.qr;
  erp?.block(checking);
  for(const portal of document.querySelectorAll('.portal')){
    portal.disabled=!!checking;
    const chosen=checking&&portal.dataset.source===pendingSource;
    portal.setAttribute('aria-busy',String(!!chosen));
    portal.querySelector('.go').firstChild.textContent=chosen?'正在检查授权… ':'连接'+names[portal.dataset.source]+' ';
  }
  $('cancelCheck').hidden=!checking;
  $('retryTools').disabled=$('resume').disabled=!!checking;
  if(checking){
    $('prepEntry').hidden=true;
    notice();
    $('selectFolder').disabled=$('resetFolder').disabled=true;
    $('intro').textContent='正在检查'+names[pendingSource]+'授权，确认有效后直接进入部门选择。';
    timer=setTimeout(()=>send('state'),350);
    return;
  }
  if(!settings.hydrated&&['ready','picking','reading','cleaning'].includes(stage))choosing=false;
  settings.hydrated=true;
  const pick=['idle','error'].includes(stage);
  const busy=['headers','login','reading','cleaning'].includes(stage);
  const done=stage==='done',confirm=stage==='ready';
  const current=done?3:confirm||['reading','cleaning'].includes(stage)?2:1;
  for(let i=1;i<4;i++){
    if(i===current)$('s'+i).setAttribute('aria-current','step');else $('s'+i).removeAttribute('aria-current');
  }
  const home=pick&&choosing,login=stage==='login';
  const canPick=!!settings.departments&&settings.pickerSources?.includes(r.selected)&&connected.includes(r.selected);
  const teams=pick&&!home&&canPick&&!manual;
  if(r.root!==settings.root||r.saveLocation?.unavailable!==settings.saveLocation?.unavailable)updateLocation(r);
  showLocation(home,pick||confirm||stage==='picking');
  $('showTeams').hidden=!canPick;
  $('teams').hidden=!teams;
  $('picking').hidden=stage!=='picking';
  if(stage!=='picking'&&pickerId)removePicker();
  document.body.classList.toggle('landing',home||login);
  $('connect').hidden=!home;$('switch').hidden=!pick||home;
  $('resume').hidden=!connected.length;
  $('steps').hidden=home||login;$('privacyFooter').hidden=home||login;
  $('cancelLogin').hidden=!login;
  $('pick').hidden=!pick||home||teams;$('busy').hidden=!busy;$('confirm').hidden=!confirm;$('done').hidden=!done;
  const departmentFlow=!!(teams||stage==='picking'||r.summary?.cleaning||(wasDept&&['reading','cleaning'].includes(stage)));
  $('flow').hidden=!departmentFlow;
  document.body.classList.toggle('workflow',departmentFlow);
  if(departmentFlow){
    $('steps').hidden=true;
    $('connectedName').textContent=names[r.selected]+'已连接';
    if(stage!=='picking'||changed)setFlowStep(teams?0:done?3:stage==='picking'?1:2);
  }
  $('close').textContent=busy?'停止本批':'结束本批';
  drawQr(login&&r.qr);
  $('authLink').hidden=!login||!r.authUrl||r.handoff==='opening'||!!r.qr;
  $('authLink').textContent=r.handoff==='client'?'客户端没弹出？手动打开官方网页 ↗':'手动打开官方网页 ↗';
  if(!$('authLink').hidden)$('authLink').href=r.authUrl;else $('authLink').removeAttribute('href');
  const intro=$('intro'),heading=$('heading');
  notice(r.hint,stage==='error');
  prep?.onStage(r,{home,teams,done});
  const erpHome=!!erp&&home&&!r.preparation?.active;
  $('erpHome').hidden=$('officeGroup').hidden=$('specialSources').hidden=!erpHome;
  if($('connect-local'))$('connect-local').hidden=!erpHome;
  document.body.classList.toggle('withErp',erpHome);
  if(home){
    const ownUser=settings.providers.feishu?.mode==='personal';
    $('personalNote').hidden=!ownUser;
    if(settings.full){
      $('personalNote').textContent='飞书个人授权用于搜索表格、核对知识库节点、列出子表、读表和文档、下载所选附件，含持续访问以自动续期。';
      $('scopeNote').textContent='已有账号可能具备编辑权限。工作台只读取你确认的资料，图片和附件由你决定是否下载。';
      $('connect-dingtalk').querySelector('small').textContent=settings.desktop?'表格 · AI 表格 · 文档':'AI 表格 · 文档';
      $('connect-wecom').querySelector('small').textContent='智能表格 · 文档';
    }
    $('feishuMode').textContent=ownUser?'个人授权 · 可续期':'多维表格';
    if(ownUser)$('connect-feishu').setAttribute('aria-describedby','personalNote');
    else $('connect-feishu').removeAttribute('aria-describedby');
    heading.textContent=erpHome?'选择数据来源':'连接办公平台';
    intro.textContent=erpHome?'有报表就直接拖入，也可以选择下方的软件。':settings.full?'选择资料所在的平台。已有授权会直接进入部门选择，首次连接请按提示授权。':'选择表格所在的平台。飞书、钉钉在客户端确认，企业微信用手机扫码。';
  }else if(teams){
    heading.textContent='选择部门';
    intro.textContent=r.selected==='dingtalk'?'点选部门后，从钉钉「我的文档」选择一份表格或文档。':'点选部门后，在这里选择一份'+sourceName(r.selected)+'。核对后一次读取全部子表并清洗。';
    const granted=r.selected!=='feishu'||r.capabilities?.browse&&r.capabilities.table&&r.capabilities.directory;
    const optional=[!r.capabilities?.wiki&&'选择知识库里的表格',!r.capabilities?.media&&'保存图片和附件原件'].filter(Boolean);
    $('needBrowse').hidden=r.selected!=='feishu'||!!granted&&!optional.length;
    $('browseHint').textContent=granted?'可直接选表。如需'+optional.join('或')+'，请补充授权。':'请先授权搜索多维表格、核对子表目录和读取表格。';
    const bound=r.preparation?.active;
    const list=bound?settings.departments.filter(d=>d.id===bound.team):settings.departments;
    if(bound){
      heading.textContent=bound.role.name+' · '+bound.spec.title;
      intro.textContent=granted?'请选择本次任务需要的表格。':'请先补充表格读取权限。';
      $('manual').hidden=true;
      if(wasLogin&&granted)setTimeout(()=>{if(ticket&&state==='idle'&&!$('teams').hidden&&$('prepWorkspace').hidden)send('pickDepartment',{department:bound.team})},0);
    }else $('manual').hidden=false;
    const paintTeams=()=>$('departmentGrid').replaceChildren(...list.map(d=>{
      const t=prep?.assignment(d);
      const b=actionButton('',()=>send('pickDepartment',{department:d.id,...(t?{assignment:{id:t.id,rev:r.preparation.rev}}:{})}));
      b.dataset.team=d.id;b.disabled=!granted;
      b.append(make('strong',d.name),make('span','→'),make('small',t?'任务 · '+t.title:bound?bound.spec.title:d.examples));
      return b;
    }));
    $('syncTasks').onchange=paintTeams;paintTeams();
    if(stage==='idle')notice();
  }else if(stage==='picking'){
    showPicker(r.picker);
  }else if(pick){
    access();
    heading.textContent=archive?'选择资料':'选择表格';
    intro.textContent=archive?'粘贴同一品牌的表格或文档链接，每行一条。表格保留原列，普通链接不会自动打开。':'同品牌的链接可以一起粘贴，每行一条。系统会按列名识别资料类型。';
    $('accountInfo').hidden=!settings.full||!r.capabilities;
    $('moreFeishu').hidden=true;
    if(r.capabilities){
      const c=r.capabilities;
      $('moreFeishu').hidden=!archive||settings.providers.feishu?.mode!=='personal'||!!(c.table&&c.media&&c.document&&c.directory);
      $('accountInfo').textContent='飞书可用范围　'+[c.directory?'子表目录':'',c.table?'表格':'',c.media?'附件下载':'',c.document?'文档正文':''].filter(Boolean).join(' · ')+
        (!c.document?'。本次没有文档正文权限。':'。')+(c.broader?' 当前账号另有其他权限，工作台不会新增、修改或删除原资料。':'');
    }
    refresh();
  }else if(busy){
    const index=r.progress?.index;
    const which=r.progress?.sheets?'子表 '+(index+1)+' / '+r.progress.sheets+(r.progress.groups>1?' · 列组 '+r.progress.group+' / '+r.progress.groups:''):index!=null?'第 '+(index+1)+(archive?' 项':' 张表'):'';
    const name=r.connection&&sourceName(r.connection);
    const info={
      login:['连接'+names[pendingSource],consentHint(r),r.qr?'等待手机确认…':r.handoff?name+' · 等待你的授权':'正在核对已有授权…'],
      headers:[archive?'正在核对资料范围':'正在识别列名','只核对子表和列信息，不读业务记录或正文。',r.progress?.directory?'正在列出文件中的子表':which+'　读取可用字段'],
      reading:[archive?'正在读取所选资料':'正在按列读取','完成全部资料后再生成本批结果。',r.progress?.attachments!=null?'正在处理附件　'+r.progress.attachments:which+'　已读取 '+(r.progress?.rows||0)+' 行'],
      cleaning:['正在本机整理','按原款号和 SKU 核对，拿不准的会留到待核清单。','生成结果文件']
    }[stage];
    heading.textContent=info[0];intro.textContent=info[1];$('progress').textContent=info[2];
    timer=setTimeout(()=>send('state'),stage==='login'?850:450);
  }else if(confirm){
    if(r.preview.archive){
      $('read').textContent='确认读取 '+r.preview.tables.length+' 项资料 →';
      heading.textContent='确认资料范围';
      intro.textContent='品牌 '+r.preview.scope+'，共 '+r.preview.tables.length+' 项。只读取勾选的列及指定文档全文，请核对款色对应。'+
        (r.preview.tables.some(t=>!t.document&&t.source!=='feishu')?'钉钉和企微会读取可见的整张子表，可能包含界面筛掉的行。':'未选的关联表不会被读取。');
      if(r.preview.file){
        const n=r.preview.tables.length,usable=r.preview.tables.filter(t=>t.fields.length).length;
        heading.textContent='核对文件内的 '+n+' 张子表';
        intro.textContent='品牌 '+r.preview.scope+'。默认已选全部支持的列。会读取账号可见的全部记录，不沿用视图筛选。'+
          (usable<n?'其中 '+(n-usable)+' 张没有可归档列，只列目录。':'');
        $('read').textContent='确认读取 '+usable+' 张子表 →';
      }
      archiveColumns(r.preview);
      if(changed)heading.focus({preventScroll:false});
      return;
    }
    heading.textContent='确认要读取的列';
    intro.textContent='品牌 '+r.preview.scope+'，共 '+r.preview.tables.length+' 张表。可在「调整列」更改类型和选列。单表最多 2 万行，整批最多 8 万行。';
    mapColumns(r.preview,retyped);
  }else if(done){
    const c=r.summary.cleaning;
    heading.textContent=c?(c.basicRows&&!c.standardRows?'资料已归档，类型待核对':
      c.basicRows||c.hold||c.skip||r.summary.issues?'部门资料已整理，仍需核对':!c.ok?'本批没有可用记录':'部门资料已清洗'):
      r.summary.archive?'资料已保存到本机':'本批整理完成';
    intro.textContent='截至 '+r.summary.day+'，共处理 '+r.summary.sheets.length+(r.summary.archive?' 项资料。':' 张表。');
    showDone(r);
  }else return finish('已结束，可关闭此页。');
  if(changed)heading.focus({preventScroll:false});
}
async function request(action,data={}){
  const res=await fetch('/local',{method:'POST',headers:{'Content-Type':'application/json','X-Office-Session':ticket},body:JSON.stringify({action,...data})});
  const obj=await res.json();
  if(res.status===403)throw Error('expired');
  if(ticket&&obj.error&&obj.saveLocation?.unavailable){
    updateLocation(obj);
    hasLocation();
    if(state==='ready')confirmReady();
  }
  return obj;
}
async function send(action,data={}){
  if(waiting||!ticket)return;
  clearTimeout(timer);waiting=true;
  try{
    const r=await request(action,data);
    if(!ticket)return;
    if(r.error){notice(r.error,true);return}
    if(r.opened){
      resetPageTimer();
      if(action==='openStudio'){
        showStudio();
        return;
      }
      if(action==='folder'){
        notice('已请系统打开结果文件夹。若窗口在后面，可按 Alt + Tab 切换。');
        if(!$('done').hidden)$('more').open=true;
        return;
      }
      notice(action==='tags'?'请在打标页按 7、8、9 选角色，空格确认。完成后保存给助手，使用同一批次合并。':'');
      return;
    }
    if(action==='close')return finish('本批已结束，可以关闭此页。');
    if(action==='init'){
      archive=!!r.full&&(!r.preview||!!r.preview.archive);
      settings={...r,authUrl:'',qr:undefined};draft=r.preset.map(item=>({...item}));saved=r.old;
      if(r.preview){
        allSheets=!!r.preview.file;
        draft=allSheets?[{source:r.preview.file.source,address:r.preview.file.address,report:'auto'}]:
          r.preview.tables.map(t=>({source:t.source,report:t.automatic?'auto':t.report||'auto',sheet:t.sheet,address:t.address,saved:t.restored,document:t.document}));
        $('brand').value=r.preview.scope;
      }
      updateLocation(r);$('prior').hidden=!saved;draw();
      const upload=async(ext,file,progress)=>{
          if(progress&&file.size>24*1024*1024)return new Promise((resolve,reject)=>{
            const xhr=new XMLHttpRequest();
            xhr.open('POST','/prep-file/'+ext);
            xhr.setRequestHeader('Content-Type','application/octet-stream');
            xhr.setRequestHeader('X-Office-Session',ticket);
            xhr.responseType='json';
            xhr.upload.onprogress=e=>{if(e.lengthComputable)progress(e.loaded,e.total)};
            xhr.onload=()=>xhr.response?resolve(xhr.response):reject(Error());
            xhr.onerror=xhr.onabort=()=>reject(Error());
            xhr.send(file);
          });
          const res=await fetch('/prep-file/'+ext,{method:'POST',headers:{'Content-Type':'application/octet-stream','X-Office-Session':ticket},body:file});
          return res.json();
      };
      if(r.erp)erp=window.mountErp({request,upload,localStudio:r.offlineStudio?localStudio:null,providers:r.erp,imports:r.imports,workbook:r.workbook,hasLocation,resetPageTimer,
        canOpen:()=>!!ticket&&!waiting&&!selectingFolder&&!$('connect').hidden,
        moveLocation:holder=>{
          const slot=$('saveLocation');slot.hidden=!holder||!settings?.saveLocation;
          if(holder)holder.append(slot);else $('teams').before(slot);
        },
        returnHome:()=>{choosing=true;$('top').hidden=false;send('state')}
      });
      if(r.preparation)prep=window.mountPrep({
        request,notice,showStudio,resetPageTimer,hasLocation,workbook:r.workbook,upload,
        moveLocation:holder=>{
          const slot=$('saveLocation');
          slot.hidden=!holder||!settings?.saveLocation;
          if(holder)holder.append(slot);else $('teams').before(slot);
        },
        returnOffice:()=>{
          manual=false;choosing=true;archive=true;preview=null;pendingSource='';
          $('archivePreview').hidden=true;$('archivePreview').replaceChildren();$('top').hidden=false;
          send('state');
        }
      });
    }
    if(action==='detect'){
      settings.providers=r.providers;settings.pickerSources=r.pickerSources;settings.departments=r.departments;
      $('retryTools').hidden=true;access();
    }
    if(action==='forget'){
      $('prior').hidden=true;saved=null;settings.old=null;
      if(draft.some(t=>t.saved)){
        draft=settings.preset.map(t=>({...t}));$('brand').value='';draw();
      }
      preview=null;mappings=[];$('columns').replaceChildren();
    }
    resetPageTimer();
    if(action==='type'&&!r.simulation){
      const {index,report}=data.change;
      draft[index].report=report;draw();
    }
    paint(r,action==='type'?data.change.index:undefined);
    if(action==='init')requestAnimationFrame(()=>{
      confirmVisible();
      if(r.erp?.some(p=>p.id==='jst'&&p.start&&p.oauth)&&!$('connect').hidden)$('connect-jst')?.click();
    });
  }catch{finish('本机连接已结束，请重新双击「openfuzhuang.cmd」。')}
  finally{waiting=false}
}
$('selectFolder').onclick=()=>changeFolder('selectFolder');
$('resetFolder').onclick=()=>changeFolder('resetFolder');
$('close').onclick=()=>send('close');
$('closeWindow').onclick=()=>{
  window.close();
  setTimeout(()=>{$('heading').textContent='本批已结束，可按 Alt + F4 关闭工作台。'},150);
};
$('cancelCheck').onclick=()=>{choosing=true;send('cancelLogin')};
// 客户端盖住连接页时浏览器可能暂停计时，切回来立即更新授权进度。
document.addEventListener('visibilitychange',()=>{
  if(document.visibilityState==='visible'&&state==='login')send('state');
});
for(const button of document.querySelectorAll('.portal'))button.onclick=()=>connect(button.dataset.source);
$('cancelLogin').onclick=()=>{choosing=true;send('cancelLogin')};
$('retryTools').onclick=()=>send('detect');
$('moreFeishu').onclick=()=>send('renewFeishuUser',{source:'feishu'});
$('grantBrowse').onclick=()=>send('renewFeishuUser',{source:'feishu'});
$('manual').onclick=()=>{manual=true;send('edit')};
$('showTeams').onclick=()=>{manual=false;send('edit')};
$('cancelPicker').onclick=()=>send('cancelPicker');
$('fullMode').onclick=()=>{archive=true;draw();send('edit')};
$('allSheets').onchange=()=>{allSheets=$('allSheets').checked;draw()};
$('reportMode').onclick=()=>{
  if(draft.some(t=>t.document))return notice('标准报表仅处理表格，请先移除文档。',true);
  archive=false;draw();send('edit');
};
$('switch').onclick=()=>{choosing=true;manual=false;send('edit')};
$('resume').onclick=()=>{choosing=false;send('edit')};
$('brand').oninput=()=>{
  if(saved&&saved.scope!==$('brand').value.trim()&&draft.some(t=>t.saved)){
    draft=draft.map(t=>t.saved?{source:t.source,report:t.report}:t);
    draw();
    notice('品牌已更改，请重新指定对应的表格。原品牌的列对应不会带到新品牌。');
  }else refresh();
};
$('add').onclick=()=>{
  if(draft.length>=settings.limits.tables)return;
  const last=draft[draft.length-1];
  draft.push({source:last.source,report:'auto'});
  draw();$('tables').lastElementChild.querySelector('input').focus();
};
$('useLast').onclick=()=>{
  draft=saved.tables.map(t=>({...t,saved:true}));
  $('brand').value=saved.scope;draw();
  notice('已填入上次的范围。请确认企业和品牌没有切换，再识别列名。');
};
$('forget').onclick=()=>send('forget');
$('headers').onclick=()=>{
  if(archive)return send('archiveHeaders',{input:{scope:$('brand').value.trim(),...(allSheets?{allSheets:true}:{}),tables:draft.map(t=>({
    source:t.source,address:t.address,sheet:allSheets||t.document?'':t.sheet||'',document:!!t.document
  }))}});
  const input={scope:$('brand').value.trim(),tables:draft.map(({source,report,address,sheet})=>({source,report,address,sheet:sheet||''}))};
  send('headers',{input,reuse:draft.some(t=>t.saved)});
};
$('back').onclick=()=>send('edit');
$('openDir').onclick=()=>send('folder');
$('openBook').onclick=()=>archiveDone?openReport('read'):send('workbook');
$('copyFolder').onclick=async()=>{
  const folder=$('folder');
  if(state!=='done'||!folder.textContent||!ticket)return;
  try{
    await navigator.clipboard.writeText(folder.textContent);
    notice('文件夹路径已复制，可粘贴到资源管理器地址栏。');
  }catch{
    const range=document.createRange();range.selectNodeContents(folder);
    window.getSelection().removeAllRanges();window.getSelection().addRange(range);
    notice('路径已选中，请按 Ctrl + C 复制。');
  }
};
$('openTags').onclick=()=>send('tags');
$('accept').onchange=confirmReady;
$('download').onchange=()=>{$('accept').checked=false;confirmReady()};
$('read').onclick=()=>{
  if($('read').disabled||!hasLocation())return;
  $('read').disabled=true;
  if(preview.archive){
    const maps=preview.file?mappings.map((m,i)=>m.columns.length===preview.tables[i].fields.length?{...m,columns:'all'}:m):mappings;
    return send('archiveRead',{approval:{id:preview.id,maps,confirm:$('accept').checked,download:$('download').checked,...(preview.file?{allSheets:true}:{})}});
  }
  send('read',{approval:{id:preview.id,maps:mappings,confirm:$('accept').checked,remember:$('remember').checked}});
};
if(ticket)send('init');else finish('请双击「openfuzhuang.cmd」启动，旧网页地址无法重新连接。');
})();
