"""虚构商品表，本机导入、核对、保存。复用看板验收的临时目录与仅限回环的浏览器。"""
from 准备看板验收 import args, desktop, root, shot
from pathlib import Path
import re
import subprocess
import tempfile
from playwright.sync_api import expect, sync_playwright

guided="""
import {writeFile} from 'node:fs/promises';
import {sampleImage} from './数据准备/示例/七家ERP多图虚构导出.mjs';
import {createReviewWorkbook} from './工作台/xlsx-output.js';
import {fflate} from './工作台/node.mjs';
const w=createReviewWorkbook(fflate);
const head=['商品ID','商品主图','品牌','商品主图链接','商品价格','月销量','尺码','颜色','商品标题','商品类目',...Array.from({length:56},(_,i)=>'模拟字段'+(i+1)),'货号/款号','材质','另一个字段'];
const rows=[head,...Array.from({length:2},(_,i)=>['P'+i,'','模拟牌','https://example.invalid/abc.jpg','100','20','M','红色',i?'秋季薄外套':'轻薄短袖（测试）','上衣',...Array(56).fill(''),'S00'+i,'棉',''])];
const photos=[{row:2,column:2,image:sampleImage(0,0)},{row:3,column:2,image:sampleImage(1,0)}];
w.sheet('模拟报表',rows,[],[],false,[],photos);
await writeFile(process.argv[1],Buffer.from(w.finish()));
"""
def verify_import(page,book):
    choose=[]
    page.on('filechooser',lambda fc:choose.append(fc))
    q=page.locator
    assert q('.localSources button:visible').count()==1
    q('#connect-local').click()
    expect(q('#erpLocalPick')).to_be_visible()
    assert not choose
    for w in (320,390,768,960,1024,1280,1920):
        page.set_viewport_size({'width':w,'height':900})
        def size():
            return q('#erpWorkspace').evaluate("e=>[e.offsetWidth,Math.round(e.getBoundingClientRect().left),document.documentElement.scrollWidth-innerWidth]")
        start=size()
        for item in ['.erpGuide','.reportGuide','.erpGuide','.reportGuide']:
            q(item+' summary').click()
            assert size()==start and start[2]<=1,(w,start,size())
        assert 'undefined' not in q('#erpWorkspace').inner_text()
        if w>=1280:assert start[0]==1160,start
    assert not choose
    with page.expect_file_chooser() as picker:q('#erpLocalPick').click()
    assert len(choose)==1
    picker.value.set_files(book)
    studio=page.frame_locator('#studioFrame')
    f=studio.locator
    expect(q('#studioDialog')).to_be_visible(timeout=15000)
    expect(f('[data-do=useStyleNumber]')).to_be_visible(timeout=20000)
    expect(f('.fieldQuestion')).to_contain_text('BO 列')
    assert not f('#tableKind').is_visible()
    expect(f('.quickGoods')).to_contain_text('已识别为商品报表')
    expect(f('[data-do=check]:visible')).to_have_text('先看原表和图片')
    expect(f('#sheetImages img[data-compare]')).to_be_visible(timeout=12000)
    f('#mapOptions > summary').click()
    expect(f('#tableKind')).to_be_visible()
    assert f('[data-map="款号"]').count()==0 or f('[data-map="款号"]').input_value()==''
    f('[data-do=useStyleNumber]').click()
    # 用户只回答编号含义。没有逐列点选、再点开始或自动保存。
    expect(f('[data-step="3"][aria-current="step"]')).to_be_visible(timeout=20000)
    expect(f('.photoLine').first).to_contain_text('待核')
    expect(f('[data-angle],#extraImageCol,#extraImageType,.angleMap')).to_have_count(0)
    expect(f('#records .rowTitle')).to_have_text(['轻薄短袖（测试）','秋季薄外套'])
    expect(f('#detail .productTitle strong')).to_have_text('轻薄短袖（测试）')
    f('#records [data-row="F01S01-3"]').click()
    expect(f('#detail .productTitle strong')).to_have_text('秋季薄外套')
    f('#search').fill('轻薄短袖')
    expect(f('#records tbody tr')).to_have_count(1)
    expect(f('#detail .productTitle strong')).to_have_text('轻薄短袖（测试）')
    f('#search').fill('')
    expect(f('#records [data-cover] img')).to_have_count(2)
    for img in [f('#rowImages img'),f('#records [data-cover] img').first]:
        expect(img).to_have_attribute('src',re.compile('^blob:'),timeout=12000)
        assert img.evaluate('async e=>{await e.decode();return e.naturalWidth>0}')
    f('#rowImages button.rowPlate').first.click()
    expect(f('#compareLarge')).to_be_visible()
    f('#compareLarge').press('Escape')
    f('[data-step="2"]').click()
    expect(f('#tableKind')).to_have_value('D05')
    expect(f('[data-map="款号"]')).to_have_value('66')
    expect(f('[data-angle],#extraImageCol,#extraImageType,.angleMap')).to_have_count(0)
    expect(f('#sheetImages img[data-compare]')).to_be_visible(timeout=12000)
    for w in (320,390,768,1024,1280,1920):
        page.set_viewport_size({'width':w,'height':900})
        size=lambda:f('#view').evaluate('e=>[e.offsetWidth,Math.round(e.getBoundingClientRect().left),document.documentElement.scrollWidth-innerWidth]')
        start=size()
        for _ in range(2):
            f('summary').filter(has_text='忽略').first.click()
            assert start==size() and start[2]<=1,(w,start,size())
    q('#studioBack').click()
    expect(q('#erpAdjust')).to_be_visible()
    q('#erpAdjust').click()
    expect(q('#studioAlert')).to_contain_text('没有加入新文件')
    expect(f('[data-map="款号"]')).to_have_value('66')
    f('[data-do=backResults]').first.click()
    expect(f('[data-step="3"][aria-current="step"]')).to_be_visible(timeout=15000)
    q('#studioBack').click()
    q('#erpBack').click()
    expect(q('#connect-local')).to_be_visible()
    print('PASS 统一入口、手动选文件、展开不变宽、款号确认、图片自动整理、重复导入保护和清洗')

sample="""
import {writeFile} from 'node:fs/promises';
import {sampleImage} from './数据准备/示例/七家ERP多图虚构导出.mjs';
import {createReviewWorkbook} from './工作台/xlsx-output.js';
import {fflate} from './工作台/node.mjs';
const w=createReviewWorkbook(fflate),photos=[];
const rows=[['款式编码','商品编码','颜色','尺码','主图','背面图','细节图','客户姓名','订单号'],
  ['BLOCKED_FIRST','=PRIVATE_FORMULA','白','S','','','','PRIVATE_PERSON','PRIVATE_ORDER']];
for(const [i,tone] of ['牛仔蓝','砖红','松绿','栗棕'].entries()){
  for(const size of ['S','M','L']){
    const code='JK-0'+(i+1);
    rows.push([code,code+'-'+size,tone,size,'','','','PRIVATE_PERSON','PRIVATE_ORDER']);
    for(let j=0;j<3;j++)photos.push({row:rows.length,column:5+j,image:sampleImage(i,j)});
  }
}
rows.push(['BLOCKED_LAST','JK-99-XL','https://example.invalid/PRIVATE_LINK','XL','','','','PRIVATE_PERSON','PRIVATE_ORDER']);
w.sheet('商品',rows,[],[],false,[],photos);
await writeFile(process.argv[1],Buffer.from(w.finish()));
"""
with tempfile.TemporaryDirectory(prefix='ofz-erp-') as base, sync_playwright() as pw:
    base=Path(base).resolve()
    xlsx=base/'虚构商品.xlsx'
    subprocess.run(['node','--input-type=module','-e',sample,str(xlsx)],cwd=root,check=True)
    browser=pw.chromium.launch(channel=args.browser,headless=True,args=['--disable-background-networking','--disable-sync'])
    with desktop(browser,base/'虚构工作室') as page:
        q=page.locator
        page.set_default_timeout(12000)
        q('#connect-jst').click()
        q('#erpLocalFile').set_input_files(xlsx)
        expect(q('.erpBatchNotes')).to_contain_text('已丢弃 2 列')
        expect(q('#erpLocalSave')).to_be_enabled()
        q('.erpReasons summary').click()
        expect(q('.erpBlocked')).to_contain_text('原行 2 · B 列 商品编码')
        expect(q('.erpBlocked')).to_contain_text('原行 15 · C 列 颜色')
        assert q('.erpStats strong').all_text_contents()==['14','12','2']
        for text in ['PRIVATE_', 'BLOCKED_', '客户姓名', '订单号']:
            assert text not in q('#erpBody').inner_text()
        if args.shots:
            q('#savePath').evaluate("n=>n.textContent='示例工作室 / 商品资料'")
            page.evaluate('document.fonts.ready')
            shot(page,'erp-import')
        q('#erpLocalSave').click()
        expect(q('#erpBody')).to_contain_text('打开 Excel')
        assert len(list(base.rglob('商品色码表.xlsx')))==1
        assert 'PRIVATE_' not in q('#erpBody').inner_text()
    book=base/'字段核对.xlsx'
    subprocess.run(['node','--input-type=module','-e',guided,str(book)],cwd=root,check=True)
    with desktop(browser,base/'模拟字段核对') as page:
        verify_import(page,book)
    # 没有 SKU 也可继续；商品 ID 不会变成 SKU。检查缺列行、缩略图和放大图。
    for mode in ['原行','明确款号','缺尺码','同款合并']:
        with desktop(browser,base/mode) as page:
            page.locator('#connect-local').click()
            f=page.frame_locator('#studioFrame').locator
            pick=page.locator('#erpLocalFile')
            if mode in ['明确款号','同款合并']:
                exact=base/(mode+'.xlsx')
                data=guided.replace('货号/款号','款号')
                if mode=='同款合并':data=data.replace("'S00'+i","'S001'")
                subprocess.run(['node','--input-type=module','-e',data,str(exact)],cwd=root,check=True)
                pick.set_input_files(exact)
            elif mode=='缺尺码':
                pick.set_input_files({'name':'色码.csv','mimeType':'text/csv','buffer':'款号,SKU编码,颜色\nK01,K01A,蓝'.encode('utf8')})
                expect(f('.quickGoods')).to_contain_text('缺少尺码',timeout=20000)
                f('[data-do=check]:visible').click()
            else:
                pick.set_input_files(book)
                expect(f('.quickGoods')).to_contain_text('已识别为商品报表',timeout=20000)
                f('[data-do=check]:visible').click()
            expect(f('[data-step="3"][aria-current="step"]')).to_be_visible(timeout=20000)
            expect(f('[data-tab=ok] strong')).to_have_text({'明确款号':'2','同款合并':'1'}.get(mode,'0'))
            expect(f('[data-tab=hold] strong')).to_have_text({'明确款号':'0','同款合并':'0','原行':'2','缺尺码':'1'}[mode])
            if mode=='同款合并':
                expect(f('[data-tab=dupe] strong')).to_have_text('1')
                expect(f('#records tbody tr')).to_have_count(1)
                expect(f('.sameStyle')).to_contain_text('1 / 2')
                expect(f('#rowImages img')).to_have_count(2)
                f('[data-do=assignTags]').first.click()
                expect(f('.forManager')).to_contain_text('1 款')
                f('#designerFile').set_input_files({'name':'对照.csv','mimeType':'text/csv','buffer':'款号,设计师,在职状态\nS001,设计甲,在职'.encode('utf8')})
                expect(f('.teamList')).to_contain_text('设计甲')
                f('[data-do=leaveDesigner]').click()
                expect(f('.forManager')).to_contain_text('1 款')
                # 设计经理直接离线打开网页。键盘打标，刷新续标，交回结果，重复收回不增加计数。
                with page.expect_download() as web:f('[data-do=designerWeb]').click()
                offline=browser.new_context(offline=True,accept_downloads=True)
                try:
                    task=base/'打标网页.html'
                    web.value.save_as(task)
                    tab=offline.new_page()
                    tab.goto(task.resolve().as_uri())
                    expect(tab.locator('.tgCode')).to_have_text('S001')
                    expect(tab.locator('.tgThumbs img[src]')).to_have_count(2)
                    assert tab.locator('.tgShow img').evaluate('async e=>{await e.decode();return e.naturalWidth>0}')
                    tab.keyboard.press('1')
                    tab.keyboard.press('8')
                    tab.reload()
                    expect(tab.locator('.tgDraft')).to_contain_text('已恢复')
                    expect(tab.locator('[data-tag="1"]')).to_have_attribute('aria-pressed','true')
                    expect(tab.locator('[data-tag="8"]')).to_have_attribute('aria-checked','true')
                    tab.keyboard.press('Space')
                    expect(tab.locator('.tgEnd')).to_contain_text('全部标完')
                    with tab.expect_download() as reply:tab.locator('.tgEnd [data-tag=reply]').click()
                    result=base/'打标结果.json'
                    reply.value.save_as(result)
                    text=result.read_text('utf8')
                    assert '动销款' in text and '基础款' in text and 'base64' not in text and '款名' not in text
                finally:
                    offline.close()
                f('#designerResults').set_input_files(result)
                expect(f('.designTasks')).to_contain_text('已收回 1 款打标')
                expect(f('[data-do=designerWeb]')).to_have_count(0)
                f('#designerResults').set_input_files(result)
                expect(f('.designTasks')).to_contain_text('没有新的打标内容')
                with page.expect_download() as download:f('[data-do=designerSheet]').click()
                import io,zipfile
                with zipfile.ZipFile(io.BytesIO(download.value.path().read_bytes())) as task:
                    assert len([n for n in task.namelist() if n.startswith('xl/media/')])==2
                    drawing=task.read('xl/drawings/drawing1.xml').decode()
                    assert all('<xdr:col>'+str(col)+'</xdr:col>' in drawing for col in (5,6))
                    assert drawing.count('<xdr:row>1</xdr:row>')==2
                    assert not any(b'TargetMode="External"' in task.read(n) for n in task.namelist() if n.endswith('.rels'))
                f('[data-do=designerTag]').click()
                expect(f('.tgThumbs button')).to_have_count(2)
                for thumb in f('.tgThumbs button').all():
                    thumb.click()
                    expect(f('.tgShow img')).to_have_attribute('src',re.compile('^blob:'))
                    assert f('.tgShow img').evaluate('async e=>{await e.decode();return e.naturalWidth>0}')
                f('[data-tag=exit]').click()
                f('#dialog [data-do=close]').first.click()
                f('.sameStyle button').last.click()
                expect(f('#detail .productTitle strong')).to_have_text('秋季薄外套')
                expect(f('#records tbody tr')).to_have_count(1)
                f('.sameStyle button').first.click()
                f('#search').fill('秋季薄外套')
                expect(f('#records .rowTitle')).to_have_text('秋季薄外套')
                f('#search').fill('')
                f('[data-tab=all]').click()
                expect(f('#records tbody tr')).to_have_count(2)
                f('[data-tab=ok]').click()
            if mode=='原行':
                expect(f('[data-cell="SKU编码"]')).to_have_value('')
                expect(f('[data-cell="尺码"]')).to_have_value('M')
                expect(f('[data-cell="颜色"]')).to_have_value('红色')
                expect(f('[data-cell="款号"]')).to_have_value('')
            if mode!='缺尺码':
                expect(f('#detail .productTitle strong')).to_have_text('轻薄短袖（测试）')
                for img in [f('#records [data-cover] img').first,f('#rowImages img').first]:
                    expect(img).to_have_attribute('src',re.compile('^blob:'),timeout=12000)
                    assert img.evaluate('async e=>{await e.decode();return e.naturalWidth>0}')
            page.locator('#studioBack').click()
            print('PASS 商品报表自动识别和缺列继续',mode)
    browser.close()
    print('PASS 商品导表首尾问题隔离、隐私列清除、原列定位与保存')
