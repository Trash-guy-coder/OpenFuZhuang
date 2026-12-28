// 款图界面与一般字段分离，工作台只取当前一款的预览。原图留在 Worker 持有的本机文件。
const photoOps=new Set(['locatePhotos','template','exercise','photoDemo','folder','photos','gallery','photoPrev','photoNext',
  'photoAt','photoPick','photoZoom','photoIssues','photoCloseZoom','photoSave','allImages','imageVolume','photoBack','moreCandidates',
  'caseTry','caseBook','flowTry','flowBook','plate','plateFilter','plateTurn','plateZoom','rowPlate']);
const fileList=files=>files.map(f=>({name:f.name,path:f.webkitRelativePath||f.path||f.name,blob:f.blob||f}));
const imageName=s=>/\.(png|webp|jpe?g)$/i.test(s);
const bytesText=n=>n>=1073741824?(n/1073741824).toFixed(2)+' GiB':n>=1048576?(n/1048576).toFixed(1)+' MiB':Math.ceil(n/1024)+' KiB';
const asXlsx=key=>new File([Uint8Array.from(atob(GALAXY_PICS[key]),c=>c.charCodeAt(0))],key+'.xlsx',
  {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
// 内置案例保持独立。只有主动点「试用」才会把案例作为一批临时数据导入。
const plateURLs=[];
const plateTypes=['平铺图','模特上身多视角','设计细节图'];
function viewOptions(chosen){
  // 三个业务类别放在前面，只有已知方向时才用可选的具体位置。
  const basic=['正反面平铺合图',...plateTypes];
  const opts=list=>list.map(v=>opt(v,v,chosen)).join('');
  return `<optgroup label="常用类型">${opts(basic)}</optgroup><optgroup label="已知方向时可选">${opts(meta.views.filter(v=>!basic.includes(v)))}</optgroup>`;
}
const photoNo=i=>String(i).padStart(2,'0');
const plateData=[
  GALAXY_CASE.local?[0,'正反面平铺合图','正面与背面合在一张，按一张原图归档。']:[0,'正面平铺','从正面查看宽袖和斜袋的位置。'],
  [1,GALAXY_CASE.local?'正面':'人台正面','上身照按实际拍摄角度提供。'],
  [1,GALAXY_CASE.local?'侧面':'人台背面','第二张可以是侧面、背面或其他角度。'],
  [2,GALAXY_CASE.local?'白色挂钩特写':'前襟绳结','默认一张设计细节，可用单处特写或细节拼版。'],
  [2,GALAXY_CASE.local?'小狗刺绣特写':'斜袋与条纹','有第二个细节时可以再加一张，最多两张。']
];
const caseName=GALAXY_CASE.local?'粉色短款外套':'细条纹宽袖夹克';
function plateURL(i){
  if(!plateURLs[i]){
    const src=GALAXY_CASE.plates[i];
    const bytes=Uint8Array.fromBase64?Uint8Array.fromBase64(src):Uint8Array.from(atob(src),c=>c.charCodeAt(0));
    plateURLs[i]=URL.createObjectURL(new Blob([bytes],{type:GALAXY_CASE.local?'image/png':'image/jpeg'}));
  }
  return plateURLs[i];
}
let plateIndex=0;
function lookbook(){
  return `<section class="lookbook" aria-labelledby="lookTitle">
    <div class="lookTop">
      <div class="lookName"><span class="redFlag">${GALAXY_CASE.local?'仅本机':'AI 生成'}</span><h2 id="lookTitle">${caseName}</h2><span class="caseCode">JK001</span></div>
      <div class="plateFilters" role="group" aria-label="查看案例图片">
        ${['全部',...plateTypes].map((t,i)=>btn('plateFilter',t+'<sup>'+[5,1,2,2][i]+'</sup>','filterKey',`data-i="${i-1}" aria-pressed="${!i}"`)).join('')}
      </div>
      <div class="caseActions">${btn('caseTry','用示例试一遍 '+icon('arrow',17),'textKey runExample')}</div>
    </div>
    <div class="plates">
      ${plateData.map(([kind,caption],i)=>`<article class="plate" data-category="${kind}">
        <button type="button" data-do="plate" class="plateImage p${i}" data-i="${i}" aria-label="查看${plateTypes[kind]}，${caption}">
          <img alt="${caseName}，${caption}" src="${plateURL(i)}"><span class="zoomCue">${icon('plus',17)}</span>
        </button>
        <div class="caption"><div><h3>${plateTypes[kind]}</h3><p>${caption}</p></div><span class="plateNumber">${photoNo(i+1)}</span></div>
      </article>`).join('')}
    </div>
  </section>`;
}
function showPlate(i){
  modal('JK001　/　'+caseName,`<div id="caseViewer"><button class="largePlate" data-do="plateZoom" aria-label="放大或缩小案例图片" aria-pressed="false"><img id="caseFull" alt=""></button>
    <div class="plateFoot"><div aria-live="polite" id="plateDetails"></div>
      <div class="plateTurn">${btn('plateTurn',icon('left',21),'','data-i="-1" aria-label="上一张"')}<span id="platePosition"></span>${btn('plateTurn',icon('arrow',21),'','data-i="1" aria-label="下一张"')}</div>
    </div></div>`);
  $('dialog').classList.add('lookModal');
  plateIndex=i;turnPlate(0);
}
function turnPlate(offset){
  const active=[...document.querySelectorAll('.plate:not([hidden]) [data-do="plate"]')].map(x=>Number(x.dataset.i));
  if(!active.length)return;
  const pos=(active.indexOf(plateIndex)+offset+active.length)%active.length;
  plateIndex=active[pos];
  const [kind,t,desc]=plateData[plateIndex],img=$('caseFull'),box=img.parentNode;
  box.setAttribute('aria-pressed','false');box.scrollTo(0,0);
  img.alt=caseName+' · '+t;img.src=plateURL(plateIndex);
  $('plateDetails').innerHTML=`<h3>${plateTypes[kind]}　/　${t}</h3><p>${desc}</p>`;
  $('platePosition').textContent=photoNo(pos+1)+' / '+photoNo(active.length);
  for(const b of document.querySelectorAll('.plateTurn button'))b.disabled=active.length===1;
}
function imageTitle(type,number,view){
  if(!type||type===plateTypes[0])return view||type;
  const hint={模特上身正面:'正面',模特上身侧面:'侧面',模特上身背面:'背面'}[view]||'';
  return type+' '+photoNo(number)+(hint?' · '+hint:'');
}
async function dropFiles(dt){
  const plain=[...dt.files],items=[...(dt.items||[])].filter(x=>x.kind==='file');
  const roots=items.map(x=>x.webkitGetAsEntry?.());
  const folder=roots.some(x=>x?.isDirectory);
  if(!folder)return plain;
  if(roots.some(x=>!x))return null;
  const files=[];
  async function walk(entry,deep=0,prefix=''){
    if(deep>12)throw Error('目录层级太深，请只选择本批资料所在的文件夹。');
    const path=prefix+entry.name;
    if(entry.isDirectory){
      const reader=entry.createReader();
      for(;;){
        const entries=await new Promise((ok,fail)=>reader.readEntries(ok,fail));
        if(!entries.length)break;
        for(const child of entries){
          if(child.isDirectory&&/^(?:\.|~\$|__MACOSX$)/i.test(child.name))continue;
          await walk(child,deep+1,path+'/');
        }
      }
    }else if(entry.isFile){
      // 这里只列名称。历史表、临时文件和用户取消勾选的文件均不访问文件内容。
      files.push({entry,path,name:entry.name});
      if(files.length>40036)throw Error('文件过多，请按品牌或波段分批。');
    }
  }
  // 部分 file: 页面能列出入口但无法枚举目录。任何一步失败均不返回部分清单。
  for(const entry of roots)await walk(entry);
  if(!files.length)throw Error('文件夹里没有可选文件，请选择本批资料所在的目录。');
  return files;
}
async function addPictures(el){
  const folder=el.id==='folder';
  const files=[...el.files].filter(f=>!folder||imageName(f.name)&&!/(^|\/)\./.test(f.webkitRelativePath));
  el.value='';
  if(!files.length)return toast('没有选中可用的 JPG、PNG 或 WebP。');
  if(!batch.result)return load(files);
  return supplementPictures(files);
}
async function supplementPictures(files){
  if(!files.length||!batch.result||batch.demo)return;
  close();
  const r=await rpc('addPhotos',{files:fileList(files),options:options()},'正在补充图片，保留表格修正');
  Object.assign(batch,r,{saved:false});
  batch.kept.delete('common');
  if(batch.step===4&&nextPreviewStep(batch.result)===3)go(3);else render();
  toast('已补选图片并重新核对。');
}
function resources(page='templates'){
  const practice=page==='practice',canTry=!library&&!hasInput();
  const nav=`<div class="sectionTabs" role="group" aria-label="选择资料">
    ${[['templates','交图模板'],['practice','练习资料']].map(([id,label])=>btn('resourcesPage',label,'filterKey',`data-page="${id}" aria-pressed="${page===id}"`)).join('')}
  </div>`;
  const choice=(name,value,label,checked=false)=>`<label><input type="radio" name="${name}" value="${value}" ${checked?'checked':''}><span>${label}</span></label>`;
  const group=(title,desc,actions)=>`<div class="practiceRow"><div><h3>${title}</h3><p>${desc}</p></div><div class="btns">${actions}</div></div>`;
  const getFile=(op,label='下载表格')=>btn(op,icon('download',15)+label,'small');
  const example=(op,downloadOp)=>`${canTry?btn(op,'试用','small'):''}${getFile(downloadOp)}`;
  modal('模板与练习',nav+(practice?`<div class="practiceList">
    ${group(GALAXY_CASE.local?'合图与多视角':'示例款图','JK001 · '+caseName+'，含两张细节图。',getFile('caseBook','下载案例表'))}
    ${group('正背分开交图','正背分列，保留原始拍摄方向。',example('exercise','photoDemo'))}
    ${group('单款复盘','K17 · 看同款改稿、下单和两次改期。12 张虚构表，无需补图。',example('flowTry','flowBook'))}
    ${group('三表联查','对照款图，练习按 SKU 核对验货数量和评审记录。',example('demo','sample'))}
    ${group('分两批建库','用第二批数据补齐已有款式。',btn('libPractice','跨批练习 '+icon('arrow',15),'small'))}
  </div>${canTry?'':'<p class="hint">已打开款式库或批次时，只提供练习表下载。请另用练习库。</p>'}`:
  `<form id="templateForm">
    <fieldset><legend>平铺图</legend><div class="segmented">${choice('flat','combined','正反合图',true)}${choice('flat','split','正反分开')}</div></fieldset>
    <fieldset><legend>设计细节图</legend><div class="segmented">${choice('details','one','1 张',true)}${choice('details','two','2 张')}</div></fieldset>
    <div class="sheetPreview" aria-live="polite" id="sheetPreview"></div>
    <p>每款最多 ${meta.maxPerStyle} 张，不必填满。模特上身照不限角度，细节图最多 ${meta.detailLimit} 张。</p>
    <div class="line"><span class="hint">Excel 工作簿　/　.xlsx</span>${btn('template',icon('download',16)+'下载模板','primary')}</div>
  </form>
  <details class="handoff"><summary>已有报表或图片文件夹怎么交？</summary>
    <p>在现有表里保留 ERP 款号，每张图占一列。浮动图左上角对齐单元格。WPS 或 Excel 请另存为 XLSX。</p>
    <p>也可先选含款号的报表，再添加图片文件夹。比如 JK001_正面平铺图.png、JK001_背面平铺图.png 或 JK001_正反面平铺合图.png。上身与细节可以按 01、02 编号。</p>
    <p>同款色码共用图片。正反合图或细节拼版都按一张计。可按实际用途调整图片列名，例如把空出的平铺列改成「模特上身多视角 05」。</p>
    <p class="hint">请使用已获授权的本地 JPG、PNG、WebP。每张最多 32 MiB、4800 万像素，每批最多 4 万张。XLSX 或图片 ZIP 单个最多 8 GiB，整批不超过 16 GiB。不会读取网络链接。</p>
  </details>`));
  $('dialog').classList.add('resourceModal');
  if(!practice){
    const form=$('templateForm');
    form.onchange=()=>{
      const split=form.elements.flat.value==='split',two=form.elements.details.value==='two';
      const columns=split?['正面平铺','背面平铺']:['正反合图'];
      const modelCount=meta.maxPerStyle-columns.length-(two?2:1);
      for(let i=1;i<=modelCount;i++)columns.push('上身 '+photoNo(i));
      columns.push('细节 01');
      if(two)columns.push('细节 02');
      form.dataset.book=two?(split?'分图双细节模板':'合图双细节模板'):(split?'分图模板':'品牌款图模板');
      $('sheetPreview').innerHTML=`<div class="line"><h3>列布局预览</h3><span class="hint">1 列款号　/　${columns.length} 列图片</span></div>
        <div class="sheetFields">${['款号',...columns].map(t=>`<span>${t}</span>`).join('')}</div>`;
    };
    form.onchange();
  }
}
function bareOption(){
  return `<label class="bare">仅用款号或 SKU 命名的图<select id="bareView" aria-label="只有款号或 SKU 的图片类型">${opt('','暂不指定类型',batch.bareView)}${viewOptions(batch.bareView)}</select></label>`;
}
function libraryPhotos(checked=false){
  const {count,bytes,ignored}=batch.media;
  const action=checked?btn('delivery','查看交付 '+icon('arrow'),'primary big'):batch.result?
    btn('backResults','返回图片核对','primary'):btn('check','按原款号核对 '+icon('arrow'),'primary big');
  const bar=`<div class="title"><div><h1>${checked?'核对补交款图':'给库内款式补图'}</h1>
    <p>从 ${esc(library.scope)} 的 ${fmt(library.styles)} 款中查找。只核对本次交来的图，未交的款式不计缺图。</p></div><div class="btns">${action}</div></div>`;
  const compare='<div id="supplementImages" class="compareBlock" aria-live="polite"></div>';
  if(checked)return bar+photoStrip()+`<div class="strip">${btn('progress',icon('clock',15)+'核对进度','small')}${btn('undo','撤销','small',batch.undo.length?'':'disabled')}${btn('redo','恢复','small',batch.redo.length?'':'disabled')}</div>
    <section class="panel pad pile">${compare}<h3>只补图片，不会重复添加商品记录</h3>
    <p>在「看图找款」核对无款号或缺类型的图。上身角度不限。细节超过两张或同一平铺位置有不同原图时，在「按款看图」中选择。替换旧图需要另行确认。</p>
    <div class="btns">${bareOption()}</div></section>`;
  return bar+`<section class="panel pad pile"><h2>${fmt(count)} 张本机图片　·　${bytesText(bytes)}</h2>
    <p>支持“00127_正面平铺图.jpg”或“00127/正面平铺图.jpg”。如果整批图片文件名只有款号，且类型一致，可一次指定类型。${ignored?'忽略了 '+fmt(ignored)+' 条非图片文件。':''}</p>
    <div class="btns">${bareOption()}${btn('folder','添加图片文件夹','small')}${btn('photos','选图或 ZIP','small')}</div>
    ${compare}<p class="hint">只使用已获授权的图片。新款需要先导入含原款号的报表，图片文件名不会创建新款。</p></section>`;
}
function libraryPhotoDelivery(){
  const p=batch.result.photos.stats;
  return `<div class="title"><div><h1>交付补充款图</h1><p>核实类型和素材授权后，分别保存索引与原图。</p></div></div>
    <div class="deliver"><div class="pile"><section class="panel delivery pile"><h2>${esc(batch.scope)}　·　本次图片索引</h2>
    <p>${fmt(p.photos)} 张可交付　·　已配图 ${fmt(p.ready)} 款　·　待核 ${fmt(p.review)} 款　·　未配款 ${fmt(p.unmatched)} 处</p>
    <div class="btns">${btn('download',icon('download')+'下载资料包','primary')}${btn('excel','仅下载 Excel')}</div>
    <div id="supplementImages" class="compareBlock" aria-live="polite"></div><p class="hint">仅含本次图片索引、款号与待核位置。没有导入新的业务记录。</p></section>${photoDelivery()}</div>
    <div class="pile">${storePanel()}<section class="panel pad pile"><h3>分开保存</h3><p>加密备份保留款图索引和已建特征，高清原图由企业另存。原来已经入库的款图也不会重复下载。</p></section></div></div>`;
}
function photoImport(fixed){
  const {count,placements,bytes,ignored}=batch.media;
  const peek=batch.info.find(i=>i.id===batch.part),selection=peek&&selected(peek.id);
  const has=selection?.use&&!peek.locked&&catalog[selection.table]?.zone==='common'&&(count||peek.pictures);
  const choices=batch.info.filter(i=>selected(i.id).use&&['B02','D05'].includes(selected(i.id).table));
  if(!choices.length&&!count&&!placements)return '';
  const auto=!!(count||choices.some(i=>selected(i.id).table==='D05'||i.pictures||Object.keys(selected(i.id).photos||{}).length));
  return `<section class="panel photoLine"><div><h3>款式图片　<span class="hint">${bytesText(bytes)} · 本批</span></h3>
    <p>${count||placements?`表内 ${fmt(placements)} 处图片，另选 ${fmt(count)} 张${ignored?'，忽略 '+fmt(ignored)+' 个非图片条目':''}。`:`每款最多 ${meta.maxPerStyle} 张，不必填满。正反可合可分，细节最多 ${meta.detailLimit} 张。`}${choices.length?'':library?.styles?'独立款图按库内款号核对。':!count&&placements?'原表图片只作对照。':'请先选商品色码表或款式图片表。'}</p></div>
    <div class="btns">${count?bareOption():''}${!auto?`<label class="toggle"><input type="checkbox" id="requirePhotos" ${batch.requirePhotos?'checked':''} ${fixed?'disabled':''}>核对缺图</label>`:''}
      ${batch.demo?'':btn('folder',icon('folder')+'添加图片文件夹','small')+(fixed?btn('photos','补图','small'):'')}</div>${has?'<div id="sheetImages" aria-live="polite"><p class="hint">正在读取本表图片…</p></div>':''}</section>`;
}
function photoMapping(current,plan,freeze){
  if(!['B02','D05'].includes(plan.table)||current.locked)return '';
  const known=Object.keys(plan.photos||{}).length,anchors=current.anchors;
  const choices=current.labels.map((label,i)=>({i,label})).filter(x=>x.label&&!Object.values(plan.map).includes(x.i));
  if(!choices.length)return '';
  const needs=anchors.some(i=>!plan.photos?.[i]&&current.labels[i]);
  return `<details class="angleMap" ${known||needs||plan.table==='D05'?'open':''}><summary>图片列 · ${known?'已识别 '+known+' 列':needs?'请确认图片类型':'可选'}</summary>
    <p class="hint">表格里有图或文件名时，核对原列对应的类型。独立图片按文件名配款。</p>
    <div class="angleCols">${choices.map(({i,label})=>`<label class="stack">${colName(i+current.offset+1)} · ${esc(label)}
      <select data-angle="${i}" aria-label="${esc(label)} 图片类型" ${freeze}>${opt('',anchors.includes(i)?'有图 · 请选择类型':'非图片列',plan.photos?.[i]||'')}${viewOptions(plan.photos?.[i])}</select></label>`).join('')}</div></details>`;
}
function photoStrip(){
  const pics=batch.result.photos;
  if(!pics)return '';
  const s=pics.stats;
  return `<section class="panel photoLine"><div><h3>款图核对　${fmt(s.photos)} 张　<span class="hint">${fmt(s.styles)} 款</span></h3>
    <p>已配图 ${fmt(s.ready)} 款　缺图 ${fmt(s.missing)} 款　待核 ${fmt(s.review)} 款${s.unmatched?'　未配款 '+fmt(s.unmatched)+' 处':''}${s.duplicates?'　折叠同图 '+fmt(s.duplicates)+' 次':''}</p>${s.rightsPending?'<p class="hint">'+fmt(s.rightsPending)+' 张图片授权待核。请在交付表「逐图授权」登记，随原表重新导入。</p>':''}</div>
    <div class="btns">${batch.demo?'':btn('folder','补图片文件夹','small')+btn('photos','补图','small')}${pics.issues.length?btn('photoIssues','看问题 '+fmt(pics.issues.length),'small'):''}${s.styles?btn('gallery','按款看图 '+icon('arrow',15),'small soft'):''}${btn('visionHome','看图找款'+(pics.unassigned?' · '+fmt(pics.unassigned):''),'small '+(pics.unassigned?'primary':'soft'))}</div></section>`;
}
function photoDelivery(){
  const p=batch.result.photos;
  if(!p&&batch.instant&&!batch.demo&&batch.result.cards.length&&batch.result.sources.some(x=>x.table==='B02')){
    return `<section class="panel pad pile"><div class="line"><h2>需要配图时</h2>${btn('photos',icon('plus')+'补图','small')}</div><p>可先下载报表。直接拖入款图、图片文件夹或图片 ZIP，按款号匹配。</p></section>`;
  }
  if(!p)return '';
  const s=p.stats;
  if(batch.instant&&s.photos&&!p.issues.length)return `<section class="panel pad pile">
    <div class="line"><h3>${fmt(s.photos)} 张原图　·　${bytesText(s.bytes)}</h3>${btn('photoSave',icon('download')+'另存原图包','small')}</div>
    <p class="hint">Excel 和 ZIP 只含图片索引。原图保留拍摄信息，请单独保管。</p></section>`;
  return `<section class="panel pad pile"><div class="line"><h2>款式原图</h2>${batch.media.only&&s.styles?btn('gallery','按款看图','link'):''}</div>
    <p>${fmt(s.photos)} 张可交付 · ${bytesText(s.bytes)}。业务资料包和 Excel 内含图片索引，原图单独保存。</p>
    ${p.issues.length?`<div class="line notice warn"><span>缺图 ${s.missing} 款，待核 ${s.review} 款，未配款 ${s.unmatched} 处。</span>${btn('photoIssues','查看明细','link')}</div>`:''}
    ${s.photos?`<div class="btns">${btn('photoSave',icon('download')+'另存原图包','soft')}</div><p class="hint">原图保留拍摄信息。请先确认模特肖像、素材用途和保存位置已获授权。</p>`:`<p class="hint">尚无已配好的图片。可在上一步补图。</p>`}</section>`;
}
const cardLabel=card=>card.款号+(card.色码.length?'　/　'+card.色码.length+' 个色码':card.图片?'　/　'+card.图片.length+' 张图':'');
function cardSelector(cards){
  if(cards.length<=12)return `<div class="stack jumpStyle">
    <label for="card">选择款号 <small>本批 ${fmt(cards.length)} 款</small></label>
    <select id="card">${styleOptions(cards)}</select></div>`;
  return `<div class="stack jumpStyle">
    <label for="styleSearch">查找款式 <small>本批 ${fmt(cards.length)} 款</small></label>
    <input id="styleSearch" type="search" placeholder="输入款号或 SKU 编码，按回车定位" autocomplete="off" aria-describedby="styleHint">
    <select id="card" aria-label="选择款号">${styleOptions(cards)}</select>
    <small id="styleHint" role="status" ${cards.length<=150?'hidden':''}>先列出前 100 款，可搜索全部款式。</small></div>`;
}
function styleOptions(cards){
  const list=Array.from({length:cards.length<=150?cards.length:100},(_,i)=>i);
  if(!list.includes(batch.card))list.unshift(batch.card);
  return list.map(i=>opt(i,cardLabel(cards[i]),batch.card)).join('');
}
function chooseStyle(index){
  const card=batch.result.cards[index];
  if(!card)return;
  batch.card=index;lastTopic={kind:'cards',code:card.款号};
  if(styleTags.reviewable(card))batch.tagCursor=card.款号;
  render();
  $('styleSearch')?.focus({preventScroll:true});
}
function filterCards(q,jump=false){
  const cards=batch.result.cards,select=$('card'),hint=$('styleHint');
  if(!q.trim()){
    select.innerHTML=styleOptions(cards);select.disabled=false;
    hint.hidden=cards.length<=150;hint.textContent='先列出前 100 款，可搜索全部款式。';
    return;
  }
  const {positions,target}=findStyleCards(cards,q);
  if(jump&&target!==null)return chooseStyle(target);
  const n=positions.length;
  select.disabled=!n;
  select.innerHTML=opt('',n?'选择匹配款号':'没有匹配的款号','',true)+
    positions.slice(0,100).map(i=>opt(i,cardLabel(cards[i]),'')).join('');
  hint.hidden=false;
  const current='当前仍显示 '+cards[batch.card].款号+'。';
  hint.textContent=!n?'本批未找到这个款号或 SKU。'+current:
    (target!==null?'按回车查看 '+cards[target].款号+'。':fmt(n)+' 款匹配，请从列表选择。')+
    (n>100?'只列前 100 款，可输入更完整的编号。':'')+current;
  if(jump&&n)select.focus();
}
let thumbToken=0,thumbUrls=new Map(),albumIndex=0,candidatePage=0,issuePage=0;
function revokeThumbs(){
  ++thumbToken;
  for(const url of thumbUrls.values())URL.revokeObjectURL(url);
  thumbUrls.clear();
}
function releasePhotos(){
  revokeThumbs();
  $('dialog').classList.remove('photoDialog');
}
function onThumb(data){
  if(data.thumb!==thumbToken)return;
  const img=[...$('dialog').querySelectorAll('[data-thumb]')].find(x=>x.dataset.thumb===data.id);
  if(!img)return;
  if(data.error){img.replaceWith('预览失败，请重新选取原图');return}
  const url=URL.createObjectURL(data.blob);thumbUrls.set(data.id,url);
  img.src=url;const button=img.closest('button');button.disabled=false;
  if(button.hasAttribute('data-open-photo'))photoOperate('photoZoom',button);
}
function showAlbum(start,focusPath,page=0){
  if(Number.isInteger(start)){
    batch.photoFilter='';batch.photoSearch='';albumIndex=start;candidatePage=page;
  }
  const {stats,issues}=batch.result.photos;
  modal('款式图片',`${stats.styles>1?`<div class="albumFilters"><input id="photoSearch" type="search" value="${esc(batch.photoSearch)}" aria-label="搜索款号或 SKU" placeholder="搜索款号或 SKU">
    <select id="photoFilter" aria-label="按配图状态筛选">${['','已配图','缺图','待核'].map(t=>opt(t,t||'全部款式',batch.photoFilter)).join('')}</select>
    ${issues.length?btn('photoIssues','图片问题 '+fmt(issues.length),'small'):''}</div>`:''}
    <div id="albumReview" class="pile"></div>`);
  $('dialog').classList.add('photoDialog');
  drawAlbum();
  if(focusPath)[...$('dialog').querySelectorAll('[data-image]')].find(b=>b.dataset.image===focusPath)?.setAttribute('data-open-photo','');
}
function drawAlbum(){
  revokeThumbs();
  const box=$('albumReview'),r=batch.result,ids=[];
  const {positions}=findStyleCards(r.cards,batch.photoSearch,{album:true,filter:batch.photoFilter});
  if(!positions.length){box.innerHTML=empty('没有匹配的款式','更换款号、SKU 或配图状态后重试。');return}
  const n=Math.max(0,positions.indexOf(albumIndex));albumIndex=positions[n];
  const card=r.cards[albumIndex],s=card.款号,pics=r.photos;
  const problems=pics.issues.filter(x=>x.款号===s);
  const decisions=pics.decisions.filter(x=>x.style===s);
  function thumb(id,label,small=false){
    ids.push(id);
    return `<button class="thumb ${small?'mini':''}" data-do="photoZoom" data-image="${esc(id)}" aria-label="放大${esc(label)}" disabled><img alt="${esc(label)}" data-thumb="${esc(id)}"></button>`;
  }
  const goPhoto=(pos,op,label)=>btn(op,label,'small',positions[pos]===undefined?'disabled':'data-i="'+positions[pos]+'"');
  const opts=decisions.flatMap(d=>d.candidates.map(c=>({...c,view:d.view,picked:d.choice===c.hash||d.second===c.hash,
    order:d.choice===c.hash?1:2,limit:d.limit,full:!!(d.limit&&d.choice&&d.second)})));
  const maxPage=Math.max(0,Math.ceil(opts.length/6)-1);
  candidatePage=Math.min(candidatePage,maxPage);
  box.innerHTML=`<div class="line"><div class="group"><h2>${esc(s)}</h2>${badge(card.图片状态,card.图片状态==='已配图'?'':'warn')}
    <span class="hint">${card.图片.length} 张${card.色码.length?'　·　共用 '+fmt(card.色码.length)+' 个色码':'　·　按款收图'}</span></div>
    <div class="group">${positions.length>1?`${goPhoto(n-1,'photoPrev','上一款')}<span class="tiny">${fmt(n+1)} / ${fmt(positions.length)}</span>${goPhoto(n+1,'photoNext','下一款')}`:''}</div></div>
    ${card.图片.length?`<div class="viewGrid">${card.图片.map((pic,i)=>{
      const label=imageTitle(pic.图片类型,pic.序号,pic.角度);
      return `<article>${thumb(pic.路径,label)}<h4>${esc(label)}</h4>
        <small>${pic.宽} × ${pic.高}　·　${bytesText(pic.字节)}<br>${esc(pic.位置)}</small></article>`;
    }).join('')}</div>`:notice('这款还没有可用的图片。可直接补图，或核对下面的候选图。')}
    ${problems.length?notice(problems.slice(0,5).map(x=>[x.位置,x.角度,x.问题].filter(Boolean).join(' · ')).join('　/　'),true):''}
    ${opts.length?`<div class="line"><h3>${decisions.some(d=>d.limit===2)?'选择要保留的图片 · 细节可选 1 或 2 张':'核实同一类型的候选图'}</h3>${maxPage?`<div class="btns">${btn('moreCandidates','上一组','small',candidatePage?'data-i="'+(candidatePage-1)+'"':'disabled')}${btn('moreCandidates','下一组','small',candidatePage<maxPage?'data-i="'+(candidatePage+1)+'"':'disabled')}</div>`:''}</div>
      <div class="candidates">${opts.slice(candidatePage*6,candidatePage*6+6).map(c=>`<article>${thumb(c.id,c.view,true)}
        <div><h4>${esc(c.view)}</h4><small>${esc(c.ref)} · ${c.width} × ${c.height}</small>
          ${btn('photoPick',c.picked?(c.limit?'已选 '+c.order+' · 撤回':'已选 · 撤回'):c.full?'已选满':'用这张','small '+(c.picked?'soft':''),`data-view="${esc(c.view)}" data-hash="${c.hash}" aria-pressed="${c.picked}" ${c.full&&!c.picked?'disabled':''}`)}</div></article>`).join('')}</div>`:''}
    <div class="line"><span class="hint">点图放大。原图按款保存，合图按一张计算。</span>
      <div class="btns">${!batch.demo?btn('photos','补图','small'):''}</div></div>
    <button class="zoomPhoto" id="zoomPhoto" aria-label="关闭大图" data-do="photoCloseZoom" hidden></button>`;
  if(ids.length)worker.postMessage({type:'previews',token:thumbToken,ids});
}
function photoIssues(page=0){
  issuePage=page;
  const {issues}=batch.result.photos,pages=Math.ceil(issues.length/15);
  modal('图片核对清单',`<p>图片问题单独处理，业务表照常交付。已排除的图片不会进入原图包。</p>
    ${batch.media.count?bareOption():''}
    ${issues.length?`<div class="tablewrap"><table><thead><tr><th>款号 / 类型</th><th>位置</th><th>问题</th></tr></thead><tbody>
    ${issues.slice(page*15,page*15+15).map((x,i)=>`<tr><td>${x.款号?btn('photoAt',esc(x.款号),'link','data-i="'+(page*15+i)+'"'):'未配款'}<br><small>${esc(x.角度)}</small></td>
      <td>${esc(x.位置||'—')}<small class="localName" data-local="${esc(x.位置.split(' · ').at(-1))}"></small></td><td>${esc(x.问题)}</td></tr>`).join('')}</tbody></table></div>
      <div class="line"><span class="hint">P 为所选原图序号，Z 为压缩包及其中的图片序号，F 为原表。${batch.media.count?btn('locatePhotos','在本机显示文件名','link'):''}</span>
      <div class="group">${btn('photoIssues','上一页','small',page?'data-i="'+(page-1)+'"':'disabled')}${page+1}/${pages}${btn('photoIssues','下一页','small',page+1<pages?'data-i="'+(page+1)+'"':'disabled')}</div></div>`:empty('没有待核图片','当前批次没有需要处理的图片问题。')}
    <div class="btns end">${batch.demo?'':btn('photos','补图')}${btn('photoBack','按款看图','soft')}</div>`);
  $('dialog').classList.add('photoDialog');
}
function saveImages(){
  const p=batch.result.photos;
  const supports=typeof window.showSaveFilePicker==='function'&&window.isSecureContext;
  const hasMany=p.volumes.length>1;
  const partRows=p.volumes.map(v=>`<div class="line vol"><span>第 ${v.no} 卷　·　${fmt(v.count)} 张　·　${bytesText(v.bytes)}</span>${btn('imageVolume','下载第 '+v.no+' 卷','small','data-i="'+v.no+'"')}</div>`).join('');
  modal('保存款式原图',`<p>${fmt(p.stats.photos)} 张原图，共 ${bytesText(p.stats.bytes)}。保存前请确认已获授权。原图可能带有拍摄位置、设备等元数据，建议存入企业受限目录。</p>
    ${hasMany&&supports?`<div class="line">${btn('allImages',icon('download')+'流式保存一个 ZIP','primary')}<span class="hint">直接写入选择的文件，先确认磁盘空间充足。</span></div>`:''}
    ${hasMany?`<p class="hint">也可以分卷下载。每卷都是独立 ZIP，含本卷索引。请收齐 ${p.volumes.length} 卷。</p>`:''}
    <div class="volumeList">${partRows}</div>`);
}
async function photoOperate(op,el){
  const {i,image,view,hash}=el.dataset;
  switch(op){
    case 'template':{
      const name=$('templateForm').dataset.book;
      return download(asXlsx(name),'Galaxy-'+name+'.xlsx');
    }
    case 'caseBook':return download(asXlsx(GALAXY_CASE.caseTitle),'Galaxy-'+GALAXY_CASE.caseTitle+'.xlsx');
    case 'plate':return showPlate(+i);
    case 'plateTurn':return turnPlate(+i);
    case 'plateZoom':{
      const on=el.getAttribute('aria-pressed')==='true';
      el.setAttribute('aria-pressed',String(!on));
      el.scrollTo((el.scrollWidth-el.clientWidth)/2,(el.scrollHeight-el.clientHeight)/2);return;
    }
    case 'plateFilter':{
      for(const b of document.querySelectorAll('.filterKey'))b.setAttribute('aria-pressed',String(b===el));
      for(const item of document.querySelectorAll('.plate'))item.hidden=+i>=0&&+item.dataset.category!==+i;
      return;
    }
    case 'flowBook':return download(asXlsx('04_单款复盘演练'),'04_单款复盘演练.xlsx');
    case 'flowTry':{
      if(library||hasInput())return;
      if(!queuedTask)queueTask({kind:'journey',tab:'review'});
      return load([asXlsx('04_单款复盘演练')],false,'DEMO-K17');
    }
    case 'caseTry':{
      if(library||hasInput())return;
      const files=[asXlsx(GALAXY_CASE.caseTitle)];
      // 案例也走真实的导入与配款流程。逐列练习沿用原先那张图表。
      if(!inspectFirst){
        const csv=(name,rows)=>new File(['\uFEFF'+rows.join('\r\n')],name+'.csv',{type:'text/csv'});
        const pink=GALAXY_CASE.local,colour=pink?'粉色':'灰色',suffix=pink?'PK':'GY';
        const [first,second]=pink?['胸前图案太抢眼，缩小一点再看。','小狗刺绣缩小后更干净，保留粉色和立领。']:
          ['前襟容易散开，试穿时两侧不齐。','前襟加了绳结，保留两侧斜袋。'];
        files.push(csv('商品色码',['款号,SKU编码,颜色,尺码',...['S','M','L'].map(size=>'JK001,JK001-'+suffix+'-'+size+','+colour+','+size)]),
          csv('设计评审',['款号,开发号,版次,评审时间,结果,原因',
            'JK001,K17,V1,2026-09-01 14:00,改后再看,'+first,
            'JK001,K17,V2,2026-09-03 10:30,通过,'+second]));
      }
      return load(files,false,'DEMO-JK001');
    }
    case 'photoDemo':return download(asXlsx('款图练习'),'Galaxy-款图练习.xlsx');
    case 'exercise':{
      return load([asXlsx('款图练习')],false,'DEMO-IMG');
    }
    case 'locatePhotos':{
      const cells=[...$('dialog').querySelectorAll('[data-local]')];
      const found=new Map(await rpc('locate',{refs:cells.map(c=>c.dataset.local)}));
      for(const cell of cells)cell.textContent=found.get(cell.dataset.local)||'';
      return;
    }
    case 'photos':case 'folder':return $(op).click();
    case 'photoIssues':return photoIssues(Number(i)||0);
    case 'photoAt':return showAlbum(batch.result.cards.findIndex(c=>c.款号===batch.result.photos.issues[+i].款号));
    case 'photoBack':return showAlbum();
    case 'rowPlate':case 'gallery':return showAlbum(Number(i)||0,image);
    case 'photoPrev':case 'photoNext':albumIndex=+i;candidatePage=0;return drawAlbum();
    case 'moreCandidates':candidatePage=+i;return drawAlbum();
    case 'photoCloseZoom':$('zoomPhoto').hidden=true;return;
    case 'photoZoom':{
      const src=thumbUrls.get(image);
      if(!src)return;
      const large=new Image();large.src=src;large.alt='点击关闭';
      $('zoomPhoto').replaceChildren(large);$('zoomPhoto').hidden=false;return;
    }
    case 'photoPick':{
      const style=batch.result.cards[albumIndex].款号;
      const next=batch.photoChoices.filter(x=>x.style!==style||x.view!==view);
      const d=batch.result.photos.decisions.find(x=>x.style===style&&x.view===view);
      if(!d||!d.candidates.some(c=>c.hash===hash))return;
      const picks=[d.choice,d.second].filter(Boolean);
      const keep=picks.includes(hash)?picks.filter(x=>x!==hash):d.limit?[...picks,hash]:[hash];
      if(keep.length>(d.limit||1))return;
      if(keep.length)next.push({style,view,hash:keep[0],...(keep[1]?{second:keep[1]}:{})});
      close();
      const page=candidatePage;
      await commit({photoChoices:next});showAlbum(albumIndex,null,page);
      const selected=[...$('dialog').querySelectorAll('[data-do="photoPick"]')].find(b=>b.dataset.hash===hash);
      selected?.focus({preventScroll:true});selected?.scrollIntoView({block:'nearest'});return;
    }
    case 'photoSave':return saveImages();
    case 'allImages':case 'imageVolume':{
      const title='Galaxy-'+batch.scope+'-'+batch.day+'-款图原图';
      let handle;
      if(op==='allImages'){
        try{handle=await window.showSaveFilePicker({suggestedName:title+'.zip',types:[{description:'ZIP 文件',accept:{'application/zip':['.zip']}}]})}
        catch(e){if(e.name!=='AbortError')toast('浏览器未提供本机写入权限，可直接分卷下载。');return}
      }
      close();
      let data;
      try{data=await rpc('volume',{no:handle?0:+i,handle},'正在生成原图包')}
      catch(e){
        if(handle&&!e.cancelled){
          saveImages();
          $('dialog').querySelector('.pile').insertAdjacentHTML('afterbegin',notice('合并保存未完成。请确认磁盘空间和保存权限，也可以在下方分卷下载。',true));
          return;
        }
        throw e;
      }
      if(!handle){
        download(data,title+'-第'+i+'卷.zip','application/zip');
        if(batch.result.photos.volumes.length>1)saveImages();
      }
      return toast(handle?'已将原图和索引写入指定文件。':'第 '+i+' 卷已生成。请核实下载完成情况。');
    }
  }
}
