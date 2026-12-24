// 只从确认过的记录生成下载参数，不接受用户或单元格提供的命令、输出路径。
import {spawn} from 'node:child_process';
import {mkdtemp,readdir,readFile,lstat,realpath,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {check,IntakeError} from './transport.mjs';

export const fileLimit=32*1024*1024;
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_][\w.-]{0,255}$/.test(x);
const invalid='未取得可核实的附件标识。';
const unavailable='官方工具未能读取该资料，请核对账号、权限、文件是否有效及工具版本。';
export function wecomFile(s,image=false){
  if(typeof s!=='string'||s.length>1024||/[\s\\<>"']/.test(s))return false;
  if(!image&&/^\*ss\*[a-zA-Z0-9_./+=:-]+$/.test(s))return true;
  try{
    const u=new URL(s);
    return u.protocol==='https:'&&!u.port&&!u.username&&!u.password&&!u.hash&&
      (image?/^[a-z0-9-]+\.qpic\.cn$/.test(u.hostname):
        ['drive.weixin.qq.com','work.weixin.qq.com','doc.weixin.qq.com','wedrive.weixin.qq.com','drive.wecom.work','doc.wecom.work','docs.qq.com'].includes(u.hostname));
  }catch{return false}
}
export function assetCommand(t,file){
  const w=t.where;
  check(id(file.row)&&id(file.field),invalid);
  if(t.source==='feishu'){
    check(id(w.app)&&id(w.table)&&id(file.token)&&/^tbl/.test(w.table),invalid);
    return ['base','+record-download-attachment','--as','user','--base-token',w.app,'--table-id',w.table,
      '--record-id',file.row,'--file-token',file.token,'--output','./asset.bin','--format','json'];
  }
  if(t.source==='dingtalk'){
    check(id(w.base)&&id(w.table)&&id(file.token),invalid);
    return ['aitable','+record-download-attachment','--base-id',w.base,'--table-id',w.table,'--record-id',file.row,
      '--field-id',file.field,'--resource-id',file.token,'--output','asset.bin','--format','json'];
  }
  check(t.source==='wecom'&&!file.image&&wecomFile(file.token),invalid);
  return ['smartsheet','files','download','--json',JSON.stringify({url:file.token}),'--output-dir','.'];
}
export function documentCommand(t){
  const key=t.where.doc;
  check(id(key),'文档编号无效。');
  if(t.source==='feishu')return ['api','GET','/open-apis/docx/v1/documents/'+key+'/raw_content','--as','user','--format','json'];
  if(t.source==='dingtalk')return ['doc','read','--node',key,'--format','json'];
  check(t.source==='wecom','文档平台无效。');
  return ['doc','contents','get','--json',JSON.stringify({docid:key,content_type:'text'}),'--output-dir','.'];
}
function run(exe,args,cwd,env,signal){
  check(exe,unavailable);
  signal?.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const child=spawn(exe,args,{cwd,env,shell:false,windowsHide:true,stdio:['ignore','pipe','ignore']});
    let size=0,failed=false;
    const parts=[];
    const stop=()=>{failed=true;child.kill()};
    const timer=setTimeout(stop,100000);
    signal?.addEventListener('abort',stop,{once:true});
    child.stdout.on('data',d=>{
      size+=d.length;
      if(size>8*1024*1024)return stop();
      if(!failed)parts.push(d);
    });
    child.on('error',()=>{failed=true});
    child.once('close',code=>{
      clearTimeout(timer);signal?.removeEventListener('abort',stop);
      if(code!==0||failed||signal?.aborted)return reject(new IntakeError(unavailable));
      try{
        const out=Buffer.concat(parts).toString('utf8').trim();
        const result=out?JSON.parse(out):{};
        for(const v of [result,result?.data,result?.result])if(v&&typeof v==='object')
          check(!v.error&&v.success!==false&&v.ok!==false&&!v.truncated&&!v.partial&&
            [v.code,v.errcode].every(c=>c==null||[0,'0','OK','Success'].includes(c)),unavailable);
        resolve(result);
      }catch{reject(new IntakeError(unavailable))}
    });
  });
}
// 不跟随重定向。企微图片字段的官方图片域名与普通链接彻底分开。
async function wecomImage(url,signal){
  check(wecomFile(url,true),invalid);
  const until=AbortSignal.timeout(30000);
  const res=await fetch(url,{redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',
    signal:signal?AbortSignal.any([until,signal]):until});
  check(res.ok&&/^image\/(png|jpeg|gif|webp|bmp)(;|$)/i.test(res.headers.get('content-type')||'')&&
    Number(res.headers.get('content-length')||0)<=fileLimit,unavailable);
  let n=0;const chunks=[];
  for await(const b of res.body){n+=b.length;check(n<=fileLimit,unavailable);chunks.push(b)}
  return Buffer.concat(chunks);
}
export async function loadAsset(exe,env,t,file,parent,signal,profile=''){
  signal?.throwIfAborted();
  if(t.source==='wecom'&&file?.image)return wecomImage(file.token,signal);
  const args=file?assetCommand(t,file):documentCommand(t);
  if(profile&&t.source==='dingtalk')args.push('--profile',profile);
  const dir=await mkdtemp(join(parent,'.读取_'));
  try{
    const result=await run(exe,args,dir,env,signal);
    signal?.throwIfAborted();
    const list=await readdir(dir);
    if(list.length){
      check(list.length===1,unavailable);
      const path=join(dir,list[0]),info=await lstat(path);
      check(info.isFile()&&!info.isSymbolicLink()&&info.nlink===1&&await realpath(path)===path&&info.size>0&&
        info.size<=(file?fileLimit:6*1024*1024),unavailable);
      const bytes=await readFile(path,{signal});
      return file?bytes:new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    }
    const data=result?.data?.result??result?.data??result?.result??result;
    if(file){
      check(t.source==='wecom'&&typeof data?.file_content==='string'&&/^[A-Za-z0-9+/]+=*$/.test(data.file_content),unavailable);
      return Buffer.from(data.file_content,'base64');
    }
    const text=typeof data==='string'?data:data?.content??data?.markdown??data?.text;
    check(typeof text==='string'&&text.trim()&&!data.file_path,unavailable);
    return text;
  }finally{
    await rm(dir,{recursive:true,force:true,maxRetries:2});
  }
}
