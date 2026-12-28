"""在离线 Chrome 验证首次使用。默认使用AI 生成示例和虚构的短表。"""
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile
from io import BytesIO
import argparse
import json
import subprocess
import sys
from openpyxl import load_workbook
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[2]
parser=argparse.ArgumentParser()
parser.add_argument('--app',type=Path,default=ROOT/'OpenFuZhuang.html')
parser.add_argument('--browser',default='chrome')
parser.add_argument('--shots',type=Path)
parser.add_argument('--pink',action='store_true',help='核对显式指定的本机案例，只把截图放在本机案例目录')
args=parser.parse_args()
widths=[320,360,390,540,700,750,751,768,820,900,901,960,1024,1180,1280,1440,1920]

def run(p,tmp):
    browser=p.chromium.launch(channel=args.browser,headless=True)
    ctx=browser.new_context(offline=True,locale='zh-CN',accept_downloads=True,device_scale_factor=1.5 if args.shots else 1,
                            viewport={'width':1280,'height':900})
    tab=ctx.new_page()
    tab.set_default_timeout(18000)
    errors=[]
    tab.on('pageerror',lambda e:errors.append(str(e)[:130]))
    tab.on('request',lambda r:errors.append(r.url[:60]) if r.url.startswith(('http:','https:')) else None)
    q=tab.locator

    def wait():
        q('#view[aria-busy="false"]').wait_for()
        if q('#dlgTitle').count() and q('#dlgTitle').inner_text()=='这一步需要核对':
            raise AssertionError(q('#dialog').inner_text())

    def op(name):
        return q('[data-do="'+name+'"]:visible').first

    def act(name):
        op(name).click()
        wait()

    def reset():
        act('clear')
        if q('dialog[open]').count():act('yesClear')
        q('#dropzone').wait_for()
        assert not q('#inspectFirst').is_checked()

    def capture(name,height,width=1280):
        if not args.shots:return
        args.shots.mkdir(parents=True,exist_ok=True)
        tab.set_viewport_size({'width':width,'height':height})
        tab.mouse.move(0,0)
        tab.screenshot(path=args.shots/(name+'.png'),animations='disabled')
        tab.set_viewport_size({'width':1280,'height':900})

    def fit(phase):
        for w in widths:
            tab.set_viewport_size({'width':w,'height':850})
            bad=tab.evaluate("""() => {
              const bad=[];
              for (const e of [document.documentElement,...document.querySelectorAll(
                '.gxMast,.gxActions,.gxPages,.importActions,.delivery,.styleProof,.startMode,dialog[open],.deptFiles,.compareGrid')])
                if(e.clientWidth&&e.scrollWidth>e.clientWidth+1) bad.push([e.className,e.scrollWidth,e.clientWidth])
              const boxes=[...document.querySelectorAll('.gxMast a,.gxMast b,.gxMark,.gxMast button:not([hidden])')]
                .map(n=>n.getBoundingClientRect())
              if(boxes.some((r,i)=>boxes.slice(i+1).some(b=>r.left<b.right&&r.right>b.left&&r.bottom>b.top&&r.top<b.bottom)))bad.push('header')
              return bad
            }""")
            assert not bad,(phase,w,bad)
        tab.set_viewport_size({'width':1280,'height':900})

    def download(action):
        with tab.expect_download() as event:action()
        f=event.value
        return f.suggested_filename,f.path().read_bytes()

    def upload(text):
        q('#files').set_input_files({'name':'商品.csv','mimeType':'text/csv','buffer':text.encode('utf-8-sig')})
        wait()

    def step(n):
        q('[data-step="%d"][aria-current="step"]'%n).wait_for()

    def pictures():
        tab.wait_for_function("""()=>{const ims=[...document.querySelectorAll('#cardImages img')];
            return ims.length===5&&ims.every(e=>e.complete&&e.naturalWidth>0)}""")

    try:
        tab.goto(args.app.resolve().as_uri(),timeout=65000)
        q('#dropzone').wait_for()
        assert not q('#inspectFirst').is_checked()
        assert ('粉色短款外套' if args.pink else '细条纹宽袖夹克') in q('#lookTitle').inner_text()
        fit('入口')
        capture('start',858)
        if op('departmentSheets').count():
            assert not q('a[href="./index.html"]').count()
            act('departmentSheets')
            fit('部门清单')
            forms=q('dialog [data-do=downloadSheet]').all()
            assert len(forms)==14
            src=ROOT/'数据准备'
            names=set()
            for i in range(len(forms)):
                # 避免同一标签页在一秒内连点十余次触发下载限流。第二批从新打开的单文件页领取。
                if i==7:
                    tab.reload(timeout=65000)
                    q('#dropzone').wait_for()
                    act('departmentSheets')
                name,actual=download(q('dialog [data-do=downloadSheet]').nth(i).click)
                if i<13:
                    assert (src/'部门清单'/name).read_bytes()==actual
                    names.add(name)
                else:
                    assert name.endswith('.zip') and len(names)==13
                    with ZipFile(BytesIO(actual)) as z:
                        assert z.testzip() is None and len(z.namelist())==23
                        assert z.read('服装企业取数清单.xlsx')==(src/'服装企业取数清单.xlsx').read_bytes()
                        assert all(z.read('部门清单/'+n)==(src/'部门清单'/n).read_bytes() for n in names)
                        assert len([n for n in z.namelist() if n.startswith('虚构演练/')])==5
                        assert z.read('虚构演练/05_客服与直播演练.xlsx')==(src/'示例/部门演练/05_客服与直播演练.xlsx').read_bytes()
                        assert z.read('虚构演练/04_单款复盘演练.xlsx')==(src/'示例/部门演练/04_单款复盘演练.xlsx').read_bytes()
            act('close')
            print('PASS 单文件离线领取 13 部门及清单演练包，与公开文件一致')
        else:
            assert q('a[href="./index.html"]').count()==1 and (args.app.parent/'index.html').is_file()
        act('caseTry')
        step(4)
        pictures()
        fit('示例')
        assert '6'==q('.delivery .headcount').inner_text()
        assert '3 个色码' in q('.styleProof').inner_text() and len(q('.story .event').all())==2
        assert ('小狗刺绣' if args.pink else '前襟加了绳结') in q('.story').inner_text() and not op('libAdopt').count()
        capture('result',1028)
        act('styleTags')
        q('.tgAi[data-state="proposed"]:visible').wait_for(timeout=45000)
        assert q('.tgRoles [aria-checked=true]').count()==0
        assert q('.tgFeatures [aria-pressed=true]').count()
        q('.tgThumbs button').nth(1).click()
        assert q('.tgThumbs button').nth(1).get_attribute('aria-pressed')=='true'
        tab.wait_for_function("()=>{const i=document.querySelector('.tgShow img');return i&&i.complete&&i.naturalWidth>0}")
        capture('tags',832)
        tab.keyboard.press('8')
        tab.keyboard.press('Space')
        q('.tgEnd:visible').wait_for()
        q('[data-tag="exit"]:visible').first.click()
        q('#tagRoom').wait_for(state='detached')
        assert '动销款' in q('.story').inner_text()
        name,data=download(lambda:act('excel'))
        assert name in q('#downloadReceipt').inner_text() and 'Ctrl + J' in q('#downloadReceipt').inner_text()
        book=load_workbook(BytesIO(data),read_only=True)
        assert book.sheetnames[0]=='使用说明'
        assert {'评审回顾','款式打标','款式图片','B02','D01'}<=set(book.sheetnames)
        assert book['B02'].max_row==4 and book['款式图片'].max_row==6 and book['D01'].max_row==3
        assert '动销款' in str(list(book['款式打标'].values))
        archive=tmp/'示例.zip'
        archive.write_bytes(download(lambda:act('download'))[1])
        subprocess.run([sys.executable,'-B',str(ROOT/'工作台/独立复核.py'),str(archive)],check=True)
        with ZipFile(archive) as z:
            meta=json.loads(z.read('批次.json'))
            assert meta['scope']=='DEMO-JK001' and meta['stats']['ok']==6
            assert meta['binding']['bound']==2 and meta['photos']['photos']==5
        reset()
        print('PASS 一次进入示例，六条数据、五图、两次评审、本机预选、人工角色、导出及独立复核')
        # 通过用户粘贴事件送入制表符文本，不访问系统剪贴板。
        text='款号\tSKU编码\t颜色\t尺码\n00127\t0012701\t蓝色\tS\n00127\t0012702\t蓝色\tM'
        tab.evaluate("""text=>{const d=new DataTransfer();d.setData('text/plain',text);
          document.body.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:d}))}""",text)
        wait()
        step(4)
        assert '00127' in q('.styleProof').inner_text() and 'JK001' not in q('#view').inner_text()
        assert op('photos').count()==1 and q('#cardImages').count()==0
        name,data=download(lambda:act('excel'))
        x=load_workbook(BytesIO(data),read_only=True)
        assert x['B02'].max_row==3 and '00127' in str(list(x['B02'].values))
        q('[data-step="2"]').click()
        step(2)
        assert q('#tableKind').is_disabled()
        act('unlock')
        assert q('#tableKind').is_enabled() and op('pick').is_visible()
        act('check')
        step(3)
        reset()
        act('paste')
        q('#paste').fill('只复制一格')
        act('readPaste')
        assert '表头' in q('#pasteHint').inner_text()
        q('#paste').fill(text)
        act('readPaste')
        step(4)
        reset()
        print('PASS 粘贴、保留前导零、可选补图、回看及手动调整；示例不会留在业务结果里')
        upload(text.replace('\t',',').replace('款号','货号'))
        step(2)
        assert '「货号」需要你确认' in q('#view').inner_text()
        assert q('select[data-map="款号"]').input_value()==''
        assert q('details#mapOptions:not([open])').count()==1
        fit('goods')
        tab.evaluate("window.scrollTo(0,0)")
        capture('columns',640)
        act('check')
        assert not op('excel').count()
        assert q('select[data-map="款号"]').evaluate('e=>e===document.activeElement')
        q('select[data-map="款号"]').select_option('0')
        wait()
        act('check')
        step(3)
        assert q('[data-tab="ok"] strong').inner_text()=='2'
        reset()
        upload('款号,SKU编码,颜色,尺码,未识别的备注\n00127,0012701,蓝色,M,模拟')
        step(2)
        assert '忽略' in q('#view').inner_text()
        reset()
        upload('主体代号,渠道,期间,款号,版次,统计口径,净收入,成本,渠道费\nAC,线上,2026-09,A,V1,结算,7395,495.29,45')
        step(2)
        assert not op('excel').count()
        reset()
        upload('款号,SKU编码,颜色,尺码\n00127,0012701,蓝色,\n00127,0012702,蓝色,M')
        step(3)
        assert q('[data-tab="hold"] strong').inner_text()=='1'
        q('[data-cell="尺码"]').fill('S')
        act('edit')
        assert q('[data-tab="hold"] strong').inner_text()=='0'
        act('delivery')
        step(4)
        assert q('.headcount').inner_text()=='2'
        assert not errors,errors
        print('PASS 货号歧义、遗漏列、财务表先核对，待核行不直接交付，17 档宽度，零外部请求')
    finally:browser.close()

if __name__=='__main__':
    with TemporaryDirectory(prefix='ofz-intake-test-') as d,sync_playwright() as pw:
        run(pw,Path(d))
