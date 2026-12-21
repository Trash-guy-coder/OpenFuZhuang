import {existsSync} from 'node:fs';
import {masthead} from './navigation.mjs';
import {readFile,writeFile} from 'node:fs/promises';
const read=async name=>(await readFile(new URL(name,import.meta.url),'utf8')).replace(/^\uFEFF/,'').trimEnd().replace(/\r\n/g,'\n');
const data=JSON.parse(await read('标准.json'));
const sample={config:JSON.parse(await read('示例/批次.json')),sku:await read('示例/商品色码.csv'),reviews:await read('示例/飞书评审.csv')};
const encode=obj=>JSON.stringify(obj).replace(/</g,'\\u003c');
const core=await read('core.js')+'\n'+await read('reports.js');
const navCSS=await read('共用导航.css');
const license=(await read('../LICENSE')).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
let page=(await read('入口模板.html')).replace('/*CORE*/',()=>core)
  .replace('<!--PROJECT_LICENSE-->',()=>license)
  .replace('<!--MASTHEAD-->',()=>masthead('departments')).replace('</style>',()=>navCSS+'\n</style>')
  .replace('/*DATA*/',()=>encode(data)).replace('/*DEMO*/',()=>encode(sample));
if (process.argv.includes('--standalone') || !existsSync(new URL('../galaxy_rfc_v3_6.html',import.meta.url))) page=page.replace('<a href="./galaxy_rfc_v3_6.html">按岗位分工</a>', '');
if (process.argv.includes('--local-case')) {
  const doc='./工作台/本地案例/品牌交图说明.pdf';
  if(!existsSync(new URL('../'+doc,import.meta.url)))throw Error('缺少本地交图说明');
  page=page.replace('./工作台/品牌交图说明.pdf',doc);
}
await writeFile(new URL('../index.html',import.meta.url), page+'\n','utf8');
