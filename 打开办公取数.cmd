@echo off
chcp 65001 >nul
setlocal
set "NoDefaultCurrentDirectoryInExePath=1"
where.exe "$PATH:node.exe" >nul 2>&1
if errorlevel 1 (
  echo 请先安装 Node.js 22，再重新打开。
  pause
  exit /b 1
)
node.exe "%~dp0办公取数.mjs" --open
if errorlevel 1 (
  pause
  exit /b 1
)
endlocal
