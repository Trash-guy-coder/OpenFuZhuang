'use strict';
// 飞书个人只读授权和款号台账选择都留在当前批次。只有需要本人确认时才切换到飞书。
window.mountDesignFeishu=function({body,el,box,note,btn,link,pageFor,command,run,msg,render,preview}){
  let active;
  function destroy(){
    const c=active;active=null;
    if(c){clearTimeout(c.timer);c.unmount?.()}
  }
  function call(c,action,args={}){
    const next=c.queue.then(()=>{
      if(c!==active&&action!=='Cancel')throw Error();
      return command('designCloud'+action,{...(c.token?{session:c.token}:{}),...args});
    });
    c.queue=next.then(r=>{if(r.cloud)c.token=r.cloud.token},()=>{});return next;
  }
  function mount(c){
    async function finish(){
      destroy();
      await c.queue;
      if(c.token)await call(c,'Cancel').catch(()=>{});
    }
    const back=()=>run(async()=>{await finish();render()});
    const retry=async()=>{await finish();start()};
    function draw(){
      pageFor('返回本批',back);
      c.title=el('h1','正在检查飞书授权');c.tip=note('已授权的账号会直接显示可选台账。');
      c.content=box('dCloudContent');
      c.content.id='designFeishuPanel';
      const header=box('pTitleCopy',c.title,c.tip);
      header.setAttribute('aria-live','polite');
      body.append(box('pTitle',header),c.content);
    }
    function status(title,tip){
      if(c!==active)return;
      c.title.textContent=title;c.tip.textContent=tip;
    }
    function more(){
      run(async()=>{
        c.unmount?.();c.unmount=null;c.content.replaceChildren();clearTimeout(c.timer);
        status('正在检查飞书只读权限','请在飞书中核实本人账号与所需权限。');
        try{paint(await call(c,'Renew'))}catch(e){failure(e.safe)}
      });
    }
    function failure(hint){
      if(c!==active)return;
      clearTimeout(c.timer);c.unmount?.();c.unmount=null;
      status('台账还没有读入',hint||'请检查飞书授权或本机连接后再试。原批次保持不变。');
      c.content.replaceChildren(box('pButtons',btn('重新选台账',retry,'designCloudRetry',true),link('返回本批',back)));
    }
    function poll(){
      if(active!==c)return;
      clearTimeout(c.timer);
      c.timer=setTimeout(async()=>{
        try{paint(await call(c,'State'))}catch(e){failure(e.safe)}
      },450);
    }
    function picker(s){
      c.content.replaceChildren();
      const host=box('dFeishuPicker'),root=host.attachShadow({mode:'open'});
      root.append(document.getElementById('pickerTemplate').content.cloneNode(true));
      if(!s.media)c.content.append(box('dMediaNote',note('当前授权可核对款号。要看台账图片，请先在飞书补充素材读取权限。'),
        link('补充只读授权',more,'designCloudMedia')));
      c.content.append(host);
      c.unmount=window.mountOfficePicker(root,{
        ledger:{open:s.canOpen?()=>call(c,'Open'):undefined},onScope:atScope=>{
          const media=c.content.querySelector('.dMediaNote');
          if(media)media.hidden=atScope;
        },hasLocation:()=>true,
        async request(action,values){
          try{return (await call(c,'Pick',{command:{action,...values}})).picker}
          catch(e){return {error:e.safe||'请重新选择本批台账。'}}
        },
        message:status,onRead(){
          c.unmount?.();c.unmount=null;c.content.replaceChildren();
          status('正在匹配款号','正在核对飞书台账的子表、编号和来源。');poll();
        }
      });
    }
    function paint(r){
      if(active!==c)return;
      const s=r.cloud;
      c.token=s.token;
      if(s.state==='ready'){
        destroy();preview(r.preview);return;
      }
      if(s.state==='error')return failure(s.hint);
      if(s.state==='more'){
        status('需要补充飞书只读权限',s.hint);
        c.content.replaceChildren(box('pButtons',btn('在飞书补充只读授权',more,'designCloudRenew',true),link('返回本批',back)));return;
      }
      if(s.state==='picking')return picker(s);
      if(s.state==='grant'){
        status('请在飞书确认授权','授权后会自动回到这里选表。已有的设计批次和进度都会保留。');
        if(s.link&&!c.content.querySelector('a')){
          const a=el('a','没有看到授权窗口？打开飞书官方授权页 ↗','pLink');
          a.href=s.link;a.target='_blank';a.rel='noreferrer noopener';c.content.replaceChildren(a);
        }
      }
      if(s.state==='reading'){
        const p=s.progress;
        status(p?.pictures?'正在同步候选款图':'正在匹配款号',p?.pictures?'正在核对第 '+p.pictures+' 张候选图。':
          p?.sheet?'正在读取第 '+p.sheet+' / '+p.total+' 张子表，已读取 '+p.rows+' 行。':'正在核对飞书台账和原批次。');
      }
      poll();
    }
    draw();
    call(c,'Start').then(paint).catch(e=>failure(e.safe));
  }
  function start(){
    destroy();msg();active={queue:Promise.resolve()};mount(active);
  }
  return {start,destroy};
};
