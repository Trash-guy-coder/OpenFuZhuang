// 派发授权、已匹配的平台人员标识和一次性预览只存在当前桌面进程。
// 页面只能选择本批已分配的个人任务以及服务端生成的候选票据。
import {check,IntakeError} from './transport.mjs';
import {only} from './office-records.mjs';
import {manager} from './design-model.mjs';
import {key,isKey} from './prep-model.mjs';
import {channels} from './design-platform.mjs';

const expired='收件人预览已失效。请回到打标进度重新核对。';
const unavailable='此入口只支持桌面版的个人打标表分发。';
const changed='分工已变化。请先刷新进度，再核对个人任务。';
const authError='平台尚未完成发送授权。请核对本人账号、平台权限或企业设置。原任务表仍在本机。';
const allowed=(j,t)=>t&&t.owner!==manager&&(!t.delivery||t.delivery.state==='blocked')&&
  !j.data.styles.some(s=>s.task===t.id&&s.handoff&&!s.labels.length)&&
  j.data.styles.some(s=>s.task===t.id&&!s.labels.length&&s.owner===t.owner);
const validQr=rows=>Array.isArray(rows)&&rows.length>=29&&rows.length<=185&&
  rows.every(row=>typeof row==='string'&&row.length===rows.length&&/^[01]+$/.test(row));
export function designDispatch({clock,signal,getMessenger,promptLogin,verifyDelivery,get,store,company,set}){
  let plan,auth;
  function clear(){
    plan=null;
    const p=auth;auth=null;p?.control?.abort();
  }
  const enabled=()=>!!getMessenger?.();
  function loginState(){
    const {id,state,source,link,qr,opened}=auth;
    return {login:{id,state,source,...(state==='busy'?{link,qr,opened}:{})}};
  }
  async function preview(o){
    clear();
    const api=getMessenger?.();
    check(api&&Object.hasOwn(channels,o.source)&&o.lookup===true,unavailable);
    const j=await get(o.id,o.rev);
    check(Array.isArray(o.tasks)&&o.tasks.length&&new Set(o.tasks).size===o.tasks.length&&o.tasks.every(isKey),changed);
    const tasks=o.tasks.map(id=>{
      const t=j.tasks.find(t=>t.id===id);
      check(allowed(j,t),changed);
      const name=j.data.people.find(p=>p.id===t.owner)?.name;
      check(name,changed);
      return {t,name};
    });
    const {source}=o;
    await verifyDelivery(j);
    const account=await api.probe(source,signal);
    signal.throwIfAborted();
    if(account.login){
      auth={id:key(),job:j.id,rev:j.rev,source,api,state:'required',until:clock()+5*60*1000};
      return loginState();
    }
    await verifyDelivery(j);
    const found=await api.find(account,tasks.map(p=>p.name),signal);
    signal.throwIfAborted();
    const options=new Map(),rows=[];
    for(const {t,name} of tasks){
      const result=found.get(name),choices=[];
      for(const target of result?.matches||[]){
        const id=key();
        choices.push({id,name:target.name,detail:target.detail});
        options.set(id,{task:t.id,target,lookup:name});
      }
      rows.push({task:t.id,choices,issue:result?.ambiguous?'same':result?.issue?'lookup':choices.length?'':'absent'});
    }
    plan={id:key(),job:j.id,rev:j.rev,api,account,options,until:clock()+5*60*1000};
    return {preview:{id:plan.id,source,from:account.title,rows}};
  }
  async function startLogin(o){
    const a=auth;
    check(a&&a.state==='required'&&a.id===o.login&&a.job===o.id&&a.rev===o.rev&&o.consent===true&&clock()<a.until,expired);
    await verifyDelivery(await get(o.id,o.rev));
    a.state='busy';a.control=new AbortController();
    const current=()=>auth===a&&a.state==='busy'&&!signal.aborted&&!a.control.signal.aborted;
    const onLink=url=>{
      if(!current()||a.link||a.source==='wecom')return;
      a.link=url;
      Promise.resolve().then(()=>current()&&promptLogin?.(a.source,url,a.control.signal))
        .then(ok=>{if(current())a.opened=!!ok}).catch(()=>{if(current())a.opened=false});
    };
    const onQr=rows=>{if(current()&&a.source==='wecom'&&validQr(rows))a.qr=rows};
    a.until=clock()+5*60*1000;
    Promise.resolve().then(()=>a.api.login(a.source,a.control.signal,onLink,onQr)).then(async()=>{
      if(!current())return;
      const account=await a.api.probe(a.source,a.control.signal);
      if(current())a.state=account.login?'failed':'ready';
    }).catch(()=>{if(current())a.state='failed'}).finally(()=>{a.link='';a.qr=undefined});
    return loginState();
  }
  async function submit(o){
    const p=plan;plan=null;
    check(o.confirm===true&&p&&p.job===o.id&&p.rev===o.rev&&p.id===o.preview&&o.source===p.account.source&&
      clock()<p.until&&p.api===getMessenger?.(),expired);
    let j=await get(o.id,o.rev);
    check(Array.isArray(o.choices)&&o.choices.length>0&&o.choices.length<=p.options.size,expired);
    const tasks=new Set(),destinations=new Set();
    const actions=o.choices.map(choice=>{
      const entry=p.options.get(choice?.choice),t=entry&&j.tasks.find(x=>x.id===entry.task);
      check(only(choice,['choice','task'])&&entry&&entry.task===choice.task&&allowed(j,t)&&!tasks.has(t.id),expired);
      check(!destinations.has(entry.target.value),'同一收件人对应多份任务，请核对姓名和部门。');
      tasks.add(t.id);destinations.add(entry.target.value);return entry;
    });
    const results=[];
    await verifyDelivery(j);
    for(const a of actions){
      signal.throwIfAborted();
      if(clock()>=p.until){results.push({task:a.task,state:'expired'});continue}
      try{
        await verifyDelivery(j);
        await p.api.recheck(p.account,a.target,a.lookup,signal);
        await verifyDelivery(j);
      }catch{
        signal.throwIfAborted();results.push({task:a.task,state:'changed'});continue;
      }
      if(clock()>=p.until){results.push({task:a.task,state:'expired'});continue}
      let attempted=false;
      try{
        j=await store.deliver(j.id,j.rev,company(),a.task,o.source,async file=>{
          try{await verifyDelivery(j)}catch{return 'blocked'}
          attempted=true;
          return p.api.send(p.account,a.target,a.lookup,file,signal,()=>verifyDelivery(j));
        });
        results.push({task:a.task,state:j.tasks.find(t=>t.id===a.task).delivery.state});
      }catch{
        signal.throwIfAborted();
        // 他人可能更新了任务。不能拿新版本的分工沿用旧版确认。
        j=await store.get(j.id,company());
        const t=j.tasks.find(t=>t.id===a.task);
        const pending=attempted&&t?.delivery?.source===o.source&&t.delivery.state==='unknown';
        results.push({task:a.task,state:pending?'unknown':'stale'});
        break;
      }
    }
    return {...set(j),dispatchResult:{source:o.source,results,requested:actions.length}};
  }
  async function run(o){
    const exact=(type,...props)=>o.type===type&&only(o,['type','id','rev',...props]);
    if(exact('designRecipients','source','tasks','lookup'))return preview(o);
    if(exact('designSendLogin','login','consent'))return startLogin(o);
    if(exact('designLoginStatus','login')){
      check(auth&&auth.id===o.login&&auth.job===o.id&&auth.rev===o.rev,expired);
      if(clock()>=auth.until||auth.state==='failed'){clear();throw new IntakeError(authError)}
      return loginState();
    }
    if(exact('designCancelSend')){clear();return {cancelled:true}}
    if(exact('designSend','preview','source','choices','confirm'))return submit(o);
    throw new IntakeError(expired);
  }
  return {enabled,clear,run};
}
