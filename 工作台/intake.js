'use strict';
// 输入层私有数据只留在 Worker 或 Node 当前进程。应用层只能看到通过选列与检查的值。
function makeIntake(db,kit,cat,deps,streams,xlsxReader){
  const {XLSX,sha,notify=()=>{}}=deps;
  const {limits,ext:kind,isPhoto,blobOf,archive}=streams;
  const {assert,plain,own,codeOk,safeLabel,unsafeValue,catalog}=cat;
  const fail=msg=>{throw new Error(msg)};
  const seq=n=>String(n).padStart(2,'0');
  // 隔离行没有可信明细。只重建本项目已定义的核对用语，不把上游任意文本带进报表和摘要。
  function reasonReader(spec){
    const known=new Set();
    const specific={D01:'评审词未登记',M01:'负库存待核',C03:'实退、实检和可复架量不符',
      S03:'单耗需单位及含损标记',P01:'商家编码为空，禁止猜配',L02:'过款结束应晚于开始'};
    if(specific[spec.id])known.add(specific[spec.id]);
    if(spec.id==='C02')known.add('答复尚未确认审核通过');
    if(spec.id==='B02')for(const reason of ['单列色码与原规格不符','含组合装、套件或赠品标记 · 需核实单品关系',
      '原规格中同一属性出现多个值','编号为空值标记、汇总字样或含不可见字符','明细列数与表头不符'])known.add(reason);
    if(spec.id==='D01'){
      known.add('通过和未过原因同时有值');known.add('评审结论与原因所在列不一致');
    }
    for(const name of spec.fields)for(const msg of ['须用原始编号','格式或精度不符','请核数值与单位'])known.add(name+msg);
    const required=[...spec.req];
    if(spec.either?.length)required.push(spec.either.join('或'));
    const duplicate='同一业务编号重复，请核对版本和统计口径';
    return value=>{
      if(typeof value!=='string'||value.length>1200)return [];
      if(value===duplicate)return [duplicate];
      const repeated=value.endsWith('，'+duplicate);
      const reasons=[];
      for(const issue of (repeated?value.slice(0,-duplicate.length-1):value).split('，')){
        if(known.has(issue))reasons.push(issue);
        else if(issue.startsWith('缺 ')){
          const keys=issue.slice(2).split('、');
          if(!keys.every(k=>required.includes(k)))return [];
          for(const key of keys)reasons.push('缺少'+key);
        }else return [];
      }
      if(repeated)reasons.push(duplicate);
      return [...new Set(reasons)];
    };
  }
  function timeText(cell,mode1904){
    const d=XLSX.SSF.parse_date_code(cell.v,{date1904:mode1904});
    if(!d||d.y<1900||d.y>9999||d.u>0.00001||!d.d)return {bad:'Excel 日期或时间精度异常'};
    const day=String(d.y)+'-'+seq(d.m)+'-'+seq(d.d);
    const format=String(cell.z||'').replace(/"[^"]*"/g,'');
    return day+((d.H||d.M||d.S||/[hs]/i.test(format))?' '+[d.H,d.M,d.S].map(seq).join(':'):'');
  }
  function cellValue(cell,mode1904) {
    if(!cell)return '';
    if(cell.f!=null||cell.F!=null)return {bad:'含公式，请在原表核实后粘贴为值'};
    if(cell.l)return {bad:'含链接，请改用内部代号'};
    if(cell.t==='e'||cell.t==='b')return {bad:'表格含错误值或布尔值'};
    if(cell.t==='n'&&cell.z&&XLSX.SSF.is_date(cell.z))return {date:timeText(cell,mode1904)};
    if(cell.t==='n'&&cell.z&&/[%％]/.test(cell.z))return {bad:'百分号格式，请核对实际单位',percent:cell.v};
    if(cell.t==='z'||cell.v==null)return '';
    return cell.v;
  }
  const layout=(typeof makeExportLayout==='function'?makeExportLayout:require('./department-exports.js').makeExportLayout)(cat);
  const readXlsx=xlsxReader(cat,deps,streams,cellValue);
  function excel(bytes,ext,cellLinks){
    assert(bytes[0]===208&&bytes[1]===207&&bytes[2]===17&&bytes[3]===224,'请用 WPS 另存为标准 XLSX，勿直接改后缀。');
    let wb;
    try{wb=XLSX.read(bytes,{type:'array',cellFormula:true,cellNF:true,cellText:false,cellHTML:false,cellDates:false,bookVBA:true,sheetStubs:true,cellStyles:!!cellLinks})}
    catch{fail('工作簿无法读取，可能已加密或格式有误。请用 WPS 另存一个无宏的数据表。')}
    assert(!wb.vbaraw,'请提供无宏工作簿。');
    const parts=[],skipped=[];
    let cells=0;
    assert(wb.SheetNames.length<=60,'工作表过多，请只保留需要的工作表。');
    wb.SheetNames.forEach((name,idx)=>{
      const ws=wb.Sheets[name];
      if(wb.Workbook?.Sheets?.[idx]?.Hidden){skipped.push('第 '+(idx+1)+' 张为隐藏表');return}
      if(!ws?.['!ref']){skipped.push('第 '+(idx+1)+' 张为空表');return}
      const range=XLSX.utils.decode_range(ws['!ref']);
      const w=range.e.c-range.s.c+1,h=range.e.r-range.s.r+1;
      cells+=w*h;
      assert(w<=limits.columns&&h<=limits.rows+12&&cells<=limits.cells,'工作簿超出可处理区域。请删除多余空行、空列或拆分后重试。');
      const data=[],mode=!!wb.Workbook?.WBProps?.date1904;
      for(let r=range.s.r;r<=range.e.r;r++){
        const c=[];
        for(let j=range.s.c;j<=range.e.c;j++){
          const cell=ws[XLSX.utils.encode_cell({r,c:j})],v=cellValue(cell,mode);
          if(cellLinks&&v?.bad&&!cell.F){
            if(cell.l?.Target&&cell.f==null)cellLinks.set(v,{target:cell.l.Target,display:cell.v});
            else if(!cell.l&&cell.f)cellLinks.set(v,{formula:cell.f});
          }
          c.push(v);
        }
        if(c.some(v=>v!==''))data.push({n:r+1,c});
      }
      if(data.length<2){skipped.push('第 '+(idx+1)+' 张没有明细');return}
      if(cellLinks)cellLinks.set(data,{hidden:(n,col)=>!!(ws['!rows']?.[n-1]?.hidden||ws['!cols']?.[col+range.s.c]?.hidden)});
      parts.push({data,encoding:'Excel',format:ext.toUpperCase(),sheet:idx+1,offset:range.s.c,
        sheetLabel:safeLabel(name)||'工作表 '+(idx+1),merges:ws['!merges']?.length||0,lastMergeRow:(ws['!merges']||[]).reduce((n,x)=>Math.max(n,x.e.r+1),0)});
    });
    assert(parts.length,'没有可读取的可见明细表，请检查筛选范围或表头。');
    return {parts,skipped};
  }
  const integer=n=>Number.isInteger(n)&&n>=0&&n<=limits.rows;
  function connector(bytes) {
    let z;
    try{z=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes).replace(/^\uFEFF/,''))}
    catch{fail('JSON 无法解析，请选取数后导出的核对.json。')}
    const arr=[];
    const toCells=(s,r)=>{
      assert(plain(r)&&Object.keys(r).every(k=>s.fields.includes(k)||['原结果','来源'].includes(k)),
        '上游列与标准不一致，未读取该批次。');
      return s.fields.map(k=>{
        const v=s.id==='D01'&&k==='结果'&&typeof r.原结果==='string'&&own(db.results,r.原结果)&&db.results[r.原结果]===r.结果?r.原结果:r[k];
        assert(v==null||typeof v==='string'||typeof v==='number','核对结果里包含无法识别的字段。');
        return v??'';
      });
    };
    function start(s,scope,source){
      assert(codeOk(scope),'上游缺少有效品牌批次代号。');
      const part={locked:s.id,upstream:{scope,source},encoding:'UTF-8',format:'JSON',
        data:[{n:0,c:s.fields}],sheetLabel:s.title,sheet:arr.length+1};
      arr.push(part);return part;
    }
    if(plain(z?.run)&&Array.isArray(z.rows)){
      const {run,rows,origin,held}=z;
      const t=own(catalog,run.report)?run.report:'';
      const channel=db.connectors.some(c=>c.id===run.source&&c.kind==='渠道');
      let s=catalog[channel&&own(catalog,run.source+'-'+t)?run.source+'-'+t:t];
      assert(!s?.localOnly,'此类资料请用本机原表，不能冒用在线取数结果。');
      assert(s&&db.connectors.some(c=>c.id===run.source)&&(!channel||s.source===run.source),'未知的上游报告或来源。');
      if(own(run,'extraFields')){
        const extras=run.extraFields;
        assert(s.zone==='common'&&['feishu','dingtalk','wecom'].includes(run.source)&&plain(extras)&&
          Object.keys(extras).every(k=>cat.tags.label(k)===k||s.id==='D01'&&cat.reasonLabel(k)===k),'附加列超出办公取数范围。');
        const labels=Object.keys(extras).filter(k=>cat.tags.label(k));
        for(const key of labels){
          const allowed=key==='款式角色'?cat.tags.roles:cat.tags.features;
          assert(rows.every(r=>typeof r?.[key]==='string'&&r[key].length<=80&&(!r[key]||
            r[key].split('、').every(x=>x==='未识别'||allowed.includes(x)))),'款式标签与标准不符，请回到取数环节核对。');
        }
        s={...s,fields:[...s.fields,...labels]};
      }
      assert(Array.isArray(held)&&Array.isArray(origin)&&origin.length===rows.length&&integer(run.read)&&run.read===rows.length+held.length&&run.kept===rows.length&&run.held===held.length,'上游行数不平，请回到取数工具核对。');
      const part=start(s,run.scope,run.source),numbers=new Set();
      if(run.productProof&&s.id==='B02')part.productProof=run.productProof;
      const position=p=>{
        const n=p?.序号;
        assert(integer(n)&&n>0&&n<=run.read&&!numbers.has(n),'上游记录序号缺失或重复。');
        numbers.add(n);
        return n;
      };
      rows.forEach((v,i)=>part.data.push({n:position(origin[i]),c:toCells(s,v)}));
      const reasons=reasonReader(s);
      for(const p of held)part.data.push({n:position(p),c:[],upstreamHold:true,reasons:reasons(p.原因)});
      part.data=[part.data[0],...part.data.slice(1).sort((a,b)=>a.n-b.n)];
    }else if(plain(z?.manifest?.stats)&&plain(z?.tables)){
      for(const id of ['B02','D01']){
        const s=catalog[id],st=z.manifest.stats[id],list=z.tables[id];
        assert(st&&[st.read,st.kept,st.duplicates,st.held].every(integer)&&Array.isArray(list)&&list.length===st.kept&&st.read===st.kept+st.held+st.duplicates,'双表报告行数不平。');
        if(!st.read)continue;
        const part=start(s,z.manifest.scope,'dual'),seen=new Set();
        for(const r of list){
          assert(Array.isArray(r.来源)&&r.来源.length,'双表报告缺少行定位。');
          for(const ref of r.来源){
            const n=ref.line;
            assert(Number.isInteger(n)&&n>=2&&n<=st.read+1&&!seen.has(n),'双表报告行定位不正确。');
            seen.add(n);part.data.push({n,c:toCells(s,r)});
          }
        }
        assert(seen.size===st.kept+st.duplicates,'双表报告重复数不平。');
        for(let i=2;i<=st.read+1;i++)if(!seen.has(i))part.data.push({n:i,c:[],upstreamHold:true});
        part.data=[part.data[0],...part.data.slice(1).sort((a,b)=>a.n-b.n)];
      }
    }else fail('只支持取数工具的核对.json 或款号与评审双表结果。请勿选择配置、凭据或完成.json。');
    return arr;
  }
  function taskSheets(parts,task,digest){
    assert(task.sha===digest,'结果工作簿与完成清单不符，请选回未经改动的部门批次。');
    const archive=task.kind==='archive',roster=task.report==='DStyle';
    const ordinary=id=>db.sources.some(s=>s.id===id)&&catalog[id].zone==='common';
    assert(archive||roster||ordinary(task.report),'受限资料按授权分区保管，不能导入普通款式库。');
    const proof=parts.filter(p=>p.sheetLabel==='交接凭据');
    let evidence=null;
    if(proof.length||task.handoff){
      const row=proof[0]?.data[1]?.c;
      assert(proof.length===1&&row?.[0]==='ofz-handoff/1','交接凭据缺失或版本不符，须重新整理原表。');
      evidence=JSON.parse(row[1]);
      const h=task.handoff;
      const allowed=['day','office','identity','source','task','report','batch','company','round','dispatch'];
      assert(evidence&&Object.keys(evidence).every(k=>allowed.includes(k))&&
        (!evidence.company||/^[a-f0-9]{24}$/.test(evidence.company)&&Number.isSafeInteger(evidence.round)&&
          evidence.round>0&&Number.isSafeInteger(evidence.dispatch)&&evidence.dispatch>0),'部门交接范围无法核对。');
      assert(evidence.day===task.day&&evidence.identity&&
        (archive&&evidence.office===true||!archive&&h&&evidence.task===h.task&&evidence.batch===h.batch&&
          [h.task,h.batch].every(x=>/^[a-f0-9]{24}$/.test(x))&&evidence.source===task.source&&evidence.report===task.report),
        '部门交接凭据与清单不一致，请重新选择完整批次。');
    }
    const found=[];
    for(const part of parts){
      const name=part.sheetLabel,headers=part.data[0].c;
      if(roster&&name==='款式清单'){
        assert(headers[0]==='款号'&&headers[4]==='款式标签'&&part.data.slice(1).every(r=>r.c[0]&&r.c[4]),
          '请先核实正式款号并完成打标，再选设计打标下已核对的清洗批次。');
        part.locked='D05';
      }else{
        if(!ordinary(name)||!archive&&name!==task.report)continue;
        assert(headers[0]==='证据'&&catalog[name].fields.every((k,i)=>headers[i+1]===k),'标准明细列已变，请选回本批结果。');
        part.locked=name;
      }
      part.handoff={kind:task.kind,sha:digest,evidence};
      found.push(part);
    }
    assert(found.length&&(archive||found.length===1),'未找到对应的普通业务明细，请核对表种及批次。');
    if(task.kind==='local'&&!roster)assert(found[0].data.length-1===task.rows,'可用行数与部门结果不一致。');
    return found;
  }
  // 桌面商品结果只回读经过校验的正式明细。核对页、图册与图片索引都不是另一份商品表。
  function productHandoff(part,proof,digest){
    const bad='商品交接凭据无效，请重新导出原表并核对品牌。';
    assert(plain(proof)&&plain(proof.identity)&&typeof proof.provider==='string'&&
      /^[a-zA-Z0-9_-]{1,40}$/.test(proof.provider)&&/^[a-f0-9]{64}$/.test(proof.origin),bad);
    assert(Object.entries(proof.identity).every(([k,v])=>cat.brandFields.some(f=>k===f+'Hash')&&
      typeof v==='string'&&/^[0-9a-f]{64}$/.test(v)),bad);
    const {identity,provider,origin}=proof;
    const priorHeld=(proof.priorHeld??0)+(proof.held??0);
    assert(Number.isSafeInteger(priorHeld)&&priorHeld>=0,bad);
    part.productProof={identity,provider,origin,priorHeld};
    part.handoff={kind:'goods',sha:digest,evidence:{identity,provider,source:origin}};
  }
  async function productSheets(parts,digest,skipped){
    const starts=(p,columns)=>columns.every((name,i)=>p.data[0].c[i]===name);
    const goods=p=>starts(p,['款号','SKU编码','颜色','尺码']);
    const helper=p=>starts(p,['读取序号','款号','SKU编码','颜色','尺码','原规格','待核原因'])||
      starts(p,['查看图册','原表位置','图片列'])||goods(p)&&p.data[0].c[4]==='款图 1'&&p.data[0].c[7]==='图 1 来源';
    const meta=parts.filter(p=>starts(p,['核对项目','本批结果'])&&p.data.some(r=>r.c[0]==='资料'&&r.c[1]==='商品色码表（B02）'));
    const bad='无法核对商品表、交接凭据或图片，请使用完整的新导出簿，或返回原表重新整理。';
    const markers=parts.flatMap(p=>p.data.filter(r=>r.c[0]==='ofz-goods/1'));
    if(!meta.length&&!markers.length){
      const report=parts.some(p=>p.sheetLabel==='本批核对'&&starts(p,['核对项目','本批结果'])&&p.data.some(r=>r.c[0]==='报表来源'));
      // 多表汇总的图册可供核对原图，但不能作为第二份商品主表入库。
      if(report){
        for(const p of parts)if(helper(p)||['款式图册','商品图片','待核明细'].includes(p.sheetLabel))p.evidenceOnly=true;
        return parts;
      }
      assert(!parts.some(helper),bad);
      for(const p of parts){
        // 无清单的旧部门工作簿必须重新确认范围。保留带凭据明细原有的品牌检查。
        if(p.data[0].c[0]==='证据'&&p.data[0].c.includes('款号')||
            p.sheetLabel==='商品色码表'&&goods(p))p.handoff={kind:'detached',sha:digest};
      }
      return parts;
    }
    assert(meta.length===1&&markers.length===1&&meta[0].data.includes(markers[0]),bad);
    const mains=parts.filter(p=>p.sheetLabel==='商品色码表'&&goods(p)&&p.data[0].c.length===4);
    assert(mains.length===1,bad);
    const main=mains[0],rows=main.data.slice(1);
    let proof;
    try{proof=JSON.parse(markers[0].c[1])}catch{fail(bad)}
    assert(plain(proof),bad);
    const {checksum,...info}=proof;
    assert(proof.kept===rows.length&&rows.every(r=>r.c.length===4)&&
      checksum===cat.proofHash([info,rows.map(r=>r.c)])&&Number.isSafeInteger(proof.held)&&proof.held>=0&&
      Number.isSafeInteger(proof.images)&&proof.images>=0,bad);
    productHandoff(main,proof,digest);
    const held=parts.filter(p=>starts(p,['读取序号','款号','SKU编码','颜色','尺码','原规格','待核原因']));
    assert(held.reduce((n,p)=>n+p.data.length-1,0)===proof.held,bad);
    if(proof.images){
      const gallery=parts.find(p=>p.sheetLabel==='款式图册'),index=parts.find(p=>p.sheetLabel==='商品图片');
      assert(gallery&&index&&gallery.pics?.length===proof.images,bad);
      const sku=new Map(rows.map(r=>[r.c[1],r])),lines=new Map(gallery.data.map(r=>[r.n,r.c]));
      const links=new Map(),fields=new Map(),cache=new WeakMap();
      for(const {c} of index.data.slice(1))if(c[9]==='已绑定，随表保存'){
        const key=c[0];assert(!links.has(key),bad);links.set(key,c);
      }
      assert(links.size===proof.images&&sku.size===rows.length,bad);
      main.pics=[];
      for(const pic of gallery.pics){
        const a=lines.get(pic.n),key='图册第 '+pic.n+' 行 · 图 '+(pic.col-3),ref=links.get(key);
        const row=sku.get(a?.[1]);
        assert(row&&ref&&pic.asset&&!pic.issue&&pic.col>=4&&pic.col<=6&&
          row.c.slice(0,4).every((v,i)=>v===a[i]&&v===ref[5+i]),bad);
        links.delete(key);
        if(!cache.has(pic.asset))cache.set(pic.asset,await sha(await pic.asset.read()));
        assert(cache.get(pic.asset)===ref[13],bad);
        const field=String(ref[3]||'款图');
        if(!fields.has(field)){
          assert(fields.size<limits.columns-4,bad);
          fields.set(field,fields.size+4);
        }
        main.pics.push({...pic,n:row.n,col:fields.get(field)});
      }
      main.data[0].c.push(...fields.keys());
      for(const r of rows)r.c.push(...Array(fields.size).fill(''));
    }
    skipped.push('仅使用已核对的商品色码表，图片按原行与摘要回连。原批待核 '+main.productProof.priorHeld+' 行请回原簿核对。');
    return [main];
  }
  async function loadBatch(files,prior=[],{book,cellLinks,task,onMissingRows}={}){
    assert(Array.isArray(files)&&files.length&&files.length<=limits.files+limits.images,'请选报表和对应款图。');
    if(task)assert(!prior.length&&files.length===1&&kind(files[0].name)==='xlsx','每次只选一份部门结果。');
    const all=[...prior],old=prior.media;
    const media={loose:old?[...old.loose]:[],total:old?.total||0,count:old?.count||0,zips:old?.zips||0,ignored:old?.ignored||0};
    let lines=prior.reduce((n,x)=>n+x.data.length-1,0),totalCells=prior.reduce((n,x)=>n+x.data.reduce((a,r)=>a+r.c.length,0),0);
    function loose(handle,ref){
      assert(media.loose.length<limits.images,'每批最多 4 万张独立图片。');
      media.loose.push({...handle,ref});
    }
    for(const file of files){
      const blob=blobOf(file),ext=kind(file.name);
      media.total+=blob.size;
      assert(media.total<=limits.total,'整批文件超过 16 GiB，请分批处理。');
      if(isPhoto(file.name)){
        const name=file.path||file.webkitRelativePath||file.name;
        loose({name,size:blob.size,read:async()=>{
          assert(blob.size>0&&blob.size<=limits.image,'图片为空或大于 32 MiB。');
          return new Uint8Array(await blob.arrayBuffer());
        }},'P'+(media.loose.length+1));
        continue;
      }
      if(ext==='zip'){
        assert(++media.zips<=limits.files,'每批最多选择 18 个图片 ZIP。');
        const id='Z'+seq(media.zips);
        try{
          assert(blob.size&&blob.size<=limits.bytes,'单文件不超过 8 GiB，不接受空文件。');
          const z=await archive(blob,false,id);
          let index=0;
          for(const [path] of z.entries){
            if(!isPhoto(path)||/(^|\/)(__MACOSX\/|[.])/.test(path)){media.ignored++;continue}
            loose(z.image(path),id+'-'+(++index));
          }
          assert(index,'图片 ZIP 内未找到 JPG、PNG 或 WebP，请将报表单独选择。');
        }catch(e){throw new Error(id+' · '+(e.message&&/[\u4e00-\u9fff]/.test(e.message)?e.message:'未能读取图片包，请重新打包 ZIP。'))}
        continue;
      }
      const code='F'+seq(++media.count);
      assert(media.count<=limits.files,'每批最多 18 个报表文件。');
      let parts,skipped=[],digest;
      try{
        assert(blob.size&&blob.size<=limits.bytes,'单文件不超过 8 GiB，不接受空文件。');
        if(['csv','tsv','xlsx'].includes(ext)){
          digest=await streams.digest(blob,code);
          const reportShort=files.length===1&&!prior.length&&!task?onMissingRows:undefined;
          if(ext==='xlsx')({parts,skipped}=await readXlsx(blob,code,cellLinks,reportShort));
          else{
            parts=[await streams.delimited(blob,ext,code)];
            const rows=parts[0].data;
            if(reportShort&&rows.length===1)reportShort({sheets:1,rows:1,cells:rows[0].c.filter(v=>v.trim()).length});
          }
        }else if(ext==='xls'||ext==='json'){
          assert(blob.size<=limits[ext],ext==='xls'?'旧版 XLS 上限 24 MiB，请另存 XLSX。':'取数 JSON 上限 32 MiB，请分批。');
          const bytes=new Uint8Array(await blob.arrayBuffer());
          digest=await sha(bytes);
          if(ext==='xls')({parts,skipped}=excel(bytes,ext,cellLinks));else parts=connector(bytes);
        }else fail('支持 XLSX、XLS、CSV、TSV、取数结果 JSON 及 JPG、PNG、WebP、图片 ZIP。ET 请另存 XLSX。');
        if(task)parts=taskSheets(parts,task,digest);
        else if(['xlsx','xls','csv','tsv'].includes(ext))parts=await productSheets(parts,digest,skipped);
        else if(ext==='json')for(const part of parts)if(part.productProof)productHandoff(part,part.productProof,digest);
        // 仅识别本工具导出的销售汇总工作簿。对账页不能被二次解释为业务明细。
        if(parts.some(p=>p.sheetLabel==='单品销售汇总'&&p.data[0].c.includes('日期口径'))&&
            parts.some(p=>p.sheetLabel==='本批核对'&&p.data[0].c[0]==='核对项目')){
          const helper=new Set(['字段核对','原文件核对','非明细行','SKU 核对','原行去向','本批核对','待核明细']);
          parts=parts.filter(p=>{
            if(!helper.has(p.sheetLabel))return true;
            skipped.push('第 '+p.sheet+' 张为'+p.sheetLabel+'，未计入销售汇总'+(p.sheetLabel==='待核明细'?'，请回桌面单独复核':''));
            return false;
          });
        }
        assert(parts.length,'没有可用记录。');
        for(const part of parts){
          assert(part.data.length>=2&&part.data.length-1<=limits.rows,'每张表需要表头和 1 至 120000 条明细。');
          layout(part,limits);
          lines+=part.data.length-1;
          totalCells+=part.data.reduce((n,row)=>n+row.c.length,0);
          assert(lines<=limits.perBatch&&totalCells<=limits.cells&&all.length<limits.parts,'整批最多 18 万行、300 万个单元格、32 张可见表。');
          const sheet=part.sheet||1,id=code+'S'+seq(sheet);
          const label=safeLabel(file.name)&&!unsafeValue(file.name,true)?file.name:code+'.'+ext;
          all.push({...part,id,sheet,code,label,hash:digest,skipped});
        }
        notify(code+' · 已读取 '+parts.length+' 张表');
      }catch(e){throw new Error(code+' · '+(e.message&&/[\u4e00-\u9fff]/.test(e.message)?e.message:'未能读取该文件，请检查原表格式。'))}
    }
    assert(all.length||media.loose.length&&book?.cards.size,'请同时选择含款号的报表，或先打开已有款式的品牌库再补图。');
    Object.defineProperty(all,'media',{value:media});
    return all;
  }
  return {limits,loadBatch};
}
if(typeof module!=='undefined')module.exports={makeIntake};
