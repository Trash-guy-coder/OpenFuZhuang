// 仅在本机 Node 进程持有内部连接密钥与短期会话。网页不能指定服务地址或回调。
import {check,IntakeError} from './transport.mjs';

const unavailable='未能连接聚水潭授权服务。请检查企业网络，或使用已导出的报表。';
const expired='本次聚水潭授权已失效，请重新授权。';
const productsFailed='聚水潭商品查询未完成，请核对应用权限、授权状态与查询范围。';
const invalid='授权服务未返回有效的聚水潭官方地址，已停止打开页面。';
function originOf(raw,key){
  if(typeof raw!=='string'||typeof key!=='string'||!/^[A-Za-z0-9_.~-]{32,160}$/.test(key))return;
  try{
    const u=new URL(raw);
    if(![u.origin,u.origin+'/'].includes(raw)||u.origin==='null'||u.username||u.password||
      !/^[a-z0-9.-]+$/.test(u.hostname))return;
    if(u.protocol==='https:'||u.protocol==='http:'&&u.hostname==='127.0.0.1'&&u.port)return u;
  }catch{}
}
function official(url,clock){
  check(typeof url==='string'&&url.length<=1024,invalid);
  let u;
  try{u=new URL(url)}catch{throw new IntakeError(invalid)}
  const p=Object.fromEntries(u.searchParams);
  check(u.origin==='https://openweb.jushuitan.com'&&u.pathname==='/auth'&&!u.username&&!u.password&&!u.hash&&
    u.searchParams.size===5&&p.charset==='utf-8'&&/^[a-zA-Z0-9._-]{1,128}$/.test(p.app_key||'')&&
    /^[a-f0-9]{64}$/.test(p.state||'')&&/^[a-f0-9]{32}$/.test(p.sign||'')&&/^\d{10}$/.test(p.timestamp||'')&&
    Math.abs(Number(p.timestamp)*1000-clock())<120000,invalid);
  return 'https://openweb.jushuitan.com/auth?'+new URLSearchParams(p);
}
async function readResponse(r){
  const limit=6291456;
  if(Number(r.headers.get('content-length'))>limit||!r.headers.get('content-type')?.startsWith('application/json'))throw Error();
  let n=0;const parts=[];
  for await(const chunk of r.body){
    n+=chunk.length;if(n>limit)throw Error();
    parts.push(chunk);
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}
export function jstClient({env,clock=Date.now,fetcher=globalThis.fetch}){
  const key=env.OFZ_JST_CLIENT_KEY,server=originOf(env.OFZ_JST_OAUTH_URL,key);
  const info=server?{oauthHost:server.host}:env.OFZ_JST_OAUTH_URL||key?{oauthInvalid:true}:{};
  let current;
  async function post(action,id,body,signal,send=fetcher){
    check(server,unavailable);
    const timeout=AbortSignal.timeout(action==='products'?26000:action==='disconnect'?3000:action==='check-callback'?11000:8000);
    let r;
    try{
      r=await send(server.origin+'/v1/'+action,{method:'POST',redirect:'error',cache:'no-store',
        headers:{Authorization:'Bearer '+key,'Content-Type':'application/json',...(id?{'X-OFZ-Session':id}:{})},
        body:JSON.stringify(body),signal:signal?AbortSignal.any([timeout,signal]):timeout});
      if(!r.ok){
        await r.body?.cancel().catch(()=>{});
        if(r.status===410)throw new IntakeError(expired);
        if(r.status===502&&action==='products')throw new IntakeError(productsFailed);
        throw Error();
      }
      return await readResponse(r);
    }catch(e){
      if(e instanceof IntakeError&&[expired,productsFailed].includes(e.message))throw e;
      throw new IntakeError(unavailable);
    }
  }
  async function close(){
    const s=current;current=null;
    if(!s)return true;
    s.abort.abort();
    try{return (await post('disconnect',s.id,{})).closed===true}catch(e){return e.message===expired}
  }
  async function begin(launch,signal){
    check(server,unavailable);
    if(current)await close();
    signal.throwIfAborted();
    const data=await post('start',null,{},signal);
    check(typeof data?.session==='string'&&/^[a-f0-9]{64}$/.test(data.session),invalid);
    const s=current={id:data.session,abort:new AbortController(),until:clock()+15*60000,ready:false};
    try{
      const url=official(data.url,clock);
      signal.throwIfAborted();
      try{await launch(url)}catch{throw new IntakeError('未能打开聚水潭官方授权页，请检查默认浏览器或使用本机报表。')}
      check(current===s&&!signal.aborted,expired);
    }catch(e){if(s===current)await close();throw e}
  }
  async function status(){
    const s=current;
    check(s&&!s.ready&&s.until>clock(),expired);
    const r=await post('status',s.id,{},s.abort.signal);
    check(s===current&&s.until>clock(),expired);
    if(r?.status==='waiting'||r?.status==='exchanging')return r.status;
    check(r?.status==='ready','聚水潭未能完成授权，请重新打开官方授权页。');
    s.ready=true;
    return 'ready';
  }
  async function products(query,send){
    const s=current;
    check(s?.ready,expired);
    try{
      const r=await post('products',s.id,query,s.abort.signal,send);
      check(current===s,expired);
      return r;
    }catch(e){
      if(e.message===expired&&current===s){s.abort.abort();current=null}
      throw e;
    }
  }
  async function health(){
    const data=await post('health',null,{});
    check(data?.version==='ofz-jst/1',unavailable);
  }
  async function checkCallback(signal){
    const r=await post('check-callback',null,{},signal);
    check(['unset','busy','reachable','unreachable'].includes(r?.callback),unavailable);
    return r.callback;
  }
  return {info,health,checkCallback,begin,status,products,close,get waiting(){return !!current&&!current.ready},get active(){return !!current?.ready}};
}
