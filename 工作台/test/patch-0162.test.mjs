// v0.16.2 仅使用合成表，核对从导入、回执到历史重放的业务结果。
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm,writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {studio as s,unzip,workbook,XLSX} from '../node.mjs';
import {createPreparation} from '../../数据准备/prep-service.mjs';
import {designRows,makeDesignData,designCounts} from '../../数据准备/design-model.mjs';
import {snapshotBook} from '../../数据准备/design-workbooks.mjs';
const scope='Patch162',timeZone='Asia/Shanghai',day='2026-09-30';
const master='款号,SKU编码,颜色,尺码|K17,K17M,黑,M|K18,K18M,白,M';
const empty=()=>s.registry.empty(scope);
const lines=(z,n)=>Buffer.from(unzip(z)[n]).toString('utf8').trim().split('\n').filter(Boolean).map(x=>JSON.parse(x));
const archive=(b,n,options)=>lines(s.registry.exportBook(b,options),n);
async function batch(raw,book=empty(),date=day,options={}){
  const parts=await s.loadBatch(raw.map((x,i)=>({name:'测试'+i+'.csv',bytes:Buffer.from(x.replaceAll('|','\n'))})));
  const plans=s.defaults(parts);
  for(const p of parts)assert.deepEqual(s.verify(p,plans[p.id]),[]);
  const {result}=await s.organize(parts,plans,{scope,day:date,book,...options});
  const event=(choice={})=>s.registry.buildEvent(book,result,parts,plans,new Map(),choice,undefined,{at:date+'T04:00:00Z',timeZone});
  return {result,event,save:choice=>s.registry.stage(book,event(choice))};
}
async function fresh(){return (await batch([master],empty(),'2026-08-25')).save()}
function replay(book){
  const b=empty();
  for(const e of structuredClone(book.journal))s.registry.replay(b,e);
  return s.registry.rebuild(b);
}
async function scratch(t){
  const base=await realpath(tmpdir()),root=await mkdtemp(join(base,'ofz-162-'));
  t.after(async()=>{assert.equal(await realpath(root),root);await rm(root,{recursive:true,maxRetries:3})});
  return root;
}
const order='采购单号,行号,交付批,供方代号,SKU编码,订量,单位,交付节点,首诺日,预计日,修订序号,修订原因|P1,1,B1,V4,K17M,50,件,合格入仓,2026-09-08,2026-09-12,1,等布';
const next=order.replace('09-12,1,等布','09-14,2,改期');
const receipt='收退单号,收退行号,采购单号,行号,交付批,SKU编码,业务时间,动作,数量,单位,合格量|R1,1,P1,1,B1,K17M,2026-09-08 10:00:00,收货,30,件,30';
const bad=receipt.replace('R1,','R2,').replace('30,件,30','20,件,21');
const delivery=b=>archive(b,'交期核对.jsonl');
test('N05 按原单行和交付批跨批核对归属，换 SKU、供应商或单位不创建第二笔',async()=>{
  const base=(await batch([order,order.replace('B1','B2')],await fresh())).save();
  for(const changed of [next.replace('K17M','K18M'),next.replace('V4','V7'),next.replace('件','箱'),next.replace('50','51'),next.replace('09-08','09-07')]){
    const job=await batch([changed],base);
    assert.equal(job.result.stats.hold,1);
    const book=replay(job.save()),list=delivery(book);
    assert.equal(list.length,2);
    assert.equal(list[0].当前预计日,null);assert.equal(list[0].计入当前订量,null);
    assert.equal(list[0].待核证据.length,1);
    assert.equal(list[1].当前预计日,'2026-09-12');
    assert.equal(delivery(base)[0].当前预计日,'2026-09-12');
    const fixed=(await batch([next],book)).save();
    assert.equal(delivery(fixed)[0].当前预计日,'2026-09-14');
    assert.equal(delivery(fixed)[0].计入当前订量,'50');
  }
});
test('N06 待核收货不丢失，保留已核部分，其他收货不能误清，原行修正才恢复',async()=>{
  const before=(await batch([order,receipt],await fresh())).save();
  const incoming=await batch([bad],before);
  assert.equal(incoming.result.stats.hold,1);
  const held=replay(incoming.save());
  const a=delivery(held)[0];
  assert.deepEqual([a.当前预计日,a.本批合格量,a.已核部分合格量],[null,null,'30']);
  assert.equal(archive(held,'采购待核.jsonl').length,1);
  assert.equal(archive(held,'有效记录.jsonl').filter(x=>x.表==='S02.receipt').length,1);
  const other=(await batch([receipt.replace('R1','R3').replace('30,件,30','1,件,1')],held)).save();
  assert.equal(delivery(other)[0].当前预计日,null);
  const fixed=replay((await batch([bad.replace('件,21','件,19')],other)).save());
  const b=delivery(fixed)[0];
  assert.deepEqual([b.当前预计日,b.本批合格量,b.待核证据],['2026-09-12','50',[]]);
  assert.equal(delivery(held)[0].当前预计日,null);
});
test('N06 先到的异常收货同样阻止晚到的采购批次恢复预计日',async()=>{
  const holds=(await batch([bad],await fresh())).save();
  const x=(await batch([order,receipt],holds)).save();
  assert.equal(delivery(x)[0].当前预计日,null);
  assert.equal(delivery(x)[0].已核部分合格量,'30');
});
test('N31 仅状态变化也需明确确认。保留旧版、确认撤单、未知状态的当前订量分别处理',async()=>{
  const row=order.replace('修订原因','修订原因,采购状态')+',已下单';
  const canceled=row.replace('已下单','已撤单');
  const b=(await batch([row],await fresh())).save();
  const j=await batch([canceled],b),id=j.result.rows[0].id;
  assert.equal(j.result.sources[0].ignored,0);assert.equal(j.event().pending,1);
  assert.throws(()=>j.save());assert.equal(j.event({[id]:'old'}).rows.length,0);
  assert.equal(delivery(b)[0].计入当前订量,'50');
  const c=replay(j.save({[id]:'new'})),v=delivery(c)[0];
  assert.deepEqual([v.订量,v.计入当前订量,v.当前预计日],['50','0',null]);
  assert.deepEqual(archive(c,'采购变更历史.jsonl').map(x=>x.记录.采购状态),['已下单','已撤单']);
  const uncertain=await batch([row.replace('已下单','撤单申请中')],b);
  assert.equal(uncertain.result.stats.hold,1);assert.equal(delivery(uncertain.save())[0].计入当前订量,null);
  assert.equal((await batch([row,canceled],await fresh())).result.stats.hold,2);
  assert.equal((await batch([canceled.replace('采购状态','订单状态')],await fresh())).event().pending,1);
});
const live='账号代号,场次号,开播时间,下播时间,统计口径|L1,Live1,2026-09-08 23:30:00,2026-09-09 01:30:00,支付';
const slot='账号代号,场次号,过款序号,款号,开始时间,结束时间|L1,Live1,2,K17,2026-09-09 01:27:00,2026-09-09 01:42:00';
test('N07 场次先到、后到和同批均剔除越界过款，不串账号，不把越界行写入有效历程',async()=>{
  const base=await fresh();
  assert.equal((await batch([live,slot],base)).result.stats.hold,1);
  const past=(await batch([live],base)).save();
  assert.equal((await batch([slot],past)).result.stats.hold,1);
  const item=(await batch([slot],base)).save();
  assert.match(archive(item,'过款待核.jsonl')[0].原因,/待匹配/);
  const wrong=(await batch([live.replace('L1,','L2,')],item)).save();
  assert.match(archive(wrong,'过款待核.jsonl')[0].原因,/待匹配/);
  const result=replay((await batch([live],wrong)).save());
  assert.match(archive(result,'过款待核.jsonl')[0].原因,/不在/);
  assert.ok(!archive(result,'有效记录.jsonl').some(x=>x.表==='L02'));
  assert.equal(s.journey.report([...result.rows.values()]).events,0);
  const revised=await batch([live.replace('01:30','01:50')],result);
  const fixed=revised.save({[revised.result.rows[0].id]:'new'});
  assert.equal(archive(fixed,'款式历程.jsonl')[0].表,'L02');
});
test('N07 正好在下播时间结束可用，缺少下播时间不会推断完整区间',async()=>{
  const end=slot.replace('01:42','01:30'),b=await fresh();
  const correct=(await batch([live],(await batch([end],b)).save())).save();
  assert.equal(archive(correct,'款式历程.jsonl').length,1);
  const open=live.replace(',下播时间','').replace(',2026-09-09 01:30:00','');
  const wait=(await batch([open,end],b)).save();
  assert.match(archive(wait,'过款待核.jsonl')[0].原因,/缺少下播/);
});
const designMatrix=[['款号','SKU编码','颜色','尺码','设计人','款式标签'],['K17','SAME','黑','M','甲组','基础款'],['K18','SAME','白','L','乙组','图案款']];
test('N08 标签已齐也要把冲突行指回设计经理，经理不能直接验收',async t=>{
  const data=makeDesignData([designRows({id:'F01S01',sheet:1,data:designMatrix.map((c,i)=>({n:i+1,c}))},0,{day})]);
  assert.equal(designCounts(data).conflicts,2);
  const excel=XLSX.read(snapshotBook(data),{type:'array'});
  assert.deepEqual(XLSX.utils.sheet_to_json(excel.Sheets['编号冲突']).map(r=>+r.原行),[2,3]);
  const dir=await scratch(t),clock=()=>Date.UTC(2026,11,24,4);
  const api=await createPreparation({root:join(dir,'design'),clock,launch:async()=>{}});
  const call=(type,opts={})=>api.run({type,...opts},{root:join(dir,'local-results')});
  try{
    const profile={channels:['shop'],origins:['design'],name:'虚构品牌',id:'',assignments:[{team:'team8',owner:'',report:'DStyle'}]};
    const b=(await call('configure',{profile,rev:''})).board;
    const id=b.company.tasks[0].id;
    await call('start',{id,rev:b.rev});
    const upload=await api.file('xlsx',Buffer.from(workbook({设计:designMatrix})));
    const submission=await call('submit',{id:upload.id,index:0,confirm:true});
    const task=submission.board.company.tasks[0];
    assert.equal(task.qualified,false);assert.equal(task.result.issues,2);
    assert.doesNotMatch(JSON.stringify(task),/SAME|K17|K18/);
    await assert.rejects(call('review',{rev:submission.board.rev,id,batch:task.result.batch,trace:true,answer:true}));
  }finally{api.close()}
});
const quality='仓代号,检验批,SKU编码,实退量,实检量,可复架量|WH1,Q1,X1,7,5,3';
test('N12 人工确认和再次沿用已确认关系不提高首次自动率，重放后不变',async()=>{
  const b=(await batch([quality],await fresh())).save();
  const row=[...b.rows.values()].find(x=>x.table==='C03');
  const event=s.registry.resolveEvent(b,row,{style:'K17',evidence:s.linker.descriptor(row),remember:true,from:'',to:''});
  const v=replay(s.registry.stage(b,event));
  assert.deepEqual([v.binding.firstAutoRate,v.binding.manual,v.binding.rate],[0,1,100]);
  const second=(await batch([quality.replace('Q1','Q2')],v)).save();
  assert.deepEqual([second.binding.firstRule,second.binding.firstUnbound,second.binding.firstAuto],[1,1,0]);
  const third=(await batch([quality.replace('Q1','Q3').replace('X1','K17M')],second)).save();
  assert.deepEqual([third.binding.firstAutoRate,third.binding.rate],[33.3,100]);
  assert.deepEqual(archive(third,'有效记录.jsonl').filter(x=>x.表==='C03').map(x=>x.首次配款),['unbound','rule','auto']);
});
test('N12 主档晚到不改第一次，旧库缺少首次证据不能反推历史自动率',async()=>{
  const b=(await batch([quality.replace('X1','K17M')],empty(),'2026-08-23')).save();
  const v=(await batch([master],b)).save();
  assert.equal(v.binding.firstAutoRate,0);assert.equal(v.binding.rate,100);
  const legacy=structuredClone(v);
  for(const e of legacy.journal)for(const r of e.rows)delete r.firstMatch;
  const old=replay(legacy);
  assert.equal(old.binding.firstUnknown,1);assert.equal(old.binding.firstAutoRate,null);
});
test('N13 失效日当天从答复、当前导出和冻结中排除，历史可核实',async()=>{
  const raw='问题代号,适用范围,版次,问题分类,已审答复,审核状态,款号,失效日|Q1,国内,V1,版型,示例答复,已审核,K17,2026-09-15';
  const book=replay((await batch([raw],await fresh(),'2026-09-10')).save());
  for(const d of ['2026-09-14','2026-09-15','2026-09-16']){
    const valid=d==='2026-09-14';
    assert.equal(archive(book,'有效记录.jsonl',{day:d}).some(x=>x.表==='C02'),valid);
    const card=s.registry.detail(book,{day:d,style:'K17'}).rows.find(x=>x.table==='C02');
    assert.equal(card.values.已审答复,valid?'示例答复':null);
    if(!valid){
      assert.match(card.answerReview,/已失效/);
      assert.equal(archive(book,'失效答复.jsonl',{day:d})[0].记录.已审答复,'示例答复');
    }
    const snap=await s.freeze.freezeAt(book,{timeZone,asOf:d+'T00:00:00+08:00'});
    assert.equal([...snap.frozenBook.rows.values()].some(x=>x.table==='C02'),valid);
  }
});
const production='生产单号,产品编码,计划生产数量,完工数量,合格入库量,不合格入库量,款号,单位,快照日|P1,P17,100,100,85,35,K17,件,2026-09-08';
test('N18 完工分项不平跨次仍有提示，按同一快照更正后方可计入合格率',async()=>{
  const b=replay((await batch([production],await fresh())).save());
  const get=book=>archive(book,'有效记录.jsonl').find(x=>x.表==='Q01');
  assert.equal(get(b).计入合格率分母,false);
  assert.match(get(b).提示.join(''),/完工/);
  const update=await batch([production.replace(',35,',',15,')],b);
  const c=replay(update.save({[update.result.rows[0].id]:'new'}));
  assert.deepEqual(get(c).提示,[]);assert.equal(get(c).计入合格率分母,true);
  assert.equal(get(b).计入合格率分母,false);
});
const sale='店铺,业务日,商品代号,统计口径,件数,款号,SKU编码,观察日,金额|S1,2026-09-08,G1,净售,10,K17,,2026-09-09,1000|S1,2026-09-08,G1,净售,9,K17,K17M,2026-09-09,900';
test('N30 仅对同一观察口径计算差额，金额独立核对，数量不相加',async()=>{
  const check=async v=>(await batch([master,v])).result.reconciliation;
  const bad=await check(sale);
  assert.equal(bad.total,1);
  assert.deepEqual([bad.items[0].quantityDiff,bad.items[0].amountDiff],['1','100']);
  const same=sale.replace(',9,K17',',10,K17');
  assert.equal((await check(same)).total,1);
  assert.equal((await check(same.replace(',900',',1000'))).status,'matched');
  assert.equal((await check(sale.replace('09-09,900','09-10,900'))).total,0);
});
test('N30 命令行交付文件并明确业务待核，给出原行和责任部门',async t=>{
  const dir=await scratch(t),out=join(dir,'out'),files=[join(dir,'主档.csv'),join(dir,'销售.csv')];
  await writeFile(files[0],'款号,SKU编码,颜色,尺码,款式特征,款式角色\nK17,K17M,黑,M,基础款,利润款');
  await writeFile(files[1],sale.replaceAll('|','\n'));
  const r=spawnSync(process.execPath,['自动整理.mjs','--no-model','--scope',scope,'--day',day,'--out',out,...files],{cwd:new URL('../../',import.meta.url),encoding:'utf8',windowsHide:true});
  const rep=JSON.parse(r.stdout);
  assert.deepEqual([r.status,rep.status,rep.written],[2,'review',true]);
  assert.equal(rep.reconciliation.items[0].refs.length,2);
  assert.equal(rep.reconciliation.items[0].owner,'商品运营');
  assert.equal(rep.issueCount,1);assert.equal(rep.reviewGroups.total,1);
  assert.doesNotMatch(JSON.stringify(rep.reconciliation),/K17M/);
  assert.ok((await readFile(join(out,'待核.jsonl'),'utf8')).includes('商品运营'));
});
test('N30 部门回执能选商品日表并阻止带差额验收，同一任务更正后恢复',async t=>{
  const dir=await scratch(t),clock=()=>Date.UTC(2026,11,24,4);
  const api=await createPreparation({root:join(dir,'team'),clock,launch:async()=>{}});
  const call=(type,opts={})=>api.run({type,...opts},{root:join(dir,'output')});
  try{
    const profile={channels:['shop'],origins:['design'],name:'虚构商品部',id:'',assignments:[{team:'team7',owner:'',report:'M02'}]};
    const first=(await call('configure',{profile,rev:''})).board;
    const id=first.company.tasks[0].id;
    const submit=async(b,data)=>{
      await call('start',{id,rev:b.rev});
      const file=await api.file('csv',Buffer.from(data.replaceAll('|','\n')));
      return (await call('submit',{id:file.id,index:0,confirm:true})).board;
    };
    const held=await submit(first,sale),task=held.company.tasks[0];
    assert.equal(task.status,'review');assert.equal(task.result.issues,1);
    assert.match(task.problems.join(''),/商品运营/);
    assert.doesNotMatch(JSON.stringify(task.result),/K17|1000|900/);
    await assert.rejects(call('review',{rev:held.rev,id,batch:task.result.batch,trace:true,answer:true}));
    const fixed=await submit(held,sale.replace(',9,K17',',10,K17').replace(',900',',1000'));
    assert.equal(fixed.company.tasks[0].qualified,true);
    assert.equal(fixed.company.tasks[0].result.issues,0);
    assert.equal(fixed.company.tasks[0].passed,false);
  }finally{api.close()}
});
