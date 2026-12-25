// 独立进程，由服务商部署在受信任的 HTTPS 反向代理后。不要在员工电脑分发服务商密钥。
import {createJstGateway} from './数据准备/jst-oauth-gateway.mjs';
import {jstClient} from './数据准备/jst-oauth-client.mjs';
import {checkNewRoute} from './数据准备/jst-callback-check.mjs';
import {IntakeError} from './数据准备/transport.mjs';

async function main(){
  const args=process.argv.slice(2);
  if(args.length>1||args.length&&!['--check','--check-client','--check-callback','--help'].includes(args[0]))throw Error();
  if(args[0]==='--help'){
    console.log('无参数启动服务。--check 在服务端离线检查配置格式。--check-client 从工作台电脑检查内部连接。');
    console.log('--check-callback 在服务启动前临时验证 OFZ_JST_CALLBACK_URL 指向的 HTTPS 回调，不需要商家或应用凭证。');
    return;
  }
  if(args[0]==='--check-client'){
    const client=jstClient({env:process.env});
    if(!client.info.oauthHost){
      console.error('本机缺少有效的内部授权服务地址或连接密钥。仍可直接导表清洗。');
      process.exitCode=1;return;
    }
    try{
      await client.health();
      console.log('内部授权服务通信正常。未发起商家登录，未验证公开回调或读取商品。');
    }catch{
      console.error('未连通内部授权服务，请检查网络、服务地址和内部连接密钥。');
      process.exitCode=1;
    }
    return;
  }
  const {JST_APP_KEY:appKey,JST_APP_SECRET:appSecret,OFZ_JST_CLIENT_KEY:clientKey,OFZ_JST_PORT='17893'}=process.env;
  const port=Number(OFZ_JST_PORT);
  if(!/^\d+$/.test(OFZ_JST_PORT)||port<1||port>65535)throw Error();
  const callbackUrl=process.env.OFZ_JST_CALLBACK_URL;
  if(args[0]==='--check-callback'){
    try{
      await checkNewRoute(port,callbackUrl);
      console.log('该 HTTPS 路径已回到本机临时检查服务。尚未验证聚水潭实际回调和商家权限。');
    }catch(e){
      console.error(e instanceof IntakeError?e.message:'未能完成回调路径检查。');process.exitCode=1;
    }
    return;
  }
  const server=createJstGateway({appKey,appSecret,clientKey,callbackUrl});
  if(args[0]==='--check'){
    server.close();
    console.log('服务端配置格式通过。未联网，应用审批、回调和商家权限仍需联调。');
    return;
  }
  server.on('error',()=>{console.error('聚水潭授权服务无法启动，请检查监听端口。');process.exitCode=1});
  server.listen(port,'127.0.0.1',()=>console.log('聚水潭授权服务已启动，仅监听本机端口 '+port+'。'));
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>{
    server.close();server.closeAllConnections();
  });
}
try{await main()}catch{
  console.error('请按《聚水潭OAuth接入》配置服务商应用、内部连接密钥与本机端口。');
  process.exitCode=1;
}
