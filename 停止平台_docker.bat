@echo off
chcp 65001 >nul
docker stop netlab >nul 2>&1
docker rm -f netlab >nul 2>&1
echo 平台已停止。
timeout /t 2 >nul
