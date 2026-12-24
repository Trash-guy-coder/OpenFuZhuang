// node --test 工作台/test/授权试读/checks.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {mkdtemp,rm,readdir,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {XLSX} from '../../node.mjs';
import {makeSheets,sources} from './trial.mjs';
import {createTrial,inactivity} from './session.mjs';
import {prepareKit,readKit,startTrial} from './main.mjs';
import {simulated,trialLinks,isData} from './fixtures.mjs';

const sheets=makeSheets('DEMOCKBOXS');
async function session(t,opts={}){
  const driver=opts.driver||simulated(opts.remote||sheets,{reverse:true});
  const app=await createTrial({sheets,driver,clock:opts.clock,platform:opts.platform});
  t.after(()=>app.close());
  const request=(action,body={})=>app.action({action,...body});
  const wait=async()=>{
    for(let i=0;i<100;i++){
      const state=await request('state');
      if(!['login','headers','reading','probe'].includes(state.stage))return state;
      await new Promise(ok=>setTimeout(ok,5));
    }
    throw Error('模拟试读超时');
  };
  const headers=async(source='feishu')=>{
    await request('headers',{source,...trialLinks[source],sheet:trialLinks[source].sheet||'',identity:true});
    return wait();
  };
  const read=async source=>{
    const p=await headers(source);
    assert.equal(p.stage,'ready',p.reason);
    await request('read',{id:p.preview.id,confirm:true});
    return wait();
  };
  return {app,driver,request,wait,headers,read};
}
test('独立试读表含 101 行和本批专用列名，重开可复用，不覆盖原目录',async t=>{
  const temp=await mkdtemp(join(tmpdir(),'ofz-trial-template-'));
  t.after(()=>rm(temp,{recursive:true,force:true}));
  const dir=join(temp,'单家试读');
  await prepareKit(dir,'dingtalk');
  await assert.rejects(prepareKit(dir,'dingtalk'),{code:'EEXIST'});
  assert.equal((await readdir(dir)).length,2);
  const book=(await readKit(dir)).dingtalk;
  assert.deepEqual(await readFile(join(dir,book.name)),Buffer.from(book.bytes));
  for(const sheet of Object.values(sheets)){
    const wb=XLSX.read(sheet.bytes,{type:'array'});
    const rows=XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{header:1,defval:''});
    assert.deepEqual(rows[0],sheet.columns);
    assert.equal(rows.length,102);
    assert.equal(sheet.columns.filter(c=>c.includes('试读')).length,1);
  }
});
test('三家不自动登录，确认后逐页读，顺序颠倒仍匹配。用户摘要不含源表位置或记录',async t=>{
  const {driver,read,request}=await session(t);
  assert.equal(driver.calls.length,0);
  for(const s of sources){
    const x=await read(s);
    assert.equal(x.stage,'done',x.reason);
    assert.equal(x.results[s].pages,2);
    assert.equal(x.results[s].read,101);
    assert.equal(x.results[s].login,'notRun');
    assert.equal(x.results[s].identityConfirmedByUser,true);
    assert.ok(x.results[s].identityConfirmedAt<=x.results[s].readApprovedAt);
    assert.ok(x.results[s].readApprovedAt<=x.results[s].matchedAt);
    assert.equal(driver.calls.filter(c=>c.source===s&&!c.data).length,2);
    assert.equal(driver.calls.filter(c=>c.source===s&&c.data).length,2);
  }
  const r=await request('summary');
  assert.equal(r.simulated,true);
  assert.deepEqual(r.combined,{read:303,kept:302,held:1,bound:201,unbound:0,styles:101,rolesImported:100,pending:1});
  assert.doesNotMatch(JSON.stringify(r),/Example101|DemoBase|s3_demo|DEMOCKBOXS|DemoRecord|OFZ101|https|SKU|preview|id"|address|credential|token|secret/i);
});
test('只选择一个平台，拒绝其他平台、假确认、扩展字段和未校验表地址',async t=>{
  const {driver,request,headers,read}=await session(t,{platform:'wecom'});
  assert.deepEqual(Object.keys((await request('state')).platforms),['wecom']);
  for(const action of ['login','download','probe']){
    assert.equal((await request(action,{source:'feishu'})).error,'request');
  }
  const input={source:'wecom',...trialLinks.wecom};
  assert.ok((await request('headers',{...input,identity:false})).error);
  assert.ok((await request('headers',{...input,identity:true,credential:'x'})).error);
  assert.ok((await request('read',{id:'x',confirm:true})).error);
  assert.equal(driver.calls.length,0);
  const plan=await headers('wecom');
  assert.equal((await request('read',{id:plan.preview.id,confirm:false})).error,'approval');
  assert.equal((await request('read',{id:plan.preview.id,confirm:true,source:'wecom'})).error,'approval');
  await request('cancel');
  assert.equal((await request('read',{id:plan.preview.id,confirm:true})).error,'approval');
  assert.ok(!driver.calls.some(c=>c.data));
  assert.equal((await read('wecom')).results.wecom.held,1);
});
test('旧批次、列被替换、过期、取消和重复确认都不会越过列名检查',async t=>{
  const bad=await session(t,{remote:makeSheets('CHANGEDONE')});
  for(const source of sources)assert.equal((await bad.headers(source)).reason,'wrongTable');
  assert.ok(!bad.driver.calls.some(c=>c.data));
  let now=0;
  const {driver,headers,request,wait}=await session(t,{clock:()=>now});
  const old=await headers();
  now=inactivity+1;
  assert.equal((await request('read',{id:old.preview.id,confirm:true})).reason,'expired');
  const p=await headers();
  const original=driver.read;
  driver.read=async(...args)=>{
    const r=await original(...args);
    if(r.data.items)r.data.items[2].field_id='different_id';
    return r;
  };
  await request('read',{id:p.preview.id,confirm:true});
  assert.equal((await wait()).reason,'changed');
  assert.equal((await request('read',{id:p.preview.id,confirm:true})).error,'approval');
  assert.ok(!driver.calls.some(c=>c.data));
});
test('少行、超量、漏页、验货异常行被改及编号冲突均不算通过',async t=>{
  for(const [mode,expected] of [['less','count'],['more','count'],['held','content'],['duplicate','content'],['cursor','pagination']]){
    const remote=makeSheets('DEMOCKBOXS'),raw=remote.wecom.rows;
    if(mode==='less')raw.pop();
    if(mode==='more')raw.push([...raw.at(-1)]);
    if(mode==='held')raw.at(-1)[5]=6;
    if(mode==='duplicate')raw[1]=[...raw[2]];
    const driver=simulated(remote),original=driver.read;
    if(mode==='cursor')driver.read=async(...a)=>{
      const r=await original(...a);if(r.has_more)delete r.next_cursor;
      return r;
    };
    const {read}=await session(t,{driver});
    const x=await read('wecom');
    assert.equal(x.reason,expected,mode);
    assert.equal(x.stage,'error');assert.equal(x.results.wecom.rows,'unconfirmed');
  }
});
test('相同行数但改动角色、时间、未通过理由或 SKU 均会拦截。失败后清除旧结果',async t=>{
  for(const [s,i,j] of [['feishu',1,4],['dingtalk',2,2],['dingtalk',3,5],['wecom',2,2]]){
    const remote=makeSheets('DEMOCKBOXS');
    const {read,request}=await session(t,{remote});
    assert.equal((await read(s)).stage,'done');
    remote[s].rows[i][j]='ChangedSample';
    const x=await read(s);
    assert.equal(x.stage,'error');
    assert.equal(x.results[s].matchedAt,undefined);
    assert.doesNotMatch(JSON.stringify(await request('summary')),/ChangedSample/);
  }
});
test('企微已有绑定不重绑，状态未知立即停止。登录完成与试读通过分开',async t=>{
  let calls=0;
  const driver=simulated(sheets);
  driver.login=async()=>{calls++};
  const {request,wait,headers}=await session(t,{driver});
  await request('login',{source:'wecom'});
  assert.equal((await wait()).reason,'alreadyBound');
  assert.equal(calls,0);
  driver.wecomStatus=async()=>{throw Error('never display a secret')};
  assert.equal((await headers('wecom')).reason,'wecomStatus');
  assert.equal(driver.calls.length,0);
  driver.wecomStatus=async()=>calls?'authorized':'unauthorized';
  await request('login',{source:'wecom'});
  const result=await wait();
  assert.equal(calls,1);
  assert.equal(result.results.wecom.login,'completed');
  assert.equal(result.results.wecom.rows,'untested');
});
test('模拟授权页面可以取消，摘要不含一次性链接，也不凭授权过程标记读表通过',async t=>{
  const driver=simulated(sheets);
  let release,started;
  const waiting=new Promise(r=>started=r);
  driver.login=async(s,signal,send)=>{
    send('https://accounts.feishu.cn/oauth/device?user_code=FICTIONAL_ONLY');
    await new Promise(r=>{release=r;started()});
  };
  const {request}=await session(t,{driver});
  await request('login',{source:'feishu'});
  await waiting;
  assert.ok((await request('state')).link);
  assert.doesNotMatch(JSON.stringify(await request('summary')),/FICTIONAL_ONLY|user_code|http/);
  const x=await request('cancel');release();
  assert.equal(x.link,'');
  assert.equal(x.results.feishu.rows,'untested');
  assert.equal(driver.calls.length,0);
});
test('复查只读原表列名。失败原因不明不能宣称已撤权，摘要不会回显平台错误',async t=>{
  const {read,request,wait,driver}=await session(t);
  await read('dingtalk');
  const count=driver.calls.length;
  const verify=async()=>{await request('probe',{source:'dingtalk',confirm:true});return wait()};
  assert.equal((await verify()).reason,'stillReadable');
  assert.deepEqual(driver.calls.slice(count),[{source:'dingtalk',data:false}]);
  driver.read=async()=>{throw Error('private address https://not-to-show.invalid')};
  const x=await verify();
  assert.equal(x.reason,'probeUnknown');
  assert.equal(x.results.dingtalk.permission,'inconclusive');
  assert.doesNotMatch(JSON.stringify(x),/not-to-show/);
});
test('用户在分页时取消，不处理后续页、不交付模拟通过记录',async t=>{
  const driver=simulated(sheets),orig=driver.read;
  let release,start;
  const started=new Promise(r=>start=r);
  driver.read=async(s,a,signal)=>{
    if(isData(a))await new Promise(resolve=>{release=resolve;start()});
    return orig(s,a,signal);
  };
  const {headers,request}=await session(t,{driver});
  const p=await headers();
  await request('read',{id:p.preview.id,confirm:true});
  await started;
  await request('cancel');release();
  await new Promise(ok=>setTimeout(ok,10));
  const r=await request('summary');
  assert.equal(r.stage,'idle');assert.equal(r.results.feishu.rows,'untested');
  assert.equal(r.combined,null);
});
test('本机页面拒绝无准入码、其他来源和非本页操作。拒绝输出表格原件',async t=>{
  const app=await startTrial({sheets,driver:simulated(sheets),autoLaunch:false,platform:'feishu'});
  t.after(()=>app.close());
  const u=new URL(app.address);
  const call=(o,token=u.hash.slice(1),origin=u.origin)=>fetch(u.origin+'/local',{method:'POST',body:JSON.stringify(o),
    headers:{'content-type':'application/json',origin,'x-office-session':token}});
  assert.equal((await call({action:'state'},'')).status,403);
  assert.equal((await call({action:'state'},u.hash.slice(1),'https://example.invalid')).status,403);
  assert.equal((await (await call({action:'workbook'})).json()).error,'request');
  const ready=await (await call({action:'state'})).json();
  assert.equal(ready.simulated,true);
  assert.deepEqual(Object.keys(ready.platforms),['feishu']);
  assert.equal((await fetch(u.origin+'/trial.mjs')).status,403);
});
test('企业只读应用模式在试读页显示专用应用标识',async t=>{
  const driver=simulated(sheets);
  driver.providers=()=>({feishu:{installed:true,name:'飞书多维表格 · 企业只读应用',cli:'企业只读应用',install:'由企业管理员配置'}});
  const {request}=await session(t,{driver,platform:'feishu'});
  const state=await request('state');
  assert.equal(state.platforms.feishu.cli,'企业只读应用');
  assert.equal(state.platforms.feishu.name,'飞书多维表格 · 企业只读应用');
  assert.equal(state.simulated,true);
  assert.equal(state.results.feishu.mode,undefined);
});
test('独立传入的飞书应用配置在重新检测后仍生效，不泄露至摘要，也不自动联网',async t=>{
  const localEnv={OFZ_FEISHU_READONLY_APP:'1',FEISHU_APP_ID:'only-for-test',FEISHU_APP_SECRET:'only-for-test'};
  const app=await createTrial({sheets,localEnv,platform:'feishu'});
  t.after(()=>app.close());
  for(const action of ['state','detect','summary']){
    const info=await app.action({action});
    assert.equal(info.results.feishu.mode,'app');
    assert.equal(info.results.feishu.login,'untested');
    if(action!=='summary')assert.equal(info.platforms.feishu.cli,'企业只读应用');
    assert.doesNotMatch(JSON.stringify(info),/only-for-test|FEISHU_APP/);
  }
});
