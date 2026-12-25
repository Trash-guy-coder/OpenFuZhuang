// 只用于桌面打标表的单聊分发。取数、MCP、部门回执都不调用此适配器。
import {createHash} from 'node:crypto';
import {check,IntakeError} from './transport.mjs';
import {dingProfile} from './office-choose.mjs';
import {designerName} from './design-model.mjs';

export const senderScopes=Object.freeze(['contact:user:search','im:message.send_as_user','im:message','im:resource']);
export const channels=Object.freeze({feishu:'飞书',dingtalk:'钉钉',wecom:'企业微信'});
const missing='当前电脑未安装或未启用该平台的个人连接工具，请先检查平台连接。';
const failed='未能核对平台身份或收件人。请确认本人登录、企业授权和工具版本。';
const wrong='当前发送账号、企业或收件人已变更，未继续发送。请重新核对。';
const ok=v=>v&&typeof v==='object'&&!Array.isArray(v);
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_$][A-Za-z0-9.$_=+/:~-]{0,511}$/.test(v);
const lark=v=>typeof v==='string'&&/^ou_[\da-zA-Z_-]{3,128}$/.test(v);
const hash=(...fields)=>createHash('sha256').update(JSON.stringify(fields)).digest('hex');
const clean=(s,n=60)=>typeof s==='string'&&s.length<=n&&!/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069<>@\\]|https?:|1[3-9]\d{9}|^(?:ou_|cli_|ghp_|sk-|wxid_|bearer |wm[\w-]{12,}|[a-z0-9_-]{24,})/i.test(s)?s.trim():'';
const token=v=>String(v||'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
const equalName=(name,lookup,source)=>token(name)===token(lookup)||
  source==='wecom'&&token(name).replace(/\s*\([a-z][a-z. '-]*\)$/,'')===token(lookup);
function valid(o){
  return ok(o)&&o.ok!==false&&o.success!==false&&!o.error&&!o.errors?.length&&o.partial!==true&&o.complete!==false&&
    (o.errcode===undefined||o.errcode===0)&&(o.code===undefined||[0,'0',200,'200','OK','SUCCESS'].includes(o.code))&&
    !/^(?:error|failed|failure|denied|partial|partial_success|cancelled|rejected)$/i.test(o.status||'');
}
function payload(o){
  check(valid(o),failed);
  const p=o.data??o.result??o;
  check(valid(p),failed);return p;
}
function uid(r,source){
  if(source==='feishu')return lark(r.open_id)?['lark',r.open_id]:null;
  if(source==='wecom')return r.chat_type==='single'&&id(r.chat_id)?['single',r.chat_id]:null;
  const target=r.openDingTalkId??r.openDingtalkId;
  return id(target)?['ding',target]:id(r.userId)?['staff',r.userId]:null;
}
// 只保留精确匹配的有效成员。不得把姓名、部门、手机号或聊天名称直接当成可投递地址。
export function recipients(source,res,lookup){
  check(Object.hasOwn(channels,source)&&designerName(lookup)===lookup&&!!lookup,failed);
  const p=payload(res);
  const rows=source==='wecom'?p.sessions:p.users;
  check(Array.isArray(rows)&&rows.length<=300&&
    [p,res].every(v=>!v.has_more&&!v.hasMore&&!v.truncated&&!v.pagination?.has_more&&!v.pagination?.hasMore&&!v.incomplete)&&
    (!Number.isInteger(p.count)||p.count===rows.length)&&(!Number.isInteger(p.total)||p.total===rows.length),failed);
  const list=new Map();
  for(const raw of rows){
    if(!ok(raw)||raw.is_cross_tenant||raw.external||raw.isExternal||raw.is_external||raw.is_activated===false||raw.active===false||
        raw.isActive===false||raw.is_resigned||raw.isResigned||raw.resigned||raw.deleted||raw.disabled||
        /^(?:resigned|inactive|disabled|left|离职|禁用)$/i.test(raw.status||''))continue;
    const address=uid(raw,source);
    if(!address)continue;
    const [kind,value]=address;
    const name=clean(source==='wecom'?raw.chat_name:source==='feishu'?raw.localized_name||raw.name:raw.name||raw.userName,64);
    if(!name||!equalName(name,lookup,source))continue;
    const department=source==='wecom'?'':clean(raw.department||raw.deptName||raw.departmentName||raw.departmentPath);
    const title=source==='dingtalk'?clean(raw.title,40):'';
    const detail=[department,title].filter(Boolean).join(' · ');
    const dest={name,detail,kind,value,stamp:hash(source,kind,value,name,detail)};
    const previous=list.get(value);
    check(!previous||previous.stamp===dest.stamp,failed);
    list.set(value,dest);
  }
  // 两份名片看起来完全相同时，不能靠顺序分辨。
  const matches=[...list.values()],distinct=new Set(matches.map(v=>token(v.name)+'|'+token(v.detail)));
  const ambiguous=matches.length>1&&(distinct.size!==matches.length||matches.some(v=>!v.detail));
  return {matches:ambiguous?[]:matches,ambiguous};
}
const account=(source,fields,title)=>({source,stamp:hash(source,...fields),title});
const login=source=>({login:true,source});
function feishuIdentity(r){
  check(valid(r)&&r.brand==='feishu'&&id(r.appId),failed);
  const u=r.identities?.user;
  if(u?.available!==true)return login('feishu');
  const scopes=Array.isArray(u.scope)?u.scope:String(u.scope||'').trim().split(/\s+/);
  if(!senderScopes.every(s=>scopes.includes(s)))return login('feishu');
  check(r.identity==='user'&&lark(u.openId),failed);
  return account('feishu',[r.appId,u.openId],'飞书本人'+(clean(u.userName)?' · '+clean(u.userName):''));
}
function dingIdentity(r){
  if(r?.authenticated===false)return login('dingtalk');
  const profile=dingProfile(r),p=r?.profile||r;
  check(valid(r)&&r.authenticated===true&&profile,failed);
  const label=[clean(p.corpName),clean(p.userName)].filter(Boolean);
  return {...account('dingtalk',[profile],['钉钉本人',...label].join(' · ')),profile};
}
function matchesAccount(a,b){
  check(!b.login&&a?.source===b.source&&!!a.stamp&&a.stamp===b.stamp,wrong);
}
export function acknowledged(source,r){
  try{
    const p=payload(r);
    if(source==='wecom')return p.success===true||r.errcode===0&&p.success!==false;
    if(source==='feishu')return r.ok===true&&(!r.identity||r.identity==='user')&&
      typeof p.message_id==='string'&&/^om_[a-zA-Z0-9_-]{3,160}$/.test(p.message_id);
    if(source!=='dingtalk')return false;
    const x=ok(p.result)?p.result:p;
    const status=String(x.deliveryStatus??x.sendStatus??x.status??'').toLowerCase();
    return valid(x)&&[r,p,x].every(v=>v.success!==false&&v.delivered!==false)&&
      (!status||['delivered','success','accepted','sent','ok'].includes(status))&&
      id(x.openMessageId||x.messageId||x.openMsgId||x.msgId);
  }catch{return false}
}

export function platformMessenger({enabled,execute,authorize}){
  const invoke=async(source,args,signal,cwd)=>{
    signal.throwIfAborted();
    try{return await execute(source,args,{signal,cwd})}
    catch{throw new IntakeError(failed)}
  };
  async function probe(source,signal){
    check(Object.hasOwn(channels,source)&&enabled(source),missing);
    if(source==='feishu'){
      const a=feishuIdentity(await invoke(source,['auth','status','--json'],signal));
      if(a.login)return a;
      const r=await invoke(source,['auth','status','--verify','--json'],signal),b=feishuIdentity(r);
      matchesAccount(a,b);check(r.verified===true,failed);
      return b;
    }
    if(source==='dingtalk')return dingIdentity(await invoke(source,['auth','status','--readonly','--format','json'],signal));
    const bound=await invoke(source,['auth','show','--status'],signal);
    if(bound==='unauthorized')return login(source);
    check(bound==='authorized',failed);
    // 机器人身份上下文是平台返回的自由文本。只比较本次临时指纹，绝不展示、执行或记录原文。
    const ctx=payload(await invoke(source,['identity','whoami'],signal)).extra_identity_context;
    check(typeof ctx==='string'&&ctx.trim()&&ctx.length<=32768,failed);
    return account(source,[ctx],'企业微信 · 当前绑定的智能机器人');
  }
  async function find(a,names,signal){
    check(a&&!a.login&&Object.hasOwn(channels,a.source)&&Array.isArray(names)&&names.length>0&&
      names.every(name=>name&&name===designerName(name)),failed);
    const {source}=a,all=new Map();
    if(source==='wecom'){
      // 仅查机器人有权发送的最近会话元数据。不使用 chat 的会话内容或消息搜索。
      const recent=await invoke(source,['message','aibot','sessions','list'],signal);
      for(const name of names)all.set(name,recipients(source,recent,name));
      return all;
    }
    for(const name of new Set(names)){
      const args=source==='feishu'?
        ['contact','+search-user','--as','user','--query',name,'--exclude-external-users','--page-size','30','--format','json']:
        ['contact','+search-user','--query',name,'--profile',a.profile,'--format','json'];
      try{all.set(name,recipients(source,await invoke(source,args,signal),name))}
      catch{signal.throwIfAborted();all.set(name,{matches:[],issue:true})}
    }
    return all;
  }
  async function recheck(a,target,lookup,signal){
    const current=await probe(a.source,signal);
    matchesAccount(a,current);
    const refreshed=(await find(current,[lookup],signal)).get(lookup)?.matches||[];
    check(refreshed.some(r=>r.stamp===target.stamp&&r.kind===target.kind&&r.value===target.value),wrong);
  }
  // 仅由已确认的本机派发流程调用。发送单个新生成的、已核对的 XLSX，没有通用文本、网址或群聊入口。
  async function send(a,target,lookup,{cwd,file,nonce},signal,verifyDelivery){
    const {source}=a,{kind,value}=target;
    check(Object.hasOwn(channels,source)&&id(value)&&/^[a-f0-9]{24}$/.test(nonce)&&
      /^设计人\d{2,6}_待打标\.xlsx$/.test(file)&&cwd,failed);
    const path='./'+file;
    if(source==='feishu'){
      check(kind==='lark'&&lark(value),wrong);
      const r=await invoke(source,['im','+messages-send','--as','user','--user-id',value,'--file',path,
        '--idempotency-key',nonce,'--format','json'],signal,cwd);
      return acknowledged(source,r)?'accepted':'unknown';
    }
    if(source==='dingtalk'){
      check(['ding','staff'].includes(kind)&&a.profile,wrong);
      const r=await invoke(source,['chat','+messages-send','--as','user',kind==='staff'?'--user':'--open-dingtalk-id',value,
        '--msg-type','file','--file',path,'--idempotency-key',nonce,'--profile',a.profile,'--format','json','--yes'],signal,cwd);
      if(acknowledged(source,r))return 'accepted';
      const p=payload(r),task=p.openTaskId??p.result?.openTaskId;
      if(id(task)){
        const status=await invoke(source,['chat','message','query-send-status','--open-task-id',task,'--profile',a.profile,'--format','json'],signal);
        if(acknowledged(source,status))return 'accepted';
      }
      return 'unknown';
    }
    check(kind==='single',wrong);
    let media;
    try{
      const r=await invoke(source,['media','upload','--json',JSON.stringify({file_path:path,type:'file'})],signal,cwd);
      media=payload(r).media_id;
      check(id(media),failed);
      // 素材上传不代表消息已发出。再核对一次收件人和绑定身份。
      await recheck(a,target,lookup,signal);
      await verifyDelivery();
    }catch{return 'blocked'}
    const reply=await invoke(source,['message','aibot','send','--json',JSON.stringify({chat_id:value,msg_type:'file',file:{media_id:media}})],signal);
    return acknowledged(source,reply)?'accepted':'unknown';
  }
  async function loginFor(source,signal,onLink,onQr){
    check(Object.hasOwn(channels,source)&&enabled(source),missing);
    return authorize(source,signal,onLink,onQr);
  }
  return {probe,find,recheck,send,login:loginFor};
}
