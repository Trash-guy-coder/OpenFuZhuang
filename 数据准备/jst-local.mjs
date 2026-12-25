// 仅用于服务商在受控主机联调。独立服务进程管理应用凭证，工作台仅接收临时内部连接。
import {randomBytes} from 'node:crypto';
import {createJstGateway} from './jst-oauth-gateway.mjs';
import {jstClient} from './jst-oauth-client.mjs';
import {check,IntakeError} from './transport.mjs';

export async function localGateway({appKey,appSecret,callbackUrl,port=17893},{fetcher,callbackFetch}={}){
  check(Number.isInteger(port)&&port>=0&&port<=65535,'请核对本机端口。');
  const clientKey=randomBytes(32).toString('hex');
  const server=createJstGateway({appKey,appSecret,clientKey,callbackUrl,fetcher,callbackFetch});
  try{
    await new Promise((resolve,reject)=>{
      server.once('error',()=>reject(new IntakeError('服务端口不可用，请检查是否已有授权服务。')));
      server.listen(port,'127.0.0.1',resolve);
    });
    const url='http://127.0.0.1:'+server.address().port;
    const env={OFZ_JST_CLIENT_KEY:clientKey,OFZ_JST_OAUTH_URL:url};
    const client=jstClient({env});
    await client.health();
    return {env,checkCallback:()=>client.checkCallback(),close(){
      if(server.listening){server.close();server.closeAllConnections()}
    }};
  }catch(e){
    if(server.listening){server.close();server.closeAllConnections()}
    throw e;
  }
}
