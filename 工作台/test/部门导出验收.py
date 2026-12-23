"""仅在断网浏览器里用公开演练表核对部门选择、原表定位和三种分区交付。"""
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile
from argparse import ArgumentParser
from playwright.sync_api import sync_playwright
import json

root=Path(__file__).resolve().parents[2]
cli=ArgumentParser()
cli.add_argument('--app',type=Path,default=root/'OpenFuZhuang.html')
cli.add_argument('--shots',type=Path)
cli.add_argument('--browser',default='chrome')
args=cli.parse_args()
examples=root/'数据准备'/'示例'/'部门演练'
files=[str(examples/(name+'.xlsx')) for name in ('01_业务部门演练','02_财务演练_虚构','03_人事演练_虚构')]

with sync_playwright() as pw:
    browser=pw.chromium.launch(channel=args.browser,headless=True)
    tab=browser.new_page(locale='zh-CN',accept_downloads=True,offline=True,viewport=dict(width=1440,height=1024))
    errors=[]
    tab.on('pageerror',lambda e:errors.append(str(e)[:130]))
    tab.on('request',lambda r:errors.append(r.url[:45]) if r.url.startswith(('http:','https:')) else None)
    tab.set_default_timeout(24000)
    q=tab.locator
    def wait():
        q('#view[aria-busy="false"]').wait_for()
    def act(name):
        q('[data-do="'+name+'"]:visible').first.click()
        wait()
    def switch(code):
        q('[data-do=source][data-part="'+code+'"]').click()
        wait()
        return q('#view').inner_text()
    def widths():
        for width in [320,390,768,1024,1366,1440]:
            tab.set_viewport_size(dict(width=width,height=1024))
            assert tab.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),width
    def shot(name):
        if args.shots:
            args.shots.mkdir(parents=True,exist_ok=True)
            tab.evaluate('window.scrollTo(0,0)')
            tab.mouse.move(1,1)
            tab.screenshot(path=str(args.shots/(name+'.png')))
    try:
        tab.goto(args.app.resolve().as_uri(),timeout=75000)
        q('#dropzone').wait_for()
        if q('[data-do=departmentSheets]').count():
            act('departmentSheets')
            shot('departments')
            act('close')
        q('#files').set_input_files(files)
        wait()
        assert q('[data-do=source]').count()==32
        assert '还有 ' not in q('#view h1').first.inner_text()
        assert '款号和开发号' not in switch('F01S10')
        assert '渠道SKU、产品标识至少选一项' in q('#view').inner_text()
        a=switch('F01S13')
        assert 'E 列 S、F 列 M、G 列 L' in a and 'H 列合计' in a
        assert q('#tableKind').is_disabled()
        assert not q('[data-map=订货日]').is_disabled()
        widths()
        tab.wait_for_function("""()=>{
            const e=document.querySelector('.sources .selected');
            const a=e.getBoundingClientRect(),b=e.parentElement.getBoundingClientRect();
            return a.top>=b.top-2&&a.bottom<=b.bottom+2;
        }""",timeout=3000)
        shot('order-matrix')
        ledger=switch('F02S03')
        assert '合并第 2、3 行' in ledger and '001201' not in ledger and '110.3' not in ledger
        assert '受限列' in ledger and '受限列' in switch('F03S02')
        act('check')
        act('delivery')
        widths()
        for z,n,sheets in [('common',31,26),('finance',4,4),('staff',2,2)]:
            q('[data-do=zone][data-zone="'+z+'"]').click()
            wait()
            with tab.expect_download() as item:act('download')
            with ZipFile(BytesIO(item.value.path().read_bytes())) as archive:
                assert archive.testzip() is None
                summary=json.loads(archive.read('批次.json'))
                assert summary['zone']==z and summary['stats']['ok']==n and len(summary['sources'])==sheets
                if z=='common':
                    matrix=next(s for s in summary['sources'] if s['table']=='M07')
                    assert matrix['map']['订货件数']==[5,6,7]
                    raw=''.join(archive.read(p).decode('utf8') for p in archive.namelist() if p.endswith(('.jsonl','.json','.csv')))
                    assert '00127-P-S' in raw and not any(x in raw for x in ['Course05','GL01','Class01','12543.61'])
        assert not errors,errors
        print('PASS',args.browser,'公开演练 32 张表，核对原始尺码列、双层借贷及 31 / 4 / 2 三个交付分区，零外部请求')
    finally:
        browser.close()
