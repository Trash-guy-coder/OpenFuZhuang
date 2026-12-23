import test from 'node:test';
import {setDefaults} from '../批量.mjs';
import assert from 'node:assert/strict';
import {studio as st,loadBatch,defaults,unzip,workbook} from '../node.mjs';

const ctx={scope:'TestA',day:'2026-12-23'};
const master='款号,SKU编码,颜色,尺码|K17,K17M,黑,M|K18,K18M,粉,M';
const review='开发号,版次,评审时间,结果,原因,评审阶段|D9,V1,2026-08-01,未过,领过高,稿评|D9,V2,2026-08-06,通过,缩领后可做样,稿评';
const sample='打样单号,版次,打样阶段,打样数量,款号,开发号,样衣号,颜色,样板状态,转款状态|Y1,V2,产前,1,K17,D9,H1,黑,已封样,';
const bridge='来源,来源编号,款号,生效日|开发转款,D9,K17,2026-08-08';
const order='采购单号,行号,交付批,供方代号,SKU编码,订量,单位,交付节点,首诺日,预计日,修订序号,修订原因';
const po='P1,1,B1,V4,K17M,50,件,合格入仓,2026-09-08,';
const changes=order+'|'+po+'2026-09-12,10,等布|'+po+'2026-09-18,2,等唛';
async function batch(texts,opts={}){
  const parts=await loadBatch(texts.map((s,i)=>({name:'模拟'+i+(typeof s==='string'?'.csv':'.xlsx'),
    bytes:typeof s==='string'?Buffer.from(s.replaceAll('|','\n')):s})));
  const plans=defaults(parts);
  for(const p of parts)assert.deepEqual(st.verify(p,plans[p.id]),[],p.id);
  const result=st.clean(parts,plans,{...ctx,...opts});
  const event=(choice={})=>st.registry.buildEvent(opts.book,result,parts,plans,new Map(),choice);
  return {result,parts,plans,event,commit:choice=>st.registry.stage(opts.book,event(choice))};
}
const events=(r,t='D01')=>r.rows.filter(x=>x.table===t);
test('打样表同列编号仅提示，明确转款才回连较早的多稿原评语',async()=>{
  const {result:r}=await batch([master,review,sample]);
  assert.equal(r.binding.unbound,2);
  assert.equal(st.linker.candidates(r.rows).suggest(events(r)[0])[0].style,'K17');
  for(const source of [sample+'已转款',bridge]){
    const {result:a}=await batch([master,review,source]);
    assert.equal(a.binding.unbound,0);
    for(const e of events(a)){
      assert.deepEqual(e.link,{款号:'K17',依据:'原表已确认转款',对照:'F03S01-2'});
      assert.equal(e.values.开发号,'D9');assert.equal(e.values.款号,null);
    }
    assert.deepEqual(a.cards[0].评审.map(x=>x.原因),['领过高','缩领后可做样']);
  }
});
test('同稿多款、反向修订、撤回、过期或未来证据不能自动连到款号',async()=>{
  for(const source of [sample+'已撤销',sample+'已确认|Y2,V2,产前,1,K18,D9,H2,粉,未封样,已确认',
    bridge.replace('2026-08-08','2027-01-01'),bridge.replace('生效日','生效日,失效日')+',2026-10-08',
    sample.replace('转款状态','转款状态,转款确认日')+'已确认,2027-06-08']){
    const {result:r}=await batch([master,review,source]);
    assert(events(r).every(e=>!e.link&&e.unbound));
  }
  const {result:r}=await batch([review,bridge]);
  assert.equal(r.binding.bound,0);
  const {result:no}=await batch([master,review,sample+'通过']);
  assert.equal(no.binding.bound,1);
});
test('开发号连到旧库时保留转款来源，只在同品牌使用，后续撤销不覆盖旧库',async()=>{
  const b0=st.registry.empty(ctx.scope);
  const b1=(await batch([master,review],{book:b0})).commit();
  assert.equal(b1.binding.unbound,2);
  const b2=(await batch([sample+'已确认'],{book:b1})).commit();
  assert.equal(b2.binding.unbound,0);
  assert.equal(b2.cards.get('K17').tables.D01,2);
  const {result:r}=await batch([review.replaceAll('2026-08','2026-09')],{book:b2});
  assert.equal(r.binding.bound,2);assert.match(r.rows[0].link.依据,/库内已确认转款/);
  assert.match(r.rows[0].link.对照,/^B00002.*\/F01S01-2$/);
  await assert.rejects(batch([review],{book:b2,scope:'Other'}),/品牌/);
  const next=await batch([sample+'已撤销'],{book:b2});
  assert.equal(next.event().pending,1);
  const b3=next.commit({'F01S01-2':'new'});
  assert.equal(b3.binding.unbound,2);
  assert.equal(b3.cards.get('K17').tables.D01,undefined);
  assert.equal(b3.events.length,3);
  assert.equal(b2.binding.unbound,0);
});
test('同一事件号冲突不得拆开，日期相同但岗位或评审阶段不同可分别留存',async()=>{
  const row='开发号,版次,评审时间,结果,评审阶段,评审岗位,评审事件号|D9,V2,2026-08-06,通过,稿评,设计主管,A01|D9,V2,2026-08-06,暂缓,商业评审,商品经理,A01';
  const {result:r}=await batch([row]);
  assert.equal(r.stats.hold,2);
  const multi=row.replaceAll(',A01',',');
  const b1=(await batch([multi],{book:st.registry.empty(ctx.scope)})).commit();
  assert.equal(b1.rows.size,2);
  assert.equal((await batch([multi],{book:b1})).event().meta.stats.same,2);
});
test('交期修订不得改原首诺、SKU 和订量，同一个修订编号的矛盾仍隔离',async()=>{
  assert.equal((await batch([changes])).result.stats.ok,2);
  for(const bad of [changes.replace('09-08','09-09'),changes.replace('K17M','K18M'),changes.replace('50,件','20,件'),
      changes.replace(',10,',',02,'),changes.replace('修订序号','交期修订编号').replace(',10,',',2,')]){
    assert.equal((await batch([bad])).result.stats.hold,2);
  }
  const {result:r}=await batch([changes.replace(',10,',',-1,')]);
  assert.equal(r.stats.hold,1);
});
test('签单、意向横表都保留尺码来源与零，不能把签单和意向累计',async()=>{
  const {result:r}=await batch([workbook({订货会:[
    ['订货单号','款号','颜色','订货轮次','S','M','合计'],['D9','K17','黑','意向',2,8,10],['D9','K17','黑','签单',0,6,6]]})]);
  assert.equal(r.stats.ok,4);
  assert.deepEqual(r.rows.map(o=>[o.values.轮次,o.values.订货件数]),[['意向','2'],['意向','8'],['签单','0'],['签单','6']]);
});
test('新选填列在旧库缺失时不触发重复确认',async()=>{
  const b=(await batch([review],{book:st.registry.empty(ctx.scope)})).commit();
  for(const row of b.rows.values())for(const k of Object.keys(row.values))if(row.values[k]==null)delete row.values[k];
  st.registry.rebuild(b);
  assert.equal((await batch([review],{book:b})).event().meta.stats.same,2);
});

const receipt='收退单号,收退行号,采购单号,行号,交付批,SKU编码,业务时间,动作,数量,单位,合格量|IN1,1,P1,1,B1,K17M,2026-09-06 12:00:00,收货,30,件,28|IN2,1,P1,1,B1,K17M,2026-09-12 11:10:00,补交,20,件,20';
const report=async(...texts)=>st.journey.report((await batch(texts)).result.rows);
const toText=bytes=>new TextDecoder().decode(bytes);
test('改期可以提前，按修订序号取当前预计，收退批合格量独立于首诺与签收',async()=>{
  const records=await report(master,changes,receipt);
  assert.equal(records.delivery.length,1);
  const [line]=records.delivery;
  assert.deepEqual([line.首诺日,line.当前预计日,line.订量,line.本批合格量],['2026-09-08','2026-09-12','50','48']);
  assert.equal(line.本批首诺日内合格量,'28');assert.equal(line.末次合格记录时间,'2026-09-12 11:10:00');
  assert.equal(line.变更及原单证据.length,2);assert.equal(line.收退证据.length,2);
  assert.equal(records.timeline.filter(e=>!e.日期&&e.环节==='交期').length,2);
  for(const c of [receipt.replace(',补交,',',退厂,'),receipt.slice(0,-2),receipt.replace('30,件','30,箱'),receipt.replace('28|','33|')]){
    const out=await report(master,changes,c);
    assert.equal(out.delivery[0].本批合格量,null);
  }
  const late=await report(master,changes,receipt.replace('09-06','09-09').replace('件,20','件,0'));
  assert.equal(late.delivery[0].本批首诺日内合格量,'0');
  assert.equal(late.delivery[0].末次合格记录时间,'2026-09-09 12:00:00');
  const mixed=await report(master,changes,receipt.replace('补交','入库'));
  assert.equal(mixed.delivery[0].本批合格量,null);
  assert.equal(mixed.delivery[0].本批首诺日内合格量,null);
  const unknown=await report(master,changes.replaceAll('2026-09-08',''),receipt);
  assert.equal(unknown.delivery[0].本批首诺日内合格量,null);
  assert.equal(unknown.delivery[0].本批合格量,'48');
  const nodes=await report(master,changes,changes.replaceAll('合格入仓','出厂'),receipt);
  assert.deepEqual(nodes.delivery.map(x=>x.本批合格量),['48',null]);
  const frac=await report(master,changes,receipt.replace('件,28','件,0.1').replace('件,20','件,0.2'));
  assert.equal(frac.delivery[0].本批合格量,'0.3');
});
test('并列原因、顺序冲突及同日模糊时间无法判最新，真正重复的修订只折叠一次',async()=>{
  const equal=changes.replace(',10,',',,').replace(',2,',',,').replace('09-18','09-12');
  const timed=changes.replace('修订序号','修订时间').replace(',10,',',2026-08-18,').replace(',2,',',2026-08-18 15:00:00,');
  const reverse=changes.replace('修订原因','修订时间,修订原因').replace(',10,',',10,2026-08-16,').replace(',2,',',2,2026-08-23,');
  const noBase=await report(master,changes.replace(',2,等唛',',,'));
  assert.equal(noBase.delivery[0].当前预计日,null);
  const base=await report(master,changes.replace('09-18,2,等唛','09-08,,'));
  assert.equal(base.delivery[0].当前预计日,'2026-09-12');
  for(const data of [equal,timed,reverse]){
    const out=await report(master,data);
    assert.equal(out.delivery.length,1);
    assert.equal(out.delivery[0].当前预计日,null);
    assert.equal(out.delivery[0].变更及原单证据.length,2);
    assert.deepEqual(out.timeline.map(e=>e.原表.修订原因),['等布','等唛']);
  }
  const out=await report(master,timed.replace('08-18,','08-19,'));
  assert.equal(out.delivery[0].当前预计日,'2026-09-12');
  const dup=await batch([master,changes,changes]);
  assert.equal(dup.result.stats.dupe,2);
  assert.equal(st.journey.report(dup.result.rows).delivery[0].变更及原单证据.length,2);
});
test('六类业务可并存，单有质检或供方代号不能推定自有工厂或档口',async()=>{
  const qc='检验单号,检验环节,检品编码,检验数量,合格数,不合格数,供方代号|F1,成品,K17,5,4,1,D';
  assert.equal((await report(qc)).modes.length,0);
  const tables=[master,review,qc,'供方代号,交付点代号,供料方式,供应商类型|AA,P1,包工包料,档口',
    '账号代号,场次号,开播时间,统计口径|RoomA,R7,2026-09-10 18:00:00,支付',
    '门店代号,业务日,SKU编码,销售件数,退货件数,经营方式|HH,2026-09-08,K17M,6,2,加盟',
    '海外地点,渠道SKU,当前现货,店铺,快照时间|MAIN,SKU8,20,STORE1,2026-09-09 21:00:00',
    '生产单号,产品编码,计划生产数量,完工数量,生产方式|P1,K17M,16,11,自有工厂'];
  const {modes,timeline}=await report(...tables);
  assert.deepEqual(modes.map(m=>m.code),['A','B','C','D','E','F']);
  assert.deepEqual(modes[3].signals,['加盟']);
  assert.ok(!timeline.some(e=>e.表==='O01'||e.表==='L01'));
  const one=await report(sample.replace('转款状态','打样方式')+'自有版房');
  assert.deepEqual(one.modes.find(m=>m.code==='F').signals,['内部打样']);
});
test('评审原话、商品决策与经营结果分开。保持一次开发路径，复盘不产生角色、销量合并或审美推断',async()=>{
  const reviews=review.replace(',通过,缩领后可做样',',通过,')+'|D9,V2,2026-08-06,暂缓,成本偏高,商业评审';
  const sales='店铺,业务日,商品代号,统计口径,件数,款号,SKU编码,观察日|S1,2026-09-08,G1,支付,45,K17,,2026-09-09|S1,2026-09-08,G1,支付,25,K17,K17M,2026-09-09|S1,2026-09-08,G1,支付,20,K17,K17L,2026-09-09';
  const reason='店铺,业务日,款号,动作,件数,观察日,原因分类|S1,2026-09-08,K17,实退,6,2026-09-21,袖口紧|S1,2026-09-08,K17,实退,3,2026-09-21,色差';
  const master2=master+'|K17,K17L,黑,L';
  const {result:r}=await batch([master2,reviews,bridge,sales,reason]);
  const out=st.journey.report(r.rows);
  assert.equal(out.experience.paths,1);
  assert.equal(out.experience.hasMissing,1);
  assert.equal(out.timeline.find(x=>x.原表.结果==='通过').归类,'原因未说明');
  const target=out.timeline.find(x=>x.原表.结果==='暂缓');
  assert.equal(target.归类,'原因未分类');assert.deepEqual(target.线索,['商业']);
  assert.deepEqual(out.timeline.filter(x=>x.表==='M02').map(x=>x.原表.件数),['45','25','20']);
  assert.deepEqual(out.timeline.filter(x=>x.表==='C01').map(x=>x.原表.件数),['6','3']);
  assert.ok(!r.cards.some(c=>c.款式角色));
  assert.equal(r.stats.hold,0);
});
test('普通复盘文件排除待核与受限记录，原话只能显示成文本，受限包没有复盘痕迹',async()=>{
  const finance='主体代号,渠道,期间,款号,版次,统计口径,净收入,成本,渠道费|PRIVATEunit,天猫,2026-09,K17,1,结算,380,165,45';
  const hr='期间,部门,岗位,简历数,面试人数,入职人数|2026-09,PRIVATEstaff,设计师,2,2,1';
  const untrusted='</script><script>window.BAD=1</script>';
  const {result:r}=await batch([master,finance,hr,review.replace('领过高',untrusted)+'|D9,V3,2026-08-10,待决定,HOLDNOTE,稿评']);
  const z=unzip(await st.bundle(r,'common'));
  assert.equal(r.stats.hold,1);
  const txt=toText(z['款式复盘.html']);
  assert.match(txt,/\\u003c\/script\\u003e/);
  assert.ok(!txt.includes(untrusted));
  assert.doesNotMatch(txt,/PRIVATE|HOLDNOTE/);
  for(const name of ['finance','staff']){
    const p=unzip(await st.bundle(r,name));
    assert.ok(!Object.keys(p).some(n=>/历程|复盘|经验|交期核对|本批业务/.test(n)));
    assert.ok(!JSON.stringify(JSON.parse(toText(p['批次.json']))).includes('journey'));
  }
  const b=st.registry.empty(ctx.scope);
  const next=(await batch([master,review,bridge,finance,hr],{book:b})).commit();
  const files=unzip(st.registry.exportBook(next));
  const html=toText(files['款式复盘.html']);
  assert.doesNotMatch(html,/PRIVATE|HOLDNOTE/);
  assert.match(html,/缩领后可做样/);
  assert.match(html,/B00001\/F02S01-3/);
});

test('导出筛选条件只补原表缺列，跨店同地点同数量不因省略店名而折叠',async()=>{
  const stock='海外地点,渠道SKU,当前现货,快照时间|MAIN,SKU8,20,2026-09-09 21:00:00';
  const wide='订货单号,颜色,款号,S,M,L,合计|D1,黑,K17,3,0,2,5';
  const fulfill='门店代号,业务日,履约方式,履约总单数,已履约单数|S1,2026-09-08,门店发货,10,10';
  const {result,parts,plans}=await batch([stock,stock,wide,fulfill]);
  assert.equal(result.stats.hold,2);
  assert.equal(result.stats.dupe,0);
  const storeIssues=st.reviewGroups(result.rows).filter(g=>g.table==='O01');
  assert.equal(storeIssues.length,2);
  assert.ok(storeIssues.every(g=>/来源店铺/.test(g.action)));
  const items=['店铺=ShopOne','店铺=ShopTwo','轮次=签单','渠道=天猫'];
  setDefaults(plans,parts.map((p,i)=>p.id+'.'+items[i]));
  for(const p of parts)assert.deepEqual(st.verify(p,plans[p.id]),[]);
  const clean=st.clean(parts,plans,ctx);
  assert.equal(clean.stats.ok,6);
  assert.deepEqual(events(clean,'O01').map(x=>x.values.店铺),['ShopOne','ShopTwo']);
  assert.deepEqual(events(clean,'M07').map(x=>x.values.轮次),['签单','签单','签单']);
  assert.equal(events(clean,'R03')[0].values.渠道,'天猫');
  const src=await batch([stock.replace('|',',Store|')+',ShopOne']);
  const orig=src.plans[src.parts[0].id];
  delete orig.map.店铺;
  orig.fixed.店铺='ShopTwo';
  assert.match(st.verify(src.parts[0],orig).join(' '),/已有原列/);
});
