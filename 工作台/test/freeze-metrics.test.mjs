import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {studio as s,vaultFor,unzip,sha} from '../node.mjs';
import {inspectErpFile,prepareErpFile} from '../../数据准备/erp-file.mjs';
import {fixtures} from '../../数据准备/示例/三家ERP虚构导出.mjs';
import {workbook} from '../node.mjs';

const csv=(name,text)=>({name,bytes:Buffer.from(text)});
function memVault(){
  const meta=new Map(),pages=new Map();
  const store={
    async read(t,k){const a=t==='meta'?meta:pages;return structuredClone(k===null?[...a.values()]:a.get(k))},
    async commit(k,expected,n,puts=[],deletes=[]){
      if((meta.get(k)?.rev||null)!==expected)throw Error('旧版本');
      if(n)meta.set(k,structuredClone(n));else meta.delete(k);
      for(const [id,v] of puts)pages.set(id,v.slice());
      for(const id of deletes)pages.delete(id);
    }
  };
  return vaultFor(store);
}
async function commitBatch(book,files,{scope='BrandP2',day,at,choice={},memo=new Map(),attach,tagsEdit}={}){
  const parts=await s.loadBatch(files);
  const plans=s.defaults(parts);
  for(const p of parts)if(plans[p.id].confirm)delete plans[p.id].confirm;
  const org=await s.organize(parts,plans,{scope,day,book,attach});
  let result=org.result;
  if(tagsEdit){
    const edits=tagsEdit(result);
    result=s.tags.apply(result,s.tags.file(result,edits));
  }
  const ev=s.registry.buildEvent(book,result,parts,plans,memo,choice,undefined,{at,timeZone:'Asia/Shanghai',ruleVersion:'r1'});
  return {ev,result,book:s.registry.stage(book,ev)};
}

test('C1 反例A: 先存12月B02再补9月R02，日常复盘标明晚到回连；9月快照绝不用12月主档，12月才首次可用的9月行整体排除',async()=>{
  const b02='款号,SKU编码,颜色,尺码\nK17,K17M,黑,M';
  const r02='门店代号,业务日,SKU编码,净销售件数\nS1,2026-09-08,K17M,-2';
  // 场景 1A：12 月 1 日先存 B02，12 月 2 日再补 9 月 8 日 R02
  let bA=s.registry.empty('BrandA');
  bA=(await commitBatch(bA,[csv('b02.csv',b02)],{scope:'BrandA',day:'2026-12-01',at:'2026-12-01T02:00:00Z'})).book;
  bA=(await commitBatch(bA,[csv('r02.csv',r02)],{scope:'BrandA',day:'2026-09-08',at:'2026-12-02T02:00:00Z'})).book;
  const sumA=s.registry.summarize(bA);
  assert.equal(sumA.latestBatchDay,'2026-09-08');
  assert.equal(sumA.maxBusinessDay,'2026-12-01');
  assert.equal(sumA.latestWriteAt,'2026-12-02T02:00:00Z');
  const revA=s.freeze.dailyReview(bA);
  assert.equal(revA.links.length,1);
  assert.equal(revA.links[0].style,'K17');
  assert.equal(revA.links[0].masterBatch,'B00001');
  assert.equal(revA.links[0].lateBackfill,true);
  // 9 月末冻结：12 月才首次可用的两批全部排除，严禁用业务日 2026-09-08 回填首次可用时间
  const snapA=await s.freeze.freezeAt(bA,{asOf:'2026-09-30T23:59:59+08:00',timeZone:'Asia/Shanghai',ruleVersion:'v1'});
  assert.equal(snapA.frozenBook.rows.size,0);
  assert.equal(snapA.predictionInputs.length,0);
  assert.equal(snapA.manifest.excludedBatches.length,2);
  assert.ok(snapA.manifest.exclusions.some(x=>x.table==='R02'&&x.businessDay==='2026-09-08'&&x.firstAvailableAt==='2026-12-02T02:00:00Z'&&x.reason.includes('首次可用时间')));

  // 场景 1B：9 月 10 日先存 9 月 8 日 R02，12 月 1 日再补 B02
  let bB=s.registry.empty('BrandB');
  bB=(await commitBatch(bB,[csv('r02.csv',r02)],{scope:'BrandB',day:'2026-09-10',at:'2026-09-10T02:00:00Z'})).book;
  bB=(await commitBatch(bB,[csv('b02.csv',b02)],{scope:'BrandB',day:'2026-12-01',at:'2026-12-01T02:00:00Z'})).book;
  const revB=s.freeze.dailyReview(bB);
  assert.equal(revB.links[0].style,'K17');
  assert.equal(revB.links[0].masterBatch,'B00002');
  assert.equal(revB.links[0].lateBackfill,true);
  // 9 月末冻结：9 月 R02 可见，但绝不使用 12 月 B02 主档映射，保持未配款
  const snapB=await s.freeze.freezeAt(bB,{asOf:'2026-09-30T23:59:59+08:00',timeZone:'Asia/Shanghai',ruleVersion:'v1'});
  assert.equal(snapB.frozenBook.rows.size,1);
  const frozenR02=[...snapB.frozenBook.rows.values()][0];
  assert.equal(frozenR02.table,'R02');
  assert.equal(frozenR02.link,undefined);
  assert.ok(frozenR02.unbound);
  assert.equal(snapB.manifest.excludedBatches.length,1);
  assert.equal(snapB.manifest.excludedBatches[0].id,'B00002');
});

test('C1 反例B: 9月已存在款在12月修订标签、换图、改色码及新增评审后，跨加密备份恢复重放9月冻结逐款不变且不可覆写',async()=>{
  const rawZip=unzip(readFileSync(new URL('../示例/分开交图示例/原图.zip',import.meta.url)));
  const [imgA,imgB]=Object.values(rawZip).filter(x=>x.length>200);
  const hashA=await sha(imgA),hashB=await sha(imgB);
  const v=memVault();
  const pw='冻结隔离测试口令99';
  let lib=await v.create('BrandC',pw);

  // 9 月批次：K17（黑/M）、V1 评审、主图 A、标签 基础款 + 动销款
  const sepB02='款号,SKU编码,颜色,尺码,款名,款式角色,款式特征\nK17,K17M,黑,M,九月外套,动销款,基础款';
  const sepD01='款号,版次,评审时间,结果,原因\nK17,V1,2026-09-05 10:00:00,通过,版型利落';
  const parts1=await s.loadBatch([csv('b02.csv',sepB02),csv('d01.csv',sepD01),csv('rights.csv','素材代号,文件版本,授权版次,款号,文件摘要,用途,权限范围,到期日,授权依据\nA,V1,V1,K17,'+hashA+',训练,训练,2099-01-01,DEMO'),{name:'K17_正面平铺图.png',bytes:imgA}]);
  const plans1=s.defaults(parts1);
  const org1=await s.organize(parts1,plans1,{scope:'BrandC',day:'2026-09-10',book:lib.book});
  const ev1=s.registry.buildEvent(lib.book,org1.result,parts1,plans1,new Map(),{},undefined,{at:'2026-09-10T02:00:00Z'});
  lib=await v.save(lib,ev1);

  const spec={asOf:'2026-09-30T23:59:59+08:00',timeZone:'Asia/Shanghai',ruleVersion:'v1'};
  const snapBefore=await s.freeze.freezeAt(lib.book,{...spec,exportAt:'2026-10-01T00:00:00Z'});
  assert.equal(snapBefore.predictionInputs.length,1);
  assert.deepEqual(snapBefore.predictionInputs[0].designFeatureVector,[1,0,0,0]);
  assert.deepEqual(snapBefore.predictionInputs[0].photoHashes,[hashA]);
  assert.deepEqual(snapBefore.predictionInputs[0].colors,['黑']);
  assert.equal(snapBefore.predictionInputs[0].reviewCountAtCutoff,1);

  const store=s.freeze.createFreezeStore();
  store.commit(snapBefore);

  // 12 月修订：颜色 黑->炭黑、换图 A->B、改标签 基础款->图案款+结构款、新增 V2 评审
  const decB02='款号,SKU编码,颜色,尺码,款名,款式角色,款式特征\nK17,K17M,炭黑,M,九月外套,利润款,图案款、结构款';
  const decD01='款号,版次,评审时间,结果,原因\nK17,V2,2026-12-04 16:00:00,通过,十二月改版';
  const parts2=await s.loadBatch([csv('b02.csv',decB02),csv('d01.csv',decD01),{name:'K17_正面平铺图.png',bytes:imgB}]);
  const plans2=s.defaults(parts2);
  const org2=await s.organize(parts2,plans2,{scope:'BrandC',day:'2026-12-05',book:lib.book});
  const probe2=s.registry.buildEvent(lib.book,org2.result,parts2,plans2,new Map(),{},undefined,{at:'2026-12-05T02:00:00Z'});
  const acceptAll=Object.fromEntries([...probe2.conflicts.map(c=>[c.ref,'new']),['tag-0','new']]);
  const ev2=s.registry.buildEvent(lib.book,org2.result,parts2,plans2,new Map(),acceptAll,undefined,{at:'2026-12-05T02:00:00Z'});
  lib=await v.save(lib,ev2);
  assert.deepEqual(lib.book.cards.get('K17').labels.features.value,['图案款','结构款']);
  assert.equal(lib.book.cards.get('K17').images[0].hash,hashB);

  // 经过加密 .galaxy 备份恢复到全新库后重放 9 月冻结（导出时间不同），业务内容与签名逐款不变
  const backup=await v.backup(lib);
  const restored=await memVault().restore(backup,pw);
  const snapAfter=await s.freeze.freezeAt(restored.book,{...spec,exportAt:'2026-12-25T15:30:00Z'});
  assert.equal(snapAfter.contentHash,snapBefore.contentHash);
  assert.deepEqual(snapAfter.predictionInputs,snapBefore.predictionInputs);
  assert.deepEqual(snapAfter.manifest.identityMap,snapBefore.manifest.identityMap);
  assert.equal(snapAfter.manifest.excludedBatches.length,1);
  assert.equal(snapAfter.manifest.excludedBatches[0].id,'B00002');
  // 禁止覆写已有历史冻结快照
  assert.throws(()=>store.commit(snapAfter),/禁止.*覆盖/);

  // 首次可用时间缺失的来源不静默放行，记录未知并排除
  const unknownBook=structuredClone(restored.book);
  unknownBook.journal[0].meta.at='';
  const snapUnknown=await s.freeze.freezeAt(unknownBook,spec);
  assert.equal(snapUnknown.frozenBook.rows.size,0);
  assert.ok(snapUnknown.manifest.excludedBatches.some(x=>x.firstAvailableAt===null&&x.reason.includes('首次可用时间不明')));

  // 冻结 ZIP 产物仅含冻结清单、预测输入、对账总表（未指定 outcomeAsOf 不生成事后结果）
  const zipFiles=unzip(s.freeze.exportFrozenZip(snapAfter));
  assert.deepEqual(Object.keys(zipFiles).sort(),['冻结清单.json','对账总表.jsonl','预测输入.jsonl']);
});

test('C2: 聚合层级去重（45不翻倍成90）、不平与残缺分码标差额、多观察日不相加、旺店通三日分离与R01/R02不重复扣减',async()=>{
  const m=s.metrics;
  const b02='款号,SKU编码,颜色,尺码\nK17,K17M,黑,M\nK17,K17L,黑,L';
  // 1) 同店同品同日同口径：合计 45 + SKU 25/20 -> 复盘留3行，统计口径只算45
  const m02Ok=[
    '店铺,业务日,商品代号,统计口径,件数,款号,SKU编码,观察日',
    'S1,2026-09-08,G1,支付,45,K17,,2026-09-09',
    'S1,2026-09-08,G1,支付,25,K17,K17M,2026-09-09',
    'S1,2026-09-08,G1,支付,20,K17,K17L,2026-09-09',
    // 同日另一店铺合法保留
    'S2,2026-09-08,G1,支付,12,K17,,2026-09-09'
  ].join('\n');
  const p1=await s.loadBatch([csv('b02.csv',b02),csv('m02.csv',m02Ok)]);
  const r1=s.clean(p1,s.defaults(p1),{scope:'C2',day:'2026-09-30'});
  // 既有复盘层保留全部原始行
  assert.equal(s.journey.report(r1.rows).timeline.filter(x=>x.表==='M02').length,4);
  const agg1=m.aggregateSales(r1.rows,{cutoffDay:'2026-09-30'});
  assert.equal(agg1.discrepancies.length,0);
  const s1Fact=agg1.facts.find(f=>f.shop==='S1');
  const s2Fact=agg1.facts.find(f=>f.shop==='S2');
  assert.equal(s1Fact.qty,'45');
  assert.equal(s1Fact.level,'summary_verified_by_sku');
  assert.equal(s1Fact.rawRefs.length,3);
  assert.equal(s2Fact.qty,'12');

  // 2) 合计 45 与明细 25+18=43 不平 -> 标差额2，不擅选45也不分摊；残缺分码亦标缺失
  const m02Bad=[
    '店铺,业务日,商品代号,统计口径,件数,款号,SKU编码,观察日',
    'S1,2026-09-08,G1,支付,45,K17,,2026-09-09',
    'S1,2026-09-08,G1,支付,25,K17,K17M,2026-09-09',
    'S1,2026-09-08,G1,支付,18,K17,K17L,2026-09-09',
    'S3,2026-09-08,G2,支付,25,K17,K17M,2026-09-09'
  ].join('\n');
  const p2=await s.loadBatch([csv('b02.csv',b02),csv('m02.csv',m02Bad)]);
  const r2=s.clean(p2,s.defaults(p2),{scope:'C2',day:'2026-09-30'});
  const agg2=m.aggregateSales(r2.rows,{cutoffDay:'2026-09-30',expectedSkusByStyle:{K17:['K17M','K17L']},requireCompleteSkus:true});
  assert.equal(agg2.discrepancies.length,2);
  const bad1=agg2.facts.find(f=>f.shop==='S1');
  assert.equal(bad1.status,'discrepancy');assert.equal(bad1.qty,null);
  assert.deepEqual(bad1.discrepancy,{summary:'45',detailSum:'43',diff:'2'});
  const partial=agg2.facts.find(f=>f.shop==='S3');
  assert.equal(partial.status,'incomplete_breakdown');assert.equal(partial.qty,null);
  assert.deepEqual(partial.missingSkus,['K17L']);

  // 3) 同一业务事实两个观察日：取截止时可见最新观察日，不相加
  const m02Obs=[
    '店铺,业务日,商品代号,统计口径,件数,款号,观察日',
    'S1,2026-09-08,G1,净售,10,K17,2026-09-09',
    'S1,2026-09-08,G1,净售,8,K17,2026-09-15'
  ].join('\n');
  const p3=await s.loadBatch([csv('b02.csv',b02),csv('m02.csv',m02Obs)]);
  const r3=s.clean(p3,s.defaults(p3),{scope:'C2',day:'2026-09-30'});
  const atSep20=m.aggregateSales(r3.rows,{cutoffDay:'2026-09-20'});
  assert.equal(atSep20.facts.length,1);assert.equal(atSep20.facts[0].qty,'8');
  assert.equal(atSep20.superseded.length,1);
  const atSep10=m.aggregateSales(r3.rows,{cutoffDay:'2026-09-10'});
  assert.equal(atSep10.facts.length,1);assert.equal(atSep10.facts[0].qty,'10');
  assert.equal(atSep10.excluded.length,1);

  // 4) 旺店通销售日期 11-10、发货日期 11-11：发货归 11 日，缺支付时间不猜支付日，赠品/退货/退款/发货/净售分桶
  const wdtCsv='店铺编号,仓库编号,商家编码,商品名称,发货总量,单位名称,成交金额,销售日期,发货日期,赠品数量,退款量,退货量,当前退货量\n'+
    'S1,W1,00002,示例,20,件,378,2026-11-10,2026-11-11,2,1,3,2';
  const wdtFile=await inspectErpFile('wdt','csv',Buffer.from(wdtCsv),()=>Date.UTC(2026,11,24,4));
  prepareErpFile(wdtFile,undefined,()=>Date.UTC(2026,11,24,4),{timeZone:'Asia/Shanghai'});
  const wdtRow=wdtFile.result.list[0];
  const norm=m.normalizeErpSalesFact(wdtRow);
  assert.equal(norm.salesDate,'2026-11-10');
  assert.equal(norm.dispatchDate,'2026-11-11');
  assert.equal(norm.paymentDate,null);
  assert.equal(norm.paymentDateStatus,'missing');
  assert.equal(norm.metrics.dispatch.value,'20');
  assert.equal(norm.metrics.dispatch.date,'2026-11-11');
  assert.equal(norm.metrics.dispatch.includesGifts,true);
  assert.equal(norm.metrics.gifts.value,'2');
  assert.equal(norm.metrics.returns.value,'3');
  assert.equal(norm.metrics.refunds.value,'1');
  assert.equal(norm.metrics.netSales,null);

  // 5) 门店 R01 与 R02 同店同日同 SKU 一致时仅计一次、不重复扣退货；不一致标差额
  const r01='门店代号,业务日,SKU编码,销售件数,退货件数,净销售件数\nST1,2026-09-08,K17M,10,2,8\nST2,2026-09-08,K17M,10,2,8';
  const r02='门店代号,业务日,SKU编码,净销售件数,退货件数\nST1,2026-09-08,K17M,8,2\nST2,2026-09-08,K17M,6,2';
  const p5=await s.loadBatch([csv('b02.csv',b02),csv('r01.csv',r01),csv('r02.csv',r02)]);
  const r5=s.clean(p5,s.defaults(p5),{scope:'C2',day:'2026-09-30'});
  const agg5=m.aggregateSales(r5.rows,{cutoffDay:'2026-09-30'});
  const st1=agg5.facts.find(f=>f.shop==='ST1'),st2=agg5.facts.find(f=>f.shop==='ST2');
  assert.equal(st1.status,'ok');assert.equal(st1.qty,'8');assert.equal(st1.level,'store_r01_r02_deduped');
  assert.equal(st2.status,'discrepancy');assert.equal(st2.qty,null);
});

test('C2+B1: 计划上新日与首次实际可售日区分、[D0,D0+120) 窗口边界/未满/缺日/零销量分离、预测输入与事后结果零泄漏、单款不因多SKU重复计权',async()=>{
  const b02=[
    '款号,SKU编码,颜色,尺码,款名,款式角色,款式特征',
    'K17,K17-B-S,黑,S,测款夹克,利润款,图案款、质感款',
    'K17,K17-B-M,黑,M,测款夹克,利润款,图案款、质感款',
    'K17,K17-W-S,白,S,测款夹克,利润款,图案款、质感款',
    'K17,K17-W-M,白,M,测款夹克,利润款,图案款、质感款',
    'K18,K18-B-M,黑,M,仅计划款,动销款,基础款',
    'K19,K19-B-M,黑,M,未标特征款,引流款,',
    'K20,K20-B-M,黑,M,未知工艺款,利润款,图案款、绗缝'
  ].join('\n');
  const m04='决策号,业务时间,款号,颜色,渠道,结果,上新日\nDEC1,2026-08-20 10:00:00,K17,黑,天猫,批准,2026-08-28\nDEC2,2026-08-20 10:00:00,K18,黑,天猫,批准,2026-09-01';
  // K17 有独立核实的 2026-09-01 实际可售日和库存快照（晚于计划上新日 08-28），09-03 缺货；K18 无任何实际可售证据
  const m01=[
    '货主代号,仓代号,SKU编码,快照时间,库存量,可售量,单位',
    'O1,W1,K17-B-M,2026-09-01 09:00:00,20,20,件',
    'O1,W1,K17-B-M,2026-09-03 09:00:00,0,0,件'
  ].join('\n');
  // 销售覆盖窗口前（08-31）、D0（09-01）、真实零销量（09-02）、D0+119（12-29）、D0+120（12-30，不含！）
  const m02=[
    '店铺,业务日,商品代号,统计口径,件数,款号,观察日',
    'S1,2026-08-31,G17,净售,100,K17,2026-09-01',
    'S1,2026-09-01,G17,净售,10,K17,2026-09-02',
    'S1,2026-09-02,G17,净售,0,K17,2026-09-03',
    'S1,2026-12-29,G17,净售,5,K17,2026-12-30',
    'S1,2026-12-30,G17,净售,999,K17,2026-12-31'
  ].join('\n');

  // B1 单批独立测款导出：一款一行不因多 SKU 增权，未标/待核特征为 null 但保留在对账总表
  const singleParts=await s.loadBatch([csv('b02.csv',b02)]);
  const singleRes=s.clean(singleParts,s.defaults(singleParts),{scope:'ModelLab',day:'2026-08-25'});
  const batchExport=s.freeze.exportBatchModeling(singleRes,{timeZone:'Asia/Shanghai',ruleVersion:'v1'});
  assert.equal(batchExport.counts.totalStyles,4);
  assert.equal(batchExport.counts.modelingEligibleStyles,2);
  assert.equal(batchExport.counts.unlabeledOrExcludedStyles,2);
  const k17Sample=batchExport.predictionInputs.find(x=>x.style==='K17');
  assert.equal(k17Sample.sampleWeight,1);assert.equal(k17Sample.sampleCount,1);
  assert.equal(k17Sample.skuCount,4);assert.equal(k17Sample.colorCount,2);
  assert.deepEqual(k17Sample.designFeatureVector,[0,1,1,0]);
  assert.equal(k17Sample.styleRole,'利润款');
  assert.equal(batchExport.predictionInputs.find(x=>x.style==='K19').designFeatureVector,null);
  assert.equal(batchExport.predictionInputs.find(x=>x.style==='K20').designFeatureVector,null);
  assert.equal(batchExport.reconciliation.length,4);

  // 库内按时间推进：8 月预测前入 B02+M04，9-12 月陆续入库存与销量
  let book=s.registry.empty('ModelLab');
  book=(await commitBatch(book,[csv('b02.csv',b02),csv('m04.csv',m04)],{scope:'ModelLab',day:'2026-08-25',at:'2026-08-25T10:00:00+08:00'})).book;
  book=(await commitBatch(book,[csv('m01.csv',m01),csv('m02.csv',m02)],{scope:'ModelLab',day:'2026-12-31',at:'2026-12-31T20:00:00+08:00'})).book;

  // 8 月 26 日预测输入冻结，分别测无 outcomeAsOf、未满 120 天和满 120 天事后结果
  const inputsOnly=await s.freeze.freezeAt(book,{asOf:'2026-08-26T23:59:59+08:00',timeZone:'Asia/Shanghai',ruleVersion:'v1'});
  const withFull120=await s.freeze.freezeAt(book,{asOf:'2026-08-26T23:59:59+08:00',outcomeAsOf:'2027-01-05T23:59:59+08:00',
    timeZone:'Asia/Shanghai',ruleVersion:'v1',actualSellableDays:{K17:'2026-09-01'},refundBackfillCutoff:'2027-01-05'});
  // 预测输入与内容签名严禁受事后结果影响
  assert.equal(withFull120.contentHash,inputsOnly.contentHash);
  assert.deepEqual(withFull120.predictionInputs,inputsOnly.predictionInputs);
  assert.doesNotMatch(JSON.stringify(withFull120.predictionInputs),/999|2026-12-29|旺爆|平销|滞销/);

  const k17Out=withFull120.outcomes.find(x=>x.style==='K17');
  assert.equal(k17Out.eligible,false);assert.equal(k17Out.launch.windowComputable,true);
  assert.equal(k17Out.launch.d0,'2026-09-01');
  assert.equal(k17Out.launch.plannedLaunchDay,'2026-08-28');
  assert.equal(k17Out.launch.launchDelayDays,4);
  assert.equal(k17Out.window.start,'2026-09-01');
  assert.equal(k17Out.window.endInclusive,'2026-12-29');
  assert.equal(k17Out.window.endExclusive,'2026-12-30');
  assert.equal(k17Out.window.complete,true);
  assert.equal(k17Out.totalsByBasis['M02:净售'].qty,'15');
  assert.equal(k17Out.completeness.reportedDaysCount,3);
  assert.equal(k17Out.completeness.zeroSalesDaysCount,0);
  assert.equal(k17Out.completeness.positiveSalesDaysCount,0);
  assert.equal(k17Out.completeness.missingDaysCount,117);
  assert.deepEqual(k17Out.evidence.zeroInventoryObservedDays,['2026-09-03']);
  assert.equal(k17Out.evidence.refundBackfillCutoff,'2027-01-05');

  // K18 仅有计划上新日，不静默混入正式结果样本
  const k18Out=withFull120.outcomes.find(x=>x.style==='K18');
  assert.equal(k18Out.eligible,false);
  assert.equal(k18Out.launch.d0,null);
  assert.equal(k18Out.launch.proxyD0,'2026-09-01');
  assert.equal(k18Out.launch.d0Source,'planned_only_proxy');

  // 观察未满 120 天单独汇报，不混同于缺日或零销量
  const immature=s.metrics.compute120DayOutcome('K17',[...book.rows.values()],{timeZone:'Asia/Shanghai',outcomeAsOf:'2026-09-10T23:59:59+08:00',actualSellableDays:{K17:'2026-09-01'}});
  assert.equal(immature.window.complete,false);
  assert.equal(immature.completeness.maturity,'incomplete_window');
  assert.equal(immature.window.observedCalendarDays,10);
  assert.equal(immature.window.remainingWindowDays,110);
  assert.equal(immature.completeness.zeroSalesDaysCount,0);
  assert.equal(immature.completeness.missingDaysCount,8);

  // 导出 ZIP 严格分文件输出 预测输入.jsonl 与 事后结果.jsonl
  const files=unzip(s.freeze.exportFrozenZip(withFull120));
  assert.deepEqual(Object.keys(files).sort(),['事后结果.jsonl','冻结清单.json','对账总表.jsonl','预测输入.jsonl']);
  assert.doesNotMatch(Buffer.from(files['预测输入.jsonl']).toString(),/999|totalsByBasis|stockoutDays/);
  assert.match(Buffer.from(files['事后结果.jsonl']).toString(),/"qty":"15"/);
});

test('C1+C2 补充: 12月开发转款与人工补配不回泄9月冻结，同日时分截止过滤生效，跨时区首120天到期边界准确',async()=>{
  const b02='款号,SKU编码,颜色,尺码\nK17,K17M,黑,M';
  const d01='开发号,版次,评审时间,结果,原因\nDK99,V1,2026-09-10 10:00:00,通过,上午评审\nDK99,V2,2026-09-30 23:30:00,通过,深夜评审';
  const c03='仓代号,检验批,SKU编码,实退量,实检量,可复架量\nW1,01,ERP99,4,4,3';
  const bridge='来源,来源编号,款号,生效日\n开发转款,DK99,K17,2026-08-01';
  let book=s.registry.empty('BrandTZ');
  book=(await commitBatch(book,[csv('b02.csv',b02),csv('d01.csv',d01),csv('c03.csv',c03)],
    {scope:'BrandTZ',day:'2026-09-30',at:'2026-09-30T03:00:00Z'})).book;
  // 12 月补开发转款和人工补配 ERP99 -> K17
  book=(await commitBatch(book,[csv('b01.csv',bridge)],{scope:'BrandTZ',day:'2026-12-05',at:'2026-12-05T02:00:00Z'})).book;
  const unboundC03=[...book.rows.values()].find(r=>r.table==='C03');
  const resolvedEv=s.registry.resolveEvent(book,unboundC03,{style:'K17',evidence:s.linker.descriptor(unboundC03),remember:true,from:'',to:''});
  resolvedEv.meta.at='2026-12-06T02:00:00Z';
  book=s.registry.stage(book,resolvedEv);
  // 日常复盘中 DK99 与 ERP99 均已回连 K17
  const daily=s.freeze.dailyReview(book);
  assert.equal(daily.links.filter(x=>['D01','C03'].includes(x.table)&&x.style==='K17').length,3);
  // 冻结在 2026-09-30T12:00:00+08:00：12月转款与人工补配均不可见，且 23:30:00 的深夜评审晚于 12:00:00 被排除
  const snap=await s.freeze.freezeAt(book,{asOf:'2026-09-30T12:00:00+08:00',timeZone:'Asia/Shanghai',ruleVersion:'v1'});
  const frozenRows=[...snap.frozenBook.rows.values()];
  assert.equal(frozenRows.filter(r=>r.table==='D01').length,1);
  assert.equal(frozenRows.find(r=>r.table==='D01').values.版次,'V1');
  assert.equal(frozenRows.find(r=>r.table==='D01').link,undefined);
  assert.equal(frozenRows.find(r=>r.table==='C03').link,undefined);
  assert.ok(snap.manifest.exclusions.some(x=>x.table==='D01'&&x.reason.includes('晚于预测时刻')));
  // 跨时区首 120 天窗口边界：同一时刻 2026-12-29T04:00:00Z，上海为 12-29（满 120 天），洛杉矶为 12-28（第 119 天，未满）
  const shOut=s.metrics.compute120DayOutcome('K17',[],{timeZone:'Asia/Shanghai',outcomeAsOf:'2026-12-29T04:00:00Z',actualSellableDays:{K17:'2026-09-01'}});
  const laOut=s.metrics.compute120DayOutcome('K17',[],{timeZone:'America/Los_Angeles',outcomeAsOf:'2026-12-29T04:00:00Z',actualSellableDays:{K17:'2026-09-01'}});
  assert.equal(shOut.window.complete,true);assert.equal(shOut.window.observedCalendarDays,120);assert.equal(shOut.window.remainingWindowDays,0);
  assert.equal(laOut.window.complete,false);assert.equal(laOut.window.observedCalendarDays,119);assert.equal(laOut.window.remainingWindowDays,1);
});


test('N14 T07 异色待核与品牌约束在加密备份恢复后继续生效',async()=>{
  const vault=memVault(),scope='RestoredTags',pw='合成备份恢复测试口令26';
  let session=await vault.create(scope,pw);
  const step=async(book,raw,day)=>{
    const parts=await s.loadBatch([csv('模拟.csv','品牌,款号,SKU编码,颜色,尺码,款式特征\n'+raw)]);
    const plans=s.defaults(parts);
    const {result}=await s.organize(parts,plans,{scope,day,book});
    return s.registry.buildEvent(book,result,parts,plans,new Map(),{},undefined,{at:day+'T02:00:00Z'});
  };
  session=await vault.save(session,await step(session.book,'甲牌,K17,K17M,黑,M,基础款','2026-08-25'));
  session=await vault.save(session,await step(session.book,'甲牌,K17,K17W,白,M,图案款','2026-09-05'));
  const {book}=await memVault().restore(await vault.backup(session),pw);
  await assert.rejects(step(book,'乙牌,K17,K17L,黑,L,基础款','2026-09-16'),/品牌/);
  const snap=async day=>(await s.freeze.freezeAt(book,{asOf:day+'T23:59:59+08:00',timeZone:'Asia/Shanghai',ruleVersion:'v1'})).predictionInputs[0];
  assert.equal((await snap('2026-08-31')).designFeatureStatus,'confirmed');
  const card=await snap('2026-09-10');
  assert.deepEqual([card.designFeatureStatus,card.designFeatureVector,card.modelingEligible],['hold',null,false]);
});
