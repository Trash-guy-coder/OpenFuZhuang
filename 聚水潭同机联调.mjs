// 聚水潭应用部署人员专用。普通员工使用“openfuzhuang.cmd”。
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {createInterface} from 'node:readline/promises';
import {Writable} from 'node:stream';
import {localGateway} from './数据准备/jst-local.mjs';
import {callbackAddress} from './数据准备/jst-callback-check.mjs';
import {childEnvironment} from './数据准备/office-cli.mjs';
import {jstClient} from './数据准备/jst-oauth-client.mjs';
import {IntakeError} from './数据准备/transport.mjs';

async function desktop(){
  if(!process.connected||!process.send)throw Error();
  const [env]=await once(process,'message',{signal:AbortSignal.timeout(12000)});
  if(!/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(env?.OFZ_JST_OAUTH_URL)||!/^[a-f0-9]{64}$/.test(env?.OFZ_JST_CLIENT_KEY))throw Error();
  await jstClient({env}).health();
  const {launchDesktop}=await import('./数据准备/office-window.mjs');
  const {createOffice,openLocal}=await import('./数据准备/office-service.mjs');
  const service=await launchDesktop({openLocal,createOffice:options=>createOffice({
    ...options,erpOptions:{env,vault:null,startJst:true},
    onClosed:()=>{options.onClosed?.();if(process.connected)process.disconnect()}
  })});
  if(!process.connected)service.close();
  else process.once('disconnect',service.close);
  process.once('SIGINT',service.close);
  process.once('SIGTERM',service.close);
}
// Windows 同机联调入口只给服务商部署人员使用。应用参数不回显，不传递给桌面或浏览器。
async function promptLocal(callbackUrl){
  if(!process.stdin.isTTY||!process.stdout.isTTY)throw Error();
  console.log('OpenFuZhuang · 聚水潭服务商同机联调');
  console.log('仅在你管理的受信任服务主机上运行。商家和业务同事请使用「打开办公取数」。');
  console.log('只输入已获批应用的参数，不输入商家密码或验证码。输入密钥时不显示字符。可按 Ctrl+C 取消。');
  let hidden=false;
  const output=new Writable({write(bytes,_,done){if(!hidden)process.stdout.write(bytes);done()}});
  const rl=createInterface({input:process.stdin,output,terminal:true,historySize:0});
  const ctrl=new AbortController();rl.once('SIGINT',()=>ctrl.abort());
  const ask=async label=>{
    process.stdout.write(label);hidden=true;
    try{return (await rl.question('',{signal:ctrl.signal})).trim()}
    finally{hidden=false;process.stdout.write('\n')}
  };
  try{
    if(!callbackUrl)callbackUrl=(await rl.question('已登记的 HTTPS 回调地址（回车略过路径自检） ',{signal:ctrl.signal})).trim();
    if(callbackUrl)callbackAddress(callbackUrl);
    const appKey=process.env.JST_APP_KEY||await ask('应用 App Key  ');
    if(!appKey)throw new IntakeError('没有输入服务商应用参数，已取消。');
    const appSecret=process.env.JST_APP_SECRET||await ask('应用 App Secret  ');
    return {appKey,appSecret,callbackUrl};
  }finally{rl.close();output.destroy()}
}
async function readConfig(){
  const port=Number(process.env.OFZ_JST_PORT||17893);
  if(!Number.isInteger(port)||port<1||port>65535)throw Error();
  const callbackUrl=process.env.OFZ_JST_CALLBACK_URL;
  if(process.argv[2]==='--interactive')return {port,...await promptLocal(callbackUrl)};
  if(process.argv.length!==2)throw Error();
  return {port,callbackUrl,appKey:process.env.JST_APP_KEY,appSecret:process.env.JST_APP_SECRET};
}
async function host(){
  const config=await readConfig();
  if(!config.appKey||!config.appSecret)throw new IntakeError('缺少获批服务商应用的参数。请由应用部署人员在受控主机完成接入。');
  const gateway=await localGateway(config);
  config.appKey=config.appSecret='';
  let child,closed=false;
  function close(){
    if(closed)return;
    closed=true;
    if(child?.connected)child.disconnect();
    gateway.close();
  }
  process.once('SIGINT',close);process.once('SIGTERM',close);
  try{
    const check=await gateway.checkCallback();
    if(closed)return;
    if(check==='reachable')console.log('已通过 HTTPS 路径检查，仍需商家本人在聚水潭授权。');
    else if(check==='unset')console.log('已建立本机内部连接。请核实聚水潭登记的回调地址可达本服务。');
    else console.log('本机未能验证 HTTPS 回调路径。请核对反向代理与登记地址。');
    console.log('正在打开聚水潭连接页。请保留此窗口，结束本批时会断开本次临时连接。');
    child=fork(fileURLToPath(import.meta.url),['--desktop'],{execArgv:[],env:childEnvironment(),
      windowsHide:true,stdio:['ignore','inherit','inherit','ipc']});
    child.once('disconnect',()=>gateway.close());
    child.send(gateway.env);
    const [code]=await once(child,'exit');
    if(code)process.exitCode=1;
  }finally{close()}
}
try{
  if(Number(process.versions.node.split('.')[0])<22)throw Error();
  if(process.argv[2]==='--desktop')await desktop();else await host();
}catch(e){
  if(process.connected)process.disconnect();
  console.error(e instanceof IntakeError?e.message:'无法启动同机联调，请检查 Node.js 22、服务端配置或默认浏览器。');
  process.exitCode=1;
}
