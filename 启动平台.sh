#!/usr/bin/env bash
# Linux / macOS 通用启动脚本：优先用 conda 的 gt 环境，其次找带 graph-tool 的 Python。
set -u
cd "$(dirname "$0")" || exit 1

if command -v conda >/dev/null 2>&1 && conda env list 2>/dev/null | awk '{print $1}' | grep -qx gt; then
  exec conda run --no-capture-output -n gt python -m server --port 8600 --open
fi

for p in "${PY:-}" "$CONDA_PREFIX/bin/python" python3 python; do
  [ -n "$p" ] || continue
  command -v "$p" >/dev/null 2>&1 || continue
  if "$p" -c "import graph_tool" >/dev/null 2>&1; then
    exec "$p" -m server --port 8600 --open
  fi
done

echo "没有找到带 graph-tool 的 Python。"
echo "先建环境：mamba env create -f environment.yml && conda activate gt"
echo "再启动：python -m server --port 8600"
read -r _
