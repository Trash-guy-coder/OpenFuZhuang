// 仅在 Node 端运行。链接只用于提取标识，不访问用户提供的网址。
const permission='base:record:retrieve';
const check=(ok,msg)=>{if(!ok) throw new Error(msg)};
export function target(link) {
  let url;
  try {url=new URL(link)} catch {throw new Error('请在本机设置 FEISHU_BASE_URL，需含 table 和 view。')}
  const [_,app]=/^\/base\/([A-Za-z0-9]+)\/?$/.exec(url.pathname)||[];
  const table=url.searchParams.get('table'), view=url.searchParams.get('view');
  check(url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&
    /(^|\.)feishu\.cn$/.test(url.hostname)&&app&&/^tbl[a-z0-9]+$/i.test(table||'')&&
    /^vew[a-z0-9]+$/i.test(view||'')&&['view','table'].every(k=>url.searchParams.getAll(k).length===1),
    '需要飞书多维表格 /base/ 的指定数据表和视图链接。知识库或普通文档请先走本地导出。');
  return {app,table,view};
}
async function request(fetcher,url,headers,body) {
  let data;
  try {
    const response=await fetcher(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(20000),headers,body});
    if(response.ok) data=await response.json();
  } catch {}
  check(data?.code===0,'飞书请求未成功'+(Number.isInteger(data?.code)?'（业务码 '+data.code+'）':'')+'。请核对网络、授权和列名，再从第一页重试。');
  return data;
}
function readCell(k,v) {
  if(v===undefined||v===null) return '';
  if(typeof v==='string') return v.trim();
  if(k==='评审时间' && Number.isSafeInteger(v) && v>1e12 && v<1e13) {
    return new Date(v+8*3600000).toISOString().slice(0,19).replace('T',' ');
  }
  if(Array.isArray(v)&&v.every(o=>o?.type==='text'&&typeof o.text==='string')) return v.map(o=>o.text).join('').trim();
  throw new Error('飞书“'+k+'”类型不支持。编号请用文本，人员、链接、附件及公式结果请先在原表处理。');
}
export async function readReviews(db,kit,fields,env=process.env,fetcher=globalThis.fetch) {
  const src=db.sources.find(s=>s.id==='D01');
  check(fields&&typeof fields==='object'&&!Array.isArray(fields),'请配置飞书评审列。');
  const keys=Object.keys(fields), names=Object.values(fields);
  check(keys.every(k=>[...src.required,...src.optional].includes(k))&&new Set(names).size===names.length&&
    names.every(n=>typeof n==='string' && n.trim()===n && n.length>0 && n.length<60 &&
      !/(手机|联系|收件|收货人|发件人|昵称|运单|面单|头像|地址|电话|姓名|成本|价格|工资|薪资|身份证|图片|人员|客户|员工|原声|录音|链接|负责人|密码|邮箱|买家|订单号|附件|token|secret|[:@/\r\n])/i.test(n)),
    '请仅映射不重复的评审白名单字段，不读敏感列。');
  kit.headers('D01','generic',keys);
  return await queryFeishu(fields,env,fetcher,readCell);
}
// 通用入口由 collect.mjs 先核对业务清单。原评审入口仍有自己的字段限制。
export async function queryFeishu(fields,env,fetcher,cell) {
  const keys=Object.keys(fields),names=Object.values(fields);
  const {app,table,view}=target(env.FEISHU_BASE_URL);
  check(env.FEISHU_APP_ID && env.FEISHU_APP_SECRET,'未配置本机应用凭证，可改用本地评审表。');
  const token=await request(fetcher,'https://accounts.feishu.cn/oauth/v3/token',
    {'Content-Type':'application/x-www-form-urlencoded'},new URLSearchParams({
      grant_type:'client_credentials',client_id:env.FEISHU_APP_ID,client_secret:env.FEISHU_APP_SECRET,scope:permission
    }));
  check(typeof token.access_token==='string' && token.access_token && token.scope===permission,
    '未获得预期的单项查询权限，请检查应用配置。');
  const reviews=[keys],seen=new Set(),pages=new Set();
  let cursor='';
  for(let page=0;page<200;page++) {
    const api=new URL('https://open.feishu.cn/open-apis/bitable/v1/apps/'+app+'/tables/'+table+'/records/search');
    api.searchParams.set('page_size','100');
    if(cursor) api.searchParams.set('page_token',cursor);
    const {data}=await request(fetcher,api.href,{'Authorization':'Bearer '+token.access_token,'Content-Type':'application/json; charset=utf-8'},
      JSON.stringify({view_id:view,field_names:names,automatic_fields:false}));
    check(Array.isArray(data?.items)&&data.items.length<=100&&typeof data.has_more==='boolean','飞书分页格式异常，已停下。');
    for(const rec of data.items) {
      check(/^rec[a-zA-Z0-9]+$/.test(rec?.record_id||'')&&!seen.has(rec.record_id)&&rec.fields&&typeof rec.fields==='object','飞书记录重复或缺少标识，请固定数据范围后重试。');
      check(Object.keys(rec.fields).every(k=>names.includes(k)),'飞书返回了范围外的列，请检查视图和授权。');
      seen.add(rec.record_id);
      reviews.push(keys.map((k,i)=>cell(k,rec.fields[names[i]])));
    }
    if(!data.has_more) return {reviews,recordIds:[...seen],fieldMap:fields};
    cursor=data.page_token;
    check(data.items.length>0&&typeof cursor==='string'&&cursor&&!pages.has(cursor),'飞书分页中断或重复，未输出残缺批次。');
    pages.add(cursor);
  }
  throw new Error('超过 200 页，请按品牌和波段缩小视图。');
}
