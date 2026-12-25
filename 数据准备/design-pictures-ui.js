'use strict';
// 图片只来自本机设计会话。可见后请求，避免大批次一次性加载所有原件。
window.mountDesignPictures=function({el,box,note,btn,command}){
  const waiting=[],active=new Map();
  let running=0,dialog,epoch=0;
  const srcLabel=r=>r.kind==='ledger'?'台账图':'原图';
  const safe=/^data:image\/(?:png|jpeg|gif|bmp|webp);base64,/;
  const observe=new IntersectionObserver(entries=>{
    for(const x of entries)if(x.isIntersecting){observe.unobserve(x.target);x.target.loadThumb?.()}
  },{rootMargin:'240px'});
  function drain(){
    while(running<3&&waiting.length){
      const item=waiting.shift();
      if(!item.holder.isConnected||item.epoch!==epoch)continue;
      const {ref,done}=item;
      if(active.has(ref.id)){active.get(ref.id).push(done);continue}
      running++;
      const subscribers=[done];active.set(ref.id,subscribers);
      command('designPicture',{image:ref.id}).then(r=>{
        if(!safe.test(r.url))throw Error();
        for(const add of subscribers)add(r.url);
      }).catch(()=>{for(const add of subscribers)add('')}).finally(()=>{
        if(active.get(ref.id)===subscribers)active.delete(ref.id);
        running--;drain();
      });
    }
  }
  function load(holder,ref,alt,priority=false){
    const img=el('img'),label=el('span','加载中…','dPhotoLabel');
    img.alt=alt;img.decoding='async';img.hidden=true;
    holder.replaceChildren(img,label);
    const live=()=>img.isConnected&&img.parentNode===holder;
    const failed=()=>{
      if(!live())return;
      img.remove();label.textContent='暂时无图';label.hidden=false;
      holder.title='请核对原附件或图片权限';
    };
    img.onerror=failed;
    img.onload=()=>{if(live()){img.hidden=false;label.hidden=true}};
    waiting[priority?'unshift':'push']({ref,holder,epoch,done:url=>{if(live()){if(url)img.src=url;else failed()}}});
    drain();
  }
  function zoom(entries,at){
    dialog?.close();
    const d=dialog=el('dialog','','dZoom');
    d.setAttribute('aria-label','放大查看款图');
    const title=el('strong'),stage=btn('',()=>stage.classList.toggle('dActual'),'designPhotoZoom'),
      close=btn('关闭',()=>d.close(),'designPhotoClose'),prev=btn('上一张',()=>move(-1)),next=btn('下一张',()=>move(1));
    stage.title='切换适合窗口和原图尺寸';
    stage.setAttribute('aria-label',stage.title);title.setAttribute('aria-live','polite');
    const nav=box('dPhotoNav',prev,next);nav.hidden=entries.length<2;
    d.append(box('dPhotoBar',title,nav,close),stage);
    function move(step){
      at=(at+step+entries.length)%entries.length;
      const {ref,text}=entries[at];
      title.textContent=text+' · '+srcLabel(ref)+'　'+(at+1)+' / '+entries.length;
      stage.classList.remove('dActual');stage.scrollTo(0,0);load(stage,ref,text,true);
    }
    d.addEventListener('keydown',e=>{
      if(['ArrowRight','ArrowLeft'].includes(e.key)){e.preventDefault();move(e.key==='ArrowRight'?1:-1)}
    });
    d.onclick=e=>{if(e.target===d)d.close()};
    d.onclose=()=>{d.remove();if(dialog===d)dialog=null};
    document.body.append(d);d.showModal();move(0);close.focus();
  }
  function thumb(ref,entries,index,extra=''){
    const name=srcLabel(ref)+' · '+entries[index].text;
    const b=btn('',()=>zoom(entries,index));b.className='dThumb';b.dataset.kind=ref.kind;
    b.setAttribute('aria-label','放大'+name+(extra?'，'+extra:''));
    b.title='点击放大'+name;
    b.append(el('span','加载中…','dPhotoLabel'));
    b.loadThumb=()=>{load(b,ref,name);if(extra)b.append(el('span',extra,'dMorePhotos'))};
    observe.observe(b);return b;
  }
  function strip(refs,text,other=[]){
    if(!refs?.length)return;
    const entries=[...refs,...other].map(ref=>({ref,text}));
    const strip=box('dPhotoStrip');
    for(const [i,ref] of refs.slice(0,3).entries()){
      const item=box('dPhotoSlot',thumb(ref,entries,i,i===2&&refs.length>3?'+'+(refs.length-3):''),el('span',srcLabel(ref)));
      strip.append(item);
    }
    return strip;
  }
  function sample(work,trace){
    if(!work.photoSample?.length)return;
    const grid=box('dPhotoGrid'),entries=work.photoSample.map(r=>({ref:r.images[0],text:'表 '+r.sheet+' · '+r.where+(r.caption?' · '+r.caption:'')}));
    grid.id='designPhotoGrid';
    for(const [i,r] of work.photoSample.entries()){
      const line=box('dPhotoSlot',thumb(entries[i].ref,entries,i),el('span',r.caption||r.where));
      line.title=entries[i].text;grid.append(line);
    }
    const more=btn('逐行看图',trace,'designPhotoTrace');more.className='pLink';
    return box('dBatchPhotos',box('pBetween',el('strong','本批款图'),
      note(work.pictureRows+' 行有图'+(work.pictureRows>entries.length?'，先显示前 '+entries.length+' 行':'')+'，点击可放大'),more),grid);
  }
  function clear(){
    epoch++;dialog?.close();observe.disconnect();waiting.length=0;active.clear();
  }
  return {clear,strip,sample,resetList:()=>{observe.disconnect();waiting.length=0}};
};
