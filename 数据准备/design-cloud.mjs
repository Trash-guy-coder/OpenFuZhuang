// 在当前设计批次内部选台账。连接与读表都有独立取消信号，不切换部门、不创建第二份取数任务。
import {check,IntakeError} from './transport.mjs';
import {key} from './prep-model.mjs';
import {only} from './office-records.mjs';
import {authLink} from './office-cli.mjs';
import {consentArgs} from './office-connect.mjs';
import {designDepartment} from './design-fields.mjs';
import {createPicker} from './office-picker.mjs';
import {ledgerPicker,readFeishuLedger} from './design-feishu.mjs';

const stale='本次飞书选表已结束，请重新选择款号台账。';
const missing='请在桌面取数中使用已安装飞书官方工具的个人账号连接。也可以继续用本机台账。';
const safe=e=>e instanceof IntakeError?e.message:'飞书台账暂时无法读取，请检查网络与只读权限后重试。';
export function designCloud({root,clock,signal,getDriver,promptLogin,openFeishu,onAuthorized,verifyDelivery,get,isOpen,accept,reset}){
  let session;
  function clear(){
    const c=session;session=null;
    if(!c)return;
    c.control.abort();c.picker?.close();c.link='';c.plan=null;
  }
  const live=c=>session===c&&!c.signal.aborted&&isOpen(c.job,c.rev)&&clock()<c.until&&c.driver===getDriver?.();
  const touch=c=>{if(live(c))c.until=clock()+15*60*1000};
  function state(c){
    check(live(c),stale);
    const {state,token,hint,progress,opened,link}=c;
    if(state==='ready'){
      const plan=c.plan;
      check(plan&&plan.until>clock(),stale);
      clear();
      return {cloud:{state,token},preview:accept(plan)};
    }
    return {cloud:{token,state,hint,progress,media:c.media,canOpen:!!openFeishu,
      ...(state==='grant'?{link,opened}:{})}};
  }
  function work(c,fn){
    Promise.resolve().then(async()=>{
      check(live(c),stale);await fn();
    }).catch(e=>{
      if(!live(c))return;
      c.state='error';c.hint=safe(e);c.link='';c.progress=null;
      c.picker?.close();c.picker=null;
    });
  }
  async function currentJob(c){
    check(live(c),stale);
    const j=await get(c.job,c.rev);
    await verifyDelivery(j);check(live(c),stale);
    return j;
  }
  function read(c,plan,approval){
    check(live(c)&&c.state==='picking',stale);
    c.state='reading';
    work(c,async()=>{
      const j=await currentJob(c);
      const progress=p=>{if(live(c)){c.progress=p;touch(c)}};
      const result=await readFeishuLedger(j,plan,approval,c.driver,{root,clock,signal:c.signal,progress});
      await currentJob(c);
      c.plan=result;c.state='ready';c.progress=null;
    });
  }
  async function login(c,renew){
    const driver=c.driver;
    const ledger=ledgerPicker(await currentJob(c));
    const handoff=async url=>{
      if(!live(c)||c.link||typeof url!=='string'||authLink('feishu',url)!==url||!consentArgs('feishu',url))return;
      c.link=url;c.state='grant';
      try{c.opened=!!await promptLogin?.('feishu',url,c.signal)}catch{c.opened=false}
    };
    const ok=await driver.connect('feishu',c.signal,handoff,()=>{},true,renew);
    check(live(c)&&ok===true,'飞书还没有确认授权，请重试。');
    if(c.link&&onAuthorized)Promise.resolve().then(()=>live(c)&&onAuthorized()).catch(()=>{});
    c.link='';
    const caps=driver.capabilities();
    if(!caps.table||!caps.directory||!caps.browse){
      c.state='more';c.hint='读取台账需要飞书的表格搜索、子表目录和记录读取权限。';return;
    }
    c.media=!!caps.media;
    c.picker=createPicker({driver,source:'feishu',teamId:designDepartment,clock,ledger,
      reset:()=>touch(c),onRead:(plan,approval)=>read(c,plan,approval)});
    c.state='picking';
  }
  function start(o,renew){
    const driver=getDriver?.(),p=driver?.providers?.().feishu;
    check(p?.installed&&p.mode==='personal'&&driver.listBases&&driver.connect&&driver.capabilities,missing);
    clear();reset();
    const control=new AbortController();
    const c=session={driver,control,signal:AbortSignal.any([signal,control.signal]),token:key(),job:o.id,rev:o.rev,
      state:'connecting',until:clock()+15*60*1000};
    work(c,()=>login(c,renew));return state(c);
  }
  async function run(o){
    const exact=(type,...keys)=>o.type===type&&only(o,['type','id','rev',...keys])&&isOpen(o.id,o.rev);
    if(exact('designCloudStart'))return start(o,false);
    const c=session;
    check(c&&o.id===c.job&&o.rev===c.rev&&o.session===c.token,stale);
    if(exact('designCloudCancel','session')){clear();return {cancelled:true}}
    check(live(c),stale);touch(c);
    if(exact('designCloudState','session'))return state(c);
    if(exact('designCloudRenew','session')){
      check(c.state==='more'||c.state==='picking'&&!c.media,stale);
      return start(o,true);
    }
    check(c.state==='picking'&&c.picker,stale);
    if(exact('designCloudOpen','session')){
      check(openFeishu&&await openFeishu(c.signal),'未能切换到飞书。请自行打开台账，回到这里点「最近打开」。');
      check(live(c),stale);return {opened:true};
    }
    check(exact('designCloudPick','session','command')&&['state','list','more','choose','back','confirm'].includes(o.command?.action),stale);
    const a=o.command;
    if(c.failure&&a.action==='state'){const error=c.failure;c.failure=null;return {picker:{error}}}
    if(['list','more','choose'].includes(a.action)){
      check(!c.busy,stale);
      c.busy=true;c.failure=null;
      // 文件列表或多子表表头可能需要多页。释放前台操作，让返回键可以立即中断网络请求。
      c.picker.action(a).catch(e=>{if(live(c))c.failure=safe(e)}).finally(()=>{c.busy=false});
      return {picker:{state:'loading',source:'feishu'}};
    }
    const picker=await c.picker.action(a);
    check(live(c),stale);return {picker};
  }
  return {clear,run,available:()=>!!getDriver};
}
