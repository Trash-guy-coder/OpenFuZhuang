// 只使用虚构数据，分别运行底层清洗和公开的自动整理命令。
import test from 'node:test';
import assert from 'node:assert/strict';
import {studio as st,loadBatch,defaults,Papa} from '../node.mjs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
const context={scope:'LabSep26',day:'2026-12-23'};
const csv=(s)=>Buffer.from('\ufeff'+Papa.unparse(s.split('|').map(t=>t.split(','))));
const entries=[
['B02','款色码','款号,SKU编码,颜色,尺码|K17,K17BS,黑,S|K17,K17BM,黑,M|K17,K17BL,黑,L|K17,K17PS,粉,S|K17,K17PM,粉,M|K17,K17PL,粉,L'],
['D01','过稿确认','开发号,版次,评审时间,结果,原因|DK17,V2,2026-08-10 14:00:00,通过,留立领先打黑样'],
['M04','批准记录','决策号,款号,颜色,渠道,结果,业务时间,批准量|DC1,K17,黑,电商,通过,2026-08-18 09:00:00,80|DC1,K17,粉,电商,通过,2026-08-18 09:00:00,40'],
['T01','黑色产前样','打样单号,款号,开发号,版次,打样阶段,打样数量,样衣号,样板状态,供方代号|T01,K17,DK17,V2,产前,1,YB,已封样,F7'],
['S02.order','采购首诺','采购单号,行号,交付批,供方代号,SKU编码,订量,单位,交付节点,首诺日|AP17,1,H1,F7,K17BS,20,件,合格入仓,2026-09-08|AP17,2,H1,F7,K17BM,30,件,合格入仓,2026-09-08|AP17,3,H1,F7,K17BL,30,件,合格入仓,2026-09-08|AP17,4,P1,F7,K17PS,10,件,合格入仓,2026-09-20|AP17,5,P1,F7,K17PM,20,件,合格入仓,2026-09-20|AP17,6,P1,F7,K17PL,10,件,合格入仓,2026-09-20'],
['S02.receipt','实收分批','收退单号,收退行号,采购单号,行号,交付批,SKU编码,业务时间,动作,数量,单位,合格量|IN1,1,AP17,1,H1,K17BS,2026-09-08 10:00:00,收货,18,件,16|IN1,2,AP17,2,H1,K17BM,2026-09-08 10:00:00,收货,28,件,26|IN1,3,AP17,3,H1,K17BL,2026-09-08 10:00:00,收货,24,件,24'],
['Q02','放行部分检验','检验单号,检验环节,检品编码,检验批,检验数量,合格数,不合格数,款号,单位|QC1,成品,Z17,H1,66,66,0,K17,件'],
['M01','店仓库存','货主代号,仓代号,SKU编码,快照时间,库存量,单位,已锁量,可售量|OWN1,WH2,K17BM,2026-09-08 18:00:00,26,件,6,16'],
['B01','店铺商品对应','来源,店铺,来源编号,款号,生效日,失效日|抖音,SHOP7,777,K17,2026-09-01,2026-09-15'],
['E01','商品访客','平台,店铺,业务日,商品代号,商品访客数,商品浏览量,支付件数,支付金额|抖音,SHOP7,2026-09-08,777,10,15,1,499'],
['L01','当晚场报','账号代号,场次号,开播时间,下播时间,统计口径,观察日,支付金额|HOST1,ROOM1,2026-09-08 19:00:00,2026-09-08 21:00:00,支付,2026-09-09,499'],
['L02','过款','账号代号,场次号,过款序号,款号,开始时间,结束时间|HOST1,ROOM1,1,K17,2026-09-08 19:25:00,2026-09-08 19:38:00'],
['R03','门店发货','门店代号,业务日,履约方式,履约总单数,已履约单数|STORE2,2026-09-09,店发,1,1'],
['C01','售后汇总','店铺,业务日,款号,动作,件数,观察日|SHOP7,2026-09-14,K17,实退,1,2026-09-16'],
['C03','异店退回验收','仓代号,检验批,SKU编码,实退量,实检量,可复架量|WH3,CHK1,K17BM,1,1,1']
];
const original=entries.map(([id,label,s],idx)=>({name:String(idx+1).padStart(2,'0')+label+'.csv',bytes:csv(s)}));
async function run(files){
 const parts=await loadBatch(files);
 const plans=defaults(parts);
 const kind=parts.map(p=>plans[p.id].table);
 const errors=parts.flatMap(p=>st.verify(p,plans[p.id]));
 assert.deepEqual(errors,[]);assert.deepEqual(kind,entries.map(p=>p[0]));
 const out=st.clean(parts,plans,context);
 return {stats:out.stats,binding:out.binding,rows:out.rows.map(r=>({type:r.table,link:r.link?.款号||null,unbound:r.unbound,status:r.status,hold:r.errors,notes:r.notes}))};
}
const root=fileURLToPath(new URL('../../',import.meta.url));
const file=(files,i,s)=>files.map((x,n)=>n===i?{...x,bytes:csv(s)}:x);
const confirmed=file(original,3,entries[3][2].replace('供方代号','供方代号,转款状态')+',已转款');
const approved=file(original,1,'开发号,款号,版次,评审时间,结果,原因|DK17,K17,V2,2026-08-10 14:00:00,通过,留立领先打黑样');
async function cli(inputs,args=[]){
  const scratch=await mkdtemp(join(tmpdir(),'ofz-k17-'));
  try{
    const names=[];
    for(const item of inputs){
      const target=join(scratch,item.name);
      await writeFile(target,item.bytes,{flag:'wx'});names.push(target);
    }
    const output=join(scratch,'result');
    const invoke=(target,extra=[])=>{
      const result=spawnSync(process.execPath,[join(root,'自动整理.mjs'),'--scope',context.scope,'--day',context.day,
        '--no-model','--out',target,...extra,...names],{encoding:'utf-8',cwd:root,windowsHide:true,timeout:60000,maxBuffer:4*1024*1024});
      assert.ok([0,2].includes(result.status),result.stderr+result.stdout.slice(0,400));
      assert.doesNotMatch(result.stdout,/DK17|K17BS|留立领|AP17/);
      return JSON.parse(result.stdout);
    };
    const first=invoke(output);
    if(!args.length)return first;
    const decisions=join(scratch,'verified.json');
    const choices=JSON.parse(await readFile(join(output,'确认单.json'),'utf8'));
    assert.equal(choices.links.length,2);
    const [item]=choices.links;
    assert.equal(item.confirmDevelopment,false);
    assert.ok(item.candidates.some(x=>x.style==='K17'&&x.proof.some(t=>t.includes('需核实转款'))));
    Object.assign(item,{style:'K17',approved:true,confirmDevelopment:args[0]});
    await writeFile(decisions,JSON.stringify(choices),{flag:'wx'});
    return invoke(join(scratch,'again'),['--decisions',decisions]);
  }finally{
    await rm(scratch,{recursive:true,force:true});
  }
}
test('十五表穿行，保留六个 SKU，场报和门店履约不分摊。原表转款与直接提供款号一致',async()=>{
  const rows=[];
  for(const [files,expected] of [[original,19],[approved,20],[confirmed,20]]){
    const value=await run(files),raw=await cli(files);
    const {stats:s,binding:b}=value;
    assert.deepEqual([s.read,s.ok,s.hold,s.dupe,s.skip],[28,28,0,0,0]);
    assert.deepEqual([b.masters,b.eligible,b.bound,b.unbound,b.other],[6,20,expected,20-expected,2]);
    assert.deepEqual(value.stats,raw.stats);assert.deepEqual(value.binding,raw.binding);
    assert.equal(raw.status,expected===19?'review':'ready');
    assert.equal(raw.styleTags.pending,1);
    assert.equal(raw.journey.transferred,files===confirmed?1:0);
    assert.deepEqual(value.rows.filter(o=>o.type==='D01').map(o=>o.link),[expected===19?null:'K17']);
    assert.deepEqual(value.rows.filter(o=>o.link===null&&!['B02','D01'].includes(o.type)).map(o=>o.type),['L01','R03']);
    rows.push(value.rows.filter(o=>o.type!=='D01'));
  }
  assert.deepEqual(rows[0],rows[1]);assert.deepEqual(rows[0],rows[2]);
});
test('助手经确认的本行决定默认不批量沿用，明确确认开发号才应用本批其余同号原稿',async()=>{
  const files=file(original,1,entries[1][2]+'|DK17,V1,2026-08-04 09:00:00,未过,领型偏高');
  for(const [confirm,n] of [[false,1],[true,0]]){
    const raw=await cli(files,[confirm]);
    assert.equal(raw.binding.unbound,n);assert.equal(raw.journey.transferred,2-n);
    assert.equal(raw.binding.manual,1);
  }
});
