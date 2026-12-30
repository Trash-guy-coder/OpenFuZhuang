'use strict';
// 独立的按款预览通道。切换款号后取消旧序列，迟到的缩略图不会覆盖当前款。
function makeTagPictures(make,local=false){
  let seq=0;
  return async msg=>{
    const token=msg.token,turn=++seq;
    if(msg.type==='tagStop')return;
    const send=arg=>{if(turn===seq)self.postMessage({tagPhoto:token,...arg})};
    try{
      const opt={mode:'tags',card:msg.card,offset:msg.offset},view=make();
      const page=local?await view.reviewPage(opt,()=>turn!==seq):view.page(opt);
      if(turn!==seq||!page)return;
      const m=page.manifest;
      if(m.style!==msg.style)return send({error:true});
      const pics=m.groups.flatMap(g=>g.pics.map(p=>({key:p.key,name:(g.name==='库内缩略图'?'库内 · ':'')+(p.view||p.type||p.label),source:g.name})));
      const g=m.groups[0];
      send({pics,hint:m.hint||'',total:g?.total,offset:g?.offset,duplicates:g?.duplicates});
      for(const {key} of pics){
        if(turn!==seq)return;
        let blob;
        let denied=false;
        try{blob=await page.preview(key,true)}catch(e){denied=/预览授权|未核准内部预览/.test(e.message)}
        send({key,blob,denied});
      }
    }catch{send({error:true})}
  };
}
