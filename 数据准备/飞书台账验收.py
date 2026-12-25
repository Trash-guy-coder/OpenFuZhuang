"""仅用虚构飞书和临时目录验证同页选表、同步图片、切换、取消与打标。"""
from pathlib import Path
import tempfile
from playwright.sync_api import sync_playwright,expect
import 准备看板验收 as ui
from 准备看板验收 import desktop,check_widths,click,args

# 在测试目录构造一份已归档的设计批次。图片只是不同颜色的测试色块。
fixtures=r"""
import {planArchive,showArchive,receiveArchive} from './数据准备/office-archive.mjs';
import {deflateSync,crc32} from 'node:zlib';
const {fields,rows,driver}=fixture;
fields.splice(0,fields.length,['款名',1],['品类',3],['颜色',1],['品牌',1],['SKU',1],['款式图片',17],['手机',1]);
const samples=[['短夹克','夹克','浅杏','S01'],['短夹克','夹克','藏蓝','S02'],['落肩卫衣','卫衣','奶油白','S03'],
 ['系带衬衣','衬衣','青绿',''],['云朵半裙','半裙','深灰','S05'],['条纹针织','针织衫','豆沙','S06']];
const num=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b};
const block=(n,b)=>{const v=Buffer.concat([Buffer.from(n),b]);return Buffer.concat([num(b.length),v,num(crc32(v))])};
function swatch(i,delta){
  const c=[[225,190,150],[35,59,86],[237,228,211],[84,151,142],[75,78,83],[179,104,106]][i];
  const raw=Buffer.concat(Array.from({length:90},(_,y)=>Buffer.concat([Buffer.from([0]),
    ...Array.from({length:80},(_,x)=>Buffer.from(c.map(n=>n+(x+y)%4+(y%24<4?-16:0)+delta)))])));
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),block('IHDR',Buffer.concat([num(80),num(90),Buffer.from([8,2,0,0,0])])),
   block('IDAT',deflateSync(raw)),block('IEND',Buffer.alloc(0))]);
}
rows[0]=samples.map(([name,cat,col,sku],i)=>[name,cat,col,'演练品牌',sku,[{file_token:'demoPicture'+i,name:'款图.png'}],'隐藏']);
let stage=0;
driver.asset=async(t,file)=>swatch(Number(file.token.at(-1)),stage);
const dir=driver.directory;
driver.directory=async f=>{const v=await dir(f);if(!stage||root.endsWith('新取数')){v.data.tables.length=1;v.data.total=1}return v};
const plan=await planArchive({allSheets:true,scope:'Demo',tables:[{source:'feishu',address:'https://www.feishu.cn/base/originalFile',document:false,sheet:''}]},
 driver,new Set(['feishu']),{department:'team8'});
plan.department='team8';
const archive=await receiveArchive(plan,{id:plan.id,allSheets:true,confirm:true,download:true,
 maps:showArchive(plan).tables.map(t=>({columns:'all',keys:t.keys}))},driver,{root:sub,signal:new AbortController().signal});
stage=1;
fields.push(['款号',1]);rows[0].pop();
rows[0].forEach((r,i)=>r.push(['JK01','JK01','W03','SH04','SK05'][i]));
const read=driver.read;
driver.read=async(s,a,...opts)=>{
  const v=await read(s,a,...opts);
  if(a[2].includes('tblFile2')){
    if(a[1]==='GET')v.data.items=v.data.items.filter(f=>f.field_name!=='款号');
    else throw new Error('不应读取无编号子表');
  }
  return v;
};
"""
ui.host=ui.host.replace('const {driver}=choiceFixture();','const fixture=choiceFixture();').replace('let calls=0;',fixtures)
ui.host=ui.host.replace('selectFolder:async()=>++calls===2?target:sub','openFeishu:async()=>true,selectFolder:async()=>archive.folder')

with tempfile.TemporaryDirectory(prefix='ofz-feishu-ui-') as tmp,sync_playwright() as pw:
    browser=pw.chromium.launch(channel=args.browser,headless=True,args=['--disable-background-networking','--disable-component-update','--disable-sync'])
    root=Path(tmp).resolve()/'模拟目录'
    with desktop(browser,root) as page:
        q=page.locator
        picker=q('.dFeishuPicker').locator
        def images(selector,n):
            if selector.endswith(' img') and selector!='.dZoom img':
                parent=selector[:-4]+('' if '[data-kind' in selector else ' .dThumb')
                expect(q(parent)).to_have_count(n)
                for ref in q(parent).all():
                    ref.scroll_into_view_if_needed()
                    expect(ref.locator('img')).to_be_visible()
            expect(q(selector)).to_have_count(n)
            for item in q(selector).all():
                item.scroll_into_view_if_needed()
                expect(item).to_be_visible()
                assert item.evaluate('img=>img.naturalWidth===80&&img.naturalHeight===90&&img.src.startsWith("data:image/png;base64,")')
        def pick(start=True):
            if start:click(page,'designFeishuLedger')
            expect(q('#files button')).to_have_count(1)
            q('#findFile').fill('找不到')
            expect(q('#noFile')).to_be_visible()
            q('#findFile').fill('商品')
            q('#files button').first.click()
            expect(q('.ledgerRow')).to_have_count(3)
            expect(q('.ledgerRow input:checked')).to_have_count(2)
            expect(q('.ledgerRow input').last).to_be_disabled()
            expect(picker('#download')).to_be_checked()
            expect(picker('#sheets')).not_to_contain_text('手机')
            expect(picker('#designConsent')).to_be_hidden()
        click(page,'designHome')
        click(page,'designChooseArchive')
        click(page,'designResumeArchive')
        expect(q('#designMatchSummary')).to_contain_text('6 行待核编号')
        images('#designPhotoGrid img',6)
        check_widths(page,'batch')
        q('#designPhotoGrid button').first.click()
        images('.dZoom img',1)
        src=q('.dZoom img').get_attribute('src')
        page.keyboard.press('ArrowRight')
        expect(q('.dZoom img')).to_be_visible()
        assert q('.dZoom img').get_attribute('src')!=src
        page.keyboard.press('Escape')
        expect(q('.dZoom')).to_have_count(0)
        click(page,'designPhotoTrace')
        images('.dCompareRow img',6)
        click(page,'designCloudFromTrace')
        pick(False)
        check_widths(page,'scope')
        q('.ledgerRow input').nth(1).uncheck()
        expect(picker('#approve')).to_contain_text('1 张子表')
        picker('#download').uncheck()
        picker('#approve').click()
        expect(q('#designLink')).to_have_text('确认合并 4 行')
        expect(q('.dCloudStats')).to_contain_text('本次未读取台账图片')
        expect(q('[data-kind="ledger"]')).to_have_count(0)
        click(page,'prepBack')
        expect(q('#designMatchSummary')).to_contain_text('6 行待核编号')
        pick()
        picker('#approve').click()
        expect(q('#designLink')).to_have_text('确认合并 4 行')
        expect(q('.dCloudStats')).to_contain_text('5 张候选款图')
        images('.dCompareRow [data-kind="original"] img',6)
        images('.dCompareRow [data-kind="ledger"] img',5)
        q('.dCompareRow .dThumb').first.click()
        expect(q('.dPhotoBar')).to_contain_text('原图')
        page.keyboard.press('ArrowRight')
        expect(q('.dPhotoBar')).to_contain_text('台账图')
        images('.dZoom img',1)
        click(page,'designPhotoClose')
        check_widths(page,'compare')
        expect(q('.dCompareRow input')).not_to_be_checked()
        q('.dCompareRow input').check()
        click(page,'designLink')
        expect(q('#designMatchSummary')).to_contain_text('经理确认 1 行')
        expect(q('#designMatchSummary')).to_contain_text('自动匹配 4 行')
        expect(q('#designMatchSummary')).to_contain_text('1 行待核编号')
        click(page,'designAssign')
        expect(q('.dRecipient')).to_have_count(1)
        q('.dRecipient').get_by_text('直接打标',exact=True).click()
        expect(q('.dMarkRow')).to_have_count(4)
        images('.dMarkRow img',9)
        check_widths(page,'mark')
        q('.dMarkRow').first.get_by_text('结构款',exact=True).click()
        click(page,'designSave')
        expect(q('.dStat strong').nth(2)).to_have_text('1')
        print('PASS 模拟飞书选表、子表筛选、未勾选不取图、原图与台账图同步显示、同页放大、同款多色和本机打标')
    with desktop(browser,root) as page:
        q=page.locator
        click(page,'designHome')
        expect(q('.dRecent')).to_have_count(1)
        q('.dRecent button').first.click()
        images('#designPhotoGrid img',6)
        click(page,'designTrace')
        images('.dCompareRow [data-kind="original"] img',6)
        images('.dCompareRow [data-kind="ledger"] img',5)
        print('PASS 重启后恢复已采纳的款图和分工，保留未匹配行的原图')
    with desktop(browser,Path(tmp).resolve()/'新取数') as page:
        q=page.locator
        click(page,'connect-feishu')
        q('#departmentGrid [data-team="team8"]').click()
        q('#filePicker #files button').first.click()
        expect(q('#filePicker #designPhotos')).to_be_checked()
        expect(q('#filePicker #download')).not_to_be_checked()
        q('#filePicker #approve').click()
        images('#designPhotoGrid img',5)
        click(page,'prepBack')
        expect(q('#done')).to_be_visible()
        click(page,'openBook')
        expect(q('#archivePreview .vTable .vImage img')).to_have_count(5)
        expect(q('#archivePreview .vTable .vImage img').first).to_be_visible()
        q('#archivePreview .vTable .vImage').first.click()
        expect(q('#archivePreview dialog')).to_be_visible()
        page.keyboard.press('Escape')
        q('#archivePreview').get_by_text('返回结果',exact=True).click()
        print('PASS 设计开发新取数默认仅同步款图，自动进入本批，资料索引可在原行看大图')
    browser.close()
