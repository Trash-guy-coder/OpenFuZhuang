// 仅供 Windows 桌面入口使用。独立的临时浏览器目录使已有浏览器进程不接管最大化请求。
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,lstat,realpath,rm} from 'node:fs/promises';
import {join,dirname,basename} from 'node:path';
import {tmpdir,homedir} from 'node:os';
import {createHash} from 'node:crypto';
import {createServer,createConnection} from 'node:net';
import {childEnvironment} from './office-cli.mjs';

const execute=promisify(execFile);
const prefix='ofz-office-window-';
const shell=env=>join(env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
// 仅在用户再次启动或完成授权时恢复自己的最小化窗口。加载超时不会改变用户设置的窗口状态。
const focusBrowser=String.raw`
  $ErrorActionPreference='Stop'
  $browser=Get-Process -Id ([int]$env:OFZ_WINDOW_PID) -ErrorAction Stop
  if($browser.ProcessName -notin 'chrome','msedge' -or $browser.MainWindowHandle -eq [IntPtr]::Zero){exit 0}
  if($env:OFZ_WINDOW_RESTORE -eq '1'){
    try{
      Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
      $ui=[System.Windows.Automation.AutomationElement]::FromHandle($browser.MainWindowHandle)
      if($ui.Current.ProcessId -eq $browser.Id){
        $win=$ui.GetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern)
        if($win.Current.WindowVisualState -eq [System.Windows.Automation.WindowVisualState]::Minimized -and $win.Current.CanMaximize){
          $win.SetWindowVisualState([System.Windows.Automation.WindowVisualState]::Maximized)
        }
      }
    }catch{}
  }
  if(!$browser.HasExited){(New-Object -ComObject WScript.Shell).AppActivate($browser.Id) | Out-Null}`;
const detect=String.raw`
  $ErrorActionPreference='SilentlyContinue'
  [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
  $key='HKCU:\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\http\UserChoice'
  $default=(Get-ItemProperty -LiteralPath $key -Name ProgId).ProgId
  $edge='Microsoft\Edge\Application\msedge.exe'
  $chrome='Google\Chrome\Application\chrome.exe'
  $browsers=if($default -like 'MSEdgeHTM*'){@($edge,$chrome)}else{@($chrome,$edge)}
  foreach($relative in $browsers){
    $signer=if($relative -eq $edge){'Microsoft Corporation'}else{'Google LLC'}
    foreach($root in @($env:ProgramFiles,[Environment]::GetEnvironmentVariable('ProgramFiles(x86)'),$env:LOCALAPPDATA)){
      if(!$root){continue}
      $path=Join-Path $root $relative
      if(!(Test-Path -LiteralPath $path -PathType Leaf)){continue}
      $signature=Get-AuthenticodeSignature -LiteralPath $path
      if($signature.Status -eq 'Valid' -and $signature.SignerCertificate.GetNameInfo('SimpleName',$false) -eq $signer){
        Write-Output ([IO.Path]::GetFullPath($path))
        exit 0
      }
    }
  }
  exit 1`;

export function windowArgs(address,dir,edge=false){
  if(typeof address!=='string'||!/^http:\/\/127\.0\.0\.1:[1-9]\d{3,4}\/#[0-9a-f]{64}$/.test(address)||!URL.canParse(address))
    throw Error('本机连接页地址无效。');
  return ['--user-data-dir='+dir,'--no-first-run','--no-default-browser-check','--disable-background-mode',
    '--disable-background-networking','--disable-sync','--disable-component-update','--disable-search-engine-choice-screen',
    edge?'--inprivate':'--incognito','--new-window','--start-maximized',address];
}

async function discard(root,dir){
  // 只清理由本次启动创建的目录。不跟随被替换的目录或链接。
  if(!dir||dirname(dir)!==root||!/^ofz-office-window-[A-Za-z0-9]{6}$/.test(basename(dir)))return;
  try{
    const stat=await lstat(dir);
    if(!stat.isDirectory()||stat.isSymbolicLink()||await realpath(dir)!==dir)return;
    await rm(dir,{recursive:true,maxRetries:5,retryDelay:250});
  }catch{}
}

export async function openWindow(address,{onExit}={}){
  if(process.platform!=='win32')return;
  const env=childEnvironment();
  let root,dir;
  try{
    const {stdout}=await execute(shell(env),['-NoProfile','-NonInteractive','-Command',detect],
      {env,windowsHide:true,timeout:6500,maxBuffer:4096,encoding:'utf8'});
    const exe=stdout.trim();
    if(!/^[a-z]:\\[^\r\n"]+\\(?:msedge|chrome)\.exe$/i.test(exe))return;
    root=await realpath(tmpdir());
    dir=await mkdtemp(join(root,prefix));
    const args=windowArgs(address,dir,basename(exe).toLowerCase()==='msedge.exe');
    const child=spawn(exe,args,{env,shell:false,stdio:'ignore',detached:true});
    await new Promise((ok,fail)=>{
      child.once('error',fail);
      child.once('spawn',ok);
    });
    child.once('exit',(code,signal)=>{
      onExit?.(code,signal);
      discard(root,dir).catch(()=>{});
    });
    let raising;
    return {
      async activate(restore=true){
        if(child.exitCode!==null||child.signalCode!==null||!Number.isSafeInteger(child.pid)||child.pid<=0)return;
        if(raising)return raising;
        raising=execute(shell(env),['-NoProfile','-NonInteractive','-Command',focusBrowser],
          {env:{...env,OFZ_WINDOW_PID:String(child.pid),OFZ_WINDOW_RESTORE:restore?'1':'0'},timeout:4000,windowsHide:true})
          .catch(()=>{}).finally(()=>{raising=undefined});
        return raising;
      }
    };
  }catch{await discard(root,dir)}
}

// 同一 Windows 登录会话重复点击快捷方式时仅请求置前。管道不接收地址、文件、凭据或命令参数。
export async function desktopInstance(name=homedir()+'|'+(process.env.SESSIONNAME||'')){
  if(process.platform!=='win32')return {bind(){},release(){}};
  const path='\\\\.\\pipe\\OpenFuZhuang-'+createHash('sha256').update(name).digest('hex').slice(0,28);
  let focus,queued=false,released=false;
  const server=createServer(socket=>{
    socket.unref();socket.on('error',()=>{});socket.end('OK');
    if(focus)Promise.resolve(focus()).catch(()=>{});else queued=true;
  });
  const listen=()=>new Promise((ok,bad)=>{
    server.once('error',bad);
    server.listen({path,exclusive:true},()=>{server.off('error',bad);server.unref();ok()});
  });
  try{await listen()}catch(e){
    if(!['EADDRINUSE','EACCES'].includes(e.code))throw e;
    const seen=await new Promise(resolve=>{
      const client=createConnection({path});let answer='';
      const end=()=>{client.destroy();resolve(answer==='OK')};
      client.setTimeout(1500,end);
      client.on('error',end);client.on('end',end);
      client.on('data',b=>{answer+=b.toString('ascii');if(answer.length>=2)end()});
    });
    if(seen)return null;
    await listen();
  }
  return {bind(activate){
    focus=activate;
    if(queued){queued=false;Promise.resolve(activate()).catch(()=>{})}
  },release(){
    if(released)return;
    released=true;focus=null;server.close();
  }};
}
// 页面被遮挡时，首次绘制和 visible 回执都可能很晚。只有进程退出才代表窗口消失。
export async function launchDesktop({createOffice,openLocal,start=openWindow,onReady,onLaunchError,schedule=setTimeout,instance}){
  let workbench,visible=false,exited=false,fallback=false,closed=false,timer;
  const activate=async(restore=true)=>{
    if(!exited&&!closed&&!fallback)await workbench?.activate(restore);
  };
  function onClosed(){
    if(closed)return;
    closed=true;clearTimeout(timer);instance?.release();
  }
  const service=await createOffice({autoLaunch:false,full:true,desktop:true,onClosed,
    onVisible(){
      if(closed||visible)return;
      visible=true;clearTimeout(timer);onReady?.();
    },onAuthorized:()=>activate()});
  function close(){
    if(closed)return;
    onClosed();service.close();
  }
  async function useDefault(){
    if(visible||fallback||closed)return;
    fallback=true;
    try{await openLocal(service.address)}
    catch{throw Object.assign(Error('浏览器未能启动。'),{code:'OFZ_BROWSER'})}
  }
  try{
    workbench=await start(service.address,{onExit(code,signal){
      if(exited||fallback||closed)return;
      exited=true;clearTimeout(timer);
      if(visible||code===0||signal)close();
      else useDefault().catch(error=>{
        if(closed)return;
        close();onLaunchError?.(error);
      });
    }});
    if(!workbench)await useDefault();
    else if(!visible&&!exited&&!closed){
      timer=schedule(()=>{
        if(!visible&&service.status().state==='idle')activate(false).catch(()=>{});
      },5000);
      timer.unref?.();
    }
    instance?.bind(activate);
    return {close};
  }catch(e){close();throw e}
}
