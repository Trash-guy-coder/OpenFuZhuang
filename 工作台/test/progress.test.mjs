import test from 'node:test';
import assert from 'node:assert/strict';
import {studio as st} from '../node.mjs';
const cols='款号,SKU编码,颜色,尺码\n';
const raw=cols+'0109,A,黑,L\n0109,B,白,\n0109,C,青,M';
const finance='主体代号,渠道,期间,款号,版次,统计口径,净收入,成本,渠道费\nA,天猫,9月,0109,01,结算,546,84.10,10';
const opts={scope:'Brand',day:'2026-10-20'};
const edits={
  'F01S01-3':{set:{尺码:'XL'},reason:'已由部门确认'},
  'F02S01-2':{set:{成本:'147.93'},reason:'已核对原表'}
};
async function get(text=raw,extra={}){
  const parts=await st.loadBatch([text,finance].map(x=>({name:'表.csv',bytes:Buffer.from(x)})));
  return st.clean(parts,st.defaults(parts),{...opts,...extra});
}
test('按分区暂存和恢复，记录改动，不能交叉带出原表或其他区修正',async()=>{
  const r=await get(raw,{edits});
  const file=await st.checkpoint(r,{edits,rules:[]},'common');
  assert.doesNotMatch(JSON.stringify(file),/147\.93|84\.10|0109|天猫|F02S01/);
  const previous=await get();
  const restored=await st.restore(previous,{edits:{},rules:[]},file);
  assert.equal(restored.edits['F01S01-3'].set.尺码,'XL');
  assert.ok(!restored.edits['F02S01-2']);
  const after=await get(raw,restored);
  assert.equal(previous.stats.hold,1);assert.equal(after.stats.hold,0);
  const other=await st.checkpoint(r,{edits,rules:[]},'finance');
  assert.doesNotMatch(JSON.stringify(other),/XL|F01S01/);
  const combined=await st.restore(after,restored,other);
  assert.deepEqual(combined.edits,edits);
});
test('改过源表、错品牌、伪造行定位、无关字段与冲突的修正一律不重放',async()=>{
  const r=await get(raw,{edits});
  const data=await st.checkpoint(r,{edits,rules:[]},'common');
  const op={edits:{},rules:[]};
  await assert.rejects(()=>st.restore(r,op,{...data,other:'1'}));
  const changed=await get(raw.replace('黑','灰'));
  await assert.rejects(()=>st.restore(changed,op,data));
  await assert.rejects(()=>st.restore({...r,scope:'另一品牌'},op,data));
  await assert.rejects(()=>st.restore(r,op,{...data,edits:{'F02S01-2':edits['F02S01-2']}}));
  await assert.rejects(()=>st.restore(r,{...op,edits:{'F01S01-3':{...edits['F01S01-3'],set:{尺码:'L'}}}},data));
});
