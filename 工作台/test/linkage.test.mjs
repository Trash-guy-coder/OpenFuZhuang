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
