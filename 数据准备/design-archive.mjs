// 旧批次仅按用户在本机选择的单一目录接续，不枚举上级目录、不追查附件、不请求网络。
import {readFile,realpath,lstat} from 'node:fs/promises';
import {basename,join,isAbsolute} from 'node:path';
import {digest} from './office-values.mjs';
import {safeDir} from './office-batch.mjs';
import {check,IntakeError} from './transport.mjs';
import {key,receipt} from './prep-model.mjs';
import {designReport} from './design-fields.mjs';
import {recoverDesign} from './office-department.mjs';
import {designCounts,designStats} from './design-model.mjs';
import {matchStats} from './design-identifiers.mjs';
import {writeReviewResult} from './prep-file.mjs';
import {snapshotBook} from './design-workbooks.mjs';

const invalid='请选取一份完整的「资料_设计开发_…」结果文件夹。文件如有变化，请先核对原批次。';
async function load(folder,name,limit,proof){
  const path=join(folder,name),st=await lstat(path);
  check(st.isFile()&&!st.isSymbolicLink()&&st.nlink===1&&st.size>0&&st.size<=limit&&await realpath(path)===path,invalid);
  const data=await readFile(path);
  check(st.size===data.length&&(!proof||proof.size===data.length&&proof.sha===digest(data)),invalid);
  return data;
}
async function readOne(folder){
  check(typeof folder==='string'&&isAbsolute(folder)&&safeDir(folder)&&/^资料_设计开发_\d{8,14}_[a-f0-9]{10}$/.test(basename(folder))&&
    await realpath(folder)===folder&&(await lstat(folder)).isDirectory(),invalid);
  const marker=await load(folder,'本批完成.json',4*1024*1024),done=JSON.parse(marker);
  check(done?.format==='ofz-archive/1'&&done.archive===true&&!done.demo&&done.cleaning?.team==='设计开发'&&
    Number.isSafeInteger(done.read)&&done.read>0&&done.read<=180000&&done.filesIndex?.['资料库.json']?.sha&&
    done.filesIndex?.['资料索引.xlsx']?.sha&&/^20\d\d-\d\d-\d\d$/.test(done.day),invalid);
  const source=async(name,max=128)=>load(folder,name,max*1024*1024,done.filesIndex[name]);
  const lib=JSON.parse(await source('资料库.json',96));
  check(lib?.format===done.format&&lib.summary?.read===done.read&&lib.summary?.issues===done.issues&&lib.summary?.day===done.day&&
    Array.isArray(lib.tables)&&lib.tables.length===done.sheets?.length&&lib.tables.length<=512,invalid);
  await source('资料索引.xlsx');
  if(done.cleaning.basicRows){check(done.filesIndex['部门清洗/基础清洗待核.xlsx']?.sha,invalid);await source('部门清洗/基础清洗待核.xlsx')}
  const origin=lib.tables[0]?.source;
  check(['feishu','wecom','dingtalk'].includes(origin),invalid);
  let count=0;
  for(const [i,t] of lib.tables.entries()){
    check(t.source===origin&&!t.document&&t.number===i+1&&Array.isArray(t.fields)&&t.fields.length<=1024&&
      t.fields.every(f=>typeof f.name==='string')&&Array.isArray(t.rows)&&t.rows.length===done.sheets[i].read,invalid);
    for(const [n,r] of t.rows.entries()){
      check(r.order===n+1&&r.values&&Array.isArray(r.assets)&&Array.isArray(r.issues)&&Array.isArray(r.tags),invalid);count++;
    }
  }
  check(count===done.read,invalid);
  const design=recoverDesign(lib.tables,done.day);
  check(design?.rows.length,'原批次没有可核对的设计字段，请选择设计开发的款式资料。');
  const book=done.filesIndex['部门清洗/业务资料.xlsx']?await source('部门清洗/业务资料.xlsx'):undefined;
  return {design,done,book,origin,proof:digest(marker),stamp:done.filesIndex['资料库.json'].sha};
}
export async function previewArchive(folder,clock){
  try{
    const {design,done,origin,stamp,proof}=await readOne(folder);
    const id=key();
    return {id,folder,stamp,proof,archive:true,until:clock()+10*60*1000,
      view:{id,day:done.day,origin,read:done.read,selected:design.rows.length,counts:designCounts(design),match:matchStats(design)}};
  }catch(e){if(e instanceof IntakeError)throw e;throw new IntakeError(invalid)}
}
export async function resumeArchive(t,preview,destination,signal){
  check(t.report===designReport,invalid);
  let v;
  try{v=await readOne(preview.folder)}catch{throw new IntakeError(invalid)}
  const {design,done,book,origin,stamp}=v;
  check(stamp===preview.stamp&&v.proof===preview.proof,invalid);
  const n=designStats(design),day=done.day,other=done.read-n.read;
  const cleared=design.rows.filter(r=>r.item).reduce((sum,r)=>sum+(r.keys.held||0),0);
  for(const r of design.rows)if(r.item&&r.keys.held){r.cleared=r.keys.held;r.keys.held=0}
  const stats=design.styles.length?{...n,basicRows:other}:{standardRows:0,basicRows:done.read,ok:0,hold:0,skip:0,dupe:0};
  const r=receipt(t,origin,day,stats,n.ok,done.issues-cleared,done.file?.skipped||0,designCounts(design));
  const out=await writeReviewResult({t,day,r,n:{...stats,read:done.read},source:{archive:true,sha:stamp,day},
    book:'业务资料.xlsx',buf:snapshotBook(design,book),destination,signal,design});
  out.photoSource=preview.folder;
  return out;
}

// 老版接续任务没有保存归档位置。仅复用这次本人点选且整批摘要、记录键、附件摘要均吻合的原目录。
export async function restoreSource(j,preview){
  let v;
  try{v=await readOne(preview.folder)}catch{throw new IntakeError(invalid)}
  check(j.standalone&&v.stamp===preview.stamp&&v.proof===preview.proof&&
    j.sourceKey===digest(JSON.stringify([v.stamp,'archive']))&&v.design.rows.length===j.data.rows.length,invalid);
  attachSource(j,v,preview.folder);
}
function attachSource(j,v,folder){
  const refs=new Map(v.design.rows.map(r=>[r.ref,r.keys]));
  for(const r of j.data.rows){
    const k=refs.get(r.ref);
    check(k&&k.record===r.keys?.record&&k.order===r.keys.order&&
      JSON.stringify(k.hashes)===JSON.stringify(r.keys.hashes),invalid);
  }
  for(const r of j.data.rows){
    const k=refs.get(r.ref);
    if(k.pictures)r.keys.pictures=k.pictures;
    if(k.tableScope)r.keys.tableScope=k.tableScope;
  }
  j.photoSource=folder;
}

// 直接从平台取到的旧版任务自带原归档位置和完成凭证。读取时在内存补回索引，不更改历史版本。
export async function recoverDirectSource(j){
  if(j.photoSource!==undefined||!/^资料_设计开发_/.test(basename(j.folder))||!j.proof?.folder?.sha)return;
  try{
    const v=await readOne(j.folder);
    check(j.proof.folder.sha===v.proof&&v.design.rows.length===j.data.rows.length,invalid);
    attachSource(j,v,j.folder);
  }catch{
    // 原件被移动或旧版索引不兼容时，原分工仍可打开。只显示已核实的图片。
  }
}
