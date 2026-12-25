// 一次只取预览过的商品图片。传输层只收到目标地址，不接触表格、登录状态或 ERP 凭据。
import {BlockList,isIP} from 'node:net';
import {lookup} from 'node:dns/promises';
import {request,Agent} from 'node:https';
import {addAbortListener} from 'node:events';

const MiB=1024*1024;
export const remoteImageLimit=16*MiB;
const unavailable='无法连接图片来源，请稍后重试';
const outside='仅支持公网图片网站的 HTTPS 链接';
const noAccess='链接需要登录、已过期或无权访问';
const tooLarge='单张链接图片超过 16 MiB';
const missing='图片已失效或不存在';
const wrongType='返回内容不是受支持的静态商品图片';
const redirect='链接跳转到其他网站或跳转异常，未继续访问';
const timeout='图片下载超时，请稍后重试';
class ImageProblem extends Error{
  constructor(reason,retry=false){super(reason);this.retry=retry}
}
function fail(reason,retry=false){throw new ImageProblem(reason,retry)}

// 使用公网单播地址。除私有地址、回环与链路本地外，也排除转换、保留及特殊用途地址。
const denied=new BlockList(),public6=new BlockList();
for(const range of ['0.0.0.0/8','10.0.0.0/8','100.64.0.0/10','127.0.0.0/8','169.254.0.0/16',
  '172.16.0.0/12','192.0.0.0/24','192.0.2.0/24','192.31.196.0/24','192.52.193.0/24','192.88.99.0/24',
  '192.168.0.0/16','192.175.48.0/24','198.18.0.0/15','198.51.100.0/24','203.0.113.0/24','224.0.0.0/3',
  '2001::/23','2001:db8::/32','2002::/16','2620:4f:8000::/48','3fff::/20']){
  const [subnet,bits]=range.split('/');
  denied.addSubnet(subnet,Number(bits),isIP(subnet)===6?'ipv6':'ipv4');
}
public6.addSubnet('2000::',3,'ipv6');
export function publicAddress(address){
  if(typeof address!=='string'||address.includes('%'))return false;
  const family=isIP(address);
  return family===4?!denied.check(address,'ipv4'):family===6&&public6.check(address,'ipv6')&&!denied.check(address,'ipv6');
}
const restricted=/(?:^|\.)(?:localhost|localdomain|local|lan|internal|intranet|invalid|test|corp|private|example|arpa|home|onion|alt|example\.(?:com|net|org))$/i;
const sensitive=/^(?:(?:access|refresh|auth|id|security|verification|login|user|bearer|csrf|oauth)?token|cookie|password|pwd|passwd|secret|clientsecret|appsecret|authorization|auth|session(?:id)?|sid|key|apikey|appkey|ticket|jwt|credential|privatekey|bearer|signaturetoken)$/i;
export function imageTarget(raw){
  if(typeof raw!=='string'||raw.length>4096||!(/^(?:https?:)?\/\/[^/]/i.test(raw))||/[\u0000-\u0020\u007f\\]|%(?:0d|0a|00)/i.test(raw))
    return {issue:outside};
  let url;
  try{url=new URL(raw.startsWith('//')?'https:'+raw:raw)}catch{return {issue:outside}}
  const host=url.hostname;
  if(!host.includes('.')||host.length>253||isIP(host)||restricted.test(host)||host.split('.').some(x=>
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(x))||!/[a-z]/.test(host.split('.').at(-1))||
    url.username||url.password||url.port||/@/.test(raw.split('/')[2]))return {issue:outside};
  if([...url.searchParams.keys()].some(k=>sensitive.test(k.replace(/[^a-z\d]/gi,''))||/(?:token|password|secret|credential|authorization|sessionid)$/i.test(k.replace(/[^a-z\d]/gi,'')))||
    /(?:^|\/)(?:oauth2?|login|logout|authorize|access_token|session|callback)(?:\/|$)/i.test(url.pathname))
    return {issue:'含登录或凭据参数，未请求该链接'};
  // 旧报表的 HTTP 和 // 地址只尝试 HTTPS，不携带片段，也不回退到明文。
  url.protocol='https:';url.hash='';
  if(url.protocol!=='https:'||url.port||url.href.length>8192)return {issue:outside};
  return {host,url:url.href};
}
function resolveWithin(host,signal,resolver){
  signal.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const abort=addAbortListener(signal,()=>reject(signal.reason));
    Promise.resolve().then(()=>resolver(host+'.',{all:true,verbatim:true}))
      .then(resolve,reject).finally(()=>abort[Symbol.dispose]());
  });
}
// 直接连接已核验的地址。证书和 Host 仍按原域名校验，不让 HTTP 客户端再次解析域名。
function getImage(options){
  return new Promise((resolve,reject)=>{
    const req=request(options,resolve);
    req.on('error',reject);req.end();
  });
}
// 部分本机网络代理为公网域名返回基准测试网段占位地址。绝不直连该地址。
// 只将固定图片站的静态资源交给用户已有的回环 HTTPS 代理，目的域名和端口不可由表格改变。
const cdnHost='img.alicdn.com';
const staticPath=url=>url.hostname===cdnHost&&!url.search&&/^\/(?:imgextra\/|bao\/uploaded\/|i[0-9]\/)[a-z0-9.!_/-]+\.(?:jpe?g|png|webp)$/i.test(url.pathname)&&
  !url.pathname.includes('..')&&!url.pathname.includes('//');
function localCdnAgent(url,addresses,env){
  if(!staticPath(url)||!addresses.some(a=>/^198\.(?:18|19)\./.test(a?.address)))return;
  if(!addresses.every(({address:s})=>isIP(s)===4?/^198\.(?:18|19)\./.test(s):isIP(s)===6&&/^fdfe:dcba:9876:/i.test(s)))return;
  const [major,minor]=process.versions.node.split('.').map(Number);
  if(!(major===22&&minor>=21||major===24&&minor>=5||major>=25))return;
  let proxy;
  try{proxy=new URL(env.https_proxy||env.HTTPS_PROXY)}catch{return}
  if(proxy.protocol!=='http:'||!['127.0.0.1','[::1]'].includes(proxy.hostname)||Number(proxy.port)<=1023||
    proxy.username||proxy.password||proxy.pathname!=='/'||proxy.search||proxy.hash)return;
  const excluded=env.no_proxy||env.NO_PROXY||'';
  if(excluded.split(',').some(s=>{
    const name=s.trim().toLowerCase().replace(/:443$/,'').replace(/^\*?\./,'');
    return name==='*'||name===cdnHost||name&&cdnHost.endsWith('.'+name);
  }))return;
  return new Agent({proxyEnv:{HTTPS_PROXY:proxy.href,NO_PROXY:excluded},keepAlive:false,maxSockets:1,maxCachedSessions:0});
}
// 代理环境不允许客户端退回本地解析或直连。浏览器、平台登录态和代理凭据不参与。
function noDirect(_host,_options,cb){cb(new ImageProblem(outside))}
async function consume(url,address,signal,get,limit,agent){
  signal.throwIfAborted();
  if(agent&&!staticPath(url))fail(redirect);
  const res=await get({protocol:'https:',method:'GET',hostname:agent?cdnHost:address,port:443,servername:url.hostname,
    path:url.pathname+url.search,agent:agent||false,...(agent?{lookup:noDirect}:{}),signal,rejectUnauthorized:true,minVersion:'TLSv1.2',maxHeaderSize:16384,
    headers:{Host:url.hostname,Accept:'image/jpeg, image/png, image/webp','Accept-Encoding':'identity',Connection:'close'}});
  const abort=addAbortListener(signal,()=>res.destroy());
  try{
    signal.throwIfAborted();
    const {headers,statusCode:status}=res;
    if([301,302,303,307,308].includes(status)){
      const loc=headers.location;
      if(typeof loc!=='string'||!loc||loc.length>4096||/[\x00-\x20\\]/.test(loc))fail(redirect);
      let next;
      try{next=new URL(loc,url)}catch{fail(redirect)}
      if(next.origin!==url.origin)fail(redirect);
      const checked=imageTarget(next.href);
      if(!checked.url||checked.host!==url.hostname)fail(redirect);
      return {next:checked.url};
    }
    if([401,403,407].includes(status))fail(noAccess);
    if([404,410].includes(status))fail(missing);
    if(status===429)return {issue:'来源网站请求过多，请稍后重试',retry:true,slow:true};
    if(status!==200)fail('未取得完整图片，来源网站返回异常',status>=500);
    const type=String(headers['content-type']||'').split(';')[0].trim().toLowerCase();
    if(!['image/jpeg','image/jpg','image/png','image/webp','application/octet-stream'].includes(type)||
       headers['content-encoding']&&headers['content-encoding'].toLowerCase()!=='identity'||headers['content-range'])fail(wrongType);
    const length=headers['content-length'];
    if(length!==undefined&&!/^[1-9]\d*$/.test(length))fail(wrongType);
    if(Number(length)>limit)fail(limit===remoteImageLimit?tooLarge:'本批图片达到读取上限，请分批导入');
    const parts=[];let used=0;
    for await(const chunk of res){
      signal.throwIfAborted();
      if((used+=chunk.length)>limit)fail(limit===remoteImageLimit?tooLarge:'本批图片达到读取上限，请分批导入');
      parts.push(chunk);
    }
    if(!used||res.complete===false||length!==undefined&&used!==Number(length))fail('图片传输不完整，请稍后重试',true);
    return {bytes:Buffer.concat(parts,used),mime:type==='image/jpg'?'image/jpeg':type};
  }finally{abort[Symbol.dispose]();res.destroy()}
}
export async function requestPicture(target,{signal,limit=remoteImageLimit,resolver=lookup,get=getImage,timeoutMs=15000,env=process.env}={}){
  const deadline=AbortSignal.timeout(timeoutMs);
  const active=signal?AbortSignal.any([deadline,signal]):deadline;
  let proxy;
  try{
    const first=imageTarget(target);
    if(!first.url)fail(first.issue);
    const addresses=await resolveWithin(first.host,active,resolver);
    if(!Array.isArray(addresses)||!addresses.length)fail(unavailable,true);
    if(addresses.some(x=>!publicAddress(x?.address))){
      proxy=localCdnAgent(new URL(first.url),addresses,env);
      if(!proxy)fail('网站解析结果含非公网或保留地址，请检查网络或改用图片 ZIP');
    }
    const address=proxy?undefined:(addresses.find(x=>isIP(x.address)===4)||addresses[0]).address;
    const seen=new Set();
    let current=first.url;
    for(let i=0;i<=2;i++){
      if(seen.has(current))fail(redirect);
      seen.add(current);
      const reply=await consume(new URL(current),address,active,get,Math.min(remoteImageLimit,limit),proxy);
      if(!reply.next)return reply;
      current=reply.next;
    }
    fail(redirect);
  }catch(e){
    if(signal?.aborted)throw signal.reason;
    if(deadline.aborted)return {issue:timeout,retry:true};
    return e instanceof ImageProblem?{issue:e.message,retry:e.retry}:{issue:unavailable,retry:true};
  }finally{proxy?.destroy()}
}
