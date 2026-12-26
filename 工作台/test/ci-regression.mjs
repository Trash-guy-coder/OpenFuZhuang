// 本地与 CI 共用的跨平台双时区回归入口（无需企业密钥、不触发部署或对外发布）。
// 用法：node 工作台/test/ci-regression.mjs [--zones Asia/Shanghai,America/Los_Angeles] [--skip-office-465]
import {readdirSync} from 'node:fs';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';

const args=process.argv.slice(2);
const zoneArg=args.includes('--zones')?args[args.indexOf('--zones')+1]:'Asia/Shanghai,America/Los_Angeles';
const zones=zoneArg.split(',').map(s=>s.trim()).filter(Boolean);
const skipOffice=args.includes('--skip-office-465');

function collectTests(){
  const list=[];
  for(const name of readdirSync('数据准备').sort())if(name.endsWith('test.mjs'))list.push(join('数据准备',name));
  for(const name of readdirSync(join('工作台','test')).sort())if(name.endsWith('.test.mjs'))list.push(join('工作台','test',name));
  list.push(join('工作台','test','授权试读','checks.test.mjs'));
  return list;
}

const tests=collectTests();
console.log(`Platform: ${process.platform} | Node: ${process.version} | Test files: ${tests.length}`);
const failedZones=[];
for(const zone of zones){
  console.log(`\n=== Dual-TZ Regression: ${zone} ===`);
  const res=spawnSync(process.execPath,['--test','--test-reporter=tap','--test-concurrency=3',...tests],{
    env:{...process.env,TZ:zone},
    encoding:'utf8',
    maxBuffer:64*1024*1024
  });
  const lines=(res.stdout||'').split(/\r?\n/);
  const summary=lines.filter(l=>/^# (tests|pass|fail|skipped|cancelled|todo|duration_ms)\b/.test(l));
  // 仅输出失败项自身的 TAP 诊断，保留断言位置及错误，避免把整份测试日志刷入 CI。
  const failures=[];
  for(let i=0;i<lines.length&&failures.length<20;i++){
    if(!lines[i].startsWith('not ok '))continue;
    const block=[lines[i]];
    for(let j=i+1;j<lines.length&&j<=i+48&&/^\s+/.test(lines[j]);j++){
      block.push(lines[j].slice(0,600));
      if(lines[j].trim()==='...')break;
    }
    failures.push(block.join('\n'));
  }
  console.log(summary.join('\n'));
  if(failures.length)console.error('Failures:\n'+failures.join('\n'));
  const skippedLine=summary.find(l=>l.startsWith('# skipped '));
  const skipped=skippedLine?Number(skippedLine.split(/\s+/)[2]):0;
  if(process.platform==='win32'&&skipped>0){
    console.error(`Windows 专项要求零跳过，但跳过 ${skipped} 项`);
    failedZones.push(zone);
  }else if(res.status!==0){
    if(res.stderr)console.error(res.stderr.slice(0,600));
    failedZones.push(zone);
  }
}
if(failedZones.length){
  console.error('回归未通过时区：'+failedZones.join(', '));
  process.exit(1);
}
if(!skipOffice){
  console.log('\n=== 465-Group Office Binding Check ===');
  const office=spawnSync(process.execPath,[join('工作台','test','办公配款复核.mjs')],{stdio:'inherit'});
  if(office.status!==0)process.exit(office.status||1);
}
console.log('\nPASS ci-regression (dual-TZ + 465-group office binding)');
