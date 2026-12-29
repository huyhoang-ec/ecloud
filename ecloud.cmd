@echo off
rem The only file to open. The first run installs what is missing and puts a shortcut on the Desktop.
chcp 65001 >nul
title ecloud
cd /d "%~dp0"

call :node && goto ready
set "PATH=%ProgramFiles%\nodejs;%PATH%"
call :node && goto ready
echo ecloud needs Node.js 24.3 or newer (free, https://nodejs.org).
choice /c YN /m "Install Node.js with winget now"
if errorlevel 2 goto stop
winget install --id OpenJS.NodeJS.LTS -e --source winget
call :node && goto ready
echo.
echo Node.js 24.3 is still missing. Install it from https://nodejs.org, then open this file again.
goto stop

:ready
if exist node_modules\@mtcute\node goto run
echo Downloading libraries, first run only...
call npm ci --omit=dev --no-fund --no-audit --no-update-notifier --loglevel=error
if errorlevel 1 (
  echo Could not download the libraries. Check your connection, then open this file again.
  goto stop
)
powershell -NoProfile -ExecutionPolicy Bypass -File create-shortcut.ps1

:run
node src/main.ts

:stop
pause
exit /b

:node
node -e "const [a, b] = process.versions.node.split('.').map(Number); process.exit(a > 24 || (a === 24 && b >= 3) ? 0 : 1)" >nul 2>nul
exit /b
