import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {studio as st,loadBatch,defaults,db,XLSX,sha,unzip,Papa} from '../node.mjs';
import {collect} from '../../数据准备/collect.mjs';
import {createKit} from '../../数据准备/core.js';
const ctx={scope:'DEMO-A',day:'2026-09-30'};
const file=(s,n='表.csv')=>({name:n,bytes:Buffer.from(s)});
const source=async(...texts)=>await loadBatch(texts.map(s=>file(s)));
async function check(...texts){const p=await source(...texts);return st.clean(p,defaults(p),ctx)}
const examples=new URL('../../数据准备/示例/',import.meta.url);
const read=n=>readFileSync(new URL(n,examples),'utf-8').replace(/^\uFEFF/,'');
const json=(v)=>file(JSON.stringify(v),'核对.json');
const b02='款号,SKU编码,颜色,尺码\n';
const d01='开发号,版次,评审时间,结果,原因\n';
import {one} from './标准样例.mjs';
test('逐一导入 56 个部门标准、款图清单、ERP 单品销售、1 个店铺对照、7 个平台报表的全字段',async()=>{
  const failures=[];
  assert.equal(Object.keys(st.catalog).length,66);
  for(const s of Object.values(st.catalog)){
    try{
      const p=await source(one(s.id));
      const pl=defaults(p);
      if(pl.F01S01.table!==s.id)pl.F01S01=st.auto(p[0],0,s.id);
      const r=st.clean(p,pl,ctx);
      const row=r.rows[0];
      if(s.id==='C05'){
        assert.equal(row.draft,'请先核对洗标');
        assert.equal(row.values.草拟答复,null);
      }
      if(r.stats.ok!==1||s.fields.some(k=>!(s.id==='C05'&&k==='草拟答复')&&row.values[k]==null))failures.push([s.id,r.rows[0].errors,st.verify(p[0],pl.F01S01)]);
    }catch(e){failures.push([s.id,e.message])}
  }
  assert.deepEqual(failures,[]);
});
test('标准表自动识别时不擅自改为特定平台',async()=>{
  const failures=[];
  for(const s of Object.values(st.catalog).filter(s=>!s.source)){
    const p=await source(one(s.id));
    if(st.auto(p[0]).table!==s.id)failures.push([s.id,st.auto(p[0]).table]);
  }
  assert.deepEqual(failures,[]);
});
test('用已有 collect 实际生成 5 个核对结果，读回后保留表种、单位和数量',async()=>{
  for(const k of ['从本地读评审','sycm-M02','compass-M02','compass-L01','qianchuan-L03']){
    const conf=JSON.parse(read(k+'.json'));
    const z=await collect(conf,{folder:fileURLToPath(examples)});
    const p=await loadBatch([json(z)]);
    const r=st.clean(p,defaults(p),{...ctx,scope:z.run.scope});
    assert.equal(r.stats.read,z.run.read,k);
    assert.equal(r.stats.ok,z.run.kept,k+' '+r.rows.flatMap(x=>x.errors));
    assert.equal(r.sources[0].upstream,conf.source);
    if(k==='qianchuan-L03')assert.equal(r.rows[0].zone,'ads');
  }
});
test('四个实际经营报表原文件，口径、账号和长商品编号保留',async()=>{
  for(const id of ['sycm-M02','compass-M02','compass-L01','qianchuan-L03']){
    const p=await source(read(id+'.csv')),pl=defaults(p);
    assert.equal(pl.F01S01.table,id);
    pl.F01S01.fixed[st.catalog[id].defaults[0]]='Store7';
    const r=st.clean(p,pl,ctx);
    assert.equal(r.stats.ok,r.stats.read,id+' '+r.rows.flatMap(x=>x.errors));
    assert.equal(r.rows[0].values.统计口径,st.catalog[id].basis);
    if(id==='compass-M02')assert.equal(r.rows[0].values.商品代号,'7890123456789012345');
  }
});
test('双表示例保留原有 9 行、4 个色码及 2 条评审',async()=>{
  const kit=createKit(db);
  const z=kit.run({...JSON.parse(read('批次.json')),sku:kit.parse(read('商品色码.csv')),reviews:kit.parse(read('飞书评审.csv'))});
  const p=await loadBatch([json(z)]),r=st.clean(p,defaults(p),ctx);
  assert.equal(r.stats.read,9);assert.equal(r.stats.dupe,1);
  assert.equal(r.cards[0].评审.length,2);
  assert.equal(r.cards[0].色码.length,4);
});
test('上游待核记录维持隔离，不信任附带原文，批次不可混用',async()=>{
  const z={run:{read:1,kept:0,held:1,source:'file',report:'B02',scope:'Brand1'},rows:[],origin:[],held:[{序号:1,商品:{颜色:'不传递的原文'}}]};
  const p=await loadBatch([json(z)]);
  assert.throws(()=>st.clean(p,defaults(p),ctx),/批次代号/);
  const r=st.clean(p,defaults(p),{...ctx,scope:'Brand1'});
  assert.equal(r.stats.hold,1);
  assert.doesNotMatch(JSON.stringify(r),/不传递的原文/);
  z.run.read=2;
  await assert.rejects(()=>loadBatch([json(z)]),/行数不平/);
});
test('核对摘要只保留标准错误，缺少多项分开计数，任意原文、商品和备注不回显',async()=>{
  const held=['缺 款号、尺码，同一业务编号重复，请核对版本和统计口径','缺 可疑自由文本','颜色请核数值与单位，外部内容','缺 尺码','实退、实检和可复架量不符'];
  const z={run:{read:5,kept:0,held:5,source:'file',report:'B02',scope:'Brand1'},rows:[],origin:[],
    held:held.map((原因,i)=>({序号:i+1,原因,商品:{颜色:'私密原值'}}))};
  const p=await loadBatch([json(z)]);
  const r=st.clean(p,defaults(p),{...ctx,scope:'Brand1'});
  assert.equal(r.stats.hold,5);
  assert.ok(r.rows.every(row=>row.frozen&&row.upstream));
  assert.deepEqual(r.rows[0].errors,['取数待核 · 缺少款号','取数待核 · 缺少尺码','取数待核 · 同一业务编号重复，请核对版本和统计口径']);
  assert.doesNotMatch(JSON.stringify(r),/可疑自由文本|私密原值|外部内容|实退、实检|颜色请核数值/);
  assert.equal(st.reviewGroups(r.rows).find(g=>g.issue.includes('缺少尺码')).count,2);
});
test('同键一行缺尺码，另一行也不得溜过，允许人工逐条修正、排除、撤回',async()=>{
  const p=await source(b02+'01,A,黑,\n01,A,黑,L\n01,B,灰,M');
  const pl=defaults(p),before=st.clean(p,pl,ctx);
  assert.equal(before.stats.hold,2);
  const id=before.rows[0].id;
  const after=st.clean(p,pl,{...ctx,edits:{[id]:{set:{尺码:'L'},reason:st.reasons[0]}}});
  assert.equal(after.stats.ok,2);assert.equal(after.stats.dupe,1);
  const skip=st.clean(p,pl,{...ctx,edits:{[id]:{skip:true,set:{},reason:st.reasons[2]}}});
  assert.equal(skip.stats.skip,1);assert.equal(skip.stats.hold,0);
  assert.deepEqual(st.clean(p,pl,ctx),before);
  assert.throws(()=>st.clean(p,pl,{...ctx,edits:{[id]:{set:{尺码:'=A2'},reason:st.reasons[0]}}}),/修正/);
});
test('同一稿件同日既有精确时间又有模糊日期时不猜次数',async()=>{
  const r=await check(d01+'K1,01,2026-09-03,未过,过宽\nK1,01,2026-09-03 14:00,通过,已修');
  assert.equal(r.stats.hold,2);
});
test('未知评审词只能经确认后对照，颜色归组仍然保留原色，规则不保存业务行、店铺和账号',async()=>{
  const p=await source(d01+'K1,01,2026-09-03,选中,保留独特肩线',b02+'ABC,001,燕麦白,M',read('compass-M02.csv'));
  const pl=defaults(p);pl.F03S01.fixed.店铺='Shop1';
  const rules=[{table:'D01',field:'结果',from:'选中',to:'通过'},{table:'B02',field:'颜色',from:'燕麦白',to:'白色系'}];
  assert.equal(st.clean(p,pl,ctx).stats.hold,1);
  const r=st.clean(p,pl,{...ctx,rules});
  assert.equal(r.stats.hold,0);
  assert.equal(r.rows[1].values.颜色,'燕麦白');
  assert.equal(r.rows[1].tags.归组颜色,'白色系');
  const rec=await st.recipe(p,pl,{...ctx,rules});
  assert.doesNotMatch(JSON.stringify(rec),/保留独特肩线|Shop1|ABC/);
  const a=await st.applyRecipe(p,defaults(p),rec,ctx.scope);
  assert.deepEqual(a.matched,p.map(x=>x.id));assert.deepEqual(a.plans.F03S01.fixed,{});
  await assert.rejects(()=>st.applyRecipe(p,pl,rec,'Another'),/其他批次/);
  const other=await source('款号,颜色,SKU编码,尺码\nABC,红,001,M');
  assert.deepEqual((await st.applyRecipe(other,defaults(other),rec,ctx.scope)).matched,[]);
});
test('同一编号换款允许首尾相接，跨店不冲突，真正重叠的日期同时拦下',async()=>{
  const header='来源,来源编号,款号,生效日,失效日,店铺\n';
  const body='天猫,9,A,2026-02-01,2026-03-01,T1\n天猫,9,B,2026-03-01,,T1\n天猫,9,C,2026-01-01,,T2';
  assert.equal((await check(header+body)).stats.ok,3);
  assert.equal((await check(header+body.replace('2026-03-01,,','2026-02-28,,'))).stats.hold,2);
});
test('负库存、仓库验货、未审话术、面料单耗、已过期话术、跨午夜直播',async()=>{
  const r=await check('货主代号,仓代号,SKU编码,快照时间,库存量,单位\nA,W,01,2026-09-01 08:00,-3,件',
    '仓代号,检验批,SKU编码,实退量,实检量,可复架量\nW,A,01,6,4,5\nW,B,02,6,4,3',
    '问题代号,适用范围,版次,问题分类,已审答复,审核状态,失效日\nA,商城,1,尺码,见表,草稿,\nB,商城,1,尺码,见表,已审,2026-01-01',
    '款号,版次,用料行号,部位,料号,供料方式,单耗\n001,01,01,里布,L1,包工包料,1.23',
    '账号代号,场次号,开播时间,下播时间,统计口径\nA,01,2026-09-01 23:50,2026-09-02 00:45,实播',
    '账号代号,场次号,过款序号,款号,开始时间,结束时间\nA,01,1,001,2026-09-01 23:55,2026-09-02 00:05\nA,01,2,001,2026-09-02 00:55,2026-09-02 01:05');
  assert.deepEqual(r.rows.map(x=>x.status),['hold','hold','ok','hold','hold','hold','ok','ok','hold']);
  assert.equal(r.rows[0].values.库存量,'-3');
  assert.match(r.rows[2].notes.join(),/抽检/);
});
test('同款不同观察日独立，同采购行分批对照，数量与规格不能错配',async()=>{
  const r=await check('店铺,业务日,商品代号,统计口径,件数,观察日\nA,20260901,P,退款,3,20260904\nA,20260901,P,退款,4,20260905',
    '采购单号,行号,交付批,供方代号,SKU编码,订量,单位,交付节点\nPO,1,01,ABC,S,50,件,入仓\nPO,1,02,ABC,M,50,件,入仓',
    '收退单号,收退行号,采购单号,行号,交付批,SKU编码,业务时间,动作,数量,单位,合格量\nR1,1,PO,1,02,S,2026-09-05 13:00,收货,20,件,18\nR2,1,PO,1,02,M,2026-09-05 13:00,收货,20,件,22');
  assert.equal(r.stats.ok,4);
  assert.equal(r.stats.hold,2);
});
test('输出财务、岗位、投放相互隔离，逐个验证 XLSX、文件摘要、标准记录和待核位置',async()=>{
  const r=await check(b02+'P,0123,黑,L\nX,,蓝，灰,L',one('M03').replace('21.00','9735.41'),
    one('X01').replace('ABC1','替补指引'),one('L03').replace('ABC1','AdPrivate'));
  assert.equal(Object.keys(r.zones).length,4);
  for(const zone of Object.keys(r.zones)){
    const files=unzip(await st.bundle(r,zone));
    const text=k=>Buffer.from(files[k]).toString();
    const meta=JSON.parse(text('批次.json'));
    for(const [path,digest] of Object.entries(meta.sha256))assert.equal(await sha(files[path]),digest);
    assert.equal(meta.zone,zone);
    const book=XLSX.read(files['核对与标准表.xlsx']);
    const view=Object.keys(files).filter(k=>!k.endsWith('xlsx')).map(text).join(' ')+JSON.stringify(book.Sheets);
    if(zone==='common'){
      assert.doesNotMatch(view,/9735\.41|替补指引|AdPrivate/);
      assert.equal(book.Sheets.B02.C2.v,'0123');
      assert.match(text('待核位置.csv'),/F01S01-3/);
      assert.doesNotMatch(text('标准记录.jsonl'),/蓝，灰/);
    }else{
      assert.ok(!files['款式证据.jsonl']);assert.ok(!book.Sheets.B02);
      assert.match(view,new RegExp({ads:'AdPrivate',finance:'9735.41',staff:'替补指引'}[zone]));
    }
  }
});
test('A2: M02 明确净售允许负整数与负金额，支付/缺口径/小数/异常单位拦截，R02 负净售保留且导出再读无损',async t=>{
  const m02=[
    '店铺,业务日,商品代号,统计口径,件数,金额,款号,SKU编码,观察日',
    'S1,2026-09-08,G1,净售,-2,-298.00,K17,K17M,2026-09-09',
    'S1,2026-09-08,G2,净售,0,0,K17,K17M,2026-09-09',
    'S1,2026-09-08,G3,净售,5,745.00,K17,K17M,2026-09-09',
    'S1,2026-09-08,G4,支付,-2,100.00,K17,K17M,2026-09-09',
    'S1,2026-09-08,G5,支付,2,-100.00,K17,K17M,2026-09-09',
    'S1,2026-09-08,G6,,-2,,K17,K17M,2026-09-09',
    'S1,2026-09-08,G7,净售,-2.5,,K17,K17M,2026-09-09',
    'S1,2026-09-08,G8,净售,-2件,,K17,K17M,2026-09-09',
    'S1,2026-09-08,G9,净售,abc,,K17,K17M,2026-09-09'
  ].join('\n');
  const r02='门店代号,业务日,SKU编码,净销售件数,商品净销售金额\nS1,2026-09-08,K17M,-2,-298.00\nS1,2026-09-09,K17M,0,0\nS1,2026-09-10,K17M,5,745.00';
  const r=await check(m02,r02);
  const ms=r.rows.filter(x=>x.table==='M02'),rs=r.rows.filter(x=>x.table==='R02');
  assert.deepEqual(ms.map(x=>x.status),['ok','ok','ok','hold','hold','hold','hold','hold','hold']);
  assert.deepEqual(ms.slice(0,3).map(x=>x.values.件数),['-2','0','5']);
  assert.equal(ms[0].values.金额,'-298.00');
  assert.deepEqual(rs.map(x=>x.status),['ok','ok','ok']);
  assert.deepEqual(rs.map(x=>x.values.净销售件数),['-2','0','5']);
  // 导出再读：符号原样保留，绝不取绝对值、归零或丢弃
  const files=unzip(await st.bundle(r,'common'));
  const mCsv=Buffer.from(files['tables/m02.csv']).toString('utf8').replace(/^\uFEFF/,'');
  const rCsv=Buffer.from(files['tables/r02.csv']).toString('utf8').replace(/^\uFEFF/,'');
  const again=await check(mCsv,rCsv);
  assert.equal(again.stats.ok,6);assert.equal(again.stats.hold,0);
  assert.equal(again.rows.find(x=>x.table==='M02'&&x.values.商品代号==='G1').values.件数,'-2');
  assert.equal(again.rows.find(x=>x.table==='M02'&&x.values.商品代号==='G1').values.金额,'-298.00');
  assert.equal(again.rows.find(x=>x.table==='R02'&&x.values.业务日==='2026-09-08').values.净销售件数,'-2');
  const wb=XLSX.read(files['核对与标准表.xlsx'],{type:'array'});
  assert.equal(wb.Sheets.M02.F2.v,'-2');
  assert.equal(wb.Sheets.R02.E2.v,'-2');
  // 平台支付日报不允许负数
  const sycm=await source('日期,商品ID,支付件数,支付金额(元)\n2026-09-08,123,-2,100.00'),plSycm=defaults(sycm);
  plSycm.F01S01.fixed.店铺='Store7';
  assert.equal(st.clean(sycm,plSycm,ctx).stats.hold,1);
  // collect.mjs 本地取数同样遵循按口径允许净售负值、拦截支付负值
  const dir=await mkdtemp(join(tmpdir(),'ofz-a2-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  await writeFile(join(dir,'m02.csv'),[
    '店铺,业务日,商品代号,统计口径,件数,金额',
    'S1,2026-09-08,G1,净售,-2,-298.00',
    'S1,2026-09-08,G2,支付,-2,100.00',
    'S1,2026-09-08,G3,支付,2,-100.00'
  ].join('\n'));
  const col=await collect({source:'file',scope:'DEMO-A',report:'M02',file:'m02.csv',
    fields:{店铺:'店铺',业务日:'业务日',商品代号:'商品代号',统计口径:'统计口径',件数:'件数',金额:'金额'}},{folder:dir});
  assert.equal(col.rows.length,1);
  assert.equal(col.rows[0].件数,'-2');assert.equal(col.rows[0].金额,'-298.00');
  assert.equal(col.held.length,2);
});
