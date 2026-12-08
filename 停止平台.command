#!/usr/bin/env bash
# macOS 双击停止平台；按回车后关闭当前 Terminal 窗口。
cd "$(dirname "$0")" || exit 1
./停止平台.sh
status=$?
echo
read -r -p "按回车关闭窗口..." _

# Terminal 默认可能保留“进程已完成”的窗口；等 shell 退出后再显式关闭本窗口。
if command -v osascript >/dev/null 2>&1; then
  (
    sleep 0.6
    osascript -e 'tell application "Terminal" to close (every window whose name contains "停止平台.command")'
  ) >/dev/null 2>&1 &
fi
exit "$status"
