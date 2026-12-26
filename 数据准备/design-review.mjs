import {check} from './transport.mjs';
import {makeDesignData,syncDesignCounts,identity} from './design-model.mjs';
import {designReport} from './design-fields.mjs';
import {checkReceipt} from './prep-model.mjs';
import {ledgerSelection} from './design-ledger.mjs';

const approved='对照会改变已经派出的任务或已核标签。已保留原分工，请核对对应原行。';
const split='同一开发号将被拆到不同款式。请先核实整组转款记录。';
function completeReceipt(j,cleared){
  const r=j.receipt,d=j.data;
  syncDesignCounts(r,d);
  // 原索引保持不变。只核销确实属于本次已定位款式的「附件缺少款号」，不豁免其他原因。
  if(cleared){check(r.issues>=cleared,'附件待核数量与原批次不一致。');r.issues-=cleared}
  if(r.report===designReport&&r.read===d.rows.length&&!r.skip&&d.rosterOnly!==false){
    const live=new Set(d.rows.filter(v=>v.item).map(v=>v.part));
    r.basic=d.rows.filter(v=>!live.has(v.part)).length;
    r.standard=r.read-r.basic;
    r.held=d.noCode-r.basic;
    r.target=r.ok=d.styles.length;
    r.dupe=r.standard-r.held-r.ok;
  }
  checkReceipt(r,r);
}
function ensureSameTask(a,b){
  if(!a.task&&!a.source)return;
  if(a.task){
    check(identity(a)===identity(b)&&(!a.owner||b.owner===a.owner),approved);
    // 已发任务上的名称和品类固定；新增颜色的原值仍保存在逐行标签。
    b.name=a.name;b.category=a.category;
  }
  check(!b.labels.length||a.labels.join()===b.labels.join()||a.importedLabels?.join()===b.labels.join(),approved);
  if(a.importedLabels)b.importedLabels=a.importedLabels;
  if(a.labels.length){
    check(!b.hasInvalid,approved);
    b.source=a.source;b.labels=[...a.labels];if(a.audit)b.audit=a.audit;
  }
  if(a.task){b.task=a.task;b.owner=a.owner;b.reason=a.reason}
  if(a.handoff)b.handoff=a.handoff;
}
// 先在本机重组，原任务的编号、归属、已核标签必须保持不变。发生冲突时整个确认不落盘。
export function applyLedger(j,plan,o,clock){
  const picks=ledgerSelection(j,plan,o,clock);
  const d=j.data,prior=new Map(d.rows.map(r=>[r.ref,r])),before=new Map(d.styles.map(s=>[s.id,s]));
  const people=new Map(d.people.map(p=>[p.id,p.name])),now=new Date(clock()).toISOString();
  let cleared=0,manual=0;
  const rows=d.rows.map(original=>{
    const row={...original,keys:{...original.keys}};
    const v=picks.get(row.ref),former=before.get(row.item);
    delete row.item;
    const chosen=row.eligible===undefined?people.get(former?.owner)||'':row.eligible;
    row.owner={invalid:chosen===null,names:chosen?[chosen]:[]};
    if(v){
      check((original.reason||!original.style)&&!former?.task,'原行已核对或已分发，请刷新进度。');
      const changed=!!row.reason;
      row.style=v.style;row.dev=v.dev;row.basis=v.basis;row.via=v.via;
      row.manual=!!v.manual;row.mapped=true;row.evidence=v.evidence;row.checkedAt=now;
      if(v.position)row.ledgerPosition=v.position;
      if(v.pictures?.length)row.ledgerPictures=v.pictures;
      row.ledger=plan.stamp;row.reason='';row.blocked=false;
      if(v.manual)manual++;
      if(changed&&row.keys.held){cleared+=row.keys.held;row.cleared=row.keys.held;row.keys.held=0}
    }
    return row;
  });
  const brands=Object.fromEntries(['brand','brandCode'].map(k=>[k,new Set(plan.domain[k]?[plan.domain[k]]:[])]));
  const next=makeDesignData([{rows,brands,hasOwner:d.hasOwner,hasTags:d.hasTags}],{resolved:true});
  next.version=d.version||0;next.mapping=d.mapping||[];next.rosterOnly=d.rosterOnly;
  if(d.corrections)next.corrections=d.corrections;
  if(d.localPhotos)next.localPhotos=d.localPhotos;
  next.histories=[...(d.histories||[]),{stamp:plan.stamp,at:now,matched:picks.size,manual,cleared}];
  const personMap=new Map(d.people.map(p=>[p.name,p.id])),ids=new Map();
  for(const p of next.people){const id=p.id;p.id=personMap.get(p.name)||id;ids.set(id,p.id)}
  for(const s of next.styles)if(s.owner)s.owner=ids.get(s.owner);
  const redirected=new Map(),linked=new Map(),items=new Map(next.styles.map(s=>[s.id,s]));
  for(const row of next.rows){
    const old=prior.get(row.ref),s=items.get(row.item);
    if(s&&row.invalidTag&&!old.item)s.hasInvalid=true;
    if(!old.item)continue;
    check(s&&(!redirected.has(old.item)||redirected.get(old.item)===s),split);
    redirected.set(old.item,s);
    if(!linked.has(s))linked.set(s,new Set());
    linked.get(s).add(old.item);
  }
  const renamed=new Map();
  for(const [s,old] of linked){
    const priorStyles=[...old].map(k=>before.get(k));
    // 只允许已明确转款的多条未分发记录归并，不合并两个正在处理的任务。
    check(priorStyles.length===1||priorStyles.every(a=>!a.task&&!a.source),approved);
    for(const a of priorStyles)ensureSameTask(a,s);
    const originalId=s.id;
    s.id=priorStyles.find(a=>identity(a)===identity(s))?.id||priorStyles[0].id;
    renamed.set(originalId,s.id);
  }
  for(const s of next.styles)delete s.hasInvalid;
  for(const row of next.rows)if(renamed.has(row.item))row.item=renamed.get(row.item);
  for(const t of j.tasks)check(next.styles.some(s=>s.task===t.id),approved);
  for(const p of d.people)if(!next.people.some(q=>q.id===p.id)&&j.tasks.some(t=>t.owner===p.id))next.people.push({...p,count:0});
  j.data=next;
  completeReceipt(j,cleared);
  return {applied:picks.size,manual,cleared};
}
