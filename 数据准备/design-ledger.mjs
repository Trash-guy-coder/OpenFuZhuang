// 经办人主动选择的对照只在这次预览中使用。根据原始键重新找证据，页面不能写入款号或行号。
import {studio as st,fflate} from '../工作台/node.mjs';
import {createReviewWorkbook} from '../工作台/xlsx-output.js';
import {digest} from './office-values.mjs';
import {check,IntakeError} from './transport.mjs';
import {key} from './prep-model.mjs';
import {designColumns,designRows,hasCodes} from './design-model.mjs';
import {designerField,foldDesign} from './design-fields.mjs';
import {workbookBlob,designHint,workbookPictures} from './local-workbook.mjs';
import {dayOf,platformKey,skuConflict,conflict} from './design-identifiers.mjs';

const invalid='没有找到可用对照。请选含款号或开发号，以及 SKU、记录编号、原行依据等对应字段的台账。';
const wrong='这张编号核对表与当前批次不一致。请使用本批原文件或重新下载待核行。';
const ownerUnknown='没有可靠的编号依据，保留待核';
const text=v=>String(v??'').trim();
const checkedInt=v=>/^[1-9]\d{0,6}$/.test(text(v))?Number(v):0;
const forbidden=/手机号|手机号码|^手机$|联系方式|电话|身份证|收件人|收货人|姓名|银行|工资|邮箱|密码|口令|密钥|验证码|授权码|订单号|客户|会员|工号|买家|token|secret|cookie|password|email|phone|mobile|authorization|apikey/i;
const token=(job,r)=>'OFZ16.'+job.id+'.'+digest(JSON.stringify([job.id,r.ref,r.keys?.record,r.keys?.assetLines,r.originalDev,r.originalStyle])).slice(0,24);
const numberOf=r=>r.keys?.order||r.row;
const rowNumber=r=>r.keys?.order?'读取序号 '+r.keys.order:'原行 '+r.row;
const tag=(type,value)=>value?type+'|'+value:'';
const byName=r=>r.meta.name&&r.meta.category?JSON.stringify([r.meta.name,r.meta.category]):'';
const at=(r,s)=>!!(s.from&&r.day&&s.from<=r.day&&(!s.to||r.day<s.to));
const newKey=({style,dev})=>style?'style:'+style:dev?'dev:'+dev:'';
const optionText=(s,d)=>s?'款号 '+s:d?'开发号 '+d:'';
const fieldsOf=r=>({sheet:r.sheet,where:rowNumber(r),ref:r.ref,name:r.meta.name||'',category:r.meta.category||'',color:r.meta.color||'',
  sku:r.keys?.sku||'',assetLines:r.keys?.assetLines||[],tagLines:r.keys?.tagLines||[],linkLines:r.keys?.linkLines||[],from:optionText(r.originalStyle,r.originalDev),current:optionText(r.style,r.dev)});
const baseFields=['工作表序号','读取序号','原行','附件页行号','款名','品类','颜色','SKU','原开发号','核对原因'];
function visibleValues(r){
  return [r.sheet,r.keys?.order||'',r.row,(r.keys?.assetLines||[]).join('、'),r.meta.name||'',r.meta.category||'',
    r.meta.color||'',r.keys?.sku||'',r.originalDev||'',r.reason];
}
export function reviewBook(j){
  const {sheet,finish}=createReviewWorkbook(fflate);
  const pending=j.data.rows.filter(r=>r.reason);
  check(pending.length,'没有需要补编号的行。');
  sheet('编号核对',[[...baseFields,'正式款号','开发号','凭证位置','核对标识'],
    ...pending.map(r=>[...visibleValues(r),'','','',token(j,r)])],[14,14,12,17,28,18,15,20,20,36,21,21,36,16]);
  sheet('填写说明',[['核对规则'],['只填正式款号或开发号，并填写可回查的凭证位置。如有同品牌台账，直接导入台账即可。'],
    ['同款多色保留每一行。同一正式款号会自动合并。开发号按独立编号保存。'],
    ['不确定时留空。请整行排序，保留本批核对标识。不要填写链接、联系方式或账号。']],[112]);
  return Buffer.from(finish());
}
export function traceView(d){
  return {mapping:d.mapping||[],rows:d.rows.map(r=>({...fieldsOf(r),why:r.reason||r.warning||'',
    basis:r.basis||(r.reason?'待核':r.style?'原表款号':'原表开发号'),via:r.via||'',
    pending:!!r.reason,blocked:!!r.blocked,manual:!!r.manual,auto:!r.manual&&!!(r.mapped||r.via)}))};
}
function forLedger(part,online=false){
  const options=[];
  for(let h=0;h<Math.min(part.data.length-1,online?1:12);h++){
    const titles=part.data[h].c,cols=designColumns(titles);
    if(!hasCodes(cols))continue;
    check(!titles.some(s=>!designerField(s)&&forbidden.test(foldDesign(s))),'台账含有人员、订单或登录相关列。请只选款式编号对照。');
    check(Object.values(cols.keys).every(v=>v.length<=1)&&cols.styles.length<=1&&cols.devs.length<=1,
      '对照表中有多列同类编号。请只保留一列正式款号和一列开发号，并检查对照字段。');
    options.push({h,cols});
  }
  check(options.length<=1,'对照表有多行编号表头。请只保留一行。');
  return options[0];
}
function registerBrand(domain,source){
  for(const k of ['brand','brandCode'])for(const v of source[k]){
    check(!domain[k]||domain[k]===v,'台账与原表品牌不一致或台账含有多个品牌，未应用任何编号。');
    domain[k]=v;
  }
}
function referenceMap(job){
  const pos=new Map(),tokens=new Map(),attachments=new Map();
  for(const r of job.data.rows){
    pos.set(r.sheet+':'+numberOf(r),r);
    tokens.set(token(job,r),r);
    for(const a of r.keys?.assetLines||[])attachments.set(a,r);
  }
  return {pos,tokens,attachments};
}
function pointedRow(refs,cols,c,r){
  const raw=k=>c[cols.keys[k][0]],get=k=>checkedInt(raw(k));
  const sheet=get('sheet'),order=get('order'),row=get('originalRow'),line=get('assetLine');
  if(cols.keys.ref.length){
    const target=refs.tokens.get(text(raw('ref')));
    check(target&&sheet===target.sheet&&order===(target.keys?.order||0)&&row===target.row&&
      text(raw('assetLine'))===(target.keys?.assetLines||[]).join('、')&&
      (target.meta.name||'')===(r.meta.name||'')&&(target.meta.category||'')===(r.meta.category||'')&&
      (target.meta.color||'')===(r.meta.color||'')&&(target.keys?.sku||'')===(r.keys?.sku||''),wrong);
    return {target,bound:true};
  }
  // 兼容旧式核对底稿。位置只做候选，不能因顺序相同就关联另一个批次。
  if(!cols.keys.personEvidence.length||!(sheet&&(row||order)||line))return;
  const target=sheet&&(row||order)?refs.pos.get(sheet+':'+(order||row)):refs.attachments.get(line);
  check(target&&(!sheet||target.sheet===sheet)&&(!row||row===target.row)&&(!order||target.keys?.order===order)&&
    (!line||refs.attachments.get(line)===target)&&(!get('basicLine')||target.row===get('basicLine'))&&
    (!get('issueLine')||target.keys?.issueLines?.includes(get('issueLine'))),wrong);
  return {target,bound:false};
}
function add(index,k,v,hit){
  if(!v)return;
  const token=tag(k,v);
  let list=index.get(token);
  if(!list){list=[];index.set(token,list)}
  if(list.length<201)list.push(hit);
}
function record(index,hit,point){
  const {row:r}=hit,k=r.keys;
  if(point){
    add(index,'ref',point.target.ref,{...hit,bound:point.bound});return;
  }
  if(r.dev&&(r.style||r.invalid||k.inactive||k.confirmed)||k.transferDev)add(index,'dev',k.transferDev||r.dev,hit);
  add(index,'sku',k.sku,hit);
  add(index,'rec',k.record,hit);
  add(index,'intrinsic',hit.intrinsic,hit);
  add(index,'linked',hit.sourceRecord,hit);
  add(index,'product',platformKey(k),hit);
  for(const hash of k.hashes||[])add(index,'asset',hash,hit);
  add(index,'name',byName(r),hit);
  add(index,'article',k.article,hit);
  if(r.style)add(index,'article',r.style,hit);
}
async function parseLedger(j,ext,bytes){
  const blob=workbookBlob(ext,bytes,true);
  check(blob,designHint);
  let parts;
  try{parts=await st.loadBatch([{name:'编号对照.'+ext,blob}])}
  catch{throw new IntakeError('这份台账无法读取。请换用 XLSX、XLS、CSV 或 TSV 文件。')}
  return indexLedger(j,parts,parts[0].hash);
}
export const cloudLocator=(sheet,n)=>'飞书台账表'+sheet+' · 读取序号 '+n;
function indexLedger(j,parts,stamp,online=false){
  const refs=referenceMap(j),domain={...j.data.scope},index=new Map();
  const today=j.receipt?.day||dayOf(),illustrated=[];
  let read=0,skipped=0,sheets=0,sameBrand=true,boundOnly=true;
  for(const part of parts){
    const plan=forLedger(part,online);if(!plan)continue;
    const {h,cols}=plan,source=designRows(part,h,{day:today,ledger:true});
    if(!online&&part.pics?.length)illustrated.push({part,plan:{header:h}});
    registerBrand(domain,source.brands);sheets++;
    if(!['brand','brandCode'].some(k=>j.data.scope?.[k]&&source.brands[k].has(j.data.scope[k])))sameBrand=false;
    for(const [i,r] of source.rows.entries()){
      const k=r.keys,c=part.data[h+i+1].c;
      if(!r.style&&!r.dev&&!r.invalid&&!k.inactive&&!k.transferDev){skipped++;continue}
      const point=pointedRow(refs,cols,c,r);
      if(!point?.bound)boundOnly=false;
      if(point){
        check(k.evidence,'按行核对时，请在已填编号的行保留可回查的凭证位置。');
        check(!r.invalid&&!k.inactive,'编号或凭证无效，请核对后再导入。');
      }
      const locator=online?cloudLocator(part.sheet,i+1):'台账表'+part.sheet+'第'+r.row+'行';
      const hit={row:r,style:r.style,dev:r.dev,locator,evidence:k.evidence||'',invalid:r.invalid||!r.style&&!r.dev};
      if(online&&part.scope&&part.records[i]){
        hit.intrinsic=part.scope+':'+part.records[i];
        hit.sourceRecord=part.sources?.[i];
        hit.position=digest(JSON.stringify([part.scope,part.records[i]]));
      }
      record(index,hit,point);read++;
    }
  }
  check(sheets&&read,skipped?'这张表还没有有效编号。可直接选择已有的同品牌款号台账。':invalid);
  return {index,stamp,sheets,read,skipped,domain,illustrated,sameBrand:sameBrand||boundOnly};
}

function suggest(index,r,recordCounts){
  const k=r.keys||{},hard=[],weak=[];
  let reason='',overlap=false;
  function collect(type,value,basis,force=false){
    if(!value)return;
    const group=index.get(tag(type,value));
    if(!group)return;
    if(type==='rec'&&recordCounts.get(value)!==1){reason='原表记录编号重复，请核对对应行';return}
    if(group.length>200){if(!force)reason='相同依据过多，无法唯一定位';return}
    for(const hit of group){
      const item=hit.row,link=item.keys;
      if(type==='product'&&!at(k,link))continue;
      const manual=!!(force||type==='ref'&&(!hit.bound||r.blocked)||type==='dev'&&!link.confirmed);
      const wrong=hit.invalid||link.invalid||(type!=='product'&&link.inactive)||
        ['intrinsic','linked','rec'].includes(type)&&k.sku&&link.sku&&k.sku!==link.sku||
        ['sku','intrinsic','linked','rec'].includes(type)&&skuConflict({color:r.meta.color,size:k.size},{color:item.meta.color,size:link.size})||
        type==='dev'&&link.unconfirmed||link.transferDev&&item.dev&&link.transferDev!==item.dev||
        r.dev&&item.dev&&r.dev!==item.dev||!hit.style&&r.dev&&r.dev!==hit.dev;
      if(wrong){if(!force)reason=conflict;else overlap=true;continue}
      if(!hit.style&&r.dev&&r.dev===hit.dev)continue;
      const proposal={...hit,basis,manual,kind:type};
      (manual?weak:hard).push(proposal);
    }
  }
  collect('ref',r.ref,'原行凭证');
  if(r.blocked){
    if(!weak.length&&!hard.length)return {reason:r.reason||conflict};
  }else{
    if(k.tableScope&&k.record){
      collect('intrinsic',k.tableScope+':'+k.record,'同一飞书子表的原记录');
      collect('linked',k.tableScope+':'+k.record,'台账关联原设计记录');
    }
    collect('rec',k.record,'记录编号一致');
    collect('dev',r.dev,'已确认转款');
    collect('sku',k.sku,'台账唯一 SKU');
    collect('product',platformKey(k),'同平台同店铺有效期对照');
    for(const hash of k.hashes||[])collect('asset',hash,'附件摘要一致',true);
    if(!hard.length&&!weak.length){
      collect('article',k.article,'货号线索',true);
      collect('name',byName(r),'同款名和品类线索',true);
    }
  }
  if(reason)return {reason};
  // 不把一对多的台账、同名异款或相互矛盾的编号证据变成自动确认。
  const found=[...hard,...weak];
  if(!found.length)return {reason:overlap?'线索不一致，请核对台账':r.reason||ownerUnknown};
  if(new Set(found.map(newKey)).size!==1||overlap)return {reason:'台账中存在多个或冲突的编号，请核实'};
  const hit=found[0];
  if(!hit.style&&!hit.dev)return {reason:ownerUnknown};
  const devs=new Set(found.map(v=>v.dev).filter(Boolean));
  // SKU、附件及名称等只绑定所指定的款，不顺带宣告一个开发号已转款。
  const dev=r.dev||(!hit.style||hit.kind==='ref'&&devs.size===1?hit.dev:'');
  if(hit.style&&r.dev&&hit.kind!=='ref'&&hit.kind!=='dev'&&!hit.row.keys.confirmed){
    hit.manual=true;hit.basis='开发号与款号关系待核';
  }
  if(hit.kind==='dev'&&hit.manual)hit.basis='开发转款待确认';
  if(hit.kind==='ref'&&!hit.bound)hit.basis='原行位置待确认';
  return {proposed:{style:hit.style,dev,basis:hit.basis,via:hit.locator,...(hit.position?{position:hit.position}:{}),evidence:hit.evidence,manual:hit.manual,kind:hit.kind}};
}
export async function previewLedger(j,ext,bytes,clock,signal){
  const ledger=await parseLedger(j,ext,bytes),plan=buildPreview(j,ledger,clock);
  if(ledger.illustrated.length&&plan.choices.size){
    const allowed=new Set([...plan.choices.values()].map(c=>c.via));
    const {photos,byRow,missing}=await workbookPictures(ledger.illustrated,(p,n)=>'台账表'+p.sheet+'第'+n+'行',signal,allowed);
    for(const c of plan.choices.values())if(byRow.has(c.via))c.pictures=[...byRow.get(c.via).values()];
    plan.photoBytes=photos;plan.view.localPhotos={pictures:photos.size,missing};
    plan.until=clock()+10*60*1000;
  }
  return plan;
}
export function previewCloudLedger(j,parts,stamp,clock){
  return buildPreview(j,indexLedger(j,parts,stamp,true),clock);
}
function buildPreview(j,ledger,clock){
  const rows=[],choices=new Map(),assigned=new Set(j.data.styles.filter(s=>s.task).map(s=>s.id));
  const effects=new Map(),recordCounts=new Map(),prior=new Map(),owners=new Map(j.data.people.map(p=>[p.id,p.name]));
  const established=new Map(j.data.styles.map(s=>[newKey(s),s]));
  for(const r of j.data.rows){
    if(r.keys?.record)recordCounts.set(r.keys.record,(recordCounts.get(r.keys.record)||0)+1);
    if(r.dev&&r.style){
      if(!prior.has(r.dev))prior.set(r.dev,new Set());
      prior.get(r.dev).add(r.style);
    }
  }
  let ready=0,checkable=0,blocked=0,unchanged=0,locked=0;
  for(const r of j.data.rows){
    if(!r.reason&&r.style){unchanged++;continue}
    const {reason,proposed:v}=suggest(ledger.index,r,recordCounts);
    if(!r.reason&&!v&&reason===ownerUnknown){unchanged++;continue}
    const base=fieldsOf(r);
    if(!v||assigned.has(r.item)){
      if(assigned.has(r.item))locked++;
      rows.push({...base,why:assigned.has(r.item)?'已分发，保持原任务编号':reason});
      blocked++;continue;
    }
    const existing=established.get(newKey(v)),codes=prior.get(v.dev);
    const conflictDev=v.style&&codes&&(codes.size!==1||!codes.has(v.style));
    const changingTeam=existing?.task&&existing.owner&&(r.warning||r.eligible===null||r.eligible&&owners.get(existing.owner)!==r.eligible);
    const changingTags=(existing?.task||existing?.source)&&(r.invalidTag||r.tag&&r.tag!==existing.labels.join('、'));
    if(conflictDev||changingTeam||changingTags){
      rows.push({...base,why:conflictDev?'本批开发号还关联了其他款号，请核对转款凭证':
        changingTeam?'与已派任务的设计人冲突，保留原任务':'与原任务标签冲突，保留已核内容'});
      blocked++;continue;
    }
    const choice=key();
    choices.set(choice,{ref:r.ref,...v});
    rows.push({...base,choice,to:optionText(v.style,v.dev),basis:v.basis,via:v.via,manual:v.manual});
    if(v.manual)checkable++;else ready++;
    if(v.dev&&v.style){
      if(!effects.has(v.dev))effects.set(v.dev,new Set());
      effects.get(v.dev).add(v.style);
    }
  }
  for(const row of rows){
    const opt=choices.get(row.choice);
    if(!opt||!opt.dev||!(effects.get(opt.dev)?.size>1))continue;
    choices.delete(row.choice);delete row.choice;
    row.why='同一开发号对应多个款号，请经理核对';blocked++;
    if(row.manual)checkable--;else ready--;
  }
  const id=key();
  return {job:j.id,rev:j.rev,id,until:clock()+10*60*1000,stamp:ledger.stamp,domain:ledger.domain,choices,
    view:{id,sheets:ledger.sheets,read:ledger.read,skipped:ledger.skipped,sameBrand:ledger.sameBrand,ready,checkable,blocked,unchanged,locked,rows}};
}
export function ledgerSelection(j,plan,o,clock){
  check(plan&&plan.job===j.id&&plan.rev===j.rev&&o.preview===plan.id&&clock()<plan.until&&o.confirm===true&&
    (plan.view.sameBrand||o.sameBrand===true),'核对已过期或品牌尚未核实，请重新选择同品牌台账。');
  check(Array.isArray(o.choices)&&o.choices.length<=plan.choices.size&&new Set(o.choices).size===o.choices.length,
    '只可选择本次预览中待核的行。');
  const selected=new Set(o.choices),picks=new Map();
  for(const choice of selected)check(plan.choices.get(choice)?.manual,'不能修改本次预览的对照内容。');
  for(const [id,entry] of plan.choices)if(!entry.manual||selected.has(id))picks.set(entry.ref,entry);
  check(picks.size,'没有已核对的编号。');
  return picks;
}
