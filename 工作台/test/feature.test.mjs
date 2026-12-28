import {readFileSync} from 'node:fs';
import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {studio as s,sha,unzip,XLSX} from '../node.mjs';
import {preselect} from '../agent-inference.mjs';
import {makeFeatureVision} from '../feature-vision.js';
import {makeFeatureStream} from '../feature-stream.js';
const t=s.tags,read=n=>readFileSync(new URL('../'+n,import.meta.url));
const raw=read('模型/款式特征.json'),reference=JSON.parse(raw);
const vision=makeFeatureVision(reference),model=vision.model;
const sample=read('示例/合图与多视角案例.xlsx');

const day='2026-12-21',scope='TEST';
async function run(role='',features='',book=undefined){
  const parts=await s.loadBatch([{name:'示例.xlsx',bytes:sample}, {name:'主表.csv',bytes:Buffer.from(
    '款号,SKU编码,颜色,尺码,款式角色,款式特征\nJK001,0001,白,L,'+role+','+features)}]);
  const plans=s.defaults(parts),job=await s.organize(parts,plans,{scope,day,book});
  assert.equal(job.result.cards.length,1);
  return {parts,plans,job,r:job.result,c:job.result.cards[0]};
}
function scores(values={}){
  return Object.fromEntries(Object.keys(reference.axes).map(k=>{
    const gap=values[k]??(k==='服装'?27:-12);
    return [k,{gap,support:gap>=6?9:gap>0?5:0}];
  }));
}
const pic=(hash,values,kind='平铺图')=>({hash,scores:scores(values),kind});
const suggestion={model,features:['基础款','图案款'],used:5};
function choice(c,keys,proposal=suggestion){
  const edits=new Map();
  for(const k of keys)t.update(c,edits,t.decide(c,t.current(c,edits),proposal,k));
  return edits;
}
test('视觉参照版本与锁一致，空白占位图和异常向量不分类',async()=>{
  assert.equal(await sha(raw),JSON.parse(read('模型/lock.json'))['款式特征.json']);
  assert.equal(model,'clip-style/1');
  assert.equal(vision.usable(new Uint8Array(224*224*4).fill(225)),false);
  assert.throws(()=>vision.measure(new Array(512).fill(0)));
  assert.throws(()=>vision.measure([1]));
  const positive=vision.measure(reference.axes.主图案[0][0]);
  assert(positive.主图案.gap>0);
});
test('多标签独立选择，图案、结构与肌理可共存；弱证据留空，刺绣特写不能单独定图案',()=>{
  const guess=(...x)=>vision.combine(x).features;
  assert.deepEqual(guess(pic('a',{主图案:30,结构:22,质感:26})),['图案款','质感款','结构款']);
  assert.deepEqual(guess(pic('b',{基础:24,条格:20})),['基础款','图案款']);
  const detail=pic('c',{局部绣花:31,主图案:55,质感:21},'设计细节图');
  const plain=pic('d',{基础:13});
  assert.deepEqual(guess(detail),[]);
  assert.deepEqual(guess(plain,detail),['基础款']);
  const weak=vision.combine([pic('e',{基础:2,主图案:2,结构:1,质感:5})]);
  assert.deepEqual(weak.features,[]);
  assert.match(weak.why,/整款依据不足/);
  assert.deepEqual(guess(pic('f',{服装:-5,主图案:40})),[]);
  assert.deepEqual(guess(pic('g',{质感:10}),pic('h',{肌理:16},'设计细节图')),['质感款']);
  assert.deepEqual(guess(plain,...[1,2,3,4].map(i=>pic('m'+i,{主图案:46},'模特上身多视角'))),[]);
  assert.equal(vision.combine([plain,plain,detail]).used,2);
});
test('只收本批已绑定清晰整款图；角色有值可单独核对特征，原标签、未知原文、候选与冲突均不自动改写',async()=>{
  const {c}=await run('利润款');
  assert.equal(t.inputs(c).length,5);
  assert(t.reviewable(c));
  for(const k of ['7','8','9','clear'])assert.equal(t.decide(c,t.base(c),suggestion,k).role,'利润款');
  for(const card of [(await run('动销款','结构款')).c,(await run('动销款','品牌另有分类')).c,
    {...c,图片状态:'待核'},{...c,图片:c.图片.slice(-2)},{...c,图片:c.图片.map(p=>({...p,宽:8}))},{...c,图片:[]}]){
    assert(!t.eligible(card));
    assert.equal(t.decide(card,t.base(card),suggestion,'confirm').review,undefined);
  }
  assert(!JSON.stringify((await run('动销款','品牌另有分类')).c).includes('品牌另有分类'));
});
test('未按空格禁止把预选写进正式字段。草稿恢复和确认后的人工修正均可追溯',async()=>{
  const {r,c}=await run();
  const draft=choice(c,['2','4','7']);
  assert.deepEqual(t.current(c,draft).review.draft,['基础款','结构款']);
  const f=t.file(r,draft,'JK001'),back=t.read(r,f);
  assert.deepEqual(back,draft);
  const before=t.apply(r,f).cards[0];
  assert.deepEqual(before.款式特征,[]);assert.equal(before.特征复核,undefined);assert.equal(before.款式角色,'引流款');
  assert.equal(t.featureCounts(r.cards,draft).only,1);
  t.update(c,back,t.decide(c,t.current(c,back),null,'confirm'));
  const after=t.apply(r,t.file(r,back)),a=after.cards[0];
  assert.deepEqual(a.款式特征,['基础款','结构款']);
  assert.equal(a.特征来源,'人工补标');
  assert.deepEqual(a.特征复核,{model,suggested:suggestion.features});
  assert.deepEqual(t.featureCounts(after.cards),{pending:0,only:0,verified:1,corrected:1});
  const zipped=unzip(await s.bundle(after,'common')),line=JSON.parse(Buffer.from(zipped['款式证据.jsonl']).toString());
  assert.deepEqual(line.特征复核,a.特征复核);
  const ws=XLSX.read(zipped['核对与标准表.xlsx'],{type:'array'}).Sheets.款式打标;
  assert.equal(ws.J2.v,'修正');assert.equal(ws.I2.v,'基础款、图案款');assert.equal(ws.B2.v,'基础款、结构款');
  assert.match(Buffer.from(zipped['款式打标.csv']).toString(),/"基础款、图案款","修正","clip-style\/1/);
  assert.deepEqual(c.款式特征,[]);
  assert.equal(choice(c,['confirm']).size,0);
});
test('只确认特征时角色不可改，拒绝多余字段、乱序标签、假模型、跨图套用及把草稿冒充成结果',async()=>{
  const {r,c}=await run('动销款');
  const edit=choice(c,['confirm']),data=t.file(r,edit),item=data.changes[0];
  assert.equal(t.apply(r,data).cards[0].角色来源,'原表');
  assert.equal(t.apply(r,data).cards[0].款式角色,'动销款');
  for(const patch of [{role:'引流款'},{role:''},{review:{...item.review,extra:true}},
      {review:{model:'未知',suggested:[]}},{review:{model,suggested:['结构款','基础款']}},
      {review:{model,suggested:['不存在']}},{review:{...item.review,draft:[]}}]){
    assert.throws(()=>t.read(r,{...data,changes:[{...item,...patch}]}));
  }
  assert.deepEqual(t.project({...c,图片:c.图片.slice(0,2)},edit).款式特征,[]);
  assert.equal(t.featureCounts(t.apply(r,t.file(r,choice(c,['1','2','confirm']))).cards).pending,0);
  const old=await run('利润款');
  assert.throws(()=>t.read(old.r,data));
});
test('不接受预选、主动留空和未决定分开保存，改图后不能沿用之前的留空决定',async()=>{
  const {c,r}=await run('利润款');
  const empty=choice(c,['empty'],null),canceled=choice(c,['1','2','confirm']);
  const from=v=>t.apply(r,t.file(r,v)).cards[0];
  assert.equal(t.matrix([from(empty)])[1][9],'留空');
  assert.equal(t.matrix([from(canceled)])[1][9],'取消');
  assert.deepEqual(t.featureCounts([c]),{pending:1,only:1,verified:0,corrected:0});
  assert.deepEqual(t.featureCounts([from(canceled)]),{pending:0,only:0,verified:1,corrected:1});
  assert.deepEqual(t.featureCounts([from(empty)]),{pending:0,only:0,verified:0,corrected:0});
  assert.deepEqual(t.read(r,t.file(r,empty)),empty);
  assert.equal(t.project({...c,图片:c.图片.slice(0,1)},empty).特征留空,undefined);
  assert.throws(()=>t.read(r,{...t.file(r,empty),changes:[{style:c.款号,role:c.款式角色,features:['图案款'],empty:true}]}));
  const change=choice(c,['empty','1'],null);
  assert.deepEqual(from(change).款式特征,['基础款']);
  assert.equal(from(change).特征留空,undefined);
  const saved=t.file(r,canceled);
  assert.deepEqual(t.read(r,saved),canceled);
  assert.deepEqual(from(canceled).款式特征,[]);
  assert.deepEqual(from(canceled).特征复核.suggested,['基础款','图案款']);
});
test('助手按整款做预算。部分大批次可延迟，指定全量后处理全部，未批准原图不另存',async()=>{
  const {c}=await run();
  const cards=Array.from({length:11},(_,i)=>({...c,款号:'S'+i,图片:c.图片.map((p,j)=>({...p,路径:i+'-'+j}))}));
  let loads=0;
  const job={result:{cards},sourcePicture:async id=>{
    loads++;const [i,j]=id.split('-').map(Number),p=cards[i].图片[j];
    return {hash:p.SHA256,style:cards[i].款号,view:p.角度};
  }};
  const m={available:()=>true,usage:{},picture:async()=>({scores:scores({基础:25})}),combine:vision.combine};
  const part=await preselect(job,m);
  assert.equal(loads,45);assert.equal(part.stats.analyzed,9);assert.equal(part.stats.deferred,2);
  assert.equal(part.proposals.size,9);assert.equal(part.prepared.size,0);
  const full=await preselect(job,m,{all:true});
  assert.equal(full.stats.deferred,0);assert.equal(full.stats.images,55);
  assert.equal(full.stats.suggested,11);assert(cards.every(c=>!c.款式角色&&!c.款式特征.length));
  const disabled=await preselect(job,m,{enabled:false});assert.equal(disabled.stats.images,0);
  const failure=await preselect(job,{...m,available:()=>false});
  assert.equal(failure.stats.failed,11);assert.equal(failure.stats.suggested,0);
});
test('跨小组聚合整款，图像摘要不符只隔离本款，其他款建议仍按原款号返回',async()=>{
  const {c}=await run('动销款'),groups=[];
  const cards=Array.from({length:5},(_,i)=>({...c,款号:'S'+i,图片:c.图片.map((p,j)=>({...p,路径:i+'-'+j,字节:1000}))}));
  const job={result:{cards},sourcePicture:async id=>{
    const [i,j]=id.split('-').map(Number),p=cards[i].图片[j];
    return {style:'S'+i,hash:id==='2-1'?'changed':p.SHA256,view:p.角度};
  }};
  const m={available:()=>true,usage:{},featureBatch:async items=>{
    groups.push(items.length);
    return items.map(p=>({scores:scores(p.style==='S4'?{结构:18}:{基础:19})}));
  },combine:vision.combine};
  const {stats,proposals}=await preselect(job,m);
  assert.deepEqual(groups,[11,12,1]);assert.equal(stats.failed,1);assert.equal(stats.images,24);
  assert.deepEqual(proposals.get('S1').features,['基础款']);
  assert.deepEqual(proposals.get('S2').features,[]);
  assert.deepEqual(proposals.get('S4').features,['结构款']);
  assert.equal(proposals.get('S4').used,5);
  assert.equal(stats.analyzed,4);assert.equal(stats.only,5);
});
test('连续切款取消迟到的预选，旧线程既不回填也不将图片错挂到下一款',async()=>{
  const {job,c}=await run();
  const hold=Promise.withResolvers(),started=Promise.withResolvers(),messages=[];
  let count=0;
  const worker=makeFeatureStream(t,{pixels:async()=>{
    if(!count++){started.resolve();await hold.promise}
    return new Uint8Array(224*224*4);
  }},vision,()=>job);
  globalThis.self={postMessage:x=>messages.push(x)};
  try{
    const msg={type:'tagPredict',tasks:[{card:0,style:c.款号}],proof:job.result.tagProof};
    const w=worker({...msg,token:'old'});await started.promise;
    worker({type:'tagCancel'});worker({...msg,token:'fresh'});hold.resolve();await w;
    assert.deepEqual(messages.map(m=>m.tagFeature),['fresh']);
    assert.deepEqual(messages[0].value.features,[]);
  }finally{delete globalThis.self}
});

test('D3: 更换原图后过期建议立即失效，严格区分弃权/草稿/确认/更正，双人盲标评估拦跨集泄漏且零分母输出无法估计',async()=>{
  const {c}=await run('利润款');
  const freshBasis=t.basis(c);
  const freshProposal={model,features:['基础款','图案款'],used:5,basis:freshBasis};
  // 1) 未换图时可进入草稿与确认；更换任意原图 SHA256 后过期建议立即失效，不得采用
  const replaced={...c,图片:c.图片.map((p,i)=>i===0?{...p,SHA256:'f'.repeat(64)}:p)};
  assert.equal(t.eligible(replaced),true);
  assert.notEqual(t.basis(replaced),freshBasis);
  assert.equal(t.decide(replaced,t.base(replaced),freshProposal,'confirm').review,undefined);
  assert.equal(s.visionEval.classifyVisionState(replaced,null,freshProposal),'stale_invalidated');

  // 2) 严格区分 4 种状态：弃权 / 草稿 / 人工确认 / 人工更正
  assert.equal(s.visionEval.classifyVisionState(c,null,{model,features:[],used:5,basis:freshBasis}),'abstain');
  const draftEdit=t.decide(c,t.base(c),freshProposal,'3');
  assert.equal(s.visionEval.classifyVisionState(c,draftEdit,freshProposal),'draft');
  const confirmEdit=t.decide(c,t.base(c),freshProposal,'confirm');
  assert.equal(s.visionEval.classifyVisionState(c,confirmEdit,freshProposal),'human_confirmed');
  const correctEdit=t.decide(c,draftEdit,null,'confirm');
  assert.equal(s.visionEval.classifyVisionState(c,correctEdit,freshProposal),'human_corrected');

  // 3) 同款各视图不得跨训练集与验证集
  assert.throws(()=>s.visionEval.evaluateDoubleBlind({
    styles:['S1'],predictions:{S1:['基础款']},designerA:{S1:['基础款']},designerB:{S1:['基础款']},
    trainStyles:['S1','S2'],valStyles:['S1','S3']
  }),/不得跨训练集与验证集/);

  // 4) 两位设计师分歧未裁定直接拒绝
  assert.throws(()=>s.visionEval.evaluateDoubleBlind({
    styles:['S1'],predictions:{S1:['基础款']},designerA:{S1:['基础款']},designerB:{S1:['图案款']}
  }),/尚未裁定/);

  // 5) 双人盲标裁定后逐类计算，分母为零输出“无法估计”，小样本给出流程回归提示
  const report=s.visionEval.evaluateDoubleBlind({
    styles:['S1','S2','S3','S4','S5'],
    predictions:{S1:['基础款'],S2:['图案款'],S3:[],S4:[],S5:[]},
    designerA:{S1:['基础款'],S2:['图案款'],S3:['质感款'],S4:['基础款'],S5:['图案款']},
    designerB:{S1:['基础款'],S2:['基础款'],S3:['质感款'],S4:['基础款'],S5:['图案款']},
    adjudicated:{S2:['图案款']},
    trainStyles:['T1','T2'],valStyles:['S1','S2','S3','S4','S5'],
    reviewSeconds:{S1:12,S2:18,S3:20,S4:10,S5:15}
  });
  assert.equal(report.totalStyles,5);
  assert.equal(report.disagreementCount,1);
  assert.equal(report.abstainedStyles,3);
  assert.equal(report.abstainRate,0.6);
  assert.equal(report.avgReviewSecondsPerStyle,15);
  assert.equal(report.classes.基础款.precision,1);
  assert.equal(report.classes.基础款.recall,0.5);
  assert.equal(report.classes.图案款.precision,1);
  assert.equal(report.classes.图案款.recall,0.5);
  assert.equal(report.classes.质感款.precision,'无法估计');
  assert.equal(report.classes.质感款.recall,0);
  // 结构款分母全零：精确率与召回率均为“无法估计”
  assert.equal(report.classes.结构款.precision,'无法估计');
  assert.equal(report.classes.结构款.recall,'无法估计');
  assert.match(report.smallSampleNotice,/不代表正式准确率/);
  // 无复核耗时记录时每款用时亦为“无法估计”
  const noTime=s.visionEval.evaluateDoubleBlind({
    styles:['S1'],predictions:{S1:[]},designerA:{S1:['基础款']},designerB:{S1:['基础款']}
  });
  assert.equal(noTime.avgReviewSecondsPerStyle,'无法估计');
});
