// 只响应本机用户点选的平台。路径、启动参数和授权回调均不来自网页输入。
import {createServer} from 'node:http';
import {createHash,randomBytes} from 'node:crypto';
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {basename,join} from 'node:path';
import {check,IntakeError} from './transport.mjs';

const desktops={
  feishu:['Feishu.exe','Beijing Feishu Technology Co.,Ltd.','D:/飞书/Feishu/Feishu.exe','Feishu/Feishu.exe'],
  dingtalk:['DingtalkLauncher.exe','DingTalk Technology Co., Ltd.','D:/钉钉/DingTalk/DingtalkLauncher.exe','DingTalk/DingtalkLauncher.exe'],
  wecom:['WXWork.exe','Tencent Technology (Shenzhen) Company Limited','D:/企业微信/WXWork/WXWork.exe','WXWork/WXWork.exe']
};
// 桌面安装后，已经打开的助手进程可能还没有收到用户 PATH 变更。只读取三个工具位置。
export async function userTools(env){
  if(process.platform!=='win32')return {};
  const shell=join(env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  const keys=['OFZ_LARK_CLI','OFZ_DWS_CLI','OFZ_WECOM_CLI'];
  try{
    const {stdout}=await promisify(execFile)(shell,['-NoProfile','-NonInteractive','-Command',
      "[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); $p=@{}; foreach($k in @('OFZ_LARK_CLI','OFZ_DWS_CLI','OFZ_WECOM_CLI')){$p[$k]=[Environment]::GetEnvironmentVariable($k,'User')}; ConvertTo-Json -Compress -InputObject $p"],
      {env,windowsHide:true,timeout:5000,maxBuffer:8192,encoding:'utf8'});
    const values=JSON.parse(stdout);
    return Object.fromEntries(keys.filter(k=>typeof values[k]==='string'&&values[k]).map(k=>[k,values[k]]));
  }catch{return {}}
}
// 协议处理程序只取 Windows 已登记的可执行文件，忽略注册表中的参数。
// 三个平台分别固定程序名和签名，调用时不用 shell。
export async function desktopPath(source,env,signal,protocol=false){
  if(process.platform!=='win32'||!Object.hasOwn(desktops,source))return;
  const [app,signer,known,relative]=desktops[source];
  const name=protocol&&source==='dingtalk'?'DingtalkScheme.exe':app;
  const script=`
    [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
    $ErrorActionPreference='SilentlyContinue'
    $candidates=@($env:OFZ_KNOWN)
    if($env:OFZ_PROTOCOL){
      $key=Get-Item -LiteralPath ('Registry::HKEY_CLASSES_ROOT\\'+$env:OFZ_PROTOCOL+'\\shell\\open\\command')
      if(-not $key -or $key.GetValue('') -notmatch '^\\s*"([^"]+\\.exe)"(?:\\s|$)'){exit 1}
      $candidates=@($Matches[1])
    }else{
    foreach($hive in @('HKCU:', 'HKLM:')){
      $key=Get-Item -LiteralPath ($hive+'\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\'+$env:OFZ_EXE)
      if($key){$candidates+=$key.GetValue('')}
    }
    foreach($root in @($env:ProgramFiles,[Environment]::GetEnvironmentVariable('ProgramFiles(x86)'),$env:LOCALAPPDATA)){
      if($root){$candidates+=(Join-Path $root $env:OFZ_RELATIVE)}
    }
    }
    foreach($file in $candidates){
      if($file -notmatch '^[A-Za-z]:[\\\\/]' -or [IO.Path]::GetFileName($file) -ne $env:OFZ_EXE){continue}
      if(-not (Test-Path -LiteralPath $file -PathType Leaf)){continue}
      $sig=Get-AuthenticodeSignature -LiteralPath $file
      if($sig.Status -eq 'Valid' -and $sig.SignerCertificate.GetNameInfo('SimpleName',$false) -eq $env:OFZ_SIGNER){
        Write-Output ([IO.Path]::GetFullPath($file))
        exit 0
      }
    }`;
  try{
    const shell=join(env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
    const {stdout}=await promisify(execFile)(shell,['-NoProfile','-NonInteractive','-Command',script],{
      windowsHide:true,encoding:'utf8',signal,timeout:6000,maxBuffer:8192,
      env:{...env,OFZ_EXE:name,OFZ_KNOWN:known,OFZ_RELATIVE:relative,OFZ_SIGNER:signer,OFZ_PROTOCOL:protocol?(source==='wecom'?'wxwork':source):''}
    });
    const path=stdout.trim();
    if(/^[a-z]:\\[^\r\n"]+$/i.test(path)&&basename(path).toLowerCase()===name.toLowerCase())return path;
  }catch{}
}
export async function openDesktop(source,env,signal){
  const file=await desktopPath(source,env,signal);
  return startClient(file,[],env,signal);
}
function startClient(file,args,env,signal){
  if(!file||signal?.aborted)return false;
  return new Promise(resolve=>{
    const child=spawn(file,args,{env,shell:false,stdio:'ignore',detached:true});
    child.once('error',()=>resolve(false));
    child.once('spawn',()=>{child.unref();resolve(true)});
  });
}

// 只转交本次工作台或官方工具生成的授权地址。拒绝其他目标和非本机回调。
export function deviceLink(link,expected){
  if(typeof link!=='string'||link.length>2048||/[\s<>"'\\\x00-\x1f]/.test(link))return;
  let u;
  try{u=new URL(link)}catch{return}
  const codes=u.searchParams.getAll('user_code');
  if(u.href!==link||u.origin!=='https://accounts.feishu.cn'||u.pathname!=='/oauth/v1/device/verify'||
    u.hash||u.username||u.password||codes.length!==1||!/^[a-z0-9_-]{4,100}$/i.test(codes[0])||
    (expected!==undefined&&codes[0]!==expected)||
    [...u.searchParams.keys()].some(k=>!['user_code','flow_id','lang','locale'].includes(k)||
      u.searchParams.getAll(k).length!==1||!/^[a-z0-9_~.+=-]{1,512}$/i.test(u.searchParams.get(k))))return;
  return link;
}
export function consentArgs(source,link){
  if(typeof link!=='string'||link.length>4096||/[\s<>"'\\\x00-\x1f]/.test(link))return;
  let url;
  try{url=new URL(link)}catch{return}
  const p=url.searchParams;
  if(source==='feishu'&&deviceLink(link))
    return ['--','--open-url=feishu://applink/client/web_url/open?mode=window&url='+encodeURIComponent(link)];
  if(url.href!==link||url.username||url.password||url.hash||
    ['redirect_uri','client_id','response_type'].some(k=>p.getAll(k).length!==1||!p.get(k))||
    p.get('response_type')!=='code'||p.has('client_secret')||p.has('access_token'))return;
  const redirect=p.get('redirect_uri');
  const target=encodeURIComponent(link);
  if(source==='feishu'&&url.origin==='https://accounts.feishu.cn'&&url.pathname==='/open-apis/authen/v1/authorize'&&
    redirect==='http://127.0.0.1:17562/oauth/feishu'&&p.get('state')&&p.get('code_challenge')&&p.get('code_challenge_method')==='S256'){
    return ['--','--open-url=feishu://applink/client/web_url/open?mode=window&url='+target];
  }
  if(source==='dingtalk'&&url.origin==='https://login.dingtalk.com'&&url.pathname==='/oauth2/auth'&&
    /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/callback$/.test(redirect)&&URL.canParse(redirect)){
    return ['dingtalk://dingtalkclient/page/link?url='+target+'&pc_slide=true'];
  }
}
export async function openConsent(source,url,env,signal){
  const args=consentArgs(source,url);
  if(!args||signal?.aborted)return false;
  const file=await desktopPath(source,env,signal,true);
  return startClient(file,args,env,signal);
}

// 飞书网页登录使用独立回调端口。只把一次性授权码交给发起登录的进程。
export function feishuConsent({id,scopes,signal,onLink,port=17562,ttl=300000}){
  const problem='飞书授权未完成。请核对企业开通情况、回调地址或稍后重试。';
  check(/^cli_[a-zA-Z0-9]{6,64}$/.test(id)&&!signal?.aborted,problem);
  return new Promise((resolve,reject)=>{
    const state=randomBytes(32).toString('hex'),verifier=randomBytes(48).toString('base64url');
    const challenge=createHash('sha256').update(verifier).digest('base64url');
    let redirect,done=false;
    const server=createServer({maxHeaderSize:8192,headersTimeout:5000},(req,res)=>{
      const reply=(status,text)=>{
        res.writeHead(status,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store',
          'Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'",Connection:'close'});
        res.end(text);
      };
      if(done||req.method!=='GET'||req.headers.host!==redirect.host||!req.url.startsWith('/oauth/feishu?'))
        return reply(403,'无效请求。');
      const query=new URLSearchParams(req.url.slice(req.url.indexOf('?')+1));
      if(query.getAll('state').length!==1||query.get('state')!==state)return reply(403,'请回到原连接窗口。');
      const code=query.get('code');
      if(query.has('error')||query.getAll('code').length!==1||!code||code.length>2048){
        reply(400,'本次授权未完成。请返回 OpenFuZhuang。');return cancel();
      }
      reply(200,'已收到飞书回执。请切回 OpenFuZhuang 查看核验结果。');
      finish({code,verifier,redirect:redirect.href});
    });
    function finish(result){
      if(done)return;
      done=true;clearTimeout(timer);signal?.removeEventListener('abort',cancel);
      server.close();setTimeout(()=>server.closeAllConnections(),250).unref();
      if(result)resolve(result);else reject(new IntakeError(problem));
    }
    const cancel=()=>finish();
    const timer=setTimeout(cancel,ttl);
    signal?.addEventListener('abort',cancel,{once:true});
    server.once('error',cancel);
    server.listen(port,'127.0.0.1',()=>{
      if(done){server.close();return}
      redirect=new URL('http://127.0.0.1:'+server.address().port+'/oauth/feishu');
      const url=new URL('https://accounts.feishu.cn/open-apis/authen/v1/authorize');
      url.search=new URLSearchParams({client_id:id,response_type:'code',redirect_uri:redirect.href,state,
        scope:scopes.join(' '),code_challenge:challenge,code_challenge_method:'S256'}).toString();
      Promise.resolve().then(()=>onLink(url.href)).catch(cancel);
    });
  });
}
