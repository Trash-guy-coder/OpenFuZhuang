from pathlib import Path
import json,sys,tempfile,hashlib,zipfile,os,traceback,time,shutil,re
from playwright.sync_api import sync_playwright
from openpyxl import load_workbook, Workbook
root=Path(__file__).resolve().parents[2]
D=Path(tempfile.mkdtemp(prefix='galaxy-browser-'))
tests=Path(tempfile.mkdtemp(prefix="ui-test-",dir=D))
with sync_playwright() as p:
    found=os.getenv('GALAXY_BROWSER')
    if not found:
        for var,rel in [('ProgramFiles','Google/Chrome/Application/chrome.exe'),('ProgramFiles(x86)','Microsoft/Edge/Application/msedge.exe')]:
            if os.getenv(var) and (Path(os.getenv(var))/rel).is_file():
                found=str(Path(os.getenv(var))/rel)
                break
    if not found and os.name!='nt':found=shutil.which('chromium') or shutil.which('google-chrome')
    browser=p.chromium.launch(executable_path=found,headless=True)
    ctx=browser.new_context(viewport={'width':1360,'height':900},offline=True,accept_downloads=True,locale='zh-CN')
    page=ctx.new_page()
    page.set_default_timeout(12000)
    errors=[];requests=[]
    page.on('pageerror',lambda e: errors.append(str(e)[:170]))
    page.on('console',lambda s:errors.append(s.text[:200]) if s.type=='error' else None)
    page.on('request',lambda r:requests.append(r.url[:90]) if r.url.startswith('http') else None)
    L=page.locator
    def go():
        page.goto((root/'工作台.html').as_uri(),wait_until='domcontentloaded',timeout=60000)
        L('.intro').wait_for()
        L('#inspectFirst').check()
    def shot(name):
        page.screenshot(path=D/(name+'.png'),full_page=True)
    def wait():
        L('#view[aria-busy="false"]').wait_for()
        if L('dialog[open] #dlgTitle').count() and L('#dlgTitle').inner_text()=='这一步需要核对':raise AssertionError(L('dialog').inner_text())
    def act(name,sel=''):
        if name in ('sample','demo') and not L('dialog[open] [data-do="'+name+'"]').count():
            act('resources')
            act('resourcesPage','[data-page="practice"]')
        L('[data-do="'+name+'"]'+sel).first.click()
        wait()
    def dl(action,ext):
        with page.expect_download() as obj:action()
        down=obj.value
        output=tests/down.suggested_filename
        assert output.name.endswith(ext)
        down.save_as(output);return output
    try:
        go()
        def stat(tab,n):
            assert L('[data-tab="'+tab+'"] strong').inner_text()==str(n),L('.stats').inner_text()
        def imported(files):
            L('#files').set_input_files(files);L('[data-do="check"]').first.wait_for();wait()
        def reset():
            act('clear');act('yesClear');L('.intro').wait_for()
        def fit(label):
            width=page.evaluate('document.documentElement.scrollWidth-window.innerWidth')
            assert width<=1,(label,width)
        def fill(name,v):
            L('[data-cell="'+name+'"]').fill(v)
        def sample_test():
            fit('home')
            act('help')
            act('licenses')
            assert 'OpenFuZhuang 企业内用许可' in L('dialog').inner_text()
            assert 'NO CLAUDE' in L('dialog').inner_text()
            assert 'Apache License' in L('dialog').inner_text()
            act('close')
            sample=dl(lambda:act('sample'),'.xlsx')
            assert load_workbook(sample).sheetnames==['商品色码','飞书评审','退回验货']
            act('demo')
            fit('mapping')
            act('source','[data-part="F02S01"]')
            assert L('[data-map="版次"]').input_value()=='2'
            act('check');fit('review')
            stat('hold',1);stat('all',13);stat('ok',11);stat('dupe',1)
            act('profile')
            L('#prof').select_option('F02S01')
            assert '原因' in L('dialog').inner_text()
            act('close')
            fill('可复架量','3')
            act('edit');stat('hold',0);stat('ok',12)
            act('progress')
            job=dl(lambda:act('saveProgress'),'.json')
            assert len(json.loads(job.read_text(encoding='utf-8'))['edits'])==1
            reset();act('demo');act('check');stat('hold',1)
            act('progress')
            L('#progress').set_input_files(job)
            L('dialog[open]').wait_for(state='detached')
            stat('hold',0)
            act('undo');stat('hold',1)
            act('redo');stat('hold',0)
            act('notes');assert L('#issue').count()
            L('#issue').select_option(label='1 条 · 仅抽检，不能外推全部退件')
            assert L('#records tbody tr').count()==1
            act('tab','[data-tab="dupe"]')
            assert '折叠' in L('#detail').inner_text()
            act('delivery');fit('delivery')
            assert '2 次评审' in L('.story').inner_text()
            assert '退回验货' in L('.deliver').inner_text()
            act('jump','[data-row="F02S01-2"]')
            assert L('[data-cell="原因"]').input_value()=='肩线太宽，套西装会堆'
            act('delivery')
            package=dl(lambda:act('download'),'.zip')
            excel=dl(lambda:act('excel'),'.xlsx')
            rules=dl(lambda:act('save'),'.json')
            assert len(json.loads(rules.read_text(encoding='utf-8'))['columns'])==3
            with zipfile.ZipFile(package) as z:
                assert z.testzip() is None
                meta=json.loads(z.read('批次.json'))
                for k,v in meta['sha256'].items():assert hashlib.sha256(z.read(k)).hexdigest()==v
                assert meta['stats']['ok']==12
                assert len(z.read('标准记录.jsonl').splitlines())==12
                assert len(json.loads(z.read('款式证据.jsonl'))['评审'])==2
                assert len(z.read('未配款评审.jsonl').splitlines())==2
                assert json.loads(z.read('字段质量.json'))['资料'][0]['参与']==5
            book=load_workbook(excel)
            assert book['B02']['B2'].value=='00127'
            assert book['C03']['G3'].value=='3'
            assert book['逐行核对'].max_row==14
            reset()
            imported([sample])
            assert L('.source').count()==3
            L('#scope').fill('DEMO-A')
            L('#recipe').set_input_files(rules);L('#dlgTitle').wait_for()
            assert '匹配 3 张表' in L('dialog').inner_text()
            act('close')
            act('check');stat('hold',1)
            act('skip');stat('skip',1);stat('ok',11)
            act('undo');stat('skip',0)
            act('go','[data-step="2"]');act('unlock')
            if L('dialog[open]').count():act('unlockYes')
            act('source','[data-part="F01S03"]')
            L('#include').uncheck();wait()
            act('check');stat('all',9)
            reset()
        sample_test()
        print('PASS demo, downloads, field profile, issue filters, undo/redo, rules, multi-sheet Excel')
        act('paste')
        L('#paste').fill('款号\t版次\t评审时间\t结果\t通过原因\t未过原因\nY2\tV1\t20260909\t入选\t留白合适\t\nY2\tV2\t20260911\t通过\t细节更简洁\t')
        act('readPaste')
        assert L('[data-map="原因"]').input_value()=='-1'
        act('check');stat('hold',1)
        act('dict');L('#dictTo').select_option('通过');act('addRule');act('applyRules');stat('hold',0)
        act('undo');stat('hold',1);act('redo');stat('hold',0)
        act('delivery');rules=dl(lambda:act('save'),'.json')
        assert json.loads(rules.read_text(encoding='utf-8'))['rules'][0]['from']=='入选'
        reset()
        print('PASS paste, split review reasons, dictionary')
        general=tests/'自定义列.csv'
        general.write_text('春季商品清单\n款号,条目编号,颜色,尺码,收货地址\nA0001,000987,蓝,XL,隐私字段一律忽略\nA0001,000988,红,XL,隐私字段一律忽略\n',encoding='gb18030')
        imported([general])
        assert 'GB18030' in L('main').inner_text()
        assert '隐私字段' not in page.content()
        assert L('#header').input_value()=='1'
        L('[data-map="SKU编码"]').select_option('1');wait();act('check');stat('ok',2)
        act('delivery');custom=dl(lambda:act('save'),'.json')
        assert '收货地址' not in custom.read_text(encoding='utf8')
        reset()
        imported([general])
        L('#recipe').set_input_files(custom);L('#dlgTitle').wait_for();act('close')
        assert L('[data-map="SKU编码"]').input_value()=='1'
        act('check');stat('ok',2)
        reset()
        print('PASS GB18030, titles, blocked extra columns, custom mapping replay')
        imported([root/'数据准备'/'示例'/'compass-M02.csv'])
        L('[data-map="店铺"]').select_option('fixed');wait()
        L('[data-fixed="店铺"]').fill('Store7')
        act('check');stat('ok',1)
        assert L('[data-cell="商品代号"]').input_value()=='7890123456789012345'
        reset()
        money=tests/'财务核算.xlsx'
        b=Workbook();s=b.active;s.title='贡献'
        s.append(['主体代号','渠道','期间','款号','版次','统计口径','净收入','成本','渠道费'])
        s.append(['AC','线上','2026-09','A','V1','结算',7395,'495.29',45])
        b.save(money)
        imported([money,root/'数据准备'/'示例'/'商品色码.csv'])
        act('check');stat('ok',5);act('delivery')
        assert '业务资料' in L('.delivery').inner_text()
        download=dl(lambda:act('download'),'.zip')
        with zipfile.ZipFile(download) as z:assert 'tables/m03.csv' not in z.namelist()
        act('zone','[data-zone="finance"]')
        private=dl(lambda:act('download'),'.zip')
        with zipfile.ZipFile(private) as z:
            assert '495.29' in z.read('tables/m03.csv').decode('utf8')
            assert '款式证据.jsonl' not in z.namelist()
        reset()
        print('PASS platform account, 19-digit code and finance partition')
        for width in [1180,845,390,360]:
            page.set_viewport_size({'width':width,'height':810})
            fit('home')
            act('demo');fit('map')
            act('check');fit('review')
            act('delivery');fit('out')
            reset()
        print('PASS desktop, tablet and phone widths. Offline Chrome',browser.version)
        if '--large' in sys.argv:
            page.set_viewport_size({'width':1360,'height':900})
            page.set_default_timeout(60000)
            source=tests/'商品.csv'
            n=30000
            source.write_text('款号,SKU编码,颜色,尺码,款名,品类\n'+''.join(f"A{i//4:05d},S{i:09d},{'黑色' if i%4<2 else '米色'},{'L' if i%2 else 'XL'},基础圆领衫,上装\n" for i in range(n)),encoding='utf-8')
            t=time.perf_counter()
            L('#files').set_input_files(source)
            L('.mapping').wait_for()
            t1=time.perf_counter()
            act('check');L('.records').wait_for();t2=time.perf_counter()
            L('#search').fill('S000029999')
            assert 'S000029999' in L('#records').inner_text()
            act('delivery');L('.delivery').wait_for();t3=time.perf_counter()
            with page.expect_download(timeout=65000) as d:act('download')
            f=tests/'big-result.zip'
            d.value.save_as(f);t4=time.perf_counter()
            with zipfile.ZipFile(f) as z:
                assert z.testzip() is None
                assert json.loads(z.read('批次.json'))['stats']['ok']==n
                assert len(z.read('款式证据.jsonl').splitlines())==7500
                assert len(z.read('标准记录.jsonl').splitlines())==30000
                book=load_workbook(z.open('核对与标准表.xlsx'),read_only=True)
                assert book['B02'].max_row==30001
            print('browser',browser.version,'seconds',[round(v,2) for v in (t1-t,t2-t1,t3-t2,t4-t3)],'bytes',f.stat().st_size,'requests',requests)
        assert not errors and not requests,(errors,requests)
    except Exception:
        print('Errors',errors,'requests',requests)
        if not page.is_closed() and L('body').count():
            print(L('body').inner_text()[:900]);shot('failed')
        raise
    finally:browser.close()
