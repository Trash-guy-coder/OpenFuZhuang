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
function refresh(){
  $('headers').disabled=!/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test($('brand').value.trim())||
    draft.some(t=>!settings.providers[t.source].installed||!t.address||(t.source==='wecom'&&!t.sheet)||
      (t.source==='dingtalk'&&!t.sheet&&!/[\?&](tableId|sheetId)=/.test(t.address)));
  $('add').disabled=draft.length>=settings.limits.tables;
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
    head.append(make('span','表 '+String(i+1).padStart(2,'0')));
    if(draft.length>1)head.append(actionButton('移除',()=>{draft.splice(i,1);draw()},'text'));
    const form=make('div',undefined,'form'+(t.source==='feishu'?'':' split'));
    form.append(select('平台',Object.entries(settings.providers).map(([id,p])=>[id,p.name]),t.source,s=>{
      draft[i]={source:s,report:t.report};draw();
    }),select('资料类型',settings.reports.map(r=>[r.id,r.name]),t.report,k=>{t.report=k;t.saved=null;draw()}));
    const f=t.source==='feishu',w=t.source==='wecom';
    form.append(input(f?'多维表格视图链接':w?'智能表格链接或文档 ID':'Base ID 或原表链接',t.address,f?'粘贴含 table 和 view 的链接':w?'粘贴智能表格链接':'填写原表的 Base ID',x=>{
      t.address=x;t.saved=null;refresh()}));
    if(!f)form.append(input(w?'子表名称':'数据表 ID',t.sheet,w?'例如 退回验货':'tableId',v=>{t.sheet=v;t.saved=null;refresh()},160));
    const hint=f?'只取这个视图的记录。请确认视图和权限。':w?'按子表名称读取当前账号可见的记录。界面筛选条件不会带入。':'按当前钉钉账号读取子表。请用原表，勿用快捷方式。界面筛选条件不会带入。';
    wrap.append(head,form,make('p',hint,'meta'));
    list.append(wrap);
  });
  access();refresh();
}
function confirmReady(){
  const ready=preview.tables.map((t,i)=>{
    const spec=report(t.report),map=mappings[i],values=Object.values(map);
    const ok=spec.required.every(k=>map[k])&&(!spec.oneOf.length||spec.oneOf.some(k=>map[k]));
    const unique=new Set(values).size===values.length;
    const q=$('sheet'+i);
    for(const el of q.querySelectorAll('select')){
      const key=el.dataset.key;
      const missing=!el.value&&(spec.required.includes(key)||spec.oneOf.includes(key)&&!spec.oneOf.some(k=>map[k]));
      el.classList.toggle('empty',!!(missing||el.value&&values.filter(n=>n===el.value).length>1));
    }
    q.querySelector('.check').textContent=!ok?'补选必需的列'+(spec.oneOf.length?'。款号和开发号至少选择一项':''):!unique?'同一列不能重复使用':'将读取 '+values.length+' 列';
    const details=q.querySelector('details');
    if(!ok||!unique)details.open=true;
    const labels=Object.entries(map).map(([key,name])=>key===name?key:name+' → '+key);
    q.querySelector('.fields').textContent=labels.length?labels.join('　·　'):'尚未选择列';
    return ok&&unique;
  }).every(Boolean);
  $('read').disabled=!ready||!$('accept').checked;
}
function mapColumns(p){
  preview=p;mappings=[];$('columns').replaceChildren();
  $('accept').checked=false;$('remember').checked=false;
  p.tables.forEach((t,i)=>{
    const spec=report(t.report);
    const section=make('div',undefined,'sheet');section.id='sheet'+i;
    const heading=make('div',undefined,'subhead');
    heading.append(make('h2',spec.name),make('span','','check'));
    const space=make('div',undefined,'mapping');
    const prior=demo?null:draft[i]?.saved;
    const map=mappings[i]={};
    for(const k of [...spec.required,...spec.optional]){
      const v=(prior?prior[k]:t.proposed[k])||'',required=spec.required.includes(k);
      if(v&&t.columns.includes(v))map[k]=v;
      const label=select(k+(required?' *':spec.oneOf.includes(k)?'（二选一）':''),[['',required?'请选择原表列':'不取这一列'],...t.columns.map(c=>[c,c])],map[k]||'',value=>{
        if(value)map[k]=value;else delete map[k];
        $('accept').checked=demo;confirmReady();
      });
      label.querySelector('select').dataset.key=k;
      if(required)label.classList.add('required');
      space.append(label);
    }
    const details=make('details');
    details.append(make('summary','调整列'),space);
    section.append(heading,make('div',sourceName(t.source)+'　'+t.address+(t.sheet?'　/　'+t.sheet:''),'meta'),
      make('div',t.source==='feishu'?'范围为指定视图。':'范围为账号可见的整张子表，含界面已筛掉的行。','meta'),make('div','','fields'),details);
    if(prior&&Object.entries(prior).some(([k,n])=>map[k]!==n))section.append(make('p','上次使用的列已变化，请对照检查。','meta'));
    $('columns').append(section);
  });
  $('remember').parentElement.hidden=demo;
  $('accept').parentElement.hidden=demo;
  $('accept').checked=demo;
  $('read').textContent=(demo?'模拟整理 ':'确认读取 ')+p.tables.length+' 张表 →';
  confirmReady();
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
  $('binding').textContent='需要配款的记录中，已配 '+v.bound+' 条，未配 '+v.unbound+' 条。'+(v.roles?'还有 '+v.roles+' 款需要商品负责人补角色。':'');
  $('todo').textContent=(v.demo?'模拟验货有一条“实检 4 件、可复架 5 件”，特意留给你核对。':'')+'在「整理结果」里查看 common.zip 和待核清单。也可将本批的核对 JSON 一起拖入工作台。';
  $('folder').textContent=r.folder;
  if(r.remembered===false)notice('本批已完成，选表范围未保存。',true);
}
function finish(message){
  clearTimeout(timer);clearTimeout(idleTimer);ticket='';
  try{sessionStorage.removeItem('office')}catch{}
  for(const n of ['pick','confirm','busy','done','demo','close','notice','intro'])$(n).hidden=true;
  $('authLink').removeAttribute('href');
  for(const n of ['tables','columns','sheets','folder','access','root'])$(n).replaceChildren();
  $('brand').value='';settings=draft=preview=mappings=saved=null;
  $('heading').textContent=message;
}
function paint(r){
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
    intro.textContent='把同一品牌的表放在一起。登录所用平台，选好列，一次读完。';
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
    intro.textContent='品牌 '+r.preview.scope+'，共 '+r.preview.tables.length+' 张表。有疑问可点「调整列」。单表最多 2 万行，整批最多 8 万行。';
    mapColumns(r.preview);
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
    if(action==='folder')return;
    if(action==='close')return finish('本批已结束，可以关闭此页。');
    if(action==='init'){
      settings=r;draft=r.preset.map(item=>({...item}));saved=r.old;
      if(r.preview&&!r.simulation){
        draft=r.preview.tables.map(({source,report,sheet,address})=>({source,report,sheet,address}));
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
    paint(r);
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
  draft.push({source:last.source,report:settings.reports.find(s=>!draft.some(t=>t.report===s.id))?.id||'B02'});
  draw();$('tables').lastElementChild.querySelector('select').focus();
};
$('useLast').onclick=()=>{
  draft=saved.tables.map((t,i)=>({...t,saved:saved.maps[i]}));
  $('brand').value=saved.scope;draw();
  notice('已填入上次的范围。请确认企业和品牌没有切换，再识别列名。');
};
$('forget').onclick=()=>send('forget');
$('headers').onclick=()=>{
  demo=false;
  const input={scope:$('brand').value.trim(),tables:draft.map(({source,report,address,sheet})=>({source,report,address,sheet:sheet||''}))};
  send('headers',{input});
};
$('back').onclick=()=>send('edit');
$('openDir').onclick=()=>send('folder');
$('accept').onchange=confirmReady;
$('read').onclick=()=>{
  if($('read').disabled)return;
  $('read').disabled=true;
  send('read',{approval:{id:preview.id,maps:mappings,confirm:$('accept').checked,remember:$('remember').checked}});
};
if(ticket)send('init');else finish('请从本机助手重新打开取数页。');
})();
