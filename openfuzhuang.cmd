@echo off
setlocal DisableDelayedExpansion
set "NoDefaultCurrentDirectoryInExePath=1"
set "NODE_OPTIONS="
set "NODE_PATH="
set "NODE_DEBUG="
title openfuzhuang
chcp 65001 >nul
cd /d "%~dp0" || goto incomplete
if exist "start-office.mjs" goto source
if not exist "app\start-office.mjs" goto incomplete
if not exist "app\runtime\node.exe" goto incomplete
if not exist "app\工作台.html" goto incomplete
cd /d "%~dp0app" || goto incomplete
".\runtime\node.exe" "start-office.mjs"
goto done

:source
"%SystemRoot%\System32\where.exe" "$PATH:node.exe" >nul 2>&1 || goto neednode
node.exe -e "process.exit(Number(process.versions.node.split('.')[0])>=22?0:1)" >nul 2>&1 || goto neednode
node.exe "start-office.mjs"
:done
if errorlevel 1 goto failed
exit /b 0

:incomplete
echo 请先将 openfuzhuang.zip 全部解压，再双击 openfuzhuang。
echo 请让 app 文件夹和 openfuzhuang.cmd 保存在一起。
goto failed

:neednode
echo 这个开发包需要 Node.js 22。普通使用请下载免安装版，全部解压后双击 openfuzhuang。
echo https://github.com/Trash-guy-coder/OpenFuZhuang/releases/latest/download/openfuzhuang.zip
:failed
pause
exit /b 1
