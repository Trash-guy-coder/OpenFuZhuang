// 固定官方地址。禁止重定向、记录凭证或回显接口正文。
export class IntakeError extends Error {}
export function check(ok,msg){if(!ok)throw new IntakeError(msg)}
// dws 在明确成功的回执上也会给出 error: {}。仅处理最外层的空占位，
// 不改变业务数据、子表、其他平台或失败回执，后续仍须核对完整性与分页。
export function officeReadReply(source,reply){
  if(source!=='dingtalk'||reply?.success!==true||reply.status!=='success'||reply.ok===false||
    reply.warning||reply.partial||reply.partialSuccess||reply.partial_success||reply.truncated||
    reply.complete===false||reply.errors?.length)return reply;
  const {error,...rest}=reply;
  return error&&typeof error==='object'&&!Array.isArray(error)&&Object.keys(error).length===0?rest:reply;
}
export const asText=id=>String(id===null||id===undefined?'':id).trim();
export async function request(fetcher,url,options) {
  const u=new URL(url);
  check(u.protocol==='https:'&&!u.port&&!u.username&&!u.password&&[
    'api.oceanengine.com','api.dingtalk.com','qyapi.weixin.qq.com','openapi.jushuitan.com','gw.superboss.cc',
    'api.wangdian.cn','eco.taobao.com','openapi-fxg.jinritemai.com'].includes(u.hostname),'未识别的接口地址。');
  try{
    const res=await fetcher(u.href,{...options,redirect:'error',signal:AbortSignal.timeout(20000)});
    if(!res.ok||Number(res.headers?.get('content-length'))>12582912)throw Error();
    const text=await res.text();
    if(text.length>12582912)throw Error();
    return JSON.parse(text,(k,v,ctx)=>{
      if(typeof v==='number'&&Number.isInteger(v)&&!Number.isSafeInteger(v)){
        if(!/^-?\d+$/.test(ctx?.source||''))throw Error();
        return ctx.source;
      }
      return v;
    });
  }catch{throw new IntakeError('读取失败，请检查授权、网络、接口限额和返回格式。未保存半批数据。')}
}
export const post=(fetcher,url,body,headers={})=>request(fetcher,url,{method:'POST',
 headers:{'Content-Type':'application/json; charset=utf-8',...headers},body:JSON.stringify(body)});
export const form=(fetcher,url,fields)=>request(fetcher,url,{method:'POST',
 headers:{'Content-Type':'application/x-www-form-urlencoded; charset=utf-8'},body:new URLSearchParams(fields)});
export function required(env,names){
 check(names.every(k=>typeof env[k]==='string'&&env[k].trim()&&env[k].length<=8192&&!/[\r\n]/.test(env[k])),
 '缺少本机授权参数，请按接入说明配置环境变量。');
}
