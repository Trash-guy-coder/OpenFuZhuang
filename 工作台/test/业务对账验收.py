"""用同一组虚构原表验证命令行、独立复核和 7 份内部矛盾的副本。"""
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile
from subprocess import run
import hashlib
import json
import sys

ROOT=Path(__file__).resolve().parents[2]
samples=[
    '款号,版次,用料行号,部位,料号,供料方式,单耗,单位,含损标记,用量口径,生产批次|K17,V1,1,前片,F01,自供,1.3,米,含损,计划,|K17,V1,1,前片,F01,自供,1.6,米,含损,实耗,B1',
    'ERP来源,店铺,SKU编码,业务日,日期口径,净销售件数,发货总量,销售日期,发货日期,观察日,单位,销售口径确认|wdt,S,K17M,2026-09-12,发货日期,17,20,2026-09-11,2026-09-12,2026-09-13,件,已核实|wdt,S,K17M,2026-09-11,销售日期,17,20,2026-09-11,2026-09-12,2026-09-13,件,已核实',
    '款号,SKU编码,颜色,尺码,款式特征,款式角色|K17,K17M,黑,M,基础款,利润款',
    '采购单号,行号,交付批,供方代号,SKU编码,订量,单位,交付节点,首诺日,预计日,修订序号,修订原因|P1,1,B1,V4,K17M,50,件,合格入仓,2026-09-08,2026-09-12,1,等布',
    '收退单号,收退行号,采购单号,行号,交付批,SKU编码,业务时间,动作,数量,单位,合格量|R1,1,P1,1,B1,K17M,2026-09-08 10:00:00,收货,30,件,30|R2,1,P1,1,B1,K17M,2026-09-08 12:00:00,收货,20,件,21',
    '生产单号,产品编码,计划生产数量,完工数量,合格入库量,不合格入库量,款号,单位,快照日|P1,P17,100,100,85,35,K17,件,2026-09-08',
    '店铺,业务日,商品代号,统计口径,件数,款号,SKU编码,观察日,金额|S1,2026-09-08,G1,净售,10,K17,,2026-09-09,1000|S1,2026-09-08,G1,净售,9,K17,K17M,2026-09-09,900',
    '账号代号,场次号,过款序号,款号,开始时间,结束时间|L1,Live1,2,K17,2026-09-09 01:27:00,2026-09-09 01:42:00'
]

def cli(*args):
    return run(args,cwd=ROOT,encoding='utf-8',capture_output=True,check=False)

def verify(p):
    return cli(sys.executable,'-B','-X','utf8','工作台/独立复核.py',p)

def trial(folder):
    out=folder/'out'
    inputs=[]
    for i,text in enumerate(samples):
        p=folder/f'{i}.csv'
        p.write_text(text.replace('|','\n')+'\n',encoding='utf-8-sig')
        inputs.append(p)
    result=cli('node','自动整理.mjs','--no-model','--scope','Audit162','--day','2026-09-30','--out',out,*inputs)
    report=json.loads(result.stdout)
    assert result.returncode==2 and report['written'] and report['reconciliation']['total']==1,report.get('status')
    assert report['issueCount']==4 and report['reviewGroups']['total']==4,report['reviewGroups']
    files=list(out.rglob('*.zip'))
    assert len(files)==1,files
    valid=verify(files[0])
    assert valid.returncode==0 and '结构通过，业务待核 1 组' in valid.stdout and '差 1 件' in valid.stdout,valid.stderr
    with ZipFile(files[0]) as z:
        original={n:z.read(n) for n in z.namelist()}
    facts=json.loads(original['销售事件.json'])['facts']
    assert [f['qty'] for f in facts]==['17','20'] and all(len(f['rawRefs'])==2 for f in facts)
    assert json.loads(original['用料核对.jsonl'])['较计划偏差百分比'] is None
    def encode(data):
        return (json.dumps(data,ensure_ascii=False)+'\n').encode('utf-8')
    for i,(name,table,field,value,reason) in enumerate([
        ('用料核对.jsonl',None,'较计划增加','3','用料差额或口径不符'),
        ('交期核对.jsonl',None,'交付点代号','F9','交付点与原单或修订不符'),
        ('销售事件.json',None,'facts',[],'ERP 日期或数量与来源不符'),
        ('交期核对.jsonl',None,'已核部分合格量','31','分批合格量不符'),
        ('标准记录.jsonl','Q01','计入合格率分母',True,'合格率分母判定不符'),
        ('标准记录.jsonl','M02','首次配款','unbound','原行首次配款与统计不符'),
        ('业务对账.json',None,'total',0,'业务对账与可用原行不一致')
    ]):
        altered=original.copy()
        items=[json.loads(r) for r in original[name].splitlines()] if name.endswith('jsonl') else [json.loads(original[name])]
        target=next(row for row in items if row.get('表')==table)
        assert target[field]!=value
        target[field]=value
        altered[name]=b''.join(map(encode,items))
        # 文件清单与本次测试副本一致，确保检测的是业务矛盾。
        meta=json.loads(original['批次.json'])
        meta['sha256'][name]=hashlib.sha256(altered[name]).hexdigest()
        altered['批次.json']=encode(meta)
        copy=folder/f'counterexample-{i}.zip'
        with ZipFile(copy,'x') as z:
            for n,body in altered.items():z.writestr(n,body)
        bad=verify(copy)
        assert bad.returncode!=0 and reason in bad.stderr,(reason,bad.stderr)
    print('PASS 混合业务包保留并列出 4 项待核。独立复核拒绝用料、交付点、销售事件、部分合格量、分母、首次配款及对账组数矛盾的 7 份副本。')

if __name__=='__main__':
    with TemporaryDirectory(prefix='ofz-qa-162-',ignore_cleanup_errors=True) as tmp:
        trial(Path(tmp))
