// 只提取本次指定的编号列。空白和重复分别计数，多个候选表由本人选择。
import {studio as st} from '../工作台/node.mjs';
import {validate} from './collect.mjs';
import {check,IntakeError} from './transport.mjs';
import {acceptWorkbook,fileHint} from './local-workbook.mjs';
import {erpVendor} from './erp-authorization.mjs';
import {batchSuffix,key} from './prep-model.mjs';

const mixed='这张清单含多个品牌，请按品牌分别选择。';
const malformed='编号中含公式、敏感信息、无效字符或精度不明的数字。请使用原始文本编号。';
export function periodScope(source,days,clock){
  erpVendor(source);
  check(days===1||days===7,'请选择今天或近 7 天。');
  const day=86400000,end=clock()+8*3600000,start=Math.floor(end/day)*day-(days-1)*day;
  const format=ms=>new Date(ms).toISOString().slice(0,19).replace('T',' ');
  const period={from:format(start),to:format(end)};
  return {source,scope:'ERP_'+batchSuffix(),period,view:{id:key(),period,label:days===1?'今天':'近 7 天'}};
}
export function scopeOf(source,values,label){
  const vendor=erpVendor(source),unique=new Set(),headings=new Set(vendor.headers.map(st.fold));
  let blanks=0,repeated=0;
  for(const value of values){
    if(value==null||value===''){blanks++;continue}
    check(typeof value==='string'||typeof value==='number'&&Number.isSafeInteger(value)&&value>=0&&value<1e15,malformed);
    const id=String(value).trim();
    if(!id){blanks++;continue}
    check(!headings.has(st.fold(id)),'编号里还有表头，请删掉重复表头再导出。');
    check(!/^(?:[-+=@]|\d+(?:\.\d+)?[Ee][+-]?\d+$|\d+\.0+$)|(?:password|cookie|bearer|api[_-]?key|authorization)/i.test(id)&&
      (source!=='wdt'||id.length<=40),malformed);
    if(unique.has(id))repeated++;
    unique.add(id);
    check(unique.size<=500,'一批最多 500 个不同的'+vendor.input+'，请按品牌或波段拆分。');
  }
  const ids=[...unique],scope='ERP_'+batchSuffix();
  check(ids.length,'没有找到可读取的'+vendor.input+'。请换一份有明确编号的资料。');
  try{
    for(let i=0;i<ids.length;i+=20)validate({scope,report:'B02',source,ids:ids.slice(i,i+20)});
  }catch{throw new IntakeError(malformed)}
  return {source,scope,ids,view:{id:key(),label,count:ids.length,blanks,repeated,sample:ids.slice(0,4)}};
}
export async function fileScopes(source,ext,bytes){
  const v=erpVendor(source);
  check(acceptWorkbook(ext,bytes),fileHint);
  let parts;
  try{parts=await st.loadBatch([{name:'编号清单.'+ext,blob:new Blob([bytes])}])}
  catch{throw new IntakeError('未识别出商品编号清单。请保留表头和明细，选择可见工作表。')}
  const scopes=[],aliases=v.headers.map(st.fold);
  for(const p of parts){
    const candidates=[];
    for(let h=0;h<Math.min(12,p.data.length-1);h++){
      const titles=p.data[h].c.map(st.fold);
      const cols=titles.flatMap((s,i)=>aliases.includes(s)?[i]:[]);
      if(!cols.length)continue;
      candidates.push({h,titles,cols});
    }
    if(!candidates.length)continue;
    check(candidates.length===1,'第 '+p.sheet+' 张表有多行编号表头，请保留一行。');
    const {h,titles,cols}=candidates[0],data=p.data.slice(h+1);
    for(const [i,name] of titles.entries())if(/^(品牌|品牌名|品牌名称|品牌代号|品牌编码|brand|brandname|brandcode)$/.test(name)){
      const brands=new Set(data.map(r=>r.c[i]).filter(x=>x!==''&&x!=null));
      check(brands.size<=1&&![...brands].some(x=>typeof x==='object'),mixed);
    }
    for(const col of cols){
      const values=data.map(r=>r.c[col]);
      if(!values.some(x=>x!==''&&x!=null))continue;
      const label='表 '+p.sheet+' · 第 '+(col+1+(p.offset||0))+' 列 · '+v.headers[aliases.indexOf(titles[col])];
      scopes.push(scopeOf(source,values,label));
      check(scopes.length<=64,'符合的编号列过多，请仅保留本批编号。');
    }
  }
  check(scopes.length,'未找到'+v.input+'列。可用表头有「'+v.headers.join('」「')+'」。');
  return scopes;
}
