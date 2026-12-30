// 只从确认过的记录生成下载参数，不接受用户或单元格提供的命令、输出路径。
import {setTimeout as delay} from 'node:timers/promises';
import {spawn} from 'node:child_process';
import {mkdtemp,readdir,readFile,lstat,realpath,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {workbookKinds} from './ding-documents.mjs';
import {check,IntakeError,officeReadReply} from './transport.mjs';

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
// 只认可本次指定的输出位置。工具的提示、路径和错误原文都不交给页面。
const badReply='钉钉导出回执无法核对。请更新钉钉工具后重试。';
const exportFailed='钉钉未能导出所选表格，请核对查看和下载权限。';
function failedExport(stderr,stdout,csv){
  // 只按官方工具的结构化类别给出固定提示。不要转发可能含临时地址的错误原文。
  for(const value of [stderr,stdout]){
    if(!value||value.length>65536)continue;
    let error;
    try{error=JSON.parse(value)?.error}catch{continue}
    if(!error)continue;
    if(['permission','forbidden','access_denied'].includes(error.category))
      return new IntakeError('钉钉拒绝读取，请确认当前账号有权查看并导出这张表。');
    if(['auth','authentication','unauthorized'].includes(error.category))
      return new IntakeError('钉钉授权已失效，请返回平台选择并重新连接。');
    if(['network','timeout'].includes(error.category))
      return new IntakeError('钉钉导出连接中断或超时，请检查网络后再试。');
    if(csv&&error.category==='validation')return new IntakeError('单张工作表未能完整读取，请检查数据量和工具版本，或改读整份表格。');
    if(error.category==='validation')return new IntakeError('钉钉工具未能处理本次导出，请检查文件类型和工具版本。');
  }
  return new IntakeError(csv?'钉钉未返回完整的单表数据，请核对工作表大小和读取权限。':exportFailed);
}
function exportReply(text,dir,name){
  if(!text)return {};
  const same=path=>typeof path==='string'&&[name,'./'+name,'.\\'+name,join(dir,name),join(dir,name).replaceAll('\\','/')].includes(path);
  // sheet export 有两种成功输出。部分版本在末行前还会写入进度。
  const lines=text.split(/\r?\n/);
  let pos=0;
  while(pos<lines.length-1&&/^(?:\[?\d{1,3}%\]?|正在|等待|提交导出|开始|轮询|导出任务|查询导出|下载中|任务已提交)/.test(lines[pos])
    &&!/[{}]|失败|错误|截断|未完成|取消|error|fail|partial|truncat/i.test(lines[pos]))pos++;
  const body=lines.slice(pos).join('\n').trim();
  const done=/^导出完成\s*[:：]\s*(.+)$/.exec(body);
  if(done){check(same(done[1]),badReply);return {}}
  let result;
  try{result=officeReadReply('dingtalk',JSON.parse(body))}catch{throw new IntakeError(badReply)}
  check(result&&typeof result==='object'&&!Array.isArray(result),badReply);
  for(const v of [result,result.data,result.result,result.data?.result])if(v&&typeof v==='object'){
    check(!v.error&&!v.errors?.length&&!v.warning&&v.success!==false&&v.ok!==false&&v.complete!==false&&
      !v.partial&&!v.partialSuccess&&!v.partial_success&&!v.truncated&&!v.hasMore&&!v.has_more&&
      !/^(?:error|fail(?:ed|ure)?|partial(?:_success)?|processing|pending|cancelled)$/i.test(v.status)&&
      [v.code,v.errcode].every(c=>c==null||[0,'0','OK','Success'].includes(c)),exportFailed);
    for(const p of [v.outputPath,v.output_path])check(p==null||same(p),badReply);
  }
  return result;
}
function run(exe,args,cwd,env,signal,source,book){
  check(exe,unavailable);
  signal?.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const child=spawn(exe,args,{cwd,env,shell:false,windowsHide:true,stdio:['ignore','pipe',book?'pipe':'ignore']});
    let size=0,failed=false,timeout=false,over=false,errSize=0;
    const parts=[],errors=[];
    const stop=()=>{failed=true;child.kill()};
    const timer=setTimeout(()=>{timeout=true;stop()},book?330000:100000);
    signal?.addEventListener('abort',stop,{once:true});
    child.stdout.on('data',d=>{
      size+=d.length;
      if(size>(book?.csv?24:8)*1024*1024){over=true;return stop()}
      if(!failed)parts.push(d);
    });
    child.stderr?.on('data',d=>{errSize+=d.length;if(errSize<=65536)errors.push(d)});
    child.on('error',()=>{failed=true});
    child.once('close',code=>{
      clearTimeout(timer);signal?.removeEventListener('abort',stop);
      if(signal?.aborted)return reject(new IntakeError('本次读取已取消。'));
      if(book){
        if(over)return reject(new IntakeError(book.csv?'单张工作表超过 24 MiB，请改用整份表格。':badReply));
        if(timeout)return reject(new IntakeError('等待钉钉导出超时，请稍后再试。'));
        if(failed)return reject(new IntakeError('钉钉工具未能启动，请检查安装位置。'));
        if(code!==0)return reject(failedExport(Buffer.concat(errors),size<=65536?Buffer.concat(parts):null,book.csv));
        if(book.csv){
          const bytes=Buffer.concat(parts);
          if(!bytes.length)return reject(new IntakeError('钉钉没有返回工作表数据，请选择有表头和记录的工作表。'));
          const head=bytes.subarray(0,1024).toString('utf8').trimStart();
          if(/^\{\s*"(?:error|status|success|result|data|partial|truncated)"\s*:/.test(head))
            return reject(new IntakeError('钉钉未返回可核对的工作表数据，请检查工具版本。'));
          return resolve(bytes);
        }
        try{return resolve(exportReply(Buffer.concat(parts).toString('utf8').trim(),cwd,book.name))}
        catch(e){return reject(e instanceof IntakeError?e:new IntakeError(badReply))}
      }
      if(code!==0||failed)return reject(new IntakeError(unavailable));
      try{
        const out=Buffer.concat(parts).toString('utf8').trim();
        const result=out?officeReadReply(source,JSON.parse(out)):{};
        for(const v of [result,result?.data,result?.result])if(v&&typeof v==='object')
          check(!v.error&&v.success!==false&&v.ok!==false&&!v.truncated&&!v.partial&&
            [v.code,v.errcode].every(c=>c==null||[0,'0','OK','Success'].includes(c)),unavailable);
        resolve(result);
      }catch{reject(new IntakeError(unavailable))}
    });
  });
}
// 路径和扩展名只由已验证的文件类型确定。既不接收远端建议的文件名，也不返回下载 URL。
export function dingWorkbookCommand(kind,key){
  check(workbookKinds.includes(kind)&&id(key),invalid);
  const ext=kind==='sheet'?'xlsx':kind;
  const name='workbook.'+ext;
  return {name,ext,args:[...(kind==='sheet'?['sheet','export']:['drive','download']),
    '--node',key,'--output','./'+name,'--format','json']};
}
// 只重试本机短暂的文件占用，不重发任何平台导出请求。
// Windows 在工具退出后可能继续占用导出文件数秒。每次最多等 2 秒，累计退避不超过 33.1 秒。
const fileLockRetries=20;
async function localStep(stage,signal,operation,retries=5){
  for(let n=0;;n++){
    signal?.throwIfAborted();
    try{return await operation()}
    catch(e){
      signal?.throwIfAborted();
      if(e instanceof IntakeError)throw e;
      if(['EBUSY','EPERM','EACCES','ENOTEMPTY'].includes(e.code)&&n<retries){
        await delay(Math.min(2000,100*2**n),undefined,{signal});continue;
      }
      if(['ENOSPC','EDQUOT'].includes(e.code))throw new IntakeError('系统临时目录空间不足，请腾出空间后重试。');
      const why=e.code==='ENOENT'?'文件或目录不存在。':['EBUSY','EPERM','EACCES','ENOTEMPTY'].includes(e.code)?'文件仍被占用或没有访问权限。':'请检查本机临时目录。';
      throw new IntakeError(stage+'失败。'+why);
    }
  }
}
export async function loadDingWorkbook(exe,env,item,profile,signal,sheetId){
  signal?.throwIfAborted();
  const {name,ext,args}=dingWorkbookCommand(item.kind,item.key);
  const account=profile?['--profile',profile]:[];
  if(sheetId!==undefined){
    check(item.kind==='sheet'&&id(sheetId),'所选工作表已失效。');
    // 单表接口直接向 stdout 返回 CSV，默认超限即失败，不请求截断结果。
    const bytes=await run(exe,['sheet','export-csv','--node',item.key,'--sheet-id',sheetId,
      '--value-render-option','formatted_value',...account],undefined,env,signal,'dingtalk',{csv:true});
    return {ext:'csv',bytes};
  }
  const dir=await localStep('创建表格临时目录',signal,async()=>mkdtemp(join(await realpath(tmpdir()),'ofz-ding-sheet-')));
  try{
    await run(exe,[...args,...account],dir,env,signal,'dingtalk',{name});
    return await localStep('读取钉钉导出的临时表格',signal,async()=>{
      const path=join(dir,name),files=await readdir(dir);
      check(files.length===1&&files[0]===name,'钉钉导出结束，但没有找到唯一的预期文件。请检查临时目录和下载权限。');
      const info=await lstat(path);
      check(info.isFile()&&!info.isSymbolicLink()&&info.nlink===1&&await realpath(path)===path&&info.size>0,'钉钉导出文件为空或路径异常，请重新选表。');
      const limit=ext==='xlsx'?256:24;
      check(info.size<=limit*1024*1024,'这份文件超过 '+limit+' MiB，请从钉钉导出后使用本机报表入口。');
      const bytes=await readFile(path,{signal});
      check(bytes.length===info.size&&(ext!=='xlsx'||bytes.length>4&&bytes.readUInt32LE(0)===0x04034b50),
        '钉钉导出的表格不完整或格式异常，请核对文件后重试。');
      return {ext,bytes};
    },fileLockRetries);
  }finally{
    // 取消后仍需完成同一临时目录的清理。清理最终失败时不进入核对或交付。
    await localStep('清理钉钉临时副本',undefined,()=>rm(dir,{recursive:true,force:true}),fileLockRetries);
  }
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
    const result=await run(exe,args,dir,env,signal,t.source);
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
