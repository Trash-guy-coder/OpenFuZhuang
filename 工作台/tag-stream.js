'use strict';
// 独立的按款预览通道。切换款号后取消旧序列，迟到的缩略图不会覆盖当前款。
function makeTagPictures(make){
  let seq=0;
  return async msg=>{
    const token=msg.token,turn=++seq;
    if(msg.type==='tagStop')return;
    const send=arg=>{if(turn===seq)self.postMessage({tagPhoto:token,...arg})};
    try{
      const page=make().page({mode:'tags',card:msg.card});
      const m=page.manifest;
      if(m.style!==msg.style)return send({error:true});
      const pics=m.groups.flatMap(g=>g.pics.map(p=>({key:p.key,name:(g.name==='库内缩略图'?'库内 · ':'')+(p.view||p.type||p.label),source:g.name})));
      send({pics,hint:m.hint||''});
      for(const {key} of pics){
        if(turn!==seq)return;
        let blob;
        try{blob=await page.preview(key,true)}catch{}
        send({key,blob});
      }
    }catch{send({error:true})}
  };
}
