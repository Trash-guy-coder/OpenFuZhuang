@echo off
setlocal DisableDelayedExpansion
set "NoDefaultCurrentDirectoryInExePath=1"
set "NODE_OPTIONS="
set "NODE_PATH="
set "NODE_DEBUG="
title OpenFuZhuang JST OAuth
cd /d "%~dp0.." || exit /b 1
where.exe "$PATH:node.exe" >nul 2>&1
if errorlevel 1 (
  echo OpenFuZhuang requires Node.js 22.
  pause
  exit /b 1
)
node.exe "%~n0.mjs" --interactive
if errorlevel 1 (
  pause
  exit /b 1
)
endlocal
