// 生产准入的反例和正对照。只用合成资料和公开演练，不触及正式库。
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {studio as s,XLSX,unzip} from '../node.mjs';
import {makeDeskAssistant} from '../assistant.js';
import {planIntake,checkOutputFolder} from '../batch-tools.js';
import {inspectErpFile,prepareErpFile} from '../../数据准备/erp-file.mjs';
import {fileSource} from '../../数据准备/report-sources.mjs';
import {reportWorkbook} from '../../数据准备/report-workbook.mjs';

const day='2026-09-10',scope='Sample',timeZone='Asia/Shanghai',plus=i=>s.metrics.addDays(day,i);
const master='款号,SKU编码,颜色,尺码,款式特征,款式角色\nK17,K17M,黑,M,基础款,利润款';
const spec={asOf:'2026-08-31T23:59:59+08:00',outcomeAsOf:'2027-02-01T12:00:00+08:00',timeZone,channelByShop:{S1:'天猫'},actualSellableDays:{K17:{天猫:day}}};
async function batch(book,date,...texts){
  const parts=await s.loadBatch(texts.map((x,i)=>({name:'模拟'+i+'.csv',bytes:Buffer.from(x)})),[],{book});
  const plans=s.defaults(parts);
  for(const p of parts)assert.deepEqual(s.verify(p,plans[p.id]),[]);
  const {result}=await s.organize(parts,plans,{scope,day:date,book});
  const event=()=>s.registry.buildEvent(book,result,parts,plans,new Map(),{},undefined,{at:date+'T04:00:00Z',timeZone});
  const save=()=>{
    assert.equal(result.stats.hold,0);
    const e=event();assert.equal(e.pending,0);
    return e.changed?s.registry.stage(book,e):book;
  };
  return {result,event,save};
}
const put=async(...args)=>(await batch(...args)).save();
const base=()=>put(s.registry.empty(scope),'2026-08-25',master);
const sales='店铺,业务日,商品代号,统计口径,件数,款号,SKU编码,观察日';
const line=(n,sku='K17M',i=0,shop='S1')=>[shop,plus(i),'P1','净售',n,'K17',sku,plus(i)].join(',');
const freeze=(book,x)=>s.freeze.freezeAt(book,{...spec,...x});
const outcome=async(book,x)=>(await freeze(book,x)).outcomes[0];
const row=(id,table,values)=>({table,id,values,link:{款号:'K17'},zone:'common',status:'ok'});
const erp='ERP来源,店铺,业务日,日期口径,SKU编码,观察日,销售口径确认,款号,销售日期,发货日期,净销售件数,发货总量,单位';
const tail=',K17M,2026-09-12,已核实,K17,2026-09-10,2026-09-11,17,20,件';
const a='wdt,S1,2026-09-10,销售日期'+tail,b='wdt,S1,2026-09-11,发货日期'+tail;
test('A02 业务事件跨视角、倒序分批、同批、重放与独立同数',async()=>{
  const start=await base();
  for(const sets of [[[a]],[[b]],[[a,b]],[[a],[b]],[[b],[a]],[[a],[a]],[[a],[b.replace('S1','S2')]]]){
    let book=start;
    for(const set of sets)book=await put(book,plus(5),[erp,...set].join('\n'));
    const pair=sets.flat().some(r=>r.includes('S2'));
    const snap=await freeze(book,{channelByShop:{S1:'天猫',S2:'天猫'}});
    const o=JSON.parse(Buffer.from(unzip(s.freeze.exportFrozenZip(snap))['事后结果.jsonl']).toString());
    assert.equal(o.totalsByBasis['ERP-SKU:净售'].qty,pair?'34':'17');
    assert.equal(o.totalsByBasis['ERP-SKU:发货'].qty,pair?'40':'20');
    assert.equal(o.discrepancies.length,0);
    if(!pair&&new Set(sets.flat()).size===2)assert.ok(o.evidence.dailyFacts.every(f=>f.rawRefs.length===2));
  }
});
test('A02 部分交叠、未证范围及指标修订均留证，不按数值猜配',async()=>{
  const rows=(await batch(await base(),plus(6),[erp,a,b].join('\n'))).result.rows.filter(r=>r.table==='ERP-SKU');
  const agg=options=>s.metrics.aggregateSales(rows,options);
  const [x,y]=rows;
  assert.equal(agg({erpRanges:{[x.id]:'A',[y.id]:'B'}}).facts.length,4);
  assert.equal(agg({erpRanges:{[x.id]:'A'}}).discrepancies.length,2);
  y.values.净销售件数='19';
  const p=agg();
  assert.equal(p.discrepancies.length,1);assert.equal(p.discrepancies[0].qty,null);
  assert.deepEqual(p.discrepancies[0].refs,[x.id,y.id]);
  assert.equal(p.facts.find(f=>f.basis==='发货').qty,'20');
  y.values.观察日=plus(4);
  const q=agg();assert.equal(q.facts[0].qty,'19');assert.equal(q.superseded.length,2);
});
test('B01 自动与显式渠道对数量、金额、缺码和待核修订分别追溯',async()=>{
  const start=await put(s.registry.empty(scope),'2026-08-25',master+'\nK17,K17L,黑,L,基础款,利润款');
  for(const [table,n] of [[[sales,line(10,''),line(4),line(5,'K17L')],3],
    [[sales+',金额',line(9,'')+',100',line(4)+',40',line(5,'K17L')+',50'],3],[[sales,line(9)],1]]){
    const book=await put(start,plus(3),table.join('\n'));
    for(const channel of [undefined,'天猫']){
      const o=await outcome(book,{channel,requireCompleteSkus:true});
      assert.equal(o.completeness.discrepancyCount,1);assert.equal(o.discrepancies[0].refs.length,n);
      assert.equal(o.evidence.dailyFacts[0].qty,null);assert.equal(o.eligible,false);
    }
  }
  const one=row('x','M02',{业务日:day,店铺:'S1',商品代号:'G1',统计口径:'净售',件数:'2'});
  const o=s.metrics.compute120DayOutcome('K17',[one],{...spec,actualSellableDays:{K17:{天猫:day,抖音:day}},
    saleReviews:[{prior:'x',day,batch:'B2'}]});
  assert.deepEqual(o.byLaunchChannel.map(x=>x.completeness.discrepancyCount).sort(),[0,1]);
});
test('B02 B03 应报店日、关店休业、预售核销与最终资格',()=>{
  const make=(i,shop)=>row(shop+i,'M02',{业务日:plus(i),店铺:shop,商品代号:'G1',统计口径:'净售',件数:i<0?'1':'0'});
  const days=Array.from({length:120},(_,i)=>i),full=days.flatMap(i=>[make(i,'S1'),make(i,'S2')]);
  const run=(rows,extra)=>s.metrics.compute120DayOutcome('K17',rows,{...spec,channelByShop:{S1:'天猫',S2:'天猫'},...extra});
  const alternating=days.map(i=>make(i,i%2?'S1':'S2')),o=run(alternating),c=o.completeness;
  assert.deepEqual([c.expectedShopDays,c.reportedShopDays,c.missingShopDays,c.completeDaysCount,c.zeroSalesDaysCount],[240,120,120,0,0]);
  assert.equal(o.eligible,false);
  assert.equal(run(full).eligible,true);
  const calendar={S2:{through:plus(1),closedDays:[day]}};
  const closed=run([...days.map(i=>make(i,'S1')),make(1,'S2')],{shopCalendar:calendar});
  assert.equal(closed.completeness.expectedShopDays,121);assert.equal(closed.eligible,true);
  const prior=make(-1,'S1'),raw=run([prior,...full]);
  assert.equal(raw.launch.startConflict,true);assert.ok(raw.window);assert.equal(raw.launch.officialSampleEligible,false);
  const proof={presaleProof:{K17:{天猫:{approved:true,from:plus(-2),through:plus(-1),ref:'预售登记单'}}}};
  assert.equal(run([prior,...full],proof).eligible,true);
  assert.equal(run([prior,...alternating],proof).eligible,false);
  assert.equal(run(full,{channelByShop:{},actualSellableDays:{K17:day}}).eligible,false);
});
test('B04 有效期区分新增与补录，追加事后版本保留旧快照',async()=>{
  const before=await put(await base(),plus(3),sales+'\n'+line(9));
  const after=await put(before,'2027-01-25',master.split('\n')[0]+'\nK17,K17L,黑,L,基础款,利润款');
  const make=(book,from)=>freeze(book,{requireCompleteSkus:true,...(from?{skuPeriods:{K17M:{from:day,proof:'档案'},K17L:{from,proof:'记录'}}}:{})});
  const old=await make(before),late=await make(after,'2027-01-25'),back=await make(after,day);
  const first=snap=>snap.outcomes[0].evidence.dailyFacts[0];
  assert.equal(first(old).qty,'9');assert.equal(first(late).qty,'9');assert.equal(first(back).qty,null);
  assert.deepEqual(first(back).missingSkus,['K17L']);assert.equal(old.contentHash,back.contentHash);
  assert.ok((await make(after)).outcomes[0].completeness.unknownSkus.includes('K17L'));
  const store=s.freeze.createFreezeStore(),v1=store.commit(late),v2=store.appendOutcomes(back);
  assert.equal(first(store.get(v1.snapshotKey)).qty,'9');assert.equal(first(store.get(v2.snapshotKey)).qty,null);
  assert.throws(()=>store.appendOutcomes(back));
});
test('B05 退货的数量、定义、净售金额逐项核实，净售只计一次',()=>{
  const values={门店代号:'ST1',业务日:day,SKU编码:'K17M',退货件数:'2',净销售件数:'8',商品净销售金额:'50'};
  const a=row('a','R01',{...values,销售件数:'10'}),b=row('b','R02',{...values});
  const run=o=>s.metrics.aggregateSales([a,b],o);
  assert.equal(run().discrepancies.length,0);
  assert.equal(run({returnBasis:{a:'原销日',b:'退回日'}}).discrepancies.length,1);
  b.values.退货件数='5';b.values.商品净销售金额='45';
  const p=run();assert.deepEqual(p.discrepancies[0].detail.map(x=>x.qty),['2','5']);
  assert.deepEqual([p.facts[0].qty,p.facts[0].returns,p.facts[0].amount],['8',null,null]);
});
test('B06 同一时点折叠或整组待核，跨小时不合并',async()=>{
  const head='场次号,讲解要点,卖点或观众问题,来源时间点,复核状态,款号,过款序号\nL1,成分,含羊毛,03:25,已复核,K17,1\n';
  const job=async(t,n='含羊毛')=>(await batch(await base(),day,head+'L1,成分,'+n+','+t+',已复核,K17,1')).result;
  for(const t of ['03:25','00:03:25','3:25']){
    assert.equal((await job(t,'不含羊毛')).stats.hold,2);
    const p=await job(t);assert.equal(p.stats.dupe,1);assert.equal(p.rows[0].values.来源时间点,'00:03:25');
    assert.match(p.rows[0].notes.join(),/205 秒/);
  }
  assert.equal((await job('01:03:25')).stats.ok,2);
});
test('B07 按件计数，全检抽检分开，米可保留小数',async()=>{
  const h='检验单号,检验环节,检品编码,检验数量,合格数,不合格数,样本量,样本不合格数,单位\n';
  for(const [unit,values,hold] of [['米','100,99.5,0.5,5,0.5',0],['件','100,99.5,0.5,5,0.5',1],
    ['件','100,99,1,5,0.5',1],['件','100,101,-1,5,0',1],['件','100,99,1,101,1',1],
    ['件','100,99,1,100,0',1],['件','100,100,0,8,1',0]]){
    const p=await batch(await base(),day,h+'Q1,'+(unit==='米'?'面料':'成品')+',X1,'+values+','+unit);
    assert.equal(p.result.stats.hold,hold,values);
  }
});
test('B08 缺少范围或分母不能给出正式偏差',async()=>{
  const head='款号,版次,用料行号,部位,料号,供料方式,单耗,单位,含损标记,用量口径,生产批次,分母口径,用料范围';
  for(const end of [',',',全款','合格成衣件数,','合格成衣件数,全款']){
    const p=await put(await base(),day,[head,'K17,V1,1,前片,F001,自供,1.3,米,含损,计划,,'+end,
      'K17,V1,1,前片,F001,自供,1.6,米,含损,实耗,B1,'+end].join('\n'));
    const r=JSON.parse(Buffer.from(unzip(s.registry.exportBook(p))['用料核对.jsonl']).toString());
    assert.equal(r.较计划偏差百分比,end==='合格成衣件数,全款'?'23.08':null);
    if(!r.较计划偏差百分比)assert.match(r.提示,/缺少/);
  }
});
test('B11 两个截止时刻均校验当地日历，再折算时区',async()=>{
  const book=await base();
  for(const d of ['2026-02-29','2026-02-30','2026-04-31','2026-09-31']){
    for(const key of ['asOf','outcomeAsOf'])await assert.rejects(freeze(book,{[key]:d+'T12:00:00Z'}),/本地日期/);
  }
  for(const d of ['2024-02-29','2026-04-30'])assert.equal((await freeze(book,{asOf:d+'T12:00:00Z'})).manifest.asOfDay,d);
  assert.equal((await freeze(book,{asOf:'2026-02-28T23:45:00-08:00'})).manifest.asOfDay,'2026-03-01');
});
test('B12 B13 五个工作簿分区核对，草稿路径只供审核',async()=>{
  const dir=new URL('../../数据准备/示例/部门演练/',import.meta.url),clock=()=>Date.UTC(2026,11,27);
  const files=(await readdir(dir)).filter(n=>n.endsWith('.xlsx')).sort();
  assert.equal(files.length,5);
  for(const [i,name] of files.entries()){
    const bytes=await readFile(new URL(name,dir));
    const parts=await s.loadBatch([{name,bytes}]),plans=s.defaults(parts);
    const {result}=await s.organize(parts,plans,{scope,day:'2026-12-27'});
    assert.equal(result.stats.ok,[31,4,2,22,4][i]);
    const open=()=>inspectErpFile('local','xlsx',bytes,clock);
    const book=s.registry.empty(scope),event=s.registry.buildEvent(book,result,parts,plans);
    if(i<3){
      await assert.rejects(open(),[/离线工作台/,/财务受限/,/人事行政受限/][i]);
      if(i)assert.equal(event.rows.length,0);
      continue;
    }
    const file=await open(),v=prepareErpFile(file,undefined,clock);
    assert.equal(v.kept,result.stats.ok);
    if(i===4){
      assert.equal(v.draftGuide,true);
      const read=buf=>{
        const x=XLSX.read(buf);
        return Object.fromEntries(x.SheetNames.map(n=>[n,XLSX.utils.sheet_to_csv(x.Sheets[n])]));
      };
      const direct=read(reportWorkbook(file.result)),draft='先核对洗标。';
      assert.match(direct.本批核对,/核对与标准表.xlsx.*C05/);
      const zip=unzip(await s.bundle(result,'common')),check=read(zip['核对与标准表.xlsx']);
      assert.ok(check.C05.includes(draft));assert.ok(!check.C02);
      for(const body of [JSON.stringify(direct),JSON.stringify(v),JSON.stringify(event.rows),
        Buffer.from(zip['标准记录.jsonl']).toString(),Buffer.from(zip['tables/c05.csv']).toString()])assert.ok(!body.includes(draft));
    }
  }
});
test('C01 单仓或单码零库存只作快照线索',async()=>{
  const book=await put(s.registry.empty(scope),'2026-08-25',master+'\nK17,K17L,黑,L,基础款,利润款');
  const p=await put(book,plus(3),['货主代号,仓代号,SKU编码,快照时间,库存量,可售量,单位',
    'A,W1,K17M,2026-09-10 12:00:00,0,0,件','A,W1,K17L,2026-09-10 12:00:00,30,30,件',
    'A,W1,K17M,2026-09-11 12:00:00,0,0,件','A,W2,K17M,2026-09-11 12:00:00,30,30,件'].join('\n'));
  const {evidence}=await outcome(p,{fulfillmentWarehouses:['W1','W2']});
  assert.deepEqual(evidence.zeroInventoryObservedDays,[day,plus(1)]);
  assert.deepEqual(evidence.inventoryDays.map(d=>d.allDayUnavailable),[false,false]);
  assert.equal(evidence.inventorySnapshots.length,4);
  const single=await put(await base(),plus(3),'货主代号,仓代号,SKU编码,快照时间,库存量,可售量,单位\nA,W1,K17M,2026-09-10 12:00:00,0,0,件');
  const opt={fulfillmentWarehouses:['W1'],skuPeriods:{K17M:{from:day,proof:'登记'}}};
  const snap=(await outcome(single,opt)).evidence.inventoryDays[0];
  assert.equal(snap.allZeroAt.length,1);assert.equal(snap.allDayUnavailable,null);
  opt.inventoryCoverage={K17:{天猫:{[day]:{confirmed:true,ref:'逐仓流水',zeroAllDay:{K17M:['W1']}}}}};
  assert.equal((await outcome(single,opt)).evidence.inventoryDays[0].allDayUnavailable,true);
  assert.equal(evidence.stockoutDays,undefined);assert.ok(evidence.inventorySignals.every(x=>x.scope==='snapshot_only'));
});
test('C03 离线入口区分桌面目录与受限目录',async()=>{
  const book='报表清洗结果.xlsx',json='报表核对.json',format='ofz-reports/1';
  const marker=(restricted=false)=>new Blob([JSON.stringify({format,files:{[book]:'a'.repeat(64),[json]:'b'.repeat(64)},run:{restricted}})]);
  await checkOutputFolder({format,book,json,marker:marker()});
  await assert.rejects(checkOutputFolder({format,book,json,marker:marker(true)}),/投放受限/);
  await assert.rejects(checkOutputFolder({format:'ofz-erp/1',book,json,marker:marker()}),/清单/);
  for(const [names,msg] of [[['商品色码表.xlsx','商品色码核对.json'],/商品色码表.xlsx/],
    [['报表清洗结果.xlsx','报表核对.json'],/报表清洗结果.xlsx/],[['款式配图.xlsx','款式配图核对.json'],/款式配图.xlsx/],
    [['财务受限.xlsx'],/受限分区/],[['人事行政受限.xlsx'],/受限分区/]]){
    assert.throws(()=>planIntake(['本批完成.json',...names].map(name=>({name,path:'交付/'+name}))),msg);
  }
});
test('C04 官方问题均可离线理解，直接导表数量与配置一致',async()=>{
  const ask=makeDeskAssistant().interpret;
  for(const [path,first,n] of [['../../README.md','我是设计，先导什么表',10],['../使用说明.md','我是客服，先拿哪张表',7]]){
    const lines=(await readFile(new URL(path,import.meta.url),'utf8')).split(/\r?\n/),i=lines.findIndex(l=>l.includes('| '+first+' |'));
    assert.ok(i>=0);
    for(const l of lines.slice(i,i+n)){
      const q=l.split('|')[1].trim();
      assert.notEqual(ask(q).kind,'unknown',q);
    }
  }
  const guide=await readFile(new URL('../../数据准备/免接口导表.md',import.meta.url),'utf8');
  assert.ok(guide.includes('| 直接导入 | 选择报表 | '+fileSource('local').tables.length+' 种'));
});

import {erpWorkbook} from '../../数据准备/erp-export.mjs';
import {includeErpPictures} from '../../数据准备/erp-pictures.mjs';
import {one} from './标准样例.mjs';
import {Papa} from '../node.mjs';

async function desktopBook(input,source='wdt',ext='csv'){
  const f=await inspectErpFile(source,ext,Buffer.from(input));
  try{
    const view=prepareErpFile(f);assert.ok(f.result,view.problem);
    if(view.pictures)includeErpPictures(f.result,true);
    return {bytes:erpWorkbook(f.result),view,rows:f.result.rows};
  }finally{f.close()}
}
async function reread(bytes,book=s.registry.empty(scope)){
  const parts=await s.loadBatch([{name:'重开.xlsx',bytes}],[],{book}),plans=s.defaults(parts);
  const {result}=await s.organize(parts,plans,{book,scope,day});
  return {parts,result,event:()=>s.registry.buildEvent(book,result,parts,plans)};
}
const goods='品牌,品牌ID,货品编号,商家编码,颜色,尺码,规格名称,是否赠品\n';
test('G1 品牌身份随桌面导表保存，内部 ID 独立于品牌编码',async()=>{
  const a='品牌,品牌ID,品牌编码,款号,SKU编码,颜色,尺码\n甲,101,AA,K17,K17M,黑,M';
  const book=await put(s.registry.empty(scope),day,a);
  assert.equal(book.brandIdentity.id,'101');
  assert.equal(book.brandIdentity.code,'AA');
  await assert.rejects(put(book,day,a.replace('101','202')),/品牌/);
  for(const who of ['乙,101','甲,202']){
    const x=await desktopBook(goods+who+',K17,K17L,黑,L,颜色:黑;尺码:L,否');
    await assert.rejects(async()=>(await reread(x.bytes,book)).event(),/品牌/);
  }
  const ok=await desktopBook(goods+'甲,101,K17,K17L,黑,L,颜色:黑;尺码:L,否');
  const e=(await reread(ok.bytes,book)).event();
  assert.equal(e.pending,0);assert.equal(s.registry.stage(book,e).rows.size,2);
  const legacy=await reread((await desktopBook('货品编号,商家编码,颜色,尺码\nK18,SK9,蓝,S')).bytes,book);
  assert.ok(legacy.event().needsScope);
});
test('G2 原表、桌面重导两次、离线仅接受正式商品页，改动主表不得静默放行',async()=>{
  const raw=goods+'甲,101,K17,001,黑,M,颜色:黑;尺码:M,否\n甲,101,K17,002,白,M,颜色:绿;尺码:M,否\n甲,101,K17,003,黑,L,颜色:黑;尺码:L,是';
  const first=await desktopBook(raw);
  assert.equal(first.view.held,2);
  const {result}=await batch(s.registry.empty(scope),day,raw);
  assert.deepEqual([result.stats.ok,result.stats.hold],[1,2]);
  let bytes=first.bytes;
  for(let i=0;i<2;i++){
    const job=await reread(bytes);
    assert.deepEqual(job.result.rows.filter(r=>r.status==='ok').map(r=>r.values.SKU编码),['001']);
    assert.equal(job.parts.length,1);
    const again=await desktopBook(bytes,'wdt','xlsx');
    assert.equal(again.view.priorHeld,2);
    assert.deepEqual(again.rows.map(r=>r.SKU编码),['001']);
    bytes=again.bytes;
  }
  const w=XLSX.read(first.bytes);w.Sheets.商品色码表.B2.v='003';
  await assert.rejects(reread(XLSX.write(w,{type:'buffer',bookType:'xlsx'})),/核对|原表/);
});
test('R1 图册与索引按行回连，重开保持 12 SKU、36 位置、12 独图',async()=>{
  const raw=await readFile(new URL('../示例/实拍/01_聚水潭商品档案.xlsx',import.meta.url));
  const x=await desktopBook(raw,'jst','xlsx'),y=await desktopBook(x.bytes,'jst','xlsx');
  assert.deepEqual([y.view.read,y.view.kept,y.view.pictures.bound,y.view.pictures.unique],[12,12,36,12]);
  const job=await reread(x.bytes);assert.equal(job.parts[0].pics.length,36);
  const {stats,unassigned}=job.result.photos;
  assert.equal(stats.photos+stats.duplicates+unassigned,36);
  assert.equal(job.result.stats.ok,12);
});
const series=(header,fn)=>[header,...Array.from({length:120},(_,i)=>fn(i)).flat()].join('\n');
const twoSizes=()=>put(s.registry.empty(scope),'2026-08-25',master+'\nK17,K17L,黑,L,基础款,利润款');
const strict={requireCompleteSkus:true,skuPeriods:{K17M:{from:day,proof:'原表'},K17L:{from:day,proof:'原表'}}};
const saleDay=(i,sku='M',n=1,d=i)=>['wdt','S1',plus(d),'销售日期','K17'+sku,'2027-01-09','已核实','K17',plus(i),plus(i),n,n,'件'].join(',');
test('G3 门店渠道空值按映射补齐，显式筛选不得消除跨表矛盾',async()=>{
  const h='门店代号,业务日,SKU编码,净销售件数,退货件数,渠道',opt={channelByShop:{S1:'门店'},actualSellableDays:{K17:{门店:day}}};
  const b=await put(await twoSizes(),plus(125),series(h,i=>['S1,'+plus(i)+',K17M,2,0,门店','S1,'+plus(i)+',K17L,2,0,']));
  const m=await put(await base(),plus(125),series(h.replace('净销售','销售'),i=>'S1,'+plus(i)+',K17M,10,2,门店'),series(h,i=>'S1,'+plus(i)+',K17M,5,2,'));
  for(const channel of [undefined,'门店']){
    const v=await outcome(b,{...opt,channel});assert.equal(v.totalsByBasis['R02:净售'].qty,'480');assert.ok(v.eligible);
    const bad=await outcome(m,{...opt,channel});assert.equal(bad.discrepancies.length,120);assert.equal(bad.eligible,false);
  }
});
test('G4 首销两种名称和日期口径冲突',async()=>{
  for(const header of [erp,erp.replace('净销售件数','净销售数量')]){
    const rows=series(header,i=>saleDay(i));
    for(const suffix of ['',saleDay(-1,'M',5),saleDay(0,'M',1,120)]){
      const next=await batch(await base(),plus(125),rows+(suffix?'\n'+suffix:''));
      if(suffix.includes(plus(120))){
        assert.equal(next.result.stats.hold,1);
        assert.match(next.result.rows.find(r=>r.status==='hold').errors.join(),/业务日与声明/);
        continue;
      }
      const v=await outcome(next.save());
      assert.equal(v.eligible,!suffix);
      if(suffix.includes(plus(-1)))assert.equal(v.launch.firstObservedSaleDay,plus(-1));
    }
  }
});
test('G5 同商品净售别名不能直接抵消或翻倍',async()=>{
  for(const n of [-1,1]){
    const v=await outcome(await put(await base(),plus(125),series(sales,i=>[line(1,'K17M',i),line(n,'K17M',i).replace('净售','净销售件数')])));
    assert.equal(v.completeness.zeroSalesDaysCount,0);
    assert.equal(v.eligible,false);assert.ok(v.discrepancies.length);
  }
});
test('G6 ERP 分码缺报、显式零和生效范围外销售',async()=>{
  for(const n of [null,0,3]){
    const data=series(erp,i=>n===null?saleDay(i):[saleDay(i),saleDay(i,'L',n)]);
    const opt=n===3?{...strict,skuPeriods:{...strict.skuPeriods,K17L:{from:plus(132),proof:'登记'}}}:strict;
    const v=await outcome(await put(await twoSizes(),plus(125),data),opt);
    assert.equal(v.eligible,n===0);if(n!==0)assert.ok(v.discrepancies.length);
  }
});
test('R2 R3 R4 部分履约、同版放码、计件与连续量',async()=>{
  async function held(id,...rows){
    const [h,v]=Papa.parse(one(id)).data;
    const raw=Papa.unparse([h,...rows.map(r=>h.map((k,i)=>r[k]??v[i]))]);
    return (await batch(await base(),day,raw)).result.stats.hold;
  }
  for(const n of [5,2])assert.equal(await held('R03',{履约总单数:10,已履约单数:8,待履约单数:n,已取消单数:''}),Number(n===5));
  const size={基码尺寸:100,档差:4,目标尺寸:104};
  assert.equal(await held('T02',size,{目标尺码:'XL',基码尺寸:110,档差:8,目标尺寸:118}),2);
  assert.equal(await held('Q01',{计划生产数量:100,完工数量:99.5,合格入库量:99.5}),1);
  assert.equal(await held('Q03',{汇报数量:100,合格数:99.5,不合格数:0.5}),1);
  for(const u of ['件（PCS）','米'])assert.equal(await held('Q02',{单位:u,检验数量:100,合格数:99.5,不合格数:0.5}),Number(u!=='米'));
});
test('R7 R8 正确推荐首表，评估显式报告证据覆盖',()=>{
  const ask=makeDeskAssistant().interpret;
  for(const [name,dept] of [['HR','人事行政'],['IT','数字化与信息'],['商品企划与运营','商品运营']]){
    const x=ask('我是'+name+'，先导什么表');assert.equal(x.dept,dept);assert.notEqual(x.report,'M05');
  }
  const styles=Array.from({length:30},(_,i)=>'X'+i),labels=Object.fromEntries(styles.map(x=>[x,['基础款']]));
  const report=s.visionEval.evaluateDoubleBlind({styles,predictions:labels,designerA:labels,designerB:labels,reviewSeconds:{X0:7}});
  const full=s.visionEval.evaluateDoubleBlind({styles,predictions:labels,designerA:labels,designerB:labels,
    trainStyles:['T'],valStyles:styles,annotationSource:'合成样本',adjudicationVersion:'1',
    reviewSeconds:Object.fromEntries(styles.map(x=>[x,7]))});
  assert.equal(full.timedStyles,30);assert.equal(full.splitVerified,true);assert.equal(full.practiceOnly,false);
  assert.equal(report.timedStyles,1);assert.equal(report.splitVerified,false);assert.equal(report.practiceOnly,true);
});
