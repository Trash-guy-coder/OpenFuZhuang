// 离线交接只用任务代号。卡片无脚本、无外链，不携带接单人的别名或登录状态。
import {mkdir,writeFile,rename,lstat,realpath,unlink,rmdir} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {check,IntakeError} from './transport.mjs';
import {rootDir} from './office-batch.mjs';
import {definition,key,ticket} from './prep-model.mjs';
import {verifyDestination,checkDestination} from './office-destination.mjs';

const escape=s=>String(s).replace(/[&<>"']/g,k=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[k]);
export function card(t){
  const {role,spec}=definition(t.team,t.report);
  const code=Buffer.from(JSON.stringify(ticket(t))).toString('base64url');
  const title=role.name+' · '+spec.title;
  const cycle={week:'周',month:'月',wave:'波段'}[t.schedule?.cycle];
  const period=cycle?'<p><b>第 '+t.number+' 轮 · 按'+cycle+' · 截止 '+escape(t.schedule.due)+'</b></p>':'';
  const fields=[...spec.fields,...(spec.oneOf.length?['至少一项（'+spec.oneOf.join('、')+'）']:[])].join('、');
  const html='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="ofz-task" content="'+code+'">'+
    '<meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\';style-src \'unsafe-inline\';base-uri \'none\';form-action \'none\'">'+
    '<title>'+escape(title)+' · 部门任务</title><style>*{box-sizing:border-box}body{background:#fff;font:16px/1.75 system-ui,"Microsoft YaHei",sans-serif;color:#14263b;margin:0 auto;max-width:800px;padding:5vw 26px}header{display:flex;justify-content:space-between;padding-bottom:16px;border-bottom:1px solid #ddd}h1{line-height:1.4}h2{font-size:18px;margin-top:26px}b,small{color:#145bb2}p{margin:.5em 0}section{border:1px solid #d7dde5;border-radius:14px;padding:20px}footer{font-size:13px;color:#596878;border-top:1px solid #ddd;padding-top:16px}ol{padding-left:1.6em}@media print{body{padding:0;font-size:12pt}}</style></head><body>'+
    '<header><strong>OpenFuZhuang</strong><b>AI 前置准备 · 部门任务单</b></header><h1>'+escape(title)+'</h1>'+period+
    '<p>'+escape(spec.owner)+'　·　'+escape(spec.start)+'</p><section><b>先取这一份资料</b><p>'+escape(spec.find)+'</p>'+
    '<p>保留字段　'+escape(fields)+'</p><p>'+escape(spec.boundary)+'</p></section>'+
    '<h2>怎么交回</h2><ol><li>在电脑上打开 OpenFuZhuang 办公取数，点「收到任务」，选择本文件。</li>'+
    '<li>'+ (spec.localOnly?'选择经授权的本机原表。':'选择已有原表，或点「从办公平台选表」后本人授权。')+'核对资料范围后再整理。</li>'+
    '<li>检查待核内容。异地协作时点「保存回执」，把计数回执交给任务发起人。请勿附带原表或账号信息。'+
    (spec.restricted?'受限资料按授权分区保管。':'需要入库时，按授权另交本批结果文件夹。')+'</li></ol>'+
    '<h2>交接时核对</h2><p>'+escape(spec.question)+'</p><p>'+escape(spec.check)+'</p><p>'+escape(spec.when)+'</p>'+
    '<footer>每批只用一个品牌。原始资料由有权限的人保管。任务单不会打开企业数据或授予访问权。<br>任务代号 '+escape(t.id.slice(-8))+'</footer></body></html>';
  return {name:role.name+'_'+spec.title+'_任务单.html',html};
}
// 只向本次在系统对话框里选中的目录写入对应任务。每次生成独立文件，不覆盖已有任务。
export async function routeCards(tasks,routes,signal){
  const placed=[],failed=[];
  for(const {team,path} of routes){
    const item=tasks.find(t=>t.team===team);
    const {role}=definition(item.team,item.report);
    const {name,html}=card(item);
    try{
      signal.throwIfAborted();
      check(await checkDestination(path)===path,'投递目录已变化。');
      const file=join(path,name.slice(0,-5)+'_'+key().slice(0,10)+'.html');
      check(dirname(file)===path,'投递路径不符。');
      signal.throwIfAborted();
      await writeFile(file,html,{flag:'wx',mode:0o600,signal});
      placed.push(role.name);
    }catch{failed.push(role.name)}
  }
  return {placed,failed};
}
export async function writeCards(destination,tasks,signal){
  await verifyDestination(destination);
  const dir=await rootDir(destination.root,!!destination.custom);
  const name='部门任务_'+new Date().toISOString().replace(/\D/g,'').slice(0,14)+'_'+key().slice(0,8);
  const stage=join(dir,'.未完成_'+name),final=join(dir,name);
  const entries=tasks.map(card);
  signal.throwIfAborted();
  await mkdir(stage,{mode:0o700});
  const written=[];
  try{
    for(const {name,html} of entries){
      signal.throwIfAborted();
      check(dirname(join(stage,name))===stage,'任务文件名无法确认。');
      await writeFile(join(stage,name),html,{flag:'wx',mode:0o600});
      written.push(name);
    }
    signal.throwIfAborted();
    await rename(stage,final);
    return final;
  }catch{
    if(await realpath(stage).catch(()=>null)===stage&&!(await lstat(stage)).isSymbolicLink()){
      for(const name of written)await unlink(join(stage,name)).catch(()=>{});
      await rmdir(stage).catch(()=>{});
    }
    throw new IntakeError('任务单没有完整写入，请重新选择保存位置。');
  }
}
