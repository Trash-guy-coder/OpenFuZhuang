import test from 'node:test';
import assert from 'node:assert/strict';
import {studio as st,unzip,XLSX} from '../node.mjs';
const sample='款号,开发号,版次,评审时间,结果,已确认语音转写,波段\n001,D1,V1,20260901,未过,肩线宽,早秋\n001,D1,V2,20260903,通过,这里更合适,早秋\n,D2,V1,20260904,不过,与上一波重复,早秋\n,D3,V1,20260906,暂缓,,冬一\n,D4,V1,20260908,没说清,不能统计,冬一';
test('独立设计表也能回看波段决策，未过、无款号、未说明保留且分母只算可用评审',async()=>{
  const parts=await st.loadBatch([{name:'设计评审.csv',bytes:Buffer.from(sample)}]);
  const r=st.clean(parts,st.defaults(parts),{day:'2026-09-30',scope:'A'});
  assert.equal(r.stats.ok,4);
  assert.equal(r.review.total,4);
  assert.equal(r.review.missing,1);
  assert.equal(r.review.development,2);
  assert.equal(r.review.groups.find(g=>g.波段==='早秋'&&g.结果==='不通过').条数,2);
  const files=unzip(await st.bundle(r,'common'));
  const obj=JSON.parse(Buffer.from(files['评审回顾.json']).toString());
  assert.equal(obj.有效评审,4);
  assert.equal(obj.分组.length,3);
  assert.doesNotMatch(JSON.stringify(obj),/不能统计/);
  assert.match(JSON.stringify(obj),/肩线宽/);
  const book=XLSX.read(files['核对与标准表.xlsx']);
  assert.equal(book.Sheets['评审回顾']['!ref'].split(':')[1].slice(1),'5');
});
test('独立核对记录能追溯修正前后的值，不把隔离或排除项写进修改明细',async()=>{
  const parts=await st.loadBatch([{name:'设计评审.csv',bytes:Buffer.from(sample)}]);
  const opts={day:'2026-09-30',scope:'A',edits:{
    'F01S01-2':{set:{原因:'肩线偏宽'},reason:st.reasons[0]},'F01S01-3':{set:{原因:'排除隐私样例'},reason:st.reasons[3],skip:true}}};
  const r=st.clean(parts,st.defaults(parts),opts);
  const files=unzip(await st.bundle(r,'common'));
  const txt=Buffer.from(files['逐行核对.jsonl']).toString();
  const logs=txt.trim().split('\n').map(JSON.parse);
  assert.equal(logs[0].修正[0].原值,'肩线宽');assert.equal(logs[0].修正[0].新值,'肩线偏宽');
  assert.doesNotMatch(txt,/排除隐私样例|这里更合适|不能统计/);
});
