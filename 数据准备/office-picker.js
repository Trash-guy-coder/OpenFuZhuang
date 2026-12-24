'use strict';
// 由当前工作台挂载。只接收本次选表的操作函数，不打开其他网页。
window.mountOfficePicker=function(root,{request,message,onRead,onScope,hasLocation}){
const el=id=>root.getElementById(id);
const node=(tag,text='',cls='')=>{const n=document.createElement(tag);n.textContent=text;n.className=cls;return n};
let scopeTitle='',scopeDetail='';
let stopped=false,loading=false,timer,progressTimer,preview='',generation=0,source='',watching=false,checking=false;
const apps={feishu:'飞书',dingtalk:'钉钉',wecom:'企业微信'};
const types={feishu:'多维表格',dingtalk:'AI 表格',wecom:'智能表格'};
function show(section){
  if(section)onScope(section==='scope');
  for(const name of ['library','scope','retry'])el(name).hidden=name!==section;
}
function fileButton(f){
  const b=node('button','',f.fresh?'fresh':''),copy=node('span');
  copy.append(node('strong',f.title),node('small',(f.fresh?'新近打开 · ':'')+(f.wiki?'知识库 · ':'')+types[source]+(f.date?' · '+f.date+' 更新':'')));
  b.append(node('span',f.fresh?'新':'表','icon'),copy,node('span','→','arrow'));
  b.onclick=()=>send('choose',{id:f.id});
  return b;
}
function paint(r){
  source=r.source;
  const app=apps[source],type=types[source];
  watching=false;
  if(r.state==='list'){
    if(!r.loaded){timer=setTimeout(()=>send('list',{mode:'recent'}),0);return}
    show('library');
    const recent=r.mode==='recent',wecom=source==='wecom';
    message('选择'+app+(source==='dingtalk'?' ':'')+type,r.files.length?'点一份文件，核对里面的所有子表。':r.more?'本页没有可选表格，请点「加载更多」。':'暂时没有匹配的表格。可切换范围，或先在'+app+'里打开目标表格。');
    el('modes').replaceChildren(...r.tabs.map(tab=>{
      const b=node('button',tab.title);b.dataset.mode=tab.mode;
      b.setAttribute('aria-pressed',String(tab.mode===r.mode));
      b.onclick=()=>send('list',{mode:tab.mode});return b;
    }));
    el('foot').textContent='这里只显示当前账号可见的'+type+'。'+
      (source==='feishu'?'找不到时，请在飞书打开原表，再点「最近打开」。':'可点部门常用词按表名查找，或先在'+app+'里打开目标表格，再点「最近打开」。');
    el('sync').hidden=!wecom||!recent;
    watching=!!r.watching;
    el('syncInfo').textContent=r.files[0]?.fresh?'已将企微刚打开的智能表格放在首位，点击表名核对。':watching?'可直接点表名，或去企微打开表格。一分钟内自动更新最近一项。':'可直接点表名，或在企微打开表格后刷新。';
    if(watching)timer=setTimeout(refreshRecent,7200);
    el('files').replaceChildren(...r.files.map(fileButton));el('more').hidden=!r.more;
    if(r.skipped){el('warn').hidden=false;el('warn').textContent='有 '+r.skipped+' 项无法验证为可选择的'+type+'，已略过。'}
  }else if(r.state==='confirm'){
    show('scope');preview=r.id;window.scrollTo(0,0);
    const count=r.tables.filter(t=>t.fields.length).length;
    scopeTitle=r.title;
    scopeDetail='共 '+r.tables.length+' 张子表，将读取 '+count+' 张。展开可核对字段。'+(r.ignored?'已略过 '+r.ignored+' 个仪表盘。':'');
    message(scopeTitle,scopeDetail);
    el('sheets').replaceChildren(...r.tables.map((t,i)=>{
      const d=node('details'),head=node('summary',(i+1)+' · '+t.title);
      head.append(node('small',(t.fields.length?t.fields.length+' 列':'无可读取字段，仅留目录')+(t.excluded?' · 已排除 '+t.excluded+' 列敏感或暂不支持的字段':'')));
      d.append(head,node('p',t.fields.join('、')));return d;
    }));
    el('assetChoice').hidden=!r.download;el('download').checked=false;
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
  if(action==='choose'||action==='list'||action==='more'||action==='confirm'){
    show('');message(action==='choose'?'正在核对子表':action==='confirm'?'正在读取并清洗':'正在获取表格列表','正在使用已授权的'+apps[source]+'连接。');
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
    if(r.error){
      if(action==='confirm'&&r.saveLocation?.unavailable){
        show('scope');message(scopeTitle,scopeDetail);return;
      }
      if(action==='openWecom'){
        el('warn').textContent=r.error;
        el('warn').hidden=false;return;
      }
      show('retry');message(action==='choose'?'未能核对全部子表':'暂时无法继续',r.error);
      el('retryBack').textContent=action==='list'||action==='back'?'重新加载表格':'返回表格列表';
      el('retryBack').onclick=()=>action==='list'||action==='back'?send('list',{mode:source==='dingtalk'||params.mode==='updated'?'recent':'updated'}):send('back');
      el('retryChoose').hidden=action!=='choose';
      el('retryChoose').onclick=action==='choose'?()=>send('choose',{id:params.id}):null;
    }else paint(r);
  }catch{if(!stopped){show('');message('本次选表已结束','请返回部门重新选择。')}}
  finally{loading=false;clearTimeout(progressTimer)}
}
el('openWecom').onclick=()=>send('openWecom');
el('refresh').onclick=()=>send('list',{mode:'recent'});
window.addEventListener('focus',refreshRecent);
el('more').onclick=()=>send('more');
el('back').onclick=()=>{window.scrollTo(0,0);send('back')};
el('approve').onclick=()=>hasLocation()&&send('confirm',{id:preview,download:el('download').checked});
send('state');
return ()=>{
  stopped=true;watching=false;generation++;
  clearTimeout(timer);clearTimeout(progressTimer);
  window.removeEventListener('focus',refreshRecent);
  root.replaceChildren();
};
};
