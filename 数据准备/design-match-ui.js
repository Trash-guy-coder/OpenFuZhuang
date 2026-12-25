'use strict';
// 选一次已有台账。页面只勾选本次生成的候选，编号、依据和行位置均由本机服务核对。
window.designColumnsText=fields=>{
  function column(n){
    let s='';
    for(;n>0;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s;
    return s;
  }
  return fields.map(f=>(f.cols.length?f.cols.map(column).join('、')+' → ':'平台字段 → ')+f.field).join('　');
};
window.mountDesignMatch=function({pictures,body,el,box,note,heading,btn,link,badge,pageFor,command,call,run,render,upload,resetPageTimer,
  fileDialog,checkWorkbook,saveXlsx,fail,msg,activity,home,open,origins,locationBox}){
  const cloud=window.mountDesignFeishu({body,el,box,note,btn,link,pageFor,command,run,msg,render,preview});
  let canFeishu=false;
  const cloudButton=(id='designFeishuLedger')=>canFeishu&&btn('从飞书选款号台账',cloud.start,id,true);
  function pick(){
    fileDialog('.xlsx,.xls,.csv,.tsv',false,([f])=>run(async()=>{
      const ext=checkWorkbook(f,true);
      const data=await upload('match-'+ext,f);
      if(data.error)fail(data.error);
      resetPageTimer();
      preview(data);
    },'正在核对台账的品牌、编号和原行…'));
  }
  const rowInfo=r=>box('dOrigin',el('strong','表 '+r.sheet+' · '+r.where),note([r.name,r.category,r.color,r.sku&&'SKU '+r.sku].filter(Boolean).join(' / ')||'原行已保留'),
    pictures.strip(r.images,'表 '+r.sheet+' · '+r.where,r.compare),
    r.assetLines.length&&note('附件索引第 '+r.assetLines.join('、')+' 行'),
    r.tagLines?.length&&note('原标签索引第 '+r.tagLines.join('、')+' 行'));
  function paginate(rows,draw,empty,options=[]){
    const size=20,list=box('pList dCompare'),pages=box('pButtons dPages'),status=note(''),filters=box('pButtons');
    let offset=0,scope=rows;
    const prev=btn('上一页',()=>move(-size)),next=btn('下一页',()=>move(size));
    const filtersList=options.length?[['全部',()=>true],...options]:[];
    const nav=filtersList.map(([name,filter],i)=>{
      const b=btn(name,()=>{
        for(const other of nav)other.setAttribute('aria-pressed',String(other===b));
        scope=rows.filter(filter);offset=0;paint();
      });
      b.setAttribute('aria-pressed',String(!i));return b;
    });
    filters.append(...nav);filters.classList.add('dTabs');
    if(nav.length)body.append(filters);
    function move(n){offset+=n;paint();list.scrollIntoView({block:'start'})}
    function paint(){
      pictures.resetList();
      prev.disabled=!offset;next.disabled=offset+size>=scope.length;
      pages.hidden=scope.length<=size;
      status.textContent=(offset+1)+'–'+Math.min(offset+size,scope.length)+' / '+scope.length+' 行';
      list.replaceChildren(...scope.slice(offset,offset+size).map(draw));
      if(!scope.length)list.append(note(rows.length?'这个范围没有记录。':empty,'dRecent'));
    }
    pages.append(prev,status,next);body.append(list,pages);paint();
  }
  function trace(){
    run(async()=>{
      const data=await command('designTrace');
      pageFor('返回本批',render);
      heading('逐行核对编号','核对表头、编号来源和处理去向。相同款号只生成一份打标任务，原行和附件索引逐条保留。');
      if(data.mapping.length){
        const block=box('pPanel dColumns',el('h2','已识别的列'));
        for(const map of data.mapping){
          block.append(note('表 '+map.sheet+' · 表头第 '+map.header+' 行　'+(window.designColumnsText(map.fields)||'没有识别到编号列')));
          if(map.templates?.length){
            const details=el('details','','dTemplate');
            details.append(el('summary','查看部门模板的列对应和缺项'));
            for(const t of map.templates)details.append(box('',el('strong',t.id+' '+t.name+'　·　'+t.notes),t.fields.length&&note(window.designColumnsText(t.fields))));
            details.append(note('这里只核对表头。款式分工、部门标准验收和 AI 使用授权分别核对。'));
            block.append(details);
          }
        }
        body.append(block);
      }
      if(data.rows.some(r=>r.pending))body.append(box('pBetween dHead',el('h2','原行和去向'),box('pButtons',cloudButton('designCloudFromTrace'),btn('导入已有台账',pick,'designLedgerFromTrace',!canFeishu))));
      paginate(data.rows,r=>box('dCompareRow',rowInfo(r),
        box('',el('strong',r.current&&!r.pending?r.current:'待核编号'),note([r.from&&r.from!==r.current?'原'+r.from:'',r.basis,r.via].filter(Boolean).join(' · '))),
        box('',badge(r.pending?'留在待核表':r.manual?'经理已确认':r.auto?'自动匹配':'原表识别'),note(r.why||'已按款归并'))),
        '未读取设计行。',[['仅看待核',r=>r.pending],['仅看自动匹配',r=>r.auto]]);
    });
  }
  function panel(work){
    canFeishu=work.canFeishu;
    const m=work.match,c=work.counts;
    const pending=c.noCode,allow=!!(pending||m.development);
    const detail='原表识别 '+m.direct+' 行　·　自动匹配 '+m.auto+' 行　·　经理确认 '+m.manual+' 行'+(m.conflicts?'　·　其中待核冲突 '+m.conflicts+' 行':'');
    const title=pending?pending+' 行待核编号，先用已有台账匹配':work.rows+' 行已核对编号'+(m.development?'，其中 '+m.development+' 行沿用独立开发号':'');
    const actions=box('pButtons',allow&&cloudButton(),allow&&btn('导入已有台账',pick,'designLedger',!!pending&&!canFeishu),
      link('查看编号依据',trace,'designTrace'),pending&&link('下载待核行 ↓',()=>run(async()=>saveXlsx(await command('designSheet'))),'designSheet'));
    const block=box('dMatch',box('pBetween',box('',el('strong',title),note(detail)),actions));
    if(pending)block.append(note('选择同一品牌的款号台账，带图 XLSX 最大 2 GB。编号不确定的行保留待核。','dExplain'));
    const sample=pictures.sample(work,trace);
    if(sample)block.append(sample);
    block.id='designMatchSummary';
    return block;
  }
  function preview(data){
    const cancel=()=>run(async()=>{await command('designCancelLedger');render()});
    const chosen=new Set(),brand=el('input'),summary=el('strong');
    const touch=activity(data.id);
    pageFor('返回本批',cancel,[...(canFeishu?[link('重选飞书台账',cloud.start,'designCloudAgain')]:[]),
      link(data.cloud?'改用本机台账':'换一份台账',pick,'designPickOther')]);
    heading('核对自动匹配结果','台账中有 '+data.sheets+' 张对照表，读取 '+data.read+' 行。'+(data.skipped?'另有 '+data.skipped+' 行未填编号，已跳过。':'')+'原表和台账都不会改动。');
    body.append(box('dStats',...[['自动匹配',data.ready],['需要点选',data.checkable],['保留待核',data.blocked],['保持原编号',data.unchanged]].map(([s,n])=>box('dStat',note(s),el('strong',n+' 行')))));
    if(data.localPhotos){
      const s=data.localPhotos;
      body.append(note('已定位 '+s.pictures+' 张台账款图。'+(s.missing?s.missing+' 处图片未配款，请检查图片是否跨行、损坏或超限。':'')+'确认后只在本机保存采纳行的图片。'));
    }
    if(data.cloud){
      const s=data.cloud;
      body.append(box('dCloudStats',el('strong','飞书台账'),note('已读 '+s.selected+' 张子表，共 '+s.read+' 行。'+
        (s.empty?'其中空表 '+s.empty+' 张。':'')+(s.omitted?'未选或不适用 '+s.omitted+' 张。':'')+
        (s.omittedCells?s.omittedCells+' 个款名或品类值无法唯一判断，未用于匹配。':'')+
        (s.download?'已取得 '+s.pictures+' 张候选款图。'+(s.missing?s.missing+' 项图片暂不可用。':'')+'只保留合并行的台账图。':'本次未读取台账图片。'))));
    }
    const confirm=btn('',()=>run(async()=>{
      const result=await command('designLink',{preview:data.id,choices:[...chosen],sameBrand:brand.checked,confirm:true});
      render();
      msg(result.warning||'已核对 '+result.linked.applied+' 行，其中自动匹配 '+(result.linked.applied-result.linked.manual)+' 行。已保存新的清洗结果。',!!result.warning);
    },'正在保存对照依据并按款归并…'),'designLink',true);
    brand.type='checkbox';brand.id='designSameBrand';brand.checked=data.sameBrand;
    brand.onchange=paint;
    function paint(){
      touch();
      const n=data.ready+chosen.size;
      confirm.disabled=!brand.checked||!n;
      confirm.textContent=n?'确认合并 '+n+' 行':'暂无可合并行';
      summary.textContent='自动 '+data.ready+' 行　·　已点选 '+chosen.size+' 行';
    }
    if(!data.sameBrand&&(data.ready||data.checkable)){
      const label=el('label','','dAccept');
      label.append(brand,el('span','这两份资料使用同一品牌和同一套编号'));
      body.append(box('dWarn',el('strong','表内缺少可比对的品牌列，请先确认范围。'),label));
    }
    body.append(box('pBetween dHead',el('h2','原行和匹配依据'),note(data.checkable?'请对照原始凭证，只勾选有把握的行。':data.ready?'自动匹配的行会一起合并。':'本次没有可直接合并的行。')));
    paginate(data.rows,r=>{
      let state=badge(r.choice?'自动匹配':'不合并');
      if(r.choice&&r.manual){
        state=el('label','','dAccept');
        const cb=el('input');cb.type='checkbox';cb.checked=chosen.has(r.choice);
        cb.dataset.review='candidate';cb.setAttribute('aria-label','确认表 '+r.sheet+' '+r.where);
        cb.onchange=()=>{if(cb.checked)chosen.add(r.choice);else chosen.delete(r.choice);paint()};
        state.append(cb,el('span','已核对凭证'));
      }
      return box('dCompareRow',rowInfo(r),box('',el('strong',r.choice?r.to:r.current||'暂无可用编号'),
        note(r.why||[r.basis,r.via].filter(Boolean).join(' · ')),
        pictures.strip(r.compare,r.to||'台账图',r.images),data.cloud?.download&&r.choice&&!r.compare?.length&&note('该行暂无可显示的台账图')),state);
    },'已有编号保持不变，无需重复合并。',[['只看需点选',r=>r.choice&&r.manual],['只看不合并',r=>!r.choice]]);
    body.append(box(data.rows.length>8?'pBottom pPin':'pBottom',summary,box('pButtons',link('取消',cancel),confirm)));paint();
  }
  function chooseArchive(){
    run(async()=>{
      const r=await call('chooseArchive');
      if(r.cancelled)return;
      const a=r.archive;
      pageFor('返回设计打标',()=>home(true));
      heading('接续已归档的资料','已核对原批次的资料库和索引。只在本机生成设计核对结果，原始归档保持不变。');
      body.append(box('pPanel',el('h2',origins[a.origin]+'　·　'+a.day),
        note('原批次共 '+a.read+' 行，其中 '+a.selected+' 行可进入设计核对。原表识别 '+a.match.direct+' 行，自动匹配 '+a.match.auto+' 行，待核编号 '+a.counts.noCode+' 行。'),
        note('按独立批次整理，不改企业看板。重复选择同一批会继续原来的分工。')),
        locationBox(),box('pBottom',link('重新选择',chooseArchive),btn('继续核对编号',()=>run(async()=>{
          const {delivery:d}=await call('submit',{id:a.id,index:0,confirm:true});
          if(!d.designId)fail(d.warning||'请检查结果保存位置。');
          await open(d.designId,home);
          if(d.reused)msg('这批资料已整理过，已回到原来的进度。');
        },'正在本机核对资料并接续进度…'),'designResumeArchive',true)));
    },'请选择「资料_设计开发_…」文件夹…');
  }
  return {panel,chooseArchive,destroy:cloud.destroy};
};
