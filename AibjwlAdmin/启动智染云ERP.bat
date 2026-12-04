@echo off
chcp 65001 >nul
title 智染云 ERP 服务端
cd /d "%~dp0"
set "NODE_EXE=d:\Aibjwlicefactory1\tools\node-v20.18.0-win-x64\node.exe"
if not exist "%NODE_EXE%" set "NODE_EXE=node"

rem 端口已在监听 = 服务已在运行，直接打开页面
netstat -ano | findstr /c::3100 | findstr /i "LISTENING" >nul && (
  echo [OK] 服务已在运行，直接打开管理后台...
  start "" http://127.0.0.1:3100/admin.html
  timeout /t 2 /nobreak >nul
  exit /b 0
)

rem ZLM 视频流服务（如已部署则一并启动）
if exist "bin\zlm\MediaServer.exe" (
  tasklist /fi "imagename eq MediaServer.exe" 2>nul | findstr /i "MediaServer" >nul || (
    echo [启动] ZLM 视频流服务...
    start "ZLMediaKit" /min "bin\zlm\MediaServer.exe"
  )
)

rem 3 秒后自动打开管理后台（等服务就绪）
start "" /min powershell -nop -c "Start-Sleep 3; Start-Process 'http://127.0.0.1:3100/admin.html'"

echo ============================================
echo   智染云 ERP 服务端  启动中...
echo   管理后台  http://127.0.0.1:3100/admin.html
echo   ERP 端    http://127.0.0.1:3100/erp.html
echo   视频监控  http://127.0.0.1:3100/monitor.html
echo   关闭本窗口 = 停止服务
echo ============================================
"%NODE_EXE%" server.js
echo.
echo [!] 服务已退出（正常停止或出错），按任意键关闭
pause >nul
