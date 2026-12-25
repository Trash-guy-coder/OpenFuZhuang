// 仅使用临时回环端口和虚构授权。没有真实的聚水潭登录或业务读取。
import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {createHash,randomBytes} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join,dirname,basename} from 'node:path';
import {realpath,mkdtemp,lstat,rm,readdir,readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {jstClient} from './jst-oauth-client.mjs';
import {createJstGateway} from './jst-oauth-gateway.mjs';
import {localGateway} from './jst-local.mjs';
import {callbackAddress,checkNewRoute} from './jst-callback-check.mjs';
import {createOffice} from './office-service.mjs';
import {childEnvironment} from './office-cli.mjs';

const appKey='DemoAppJST',appSecret='OnlySyntheticVendorSecret',clientKey=randomBytes(32).toString('hex');
const token='TestTokenForSingleMerchant',grant='UnitOnly321',refresh='NeverRefreshMe';
const sign=p=>createHash('md5').update(appSecret+Object.keys(p).sort().filter(k=>k!=='sign').map(k=>k+p[k]).join('')).digest('hex');
const items=ids=>({code:0,data:{datas:ids.map(id=>({i_id:'T01',sku_id:id,properties_value:'颜色:红;尺码:M',
  brand:'测试商家',item_type:'成品',enabled:1,cost_price:'notForDesktop',buyer:'notForDesktop'})),
  data_count:ids.length,has_next:false,extra:'notForDesktop'}});
function clean(data,other=[]){
  const s=JSON.stringify(data);
  for(const k of [appKey,appSecret,clientKey,token,refresh,grant,'notForDesktop','access_token','refresh_token','app_key',...other])
    assert.ok(!s.includes(k),'返回包含未授权资料');
}
async function fixture(t,opts={}){
  const calls=[];
  let now=Date.parse('2026-12-24T03:00:00Z');
  const clock=()=>now;
  const fetcher=async(url,o)=>{
    const fields=Object.fromEntries(o.body);
    calls.push({url,fields,method:o.method,redirect:o.redirect,form:o.headers['Content-Type']});
    if(url==='https://openapi.jushuitan.com/openWeb/auth/accessToken'){
      if(opts.exchange)return opts.exchange(fields,o.signal);
      return Response.json({code:0,data:{access_token:token,expires_in:opts.expires??2592000,refresh_token:refresh,scope:'all'}});
    }
    if(url==='https://openapi.jushuitan.com/open/sku/query'&&(fields.access_token===token||opts.exchange)){
      const q=JSON.parse(fields.biz);
      if(opts.products)return opts.products(q,o.signal,fields.access_token);
      return Response.json(items(q.sku_ids?.split(',')||['P01']));
    }
    throw Error('未允许的接口');
  };
  const server=createJstGateway({appKey,appSecret,clientKey,clock,fetcher,callbackUrl:opts.callbackUrl,callbackFetch:opts.callbackFetch});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections()}));
  const base='http://127.0.0.1:'+server.address().port;
  const env={OFZ_JST_OAUTH_URL:base,OFZ_JST_CLIENT_KEY:clientKey};
  const post=async(action,id,body={},headers={})=>{
    const r=await fetch(base+'/v1/'+action,{method:'POST',headers:{Authorization:'Bearer '+clientKey,
      'Content-Type':'application/json',...(id?{'X-OFZ-Session':id}:{}),...headers},body:JSON.stringify(body)});
    const data=await r.json();
    if(action!=='start'||r.status!==200)clean(data);
    return {...data,http:r.status};
  };
  const callback=async(url,overrides={},suffix='')=>{
    const p={app_key:appKey,state:new URL(url).searchParams.get('state'),code:grant,...overrides};
    if(!Object.hasOwn(p,'sign'))p.sign=sign(p);
    const r=await fetch(base+'/oauth/jst/callback?'+new URLSearchParams(p)+suffix);
    const data=await r.json();clean(data);
    return {http:r.status,...data};
  };
  const ready=async(session,expected='ready')=>{
    for(let i=0;i<50;i++){
      const r=await post('status',session);
      if(r.status===expected)return;
      await delay(10);
    }
    assert.fail('等待模拟平台回调超时');
  };
  return {post,callback,calls,clock,ready,base,env,advance:ms=>{now+=ms}};
}
async function desktop(t,f){
  const base=await realpath(tmpdir()),root=await mkdtemp(join(base,'ofz-jstoauth-'));
  t.after(async()=>{
    assert.equal(dirname(root),base);assert.equal(await realpath(root),root);
    assert.match(basename(root),/^ofz-jstoauth-\w{6}$/);assert.ok(!(await lstat(root)).isSymbolicLink());
    await rm(root,{recursive:true,maxRetries:3});
  });
  const shown=[],sent=[];
  const service=await createOffice({root,full:true,desktop:true,driver:{providers:()=>({})},clock:f.clock,autoLaunch:false,
    launch:async url=>shown.push(url),onAuthorized:()=>shown.push('focus'),
    erpOptions:{env:f.env,interval:0,vault:null,startJst:f.startJst,fetcher:async(url,o)=>{
      if(!url.startsWith(f.base+'/v1/')||o.redirect!=='error')throw Error('不允许外部请求');
      sent.push(new URL(url).pathname);return fetch(url,o);
    }}});
  t.after(()=>service.close());
  const {origin,hash}=new URL(service.address);
  const post=async body=>{
    const r=await fetch(origin+'/local',{method:'POST',headers:{origin,'x-office-session':hash.slice(1),
      'content-type':'application/json'},body:JSON.stringify(body)});
    const data=await r.json();clean(data);
    return data;
  };
  const run=(type,params={})=>post({action:'erp',command:{type,...(type==='leave'||type==='stop'?{}:{source:'jst'}),...params}});
  return {shown,run,root,post,sent,service};
}
const query={sku_ids:'001,002',page_index:1,page_size:100};
// 所有请求由测试传输层处理，绝不解析或访问该域名。
const callbackUrl='https://callback.ofz-qa.cn/oauth/jst/callback';
test('受控主机一次启动，工作台只取得临时内部连接，自动定位聚水潭但不能自行授权',async t=>{
  const calls=[];
  const host=await localGateway({appKey,appSecret,port:0},{fetcher:async(url,o)=>{
    calls.push(url);
    if(url.endsWith('/accessToken'))return Response.json({code:0,data:{access_token:token,expires_in:3600}});
    return Response.json(items(['M001']));
  }});
  t.after(host.close);
  assert.deepEqual(Object.keys(host.env).sort(),['OFZ_JST_CLIENT_KEY','OFZ_JST_OAUTH_URL']);
  clean(host.env);
  const base=host.env.OFZ_JST_OAUTH_URL;
  const a=await desktop(t,{env:host.env,base,clock:Date.now,startJst:true});
  const info=await a.post({action:'init'});
  const providers=info.erp.filter(v=>v.start);
  assert.equal(providers.length,1);assert.equal(providers[0].id,'jst');
  clean(info,[host.env.OFZ_JST_CLIENT_KEY]);
  await a.run('connect');assert.equal((await a.run('oauthCheck')).callback,'unset');
  assert.deepEqual(calls,[]);assert.deepEqual(a.shown,[]);
  await a.run('oauthStart');assert.equal(calls.length,0);
  const state=new URL(a.shown[0]).searchParams.get('state');
  const p={app_key:appKey,state,code:grant};
  const r=await fetch(base+'/oauth/jst/callback?'+new URLSearchParams({...p,sign:sign(p)}));
  assert.deepEqual(await r.json(),{code:0});
  const signed=await a.run('oauthState');
  assert.equal(signed.mode,'oauth');assert.equal(calls.length,1);
  clean(signed,[host.env.OFZ_JST_CLIENT_KEY]);
  const {scopes}=await a.run('codes',{text:'M001'});
  assert.equal((await a.run('export',{confirm:true,preview:scopes[0].id})).summary.kept,1);
  await a.run('oauthCancel');
  host.close();
  await assert.rejects(jstClient({env:host.env}).health());
  const another=await localGateway({appKey,appSecret,port:0});
  t.after(another.close);
  assert.notEqual(another.env.OFZ_JST_CLIENT_KEY,host.env.OFZ_JST_CLIENT_KEY);
});
test('服务商联调工具未配置时停在正式授权之前，不伪造登录地址',async()=>{
  const run=(args,env={})=>promisify(execFile)(process.execPath,[fileURLToPath(new URL('../聚水潭同机联调.mjs',import.meta.url)),...args],
    {windowsHide:true,timeout:12000,env:{...childEnvironment(),...env}});
  await assert.rejects(run([]),e=>e.code===1&&/获批/.test(e.stderr));
  await assert.rejects(run(['--desktop']),e=>e.code===1&&/无法启动/.test(e.stderr));
  await assert.rejects(run([],{JST_APP_KEY:appKey,JST_APP_SECRET:appSecret,OFZ_JST_CALLBACK_URL:'http://example.com'}),
    e=>{clean(e.stderr);return e.code===1&&/HTTPS/.test(e.stderr)});
});
test('连接检查和开放平台入口仅限聚水潭，网页不能指定网址，未授权不接触任何商品',async t=>{
  const f=await fixture(t),a=await desktop(t,f);
  await a.run('connect');
  assert.ok((await a.run('oauthPortal',{page:'https://untrusted.invalid'})).error);
  assert.ok((await a.run('oauthPortal',{page:'__proto__'})).error);
  assert.ok((await a.run('oauthCheck',{url:'https://untrusted.invalid'})).error);
  for(const page of ['developer','guide','permission'])assert.ok((await a.run('oauthPortal',{page})).shown);
  assert.equal(a.shown[0],'https://openweb.jushuitan.com/user/login');
  assert.ok(a.shown.every(v=>new URL(v).origin==='https://openweb.jushuitan.com'));
  await a.run('oauthPortal',{page:'register'});
  assert.equal(a.shown.at(-1),'https://openweb.jushuitan.com/user/register');
  await a.run('oauthPortal',{page:'application'});
  assert.equal(a.shown.at(-1),fileURLToPath(new URL('./聚水潭申请.html',import.meta.url)));
  assert.deepEqual(await a.run('oauthCheck'),{gateway:'connected',callback:'unset'});
  assert.equal(f.calls.length,0);
  const d=await desktop(t,{...f,env:{}});
  await d.run('connect');assert.deepEqual(await d.run('oauthCheck'),{gateway:'missing'});
  assert.equal(d.sent.length,0);
  await d.run('connect',{source:'km'});
  assert.ok((await d.run('oauthPortal',{source:'km',page:'developer'})).error);
  assert.equal(d.shown.length,0);
});
test('启动后经指定反向代理核对回调，拒绝伪成功页、无权发起及重复应答，不传令牌和客户密钥',async t=>{
  let asked=0,replay='',lastOptions,url;
  const f=await fixture(t,{callbackUrl,callbackFetch:async(target,options)=>{
    asked++;lastOptions=options;url=target;
    if(asked===2)return Response.json({code:0,proof:'ok'});
    replay=f.base+new URL(target).pathname+new URL(target).search;
    return fetch(replay,options);
  }});
  const a=await desktop(t,f);await a.run('connect');
  assert.equal((await f.post('check-callback',null,{},{Authorization:''})).http,403);
  assert.equal((await f.post('check-callback',null,{url:'https://example.com'})).http,400);
  assert.equal(asked,0);
  assert.deepEqual(await a.run('oauthCheck'),{gateway:'connected',callback:'reachable'});
  clean([lastOptions,url]);assert.equal(lastOptions.redirect,'error');
  assert.deepEqual(Object.keys(lastOptions.headers),['Accept']);
  assert.match(url,/^https:\/\/callback\.ofz-qa\.cn\/oauth\/jst\/callback\?ofz_check=[0-9a-f]{48}$/);
  assert.equal((await fetch(replay)).status,400);
  assert.equal((await a.run('oauthCheck')).callback,'busy');
  f.advance(11000);assert.equal((await a.run('oauthCheck')).callback,'unreachable');
  assert.deepEqual(f.calls,[]);
  await a.run('oauthStart');await f.callback(a.shown[0]);
  assert.equal((await a.run('oauthState')).mode,'oauth');
});
test('接入前回调地址必须是固定 HTTPS 路径，失败不泄漏响应或部署地址',async()=>{
  for(const v of [undefined,'','https://127.0.0.1/oauth/jst/callback','http://login.example.com/oauth/jst/callback',
    callbackUrl+'?code=hidden',callbackUrl+'#fragment',callbackUrl+'/','https://user:pass@example.com/oauth/jst/callback',
    'https://service.local/oauth/jst/callback','https://callback.ofz-qa.cn/v1/products',
    'https://callback.example.com/oauth/jst/callback','https://callback.ofz-qa.cn:0/oauth/jst/callback'])
    assert.throws(()=>callbackAddress(v),/HTTPS/);
  assert.equal(callbackAddress(callbackUrl),callbackUrl);
  await assert.rejects(checkNewRoute(0,callbackUrl,{fetcher:async()=>{throw Error('notForDesktop')}}),
    e=>e.message.includes('回调检查未通过')&&!e.message.includes('notForDesktop'));
});
test('申请前临时回调仅应答当次检查，拒绝业务授权、内部请求和重放，结束即放开端口',async t=>{
  const parked=await localGateway({port:0,appKey,appSecret});
  t.after(parked.close);
  const origin=parked.env.OFZ_JST_OAUTH_URL,port=Number(new URL(origin).port);
  let hits=0;
  const fetcher=async(url,options)=>{
    hits++;
    const route=origin+new URL(url).pathname+new URL(url).search;
    assert.equal((await fetch(origin+'/oauth/jst/callback?state=unused&code=unused')).status,404);
    assert.equal((await fetch(origin+'/v1/health',{method:'POST'})).status,404);
    assert.equal((await fetch(route,{method:'POST'})).status,404);
    const answer=await fetch(route,options);
    assert.equal(answer.status,200);
    assert.equal(answer.headers.get('connection'),'close');
    assert.equal((await fetch(route)).status,400);
    return answer;
  };
  await assert.rejects(checkNewRoute(port,callbackUrl,{fetcher}),/端口/);
  assert.equal(hits,0);
  parked.close();
  assert.equal(await checkNewRoute(port,callbackUrl,{fetcher}),true);
  assert.equal(hits,1);
  const again=await localGateway({port,appKey,appSecret});
  again.close();
});
test('部署自检不创建授权、查询商品或打印参数，连接检查仅使用本机已设定的服务',async t=>{
  const f=await fixture(t);
  const run=(flag,env)=>promisify(execFile)(process.execPath,[fileURLToPath(new URL('../聚水潭授权服务.mjs',import.meta.url)),flag],
    {windowsHide:true,timeout:12000,env:{...childEnvironment(),...env}});
  const local=await run('--check',{JST_APP_KEY:appKey,JST_APP_SECRET:appSecret,OFZ_JST_CLIENT_KEY:clientKey});
  const client=await run('--check-client',f.env);
  clean(local);clean(client);
  assert.match(local.stdout,/格式通过/);assert.match(client.stdout,/通信正常/);
  await assert.rejects(run('--check-client',{}),e=>e.code===1&&/缺少有效/.test(e.stderr));
  await assert.rejects(run('--check-callback',{}),e=>e.code===1&&/HTTPS/.test(e.stderr));
  await assert.rejects(run('--check-callback',{OFZ_JST_CALLBACK_URL:callbackUrl,OFZ_JST_PORT:new URL(f.base).port}),
    e=>e.code===1&&/端口/.test(e.stderr)&&!e.stderr.includes(callbackUrl));
  await assert.rejects(run('--check',{}),e=>e.code===1&&/配置服务商/.test(e.stderr));
  await assert.rejects(run('--check-client',{...f.env,OFZ_JST_CLIENT_KEY:'9'.repeat(64)}),e=>e.code===1&&/未连通/.test(e.stderr));
  assert.equal(f.calls.length,0);
});
test('官方授权、回调、换码和商品查询使用指定地址与签名，重复回调仅换码一次',async t=>{
  const a=await fixture(t);
  const {url,session}=await a.post('start');
  const u=new URL(url),p=Object.fromEntries(u.searchParams);
  assert.equal(u.origin+u.pathname,'https://openweb.jushuitan.com/auth');
  assert.deepEqual(Object.keys(p).sort(),['app_key','charset','sign','state','timestamp']);
  assert.equal(p.sign,sign(p));assert.equal(p.app_key,appKey);assert.equal(p.charset,'utf-8');
  assert.equal(p.timestamp,String(a.clock()/1000));assert.match(p.state,/^[0-9a-f]{64}$/);
  assert.ok(!url.includes(session)&&!url.includes(clientKey)&&!url.includes(appSecret));
  assert.equal((await a.post('status',session)).status,'waiting');
  assert.equal((await a.post('products',session,query)).http,409);
  assert.equal((await a.post('status',p.state)).http,410);
  assert.equal(a.calls.length,0);
  for(const r of await Promise.all([a.callback(url),a.callback(url),a.callback(url)]))assert.deepEqual(r,{http:200,code:0});
  await a.ready(session);
  assert.equal(a.calls.length,1);
  const r=await a.post('products',session,query);
  assert.equal(r.http,200);assert.deepEqual(r.data.datas.map(x=>x.sku_id),['001','002']);
  assert.equal(a.calls.length,2);
  const [o,b]=a.calls;
  assert.deepEqual(o.fields,{app_key:appKey,grant_type:'authorization_code',charset:'utf-8',code:grant,
    timestamp:String(a.clock()/1000),sign:sign(o.fields)});
  for(const c of a.calls){
    assert.equal(c.redirect,'error');assert.equal(c.method,'POST');
    assert.match(c.form,/^application\/x-www-form-urlencoded/);assert.equal(c.fields.sign,sign(c.fields));
  }
  assert.equal(b.fields.access_token,token);assert.deepEqual(JSON.parse(b.fields.biz),query);
  assert.equal((await a.callback(url,{code:'OTHER'})).http,400);
  assert.equal((await a.post('disconnect',session)).closed,true);
  assert.equal((await a.post('products',session,query)).http,410);
  assert.equal((await a.callback(url)).code,0);assert.equal(a.calls.length,2);
});
test('服务端拒绝错误客户、浏览器跨域、错误签名、重复字段、未知状态和过期授权',async t=>{
  const a=await fixture(t);
  assert.equal((await a.post('start',null,{},{Authorization:'Bearer incorrect'})).http,403);
  assert.equal((await a.post('start',null,{},{Origin:'https://untrusted.invalid'})).http,403);
  assert.equal((await a.post('start',null,{redirect:'https://untrusted.invalid'})).http,400);
  const {url,session}=await a.post('start');
  for(const [override,suffix] of [[{sign:'0'.repeat(32)}],[{state:'0'.repeat(64)}],[{app_key:'other'}],
    [{code:''}],[{code:'a\nb'}],[{},'&state=blah'],[{},'&code=other'],[{},'&return=abc']]){
    assert.deepEqual(await a.callback(url,override,suffix),{http:400,code:1});
  }
  a.advance(900000);
  assert.equal((await a.callback(url)).http,400);assert.equal((await a.post('status',session)).http,410);
  assert.equal(a.calls.length,0);
});
test('网关仅接受有限商品范围，过滤非商品字段，不转发未知请求，授权到期后停止',async t=>{
  const a=await fixture(t,{expires:5});
  const {url,session}=await a.post('start');await a.callback(url);await a.ready(session);
  const period={modified_begin:'2026-12-20 00:00:00',modified_end:'2026-12-24 11:00:00',page_size:100,page_index:1};
  for(const q of [{},{...query,page_index:2},{...query,url:'https://untrusted.invalid'},{...query,sku_ids:'001,001'},
    {...query,sku_ids:''},{...query,sku_ids:'001, 002'},{...query,sku_ids:'=SUM'},{...query,page_size:120},
    {...query,sku_ids:Array.from({length:21},(_,i)=>i).join(',')},{...period,modified_end:'2026-12-25 00:00:00'},
    {...period,page_index:201},{...period,modified_begin:'2026-12-22 00:01:70'},{...period,modified_begin:'2026-12-01 00:00:00'}])
    assert.equal((await a.post('products',session,q)).http,400);
  assert.equal(a.calls.length,1);
  assert.equal((await a.post('orders',session)).http,404);
  assert.equal((await a.post('products',session,period)).http,200);
  a.advance(5001);
  assert.equal((await a.post('products',session,query)).http,410);
  assert.equal(a.calls.length,2);
});
test('换码失败、取消和迟到应答不产生授权，错误不回显商家信息',async t=>{
  const failed=await fixture(t,{exchange:()=>Response.json({code:400,msg:'notForDesktop'})});
  const a=await failed.post('start');await failed.callback(a.url);await failed.ready(a.session,'failed');
  assert.equal((await failed.post('products',a.session,query)).http,409);
  let release;
  const f=await fixture(t,{exchange:()=>new Promise(resolve=>{release=resolve})});
  const {session,url}=await f.post('start');await f.callback(url);await f.ready(session,'exchanging');
  assert.equal((await f.post('disconnect',session)).closed,true);
  release(Response.json({code:0,data:{access_token:token,expires_in:500}}));
  assert.equal((await f.post('status',session)).http,410);assert.equal(f.calls.length,1);
});
test('本机工作台只在授权成功且用户确认范围后读商品，凭证不进页面、导出或启动环境',async t=>{
  const f=await fixture(t),a=await desktop(t,f);
  const init=await a.post({action:'init'});
  assert.equal(init.erp.find(v=>v.id==='jst').oauth,true);
  assert.equal((await a.run('connect')).oauthHost,new URL(f.base).host);
  assert.ok((await a.run('oauthStart',{url:'https://untrusted.invalid'})).error);
  assert.equal(a.sent.length,0);
  assert.equal((await a.run('oauthStart')).waiting,true);
  assert.equal((await a.run('oauthState')).waiting,true);assert.equal(f.calls.length,0);
  assert.ok((await a.run('period',{days:1})).error);
  assert.ok((await a.run('oauthStart')).error);assert.equal(a.shown.length,1);
  await f.callback(a.shown[0]);
  const auth=await a.run('oauthState');
  assert.equal(auth.mode,'oauth',auth.error);assert.equal(auth.verified,false);
  assert.deepEqual(a.shown.slice(1),['focus']);
  const ids=Array.from({length:21},(_,i)=>'SKU'+(100+i));
  const v=await a.run('codes',{text:ids.join(',')});
  const preview=v.scopes[0].id;
  assert.ok((await a.run('export',{preview,confirm:false})).error);
  assert.equal(f.calls.length,1);
  const out=await a.run('export',{preview,confirm:true});
  assert.equal(out.summary?.kept,21,out.error);assert.equal(out.verified,true);
  assert.equal(f.calls.length,3);
  assert.ok((await a.run('export',{preview,confirm:true})).error);
  for(const file of await readdir(out.summary.folder)){
    const data=await readFile(join(out.summary.folder,file));
    clean(data.toString('utf8'),[new URL(a.shown[0]).searchParams.get('state')]);
    if(file.endsWith('json'))assert.equal(JSON.parse(data).run.mode,'oauth');
  }
  const range=(await a.run('period',{days:7})).scopes[0];
  const period=await a.run('export',{preview:range.id,confirm:true});
  assert.equal(period.summary?.range.total,1,period.error);
  assert.equal((await a.run('oauthCancel')).configured,false);
  assert.ok((await a.run('codes',{text:'001'})).error);
  for(const key of ['JST_APP_KEY','JST_APP_SECRET','OFZ_JST_CLIENT_KEY','OFZ_JST_OAUTH_URL'])
    assert.ok(!Object.hasOwn(childEnvironment(),key));
});
test('两台工作台反序完成商家授权，查询与断开互不串用，闲置后仅清理对应会话',async t=>{
  const f=await fixture(t,{exchange:p=>Response.json({code:0,data:{access_token:'demo-'+p.code,expires_in:2592000}}),
    products:(q,_signal,access)=>Response.json(items([access==='demo-StoreA'?'A1':'B1']))});
  const a=await f.post('start'),b=await f.post('start');
  assert.notEqual(a.session,b.session);
  assert.equal((await f.callback(b.url,{code:'StoreB'})).http,200);
  await f.ready(b.session);assert.equal((await f.post('status',a.session)).status,'waiting');
  assert.equal((await f.callback(a.url,{code:'StoreA'})).http,200);
  await f.ready(a.session);
  const products=(session,sku_ids)=>f.post('products',session,{...query,sku_ids});
  const [av,bv]=await Promise.all([products(a.session,'A1'),products(b.session,'B1')]);
  assert.equal(av.data?.datas[0].sku_id,'A1');
  assert.equal(bv.data?.datas[0].sku_id,'B1');
  assert.equal((await products(a.session,'B1')).http,502);
  f.advance(14*60000);
  assert.equal((await products(a.session,'A1')).http,200);
  assert.equal((await f.post('status',b.session)).status,'ready');
  f.advance(60001);
  assert.equal((await products(b.session,'B1')).http,410);
  assert.equal((await products(a.session,'A1')).http,200);
  assert.equal((await f.post('disconnect',a.session)).closed,true);
});
test('用户在聚水潭读取未完成时停止，服务端请求一并中止，不交付半批文件',async t=>{
  let started,stopped;
  const began=new Promise(resolve=>{started=resolve}),cancelled=new Promise(resolve=>{stopped=resolve});
  const f=await fixture(t,{products:async(_q,signal)=>{
    started();await once(signal,'abort');stopped();throw Error('cancelled');
  }});
  const a=await desktop(t,f);
  await a.run('connect');await a.run('oauthStart');await f.callback(a.shown[0]);await a.run('oauthState');
  const {scopes}=await a.run('codes',{text:'T01'});
  const pending=a.run('export',{preview:scopes[0].id,confirm:true});
  const fail=()=>delay(4000,null,{ref:false}).then(()=>assert.fail('取消流程未在预期时间内完成'));
  await Promise.race([began,fail()]);
  assert.ok((await a.run('stop')).stopping);
  assert.match((await pending).error,/已停止/);
  await Promise.race([cancelled,fail()]);
  assert.deepEqual(await readdir(a.root),[]);
});
test('聚水潭在选范围后过期，清除会话并要求重新授权，不能沿用旧范围',async t=>{
  const f=await fixture(t,{expires:2}),a=await desktop(t,f);
  await a.run('connect');await a.run('oauthStart');await f.callback(a.shown[0]);
  assert.equal((await a.run('oauthState')).mode,'oauth');
  const {scopes}=await a.run('period',{days:1});
  f.advance(3000);
  const params={preview:scopes[0].id,confirm:true};
  assert.match((await a.run('export',params)).error,/失效/);
  assert.equal((await a.run('reset')).configured,false);
  assert.equal((await a.run('oauthStart')).waiting,true);
  await f.callback(a.shown.at(-1));await a.run('oauthState');
  assert.ok((await a.run('export',params)).error);
  assert.equal(f.calls.length,2);assert.deepEqual(await readdir(a.root),[]);
});
test('离开页面时取消待授权连接，不接受迟到回调，错误平台不能发起授权',async t=>{
  const f=await fixture(t),a=await desktop(t,f);
  await a.run('connect',{source:'wdt'});
  assert.ok((await a.run('oauthStart',{source:'wdt'})).error);
  await a.run('connect');
  for(const action of ['oauthCancel','leave','reset']){
    assert.equal((await a.run('oauthStart')).waiting,true);
    await a.run(action);
    assert.equal((await f.callback(a.shown.at(-1))).http,400);
    if(action==='leave')await a.run('connect');
  }
  assert.equal(f.calls.length,0);
});
test('未设置服务或返回非官方地址时不打开浏览器，参数不从网页传入',async()=>{
  for(const address of ['',undefined,'http://example.invalid','http://localhost:17893','https://u:p@example.invalid',
    'https://example.invalid/any','https://example.invalid?a=1','https://example.invalid/#user']){
    const auth=jstClient({env:{OFZ_JST_OAUTH_URL:address,OFZ_JST_CLIENT_KEY:clientKey}});
    assert.ok(!auth.info.oauthHost);
  }
  const env={OFZ_JST_CLIENT_KEY:clientKey,OFZ_JST_OAUTH_URL:'https://service.invalid'};
  const p={app_key:appKey,timestamp:String(Math.floor(Date.now()/1000)),charset:'utf-8',state:randomBytes(32).toString('hex')};
  const query=new URLSearchParams({...p,sign:sign(p)}).toString();
  const bad=['https://openweb.jushuitan.com.invalid/auth?'+query,'https://openweb.jushuitan.com/auth?'+query+'&return=1',
    'https://openweb.jushuitan.com/auth?'+query+'&sign=abc','https://user@openweb.jushuitan.com/auth?'+query,
    'https://openweb.jushuitan.com/api?'+query,new URL('/a','file:/').href,'about:blank','https://openweb.jushuitan.com/auth'];
  for(const url of bad){
    let opened=false;
    const auth=jstClient({env,fetcher:async(path,o)=>{
      assert.equal(o.redirect,'error');
      return Response.json(path.endsWith('/start')?{session:'1'.repeat(64),url}:{closed:true});
    }});
    await assert.rejects(auth.begin(()=>{opened=true},new AbortController().signal),/官方地址/);
    assert.equal(opened,false);assert.equal(auth.waiting,false);
  }
});
