// 只运行预定的官方原生程序。登录交给用户和平台，不接收或转发令牌。
import {spawn} from 'node:child_process';
import {access,stat,realpath} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join,delimiter,isAbsolute,basename,resolve,dirname} from 'node:path';
import {homedir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {IntakeError,check} from './transport.mjs';

export const platforms={
  feishu:{name:'飞书多维表格',cli:'lark-cli',pkg:'@larksuite/cli',install:'npm install -g @larksuite/cli',env:'OFZ_LARK_CLI',
    login:['auth','login','--scope','base:field:read base:record:retrieve'],help:'首次使用先由管理员在本机运行 lark-cli config init，配置获准的飞书应用。'},
  dingtalk:{name:'钉钉 AI 表格',cli:'dws',pkg:'dingtalk-workspace-cli',install:'npm install -g dingtalk-workspace-cli',env:'OFZ_DWS_CLI',
    login:['auth','login'],help:'请在钉钉选择正确的组织。企业未开放 CLI 时需要管理员先开通。'},
  wecom:{name:'企业微信智能表格',cli:'wecom-cli',pkg:'@wecom/cli',install:'npm install -g @wecom/cli',env:'OFZ_WECOM_CLI',
    login:['auth','init','--noninteractive'],help:'按企业微信页面授权机器人，只用有权限的智能表格。已绑定时可直接读取列名。'}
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
function childEnvironment(){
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
export function runProcess(path,args,{signal,source,login=false,onLink}={}){
  const error=()=>new IntakeError(login?loginFailure:failure);
  return new Promise((ok,fail)=>{
    if(signal?.aborted)return fail(error());
    const child=spawn(path,args,{cwd:homedir(),env:childEnvironment(),shell:false,windowsHide:true,stdio:['ignore','pipe','pipe']});
    const cancel=()=>{failed=true;child.kill()};
    let failed=false,bytes=0,output=[],shown=false;
    const timer=setTimeout(cancel,login?300000:45000);
    timer.unref();
    signal?.addEventListener('abort',cancel,{once:true});
    const collect=(stream,keep)=>{
      let rest='';
      stream.setEncoding('utf8');
      stream.on('data',data=>{
        bytes+=Buffer.byteLength(data);
        if(bytes>(login?256*1024:12*1024*1024)){cancel();return}
        if(login&&!shown){
          const lines=(rest+data).split(/[\r\n]/);
          rest=lines.pop().slice(-8192);
          const href=authLink(source,lines.join('\n'));
          if(href){shown=true;onLink?.(href)}
        }
        if(!login&&keep)output.push(data);
      });
    };
    collect(child.stdout,true);collect(child.stderr,false);
    child.on('error',()=>{failed=true});
    child.on('close',code=>{
      clearTimeout(timer);signal?.removeEventListener('abort',cancel);
      if(failed||code!==0||signal?.aborted)return fail(error());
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
export async function localDriver(env=process.env){
  const paths={};
  for(const key of Object.keys(platforms))paths[key]=await executable(key,env);
  function call(source,args,options){
    check(Object.hasOwn(paths,source)&&paths[source],'请先在本机安装对应的官方命令行工具，然后刷新。');
    return runProcess(paths[source],args,{...options,source});
  }
  return {
    providers:()=>Object.fromEntries(Object.entries(platforms).map(([k,{name,cli,install,help}])=>[k,{name,cli,install,help,installed:!!paths[k]}])),
    login:(source,signal,onLink)=>call(source,platforms[source].login,{login:true,signal,onLink}),
    wecomStatus:signal=>call('wecom',['auth','show','--status'],{signal}),
    read:(source,args,signal)=>call(source,args,{signal})
  };
}
