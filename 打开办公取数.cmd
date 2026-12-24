@echo off
setlocal DisableDelayedExpansion
set "NoDefaultCurrentDirectoryInExePath=1"
set "NODE_OPTIONS="
set "NODE_PATH="
set "NODE_DEBUG="
title OpenFuZhuang
cd /d "%~dp0"
where.exe "$PATH:node.exe" >nul 2>&1
if errorlevel 1 (
  echo OpenFuZhuang requires Node.js 22.
  pause
  exit /b 1
)
node.exe start-office.mjs
if errorlevel 1 (
  pause
  exit /b 1
)
endlocal
