import {open,lstat} from 'node:fs/promises';
import {basename,resolve} from 'node:path';
// 保留实际文件长度与 64 位偏移。不能依赖旧环境中可能截断 4 GiB 以上文件的 Blob.size。
export async function localFile(path,max=8*1024**3){
  if(typeof path!=='string'||!path||/^(?:\\\\|\/\/)/.test(path)||/^(?:\\\\|\/\/)/.test(resolve(path)))throw Error('请选择本机文件。');
  const absolute=resolve(path),source=await lstat(absolute);
  if(!source.isFile()||source.isSymbolicLink()||source.size>max)throw Error('请传入大小符合限制的本机普通文件。');
  async function read(start,end){
    if(end-start>32*1024**2)throw Error('请分片读取报表或照片。');
    const fp=await open(absolute,'r');
    try{
      const now=await fp.stat();
      if(!now.isFile()||now.ino!==source.ino||now.dev!==source.dev||now.size!==source.size||now.mtimeMs!==source.mtimeMs)throw Error('读取期间文件发生变化，请重新选择。');
      const out=Buffer.alloc(end-start);
      for(let at=0;at<out.length;){
        const {bytesRead}=await fp.read(out,at,out.length-at,start+at);
        if(!bytesRead)throw Error('读取不完整，请检查文件是否变化。');
        at+=bytesRead;
      }
      return out.buffer;
    }finally{await fp.close()}
  }
  function view(start,end){
    const size=end-start;
    const normalize=k=>k<0?Math.max(0,size+k):Math.min(size,k);
    return {size,arrayBuffer:()=>read(start,end),slice(from=0,to=size){
      const a=normalize(from),b=normalize(to);
      return view(start+a,start+Math.max(a,b));
    }};
  }
  return {name:basename(absolute),blob:view(0,source.size)};
}
