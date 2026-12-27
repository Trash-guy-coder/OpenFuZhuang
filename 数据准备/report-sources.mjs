// 首页的文件入口和可识别的报表共用一份清单。新增平台只进入本机文件流程。
import {check} from './transport.mjs';
export const erpSales='ERP-SKU';
export const erpNames=Object.freeze({jst:'聚水潭',wdt:'旺店通企业版',km:'快麦 ERP',
  jackyun:'吉客云',wanliniu:'万里牛',wdgj:'网店管家',guanyi:'管易云'});
// 多文件导表与在线授权使用独立清单。增加文件格式不会启用新的登录、绑定或网络接口。
const connectedErps=new Set(['jst','wdt','km']);
export const isPriority=id=>Object.hasOwn(erpNames,id);
export const erpBatchPart='goods-(?:'+Object.keys(erpNames).join('|')+')-batch';
export const maxErpFiles=8;
const goods=['B02','M01','M02','C01','P01','B01','W01','W02','C03'];
const factory=['Q01','S03','T01','S05','D01','D02','D04','D06','T02','S01','S02.order','S02.receipt','S04','Q02','Q03','B02','G02'];
const store=['R01','R02','R03','R04','B02','M01','W01','W02','M07'];
const groups={
  erp:goods,production:factory,retail:store,shop:['P01','M02','C01','E01'],
  office:[...new Set([...goods,...factory,...store,'M04','M05','G03','E01','I01','I02','B03','B04','C02','C04','C05','L01','L02','L04','L05'])],
};
const specific={
  sycm:['sycm-M02','A01'],compass:['compass-M02','compass-L01'],
  qianchuan:['qianchuan-L03','A02','A03']
};
const entries=[
  ['local','本机部门报表','office','Excel / CSV'],
  ['jst','聚水潭','erp','商品色码、库存、经营汇总',null,'jst.png'],
  ['wdt','旺店通企业版','erp','商品色码、库存、经营汇总',null,'wdt.png'],
  ['km','快麦 ERP','erp','商品色码、库存、经营汇总',null,'km.png'],
  ['jackyun','吉客云','erp','商品资料 · 商品 SKU 明细','https://www.jackyun.com/','jackyun.ico'],
  ['wanliniu','万里牛','erp','商品管理 · 规格明细','https://www.hupun.com/','wanliniu.ico'],
  ['wdgj','网店管家','erp','货品档案 · 货品规格','https://www.wdgj.com/','wdgj.ico'],
  ['guanyi','管易云','erp','商品管理 · 商品规格','https://login.guanyiyun.com/login','guanyi.ico'],
  ['taobao','淘宝天猫','shop','千牛工作台 · 商品或销售汇总','https://myseller.taobao.com/','taobao.png'],
  ['douyin','抖店','shop','抖店商家后台 · 商品或售后汇总','https://fxg.jinritemai.com/','douyin.ico'],
  ['jd','京东','shop','京麦工作台 · 商品或销售汇总','https://shop.jd.com/','jd.png'],
  ['pdd','拼多多','shop','拼多多商家后台 · 商品或销售汇总','https://mms.pinduoduo.com/','pdd.ico'],
  ['xhs','小红书','shop','小红书千帆 · 商品或销售汇总','https://ark.xiaohongshu.com/','xhs.ico'],
  ['sycm','生意参谋','metrics','商品日表、店铺汇总','https://sycm.taobao.com/','sycm.png'],
  ['compass','电商罗盘','metrics','商品日表、直播场报','https://compass.jinritemai.com/','compass.png'],
  ['qianchuan','巨量千川','metrics','素材投放、账户日报','https://qianchuan.jinritemai.com/','qianchuan.ico'],
  ['regent','丽晶','production','设计评审、用料、打样','https://www.myregent.cn/','regent.ico'],
  ['ross','罗斯','production','采购、备料、生产进度','https://www.ross.com.cn/','ross.ico'],
  ['huaao','华遨','production','工序报工、质检、交期','https://www.huaaosoft.com/','huaao.ico'],
  ['burgeon','伯俊','retail','门店销退、库存、调拨','https://www.burgeon.cn/','burgeon.png'],
  ['qinsi','秦丝','retail','色码、进销存、批发订货','https://www.qinsilk.com/','qinsi.ico'],
  ['other','其他 ERP','erp','商品色码、库存、经营汇总'],
];
const platformNames={
  taobao:['淘宝天猫','淘宝','天猫','淘宝网','天猫商城','taobao','tmall'],
  douyin:['抖店','抖音','抖音小店','抖音电商','douyin'],
  jd:['京东','京东商城','jd'],pdd:['拼多多','pdd'],xhs:['小红书','小红书千帆','xiaohongshu']
};
const registry=new Map(entries.map(([id,name,group,hint,portal,icon])=>[id,Object.freeze({
  id,name,group,hint,portal,icon,offline:!connectedErps.has(id),
  tables:Object.freeze(isPriority(id)?[...goods,erpSales]:specific[id]||groups[group]),platformNames:platformNames[id]
})]));
export function fileSource(id){
  check(typeof id==='string'&&registry.has(id),'请选择支持的报表来源。');
  return registry.get(id);
}
export const fileSources=()=>Array.from(registry.values());
export const fileUploadPart='goods-(?:'+[...registry.keys()].join('|')+')';
// 明确区分七家 ERP 本机文件预设与三家在线商品查询，避免误解为七家自动同步日销量。
export function sourceCapabilities(){
  return Object.freeze({
    erpFilePresets:Object.freeze(Object.keys(erpNames)),
    onlineProductQueries:Object.freeze([...connectedErps]),
    onlineQueryScope:'goods_only',
    dailySalesAutoSync:false,
    note:'七家电商 ERP 均为本机文件预设入口；在线接口仅限聚水潭、旺店通企业版与快麦三家的商品档案查询，不自动同步日销量。'
  });
}
