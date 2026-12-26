// 看板只保留本机企业设置、任务与计数。文件位于个人设置目录，独立于可变的资料保存位置。
import {join,dirname,basename,isAbsolute,resolve} from 'node:path';
import {readFile,writeFile,rename,unlink,lstat,realpath,mkdir,rmdir,readdir} from 'node:fs/promises';
import {rootDir,safeDir} from './office-batch.mjs';
import {only} from './office-records.mjs';
import {check,IntakeError} from './transport.mjs';
import {isKey,key,shortLabel,recommend,definition,ticket,checkTicket,sameTask,checkReceipt,progress,summarize,viewTask} from './prep-model.mjs';

const storeName='AI准备.local.json';
const legacy='ofz-board/1',format='ofz-board/2';
const maxBytes=16*1024*1024;
const initial=()=>({cycle:'first',due:''});
function schedule({cycle,due}){
  check(['week','month','wave'].includes(cycle)&&typeof due==='string'&&/^20\d\d-\d\d-\d\d$/.test(due)&&
    Number.isFinite(Date.parse(due))&&new Date(due).toISOString().startsWith(due),'请选择周、月或波段，并填写有效的截止日。');
  return {cycle,due};
}
function validateSchedule(value){
  check(only(value,['cycle','due']),invalid);
  if(value.cycle==='first')check(value.due==='',invalid);
  else schedule(value);
}
const invalid='本机看板文件异常。已保留原文件，请核对本机设置目录。';
const busy='另一个窗口正在修改任务，请刷新看板后重试。';
const stale='任务已经变更，请刷新看板后再试。';
const missing='请在发起任务的企业看板中操作。';
const taskProps=['id','team','owner','report','enabled','started','trace','answer','external','result','seen','local'];
const fresh=()=>({format,rev:'',current:'',groups:[]});
const groupOf=s=>s.groups.find(g=>g.id===s.current);
const findTask=(s,id)=>groupOf(s)?.tasks.find(t=>t.id===id&&t.enabled);
const validName=x=>shortLabel(x)&&!!x.trim()&&x.trim()===x;
function validate(s){
  const old=s.format===legacy;
  const ids=new Set();
  check(only(s,['format','rev','current','groups'])&&(old||s.format===format)&&isKey(s.rev)&&isKey(s.current)&&
    Array.isArray(s.groups)&&s.groups.length>0&&s.groups.length<=24&&groupOf(s),invalid);
  for(const g of s.groups){
    const fields=['id','name','channels','origins','tasks'];
    check(only(g,old?fields:[...fields,'schedule','history'])&&isKey(g.id)&&!ids.has(g.id)&&validName(g.name),invalid);
    ids.add(g.id);
    recommend(g.channels,g.origins);
    if(!old){
      check(Array.isArray(g.history),invalid);
      validateSchedule(g.schedule);
      for(const round of g.history){
        check(only(round,['schedule','tasks']),invalid);
        validateSchedule(round.schedule);
        validateTasks(round.tasks,ids,false);
      }
    }
    validateTasks(g.tasks,ids,old);
  }
  return s;
}
function validateTasks(tasks,ids,old){
  check(Array.isArray(tasks)&&tasks.length<=40&&tasks.some(t=>t.enabled),invalid);
  const used=new Set();
  for(const t of tasks){
    check(only(t,old?taskProps:[...taskProps,'submissions'])&&isKey(t.id)&&!ids.has(t.id)&&shortLabel(t.owner,16)&&
      ['enabled','started','trace','answer','external'].every(k=>typeof t[k]==='boolean')&&
      Array.isArray(t.seen)&&t.seen.length<=2048&&t.seen.every(isKey)&&(!t.enabled||!used.has(t.team)),invalid);
    ids.add(t.id);definition(t.team,t.report);
    if(t.enabled)used.add(t.team);
    if(t.result!==null){checkReceipt(t.result,t);check(t.started&&t.seen.includes(t.result.batch),invalid)}
    if(t.submissions!==undefined){
      check(t.result&&Array.isArray(t.submissions)&&t.submissions.length<t.seen.length,invalid);
      const batches=new Set([t.result.batch]);
      for(const item of t.submissions){
        check(only(item,['result','external','trace','answer'])&&['external','trace','answer'].every(k=>typeof item[k]==='boolean'),invalid);
        const {batch}=checkReceipt(item.result,t);
        check(t.seen.includes(batch)&&!batches.has(batch)&&(!item.answer||item.trace)&&(!item.trace||progress(item).qualified),invalid);
        batches.add(batch);
      }
    }
    if(t.local){
      const file=t.local;
      check(!t.external&&t.result&&only(file,['path','sha','size'])&&typeof file.path==='string'&&file.path.length<32768&&
        isAbsolute(file.path)&&resolve(file.path)===file.path&&safeDir(file.path)&&!/[\x00-\x1f]/.test(file.path)&&
        /^(任务|资料)_[\u4e00-\u9fff]+_\d{8,14}_[0-9a-f]{10}$/.test(basename(file.path))&&
        typeof file.sha==='string'&&/^[a-f0-9]{64}$/.test(file.sha)&&Number.isInteger(file.size)&&file.size>0&&file.size<4194304,invalid);
    }
    if(t.trace||t.answer)check(progress(t).qualified,invalid);
    check(!t.answer||t.trace,invalid);
  }
}
async function load(root,locked=false){
  const path=join(root,storeName);
  try{
    const st=await lstat(path);
    check(st.isFile()&&!st.isSymbolicLink()&&st.nlink===1&&st.size<=maxBytes&&safeDir(await realpath(path)),invalid);
  }catch(e){
    if(e.code==='ENOENT')return fresh();
    throw new IntakeError(invalid);
  }
  let bytes,state;
  try{
    bytes=await readFile(path);
    state=validate(JSON.parse(bytes.toString('utf8')));
  }catch{throw new IntakeError(invalid)}
  if(state.format!==legacy||!locked)return state;
  // 仅在持锁重读后升级。备份原字节，拒绝覆盖或跟随已有的备份文件。
  const backup=join(root,'AI准备.local.v1-'+key()+'.bak');
  try{
    await writeFile(backup,bytes,{flag:'wx',mode:0o600,flush:true});
    check((await readFile(backup)).equals(bytes),invalid);
  }catch{throw new IntakeError('旧看板备份失败，原文件未改动。请核对设置目录权限和磁盘空间。')}
  for(const g of state.groups)Object.assign(g,{schedule:initial(),history:[]});
  state.format=format;
  return validate(state);
}
function archived(s,id){
  return s.groups.some(g=>g.history.some(r=>r.tasks.some(t=>t.id===id)));
}
const closedRound='这是已归档轮次的任务，请使用本轮任务单。';
export function nextRound(s,options){
  const g=groupOf(s),next=schedule(options);
  check(g,missing);
  const assignments=g.tasks.filter(t=>t.enabled).map(({team,report,owner})=>({team,report,owner}));
  g.history.push({schedule:g.schedule,tasks:g.tasks});
  g.schedule=next;g.tasks=[];
  const {id,name,channels,origins}=g;
  return configure(s,{id,name,channels,origins,assignments});
}
export function roundDetail(s,number){
  const g=groupOf(s);
  check(g&&Number.isSafeInteger(number)&&number>=1&&number<=g.history.length,stale);
  const round=g.history[number-1];
  // 停用岗位也保留交回记录，但不计入当轮验收。
  return {number,schedule:round.schedule,tasks:round.tasks.map(t=>({
    ...viewTask(t),enabled:t.enabled,submissions:t.submissions||[]
  }))};
}
export function snapshot(s){
  return {rev:s.rev,groups:s.groups.map(g=>({id:g.id,name:g.name})),company:summarize(groupOf(s))};
}
export function configure(s,o){
  check(only(o,['id','name','channels','origins','assignments','schedule'])&&typeof o.name==='string'&&Array.isArray(o.assignments)&&
    o.assignments.length>0&&o.assignments.length<=15,'请至少保留一个岗位。');
  recommend(o.channels,o.origins);
  const name=o.name.trim()||'我的企业';
  check(validName(name),'企业简称限 24 字，请使用简短名称，不填联系方式或链接。');
  let g;
  if(o.id===''){
    check(s.groups.length<24,'已保存 24 个企业或品牌。请先选择已有企业。');
    g={id:key(),tasks:[],schedule:initial(),history:[]};s.groups.push(g);s.current=g.id;
  }else{
    g=groupOf(s);check(g&&o.id===g.id,stale);
  }
  check(!s.groups.some(v=>v!==g&&v.name===name),'该简称已使用，请选择已有企业或换一个简称。');
  if(o.schedule!==undefined){
    check(only(o.schedule,['cycle','due']),invalid);
    g.schedule=schedule(o.schedule);
  }
  Object.assign(g,{name,channels:o.channels,origins:o.origins});
  for(const t of g.tasks)t.enabled=false;
  for(const a of o.assignments){
    check(only(a,['team','report','owner'])&&shortLabel(a.owner,16),'负责人限 16 字，请使用岗位或代称，不填联系方式。');
    definition(a.team,a.report);
    check(!g.tasks.some(t=>t.enabled&&t.team===a.team),'一个岗位只派一项起步任务。');
    let t=g.tasks.find(v=>v.team===a.team&&v.report===a.report);
    if(!t){
      t={id:key(),team:a.team,report:a.report,started:false,trace:false,answer:false,external:false,result:null,seen:[]};
      g.tasks.push(t);
    }
    t.enabled=true;t.owner=a.owner.trim();
  }
  return g.tasks.filter(t=>t.enabled).map(t=>({...t,schedule:g.schedule,number:g.history.length+1}));
}
function applyReceipt(t,r,external){
  checkReceipt(r,t);
  check(!t.seen.includes(r.batch),'这份回执已经登记过，请勿重复导入。');
  if(t.result){
    const {result,trace,answer,external}=t;
    (t.submissions??=[]).push({result,trace,answer,external});
  }
  t.seen.push(r.batch);
  t.started=true;t.trace=false;t.answer=false;
  t.external=external;t.result=r;delete t.local;
}
// 不让异常退出遗留的锁永久阻塞看板。先建含唯一标记的目录，再原子改名。
// 清理时只能移除自己的标记或已确认进程不存在的旧标记。绝不递归删除目录。
export async function boardLock(dir){
  const lock=join(dir,'.ofz-board.lock'),tag=process.pid+'_'+key(),stage=join(dir,'.ofz-board-'+tag+'.tmp');
  const release=async path=>{
    await unlink(join(path,tag)).catch(()=>{});
    await rmdir(path).catch(()=>{});
  };
  try{await mkdir(stage,{mode:0o700})}
  catch{throw new IntakeError('无法保存看板，请核对本机设置目录权限。')}
  try{
    await writeFile(join(stage,tag),'',{flag:'wx',mode:0o600});
    try{await rename(stage,lock)}
    catch{
      const stat=await lstat(lock);
      check(stat.isDirectory()&&!stat.isSymbolicLink()&&await realpath(lock)===lock,busy);
      const entries=await readdir(lock);
      check(entries.length===1&&/^[1-9]\d{0,9}_[a-f0-9]{24}$/.test(entries[0]),busy);
      const pid=Number(entries[0].split('_')[0]);
      check(pid<2147483648,busy);
      let gone=false;
      try{process.kill(pid,0)}catch(e){gone=e.code==='ESRCH'}
      check(gone,busy);
      const old=join(lock,entries[0]),marker=await lstat(old);
      check(marker.isFile()&&!marker.isSymbolicLink()&&marker.size===0&&marker.nlink===1,busy);
      await unlink(old);await rmdir(lock);await rename(stage,lock);
    }
    return ()=>release(lock);
  }catch{
    await release(stage);
    throw new IntakeError(busy);
  }
}
export function createLedger(root,signal){
  async function read(){
    const state=await load(root);
    if(state.format!==legacy)return state;
    // 并发打开时先抢锁再重读，已升级的文件不再备份。
    return (await change(undefined,()=>{},null,true)).state;
  }
  async function change(rev,mutate,exportCards,migration=false){
    const dir=await rootDir(root);
    signal.throwIfAborted();
    const release=await boardLock(dir);
    const tmp=join(dir,'.ofz-board-'+key()+'.tmp');
    let wrote=false;
    try{
      const state=await load(dir,true);
      if(rev!==undefined)check(rev===state.rev,stale);
      const result=mutate(state);
      if(!migration)state.rev=key();
      validate(state);
      const content=JSON.stringify(state)+'\n';
      check(Buffer.byteLength(content)<=maxBytes,'本机看板已满，请保留原有资料。');
      signal.throwIfAborted();
      await writeFile(tmp,content,{flag:'wx',mode:0o600,flush:true});wrote=true;
      const folder=exportCards?await exportCards(result):null;
      signal.throwIfAborted();
      await rename(tmp,join(dir,storeName));wrote=false;
      return {state,result,folder};
    }finally{
      if(wrote&&dirname(tmp)===dir)await unlink(tmp).catch(()=>{});
      await release();
    }
  }
  return {
    read,change,
    async start(request,rev){
      const s=await read();
      let t;
      if(request.file){
        const card=checkTicket(request.file);
        const local=s.groups.find(g=>g.tasks.some(t=>t.id===card.id));
        check(local||!archived(s,card.id),closedRound);
        if(!local)return {task:ticket(card),guest:true,prior:''};
        check(local.id===s.current,'这是本机另一家企业的任务，请先切换企业。');
        t=findTask(s,card.id);check(t&&sameTask(t,card),stale);
      }else{
        check(rev===s.rev,stale);t=findTask(s,request.id);
      }
      check(t,missing);
      if(!t.started)await change(s.rev,d=>{findTask(d,t.id).started=true});
      return {task:ticket(t),guest:false,company:s.current,prior:t.result?.batch||''};
    },
    async record(binding,r,local){
      checkReceipt(r,binding.task);
      if(binding.guest)return;
      await change(undefined,s=>{
        const t=findTask(s,binding.task.id);
        check(s.current===binding.company&&t&&sameTask(t,binding.task)&&(t.result?.batch||'')===binding.prior,stale);
        applyReceipt(t,r,false);
        if(local)t.local={path:local.folder,sha:local.proof.folder.sha,size:local.proof.folder.size};
      });
    },
    async designProgress(r,matched=false){
      return change(undefined,s=>{
        const t=findTask(s,r.id);
        check(t?.local&&!t.external&&t.result?.batch===r.batch&&t.result.design,stale);
        if(matched){
          const prev=t.result,next=checkReceipt(r,t);
          check(['day','origin','read','skip','missing'].every(k=>next[k]===prev[k])&&next.issues-(next.design.conflicts||0)<=prev.issues-(prev.design.conflicts||0)&&
            next.design.noCode<=prev.design.noCode&&next.design.done>=prev.design.done&&next.design.existing>=prev.design.existing,stale);
          t.result=next;t.trace=false;t.answer=false;
          return;
        }
        const newlyFound=t.result.design.conflicts===undefined?r.design.conflicts||0:0;
        const next=checkReceipt({...t.result,issues:t.result.issues+newlyFound,design:r.design},t);
        check(t.result.design.total===next.design.total&&t.result.design.existing===next.design.existing&&
          (t.result.design.conflicts||newlyFound)===(next.design.conflicts||0)&&t.result.design.noCode===next.design.noCode&&next.design.done>=t.result.design.done,stale);
        t.result=next;t.trace=false;t.answer=false;
      });
    },
    async output(id,batch){
      const s=await read(),t=findTask(s,id);
      check(t?.local&&t.result.batch===batch,stale);
      const {path,sha,size}=t.local;
      return {folder:path,proof:{folder:{sha,size}}};
    },
    async review(rev,id,batch,trace,answer){
      check(typeof trace==='boolean'&&typeof answer==='boolean'&&(!answer||trace),'请先核对原始依据。');
      return change(rev,s=>{
        const t=findTask(s,id);
        check(t&&progress(t).qualified&&t.result.batch===batch,'本批还没有达到验收条件。');
        t.trace=trace;t.answer=answer;
      });
    },
    async collect(rev,receipts){
      check(Array.isArray(receipts)&&receipts.length>0&&receipts.length<=15,'一次可选 1 至 15 份部门回执。');
      return change(rev,s=>{
        const used=new Set();
        for(const r of receipts){
          const t=findTask(s,r?.id);check(t||!archived(s,r?.id),closedRound);check(t,missing);
          check(!used.has(t.id),'一个部门每次只能交一份回执，请选择最新的一份。');
          used.add(t.id);
          check(!r.design?.pending,'设计打标尚未完成，请先完成打标，再导入最新回执。');
          applyReceipt(t,r,true);
        }
      });
    }
  };
}
