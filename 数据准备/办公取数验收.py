"""使用纯模拟授权和回执测试本机页面。不会调用平台、打开真实登录或读取企业数据。"""
import argparse
import re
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
driver.providers=()=>{scans++;return Object.fromEntries(Object.entries(platforms).map(([k,p])=>[k,{...p,installed:scans>1,mode:k==='feishu'?'personal':'cli'}]))};
driver.connect=async(s,signal,link,show,personal)=>{
  if(s==='feishu'){
    if(!personal)throw Error('missing user choice');
    await link('https://accounts.feishu.cn/oauth/v1/device/verify?flow_id=fixture&user_code=TEST-DEMO');
    await new Promise(r=>setTimeout(r,1450));
  }
  if(s==='dingtalk'){
    link('https://login.dingtalk.com/oauth2/auth?client_id=test&response_type=code&redirect_uri=http%3A%2F%2F127.0.0.1%3A54321%2Fcallback');
    await new Promise(r=>setTimeout(r,1600));
  }
  if(s==='wecom'){
    link('https://work.weixin.qq.com/ai/qc/gen?scode=DEMO');
    show(Array(29).fill('01'.repeat(14)+'0'));
    await new Promise(r=>setTimeout(r,1600));
  }
  return true;
};
const opts={autoLaunch:false,root:process.argv[1],driver,sendConsent:async()=>true,launch:async p=>{},preset:input.tables.map(({source})=>({source}))};
console.log((await createOffice(opts)).address);
"""
def launch(tab,tmp):
    proc=subprocess.Popen(['node','--input-type=module','-e',host,str(tmp)],cwd=args.root,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    address=proc.stdout.readline().decode().strip()
    assert address.startswith('http://127.0.0.1:')
    tab.goto(address)
    tab.locator('#connect').wait_for()
    assert '#' not in tab.url
    assert tab.locator('#demo').count()==0
    expect(tab.locator('.portal')).to_have_count(3)
    expect(tab.locator('#personalNote')).to_contain_text('持续访问')
    expect(tab.locator('#pick')).to_be_hidden()
    if args.shots:
        tab.screenshot(path=args.shots/'office.png',full_page=True,animations='disabled')
    for width in (320,375,390,540,620,680,720,768,885,950,1024,1280,1440):
        tab.set_viewport_size({'width':width,'height':940})
        assert tab.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),width
    tab.locator('#connect-feishu').click()
    expect(tab.locator('#retryTools')).to_be_visible()
    tab.locator('#retryTools').click()
    expect(tab.locator('#retryTools')).to_be_hidden()
    for source in ['feishu','dingtalk','wecom']:
        tab.locator('#connect-'+source).click()
        if source=='feishu':
            expect(tab.locator('#intro')).to_contain_text('请在飞书里')
            expect(tab.locator('#authLink')).to_be_visible()
            assert len(tab.context.pages)==1
        if source=='dingtalk':
            tab.locator('#authLink').wait_for()
            expect(tab.locator('#authLink')).to_have_attribute('rel','noreferrer noopener')
            expect(tab.locator('#intro')).to_contain_text('请在钉钉里')
        if source=='wecom':
            expect(tab.locator('#wecomQr')).to_be_visible()
            expect(tab.locator('#intro')).to_contain_text('手机企业微信')
            expect(tab.locator('#authLink')).to_be_hidden()
            assert tab.locator('#wecomQr').evaluate("e=>e.getContext('2d').getImageData(9,0,1,1).data[0]===0")
        tab.locator('#pick').wait_for()
        assert not tab.locator('#authLink').get_attribute('href')
        assert tab.locator('#wecomQr').evaluate('e=>e.hidden&&e.width===0')
        if source!='wecom':tab.locator('#switch').click()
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
        expect(q('#folder')).to_be_visible()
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
        print('PASS 三平台入口、多链接粘贴、歧义处理、登录和确认、每批重确认、沿用及清除、打开核对表与 12 档宽度')
    finally:
        if proc.poll() is None:
            proc.terminate()
            proc.wait(timeout=10)

def inspect_archive(tab,tmp):
    server="""
import {createOffice} from './数据准备/office-service.mjs';
import {archiveFixture} from './数据准备/office-archive-fixture.mjs';
const {driver}=archiveFixture();
const asset=driver.asset;
driver.asset=async(t,f,...opts)=>f?Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64'):asset(t,f,...opts);
let refreshed=false;
driver.capabilities=()=>({table:true,media:true,document:refreshed,broader:true,directory:true});
driver.connect=async(s,signal,onLink,onQr,personal,renew)=>{
    if(!personal||s!=='feishu')throw Error();
    if(renew)refreshed=true;
    return true;
};
console.log((await createOffice({driver,full:true,desktop:true,autoLaunch:false,root:process.argv[1],launch:async target=>{
  if(target!=='https://example.test/?id=001'&&!target.startsWith(process.argv[1]))throw Error();
}})).address);
"""
    proc=subprocess.Popen(['node','--input-type=module','-e',server,str(tmp)],cwd=args.root,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    q=tab.locator
    try:
        address=proc.stdout.readline().decode().strip()
        assert address.startswith('http://127.0.0.1:')
        tab.goto(address)
        q('#connect-feishu').click()
        expect(q('#fullMode')).to_have_attribute('aria-pressed','true')
        expect(q('#accountInfo')).to_contain_text('附件下载')
        q('#moreFeishu').click()
        expect(q('#accountInfo')).to_contain_text('附件下载 · 文档正文')
        expect(q('#moreFeishu')).to_be_hidden()
        q('#brand').fill('DEMO')
        q('#tables input').first.fill('https://demo.feishu.cn/base/TestA?table=tblDemo&view=vewDemo')
        q('#add').click()
        q('#tables input').last.fill('https://demo.feishu.cn/docx/demoDocs')
        expect(q('#tables .kind').last).to_have_value('document')
        def widths():
            for width in (320,390,780,1280):
                tab.set_viewport_size({'width':width,'height':900})
                assert tab.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),width
        widths()
        q('#headers').click()
        expect(q('#confirm')).to_be_visible()
        expect(q('#columns')).to_contain_text('仅正文')
        expect(q('#columns')).not_to_contain_text('负责人')
        expect(q('#download')).not_to_be_checked()
        expect(q('#read')).to_be_disabled()
        widths()
        tab.reload()
        expect(q('#confirm')).to_be_visible()
        q('#back').click()
        expect(q('#headers')).to_be_enabled()
        q('#headers').click()
        expect(q('#confirm')).to_be_visible()
        q('#download').check()
        q('[aria-label="读取列 款式图片"]').uncheck()
        expect(q('#fileChoice')).to_be_hidden()
        q('[aria-label="读取列 款式图片"]').check()
        expect(q('#download')).not_to_be_checked()
        q('#download').check()
        q('#accept').check()
        q('#read').click()
        expect(q('#done')).to_be_visible()
        expect(q('#openBook')).to_contain_text('资料索引')
        expect(q('#binding')).to_contain_text('1 篇文档')
        widths()
        q('#openBook').click()
        expect(q('#archivePreview')).to_be_visible()
        expect(q('#archivePreview table tbody tr')).to_have_count(1)
        q('#archivePreview select').select_option('2')
        expect(q('#archivePreview .vDoc')).to_contain_text('示例工艺说明')
        q('#archivePreview [data-page=links]').click()
        expect(q('#archivePreview a.vLink')).to_have_attribute('href','https://example.test/?id=001')
        expect(q('#archivePreview a.vLink')).to_have_attribute('rel','noopener noreferrer nofollow')
        with tab.expect_response(lambda r:r.url.endswith('/local') and r.request.method=='POST' and r.request.post_data_json.get('action')=='web') as res:
            q('#archivePreview a.vLink .vUrl').click()
        assert res.value.json()=={'opened':True}
        assert len(tab.context.pages)==1
        q('#archivePreview [data-page=files]').click()
        expect(q('#archivePreview .vImage img')).to_have_attribute('src',re.compile('^data:image/png;base64,'))
        tab.wait_for_function("()=>!!document.querySelector('#archivePreview .vImage img')?.naturalWidth")
        q('#archivePreview .vImage').click()
        expect(q('#archivePreview dialog')).to_be_visible()
        q('#archivePreview dialog button').click()
        widths()
        q('#archivePreview .vHead button').click()
        q('#openDir').click()
        expect(q('#folder')).to_be_visible()
        q('#close').click()
        expect(q('#heading')).to_contain_text('已结束')
        assert proc.wait(timeout=12)==0
        data=json.loads(next(tmp.glob('资料_*/资料库.json')).read_text('utf8'))
        assert data['summary']['documents']==data['summary']['files']==1
        print('PASS 桌面资料模式、表格和正文同批、重载和返回、单独确认下载、打开索引和 4 档宽度')
    finally:
        if proc.poll() is None:
            proc.terminate()
            proc.wait(timeout=10)

def inspect_whole_file(tab,tmp):
    server="""
import {createOffice} from './数据准备/office-service.mjs';
import {archiveFixture} from './数据准备/office-archive-fixture.mjs';
const {driver}=archiveFixture();
console.log((await createOffice({driver,full:true,autoLaunch:false,root:process.argv[1]})).address);
"""
    q=tab.locator
    for source,url in [('feishu','https://demo.feishu.cn/base/Demo123?table=tblOne&view=vewFiltered'),
                       ('dingtalk','https://alidocs.dingtalk.com/i/nodes/demoBase'),
                       ('wecom','https://doc.weixin.qq.com/smartsheet/demoDoc')]:
        proc=subprocess.Popen(['node','--input-type=module','-e',server,str(tmp/source)],cwd=args.root,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
        try:
            address=proc.stdout.readline().decode().strip()
            assert address.startswith('http://127.0.0.1:')
            tab.goto(address)
            q('#connect-'+source).click()
            q('#brand').fill('DEMO')
            q('#allSheets').check()
            expect(q('#add')).to_be_hidden()
            expect(q('#tables input')).to_have_count(1)
            q('#tables input').fill(url)
            q('#headers').click()
            expect(q('#heading')).to_contain_text('3 张子表')
            expect(q('.file-sheet')).to_have_count(3)
            expect(q('#columns')).to_contain_text('面辅料')
            if source=='feishu':
                tab.reload()
                expect(q('.file-sheet')).to_have_count(3)
                q('#back').click()
                expect(q('#allSheets')).to_be_checked()
                expect(q('#tables input')).to_have_count(1)
                q('#headers').click()
                expect(q('#confirm')).to_be_visible()
            for width in (320,390,1280):
                tab.set_viewport_size({'width':width,'height':900})
                assert tab.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),width
            expect(q('#read')).to_be_disabled()
            q('#accept').check()
            q('.file-sheet summary').first.click()
            q('[aria-label="读取列 说明"]').first.uncheck()
            expect(q('#accept')).not_to_be_checked()
            q('#accept').check()
            q('#read').click()
            expect(q('#done')).to_be_visible()
            expect(q('#binding')).to_contain_text('发现 3 张子表，已读取 3 张')
            q('#close').click()
            assert proc.wait(timeout=10)==0
            out=json.loads(next((tmp/source).glob('资料_*/资料库.json')).read_text('utf8'))
            assert out['summary']['read']==3
            assert '说明' not in out['tables'][0]['rows'][0]['values'] and '说明' in out['tables'][1]['rows'][0]['values']
        finally:
            if proc.poll() is None:
                proc.terminate()
                proc.wait(timeout=10)
    print('PASS 三平台单文件展开、逐表核对、返回和重载、合并交付')

def inspect_departments(tab,tmp,source):
    server="""
import {createOffice} from './数据准备/office-service.mjs';
import {choiceFixture} from './数据准备/office-archive-fixture.mjs';
const {driver}=choiceFixture();
const list=driver.listOfficeFiles;
driver.listOfficeFiles=async(s,team,mode,cursor,signal,word)=>{
  if(s==='dingtalk'&&team==='设计开发'){
    if(mode==='documents')throw Error('模拟列表异常');
    if(mode==='search'&&word==='样衣')return list(s,team,mode,cursor,signal);
    return {entries:[],next:'',omitted:0};
  }
  return list(s,team,mode,cursor,signal);
};
import {join} from 'node:path';
import {mkdir} from 'node:fs/promises';
const custom=join(process.argv[1],'测试保存 & 资料');
await mkdir(custom,{recursive:true});
let choices=0;
const selectFolder=async()=>++choices===2?null:custom;
let first=true;
const raw=driver.read;
driver.read=async(s,a,...rest)=>{
  const reply=await raw(s,a,...rest);
  if(s==='feishu'&&a[1]==='GET'){
    reply.data.total=reply.data.items.length;
    reply.data.page_token=reply.data.items.at(-1).field_id;
    if(first){first=false;reply.data.total++}
  }
  return reply;
};
console.log((await createOffice({driver,full:true,autoLaunch:false,openWecom:async()=>true,selectFolder,root:process.argv[1],launch:async()=>{}})).address);
"""
    proc=subprocess.Popen(['node','--input-type=module','-e',server,str(tmp)],cwd=args.root,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    q=tab.locator
    try:
        address=proc.stdout.readline().decode().strip()
        assert address.startswith('http://127.0.0.1:')
        tab.goto(address)
        def white():
            assert tab.evaluate("getComputedStyle(document.body).backgroundColor")== 'rgb(255, 255, 255)'
        expect(q('#selectFolder')).to_be_visible()
        white()
        expect(q('#resetFolder')).to_be_hidden()
        expect(q('#savePath')).to_have_text(str(tmp))
        q('#selectFolder').click()
        expect(q('#savePath')).to_contain_text('测试保存 & 资料')
        q('#selectFolder').click()
        expect(q('#saveMessage')).to_contain_text('取消')
        expect(q('#savePath')).to_contain_text('测试保存 & 资料')
        q('#resetFolder').click()
        expect(q('#savePath')).to_have_text(str(tmp))
        expect(q('#resetFolder')).to_be_hidden()
        tab.evaluate("""() => {
          window.busyShown=false;
          const busy=document.getElementById('busy');
          new MutationObserver(()=>{if(!busy.hidden)window.busyShown=true}).observe(busy,{attributes:true,attributeFilter:['hidden']});
        }""")
        q('#connect-'+source).click()
        expect(q('#teams')).to_be_visible()
        assert not tab.evaluate('window.busyShown')
        white()
        expect(q('#connectedName')).to_contain_text('已连接')
        expect(q('#flow [aria-current=step]')).to_have_text('选部门')
        expect(q('#departmentGrid button')).to_have_count(15)
        expect(q('#needBrowse')).to_be_hidden()
        expect(q('#intro')).to_contain_text({'feishu':'飞书','dingtalk':'钉钉','wecom':'企业微信'}[source])
        expect(q('#brand')).to_be_hidden()
        q('#manual').click()
        expect(q('#brand')).to_be_visible()
        q('#showTeams').click()
        expect(q('#brand')).to_be_hidden()
        q('[data-team="team8"]').click()
        expect(q('#picking')).to_be_visible()
        if source=='dingtalk':
            p=q('#filePicker').locator
            expect(p('#retryBack')).to_be_visible()
            expect(p('#dingWord')).to_be_visible()
            p('#dingWord').fill('无结果')
            p('#dingWord').press('Enter')
            expect(p('#library')).to_be_visible()
            expect(p('#files button')).to_have_count(0)
            p('#dingWord').fill('样衣')
            p('#dingSearch button').click()
            expect(p('#files')).to_contain_text('部门档案')
            p('#files button').first.click()
            expect(p('#scope')).to_be_visible()
            p('#back').click()
            expect(p('#dingWord')).to_have_value('样衣')
            p('#dingManual').click()
            expect(q('#brand')).to_be_visible()
            expect(q('#allSheets')).to_be_checked()
            expect(q('#tables select').first).to_have_value('dingtalk')
            expect(q('#tables input').first).to_have_value('')
            q('#showTeams').click()
        else:q('#cancelPicker').click()
        expect(q('#teams')).to_be_visible()
        for w in (320,390,880,1280):
            tab.set_viewport_size({'width':w,'height':900})
            assert tab.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
        q('[data-team="team7"]').click()
        expect(q('#picking')).to_be_visible()
        page=tab
        expect(q('#pickerLink')).to_have_count(0)
        assert len(tab.context.pages)==1
        assert tab.url==address.split('#')[0]
        p=q('#filePicker').locator
        expect(p('#files')).to_contain_text('商品档案')
        white()
        expect(q('#flow [aria-current=step]')).to_have_text('选表格')
        expect(q('#heading')).to_contain_text({'feishu':'飞书多维表格','dingtalk':'我的文档','wecom':'企业微信智能表格'}[source])
        assert '#' not in page.url
        assert p('input:not([type=checkbox]):visible').count()==(1 if source=='dingtalk' else 0)
        for w in (320,410,880):
            page.set_viewport_size({'width':w,'height':805})
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
        expect(p('#files')).not_to_contain_text('不可见的普通文件')
        if source=='wecom':
            expect(p('#syncInfo')).to_contain_text('一分钟')
            p('#openWecom').click()
            assert len(tab.context.pages)==1
            expect(p('#files button').first).to_contain_text('新打开的款式表',timeout=14000)
            expect(p('#scope')).to_be_hidden()
            p('#refresh').click()
            expect(p('#files button')).to_have_count(1)
        else:expect(p('#sync')).to_be_hidden()
        p('#more').click()
        expect(p('#files button')).to_have_count(2)
        if source=='feishu':
            p('[data-mode="mine"]').click()
            expect(p('#files')).to_contain_text('我的款式档案')
        else:
            expect(p('[data-mode="mine"]')).to_have_count(0)
            expect(p('[data-mode="topic0"]')).to_have_text('商品')
            p('[data-mode="topic0"]').click()
            expect(p('#files')).to_contain_text('部门档案')
        p('#files button').first.click()
        if source=='feishu':
            expect(q('#intro')).to_contain_text('商品色码」字段第 1 页')
            expect(p('#approve')).to_be_hidden()
            p('#retryChoose').click()
        expect(p('#sheets details')).to_have_count(3)
        expect(q('#flow [aria-current=step]')).to_have_text('核对子表')
        p('#back').click()
        p('[data-mode="documents"]' if source=='dingtalk' else '[data-mode="recent"]').click()
        expect(p('#files')).to_contain_text('商品档案')
        p('#files button').first.click()
        expect(p('#sheets')).to_contain_text('商品色码')
        p('#download').check()
        q('#selectFolder').click()
        expect(q('#savePath')).to_contain_text('测试保存 & 资料')
        expect(p('#download')).to_be_checked()
        white()
        # 此时尚未读取资料。断开空的测试目录，确认不会换目录写入或丢失选表。
        selected=tmp/'测试保存 & 资料'
        assert selected.resolve().parent==tmp.resolve()
        selected.rmdir()
        p('#approve').click()
        expect(q('#savePath')).to_contain_text('不可用')
        expect(p('#approve')).to_be_visible()
        expect(p('#download')).to_be_checked()
        expect(p('#sheets')).to_contain_text('商品色码')
        assert not selected.exists() and not list(tmp.glob('资料_*'))
        selected.mkdir()
        q('#selectFolder').click()
        expect(q('#savePath')).to_contain_text('测试保存 & 资料')
        expect(p('#download')).to_be_checked()
        page.reload()
        expect(q('#savePath')).to_contain_text('测试保存 & 资料')
        expect(p('#approve')).to_be_visible()
        expect(p('#download')).not_to_be_checked()
        assert not list(tmp.glob('资料_*'))
        assert not list((tmp/'测试保存 & 资料').glob('资料_*'))
        for w in (320,390,413,510,680,880,1280):
            page.set_viewport_size({'width':w,'height':900})
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
        p('#approve').click()
        expect(q('#done')).to_be_visible()
        expect(q('#todo')).to_contain_text('按部门标准清洗 4 行')
        expect(q('#todo')).to_contain_text('2 行已基础清洗')
        expect(q('#todo')).to_contain_text('商品企划与运营')
        white()
        expect(q('#saveLocation')).to_be_hidden()
        expect(q('#root')).to_have_text(str(tmp/'测试保存 & 资料'))
        expect(q('#flow [aria-current=step]')).to_have_text('看结果')
        expect(q('#totals button')).to_have_count(5)
        for key in ('read','tags','files','links','issues'):
            q('#totals [data-page='+key+']').click()
            expect(q('#archivePreview [data-page='+key+']')).to_have_attribute('aria-pressed','true')
            expect(q('#top')).to_be_hidden()
            white()
            q('#archivePreview .vHead button').click()
            expect(q('#done')).to_be_visible()
        assert len(tab.context.pages)==1
        q('#close').click()
        assert proc.wait(timeout=10)==0
        assert not list(tmp.glob('资料_*'))
        out=next((tmp/'测试保存 & 资料').glob('资料_*'))
        assert (out/'查看本批资料.html').is_file()
        assert (out/'部门清洗'/'业务资料.xlsx').is_file()
        assert (out/'部门清洗'/'基础清洗待核.xlsx').is_file()
        data=json.loads((out/'资料库.json').read_text('utf8'))
        assert len(data['tables'])==3 and all(t['source']==source for t in data['tables'])
        assert data['summary']['read']==6 and data['summary']['file']['read']==3
        print('PASS',source,'部门入口、无链接无填写、列表翻页、选表、全文件标准与基础清洗')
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
    tab.context.route('**/*',route)
    tab.set_default_timeout(7000)
    for source in ['feishu','dingtalk','wecom']:
        inspect_departments(tab,Path(folder).resolve()/'department'/source,source)
    inspect_whole_file(tab,Path(folder).resolve())
    inspect_archive(tab,Path(folder).resolve())
    inspect(tab,Path(folder).resolve())
    print('PASS',args.browser,browser.version,'模拟环境，外部请求',len(outside),'页面错误',len(errors))
    browser.close()
    assert not errors and not outside,errors[:2]
