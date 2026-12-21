// 仅在用户启动后轮询指定的一个本地文件。配置不会在运行中自动替换。
import {lstat,readFile,realpath} from 'node:fs/promises';
import {dirname,resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {validate,collect,save} from './collect.mjs';
import {check,IntakeError} from './transport.mjs';

export function createMonitor(config,folder,root){
  const c=structuredClone(config);
  const schema=validate(c);
  check(schema.channel&&!schema.api,'只允许监测已指定的渠道报表文件。');
  const file=join(folder,c.file);
  let last='',candidate='';
  async function fingerprint(){
    const info=await lstat(file);
    check(info.isFile()&&!info.isSymbolicLink()&&info.size<=8388608&&info.size>0,'文件未就绪或超出范围。');
    return createHash('sha256').update(await readFile(file)).digest('hex');
  }
  return async function tick(){
    const sig=await fingerprint();
    if(sig===last){candidate='';return 'unchanged'}
    if(sig!==candidate){candidate=sig;return 'waiting'}
    const result=await collect(c,{folder,fetcher:()=>{throw new IntakeError('本地监测禁止联网。')}});
    if(await fingerprint()!==sig){candidate='';return 'waiting'}
    await save(result,root);last=sig;
    return result.run;
  };
}
async function main(){
  const [config,dest]=process.argv.slice(2);
  check(config&&dest&&process.argv.length===4,'用法：node 数据准备/watch.mjs 配置.json 输出目录');
  const path=await realpath(config);
  check((await lstat(path)).size<=1048576,'配置过大。');
  const c=JSON.parse((await readFile(path,'utf8')).replace(/^\uFEFF/,''));
  const tick=createMonitor(c,dirname(path),resolve(dest));
  console.log('正在监测指定报表。每 10 秒检查一次，按 Ctrl+C 停止。');
  let previous='';
  for(;;){
    try{
      const result=await tick();
      if(typeof result==='object')console.log(result.report+' 已保存，保留 '+result.kept+'，待核 '+result.held+'。');
      previous='';
    }catch(e){
      const msg=e instanceof IntakeError?e.message:'等待指定文件或输出目录可用。';
      if(msg!==previous)console.error(msg);
      previous=msg;
    }
    await sleep(10000);
  }
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(e=>{
  console.error(e instanceof IntakeError?e.message:'请检查本地配置。');process.exitCode=1;
});
