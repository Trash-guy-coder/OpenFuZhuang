"""从标准输入读取已校验的图片字节。单张和小批共用缩放方法，结果只走内存。"""
from io import BytesIO
import struct
import sys


def render(raw, out, vision):
    from PIL import Image, ImageOps
    if not raw or len(raw) > 32*1024*1024:
        raise ValueError()
    with Image.open(BytesIO(raw), formats=['JPEG','PNG','WEBP']) as opened:
        w,h=opened.size
        if w*h>48_000_000 or max(w,h)>16384 or getattr(opened,'is_animated',False):
            raise ValueError()
        opened.draft('RGB',(640,640))
        image=ImageOps.exif_transpose(opened)
        image.thumbnail((480,480),Image.Resampling.LANCZOS)
        white=Image.new('RGB',image.size,'white')
        rgba=image.convert('RGBA')
        white.paste(rgba,mask=rgba.getchannel('A'))
        if vision:
            target=ImageOps.pad(white,(224,224),method=Image.Resampling.BICUBIC,color='white')
            out.write(target.convert('RGBA').tobytes())
        white.save(out,format='JPEG',quality=84,optimize=True)


def run():
    source,out=sys.stdin.buffer,sys.stdout.buffer
    if '--probe' in sys.argv:
        from PIL import Image, ImageOps
        out.write(b'galaxy-preview-1')
    elif '--batch' in sys.argv:
        count,=struct.unpack('<I',source.read(4))
        if not 1<=count<=12:
            raise ValueError()
        total=0
        for i in range(count):
            n,=struct.unpack('<I',source.read(4))
            total+=n
            if not n or total>32*1024*1024:
                raise ValueError()
            raw=source.read(n)
            if len(raw)!=n:
                raise ValueError()
            with BytesIO() as frame:
                try:
                    render(raw,frame,True)
                except Exception:
                    out.write(struct.pack('<II',i,0))
                    continue
                out.write(struct.pack('<II',i,frame.tell()))
                out.write(frame.getvalue())
    else:
        render(source.read(32*1024*1024+1),out,'--vision' in sys.argv)


if __name__=='__main__':
    try:
        run()
    except Exception:
        sys.exit(1)
