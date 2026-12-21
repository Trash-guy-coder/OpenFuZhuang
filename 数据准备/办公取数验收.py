"""使用纯模拟授权和回执测试本机页面。不会调用平台、打开真实登录或读取企业数据。"""
import argparse
import json
import subprocess
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
P = argparse.ArgumentParser()
P.add_argument('--browser', default='chrome', choices=['chrome','msedge'])
P.add_argument('--shots', type=Path)
P.add_argument('--root', type=Path, default=ROOT)
args = P.parse_args()
if args.shots:
    args.shots.mkdir(parents=True,exist_ok=True)
host = """
import {createOffice} from './数据准备/office-service.mjs';
import {exercise} from './数据准备/office-batch.mjs';
import {platforms} from './数据准备/office-cli.mjs';
const {driver,input}=exercise();
let scans=0;
driver.providers=()=>{scans++;return Object.fromEntries(Object.entries(platforms).map(([k,p])=>[k,{...p,installed:scans>1}]))};
driver.login=async(s,signal,link)=>{link('https://work.weixin.qq.com/ai/qc/gen?scode=DEMO');await new Promise(r=>setTimeout(r,1650))};
const opts={autoLaunch:false,root:process.argv[1],driver,launch:async p=>{},preset:input.tables.map(({source,report})=>({source,report}))};
console.log((await createOffice(opts)).address);
"""
def launch(tab,tmp):
    proc=subprocess.Popen(['node','--input-type=module','-e',host,str(tmp)],cwd=args.root,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    address=proc.stdout.readline().decode().strip()
    assert address.startswith('http://127.0.0.1:')
    tab.goto(address)
    tab.locator('#pick').wait_for()
    assert '#' not in tab.url
    first=tab.locator('#access details').first
    assert tab.locator('#access details').count()==3
    first.locator('summary').click()
    assert 'npm install -g @larksuite/cli' in first.inner_text()
    tab.locator('#access').get_by_text('已安装，重新检测').first.click()
    expect(tab.locator('#access details')).to_have_count(0)
    expect(tab.locator('#access button')).to_have_count(3)
    return proc

def inspect(tab,tmp):
    q=tab.locator
    def shot(name):
        if args.shots:
            tab.screenshot(path=args.shots/(name+'.png'),full_page=True,animations='disabled')
    def sizes(section):
        for w in [320,375,390,540,620,680,768,885,950,1024,1280,1440]:
            tab.set_viewport_size({'width':w,'height':970})
            assert tab.evaluate('document.body.scrollWidth<=innerWidth+1'),(section,w)
            if w in [390,1280]:shot(section+str(w))
        tab.set_viewport_size({'width':1280,'height':980})
    def close(proc):
        q('#close').click()
        expect(q('#heading')).to_contain_text('已结束')
        assert proc.wait(timeout=12)==0
    proc=launch(tab,tmp)
    try:
        q('#demo').click()
        q('#confirm').wait_for()
        expect(q('#read')).to_have_text('模拟整理 3 张表 →')
        expect(q('#accept')).to_be_hidden()
        if args.shots:
            tab.set_viewport_size({'width':1280,'height':1120})
            top=q('footer').evaluate('el=>Math.floor(el.getBoundingClientRect().top + scrollY)')
            assert q('#root').evaluate('el=>el.getBoundingClientRect().top+scrollY')>=top
            tab.screenshot(path=args.shots/'office.png',clip={'x':0,'y':0,'width':1280,'height':top-2},animations='disabled')
        q('#read').click()
        q('#done').wait_for()
        expect(q('#heading')).to_contain_text('模拟整理完成')
        close(proc)
        proc=launch(tab,tmp)
        expect(q('#headers')).to_be_disabled()
        q('#brand').fill('DEMO')
        q('#tables input').nth(0).fill('https://demo.feishu.cn/base/example?table=tblA&view=vewA')
        q('#tables input').nth(1).fill('DemoBase')
        q('#tables input').nth(2).fill('DemoSheet')
        q('#tables input').nth(3).fill('s3_demo')
        q('#tables input').nth(4).fill('验货')
        sizes('start')
        q('#access button').last.click()
        q('#authLink').wait_for()
        expect(q('#authLink')).to_have_attribute('rel','noreferrer noopener')
        expect(q('#headers')).to_be_visible(timeout=6000)
        expect(q('#authLink')).not_to_have_attribute('href','https://work.weixin.qq.com/ai/qc/gen?scode=DEMO')
        expect(q('#headers')).to_be_enabled()
        q('#headers').click()
        q('#confirm').wait_for()
        expect(q('#read')).to_be_disabled()
        expect(q('#sheet1 [data-key="原因"]')).to_have_value('评审理由')
        expect(q('#accept')).not_to_be_checked()
        sizes('confirm')
        q('#back').click()
        q('#headers').click()
        q('#confirm').wait_for()
        q('#accept').check()
        expect(q('#read')).to_be_enabled()
        q('#sheet0 summary').click()
        field=q('#sheet0 [data-key="尺码"]')
        field.select_option('颜色')
        expect(q('#accept')).not_to_be_checked()
        q('#accept').check()
        expect(q('#read')).to_be_disabled()
        field.select_option('尺码')
        q('#remember').check()
        q('#accept').check()
        q('#read').click()
        q('#done').wait_for()
        sizes('result')
        expect(q('#heading')).to_have_text('本批整理完成')
        assert q('#totals b').all_inner_texts()==['6','5','1','0','0']
        assert '已配 3 条' in q('#binding').inner_text()
        assert '袖口太宽' not in q('body').inner_text()
        folder=Path(q('#folder').inner_text())
        assert folder.parent==tmp and (folder/'本批完成.json').is_file()
        assert (folder/'整理结果'/'common.zip').is_file()
        assert len(list(folder.glob('*_核对.json')))==3
        assert 'DEMO' in (tmp/'选表范围.local.json').read_text('utf8')
        close(proc)
        proc=launch(tab,tmp)
        q('#useLast').click()
        expect(q('#brand')).to_have_value('DEMO')
        q('#brand').fill('AnotherBrand')
        expect(q('#tables input').first).to_have_value('')
        expect(q('#headers')).to_be_disabled()
        q('#useLast').click()
        q('#headers').click()
        q('#confirm').wait_for()
        expect(q('#accept')).not_to_be_checked()
        q('#back').click()
        q('#forget').click()
        expect(q('#prior')).to_be_hidden()
        expect(q('#brand')).to_have_value('')
        expect(q('#tables input').first).to_have_value('')
        expect(q('#headers')).to_be_disabled()
        assert json.loads((tmp/'选表范围.local.json').read_text('utf8')) is None
        close(proc)
        assert len(list(tmp.glob('批次_*')))==1
        print('PASS 三表模拟、登录和确认、映射变更、每批重确认、沿用及清除、导出文件与 12 档宽度')
    finally:
        if proc.poll() is None:
            proc.terminate()
            proc.wait(timeout=10)

with tempfile.TemporaryDirectory(prefix='ofz-test-') as folder, sync_playwright() as p:
    browser=p.chromium.launch(channel=args.browser,headless=True)
    tab=browser.new_page(viewport={'width':1280,'height':980})
    errors=[];outside=[]
    tab.on('pageerror',lambda e:errors.append(str(e)))
    def route(r):
        if not r.request.url.startswith('http://127.0.0.1:'):
            outside.append(True)
            r.abort()
        else:r.continue_()
    tab.route('**/*',route)
    tab.set_default_timeout(7000)
    inspect(tab,Path(folder))
    print('PASS',args.browser,browser.version,'模拟环境，外部请求',len(outside),'页面错误',len(errors))
    browser.close()
    assert not errors and not outside,errors[:2]
