@echo off
chcp 65001 >nul
title ecloud
cd /d "%~dp0"
where node >nul 2>nul || (echo Can cai Node.js 24 tro len: https://nodejs.org & pause & exit /b 1)
if not exist node_modules\@mtcute\node call npm ci --omit=dev --no-fund --no-audit
node --env-file-if-exists=.env src/main.ts
pause
