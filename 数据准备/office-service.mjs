import {createReadStream} from 'node:fs';
import {studioShelf,shelfLimit} from './studio-store.mjs';
import {createServer} from 'node:http';
import {randomBytes} from 'node:crypto';
import {readFile,lstat} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {join} from 'node:path';
import {platforms,localDriver,childEnvironment,authLink} from './office-cli.mjs';
import {openConsent,consentArgs,openDesktop} from './office-connect.mjs';
import {loadReport,readPicture,readDocument,ordinaryLink} from './office-view.mjs';
import {createPicker,pickerSources} from './office-picker.mjs';
import {departments,department} from './office-department.mjs';
import {planArchive,receiveArchive,showArchive} from './office-archive.mjs';
import {reports,only,limits} from './office-records.mjs';
import {prepare,present,changeType,receive,previous,remember,home,verifiedTarget} from './office-batch.mjs';
import {check,IntakeError} from './transport.mjs';
import {chooseWindowsFolder,readDestination,changeDestination,verifyDestination} from './office-destination.mjs';
import {createPreparation} from './prep-service.mjs';
import {uploadLimit,fileHint,designHint,reportLimit,reportHint,largeReport} from './local-workbook.mjs';
import {spoolReport,memoryThreshold} from './erp-storage.mjs';
import {createErp} from './erp-service.mjs';
import {fileUploadPart,erpBatchPart} from './report-sources.mjs';
const uploadRoute=new RegExp('^/prep-file/(xlsx|xls|csv|tsv|inbox|return|'+erpBatchPart+'|(?:match|erp|'+fileUploadPart+')-(?:xlsx|xls|csv|tsv))$');

export const defaultTables=[{source:'feishu',report:'auto'}];
export function validatePreset(items){
  check(Array.isArray(items)&&items.length>=1&&items.length<=limits.tables&&items.every(x=>
    only(x,['source','report'])&&typeof x.source==='string'&&Object.hasOwn(platforms,x.source)&&
    (x.report===undefined||x.report==='auto'||reports.some(r=>r.id===x.report))),'请用受支持的平台和资料代号。');
  return items.map(({source,report='auto'})=>({source,report}));
}
const resting=new Set(['idle','error','ready']);
const stopping=new Set(['cancelled','done','expired']);
const code=()=>randomBytes(16).toString('hex');
const safeError=e=>e instanceof IntakeError?e.message:'未完成本批。请核对表格范围、授权及本机目录。请勿使用未完成的批次。';
export function openLocal(target){
  if(process.platform==='win32'){
    const env=childEnvironment();
    const shell=join(env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
    // 仅隐藏分发进程。目标由工作台创建或校验，作为数据交给系统，不拼入命令。
    const command="$ErrorActionPreference='Stop'; $s=[Diagnostics.ProcessStartInfo]::new(); "+
      "$s.FileName=$env:OFZ_LOCAL_TARGET; $s.UseShellExecute=$true; $s.WindowStyle='Normal'; "+
      "[void][Diagnostics.Process]::Start($s)";
    return promisify(execFile)(shell,['-NoProfile','-NonInteractive','-Command',command],
      {env:{...env,OFZ_LOCAL_TARGET:target},windowsHide:true,timeout:12000,maxBuffer:4096})
      .catch(()=>{throw new IntakeError('系统未能打开。请在保存位置查看本批资料，或复制文件夹路径。')});
  }
  const file=process.platform==='darwin'?'/usr/bin/open':'/usr/bin/xdg-open';
  const args=[target];
  return new Promise((resolve,reject)=>{
    const child=spawn(file,args,{env:childEnvironment(),shell:false,detached:true,windowsHide:true,stdio:'ignore'});
    child.once('error',reject);child.once('spawn',()=>{child.unref();resolve()});
  });
}
export async function createOffice({preset,driver,localEnv,root=home(),launch=openLocal,ttl=limits.ttl,clock=Date.now,autoLaunch=true,onVisible,onAuthorized,onClosed,sendConsent,openWecom,openFeishu,selectFolder,full=false,desktop=false,erpOptions}={}){
  if(preset)preset=validatePreset(preset);
  const useLocal=!driver;
  if(useLocal)sendConsent??=openConsent;
  if(useLocal)openFeishu??=signal=>openDesktop('feishu',childEnvironment(),signal);
  if(useLocal)openWecom??=signal=>openDesktop('wecom',childEnvironment(),signal);
  if(full&&useLocal&&process.platform==='win32')selectFolder??=chooseWindowsFolder;
  const canChoose=full&&typeof selectFolder==='function';
  let destination=canChoose?await readDestination(root):{root},choosingFolder,checkingFolder=false;
  const location=()=>({root:destination.root,...(canChoose?{saveLocation:{
    custom:destination.custom,unavailable:destination.unavailable,temporary:!!destination.temporary
  }}:{})});
  let picker,report,links;
  driver=driver??await localDriver(localEnv,{full,desktop});
  const prep=full&&desktop?await createPreparation({root,clock,launch,selectFolder,
    getMessenger:()=>driver.messenger,getDriver:()=>driver,openFeishu,onAuthorized,
    promptLogin:(source,url,signal)=>sendConsent?.(source,url,childEnvironment(),signal)
  }):null;
  const erp=prep?createErp({prep,clock,launch,onAuthorized,...(!useLocal?{env:{},vault:null}:{}),...erpOptions}):null;
  // 仅桌面版可打开同包内的固定页面。页面不接收文件路径、会话凭据或原表。
  // 源码目录优先使用含部门清单的构建产物，免安装包中它的固定名称是工作台.html。
  const built=prep&&await lstat(new URL('../工作台/build.mjs',import.meta.url)).then(f=>f.isFile(),()=>false)&&
    await lstat(new URL('../OpenFuZhuang.html',import.meta.url)).then(f=>f.isFile(),()=>false);
  const studioPage=fileURLToPath(new URL(built?'../OpenFuZhuang.html':'../工作台.html',import.meta.url));
  let studioActive=false;
  const hasStudio=async()=>!!prep&&await lstat(studioPage).then(f=>f.isFile(),()=>false);
  const session=code();
  let plan,output,connection,active,state='idle',hint='',authUrl='',progress,old=await previous(root);
  let selected='';
  let handoff='',qr;
  function clearLogin(){
    connection=null;authUrl='';handoff='';qr=undefined;
  }
  const connected=new Set();
  let timer,closed=false;
  const asset=filename=>readFile(new URL(filename,import.meta.url),'utf8');
  const assets=new Map();
  let html=await asset('office.html');
  const logos=['feishu.svg','dingtalk.png','wecom.png',...(erp?erp.imports.map(p=>p.icon).filter(Boolean):[])];
  for(const name of logos){
    const path='platform-icons/'+name;
    assets.set('/'+path,[name.endsWith('.svg')?'image/svg+xml':name.endsWith('.ico')?'image/x-icon':'image/png',await readFile(new URL(path,import.meta.url))]);
  }
  for(const filename of ['office.css','office-ui.js','office-view.js','office-view.css','office-picker.js','office-picker.css','prep-ui.js','prep.css','design-send-ui.js','design-pictures-ui.js','design-feishu-ui.js','design-match-ui.js','design-ui.js','design.css','erp-ui.js','erp.css']){
    assets.set('/'+filename,[filename.endsWith('.js')?'text/javascript':'text/css',await asset(filename)]);
  }
  html=html.replace('<!-- picker -->',await asset('office-picker.html'));
  assets.set('/',['text/html',html]);
  const status=()=>({session,state,...(progress&&['reading','headers'].includes(state)?{progress}:{}),
    ...(output?{summary:output.summary,batch:output.folder.split(/[/\\]/).at(-1)}:{})});
  const selectionOptions=()=>full&&pickerSources(driver).length?{departments,pickerSources:pickerSources(driver)}:{};
  function info(){
    return {...status(),hint,authUrl,connection,handoff,qr,...location(),selected,connected:[...connected],
      ...(prep?{preparation:prep.brief()}:{}),
      ...(state==='picking'&&picker?{picker:{id:picker.id,team:picker.team,source:picker.source}}:{}),
      ...(full&&connected.has('feishu')?{capabilities:driver.capabilities?.()}:{}),
      ...(state==='ready'&&plan?{preview:plan.archive?showArchive(plan):present(plan)}:{}),
      ...(output?{folder:output.folder,remembered:output.remembered,review:output.review,hasTags:!!output.proof.tags}:{})};
  }
  function close(reason='cancelled'){
    if(closed)return;
    closed=true;clearTimeout(timer);
    if(!stopping.has(state))state=reason;
    erp?.close();prep?.close();choosingFolder?.abort();active?.abort();picker?.close();picker=undefined;plan=null;clearLogin();
    report=undefined;links=undefined;page.close();onClosed?.();
  }
  function resetTimeout(){
    clearTimeout(timer);timer=setTimeout(()=>close('expired'),ttl);
    timer.unref();
  }
  function begin(mode,operation,provider=null){
    check(!closed&&!active&&resting.has(state),'请先完成当前步骤。');
    const control=new AbortController();
    active=control;state=mode;hint='';progress=null;clearLogin();connection=provider;
    resetTimeout();
    const setStep=p=>{
      if(!closed&&control===active){progress=p;resetTimeout()}
    };
    const target=destination;
    const options={signal:control.signal,clock,root:target.root,existingRoot:!!target.custom,settingsRoot:root,onStep:setStep,onClean:()=>{if(!closed){state='cleaning';progress=null}}};
    Promise.resolve().then(()=>{
      control.signal.throwIfAborted();
      return operation(options);
    }).then(result=>{
      if(closed||active!==control)return;
      if(mode==='headers'){plan=result;state='ready'}
      else if(mode==='login'){
        const leftPage=['opening','client','manual'].includes(handoff);
        state='idle';selected=connection;connected.add(selected);
        if(leftPage&&onAuthorized)Promise.resolve().then(()=>!closed&&onAuthorized()).catch(()=>{});
        hint=({feishu:full?'飞书已连接，工作台只执行读取。':'飞书只读权限已核验。',dingtalk:'钉钉已登录。',wecom:'企业微信已绑定。'})[selected]+'请核对企业和表格。';
      }
      else{output=result;state='done'}
    }).catch(e=>{
      if(!closed&&active===control){state='error';hint=(progress?'第 '+(progress.index+1)+(full?' 项 · ':' 张表 · '):'')+safeError(e);plan=null}
    }).finally(()=>{
      if(active===control){active=null;clearLogin();if(!closed)resetTimeout()}
    });
  }
  async function action(o){
    check(!closed&&typeof o?.action==='string','操作已失效。');
    const single=only(o,['action']);
    if(single&&o.action==='init')return {...info(),full,desktop:!!(full&&desktop),providers:driver.providers(),reports,limits,preset:preset||defaultTables,
      ...selectionOptions(),...(prep?{offlineStudio:await hasStudio(),erp:erp.providers,imports:erp.imports,workbook:{xlsx:uploadLimit('xlsx'),small:uploadLimit('csv'),hint:fileHint,
        designLimit:uploadLimit('xlsx',true),designHint,reportLimit,reportHint}}:{}),
      old:old?{scope:old.scope,tables:old.tables}:null};
    if(single&&o.action==='state')return info();
    if(single&&o.action==='studioActive'&&studioActive&&prep){
      resetTimeout();return {ok:true};
    }
    if(single&&o.action==='openStudio'&&prep){
      check(state==='idle'&&!active&&!choosingFolder&&!checkingFolder,'请先完成当前操作。');
      check(await hasStudio(),'未找到离线工作台，请重新完整解压 openfuzhuang.zip。');
      studioActive=true;resetTimeout();
      return {opened:true,embedded:true};
    }
    if(o.action==='visible'&&(single||only(o,['action','fullscreen'])&&typeof o.fullscreen==='boolean')){
      const notify=onVisible;onVisible=undefined;
      notify?.(o.fullscreen===true);
      return {ok:true};
    }
    if(single&&o.action==='close'){
      setImmediate(()=>close());return {closed:true};
    }
    if(erp&&o.action==='erp'&&only(o,['action','command'])){
      check(!active&&!checkingFolder&&!choosingFolder&&!prep.busy&&!prep.bound&&['idle','error'].includes(state),
        '请先完成当前办公取数或部门任务。');
      resetTimeout();
      const result=await erp.run(o.command,destination);
      check(!closed,'本批已结束。');resetTimeout();
      return result;
    }
    check(!erp?.busy,'请先完成当前 ERP 操作。');
    // 缩略图与前台核对可并行，仍须通过本机准入及当前设计批次校验。
    if(prep&&o.action==='prep'&&only(o,['action','command'])&&o.command?.type==='designPicture'){
      check(!active&&!choosingFolder&&['idle','done','error'].includes(state),'请先完成或退出当前选表。');
      return prep.picture(o.command);
    }
    check(!checkingFolder&&!prep?.busy,'正在处理任务或核对保存位置，请稍候。');
    if(prep&&o.action==='prep'&&only(o,['action','command'])){
      check(!active&&!choosingFolder&&['idle','done','error'].includes(state),'请先完成或退出当前选表。');
      resetTimeout();
      const r=await prep.run(o.command,destination);
      check(!closed,'本次操作已结束。');
      if(['start','designStart','chooseArchive','leave','switch','configure'].includes(o.command.type)){
        state='idle';plan=null;output=null;report=undefined;links=undefined;progress=null;hint='';clearLogin();
      }
      resetTimeout();
      return {...r,preparation:prep.brief()};
    }
    if(canChoose&&single&&(o.action==='selectFolder'||o.action==='resetFolder')){
      check(!active&&!choosingFolder&&(resting.has(state)||state==='picking'||prep&&state==='done'),'当前不能更改保存位置。');
      const control=new AbortController();
      choosingFolder=control;resetTimeout();
      return changeDestination(root,destination,selectFolder,control.signal,o.action==='resetFolder').then(next=>{
        check(!closed&&!control.signal.aborted,'本次选择已结束。');
        if(!next.cancelled)destination=next;
        return {...location(),cancelled:!!next.cancelled};
      }).finally(()=>{choosingFolder=undefined;if(!closed)resetTimeout()});
    }
    if(choosingFolder&&!(o.action==='picker'&&['state','newest'].includes(o.command?.action)))
      throw new IntakeError('请先完成或取消文件夹选择。');
    if(single&&o.action==='cancelLogin'&&state==='login'){
      const prior=active;active=null;prior.abort();state='idle';clearLogin();hint='';
      resetTimeout();return info();
    }
    if(single&&o.action==='cancelPicker'&&state==='picking'&&picker){
      picker.close();picker=undefined;state='idle';hint='';resetTimeout();return info();
    }
    // 在交出选表结果之前核对目录。移动盘已断开时保留已核对的子表和附件选择。
    const submitting=state==='ready'&&(o.action==='read'||o.action==='archiveRead')||
      state==='picking'&&o.action==='picker'&&picker?.id===o.id&&o.command?.action==='confirm';
    if(submitting&&(destination.custom||destination.unavailable)){
      checkingFolder=true;
      try{await verifyDestination(destination)}
      catch{
        destination={root,custom:false,unavailable:true};
        return {...location(),error:'保存位置不可用，请换一个文件夹或恢复默认。'};
      }finally{checkingFolder=false}
      check(!closed,'本次确认已结束。');
    }
    if(full&&state==='picking'&&picker&&o.action==='picker'&&only(o,['action','id','command'])){
      check(picker.source===selected&&o.id===picker.id&&connected.has(selected),'本次选表已失效，请回到部门重新选择。');
      return picker.action(o.command);
    }
    // 原字段与图片仅交给持有本次页面凭据的本人，不放入进度摘要或 MCP。
    if(full&&state==='done'&&output?.summary?.archive){
      if(single&&o.action==='report'){
        resetTimeout();
        return verifiedTarget(output,'folder').then(()=>loadReport(output)).then(data=>{
          check(!closed,'本次确认已结束。');
          report=data;
          if(desktop){
            links=[];
            for(const table of report.tables)for(const row of table.rows)
              for(const link of row.links||[])links[link[4]]=link[2];
          }
          return {report};
        });
      }
      if(desktop&&o.action==='web'&&only(o,['action','index'])){
        // 网页只提交本批链接序号，本机进程不会收取自定义网址，也不会获取网页内容。
        const url=Number.isSafeInteger(o.index)&&o.index>=0&&links?.[o.index];
        check(url&&ordinaryLink(url)===url,'本条链接无法直接打开，请回原表核对。');
        resetTimeout();
        return Promise.resolve(launch(url)).then(()=>({opened:true}));
      }
      if(o.action==='document'&&only(o,['action','number'])){
        const table=report?.tables.find(t=>t.num===o.number);
        check(table?.doc,'请选择本批保存的正文。');
        resetTimeout();
        return readDocument(output.folder,table).then(body=>{
          check(!closed,'本次确认已结束。');
          return {body};
        });
      }
      if(o.action==='picture'&&only(o,['action','key'])){
        const file=report?.files.find(item=>item.key===o.key);
        check(file?.image,'请选择本批已经保存的图片。');
        resetTimeout();
        return readPicture(output.folder,file).then(src=>{
          check(!closed,'本次确认已结束。');
          return {src};
        });
      }
    }
    if(single&&['folder','workbook','tags'].includes(o.action)&&state==='done'&&output){
      resetTimeout();
      return verifiedTarget(output,o.action).then(path=>{
        check(!closed,'本次确认已结束。');
        return launch(path);
      }).then(()=>({opened:true}));
    }
    check(!active&&resting.has(state),'当前有任务或这批已经结束。');
    if(full&&o.action==='pickDepartment'&&only(o,prep?['action','department','assignment']:['action','department'])){
      const d=department(o.department),source=selected;
      check(connected.has(source)&&pickerSources(driver).includes(source)&&state!=='ready','请先选择平台并连接后再选表。');
      const c=source==='feishu'?driver.capabilities?.():null;
      check(source!=='feishu'||c?.table&&c?.directory&&c?.browse,
        '请先连接飞书个人账号，并补充多维表格和云文档搜索权限。');
      if(prep){
        check(!prep.localOnly&&(!prep.bound||prep.bound.team===d.id),'请返回当前任务或先退出任务。');
        if(o.assignment)await prep.acceptQuick(o);
        else if(!prep.bound)prep.forget();
        check(!closed,'本次操作已结束。');
      }
      picker?.close();
      const panel=createPicker({driver,source,teamId:d.id,clock,reset:resetTimeout,openWecom,
        allowDocument:!prep?.bound,
        onWorkbook:prep&&source==='dingtalk'&&driver.dingWorkbook?async(item,signal,sheet)=>{
          let file;
          try{file=await driver.dingWorkbook(item,signal,sheet?.key)}
          catch(e){
            if(signal.aborted||e instanceof IntakeError)throw e;
            throw new IntakeError(sheet?'读取所选工作表时出错，请核对工具版本和工作表大小。':'钉钉表格导出未完成，请检查连接及本机临时目录。');
          }
          signal.throwIfAborted();
          const {ext,bytes}=file;
          check(!closed&&state==='picking'&&picker===panel&&selected===source,'本次选表已结束。');
          resetTimeout();
          const standalone=!prep.bound&&d.id==='team8',task=!!prep.bound||standalone;
          let view,auth,missing;
          const onMissingRows=counts=>{missing=counts};
          try{
            if(standalone)await prep.run({type:'designStart'},destination);
            if(task)view=await prep.file(ext,bytes,onMissingRows);
            else{
              auth=await erp.run({type:'offline',source:'local'},destination);
              view=await erp.localFile('local',ext,bytes,onMissingRows);
            }
            signal.throwIfAborted();
          }catch(e){
            if(standalone)prep.forget();
            signal.throwIfAborted();
            if(missing&&e instanceof IntakeError){
              check(!closed&&picker===panel&&state==='picking'&&selected===source,'本次选表已结束。');
              resetTimeout();
              return {missing:{...missing,design:d.id==='team8'}};
            }
            if(e instanceof IntakeError)throw e;
            throw new IntakeError('已收到钉钉表格，但本机预览失败。请核对表头和数据行。');
          }
          panel.close();picker=undefined;state='idle';resetTimeout();
          return {task,view,auth,title:sheet?item.title+' / '+sheet.title+'（仅单表显示值）':item.title};
        }:undefined,
        onRead:(current,approval)=>{
          const doc=source==='dingtalk'&&!prep?.bound&&!current.file&&current.tables.length===1&&
            current.tables[0].source===source&&current.tables[0].document===true;
          check(!closed&&state==='picking'&&picker===panel&&!panel.signal.aborted&&selected===source&&
            (doc||current.file?.source===source&&current.department===d.id),'本次选表已结束。');
          state='idle';begin('reading',async opts=>{
            const result=await receiveArchive(current,approval,driver,opts);
            if(prep&&!doc&&!closed&&(prep.bound||result.design))await prep.online(result,d.id,source);
            return result;
          });
          panel.close();picker=undefined;
        }
      });
      picker=panel;state='picking';plan=null;hint='';resetTimeout();
      return info();
    }
    if(picker){picker.close();picker=undefined}
    if(single&&o.action==='detect'&&state!=='ready'){
      resetTimeout();
      return (useLocal?localDriver(localEnv,{full,desktop}):Promise.resolve(driver)).then(d=>{
        check(!active&&resting.has(state)&&state!=='ready'&&!closed,'连接状态已变化，请重新检测。');
        if(d!==driver){selected='';connected.clear()}
        driver=d;
        return {...info(),providers:driver.providers(),...selectionOptions()};
      });
    }else if(['connect','login','connectFeishuUser','renewFeishuUser'].includes(o.action)&&only(o,['action','source'])&&typeof o.source==='string'&&Object.hasOwn(platforms,o.source)){
      const source=o.source;
      const renew=o.action==='renewFeishuUser',personal=renew||o.action==='connectFeishuUser';
      if(renew)check(full&&connected.has('feishu')&&state!=='ready','请先在桌面入口连接飞书。');
      if(personal)check(source==='feishu'&&driver.providers().feishu?.mode==='personal'&&typeof driver.connect==='function',
        '当前连接不适用飞书个人授权。');
      plan=null;connected.delete(source);
      if(selected===source)selected='';
      begin('login',({signal})=>{
        const current=()=>!closed&&!signal.aborted&&state==='login'&&active?.signal===signal;
        const onQr=rows=>{
          if(!current()||source!=='wecom'||!Array.isArray(rows)||rows.length<29||rows.length>185||
            !rows.every(row=>typeof row==='string'&&row.length===rows.length&&/^[01]+$/.test(row)))return;
          qr=rows;authUrl='';handoff='qr';
        };
        const onLink=url=>{
          if(!current()||qr||authUrl||typeof url!=='string'||authLink(source,url)!==url)return;
          if(source!=='wecom'&&sendConsent&&!consentArgs(source,url))return;
          authUrl=url;
          if(source==='wecom'||!sendConsent){handoff='manual';return}
          handoff='opening';
          // 只向已核验的本机客户端分发一次。打开进程不能代替平台回执。
          return Promise.resolve().then(()=>current()&&sendConsent(source,url,childEnvironment(),signal))
            .catch(()=>false).then(ok=>{if(current())handoff=ok?'client':'manual'});
        };
        if(o.action!=='login'&&driver.connect)return driver.connect(source,signal,onLink,onQr,personal,renew).then(confirmed=>{
          check(confirmed===true,'平台尚未确认授权。请重试。');
        });
        return driver.login(source,signal,onLink);
      },source);
    }else if(full&&o.action==='archiveHeaders'&&only(o,['action','input'])){
      plan=null;begin('headers',opts=>planArchive(o.input,driver,connected,opts));
    }else if(full&&o.action==='archiveRead'&&only(o,['action','approval'])&&state==='ready'&&plan?.archive){
      const current=plan;plan=null;
      begin('reading',opts=>receiveArchive(current,o.approval,driver,opts));
    }else if(o.action==='headers'&&only(o,['action','input','reuse'])&&(o.reuse===undefined||typeof o.reuse==='boolean')){
      if(full)check(Array.isArray(o.input?.tables)&&o.input.tables.every(t=>connected.has(t?.source)),'请先连接对应平台。');
      plan=null;begin('headers',opts=>prepare(o.input,driver,{...opts,history:o.reuse?old:null}));
    }else if(o.action==='type'&&only(o,['action','change'])&&state==='ready'&&plan&&!plan.archive){
      plan=changeType(plan,o.change,clock);
    }else if(o.action==='read'&&only(o,['action','approval'])&&state==='ready'&&plan&&!plan.archive){
      const current=plan;plan=null;
      begin('reading',opts=>receive(current,o.approval,driver,opts));
    }else if(single&&o.action==='edit'){
      plan=null;state='idle';hint='';resetTimeout();
    }else if(single&&o.action==='forget'){
      old=null;plan=null;state='idle';resetTimeout();
      return remember(root,null).then(()=>info());
    }else throw new IntakeError('操作不在本次授权范围或已过期。');
    return info();
  }
  const page=await serveLocalPage(assets,action,prep?async(ext,bytes)=>{
    check(!erp.busy,'正在读取 ERP 商品资料，请稍候。');
    if(ext.startsWith('erp-')||ext.startsWith('goods-')){
      check(!closed&&!active&&!checkingFolder&&!choosingFolder&&!prep.busy&&!prep.bound&&['idle','error'].includes(state),
        '请先完成当前取数。');
      resetTimeout();
      return ext.startsWith('goods-')?erp.localFile(...ext.split('-').slice(1),bytes):erp.upload(ext.slice(4),bytes);
    }
    if(['inbox','return'].includes(ext)||ext.startsWith('match-')){
      check(!closed&&!active&&!choosingFolder&&!checkingFolder&&['idle','done','error'].includes(state),'请先结束选表。');
      resetTimeout();return prep.designFile(ext,bytes);
    }
    check(!closed&&!active&&!choosingFolder&&!checkingFolder&&state==='idle'&&prep.bound,'请在当前部门任务中选择本机文件。');
    resetTimeout();return prep.file(ext,bytes);
  }:null,()=>!!prep?.designSource,prep?{
    page:studioPage,ready:()=>studioActive&&!closed,
    shelf:bytes=>{
      check(studioActive&&!closed,'请从桌面首页进入款式库。');
      resetTimeout();return studioShelf(root,bytes);
    }
  }:null);
  const {address}=page;
  resetTimeout();
  if(autoLaunch){
    try{await launch(address)}
    catch{close();throw new IntakeError('无法启动浏览器。请在这台电脑的终端运行 node 办公取数.mjs --open。')}
  }
  return {status,close,address};
}

// 两种页面共用本机访问限制，各自只注册本页允许的操作，凭据每次启动重新生成。
export async function serveLocalPage(assets,action,taskFile=null,designSource=()=>false,studio=null){
  const ticket=code()+code();
  let origin,closed=false;
  let uploading=false;
  const server=createServer({maxHeaderSize:4096,headersTimeout:10000,requestTimeout:taskFile?600000:15000},async(req,res)=>{
    function reply(code,type,body){
      res.writeHead(code,{'Content-Type':type.startsWith('image/')||type==='application/octet-stream'?type:type+'; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
        'Cross-Origin-Resource-Policy':'same-origin','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY',
        'Content-Security-Policy':(studio?"frame-src 'self'; ":"")+"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'"});
      res.end(body);
    }
    const reject=(code=403)=>reply(code,'application/json','{"error":"本次确认已失效，请重新打开。"}');
    if(closed||req.socket.remoteAddress!=='127.0.0.1'||'http://'+req.headers.host!==origin)return reject();
    if(req.method==='GET'&&assets.has(req.url))return reply(200,...assets.get(req.url));
    if(studio&&req.method==='GET'&&req.url==='/studio'){
      if(!studio.ready()||req.headers['sec-fetch-site']!=='same-origin'||req.headers['sec-fetch-dest']!=='iframe')return reject();
      const stream=createReadStream(studio.page);
      stream.on('error',()=>res.destroy());
      res.on('close',()=>stream.destroy());
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
        'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Cross-Origin-Resource-Policy':'same-origin',
        'X-Frame-Options':'SAMEORIGIN','Content-Security-Policy':"frame-ancestors 'self'; frame-src 'none'; connect-src 'none'"});
      return stream.pipe(res);
    }
    const shelf=studio&&req.url==='/studio-shelf'&&studio.ready();
    const upload=taskFile&&uploadRoute.exec(req.url);
    if(req.method!=='POST'||req.url!=='/local'&&!upload&&!shelf||req.headers.origin!==origin||req.headers['x-office-session']!==ticket||
       req.headers['content-type']!==(upload||shelf?'application/octet-stream':'application/json')||(req.headers['sec-fetch-site']&&req.headers['sec-fetch-site']!=='same-origin'))return reject();
    const design=upload&&(upload[1]==='match-xlsx'||upload[1]==='xlsx'&&designSource());
    const limit=shelf?shelfLimit:upload?uploadLimit(upload[1],design):65536;
    const report=upload&&largeReport(upload[1],design);
    const tooBig=()=>reply(413,'application/json',JSON.stringify({error:design?designHint:report?reportHint:'内容超过 '+(limit>=1048576?limit/1048576+' MiB':'64 KiB')+'，请分批处理。'}));
    if(Number(req.headers['content-length'])>limit)return tooBig();
    if((upload||shelf)&&uploading)return reply(409,'application/json','{"error":"正在读取另一份文件，请稍后再试。"}');
    if(upload||shelf)uploading=true;
    const raw=[];let size=0;
    try{
      if(report&&!(Number(req.headers['content-length'])<=memoryThreshold)){
        const tmp=await spoolReport(req,limit);
        try{
          if(closed)return reject();
          const result=await taskFile(upload[1],tmp.bytes);
          return reply(200,'application/json',JSON.stringify(result));
        }finally{tmp.close()}
      }
      for await(const chunk of req){
        size+=chunk.length;
        if(size>limit)return tooBig();
        raw.push(chunk);
      }
      const bytes=Buffer.concat(raw,size);raw.length=0;
      if(shelf){
        const value=await studio.shelf(bytes);
        return value instanceof Uint8Array?reply(200,'application/octet-stream',value):reply(200,'application/json',JSON.stringify({value}));
      }
      const result=upload?await taskFile(upload[1],bytes):await action(JSON.parse(bytes.toString('utf8')));
      reply(200,'application/json',JSON.stringify(result));
    }catch(e){
      reply(400,'application/json',JSON.stringify({error:safeError(e)}));
    }finally{if(upload||shelf)uploading=false}
  });
  server.keepAliveTimeout=1000;
  await new Promise((ok,fail)=>{
    server.once('error',fail);
    server.listen(0,'127.0.0.1',()=>{server.off('error',fail);ok()});
  });
  origin='http://127.0.0.1:'+server.address().port;
  // 片段只交给本机浏览器，HTTP 请求、MCP 消息和日志均不含准入链接。
  const address=origin+'/#'+ticket;
  function close(){
    if(closed)return;
    closed=true;
    server.close();server.closeIdleConnections();
    // 浏览器可能已建立预连接但尚未发送第一个请求。结束回执送出后清掉这些连接。
    const drain=setTimeout(()=>server.closeAllConnections(),200);
    drain.unref();
  }
  return {address,close};
}
