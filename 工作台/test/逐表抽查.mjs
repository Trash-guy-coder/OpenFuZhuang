// 每种表一个虚构样例。供独立校验脚本逐包复核。
import {studio as st,loadBatch,defaults} from '../node.mjs';
import {one} from './标准样例.mjs';
import {writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
const dest=process.argv[2];
if(!dest)throw Error('请给出一个不存在的新目录。');
await mkdir(dest,{recursive:false,mode:0o700});
for(const s of Object.values(st.catalog)){
 const p=await loadBatch([{name:'表.csv',bytes:Buffer.from(one(s.id))}]);
 const pl=defaults(p);if(pl.F01S01.table!==s.id)pl.F01S01=st.auto(p[0],0,s.id);
 const r=st.clean(p,pl,{day:'2026-10-18',scope:'A'});
 if(r.stats.ok!==1)throw Error(s.id)
 await writeFile(join(dest,s.id+'.zip'),await st.bundle(r,s.zone))
}
console.log('本机生成虚构样包总数',Object.keys(st.catalog).length)
