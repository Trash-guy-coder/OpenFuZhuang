// 只运行预定的官方原生程序。登录交给用户和平台，不接收或转发令牌。
import {spawn} from 'node:child_process';
import {access,stat,realpath} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join,delimiter,isAbsolute,basename,resolve,dirname} from 'node:path';
import {homedir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {IntakeError,check} from './transport.mjs';
import {readOnlyFeishu,feishuPermissions} from './feishu-readonly.mjs';
import {userTools,deviceLink,consentArgs} from './office-connect.mjs';
import {platformMessenger,senderScopes} from './design-platform.mjs';
import {dingSheets} from './ding-documents.mjs';
import {loadAsset,loadDingWorkbook} from './office-assets.mjs';
import {directoryCommand} from './office-file.mjs';
import {searchArgs,searchPage,wikiArgs,wikiBase} from './feishu-choose.mjs';
import {checkDingAccount,dingProfile,selectedReader} from './office-choose.mjs';

export const platforms={
  feishu:{name:'飞书多维表格',cli:'lark-cli',pkg:'@larksuite/cli',install:'npm install -g @larksuite/cli',env:'OFZ_LARK_CLI',
    help:'个人授权只申请两项表格读取权限，飞书工具会同时申请持续访问以便续期。'},
  dingtalk:{name:'钉钉 AI 表格',cli:'dws',pkg:'dingtalk-workspace-cli',install:'npm install -g dingtalk-workspace-cli',env:'OFZ_DWS_CLI',
    login:['auth','login','--no-browser'],help:'请在钉钉选择正确的组织。企业未开放 CLI 时需要管理员先开通。'},
  wecom:{name:'企业微信智能表格',cli:'wecom-cli',pkg:'@wecom/cli',install:'npm install -g @wecom/cli',env:'OFZ_WECOM_CLI',
    login:['auth','init','--noninteractive','--no-browser'],help:'用手机企业微信扫码确认绑定。已绑定时可直接读取列名。'}
};
const project=fileURLToPath(new URL('../',import.meta.url));
const win=process.platform==='win32';
const allowed=(name,p)=>!!p&&isAbsolute(p)&&!/^[/\\]{2}/.test(p)&&
  basename(p).toLowerCase()===name&&!p.toLowerCase().startsWith(project.toLowerCase())&&
  dirname(p).toLowerCase()!==resolve('.').toLowerCase();
export async function executable(source,env=process.env){
  check(Object.hasOwn(platforms,source),'未支持的办公平台。');
  const {cli,pkg,env:variable}=platforms[source];
  const name=cli+(win?'.exe':'');
  const options=[];
  if(env[variable])options.push(env[variable]);
  else{
    const dirs=(env.PATH||env.Path||'').split(delimiter).filter(v=>isAbsolute(v)&&!/^[/\\]{2}/.test(v));
    if(win&&env.APPDATA)dirs.push(join(env.APPDATA,'npm'));
    for(const dir of new Set(dirs)){
      options.push(join(dir,name));
      const modules=win?join(dir,'node_modules'):join(dirname(dir),'lib/node_modules');
      if(source==='wecom'){
        const scoped='@wecom/cli-'+process.platform+'-'+process.arch;
        options.push(join(modules,scoped,'bin',name),join(modules,pkg,'node_modules',scoped,'bin',name));
      }else options.push(join(modules,pkg,source==='feishu'?'bin':'vendor',name));
    }
  }
  for(const path of options){
    if(!allowed(name,path))continue;
    try{
      const actual=await realpath(path);
      if(!allowed(name,actual)||!(await stat(actual)).isFile())continue;
      await access(actual,constants.X_OK);
      return actual;
    }catch{}
  }
  return null;
}
// 只携带运行所需的操作系统环境，不转交宿主的模型密钥、应用密钥或自定义接口地址。
export function childEnvironment(){
  const env={NO_COLOR:'1',DWS_NO_UPDATE_CHECK:'true',DWS_DISABLE_TELEMETRY:'1'};
  for(const k of ['HOME','USER','USERPROFILE','APPDATA','LOCALAPPDATA','SystemRoot','WINDIR','ProgramFiles','ProgramFiles(x86)','Path','PATH','LANG','LC_ALL','TEMP','TMP','TMPDIR','OS','XDG_CONFIG_HOME','XDG_CACHE_HOME','XDG_DATA_HOME','XDG_RUNTIME_DIR','DBUS_SESSION_BUS_ADDRESS','DISPLAY','WAYLAND_DISPLAY','SYSTEMDRIVE','COMSPEC','PATHEXT','HOMEDRIVE','HOMEPATH']){
    if(process.env[k])env[k]=process.env[k];
  }
  return env;
}
const failure='平台未完成读取。请检查当前账号、表格权限、列名和网络。请勿向助手粘贴授权信息。';
const loginFailure='未完成平台授权。请检查管理员设置和本机登录状态后再试。';
const urlHosts={feishu:['accounts.feishu.cn','open.feishu.cn','passport.feishu.cn','www.feishu.cn'],wecom:['work.weixin.qq.com'],dingtalk:['login.dingtalk.com','auth.dingtalk.com','oapi.dingtalk.com']};
export function authLink(source,chunk){
  for(const m of chunk.matchAll(/https:\/\/[A-Za-z0-9.-]+\/[^\s"'<>\\\x00-\x1f]+/g)){
    let u;
    try{u=new URL(m[0])}catch{continue}
    if(!u.port&&!u.username&&!u.password&&urlHosts[source]?.includes(u.hostname)&&u.search&&u.href.length<4096&&
       (source==='wecom'?u.pathname==='/ai/qc/gen':/auth|device|verify|login|activate|passport|grant|user_code/i.test(u.href)))return u.href;
  }
  return '';
}
// 官方 CLI 在管道中用每个字符表示上下两个像素。只转换二维码像素，
// 不解码其内容，不保留其他控制台文字，不生成临时图片。
export function wecomPixels(lines){
  const width=lines[0]?.length;
  if(!width||width<29||width>185||(width-29)%4||lines.length!==Math.ceil(width/2)||
    lines.some(line=>line.length!==width||/[^ ▀▄█]/.test(line)))return;
  const rows=lines.flatMap(line=>[
    line.replace(/[▀█]/g,'1').replace(/[ ▄]/g,'0'),
    line.replace(/[▄█]/g,'1').replace(/[ ▀]/g,'0')
  ]).slice(0,width);
  if(rows.some((r,i)=>i<4||i>=width-4?r.includes('1'):!/^0000.*0000$/.test(r)))return;
  const finder=['1111111','1000001','1011101','1011101','1011101','1000001','1111111'];
  for(const [x,y] of [[4,4],[width-11,4],[4,width-11]])
    if(!finder.every((r,i)=>rows[y+i].slice(x,x+7)===r))return;
  return rows;
}
// 固定参数。没有 --scope 时官方工具的默认登录会申请多个业务域。
const deviceArgs=Object.freeze(['auth','login','--scope',feishuPermissions.join(' '),'--json']);
const archiveArgs=Object.freeze(['auth','login','--scope',[...feishuPermissions,'base:table:read','search:docs:read','wiki:node:retrieve','docs:document.media:download','docx:document:readonly'].join(' '),'--json']);
// 仅在桌面打标分发页由经理主动申请，普通授权与资料读取不追加这些权限。
const sendLoginArgs=Object.freeze(['auth','login','--scope',senderScopes.join(' '),'--json']);
export function deviceEvent(line){
  try{
    const msg=JSON.parse(line);
    if(msg.event==='device_authorization'&&typeof msg.user_code==='string')
      return deviceLink(msg.verification_uri_complete,msg.user_code);
  }catch{}
}
export function runProcess(path,args,{signal,source,login=false,onLink,onQr,cwd}={}){
  const device=source==='feishu'&&login;
  check(!device||([deviceArgs,archiveArgs,sendLoginArgs].includes(args)&&typeof onLink==='function'),'飞书不发起通用智能体授权。请检查只读连接。');
  const error=()=>new IntakeError(!login?failure:device?'飞书个人授权未完成。请核对飞书中的提示、账号和应用可用范围。':
    source==='dingtalk'?'钉钉个人授权未完成。请检查所选组织是否允许使用钉钉 CLI。':loginFailure);
  return new Promise((ok,fail)=>{
    if(signal?.aborted)return fail(error());
    const child=spawn(path,args,{cwd:cwd||homedir(),env:childEnvironment(),shell:false,windowsHide:true,stdio:['ignore','pipe','pipe']});
    const cancel=()=>{failed=true;child.kill()};
    let failed=false,bytes=0,output=[],shown=false;
    const timer=setTimeout(cancel,login?300000:45000);
    timer.unref();
    signal?.addEventListener('abort',cancel,{once:true});
    const collect=(stream,keep)=>{
      let rest='',block=[],rendered=false;
      stream.setEncoding('utf8');
      stream.on('data',data=>{
        bytes+=Buffer.byteLength(data);
        if(bytes>(login?256*1024:12*1024*1024)){cancel();return}
        const scan=keep&&login&&source==='wecom'&&onQr&&!rendered;
        if(login&&(!shown||scan)){
          const lines=(rest+data).split(/\n/);
          rest=lines.pop().slice(-8192);
          if(device&&!keep)return;
          const href=!shown&&(device?lines.map(deviceEvent).find(Boolean):authLink(source,lines.join('\n')));
          if(device&&!href&&lines.some(l=>l.includes('"device_authorization"'))){cancel();return}
          if(href){shown=true;onLink?.(href)}
          if(scan)for(const raw of lines){
            const line=raw.replace(/\r$/,'');
            if(!/^[ ▀▄█]{29,185}$/.test(line)){block=[];continue}
            if(block.length&&line.length!==block[0].length)block=[];
            block.push(line);
            if(block.length===Math.ceil(line.length/2)){
              const qr=wecomPixels(block);
              block=[];
              if(qr){rendered=true;onQr(qr);break}
            }
          }
        }
        if(!login&&keep)output.push(data);
      });
    };
    collect(child.stdout,true);collect(child.stderr,false);
    child.on('error',()=>{failed=true});
    child.on('close',code=>{
      clearTimeout(timer);signal?.removeEventListener('abort',cancel);
      if(failed||code!==0||signal?.aborted||(device&&!shown))return fail(error());
      if(login)return ok(true);
      if(source==='wecom'&&args.join(' ')==='auth show --status'){
        const state=output.join('').trim();
        if(state==='authorized'||state==='unauthorized')return ok(state);
        return fail(error());
      }
      try{
        const value=JSON.parse(output.join('').replace(/^\uFEFF/,''),(k,v)=>{
          if(Number.isInteger(v)&&!Number.isSafeInteger(v))throw error();
          return v;
        });
        if(!value||typeof value!=='object'||Array.isArray(value))throw error();
        ok(value);
      }catch{fail(error())}
    });
  });
}
export async function connectProvider(source,{signal,onLink,onQr,call,feishu,personal=false,full=false,renew=false,onDing}){
  check(Object.hasOwn(platforms,source),'未支持的办公平台。');
  signal?.throwIfAborted();
  // 先查本人授权。仅在官方工具返回本轮授权地址时，由工作台唤起客户端。
  if(source==='feishu'){
    if(personal)return feishu.connectUser(signal,onLink,full,renew);
    return feishu.verify(signal,onLink);
  }
  if(source==='wecom'){
    const status=()=>call(source,['auth','show','--status'],{signal});
    const current=await status();
    signal?.throwIfAborted();
    if(current==='authorized')return true;
    check(current==='unauthorized','无法确认企业微信的绑定状态，请检查本机连接。');
    await call(source,platforms[source].login,{login:true,signal,onLink,onQr});
    check(await status()==='authorized','企业微信尚未完成绑定。请用企业微信扫码。');
    signal?.throwIfAborted();
    return true;
  }
  const status=()=>call(source,['auth','status','--readonly','--format','json'],{signal});
  let result=await status();
  signal?.throwIfAborted();
  if(result?.authenticated===false){
    await call(source,platforms[source].login,{login:true,signal,onLink});
    signal?.throwIfAborted();
    result=await status();
    signal?.throwIfAborted();
  }
  check(result?.success!==false&&result?.authenticated===true,'钉钉尚未确认登录，请重新核对企业和账号。');
  if(!signal?.aborted)onDing?.(dingProfile(result));
  return true;
}
export async function localDriver(env=process.env,{full=false,desktop=false}={}){
  const paths={};
  if(win&&env===process.env&&Object.values(platforms).some(p=>!env[p.env])){
    const tools=await userTools(childEnvironment());
    if(Object.keys(tools).length)env={...tools,...env};
  }
  for(const key of Object.keys(platforms))paths[key]=await executable(key,env);
  let profile='';
  function call(source,args,options){
    check(Object.hasOwn(paths,source)&&paths[source],'请先在本机安装对应的官方命令行工具，然后刷新。');
    if(source==='dingtalk'&&profile&&args[0]!=='auth')args=[...args,'--profile',profile];
    return runProcess(paths[source],args,{...options,source});
  }
  const feishu=readOnlyFeishu({env,call:(args,signal)=>call('feishu',args,{signal}),
    loginUser:(signal,onLink,archive)=>call('feishu',archive?archiveArgs:deviceArgs,{login:true,signal,onLink})});
  return {
    ...(full&&desktop?{messenger:platformMessenger({
      enabled:source=>!!paths[source]&&(source!=='feishu'||!feishu.app&&!feishu.oauth),
      execute:(source,args,options)=>runProcess(paths[source],args,{...options,source}),
      authorize:(source,signal,notify,onQr)=>runProcess(paths[source],source==='feishu'?sendLoginArgs:platforms[source].login,{
        signal,source,login:true,onQr,onLink:url=>{
          if(source!=='wecom'&&authLink(source,url)===url&&consentArgs(source,url))notify(url);
        }
      })
    })}:{}),
    capabilities:()=>feishu.capabilities(),
    ...(full?{listOfficeFiles:(...a)=>selectedReader(call,profile)(...a)}:{}),
    ...(full&&desktop?{
      async dingSheets(item,signal){
        check(item.kind==='sheet'&&/^[A-Za-z0-9_][\w.-]{0,159}$/.test(item.key),'所选钉钉表格已失效。');
        await checkDingAccount(call,profile,signal);
        const result=await call('dingtalk',['sheet','list','--node',item.key,'--format','json'],{signal});
        return dingSheets(result);
      },
      async dingWorkbook(item,signal,sheetId){
        await checkDingAccount(call,profile,signal);
        return loadDingWorkbook(paths.dingtalk,childEnvironment(),item,profile,signal,sheetId);
      }
    }:{}),
    ...(full&&!feishu.app&&!feishu.oauth?{
      listBases:async(mode,cursor,signal)=>searchPage(await feishu.readAsset('browse',()=>call('feishu',searchArgs(mode,cursor),{signal}),signal)),
      resolveWiki:async(key,signal)=>wikiBase(await feishu.readAsset('wiki',()=>call('feishu',wikiArgs(key),{signal}),signal),key)
    }:{}),
    async directory(file,signal){
      check(full,'请从桌面完整资料入口读取子表目录。');
      if(file.source==='dingtalk')await checkDingAccount(call,profile,signal);
      const args=directoryCommand(file);
      const operation=()=>call(file.source,args,{signal});
      return file.source==='feishu'?feishu.readAsset('directory',operation,signal):operation();
    },
    async asset(t,file,parent,signal){
      check(full&&Object.hasOwn(platforms,t.source),'请从桌面完整资料入口连接。');
      if(t.source==='dingtalk'&&!file)await checkDingAccount(call,profile,signal);
      const operation=()=>loadAsset(paths[t.source],childEnvironment(),t,file,parent,signal,t.source==='dingtalk'?profile:'');
      return t.source==='feishu'?feishu.readAsset(file?'media':'document',operation,signal):operation();
    },
    providers:()=>Object.fromEntries(Object.entries(platforms).map(([k,{name,cli,install,help}])=>{
      if(k==='feishu'&&feishu.oauth)return [k,{name,cli:'飞书用户授权',mode:'oauth',install:'由管理员开通飞书用户授权',
        help:'请本人确认读取字段和查询记录两项权限。',installed:!!(env.FEISHU_APP_ID&&env.FEISHU_APP_SECRET&&!feishu.app)}];
      if(k==='feishu'&&feishu.app)return [k,{name:'飞书多维表格 · 企业只读应用',cli:'企业只读应用',mode:'app',install:'由企业管理员配置',
        help:'仅可选择已向该应用共享为可阅读的指定表。通过本机导出。',installed:!!(env.FEISHU_APP_ID&&env.FEISHU_APP_SECRET)}];
      return [k,{name,cli,install,help:full&&k==='feishu'?'个人授权可搜索表格、核对知识库节点、读取表格和文档、下载选定素材，并允许自动续期。':help,
        installed:!!paths[k],...(k==='feishu'?{mode:'personal'}:{})}];
    })),
    connect:(source,signal,onLink,onQr,personal,renew)=>connectProvider(source,{signal,onLink,onQr,call,feishu,personal,full,renew,
      onDing:value=>{if(full)profile=value}}),
    login:(source,signal,onLink)=>source==='feishu'?feishu.verify(signal,onLink):call(source,platforms[source].login,{login:true,signal,onLink}),
    wecomStatus:signal=>call('wecom',['auth','show','--status'],{signal}),
    read:(source,args,signal,whole=false)=>source==='feishu'?feishu.read(args,signal,full&&whole===true):call(source,args,{signal})
  };
}
