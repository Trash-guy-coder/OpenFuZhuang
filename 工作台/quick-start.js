'use strict';
// 只省略明确无歧义的本批预览。文件仍走原来的读取、逐行校验、配款和分区导出流程。
function canPreviewDirectly(info, plans, tables, media, confirmedGoods=null) {
  if(!info.length||media.only||media.ignored)return false;
  return info.every(sheet=>{
    const p=plans[sheet.id],t=tables[p?.table];
    if(!p?.use||!t||t.zone!=='common'||t.basis||p.header!==0||sheet.choices[0]?.n!==1||
       sheet.rows<1||sheet.errors.length||sheet.scope||sheet.locked||sheet.derived||sheet.merges||
       sheet.skipped?.length||p.amb?.length||p.confirm||p.origin||p.insight?.length||p.aiUnavailable||
       Object.keys(p.fixed||{}).length)return false;
    if(sheet.labels.some((label,j)=>{
      if(label.trim()==='货号'&&t.id==='B02'&&p.map.款号===j&&confirmedGoods?.part===sheet.id&&confirmedGoods.index===j)return false;
      return !label||/^(货号|编号|编码|ID)$/i.test(label.trim());
    }))return false;
    // 仅处理可核实的来源列。不能因为模型能猜到某一列就忽略其他列。
    const known=new Set(Object.values(p.map));
    const pics=Object.keys(p.photos||{}).map(Number);
    if(sheet.pictures&&(!pics.length||!['B02','D05'].includes(t.id)||sheet.anchors.some(j=>!pics.includes(j))))return false;
    if(t.id==='D05'&&!pics.length&&!media.count)return false;
    for(const n of [...pics,...sheet.tagColumns.map(x=>x.i)]){
      if(known.has(n))return false;
      known.add(n);
    }
    return sheet.labels.length>0&&sheet.labels.every((_,j)=>known.has(j));
  });
}
function nextPreviewStep(r) {
  const photo=r.photos;
  // 每款「缺图」恰有一条占位。保留其明细供补图，只有额外的配图问题需要停下核对。
  const extraIssues=(photo?.issues?.length||0)>(photo?.stats?.missing||0);
  return r.stats.hold||r.stats.skip||!r.stats.ok||r.binding.unbound||extraIssues||
    photo?.stats?.review||photo?.stats?.unmatched||photo?.unassigned ? 3 : 4;
}
if(typeof module!=='undefined')module.exports={canPreviewDirectly,nextPreviewStep};
