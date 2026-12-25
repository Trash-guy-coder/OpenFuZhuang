// 一次只接收本次新建目录中的一份导出表。永远不枚举桌面、下载目录或保存位置的其他文件。
import {lstat,mkdir,open,readdir,realpath,rmdir} from 'node:fs/promises';
import {constants} from 'node:fs';
import {extname,join} from 'node:path';
import {rootDir} from './office-batch.mjs';
import {verifyDestination} from './office-destination.mjs';
import {fileSource} from './report-sources.mjs';
import {reportPartLimit,reportHint} from './local-workbook.mjs';
import {spoolReport,memoryThreshold} from './erp-storage.mjs';
import {digest} from './office-values.mjs';
import {key} from './prep-model.mjs';
import {check,IntakeError} from './transport.mjs';

const changed='接收目录或原表已变化，请直接选择导出的原表重新核对。';
const expired='本次接收已到期。原文件仍在本机，可直接选择文件。';
const sameFile=(a,b)=>a.dev===b.dev&&a.ino===b.ino&&a.birthtimeMs===b.birthtimeMs;
const sameSize=(a,b)=>sameFile(a,b)&&a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs;
const validFile=s=>s.isFile()&&!s.isSymbolicLink()&&s.nlink===1;
export async function createInbox(source,destination,clock,signal){
  const vendor=fileSource(source);
  await verifyDestination(destination);
  const root=await rootDir(destination.root,!!destination.custom);
  const id=key(),folder=join(root,'接收_'+vendor.name.replaceAll(' ','')+'_'+id.slice(0,10));
  signal.throwIfAborted();
  await mkdir(folder,{mode:0o700});
  const stat=await lstat(folder);
  check(stat.isDirectory()&&!stat.isSymbolicLink()&&await realpath(folder)===folder,changed);
  return {source,id,folder,stat,until:clock()+10*60*1000};
}
export async function verifyInbox(b){
  const s=await lstat(b.folder);
  check(s.isDirectory()&&!s.isSymbolicLink()&&sameFile(s,b.stat)&&await realpath(b.folder)===b.folder,changed);
  return b.folder;
}
export async function releaseInbox(b){
  // rmdir 只能移除仍是本次所建且为空的目录。绝不清理用户导出的文件。
  if(b)try{await rmdir(await verifyInbox(b))}catch{}
}
async function findOne(b){
  const folder=await verifyInbox(b),entries=await readdir(folder,{withFileTypes:true});
  const matches=entries.filter(d=>!/^(\.|~\$)/.test(d.name)&&/\.(xlsx|xls|csv|tsv)$/i.test(d.name));
  check(matches.length<=1,'本次接收目录里有多份报表。请直接点选要清洗的那一份。');
  if(!matches.length)return;
  const d=matches[0],path=join(folder,d.name),ext=extname(d.name).slice(1).toLowerCase();
  check(d.isFile()&&!d.isSymbolicLink(),changed);
  const stat=await lstat(path);
  check(validFile(stat)&&await realpath(path)===path,changed);
  check(stat.size<=reportPartLimit(ext),reportHint);
  return {path,stat,ext};
}
async function snapshot(b,found,signal){
  const file=await open(found.path,constants.O_RDONLY|(constants.O_NOFOLLOW||0));
  let result;
  try{
    signal.throwIfAborted();
    const stat=await file.stat();
    check(validFile(stat)&&sameSize(stat,found.stat),changed);
    if(stat.size>memoryThreshold){
      const stream=file.createReadStream({autoClose:false,highWaterMark:1024*1024,start:0,end:stat.size-1});
      result=await spoolReport(stream,stat.size,signal);
      check(result.bytes.size===stat.size,changed);
    }else{
      const bytes=Buffer.alloc(stat.size);
      for(let pos=0;pos<bytes.length;){
        signal.throwIfAborted();
        const {bytesRead}=await file.read(bytes,pos,Math.min(1024*1024,bytes.length-pos),pos);
        check(bytesRead>0,changed);pos+=bytesRead;
      }
      result={bytes,hash:digest(bytes)};
    }
    const after=await findOne(b);
    check(after&&after.path===found.path&&sameSize(stat,after.stat)&&sameSize(stat,await file.stat()),changed);
    return result;
  }catch(e){result?.close?.();throw e}finally{await file.close()}
}
export async function checkInbox(b,clock,signal){
  check(clock()<b.until,expired);
  try{
    const found=await findOne(b);
    if(!found?.stat.size){b.last=null;return {waiting:'empty'}}
    if(!b.last||b.last.path!==found.path||!sameSize(b.last.stat,found.stat)){
      b.last={...found,at:clock()};return {waiting:'writing'};
    }
    if(clock()-b.last.at<1100)return {waiting:'writing'};
    const current=await snapshot(b,found,signal),hash=current.hash;
    if(b.last.hash!==hash){current.close?.();b.last={...found,at:clock(),hash};return {waiting:'writing'}}
    return {...current,ext:found.ext};
  }catch(e){
    if(['ENOENT','EBUSY','EACCES','EPERM'].includes(e.code)){
      await verifyInbox(b).catch(()=>{throw new IntakeError(changed)});
      b.last=null;return {waiting:'writing'};
    }
    throw e;
  }
}
export async function recheckInbox(b,hash,signal){
  try{
    const found=await findOne(b);
    check(found&&b.last?.path===found.path&&sameSize(found.stat,b.last.stat),changed);
    const current=await snapshot(b,found,signal);
    try{check(current.hash===hash,changed)}finally{current.close?.()}
  }catch{throw new IntakeError(changed)}
}
