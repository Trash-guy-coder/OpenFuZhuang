// 只向本机已打开的批次发放临时图片编号。编号不携带文件名、云端令牌或路径。
import {open,unlink} from 'node:fs/promises';
import {join,basename,isAbsolute,resolve} from 'node:path';
import {check,IntakeError} from './transport.mjs';
import {readPicture,savedPictures} from './office-view.mjs';
import {rootDir,safeDir} from './office-batch.mjs';
import {attachmentType,digest} from './office-values.mjs';
import {key,isKey} from './prep-model.mjs';

const changed='款图暂时无法显示，请核对本机原附件。';
const gone='这张款图已过期，请重新打开本批。';
const ledgerDir=(root,id)=>join(root,'设计分工','配图_'+id);
const archiveFolder=dir=>typeof dir==='string'&&isAbsolute(dir)&&resolve(dir)===dir&&safeDir(dir)&&
  /^资料_设计开发_\d{8,14}_[a-f0-9]{10}$/.test(basename(dir));
const localFolder=dir=>typeof dir==='string'&&isAbsolute(dir)&&resolve(dir)===dir&&safeDir(dir)&&
  /^任务_设计开发_\d{8}_[a-f0-9]{10}$/.test(basename(dir));
export function imageFile(bytes){
  const sha=digest(bytes),path='附件/'+sha+attachmentType(bytes,'');
  return savedPictures([{sha,path,size:bytes.length}])[0];
}
function usable(files){
  return savedPictures((files||[]).map(f=>({path:f?.path,sha:f?.key,size:f?.size})));
}
// 小图和飞书候选图直接使用已读字节。大表按需解压单张图片，落盘和预览均复核大小与原图摘要。
async function checkedBytes(photos,f){
  const source=photos?.get(f.key);
  let bytes=source;
  if(!Buffer.isBuffer(source)){
    check(source?.size===f.size&&typeof source?.read==='function',changed);
    const raw=await source.read();
    bytes=Buffer.from(raw.buffer,raw.byteOffset,raw.byteLength);
  }
  check(bytes.length===f.size&&imageFile(bytes)?.path===f.path,changed);
  return bytes;
}
// 匹配预览取消时不留图。合并时只保存采纳行中的款图，原图目录、共享目录与个人任务表均不写入。
export async function saveLedgerPictures(root,j,plan,signal){
  if(!plan?.photoBytes?.size)return;
  check(isKey(j.id),changed);
  const selected=new Map();
  for(const r of j.data.rows)if(r.ledger===plan.stamp)for(const f of usable(r.ledgerPictures))
    if(plan.photoBytes.has(f.key))selected.set(f.key,f);
  return savePictures(ledgerDir(root,j.id),selected,plan.photoBytes,signal);
}
export async function saveLocalPictures(j,photos,signal){
  if(!photos?.size)return;
  check(localFolder(j.folder)&&await rootDir(j.folder,true)===j.folder,changed);
  const selected=new Map();
  for(const r of j.data.rows)for(const f of usable(r.localPictures))selected.set(f.key,f);
  check(selected.size===photos.size,changed);
  return savePictures(j.folder,selected,photos,signal);
}
async function savePictures(folder,selected,photos,signal){
  if(!selected.size)return;
  const dir=join(folder,'附件');
  check(await rootDir(dir)===dir,changed);
  const fresh=[];
  try{
    for(const [hash,f] of selected){
      signal.throwIfAborted();
      const bytes=await checkedBytes(photos,f);
      signal.throwIfAborted();
      const path=join(folder,f.path);
      let file;
      try{file=await open(path,'wx',0o600)}
      catch(e){if(e.code!=='EEXIST')throw e;await readPicture(folder,f);continue}
      // 大图在写入途中耗尽磁盘时，一并清理本轮新建的未写完整文件。
      fresh.push(path);
      try{await file.writeFile(bytes,{signal})}finally{await file.close()}
    }
    return fresh;
  }catch{
    await discardPictures(fresh);
    throw new IntakeError('款图未能保存。请核对本机保存位置或取消同步图片后重试。');
  }
}
export async function discardPictures(paths=[]){
  for(const path of paths)await unlink(path).catch(()=>{});
}
export function designPictures(root,clock){
  const handles=new Map(),rows=new Map(),styles=new Map(),temporary=new Set();
  let sample=[],job;
  function register(cache,kind,folder,file,plan){
    if(!cache.has(file.key)){
      const id=key(),ref={id,kind};
      handles.set(id,{folder,file,plan});cache.set(file.key,ref);
      if(plan)temporary.add(id);
    }
    return cache.get(file.key);
  }
  function clearPreview(){
    for(const id of temporary)handles.delete(id);
    temporary.clear();
  }
  function clear(){
    clearPreview();handles.clear();styles.clear();rows.clear();sample=[];job=null;
  }
  function bind(j){
    clear();job={id:j.id,rev:j.rev};
    const originals=new Map(),saved=new Map(),source=j.photoSource||j.folder;
    const local=localFolder(j.folder),archived=archiveFolder(source);
    for(const r of j.data.rows){
      const all=new Map();
      if(local)for(const f of usable(r.localPictures))all.set(f.key,register(originals,'original',j.folder,f));
      if(archived)for(const f of usable(r.keys?.pictures)){
        if(r.keys.hashes?.includes(f.key))all.set(f.key,register(originals,'original',source,f));
      }
      for(const f of usable(r.ledgerPictures))if(!all.has(f.key))
        all.set(f.key,register(saved,'ledger',ledgerDir(root,j.id),f));
      if(!all.size)continue;
      rows.set(r.ref,[...all.values()]);
      if(sample.length<6)sample.push({sheet:r.sheet,where:r.keys?.order?'读取序号 '+r.keys.order:'原行 '+r.row,
        caption:r.style||r.dev||r.meta.name||'',images:rows.get(r.ref).slice(0,1)});
      if(r.item){
        if(!styles.has(r.item))styles.set(r.item,new Map());
        const group=styles.get(r.item);
        for(const [hash,ref] of all)if(!group.has(hash))group.set(hash,ref);
      }
    }
  }
  function preview(plan){
    clearPreview();
    const cache=new Map();
    for(const r of plan.view.rows){
      if(rows.has(r.ref))r.images=rows.get(r.ref);
      const selected=plan.choices.get(r.choice);
      if(selected?.pictures?.length)r.compare=selected.pictures.map(f=>register(cache,'ledger','',f,plan));
    }
    return plan.view;
  }
  async function picture({id,rev,image}){
    const item=handles.get(image);
    const active=()=>job?.id===id&&job.rev===rev&&!!item&&handles.get(image)===item&&(!item.plan||clock()<item.plan.until);
    check(active(),gone);
    const {file,folder,plan}=item;
    let url;
    try{
      if(plan){
        const bytes=await checkedBytes(plan.photoBytes,file);
        url='data:image/'+file.image+';base64,'+bytes.toString('base64');
      }else url=await readPicture(folder,file);
    }catch{throw new IntakeError(changed)}
    check(active(),gone);
    return {url};
  }
  return {clear,clearPreview,bind,preview,picture,brief:()=>({pictureRows:rows.size,photoSample:sample}),
    trace:v=>{for(const r of v.rows)if(rows.has(r.ref))r.images=rows.get(r.ref);return v},
    style:v=>styles.has(v.id)?{...v,images:[...styles.get(v.id).values()]}:v};
}
