// 只有款号的商品主表可以单独整理款图。独立于商品色码表，不把店铺商品 ID、颜色列表当作 SKU。
import {db,studio as st} from '../工作台/node.mjs';
import {check} from './transport.mjs';
import {brandScope,checkIdentifier} from './erp-profiles.mjs';
import {colText,sensitiveHeader,customerStyle} from './report-file.mjs';
import {pictureTitle} from './erp-pictures.mjs';
import {digest} from './office-values.mjs';
import {singleBrand} from './commerce.mjs';

const consolidated=['整理品牌','款号归类','款号键或独立商品id','商品id','旧原款号','新原款号','货号/款号','商品主图链接'];
const unverified=['商品id','品牌','商品主图','商品主图链接','货号/款号'];
const plain=new Set(['款号','款式编号','款式编码','款式号','正式款号']);
const allowed=new Set(['品牌','品牌名','品牌名称','品牌编号','品牌编码','品牌id','商品id','商品标题','商品名称','颜色','尺码','商品链接','商品详情链接','店铺']);
const bad='款号缺失或格式异常';
const code=value=>typeof value==='string'&&value.trim().length>0&&value.length<=100&&!st.unsafeValue(value.trim(),true)&&
  !checkIdentifier(value.trim())&&!/^[=+@-]/.test(value.trim())&&/[\p{L}\p{N}]/u.test(value)?value.trim():'';

function rowCheck(row,header,fields,styleAt,combined){
  if(row.c.length!==header.c.length)return {reason:'原行列数与表头不一致'};
  const cell=name=>row.c[fields.indexOf(name)];
  const style=code(row.c[styleAt]);
  if(!style||plain.has(st.fold(style)))return {reason:bad};
  if(String(cell('商品id')??'').trim()===style)return {reason:'款号与平台商品 ID 相同，需核对'};
  if(combined){
    const brand=cell('整理品牌'),raw=cell('品牌');
    if(!code(brand)||raw!=null&&raw!==''&&(!code(raw)||st.fold(raw)!==st.fold(brand)))
      return {reason:'商品品牌与整理品牌未能核对'};
    if(cell('款号归类')!=='款号'||code(cell('款号键或独立商品id'))!==style)
      return {reason:'款号归类或款号键与原款号不一致'};
    const refs=[cell('旧原款号'),cell('新原款号')].filter(v=>v!==''&&v!=null);
    if(!refs.length||refs.some(s=>code(s)!==style))return {reason:'新旧原款号缺失或不一致'};
  }
  return {style};
}

export function inspectStyleSheet(part){
  if(part.locked)return;
  const found=[];
  for(const [h,header] of part.data.slice(0,12).entries()){
    const fields=header.c.map(st.fold),styleAt=fields.flatMap((s,i)=>plain.has(s)?[i]:[]);
    const combined=consolidated.every(k=>fields.includes(k));
    const pictures=header.c.flatMap((s,i)=>pictureTitle(s)?[i]:[]);
    const archiveOnly=!combined&&!styleAt.length&&unverified.every(k=>fields.includes(k));
    if(!pictures.length||!combined&&!archiveOnly&&styleAt.length!==1)continue;
    const other=fields.filter((s,i)=>s&&!pictures.includes(i)&&!customerStyle(s));
    if(!combined&&!archiveOnly&&other.some(s=>!plain.has(s)&&!allowed.has(s)))continue;
    if((combined||archiveOnly)&&(styleAt.length||fields.some(k=>/sku|^单品编码$|^规格编码$/i.test(k))))continue;
    if(sensitiveHeader(other)||other.some(k=>/买家|客户|会员|工号|收货|私人|联系方式/.test(k)))continue;
    if(other.some(k=>fields.indexOf(k)!==fields.lastIndexOf(k))||part.lastMergeRow>=header.n)continue;
    found.push({h,header,fields,combined,pictures,archiveOnly,styleAt:combined||archiveOnly?fields.indexOf('货号/款号'):styleAt[0]});
  }
  if(found.length!==1)return;
  const {h,header,fields,combined,pictures,styleAt,archiveOnly}=found[0],rows=part.data.slice(h+1);
  if(!rows.length||rows.length>20000)return;
  const positions=new Set([styleAt,...pictures]);
  if(combined)for(const k of ['旧原款号','新原款号','款号归类','款号键或独立商品id'])positions.add(fields.indexOf(k));
  const mapping=[...positions].sort((a,b)=>a-b).map(i=>({
    col:colText(i+(part.offset||0)),name:st.safeLabel(header.c[i])||pictureTitle(header.c[i])||'编号核对',
    field:i===styleAt?(archiveOnly?'编号待核':'款号'):pictures.includes(i)?'图片引用':'编号核对'
  }));
  // 原始商品导出可核对图片位置。货号与款号混用时只返回位置、计数和原因，不跨品牌建款或下载。
  if(archiveOnly){
    let confirmStyle=true,reason='「货号/款号」尚未确认是整款编号，请使用含明确款号的商品主表。';
    try{brandScope(part,h)}catch{confirmStyle=false;reason='品牌不一致且「货号/款号」含义待核，请按品牌分开，使用有明确款号的商品主表。'}
    const styleRows=rows.map(r=>({ref:'表 '+part.sheet+' · 原行 '+r.n,reason}));
    return {styleRows,view:{sheet:part.sheet,header:header.n,title:'图片位置核对',table:'ERP-STYLES',
      mapping,count:rows.length,archiveOnly:true,confirmStyle,basis:reason}};
  }
  let brand={};
  try{
    if(!combined)brand=brandScope(part,h);
    else{
      const one=singleBrand();
      for(const r of rows){
        if(r.c.length!==fields.length)continue;
        const v=code(r.c[fields.indexOf('整理品牌')]);
        if(v){one(v,'');brand.brandName=v}
      }
      check(brand.brandName,'整理品牌缺失');
    }
  }catch{return {view:{sheet:part.sheet,why:'无法确认同一品牌，请按品牌分开导入。',count:0}}}
  const styleRows=rows.map(r=>({ref:'表 '+part.sheet+' · 原行 '+r.n,...rowCheck(r,header,fields,styleAt,combined)}));
  return {...brand,styleRows,view:{sheet:part.sheet,header:header.n,title:'款式图片表',table:'ERP-STYLES',mapping,
    count:rows.length,hasBrand:!!(brand.brandName||brand.brandCode||brand.brandId),
    basis:combined?'按原款号、款号键和品牌核对，仅整理整款图片。':'按明确的款号整理整款图片。没有单独 SKU，不推断颜色和尺码。'}};
}
export function reviewStyleSheet(file,choice,clock){
  const rows=[],origin=[],held=[],styles=new Set();
  for(const [i,r] of choice.styleRows.entries()){
    const pos={序号:i+1,来源位置:r.ref};
    if(r.reason)held.push({...pos,原因:r.reason});
    else{rows.push({款号:r.style});styles.add(r.style);origin.push(pos)}
  }
  return {rows,origin,held,run:{version:db.version,scope:file.scope,source:file.provider,report:'ERP-STYLES',mode:'local',
    readAt:new Date(clock()).toISOString(),read:choice.styleRows.length,kept:rows.length,held:held.length,styleCount:styles.size,
    status:held.length?'待核对':'待业务抽查',usage:'仅用于整款图片核对，不作为 SKU 商品档案或 AI 使用授权',
    sha256:digest(Buffer.from(JSON.stringify(choice.styleRows)))}};
}
