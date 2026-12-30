// 只有虚构款式。临时目录相互隔离，不需要真实平台、账号或应用密钥。
import test from 'node:test';
import assert from 'node:assert/strict';
import {join,dirname,basename} from 'node:path';
import {mkdtemp,realpath,rm,mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {XLSX,unzip,studio,workbook,fflate} from '../工作台/node.mjs';
import {createPreparation} from './prep-service.mjs';
import {createOffice} from './office-service.mjs';
import {choiceFixture} from './office-archive-fixture.mjs';
import {key,definition,recommend,checkReceipt} from './prep-model.mjs';
import {designerField,designerValues,designReport,designDepartment} from './design-fields.mjs';
import {designRows,makeDesignData,groupWork,manager,designCounts,parseLabels,confirmedLabels} from './design-model.mjs';
import {readTask,taskBook} from './design-workbooks.mjs';
import {holdPreview,spoolReport} from './erp-storage.mjs';
import {workbookBlob,workbookPictures,reportLimit,uploadLimit} from './local-workbook.mjs';

const csv=Buffer.from('款号,设计人,款名,款式标签,品类,颜色,款式角色\nJK001,小青,春外套,,外套,白,引流款\nJK001,小青,春外套,,外套,黑,引流款\nTS002,小青,图形短袖,,上衣,蓝,\nSK003,阿禾,半裙,,裙装,白,\nJK004,阿禾,斜纹外套,质感款、结构款,外套,白,\nTS005,,基础短袖,,上衣,蓝,\n');
const config={channels:['shop'],origins:['design']};
const designTask=b=>b.company.tasks.find(t=>t.team===designDepartment);
const getRows=(buffer,tab)=>XLSX.utils.sheet_to_json(XLSX.read(buffer,{type:'buffer'}).Sheets[tab],{header:1,defval:'',raw:true});
const changeSheet=(bytes,change)=>{
  const rows=getRows(bytes,'款式打标');change(rows);
  return Buffer.from(workbook({款式打标:rows}));
};
async function dir(t){
  const parent=await realpath(tmpdir()),root=await realpath(await mkdtemp(join(parent,'ofz-design14-')));
  t.after(async()=>{
    assert.equal(dirname(root),parent);assert.match(basename(root),/^ofz-design14-\w+$/);
    await rm(root,{recursive:true,force:true});
  });return root;
}
async function make(t,options={}){
  const root=options.root||await dir(t);
  let target,work;
  const api=await createPreparation({root,clock:Date.now,launch:async p=>{target=p},...options});
  t.after(()=>api.close());
  const call=async(type,opts={})=>{
    const r=await api.run({type,...opts},{root:join(root,'清洗结果')});
    if(r.work)work=r.work;return r;
  };
  const inJob=(type,opts={})=>call(type,{id:work.id,rev:work.rev,...opts});
  async function start(file=csv,{ext='csv',report=designReport,standalone=false,index=0}={}){
    if(standalone)await call('designStart');
    else{
      const profile={...config,name:'演练企业',id:'',assignments:[{team:designDepartment,owner:'',report}]};
      const {board}=await call('configure',{profile,rev:''});
      await call('start',{id:designTask(board).id,rev:board.rev});
    }
    const v=await api.file(ext,file);
    assert.equal(v.sheets.filter(s=>!s.why).length>0,true);
    const p=await call('submit',{id:v.id,index,confirm:true});
    assert.ok(p.delivery.designId,p.delivery.warning);
    await call('designOpen',{id:p.delivery.designId});
    return p;
  }
  const assign=(selected=work.people.map(p=>p.id),routes=[])=>inJob('designAssign',{selected,routes});
  const open=async(kind,task)=>{await inJob('designLaunch',{kind,task});return target};
  const table=async i=>readFile(await open('task',work.tasks[i].id));
  const accept=async(...bytes)=>{
    const selections=[];
    for(const buf of bytes)selections.push((await api.designFile('return',buf)).id);
    return inJob('designAccept',{selections});
  };
  return {api,root,call,inJob,start,assign,open,table,accept,get work(){return work}};
}
function rowsData(data){
  return makeDesignData([designRows({id:'F01S01',sheet:1,data:data.map((c,i)=>({n:i+1,c}))})]);
}
test('只认设计分工列和显示名，设计师、设计人、主设均可，不把评审、联系人或账号当设计人',()=>{
  for(const name of ['主设','设计负责人','设计师姓名','设计人','款式设计师','Designer','Designer Name'])assert.equal(designerField(name),true);
  for(const name of ['负责人','评审人','创建人','联系人','人员','设计师手机号','版权人'])assert.equal(designerField(name),false);
  const data=rowsData([['款号','设计师','评审人'],['A',' 小林 ','同事'],['B','小林','同事'],['C','小林、小雨'],['D','未分配'],
    ['E','13800001234'],['F','小林\n小雨'],['G','ou_example'],['H','=FORMULA()']]);
  assert.equal(data.people.length,1);assert.equal(data.people[0].count,2);
  const sent=groupWork(data,[data.people[0].id]);
  assert.equal(sent.get(manager).length,6);
  assert.deepEqual(designerValues([{display_name:'小青',email:'example@example.invalid',open_id:'id'}],{person:true}),['小青']);
  assert.deepEqual(designerValues(['unverified-id'],{person:true}),[null]);
  assert.doesNotMatch(JSON.stringify(data),/13800001234|FORMULA|ou_example|同事/);
  assert.throws(()=>groupWork(data,[key()]));
});
test('同款按编号归一，开发号不会冒充正式款号。已有标签保留，有冲突或未选的交经理，缺编号不猜',()=>{
  const data=rowsData([['款号','开发号','款名','设计人','款式标签'],['A','X','甲','一组',''],['A','Y','甲','一组',''],
    ['','A','开发','一组',''],['B','','乙','二组','结构款'],['B','','乙','二组','图案款'],['C','','丙','一组','质感款、图案款'],
    ['C','','丙','二组','图案款,质感款'],['D','','丁','未分配',''],['E','','同名','一组',''],['E','','同名','二组',''],
    ['F','','测试','一组','不认识的标签'],['','','无号','一组','']]);
  assert.deepEqual(designCounts(data),{total:7,done:1,existing:1,pending:6,noCode:1});
  assert.equal(data.styles[0].lines,2);assert.equal(data.styles[1].dev,'A');assert.equal(data.styles[1].style,'');
  assert.equal(data.styles.find(s=>s.style==='C').source,'原表');
  const map=groupWork(data,[data.people[0].id]);
  assert.equal(map.get(manager).length,4);assert.equal(map.get(data.people[0].id).length,2);
  assert.equal(groupWork(data,[]).get(manager).length,6);
  assert.equal(JSON.stringify(data).includes('不认识的标签'),false);
  assert.throws(()=>confirmedLabels(['动销款']));assert.throws(()=>confirmedLabels(['基础款','基础款']));
  assert.deepEqual(parseLabels('质感、图案，结构款').labels,['图案款','质感款','结构款']);
});
test('款式标签进入原有全工作台特征，并与款式角色分开',async()=>{
  const [part]=await studio.loadBatch([{name:'测试.csv',blob:new Blob(['款号,SKU编码,颜色,尺码,款式标签,款式角色\nA001,AA01,蓝,M,结构款、图案款,动销款'])}]);
  const plan=studio.auto(part,0,'B02');
  const r=studio.clean([part],{[part.id]:plan},{scope:'DEMO',day:'2026-12-24'});
  assert.deepEqual(r.cards[0].款式特征,['图案款','结构款']);assert.equal(r.cards[0].款式角色,'动销款');
  assert.equal(r.cards[0].特征来源,'原表');
  assert.equal(recommend(config.channels,config.origins).find(x=>x.team===designDepartment).report,designReport);
  assert.equal(definition('team8','D01').spec.id,'D01');
});
test('上传后先分工，每人仅一表。任务校验码隐藏、下拉枚举完整，无员工名单或其他款式',async t=>{
  const m=await make(t),p=await m.start();
  assert.equal(designTask(p.board).status,'review');
  assert.deepEqual(m.work.counts,{total:5,existing:1,done:1,pending:4,noCode:0});
  assert.equal(m.work.tasks.length,0);
  assert.doesNotMatch(JSON.stringify(m.api.brief()),/小青|阿禾|JK001/);
  const {id,rev}=m.work;
  await m.assign([m.work.people[0].id]);
  assert.deepEqual(m.work.tasks.map(v=>[v.name,v.total]),[['小青',2],['设计经理',2]]);
  await assert.rejects(m.call('designAssign',{id,rev,selected:[],routes:[]}));
  const own=await m.table(0),managerBook=await m.table(1);
  const xml=Buffer.from(unzip(own)['xl/worksheets/sheet1.xml']).toString();
  assert.match(xml,/sqref="E2:E3"/);assert.match(xml,/基础款,图案款,质感款,结构款/);assert.match(xml,/hidden="1"/);
  assert.doesNotMatch(xml,/小青|阿禾|JK004|TS005|SK003|引流款|<f>/);
  assert.deepEqual((await readTask(own)).styles.map(v=>v.style),['JK001','TS002']);
  assert.deepEqual((await readTask(managerBook)).styles.map(v=>v.style),['SK003','TS005']);
  assert.deepEqual((await readdir(await m.open('dispatch'))).sort(),['设计人01_待打标.xlsx','设计经理_待打标.xlsx'].sort());
  assert.doesNotMatch(await readFile(join(m.root,'AI准备.local.json'),'utf8'),/阿禾|小青|JK001/);
  await assert.rejects(m.inJob('designLaunch',{kind:'task',task:key()}));
  await assert.rejects(m.inJob('designLaunch',{kind:'book',path:'fake'}));
});
test('同表重排、跨电脑交回和经理补标后，将多选标签按编号合并到每一行。旧文件、来源和商品角色不变',async t=>{
  const m=await make(t),user=await make(t),p=await m.start();
  const original=await readFile(join(p.delivery.folder,'业务资料.xlsx'));
  await m.assign([m.work.people[0].id]);
  const first=await m.table(0),other=await m.table(1);
  const f=await user.api.designFile('inbox',first);
  const result=await user.call('designReturn',{id:f.id,updates:f.rows.map((s,i)=>({id:s.id,labels:i?['图案款']:['结构款','质感款']}))});
  const back=Buffer.from(result.bytes,'base64');
  assert.equal(result.done,2);assert.deepEqual(await readdir(user.root),[]);
  const reordered=changeSheet(back,rows=>rows.splice(1,2,rows[2],rows[1]));
  const mgr=changeSheet(other,rows=>{rows[1][4]='基础款';rows[2][4]='结构款、图案款'});
  const done=await m.accept(reordered,mgr);
  assert.equal(done.merged,4);assert.equal(m.work.counts.pending,0);
  assert.equal(designTask(done.board).status,'confirm');assert.equal(done.board.company.totals.passed,0);
  await assert.rejects(m.accept(back),/已经合并/);
  const path=await m.open('result');
  const excel=getRows(await readFile(join(path,'款式清洗.xlsx')),'款式清单');
  assert.deepEqual(excel.slice(1).map(row=>row[4]),['质感款、结构款','图案款','基础款','质感款、结构款','图案款、结构款']);
  const text=await readFile(join(path,'款式清洗.json'),'utf8');
  const json=JSON.parse(text);
  assert.equal(json.rows.length,6);assert.equal(json.styles.length,5);
  assert.deepEqual(json.rows[0].款式标签,json.rows[1].款式标签);
  assert.equal(json.rows[0].款式角色,'引流款');assert.equal(json.rows[4].标签来源,'原表');
  assert.doesNotMatch(text,/小青|阿禾|OFZ14/);
  assert.deepEqual(await readFile(join(p.delivery.folder,'业务资料.xlsx')),original);
  const fresh=await make(t,{root:m.root});
  await fresh.call('designOpen',{id:m.work.id});assert.equal(fresh.work.counts.pending,0);
  assert.equal((await fresh.call('designList')).jobs.length,1);
});


test('设计初稿模板空白可直接填，编号列为文本，标签列有四个选项。已填的款式无需再次派单',async t=>{
  const a=await make(t),r=await a.call('designTemplate');
  assert.equal(r.name,'设计初稿_款式标签模板.xlsx');
  const b=Buffer.from(r.bytes,'base64'),data=getRows(b,'设计初稿');
  assert.deepEqual(data,[['款号','开发号','款名','设计人','款式标签','品类','季节','系列']]);
  const xml=Buffer.from(unzip(b)['xl/worksheets/sheet1.xml']).toString();
  assert.equal((xml.match(/style="4"/g)||[]).length,2);
  assert.match(xml,/sqref="E2:E180001"/);assert.match(xml,/基础款,图案款,质感款,结构款/);
  assert.doesNotMatch(xml,/hidden="1"|任务校验|<f>|OFZ14/);
  data.push(['0008','','秋装','小青','结构款、图案款','外套','秋','A']);
  const f=await a.start(Buffer.from(workbook({设计初稿:data})),{standalone:true,ext:'xlsx'});
  assert.equal(f.delivery.standalone,true);
  assert.equal(a.work.people.length,0);assert.equal(a.work.counts.pending,0);
  await assert.rejects(a.assign(),/全部打标/);
  const ready=await a.open('result');
  assert.deepEqual((await readdir(ready)).sort(),['款式清洗.json','款式清洗.xlsx']);
  const {styles}=JSON.parse(await readFile(join(ready,'款式清洗.json'),'utf8'));
  assert.equal(styles[0].款号,'0008');assert.deepEqual(styles[0].款式标签,['图案款','结构款']);
});
test('只有开发号也可分工，缺设计人整批交经理，缺编号有明细且仍不可验收',async t=>{
  const a=await make(t);
  const p=await a.start(Buffer.from('开发号,款名,款式标签\nDEV1,短袖,\nDEV1,短袖,\n,未编号,\nDEV2,裙装,原标签有误\n'));
  assert.equal(a.work.hasOwner,false);assert.equal(a.work.people.length,0);
  assert.deepEqual(a.work.counts,{total:2,existing:0,done:0,pending:2,noCode:1});
  const {design,...less}=p.delivery.receipt;
  assert.throws(()=>checkReceipt(less,less));assert.throws(()=>checkReceipt({...less,design:{...design,total:1,pending:1}},less));
  await a.assign();
  const [task]=a.work.tasks;
  assert.equal(task.owner,manager);assert.equal(a.work.tasks.length,1);
  const {rows}=await a.inJob('designRows',{task:task.id});
  assert.deepEqual(rows.map(s=>[s.style,s.dev]),[['','DEV1'],['','DEV2']]);
  const {board}=await a.inJob('designSave',{task:task.id,updates:rows.map(row=>({id:row.id,labels:['基础款']}))});
  const taskView=designTask(board);assert.equal(taskView.status,'review');
  await assert.rejects(a.call('review',{id:taskView.id,rev:board.rev,batch:a.work.id,trace:true,answer:true}));
  const excel=await readFile(await a.open('book'));
  assert.equal(getRows(excel,'待补编号').length,2);
  const lines=getRows(excel,'逐行标签');
  assert.equal(lines[3][lines[0].indexOf('款式标签')],'');
  assert.equal(lines[3][lines[0].indexOf('标签来源')],'待补编号');
});
test('同时整理有编号的多张工作表，同一款只发一次。无编号表不当成款式，不跨品牌合并',async t=>{
  const a=await make(t);
  const multi=brand=>Buffer.from(workbook({
    甲:[['款号','主设','品牌'],['001','小青','甲牌'],['002','阿禾','甲牌']],
    乙:[['说明'],['款号','设计师','品牌','款式标签'],['001','小青',brand,''],['003','小青',brand,'质感款']],
    丙:[['SKU','商品名'],['111','无款号']]
  }));
  const {delivery}=await a.start(multi('甲牌'),{index:-1,ext:'xlsx',standalone:true});
  assert.equal(delivery.receipt.read,4);assert.equal(delivery.receipt.dupe,1);
  assert.deepEqual(a.work.counts,{total:3,done:1,pending:2,noCode:0,existing:1});
  await a.assign();assert.deepEqual(a.work.tasks.map(t=>t.total),[1,1]);
  const b=await make(t);
  await assert.rejects(b.start(multi('乙牌'),{index:-1,ext:'xlsx',standalone:true}),/多个品牌/);
  const v=await b.api.file('csv',Buffer.from('SKU,设计师\n012,阿青'));
  assert.match(v.sheets[0].why,/款号/);
  const x=await b.api.file('csv',Buffer.from('款号,设计人,手机号\nT001,小青,00000000000'));
  assert.match(x.sheets[0].why,/移除/);
  assert.equal((await b.call('designList')).jobs.length,0);
});
test('评审记录保留多个稿版，按证据接回每行款式标签，审核意见和原工作簿不变',async t=>{
  const a=await make(t);
  const file=Buffer.from('款号,稿版,过稿时间,评审结果,评审理由,设计师姓名,款式标签\nA0002,V1,2026-11-10 11:00,通过,领口合适,小甲,基础款\nA0003,V1,2026-11-10 11:00,改后再看,领口过宽,小乙,\nA0003,V2,2026-11-10 11:01,通过,领口合适,小乙,\n');
  const r=await a.start(file,{report:'D01'});
  const book=join(r.delivery.folder,'业务资料.xlsx'),prior=await readFile(book);
  assert.equal(a.work.counts.total,2);await a.assign();
  assert.equal(a.work.tasks.length,1);
  const task=a.work.tasks[0];assert.equal(task.name,'小乙');assert.equal(task.total,1);
  const b=await a.table(0);
  await a.accept(changeSheet(b,rows=>{rows[1][4]='质感款'}));
  const path=await a.open('book'),out=await readFile(path);
  const rows=getRows(out,'D01'),keys=rows[0];
  assert.deepEqual(rows.slice(1).map(r=>r[keys.indexOf('款式标签')]),['基础款','质感款','质感款']);
  assert.deepEqual(rows.slice(1).map(r=>r[keys.indexOf('原因')]),['领口合适','领口过宽','领口合适']);
  assert.equal(getRows(out,'款式清单').length,3);
  assert.deepEqual(await readFile(book),prior);
});

test('未选、离职和设计人留空的款式都归经理，重新分发只派未完成的款，旧表不能交回',async t=>{
  const a=await make(t);
  await a.start();await a.assign();
  assert.equal(a.work.tasks.length,3);
  const s1=await a.table(0),s2=await a.table(1);
  const values=changeSheet(s1,rows=>{rows[1][4]='基础款'});
  await a.accept(values);
  assert.equal(a.work.counts.pending,3);
  const other=changeSheet(s2,rows=>{rows[1][4]='结构款'});
  const staged=await a.api.designFile('return',other);
  await a.assign([]);
  assert.deepEqual(a.work.tasks.map(t=>[t.owner,t.total]),[[manager,3]]);
  const now=await readTask(await a.table(0));
  assert.deepEqual(now.styles.map(s=>s.style),['TS002','SK003','TS005']);
  await assert.rejects(a.inJob('designAccept',{selections:[staged.id]}));
  await assert.rejects(a.accept(other),/重新分发/);
  const current=await a.inJob('designSave',{task:now.task,updates:now.styles.map(s=>({id:s.id,labels:['质感款']}))});
  assert.equal(current.work.counts.done,5);
  const info=JSON.parse(await readFile(join(await a.open('result'),'款式清洗.json'),'utf8'));
  assert.deepEqual(info.styles.map(x=>x.标签来源),['设计人','设计经理','设计经理','原表','设计经理']);
  const assigned=rowsData([['款号','设计人'],['A','小青（离职）'],['B','离职'],['C','小何']]);
  assert.deepEqual(assigned.people.map(p=>p.name),['小何']);
  assert.equal(groupWork(assigned,[assigned.people[0].id]).get(manager).length,2);
});
function illustrated(padding=0){
  const zip=unzip(workbook({款式:[['款号','款图','备注','SKU','品牌'],['A1','','','S1','演练'],['A1','','','S2','演练'],['B2','','','S3','演练']]}));
  const part='xl/worksheets/sheet1.xml',draw='xl/drawings/drawing1.xml';
  const rel=(id,target)=>'<Relationship Id="'+id+'" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="'+target+'"/>';
  zip[part]=Buffer.from(Buffer.from(zip[part]).toString().replace('</worksheet>','<drawing r:id="rId9"/></worksheet>'));
  zip['xl/worksheets/_rels/sheet1.xml.rels']=Buffer.from('<Relationships>'+rel('rId9','../drawings/drawing1.xml')+'</Relationships>');
  zip['xl/drawings/_rels/drawing1.xml.rels']=Buffer.from('<Relationships>'+rel('rId1','../media/one.png')+rel('rId2','../media/two.jpg')+'</Relationships>');
  const pic=(row,col,id)=>'<oneCellAnchor><from><col>'+col+'</col><row>'+row+'</row></from><ext cx="9525" cy="9525"/><pic><blip r:embed="'+id+'"/></pic></oneCellAnchor>';
  zip[draw]=Buffer.from('<wsDr>'+pic(1,1,'rId1')+pic(2,1,'rId1')+pic(3,2,'rId1')+pic(3,1,'rId2')+'</wsDr>');
  zip['xl/media/one.png']=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
  zip['xl/media/two.jpg']=Buffer.from('not a photo');
  if(padding)zip['xl/media/unused.dat']=Buffer.alloc(padding);
  return Buffer.from(fflate.zipSync(zip,{level:0}));
}
test('2 GiB 仅对带图设计原表与台账的 XLSX 生效，超过一个字节即拒绝',()=>{
  class Boundary extends Blob{
    constructor(length){super();this.length=length}
    get size(){return this.length}
  }
  const max=new Boundary(2**31);
  assert.equal(reportLimit,2**31);
  assert.equal(workbookBlob('xlsx',max,true),max);
  for(const length of [0,2**31+1])assert.equal(workbookBlob('xlsx',new Boundary(length),true),null);
  assert.equal(workbookBlob('xlsx',max,false),null);
  assert.equal(uploadLimit('xlsx'),128*1024**2);
  for(const ext of ['xls','tsv','csv']){
    assert.equal(workbookBlob(ext,max,true),null);
    for(const prefix of ['','match-'])assert.equal(uploadLimit(prefix+ext,true),24*1024**2);
  }
  for(const kind of ['return','inbox'])assert.equal(uploadLimit(kind,true),24*1024**2);
  assert.equal(uploadLimit('erp-xlsx',true),128*1024**2);
});
test('设计原表暂存跨核对请求可用，未确认可重试，取消、重选、保存和关闭均释放',async t=>{
  const a=await make(t),source=illustrated();
  assert.equal(a.api.designSource,false);
  await a.call('designStart');
  assert.equal(a.api.designSource,true);
  async function pick(){
    const tmp=await spoolReport([source],reportLimit);
    const read=()=>tmp.bytes.slice(0,4).arrayBuffer();
    try{return {v:await a.api.file('xlsx',tmp.bytes),read}}finally{tmp.close()}
  }
  const first=await pick(),second=await pick();
  await assert.rejects(first.read(),/预览已结束/);
  await a.call('discard');await assert.rejects(second.read(),/预览已结束/);
  const {v,read}=await pick();
  await assert.rejects(a.call('submit',{id:v.id,index:0,confirm:false,pictures:true}));
  assert.equal((await read()).byteLength,4);
  const output=await a.call('submit',{id:v.id,index:0,confirm:true,pictures:true});
  await assert.rejects(read(),/预览已结束/);
  assert.equal(a.api.designSource,false);
  await a.call('designOpen',{id:output.delivery.designId});
  assert.equal(a.work.pictureRows,2);
  await a.call('designStart');
  const book=await a.api.file('xlsx',source);
  const again=await a.call('submit',{id:book.id,index:0,confirm:true,pictures:true});
  assert.ok(again.delivery.reused);
  assert.equal(again.delivery.designId,output.delivery.designId);
  await a.call('designStart');
  const next=await pick();
  await a.call('leave');await assert.rejects(next.read(),/预览已结束/);
  await a.call('designStart');
  const last=await pick();
  a.api.close();await assert.rejects(last.read(),/预览已结束/);
});
test('设计台账在预览期间能延长核对，取消、更换、结束和确认时释放，已采纳的图仍可回查',async t=>{
  const a=await make(t);
  await a.start(Buffer.from('品牌,款号,款名,品类,SKU\n演练,,衣,上衣,S2'),{standalone:true});
  async function pick(){
    const tmp=await spoolReport([illustrated()],reportLimit);
    const read=()=>tmp.bytes.slice(0,4).arrayBuffer();
    try{return {plan:await a.api.designFile('match-xlsx',tmp.bytes),read}}finally{tmp.close()}
  }
  const first=await pick(),second=await pick();
  await assert.rejects(first.read(),/预览已结束/);
  await a.inJob('designCancelLedger');await assert.rejects(second.read(),/预览已结束/);
  const exit=await pick(),id=a.work.id;
  await a.call('designClose');await assert.rejects(exit.read(),/预览已结束/);
  await a.call('designOpen',{id});
  const {plan,read}=await pick();
  assert.ok((await a.call('designActivity',{id:plan.id})).active);
  assert.equal((await read()).byteLength,4);
  const image=plan.rows[0].compare[0].id;
  assert.ok((await a.inJob('designPicture',{image})).url);
  await a.inJob('designLink',{preview:plan.id,choices:[],sameBrand:true,confirm:true});
  await assert.rejects(read(),/预览已结束/);
  await assert.rejects(a.inJob('designPicture',{image}));
  const trace=await a.inJob('designTrace');
  assert.equal(trace.rows[0].images[0].kind,'ledger');
  assert.ok((await a.inJob('designPicture',{image:trace.rows[0].images[0].id})).url);
});
test('过期释放大表，延长核对和保存过程不提前释放，重复关闭安全',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  let now=0,expired=0;
  const tmp=await spoolReport([Buffer.from('TEST')],4),preview={until:10};
  const file=holdPreview(tmp.bytes,preview,()=>now,()=>expired++);
  tmp.close();tmp.close();
  const step=delta=>{now+=delta;t.mock.timers.tick(delta)};
  const read=()=>tmp.bytes.slice(0,4).arrayBuffer();
  preview.until=20;step(10);
  file.pause();step(50);
  assert.equal((await read()).byteLength,4);assert.equal(expired,0);
  file.resume();step(1);assert.equal(expired,1);
  await assert.rejects(read(),/预览已结束/);
  file.close();file.resume();step(20);assert.equal(expired,1);
});
test('设计图超过旧的两千个资源和一万处引用仍按行保留，跨行图、坏图和超限图不混入',async()=>{
  const raw=unzip(illustrated())['xl/media/one.png'];
  let reads=0;
  const item=()=>({size:raw.length,read:async()=>{reads++;return raw}});
  const assets=Array.from({length:2001},item);
  const pics=Array.from({length:10001},(_,i)=>({n:i+2,col:0,asset:assets[i%assets.length]}));
  pics.push({n:10003,col:0,asset:item(),bindingIssue:'浮动图跨行或边界不明'},
    {n:10004,col:0,asset:item(),issue:'图片损坏'},
    {n:10005,col:0,asset:{size:32*1024**2+1,read:async()=>{reads++}}});
  const part={pics,data:[{n:1,c:['款图']},...pics.map(p=>({n:p.n,c:['']}))]};
  const result=await workbookPictures([{part,plan:{header:0}}],(_,n)=>n);
  assert.equal(reads,2001);assert.equal(result.byRow.size,10001);
  assert.equal(result.photos.size,1);assert.equal(result.missing,3);
  assert.ok(result.byRow.has(10002)&&!result.byRow.has(10003));
});
test('大于 24 MiB 的原表按列和原行显示图片，损坏及备注图片不配款，重复导入只补图',async t=>{
  const a=await make(t),book=illustrated(24*1024*1024);
  const first=await a.start(book,{ext:'xlsx',standalone:true});
  assert.equal(a.work.pictureRows,0);
  await a.call('designStart');
  const v=await a.api.file('xlsx',book);assert.equal(v.sheets[0].pictures,3);
  const output=await a.call('submit',{id:v.id,confirm:true,index:0,pictures:true});
  assert.ok(output.delivery.reused);assert.equal(output.delivery.designId,first.delivery.designId);
  await a.call('designOpen',{id:output.delivery.designId});
  assert.equal(a.work.pictureRows,2);assert.deepEqual(a.work.localPhotos,{pictures:1,missing:1});
  assert.equal(a.work.photoSample[0].images[0].id,a.work.photoSample[1].images[0].id);
  const image=a.work.photoSample[0].images[0].id;
  assert.match((await a.inJob('designPicture',{image})).url,/^data:image\/png/);
  const dir=join(first.delivery.folder,'附件'),names=await readdir(dir);
  assert.equal(names.length,1);await writeFile(join(dir,names[0]),'changed');
  await assert.rejects(a.inJob('designPicture',{image}));
});
test('本机台账只给能按编号匹配的行带图，取消匹配不保留文件',async t=>{
  const a=await make(t);
  await a.start(Buffer.from('品牌,款号,款名,品类,SKU\n演练,,衣,上衣,S2\n演练,,衣,上衣,S9'),{standalone:true});
  const plan=await a.api.designFile('match-xlsx',illustrated());
  assert.equal(plan.ready,1);assert.equal(plan.localPhotos.pictures,1);
  const image=plan.rows[0].compare[0].id;
  assert.ok((await a.inJob('designPicture',{image})).url);await a.inJob('designCancelLedger');
  await assert.rejects(a.inJob('designPicture',{image}));
  assert.ok(!(await readdir(join(a.root,'设计分工'))).some(n=>n.startsWith('配图_')));
  const next=await a.api.designFile('match-xlsx',illustrated());
  await a.inJob('designLink',{preview:next.id,choices:[],sameBrand:true,confirm:true});
  assert.equal(a.work.pictureRows,1);assert.equal(a.work.counts.noCode,1);
});
test('已保存标签可更正，同款多色整款更新，旧回传、旧版本及错款均不能覆盖',async t=>{
  const a=await make(t);await a.start();await a.assign();
  const task=a.work.tasks[0].id,book=await a.table(0),{rows}=await a.inJob('designRows',{task});
  const one=rows[0].id,prior=['基础款'],newLabels=['图案款','结构款'];
  await a.inJob('designSave',{task,updates:[{id:one,labels:prior}]});
  const old=await a.open('result'),rev=a.work.rev;
  const fix={id:one,before:prior,labels:newLabels};
  const change=(extra={})=>a.inJob('designRevise',{task,updates:[fix],confirm:true,...extra});
  for(const props of [{confirm:false},{task:a.work.tasks[1].id},{updates:[fix,fix]},{updates:[{...fix,before:[]}]},
    {updates:[{...fix,labels:[]}]},{updates:[{...fix,labels:['其他']}]},{updates:[{...fix,labels:prior}]}])await assert.rejects(change(props));
  const result=await change({updates:[fix,{id:rows[1].id,before:[],labels:['质感款']}]});
  assert.equal(result.corrected,1);assert.equal(result.merged,2);assert.equal(result.work.counts.pending,2);
  assert.equal(designTask(result.board).result.design.done,3);
  await assert.rejects(change({rev}));await assert.rejects(change());
  await assert.rejects(a.accept(changeSheet(book,r=>{r[1][4]='基础款'})),/不同标签/);
  const previous=JSON.parse(await readFile(join(old,'款式清洗.json')));
  assert.deepEqual(previous.styles[0].款式标签,prior);
  const id=a.work.id;await a.call('designOpen',{id});
  const saved=(await a.inJob('designRows',{task:'saved'})).rows;
  assert.equal(saved.length,3);assert.deepEqual(saved.find(x=>x.id===one).labels,newLabels);
  const imported=saved.find(x=>x.style==='JK004');
  await change({task:'saved',updates:[{id:imported.id,before:imported.labels,labels:['基础款']}]});
  assert.equal(a.work.counts.existing,1);assert.equal(a.work.corrections,2);
  const now=JSON.parse(await readFile(join(await a.open('result'),'款式清洗.json')));
  assert.deepEqual(now.rows.slice(0,2).map(r=>r.款式标签),[newLabels,newLabels]);
  assert.equal(now.rows[4].原款式标签,'质感款、结构款');assert.equal(now.rows[4].款式标签[0],'基础款');
  assert.deepEqual(now.corrections[0].before,prior);assert.equal(now.corrections[0].task,task);
  assert.equal(now.corrections[1].source,'原表');assert.equal(now.corrections[0].priorChannel,'本机点选');
  assert.equal(getRows(await readFile(await a.open('book')),'标签更正记录').length,3);
});
test('只允许当前任务内的款式提交。跨人、错编号、混列、重复行、无标签、回传不同标签均拒绝',async t=>{
  const a=await make(t);
  await a.start();await a.assign();
  const first=await a.table(0),second=await a.table(1),mine=await readTask(first),others=await readTask(second);
  const item=mine.styles[0].id,rev=a.work.rev;
  const save=(id,labels)=>a.inJob('designSave',{task:mine.task,updates:[{id,labels}]});
  await assert.rejects(save(others.styles[0].id,['基础款']));
  await assert.rejects(save(item,['动销款']));
  await assert.rejects(save(item,[]));
  await assert.rejects(a.accept(first),/还没有/);
  for(const fn of [r=>{r[1][0]='错款'},r=>{r[1][2]='改名'},r=>{r[1][4]='动销款'},r=>r.pop(),
    r=>{r[2]=r[1]},r=>{r[1][6]=''},r=>{r[0][4]='款式角色'},r=>r[1].push('额外列'),r=>{r[2]=getRows(second,'款式打标')[1]}]){
    await assert.rejects(a.accept(changeSheet(first,r=>{r[1][4]='图案款';fn(r)})));
  }
  assert.equal(a.work.rev,rev);
  await save(item,['结构款']);
  await assert.rejects(save(item,['质感款']),/已经打标/);
  await assert.rejects(a.accept(changeSheet(first,r=>{r[1][4]='质感款';r[2][4]='图案款'})),/不同标签/);
  const latest=await a.accept(changeSheet(first,r=>{r[1][4]='结构款';r[2][4]='图案款'}));
  assert.equal(latest.merged,1);assert.equal(a.work.counts.pending,2);
});
test('保存到指定工作目录时只投递对应人员一份，取消、跨人替换和路径篡改都不放行',async t=>{
  const dest=await dir(t);
  const a=await make(t,{selectFolder:async()=>dest});
  const p=await a.start();
  const [p0,p1]=a.work.people;
  const picked=await a.inJob('designRoute',{owner:p0.id});
  await assert.rejects(a.assign([p1.id],[{owner:p1.id,id:picked.id}]));
  await assert.rejects(a.assign([p0.id],[{owner:p0.id,id:picked.id,path:dest}]));
  assert.deepEqual(await readdir(dest),[]);
  const result=await a.assign([p0.id],[{owner:p0.id,id:picked.id}]);
  assert.deepEqual(result.routing,{placed:[p0.id],failed:[]});
  const files=await readdir(dest);assert.equal(files.length,1);
  const sent=await readFile(join(dest,files[0]));
  assert.deepEqual(sent,await a.table(0));
  assert.deepEqual((await readTask(sent)).styles.map(s=>s.style),['JK001','TS002']);
  assert.doesNotMatch(await readFile(join(a.root,'设计分工',a.work.id+'.local.json'),'utf8'),new RegExp(basename(dest)));
  await writeFile(join(p.delivery.folder,'本批完成.json'),'{}');
  await assert.rejects(a.open('book'));
  await assert.rejects(a.assign([]));
  assert.deepEqual(await readdir(dest),files);
});
test('交回预览超时、同一任务再次预览、其他批次和旧窗口均不能覆盖进度',async t=>{
  let now=Date.now();
  const a=await make(t,{clock:()=>now}),b=await make(t);
  for(const m of [a,b]){await m.start();await m.assign()}
  const original=await a.table(0),filled=changeSheet(original,r=>{r[1][4]='结构款'});
  await assert.rejects(b.accept(filled),/这批/);
  const stale=await make(t,{root:a.root});
  await stale.call('designOpen',{id:a.work.id});
  const x=await a.api.designFile('return',filled),y=await a.api.designFile('return',filled);
  await assert.rejects(a.inJob('designAccept',{selections:[x.id]}));
  now+=10*60*1000;
  await assert.rejects(a.inJob('designAccept',{selections:[y.id]}),/失效/);
  await a.accept(filled);
  await assert.rejects(stale.accept(filled),/重新打开/);
  await assert.rejects(stale.assign([]),/变化/);
  const v=await a.api.designFile('inbox',original);
  now+=15*60*1000;
  await assert.rejects(a.call('designReturn',{id:v.id,updates:[{id:v.rows[0].id,labels:['结构款']}]}),/过期/);
});

for(const source of ['feishu','dingtalk','wecom'])test(source+' 模拟同名不同账号，跨子表汇总仍由经理核对。已标款跳过，授权、姓名和账号不进入状态和成果',async t=>{
  const root=await dir(t),{driver,fields,rows}=choiceFixture();
  fields.push(['设计人',11,'user','FIELD_TYPE_USER'],['款式标签',4,'multiSelect','select']);
  for(const group of rows){
    group.push(structuredClone(group[0]));
    for(const [i,row] of group.entries()){
      row[0]='D14T00'+i;
      row.push([{name:'同名样例',open_id:'synthetic-id-'+i,email:'discard@example.invalid'}],i===2?['结构款']:[]);
    }
  }
  const svc=await createOffice({driver,desktop:true,full:true,autoLaunch:false,root,launch:async()=>{},sendConsent:async()=>true,openWecom:async()=>true});
  t.after(()=>svc.close());
  const u=new URL(svc.address);
  const act=async(action,data={})=>(await fetch(u.origin+'/local',{method:'POST',body:JSON.stringify({action,...data}),
    headers:{origin:u.origin,'x-office-session':u.hash.slice(1),'content-type':'application/json'}})).json();
  const wait=async state=>{
    for(let i=0;i<200;i++){
      const r=await act('state');if(r.state===state)return r;
      await new Promise(r=>setTimeout(r,25));
    }
    assert.fail('未进入预期状态 '+state);
  };
  await act(source==='feishu'?'connectFeishuUser':'connect',{source});await wait('idle');
  const {picker}=await act('pickDepartment',{department:designDepartment});
  const pane=(action,data={})=>act('picker',{id:picker.id,command:{action,...data}});
  const list=await pane('list',{mode:source==='dingtalk'?'documents':'recent'}),found=await pane('choose',{id:list.files[0].id});
  assert.equal(found.tables.length,3);
  await pane('confirm',{id:found.id,download:false});
  const {preparation}=await wait('done');
  const d=preparation.delivery;
  assert.ok(d.designId,d.warning);
  const {work}=await act('prep',{command:{type:'designOpen',id:d.designId}});
  assert.equal(work.standalone,true);assert.equal(work.rows,9);
  // 同一套模拟 SKU 被三款复用，跨子表的九行均须交经理复核。
  assert.deepEqual(work.counts,{total:3,done:1,pending:2,noCode:0,existing:1,conflicts:9});
  assert.deepEqual(work.people,[]);
  const result=await act('prep',{command:{type:'designAssign',id:work.id,rev:work.rev,selected:[],routes:[]}});
  assert.deepEqual(result.work.tasks.map(t=>[t.owner,t.total]),[[manager,2]]);
  assert.doesNotMatch(JSON.stringify([preparation,svc.status()]),/同名样例|synthetic-id-|discard@example|D14T00/);
  for(const path of [join(d.folder,'资料库.json'),join(root,'设计分工',d.designId+'.local.json')]){
    assert.doesNotMatch(await readFile(path,'utf8'),/同名样例|synthetic-id-|discard@example/);
  }
});

test('跨电脑用部门任务单交给设计经理，分工与明细留在经理电脑，企业只收齐标后的计数回执',async t=>{
  const boss=await make(t),a=await make(t);
  const profile={...config,name:'演练甲',id:'',assignments:[{team:designDepartment,owner:'',report:designReport}]};
  const {board}=await boss.call('configure',{profile,rev:''});
  const {html}=await boss.call('card',{id:designTask(board).id});
  const file=JSON.parse(Buffer.from(html.match(/name="ofz-task" content="([^"]+)"/)[1],'base64url').toString());
  const received=await a.call('start',{file});assert.equal(received.active.guest,true);
  const f=await a.api.file('csv',csv),{delivery}=await a.call('submit',{id:f.id,index:0,confirm:true});
  await a.call('designOpen',{id:delivery.designId});assert.equal(a.work.standalone,false);
  const collect=r=>boss.call('collect',{rev:board.rev,receipts:[r]});
  await assert.rejects(collect(a.work.receipt),/尚未完成/);
  const {design,...incomplete}=a.work.receipt;
  await assert.rejects(collect(incomplete),/回执与任务/);
  await a.assign([]);
  const completed=await a.accept(changeSheet(await a.table(0),r=>r.slice(1).forEach(row=>{row[4]='图案款'})));
  const receipt=completed.work.receipt,folder=await a.open('result');
  const [name]=(await readdir(folder)).filter(f=>f.includes('_回执_'));
  assert.deepEqual(JSON.parse(await readFile(join(folder,name),'utf8')),receipt);
  assert.doesNotMatch(JSON.stringify(receipt),/阿禾|小青|JK001|图案款|人员|目录|\.xlsx/);
  const result=await collect(receipt);
  const view=designTask(result.board);
  assert.equal(view.external,true);assert.equal(view.hasFolder,false);assert.equal(view.status,'confirm');
  assert.deepEqual(view.result.design,{total:5,done:5,existing:1,pending:0,noCode:0});
  assert.equal((await boss.call('designList')).jobs.length,0);
});
test('设计人持续点选时延长当前表的会话，离开 15 分钟或换表后不再接受旧请求',async t=>{
  let now=Date.now();
  const a=await make(t),user=await make(t,{clock:()=>now});
  await a.start();await a.assign();
  const table=await a.table(0);
  const f=await user.api.designFile('inbox',table);
  now+=14*60*1000;
  await user.call('designActivity',{id:f.id});
  now+=5*60*1000;
  const r=await user.call('designReturn',{id:f.id,updates:[{id:f.rows[0].id,labels:['结构款']}]});
  assert.equal(r.done,1);
  const other=await user.api.designFile('inbox',table);
  await assert.rejects(user.call('designActivity',{id:f.id}));
  now+=15*60*1000;
  await assert.rejects(user.call('designActivity',{id:other.id}),/过期/);
});
test('分工目录不可用时保留原始清洗结果，无法交回的一批不覆盖看板任务',async t=>{
  const a=await make(t);
  const profile={...config,name:'演练甲',id:'',assignments:[{team:designDepartment,owner:'',report:designReport}]};
  const {board}=await a.call('configure',{profile,rev:''});
  await a.call('start',{id:designTask(board).id,rev:board.rev});
  await writeFile(join(a.root,'设计分工'),'保留已有文件');
  const f=await a.api.file('csv',csv),result=await a.call('submit',{id:f.id,index:0,confirm:true});
  assert.match(result.delivery.warning,/分工文件未能写入/);
  assert.equal(result.delivery.recorded,false);assert.equal(result.delivery.designId,undefined);
  assert.equal(designTask(result.board).result,null);
  assert.equal(await readFile(join(a.root,'设计分工'),'utf8'),'保留已有文件');
  assert.ok((await readFile(join(result.delivery.folder,'业务资料.xlsx'))).length>100);
});
test('B2: 桌面设计分工区分未映射工艺词、同款异色差异、同行多选和改稿前后差异，且不回显未知原文',async t=>{
  const data=rowsData([
    ['款号','款名','设计人','款式标签','颜色','稿版','款式角色'],
    ['S1','混填','小青','图案款、绗缝','黑','V1','动销款'],
    ['S2','仅未知','小青','绗缝','黑','V1','利润款'],
    ['S3','黑标白空','小青','基础款','黑','V1','引流款'],
    ['S3','黑标白空','小青','','白','V1','引流款'],
    ['S4','异色冲突','小青','基础款','黑','V1','动销款'],
    ['S4','异色冲突','小青','图案款','白','V1','动销款'],
    ['S5','同行多选','小青','图案款、质感款','黑','V1','利润款'],
    ['S6','改稿变化','小青','基础款','黑','V1','动销款'],
    ['S6','改稿变化','小青','结构款','黑','V2','动销款'],
    ['S7','普通待标','小青','','黑','V1','引流款']
  ]);
  assert.ok(!JSON.stringify(data).includes('绗缝'));
  const by=code=>data.styles.find(s=>s.style===code);
  assert.equal(by('S1').reason,'原表含未映射特征词，需核对');
  assert.equal(by('S1').source,'');
  assert.equal(by('S2').reason,'原表含未映射特征词，需核对');
  assert.equal(by('S3').source,'原表');
  assert.deepEqual(by('S3').labels,['基础款']);
  assert.deepEqual(by('S3').untaggedColors,['白']);
  assert.equal(by('S4').source,'');
  assert.equal(by('S4').reason,'同款异色标签不一致，请经理确认整款标签');
  assert.deepEqual(by('S4').colorDiffs,[{color:'黑',tags:['基础款'],refs:['F01S01-6']},{color:'白',tags:['图案款'],refs:['F01S01-7']}]);
  assert.equal(by('S5').source,'原表');
  assert.deepEqual(by('S5').labels,['图案款','质感款']);
  assert.equal(by('S6').source,'');
  assert.equal(by('S6').reason,'同款改稿前后标签不一致，请核对最新版本');
  const sent=groupWork(data,[data.people[0].id]);
  assert.deepEqual(sent.get(data.people[0].id).map(s=>s.style),['S7']);
  assert.deepEqual(sent.get(manager).map(s=>s.style).sort(),['S1','S2','S4','S6']);
  // 端到端通过设计分工输出验证：逐行标签保留合法词与待核提示，绝不回显未知原词
  const m=await make(t);
  const raw=Buffer.from([
    '款号,款名,设计人,款式标签,颜色,款式角色',
    'S1,混填,小青,图案款、绗缝,黑,动销款',
    'S3,黑标白空,小青,基础款,黑,引流款',
    'S3,黑标白空,小青,,白,引流款',
    'S4,异色冲突,小青,基础款,黑,动销款',
    'S4,异色冲突,小青,图案款,白,动销款'
  ].join('\n'));
  await m.start(raw,{standalone:true});
  assert.deepEqual(m.work.counts,{total:3,existing:1,done:1,pending:2,noCode:0});
  await m.assign([]);
  const wb=await readFile(await m.open('book'));
  const lineRows=getRows(wb,'逐行标签');
  const origTagIdx=lineRows[0].indexOf('原款式标签'),tagIdx=lineRows[0].indexOf('款式标签');
  assert.equal(lineRows[1][origTagIdx],'图案款（含未映射词待核）');
  assert.equal(lineRows[1][tagIdx],'');
  assert.ok(!JSON.stringify(lineRows).includes('绗缝'));
});
