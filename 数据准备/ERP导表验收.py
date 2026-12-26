"""虚构商品表，本机导入、核对、保存。复用看板验收的临时目录与仅限回环的浏览器。"""
from 准备看板验收 import args, desktop, root, shot
from pathlib import Path
import subprocess
import tempfile
from playwright.sync_api import expect, sync_playwright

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
    browser.close()
    print('PASS 商品导表首尾问题隔离、隐私列清除、原列定位与保存')
