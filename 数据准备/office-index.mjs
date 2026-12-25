// 原表值保持普通文字。只为链接页和原表中可核实的网页地址添加超链接，不用公式。
import {join} from 'node:path';
import {writeFile} from 'node:fs/promises';
import {XLSX} from '../工作台/node.mjs';
import {cellText,digest} from './office-values.mjs';
import {check} from './transport.mjs';
import {browserFile,reportModel,viewHtml,ordinaryLink} from './office-view.mjs';

const platform={feishu:'飞书',dingtalk:'钉钉',wecom:'企业微信'};
const stamp=bytes=>({sha:digest(bytes),size:Buffer.byteLength(bytes)});
const write=(p,b)=>writeFile(p,b,{flag:'wx',mode:0o600});
const keys=['表序号','读取序号','记录编号','款号','颜色','SKU','对应依据'];
function printable(v){
  if(v==null||typeof v==='boolean'||typeof v==='number')return v;
  const s=cellText(v);
  return s.length>32000?s.slice(0,31950)+'…〔完整值见资料库.json〕':s;
}
export function enableWebLinks(book){
  const urls=new Set();
  const attach=(cell,url)=>{cell.l={Target:url,Tooltip:'打开已记录的网页'}};
  for(const [ref,cell] of Object.entries(book.Sheets.链接||{})){
    if(!/^J[1-9]\d*$/.test(ref)||cell.t!=='s'||cell.f)continue;
    const url=ordinaryLink(cell.v);
    if(url){urls.add(url);attach(cell,url)}
  }
  for(const name of book.SheetNames){
    if(!/^原表\d+_/.test(name))continue;
    for(const [ref,cell] of Object.entries(book.Sheets[name])){
      if(ref.startsWith('!')||cell.t!=='s'||cell.f)continue;
      const tail=cell.v?.match(/(?:^|\s)(https?:\/\/\S+)$/i)?.[1];
      if(tail&&urls.has(tail))attach(cell,tail);
    }
  }
  return book;
}
function excel(matrix){
  const book=XLSX.utils.book_new();
  for(const [title,rows] of Object.entries(matrix)){
    if(rows.length<=1&&title!=='资料概览')continue;
    const sheet=XLSX.utils.aoa_to_sheet(rows.map(row=>row.map(printable)));
    sheet['!cols']=rows[0].map((label,i)=>({wch:Math.max(12,Math.min(48,...rows.slice(0,70).map(r=>String(r[i]??'').replace(/[^\x00-\xff]/g,'xx').length+3)))}));
    sheet['!autofilter']={ref:sheet['!ref']};
    XLSX.utils.book_append_sheet(book,sheet,title);
  }
  return XLSX.write(enableWebLinks(book),{type:'buffer',bookType:'xlsx',compression:true});
}
export async function publishArchive(tmp,tables,scope,download,signal,file,clean,picturesOnly=false){
  const m={
    资料概览:[['表序号','来源','类别','记录行数','已选列','已排除列','标签数','附件引用','链接数','关联记录数','待核行数','文档路径','原子表名称','读取范围','可选未勾列','列分组','请求页数','平台报告行数','核对结果']],
    附件:[keys.concat(['原列名','原文件名','字节数','状态','本机相对路径','SHA-256'])],
    标签:[keys.concat(['原列名','原标签'])],
    链接:[keys.concat(['原列名','显示文字','网址（未访问）'])],
    关联:[keys.concat(['原列名','目标子表','目标记录','原显示值','本批表序号','本批读取序号'])],
    字段:[['表序号','原列名','字段编号','平台原类型','整理类别','对应列']],
    待核:[keys.concat(['原列名','原因'])]
  };
  const summary={archive:true,demo:false,day:new Date().toISOString().slice(0,10),sheets:[],
    read:0,held:0,tags:0,links:0,relations:0,attachments:0,files:0,reused:0,pending:0,documents:0,issues:0,excluded:0,download};
  const unique=new Set();
  if(clean){
    summary.cleaning=clean.summary;
    m.部门清洗=[['部门','表序号','原子表名称','清洗方式','标准类型','读取行数','可用','待核','重复折叠','排除','结果位置']];
  }
  if(picturesOnly){summary.picturesOnly=true;summary.indexOnly=0}
  if(file)summary.file={found:tables.length,read:0,ignored:file.ignored,empty:0,skipped:0};
  for(const t of tables){
    signal?.throwIfAborted();
    const number=t.number,source=platform[t.source];
    if(clean){
      const c=t.cleaning,s=c.stats;
      m.部门清洗.push([clean.summary.team,number,t.title,c.mode,c.name||'',t.rows.length,s?.ok,s?.hold,s?.dupe,s?.skip,
        c.mode==='款式清洗'?'部门清洗/设计款式.xlsx':c.sheet?'部门清洗/基础清洗待核.xlsx · '+c.sheet:c.part?'部门清洗 · '+c.part:'']);
    }
    const stats={source:t.source,document:!!t.document,read:t.rows.length,held:0,tags:0,links:0,relations:0,attachments:0};
    const skipped=t.whole&&!t.fields.length;
    if(file){
      if(skipped){
        summary.file.skipped++;
        m.待核.push([number,'','','','','','','','本表没有可归档字段，仅保留子表目录信息，未请求记录']);
      }else{
        summary.file.read++;
        if(!t.rows.length)summary.file.empty++;
      }
    }
    if(!t.document)Object.assign(stats,{skipped:!!skipped,columns:t.fields.length,excluded:t.excluded,unselected:t.available-t.fields.length,...t.audit});
    for(const f of t.fields)m.字段.push([number,f.name,f.id,f.kind,f.type,['款号','颜色','SKU'][t.identity.indexOf(f.name)]||'']);
    const grid=[['读取序号','记录编号','核对提示',...t.fields.map(f=>f.name)]];
    if(t.document){
      summary.documents++;
      for(const reason of t.document.notices)m.待核.push([number,'','','','','','','正文',reason]);
    }else m['原表'+number+'_'+source]=grid;
    for(const r of t.rows){
      const base=[number,r.order,r.id,...r.keys,r.basis];
      for(const a of r.assets){
        m.附件.push([...base,a.column,a.name,a.size,a.state,a.path||'',a.sha||'']);
        if(a.sha){if(unique.has(a.sha))summary.reused++;unique.add(a.sha)}
        else if(picturesOnly&&!a.pictureRequested)summary.indexOnly++;
        else if(download)summary.pending++;
      }
      for(const a of r.tags)m.标签.push([...base,a.column,a.label]);
      for(const a of r.links)m.链接.push([...base,a.column,a.title,a.url]);
      for(const a of r.relations)for(const [j,id] of a.ids.entries()){
        stats.relations++;m.关联.push([...base,a.column,a.table,id,a.text,...(a.matches[j]||['',''])]);
      }
      for(const a of r.issues)m.待核.push([...base,a.column||'',a.reason]);
      if(r.issues.length)stats.held++;
      stats.tags+=r.tags.length;stats.links+=r.links.length;stats.attachments+=r.assets.length;
      grid.push([r.order,r.id,r.issues.length?'待核':'',...t.fields.map(f=>r.values[f.name])]);
    }
    for(const key of ['read','held','tags','links','relations','attachments'])summary[key]+=stats[key];
    summary.excluded+=t.excluded;summary.sheets.push(stats);
    m.资料概览.push([number,source,t.document?'文档':'表格',stats.read,t.fields.length,t.excluded,stats.tags,stats.attachments,
      stats.links,stats.relations,stats.held,t.document?.path||'',t.title||'',
      t.document?'正文':skipped?'只列目录':t.whole||t.source!=='feishu'?'整张子表':'指定视图',stats.unselected,stats.groups,stats.pages,stats.reported,
      t.document?'':skipped?'无可选字段，未读取':t.audit.reported==null?'已到末页，平台未报总数':'已到末页，记录数相符']);
  }
  summary.files=unique.size;summary.issues=m.待核.length-1;
  summary.status=summary.issues||clean?.summary.basic||clean?.summary.hold?'review':'ready';
  check(!download||summary.files+summary.reused+summary.pending+(summary.indexOnly||0)===summary.attachments,'附件数量无法核对。');
  const data=JSON.stringify({format:'ofz-archive/1',scope,summary,tables,...(file?{file:{source:file.source,ignored:file.ignored}}:{})})+'\n';
  check(Buffer.byteLength(data)<96*1024*1024,'本批资料过大，请拆分后重试。');
  const bytes=excel(m);
  signal?.throwIfAborted();
  const view=await viewHtml(reportModel({summary,tables}));
  const filesIndex={'资料库.json':stamp(data),'资料索引.xlsx':stamp(bytes),[browserFile]:stamp(view),...clean?.proofs};
  const marker=JSON.stringify({format:'ofz-archive/1',...summary,filesIndex},null,2)+'\n';
  await write(join(tmp,'资料库.json'),data);
  await write(join(tmp,'资料索引.xlsx'),bytes);
  await write(join(tmp,browserFile),view);
  await write(join(tmp,'本批完成.json'),marker);
  return {summary,proof:{folder:stamp(marker),workbook:filesIndex['资料索引.xlsx'],library:filesIndex['资料库.json'],view:filesIndex[browserFile]}};
}
