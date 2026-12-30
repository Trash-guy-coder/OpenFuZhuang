import {realpath,lstat} from 'node:fs/promises';
import {basename} from 'node:path';
import {check,IntakeError} from './transport.mjs';
import {only} from './office-records.mjs';
import {verifiedTarget,rootDir} from './office-batch.mjs';
import {createLedger,snapshot,configure,nextRound,roundDetail,boardLock} from './prep-store.mjs';
import {channels,origins,roles,recommend,definition,receipt,sameTask,key} from './prep-model.mjs';
import {writeCards,card,routeCards} from './prep-card.mjs';
import {checkDestination} from './office-destination.mjs';
import {previewFile,processFile,today} from './prep-file.mjs';
import {previewArchive,resumeArchive} from './design-archive.mjs';
import {digest} from './office-values.mjs';
import {designService} from './design-service.mjs';
import {designDepartment,designReport} from './design-fields.mjs';
import {designCounts} from './design-model.mjs';
import {holdPreview} from './erp-storage.mjs';

const invalid='操作与当前任务不符，请刷新看板。';
const readonly='本机看板暂时无法使用，普通办公取数不受影响。';
export async function createPreparation({root,clock,launch,selectFolder,getMessenger,promptLogin,getDriver,openFeishu,onAuthorized}){
  const destinations=new Map();
  const control=new AbortController(),signal=control.signal;
  const ledger=createLedger(root,signal);
  let board,active,pending,pendingFile,dispatch,delivered,unavailable=false,busy=false;
  const refresh=async()=>{
    board=snapshot(await ledger.read());unavailable=false;
    if(dispatch?.number!==board.company?.number||dispatch?.company!==board.company?.id)dispatch=null;
  };
  try{await refresh()}catch{unavailable=true}
  const design=designService({root,clock,launch,selectFolder,signal,getMessenger,promptLogin,getDriver,openFeishu,onAuthorized,company:()=>board?.company?.id||'',
    async verifyDelivery(job){
      if(!job.company)return;
      // 有多个桌面窗口时，必须取最新看板，不沿用打开打标页时的企业和批次。
      const group=snapshot(await ledger.read()).company;
      const t=group?.tasks.find(v=>v.id===job.receipt.id);
      check(group?.id===job.company&&t?.result?.batch===job.id&&t.hasFolder&&!t.external,
        '当前企业或设计任务已更换，请回到最新任务再分发。');
    },
    onMerged:async (job,matched=false)=>{
      if(delivered?.summary?.receipt.batch===job.id)delivered.summary.receipt=job.receipt;
      if(!job.guest){
        try{await ledger.designProgress(job.receipt,matched);await refresh()}
        catch{return '款式已合并。看板任务已经改变或未能保存，请核对对应批次，再使用该批回执。'}
      }
      return '';
    }});
  const current=()=>active?{...active.task,guest:active.guest,standalone:!!active.standalone,...definition(active.task.team,active.task.report)}:null;
  const brief=()=>{
    const g=board?.company;
    return {unavailable,rev:board?.rev,company:g?{name:g.name,totals:g.totals,
      tasks:g.tasks.filter(t=>!definition(t.team,t.report).spec.localOnly).map(({id,team,title})=>({id,team,title}))}:null,
      active:current(),delivery:delivered?.summary};
  };
  const fullView=()=>({board,catalog:{roles,channels,origins,canRoute:typeof selectFolder==='function'},routing:dispatch?.company===board?.company?.id?dispatch?.routing:null,active:current(),delivery:delivered?.summary,
    dispatch:dispatch?.company===board?.company?.id?dispatch?.path:null});
  function discardPending(){
    pendingFile?.close();pendingFile=null;pending=null;
  }
  const forget=()=>{active=null;discardPending();delivered=null;design.clear()};
  function getTask(id){
    const task=board?.company?.tasks.find(t=>t.id===id);
    check(task,invalid);
    return task;
  }
  async function register(r,local){
    const result={receipt:r,guest:active.guest,standalone:!!active.standalone,recorded:false,folder:local?.folder||''};
    if(active.task.team===designDepartment&&local?.design){
      try{await design.create(active,r,local);result.designId=r.batch}
      catch(e){
        if(signal.aborted)throw e;
        result.warning='原始清洗结果已保存，分工文件未能写入。请检查本机目录权限和磁盘空间，重新整理后再分发。';
      }
      delete local.design;delete local.photos;
    }
    if(!active.guest&&(!r.design||result.designId)){
      try{
        await ledger.record(active,r,local);result.recorded=true;
        await refresh();
      }catch{
        result.warning=result.recorded?'已保存，请刷新看板。':'文件已保存，但任务已变更或看板未能写入。请保留回执，在原企业核对后导入。';
      }
    }
    delivered={summary:result,local};
    discardPending();active=null;
  }
  function standalone(){
    return {task:{format:'ofz-task/1',team:designDepartment,report:designReport,id:key()},guest:true,standalone:true};
  }
  async function online(result,team,source){
    if(!active&&team===designDepartment&&result.design)active=standalone();
    if(!active)return;
    check(active.task.team===team,invalid);
    const c=result.summary;
    const target=active.task.report===designReport?
      Math.min(result.design?.styles.length||0,c.cleaning.ok):result.reportCounts?.[active.task.report]||0;
    const sourceKey=active.standalone&&result.proof?.library?.sha?digest(JSON.stringify([result.proof.library.sha,'archive'])):'';
    await register(receipt(active.task,source,today(clock),c.cleaning,target,c.issues+(c.cleaning.businessReview||0),c.file?.skipped||0,result.design&&designCounts(result.design)),
      {folder:result.folder,photoSource:result.folder,proof:result.proof,design:result.design,sourceKey});
    delete result.design;
  }
  async function exclusive(fn){
    check(!busy&&!signal.aborted,'正在处理部门任务，请稍候。');
    busy=true;
    try{return await fn()}finally{busy=false}
  }
  async function run(o,destination){
    check(typeof o?.type==='string',invalid);
    const is=(name,...keys)=>o.type===name&&only(o,['type',...keys]);
    if(is('chooseArchive')){
      check((!active||active.standalone)&&typeof selectFolder==='function','请先退出当前部门任务，再选择已归档的设计批次。');
      const folder=await selectFolder(destination.root,signal,'选择「资料_设计开发_…」文件夹');
      signal.throwIfAborted();
      if(!folder)return {cancelled:true};
      const preview=await previewArchive(folder,clock);
      signal.throwIfAborted();
      forget();active=standalone();pending=preview;
      return {...fullView(),archive:pending.view};
    }
    if(is('designStart')){
      check(!active||active.standalone,'请先退出当前部门任务。');forget();active=standalone();return fullView();
    }
    if(o.type.startsWith('design')){
      const value=await design.run(o,destination);
      return {...value,...((value.merged||value.returned||value.linked)&&board?{board,catalog:fullView().catalog,active:current(),delivery:delivered?.summary}:{})};
    }
    if(is('board')){
      await refresh();
      return fullView();
    }
    if(is('recommend','channels','origins'))return {assignments:recommend(o.channels,o.origins)};
    if(is('leave')){forget();return fullView()}
    if(is('openLocal')){
      check(delivered?.local,invalid);
      const path=await verifiedTarget(delivered.local,'folder');
      signal.throwIfAborted();await launch(path);
      return {opened:true};
    }
    if(is('openResult','id','batch')){
      const output=await ledger.output(o.id,o.batch);
      const path=await verifiedTarget(output,'folder');
      signal.throwIfAborted();await launch(path);
      return {opened:true};
    }
    if(is('openCards')){
      const path=dispatch?.path;
      check(path&&dispatch.company===board.company?.id&&/^部门任务_\d{14}_[0-9a-f]{8}$/.test(basename(path))&&
        (await lstat(path)).isDirectory()&&await realpath(path)===path,'请重新导出一份部门任务单。');
      signal.throwIfAborted();await launch(path);
      return {opened:true};
    }
    if(is('submit','id','index','confirm')||is('submit','id','index','confirm','pictures')&&typeof o.pictures==='boolean'){
      check(active&&pending,invalid);
      check(o.confirm===true&&o.id===pending.id&&Number.isInteger(o.index)&&clock()<pending.until&&
        (!pending.archive||o.index===0),'本次核对已失效，请重新选择原表。');
      // 不同桌面进程可能同时确认同一张表。在查询和写入之间持有同一个短期本机锁。
      const file=pendingFile;
      file?.pause();
      let release;
      try{
        if(active.standalone)release=await boardLock(await rootDir(root));
        return await submitLocal(o,destination);
      }finally{file?.resume();if(release)await release()}
    }
    async function submitLocal(o,destination){
      let sourceKey='';
      if(active.standalone){
        const scope=pending.archive?'archive':pending.choices.flatMap((p,i)=>p.plan&&(o.index===-1||i===o.index)?[i]:[]);
        check(scope.length,invalid);
        sourceKey=digest(JSON.stringify([pending.stamp,scope]));
        const job=await design.find(sourceKey);
        if(job){
          if(!pending.archive&&o.pictures===true&&!job.data.localPhotos)
            await design.addPictures(job,scope.map(i=>pending.choices[i]));
          if(pending.archive&&job.photoSource!==pending.folder)await design.restore(job,pending);
          delivered={summary:{receipt:job.receipt,guest:true,standalone:true,recorded:false,folder:job.folder,designId:job.id,reused:true},
            local:{folder:job.folder,proof:job.proof}};
          discardPending();active=null;return fullView();
        }
      }
      const local=pending.archive?await resumeArchive(active.task,pending,destination,signal):
        await processFile(active.task,pending,o,destination,clock,signal,active);
      local.sourceKey=sourceKey;
      await register(local.receipt,local);
      return fullView();
    }
    if(is('discard')){discardPending();return fullView()}
    if(is('start','file')||is('start','id','rev')){
      if(!o.file)check(o.rev===board?.rev,invalid);
      const next=await ledger.start(o,o.rev);
      if(!next.guest)await refresh();
      forget();active=next;
      return fullView();
    }
    check(!unavailable&&board,readonly);
    if(is('card','id'))return card(getTask(o.id));
    check(typeof o.rev==='string'&&o.rev===board.rev,invalid);
    if(is('history','rev','number')){
      const state=await ledger.read();
      check(state.rev===o.rev,invalid);
      return {round:roundDetail(state,o.number)};
    }
    if(is('chooseRoute','rev','team','report','owner')){
      check(typeof selectFolder==='function'&&typeof o.owner==='string'&&o.owner.length<=16,invalid);
      const {role}=definition(o.team,o.report);
      const choice=await selectFolder(destination.root,signal,role.name);
      signal.throwIfAborted();
      if(choice===null)return {cancelled:true};
      const path=await checkDestination(choice);
      const entry={id:key(),rev:o.rev,team:o.team,report:o.report,owner:o.owner,path};
      destinations.set(o.team,entry);
      return {id:entry.id,path};
    }
    if(is('configure','rev','profile','routes')){
      const requested=o.routes===undefined?[]:o.routes;
      check(Array.isArray(requested)&&requested.length<=15&&new Set(requested.map(v=>v.team)).size===requested.length,invalid);
      const delivery=requested.map(entry=>{
        const dest=destinations.get(entry.team);
        const a=o.profile?.assignments?.find(v=>v.team===entry.team);
        check(only(entry,['id','team'])&&dest&&a&&dest.report===a.report&&dest.owner===a.owner&&dest.rev===o.rev&&dest.id===entry.id,
          '岗位或投递位置已经改变，请重新选择对应的投递文件夹。');
        return dest;
      });
      const update=await ledger.change(o.rev,s=>configure(s,o.profile),tasks=>writeCards(destination,tasks,signal));
      board=snapshot(update.state);forget();
      destinations.clear();
      const routing=await routeCards(update.result,delivery,signal);
      dispatch={path:update.folder,company:board.company.id,number:board.company.number,routing};
    }else if(is('nextRound','rev','cycle','due','picks')){
      const update=await ledger.change(o.rev,s=>nextRound(s,o),tasks=>writeCards(destination,tasks,signal));
      board=snapshot(update.state);forget();destinations.clear();
      dispatch={path:update.folder,company:board.company.id,number:board.company.number};
    }else if(is('export','rev')){
      await refresh();check(o.rev===board.rev&&board.company,invalid);
      const path=await writeCards(destination,board.company.tasks,signal);
      dispatch={path,company:board.company.id,number:board.company.number};
    }else if(is('switch','rev','id')){
      const update=await ledger.change(o.rev,s=>{check(s.groups.some(g=>g.id===o.id),invalid);s.current=o.id});
      board=snapshot(update.state);forget();dispatch=null;
    }else if(is('exclude','rev','report','excluded')){
      board=snapshot((await ledger.exclude(o.rev,o.report,o.excluded)).state);
    }else if(is('stored','rev','id','batch','confirmed')){
      board=snapshot((await ledger.stored(o.rev,o.id,o.batch,o.confirmed)).state);
    }else if(is('review','rev','id','batch','trace','answer','experience','revision')){
      const update=await ledger.review(o.rev,o.id,o.batch,o.trace,o.answer,o.experience,o.revision);board=snapshot(update.state);
    }else if(is('collect','rev','receipts','replacements')){
      const update=await ledger.collect(o.rev,o.receipts,o.replacements);
      board=snapshot(update.state);forget();
    }else throw new IntakeError(invalid);
    return fullView();
  }
  return {
    brief,get busy(){return busy},get bound(){return active?.task},get designSource(){return active?.task.team===designDepartment},get localOnly(){
      return !!active&&definition(active.task.team,active.task.report).spec.localOnly;
    },
    close(){control.abort();forget();board=null;dispatch=null;destinations.clear()},
    forget,online,picture:design.picture,
    erpCodes:(id,source)=>exclusive(()=>design.erpCodes(id,source)),
    run:(o,d)=>exclusive(()=>run(o,d)),
    async acceptQuick(o){
      if(!o.assignment)return;
      const t=getTask(o.assignment.id);
      check(!active&&only(o.assignment,['id','rev'])&&t.team===o.department&&!definition(t.team,t.report).spec.localOnly,invalid);
      await exclusive(()=>run({type:'start',id:t.id,rev:o.assignment.rev}));
    },
    designFile:(kind,bytes)=>exclusive(()=>design.uploaded(kind,bytes)),
    file:(ext,bytes,onMissingRows)=>exclusive(async()=>{
      check(active,invalid);discardPending();
      const target=active.task,result=await previewFile(target,ext,bytes,clock,onMissingRows);
      check(!signal.aborted&&sameTask(target,active?.task),invalid);pending=result;
      if(result.view.sheets.some(s=>s.pictures))pendingFile=holdPreview(bytes,result,clock,()=>{
        if(pending===result)discardPending();
      });
      return result.view;
    })
  };
}
