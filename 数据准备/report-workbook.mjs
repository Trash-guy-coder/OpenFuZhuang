import {fflate} from '../工作台/node.mjs';
import {isPriority,erpSales} from './erp-profiles.mjs';
import {createReviewWorkbook} from '../工作台/xlsx-output.js';
import {fileSource} from './report-sources.mjs';
import {reportName,reportFields,templateFields,reportGuide} from './report-file.mjs';
import {check} from './transport.mjs';
import {pictureSheet,albumLinks,pictureSummary} from './erp-pictures.mjs';

export function blankWorkbook(source){
  const {sheet,finish}=createReviewWorkbook(fflate);
  const v=fileSource(source);
  for(const id of v.tables){
    const headers=templateFields(id);
    const asText=headers.flatMap((label,i)=>/编码|代号|编号|ID|SKU|款号|条码|尺码|色号|单号|版次|店铺|货号|料号|型号|场次号|开发号/.test(label)?[i]:[]);
    sheet(reportName(id),[headers],[],[],false,asText);
  }
  sheet('使用说明',[['报表名称','核对字段'],...v.tables.map(id=>{
    const {name,fields}=reportGuide(id,source);return [name,fields];
  }),['可用已有报表','这些是可识别的标准字段。按原平台报表导出即可，无需补齐无关的子表。'],
  ['编号用文本','保留前导零和超过 15 位的商品 ID。不要用条码替代企业款号或 SKU。'],
  ['使用范围','请在本机核实同一品牌，避免个人资料、订单明细和账号凭证。']],[30,84]);
  return Buffer.from(finish());
}
const pos=r=>'表 '+r.sheet+' · 原行 '+r.line;
const values=(row,fields)=>fields.map(k=>row.values?.[k]??'');
const states={ok:'通过字段检查',hold:'待核',dupe:'重复折叠',skip:'排除'};
export function mappingSheets(sheet,result){
  const {run,nonData}=result;
  if(!run.input||!isPriority(run.source)&&!run.pictures)return;
  const positions=[['来源子表','识别类型','整理字段','取值位置','原表列名或说明']];
  for(const s of run.input.sheets){
    const from=['表 '+s.sheet+(s.fileIndex?'（文件 '+s.fileIndex+' · 原表 '+s.sourceSheet+'）':''),s.title];
    for(const m of s.mapping)positions.push([...from,m.field,m.col+' 列 · 第 '+s.header+' 行',m.name+(m.evidence?'（见 SKU 核对）':'')]);
    for(const item of s.context||[])positions.push([...from,item.field,'第 '+item.line+' 行','库存报表顶部明确标出的范围']);
    for(const field of s.missing||[])positions.push([...from,field,'缺列','原表缺少该项，本表保留待核']);
    for(const field of s.temporary||[])positions.push([...from,field,'临时代号','仅限本批，不能跨批次关联']);
    if(s.basis)positions.push([...from,'统计口径','原报表口径',s.basis]);
  }
  sheet('字段核对',positions,[run.input.files?34:16,25,22,25,48]);
  if(run.input.files)sheet('原文件核对',[['本批表号','原文件序号','文件内原表号','表头行','表种','明细数','文件格式','原文件 SHA-256'],
    ...run.input.sheets.map(s=>{
      const proof=run.input.files.find(f=>f.index===s.fileIndex);
      return ['表 '+s.sheet,'文件 '+s.fileIndex,s.sourceSheet,s.header,s.title,s.referenceRows||s.count,proof.ext.toUpperCase(),proof.sha256];
    }),...run.input.files.filter(f=>f.ext==='zip').map(f=>['','文件 '+f.index,'','','本机图片包',run.pictures.archive,'ZIP',f.sha256])
  ],[16,16,18,14,25,14,15,74]);
  if(nonData?.length)sheet('非明细行',[['原表位置','识别结果','处理方式'],
    ...nonData.map(r=>[pos(r),r.reason,'不作为业务记录，不参与加总'])],[25,26,42]);
  pictureSheet(sheet,result);
}
function skuSheet(sheet,list,where,stats){
  if(!stats)return;
  const wide=list.some(r=>r.erp&&(r.erp.订单占有数!=null||r.erp.虚拟库存!=null));
  const links=[],data=[['原表位置','资料类型','SKU编码','记录状态','核对结果','原表款号','原表颜色','原表尺码','原规格',
    '对应商品表原行','核对款号','核对颜色','核对尺码',...(wide?['订单占有数','虚拟库存']:[])]];
  for(const r of list){
    const erp=r.erp;if(!erp)continue;
    const target=where.get(r.duplicateOf||r.id),match=where.get(erp.match?.id);
    if(target)links.push({row:data.length+1,column:1,target:target[0],line:target[1]});
    if(match)links.push({row:data.length+1,column:10,target:match[0],line:match[1]});
    data.push([pos(r),reportName(r.table),erp.sku,states[r.status],erp.state,erp.款号||'',erp.颜色||'',erp.尺码||'',erp.原规格||'',
      erp.match?pos(erp.match):'',erp.resolved?.款号||'',erp.resolved?.颜色||'',erp.resolved?.尺码||'',
      ...(wide?[erp.订单占有数??'',erp.虚拟库存??'']:[])]);
  }
  sheet('SKU 核对',data,[24,24,26,19,25,22,19,16,38,27,22,18,18,17,17],links);
}
export function reportWorkbook(result,writeChunk){
  const {run,list}=result;
  const vendor=fileSource(run.source);
  check(run.tables.every(t=>vendor.tables.includes(t)),'资料来源和报表类型不一致。');
  const {sheet,finish}=createReviewWorkbook(fflate,undefined,writeChunk);
  const where=new Map(),tabs=new Map(run.tables.map(t=>[t,[]])),holds=[];
  for(const row of list){
    if(row.status==='ok')tabs.get(row.table).push(row);
    else if(row.status==='hold')holds.push(row);
  }
  for(const [id,rows] of tabs){
    const fields=id==='B02'?['款号','SKU编码','颜色','尺码']:[...reportFields(id)];
    // 单品销售有多种口径。只展示本批实际对应的列，避免在几十个空字段中找数据。
    if(id===erpSales){
      const mapped=new Set(run.input.sheets.filter(s=>s.table===id).flatMap(s=>s.mapping.map(m=>m.field)));
      const used=fields.filter((k,i)=>i<3||mapped.has(k));
      fields.splice(0,fields.length,...used);
      fields.splice(3,0,'日期口径');
      fields.push('ERP来源');
    }
    const title=reportName(id);
    const resolved=rows.some(r=>r.erp?.resolved);
    const extra=resolved?['核对款号','核对颜色','核对尺码','对应商品表原行']:[];
    sheet(title,[[...fields,...extra],...rows.map((r,i)=>{
      where.set(r.id,[title,i+2]);
      const matched=r.erp?.resolved;
      const cleaned=values(r,fields);
      if(id===erpSales){cleaned[3]=r.basis;cleaned[fields.indexOf('ERP来源')]=run.source}
      return [...cleaned,...(resolved?[matched?.款号||'',matched?.颜色||'',matched?.尺码||'',matched?pos(r.erp.match):'']:[])];
    })],[],albumLinks(result,rows,fields));
  }
  if(holds.length){
    const used=new Set(holds.flatMap(r=>Object.keys(r.values||{})));
    const fields=[...new Set(run.tables.flatMap(reportFields))].filter(k=>used.has(k));
    const compare=holds.some(r=>r.erp?.conflict);
    const proof=compare?['商品表原行','冲突原表值','冲突商品表值']:[];
    sheet('待核明细',[['原表位置','资料类型','待核原因','原规格',...fields,...proof],...holds.map((r,i)=>{
      where.set(r.id,['待核明细',i+2]);
      const c=r.erp?.conflict;
      const side=i=>Object.entries(c).map(([key,pair])=>key+' '+pair[i]).join('、');
      const evidence=c?[pos(r.erp.match),side(0),side(1)]:proof.map(()=>'');
      return [pos(r),reportName(r.table),r.reason,r.spec||'',...values(r,fields),...evidence];
    })],[24,26,55,26]);
  }
  const reviews=tabs.has('D01'),spec=list.some(r=>r.spec),links=[];
  skuSheet(sheet,list,where,run.skuChecks);
  sheet('原行去向',[['原表位置','资料类型','结果','结果工作表','结果行号','说明','整理记录',...(reviews?['原始评审词']:[]),...(spec?['原规格']:[])],...list.map((r,i)=>{
    const target=where.get(r.duplicateOf||r.id)||['',''];
    if(target[0])links.push({row:i+2,column:4,target:target[0],line:target[1]});
    return [pos(r),reportName(r.table),states[r.status],...target,r.reason||r.notes.join('，'),r.steps.join('，'),...(reviews?[r.originalResult||'']:[]),...(spec?[r.spec||'']:[])];
  })],[23,26,18,24,14,54,50,38,38],links);
  sheet('本批核对',[['核对项目','本批结果'],['报表来源',vendor.name],['读取方式','本机导表'],['核对截止日',run.day],
    ['读取时间（UTC）',run.readAt],[run.input.files?'原文件组合 SHA-256':'原文件 SHA-256',run.input.sha256],['选中子表',run.input.sheets.length],['未处理子表',run.input.skipped],
    ...(run.discarded?[['已丢弃的个人或订单列',run.discarded]]:[]),
    ...(run.nonData?[['表头后原行数',run.read+run.nonData+run.input.sheets.reduce((n,s)=>n+(s.referenceRows||0),0)],['合计或小计行',run.nonData]]:[]),
    ['读取行数',run.read],['通过字段检查',run.kept],['待核',run.held],['重复折叠',run.folded],['排除',run.excluded],
    ...(run.skuChecks?[['SKU 与商品表一致',run.skuChecks.matched],['与商品表冲突',run.skuChecks.conflict],
      ['商品表对应项待核',run.skuChecks.unverified],['仅原表自带款号',run.skuChecks.source],
      ['未找到可关联的商品',run.skuChecks.unmatched],['核对说明','按核对行数统计，重复折叠不另计。SKU 一致只说明对应关系，行本身仍需检查。']]:[]),
    ...(run.temporary.length?[[run.temporary.join('、')+'临时代号',run.scope+' 仅在此批次有效，不用于跨批匹配。']]:[]),
    ...pictureSummary(run),
    ...run.input.sheets.map(s=>['表 '+s.sheet+' · '+s.title,'表头第 '+s.header+' 行，'+(s.referenceRows||s.count)+' 条 · '+
      [s.platform&&'来源平台 '+s.platform,s.basis,s.expanded&&'按原尺码列展开',...s.mapping.map(f=>f.col+' 列 '+f.name+' → '+f.field)].filter(Boolean).join('，')]),
    ...(tabs.has('C05')?[['C05 待审草稿','仅供本机审核。用离线工作台打开原表，下载普通区结果，查看「核对与标准表.xlsx」的 C05 页。审核通过后另交 C02。']]:[]),
    ['使用范围',run.usage]],[30,86]);
  mappingSheets(sheet,result);
  return writeChunk?finish():Buffer.from(finish());
}
