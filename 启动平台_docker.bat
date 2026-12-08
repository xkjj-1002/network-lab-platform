@echo off
chcp 65001 >nul
setlocal EnableExtensions
cd /d "%~dp0"

where docker >nul 2>&1
if errorlevel 1 (
  echo 未找到 docker 命令，请先安装并启动 Docker Desktop。
  pause
  exit /b 1
)

docker info >nul 2>&1
if not errorlevel 1 goto docker_ready
echo 正在启动 Docker Desktop...
if exist "%ProgramFiles%\Docker\Docker\Docker Desktop.exe" start "" "%ProgramFiles%\Docker\Docker\Docker Desktop.exe"
:waitdocker
timeout /t 3 >nul
docker info >nul 2>&1
if errorlevel 1 goto waitdocker
:docker_ready

docker image inspect tiagopeixoto/graph-tool >nul 2>&1
if errorlevel 1 (
  echo 首次运行：正在拉取 graph-tool 镜像（约 1-2 GB，需要联网）...
  docker pull tiagopeixoto/graph-tool
  if errorlevel 1 (
    echo.
    echo 镜像拉取失败，请检查网络或 Docker 的代理设置。
    pause
    exit /b 1
  )
)

docker rm -f netlab >nul 2>&1
echo 正在启动平台容器...
docker run -d --name netlab -p 8600:8600 -v "%CD%:/work" -w /work --entrypoint sh tiagopeixoto/graph-tool -lc "python3 -m server --port 8600 --host 0.0.0.0"
if errorlevel 1 (
  echo 容器启动失败。
  pause
  exit /b 1
)

echo 等待平台就绪...
set RETRIES=0
:waitport
set /a RETRIES+=1
if %RETRIES% gtr 40 goto failed
timeout /t 2 >nul
powershell -NoProfile -Command "try{$c=New-Object Net.Sockets.TcpClient('127.0.0.1',8600);$c.Close();exit 0}catch{exit 1}" >nul 2>&1
if errorlevel 1 goto waitport

start "" http://127.0.0.1:8600
echo.
echo 已启动：http://127.0.0.1:8600
echo 停止平台请双击 停止平台_docker.bat
pause
exit /b 0

:failed
echo.
echo 启动超时，最近日志：
docker logs --tail 30 netlab
pause
exit /b 1
