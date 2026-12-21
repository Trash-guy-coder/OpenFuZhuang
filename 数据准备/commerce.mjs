// 只查指定的商品编号。使用平台约定的请求签名，不访问订单和买家资料。
import {createHash,createHmac} from 'node:crypto';
import {form,request,check,required,asText} from './transport.mjs';
const concat=o=>Object.keys(o).sort().map(k=>k+o[k]).join('');
const md5=s=>createHash('md5').update(s,'utf8').digest('hex');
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
function resolveSpec(item,map){
  const v=item.values,match=map&&Object.hasOwn(map,v.SKU编码)?map[v.SKU编码]:null;
  if(match){
    check(match.原规格===item.spec&&(!v.颜色||v.颜色===match.颜色)&&(!v.尺码||v.尺码===match.尺码),'规格或色码发生变化，停止沿用旧对照。');
    v.颜色=match.颜色;v.尺码=match.尺码;
  } else {
    // 只认明确写出属性名称的规格。没有标签的“黑/M”留给原表核对。
    const parts=item.spec.split(/[;；]/).map(x=>x.trim()).filter(Boolean);
    const labels=parts.map(x=>/^(颜色|颜色分类|尺码|尺寸)[:：]([^:：;；]+)$/.exec(x));
    if(labels.length===2&&labels.every(Boolean)){
      const c=labels.find(x=>x[1].startsWith('颜色')),s=labels.find(x=>x[1].startsWith('尺'));
      if(c&&s&&(!v.颜色||v.颜色===c[2].trim())&&(!v.尺码||v.尺码===s[2].trim())){
        v.颜色=c[2].trim();v.尺码=s[2].trim();
      }
    }
  }
  return item;
}
export async function commerce(db,config,env,fetcher,clock=Date.now) {
  const {source,ids,shop}=config,rows=[];
  const vendor=db.connectors.find(x=>x.id===source);
  required(env,vendor.env);
  const unix=()=>String(Math.floor(clock()/1000));
  if(source==='jst'){
    const p={app_key:env.JST_APP_KEY,access_token:env.JST_ACCESS_TOKEN,timestamp:unix(),charset:'utf-8',version:'2',
      biz:JSON.stringify({page_index:1,page_size:100,sku_ids:ids.join(',')})};
    p.sign=md5(env.JST_APP_SECRET+concat(p));
    const res=await form(fetcher,'https://openapi.jushuitan.com/open/sku/query',p);
    const d=res?.data;
    check(code0(res?.code)&&Array.isArray(d?.datas)&&d.has_next===false&&Number(d.data_count)===d.datas.length,'聚水潭未返回完整的指定商品。');
    for(const r of d.datas){
      check(ids.includes(scalar(r.sku_id)),'聚水潭返回了未指定的 SKU。');
      rows.push(sku(r.i_id,r.sku_id,r.properties_value,r.color,r.size));
    }
    check(ids.every(id=>rows.some(x=>x.values.SKU编码===id)),'聚水潭未返回所有指定 SKU，请核对权限与编码。');
  } else {
    for(const id of ids){
      const count=rows.length;
      if(source==='km'){
        const p={appKey:env.KM_APP_KEY,session:env.KM_SESSION,method:'erp.item.sku.list.get',version:'1.0',format:'json',
          timestamp:shanghai(clock()),sign_method:'hmac-sha256',outerId:id,whetherReturnPurchase:'0'};
        p.sign=mac('sha256',env.KM_APP_SECRET,concat(p)).toUpperCase();
        const r=await form(fetcher,'https://gw.superboss.cc/router',p);
        check(r?.success===true&&Array.isArray(r.itemSkus),'快麦未返回商品规格列表。');
        for(const x of r.itemSkus)rows.push(sku(id,x.skuOuterId,x.propertiesName));
      } else if(source==='wdt'){
        const p={appkey:env.WDT_APP_KEY,sid:env.WDT_SID,timestamp:unix(),goods_no:id,page_no:'0',page_size:'40'};
        p.sign=wdtSign(p,env.WDT_APP_SECRET);
        const r=await form(fetcher,'https://api.wangdian.cn/openapi2/goods_query.php',p);
        check(code0(r?.code)&&Array.isArray(r.goods_list)&&Number(r.total_count)===r.goods_list.length,'旺店通货品档案不完整。');
        for(const g of r.goods_list){
          check(scalar(g.goods_no)===id&&Array.isArray(g.spec_list),'旺店通货品编号或规格范围不符。');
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
