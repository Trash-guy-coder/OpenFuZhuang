@echo off
setlocal DisableDelayedExpansion
set "NoDefaultCurrentDirectoryInExePath=1"
set "NODE_OPTIONS="
set "NODE_PATH="
set "NODE_DEBUG="
title openfuzhuang
chcp 65001 >nul
cd /d "%~dp0" 2>nul || goto denied
if exist "start-office.mjs" goto source
if not exist "app\start-office.mjs" goto incomplete
if not exist "app\runtime\node.exe" goto incomplete
if not exist "app\工作台.html" goto incomplete
cd /d "%~dp0app" 2>nul || goto denied
".\runtime\node.exe" "start-office.mjs"
goto done

:source
"%SystemRoot%\System32\where.exe" "$PATH:node.exe" >nul 2>&1 || goto neednode
node.exe -e "process.exit(Number(process.versions.node.split('.')[0])>=22?0:1)" >nul 2>&1 || goto oldnode
node.exe "start-office.mjs"
:done
if errorlevel 1 goto failed
exit /b 0

:incomplete
echo 请先将 openfuzhuang.zip 全部解压，再双击 openfuzhuang。
echo 请让 app 文件夹和 openfuzhuang.cmd 保存在一起。
set "OFZ_DIAG=MISSING_FILES"
goto diagnose

:denied
echo 无法进入启动目录。请在本人可读写的本机文件夹内解压后重试。
set "OFZ_DIAG=PERMISSION"
goto diagnose

:oldnode
echo Node.js 版本过低或无法运行。请安装 Node.js 22 或更新版本，或使用免安装版。
set "OFZ_DIAG=NODE_TOO_OLD"
goto diagnose

:neednode
echo 未找到 Node.js。这个开发包需要 Node.js 22。普通使用请下载免安装版，全部解压后双击 openfuzhuang。
echo https://github.com/Trash-guy-coder/OpenFuZhuang/releases/latest/download/openfuzhuang.zip
set "OFZ_DIAG=NODE_MISSING"

:diagnose
rem 启动程序或 Node 本身不可用时，仅写入时间和本脚本设置的固定分类。
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "$ErrorActionPreference='Stop'; foreach($d in @($env:TEMP,$env:USERPROFILE)){try{if($d -notmatch '^[A-Za-z]:[\\/]'){continue}; $p=[IO.Path]::Combine($d,'OpenFuZhuang-start-'+[guid]::NewGuid().ToString('N')+'.txt'); $f=[IO.File]::Open($p,'CreateNew','Write','None'); try{$b=[Text.Encoding]::UTF8.GetBytes('OpenFuZhuang UTC '+[DateTime]::UtcNow.ToString('o')+' '+$env:OFZ_DIAG); $f.Write($b,0,$b.Length)}finally{$f.Dispose()}; exit 0}catch{}}; exit 1" >nul 2>&1
if errorlevel 1 goto unwritten
echo 诊断文件仅存本机，请在系统临时目录或个人主目录中查找 OpenFuZhuang-start-*.txt。
goto failed

:unwritten
echo 未能保存本机诊断文件。诊断代码 %OFZ_DIAG%
:failed
pause
exit /b 1
