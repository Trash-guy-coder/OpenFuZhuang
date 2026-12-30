"""离线 Chrome 全流程。真实库仅用本项目生成的虚构表格和图片。"""
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile
from hashlib import sha256
from io import BytesIO
from contextlib import closing
import argparse
import json
import time
import base64
from openpyxl import load_workbook
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
VIEWS = ['正面平铺图', '背面平铺图', '设计细节图', '模特上身正面', '模特上身背面', '模特上身侧面']


def verified_index(path, expect):
    with ZipFile(path) as z:
        assert z.testzip() is None
        assert not any(name.startswith('photos/') for name in z.namelist())
        items = [json.loads(t) for t in z.read('款式图片.jsonl').splitlines()]
        assert len(items) == len(expect)
        assert {x['SHA256']: [x['款号'], VIEWS.index(x['角度'])] for x in items} == expect
        assert json.loads(z.read('批次.json'))['photos']['photos'] == len(items)
        return items


def verified_media(path, expected):
    with ZipFile(path) as z:
        obj = json.loads(z.read('款式图片索引.json'))
        assert obj['原图'] == expected
        assert len(z.namelist()) == len(expected) + 1
        for item in obj['原图']:
            assert sha256(z.read(item['路径'])).hexdigest() == item['SHA256']


def test(play, args, tmp):
    # 使用隔离的临时普通配置执行大文件测试。无痕上下文的浏览器私有文件系统有独立的小额临时存储配额。
    ctx = play.chromium.launch_persistent_context(str(tmp / '临时配置'), channel=args.browser, headless=True,
            offline=True, locale='zh-CN', accept_downloads=True, viewport={'width': 1360, 'height': 920})
    browser = ctx.browser
    page = ctx.pages[0] if ctx.pages else ctx.new_page()
    page.set_default_timeout(360000 if args.load or args.many else 18000)
    errors, net = [], []
    page.on('pageerror', lambda e: errors.append(str(e)[:400]))
    page.on('request', lambda r: net.append(r.url[:40]) if r.url.startswith(('http:', 'https:')) else None)
    el = page.locator

    def click(op, target=''):
        el(target or '[data-do="' + op + '"]').first.click()

    def wait(sel):
        el(sel + ', dialog[open] #dlgTitle').first.wait_for()
        if el('dialog[open] #dlgTitle').count() and el('#dlgTitle').inner_text() == '这一步需要核对':
            raise AssertionError(el('dialog').inner_text())

    def download(name, op, target=''):
        with page.expect_download() as event:
            click(op, target)
        out = tmp / name
        event.value.save_as(out)
        return out

    def fit():
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
        assert page.evaluate("Array.from(document.querySelectorAll('dialog[open]')).every(d=>d.scrollWidth<=d.clientWidth+1)")

    def start():
        page.goto(args.app.resolve().as_uri())
        wait('#dropzone')
        el('#inspectFirst').check()

    def imported(paths):
        el('#files').set_input_files([str(path) for path in paths])
        wait('#tableKind')

    def check():
        click('check')
        wait('#records')

    def delivery():
        click('delivery')
        wait('.delivery')

    def pictures(n):
        el('.thumb:not([disabled])').nth(n - 1).wait_for()
        page.wait_for_function("Array.from(document.querySelectorAll('[data-thumb]')).every(i=>i.complete&&i.naturalWidth>0)")
        assert el('img[data-thumb]').count() == n
        fit()

    def package(n='demo.zip'):
        return download(n, 'download')

    try:
        start()
        click('resources')
        model = download('模板.xlsx', 'template')
        wb = load_workbook(model)
        assert list(wb.active.values)[0] == ('款号', '正反面平铺合图', '模特上身多视角 01', '模特上身多视角 02',
                                              '模特上身多视角 03', '模特上身多视角 04', '设计细节图 01')
        assert wb.active.max_row == 1 and wb.active.column_dimensions['A'].number_format == '@'
        el('[name="details"][value="two"] + span').click()
        dual = download('合图双细节模板.xlsx', 'template')
        el('dialog [data-page="practice"]').click()
        demo = download('练习.xlsx', 'photoDemo')
        with ZipFile(demo) as z:
            pic_names = sorted(k for k in z.namelist() if k.startswith('xl/media/'))
            images = [z.read(p) for p in pic_names]
        assert len(images) == 6
        hashes = [sha256(p).hexdigest() for p in images]
        expected = {key: ['00127', i] if i < 5 else ['00082', 4] for i, key in enumerate(hashes)}
        click('exercise')
        wait('#tableKind')
        assert el('#tableKind').input_value() == 'D05' and el('[data-angle],#extraImageCol,#extraImageType').count() == 0
        check()
        click('gallery')
        pictures(5)
        click('photoZoom')
        assert el('#zoomPhoto').is_visible()
        click('photoCloseZoom')
        click('photoNext')
        pictures(1)
        assert '00082' in el('#albumReview').inner_text()
        for width in [845, 390, 360]:
            page.set_viewport_size({'width': width, 'height': 810})
            fit()
        click('close')
        fit()
        delivery()
        fit()
        page.set_viewport_size({'width': 1360, 'height': 920})
        index = verified_index(package(), expected)
        click('photoSave')
        verified_media(download('media.zip', 'imageVolume'), index)
        print('PASS 合图空模板、兼容旧五图和任意单张、原图下载、宽屏与手机布局')

        # 从真实下载的空表回填，先只用最后一列，再验证合图也可交满六张。
        for tag, workbook, cells, numbers in [('sparse', wb, [7], [1]), ('full', load_workbook(dual), range(2, 8), [1,1,2,3,1,2])]:
            start()
            sheet = tmp / (tag + '.xlsx')
            workbook.active['A2'] = '00127'
            files = []
            for i, col in enumerate(cells):
                image = tmp / f'asset-{i}.png'
                image.write_bytes(images[i])
                files.append(image)
                workbook.active.cell(2, col, image.name)
            workbook.save(sheet)
            workbook.close()
            imported([sheet, *files])
            check()
            assert '已配图 1 款' in el('.photoLine').inner_text()
            click('gallery')
            pictures(len(cells))
            click('close')
            delivery()
            with ZipFile(package(tag + '.zip')) as z:
                rows = [json.loads(t) for t in z.read('款式图片.jsonl').splitlines()]
                assert [x['SHA256'] for x in rows] == hashes[:len(cells)]
                assert [x['序号'] for x in rows] == numbers and all(x['款号']=='00127' for x in rows)
                assert rows[-1]['图片类型'] == '设计细节图'
            click('photoSave')
            verified_media(download(tag + '-originals.zip','imageVolume'), rows)
        print('PASS 下载模板回填，只在第六个图位交细节图及合图加三上身两细节，实际图数与原件一致')

        start()
        table = tmp / '色码.csv'
        table.write_text('款号,SKU编码,颜色,尺码\n00127,0001,白,L\n00127,0002,黑,L\n00082,0003,白,L\n00009,0004,白,L', encoding='utf8')
        folder = tmp / '按款'
        (folder / '00127').mkdir(parents=True)
        (folder / '00127' / '平铺图正面.png').write_bytes(images[0])
        (folder / '00082.png').write_bytes(images[5])
        (folder / '不应导入.csv').write_text('私人资料', encoding='utf8')
        imported([table])
        el('#folder').set_input_files(folder)
        el('#bareView').wait_for()
        assert '另选 2 张' in el('.photoLine').inner_text()
        el('#bareView').select_option(label='模特上身背面')
        check()
        assert '已配图 2 款' in el('.photoLine').inner_text() and '缺图 1 款' in el('.photoLine').inner_text()
        click('gallery')
        el('#photoFilter').select_option(label='缺图')
        assert '00009' in el('#albumReview').inner_text()
        click('close')
        photo = tmp / '00009_平铺反面.png'
        photo.write_bytes(images[1])
        el('#photos').set_input_files(photo)
        el('.photoLine').get_by_text('已配图 3 款', exact=False).first.wait_for()
        delivery()
        verified_index(package('folder.zip'), {hashes[0]: ['00127', 0], hashes[5]: ['00082', 4], hashes[1]: ['00009', 1]})
        print('PASS 款号目录、整批指定、缺图筛选、保留原表补图')

        start()
        table.write_text('款号,常用主图\n00127,', encoding='utf8')
        conflict = tmp / '候选.zip'
        with ZipFile(conflict, 'w') as z:
            z.writestr('00127_平铺正面.png', images[0])
            z.writestr('00127_平铺图正面.png', images[2])
        imported([table, conflict])
        check()
        click('gallery')
        pictures(2)
        click('photoPick', '.candidates article:nth-child(2) [data-do="photoPick"]')
        el('#albumReview').get_by_text('已配图', exact=True).wait_for()
        click('close')
        click('progress')
        progress = download('进度.json', 'saveProgress')
        assert '00127' not in progress.read_text(encoding='utf8')
        start()
        imported([table, conflict])
        check()
        click('progress')
        el('#progress').set_input_files(progress)
        el('.photoLine').get_by_text('已配图 1 款', exact=False).first.wait_for()
        delivery()
        verified_index(package('choice.zip'), {hashes[2]: ['00127', 0]})
        print('PASS 同角度多图比选、选择存档、重开恢复、落选不出包')

        # 两张平铺图、两张上身、两张细节都实际进入索引和原图包。
        start()
        table.write_text('款号\n00127', encoding='utf8')
        six = tmp / '分图双细节.zip'
        labels = ['正面平铺图', '背面平铺图', '模特上身正面', '模特上身侧面', '设计细节图01', '设计细节图02']
        with ZipFile(six, 'w') as z:
            for label, data in zip(labels, images):
                z.writestr('00127_' + label + '.png', data)
        imported([table, six])
        check()
        assert '已配图 1 款' in el('.photoLine').inner_text()
        click('gallery')
        pictures(6)
        assert el('.viewGrid h4').count() == 6
        page.set_viewport_size({'width': 320, 'height': 830})
        fit()
        page.set_viewport_size({'width': 1360, 'height': 920})
        click('close')
        delivery()
        with ZipFile(package('split-six.zip')) as z:
            rows = [json.loads(t) for t in z.read('款式图片.jsonl').splitlines()]
            assert [x['SHA256'] for x in rows] == hashes
            assert [x['序号'] for x in rows] == [1, 2, 1, 2, 1, 2]
            assert [x['角度'] for x in rows[:4]] == labels[:4]
        click('photoSave')
        verified_media(download('six-originals.zip','imageVolume'), rows)
        print('PASS 分开平铺、正侧上身、双细节六张全收，手机布局和交付逐张核对')

        # 多交细节要能在界面中取舍。去重在选图之前，顺序以实际点击为准。
        start()
        details = tmp / '细节超量.zip'
        with ZipFile(details, 'w') as z:
            z.writestr('00127_正反平铺合图.png', images[0])
            for n in [1, 2, 3, 4]:
                z.writestr(f'00127_设计细节图0{n}.png', images[n if n<4 else 1])
        imported([table, details])
        check()
        assert '待核 1 款' in el('.photoLine').inner_text()
        click('gallery')
        picks = el('.candidates [data-do="photoPick"]')
        assert picks.count() == 3 and '最多保留 2 张' in el('#albumReview').inner_text()
        for n, count in [(2, 1), (0, 2), (2, 1), (1, 2)]:
            picks.nth(n).click()
            el(f'.viewGrid article:nth-child({count+1})').wait_for()
            page.wait_for_function("""n => document.querySelectorAll('[data-do=photoPick][aria-pressed=true]').length===n""",arg=count)
            assert el('[data-do=photoPick]:disabled').count() == (1 if count==2 else 0)
            fit()
        assert el('.viewGrid article').count() == 3
        chosen = [p.get_attribute('data-hash') for p in [picks.nth(0),picks.nth(1)]]
        click('close')
        click('progress')
        progress = download('选两张.json','saveProgress')
        assert '00127' not in progress.read_text(encoding='utf8')
        start()
        imported([table, details])
        check()
        click('progress')
        el('#progress').set_input_files(progress)
        el('.photoLine').get_by_text('已配图 1 款',exact=False).first.wait_for()
        delivery()
        with ZipFile(package('two-details.zip')) as z:
            items = [json.loads(t) for t in z.read('款式图片.jsonl').splitlines()]
            assert [x['SHA256'] for x in items] == [hashes[0],*chosen]
            assert [x['人工选图'] for x in items] == [False,True,True]
        click('photoSave')
        verified_media(download('two-detail-originals.zip','imageVolume'), items)
        print('PASS 细节图先去重，超量可选一到两张，撤回改选及恢复后只交付已选原图')

        # 使用浏览器画布自行生成两种格式的本地图，验证格式、角度和字节。
        start()
        formats = []
        for fmt in ['jpeg', 'webp']:
            data = page.evaluate("""fmt=>{const c=document.createElement('canvas');c.width=80;c.height=100;
                const ctx=c.getContext('2d');ctx.fillStyle=fmt==='jpeg'?'#0a6259':'#a9994a';ctx.fillRect(0,0,80,100);
                return c.toDataURL('image/'+fmt).split(',')[1]}""", fmt)
            path = tmp / ('item.' + fmt)
            path.write_bytes(base64.b64decode(data))
            formats.append(path)
        table.write_text('款号,正面平铺图,工艺细节图\n00127,item.jpeg,item.webp', encoding='utf8')
        rights=tmp/'格式演练授权.csv'
        rights.write_text('素材代号,授权版次,文件版本,授权依据,用途,权限范围,到期日,款号,文件摘要\n'+'\n'.join(
            f'D{i},V1,V1,SYNTH,内部预览,内部预览,2099-01-01,00127,{sha256(f.read_bytes()).hexdigest()}' for i,f in enumerate(formats)),encoding='utf-8-sig')
        imported([table, *formats,rights])
        assert el('[data-angle],#extraImageCol,#extraImageType').count()==0
        check()
        click('gallery')
        pictures(2)
        click('close')
        delivery()
        verified_index(package('formats.zip'), {sha256(f.read_bytes()).hexdigest(): ['00127', i * 2] for i, f in enumerate(formats)})
        print('PASS JPEG / WebP、表内文件名、按明确列名自动识别类型')

        start()
        table.write_text('款号\n00127', encoding='utf8')
        extra = tmp / 'DSC1217.png'
        extra.write_bytes(images[0])
        imported([table, extra])
        check()
        click('photoIssues')
        click('locatePhotos')
        el('.localName').filter(has_text='DSC1217.png').first.wait_for()
        click('close')
        delivery()
        with ZipFile(package('masked.zip')) as z:
            assert b'DSC1217.png' not in z.read('图片待核.csv')
            assert 'F01S01-2' in z.read('图片待核.csv').decode('utf8')
        print('PASS 未配款文件名仅在本机提示，缺图可按原表行号回查')

        if args.many:
            start()
            t0 = time.perf_counter()
            imported([args.many / '清单.csv', args.many / '图片.zip'])
            check()
            t1 = time.perf_counter()
            delivery()
            with ZipFile(package('many.zip')) as z:
                assert z.testzip() is None
                stats = json.loads(z.read('批次.json'))['photos']
                with ZipFile(args.many / '图片.zip') as rx:
                    assert stats['photos'] == len(rx.namelist()) and stats['unmatched'] == 0
                    assert stats['ready'] == len({name.split('_', 1)[0] for name in rx.namelist()})
                    for row in z.read('款式图片.jsonl').splitlines():
                        rec = json.loads(row)
                        assert sha256(rx.read(rec['款号'] + '_' + rec['角度'] + '.png')).hexdigest() == rec['SHA256']
                print('PASS 多文件图片 ZIP', stats['ready'], '款', stats['photos'], '张', round(t1 - t0, 2), '秒')

        if args.load:
            start()
            large = args.load / '大款图.xlsx'
            expected = json.loads((args.load / '期望.json').read_text())
            t0 = time.perf_counter()
            imported([large,args.load/'练习授权.csv'])
            t1 = time.perf_counter()
            check()
            t2 = time.perf_counter()
            click('gallery')
            first = next(iter(expected.values()))[0]
            pictures(sum(x[0] == first for x in expected.values()))
            last = list(expected.values())[-1][0]
            el('#photoSearch').fill(last)
            pictures(sum(x[0] == last for x in expected.values()))
            click('close')
            delivery()
            ids = verified_index(package('load.zip'), expected)
            print('PASS 混合单元格和浮动图片', large.stat().st_size, '字节', len(ids), '张',
                  '读表及核对耗时', round(t1-t0, 2), round(t2-t1, 2), '秒')
            volumes = sorted({r['卷'] for r in ids})
            click('photoSave')
            for i in (volumes if args.all_volumes else sorted({volumes[0], volumes[-1]})):
                path = download(f'卷{i}.zip', None, f'[data-do="imageVolume"][data-i="{i}"]')
                verified_media(path, [item for item in ids if item['卷'] == i])
                if args.all_volumes:
                    if i % 10 == 0:
                        print('已逐张验证', i, '/', len(volumes), '卷', flush=True)
            print('PASS 逐张核验原图，全部' if args.all_volumes else 'PASS 验证首尾两卷，共', len(volumes), '卷')
            rows = args.load / '大色码.xlsx'
            if rows.exists():
                start()
                t = time.perf_counter()
                imported([rows])
                check()
                delivery()
                with ZipFile(package('many-rows.zip')) as z:
                    elapsed = time.perf_counter() - t
                    assert z.testzip() is None
                    n = json.loads(z.read('批次.json'))['stats']['ok']
                    with closing(load_workbook(BytesIO(z.read('核对与标准表.xlsx')), read_only=True)) as book:
                        assert book['B02'].max_row == n + 1
                        assert book['B02']['C' + str(n + 1)].value == f'S-{n-1:07}'
                    assert len(z.read('标准记录.jsonl').splitlines()) == n
                    print('PASS 大表浏览器导入到交付', n, '行', round(elapsed, 2), '秒')

            if args.stream:
                # 临时配置的浏览器沙盒没有系统保存对话框。使用真实的 OPFS 句柄替代选择路径的操作。
                assert len(volumes) > 1
                mock = 'http://127.0.0.1:8777/galaxy-test.html'
                # 用本机 File 读取同一份完整交付页。避免把内嵌权重经调试协议转成巨型 JSON。
                page.route(mock, lambda r: r.fulfill(body='<input type="file" id="pageFile">', content_type='text/html; charset=utf-8'))
                page.goto(mock)
                el('#pageFile').set_input_files(args.app.resolve())
                page.evaluate("""async()=>{const text=await document.getElementById('pageFile').files[0].text();
                    document.open();document.write(text);document.close()}""")
                wait('#dropzone')
                el('#inspectFirst').check()
                assert net == [mock], net
                net.clear()
                page.evaluate("""async()=>{const dir=await navigator.storage.getDirectory();
                    window.testOut=await dir.getFileHandle('test.zip',{create:true});
                    window.showSaveFilePicker=async()=>window.testOut}""")
                imported([large])
                check()
                delivery()
                click('photoSave')
                click('allImages')
                el('#toast:has-text("已将原图"), dialog[open]').first.wait_for()
                if el('dialog[open]').count():
                    raise AssertionError(el('dialog').inner_text())
                with page.expect_download() as event:
                    page.evaluate("""async()=>{const a=document.createElement('a');a.href=URL.createObjectURL(await window.testOut.getFile());a.download='out.zip';a.click()}""")
                path = tmp / '流式合并.zip'
                event.value.save_as(path)
                verified_media(path, ids)
                print('PASS 浏览器流式写入，测试文件句柄', path.stat().st_size, '字节')

        assert not net and not errors, (net, errors)
        print('PASS Chrome', browser.version, '离线请求', len(net), '页面错误', len(errors))
    except Exception:
        if not page.is_closed():
            print(el('body').inner_text()[:850])
        print('errors', errors, net)
        raise
    finally:
        ctx.close()


if __name__ == '__main__':
    cli = argparse.ArgumentParser()
    cli.add_argument('--app', type=Path, default=ROOT / '工作台.html')
    cli.add_argument('--browser', default='chrome')
    cli.add_argument('--load', type=Path, help='大文件样本.py 生成的目录')
    cli.add_argument('--many', type=Path, help='大文件样本.py --many 40000 生成的目录')
    cli.add_argument('--stream', action='store_true', help='验证原图合并写入临时浏览器文件系统')
    cli.add_argument('--all-volumes', action='store_true', help='逐卷解压，核对每张原图的摘要，需足够的临时空间')
    with TemporaryDirectory(prefix='galaxy-photo-', ignore_cleanup_errors=True) as d, sync_playwright() as pw:
        test(pw, cli.parse_args(), Path(d))
