"""从统一的标准与虚构样例重建清单。使用 Python 3 和 XlsxWriter。"""
from pathlib import Path
import csv
from datetime import datetime
import json
import xlsxwriter

ROOT = Path(__file__).resolve().parent
d = json.loads((ROOT / "标准.json").read_text(encoding="utf-8"))
out = ROOT / "服装企业取数清单.xlsx"
wb = xlsxwriter.Workbook(out, {"strings_to_numbers": False, "strings_to_urls": False, "strings_to_formulas": False})
wb.set_properties({"created": datetime(2026, 12, 23), "title": "服装企业取数清单", "author": "Galaxy", "comments": "示例均为虚构，使用前核实本地导出字段"})
def fmt(**kw):
    return wb.add_format(dict(font_name="Microsoft YaHei", font_size=10, font_color="#193C39",
                              valign="vcenter", text_wrap=True, **kw))
head = wb.add_format({"bold":True,"font_name":"Microsoft YaHei", "font_color":"#FFFFFF","font_size":16,"valign":"vcenter","bg_color":"#103E37","indent":1})
sub = fmt(bg_color="#E5F3EA", indent=1)
bar = wb.add_format({"font_name":"Microsoft YaHei","font_size":10,"bold":True,"font_color":"#FFFFFF","align":"center","valign":"vcenter","text_wrap":True,"bg_color":"#096956"})
label = fmt(bg_color="#E2F1EC", bold=True, align="center")
amber = fmt(bg_color="#FFF0D6", indent=1)
link = wb.add_format({"font_name":"Microsoft YaHei","font_size":10,"font_color":"#005A93","underline":1,"text_wrap":True,"valign":"vcenter","indent":1})
rowfmt=[fmt(bg_color=col,indent=1,num_format="@") for col in ["#F1F6F3","#FFFFFF"]]
def sheet(name,title,caption,widths,cols,zoom=85,freeze=1):
    s=wb.add_worksheet(name)
    s.hide_gridlines(2)
    s.set_tab_color("#086451" if name in ["先看这里","按部门取数"] else "#66978D")
    s.set_zoom(zoom)
    s.set_landscape()
    s.set_paper(8 if len(widths)>6 else 9)
    s.fit_to_pages(1,0)
    s.set_margins(.32,.32,.45,.55)
    s.repeat_rows(0,2)
    s.freeze_panes(3,freeze)
    s.set_footer("&LGalaxy  ·  "+d["exportRevision"]+"&R&P / &N")
    s.set_row(0,41);s.set_row(1,36);s.set_row(2,30)
    s.merge_range(0,0,0,len(widths)-1,title,head)
    s.merge_range(1,0,1,len(widths)-1,caption,sub)
    for j,w in enumerate(widths):
        s.set_column(j,j,w)
    s.write_row(2,0,cols,bar)
    return s
def row(s,i,values,h):
    s.set_row(i,h)
    for j,v in enumerate(values):
        s.write(i,j,v,label if j==0 else rowfmt[i%2])
def span(s,i,title,body,n=3,warn=False,h=46):
    s.set_row(i,h)
    s.write(i,0,title,label)
    s.merge_range(i,1,i,n,body,amber if warn else rowfmt[i%2])

index={r["id"]:r for r in d["sources"]}
def headings(r):
    least=(["或".join(r["oneOf"])] if r.get("oneOf") else []) + r["required"]
    opt=[k for k in r["optional"] if k not in r.get("oneOf",[])]
    return "、".join(least), "、".join(opt) or "—"

s=sheet("先看这里","灵策 Galaxy    /    各部门第一次导出什么",
        "先选一个部门和一份现有报表。在「部门清单」文件夹找到对应部门的 Excel，单独发给负责人即可。先按同一品牌和波段取一批。",
        [18,25,32,39,42],["部门","先取这一份","从哪里取","最低字段","取数范围与提醒"],85)
for i,dep in enumerate(d["departments"],3):
    r=index[dep["ids"][0]]
    row(s,i,[dep.get("label",dep["name"]),r["name"]+"\n"+r["owner"],r["software"],headings(r)[0],dep["start"]],65)
end=len(d["departments"])+3
span(s,end,"导出","按原报表的更新时间取，编号保留前导零，金额保留原单位。只取清单列，先去掉个人信息、隐藏列、公式和链接。不要把客户明细、聊天记录和薪酬表放进项目。",4,True,43)
span(s,end+1,"接入","先把导出的原表拖进工作台，新增资料在本机读取。只读连接器范围另见「读取范围」。客服和直播可直接领岗位清单。",4,False,45)
span(s,end+2,"核对","在入口选「试一款」，用末两张虚构示例验证。00127 应有 4 个色码、2 次评审。无开发结果或无款号时单独保留，不能猜配。",4,False,42)
s.fit_to_pages(1,1)

s=sheet("按部门取数","已有软件  /  报表  /  字段  /  验收",
        "按业务或资料筛选。采购订单与收退分开。按企业实际导出列匹配，新增资料走本机工作台。「常见导出列」按表号列明别名，遇到重名先确认。",
        [17,22,27,33,40,27,29,26,30,41,27,23,17],
        ["业务","资料","从哪里取","搜索哪张表或哪份记录","至少要取","有就带上","范围","一行代表","核对重复的依据","验收","何时再取","责任人","本版支持"],70,2)
for i,r in enumerate(d["sources"],3):
    least=r["required"]+[ "或".join(r["oneOf"]) ] if "oneOf" in r else r["required"]
    opt=[x for x in r["optional"] if x not in r.get("oneOf",[])]
    row(s,i,[r["group"],r["name"]+"\n"+r["id"],r["software"],r["report"],"、".join(least),"、".join(opt) or "—",r["scope"],r["grain"],r["key"],r["check"],r["when"],r["owner"],r["mode"]],88)
s.autofilter(2,0,2+len(d["sources"]),12)
s.set_h_pagebreaks(list(range(12,3+len(d["sources"]),9)))

s=sheet("字段口径","查具体列名与口径","使用企业原编号。无值留空，不以 0 代替。按资料配置原列名。程序做基础检查，业务验收由各部门确认。",
    [22,20,21,30,52,32],["标准列名","格式","单位","出现在哪张表","填写约定","查找原列名"],83)
notes={"标识文本":"按原文本保留大小写和前导零，科学记数法请回源重取。","日期":"业务日用 YYYY-MM-DD。","日期时间":"上海时间，细到秒，保留跨日信息。","十进制金额":"先核币种、元分、含税及退款口径。","非负数":"先确认单位。缺值和实际为零分开。","文本":"保留已脱敏原意，按资料的验收规则核对。"}
for i,(k,f) in enumerate(d["fields"].items(),3):
    groups=[r["id"] for r in d["sources"]+[d["sideTable"]] if k in r["required"]+r["optional"]]
    groups+=list(dict.fromkeys(key for reports in d["reports"].values() for key,v in reports.items() if key not in groups and (k in v["required"] or k in v["optional"])))
    row(s,i,[k,f["type"],f.get("unit","—"),"、".join(groups),f.get("note",notes.get(f["type"],"按原表核对")),"按表号查「常见导出列」"],62 if k in ["款号","SKU编码","版次","原因","业务日"] else 46)
s.autofilter(2,0,2+len(d["fields"]),5)

s=sheet("常见导出列","按表认列    /    请直接保留原表头",
    "每个表号单独匹配。出现多个可用列时请核对。接口字段仅适用于已展开的表格，不能据此推断原系统、单位或账号授权。",
    [14,23,15,23,68,38],["表号","资料","范围","标准列名","同一个表号中可识别的其他列名","核对口径"],84,2)
i=3
for doc in d["sources"]+[d["sideTable"]]:
    for field in dict.fromkeys(doc["required"]+doc.get("oneOf",[])+doc["optional"]):
        names="、".join(d["aliases"].get(doc["id"],{}).get(field,[]))
        kind="至少一列" if field in doc.get("oneOf",[]) else "必需" if field in doc["required"] else "可选"
        spec=d["fields"][field]
        row(s,i,[doc["id"],doc["name"],kind,field,names or "保留标准列名",spec.get("note") or spec.get("unit") or spec["type"]],max(50,20*(1+len(names)//30)))
        i+=1
s.autofilter(2,0,i-1,5)

s=sheet("核对依据","软件线索与可核对资料","列名以企业实际导出为准。接口字段用于核对业务含义。下面的链接仅用于阅读公开文档，打开会联网。",
        [25,38,38,32,36],["找哪张表","聚水潭","旺店通企业版","快麦 ERP","其他 ERP / WPS"],85)
i=3
for r in d["sources"]:
    if "paths" not in r:continue
    row(s,i,[r["name"]]+[r["paths"][p["id"]] for p in d["profiles"]],68)
    i+=1
s.write_row(i,0,["公开资料","点击查看官方说明","对应资料","使用范围","对应来源"],bar)
s.set_row(i,29)
for key,(title,url) in d["references"].items():
    i+=1
    row(s,i,[title.split(" · ")[0],"", "、".join(r["id"] for r in d["sources"] if key in r["refs"]) or "连接器","按版本和权限现场确认","、".join(c["name"] for c in d["connectors"] if key in c["refs"]) or "参考"],36)
    s.write_url(i,1,url,link,title)

s=sheet("读取范围","配置一次  /  以后按相同范围读取",
    "只有数据管家需要看。应用授权由企业管理，原软件未开通接口时，使用企业可导出的报表。每次读取均为独立批次，不合并多个全量快照。",
    [26,32,36,56],["入口","支持范围","按什么取","核对资料"],85)
for i,c in enumerate(d["connectors"],3):
    kind=c["kind"]
    row(s,i,[c["name"],"原有 26 项及店铺对照" if kind in ("表格","办公") else ("B02 商品色码" if kind=="ERP" else ("、".join(d["reports"][c["id"]]) if kind=="渠道" else "P01 店铺 SKU 对照")),
        c.get("input","见渠道报表" if kind=="渠道" else "指定的原表和列名"),c["note"]],56)
span(s,15,"P01","按平台、店铺、商品 ID 和平台 SKU 核对商家编码。原始规格不拆猜，换链接或换款用生效记录另核。不要直接按商品名配款。")
span(s,16,"经营数据","生意参谋店铺昨日汇总、千川账户及指定计划素材可申请接口。罗盘使用已导出的文件。汇总和明细不得重复累加。",3,True)
s.fit_to_pages(1,1)

s=sheet("渠道报表","经营分析    /    选择渠道与统计范围","账户日汇总、商品日表、直播场次和素材日表分别核对。清单中的列名仅为示例，以企业导出为准。金额按元导入，素材接口保留消耗原值。",
  [19,30,19,42,51],["来源","报表","方式","指标或原表必取列","核对说明"],82)
i=3
for c in d["connectors"]:
    if c["kind"]!="渠道":continue
    for rid,r in d["reports"][c["id"]].items():
        cols=r["required"] if r.get("api") else [a[0] for a in r["columns"].values()]
        row(s,i,[c["name"],rid+" · "+r["name"],"授权查询" if r.get("api") else "导出文件","、".join(cols),r["hint"]],74)
        i+=1
s.fit_to_pages(1,1)
for j,(file,name,caption,widths) in enumerate([
    ("商品色码","示例商品","虚构样例。选第 3 至 8 行含列名，复制进商品区域。这里特意留了一条重复。",[21,24,24,25]),
    ("飞书评审","示例评审","虚构样例。选第 3 至 7 行含列名，复制进评审区域。空白原因保持为空。",[17,16,14,27,19,40])]):
    with (ROOT/"示例"/(file+".csv")).open(encoding="utf-8-sig",newline="") as f:
        records=list(csv.reader(f))
    s=sheet(name,("02   设计过稿记录" if j else "01   聚水潭字段示意"),caption,widths,records[0],90)
    for i,vals in enumerate(records[1:],3):
        s.set_row(i,33)
        s.write_row(i,0,vals,rowfmt[i%2])
    span(s,10,"抽查","只有开发号的评审独立保留。不要按相似款名配款。" if j else "00127 的 4 个 SKU 应只对应 2 次已关联评审。",n=len(widths)-1)
wb.close()

folder=ROOT/"部门清单"
folder.mkdir(exist_ok=True)
for dep in d["departments"]+d["specialists"]:
    wb=xlsxwriter.Workbook(folder/dep["file"],{"strings_to_formulas":False,"strings_to_urls":False})
    wb.set_properties({"created": datetime(2026, 12, 23), "title":dep["name"]+"导出清单","author":"Galaxy"})
    def form(**opts):
        p={"font_name":"Microsoft YaHei","font_size":11,"font_color":"#163B37","valign":"vcenter","text_wrap":True,"indent":1}
        return wb.add_format({**p,**opts})
    title=form(font_size=17,bold=True,bg_color="#163C36",font_color="#FFFFFF")
    lead=form(font_size=12,bold=True,bg_color="#DCEFE6")
    key=form(font_size=10,bold=True,bg_color="#E5F2EE",font_color="#006453")
    body=form(bg_color="#F5F8F5")
    hdr=form(bold=True,bg_color="#126957",font_color="#FFFFFF")
    tip=form(bg_color="#FFF1D9",font_color="#764008")
    line=form(bg_color="#F5F8F5",font_size=10)
    s=wb.add_worksheet(dep["name"])
    s.hide_gridlines(2)
    s.set_zoom(95)
    s.set_paper(9);s.set_portrait();s.fit_to_pages(1,1)
    s.center_horizontally();s.set_margins(0.33,0.33,0.35,0.5)
    s.set_footer("&LGalaxy    /    取数清单 "+d["exportRevision"]+"&R仅限企业内部选用")
    for j,width in enumerate([20,36,47]):s.set_column(j,j,width)
    def banner(i,text,style,height=38):
        s.set_row(i,height);s.merge_range(i,0,i,2,text,style)
    def detail(i,k,v,height=34):
        s.set_row(i,height);s.write(i,0,k,key);s.merge_range(i,1,i,2,v,body)
    r=index[dep["ids"][0]]
    banner(0,dep.get("label",dep["name"])+"    /    数据导出清单",title,48)
    banner(1,dep["start"],lead,44)
    detail(2,"先取这一份",r["name"]+"   ·   "+r["owner"]+"   ·   "+r["id"])
    detail(3,"找哪张表",r["software"]+"　"+r["report"],46)
    detail(4,"导出范围",r["scope"]+"。一行代表"+r["grain"]+"。",43)
    detail(5,"必取字段",headings(r)[0],44)
    detail(6,"有就带上",headings(r)[1],35)
    detail(7,"怎样检查",r["check"],47)
    detail(8,"何时再取",r["when"]+"。先保留一份原报表筛选设置，员工不重复录。",39)
    banner(9,dep["boundary"],tip,46)
    pos=10
    if len(dep["ids"])>1:
        banner(pos,"需要再取    /    下列资料按实际业务选用",hdr,30);pos+=1
        s.set_row(pos,27);s.write_row(pos,0,["资料","已有来源","最低字段"],key);pos+=1
        for sid in dep["ids"][1:]:
            x=index[sid]
            s.set_row(pos,57)
            s.write_row(pos,0,[x["name"]+"\n"+sid,x["report"],headings(x)[0]],line);pos+=1
    banner(pos,"交付方式    /    按一家品牌导出原表，在本机拖入工作台。编号保留前导零。指定内部接收人，先去掉个人资料、聊天原文和外部链接。",lead,60)
    s.print_area(0,0,pos,2)
    a=wb.add_worksheet("按报表认列")
    a.hide_gridlines(2)
    a.set_landscape();a.fit_to_pages(1,0);a.freeze_panes(2,1);a.repeat_rows(0,1)
    for j,width in enumerate([28,20,42,55,46]):a.set_column(j,j,width)
    a.set_row(0,39)
    a.merge_range(0,0,0,4,"按需筛选。保留原列名，有歧义先核对，新增表用本机工作台。只交本部门负责的资料。",lead)
    a.set_row(1,28);a.write_row(1,0,["表号与资料","从哪里取","至少取这些列","有就带上","怎样验收"],hdr)
    for j,sid in enumerate(dep["ids"],2):
        x=index[sid]
        a.set_row(j,111)
        a.write_row(j,0,[sid+"  "+x["name"],x["software"],*headings(x),x["check"]],line if j%2 else body)
    a.autofilter(1,0,len(dep["ids"])+1,4)
    wb.close()
