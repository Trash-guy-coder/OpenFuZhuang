'use strict';
// 这份清单同时约束办公取数、助手和浏览器。只接受固定文件名，不解析清单提供的路径。
const officeReports=['B02','D01','B01','B03','B04','D02','D03','D04','S01','S02.order','S02.receipt','S03','S04','M01','M02','M04','C01','C02','C03','C04','L01','L02','L04'];
function officeFilename(index,source,report){
  if(!['feishu','dingtalk','wecom'].includes(source)||!officeReports.includes(report))return '';
  return String(index+1).padStart(2,'0')+'_'+source+'_'+report+'_核对.json';
}
function officeSelection(files){
  const markers=files.filter(f=>f.name==='本批完成.json');
  const sheets=files.filter(f=>/^\d+_(?:feishu|dingtalk|wecom)_.+_核对\.json$/.test(f.name));
  if(!markers.length&&!sheets.length&&!files.some(f=>f.name==='核对与标准表.xlsx'))return null;
  if(markers.length!==1||!sheets.length||sheets.length>8)
    throw Error('请选择一份完整的办公取数批次，保留「本批完成.json」和原来的核对文件。');
  sheets.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
  for(const [i,file] of sheets.entries()){
    const [,source,report]=file.name.split('_');
    if(file.name!==officeFilename(i,source,report))throw Error('办公取数的核对文件缺失、重名或顺序不完整，请选回原批次。');
  }
  return {marker:markers[0],tables:sheets};
}
async function verifyOfficeBatch(marker,tables,sha){
  const fail=()=>{throw Error('办公批次不完整或内容已经改变，请选回原来的整批目录。')};
  const decode=bytes=>{
    try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))}
    catch{fail()}
  };
  const file=marker.blob||marker;
  if(!file.size||file.size>65536)fail();
  const receipt=decode(await file.arrayBuffer());
  if(!Array.isArray(receipt?.sheets)||receipt.sheets.length!==tables.length||!tables.length||tables.length>8||
    typeof receipt.demo!=='boolean'||typeof receipt.day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(receipt.day)||
    !Number.isFinite(Date.parse(receipt.day))||new Date(receipt.day).toISOString().slice(0,10)!==receipt.day||
    !['read','held','kept','folded','skipped'].every(k=>Number.isSafeInteger(receipt[k])&&receipt[k]>=0)||
    receipt.read>80000||receipt.read!==receipt.held+receipt.kept+receipt.folded+receipt.skipped)fail();
  const legacy=!Object.hasOwn(receipt,'format')&&!Object.hasOwn(receipt,'inputs');
  if(!legacy&&(receipt.format!=='ofz-office/1'||!Array.isArray(receipt.inputs)||receipt.inputs.length!==tables.length))fail();
  let count=0,scope='';
  for(const [i,t] of tables.entries()){
    const sheet=receipt.sheets[i],blob=t.blob||t;
    if(!sheet||!blob.size||blob.size>32*1024**2||t.name!==officeFilename(i,sheet.source,sheet.report))fail();
    const bytes=new Uint8Array(await blob.arrayBuffer());
    if(!legacy&&(receipt.inputs[i]?.size!==bytes.length||receipt.inputs[i].sha!==await sha(bytes)))fail();
    const body=decode(bytes),run=body?.run;
    if(!run||!['read','kept','held','report','source'].every(k=>run[k]===sheet[k])||
      !['read','kept','held'].every(k=>Number.isSafeInteger(run[k])&&run[k]>=0)||run.read<1||run.read>20000||
      run.read!==run.kept+run.held||run.kept!==body.rows?.length||run.held!==body.held?.length||
      typeof run.scope!=='string'||!/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(run.scope)||i&&scope!==run.scope)fail();
    count+=run.read;scope=run.scope;
  }
  if(count!==receipt.read)fail();
  return {day:receipt.day,demo:receipt.demo,read:count,legacy};
}
// 任务批次只从固定位置取普通区工作簿。清单里的路径、原始资料库、受限工作簿和附件一律不读取。
function taskSelection(inside){
  const top=name=>inside.filter(x=>x.depth===2&&x.file.name===name);
  const design=top('设计入库.json'),markers=top('本批完成.json');
  if(!design.length&&!markers.length)return null;
  const archive=inside.filter(x=>x.depth===3&&x.path.endsWith('/部门清洗/业务资料.xlsx'));
  const local=top('业务资料.xlsx'),merged=top('款式清洗.xlsx');
  if(!design.length&&!archive.length&&!local.length)return null;
  const books=design.length?merged:[...local,...archive];
  if(markers.length+design.length!==1||books.length!==1||inside.some(x=>/^\d+_(?:feishu|dingtalk|wecom)_.+_核对\.json$/.test(x.file.name)))
    throw Error('请只选一份完整的部门结果文件夹。');
  return {task:design.length?'design':archive.length?'archive':'local',marker:(design[0]||markers[0]).file,tables:[books[0].file]};
}
async function taskReceipt(selection){
  const file=selection.marker.blob||selection.marker;
  const fail=()=>{throw Error('请核对部门结果文件夹、普通区清单及批次日期。')};
  if(!file.size||file.size>4*1024*1024)fail();
  let marker;
  try{marker=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()))}catch{fail()}
  const kind=selection.task,archive=kind==='archive',design=kind==='design';
  const expected=archive?'ofz-archive/1':design?'ofz-design-import/1':'ofz-local-report/1';
  const proof=archive?marker?.filesIndex?.['部门清洗/业务资料.xlsx']:marker?.file;
  const day=marker?.day,book=selection.tables[0];
  if(marker?.format!==expected||!archive&&proof?.name!==book.name||archive&&marker.demo!==false||
      !archive&&typeof marker.report!=='string'||typeof proof?.sha!=='string'||!/^[a-f0-9]{64}$/.test(proof.sha)||
      proof.size!==undefined&&proof.size!==(book.blob||book).size||
      typeof day!=='string'||!/^20\d\d-\d\d-\d\d$/.test(day)||!Number.isFinite(Date.parse(day))||
      !new Date(day).toISOString().startsWith(day))fail();
  return {day,demo:false,task:{kind,sha:proof.sha,day,handoff:marker.handoff,source:marker.source?.sha,report:archive?'':marker.report,rows:kind==='local'?marker.summary?.ok:null}};
}
// 这里只检查文件元数据。先让用户确认范围，再把选中的 File 传给工作线程。
async function checkOutputFolder({format,book,json,marker}){
  let doc;
  try{
    const f=marker.blob||(marker.entry?await new Promise((ok,fail)=>marker.entry.file(ok,fail)):marker);
    if(f.size>0&&f.size<=4194304)doc=JSON.parse(await f.text());
  }catch{}
  if(doc?.format!==format||![book,json].every(k=>/^[a-f0-9]{64}$/.test(doc.files?.[k])))
    throw Error('清单与桌面结果类型不符。请选回原始完整结果文件夹。');
  if(doc.run?.restricted)throw Error('投放受限资料。仅限获授权负责人在本机核对，不能导入普通品牌库。');
}
function planIntake(files){
  if(files.length>40036)throw Error('文件过多，请按品牌或波段分批。');
  const excluded={nested:0,json:0,convert:0,system:0,other:0};
  const plain=[],inside=[],tables=[],archives=[],pictures=[];
  let folder=false;
  for(const file of files){
    const path=file.webkitRelativePath||file.path||file.name;
    if(typeof path!=='string'||!path||path.includes('\\')||path.startsWith('/')||/^[a-z]:/i.test(path))
      throw Error('文件路径异常，请直接选择本批文件。');
    const parts=path.split('/');
    if(parts.length>13)throw Error('目录层级太深，请只选本批资料所在的文件夹。');
    if(parts.some(x=>!x||x==='..'||x==='.')||parts.at(-1)!==file.name)
      throw Error('文件路径与名称不一致，请重新选择文件。');
    if(parts.length>1)folder=true;
    if(parts.some(x=>/^(?:\.|~\$|__MACOSX$|Thumbs\.db$|desktop\.ini$)/i.test(x))){excluded.system++;continue}
    if(parts.length===1)plain.push({file,path,depth:1});
    else inside.push({file,path,depth:parts.length});
  }
  // 文件选择器与拖放返回的目录顺序可能不同。避免进度依据在下次选择同一目录时失效。
  inside.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
  if(inside.some(f=>f.file.name==='本批完成.json'&&f.depth>2))
    throw Error('请进入办公取数目录，只选其中一个批次文件夹。');
  const task=taskSelection(inside),top=inside.filter(f=>f.depth===2).map(f=>f.file);
  const names=new Set(top.map(f=>f.name));
  if(!task&&names.has('本批完成.json')){
    if(['财务受限.xlsx','人事受限.xlsx','人事行政受限.xlsx','投放受限.xlsx'].some(n=>names.has(n)))
      throw Error('受限分区仅供获授权的负责人核对，不能存入普通品牌库。');
    const outputs=[
      ['ofz-erp/1','商品色码表.xlsx','商品色码核对.json','这是商品色码导出目录。请用「选择文件」单独打开商品色码表.xlsx，核对品牌和编号体系。'],
      ['ofz-reports/1','报表清洗结果.xlsx','报表核对.json','这是报表清洗结果。请在 Excel 打开报表清洗结果.xlsx 核对，继续整理请用离线工作台选择原表。投放受限资料仅交授权负责人。'],
      ['ofz-style-photos/1','款式配图.xlsx','款式配图核对.json','这是款式配图索引。请在 Excel 打开款式配图.xlsx 核对，补图请在工作台选择同品牌原表和授权原图。']
    ];
    for(const [format,book,json,message] of outputs)if(names.has(book)&&names.has(json)){
      const error=Error(message);
      error.output={format,book,json,marker:top.find(f=>f.name==='本批完成.json')};
      throw error;
    }
  }
  const office=task||officeSelection(top);
  if(office){
    if(plain.length||new Set(inside.map(f=>f.path.split('/')[0])).size!==1)
      throw Error('办公取数每次只选一个批次。先整理报表，再补款图。');
    return {folder,office,tables:office.tables,archives,pictures,excluded};
  }
  for(const {file,path,depth} of plain.concat(inside)){
    if(/\.(?:png|webp|jpe?g)$/i.test(path))pictures.push(file);
    else if(/\.(?:xls|xlsx|tsv|csv|zip)$/i.test(path)){
      if(depth>2)excluded.nested++;
      else if(/\.zip$/i.test(path))archives.push(file);
      else tables.push(file);
    }else if(/\.json$/i.test(path)){
      if(depth===1)tables.push(file);
      else excluded.json++;
    }else if(/\.(?:et|xlsm|xlsb)$/i.test(path)){
      if(depth===1)throw Error('请用 WPS 将 ET、XLSM 或 XLSB 另存为无宏的 XLSX，再重新选择。');
      excluded.convert++;
    }else if(depth===1)throw Error('不支持所选文件。请选 Excel、CSV、TSV、取数结果 JSON、图片或图片 ZIP。');
    else excluded.other++;
  }
  return {folder,tables,archives,pictures,excluded};
}

// 模糊查找只用于导航。结果始终保留原始款号，同名、全半角和大小写不作为业务配款依据。
const foldedQuery=v=>String(v??'').normalize('NFKC').trim().toLowerCase();
function findStyleCards(cards,query,{album=false,filter=''}={}){
  const q=foldedQuery(query),exact=[],prefix=[],partial=[];
  const rank=value=>{
    const s=foldedQuery(value);
    return s===q?0:s.startsWith(q)?1:s.includes(q)?2:3;
  };
  for(let i=0;i<cards.length;i++){
    const c=cards[i];
    if(album&&(!c.图片||filter&&c.图片状态!==filter))continue;
    if(!q){prefix.push(i);continue}
    let score=rank(c.款号);
    for(const sku of c.色码||[]){
      if(score===0)break;
      score=Math.min(score,rank(sku.SKU编码));
    }
    if(score===0)exact.push(i);
    else if(score===1)prefix.push(i);
    else if(score===2)partial.push(i);
  }
  const positions=exact.concat(prefix,partial);
  return {positions,target:q&&(exact.length===1||positions.length===1)?positions[0]:null};
}
if(typeof module!=='undefined')module.exports={planIntake,checkOutputFolder,findStyleCards,officeReports,officeFilename,officeSelection,verifyOfficeBatch,taskReceipt};
