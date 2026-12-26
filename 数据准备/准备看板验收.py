"""只使用临时目录、样例原表和模拟平台。验证老板、异地经办人、验收和重复交回。"""
from pathlib import Path
import argparse, json, tempfile, subprocess
from contextlib import contextmanager
from playwright.sync_api import sync_playwright, expect
p=argparse.ArgumentParser()
p.add_argument('--browser',choices=['chrome','msedge'],default='chrome')
p.add_argument('--shots',type=Path)
args=p.parse_args()
if args.shots:args.shots.mkdir(parents=True,exist_ok=True)
root=Path(__file__).resolve().parents[1]
host="""
import {createOffice} from './数据准备/office-service.mjs';
import {choiceFixture} from './数据准备/office-archive-fixture.mjs';
import {join} from 'node:path';
import {mkdir} from 'node:fs/promises';
const {driver}=choiceFixture();
const root=process.argv[1],sub=join(root,'资料 & 任务');
await mkdir(sub,{recursive:true});
const target=join(root,'设计组收件夹');
await mkdir(target,{recursive:true});
let calls=0;
const service=await createOffice({root,full:true,desktop:true,driver,autoLaunch:false,
 selectFolder:async()=>++calls===2?target:sub,launch:async()=>{},sendConsent:async()=>{throw Error('fixture')}});
console.log(service.address);
"""
@contextmanager
def desktop(browser,folder):
    service=subprocess.Popen(['node','--input-type=module','-e',host,str(folder)],stdout=subprocess.PIPE,stderr=subprocess.PIPE,cwd=root)
    context=browser.new_context(viewport={'width':1440,'height':930},accept_downloads=True,service_workers='block')
    page=context.new_page()
    page.set_default_timeout(6000)
    errors=[]
    try:
        address=service.stdout.readline().decode().strip()
        if not address.startswith('http://127.0.0.1:'):raise RuntimeError('本机模拟服务启动失败')
        origin=address.split('/#')[0]
        def route(req):
            if req.request.url.startswith(origin+'/'):return req.continue_()
            errors.append('unexpected network')
            req.abort()
        context.route('**/*',route)
        page.on('pageerror',lambda e:errors.append(str(e)[:170]))
        page.on('popup',lambda _:errors.append('unexpected application window'))
        page.goto(address)
        expect(page.locator('#prepGo')).to_be_visible()
        yield page
        # Edge 会将自身的下载浮层以独立的内部页面报告给 Playwright。
        app_pages=[p for p in context.pages if not (args.browser=='msedge' and p.url.startswith('edge://downloads-hub/'))]
        assert app_pages==[page],(args.browser,[(p.url.split('/')[2] if p.url.startswith('edge://') else p.url.split(':')[0],p.is_closed()) for p in context.pages])
        assert not errors,errors[:3]
        page.locator('#close').click()
        expect(page.locator('#prepWorkspace')).to_be_hidden()
        assert service.wait(timeout=6)==0
    except Exception:
        print('FAILED',args.browser,errors[:3],page.locator('#prepAlert,#notice').all_text_contents(),flush=True)
        shot(page,'failure')
        raise
    finally:
        context.close()
        if service.poll() is None:
            service.terminate()
            service.wait(timeout=8)
def shot(page,name):
    if args.shots:
        # 公开看板截图不展示本机目录，截取后恢复原布局。
        paths=page.locator('.pDispatch,.pSlot')
        if name.startswith('company-board'):
            paths.evaluate_all('nodes=>nodes.forEach(n=>n.hidden=true)')
            assert all(not path.is_visible() for path in paths.all())
        try:
            page.screenshot(path=str(args.shots/(name+'.png')),full_page=True,animations='disabled')
        finally:
            if name.startswith('company-board'):paths.evaluate_all('nodes=>nodes.forEach(n=>n.hidden=false)')
def check_widths(page,name):
    shot(page,name)
    for width in (320,375,420,720,768,1000,1366):
        page.set_viewport_size({'width':width,'height':830})
        assert page.evaluate('getComputedStyle(document.body).backgroundColor')=='rgb(255, 255, 255)'
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),(name,width)
        if width==375:shot(page,name+'-mobile')
    page.set_viewport_size({'width':1440,'height':930})
def choose(page,selector,file):
    with page.expect_file_chooser() as picker:
        page.locator(selector).click()
    picker.value.set_files(file)
def task(team):return '.pTask[data-team="'+team+'"]'
def detail(page,team):page.locator(task(team)+' button').click()
def click(page,id):page.locator('#'+id).click()

if __name__=='__main__':
    with tempfile.TemporaryDirectory(prefix='ofz-board-') as base,sync_playwright() as pw:
        base=Path(base).resolve()
        browser=pw.chromium.launch(channel=args.browser,headless=True,args=['--disable-background-networking','--disable-component-update','--disable-sync'])
        manager=base/'管理端'
        other=base/'岗位端'
        csv=base/'商品色码.csv'
        csv.write_text('款号,SKU编码,颜色,尺码\nA0001,A000101,黑色,M\nA0001,A000102,黑色,L\n',encoding='utf-8-sig')
        art=base/'改稿.csv'
        art.write_text('款号,稿版,过稿时间,评审结果,评审理由,款式标签\nA0002,V1,2026-11-10 11:00,通过,领口合适,质感款\n',encoding='utf-8-sig')
        receipt=base/'返回.json'
        with desktop(browser,manager) as page:
            q=page.locator
            check_widths(page,'home')
            click(page,'prepGo')
            expect(q('#prepNext')).to_be_visible()
            q('#prepCompanyName').fill('样衣工作室')
            check_widths(page,'setup')
            q('[data-pick=live]').click()
            click(page,'prepNext')
            expect(q('#prepAssign')).to_contain_text('9 份')
            q('[data-role=team9]').uncheck()
            q('[data-owner=team7]').fill('商品组')
            q('[data-owner=team8]').fill('商品组')
            click(page,'selectFolder')
            expect(q('#savePath')).to_contain_text('资料 & 任务')
            check_widths(page,'assign')
            q('.pRoutes summary').click()
            q('[data-route=team8]').click()
            expect(q('.pRoutes summary')).to_contain_text('另行投递 1 份')
            click(page,'prepAssign')
            expect(q('.pTask[data-team]')).to_have_count(8)
            expect(q('.pLarge')).to_have_text('0 / 8')
            check_widths(page,'board')
            carddir=next((manager/'资料 & 任务').glob('部门任务_*'))
            assert len(list(carddir.glob('*.html')))==8
            assert len(list((manager/'设计组收件夹').glob('*')))==1
            task_file=next((manager/'设计组收件夹').glob('设计开发_*'))
            assert task_file.read_bytes()==next(carddir.glob('设计开发_*')).read_bytes()
            assert '商品组' not in task_file.read_text('utf8')
            q('#prepOwner').select_option('商品组')
            expect(q('.pTask[data-team]')).to_have_count(2)
            q('#prepOwner').select_option('')
            detail(page,'team7')
            check_widths(page,'task')
            choose(page,'#prepLocal',art)
            expect(q('#prepSubmit')).to_be_disabled()
            click(page,'prepBack')
            choose(page,'#prepLocal',csv)
            expect(q('#prepSubmit')).to_be_enabled()
            check_widths(page,'file')
            click(page,'prepSubmit')
            expect(q('#prepReview')).to_be_visible()
            expect(q('#prepAnswer')).to_be_disabled()
            q('#prepTrace').check()
            q('#prepAnswer').check()
            check_widths(page,'review')
            click(page,'prepReview')
            expect(q('.pLarge')).to_have_text('1 / 8')
            expect(q(task('team7'))).to_have_attribute('data-status','done')
            page.reload()
            expect(q('#prepHint')).to_contain_text('1 / 8')
            click(page,'prepGo')
            detail(page,'team7')
            click(page,'prepOnline')
            expect(q('#prepName')).to_contain_text('商品色码')
            click(page,'connect-feishu')
            q('#filePicker #files button').first.click()
            expect(q('#filePicker #approve')).to_be_visible()
            q('#filePicker #approve').click()
            expect(q('#done')).to_be_visible()
            expect(q('#prepDone')).to_contain_text('看板')
            click(page,'prepAgain')
            expect(q('#connect-feishu')).to_be_visible()
            expect(q('#done')).to_be_hidden()
            click(page,'prepGo')
            expect(q(task('team7'))).to_have_attribute('data-status','review')
            expect(q('.pLarge')).to_have_text('0 / 8')
            detail(page,'team7')
            expect(q('.pIssues')).to_contain_text('基础清洗')
            expect(q('#prepTrace')).to_have_count(0)
            click(page,'prepBack')
            print('PASS 分工、岗位筛选、本机整理、验收、平台重新交表后待核',flush=True)
        with desktop(browser,other) as employee:
            choose(employee,'#prepInbox',task_file)
            expect(employee.locator('#prepWorkspace h1')).to_contain_text('设计开发')
            choose(employee,'#prepLocal',art)
            click(employee,'prepSubmit')
            expect(employee.locator('#saveTaskReceipt')).to_be_visible()
            with employee.expect_download() as result:click(employee,'saveTaskReceipt')
            result.value.save_as(receipt)
            summary=receipt.read_text('utf8')
            assert not any(key in summary for key in ('A0002','领口合适','样衣工作室','商品组','http','原表','改稿.csv'))
            assert not (other/'AI准备.local.json').exists()
            print('PASS 异地岗位打开任务单、原表不回传、汇总回执',flush=True)
        with desktop(browser,manager) as page:
            q=page.locator
            click(page,'prepGo')
            detail(page,'team7')
            click(page,'prepOpenResult')
            expect(q('#prepAlert')).to_contain_text('已请求打开')
            click(page,'prepBack')
            choose(page,'#prepCollect',receipt)
            click(page,'prepImportConfirm')
            expect(q(task('team8'))).to_have_attribute('data-status','confirm')
            choose(page,'#prepCollect',receipt)
            expect(q('#prepAlert')).to_contain_text('已经登记')
            detail(page,'team8')
            q('#prepTrace').check();q('#prepAnswer').check()
            click(page,'prepReview')
            check_widths(page,'progress')
            click(page,'prepEdit');click(page,'prepNext')
            click(page,'prepAssign')
            expect(q('.pLarge')).to_have_text('1 / 8')
            click(page,'prepNew')
            q('#prepCompanyName').fill('测试二组')
            click(page,'prepNext');click(page,'prepAssign')
            expect(q('.pLarge')).to_have_text('0 / 8')
            choose(page,'#prepCollect',receipt)
            expect(q('#prepAlert')).to_contain_text('不属于')
            q('[aria-label="切换企业"]').select_option(label='样衣工作室')
            expect(q('.pLarge')).to_have_text('1 / 8')
            print('PASS 重启与验收留存、重复回执和跨企业误交拦截、零外部请求',flush=True)
            # 一轮有一个待核，第二轮处理完同一岗位的两条记录。
            repair=base/'待核示例.csv'
            repair.write_text('款号,SKU编码,颜色,尺码\nA0001,A000101,黑色,M\nA0001,A000102,黑色,\n',encoding='utf-8-sig')
            detail(page,'team7');choose(page,'#prepLocal',repair);click(page,'prepSubmit')
            expect(q('.pCounts')).to_be_visible()
            click(page,'prepBack')
            click(page,'prepNextRound')
            q('#prepDue').fill('2027-01-08')
            click(page,'prepStartRound')
            expect(q('.pLarge')).to_have_text('0 / 8')
            choose(page,'#prepCollect',receipt)
            expect(q('#prepAlert')).to_contain_text('本轮任务')
            detail(page,'team7');choose(page,'#prepLocal',csv);click(page,'prepSubmit')
            q('#prepTrace').check();q('#prepAnswer').check()
            click(page,'prepReview')
            page.reload();click(page,'prepGo')
            expect(q('.pComparison')).to_contain_text('比上轮少 1 行')
            check_widths(page,'company-board')
            click(page,'prepHistory')
            expect(q('.pPanel .done')).to_have_count(1)
            expect(q('#prepReview')).to_have_count(0)
            check_widths(page,'history')
            print('PASS 跨轮误交拦截、待核比较、往期验收只读',flush=True)
        browser.close()
