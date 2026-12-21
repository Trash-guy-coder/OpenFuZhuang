// Windows 使用系统图片组件。固定脚本通过标准输入接收字节，不传文件名、表格内容或外部命令。
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {existsSync} from 'node:fs';
const code=String.raw`
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
$output=[Console]::OpenStandardOutput()
if ($env:GALAXY_PREVIEW_MODE -eq 'probe') {
    $hello=[Text.Encoding]::ASCII.GetBytes('galaxy-preview-1')
    $output.Write($hello,0,$hello.Length)
    exit 0
}
function New-GalaxyPreviewBitmap([Drawing.Image]$image,[int]$edge,[bool]$square) {
    $ratio=$edge/[Math]::Max($image.Width,$image.Height)
    if (-not $square) {$ratio=[Math]::Min(1.0,$ratio)}
    $w=[Math]::Max(1,[int]($ratio*$image.Width))
    $h=[Math]::Max(1,[int]($ratio*$image.Height))
    if ($square) {$canvas=[Drawing.Bitmap]::new($edge,$edge)}
    else {$canvas=[Drawing.Bitmap]::new($w,$h)}
    $g=[Drawing.Graphics]::FromImage($canvas)
    try {
        $g.Clear([Drawing.Color]::White)
        $g.InterpolationMode=[Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $g.PixelOffsetMode=[Drawing.Drawing2D.PixelOffsetMode]::HighQuality
        $g.DrawImage($image,[Drawing.Rectangle]::new([int](($canvas.Width-$w)/2),[int](($canvas.Height-$h)/2),$w,$h))
    } finally { $g.Dispose() }
    return $canvas
}
function Write-GalaxyPixels([IO.Stream]$data,[IO.Stream]$target,[bool]$vision) {
    $im=[Drawing.Image]::FromStream($data,$false,$true)
    try {
        if ($im.Width -gt 16384 -or $im.Height -gt 16384 -or $im.Width*$im.Height -gt 48000000) { throw 'size' }
        if ($im.PropertyIdList -contains 274) {
            $o=[BitConverter]::ToUInt16($im.GetPropertyItem(274).Value,0)
            if ($o -ge 2 -and $o -le 8) {
                $rotate=@(0,0,4,2,6,5,1,7,3)[$o]
                $im.RotateFlip([Drawing.RotateFlipType]$rotate)
            }
        }
        if ($vision) {
            $tile=New-GalaxyPreviewBitmap $im 224 $true
            try {
                $lock=$tile.LockBits([Drawing.Rectangle]::new(0,0,224,224),[Drawing.Imaging.ImageLockMode]::ReadOnly,[Drawing.Imaging.PixelFormat]::Format32bppArgb)
                try {
                    if ($lock.Stride -ne 896) {throw 'stride'}
                    $pixels=[byte[]]::new(200704)
                    [Runtime.InteropServices.Marshal]::Copy($lock.Scan0,$pixels,0,$pixels.Length)
                } finally {$tile.UnlockBits($lock)}
                $target.Write($pixels,0,$pixels.Length)
            } finally {$tile.Dispose()}
        }
        $thumb=New-GalaxyPreviewBitmap $im 480 $false
        $mem=[IO.MemoryStream]::new()
        try {
            $thumb.Save($mem,[Drawing.Imaging.ImageFormat]::Jpeg)
            $mem.WriteTo($target)
        } finally {$mem.Dispose();$thumb.Dispose()}
    } finally {$im.Dispose()}
}
$source=[Console]::OpenStandardInput()
if ($env:GALAXY_PREVIEW_MODE -eq 'batch') {
    $reader=[IO.BinaryReader]::new($source)
    $writer=[IO.BinaryWriter]::new($output)
    $count=$reader.ReadUInt32()
    if ($count -lt 1 -or $count -gt 12) {exit 1}
    $total=0
    for ($i=0;$i -lt $count;$i++) {
        $n=$reader.ReadUInt32()
        $total+=$n
        if ($n -lt 1 -or $total -gt 33554432) {exit 1}
        $bytes=$reader.ReadBytes($n)
        if ($bytes.Length -ne $n) {exit 1}
        $data=[IO.MemoryStream]::new($bytes,$false)
        $frame=[IO.MemoryStream]::new()
        try {
            try { Write-GalaxyPixels $data $frame $true }
            catch { $frame.SetLength(0) }
            $writer.Write([uint32]$i)
            $writer.Write([uint32]$frame.Length)
            $frame.WriteTo($output)
        } finally {$data.Dispose();$frame.Dispose()}
    }
    $writer.Flush()
} else {
    $data=[IO.MemoryStream]::new()
    try {
        $source.CopyTo($data)
        $data.Position=0
        Write-GalaxyPixels $data $output ($env:GALAXY_PREVIEW_MODE -eq 'vision')
    } finally {$data.Dispose()}
}
`;
export function toRGBA(bytes){
  // GDI+ 输出 BGRA。
  for(let i=0;i<224*224*4;i+=4){
    const b=bytes[i];bytes[i]=bytes[i+2];bytes[i+2]=b;
  }
}
export function windowsPixels(flag,input){
  const shell=join(process.env.SystemRoot||'','System32','WindowsPowerShell','v1.0','powershell.exe');
  if(process.platform!=='win32'||!process.env.SystemRoot||!existsSync(shell))return {};
  const batch=flag==='--batch';
  const r=spawnSync(shell,['-NoLogo','-NoProfile','-NonInteractive','-Command',code],{
    env:{...process.env,GALAXY_PREVIEW_MODE:flag.slice(2)},input,windowsHide:true,timeout:batch?45000:20000,
    maxBuffer:(batch?12:2)*1024*1024,stdio:['pipe','pipe','pipe']});
  if(flag==='--vision'&&r.status===0&&r.stdout?.length>=224*224*4)toRGBA(r.stdout);
  return r;
}
