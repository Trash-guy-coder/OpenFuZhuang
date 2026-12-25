"""离线测试设计任务单聊、授权和发件确认，所有办公工具调用均由内存模拟器处理。"""
from pathlib import Path
import tempfile, json
from playwright.sync_api import sync_playwright, expect
import 准备看板验收 as ui
from 准备看板验收 import desktop,check_widths,choose,click,args

original=ui.host
def fake(conditions='{}',extra=''):
    ui.host=original.replace('let calls=0;',"""
import {mockDelivery} from './数据准备/design-delivery-fixture.mjs';
import {appendFile} from 'node:fs/promises';
const mock=mockDelivery("""+conditions+""");
driver.messenger=mock.api;
mock.state.onSend=async f=>{
  await appendFile(join(root,'模拟投递.jsonl'),JSON.stringify({source:f.source,styles:f.task.styles.map(x=>x.style)})+'\\n');
};
"""+extra+"""
let calls=0;
""")

def assigned(page,file):
    q=page.locator
    click(page,'designHome')
    choose(page,'#designUpload',file)
    click(page,'prepSubmit')
    q('input[aria-label="小青"]').check()
    q('input[aria-label="阿禾"]').check()
    click(page,'designAssign')
    expect(q('.dRecipient')).to_have_count(3)
    expect(q('.dSendPanel')).to_be_visible()
    expect(q('.dNames .dChip')).to_have_count(2)
    expect(q('.dSendPanel')).not_to_contain_text('未参与')

def events(root):
    path=root/'模拟投递.jsonl'
    if not path.exists():return []
    return [json.loads(s) for s in path.read_text('utf-8').splitlines() if s]

with tempfile.TemporaryDirectory(prefix='ofz-dispatch-ui-') as tmp,sync_playwright() as pw:
    tmp=Path(tmp).resolve()
    book=tmp/'春季设计稿.csv'
    book.write_text('款号,设计人,款名,款式标签,颜色\nJ01,小青,短夹克,,白\nJ01,小青,短夹克,,蓝\nT02,小青,刺绣短袖,,灰\nP01,阿禾,直筒裤,,黑\nT08,未参与,条纹衫,,黄\nT09,,纯色衫,,红\nT10,小青,外套,基础款,灰\n',encoding='utf-8-sig')
    browser=pw.chromium.launch(channel=args.browser,headless=True,args=['--disable-background-networking','--disable-component-update','--disable-sync'])
    fake()
    dest=tmp/'分发'
    with desktop(browser,dest) as page:
        q=page.locator
        assigned(page,book)
        check_widths(page,'send')
        assert events(dest)==[]
        click(page,'designVia-feishu')
        expect(q('.dSendLine')).to_have_count(2)
        expect(q('#designConfirmSend')).to_contain_text('发送 2 份')
        expect(q('#prepWorkspace')).not_to_contain_text('ou_qing')
        expect(q('#prepWorkspace')).not_to_contain_text('hidden@example')
        peek=q('.dSendLine').first.locator('button[aria-expanded]')
        peek.click()
        expect(q('.dItems').first).to_contain_text('J01')
        expect(q('.dItems').first).to_contain_text('T02')
        expect(q('.dItems').first).not_to_contain_text('P01')
        expect(q('.dItems').first).not_to_contain_text('T08')
        expect(q('.dItems').first.locator('tbody tr')).to_have_count(2)
        assert events(dest)==[]
        check_widths(page,'confirm')
        peek.click()
        click(page,'prepBack')
        expect(q('.dSendPanel')).to_be_visible()
        assert events(dest)==[]
        q('input[aria-label="发送给阿禾"]').uncheck()
        click(page,'designVia-feishu')
        expect(q('.dSendLine')).to_have_count(1)
        expect(q('#designConfirmSend')).to_contain_text('发送 1 份')
        q('input[aria-label="确认发送给小青"]').uncheck()
        expect(q('#designConfirmSend')).to_be_disabled()
        q('input[aria-label="确认发送给小青"]').check()
        assert events(dest)==[]
        click(page,'designConfirmSend')
        expect(q('.dRecipient').filter(has_text='小青')).to_contain_text('飞书已受理')
        expect(q('.dRecipient').filter(has_text='小青')).to_contain_text('0 / 2')
        assert events(dest)==[{'source':'feishu','styles':['J01','T02']}]
        expect(q('.dNames .dChip')).to_have_count(1)
        click(page,'designVia-dingtalk')
        expect(q('.dSendLine')).to_contain_text('阿禾')
        expect(q('#prepWorkspace')).not_to_contain_text('corpA')
        click(page,'designConfirmSend')
        expect(q('.dAccepted')).to_have_count(2)
        expect(q('#designVia-dingtalk')).to_have_count(0)
        assert events(dest)[1:]==[{'source':'dingtalk','styles':['P01']}]
        check_widths(page,'results')
        page.reload();click(page,'designHome')
        q('.dRecent button').first.click()
        expect(q('.dAccepted')).to_have_count(2)
        expect(q('#designVia-feishu')).to_have_count(0)
        assert len(events(dest))==2
        print('PASS 先核对、取消不发、按人选择平台、经理不发、跨窗口重启、受理与交回独立',flush=True)

    fake('{logged:false,delay:1300}',"mock.members.splice(1,1);")
    dest=tmp/'企微授权'
    with desktop(browser,dest) as page:
        q=page.locator
        assigned(page,book)
        click(page,'designVia-wecom')
        expect(q('#designAuthSend')).to_be_visible()
        assert events(dest)==[]
        click(page,'designAuthSend')
        expect(q('.dSendAuth canvas')).to_be_visible()
        expect(q('#designConfirmSend')).to_contain_text('发送 1 份')
        expect(q('.dSendLine').filter(has_text='阿禾')).to_contain_text('没有匹配的单聊')
        assert events(dest)==[]
        check_widths(page,'wecom')
        click(page,'designConfirmSend')
        expect(q('.dAccepted')).to_contain_text('企业微信已受理')
        assert events(dest)==[{'source':'wecom','styles':['J01','T02']}]
        print('PASS 企微绑定确认、仅可用单聊、群聊排除、无单聊留在本机',flush=True)

    fake('{logged:false,ack:"unknown"}',"mock.members.push({key:'qing2',name:'小青',detail:'设计三组'});")
    dest=tmp/'重名核对'
    with desktop(browser,dest) as page:
        q=page.locator
        assigned(page,book)
        click(page,'designVia-feishu')
        expect(q('.dSendAuth')).to_contain_text('权限')
        click(page,'designAuthSend')
        expect(q('#designConfirmSend')).to_contain_text('发送 1 份')
        pick=q('select[aria-label="区分同名设计人小青"]')
        expect(pick).to_have_value('')
        pick.select_option(label='小青 · 设计三组')
        expect(q('#designConfirmSend')).to_contain_text('发送 2 份')
        assert events(dest)==[]
        click(page,'designConfirmSend')
        expect(q('#prepAlert')).to_contain_text('结果待核')
        expect(q('.dUncertain')).to_have_count(2)
        expect(q('#designVia-feishu')).to_have_count(0)
        assert len(events(dest))==2
        print('PASS 飞书发送另行授权、同名不默认选、未知结果不重发、无外部请求和额外窗口',flush=True)
    browser.close()
