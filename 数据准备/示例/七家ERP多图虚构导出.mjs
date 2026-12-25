// 七个文件来源共用相同的测试情形，编号、库存、金额和示意图都是虚构资料。
import {deflateSync,crc32} from 'node:zlib';
import {fflate,probeImage} from '../../工作台/node.mjs';
import {createReviewWorkbook} from '../../工作台/xlsx-output.js';
const layouts={
  jackyun:['货品编号','规格编号','货品规格名称','仓库编号','实际库存数量','可用数量','锁定库存','店铺编号','销售数量','销售额'],
  wanliniu:['商品编码','规格编码','商品规格','库房编码','库存数量','可用库存','锁定数','店铺编码','商品销售件数','商品销售金额'],
  wdgj:['货品编号','单品编码','货品规格','仓库编号','现有库存','可用数','库存锁定数','店铺名称','销售件数','销售金额'],
  guanyi:['商品代码','规格代码','规格名称','仓库代码','库存数','可销售数','订单占用数','店铺代码','销量','销售金额(元)'],
  jst:['款式编码','商品编码','颜色规格','分仓编号','主仓实际库存','可用数','订单占有数','店铺编号','销售数量','销售额'],
  wdt:['货品编号','商家编码','规格名称','仓库编号','实物库存量','可发库存量','锁定量','店铺编号','销售件数','销售金额'],
  km:['主商品商家编码','规格商家编码','销售属性','仓库编码','实际总库存','实际可用数','实际锁定数','店铺编码','销售数量','销售金额']
};
function build(id,n){
  const [style,sku,spec,warehouse,stock,available,reserved,shop,qty,amount]=layouts[id];
  const product='D23-'+n,code='000'+n;
  const labels=['雾蓝','珊瑚红','青绿','暖棕'];
  const tone=labels[(n-1)%4],alternate=labels[n%4];
  const header=[style,sku,spec,'商品主图','背面图','细节图1','图片链接'];
  const sale=['SHOP-A','2026-11-18',code+'3',6,'888.00',2,4];
  return {
    商品档案:[header,
      [product,code+'1','颜色:'+tone+';尺码:M','','','',''],
      [product,code+'2','尺码=L|颜色='+tone,'','','',''],
      [product,code+'3','颜色分类：'+alternate+' 尺码：M','','','','https://example.invalid/virtual-photo.jpg']],
    分仓库存:[['货主编号',warehouse,'库存快照时间','单位',style,sku,stock,available,reserved],
      ['DEMO','W01','2026-11-18 18:00:00','件',product,code+'1',18,15,3],
      ['DEMO','W01','2026-11-18 18:00:00','件','CONFLICT',code+'2',20,17,3],
      ['DEMO','W01','2026-11-18 18:00:00','件','',code+'4',0,0,0],
      ['合计','','','','','',38,32,6]],
    单品销售:[[shop,'销售日期',sku,qty,amount,'退货量','净销售件数'],
      ['SHOP-A','2026-11-18',code+'2',8,'1190.80',1,7],sale,[...sale]]
  };
}
export const fixtures=Object.fromEntries(Object.keys(layouts).map((id,n)=>[id,build(id,n+1)]));
const chunk=(name,b)=>{
  const head=Buffer.alloc(8),tail=Buffer.alloc(4);head.writeUInt32BE(b.length);head.write(name,4);
  tail.writeUInt32BE(crc32(b,crc32(Buffer.from(name))));
  return Buffer.concat([head,b,tail]);
};
const cache=new Map();
// 纯色布料和三种视角用于验证图片、位置及去重。直接生成测试像素，没有外部图源。
export function sampleImage(tone=0,view=0){
  const key=tone+'/'+view;
  if(cache.has(key))return cache.get(key);
  const color=[[55,99,153],[187,82,70],[47,119,105],[158,106,77]][tone%4];
  const W=250,H=268,rgba=Buffer.alloc((1+3*W)*H);
  const paint=(x,y)=>{
    const front=view===0,back=view===1;
    let u=x-W/2,v=y-13;
    if(!front&&!back){u=u*.43+37;v=y*.43+53}
    const a=Math.abs(u);
    const warm=[249,248,245];
    if(v<13||v>225||a>109)return warm;
    if(a<64&&v<13+Math.max(0,a-25)*.43)return warm;
    if(a>=64&&(v<30+(a-64)*1.03||v>102-(a-64)*.47))return warm;
    const neck=Math.sqrt(u*u+(v-13)**2*(front ? .95 : 4.2));
    if(a<26&&v<42&&neck<23)return warm;
    let gain=1.03-u*.00047+Math.sin(u*.11+v*.04)*.022+Math.cos(v*.07)*.012;
    if(neck<29&&v<44||v>216||a>64&&v>93-(a-64)*.47)gain*=.8;
    if(v===217||v===222||a===63&&v>35&&v<103||v<42&&Math.abs(neck-27)<1)gain*=.8;
    if(!back&&u>=16&&u<=51&&v>=68&&v<=111-Math.abs(u-33.5)*.44){
      gain*=.97;
      if(v<73||u===17||u===50||v>109-Math.abs(u-33.5)*.44)gain*=.72;
      if(u>=39&&u<47&&v>76&&v<80)return [243,234,215];
    }
    if(back&&v>45&&v<48&&a<61)gain*=.92;
    if(!front&&!back)gain+=((x+y)%4===0 ? .041 : -.014);
    return color.map(c=>Math.round(c*gain));
  };
  for(let y=0;y<H;y++)for(let x=0;x<W;x++)rgba.set(paint(x,y),y*(1+3*W)+1+3*x);
  const head=Buffer.alloc(13);head.writeUInt32BE(W);head.writeUInt32BE(H,4);head[8]=8;head[9]=2;
  const bytes=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',head),chunk('IDAT',deflateSync(rgba)),chunk('IEND',Buffer.alloc(0))]);
  const img={...probeImage(bytes),bytes};cache.set(key,img);return img;
}
export function demoWorkbook(id,sheets=fixtures[id],photos=true){
  const w=createReviewWorkbook(fflate);
  const i=Object.keys(layouts).indexOf(id);
  for(const [title,rows] of Object.entries(sheets)){
    const embeds=[];
    if(title==='商品档案'&&photos){
      for(let row=2;row<=4;row++)for(let p=0;p<3;p++)embeds.push({row,column:p+4,image:sampleImage((i+(row===4?1:0))%4,p)});
    }
    w.sheet(title,rows,rows[0].map(k=>k.includes('时间')?28:k.includes('规格')?32:22),[],false,rows[0].map((_,i)=>i),embeds);
  }
  return Buffer.from(w.finish());
}
