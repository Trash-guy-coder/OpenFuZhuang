import test from 'node:test';
import assert from 'node:assert/strict';
import {studio as st,loadBatch,defaults,unzip} from '../node.mjs';
const context={day:'2026-10-31',scope:'BrandA'};
const sku='款号,SKU编码,颜色,尺码\nA,001,黑,M\nA,002,黑,L\nB,003,红,M\nB,004,红,L';
const cross='来源,店铺,来源编号,款号,生效日,失效日\n电商罗盘,S1,535,A,2026-08-01,2026-09-01\n电商罗盘,S1,535,B,2026-09-01,\n电商罗盘,S2,535,A,2026-09-01,';
const prod='日期,商品ID,成交件数,成交金额(元)\n20260831,535,12,123.40\n20260901,535,13,124.50\n20260901,999,2,15.00';
async function data(...texts){return loadBatch(texts.map(t=>({name:'表.csv',bytes:Buffer.from(t)})))}
test('换款不换链接按平台、店铺和有效期衔接，跨日不串款，绝不按标题分摊',async()=>{
  const p=await data(sku,cross,prod),pl=defaults(p);
  pl.F03S01.fixed.店铺='S1';
  const r=st.clean(p,pl,context);
  assert.equal(r.stats.ok,10);
  assert.deepEqual(r.rows.slice(-3).map(row=>row.link?.款号),['A','B',undefined]);
  assert.equal(r.rows.at(-2).link.对照,'F02S01-3');
  assert.equal(r.cards[0].关联['compass-M02'].length,1);
  assert.equal(r.cards[1].关联['compass-M02'].length,1);
  assert.equal(r.rows.at(-1).notes.length>0,true);
  const files=unzip(await st.bundle(r,'common'));
  const lines=Buffer.from(files['标准记录.jsonl']).toString().trim().split('\n').map(JSON.parse);
  assert.equal(lines[7].配款.款号,'A');
  assert.equal(lines[8].记录.件数,'13');
  assert.equal(lines[8].记录.款号,undefined);
});
test('重叠区间与错误来源不参与配款，店铺对照冗余不自动参与归属',async()=>{
  const p=await data(sku,cross.replace('2026-09-01\n','2026-09-02\n'),prod),pl=defaults(p);
  pl.F03S01.fixed.店铺='S1';
  const r=st.clean(p,pl,context);
  assert.equal(r.stats.hold,2);
  assert.ok(r.rows.slice(-3).every(x=>!x.link));
});
test('仓库与采购按已核实 SKU 找款，投放和财务不进入普通款式证据',async()=>{
  const p=await data(sku,'仓代号,检验批,SKU编码,实退量,实检量,可复架量\nW,01,001,10,8,3',
    '主体代号,渠道,期间,款号,版次,统计口径,净收入,成本,渠道费\nBR,天猫,2026-09,A,1,结算,380,165,45');
  const r=st.clean(p,defaults(p),context);
  assert.equal(r.rows.at(-2).link.款号,'A');
  assert.ok(!r.rows.at(-1).link);
  assert.deepEqual(r.cards[0].关联.C03,['F02S01-2']);
  assert.ok(!JSON.stringify(r.cards).includes('M03'));
});
test('通过与未过原因分列时自动按非空列保留，互相矛盾或多值需要人复核',async()=>{
  const p=await data('款号,版次,评审时间,结果,通过原因,未过原因\nA,1,20260805,不过,,太宽\nA,2,20260806,通过,收窄后合适,\nB,1,20260807,通过,,太短\nB,2,20260808,通过,合适,太短\nB,3,20260809,暂缓,,');
  const pl=defaults(p);
  const r=st.clean(p,pl,context);
  assert.deepEqual(r.rows.map(x=>x.status),['ok','ok','hold','hold','ok']);
  assert.equal(r.rows[0].values.原因,'太宽');assert.equal(r.rows[1].values.原因,'收窄后合适');
  const rules=await st.recipe(p,pl,context);
  assert.deepEqual((await st.applyRecipe(p,defaults(p),rules,context.scope)).plans,pl);
});
test('私密提示出现在通过与未过任一列都要隔离，不能在行明细或标准记录露出',async()=>{
  const p=await data('款号,版次,评审时间,结果,通过原因,未过原因\nA,1,20260805,不过,13800000000,太宽');
  const r=st.clean(p,defaults(p),context);
  assert.equal(r.stats.hold,1);
  assert.ok(r.rows[0].frozen);
  assert.doesNotMatch(JSON.stringify(r),/13800000000/);
});
test('A1+A2: 06节四表复现——逐行核验 B02/M02/R02 可用，G02 色码冲突待核，配款率与色码校验分离',async()=>{
  const b02='款号,SKU编码,颜色,尺码\nK17,K17M,黑,M';
  const g02='计划期,款号,版次,需求件数,计划供给件数,渠道,颜色,尺码,SKU编码\n2026-09,K17,V1,60,60,天猫,红,L,K17M';
  const m02='店铺,业务日,商品代号,统计口径,件数,款号,SKU编码,观察日\nS1,2026-09-08,G1,净售,-2,K17,K17M,2026-09-09';
  const r02='门店代号,业务日,SKU编码,净销售件数\nS1,2026-09-08,K17M,-2';
  const p=await data(b02,g02,m02,r02),pl=defaults(p);
  const r=st.clean(p,pl,{scope:'ReviewLab',day:'2026-12-23'});
  const [rb,rg,rm,rr]=r.rows;
  assert.equal(rb.status,'ok');
  assert.equal(rg.status,'hold');
  assert.ok(rg.errors.some(e=>e.includes('颜色')&&e.includes('尺码')&&e.includes('F01S01-2')),rg.errors.join(';'));
  assert.deepEqual(rg.skuCheck,{state:'conflict',fields:['颜色','尺码'],master:'F01S01-2'});
  assert.equal(rm.status,'ok');assert.equal(rm.values.件数,'-2');assert.equal(rm.link?.款号,'K17');
  assert.equal(rm.skuCheck.state,'insufficient');
  assert.equal(rr.status,'ok');assert.equal(rr.values.净销售件数,'-2');assert.equal(rr.link?.款号,'K17');
  assert.equal(rr.skuCheck.state,'insufficient');
  assert.deepEqual({eligible:r.binding.eligible,bound:r.binding.bound,unbound:r.binding.unbound,blocked:r.binding.blocked,rate:r.binding.rate},
    {eligible:2,bound:2,unbound:0,blocked:0,rate:100});
  assert.deepEqual(r.binding.byTable,{M02:{eligible:1,bound:1,unbound:0},R02:{eligible:1,bound:1,unbound:0}});
  assert.deepEqual({verified:r.skuCheck.verified,conflict:r.skuCheck.conflict,insufficient:r.skuCheck.insufficient,notApplicable:r.skuCheck.notApplicable},
    {verified:0,conflict:1,insufficient:2,notApplicable:0});
  const files=unzip(await st.bundle(r,'common'));
  const std=Buffer.from(files['标准记录.jsonl']).toString().trim().split('\n').map(JSON.parse);
  assert.equal(std.length,3);
  assert.equal(std.find(x=>x.表==='M02').记录.件数,'-2');
  assert.equal(std.find(x=>x.表==='R02').记录.净销售件数,'-2');
  assert.ok(!std.some(x=>x.表==='G02'));
  const meta=JSON.parse(Buffer.from(files['批次.json']).toString());
  assert.equal(meta.skuCheck.conflict,1);assert.equal(meta.skuCheck.insufficient,2);
});
test('A1: G02 五种色码与款号矩阵、主档自冲突不波及无关款、品牌确认别名、跨批库校验及人工关联禁绕过',async()=>{
  const b02='款号,SKU编码,颜色,尺码\nK17,K17M,黑,M\nK99,K99S,白,S';
  const g02=[
    '计划期,款号,版次,需求件数,计划供给件数,渠道,颜色,尺码,SKU编码',
    '2026-09,K17,V1,60,60,天猫,黑,M,K17M',
    '2026-09,K17,V2,60,60,天猫,红,M,K17M',
    '2026-09,K17,V3,60,60,天猫,黑,L,K17M',
    '2026-09,K17,V4,60,60,天猫,红,L,K17M',
    '2026-09,K18,V5,60,60,天猫,黑,M,K17M',
    '2026-09,K17,V6,60,60,天猫,黑,M,K999'
  ].join('\n');
  const p=await data(b02,g02),r=st.clean(p,defaults(p),context);
  const gRows=r.rows.filter(x=>x.table==='G02');
  assert.equal(gRows[0].status,'ok');assert.equal(gRows[0].skuCheck.state,'verified');
  assert.equal(gRows[1].status,'hold');assert.deepEqual(gRows[1].skuCheck.fields,['颜色']);
  assert.equal(gRows[2].status,'hold');assert.deepEqual(gRows[2].skuCheck.fields,['尺码']);
  assert.equal(gRows[3].status,'hold');assert.deepEqual(gRows[3].skuCheck.fields,['颜色','尺码']);
  assert.equal(gRows[4].status,'hold');assert.ok(gRows[4].errors.some(e=>e.includes('款号')));
  assert.equal(gRows[5].status,'ok');assert.equal(gRows[5].skuCheck.state,'insufficient');
  // 主档自身冲突时不选首条或末条，且无关款 K99 保持通过
  const badB02='款号,SKU编码,颜色,尺码\nK17,K17M,黑,M\nK17,K17M,红,L\nK99,K99S,白,S';
  const g2='计划期,款号,版次,需求件数,计划供给件数,渠道,颜色,尺码,SKU编码\n2026-09,K17,V1,60,60,天猫,黑,M,K17M\n2026-09,K99,V1,30,30,天猫,白,S,K99S';
  const pBad=await data(badB02,g2),rBad=st.clean(pBad,defaults(pBad),context);
  const [gb1,gb2]=rBad.rows.filter(x=>x.table==='G02');
  assert.equal(gb1.status,'hold');assert.match(gb1.errors.join(''),/主档存在冲突/);
  assert.equal(gb2.status,'ok');assert.equal(gb2.skuCheck.state,'verified');
  // 品牌确认的颜色别名生效，未确认的近义色或去前导零绝不自动视为相同
  const gAlias='计划期,款号,版次,需求件数,计划供给件数,渠道,颜色,尺码,SKU编码\n2026-09,K17,V1,60,60,天猫,炭黑,M,K17M\n2026-09,K17,V2,60,60,天猫,黑色,M,K17M';
  const pAlias=await data(b02,gAlias);
  const rAlias=st.clean(pAlias,defaults(pAlias),{...context,rules:[{table:'B02',field:'颜色',from:'炭黑',to:'黑'}]});
  const [ga1,ga2]=rAlias.rows.filter(x=>x.table==='G02');
  assert.equal(ga1.status,'ok');assert.equal(ga1.skuCheck.state,'verified');
  assert.equal(ga2.status,'hold');assert.deepEqual(ga2.skuCheck.fields,['颜色']);
  const pZero=await data('款号,SKU编码,颜色,尺码\n001,S1,黑,M','计划期,款号,版次,需求件数,计划供给件数,渠道,颜色,尺码,SKU编码\n2026-09,1,V1,10,10,天猫,黑,M,S1');
  const rZero=st.clean(pZero,defaults(pZero),context);
  assert.equal(rZero.rows[1].status,'hold');assert.ok(rZero.rows[1].skuCheck.fields.includes('款号'));
  // 跨批主档（book）同样生效，且人工关联无法绕开色码硬冲突
  const p1=await data(b02),pl1=defaults(p1),r1=st.clean(p1,pl1,context);
  const book=st.registry.empty(context.scope);
  const ev=st.registry.buildEvent(book,r1,p1,pl1);
  st.registry.replay(book,ev);
  const pCross=await data('计划期,款号,版次,需求件数,计划供给件数,渠道,颜色,尺码,SKU编码\n2026-09,K17,V1,60,60,天猫,红,L,K17M');
  const rCross=st.clean(pCross,defaults(pCross),{...context,book,manualLinks:{'F01S01-2':{style:'K17',reason:'已核对原表'}}});
  assert.equal(rCross.rows[0].status,'hold');
  assert.equal(rCross.rows[0].link,undefined);
  assert.deepEqual(rCross.rows[0].skuCheck.fields,['颜色','尺码']);
});
