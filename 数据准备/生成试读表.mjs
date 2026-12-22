// 同一批虚构款号，供本机验证和经授权的测试空间使用。不会连接平台。
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createReviewWorkbook} from '../工作台/xlsx-output.js';
import {fflate} from '../工作台/node.mjs';

export function samples(){
  const products=[['款号','SKU编码','颜色','尺码','款式角色','款式特征']];
  const reviews=[['款号','稿版','过稿时间','评审结果','通过原因','未过原因']];
  const returns=[['仓代号','检验批','SKU编码','实退量','实检量','可复架量']];
  for(let i=1;i<=101;i++){
    const number=String(i).padStart(3,'0'),style='OFZ'+number,sku=style+'-A';
    const last=i===101,pass=i%3!==0;
    products.push([style,sku,'浅卡其','M',last?'':['引流款','动销款','利润款'][(i-1)%3],i%2?'质感款、结构款':'基础款']);
    reviews.push([style,'V1','2026-09-01 14:00:00',pass?'通过':'未通过',
      pass?'肩线和衣长符合本季短款方向':'',pass?'':'袖口偏宽，活动时容易盖住手背']);
    returns.push(['WH-A','QC'+number,sku,last?4:5,last?4:5,last?5:4]);
  }
  return [
    ['01_飞书_商品色码.xlsx','商品色码表',products,[16,22,14,12,16,26]],
    ['02_钉钉_设计评审.xlsx','设计评审',reviews,[16,12,25,14,36,40]],
    ['03_企微_退回验货.xlsx','退回验货',returns,[16,18,22,14,14,14]]
  ].map(([name,title,rows,widths])=>{
    const book=createReviewWorkbook(fflate);
    book.sheet(title,rows,widths);
    return {name,title,rows,bytes:book.finish()};
  });
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  if(process.argv.length!==3)throw Error('请指定一个尚不存在的本机试读目录。');
  const target=resolve(process.argv[2]);
  await mkdir(target);
  for(const sample of samples())await writeFile(join(target,sample.name),sample.bytes,{flag:'wx'});
}
