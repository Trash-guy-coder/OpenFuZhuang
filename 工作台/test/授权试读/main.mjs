#!/usr/bin/env node
// 开发及企业试用入口。默认仅显示用法，--open 需本人操作浏览器。
import {readFile,writeFile,mkdir,lstat} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {localDriver} from '../../../数据准备/office-cli.mjs';
import {openLocal,serveLocalPage} from '../../../数据准备/office-service.mjs';
import {makeSheets,sources,trialCode} from './trial.mjs';
import {createTrial,inactivity} from './session.mjs';

const codeFile='本机试读编号.txt';
const allowed=/^[A-Z]{10}$/;
export async function prepareKit(folder,platform){
  if(platform&&!sources.includes(platform))throw Error('platform');
  const code=trialCode(),sheets=makeSheets(code);
  await mkdir(folder,{mode:0o700});
  await writeFile(join(folder,codeFile),code+'\n',{flag:'wx',mode:0o600});
  for(const s of (platform?[platform]:sources))await writeFile(join(folder,sheets[s].name),sheets[s].bytes,{flag:'wx',mode:0o600});
}
export async function readKit(folder){
  const target=join(folder,codeFile),file=await lstat(target);
  if(!file.isFile()||file.isSymbolicLink()||file.size>16)throw Error('kit');
  const text=(await readFile(target,'utf8')).trim();
  if(!allowed.test(text))throw Error('kit');
  return makeSheets(text);
}
export async function startTrial({sheets=makeSheets(),driver,localEnv,launch=openLocal,autoLaunch=true,ttl=inactivity,platform}={}){
  const files=[['/','index.html','text/html'],['/office.css','../../../数据准备/office.css','text/css'],
    ['/trial.css','trial.css','text/css'],['/trial.js','trial.js','text/javascript']];
  const assets=new Map(await Promise.all(files.map(async([key,name,mime])=>
    [key,[mime,await readFile(new URL(name,import.meta.url))]])));
  let timer,closed=false;
  function touch(){
    if(closed)return;
    clearTimeout(timer);timer=setTimeout(close,ttl);timer.unref();
  }
  const test=await createTrial({sheets,driver,localEnv,onActivity:touch,platform});
  const page=await serveLocalPage(assets,async o=>{
    if(o?.action==='close'&&Object.keys(o).length===1){
      setImmediate(close);
      return {closed:true};
    }
    return test.action(o);
  });
  function close(){
    if(closed)return;
    closed=true;clearTimeout(timer);test.close();page.close();
  }
  touch();
  if(autoLaunch){
    try{await launch(page.address)}catch{close();throw Error('launch')}
  }
  return {close,address:page.address};
}
async function main(args){
  if(Number(process.versions.node.split('.')[0])<22)throw Error('node');
  let platform;
  if(args[0]==='--source'){
    platform=args[1];
    if(!sources.includes(platform))throw Error('platform');
    args=args.slice(2);
  }
  if(args[0]==='--prepare'&&args.length===2){
    await prepareKit(resolve(args[1]),platform);
    console.log('已在新目录生成 101 行虚构试读表。未联网，未登录。');
    return;
  }
  if(args[0]==='--check'&&args.length===1){
    const providers=(await localDriver()).providers();
    const enabled=platform?[platform]:sources;
    console.log(JSON.stringify({installed:Object.fromEntries(enabled.map(s=>[s,providers[s].installed])),loginChecked:false}));
    return;
  }
  if(args[0]==='--open'&&args.length<=2){
    const sheets=args.length===2?await readKit(resolve(args[1])):makeSheets();
    const {close}=await startTrial({sheets,platform});
    process.once('SIGINT',close);
    process.once('SIGTERM',close);
    console.log('试读页已在本机打开。请本人选择平台并确认，结束后点「关闭试读」。');
    return;
  }
  console.log('在项目根目录运行 node 工作台/test/授权试读/main.mjs --open\n仅检查工具安装情况用 --check。生成固定试读表用 --prepare 新目录，复用时用 --open 该目录。\n只测一家时在操作前加 --source feishu、--source dingtalk 或 --source wecom。');
  if(args.length&&args[0]!=='--help')process.exitCode=1;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  main(process.argv.slice(2)).catch(error=>{
    const text=error?.message==='node'?'请安装 Node.js 22。':error?.code==='EEXIST'?'该目录已存在。为保护原件，请指定一个新目录。':
      '未能启动，请核对目录、试读编号和默认浏览器。请勿将授权信息发给助手。';
    console.error(text);process.exitCode=1;
  });
}
