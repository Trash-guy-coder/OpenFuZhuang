import {check,IntakeError} from './transport.mjs';
import {matchStats} from './design-identifiers.mjs';
import {previewLedger,reviewBook,traceView} from './design-ledger.mjs';
import {applyLedger} from './design-review.mjs';
import {restoreSource} from './design-archive.mjs';
import {designPictures,saveLedgerPictures,discardPictures} from './design-pictures.mjs';
import {designCloud} from './design-cloud.mjs';
import {designDispatch} from './design-dispatch.mjs';
import {only} from './office-records.mjs';
import {key,isKey} from './prep-model.mjs';
import {checkDestination} from './office-destination.mjs';
import {groupWork,confirmedLabels,designCounts,features,manager} from './design-model.mjs';
import {templateBook,taskBook,readTask,readSubmission,visibleRow} from './design-workbooks.mjs';
import {designStore,publishTasks,deliverDesignTasks,saveSnapshot,designTarget} from './design-store.mjs';
import {holdPreview} from './erp-storage.mjs';

const stale='设计任务已经改变，请重新打开本批核对。';
const invalid='请使用本批打标表。每次只交回本次分配的款式。';
const taskName=(j,owner)=>owner===manager?'设计经理':j.data.people.find(p=>p.id===owner)?.name;
const workFor=(j,id)=>j.data.styles.filter(s=>s.task===id);
function view(j,canRoute){
  const d=j.data,assigned=new Map(),pending=new Map(),extra=new Map();
  let unassigned=0,returned=0;
  for(const s of d.styles){
    if(s.handoff&&!s.labels.length)returned++;
    if(!s.handoff&&s.owner&&!s.labels.length)pending.set(s.owner,(pending.get(s.owner)||0)+1);
    if(!s.task){
      if(!s.labels.length){unassigned++;if(s.owner)extra.set(s.owner,(extra.get(s.owner)||0)+1)}
      continue;
    }
    if(!assigned.has(s.task))assigned.set(s.task,{total:0,done:0});
    const item=assigned.get(s.task);item.total++;if(s.labels.length)item.done++;
    if(s.handoff&&!s.labels.length)item.returned=(item.returned||0)+1;
  }
  return {id:j.id,day:j.receipt.day,rev:j.rev,origin:j.receipt.origin,guest:j.guest,standalone:j.standalone,canRoute,
    counts:designCounts(d),match:matchStats(d),unassigned,returned,features,hasOwner:d.hasOwner,hasTags:d.hasTags,rows:d.rows.length,
    people:d.people.map(p=>({...p,count:pending.get(p.id)||0,extra:extra.get(p.id)||0})).filter(p=>p.count>0),
    tasks:j.tasks.map(t=>({id:t.id,owner:t.owner,name:taskName(j,t.owner),file:t.file,delivery:t.delivery,...assigned.get(t.id)})),
    localPhotos:d.localPhotos,corrections:d.corrections?.length||0,receipt:j.standalone?undefined:j.receipt};
}
// 本机经理可更正已合并标签。普通交回和首次保存仍保持原来的冲突检查。
function revise(j,o,clock){
  check(o.confirm===true&&Array.isArray(o.updates)&&o.updates.length>0&&o.updates.length<=180,invalid);
  const task=j.tasks.find(t=>t.id===o.task);
  check(o.task==='saved'||task,invalid);
  const d=j.data,targets=new Map(d.styles.map(s=>[s.id,s])),fresh=[];
  const at=new Date(clock()).toISOString(),version=(d.version||0)+1;
  let corrected=0;
  d.version=version;
  for(const u of o.updates){
    check(only(u,['id','before','labels'])&&targets.has(u.id)&&Array.isArray(u.before),invalid);
    const s=targets.get(u.id);targets.delete(u.id);
    check(!task||s.task===task.id,invalid);
    check(u.before.length===s.labels.length&&s.labels.every((k,i)=>k===u.before[i]),stale);
    const labels=confirmedLabels(u.labels);
    if(!s.labels.length){
      check(task,invalid);fresh.push({id:s.id,labels});continue;
    }
    check(labels.join()!==s.labels.join(),'标签没有变化，无需保存。');
    const ref=s.audit?.task||s.task||'';
    if(s.source==='原表')s.importedLabels=[...s.labels];
    (d.corrections??=[]).push({item:s.id,task:ref,version,at,role:'设计经理',before:[...s.labels],after:labels,
      source:s.source,priorVersion:s.audit?.version||0,priorRole:s.audit?.role||'',priorAt:s.audit?.at||'',
      priorChannel:s.audit?.channel||'',priorVerified:!!s.audit?.verified});
    s.labels=labels;s.source='设计经理';
    s.audit={task:ref,assignee:manager,role:'设计经理',channel:'本机更正',at,verified:false,version};
    corrected++;
  }
  check(corrected>0,invalid);
  if(fresh.length)applyUpdates(j,task,fresh,clock,'本机点选');
  return corrected;
}
function applyUpdates(j,task,updates,clock,channel,review=false,verified=false){
  check(Array.isArray(updates)&&updates.length>0&&updates.length<=180000,invalid);
  const targets=new Map(j.data.styles.filter(s=>s.task===task.id).map(s=>[s.id,s]));
  for(const u of updates){
    const handBack=channel==='交回表'&&u.handBack===true;
    check(only(u,handBack?['id','handBack']:['id','labels'])&&targets.has(u.id),invalid);
    const s=targets.get(u.id);targets.delete(u.id);
    check(!s.labels.length,'这款已经打标。请刷新查看最新结果。');
    const at=new Date(clock()).toISOString();
    if(handBack){
      check(!s.handoff&&task.owner!==manager,invalid);
      s.handoff={at,task:task.id,version:j.data.version,verified};
      continue;
    }
    if(review)check(s.handoff,invalid);
    check(!s.handoff||review||task.owner===manager,'这款已退回，请由经理核对。');
    const handled=review||task.owner===manager;
    s.labels=confirmedLabels(u.labels);s.source=handled?'设计经理':'设计人';
    s.audit={task:task.id,assignee:handled?manager:task.owner,role:handled?'设计经理':'设计人'+String(task.order).padStart(2,'0'),
      channel,at,verified,version:j.data.version};
  }
}
export function designService({root,clock,signal,selectFolder,launch,company,onMerged,getMessenger,promptLogin,verifyDelivery,getDriver,openFeishu,onAuthorized}){
  const store=designStore(root,signal),pictures=designPictures(root,clock);
  const routes=new Map(),prepared=new Map();
  let inbox,current,mapping,ledgerFile;
  function discardMapping(){
    ledgerFile?.close();ledgerFile=null;mapping=null;pictures.clearPreview();
  }
  const show=j=>({work:{...view(j,typeof selectFolder==='function'),canSend:dispatch.enabled(),canFeishu:cloud.available(),...pictures.brief()}});
  const clear=()=>{cloud.clear();discardMapping();pictures.clear();dispatch.clear();routes.clear();prepared.clear();inbox=null;current=null};
  const set=j=>{clear();current={id:j.id,rev:j.rev};pictures.bind(j);return show(j)};
  const isOpen=(id,rev)=>isKey(id)&&id===current?.id&&current.rev===rev;
  async function get(id,rev){
    check(isOpen(id,rev),stale);
    const j=await store.get(id,company());
    check(j.rev===rev,stale);
    return j;
  }
  const dispatch=designDispatch({clock,signal,getMessenger,promptLogin,verifyDelivery,get,store,company,set});
  const cloud=designCloud({root,clock,signal,getDriver,promptLogin,openFeishu,onAuthorized,verifyDelivery,get,isOpen,
    reset(){discardMapping();dispatch.clear()},
    accept(plan){mapping=plan;return pictures.preview(plan)}});
  async function uploaded(kind,bytes){
    if(/^match-(?:xlsx|xls|tsv|csv)$/.test(kind)){
      check(current,stale);
      cloud.clear();discardMapping();dispatch.clear();
      const j=await get(current.id,current.rev);
      const plan=await previewLedger(j,kind.slice(6),bytes,clock,signal);
      signal.throwIfAborted();check(isOpen(j.id,j.rev),stale);
      mapping=plan;
      if(plan.photoBytes?.size)ledgerFile=holdPreview(bytes,plan,clock,()=>{
        if(mapping===plan)discardMapping();
      });
      return pictures.preview(plan);
    }
    check(kind==='inbox'||kind==='return',invalid);
    if(kind==='inbox')inbox=null;
    const file=await readTask(bytes);
    signal.throwIfAborted();
    if(kind==='inbox'){
      // 收到的表格仅作数据读取。在经办人的电脑上不会打开派发者的目录。
      const id=key();
      inbox={id,file,until:clock()+15*60*1000};
      return {id,features,rows:file.styles.map(visibleRow)};
    }
    check(current&&current.id===file.batch,'请选择属于这批款式的打标表。');
    const j=await get(current.id,current.rev),data=readSubmission(j,file);
    const t=j.tasks.find(t=>t.id===data.task),id=key();
    prepared.set(t.id,{id,...data,until:clock()+10*60*1000});
    const returned=data.updates.filter(v=>v.handBack).length;
    return {id,task:t.id,name:taskName(j,t.owner),count:data.updates.length-returned,returned};
  }
  async function merge(o,inputs){
    const j=await store.change(o.id,o.rev,company(),async job=>{
      job.data.version=(job.data.version||0)+1;
      for(const input of inputs){
        const t=job.tasks.find(t=>t.id===input.task);
        check(t,invalid);
        applyUpdates(job,t,input.updates,clock,o.type==='designSave'?'本机点选':'交回表',o.task===manager,!!input.verified);
      }
      await saveSnapshot(job,signal);
    });
    const warning=await onMerged(j);
    const returned=inputs.reduce((sum,i)=>sum+i.updates.filter(x=>x.handBack).length,0);
    return {...set(j),warning,returned,merged:inputs.reduce((n,item)=>n+item.updates.length,0)-returned};
  }
  async function picture(o){
    signal.throwIfAborted();
    check(only(o,['type','id','rev','image'])&&o.type==='designPicture'&&isKey(o.image)&&isOpen(o.id,o.rev),stale);
    return pictures.picture(o);
  }
  async function run(o,destination){
    const is=(type,...props)=>o.type===type&&only(o,['type',...props]);
    const exact=(type,...props)=>is(type,'id','rev',...props)&&isOpen(o.id,o.rev);
    if(o.type.startsWith('designCloud'))return cloud.run(o);
    if(['designRecipients','designSendLogin','designLoginStatus','designCancelSend','designSend'].includes(o.type)){
      check(isOpen(o.id,o.rev),stale);
      return dispatch.run(o);
    }
    if(is('designTemplate'))return {name:'设计初稿_款式标签模板.xlsx',bytes:templateBook().toString('base64')};
    if(is('designList')){clear();return store.list(company())}
    if(is('designOpen','id'))return set(await store.get(o.id,company()));
    if(is('designClose')){clear();return {closed:true}}
    if(is('designActivity','id')){
      if(mapping&&o.id===mapping.id){
        check(clock()<mapping.until,'核对已过期，请重新选择台账。');
        mapping.until=clock()+10*60*1000;
        ledgerFile?.resume();
      }else if(inbox&&o.id===inbox.id){
        check(clock()<inbox.until,'打标表已过期，请重新选择原任务表。');
        inbox.until=clock()+15*60*1000;
      }else check(current&&o.id===current.id,stale);
      return {active:true};
    }
    if(is('designReturn','id','updates')){
      check(inbox&&o.id===inbox.id&&clock()<inbox.until,'打标表已过期，请重新选择原任务表。');
      const f=inbox.file;
      check(Array.isArray(o.updates)&&o.updates.length<=200,invalid);
      if(o.updates.length){
        const byId=new Map(f.styles.map(s=>[s.id,s]));
        const valid=o.updates.map(u=>{
          const handBack=u?.handBack===true;
          check(only(u,handBack?['id','handBack']:['id','labels'])&&byId.has(u.id),invalid);
          const s=byId.get(u.id);byId.delete(u.id);
          if(handBack)check(!s.labels.length&&!s.reason,'请只退回尚未打标的个人任务。');
          return [s,handBack?[]:confirmedLabels(u.labels),handBack];
        });
        for(const [s,labels,handBack] of valid){s.labels=labels;s.handBack=handBack}
      }
      inbox.until=clock()+15*60*1000;
      const done=f.styles.filter(s=>s.labels.length).length;
      const returned=f.styles.filter(s=>s.handBack).length;
      check(done||returned,'请至少为一款选择标签或退回经理。');
      return {done,returned,bytes:taskBook(f.batch,f.task,f.styles).toString('base64'),name:'交回打标表_'+f.task.slice(-8)+'.xlsx'};
    }
    if(exact('designPicture','image'))return picture(o);
    if(exact('designTrace'))return pictures.trace(traceView((await get(o.id,o.rev)).data));
    if(exact('designSheet')){
      const j=await get(o.id,o.rev);
      return {name:'编号核对_'+j.id.slice(-8)+'.xlsx',bytes:reviewBook(j).toString('base64')};
    }
    if(exact('designCancelLedger')){discardMapping();return {cancelled:true}}
    if(exact('designLink','preview','choices','sameBrand','confirm')){
      const plan=mapping,file=ledgerFile;
      file?.pause();ledgerFile=null;mapping=null;pictures.clearPreview();
      let j,linked,created;
      try{
        j=await store.change(o.id,o.rev,company(),async job=>{
          await verifyDelivery(job);
          linked=applyLedger(job,plan,o,clock);
          created=await saveLedgerPictures(root,job,plan,signal);
          await saveSnapshot(job,signal);
        });
      }catch(e){await discardPictures(created);throw e}finally{file?.close()}
      const warning=await onMerged(j,true);
      return {...set(j),warning,linked};
    }
    if(exact('designAccept','selections','verified')){
      const ids=o.selections,known=o.verified??[];
      check(Array.isArray(ids)&&ids.length&&ids.length<=prepared.size&&new Set(ids).size===ids.length,invalid);
      check(Array.isArray(known)&&known.length<=ids.length&&new Set(known).size===known.length&&known.every(id=>ids.includes(id)),invalid);
      const staged=new Map([...prepared.values()].map(p=>[p.id,p]));
      const inputs=ids.map(id=>{
        const data=staged.get(id);check(data&&data.until>clock(),'预览已失效，请重选打标表。');return {...data,verified:known.includes(id)};
      });
      return merge(o,inputs);
    }
    if(exact('designRevise','task','updates','confirm')){
      let corrected;
      const j=await store.change(o.id,o.rev,company(),async job=>{
        await verifyDelivery(job);
        corrected=revise(job,o,clock);
        await saveSnapshot(job,signal);
      });
      const warning=await onMerged(j);
      return {...set(j),warning,corrected,merged:o.updates.length};
    }
    if(exact('designSave','task','updates')){
      check(Array.isArray(o.updates)&&o.updates.length>0&&o.updates.length<=200,invalid);
      if(o.task===manager){
        const j=await get(o.id,o.rev),group=new Map();
        const active=new Map(j.data.styles.filter(s=>s.handoff&&!s.labels.length).map(s=>[s.id,s.task]));
        for(const update of o.updates){
          const id=active.get(update?.id);check(id,invalid);active.delete(update.id);
          if(!group.has(id))group.set(id,[]);
          group.get(id).push(update);
        }
        return merge(o,[...group].map(([task,updates])=>({task,updates})));
      }
      check(isKey(o.task),invalid);
      return merge(o,[{task:o.task,updates:o.updates}]);
    }
    if(exact('designAssign','selected','routes')||exact('designAppend','selected','routes')){
      const approved=[],append=o.type==='designAppend';
      let reused=false;
      const j=await store.change(o.id,o.rev,company(),async job=>{
        const groups=groupWork(append?{...job.data,styles:job.data.styles.filter(s=>!s.task)}:job.data,o.selected);
        if(append)check(job.tasks.length&&groups.size,'没有需要补派的新款。');
        check(groups.size,'本批已全部打标，无需再分发。');
        check(Array.isArray(o.routes)&&o.routes.length<=groups.size,invalid);
        const used=new Set();
        for(const e of o.routes){
          const choice=routes.get(e?.owner);
          check(only(e,['owner','id'])&&groups.has(e.owner)&&!used.has(e.owner)&&choice&&choice.id===e.id&&choice.rev===o.rev,
            '打标人或投递目录已变更，请重新核对。');
          used.add(e.owner);approved.push(choice);
        }
        const prior=new Map(job.tasks.map(t=>[t.id,t.owner]));
        if(!append&&[...groups].every(([owner,items])=>items.every(s=>prior.get(s.task)===owner))){
          reused=true;return;
        }
        if(!append&&job.tasks.length)check(!job.data.styles.some(s=>!s.labels.length&&!s.task),'请先为本次确认的新款补充分工。');
        await publishTasks(job,groups,signal,append);
      });
      const routing=await deliverDesignTasks(j,reused?[]:approved,signal);
      return {...set(j),routing,reused};
    }
    if(exact('designRoute','owner')){
      const j=await get(o.id,o.rev);
      const name=taskName(j,o.owner);
      check(name&&typeof selectFolder==='function',invalid);
      const chosen=await selectFolder(destination.root,signal,'款式打标 · '+name);
      signal.throwIfAborted();
      if(chosen===null)return {cancelled:true};
      const path=await checkDestination(chosen),id=key();
      routes.set(o.owner,{id,path,rev:o.rev,owner:o.owner});
      return {id,path};
    }
    if(exact('designRows','task')){
      const j=await get(o.id,o.rev);
      if(o.task==='saved')return {rows:j.data.styles.filter(s=>s.labels.length).map(visibleRow).map(pictures.style)};
      if(o.task===manager)return {rows:j.data.styles.filter(s=>s.handoff&&!s.labels.length).map(visibleRow).map(pictures.style)};
      const task=j.tasks.find(t=>t.id===o.task);check(task,invalid);
      return {rows:workFor(j,o.task).filter(s=>!s.handoff||s.labels.length||task.owner===manager).map(visibleRow).map(pictures.style)};
    }
    if(exact('designLaunch','kind','task')){
      const j=await get(o.id,o.rev);
      const target=await designTarget(j,o.kind,o.task);
      signal.throwIfAborted();await launch(target);
      return {opened:true};
    }
    throw new IntakeError(stale);
  }
  return {run,clear,uploaded,picture,create:store.create,find:store.find,addPictures:store.addPictures,
    async erpCodes(id,source){
      const job=await store.get(id,company());
      return job.data.rows.map(row=>source==='jst'?row.keys?.sku:row.reason?'':row.style);
    },
    restore:(j,preview)=>store.change(j.id,j.rev,company(),job=>restoreSource(job,preview))};
}
