// Windows 桌面入口。只启动本机网页，等待使用者选择平台。
import {launchDesktop,desktopInstance} from './数据准备/office-window.mjs';
import {createOffice,openLocal} from './数据准备/office-service.mjs';

let instance;
try{
  if(Number(process.versions.node.split('.')[0])<22)throw Error();
  instance=await desktopInstance();
  if(!instance){
    console.log('已请求置前当前的 openfuzhuang 窗口。');
  }else{
    console.log('正在启动 openfuzhuang，请保留此窗口。');
    const service=await launchDesktop({createOffice,openLocal,instance,onReady(){
      console.log('已打开 openfuzhuang。请在首页拖入报表或选择数据来源。');
    }});
    process.once('SIGINT',service.close);
    process.once('SIGTERM',service.close);
  }
}catch{
  instance?.release();
  console.error('未能打开 openfuzhuang。请先完整解压，并检查电脑的默认浏览器。');
  process.exitCode=1;
}
