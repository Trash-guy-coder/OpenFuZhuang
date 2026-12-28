// 已确认和待核的规格分表保存。全部接口返回并通过校验后才创建交付目录。
import {mkdir,rename,open,lstat,realpath,unlink,rmdir} from 'node:fs/promises';
import {writeSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileDigest} from './erp-storage.mjs';
import {basename,join,dirname} from 'node:path';
import {fflate,studio as st} from '../工作台/node.mjs';
import {createReviewWorkbook} from '../工作台/xlsx-output.js';
import {check,IntakeError} from './transport.mjs';
import {verifyDestination} from './office-destination.mjs';
import {rootDir} from './office-batch.mjs';
import {key} from './prep-model.mjs';
import {fileSource} from './report-sources.mjs';
import {reportWorkbook,mappingSheets} from './report-workbook.mjs';
import {albumLinks,pictureSummary,linkedOriginals} from './erp-pictures.mjs';

const marker='本批完成.json';
const originals='款式原图.zip';
const changed='导出内容已移动或修改，请在本机检查原文件。';
const cols=['款号','SKU编码','颜色','尺码'];
function styleWorkbook(result,writeChunk){
  const {sheet,finish}=createReviewWorkbook(fflate,undefined,writeChunk),{run,rows,origin,held}=result;
  const styles=new Map(),lines=[];
  for(const [i,row] of rows.entries()){
    const p=origin[i],k=row.款号;
    if(!styles.has(k))styles.set(k,{款号:k,first:p.来源位置,rows:0,bound:0,other:0,images:new Set()});
    styles.get(k).rows++;
    lines.push([p.序号,p.来源位置,k,'款式清单','只按整款归档']);
  }
  for(const p of result.photos||[]){
    const r=styles.get(p.style);
    if(!r)continue;
    if(p.hash&&p.albumLine){r.bound++;r.images.add(p.hash)}
    else r.other++;
  }
  const all=[...styles.values()];
  check(all.length===run.styleCount&&all.reduce((n,r)=>n+r.bound,0)===(run.pictures?.bound||0),'款号与配图数量不一致，请重新导入。');
  sheet('款式清单',[['款号','原表记录','不同图片','已配图位置','未取得图片的位置','首条原行'],
    ...all.map(r=>[r.款号,r.rows,r.images.size,r.bound,r.other,r.first])],[26,14,14,16,23,27],albumLinks(result,all,['款号']),false,[0]);
  for(const p of held)lines.push([p.序号,p.来源位置,'','待核明细',p.原因]);
  if(held.length)sheet('待核明细',[['读取序号','原表位置','原因'],...held.map(p=>[p.序号,p.来源位置,p.原因])],[14,26,56]);
  sheet('原行去向',[['读取序号','原表位置','款号','结果','说明'],...lines.sort((a,b)=>a[0]-b[0])],[14,26,24,20,50],[],false,[2]);
  sheet('本批核对',[['核对项目','本批结果'],['资料','整款图片核对'],['读取原行',run.read],['编号通过的行',run.kept],
    ['待核原行',run.held],['不同款号',run.styleCount],['依据',run.input.sheets[0].basis],
    ['原表 SHA-256',run.input.sha256],...pictureSummary(run),['使用范围',run.usage]],[28,80]);
  mappingSheets(sheet,result);
  return writeChunk?finish():Buffer.from(finish());
}
export function erpWorkbook(result,writeChunk){
  if(result.run.report==='ERP-STYLES')return styleWorkbook(result,writeChunk);
  const {sheet,finish}=createReviewWorkbook(fflate,undefined,writeChunk),{run,rows,held}=result,v=fileSource(run.source);
  const values=r=>cols.map(c=>r[c]??'');
  const matrix=rows.map(values);
  const details=run.productProof||{identity:{},provider:run.source,origin:run.input?.sha256||st.proofHash([run.scope,run.readAt])};
  const bundle={...details,kept:rows.length,held:held.length,images:run.pictures?.saved||0};
  const evidence={...bundle,checksum:st.proofHash([bundle,matrix])};
  sheet('商品色码表',[cols,...matrix],[25,28,22,15],albumLinks(result,rows,cols));
  if(held.length)sheet('待核明细',[['读取序号',...cols,'原规格','待核原因',...(run.input?['原表位置']:[])],
    ...held.map(h=>[h.序号,...values(h.商品),h.原规格||'',h.原因,...(run.input?[h.来源位置]:[])])],[13,25,28,21,15,36,49,24]);
  if(run.input){
    const index=[...result.origin.map((r,i)=>[r.序号,r.来源位置,'商品色码表',i+2,r.原规格||'',r.已拆分?'按明确属性拆分':'原表列']),
      ...held.map((r,i)=>[r.序号,r.来源位置,'待核明细',i+2,r.原规格||'','留待核对'])].sort((a,b)=>a[0]-b[0]);
    sheet('原行去向',[['读取序号','原表位置','结果','结果行号','原规格','颜色尺码来源'],...index],[14,26,20,14,40,24],
      index.map((r,i)=>({row:i+2,column:3,target:r[2],line:r[3]})));
  }
  sheet('本批核对',[['核对项目','本批结果'],['来源',v.name],['资料','商品色码表（B02）'],['读取时间（UTC）',run.readAt],
    ['读取方式',run.input?'本机导出报表':run.mode==='oauth'?'聚水潭服务商 OAuth 授权':'企业接口'],
    ...(run.input?[[run.input.files?'原文件组合 SHA-256':'原文件 SHA-256',run.input.sha256],['处理子表',run.input.sheets.length],['未处理子表',run.input.skipped],
      ...run.input.sheets.map(s=>['表 '+s.sheet+' · 第 '+s.header+' 行表头',(s.referenceRows?s.referenceRows+' 行款图对照':s.count+' 行')+' · '+s.mapping.map(f=>f.col+' 列 '+f.name+' → '+f.field).join('，')])]:[]),
    ...(run.range?[['修改时间（北京时间）',run.range.from+' 至 '+run.range.to],['接口返回记录',run.range.total],['完整页数',run.range.pages],['排除非目标记录',run.range.excluded]]:[]),
    ...(run.discarded?[['已丢弃的个人或订单列',run.discarded]]:[]),
    ...(run.nonData?[['表头后原行数',run.read+run.nonData],['合计或小计行',run.nonData]]:[]),
    ...(details.priorHeld?[['原批待核（未并入本次）',details.priorHeld]]:[]),
    ['ofz-goods/1',JSON.stringify(evidence)],
    ['读取规格',run.read],['通过字段检查',run.kept],['待核',run.held],['使用提示','同一 SKU 只能对应一组款色码。未能明确拆分的颜色和尺码请回 ERP 核对。'],
    ...pictureSummary(run),['使用范围',run.usage]],[25,78]);
  mappingSheets(sheet,result);
  return writeChunk?finish():Buffer.from(finish());
}
export async function saveErp(result,destination,signal){
  const {run,rows,held,list}=result,v=fileSource(run.source),reports=run.report==='reports';
  const styles=run.report==='ERP-STYLES';
  const book=styles?'款式配图.xlsx':reports?'报表清洗结果.xlsx':'商品色码表.xlsx',json=styles?'款式配图核对.json':reports?'报表核对.json':'商品色码核对.json';
  if(reports){
    const counts={ok:0,hold:0,dupe:0,skip:0};
    for(const r of list)counts[r.status]++;
    check(run.mode==='local'&&run.read===list.length&&run.read===run.kept+run.held+run.folded+run.excluded&&
      run.kept===counts.ok&&run.held===counts.hold&&run.folded===counts.dupe&&run.excluded===counts.skip,
      '报表行数无法核对，未保存本批。');
  }else check((run.report==='B02'||styles&&run.mode==='local')&&run.read===rows.length+held.length&&run.kept===rows.length&&run.held===held.length,'原表数量无法核对，未导出。');
  await verifyDestination(destination);
  const base=await rootDir(destination.root,!!destination.custom);
  const name=(run.restricted?'投放受限_':reports?'导表_':'ERP_')+v.name.replaceAll(' ','')+'_'+run.readAt.replace(/\D/g,'').slice(0,14)+'_'+key().slice(0,10);
  const tmp=join(base,'.未完成_'+name),folder=join(base,name);
  const proof=new Map(),written=[];
  // 输出工作簿逐块写盘，校验也采用分段读取，避免再构造一整份带图工作簿的内存副本。
  async function save(n,produce){
    signal.throwIfAborted();
    const path=join(tmp,n),handle=await open(path,'wx',0o600),hash=createHash('sha256');
    written.push(path);
    let size=0;
    try{
      produce(bytes=>{
        signal.throwIfAborted();
        for(let off=0;off<bytes.length;){
          const len=writeSync(handle.fd,bytes,off,bytes.length-off);
          check(len>0,changed);off+=len;
        }
        hash.update(bytes);size+=bytes.length;
      });
    }finally{await handle.close()}
    const sha=hash.digest('hex');
    check(size>0&&await fileDigest(path,signal)===sha,changed);
    proof.set(n,{size,sha});
  }
  const pack=linkedOriginals(result);
  signal.throwIfAborted();
  await mkdir(tmp,{mode:0o700});
  try{
    await save(book,write=>(reports?reportWorkbook:erpWorkbook)(result,write));
    await save(json,write=>write(Buffer.from(JSON.stringify(result)+'\n')));
    if(pack){
      const map=createReviewWorkbook(fflate);
      map.sheet('款图对照',pack.rows,[30,32,62],[],false,[0,1,2]);
      const entries={'款图对照.xlsx':map.finish(),...Object.fromEntries(pack.images)};
      await save(originals,write=>write(fflate.zipSync(entries,{level:0})));
    }
    await save(marker,write=>write(Buffer.from(JSON.stringify({format:styles?'ofz-style-photos/1':reports?'ofz-reports/1':'ofz-erp/1',run,
      files:Object.fromEntries([...proof].map(([n,p])=>[n,p.sha]))},null,2)+'\n')));
    signal.throwIfAborted();
    await rename(tmp,folder);
    return {folder,book,json,proof,
      summary:{folder,read:run.read,kept:run.kept,held:run.held,book,source:v.id,...(run.range?{range:run.range}:{}),
        ...(styles?{styleCount:run.styleCount}:{}),
        ...(run.input?.selectedSource?{detected:v.name}:{}),...(run.nonData?{nonData:run.nonData}:{}),
        ...(run.discarded?{discarded:run.discarded}:{}),
        ...(run.skuChecks?{skuChecks:run.skuChecks}:{}),
        ...(run.pictures?{pictures:run.pictures}:{}),
        ...(reports?{reports:true,restricted:run.restricted,temporary:run.temporary,folded:run.folded,excluded:run.excluded}:{}),
        ...(run.input?{local:true,sheets:run.input.sheets.length,skipped:run.input.skipped}:{})}};
  }catch{
    if(dirname(tmp)===base&&await realpath(tmp).catch(()=>null)===tmp&&!(await lstat(tmp)).isSymbolicLink()){
      for(const file of written)await unlink(file).catch(()=>{});
      await rmdir(tmp).catch(()=>{});
    }
    throw new IntakeError('未交付本批，请检查本机保存位置与可用空间。');
  }
}
export async function erpTarget(output,kind){
  check(output&&(['book','folder'].includes(kind)||kind==='originals'&&output.proof?.has(originals)),changed);
  const {folder,proof,book}=output;
  try{
    check(/^(?:ERP|导表|投放受限)_/.test(basename(folder))&&await rootDir(folder,true)===folder,changed);
    for(const n of proof.keys()){
      const path=join(folder,n),stat=await lstat(path),p=proof.get(n);
      check(stat.isFile()&&!stat.isSymbolicLink()&&stat.nlink===1&&stat.size===p.size&&await realpath(path)===path,changed);
      check(await fileDigest(path)===p.sha,changed);
    }
    return kind==='book'?join(folder,book):kind==='originals'?join(folder,originals):folder;
  }catch{throw new IntakeError(changed)}
}
