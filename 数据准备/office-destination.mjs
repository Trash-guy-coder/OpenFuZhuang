// 桌面保存位置。目录由本机系统选择器返回，网页不能直接传入路径。
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomBytes} from 'node:crypto';
import {isAbsolute,join,resolve} from 'node:path';
import {constants} from 'node:fs';
import {access,lstat,readFile,realpath,rename,unlink,writeFile} from 'node:fs/promises';
import {childEnvironment} from './office-cli.mjs';
import {rootDir,safeDir} from './office-batch.mjs';
import {check,IntakeError} from './transport.mjs';

const file='保存位置.local.json';
const problem='保存位置不可用，请选择项目文件夹以外、有写入权限的本机文件夹。';
const missing='上次选择的文件夹不可用，请重新选择保存位置或恢复默认。';
const unsupported='无法打开文件夹选择器，请关闭系统对话框后重试。';
const dialog=String.raw`
  $ErrorActionPreference='Stop'
  [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
  Add-Type -AssemblyName System.Windows.Forms
  [Windows.Forms.Application]::EnableVisualStyles()
  $picker=[Windows.Forms.FolderBrowserDialog]::new()
  $owner=[Windows.Forms.Form]::new()
  try{
    $picker.Description=$env:OFZ_FOLDER_HINT
    $picker.ShowNewFolderButton=$true
    if([IO.Directory]::Exists($env:OFZ_FROM_FOLDER)){$picker.SelectedPath=$env:OFZ_FROM_FOLDER}
    else{$picker.SelectedPath=$env:USERPROFILE}
    $owner.ShowInTaskbar=$false
    $owner.StartPosition='CenterScreen'
    $owner.TopMost=$true
    $owner.Opacity=0
    $owner.Show()
    $owner.Activate()
    if($picker.ShowDialog($owner) -eq [Windows.Forms.DialogResult]::OK){
      $folder=$picker.SelectedPath
      if($folder -notmatch '^[a-z]:\\' -or [IO.DriveInfo]::new([IO.Path]::GetPathRoot($folder)).DriveType -eq 'Network'){
        [Console]::Write('invalid')
      }else{[Console]::Write($folder)}
    }
  }finally{
    $picker.Dispose()
    $owner.Dispose()
  }`;

export async function chooseWindowsFolder(start,signal,task=''){
  check(process.platform==='win32',unsupported);
  const env=childEnvironment();
  const hint=task?'选择「'+task+'」的任务单投递文件夹。请核对目录权限，只会投递该岗位的任务单。':'选择结果保存位置。每批资料会自动新建一个文件夹。';
  const exe=join(env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  try{
    const {stdout}=await promisify(execFile)(exe,['-NoProfile','-STA','-NonInteractive','-Command',dialog],
      {env:{...env,OFZ_FROM_FOLDER:start,OFZ_FOLDER_HINT:hint},signal,windowsHide:true,timeout:600000,encoding:'utf8',maxBuffer:128*1024});
    return stdout||null;
  }catch{throw new IntakeError(unsupported)}
}

// 只接受已经存在的本机目录。失效的历史路径不能触发自动建目录或写入别处。
export async function checkDestination(path){
  check(typeof path==='string'&&path.length>0&&path.length<32768&&isAbsolute(path)&&
    !/[\x00-\x1f]/.test(path)&&!/^[/\\]{2}/.test(path)&&safeDir(resolve(path)),problem);
  if(process.platform==='win32')check(/^[a-z]:[\\/]/i.test(path)&&!path.slice(2).includes(':'),problem);
  try{
    const stat=await lstat(path);
    check(stat.isDirectory()&&!stat.isSymbolicLink(),problem);
    const actual=await realpath(path);
    check(safeDir(actual),problem);
    await access(actual,constants.W_OK);
    return actual;
  }catch{throw new IntakeError(problem)}
}

export async function readDestination(base){
  const standard={root:base,custom:false,unavailable:false};
  try{
    const path=join(base,file);
    const stat=await lstat(path);
    check(stat.isFile()&&!stat.isSymbolicLink()&&stat.nlink===1&&stat.size<128*1024&&safeDir(await realpath(path)),problem);
    const data=JSON.parse(await readFile(path,'utf8'));
    check(data?.format==='ofz-destination/1',problem);
    if(data.folder===null)return standard;
    const root=await checkDestination(data.folder);
    check(root===data.folder,problem);
    return {root,custom:true,unavailable:false};
  }catch(e){
    if(e.code==='ENOENT')return standard;
    return {...standard,unavailable:true};
  }
}
async function rememberDirectory(base,value){
  const dir=await rootDir(base);
  const temporary=join(dir,'.ofz-location-'+randomBytes(12).toString('hex')+'.tmp');
  const bytes=JSON.stringify({format:'ofz-destination/1',folder:value})+'\n';
  await writeFile(temporary,bytes,{flag:'wx',mode:0o600});
  try{await rename(temporary,join(dir,file))}
  catch(e){await unlink(temporary).catch(()=>{});throw e}
}
export async function changeDestination(base,current,choose,signal,reset=false){
  const folder=reset?base:await choose(current.root,signal);
  signal.throwIfAborted();
  if(folder===null)return {...current,cancelled:true};
  const root=reset?base:await checkDestination(folder);
  signal.throwIfAborted();
  const custom=resolve(root)!==resolve(base);
  const value={root,custom,unavailable:false};
  try{await rememberDirectory(base,custom?root:null)}
  catch{return {...value,temporary:true}}
  return value;
}
export async function verifyDestination(current){
  check(!current.unavailable,missing);
  if(current.custom)check(await checkDestination(current.root)===current.root,missing);
}
