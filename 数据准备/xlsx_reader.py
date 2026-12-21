"""只读经过裁列的单页工作簿。不执行公式、宏或外部链接。"""
import json, datetime, sys, zipfile
from pathlib import Path

def read(path):
    import openpyxl
    with zipfile.ZipFile(path) as z:
        if len(z.infolist())>500 or sum(e.file_size for e in z.infolist())>42*1024*1024:
            raise ValueError()
        if any(e.filename.startswith(("xl/externalLinks/", "xl/embeddings/","xl/media/", "xl/vbaProject")) for e in z.infolist()):
            raise ValueError()
    book=openpyxl.load_workbook(path,read_only=False,data_only=False,keep_links=False)
    if len(book.worksheets)!=1 or len(book.sheetnames)!=1:
        raise ValueError()
    page=book.active
    if page.max_row>20001 or page.max_column>40 or page.sheet_state!="visible" or page.merged_cells.ranges:
        raise ValueError()
    if any(d.hidden for d in [*page.column_dimensions.values(),*page.row_dimensions.values()]):
        raise ValueError()
    rows=[]
    for i,line in enumerate(page.iter_rows()):
        row=[]
        for c in line:
            if c.data_type in ("f","e") or c.hyperlink or c.comment:
                raise ValueError()
            value=c.value
            if isinstance(value,datetime.datetime):
                value=value.strftime("%Y-%m-%d %H:%M:%S")
            if isinstance(value,datetime.date):
                value=value.isoformat()
            if isinstance(value,(int,float)) and (abs(value)>=10**15 or isinstance(value,bool)):
                raise ValueError()
            if i==0 and not isinstance(value,str):
                raise ValueError()
            row.append(value if value is not None else "")
        if any(v!="" for v in row):
            rows.append(row)
    book.close()
    return rows

if __name__=="__main__":
    try:
        sys.stdout.buffer.write(json.dumps(read(Path(sys.argv[1])),ensure_ascii=False,allow_nan=False).encode("utf-8"))
    except ImportError:
        sys.exit(3)
    except Exception:
        sys.exit(2)
