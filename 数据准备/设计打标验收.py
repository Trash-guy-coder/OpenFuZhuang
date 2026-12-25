"""离线模拟经理、设计人和三平台字段。测试不读取本机办公账号。"""
from pathlib import Path
import json,tempfile,zipfile
from playwright.sync_api import sync_playwright,expect
import 准备看板验收 as ui
from 准备看板验收 import desktop,check_widths,shot,choose,click,detail,args
ui.host=ui.host.replace('const {driver}=choiceFixture();',"""
const {driver,fields,rows}=choiceFixture();
fields.push(['设计人',11,'user','FIELD_TYPE_USER'],['款式标签',4,'multiSelect','select']);
for(const group of rows)for(const row of group){
 row[0]='ONLINE-A';row.push([{name:'原型组',open_id:'neverStoreTestId',email:'never@example.invalid'}],[]);
}
""")
with tempfile.TemporaryDirectory(prefix='ofz-labels-') as base,sync_playwright() as pw:
    base=Path(base).resolve()
    browser=pw.chromium.launch(channel=args.browser,headless=True,args=['--disable-background-networking','--disable-component-update','--disable-sync'])
    manager=base/'经理端'
    designer=base/'设计端'
    sheet=base/'虚构款式.csv'
    sheet.write_text('款号,款名,品类,设计师姓名,颜色,款式标签\n'
        'JK001,拼接短夹克,外套,小青,白色,\n'
        'JK001,拼接短夹克,外套,小青,黑色,\n'
        'TS002,刺绣短袖,上衣,小青,黑色,\n'
        'SK003,褶裥半裙,半裙,阿禾,黑色,\n'
        'KN004,罗纹套衫,针织,沐沐,蓝色,\n'
        'JK005,落肩夹克,外套,,黑色,\n'
        'JK006,花呢短外套,外套,阿禾,白色,质感款\n'
        'TS007,字母短袖,上衣,小青,蓝色,\n'
        'TS007,字母短袖,上衣,阿禾,棕色,\n',encoding='utf-8-sig')
    incoming=base/'交回.xlsx'
    with desktop(browser,manager) as page:
        q=page.locator
        check_widths(page,'entry')
        click(page,'prepGo');click(page,'prepNext');click(page,'prepAssign')
        detail(page,'team8')
        expect(q('#prepWorkspace h1')).to_contain_text('款式分工与打标')
        choose(page,'#prepLocal',sheet)
        expect(q('#prepSubmit')).to_be_enabled()
        click(page,'prepSubmit')
        expect(q('.dPerson')).to_have_count(3)
        expect(q('#designManagerCount')).to_have_text('设计经理　6 款')
        click(page,'designAll')
        q('input[aria-label="阿禾"]').uncheck()
        expect(q('#designManagerCount')).to_have_text('设计经理　3 款')
        expect(q('#designAssign')).to_contain_text('3 份')
        check_widths(page,'designers')
        click(page,'designAssign')
        expect(q('.dRecipient')).to_have_count(3)
        expect(q('.dRecipient').filter(has_text='设计经理')).to_contain_text('0 / 3')
        check_widths(page,'tasks')
        hub=next(manager.glob('任务_设计开发_*/设计打标'))
        folder=next(hub.glob('分发_*'))
        assert len(list(folder.glob('*.xlsx')))==3
        assert len(list(folder.glob('设计经理_*.xlsx')))==1
        own=next(folder.glob('设计人01_*.xlsx'))
        with zipfile.ZipFile(own) as z:
            data=z.read('xl/worksheets/sheet1.xml').decode('utf8')
            assert 'dataValidations' in data and 'JK001' in data and 'TS002' in data
            assert all(s not in data for s in ['JK005','SK003','JK006','TS007','小青','沐沐','阿禾'])
        with desktop(browser,designer) as colleague:
            choose(colleague,'#prepInbox',own)
            c=colleague.locator
            expect(c('.dMarkRow')).to_have_count(2)
            c('.dMarkRow').nth(0).get_by_text('结构款',exact=True).click()
            c('.dMarkRow').nth(0).get_by_text('质感款',exact=True).click()
            c('.dMarkRow').nth(1).get_by_text('图案款',exact=True).click()
            expect(c('#designSave')).to_be_enabled()
            check_widths(colleague,'personal')
            with colleague.expect_download() as result:click(colleague,'designSave')
            result.value.save_as(incoming)
            assert not (designer/'AI准备.local.json').exists()
        choose(page,'#designImport',incoming)
        expect(q('#designConfirmImport')).to_contain_text('2 款')
        click(page,'designConfirmImport')
        expect(q('#prepAlert')).to_contain_text('已合并 2 款')
        choose(page,'#designImport',incoming)
        expect(q('#prepAlert')).to_contain_text('已经合并')
        print('PASS 识别设计人、跳过已有标签、未选与冲突归经理、按人隔离、跨电脑打标与去重',flush=True)
    with desktop(browser,manager) as page:
        q=page.locator
        click(page,'designHome')
        q('.dRecent button').first.click()
        for person,amount,label in [('沐沐',1,'质感款'),('设计经理',3,'基础款')]:
            q('.dRecipient').filter(has_text=person).get_by_text('直接打标').click()
            expect(q('.dMarkRow')).to_have_count(amount)
            for n in range(amount):q('.dMarkRow').nth(n).get_by_text(label,exact=True).click()
            click(page,'designSave')
            expect(q('#prepAlert')).to_contain_text('已将')
        expect(q('#prepWorkspace h1')).to_have_text('款式标签已合并')
        click(page,'designOpenExcel')
        expect(q('#prepAlert')).to_contain_text('已请求打开')
        check_widths(page,'merged')
        batches=list(hub.glob('清洗_*'))
        assert len(batches)==4
        copies=[json.loads((folder/'款式清洗.json').read_text('utf8')) for folder in batches]
        merged=next(d for d in copies if d['counts']['pending']==0)
        assert merged['counts']['done']==7 and len(merged['rows'])==9
        assert merged['rows'][0]['款式标签']==merged['rows'][1]['款式标签']==['质感款','结构款']
        assert merged['rows'][6]['标签来源']=='原表'
        assert all(t not in json.dumps(merged,ensure_ascii=False) for t in ['小青','阿禾','沐沐'])
        assert all(t not in (manager/'AI准备.local.json').read_text('utf8') for t in ['小青','阿禾','沐沐','JK001','TS002'])
        page.reload();click(page,'prepGo')
        expect(q('.pTask[data-team="team8"]')).to_have_attribute('data-status','confirm')
        detail(page,'team8')
        expect(q('#prepReview')).to_be_visible()
        print('PASS 重启、经理补标、多色同款回写、标签来源、原表保留、看板待验收',flush=True)


    with desktop(browser,base/'独立导入端') as page:
        q=page.locator
        click(page,'designHome')
        with page.expect_download() as tmp:click(page,'designTemplate')
        assert tmp.value.suggested_filename=='设计初稿_款式标签模板.xlsx'
        tmp.value.save_as(base/'初稿.xlsx')
        broken=base/'空内容.csv'
        broken.write_text('错误格式',encoding='utf8')
        choose(page,'#designUpload',broken)
        page.wait_for_selector('#prepSubmit:disabled,#prepAlert:not([hidden])')
        if q('#prepSubmit').count():
            click(page,'prepBack')
            page.wait_for_selector('#designUpload')
        choose(page,'#designUpload',sheet)
        click(page,'prepSubmit')
        expect(q('#designManagerCount')).to_contain_text('6 款')
        q('input[aria-label="小青"]').check()
        q('.pRoutes summary').click()
        q('[data-recipient]').first.click()
        expect(q('.pRoutes summary')).to_contain_text('投递 1 份')
        q('input[aria-label="小青"]').uncheck()
        expect(q('.pRoutes summary')).not_to_contain_text('投递 1 份')
        click(page,'designAssign')
        expect(q('.dRecipient')).to_have_count(1)
        expect(q('.dRecipient')).to_contain_text('设计经理')
        expect(q('.dRecipient')).to_contain_text('0 / 6')
        assert not list((base/'独立导入端'/'资料 & 任务').glob('*.xlsx'))
        print('PASS 独立导入、不选设计人、取消后不投递、经理只收一张表',flush=True)
    for service in ['feishu','dingtalk','wecom']:
        dest=base/('平台-'+service)
        with desktop(browser,dest) as page:
            q=page.locator
            click(page,'connect-'+service)
            q('#departmentGrid [data-team="team8"]').click()
            q('#filePicker #files button').first.click()
            expect(q('#filePicker #designConsent')).to_be_visible()
            q('#filePicker #approve').click()
            expect(q('.dPerson')).to_have_count(1)
            expect(q('.dPerson')).to_contain_text('原型组')
            expect(q('.dPerson')).to_contain_text('1 款')
            files=next(dest.glob('资料_*'))
            library=(files/'资料库.json').read_text('utf8')
            assert not any(k in library for k in ['neverStoreTestId','原型组','never@example','设计人'])
            data=json.loads(library)
            assert data['summary']['file']['read']==3
            click(page,'designAll')
            click(page,'designAssign')
            expect(q('.dRecipient')).to_have_count(1)
            click(page,'prepBack')
            expect(q('#done')).to_be_visible()
            click(page,'designResume')
            expect(q('#designFolder')).to_be_visible()
            print('PASS',service,'设计人按授权表读显示名、三张子表汇总、原页返回、资料库剔除分工信息',flush=True)
    browser.close()
