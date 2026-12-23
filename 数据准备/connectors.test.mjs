import test from 'node:test';
import assert from 'node:assert/strict';
import {collect,validate} from './collect.mjs';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
const db=JSON.parse(await readFile(new URL('./标准.json',import.meta.url),'utf8'));
const fields={款号:'款号',版次:'稿版',评审时间:'过稿时间',结果:'过稿结果',原因:'评审理由'};
const data={款号:'0007',稿版:'01',过稿时间:Date.parse('2026-09-01T06:00:00Z'),过稿结果:'通过',评审理由:'肩点准确'};
const common={scope:'TEST-A',report:'D01',fields};
const env={FEISHU_APP_ID:'abc',FEISHU_APP_SECRET:'mock-pass',FEISHU_BASE_URL:'https://unit.feishu.cn/base/fake?table=tblA&view=vewA',
DING_APP_KEY:'k',DING_APP_SECRET:'mock-pass',DING_BASE_ID:'base',DING_SHEET_ID:'sheet',DING_OPERATOR_ID:'op123',
WECOM_CORP_ID:'abc',WECOM_SECRET:'mock-pass',WECOM_DOC_ID:'doc-A',WECOM_SHEET_ID:'sh1',
JST_APP_KEY:'key',JST_APP_SECRET:'mock-pass',JST_ACCESS_TOKEN:'mock-token',KM_APP_KEY:'key',KM_APP_SECRET:'mock-pass',KM_SESSION:'mock-token',
WDT_SID:'demo',WDT_APP_KEY:'key',WDT_APP_SECRET:'mock-pass',TOP_APP_KEY:'key',TOP_APP_SECRET:'mock-pass',TOP_SESSION:'mock-token',
DOU_APP_KEY:'key',DOU_APP_SECRET:'mock-pass',DOU_ACCESS_TOKEN:'mock-token'};
function fake(...responses) {
  const seen=[];
  return Object.assign(async(url,options)=>{
    seen.push([new URL(url),options]);
    const item=responses.shift();
    return new Response(typeof item==='string'?item:JSON.stringify(item));
  },{seen});
}
const go=(config,mock)=>collect(config,{env,fetcher:mock});
const auth={code:0,access_token:'mock-token',scope:'base:record:retrieve'};
test('13 个中心清单覆盖所有 54 项，每份只推荐一个起点',()=>{
  assert.equal(db.departments.length,13);
  assert.deepEqual(db.departments.flatMap(g=>g.ids).sort(),db.sources.map(s=>s.id).sort());
});
test('三家办公表格读取同一批评审，标准列、时间与前导零一致',async()=>{
  const providers={
    feishu:fake(auth,{code:0,data:{has_more:false,items:[{record_id:'recA',fields:data}]}}),
    dingtalk:fake({accessToken:'mock-token'},{hasMore:false,records:[{id:'rr',fields:data}]}),
    wecom:fake({errcode:0,access_token:'mock-token'},{errcode:0,has_more:false,records:[{record_id:'r-a',values:{...data,款号:[{type:'text',text:'0007'}],过稿结果:[{id:'i',text:'通过'}]}}]})
  };
  for(const [source,m] of Object.entries(providers)){
    const x=await go({...common,source},m);
    assert.deepEqual(x.rows,[{款号:'0007',版次:'01',评审时间:'2026-09-01 14:00:00',结果:'通过',原因:'肩点准确'}]);
    assert.ok(!JSON.stringify(x).includes('mock-'));
    const [url,opts]=m.seen[1],payload=JSON.parse(opts.body);
    assert.deepEqual(payload.field_names||payload.field_titles||payload.fieldIdOrNames,Object.values(fields));
    assert.equal(opts.redirect,'error');
    assert.ok(/\/(search|list|get_records)$/.test(url.pathname));
  }
});

import {wdtSign} from './commerce.mjs';
import {mkdtemp,writeFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {save} from './collect.mjs';
const erp=(source,id='A01')=>({scope:'A1',source,report:'B02',ids:[id]});
const shop=(source,id)=>({scope:'A1',shop:'S1',source,report:'P01',ids:[id]});
const product={款号:'A01',SKU编码:'0001',颜色:'墨绿',尺码:'L'};
const rec={id:'ding1',fields:data};
test('聚水潭只查指定 SKU，快麦及旺店通按款，丢弃成本和采购链接',async()=>{
 const fakes=[
  [erp('jst','0001'),fake({code:0,data:{has_next:false,data_count:1,datas:[{i_id:'A01',sku_id:'0001',color:'墨绿',properties_value:'颜色:墨绿;尺码:L',cost_price:9988}]}}),'openapi.jushuitan.com'],
  [erp('km'),fake({success:true,itemSkus:[{skuOuterId:'0001',propertiesName:'颜色:墨绿;尺码:L',purchaseUrl:'https://example.invalid/secret'}]}),'gw.superboss.cc'],
  [erp('wdt'),fake({code:0,total_count:'1',goods_list:[{goods_no:'A01',spec_list:[{spec_no:'0001',spec_name:'尺码:L；颜色:墨绿',lowest_price:9988}]}]}),'api.wangdian.cn']
 ];
 for(const [c,f,host] of fakes){
   const x=await go(c,f);
   assert.deepEqual(x.rows,[product]);assert.equal(x.held.length,0);
   assert.doesNotMatch(JSON.stringify(x),/9988|secret|token|purchaseUrl/);
   const [url,o]=f.seen[0];assert.equal(url.hostname,host);assert.equal(o.redirect,'error');assert.equal(o.method,'POST');
   assert.ok(o.body.has('sign'));
   if(c.source==='jst')assert.equal(JSON.parse(o.body.get('biz')).sku_ids,'0001');
   if(c.source==='km')assert.equal(o.body.get('whetherReturnPurchase'),'0');
 }
});
test('旺店通官方示例请求可重现',()=>{
  const args={appkey:'test2-xx',page_no:'0',end_time:'2016-08-01 13:00:00',start_time:'2016-08-01 12:00:00',page_size:'40',sid:'test2',timestamp:'1470042310'};
  assert.equal(wdtSign(args,'12345'),'ad4e6fe037ea6e3ba4768317be9d1309');
});
test('规格没有标签时先核对。可复用确认过的 SKU 对照，原规格变更就停',async()=>{
 const api=spec=>fake({success:true,itemSkus:[{skuOuterId:'0001',propertiesName:spec}]});
 const c=erp('km'),x=await go(c,api('墨绿/L'));
 assert.equal(x.rows.length,0);assert.equal(x.held[0].原规格,'墨绿/L');
 c.specMap={'0001':{原规格:'墨绿/L',颜色:'墨绿',尺码:'L'}};
 assert.deepEqual((await go(c,api('墨绿/L'))).rows,[product]);
 await assert.rejects(go(c,api('白/S')),/停止沿用/);
});
test('淘宝和抖店保留超长数字 ID，商家码缺失时不猜',async()=>{
 const tid='12345678901234567890',sid='1234567890123456789';
 const t=fake('{"item_skus_get_response":{"skus":{"sku":[{"num_iid":'+tid+',"sku_id":'+sid+',"outer_id":"00001","price":99988}]}}}');
 const d=fake('{"code":10000,"data":{"product_id":'+tid+',"id":'+sid+',"code":"00001","open_user_id":"ignored","price":99988}}');
 for(const [c,f] of [[shop('taobao',tid),t],[shop('douyin',sid),d]]){
   const x=await go(c,f);
   assert.equal(x.rows[0].商品ID,tid);assert.equal(x.rows[0].平台SKU,sid);assert.equal(x.rows[0].商家编码,'00001');
   assert.doesNotMatch(JSON.stringify(x),/ignored|99988|mock-token|mock-pass/);
 }
 assert.equal(t.seen[0][1].body.get('method'),'taobao.item.skus.get');
 assert.equal(d.seen[0][0].searchParams.get('param_json'),'{"sku_id":'+sid+'}');
 const h=await go(shop('douyin',sid),fake({code:10000,data:{id:sid,product_id:tid}}));
 assert.equal(h.run.held,1);assert.equal(h.rows.length,0);
});
test('平台授权异常或非指定编号均停止',async()=>{
 for(const [config,response] of [
  [shop('taobao','123'),{error_response:{msg:'mock-pass'}}],
  [shop('douyin','123'),{code:10000,data:{id:'789'}}],
  [erp('km'),{success:false,itemSkus:[]}],
  [erp('jst','A'),{code:0,data:{has_next:false,data_count:1,datas:[{sku_id:'B'}]}}],
  [erp('wdt'),{code:0,total_count:6,goods_list:[]}]
 ])await assert.rejects(go(config,fake(response)),e=>!e.message.includes('mock-pass'));
});
test('逐页读取，下一页缺失、重复记录、超范围列都拒绝',async()=>{
 const ding={...common,source:'dingtalk'},wx={...common,source:'wecom'};
 const d={accessToken:'t'},p={records:[rec],hasMore:true,nextToken:'page2'};
 const q=fake(d,p,{records:[{...rec,id:'ding2',fields:{...data,稿版:'02'}}],hasMore:false});
 assert.equal((await go(ding,q)).rows.length,2);
 assert.equal(JSON.parse(q.seen[2][1].body).nextToken,'page2');
 const w=fake({errcode:0,access_token:'t'},{errcode:0,has_more:true,next:1,records:[{record_id:'w1',values:data}]},
   {errcode:0,has_more:false,records:[{record_id:'w2',values:{...data,稿版:'02'}}]});
 assert.equal((await go(wx,w)).rows.length,2);assert.equal(JSON.parse(w.seen[2][1].body).offset,1);
 assert.equal(w.seen[0][0].pathname,'/cgi-bin/gettoken');
 for(const f of [fake(d,p,p),fake(d,{...p,nextToken:''}),fake(d,{hasMore:false,records:[{...rec,fields:{...data,手机号:'x'}}]}),fake(d,{code:'unauthorized'})]){
  await assert.rejects(go(ding,f));
 }
 await assert.rejects(go(wx,fake({errcode:0,access_token:'t'},{errcode:40004,records:[],has_more:false})));
});
test('三种办公来源维持原有清单与平台对照，新增本机表不扩大权限',async()=>{
 for(const source of ['feishu','dingtalk','wecom'])for(const s of [...db.sources,db.sideTable]){
   const fields=Object.fromEntries([...s.required,...s.optional].map(k=>[k,k]));
   if(s.localOnly){
     assert.throws(()=>validate({source,report:s.id,scope:'BRAND',fields}),/本机文件/);
     continue;
   }
   const opts=['M03','L03'].includes(s.id)?{restricted:true}:{};
   assert.equal(validate({source,report:s.id,scope:'BRAND',fields,...opts}).id,s.id);
 }
 const f=fake();
 for(const c of [{...common,source:'dingtalk',fields:{...fields,原因:'收件人'}},{...common,source:'file',file:'../test.csv'},
  {...common,source:'wecom',url:'https://invalid.test'},{...common,source:'feishu',fields:{结果:'结果'}},
  {source:'wecom',scope:'A',report:'M03',fields:{}},{...erp('jst'),ids:[]},shop('douyin','1.002E+17')]){
  await assert.rejects(go(c,f));
 }
 assert.equal(f.seen.length,0);
});
test('仓库变更表头须重新确认，负库存单列待核，输出独立批次',async()=>{
 const folder=await mkdtemp(join(tmpdir(),'galaxy-in-'));
 const c={source:'file',scope:'WMS',report:'M01',file:'stock.csv',fields:{货主代号:'货主',仓代号:'仓库',SKU编码:'货号',快照时间:'快照时间',库存量:'库存量',单位:'单位'}};
 const raw='仓库,货主,货号,快照时间,库存量,单位\nM1,A,00123,2026-09-01 00:00,0,件\nM1,A,00124,2026-09-01 00:00,-1,件';
 await writeFile(join(folder,c.file),raw);
 const x=await collect(c,{folder});
 assert.equal(x.rows[0].库存量,'0');assert.equal(x.held.length,1);assert.match(x.held[0].原因,/负库存/);
 const p=await save(x,folder);assert.ok((await readdir(p)).includes('完成.json'));await assert.rejects(save(x,folder));
 await writeFile(join(folder,c.file),raw.replace('货号','商品ID'));await assert.rejects(collect(c,{folder}),/表头/);
});
test('重复评审主键全部暂留，有联系方式或公式停止',async()=>{
 const ding={...common,source:'dingtalk'};
 const x=await go(ding,fake({accessToken:'t'},{records:[rec,{...rec,id:'two'}],hasMore:false}));
 assert.equal(x.held.length,2);assert.equal(x.run.kept,0);
 for(const 原因 of ['13500000000','成本价 100','=HYPERLINK("x")']){
   await assert.rejects(go(ding,fake({accessToken:'t'},{records:[{...rec,fields:{...data,评审理由:原因}}],hasMore:false})));
 }
});
test('淘系和抖店日表各自保留来源口径，不能同时用固定值覆盖表内列',async()=>{
 for(const name of ['淘系','抖店']){
   const c=JSON.parse(await readFile(new URL('./示例/'+name+'商品日表.json',import.meta.url),'utf8'));
   const x=await collect(c,{folder:fileURLToPath(new URL('./示例/',import.meta.url))});
   assert.equal(x.rows[0].件数,'2');assert.equal(x.rows[0].金额,'398.00');
   assert.equal(x.rows[0].店铺,c.fixed.店铺);assert.equal(x.rows[0].统计口径,c.fixed.统计口径);
   assert.throws(()=>validate({...c,fixed:{...c.fixed,件数:'22'}}));
   assert.throws(()=>validate({...c,fields:{...c.fields,店铺:'店铺'}}));
 }
});

test('飞书、钉钉、企业微信模拟同场评审和采购改期。相同事件冲突仍要核对',async()=>{
  const mock=(source,rows)=>{
    const records=rows.map((fields,i)=>source==='feishu'?{record_id:'rec'+i,fields}:
      source==='dingtalk'?{id:'row'+i,fields}:{record_id:'r-'+i,values:fields});
    if(source==='feishu')return fake(auth,{code:0,data:{has_more:false,items:records}});
    if(source==='dingtalk')return fake({accessToken:'mock-token'},{hasMore:false,records});
    return fake({errcode:0,access_token:'mock-token'},{errcode:0,has_more:false,records});
  };
  for(const source of ['feishu','dingtalk','wecom']){
    const a={...data,阶段:'设计评审',岗位:'设计经理',编号:''};
    const b={...data,阶段:'商业评审',岗位:'商品负责人',过稿结果:'暂缓',评审理由:'等复核报价',编号:''};
    const config={...common,source,fields:{...fields,评审阶段:'阶段',评审岗位:'岗位',评审事件号:'编号'}};
    const reviews=await go(config,mock(source,[a,b]));
    assert.deepEqual(reviews.rows.map(x=>[x.评审阶段,x.结果]),[['设计评审','通过'],['商业评审','暂缓']],source);
    const conflict=await go(config,mock(source,[{...a,编号:'R1'},{...b,编号:'R1'}]));
    assert.equal(conflict.rows.length,0);
    const raw={采购单号:'PO1',行号:'1',交付批:'B1',供方代号:'F1',SKU编码:'K17M',订量:'50',单位:'件',交付节点:'合格入仓',预计日:'2026-09-15',修订序号:'1'};
    const plan={source,scope:common.scope,report:'S02.order',fields:Object.fromEntries(Object.keys(raw).map(k=>[k,k]))};
    const revisions=await go(plan,mock(source,[raw,{...raw,预计日:'2026-09-12',修订序号:'2'}]));
    assert.deepEqual(revisions.rows.map(x=>x.修订序号),['1','2'],source);
  }
});
