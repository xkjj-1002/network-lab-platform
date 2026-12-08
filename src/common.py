"""公共模块：读网络 + 通用图处理。只做数据，不含任何绘图。

    from common import load
    g = load("polblogs")                 # 读 data/raw/polblogs.gt.zst，缺失时联网
    g = load("polblogs", offline=True)   # 只读本地
"""

from __future__ import annotations

from pathlib import Path

import graph_tool.all as gt

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data" / "raw"

# 名称 -> (本地文件名, Netzschleuder 名称)
NETWORKS: dict[str, tuple[str, str]] = {
    "wikispeedia":            ("wikispeedia_links.gt.zst",          "wikispeedia/links"),
    "london_transport":       ("london_transport.gt.zst",           "london_transport"),
    "polblogs":               ("polblogs.gt.zst",                   "polblogs"),
    "crime":                  ("crime.gt.zst",                      "crime"),
    "email_enron":            ("email_enron.gt.zst",                "email_enron"),
    "air500":                 ("air500.gt.zst",                     "air500"),
    "celegans_metabolic":     ("celegans_metabolic.gt.zst",         "celegans_metabolic"),
    "netscience":             ("netscience.gt.zst",                 "netscience"),
    "email_eu_core_temporal": ("email_eu_core_temporal_all.gt.zst", "email_eu_core_temporal/all"),
    "dolphins":               ("dolphins.gt.zst",                   "dolphins"),
    "football":               ("football.gt.zst",                   "football"),
    "highschool":             ("highschool.gt.zst",                 "highschool"),
    "power":                  ("power.gt.zst",                      "power"),
    "sp_hospital":            ("sp_hospital.gt.zst",                "sp_hospital"),
}

# 运行时注册的图（本地导入/库导入），name -> Graph
_REGISTRY: dict[str, gt.Graph] = {}


def register(name: str, g: gt.Graph) -> None:
    """把导入的图登记到内存，之后 load(name) 可直接取到。"""
    _REGISTRY[name] = g


def unregister(name: str) -> None:
    _REGISTRY.pop(name, None)


def registered() -> dict[str, gt.Graph]:
    return dict(_REGISTRY)


_ALIAS = {
    "wikispeedia/links": "wikispeedia",
    "email_eu_core_temporal/all": "email_eu_core_temporal",
}


def load(name: str, *, offline: bool = False, verbose: bool = False) -> gt.Graph:
    """按名字读网络：先查运行时注册表（导入的网络），再找本地文件，最后联网。"""
    if name in _REGISTRY:
        return _REGISTRY[name]
    key = _ALIAS.get(name, name)
    fname, ns_name = NETWORKS.get(key, (f"{key}.gt.zst", key))
    path = RAW / fname

    if path.exists():
        g = gt.load_graph(str(path))
    elif offline:
        raise FileNotFoundError(f"找不到 {path}，先运行 python scripts/fetch_networks.py")
    else:
        g = gt.collection.ns[ns_name]

    if verbose:
        print(f"[load] {name}: {g.num_vertices()} 节点 / {g.num_edges()} 边")
    return g


def simple(g: gt.Graph, *, undirected: bool = False, lcc: bool = False) -> gt.Graph:
    """返回简单图：去自环、去平行边；按需无向化、取最大连通分量。不改原图。"""
    h = gt.Graph(g)
    if undirected and h.is_directed():
        # 先无向化再去重，否则 (a,b)/(b,a) 会被当成两条不同的边保留下来
        h = gt.Graph(gt.GraphView(h, directed=False))
    gt.remove_self_loops(h)
    gt.remove_parallel_edges(h)
    if lcc:
        h = gt.extract_largest_component(h, prune=True)
    return h
