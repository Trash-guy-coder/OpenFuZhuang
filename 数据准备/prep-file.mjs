// 仅桌面任务页可提交一份本人选中的本机表。文件名、原始单元格和表头不会写入看板或回执。
import {mkdir,writeFile,rename,lstat,realpath,unlink,rmdir} from 'node:fs/promises';
import {join} from 'node:path';
import {studio as st} from '../工作台/node.mjs';
import {rootDir} from './office-batch.mjs';
import {digest} from './office-values.mjs';
import {verifyDestination} from './office-destination.mjs';
import {check,IntakeError} from './transport.mjs';
import {batchSuffix,key,receipt,definition} from './prep-model.mjs';
import {designDepartment,designReport,designerField} from './design-fields.mjs';
import {findDesignHeader,designRows,makeDesignData,designStats,designCounts,columnNames,code} from './design-model.mjs';
import {snapshotBook} from './design-workbooks.mjs';

import {workbookBlob,fileHint,designHint,anchored,attachLocalPictures} from './local-workbook.mjs';
export {fileLimit} from './local-workbook.mjs';
export const today=clock=>new Date(clock()+8*3600000).toISOString().slice(0,10);
function inspect(part,report,allowKeys=false){
  const spec=st.catalog[report],possible=[];
  if(report===designReport){
    const {why,cols,header,keysOnly}=findDesignHeader(part,allowKeys);
    if(why)return {part,why};
    const map={};
    for(const [name,list] of [['款号',cols.styles],['开发号',cols.devs],['设计人',cols.owners],['款式标签',cols.tags],['款名',cols.metadata.name],['品类',cols.metadata.category]])
      if(list.length)map[name]=list[0];
    possible.push({header,map,table:report,cols,keysOnly});
  }else for(let h=0;h<Math.min(12,part.data.length-1);h++){
    const p=st.auto(part,h,report);p.photos={};
    if(p.table!==report||part.locked&&h>0)break;
    const headers=st.headersOf(part,h);
    if(p.amb.length||st.verify(part,p).length)continue;
    if(Object.entries(p.map).some(([k,i])=>i>=0&&st.conflict(k,headers[i],spec)))continue;
    possible.push(p);
  }
  if(possible.length!==1)return {part,why:possible.length?'有多组表头，请只保留一行表头。':'请核对任务要求的字段、重名列、敏感列和计量单位。'};
  const plan=possible[0];
  const identity=new Map();
  const headers=st.headersOf(part,plan.header);
  // 映射引擎会隐藏敏感表头。这里先核对原始表头，不能用被隐藏后的空列名做检查。
  const design=report===designReport||['D01','D03'].includes(report);
  if(part.data[plan.header].c.some(h=>!(design&&designerField(h))&&/手机|联系方式|电话|身份证|收货人|收件人|姓名|银行卡|邮箱|密码|口令|密钥|授权码|验证码|买家昵称|工号|^(?:平台|原始|交易|网店|买家|客户)?订单(?:编号|号|id)$|token|secret|cookie|password|email|phone|mobile|authorization|apikey/i.test(st.fold(h))))
    return {part,why:'含个人、订单或登录相关列，请移除这些列后再选。'};
  for(const [i,label] of headers.entries()){
    const name=st.fold(label);
    const field=st.brandField(name);
    if(field&&!identity.has(field))identity.set(field,new Set());
    const values=identity.get(field);
    if(!values)continue;
    for(let j=plan.header+1;j<part.data.length;j++){
      const value=String(part.data[j].c[i]??'').trim();
      if(value)values.add(value);
      if(values.size>1)return {part,why:'发现多个品牌，请按品牌分别导出。'};
    }
  }
  return {part,plan};
}
export async function previewFile(t,ext,bytes,clock,onMissingRows){
  definition(t.team,t.report);
  const design=t.team===designDepartment,blob=workbookBlob(ext,bytes,design);
  check(blob,'请选择一份原表。'+(design?designHint:fileHint));
  try{
    const parts=await st.loadBatch([{name:'原表.'+ext,blob}],[],{onMissingRows});
    const choices=parts.map(part=>inspect(part,t.report,true));
    if(t.report===designReport&&parts.length>1){
      // 仅凭 SKU 的附表须和本文件已有的款号台账确实存在交集，避免把无关报表一起分派。
      const known=new Set();
      for(const {part,plan:p} of choices)if(p?.cols.styles.length===1&&p.cols.keys.sku.length===1){
        for(const {c} of part.data.slice(p.header+1)){
          const sku=code(c[p.cols.keys.sku[0]]);
          if(sku&&code(c[p.cols.styles[0]]))known.add(sku);
        }
      }
      if(choices.some(c=>c.plan&&!c.plan.keysOnly))for(const item of choices){
        const p=item.plan;
        if(p?.keysOnly&&!item.part.data.slice(p.header+1).some(({c})=>known.has(code(c[p.cols.keys.sku[0]])))){
          delete item.plan;item.why='未找到与已选款号表一致的 SKU，已跳过这张附表。';
        }
      }
    }
    const id=key(),until=clock()+10*60*1000;
    const sheets=choices.map(({part,plan,why},index)=>({
      index,sheet:part.sheet,count:part.data.length-1-(plan?.header||0),why:why||'',
      ...(plan&&t.team===designDepartment&&part.pics?.length?{pictures:anchored(part,plan.header).length}:{}),
      header:plan?part.data[plan.header].n:null,fields:plan?Object.keys(plan.map):[],
      ...(plan?.cols?{mapping:columnNames(plan.cols),linkable:!plan.cols.styles.length&&!plan.cols.devs.length,
        ...(!plan.cols.styles.length&&!plan.cols.devs.length?{why:'未识别到款号或开发号，将尝试自动匹配，剩余行可导入台账核对。'}:{})}:{})
    }));
    return {choices,id,until,stamp:parts[0].hash,view:{sheets,id}};
  }catch{throw new IntakeError('这份文件无法识别，请确认有表头和数据行，或另存为 XLSX、CSV 后再选。')}
}
export async function processFile(t,preview,o,destination,clock,signal,binding={}){
  check(preview&&preview.id===o.id&&clock()<preview.until&&o.confirm===true&&Number.isInteger(o.index),
    '本次核对已失效，请重新选择原表。');
  const roster=t.report===designReport;
  const selected=roster&&o.index===-1?preview.choices.filter(x=>x.plan):[preview.choices[o.index]];
  const choice=selected[0];
  check(choice?.plan,'没有找到符合任务的表头，请核对原表。');
  const {part,plan}=choice;
  await verifyDestination(destination);
  const day=today(clock);
  const design=t.team===designDepartment?makeDesignData(selected.map(({part,plan})=>designRows(part,plan.header,{day,force:!!plan.keysOnly}))):null;
  let result,original;
  if(roster){
    check(design&&design.rows.length,'没有可核对的款式记录，请核对表头和数据行。');
    result={stats:designStats(design)};
    design.rosterOnly=true;
    // 设计台账有时还含完整评审或素材记录。有且只有一种标准匹配时保留这些已清洗字段。
    const recognized=[];
    for(const {part,plan} of selected){
      const plans=['D01','D03'].map(id=>inspect(part,id).plan).filter(p=>p&&p.header===plan.header);
      if(plans.length===1)recognized.push({part,plan:plans[0]});
    }
    if(recognized.length){
      const clean=st.clean(recognized.map(t=>t.part),Object.fromEntries(recognized.map(t=>[t.part.id,t.plan])),{scope:'Local_'+batchSuffix(),day});
      original=st.excel(clean,'common');
    }
  }else try{result=st.clean([part],{[part.id]:plan},{scope:'Local_'+batchSuffix(),day})}
  catch{throw new IntakeError('原表未能按本任务的资料类型处理，请先检查表头、编号和单位。')}
  if(design&&!roster)design.rosterOnly=false;
  const n=result.stats,zone=roster?'common':st.catalog[t.report].zone;
  check(n.read===selected.reduce((sum,x)=>sum+x.part.data.length-1-x.plan.header,0)&&Object.hasOwn(st.zoneNames,zone),'原表行数未能核对。');
  const r=receipt(t,'local',day,{standardRows:n.read,basicRows:0,...n},n.ok,(result.reconciliation?.total||0)+(result.rows?.filter(row=>row.productionReview&&row.values.合格入库量&&row.values.不合格入库量).length||0),0,design&&designCounts(design));
  const source={sheet:part.sheet,header:part.data[plan.header].n,sha:part.hash,...(selected.length>1?{sheets:selected.map(x=>x.part.sheet)}:{})};
  const book=st.zoneNames[zone]+'.xlsx';
  const buf=roster?snapshotBook(design,original):st.excel(result,zone,undefined,zone==='common'?{batch:r.batch,task:t.id,source:source.sha,report:t.report,day,
    ...(binding.company?{company:binding.company,round:binding.round,dispatch:binding.dispatch}:{})}:null);
  const photos=design&&o.pictures===true?await attachLocalPictures(design,selected,signal):null;
  const output=await writeReviewResult({t,day,r,n,source,book,buf,destination,signal,design});
  if(photos)output.photos=photos;
  return output;
}
export async function writeReviewResult({t,day,r,n,source,book,buf,destination,signal,design}){
  await verifyDestination(destination);
  const root=await rootDir(destination.root,!!destination.custom);
  const {role}=definition(t.team,t.report);
  const name='任务_'+role.name+'_'+day.replaceAll('-','')+'_'+r.batch.slice(0,10);
  const tmp=join(root,'.未完成_'+name),folder=join(root,name);
  const marker=JSON.stringify({format:'ofz-local-report/1',day,report:t.report,summary:n,
    ...(book==='业务资料.xlsx'&&t.report!=='DStyle'&&!source.archive?{handoff:{batch:r.batch,task:t.id}}:{}),source,file:{name:book,sha:digest(buf)}},null,2)+'\n';
  signal.throwIfAborted();
  await mkdir(tmp,{mode:0o700});
  try{
    await writeFile(join(tmp,book),buf,{flag:'wx',mode:0o600});
    await writeFile(join(tmp,'本批完成.json'),marker,{flag:'wx',mode:0o600});
    signal.throwIfAborted();
    await rename(tmp,folder);
    return {folder,receipt:r,design,proof:{folder:{sha:digest(marker),size:Buffer.byteLength(marker)}}};
  }catch{
    if(await realpath(tmp).catch(()=>null)===tmp&&!(await lstat(tmp)).isSymbolicLink()){
      for(const name of [book,'本批完成.json'])await unlink(join(tmp,name)).catch(()=>{});
      await rmdir(tmp).catch(()=>{});
    }
    throw new IntakeError('本批没有写入成功。请核对保存位置与剩余空间。');
  }
}
