"""单文件工作台大批量离线复测。使用受控的合成商品表和一张仓库自绘图。"""
import argparse
from pathlib import Path
from tempfile import TemporaryDirectory
from time import perf_counter
from zipfile import ZipFile
from openpyxl import load_workbook
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[2]
def main(app,n):
    if not 200<=n<=120000:raise ValueError('选择 200 至 120000 行。')
    with TemporaryDirectory(prefix='ofz-size-') as tmp,sync_playwright() as pw:
        home=Path(tmp)
        source=home/'商品表.csv'
        with source.open('w',encoding='utf-8-sig',newline='') as out:
            out.write('款号,SKU编码,颜色,尺码\r\n')
            for i in range(1,n+1):
                out.write(f'K{i:06d},SKU{i:07d},雾蓝,S\r\n')
        with ZipFile(ROOT/'工作台/示例/多视角/原图.zip') as pack:
            (home/f'K{n:06d}_正反面平铺合图.png').write_bytes(pack.read('JK001_正反面平铺合图.png'))
        b=pw.chromium.launch(channel='chrome',headless=True)
        tab=b.new_page(offline=True,accept_downloads=True,locale='zh-CN')
        tab.set_default_timeout(150000)
        errors=[]
        tab.on('pageerror',lambda e:errors.append(str(e)[:80]))
        tab.on('request',lambda r:errors.append('network') if r.url.startswith(('http:','https:')) else None)
        q=tab.locator
        try:
            tab.goto(Path(app).resolve().as_uri())
            q('#dropzone').wait_for()
            q('#batchFolder').set_input_files(home)
            t=perf_counter()
            q('[data-do=acceptIntake]').click()
            tab.wait_for_function('''()=>document.querySelector('.headcount')||document.querySelector('dialog[open] .notice.warn')''',timeout=150000)
            assert not q('dialog[open]').count(),q('#dialog').inner_text()[:180]
            assert int(q('.headcount').inner_text().replace(',',''))==n
            t1=perf_counter()
            print('读取完成',n,'行',n,'款，秒',round(t1-t,2),flush=True)
            q('#styleSearch').fill(f'sku{n:07d}')
            q('#styleSearch').press('Enter')
            assert q('.styleProof h2').first.inner_text()==f'K{n:06d}'
            q('#cardImages img').first.wait_for()
            assert q('#card option').count()<=101
            print('按 SKU 定位到最后一款，款图可见，秒',round(perf_counter()-t1,2),flush=True)
            def ask(text):
                q('#taskPrompt').fill(text)
                q('#taskPrompt').press('Enter')
                q('#view[aria-busy=false]').wait_for()
                return q('#taskAnswer').inner_text().replace(',','')
            assert f'K{n:06d}' in ask(f'查 SKU{n:07d}')
            assert '1 张平铺图' in ask('这款有没有平铺图')
            assert str(n-1)+' 款没带图' in ask('给摄影师补图清单')
            with tab.expect_download(timeout=150000) as sheet:q('#taskAnswer [data-do=taskChoice]').first.click()
            check=home/'missing.xlsx'
            sheet.value.save_as(check)
            wb=load_workbook(check,read_only=True)
            try:
                ws=wb['款式图片']
                assert ws.max_row==n
                assert ws['A2'].value=='K000001' and ws[f'A{n}'].value==f'K{n-1:06d}'
                assert len(wb.sheetnames)==1 and ws.max_column==7
            finally:wb.close()
            print('PASS 末款连问与补图表，缺图',n-1,'款，末款未误入，秒',round(perf_counter()-t1,2),flush=True)
            t2=perf_counter()
            with tab.expect_download(timeout=150000) as grab:q('[data-do=excel]').click()
            output=home/'result.xlsx'
            grab.value.save_as(output)
            t3=perf_counter()
            wb=load_workbook(output,read_only=True)
            try:
                assert wb['B02'].max_row==n+1 and wb['逐行核对'].max_row==n+1
                assert wb['图片待核'].max_row==n and wb['款式图片'].max_row==2
                assert wb['款式打标'].max_row==n+1
            finally:wb.close()
            with ZipFile(output) as z:assert z.testzip() is None
            assert not errors,errors
            print('PASS',n,'款，1 款已配图，',n-1,'款缺图，Excel 压缩包和数据行数核对通过，导出秒',round(t3-t2,2),'文件字节',output.stat().st_size)
        finally:b.close()

if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--app',type=Path,default=ROOT/'OpenFuZhuang.html')
    p.add_argument('--rows',type=int,default=120000)
    a=p.parse_args()
    main(a.app,a.rows)
