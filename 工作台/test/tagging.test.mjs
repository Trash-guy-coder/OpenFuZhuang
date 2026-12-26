import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {studio as s,unzip,XLSX,workbook} from '../node.mjs';
import {runAgent} from '../agent.mjs';
const t=s.tags,opts={scope:'演练',day:'2026-12-21',rules:[],edits:{}};
const file=txt=>({name:'主表.csv',bytes:Buffer.from(txt)});
const str=bytes=>Buffer.from(bytes).toString('utf8').replace(/^\uFEFF/,'');
const cols='款号,SKU编码,颜色,尺码,款名,款式角色,款式特征\n';
const sample=cols+'001,A1,黑,S,短外套,动销款,基础款、图案款、质感款\n001,A2,白,L,短外套,,\n01,B1,红,M,夹克,,结构款\n1,C1,黑,S,卫衣,利润款,\n1,C2,白,L,卫衣,引流款,质感款\nK,D1,白,L,长裤,月度主推,';
const fin='主体代号,渠道,期间,款号,版次,统计口径,净收入,成本,渠道费,款式角色\nA,天猫,9月,01,01,结算,546,84.10,10,引流款';
async function run(text,more=[],opt={}){
  const parts=await s.loadBatch([file(text),...more]),plans=s.defaults(parts);
  const job=await s.organize(parts,plans,{...opts,...opt});
  return {r:job.result,parts,plans,job};
}
test('角色只按原款号聚合，同款色码合并，空值与冲突待补，已有角色和前导零不动',async()=>{
  const {r}=await run(sample);
  assert.equal(r.stats.ok,6);
  assert.deepEqual(r.cards.map(c=>c.款号),['001','01','1','K']);
  assert.deepEqual(r.cards.map(c=>c.款式角色),['动销款',null,null,null]);
  assert.deepEqual(r.cards[0].款式特征,['基础款','图案款','质感款']);
  assert.equal(r.cards[1].补标原因,'原表角色为空');
  assert.equal(r.cards[2].补标原因,'同款角色冲突');
  assert.deepEqual(r.cards[2].角色候选,['引流款','利润款']);
  assert.deepEqual(r.cards[2].标签依据,['F01S01-5','F01S01-6']);
  assert.equal(r.cards[3].补标原因,'原表角色无法识别');
  assert.deepEqual(t.counts(r.cards),{total:4,imported:1,marked:0,pending:3,conflicts:1,unknown:1});
  assert.equal(r.sources[0].ignored,0);
  assert.equal(r.sources[0].tagColumns.length,2);
  assert.ok(!JSON.stringify(r).includes('月度主推'));
});
test('无角色列与空白占位均不猜测，只有款号、款名也能打标，表头括号与常用分隔符可读',async()=>{
  const {r}=await run('款号,款名\nA,牛仔裤\nB,大衣');
  assert.equal(r.cards[0].款名,'牛仔裤');
  assert.ok(r.cards.every(c=>c.补标原因==='原表没有角色列'));
  const x=await run('款号,款式角色（单选）,款式特征（可多选）\n001,引流,基础款／图案款；结构款|图案款\n002,利润款/动销款,质感\n003,待定,\n004,9,');
  assert.deepEqual(x.r.cards.map(c=>c.款式角色),['引流款',null,null,null]);
  assert.deepEqual(x.r.cards[0].款式特征,['基础款','图案款','结构款']);
  assert.equal(x.r.cards[1].补标原因,'同款角色冲突');
  assert.equal(x.r.cards[2].补标原因,'原表角色为空');
  assert.equal(x.r.cards[3].补标原因,'原表角色无法识别');
});
test('多表合并，重复副本也核对角色，待核、被排除、未绑定和受限来源均不能代填',async()=>{
  const a=await run('款号,商品角色\n001,引流款\n001,利润款\n01,',[file(cols+'01,B1,白,,大衣,动销款,\n01,B2,白,M,大衣,利润款,'),file(fin)],
    {edits:{'F02S01-3':{set:{},skip:true,reason:'不在本批范围'}}});
  assert.equal(a.r.stats.dupe,1);assert.equal(a.r.stats.hold,1);
  assert.equal(a.r.cards.length,2);assert.ok(a.r.cards.every(c=>!c.款式角色));
  assert.equal(a.r.cards[0].补标原因,'同款角色冲突');
  const b=await run('款号,SKU编码,颜色,尺码\nA,S1,白,M',[file('仓代号,检验批,SKU编码,实退量,实检量,可复架量,款式角色\nW1,01,S1,2,2,1,利润款\nW1,02,XX,2,2,1,动销款')]);
  assert.equal(b.r.cards.length,1);assert.equal(b.r.cards[0].款式角色,'利润款');
});
test('快捷键多选可反选、角色只选一项、清空回到待补，未知按键无作用',()=>{
  let v={features:[],role:''};
  for(const k of '1234')v=t.advance(v,k);
  assert.deepEqual(v.features,['基础款','图案款','质感款','结构款']);
  for(const [k,role] of [['7','引流款'],['8','动销款'],['9','利润款'],['9','利润款']]){
    v=t.advance(v,k);assert.equal(v.role,role);
  }
  v=t.advance(v,'2');v=t.advance(v,'clear');
  assert.deepEqual(v,{role:'',features:['基础款','质感款','结构款']});
  assert.equal(t.advance(v,'5'),v);
});
test('原表、品牌、日期和款号绑定的打标进度不可覆盖明确角色，跨批、重复、错枚举和冲突全部拒绝',async()=>{
  const {r}=await run(sample),edits=new Map();
  assert.throws(()=>t.update(r.cards[0],edits,t.advance(t.base(r.cards[0]),'9')),/已有/);
  const v={features:['基础款','结构款'],role:'利润款'};
  t.update(r.cards[1],edits,v);
  const data=t.file(r,edits,'01');
  assert.deepEqual(t.read(r,data),edits);
  const item=data.changes[0];
  for(const patch of [{scope:'其他'},{proof:'x'},{day:'2026-12-22'},{changes:[item,item]},{cursor:'001'},{unknown:0},
      ...[{style:'001'},{style:'0'},{features:['结构款','基础款']},{features:['基础款','基础款']},{role:['利润款']},{role:'爆款'},{role:'7'},{x:'未授权'}].map(x=>({changes:[{...item,...x}]}))])
    assert.throws(()=>t.read(r,{...data,...patch}));
  assert.throws(()=>t.read(r,data,new Map([['01',{role:'引流款',features:[]}]])),/不一致/);
  const b=await run(sample.replace('夹克','皮夹克'));
  assert.throws(()=>t.read(b.r,data),/本批/);
  assert.equal(r.cards[1].款式角色,null);
  assert.equal(t.apply(r,data).cards[1].款式角色,'利润款');
});
test('普通区 Excel、CSV、JSONL 一款一行，受限交付与进度不串区，打标表可作为新清单读取',async()=>{
  const {r}=await run(sample,[file(fin)]);
  const e=new Map([['01',{role:'动销款',features:['结构款']}],['K',{role:'',features:['基础款']}]]);
  const f=t.file(r,e,'01'),after=t.apply(r,f);
  const mark=await s.checkpoint(r,opts,'common',f);
  assert.deepEqual(mark.styleTags,f);
  const recovered=await s.restore(r,opts,mark);
  assert.deepEqual(recovered.tagEdits,e);assert.equal(recovered.tagCursor,'01');
  await assert.rejects(()=>s.checkpoint(r,opts,'finance',f));
  const files=unzip(await s.bundle(after,'common'));
  const lines=str(files['款式证据.jsonl']).trim().split('\n').map(JSON.parse);
  assert.equal(lines.length,4);assert.equal(lines[1].角色来源,'人工补标');assert.equal(lines[1].款式角色,'动销款');
  assert.deepEqual(lines[3].款式特征,['基础款']);assert.equal(lines[3].款式角色,null);
  const meta=JSON.parse(str(files['批次.json']));
  assert.deepEqual(meta.styleTags,{total:4,imported:1,marked:1,pending:2,conflicts:1,unknown:1});
  const book=XLSX.read(files['核对与标准表.xlsx'],{type:'array'});
  assert.equal(book.Sheets.款式打标.A3.v,'01');assert.equal(book.Sheets.款式打标.C3.v,'动销款');
  const pass=await run(str(files['款式打标.csv']));
  assert.deepEqual(pass.r.cards.map(c=>c.款式角色),lines.map(c=>c.款式角色));
  const restricted=unzip(await s.bundle(after,'finance'));
  assert.ok(!restricted['款式打标.csv']);assert.ok(!JSON.parse(str(restricted['批次.json'])).styleTags);
  assert.ok(!XLSX.read(restricted['核对与标准表.xlsx'],{type:'array'}).Sheets.款式打标);
});
test('原表受保护内容和公式不会进入标签，数字型 Excel 款号不自动恢复',async()=>{
  const parts=await s.loadBatch([{name:'测试.xlsx',bytes:workbook({款式:[['款号','款式角色','款式特征'],['A1','13812345678','客户姓名：张三'],['A2','=HYPERLINK()','基础款'],[123,'利润款','基础款']]})}]);
  const r=s.clean(parts,s.defaults(parts),opts);
  assert.deepEqual(r.cards.map(c=>c.款号),['A1','A2']);assert.ok(r.cards.every(c=>!c.款式角色));
  assert.doesNotMatch(JSON.stringify(r),/13812345678|张三|HYPERLINK/);
});
test('只写了主图类型的图片可作参考，不能变成正式收录或跨款显示',async()=>{
  const raw=Object.values(unzip(readFileSync(new URL('../示例/分开交图示例/原图.zip',import.meta.url))))[0];
  const {parts,plans,job,r}=await run('款号,主图\n001,master.png\n002,',[{name:'master.png',bytes:raw}]);
  const view=s.comparison(parts,plans,job);
  const first=view.page({mode:'tags',card:0}),second=view.page({mode:'tags',card:1});
  assert.equal(first.keys.length,1);assert.equal(second.keys.length,0);
  assert.equal((await first.preview(first.keys[0])).size,raw.length);
  assert.equal(r.photos.items.length,0);
  assert.equal(view.page({mode:'card',card:0}).keys.length,0);
});
test('独立页隔天可接着标，换原表或换为业务交付进度时拒绝套用',async()=>{
  const raw='款号,款名\n001,外套\n002,卫衣';
  const a=await run(raw,[],{forTagsOnly:true});
  const b=await run(raw,[],{forTagsOnly:true,day:'2026-12-22'});
  const other=await run(raw.replace('卫衣','长裤'),[],{forTagsOnly:true,day:'2026-12-22'});
  const f=t.file(a.r,new Map([['001',{role:'利润款',features:['结构款']}]]),'002');
  assert.equal(t.read(b.r,f,new Map(),true).get('001').role,'利润款');
  assert.throws(()=>t.read(other.r,f,new Map(),true));
  const business=await run(raw);
  assert.throws(()=>t.read(business.r,f));
});
test('B1: 四类特征全 15 种非空组合、逆序重复词、多尺码和 CSV/JSON/Excel 往返，与角色分离且多热向量守约',async()=>{
  const all=t.features;
  assert.deepEqual(all,['基础款','图案款','质感款','结构款']);
  assert.deepEqual(t.roles,['引流款','动销款','利润款']);
  const combos=[];
  for(let mask=1;mask<16;mask++){
    const picked=all.filter((_,i)=>mask&(1<<i));
    combos.push({code:'C'+String(mask).padStart(2,'0'),picked,mask});
  }
  const lines=[cols.trim()];
  for(const {code,picked,mask} of combos){
    const rawText=[...picked].reverse().concat(picked[0]).join('、');
    lines.push(`${code},${code}-S,黑,S,示例${code},${t.roles[mask%3]},${rawText}`);
    lines.push(`${code},${code}-M,黑,M,示例${code},${t.roles[mask%3]},${picked.join('；')}`);
  }
  const {r}=await run(lines.join('\n'));
  assert.equal(r.cards.length,15);
  for(const [i,{code,picked,mask}] of combos.entries()){
    const card=r.cards[i];
    assert.equal(card.款号,code);
    assert.equal(card.色码.length,2);
    assert.deepEqual(card.款式特征,picked);
    assert.equal(card.特征来源,'原表');
    const fv=t.featureVector(card);
    assert.deepEqual(fv.vector,[0,1,2,3].map(b=>(mask&(1<<b))?1:0));
    assert.equal(fv.status,'confirmed');
  }
  const files=unzip(await s.bundle(r,'common'));
  const jsonl=str(files['款式证据.jsonl']).trim().split('\n').map(JSON.parse);
  assert.deepEqual(jsonl.map(c=>c.款式特征),combos.map(c=>c.picked));
  const csvRound=await run(str(files['款式打标.csv']));
  assert.deepEqual(csvRound.r.cards.map(c=>c.款式特征),combos.map(c=>c.picked));
  const wb=XLSX.read(files['核对与标准表.xlsx'],{type:'array'});
  const xlsxRows=XLSX.utils.sheet_to_json(wb.Sheets.款式打标,{header:1,defval:''});
  const xlsxParts=await s.loadBatch([{name:'款式打标.xlsx',bytes:workbook({款式打标:xlsxRows})}]);
  const xlsxRound=s.clean(xlsxParts,s.defaults(xlsxParts),opts);
  assert.deepEqual(xlsxRound.cards.map(c=>c.款式特征),combos.map(c=>c.picked));
  // 未确认、仅建议、草稿、主动留空或待核特征绝不写成 [0,0,0,0] 或自动补基础款
  assert.equal(t.featureVector({款式特征:[],特征来源:''}).vector,null);
  assert.equal(t.featureVector({款式特征:[],特征来源:'',模型建议:{features:['基础款']}}).vector,null);
  assert.equal(t.featureVector({款式特征:[],特征来源:'',特征留空:true}).vector,null);
  assert.equal(t.featureVector({款式特征:['图案款'],特征来源:'',特征待核:true,特征待核原因:'原表存在未映射特征词'}).vector,null);
  assert.equal(t.featureVector({款式特征:['基础款'],特征来源:'模型建议'}).vector,null);
});
test('B2: 未知工艺词不回显原文、已有角色+特征待核不再假完成、同款异色差异与同行多选区分、存库进度及CLI一致',async tc=>{
  const txt=cols+[
    'M1,M1-1,黑,M,混合词,动销款,图案款、绗缝',
    'M2,M2-1,黑,M,仅未知,利润款,绗缝',
    'M3,M3-1,黑,M,黑标白空,引流款,基础款',
    'M3,M3-2,白,M,黑标白空,引流款,',
    'M4,M4-1,黑,M,异色冲突,动销款,基础款',
    'M4,M4-2,白,M,异色冲突,动销款,图案款',
    'M5,M5-1,黑,M,同行多选,利润款,图案款、质感款'
  ].join('\n');
  const {r,parts,plans}=await run(txt);
  assert.ok(!JSON.stringify(r).includes('绗缝'));
  const by=code=>r.cards.find(c=>c.款号===code);
  const [m1,m2,m3,m4,m5]=['M1','M2','M3','M4','M5'].map(by);
  // 1) 图案款、绗缝：保留合法项和来源行，标待核，不回显未知词，AI 不代猜
  assert.deepEqual(m1.款式特征,['图案款']);
  assert.equal(m1.特征来源,'');
  assert.equal(m1.特征待核,true);
  assert.equal(m1.特征待核原因,'原表存在未映射特征词');
  assert.deepEqual(m1.标签依据,['F01S01-2']);
  assert.equal(t.eligible(m1),false);
  assert.equal(t.reviewable(m1),true);
  assert.equal(t.featurePending(m1),true);
  assert.equal(t.done(m1),false);
  // 2) 只有绗缝 + 利润款：保留角色和来源行，不得假完成
  assert.equal(m2.款式角色,'利润款');
  assert.deepEqual(m2.款式特征,[]);
  assert.equal(m2.特征待核,true);
  assert.equal(t.reviewable(m2),true);
  assert.equal(t.eligible(m2),false);
  assert.equal(t.featurePending(m2),true);
  assert.equal(t.done(m2),false);
  // 3) 黑基础 + 白留空：1张款卡，保留两色，沿用整款结论并注明白色未独立标注
  assert.equal(m3.色码.length,2);
  assert.deepEqual(m3.款式特征,['基础款']);
  assert.equal(m3.特征来源,'原表');
  assert.ok(!m3.特征待核);
  assert.deepEqual(m3.未独立标注颜色,['白']);
  assert.equal(t.done(m3),true);
  // 4) 黑基础 + 白图案：保留两条原始证据，标明色款差异，不自动求并集
  assert.deepEqual(m4.款式特征,[]);
  assert.equal(m4.特征来源,'');
  assert.equal(m4.特征待核,true);
  assert.equal(m4.特征待核原因,'同款异色特征不一致');
  assert.deepEqual(m4.标签依据,['F01S01-6','F01S01-7']);
  assert.deepEqual(m4.色款特征差异,[{颜色:'黑',特征:['基础款'],证据:'F01S01-6'},{颜色:'白',特征:['图案款'],证据:'F01S01-7'}]);
  assert.equal(t.reviewable(m4),true);
  assert.equal(t.eligible(m4),false);
  assert.equal(t.done(m4),false);
  // 5) 一行填"图案款、质感款"：合法多选，不误报跨色冲突
  assert.deepEqual(m5.款式特征,['图案款','质感款']);
  assert.equal(m5.特征来源,'原表');
  assert.ok(!m5.特征待核);
  assert.equal(t.done(m5),true);
  // 状态分项汇报
  assert.deepEqual(t.statusSummary(r.cards),{
    total:5,roleDone:5,rolePending:0,originalValid:2,featureHold:3,manualConfirmed:0,leftEmpty:0,aiPending:0,confirmedForModeling:2
  });
  // 未解决的特征待核不得作为确认真值写入款式库
  const emptyBook=s.registry.empty(opts.scope);
  const unresolvedEvent=s.registry.buildEvent(emptyBook,r,parts,plans);
  assert.equal(unresolvedEvent.marks.find(x=>x.style==='M1')?.features,undefined);
  assert.equal(unresolvedEvent.marks.find(x=>x.style==='M4')?.features,undefined);
  assert.deepEqual(unresolvedEvent.marks.find(x=>x.style==='M3')?.features,{value:['基础款'],source:'原表'});
  // 人工核实 M1（保留图案款确认）、M2（主动留空）、M4（经理确认为图案款），验证进度/恢复/打包/入库
  const edits=new Map();
  t.update(m1,edits,t.decide(m1,t.current(m1,edits),null,'confirm'));
  t.update(m2,edits,t.decide(m2,t.current(m2,edits),null,'empty'));
  let v4=t.decide(m4,t.current(m4,edits),null,'2');
  v4=t.decide(m4,v4,null,'confirm');
  t.update(m4,edits,v4);
  assert.equal(t.done(m1,edits.get('M1')),true);
  assert.equal(t.done(m2,edits.get('M2')),true);
  assert.equal(t.done(m4,edits.get('M4')),true);
  const tagFile=t.file(r,edits,'M4');
  assert.deepEqual(t.read(r,tagFile),edits);
  const cp=await s.checkpoint(r,opts,'common',tagFile);
  const restored=await s.restore(r,opts,cp);
  assert.deepEqual(restored.tagEdits,edits);
  const after=t.apply(r,tagFile);
  assert.deepEqual(t.statusSummary(after.cards),{
    total:5,roleDone:5,rolePending:0,originalValid:2,featureHold:0,manualConfirmed:2,leftEmpty:1,aiPending:0,confirmedForModeling:4
  });
  assert.deepEqual(t.featureVector(after.cards.find(c=>c.款号==='M1')).vector,[0,1,0,0]);
  assert.equal(t.featureVector(after.cards.find(c=>c.款号==='M2')).vector,null);
  assert.deepEqual(t.featureVector(after.cards.find(c=>c.款号==='M4')).vector,[0,1,0,0]);
  const bundleFiles=unzip(await s.bundle(after,'common'));
  const lines=str(bundleFiles['款式证据.jsonl']).trim().split('\n').map(JSON.parse);
  assert.equal(lines.find(c=>c.款号==='M2').特征留空,true);
  assert.equal(lines.find(c=>c.款号==='M4').特征来源,'人工补标');
  assert.ok(!lines.some(c=>c.特征待核));
  const resolvedEvent=s.registry.buildEvent(emptyBook,after,parts,plans);
  assert.deepEqual(resolvedEvent.marks.find(x=>x.style==='M4')?.features,{value:['图案款'],source:'人工补标'});
  // CLI (--no-model) 也能正确汇报 M2 待核，交回 --labels 后归零
  const tmp=await mkdtemp(join(tmpdir(),'ofz-b2-'));
  tc.after(()=>rm(tmp,{recursive:true,force:true}));
  const csvPath=join(tmp,'b2.csv');
  const m2Raw='\ufeff'+cols+'M2,M2-1,黑,M,仅未知,利润款,绗缝\n';
  await writeFile(csvPath,m2Raw);
  const first=await runAgent(['--scope','TEST','--day','2026-12-21','--no-model','--out',join(tmp,'out1'),csvPath]);
  assert.equal(first.report.todo.styles,1);
  assert.equal(first.report.todo.roles,0);
  assert.equal(first.report.todo.featureReview,1);
  assert.ok(first.report.styleTags.page);
  const m2File=await run(m2Raw,[],{scope:'TEST',day:'2026-12-21'});
  const m2Card=m2File.r.cards[0];
  const m2Edits=new Map();
  t.update(m2Card,m2Edits,t.decide(m2Card,t.current(m2Card,m2Edits),null,'empty'));
  const labelsPath=join(tmp,'labels.json');
  await writeFile(labelsPath,JSON.stringify(t.file(m2File.r,m2Edits)));
  const second=await runAgent(['--scope','TEST','--day','2026-12-21','--no-model','--labels',labelsPath,'--out',join(tmp,'out2'),csvPath]);
  assert.equal(second.report.todo.styles,0);
  assert.equal(second.report.todo.featureReview,0);
});
