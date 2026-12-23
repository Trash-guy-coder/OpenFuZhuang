// 手动运行 node 工作台/test/订货横表压力.mjs。只在内存中产生虚构 CSV。
import assert from 'node:assert/strict';
import {studio,loadBatch,defaults} from '../node.mjs';

const count=20000;
const source=['订货单编号,款式编码,颜色名称,门店名称,品牌,季节,款式名称,XS,S,M,L,XL,XXL,合计',
  ...Array.from({length:count},(_,i)=>['DH'+i,'00'+i,'黄','门店','虚构','春','衬衫',0,1,2,3,4,5,15].join(','))
].join('\n');
const load=csv=>loadBatch([{name:'虚构订货.csv',bytes:Buffer.from(csv)}]);
const parts=await load(source);
const r=studio.clean(parts,defaults(parts),{scope:'DemoA',day:'2026-12-23'});
assert.equal(r.stats.ok,count*6);
assert.equal(r.stats.hold,0);
assert.equal(r.rows[0].values.订货件数,'0');
assert.equal(r.rows.at(-1).values.订货件数,'5');
assert.equal(r.rows.at(-1).id,'F01S01-20001-C13');
assert.equal(r.rows.at(-1).values.款号,'0019999');
await assert.rejects(()=>load(source+'\nDHX,0013,白,门店,虚构,春,衬衫,1,2,3,4,5,6,21'),/超过单表限制/);
console.log('PASS 2 万行 × 6 个尺码，展开 12 万条，首尾原值及列号正确，多 1 行时提示分批。');
