'use strict';
// 工作台、累计款式库和助手导出的离线页使用同一个视图。原表只写 textContent。
function journeyCss(){
  return [
    '.ofj{--ink:#20221f;--muted:#62685f;--line:#dde0d8;--tint:#f4f5f1;color:var(--ink);font:14px/1.65 system-ui,"Microsoft YaHei",sans-serif;text-align:left;min-width:0;overflow-wrap:anywhere}',
    '.ofj [hidden]{display:none!important}.ofj time{display:block}.ofj *{box-sizing:border-box}.ofj p,.ofj h3,.ofj h4,.ofj ul{margin:0}.ofj small,.ofj .sub{font-size:13px;color:var(--muted)}',
    '.ofj .modes{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,225px),1fr));gap:12px;padding:12px 0}.ofj .mode{padding:14px;background:var(--tint)}',
    '.ofj summary{cursor:pointer;font-weight:600;line-height:1.6}.ofj .mode b{display:block;margin-bottom:4px}',
    '.ofj .nav,.ofj .bar,.ofj .chips,.ofj .pager{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.ofj .nav{padding:16px 0 10px;border-bottom:1px solid var(--line)}',
    '.ofj .bar{margin:12px 0;align-items:end}.ofj label{display:grid;flex:1 1 140px;min-width:0;gap:4px;font-size:13px;color:var(--muted)}',
    '.ofj button,.ofj input,.ofj select{appearance:auto;border:1px solid var(--line);color:var(--ink);background:#fff;border-radius:5px;padding:8px 12px;font:inherit;line-height:1.5;margin:0;min-height:38px;max-width:100%;min-width:0}',
    '.ofj button{cursor:pointer}.ofj button:hover,.ofj button:focus-visible,.ofj input:focus-visible,.ofj select:focus-visible{border-color:#2a3e36;outline:2px solid #92ae9c;outline-offset:1px}',
    '.ofj button[aria-pressed=true]{color:#fff;background:var(--ink);border-color:var(--ink)}.ofj button:disabled{opacity:.5;cursor:default}',
    '.ofj .facts{display:flex;flex-wrap:wrap;gap:8px 20px;padding:14px 0 8px}.ofj .facts span{font-size:14px}.ofj .facts b{font-size:21px;font-weight:550;margin-right:4px;font-variant-numeric:tabular-nums}',
    '.ofj .record{display:grid;grid-template-columns:minmax(112px,156px) minmax(0,1fr);gap:12px;border-top:1px solid var(--line);padding:18px 0}.ofj .list{margin-top:14px}',
    '.ofj .flag{display:inline-block;font-size:13px;font-weight:550;padding:2px 9px;background:var(--tint);border-radius:3px;color:#324739}.ofj .caution{color:#794225;background:#fcf1e4}',
    '.ofj .record h4{font-size:16px;font-weight:600;line-height:1.55}.ofj .quote{font-size:16px;margin:8px 0;white-space:pre-wrap;color:#283b31}',
    '.ofj .parts{display:flex;flex-wrap:wrap;gap:5px 16px;margin:8px 0}.ofj .parts span{max-width:100%}.ofj .parts small{margin-right:5px}',
    '.ofj .origin{font:12px/1.65 ui-monospace,monospace;color:#495b4d;padding:0;background:transparent;min-height:25px;border:0;text-decoration:underline;text-underline-offset:3px}',
    '.ofj .pager{justify-content:space-between;padding:12px 0;border-top:1px solid var(--line)}.ofj .sub{margin-top:5px}.ofj .empty{padding:24px 0;color:var(--muted)}',
    '@media(max-width:620px){.ofj .record{grid-template-columns:1fr;gap:6px}.ofj .record time{display:inline;margin-left:10px}.ofj .bar label{flex:1 1 120px}.ofj .nav button{flex:1 0 auto;padding:8px}.ofj .facts{gap:6px 12px}}'
  ].join('\n');
}
function renderJourney(host,data,options={}){
  host.replaceChildren();
  const el=(parent,tag,text,cls)=>{
    const e=document.createElement(tag);
    if(text!=null)e.textContent=text;
    if(cls)e.className=cls;
    parent.append(e);return e;
  };
  const btn=(parent,text,action,cls)=>{
    const b=el(parent,'button',text,cls);b.type='button';b.addEventListener('click',action);return b;
  };
  const wrap=el(host,'div',null,'ofj');
  const {timeline,delivery,modes}=data;
  const fmt=n=>n.toLocaleString('zh-CN');
  const showModes=()=>{
    if(!modes.length)return;
    const box=el(wrap,'details');box.open=!timeline.length;
    el(box,'summary','本批涉及　'+modes.map(x=>x.title).join(' / '));
    el(box,'p','根据可用表和明确的原表字段提示，当前批次可包含多种业务。没有出现的环节无需补填。','sub');
    const panel=el(box,'div',null,'modes');
    for(const mode of modes){
      const card=el(panel,'div',null,'mode');
      el(card,'b',mode.title);
      el(card,'p',mode.tip);
      el(card,'p',mode.signals.join('、')+'　'+mode.tables.join(' · '),'sub');
    }
  };
  showModes();
  if(!timeline.length){el(wrap,'p','本批只有汇总或基础资料，暂时没有可追溯到款式的业务历程。','empty');return}
  const tabs=[['all','款式历程']];
  if(data.decisions)tabs.push(['review','评审与取舍']);
  if(delivery.length)tabs.push(['plan','交期核对']);
  const nav=el(wrap,'div',null,'nav');
  const filters=el(wrap,'div',null,'bar');
  const field=(box,title,tag='input')=>{
    const label=el(box,'label',title);
    return el(label,tag);
  };
  const query=field(filters,'完整款号、开发号或 SKU');
  query.type='search';query.placeholder='留空看全部';query.value=options.style||'';
  const word=field(filters,'找原话或业务关键词');
  word.type='search';word.placeholder='如 立领、等布';
  const stage=field(filters,'环节','select');
  const more=el(wrap,'details');
  el(more,'summary','系列、波段、评审阶段与时间');
  const extra=el(more,'div',null,'bar');
  const notes=el(wrap,'div');notes.setAttribute('aria-live','polite');
  const list=el(wrap,'div',null,'list'),pager=el(wrap,'div',null,'pager');
  const allChoices=['系列','季节','波段','穿着场景','评审阶段','评审岗位','颜色','渠道','归类'];
  const textSet=(events,k)=>[...new Set(events.map(o=>k==='归类'?o.归类:o.原表[k]).filter(Boolean))].sort();
  const controls=new Map();
  const option=(p,title,value)=>{const o=el(p,'option',title);o.value=value};
  for(const k of allChoices){
    const values=textSet(timeline,k);
    if(!values.length)continue;
    const control=field(extra,k==='归类'?'原表原因分类':k,values.length>150?'input':'select');
    if(values.length<=150){
      option(control,'全部','');
      for(const v of values)option(control,v,v);
    }else control.placeholder='输入完整'+k;
    controls.set(k,control);
  }
  const from=field(extra,'起始日期'),to=field(extra,'截止日期');from.type=to.type='date';
  el(more,'small','日期按原表事件时间筛选。缺日期的记录在限定日期时不参与，首诺日和预计日不当作改期时间。');
  let tab=options.tab||'all',page=0,selection=[],timer=0;
  const size=24;
  const buttons=new Map(tabs.map(([id,title])=>[id,btn(nav,title,()=>changeTab(id))]));
  const reference=(where,ref)=>{
    if(!ref)return;
    if(options.openSource)btn(where,ref,()=>options.openSource(ref),'origin');
    else el(where,'small',ref);
  };
  function part(where,k,v){
    const item=el(where,'span');el(item,'small',k);el(item,'span',v??'未确认');
  }
  function eventCard(row){
    const v=row.原表,box=el(list,'article',null,'record'),side=el(box,'div');
    el(side,'span',row.环节,'flag');
    el(side,'time',row.日期||'时间未提供','sub').title=row.日期字段||'';
    const main=el(box,'div');
    const title=el(main,'div',null,'chips');
    const identity=[row.款号||'',row.开发号?'开发号 '+row.开发号:''].filter(Boolean).join(' / ');
    el(title,'h4',identity||(row.未配原款号?'原款号 '+row.未配原款号:'原表记录'));
    if(!row.款号)el(title,'span',row.开发号?'开发记录 · 未关联':'未配款','flag caution');
    const context=[v.评审阶段,v.评审岗位,v.版次,v.打样阶段,v.颜色,v.样衣尺码].filter(Boolean);
    if(context.length)el(title,'span',context.join(' · '),'sub');
    const outcome=v.结果||v.样板状态;
    if(outcome)el(title,'span',outcome,'flag'+(/未|暂缓|不通过|改后/.test(outcome)?' caution':''));
    if(v.原因||v.修订原因||row.路径)el(main,'p',v.原因||v.修订原因||'原因未说明','quote');
    if(row.原结果)el(main,'small','原表结论　'+row.原结果);
    const parts=el(main,'div',null,'parts');
    for(const [k,val] of Object.entries(v)){
      if(['原因','结果','修订原因','样板状态','评审阶段','评审岗位','版次','打样阶段','颜色','样衣尺码'].includes(k))continue;
      part(parts,k,val);
    }
    if(row.统计范围)el(main,'p',row.统计范围,'sub');
    if(row.线索?.length)el(main,'p','原话中的关键词线索　'+row.线索.join('、')+'（未确认）','sub');
    if(row.表==='T01'&&!v.放行范围)el(main,'p','放行范围未记录，不推到其他颜色、尺码或整批。','sub');
    const refs=el(main,'div',null,'chips');
    el(refs,'small',row.表+' · 来源');reference(refs,row.证据);
    if(row.配款){el(refs,'small',row.配款.依据);reference(refs,row.配款.对照)}
    if(row.款号&&tab==='review')btn(refs,'查看该款后续',()=>{
      reset();query.value=row.款号;changeTab('all');nav.scrollIntoView({block:'start'});
    },'origin');
  }
  const eventById=new Map(timeline.map(e=>[e.证据,e]));
  function deliveryCard(row){
    const box=el(list,'article',null,'record');
    const side=el(box,'div');el(side,'b',row.款号||'未配款');el(side,'p',row.SKU编码,'sub');
    const main=el(box,'div');
    el(main,'h4',row.采购单号+'　行 '+row.行号+' / '+row.交付批+'　'+row.交付节点);
    const parts=el(main,'div',null,'parts');
    part(parts,'原订量',row.订量==null?null:row.订量+row.单位);
    part(parts,'约定交付点',row.交付点代号);part(parts,'实到',row.实到点代号?.join('、'));
    part(parts,'实际加工厂',row.实际加工厂代号);part(parts,'跟单核对',row.交付点提示);
    part(parts,'首诺',row.首诺日);part(parts,'当前预计',row.当前预计日);
    if(row.首诺日)part(parts,'本批首诺日内合格',row.本批首诺日内合格量==null?null:row.本批首诺日内合格量+row.单位);
    if(row.已核部分合格量!=null)part(parts,'已核部分合格',row.已核部分合格量+row.单位);
    if(row.待核证据?.length)part(parts,'待核证据',row.待核证据.join('、'));
    if(row.计入当前订量!=null)part(parts,'计入当前订量',row.计入当前订量+row.单位);
    part(parts,'本批合格',row.本批合格量==null?null:row.本批合格量+row.单位);
    if(row.末次合格记录时间)part(parts,'末次合格记录',row.末次合格记录时间);
    el(main,'p',row.判定+'。'+row.验收说明+'。','sub');
    const refs=[...row.变更及原单证据,...row.收退证据];
    const d=el(main,'details');
    el(d,'summary','查看原单、变更及收退　'+fmt(refs.length)+' 条');
    d.addEventListener('toggle',()=>{
      if(!d.open||d.childElementCount>1)return;
      let i=0;
      const add=()=>{
        for(let n=0;n<30&&i<refs.length;i++,n++){
          const e=eventById.get(refs[i]);if(!e)continue;
          const line=el(d,'div',null,'parts');reference(line,e.证据);
          if(e.日期)part(line,e.日期字段,e.日期);
          for(const k of ['交期修订编号','修订序号','预计日','修订原因','采购状态','交付点代号','实到点代号','实际加工厂代号','收退单号','动作','数量','合格量'])
            if(e.原表[k])part(line,k,e.原表[k]);
        }
        if(i<refs.length){const next=btn(d,'继续查看',()=>{next.remove();add()})}
      };add();
    });
  }
  function draw(){
    list.replaceChildren();pager.replaceChildren();
    const items=selection.slice(page*size,(page+1)*size);
    if(!items.length)el(list,'div','没有符合条件的记录。可清空条件，查看未填日期或未分类的原表记录。','empty');
    for(const item of items)tab==='plan'?deliveryCard(item):eventCard(item);
    if(selection.length<=size)return;
    const move=n=>{page+=n;draw();notes.scrollIntoView({block:'start'})};
    btn(pager,'上一页',()=>move(-1)).disabled=!page;
    el(pager,'small','第 '+(page+1)+' / '+Math.ceil(selection.length/size)+' 页');
    btn(pager,'下一页',()=>move(1)).disabled=(page+1)*size>=selection.length;
  }
  const norm=s=>String(s??'').normalize('NFKC').toLowerCase().trim();
  const byId=(needle,list)=>!needle||list.some(x=>x!=null&&norm(x)===needle);
  const match=(needle,list)=>!needle||list.some(x=>x!=null&&norm(x).includes(needle));
  function refresh(){
    clearTimeout(timer);page=0;
    const q=norm(query.value),wordQ=norm(word.value);
    const active=[...controls].filter(([,c])=>c.value.trim()!=='');
    const review=tab==='review';
    selection=tab==='plan'?delivery.filter(r=>byId(q,[r.款号,r.SKU编码,r.采购单号,r.交付批])&&
      (!wordQ||match(wordQ,[r.判定,r.供方代号,r.交付节点])||r.变更及原单证据.some(id=>match(wordQ,[eventById.get(id)?.原表.修订原因])))):
      timeline.filter(r=>{
        if(review&&!r.路径||stage.value&&r.环节!==stage.value)return false;
        if(from.value||to.value){
          const day=r.日期?.slice(0,10);
          if(!day||from.value&&day<from.value||to.value&&day>to.value)return false;
        }
        for(const [k,ctrl] of active)if((k==='归类'?r.归类:r.原表[k])!==ctrl.value.trim())return false;
        return byId(q,[r.款号,r.开发号,r.未配原款号,r.原表.SKU编码,r.原表.样衣号,r.原表.采购单号])&&
          (!wordQ||match(wordQ,[r.环节,r.表,r.证据,r.原结果,...Object.values(r.原表)]));
      });
    notes.replaceChildren();
    const facts=el(notes,'div',null,'facts');
    const metric=(n,t)=>{const f=el(facts,'span');el(f,'b',fmt(n));f.append(t)};
    if(review){
      const paths=new Map();
      let absent=0,commerce=0;
      for(const event of selection){
        if(event.表==='M04'){commerce++;continue}
        if(!event.原表.原因)absent++;
        const k=event.路径,value=event.原表.结果;
        const bit=value==='通过'?1:value==='不通过'?2:0;
        paths.set(k,(paths.get(k)||0)|bit);
      }
      const count=code=>[...paths.values()].filter(v=>v===code).length;
      metric(selection.length-commerce,'条评审');metric(paths.size,'条开发路径');
      if(count(1))metric(count(1),'有通过、无否决');if(count(2))metric(count(2),'有否决、无通过');
      if(count(3))metric(count(3),'结论并存');if(count(0))metric(count(0),'暂缓或改稿');if(absent)metric(absent,'条缺原话');
      if(commerce)metric(commerce,'条商品决定');
      el(notes,'p','按开发号归组，缺号时按已配款号，仍未配时单列。多人多版意见保留，商品决定另列。结论并存包含改版前后变化。','sub');
      el(notes,'p','请在相同系列、场景和阶段内查找相反案例。过稿不代表认可某个细节，未下单也不能视为审美否决。','sub');
    }else{
      metric(selection.length,tab==='plan'?'个交付节点':'条事件');
      metric(new Set(selection.map(r=>r.款号).filter(Boolean)).size,'个已配款号');
      if(tab==='all'){
        metric(selection.filter(r=>!r.款号).length,'条未配款');
        el(notes,'p','按原表时间排列，同刻不分先后，缺时间单列。汇总和明细、不同观察日、门店净售与销退均不叠加。','sub');
      }else el(notes,'p','一行展示一个采购行、交付批和节点。只按原修订序号或可区分的时间判断，不取最大预计日。节点间不能叠加订量。','sub');
    }
    draw();
  }
  function changeTab(next){
    tab=buttons.has(next)?next:'all';
    for(const [id,b] of buttons)b.setAttribute('aria-pressed',String(tab===id));
    more.hidden=tab==='plan';stage.parentElement.hidden=more.hidden;
    query.parentElement.firstChild.textContent=more.hidden?'完整款号、SKU 或采购单':'完整款号、开发号或 SKU';
    stage.replaceChildren();option(stage,'全部','');
    for(const s of new Set(timeline.filter(r=>tab!=='review'||r.路径).map(r=>r.环节)))option(stage,s,s);
    refresh();
  }
  function reset(){
    for(const input of [query,word,stage,from,to,...controls.values()])input.value='';
  }
  btn(filters,'清空条件',()=>{
    reset();refresh();query.focus();
  });
  wrap.addEventListener('input',()=>{clearTimeout(timer);timer=setTimeout(refresh,160)});
  // 搜索框失焦时重画列表会在按下与松开之间移除刚点的按钮。
  wrap.addEventListener('change',e=>{if(e.target.matches('select,input[type=date]'))refresh()});
  changeTab(tab);
}
function journeyPage(report){
  const safe=JSON.stringify(report).replace(/</g,'\\u003c').replace(/>/g,'\\u003e').replace(/&/g,'\\u0026');
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">'+
    '<title>款式复盘 · OpenFuZhuang</title><style>body{font:15px/1.7 system-ui,"Microsoft YaHei",sans-serif;color:#20221f;margin:0 auto;padding:4vw;max-width:1040px}header{border-bottom:2px solid;margin-bottom:20px;padding-bottom:20px}header b{font-size:12px;letter-spacing:.13em}h1{margin:7px 0;font-size:32px}header small{color:#5d625a}time{display:block}'+journeyCss()+'</style>'+
    '<header><b>OpenFuZhuang　/　款式档案</b><h1>款式复盘</h1><small>仅供本机授权人员核对，含原表业务内容。证据编号对应交付包内的记录，请勿上传或直接发送给外部模型。</small></header>'+
    '<main id="history"></main><script type="application/json" id="records">'+safe+'<'+'/script>'+
    '<script>('+renderJourney.toString()+')(document.getElementById("history"),JSON.parse(document.getElementById("records").textContent));<'+'/script></html>\n';
}
if(typeof module!=='undefined')module.exports={renderJourney,journeyCss,journeyPage};
