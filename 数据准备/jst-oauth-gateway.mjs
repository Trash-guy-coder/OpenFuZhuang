// 服务商单独部署。只转发聚水潭普通商品查询，不提供通用转发、令牌查询或写入接口。
import {createServer} from 'node:http';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {form,check} from './transport.mjs';
import {jstSign,queryJst} from './commerce.mjs';
import {createCallbackCheck} from './jst-callback-check.mjs';

const ttl=15*60000,nonce=()=>randomBytes(32).toString('hex');
const validTicket=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const exact=(obj,names)=>!!obj&&typeof obj==='object'&&!Array.isArray(obj)&&
  Object.keys(obj).length===names.length&&names.every(k=>Object.hasOwn(obj,k));
const equal=(a,b)=>{
  if(typeof a!=='string'||typeof b!=='string')return false;
  const x=Buffer.from(a),y=Buffer.from(b);
  return x.length===y.length&&timingSafeEqual(x,y);
};
const parseTime=v=>{
  if(typeof v!=='string'||!/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(v))return NaN;
  const t=Date.parse(v.replace(' ','T')+'+08:00');
  return Number.isFinite(t)&&new Date(t+28800000).toISOString().slice(0,19).replace('T',' ')===v?t:NaN;
};
function permitted(q,now){
  if(!q||q.page_size!==100||!Number.isInteger(q.page_index)||q.page_index<1||q.page_index>200)return false;
  if(exact(q,['sku_ids','page_index','page_size'])&&typeof q.sku_ids==='string'){
    const ids=q.sku_ids.split(',');
    return q.page_index===1&&ids.length<=20&&new Set(ids).size===ids.length&&ids.every(id=>
      id.length<=64&&/^[\p{L}\d._+-]+$/u.test(id)&&!/^[-+]/.test(id));
  }
  if(!exact(q,['modified_begin','modified_end','page_index','page_size']))return false;
  const a=parseTime(q.modified_begin),b=parseTime(q.modified_end);
  return a<=b&&b-a<7*86400000&&b<=now+60000&&a>=now-7*86400000-ttl;
}
function summary(raw,query){
  const d=raw?.data;
  check((raw?.code===0||raw?.code==='0')&&Array.isArray(d?.datas)&&d.datas.length<=100&&
    ['string','number'].includes(typeof d.data_count)&&/^(0|[1-9]\d*)$/.test(String(d.data_count))&&
    typeof d.has_next==='boolean'&&(d.page_index===undefined||Number(d.page_index)===query.page_index),'商品页不可用');
  const keys=['sku_id','i_id','color','size','properties_value','brand','autoid','item_type','enabled','modified'];
  const set=query.sku_ids&&new Set(query.sku_ids.split(','));
  const datas=d.datas.map(record=>{
    const row={};
    for(const key of keys){
      const v=record[key];
      if(v==null)continue;
      check(typeof v==='string'&&v.length<=4096||Number.isSafeInteger(v)||key==='enabled'&&typeof v==='boolean','商品字段不可用');
      row[key]=v;
    }
    check(!set||set.has(String(row.sku_id)),'返回了未指定的商品');
    return row;
  });
  return {code:0,data:{datas,data_count:Number(d.data_count),has_next:d.has_next,page_index:query.page_index}};
}
async function bodyOf(req){
  if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type']||''))throw Error();
  const chunks=[];let n=0;
  for await(const buf of req){
    n+=buf.length;
    if(n>16384)throw Error();
    chunks.push(buf);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
function reply(res,status,data={error:'invalid'}){
  if(res.destroyed||res.writableEnded)return;
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',
    'Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'",
    'X-Content-Type-Options':'nosniff'});
  res.end(JSON.stringify(data));
}
export function createJstGateway({appKey,appSecret,clientKey,clock=Date.now,fetcher=globalThis.fetch,callbackUrl,callbackFetch=globalThis.fetch}){
  check(typeof appKey==='string'&&/^[a-zA-Z0-9._-]{1,128}$/.test(appKey)&&
    typeof appSecret==='string'&&/^[\x21-\x7e]{1,1024}$/.test(appSecret)&&
    typeof clientKey==='string'&&/^[A-Za-z0-9_.~-]{32,160}$/.test(clientKey)&&clientKey!==appSecret&&clientKey!==appKey,
    '服务商应用参数或内部连接密钥缺失，授权服务未启动。');
  const sessions=new Map(),states=new Map(),receipts=new Map();
  const probe=callbackUrl?createCallbackCheck(callbackUrl,{clock,fetcher:callbackFetch}):null;
  let lastProbe=0;
  const timestamp=()=>String(Math.floor(clock()/1000));
  function drop(s){
    s.abort.abort();s.token=null;states.delete(s.state);sessions.delete(s.session);
  }
  function collect(){
    const now=clock();
    for(const s of sessions.values())if(s.until<=now)drop(s);
    for(const [key,r] of receipts)if(r.until<=now)receipts.delete(key);
  }
  function start(res){
    if(sessions.size>=256||receipts.size>=1024)return reply(res,429);
    const s={state:nonce(),session:nonce(),status:'waiting',until:clock()+ttl,abort:new AbortController()};
    states.set(s.state,s);sessions.set(s.session,s);
    const p={app_key:appKey,timestamp:timestamp(),state:s.state,charset:'utf-8'};
    p.sign=jstSign(p,appSecret);
    reply(res,200,{session:s.session,url:'https://openweb.jushuitan.com/auth?'+new URLSearchParams(p)});
  }
  const vendorFetch=(s,extra)=>(url,options)=>fetcher(url,{...options,
    signal:AbortSignal.any([s.abort.signal,options.signal,...(extra?[extra]:[])])});
  async function exchange(s,code){
    try{
      const p={app_key:appKey,timestamp:timestamp(),grant_type:'authorization_code',charset:'utf-8',code};
      p.sign=jstSign(p,appSecret);
      const result=await form(vendorFetch(s),'https://openapi.jushuitan.com/openWeb/auth/accessToken',p);
      if(s.abort.signal.aborted||s.until<=clock())return drop(s);
      const t=result?.data,seconds=Number(t?.expires_in);
      check((result?.code===0||result?.code==='0')&&typeof t?.access_token==='string'&&/^[\x21-\x7e]{1,8192}$/.test(t.access_token)&&
        Number.isSafeInteger(seconds)&&seconds>0&&seconds<=366*86400,'换取授权失败');
      // 第三方应用由商家到期重新授权。忽略 refresh_token 和公司资料。
      s.token=t.access_token;s.expires=clock()+seconds*1000;
      s.until=Math.min(s.expires,clock()+ttl);s.status='ready';
    }catch{
      if(!s.abort.signal.aborted){s.status='failed';s.until=Math.min(s.until,clock()+60000)}
    }
  }
  function callback(params,res){
    const fail=()=>reply(res,400,{code:1});
    const p=Object.fromEntries(params);
    if(params.size!==4||!exact(p,['app_key','state','code','sign'])||p.app_key!==appKey||
      !validTicket(p.state)||!/^[A-Za-z0-9._~-]{1,512}$/.test(p.code)||!/^[0-9a-f]{32}$/.test(p.sign)||
      !equal(jstSign(p,appSecret),p.sign))return fail();
    const old=receipts.get(p.state);
    if(old)return equal(p.sign,old.sign)?reply(res,200,{code:0}):fail();
    const s=states.get(p.state);
    if(!s||s.status!=='waiting'||s.until<=clock())return fail();
    s.status='exchanging';states.delete(p.state);
    receipts.set(p.state,{sign:p.sign,until:clock()+ttl});
    reply(res,200,{code:0});
    void exchange(s,p.code);
  }
  async function handle(req,res){
    collect();
    if(req.method==='GET'&&req.url.startsWith('/oauth/jst/callback?')){
      if(req.url.length>2048)return reply(res,400,{code:1});
      if(probe?.receive(req,res))return;
      return callback(new URLSearchParams(req.url.slice(req.url.indexOf('?')+1)),res);
    }
    if(req.method!=='POST'||!['/v1/health','/v1/check-callback','/v1/start','/v1/status','/v1/disconnect','/v1/products'].includes(req.url))return reply(res,404);
    if(req.headers.origin||!equal(req.headers.authorization,'Bearer '+clientKey))return reply(res,403);
    const body=await bodyOf(req),ticket=req.headers['x-ofz-session'];
    if(req.url!=='/v1/products'&&!exact(body,[]))return reply(res,400);
    if(req.url==='/v1/health')return ticket===undefined?reply(res,200,{version:'ofz-jst/1'}):reply(res,400);
    if(req.url==='/v1/check-callback'){
      if(ticket!==undefined)return reply(res,400);
      if(!probe)return reply(res,200,{callback:'unset'});
      if(lastProbe&&clock()-lastProbe<10000)return reply(res,200,{callback:'busy'});
      lastProbe=clock();
      const reached=await probe.check().catch(()=>false);
      return reply(res,200,{callback:reached?'reachable':'unreachable'});
    }
    if(req.url==='/v1/start')return ticket===undefined?start(res):reply(res,400);
    const s=validTicket(ticket)&&sessions.get(ticket);
    if(!s||s.until<=clock())return reply(res,410,{error:'expired'});
    if(req.url==='/v1/disconnect'){drop(s);return reply(res,200,{closed:true})}
    if(req.url==='/v1/status')return reply(res,200,{status:s.status});
    if(s.status!=='ready'||!s.token||s.busy)return reply(res,409);
    if(!permitted(body,clock()))return reply(res,400);
    const stop=new AbortController();
    res.once('close',()=>stop.abort());
    s.busy=true;
    try{
      const env={JST_APP_KEY:appKey,JST_APP_SECRET:appSecret,JST_ACCESS_TOKEN:s.token};
      const raw=await queryJst(body,env,vendorFetch(s,stop.signal),clock);
      if(s.abort.signal.aborted||s.until<=clock())return reply(res,410,{error:'expired'});
      const page=summary(raw,body);
      check(Buffer.byteLength(JSON.stringify(page))<=6291456,'商品页过大');
      s.until=Math.min(s.expires,clock()+ttl);
      return reply(res,200,page);
    }catch{return reply(res,502,{error:'products'})}
    finally{s.busy=false}
  }
  const server=createServer({requestTimeout:15000,headersTimeout:10000,maxHeaderSize:8192},(req,res)=>{
    handle(req,res).catch(()=>reply(res,400));
  });
  const timer=setInterval(collect,15000);timer.unref();
  server.on('close',()=>{clearInterval(timer);for(const s of sessions.values())drop(s);receipts.clear()});
  server.on('clientError',(_error,socket)=>socket.destroy());
  return server;
}
