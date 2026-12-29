@echo off
chcp 65001 >nul
title ecloud
cd /d "%~dp0"
where node >nul 2>nul || (echo Can cai Node.js 24 tro len: https://nodejs.org & pause & exit /b 1)
node setup.mjs && call npm start --silent
pause
