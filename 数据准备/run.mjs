import {readFile,writeFile,stat} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {createKit} from './core.js';
import {readReviews} from './feishu.mjs';

const [configPath,dest]=process.argv.slice(2);
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
async function main(){
  if(!configPath||!dest||!dest.endsWith('.json')) throw Error('用法：node run.mjs 批次.json 新结果.json');
  const db=JSON.parse(await readFile(new URL('./标准.json',import.meta.url),'utf8'));
  const kit=createKit(db);
  let conf;
  try {conf=JSON.parse((await readFile(configPath,'utf8')).replace(/^\uFEFF/,''))}
  catch {throw Error('无法读取批次，请检查 JSON 路径和格式。')}
  if(!conf || typeof conf!=='object' || Object.keys(conf).some(k=>!['scope','asOf','profile','sku','reviews','feishu'].includes(k))||
     Boolean(conf.reviews)===Boolean(conf.feishu) ||
     (conf.feishu&&Object.keys(conf.feishu).some(k=>k!=='fields'))) throw Error('只保留批次字段。评审表文件和飞书配置二选一，凭证不要写进文件。');
  const {scope,profile,asOf}=conf;
  async function local(file,id){
    if(typeof file!=='string'||!/\.(?:tsv|csv)$/i.test(file)||/[\\\/:]/.test(file)) throw Error(id+' 只接受批次文件同目录的 CSV 或 TSV 文件名。');
    const path=resolve(dirname(configPath),file);
    if((await stat(path)).size>8*1024*1024) throw Error(id+' 超过 8 MB，请缩小范围。');
    const bytes=await readFile(path);
    return {rows:kit.parse(kit.decode(bytes)),sha:digest(bytes)};
  }
  const a=await local(conf.sku,'B02');
  kit.headers('B02',profile,a.rows[0]);
  let b;
  if(conf.feishu) {
    b=await readReviews(db,kit,conf.feishu.fields);
    b.sha=digest(JSON.stringify([b.recordIds,b.reviews]));
  } else {
    const f=await local(conf.reviews,'D01');
    b={reviews:f.rows,sha:f.sha};
  }
  const pack=kit.run({scope,profile,asOf,sku:a.rows,reviews:b.reviews,recordIds:b.recordIds});
  const m=pack.manifest;
  m.sha256={B02:a.sha,D01:b.sha};
  if(b.fieldMap) m.mapping.D01=b.fieldMap;
  try {await writeFile(dest,JSON.stringify(pack,null,2)+'\n',{encoding:'utf8',flag:'wx',mode:0o600})}
  catch(e) {throw Error(e.code==='EEXIST'?'已有同名结果，未覆盖。请指定新文件。':'结果写入失败，请检查本机受限目录并清理不完整文件。')}
  for(const [id,s] of Object.entries(m.stats)) console.log(id+' 读入 '+s.read+'，保留 '+s.kept+'，重复 '+s.duplicates+'，暂存待查 '+s.held);
  console.log('已关联 '+m.matched+' 次评审，只有开发号 '+m.development+'，款号待核 '+m.unmatched+'，未说明原因 '+m.missingWhy+'。'+m.status+'。');
  if(pack.issues.length||!m.stats.B02.kept||!m.stats.D01.kept) process.exitCode=2;
}
main().catch(e=>{
  console.error(e?.constructor===Error&&!e.code?e.message:'处理失败，请检查本地配置、表头、文件路径及权限。');
  process.exitCode=1;
});
