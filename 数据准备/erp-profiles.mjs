// 三种 ERP 的本机导出字段。只转换列名，款号、SKU 和单元格正文不做模糊匹配。
import {studio as st} from '../工作台/node.mjs';
import {check,IntakeError} from './transport.mjs';
import {singleBrand} from './commerce.mjs';

import {erpSales,erpNames,isPriority} from './report-sources.mjs';
export {erpSales,erpNames,isPriority};
export const qtyFields=['发货总量','赠品数量','退货量','当前退货量','退款件数','销售件数','净销售件数','支付件数','成交件数',
  '销售数量','净销售数量','退款数量','当前退款量','换货量','当前换货量','未付款量'];
export const salesFields=['店铺','业务日','SKU编码','仓代号','款号','单位',...qtyFields,
  '发货金额','销售金额','净销售金额','退货金额','退款金额','支付金额','成交金额','换货金额','统计时库存量','币种'];
export const salesGuide={name:'单品销售汇总',fields:'店铺、业务日、SKU 编码和至少一列数量。发货、销售、退款、退货分列保留。'};
export const exportHints={
  jst:{B02:'款式编码、商品编码和颜色规格。也支持单独的颜色、尺码列。',M01:'商品编码、主仓实际库存。可用数、订单占有数和虚拟库存分列保留。'},
  wdt:{B02:'货品编号、商家编码和规格名称。规格码不能代替商家编码。',M01:'商家编码、实物库存量。可发库存量和锁定量分开核对。',
    [erpSales]:'店铺、发货日期、商家编码和发货总量。赠品、退货、当前退货分别保留。'},
  km:{B02:'主商品商家编码、规格商家编码和销售属性。也支持单独的颜色、尺码列。',M01:'规格商家编码、实际总库存。锁定、实际可用和次品数齐全时自动对账。'},
  jackyun:{B02:'货品编号、规格编号和规格名称。也可用款式编号、规格编码及独立色码列。',M01:'规格编号、实际库存数量。可用数量和锁定数量分别保留。'},
  wanliniu:{B02:'商品编码、规格编码和商品规格，或款式编码、规格商家编码及独立色码列。',M01:'规格编码、实物库存或库存数量。可用库存单列核对。'},
  wdgj:{B02:'货品编号、单品编码和货品规格。条码和附加码都不能单独作为 SKU。',M01:'单品编码、实际库存或现有库存。单独的附加码请先核实。'},
  guanyi:{B02:'商品代码、规格代码和规格名称。也支持明确的款号和独立色码列。',M01:'规格代码、库存数。可销售数和订单占用数分别保留。'}
};
const sharedLocal={
  店铺:['店铺代码','shopCode','shop_code'],仓代号:['仓库代码','warehouse_code','warehouseCode'],
  单位:['基本单位','计量单位名称','单位名称','unit_name','unitName'],
  业务日:['销售业务日期','销售统计日期','sales_date','saleDate','salesDate'],
  快照时间:['库存日期时间','库存快照时点','snapshot_time','snapshotTime'],
  库存量:['实际库存数量','实际库存数','实物库存数量','实存数量'],
  已锁量:['锁定数','锁定库存','锁定库存数量','库存锁定数'],
  账面可用量:['可用库存数','可用库存量','可用库存数量'],可售量:['可销售库存','可销售库存量','可销售数量','可销售数','可销数'],
  原规格:['货品规格','商品规格名称','规格名','规格描述','规格值','sku_name','skuName'],
  销售数量:['sale_qty','sales_qty','salesQty'],退货量:['return_qty','returnQty'],
  销售金额:['sales_amount','salesAmount'],退货金额:['return_amount','returnAmount']
};
function localFields(extra){
  const fields={...sharedLocal};
  for(const [k,v] of Object.entries(extra))fields[k]=[...fields[k]||[],...v];
  return fields;
}
const fields={
  jst:{
    款号:['款式编码','款式编号','i_id'],SKU编码:['商品编码','sku_id'],原规格:['颜色规格','颜色及规格','properties_value'],
    货主代号:['货主公司编号'],仓代号:['分仓编号','分仓公司编号','wms_co_id'],
    库存量:['主仓实际库存','主仓实际库存数','实际库存数'],已锁量:['库存锁定数','锁定库存数','lock_qty'],
    次品库存量:['次品库存','defective_qty'],订单占有数:['order_lock'],虚拟库存:['虚拟库存数','virtual_qty'],
    店铺:['shop_id'],平台商品ID:['店铺商品ID','shop_item_id'],平台SKU:['店铺SKU ID'],
    平台商家列:['商品编码','sku_id']
  },
  wdt:{
    款号:['货品编号','goods_no'],SKU编码:['商家编码','单品商家编码','spec_no'],原规格:['规格名称','spec_name'],
    仓代号:['warehouse_no'],库存量:['stock_num','实际库存量'],已锁量:['lock_num'],
    可售量:['可发库存量','可发库存','可发量'],单位:['基本单位','单位名称','unit_name'],
    店铺:['shop_no'],发货日期:['consign_date'],退货量:['return_num'],当前退货量:['cur_return_num'],
    赠品数量:['gift_num'],退货金额:['return_amount'],退款金额:['refund_amount','退款总金额'],退款数量:['退款量','refund_num'],
    当前退款量:['cur_refund_num'],换货量:['swap_num'],当前换货量:['cur_swap_num'],未付款量:['unpay_num'],
    换货金额:['swap_amount'],统计时库存量:[],
    平台商家列:['商家编码','单品商家编码','spec_no'],平台SKU:['平台规格ID','平台规格编号(ID)']
  },
  km:{
    款号:['主商品商家编码','主商品编号','主商家编码','平台商家编码','平台商家编码(主商家编码)','outerId','itemOuterId'],
    SKU编码:['规格商家编码','SKU商家编码','平台规格商家编码','skuOuterId'],
    原规格:['销售属性','规格属性','规格真正的属性','propertiesName'],
    仓代号:['warehouseCode'],库存量:['实际总库存','totalAvailableStockSum'],已锁量:['实际锁定数','totalLockStock'],
    账面可用量:['实际可用数','totalAvailableStock'],次品库存量:['次品数','totalDefectiveStock'],
    平台商家列:['规格商家编码','SKU商家编码','平台规格商家编码','skuOuterId']
  },
  jackyun:localFields({
    款号:['款式编码','款式编号','货品编号','货品编码','goodsNo','goods_no'],
    SKU编码:['规格编码','规格编号','货品规格编号','规格商家编码','规格SKU编码','specNo','goodsSpecNo','goodsSpecCode'],
    原规格:['货品规格名称','specName','goodsSpecName'],仓代号:['仓库编号','warehouseNo'],
    库存量:['账面实物数量','实际库存量'],平台商家列:['规格编码','规格编号','货品规格编号','specNo','goodsSpecNo']
  }),
  wanliniu:localFields({
    款号:['款式编码','款式编号','商品编码','商品主编码','itemCode','item_code'],
    SKU编码:['规格编码','规格商家编码','SKU商家编码','商品规格编码','规格SKU编码'],
    原规格:['规格属性值','sku_properties'],仓代号:['库房编号','库房编码','storage_code','storageCode'],
    库存量:['现有库存数量','实物数','实际库存量'],平台商家列:['规格编码','商品规格编码','skuCode','sku_code']
  }),
  wdgj:localFields({
    款号:['款式编码','款式编号','货品编号','货品编码'],SKU编码:['规格编码','单品编码','商家SKU编号','货品规格编码','规格SKU编码'],
    原规格:['规格型号','规格属性名'],库存量:['现有库存','现有库存量','实际库存量'],
    平台商家列:['单品编码','货品规格编码','规格编码']
  }),
  guanyi:localFields({
    款号:['款式编码','款式编号','商品代码','商品编码','item_code','itemCode'],
    SKU编码:['规格代码','规格编码','商品规格代码','规格SKU编码'],原规格:['规格说明'],
    库存量:['库存数','库存件数','实存数','实际库存量'],订单占有数:['订单占用数','订单占用量','订单占用数量'],
    平台商家列:['规格代码','规格编码','商品规格代码','sku_code','skuCode']
  })
};
const common={
  款号:[...st.catalog.B02.aliases.款号,'款式号','正式款号'],SKU编码:[...st.catalog.B02.aliases.SKU编码.filter(k=>k!=='skuouterid'),'单品SKU编码'],
  颜色:[...st.catalog.B02.aliases.颜色,'颜色分类','颜色名','颜色值','商品颜色','销售属性(颜色)'],
  尺码:[...st.catalog.B02.aliases.尺码,'尺码名','商品尺码','销售属性(尺码)'],
  原规格:['规格','规格名称','规格属性','颜色尺码','颜色/尺码','商品规格','SKU规格'],
  店铺:['店铺编码','店铺编号','店铺代号','店铺代码','店铺ID','店铺名称','店铺名','网店名称'],
  业务日:['日期','统计日期','统计日','数据日期','业务日期','销售日期','销售日'],
  发货日期:['发货日'],观察日:['数据截至日','统计截止日','观察日期'],
  货主代号:st.catalog.M01.aliases.货主代号,仓代号:st.catalog.M01.aliases.仓代号,
  快照时间:[...st.catalog.M01.aliases.快照时间,'库存截止时间','库存截至时间','库存时点','快照时点'],
  单位:st.catalog.M01.aliases.单位,
  库存量:[...st.catalog.M01.aliases.库存量.filter(k=>!['stock_num','totalavailablestocksum'].includes(k)),'实际库存量','实物库存数'],
  已锁量:st.catalog.M01.aliases.已锁量,账面可用量:st.catalog.M01.aliases.账面可用量,
  可售量:st.catalog.M01.aliases.可售量,次品库存量:st.catalog.M01.aliases.次品库存量,
  平台商家列:['商家编码','商家SKU编码','SKU商家编码','商家SKU编号','规格商家编码','商家SKU','商家货号(SKU)','outer_sku_id','sku_outer_id'],
  平台商品ID:['商品ID','宝贝ID','产品ID','平台商品ID','商品ID(平台)','product_id','item_id','商品编号(平台)'],
  平台SKU:['SKU ID','SKU_ID','平台SKU ID','销售属性ID(SKU)','子SKU ID','SKU编号(平台)'],
  发货总量:['发货数量','发货件数','发货量','发货总数量','发货总件数','实发件数'],
  销售件数:['商品销售件数'],净销售件数:['净售件数'],销售数量:['销售量','销量','商品销售数量'],净销售数量:['净售数量','净销量'],
  赠品数量:['赠品件数','赠品量'],退货量:['退货数量','退货件数'],退款件数:[],退款数量:[],
  支付件数:['商品支付件数'],成交件数:['商品成交件数','成交商品件数'],
  发货金额:['发货金额(元)','发货总金额','发货总金额(元)'],销售金额:['销售金额(元)','销售额','销售额(元)','商品销售金额'],
  净销售金额:['净销售额','净销售额(元)','净销售金额(元)','净销金额','净销金额(元)'],
  支付金额:['支付金额(元)','商品支付金额(元)','支付额','支付额(元)'],成交金额:['成交金额(元)','商品成交金额(元)','成交额','成交额(元)'],
  退货金额:['退货金额(元)','退货额','退货额(元)'],退款金额:['退款金额(元)','退款额','退款额(元)','退款总金额(元)'],
  币种:['币别','货币','货币代码','货币种类','currency','currency_code'],
  退货申请件数:['申请退货件数'],实退件数:['实际退货件数','实退数量'],
  调拨单号:st.catalog.W01.aliases.调拨单号,调出仓:st.catalog.W01.aliases.调出仓,
  调入仓:st.catalog.W01.aliases.调入仓,检验批:st.catalog.C03.aliases.检验批,
  品牌码:['品牌编码','品牌编号','品牌代号','品牌代码','brandCode','brand_no','brand_code'],
  品牌名:['品牌','品牌名称','brand','brand_name','brandName']
};
const keys=new Set([...Object.keys(common),...Object.values(fields).flatMap(v=>Object.keys(v))]);
const dicts=Object.fromEntries(Object.keys(erpNames).map(id=>[id,Object.fromEntries([...keys].map(k=>
  [k,new Set([k,...common[k]||[],...fields[id][k]||[]].map(st.fold))]))]));
dicts.jst.平台SKU.delete('sku_id');
// 只去掉表头中的版式字符和必填提示。数字前导零、中文全半角和大小写均留在原始编号内。
export function tidyHeader(v){
  if(typeof v!=='string'||v.length>100)return '';
  const s=v.replace(/[\r\n]+/g,' ').normalize('NFKC').trim()
    .replace(/^(?:\*+|\(必填\)|【必填】)\s*/,'').replace(/\s*(?:\*+|\(必填\)|【必填】|:)\s*$/,'');
  return st.safeLabel(s);
}
const keyOf=s=>st.fold(tidyHeader(s));
// 品牌编号和系统内部 ID 分别核对。它们常在同一张旺店通明细内出现，两个值可以不同。
export function brandScope(part,h){
  const titles=part.native?.titles||part.data[h].c;
  const cols=titles.flatMap((raw,i)=>{
    const key=st.fold(raw);
    if(/^(品牌|品牌名|品牌名称|brand|brandname|brand_name)$/.test(key))return [{i,field:'brandName'}];
    if(/^(品牌编号|品牌代号|品牌编码|品牌代码|brandcode|brand_no|brand_code)$/.test(key))return [{i,field:'brandCode'}];
    if(/^(品牌id|brand_id|brandid)$/.test(key))return [{i,field:'brandId'}];
    return [];
  });
  const context={brandName:'',brandCode:'',brandId:''},checkBrand=singleBrand(),internal=singleBrand();
  if(!cols.length)return context;
  for(const {c} of part.data.slice(h+1)){
    if(c.length!==titles.length+(part.native?.missing?.length||0))continue;
    for(const {i,field} of cols){
      if(c[i]==null||c[i]==='')continue;
      check(['string','number'].includes(typeof c[i]),'无法核实原表的品牌列。');
      const value=String(c[i]).trim();if(!value)continue;
      if(field==='brandName')checkBrand(value,'');
      else if(field==='brandCode')checkBrand('',value);
      else internal('',value);
      context[field]=value;
    }
  }
  return context;
}
const identifiers=['款号','SKU编码','颜色','尺码','原规格'];
export function nativeAliases(id){
  return Object.fromEntries(identifiers.map(k=>[k,new Set(dicts[id][k])]));
}
const units=['货主代号','仓代号','快照时间','单位'];
const stockFields=['库存量','可售量','账面可用量','已锁量','次品库存量'];
const dimensions=['店铺','仓代号','款号','SKU编码','单位'];
const policyReason='含组合装、套件或赠品标记 · 需核实单品关系';
const ambiguousSpec='原规格中同一属性出现多个值';
const invalidCode='编号为空值标记、汇总字样或含不可见字符';
export const goodsReasons={policyReason,ambiguousSpec,invalidCode};
const signatures={
  jst:[['款式编码','商品编码'],['i_id','sku_id'],['sku_id','properties_value'],['商品编码','主仓实际库存'],['商品编码','颜色规格','款式编号'],['sku_id','qty','order_lock']],
  wdt:[['货品编号','商家编码'],['货品编号','单品商家编码'],['goods_no','spec_no'],['spec_no','spec_name'],['spec_no','stock_num'],['商家编码','可发库存量','库存量'],['spec_no','consign_date','num']],
  km:[['主商品商家编码','规格商家编码'],['主商家编码','平台规格商家编码'],['平台商家编码','平台规格商家编码'],
    ['主商家编码','规格商家编码'],['主商家编码','sku商家编码'],['outerid','skuouterid'],['itemouterid','skuouterid'],['skuouterid','propertiesname'],['skuouterid','totalavailablestocksum']],
  jackyun:[['货品编号','规格编号'],['货品编号','货品规格编号'],['goodsno','goodsspecno'],['goodsno','specno'],['款式编号','货品sku编码','货品规格名称']],
  wanliniu:[['商品编码','商品规格编码'],['商品编码','规格商家编码','商品规格'],['商品编码','规格编码','商品规格']],
  wdgj:[['货品编号','单品编码'],['款式编码','单品编码'],['货品编号','附加码','货品规格编码']],
  guanyi:[['商品代码','规格代码'],['款式编码','规格代码'],['商品代码','商品规格代码'],['规格代码','可销售数','订单占用数']]
};
function identify(cells){
  const t=new Set(cells.map(keyOf).filter(Boolean));
  return Object.keys(erpNames).filter(id=>signatures[id].some(group=>group.every(k=>t.has(k))));
}
export function detectErp(parts,selected){
  if(!['other','local'].includes(selected))return selected;
  const ids=new Set();
  for(const p of parts)if(!p.locked)for(const row of p.data.slice(0,12))for(const id of identify(row.c))ids.add(id);
  check(ids.size<2,'发现多家 ERP 的编号列，请分开导入同一系统的报表。');
  if(!ids.size)return selected;
  const [id]=ids;
  // 本机部门报表还支持设计、门店等独有表种。不能因为一张商品表改变其他表的读取范围。
  if(selected==='local'&&parts.some(p=>p.locked||!p.data.slice(0,12).some(r=>analyze(id,r.c))))return selected;
  return id;
}
const priorities={
  店铺:[['店铺编号','店铺编码','店铺代号','店铺代码','shop_no','shop_code','shopcode'],['店铺id','shop_id'],['店铺'],['店铺名','店铺名称','网店名称']],
  仓代号:[['仓库编号','仓库编码','仓库代码','仓代号','仓库代号','warehouse_no','warehousecode','warehouse_code','warehouseno'],['分仓编号','分仓公司编号','wms_co_id']],
  货主代号:[['货主代号','货主编号','货主编码','货主代码','owner_code'],['货主id']]
};
function fieldMap(d,labels,fields){
  const out={},ambiguous=[];
  for(const name of fields){
    let found=labels.flatMap((k,i)=>d[name]?.has(k)?[i]:[]);
    if(found.length>1&&priorities[name]){
      for(const tier of priorities[name]){
        const primary=found.filter(i=>tier.includes(labels[i]));
        if(primary.length){found=primary;break}
      }
    }
    if(found.length===1)out[name]=found[0];
    else if(found.length>1)ambiguous.push(name);
  }
  return {map:out,ambiguous};
}
const combinedNames=new Set(['商品类型','单品类型','货品类型','商品性质','商品种类','货品种类','规格类型','是否组合装','组合装','是否组合商品',
  '是否套件','是否赠品','赠品标记','是否套装','组合装标记','是否组合','组合商品标记','combine','iscombine','is_combined','isgift','is_gift','issuit','is_suit','组合装商品编码','combine_sku_id']);
export function needsItemReview(headers,row){
  return headers.some((k,i)=>{
    if(!combinedNames.has(k))return false;
    const raw=row[i];if(raw===undefined||raw==null||raw==='')return false;
    if(typeof raw==='object')return true;
    const v=st.fold(raw);
    if(/^(?:0|否|无|非组合装|非套件|非赠品|false|no|n|普通|普通商品|单品|普通单品|正常|正常品|非组合商品)$/.test(v))return false;
    return /^(?:组合装商品编码|combine_sku_id|combine|组合商品标记)$/.test(k)||/组合|套件|套装|赠品|礼盒/.test(v)||/^(?:是否|is|组合装|赠品标记)/.test(k);
  });
}
export function checkIdentifier(v){
  return /[\u200b-\u200f\u2060\ufeff]|^(?:--?|无|空|空白|未填写|null|undefined|n\/a|合计|总计|汇总|小计|总合计|subtotal|total)$/i.test(v);
}
// 两个有名称的属性才足以构成一组色码。未标注的“墨绿/L”不能按斜线推测。
export function decodeSpec(item){
  if(!item.spec)return item;
  const pairs=[];
  const group=item.spec.replace(/[：＝]/g,c=>c==='：'?':':'=')
    .replace(/(?:^|[;；|｜,，])\s*\d+:\d+:(?=(?:颜色(?:分类)?|尺码|尺寸)\s*:)/g,';')
    .split(/[;；,，|｜\r\n]+|\s*\/\s*(?=(?:颜色(?:分类)?|尺码|尺寸|colou?r|size)\s*[:=])|\s+(?=(?:颜色(?:分类)?|尺码|尺寸|colou?r|size)\s*[:=])/i)
    .map(x=>x.trim()).filter(Boolean);
  for(const term of group){
    const m=/^(颜色分类|颜色|尺码|尺寸|colou?r|size)\s*[:=]\s*([^:=;；,，|｜\r\n]+)$/i.exec(term);
    if(m)pairs.push([/^(?:颜色|colou?r)/i.test(m[1])?'颜色':'尺码',m[2].trim()]);
  }
  const values=item.values;
  if(pairs.some(([k,v])=>values[k]&&values[k]!==v))item.specConflict=true;
  if(new Set(pairs.map(t=>t[0])).size!==pairs.length)item.review=(item.review||[]).concat(ambiguousSpec);
  if(group.length!==2||pairs.length!==2||pairs[0][0]===pairs[1][0]||item.specConflict)return item;
  if(pairs.some(([k,v])=>!v||st.unsafeValue(v)||checkIdentifier(v)))return item;
  item.decoded=pairs.some(([k])=>!values[k]);
  for(const [k,v] of pairs)values[k]=v;
  return item;
}

// 一张表只采用一个有足够字段依据的用途。库存表里的款号与规格仍保留为核对依据。
function analyze(id,cells){
  const titles=cells.map(tidyHeader),t=titles.map(st.fold),heads=new Set(t);
  const detected=identify(cells);
  if(detected.length>1)return {problem:'同一行出现多家 ERP 的成组编号，需核实来源。'};
  if(detected.length===1&&detected[0]!==id)return {problem:'编号列更符合'+erpNames[detected[0]]+'，请返回首页选择对应软件后重新导入。'};
  const d=dicts[id],has=name=>t.some(k=>d[name]?.has(k)),some=names=>names.some(has);
  const named=(...labels)=>labels.some(k=>heads.has(k));
  const kmMain=id==='km'&&named('商家编码')&&named('规格商家编码','sku商家编码','平台规格商家编码','skuouterid')&&!has('款号');
  const sku=has('SKU编码'),style=has('款号')||kmMain,spec=some(['颜色','尺码','原规格']);
  const platform=has('平台商品ID')&&has('平台SKU');
  const jstStock=id==='jst'&&named('qty')&&named('sku_id')&&named('order_lock','lock_qty','wms_co_id','defective_qty','virtual_qty','快照时间','库存快照时间');
  const dispatch=has('发货日期')&&(has('发货总量')||id==='wdt'&&named('num')&&named('spec_no'));
  // 旺店通单品销售汇总里的 stock_num 是统计当时的库存量，不能拆成一张新库存快照。
  const snapshotInSales=id==='wdt'&&dispatch&&sku&&named('stock_num','库存量')&&
    (named('赠品数量','gift_num','当前退货量','cur_return_num','当前退款量','cur_refund_num','换货量','swap_num')||
      named('spec_no')&&named('consign_date')&&named('num'))&&
    !has('快照时间')&&!some(stockFields.slice(1))&&t.filter(k=>d.库存量.has(k)).length===1;
  const stock=!snapshotInSales&&(some(stockFields)||named('仓库库存','可用库存量','主仓库存','可发库存量','库存数','库存','期末库存','现有库存')||jstStock);
  const sale=dispatch||has('业务日')&&some(qtyFields);
  const flow=has('调拨单号')&&(has('调出仓')||has('调入仓'));
  const inspection=has('检验批')&&named('实退量','实检量','实检数量','实检件数','可复架量','可复架数量');
  const daily=named('商品代号','商品id','平台商品id','宝贝id')&&has('业务日')&&
    (named('统计口径','指标口径')&&named('件数')||some(['成交件数','支付件数']));
  const after=has('观察日')&&style&&has('业务日')&&(named('动作','售后动作')||some(['退货申请件数','实退件数','退款件数','退货量']));
  const business=[flow?'transfer':'',inspection?'C03':'',after?'C01':'',platform?'P01':'',
    !inspection&&!after&&!flow&&sale&&sku&&(!daily||dispatch||qtyFields.filter(has).length>1)?erpSales:'',
    !after&&daily?'M02':'',stock&&(sku||style||has('仓代号'))?'M01':''].filter(Boolean);
  if(business.includes(erpSales)&&business.includes('M02'))business.splice(business.indexOf('M02'),1);
  if(business.length>1)return {problem:'同一表头同时包含多种业务明细，请将库存、销售、调拨或店铺对照分表导出。'};
  if(!business.length&&sku&&(some(qtyFields)||named('支付金额','退款金额','订单金额','销售金额','退货金额','售后动作','实际出库量','发货金额')))
    return {problem:'发现销售、发货或售后列，未能核实业务日期和数量，请按日导出单品汇总。'};
  const kind=business[0]||(sku&&style||spec&&t.filter(k=>/款号|规格编码|商家编码|主商品编号|货号|商品编码|货品编号|sku编码/.test(k)).length>=2?'B02':'');
  if(!kind)return null;
  const keys=t.slice();
  if(kmMain&&kind!=='P01')for(let i=0;i<t.length;i++)if(t[i]==='商家编码')keys[i]='主商家编码';
  if(kind==='M01'&&jstStock){
    for(let i=0;i<t.length;i++)if(t[i]==='qty')keys[i]='库存量';
  }
  if(kind==='M01'&&id==='guanyi'&&['仓库代码','规格代码','可销售数','订单占用数'].every(k=>heads.has(k))){
    for(let i=0;i<t.length;i++)if(t[i]==='数量')keys[i]='库存量';
  }
  let dateBasis='';
  if(kind===erpSales){
    if(t.some(k=>/^(?:商品)?(?:支付|成交|销售|净销售|净销|退货|退款|发货|换货)(?:金额|总金额|额)\((?:分|千元|万元|美元|角|usd|美金|日元|欧元|港币)\)$/.test(k)))
      return {problem:'金额列的单位与元不同，请在原系统按元导出，不自动换算。'};
    if(snapshotInSales)keys[t.findIndex(k=>d.库存量.has(k))]='统计时库存量';
    if(id==='wdt'&&dispatch&&named('spec_no')&&named('num')){
      for(let i=0;i<t.length;i++){
        if(t[i]==='num')keys[i]='发货总量';
        if(t[i]==='amount')keys[i]='发货金额';
      }
    }
    if(dispatch){
      dateBasis='发货日期';
      for(let i=0;i<t.length;i++){
        if(d.发货日期.has(t[i]))keys[i]='业务日';
        else if(['销售日期','sales_date'].includes(t[i]))keys[i]='';
      }
    }else if(named('销售日期','销售日'))dateBasis='销售日期';
  }
  const targets={
    M01:[...units,...stockFields,'SKU编码','款号','颜色','尺码','原规格','订单占有数','虚拟库存'],
    [erpSales]:[...salesFields,'颜色','尺码','原规格'],
    P01:['店铺','平台商品ID','平台SKU','平台商家列','原规格'],
    M02:[...dimensions.filter(k=>k!=='仓代号'&&k!=='单位'),'业务日','观察日'],
    C01:['店铺','业务日','观察日','款号'],
    C03:['仓代号','SKU编码','检验批','款号'],
    transfer:['SKU编码','款号','单位']
  }[kind]||[];
  const {map,ambiguous}=fieldMap(d,keys,targets);
  if(ambiguous.length)return {problem:ambiguous.join('、')+'有多列，请保留同一口径的唯一原列。'};
  if(['M01','C03',erpSales].includes(kind)&&map.SKU编码===undefined)
    return {problem:'找不到该 ERP 的单品 SKU 编码。请保留单品明细列，不能用条码或平台 ID 代替。'};
  if(kind==='transfer'&&map.SKU编码===undefined&&t.some(k=>st.catalog.W01.aliases.SKU编码.includes(k)||k==='商品编码'))
    return {problem:'请核实调拨明细的单品 SKU 列，不能使用整单数量代替。'};
  if(kind==='P01'&&map.平台商家列===undefined&&sku)return {problem:'请核实店铺对照表的商家编码列，不能将平台 SKU 当作企业编码。'};
  const header=titles.slice();
  for(let i=0;i<t.length;i++)if(['brandid','brand_id'].includes(t[i]))header[i]='品牌内部ID';
  for(const [name,i] of Object.entries(map)){
    if(kind==='M01'&&['订单占有数','虚拟库存'].includes(name))continue;
    header[i]=({平台商品ID:'商品ID',平台商家列:'商家编码',原规格:kind==='P01'?'规格原文':'原规格'})[name]||name;
  }
  // 同时存在店铺或仓库的编号与名称时，编号优先，保留原列位置。
  for(const field of Object.keys(priorities)){
    if(map[field]===undefined)continue;
    for(let i=0;i<t.length;i++)if(i!==map[field]&&d[field].has(t[i]))header[i]='';
  }
  if(kind==='C01'){
    const events=[['退货申请件数','申请退货'],['实退件数','实退'],['退款件数','退款'],['退货量','退货']].filter(([key])=>has(key));
    if(events.length>1)return {problem:'申请、实退与退款同时出现，不能合并计数。请按动作分别导出。'};
    if(named('售后动作'))header[t.indexOf('售后动作')]='动作';
    if(events.length===1){
      const [key,action]=events[0];
      const indexes=t.flatMap((k,i)=>d[key].has(k)?[i]:[]);
      if(indexes.length!==1||named('件数'))return {problem:'售后件数有多个候选列，请明确统计口径。'};
      header[indexes[0]]='件数';dateBasis=action;
    }
  }
  if(kind==='B02'&&kmMain)for(let i=0;i<t.length;i++)if(t[i]==='商家编码')header[i]='主商家编码';
  if(kind==='M01'&&!has('库存量')&&!keys.includes('库存量')&&
     !some(['可售量','账面可用量','次品库存量','已锁量']))
    return {problem:'库存列未标明实物、可用或可售口径。请导出实际库存量及库存快照时间。'};
  return {id,kind,t,header,map,dateBasis,titles,detected:detected[0]||''};
}
function inventoryContext(part,p){
  const ctx={};
  if(p.kind!=='M01')return ctx;
  const spec=dicts[p.id];
  for(const {n,c} of part.data.slice(0,p.h)){
    for(let i=0;i<c.length;i++){
      const text=typeof c[i]==='string'?c[i].trim():'';
      const a=/^([^:：]{1,16})[:：]\s*(.*)$/u.exec(text);
      const key=keyOf(a?a[1]:text);
      const name=units.find(k=>spec[k].has(key));
      if(!name||p.map[name]!==undefined)continue;
      const next=a?.[2]?.trim()||c[i+1];
      const raw=typeof next==='object'?next?.date:next;
      if(typeof raw!=='string'||!raw.trim()||units.some(k=>spec[k].has(keyOf(raw))))continue;
      const value=raw.trim();
      if(name==='快照时间'?!/^\d{4}[-/]\d{1,2}[-/]\d{1,2}[ T]\d{1,2}:\d{2}(:\d{2})?$/.test(value):
        name==='单位'?!/^(件|双|条|套|个|包|盒|米|码|匹|打|千克|公斤|kg|pcs)$/i.test(value):
        !/^[a-zA-Z0-9_.-]{1,48}$/.test(value)||checkIdentifier(value))continue;
      if(st.unsafeValue(value,true))continue;
      check(!ctx[name]||ctx[name].value===value,'表头上方有冲突的'+name+'，请按范围分开导出。');
      ctx[name]={value,line:n};
    }
  }
  return ctx;
}
const totalMarker=/^(?:(?:本页|本表|本单|全部|本组)?(?:小计|合计|总计|汇总)|总合计|subtotal|grandtotal|total)(?:[:：]?(?:共)?\d+(?:条|行|项|个)?)?[:：]?$/i;
const nonempty=x=>x!=null&&String(x).trim()!=='';
function lineType(c,p){
  const {t,map}=p;
  if(c.length===t.length&&c.every((x,i)=>keyOf(x)===t[i]&&(t[i]||!nonempty(x))))return '分页重复表头';
  const first=c.findIndex(nonempty);
  if(first<0||first>3||!totalMarker.test(st.fold(c[first])))return '';
  const d=dicts[p.id];
  const hasKey=t.some((k,i)=>i!==first&&nonempty(c[i])&&
    (d.SKU编码.has(k)||d.款号.has(k)||d.平台SKU.has(k)||d.平台商品ID.has(k)||i===map.SKU编码||d.调拨单号.has(k)));
  if(hasKey)return '';
  if(!c.every((v,i)=>i===first||!nonempty(v)||typeof v==='number'||typeof v==='object'&&v?.bad||
    /^[¥￥\d.,\s%-]+$/.test(String(v))))return '';
  return '小计或合计行';
}
// 只放行完全匹配的图片地址列。识别商品、仓库等业务字段时不取其内容。
const mediaAddress=/^(?:商品|货品|产品|款式|sku|单品|规格|颜色|款|主|辅|正面|背面|反面|侧面|细节|详情)?(?:图|图片|照片|主图|辅图|款图|详情图|颜色图|细节图|副图|缩略图)地址(?:\d{1,3})?$/;
const isMediaAddress=v=>typeof v==='string'&&v.length<=52&&mediaAddress.test(st.fold(v));
export function vendorSheet(part,id,sensitiveHeader){
  if(!isPriority(id)||part.locked)return part;
  const bad=problem=>({...part,native:{problem}});
  for(let h=0;h<Math.min(12,part.data.length-1);h++){
    const curr=part.data[h],p=analyze(id,curr.c);
    if(!p)continue;
    const checked=curr.c.map(v=>isMediaAddress(v)?'':v);
    if(sensitiveHeader(checked)||sensitiveHeader(checked.map(tidyHeader)))return bad('含个人、订单或登录相关列，请移除后再选。');
    if(p.problem)return bad(p.problem);
    curr.c.forEach((v,i)=>{if(isMediaAddress(v))p.header[i]='图片引用'});
    if(part.lastMergeRow>=curr.n)return bad('明细含合并单元格，请在原系统展开单品后重新导出。');
    p.h=h;
    try{p.ctx=inventoryContext(part,p)}catch(e){return bad(e instanceof IntakeError?e.message:'请核实库存范围。')}
    const data=part.data.slice(0,h);
    data.push({...curr,c:p.header});
    const removed=[];
    for(let j=h+1;j<part.data.length;j++){
      const r=part.data[j],why=lineType(r.c,p);
      if(why==='分页重复表头'&&(j===h+1||j===part.data.length-1||lineType(part.data[j+1].c,p)))
        return bad('有重复表头且无法核实分页明细，请分表导出。');
      if(why){removed.push({sheet:part.sheet,line:r.n,reason:why});continue}
      // 同一工作表下半段切换为别种表头时，不按前半段的列位置读取。
      if(r.c.filter(v=>typeof v==='string'&&/编码|编号|SKU|货号|款号|规格|商家|库存量|订单号|手机|地址|密码|sku_id|spec_no|outerid/i.test(v)).length>=2&&
        (sensitiveHeader(r.c)||analyze(id,r.c)))return bad('明细中出现了不同的表头，请将各段分成独立子表。');
      data.push(r);
    }
    if(data.length===h+1)return bad('只找到表头和合计行，请选择单品明细。');
    if(part.data.length-h-1>20000)return bad('超过两万行，请在原系统缩小范围。');
    const n={...p,removed};
    return {...part,data,native:n};
  }
  return part;
}

// 报表顶部明确写出的固定值可以用作库存范围。缺少的字段始终为空，交给同一套必填检查。
export function inventoryPart(part){
  const p=part.native;
  if(p?.kind!=='M01')return part;
  const missing=st.catalog.M01.req.filter(k=>p.map[k]===undefined&&p.ctx[k]===undefined);
  if(!missing.length)return part;
  const data=part.data.map((r,i)=>i<p.h?r:{...r,c:[...r.c,...(i===p.h?missing:missing.map(()=>'') )]});
  return {...part,data,native:{...p,missing}};
}
export function salesPlan(part,scope){
  const {native:n}=part,map={};
  for(const k of salesFields)if(n.map[k]!==undefined)map[k]=n.map[k];
  const fixed={},temporary=[],errors=[];
  if(map.店铺===undefined){fixed.店铺=scope;temporary.push('店铺')}
  if(map.业务日===undefined||map.SKU编码===undefined||!qtyFields.some(k=>map[k]!==undefined))errors.push('请保留业务日期、单品编码和独立的数量列');
  if(new Set(Object.values(map)).size!==Object.keys(map).length)errors.push('单品和销售列出现了重复对应');
  return {plan:{table:erpSales,header:n.h,map,fixed},temporary,errors,score:100};
}
export function extraMapping(part,plan,colText){
  const p=part.native;
  if(!p)return [];
  const fields=['款号','颜色','尺码','原规格','订单占有数','虚拟库存'];
  return fields.flatMap(field=>{
    const i=p.map[field];
    return i!==undefined&&!Object.values(plan.map).includes(i)?
      [{field,col:colText(i+(part.offset||0)),name:p.titles[i],evidence:true}]:[];
  });
}
