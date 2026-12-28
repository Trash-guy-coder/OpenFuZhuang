// v0.16.1 跨入口复验。合成源文件进，读回正式 Excel、累计档案和冻结 ZIP。
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,copyFileSync,writeFileSync,readdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {openFreezeDirectory,studio as s,workbook,XLSX,unzip} from '../node.mjs';
import {inspectErpFile,prepareErpFile} from '../../数据准备/erp-file.mjs';
import {reportWorkbook} from '../../数据准备/report-workbook.mjs';
import {reportName} from '../../数据准备/report-file.mjs';

const scope='Audit',timeZone='Asia/Shanghai',clock=()=>Date.UTC(2026,11,24,4);
const master='款号,SKU编码,颜色,尺码\nK17,K17M,黑,M\nK18,K18M,白,M';
const two=master+'\nK17,K17L,黑,L';
const empty=()=>s.registry.empty(scope);
const jsonl=(zip,name)=>Buffer.from(unzip(zip)[name]).toString().trim().split('\n').filter(Boolean).map(x=>JSON.parse(x));
async function batch(texts,book=empty(),day='2026-09-30',at=day+'T03:00:00Z',options={}){
  const parts=await s.loadBatch(texts.map((text,i)=>({name:'模拟'+i+'.csv',bytes:Buffer.from(text)})));
  const plans=s.defaults(parts);
  const {result}=await s.organize(parts,plans,{scope,day,book,...options});
  const build=(choice={},r=result)=>s.registry.buildEvent(book,r,parts,plans,new Map(),choice,undefined,{at,timeZone});
  return {parts,plans,result,build,save:(...args)=>s.registry.stage(book,build(...args))};
}
const foundation=async (raw=two)=>(await batch([raw],empty(),'2026-08-25')).save();
const frozen=async (book,extra={})=>s.freeze.exportFrozenZip(await s.freeze.freezeAt(book,{
  asOf:'2026-08-31T23:59:59+08:00',timeZone,ruleVersion:'R1',outcomeAsOf:'2027-02-01T12:00:00+08:00',
  actualSellableDays:{K17:'2026-09-08',K18:'2026-09-08'},requireCompleteSkus:true,...extra
}));
const outcomes=async (book,extra)=>jsonl(await frozen(book,extra),'事后结果.jsonl');
const m02='店铺,业务日,商品代号,统计口径,件数,款号,SKU编码,观察日,金额';
const sale=(q,sku='',obs='09',style='K17',amount='')=>['S1','2026-09-08','G1','净售',q,style,sku,'2026-09-'+obs,amount].join(',');
const table=(...rows)=>[m02,...rows].join('\n');
const qty=o=>o.totalsByBasis['M02:净售']?.qty;

test('T01 T02 N33 同一错款跨入口必须只出现在待核页，正确行留在正式页',async()=>{
  const store=['local','burgeon','qinsi'];
  const tasks=[
    ['M02',['local','other','jst','wdt','km','jackyun','wanliniu','wdgj','guanyi'],table(sale(10,'K17M','09','K18'))],
    ['R01',store,'门店代号,业务日,SKU编码,销售件数,退货件数,净销售件数,款号\nST1,2026-09-08,K17M,10,2,8,K18'],
    ['R02',store,'门店代号,业务日,SKU编码,净销售件数,款号\nST1,2026-09-08,K17M,8,K18']
  ];
  for(const [type,entries,text] of tasks)for(const id of entries){
    const arr=t=>t.split('\n').map(x=>x.split(','));
    const sales=arr(text);sales.push(sales[1].map(x=>x==='K18'?'K17':x==='2026-09-08'?'2026-09-07':x));
    const f=await inspectErpFile(id,'xlsx',Buffer.from(workbook({商品:arr(master),经营:sales})),clock);
    try{
      const v=prepareErpFile(f,undefined,clock,{timeZone});
      assert.deepEqual([v.read,v.kept,v.held],[4,3,1],id+type);
      const wb=XLSX.read(reportWorkbook(f.result),{type:'buffer'});
      const read=name=>XLSX.utils.sheet_to_json(wb.Sheets[name]);
      assert.deepEqual(read(reportName(type)).map(x=>x.款号),['K17']);
      const [held]=read('待核明细');
      assert.match(held.待核原因,/款号/);
      assert.deepEqual([held.冲突原表值,held.冲突商品表值],['款号 K18','款号 K17']);
      assert.ok(held.商品表原行);
      assert.equal(v.skuChecks.conflict,1);
    }finally{f.close?.()}
  }
});

test('T03 T04 N34 新版整款或完整分码替代前版，不混算，乱序同值，残缺待核',async()=>{
  const b=await foundation(),prev=[sale(10),sale(6,'K17M'),sale(4,'K17L')];
  const newer=[sale(5,'K17M','15'),sale(3,'K17L','15')];
  for(const latest of [[sale(8,'','15')],newer,[sale(8,'','15'),...newer]]){
    for(const chunks of [[[...prev,...latest]],[[...latest,...prev].reverse()],[prev,latest],[latest,prev]]){
      let current=b;
      for(const lines of chunks)current=(await batch([table(...lines)],current)).save();
      const [o]=await outcomes(current);
      assert.equal(qty(o),'8');assert.equal(o.discrepancies.length,0);
      assert.equal(o.supersededObservations.length,3);
    }
  }
  const [partial]=await outcomes((await batch([table(...prev,newer[0])],b)).save());
  assert.equal(qty(partial),undefined);assert.ok(partial.discrepancies.length);
});

test('N02 同商品异款不得交叉核准，整表和逐款都挂起，顺序及拆批不影响结论',async()=>{
  const a=sale(10),b=sale(10,'K18M','09','K18');
  for(const pair of [[a,b],[b,a]]){
    const v=await batch([table(...pair)],await foundation());
    const all=s.metrics.aggregateSales(v.result.rows);
    assert.ok(all.discrepancies.length);assert.ok(!all.facts.some(f=>f.status==='ok'));
    const split=(await batch([table(pair[1])],(await batch([table(pair[0])],await foundation())).save())).save();
    for(const book of [v.save(),split])for(const o of await outcomes(book)){
      assert.equal(qty(o),undefined);assert.ok(o.discrepancies.length);
    }
  }
});

test('N14 同一库拒收另一明确品牌，同名允许，未提供时保留既有品牌',async()=>{
  const b=await foundation('品牌,款号,SKU编码,颜色,尺码\n甲牌,K17,K17M,黑,M');
  const sales='品牌,门店代号,业务日,SKU编码,净销售件数\n甲牌,ST1,2026-09-08,K17M,9';
  const next=(await batch([sales],b)).save();
  const archive=s.registry.exportBook(next);
  assert.ok(!Buffer.from(unzip(archive)['批次索引.json']).toString().includes('甲牌'));
  await assert.rejects(async()=>(await batch([sales.replace('甲牌','乙牌').replace('09-08','09-09')],next)).save(),/品牌/);
  assert.equal((await outcomes(next))[0].totalsByBasis['R02:净售'].qty,'9');
});

const input=async (book,asOf)=>jsonl(await frozen(book,{asOf,outcomeAsOf:null}),'预测输入.jsonl')[0];
test('T07 已确认标签遇异色冲突要保留待核，历史时点不变，显式处理可恢复',async()=>{
  const black='款号,SKU编码,颜色,尺码,款式特征\nK17,K17M,黑,M,基础款';
  const v=await batch([black+'\nK17,K17W,白,M,图案款'],await foundation(black),'2026-09-05');
  const saved=v.save(),aug='2026-08-31T23:00:00+08:00',sep='2026-09-10T23:00:00+08:00';
  assert.equal((await input(saved,aug)).designFeatureStatus,'confirmed');
  const card=jsonl(s.registry.exportBook(saved),'款式档案.jsonl')[0];
  assert.equal(card.特征待核,true);assert.match(card.特征待核原因,/异色/);
  const hold=await input(saved,sep);
  assert.deepEqual([hold.designFeatureStatus,hold.designFeatureVector,hold.modelingEligible],['hold',null,false]);
  const later=await batch([black],saved,'2026-09-15');
  assert.equal(later.build().changed,false);
  const again=await batch([black+'\nK17,K17W,白,M,图案款'],saved,'2026-09-20');
  const res=s.tags.apply(again.result,s.tags.file(again.result,new Map([['K17',{role:'利润款',features:['基础款'],resolved:true}]])));
  const resolved=again.save({'tag-0':'new'},res);
  assert.equal((await input(resolved,'2026-09-22T23:00:00+08:00')).modelingEligible,true);
  assert.equal((await input(resolved,sep)).modelingEligible,false);
});

test('N01 只有深夜评审提供标签时，中午冻结不得接收派生标签',async()=>{
  const text='款号,版次,评审时间,结果,原因,款式角色,款式特征\nK17,V1,2026-09-30 23:30:00,通过,样本,利润款,图案款';
  const book=(await batch([text],await foundation())).save();
  const noon=await input(book,'2026-09-30T12:00:00+08:00');
  assert.deepEqual([noon.reviewCountAtCutoff,noon.styleRole,noon.designFeatureVector,noon.modelingEligible],[0,null,null,false]);
  const late=await input(book,'2026-09-30T23:55:00+08:00');
  assert.deepEqual([late.reviewCountAtCutoff,late.styleRole,late.designFeatureVector],[1,'利润款',[0,1,0,0]]);
});

test('N03 N17 来源和渠道空白混有明确明细则不累加，范围确定时正常计入',async()=>{
  const b=await foundation();
  const h='平台,店铺,业务日,商品代号,商品访客数,支付件数,支付金额,款号,流量来源';
  const g='抖音,S1,2026-09-08,G1,100,10,1000,K17,';
  const a='抖音,S1,2026-09-08,G1,70,6,600,K17,搜索';
  const d='抖音,S1,2026-09-08,G1,30,4,400,K17,推荐';
  const r1='门店代号,业务日,SKU编码,销售件数,退货件数,净销售件数,渠道\nST1,2026-09-08,K17M,10,2,8,门店';
  const r2='门店代号,业务日,SKU编码,净销售件数,退货件数,渠道\nST1,2026-09-08,K17M,8,2,';
  for(const texts of [[[h,g,a,d].join('\n')],[r1,r2]]){
    const [out]=await outcomes((await batch(texts,b)).save());
    assert.equal(out.discrepancies[0].level,'unresolved_scope');
    assert.deepEqual(out.totalsByBasis,{});
  }
  const [ok]=await outcomes((await batch([[h,a,d].join('\n'),r1,r2+'门店'],b)).save());
  assert.equal(ok.totalsByBasis['E01:支付'].qty,'10');
  assert.equal(ok.totalsByBasis['R01+R02:净售'].qty,'8');
  assert.equal(ok.discrepancies.length,0);
});

test('N26 新版待核不覆盖已核值，不污染历史，更新已核版本后不再提醒',async()=>{
  const old=(await batch([table(sale(10))],await foundation(),'2026-09-09')).save();
  const pending=await batch([table(sale(8,'','15'),sale(9,'','15')),
    '款号,版次,评审时间,结果,原因\nK17,V2,2026-09-15,通过,样本'],old,'2026-09-15');
  const newer=pending.save();
  const [early]=await outcomes(newer,{outcomeAsOf:'2026-09-14T23:59:59+08:00'});
  assert.equal(qty(early),'10');assert.equal(early.discrepancies.length,0);
  const [late]=await outcomes(newer);
  assert.equal(qty(late),'10');assert.equal(late.discrepancies[0].status,'pending_revision');
  assert.equal(late.discrepancies.length,1);
  const [fixed]=await outcomes((await batch([table(sale(7,'','16'))],newer)).save());
  assert.equal(qty(fixed),'7');assert.equal(fixed.discrepancies.length,0);
});

test('T07 分两次分别导入黑、白时仍暂停，N01 早到角色和晚评特征分别冻结',async()=>{
  const head='款号,SKU编码,颜色,尺码,款式特征\n';
  const first=await foundation(head+'K17,K17M,黑,M,基础款');
  const b=(await batch([head+'K17,K17W,白,M,图案款'],first)).save();
  const when='2026-09-30T12:00:00+08:00';
  assert.equal((await input(b,when)).designFeatureStatus,'hold');
  const reviews='款号,版次,评审时间,结果,原因,款式角色,款式特征\nK17,V1,2026-09-30 10:30:00,通过,样本,利润款,\nK17,V2,2026-09-30 23:30:00,通过,样本,,图案款';
  const noon=await input((await batch([reviews],await foundation())).save(),when);
  assert.deepEqual([noon.reviewCountAtCutoff,noon.styleRole,noon.designFeatureVector],[1,'利润款',null]);
});

test('T05 N04 售后回补按首次可用日和观察日双重截断，归因不同分组列示',async()=>{
  const c=(n,obs,method='按支付日')=>'店铺,业务日,款号,动作,件数,观察日,归因方式\nS1,2026-09-08,K17,实退,'+n+',2026-09-'+obs+','+method;
  const a=(await batch([c(1,'09')],await foundation(),'2026-09-09')).save();
  const b=(await batch([c(3,'15')],a,'2026-09-15')).save();
  const late=(await batch([c(7,'10')],b,'2026-09-18')).save();
  for(const [day,n] of [['10','1'],['16','3'],['20','3']]){
    const [o]=await outcomes(late,{refundBackfillCutoff:'2026-09-'+day});
    assert.deepEqual(o.afterSaleTotals,{实退:n});
  }
  const [o]=await outcomes((await batch([c(2,'16','按退回日')],late)).save());
  assert.deepEqual(o.afterSaleTotals,{});
  assert.deepEqual(o.afterSaleByAttribution.map(x=>x.qty).sort(),['2','3']);
});

test('T06 N29 N37 退款不补净售日，事后结果保留可逐日复核的量',async()=>{
  const date=i=>new Date(Date.UTC(2026,8,8+i)).toISOString().slice(0,10);
  const days=Array.from({length:120},(_,i)=>['S1',date(i),'G1',i?'退款':'净售',i?'1':'0','K17','',date(i),''].join(','));
  const [o]=await outcomes((await batch([table(...days,sale(2).replace('净售','退款'))],await foundation(),'2027-01-06')).save(),{channelByShop:{S1:'天猫'}});
  assert.equal(o.window.complete,true);
  const q=o.completeness;
  assert.deepEqual([q.reportedDaysCount,q.missingDaysCount,q.zeroSalesDaysCount,q.positiveSalesDaysCount],[1,119,1,0]);
  assert.equal(o.totalsByBasis['M02:退款'].qty,'121');
  assert.equal(o.evidence.dailyFacts.filter(f=>f.businessDay===date(0)).length,2);
  assert.equal(o.evidence.dailyFacts.find(f=>f.businessDay===date(118)).qty,'1');
});

test('T08 T09 销售日和发货日回读，支付、成交独立配金额',async()=>{
  const h='店铺编号,仓库编号,商家编码,商品名称,发货总量,单位名称,成交金额,销售日期,发货日期,净销售件数';
  const f=await inspectErpFile('wdt','csv',Buffer.from(h+'\nS1,W1,00002,样本,20,件,378,2026-11-10,2026-11-11,17'),clock);
  try{
    prepareErpFile(f,undefined,clock,{timeZone});
    const rec=f.result.list[0],book=XLSX.read(reportWorkbook(f.result),{type:'buffer'});
    const [r]=XLSX.utils.sheet_to_json(book.Sheets[reportName(rec.table)]);
    assert.deepEqual([r.销售日期,r.业务日,r.日期口径],['2026-11-10','2026-11-11','发货日期']);
    assert.equal(s.metrics.normalizeErpSalesFact(rec).metrics.netSales.date,r.销售日期);
  }finally{f.close?.()}
  const v=await batch(['平台,店铺,日期,商品ID,商品访客数,商品浏览量,支付件数,成交件数,成交金额,成交人数\n淘宝,S1,2026-09-08,G1,200,300,20,15,2380,12']);
  assert.deepEqual(s.metrics.aggregateSales(v.result.rows).facts.map(x=>[x.basis,x.qty,x.amount]),[['支付','20',null],['成交','15','2380']]);
});

test('T14 N23 受评名单限验证款，同一时刻的两种写法仅允许一次冻结',async()=>{
  const truth={T:['基础款'],V:['基础款'],X:['图案款']};
  const run=styles=>s.visionEval.evaluateDoubleBlind({styles,predictions:{T:['基础款']},designerA:truth,designerB:truth,trainStyles:['T'],valStyles:['V']});
  assert.equal(run(['V']).classes.基础款.recall,0);
  for(const k of ['T','X'])assert.throws(()=>run([k,'V']),/验证集/);
  const b=await foundation(),store=s.freeze.createFreezeStore();
  const snap=asOf=>s.freeze.freezeAt(b,{asOf,timeZone,ruleVersion:'R1'});
  const a=await snap('2026-08-31T23:59:59+08:00'),z=await snap('2026-08-31T15:59:59Z');
  assert.equal(a.contentHash,z.contentHash);store.commit(a);
  assert.throws(()=>store.commit(z),/禁止.*覆盖/);
});

test('N15 N16 拦截行不计入，金额不平或严格要求完整分码时禁止核准',async()=>{
  const master=await foundation();
  const x=await batch([table(sale(10,'','09','K17','100'),sale(10,'K17M','09','K17','50'))],master);
  const agg=s.metrics.aggregateSales(x.result.rows);
  assert.equal(agg.discrepancies[0].level,'amount_mismatch');
  assert.equal(s.metrics.aggregateSales([{...x.result.rows[0],blocked:true}]).facts.length,0);
  const y=await batch([table(sale(10),sale(10,'K17M'))],master);
  const [o]=await outcomes(y.save());
  assert.deepEqual(o.discrepancies[0].missingSkus,['K17L']);
  assert.equal(qty(o),undefined);
});

test('N01 早晚两次评审有共同且独立的依据时只采信截止前的部分，行序无关',async()=>{
  const h='款号,版次,评审时间,结果,原因,款式角色,款式特征';
  const a='K17,V1,2026-09-30 10:00:00,通过,样本,利润款,基础款';
  const b='K17,V2,2026-09-30 22:00:00,通过,样本,利润款,基础款、结构款';
  for(const pair of [[a,b],[b,a]]){
    const book=(await batch([[h,...pair].join('\n')],await foundation())).save();
    const noon=await input(book,'2026-09-30T12:00:00+08:00');
    assert.deepEqual([noon.reviewCountAtCutoff,noon.styleRole,noon.designFeatureVector],[1,'利润款',[1,0,0,0]]);
    const late=await input(book,'2026-09-30T23:00:00+08:00');
    assert.deepEqual([late.reviewCountAtCutoff,late.styleRole,late.designFeatureVector],[2,'利润款',[1,0,0,1]]);
  }
});

test('R5 目录冻结跨实例、重启与恢复备份后仍拒绝同键覆盖，损坏时停止读取',async t=>{
  const root=mkdtempSync(join(tmpdir(),'ofz-snapshot-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const dir=join(root,'库'),restored=join(root,'还原');
  const a=openFreezeDirectory(dir),b=openFreezeDirectory(dir);
  const snap=await s.freeze.freezeAt(await foundation(),{asOf:'2026-08-31T23:59:59+08:00',timeZone,ruleVersion:'R1'});
  assert.equal(s.freeze.createFreezeStore().storage,'memory');
  assert.equal(a.storage,'directory');
  const {snapshotKey:key}=a.commit(snap);
  assert.throws(()=>b.commit({...snap,contentHash:'changed'}),/禁止.*覆盖/);
  writeFileSync(join(dir,'.unfinished.tmp'),'');
  assert.deepEqual(b.list(),[key]);
  const url=new URL('../node.mjs',import.meta.url).href;
  const child=spawnSync(process.execPath,['--input-type=module','-e',
    'import {openFreezeDirectory} from '+JSON.stringify(url)+';const d=openFreezeDirectory(process.argv[1]),v=d.get(d.list()[0]);'+
    'console.log(v.contentHash);d.commit(v)',dir],{encoding:'utf8'});
  assert.equal(child.stdout.trim(),snap.contentHash);assert.match(child.stderr,/禁止.*覆盖/);
  mkdirSync(restored);
  for(const file of readdirSync(dir))copyFileSync(join(dir,file),join(restored,file));
  const copy=openFreezeDirectory(restored);
  assert.deepEqual(copy.get(key),JSON.parse(JSON.stringify(b.get(key))));
  assert.throws(()=>copy.commit(snap),/禁止.*覆盖/);
  writeFileSync(join(restored,readdirSync(restored).find(f=>f.endsWith('.json'))),'{}');
  assert.throws(()=>copy.get(key),/损坏/);
  assert.equal(a.get(key).contentHash,snap.contentHash);
});
