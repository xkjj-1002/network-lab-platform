"""实验一 4.2 核心计算：网络瓦解曲线 S(p)。

四种删除顺序：随机 / 初始度 / 初始介数 / 核数。只返回数据，不画图。
"""

from __future__ import annotations

import numpy as np
import graph_tool.all as gt

from common import load, simple

PIVOT_MIN_N = 5000
PIVOTS = 200


def prepare(name: str) -> tuple[gt.Graph, dict]:
    """无向化 + 去自环 + 去平行边 + 取 LCC，返回 (图, 元信息)。"""
    g0 = load(name)
    n0 = g0.num_vertices()
    g = simple(g0, undirected=True, lcc=True)
    meta = {"network": name, "n0": n0, "m0": g0.num_edges(),
            "n": g.num_vertices(), "m": g.num_edges(),
            "coverage": g.num_vertices() / n0}
    return g, meta


def order_random(g, seed=0):
    return np.random.default_rng(seed).permutation(g.num_vertices())


def order_degree(g):
    return np.argsort(-g.degree_property_map("total").a)


def order_kcore(g):
    """优先删高 k-core 层节点；同核数内按度降序，避免平局随机。"""
    core = gt.kcore_decomposition(g)
    deg = g.degree_property_map("total").a
    return np.lexsort((-deg, -core.a))


def order_betweenness(g, pivots=None, seed=0):
    kw = {}
    if pivots:
        kw["pivots"] = np.random.default_rng(seed).choice(g.num_vertices(), pivots, replace=False)
    bv, _ = gt.betweenness(g, norm=True, **kw)
    return np.argsort(-bv.a)


def curve(g, order, max_p=1.0) -> dict:
    """S[k] = 删掉前 k 个点后的 LCC 占比，S[0]=1。"""
    size, _ = gt.vertex_percolation(g, np.asarray(order)[::-1])
    S = np.asarray(size, dtype=float)[::-1] / g.num_vertices()
    keep = max(2, int(round(max_p * len(S))))
    p = np.linspace(0, max_p, keep)
    return {"p": p, "S": S[:keep]}


def _summary(c: dict) -> dict:
    p, S = c["p"], c["S"]
    trapz = getattr(np, "trapezoid", None) or np.trapz
    pmax = float(p[-1])
    i50 = np.flatnonzero(S < 0.5)
    i10 = np.flatnonzero(S < 0.1)

    def at(q):
        return float(S[min(int(round(q / pmax * (len(S) - 1))), len(S) - 1)])

    return {
        "auc": float(trapz(S, p)),
        "p50": float(p[i50[0]]) if i50.size else pmax,
        "p90": float(p[i10[0]]) if i10.size else pmax,
        "S05": at(0.05), "S10": at(0.10), "S20": at(0.20),
    }


def run(name: str, *, random_runs=30, max_p=1.0) -> dict:
    g, meta = prepare(name)
    n = g.num_vertices()

    rand = [curve(g, order_random(g, s), max_p) for s in range(random_runs)]
    p = rand[0]["p"]
    S = np.array([c["S"] for c in rand])
    random_curve = {"p": p, "S": S.mean(0), "S_std": S.std(0)}

    if n > PIVOT_MIN_N:
        ob = order_betweenness(g, pivots=PIVOTS, seed=7)
        btw_note = f"{PIVOTS} pivots 近似"
    else:
        ob = order_betweenness(g)
        btw_note = "精确"

    out = {
        "meta": meta,
        "random": random_curve,
        "degree": curve(g, order_degree(g), max_p),
        "betweenness": curve(g, ob, max_p),
        "kcore": curve(g, order_kcore(g), max_p),
        "betweenness_note": btw_note,
    }
    out["summary"] = {
        "random": _summary(random_curve),
        "degree": _summary(out["degree"]),
        "betweenness": _summary(out["betweenness"]),
        "kcore": _summary(out["kcore"]),
    }
    return out
