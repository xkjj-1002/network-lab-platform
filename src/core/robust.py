"""实验二 5.3 核心计算：随机失效 / 蓄意攻击 / 迭代攻击下的 S(p)。

三种攻击都作用在同一张无向简单图的 LCC 上。
"""

from __future__ import annotations

import numpy as np
import scipy.sparse as sp
import graph_tool.all as gt

from common import simple


def prepare(g: gt.Graph) -> gt.Graph:
    h = gt.Graph(g)
    if h.is_directed():
        h = gt.Graph(gt.GraphView(h, directed=False))
    h = simple(h, lcc=True)
    return h


def curve(g, order, max_p=0.5) -> dict:
    size, _ = gt.vertex_percolation(g, np.asarray(order)[::-1])
    S = np.asarray(size, float)[::-1] / g.num_vertices()
    n = int(round(max_p * len(S)))
    n = max(n, 2)
    return {"p": np.linspace(0, max_p, n), "S": S[:n]}


def random_failure(g, runs=20, max_p=0.5, seed=42) -> dict:
    n = g.num_vertices()
    cs = [curve(g, np.random.default_rng(seed + i).permutation(n), max_p) for i in range(runs)]
    S = np.array([c["S"] for c in cs])
    return {"p": cs[0]["p"], "S": S.mean(0), "S_std": S.std(0)}


def targeted(g, max_p=0.5) -> dict:
    return curve(g, np.argsort(-g.degree_property_map("total").a), max_p)


def iterative(g, max_p=0.5) -> dict:
    """每删一个点，更新邻居度数，再删当前度最大的点。"""
    n = g.num_vertices()
    e = g.get_edges()
    rows, cols = e[:, 0], e[:, 1]
    adj = [[] for _ in range(n)]
    for a, b in zip(rows, cols):
        adj[a].append(b)
        adj[b].append(a)
    deg = np.array([len(x) for x in adj])
    alive = np.ones(n, bool)
    steps = max(2, int(round(max_p * n)))

    S = [1.0]
    for _ in range(steps):
        v = int(np.argmax(np.where(alive, deg, -1)))
        alive[v] = False
        for u in adj[v]:
            if alive[u]:
                deg[u] -= 1
        deg[v] = -1
        m = alive[rows] & alive[cols]
        A = sp.coo_matrix((np.ones(m.sum()), (rows[m], cols[m])), shape=(n, n))
        S.append(np.bincount(sp.csgraph.connected_components(A, directed=False)[1]).max() / n)
    return {"p": np.linspace(0, max_p, len(S)), "S": np.asarray(S)}


def _at(c: dict, q: float, n: int) -> float:
    """曲线按 max_p 截断过，q 要按总点数 n 换算成下标。"""
    return float(c["S"][min(int(q * n), len(c["S"]) - 1)])


def run(models: dict, *, random_runs=20, max_p=0.5) -> dict:
    out = {}
    for name, v in models.items():
        g = prepare(v["graph"])
        r = random_failure(g, runs=random_runs, max_p=max_p)
        t = targeted(g, max_p)
        it = iterative(g, max_p)
        out[name] = {
            "random": {**r, "S10": _at(r, 0.10, g.num_vertices()), "S20": _at(r, 0.20, g.num_vertices()), "S30": _at(r, 0.30, g.num_vertices())},
            "targeted": {**t, "S10": _at(t, 0.10, g.num_vertices()), "S20": _at(t, 0.20, g.num_vertices()), "S30": _at(t, 0.30, g.num_vertices())},
            "iterative": {**it, "S10": _at(it, 0.10, g.num_vertices()), "S20": _at(it, 0.20, g.num_vertices()), "S30": _at(it, 0.30, g.num_vertices())},
        }
    return out
