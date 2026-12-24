import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm,readdir,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {archiveFixture,sources} from './office-archive-fixture.mjs';
import {archiveRows,archiveLimit,archiveHeaders} from './office-records.mjs';
import {planArchive,receiveArchive,showArchive} from './office-archive.mjs';
import {fileTarget,directoryCommand,discover} from './office-file.mjs';
import {parseRead,readOnlyFeishu} from './feishu-readonly.mjs';
import {XLSX} from '../工作台/node.mjs';
async function make(t,source,edit=()=>{}){
  const root=await realpath(await mkdtemp(join(tmpdir(),'ofz-file-')));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const fixture=archiveFixture();
  const {input,driver}=fixture;
  input.allSheets=true;
  input.tables=[{...input.tables.find(s=>s.source===source),sheet:''}];
  edit(fixture);
  const plan=await planArchive(input,driver,new Set([source]));
  const view=showArchive(plan);
  const approval={id:view.id,confirm:true,download:false,allSheets:true,maps:view.tables.map(f=>({columns:'all',keys:f.keys}))};
  const run=(changes={})=>receiveArchive(plan,{...approval,...changes},driver,{root});
  return {...fixture,view,plan,root,run};
}
test('飞书字段末页仍带最后字段标识时按总数结页，核对页和读取阶段都能通过',async t=>{
  const {run,calls}=await make(t,'feishu',({driver})=>{
    const read=driver.read;
    driver.read=async(s,a)=>{
      const r=await read(s,a);
      if(a[1]==='GET'){
        const d=r.data;
        d.page_token=d.items.at(-1).field_id;d.total=d.items.length;
        return {identity:'user',ok:true,data:r};
      }
      return r;
    };
  });
  assert.equal((await run()).summary.file.read,3);
  assert.equal(calls.filter(c=>c[1]==='header').length,9);
});
test('飞书多页表头保留有效游标，漏项、重复页、矛盾末页指明子表和页码',async()=>{
  const t={source:'feishu',whole:true,title:'样衣明细',where:{app:'Demo',table:'tbl123'}};
  const field=n=>({field_id:'fld'+n,field_name:'列'+n,type:1});
  const driver=changes=>({read:async(s,a)=>{
    const tail=JSON.parse(a.at(-1)).page_token;
    return {data:tail?{items:[field(101)],has_more:false,page_token:'fld101',total:101,...changes}:
      {items:Array.from({length:100},(_,i)=>field(i+1)),has_more:true,page_token:'fld100',total:101}};
  }});
  assert.equal((await archiveHeaders(t,driver({}))).fields.length,101);
  for(const change of [{items:[]},{items:[field(1)]},{page_token:'fld100'},{has_more:true,page_token:'fld100'},{total:102},{has_more:undefined}])
    await assert.rejects(archiveHeaders(t,driver(change)),/样衣明细.*字段第 2 页/);
});
for(const source of sources)test(source+' 单链接列出三张子表，确认后按表 ID 读全量，保留中文原表名',async t=>{
  const {view,calls,run}=await make(t,source);
  assert.deepEqual(view.tables.map(t=>t.title),['商品色码','设计图','面辅料']);
  assert.equal(view.file.ignored,source==='wecom'?1:0);
  assert.deepEqual(calls.map(c=>c[1]),['directory','header','header','header']);
  await assert.rejects(run({allSheets:undefined}));
  assert.equal(calls.length,4);
  const {summary,folder}=await run();
  assert.equal(summary.file.read,3);assert.equal(summary.read,3);assert.equal(summary.excluded,9);
  assert.equal(calls.filter(c=>c[1]==='directory').length,3);
  for(const [i,[,,args]] of calls.filter(c=>c[1]==='records').entries()){
    assert.ok(args.join(' ').includes('tblFile'+i));
    assert.doesNotMatch(args.join(' '),/负责人|fld8|view_id|filter|sheet_title/);
    if(source==='feishu'){
      assert.throws(()=>parseRead(args));
      assert.equal(parseRead(args,true).method,'POST');
    }
  }
  const data=JSON.parse(await readFile(join(folder,'资料库.json'),'utf8'));
  assert.equal(data.tables[2].title,'面辅料');
  assert.ok(!data.tables[0].where.view);
  const book=XLSX.read(await readFile(join(folder,'资料索引.xlsx')),{type:'buffer'});
  assert.equal(book.Sheets.资料概览.M4.v,'面辅料');
  assert.equal(book.Sheets.资料概览.N2.v,'整张子表');
});
test('整份文件超过八表，含跨页、空表和没有可读列的子表，分别核数',async t=>{
  const {run}=await make(t,'feishu',({driver})=>{
    driver.directory=async()=>({data:{tables:Array.from({length:10},(_,n)=>({id:'tbl'+n,name:'子表'+n})),total:10}});
    driver.read=async(s,args)=>{
      const table=/\/tables\/tbl(\d+)\//.exec(args[2])[1];
      if(args[1]==='GET')return {data:{items:[{field_id:'f',field_name:table==='9'?'手机':'款号',type:1}],has_more:false}};
      assert.notEqual(table,'9');
      const offset=JSON.parse(args[8]).page_token?100:0;
      const total=table==='8'?0:101;
      const more=total>offset+100;
      const items=Array.from({length:Math.min(100,total-offset)},(_,n)=>({record_id:'rec'+(offset+n),fields:{款号:'S'+(offset+n)}}));
      return {data:{items,total,has_more:more,...(more?{page_token:'after100'}:{})}};
    };
  });
  const {summary}=await run();
  assert.deepEqual(summary.file,{found:10,read:9,empty:1,skipped:1,ignored:0});
  assert.equal(summary.read,808);assert.equal(summary.sheets[0].pages,2);assert.equal(summary.sheets[0].reported,101);
  assert.equal(summary.status,'review');
});
test('目录增减或改名、表头漂移和分页不完整均不交付半批',async t=>{
  for(const kind of ['before','after','field','paging']){
    const {driver,calls,run,root}=await make(t,'wecom');
    const {directory,read}=driver;
    let count=0;
    driver.directory=async(...args)=>{
      const data=await directory(...args);
      if(++count===(kind==='before'?1:kind==='after'?2:0))data.sheets[1].title='已改名';
      return data;
    };
    driver.read=async(...args)=>{
      const data=await read(...args);
      if(kind==='field'&&data.fields)data.fields.push({field_id:'added',field_title:'新增列',field_type:'text'});
      if(kind==='paging'&&data.records)data.total=2;
      return data;
    };
    await assert.rejects(run());
    assert.deepEqual(await readdir(root),[]);
    if(kind==='before'||kind==='field')assert.ok(!calls.some(c=>c[1]==='records'));
  }
});
for(const source of sources)test(source+' 宽表按记录 ID 合并乱序列组，缺行或换行拒绝交付',async t=>{
  const n=archiveLimit(source);
  const {driver,plan}=await make(t,source,f=>{
    const read=f.driver.read;
    f.driver.read=async(s,args)=>{
      if(!['GET','field','fields'].includes(args[1]))return read(s,args);
      const all=Array.from({length:n+1},(_,i)=>({field_id:'f'+i,name:'列'+i,type:'text'}));
      if(s==='dingtalk')return {fields:all,hasMore:false};
      const start=Number(JSON.parse(args.at(-1))[s==='feishu'?'page_token':'cursor']||0);
      const chunk=all.slice(start,start+100),more=all.length>start+100;
      if(s==='feishu')return {data:{items:chunk,total:all.length,has_more:more,...(more?{page_token:String(start+100)}:{})}};
      return {errcode:0,fields:chunk,total:all.length,has_more:more,...(more?{next_cursor:String(start+100)}:{})};
    };
  });
  const a=plan.tables[0];
  let wrong=false;
  const read=driver.read;
  driver.read=async(s,args)=>{
    if(['GET','fields','field'].includes(args[1]))return read(s,args);
    const cols=s==='dingtalk'?args[args.indexOf('--field-ids')+1].split(','):JSON.parse(args.at(-1))[s==='feishu'?'field_names':'field_titles'];
    assert.ok(cols.length<=n);
    const rows=(cols.length===1?['B',wrong?'C':'A']:['A','B']).map(id=>{
      const data=Object.fromEntries(cols.map(k=>[k,id+k.slice(1)]));
      return {id,...(s==='feishu'?{fields:data}:s==='dingtalk'?{cells:data}:{values:data})};
    });
    return s==='feishu'?{data:{items:rows,has_more:false}}:s==='dingtalk'?{records:rows,hasMore:false}:{errcode:0,records:rows,has_more:false};
  };
  const audit={};
  const rows=await archiveRows(a,a.fields,driver,{audit});
  assert.equal(audit.groups,2);
  assert.equal(rows[0].values['列'+n],'A'+n);
  assert.equal(rows[1].values['列'+n],'B'+n);
  wrong=true;
  await assert.rejects(archiveRows(a,a.fields,driver),/记录发生变化/);
});
test('目录固定指令仅限指定文件，缺权限、重号、数量不符或外站均不继续',async()=>{
  const file=fileTarget('feishu','https://demo.feishu.cn/base/Demo?table=tblOne&view=vewOne');
  assert.equal(file.address,'https://demo.feishu.cn/base/Demo');
  assert.deepEqual(directoryCommand(file),['base','+table-list','--as','user','--base-token','Demo','--format','json']);
  assert.equal(directoryCommand(fileTarget('wecom','https://doc.weixin.qq.com/smartsheet/abcde'))[2],'list');
  assert.equal(directoryCommand(fileTarget('dingtalk','https://alidocs.dingtalk.com/i/nodes/example?baseId=abc'))[2],'get');
  assert.throws(()=>fileTarget('feishu','https://demo.feishu.cn.evil.test/base/Example'));
  assert.throws(()=>fileTarget('dingtalk','--debug'));
  assert.throws(()=>fileTarget('wecom','https://doc.weixin.qq.com/doc/abcdef'));
  await assert.rejects(discover(file,{capabilities:()=>({table:true}),directory:async()=>assert.fail()}),/子表目录/);
  const s={id:'tblDemo',name:'示例'};
  for(const result of [{tables:[s],total:2},{tables:[s,s]},{tables:[s],has_more:true},{tables:[s],truncated:true},{tables:[s],base_token:'other'}])
    await assert.rejects(discover(file,{directory:async()=>result}));
});
test('企微末页省略可选标记时按目录与前页总数核实，分页计数不一致时拒绝交付',async t=>{
  for(const bad of [false,true]){
    const {run,root}=await make(t,'wecom',({driver})=>{
      const {directory,read}=driver;
      driver.directory=async(...args)=>{
        const o=await directory(...args);
        for(const sheet of o.sheets.slice(0,3)){sheet.record_count=2;sheet.field_count=11}
        return o;
      };
      driver.read=async(s,args)=>{
        const p=await read(s,args);
        if(p.fields){delete p.has_more;p.fields_count=p.fields.length;return p}
        if(JSON.parse(args.at(-1)).cursor){
          p.records[0].record_id='row2';delete p.has_more;
          p.records_count=bad?2:1;
        }else Object.assign(p,{records_count:1,total:2,has_more:true,next_cursor:'two'});
        return p;
      };
    });
    if(bad){await assert.rejects(run(),/商品色码.*记录第 2 页.*单页数量/);assert.deepEqual(await readdir(root),[])}
    else assert.equal((await run()).summary.read,6);
  }
});
test('企微目录确认的空表计零，声明非空却未返回记录时整批停止',async t=>{
  for(const count of [0,5]){
    const {run,root}=await make(t,'wecom',({driver})=>{
      const {directory,read}=driver;
      driver.directory=async(...args)=>{
        const o=await directory(...args);o.sheets[0].record_count=count;return o;
      };
      driver.read=async(s,args)=>args[1]==='records'&&JSON.parse(args.at(-1)).sheet_id==='tblFile0'?{errcode:0}:read(s,args);
    });
    if(!count)assert.equal((await run()).summary.file.empty,1);
    else{await assert.rejects(run());assert.deepEqual(await readdir(root),[])}
  }
});
test('飞书目录受本人连接范围限制，整文件记录请求不能注入筛选器或视图',async()=>{
  const user={available:true,openId:'demo',scope:'base:field:read base:record:retrieve base:table:read offline_access'};
  const client=readOnlyFeishu({env:{},loginUser:async()=>assert.fail(),call:async args=>args[0]==='auth'?
    {brand:'feishu',appId:'demo_app',identity:'user',verified:true,identities:{user}}:{identity:'user',code:0}});
  await client.connectUser(undefined,()=>{},true);
  assert.equal(client.capabilities().directory,true);
  const args=['api','POST','/open-apis/bitable/v1/apps/Demo/tables/tblX/records/search','--as','user','--format','json','--params','{"page_size":100}','--data'];
  const data={field_names:['款号'],automatic_fields:false};
  assert.equal((await client.read([...args,JSON.stringify(data)],undefined,true)).code,0);
  for(const add of [{filter:{}},{view_id:'vewA'},{field_names:[]}])
    await assert.rejects(client.read([...args,JSON.stringify({...data,...add})],undefined,true));
  user.scope='base:field:read base:record:retrieve';
  await assert.rejects(client.readAsset('directory',async()=>assert.fail()),/目录/);
});
