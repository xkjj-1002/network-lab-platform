#!/usr/bin/env bash
# 双击启动可视化平台（macOS）。需要带 graph-tool 的 Python。
cd "$(dirname "$0")" || exit 1
for p in "${PY:-}" /opt/anaconda3/envs/gt/bin/python /opt/anaconda3/envs/network-studio/bin/python python3; do
  [ -n "$p" ] || continue
  if "$p" -c "import graph_tool" >/dev/null 2>&1; then
    exec "$p" -m server --open
  fi
done
echo "没有找到带 graph-tool 的 Python。先 conda activate gt，再运行 python -m server"
read -r _
