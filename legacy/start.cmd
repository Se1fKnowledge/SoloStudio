@echo off
chcp 65001 >nul
title SoloStudio
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Не найден Node.js. Установите его с https://nodejs.org и запустите снова.
  pause
  exit /b 1
)

rem Открыть браузер после старта. Чтобы не открывался: set SOLOSTUDIO_OPEN=0
if not defined SOLOSTUDIO_OPEN set SOLOSTUDIO_OPEN=1

node src\server.js
pause
