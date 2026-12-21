@echo off
setlocal
where.exe node.exe >nul 2>nul
if errorlevel 1 (
  echo Please install Node.js 22 or later, or use index.html for the offline checklist.
  pause
  exit /b 1
)
node.exe "%~dp0choose.mjs"
set "result=%errorlevel%"
pause
exit /b %result%
