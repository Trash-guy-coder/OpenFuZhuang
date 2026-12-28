"""用 Python 标准库独立复核本工具生成的 ZIP。可选使用 Frictionless 5.21.0。"""
from pathlib import Path
import argparse
import csv
import hashlib
import io
import json
import re
import tempfile
import zipfile
from collections import Counter

VIEWS_V1 = ['平铺正面', '平铺反面', '模特上身正面', '模特上身反面']
VIEWS_V2 = ['正面平铺图', '背面平铺图', '设计细节图', '模特上身正面', '模特上身背面']
VIEWS_V3 = VIEWS_V2 + ['正反面平铺合图', '模特上身侧面', '模特上身多视角', '平铺图']
GROUPS = ['平铺图', '模特上身多视角', '设计细节图']
ORDER_V3 = [VIEWS_V3[i] for i in (5, 0, 1, 8, 7, 3, 6, 4, 2)]


def validate_groups(images, version):
    """同款合图占一张，允许重复的上身和细节图使用同类连续序号。"""
    count = Counter()
    flat = set()
    angles = [im['角度'] for im in images]
    if version in ('0.7.2', '0.7.3', '0.7.4', '0.7.5', '0.8.0', '0.9.0', '0.9.1', '0.10.0', '0.11.0', '0.12.0', '0.13.0', '0.14.0', '0.15.0', '0.16.0', '0.16.1', '0.16.2', '0.16.3', '0.16.4', '0.17.0', '0.18.0', '0.18.1', '0.18.2', '0.18.3'):
        require(len(angles) <= 6, '同款最多六张')
        require(angles.count('设计细节图') <= 2, '同款设计细节图最多两张')
    elif version == '0.7.1':
        details = angles.count('设计细节图')
        pair = all(v in angles for v in VIEWS_V3[:2])
        full = len(angles) == 6 and pair and details == 2 and sum(v.startswith('模特') for v in angles) == 2
        require(details <= 2 and (len(angles) <= 5 or full), '同款细节超过两张或总张数组合不正确')
    else:
        require(len(angles) <= 5, '原版本每款最多五张')
    require(set(angles).issubset(ORDER_V3) and
            angles == sorted(angles, key=ORDER_V3.index), '同款图片数、类型或顺序不正确')
    for im in images:
        view = im['角度']
        group = GROUPS[2] if view == '设计细节图' else GROUPS[1] if view.startswith('模特') else GROUPS[0]
        if group == GROUPS[0]:
            require(view not in flat, '同一平铺位置重复')
            flat.add(view)
        count[group] += 1
        require(im.get('图片类型') == group and type(im.get('序号')) is int and im['序号'] == count[group],
                '图片类别与角度不符或同类序号不连续')


def require(ok, message):
    if not ok:
        raise ValueError(message)


def read_zip(path):
    with zipfile.ZipFile(path) as z:
        items = z.infolist()
        require(len(items) == len(set(z.namelist())) <= 64, '文件个数异常或条目重名')
        require(sum(x.file_size for x in items) < 512 * 1024 * 1024, '展开后过大，请分批')
        require(all(not x.is_dir() and not x.flag_bits & 1 for x in items), '不接收目录或加密条目')
        return {x.filename: z.read(x) for x in items}


def lines(b):
    return [json.loads(row) for row in b.decode('utf-8').split('\n') if row]


def originals_audit(images, paths, meta):
    """大包按 1 MiB 流式检查字节，永不展开到磁盘。"""
    expected = {x['路径']: x for x in images}
    seen, seen_volumes = set(), set()
    for path in paths:
        with zipfile.ZipFile(path) as z:
            names = set(z.namelist())
            require(len(names) == len(z.namelist()) <= 40001, '原图包成员重复或数量异常')
            manifest = '款式图片索引.json'
            require(manifest in names and z.getinfo(manifest).file_size <= 64 * 1024**2, '原图索引缺失或异常')
            index = json.loads(z.read(manifest))
            volume = index['卷']
            fmt = 'galaxy-style-photos/' + {'0.18.3': '3', '0.18.2': '3', '0.18.1': '3', '0.18.0': '3', '0.17.0': '3', '0.16.4': '3', '0.16.3': '3', '0.16.2': '3', '0.16.1': '3', '0.16.0': '3', '0.15.0': '3', '0.14.0': '3', '0.13.0': '3', '0.12.0': '3', '0.11.0': '3', '0.10.0': '3', '0.9.1': '3', '0.9.0': '3', '0.8.0': '3', '0.7.5': '3', '0.7.4': '3', '0.7.3': '3', '0.7.2': '3', '0.7.1': '3', '0.7.0': '3', '0.6.0': '2'}.get(meta['version'], '1')
            if fmt.endswith('/3'):
                require(index.get('图片类型') == GROUPS and index.get('角度代码') == VIEWS_V3, '图片分类或角度代码不符')
            if fmt.endswith('/2'):
                require(index.get('图片类型') == VIEWS_V2, '旧版图片类型不符')
            require(index['格式'] == fmt and index['批次'] == meta['scope']
                    and index['截止日'] == meta['day'] and volume not in seen_volumes, '图片包版本、批次、日期或卷号不符')
            seen_volumes.add(volume)
            ids = {r['路径'] for r in index['原图']}
            require(len(ids) == len(index['原图']) == len(names) - 1 and names == ids | {manifest}, '原图与本卷清单不符')
            require(index['分卷数'] == len(meta['photos']['volumes']), '分卷总数不符')
            for item in index['原图']:
                key = item['路径']
                require(key not in seen and expected.get(key) == item, '原图包与业务索引不一致或跨卷重复')
                require(volume == '合并' or item['卷'] == volume, '分卷归属异常')
                seen.add(key)
                require(z.getinfo(key).file_size == item['字节'] <= 32 * 1024**2, '原图大小不符')
                h = hashlib.sha256()
                with z.open(key) as source:
                    for chunk in iter(lambda: source.read(1024**2), b''):
                        h.update(chunk)
                require(h.hexdigest() == item['SHA256'], '原图字节不一致')
    require(seen == set(expected), '缺少图片或分卷')


def check_tags(cards, files, meta, trace):
    require(bool(cards) == ('styleTags' in meta) == ('款式打标.csv' in files), '款式打标清单缺失或多余')
    if not cards:
        return
    kinds = ['基础款', '图案款', '质感款', '结构款']
    roles = ['引流款', '动销款', '利润款']
    ids = {x['证据'] for x in trace if x['状态'] in ('可用', '已折叠')}
    require(len({c['款号'] for c in cards}) == len(cards), '同款重复打标')
    summary = dict(total=len(cards), imported=0, marked=0, pending=0, conflicts=0, unknown=0)
    with io.StringIO(files['款式打标.csv'].decode('utf-8-sig'), newline='') as content:
        reader = csv.reader(content)
        current = meta['version'] in ('0.7.5', '0.8.0', '0.9.0', '0.9.1', '0.10.0', '0.11.0', '0.12.0', '0.13.0', '0.14.0', '0.15.0', '0.16.0', '0.16.1', '0.16.2', '0.16.3', '0.16.4', '0.17.0', '0.18.0', '0.18.1', '0.18.2', '0.18.3')
        extra = ['AI预选特征','特征复核','识别版本'] if current else []
        pending_columns = meta['version'] in ('0.16.1','0.16.2', '0.16.3', '0.16.4', '0.17.0', '0.18.0', '0.18.1', '0.18.2', '0.18.3')
        if pending_columns:
            extra += ['特征待核', '特征待核原因']
        require(next(reader) == ['款号','款式特征','款式角色','角色来源','特征来源','补标原因','原表角色候选','原表标签依据'] + extra, '款式打标列不符')
        for card in cards:
            role, features, source = card['款式角色'], card['款式特征'], card['角色来源']
            reason, candidates, refs = card.get('补标原因',''), card.get('角色候选',[]), card.get('标签依据',[])
            require(features == [k for k in kinds if k in features] and candidates == [k for k in roles if k in candidates], '标签超出约定或重复')
            require((role is None and source == '待补') or (role in roles and source in ('原表','人工补标')), '款式角色不是单选或来源异常')
            require(card['特征来源'] in ('','原表','人工补标') and all(k in ids for k in refs), '特征来源或标签证据异常')
            require(bool(reason) == (source != '原表'), '补标原因不一致')
            summary[{'原表':'imported','人工补标':'marked','待补':'pending'}[source]] += 1
            summary['conflicts'] += role is None and reason == '同款角色冲突'
            summary['unknown'] += role is None and reason == '原表角色无法识别'
            reviewed = card.get('特征复核')
            suffix = ['', '', ''] if current else []
            if '特征留空' in card:
                require(current and card['特征留空'] is True and reviewed is None and not features and not card['特征来源'], '留空记录异常')
                suffix = ['', '留空', '']
            if reviewed is not None:
                require(current and set(reviewed) == {'model','suggested'} and reviewed['model'] == 'clip-style/1', '复核信息异常或混入未确认草稿')
                prior = reviewed['suggested']
                require(type(prior) is list and prior == [k for k in kinds if k in prior], '建议标签异常')
                require(card['特征来源'] != '原表' and card.get('图片状态') == '已配图' and not card.get('特征待核')
                        and any(p['图片类型'] in ('平铺图','模特上身多视角') and min(p['宽'],p['高']) >= 96 for p in card.get('图片',[])), '复核缺少整款图或错误覆盖了原值')
                result = ('确认' if features else '未选') if prior == features else ('修正' if features else '取消')
                suffix = ['、'.join(prior),result,reviewed['model']]
            if pending_columns:
                suffix += ['是' if card.get('特征待核') else '', card.get('特征待核原因', '')]
            require(next(reader, None) == [card['款号'],'、'.join(features),role or '',source,card['特征来源'],reason,'、'.join(candidates),'、'.join(refs)] + suffix, '款式打标与证据不一致')
        require(next(reader, None) is None and meta['styleTags'] == summary, '款式打标数量不一致')


def check_journey(files, records, meta):
    """核对数据内容和原行。离线 HTML 只解析 JSON 部分，复核时不运行脚本。"""
    from decimal import Decimal, localcontext
    names={'款式历程.jsonl','本批业务.json','交期核对.jsonl','品牌经验.jsonl','款式复盘.html'}
    if meta['zone']!='common' or meta['version'] not in ('0.14.0', '0.15.0', '0.16.0', '0.16.1', '0.16.2', '0.16.3', '0.16.4', '0.17.0', '0.18.0', '0.18.1', '0.18.2', '0.18.3'):
        require(not names.intersection(files), '分区或版本不应含款式复盘')
        return
    types=set('D06 G02 D01 D02 T01 T02 S04 S03 S05 M04 M07 S02.order S02.receipt Q01 Q02 Q03 M01 W01 L02 E01 M02 ERP-SKU compass-M02 sycm-M02 R01 R02 C01 C03 C04'.split())
    index={row['证据']:row for row in records if row['表'] in types and not (row['表']=='L02' and row.get('场次待核'))}
    if not index:
        require(not (names-{'本批业务.json'}).intersection(files), '没有可用事件，出现额外复盘记录')
        return
    brief=json.loads(files['本批业务.json'])
    events=lines(files['款式历程.jsonl'])
    require(len(index)==len(events)==brief['events'] and set(index)=={e['证据'] for e in events},'款式历程重复、遗漏或含待核行')
    for e in events:
        ref=index[e['证据']]
        raw=ref['记录']
        require(e['表']==ref['表'] and e['款号']==ref.get('配款',{}).get('款号') and e['开发号']==raw.get('开发号')
                and e.get('配款')==ref.get('配款'), '历程与原始配款依据不符')
        require(all(k in raw and raw[k]==v for k,v in e['原表'].items()), '历程出现非原表值')
        require(e['日期']==raw.get(e.get('日期字段')), '事件日期不符')
        if ref['表'] in ('D01','M04'):
            require(e['原表'].get('原因')==raw.get('原因') and e['原表'].get('结果')==raw.get('结果'), '评审结论或原话不符')
    decisions=[e for e in events if e['表'] in ('D01','M04')]
    require(len(decisions)==brief['decisions'] and bool(decisions)==('品牌经验.jsonl' in files),'评审或下单决定数量不符')
    if decisions:
        require(lines(files['品牌经验.jsonl'])==decisions,'品牌经验混入非决策内容或修改了决定')
    order_keys=('采购单号','行号','交付批','SKU编码','单位','交付节点')
    group=lambda data:tuple(data.get(k) for k in order_keys)
    orders={r['证据']:group(r['记录']) for r in records if r['表']=='S02.order'}
    schedule=lines(files['交期核对.jsonl']) if '交期核对.jsonl' in files else []
    require(len(schedule)==len(set(orders.values())) and {group(q) for q in schedule}==set(orders.values()),'交期节点缺失或重复')
    require(Counter(ref for q in schedule for ref in q['变更及原单证据'])==Counter(orders.keys()), '交期变更证据缺失或重复')
    used=set()
    for q in schedule:
        refs=q['变更及原单证据']
        require(refs and all(orders[ref]==group(q) for ref in refs),'改期串批')
        original=[index[ref]['记录'] for ref in refs]
        quantities={row['订量'] for row in original}
        first={row['首诺日'] for row in original if row.get('首诺日')}
        require(q['订量']==(next(iter(quantities)) if len(quantities)==1 else None)
                and q['首诺日']==(next(iter(first)) if len(first)==1 else None),'订量重复计算或首诺被覆盖')
        which=q['当前证据']
        require((which is None and q['当前预计日'] is None) or
                (which in refs and q['当前预计日']==index[which]['记录'].get('预计日')),'预计日缺对应修订依据')
        receipts=q['收退证据']
        require(all(ref in index and index[ref]['表']=='S02.receipt' and
                    group(index[ref]['记录'])[:-1]==group(q)[:-1] for ref in receipts),'收退证据不属于当前采购批')
        if meta['version'] in ('0.16.3','0.16.4', '0.17.0', '0.18.0', '0.18.1', '0.18.2', '0.18.3'):
            locations=[dict(证据=ref,交付点代号=index[ref]['记录']['交付点代号']) for ref in refs if index[ref]['记录'].get('交付点代号')]
            pts={x['交付点代号'] for x in locations}
            require(q['交付点记录']==locations and (q['交付点代号'] in pts if len(pts)==1 else q['交付点代号'] in pts|{None}),'交付点与原单或修订不符')
            arrivals=list(dict.fromkeys(index[ref]['记录']['实到点代号'] for ref in receipts if index[ref]['记录'].get('实到点代号')))
            factories={index[ref]['记录']['实际加工厂代号'] for ref in refs+receipts if index[ref]['记录'].get('实际加工厂代号')}
            require(q['实到点代号']==arrivals and q['实际加工厂代号']==(next(iter(factories)) if len(factories)==1 else None),'实到点或加工厂缺少原行依据')
        partial=q.get('已核部分合格量')
        if meta['version'] in ('0.16.2','0.16.3', '0.16.4', '0.17.0', '0.18.0', '0.18.1', '0.18.2', '0.18.3'):
            paused=bool(q['待核证据']) or any(r.get('采购状态') in ('已撤单','撤单','取消','已取消','作废','已作废','已撤销','已取消采购') for r in original)
            if paused:
                require(q['当前预计日'] is None and q['当前证据'] is None and q['计入当前订量'] is None
                        and q['本批合格量'] is None and '已核部分合格量' in q,'待核或撤单期间不能作为完整采购统计')
            else:
                require(q['计入当前订量']==q['订量'] and partial is None,'当前订量与原单不符')
        if q['本批合格量'] is not None or partial is not None:
            require(bool(receipts) and len(set(receipts))==len(receipts) and not used.intersection(receipts),'验收证据缺失或重复')
            used.update(receipts)
            values=[index[k]['记录'] for k in receipts]
            require(all(v.get('合格量') and v.get('动作') in ('收货','验收','入库','采购入库','补交') for v in values),'缺少认可的验收证据')
            with localcontext() as ctx:
                ctx.prec=70
                require(len({v['动作'] for v in values if v['动作']!='补交'})<=1,'混合收货流程不能直接累计')
                expected=partial if partial is not None else q['本批合格量']
                require(sum(Decimal(v['合格量']) for v in values)==Decimal(expected),'分批合格量不符')
                if partial is not None:
                    require(q['本批首诺日内合格量'] is None and q['末次合格记录时间'] is None,'部分验收不能填写整批结果')
                    continue
                last=max((v['业务时间'] for v in values if Decimal(v['合格量'])>0),default=None)
                require(last==q['末次合格记录时间'],'合格记录业务时间不符')
                before=q['本批首诺日内合格量']
                if q['首诺日']:
                    actual=sum(Decimal(v['合格量']) for v in values if v['业务时间'][:10]<=q['首诺日'])
                    require(before is not None and Decimal(before)==actual,'首诺日内合格量不符')
                else:
                    require(before is None,'缺首诺日不得填报首诺日内合格量')
        else:
            require(q['本批首诺日内合格量'] is None and q['末次合格记录时间'] is None,'验收不明确时不能填写汇总')
    encoded=files['款式复盘.html'].split(b'<script type="application/json" id="records">',1)[-1].split(b'</script>',1)[0]
    page=json.loads(encoded)
    require(page['timeline']==events and page['delivery']==schedule and page['modes']==brief['modes']
            and page['experience']==brief['experience'], '离线页面与机器复盘不一致')


def check_sales(files, records, meta):
    """分别复算每个观察日的可比合计。金额和件数不混算。"""
    from decimal import Decimal, localcontext
    groups = {}
    for row in records:
        if row['表'] not in ('M02', 'sycm-M02', 'compass-M02'):
            continue
        v = row['记录']
        k = (row['表'], v.get('店铺'), v.get('业务日'), v.get('商品代号'), v.get('统计口径'), v.get('观察日') or '')
        groups.setdefault(k, []).append(row)
    if meta['zone'] != 'common':
        require('业务对账.json' not in files, '受限包混入业务对账')
        return ''
    if not groups and '业务对账.json' not in files:
        return ''
    items = []
    compared = 0
    def diff(total, detail, field):
        with localcontext() as ctx:
            ctx.prec = 96
            value = Decimal(total['记录'][field]) - sum(Decimal(x['记录'][field]) for x in detail)
            raw = format(value, 'f')
            return '0' if value == 0 else raw.rstrip('0').rstrip('.') if '.' in raw else raw
    for group in groups.values():
        totals = [r for r in group if not r['记录'].get('SKU编码')]
        details = [r for r in group if r['记录'].get('SKU编码')]
        if len(totals) != 1 or not details:
            continue
        compared += 1
        total = totals[0]
        qty = diff(total, details, '件数')
        amount = diff(total, details, '金额') if all(r['记录'].get('金额') for r in group) else None
        styles = {r.get('配款', {}).get('款号') or r['记录'].get('款号') for r in group}
        conflict = len({v for v in styles if v}) > 1
        if qty != '0' or amount not in (None, '0') or conflict:
            items.append(dict(table=total['表'], refs=[r['证据'] for r in [total, *details]], owner='商品运营',
                              quantityDiff=qty, amountDiff=amount, scopeConflict=conflict))
    state = 'review' if items else 'matched' if compared else 'not_applicable'
    if meta['version'] in ('0.16.2','0.16.3', '0.16.4', '0.17.0', '0.18.0', '0.18.1', '0.18.2', '0.18.3'):
        require('业务对账.json' in files and json.loads(files['业务对账.json']) ==
                dict(status=state, compared=compared, total=len(items), items=items), '业务对账与可用原行不一致')
    if items:
        i = items[0]
        return (f"  结构通过，业务待核 {len(items)} 组，首组商品合计减分码差 {i['quantityDiff']} 件"
                + ('，金额不平' if i['amountDiff'] not in (None, '0') else '')
                + ('，归属冲突' if i['scopeConflict'] else '')
                + f"，请商品运营核对 {i['refs'][0]} 与 {i['refs'][1]} 等来源行")
    return f'  业务对账仅核对 {compared} 组可比合计' if compared else '  本批无可比合计'

def check_usage_and_erp(files,records,trace,meta):
    """按原行重算用料差额、业务事件数量与日期，不能只比对包内文件摘要。"""
    from decimal import Decimal, localcontext, ROUND_HALF_UP
    if meta['version'] not in ('0.16.3','0.16.4', '0.17.0', '0.18.0', '0.18.1', '0.18.2', '0.18.3') or meta['zone']!='common':
        require(not {'销售事件.json','用料核对.jsonl','逐图授权.csv'}.intersection(files),'分区或版本不应含新版普通业务文件')
        return
    materials={r['证据']:r['记录'] for r in records if r['表']=='S03'}
    actual={k for k,v in materials.items() if v.get('用量口径')=='实耗'}
    reports=lines(files['用料核对.jsonl']) if '用料核对.jsonl' in files else []
    require(Counter(r['实耗证据'] for r in reports)==Counter(actual),'用料核对原行缺失或重复')
    def row_id(v):
        return tuple(v.get(k) for k in ('款号','版次','用料行号'))
    by_basis={(row_id(v),v.get('用量口径'),v.get('生产批次')):k for k,v in materials.items()}
    movements=['领料量','补领量','退料量','可回用余料']
    with localcontext() as ctx:
        ctx.prec=100
        ctx.rounding=ROUND_HALF_UP
        for item in reports:
            v=materials[item['实耗证据']]
            require(row_id(item)==row_id(v) and item['生产批次']==v.get('生产批次'),'用料核对串批')
            raw=v.get('单耗')
            calculated=net=None
            can_compare=v.get('结批状态') in (None,'已结批')
            if any(v.get(k)!=None for k in movements+['合格成衣件数']):
                possible=(v.get('生产批次') and v.get('结批状态')=='已结批' and v.get('分母口径')=='合格成衣件数'
                          and v.get('单位') and v.get('含损标记') and all(v.get(k)!=None for k in movements)
                          and (v.get('合格成衣件数') or '').isdigit() and int(v['合格成衣件数'])>0)
                if possible:
                    a,b,c,d=(Decimal(v[k]) for k in movements)
                    if a+b>=c+d:
                        net=a+b-c-d
                        calculated=(net/Decimal(v['合格成衣件数'])).quantize(Decimal('0.000001'))
                can_compare=can_compare and calculated!=None and (raw==None or Decimal(raw)==calculated)
            quantity=Decimal(raw) if raw!=None else calculated
            def equal(field,want):
                x=item[field]
                return x is None if want is None else x!=None and Decimal(x)==want
            require(equal('实耗单耗',quantity) and equal('复算单耗',calculated) and equal('净耗料量',net),'实耗单耗与领退料或合格件数不符')
            for kind in ('计划','核定'):
                idx=by_basis.get((row_id(v),kind,v.get('生产批次'))) or by_basis.get((row_id(v),kind,None))
                ref=materials.get(idx,{})
                require(item[kind+'证据']==idx and item[kind+'单耗']==ref.get('单耗'),'计划或核定单耗证据不符')
                delta=pct=None
                known=all(v.get(k) and ref.get(k) for k in ('料号','部位','单位','含损标记','用料范围','分母口径'))
                if known and can_compare and quantity!=None and ref.get('单耗')!=None and all(
                    v.get(k)==ref.get(k) for k in ('料号','部位','单位','含损标记','色号','用料范围','分母口径')):
                    base=Decimal(ref['单耗'])
                    delta=quantity-base
                    if base>0:
                        pct=(delta*100/base).quantize(Decimal('0.01'))
                require(equal('较'+kind+'增加',delta) and equal('较'+kind+'偏差百分比',pct),'用料差额或口径不符')
    erp=[r for r in trace if r['表']=='ERP-SKU']
    require(bool(erp)==('销售事件.json' in files),'ERP 事件文件与原表不符')
    if not erp:
        return
    data=json.loads(files['销售事件.json'])
    counts=data['audit']
    require(counts['read']==len(erp)==sum(counts[k] for k in ('accepted','review','excluded','duplicate')),'ERP 来源行数不平')
    latest={}
    for r in records:
        if r['表']!='ERP-SKU' or '配款' not in r:
            continue
        v=r['记录']
        key=tuple(v.get(k) for k in ['ERP来源','店铺','渠道','仓代号','SKU编码','日期口径','业务日'])
        if key not in latest or v['观察日']>latest[key]['记录']['观察日']:
            latest[key]=r
    expected=[]
    for r in latest.values():
        v=r['记录']
        require(v['销售口径确认']=='已核实','未核准的 ERP 口径')
        for basis,date,fields in [('净售','销售日期',['净销售件数','净销售数量']),('发货','发货日期',['发货总量']),
            ('销售','销售日期',['销售件数','销售数量']),('支付','支付日期',['支付件数']),('退货','退货日期',['退货量']),
            ('赠品','发货日期',['赠品数量']),('退款','退款日期',['退款件数','退款数量'])]:
            value=next((v[k] for k in fields if v.get(k)!=None),None)
            if value is not None:
                day=v.get(date) or (v['业务日'] if v['日期口径']==date else None)
                expected.append((basis,day,v['店铺'],v['SKU编码'],v['ERP来源'],r,value))
    # 按实际指标重新构建可比范围，核对每份视角的行号，不能只取第一条证据。
    groups={}
    for *key,r,qty in expected:
        groups.setdefault(tuple(key),[]).append((r,qty))
    verified=[]
    held=set()
    for key,entries in groups.items():
        mixed=any(len({bool(r['记录'].get(k)) for r,q in entries})>1 for k in ('仓代号','渠道'))
        parts={}
        for r,q in entries:
            part=() if mixed else (r['记录'].get('仓代号'),r['记录'].get('渠道'))
            parts.setdefault(part,[]).append((r,q))
        for rows in parts.values():
            views={r['记录']['日期口径'] for r,q in rows}
            if len(views)==1 and not mixed:
                for r,q in rows:
                    verified.append((*key,(r['证据'],),r['配款']['款号'],r['记录']['观察日'],Decimal(q),'ok'))
                continue
            dates=('销售日期','发货日期','支付日期','退货日期','退款日期')
            scopes=set()
            for r,q in rows:
                v=r['记录']
                scopes.add(tuple(v.get(k) or (v['业务日'] if k==v['日期口径'] else None) for k in dates))
            refs=tuple(sorted(r['证据'] for r,q in rows))
            version=max(r['记录']['观察日'] for r,q in rows)
            values={Decimal(q) for r,q in rows if r['记录']['观察日']==version}
            styles={r['配款']['款号'] for r,q in rows}
            valid=(not mixed and views.issubset(dates) and len(views)==len(rows) and len(scopes)==len(values)==len(styles)==1
                   and all(r['记录'].get(r['记录']['日期口径']) in (None,r['记录']['业务日']) for r,q in rows))
            if not valid:
                held.update(refs)
            verified.append((*key,refs,next(iter(styles)) if len(styles)==1 else None,version,
                             next(iter(values)) if valid else None,'ok' if valid else 'discrepancy'))
    facts=[(f['basis'],f['businessDay'],f['shop'],f['sku'],f['source'],tuple(sorted(f['rawRefs'])),
            None if len(f.get('styles',[]))>1 else f['style'],f['observationDay'],Decimal(f['qty']) if f['qty']!=None else None,
            f['status']) for f in data['facts']]
    require(counts['accepted']==len(latest)-len(held) and Counter(verified)==Counter(facts),'ERP 日期或数量与来源不符')
    require(Counter(tuple(sorted(f['rawRefs'])) for f in data['facts'] if f['status']=='discrepancy')==
            Counter(tuple(sorted(f['refs'])) for f in data['discrepancies'] if f.get('level')=='erp_overlap'),'ERP 交叠待核证据不符')


def audit(path, check_framework=False, originals=None):
    files = read_zip(path)
    meta = json.loads(files.pop('批次.json'))
    require(meta['version'] in ('0.4.0', '0.5.0', '0.6.0', '0.7.0', '0.7.1', '0.7.2', '0.7.3', '0.7.4', '0.7.5', '0.8.0', '0.9.0', '0.9.1', '0.10.0', '0.11.0', '0.12.0', '0.13.0', '0.14.0', '0.15.0', '0.16.0', '0.16.1', '0.16.2', '0.16.3', '0.16.4', '0.17.0', '0.18.0', '0.18.1', '0.18.2', '0.18.3'), '版本不匹配')
    require(set(files) == set(meta['sha256']), '文件清单不一致')
    for name, content in files.items():
        require(hashlib.sha256(content).hexdigest() == meta['sha256'][name], '文件摘要不一致')
    restricted = {'M03': 'finance', 'L03': 'ads', 'qianchuan-L03': 'ads',
                  'A02': 'ads', 'A03': 'ads', 'X01': 'staff', 'X02': 'staff', 'X03': 'staff',
                  'G01': 'finance', 'F01': 'finance', 'F02': 'finance', 'M06': 'finance'}
    zone = meta['zone']
    require(all(restricted.get(x['table'], 'common') == zone for x in meta['sources']), '分区不一致')
    stats = meta['stats']
    require(stats['read'] == sum(stats[c] for c in ['hold', 'dupe', 'ok', 'skip']), '总数不平')
    trace = lines(files['逐行核对.jsonl'])
    counts = Counter(x['状态'] for x in trace)
    for key, status in [('hold', '待核'), ('dupe', '已折叠'), ('ok', '可用'), ('skip', '人工排除')]:
        require(stats[key] == counts[status], '去向统计不平')
    require(len(trace) == len({x['证据'] for x in trace}) == stats['read'], '证据重复或丢失')
    records = lines(files['标准记录.jsonl'])
    check_usage_and_erp(files,records,trace,meta)
    usable = {x['证据'] for x in trace if x['状态'] == '可用'}
    require(len(records) == len(usable) and usable == {x['证据'] for x in records}, '可用资料和逐行去向不一致')
    require(all(x['保留行'] in usable for x in trace if x['状态'] == '已折叠'), '重复行没有有效主记录')
    require(all('修正' not in x or not x['修正'] for x in trace if x['状态'] != '可用'), '未通过的记录不应带出修改内容')
    if zone == 'common':
        cards = lines(files['款式证据.jsonl'])
        if meta['version'] in ('0.7.4', '0.7.5', '0.8.0', '0.9.0', '0.9.1', '0.10.0', '0.11.0', '0.12.0', '0.13.0', '0.14.0', '0.15.0', '0.16.0', '0.16.1', '0.16.2', '0.16.3', '0.16.4', '0.17.0', '0.18.0', '0.18.1', '0.18.2', '0.18.3'):
            check_tags(cards, files, meta, trace)
        if meta['version'] in ('0.6.0', '0.7.0', '0.7.1', '0.7.2', '0.7.3', '0.7.4', '0.7.5', '0.8.0', '0.9.0', '0.9.1', '0.10.0', '0.11.0', '0.12.0', '0.13.0', '0.14.0', '0.15.0', '0.16.0', '0.16.1', '0.16.2', '0.16.3', '0.16.4', '0.17.0', '0.18.0', '0.18.1', '0.18.2', '0.18.3'):
            bounds=json.loads(files['配款统计.json'])
            require(bounds==meta.get('binding'), '批次与配款统计不符')
            if meta['version'] in ('0.16.2','0.16.3', '0.16.4', '0.17.0', '0.18.0', '0.18.1', '0.18.2', '0.18.3'):
                from decimal import Decimal, localcontext
                first=Counter(r.get('首次配款') for r in records if r.get('配款') or r.get('未配原因'))
                fields={'auto':'firstAuto','rule':'firstRule','unbound':'firstUnbound','unknown':'firstUnknown'}
                require(not set(first)-set(fields) and all(first[k]==bounds[v] for k,v in fields.items()),'原行首次配款与统计不符')
                n=bounds['eligible']
                require(abs(bounds['firstAutoRate']-100*first['auto']/n)<=0.0500001 if n and not first['unknown']
                        else bounds['firstAutoRate'] is None,'首次自动率分母或未知判定不符')
                for row in records:
                    if row['表']!='Q01':continue
                    vals=[row['记录'].get(k) for k in ('完工数量','合格入库量','不合格入库量')]
                    with localcontext() as ctx:
                        ctx.prec=96
                        ok=all(v is not None and v!='' for v in vals) and Decimal(vals[0])==Decimal(vals[1])+Decimal(vals[2])
                        require(row['计入合格率分母'] is (ok and Decimal(vals[0])>0),'完工量与合格率分母判定不符')
                        require(ok or any('分项' in s for s in row['提示']),'缺少分项入库差异提示')
            bound={r['证据']:r['配款']['款号'] for r in records if r.get('配款')}
            loose={r['证据'] for r in records if r.get('未配原因')}
            anchors=[r for r in records if r['表'] in ('B02','D05')]
            require(not set(bound).intersection(loose), '同时显示配款和未配')
            require(len(anchors)==bounds['masters'] and len(loose)==bounds['unbound'] and len(bound)==bounds['bound'], '逐条配款统计不符')
            require(bounds['eligible']==len(bound)+len(loose) and len(records)==bounds['eligible']+len(anchors)+bounds['other'], '绑定率分母有误')
            require(abs(bounds['rate']-100*len(bound)/bounds['eligible'])<=0.0500001 if bounds['eligible'] else bounds['rate'] is None, '配款比例不符')
            refs=[(x,c['款号']) for c in cards for ids in c['关联'].values() for x in ids]
            refs.extend((e['证据'],c['款号'])for c in cards for e in c['评审'])
            require(Counter(refs)==Counter(bound.items()), '已配行必须且只能回指一个款式')
            pending=list(csv.DictReader(io.StringIO(files['未配款清单.csv'].decode('utf-8-sig'))))
            require(Counter(x['证据']for x in pending)==Counter(loose), '未配款清单不一致')
        evidence = [r['证据'] for c in cards for r in c['评审']]
        evidence.extend(x['证据'] for x in lines(files['未配款评审.jsonl']))
        require(Counter(evidence) == Counter(r['证据'] for r in records if r['表'] == 'D01'), '评审次数不平')
        require(all(e in usable for c in cards for refs in c['关联'].values() for e in refs), '款式引用待核行')
    else:
        require('款式打标.csv' not in files and 'styleTags' not in meta, '受限包不应包含款式打标')
        require(not {'款式证据.jsonl', '未配款评审.jsonl', '评审回顾.json','配款统计.json','未配款清单.csv'}.intersection(files) and 'binding' not in meta, '受限包混入其他资料')
    check_journey(files, records, meta)
    business_check=check_sales(files, records, meta)
    photo_keys = {'款式图片.csv', '款式图片.jsonl', '图片待核.csv', '款式图片.schema.json'}
    if 'photos' in meta:
        require(zone == 'common' and photo_keys.issubset(files), '图片索引分区异常或缺件')
        images = lines(files['款式图片.jsonl'])
        schema = json.loads(files['款式图片.schema.json'])
        views = {'0.18.3': VIEWS_V3, '0.18.2': VIEWS_V3, '0.18.1': VIEWS_V3, '0.18.0': VIEWS_V3, '0.17.0': VIEWS_V3, '0.16.4': VIEWS_V3, '0.16.3': VIEWS_V3, '0.16.2': VIEWS_V3, '0.16.1': VIEWS_V3, '0.16.0': VIEWS_V3, '0.15.0': VIEWS_V3, '0.14.0': VIEWS_V3, '0.13.0': VIEWS_V3, '0.12.0': VIEWS_V3, '0.11.0': VIEWS_V3, '0.10.0': VIEWS_V3, '0.9.1': VIEWS_V3, '0.9.0': VIEWS_V3, '0.8.0': VIEWS_V3, '0.7.5': VIEWS_V3, '0.7.4': VIEWS_V3, '0.7.3': VIEWS_V3, '0.7.2': VIEWS_V3, '0.7.1': VIEWS_V3, '0.7.0': VIEWS_V3, '0.6.0': VIEWS_V2}.get(meta['version'], VIEWS_V1)
        require(schema['properties']['角度']['enum']==views, '图片类型与当前版本不符')
        if views == VIEWS_V3:
            require(schema['properties']['图片类型']['enum'] == GROUPS, '三类图片标准与本机不符')
        require(all(set(x) == set(schema['required']) for x in images), '图片字段与结构不一致')
        if check_framework:
            from jsonschema import Draft202012Validator
            # 只用本项目随附的已知结构，禁止按外来包内的引用查找网络资源。
            schema_name = {'0.18.3': '款式图片.schema.json', '0.18.2': '款式图片.schema.json', '0.18.1': '款式图片.schema.json', '0.18.0': '款式图片.schema.json', '0.17.0': '款式图片.schema.json', '0.16.4': '款式图片.schema.json', '0.16.3': '款式图片.schema.json', '0.16.2': '款式图片.schema.json', '0.16.1': '款式图片.schema.json', '0.16.0': '款式图片.schema.json', '0.15.0': '款式图片.schema.json', '0.14.0': '款式图片.schema.json', '0.13.0': '款式图片.schema.json', '0.12.0': '款式图片.schema.json', '0.11.0': '款式图片.schema.json', '0.10.0': '款式图片.schema.json', '0.9.1': '款式图片.schema.json', '0.9.0': '款式图片.schema.json', '0.8.0': '款式图片.schema.json', '0.7.5': '款式图片.schema.json', '0.7.4': '款式图片.schema.json', '0.7.3': '款式图片.schema.json', '0.7.2': '款式图片.schema.json', '0.7.1': '款式图片.v0.7.1.schema.json', '0.7.0': '款式图片.v3.schema.json'}.get(meta['version'], '款式图片.v2.schema.json')
            local = json.loads(Path(__file__).with_name(schema_name).read_text(encoding='utf8'))
            if meta['version']=='0.5.0':
                if '人工指定' in local['properties']['来源']['enum']:
                    local['properties']['来源']['enum'].remove('人工指定')
                local['title']='灵策 Galaxy · D05 款式图片索引 v1'
                local['description']='款式图片.jsonl 每行一张已确定角度的本地图片。图片有无、待核和使用授权须另核。'
                local['properties']['角度']={'enum':VIEWS_V1,'description':'同款每个角度至多保留一张。'}
                local['properties']['路径']['pattern']=r'^photos/[0-9]{6}-[1-4]\.(jpg|png|webp)$'
            require(schema == local, '原图字段标准与本机不符')
            validator = Draft202012Validator(local)
            for item in images:
                validator.validate(item)
        stats_p = meta['photos']
        selected=[c for c in cards if '图片' in c]
        require(len(selected) == stats_p['styles'] == sum(stats_p[k] for k in ['ready', 'review', 'missing']), '配图款数不平')
        require(len(images) == stats_p['photos'] == len({r['路径'] for r in images}), '路径重复或图片总数不符')
        require(len(images) == len({r['SHA256'] for r in images}), '同一图片重复充当多个位置')
        require(sum(r['字节'] for r in images) == stats_p['bytes'], '原图总量不符')
        flattened=[img for c in selected for img in c['图片']]
        require(len(flattened)==len(images) and {x['路径']:x for x in flattened}=={x['路径']:x for x in images}, '图片索引与款式不符')
        require({c['款号'] for c in selected if not c.get('来自款式库')} == {r['记录']['款号'] for r in records if r['表'] in ('B02','D05')}, '款号与可用表不符')
        for c in selected:
            angles = [im['角度'] for im in c['图片']]
            if views == VIEWS_V3:
                validate_groups(c['图片'], meta['version'])
            else:
                require(set(angles).issubset(views) and len(angles) == len(set(angles)) <= len(views)
                        and angles==sorted(angles,key=views.index), '图片类型或顺序不正确')
            require(all(im['款号'] == c['款号'] for im in c['图片']), '图片与款号不符')
            require(bool(angles) if c['图片状态'] == '已配图' else (not angles if c['图片状态'] == '缺图' else True), '配图状态不符')
        require(all(re.fullmatch(r'photos/\d{6}-'+str(1+views.index(im['角度']))+r'\.(?:jpg|png|webp)', im['路径'])
                    and re.fullmatch('[a-f0-9]{64}', im['SHA256']) for im in images), '路径或摘要格式异常')
        if originals:
            originals_audit(images, originals, meta)
    else:
        require(not photo_keys.intersection(files) and not originals, '意外出现图片资料')
    expected = {name for name in files if name.startswith('tables/')}
    require(expected == {v['文件'] for v in meta['tables'].values()}, '标准表清单不一致')
    require(set(meta['tables']) == {r['表'] for r in records}, '记录表种不一致')
    require(all(re.fullmatch(r'tables/[a-z0-9-]+\.csv', n) for n in expected), '标准表路径不正确')
    if records:
        desc = json.loads(files['datapackage.json'])
        require(desc.get('profile') == 'tabular-data-package', '数据包类型不正确')
        require({t['path'] for t in desc['resources']} == expected, '资源与文件不一致')
        safe_resources = []
        for item in desc['resources']:
            name = item['path']
            require(item.get('profile') == 'tabular-data-resource', '资源类型不正确')
            fields = item['schema']['fields']
            names = [f['name'] for f in fields]
            require(len(names) == len(set(names)) and all(isinstance(k, str) for k in names), '列名重复')
            table = next(k for k, v in meta['tables'].items() if v['文件'] == name)
            reader = csv.reader(io.StringIO(files[name].decode('utf-8-sig'), newline=''))
            require(next(reader) == names, '列名不匹配')
            expected_rows = [r for r in records if r['表'] == table]
            require(len(expected_rows) == meta['tables'][table]['条数'], '表内条数不平')
            for row, ref in zip(reader, expected_rows, strict=True):
                require(row == [ref['记录'][k] or '' for k in names], 'CSV 与 JSONL 字段值不一致')
            # 仅投影工作台定义的简单字段，避免未知的元数据引用被外部程序解析。
            schema = {'fields': [{'name': f['name'], 'type': 'string',
                                  'constraints': {'required': f.get('constraints', {}).get('required') is True}}
                                 for f in fields], 'missingValues': ['']}
            if 'primaryKey' in item['schema']:
                key = item['schema']['primaryKey']
                require(isinstance(key, list) and set(key).issubset(names), '主键未声明')
                schema['primaryKey'] = key
            safe_resources.append({'name': Path(name).stem, 'path': name, 'format': 'csv',
                                   'profile': 'tabular-data-resource', 'encoding': 'utf-8', 'schema': schema})
        if check_framework:
            from frictionless import Package
            with tempfile.TemporaryDirectory(prefix='galaxy-verify-') as folder:
                root = Path(folder)
                (root / 'tables').mkdir()
                for name in expected:
                    (root / name).write_bytes(files[name])
                package = {'name': 'galaxy-check', 'profile': 'tabular-data-package', 'resources': safe_resources}
                descriptor = root / 'datapackage.json'
                descriptor.write_text(json.dumps(package, ensure_ascii=False), encoding='utf-8')
                result = Package(str(descriptor)).validate()
                require(result.valid and len(result.tasks) == len(expected), 'Frictionless 校验失败')
    return f"通过  {zone}  读取 {len(trace)}  可用 {len(records)}  表数 {len(expected)}" + (f'  已逐张复核 {len(images)} 张原图' if originals else '') + business_check


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description='仅用于企业本机可信的 Galaxy 交付包。摘要仅供比对，不能验证签发者身份。')
    cli.add_argument('files', nargs='+', type=Path)
    cli.add_argument('--frictionless', action='store_true', help='使用另装的 frictionless==5.21.0 交叉校验')
    cli.add_argument('--原图', '--originals', dest='originals', type=Path, action='append', help='核对合并原图包或所有分卷。每卷使用一个 --原图')
    args = cli.parse_args()
    if args.originals and len(args.files) != 1:
        cli.error('核对原图时只指定一个业务资料包。')
    for source in args.files:
        print(audit(source, args.frictionless, args.originals))
