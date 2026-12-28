'use strict';
// 与本机页面通信。库密钥、原图、向量、未映射明细及完整历史都留在独立工作线程。
function makeWorkspace(registry,vault,vision,linker,learned,cat){
  const {assert}=cat;
  let library=null,matching=null,session=null,context=null,paused=false;
  let memo=new Map(),lastQuery=null;
  const book=()=>library?.book;
  const info=()=>library?registry.summarize(book()):null;
  function reset(){
    memo.clear();matching=null;session=null;context=null;lastQuery=null;
  }
  function pin(next,parts,plans){
    const r=next.result,items=r.photos?.items||[];
    if(library)r.libraryRevision=library.meta.rev;
    const allowed=new Set(items.map(p=>p.SHA256));
    for(const hash of memo.keys())if(!allowed.has(hash))memo.delete(hash);
    session=next;context={parts,plans};matching=null;lastQuery=null;
    return r;
  }
  function lookup(){
    if(!matching){
      const {parts=[],plans={}}=context||{},r=session?.result;
      matching={...linker.candidates(r?.rows||[],book()),extras:r?linker.hints(parts,plans,r,learned.splitSpec):new Map(),
        all:new Map()};
      for(const x of r?.rows||book()?.rows.values()||[])if(x.unbound||x.chosen)matching.all.set(x.id,x);
    }
    return matching;
  }
  function listStyles(q){
    const term=cat.fold(q);
    const list=[];
    for(const c of lookup().styles.values()){
      if(term&&!cat.fold(c.no).includes(term)&&![...c.names].some(x=>cat.fold(x).includes(term))&&
        ![...c.codes].some(x=>cat.fold(x).includes(term)))continue;
      list.push({style:c.no,name:[...c.names][0]||''});if(list.length>=25)break;
    }
    return list;
  }
  function promptRow(id,showImage=false){
    const group=lookup(),row=group.all.get(id);
    assert(row,'该行已经处理或没有配款任务。');
    const clues=group.extras.get(id)||{};
    const hasImg=!!context&&!!vision.rowImage(row,context.parts,context.plans);
    const options=showImage&&lastQuery?.row===id?lastQuery.matches:[];
    const candidates=row.blocked?[]:group.suggest(row,clues,options);
    const details=candidates.map(item=>{
      const c=group.styles.get(item.style);
      const first=options.find(o=>o.style===item.style);
      return {...item,colors:[...c.colorLabels].slice(0,6),sizes:[...c.sizeLabels].slice(0,7),thumb:first?.thumb||book()?.cards.get(item.style)?.images?.find(p=>p.feature&&cat.tags.permitted(cat.tags.rightsIndex([],book().rows.values())(p.hash,item.style),'内部预览'))?.feature.thumb||''};
    });
    return {clues,hasImg,id,candidates:details,identity:linker.identity(row),evidence:linker.descriptor(row),styles:group.styles.size,
      ...(!session?{historical:row,latest:info().latest}:{})};
  }
  async function analyze(msg){
    const q=msg.mode,indexed=vision.entries(book(),session,memo);
    if(q==='overview'){
      const list=session?.result?.photos?.items||[],can=vision.licensed(book(),session);
      const eligible=list.filter(p=>can(p.SHA256,p.款号));
      return {refs:indexed.size,ready:eligible.filter(p=>indexed.has(p.SHA256)).length,pending:eligible.filter(p=>!indexed.has(p.SHA256)&&!memo.has(p.SHA256)).length,
        unresolved:session?.queue?.size||0,ignored:list.length-eligible.length+eligible.filter(p=>memo.has(p.SHA256)&&!memo.get(p.SHA256)).length};
    }
    if(q==='index'){
      const can=vision.licensed(book(),session);
      const items=msg.choice?libraryImages(prepareEvent(msg.choice)).filter(p=>can(p.SHA256,p.款号)):undefined;
      paused=false;return vision.index(book(),session,memo,msg.cap||0,()=>paused,items);
    }
    if(session?.result?.photos?.items?.length&&session.result.photos.items.length<=12&&q!=='source'){
      await vision.index(book(),session,memo,12);
    }
    let source,ref='';
    if(q==='input')source=await vision.fromFile(msg.file);
    else if(q==='row'){
      const row=lookup().all.get(msg.row);
      const handle=vision.rowImage(row,context.parts,context.plans);
      assert(handle,'本行没有可用的单一主图。请选择授权图片。');
      source=await vision.readAsset(handle);
    }else if(q==='source'){
      const item=session?.result?.photos?.items.find(x=>x.路径===msg.ref);
      assert(item,'该图片不在本批已核实的资料中。');
      source=await session.sourcePicture(msg.ref);
    }else if(q==='loose'){
      const qList=[...session.queue.keys()];
      ref=qList[msg.i||0];assert(ref,'没有此待配图片。');
      source=await session.sourcePicture(ref);
    }else throw Error('请选择图片来源。');
    const {signature,...x}=await vision.query(source,book(),session,memo,q==='source');
    if(q==='source')memo.set(x.hash,signature);
    lastQuery={...x,ref,row:msg.row||'',signature};
    return {...x,ref,...(msg.row?{match:promptRow(msg.row,true)}:{})};
  }
  const nextId=()=>'B'+String(book().events.length+1).padStart(5,'0')+'-'+crypto.randomUUID().slice(0,8);
  function prepareEvent(choice,tags){
    assert(library&&session?.result?.zones.common&&context,'请用已解锁的款式库导入业务资料。');
    return registry.buildEvent(book(),cat.tags.apply(session.result,tags),context.parts,context.plans,memo,choice,nextId());
  }
  // 保留库内或尚未确认的冲突图，不计入本次入库索引。已入库但尚未建索引的同图仍可补建。
  function libraryImages(event){
    const items=session.result.photos?.items||[];
    const excluded=new Set(event.conflicts.filter(c=>c.ref.startsWith('pic-')&&c.action!=='new').map(c=>c.ref));
    return excluded.size?items.filter((_,i)=>!excluded.has('pic-'+i)):items;
  }
  async function run(msg){
    switch(msg.type){
      case 'libList':return vault.listing();
      case 'libAdopt':{
        assert(!library&&session?.result?.zones.common,'仅可将已核实的临时业务批次存入新库。');
        assert(session.result.scope===msg.scope||session.result.scope==='本地批次'&&!context.parts.some(p=>p.upstream),'本批有指定的品牌代号，请使用同一代号。');
        library=await vault.create(msg.scope,msg.pass);
        session.result.scope=msg.scope;matching=null;return info();
      }
      case 'libOpen':{
        assert(!library&&!session,'请先锁定已打开的库并清空本批。');
        if(msg.mode==='create')library=await vault.create(msg.scope,msg.pass);
        else if(msg.mode==='import')library=await vault.restore(msg.file,msg.pass);
        else library=await vault.unlock(msg.scope,msg.pass);
        reset();return info();
      }
      case 'libDetail':return registry.detail(book(),msg.filter);
      case 'libResolve':{
        assert(library&&!session&&msg.expected===info()?.latest,'请先结束当前批次，再重新打开库内未配清单。');
        const r=lookup().all.get(msg.row);
        assert(r&&r.unbound,'请选择仍未配款的历史记录。');
        const e=registry.resolveEvent(book(),r,msg.decision,nextId());
        if(!msg.confirm){
          const check=registry.stage(book(),e);
          return {total:book().binding.unbound-check.binding.unbound,remaining:check.binding.unbound};
        }
        library=await vault.save(library,e);reset();return info();
      }
      case 'libBackup':return vault.backup(library);
      case 'libExport':return registry.exportBook(book());
      case 'libDelete':{
        assert(!session&&library,'请先清空临时批次。');
        await vault.remove(library,msg.scope);library=null;reset();return null;
      }
      case 'libUndo':{
        assert(!session&&library,'请先清空临时批次。');
        library=await vault.undo(library,msg.latest);reset();return info();
      }
      case 'libPlan':{
        const x=prepareEvent(msg.choice,msg.tags);
        const available=vision.entries(book(),session,memo);
        const can=vision.licensed(book(),session);
        const pendingImages=libraryImages(x).filter(p=>!available.has(p.SHA256)&&!memo.has(p.SHA256)&&can(p.SHA256,p.款号)).length;
        return {needsScope:x.needsScope,brand:x.meta.brand,stats:x.meta.stats,pending:x.pending,total:x.conflicts.length,changed:x.changed,
          conflicts:x.conflicts.slice(msg.offset||0,(msg.offset||0)+8),current:info(),pendingImages};
      }
      case 'libSave':{
        assert(msg.expected===info()?.latest,'库内批次已更新，请重新查看差异。');
        const x=prepareEvent(msg.choice,msg.tags);
        library=await vault.save(library,x);
        matching=null;lastQuery=null;return info();
      }
      case 'matchRow':{
        const base=promptRow(msg.row);
        if(base.hasImg&&(book()?.vectors||memo.size||session?.result.photos?.items.length&&session.result.photos.items.length<=12)){
          try{
            const {match,...picture}=await analyze({mode:'row',row:msg.row});
            return {...match,picture};
          }catch{
            base.imageNote='本行主图未能比对，已按文字线索列出候选。可以另选本机参考图。';
          }
        }
        return base;
      }
      case 'matchSearch':return listStyles(msg.q);
      case 'vision':return analyze(msg);
      default:throw Error('本机工作区操作不存在。');
    }
  }
  function accepted(attach){
    if(lastQuery?.ref&&attach?.[lastQuery.ref]?.hash===lastQuery.hash)memo.set(lastQuery.hash,lastQuery.signature);
  }
  return {run,reset,book,info,pin,accepted,pause:()=>{paused=true}};
}
if(typeof module!=='undefined')module.exports={makeWorkspace};
