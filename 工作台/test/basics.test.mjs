import test from 'node:test';
import assert from 'node:assert/strict';
import { studio, loadBatch, defaults, workbook, unzip } from '../node.mjs';

const options = {scope:'Demo', day:'2026-11-10'};
const sample = async (...texts) => {
  const parts = await loadBatch(texts.map((text,i)=>({name:'表'+(i+1)+'.csv',bytes:Buffer.from(text)})));
  return studio.clean(parts,defaults(parts),options);
};
const sku = '款式编码,商品编码,颜色,尺码\n';
const review = '款号,开发号,版次,评审时间,结果,原因\n';
test('同码冲突两边都停，原文相同才折叠，行数守恒',async()=>{
  const r=await sample(sku+'AA-1,001,黑,S\nAA-1,001,蓝,S\nAA1,002,黑,M\nAA1,002,黑,M\nAA1,003,黑,L');
  assert.deepEqual(r.rows.map(x=>x.status),['hold','hold','ok','dupe','ok']);
  assert.equal(r.rows[2].values.SKU编码,'002');
  assert.equal(r.stats.read,5);
  assert.equal(r.stats.dupe,1);
});
test('两条评审不与四个 SKU 相乘，保留未过及仅开发号，未知原因不填',async()=>{
  const r=await sample(sku+'001,1,黑,S\n001,2,蓝,S\n001,3,黑,M\n001,4,蓝,M',
    review+'001,K2,V1,2026/09/03 08:12,未过,肩宽\n001,K2,V2,2026/09/04,过,收窄\n,K3,V1,2026/09/05,暂缓,');
  assert.equal(r.stats.ok,7);
  assert.equal(r.cards.length,1);
  assert.equal(r.cards[0].评审.length,2);
  assert.equal(r.cards[0].色码.length,4);
  assert.equal(r.rows[4].values.结果,'不通过');
  assert.equal(r.rows[6].values.原因,null);
});
test('同一主键下逗号位置不同的两行不可当成重复',async()=>{
  const r=await sample(sku+'A,012,"蓝,浅",L\nA,012,蓝,"浅,L"');
  assert.equal(r.stats.hold,2);
});
test('可疑个人内容和公式原文不得回显或写入导出包',async()=>{
  const r=await sample(review+'001,,V1,2026-09-03,过,联系13800000000\n001,,V2,2026-09-04,过,=HYPERLINK(A1)');
  assert.equal(r.stats.hold,2);
  assert.doesNotMatch(JSON.stringify(r),/13800000000|HYPERLINK/);
  const files=unzip(await studio.bundle(r,'common'));
  assert.doesNotMatch(Object.values(files).map(b=>Buffer.from(b).toString()).join(''),/13800000000|HYPERLINK/);
});
test('Excel 数字编号不能冒充原始文本，表格里的公式不能使用缓存值',async()=>{
  const bytes=workbook({'色码':[['款号','SKU编码','颜色','尺码'],['A',123,'黑','L'],['A','00012','黑','XL'],['A',{t:'n',f:'1+1',v:2},'红','L']]});
  const p=await loadBatch([{name:'测试.xlsx',bytes}]);
  const r=studio.clean(p,defaults(p),options);
  assert.deepEqual(r.rows.map(x=>x.status),['hold','ok','hold']);
  assert.equal(r.rows[1].values.SKU编码,'00012');
});
