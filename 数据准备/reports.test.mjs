import test from 'node:test';
import assert from 'node:assert/strict';
import {collect,validate} from './collect.mjs';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
const env={TOP_APP_KEY:'app',TOP_APP_SECRET:'mocksecret',TOP_SESSION:'mocksession',QC_ACCESS_TOKEN:'mocktoken',QC_ADVERTISER_ID:'1234567890123456789'};
const fixed=()=>Date.parse('2026-09-05T16:20:00Z');
const call=async(c,r)=>{let req;const x=await collect(c,{env,clock:fixed,fetcher:async(url,opts)=>{req={u:new URL(url),...opts};return new Response(typeof r==='string'?r:JSON.stringify(r))}});assert.doesNotMatch(JSON.stringify(x),/mocksecret|mocksession|mocktoken|1234567890123456789|unsafeextra/);assert.equal(req.redirect,'error');return [x,req]};
const cfg=(source,report)=>({scope:'BRAND',source,report,account:'TEST-A',...(source==='qianchuan'?{restricted:true}:{})});
test('生意参谋昨日整店，按北京时间，不把笔数写成件数',async()=>{
 const [x,r]=await call(cfg('sycm','A01'),{sycm_dashboard_offline_get_response:{result:{gmv_all:'102.50',item_pay_cnt:3,uv_all:37,more:'unsafeextra'}}});
 assert.equal(r.body.get('method'),'taobao.sycm.dashboard.offline.get');
 assert.equal(r.u.hostname,'eco.taobao.com');assert.equal(x.rows[0].业务日,'2026-09-05');assert.equal(x.rows[0].支付宝成交金额,'102.50');assert.equal(x.rows[0].成交笔数,'3');assert.equal(x.rows[0].件数,undefined);
});
test('千川全域单日聚合，金额分开，0 正常',async()=>{
 const [x,r]=await call(cfg('qianchuan','A02'),{code:0,data:{stat_cost:0,total_pay_order_count_for_roi2:2,total_pay_order_gmv_for_roi2:'90.50',total_pay_order_gmv_include_coupon_for_roi2:'96.00'}});
 assert.equal(r.u.searchParams.get('advertiser_id'),env.QC_ADVERTISER_ID);assert.equal(r.headers['Access-Token'],env.QC_ACCESS_TOKEN);assert.equal(r.u.searchParams.get('start_date'),'2026-09-05');assert.equal(r.u.searchParams.get('end_date'),'2026-09-05');
 assert.equal(x.rows[0].消耗,'0');assert.equal(x.rows[0].用户实付金额,'90.50');assert.equal(x.rows[0].整体成交金额,'96.00');
});

import {channelTools} from './reports.js';
import {createKit} from './core.js';
const db=JSON.parse(await readFile(new URL('./标准.json',import.meta.url),'utf8'));
const kit=createKit(db),io=channelTools(db,kit);
const folder=fileURLToPath(new URL('./示例/',import.meta.url));
const mat={...cfg('qianchuan','A03'),plan:'6123456789012345678',ids:['8123456789012345678'],type:'VIDEO'};
test('素材查询保留原始长 ID 和消耗原值，不擅自换算',async()=>{
 const [x,r]=await call(mat,'{"code":0,"data":{"material_info":[{"material_id":8123456789012345678,"metrics":{"show_cnt":63,"click_cnt":4,"stat_cost":12345}}]}}');
 assert.equal(x.rows[0].素材代号,mat.ids[0]);assert.equal(x.rows[0].消耗,undefined);assert.equal(x.rows[0].消耗原值,'12345');
 assert.equal(r.u.searchParams.get('filtering'),'{"material_type":"VIDEO","object_ids":[8123456789012345678]}');
 assert.equal(r.u.searchParams.get('ad_id'),mat.plan);
});
test('账号拒绝、指标缺失、返回其他素材或范围不完整时不出包',async()=>{
 for(const [c,r] of [[cfg('sycm','A01'),{error_response:{msg:'mocksecret'}}],[cfg('qianchuan','A02'),{code:0,data:{stat_cost:5}}],[mat,{code:0,data:{material_info:[]}}],[mat,{code:0,data:{material_info:[{material_id:2}]}}]]){
   await assert.rejects(call(c,r),e=>!e.message.includes('mocksecret'));
 }
});
test('凭证不写配置，未授权千川、罗盘接口猜测、日期不合法不能发请求',async()=>{
 const a=cfg('qianchuan','A02');let sent=0;
 for(const c of [{...a,restricted:false},{...a,date:'2026-02-29'},{...a,date:'2026-09-06'},{...mat,ids:['1.2E+18']},{...a,token:'abc'},cfg('compass','A01'),{...cfg('compass','M02'),file:'../a.csv'}, {...cfg('sycm','A01'),date:'2026-09-01'}]){
   await assert.rejects(collect(c,{env,clock:fixed,fetcher:()=>{sent++}}));
 }
 assert.equal(sent,0);
});
for(const name of ['sycm-M02','compass-M02','compass-L01','qianchuan-L03'])test('专用文件与离线预览一致 '+name,async()=>{
 const c=JSON.parse(await readFile(folder+name+'.json','utf8'));
 const raw=await readFile(folder+c.file,'utf8');
 const x=await collect(c,{folder,fetcher:()=>{throw Error('不应联网')}});
 assert.equal(x.run.held,0);assert.deepEqual(x.rows,io.parse(c,kit.parse(raw)).map(e=>e.values));
 if(name==='sycm-M02'){assert.equal(x.rows[0].金额,'1990.00');assert.equal(x.rows[0].商品代号,'0000123');assert.equal(x.rows[1].件数,'0')}
 if(name==='compass-M02')assert.equal(x.rows[0].商品代号,'7890123456789012345');
 if(name==='compass-L01'){assert.equal(x.rows[0].观看人数,'400');assert.equal(x.rows[0].观看人次,'521');assert.equal(x.rows[0].下播时间,'2026-09-06 01:10:00')}
});
test('人数与人次、笔数与件数不混用，字段漂移、额外敏感列停止',()=>{
 const c={...cfg('compass','M02'),file:'x.csv'};
 for(const head of ['日期,商品ID,成交订单数,成交金额','日期,商品ID,成交件数,成交金额,电话','日期,商品ID,成交件数,成交金额,成交金额(元)']){
  assert.throws(()=>io.parse(c,kit.parse(head+'\n2026-01-01,1,1,2')));
 }
 assert.throws(()=>validate({...c,columns:{件数:'成交订单数'}}));
 assert.throws(()=>io.parse({...c,report:'L01'},kit.parse('场次号,开播时间,观看人次,成交金额\n001,2026-01-01 01:00,1,2')));
});
test('重复记录两行都隔离，不相加；留空与零有区别，允许自定义原列名',()=>{
 const c={...cfg('compass','M02'),file:'x.csv',columns:{商品代号:'抖店商品编号'}};
 const a=io.parse(c,kit.parse('日期,抖店商品编号,成交件数,成交金额\n2026-09-04,1,2,12\n2026-09-04,1,2,11\n2026-09-04,2,2,--\n2026-09-04,3,0,0'));
 assert.deepEqual(a.map(x=>!!x.errors.length),[true,true,true,false]);
});

import {createMonitor} from './watch.mjs';
import {mkdtemp,writeFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
test('罗盘本地监测仅读指定文件，稳定后收一次，变更重取，拒绝接口',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'compass-demo-')),out=join(dir,'out');
 const c=JSON.parse(await readFile(folder+'compass-M02.json','utf8'));
 const body=await readFile(folder+c.file,'utf8');
 const tick=createMonitor(c,dir,out);
 assert.throws(()=>createMonitor(cfg('sycm','A01'),dir,out));
 await writeFile(join(dir,c.file),body);
 assert.equal(await tick(),'waiting');assert.equal((await tick()).kept,1);
 assert.equal(await tick(),'unchanged');
 await writeFile(join(dir,'other.csv'),body);
 assert.equal(await tick(),'unchanged');
 await writeFile(join(dir,c.file),body.replace('796.00','112.00'));
 assert.equal(await tick(),'waiting');assert.equal((await tick()).kept,1);
 assert.equal((await readdir(out)).length,2);
});
