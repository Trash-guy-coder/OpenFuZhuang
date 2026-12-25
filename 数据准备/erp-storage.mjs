// 本机大文件暂存。只接收当前请求体，不接收任何来访者提供的路径或文件名。
import {createHash,randomUUID} from 'node:crypto';
import {closeSync,fstatSync,lstatSync,openSync,readSync,realpathSync,unlinkSync,writeSync,createReadStream} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {check,IntakeError} from './transport.mjs';
import {digest} from './office-values.mjs';

const MiB=1024*1024;
export const memoryThreshold=24*MiB;
export const pictureVolume=3*1024*MiB;
const space='本机临时空间不足或不可写，请检查系统盘可用空间后重试。';
const changed='临时文件已变化或本次预览已结束，请重新选择报表。';

// 只持有文件句柄。支持删除打开文件的系统上立即移除目录项，最后一个句柄关闭即释放空间。
function scratch(){
  let fd,path,original,used=0;
  function detach(){
    if(!path||!original)return;
    try{
      const now=lstatSync(path);
      if(!now.isSymbolicLink()&&now.isFile()&&now.dev===original.dev&&now.ino===original.ino){
        unlinkSync(path);path=null;
      }
    }catch{/* 文件可能仍被系统占用，关闭后重试。 */}
  }
  function close(){
    if(fd!==undefined){try{closeSync(fd)}finally{fd=undefined;detach()}}
  }
  try{
    path=join(realpathSync.native(tmpdir()),'ofz-'+randomUUID()+'.tmp');
    fd=openSync(path,'wx+',0o600);original=fstatSync(fd);
    detach();
  }catch{close();throw new IntakeError(space)}
  function append(b){
    const position=used;
    try{
      for(let i=0;i<b.length;){
        const n=writeSync(fd,b,i,b.length-i,used);
        if(!n)throw Error();
        i+=n;used+=n;
      }
    }catch{throw new IntakeError(space)}
    return position;
  }
  function read(pos,length){
    check(fd!==undefined&&Number.isSafeInteger(pos)&&Number.isSafeInteger(length)&&pos>=0&&length>=0&&
      length<=64*MiB&&pos+length<=used,changed);
    const b=Buffer.allocUnsafeSlow(length);
    for(let i=0;i<length;){
      const n=readSync(fd,b,i,length-i,pos+i);
      check(n>0,changed);i+=n;
    }
    return b;
  }
  return {append,read,close};
}
// 供工作台分片计算摘要和 ZIP 随机读取，只暴露这一份文件的字节范围。
class ReportPart{
  #read;
  #start;
  constructor(read,start,size){
    this.#read=read;this.#start=start;this.size=size;
    Object.freeze(this);
  }
  slice(begin=0,end=this.size){
    const index=v=>Math.min(this.size,Math.max(0,v<0?this.size+v:v));
    const start=index(begin);
    return new ReportPart(this.#read,this.#start+start,Math.max(0,index(end)-start));
  }
  async arrayBuffer(){return this.#read(this.#start,this.size).buffer}
}
export const reportBlob=data=>Buffer.isBuffer(data)?new Blob([data]):
  data instanceof ReportPart||data instanceof Blob?data:null;

// 原表在核对子表后才读图，台账在确认采纳后才写图。预览可持有本次上传的只读句柄，
// 不复制整份 XLSX。请求结束和预览结束各释放一次，重复释放不会影响其他持有者。
const handles=new WeakMap();
// 核对页可以延长有效期。开始保存时暂停倒计时，避免大图还没写完就失去原文件。
export function holdPreview(bytes,preview,clock,expire){
  const release=handles.get(bytes)?.();
  if(!release)return;
  let timer,closed=false;
  function pause(){clearTimeout(timer)}
  function close(){if(!closed){closed=true;pause();release()}}
  function resume(){
    if(closed)return;
    pause();
    timer=setTimeout(()=>{
      if(clock()<preview.until)return resume();
      close();expire();
    },Math.max(1,preview.until-clock()));
    timer.unref();
  }
  resume();
  return {pause,resume,close};
}
export async function spoolReport(input,limit,signal){
  const file=scratch(),hash=createHash('sha256');
  let size=0;
  try{
    for await(const b of input){
      signal?.throwIfAborted();
      size+=b.length;
      check(size<=limit,'文件合计超过 2 GB（2,048 MiB），请分批处理。');
      hash.update(b);file.append(b);
    }
    signal?.throwIfAborted();
    const bytes=new ReportPart(file.read,0,size);
    let users=0;
    function acquire(){
      users++;
      let held=true;
      return ()=>{
        if(!held)return;
        held=false;
        if(--users===0){handles.delete(bytes);file.close()}
      };
    }
    handles.set(bytes,acquire);
    return {bytes,hash:hash.digest('hex'),close:acquire()};
  }catch(e){file.close();throw e}
}
export async function hashBlob(blob,signal){
  const h=createHash('sha256');
  for(let i=0;i<blob.size;i+=4*MiB){
    signal?.throwIfAborted();
    const b=await blob.slice(i,i+4*MiB).arrayBuffer();
    check(b.byteLength===Math.min(4*MiB,blob.size-i),changed);
    h.update(new Uint8Array(b));
  }
  return h.digest('hex');
}
export async function fileDigest(path,signal){
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(path,{highWaterMark:1024*1024,signal}))hash.update(chunk);
  return hash.digest('hex');
}
function readBack(file,offset,length,hash){
  return ()=>{
    const b=file.read(offset,length);
    check(digest(b)===hash,changed);
    return b;
  };
}
// 小图留在内存，大批内嵌图按摘要仅暂存一次。翻页或导出时逐张重核，不保留原文件路径。
export function photoStore(){
  let file,held=0;
  return {
    keep(image){
      if(image.readBytes||!image.bytes||image.length!==undefined)return;
      const length=image.bytes.length;
      image.length=length;
      if(held+length<=memoryThreshold){held+=length;return}
      file??=scratch();
      const offset=file.append(image.bytes);
      image.readBytes=readBack(file,offset,length,image.hash);
      delete image.bytes;
    },
    close(){file?.close();file=null}
  };
}
