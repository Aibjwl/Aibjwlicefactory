@echo off
chcp 65001 >nul
title 停止智染云 ERP 服务端
set found=0
for /f "tokens=5" %%a in ('netstat -ano ^| findstr /c::3100 ^| findstr /i "LISTENING"') do (
  taskkill /f /pid %%a >nul 2>&1 && set found=1
)
if "%found%"=="1" (
  echo [OK] 智染云 ERP 服务端已停止
) else (
  echo [i] 服务当前未在运行
)
pause
