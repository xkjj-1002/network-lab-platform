#!/usr/bin/env bash
# 停止本机 8600 端口上的网络实验平台（macOS / Linux 通用）。
set -u
cd "$(dirname "$0")" || exit 1
PORT="${PORT:-8600}"

find_pids() {
  if command -v lsof >/dev/null 2>&1; then
    lsof -tiTCP:"$PORT" -sTCP:LISTEN 2>/dev/null
  elif command -v ss >/dev/null 2>&1; then
    ss -ltnp "sport = :$PORT" 2>/dev/null | grep -o 'pid=[0-9]*' | cut -d= -f2 | sort -u
  elif command -v fuser >/dev/null 2>&1; then
    fuser -n tcp "$PORT" 2>/dev/null | tr ' ' '\n' | grep -E '^[0-9]+$' | sort -u
  fi
}


close_tabs() {
  [ "$(uname -s)" = "Darwin" ] || return 0
  command -v osascript >/dev/null 2>&1 || return 0
  osascript >/dev/null 2>&1 <<'APPLESCRIPT'
if application "Google Chrome" is running then
  tell application "Google Chrome"
    repeat with w in windows
      set n to count of tabs of w
      repeat with i from n to 1 by -1
        set u to URL of tab i of w
        if u contains "127.0.0.1:8600" or u contains "localhost:8600" then close tab i of w
      end repeat
    end repeat
  end tell
end if
if application "Safari" is running then
  tell application "Safari"
    repeat with w in windows
      set n to count of tabs of w
      repeat with i from n to 1 by -1
        set u to URL of tab i of w
        if u contains "127.0.0.1:8600" or u contains "localhost:8600" then close tab i of w
      end repeat
    end repeat
  end tell
end if
if application "Microsoft Edge" is running then
  tell application "Microsoft Edge"
    repeat with w in windows
      set n to count of tabs of w
      repeat with i from n to 1 by -1
        set u to URL of tab i of w
        if u contains "127.0.0.1:8600" or u contains "localhost:8600" then close tab i of w
      end repeat
    end repeat
  end tell
end if
APPLESCRIPT
}

pids="$(find_pids)"
if [ -z "$pids" ]; then
  echo "没有发现占用 $PORT 端口的进程，平台可能已经停止。"
  close_tabs
  exit 0
fi

stopped=0
for pid in $pids; do
  cmd="$(ps -p "$pid" -o command= 2>/dev/null || true)"
  if [ -z "$cmd" ] && [ -r "/proc/$pid/cmdline" ]; then
    cmd="$(tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null || true)"
  fi
  if [ -z "$cmd" ]; then
    # 某些受限环境里 ps 不可用：用 lsof 的进程名兜底
    name="$(lsof -p "$pid" 2>/dev/null | awk 'NR==2{print $1}')"
    case "$name" in
      python*|Python*) cmd="python -m server" ;;
    esac
  fi
  case "$cmd" in
    *"-m server"*|*"server/main.py"*|*"server.py"*)
      echo "停止平台：PID $pid"
      kill "$pid" 2>/dev/null || true
      stopped=1
      ;;
    *)
      echo "端口 $PORT 被其他程序占用，未执行停止："
      echo "  PID $pid  $cmd"
      echo "请确认后再手动处理。"
      exit 1
      ;;
  esac
done

if [ "$stopped" -eq 0 ]; then
  exit 1
fi

for _ in $(seq 1 10); do
  sleep 0.5
  if [ -z "$(find_pids)" ]; then
    echo "平台已停止。"
    close_tabs
    exit 0
  fi
done

for pid in $(find_pids); do
  cmd="$(ps -p "$pid" -o command= 2>/dev/null || true)"
  if [ -z "$cmd" ] && [ -r "/proc/$pid/cmdline" ]; then
    cmd="$(tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null || true)"
  fi
  if [ -z "$cmd" ]; then
    # 某些受限环境里 ps 不可用：用 lsof 的进程名兜底
    name="$(lsof -p "$pid" 2>/dev/null | awk 'NR==2{print $1}')"
    case "$name" in
      python*|Python*) cmd="python -m server" ;;
    esac
  fi
  case "$cmd" in
    *"-m server"*|*"server/main.py"*|*"server.py"*)
      echo "进程未退出，强制结束 PID $pid"
      kill -9 "$pid" 2>/dev/null || true
      ;;
  esac
done
sleep 0.5
if [ -z "$(find_pids)" ]; then
  echo "平台已停止。"
  close_tabs
else
  echo "停止失败，请查看端口 $PORT 的占用情况。"
  exit 1
fi
