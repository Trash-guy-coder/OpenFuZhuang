// 仅供 Windows 桌面入口使用。独立的临时浏览器目录使已有浏览器进程不接管全屏请求。
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,lstat,realpath,rm} from 'node:fs/promises';
import {join,dirname,basename} from 'node:path';
import {tmpdir} from 'node:os';
import {childEnvironment} from './office-cli.mjs';

const execute=promisify(execFile);
const prefix='ofz-office-window-';
const shell=env=>join(env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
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
    edge?'--inprivate':'--incognito','--new-window','--start-fullscreen',address];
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
    child.once('exit',()=>{
      onExit?.();
      discard(root,dir).catch(()=>{});
    });
    return {
      async activate(){
        if(child.exitCode!==null||!Number.isSafeInteger(child.pid)||child.pid<=0)return;
        // 只在用户刚刚完成外部授权时尝试带回本次工作台。
        const command="(New-Object -ComObject WScript.Shell).AppActivate([int]$env:OFZ_WINDOW_PID) | Out-Null";
        await execute(shell(env),['-NoProfile','-NonInteractive','-Command',command],
          {env:{...env,OFZ_WINDOW_PID:String(child.pid)},timeout:3000,windowsHide:true}).catch(()=>{});
      }
    };
  }catch{await discard(root,dir)}
}
