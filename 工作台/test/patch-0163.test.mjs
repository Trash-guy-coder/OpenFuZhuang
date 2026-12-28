// 仅使用虚构表及程序生成的图片。覆盖桌面、离线清洗、累计、重放和冻结。
import test from 'node:test';
import assert from 'node:assert/strict';
import {studio as s,unzip,sha,workbook,XLSX} from '../node.mjs';
import {designRows,makeDesignData} from '../../数据准备/design-model.mjs';
import {inspectErpFile,prepareErpFile} from '../../数据准备/erp-file.mjs';
import {reportWorkbook} from '../../数据准备/report-workbook.mjs';
import {sampleImage} from '../../数据准备/示例/七家ERP多图虚构导出.mjs';
import {preselect} from '../agent-inference.mjs';
const scope='Patch163',timeZone='Asia/Shanghai',clock=()=>Date.UTC(2026,11,24,4),day='2026-12-24';
const empty=()=>s.registry.empty(scope);
const master='款号,SKU编码,颜色,尺码|K17,K17M,黑,M';
const get=(z,k)=>Buffer.from(unzip(z)[k]).toString().trim().split('\n').filter(Boolean).map(JSON.parse);
const archive=(b,k)=>get(s.registry.exportBook(b),k);
const date={asOf:'2026-12-25T12:00:00Z',timeZone};
const snapshot=b=>s.freeze.freezeAt(b,date);
async function batch(texts,book=empty(),date=day,init=()=>{}){
  const parts=await s.loadBatch(texts.map((a,i)=>typeof a==='string'?{name:'合成'+i+'.csv',bytes:Buffer.from(a.replaceAll('|','\n'))}:a));
  const plans=s.defaults(parts);
  init(parts,plans);
  for(const p of parts)assert.deepEqual(s.verify(p,plans[p.id]),[],p.id+' '+plans[p.id].table);
  const job=await s.organize(parts,plans,{scope,day:date,book});
  const build=(choice={},r=job.result)=>s.registry.buildEvent(book,r,parts,plans,new Map(),choice,undefined,{at:date+'T04:00:00Z',timeZone});
  return {...job,parts,plans,build,save:(...args)=>s.registry.stage(book,build(...args))};
}
function replay(book){
  const next=empty();
  for(const event of structuredClone(book.journal))s.registry.replay(next,event);
  return s.registry.rebuild(next);
}
const first=async()=> (await batch([master],empty(),'2026-08-01')).save();
const tags='款号,SKU编码,颜色,尺码,款式特征,款式角色';
const m='K17,K17M,黑,M,基础款,利润款',l='K17,K17L,黑,L,图案款,利润款';
const dsg=raw=>makeDesignData([designRows({id:'F01S01',sheet:1,data:raw.split('|').map((x,i)=>({n:i+1,c:x.split(',')}))},0,{day})]).styles[0];
test('N09 同色尺码差异按整款待核一次，保留原尺码，跨批、冻结和经理确认一致',async()=>{
  const input=[tags,m,l].join('|'),job=await batch([input]);
  assert.match(dsg(input).reason,/同色尺码/);
  const {cards}=job.result;
  assert.equal(cards.length,1);assert.deepEqual(cards[0].色款特征差异.map(x=>x.尺码),['M','L']);
  assert.equal(s.tags.featureCounts(cards).only,1);
  assert.equal(s.freeze.exportBatchModeling(job.result).predictionInputs[0].designFeatureVector,null);
  const split=await batch([tags+'|'+l],(await batch([tags+'|'+m])).save());
  for(const b of [job.save(),split.save()]){
    const p=(await snapshot(replay(b))).predictionInputs;
    assert.equal(p.length,1);assert.equal(p[0].designFeatureStatus,'hold');
    assert.equal(p[0].designFeatureVector,null);
  }
  const legacy=(await batch([tags+'|'+m])).save();
  for(const item of legacy.styleTags.get('K17').colors)delete item.尺码;
  assert.equal((await batch([tags+'|'+l],legacy)).result.cards[0].特征待核,true);
  const card=cards[0],edits=new Map();
  for(const k of ['1','2','confirm'])s.tags.update(card,edits,s.tags.decide(card,s.tags.current(card,edits),null,k));
  const accepted=s.tags.apply(job.result,s.tags.file(job.result,edits));
  const after=(await snapshot(replay(job.save({},accepted)))).predictionInputs[0];
  assert.deepEqual(after.designFeatureVector,[1,1,0,0]);assert.equal(after.sampleWeight,1);
});
test('N09 同行多选去重不看顺序，空白无否定含义，只有明确逐行补充的同版设计才合并',async()=>{
  for(const text of [
    [tags,m.replace('基础款','基础款、图案款'),l.replace('图案款','图案款、基础款、图案款')].join('|'),
    [tags,m.replace('基础款','图案款、基础款'),l.replace('图案款','')].join('|'),
    [tags+',特征填写方式',m+',逐行补充且各尺码设计相同',l+',逐行补充且各尺码设计相同'].join('|')]){
    const r=(await batch([text])).result;
    assert.deepEqual(r.cards[0].款式特征,['基础款','图案款']);
    assert.deepEqual(dsg(text).labels,['基础款','图案款']);
  }
});
const bom='款号,版次,用料行号,部位,料号,供料方式,单耗,单位,含损标记,用量口径,生产批次';
const material=(q,t,b='')=>'K17,V1,1,前片,F001,自供,'+q+',米,含损,'+t+','+b;
test('N19 计划核定实耗与多批实耗并存，更正只替代同批同口径，单位不同比较留空',async()=>{
  const raw=[bom,material('1.3','计划'),material('1.4','核定'),material('1.6','实耗','B1'),material('2','实耗','B2').replace('米','码')].map((x,i)=>x+(i?',全款,合格成衣件数':',用料范围,分母口径')).join('|');
  const job=await batch([raw],await first());
  assert.equal(job.result.stats.ok,4);
  const b=job.save(),list=archive(replay(b),'用料核对.jsonl');
  assert.equal(list.length,2);
  assert.deepEqual([list[0].较计划增加,list[0].较计划偏差百分比,list[0].较核定增加],['0.3','23.08','0.2']);
  assert.equal(list[1].较计划增加,null);assert.match(list[1].提示,/不可比/);
  const changed=await batch([bom+',用料范围,分母口径|'+material('1.5','实耗','B1')+',全款,合格成衣件数'],b);
  const conflicts=changed.build().conflicts;assert.equal(conflicts.length,1);
  const next=archive(changed.save({[conflicts[0].ref]:'new'}),'用料核对.jsonl');
  assert.equal(next[0].计划单耗,'1.3');assert.equal(next[0].实耗单耗,'1.5');assert.equal(next[1].实耗单耗,'2');
});
test('N19 净耗按已结批合格件数复算，缺数据、重复扣料、未结批和零分母不推算',async()=>{
  const headers=bom+',领料量,补领量,退料量,可回用余料,合格成衣件数,结批状态,分母口径';
  for(const [vals,want] of [['160,10,7,3,100,已结批','1.6'],['160,10,7,3,0,已结批',null],
    ['160,10,7,3,100,生产中',null],['160,10,,3,100,已结批',null],['16,1,15,3,100,已结批',null]]){
    const j=await batch([headers+'|'+material('','实耗','B1')+','+vals+',合格成衣件数'],await first());
    const row=get(await s.bundle(j.result,'common'),'用料核对.jsonl')[0];
    assert.equal(row.复算单耗,want);
    if(want)assert.equal(row.净耗料量,'160');else assert.ok(row.提示);
    assert.equal(row.核定单耗,null);
  }
});
async function wdt(){
  const sales='店铺编号,商家编码,发货总量,单位名称,销售日期,发货日期,净销售件数|S1,K17M,20,件,2026-11-10,2026-11-11,17';
  const matrix=t=>t.split('|').map(x=>x.split(','));
  const file=await inspectErpFile('wdt','xlsx',Buffer.from(workbook({主档:matrix(master),销售:matrix(sales)})),clock);
  prepareErpFile(file,undefined,clock,{timeZone});
  return file.result;
}
test('N21 真实桌面导出路径，缺口径显式待核，确认后净售与发货分别落日，支付缺失不推算',async()=>{
  const f=await wdt(),row=f.list.find(r=>r.table==='ERP-SKU');
  const pending=s.metrics.aggregateSales(f.list);
  assert.equal(pending.erpAudit.review,1);assert.match(pending.discrepancies[0].reason,/观察日/);
  const opts={erpProfile:{source:'wdt',basis:'发货日期',confirmed:true,observationDay:'2026-11-12'}};
  const a=s.metrics.aggregateSales([row,row],opts);
  assert.deepEqual(a.erpAudit,{read:2,accepted:1,review:0,duplicate:1,excluded:0});
  assert.deepEqual(a.facts.map(x=>[x.basis,x.businessDay,x.qty]),[['净售','2026-11-10','17'],['发货','2026-11-11','20']]);
  const j=await batch([{name:'桌面.xlsx',bytes:reportWorkbook(f)}],empty(),day,(parts,plans)=>{
    assert.deepEqual(parts.map(p=>plans[p.id].table),['B02','ERP-SKU']);
    plans[parts[1].id].fixed={观察日:'2026-11-12',销售口径确认:'已核实'};
  });
  assert.equal(j.result.stats.ok,2,JSON.stringify(j.result.rows.map(r=>r.errors)));
  const rule=await s.recipe(j.parts,j.plans,{scope,day});
  const id=j.parts[1].id,again=async parts=>(await s.applyRecipe(parts,s.defaults(parts),rule,scope)).plans[id].fixed;
  assert.deepEqual(await again(j.parts),{销售口径确认:'已核实'});
  for(const [key,value] of [['ERP来源','jst'],['日期口径','支付日期']]){
    const changed=structuredClone(j.parts);
    changed[1].data[j.plans[id].header+1].c[j.plans[id].map[key]]=value;
    assert.deepEqual(await again(changed),{});
  }
  const b=replay(j.save());
  const out=s.metrics.compute120DayOutcome('K17',[...b.rows.values()],{timeZone,actualSellableDays:{K17:'2026-11-10'},outcomeAsOf:day});
  assert.equal(out.totalsByBasis['ERP-SKU:净售'].qty,'17');
  assert.equal(out.totalsByBasis['ERP-SKU:发货'].qty,'20');
  assert.equal(out.completeness.reportedDaysCount,1);
  assert.equal(out.totalsByBasis['ERP-SKU:支付'],undefined);
});
test('N21 观察版本择新，显式零值保留，同版冲突不计数，支付和退货各归原日',async()=>{
  const v={ERP来源:'wdt',销售口径确认:'已核实',店铺:'S1',SKU编码:'K17M',单位:'件',业务日:'2026-09-10',
    日期口径:'销售日期',净销售件数:'0',支付件数:'2',支付日期:'2026-09-09',退货量:'2',退货日期:'2026-09-11',观察日:'2026-09-12'};
  const line=(id,a)=>({id,table:'ERP-SKU',zone:'common',status:'ok',values:{...v,...a},link:{款号:'K17'}});
  const r=line('A',{}),old=line('B',{观察日:'2026-09-11',净销售件数:'2'});
  const a=s.metrics.aggregateSales([r,old]);
  assert.equal(a.erpAudit.excluded,1);
  assert.deepEqual(a.facts.map(f=>f.qty),['2','0','2']);
  assert.equal(s.metrics.aggregateSales([r,line('C',{净销售件数:'3'})]).erpAudit.review,2);
  assert.equal(s.metrics.aggregateSales([line('C',{支付日期:null})]).erpAudit.review,1);
  assert.equal(s.metrics.aggregateSales([r],{cutoffDay:'2026-09-11'}).facts.length,0);
});
const inv='货主代号,仓代号,SKU编码,快照时间,库存量,可售量,单位,仓库类型|O1,W1,K17M,2026-09-01 10:00:00,0,20,件,样衣仓|O1,W2,K17M,2026-09-08 10:00:00,30,30,件,成品仓';
const decision='决策号,款号,颜色,渠道,结果,业务时间,首次实际可售日,可售依据,预售开始日';
const dates='D1,K17,黑,天猫,批准,2026-09-10 10:00:00,2026-09-10,ACT01,2026-08-20';
test('N25 样衣、质检、残次不计上新或缺货，现货库存和首单只有提示，预售独立',async()=>{
  const opts={timeZone,outcomeAsOf:day};
  for(const type of ['样衣仓','质检仓','残次仓']){
    const j=await batch([inv.replace('样衣仓',type)],await first());
    const out=s.metrics.compute120DayOutcome('K17',j.result.rows,opts);
    assert.equal(out.launch.candidateInventoryDay,'2026-09-08');assert.equal(out.eligible,false);
    assert.equal(out.window,null);assert.equal(out.launch.d0,null);
    assert.equal(s.metrics.resolveLaunchDay('K17',j.result.rows,{...opts,fulfillmentWarehouses:['W1']}).candidateInventoryDay,null);
  }
  const j=await batch([inv,decision+'|'+dates],await first());
  const out=s.metrics.compute120DayOutcome('K17',j.result.rows,opts);
  assert.equal(out.launch.d0,'2026-09-10');assert.equal(out.launch.presaleDay,'2026-08-20');
  const unverified=await batch([decision+'|'+dates.replace('ACT01','')],await first());
  assert.equal(s.metrics.compute120DayOutcome('K17',unverified.result.rows,opts).eligible,false);
});
test('N25 同款两渠道各自计算 120 天，不挪用另一渠道的销售和起点',async()=>{
  const launches=decision+'|'+dates+'|'+dates.replace('D1','D2').replace('天猫','抖音').replaceAll('09-10','09-16');
  const sales='店铺,业务日,商品代号,统计口径,件数,款号,SKU编码,观察日|S1,2026-09-11,G1,净售,8,K17,K17M,2026-09-30|S2,2026-09-16,G2,净售,3,K17,K17M,2026-09-30';
  const j=await batch([launches,sales],await first());
  const snap=await s.freeze.freezeAt(j.save(),{asOf:'2026-08-25T12:00:00Z',outcomeAsOf:'2027-01-30T12:00:00Z',timeZone,channelByShop:{S1:'天猫',S2:'抖音'}});
  const out=snap.outcomes[0];assert.equal(out.eligible,false);
  const ch=Object.fromEntries(out.byLaunchChannel.map(o=>[o.launch.channel,[o.launch.d0,o.totalsByBasis['M02:净售'].qty]]));
  assert.deepEqual(ch,{天猫:['2026-09-10','8'],抖音:['2026-09-16','3']});
  const late=s.metrics.compute120DayOutcome('K17',j.result.rows,{timeZone,outcomeAsOf:day,
    actualSellableDays:{K17:'2026-09-10'},coverageStart:{天猫:'2026-09-11',抖音:'2026-09-15'}});
  const [tm,dy]=['天猫','抖音'].map(n=>late.byLaunchChannel.find(o=>o.launch.channel===n));
  assert.equal(tm.window.start,tm.launch.d0);assert.equal(tm.eligible,false);assert.match(tm.exclusionReason,/覆盖起点/);
  assert.equal(dy.launch.d0,'2026-09-16');assert.equal(dy.launch.windowComputable,true);assert.equal(dy.eligible,false);
});
const order='采购单号,行号,交付批,供方代号,SKU编码,订量,单位,交付节点,首诺日,预计日,修订序号,修订原因,交付点代号|P1,1,B1,V4,K17M,50,件,合格入仓,2026-09-08,2026-09-12,1,等布,F2';
const receipt='收退单号,收退行号,采购单号,行号,交付批,SKU编码,业务时间,动作,数量,单位,合格量,实到点代号|R1,1,P1,1,B1,K17M,2026-09-08 10:00:00,收货,30,件,30,F1';
test('N28 约定、实到和加工厂各自追溯，改点不增加订量，未知地点不猜',async()=>{
  const vendors='供方代号,交付点代号,供料方式,工艺,首单起订量|V4,F1,自供,水洗,50|V4,F2,包工包料,印花,30';
  const base=await first();
  const initial=(await batch([vendors,order],base)).save();
  const b=replay((await batch([receipt],initial)).save());
  const [row]=archive(b,'交期核对.jsonl');
  assert.equal(row.交付点代号,'F2');assert.deepEqual(row.实到点代号,['F1']);assert.match(row.交付点提示,/不一致/);
  assert.equal(row.实际加工厂代号,null);assert.equal(row.本批合格量,'30');
  const next=order.replace('交付点代号','交付点代号,实际加工厂代号').replace('1,等布,F2','2,改点,F1,P7');
  const records=archive((await batch([next],b)).save(),'交期核对.jsonl');
  assert.equal(records.length,1);assert.equal(records[0].计入当前订量,'50');assert.equal(records[0].实际加工厂代号,'P7');
  assert.equal(records[0].交付点代号,'F1');assert.equal(records[0].交付点记录.length,2);
  const [none]=archive((await batch([vendors,order.slice(0,-2)],base)).save(),'交期核对.jsonl');
  assert.equal(none.供方代号,'V4');assert.equal(none.交付点代号,null);
});
const image={name:'K17_正面平铺图.png',bytes:sampleImage(0,0).bytes};
const hash=await sha(image.bytes);
const license=(use,until='2099-01-01',digest=hash)=>'素材代号,授权版次,文件版本,授权依据,用途,权限范围,到期日,款号,图片摘要|A1,V1,V3,C1,'+use+','+use+','+until+',K17,'+digest;
test('N35 缺证、错图、到期、用途未覆盖均暂停，保留独立标签，原始台账仍可核对',async()=>{
  // 大文件样本中真实出现过的合成图摘要。摘要内的数字片段不能误判，普通列仍需拦截。
  const digest='67f53dd9c80d1ac947f95411977bc18195374435ac8919bdec661c23198aa270';
  const line=license('内部预览','2099-01-01',digest);
  const ok=await batch([master,line]);
  assert.equal(ok.result.stats.ok,2);
  assert.ok(replay(ok.save()).rows.size===2);
  assert.ok(unzip(await s.bundle(ok.result,'common'))['标准记录.jsonl']);
  for(const bad of [line.replace('C1',digest),line.replace(digest,digest.slice(0,-1)),line.replace(digest,'='+digest)]){
    const rejected=await batch([master,bad]);
    assert.equal(rejected.result.stats.hold,1);
  }
  for(const row of [null,license('训练','2026-12-24'),license('训练','2099-01-01','a'.repeat(64)),license('预览')]){
    const j=await batch([tags+'|'+m,image,...(row?[row]:[])]);
    const b=j.save(),snap=await snapshot(replay(b));
    const p=get(s.freeze.exportFrozenZip(snap),'预测输入.jsonl')[0];
    assert.equal(p.modelingEligible,true);assert.equal(p.photoCount,0);assert.deepEqual(p.photoHashes,[]);
    assert.equal(snap.reconciliation[0].withheldPhotos,1);
    assert.equal(s.freeze.exportBatchModeling(j.result).predictionInputs[0].photoCount,0);
    assert.ok(!JSON.stringify(p).includes(hash));
    assert.equal(b.photos.size,1);
    assert.equal(j.result.photos.stats.rightsPending,row===license('预览')?0:1);
    if(row===license('预览'))assert.ok(await j.preview(j.result.photos.items[0].路径));
    else await assert.rejects(()=>j.preview(j.result.photos.items[0].路径),/预览/);
    const files=unzip(await s.bundle(j.result,'common'));
    assert.ok(Buffer.from(files['逐图授权.csv']).toString().includes(hash));
  }
});
test('N35 本机识别、训练、公开与外部模型分别判定，训练不继承本机复核特征，使用前查期限',async()=>{
  const j=await batch([master,image,license('本机识别')]);
  const c=j.result.cards[0];
  assert.equal(s.tags.inputs(c).length,1);
  const edits=new Map(),hint={model:'clip-style/1',features:['基础款'],used:1};
  for(const k of ['7','confirm'])s.tags.update(c,edits,s.tags.decide(c,s.tags.current(c,edits),hint,k));
  const decided=s.tags.apply(j.result,s.tags.file(j.result,edits));
  assert.ok(decided.cards[0].特征复核);
  const frozen=await snapshot(j.save({},decided));
  assert.equal(frozen.predictionInputs[0].modelingEligible,false);
  assert.equal(s.freeze.exportBatchModeling(decided).predictionInputs[0].designFeatureVector,null);
  const ok=await batch([master,image,license('内部预览、训练')]);
  assert.equal(s.tags.inputs(ok.result.cards[0]).length,0);
  let calls=0;
  await preselect(ok,{available:()=>true,usage:{},picture(){calls++}});
  assert.equal(calls,0);
  const b=ok.save(),a=await snapshot(b);
  assert.deepEqual(a.predictionInputs[0].photoHashes,[hash]);
  for(const imagePurpose of ['外部模型','公开展示','本机识别']){
    const s1=await s.freeze.freezeAt(b,{...date,imagePurpose});
    assert.deepEqual(s1.predictionInputs[0].photoHashes,[]);
  }
  a.predictionInputs[0].photoUseUntil='2026-01-01';
  assert.throws(()=>s.freeze.exportFrozenZip(a),/到期/);
});
