'use strict';
function makeRules(db,cat,engine,sha,designFields){
  const {plain,assert,own,catalog,auto,context,unsafeValue,headersOf,verify}=cat;
  const format='galaxy-mapping/1';
  const keysOnly=(obj,keys)=>plain(obj)&&Object.keys(obj).every(k=>keys.includes(k));
  async function signature(part,header){
    const names=part.data[header].c.map(c=>typeof c==='string'?c.trim():null);
    return sha(new TextEncoder().encode(JSON.stringify(names)));
  }
  function validateRecipe(r){
    assert(keysOnly(r,['format','standard','scope','columns','rules'])&&r.format===format&&r.standard===db.version&&
      Array.isArray(r.columns)&&r.columns.length<=32,'请选择本版导出的列规则文件。');
    context({scope:r.scope,day:'2026-01-01'});
    engine.ruleMap(r.rules);
    const seen=new Set();
    for(const col of r.columns){
      assert(keysOnly(col,['table','fingerprint','map','photos','erpProfile'])&&own(catalog,col.table)&&typeof col.fingerprint==='string'&&
        /^[0-9a-f]{64}$/.test(col.fingerprint)&&!seen.has(col.fingerprint)&&plain(col.map),'列规则损坏或同一表头有多种对应。');
      seen.add(col.fingerprint);
      const s=catalog[col.table];
      if(col.erpProfile)assert(s.id==='ERP-SKU'&&keysOnly(col.erpProfile,['source','basis'])&&
        typeof col.erpProfile.source==='string'&&/^[a-z][a-z0-9_-]{0,30}$/.test(col.erpProfile.source)&&
        ['发货日期','销售日期','业务日','支付日期'].includes(col.erpProfile.basis),'ERP 来源或日期口径无效');
      if(col.photos!==undefined)assert(cat.pictureTable(s.id)&&plain(col.photos)&&Object.entries(col.photos).every(
        ([j,v])=>/^(0|[1-9]\d?)$/.test(j)&&cat.canonicalView(v)),'图片列类型无效。');
      for(const [k,i] of Object.entries(col.map))assert(s.fields.includes(k)&&Number.isInteger(i)&&(i>=0&&i<100||col.table==='D01'&&k==='原因'&&i===-1),'规则中有未知字段或列位置。');
    }
  }
  function erpProfile(part,plan){
    if(plan.table!=='ERP-SKU'||plan.map.ERP来源==null||plan.map.日期口径==null)return;
    const all=part.data.slice(plan.header+1),value=(r,k)=>r.c[plan.map[k]];
    if(!all.length)return;
    const source=value(all[0],'ERP来源'),basis=value(all[0],'日期口径');
    if(!source||!basis||!all.every(r=>value(r,'ERP来源')===source&&value(r,'日期口径')===basis))return;
    return {source,basis};
  }
  async function recipe(parts,plans,options){
    const {scope,rules=[]}=options;
    context(options);engine.ruleMap(rules);
    const columns=new Map();
    for(const part of parts){
      const plan=plans[part.id];
      if(!plan?.use||part.locked)continue;
      assert(!verify(part,plan).length,'请完成所有选中表的映射后再保存。');
      const fingerprint=await signature(part,plan.header);
      const map=Object.fromEntries(Object.entries(plan.map).sort(([a],[b])=>a.localeCompare(b)));
      const col={table:plan.table,fingerprint,map,...(cat.pictureTable(plan.table)&&!part.locked?{photos:plan.photos||{}}:{})};
      // 只复用明确确认过的来源与日期定义。观察日和店铺始终重新从本批取证。
      if(plan.fixed?.销售口径确认==='已核实'){
        const profile=erpProfile(part,plan);
        if(profile)col.erpProfile=profile;
      }
      assert(!columns.has(fingerprint)||JSON.stringify(columns.get(fingerprint))===JSON.stringify(col),'同一表头使用了不同字段规则，请分批保存。');
      columns.set(fingerprint,col);
    }
    const result={format,standard:db.version,scope,columns:[...columns.values()],rules};
    validateRecipe(result);
    return result;
  }
  async function applyRecipe(parts,plans,r,scope){
    validateRecipe(r);
    assert(r.scope===scope,'该规则属于其他批次代号，请确认是同一品牌和编号体系。');
    const updated={...plans},matched=[];
    for(const part of parts){
      if(part.locked)continue;
      const choices=[];
      for(let h=0;h<Math.min(12,part.data.length-1);h++){
        const fingerprint=await signature(part,h);
        const found=r.columns.find(x=>x.fingerprint===fingerprint);
        if(found)choices.push({h,found});
      }
      if(choices.length!==1)continue;
      const {h,found}=choices[0];
      const next={...auto(part,h,found.table),map:{...found.map},...(found.photos?{photos:Object.fromEntries(Object.entries(found.photos).map(([i,v])=>[i,cat.canonicalView(v)]))}:{}),fixed:{},use:plans[part.id]?.use??true};
      if(found.erpProfile&&next.map.销售口径确认==null){
        const current=erpProfile(part,next);
        if(current?.source===found.erpProfile.source&&current?.basis===found.erpProfile.basis)
          next.fixed.销售口径确认='已核实';
      }
      const s=catalog[found.table];
      for(const [k,i] of Object.entries(next.map))assert(i===-1?cat.reasonPair(headersOf(part,h)):!cat.conflict(k,headersOf(part,h)[i],s),'列规则与新表有冲突，请重新确认。');
      updated[part.id]=next;matched.push(part.id);
    }
    return {plans:updated,rules:r.rules,matched};
  }
  // 返回表头和通过白名单的预览，绝不把整块原始数据传给界面。
  const knownHeaders=new Set(Object.values(catalog).flatMap(t=>Object.values(t.aliases).flat()));
  // 原表标题只随工作台核对视图返回。按工作表和原行查找，同款的不同商品不能共用一个标题。
  function reviewTitles(parts,plans,rows){
    const titles=new Map(),allowed=new Set();
    for(const r of rows){
      if(r.zone==='common'&&cat.pictureTable(r.table)&&!r.redacted&&!r.upstream&&!r.frozen&&!r.skip)allowed.add(r.id);
    }
    if(!allowed.size)return titles;
    const names=['商品标题','宝贝标题','产品标题','商品名称','宝贝名称','商品名','货品名称','产品名称','款名','款式名称','款式名'];
    for(const part of parts){
      const p=plans[part.id];
      if(!p?.use||!cat.pictureTable(p.table)||part.upstream||part.evidenceOnly)continue;
      const labels=headersOf(part,p.header).map(cat.fold);
      const name=names.find(n=>labels.includes(n));
      if(!name)continue;
      const j=labels.indexOf(name);
      if(j!==labels.lastIndexOf(name))continue;
      for(let i=p.header+1;i<part.data.length;i++){
        const row=part.data[i],key=part.id+'-'+row.n;
        if(!allowed.has(key)||row.c.length!==labels.length)continue;
        const value=row.c[j];
        if(typeof value==='string'&&value.trim()&&!cat.unsafeNote(value))titles.set(key,value.trim());
      }
    }
    return titles;
  }
  // 分工只为当前对话框生成。设计人、在职状态和补充表不并入标准字段、通用交付或品牌库。
  function designerIndex(result,parts,plans,extra=[]){
    const {styleField,designerField}=designFields;
    const codes=new Set(result.cards.filter(cat.tags.reviewable).map(c=>c.款号));
    const allowed=new Map(),owners=new Map(),inactive=new Set(),unknown=new Set(),staff=new Set();
    let roster=false,matched=0,found=0,other=0,hasStatus=false;
    for(const r of result.rows){
      if(cat.pictureTable(r.table)&&r.zone==='common'&&!r.redacted&&!r.skip&&!r.frozen&&!r.upstream&&
        !r.blocked&&!r.unbound&&['ok','dupe'].includes(r.status)&&codes.has(r.values.款号))allowed.set(r.id,r.values.款号);
    }
    function columns(cells){
      const labels=cells.map(v=>typeof v==='string'?cat.fold(v):'');
      const indices=fn=>labels.flatMap((s,i)=>fn(s)?[i]:[]);
      return {design:indices(h=>designerField(h)||h==='在职设计师'),style:indices(styleField),
        status:indices(h=>/^(设计师|设计人)?(在职状态|任职状态|是否在职|在职情况|在职|是否离职|离职|离职状态|状态\(在职或离职\))$|^设计师状态$/.test(h)),labels};
    }
    function add(code,who,state,heads,isRoster){
      const info=owners.get(code)||{names:new Set()};
      if(code)owners.set(code,info);
      const value=typeof who==='string'?who.trim().normalize('NFKC'):'';
      const left=/离职|已离开|已停用/.test(value);
      const name=value.replace(/\s*\(?(?:已离职|离职|已停用)\)?$/u,'').trim();
      if(!who||/^(无|空|暂无|未知|无设计师|未分配|待分配|未指定|待定|待确认|设计经理|[-—/]+|null|undefined|n\/a)$/i.test(value)){
        if(value==='设计经理')info.issue='指定设计经理';
        return;
      }
      if(!/^(?=.*\p{L})[\p{L}\p{N} .·_()\-]{1,32}$/u.test(name)||cat.unsafeNote(name)||/\d{6,}|离职|未指定|^ou_|^wxid_|^(?:ghp_|cli_)|^[a-z0-9_-]{19,}$/i.test(name)){
        info.issue=left?'设计师已离职':'设计人需核对';return;
      }
      const j=heads.status[0],status=typeof state==='string'?cat.fold(state):'';
      const reverse=j!==undefined&&heads.labels[j].includes('离职');
      if(left||/^(已离职|离职|不在职|已停用|停用|离岗|已离开|退休)$/.test(status)||
        (reverse?/^(是|yes|1|true)$/:/^(否|no|0|false)$/).test(status))inactive.add(name);
      else if(j!==undefined&&!/^(在职|在岗|正常|未离职|任职|试用|正式)$/.test(status)&&
        !(reverse?/^(否|no|0|false)$/:/^(是|yes|1|true)$/).test(status))unknown.add(name);
      if(isRoster)staff.add(name);
      if(code)info.names.add(name);
    }
    function scan(part,h,external){
      const heads=columns(part.data[h].c),{design,style,status,labels}=heads;
      if(!design.length)return;
      const isRoster=external&&!style.length;
      if(external&&!status.length&&labels.includes('状态'))status.push(labels.indexOf('状态'));
      if(external){
        assert(design.length===1&&style.length<=1&&status.length<=1,'对照表里有多个款号、设计人或状态列，请只保留各一列。');
        assert(!isRoster||labels[design[0]]==='在职设计师','对照表请使用「款号、设计师」，单独的在职名单请将列名写成「在职设计师」。');
        if(isRoster)roster=true;
        found++;
      }
      if(status.length)hasStatus=true;
      for(let i=h+1;i<part.data.length;i++){
        const r=part.data[i],v=r.c;
        if(r.upstreamHold)continue;
        const raw=v[style[0]],code=external?(typeof raw==='string'?raw.trim():''):allowed.get(part.id+'-'+r.n);
        if(!isRoster&&!codes.has(code)){if(external)other++;continue}
        if(external&&!isRoster)matched++;
        if(v.length!==labels.length||status.length>1){
          if(code)owners.set(code,{names:new Set(),issue:'对照列需核对'});
          continue;
        }
        for(const j of design)add(code,v[j],v[status[0]],heads,isRoster);
      }
    }
    for(const part of parts){
      const p=plans[part.id];
      if(p?.use&&cat.pictureTable(p.table)&&!part.upstream&&!part.evidenceOnly&&!part.locked)scan(part,p.header,false);
    }
    for(const part of extra){
      assert(!part.locked&&!part.upstream&&!part.evidenceOnly,'请单独提供款号与设计师对照表。');
      const h=part.data.slice(0,12).findIndex(r=>columns(r.c).design.length);
      assert(h>=0,'未找到「设计师」列，请用对照模板，或单列「在职设计师」名单。');
      scan(part,h,true);
    }
    if(extra.length)assert(found&&(matched||roster&&staff.size),'没有匹配本批款号，请核对前导零和文本格式。');
    if(roster)assert(staff.size,'在职名单没有可用的设计师。');
    const assignments=new Map();
    for(const code of codes){
      const info=owners.get(code),name=info?.names.values().next().value;
      const reason=info?.issue||(info?.names.size>1?'同款有多位设计师':!name?'未填写设计师':
        inactive.has(name)?'设计师已离职':roster&&!staff.has(name)?'不在在职名单':unknown.has(name)?'在职状态待核':'');
      assignments.set(code,reason?{reason}:{owner:name});
    }
    return {assignments,matched,other,hasStatus,roster};
  }
  // 同批、同分组、同款号才可收回。整份核对成功后才更新本机进度，已有决定不能被静默替换。
  function designerReturn(result,parts,keys,prior,replies=[]){
    const tags=cat.tags,changes=[],cards=new Map(result.cards.map(c=>[c.款号,c]));
    const valid=new Map(keys),existing=prior?tags.read(result,prior):new Map();
    const seen=new Set();
    const tasks=new Set(parts.filter(p=>p.sheetLabel==='打标任务').map(p=>p.code));
    for(const p of parts){
      const header=p.data[0].c;
      if(p.sheetLabel==='更多款图'&&tasks.has(p.code)&&header.join('|')==='款号|图片序号|款图 1|款图 2|款图 3|款图 4|款图 5|款图 6')continue;
      assert(header.length>=6&&header.length<=12&&header.slice(0,5).join('|')==='款号|商品标题|分配说明|款式角色|款式标签'&&
        header.slice(5,-1).every((h,i)=>h==='款图 '+(i+1))&&header.at(-1)==='任务校验','请导入本次分配下载的打标表，保持表头不变。');
      for(const row of p.data.slice(1)){
        assert(row.c.length===header.length&&row.c.every(v=>typeof v==='string'),'表格中有公式、数字款号或缺列，请使用原任务表并保留款号文本。');
        const [code,,,role,raw]=row.c.map(s=>s.trim()),proof=row.c.at(-1).trim(),c=cards.get(code);
        assert(c&&valid.has(code)&&valid.get(code)===proof&&!seen.has(code),'表格有重复款号，或与当前批次、设计师分工不符。');
        seen.add(code);
        const selected=raw.split(/[\s、,，;；/]+/).filter(Boolean);
        assert(selected.every(t=>tags.features.includes(t))&&(!role||tags.roles.includes(role)),'角色或特征不在选项内，请检查第 '+row.n+' 行。');
        const v=tags.current(c,existing),features=raw?tags.features.filter(t=>selected.includes(t)):v.features;
        if((!role||role===v.role)&&features.join()===v.features.join())continue;
        changes.push({style:code,role:role||v.role,features,...(raw&&c.特征待核?{resolved:true}:{})});
      }
    }
    // 先检查整批 Excel，再核对每份网页回执。所有校验通过后才把整批返回主窗口。
    const file={...tags.file(result,new Map()),changes};
    const edits=tags.read(result,file,existing);
    let count=changes.length;
    for(const reply of replies){
      assert(plain(reply)&&keysOnly(reply,['format','proof','owner','changes'])&&reply.format==='ofz-designer-reply/1'&&reply.proof===result.tagProof&&
        typeof reply.owner==='string'&&Array.isArray(reply.changes)&&reply.changes.length&&reply.changes.length<=valid.size,
        '请选本批「下载打标结果」生成的文件，核对原表、批次日期与款号。');
      for(const item of reply.changes){
        const c=cards.get(item?.style);
        assert(c&&tags.reviewable(c)&&!seen.has(item.style)&&valid.get(item.style)===JSON.stringify([result.tagProof,reply.owner,item.style]),
          '结果中有重复款号或归属已变，请核对设计师分配。');
        seen.add(item.style);
        assert(keysOnly(item,item.empty===true?['style','role','features','empty']:['style','role','features'])&&
          tags.roles.includes(item.role)&&Array.isArray(item.features)&&item.features.length<=tags.features.length&&
          tags.features.filter(x=>item.features.includes(x)).join('、')===item.features.join('、')&&item.features.every(x=>tags.features.includes(x)),
          '打标结果含无效选项，请使用网页直接下载的结果。');
        const v=tags.current(c,edits),empty=item.empty===true;
        assert(!empty||!item.features.length&&(c.特征待核||tags.eligible(c)),'这款不能标记为特征留空。');
        const same=v.features.join('、')===item.features.join('、');
        const pending=tags.featurePending(c,v),fixed=!pending&&!!(v.features.length||v.empty||v.review||v.resolved);
        // 已确认的特征只补角色，保留原有的复核凭据。尚未确认的建议不会当作人工标签。
        if(tags.done(c,v)&&v.role===item.role&&same&&!!v.empty===empty)continue;
        assert(!tags.done(c,v)&&(!v.role||v.role===item.role)&&(!fixed||same&&!empty),
          '已有打标与文件不一致，未覆盖本次选择。');
        const next=fixed?{...v,role:item.role}:{role:item.role,features:item.features,
          ...(empty?{empty:true,...(tags.eligible(c)?{basis:tags.basis(c)}:{})}:c.特征待核&&item.features.length?{resolved:true}:{})};
        assert(tags.done(c,next),'结果里有未完成的款式，请在打标网页继续。');
        tags.update(c,edits,next);count++;
      }
    }
    return {edits,count};
  }
  function describe(part,plan){
    const labels=headersOf(part,plan.header);
    const choices=part.data.slice(0,Math.min(12,part.data.length-1)).map((r,i)=>{
      const h=headersOf(part,i);
      const match=h.filter(v=>v&&knownHeaders.has(cat.fold(v)));
      return {i,n:r.n,hint:match.slice(0,3).join(' · ')};
    });
    const examples=cat.examplesFor(part,plan,labels),errors=verify(part,plan);
    return {tagColumns:cat.tags.columns(catalog[plan.table],plan,labels),id:part.id,label:part.label,sheetLabel:part.sheetLabel,sheet:part.sheet,encoding:part.encoding,format:part.format,
      pictures:part.pics?.length||0,anchors:[...new Set((part.pics||[]).map(x=>x.col).filter(v=>v>=0&&v!==null))],pair:cat.reasonPair(labels),rows:part.data.length-plan.header-1,offset:part.offset||0,labels,choices,examples,skipped:part.skipped,merges:part.lastMergeRow<=part.data[plan.header]?.n?0:part.merges||0,
      derived:part.derived?.h===plan.header?part.derived:null,
      layout:part.layout,locked:part.locked||'',scope:part.upstream?.scope||'',errors,missing:cat.missingForReview(part,plan,errors),sha:part.hash.slice(0,10)};
  }
  // 进度按单个交付区保存，只记录人工输入。源内容和选列都要精确匹配。
  const jobFormat='galaxy-review/1';
  async function binding(result,zone,legacy=false){
    assert(result&&own(cat.zoneNames,zone)&&own(result.zones,zone),'此批没有对应的资料分区。');
    const ordered=obj=>Object.entries(obj).sort(([a],[b])=>a<b?-1:a>b?1:0);
    const basis=result.sources.filter(s=>s.zone===zone).map(s=>[s.part,s.sha256,s.sheet,s.table,s.header,ordered(s.map),ordered(s.fixed),...(s.photos?[ordered(s.photos).map(([i,v])=>[i,legacy?cat.legacyView(v)||v:v])]:[])]);
    return sha(new TextEncoder().encode(JSON.stringify([db.version,result.scope,zone,basis])));
  }
  // 进度只存候选组摘要和被选中的原图摘要，候选、款号、角度中任何一项变化则拒绝重放。
  const decisionKey=(result,d,legacy=false)=>sha(new TextEncoder().encode(JSON.stringify([
    result.scope,(legacy?cat.legacyView(result.photos.bareView):result.photos.bareView)||'',d.style,legacy?cat.legacyView(d.view):d.view,d.candidates.map(c=>c.hash).sort()
  ])));
  async function checkpoint(result,options,zone,styleTags){
    if(styleTags){assert(zone==='common','打标进度只能用于普通资料。');cat.tags.read(result,styleTags)}
    const proof=await binding(result,zone);
    const edits={};
    for(const row of result.rows){
      if(row.zone===zone&&own(options.edits,row.id)&&row.action)edits[row.id]=options.edits[row.id];
    }
    const rules=zone==='common'?options.rules:[];
    const photos=[];
    if(zone==='common')for(const d of result.photos?.decisions||[]){
      if(d.choice)photos.push({group:await decisionKey(result,d),hash:d.choice,...(d.second?{second:d.second}:{})});
    }
    const links=zone==='common'?options.links||{}:{},attach=zone==='common'?options.attach||{}:{};
    const decisions=Object.keys(links).length+Object.keys(attach).length;
    assert(Object.keys(edits).length||rules.length||photos.length||decisions||styleTags?.changes.length,'此分区还没有人工处理。');
    return {format:jobFormat,standard:db.version,scope:result.scope,day:result.day,zone,proof,edits,rules,...(styleTags?{styleTags}:{}),...(photos.length?{photos}:{}),
      ...(decisions?{manual:{links,attach,library:result.libraryRevision||''}}:{})};
  }
  async function restore(result,options,file){
    if(plain(file)&&own(file,'styleTags')){
      assert(file.zone==='common','打标进度只能用于普通资料。');
      const {styleTags,...base}=file;
      const data=await restore(result,options,base);
      const tagEdits=cat.tags.read(result,styleTags,options.tagEdits);
      return {...data,tagEdits,tagCursor:styleTags.cursor};
    }
    assert(keysOnly(file,['format','standard','scope','day','zone','proof','edits','rules','photos','manual'])&&file.format===jobFormat&&
      file.standard===db.version&&file.scope===result?.scope&&plain(file.edits)&&Array.isArray(file.rules)&&
      (file.zone==='common'||!file.rules.length),'进度文件的版本、批次或分区不匹配。');
    context(file);
    assert(file.proof===await binding(result,file.zone)||file.proof===await binding(result,file.zone,true),'源文件、顺序或列对应已变化。为避免修错行，未读取旧进度。');
    const edits={...options.edits},rules=options.rules.slice();
    const valid=new Set(result.rows.filter(r=>r.zone===file.zone&&!r.frozen).map(r=>r.id));
    for(const [id,act] of Object.entries(file.edits)){
      assert(valid.has(id),'进度包含不能修改的行。');
      assert(!own(edits,id)||JSON.stringify(edits[id])===JSON.stringify(act),'本批与保存的进度修改了同一行，请先核实。');
      edits[id]=act;
    }
    engine.ruleMap(file.rules);
    for(const rule of file.rules){
      const prior=rules.find(r=>r.table===rule.table&&r.field===rule.field&&r.from===rule.from);
      assert(!prior||prior.to===rule.to,'已有对照与进度中的对照不同，未载入。');
      if(!prior)rules.push(rule);
    }
    engine.ruleMap(rules);
    const manual={};
    if(own(file,'manual')){
      const x=file.manual;
      assert(file.zone==='common'&&keysOnly(x,['links','attach','library'])&&plain(x.links)&&plain(x.attach)&&x.library===(result.libraryRevision||''),'已确认配款的库版本或资料分区发生变化，请重新核实。');
      for(const k of ['links','attach']){
        manual[k]={...options[k]};
        for(const [id,raw] of Object.entries(x[k])){
          const v=k==='attach'&&plain(raw)?{...raw,view:cat.canonicalView(raw.view)}:raw;
          if(k==='links'){
            assert(valid.has(id)&&keysOnly(v,['style','evidence','remember','from','to'])&&Array.isArray(v.evidence)&&
              typeof v.remember==='boolean'&&typeof v.from==='string'&&typeof v.to==='string','进度中的配款决定无效。');
          }else{
            assert(/^(?:P\d+|Z\d+-\d+|F\d+S\d+-\d+-I\d+)$/.test(id)&&keysOnly(v,['style','view','hash'])&&cat.views.includes(v.view)&&/^[a-f0-9]{64}$/.test(v.hash),'进度中有无效的图片定位。');
          }
          assert(typeof v.style==='string'&&v.style&&!unsafeValue(v.style,true)&&(!own(manual[k],id)||JSON.stringify(manual[k][id])===JSON.stringify(v)),'当前配款或图片指定与进度冲突。');
          manual[k][id]=v;
        }
      }
    }
    if(!own(file,'photos'))return {edits,rules,...manual};
    assert(file.zone==='common'&&Array.isArray(file.photos)&&file.photos.length<=40000,'选图进度格式错误。');
    const photoChoices=[...(options.photoChoices||[])],seen=new Set(),groups=new Map();
    // 旧版同类图曾需要二选一。只在用户明确载入旧进度时用等价候选集恢复。
    const repeat=new Map();
    for(const p of result.photos?.items||[]){
      if(!cat.repeatable(p.角度))continue;
      const key=JSON.stringify([p.款号,p.角度]);
      if(!repeat.has(key))repeat.set(key,{style:p.款号,view:p.角度,candidates:[]});
      repeat.get(key).candidates.push({hash:p.SHA256});
    }
    for(const d of [...(result.photos?.decisions||[]),...repeat.values()]){
      if(d.candidates.length<2)continue;
      groups.set(await decisionKey(result,d),d);
      if(cat.legacyView(d.view)&&(!result.photos.bareView||cat.legacyView(result.photos.bareView)))groups.set(await decisionKey(result,d,true),d);
    }
    const existing=new Map(photoChoices.map(v=>[JSON.stringify([v.style,cat.canonicalView(v.view)]),v]));
    for(const item of file.photos){
      assert(keysOnly(item,['group','hash','second'])&&!seen.has(item.group)&&groups.has(item.group),'图片候选、款号或角度已变化，无法套用旧选图。');
      seen.add(item.group);
      const d=groups.get(item.group),hash=item.hash,k=JSON.stringify([d.style,d.view]);
      const second=item.second,old=existing.get(k);
      assert(!('second' in item)||(d.limit===2&&second!==hash&&d.candidates.some(c=>c.hash===second)),'第二张细节与图片候选不符。');
      assert(d.candidates.some(c=>c.hash===hash)&&(!old||old.hash===hash&&old.second===second),'当前选图与进度冲突，请先核实原图。');
      if(!old){
        const restored={style:d.style,view:d.view,hash,...(second?{second}:{})};
        photoChoices.push(restored);existing.set(k,restored);
      }
    }
    return {edits,rules,photoChoices,...manual};
  }
  return {recipe,applyRecipe,validateRecipe,describe,designerIndex,designerReturn,reviewTitles,checkpoint,restore};
}
if(typeof module!=='undefined')module.exports={makeRules};
