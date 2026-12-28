// 两个离线页面在构建时共用同一套页首，运行时不读取外部样式或脚本。
export function masthead(page){
  const studio=page==='studio'||page==='standalone';
  const links=[['清洗工作台','工作台.html'],['部门清单','index.html']].map(([name,file],i)=>
    (studio?i===0:i===1)?`<b aria-current="page">${name}</b>`:page==='standalone'?
      `<button type="button" data-do="departmentSheets" aria-haspopup="dialog">${name}</button>`:
      `<a href="./${file}" ${studio?'target="_blank" rel="noopener" id="guide"':''}>${name}${studio?'<span aria-hidden="true"> ↗</span>':''}</a>`).join('');
  const actions=studio?`<button type="button" data-do="resources" aria-haspopup="dialog">模板与练习</button>
    <button type="button" data-do="libEntry" id="openShelf" aria-haspopup="dialog">款式库</button>
    <button type="button" data-do="help" aria-haspopup="dialog">帮助</button>
    <button type="button" id="clear" data-do="clear" hidden>清空批次</button>`:
    `<a href="./数据准备/服装企业取数清单.xlsx" download>下载总清单 ↓</a><a href="./数据准备/使用说明.md">使用说明</a>`;
  return `<div class="gxNotice">资料仅在本机处理<span aria-hidden="true">·</span>无需上传或登录</div>
<header class="gxHeader"${studio?' inert':''}><div class="gxMast">
  <nav class="gxPages" aria-label="工作区">${links}</nav>
  <div class="gxMark" aria-label="OpenFuZhuang · 灵策 Galaxy">OpenFuZhuang</div>
  <div class="gxActions">${actions}</div>
</div></header>`;
}
