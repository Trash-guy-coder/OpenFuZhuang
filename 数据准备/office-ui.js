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
let settings,draft=[],saved,preview,mappings=[],timer,idleTimer,waiting=false,state='',demo=false;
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
  if(/(^|\.)feishu\.cn$/.test(url.hostname)&&/^\/base\/[A-Za-z0-9]+\/?$/.test(url.pathname))return 'feishu';
  if(url.hostname==='alidocs.dingtalk.com')return 'dingtalk';
  if(url.hostname==='doc.weixin.qq.com'&&/^\/smartsheet\/[a-zA-Z0-9_-]+\/?$/.test(url.pathname))return 'wecom';
}
function requiredStep(t){
  const {source:s,address:a,sheet}=t;
  if(!a)return '请粘贴表格链接或填写编号';
  if(s==='feishu'||a.includes('/')||a.includes(':')){
    if(sourceOf(a)!==s)return '请核对平台和链接，支持飞书 /base/、钉钉原表和企微智能表格';
    const q=new URL(a).searchParams;
    if(s==='feishu'&&(!q.get('table')||!q.get('view')))return '请从要读取的飞书视图复制含 table 和 view 的链接';
    if(s==='dingtalk'&&!sheet&&!q.get('tableId')&&!q.get('sheetId'))return '请补充钉钉数据表 ID';
  }else if(s==='dingtalk'&&!sheet)return '请填写钉钉数据表 ID';
  if(s==='wecom'&&!sheet)return '请填写企微中实际显示的子表名称';
  if(!settings.providers[s].installed)return '请先按下方说明安装所需的官方工具';
}
function refresh(){
  const brand=$('brand').value.trim(),i=draft.findIndex(t=>requiredStep(t));
  const reason=!/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(brand)?'请填写字母开头的品牌代号':
    i>=0?'表 '+(i+1)+' · '+requiredStep(draft[i]):'只看列名和字段类型。核对后才读取记录。';
  $('firstStep').textContent=reason;
  $('headers').disabled=i>=0||!/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(brand);
  $('add').disabled=draft.length>=settings.limits.tables;
}
function pasteList(event,i){
  const text=event.clipboardData?.getData('text/plain')?.trim()||'';
  if(!/[\r\n]/.test(text)&&text.length<=2048)return;
  event.preventDefault();
  const links=text.split(/\r\n?|\n/).map(s=>s.trim()).filter(Boolean);
  if(links.length+draft.length-1>settings.limits.tables)return notice('这批超过 8 张表，请分批粘贴。原来的选表已保留。',true);
  if(links.some(s=>s.length>2048||/\s/.test(s)||!sourceOf(s)))
    return notice('未添加。请每行只放一条完整的办公表格链接，不要带标题或口令。',true);
  if(draft[i].address&&event.target.selectionEnd-event.target.selectionStart!==event.target.value.length)
    return notice('请添加一张空表再粘贴，或先选中整条旧链接。',true);
  const extra=links.map(address=>({address,source:sourceOf(address),report:'auto'}));
  if(extra[0].source===draft[i].source)extra[0].report=draft[i].report;
  draft.splice(i,1,...extra);
  draw();
  notice('已填入 '+links.length+' 张表。请核对平台，补齐子表信息后再识别。');
  $('tables').children[i].querySelector('input').focus();
}
function access(){
  $('access').replaceChildren();
  for(const source of new Set(draft.map(t=>t.source))){
    const p=settings.providers[source],box=make('div',undefined,'service');
    const left=make('div');
    left.append(make('strong',p.cli+(p.installed?' 已找到':' 尚未安装')));
    const line=make('div',undefined,'setting');
    if(p.installed){
      left.append(make('small','已登录可直接识别。'+p.help));
      const login=actionButton(source==='wecom'?'企微扫码授权 ↗':source==='dingtalk'?'钉钉登录 ↗':'飞书登录 ↗',()=>send('login',{source}));
      line.append(left,login);
    }else{
      const more=make('details');
      const copy=actionButton('复制安装命令',async()=>{
        try{await navigator.clipboard.writeText(p.install);copy.textContent='已复制'}
        catch{copy.textContent='请手动复制上方命令'}
      },'text');
      const retry=actionButton('已安装，重新检测',()=>send('detect'));
      more.append(make('summary','首次接入方式'),make('p','仅需在使用助手的电脑上安装一次。由本机负责人核实后在终端运行。'),make('code',p.install),make('br'),copy,
        make('p',p.help+' 检测不到时，请重启助手或本机取数程序。'),retry);
      left.append(make('small','此平台的官方工具是独立安装项，可先用模拟表体验。'));
      line.append(left,more);
    }
    box.append(line);$('access').append(box);
  }
}
function draw(){
  const list=$('tables');
  list.replaceChildren();
  draft.forEach((t,i)=>{
    const wrap=make('div',undefined,'slot'),head=make('div',undefined,'subhead');
    head.append(make('span','表 '+String(i+1).padStart(2,'0')+(report(t.report)?'　'+report(t.report).name:'')));
    if(draft.length>1)head.append(actionButton('移除',()=>{draft.splice(i,1);draw()},'text'));
    const form=make('div',undefined,'form'+(t.source==='feishu'?'':' split'));
    form.append(select('平台',Object.entries(settings.providers).map(([id,p])=>[id,p.name]),t.source,s=>{
      draft[i]={source:s,report:'auto'};draw();
      list.children[i].querySelector('input').focus();
    }));
    const f=t.source==='feishu',w=t.source==='wecom';
    const box=input(f?'表格链接':w?'智能表格链接或文档 ID':'Base ID 或原表链接',t.address,f?'粘贴飞书、钉钉或企微链接，可一次粘贴多行':w?'粘贴智能表格链接':'填写原表的 Base ID 或链接',x=>{
      const detected=sourceOf(x);
      if(detected&&detected!==t.source){
        draft[i]={source:detected,report:'auto',address:x};
        draw();list.children[i].querySelector('input').focus();notice('已识别为'+sourceName(detected)+'，请核对表格范围。');
        return;
      }
      t.address=x;
      if(t.saved){t.saved=false;t.report='auto';t.sheet='';draw();list.children[i].querySelector('input').focus()}
      refresh();
    });
    box.querySelector('input').onpaste=event=>pasteList(event,i);
    form.append(box);
    if(!f)form.append(input(w?'子表名称':'数据表 ID',t.sheet,w?'例如 退回验货':'链接内已含可省略',v=>{t.sheet=v;refresh()},160));
    const hint=f?'只取这个视图的记录。请确认视图和权限。':w?'按子表名称读取当前账号可见的记录。界面筛选条件不会带入。':'按当前钉钉账号读取子表。请用原表，勿用快捷方式。界面筛选条件不会带入。';
    wrap.append(head,form,make('p',hint,'meta'));
    list.append(wrap);
  });
  access();refresh();
}
function confirmReady(){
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
        $('accept').checked=demo;confirmReady();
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
  $('remember').parentElement.hidden=demo;
  $('accept').parentElement.hidden=demo;
  $('accept').checked=demo;
  $('read').textContent=(demo?'模拟整理 ':'确认读取 ')+p.tables.length+' 张表 →';
  confirmReady();
  if(changed!=null){
    const target=$('sheet'+changed);
    target.tabIndex=-1;target.focus({preventScroll:true});target.scrollIntoView({block:'nearest'});
  }
}
function showDone(r){
  const v=r.summary;
  $('totals').replaceChildren();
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
  clearTimeout(timer);clearTimeout(idleTimer);ticket='';
  try{sessionStorage.removeItem('office')}catch{}
  for(const n of ['pick','confirm','busy','done','demo','close','notice','intro'])$(n).hidden=true;
  $('authLink').removeAttribute('href');
  for(const n of ['tables','columns','sheets','folder','access','root','issues','binding','todo','totals'])$(n).replaceChildren();
  $('brand').value='';settings=draft=preview=mappings=saved=null;
  $('heading').textContent=message;
}
function paint(r,retyped){
  const stage=r.state,changed=stage!==state;
  state=stage;demo=r.simulation;
  const pick=['idle','error'].includes(stage);
  const busy=['headers','login','reading','cleaning'].includes(stage);
  const done=stage==='done',confirm=stage==='ready';
  const current=done?3:confirm||['reading','cleaning'].includes(stage)?2:1;
  for(let i=1;i<4;i++){
    if(i===current)$('s'+i).setAttribute('aria-current','step');else $('s'+i).removeAttribute('aria-current');
  }
  $('pick').hidden=!pick;$('demo').hidden=!pick;$('busy').hidden=!busy;$('confirm').hidden=!confirm;$('done').hidden=!done;
  $('close').textContent=busy?'停止本批':'结束本批';
  $('authLink').hidden=!r.authUrl;
  if(r.authUrl)$('authLink').href=r.authUrl;else $('authLink').removeAttribute('href');
  const intro=$('intro'),heading=$('heading');
  notice(r.hint,stage==='error');
  if(pick){
    heading.textContent='连接办公表格';
    intro.textContent='同品牌的链接可以一起粘贴，每行一条。系统会按列名识别资料类型。';
    refresh();
  }else if(busy){
    const index=r.progress?.index;
    const which=index!=null?'第 '+(index+1)+' 张表':'';
    const name=r.connection&&sourceName(r.connection);
    const info={
      login:['在平台完成授权','请确认当前账号和企业。登录信息由官方工具管理。',name+' · 正在等待授权'],
      headers:['正在识别列名','只取列信息，不读业务记录。',which+'　读取可用字段'],
      reading:[demo?'模拟读取三张表':'正在按列读取','完成全部表格后再生成本批结果。',which+'　已读取 '+(r.progress?.rows||0)+' 行'],
      cleaning:['正在本机整理','按原款号和 SKU 核对，拿不准的会留到待核清单。','生成结果文件']
    }[stage];
    heading.textContent=info[0];intro.textContent=info[1];$('progress').textContent=info[2];
    timer=setTimeout(()=>send('state'),stage==='login'?850:450);
  }else if(confirm){
    heading.textContent=demo?'模拟确认三张表':'确认要读取的列';
    if(demo)notice('虚构演练，全程不登录办公平台。下方是已识别的对应关系，可展开调整。');
    intro.textContent='品牌 '+r.preview.scope+'，共 '+r.preview.tables.length+' 张表。可在「调整列」更改类型和选列。单表最多 2 万行，整批最多 8 万行。';
    mapColumns(r.preview,retyped);
  }else if(done){
    heading.textContent=r.summary.demo?'模拟整理完成':'本批整理完成';
    intro.textContent=(r.summary.demo?'本次使用虚构资料，没有连接真实账号。':'')+'截至 '+r.summary.day+'，共处理 '+r.summary.sheets.length+' 张表。';
    showDone(r);
  }else return finish('已结束，可关闭此页。');
  if(changed)heading.focus({preventScroll:false});
}
async function request(action,data={}){
  const res=await fetch('/local',{method:'POST',headers:{'Content-Type':'application/json','X-Office-Session':ticket},body:JSON.stringify({action,...data})});
  const obj=await res.json();
  if(res.status===403)throw Error('expired');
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
      clearTimeout(idleTimer);
      idleTimer=setTimeout(()=>finish('本次确认已过期，请重新打开取数页。'),settings.limits.ttl);
      notice(action==='tags'?'请在打标页按 7、8、9 选角色，空格确认。完成后保存给助手，使用同一批次合并。':'');
      return;
    }
    if(action==='close')return finish('本批已结束，可以关闭此页。');
    if(action==='init'){
      settings=r;draft=r.preset.map(item=>({...item}));saved=r.old;
      if(r.preview&&!r.simulation){
        draft=r.preview.tables.map(t=>({source:t.source,report:t.automatic?'auto':t.report,sheet:t.sheet,address:t.address,saved:t.restored}));
        $('brand').value=r.preview.scope;
      }
      $('root').textContent=r.root;$('prior').hidden=!saved;draw();
    }
    if(action==='detect'){
      settings.providers=r.providers;access();
    }
    if(action==='forget'){
      $('prior').hidden=true;saved=null;settings.old=null;
      if(draft.some(t=>t.saved)){
        draft=settings.preset.map(t=>({...t}));$('brand').value='';draw();
      }
      preview=null;mappings=[];$('columns').replaceChildren();
    }
    clearTimeout(idleTimer);
    idleTimer=setTimeout(()=>finish('本次确认已过期，请重新打开取数页。'),settings.limits.ttl);
    if(action==='type'&&!r.simulation){
      const {index,report}=data.change;
      draft[index].report=report;draw();
    }
    paint(r,action==='type'?data.change.index:undefined);
  }catch{finish('本机连接已结束，请重新打开取数页。')}
  finally{waiting=false}
}
$('close').onclick=()=>send('close');
$('demo').onclick=()=>{demo=true;send('demo')};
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
  demo=false;
  const input={scope:$('brand').value.trim(),tables:draft.map(({source,report,address,sheet})=>({source,report,address,sheet:sheet||''}))};
  send('headers',{input,reuse:draft.some(t=>t.saved)});
};
$('back').onclick=()=>send('edit');
$('openDir').onclick=()=>send('folder');
$('openBook').onclick=()=>send('workbook');
$('openTags').onclick=()=>send('tags');
$('accept').onchange=confirmReady;
$('read').onclick=()=>{
  if($('read').disabled)return;
  $('read').disabled=true;
  send('read',{approval:{id:preview.id,maps:mappings,confirm:$('accept').checked,remember:$('remember').checked}});
};
if(ticket)send('init');else finish('请从本机助手重新打开取数页。');
})();
