import test from 'node:test';
import assert from 'node:assert/strict';
import {XLSX,workbook,studio as st} from '../工作台/node.mjs';
import {fixtures} from './示例/三家ERP虚构导出.mjs';
import {inspectErpFile,prepareErpFile} from './erp-file.mjs';
import {dayOf} from './report-file.mjs';
import {decodeSpec} from './erp-profiles.mjs';
import {resolveSpec} from './commerce.mjs';
import {reportWorkbook,blankWorkbook} from './report-workbook.mjs';
import {erpNames} from './report-sources.mjs';
import {erpWorkbook} from './erp-export.mjs';
const clock=()=>Date.UTC(2026,11,24,4);
const brandZone='Asia/Shanghai';
async function inspect(id,data,selection,options={timeZone:brandZone}){
  const csv=typeof data==='string';
  const file=await inspectErpFile(id,csv?'csv':'xlsx',Buffer.from(csv?data:workbook(data)),clock);
  const v=prepareErpFile(file,selection,clock,options);
  if(v.preview){
    assert.equal(v.read,v.kept+v.held+(v.folded||0)+(v.excluded||0));
    assert.equal(v.read,v.sheets.reduce((sum,s)=>sum+(v.selected.includes(s.sheet)?s.count:0),0));
  }
  return {file,v,result:file.result};
}
const matrix=(wb,name)=>XLSX.utils.sheet_to_json(wb.Sheets[name],{header:1,defval:''});
const book=b=>XLSX.read(b,{type:'buffer'});
for(const [id,expected] of Object.entries({jst:[6,5,1,0,2],wdt:[8,5,2,1,3],km:[7,5,2,0,4]})){
  test(erpNames[id]+' · 本机入口和专用入口识别三表，导出可按原行、SKU 和商品行复核',async()=>{
    const sheets=fixtures[id];
    for(const from of [id,'local','other']){
      const {file,v,result}=await inspect(from,sheets);
      assert.equal(file.provider,id);
      assert.equal(v.detected,from===id?undefined:erpNames[id]);
      assert.deepEqual(v.sheets.map(s=>s.table),['B02','M01','ERP-SKU']);
      assert.deepEqual([v.read,v.kept,v.held,v.folded,v.skuChecks.matched],expected);
      const wb=book(reportWorkbook(result));
      assert.equal(matrix(wb,'原行去向').length,v.read+1);
      assert.equal(matrix(wb,'商品色码表')[1][1],{jst:'00001',wdt:'00011',km:'00021'}[id]);
      assert.equal(wb.Sheets['SKU 核对'].J2.l.Target,"#'商品色码表'!A2");
      assert.equal(wb.Sheets['SKU 核对'].A2.l.Target,"#'库存快照'!A2");
      assert.equal(wb.Sheets['原行去向'].D2.l.Target,"#'商品色码表'!A2");
      const stock=matrix(wb,'库存快照');
      assert.deepEqual(stock[0].slice(-4),['核对款号','核对颜色','核对尺码','对应商品表原行']);
      assert.equal(stock[1].at(-4),result.list[0].values.款号);
      if(id==='jst')assert.deepEqual(stock[2].slice(-4),['','','','']);
      assert.equal(matrix(wb,'原行去向')[1].at(-1),Object.values(sheets)[0][1][id==='wdt'?3:2]);
      assert.ok(matrix(wb,'字段核对').flat().includes(Object.values(sheets)[0][0][1]));
      assert.equal(matrix(wb,'待核明细').length,v.held+1);
      // 两个随机标识可能碰巧包含五位数。单独检查格式，再核查所有业务字段。
      const {fileId,preview,...view}=v;
      assert.match(fileId,/^[a-f0-9]{24}$/);
      assert.match(preview,/^[a-f0-9]{24}$/);
      assert.doesNotMatch(JSON.stringify(view),/00001|00011|00021/);
      const before=v.preview;
      const limited=prepareErpFile(file,[2,3],clock);
      assert.notEqual(limited.preview,before);
      assert.equal(limited.skuChecks.catalog,false);
      assert.equal(limited.skuChecks.matched,0);
      assert.ok(!file.result.list.some(r=>r.erp?.resolved||r.erp?.match));
      assert.equal(prepareErpFile(file,[1,2,3],clock).skuChecks.matched,expected[4]);
      assert.deepEqual(file.result.list,result.list);
    }
    const sample=book(blankWorkbook(id));
    assert.equal(sample.SheetNames.length,11);
    assert.ok(matrix(sample,'使用说明')[1].join('').includes(Object.values(sheets)[0][0][1]));
  });
}
test('聚水潭 · 自动拆分有依据的规格，零库存、可用数、占有数和虚拟库存分别保留，冲突不配款',async()=>{
  const {v,result:r}=await inspect('jst',fixtures.jst);
  assert.equal(v.sheets[0].decoded,2);
  assert.equal(v.sheets[1].header,5);
  assert.equal(v.sheets[1].context.length,4);
  assert.deepEqual(r.nonData.map(x=>[x.sheet,x.line]),[[1,3],[1,5],[2,9]]);
  assert.equal(matrix(book(reportWorkbook(r)),'非明细行').length,4);
  const [a,b,stock,conflict,unmatched,sale]=r.list;
  assert.equal(a.values.款号,b.values.款号);
  assert.deepEqual([b.line,b.values.颜色,b.values.尺码],[4,'米白','L']);
  assert.deepEqual([stock.values.库存量,stock.values.账面可用量,stock.erp.订单占有数,stock.erp.虚拟库存],['0','7','2','9']);
  assert.equal(stock.erp.resolved.款号,'J-S01');
  assert.equal(stock.erp.款号,null);
  assert.equal(conflict.status,'hold');
  assert.equal(conflict.erp.resolved,undefined);
  assert.equal(conflict.erp.款号,'J-OTHER');
  assert.equal(conflict.erp.match.line,4);
  assert.equal(unmatched.erp.state,'本批无对应 SKU');
  assert.deepEqual([sale.values.销售件数,sale.values.退货量,sale.values.退款件数],['12','1','3']);
  assert.deepEqual(v.skuChecks,{catalog:true,matched:2,conflict:1,unmatched:1,unverified:0,source:0});
});
test('旺店通 · 单品商家编码与规格码分开，组合装隔离，发货包含赠品且不自动推算净销',async()=>{
  const {result:r}=await inspect('wdt',fixtures.wdt);
  const [a,,kit,stock,,sale,copy,saleKit]=r.list;
  assert.equal(a.values.SKU编码,'00011');
  assert.match(kit.reason,/组合装/);
  assert.deepEqual([stock.values.库存量,stock.values.已锁量,stock.values.可售量],['18','3','15']);
  const v=sale.values;
  assert.equal(sale.basis,'发货日期');
  assert.deepEqual([v.发货总量,v.发货金额,v.赠品数量,v.退货量,v.当前退货量,v.净销售件数],['28','3200.00','2','5','1',null]);
  assert.match(sale.notes.join(''),/赠品/);
  assert.equal(copy.duplicateOf,sale.id);
  assert.equal(saleKit.status,'hold');
  assert.equal(saleKit.erp.resolved,undefined);
});
test('快麦 · 属性编号只用于识别色码，未标注的规格不猜，实际总库存用精确小数核算',async()=>{
  const {result:r}=await inspect('km',fixtures.km);
  assert.equal(r.list[0].values.颜色,'绀蓝');
  assert.equal(r.list[0].values.尺码,'XL');
  assert.equal(r.list[2].spec,'黑/L');
  assert.equal(r.list[2].status,'hold');
  assert.match(r.list[4].reason,/实际总库存/);
  assert.equal(r.list[4].values.库存量,'21');
  const data='outerId,skuOuterId,warehouseCode,totalAvailableStockSum,totalAvailableStock,totalDefectiveStock,totalLockStock,货主编码,快照时间,单位\n'+
    'T01,00003,W03,0.3,0.1,0.2,0,O1,2026-01-12 12:33,米';
  const {v}=await inspect('km',data);
  assert.equal(v.kept,1,JSON.stringify(v.reasons));
});
test('三家英文字段按来源识别，保留原文、前导零和超过 15 位的文本 SKU',async()=>{
  for(const [id,head,attr] of [
    ['jst','i_id,sku_id,properties_value','颜色=黑|尺码=M'],
    ['wdt','goods_no,spec_no,spec_name','Size:M;Color:黑'],
    ['km','outerId,skuOuterId,propertiesName','尺码:M / 颜色分类:黑']
  ]){
    const sku='00001234567890123456789';
    const {v,result:r}=await inspect('local',head+'\nX,'+sku+','+attr);
    assert.equal(v.detected,erpNames[id]);
    assert.equal(v.held,0);
    assert.deepEqual(r.rows[0],{款号:'X',SKU编码:sku,颜色:'黑',尺码:'M'});
    assert.equal(r.origin[0].原规格,attr);assert.equal(r.origin[0].已拆分,true);
    assert.equal(book(erpWorkbook(r)).Sheets['商品色码表'].B2.v,sku);
    assert.equal((await st.loadBatch([{name:'本次.json',blob:new Blob([JSON.stringify(r)])}]))[0].data.length,2);
  }
});
test('英文库存、旺店通发货汇总及售后、调拨、验货与店铺对照不降为商品表',async()=>{
  const examples=[["jst","i_id,sku_id,qty,lock_qty,order_lock,defective_qty,wms_co_id,货主编码,快照时间,单位","T01,00001,15,3,3,0,22,B1,2026-04-02 11:05,件","M01"],
    ["wdt","goods_no,spec_no,warehouse_no,stock_num,lock_num,货主编码,unit_name,快照时间","T01,00002,W02,20,3,O1,件,2026-11-01 17:03","M01"],
    ["km","outerId,skuOuterId,warehouseCode,totalAvailableStockSum,totalAvailableStock,totalDefectiveStock,totalLockStock,货主编码,快照时间,单位","T01,00003,W03,20,13,5,2,O1,2026-01-12 12:33,件","M01"],
    ["jst","店铺,业务日期,款式编码,退款件数,观察日期","Shop1,2026-11-06,T01,5,2026-11-11","C01"],
    ["wdt","shop_no,warehouse_no,spec_no,consign_date,num,amount,gift_num,return_num,cur_return_num,unit_name","S1,W1,00001,2026-12-24 00:00:00,28,1200.00,2,5,1,件","ERP-SKU"],
    ["wdt","调拨单号,调出仓库编号,调入仓库编号,商家编码,调拨数量,实际调入数量,实际调出数量","N001,W1,W2,00001,4,3,4","W01"],
    ["km","检验批号,仓库编码,规格商家编码,实退量,实检量,可复架量","R01,W3,00003,12,10,8","C03"],
    ["wdt","平台,店铺编号,平台商品ID,平台规格ID,商家编码,规格名称","淘系,S01,1234,00001,S01,黑/M","P01"],
    ["jst","平台,店铺编号,商品ID,平台SKU,sku_id","淘系,S01,1234,00001,S01","P01"]];
  for(const [id,header,line,table] of examples){
    const {result:r,v}=await inspect(id,header+'\n'+line);
    assert.equal(v.sheets[0].table,table,v.problem);
    assert.equal(v.kept,1,JSON.stringify(v.reasons));
    const x=r.list[0];
    if(table==='P01')assert.deepEqual([x.values.平台SKU,x.values.商家编码],['00001','S01']);
    if(table==='C01')assert.equal(x.values.动作,'退款');
    if(table==='ERP-SKU')assert.deepEqual([x.values.发货总量,x.values.发货金额,x.values.当前退货量],['28','1200.00','1']);
    if(table==='M01'&&id==='jst')assert.deepEqual([x.values.库存量,x.values.已锁量,x.erp.订单占有数],['15','3','3']);
  }
});
test('库存范围缺失留空待核，只读取明确的报表常量，原列优先，不能用当天代替快照',async()=>{
  const {v,result:r}=await inspect('jst','商品编码,可用数\n001,0');
  assert.deepEqual(v.sheets[0].missing,['货主代号','仓代号','快照时间','库存量','单位']);
  assert.equal(v.held,1);assert.equal(r.list[0].values.账面可用量,'0');
  assert.ok(!r.list[0].values.库存量&&!r.list[0].values.快照时间);
  const head=[['货主编号：A1'],['分仓编号：W1'],['快照时间：2026-11-11 14:30:00'],['单位：件']];
  const body=[['商品编码','主仓实际库存','分仓编号'],['001',5,'MAIN']];
  const a=await inspect('jst',{库存:[...head,...body]});
  assert.equal(a.result.list[0].values.仓代号,'MAIN');
  assert.equal(a.v.sheets[0].context.length,3);
  const b=await inspect('jst',{库存:[['货主编号：A2'],...head,...body]});
  assert.match(b.v.sheets[0].why,/冲突的货主/);
});
test('销售数量、件数与金额按原口径保留，不能从汇总生成订单，不能把空白当零',async()=>{
  const h='店铺,销售日期,规格商家编码,销售数量,销售件数,销售金额(元),单位';
  const {result:r,v}=await inspect('km',[h,
    'S1,20260101,00001,4.5,,"1,250.00",米','S1,2026/1/2,00002,,0,0,件','S1,2026年1月3日,00003,,1.5,33,件',
    'S1,2026-01-04,00004,,,58,件','S1,2026-01-05,00005,,5,100,箱','S1,2026-01-05 12:00:00,00006,,1,30,件',
    'S1,2027-01-05,00007,,1,30,件'].join('\n'));
  assert.deepEqual([v.read,v.kept,v.held],[7,2,5]);
  const [a,b,c,d,e,f,g]=r.list;
  assert.deepEqual([a.values.销售数量,a.values.销售件数,a.values.销售金额],['4.5',null,'1250.00']);
  assert.deepEqual([b.values.销售数量,b.values.销售件数,b.values.销售金额],[null,'0','0']);
  for(const [row,reason] of [[c,/小数/],[d,/留空/],[e,/单位/],[f,/明细时间/],[g,/截止日/]])assert.match(row.reason,reason);
  const marked=await inspect('km',h.replace('(元)','(万元)')+'\nS1,2026-01-01,SKU1,,1,1.00,件');
  assert.match(marked.v.sheets[0].why,/金额/);
});
test('销售汇总的同键冲突不折叠，不同仓库分开，店铺编号优先于店名',async()=>{
  const {v,result:r}=await inspect('wdt',[
    '店铺名称,店铺编号,仓库编号,统计日期,商家编码,销售件数,未使用列',
    '小店,S1,W1,2026-01-01,001,5,A','小店,S1,W1,2026-01-01,001,3,A',
    '小店,S1,W2,2026-01-01,001,5,B','小店,S1,W2,2026-01-01,001,5,B',
    '小店,S1,W1,2026-01-01,002,1,TEST_A','小店,S1,W1,2026-01-01,002,1,TEST_B'].join('\n'));
  assert.deepEqual([v.read,v.kept,v.held,v.folded],[6,1,4,1]);
  assert.equal(r.list[2].values.店铺,'S1');
  assert.ok(!JSON.stringify(r).includes('TEST_A'));
});
test('商家编码重复、单列色码与规格冲突、空值标记、变形编号、列错位保留在待核',async()=>{
  const data=['货品编号,商家编码,颜色,尺码,规格名称',
    'W1,001,红,S,','W2,001,红,S,','W3,003,白,M,颜色:绿;尺码:M','W4,004,,,颜色:红;尺码:M;尺码:L',
    'W5,NULL,白,M,','W6,1.2345E+10,灰,M,','W7,007,蓝,M,,EXTRA','W8,008,蓝,L,'].join('\n');
  const {v,result:r}=await inspect('wdt',data);
  assert.deepEqual([v.read,v.kept,v.held],[8,1,7]);
  assert.deepEqual(r.rows.map(row=>row.SKU编码),['008']);
  assert.ok(!JSON.stringify(r).includes('EXTRA'));
  assert.ok(r.held.slice(0,2).every(x=>x.原因.includes('重复')));
  assert.match(r.held[2].原因,/单列色码/);assert.match(r.held[3].原因,/多个值/);
  assert.match(r.held[4].原因,/空值标记/);assert.match(r.held[6].原因,/列数/);
  const p=await st.loadBatch([{name:'自测.json',blob:new Blob([JSON.stringify(r)])}]);
  assert.equal(p[0].data.length,9);
});
test('禁止将店铺 SKU、条码、规格码、平台编号和跨系统编号当成企业 SKU',async()=>{
  for(const [id,header] of [['jst','款式编码,shop_sku_id,颜色规格'],['wdt','货品编号,规格码,规格名称'],
    ['km','主商品商家编码,sysSkuId,销售属性'],['km','主商品商家编码,条码,销售属性'],
    ['wdt','货品编号,skuOuterId,规格名称'],['jst','货品编号,商家编码,规格名称'],['wdt','i_id,sku_id,properties_value']]){
    const {v}=await inspect(id,header+'\nX,001,颜色:黑;尺码:M');
    assert.ok(!v.preview,header);
  }
  const mixed={聚水潭:fixtures.jst.商品资料,旺店通:fixtures.wdt.货品档案};
  await assert.rejects(inspect('other',mixed),/多家 ERP/);
  const {v}=await inspect('jst',mixed);
  assert.deepEqual(v.selected,[1]);
  assert.match(v.sheets[1].why,/旺店通/);
});
test('多品牌、错位分页和业务混表均有提示，订单与个人资料不进入导表预览',async()=>{
  const one=[['货品编号','商家编码','规格名称','brand_code'],['W1','001','颜色:蓝;尺码:M','A']];
  const two=[['店铺','销售日期','商家编码','销售件数','品牌编号'],['S1','2026-01-04','001',5,'B']];
  const {v,file}=await inspect('wdt',{商品:one,销售:two});
  assert.match(v.problem,/品牌/);assert.equal(file.result,null);
  assert.equal(prepareErpFile(file,[1],clock).kept,1);
  for(const label of ['客户ID','订单号','buyer_nick','trade_no','receiver_address','App_Secret','平台交易编号','手机号码']){
    const {v}=await inspect('wdt','商家编码,发货日期,发货总量,'+label+'\n001,2026-11-12,4,REDACT_ME');
    if(label==='App_Secret')assert.match(v.sheets[0].why,/登录/);
    else assert.deepEqual([v.kept,v.discarded],[1,1],label);
    assert.ok(!JSON.stringify(v).includes('REDACT_ME'));
  }
  const changed=await inspect('wdt',{商品:[...one,['货品编号','规格名称','商家编码','品牌'],['W2','蓝,M','002','A']]});
  assert.match(changed.v.sheets[0].why,/不同的表头/);
  const mixed=await inspect('jst','商品编码,销售日期,销售件数,主仓实际库存\n001,2026-01-01,3,4');
  assert.match(mixed.v.sheets[0].why,/多种业务/);
});
test('旺店通 · 销售汇总的库存量单列留存，退款、换货、退货数量各有独立口径',async()=>{
  const [english,goods,chinese]=["rec_id,created,consign_date,order_type,order_type_name,shop_no,warehouse_no,spec_no,num,unit_name,avg_price,amount,sales_date,shop_id,warehouse_id,spec_id,gift_num,unpay_num,refund_num,return_num,swap_num,cur_refund_num,cur_swap_num,cur_return_num,stock_num,refund_amount,return_amount,swap_amount,shop_name\n1,2026-11-11 11:11:12,2026-11-11 00:00:00,1,销售类型,S1,W1,00002,20.00,件,18.9,378,,145,5488,00032,2,0,1,3,5,4,6,2,7,19.00,38.00,55.00,店铺甲",
    "货品编号,货品名称,货品类别,品牌编号,品牌,品牌ID,基本单位,规格ID,商家编码,规格码,主条码,规格名称,货品ID,会员价\nT1,样品,1,B-TEST,测试甲,546,件,660,00002,XY,010101,颜色:红;尺码:L,12354,568.38",
    "店铺编号,仓库编号,商家编码,商品名称,发货总量,单位名称,成交金额,销售日期,发货日期,赠品数量,未付款量,退款量,退货量,换货量,当前退款量,当前换货量,当前退货量,库存量,退款总金额\nS1,W1,00002,示例,20,件,378,2026-11-10,2026-11-11,2,0,1,3,5,4,6,2,7,19.00"];
  for(const input of [english,chinese]){
    const {v,result:r}=await inspect('wdt',input);
    assert.equal(v.sheets[0].table,'ERP-SKU');
    assert.equal(v.kept,1);
    const row=r.list[0].values;
    assert.deepEqual([row.店铺,row.业务日,row.SKU编码,row.发货总量,row.统计时库存量],['S1','2026-11-11','00002','20','7']);
    assert.deepEqual([row.退款数量,row.退货量,row.换货量,row.当前退款量,row.当前退货量,row.当前换货量],['1','3','5','4','2','6']);
    assert.equal(row.退款金额,'19.00');
    assert.equal(row.库存量,undefined);
  }
  const {v,result:r}=await inspect('wdt',goods);
  assert.equal(v.kept,1);
  assert.ok(!JSON.stringify(r).includes('568.38'));
  const data=[...goods.split('\n'),goods.split('\n')[1].replace('546','545').replace('00002','00003')].join('\n');
  assert.match((await inspect('wdt',data)).v.sheets[0].why,/品牌/);
});
test('快麦 · 主商品与规格两种商家编码同表时独立识别，核对库存和按销售日的销售汇总',async()=>{
  const file={
    商品:[['商家编码','规格商家编码','销售属性'],['K3','0021','颜色:蓝;尺码:M']],
    库存:[['货主编号','仓库编码','商家编码','规格商家编码','实际总库存','实际可用数','实际锁定数','次品数','快照时间','单位'],
      ['B01','W01','K3','0021',12,9,2,1,'2026-11-10 12:00','件']],
    销售:[['统计店铺','店铺编号','销售日期','商家编码','规格商家编码','销量'],['甲','S01','2026-11-10','K3','0021',6]]
  };
  const {result:r,v}=await inspect('km',file);
  assert.deepEqual([v.read,v.kept,v.skuChecks.matched],[3,3,2]);
  assert.equal(r.list[1].erp.款号,'K3');
  assert.equal(r.list[1].values.SKU编码,'0021');
  const sales=matrix(book(reportWorkbook(r)),'单品销售汇总');
  assert.deepEqual(sales[0],['店铺','业务日','SKU编码','日期口径','款号','销售数量','ERP来源','核对款号','核对颜色','核对尺码','对应商品表原行']);
  assert.deepEqual(sales[1].slice(0,6),['S01','2026-11-10','0021','销售日期','K3','6']);
});
test('Excel 销售日期按原生日期值读取，数字编号和错误公式隔离，文本 SKU 不改写',async()=>{
  const wb=XLSX.utils.book_new();
  const sh=XLSX.utils.aoa_to_sheet([['店铺','销售日期','规格商家编码','销售件数'],['S01',new Date(2026,10,18),'00051',23],
    ['S01',new Date(2026,10,18),52,10],['S01',new Date(2026,10,18),'00053',12]],{cellDates:true});
  sh.D4={t:'n',f:'6+6',v:12};
  XLSX.utils.book_append_sheet(wb,sh,'销售');
  const f=await inspectErpFile('km','xlsx',Buffer.from(XLSX.write(wb,{type:'buffer'})),clock);
  const v=prepareErpFile(f,undefined,clock);
  assert.deepEqual([v.kept,v.held],[1,2]);
  assert.equal(f.result.list[0].values.业务日,'2026-11-18');
  assert.equal(f.result.list[0].values.SKU编码,'00051');
  assert.match(f.result.list[1].reason,/原始文本/);
  assert.match(f.result.list[2].reason,/公式/);
  assert.ok(!JSON.stringify(f.result).includes('6+6'));
});
test('销售、净售金额不混用，负净额保留，明确不同的币种或金额单位不能当作人民币元',async()=>{
  const h='店铺,销售日期,商品编码,销量,净销量,销售额,净销售额,币种';
  const {v,result:r}=await inspect('jst',[h,'S,2026-11-11,001,6,-2,120,-40.00,CNY','S,2026-11-11,002,6,-2,120,-40.00,USD'].join('\n'));
  assert.equal(v.kept,1);assert.equal(v.held,1);
  const a=r.list[0].values;
  assert.deepEqual([a.销售数量,a.净销售数量,a.销售金额,a.净销售金额,a.币种],['6','-2','120','-40.00','CNY']);
  assert.match(r.list[1].reason,/币种/);
  assert.equal(r.list[1].values.币种,'USD');
  const changed=await inspect('jst',h.replace('销售额','销售额(万元)')+'\nS,2026-11-11,001,6,-2,120,-40.00,CNY');
  assert.match(changed.v.sheets[0].why,/金额/);
});
test('C3: 显式品牌时区决定截止日并消除跨时区漂移，缺省兼容本机且记录来源',async()=>{
  assert.equal(dayOf(clock,'Asia/Shanghai'),'2026-12-24');
  assert.equal(dayOf(clock,'America/Los_Angeles'),'2026-12-23');
  const wdtRow='shop_no,warehouse_no,spec_no,consign_date,num,amount,gift_num,return_num,cur_return_num,unit_name\nS1,W1,00001,2026-12-24 00:00:00,28,1200.00,2,5,1,件';
  const sh=await inspect('wdt',wdtRow,undefined,{timeZone:'Asia/Shanghai'});
  assert.equal(sh.v.kept,1);assert.equal(sh.v.held,0);
  assert.equal(sh.result.run.day,'2026-12-24');
  assert.equal(sh.result.run.timezone,'Asia/Shanghai');
  assert.equal(sh.result.run.timezoneSource,'provided');
  const la=await inspect('wdt',wdtRow,undefined,{timeZone:'America/Los_Angeles'});
  assert.equal(la.v.kept,0);assert.equal(la.v.held,1);
  assert.match(la.result.list[0].reason,/截止日/);
  assert.equal(la.result.run.day,'2026-12-23');
  assert.equal(la.result.run.timezone,'America/Los_Angeles');
  assert.equal(la.result.run.timezoneSource,'provided');
  const local=await inspect('wdt',wdtRow,undefined,{});
  assert.equal(local.result.run.timezoneSource,'local');
  assert.ok(local.result.run.timezone);
  const f=await inspectErpFile('wdt','csv',Buffer.from(wdtRow),clock);
  assert.match(prepareErpFile(f,undefined,clock,{timeZone:'Mars/Olympus'}).problem,/不支持的品牌时区/);
  assert.throws(()=>dayOf(clock,'Mars/Olympus'),/不支持的品牌时区/);
});
test('C3: decodeSpec 与 resolveSpec 共用同一安全规格解析，识别明确键值、拦截歧义重复和单列冲突',async()=>{
  const make=(spec,color='',size='')=>({values:{SKU编码:'S1',颜色:color,尺码:size},spec});
  for(const [spec,color,size] of [['颜色=墨绿｜尺码=M','墨绿','M'],['颜色：黑；尺码：L','黑','L']]){
    const d=decodeSpec(make(spec));
    const r=resolveSpec(make(spec));
    assert.deepEqual([d.values.颜色,d.values.尺码],[color,size],spec);
    assert.deepEqual([r.values.颜色,r.values.尺码],[color,size],spec);
    assert.ok(!r.specConflict&&!r.review);
  }
  // 黑/M 无明确标签或映射不猜
  const dAmbig=decodeSpec(make('黑/M')),rAmbig=resolveSpec(make('黑/M'));
  assert.equal(dAmbig.values.颜色,'');assert.equal(dAmbig.values.尺码,'');assert.ok(!dAmbig.decoded);
  assert.equal(rAmbig.values.颜色,'');assert.equal(rAmbig.values.尺码,'');
  // 同一属性多次出现
  const dDup=decodeSpec(make('颜色:红;颜色:蓝;尺码:M')),rDup=resolveSpec(make('颜色:红;颜色:蓝;尺码:M'));
  assert.ok(dDup.review?.some(x=>x.includes('多个值')));assert.equal(dDup.values.颜色,'');
  assert.equal(rDup.values.颜色,'');assert.ok(rDup.review?.some(x=>x.includes('多个值')));
  // 单列色码与规格冲突时不覆盖单列
  const dConf=decodeSpec(make('颜色:绿;尺码:M','白','M'));
  const rConf=resolveSpec(make('颜色:绿;尺码:M','白','M'));
  assert.equal(dConf.specConflict,true);assert.equal(dConf.values.颜色,'白');
  assert.equal(rConf.specConflict,true);assert.equal(rConf.values.颜色,'白');
  // 已确认映射可生效，原规格变化时停用
  const mapped=resolveSpec(make('黑/M'),{S1:{原规格:'黑/M',颜色:'黑',尺码:'M'}});
  assert.deepEqual([mapped.values.颜色,mapped.values.尺码],['黑','M']);
  assert.throws(()=>resolveSpec(make('白/S'),{S1:{原规格:'黑/M',颜色:'黑',尺码:'M'}}),/停止沿用/);
  // ERP 免接口导表入口同样遵循 A2 M02 按口径允许负净售、拦截支付负数
  const m02File='店铺,业务日,商品代号,统计口径,件数,金额\nS1,2026-12-23,G1,净售,-2,-298.00\nS1,2026-12-23,G2,支付,-2,100.00';
  const m02Res=await inspect('other',m02File);
  assert.deepEqual([m02Res.v.kept,m02Res.v.held],[1,1]);
  assert.equal(m02Res.result.list[0].values.件数,'-2');
  assert.equal(m02Res.result.list[1].status,'hold');
});
