'use strict';
// 共用桌面工作台的当前页面。用户名和文件内容只通过本机确认会话中转。
window.mountDesign=function({body,el,note,button,box,heading,run,call,page,msg,fail,exit,upload,download,saveReceipt,
  fileDialog,checkWorkbook,resetPageTimer,startLocal,goBoard,locationBox}){
  const manager='manager',labels=['基础款','图案款','质感款','结构款'];
  const origins={local:'本机原表',feishu:'飞书',dingtalk:'钉钉',wecom:'企业微信'};
  const count=n=>Number(n).toLocaleString('zh-CN');
  const btn=(s,fn,id='',primary=false)=>button(s,fn,primary?'pMain':'',id);
  const link=(s,fn,id='')=>button(s,fn,'pLink',id);
  let work,back;
  let unsaved=()=>false;
  function protect(e){
    if(unsaved()){e.preventDefault();e.returnValue=true}
  }
  window.addEventListener('beforeunload',protect);
  // 只有人在操作时才延长本机确认时间。没有操作时按原有时限退出。
  function activity(id){
    let last=Date.now();
    return ()=>{
      if(Date.now()-last<60000)return;
      last=Date.now();
      call('designActivity',{id}).catch(e=>msg(e.safe||'未能延长本次确认，请先保存进度。',true));
    };
  }
  const badge=s=>el('span',s,'pTag');
  const headingOf=j=>j.day+'　·　'+origins[j.origin]+'　·　批次 '+j.id.slice(-6);
  const tip=()=>box('dTip',el('strong','从设计初稿就开始打标'),
    note('在原表加一列「款式标签」，填写基础款、图案款、质感款或结构款。多项用顿号隔开。以后再导入，已有明确标签的款会自动跳过。'),
    link('下载空白初稿表 ↓',()=>run(async()=>saveXlsx(await call('designTemplate'))),'designTemplate'));
  const status=(r,local,open)=>{
    const x=r.design;
    return box('dNotice',box('',el('strong','款式打标　'+x.done+' / '+x.total+' 款'),
      note('原表已有标签 '+x.existing+' 款，待打标 '+x.pending+' 款。'+(x.noCode?x.noCode+' 行可导入台账核对编号。':''))),
      local&&btn(x.pending?'分发与打标 →':x.noCode?'核对编号 →':'查看款式清洗结果 →',open,'designResume',true));
  };
  function pageFor(name,prev,actions){
    pictures.clear();
    unsaved=()=>false;
    page(name,prev,actions);body.classList.add('designBody');
  }
  async function file(kind,f){
    if(!f||!f.size||f.size>24*1024*1024||!/\.xlsx$/i.test(f.name))fail('请选择本程序生成的打标表，格式为 XLSX，单份不超过 24 MiB。');
    const res=await upload(kind,f);if(res.error)fail(res.error);
    resetPageTimer();return res;
  }
  const pickInbox=()=>fileDialog('.xlsx',false,([f])=>run(()=>inbox(f),'正在核对本人的款式…'));
  function home(discard=false){
    return run(async()=>{
      const {board,catalog}=await call(discard===true?'leave':'board'),current=board?.company;
      const {jobs,invalid}=await call('designList');
      const task=current?.tasks.find(t=>t.team==='team8'&&t.report==='DStyle');
      work=null;
      pageFor('返回办公取数',exit);
      heading('设计打标','按款号分给设计人，经理补齐未分配的款。只更新清洗结果，保留原表。');
      const sync=el('input'),label=el('label','','dLinkTask');
      sync.type='checkbox';sync.id='designSync';sync.checked=!!task;
      label.append(sync,el('span','同步到「'+(current?.name||'')+'」的设计打标任务'));
      const local=btn('上传款式表',()=>fileDialog('.xlsx,.xls,.csv,.tsv',false,([f])=>startLocal(f,sync.checked?task:null)),'designUpload',true);
      body.append(box('dEntrances',
        box('pPanel',el('h2','我是设计经理'),note('款式表和款号台账每份支持最大 2 GB 的带图 XLSX。缺少款号时可用同品牌台账匹配。'),task&&label,box('pButtons',local,catalog?.canRoute&&link('接续已归档的资料',matcher.chooseArchive,'designChooseArchive'))),
        box('pPanel',el('h2','我收到了打标表'),note('选同事发来的 XLSX 表格，点选自己负责的款式标签，完成后交回。'),btn('打开我的打标表',pickInbox,'designInbox'))));
      if(jobs.length){
        const list=box('pList');
        for(const item of jobs){
          const d=item.counts;
          list.append(box('dRecent',box('',el('strong',headingOf(item)),note(d.total+' 款　·　已标 '+d.done+' 款'+(d.noCode?'　·　'+d.noCode+' 行待核编号':''))),
            link(d.pending?item.assigned?'继续打标 →':'选择设计人 →':d.noCode?'核对编号 →':'查看结果 →',()=>run(()=>open(item.id,home)))));
        }
        body.append(box('pBetween pSection',el('h2','本机批次'),badge(jobs.length+' 批')),list);
      }
      if(invalid)body.append(note('有 '+invalid+' 批本机记录需要核对，暂时不能显示。'));
      body.append(tip(),note('办公平台内的款式表可在首页连接平台，选择「设计开发」后直接读取。','pFoot'));
    });
  }
  async function open(id,previous){
    const data=await call('designOpen',{id});
    work=data.work;back=previous||home;render();
  }
  async function command(type,options={}){
    const data=await call(type,{id:work.id,rev:work.rev,...options});
    if(data.work)work=data.work;
    return data;
  }
  function launch(kind,task){
    run(async()=>{
      await command('designLaunch',{kind,task});msg('已请求打开'+(kind==='task'?'对应的打标表。编辑后请另存一份，再导入合并。':kind==='book'?'合并后的款式清洗表。':'本批文件夹。'));
    });
  }
  function metrics(){
    const c=work.counts;
    const values=c.total?[['已识别款式',c.total],['原表已有',c.existing],['本轮已标',c.done-c.existing],['剩余待标',c.pending]]:
      [['原表记录',work.rows],['自动匹配',work.match.auto],['待核编号',c.noCode],['可分工款式',c.total]];
    return box('dStats',...values.map(([k,v])=>
      box('dStat',note(k),el('strong',count(v)))));
  }
  function frame(headingText,sub,actions=[],edit=false){
    if(!edit&&work.counts.done)actions.push(btn('查看或更正标签',()=>run(async()=>{
      const {rows}=await command('designRows',{task:'saved'});
      editRows({rows,task:{id:'saved',name:'已保存标签'}});
    }),'designCorrect'));
    const name=edit?'返回打标进度':back===goBoard?'返回看板':back===home?'返回设计打标':back===exit?'返回办公取数':'返回取数结果';
    pageFor(name,edit?()=>render():back,actions);
    heading(headingText,sub,badge(headingOf(work)));
    body.append(metrics());
    if(work.localPhotos?.missing)body.append(note('有 '+work.localPhotos.missing+' 处款图未能配款，请检查图片是否跨行、损坏或超限。','pHint'));
    if(work.corrections)body.append(note('已保留 '+work.corrections+' 条更正记录，可在清洗表的「标签更正记录」查看。'));
    if(!edit)body.append(matcher.panel(work));
  }
  function selectPeople(supplement=false){
    const append=supplement===true;
    const pending=append?work.unassigned:work.counts.pending;
    const redo=!!work.tasks.length&&!append,touch=activity(work.id);
    frame(append?'为新确认的款式补充分工':'选择设计人',append?'只分配新增的 '+pending+' 款。已发任务表仍然有效，原来的打标进度继续保留。':'勾选本次负责打标的人。离职或不参与的可以不选，余下款式合成一张表交给设计经理。',[link('查看款式清单 ↗',()=>launch('book'),'designCheckList')],redo||append);
    if(redo)body.append(box('dWarn',el('strong','只重新分配还没打标的款式'),note('先导入同事已交回的表。重新分发后，之前的任务表将失效，已经合并的标签保留。已发出的文件不会撤回。')));
    const people=append?work.people.filter(p=>p.extra).map(p=>({...p,count:p.extra})):work.people,chosen=new Set(),routes=new Map(),cards=[];
    const summary=el('strong'),managerCount=el('strong'),selectedInfo=note(''),managerInfo=note('');
    const any=btn('全选',()=>{for(const p of people)chosen.add(p.id);paint()},'designAll');
    const none=link('清空选择',()=>{chosen.clear();paint()},'designNone');
    const list=box('dPeople');
    const head=box('pBetween dHead',el('h2','识别到 '+people.length+' 位待标设计人'),box('pButtons',any,none));
    for(const p of people){
      const cb=el('input');cb.type='checkbox';cb.dataset.person=p.id;
      cb.setAttribute('aria-label',p.name);
      const card=el('label','','dPerson');
      card.append(cb,box('',el('strong',p.name),note(count(p.count)+' 款待标')));
      cb.onchange=()=>{if(cb.checked)chosen.add(p.id);else chosen.delete(p.id);paint()};
      cards.push([cb,p]);list.append(card);
    }
    if(people.length)body.append(head,list);
    else body.append(box('pPanel',el('h2',work.hasOwner?'其余款式需要经理核对':'没有识别到设计人列'),
      note('可直接把这些款交给经理。下次在款式表保留「设计人」「设计师」或「主设」列。')));
    const summaryBox=box('dDivision',box('',summary,selectedInfo),box('',managerCount,managerInfo));
    const drop=el('details','','pRoutes'),dropTitle=el('summary'),dropList=box('pRouteList');
    drop.append(dropTitle,note('可以选择每人有权使用的本机或已同步的个人文件夹。只投递这个人的 Excel 打标表，不发送平台消息。'),dropList);
    const allowRoutes=work.canRoute;
    function paint(){
      touch();
      let direct=0,possible=0;
      for(const [cb,p] of cards){
        possible+=p.count;cb.checked=chosen.has(p.id);
        if(cb.checked)direct+=p.count;
      }
      const toManager=pending-direct,other=pending-possible;
      const peopleToSend=people.filter(p=>chosen.has(p.id));
      if(toManager)peopleToSend.push({id:manager,name:'设计经理'});
      for(const id of routes.keys())if(!peopleToSend.some(p=>p.id===id))routes.delete(id);
      summary.textContent='设计人　'+count(direct)+' 款';
      selectedInfo.textContent='已选 '+chosen.size+' 人，每人一份，只含自己的款。';
      managerCount.textContent='设计经理　'+count(toManager)+' 款';
      managerCount.id='designManagerCount';
      managerInfo.textContent=toManager?'未选 '+(possible-direct)+' 款，归属或标签待核 '+other+' 款。':'已全部分配给设计人，无需生成经理表。';
      any.disabled=chosen.size===people.length;none.disabled=!chosen.size;
      confirm.textContent='生成并分发 '+peopleToSend.length+' 份打标表';
      confirm.disabled=!peopleToSend.length;
      dropTitle.textContent=routes.size?'另行投递 '+routes.size+' 份，点这里核对文件夹':'投递到个人文件夹（可选）';
      if(allowRoutes){
        dropList.replaceChildren();
        for(const person of peopleToSend){
          const choice=routes.get(person.id);
          const choose=link(choice?'更改目录':'选文件夹',()=>run(async()=>{
            const d=await command('designRoute',{owner:person.id});
            if(!d.cancelled)routes.set(person.id,d);
            paint();
          }));
          choose.dataset.recipient=person.id;
          dropList.append(box('pRouteRow',el('strong',person.name),note(choice?.path||'仅生成本机打标表'),box('pButtons',choose,
            choice&&link('取消投递',()=>{routes.delete(person.id);paint()}))));
        }
      }
    }
    const confirm=btn('',()=>run(async()=>{
      const old=append?work.tasks.length:0;
      const result=await command(append?'designAppend':'designAssign',{selected:[...chosen],routes:[...routes].map(([owner,v])=>({owner,id:v.id}))});
      const {placed,failed}=result.routing;
      render();
      const failedNames=work.tasks.filter(t=>failed.includes(t.owner)).map(t=>t.name);
      if(result.reused)return msg('分工没有变化，已保留原任务和发送记录，未重复投递。');
      msg('已生成 '+(work.tasks.length-old)+' 份打标表。'+(placed.length?'已另行投递 '+placed.length+' 份。':'')+
        (failedNames.length?'未投递成功的有 '+failedNames.join('、')+'，请从分发文件夹中取出。':
          work.canSend&&chosen.size?'可在下方选择飞书、钉钉或企业微信，核对后发送。':'请按下表对应文件分发。'),!!failedNames.length);
    },'正在按款号生成每个人的打标表…'),'designAssign',true);
    paint();
    body.append(summaryBox);if(allowRoutes)body.append(drop);
    body.append(tip(),box('pBottom pPin',note('同款多行只派一次。已有明确标签的款式不重复派发。'),confirm));
  }
  const pictures=window.mountDesignPictures({el,box,note,btn,command});
  const matcher=window.mountDesignMatch({pictures,body,el,box,note,heading,btn,link,badge,pageFor,command,call,run,render,upload,resetPageTimer,
    fileDialog,checkWorkbook,saveXlsx,fail,msg,activity,home,open,origins,locationBox});
  const sender=window.mountDesignSend({el,box,note,body,heading,btn,link,pageFor,badge,command,run,msg,render,
    reload:()=>open(work.id,back)});
  function render(){
    const c=work.counts;
    if(c.pending&&!work.tasks.length)return selectPeople();
    const buttons=[link('刷新进度',()=>run(()=>open(work.id,back)),'designRefresh')];
    if(c.pending&&work.unassigned)buttons.push(btn('为新增 '+work.unassigned+' 款补充分工',()=>selectPeople(true),'designAppend',true));
    else if(c.pending)buttons.push(btn('调整分工',selectPeople,'designReassign'));
    frame(!c.total?'先核对款式编号':c.pending?'款式打标进度':c.noCode?'标签已合并，仍有编号待核':'款式标签已合并',
      !c.total?'已保留 '+work.rows+' 行原始记录。找到可核对的编号后，再按款式分配任务。':c.pending?'同事可在 Excel 填写，或在工作台点「收到任务」。交回后导入打标表，按原编号合并。':
        '款式清单和对应的清洗行已保存在本机。可在「逐行标签」查看每个标签的来源。',buttons);
    if(work.returned)body.append(box('dNotice',box('',el('strong','有 '+work.returned+' 款已退回经理'),note('这些款保留原任务，等经理核对后再写入标签。')),
      btn('处理退回的款式',()=>run(async()=>{
        const {rows}=await command('designRows',{task:manager});
        editRows({rows,task:{id:manager,name:'设计经理 · 退回款式'}});
      }),'designReviewReturned',true)));
    if(work.tasks.length){
      const send=sender.panel(work);if(send)body.append(send);
      const ops=box('pButtons',btn('打开分发文件夹 ↗',()=>launch('dispatch'),'designFolder'));
      if(c.pending)ops.append(btn('导入打标表',receive,'designImport',true));
      body.append(box('pBetween dHead',el('h2','分发明细'),ops));
      const list=box('pList');
      for(const t of work.tasks){
        const line=box('dRecipient',box('',el('strong',t.name),note(t.file),sender.resultLabel(t)),
          el('span',t.done+' / '+t.total+' 款'+(t.returned?' · 退回 '+t.returned+' 款':''),'dProgress'),
          box('pButtons',link('打开原任务表 ↗',()=>launch('task',t.id)),
            t.done===t.total?badge('已完成'):t.done+t.returned===t.total?badge('经理待核'):null,
            t.done===t.total||t.done+(t.returned||0)<t.total?btn(t.done===t.total?'更正标签':'直接打标',()=>run(async()=>{
              const res=await command('designRows',{task:t.id});
              editRows({rows:res.rows,task:t});
            })):null));
        line.dataset.designTask=t.owner;
        list.append(line);
      }
      body.append(list,note('请只交给每人对应的表格。文件用序号区分，不包含他人款式或设计人名单。若在 Excel 编辑，请另存后导入。','pFoot'));
    }
    const openFiles=box('pButtons',btn('打开款式清洗表 ↗',()=>launch('book'),'designOpenExcel',!c.pending&&!c.noCode),
      link('结果文件夹 ↗',()=>launch('result'),'designOpenResult'));
    if(!work.standalone&&!c.pending)openFiles.append(btn('保存回执',()=>saveReceipt(work.receipt),'saveTaskReceipt'));
    body.append(box('dNotice',box('',el('strong',c.total?'本批清洗结果':'编号待核底稿'),note(!c.total?'尚无可分发款式。可在「逐行标签」查看每行待核原因。':c.pending?'每次保存都会合并标签，未打标的款式保持空白。':
      work.guest&&!work.standalone?'请将计数回执交回企业负责人，设计资料留在本机。':'同一款的原行已同步，原表和旧批次保留。')),openFiles),tip());
  }


  function receive(){
    fileDialog('.xlsx',true,files=>run(async()=>{
      if(files.length>100)fail('一次可选 100 份打标表，更多文件请分批导入。');
      const items=[],seen=new Set();
      for(const f of files){
        const item=await file('return',f);
        if(seen.has(item.task))fail('同一份任务只选一张表，请保留最新提交。');
        seen.add(item.task);items.push(item);
      }
      const total=items.reduce((n,v)=>n+v.count,0),returned=items.reduce((n,v)=>n+v.returned,0);
      pageFor('返回打标进度',render);
      heading('核对交回的款式','请核对来源和数量。空白标签将留待下次处理，已归档的款式不会被改写。');
      const list=box('pList'),verified=new Set();
      for(const item of items){
        const owner=el('label','','dAccept'),cb=el('input');
        cb.type='checkbox';cb.onchange=()=>{if(cb.checked)verified.add(item.id);else verified.delete(item.id)};
        owner.append(cb,el('span','已核实交回人'));
        list.append(box('dRecent',el('strong',item.name),el('span','本次新增 '+item.count+' 款'+(item.returned?'，退回经理 '+item.returned+' 款':'')),owner));
      }
      body.append(note('只在确认本人交回时勾选。未勾选仍可合并，提交人保留待核，结果表不写姓名。'));
      body.append(list,box('pBottom',link('取消',render),btn(returned?'接收 '+total+' 款标签、'+returned+' 款退回':'确认合并 '+total+' 款',()=>run(async()=>{
        const r=await command('designAccept',{selections:items.map(t=>t.id),verified:[...verified]});
        render();msg(r.warning||'已合并 '+r.merged+' 款，剩余 '+work.counts.pending+' 款。'+(r.returned?'其中 '+r.returned+' 款已退回经理。':''),!!r.warning);
      },'正在合并到清洗数据…'),'designConfirmImport',true)));
    },'正在核对批次、分工和款号…'));
  }
  async function inbox(f){
    const result=await file('inbox',f);
    editRows({rows:result.rows,inboxId:result.id});
  }
  function saveXlsx(result){
    const bytes=Uint8Array.from(atob(result.bytes),c=>c.charCodeAt(0));
    download(result.name,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',bytes);
  }

  function editRows({rows,task,inboxId}){
    const employee=!!inboxId,changes=new Map(),size=24,touch=activity(inboxId||work.id);
    let pos=0,filtered=rows,onlyTodo=false;
    const original=new Map(rows.map(v=>[v.id,v.labels.slice()]));
    const prev=employee?exit:render;
    const backButton=()=>{
      if(!changes.size)return prev();
      guard.hidden=false;guard.scrollIntoView({block:'center'});cancel.focus();
    };
    pageFor(employee?'返回办公取数':'返回打标进度',backButton);
    const cancel=link('继续打标',()=>{guard.hidden=true});
    const guard=box('dWarn',el('strong','还有尚未保存的选择'),box('pButtons',cancel,btn('放弃本次修改并返回',prev)));
    guard.hidden=true;body.append(guard);
    const reviewing=task?.id==='saved'||!employee&&rows.every(r=>r.labels.length);
    heading(employee?'给我的款式打标':reviewing?'查看或更正标签':task.name+' · 款式打标',
      reviewing?'直接点选标签即可更正。保存后更新同款的所有清洗行，原表和历次结果保留。':'一款可以有多个特征，点一下选中，再点取消。不确定的可以先留空。',badge(count(rows.length)+' 款'));
    const help=[['基础款','版型与细节简洁'],['图案款','印花、绣花或图形突出'],['质感款','面料、纹理或工艺突出'],['结构款','廓形、剪裁或拼接突出']];
    const tips=box('dDefinitions',...help.map(([k,s])=>box('',el('strong',k),note(s))));
    const search=el('input');search.type='text';search.placeholder='查找款号、开发号或款名';search.setAttribute('aria-label',search.placeholder);
    const filter=btn('只看待标',()=>{onlyTodo=!onlyTodo;filter.setAttribute('aria-pressed',String(onlyTodo));filter.textContent=onlyTodo?'显示全部':'只看待标';applyFilter()},'designFilter');
    const stats=el('strong'),list=box('pList dEdit'),paging=box('dPages pButtons'),status=note('');
    const top=box('dFilters',box('pButtons',search,filter),stats);
    filter.hidden=reviewing;
    const revised=()=>!employee&&[...changes.keys()].some(id=>original.get(id).length>0);
    const send=btn('',()=>run(async()=>{
      const updates=[...changes].map(([id,labels])=>labels===null?{id,handBack:true}:{id,labels});
      if(employee){
        const result=await call('designReturn',{id:inboxId,updates});
        saveXlsx(result);
        for(const r of rows)original.set(r.id,r.labels.slice());
        changes.clear();draw();guard.hidden=true;
        msg('已申请下载「'+result.name+'」。请把这份表交给设计经理。'+(result.returned?'已注明 '+result.returned+' 款退回经理。':'')+(result.done+result.returned<rows.length?'未完成的款可稍后打开新表继续。':''));
        window.scrollTo(0,0);
      }else{
        const result=revised()?await command('designRevise',{task:task.id,confirm:true,
          updates:updates.map(u=>({...u,before:original.get(u.id)}))}):await command('designSave',{task:task.id,updates});
        render();msg(result.warning||'已将 '+result.merged+' 款的标签合并到清洗数据。'+(result.corrected?'其中更正 '+result.corrected+' 款，旧标签已保留。':''),!!result.warning);
      }
    },employee?'正在生成只含本次任务的交回表…':'正在合并到清洗数据…'),'designSave',true);
    unsaved=()=>send.isConnected&&changes.size>0;
    function refresh(){
      const n=rows.reduce((a,r)=>a+Number(r.labels.length>0),0);
      const returned=employee?rows.filter(r=>r.handBack).length:0;
      stats.textContent='已标 '+count(n)+' / '+count(rows.length)+' 款'+(returned?'，退回 '+returned+' 款':'');
      const empty=[...changes.values()].some(a=>a!==null&&!a.length);
      send.disabled=empty||(!employee&&!changes.size)||(employee&&!n&&!returned);
      send.textContent=employee?'保存交回表 ↓':revised()?'保存更正并合并 '+changes.size+' 款':'保存并合并 '+changes.size+' 款';
      status.textContent=empty?'已有的标签不能清空，请至少选一项。':changes.size?'本次修改 '+changes.size+' 款。请及时保存。':
        employee?'保存后请把下载的 XLSX 表交还设计经理。':'保存后，标签将并入对应清洗行。';
      if(!changes.size)guard.hidden=true;
      if(!empty&&revised())status.textContent='将以设计经理角色更正已存标签，并保留每次修改记录。';
    }
    function applyFilter(){
      const term=search.value.toLowerCase().trim();
      filtered=rows.filter(r=>(!onlyTodo||!r.labels.length)&&[r.style,r.dev,r.name].some(v=>v.toLowerCase().includes(term)));
      pos=0;draw();
    }
    function draw(){
      pictures.resetList();
      list.replaceChildren();
      for(const r of filtered.slice(pos,pos+size)){
        const title=box('dCode',el('strong',r.style||'开发号 '+r.dev),note([r.name,r.category].filter(Boolean).join(' · ')));
        if(r.images?.length)title.append(pictures.strip(r.images,r.style||r.dev));
        if(r.hint)title.append(note(r.hint,'pHint'));
        if(!employee&&original.get(r.id).length)title.append(note('上次保存　'+original.get(r.id).join('、')));
        const choices=box('dLabels');
        choices.setAttribute('role','group');
        choices.setAttribute('aria-label',(r.style||r.dev)+' 的款式标签');
        for(const k of labels){
          const pick=btn(k,b=>{
            touch();
            if(!changes.has(r.id)&&changes.size>=180){
              msg('已有 180 款未保存。请先保存这批，再继续打标。',true);return;
            }
            const prior=original.get(r.id);
            r.labels=labels.filter(x=>x===k?!r.labels.includes(x):r.labels.includes(x));
            if(r.labels.join()===prior.join())changes.delete(r.id);else changes.set(r.id,r.labels);
            b.setAttribute('aria-pressed',String(r.labels.includes(k)));
            refresh();
          });
          pick.setAttribute('aria-pressed',String(r.labels.includes(k)));choices.append(pick);
        }
        if(employee&&!original.get(r.id).length&&!r.hint){
          const back=btn(r.handBack?'取消退回':'无法判断，交经理核对',()=>{
            touch();
            if(!r.handBack&&changes.size>=180&&!changes.has(r.id))return msg('请先保存本次修改。',true);
            if(r.handBack){delete r.handBack;changes.delete(r.id)}
            else{r.handBack=true;changes.set(r.id,null)}
            draw();
          });
          back.className='pLink dHandBack';
          back.disabled=r.handBack&&!changes.has(r.id)||!!r.labels.length;
          if(r.handBack&&!changes.has(r.id))back.textContent='已注明交经理核对';
          title.append(back);
          if(r.handBack)for(const b of choices.children)b.disabled=true;
          else for(const b of choices.children)b.addEventListener('click',()=>{back.disabled=!!r.labels.length});
        }
        const line=box('dMarkRow',title,choices);
        line.dataset.designRow=r.id;list.append(line);
      }
      if(!filtered.length)list.append(box('pEmpty',note('没有符合条件的款式。')));
      paging.replaceChildren();
      if(filtered.length>size){
        const go=n=>{pos+=n;draw();top.scrollIntoView({block:'start'})};
        const left=btn('上一页',()=>go(-size)),right=btn('下一页',()=>go(size));
        left.disabled=!pos;right.disabled=pos+size>=filtered.length;
        paging.append(left,note((pos/size+1)+' / '+Math.ceil(filtered.length/size)),right);
      }
      refresh();
    }
    search.oninput=()=>{touch();applyFilter()};
    body.append(tips,top,list,paging,box('pBottom pPin',status,send));draw();
  }
  return {open,home,tip,inbox,status,destroy(){matcher.destroy();pictures.clear();sender.destroy();unsaved=()=>false;window.removeEventListener('beforeunload',protect)}};
};
