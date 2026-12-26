"""用独立 Chrome 配置测试本机 AI、重开浏览器、重复导入、隔离和备份回退。数据全为虚构。"""
import os,sys,time,json,zipfile,io,tempfile,re,hashlib,argparse,base64
from pathlib import Path
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[2]
parser=argparse.ArgumentParser()
parser.add_argument('--app',type=Path,default=root/'工作台.html')
parser.add_argument('--images',type=Path,default=root/'工作台'/'示例'/'分开交图示例'/'原图.zip')
parser.add_argument('--shots',type=Path)
parser.add_argument('--capacity',type=Path,help='单独执行大色码.xlsx 的跨批、移机和双窗口测试')
parser.add_argument('--practice',type=Path,help='单独验证内嵌的两批练习，参数是随包的跨批练习目录')
args=parser.parse_args()
def csv(t,i=0):
    return {'name':'模拟%d.csv'%i,'mimeType':'text/csv','buffer':t.encode('utf-8-sig')}
def pic(n,data):
    return {'name':n,'mimeType':'image/jpeg' if n.endswith('.jpg') else 'image/png','buffer':data}
def resized(raw):
    # 用已有的虚构样本构造不同格式和分辨率的检索输入，强制走相似度而非文件摘要分支。
    x=page.evaluate("""async s=>{
        const b=new Blob([Uint8Array.from(atob(s),c=>c.charCodeAt(0))],{type:'image/png'});
        const data=await createImageBitmap(b),c=document.createElement('canvas');
        c.width=196;c.height=Math.round(196*data.height/data.width);
        const ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);
        ctx.imageSmoothingQuality='high';ctx.drawImage(data,0,0,c.width,c.height);data.close();
        return c.toDataURL('image/jpeg',.72).split(',')[1];
    }""",base64.b64encode(raw).decode())
    return base64.b64decode(x)
first='品款代字,单件货码,销售规格,推广宝贝名\n00127,SK01,松绿 / M,云雾条纹翻领衬衫\n00127,SK02,松绿 / L,云雾条纹翻领衬衫\n00082,SK03,陶红 / M,茱萸阔腿长裤'
cross='来源,店铺,来源编号,款号,生效日,失效日\n电商罗盘,S1,535,00127,2026-08-01,2026-09-01\n电商罗盘,S1,535,00082,2026-09-01,'
review='款号,版次,评审时间,结果,未过原因,通过原因\n00127,V1,20260805,未过,领口太紧,\n00127,V2,20260815,通过,,领口合适'
stock='仓代号,检验批,SKU编码,实退量,实检量,可复架量,商品标题,颜色,尺码\nW,01,SK01,5,5,3,云雾条纹翻领衬衫,松绿,M\nW,02,ERP99,3,3,2,新款云雾条纹翻领衬衫,松绿,L'
daily='店铺,日期,商品ID,成交件数,成交金额(元),商品标题\nS1,20260831,535,12,123.40,旧款\nS1,20260901,535,13,124.50,新款\nS1,20260901,999,2,15.00,茱萸阔腿长裤'
finance='主体代号,渠道,期间,款号,版次,统计口径,净收入,成本,渠道费\nPrivateCompany,天猫,2026-09,00127,1,结算,380,165,45'
passcode='Virtual-only-2026'
with zipfile.ZipFile(args.images) as z:
    pngs={k:z.read(k) for k in z.namelist()}
    photo=next(data for n,data in pngs.items() if '00127' in n and '正面平铺图' in n)
issues=[]
def start(p,folder):
    global ctx
    prog=os.environ.get('GALAXY_BROWSER')
    if not prog and os.name=='nt':
        prog=str(Path(os.environ['ProgramFiles'])/'Google'/'Chrome'/'Application'/'chrome.exe')
    ctx=p.chromium.launch_persistent_context(str(folder),headless=True,executable_path=prog,offline=True,
        accept_downloads=True,viewport={'width':1360,'height':926},locale='zh-CN')
    watch(ctx.pages[0])
def watch(tab):
    global page,L
    page=tab
    page.on('pageerror',lambda err:issues.append(str(err)[:300]))
    page.on('console',lambda log:issues.append(log.text[:300]) if log.type=='error' else None)
    page.on('request',lambda r:issues.append(r.url[:50]) if r.url.startswith('http') else None)
    L=page.locator
    page.set_default_timeout(8500)
    page.goto(args.app.resolve().as_uri(),timeout=30000)
    L('.intro').wait_for()
    L('#inspectFirst').check()
def wait():
    L('#view[aria-busy="false"]').wait_for(timeout=240000 if args.capacity else 40000)
def click(action,css='',expected_error=False):
    focus='dialog[open] ' if L('dialog[open]').count() else ''
    L(focus+'[data-do="'+action+'"]'+css).first.click()
    wait()
    if L('dialog[open] #dlgTitle').count() and L('#dlgTitle').inner_text()=='这一步需要核对':
        assert expected_error,L('dialog').inner_text()
def shot(name):
    if args.shots:
        args.shots.mkdir(exist_ok=True,parents=True)
        page.screenshot(path=args.shots/(name+'.png'),full_page=True,timeout=30000)
def enter(create,scope='冬季试验',password=passcode,bad=False):
    click('libEntry')
    if create:click('libCreate')
    if create:L('#libScope').fill(scope)
    else:L('#libScope').select_option(scope)
    L('#libPass').fill(password)
    if create:L('#libRepeat').fill(password)
    click('libUnlock',expected_error=bad)
    if not bad:L('.openBar').wait_for()
def load(files):
    L('#files').set_input_files(files)
    L('[data-do="check"]').first.wait_for(timeout=180000 if args.capacity else 30000);wait()
def nextbatch():
    click('clear');click('yesClear');L('.intro').wait_for()
def get(op):
    with page.expect_download(timeout=240000 if args.capacity else 30000) as dl:click(op)
    return dl.value.path().read_bytes()
def dialog():
    return L('dialog').inner_text()
def okay():
    click('libSave')
    assert '已存入' in dialog(),dialog()
    click('close')
def readzip(data):
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        assert z.testzip() is None
        return {n:z.read(n) for n in z.namelist()}
def rows(pack,key):
    return [json.loads(s)for s in pack[key].decode('utf-8-sig').splitlines()]
def test(p,folder):
    start(p,folder);shot('01-home')
    enter(True);shot('02-new')
    variant=resized(photo)
    assert hashlib.sha256(variant).digest()!=hashlib.sha256(photo).digest()
    grant='素材代号,授权版次,文件版本,授权依据,用途,权限范围,到期日,款号,图片摘要\nS1,V1,V2,自绘练习,内部预览、本机识别,内部预览、本机识别,2099-01-01,00127,'+hashlib.sha256(variant).hexdigest()
    load([csv(first),csv(cross,1),csv(review,2),csv(finance,3),csv(grant,4),{'name':'品牌原图.zip','mimeType':'application/zip','buffer':args.images.read_bytes()}])
    assert '中文模型建议' in L('.suggest').inner_text()
    shot('03-ai')
    click('confirmFields');click('check')
    assert '已配图 2 款' in L('.photoLine').inner_text()
    shot('04-review')
    click('visionHome');click('visionIndex')
    assert '6' in dialog(),dialog()
    assert L('#probeAngle option').all_text_contents()==['全部类型','正反面平铺合图','平铺图','模特上身多视角','设计细节图','正面平铺图','背面平铺图','模特上身正面','模特上身背面','模特上身侧面']
    for v in ['设计细节图','模特上身正面','模特上身背面']:
        L('#probeStyle').fill('00127')
        L('#probeAngle').select_option(v)
        click('visionSource')
        assert '原始指定　00127 · '+v in dialog(),dialog()
        click('visionHome')
    print('PASS 单款含设计细节和模特正背，旧五列按顺序抽查，不覆盖人工指定',flush=True)
    click('visionPick')
    L('#queryImg').set_input_files(pic('任意文件名.png',photo));wait()
    L('.matchTile').first.wait_for()
    assert '00127' in L('.matchTile').first.inner_text() and '100 分' in L('.matchTile').first.inner_text()
    assert '相同原图已登记的类型' in dialog()
    click('visionPick')
    L('#queryImg').set_input_files(pic('试用压缩图.jpg',variant));wait()
    L('.matchTile').first.wait_for()
    top=L('.matchTile').first.inner_text()
    assert '00127' in top and '100 分' not in top and '原图字节一致' not in top,dialog()
    print('PASS 换分辨率和格式后重找款',top.replace('\n',' '),flush=True)
    shot('05-vision');click('close')
    click('delivery');click('libPreview')
    assert '4 条受限' not in dialog() and '1 条受限' in dialog(),dialog()
    shot('06-compare')
    okay();click('libEntry')
    assert L('.libCard').count()==2,dialog()
    click('libItem','[data-style="00127"]');shot('07-history')
    assert '设计评审' in dialog() and L('.evidenceImages img').count()==5
    assert all(x in dialog() for x in ['正面平铺图','背面平铺图','设计细节图','模特上身多视角 01 · 正面','模特上身多视角 02 · 背面']),dialog()
    click('close')
    print('PASS 新表头、拆规格、图像模型、首批分区入库',flush=True)
    ctx.close()
    start(p,folder)
    enter(False,password='wrong-phrase',bad=True)
    assert '口令错误' in dialog();click('close')
    enter(False)
    load([csv(first)])
    assert '库内规则' in L('.suggest').inner_text() and L('[data-do=confirmFields]').count()==0
    click('check');click('delivery');click('libPreview')
    assert '不会新建空批次' in dialog() or L('[data-do=libSave]').is_disabled(),dialog()
    click('close');nextbatch()
    load([csv(stock),csv(daily,1)]);click('check');shot('08-missing')
    assert '3 / 5' in L('.bindLine').first.inner_text(),L('.bindLine').first.inner_text()
    click('delivery')
    base=readzip(get('download'));r=rows(base,'标准记录.jsonl')
    assert [x.get('配款',{}).get('款号')for x in r]==['00127',None,'00127','00082',None],r
    assert json.loads(base['批次.json'])['binding']['unbound']==2
    click('matchPending');click('matchPick')
    assert '00127' in L('.matchTile').first.inner_text() and '颜色、尺码' in dialog(),dialog()
    shot('09-match')
    click('visionPickRow');L('#queryImg').set_input_files(pic('棚拍.png',photo));wait()
    assert '图片相似' in dialog(),dialog()
    click('matchChoose','[data-style="00127"]');L('#remLink').check();click('matchSet')
    assert '4 / 5' in L('.bindLine').first.inner_text()
    click('matchPick')
    click('matchChoose','[data-style="00082"]')
    L('#remLink').check();L('#toDate').fill('2026-10-01');click('matchSet')
    assert '5 / 5' in L('.bindLine').first.inner_text()
    click('undo');assert '4 / 5' in L('.bindLine').first.inner_text()
    click('redo');click('delivery');click('libPreview');okay()
    print('PASS 真实浏览器重启、错口令、同版规则、同店换款、标题色码与图像联合候选及撤回',flush=True)
    click('libEntry');click('libManage');saved=get('libBackup')
    assert b'PrivateCompany' not in saved and b'ERP99' not in saved
    click('libEntry');click('libManage');all_data=readzip(get('libExport'))
    assert b'PrivateCompany' not in b''.join(all_data.values())
    stored=rows(all_data,'有效记录.jsonl')
    assert len(stored)==13 and sum(r['表']=='D03' for r in stored)==1
    nextbatch()
    nextfile='店铺,日期,商品ID,成交件数,成交金额(元)\nS1,20260910,999,11,127.00\nS1,20261001,999,10,123.00\nS2,20260910,999,9,77.00'
    load([csv(stock.replace(',02,',',04,')),csv(nextfile,1)]);click('check')
    click('delivery');third=readzip(get('download'))
    assert [x.get('配款',{}).get('款号')for x in rows(third,'标准记录.jsonl')]==['00127','00127','00082',None,None]
    nextbatch();click('libEntry');click('libManage');L('dialog summary').first.click();click('libUndoAsk')
    token=re.search(r'B\d{5}-[a-f0-9]+',dialog()).group(0)
    L('#libConfirm').fill(token);click('libUndo')
    assert '1 批' in L('.openBar').inner_text()
    click('libLock');enter(True,'完全不同')
    load([csv(stock)]);click('check');assert '0 / 2' in L('.bindLine').inner_text()
    nextbatch();click('libLock')
    print('PASS 跨批 SKU 和有时效的编号记忆、累计资料、回退、另一品牌隔离',flush=True)
    ctx.close()
    start(p,folder.parent/'other')
    def restore(raw,bad):
        click('libEntry');click('libImport')
        L('#libRestore').set_input_files({'name':'试验.galaxy','mimeType':'application/octet-stream','buffer':raw})
        L('#libPass').fill(passcode);click('libUnlock',expected_error=bad)
    restore(saved[:-4],True);assert '口令错误' in dialog();click('close')
    restore(saved,False)
    assert '2 批' in L('.openBar').inner_text()
    click('libEntry');assert L('.libCard').count()==2;click('close')
    click('visionHome');click('visionPick');L('#queryImg').set_input_files(pic('新图片.png',photo));wait()
    assert '00127' in L('.matchTile').first.inner_text();click('close')
    load([csv('款号,SKU编码,颜色,尺码,款名\n00127,SK01,松绿,M,改后的名字')])
    click('check');click('delivery');click('libPreview')
    assert '改后的名字' in dialog() and L('[data-do=libSave]').is_disabled()
    L('[data-choice]').first.select_option('new');wait();okay()
    click('libEntry');assert '改后的名字' in dialog()
    click('close');nextbatch()
    load([csv('款号\n00127'),pic('DSC078111.png',photo)])
    click('check');click('visionHome');click('visionLoose')
    click('matchChoose','[data-style="00127"]')
    assert L('#newAngle').input_value()=='正面平铺图'
    L('#newAngle').select_option('正面平铺图');click('visionAssign')
    assert '已配图 1 款' in L('.photoLine').inner_text()
    click('delivery')
    pack=readzip(get('download'));record=rows(pack,'款式图片.jsonl')[0]
    assert record['SHA256']==hashlib.sha256(photo).hexdigest() and record['人工选图']
    print('PASS 异配置完整恢复、损坏备份拒绝、更新确认、未命名图人工确认',flush=True)
    nextbatch()
    # 历史补配无需原文件，对同一 SKU 的其他行必须在预览中展示影响数量。
    load([csv('仓代号,检验批,SKU编码,实退量,实检量,可复架量\nW,51,HIDDEN7,1,1,1\nW,52,HIDDEN7,3,3,2')])
    click('check');click('delivery');click('libPreview');okay();nextbatch()
    click('libEntry');click('libPending')
    L('dialog .journal summary').first.click();click('matchPick')
    assert '历史记录' in dialog()
    click('visionPickRow');L('#queryImg').set_input_files(pic('照片.jpg',variant));wait()
    assert '图片相似' in dialog(),dialog()
    click('matchChoose','[data-style="00127"]');L('#remLink').check();click('matchSet')
    assert '将补配 2 条' in dialog() and '剩余 0 条' in dialog(),dialog()
    shot('11-bind-history');click('matchHistorySave')
    assert '补配自' in L('dialog').text_content()
    click('libPending');assert '没有尚待配款' in dialog()
    click('libManage');updated=readzip(get('libExport'))
    hits=[r for r in rows(updated,'有效记录.jsonl')if r['记录'].get('SKU编码')=='HIDDEN7']
    assert len(hits)==2 and all(r['款号']=='00127' for r in hits) and any('补配原证据' in r for r in hits)
    click('libEntry');click('libManage');L('dialog summary').first.click();click('libUndoAsk')
    token=re.search(r'B\d{5}-[a-f0-9]+',dialog()).group(0)
    L('#libConfirm').fill(token);click('libUndo')
    assert '2 条未配款' in L('.openBar').inner_text()
    print('PASS 不重交原表直接补配历史记录、同 SKU 范围预览、原始证据追溯和单独回退',flush=True)
    for width in [1024,768,390,360]:
        page.set_viewport_size({'width':width,'height':820})
        assert page.evaluate('document.documentElement.scrollWidth-innerWidth')<=1
        if width==390:shot('10-mobile')
        click('libEntry')
        assert L('dialog').evaluate('(n)=>n.scrollWidth-n.clientWidth')<=2
        click('close')
    assert not issues,issues
    print('PASS 本机离线，无外部请求和页面错误',flush=True)
def practice(p,folder):
    start(p,folder)
    click('resources');click('resourcesPage','[data-page="practice"]');click('libPractice');a=get('libSample1');b=get('libSample2');click('close')
    assert a==(args.practice/'01_商品评审与款图.xlsx').read_bytes()
    assert b==(args.practice/'02_验货与商品日报.xlsx').read_bytes()
    def item(n,data):
        return {'name':n+'.xlsx','mimeType':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','buffer':data}
    enter(True,'跨批练习')
    load([item('01',a)])
    assert '中文模型建议' in L('.suggest').inner_text() and '商品全名 → 款名' in L('.suggest').inner_text(),L('.suggest').inner_text()
    shot('12-practice-ai')
    click('confirmFields');click('check')
    assert '已配图 2 款' in L('.photoLine').inner_text()
    click('delivery');pack=readzip(get('download'))
    assert len(rows(pack,'款式图片.jsonl'))==6
    assert rows(pack,'标准记录.jsonl')[0]['记录']['款名']=='云雾条纹翻领衬衫'
    click('libPreview');okay();nextbatch()
    load([item('02',b)]);click('check')
    assert '3 / 5' in L('.bindLine').first.inner_text()
    L('#rowImages .photoEvidence').wait_for()
    assert '00127' in L('#rowImages .photoEvidence').inner_text() and '尚未配款' in L('#rowImages .photoEvidence').inner_text()
    shot('13-practice-unbound')
    click('tab','[data-tab="all"]')
    click('select','[data-row="F01S01-2"]')
    L('#rowImages img[src]').nth(4).wait_for()
    assert '库内缩略图' in L('#rowImages').inner_text() and '00127' in L('#rowImages').inner_text()
    click('compareOpen')
    L('#compareLarge[src]').wait_for()
    page.keyboard.press('Escape')
    click('select','[data-row="F01S02-3"]')
    L('#rowImages img[src]').first.wait_for()
    assert '00082' in L('#rowImages').inner_text() and '库内缩略图' in L('#rowImages').inner_text()
    print('PASS 跨批 SKU 与同店同日的商品编号显示正确的库内缩略图',flush=True)
    click('matchPending');click('matchPick')
    assert '原图一致' in dialog(),dialog()
    click('visionRow')
    assert '00127' in L('.matchTile').first.inner_text() and '图片相似' in dialog()
    shot('14-practice-query')
    click('matchChoose','[data-style="00127"]');click('matchSet')
    click('matchPick');assert '00082' in L('.matchTile').first.inner_text(),dialog()
    click('matchChoose','[data-style="00082"]');click('matchSet')
    assert '5 / 5' in L('.bindLine').first.inner_text()
    click('tab','[data-tab="all"]')
    click('select','[data-row="F01S01-3"]')
    L('#rowImages img[src]').nth(5).wait_for()
    assert L('#rowImages .compareGroup').count()==2 and '原表图片' in L('#rowImages').inner_text() and '库内缩略图' in L('#rowImages').inner_text()
    shot('14b-compare')
    print('PASS 原表主图和库内款图分组并列',flush=True)
    click('delivery')
    z=readzip(get('download'))
    assert [r['配款']['款号']for r in rows(z,'标准记录.jsonl')]==['00127','00127','00127','00082','00082']
    click('libPreview');okay();nextbatch()
    click('libEntry');click('libItem','[data-style="00127"]')
    assert '设计评审' in dialog() and '退回验货' in dialog() and '商品日表' in dialog()
    shot('15-practice-card');click('close')
    click('libLock');enter(True,'先表后图')
    load([csv(first)]);click('confirmFields');click('check');click('delivery');click('libPreview');okay();nextbatch()
    L('#photos').set_input_files([{'name':'后到的图片.zip','mimeType':'application/zip','buffer':args.images.read_bytes()}])
    L('[data-do="check"]').first.wait_for();wait()
    L('#supplementImages img[src]').nth(4).wait_for()
    assert '00127' in L('#supplementImages').inner_text()
    click('sampleNext');L('#supplementImages img[src]').first.wait_for()
    assert '00082' in L('#supplementImages').inner_text() and L('#supplementImages img').count()==1
    click('samplePrev');click('check')
    L('#supplementImages img[src]').nth(4).wait_for()
    assert '已配图 2 款' in L('.photoLine').inner_text()
    click('delivery');z=readzip(get('download'))
    assert len(rows(z,'款式图片.jsonl'))==6 and len(rows(z,'标准记录.jsonl'))==0
    click('libPreview');assert '0 条未配款' not in dialog()
    okay();nextbatch()
    click('libEntry');click('libManage');assert '6 张可用于看图找款' in dialog(),dialog()
    checkdata=readzip(get('libExport'))
    assert len(rows(checkdata,'有效记录.jsonl'))==3 and len(rows(checkdata,'款式档案.jsonl'))==2
    # 第一款原有两张平铺、两张上身、一张细节。补一张上身照，不能要求改为第二张细节。
    with zipfile.ZipFile(root/'工作台'/'示例'/'多视角'/'原图.zip') as extra:
        additions=[extra.read(n) for n in extra.namelist() if extra.read(n) not in pngs.values()]
    assert len(additions)>=2
    load([pic('00127_模特上身多视角03.png',additions[0])]);click('check')
    L('#supplementImages img[src]').nth(5).wait_for()
    assert '本次补图' in L('#supplementImages').inner_text() and '库内缩略图' in L('#supplementImages').inner_text()
    print('PASS 单独补交图片时可切款，新增图片与原库缩略图分开核对',flush=True)
    click('delivery');click('libPreview')
    assert L('[data-choice]').count()==0 and L('[data-do=libSave]').is_enabled(),dialog()
    okay();nextbatch()
    click('libEntry');click('libManage')
    after=rows(readzip(get('libExport')),'款式档案.jsonl')
    photos=next(c['款图'] for c in after if c['款号']=='00127')
    assert len(photos)==6 and [p['序号'] for p in photos if p['图片类型']=='模特上身多视角']==[1,2,3]
    assert hashlib.sha256(additions[0]).hexdigest() in {p['SHA256'] for p in photos}
    load([pic('00127_模特上身多视角04.png',additions[1])]);click('check')
    click('delivery');click('libPreview')
    assert '款图已满 6 张' in dialog() and L('[data-do=libSave]').is_disabled(),dialog()
    assert L('#libIndex').count()==0
    L('[data-choice]').first.select_option('new');wait()
    assert L('#libIndex').is_checked() and L('[data-do=libSave]').is_enabled(),dialog()
    L('[data-choice]').first.select_option('old');wait()
    assert L('#libIndex').count()==0
    assert '不会新建空批次' in dialog() and L('[data-do=libSave]').is_disabled(),dialog()
    click('close');nextbatch()
    click('libEntry');click('libManage')
    assert rows(readzip(get('libExport')),'款式档案.jsonl')==after
    print('PASS 五张后可直接补任意上身照，第七张必须确认，保留旧图后累计档案不变',flush=True)
    load([pic('DSC42.png',photo)]);click('check')
    click('visionHome');click('visionLoose');click('matchChoose','[data-style="00127"]')
    assert L('#newAngle').input_value()=='正面平铺图'
    click('visionAssign');assert '已配图 1 款' in L('.photoLine').inner_text()
    click('undo');assert '未配款 1 处' in L('.photoLine').inner_text()
    click('redo');click('delivery');click('libPreview')
    assert L('[data-do=libSave]').is_disabled() and '不会新建空批次' in dialog(),dialog()
    print('PASS 首批只交表，次批只补图片 ZIP，库内仍为 3 条色码，单独照片可再确认或撤销',flush=True)
    assert not issues,issues
    print('PASS 内嵌练习和随包原件一致，非字面表头、6 张图、跨批 3/5 自动、同一行主图及标题确认至 5/5，款下回查',flush=True)
def capacity(p,folder):
    global page,L
    start(p,folder);enter(True)
    tab=page
    watch(ctx.new_page());enter(False);old=page
    page=tab;L=page.locator
    t=time.perf_counter()
    load([args.capacity.resolve()]);click('check');click('delivery');click('libPreview')
    assert '120000' in dialog().replace(',',''),dialog()
    t1=time.perf_counter();okay();t2=time.perf_counter()
    assert '15000' in L('.openBar').inner_text().replace(',','')
    click('libEntry');click('libManage');saved=get('libBackup')
    print('PASS 12 万色码，1.5 万款，导入预览、加密保存及另存备份',round(t1-t,2),round(t2-t1,2),round(time.perf_counter()-t2,2),'秒，备份',len(saved),'字节',flush=True)
    page=old;L=page.locator
    load([csv(master2)]);click('check');click('delivery');click('libPreview')
    click('libSave',expected_error=True);assert '其他页面已更改' in dialog(),dialog()
    print('PASS 同库另一真实窗口落后，事务阻止旧页面覆盖',flush=True)
    ctx.close();start(p,folder);t=time.perf_counter()
    enter(False);click('libEntry');L('#libText').fill('S-0119999');click('libSearch')
    assert L('.libCard').count()==1 and '0015000' in L('.libCard').first.inner_text()
    print('PASS 重开并按最后一行 SKU 查历史',round(time.perf_counter()-t,2),'秒',flush=True)
    ctx.close();start(p,folder.parent/'verify')
    click('libEntry');click('libImport')
    L('#libRestore').set_input_files({'name':'虚构.galaxy','mimeType':'application/octet-stream','buffer':saved})
    L('#libPass').fill(passcode);t=time.perf_counter();click('libUnlock')
    assert '15000' in L('.openBar').inner_text().replace(',','')
    load([csv('仓代号,检验批,SKU编码,实退量,实检量,可复架量\nW,01,S-0000000,1,1,1\nW,02,S-0119999,3,3,1')])
    click('check');click('delivery');pack=readzip(get('download'))
    assert [r['配款']['款号'] for r in rows(pack,'标准记录.jsonl')]==['0000001','0015000']
    print('PASS 大库异配置恢复，首末 SKU 自动配款和交付',round(time.perf_counter()-t,2),'秒',flush=True)
    click('libPreview');okay();click('libEntry');click('libManage')
    cumulative=readzip(get('libExport'))
    assert len(cumulative['有效记录.jsonl'].splitlines())==120002
    assert len(cumulative['款式档案.jsonl'].splitlines())==15000
    assert len(cumulative['未配款.jsonl'])==0
    assert not issues,issues
    print('PASS 累计业务导出 120002 条，15000 份款式档案，无外部请求和页面错误',flush=True)
master2='款号,SKU编码,颜色,尺码\n9999999,SKY01,深蓝,S'
with sync_playwright() as p,tempfile.TemporaryDirectory(prefix='galaxy-offline-check-') as t:
    try:(capacity if args.capacity else practice if args.practice else test)(p,Path(t)/'session')
    except Exception:
        if 'page' in globals()and not page.is_closed():
            print('PAGE',L('body').inner_text()[:820],'ISSUES',issues)
            if L('dialog[open]').count():print('DIALOG',dialog()[:800])
            shot('failure')
        raise
    finally:
        if 'ctx'in globals():ctx.close()
