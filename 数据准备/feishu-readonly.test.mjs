import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {feishuPermissions,exactReadScopes,parseRead,readOnlyFeishu} from './feishu-readonly.mjs';
import {exercise,prepare,receive} from './office-batch.mjs';
import {localDriver,runProcess,childEnvironment,deviceEvent} from './office-cli.mjs';
import {feishuConsent,consentArgs} from './office-connect.mjs';
import {createHash} from 'node:crypto';

const required='base:field:read base:record:retrieve';
const target='/open-apis/bitable/v1/apps/example/tables/tblA';
const fields=['api','GET',target+'/fields','--as','user','--format','json','--params','{"page_size":100}'];
const records=['api','POST',target+'/records/search',...fields.slice(3),'--data',JSON.stringify({
  view_id:'vewA',field_names:['款号','尺码'],automatic_fields:false
})];
const env={OFZ_FEISHU_READONLY_APP:'1',FEISHU_APP_ID:'fixture-app',FEISHU_APP_SECRET:'fixture-secret'};
const token={code:0,token_type:'Bearer',access_token:'fixture-only',expires_in:7200,scope:required};
const payload=obj=>new Response(JSON.stringify(obj),{headers:{'Content-Type':'application/json'}});
const identity=(scope=required)=>({identity:'user',appId:'app',verified:true,brand:'feishu',identities:{user:{scope,available:true}}});
const list=(more=[])=>({appId:'app',brand:'feishu',count:2+more.length,userScopes:[...feishuPermissions,...more]});
const notSignedIn=()=>({brand:'feishu',appId:'app',identity:'bot',identities:{user:{available:false,status:'missing'}}});
const signedIn=(scope=required+' offline_access',id='test-user')=>{
  const info=identity(scope);info.identities.user.openId=id;return info;
};
test('飞书个人授权只处理当次设备授权事件，设备码不进入客户端链接',()=>{
  const link='https://accounts.feishu.cn/oauth/v1/device/verify?user_code=TEST-DEMO';
  const event={event:'device_authorization',verification_uri_complete:link,user_code:'TEST-DEMO',device_code:'unused'};
  assert.equal(deviceEvent(JSON.stringify(event)),link);
  const withFlow=link.replace('?','?flow_id=synthetic-id_42&');
  assert.equal(deviceEvent(JSON.stringify({...event,verification_uri_complete:withFlow})),withFlow);
  assert.ok(consentArgs('feishu',withFlow));
  for(const bad of [withFlow+'&flow_id=again',link+'&flow_id=https%3A%2F%2Fexample.org',link+'&flow_id='])
    assert.equal(consentArgs('feishu',bad),undefined);
  assert.deepEqual(consentArgs('feishu',link),['--','--open-url=feishu://applink/client/web_url/open?mode=window&url='+encodeURIComponent(link)]);
  for(const wrong of [link.replace('accounts.','accounts.example.'),link.replace('https:','http:'),link.replace('/verify','/other'),
    link+'&user_code=OTHER',link+'&redirect_uri=x',link+'#private',link+'&access_token=test',link.replace('TEST-DEMO','TEST-OTHER')])
    assert.equal(deviceEvent(JSON.stringify({...event,verification_uri_complete:wrong})),undefined);
  assert.equal(deviceEvent(JSON.stringify({...event,event:'other'})),undefined);
  assert.equal(deviceEvent(link),undefined);
});
test('本人点选后才发起飞书个人授权，核验成功也不自动取数，识别列始终使用同一账号',async()=>{
  for(const scope of [required,required+' offline_access']){
    let status=notSignedIn(),logins=0,reads=0;
    const driver=readOnlyFeishu({env:{},loginUser:async(signal,link)=>{logins++;status=signedIn(scope)},
      call:async args=>{
        if(args[0]==='api'){reads++;assert.equal(args[4],'user');return {identity:'user',data:{items:[]}}}
        assert.equal(args[1],'status');return status;
      }});
    await assert.rejects(driver.verify());assert.equal(logins,0);
    assert.equal(await driver.connectUser(undefined,()=>{}),true);
    assert.equal(logins,1);assert.equal(reads,0);
    assert.equal(await driver.connectUser(undefined,()=>{}),true);assert.equal(logins,1);
    await driver.read(fields);assert.equal(reads,1);
    status=signedIn(scope,'changed');
    await assert.rejects(driver.read(records),/变更/);
    assert.equal(reads,1);
  }
});
test('个人登录拒绝额外业务权限、未核验结果、应用切换和取消后的迟到成功',async()=>{
  for(const after of [signedIn(required+' offline_access base:record:update'),signedIn(required+' im:message'),
    signedIn('base:record:retrieve'),{...signedIn(),verified:false},{...signedIn(),identity:'bot'},
    {...signedIn(),appId:'changed'},signedIn(required,''),notSignedIn()]){
    let status=notSignedIn();
    const client=readOnlyFeishu({env:{},call:async()=>status,loginUser:async()=>{status=after}});
    await assert.rejects(client.connectUser(undefined,()=>{}));
  }
  const controller=new AbortController();
  let logins=0;
  const client=readOnlyFeishu({env:{},call:async()=>notSignedIn(),loginUser:async()=>{logins++;controller.abort()}});
  await assert.rejects(client.connectUser(controller.signal,()=>{}),{name:'AbortError'});
  for(const config of [env,{OFZ_FEISHU_USER_OAUTH:'1'}]){
    const fixed=readOnlyFeishu({env:config,call:async()=>notSignedIn(),loginUser:async()=>{logins++}});
    await assert.rejects(fixed.connectUser(undefined,()=>{}));
  }
  assert.equal(logins,1);
});
test('飞书只在点选后打开官方授权页，回调校验本次状态和 PKCE，凭据只授权两项',async()=>{
  let opened;
  const link=new Promise(resolve=>opened=resolve);
  const flow=feishuConsent({id:'cli_ExampleClient',port:0,ttl:5000,scopes:feishuPermissions,onLink:opened});
  const url=new URL(await link),q=url.searchParams;
  assert.equal(url.origin,'https://accounts.feishu.cn');
  assert.equal(q.get('scope'),required);
  assert.equal(q.get('code_challenge_method'),'S256');
  assert.ok(!q.has('client_secret'));
  const redirect=q.get('redirect_uri');
  assert.equal(new URL(redirect).hostname,'127.0.0.1');
  assert.equal((await fetch(redirect+'?code=fake&state=wrong')).status,403);
  const resp=await fetch(redirect+'?code=only-example&state='+q.get('state'));
  assert.equal(resp.status,200);
  assert.doesNotMatch(await resp.text(),/only-example/);
  const result=await flow;
  assert.equal(result.code,'only-example');
  assert.equal(createHash('sha256').update(result.verifier).digest('base64url'),q.get('code_challenge'));
  const cancel=new AbortController();
  const next=feishuConsent({id:'cli_ExampleClient',signal:cancel.signal,port:0,ttl:5000,scopes:feishuPermissions,onLink:()=>cancel.abort()});
  await assert.rejects(next,/未完成/);
});
test('飞书用户授权拒绝超范围、持续访问或过期回执，不能退回默认机器人',async()=>{
  const config={OFZ_FEISHU_USER_OAUTH:'1',FEISHU_APP_ID:'cli_ExampleClient',FEISHU_APP_SECRET:'local-only'};
  for(const patch of [null,{scope:required+' offline_access'},{scope:required+' base:record:update'},{refresh_token:'fixture'},{expires_in:1}]){
    const requests=[];
    const client=readOnlyFeishu({env:config,consent:async()=>({code:'fixture',verifier:'abc',redirect:'http://127.0.0.1:17562/oauth/feishu'}),
      fetcher:async(url,o)=>{
        requests.push(new URL(url).pathname);
        if(url.includes('oauth/v3/token')){
          assert.equal(o.body.get('grant_type'),'authorization_code');assert.equal(o.body.get('code_verifier'),'abc');
          return payload({...token,...patch});
        }
        assert.equal(o.headers.Authorization,'Bearer fixture-only');
        return payload({code:0,data:{items:[],has_more:false}});
      }});
    await assert.rejects(client.read(fields),/先点击/);
    assert.equal(requests.length,0);
    if(patch){
      await assert.rejects(client.verify(undefined,()=>{}),/只读/);
      await assert.rejects(client.read(fields),/先点击/);
      assert.deepEqual(requests,['/oauth/v3/token']);
    }else{
      assert.equal(await client.verify(undefined,()=>{}),true);
      assert.equal((await client.read(fields)).identity,'user');
      assert.deepEqual(requests,['/oauth/v3/token',target+'/fields']);
    }
  }
});
test('打开浏览器及调用官方工具时只传系统环境，不转交应用凭据',t=>{
  for(const key of [...Object.keys(env),'FEISHU_BASE_URL','NODE_OPTIONS']){
    const old=process.env[key];
    t.after(()=>{if(old===undefined)delete process.env[key];else process.env[key]=old});
    process.env[key]='fixture-only';
    assert.equal(Object.hasOwn(childEnvironment(),key),false);
  }
});
test('飞书只读凭据失败只给出可操作的固定原因，未请求表格且不回显平台原文',async()=>{
  for(const [code,kind] of [[20002,'appCredentials'],[20048,'appCredentials'],[20130,'appCredentials'],[20140,'appCredentials'],
    [20009,'appDisabled'],[20069,'appDisabled'],[20068,'appScopes'],[20050,undefined],[0,undefined]]){
    let n=0;
    const client=readOnlyFeishu({env,fetcher:async()=>{
      n++;
      return new Response(JSON.stringify({...token,code,error_description:'fixture-secret'}),{status:400});
    }});
    await assert.rejects(client.read(fields),e=>e.kind===kind&&!/fixture/.test(e.message+JSON.stringify(e)));
    assert.equal(n,1);
  }
});
function cli({status=identity(),app=list(),replace}={}){
  const calls=[];
  const driver=readOnlyFeishu({env:{},call:async args=>{
    calls.push(args);
    if(args[1]==='status')return status;
    if(args[1]==='scopes')return app;
    if(args[0]==='api'){replace?.(status);return {code:0,data:{items:[],has_more:false}}}
    throw Error('unexpected action');
  }});
  return {driver,calls};
}

test('飞书权限模板只含两项应用读取权限，无用户授权',async()=>{
  assert.deepEqual(JSON.parse(await readFile(new URL('./飞书只读权限.json',import.meta.url),'utf8')),
    {scopes:{tenant:required.split(' '),user:[]}});
  assert.equal(exactReadScopes('base:record:retrieve base:field:read'),true);
  for(const value of [null,required+' offline_access',required+' base:record:update','base:field:read',required+' base:field:read',true])
    assert.equal(exactReadScopes(value),false);
});

for(const extra of ['base:record:update','base:record:create','base:record:delete','base:field:delete','base:view:write_only',
  'base:role:update','base:app:copy','docs:document.media:upload','search:docs:read','offline_access','unknown:permission']){
  test('飞书遇到范围外权限立即停止 '+extra,async()=>{
    for(const policy of [{status:identity(required+' '+extra)},{app:list([extra])}]){
      const {driver,calls}=cli(policy);
      await assert.rejects(driver.verify(),/只读/);
      await assert.rejects(driver.read(fields),/只读/);
      assert.equal(calls.some(a=>a[0]==='api'||a[1]==='login'),false);
    }
    let n=0;
    const scoped=readOnlyFeishu({env,fetcher:async()=>{n++;return payload({...token,scope:required+' '+extra})}});
    await assert.rejects(scoped.read(fields),/只读/);assert.equal(n,1);
  });
}

test('拒绝无用户、默认机器人、身份或应用切换以及不明确授权',async()=>{
  for(const status of [{...identity(),identity:'bot'},{...identity(),brand:'lark'},identity(''),{...identity(),identities:{}}]){
    const {driver,calls}=cli({status});
    await assert.rejects(driver.verify());
    assert.deepEqual(calls,[['auth','status','--json']]);
  }
  for(const app of [{...list(),appId:'other'},{...list(),scopes:['unknown']},{...list(),count:58},{}]){
    const {driver,calls}=cli({app});await assert.rejects(driver.read(records));
    assert.equal(calls.some(a=>a[0]==='api'),false);
  }
  const {driver}=cli({replace:s=>s.identities.user.scope+=' base:record:delete'});
  await assert.rejects(driver.read(fields),/只读/);
});

test('CLI 直接检查和实时读表都不启动登录，失败时不切换身份',async()=>{
  const {driver,calls}=cli();
  assert.equal(await driver.verify(),true);
  await driver.read(fields);await driver.read(records);
  assert.equal(calls.filter(a=>a[0]==='api').length,2);
  assert.ok(calls.every(a=>['status','scopes','GET','POST'].includes(a[1])));
  await assert.rejects(async()=>runProcess(process.execPath,['--version'],{source:'feishu',login:true}),/通用智能体/);
  const absent=await localDriver({OFZ_FEISHU_READONLY_APP:'1'});
  assert.equal(absent.providers().feishu.installed,false);
  await assert.rejects(absent.login('feishu'),/只读/);
});

test('请求格式只能为查字段或查指定视图的明确列',async()=>{
  for(const a of [fields.with(1,'DELETE'),fields.with(2,target+'/records'),fields.with(4,'bot'),fields.with(2,'https://else.invalid/fields'),
    fields.with(8,'{"page_size":100,"foo":1}'),[...records,'--force'],records.with(1,'PUT'),records.with(2,target+'/records/batch_update'),
    records.with(10,'{}'),records.with(10,records[10].replace('false','true')),records.with(10,records[10].replace('vewA','')),
    records.with(10,records[10].replace('["款号","尺码"]','[]'))]){
    assert.throws(()=>parseRead(a),/未发出/);
  }
  assert.equal(parseRead(fields).method,'GET');assert.equal(parseRead(records).method,'POST');
});

test('应用只读令牌未核实、过期、超时或服务返回异常时不请求表格',async()=>{
  for(const patch of [{scope:undefined},{expires_in:0},{token_type:'unknown'},{code:100},{scope:'base:record:retrieve'},{access_token:''}]){
    let n=0;
    const driver=readOnlyFeishu({env,fetcher:async()=>{n++;return payload({...token,...patch})}});
    await assert.rejects(driver.read(fields));assert.equal(n,1);
  }
  let now=0,n=0;
  const driver=readOnlyFeishu({env,clock:()=>now,fetcher:async()=>{
    n++;return payload(n===1?token:{...token,scope:required+' base:record:update'});
  }});
  await driver.verify();await driver.verify();assert.equal(n,1);
  now=901000;await assert.rejects(driver.read(records));assert.equal(n,2);
  const abort=new AbortController();abort.abort();await assert.rejects(driver.read(fields,abort.signal));assert.equal(n,2);
});

test('模拟企业只读应用从指定视图分页到本机 Excel，无云端导出或写入',async t=>{
  const root=await mkdtemp(join(tmpdir(),'ofz-feishu-readonly-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const {driver:fake,input}=exercise(),requests=[];
  input.tables=input.tables.slice(0,1);
  const raw=readOnlyFeishu({env,call:()=>assert.fail('应用模式不应调用其他身份'),fetcher:async (url,options)=>{
    const u=new URL(url);assert.equal(options.redirect,'error');requests.push(u.pathname);
    if(u.origin==='https://accounts.feishu.cn'){
      assert.equal(u.pathname,'/oauth/v3/token');assert.equal(options.body.get('scope'),required);
      assert.equal(options.body.get('grant_type'),'client_credentials');return payload(token);
    }
    assert.equal(u.origin,'https://open.feishu.cn');assert.equal(options.headers.Authorization,'Bearer fixture-only');
    assert.ok([target+'/fields',target+'/records/search'].includes(u.pathname));
    const args=['api',options.method,u.pathname,'--as','user','--format','json','--params',JSON.stringify(Object.fromEntries(u.searchParams))];
    if(options.body){
      assert.equal(JSON.parse(options.body).view_id,'vewA');
      assert.deepEqual(JSON.parse(options.body).field_names.slice().sort(),['款号','SKU编码','颜色','尺码'].sort());
      args.push('--data',options.body);
    }
    return payload(await fake.read('feishu',args));
  }});
  const driver={read:(source,args,signal)=>raw.read(args,signal)};
  const plan=await prepare(input,driver);
  assert.deepEqual(requests,['/oauth/v3/token',target+'/fields']);
  const {folder}=await receive(plan,{confirm:true,id:plan.id,remember:false,maps:plan.tables.map(t=>t.proposed)},driver,{root,day:'2026-09-30',demo:true});
  assert.equal(requests.filter(p=>p.endsWith('/records/search')).length,2);
  const files=await readdir(folder,{recursive:true});
  assert.ok(files.some(f=>f.endsWith('.xlsx')));
  for(const item of files.filter(f=>/\.(json|jsonl|csv|txt|html)$/.test(f))){
    assert.doesNotMatch(await readFile(join(folder,item),'utf8'),/fixture-only|fixture-secret|fixture-app/);
  }
});
