import {createServer} from 'node:http';
import {randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {join} from 'node:path';
import {platforms,localDriver} from './office-cli.mjs';
import {reports,only,limits} from './office-records.mjs';
import {prepare,present,changeType,receive,previous,remember,home,exercise,verifiedTarget} from './office-batch.mjs';
import {check,IntakeError} from './transport.mjs';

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
  const win=process.platform==='win32';
  const file=win?join(process.env.SystemRoot||'C:\\Windows','System32',target.startsWith('http:')?'rundll32.exe':'..\\explorer.exe'):
    process.platform==='darwin'?'/usr/bin/open':'/usr/bin/xdg-open';
  const args=win&&target.startsWith('http:')?['url.dll,FileProtocolHandler',target]:[target];
  return new Promise((resolve,reject)=>{
    const child=spawn(file,args,{shell:false,detached:true,windowsHide:true,stdio:'ignore'});
    child.once('error',reject);child.once('spawn',()=>{child.unref();resolve()});
  });
}
export async function createOffice({preset,driver,root=home(),launch=openLocal,ttl=limits.ttl,clock=Date.now,autoLaunch=true}={}){
  if(preset)preset=validatePreset(preset);
  const useLocal=!driver;
  driver=driver??await localDriver();
  const session=code();
  let plan,simulation,output,connection,active,state='idle',hint='',authUrl='',progress,old=await previous(root);
  let timer,closed=false;
  const files=await Promise.all(['office.html','office.css','office-ui.js'].map(n=>readFile(new URL(n,import.meta.url))));
  const assets=new Map([['/',['text/html',files[0]]],['/office.css',['text/css',files[1]]],['/office-ui.js',['text/javascript',files[2]]]]);
  const status=()=>({session,state,...(progress&&['reading','headers'].includes(state)?{progress}:{}),
    ...(output?{summary:output.summary,batch:output.folder.split(/[/\\]/).at(-1)}:{})});
  function info(){
    return {...status(),hint,authUrl,connection,root,simulation:!!simulation,...(state==='ready'&&plan?{preview:present(plan)}:{}),
      ...(output?{folder:output.folder,remembered:output.remembered,review:output.review,hasTags:!!output.proof.tags}:{})};
  }
  function close(reason='cancelled'){
    if(closed)return;
    closed=true;clearTimeout(timer);
    if(!stopping.has(state))state=reason;
    active?.abort();plan=null;authUrl='';connection=null;
    page.close();
  }
  function resetTimeout(){
    clearTimeout(timer);timer=setTimeout(()=>close('expired'),ttl);
    timer.unref();
  }
  function begin(mode,operation){
    check(!closed&&!active&&resting.has(state),'请先完成当前步骤。');
    const control=new AbortController();
    active=control;state=mode;hint='';progress=null;authUrl='';connection=null;
    resetTimeout();
    const setStep=p=>{
      if(!closed&&control===active){progress=p;resetTimeout()}
    };
    const options={signal:control.signal,clock,root,onStep:setStep,onClean:()=>{if(!closed){state='cleaning';progress=null}}};
    Promise.resolve().then(()=>operation(options)).then(result=>{
      if(closed||active!==control)return;
      if(mode==='headers'){plan=result;state='ready'}
      else if(mode==='login'){state='idle';hint='平台登录步骤已结束。请确认当前企业和账号，再识别列名。'}
      else{output=result;state='done'}
    }).catch(e=>{
      if(!closed){state='error';hint=(progress?'第 '+(progress.index+1)+' 张表 · ':'')+safeError(e);plan=null}
    }).finally(()=>{
      if(active===control){active=null;authUrl='';connection=null;if(!closed)resetTimeout()}
    });
  }
  function action(o){
    check(!closed&&typeof o?.action==='string','操作已失效。');
    const single=only(o,['action']);
    if(single&&o.action==='init')return {...info(),providers:driver.providers(),reports,limits,preset:preset||defaultTables,
      old:old?{scope:old.scope,tables:old.tables}:null};
    if(single&&o.action==='state')return info();
    if(single&&o.action==='close'){
      setImmediate(()=>close());return {closed:true};
    }
    if(single&&['folder','workbook','tags'].includes(o.action)&&state==='done'&&output){
      resetTimeout();
      return verifiedTarget(output,o.action).then(path=>{
        check(!closed,'本次确认已结束。');
        return launch(path);
      }).then(()=>({opened:true}));
    }
    check(!active&&resting.has(state),'当前有任务或这批已经结束。');
    if(single&&o.action==='detect'&&state!=='ready'){
      resetTimeout();
      return (useLocal?localDriver():Promise.resolve(driver)).then(d=>{
        driver=d;
        return {...info(),providers:driver.providers()};
      });
    }else if(o.action==='login'&&only(o,['action','source'])&&typeof o.source==='string'&&Object.hasOwn(platforms,o.source)){
      plan=null;simulation=null;
      begin('login',({signal})=>driver.login(o.source,signal,url=>{if(!signal.aborted)authUrl=url}));
      connection=o.source;
    }else if(o.action==='headers'&&only(o,['action','input','reuse'])&&(o.reuse===undefined||typeof o.reuse==='boolean')){
      plan=null;simulation=null;begin('headers',opts=>prepare(o.input,driver,{...opts,history:o.reuse?old:null}));
    }else if(o.action==='type'&&only(o,['action','change'])&&state==='ready'&&plan){
      plan=changeType(plan,o.change,clock);
    }else if(o.action==='read'&&only(o,['action','approval'])&&state==='ready'&&plan){
      const current=plan;plan=null;
      begin('reading',opts=>simulation?receive(current,o.approval,simulation.driver,{...opts,demo:true,day:'2026-09-30'}):receive(current,o.approval,driver,opts));
    }else if(single&&o.action==='demo'){
      plan=null;simulation=exercise();
      simulation.input.tables.forEach(t=>{t.report='auto'});
      begin('headers',opts=>prepare(simulation.input,simulation.driver,opts));
    }else if(single&&o.action==='edit'){
      plan=null;simulation=null;state='idle';hint='';resetTimeout();
    }else if(single&&o.action==='forget'){
      old=null;plan=null;simulation=null;state='idle';resetTimeout();
      return remember(root,null).then(()=>info());
    }else throw new IntakeError('操作不在本次授权范围或已过期。');
    return info();
  }
  const page=await serveLocalPage(assets,action);
  const {address}=page;
  resetTimeout();
  if(autoLaunch){
    try{await launch(address)}
    catch{close();throw new IntakeError('无法启动浏览器。请在这台电脑的终端运行 node 办公取数.mjs --open。')}
  }
  return {status,close,address};
}

// 两种页面共用本机访问限制，各自只注册本页允许的操作，凭据每次启动重新生成。
export async function serveLocalPage(assets,action){
  const ticket=code()+code();
  let origin,closed=false;
  const server=createServer({maxHeaderSize:4096,headersTimeout:10000,requestTimeout:15000},async(req,res)=>{
    function reply(code,type,body){
      res.writeHead(code,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
        'Cross-Origin-Resource-Policy':'same-origin','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY',
        'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'"});
      res.end(body);
    }
    const reject=(code=403)=>reply(code,'application/json','{"error":"本次确认已失效，请重新打开。"}');
    if(closed||req.socket.remoteAddress!=='127.0.0.1'||'http://'+req.headers.host!==origin)return reject();
    if(req.method==='GET'&&assets.has(req.url))return reply(200,...assets.get(req.url));
    if(req.method!=='POST'||req.url!=='/local'||req.headers.origin!==origin||req.headers['x-office-session']!==ticket||
       req.headers['content-type']!=='application/json'||(req.headers['sec-fetch-site']&&req.headers['sec-fetch-site']!=='same-origin'))return reject();
    const raw=[];let size=0;
    try{
      for await(const chunk of req){
        size+=chunk.length;
        if(size>65536)return reject(413);
        raw.push(chunk);
      }
      const result=await action(JSON.parse(Buffer.concat(raw).toString('utf8')));
      reply(200,'application/json',JSON.stringify(result));
    }catch(e){
      reply(400,'application/json',JSON.stringify({error:safeError(e)}));
    }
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
