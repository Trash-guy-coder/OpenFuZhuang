import {localDriver,platforms,authLink} from '../../../数据准备/office-cli.mjs';
import {only,locate,limits} from '../../../数据准备/office-records.mjs';
import {IntakeError} from '../../../数据准备/transport.mjs';
import {FeishuSetupError} from '../../../数据准备/feishu-readonly.mjs';
import {sources,inspect,readSheet,joint,recheck,TrialError} from './trial.mjs';

const valid=(ok,code='request')=>{if(!ok)throw new TrialError(code)};
const exact=(obj,keys=[])=>only(obj,['action',...keys])&&Object.keys(obj).length===keys.length+1;
function issue(error,stage){
  if(error instanceof FeishuSetupError)return error.kind;
  if(error instanceof TrialError)return error.message;
  if(error instanceof IntakeError){
    if(/分页|所有页|游标|记录或字段编号/.test(error.message))return 'pagination';
    if(/超过单表|规模/.test(error.message))return 'count';
    if(/复合单元格|必须是文本|日期|可疑|公式|隐私/.test(error.message))return 'format';
    if(/表头|未配置的列|确认范围/.test(error.message))return stage==='headers'?'columns':'changed';
  }
  return stage==='login'?'login':stage==='headers'?'access':'read';
}

// 独立于业务取数，不沿用已保存的表、映射或审批。只有本次会话持有表格位置。
export async function createTrial({sheets,driver,localEnv,clock=Date.now,onActivity=()=>{},platform}){
  valid(!platform||sources.includes(platform),'setup');
  const enabled=platform?[platform]:sources;
  const simulated=!!driver;
  let client=driver??await localDriver(localEnv);
  const results={},targets={},verified={};
  let state='idle',source='',pending,active,progress,reason='',link='',combined=null,closed=false;
  const installed=s=>!!client.providers()[s].installed;
  const blank=s=>({login:'untested',header:'untested',rows:'untested',permission:'untested',
    ...(s==='feishu'&&!simulated?{mode:client.providers().feishu.mode==='app'?'app':'user'}:{})});
  for(const s of enabled)results[s]=blank(s);
  function reset(s,all=false){
    delete targets[s];delete verified[s];combined=null;
    results[s]={...blank(s),login:all?'untested':results[s].login};
  }
  const summary=()=>({
    format:'OpenFuZhuang/trial-1',simulated,checkedAt:new Date(clock()).toISOString(),
    results:structuredClone(results),combined,stage:state,source,reason
  });
  function info(){
    if(pending&&state==='ready'&&clock()>=pending.plan.expiry){
      pending=null;state='error';reason='expired';
    }
    const current=client.providers();
    return {...summary(),progress,link,preview:pending?.preview,
      platforms:Object.fromEntries(enabled.map(s=>[s,{
        installed:!!current[s]?.installed,
        name:current[s]?.name||platforms[s].name,
        cli:current[s]?.cli||platforms[s].cli,
        install:current[s]?.install||platforms[s].install,
        title:sheets[s].title,filename:sheets[s].name
      }]))};
  }
  function cancel(){
    active?.abort();active=null;link='';pending=null;progress=null;
    reason='';state='idle';
  }
  function close(){
    closed=true;cancel();
    for(const s of enabled)reset(s,true);
  }
  function begin(stage,s,operation){
    valid(!closed&&!active);
    const controller=new AbortController();
    const {signal}=controller;
    active=controller;state=stage;reason='';source=s;link='';progress=null;
    const update=data=>{
      if(active===controller&&!closed){progress=data;onActivity()}
    };
    Promise.resolve().then(async()=>{
      signal.throwIfAborted();
      const finish=await operation(signal,update);
      if(active===controller&&!closed)finish();
    }).catch(err=>{
      if(closed||active!==controller)return;
      pending=null;
      if(stage==='probe'){
        results[s].permission='inconclusive';state='done';reason='probeUnknown';
      }else{
        state='error';reason=issue(err,stage);
        if(stage==='login')results[s].login='unconfirmed';
        if(stage==='headers')results[s].header='unconfirmed';
        if(stage==='reading')results[s].rows='unconfirmed';
      }
    }).finally(()=>{
      if(active===controller){active=null;link='';progress=null;onActivity()}
    });
  }
  async function binding(signal){
    try{return await client.wecomStatus(signal)}catch{throw new TrialError('wecomStatus')}
  }
  async function mustBeBound(s,signal){
    if(s==='wecom')valid(await binding(signal)==='authorized','wecomUnbound');
    signal.throwIfAborted();
  }
  async function act(o){
    valid(!closed&&typeof o?.action==='string');
    if(o.action==='state'&&exact(o))return info();
    if(o.action==='summary'&&exact(o))return summary();
    if(o.action==='cancel'&&exact(o)){
      cancel();onActivity();return info();
    }
    valid(!active,'busy');
    onActivity();
    if(o.action==='detect'&&exact(o)&&!pending){
      if(!simulated){
        const next=await localDriver(localEnv);
        valid(!active&&!pending&&!closed,'busy');
        client=next;
      }
      return info();
    }
    if(o.action==='read'){
      const selected=pending;
      valid(state==='ready'&&selected&&exact(o,['id','confirm'])&&o.id===selected.plan.id&&o.confirm===true,'approval');
      pending=null;
      const s=selected.sheet.source;
      if(clock()>=selected.plan.expiry){state='error';reason='expired';return info()}
      results[s].readApprovedAt=new Date(clock()).toISOString();
      begin('reading',s,async(signal,update)=>{
        await mustBeBound(s,signal);
        const {safe,counts}=await readSheet(selected,client,{signal,clock,onPage:(read,pages)=>update({read,pages})});
        signal.throwIfAborted();
        let match=null,failed=false;
        try{match=await joint({...verified,[s]:safe})}catch{failed=true}
        return ()=>{
          verified[s]=safe;targets[s]=selected.plan.tables[0];combined=match;
          Object.assign(results[s],{rows:'matched',...counts,matchedAt:new Date(clock()).toISOString()});
          state='done';reason=failed?'joint':'';
        };
      });
      return info();
    }
    const s=o.source;
    valid(enabled.includes(s)&&!pending);
    if(o.action==='download'&&exact(o,['source'])){
      const sheet=sheets[s];
      return {filename:sheet.name,bytes:Buffer.from(sheet.bytes).toString('base64')};
    }
    valid(installed(s),'missing');
    if(o.action==='login'&&exact(o,['source'])){
      reset(s,true);
      begin('login',s,async signal=>{
        const existing=s==='wecom'?await binding(signal):null;
        signal.throwIfAborted();
        if(s==='wecom')valid(['authorized','unauthorized'].includes(existing),'wecomStatus');
        if(existing!=='authorized'){
          await client.login(s,signal,url=>{
            if(!closed&&!signal.aborted)link=authLink(s,url);
          });
          await mustBeBound(s,signal);
        }
        return ()=>{
          state='idle';
          results[s].login=existing==='authorized'?'existing':'completed';
          reason=existing==='authorized'?'alreadyBound':'loginFinished';
        };
      });
    }else if(o.action==='headers'&&exact(o,['source','address','sheet','identity'])&&o.identity===true){
      reset(s);
      results[s].identityConfirmedByUser=true;
      results[s].identityConfirmedAt=new Date(clock()).toISOString();
      begin('headers',s,async signal=>{
        try{locate({source:s,report:sheets[s].report,address:o.address,sheet:o.sheet})}
        catch{throw new TrialError('location')}
        await mustBeBound(s,signal);
        const selected=await inspect(sheets[s],o,client,{signal,clock});
        return ()=>{
          pending=selected;state='ready';results[s].header='matched';
          if(results[s].login==='untested')results[s].login='notRun';
        };
      });
    }else if(o.action==='probe'&&exact(o,['source','confirm'])&&o.confirm===true&&targets[s]){
      results[s].permission='untested';
      results[s].permissionCheckedAt=new Date(clock()).toISOString();
      begin('probe',s,async signal=>{
        await mustBeBound(s,signal);
        await recheck(targets[s],client,signal);
        return ()=>{results[s].permission='columnsStillReadable';state='done';reason='stillReadable'};
      });
    }else throw new TrialError('request');
    return info();
  }
  // 固定错误代码。后端、SDK、权限信息和表中原文均不回显。
  async function action(o){
    try{return await act(o)}
    catch(error){return {error:error instanceof TrialError?error.message:'request'}}
  }
  return {action,close,summary};
}
export const inactivity=limits.ttl;
