import {readFile,lstat,mkdir,writeFile,realpath} from 'node:fs/promises';
import {resolve,dirname,join,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {createKit} from './core.js';
import {metrics} from './metrics.mjs';
import {channelTools} from './reports.js';
import {office} from './office.mjs';
import {commerce,commercePeriod,singleBrand} from './commerce.mjs';
import {check,IntakeError} from './transport.mjs';
import {fileSource} from './report-sources.mjs';
const db=JSON.parse(await readFile(new URL('./标准.json',import.meta.url),'utf8'));
const kit=createKit(db);
const channels=channelTools(db,kit);
function checked(fn){try{return fn()}catch(e){throw new IntakeError(e.message)}}
const plain=x=>x&&typeof x==='object'&&!Array.isArray(x);
const only=(x,list)=>plain(x)&&Object.keys(x).every(k=>list.includes(k));
const code=x=>typeof x==='string'&&/^[A-Za-z][a-zA-Z0-9_-]{0,31}$/.test(x)&&!kit.unsafe(x);
const forbidden=/收件|收货人|收货地址|买家|身份证|用户ID|联系人|电话|手机|运单|快递单|面单|工号|员工|薪酬|工资|薪资|银行卡|邮箱|姓名|昵称|头像|链接|附件|图片|客户|录音|人员|负责人|密码|token|secret|password|cookie|[:@/\r\n\\]/i;
const risk=/成本|毛利|利润|核价|底价|单价|工价|报价/;
const label=x=>typeof x==='string'&&x===x.trim()&&x.length>0&&x.length<=60&&!forbidden.test(x)&&!kit.unsafe(x);
const localName=x=>typeof x==='string'&&/^[^\\/:*?"<>|\x00-\x1f]{1,110}\.(csv|tsv|xlsx)$/i.test(x)&&!x.startsWith('.')&&!/^(CON|NUL|PRN|AUX|COM\d|LPT\d)\./i.test(x);

export function validate(c){
  check(plain(c)&&code(c.scope),'请使用字母开头的企业品牌批次代号。');
  const vendor=db.connectors.find(v=>v.id===c.source);
  if(vendor?.kind==='渠道')return {...checked(()=>channels.validate(c)),id:c.report,channel:true,vendor};
  const s=[...db.sources,db.sideTable].find(r=>r.id===c.report);
  check(vendor&&s,'请选清单内的来源和资料。');
  check(!s.localOnly,'这类表只从本机文件读取，请拖进工作台或使用自动整理。');
  const erp=vendor.kind==='ERP',shop=vendor.kind==='平台',restricted=['M03','L03'].includes(s.id);
  const allowed=['scope','source','report',...(erp?['ids','specMap']:shop?['ids','shop']:['fields','fixed',...(c.source==='file'?['file']:[])]),
    ...(restricted?['restricted']:[])];
  check(only(c,allowed),'配置包含范围外字段，凭证和网址不得写入配置。');
  if(restricted)check(c.restricted===true,'此表必须先获得独立授权，并单独保管结果。');
  if(erp||shop){
    check(c.report===(erp?'B02':'P01'),'商品接口只支持指定的商品或店铺 SKU 表。');
    if(shop)check(code(c.shop),'店铺须使用内部代号。');
    check(Array.isArray(c.ids)&&c.ids.length>=1&&c.ids.length<=20&&new Set(c.ids).size===c.ids.length&&
      c.ids.every(x=>typeof x==='string'&&x.length<=64&&!kit.unsafe(x,true)&&
        (shop?/^[1-9]\d{0,23}$/.test(x):/^[\p{L}\d._+-]+$/u.test(x))),'每批 1 至 20 个不同的文本编号，平台 ID 仅用数字。');
    if(c.specMap!==undefined)check(plain(c.specMap)&&Object.keys(c.specMap).length<=20000&&Object.entries(c.specMap).every(([k,x])=>
      label(k)&&only(x,['颜色','尺码','原规格'])&&label(x.颜色)&&label(x.尺码)&&typeof x.原规格==='string'&&x.原规格.length<=400&&!kit.unsafe(x.原规格)),
      '请按 SKU 配置已核实的原规格、颜色和尺码。');
  }else{
    if(c.source==='file')check(localName(c.file),'仅接受配置文件同目录内的一份 CSV、TSV 或 XLSX。');
    check(only(c.fields,[...s.required,...s.optional]),'字段须来自本表清单。');
    if(c.fixed!==undefined)check(only(c.fixed,db.fixed[s.id]||[])&&Object.entries(c.fixed).every(([k,x])=>!Object.hasOwn(c.fields,k)&&label(x)&&!risk.test(x)&&!/^[-=+@]/.test(x)),'固定值仅限已核对的范围或口径，不得覆盖源表列。');
    const names=Object.values(c.fields);
    if(s.id==='C02')check(!names.some(n=>typeof n==='string'&&['草拟答复',...db.aliases.C05.草拟答复].includes(n.normalize('NFKC').replace(/\s/g,''))),
      '草稿不能作为已审答复，请审核后另交 C02。');
    check(names.length,'请配置实际读取列。');
    check(names.length===new Set(names).size&&Object.entries(c.fields).every(([k,n])=>
      label(n)&&(!risk.test(n)||(s.id==='M03'&&k==='成本'))&&!/^(订单号|订单编号|售后单号|私人地址|快递号)$/.test(n)),'字段重复、敏感或列名超范围。');
    check(s.required.every(k=>Object.hasOwn(c.fields,k)||Object.hasOwn(c.fixed||{},k))&&(!s.oneOf||s.oneOf.some(k=>Object.hasOwn(c.fields,k))),'缺少必取字段或编号。');
  }
  return s;
}
async function local(c,folder,s){
  const path=join(folder,c.file);
  const info=await lstat(path);
  check(info.isFile()&&!info.isSymbolicLink()&&info.size>0&&info.size<=8*1024*1024,'只读本地目录内 8 MB 以内的常规文件。');
  let rows;
  if(extname(path).toLowerCase()==='.xlsx'){
    try{
      const child=await promisify(execFile)(process.env.GALAXY_PYTHON||'python',
       ['-I',fileURLToPath(new URL('./xlsx_reader.py',import.meta.url)),path],
       {windowsHide:true,maxBuffer:24*1024*1024,timeout:30000,encoding:'utf8'});
      rows=JSON.parse(child.stdout);
    }catch(e){
      throw new IntakeError(e.code===3||e.code==='ENOENT'?'XLSX 需要 Python 3 和 openpyxl，或另存为 CSV。':'请提供一张仅含值的可见单页表，去掉公式、合并、批注、链接、图片和隐藏行列。');
    }
  }else{
    try{rows=kit.parse(kit.decode(await readFile(path)))}
    catch{throw new IntakeError('读取失败，请检查文件编码、引号、字段和大小。')}
  }
  if(s.channel)return checked(()=>channels.parse(c,rows));
  const [first,...data]=rows;
  check(first?.length&&data.length,'没有表头或明细。');
  const names=first.map(k=>k.trim()),mapped=Object.values(c.fields);
  check(names.length===mapped.length&&new Set(names).size===names.length&&mapped.every(k=>names.includes(k)),
     '原表必须只含已配置列。请裁列、核对表头或改原列名映射。');
  return data.map((r,i)=>{
    check(r.length===names.length,'列数不一致，请检查原表。');
    const values=Object.fromEntries(Object.entries(c.fields).map(([k,n])=>{
      let v=r[names.indexOf(n)],type=db.fields[k].type;
      check(typeof v==='string'||['数值','非负数','十进制金额'].includes(type),'编号或文本被存为数字，请按原始文本重新导出。');
      if(type==='日期'&&typeof v==='string'&&v.endsWith(' 00:00:00'))v=v.slice(0,10);
      return [k,String(v).trim()];
    }));
    return {values,ref:String(i+2)};
  });
}
function sanitize(k,v){
  check(typeof v==='string'&&v.length<=800&&!kit.unsafe(v,db.fields[k].type==='标识文本',k)&&
    !/^[=+@]|^-(?!\d+(?:\.\d+)?$)|[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(v.trim()),
    '发现可疑内容、公式或过长字段，请回源脱敏。整批停止。');
}
function inspect(s,entry,index,issues){
  const r=entry.values,why=[];
  if(s.id==='B02'&&entry.review)why.push(...entry.review);
  if(entry.numericIds)for(const k of entry.numericIds)why.push(k+'须用原始编号');
  if(entry.specConflict)why.push('单列色码与原规格不符');
  if(entry.spec!==undefined)sanitize('规格原文',entry.spec);
  for(const [k,v] of Object.entries(r)){
    sanitize(k,v);
    const type=db.fields[k].type;
    if(!v){r[k]=null;continue}
    if(type==='标识文本'&&(/^[+-]?\d+(?:\.\d+)?(?:[Ee][+-]?\d+|\.0+)$/.test(v)||/[\n\t]/.test(v)))why.push(k+'须用原始编号');
    if(type.startsWith('日期')){
      const t=kit.stamp(v);
      if(!t||(type==='日期时间'&&t.length===10)||(type==='日期'&&t.length!==10))why.push(k+'格式或精度不符');
      else r[k]=t;
    }
    const m02Net=s.id==='M02'&&kit.isNetSalesBasis(r.统计口径);
    const allowSigned=(type!=='非负数'&&!(s.id==='M02'&&k==='金额'&&!m02Net))||(m02Net&&k==='件数');
    if(['数值','非负数','十进制金额'].includes(type)&&(!/^-?\d+(?:\.\d+)?$/.test(v)||!allowSigned&&v.startsWith('-')||(k==='件数'&&/\.\d*[1-9]/.test(v))))why.push(k+'请核数值与单位');
  }
  if(s.required.some(k=>!r[k])||s.oneOf&&!s.oneOf.some(k=>r[k]))why.push('缺 '+[...s.required.filter(k=>!r[k]),...(s.oneOf&&!s.oneOf.some(k=>r[k])?[s.oneOf.join('或')]:[])].join('、'));
  if(r.修订序号&&!/^\d{1,12}$/.test(r.修订序号))why.push('修订序号须用非负整数');
  if(r.修订序号&&!why.length)r.修订序号=String(Number(r.修订序号));
  if(s.id==='D01'&&r.结果&&!Object.hasOwn(db.results,r.结果))why.push('评审词未登记');
  if(s.id==='D01'&&entry.reasonSide){
    if(entry.reasonSide==='both')why.push('通过和未过原因同时有值');
    else if(entry.reasonSide==='yes'&&db.results[r.结果]==='不通过'||entry.reasonSide==='no'&&db.results[r.结果]==='通过')
      why.push('评审结论与原因所在列不一致');
  }
  if(s.id==='M01'&&Number(r.库存量)<0)why.push('负库存待核');
  if(s.id==='C02'&&!kit.approvedAnswer(r.审核状态))why.push('答复尚未确认审核通过');
  if(s.id==='C03'&&(+r.可复架量>+r.实检量||+r.实检量>+r.实退量))why.push('实退、实检和可复架量不符');
  if(s.id==='S03'&&r.单耗&&(!r.单位||!r.含损标记))why.push('单耗需单位及含损标记');
  if(s.id==='P01'&&!r.商家编码)why.push('商家编码为空，禁止猜配');
  if(s.id==='L02'&&r.结束时间<=r.开始时间)why.push('过款结束应晚于开始');
  if(why.length)issues.set(index,why.join('，'));
}
export async function collect(c,{folder=process.cwd(),env=process.env,fetcher=globalThis.fetch,clock=Date.now}={}){
  const s=validate(c);
  const all=s.channel?(s.api?await metrics(c,s.vendor,env,fetcher,clock):await local(c,folder,s)):c.source==='file'?await local(c,folder,s):c.fields?await office(db,c,env,fetcher):await commerce(db,c,env,fetcher,clock);
  return checkedRows(c,s,all,clock);
}
// 桌面导出先校验整份范围，再按平台允许的单次大小查。整批统一检查重复 SKU。
export async function collectErpSelection(config,{env,fetcher,clock=Date.now,signal,progress=()=>{},jstQuery}){
  const {source,scope,ids}=config;
  if(config.period){
    check(code(scope)&&['jst','km','wdt'].includes(source)&&ids===undefined,'请选择单个 ERP 与商品范围。');
    const {rows,range}=await commercePeriod(db,config,{env,fetcher,clock,signal,progress,jstQuery});
    if(!rows.length)return {empty:true,range};
    const result=checkedRows({scope,source},db.sources.find(s=>s.id==='B02'),rows,clock);
    result.run.range=range;
    return result;
  }
  check(['jst','km','wdt'].includes(source)&&Array.isArray(ids)&&ids.length&&ids.length<=500&&
    new Set(ids).size===ids.length,'请选择 1 至 500 个不同的商品编号。');
  const all=[],batches=[],size=source==='jst'?20:1,brand=singleBrand();
  for(let i=0;i<ids.length;i+=size){
    const batch={report:'B02',source,scope,ids:ids.slice(i,i+size)};
    validate(batch);batches.push(batch);
  }
  let done=0;
  for(const batch of batches){
    signal.throwIfAborted();
    const records=await commerce(db,batch,env,fetcher,clock,brand,jstQuery);
    signal.throwIfAborted();
    check(all.length+records.length<=20000,'本次商品规格超过两万条，请缩小范围。');
    all.push(...records);done+=batch.ids.length;
    progress(done);
  }
  return checkedRows(batches[0],validate(batches[0]),all,clock);
}
// 同一份字段、类型和行数校验也适用于经用户授权读取的办公表。
export function reviewRows(c,all,clock=Date.now){
  return checkedRows(c,validate(c),all,clock);
}
// 已经导出的文件不需要构造查询编号或平台凭据。按同一份 B02 规则核对整份工作簿。
export function reviewErpFile(source,scope,all,clock=Date.now){
  check(code(scope)&&fileSource(source).tables.includes('B02'),'请从 ERP 首页重新选择来源。');
  return checkedRows({source,scope,localFile:true},db.sources.find(s=>s.id==='B02'),all,clock);
}
function checkedRows(c,s,all,clock){
  check(all.length>0&&all.length<=20000,'未取得有效数据范围，请核对筛选条件和权限。');
  const issues=new Map(),seen=new Map();
  all.forEach((entry,i)=>{
    if(c.fixed)Object.assign(entry.values,c.fixed);
    if(s.channel){
      if(entry.errors?.length)issues.set(i,entry.errors.join('，'));
      return;
    }
    if(c.localFile&&s.id==='B02'&&entry.blocked){
      issues.set(i,entry.blocked);return;
    }
    inspect(s,entry,i,issues);
    if(c.localFile&&!entry.values.SKU编码)return;
    const v=entry.values,keys=kit.recordKeys(s,v);
    const id=JSON.stringify(keys.map(k=>[k,v[k]]));
    if(seen.has(id)){
      const j=seen.get(id),reason='同一业务编号重复，请核对版本和统计口径';
      // 同一编号可能跨很多工作表。每行只记一次，不在首行重复拼接相同的原因。
      for(const k of [i,j])if(!issues.get(k)?.endsWith(reason))issues.set(k,[issues.get(k),reason].filter(Boolean).join('，'));
    }else seen.set(id,i);
  });
  const rows=[],held=[],origin=[];
  all.forEach(({values,ref,spec,decoded},i)=>{
    const pos={序号:i+1,...(ref?{来源位置:ref}:{})};
    if(c.localFile&&s.id==='B02'&&ref&&spec&&!issues.has(i)){
      pos.原规格=spec;
      if(decoded)pos.已拆分=true;
    }
    if(issues.has(i))held.push({...pos,原因:issues.get(i),...((s.id==='B02'||s.id==='P01')?{商品:values,...(spec!==undefined?{原规格:spec}:{})}:{})});
    else {rows.push(values);origin.push(pos)}
  });
  const run={version:db.version,scope:c.scope,source:c.source,report:s.id,...(s.channel?{account:c.account,mode:s.api?'api':'file',...(c.columns?{columns:c.columns}:{})}:{}),...(c.shop?{shop:c.shop}:{}),
     readAt:new Date(clock()).toISOString(),status:held.length?'待核对':'待业务抽查',read:all.length,kept:rows.length,held:held.length,
     usage:c.restricted?'受限，单独复核，禁止外发':'内部复核，禁止直发外部 AI',...(c.fields?{fields:c.fields}:{}),...(c.fixed?{fixed:c.fixed}:{}),
     sha256:createHash('sha256').update(JSON.stringify(all)).digest('hex')};
  return {run,rows,origin,held};
}
function csv(rows){
  const quote=s=>'"'+String(s===null?'':s).replace(/"/g,'""')+'"';
  const keys=Object.keys(rows[0]);
  return '\uFEFF'+[keys,...rows.map(r=>keys.map(k=>r[k]))].map(row=>row.map(quote).join(',')).join('\r\n')+'\r\n';
}
export async function save(result,root){
  const {run}=result;
  const name=[run.scope,run.source,run.report,run.readAt.replace(/\D/g,'')].join('_');
  const folder=join(root,name);
  await mkdir(root,{recursive:true,mode:0o700});
  await mkdir(folder,{mode:0o700});
  const put=(n,data)=>writeFile(join(folder,n),data,{flag:'wx',encoding:'utf8',mode:0o600});
  await put('核对.json',JSON.stringify(result,null,2)+'\n');
  if(result.rows.length)await put(run.report+'.csv',csv(result.rows));
  await put('完成.json',JSON.stringify(run,null,2)+'\n');
  return folder;
}
async function main(){
  const [path,dest]=process.argv.slice(2);
  check(path&&dest&&process.argv.length===4,'用法：node 数据准备/collect.mjs 配置.json 企业内部输出目录');
  const p=await realpath(path);
  check((await lstat(p)).size<=1024*1024,'配置过大。');
  const c=JSON.parse((await readFile(p,'utf8')).replace(/^\uFEFF/,''));
  const result=await collect(c,{folder:dirname(p)});
  await save(result,resolve(dest));
  console.log(result.run.report+' 读入 '+result.run.read+'，可核对 '+result.rows.length+'，待查 '+result.held.length+'。'+result.run.status+'。');
  if(result.held.length)process.exitCode=2;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(e=>{
  console.error(e instanceof IntakeError?e.message:'未完成，请检查配置、版本、文件路径及输出权限。无完成标志的批次不要使用。');
  process.exitCode=1;
});
