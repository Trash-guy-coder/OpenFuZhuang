import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {check,IntakeError} from './transport.mjs';
import {collectErpSelection} from './collect.mjs';
import {only} from './office-records.mjs';
import {verifyDestination} from './office-destination.mjs';
import {credentials,erpVendor,erpProviders,erpVault} from './erp-authorization.mjs';
import {fileScopes,scopeOf,periodScope} from './erp-scope.mjs';
import {saveErp,erpTarget} from './erp-export.mjs';
import {inspectErpFile,prepareErpFile,confirmGoodsColumns} from './erp-file.mjs';
import {createInbox,checkInbox,verifyInbox,recheckInbox,releaseInbox} from './erp-inbox.mjs';
import {jstClient} from './jst-oauth-client.mjs';
import {fileSource,fileSources,isPriority,maxErpFiles} from './report-sources.mjs';
import {reportGuide} from './report-file.mjs';
import {picturePage,includeErpPictures} from './erp-pictures.mjs';
import {downloadPictures} from './erp-photo-download.mjs';
import {blankWorkbook} from './report-workbook.mjs';

const stale='本次 ERP 选择已过期，请重新选择编号范围。';
const missing='请先绑定本企业的 ERP 读取授权。';
const busy='正在读取或导出，请稍候。';
// 独立于办公连接、MCP 和消息分发。每次确认只消费一个本机范围，平台返回值不直接送往网页。
export function createErp({prep,launch,onAuthorized,clock=Date.now,env=process.env,vault=erpVault(),fetcher=globalThis.fetch,interval=350,startJst=false,pictureRequest}){
  const sessions=new Map(),control=new AbortController(),providers=erpProviders();
  const oauth=jstClient({env,clock,fetcher});
  if(oauth.info.oauthHost){
    const js=providers.find(v=>v.id==='jst');js.oauth=true;
    if(startJst)js.start=true;
  }
  let current='',pending,output,reading,progress,locked=false;
  let local,inbox,expiry;
  function discardLocal(){
    clearTimeout(expiry);
    local?.close();
    const old=inbox;local=null;inbox=null;
    if(old)void releaseInbox(old);
  }
  function reset(){pending=null;output=null;discardLocal()}
  const reactivate=()=>Promise.resolve().then(()=>onAuthorized?.()).catch(()=>{});
  async function loadFile(ext,bytes,received,onMissingRows){
    const file=await inspectErpFile(current,ext,bytes,clock,control.signal,onMissingRows);
    if(control.signal.aborted){file.close();control.signal.throwIfAborted()}
    if(received)file.received=received;
    local=file;
    expiry=setTimeout(()=>{if(file===local)discardLocal()},10*60*1000);
    expiry.unref();
    return prepareErpFile(local,undefined,clock);
  }
  const binding=()=>sessions.get(current);
  const imports=fileSources().map(({id,name,group,icon,hint,portal,tables,offline})=>({
    id,name,group,icon,hint,offline,maxFiles:isPriority(id)?maxErpFiles:1,hasPortal:!offline||!!portal,guides:tables.map(t=>reportGuide(t,id))
  }));
  const connected=()=>!!binding()?.env||current==='jst'&&binding()?.mode==='oauth'&&oauth.active;
  const status=()=>({source:current,configured:connected(),verified:!!binding()?.verified,
    ...(current==='jst'?oauth.info:{}),
    mode:binding()?.mode||'',canRemember:!!vault&&!fileSource(current).offline,remember:!!binding()?.remember,broken:!!binding()?.broken});
  async function select(source,filesOnly=false){
    const provider=fileSource(source);
    reset();current=source;
    if(filesOnly||provider.offline)return status();
    const v=erpVendor(source);
    if(!connected()){
      let account;
      if(vault)try{
        const record=await vault.load(source,control.signal);
        if(record)account={env:record,mode:'windows'};
      }catch{account={broken:true}}
      if(!account&&v.env.every(k=>env[k]))try{
        account={env:credentials(source,v.env.map(k=>env[k])),mode:'environment'};
      }catch{account={broken:true}}
      control.signal.throwIfAborted();
      if(account)sessions.set(source,account);
    }
    return status();
  }
  async function exclusive(fn){
    check(!control.signal.aborted&&!locked,busy);locked=true;
    try{return await fn()}finally{locked=false}
  }
  function rememberScope(scopes){
    control.signal.throwIfAborted();check(connected(),missing);
    pending={scopes,until:clock()+10*60*1000};
    return {scopes:scopes.map(s=>s.view)};
  }
  async function read(o,destination){
    const batch=pending?.scopes.find(s=>s.view.id===o.preview),account=binding();
    check(batch&&pending.until>clock()&&batch.source===current&&o.confirm===true&&connected(),stale);
    pending=null;output=null;
    const abort=new AbortController(),signal=AbortSignal.any([control.signal,abort.signal]);
    reading=abort;
    progress={done:0,total:batch.ids?.length||0,stage:'reading',period:!!batch.period};
    try{
      await verifyDestination(destination);
      signal.throwIfAborted();
      let sequence=0;
      const safeFetch=async(url,options)=>{
        if(sequence++&&interval)await delay(interval,undefined,{signal});
        signal.throwIfAborted();
        return fetcher(url,{...options,signal:AbortSignal.any([options.signal,signal])});
      };
      const jstQuery=account.mode==='oauth'?query=>oauth.products(query,safeFetch):undefined;
      const result=await collectErpSelection(batch,{env:account.env,fetcher:safeFetch,clock,signal,jstQuery,
        progress:(done,total)=>{progress.done=done;if(total!=null)progress.total=total}}).catch(e=>{
        account.verified=false;
        if(jstQuery&&!oauth.active)sessions.delete('jst');
        if(signal.aborted)throw new IntakeError('已停止读取，未导出本批。');
        if(e instanceof IntakeError)throw e;
        throw new IntakeError('平台未返回可核对的规格，请核对授权与商品编号。');
      });
      signal.throwIfAborted();
      account.verified=true;progress.stage='saving';
      if(jstQuery&&!result.empty)result.run.mode='oauth';
      if(!result.empty)output=await saveErp(result,destination,signal);
      let warning='';
      if(account.remember){
        try{await vault.save(current,account.env,signal);account.mode='windows';account.remember=false}
        catch{warning='授权未能记住。下次请重新核对本机授权。'}
      }
      return {...status(),...(result.empty?{empty:true,range:result.range}:{summary:output.summary}),warning};
    }finally{reading=null;progress=null}
  }
  async function fetchPictures(file,sites,sample){
    check(sample===undefined||sample===true,'请重新选择本次下载范围。');
    const abort=new AbortController(),signal=AbortSignal.any([control.signal,abort.signal]);
    reading=abort;
    progress={done:0,total:0,stage:'reading',pictures:true};
    try{
      if(file.received)await recheckInbox(file.received,file.hash,control.signal);
      control.signal.throwIfAborted();
      const remaining=file.until-clock();
      check(remaining>0,'本次本机预览已失效，请重新选择文件。');
      const selected=file.result.run.input.sheets.map(s=>s.sheet);
      const downloadInfo=await downloadPictures(file.result,sites,{signal,sample,request:pictureRequest,timeoutMs:Math.min(remaining,120000),
        progress:(done,total)=>Object.assign(progress,{done,total})});
      control.signal.throwIfAborted();
      check(clock()<file.until&&file===local,'本次本机预览已失效，请重新选择文件。');
      // 按完全相同的子表重新核对，旧预览号不能继续发起下载或保存。
      return {...prepareErpFile(file,selected,clock),downloadInfo};
    }finally{reading=null;progress=null}
  }
  async function run(o,destination){
    const is=(type,...keys)=>o?.type===type&&only(o,['type',...keys]);
    if(is('progress'))return {progress:progress?{...progress}:null};
    if(is('stop')){
      check(reading&&progress.stage==='reading','读取已结束，正在核对保存结果。');
      reading.abort();return {stopping:true};
    }
    return exclusive(async()=>{
      if(oauth.waiting&&!is('oauthState','source')&&!is('oauthCancel','source')){
        check(is('leave')||is('reset','source')&&o.source===current||is('connect','source'),'请先完成或取消聚水潭授权。');
        await oauth.close();
      }
      if(is('connect','source'))return select(o.source);
      if(is('offline','source'))return select(o.source,true);
      if(is('leave')){reset();current='';return {left:true}}
      const profile=fileSource(current),v=profile.offline?profile:erpVendor(current);
      check(o.source===current,stale);
      if(is('reset','source')){reset();return status()}
      if(is('template','source'))return {workbook:blankWorkbook(current).toString('base64')};
      if(current==='jst'&&is('oauthPortal','source','page')){
        const urls={application:fileURLToPath(new URL('./聚水潭申请.html',import.meta.url)),
          register:'https://openweb.jushuitan.com/user/register',developer:'https://openweb.jushuitan.com/user/login',
          guide:'https://openweb.jushuitan.com/doc?docId=25',permission:'https://openweb.jushuitan.com/dev-doc?docId=14&docType=2'};
        check(typeof o.page==='string'&&Object.hasOwn(urls,o.page),'请选择聚水潭开放平台的官方入口。');
        await launch(urls[o.page]);return {shown:true};
      }
      if(current==='jst'&&is('oauthCheck','source')){
        if(!oauth.info.oauthHost)return {gateway:oauth.info.oauthInvalid?'invalid':'missing'};
        await oauth.health();
        control.signal.throwIfAborted();
        const callback=await oauth.checkCallback(control.signal).catch(()=> 'unsupported');
        return {gateway:'connected',callback};
      }
      if(current==='jst'&&is('oauthStart','source')){
        check(!oauth.active,'本次已授权，请先断开当前聚水潭连接。');
        reset();await oauth.begin(launch,control.signal);
        return {waiting:true};
      }
      if(current==='jst'&&is('oauthState','source')){
        check(oauth.waiting,'本次授权已结束。');
        let state;
        try{state=await oauth.status()}catch(e){await oauth.close();throw e}
        control.signal.throwIfAborted();
        if(state!=='ready')return {waiting:true,exchanging:state==='exchanging'};
        reset();sessions.set(current,{mode:'oauth'});
        void reactivate();
        return status();
      }
      if(current==='jst'&&is('oauthCancel','source')){
        check(oauth.waiting||oauth.active,'本次授权已结束。');
        reset();
        if(binding()?.mode==='oauth')sessions.delete('jst');
        const closed=await oauth.close();
        return {...status(),closed};
      }
      if(is('inbox','source')){
        reset();
        const next=await createInbox(current,destination,clock,control.signal);
        if(control.signal.aborted){await releaseInbox(next);throw new IntakeError(stale)}
        inbox=next;return {id:inbox.id,folder:inbox.folder};
      }
      if(is('portal','source','id')||is('folder','source','id')||is('receive','source','id')){
        check(inbox&&o.id===inbox.id&&inbox.source===current&&inbox.until>clock(),'接收已结束，请重新选择本机报表。');
        const b=inbox;
        if(o.type!=='receive'){
          check(o.type!=='portal'||!!v.portal,'请在自己的系统导出后选择已有文件。');
          const folder=await verifyInbox(b);control.signal.throwIfAborted();
          await launch(o.type==='portal'?v.portal:folder);return {shown:true};
        }
        const next=await checkInbox(b,clock,control.signal);
        if(!next.bytes)return next;
        try{
          control.signal.throwIfAborted();inbox=null;
          const review=await loadFile(next.ext,next.bytes,b);
          void reactivate();return {review};
        }finally{next.close?.()}
      }
      if(is('columns','source','fileId','sheet','style','sku','selected','confirm')||
          is('sheets','source','fileId','selected')||is('pictures','source','fileId','preview','offset')||
          is('fetchPictures','source','fileId','preview','sites','confirm','sample')||
          o.type==='saveFile'&&only(o,['type','source','fileId','preview','confirm','temporary','includePictures'])){
        check(local&&local.source===current&&local.id===o.fileId&&clock()<local.until,'本次本机预览已失效，请重新选择文件。');
        if(o.type==='columns')return confirmGoodsColumns(local,o,clock);
        if(o.type==='sheets'){
          check(Array.isArray(o.selected),stale);
          return prepareErpFile(local,o.selected,clock);
        }
        check(local.result&&o.preview===local.preview,stale);
        if(o.type==='pictures')return picturePage(local.result,o.offset);
        check(o.confirm===true,stale);
        const file=local;
        if(o.type==='fetchPictures')return fetchPictures(file,o.sites,o.sample);
        check(file.result.run.temporary?.length?o.temporary===true:o.temporary===undefined,
          '请核实缺少店铺或账号列的资料仅属于同一店铺或账号。');
        if(file.received)await recheckInbox(file.received,file.hash,control.signal);
        includeErpPictures(file.result,o.includePictures);
        output=await saveErp(file.result,destination,control.signal);
        discardLocal();return {summary:output.summary};
      }
      if(is('open','source','kind')){
        const path=await erpTarget(output,o.kind);
        control.signal.throwIfAborted();await launch(path);return {shown:true};
      }
      check(!profile.offline,'此入口仅处理本机导出的报表，无需登录或绑定。');
      if(is('official','source')){
        await launch(v.official);return {shown:true};
      }
      if(is('bind','source','values','remember')){
        check(binding()?.mode!=='oauth','请先断开本次聚水潭连接。');
        check(typeof o.remember==='boolean'&&(!o.remember||vault),'本机不能记住授权。');
        const next=credentials(current,o.values);
        sessions.set(current,{env:next,mode:'session',remember:o.remember});
        reset();return status();
      }
      if(is('forget','source','confirm')&&o.confirm===true){
        check(binding()?.mode!=='oauth','请先断开本次聚水潭连接。');
        if(vault)await vault.remove(current);
        sessions.set(current,{});reset();return status();
      }
      check(connected(),missing);
      discardLocal();
      if(is('export','source','preview','confirm'))return read(o,destination);
      pending=null;
      if(is('period','source','days'))return rememberScope([periodScope(current,o.days,clock)]);
      if(is('codes','source','text')&&typeof o.text==='string'&&o.text.length<=36000){
        const ids=o.text.trim().split(/[\s,，、;；]+/u);
        return rememberScope([scopeOf(current,ids,'本次输入 · '+v.input)]);
      }
      if(is('batches','source')){
        const {jobs}=await prep.run({type:'designList'},destination);
        return {batches:jobs.map(j=>({id:j.id,day:j.day,total:j.counts.total,origin:j.origin}))};
      }
      if(is('batch','source','id')){
        const values=await prep.erpCodes(o.id,current);
        return rememberScope([scopeOf(current,values,'设计开发 · 批次 '+o.id.slice(-6))]);
      }
      throw new IntakeError(stale);
    });
  }
  return {providers,imports,run,get busy(){return locked},
    localFile:(vendor,ext,bytes,onMissingRows)=>exclusive(async()=>{
      check(!oauth.waiting&&vendor===current&&!!current,stale);reset();
      return loadFile(ext,bytes,undefined,onMissingRows);
    }),
    upload:(ext,bytes)=>exclusive(async()=>{
      reset();check(!oauth.waiting&&connected(),missing);
      return rememberScope(await fileScopes(current,ext,bytes));
    }),
    close(){control.abort();void oauth.close();sessions.clear();reset();current=''}
  };
}
