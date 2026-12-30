import {randomBytes} from 'node:crypto';
import {workbookKinds} from './ding-documents.mjs';
import {batchSuffix} from './prep-model.mjs';
import {check,IntakeError} from './transport.mjs';
import {only,limits} from './office-records.mjs';
import {planArchive,showArchive} from './office-archive.mjs';
import {pictureColumn} from './design-fields.mjs';
import {department} from './office-department.mjs';
import {pickerTabs,dingQuery} from './office-choose.mjs';

const invalid='选表范围已变更，请回到部门入口重新选择。';
export function pickerSources(driver){
  return [...(driver.listBases?['feishu']:[]),...(driver.listOfficeFiles?['dingtalk','wecom']:[])];
}
// 在工作台当前会话内选表。只接受本次列表中的随机选项，不接收文件链接、原表编号或 CLI 参数。
export function createPicker({driver,source='feishu',teamId,clock=Date.now,reset,onRead,openWecom,ledger,onWorkbook,allowDocument=true}){
  const id=randomBytes(16).toString('hex');
  const team=department(teamId);
  check(pickerSources(driver).includes(source),invalid);
  const tabs=pickerTabs(source,team.name);
  const control=new AbortController(),signal=control.signal;
  const list=(tab,cursor,query,location)=>source==='feishu'?driver.listBases(tab,cursor,signal):driver.listOfficeFiles(source,team.name,tab,cursor,signal,query,location);
  let workspace='',path=[],pendingFile;
  const blocked=kind=>kind==='document'?!allowDocument||!!ledger:workbookKinds.includes(kind)&&(!onWorkbook||!!ledger);
  let mode=tabs[0].mode,word='',next='',busy=false,loaded=false,confirmed=false,plan,title='',progress,skipped=0;
  let latest='',checks=0,until=0,after=0,refreshing=false,revision=0;
  const entries=new Map(),cursors=new Set();
  const designPictures=view=>team.id==='team8'&&view.tables.some(t=>!t.noMedia&&t.fields.some(f=>f.type==='file'&&pictureColumn(f.name)));
  const watching=()=>source==='wecom'&&loaded&&mode==='recent'&&checks<8&&until>clock()&&!plan&&!confirmed;
  const canSelectSheet=()=>pendingFile.item.kind==='sheet'&&typeof driver.dingSheets==='function';
  const fileState=()=>({source,department:team.name,state:'file',format:pendingFile.item.kind,title:pendingFile.item.title,id:pendingFile.id,
    ...(pendingFile.missing?{missing:pendingFile.missing}:{}),
    ...(canSelectSheet()?{single:true,sheets:pendingFile.sheets?.map(({id,title})=>({id,title}))}:{})});
  const state=()=>{
    const base={source,department:team.name};
    if(confirmed)return {...base,state:'reading'};
    if(busy)return {...base,state:'loading',progress};
    if(pendingFile)return fileState();
    if(plan){
      if(ledger)return {...base,state:'confirm',title,id:plan.id,ignored:plan.file.ignored,...ledger.scope(plan)};
      const view=showArchive(plan);
      return {...base,state:'confirm',title,id:view.id,ignored:view.file.ignored,
        ...(team.id==='team8'?{design:true,designPictures:designPictures(view)}:{}),
        download:view.tables.some(t=>!t.noMedia&&t.fields.some(f=>f.type==='file')),
        tables:view.tables.map(t=>({title:t.title,excluded:t.excluded,fields:t.fields.map(f=>f.name)}))};
    }
    return {...base,state:'list',tabs,mode,loaded,more:!!next,skipped,watching:watching(),
      ...(path.length?{folder:path.at(-1).title}:{}),
      files:[...entries.values()].map(({id,title,date,kind})=>({id,title,date,wiki:kind==='wiki',fresh:id===latest,...(source==='dingtalk'?{format:kind,disabled:blocked(kind)}:{})}))};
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
    if(simple&&o.action==='back'){plan=null;pendingFile=null;progress=undefined;return state()}
    if(pendingFile){
      const {item,id,expiry,sheets}=pendingFile;
      check(o.id===id&&clock()<expiry,invalid);
      if(o.action==='sheetList'&&only(o,['action','id'])&&canSelectSheet()&&!sheets){
        busy=true;
        try{
          const rows=await driver.dingSheets(item,signal);
          signal.throwIfAborted();
          check(clock()<expiry&&rows.length,invalid);
          pendingFile={item,id:randomBytes(16).toString('hex'),expiry,sheets:rows};
          return fileState();
        }catch(e){
          if(signal.aborted||e instanceof IntakeError)throw e;
          throw new IntakeError('未能取得这份钉钉表格的工作表目录，请返回重新选表。');
        }finally{busy=false}
      }
      if(o.action==='whole'&&only(o,['action','id'])&&sheets){
        pendingFile={item,id:randomBytes(16).toString('hex'),expiry};
        return fileState();
      }
      const sheet=sheets?.find(s=>s.id===o.sheet);
      check(o.action==='confirm'&&o.download===false&&
        (sheets?sheet&&only(o,['action','id','download','sheet']):only(o,['action','id','download'])),invalid);
      busy=true;
      try{
        if(item.kind!=='document'){
          const result=await onWorkbook(item,signal,sheet);
          if(result.missing){
            signal.throwIfAborted();
            // 读取成功但没有可整理的明细，留在原文件。旧确认不能重复使用。
            pendingFile={item,sheets,expiry:clock()+limits.ttl,id:randomBytes(16).toString('hex'),
              missing:{...result.missing,...(sheet?{selected:sheet.id}:{})}};
            return fileState();
          }
          confirmed=true;pendingFile=null;entries.clear();next='';
          return {...result,state:'workbook',source};
        }
        const input={scope:'Local_'+batchSuffix(),tables:[{source,address:item.key,sheet:'',document:true}]};
        const current=await planArchive(input,driver,new Set([source]),{clock,signal});
        signal.throwIfAborted();
        onRead(current,{id:current.id,confirm:true,download:false,maps:[{columns:[],keys:[-1,-1,-1]}]});
        confirmed=true;pendingFile=null;entries.clear();next='';
        return state();
      }finally{busy=false}
    }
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
      const search=source==='dingtalk'&&o.action==='search'&&only(o,['action','query']);
      const chosen=o.action==='choose'&&only(o,['action','id'])&&entries.get(o.id);
      const folder=mode==='documents'&&chosen?.kind==='folder';
      const up=simple&&o.action==='up'&&mode==='documents'&&path.length>0;
      if(folder||up||search||o.action==='list'&&only(o,['action','mode'])&&tabs.some(t=>t.mode===o.mode)||simple&&o.action==='more'&&next){
        const cursor=o.action==='more'?next:'';
        const tab=cursor?mode:folder||up?'documents':search?'search':o.mode;
        const query=cursor?word:search?dingQuery(o.query):'';
        const target=cursor?path:folder?[...path,chosen]:up?path.slice(0,-1):[];
        check(target.length<=64,'目录层级过深，请返回上一级。');
        const location=tab==='documents'?{workspace:folder||up||cursor?workspace:'',folder:target.at(-1)?.key||''}:undefined;
        const page=await list(tab,cursor,query,location);
        signal.throwIfAborted();
        until=0;
        if(!cursor){
          path=target;workspace=page.workspace||'';
          entries.clear();cursors.clear();mode=tab;word=query;skipped=0;latest='';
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
      }else if(chosen){
        const item=chosen;
        if(source==='dingtalk'&&mode==='documents'&&(workbookKinds.includes(item.kind)||item.kind==='document')){
          check(!blocked(item.kind),invalid);
          pendingFile={item,id:randomBytes(16).toString('hex'),expiry:clock()+limits.ttl};
          return fileState();
        }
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
  return {id,source,team:team.name,signal,action,close(){control.abort();entries.clear();plan=null;pendingFile=null;path=[];workspace=''}};

}
