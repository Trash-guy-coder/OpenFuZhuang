#!/usr/bin/env node
// node 办公取数.mjs --mcp 供桌面助手使用。stdio 只返回进度和汇总。
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {createOffice,validatePreset} from './数据准备/office-service.mjs';
import {localDriver} from './数据准备/office-cli.mjs';
import {demoBatch} from './数据准备/office-batch.mjs';
import {only,reports,limits} from './数据准备/office-records.mjs';
import {IntakeError} from './数据准备/transport.mjs';
const serverInfo={name:'openfuzhuang-office',version:'0.15.0'};
const legacy=['2025-11-25','2025-06-18','2025-03-26','2024-11-05'],modern='2026-07-28';
const capabilities={tools:{listChanged:false}};
const instructions='用户要求读取办公表时调用 office_read，在本机页面选表和授权。不要索取链接、口令、验证码或原文。用户操作后用 office_status 查进展。只报告实际完成的计数，演练要注明模拟。';
const schema=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const session={type:'string',pattern:'^[a-f0-9]{32}$'};
const readSchema=schema({tables:{type:'array',minItems:1,maxItems:limits.tables,description:'可选，只预选来源与资料类型。未指定时请省略。多张表须属于同一品牌。',
  items:schema({source:{type:'string',enum:['feishu','dingtalk','wecom']},report:{type:'string',enum:['auto',...reports.map(r=>r.id)],description:'未指定资料类型时省略，按列名预选。'+reports.map(r=>r.id+' '+r.name).join('，')}},['source'])}});
const tool=(name,title,description,inputSchema,readOnlyHint,openWorldHint)=>({name,title,description,inputSchema,
  annotations:{readOnlyHint,destructiveHint:false,idempotentHint:readOnlyHint,openWorldHint}});
const tools=[
  tool('office_read','在本机选择并授权办公表','打开本机确认页。支持飞书多维表格、钉钉 AI 表格、企业微信智能表格。用户在页面授权后按选定列批量读取和整理。未确认不读记录，不接受网址和口令。',readSchema,false,true),
  tool('office_status','查看本批进度','查同一个 session 的进度或完成统计。没有 done 时不可声称已读完。无法返回原始内容。',schema({session},['session']),true,false),
  tool('office_cancel','停止本批','用户要求停止时关闭本次确认页，终止在途读取。不会撤销平台账号授权或删除已完成的本机文件。',schema({session},['session']),false,false)
];
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const hints={idle:'请在本机页面选择表格和授权。',login:'请在平台完成登录。',headers:'正在读取表头。',ready:'请在本机确认要读取的列。',reading:'正在分页读取。',cleaning:'正在本机整理。',
  done:'已完成。请在本机页面打开本批文件夹，核对后使用。',error:'请查看本机页面提示，处理后重试。',cancelled:'本次已停止。',expired:'本次已过期，请重新打开。'};
const content=(status,isError=false)=>({content:[{type:'text',text:JSON.stringify(status)}],isError});
export function protocol(open=createOffice){
  let current,phase='new',ended=false;
  function exit(){ended=true;current?.close()}
  async function dispatch(m){
    const id=(typeof m?.id==='string'||Number.isSafeInteger(m?.id))?m.id:null;
    const response={jsonrpc:'2.0',id};
    const error=(code,message,data)=>({...response,error:{code,message,...(data?{data}:{})}});
    const bad=()=>error(-32602,'参数不符合要求。请勿传入令牌、路径、链接或业务内容。');
    if(!object(m)||m.jsonrpc!=='2.0'||typeof m.method!=='string'||('id' in m&&id===null))return error(-32600,'Invalid Request');
    const p=m.params??{};
    if(!('id' in m)){
      if(m.method==='notifications/initialized'&&phase==='sent')phase='ready';
      return;
    }
    if(!object(p))return bad();
    const ns='io.modelcontextprotocol/';
    const ver=p._meta?.[ns+'protocolVersion'];
    const recent=ver!==undefined||m.method==='server/discover';
    if(ver!==undefined&&ver!==modern)return error(-32022,'Unsupported protocol version',{supported:[modern,...legacy],requested:typeof ver==='string'?ver.slice(0,40):''});
    const result=r=>({...response,result:recent?{...r,resultType:'complete',_meta:{[ns+'serverInfo']:serverInfo}}:r});
    const cache={ttlMs:0,cacheScope:'private'};
    if(m.method==='server/discover')return result({supportedVersions:[modern,...legacy],capabilities,instructions,...cache});
    if(m.method==='initialize'){
      if(phase!=='new'||typeof p.protocolVersion!=='string')return bad();
      phase='sent';
      return result({protocolVersion:legacy.includes(p.protocolVersion)?p.protocolVersion:legacy[0],capabilities,serverInfo,instructions});
    }
    if(m.method==='ping')return result({});
    if(!recent&&phase!=='ready')return error(-32002,'Not initialized');
    if(m.method==='tools/list')return result({tools,...(recent?cache:{})});
    if(m.method!=='tools/call')return error(-32601,'Method not found');
    const a=p.arguments===undefined?{}:p.arguments;
    if(!object(a)||!only(p,['name','arguments','_meta']))return bad();
    if(p.name==='office_read'){
      if(!only(a,['tables']))return bad();
      try{if(Object.hasOwn(a,'tables'))validatePreset(a.tables)}catch{return bad()}
      if(current&&!['done','cancelled','expired'].includes(current.status().state)){
        const prior=current.status();
        return result(content({...prior,message:'本机已有一批在处理。保留原来的选表，不会增加或更改范围。'+hints[prior.state]}));
      }else{
        current?.close();
        try{current=await open({preset:a.tables})}
        catch{return result(content({state:'error',message:'本机确认页未启动。请在桌面环境运行 node 办公取数.mjs --open。'},true))}
        if(ended){current.close();return}
      }
    }else if(['office_status','office_cancel'].includes(p.name)){
      if(!only(a,['session'])||typeof a.session!=='string'||!current||current.status().session!==a.session)return bad();
      if(p.name==='office_cancel')current.close();
    }else return bad();
    const data=current.status();
    return result(content({...data,message:hints[data.state]},data.state==='error'));
  }
  return {dispatch,exit};
}
export async function stdio(input=process.stdin,output=process.stdout){
  const server=protocol();
  const send=obj=>{if(obj)output.write(JSON.stringify(obj)+'\n')};
  const stop=()=>{server.exit();input.destroy()};
  process.once('SIGINT',stop);process.once('SIGTERM',stop);
  let line='',discard=false;
  input.setEncoding('utf8');
  try{
    for await(const chunk of input){
      const lines=chunk.split('\n');
      for(let i=0;i<lines.length;i++){
        if(!discard)line+=lines[i];
        if(line.length>65536){discard=true;line=''}
        if(i===lines.length-1)break;
        if(discard)send({jsonrpc:'2.0',id:null,error:{code:-32600,message:'Request too large'}});
        else if(line.trim()){
          let req;
          try{req=JSON.parse(line)}catch{send({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Parse error'}})}
          if(req!==undefined){
            try{send(await server.dispatch(req))}catch{send({jsonrpc:'2.0',id:null,error:{code:-32603,message:'Internal error'}})}
          }
        }
        line='';discard=false;
      }
    }
  }finally{server.exit();process.off('SIGINT',stop);process.off('SIGTERM',stop)}
}
async function main(args){
  if(Number(process.versions.node.split('.')[0])<22)throw new IntakeError('请先安装 Node.js 22 或更新版本。');
  if(args.length===1&&args[0]==='--mcp')return stdio();
  if(args.length===1&&args[0]==='--config'){
    const server={command:process.execPath,args:[fileURLToPath(import.meta.url),'--mcp']};
    console.log(JSON.stringify({mcpServers:{openfuzhuang:server}},null,2));
    return;
  }
  if(args.length===1&&args[0]==='--check'){
    const providers=(await localDriver()).providers();
    const installed=Object.fromEntries(Object.entries(providers).map(([id,p])=>[id,p.installed]));
    console.log(JSON.stringify({version:serverInfo.version,installed,loginChecked:false}));
    return;
  }
  if(args.length===1&&args[0]==='--open'){
    try{await createOffice({full:true});console.log('请在本机浏览器继续。结束后点「结束本批」或在此按 Ctrl+C。')}
    catch{throw new IntakeError('请在有桌面浏览器的电脑上启动，或在本机终端使用 --link。')}
  }else if(args.length===1&&args[0]==='--link'){
    const task=await createOffice({autoLaunch:false,full:true});
    console.log('本机一次性地址，仅供本人打开，勿转发或放入聊天。\n'+task.address);
  }else if(args.length===1&&args[0]==='--demo'){
    console.log(JSON.stringify((await demoBatch()).summary));
  }else{
    console.log('用法  node 办公取数.mjs --open  打开本机确认页\n      node 办公取数.mjs --mcp   启动 MCP stdio\n      node 办公取数.mjs --check  检查三家工具是否安装，不登录\n      node 办公取数.mjs --config 显示本机 MCP 配置，请留在本机\n      node 办公取数.mjs --demo  仅在用户目录 OpenFuZhuang-Data/办公取数 写入模拟演练结果\n      node 办公取数.mjs --link  只在本人终端展示临时地址');
    if(args.length&&args[0]!=='--help')process.exitCode=1;
  }
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))main(process.argv.slice(2)).catch(e=>{
  process.stderr.write((e instanceof IntakeError?e.message:'未完成。请核对本地环境。')+'\n');
  process.exitCode=1;
});
