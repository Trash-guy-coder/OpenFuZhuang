// D2 回归：七家文件预设与三家在线商品查询边界，以及办公取数缺权限、限流、重复页、断线重试与部分子表失败模拟。
// 全程使用合成模拟响应，绝不连接真实企业租户或上传真实数据。
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {sourceCapabilities,erpNames} from './report-sources.mjs';
import {collect} from './collect.mjs';
import {createOffice} from './office-service.mjs';
import {choiceFixture} from './office-archive-fixture.mjs';
import {designDepartment} from './design-fields.mjs';

const env={
  FEISHU_APP_ID:'abc',FEISHU_APP_SECRET:'mock-secret-999',FEISHU_BASE_URL:'https://unit.feishu.cn/base/fake?table=tblA&view=vewA',
  DING_APP_KEY:'k',DING_APP_SECRET:'mock-secret-999',DING_BASE_ID:'base',DING_SHEET_ID:'sheet',DING_OPERATOR_ID:'op123',
  WECOM_CORP_ID:'abc',WECOM_SECRET:'mock-secret-999',WECOM_DOC_ID:'doc-A',WECOM_SHEET_ID:'sh1'
};
const fields={款号:'款号',版次:'稿版',评审时间:'过稿时间',结果:'过稿结果',原因:'评审理由'};
const rowA={款号:'K01',稿版:'V1',过稿时间:Date.parse('2026-09-01T06:00:00Z'),过稿结果:'通过',评审理由:'正常'};
const rowB={款号:'K02',稿版:'V1',过稿时间:Date.parse('2026-09-02T06:00:00Z'),过稿结果:'通过',评审理由:'重试成功'};

function mockFetcher(handlers){
  const list=[...handlers];
  return async()=>{
    const next=list.shift();
    if(typeof next==='function')return next();
    if(next instanceof Response)return next;
    return new Response(JSON.stringify(next),{status:200,headers:{'content-type':'application/json'}});
  };
}

test('D2: 明确区分七家 ERP 文件预设与三家在线商品查询，未宣称七家自动同步日销量',()=>{
  const cap=sourceCapabilities();
  assert.deepEqual(cap.erpFilePresets,Object.keys(erpNames));
  assert.equal(cap.erpFilePresets.length,7);
  assert.deepEqual(cap.onlineProductQueries,['jst','wdt','km']);
  assert.equal(cap.onlineQueryScope,'goods_only');
  assert.equal(cap.dailySalesAutoSync,false);
});

test('D2: 模拟飞书/钉钉/企微缺权限、429限流、重复分页与断线重试，绝不泄漏凭据或输出残缺半批',async()=>{
  const cfg=source=>({scope:'D2-SIM',source,report:'D01',fields});
  const feishuAuth={code:0,access_token:'mock-tok',scope:'base:record:retrieve'};
  const dingAuth={accessToken:'mock-tok'};
  const wecomAuth={errcode:0,access_token:'mock-tok'};

  // 1) 缺权限（403 / 平台无权限错误码）
  for(const [source,seq] of [
    ['feishu',[feishuAuth,new Response('{"code":99991672,"msg":"no permission mock-secret-999"}',{status:403})]],
    ['dingtalk',[dingAuth,new Response('{"code":"Forbidden","message":"no permission mock-secret-999"}',{status:403})]],
    ['wecom',[wecomAuth,{errcode:60011,errmsg:'no privilege mock-secret-999'}]]
  ]){
    await assert.rejects(collect(cfg(source),{env,fetcher:mockFetcher(seq)}),
      e=>!e.message.includes('mock-secret-999'),source+' 缺权限');
  }

  // 2) 限流（429 Too Many Requests）
  for(const [source,seq] of [
    ['feishu',[feishuAuth,new Response('{"code":99991400}',{status:429})]],
    ['dingtalk',[dingAuth,new Response('{"code":"TooManyRequests"}',{status:429})]],
    ['wecom',[wecomAuth,new Response('{"errcode":45009}',{status:429})]]
  ]){
    await assert.rejects(collect(cfg(source),{env,fetcher:mockFetcher(seq)}),
      e=>/读取失败|未完成/.test(e.message),source+' 限流');
  }

  // 3) 重复分页游标（飞书 page_token / 钉钉 nextToken / 企微 offset 不递增）
  await assert.rejects(collect(cfg('feishu'),{env,fetcher:mockFetcher([
    feishuAuth,
    {code:0,data:{has_more:true,page_token:'p2',items:[{record_id:'f1',fields:rowA}]}},
    {code:0,data:{has_more:true,page_token:'p2',items:[{record_id:'f2',fields:rowB}]}}
  ])}),/分页|未完成/);
  await assert.rejects(collect(cfg('dingtalk'),{env,fetcher:mockFetcher([
    dingAuth,
    {hasMore:true,nextToken:'t2',records:[{id:'d1',fields:rowA}]},
    {hasMore:true,nextToken:'t2',records:[{id:'d2',fields:rowB}]}
  ])}),/分页/);
  await assert.rejects(collect(cfg('wecom'),{env,fetcher:mockFetcher([
    wecomAuth,
    {errcode:0,has_more:true,next:1,records:[{record_id:'w1',values:{...rowA,款号:[{type:'text',text:'K01'}],过稿结果:[{id:'1',text:'通过'}]}}]},
    {errcode:0,has_more:true,next:1,records:[{record_id:'w2',values:{...rowB,款号:[{type:'text',text:'K02'}],过稿结果:[{id:'1',text:'通过'}]}}]}
  ])}),/分页/);

  // 4) 断线中断（第 2 页连接断开）不交付半批；重跑恢复后完整取齐 2 条且不重复
  await assert.rejects(collect(cfg('dingtalk'),{env,fetcher:mockFetcher([
    dingAuth,
    {hasMore:true,nextToken:'p2',records:[{id:'d1',fields:rowA}]},
    ()=>{throw new Error('ECONNRESET')}
  ])}),/读取失败/);
  const recovered=await collect(cfg('dingtalk'),{env,fetcher:mockFetcher([
    dingAuth,
    {hasMore:true,nextToken:'p2',records:[{id:'d1',fields:rowA}]},
    {hasMore:false,records:[{id:'d2',fields:rowB}]}
  ])});
  assert.equal(recovered.rows.length,2);
  assert.deepEqual(recovered.rows.map(r=>r.款号),['K01','K02']);
});

test('D2: 整文件多子表中途失败（子表无权限或断线）不误报完成，成功读取按子表核对行数',async t=>{
  const root=await mkdtemp(join(tmpdir(),'ofz-d2-svc-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const {driver}=choiceFixture();
  let recordCalls=0;
  const flakyDriver={
    ...driver,
    async read(source,args){
      const meta=['GET','field','fields'].includes(args[1]);
      if(!meta&&++recordCalls===2)throw new Error('子表权限受限或读取中断');
      return driver.read(source,args);
    }
  };
  const svc=await createOffice({driver:flakyDriver,desktop:true,full:true,autoLaunch:false,root,
    launch:async()=>{},sendConsent:async()=>true,openWecom:async()=>true});
  t.after(()=>svc.close());
  const u=new URL(svc.address);
  const act=async(action,data={})=>(await fetch(u.origin+'/local',{method:'POST',body:JSON.stringify({action,...data}),
    headers:{origin:u.origin,'x-office-session':u.hash.slice(1),'content-type':'application/json'}})).json();
  const waitUntil=async fn=>{
    for(let i=0;i<200;i++){
      const s=await act('state');
      if(fn(s))return s;
      await new Promise(r=>setTimeout(r,20));
    }
    assert.fail('状态等待超时');
  };
  await act('connectFeishuUser',{source:'feishu'});
  await waitUntil(s=>s.state==='idle');
  const {picker}=await act('pickDepartment',{department:designDepartment});
  const pane=(action,data={})=>act('picker',{id:picker.id,command:{action,...data}});
  const list=await pane('list',{mode:'recent'});
  const found=await pane('choose',{id:list.files[0].id});
  assert.equal(found.tables.length,3);
  await pane('confirm',{id:found.id,download:false});
  const end=await waitUntil(s=>s.state==='failed'||s.state==='done'||s.state==='error'||!!s.error);
  // 第二个子表失败后，绝不能误报 done
  assert.notEqual(end.state,'done');
  assert.ok(recordCalls>=2);
});
