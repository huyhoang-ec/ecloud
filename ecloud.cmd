@echo off
rem The only file to open. The first run installs what is missing and puts a shortcut on the Desktop.
chcp 65001 >nul
title ecloud
cd /d "%~dp0"

call :node && goto ready
set "PATH=%ProgramFiles%\nodejs;%PATH%"
call :node && goto ready
rem Before Node.js is there, the language cannot be chosen yet, so these lines come in both.
echo ecloud needs Node.js 24.3 or newer (free, https://nodejs.org).
echo ecloud can Node.js 24.3 tro len (mien phi).
choice /c YN /m "Install it with winget now / Cai bang winget ngay bay gio"
if errorlevel 2 goto stop
winget install --id OpenJS.NodeJS.LTS -e --source winget
call :node && goto ready
echo.
echo Node.js 24.3 is still missing. Install it from https://nodejs.org, then open this file again.
echo Chua co Node.js 24.3. Hay cai tu https://nodejs.org roi mo lai file nay.
goto stop

:ready
if exist node_modules\@mtcute\node goto run
echo Downloading libraries, first run only / Dang tai thu vien, chi lan dau moi can...
call npm ci --omit=dev --no-fund --no-audit --no-update-notifier --loglevel=error
if errorlevel 1 (
  echo Could not download the libraries. Check your connection, then open this file again.
  echo Tai thu vien khong thanh cong. Hay kiem tra mang roi mo lai file nay.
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
