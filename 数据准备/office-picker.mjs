import {randomBytes} from 'node:crypto';
import {batchSuffix} from './prep-model.mjs';
import {check} from './transport.mjs';
import {only} from './office-records.mjs';
import {planArchive,showArchive} from './office-archive.mjs';
import {pictureColumn} from './design-fields.mjs';
import {department} from './office-department.mjs';
import {pickerTabs} from './office-choose.mjs';

const invalid='选表范围已变更，请回到部门入口重新选择。';
export function pickerSources(driver){
  return [...(driver.listBases?['feishu']:[]),...(driver.listOfficeFiles?['dingtalk','wecom']:[])];
}
// 在工作台当前会话内选表。只接受本次列表中的随机选项，不接收文件链接、原表编号或 CLI 参数。
export function createPicker({driver,source='feishu',teamId,clock=Date.now,reset,onRead,openWecom,ledger}){
  const id=randomBytes(16).toString('hex');
  const team=department(teamId);
  check(pickerSources(driver).includes(source),invalid);
  const tabs=pickerTabs(source,team.name);
  const control=new AbortController(),signal=control.signal;
  const list=(tab,cursor)=>source==='feishu'?driver.listBases(tab,cursor,signal):driver.listOfficeFiles(source,team.name,tab,cursor,signal);
  let mode='recent',next='',busy=false,loaded=false,confirmed=false,plan,title='',progress,skipped=0;
  let latest='',checks=0,until=0,after=0,refreshing=false,revision=0;
  const entries=new Map(),cursors=new Set();
  const designPictures=view=>team.id==='team8'&&view.tables.some(t=>!t.noMedia&&t.fields.some(f=>f.type==='file'&&pictureColumn(f.name)));
  const watching=()=>source==='wecom'&&loaded&&mode==='recent'&&checks<8&&until>clock()&&!plan&&!confirmed;
  const state=()=>{
    const base={source,department:team.name};
    if(confirmed)return {...base,state:'reading'};
    if(busy)return {...base,state:'loading',progress};
    if(plan){
      if(ledger)return {...base,state:'confirm',title,id:plan.id,ignored:plan.file.ignored,...ledger.scope(plan)};
      const view=showArchive(plan);
      return {...base,state:'confirm',title,id:view.id,ignored:view.file.ignored,
        ...(team.id==='team8'?{design:true,designPictures:designPictures(view)}:{}),
        download:view.tables.some(t=>!t.noMedia&&t.fields.some(f=>f.type==='file')),
        tables:view.tables.map(t=>({title:t.title,excluded:t.excluded,fields:t.fields.map(f=>f.name)}))};
    }
    return {...base,state:'list',tabs,mode,loaded,more:!!next,skipped,watching:watching(),
      files:[...entries.values()].map(({id,title,date,kind})=>({id,title,date,wiki:kind==='wiki',fresh:id===latest}))};
  };
  async function action(o){
    signal.throwIfAborted();
    check(typeof o?.action==='string',invalid);
    const simple=only(o,['action']);
    if(simple&&o.action==='state')return state();
    check(!busy&&!confirmed,invalid);
    // 仅按本人点击打开已核验的企业微信，不把本机地址传给客户端。
    if(simple&&o.action==='openWecom'){
      check(source==='wecom'&&loaded&&mode==='recent'&&!plan&&openWecom,invalid);
      reset();busy=true;
      try{
        const opened=await openWecom(signal);
        signal.throwIfAborted();
        check(opened,'没有找到可打开的企业微信。可直接点选下方表格，或自行打开企业微信后刷新。');
        checks=0;until=clock()+60000;after=clock()+1200;latest='';
      }finally{busy=false}
      return state();
    }
    // 在用户选表这一分钟内仅核对最近一项。
    // 只将新打开的智能表格提到列表首位，不触发查表头或读记录。
    if(simple&&o.action==='newest'){
      check(source==='wecom'&&!plan,invalid);
      if(!watching()||refreshing||clock()<after)return state();
      refreshing=true;checks++;after=clock()+6000;
      const version=revision;
      try{
        const page=await list('newest','');
        signal.throwIfAborted();
        const fresh=page.entries[0];
        if(!busy&&!plan&&!confirmed&&mode==='recent'&&version===revision&&fresh&&fresh.kind==='smartsheet'&&
           fresh.key!==entries.values().next().value?.key){
          const present=[...entries.values()].find(item=>item.key===fresh.key&&item.title===fresh.title);
          if(present)fresh.id=present.id;
          const old=[...entries.values()].filter(x=>x.key!==fresh.key);
          entries.clear();entries.set(fresh.id,fresh);latest=fresh.id;
          for(const item of old)entries.set(item.id,item);
          until=0;
        }
      }catch{signal.throwIfAborted();if(version===revision)until=0}
      finally{refreshing=false}
      return state();
    }
    reset();
    revision++;
    if(simple&&o.action==='back'){plan=null;progress=undefined;return state()}
    if(ledger&&o.action==='confirm'){
      check(plan&&clock()<plan.expiry&&o.id===plan.id,invalid);
      onRead(plan,ledger.approve(plan,o));
      confirmed=true;plan=null;entries.clear();next='';
      return state();
    }
    if(!ledger&&o.action==='confirm'&&only(o,['action','id','download','picturesOnly'])&&plan&&o.id===plan.id&&clock()<plan.expiry&&typeof o.download==='boolean'){
      const view=showArchive(plan);
      check(!o.download||view.tables.some(t=>!t.noMedia&&t.fields.some(f=>f.type==='file')),invalid);
      check(o.picturesOnly===undefined||o.picturesOnly===true&&!o.download&&designPictures(view),invalid);
      const approval={id:plan.id,allSheets:true,confirm:true,download:o.download,...(o.picturesOnly?{picturesOnly:true}:{}),maps:view.tables.map(t=>({columns:'all',keys:t.keys}))};
      onRead(plan,approval);
      confirmed=true;plan=null;entries.clear();next='';
      return state();
    }
    check(!plan,invalid);
    busy=true;
    try{
      if(o.action==='list'&&only(o,['action','mode'])&&tabs.some(t=>t.mode===o.mode)||simple&&o.action==='more'&&next){
        const cursor=o.action==='more'?next:'';
        const tab=cursor?mode:o.mode;
        const page=await list(tab,cursor);
        signal.throwIfAborted();
        until=0;
        if(!cursor){
          entries.clear();cursors.clear();mode=tab;skipped=0;latest='';
          if(tab==='recent'&&source==='wecom'){checks=0;until=clock()+60000;after=clock()+6000}
        }
        check(!page.next||!cursors.has(page.next),'列表页码重复，请刷新列表。');
        if(page.next)cursors.add(page.next);
        const keys=new Set([...entries.values()].map(x=>x.kind+'/'+x.key));
        for(const item of page.entries){
          if(keys.has(item.kind+'/'+item.key))continue;
          entries.set(item.id,item);keys.add(item.kind+'/'+item.key);
        }
        next=page.next;skipped+=page.omitted||0;loaded=true;
      }else if(o.action==='choose'&&only(o,['action','id'])&&entries.has(o.id)){
        const item=entries.get(o.id);
        until=0;
        check(source==='feishu'?['base','wiki'].includes(item.kind):item.kind===(source==='wecom'?'smartsheet':'aitable'),invalid);
        const key=item.kind==='wiki'?await driver.resolveWiki(item.key,signal):item.key;
        check(typeof key==='string'&&(source==='feishu'?/^[A-Za-z0-9]{3,160}$/:/^[A-Za-z0-9_][\w.-]{0,159}$/).test(key),invalid);
        const address=source==='feishu'?'https://www.feishu.cn/base/'+key:key;
        const input={allSheets:true,scope:'Local_'+batchSuffix(),tables:[
          {source,address,sheet:'',document:false}
        ]};
        const current=await planArchive(input,driver,new Set([source]),{clock,signal,department:team.id,onStep:p=>{progress=p;reset()}});
        signal.throwIfAborted();current.department=team.id;
        title=item.title;plan=current;
      }else check(false,invalid);
    }finally{busy=false;progress=undefined}
    return state();
  }
  return {id,source,team:team.name,signal,action,close(){control.abort();entries.clear();plan=null}};

}
