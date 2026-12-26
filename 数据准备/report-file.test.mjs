import test from 'node:test';
import assert from 'node:assert/strict';
import {XLSX,workbook,unzip} from '../工作台/node.mjs';
import {fileSource,fileSources} from './report-sources.mjs';
import {inspectErpFile,prepareErpFile,confirmGoodsColumns} from './erp-file.mjs';
import {templateFields,reportName} from './report-file.mjs';
import {blankWorkbook,reportWorkbook} from './report-workbook.mjs';
import {erpWorkbook} from './erp-export.mjs';
import {samples} from './示例/免接口虚构报表.mjs';

const csv=(id,...lines)=>inspectErpFile(id,'csv',Buffer.from(lines.join('\n')));
const xlsx=(id,sheets)=>inspectErpFile(id,'xlsx',Buffer.from(workbook(sheets)));
const book=bytes=>XLSX.read(bytes,{type:'buffer'});
const rows=(wb,name)=>XLSX.utils.sheet_to_json(wb.Sheets[name],{header:1,defval:''});
const exportFile=f=>book(f.result.list?reportWorkbook(f.result):erpWorkbook(f.result));
function checkCounts(v,counts){
  const actual=[v.read,v.kept,v.held,v.folded||0,v.excluded||0];
  assert.deepEqual(actual,counts,v.problem||v.sheets[0].why);
  assert.equal(actual[0],actual.slice(1).reduce((a,b)=>a+b,0));
}

test('首页五组只开放已登记的文件入口，店铺在电商分组内，接口来源保持原有三家',()=>{
  const list=fileSources();
  assert.equal(list.length,22);
  assert.deepEqual(list.filter(v=>!v.offline).map(v=>v.id),['jst','wdt','km']);
  assert.deepEqual(list.filter(v=>v.group==='shop').map(v=>v.id),['taobao','douyin','jd','pdd','xhs']);
  assert.deepEqual(Object.keys(samples).sort(),list.map(v=>v.id).sort());
  for(const id of ['unknown','__proto__','constructor','./jst','https://example.org/',null,1])assert.throws(()=>fileSource(id));
  assert.equal(new Set(list.flatMap(v=>v.tables)).size,51);
  assert.deepEqual(list.filter(v=>v.tables.includes('ERP-SKU')).map(v=>v.id),['jst','wdt','km','jackyun','wanliniu','wdgj','guanyi']);
  for(const v of list)if(v.portal)assert.equal(new URL(v.portal).protocol,'https:');
});
for(const [id,[title,h,row]] of Object.entries(samples)){
  test(fileSource(id).name+' · 文件导入后可回读 Excel，保留原行和编号',async()=>{
    const f=await csv(id,h,row),v=prepareErpFile(f);
    checkCounts(v,[1,1,0,0,0]);
    assert.equal(v.sheets[0].title,title);
    assert.equal(f.result.run.mode,'local');
    assert.equal(f.result.run.source,id);
    assert.equal(f.result.run.input.sha256,f.hash);
    assert.equal(Boolean(v.restricted),id==='qianchuan');
    assert.ok(v.preview);
    const wb=exportFile(f),data=rows(wb,title);
    assert.equal(wb.SheetNames[0],title);
    assert.equal(data.length,2);
    if(title==='商品色码表')assert.deepEqual(data[1],['T001','00017','蓝','M']);
    if(row.includes('1023123456789012345'))assert.ok(data[1].includes('1023123456789012345'));
    assert.equal(rows(wb,'原行去向').length,2);
    const link=wb.Sheets.原行去向[v.reports?'D2':'C2'].l;
    assert.equal(link.Target,"#'"+title+"'!A2");
    assert.equal(link.Rel.TargetMode,'Internal');
    assert.doesNotMatch(JSON.stringify(v),/"(?:T001|00017|1023123456789012345|2000800123456789123)"/);
  });
}
test('所有来源的 Excel 参考表头逐一回读，一致识别对应表种，编号列预设为文本',async()=>{
  let total=0;
  for(const v of fileSources()){
    const bytes=blankWorkbook(v.id),wb=book(bytes);
    assert.deepEqual(wb.SheetNames,[...v.tables.map(reportName),'使用说明']);
    const xml=Buffer.from(unzip(bytes)['xl/worksheets/sheet1.xml']).toString('utf8');
    assert.match(xml,/<col [^>]*style="/);
    for(const id of v.tables){
      const headers=rows(wb,reportName(id))[0];
      assert.deepEqual(headers,templateFields(id));
      const data=headers.map(name=>name==='平台'?(v.group==='shop'?v.name:'抖店'):'X');
      const f=await csv(v.id,headers.join(','),data.join(','));
      const r=prepareErpFile(f);
      assert.equal(r.sheets[0].table,id,v.id+' '+id);
      assert.ok(r.preview,r.problem);
      total++;
    }
  }
  assert.equal(total,218);
});
test('同一本工作簿可选不同类型的子表，勾选变化重新计算并隔离不支持的原表',async()=>{
  const f=await xlsx('ross',{
    商品:[['款号','SKU','颜色','尺码'],['T01','00017','蓝','M']],
    生产:[['生产订单号','产品编号','计划生产数量','完工数量'],['W001','00017','12','10']],
    说明:[['内部备注','其他说明'],['notForOutput','x']]
  });
  const v=prepareErpFile(f);
  checkCounts(v,[2,2,0,0,0]);
  assert.deepEqual(v.selected,[1,2]);
  assert.equal(v.skipped,1);
  assert.deepEqual(f.result.run.tables,['B02','Q01']);
  assert.doesNotMatch(JSON.stringify(f.result),/notForOutput/);
  assert.deepEqual(exportFile(f).SheetNames,['商品色码表','生产进度','原行去向','本批核对']);
  assert.throws(()=>prepareErpFile(f,[3]));
  assert.throws(()=>prepareErpFile(f,[2,2]));
  const only=prepareErpFile(f,[1]);
  assert.notEqual(only.preview,v.preview);
  assert.equal(only.skipped,2);
  assert.equal(f.result.run.report,'B02');
  assert.equal(prepareErpFile(f,[]).preview,undefined);
  assert.equal(f.result,null);
});
test('缺店铺或账号的原表仅限单批，已有代号不能被替代，不能与缺代号的子表混选',async()=>{
  const f=await xlsx('douyin',{
    一:[['店铺','商品ID','SKU ID','商家编码'],['S1','A1','K1','0001']],
    二:[['商品ID','SKU ID','商家编码'],['A2','K2','0002']]
  });
  assert.match(prepareErpFile(f).problem,/部分子表有店铺/);
  const a=prepareErpFile(f,[1]);
  assert.deepEqual(a.temporary,[]);
  assert.equal(f.result.list[0].values.店铺,'S1');
  const b=prepareErpFile(f,[2]);
  assert.deepEqual(b.temporary,['店铺']);
  assert.match(f.result.list[0].values.店铺,/^LOCAL_[A-P]{16}$/);
  assert.equal(f.result.list[0].values.平台,'抖店');
  const g=await csv('douyin',...samples.douyin.slice(1));
  assert.notEqual(f.scope,g.scope);
});
test('商品日报同时包含访客与交易，保留流量、支付和成交的原始口径',async()=>{
  for(const [h,d,platform] of [['','','淘宝天猫'],['平台,店铺,','天猫,S1,','天猫']]){
    const f=await csv('taobao',h+'日期,商品ID,商品访客数,支付件数,支付金额(元)',d+'2026-10-16,001,10,3,125');
    const v=prepareErpFile(f);
    checkCounts(v,[1,1,0,0,0]);
    assert.equal(v.sheets[0].table,'E01');
    const a=f.result.list[0].values;
    assert.deepEqual([a.平台,a.商品访客数,a.支付件数,a.支付金额,a.成交件数],[platform,'10','3','125',null]);
  }
  const g=await csv('compass','日期,商品ID,成交商品件数,成交金额(元)','2026-10-16,001,3,125');
  checkCounts(prepareErpFile(g),[1,1,0,0,0]);
  assert.equal(g.result.list[0].values.件数,'3');
});
test('拒绝错误的平台或金额，不能互换人数和人次、订单数和件数、支付和成交',async()=>{
  for(const [id,h,d] of [
    ['compass','场次ID,开播时间,观看人次,成交金额(元)','S1,2026-10-16 18:05:00,309,499'],
    ['compass','日期,商品ID,成交订单数,成交金额(元)','2026-10-16,001,3,125'],
    ['compass','日期,商品ID,成交件数,金额','2026-10-16,001,3,125'],
    ['sycm','日期,商品ID,成交件数,成交金额(元)','2026-10-16,001,3,125'],
    ['jd','日期,商品ID,成交件数,统计口径,成交金额(元)','2026-10-16,001,3,支付件数,125'],
    ['douyin','日期,商品ID,成交件数,支付金额(元)','2026-10-16,001,3,125'],
    ['pdd','日期,商品ID,支付件数,支付金额(元),平台','2026-10-16,001,3,125,抖店'],
    ['douyin','商品ID,SKU ID,平台,商家编码','A1,001,淘宝,0123'],
    ['taobao','商品ID,条码,商家编码','A1,001,0123']
  ]){
    const f=await csv(id,h,d);
    assert.ok(prepareErpFile(f).sheets[0].why,id+' '+h);
    assert.equal(f.result,null);
  }
});
test('行数守恒，重复的明细只保留一份并指回结果行，冲突的两条都待核',async()=>{
  const [,h,d]=samples.burgeon;
  const f=await csv('burgeon',h,d,d);
  checkCounts(prepareErpFile(f),[2,1,0,1,0]);
  const provenance=rows(exportFile(f),'原行去向');
  assert.equal(provenance[2][2],'重复折叠');
  assert.equal(exportFile(f).Sheets.原行去向.D3.l.Target,"#'门店商品销退'!A2");
  assert.deepEqual(provenance[1].slice(3,5),provenance[2].slice(3,5));
  const g=await csv('burgeon',h,d,'SZ1,2026-10-16,00017,10,2');
  checkCounts(prepareErpFile(g),[2,0,2,0,0]);
  assert.equal(rows(exportFile(g),'待核明细').length,3);
  assert.equal(exportFile(g).Sheets.原行去向.D3.l.Target,"#'待核明细'!A3");
});
test('待核款号需本人点选确认，不能选条码或平台 ID，也不能重放',async()=>{
  const f=await csv('other','货号,商家编码,颜色,尺码,条码,商品ID','T01,00001,红,M,6912345678,10001');
  const v=prepareErpFile(f);
  assert.deepEqual(v.sheets[0].options.map(c=>c.i),[0,1]);
  const o={confirm:true,style:0,sku:1,sheet:1,selected:[]};
  for(const bad of [{confirm:false},{sku:0},{style:4},{sku:5},{style:'0'},{selected:[1]}]){
    assert.throws(()=>confirmGoodsColumns(f,{...o,...bad}));
  }
  const r=confirmGoodsColumns(f,o);
  checkCounts(r,[1,1,0,0,0]);
  assert.equal(r.sheets[0].confirmed,true);
  assert.notEqual(r.fileId,v.fileId);
  assert.throws(()=>confirmGoodsColumns(f,o));
  assert.deepEqual(f.result.rows[0],{款号:'T01',SKU编码:'00001',颜色:'红',尺码:'M'});
});
test('ERP 丢弃个人及订单列，其他入口保持原策略，凭据和跨品牌冲突不交付',async()=>{
  for(const id of ['other','jd','qinsi','compass','ross']){
    const [,h,d]=samples[id];
    for(const label of ['手机号','收货人','订单编号','订单号','会员ID','access_token','App Secret','password']){
      const f=await csv(id,h+','+label,d+',notForOutput');
      if(id==='other'&&!/access_token|App Secret|password/.test(label)){
        const v=prepareErpFile(f);
        assert.deepEqual([v.kept,v.discarded],[1,1]);
        assert.doesNotMatch(JSON.stringify([f.choices,v,f.result,exportFile(f).Sheets]),/notForOutput/);
        continue;
      }
      assert.equal(prepareErpFile(f).preview,undefined,id+' '+label);
      assert.equal(f.result,null);
    }
    const a=await csv(id,h+',品牌',d+',甲',d+',乙');
    assert.ok(prepareErpFile(a).sheets[0].why);
    const b=await csv(id,h+',本地附注',d+',notForOutput');
    const v=prepareErpFile(b);
    assert.ok(v.preview);
    assert.doesNotMatch(JSON.stringify([v,b.result,exportFile(b).Sheets]),/notForOutput/);
  }
});
test('设计评审的两个原因列分别可追溯，原始评审词与规范结论分列保留',async()=>{
  const f=await csv('regent','开发号,版次,评审时间,结果,通过原因,未过原因','DA01,V1,2026-10-16 18:00,过,版型合适,');
  const v=prepareErpFile(f);
  checkCounts(v,[1,1,0,0,0]);
  assert.deepEqual(v.sheets[0].mapping.filter(c=>c.field==='原因').map(c=>c.col),['E','F']);
  const r=f.result.list[0];
  assert.deepEqual([r.originalResult,r.values.结果,r.values.原因],['过','通过','版型合适']);
  assert.equal(rows(exportFile(f),'原行去向')[1].at(-1),'过');
});
test('两万行以内可保存最后一行，跨子表超出上限要重新勾选',async()=>{
  const header=['门店代号','业务日','SKU编码','净销售件数'];
  const make=i=>['SH1','2026-10-16','S'+String(i).padStart(6,'0'),'7'];
  const first=[header,...Array.from({length:20000},(_,i)=>make(i))];
  const f=await xlsx('qinsi',{主表:first,其他:[header,make(20000)]});
  const blocked=prepareErpFile(f);
  assert.match(blocked.problem,/两万行/);
  assert.equal(f.result,null);
  checkCounts(prepareErpFile(f,[1]),[20000,20000,0,0,0]);
  assert.equal(exportFile(f).Sheets.原行去向.D20001.l.Target,"#'门店净售'!A20001");
});
