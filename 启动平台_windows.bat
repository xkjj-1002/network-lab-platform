@echo off
chcp 65001 >nul
setlocal
echo 正在通过 WSL2 启动网络实验平台...
wsl.exe -e bash -ic "cd \"$(wslpath '%~dp0')\" && conda run -n gt python -m server --port 8600"
if errorlevel 1 (
  echo.
  echo 启动失败：需要 WSL2 + Ubuntu，并在其中创建名为 gt 的 conda 环境。
  echo 详见 README 的「Windows 启动」一节。
  pause
)
