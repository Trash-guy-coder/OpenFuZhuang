// 分工中的显示名只保存在用户自己的设置目录。成果文件用任务序号，交接表不包含其他人的款。
import {join,dirname,basename,resolve,isAbsolute} from 'node:path';
import {readFile,readdir,writeFile,rename,lstat,realpath,open,unlink,rmdir,mkdir} from 'node:fs/promises';
import {rootDir,safeDir,verifiedTarget} from './office-batch.mjs';
import {boardLock} from './prep-store.mjs';
import {check,IntakeError} from './transport.mjs';
import {digest} from './office-values.mjs';
import {key,isKey,checkReceipt} from './prep-model.mjs';
import {designDepartment} from './design-fields.mjs';
import {designCounts,syncDesignCounts,manager,confirmedLabels,designerName} from './design-model.mjs';
import {recoverDirectSource} from './design-archive.mjs';
import {saveLocalPictures,discardPictures} from './design-pictures.mjs';
import {attachLocalPictures} from './local-workbook.mjs';
import {snapshotBook,mergedData,taskBook,taskFile} from './design-workbooks.mjs';
import {checkDestination} from './office-destination.mjs';

const stale='设计任务已变化。请重新打开这批款式再试。';
const damaged='本机设计分工记录不完整，请核对保存位置。已保留原文件。';
const changed='原批次已移动或文件发生变化，请先核对本机结果目录。';
const jobName=/^[0-9a-f]{24}\.local\.json$/;
const subName=/^(分发|清洗)_\d{14}_[0-9a-f]{10}$/;
const stamp=()=>new Date(Date.now()+8*3600000).toISOString().replace(/\D/g,'').slice(0,14);
const dirFor=folder=>join(folder,'设计打标');
const sha=bytes=>({sha:digest(bytes),size:Buffer.byteLength(bytes)});
async function readChecked(path,proof){
  const st=await lstat(path);
  check(st.isFile()&&!st.isSymbolicLink()&&st.nlink===1&&st.size<=128*1024*1024&&st.size===proof?.size&&await realpath(path)===path,changed);
  const b=await readFile(path);
  check(digest(b)===proof.sha,changed);
  return b;
}
async function ensureJobFolder(job){
  const {folder,proof}=job;
  check(typeof folder==='string'&&isAbsolute(folder)&&resolve(folder)===folder&&safeDir(folder)&&
    /^(?:资料|任务)_设计开发_\d{8,14}_[0-9a-f]{10}$/.test(basename(folder)),changed);
  await verifiedTarget({folder,proof},'folder');
  return folder;
}
async function originalBook(job){
  const folder=await ensureJobFolder(job);
  const marker=JSON.parse(await readChecked(join(folder,'本批完成.json'),job.proof.folder));
  if(marker.format==='ofz-local-report/1'){
    check(marker.file?.name==='业务资料.xlsx',changed);
    const path=join(folder,'业务资料.xlsx');
    const st=await lstat(path);
    return readChecked(path,{size:st.size,sha:marker.file.sha});
  }
  check(marker.format==='ofz-archive/1',changed);
  const proof=marker.filesIndex?.['部门清洗/业务资料.xlsx'];
  return proof?readChecked(join(folder,'部门清洗','业务资料.xlsx'),proof):null;
}
function header(job){
  return {id:job.id,company:job.company,sourceKey:job.sourceKey||'',day:job.receipt.day,origin:job.receipt.origin,
    counts:designCounts(job.data),assigned:!!job.tasks.length,updated:job.updated};
}
function validate(j){
  check(j?.format==='ofz-design-job/1'&&isKey(j.id)&&isKey(j.rev)&&(!j.company||isKey(j.company))&&j.receipt?.batch===j.id&&
    j.receipt.team===designDepartment&&typeof j.guest==='boolean'&&typeof j.standalone==='boolean'&&
    Array.isArray(j.data?.styles)&&Array.isArray(j.data?.rows)&&Array.isArray(j.data?.people)&&Array.isArray(j.tasks),damaged);
  checkReceipt(j.receipt,j.receipt);
  const d=j.data,c=designCounts(d);
  // 旧任务只有原行上的 SKU 警告。读取时补齐冲突计数，原批次文件保持不变。
  if(c.conflicts&&j.receipt.design&&j.receipt.design.conflicts===undefined){
    j.receipt.design.conflicts=c.conflicts;
    j.receipt.issues+=c.conflicts;
    checkReceipt(j.receipt,j.receipt);
  }
  check(d.rows.length<=j.receipt.read&&c.noCode===d.rows.filter(r=>r.reason).length&&
    Object.entries(c).every(([k,v])=>j.receipt.design?.[k]===v),damaged);
  const known=new Set(),owners=new Set([manager]),tasks=new Map(),refs=new Set();
  for(const p of d.people){
    check(isKey(p.id)&&!owners.has(p.id)&&designerName(p.name)===p.name&&p.name,damaged);owners.add(p.id);
  }
  for(const t of j.tasks){
    check(isKey(t.id)&&!tasks.has(t.id)&&Number.isSafeInteger(t.order)&&t.order>=1&&owners.has(t.owner)&&t.file===taskFile(t),damaged);
    const d=t.delivery;
    if(d!==undefined)check(t.owner!==manager&&['accepted','unknown','blocked'].includes(d?.state)&&
      ['feishu','dingtalk','wecom'].includes(d.source)&&Number.isSafeInteger(d.at)&&
      Object.keys(d).every(k=>['state','source','at'].includes(k)),damaged);
    tasks.set(t.id,t);
  }
  for(const s of d.styles){
    check(isKey(s.id)&&!known.has(s.id)&&(!s.owner||owners.has(s.owner))&&Array.isArray(s.labels)&&
      typeof s.style==='string'&&typeof s.dev==='string'&&!!s.style!==!!s.dev&&
      ['','原表','设计经理','设计人'].includes(s.source)&&!!s.labels.length===!!s.source,damaged);
    if(s.labels.length)check(confirmedLabels(s.labels).join()===s.labels.join(),damaged);
    if(s.importedLabels)check(s.labels.length&&confirmedLabels(s.importedLabels).join()===s.importedLabels.join(),damaged);
    const t=tasks.get(s.task);
    check(!s.task||t&&(t.owner===manager||t.owner===s.owner),damaged);
    known.add(s.id);
  }
  if(d.corrections){
    check(Array.isArray(d.corrections),damaged);
    const last=new Map();
    for(const c of d.corrections){
      const prev=last.get(c.item);
      check(known.has(c.item)&&Number.isSafeInteger(c.version)&&c.version>(prev?.version||0)&&c.version<=d.version&&
        (!prev||prev.after.join()===c.before.join())&&c.before.join()!==c.after.join()&&
        confirmedLabels(c.before).join()===c.before.join()&&confirmedLabels(c.after).join()===c.after.join(),damaged);
      last.set(c.item,c);
    }
    for(const s of d.styles)if(last.has(s.id))check(last.get(s.id).after.join()===s.labels.join(),damaged);
  }
  for(const row of d.rows){
    check(!refs.has(row.ref)&&(row.reason?!row.item:known.has(row.item)),damaged);refs.add(row.ref);
  }
  for(const name of [j.latest,j.dispatch])check(!name||subName.test(name),damaged);
  return j;
}
async function readPrivate(path,brief=false){
  const st=await lstat(path);
  check(st.isFile()&&!st.isSymbolicLink()&&st.nlink===1&&st.size<=160*1024*1024&&await realpath(path)===path,damaged);
  if(brief){
    const file=await open(path,'r');
    try{
      const block=Buffer.alloc(2048);
      const {bytesRead}=await file.read(block,0,block.length,0);
      const meta=JSON.parse(block.toString('utf8',0,bytesRead).split('\n',1)[0].slice('{"meta":'.length,-1));
      check(isKey(meta?.id)&&basename(path)===meta.id+'.local.json'&&Number.isSafeInteger(meta.updated),damaged);
      return {id:meta.id,company:meta.company,sourceKey:meta.sourceKey,day:meta.day,origin:meta.origin,counts:meta.counts,assigned:meta.assigned,updated:meta.updated};
    }finally{await file.close()}
  }
  const text=await readFile(path,'utf8');
  const job=validate(JSON.parse(text).job);
  check(basename(path)===job.id+'.local.json',damaged);return job;
}
// 只创建新版本。打标不会改写原工作簿、平台文件或已完成的旧批次。
async function publish(j,kind,signal,produce){
  const base=await rootDir(dirFor(await ensureJobFolder(j)));
  const name=kind+'_'+stamp()+'_'+key().slice(0,10),stage=join(base,'.未完成_'+name);
  const written=[];
  signal.throwIfAborted();
  await mkdir(stage,{mode:0o700});
  try{
    await produce(async(file,bytes)=>{
      signal.throwIfAborted();
      const path=join(stage,file);
      check(dirname(path)===stage,changed);
      await writeFile(path,bytes,{flag:'wx',mode:0o600});
      written.push(file);return sha(bytes);
    });
    signal.throwIfAborted();
    await rename(stage,join(base,name));
    return name;
  }catch(e){
    if(await realpath(stage).catch(()=>null)===stage&&!(await lstat(stage)).isSymbolicLink()){
      for(const file of written)await unlink(join(stage,file)).catch(()=>{});
      await rmdir(stage).catch(()=>{});
    }
    throw e;
  }
}
export async function saveSnapshot(j,signal){
  const original=await originalBook(j);
  syncDesignCounts(j.receipt,j.data);
  j.latest=await publish(j,'清洗',signal,async write=>{
    j.book=await write('款式清洗.xlsx',snapshotBook(j.data,original));
    if(!j.standalone&&!j.receipt.design.pending)
      await write('设计入库.json',JSON.stringify({format:'ofz-design-import/1',day:j.receipt.day,report:j.receipt.report,
        file:{name:'款式清洗.xlsx',...j.book}})+'\n');
    await write('款式清洗.json',JSON.stringify(mergedData(j.data))+'\n');
    if(!j.standalone&&!j.receipt.design.pending)
      await write('设计开发_回执_'+j.id.slice(-8)+'.json',JSON.stringify(j.receipt,null,2)+'\n');
  });
}
export async function publishTasks(j,groups,signal,append=false){
  if(!append){
    j.tasks=[];
    for(const s of j.data.styles)s.task='';
  }
  j.dispatch=await publish(j,'分发',signal,async write=>{
    let n=j.tasks.length;
    // 补派时沿用原任务、原文件和平台回执，原表仍然可以交回。
    for(const t of j.tasks){
      const bytes=await readChecked(await designTarget(j,'task',t.id),t.proof);
      await write(t.file,bytes);
    }
    for(const [owner,styles] of groups){
      const t={id:key(),owner,order:++n};
      if(append&&owner===manager&&j.tasks.some(old=>old.owner===manager))t.supplement=true;
      for(const s of styles){
        s.task=t.id;
        if(s.owner)s.reason=owner===manager?'未选择该设计人':'';
      }
      t.file=taskFile(t);
      t.proof=await write(t.file,taskBook(j.id,t.id,styles));
      j.tasks.push(t);
    }
  });
}
export async function deliverDesignTasks(j,routes,signal){
  const placed=[],failed=[];
  for(const {owner,path} of routes){
    try{
      const t=j.tasks.findLast(t=>t.owner===owner);
      check(t&&await checkDestination(path)===path,changed);
      const source=await designTarget(j,'task',t.id);
      const bytes=await readChecked(source,t.proof);
      signal.throwIfAborted();
      await writeFile(join(path,t.file.slice(0,-5)+'_'+t.id.slice(-10)+'.xlsx'),bytes,{flag:'wx',mode:0o600,signal});
      placed.push(owner);
    }catch{failed.push(owner)}
  }
  return {placed,failed};
}
export async function designTarget(j,kind,task){
  const root=dirFor(await ensureJobFolder(j)),name=kind==='book'||kind==='result'?j.latest:j.dispatch;
  check(name&&subName.test(name),changed);
  const current=join(root,name);
  check(await rootDir(current,true)===current,changed);
  if(kind==='result'||kind==='book'){
    const path=join(current,'款式清洗.xlsx');
    await readChecked(path,j.book);
    return kind==='book'?path:current;
  }
  check(kind==='dispatch'||kind==='task',changed);
  if(kind==='dispatch')return current;
  const t=j.tasks.find(t=>t.id===task);
  check(t&&t.file===taskFile(t),changed);
  const path=join(current,t.file);
  await readChecked(path,t.proof);return path;
}
export function designStore(root,signal){
  const repo=join(root,'设计分工');
  const owned=(j,company)=>check(!j.company||company===j.company,'请切换回发起这批设计任务的企业。');
  async function get(id,company){
    check(isKey(id),stale);
    let job;
    try{
      const dir=await rootDir(repo);
      job=await readPrivate(join(dir,id+'.local.json'));
    }catch{throw new IntakeError(damaged)}
    owned(job,company);await recoverDirectSource(job);return job;
  }
  async function commit(j,dir,initial){
    j.rev=key();j.updated=Date.now();validate(j);
    const path=join(dir,j.id+'.local.json'),tmp=join(dir,'.'+key()+'.tmp');
    const body='{"meta":'+JSON.stringify(header(j))+',\n"job":'+JSON.stringify(j)+'}\n';
    check(Buffer.byteLength(body)<=160*1024*1024,'本批设计资料过大，请分批整理。');
    if(initial)check(!await lstat(path).catch(e=>{if(e.code!=='ENOENT')throw e}),stale);
    signal.throwIfAborted();
    await writeFile(tmp,body,{flag:'wx',mode:0o600});
    try{signal.throwIfAborted();await rename(tmp,path)}catch(e){await unlink(tmp).catch(()=>{});throw e}
    return j;
  }
  return {
    get,
    async find(sourceKey,company){
      if(!sourceKey)return;
      const dir=await rootDir(repo);
      for(const name of await readdir(dir)){
        signal.throwIfAborted();
        if(!jobName.test(name))continue;
        const item=await readPrivate(join(dir,name),true).catch(()=>null);
        if(item?.sourceKey!==sourceKey||item.company)continue;
        const j=await get(item.id,company);
        check(j.standalone&&j.sourceKey===sourceKey,damaged);
        await ensureJobFolder(j);
        return j;
      }
    },
    async list(company){
      const dir=await rootDir(repo),jobs=[];
      let invalid=0;
      for(const name of await readdir(dir)){
        signal.throwIfAborted();
        if(!jobName.test(name))continue;
        try{
          const {sourceKey,...item}=await readPrivate(join(dir,name),true);
          if(!item.company||item.company===company)jobs.push(item);
        }catch{invalid++}
      }
      return {jobs:jobs.sort((a,b)=>b.updated-a.updated),invalid};
    },
    async create(binding,r,output){
      const j={format:'ofz-design-job/1',id:r.batch,company:binding.company||'',guest:!!binding.guest,standalone:!!binding.standalone,
        data:output.design,sourceKey:output.sourceKey||'',photoSource:output.photoSource||'',folder:output.folder,proof:{folder:output.proof.folder},tasks:[],receipt:r,dispatch:'',latest:''};
      const fresh=await saveLocalPictures(j,output.photos,signal);
      try{
        await saveSnapshot(j,signal);
        const dir=await rootDir(repo),release=await boardLock(dir);
        try{return await commit(j,dir,true)}finally{await release()}
      }catch(e){await discardPictures(fresh);throw e}
    },
    async addPictures(job,selected){
      const photos=await attachLocalPictures(job.data,selected,signal);
      const dir=await rootDir(repo),release=await boardLock(dir);
      let fresh;
      try{
        check((await get(job.id,job.company)).rev===job.rev,stale);
        await ensureJobFolder(job);
        fresh=await saveLocalPictures(job,photos,signal);
        return await commit(job,dir,false);
      }catch(e){await discardPictures(fresh);throw e}finally{await release()}
    },
    async deliver(id,rev,company,taskId,source,operation){
      const dir=await rootDir(repo),release=await boardLock(dir);
      try{
        const j=await get(id,company);
        check(j.rev===rev,stale);
        const t=j.tasks.find(x=>x.id===taskId);
        check(t&&t.owner!==manager&&(!t.delivery||t.delivery.state==='blocked')&&
          ['feishu','dingtalk','wecom'].includes(source),stale);
        const styles=j.data.styles.filter(s=>s.task===taskId);
        check(styles.length&&styles.every(s=>s.owner===t.owner&&(!s.handoff||s.labels.length))&&styles.some(s=>!s.labels.length),stale);
        await designTarget(j,'task',t.id);
        // 只用已核对的个人任务重建投递文件。结果目录可能在共享盘，不从那里直接上传。
        const expected=taskBook(j.id,t.id,styles.map(s=>({...s,labels:[]})));
        check(digest(expected)===t.proof.sha&&expected.length===t.proof.size,changed);
        const bytes=taskBook(j.id,t.id,styles,true);
        check(bytes.length<=20*1024*1024,'这份任务表太大，请从分发目录单独交给设计人。');
        const cwd=join(dir,'.待发_'+key()),path=join(cwd,t.file);
        await mkdir(cwd,{mode:0o700});
        let created=false;
        try{
          check(await realpath(cwd)===cwd&&dirname(path)===cwd,changed);
          await writeFile(path,bytes,{flag:'wx',mode:0o600});created=true;
          await readChecked(path,sha(bytes));
          // 先保存「待核」。即使平台已接收而应用意外退出，也不能自动重发。
          t.delivery={source,at:Date.now(),state:'unknown'};
          await commit(j,dir,false);
          signal.throwIfAborted();
          const state=await operation({cwd,file:t.file,nonce:t.id}).catch(()=>'unknown');
          if(state==='accepted'||state==='blocked'){
            t.delivery.state=state;
            await commit(j,dir,false);
          }
          return j;
        }finally{
          if(await realpath(cwd).catch(()=>null)===cwd){
            if(created)await unlink(path).catch(()=>{});
            await rmdir(cwd).catch(()=>{});
          }
        }
      }finally{await release()}
    },
    async change(id,rev,company,fn){
      const dir=await rootDir(repo),release=await boardLock(dir);
      try{
        const j=await get(id,company);
        check(rev===j.rev,stale);
        signal.throwIfAborted();await fn(j);
        return await commit(j,dir,false);
      }finally{await release()}
    }
  };
}
