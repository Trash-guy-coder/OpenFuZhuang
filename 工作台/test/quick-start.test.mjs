import {test} from 'node:test';
import assert from 'node:assert/strict';
import {canPreviewDirectly,nextPreviewStep} from '../quick-start.js';

const table={B02:{id:'B02',zone:'common'},D05:{id:'D05',zone:'common'}};
const source={id:'A',labels:['款号','SKU编码','颜色','尺码'],choices:[{n:1}],rows:2,errors:[],tagColumns:[],anchors:[]};
const plan={table:'B02',use:true,header:0,map:{款号:0,SKU编码:1,颜色:2,尺码:3},photos:{},amb:[]};
const eligible=(s={},p={},t={},m={})=>canPreviewDirectly([{...source,...s}],{A:{...plan,...p}},
  {...table,B02:{...table.B02,...t}},m);

test('普通业务表只省略逐列确认，明确的款图列和角色列计入覆盖范围',()=>{
  assert.ok(eligible());
  assert.ok(eligible({labels:[...source.labels,'款式角色'],tagColumns:[{i:4}]}));
  assert.ok(eligible({labels:[...source.labels,'平铺图'],anchors:[4],pictures:1},{photos:{4:'平铺图'}}));
  assert.ok(!eligible({labels:[...source.labels,'平铺图'],anchors:[3],pictures:1},{photos:{4:'平铺图'}}));
  assert.ok(!eligible({labels:['款号']},{table:'D05',map:{款号:0}}));
  assert.ok(eligible({labels:['款号']},{table:'D05',map:{款号:0}},{},{count:1}));
});

test('任何一张表存在待定、跳过、未知、受限或上游来源都需先核对',()=>{
  for(const s of [{errors:['待选']},{locked:true},{derived:{}},{labels:['货号',...source.labels.slice(1)]},
    {labels:[...source.labels,'手机']},{labels:['',...source.labels.slice(1)]},{choices:[{n:2}]},
    {scope:'另一家'},{skipped:['隐藏表']},{merges:1},{pictures:1},{rows:0}])assert.ok(!eligible(s));
  for(const p of [{use:false},{confirm:true},{amb:['颜色']},{origin:'字段特征建议'},{aiUnavailable:true},
    {header:1},{fixed:{店铺:'Store1'}},{insight:[{}]},{map:{...plan.map,尺码:2}}])assert.ok(!eligible({},p));
  for(const t of [{zone:'finance'},{zone:'staff'},{zone:'ads'},{basis:'账户汇总'}])assert.ok(!eligible({},{},t));
  assert.ok(!eligible({},{},{},{ignored:1}));
  assert.ok(!canPreviewDirectly([source,{...source,id:'B',errors:['待选']}],{A:plan,B:plan},table,{}));
  assert.ok(!canPreviewDirectly([],{},{},{}));
});

test('试算后仍核对待核行、未配款、图片问题及不可直接交付的记录',()=>{
  const ok={stats:{ok:6},binding:{unbound:0}};
  assert.equal(nextPreviewStep(ok),4);
  assert.equal(nextPreviewStep({...ok,stats:{ok:6,dupe:1}}),4);
  assert.equal(nextPreviewStep({...ok,photos:{stats:{missing:2},issues:[{},{}]}}),4);
  assert.equal(nextPreviewStep({...ok,photos:{stats:{missing:1},issues:[{},{}]}}),3);
  assert.equal(nextPreviewStep({...ok,photos:{stats:{missing:1,unmatched:1},issues:[{}]}}),3);
  for(const x of [{stats:{hold:1,ok:5}},{stats:{ok:0}},{stats:{ok:1,skip:2}},{binding:{unbound:1}},
    {photos:{issues:[{}]}},{photos:{stats:{review:1}}},{photos:{unassigned:1}}])
    assert.equal(nextPreviewStep({...ok,...x}),3);
});
