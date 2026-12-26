// 只从本批已通过核对的款卡建立队列。重新清洗后仅保留仍属于本款的改动。
const styleTags=makeStyleTags();
let tagEditor;
function tagFile(){
  if(!batch.result||!batch.tagEdits.size)return undefined;
  return styleTags.file(batch.result,batch.tagEdits,batch.tagCursor);
}
function reconcileTags(){
  if(!batch.result||!batch.tagEdits.size&&!batch.tagCursor)return;
  const live=new Map(batch.result.cards.filter(styleTags.reviewable).map(c=>[c.款号,c]));
  if(!live.has(batch.tagCursor))batch.tagCursor='';
  const keep=new Map();
  for(const [code,v] of batch.tagEdits){
    const c=live.get(code);
    if(!c)continue;
    const updated={...v,role:c.补标原因?v.role:c.款式角色};
    // 换图、撤回配图或补进原表标签后，旧图上确认的建议不能套到新证据。
    if((v.review||v.empty&&!c.特征待核)&&(!styleTags.eligible(c)||v.basis!==styleTags.basis(c))){
      updated.features=c.款式特征;delete updated.empty;delete updated.review;delete updated.basis;
    }
    if(v.resolved&&!c.特征待核)delete updated.resolved;
    styleTags.update(c,keep,updated);
  }
  batch.tagEdits=keep;
}
function tagEntry(){
  const cards=batch.result?.cards;
  if(!cards?.length||batch.media.only)return '';
  const stat=styleTags.counts(cards,batch.tagEdits),ai=styleTags.featureCounts(cards,batch.tagEdits);
  const total=cards.filter(styleTags.reviewable).length,pending=stat.pending+ai.only;
  if(!total)return '';
  const title=stat.pending&&ai.only?fmt(pending)+' 款待打标':stat.pending?fmt(stat.pending)+' 款待补角色':ai.only?fmt(ai.only)+' 款待核特征':'已完成 '+fmt(total)+' 款打标';
  const desc=[stat.pending&&ai.only?fmt(stat.pending)+' 款待补角色':'',ai.pending?fmt(ai.pending)+' 款可看图核对特征':'',stat.imported?'保留原表已有的 '+fmt(stat.imported)+' 款角色':'同款不同颜色、尺码只标一次',
    stat.conflicts?'待补中有 '+fmt(stat.conflicts)+' 款角色冲突':'',stat.unknown?fmt(stat.unknown)+' 款原值待确认':'',
    stat.marked&&stat.pending?'已补 '+fmt(stat.marked)+' 款':''].filter(Boolean).join('。');
  return `<section class="tagEntry"><div><h2>${title}</h2><p>${desc}。</p></div>
    ${btn('styleTags',(pending?'款式打标':'复查打标')+' '+icon('arrow'),'primary')}</section>`;
}
function startTags(){
  if(tagEditor||!batch.result?.cards.some(styleTags.reviewable))return;
  const room=document.createElement('dialog');
  room.id='tagRoom';room.setAttribute('aria-label','款式打标');
  room.addEventListener('close',()=>{
    tagEditor?.dispose();tagEditor=null;room.remove();
    if(batch.result){
      render();
      document.querySelector('[data-do="styleTags"]')?.focus({preventScroll:true});
    }
  },{once:true});
  document.body.append(room);
  batch.tagEdits=new Map(batch.tagEdits);
  tagEditor=mountStyleTagger(room,batch.result,{
    edits:batch.tagEdits,worker,change:()=>{batch.saved=false;batch.kept.delete('common')},cursor:batch.tagCursor,cursorChanged:code=>batch.tagCursor=code,
    close:()=>room.close()
  });
  room.showModal();room.scrollTop=0;
  const heading=room.querySelector('h1');heading.tabIndex=-1;heading.focus({preventScroll:true});
}
