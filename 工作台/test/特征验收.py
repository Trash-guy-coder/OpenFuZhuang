"""本机端到端验收。仅读取项目示例或指定的同结构示例，所有临时资料均在隔离目录。"""
import argparse
import hashlib
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
from zipfile import ZipFile
import openpyxl
from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parents[2]
ap = argparse.ArgumentParser()
ap.add_argument('--tags',type=Path,default=ROOT/'款式打标.html')
ap.add_argument('--app',type=Path,default=ROOT/'工作台.html')
ap.add_argument('--agent',type=Path,default=ROOT)
SAMPLES=ROOT/'工作台'/'示例'
DEFAULT_CASE=SAMPLES/'实拍'/'04_示例款图.xlsx'
ap.add_argument('--case',type=Path,default=DEFAULT_CASE)
ap.add_argument('--shots',type=Path)
ap.add_argument('--pink',action='store_true',help='解压出的私用粉色示例，仅用于验证该示例')
ap.add_argument('--python',type=Path,help='带 Pillow 的本机 Python，不填则优先用系统解码')
ap.add_argument('--bulk',action='store_true')
ap.add_argument('--large',type=Path,help='大文件样本.py 以 --count 100 --rows 120000 生成的目录')
ap.add_argument('--browser',default='chrome')
args=ap.parse_args()


def showcase(tone,kind):
    body='M112 59Q140 82 168 59L216 83L267 243L237 255L197 153L200 294Q140 321 80 294L83 153L43 255L13 243L64 83Z'
    accent='<path d="M111 62Q140 97 169 62M84 282Q140 305 197 282" stroke="#444" stroke-width="2" opacity=".4" fill="none"/>'
    fill=tone
    pattern=''
    if kind=='STAR':
        accent+='<path d="M140 108L154 154L196 154L161 181L179 230L140 201L101 230L119 181L84 154L126 154Z" fill="#faed87" stroke="#9e2d40" stroke-width="5"/>'
    if kind=='LOGO':accent+='<path d="M160 126Q157 112 167 115Q177 112 174 126L167 132Z" fill="#ffe491" stroke="#372810"/>'
    if kind=='BAND':
        pattern='<pattern id="p" width="30" height="32" patternUnits="userSpaceOnUse"><rect width="30" height="32" fill="'+tone+'"/><rect width="30" height="13" fill="#faf2dc"/></pattern>';fill='url(#p)'
    if kind=='SALT':
        pattern='<pattern id="p" width="28" height="28" patternUnits="userSpaceOnUse"><rect width="28" height="28" fill="'+tone+'"/>'+''.join(f'<circle cx="{(i*17.23)%28:.1f}" cy="{(i*22.37)%28:.1f}" r="1.35" fill="{["#eacfb8","#705341","#efe5df","#c7b2a0"][i%4]}"/>' for i in range(200))+'</pattern>';fill='url(#p)'
    if kind=='ASYM':
        body='M105 59Q140 96 168 55L216 83L267 252L237 262L197 153L199 194L85 322L84 119L68 143L13 98L75 67Z'
        accent='<path d="M112 75Q188 92 173 76M82 187Q126 163 208 104M84 196Q166 141 208 104" fill="none" stroke-width="3" stroke="#513e53"/>'
    return f'<style>body{{margin:0}}</style><svg xmlns="http://www.w3.org/2000/svg" width="560" height="720" viewBox="0 0 280 360"><rect width="280" height="360" fill="#f6f6f4"/><defs>{pattern}</defs><g transform="translate(0,-6)"><path d="{body}" stroke="#372f37" stroke-width="2" fill="{fill}"/>{accent}</g></svg>'


def synthetic(p,root):
    p.set_viewport_size(dict(width=560,height=720))
    rows=['款号,款式角色']
    with ZipFile(root/'原图.zip','w') as z:
        def add(style,kind,color):
            p.set_content(showcase(color,kind))
            z.writestr(style+'_正面平铺图.png',p.screenshot(animations='disabled'))
            rows.append(style+',利润款')
        for i,color in enumerate(['#634760','#507f7c','#bd7e58']):
            for kind in ['EMPTY','LOGO','STAR','BAND','SALT','ASYM']:
                add(kind+str(i),kind,color)
        for i in range(31):
            add('EXTRA%02d'%i,'BAND','#%02x536a'%(36+i*5))
    (root/'清单.csv').write_text('\n'.join(rows),encoding='utf-8-sig')
    # 本测试生成的 49 张虚构图逐一登记，另测无授权时不识别。
    with ZipFile(root/'原图.zip') as z:
        permissions=['素材代号,授权版次,文件版本,授权依据,用途,权限范围,到期日,款号,文件摘要']
        for i,name in enumerate(z.namelist()):
            permissions.append(f'EX{i},V1,V1,SYNTH,内部预览、本机识别,内部预览、本机识别,2099-01-01,{name.split("_")[0]},{hashlib.sha256(z.read(name)).hexdigest()}')
    (root/'练习授权.csv').write_text('\n'.join(permissions),encoding='utf-8-sig')
    return [root/'清单.csv',root/'原图.zip',root/'练习授权.csv']


def extract(file):
    book=openpyxl.load_workbook(io.BytesIO(file.read_bytes()),read_only=True,data_only=True)
    rows=list(book['款式打标'].values)
    book.close()
    return rows


def check(browser,root):
    scope='DEMO'
    flags=['--day','2026-12-21','--scope',scope]
    if args.python:
        flags+=['--python',str(args.python.resolve())]
    def run(name,*files,opts=()):
        dest=root/name
        command=['node',str(args.agent.resolve()/'自动整理.mjs'),'--out',str(dest),*flags,*opts,*map(str,files)]
        proc=subprocess.run(command,cwd=args.agent.resolve(),capture_output=True,timeout=480)
        assert proc.returncode==0,(proc.returncode,proc.stdout[:220],proc.stderr[:120])
        data=json.loads(proc.stdout)
        assert json.loads((dest/'识别报告.json').read_bytes())==data
        return dest,data

    p=browser.new_page(offline=True,accept_downloads=True,viewport=dict(width=1440,height=890))
    p.set_default_timeout(35000)
    errors=[]
    p.on('pageerror',lambda e:errors.append(str(e)[:100]))
    p.on('request',lambda r:errors.append(r.url[:60]) if r.url.startswith(('http:','https:')) else None)
    p.on('dialog',lambda d:(errors.append(d.message[:40]),d.dismiss()))
    L,key=p.locator,p.keyboard.press
    def click(x):L('[data-tag="'+x+'"]:visible').first.click()
    def action(x):L('[data-do="'+x+'"]:visible').first.click()
    def state(x):L('.tgAi[data-state="'+x+'"]:visible').wait_for()
    def ready():p.wait_for_function('''()=>document.querySelectorAll(".tgThumbs img").length===5&&
          [...document.querySelectorAll(".tgThumbs img")].every(a=>!a.hidden&&a.complete&&a.naturalWidth)''')
    def jump(path):p.goto(path.resolve().as_uri())
    def selected():return L('.tgFeatures [aria-pressed=true] span').all_text_contents()
    def download(fn):
        with p.expect_download() as d:fn()
        return d.value.path()
    def shot(name):
        if args.shots:
            args.shots.mkdir(exist_ok=True,parents=True)
            p.mouse.move(0,0);p.screenshot(path=str(args.shots/(name+'.png')),animations='disabled',full_page=name!='workbench')
    def load(*files):
        L('#tagInput').set_input_files([str(f) for f in files])
        p.wait_for_function('''()=>document.querySelector("#tagLoad").hidden&&
          !document.querySelector(".tgContext").textContent.includes("演示批次")''')
    def sheet(name,feature=''):
        path=root/(name+'.csv')
        color='粉色' if local else '炭灰'
        path.write_text('款号,SKU编码,颜色,尺码,款名,款式角色,款式特征\n'+
                        f'JK001,0001,{color},S,示例款,利润款,{feature}\nJK001,0002,{color},M,示例款,利润款,{feature}',encoding='utf-8-sig')
        return path

    photo=args.case.resolve()
    before=hashlib.sha256(photo.read_bytes()).hexdigest()
    local=args.pink or photo.parent.name=='本地案例'
    known=sheet('有角色')
    labeled=sheet('两项齐全','结构款')
    jump(args.tags)
    state('proposed');ready()
    assert '基础款' in selected() and not L('.tgRoles [aria-checked=true]').count()
    if local:assert selected()==['基础款'] and '绣花' in L('.tgAi').text_content()
    print('示例首款预选',selected(),L('.tgAi span').text_content())
    for w,h in [(320,690),(360,800),(375,812),(390,844),(412,915),(480,860),(540,900),(640,800),(768,1024),(820,1180),(900,1080),(912,850),(1024,768),(1180,810),(1280,720),(1366,768),(1440,890),(1728,1117),(1920,1080)]:
        p.set_viewport_size(dict(width=w,height=h))
        assert p.evaluate('''()=>document.documentElement.scrollWidth<=innerWidth+1&&
         [...document.querySelectorAll('.tgContent,.tgPanel,.tgChoice,.tgNav,.tgAi,.tgFoot,.tgFeatures,.tgHint')].every(x=>x.scrollWidth<=x.clientWidth+1)'''),w
        if w==390:shot('mobile')
        if w==1440:shot('desktop')
    p.set_viewport_size(dict(width=1440,height=890))
    assert not extract(download(lambda:click('excel')))[1][1]
    key('8')
    initial=selected();key('3');state('draft');changed=selected()
    assert changed!=initial
    before_space=extract(download(lambda:click('excel')))[1]
    assert not before_space[1] and before_space[2]=='动销款' and not before_space[8]
    click('options');save=download(lambda:click('save'))
    p.reload();L('.tgCode').wait_for()
    L('.tgFile').set_input_files(save);state('draft')
    assert selected()==changed
    key('Space');key('v');state('reviewed')
    assert selected()==changed
    header,done=extract(download(lambda:click('excel')))[:2]
    assert header[8:]==('AI预选特征','特征复核','识别版本','特征待核','特征待核原因')
    assert done[1]=='、'.join(changed) and done[8:11]==('、'.join(initial),'修正','clip-style/1')
    assert len(done)==len(header) and not any(done[11:])
    print('PASS 19 档宽度，预选与草稿不入表，保留原建议、确认与回看、进度续接')

    # 白底合图和首页五视图分别核对。只有人工确认后的特征可以写进表。
    if photo==DEFAULT_CASE.resolve():
        combined=SAMPLES/'合图与多视角案例.xlsx'
        load(combined,known)
        state('proposed');ready()
        assert selected()==['图案款'] and '条格纹' in L('.tgAi').inner_text()
        assert not extract(download(lambda:click('excel')))[1][1]
        assert L('.tgRoles button:disabled').count()==3
        print('PASS 白底合图只预选图案款，未经确认不入表，原表角色锁定')
    load(photo,known)
    state('proposed');ready()
    assert L('.tgRoles button:disabled').count()==3
    key('7');assert L('.tgRoles [aria-checked=true]').text_content().endswith('利润款')
    shot('locked')
    key('Space')
    assert L('.tgEnd h2').text_content()=='全部标完'
    first=extract(download(lambda:click('excel')))[1]
    assert first[2:5]==('利润款','原表','人工补标') and first[9]=='确认'
    load(photo,labeled)
    L('.tgEnd:visible').wait_for()
    assert L('.tgEnd h2').text_content()=='无需补标'
    assert extract(download(lambda:click('excel')))[1][1:5]==('结构款','利润款','原表','原表')
    blank=root/'JK001_正面平铺图.png'
    draw=browser.new_page(offline=True,viewport=dict(width=256,height=256))
    draw.screenshot(path=blank)
    draw.close()
    permit=root/'空白图授权.csv'
    permit.write_text('素材代号,授权版次,文件版本,授权依据,用途,权限范围,到期日,款号,文件摘要\nBLANK,V1,V1,SYNTH,内部预览、本机识别,内部预览、本机识别,2099-01-01,JK001,'+hashlib.sha256(blank.read_bytes()).hexdigest(),encoding='utf-8-sig')
    load(known,blank,permit);state('uncertain')
    assert not selected() and '手动选择' in L('.tgAi').inner_text()
    key('Space')
    assert L('.tgEnd h2').text_content()=='全部标完'
    key('v');state('empty')
    row=extract(download(lambda:click('excel')))[1]
    assert not row[1] and row[9]=='留空'
    print('PASS 锁定原表角色，原表标签齐全不重复询问，空白占位图可留空')
    jump(args.app)
    L('#dropzone').wait_for()
    L('#inspectFirst').check()
    L('#files').set_input_files([str(photo),str(known)])
    L('#tableKind').wait_for()
    action('check')
    L('#records').wait_for()
    action('styleTags');state('proposed');ready()
    original=selected()
    key('3');state('draft')
    corrected=selected()
    assert original!=corrected
    key('Space');key('v');state('reviewed');ready()
    L('.tgThumbs button').nth(1).click()
    shot('workbench');click('exit')
    action('delivery')
    with ZipFile(download(lambda:action('download'))) as z:
        c=json.loads(z.read('款式证据.jsonl'))
        assert c['款式角色']=='利润款' and c['角色来源']=='原表'
        assert c['款式特征']==corrected and c['特征来源']=='人工补标'
        assert c['特征复核']==dict(model='clip-style/1',suggested=original)
    action('libAdopt')
    L('#libScope').fill('TESTVISION')
    L('#libPass').fill('本机临时验收用123')
    L('#libRepeat').fill('本机临时验收用123')
    action('libUnlock')
    L('[data-do="libSave"]').wait_for()
    action('libSave')
    L('#dlgTitle:has-text("已存入")').wait_for()
    action('close');action('libEntry');action('libManage')
    with ZipFile(download(lambda:action('libExport'))) as z:
        r=json.loads(z.read('款式特征复核.jsonl'))
        assert r['复核结果']=='修正' and r['人工确认特征']==corrected and r['AI预选特征']==original
        assert len(r['图片摘要'])==5
        book=openpyxl.load_workbook(io.BytesIO(z.read('款式目录.xlsx')),read_only=True)
        assert '特征复核' in book.sheetnames
        book.close()
    print('PASS 清洗时五图对照、人工修正入普通区，加密款式库导出复核记录')
    dest,report=run('候选',photo,known,opts=('--previews',))
    f=report['featureTags']
    assert report['styleTags']['pending']==0 and f['pending']==f['only']==f['analyzed']==f['suggested']==1 and f['images']==5
    with ZipFile(dest/'common.zip') as z:
        raw=json.loads(z.read('款式证据.jsonl'))
        assert raw['款式特征']==[] and not raw.get('特征复核')
    proposal=json.loads((dest/'款式特征建议.json').read_bytes())['items'][0]
    assert proposal['confirmed'] is False and proposal['style']=='JK001'
    jump(dest/'款式打标.html');state('proposed');ready()
    assert selected()==proposal['features']
    shot('assistant')
    key('4');state('draft');revision=selected()
    midway=download(lambda:click('save'))
    resumed,r=run('中途',photo,known,opts=('--previews','--labels',str(midway)))
    assert r['featureTags']['pending']==1 and r['featureTags']['verified']==0
    with ZipFile(resumed/'common.zip') as z:
        assert not json.loads(z.read('款式证据.jsonl'))['款式特征']
    jump(resumed/'款式打标.html');state('draft');ready()
    assert selected()==revision
    key('Space');labels=download(lambda:click('save'))
    done,report=run('确认',photo,known,opts=('--previews','--labels',str(labels)))
    f=report['featureTags']
    assert f['verified']==f['corrected']==1 and f['pending']==f['analyzed']==0 and not (done/'款式打标.html').exists()
    assert report['styleTags']['imported']==1
    with ZipFile(done/'common.zip') as z:
        after=json.loads(z.read('款式证据.jsonl'))
        assert after['款式特征']==revision and after['特征复核']['suggested']==proposal['features']
    subprocess.run([sys.executable,'-B',str(ROOT/'工作台'/'独立复核.py'),str(done/'common.zip')],check=True)
    skip,report=run('原表',photo,labeled)
    assert not (skip/'款式打标.html').exists() and not report['featureTags']['pending']
    vacant,report=run('空白图',known,blank,permit)
    assert report['featureTags']['uncertain']==1
    jump(vacant/'款式打标.html');state('uncertain');key('Space')
    empty=download(lambda:click('save'))
    cleared,r=run('选择留空',known,blank,permit,opts=('--labels',str(empty)))
    assert not r['featureTags']['pending'] and not (cleared/'款式打标.html').exists()
    with ZipFile(cleared/'common.zip') as z:
        assert json.loads(z.read('款式证据.jsonl'))['特征留空'] is True
    subprocess.run([sys.executable,'-B',str(ROOT/'工作台'/'独立复核.py'),str(cleared/'common.zip')],check=True)
    print('PASS 助手接收草稿后在同款续标，主动留空后不再提示')
    print('PASS 助手仅补特征，建议未混入业务包，原批回填和复核，原表已有标签跳过识别')

    if args.large:
        jump(args.tags)
        state('proposed')
        p.set_default_timeout(180000)
        load(args.large/'大色码.xlsx',args.large/'大款图.xlsx',args.large/'练习授权.csv')
        assert '15000' in L('.tgPosition').inner_text()
        assert L('.tgCode').inner_text()=='0000001'
        p.wait_for_function("()=>document.querySelectorAll('.tgThumbs img').length===6")
        p.wait_for_function("()=>['proposed','uncertain'].includes(document.querySelector('.tgAi').dataset.state)")
        assert L('.tgAi').get_attribute('data-state')=='uncertain'
        assert not selected()
        key('9');key('Space')
        # 第二款刚打开就点击，迟来的候选不能覆盖手选值。
        key('2');key('8')
        for _ in range(39):key('Space')
        assert L('.tgCode').inner_text()=='0000041' and not selected()
        for _ in range(39):key('v')
        assert L('.tgCode').inner_text()=='0000002'
        state('manual')
        assert selected()==['图案款']
        key('v')
        assert L('.tgCode').inner_text()=='0000001' and not selected()
        x=extract(download(lambda:click('excel')))
        assert len(x)==15001 and x[1][2]=='利润款' and not x[1][1] and x[2][1:3]==('图案款','动销款')
        assert x[-1][0]=='0015000' and not x[-1][1] and not x[-1][2]
        print('PASS 开启预选对照 12 万行和 295 MB 原表，随机噪声无预选，快翻 80 次手选不被覆盖')
    if args.bulk:
        canvas=browser.new_page(offline=True)
        files=synthetic(canvas,root)
        canvas.close()
        dest,rep=run('批量',*files)
        f=rep['featureTags']
        assert f['pending']==f['only']==49 and f['analyzed']==f['images']==48 and f['deferred']==1
        full,r=run('全量',*files,opts=('--all-features',))
        assert r['featureTags']['analyzed']==49 and r['featureTags']['deferred']==0
        items=json.loads((full/'款式特征建议.json').read_bytes())['items']
        assert items[:48]==json.loads((dest/'款式特征建议.json').read_bytes())['items']
        assert len(items)==49 and all(x['confirmed'] is False for x in items)
        tests={x['style']:x['features'] for x in items if not x['style'].startswith('EXTRA')}
        print('自绘图样实测',tests)
        assert len(tests)==18
        for i in range(3):
            for kind in ('LOGO','EMPTY'):assert tests[kind+str(i)]==['基础款']
            for kind,label in [('STAR','图案款'),('BAND','图案款'),('SALT','质感款'),('ASYM','结构款')]:
                assert label in tests[kind+str(i)],(kind,i)
            assert '图案款' not in tests['SALT'+str(i)]
        jump(args.tags)
        state('proposed')
        load(*files)
        verified=set()
        for _ in range(18):
            state('proposed')
            code=L('.tgCode').inner_text()
            assert code in tests and selected()==tests[code],(code,selected(),tests.get(code))
            verified.add(code)
            key('Space')
        assert len(verified)==18
        download(lambda:click('excel'))
        print('PASS 网页与助手 18 张自绘对照图的特征集合一致')
        jump(dest/'款式打标.html')
        L('.tgCode').wait_for()
        for _ in range(48):key('Space')
        state('missing')
        L('.tgExtras').set_input_files(str(files[1]))
        state('proposed')
        key('Space')
        assert L('.tgEnd h2').text_content()=='全部标完'
        labels=download(lambda:click('save'))
        _,rep=run('批量确认',*files,opts=('--labels',str(labels)))
        assert rep['styleTags']['imported']==rep['featureTags']['verified']==49
        assert not rep['featureTags']['pending']
        print('PASS 49 款按预算、全量、补原图识别与回填，18 张自绘对照图覆盖四类特征')
    assert hashlib.sha256(photo.read_bytes()).hexdigest()==before
    assert not errors,errors
    p.close()
    print('PASS 原表未改写，浏览器无外部请求、脚本错误或多余确认')


if __name__=='__main__':
    with sync_playwright() as pw,tempfile.TemporaryDirectory() as root:
        browser=pw.chromium.launch(channel=args.browser,headless=True)
        try:
            check(browser,Path(root))
        finally:
            browser.close()
