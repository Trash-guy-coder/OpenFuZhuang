// 由部署人员指定地址。一次检查只允许一次短期应答，公开请求里不带任何授权参数。
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {check,IntakeError} from './transport.mjs';

const callbackPath='/oauth/jst/callback';
const invalid='请在服务端提供完整 HTTPS 回调地址，固定路径为 /oauth/jst/callback，不带查询参数或片段。';
const unreachable='回调检查未通过。请检查域名、证书、反向代理转发路径和端口，以及代理是否保留查询参数。';
const busy='指定的本机端口不可用。若授权服务已在运行，请在已连接的工作台检查回调。';
export function callbackAddress(raw){
  let url;
  try{url=new URL(raw)}catch{throw new IntakeError(invalid)}
  check(typeof raw==='string'&&raw.length<=350&&raw===url.origin+callbackPath&&url.protocol==='https:'&&
    !url.username&&!url.password&&url.hostname.includes('.')&&/^[a-z0-9.-]+\.[a-z]{2,63}$/.test(url.hostname)&&
    url.port!=='0'&&!/(^|\.)(?:local|localhost|internal|test|invalid|example|example\.(?:com|net|org))$/.test(url.hostname)&&
    url.hostname.split('.').every(s=>s.length>0&&s.length<64&&!s.startsWith('-')&&!s.endsWith('-')),invalid);
  return url.href;
}
const random=()=>randomBytes(24).toString('hex');
export function createCallbackCheck(raw,{fetcher=globalThis.fetch,clock=Date.now}={}){
  const url=callbackAddress(raw);
  let active,pending;
  function receive(req,res){
    if(req.method!=='GET'||!req.url.startsWith(callbackPath+'?ofz_check='))return false;
    const p=active;
    const valid=p&&!p.seen&&p.until>clock()&&req.url===p.path;
    if(valid)p.seen=true;
    res.writeHead(valid?200:400,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',
      'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'"});
    res.end(JSON.stringify(valid?{proof:p.proof}:{code:1}));
    return true;
  }
  async function verify(){
    const suffix='?ofz_check='+random();
    const p=active={path:callbackPath+suffix,proof:random(),seen:false,until:clock()+7000};
    try{
      const response=await fetcher(url+suffix,{method:'GET',redirect:'error',cache:'no-store',credentials:'omit',
        signal:AbortSignal.timeout(7000),headers:{Accept:'application/json'}});
      if(!response.ok||!p.seen||Number(response.headers.get('content-length'))>256||
        !response.headers.get('content-type')?.startsWith('application/json')){
        await response.body?.cancel().catch(()=>{});throw Error();
      }
      const parts=[];let bytes=0;
      for await(const chunk of response.body){
        bytes+=chunk.length;if(bytes>256)throw Error();parts.push(chunk);
      }
      const data=JSON.parse(Buffer.concat(parts).toString('utf8'));
      if(clock()>=p.until||!p.seen||data?.proof!==p.proof)throw Error();
      return true;
    }catch{throw new IntakeError(unreachable)}
    finally{active=null}
  }
  return {receive,check(){
    if(!pending)pending=verify().finally(()=>{pending=null});
    return pending;
  }};
}
// 适用于提交应用之前的反向代理验收。仅在检查期间监听，拒绝真实授权和所有其他数据。
export async function checkNewRoute(port,url,options){
  const probe=createCallbackCheck(url,options);
  const server=createServer({requestTimeout:9000,headersTimeout:7000,maxHeaderSize:8192},(req,res)=>{
    // 预检完成后同一端口将交给正式服务，避免代理复用临时应答的连接。
    res.setHeader('Connection','close');
    if(!probe.receive(req,res)){
      res.writeHead(404,{'Content-Type':'application/json','Cache-Control':'no-store'});
      res.end('{"code":1}');
    }
  });
  server.on('clientError',(_e,socket)=>socket.destroy());
  try{
    await new Promise((ok,fail)=>{
      server.once('error',()=>fail(new IntakeError(busy)));
      server.listen(port,'127.0.0.1',ok);
    });
    return await probe.check();
  }finally{
    if(server.listening)await new Promise(done=>{server.close(done);server.closeAllConnections()});
  }
}
