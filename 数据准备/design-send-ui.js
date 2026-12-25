'use strict';
// 收件人由本机服务端按本批分工生成。页面不接收平台账号标识、文件路径或任意消息正文。
window.mountDesignSend=function({el,box,note,body,heading,btn,link,pageFor,badge,command,run,msg,render,reload}){
  const names={feishu:'飞书',dingtalk:'钉钉',wecom:'企业微信'};
  const title=source=>names[source]||'办公平台';
  const sendable=t=>t.owner!=='manager'&&!t.returned&&t.total>t.done&&(!t.delivery||t.delivery.state==='blocked');
  const stopped={changed:'账号、企业或收件人未通过复核，未发送',expired:'确认已过期，未发送',stale:'任务或原文件已变更，请刷新核对'};
  let recent=new Map();
  const resultLabel=t=>{
    if(!t.delivery){
      const why=stopped[recent.get(t.id)];
      return why?note(why,'dUncertain'):null;
    }
    const v=t.delivery;
    return note(title(v.source)+(v.state==='accepted'?'已受理':v.state==='blocked'?'未发出，需重新核对':'结果待核，请联系本人确认'),
      v.state==='accepted'?'dAccepted':'dUncertain');
  };
  let polling;
  function stop(){
    clearTimeout(polling);
    run(async()=>{
      try{await command('designCancelSend')}catch{}
      await reload();
    });
  }
  function panel(work){
    const tasks=work.tasks.filter(sendable);
    if(!work.canSend||!tasks.length)return null;
    // 同一人有补充表时一轮只发一份，保留每份任务各自的受理记录。
    const one=new Map();
    for(const t of tasks)if(!one.has(t.owner))one.set(t.owner,t.id);
    const selected=new Set(one.values()),count=el('strong'),actions=box('pButtons dChannels');
    const chips=box('dNames');
    const selectAll=link(one.size===tasks.length?'全选':'每人选一份',()=>{selected.clear();for(const id of one.values())selected.add(id);refresh()});
    const unselect=link('清空',()=>{selected.clear();refresh()});
    const top=box('pBetween',box('pButtons',el('h2','单独发给设计人'),count),box('pButtons',selectAll,unselect));
    const inputs=[];
    function refresh(){
      count.textContent='已选 '+selected.size+' 人';
      for(const item of inputs)item.input.checked=selected.has(item.id);
      for(const b of actions.children)b.disabled=!selected.size;
      selectAll.disabled=selected.size===one.size;unselect.disabled=!selected.size;
    }
    for(const t of tasks){
      const label=el('label','','dChip'),input=el('input');
      input.type='checkbox';input.setAttribute('aria-label','发送给'+t.name);
      const suffix=one.size===tasks.length?'':' · '+t.file.replace('_待打标.xlsx','');
      label.append(input,el('span',t.name+suffix+' · '+(t.total-t.done)+' 款'));
      input.onchange=()=>{
        if(input.checked){
          for(const v of tasks)if(v.owner===t.owner)selected.delete(v.id);
          selected.add(t.id);
        }else selected.delete(t.id);
        refresh();
      };
      inputs.push({id:t.id,input});chips.append(label);
    }
    for(const [source,name] of Object.entries(names)){
      const b=btn(name,()=>run(()=>preview(work,source,[...selected]),'正在核对'+name+'可联系的设计人，尚未发送…'),'designVia-'+source);
      b.dataset.platform=source;actions.append(b);
    }
    refresh();
    return box('dSendPanel',top,one.size!==tasks.length&&note('同一人有多份任务表，每次选择一份发送。已受理的任务不会重发。'),chips,box('pBetween dChannelRow',box('',el('strong','选择发送平台'),
      note('仅核对勾选的姓名。下一步确认后才发送个人表，经理表留在本机。')),actions),
      note('飞书、钉钉按姓名查询本企业同事。企微只匹配机器人可发的近期单聊。','pFoot'));
  }
  async function preview(work,source,tasks){
    const state=await command('designRecipients',{source,tasks,lookup:true});
    if(state.login)return consent(work,source,tasks,state.login);
    confirm(work,state.preview);
  }
  function consent(work,source,tasks,login){
    const platform=title(source);
    pageFor('返回打标进度',stop);
    heading('连接'+platform+'发送任务','目前没有发送任何文件。完成授权后，仍需在这里核对收件人。');
    const text={
      feishu:'请用负责分发的飞书个人账号确认。飞书会申请成员搜索、以本人身份发消息、消息及文件资源权限，并申请持续访问。工作台不会读取聊天记录。有些企业需要管理员先为应用开通相应权限。',
      dingtalk:'请在钉钉确认本人的账号和组织。使用本人账号查询企业成员并逐人发送文件，实际允许范围由组织设置决定。',
      wecom:'请用手机企业微信扫码确认智能机器人绑定。设计人需先与该机器人单聊，系统不会查询聊天内容或向群聊发送。'
    }[source];
    const area=box('dSendAuth'),state=note(''),canvas=el('canvas'),manual=el('a','打开官方授权页面 ↗','dRelogin');
    canvas.hidden=true;canvas.setAttribute('aria-label','用企业微信扫一扫');manual.hidden=true;
    manual.target='_blank';manual.rel='noopener noreferrer';
    const start=btn(source==='wecom'?'绑定企业微信机器人':'在'+platform+'中确认授权',()=>run(async()=>{
      const r=await command('designSendLogin',{login:login.id,consent:true});
      start.hidden=true;watch(r.login);
    }),'designAuthSend',true);
    const retry=btn('重新检查',()=>run(()=>preview(work,source,tasks)),'designAuthRetry');retry.hidden=true;
    area.append(el('h2','授权范围'),note(text),state,canvas,manual,box('pButtons',start,retry,link('暂不连接',stop)));
    body.append(area);
    function draw(rows){
      const scale=6,ctx=canvas.getContext('2d');
      canvas.width=canvas.height=(rows.length+8)*scale;
      ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.fillStyle='#000';
      for(const [y,row] of rows.entries())for(let x=0;x<row.length;x++)
        if(row[x]==='1')ctx.fillRect((x+4)*scale,(y+4)*scale,scale,scale);
      canvas.hidden=false;
    }
    function watch(r){
      if(!area.isConnected)return;
      if(r.state==='ready'){
        retry.hidden=false;manual.removeAttribute('href');manual.hidden=true;canvas.hidden=true;
        state.textContent='已授权，正在核对收件人。';
        return run(()=>preview(work,source,tasks));
      }
      state.textContent=source==='wecom'?(r.qr?'请用手机企业微信扫描下方二维码。':'正在获取企业微信授权二维码…'):
        r.opened?'请到'+platform+'确认，完成后会在这里显示收件人。':'正在打开'+platform+'授权…';
      if(r.qr&&canvas.hidden)draw(r.qr);
      if(r.link&&r.opened===false){manual.href=r.link;manual.hidden=false;state.textContent='客户端未能自动打开，请点下方授权入口。'}
      polling=setTimeout(async()=>{
        if(!area.isConnected)return;
        try{const next=await command('designLoginStatus',{login:login.id});watch(next.login)}
        catch(e){
          if(!area.isConnected)return;
          state.textContent=e.safe||'未完成授权，请重新检查。';retry.hidden=false;
          canvas.hidden=true;manual.removeAttribute('href');manual.hidden=true;
        }
      },850);
    }
  }
  function confirm(work,v){
    pageFor('返回打标进度',stop);
    const source=v.source,name=title(source);
    heading('核对'+name+'收件人','每人一条单聊文件消息。只发送本人的 XLSX 打标表，经理汇总表、原表和图片都保留在本机。',badge('尚未发送'));
    const picks=new Map(),list=box('pList dRecipients'),choiceInfo=el('strong');
    const channel=source==='wecom'?'由当前绑定的智能机器人发送。请设计人填好后直接交回给设计经理。':'通过本人账号发送。请设计人填写「款式标签」列后把表交回设计经理。';
    body.append(box('dNotice',box('',el('strong','发件人　'+v.from),note(channel))));
    const submit=btn('',()=>run(async()=>{
      const choices=Array.from(picks,([task,choice])=>({task,choice}));
      if(!choices.length)return;
      submit.disabled=true;
      try{
        const {dispatchResult:r}=await command('designSend',{source,preview:v.id,choices,confirm:true});
        recent=new Map(r.results.map(t=>[t.task,t.state]));
        render();
        const ok=r.results.filter(t=>t.state==='accepted').length;
        const uncertain=r.results.filter(t=>t.state==='unknown').length;
        const off=r.requested-ok-uncertain;
        msg(name+'已受理 '+ok+' 份。'+(uncertain?uncertain+' 份发送结果待核，请向本人确认，避免重复投递。':'')+
          (off?off+' 份未继续发送，请刷新进度，核对账号、授权、收件人和原任务表。':'')+
          (ok?'平台受理后仍需等同事交回打标表。':''),!!(uncertain||off));
      }catch(e){
        try{await reload()}catch{}
        msg(e.safe||'未能确认全部发送结果。请刷新进度，并向收件人核对后再操作。',true);
      }
    },'正在逐人核对并发送任务表，请勿关闭工作台…'),'designConfirmSend',true);
    function refresh(){
      const total=work.tasks.reduce((s,t)=>s+(picks.has(t.id)?t.total-t.done:0),0);
      choiceInfo.textContent='将发给 '+picks.size+' 人，共 '+total+' 款待标';
      submit.textContent='确认通过'+name+'发送 '+picks.size+' 份';
      submit.disabled=!picks.size;
    }
    for(const row of v.rows){
      const t=work.tasks.find(t=>t.id===row.task);
      const left=box('dSendTask',el('strong',t.name+'　'+(t.total-t.done)+' 款待标'),note(t.file));
      if(t.done)left.append(note('本表还保留本人已填的 '+t.done+' 款标签。'));
      const right=box('dDest');
      if(row.choices.length===1){
        const select=el('label','','dChip'),input=el('input'),c=row.choices[0];
        input.type='checkbox';input.checked=true;input.setAttribute('aria-label','确认发送给'+c.name);
        picks.set(t.id,c.id);
        input.onchange=()=>{if(input.checked)picks.set(t.id,c.id);else picks.delete(t.id);refresh()};
        select.append(input,el('strong',c.name));right.append(select,note(c.detail||name+'单聊'));
      }else if(row.choices.length){
        const choose=el('select');choose.setAttribute('aria-label','区分同名设计人'+t.name);
        choose.add(new Option('同名，请按部门或岗位选择',''));
        for(const c of row.choices)choose.add(new Option(c.name+' · '+c.detail,c.id));
        choose.onchange=()=>{if(choose.value)picks.set(t.id,choose.value);else picks.delete(t.id);refresh()};
        right.append(choose);
      }else{
        const reason=row.issue==='same'?'同名且无法区分，请单独核对身份。':row.issue==='lookup'?'未能取得完整名单，请核对平台权限。':
          source==='wecom'?'没有匹配的单聊。请让本人先给机器人发一条消息。':'未匹配到同名在岗成员。请核对表中的姓名。';
        right.append(el('strong','暂不发送','dUncertain'),note(reason));
      }
      const detail=box('dItems');detail.hidden=true;
      const inspect=link('展开款式',()=>run(async()=>{
        if(detail.hidden&&!detail.children.length){
          const {rows}=await command('designRows',{task:t.id});
          const table=el('table'),thead=el('thead'),tr=el('tr'),tbody=el('tbody');
          for(const text of ['款号或开发号','款名','品类','款式标签'])tr.append(el('th',text));
          thead.append(tr);table.append(thead,tbody);
          let shown=0;
          const more=link('继续显示',()=>fill());
          function fill(){
            for(const r of rows.slice(shown,shown+30)){
              const line=el('tr');
              for(const s of [r.style||'开发号 '+r.dev,r.name,r.category,r.labels.join('、')||'待标'])line.append(el('td',s||'—'));
              tbody.append(line);shown++;
            }
            more.hidden=shown>=rows.length;
            more.textContent='继续显示（还剩 '+(rows.length-shown)+' 款）';
          }
          fill();detail.append(table,more);
        }
        detail.hidden=!detail.hidden;inspect.textContent=detail.hidden?'展开款式':'收起款式';
        inspect.setAttribute('aria-expanded',String(!detail.hidden));
      }));
      inspect.setAttribute('aria-expanded','false');
      const line=box('dSendLine',left,right,inspect,detail);
      line.dataset.recipientTask=t.id;list.append(line);
    }
    const retry=link('重新匹配',()=>run(()=>preview(work,source,v.rows.map(x=>x.task)),'正在重新核对，尚未发送…'));
    body.append(box('pBetween dHead',el('h2','收件人与任务表'),retry),list,
      note('表内已提醒设计人填写标签并交回设计经理。确认后，工作台会把勾选的个人表上传至'+name+'并逐人发送。未匹配的文件仍在本机。','pFoot'),
      box('pBottom pPin',choiceInfo,box('pButtons',link('取消',stop),submit)));
    refresh();
  }
  return {panel,resultLabel,destroy(){clearTimeout(polling)}};
};
