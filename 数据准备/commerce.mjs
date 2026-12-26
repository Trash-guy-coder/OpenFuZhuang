// 只查本人指定的商品编号或已确认时段的商品档案，不访问订单和买家资料。
import {createHash,createHmac} from 'node:crypto';
import {form,request,check,required,asText} from './transport.mjs';
const concat=o=>Object.keys(o).sort().map(k=>k+o[k]).join('');
const md5=s=>createHash('md5').update(s,'utf8').digest('hex');
// 聚水潭开放平台规定的签名方式。仅对实际发送的非空字段签名。
export const jstSign=(params,secret)=>md5(secret+concat(Object.fromEntries(
  Object.entries(params).filter(([k,v])=>k!=='sign'&&v!=null&&v!==''))));
export function queryJst(query,env,fetcher,clock){
  const p={app_key:env.JST_APP_KEY,access_token:env.JST_ACCESS_TOKEN,timestamp:String(Math.floor(clock()/1000)),
    charset:'utf-8',version:'2',biz:JSON.stringify(query)};
  p.sign=jstSign(p,env.JST_APP_SECRET);
  return form(fetcher,'https://openapi.jushuitan.com/open/sku/query',p);
}
const mac=(algorithm,key,s)=>createHmac(algorithm,key).update(s,'utf8').digest('hex');
export const wdtSign=(p,key)=>md5(Object.keys(p).sort().map(k=>{
  const v=String(p[k]);
  return String(Buffer.byteLength(k)).padStart(2,'0')+'-'+k+':'+String(Buffer.byteLength(v)).padStart(4,'0')+'-'+v;
}).join(';')+key);
const shanghai=ms=>new Date(ms+28800000).toISOString().slice(0,19).replace('T',' ');
const code0=v=>v===0||v==='0';
function scalar(v){
  check(v===undefined||v===null||typeof v==='string'||typeof v==='number'&&Number.isSafeInteger(v),'商品接口返回了不支持的编号或规格。');
  return asText(v);
}
function sku(style,id,raw='',color='',size='') {
  return {values:{款号:scalar(style),SKU编码:scalar(id),颜色:scalar(color),尺码:scalar(size)},spec:scalar(raw)};
}
function channel(company,shop,product,id,code,spec){
  return {values:{平台:company,店铺:shop,商品ID:scalar(product),平台SKU:scalar(id),商家编码:scalar(code),规格原文:scalar(spec)}};
}
export const ambiguousSpec='原规格中同一属性出现多个值';
const specBlank=/[\u200b-\u200f\u2060\ufeff]|^(?:--?|无|空|空白|未填写|null|undefined|n\/a|合计|总计|汇总|小计|总合计|subtotal|total)$/i;
// 纯规格解析：仅认明确写出属性名称的色码，未标注的“黑/M”不猜测。
export function parseNamedSpec(spec){
  if(typeof spec!=='string'||!spec.trim())return {group:[],pairs:[],duplicate:false,complete:false};
  const group=spec.replace(/[：＝]/g,c=>c==='：'?':':'=')
    .replace(/(?:^|[;；|｜,，])\s*\d+:\d+:(?=(?:颜色(?:分类)?|尺码|尺寸)\s*:)/g,';')
    .split(/[;；,，|｜\r\n]+|\s*\/\s*(?=(?:颜色(?:分类)?|尺码|尺寸|colou?r|size)\s*[:=])|\s+(?=(?:颜色(?:分类)?|尺码|尺寸|colou?r|size)\s*[:=])/i)
    .map(x=>x.trim()).filter(Boolean);
  const pairs=[];
  for(const term of group){
    const m=/^(颜色分类|颜色|尺码|尺寸|colou?r|size)\s*[:=]\s*([^:=;；,，|｜\r\n]+)$/i.exec(term);
    if(m)pairs.push([/^(?:颜色|colou?r)/i.test(m[1])?'颜色':'尺码',m[2].trim()]);
  }
  const duplicate=new Set(pairs.map(t=>t[0])).size!==pairs.length;
  const complete=group.length===2&&pairs.length===2&&!duplicate&&pairs[0][0]!==pairs[1][0];
  return {group,pairs,duplicate,complete};
}
export function resolveSpec(item,map){
  const v=item.values,match=map&&Object.hasOwn(map,v.SKU编码)?map[v.SKU编码]:null;
  if(match){
    check(match.原规格===item.spec&&(!v.颜色||v.颜色===match.颜色)&&(!v.尺码||v.尺码===match.尺码),'规格或色码发生变化，停止沿用旧对照。');
    v.颜色=match.颜色;v.尺码=match.尺码;
  } else {
    const {pairs,duplicate,complete}=parseNamedSpec(item.spec);
    if(pairs.some(([k,val])=>v[k]&&v[k]!==val))item.specConflict=true;
    if(duplicate){
      item.specConflict=true;
      item.review=(item.review||[]).concat(ambiguousSpec);
    }
    if(complete&&!item.specConflict&&pairs.every(([,val])=>val&&!specBlank.test(val))){
      for(const [k,val] of pairs)v[k]=val;
    }
  }
  return item;
}
function productApi(env,fetcher,clock){
  const unix=()=>String(Math.floor(clock()/1000));
  return {
    jst:query=>queryJst(query,env,fetcher,clock),
    wdt(query){
      const p={appkey:env.WDT_APP_KEY,sid:env.WDT_SID,timestamp:unix(),...query};
      p.sign=wdtSign(p,env.WDT_APP_SECRET);
      return form(fetcher,'https://api.wangdian.cn/openapi2/goods_query.php',p);
    },
    km(method,query){
      const p={appKey:env.KM_APP_KEY,session:env.KM_SESSION,method,version:'1.0',format:'json',
        timestamp:shanghai(clock()),sign_method:'hmac-sha256',...query,whetherReturnPurchase:'0'};
      p.sign=mac('sha256',env.KM_APP_SECRET,concat(p)).toUpperCase();
      return form(fetcher,'https://gw.superboss.cc/router',p);
    }
  };
}
// 同一授权范围共用核对状态。品牌名称和品牌编号仅在内存中比较，不写入导出文件。
export function singleBrand(){
  const brands=new Set(),codes=new Set();
  return (name,id)=>{
    const v=scalar(name),k=scalar(id);
    if(v)brands.add(v);
    if(k)codes.add(k);
    check(brands.size<=1&&codes.size<=1,'所选商品涉及多个品牌，已停止导出。请按单个品牌选取编号。');
  };
}
function selectedApi(vendor,env,fetcher,clock,jstQuery){
  if(vendor.id==='jst'&&typeof jstQuery==='function')return {jst:jstQuery};
  required(env,vendor.env);
  return productApi(env,fetcher,clock);
}
export async function commerce(db,config,env,fetcher,clock=Date.now,brand=singleBrand(),jstQuery) {
  const {source,ids,shop}=config,rows=[];
  const vendor=db.connectors.find(x=>x.id===source);
  const api=selectedApi(vendor,env,fetcher,clock,jstQuery);
  const unix=()=>String(Math.floor(clock()/1000));
  if(source==='jst'){
    const res=await api.jst({page_index:1,page_size:100,sku_ids:ids.join(',')});
    const d=res?.data;
    check(code0(res?.code)&&Array.isArray(d?.datas)&&d.has_next===false&&Number(d.data_count)===d.datas.length,'聚水潭未返回完整的指定商品。');
    for(const r of d.datas){
      check(ids.includes(scalar(r.sku_id)),'聚水潭返回了未指定的 SKU。');
      brand(r.brand);
      rows.push(sku(r.i_id,r.sku_id,r.properties_value,r.color,r.size));
    }
    check(ids.every(id=>rows.some(x=>x.values.SKU编码===id)),'聚水潭未返回所有指定 SKU，请核对权限与编码。');
  } else {
    for(const id of ids){
      const count=rows.length;
      if(source==='km'){
        const r=await api.km('erp.item.sku.list.get',{outerId:id});
        check(r?.success===true&&Array.isArray(r.itemSkus),'快麦未返回商品规格列表。');
        for(const x of r.itemSkus){
          check(x.itemOuterId==null||scalar(x.itemOuterId)===id,'快麦返回的主商品编码与选择不一致。');
          brand(x.brand);
          rows.push(sku(id,x.skuOuterId,x.propertiesName));
        }
      } else if(source==='wdt'){
        const r=await api.wdt({goods_no:id,page_no:'0',page_size:'40'});
        check(code0(r?.code)&&Array.isArray(r.goods_list)&&Number(r.total_count)===r.goods_list.length,'旺店通货品档案不完整。');
        for(const g of r.goods_list){
          check(scalar(g.goods_no)===id&&Array.isArray(g.spec_list),'旺店通货品编号或规格范围不符。');
          brand(g.brand_name,g.brand_no||g.brand_id);
          for(const s of g.spec_list)rows.push(sku(id,s.spec_no,s.spec_name));
        }
      } else if(source==='taobao'){
        const p={app_key:env.TOP_APP_KEY,session:env.TOP_SESSION,method:'taobao.item.skus.get',format:'json',v:'2.0',
          sign_method:'hmac',timestamp:shanghai(clock()),num_iids:id,fields:'num_iid,sku_id,outer_id,properties_name'};
        p.sign=mac('md5',env.TOP_APP_SECRET,concat(p)).toUpperCase();
        const r=await form(fetcher,'https://eco.taobao.com/router/rest',p);
        const records=r?.item_skus_get_response?.skus?.sku;
        check(!r?.error_response&&Array.isArray(records),'淘宝开放平台未返回 SKU 列表。');
        for(const x of records){
          check(scalar(x.num_iid)===id,'淘系商品编号与请求不符。');
          rows.push(channel('淘宝天猫',shop,id,x.sku_id,x.outer_id,x.properties_name));
        }
      } else if(source==='douyin'){
        const secret=env.DOU_APP_SECRET;
        const p={app_key:env.DOU_APP_KEY,method:'sku.detail',param_json:'{"sku_id":'+id+'}',timestamp:shanghai(clock()),v:'2'};
        const sign=mac('sha256',secret,secret+concat(p)+secret);
        const params=new URLSearchParams({...p,access_token:env.DOU_ACCESS_TOKEN,sign_method:'hmac-sha256',sign});
        const r=await request(fetcher,'https://openapi-fxg.jinritemai.com/sku/detail?'+params,{method:'GET'});
        const x=r?.data;
        check((r?.code===10000||r?.code==='10000')&&scalar(x?.id)===id,'抖店未返回指定 SKU 的有效详情。');
        const spec=[x.spec_detail_name1,x.spec_detail_name2,x.spec_detail_name3].map(scalar).filter(Boolean).join(' / ');
        rows.push(channel('抖店',shop,x.product_id,id,x.code,spec));
      }
      check(rows.length>count&&rows.length<=20000,'有指定编号未返回记录或超出本批限制。');
    }
  }
  return vendor.kind==='ERP'?rows.map(r=>resolveSpec(r,config.specMap)):rows;
}

// 只在本人核对时段后分页读取，所有页使用同一截止秒。总数、主键或分页状态变化时不交付。
const partial='无法核实商品分页或总数。未导出，请缩短时段或按编号选取。';
const over='本批超过 2 万条商品或规格，请缩短时段或改按编号导出。';
const integer=v=>/^(0|[1-9]\d*)$/.test(String(v))&&Number.isSafeInteger(Number(v));
async function productPage(api,source,from,to,index,limit,total){
  let data,count,next;
  if(source==='jst'){
    const r=await api.jst({modified_begin:from,modified_end:to,page_index:index+1,page_size:limit});
    const d=r?.data;
    check(code0(r?.code)&&d&&typeof d.has_next==='boolean'&&
      (d.page_index===undefined||Number(d.page_index)===index+1),'聚水潭未返回商品页，请核对商品查询权限。');
    data=d.datas;count=d.data_count;next=d.has_next;
  }else if(source==='wdt'){
    const r=await api.wdt({start_time:from,end_time:to,page_no:String(index),page_size:String(limit),deleted:'0'});
    check(code0(r?.code),'旺店通未返回货品页，请核对货品档案权限。');
    data=r.goods_list;count=index&&r.total_count==null?total:r.total_count;
  }else{
    const r=await api.km('item.list.query',{startModified:from,endModified:to,activeStatus:'1',type:'7',
      pageNo:String(index+1),pageSize:String(limit),orderBy:'modified:desc'});
    check(r?.success===true,'快麦未返回商品页，请开通「查询商品列表」，或按主商品商家编码选取。');
    data=r.items;count=r.total;
  }
  check(integer(count)&&Array.isArray(data)&&data.length<=limit,partial);
  return {data,count:Number(count),next};
}
export async function commercePeriod(db,config,{env,fetcher,clock=Date.now,signal,progress=()=>{},jstQuery}){
  const {source,period:{from,to}}=config;
  const parse=v=>Date.parse(v.replace(' ','T')+'+08:00');
  const first=parse(from),last=parse(to);
  check(['jst','wdt','km'].includes(source)&&Number.isFinite(first)&&Number.isFinite(last)&&last<=clock()&&
    last>=first&&last-first<7*86400000&&shanghai(first)===from&&shanghai(last)===to,'按本机北京时间选择最近七天内的商品时段。');
  const api=selectedApi(db.connectors.find(v=>v.id===source),env,fetcher,clock,jstQuery),rows=[],ids=new Set(),brand=singleBrand();
  const limit=100;
  let total,index=0,seen=0,excluded=0;
  function append(record){
    check(rows.length<20000,over);
    rows.push(resolveSpec(record));
  }
  do{
    signal.throwIfAborted();
    const {data,count,next}=await productPage(api,source,from,to,index,limit,total);
    signal.throwIfAborted();
    if(index===0)total=count;
    check(total<=20000,over);
    check(total===count&&data.length===Math.min(limit,total-seen)&&
      (next===undefined||next===(seen+data.length<total)),partial);
    for(const g of data){
      const id=scalar(source==='jst'?g.autoid??g.sku_id:source==='wdt'?g.goods_id??g.goods_no:g.sysItemId??g.outerId);
      check(id&&!ids.has(id),partial);ids.add(id);
      if(typeof g.modified==='string'&&/^\d{4}-\d\d-\d\d[ T]?\d\d:\d\d:\d\d$/.test(g.modified)){
        const modified=g.modified.slice(0,10)+' '+g.modified.slice(-8);
        check(modified>=from&&modified<=to,'平台返回的修改时间超出本次选择，未导出。');
      }
      if(source==='jst'){
        if(g.enabled!=null&&Number(g.enabled)!==1||g.item_type&&g.item_type!=='成品'){excluded++;continue}
        brand(g.brand);
        append(sku(g.i_id,g.sku_id,g.properties_value,g.color,g.size));
      }else if(source==='wdt'){
        if(g.goods_type!=null&&Number(g.goods_type)!==1||Number(g.deleted)>0){excluded++;continue}
        brand(g.brand_name,g.brand_no||g.brand_id);
        check(Array.isArray(g.spec_list),partial);
        if(!g.spec_list.length)append(sku(g.goods_no,''));
        for(const s of g.spec_list)append(sku(g.goods_no,s.spec_no,s.spec_name));
      }else{
        if(g.type!=null&&Number(g.type)!==0||Number(g.typeTag)>0||Number(g.isVirtual)===1||
          g.activeStatus!=null&&Number(g.activeStatus)!==1){excluded++;continue}
        brand(g.brand);
        const specs=g.skus??g.items;
        check(Array.isArray(specs)||Number(g.isSkuItem)===0,partial);
        if(!specs?.length)append(sku(g.outerId,''));
        for(const s of specs||[]){
          check(g.sysItemId==null||s.sysItemId==null||scalar(g.sysItemId)===scalar(s.sysItemId),partial);
          brand(s.brand);
          append(sku(g.outerId,s.skuOuterId,s.propertiesName));
        }
      }
    }
    seen+=data.length;index++;progress(seen,total);
  }while(seen<total);
  check(seen===total&&ids.size===total,partial);
  return {rows,range:{from,to,total,pages:index,excluded}};
}
