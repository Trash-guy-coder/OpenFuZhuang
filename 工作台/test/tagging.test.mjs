import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {studio as s,unzip,XLSX,workbook} from '../node.mjs';
const t=s.tags,opts={scope:'演练',day:'2026-12-21',rules:[],edits:{}};
const file=txt=>({name:'主表.csv',bytes:Buffer.from(txt)});
const str=bytes=>Buffer.from(bytes).toString('utf8').replace(/^\uFEFF/,'');
const cols='款号,SKU编码,颜色,尺码,款名,款式角色,款式特征\n';
const sample=cols+'001,A1,黑,S,短外套,动销款,图案款、质感款\n001,A2,白,L,短外套,,基础款\n01,B1,红,M,夹克,,结构款\n1,C1,黑,S,卫衣,利润款,\n1,C2,白,L,卫衣,引流款,质感款\nK,D1,白,L,长裤,月度主推,';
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
