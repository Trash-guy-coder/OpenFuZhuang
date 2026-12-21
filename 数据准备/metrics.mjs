import {createHmac} from 'node:crypto';
import {form,request,required,check} from './transport.mjs';
const china=ms=>new Date(ms+28800000).toISOString().slice(0,19).replace('T',' ');
function number(v,integer=false){
  const t=String(v);
  check((integer?/^\d+$/:/^\d+(?:\.\d+)?$/).test(t)&&Number.isFinite(Number(t)),'报表缺少指定指标或数值异常。请核实接口权限、数据时间与统计口径。');
  return t;
}
export async function metrics(c,vendor,env,fetcher,clock){
  required(env,vendor.env);
  const now=clock(),day=c.date||china(now-86400000).slice(0,10);
  check(day<china(now).slice(0,10),'请选择已结束的业务日。');
  if(c.source==='sycm'){
    const p={app_key:env.TOP_APP_KEY,session:env.TOP_SESSION,method:'taobao.sycm.dashboard.offline.get',timestamp:china(now),format:'json',v:'2.0',sign_method:'hmac',fields:'gmv_all,item_pay_cnt,uv_all'};
    p.sign=createHmac('md5',env.TOP_APP_SECRET).update(Object.keys(p).sort().map(k=>k+p[k]).join('')).digest('hex').toUpperCase();
    const res=await form(fetcher,'https://eco.taobao.com/router/rest',p);
    const r=res?.sycm_dashboard_offline_get_response?.result;
    check(!res?.error_response&&r&&china(clock()).slice(0,10)===china(now).slice(0,10),'生意参谋未成功读取。请核对店铺会话、接口授权与跨日时间。');
    return [{values:{店铺:c.account,业务日:day,统计口径:'生意参谋昨日整店 · 北京时间推定，需核对后台日期',访客数:number(r.uv_all,true),成交笔数:number(r.item_pay_cnt,true),支付宝成交金额:number(r.gmv_all)}}];
  }
  check(c.source==='qianchuan'&&/^[1-9]\d{0,18}$/.test(env.QC_ADVERTISER_ID),'请核对广告主 ID。');
  const material=c.report==='A03';
  const fields=material?['stat_cost','show_cnt','click_cnt']:['stat_cost','total_pay_order_count_for_roi2','total_pay_order_gmv_for_roi2','total_pay_order_gmv_include_coupon_for_roi2'];
  const url=new URL('https://api.oceanengine.com/open_api/v1.0/qianchuan/report/'+(material?'ad/material':'uni_promotion')+'/get/');
  url.search=new URLSearchParams({advertiser_id:env.QC_ADVERTISER_ID,start_date:day,end_date:day,fields:JSON.stringify(fields)});
  if(material){
    url.searchParams.set('ad_id',c.plan);
    url.searchParams.set('filtering','{"material_type":"'+c.type+'","object_ids":['+c.ids.join(',')+']}');
  }
  const r=await request(fetcher,url.href,{method:'GET',headers:{'Access-Token':env.QC_ACCESS_TOKEN}});
  check(r?.code===0&&r.data&&!r.data.has_more,'千川读取失败，核对广告主授权、推广类型和可用指标。');
  const base={账号代号:c.account,业务日:day};
  if(!material){
    const d=r.data;
    return [{values:{...base,统计口径:'千川全域推广 · 账户单日（元）',消耗:number(d.stat_cost),整体成交订单数:number(d.total_pay_order_count_for_roi2,true),用户实付金额:number(d.total_pay_order_gmv_for_roi2),整体成交金额:number(d.total_pay_order_gmv_include_coupon_for_roi2)}}];
  }
  const rows=r.data.material_info,seen=new Set();
  check(Array.isArray(rows)&&rows.length===c.ids.length,'返回的素材数量不完整，请核对计划和素材 ID。');
  return rows.map(row=>{
    const id=String(row?.material_id);
    check(c.ids.includes(id)&&!seen.has(id)&&row.metrics,'素材范围不符或重复。');
    seen.add(id);
    return {values:{...base,计划代号:c.plan,素材代号:id,素材类型:c.type,消耗原值:number(row.metrics.stat_cost),单位说明:'stat_cost 原值，核定前不可与元汇总',展示次数:number(row.metrics.show_cnt,true),点击次数:number(row.metrics.click_cnt,true)}};
  });
}
