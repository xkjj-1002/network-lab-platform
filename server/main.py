"""可视化平台服务器（标准库，无额外依赖）。

启动：
    /opt/anaconda3/envs/network-studio/bin/python -m server
    # 或 conda activate gt && python -m server

默认 http://127.0.0.1:8600
"""

from __future__ import annotations

import argparse
import json
import mimetypes
import os
import tempfile
import traceback
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Timer
from urllib.parse import urlparse

# graph-tool 会间接 import matplotlib；固定缓存目录，避免每次启动重建字体缓存
os.environ.setdefault("MPLCONFIGDIR", os.path.join(tempfile.gettempdir(), "mpl-dsh"))

from . import api

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"


class Handler(BaseHTTPRequestHandler):
    server_version = "NetLab/1.0"

    def log_message(self, fmt, *args):
        pass  # 静音访问日志

    # -- 静态文件 -----------------------------------------------------------
    def _send_file(self, path: Path):
        if not path.is_file() or not path.is_relative_to(WEB):
            self.send_error(404)
            return
        data = path.read_bytes()
        ctype = mimetypes.guess_type(str(path))[0] or "application/octet-stream"
        if path.suffix == ".js":
            ctype = "application/javascript; charset=utf-8"
        elif path.suffix == ".css":
            ctype = "text/css; charset=utf-8"
        elif path.suffix == ".html":
            ctype = "text/html; charset=utf-8"
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        route = urlparse(self.path).path
        if route in ("/", "/index.html"):
            self._send_file(WEB / "index.html")
            return
        if route == "/api/meta":
            self._json(api.meta())
            return
        self._send_file(WEB / route.lstrip("/"))

    # -- API ---------------------------------------------------------------
    def do_POST(self):
        route = urlparse(self.path).path
        if route not in ("/api/run", "/api/import"):
            self.send_error(404)
            return
        try:
            length = int(self.headers.get("Content-Length", 0))
            payload = json.loads(self.rfile.read(length) or b"{}")
            if route == "/api/import":
                self._json(api.import_network(payload))
            else:
                self._json(api.run(payload))
        except Exception as exc:
            traceback.print_exc()
            self._json({"error": str(exc)}, status=500)

    def _json(self, obj, status=200):
        data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8600)
    parser.add_argument("--host", default="127.0.0.1", help="监听地址；Docker/局域网用 0.0.0.0")
    parser.add_argument("--open", action="store_true")
    args = parser.parse_args()

    url = f"http://127.0.0.1:{args.port}"
    print(f"[server] {url}", flush=True)
    if args.open:
        Timer(1.0, webbrowser.open, args=(url,)).start()
    ThreadingHTTPServer((args.host, args.port), Handler).serve_forever()


if __name__ == "__main__":
    main()
