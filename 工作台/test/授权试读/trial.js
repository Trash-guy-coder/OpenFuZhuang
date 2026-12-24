'use strict';
(()=>{
const $=id=>document.getElementById(id);
const make=(tag,text)=>{const n=document.createElement(tag);n.textContent=text;return n};
const names={feishu:'飞书',dingtalk:'钉钉',wecom:'企业微信'};
let ids=Object.keys(names);
const help={
  feishu:{
    type:'多维表格',entry:'目标视图链接',placeholder:'粘贴含 table 和 view 的原表链接',
    tip:'使用无筛选的原表视图。请从多维表格直接复制链接，知识库 /wiki/ 地址不能定位到试读视图。',
    login:'只检查已配置的只读权限，不触发智能体注册。可直接选试读表，每次都会核对权限。',
    setup:'请管理员为专用应用仅开通读取字段、查询记录两项权限，并仅共享目标表的阅读权。没有合适授权时，请用飞书导出的本机文件。'
  },
  dingtalk:{
    type:'AI 表格',entry:'Base ID 或原表链接',placeholder:'填写 Base ID 或钉钉原表链接',
    tip:'请使用原表。将读取该账号可见的整张子表，包括界面筛掉的行。链接中已含表 ID 时右侧可留空。',
    login:'已有授权可直接到第 3 步。本人在浏览器选择正确组织，检查授权范围。',
    setup:'若企业未开放钉钉 CLI，请由管理员核实并开通。未获批前不要扩大权限或改用个人资料。'
  },
  wecom:{
    type:'智能表格',entry:'智能表格链接或文档 ID',placeholder:'填写企微智能表格链接或文档 ID',
    tip:'链接中应有 /smartsheet/。按子表名读取机器人可见的记录，包括界面筛掉的行。',
    login:'使用企业微信扫码绑定机器人。已有绑定时仅检查状态，不覆盖绑定。',
    setup:'请管理员核对机器人归属、可用范围和试读表的访问权。不要使用个人微信，也不要把机器人密钥交给助手。'
  }
};
const messages={
  request:'本次操作无效，请返回重试。',busy:'有操作正在进行，请稍候。',
  missing:'没有检测到官方工具。请先完成安装并重新检测。',
  login:'授权尚未完成。请在官方页面核对组织、应用权限或机器人配置，再重试。',
  appCredentials:'飞书未接受应用凭据。请管理员在本机核对应用、最新密钥和认证方式，再重新启动。请勿在聊天中发送凭据。',
  appDisabled:'请管理员核对应用是否已在当前企业发布、安装并启用。',
  appScopes:'请核对已发布版本的应用身份是否开通读取字段、查询记录两项权限。无需增加写权限。',
  alreadyBound:'已有企业微信机器人绑定，未再次发起扫码。请核对所属企业。',
  loginFinished:'官方登录步骤已结束。请核对当前企业和账号，继续验证试读表。',
  location:'请核对平台、原表地址和子表信息。不要填分享口令、登录链接或凭据。',
  access:'未能取得列名。请核对网络、登录状态、表格是否已共享给当前身份，以及应用或机器人权限。',
  columns:'未得到可核对的普通字段。请检查表格可见范围和字段格式。',
  wecomStatus:'无法确认企微绑定状态，已停止。请检查官方工具及网络。',
  wecomUnbound:'尚未检测到企微绑定。请由本人完成扫码授权。',
  wrongTable:'列名或试读标记不符，未请求记录。请导入这份工具生成的试读表，保留全部六列的原始列名。',
  expired:'本次列名确认已过期，请重新检查列名。',approval:'确认已失效，请重新核对表格和列名。',
  changed:'字段、权限或返回格式有变化。已停止，请重新检查列名。',
  pagination:'分页结果不完整。请核对记录总数、权限和工具版本，避免试读时修改表格。',
  count:'未完整读到 101 行。请检查导入范围、空行、视图筛选和账号可见行数。',
  content:'试读内容不一致。请保留原编号、题头、时间精度及预设的验货异常。建议重新导入原始试读表。',
  format:'遇到不支持的单元格。请将编号、时间和文字按原样导入为文本，数量使用普通数字。',
  read:'试读未完成。请核实记录查询权限、网络和平台提示，稍后重试。',
  joint:'三张表均已核对，合并配款结果尚未通过。请保留测试摘要，勿用作业务验收。',
  stillReadable:'仍能读取这张表的列名。本次未请求记录，请管理员核对授权范围和生效时间。',
  probeUnknown:'未能再次获取列名。请本人在平台核实是否明确拒绝访问，网络、登录和表格状态也可能导致失败。'
};
let active='feishu',latest,requesting=false,timer,expiry,ended=false;
let ticket=location.hash.slice(1);
try{
  if(ticket){sessionStorage.setItem('ofz_trial',ticket);history.replaceState(null,'','/')}
  else ticket=sessionStorage.getItem('ofz_trial')||'';
}catch{}
function saveFile(name,content,type){
  const a=document.createElement('a'),url=URL.createObjectURL(new Blob([content],{type}));
  a.href=url;a.download=name;document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function clearInputs(){
  for(const id of ['address','sheet'])$(id).value='';
  for(const id of ['identity','agree'])$(id).checked=false;
  $('setup').open=false;$('checkAgain').open=false;
  $('previewAddress').textContent='';$('fields').replaceChildren();
}
function end(){
  ended=true;clearTimeout(timer);clearTimeout(expiry);ticket='';latest=null;
  try{sessionStorage.removeItem('ofz_trial')}catch{}
  clearInputs();
  $('authLink').removeAttribute('href');
  for(const id of ['pick','busy','confirm','done','notice','save','sources','close'])$(id).hidden=true;
  $('title').textContent='试读已关闭';
  $('intro').textContent='如需继续，请在电脑上重新打开试读工具。平台授权由本人在对应平台管理。';
}
function alertText(text,warn=true){
  $('notice').textContent=text||'';$('notice').hidden=!text;
  $('notice').classList.toggle('warn',warn);
}
function refresh(){
  const s=active,app=latest?.platforms[s];
  const addr=$('address').value.trim(),tab=$('sheet').value.trim();
  const sub=s==='wecom'||(s==='dingtalk'&&!/[?&](tableId|sheetId)=[a-zA-Z0-9_-]+/.test(addr));
  $('headers').disabled=requesting||!app?.installed||!addr||(sub&&!tab)||!$('identity').checked;
  $('read').disabled=requesting||!$('agree').checked||!latest?.preview;
}
function prepareForm(){
  const app=latest.platforms[active],guide=help[active];
  $('upload').textContent='把「'+app.title+'」导入'+guide.type;
  $('uploadHelp').textContent='请在测试空间新建独立表，导入本包的 101 行 Excel。首行设为列名，保留试读标记和文本编号。';
  $('account').textContent=names[active]+(app.installed?' · 已找到 '+app.cli:' · 尚未找到 '+app.cli);
  $('loginHelp').textContent=guide.login;$('details').textContent=guide.setup;
  $('install').hidden=app.installed;$('detect').hidden=app.installed;
  $('installCmd').textContent=app.install;$('login').hidden=!app.installed;
  $('login').textContent=active==='feishu'?'检查只读权限':active==='wecom'?'检查绑定或扫码 ↗':names[active]+'登录 ↗';
  if(!app.installed)$('setup').open=true;
  $('addressLabel').textContent=guide.entry;$('address').placeholder=guide.placeholder;
  $('sheetInput').hidden=active==='feishu';$('form').classList.toggle('split',active!=='feishu');
  $('sheetLabel').textContent=active==='wecom'?'子表名称':'数据表 ID';
  $('sheet').placeholder=active==='wecom'?'填入页面上的实际名称':'链接已含 ID 可留空';
  $('where').textContent=guide.tip;
  refresh();
}
function stageName(v){
  if(v.permission==='inconclusive')return '权限待核实';
  if(v.permission==='columnsStillReadable')return '列仍可读';
  if(v.rows==='matched')return '101 行已核对';
  if(v.rows==='unconfirmed'||v.header==='unconfirmed'||v.login==='unconfirmed')return '待复查';
  if(v.header==='matched')return '列名已核对';
  if(['completed','existing'].includes(v.login))return '待试读';
  return '未测试';
}
function choose(s,retry=false){
  clearInputs();active=s;
  const showResult=!retry&&latest.results[s].rows==='matched';
  render({...latest,source:s,reason:'',stage:showResult?'done':'idle'},true);
  $('title').focus();
}
function render(data,selecting=false){
  const previous=latest?.stage;latest=data;
  ids=Object.keys(data.platforms);
  if(!ids.includes(active))active=ids[0];
  $('sources').classList.toggle('single',ids.length===1);
  const busy=['login','headers','reading','probe'].includes(data.stage);
  const ready=data.stage==='ready',appSource=data.source;
  if((busy||ready||!selecting&&appSource)&&appSource)active=appSource;
  const row=data.results[active],done=data.stage==='done'&&row.rows==='matched';
  const pick=!busy&&!ready&&!done;
  $('simulation').hidden=!data.simulated;
  $('sources').replaceChildren();
  for(const s of ids){
    const b=make('button',''),v=data.results[s];
    b.append(make('strong',names[s]),make('span',stageName(v)));b.id='select-'+s;
    b.setAttribute('aria-pressed',String(active===s));
    b.disabled=busy||ready||requesting;
    if(v.rows==='matched'&&v.permission==='untested')b.lastElementChild.className='matched';
    b.onclick=()=>choose(s);$('sources').append(b);
  }
  $('save').hidden=busy||ready||!ids.some(s=>Object.entries(data.results[s]).some(([k,v])=>k!=='mode'&&v!=='untested'));
  $('pick').hidden=!pick;$('confirm').hidden=!ready;$('busy').hidden=!busy;$('done').hidden=!done;
  $('authLink').hidden=!data.link;
  if(data.link)$('authLink').href=data.link;else $('authLink').removeAttribute('href');
  const readonly=active==='feishu'&&!data.simulated;
  const msg=readonly&&data.reason==='loginFinished'?'只读权限核验通过，尚未读表。':readonly&&data.reason==='login'?'未取得仅含两项权限的只读连接。未申请新授权，请改用本机文件或让管理员核对设置。':messages[data.reason];
  alertText(selecting?'':msg,data.stage==='error'||['stillReadable','probeUnknown','joint'].includes(data.reason));
  if(pick){
    $('title').textContent=ids.length===1?names[active]+'授权试读':'先试一张表';
    $('intro').textContent=data.simulated?'当前仅用于本机模拟，未调用官方平台。':row.mode==='app'?
      '当前使用企业只读应用。请先检查两项权限，再选择单独共享给该应用的虚构试读表。':ids.length===1?
      '用你的账号读取 101 行虚构表。由本人完成登录和选表确认。':'选一家即可。用真实账号读取虚构数据，三家都通过后自动核对配款。';
    prepareForm();
  }else if(busy){
    $('title').textContent=({login:readonly?'检查飞书只读权限':'请本人在官方页面授权',headers:'正在核对列名',reading:'正在核对试读内容',probe:'正在复查列权限'})[data.stage];
    $('intro').textContent=data.stage==='login'?'核对企业与授权范围。无需把二维码、验证码或授权地址发给助手。':'仅处理本次指定的试读表。';
    $('progress').textContent=names[active]+' · '+(data.progress?'已读 '+data.progress.read+' 行，'+data.progress.pages+' 页':'请稍候');
    clearTimeout(timer);timer=setTimeout(()=>send('state'),450);
  }else if(ready){
    const v=data.preview;
    $('title').textContent='确认读取这六列';
    $('intro').textContent='试读标记已匹配，尚未读取记录。请确认没有选到真实业务表。';
    $('previewTitle').textContent=names[active]+' · '+data.platforms[active].title;
    $('previewAddress').textContent=v.address+(v.tab?' / '+v.tab:'');
    $('fields').replaceChildren(...v.columns.map((name,i)=>{
      const item=make('li',name);item.prepend(make('span',String(i+1).padStart(2,'0')));return item;
    }));
    $('agree').checked=false;refresh();
  }else{
    clearInputs();
    const checked=row.permission!=='untested';
    $('title').textContent=names[active]+(checked?'列权限复查':'试读通过');
    $('intro').textContent=checked?'下方为此前成功试读的结果。权限复查只请求列名，不判定撤权是否成功。':
      '试读内容已逐行核对。通过只适用于所选测试表，其他表的权限需要单独验证。';
    if(checked&&!data.reason)alertText(row.permission==='columnsStillReadable'?messages.stillReadable:messages.probeUnknown);
    $('stats').replaceChildren();
    for(const [key,label] of [['read','读入行数'],['pages','返回页数'],['kept','可用行数'],['held','预设待核']]){
      const el=make('div',label);el.prepend(make('b',row[key]));$('stats').append(el);
    }
    $('outcome').textContent=({feishu:'101 款中已有 100 款角色，OFZ101 故意留空。',dingtalk:'101 条评审的时间、结论和通过或未通过的原话均已核对。',wecom:'QC101 故意设置实检 4 件、可复架 5 件。发现这条异常才算通过。'})[active];
    const c=data.combined;
    $('combined').hidden=!c;
    $('combined').textContent=c?'三表合并通过　'+c.read+' 行读入，'+c.kept+' 行可用，'+c.held+' 行待核。'+c.bound+' 条已配款，'+c.unbound+' 条未配款。':'';
    const next=ids.find(s=>data.results[s].rows!=='matched');
    $('next').hidden=!next;
    if(next){$('next').textContent='继续测'+names[next]+' →';$('next').onclick=()=>choose(next)}
    $('probe').textContent='只复查'+names[active]+'原表列权限';
  }
  if(previous!==data.stage&&!busy)$('title').focus();
}
async function send(action,body={}){
  if(ended||requesting)return;
  requesting=true;refresh();
  try{
    const response=await fetch('/local',{method:'POST',credentials:'omit',cache:'no-store',
      headers:{'Content-Type':'application/json','X-Office-Session':ticket},body:JSON.stringify({action,...body})});
    if(!response.ok)return end();
    const r=await response.json();
    requesting=false;
    if(r.error){alertText(messages[r.error]||messages.request);return}
    if(r.closed)return end();
    if(action==='download'){
      const raw=Uint8Array.from(atob(r.bytes),c=>c.charCodeAt(0));
      saveFile(r.filename,raw,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      alertText('已准备试读表。请在测试空间导入，保留六列原始列名。',false);
      return;
    }
    if(action==='summary'){
      saveFile(r.simulated?'模拟试读摘要.json':'授权试读摘要.json',JSON.stringify(r,null,2),'application/json');
      return;
    }
    render(r);
    clearTimeout(expiry);expiry=setTimeout(end,15*60*1000);
  }catch{end()}finally{requesting=false;if(!ended)refresh()}
}
for(const id of ['address','sheet'])$(id).oninput=()=>{$('identity').checked=false;refresh()};
$('identity').onchange=$('agree').onchange=refresh;
$('download').onclick=()=>send('download',{source:active});
$('detect').onclick=()=>send('detect');
$('login').onclick=()=>{$('identity').checked=false;send('login',{source:active})};
$('headers').onclick=()=>send('headers',{source:active,address:$('address').value.trim(),sheet:$('sheet').value.trim(),identity:$('identity').checked});
$('read').onclick=()=>{if(latest?.preview&&$('agree').checked)send('read',{id:latest.preview.id,confirm:true})};
$('back').onclick=$('cancel').onclick=()=>send('cancel');
$('again').onclick=()=>choose(active,true);
$('probe').onclick=()=>send('probe',{source:active,confirm:true});
$('save').onclick=()=>send('summary');
$('close').onclick=()=>send('close');
if(ticket)send('state');else end();
})();
