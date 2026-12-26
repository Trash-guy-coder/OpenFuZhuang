// 入口仅依赖 Node 内置模块。应用文件缺失时也能显示修复提示。
import {realpathSync,writeFileSync} from 'fs';
import {homedir,tmpdir} from 'os';
import {join,isAbsolute} from 'path';
import {randomBytes} from 'crypto';

const tips={
  NODE_TOO_OLD:'Node.js 版本过低。请安装 Node.js 22 或更新版本，或使用完整免安装包。',
  MISSING_FILES:'缺少启动文件。请把压缩包全部解压到新文件夹，保留启动文件旁的 app 目录。',
  PERMISSION:'目录或文件无访问权限。请移到本人可读写的本机目录，检查临时目录和个人目录权限。',
  DISK_FULL:'磁盘空间不足。请在系统盘和临时目录所在磁盘留出空间后重试。',
  BROWSER:'无法打开浏览器。请确认 Chrome 或 Edge 能正常打开网页，并在系统设置中指定默认浏览器。',
  LOCAL_SERVICE:'本机连接未能建立。请先检查已有窗口，再核对本机回环连接权限。',
  UNKNOWN:'启动未完成。请重新解压到本机新目录，仍有问题时可将诊断文件交给维护人员。'
};
function problem(code){
  if(code==='OFZ_BROWSER')return 'BROWSER';
  if(['ENOENT','ENOTDIR','EISDIR','ERR_MODULE_NOT_FOUND','MODULE_NOT_FOUND'].includes(code))return 'MISSING_FILES';
  if(['EACCES','EPERM','EROFS'].includes(code))return 'PERMISSION';
  if(['ENOSPC','EDQUOT'].includes(code))return 'DISK_FULL';
  if(['EADDRINUSE','EADDRNOTAVAIL','ECONNREFUSED'].includes(code))return 'LOCAL_SERVICE';
  return 'UNKNOWN';
}
// 仅记录固定分类和时间。异常对象、原始错误码、命令行与环境变量都不写入。
function failure(reason){
  process.exitCode=1;
  console.error('未能打开 openfuzhuang。'+tips[reason]);
  const content=['OpenFuZhuang','UTC '+new Date().toISOString(),reason,tips[reason],''].join('\n');
  for(const [where,locate] of [['系统临时目录',tmpdir],['个人主目录',homedir]]){
    try{
      const dir=locate();
      if(!isAbsolute(dir)||/^[/\\]{2}/.test(dir))continue;
      const local=realpathSync(dir);
      if(/^[/\\]{2}/.test(local))continue;
      const name='OpenFuZhuang-start-'+randomBytes(8).toString('hex')+'.txt';
      writeFileSync(join(local,name),content,{flag:'wx',mode:0o600});
      console.error('诊断文件已保存到'+where+'，文件名为 '+name+'。仅保存在本机。');
      return;
    }catch{}
  }
  console.error('本机目录无法写入，未保存诊断文件。诊断代码 '+reason);
}
async function main(){
  if(Number(process.versions.node.split('.')[0])<22)return failure('NODE_TOO_OLD');
  let instance;
  try{
    const {launchDesktop,desktopInstance}=await import('./数据准备/office-window.mjs');
    const {createOffice,openLocal}=await import('./数据准备/office-service.mjs');
    instance=await desktopInstance();
    if(!instance){
      console.log('已请求置前当前的 openfuzhuang 窗口。');
      return;
    }
    console.log('正在启动 openfuzhuang，请保留此窗口。');
    const service=await launchDesktop({createOffice,openLocal,instance,
      onLaunchError:()=>failure('BROWSER'),
      onReady(){console.log('已打开 openfuzhuang。请在首页拖入报表或选择数据来源。')}
    });
    process.once('SIGINT',service.close);
    process.once('SIGTERM',service.close);
  }catch(error){
    if(instance)instance.release();
    failure(problem(error&&error.code));
  }
}
main();
