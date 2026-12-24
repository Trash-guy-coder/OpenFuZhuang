// 飞书办公取数只查询字段与记录。只有桌面完整资料允许确认整张子表。
import {check,IntakeError} from './transport.mjs';
import {feishuConsent} from './office-connect.mjs';
export const feishuPermissions=Object.freeze(['base:field:read','base:record:retrieve']);
const broad='飞书权限超出只读范围或无法核实。已停止，未使用该授权读取表格。请改用企业只读应用或本机导出文件。';
const setup='本机没有可用的飞书只读连接。请先连接飞书，或直接用飞书导出的 Excel。';
const denied='飞书只允许查询字段和指定视图记录。未发出该请求。';
const failure='飞书只读查询未完成。请核对指定表、视图、只读共享和网络。';
// 只映射凭证接口已知的错误类别，绝不返回平台描述、原始请求或账号标识。
const tokenIssues=new Map([
  [20002,'appCredentials'],[20048,'appCredentials'],[20130,'appCredentials'],[20140,'appCredentials'],
  [20009,'appDisabled'],[20069,'appDisabled'],[20068,'appScopes']
]);
const advice={
  appCredentials:'飞书未接受应用凭据。请管理员在本机核对应用、最新密钥和认证方式，再重新启动。',
  appDisabled:'请管理员核对应用是否已在当前企业发布、安装并启用。',
  appScopes:'请管理员核对已发布版本的应用身份是否开通读取字段、查询记录两项权限。'
};
export class FeishuSetupError extends IntakeError{
  constructor(kind){super(advice[kind]);this.kind=kind}
}
const validString=x=>typeof x==='string'&&x.trim().length>0;
const own=(o,key)=>Object.hasOwn(o,key);
const object=o=>o!==null&&typeof o==='object'&&!Array.isArray(o);
const matches=(actual,required)=>Array.isArray(actual)&&actual.length===required.length&&required.every(x=>actual.includes(x));
export function exactReadScopes(value,expected=feishuPermissions){
  const list=Array.isArray(value)?value:validString(value)?value.trim().split(/\s+/):null;
  return matches(list,expected);
}
export function cliIdentity(info,{online=false}={}){
  const user=info?.identities?.user;
  check(info?.brand==='feishu'&&validString(info.appId)&&info.identity==='user'&&user?.available===true,setup);
  check(exactReadScopes(user.scope)&&(!online||info.verified===true),broad);
  return info.appId;
}
export function checkAppPermissions(info,app){
  const list=info?.userScopes??info?.scopes;
  check(info?.brand==='feishu'&&info.appId===app&&info.count===2&&matches(list,feishuPermissions)&&
    (!own(info,'scopes')||matches(info.scopes,feishuPermissions))&&
    (!own(info,'userScopes')||matches(info.userScopes,feishuPermissions)),broad);
}
function parseJson(s) {
  try{
    const value=JSON.parse(s);
    check(object(value),denied);
    return value;
  }catch{throw new IntakeError(denied)}
}
// 原查询生成器与实际传输之间再次限制路由和参数，屏蔽任意 HTTP 请求和 CLI 选项。
export function parseRead(args,whole=false){
  check(Array.isArray(args)&&args.every(s=>typeof s==='string')&&args[0]==='api'&&
    args[3]==='--as'&&args[4]==='user'&&args[5]==='--format'&&args[6]==='json'&&args[7]==='--params',denied);
  const [,method,path]=args, fields=method==='GET';
  const route=/^\/open-apis\/bitable\/v1\/apps\/[A-Za-z0-9]+\/tables\/tbl[A-Za-z0-9]+\/(fields|records\/search)$/.exec(path);
  check(route&&(fields?args.length===9&&route[1]==='fields':
    method==='POST'&&args.length===11&&route[1]==='records/search'&&args[9]==='--data'),denied);
  const params=parseJson(args[8]);
  check(params.page_size===100&&Object.keys(params).every(k=>['page_size','page_token'].includes(k))&&
    (!own(params,'page_token')||(validString(params.page_token)&&params.page_token.length<=2048&&!/[\x00-\x1f]/.test(params.page_token))),denied);
  const out={method,path,params};
  if(!fields){
    const data=parseJson(args[10]),names=data.field_names;
    const scope=whole===true?matches(Object.keys(data),['field_names','automatic_fields']):
      matches(Object.keys(data),['view_id','field_names','automatic_fields'])&&
      typeof data.view_id==='string'&&/^vew[A-Za-z0-9]+$/.test(data.view_id);
    check(scope&&data.automatic_fields===false&&
      Array.isArray(names)&&names.length>0&&names.length<=500&&names.length===new Set(names).size&&
      names.every(s=>validString(s)&&s.length<=255&&!/[\x00-\x1f]/.test(s)),denied);
    out.body=JSON.stringify(data);
  }
  return out;
}

async function request(fetcher,url,options,signal,error){
  signal?.throwIfAborted();
  const until=AbortSignal.timeout(25000);
  const tokenRequest=url==='https://accounts.feishu.cn/oauth/v3/token';
  let issue;
  try{
    const response=await fetcher(url,{...options,redirect:'error',credentials:'omit',cache:'no-store',signal:signal?AbortSignal.any([signal,until]):until});
    if(!response.ok&&!(tokenRequest&&response.status===400))throw Error();
    const limit=tokenRequest?64*1024:12*1024*1024;
    if(Number(response.headers.get('content-length'))>limit)throw Error();
    const chunks=[];let size=0;
    for await(const chunk of response.body){
      size+=chunk.length;if(size>limit)throw Error();chunks.push(chunk);
    }
    const result=JSON.parse(Buffer.concat(chunks).toString('utf8'),(k,v)=>{
      if(Number.isInteger(v)&&!Number.isSafeInteger(v))throw Error();
      return v;
    });
    if(tokenRequest)issue=tokenIssues.get(result?.code);
    if(!response.ok||result?.code!==0)throw Error();
    return result;
  }catch{throw issue?new FeishuSetupError(issue):new IntakeError(error)}
}
export function readOnlyFeishu({env=process.env,call,loginUser,fetcher=globalThis.fetch,clock=Date.now,consent=feishuConsent}={}){
  // 应用身份是管理员显式选项。绝不自动借用其他连接的应用密钥或在失败后换身份。
  const app=env.OFZ_FEISHU_READONLY_APP==='1';
  const oauth=env.OFZ_FEISHU_USER_OAUTH==='1';
  const id=oauth||app?env.FEISHU_APP_ID:undefined,secret=oauth||app?env.FEISHU_APP_SECRET:undefined;
  let bound='',credential,appVerifiedUntil=0,personal;
  // 个人登录只使用本人实际获得的权限。应用可申请的权限列表不等于本人授权。
  // 必须由本机用户明确点选个人授权。普通核验、读表和企业模式不会发起设备登录。
  function checkPersonal(status,expected,online){
    const user=status?.identities?.user;
    check(status?.brand==='feishu'&&status.appId===expected.appId&&status.identity==='user'&&user?.available===true&&
      validString(user.openId)&&(!expected.openId||expected.openId===user.openId)&&(!online||status.verified===true),
      '飞书账号或应用已变更，或登录已失效。请重新连接飞书。');
    if(expected.full){
      // 只有桌面资料入口允许复用本人已授权的较大范围。仍只构造固定的读请求。
      const grants=Array.isArray(user.scope)?user.scope:typeof user.scope==='string'?user.scope.trim().split(/\s+/):[];
      check(grants.length&&grants.every(k=>typeof k==='string'&&/^[a-z0-9_.:]+$/i.test(k)),
        '无法核对飞书账号权限。');
      const can=(...keys)=>keys.some(k=>grants.includes(k));
      const table=can('bitable:app','bitable:app:readonly')||feishuPermissions.every(k=>grants.includes(k));
      const media=can('docs:document.media:download','bitable:app','bitable:app:readonly','docs:doc','docs:doc:readonly','drive:drive','drive:drive:readonly','sheets:spreadsheet','sheets:spreadsheet:readonly');
      const document=can('docx:document:readonly','docx:document');
      const directory=can('base:table:read'),browse=can('search:docs:read'),wiki=can('wiki:node:retrieve','wiki:wiki:readonly','wiki:wiki');
      check(table||document||expected.beforeLogin,'当前飞书账号缺少表格读取和文档阅读能力，请先核对授权。');
      return {appId:status.appId,openId:user.openId,full:true,table,media,document,directory,browse,wiki,
        broader:grants.some(k=>![...feishuPermissions,'base:table:read','search:docs:read','wiki:node:retrieve','docs:document.media:download','docx:document:readonly','auth:user.id:read','offline_access'].includes(k))};
    }
    check(exactReadScopes(user.scope)||exactReadScopes(user.scope,[...feishuPermissions,'offline_access']),
      '飞书实际授权超出了两项表格读取和登录续期范围，或缺少所需权限。已停止，未读取表格。');
    return {appId:status.appId,openId:user.openId};
  }
  async function connectUser(signal,onLink,full=false,renew=false){
    check(!app&&!oauth&&typeof loginUser==='function'&&typeof onLink==='function'&&typeof call==='function',setup);
    const prior=personal;
    personal=undefined;
    signal?.throwIfAborted();
    let before;
    try{before=await call(['auth','status','--json'],signal)}catch{
      throw new IntakeError('飞书连接工具还没有可用应用。请先完成本机应用接入，再用自己的飞书账号授权。');
    }
    const appId=before?.appId,user=before?.identities?.user;
    check(before?.brand==='feishu'&&validString(appId)&&(!bound||bound===appId)&&(!prior||prior.appId===appId),setup);
    check(!renew||full&&prior?.full,'请先连接飞书后再补充权限。');
    let expected={appId,openId:prior?.openId,full,beforeLogin:true};
    if(user?.available===true){
      expected=checkPersonal(before,expected,false);
      if(renew||full&&!expected.table&&!expected.document)await loginUser(signal,onLink,full);
    }else{
      check(user?.available===false&&['missing','expired','not_configured'].includes(user.status),
        '当前飞书用户登录状态不明确，请在客户端核对账号后重试。');
      signal?.throwIfAborted();
      await loginUser(signal,onLink,full);
    }
    signal?.throwIfAborted();
    const status=await call(['auth','status','--verify','--json'],signal);
    signal?.throwIfAborted();
    const verified=checkPersonal(status,{...expected,beforeLogin:false},true);
    personal=verified;bound=verified.appId;
    return true;
  }
  async function checkUser(signal,online) {
    check(typeof call==='function',setup);
    let status;
    try{status=await call(['auth','status',...(online?['--verify']:[]),'--json'],signal)}catch{throw new IntakeError(setup)}
    if(personal){
      personal=checkPersonal(status,personal,online);
      signal?.throwIfAborted();
      return;
    }
    const current=cliIdentity(status,{online});
    check(!bound||bound===current,broad);
    if(!bound||online||appVerifiedUntil<=clock()){
      let enabled;
      try{enabled=await call(['auth','scopes','--json'],signal)}catch{throw new IntakeError(broad)}
      checkAppPermissions(enabled,current);
      bound=current;appVerifiedUntil=clock()+60000;
    }
    signal?.throwIfAborted();
  }
  async function checkScopedApp(signal,onLink){
    check(!(app&&oauth),'请管理员只启用一种飞书读取身份。');
    check(validString(id)&&validString(secret),setup);
    signal?.throwIfAborted();
    if(!(oauth&&onLink)&&credential&&credential.until>clock())return credential.token;
    credential=undefined;
    let grant;
    if(oauth){
      check(typeof onLink==='function','请先点击连接飞书，完成本次授权。');
      const {code,redirect,verifier}=await consent({id,scopes:feishuPermissions,signal,onLink});
      grant={grant_type:'authorization_code',code,redirect_uri:redirect,code_verifier:verifier,scope:feishuPermissions.join(' ')};
    }else grant={grant_type:'client_credentials',scope:feishuPermissions.join(' ')};
    const start=clock();
    const result=await request(fetcher,'https://accounts.feishu.cn/oauth/v3/token',{
      method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams({client_id:id,client_secret:secret,...grant})
    },signal,setup);
    check(exactReadScopes(result.scope)&&typeof result.scope==='string'&&validString(result.access_token)&&
      /^Bearer$/i.test(result.token_type)&&Number.isSafeInteger(result.expires_in)&&result.expires_in>0,broad);
    const until=start+Math.min(15*60,Math.max(0,result.expires_in-60))*1000;
    signal?.throwIfAborted();
    if(oauth)check(!result.refresh_token&&until>clock(),broad);
    if(until>clock())credential={token:result.access_token,until};
    return result.access_token;
  }
  async function verify(signal,onLink){
    if(app||oauth)await checkScopedApp(signal,onLink);
    else {await checkUser(signal,false);await checkUser(signal,true)}
    return true;
  }
  async function read(args,signal,whole=false) {
    check(!whole||whole===true&&personal?.full&&personal.directory,denied);
    const {method,path,params,body}=parseRead(args,whole);
    if(!app&&!oauth){
      await checkUser(signal,false);
      check(!personal?.full||personal.table&&(!whole||personal.directory),'飞书缺少多维表格目录、字段或记录查询权限。');
      const data=await call(args,signal);
      check(!data?.identity||data.identity==='user',broad);
      await checkUser(signal,false);
      return data;
    }
    const token=await checkScopedApp(signal);
    const url=new URL('https://open.feishu.cn'+path);
    url.search=new URLSearchParams(params).toString();
    const result=await request(fetcher,url.href,{method,headers:{Authorization:'Bearer '+token,
      ...(body?{'Content-Type':'application/json; charset=utf-8'}:{})},...(body?{body}:{})},signal,failure);
    check(object(result.data)&&!own(result,'identity'),failure);
    return {...result,identity:oauth?'user':'readonly-app'};
  }
  function capabilities(){
    const {table,media,document,broader}=personal||{};
    return personal?.full?{table,media,document,broader,...(personal.directory?{directory:true}:{}),...(personal.browse?{browse:true}:{}),...(personal.wiki?{wiki:true}:{})}:{table:true,media:false,document:false,broader:false};
  }
  async function readAsset(kind,operation,signal){
    check(personal?.full&&['media','document','directory','browse','wiki'].includes(kind),'当前飞书连接只支持表格读取。');
    await checkUser(signal,false);
    if(kind==='browse'||kind==='wiki')check(personal[kind],kind==='wiki'?'请补充飞书知识库节点只读授权，或选择多维表格原文件。':'请补充飞书云文档搜索权限。');
    check(personal[kind],kind==='directory'?'当前飞书账号没有子表目录权限，请补充只读授权。':kind==='media'?'当前飞书账号没有素材下载权限。':'当前飞书账号没有新版文档阅读权限。');
    const result=await operation();
    await checkUser(signal,false);
    check(personal[kind],'读取期间飞书权限已变更，请重新连接。');
    return result;
  }
  return Object.freeze({app,oauth,verify,connectUser,read,capabilities,readAsset});
}
