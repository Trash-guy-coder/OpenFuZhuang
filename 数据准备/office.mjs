import {check,post,request,IntakeError,required} from './transport.mjs';
import {queryFeishu} from './feishu.mjs';

export function cell(type,v) {
  if(v===undefined||v===null)return '';
  if(typeof v==='string'||typeof v==='number'){
    if(type.startsWith('日期')&&/^\d{13}$/.test(String(v))){
      const t=new Date(Number(v)+28800000).toISOString().slice(0,19).replace('T',' ');
      return type==='日期'?t.slice(0,10):t;
    }
    check(typeof v==='string'||['非负数','数值','十进制金额'].includes(type),'编号必须是文本，日期请使用日期列或日期文本。');
    return String(v).trim();
  }
  if(Array.isArray(v)){
    if(v.every(x=>x?.type==='text'&&typeof x.text==='string'&&!x.link&&!x.url))return v.map(x=>x.text).join('').trim();
    if(v.length===1&&typeof v[0]?.text==='string'&&Object.keys(v[0]).every(k=>['id','text','style'].includes(k)))return v[0].text.trim();
  }
  throw new IntakeError('遇到复合单元格，请改用普通文本、单选、日期或数值列，排除人员、链接和附件。');
}
export async function office(db,config,env,fetcher) {
  const {source,fields}=config;
  const keys=Object.keys(fields),names=Object.values(fields);
  const convert=(k,v)=>cell(db.fields[k].type,v);
  required(env,db.connectors.find(c=>c.id===source).env);
  if(source==='feishu'){
    try {
      const x=await queryFeishu(fields,env,fetcher,convert);
      return x.reviews.slice(1).map((r,i)=>({values:Object.fromEntries(keys.map((k,j)=>[k,r[j]])),ref:x.recordIds[i]}));
    }catch(e){if(e instanceof IntakeError)throw e;throw new IntakeError('飞书未完成读取，请核对 /base/ 视图链接、列名、文档授权与分页。')}
  }
  const ding=source==='dingtalk';
  check(ding||source==='wecom','未知办公来源。');
  let getPage;
  if(ding){
    check([env.DING_BASE_ID,env.DING_SHEET_ID].every(x=>/^[A-Za-z0-9_-]{1,160}$/.test(x)),'钉钉需要 baseId 和 sheetId。');
    const api='https://api.dingtalk.com/v1.0/';
    const a=await post(fetcher,api+'oauth2/accessToken',{appKey:env.DING_APP_KEY,appSecret:env.DING_APP_SECRET});
    check(typeof a?.accessToken==='string'&&a.accessToken,'钉钉凭证不可用。');
    const path=new URL(api+'notable/bases/'+env.DING_BASE_ID+'/sheets/'+env.DING_SHEET_ID+'/records/list');
    path.searchParams.set('operatorId',env.DING_OPERATOR_ID);
    getPage=async nextToken=>{
      const p=await post(fetcher,path.href,{fieldIdOrNames:names,maxResults:100,calcFields:false,...(nextToken?{nextToken}:{})},{'x-acs-dingtalk-access-token':a.accessToken});
      check(!p?.code&&Array.isArray(p?.records),'钉钉未返回记录列表，请核对权限和子表。');
      return {records:p.records,more:p.hasMore,next:p.nextToken};
    };
  } else {
    const api='https://qyapi.weixin.qq.com/cgi-bin/';
    const a=await request(fetcher,api+'gettoken?'+new URLSearchParams({corpid:env.WECOM_CORP_ID,corpsecret:env.WECOM_SECRET}),{method:'GET'});
    check(a?.errcode===0&&typeof a.access_token==='string'&&a.access_token,'企业微信凭证不可用。');
    getPage=async offset=>{
      const p=await post(fetcher,api+'wedoc/smartsheet/get_records?'+new URLSearchParams({access_token:a.access_token}),
        {docid:env.WECOM_DOC_ID,sheet_id:env.WECOM_SHEET_ID,key_type:'CELL_VALUE_KEY_TYPE_FIELD_TITLE',field_titles:names,offset,limit:100});
      check(p?.errcode===0&&Array.isArray(p?.records),'企业微信查询失败，请确认应用可读该智能表格。');
      return {records:p.records,more:p.has_more,next:p.next};
    };
  }
  let cursor=ding?'':0;
  const seen=new Set(),cursors=new Set(),out=[];
  for(let i=0;i<200;i++){
    const {records,more,next}=await getPage(cursor);
    check(records.length<=100&&typeof more==='boolean','分页标志异常。');
    for(const row of records){
      const ref=ding?row.id:row.record_id;
      const f=ding?row.fields:row.values;
      check(typeof ref==='string'&&/^[a-zA-Z0-9_-]{1,160}$/.test(ref)&&!seen.has(ref),'记录标识重复或缺失。');
      check(f&&typeof f==='object'&&!Array.isArray(f)&&Object.keys(f).every(k=>names.includes(k)),'办公表格返回了未配置的列，已停止。');
      out.push({ref,values:Object.fromEntries(keys.map(k=>[k,convert(k,f[fields[k]])]))});
      seen.add(ref);
    }
    if(!more)return out;
    check(records.length&&!cursors.has(next)&&(ding?typeof next==='string'&&next.length>0:Number.isSafeInteger(next)&&next>cursor),'分页中断或重复，未输出残缺记录。');
    cursors.add(next);cursor=next;
  }
  throw new IntakeError('数据超过 200 页，请先缩小授权范围。');
}
