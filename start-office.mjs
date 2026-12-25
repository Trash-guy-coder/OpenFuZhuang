// Windows 桌面入口。只启动本机网页，等待使用者选择平台。
import {launchDesktop,desktopInstance} from './数据准备/office-window.mjs';
import {createOffice,openLocal} from './数据准备/office-service.mjs';

let instance;
try{
  if(Number(process.versions.node.split('.')[0])<22)throw Error();
  instance=await desktopInstance();
  if(!instance){
    console.log('已请求置前当前的办公取数窗口。');
  }else{
    console.log('正在打开办公取数，请保留此窗口。');
    const service=await launchDesktop({createOffice,openLocal,instance,onReady(){
      console.log('已打开办公取数。请在首页选择数据来源。');
    }});
    process.once('SIGINT',service.close);
    process.once('SIGTERM',service.close);
  }
}catch{
  instance?.release();
  console.error('无法打开本机连接页。请检查 Node.js 22 和默认浏览器。');
  process.exitCode=1;
}
