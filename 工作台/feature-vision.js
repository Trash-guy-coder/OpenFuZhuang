'use strict';
// 干净背景的平铺图可提供局部视觉证据。外接框来自最大连通区，不把居中摆放当成必要条件。
// 合图逐侧分析。若衣物靠边、主体过小、背景复杂或有多个相似主体，只用语义参照。
function garmentSurface(im,view){
  if(!im||!view?.includes('平铺')||im.length!==224*224*4)return [];
  const size=224;
  const channel=(i,c)=>im[i*4+c];
  const diff=(i,j)=>Math.max(Math.abs(channel(i,0)-channel(j,0)),Math.abs(channel(i,1)-channel(j,1)),Math.abs(channel(i,2)-channel(j,2)));
  function part(left,right){
    const index=(x,y)=>y*size+x;
    const border=[];
    for(let y=0;y<size;y++){
      border.push(index(left,y),index(right-1,y));
    }
    for(let x=left;x<right;x++)border.push(x,index(x,size-1));
    const imageSize=right-left,mask=new Uint8Array(size*size);
    const tinted=border.filter(i=>Math.min(channel(i,0),channel(i,1),channel(i,2))<252);
    const bg=tinted.length>Math.min(100,border.length/5)?tinted:border;
    const median=c=>bg.map(i=>channel(i,c)).sort((a,b)=>a-b)[Math.floor(bg.length/2)];
    const rgb=[0,1,2].map(median);
    const delta=i=>Math.max(Math.abs(channel(i,0)-rgb[0]),Math.abs(channel(i,1)-rgb[1]),Math.abs(channel(i,2)-rgb[2]));
    const isPaper=i=>Math.min(channel(i,0),channel(i,1),channel(i,2))>=251;
    if(border.filter(i=>delta(i)>18&&!isPaper(i)).length>border.length*.12)return null;
    const fifo=new Int32Array(size*size);
    let cursor=0,tail=0;
    const add=(i,background)=>{
      if(mask[i]||background&&delta(i)>15&&!isPaper(i))return;
      mask[i]=1;fifo[tail++]=i;
    };
    function flood(background){
      while(cursor<tail){
        const u=fifo[cursor++],x=u%size;
        if(x>left)add(u-1,background);
        if(x<right-1)add(u+1,background);
        if(u>=size)add(u-size,background);
        if(u<size*(size-1))add(u+size,background);
      }
    }
    for(const i of border)add(i,true);
    flood(true);
    let biggest=[],second=0;
    for(let y=0;y<size;y++)for(let x=left;x<right;x++){
      const i=index(x,y);
      if(mask[i])continue;
      cursor=tail=0;add(i,false);flood(false);
      if(tail>biggest.length){second=biggest.length;biggest=fifo.slice(0,tail)}
      else second=Math.max(second,tail);
    }
    if(biggest.length<imageSize*size*.065||second>biggest.length*.32)return null;
    let x0=size,x1=0,y0=size,y1=0;
    for(const u of biggest){
      const x=u%size,y=Math.floor(u/size);
      x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
      mask[u]=2;
    }
    const width=x1-x0+1,height=y1-y0+1;
    if(width<44||height<48||x0<=left+1||x1>=right-2||y0<=1||y1>=size-2||
      width/height<.32||width/height>2.15||biggest.length<width*height*.29)return null;
    // 左右轮廓以最佳反射轴对齐。只使用外形，不能把偏心印花当成不对称剪裁。
    let matched=0;
    for(let offset=-Math.ceil(.25*width);offset<=.25*width;offset++){
      let score=0;
      for(const u of biggest){
        const x=u%size,mirror=x0+x1+offset-x;
        if(mirror>=x0&&mirror<=x1&&mask[u-x+mirror]===2)score++;
      }
      matched=Math.max(matched,score);
    }
    const asym=1-matched/biggest.length;
    const pixels=[],bins=new Map();
    for(const u of biggest){
      const x=u%size,y=Math.floor(u/size);
      if(x<x0+width*.12||x>x1-width*.12||y<y0+height*.13||y>y1-height*.10)continue;
      if([u-3,u+3,u+3*size,u-3*size].some(i=>mask[i]!==2))continue;
      const id=(channel(u,0)>>5)*64+(channel(u,1)>>5)*8+(channel(u,2)>>5);
      if(!bins.has(id))bins.set(id,{i:u,n:0});
      bins.get(id).n++;pixels.push(u);
    }
    if(pixels.length<950)return null;
    const base=[...bins.values()].sort((a,b)=>b.n-a.n)[0].i;
    let bold=0,solid=0,edge=0,texture=0,soft=0,minX=size,minY=size,maxX=0,maxY=0;
    const around=[-size-1,-size,-size+1,-1,1,size-1,size,size+1];
    const tiles=new Map();
    for(const u of pixels){
      const x=u%size,y=Math.floor(u/size);
      const tile=(x>>3)*32+(y>>3);
      if(!tiles.has(tile))tiles.set(tile,{n:0,hard:0,cross:0,contrast:0});
      const cell=tiles.get(tile);cell.n++;
      const dx=diff(u,u+1),dy=diff(u,u+size);
      if(diff(u,base)>=60){
        bold++;cell.contrast++;
        // 持续成片的对比色才支持大图案。碎绒、纱线等细点在不同缩放器下深浅差别很大。
        let neighbors=0;
        for(const offset of around)if(diff(u+offset,base)>=48)neighbors++;
        if(neighbors>=6)solid++;
        minX=Math.min(x,minX);maxX=Math.max(x,maxX);minY=Math.min(y,minY);maxY=Math.max(y,maxY);
      }
      if(Math.max(dx,dy)>=36){edge++;cell.hard++}
      if(Math.min(dx,dy)>=7){texture++;cell.cross++}
      if(Math.max(dx,dy)>=7)soft++;
    }
    const cells=[...tiles.values()].filter(c=>c.n>=36);
    if(cells.length<12)return null;
    const fraction=test=>cells.filter(test).length/cells.length;
    const area=pixels.length;
    return {asym,bold:bold/area,solid:solid/area,edge:edge/area,soft:soft/area,cross:texture/area,
      span:Math.max(0,maxX-minX)/width,rise:Math.max(0,maxY-minY)/height,
      blocks:fraction(t=>t.contrast>=t.n*.30),pattern:fraction(t=>t.hard>=t.n*.22),weave:fraction(t=>t.cross>=t.n*.22)};
  }
  return (view==='正反面平铺合图'?[part(0,112),part(112,224)]:[part(0,224)]).filter(Boolean);
}
// 仅从正式配款的图片计算多标签建议。传给界面的是候选与依据，不含向量或经营角色。
function makeFeatureVision(ref){
  const keys=['基础','主图案','条格','质感','肌理','结构','局部绣花','服装'];
  const norm=v=>{
    const m=Math.sqrt(v.reduce((s,n)=>s+n*n,0));
    if(!Number.isFinite(m)||!m||v.length!==512)throw Error('图像特征无效。');
    return Float32Array.from(v,x=>x/m);
  };
  if(ref?.version!=='clip-style/1')throw Error('款式特征参照不匹配。');
  const bank=keys.map(k=>{
    const groups=ref.axes[k];
    if(groups?.length!==2||groups.some(g=>g.length!==3))throw Error('缺少特征对照。');
    return groups.map(g=>{
      const a=g.map(norm);
      return [...a,norm(a[0].map((x,i)=>x+a[1][i]+a[2][i]))];
    });
  });
  function dot(a,b){
    let d=0;
    for(let i=0;i<a.length;i++)d+=a[i]*b[i];
    return d;
  }
  // 空白表格占位图不分类。保留浅色衣物在白背景上的小范围明暗变化。
  function usable(rgba){
    if(rgba?.length!==224*224*4)return false;
    let v=0;
    for(let c=0;c<3;c++){
      let a=0,b=0;
      for(let j=c;j<rgba.length;j+=4){const x=rgba[j];a+=x;b+=x*x}
      v+=b/50176-(a/50176)**2;
    }
    return v>=90;
  }
  function measure(vector,pixels,view){
    const z=norm(vector),scores={};
    for(const [i,[a,b]] of bank.entries()){
      const p=a.map(v=>dot(z,v)),q=b.map(v=>dot(z,v));
      let support=0;
      for(let u=0;u<3;u++)for(let v=0;v<3;v++)if(p[u]>q[v])support++;
      // 千分位相似度差和多组短语方向的一致数。不是概率，不展示百分比。
      scores[keys[i]]={gap:1000*(p[3]-q[3]),support};
    }
    scores.flat=garmentSurface(pixels,view);
    return scores;
  }
  function combine(pictures){
    const empty=why=>({model:ref.version,features:[],why,used:0});
    const unique=new Map();
    for(const p of pictures)if(p.hash&&p.scores&&!unique.has(p.hash))unique.set(p.hash,p);
    const all=[...unique.values()];
    const whole=all.filter(p=>['平铺图','模特上身多视角'].includes(p.kind)&&p.scores.服装.support>=6&&
      (p.scores.服装.gap>=10||p.kind==='平铺图'&&p.scores.服装.gap>=5&&p.scores.flat?.some(f=>f.asym>.15)));
    if(!whole.length)return empty('缺少清晰的整款图，请手动选择');
    const flat=whole.filter(p=>p.kind==='平铺图'),body=whole.filter(p=>p.kind==='模特上身多视角');
    const detail=all.filter(p=>p.kind==='设计细节图');
    // 同组取均值，不能因为同姿势连拍而盖过干净的平铺图。
    const value=(a,key,field)=>a.reduce((s,p)=>s+p.scores[key][field],0)/a.length;
    const avg=(key,field='gap')=>flat.length&&body.length?
      .62*value(flat,key,field)+.38*value(body,key,field):value(whole,key,field);
    const positive=(p,k,limit,votes=7)=>p.scores[k].gap>=limit&&p.scores[k].support>=votes;
    function evidence(k,threshold,support=6.5){
      const single=whole.length===1;
      if(avg(k)<threshold+(single?3:0)||avg(k,'support')<support+(single ? .5 : 0))return false;
      if(flat.length&&body.length&&Math.min(value(flat,k,'gap'),value(body,k,'gap'))< -4)return false;
      return whole.some(p=>positive(p,k,threshold));
    }
    const local=detail.some(p=>positive(p,'局部绣花',10));
    const textile=detail.some(p=>positive(p,'肌理',9)&&!positive(p,'局部绣花',10));
    const areas=flat.flatMap(p=>p.scores.flat||[]);
    const asymmetric=areas.some(a=>a.asym>.15&&a.asym<.42);
    // 避免把拉链、绗缝、小标、大片阴影当成印花。颜色差异必须同时覆盖多个区域和两个方向。
    const graphic=areas.some(a=>a.span>.29&&a.rise>.23&&a.bold>.14&&a.solid>.055&&a.blocks>.16&&a.edge>.05&&a.pattern>.075);
    const relief=areas.some(a=>a.weave>.65&&a.soft>.76&&a.cross>.32&&a.solid<.04&&a.bold<.34);
    const lines=flat.some(p=>positive(p,'条格',4,6)&&p.scores.flat?.some(a=>a.edge>.08&&a.pattern>.17&&a.soft>.4&&a.cross<.15));
    const basic=evidence('基础',7)&&!asymmetric;
    const print=evidence('主图案',8)||graphic;
    const stripe=lines||!relief&&evidence('条格',7)&&(!flat.length||value(flat,'条格','gap')>=6);
    const surface=evidence('质感',12,7)||textile&&evidence('质感',5,6.5)||relief;
    const cut=evidence('结构',8)||asymmetric;
    const features=[],notes=[];
    if(basic){features.push('基础款');notes.push('轮廓简洁')}
    if(print||stripe){features.push('图案款');notes.push(stripe?'主体有条格纹':'主体图案突出')}
    if(surface){features.push('质感款');notes.push('可见面料肌理')}
    if(cut){features.push('结构款');notes.push(asymmetric?'左右轮廓差异明显':'剪裁或廓形突出')}
    if(local&&!print&&!stripe)notes.push('绣花仅作局部点缀');
    if(!features.length)notes.push('整款依据不足，请手动选择');
    return {model:ref.version,features,why:notes.join(' · '),used:whole.length+detail.length};
  }
  return {usable,measure,combine,model:ref.version};
}
if(typeof module!=='undefined')module.exports={makeFeatureVision};
