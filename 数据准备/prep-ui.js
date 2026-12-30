'use strict';
// 同一窗口内的企业设置、任务单与验收。网页只提交用户主动选中的文件。
window.mountPrep=function({request,upload,returnOffice,showStudio,resetPageTimer,hasLocation,moveLocation,notice,workbook}){
  const $=id=>document.getElementById(id);
  const work=$('prepWorkspace'),body=$('prepBody'),toolbar=$('prepToolbar');
  const statuses={new:'待开始',working:'整理中',review:'需处理',confirm:'待验收',done:'已验收'};
  const nextAction={new:'开始整理',working:'继续整理',review:'查看问题',confirm:'核对验收',done:'查看结果'};
  const sourceNames={local:'本机原表',feishu:'飞书',dingtalk:'钉钉',wecom:'企业微信'};
  let summary,board,catalog,binding,delivery,routing,dispatch='',working=false,ended=false;
  let filter='all',owner='',prepared;
  const group=()=>board?.company;
  const roleFor=team=>catalog.roles.find(r=>r.team===team);
  const specFor=t=>roleFor(t.team).choices.find(x=>x.id===t.report);
  const el=(tag,text='',cls='')=>{
    const node=document.createElement(tag);
    if(text)node.textContent=text;
    if(cls)node.className=cls;
    return node;
  };
  function box(cls,...children){
    const node=el('div','',cls);node.append(...children.filter(Boolean));return node;
  }
  function button(label,fn,cls='',id=''){
    const node=el('button',label,cls);node.type='button';
    if(id)node.id=id;
    node.onclick=()=>{if(!working&&!ended)fn(node)};
    return node;
  }
  const note=(s,cls='pMuted')=>el('p',s,cls);
  function field(caption,value,placeholder,len){
    const n=el('input');n.type='text';n.maxLength=len;n.autocomplete='off';n.value=value||'';
    n.setAttribute('aria-label',caption);n.placeholder=placeholder;
    return n;
  }
  function select(label,options,value,onchange){
    const n=el('select');n.setAttribute('aria-label',label);
    for(const [v,title] of options)n.add(new Option(title,v));
    n.value=value;n.onchange=()=>onchange(n.value);return n;
  }
  function msg(text='',error=false){
    const out=$('prepAlert');out.hidden=!text;out.textContent=text;out.className=error?'pBad':'';
    if(text&&error){
      if(work.hidden)notice(text,true);
      else out.scrollIntoView({block:'nearest'});
    }
  }
  function setBusy(value,label=''){
    working=value;body.inert=toolbar.inert=value;
    $('prepBusy').textContent=label;$('prepBusy').hidden=!value||!label;
    work.setAttribute('aria-busy',String(value));
    for(const id of ['prepGo','prepInbox','designHome'])$(id).disabled=value;
  }
  async function run(fn,label=''){
    if(working||ended)return;
    setBusy(true,label);msg();
    try{await fn()}
    catch(e){if(!ended)msg(e.safe||'操作未完成。请检查工作台是否仍在运行，或刷新看板再试。',true)}
    finally{setBusy(false)}
  }
  function fail(s){throw Object.assign(new Error(),{safe:s})}
  async function call(type,data={}){
    const r=await request('prep',{command:{type,...data}});
    if(r.error)fail(r.error);
    if(ended)fail('本次会话已结束。');
    resetPageTimer();
    if(r.preparation)summary=r.preparation;
    if(r.board){
      board=r.board;catalog=r.catalog;binding=r.active;delivery=r.delivery;dispatch=r.dispatch;routing=r.routing;
    }
    return r;
  }
  function page(name,back,actions=[]){
    $('officeMain').hidden=true;work.hidden=false;
    document.body.classList.add('inPrep');
    body.classList.remove('designBody');
    $('close').textContent='结束本批';
    toolbar.replaceChildren(button('← '+name,back,'pBack','prepBack'),box('pButtons',...actions));
    moveLocation(null);body.replaceChildren();msg();window.scrollTo(0,0);
  }
  function heading(title,sub,extra){
    const h=el('h1',title);h.tabIndex=-1;
    body.append(box('pTitle',box('pTitleCopy',h,note(sub)),extra));
    requestAnimationFrame(()=>{if(h.isConnected)h.focus({preventScroll:true})});
  }
  function locationBox(){
    const slot=box('pSlot');moveLocation(slot);return slot;
  }
  function leave(online=false){
    moveLocation(null);work.hidden=true;document.body.classList.remove('inPrep');
    $('officeMain').hidden=false;body.replaceChildren();toolbar.replaceChildren();msg();
    returnOffice(online);
  }
  const exit=()=>run(async()=>{await call('leave');prepared=null;leave()});
  const reload=()=>run(async()=>{await call('board');dashboard()});
  function begin(){
    run(async()=>{
      await call('board');
      if(binding)detail(taskFromBinding());
      else if(group())dashboard();
      else setup();
    });
  }
  function fileDialog(accept,multiple,cb){
    const f=el('input');f.type='file';f.accept=accept;f.multiple=multiple;f.hidden=true;
    f.onchange=()=>{const files=[...f.files];f.remove();if(files.length)cb(files)};
    f.oncancel=()=>f.remove();
    document.body.append(f);f.click();
  }
  function download(name,type,content){
    const a=el('a'),url=URL.createObjectURL(new Blob([content],{type}));
    a.download=name;a.href=url;document.body.append(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),5000);
  }
  function saveReceipt(r){
    const role=catalog?.roles.find(x=>x.team===r.team);
    download((role?.name||'部门')+'_回执_'+r.batch.slice(-8)+'.json','application/json',JSON.stringify(r,null,2)+'\n');
  }
  function importTask(){
    fileDialog('.html,.xlsx',false,([f])=>run(async()=>{
      if(/\.xlsx$/i.test(f.name))return design.inbox(f);
      if(f.size>48000||!f.name.toLowerCase().endsWith('.html'))fail('请选择同事发来的部门任务单 HTML 文件。');
      const match=/<meta name="ofz-task" content="([a-zA-Z0-9_-]{40,650})">/.exec(await f.text());
      let file;
      try{file=JSON.parse(atob(match[1].replaceAll('-','+').replaceAll('_','/')))}
      catch{fail('无法识别任务单，请选择系统导出的部门任务单 HTML 文件。')}
      await call('start',{file});detail(taskFromBinding());
    }));
  }
  function taskFromBinding(){
    return !binding.guest&&group()?.tasks.find(x=>x.id===binding.id)||
      {...binding,name:binding.role.name,title:binding.spec.title,owner:binding.spec.owner,guest:binding.guest};
  }
  const cycles=[['week','周'],['month','月'],['wave','波段']];
  function period(number,schedule){
    const title='第 '+number+' 轮';
    return schedule.due?title+' · 按'+cycles.find(([id])=>id===schedule.cycle)[1]+' · 截止 '+schedule.due:title;
  }
  function scheduleFields(current,optional){
    const cycle=select('整理周期',cycles,current?.due?current.cycle:'week',()=>{});
    const due=el('input');due.type='date';due.id='prepDue';due.value=current?.due||'';
    due.min='2000-01-01';due.max='2099-12-31';due.required=!optional;
    const when=el('label','截止日'+(optional?'（选填）':''),'pLine');when.append(due);
    const every=el('label','按','pLine');every.append(cycle);
    return {node:box('pFields',every,when),read(){
      if(!due.reportValidity())fail('请填写有效的截止日。');
      return due.value?{cycle:cycle.value,due:due.value}:undefined;
    }};
  }
  function setup(existing=null,draft=null){
    const edit=!!existing;
    const values=draft||{id:existing?.id||'',name:existing?.name||'',
      channels:[...(existing?.channels||['shop'])],origins:[...(existing?.origins||['design','outsource'])]};
    page(group()?'返回看板':'返回办公取数',group()?dashboard:exit);
    heading(edit?'调整企业分工':'设置企业','只选实际在做的业务。每个部门先整理一份已有资料。',el('span','1 / 2　经营情况','pStep'));
    const name=field('企业或品牌简称',values.name,'我的企业',24);name.id='prepCompanyName';
    const label=el('label','企业或品牌简称','pField');label.append(el('span','选填，仅在本机显示'),name);
    const card=box('pSetup',label);
    const plan=scheduleFields(values.schedule||existing?.schedule,!existing?.schedule.due);
    const next=button('下一步，确认部门 →',()=>run(async()=>{
      values.name=name.value.trim();values.schedule=plan.read();
      const r=await call('recommend',{channels:values.channels,origins:values.origins});
      const unchanged=edit&&['channels','origins'].every(k=>values[k].length===existing[k].length&&values[k].every(v=>existing[k].includes(v)));
      const prior=existing?.tasks.map(t=>({team:t.team,report:t.report,owner:t.assignee}))||[];
      const keep=draft?.selections&&draft.signature===JSON.stringify([values.channels,values.origins]);
      const selected=keep?draft.selections:unchanged?prior:r.assignments.map(a=>({...a,owner:prior.find(t=>t.team===a.team)?.owner||''}));
      chooseTeams(values,existing,selected,r.assignments);
    }),'pMain','prepNext');
    const check=()=>{next.disabled=!values.channels.length||!values.origins.length};
    for(const [k,title] of [['channels','主要通过哪些方式经营？'],['origins','款式和货品从哪里来？']]){
      const list=box('pChoices');
      for(const [id,text] of catalog[k]){
        const toggle=button(text,b=>{
          const on=values[k].includes(id);
          values[k]=on?values[k].filter(v=>v!==id):[...values[k],id];
          b.setAttribute('aria-pressed',String(!on));check();
        },'pChoice');
        toggle.setAttribute('aria-pressed',String(values[k].includes(id)));toggle.dataset.pick=id;
        list.append(toggle);
      }
      card.append(box('pGroup',box('pLine',el('h2',title),el('span','可多选','pMuted')),list));
    }
    card.append(box('pGroup',plan.node));
    card.append(note('每个品牌单独建一份看板。这里不需要登录、密钥或员工通讯录。','pFoot'));
    body.append(card,box('pBottom',note('下一步可以增减岗位、调整负责人。'),next));check();
  }
  function chooseTeams(values,existing,selected,recommended){
    const assignments=new Map(selected.map(a=>[a.team,{...a}]));
    const back=()=>setup(existing,{...values,selections:[...assignments.values()],signature:JSON.stringify([values.channels,values.origins])});
    page('上一步',back);
    heading('确认部门任务','系统按实际业务推荐岗位。兼岗可填相同代称，留空就按岗位分发。',el('span','2 / 2　部门分工','pStep'));
    const list=box('pList'),amount=el('strong'),routes=new Map();
    const deliveryInfo=el('details','','pRoutes'),routeList=box('pRouteList');
    const routeTitle=el('summary','按岗位投递到指定文件夹（可选）');
    deliveryInfo.append(routeTitle,note('只有要自动投递时才选。请选择对应岗位获准使用的本机目录，例如已同步的部门文件夹。确认分发时只写入该岗位的任务单。这里不会发送平台消息。'),routeList);
    deliveryInfo.hidden=!catalog.canRoute;
    function displayRoutes(){
      if(!catalog.canRoute)return;
      routeList.replaceChildren();
      for(const a of assignments.values()){
        const route=routes.get(a.team);
        const pick=button(route?'更改位置':'选文件夹',()=>run(async()=>{
          const r=await call('chooseRoute',{team:a.team,report:a.report,owner:a.owner,rev:board.rev});
          if(!r.cancelled)routes.set(a.team,{id:r.id,path:r.path});
          displayRoutes();
        }),'pLink');
        pick.dataset.route=a.team;
        routeList.append(box('pRouteRow',el('strong',roleFor(a.team).name),note(route?route.path:'仅生成本机任务单'),
          box('pButtons',pick,route&&button('取消投递',()=>{routes.delete(a.team);displayRoutes()},'pLink'))));
      }
      routeTitle.textContent=routes.size?'另行投递 '+routes.size+' 份任务单，点击核对目录':'按岗位投递到指定文件夹（可选）';
    }
    const confirm=button('',()=>run(async()=>{
      if(!hasLocation())return;
      await call('configure',{rev:board.rev,routes:[...routes].map(([team,r])=>({team,id:r.id})),profile:{id:values.id,name:values.name,channels:values.channels,origins:values.origins,schedule:values.schedule,assignments:[...assignments.values()]}});
      owner='';filter='all';dashboard();
      const placed=routing?.placed.length||0,failed=routing?.failed||[];
      msg('已在本机分发 '+group().tasks.length+' 份任务。'+(placed?'另有 '+placed+' 份已写入指定岗位目录。':'')+
        (failed.length?failed.join('、')+' 投递失败，请从任务文件夹取出对应任务单。':!placed?'异地协作时，请把对应岗位的任务单交给同事。':''),!!failed.length);
    },'正在生成部门任务单…'),'pMain','prepAssign');
    function count(){
      displayRoutes();amount.textContent='本次选择 '+assignments.size+' 个岗位';
      confirm.textContent='生成并分发 '+assignments.size+' 份任务';confirm.disabled=!assignments.size;
    }
    function render(){
      list.replaceChildren();
      const order=[...catalog.roles].sort((a,b)=>Number(assignments.has(b.team))-Number(assignments.has(a.team)));
      for(const role of order){
        const a=assignments.get(role.team)||{team:role.team,report:recommended.find(x=>x.team===role.team)?.report||role.base,owner:''};
        const check=el('input');check.type='checkbox';check.checked=assignments.has(role.team);check.dataset.role=role.team;
        const l=el('label','','pPick');l.append(check,el('strong',role.name));
        const hint=note('','pHint'),person=field(role.name+'负责人',a.owner,specFor(a).owner,16);
        person.dataset.owner=role.team;person.oninput=()=>{a.owner=person.value.trim();if(routes.delete(a.team))displayRoutes()};
        const choices=select(role.name+'任务',role.choices.map(x=>[x.id,x.title]),a.report,v=>{a.report=v;routes.delete(a.team);displayRoutes();sync()});
        const title=role.choices.length>1?choices:el('strong',specFor(a).title);
        const row=box('pAssignRow',l,box('pWhy',title,hint),person);
        function sync(){
          const spec=specFor(a);
          person.placeholder=spec.owner;hint.textContent=spec.why;
          row.classList.toggle('isOff',!check.checked);
          choices.disabled=person.disabled=!check.checked;
        }
        check.onchange=()=>{if(check.checked)assignments.set(role.team,a);else{assignments.delete(role.team);routes.delete(role.team)}sync();count()};
        sync();list.append(row);
      }
      count();
    }
    const reset=button('按经营情况推荐',()=>{assignments.clear();routes.clear();for(const a of recommended)assignments.set(a.team,{...a});render()},'pLink');
    body.append(box('pBetween',amount,reset),list,deliveryInfo,
      note('任务单按岗位分别保存在下方目录。文件中不含企业简称、个人代称、原表或登录信息。调整分工会保留相同任务的进度，未选岗位暂停统计。','pFoot'),
      locationBox(),box('pBottom pPin',button('返回修改',back,'pLink'),confirm));render();
  }
  function startRound(){
    const g=group(),plan=scheduleFields({...g.schedule,due:''},false);
    page('返回看板',dashboard);
    heading('开启第 '+(g.number+1)+' 轮',g.name+' · 沿用当前 '+g.totals.total+' 个岗位和负责人。每个岗位会收到一张新任务单。');
    const list=box('pPanel',el('h2','核对下轮资料'),note('每岗一份。周期性报表可选回原资料，确认后才生成任务单。'));
    const picks=g.tasks.map(t=>{
      const options=roleFor(t.team).choices.filter(x=>!g.cumulative.items.find(r=>r.report===x.id).excluded);
      const pick={team:t.team,report:t.next.report};
      const reason=note(t.next.why);
      const menu=select(t.name+'下轮资料',options.map(x=>[x.id,x.title+(x.id===t.report?'（原资料）':'')]),pick.report,v=>{
        pick.report=v;
        reason.textContent=v===t.next.report?t.next.why:v===t.report?'按本岗周期重复整理。':'已另选资料。'+specFor(pick).question;
      });
      menu.dataset.next=t.team;
      list.append(box('pRouteRow',el('strong',t.name),options.length&&menu,reason));
      return pick;
    });
    if(picks.some(p=>!p.report))list.append(button('返回累计资料，恢复适用项',cumulative,'pLink'));
    body.append(box('pPanel',plan.node,note('本轮已验收 '+g.totals.passed+' / '+g.totals.total+'。开启后，本轮转为只读，未交回的旧任务不能再补交。请先核对进度。','pFoot')),list,
      locationBox(),box('pBottom',button('暂不开启',dashboard,'pLink'),button('归档本轮并生成新任务单',()=>run(async()=>{
        const next=plan.read();
        if(!hasLocation())return;
        await call('nextRound',{rev:board.rev,...next,picks});
        filter='all';owner='';dashboard();msg('新一轮已开启。请把新任务单分别交给对应岗位。');
      }),'pMain','prepStartRound')));
  }
  function experience(item){
    const v=item.experience;
    return note(v?'答案　'+v.text+'　出处　'+v.source:'旧版未记录','pExperience');
  }
  function cumulative(target){
    const g=group(),c=g.cumulative,teams=new Map();
    page('返回看板',dashboard);
    heading('部门 × 资料',g.name+' · 累计验收 '+c.passed+' / '+c.total+' 份适用资料');
    body.append(note('只表示曾按该资料验收。整季完整性和 AI 能力需另外判断。专项与电商共享同一表号，按表计一次。款式分工与打标单列。','pFoot'));
    for(const row of c.items){
      if(!teams.has(row.department)){
        const panel=box('pPanel',el('h2',row.department));
        body.append(panel);teams.set(row.department,panel);
      }
      const name=row.report==='DStyle'?'单列':row.report;
      const status=row.excluded?'不适用':row.latest?'已验收':row.status==='returned'?'已交回待处理':'未开始';
      const toggle=button(row.excluded?'恢复适用':'标为不适用',()=>run(async()=>{
        await call('exclude',{rev:board.rev,report:row.report,excluded:!row.excluded});
        cumulative(row.report);
      }),'pLink');
      toggle.setAttribute('aria-label',row.title+' · '+toggle.textContent);
      const panel=box('pRouteRow',el('strong',name+' · '+row.title),
        note(status+(row.latest?' · 最近验收第 '+row.latest+' 轮':'')),toggle);
      panel.dataset.material=row.report;
      if(row.answers.length){
        const list=el('details','','pAnswers');
        list.append(el('summary','查看验收经验'));
        for(const a of [...row.answers].reverse())list.append(el('b','第 '+a.number+' 轮'+(a.prior?' · 此前交回，已替换':'')),experience(a));
        panel.append(list);
      }
      teams.get(row.department).append(panel);
      if(target===row.report)requestAnimationFrame(()=>{toggle.focus({preventScroll:true});panel.scrollIntoView({block:'center'})});
    }
  }
  function pastSubmissions(t){
    if(!t.submissions?.length)return null;
    const list=el('details','','pRoutes');
    list.append(el('summary','此前交回 '+t.submissions.length+' 次'));
    for(const item of [...t.submissions].reverse())list.append(receiptLine(item));
    return list;
  }
  function versionList(item){
    const list=el('details');
    if(item.result&&item.dispatch)list.append(note('分发版本 '+item.dispatch+' · 第 '+item.submission+' 次交回 · 批次 '+item.result.batch.slice(0,10)));
    if(item.replacement)list.append(note('替换 '+item.replacement.prior.slice(0,10)+' · '+item.replacement.reason));
    for(const v of [...item.versions||[]].reverse()){
      list.append(note('第 '+v.version+' 版 · '+v.actor+' · '+v.at+' · '+v.reason+(v.stored?' · 当时已声明入库':'')));
      if(v.answer)list.append(experience(v));
    }
    if(!list.childElementCount)return false;
    list.prepend(el('summary','查看验收版本与替换记录'));
    return list;
  }
  function receiptLine(item){
    const r=item.result;
    return box('pReceiptRow',note(r.day+' · '+sourceNames[r.origin]+' · 读入 '+r.read+' 行，待核 '+r.held+' 行'),
      note(item.answer?'已验收'+(item.stored?' · 负责人确认已存入':''):item.trace?'依据已核':'未验收'),
      button('保存回执',()=>saveReceipt(r),'pLink'),item.answer&&experience(item),versionList(item));
  }
  function history(number){
    run(async()=>{
      const g=group(),{round}=await call('history',{number,rev:board.rev});
      const picker=select('查看往期',g.history.map((s,i)=>[String(i+1),period(i+1,s)]).reverse(),String(number),v=>history(Number(v)));
      page('返回看板',dashboard);
      heading('往期记录',g.name+' · 仅供查阅，已归档的任务不能再次交回或修改。',picker);
      for(const t of round.tasks){
        const panel=box('pPanel',box('pBetween',el('h2',t.name+' · '+t.title),el('span',statuses[t.status],'pBadge '+t.status)),
          note(t.owner+(t.enabled?'':' · 已暂停')));
        if(t.result){
          panel.append(counts(t.result),receiptLine(t));
          const older=pastSubmissions(t);if(older)panel.append(older);
        }
        body.append(panel);
      }
    });
  }
  function dashboard(){
    const g=group();
    if(!g)return setup();
    prepared=null;
    page('返回办公取数',exit,[
      button('刷新进度',reload,'pLink','prepRefresh'),
      button('企业设置',()=>setup(g),'','prepEdit'),
      button('新建企业',()=>setup(),'','prepNew')
    ]);
    const numbers=g.totals;
    const identity=board.groups.length===1?el('strong',g.name,'pCompany'):
      select('切换企业',board.groups.map(c=>[c.id,c.name]),g.id,id=>run(async()=>{
        await call('switch',{rev:board.rev,id});owner='';filter='all';dashboard();
      }));
    const strip=box('pIdentity',identity,el('span','本机看板','pTag'));
    body.append(strip);
    heading('AI 前置准备进度',period(g.number,g.schedule),box('pButtons',
      button('累计资料 '+g.cumulative.passed+' / '+g.cumulative.total,()=>cumulative(),'pLink','prepCoverage'),
      g.history.length&&button('往期记录',()=>history(g.number-1),'pLink','prepHistory'),
      button('开启下一轮',startRound,'','prepNextRound')));
    const ratio=Math.round(100*numbers.passed/numbers.total);
    const meter=el('progress');meter.max=numbers.total;meter.value=numbers.passed;meter.setAttribute('aria-label','部门验收进度');
    const overview=box('pOverall',box('pLine',el('strong',numbers.passed+' / '+numbers.total,'pLarge'),el('span','部门已验收')),meter,note('本轮验收进度 '+ratio+'%'));
    const kpis=box('pMetrics',overview);
    for(const [key,title] of [['archived','已归档'],['qualified','符合标准'],['trace','依据已核'],['answer','经验可复用']]){
      const stat=box('pMetric',el('span',title),box('pLine',el('b',String(numbers[key])),el('small','/ '+numbers.total)));
      stat.dataset.metric=key;kpis.append(stat);
    }
    body.append(kpis);
    if(g.missingExperience.length)body.append(note('已通过，待补录答案和出处 · '+g.missingExperience.join('、')));
    if(g.history.length){
      const {matched,now,before}=g.compare,diff=now-before;
      const change=diff===0?'与上轮持平':(diff<0?'比上轮少 ':'比上轮多 ')+Math.abs(diff)+' 行';
      body.append(box('pComparison',el('strong',matched?'待核 '+now+' 行，'+change:'暂无可比回执'),
        note(matched?'上轮待核 '+before+' 行 · 仅比较两轮均交回同类资料的 '+matched+' 个岗位。':'两轮都交回同类资料的岗位才参与比较。')));
    }
    if(dispatch)body.append(box('pDispatch',box('',el('strong','部门任务单已生成'),note(dispatch)),button('打开任务文件夹 ↗',()=>run(async()=>{
      await call('openCards');msg('已请求打开任务文件夹。每位同事只需收到自己的任务单。');
    }),'pLink','prepOpenCards')));
    const out=button(dispatch?'重新导出任务单':'导出任务单',()=>run(async()=>{
      if(!hasLocation())return;
      await call('export',{rev:board.rev});dashboard();msg('已重新生成任务单，进度保持不变。');
    }),'','prepExport');
    const collect=button('导入回执',importReceipts,'pMain','prepCollect');
    body.append(box('pBetween pSection',el('h2','部门任务'),box('pButtons',out,collect)));
    const tabs=box('pTabs'),table=box('pTable');
    const options=[...new Set(g.tasks.map(t=>t.owner))];
    if(!options.includes(owner))owner='';
    const assignees=select('按负责人筛选',[['','全部负责人'],...options.map(n=>[n,n])],owner,v=>{owner=v;paintRows()});
    assignees.id='prepOwner';
    const states=[['all','全部'],['new','待开始'],['working','整理中'],['review','需处理'],['confirm','待验收'],['done','已验收']];
    if(g.missingExperience.length)states.push(['missing','待补经验']);
    if(filter==='missing'&&!g.missingExperience.length)filter='all';
    const matches=(t,id)=>id==='all'||(id==='missing'?t.passed&&!t.experienceReady:t.status===id);
    function paintRows(){
      const filtered=g.tasks.filter(t=>!owner||t.owner===owner);
      tabs.replaceChildren(...states.map(([id,name])=>{
        const n=filtered.filter(t=>matches(t,id)).length;
        const b=button(name+' '+n,()=>{filter=id;paintRows()},'pTab');
        b.dataset.state=id;b.setAttribute('aria-pressed',String(filter===id));return b;
      }));
      const list=filtered.filter(t=>matches(t,filter));
      table.replaceChildren(box('pTask pHead',...['部门与本轮资料','负责人','归档','标准','依据','经验','状态','下一步'].map(k=>el('span',k))));
      for(const t of list){
        const row=box('pTask',box('pTaskName',el('strong',t.name),note(t.title)),el('span',t.owner,'pOwner'));
        row.dataset.team=t.team;row.dataset.status=t.status;
        for(const [key,name] of [['archived','归档'],['qualified','标准'],['trace','依据'],['answer','经验']]){
          const missing=key==='answer'&&t.passed&&!t.experienceReady;
          const done=key==='answer'?t.experienceReady:t[key];
          const tick=el('span',done?'✓':missing?'待补':'—','pTick'+(done?' yes':''));
          tick.setAttribute('aria-label',name+(done?'完成':missing?'待补录':'未完成'));
          tick.dataset.label=name;row.append(tick);
        }
        if(t.result)row.firstChild.append(note('待核 '+t.result.held+' 行'+(t.previousHeld===undefined?'':' · 上轮 '+t.previousHeld+' 行')));
        const d=t.result?.design;
        if(d)row.firstChild.append(note('已标 '+d.done+' / '+d.total+' 款','pTag'));
        if(t.passed)row.firstChild.append(note(t.stored===undefined?'按授权分区保管':t.stored?'负责人确认已存入':'待存入'));
        const label=d?.pending?'继续打标':t.stored===false?'存入品牌库':nextAction[t.status];
        const action=button(label+' →',()=>detail(t),'pLink');
        action.setAttribute('aria-label',t.name+' · '+label);
        row.append(el('span',statuses[t.status],'pBadge '+t.status),action);
        table.append(row);
      }
      if(!list.length)table.append(box('pEmpty',note('当前筛选下没有任务。'),button('查看全部任务',()=>{filter='all';owner=assignees.value='';paintRows()},'pLink')));
    }
    paintRows();body.append(box('pFilters',tabs,assignees),table,
      note('统计各岗位最近一次交回的结果，不累计重复批次。回执只含任务代号和处理计数，不替代人工验收。','pFoot'),locationBox());
  }
  function importReceipts(){
    fileDialog('.json',true,files=>run(async()=>{
      if(files.length>15)fail('一次最多导入 15 份回执。');
      const incoming=[],used=new Set();
      for(const f of files){
        if(f.size>4096)fail('请只选同事导出的回执 JSON，请勿提交原表或资料库。');
        let r;
        try{r=JSON.parse(await f.text())}catch{fail('无法识别回执文件。请选同事导出的原始 JSON 回执。')}
        const t=group().tasks.find(t=>t.id===r?.id&&t.team===r.team&&t.report===r.report);
        if(!t||r?.format!=='ofz-receipt/1')fail('这份回执不属于当前企业本轮任务。请核对企业、轮次和任务单。');
        if(used.has(t.id))fail('同一项任务请只选最新的一份回执。');
        if(t.result?.batch===r.batch)fail('这份回执已经登记过，请勿重复导入。');
        used.add(t.id);incoming.push({t,r});
      }
      page('返回看板',dashboard);
      heading('核对待导入的回执','确认来自对应经办人。导入后按最新回执重新验收，之前的回执和验收结果仍可查阅。');
      const panel=box('pList');
      for(const entry of incoming){
        const {t,r}=entry;
        panel.append(box('pReceiptRow',el('strong',t.name+' · '+t.title),note(String(r.day).slice(0,10)+'　读入 '+Number(r.read)+' 行，本任务可用 '+Number(r.target)+' 行'),el('span',t.result?'更新已有结果':'首次交回')));
        if(t.result){
          const why=r.day<t.result.day?'迟到的旧回执':r.day===t.result.day?'同日重发':'替换已有回执';
          panel.append(note(why+' · '+t.owner+' · 现有 '+t.result.day+' / '+t.result.batch.slice(0,10)+' → 新交 '+r.day+' / '+String(r.batch).slice(0,10)+
            (t.passed?'。现有结果已通过，替换后需重新验收。':'。替换后需重新核对。')));
          entry.reason=field('替换原因','','确认是修订后填写原因，最多 80 字',80);
          panel.append(entry.reason);
        }
      }
      body.append(panel,box('pBottom',button('取消',dashboard,'pLink'),button('确认导入 '+incoming.length+' 份回执',()=>run(async()=>{
        await call('collect',{rev:board.rev,receipts:incoming.map(x=>x.r),
          replacements:incoming.filter(x=>x.reason).map(x=>({prior:x.t.result.batch,batch:x.r.batch,reason:x.reason.value.trim()}))});
        filter='all';owner='';dashboard();msg('已更新 '+incoming.length+' 项部门任务。请查看需处理和待验收事项。');
      }),'pMain','prepImportConfirm')));
    }));
  }
  function counts(r){
    const line=box('pCounts');
    for(const [key,title] of [['read','读入行'],['target','任务可用行'],['basic','基础清洗行'],['held','待核行'],['dupe','重复折叠行'],['skip','排除行']]){
      line.append(box('pCount',el('b',Number(r[key]).toLocaleString('zh-CN')),note(title)));
    }
    return line;
  }
  function detail(t){
    if(!t)return dashboard();
    prepared=null;
    const spec=specFor(t);
    const back=()=>run(async()=>{
      if(binding)await call('leave');
      if(t.guest||!group())leave();else dashboard();
    });
    const handout=button('下载本岗位任务单',()=>run(async()=>{
      const file=await call('card',{id:t.id});
      download(file.name,'text/html;charset=utf-8',file.html);msg('已请求下载任务单。请只交给本岗位经办人。');
    }),'','prepCard');
    page(t.guest?'返回办公取数':'返回看板',back,t.guest?[]:[handout]);
    heading(t.name+' · '+spec.title,t.owner+'　·　'+spec.when,t.guest?el('span','收到的任务','pTag'):el('span',statuses[t.status],'pBadge '+t.status));
    if(t.schedule)body.append(note(period(t.number,t.schedule),'pFoot'));
    if(t.team==='team8')body.append(design.tip());
    if(t.result){
      const r=t.result;
      const result=box('pPanel',box('pBetween',el('h2','最近一次交回'),
        note(r.day+' · '+sourceNames[r.origin]+(t.external?' · 同事回执':' · 本机整理'))),counts(r));
      if(r.design)result.append(design.status(r,!!t.hasFolder,()=>run(()=>design.open(r.batch,goBoard))));
      if(r.standard!==r.target)result.append(note('按部门标准处理 '+r.standard+' 行，其中可用 '+r.ok+' 行。仅匹配「'+spec.title+'」的可用行计入本任务。'));
      if(t.problems.length){
        const issues=el('ul','','pIssues');
        for(const p of t.problems)issues.append(el('li',p));
        result.append(issues);
      }
      const actions=box('pButtons',!r.design?.pending&&button('保存回执',()=>saveReceipt(r),'pLink','saveTaskReceipt'));
      if(t.hasFolder)actions.prepend(button('打开本批结果文件夹 ↗',()=>run(async()=>{
        await call('openResult',{id:t.id,batch:r.batch});msg('已请求打开本批结果文件夹。');
      }),'pLink','prepOpenResult'));
      result.append(actions);body.append(result);
      const older=pastSubmissions(t);if(older)body.append(older);
      if(t.passed)storage(t,spec);
      if(t.qualified)review(t,spec);
    }
    const fields=[...spec.fields,...(spec.oneOf.length?['至少一项（'+spec.oneOf.join('、')+'）']:[])];
    const info=box('pPanel pInfo',el('h2',t.result?'重新交回资料':'先取这一份原表'),el('strong',spec.find),note(spec.start),
      box('pFields',...fields.map(f=>el('span',f))),note('一行代表　'+spec.unit),note(spec.boundary));
    if(!t.qualified)info.append(box('pCallout',el('strong','交接时要能回答'),note(spec.question)));
    if(spec.restricted)info.append(note('这份资料单独分区。请由获授权的经办人处理，勿提交个人或订单明细。','pWarning'));
    if(t.result)info.append(note('提交新批次会更新进度，需要重新验收，原结果文件保留。','pFoot'));
    const local=button('选择本机原表',()=>fileDialog('.xlsx,.xls,.csv,.tsv',false,([f])=>getFile(t,f)),spec.localOnly?'pMain':'','prepLocal');
    const online=!spec.localOnly&&button('从办公平台选表 →',()=>run(async()=>{
      await startTask(t);leave(true);
    }),'pMain','prepOnline');
    const hint=t.team==='team8'?workbook.designHint:workbook.hint;
    info.append(box('pButtons pActions',local,online),note(hint+'只交一个品牌。'+(spec.localOnly?'此项请在本机整理。':'')));
    body.append(info,locationBox());
  }
  function storage(t,spec){
    if(spec.restricted){
      body.append(box('pPanel',el('h2','按授权分区保管'),note('受限资料只交给有权限的负责人。')));
      return;
    }
    const local=t.hasFolder&&!t.external;
    const guide=box('pPanel',el('h2','存入品牌库 · '+(t.stored?'负责人确认已存入':'待存入')),
      note(local?'本机批次　'+t.folderName:'请经办人按授权另交本批结果文件夹。回执只有计数，不能据此入库。'),
      note('在「多表整理与款式库」打开对应的品牌库，选择本批文件夹，核对表种和行数。点「预览入库变化」，逐项处理冲突，再由本人点「确认存入」。'),
      t.result.design&&note('已合并标签时，选择「设计打标」下对应的「清洗」文件夹。请核实正式款号，开发号不能代替款号。'),
      t.report==='C05'&&note('待审问题只存问题和线索，草稿留在本机核对表。'),
      note('看板无法自动核实入库。下方只记录人工确认，不写入或删除库中数据。','pFoot'));
    const open=button('多表整理与款式库',()=>run(async()=>{
      const res=await request('openStudio');
      if(res.error)fail(res.error);
      showStudio('返回看板');
    }),'','prepStudio');
    const confirm=button(t.stored?'撤回入库标记':'我已核对并确认已存入',()=>run(async()=>{
      await call('stored',{rev:board.rev,id:t.id,batch:t.result.batch,confirmed:!t.stored});
      detail(group().tasks.find(x=>x.id===t.id));
      msg('已更新人工确认标记。');
    }),'pLink','prepStored');
    guide.append(box('pButtons',open,confirm));body.append(guide);
  }
  function review(t,spec){
    const trace=el('input'),answer=el('input');
    trace.id='prepTrace';answer.id='prepAnswer';
    trace.type=answer.type='checkbox';trace.checked=t.trace;answer.checked=t.answer;
    const l1=el('label'),l2=el('label');
    l1.append(trace,el('span','已按原编号、日期或版本查回对应记录，核实资料范围和权限。'));
    l2.append(answer,el('span','已请接手人从现有资料回答上面的问题，并能说明依据和适用条件。'));
    const text=field('一句答案',t.experience?.text,'一句答案，最多 160 字',160);
    const source=field('答案出处',t.experience?.source,'出处，如表名、原行、日期或版本，最多 80 字',80);
    const reason=field('修订原因','','修改或撤回时填写原因，最多 80 字',80);
    const recheck=el('input');recheck.type='checkbox';
    const revised=el('label');revised.append(recheck,el('span','已重新核对原依据，确认修订。原入库声明将保留在旧版，当前版本需重新确认。'));
    text.id='prepText';source.id='prepSource';
    const fields=box('pExperience',note('经验可复用 · 仅写脱敏结论和出处，不填个人资料、凭据、链接或受限明细。'),text,source);
    const submit=button('',()=>run(async()=>{
      const pass=trace.checked&&answer.checked;
      await call('review',{rev:board.rev,id:t.id,batch:t.result.batch,trace:trace.checked,answer:answer.checked,
        ...(t.experience?{revision:{reason:reason.value.trim(),verified:recheck.checked}}:{}),
        ...(pass?{experience:{text:text.value.trim(),source:source.value.trim()}}:{})});
      filter='all';dashboard();msg(t.name+(pass?'已验收。':'的核对进度已保存。'));
    }),'pMain','prepReview');
    function change(){
      if(!trace.checked)answer.checked=false;
      answer.disabled=!trace.checked;fields.hidden=!answer.checked;
      const changed=text.value.trim()!==t.experience?.text||source.value.trim()!==t.experience?.source;
      submit.disabled=answer.checked?(!text.value.trim()||!source.value.trim()||t.passed&&!changed):trace.checked===t.trace&&!t.answer;
      if(t.experience&&(!answer.checked||changed)&&(!reason.value.trim()||!recheck.checked))submit.disabled=true;
      submit.textContent=answer.checked?'确认验收通过':t.passed?'撤回验收':'保存核对进度';
    }
    recheck.onchange=reason.oninput=change;
    trace.onchange=answer.onchange=text.oninput=source.oninput=()=>{recheck.checked=false;change()};change();
    body.append(box('pPanel pReview',el('h2','负责人验收'),el('strong',spec.question),note(spec.check),l1,l2,
      t.answer&&!t.experience&&experience(t),fields,t.experience&&reason,t.experience&&revised,versionList(t),box('pBetween',note('仅留在本机看板，不写进回执。'),submit)));
  }
  async function startTask(t){
    if(!binding||binding.id!==t.id)await call('start',{rev:board.rev,id:t.id});
  }
  function openResult(){
    return button('打开本批结果文件夹 ↗',()=>run(async()=>{await call('openLocal');msg('已请求打开本批结果文件夹。')}),'pLink','prepOpenResult');
  }
  function checkWorkbook(f,design=false){
    const ext=f?.name.toLowerCase().split('.').pop();
    const xlsx=design?workbook.designLimit:workbook.xlsx;
    if(!['xlsx','xls','csv','tsv'].includes(ext)||!f.size||f.size>(ext==='xlsx'?xlsx:workbook.small))
      fail('请选择一份表格。'+(design?workbook.designHint:workbook.hint));
    return ext;
  }
  function uploadWorkbook(kind,file){
    const noun=kind.startsWith('match-')?'款号台账':'原表';
    return upload(kind,file,(done,total)=>{
      if(ended)return;
      resetPageTimer();
      $('prepBusy').textContent=done<total?'正在本机读取'+noun+'　'+Math.floor(done/total*100)+'%':
        '正在核对'+noun+'的编号和图片，请保留此窗口…';
    });
  }
  function getFile(t,f){
    run(async()=>{
      const ext=checkWorkbook(f,!t||t.team==='team8');
      if(!t){if(!binding?.standalone)await call('designStart');t=taskFromBinding()}
      await startTask(t);
      const view=await uploadWorkbook(ext,f);
      if(view.error)fail(view.error);
      prepared=view;resetPageTimer();fileScope(t,f.name);
    },'正在本机核对原表的列名和可用工作表…');
  }
  function fileScope(t,name,ding=false){
    const back=t.standalone?()=>design.home(true):()=>run(async()=>{await call('discard');detail(taskFromBinding())});
    page(t.standalone?'返回设计打标':'返回任务',back);
    heading(ding?'核对钉钉表格':'核对本机原表',t.name+' · '+t.title+'　/　'+name);
    const list=box('pList pSheets');
    const ok=prepared.sheets.filter(s=>!s.why||s.linkable);
    const roster=t.report==='DStyle',all=roster&&ok.length>1;
    const photo=el('input'),photoNote=el('label','','pSheet');
    photo.type='checkbox';photo.id='prepPictures';photo.checked=true;
    photoNote.append(photo,box('',el('strong','同步显示款图'),note('把选中工作表的款图保存在本批结果文件夹。只处理可定位到原行的内嵌图片，不打开外部链接。')));
    let choice=ok.length===1?ok[0].index:all?-1:null;
    const confirm=button(t.team==='team8'?'确认整理并查看分工':'确认整理并更新进度',()=>run(async()=>{
      if(!hasLocation()||choice===null)return;
      const sync=photo.checked&&ok.some(s=>(choice===-1||choice===s.index)&&s.pictures>0);
      await call('submit',{id:prepared.id,index:choice,confirm:true,...(sync?{pictures:true}:{})});
      prepared=null;
      if(delivery.designId){
        await design.open(delivery.designId,delivery.guest?exit:goBoard);
        if(delivery.warning)msg(delivery.warning,true);
        else if(delivery.reused)msg('已回到同一份原表的处理进度，未重复建批。');
        return;
      }
      if(delivery.guest||!delivery.recorded)received();
      else{
        filter='all';owner='';
        detail(group().tasks.find(x=>x.id===t.id));
        msg(delivery.warning||'本批结果已保存，部门进度已更新。请查看下方计数和验收要求。',!!delivery.warning);
      }
    },'正在本机按部门标准整理并保存…'),'pMain','prepSubmit');
    confirm.disabled=choice===null;
    if(all){
      const radio=el('input'),row=el('label','','pSheet');
      radio.type='radio';radio.name='sheet';radio.checked=true;radio.id='designAllSheets';
      radio.onchange=()=>{choice=-1;confirm.disabled=false};
      row.append(radio,el('strong','一起整理 '+ok.length+' 张可用工作表，按款号合并派单'));list.append(row);
    }
    for(const s of prepared.sheets){
      const row=el('label','','pSheet');
      const pick=el('input');pick.type='radio';pick.name='sheet';pick.value=String(s.index);pick.disabled=!!s.why&&!s.linkable;pick.checked=choice===s.index;
      pick.onchange=()=>{choice=s.index;confirm.disabled=false};
      row.append(pick,box('',el('strong','第 '+s.sheet+' 张工作表 · '+s.count+' 行'),note(s.why||('表头第 '+s.header+' 行 · '+s.fields.join('、'))),s.mapping?.length&&note(window.designColumnsText(s.mapping))));
      if(s.pictures!==undefined)row.lastChild.append(note(s.pictures?'已定位 '+s.pictures+' 处款图':'发现图片，未定位到有明确表头的款图列。'));
      row.classList.toggle('isOff',pick.disabled);list.append(row);
    }
    if(ok.some(s=>s.pictures))list.append(photoNote);
    if(t.team==='team8')body.append(design.tip());
    body.append(list,note(ok.length?roster?'仅整理选中表的款式字段和识别到的标准记录。设计人显示名只用于本机分工，任务表不带姓名、邮箱、图片或账号。请确认你有权处理这些资料。':'一项起步任务只整理所选工作表的匹配字段，其他工作表和图片不导出。请确认你有权保存此表。':
      '这份文件还没有匹配的工作表。请按任务要求核对表头，选择对应原表。','pFoot'),
      locationBox(),box('pBottom',button('重新选表',back,'pLink'),confirm));
  }
  function received(){
    const r=delivery.receipt,role=roleFor(r.team);
    page('返回办公取数',exit);
    heading('本批已保存',role.name+' · '+specFor(r).title);
    body.append(box('pPanel',counts(r),note(delivery.warning||'请把汇总回执交给发起人。原表和整理结果留在本机，不要随回执发送。'),
      note(delivery.folder),box('pButtons pActions',openResult(),!delivery.standalone&&!r.design&&button('保存回执',()=>saveReceipt(r),'pMain','saveTaskReceipt'))));
  }
  const goBoard=()=>run(async()=>{await call('board');filter='all';owner='';dashboard()});
  const design=window.mountDesign({body,el,note,button,box,heading,run,call,page,msg,fail,exit,upload:uploadWorkbook,download,saveReceipt,
    fileDialog,checkWorkbook,resetPageTimer,locationBox,startLocal:(f,t)=>getFile(t||null,f),goBoard});
  $('designHome').onclick=design.home;
  let autoDesign='';
  function onStage(r,{home,teams,done}){
    summary=r.preparation;
    $('prepAgain').hidden=!summary||!done;
    $('prepEntry').hidden=!summary||!(home||teams||done);
    $('prepSync').hidden=true;$('prepDone').hidden=true;
    if(!summary)return;
    const g=summary.company,a=summary.active,d=summary.delivery;
    $('designHome').hidden=!!a||!home;
    $('prepName').textContent=a?a.role.name+' · '+a.spec.title:g?g.name+' · AI 前置准备':'企业 AI 前置准备';
    $('prepHint').textContent=a?'本次选表将交回此任务。核对后再读，不会向外发送。':summary.unavailable?
      '看板文件需要核对，可继续在下方取数。':g?
      g.totals.passed+' / '+g.totals.total+' 个岗位已验收　·　'+g.totals.review+' 项需处理　·　'+g.totals.confirm+' 项待验收':
      '分发部门任务，查看各岗位准备进度。';
    $('prepGo').textContent=a?'返回任务':g?'查看进度 →':'设置企业 →';
    $('prepInbox').hidden=!!a||done;
    if(teams&&g&&!a&&g.tasks.length){
      $('prepSync').hidden=false;
      $('syncHint').textContent='将有对应任务的取数结果同步到「'+g.name+'」本机看板。其他企业资料请取消勾选。';
    }
    if(done&&d?.designId){
      $('prepDone').hidden=false;
      const see=()=>run(async()=>{
        await design.open(d.designId,()=>leave());
        if(d.warning)msg(d.warning,true);
      });
      $('prepDone').replaceChildren(design.status(d.receipt,true,see));
      if(autoDesign!==d.designId){
        autoDesign=d.designId;
        setTimeout(()=>{if(!ended&&!working&&work.hidden&&!$('done').hidden&&summary?.delivery?.designId===d.designId)see()},0);
      }
    }else if(done&&d&&d.receipt.origin!=='local'){
      const text=d.warning|| (d.recorded?'本批计数已记入部门看板。资料标准和负责人验收分开统计。':'已生成汇总回执。请只将回执交给发起人。');
      $('prepDone').hidden=false;
      $('prepDone').replaceChildren(note(text));
      if(!d.standalone&&!d.receipt.design)$('prepDone').append(button('保存回执',()=>saveReceipt(d.receipt),'pLink'));
    }
  }
  $('prepGo').onclick=begin;$('prepInbox').onclick=importTask;$('prepAgain').onclick=exit;
  return {
    dingWorkbook:r=>run(async()=>{
      await call('board');prepared=r.view;fileScope(taskFromBinding(),r.title,true);
    }),
    onStage,assignment:d=>!$('prepSync').hidden&&$('syncTasks').checked&&summary?.company?.tasks.find(t=>t.team===d.id),
    open:begin,
    destroy(){ended=true;design.destroy();moveLocation(null);binding=delivery=prepared=summary=board=null;work.hidden=true;body.replaceChildren();toolbar.replaceChildren();
      $('officeMain').hidden=false;$('prepEntry').hidden=true;$('prepDone').replaceChildren();document.body.classList.remove('inPrep')}
  };
};
