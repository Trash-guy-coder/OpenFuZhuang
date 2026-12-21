import test from 'node:test';
import assert from 'node:assert/strict';
import {studio as st,loadBatch,defaults,db,XLSX,unzip,workbook} from '../node.mjs';
import {run} from '../批量.mjs';
import {mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const options={day:'2026-10-31',scope:'TEST'};
const f=(bytes,name='A.csv')=>({bytes:typeof bytes==='string'?Buffer.from(bytes):bytes,name});
const c=async(...ins)=>{const p=await loadBatch(ins);return st.clean(p,defaults(p),options)};
const b='款号,SKU编码,颜色,尺码\n',d='款号,版次,评审时间,结果,原因\n';
test('多行引号、双引号、TSV、带 BOM 的 UTF-16 及首尾空白保留正确行定位',async()=>{
  const texts=[d+' A ,01,2026年8月4日,过,"肩线,细节""提亮""\n复审"\n\nB,1,2026/08/05,改后再看,肩线窄',b.replace(/,/g,'\t')+' A \t00001\t浅红\tM'];
  const r=await c(f(texts[0]),f(Buffer.from('\uFEFF'+texts[1],'utf16le'),'B.tsv'));
  assert.deepEqual(r.rows.map(r=>r.line),[2,5,2]);assert.equal(r.stats.ok,3);
  assert.equal(r.rows[0].values.原因,'肩线,细节"提亮"\n复审');
  assert.equal(r.rows[0].values.评审时间,'2026-08-04');assert.equal(r.cards[0].评审.length,1);
});
test('同名列不按顺序猜，列越界、手工复用一列、拿订单数当件数应拒绝',async()=>{
  const parts=await loadBatch([f('款号,SKU编码,颜色,颜色,尺码\nA,001,黑,白,L')]),pl=defaults(parts);
  assert.throws(()=>st.clean(parts,pl,options),/颜色/);
  pl.F01S01.map.颜色=2;
  assert.equal(st.clean(parts,pl,options).rows[0].values.颜色,'黑');
  pl.F01S01.map.颜色=1;assert.throws(()=>st.clean(parts,pl,options),/重复/);
  pl.F01S01.map.颜色=99;assert.throws(()=>st.clean(parts,pl,options),/过期/);
  assert.ok(st.conflict('件数','商品成交订单数',st.catalog.M02));
  assert.ok(st.conflict('金额','支付金额（万元）',st.catalog.M02));
  assert.ok(st.conflict('观看人数','观看人次',st.catalog.L01));
});
test('合并标题、Excel 日期及旧版 XLS 可用，隐藏工作表和空表显式计数',async()=>{
  const wb=XLSX.utils.book_new();
  const ws=XLSX.utils.aoa_to_sheet([['早秋评审'],d.trim().split(','),['001','V1',46024,'过','肩线合适']]);
  ws.C3.z='yyyy-mm-dd';ws['!merges']=[{s:{r:0,c:0},e:{r:0,c:4}}];
  XLSX.utils.book_append_sheet(wb,ws,'评审');
  XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['A'],['B']]),'隐藏');
  XLSX.utils.book_set_sheet_visibility(wb,1,1);
  XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([]),'空白');
  for(const bookType of ['xlsx','xls']){
    const bytes=XLSX.write(wb,{bookType,type:'buffer'});
    const p=await loadBatch([f(bytes,'file.'+bookType)]);
    assert.equal(p.length,1);assert.equal(p[0].skipped.length,2);
    const r=st.clean(p,defaults(p),options);
    assert.equal(r.stats.ok,1);
    assert.match(r.rows[0].values.评审时间,/^\d{4}-\d\d-\d\d$/);
  }
});
test('日期精度、未来记录、科学计数、空值与真零不会被混同',async()=>{
  const x=await c(f(b+'P,1.239E+18,黑,L\nP,2301.0,白,L\nP,00001,红,L'),
    f(d+'A,1,2026-02-29,过,旧\nA,2,2026-11-03,过,新\nA,3,2026-09-03,通过,--'),
    f('店铺,业务日,商品代号,统计口径,件数,金额\nStore,20260201,A,支付,0,0.00\nStore,20260201,B,支付,--,暂无'));
  assert.deepEqual(x.rows.map(r=>r.status),['hold','hold','ok','hold','hold','ok','ok','hold']);
  assert.equal(x.rows[5].values.原因,null);assert.equal(x.rows[6].values.件数,'0');
  assert.equal(x.rows[7].values.件数,null);
});
test('字母大小写与连字符不合并，Excel 标识数值不猜前导零，文字中安全的千分位可识别',async()=>{
  const r=await c(f(b+'AB-01,sku-a,黑,M\nAB01,SKU-A,红,M\nab01,SKUA,杏,L'),
    f('店铺,业务日,商品代号,统计口径,件数,金额\nStore,20260201,A,支付,"1,200","￥2,300.01"'));
  assert.equal(r.cards.length,3);assert.equal(r.rows.at(-1).values.金额,'2300.01');
  assert.equal(r.rows.at(-1).values.件数,'1200');
});
test('标题带手机号、证件号、地址、公式、全角公式或链接时不应回显原文',async()=>{
  const bad=['=SUM(A1:A2)','＝A1','@\tURL','请寄到上海市浦东新区某路200号','联系电话为13800000000','回复 a@example.test','https://invalid.example/secret','11000019900909012X','１３８ ００００ ００００','138-0000-0000'];
  for(const v of bad){
    const p=await loadBatch([f(d+'P,1,2026-08-01,通过,'+v,'备用13800000000.csv')]);
    const pl=defaults(p),desc=st.describe(p[0],pl.F01S01),r=st.clean(p,pl,options);
    assert.equal(r.stats.hold,1,v);
    assert.equal(r.rows[0].frozen,true);
    assert.ok(!JSON.stringify([desc,r]).includes(v));
    assert.ok(!JSON.stringify(desc).includes('13800000000'));
  }
});
test('同一键附带隐私的记录不允许好行穿透，财务敏感列不能指定到通用字段',async()=>{
  const r=await c(f(b+'A,01,白,M\nA,01,13800000000,M'));
  assert.equal(r.stats.hold,2);
  const parts=await loadBatch([f('款号,SKU编码,颜色,尺码,成本价\nP,12,黑,L,39.23')]);
  const pl=defaults(parts);
  assert.doesNotMatch(JSON.stringify(st.describe(parts[0],pl.F01S01)),/39\.23/);
  pl.F01S01.map.款名=4;
  assert.throws(()=>st.clean(parts,pl,options),/经营敏感/);
});
test('长短行和破损文件隔离，不接收未知 JSON、带口令配置、伪造 XLSX 或未闭合引号',async()=>{
  assert.equal((await c(f(b+'A,01,白\nA,01,黑,L,extra'))).stats.hold,2);
  await assert.rejects(()=>loadBatch([f(b+'P,1,"黑,L')]),/引号/);
  for(const name of ['配置.json','未知.et','破损.xlsx','加密.xls'])await assert.rejects(()=>loadBatch([f('{}',name)]));
  await assert.rejects(()=>loadBatch([f('a'.repeat(32768))]),/32767/);
});
test('列规则拒绝未知操作、改写编号、危险别名或绕过标准的列定义',async()=>{
  const p=await loadBatch([f(b+'P,1,黑色,S')]),pl=defaults(p);
  const r=await st.recipe(p,pl,options);
  assert.throws(()=>st.validateRecipe({...r,script:'not allowed'}));
  const raw=JSON.parse(JSON.stringify(r));
  raw.columns[0].map.新字段=1;
  assert.throws(()=>st.validateRecipe(raw));
  assert.throws(()=>st.ruleMap([{table:'B02',field:'SKU编码',from:'1',to:'2'}]));
  assert.throws(()=>st.ruleMap([{table:'B02',field:'颜色',from:'黑',to:'=A1'}]));
  assert.throws(()=>st.ruleMap([{table:'D01',field:'结果',from:'未过',to:'通过'}]));
});
test('CLI 一次性整理仅写入新目录，失败不覆盖，存在待核时明确返回 2',async()=>{
  const root=await mkdtemp(join(tmpdir(),'galaxy-clean-')),input=join(root,'款式.csv'),out=join(root,'输出');
  await writeFile(input,b+'P,001,黑,M\nP,,白,S');
  const args=['--scope','Test','--day',options.day,'--out',out,input];
  const a=await run(args);
  assert.equal(a.code,2);
  assert.equal(JSON.parse(await readFile(join(out,'完成.json'))).stats.hold,1);
  const original=await readFile(join(out,'common.zip'));
  await assert.rejects(()=>run(args),/EEXIST/);
  assert.deepEqual(await readFile(join(out,'common.zip')),original);
  const files=unzip(original);
  assert.equal(JSON.parse(Buffer.from(files['批次.json']).toString()).stats.ok,1);
});
