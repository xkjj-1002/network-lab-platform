"""网络导入：Netzschleuder 库导入 + 本地文件导入。

导入后的图注册到 common._REGISTRY，并落盘到 data/imported/，服务重启后自动恢复。
"""

from __future__ import annotations

import csv
import hashlib
import io
import json
import re
from pathlib import Path

import numpy as np
import graph_tool.all as gt

import common

DIR = common.ROOT / "data" / "imported"
DIR.mkdir(parents=True, exist_ok=True)

MAX_BYTES = 25 * 1024 * 1024

# 实验一四个模块都支持；富者越富额外要求时间戳
BASE_MODULES = ["metrics", "dismantle", "linkpred", "community"]


def _slug(label: str) -> str:
    s = re.sub(r"[^0-9A-Za-z_]+", "_", label.strip())[:24].strip("_") or "net"
    return s.lower()


def _digest(label: str, g: gt.Graph) -> str:
    h = hashlib.md5(f"{label}:{g.num_vertices()}:{g.num_edges()}".encode()).hexdigest()[:8]
    return f"imp_{_slug(label)}_{h}"


def _summary(g: gt.Graph, label: str, source: str) -> dict:
    return {
        "id": None,
        "label": label,
        "source": source,
        "n": g.num_vertices(),
        "m": g.num_edges(),
        "directed": g.is_directed(),
        "has_time": "time" in g.ep,
        "modules": BASE_MODULES + (["rich"] if "time" in g.ep else []),
    }


def _persist(rec: dict) -> None:
    g = common.registered()[rec["id"]]
    g.save(str(DIR / f"{rec['id']}.gt"))
    (DIR / f"{rec['id']}.json").write_text(
        json.dumps(rec, ensure_ascii=False, indent=1), encoding="utf-8")


def register_graph(g: gt.Graph, label: str, source: str) -> dict:
    rec = _summary(g, label, source)
    rec["id"] = _digest(label, g)
    common.register(rec["id"], g)
    _persist(rec)
    return rec


def scan() -> list[dict]:
    """启动时恢复 data/imported 下已保存的导入网络。"""
    out = []
    for meta_path in sorted(DIR.glob("imp_*.json")):
        try:
            rec = json.loads(meta_path.read_text(encoding="utf-8"))
            gt_path = DIR / f"{rec['id']}.gt"
            if not gt_path.exists():
                continue
            g = gt.load_graph(str(gt_path))
            common.register(rec["id"], g)
            rec["n"], rec["m"] = g.num_vertices(), g.num_edges()
            rec["directed"], rec["has_time"] = g.is_directed(), "time" in g.ep
            out.append(rec)
        except Exception:
            continue
    return out


# ---------------------------------------------------------------------------
# 库导入
# ---------------------------------------------------------------------------
def import_library(name: str) -> dict:
    name = (name or "").strip()
    if not name:
        raise ValueError("请填写网络名")
    # 先看本地是否已有同名网络（内置网络可离线“从库导入”）
    try:
        g = common.load(name, offline=True)
        return register_graph(g, label=name, source="library-local")
    except FileNotFoundError:
        pass

    try:
        g = gt.collection.ns[name]
    except Exception as exc:
        raise RuntimeError(
            f"无法从 Netzschleuder 获取 “{name}”：{exc}。"
            "该功能需要联网；离线时可改用“本地文件”导入。") from exc
    return register_graph(g, label=name, source="library")


# ---------------------------------------------------------------------------
# 文件导入
# ---------------------------------------------------------------------------
GRAPH_SUFFIX = {".graphml", ".xml", ".gml", ".gt", ".gz", ".zst"}
EDGE_SUFFIX = {".csv", ".txt", ".tsv", ".edges", ".edgelist"}


def _from_edge_list(text: str, directed: bool) -> gt.Graph:
    lines = [ln.strip() for ln in text.splitlines() if ln.strip() and not ln.strip().startswith("#")]
    if not lines:
        raise ValueError("文件是空的")

    head = lines[0]
    delim = "," if "," in head else ("\t" if "\t" in head else None)
    rows = [ln.split(delim) if delim else ln.split() for ln in lines]

    start = 0
    try:
        float(rows[0][0]); float(rows[0][1])
    except (ValueError, IndexError):
        start = 1  # 第一行是表头

    g = gt.Graph(directed=directed)
    g.vp["name"] = g.new_vp("string")
    weight = None
    ids: dict[str, int] = {}

    def vertex(key: str) -> int:
        if key not in ids:
            ids[key] = int(g.add_vertex())
            g.vp["name"][g.vertex(ids[key])] = key
        return ids[key]

    for row in rows[start:]:
        if len(row) < 2:
            continue
        a, b = vertex(row[0].strip()), vertex(row[1].strip())
        if len(row) >= 3:
            try:
                w = float(row[2])
            except ValueError:
                w = 1.0
            if weight is None:
                weight = g.new_ep("double")
                g.ep["weight"] = weight
            weight[g.add_edge(g.vertex(a), g.vertex(b))] = w
        else:
            g.add_edge(g.vertex(a), g.vertex(b))
    if g.num_edges() == 0:
        raise ValueError("没有解析出任何边，请检查文件格式")
    return g


def import_file(filename: str, content: bytes, directed: bool = False) -> dict:
    if len(content) > MAX_BYTES:
        raise ValueError("文件超过 25 MB 限制")
    if not content:
        raise ValueError("文件是空的")

    suffix = Path(filename).suffix.lower()
    label = Path(filename).stem

    if suffix in GRAPH_SUFFIX:
        tmp = DIR / f".upload{suffix}"
        tmp.write_bytes(content)
        try:
            g = gt.load_graph(str(tmp))
        finally:
            tmp.unlink(missing_ok=True)
    elif suffix in EDGE_SUFFIX:
        text = content.decode("utf-8-sig", errors="replace")
        g = _from_edge_list(text, directed)
    else:
        # 未知后缀：先按 graph-tool 格式试，再按边表试
        tmp = DIR / ".upload.bin"
        tmp.write_bytes(content)
        try:
            g = gt.load_graph(str(tmp))
        except Exception:
            text = content.decode("utf-8-sig", errors="replace")
            g = _from_edge_list(text, directed)
        finally:
            tmp.unlink(missing_ok=True)

    return register_graph(g, label=label, source="file")
