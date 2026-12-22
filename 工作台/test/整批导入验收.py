"""公开自绘款图与虚构报表。离线实测整夹选取、先图后表、补图、按 SKU 找款和进度。"""
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile
import argparse
import base64
import json
import subprocess
from io import BytesIO
from openpyxl import load_workbook
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[2]
parser=argparse.ArgumentParser()
parser.add_argument('--app',type=Path,default=ROOT/'OpenFuZhuang.html')
parser.add_argument('--shots',type=Path)
args=parser.parse_args()

def run(pw,work):
    with ZipFile(ROOT/'工作台/示例/多视角/原图.zip') as z:
        image=z.read('JK001_正反面平铺合图.png')
        detail=z.read('JK001_设计细节图01.png')
    folder=work/'秋季商品'
    sub=folder/'款图'
    sub.mkdir(parents=True)
    plain=folder/'商品色码.csv'
    heading='款号,SKU编码,颜色,尺码'
    plain.write_text(heading+'\n'+'\n'.join(f'K{i:04},AB-{i:05}-S,雾蓝色,S' for i in range(1,160)),encoding='utf8')
    photo=sub/'K0159_正反面平铺合图.png'
    photo.write_bytes(image)
    (folder/'~$商品色码.xlsx').write_bytes(b'lock')
    (sub/'历史表.csv').write_text(heading+'\nOLD,OTH-01,蓝色,M',encoding='utf8')
    (folder/'其他.json').write_text('invalid',encoding='utf8')
    (folder/'需另存.et').write_text('test',encoding='utf8')
    (folder/'封面.docx').write_text('test',encoding='utf8')
    browser=pw.chromium.launch(channel='chrome',headless=True)
    ctx=browser.new_context(offline=True,accept_downloads=True,locale='zh-CN',viewport={'width':1280,'height':900},device_scale_factor=1.5 if args.shots else 1)
    tab=ctx.new_page()
    tab.set_default_timeout(18000)
    bad=[]
    q=tab.locator
    ctx.on('request',lambda req:bad.append('network') if req.url.startswith(('http:','https:')) else None)
    tab.on('pageerror',lambda err:bad.append(str(err)[:150]))
    def ready():
        q('#view[aria-busy=false]').wait_for()
        if q('dialog[open] #dlgTitle').count() and '这一步需要核对' in q('#dlgTitle').inner_text():
            raise AssertionError(q('#dialog').inner_text()[:250])
    def click(name):
        q(f'[data-do="{name}"]:visible').first.click()
        ready()
    def stage(i):
        q(f'[data-step="{i}"][aria-current=step]').wait_for()
        ready()
    def reset():
        click('clear')
        if q('[data-do=yesClear]').count():click('yesClear')
        stage(1)
    def drop(name,data):
        tab.evaluate("""([n,input])=>{const d=new DataTransfer();
          d.items.add(new File([Uint8Array.from(atob(input),x=>x.charCodeAt(0))],n));
          document.body.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:d}))}""",
          [name,base64.b64encode(data).decode()])
        ready()
    def directory_drop():
        # 模拟 Chromium 分页枚举目录。真实 File 对象仍由本机页面和原工作线程处理。
        tab.evaluate(r"""([heading,input])=>{
          window.ofzReads=[];
          const dir=(name,...batches)=>({name,isDirectory:true,createReader:()=>({
            readEntries:ok=>queueMicrotask(()=>ok(batches.shift()||[]))})});
          const file=(path,data)=>{
            const name=path.split('/').at(-1);
            return {name,isFile:true,fullPath:'/本批/'+path,file:(ok,fail)=>{
              window.ofzReads.push(path);
              queueMicrotask(()=>data?ok(new File([data],name)):fail(new Error('占位文件未下载')));
            }};
          };
          const extra=Array.from({length:103},(_,i)=>file('忽略'+i+'.txt'));
          const folder=dir('本批',extra.slice(0,100),extra.slice(100).concat([
            file('~$本批.xlsx'),file('配置.json'),file('一份待下载.xlsx'),
            file('商品色码.csv',heading+'\nJK001,AA-9,雾蓝色,S'),
            dir('图片',[file('图片/旧表.csv'),file('图片/JK001_正反面平铺合图.png',Uint8Array.from(atob(input),x=>x.charCodeAt(0)))])
          ]));
          const event=new DragEvent('drop',{bubbles:true,cancelable:true});
          Object.defineProperty(event,'dataTransfer',{value:{files:[],items:[{kind:'file',webkitGetAsEntry:()=>folder}]}});
          document.body.dispatchEvent(event);
        }""",[heading,base64.b64encode(image).decode()])
        q('#intakeCount').wait_for()
    def native_drop(allow_picker=True):
        client=ctx.new_cdp_session(tab)
        try:
            box=q('#dropzone').bounding_box()
            for phase in ['dragEnter','dragOver','drop']:
                client.send('Input.dispatchDragEvent',{'type':phase,'x':box['x']+32,'y':box['y']+20,
                    'data':{'items':[],'files':[str(folder.resolve())],'dragOperationsMask':1}})
        finally:
            client.detach()
        q('#intakeCount,[data-do="retryFolder"]').first.wait_for()
        if q('[data-do="retryFolder"]').count():
            assert allow_picker,'可读取的目录被错误要求重新选择'
            assert '没有导入任何新文件' in q('#dialog').inner_text()
            with tab.expect_file_chooser() as fc:click('retryFolder')
            fc.value.set_files(folder)
            print('PASS 本机浏览器限制拖放目录时提示中文，直接重选原目录')
        else:
            print('PASS 本机浏览器原生拖放目录')
        q('#intakeCount').wait_for()
        assert q('[data-pick-file=sheet]').count()==1 and '1 张图片' in q('#intakeCount').inner_text()
    def unreadable_drop():
        # 枚举在第一批返回后中断。不能把残余的历史表带到下一个批次。
        tab.evaluate(r"""()=>{
          const partial={name:'资料',isDirectory:true,createReader:()=>{
            let first=true;
            return {readEntries(ok,fail){if(first){first=false;ok([{isFile:true,name:'旧表.csv'}])}
              else fail(new DOMException('failed','EncodingError'))}};
          }};
          const event=new DragEvent('drop',{bubbles:true,cancelable:true});
          Object.defineProperty(event,'dataTransfer',{value:{files:[],items:[
            {kind:'file',webkitGetAsEntry:()=>partial}]}});
          document.body.dispatchEvent(event);
        }""")
        q('[data-do="retryFolder"]').wait_for()
        assert '没有导入任何新文件' in q('#dialog').inner_text() and '旧表.csv' not in q('#dialog').inner_text()
        click('close')
        print('PASS 目录中途失败后丢弃不完整的清单，取消不改变本批')
    def sizes(where):
        for width in [320,360,390,540,768,1024,1280]:
            tab.set_viewport_size({'width':width,'height':900})
            assert tab.evaluate('()=>document.documentElement.scrollWidth<=innerWidth+1'),(where,width)
            assert tab.evaluate('()=>[...document.querySelectorAll("dialog[open],.jumpStyle")].every(el=>el.scrollWidth<=el.clientWidth+1)'),(where,width,'box')
    def shot(name):
        if args.shots:
            args.shots.mkdir(exist_ok=True,parents=True)
            tab.screenshot(path=args.shots/(name+'.png'),animations='disabled')
    def excel():
        with tab.expect_download() as ev:click('excel')
        wb=load_workbook(BytesIO(Path(ev.value.path()).read_bytes()),data_only=False)
        to=set()
        for cell in wb['使用说明']['A']:
            if not cell.hyperlink:continue
            assert not cell.hyperlink.target and cell.hyperlink.location.endswith("'!A1")
            to.add(cell.hyperlink.location.split("'")[1])
        assert to==set(wb.sheetnames)-{'使用说明'},(to,wb.sheetnames)
        if '问题汇总' in wb.sheetnames:
            for anchor in wb['问题汇总']['F'][1:]:
                assert not anchor.hyperlink.target
                sheet,addr=anchor.hyperlink.location.split('!')
                assert wb[sheet.strip("'")][addr].value==anchor.value
        return wb
    def guarded():
        return tab.evaluate("""()=>{const e=new Event('beforeunload',{cancelable:true});window.dispatchEvent(e);return e.defaultPrevented}""")
    def checkpoint():
        click('progress')
        with tab.expect_download() as ev:click('saveProgress')
        return Path(ev.value.path()).read_bytes()
    def restore(content):
        click('progress')
        q('#progress').set_input_files({'name':'保存进度.json','mimeType':'application/json','buffer':content})
        q('#view[aria-busy=false]').wait_for()
    try:
        tab.goto(args.app.resolve().as_uri(),timeout=65000)
        q('#dropzone').wait_for()
        seed="import {demoBatch} from './数据准备/office-batch.mjs'; await demoBatch({root:process.argv[1]});"
        subprocess.run(['node','--input-type=module','-e',seed,str(work)],cwd=ROOT,check=True)
        office=next(work.glob('模拟_*'))
        source=office/'01_feishu_B02_核对.json'
        original=source.read_bytes()
        source.write_bytes(original.replace(b'00127',b'00456'))
        q('#batchFolder').set_input_files(office)
        q('#intakeCount').wait_for()
        assert q('[data-pick-file=sheet]:disabled').count()==3
        assert '退回验货' in q('#dialog').inner_text() and '核对与标准表.xlsx' not in q('#dialog').inner_text()
        click('acceptIntake')
        q('#dialog').get_by_text('办公批次不完整',exact=False).wait_for()
        tab.keyboard.press('Escape')
        q('dialog[open]').wait_for(state='detached')
        source.write_bytes(original)
        q('#batchFolder').set_input_files(office)
        q('#intakeCount').wait_for()
        click('acceptIntake')
        stage(3)
        assert '2026-09-30' in q('#batch').inner_text() and '模拟' in q('#batch').inner_text()
        assert '可复架量' in q('#view').inner_text() and '1 条记录需要核对' in q('#view').inner_text()
        assert 'F03S01-2' in q('#view').inner_text() and '缺图 1 款' not in q('#view').inner_text()
        reset()
        with tab.expect_file_chooser() as fc:click('batchFolder')
        fc.value.set_files(folder)
        q('#intakeCount').wait_for()
        assert q('[data-pick-file=sheet]').count()==1
        for msg in ['子目录里的 1 份报表','1 份 JSON','1 份 ET','1 个临时或隐藏文件','1 个其他格式文件']:
            assert msg in q('#dialog').inner_text(),msg
        sizes('整夹')
        shot('excluded')
        q('[data-pick-file=sheet]').uncheck()
        assert '补选报表' in q('[data-do=acceptIntake]').inner_text()
        tab.keyboard.press('Escape')
        q('dialog[open]').wait_for(state='detached')
        stage(1)
        if args.shots:
            example=work/'本周新品'
            (example/'款图').mkdir(parents=True)
            (example/'商品色码.csv').write_text(heading+'\n'+'\n'.join(f'JK001,JK001-{sz},雾蓝色,{sz}' for sz in 'SML'),encoding='utf8')
            (example/'设计评审.csv').write_text('款号,开发号,版次,评审时间,结果,原因\nJK001,K17,V1,20250901,改后再看,口袋条纹错位\nJK001,K17,V2,20250902,通过,条纹已对齐',encoding='utf8')
            with ZipFile(ROOT/'工作台/示例/多视角/原图.zip') as z:
                for name in z.namelist():
                    if name.endswith('.png'):(example/'款图'/Path(name).name).write_bytes(z.read(name))
            q('#batchFolder').set_input_files(example)
            q('#intakeCount').wait_for()
            assert '2 份报表' in q('#intakeCount').inner_text() and '5 张图片' in q('#dialog').inner_text()
            q('#dialog').screenshot(path=args.shots/'folder.png',animations='disabled')
            tab.keyboard.press('Escape')
            q('dialog[open]').wait_for(state='detached')
        unreadable_drop()
        stage(1)
        native_drop()
        click('acceptIntake')
        stage(4)
        assert q('.headcount').inner_text()=='159'
        assert '缺图 158 款' in q('#view').inner_text()
        assert not q('#view').get_by_text('OLD',exact=True).count()
        q('#styleSearch').fill('ab-00159-s')
        assert 'K0159' in q('#styleHint').inner_text()
        q('#styleSearch').press('Enter')
        assert q('.styleProof h2').first.inner_text()=='K0159'
        q('#cardImages img').first.wait_for()
        sizes('按 SKU 定位')
        click('styleTags')
        assert q('.tgCode').inner_text()=='K0159'
        tab.keyboard.press('8')
        q('[data-tag="exit"]:visible').first.click()
        q('#tagRoom').wait_for(state='detached')
        assert '动销款' in q('.story').inner_text()
        unreadable_drop()
        stage(4)
        assert '动销款' in q('.story').inner_text()
        q('#styleSearch').fill('没有此款')
        assert q('#card').is_disabled() and '本批未找到' in q('#styleHint').inner_text()
        q('#styleSearch').fill('K0')
        q('#styleSearch').press('Enter')
        assert q('.styleProof h2').first.inner_text()=='K0159'
        q('#styleSearch').fill('')
        drop('K0159_设计细节图.png',detail)
        stage(4)
        q('#cardImages img').nth(1).wait_for()
        assert '动销款' in q('.story').inner_text()
        drop('不应加入.csv',(heading+'\nWRONG,001,雾蓝色,S').encode())
        assert '需要补表时' in q('#toast').inner_text() and q('.headcount').inner_text()=='159'
        click('gallery')
        q('#photoSearch').fill('AB-00159-S')
        assert q('#albumReview h2').inner_text()=='K0159'
        click('close')
        wb=excel()
        assert wb['B02'].max_row==160 and wb['款式图片'].max_row==3
        assert wb['图片待核'].max_row==159 and '动销款' in str(list(wb['款式打标'].values)[-1])
        reset()
        print('PASS 整夹导入、排除说明、取消、159 款按 SKU 定位、部分缺图可先下载、打标和补图后可对账')
        q('#files').set_input_files(photo)
        assert '补选报表' in q('[data-do=acceptIntake]').inner_text()
        with tab.expect_file_chooser() as fc:click('acceptIntake')
        fc.value.set_files(plain)
        assert '1 份报表' in q('#intakeCount').inner_text()
        click('acceptIntake')
        stage(4)
        assert q('.headcount').inner_text()=='159'
        reset()
        drop('单表.csv',(heading+'\nK0159,AA-9,雾蓝色,S').encode('utf8'))
        stage(4)
        drop('K0159_正反面平铺合图.png',image)
        stage(4)
        q('#cardImages img').first.wait_for()
        assert q('.headcount').inner_text()=='1'
        assert not bad,bad
        print('PASS 先交图再补表、先交表再拖图、无网络请求或页面错误')
        reset()
        directory_drop()
        assert not tab.evaluate('window.ofzReads')
        assert '103 个其他格式文件' in q('#dialog').inner_text()
        q('[data-pick-file=sheet]').first.uncheck()
        click('acceptIntake')
        stage(4)
        q('#cardImages img').first.wait_for()
        assert tab.evaluate('window.ofzReads')==['商品色码.csv','图片/JK001_正反面平铺合图.png']
        reset()
        directory_drop()
        click('acceptIntake')
        q('#dialog').get_by_text('一份待下载.xlsx 无法读取',exact=False).wait_for()
        assert q('[data-pick-file=sheet]:checked').count()==2
        q('[data-pick-file=sheet]').first.uncheck()
        click('acceptIntake')
        stage(4)
        q('#cardImages img').first.wait_for()
        assert len(tab.evaluate('window.ofzReads'))==3
        reset()
        print('PASS 分页拖入文件夹、确认前零文件读取、只读勾选项、云盘占位失败可重新勾选')
        broken=work/'两张表'
        broken.mkdir()
        (broken/'01_需要另存.xlsx').write_bytes(b'not an XLSX')
        (broken/'错误图片包.zip').write_bytes(b'not a ZIP')
        (broken/'02_有效表格.csv').write_text(heading+'\nAA01,AA01-S,雾蓝,S',encoding='utf8')
        q('#batchFolder').set_input_files(broken)
        click('acceptIntake')
        assert '01_需要另存.xlsx' in q('#dialog .notice').first.inner_text()
        assert q('[data-pick-file=sheet]:checked').count()==2
        q('[data-pick-file=sheet]').first.uncheck()
        click('acceptIntake')
        assert '错误图片包.zip' in q('#dialog .notice').first.inner_text()
        assert q('[data-pick-file=sheet]:checked').count()==1
        q('[data-pick-file=archive]').uncheck()
        click('acceptIntake')
        stage(4)
        assert q('.headcount').inner_text()=='1'
        assert not guarded()
        reset()
        print('PASS 错文件保留候选，不静默跳过，取消勾选后单表正常，自动识别不触发离开提示')
        q('#inspectFirst').check()
        q('#files').set_input_files([
            {'name':'评审.csv','mimeType':'text/csv','buffer':(
                '款号,开发号,版次,评审时间,结果,原因,波段\n'
                'A01,T01,v1,20250901,通过,配色比较清爽,秋\n,T02,v1,20250902,改后再看,颜色,冬').encode()},
            {'name':'仓库验货.csv','mimeType':'text/csv','buffer':(
                '仓代号,检验批,SKU编码,实退量,实检量,可复架量,现象\nWH-A,CK1,UNKNOWN,5,5,4,袖口').encode()}])
        stage(2)
        click('check')
        stage(3)
        assert q('#issue').get_attribute('aria-label')=='按未配款原因筛选'
        assert q('#issue option').count()==4
        q('#issue').select_option(value='只有开发号，尚未确定正式款号')
        assert q('#records tbody tr').count()==1 and 'T02' in q('#records').inner_text()
        q('#which').select_option('F02S01')
        assert q('#issue').count()==0 and 'UNKNOWN' in q('#records').inner_text()
        q('#which').select_option('F01S01')
        assert q('#issue option').count()==3 and q('#records tbody tr').count()==2
        q('[data-tab=ok]').click()
        assert not q('#issue').count() and q('#records tbody tr').count()==3
        click('delivery')
        assert excel()['问题汇总'].max_row==4
        reset()
        drop('经营核算.csv',('主体代号,渠道,期间,款号,版次,统计口径,净收入,成本,渠道费\n'
                        'AC,线上,2026-09,A,V1,结算,7395,495.29,45').encode())
        stage(2)
        click('check')
        stage(3)
        click('delivery')
        stage(4)
        drop('K0159_正反面平铺合图.png',image)
        assert '受限分区不接收款图' in q('#toast').inner_text()
        assert q('.headcount').inner_text()=='1' and '款式图片' not in excel().sheetnames
        reset()
        print('PASS 受限分区不读取拖入的图片，原有报表可独立交付')
        q('#inspectFirst').uncheck()
        print('PASS 按未配款原因和原表联动筛选，切换后不遗留旧条件，Excel 可回查原行')
        sample=(heading+'\nK0159,AA-9,雾蓝色,').encode()
        drop('待确认.csv',sample)
        stage(3)
        assert not guarded()
        click('delivery')
        assert excel()['问题汇总']['E2'].value==1
        q('[data-do="go"][data-step="3"]').click()
        q('[data-cell="尺码"]').fill('S')
        assert guarded()
        drop('K0159_正反面平铺合图.png',image)
        assert '先保存当前行' in q('#toast').inner_text()
        assert guarded() and q('[data-cell="尺码"]').input_value()=='S'
        click('edit')
        assert guarded()
        click('delivery')
        click('styleTags')
        tab.keyboard.press('8')
        assert guarded()
        q('[data-tag="exit"]').first.click()
        q('#tagRoom').wait_for(state='detached')
        q('[data-do=go][data-step="2"]').click()
        click('unlock')
        assert q('#dialog [data-do=progress]').is_visible()
        click('close')
        click('backResults')
        stage(4)
        click('clear')
        assert q('[data-do=progress]:visible').count()>=1 and '尚未另存' in q('#dialog').inner_text()
        click('close')
        saved=checkpoint()
        assert not guarded()
        state=json.loads(saved)
        assert state['styleTags']['changes'][0]['role']=='动销款'
        assert len(state['edits'])==1
        reset()
        drop('待确认.csv',sample)
        stage(3)
        restore(saved)
        ready()
        assert '已恢复' in q('#toast').inner_text() and not guarded()
        assert q('[data-tab="ok"] strong').inner_text()=='1'
        click('delivery')
        assert '动销款' in q('.story').inner_text()
        click('styleTags')
        tab.keyboard.press('9')
        q('[data-tag="exit"]').first.click()
        q('#tagRoom').wait_for(state='detached')
        assert guarded()
        assert '利润款' in str(list(excel()['款式打标'].values))
        assert not guarded()
        reset()
        drop('待确认.csv',sample.replace(b'AA-9',b'AA-8'))
        stage(3)
        restore(saved)
        assert '未读取旧进度' in q('#dialog').inner_text()
        assert q('[data-tab=hold] strong').inner_text()=='1'
        click('close')
        reset()
        print('PASS 改行、打标、离开提示、保存、恢复、再改后重新提醒，换源表拒绝旧进度')
        # 模拟第二天打开。只选择刚才的同一张原表，打标进度仍需原截止日和同一份证据。
        q('#inspectFirst').check()
        drop('待确认.csv',sample)
        stage(2)
        another='2026-05-05' if state['day']!='2026-05-05' else '2026-05-06'
        q('#day').fill(another)
        click('check')
        stage(3)
        seen=[]
        def accept_day(d):
            seen.append(d.message)
            d.accept()
        tab.once('dialog',accept_day)
        restore(saved)
        ready()
        assert len(seen)==1 and state['day'] in seen[0]
        assert state['day'] in q('#batch').inner_text()
        click('undo')
        assert another in q('#batch').inner_text() and q('[data-tab=hold] strong').inner_text()=='1'
        click('redo')
        assert state['day'] in q('#batch').inner_text() and q('[data-tab=ok] strong').inner_text()=='1'
        assert not bad,bad
        print('PASS 跨日续标先确认截止日，恢复、撤销、重做保持一致')
        # 和流式导出测试一样，以离线拦截的页面模拟允许读取目录的来源。不会监听端口。
        url='http://127.0.0.1:18911/ofz-folder-check.html'
        tab.route(url,lambda route:route.fulfill(body='<input type="file" id="build">',content_type='text/html; charset=utf-8'))
        tab.goto(url)
        assert bad==['network'],bad
        bad.clear()
        q('#build').set_input_files(args.app.resolve())
        tab.evaluate("""async()=>{const text=await document.getElementById('build').files[0].text();
            document.open();document.write(text);document.close()}""")
        q('#dropzone').wait_for()
        native_drop(allow_picker=False)
        click('acceptIntake')
        stage(4)
        assert q('.headcount').inner_text()=='159'
        q('#styleSearch').fill('K0159')
        q('#styleSearch').press('Enter')
        q('#cardImages img').first.wait_for()
        assert not bad,bad
        print('PASS 允许读取目录的离线模拟来源，原生拖入 159 款并显示末款原图')
    finally:
        browser.close()
if __name__=='__main__':
    with TemporaryDirectory(prefix='ofz-batch-') as folder,sync_playwright() as pw:
        run(pw,Path(folder))
