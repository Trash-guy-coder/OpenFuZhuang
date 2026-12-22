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
const read=driver.read;
driver.read=async(s,args)=>{
    const result=await read(s,args);
    if(s==='feishu'&&args[1]==='GET'&&args[2].includes('tblMix')){
        result.data.items.push(...['稿版','过稿时间','评审结果'].map((field_name,i)=>({field_id:'mix'+i,field_name,type:1})));
    }
    return result;
};
let scans=0;
driver.providers=()=>{scans++;return Object.fromEntries(Object.entries(platforms).map(([k,p])=>[k,{...p,installed:scans>1}]))};
driver.login=async(s,signal,link)=>{link('https://work.weixin.qq.com/ai/qc/gen?scode=DEMO');await new Promise(r=>setTimeout(r,1650))};
const opts={autoLaunch:false,root:process.argv[1],driver,launch:async p=>{},preset:input.tables.map(({source})=>({source}))};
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
    def paste(links):
        q('#tables input').first.evaluate("""(el,plain)=>{
          const dt=new DataTransfer();
          dt.setData('text/plain',plain);el.select();
          el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}));
        }""",'\n'.join(links))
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
        if args.shots:
            top=q('footer').evaluate('el=>Math.floor(el.getBoundingClientRect().top + scrollY)')
            assert not q('#folder').is_visible() and q('#root').evaluate('el=>el.getBoundingClientRect().top+scrollY')>=top
            tab.screenshot(path=args.shots/'office-result.png',clip={'x':0,'y':0,'width':1280,'height':top-2},animations='disabled')
        close(proc)
        proc=launch(tab,tmp)
        q('#brand').fill('DEMO')
        for _ in range(2):q('#tables button').last.click()
        links=['https://demo.feishu.cn/base/example?table=tblMix&view=vewA',
               'https://alidocs.dingtalk.com/i/nodes/DemoBase?tableId=DemoSheet',
               'https://doc.weixin.qq.com/smartsheet/s3_demo']
        paste([links[0],'https://demo.feishu.cn.invalid/base/bad'])
        expect(q('#notice')).to_contain_text('未添加')
        expect(q('#tables input').first).to_have_value('')
        paste(links*3)
        expect(q('#notice')).to_contain_text('超过')
        expect(q('#tables select')).to_have_count(1)
        q('#tables input').first.fill(links[2])
        expect(q('#tables select')).to_have_value('wecom')
        paste(links)
        assert q('#tables select').evaluate_all('els=>els.map(el=>el.value)')==['feishu','dingtalk','wecom']
        expect(q('#firstStep')).to_contain_text('子表名称')
        q('#tables input').last.fill('验货')
        expect(q('#headers')).to_be_enabled()
        q('#headers').click()
        q('#confirm').wait_for()
        expect(q('#sheet0')).to_contain_text('符合多种资料')
        expect(q('#read')).to_be_disabled()
        sizes('ambiguous')
        q('#sheet1 summary').click()
        q('#sheet1 [data-key="原因"]').select_option('')
        q('#accept').check()
        expect(q('#read')).to_be_disabled()
        q('#sheet0 .report-choice select').select_option('B02')
        expect(q('#sheet0 h2')).to_have_text('商品色码表')
        expect(q('#sheet1 [data-key="原因"]')).to_have_value('')
        expect(q('#accept')).not_to_be_checked()
        q('#accept').check()
        expect(q('#read')).to_be_enabled()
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
        expect(q('#issues')).to_contain_text('可复架量不能大于实检量')
        expect(q('#issues')).to_contain_text('首条取数序号 2')
        expect(q('#openTags')).to_be_visible()
        for button in ['#openBook','#openTags','#openDir']:
            with tab.expect_response(lambda r: r.url.endswith('/local') and r.request.method=='POST') as res:
                q(button).click()
            assert res.value.json()=={'opened':True}
        q('#more summary').click()
        folder=Path(q('#folder').inner_text())
        assert folder.parent==tmp and (folder/'本批完成.json').is_file()
        assert (folder/'核对与标准表.xlsx').is_file()
        assert (folder/'整理结果'/'common.zip').is_file()
        assert len(list(folder.glob('*_核对.json')))==3
        assert 'DEMO' in (tmp/'选表范围.local.json').read_text('utf8')
        detail=tab.context.browser.new_page(offline=True,accept_downloads=True)
        detail.route('http://**/*',lambda r:r.abort())
        detail.route('https://**/*',lambda r:r.abort())
        detail.goto((folder/'整理结果'/'款式打标.html').as_uri())
        expect(detail.locator('.tgCode')).to_have_text('00127')
        detail.keyboard.press('8')
        detail.keyboard.press('Space')
        with detail.expect_download() as saved:
            detail.locator('[data-tag="save"]').first.click()
        choice=tmp/'已确认角色.json'
        saved.value.save_as(choice)
        detail.close()
        helper="import {runAgent} from './工作台/agent.mjs'; const {report:r}=await runAgent(['--input',process.argv[1],'--labels',process.argv[2],'--no-model','--out',process.argv[3]]);console.log(JSON.stringify([r.stats.read,r.styleTags.marked,r.styleTags.pending,r.day]));"
        updated=tmp/'补标后'
        proc2=subprocess.run(['node','--input-type=module','-e',helper,str(folder),str(choice),str(updated)],
                             cwd=args.root,capture_output=True,check=True)
        assert json.loads(proc2.stdout)==[6,1,0,json.loads((folder/'本批完成.json').read_text('utf8'))['day']]
        assert (updated/'common.zip').exists() and not (updated/'款式打标.html').exists()
        assert json.loads((folder/'本批完成.json').read_text('utf8'))['roles']==1
        print('PASS 在本机打标页按 8 和空格，原批次合并后待补 0 款，旧结果保持不变')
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
        expect(q('#sheet1')).to_contain_text('已沿用上次选列')
        q('#back').click()
        q('#forget').click()
        expect(q('#prior')).to_be_hidden()
        expect(q('#brand')).to_have_value('')
        expect(q('#tables input').first).to_have_value('')
        expect(q('#headers')).to_be_disabled()
        assert json.loads((tmp/'选表范围.local.json').read_text('utf8')) is None
        close(proc)
        assert len(list(tmp.glob('批次_*')))==1
        print('PASS 三表模拟、多链接粘贴、歧义处理、登录和确认、每批重确认、沿用及清除、打开核对表与 12 档宽度')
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
