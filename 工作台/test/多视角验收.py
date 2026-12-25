"""独立临时浏览器。按传入的本机案例核对图片来源、款号、类别及多批交图。"""
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile
from hashlib import sha256
import argparse
import json
from openpyxl import load_workbook
from playwright.sync_api import sync_playwright

BASE = Path(__file__).resolve().parents[2]
DEFAULT = BASE / '工作台' / '示例'
NAMES = ['正反面平铺合图', '模特上身多视角01', '模特上身多视角02', '设计细节图01', '设计细节图02']
LABELS = ['正反面平铺合图', '模特上身多视角 01', '模特上身多视角 02', '设计细节图 01', '设计细节图 02']
GROUPS = ['平铺图', '模特上身多视角', '模特上身多视角', '设计细节图', '设计细节图']


def exercise(play, args, tmp):
    book = args.case_dir / '合图与多视角案例.xlsx'
    folder = args.case_dir / '多视角'
    with ZipFile(folder / '原图.zip') as z:
        assert z.namelist() == [f'JK001_{n}.png' for n in NAMES]
        original = [z.read(n) for n in z.namelist()]
    with ZipFile(book) as z:
        assert [z.read(f'xl/media/image{i}.png') for i in range(1, 6)] == original
    digests = [sha256(x).hexdigest() for x in original]
    assert len(set(digests)) == 5
    demo, demo_labels, demo_images = book, LABELS, original
    if args.case_dir.resolve() == DEFAULT.resolve():
        demo = DEFAULT / '实拍' / '04_实拍款图.xlsx'
        demo_labels = ['正面平铺图', *LABELS[1:]]
        with ZipFile(demo) as z:
            demo_images = [z.read(f'xl/media/image{i}.jpeg') for i in range(1, 6)]
        sources = json.loads((demo.parent / '照片来源.json').read_text('utf8'))['styles']['JK001']['images']
        assert [sha256(b).hexdigest() for b in demo_images] == [p['sha256'] for p in sources]
    width = 1440
    browser = play.chromium.launch(channel=args.browser, headless=True)
    ctx = browser.new_context(offline=True, accept_downloads=True, locale='zh-CN',
                              viewport={'width': width, 'height': 900})
    page = ctx.new_page()
    page.set_default_timeout(20000)
    net, errors = [], []
    page.on('pageerror', lambda e: errors.append(str(e)[:300]))
    page.on('request', lambda r: net.append(r.url[:70]) if r.url.startswith(('http:', 'https:')) else None)
    L = page.locator

    def op(action, scope=''):
        return L(scope + '[data-do="' + action + '"]').first

    def click(action, scope=''):
        op(action, scope).click()

    def shot(name, full=False):
        if args.shots:
            args.shots.mkdir(exist_ok=True, parents=True)
            page.mouse.move(0, 0)
            page.screenshot(path=args.shots / (name + '.png'), animations='disabled', full_page=full)

    def get(action, name=None):
        with page.expect_download() as evt:
            click(action)
        out = tmp / (name or evt.value.suggested_filename)
        evt.value.save_as(out)
        return out

    def decoded(selector, count):
        items = L(selector)
        items.nth(count-1).wait_for()
        assert items.count() == count
        assert items.evaluate_all("""async a=>{
          await Promise.all(a.map(i=>i.decode()));
          return a.every(i=>i.complete && i.naturalWidth>0 && i.naturalHeight>0)
        }""")

    def fit(w, h=844):
        page.set_viewport_size({'width': w, 'height': h})
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1'), w
        assert L('dialog[open]').evaluate_all('a=>a.every(d=>d.scrollWidth<=d.clientWidth+1)'), w
        assert L('.gxMast').evaluate("""bar=>{
          const logo=bar.querySelector('.gxMark').getBoundingClientRect();
          const rects=[...bar.querySelectorAll('a,b,button:not([hidden])')].map(e=>e.getBoundingClientRect());
          const separate=(a,b)=>a.right<=b.left||a.left>=b.right||a.bottom<=b.top||a.top>=b.bottom;
          return rects.every((el,i)=>separate(el,logo)&&rects.slice(i+1).every(b=>separate(el,b)))&&
            (innerWidth<=750?logo.left<20:Math.abs((logo.left+logo.right)/2-innerWidth/2)<3);
        }"""), ('字标或工具位置', w)

    def home():
        page.goto(args.app.resolve().as_uri())
        L('#dropzone').wait_for()
        L('#inspectFirst').check()
        decoded('.plate img', 5)

    def verify_check():
        L('#tableKind').wait_for()
        assert L('#tableKind').input_value() == 'D05'
        click('check')
        L('#records').wait_for()
        decoded('img[data-row-picture][src]', 5)
        assert 'JK001' in L('#detail').inner_text()
        assert '已配图 1 款' in L('.photoLine').inner_text()
        assert '待核 0 款' in L('.photoLine').inner_text()

    def audit(tag, expected=original):
        click('delivery')
        L('.delivery').wait_for()
        data = get('download', tag + '-common.zip')
        with ZipFile(data) as z:
            entries = [json.loads(x) for x in z.read('款式图片.jsonl').splitlines()]
            assert all(v['款号'] == 'JK001' for v in entries)
            assert [v['图片类型'] for v in entries] == GROUPS
            assert [v['序号'] for v in entries] == [1, 1, 2, 1, 2]
            assert [v['SHA256'] for v in entries] == [sha256(b).hexdigest() for b in expected]
            assert len({v['路径'] for v in entries}) == 5
            assert json.loads(z.read('款式证据.jsonl'))['图片'] == entries
        click('photoSave')
        media = get('imageVolume', tag + '-originals.zip')
        with ZipFile(media) as z:
            assert z.testzip() is None and len(z.namelist()) == 6
            assert json.loads(z.read('款式图片索引.json'))['原图'] == entries
            assert [z.read(x['路径']) for x in entries] == expected
        if args.output:
            args.output.mkdir(parents=True, exist_ok=True)
            for p in (data, media):
                with (args.output / p.name).open('xb') as f:
                    f.write(p.read_bytes())
        if L('dialog[open]').count():
            click('close')

    try:
        home()
        for w in [320, 360, 390, 420, 580, 690, 700, 768, 900, 901, 1024, 1120, 1130, 1280, 1366, 1440, 1920]:
            fit(w)
            if w == 390:
                shot('mobile', True)
            if w == 1440:
                assert len(set(L('.plateImage').evaluate_all('a=>a.map(i=>i.getBoundingClientRect().top)'))) == 1
        fit(width, 920)
        shot('home', True)
        assert L('[data-do="menu"], .homeLinks, [data-do="template"]').count() == 0
        assert L('[data-do="resources"]').count() == 1 and L('[data-do="pick"]').count() == 1
        click('resources')
        assert L('[name=flat]:checked').input_value() == 'combined'
        assert L('[name=details]:checked').input_value() == 'one'
        assert L('[data-do=template]').count() == 1
        shot('template')
        for flat, detail in [('combined','one'), ('combined','two'), ('split','one'), ('split','two')]:
            L(f'[name="flat"][value="{flat}"] + span').click()
            L(f'[name="details"][value="{detail}"] + span').click()
            head = [LABELS[0]] if flat == 'combined' else ['正面平铺图','背面平铺图']
            count = 2 if detail == 'two' else 1
            slots = 6 - len(head) - count
            head.extend(f'模特上身多视角 {i + 1:02d}' for i in range(slots))
            head.extend(LABELS[3:3 + count])
            labels = {'正反面平铺合图': '正反合图', '正面平铺图': '正面平铺', '背面平铺图': '背面平铺'}
            captions = [labels.get(s,s.replace('模特上身多视角','上身').replace('设计细节图','细节')) for s in head]
            assert L('.sheetFields span').all_text_contents() == ['款号', *captions]
            assert '最多 6 张' in L('#templateForm').inner_text() and '不必填满' in L('#templateForm').inner_text()
            fit(320)
            fit(width, 920)
            wb = load_workbook(get('template'))
            assert next(wb.active.values) == ('款号', *head)
            assert wb.active.max_column == 7 and wb.active.max_row == 1
            assert all('最多 6 张' in c.comment.text for c in wb.active[1])
            assert wb.active.column_dimensions['A'].number_format == '@'
            wb.close()
        shot('two-details')
        L('dialog [data-page="practice"]').click()
        assert get('caseBook').read_bytes() == demo.read_bytes()
        click('close')
        for i, total in [(0, 1), (1, 2), (2, 2), (-1, 5)]:
            L(f'.filterKey[data-i="{i}"]').click()
            assert L('article.plate:visible').count() == total
            assert L('.filterKey[aria-pressed=true]').count() == 1
            click('plate', '.plate:not([hidden]) ')
            decoded('#caseFull[src]', 1)
            assert L('#platePosition').inner_text() == f'01 / 0{total}'
            if total > 1:
                one = L('#caseFull').get_attribute('src')
                page.keyboard.press('ArrowRight')
                decoded('#caseFull[src]', 1)
                assert L('#caseFull').get_attribute('src') != one
                assert L('#platePosition').inner_text().startswith('02')
                page.keyboard.press('ArrowLeft')
                assert L('#caseFull').get_attribute('src') == one
            if i == 1:
                shot('look')
            click('plateZoom')
            assert op('plateZoom').get_attribute('aria-pressed') == 'true'
            click('plateZoom')
            page.keyboard.press('Escape')
            L('dialog[open]').wait_for(state='hidden')
        print('PASS 5 张封面、四种筛选、键盘切换、放大、四种空表、17 档宽度')
        click('caseTry')
        L('#tableKind').wait_for()
        assert L('select[data-angle]').evaluate_all('a=>a.map(x=>x.value)') == [demo_labels[0], *GROUPS[1:]]
        assert L('#scope').input_value() == 'DEMO-JK001'
        shot('mapping', True)
        verify_check()
        shot('review', True)
        L('[data-do="rowPlate"]').nth(3).click()
        decoded('img[data-thumb][src]', 5)
        decoded('#zoomPhoto img', 1)
        assert L('#zoomPhoto img').get_attribute('src') == L('.viewGrid img').nth(3).get_attribute('src')
        page.keyboard.press('Escape')
        assert not L('#zoomPhoto').is_visible()
        assert L('.viewGrid h4').all_text_contents() == demo_labels
        assert L('.noThumb').count() == 0
        shot('gallery')
        for w in (820, 390, 320):
            fit(w)
            if w == 390:
                shot('mobile-review')
        fit(width, 920)
        for thumb in L('.viewGrid .thumb').all():
            thumb.click()
            L('#zoomPhoto').wait_for()
            page.keyboard.press('Escape')
            assert L('dialog[open]').count() and not L('#zoomPhoto').is_visible()
        click('close')
        audit('demo', demo_images)
        assert L('[data-do="libAdopt"]').count() == 0
        print('PASS 试用批次五张全部展示、逐张放大关闭、三类连续序号、原图交付内容一致')
        for tag, files in [('xlsx', [book]), ('zip', [folder / '款号清单.csv', folder / '原图.zip'])]:
            home()
            L('#files').set_input_files(files)
            verify_check()
            click('gallery')
            decoded('img[data-thumb][src]', 5)
            assert L('.viewGrid h4').all_text_contents() == LABELS
            click('close')
            audit(tag)
            assert L('[data-do="libAdopt"]').count() == 1
        print('PASS 正式导入 XLSX、款号清单与原图 ZIP 均一次配齐，三次交付的 15 个文件逐一与原件相同')
        home()
        click('libEntry')
        click('libCreate')
        L('#libScope').fill('独立试款')
        for name in ['#libPass', '#libRepeat']:
            L(name).fill('Temporary-demo-2026')
        click('libUnlock')
        L('.openBar').wait_for()
        assert not L('.lookbook, [data-do="caseTry"]').count()
        L('#files').set_input_files(book)
        verify_check()
        click('visionHome')
        click('visionIndex', 'dialog ')
        L('dialog [data-do="visionIndex"]').wait_for(state='hidden', timeout=45000)
        L('#probeStyle').wait_for(timeout=45000)
        assert L('#probeIndex option').all_text_contents() == [f'第 {n} 张' for n in range(1, 7)]
        for kind in ['模特上身多视角', '设计细节图']:
            seen = set()
            for number in ['1', '2']:
                L('#probeStyle').fill('JK001')
                L('#probeAngle').select_option(kind)
                L('#probeIndex').select_option(number)
                click('visionSource', 'dialog ')
                L('.queryHero img').wait_for()
                seen.add(L('.queryHero img').first.get_attribute('src'))
                assert '原始指定　JK001 · ' + kind in L('dialog').inner_text()
                click('visionHome', 'dialog ')
            assert len(seen) == 2, '抽查同类不同序号时误用同图'
        click('close')
        click('delivery')
        click('libPreview')
        click('libSave', 'dialog ')
        L('dialog:has-text("已存入")').wait_for(timeout=45000)
        click('close')
        click('libEntry')
        click('libItem', 'dialog ')
        decoded('.evidenceImages img', 5)
        assert L('.evidenceImages img').evaluate_all("""a=>a.every(i=>
          Math.max(i.naturalWidth,i.naturalHeight)>128&&Math.max(i.naturalWidth,i.naturalHeight)<=384&&
          atob(i.src.split(',')[1]).length<=24576)""")
        assert L('.evidenceImages b').all_text_contents() == LABELS
        assert L('.evidenceImages small').all_text_contents() == [d[:12] for d in digests]
        shot('library')
        fit(390)
        print('PASS 模特与细节图各抽查两个不同序号，建索引后五个摘要与款式库卡片逐一对应')
        assert not net and not errors, (net, errors)
        print('PASS', args.browser, browser.version, '外部请求 0，页面错误 0')
    except Exception:
        print('PAGE', L('body').inner_text()[:400], 'errors', errors, 'net', net)
        raise
    finally:
        ctx.close()
        browser.close()


if __name__ == '__main__':
    cli = argparse.ArgumentParser()
    cli.add_argument('--app', type=Path, default=BASE / '工作台.html')
    cli.add_argument('--case-dir', type=Path, default=DEFAULT)
    cli.add_argument('--browser', default='chrome')
    cli.add_argument('--shots', type=Path)
    cli.add_argument('--output', type=Path, help='另存交付结果到空目录，供独立复核')
    with TemporaryDirectory(prefix='galaxy-views-', ignore_cleanup_errors=True) as name, sync_playwright() as pw:
        exercise(pw, cli.parse_args(), Path(name))
