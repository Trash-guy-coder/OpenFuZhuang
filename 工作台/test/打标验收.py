"""离线 Chromium 验收，覆盖独立页、清洗工作台、助手往返和可选大样本。"""
import argparse
import csv
import hashlib
import io
import json
import subprocess
import tempfile
import time
from pathlib import Path
from zipfile import ZipFile
import openpyxl
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
EX = ROOT / '工作台' / '示例'
ap = argparse.ArgumentParser()
ap.add_argument('--app', type=Path, default=ROOT / '工作台.html')
ap.add_argument('--tags', type=Path, default=ROOT / '款式打标.html')
ap.add_argument('--agent', type=Path, default=ROOT)
ap.add_argument('--case', type=Path, default=EX / '合图与多视角案例.xlsx')
ap.add_argument('--shots', type=Path)
ap.add_argument('--large', type=Path)
ap.add_argument('--browser', default='chrome')
args = ap.parse_args()
opts = dict(locale='zh-CN', offline=True, accept_downloads=True, viewport={'width': 1440, 'height': 890})
features = ['基础款','图案款','质感款','结构款']
roles = ['引流款','动销款','利润款']


def exercise(browser, root):
    context = browser.new_context(**opts)
    p = context.new_page()
    problems = []
    p.set_default_timeout(24000)
    p.on('pageerror', lambda e: problems.append(str(e)[:200]))
    p.on('request', lambda r: problems.append(r.url[:65]) if r.url.startswith(('https:', 'http:')) else None)
    p.on('dialog', lambda dialog: (problems.append(dialog.message), dialog.dismiss()))
    L, key = p.locator, p.keyboard.press

    def action(k):
        L(f'[data-do="{k}"]').first.click()

    def cmd(k):
        L(f'[data-tag="{k}"]:visible').first.click()

    def notices():
        def current():
            return L('.tgCode').inner_text(), L('.tgChoice[aria-checked=true]').count()
        old=current()
        cmd('options')
        cmd('license')
        L('#tgLicense[open]').wait_for()
        contents=L('#notices').text_content()
        assert (ROOT/'LICENSE').read_text(encoding='utf-8').strip() in contents
        assert '第三方组件许可与声明' in contents and 'fflate' in contents
        key('7');key('v')
        L('#notices').focus()
        key('Space')
        assert current()==old
        key('Escape')
        L('#tgLicense').wait_for(state='hidden')
        assert current()==old

    def manual_mode():
        # 手动快捷键回归使用明确的暂停状态，避免受机器首图推理耗时影响。
        cmd('options')
        assert L('[data-tag=auto]').get_attribute('aria-pressed')=='true'
        cmd('auto')
        assert L('[data-tag=auto]').get_attribute('aria-pressed')=='false'

    def code(expected):
        p.wait_for_function("s=>document.querySelector('.tgCode')?.textContent===s", arg=expected)

    def chosen(multi='', role=''):
        got=L('.tgChoice[aria-pressed="true"]').evaluate_all('x=>x.map(b=>b.dataset.tag).join("")')
        single=L('.tgChoice[aria-checked="true"]').evaluate_all('x=>x.map(b=>b.dataset.tag).join("")')
        assert (got,single)==(multi,role),(got,single,multi,role)

    def pics(n):
        p.wait_for_function("""n=>{const a=[...document.querySelectorAll('.tgThumbs img,.tgShow img')];
          return a.length===n+1&&a.every(i=>i.complete&&i.naturalWidth>0&&!i.hidden)}""", arg=n)

    def download(fn):
        with p.expect_download(timeout=30000) as d:
            fn()
        return d.value.path()

    def shot(name):
        if args.shots:
            args.shots.mkdir(parents=True,exist_ok=True)
            p.mouse.move(1,1)
            p.screenshot(path=args.shots/(name+'.png'),animations='disabled',full_page=True)

    def viewport(w,h):
        p.set_viewport_size({'width':w,'height':h})
        overflow=L('.tagger,.tgBar,.tgLead,.tgActions,.tgLayout,.tgContent,.tgGallery,.tgPanel,.tgChoice,.tgNav,.tgThumbs,.tgFoot').evaluate_all(
            "(a)=>a.filter(e=>e.clientWidth&&e.scrollWidth>e.clientWidth+1).map(e=>[e.className,e.scrollWidth,e.clientWidth])")
        assert not overflow,(w,h,overflow)
        assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),w

    def read_book(path):
        with Path(path).open('rb') as fh:
            b=openpyxl.load_workbook(fh,read_only=True)
            try:
                return list(b['款式打标'].values)
            finally:
                b.close()

    def order(file):
        with ZipFile(file) as z:
            meta=json.loads(z.read('批次.json'))
            assert z.testzip() is None
            assert all(hashlib.sha256(z.read(name)).hexdigest()==value for name,value in meta['sha256'].items())
            rows=[json.loads(x) for x in z.read('款式证据.jsonl').decode().splitlines()]
            lines=list(csv.DictReader(io.StringIO(z.read('款式打标.csv').decode('utf-8-sig'))))
            assert len(rows)==len(lines)==meta['styleTags']['total']
            assert all((r['款式角色'] or '')==x['款式角色'] and r['款号']==x['款号'] and '、'.join(r['款式特征'])==x['款式特征'] for r,x in zip(rows,lines))
            return rows,meta['styleTags']

    def import_tags(*paths):
        with p.expect_file_chooser() as ch:
            cmd('import')
        ch.value.set_files([str(x) for x in paths])
        p.wait_for_function("()=>document.querySelector('#tagLoad').hidden&&!document.querySelector('.tgContext').textContent.includes('演示批次')")

    def load_app(*files):
        p.goto(args.app.resolve().as_uri())
        L('#dropzone').wait_for()
        L('#inspectFirst').check()
        L('#files').set_input_files([str(f) for f in files])
        L('#tableKind').wait_for()
        action('check')
        L('#records').wait_for()

    def run_cli(output,*files,labels=None,previews=True,expected=(0,2)):
        cmd=['node',str(args.agent.resolve()/'自动整理.mjs'),'--scope','TAG','--day','2026-12-21','--out',str(output),'--no-model']
        if previews:
            cmd.append('--previews')
        if labels:
            cmd+=['--labels',str(labels)]
        proc=subprocess.run([*cmd,*map(str,files)],cwd=args.agent,check=False,capture_output=True)
        assert proc.returncode in expected,(proc.returncode,proc.stderr[:200],proc.stdout[:250])
        return json.loads(proc.stdout)

    sample=root/'角色部分缺失.csv'
    sample.write_text('款号,SKU编码,颜色,尺码,款名,款式角色,款式特征,买家电话\n'
        'A0,009,黑,M,短裙,利润款,质感款,13812345678\n'
        '001,M01,白,S,短外套,,图案款、结构款,\n'
        '001,M02,白,M,短外套,,结构款、图案款,\n'
        '002,T01,蓝,L,衬衣,动销款,,\n'
        '002,T02,蓝,M,衬衣,引流款,,\n'
        '003,R01,黑,M,卫衣,待定,,\n',encoding='utf-8-sig')
    done=root/'角色齐全.csv'
    done.write_text('款号,SKU编码,颜色,尺码,款式角色\nA,001,白,S,利润款\nB,002,红,M,动销款\n',encoding='utf-8-sig')
    slim=root/'普通款式表.csv'
    slim.write_text('款号,款名,颜色,尺码,款式角色\n0007,薄外套,黄,M,\n0007,薄外套,粉,S,\n0008,衬衫,蓝,L,利润款\n',encoding='utf-8-sig')

    p.goto(args.tags.resolve().as_uri())
    code('JK001');pics(5)
    manual_mode();pics(5)
    notices()
    assert '03' in L('.tgPosition').inner_text() and not L('#tagLoad').is_visible()
    assert L('.tgChoice span').all_text_contents()==features+roles
    chosen()
    for k in ['v','Control+1','Alt+7','5','6','0']:
        key(k)
    chosen();code('JK001')
    key('1');key('2');key('3');key('4');chosen('1234')
    key('1');key('2');chosen('34')
    key('7');chosen('34','7');key('8');chosen('34','8');key('9');chosen('34','9')
    key('9');chosen('34','9')
    cmd('clear');chosen('34')
    cmd('8');chosen('34','8')
    for w,h in [(320,690),(360,800),(375,812),(390,844),(412,915),(480,860),(540,900),(640,800),(768,1024),(820,1180),(900,1080),(912,850),(1024,768),(1180,810),(1280,720),(1366,768),(1440,890),(1728,1117),(1920,1080)]:
        viewport(w,h)
        if w==390:shot('mobile')
        if w==1440:shot('desktop')
    viewport(1440,890)
    L('.tgThumbs button').nth(3).click()
    assert '设计细节图' in L('.tgPicLabel').inner_text()
    cmd('zoom');L('.tgZoom:visible').wait_for()
    key('Space');key('7');key('ArrowRight')
    assert '5 / 5' in L('.tgZoom b').inner_text()
    key('Escape');code('JK001');chosen('34','8')
    L('.tgThumbs button').nth(1).click()
    shot('model')
    p.keyboard.down('Space');p.keyboard.down('Space');p.keyboard.up('Space')
    code('00127');chosen()
    key('Numpad1');key('Numpad7');chosen('1','7')
    key('Space');code('00082')
    key('Shift+V');code('00127');chosen('1','7')
    key('v');code('JK001');chosen('34','8')
    for k in ['Space','Space','Space']:key(k)
    L('.tgEnd:visible').wait_for()
    assert '1 款未选' in L('.tgEnd').inner_text()
    cmd('pending');code('00082');cmd('2');cmd('9')
    cmd('space');assert '全部标完' in L('.tgEnd').inner_text()
    key('v');code('00082');chosen('2','9')
    cmd('options')
    saved=download(lambda:cmd('save'))
    assert len(json.loads(saved.read_text(encoding='utf-8'))['changes'])==3
    x=read_book(download(lambda:cmd('excel')))
    assert [row[0] for row in x[1:]]==['JK001','00127','00082']
    assert [row[2] for row in x[1:]]==['动销款','引流款','利润款']
    p.reload();code('JK001');manual_mode();L('.tgFile').set_input_files(saved)
    code('00082');chosen('2','9')
    import_tags(slim);code('0007')
    assert '薄外套' in L('.tgMeta').inner_text() and '01 / 01' in L('.tgPosition').inner_text()
    key('8')
    assert len(read_book(download(lambda:cmd('excel'))))==3
    import_tags(done);L('.tgEnd:visible').wait_for()
    assert '无需补标' in L('.tgEnd').inner_text()
    b2_file=root/'未知与异色.csv'
    b2_file.write_text('款号,SKU编码,颜色,尺码,款名,款式角色,款式特征\n'
        'M2,M2-1,黑,M,仅未知,利润款,绗缝\n'
        'M4,M4-1,黑,M,异色,动销款,基础款\n'
        'M4,M4-2,白,M,异色,动销款,图案款\n',encoding='utf-8-sig')
    import_tags(b2_file);code('M2')
    assert '原表待核' in L('.tgAi').inner_text() and '绗缝' not in L('.tagger').inner_text()
    assert '留空并下一款' in L('[data-tag="space"]').inner_text()
    key('Space');code('M4')
    assert '同款异色特征不一致' in L('.tgAi').inner_text() and '色款差异' in L('.tgIssue').inner_text() and '黑（基础款' in L('.tgIssue').inner_text() and '白（图案款' in L('.tgIssue').inner_text()
    key('2');assert '确认并下一款' in L('[data-tag="space"]').inner_text()
    key('Space');L('.tgEnd:visible').wait_for()
    assert '全部标完' in L('.tgEnd').inner_text()
    b2_out=read_book(download(lambda:cmd('excel')))
    assert [row[:3] for row in b2_out[1:]]==[('M2',None,'利润款'),('M4','图案款','动销款')]
    print('PASS 独立页 19 档宽度、5 图放大、全部快捷键、小键盘、长按、边界、跨页恢复、文本款号及 B2 待核队列')

    sizes=root/'同色不同尺码.csv'
    sizes.write_text('款号,SKU编码,颜色,尺码,款式角色,款式特征\nK17,SM,黑,M,利润款,基础款\nK17,SL,黑,L,利润款,图案款',encoding='utf-8-sig')
    import_tags(sizes);code('K17');chosen('','9')
    assert '尺码差异' in L('.tgIssue').inner_text() and '黑 M' in L('.tgIssue').inner_text() and '黑 L' in L('.tgIssue').inner_text()
    key('1');key('2');key('Space');L('.tgEnd:visible').wait_for()
    rows=read_book(download(lambda:cmd('excel')))
    assert len(rows)==2 and rows[1][:3]==('K17','基础款、图案款','利润款')
    print('PASS 同款同色不同尺码只核一次，确认双标签后只交付一款')
    load_app(done)
    assert L('[data-do="styleTags"]').count()==0
    action('delivery')
    assert L('[data-do="styleTags"]').count()==0
    complete=read_book(download(lambda:action('excel')))
    assert [x[2] for x in complete[1:]]==['利润款','动销款']
    load_app(sample)
    assert L('.tagEntry').count()==1 and '3 款待补' in L('.tagEntry').inner_text()
    L('#search').fill('');L('#search').focus()
    for k in ['1','8','Space','v']:key(k)
    assert L('#search').input_value()=='18 v'
    L('#search').fill('')
    action('styleTags');code('001');chosen('24')
    assert '2 个 SKU' in L('.tgMeta').inner_text()
    L('.tgFile').set_input_files(saved)
    L('.tgMessage:visible').wait_for()
    assert '不一致' in L('.tgMessage').inner_text()
    chosen('24')
    key('3');key('8');key('Space');code('002')
    assert '同款角色冲突' in L('.tgContext').inner_text() and '动销款' in L('.tgIssue').inner_text()
    viewport(390,844)
    cmd('1');cmd('9')
    viewport(1440,890)
    key('Space');code('003');chosen()
    key('v');chosen('1','9')
    key('Escape');L('#tagRoom').wait_for(state='detached')
    assert '1 款待补' in L('.tagEntry').inner_text()
    action('progress')
    saved_review=download(lambda:action('saveProgress'))
    assert len(json.loads(saved_review.read_text(encoding='utf-8'))['styleTags']['changes'])==2
    load_app(sample)
    action('progress')
    L('#progress').set_input_files(saved_review)
    L('#dialog').wait_for(state='hidden')
    action('styleTags');code('002');chosen('1','9')
    cmd('v');code('001');chosen('234','8')
    cmd('exit')
    action('delivery')
    packed=download(lambda:action('download'))
    rows,stats=order(packed)
    assert stats==dict(total=4,imported=1,marked=2,pending=1,conflicts=0,unknown=0),stats
    assert [x['款式角色'] for x in rows]==['利润款','动销款','利润款',None]
    assert rows[1]['款式特征']==features[1:]
    x=read_book(download(lambda:action('excel')))
    assert len(x)==5 and x[2][:3]==('001','图案款、质感款、结构款','动销款')
    assert not problems,problems
    print('PASS 角色齐全时无入口，部分缺失只标空白和冲突，同款一次，搜索不抢键，进度保存恢复，普通区三种输出一致')
    action('libAdopt')
    L('#libScope').fill('TAGSTORE')
    L('#libPass').fill('模拟标签口令123')
    L('#libRepeat').fill('模拟标签口令123')
    action('libUnlock')
    L('[data-do="libSave"]').wait_for()
    assert '3 款标签变化' in L('#dialog').inner_text()
    action('libSave')
    L('#dlgTitle:has-text("已存入")').wait_for()
    action('close');action('libEntry');L('[data-do="libItem"][data-style="001"]').first.click()
    assert '动销款' in L('.bookHeader').inner_text()
    action('libManage')
    lib=download(lambda:action('libExport'))
    with ZipFile(lib) as archive:
        data=[json.loads(line) for line in archive.read('款式档案.jsonl').decode('utf-8').splitlines()]
        assert next(c for c in data if c['款号']=='001')['款式角色']=='动销款'
        wb=openpyxl.load_workbook(io.BytesIO(archive.read('款式目录.xlsx')),read_only=True)
        assert '款式打标' in wb.sheetnames
        wb.close()
    print('PASS 手工打标后新建本机库，款式档案、累计 Excel 和 JSONL 均带标签')

    load_app(args.case,sample)
    p.wait_for_function("()=>document.querySelectorAll('#rowImages img').length>=5")
    shot('entry')
    action('styleTags');code('JK001');pics(5)
    assert not L('[data-tag=license]').count()
    manual_mode();pics(5)
    key('1');key('4');key('9')
    L('.tgThumbs button').nth(2).click()
    shot('workbench')
    key('Space');code('001')
    p.wait_for_function("()=>document.querySelector('.tgGallery').classList.contains('tgNoPics')")
    assert not L('.tgShow').is_visible() and not L('.tgShow img').get_attribute('src')
    for _ in range(4):
        key('v');key('Space')
    key('v');code('JK001');pics(5);chosen('14','9')
    cmd('exit')
    action('delivery')
    rows,stats=order(download(lambda:action('download')))
    assert len(rows[0]['图片'])==5 and rows[0]['款式角色']=='利润款'
    print('PASS 工作台 5 张图对照，快速前后切换和无图款没有串图，人工标签进入款式证据')

    before=hashlib.sha256(sample.read_bytes()).hexdigest()
    packet=root/'助手结果'
    report=run_cli(packet,args.case,sample)
    info=report['styleTags']
    assert info['pending']==4 and info['imported']==1 and info['withPreview']==1,info
    copy=root/'打标单页.html'
    copy.write_bytes((packet/info['page']).read_bytes())
    p.goto(copy.resolve().as_uri())
    code('JK001');pics(5)
    notices()
    assert '13812345678' not in (packet/info['page']).read_text(encoding='utf-8')
    key('1');key('3');key('7');shot('assistant')
    key('Space');code('001');chosen('24')
    key('9');key('Space');code('002');key('2');key('8')
    partial=download(lambda:cmd('save'))
    assert len(json.loads(partial.read_bytes())['changes'])==3
    partial_folder=root/'部分完成'
    part=run_cli(partial_folder,args.case,sample,labels=partial)
    assert part['styleTags']['pending']==1 and part['styleTags']['marked']==3
    p.goto((partial_folder/'款式打标.html').resolve().as_uri())
    code('003');chosen();key('v');code('002');chosen('2','8')
    key('Space');key('7');cmd('space')
    final=download(lambda:cmd('save'))
    output=root/'助手合并'
    complete=run_cli(output,args.case,sample,labels=final)
    assert complete['styleTags']['pending']==0 and not (output/'款式打标.html').exists()
    cards,tally=order(output/'common.zip')
    assert [r['款式角色'] for r in cards]==['引流款','利润款','利润款','动销款','引流款']
    assert cards[0]['款式特征']==['基础款','质感款']
    assert hash_file(sample)==before
    assert tally['imported']==1 and tally['marked']==4
    if (args.agent/'工作台'/'独立复核.py').is_file():
        import sys
        subprocess.run([sys.executable,'-B',str(args.agent/'工作台'/'独立复核.py'),str(output/'common.zip')],check=True)
    print('PASS 助手给出有图页、分两次标完、已选项合并回同一批、已齐全不再出页、源文件不变')
    lean=root/'仅索引'
    plan=run_cli(lean,args.case,previews=False)
    assert plan['styleTags']['withPreview']==0 and not list(lean.glob('*.jpg'))
    p.goto((lean/'款式打标.html').as_uri())
    code('JK001');key('2');key('7')
    assert not L('.tgShow').is_visible()
    with ZipFile(args.case) as book:
        images=[book.read('xl/media/image'+str(i)+'.png') for i in range(1,6)]
    wrong=root/'JK001_正反面平铺合图.png'
    wrong.write_bytes(images[0][:-1]+bytes([images[0][-1]^1]))
    first=root/'第一组.zip'
    with ZipFile(first,'w') as z:
        for i,img in enumerate(images[:2]):z.writestr(str(i)+'.png',img)
    for f,n in [(wrong,0),(first,2),(args.case,5)]:
        with p.expect_file_chooser() as ch:
            cmd('relink')
        ch.value.set_files(str(f))
        p.wait_for_function("()=>!document.querySelector('[data-tag=relink]').disabled")
        chosen('2','7')
        if n:pics(n)
        else:assert '未找到' in L('.tgMessage').inner_text() and not L('.tgShow').is_visible()
    viewport(320,690);viewport(1440,890)
    download(lambda:cmd('save'))
    print('PASS 授权预览单页独立显示，未授权时只含索引，同名同大小错图未显示，分批补 ZIP 和带图原表保留选择')
    if args.large:
        p.set_default_timeout(180000)
        p.goto(args.tags.resolve().as_uri())
        code('JK001');pics(5)
        start=time.monotonic()
        import_tags(args.large/'大色码.xlsx',args.large/'大款图.xlsx',args.large/'练习授权.csv')
        code('0000001')
        pics(6)
        if L('[data-tag=auto]').count():
            manual_mode();pics(6)
        secs=time.monotonic()-start
        assert '15000' in L('.tgPosition').inner_text()
        key('1');key('3');key('9')
        t0=time.monotonic()
        for _ in range(40):key('Space')
        code('0000041')
        assert not L('.tgShow').is_visible()
        for _ in range(40):key('v')
        code('0000001');chosen('13','9');pics(6)
        duration=time.monotonic()-t0
        x=read_book(download(lambda:cmd('excel')))
        assert len(x)==15001 and x[1][:3]==('0000001','基础款、质感款','利润款')
        assert x[-1][0]=='0015000' and not x[-1][2]
        print('PASS 打标页 12 万行合并为 15000 款、295 MB 嵌图表，首款 6 图，80 次切换，导出首末款正确',round(secs,2),round(duration,2),'秒')
    assert not problems,problems
    context.close()
    print('PASS 页面离线，没有外部请求、脚本错误或意外提示')


def hash_file(f):
    return hashlib.sha256(f.read_bytes()).hexdigest()


if __name__=='__main__':
    with tempfile.TemporaryDirectory(prefix='galaxy-tag-test-') as folder, sync_playwright() as pw:
        chrome=pw.chromium.launch(channel=args.browser,headless=True)
        try:
            exercise(chrome,Path(folder))
        finally:
            chrome.close()
