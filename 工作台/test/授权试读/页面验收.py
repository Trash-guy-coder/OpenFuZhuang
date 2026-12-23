"""只接入本机模拟回执，拦截全部外站请求。不启动真实平台登录或真实取数。"""
import argparse
import json
import re
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

HERE = Path(__file__).resolve().parent
HOST = """
import {startTrial} from './main.mjs';
import {makeSheets} from './trial.mjs';
import {simulated} from './fixtures.mjs';
const sheets=makeSheets('SIMULATEAA');
const driver=simulated(sheets,{reverse:true});
const platform=process.argv[1]||undefined;
const trial=await startTrial({sheets,driver,platform,autoLaunch:false});
console.log(trial.address);
"""
LINKS = {
    'feishu': ('https://demo.feishu.cn/base/Example101?table=tblA&view=vewA',''),
    'dingtalk': ('DemoBase','DemoSheet'),
    'wecom': ('s3_demo','退回验货')
}

def exercise(browser, folder, platform, shots):
    process = subprocess.Popen(['node','--input-type=module','-e',HOST,platform],cwd=HERE,
                               stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    tab=browser.new_page(viewport={'width':1366,'height':900},accept_downloads=True)
    bad=[]
    tab.on('pageerror',lambda _err:bad.append('script'))
    try:
        address=process.stdout.readline().decode().strip()
        assert re.fullmatch(r'http://127\.0\.0\.1:\d+/#\w{64}',address)
        def restrict(route):
            if urlsplit(route.request.url).netloc==urlsplit(address).netloc:
                route.continue_()
            else:
                bad.append('outbound')
                route.abort()
        tab.route('**/*',restrict)
        tab.goto(address)
        get=lambda key:tab.locator('#'+key)
        expect(get('simulation')).to_be_visible()
        expect(get('pick')).to_be_visible()
        assert '#' not in tab.url
        ids=[platform] if platform else list(LINKS)
        assert tab.locator('#sources button').count()==len(ids)
        def fit(label):
            for width in (320,375,430,600,768,1024,1366):
                tab.set_viewport_size({'width':width,'height':900})
                assert tab.evaluate('document.documentElement.scrollWidth<=innerWidth'),(width,label)
                if shots and width in (375,1366):
                    tab.screenshot(path=str(shots/(label+'-'+str(width)+'.png')),full_page=True)
        fit((platform or 'all')+'-home')
        for n,key in enumerate(ids):
            get('select-'+key).click()
            expect(get('pick')).to_be_visible()
            expect(get('headers')).to_be_disabled()
            with tab.expect_download() as info:
                get('download').click()
            download=info.value
            assert download.suggested_filename.endswith('_授权试读.xlsx')
            assert download.path().read_bytes().startswith(b'PK')
            expect(get('notice')).to_contain_text('已准备')
            link,sheet=LINKS[key]
            get('address').fill(link)
            if sheet:get('sheet').fill(sheet)
            expect(get('headers')).to_be_disabled()
            get('identity').check()
            get('headers').click()
            expect(get('confirm')).to_be_visible()
            assert tab.locator('#fields li').count()==6
            expect(get('read')).to_be_disabled()
            if n==0:
                fit((platform or 'all')+'-columns')
                get('back').click()
                expect(get('pick')).to_be_visible()
                get('identity').check()
                get('headers').click()
                expect(get('confirm')).to_be_visible()
                expect(get('agree')).not_to_be_checked()
            get('agree').check()
            get('read').click()
            expect(get('done')).to_be_visible()
            assert get('stats').locator('b').all_text_contents()==['101','2','100' if key=='wecom' else '101','1' if key=='wecom' else '0']
            if n<len(ids)-1:
                get('next').click()
        if not platform:expect(get('combined')).to_contain_text('201')
        else:expect(get('combined')).not_to_be_visible()
        fit((platform or 'all')+'-done')
        with tab.expect_download() as info:
            get('save').click()
        receipt=json.loads(info.value.path().read_text(encoding='utf8'))
        assert receipt['simulated'] and set(receipt['results'])==set(ids)
        assert not re.search(r'Example101|DemoSheet|s3_demo|http|SIMULATEAA|DemoRecord|OFZ101',json.dumps(receipt))
        get('checkAgain').locator('summary').click()
        get('probe').click()
        expect(get('notice')).to_contain_text('仍能读取')
        get('close').click()
        expect(get('title')).to_have_text('试读已关闭')
        assert process.wait(timeout=6)==0 and not bad
    finally:
        tab.close()
        if process.poll() is None:
            process.terminate()
            process.wait(timeout=5)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser',default='chrome',choices=['chrome','msedge'])
    parser.add_argument('--shots',type=Path)
    args=parser.parse_args()
    if args.shots:args.shots.mkdir(parents=True,exist_ok=True)
    with sync_playwright() as pw, tempfile.TemporaryDirectory(prefix='ofz-trial-check-') as folder:
        browser=pw.chromium.launch(channel=args.browser,headless=True,downloads_path=folder)
        try:
            for key in ['',*LINKS]:
                exercise(browser,folder,key,args.shots)
                print('PASS',args.browser,key or '合测','模拟回执，7 档宽度，零外站请求和页面错误',flush=True)
        finally:
            browser.close()

if __name__=='__main__':
    main()
