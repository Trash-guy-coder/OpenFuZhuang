// 文件分支不使用平台接口。商品色码和部门报表按所选来源分别核对。
import {studio as st} from '../工作台/node.mjs';
import {batchSuffix,key} from './prep-model.mjs';
import {reportPartLimit,reportHint,reportLimit} from './local-workbook.mjs';
import {reportBlob,hashBlob,photoStore} from './erp-storage.mjs';
import {resolveSpec,singleBrand,parseNamedSpec} from './commerce.mjs';
import {isPriority,detectErp,erpNames,nativeAliases,vendorHeader,isMediaAddress,vendorSheet,checkIdentifier,decodeSpec,needsItemReview,goodsReasons,brandScope} from './erp-profiles.mjs';
import {reviewErpFile} from './collect.mjs';
import {check,IntakeError} from './transport.mjs';
import {fileSource,maxErpFiles} from './report-sources.mjs';
import {colText,inspectReport,cleanReports,sensitiveHeader,customerStyle} from './report-file.mjs';
import {inspectErpPictures,bindErpPictures,pictureReferenceTable} from './erp-pictures.mjs';
import {inspectStyleSheet,reviewStyleSheet} from './erp-style-sheet.mjs';

const ids=['款号','SKU编码'],columns=[...ids,'颜色','尺码','原规格'];
const generic={...st.catalog.B02.aliases,原规格:['原规格','规格','规格名称','规格属性','颜色尺码','颜色/尺码','商品规格']};
const privateName=/手机|联系方式|电话|地址|身份证|收货|收件|姓名|银行|买家|客户|会员|工号|订单号|订单编号|订单id|token|secret|cookie|password|email|phone|mobile|authorization|api[_-]?key|access[_-]?key|密码|密钥/i;
const credentials=/token|secret|cookie|password|authorization|(?:api|access|app)key|密码|密钥|口令|凭据|验证码|登录账[号戶户]|登录帐号|bearer/i;
const headerLimit=12;
const aliases=source=>isPriority(source)?nativeAliases(source):Object.fromEntries(columns.map(field=>[field,new Set([
  ...generic[field],
  ...({款号:['款式编码','款式编号','款式号','正式款号'],SKU编码:['单品SKU','SKU代码','单品SKU编码','规格SKU编码'],原规格:['颜色规格','销售属性']}[field]||[])
].map(st.fold))]));
const errorView=(sheet,why)=>({view:{sheet,why,count:0}});
const text=x=>String(x??'').trim();
function cellIssue(v,field){
  if(v==null)return '';
  if(typeof v==='object'){
    if(v?.bad?.includes('公式'))return '含公式，请导出为值';
    if(v?.bad?.includes('链接'))return '含链接';
    return '单元格格式异常';
  }
  const id=ids.includes(field),s=text(v);
  if(typeof v==='number'){
    if(!Number.isFinite(v)||id&&(!Number.isSafeInteger(v)||v<0||v>=1e15))return '数字编号精度或格式异常';
  }else if(typeof v!=='string')return '单元格格式异常';
  if(s.length>800)return '内容过长';
  if(/^[=+＠＝＋@-]/.test(s))return '疑似公式，请导出为值';
  if(/^(?:https?:\/\/|www\.)/i.test(s))return '含链接';
  if(st.unsafeValue(s,id))return '疑似敏感信息或无效内容';
  return '';
}
function isolate(ref,reasons){
  // 不带原值进入规格解析、重复 SKU 核对、配图或导出。
  return {values:{款号:'',SKU编码:'',颜色:'',尺码:''},ref,blocked:reasons.join('，')};
}
function exactCells(row,mapping,ref,part,header){
  const {native}=part,values={},numericIds=[],problems=[];
  let spec='';
  for(const field of columns){
    const i=mapping[field],v=i===undefined?'':row[i];
    let issue=cellIssue(v,field);
    if(!issue&&field==='原规格'&&v){
      for(const [name,value] of parseNamedSpec(text(v)).pairs){
        issue=cellIssue(value,name);
        if(issue)break;
      }
    }
    if(issue){
      const label=native?.titles[i]||st.safeLabel(header[i])||field;
      problems.push(colText(i+(part.offset||0))+' 列 '+label+' · '+issue);
      continue;
    }
    if(typeof v==='number'&&ids.includes(field))numericIds.push(field);
    if(field==='原规格')spec=text(v);
    else values[field]=text(v);
  }
  if(problems.length)return isolate(ref,problems);
  const entry={values,spec,ref};
  if(numericIds.length)entry.numericIds=numericIds;
  if(native){
    const review=[];
    if(ids.some(k=>checkIdentifier(values[k])))review.push(goodsReasons.invalidCode);
    if(needsItemReview(native.t,row))review.push(goodsReasons.policyReason);
    if(review.length)entry.review=review;
    return decodeSpec(entry);
  }
  if(needsItemReview(header.map(st.fold),row))entry.review=[goodsReasons.policyReason];
  return resolveSpec(entry);
}
function inspect(part,names,confirmed){
  const {sheet,data,native}=part;
  const candidates=[];
  for(let h=0;h<Math.min(headerLimit,data.length-1);h++){
    if(native&&native.h!==h)continue;
    const titles=data[h].c.map(st.fold),map={},doubles=[];
    for(const f of columns){
      if(confirmed&&ids.includes(f)&&confirmed.header===h){map[f]=confirmed[f];continue}
      const found=titles.flatMap((name,i)=>names[f].has(name)?[i]:[]);
      if(found.length)map[f]=found[0];
      if(found.length>1)doubles.push(f);
    }
    if(ids.every(f=>f in map))candidates.push({h,titles,map,doubles});
  }
  const bad=why=>errorView(sheet,why);
  if(!candidates.length)return bad('未找到同一行的款号和 SKU。请导出单品明细，不使用条码代替。');
  if(candidates.length>1)return bad('有重复表头，请保留一行表头。');
  const {h,titles,map,doubles}=candidates[0],header=data[h].n;
  if(titles.some(x=>!isMediaAddress(x)&&!customerStyle(x)&&privateName.test(x))||sensitiveHeader(data[h].c.filter(x=>!isMediaAddress(x))))return bad('含个人、订单或登录相关列，请移除后再选。');
  if(doubles.length)return bad(doubles.join('、')+'有多个候选列，需保留唯一的原列。');
  if(!('原规格' in map||'颜色' in map||'尺码' in map))return bad('缺少颜色、尺码或规格，需导出具体的单品明细。');
  if(part.lastMergeRow>=header)return bad('明细含合并单元格，请在 ERP 展开单品再导出。');
  const rowCount=data.length-h-1;
  if(rowCount>20000)return bad('超过两万行，请在 ERP 缩小范围。');
  const places=Object.keys(map).map(f=>({field:f,col:colText(map[f]+(part.offset||0)),name:native?.titles[map[f]]||st.safeLabel(data[h].c[map[f]])||f}));
  const records=[];
  let brand;
  try{
    brand=brandScope(part,h);
    for(let j=h+1;j<data.length;j++){
      const {c,n}=data[j];
      const ref='表 '+sheet+' · 原行 '+n;
      if(ids.some(f=>names[f].has(st.fold(c[map[f]]))||titles[map[f]]===st.fold(c[map[f]])))return bad('明细中再次出现编号表头，请分表导出。');
      if(c.length!==titles.length){
        records.push(isolate(ref,['明细列数与表头不符']));continue;
      }
      records.push(exactCells(c,map,ref,part,data[h].c));
    }
  }catch(e){return bad(e instanceof IntakeError?e.message:'无法核实商品表结构，请检查表头和品牌。')}
  return {records,...brand,priorProof:part.productProof,removed:native?.removed,view:{sheet,header,count:rowCount,table:'B02',title:'商品色码表',mapping:places,
    ...(native?{decoded:records.filter(r=>r.decoded&&!r.specConflict).length,nonData:native.removed.length}:{}),
    ...(confirmed?{confirmed:true}:{}),
    numeric:records.filter(r=>r.numericIds).length,hasBrand:Object.values(brand).some(Boolean)}};
}
// 只有字段名称确实可能表示企业编号，才允许业务负责人按本表的列位置确认。
// 平台 ID、条码、金额、图片和自由输入值不能成为候选。
const uncertain=new Set(['货号','商品编号','商品编码','货品编号','货品编码','商家编码','规格编码','规格编号','货品规格编码',
  '主商品编号','规格商家编码','货品代码','商品代码','商品货号','货品货号','单品编码','商品主编码','规格代码'].map(st.fold));
// 在构造预览、保留待确认原列和提取图片之前抹掉隐私列。保留空槽，原列号不前移。
// 仅处理 ERP 文件和首页商品表。凭据仍阻断整表，其他入口沿用原有表头检查。
function discardPrivate(part,provider,names){
  if(part.locked||!(isPriority(provider)||['local','other'].includes(provider)))return 0;
  const h=part.data.slice(0,headerLimit).findIndex(({c})=>{
    if(vendorHeader(provider,c))return true;
    const keys=c.map(st.fold);
    return keys.some(k=>ids.some(f=>names[f].has(k))||uncertain.has(k)||customerStyle(k)||k==='货号/款号')&&
      keys.some(k=>['颜色','尺码','原规格'].some(f=>names[f].has(k))||/主图|图片|款图/.test(k));
  });
  if(h<0)return 0;
  const drop=new Set();
  let forbidden=false;
  for(const [i,cell] of part.data[h].c.entries()){
    if(isMediaAddress(cell)||customerStyle(cell))continue;
    const k=st.fold(cell).replace(/[_·\s-]/g,'');
    if(credentials.test(k)){forbidden=true;drop.add(i);continue}
    if(privateName.test(k)||sensitiveHeader([cell,k])||/^(?:订单|订单记录|订单信息)$/.test(k)||
      /顾客|收件|收货|证件号码|微信号|个人信息|买方|寄件|订单备注|订单明细|订单流水号|客户|用户昵称|邮寄|buyer|recipient|consignee|receiver|openid|unionid/.test(k))drop.add(i);
  }
  if(!drop.size)return 0;
  for(const {c} of part.data)for(const i of drop)if(i<c.length)c[i]='';
  if(part.pics)part.pics=part.pics.filter(p=>!drop.has(p.col));
  return forbidden?-1:drop.size;
}
function offer(part,names,problem){
  const candidates=[];
  for(let h=0;h<Math.min(headerLimit,part.data.length-1);h++){
    const cells=part.data[h].c,titles=cells.map(st.fold);
    if(sensitiveHeader(cells.filter(x=>!isMediaAddress(x)))||titles.some(k=>!isMediaAddress(k)&&!customerStyle(k)&&privateName.test(k))||part.lastMergeRow>=part.data[h].n||
      !['颜色','尺码','原规格'].some(f=>titles.some(k=>names[f].has(k))))continue;
    const options=titles.flatMap((k,i)=>{
      if(customerStyle(k))return [{i,label:k,col:colText(i+(part.offset||0)),style:true,sku:false}];
      if(!uncertain.has(k)&&!ids.some(f=>names[f].has(k)))return [];
      const label=st.safeLabel(cells[i]);
      if(!label)return [];
      return [{i,label,col:colText(i+(part.offset||0)),style:!names.SKU编码.has(k),sku:!names.款号.has(k)}];
    });
    if(options.length>24||!options.some(a=>a.style&&options.some(b=>b.sku&&a.i!==b.i)))continue;
    // 清晰的两列已自动尝试过，不能绕过值校验重新指定。
    if(ids.every(f=>titles.filter(k=>names[f].has(k)).length===1))continue;
    candidates.push({h,options});
  }
  if(candidates.length!==1)return problem;
  const {h,options}=candidates[0];
  return {part,resolveAt:h,view:{...problem.view,header:part.data[h].n,options,
    why:options.some(o=>customerStyle(o.label))?'客户款号仅供核对。经确认与企业整款编号一致时才可选作款号。':'需要核实哪列代表整款、哪列代表单个颜色尺码。'}};
}
export function confirmGoodsColumns(file,o,clock=Date.now){
  check(o.confirm===true&&Array.isArray(o.selected)&&new Set(o.selected).size===o.selected.length&&
    o.selected.every(n=>file.choices.some(c=>c.view.sheet===n&&(c.records||c.plan))),'请重新核对选中的子表。');
  const i=file.choices.findIndex(c=>c.view.sheet===o.sheet),c=file.choices[i];
  check(c?.view.options&&o.style!==o.sku&&c.view.options.some(v=>v.i===o.style&&v.style)&&
    c.view.options.some(v=>v.i===o.sku&&v.sku),'请选择本表不同的款号列和 SKU 列。');
  const resolved=inspect(c.part,aliases(file.provider),{header:c.resolveAt,款号:o.style,SKU编码:o.sku});
  check(resolved.records,resolved.view.why);
  if(c.view.discarded)resolved.view.discarded=c.view.discarded;
  if(c.view.fileIndex)Object.assign(resolved.view,{fileIndex:c.view.fileIndex,sourceSheet:c.view.sourceSheet});
  file.choices[i]=resolved;
  file.id=key();
  return prepareErpFile(file,[...o.selected,o.sheet],clock);
}
// 多文件只接收数量、格式、字节数和用户选中的文件内容，浏览器不发送文件名或路径。
async function splitFiles(source,ext,bytes,signal){
  const all=reportBlob(bytes);
  const valid=(type,size)=>['xlsx','xls','csv','tsv'].includes(type)&&size>0&&size<=reportPartLimit(type);
  if(ext!=='batch'){
    check(all&&valid(ext,all.size),reportHint);
    return [{ext,blob:all}];
  }
  const changed='请选择同一品牌、同一 ERP 的完整报表文件。';
  check(isPriority(source)&&all&&all.size<=reportLimit+1+5*maxErpFiles,changed);
  const head=Buffer.from(await all.slice(0,1+5*maxErpFiles).arrayBuffer());
  const count=head[0],files=[],seen=new Set();
  let cursor=1+5*count;
  check(count>=2&&count<=maxErpFiles&&cursor<all.size,changed);
  check(all.size-cursor<=reportLimit,reportHint);
  for(let j=0;j<count;j++){
    const format=['xlsx','xls','csv','tsv','zip'][head[1+j*5]],size=head.readUInt32BE(2+j*5);
    check(cursor+size<=all.size,changed);
    const blob=all.slice(cursor,cursor+size);
    if(format==='zip')check(!files.some(f=>f.ext==='zip')&&size>=22&&Buffer.from(await blob.slice(0,4).arrayBuffer()).readUInt32LE(0)===0x04034b50,
      '每批仅能附带一份本机图片 ZIP，请核实格式。');
    else check(valid(format,size),reportHint);
    const hash=await hashBlob(blob,signal);
    check(!seen.has(hash),'选中了内容相同的两份报表，请只保留一份。');
    seen.add(hash);cursor+=size;
    files.push({ext:format,blob,hash});
  }
  check(cursor===all.size,changed);
  return files;
}
export async function inspectErpFile(source,ext,bytes,clock=Date.now,signal,onMissingRows){
  // 临时批次仅用字母，避免随机数字片段被当作手机号。
  fileSource(source);
  const scope='LOCAL_'+batchSuffix();
  const files=await splitFiles(source,ext,bytes,signal),multi=files.length>1;
  const tableFiles=files.flatMap((f,i)=>f.ext!=='zip'?[i+1]:[]);
  const archive=files.findIndex(f=>f.ext==='zip')+1;
  const cellLinks=new WeakMap();
  let parts;
  try{parts=await st.loadBatch(files.map((f,i)=>({name:'本次导出'+(i+1)+'.'+f.ext,blob:f.blob})),[],{cellLinks,onMissingRows})}
  catch(e){
    if(/^Z\d+/.test(e.message))throw new IntakeError('图片包无法读取。请使用包含 JPG、PNG 或 WebP 的普通 ZIP，报表单独选择。');
    const index=multi&&/^F(\d+)/.exec(e.message)?.[1];
    throw new IntakeError((index?'文件 '+tableFiles[Number(index)-1]+' ':'')+'无法打开报表。请使用有表头和明细的 XLSX、XLS、CSV 或 TSV。');
  }
  // 先用工作台同一套字段识别判断分区，禁止把受限表降级成商品选列。
  if(source==='local'||source==='other'){
    const plans=st.defaults(parts),zones=new Set();
    for(const p of parts){
      const plan=plans[p.id],table=st.catalog[plan?.table];
      if(!table)continue;
      if(['finance','staff'].includes(table.zone))zones.add(st.zoneNames[table.zone]);
    }
    if(zones.size)throw new IntakeError('识别到'+[...zones].join('、')+'资料。由获授权负责人用离线工作台打开原表，按受限分区单独交付。不能存入普通品牌库。');
  }
  const sourceNames=aliases(source);
  const removed=parts.map(part=>discardPrivate(part,source,sourceNames));
  let provider;
  try{provider=detectErp(parts,source)}catch(e){
    if(source==='local'&&parts.length>1)throw new IntakeError('多个子表含不同 ERP 的编号列。多部门演练请用离线工作台打开原表，真实多家 ERP 报表请按系统分开。');
    throw e;
  }
  const profile=fileSource(provider),names=aliases(provider);
  const choices=parts.map((part,i)=>{
    const discarded=removed[i];
    if(discarded<0)return errorView(multi?i+1:part.sheet,'含登录凭据列，请先移除后再选。');
    const choice=classify(part,i);
    if(discarded)choice.view.discarded=discarded;
    return choice;
  });
  function classify(part,i){
    if(part.evidenceOnly)return errorView(multi?i+1:part.sheet,'对账辅助页仅供核对。');
    // 单独的款式主表只建款图索引。已有商品档案或业务表的组合继续使用跨表核对。
    if(parts.length===1&&(isPriority(provider)||['local','other'].includes(provider))){
      const styles=inspectStyleSheet(multi?{...part,sheet:i+1}:part);
      if(styles)return styles;
    }
    const p=vendorSheet(multi?{...part,sheet:i+1}:part,provider,sensitiveHeader);
    if(p.native?.problem)return errorView(p.sheet,p.native.problem);
    const kind=p.native?.kind;
    const goods=profile.tables.includes('B02')&&!p.locked&&(!kind||kind==='B02')?inspect(p,names):null;
    const report=kind==='B02'?null:inspectReport(p,profile,scope);
    if(report?.plan)return report;
    if(goods?.records)return goods;
    if(isPriority(provider)){
      const photos=pictureReferenceTable(p,names);
      if(photos)return photos;
    }
    const issue=report||goods||errorView(p.sheet,'未找到适用的列组合，请查看本页支持的表头。');
    return goods&&['erp','office'].includes(profile.group)?offer(p,names,issue):issue;
  }
  check(choices.length,'没有找到可读取的工作表。');
  if(multi)choices.forEach((c,i)=>Object.assign(c.view,{fileIndex:tableFiles[Number(parts[i].code.slice(1))-1],sourceSheet:parts[i].sheet}));
  const ignored=[...new Map(parts.map(p=>[p.code,p.skipped?.length||0])).values()].reduce((a,n)=>a+n,0);
  const proofs=multi?files.map(({ext,hash},i)=>({index:i+1,ext,sha256:hash})):null;
  const hash=multi?await hashBlob(reportBlob(bytes),signal):parts[0].hash;
  const store=photoStore();
  try{
    const pictures=await inspectErpPictures(parts,choices,provider,archive,cellLinks,store,signal);
    signal?.throwIfAborted();
    return {source,provider,choices,ignored,proofs,pictures,hash,until:clock()+10*60*1000,id:key(),scope,close:store.close};
  }catch(e){store.close();throw e}
}
export function prepareErpFile(file,selection,clock=Date.now,options={}){
  const sheets=file.choices.map(c=>c.view);
  const selected=selection??sheets.filter(x=>!x.why).map(x=>x.sheet);
  check(Array.isArray(selected)&&new Set(selected).size===selected.length,'请重新选择工作表。');
  const chosen=file.choices.filter(c=>(c.records||c.plan||c.evidence||c.styleRows)&&selected.includes(c.view.sheet));
  check(chosen.length===selected.length,'选择中包含无法读取的工作表。');
  const view={fileId:file.id,sheets,selected,ignored:file.ignored,skipped:sheets.length-chosen.length+file.ignored};
  if(file.provider!==file.source)view.detected=erpNames[file.provider];
  file.result=null;file.preview=null;
  if(!chosen.length)return {...view,problem:'没有选中可清洗的子表。'};
  const brand=singleBrand(),internal=singleBrand(),all=[];
  try{
    const count=chosen.reduce((total,c)=>total+c.view.count,0),nonData=chosen.flatMap(c=>c.removed||[]);
    const photoRows=chosen.reduce((n,c)=>n+(c.view.referenceRows||0),0);
    check(count+nonData.length+photoRows<=20000,'所选明细合计超过两万行，请减少工作表。');
    check(!photoRows||chosen.some(c=>c.records),'款图对照需要同一品牌的商品档案。请勾选商品表，或将两份文件一起拖入。');
    for(const c of chosen){
      brand(c.brandName,c.brandCode);
      internal(c.numberSystem||'',c.brandId);
      if(c.records)for(const r of c.records)all.push({...r,values:{...r.values}});
    }
    const goods=all.length?reviewErpFile(file.provider,file.scope,all,clock):null;
    const reports=chosen.filter(c=>c.plan);
    const result=chosen[0].styleRows?reviewStyleSheet(file,chosen[0],clock):reports.length?cleanReports(reports,file,goods,clock,options):goods;
    if(result.run.report==='ERP-STYLES')view.styleCount=result.run.styleCount;
    const run=result.run;
    run.folded??=0;run.excluded??=0;
    check(run.read===count&&run.read===run.kept+run.held+run.folded+run.excluded,'明细行数无法核对，请重新选择。');
    const discarded=chosen.reduce((n,c)=>n+(c.view.discarded||0),0);
    if(discarded)view.discarded=run.discarded=discarded;
    const blocked=all.filter(r=>r.blocked).map(r=>({ref:r.ref,reason:r.blocked}));
    if(blocked.length)view.blocked=blocked;
    result.run.mode='local';
    result.run.input={sha256:file.hash,sheets:chosen.map(c=>c.view),skipped:view.skipped};
    if(file.proofs)result.run.input.files=file.proofs.filter(x=>chosen.some(c=>c.view.fileIndex===x.index));
    if(view.detected)result.run.input.selectedSource=file.source;
    if(nonData.length){
      result.nonData=nonData;
      result.run.nonData=view.nonData=nonData.length;
    }
    if(result.run.skuChecks)view.skuChecks=result.run.skuChecks;
    if(run.report==='B02'){
      const identity={};
      const origins=new Set();
      for(const c of chosen){
        const proof=st.brandProof({name:c.brandName,id:c.brandId,code:c.brandCode,system:c.numberSystem,...c.priorProof?.identity});
        for(const [key,value] of Object.entries(proof)){
          check(!identity[key]||identity[key]===value,'商品品牌或编号体系不一致，请按来源分别导入。');
          identity[key]=value;
        }
        if(c.priorProof)origins.add(c.priorProof.origin);
      }
      check(origins.size<=1,'请按原始交接批次分别导入。');
      const priorHeld=Math.max(0,...chosen.map(c=>c.priorProof?.priorHeld||0));
      if(priorHeld)view.priorHeld=priorHeld;
      run.productProof={identity,...(priorHeld?{priorHeld}:{}),origin:origins.size?[...origins][0]:file.hash,provider:chosen.find(c=>c.priorProof)?.priorProof.provider||file.provider};
    }
    const pictures=bindErpPictures(result,file.pictures,chosen);
    if(pictures?.archive)result.run.input.files.push(file.proofs.find(f=>f.ext==='zip'));
    if(pictures)view.pictures=pictures;
    file.result=result;file.preview=key();
    const {read,kept,held}=result.run;
    if(reports.length){
      const {folded,excluded,temporary,restricted}=result.run;
      return {...view,preview:file.preview,read,kept,held,folded,excluded,temporary,restricted,
        reports:true,...(run.tables.includes("C05")?{draftGuide:true}:{}),reasons:result.reasons};
    }
    // 一行只归入一组，以免把同时缺少色码和重复编号的行重复计数。
    const groups=new Map();
    for(const row of result.held){
      const k=row.原因;
      if(!groups.has(k))groups.set(k,{reason:k,first:row.来源位置,count:0});
      groups.get(k).count++;
    }
    const reasons=[...groups.values()].sort((a,b)=>b.count-a.count).slice(0,5);
    return {...view,preview:file.preview,read,kept,held,folded:run.folded,excluded:run.excluded,reasons};
  }catch(e){
    return {...view,problem:e instanceof IntakeError?e.message:'无法核对所选报表，请重新选择。'};
  }
}
