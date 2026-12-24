// Windows 桌面入口。只启动本机网页，等待使用者选择平台。
import {openWindow} from './数据准备/office-window.mjs';
import {createOffice,openLocal} from './数据准备/office-service.mjs';

let service,retry,workbench,visible=false,fallback=false;
function onVisible(fullscreen){
  visible=true;clearTimeout(retry);
  console.log(fullscreen?'已全屏打开办公取数。按 F11 可退出全屏。':'已打开连接页。请在浏览器选择飞书、钉钉或企业微信。');
}
async function useBrowser(){
  if(visible||fallback)return;
  fallback=true;
  await openLocal(service.address);
}
try{
  if(Number(process.versions.node.split('.')[0])<22)throw Error();
  service=await createOffice({autoLaunch:false,onVisible,full:true,desktop:true,
    onAuthorized:()=>workbench?.activate()});
  process.once('SIGINT',()=>service.close());
  process.once('SIGTERM',()=>service.close());
  console.log('正在打开办公取数，请保留此窗口。');
  workbench=await openWindow(service.address,{onExit(){
    if(fallback)return;
    if(visible)service.close();
    else useBrowser().catch(()=>service.close());
  }});
  if(!workbench)await useBrowser();
  else if(!visible){
    retry=setTimeout(()=>{
      if(!visible&&service.status().state==='idle')useBrowser().catch(()=>{
        console.error('无法打开连接页，请检查系统默认浏览器后重新启动。');
      });
    },15000);
    retry.unref();
  }
}catch{
  service?.close();
  console.error('无法打开本机连接页。请检查 Node.js 22 和默认浏览器。');
  process.exitCode=1;
}
