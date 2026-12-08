"""实验二 5.1 核心计算：七个网络模型的生成。

ER / WS / BA / HK 用 graph-tool 内置；BBV / DHN / KOSKK 自写。
每个函数返回 gt.Graph；generate_all() 一次生成七个。
"""

from __future__ import annotations

import numpy as np
import graph_tool.all as gt


def erdos_renyi(n=2000, p=0.004, seed=42) -> gt.Graph:
    gt.seed_rng(seed)
    return gt.generate_erdos_renyi(n, p)


def watts_strogatz(n=2000, k=3, p=0.1, seed=42) -> gt.Graph:
    """k 是“每侧”邻居数，平均度 = 2k。"""
    gt.seed_rng(seed)
    return gt.generate_watts_strogatz(n, k, p)


def barabasi_albert(n=2000, m=3, seed=42) -> gt.Graph:
    """graph-tool 的 Price 模型在 c=0, gamma=1, directed=False 时即 BA。初始核 K_m。"""
    gt.seed_rng(seed)
    return gt.price_network(n, m=m, c=0.0, gamma=1.0, directed=False)


def holme_kim(n=1000, m=3, p_tri=0.5, seed=42) -> gt.Graph:
    """Holme–Kim：BA 增长 + 三角闭合。p_tri 越大聚集系数越高。"""
    gt.seed_rng(seed)
    return gt.generate_holme_kim(n, m, p_tri)


def bbv(n=1000, m=3, w0=1.0, delta=0.5, seed=42) -> gt.Graph:
    """加权 BA：按强度优先连接，每连一个点就把它所有边 +δ。"""
    rng = np.random.default_rng(seed)
    g = gt.Graph(directed=False)
    g.ep["weight"] = g.new_ep("double")
    w = g.ep["weight"]

    for _ in range(m):
        g.add_vertex()
    for i in range(m):
        for j in range(i + 1, m):
            w[g.add_edge(g.vertex(i), g.vertex(j))] = w0

    nbr = {v: set() for v in range(m)}
    for e in g.edges():
        a, b = int(e.source()), int(e.target())
        nbr[a].add(b)
        nbr[b].add(a)
    strength = np.array([len(nbr[v]) * w0 for v in range(m)], float)

    for v in range(m, n):
        targets = rng.choice(len(strength), size=m, replace=False,
                             p=strength / strength.sum())
        g.add_vertex()
        nbr[v] = set()
        strength = np.append(strength, 0.0)
        for t in targets:
            t = int(t)
            w[g.add_edge(g.vertex(v), g.vertex(t))] = w0
            nbr[v].add(t)
            nbr[t].add(v)
            for ee in g.vertex(t).out_edges():      # 局部强化（含刚加的边）
                w[ee] += delta
            strength[t] += w0 + delta * len(nbr[t])
            strength[v] += w0
    return g


def dhn(t=6) -> gt.Graph:
    """确定性层次网络：三角形起步，每轮对每条边保留并加一个新点连两端。"""
    g = gt.Graph(directed=False)
    for _ in range(3):
        g.add_vertex()
    for a, b in ((0, 1), (1, 2), (2, 0)):
        g.add_edge(g.vertex(a), g.vertex(b))
    for _ in range(t):
        new = []
        for e in list(g.edges()):
            u, v = int(e.source()), int(e.target())
            x = int(g.add_vertex())
            new += [(u, x), (x, v)]
        for a, b in new:
            g.add_edge(g.vertex(a), g.vertex(b))
    return g


def koskk(n=1000, m=3, p_tri=0.5, p_glob=0.05, p_del=0.002,
          w0=1.0, delta=0.1, steps=None, seed=42) -> gt.Graph:
    """三角闭合 + 局部强化的加权社会网络。初始为环，每点连后 m 个邻居。"""
    rng = np.random.default_rng(seed)
    steps = n if steps is None else steps

    g = gt.Graph(directed=False)
    g.ep["weight"] = g.new_ep("double")
    w = g.ep["weight"]
    for _ in range(n):
        g.add_vertex()
    nbr = [set() for _ in range(n)]

    def add(a, b):
        w[g.add_edge(g.vertex(a), g.vertex(b))] = w0
        nbr[a].add(b)
        nbr[b].add(a)

    for a in range(n):
        for k in range(1, m + 1):
            add(a, (a + k) % n)

    for _ in range(steps):
        v = int(rng.integers(n))
        r = rng.random()
        if r < p_tri:
            if not nbr[v]:
                continue
            u = int(rng.choice(tuple(nbr[v])))
            cand = [x for x in nbr[u] if x != v and x not in nbr[v]]
            if not cand:
                continue
            add(v, int(rng.choice(cand)))
            for x in (v, u):
                for e in g.vertex(x).out_edges():
                    w[e] += delta
        elif r < p_tri + p_glob:
            for _ in range(10):
                a, b = rng.integers(n, size=2)
                if a != b and b not in nbr[a]:
                    add(int(a), int(b))
                    break
        elif r < p_tri + p_glob + p_del:
            edges = list(g.edges())
            if edges:
                e = edges[int(rng.integers(len(edges)))]
                a, b = int(e.source()), int(e.target())
                nbr[a].discard(b)
                nbr[b].discard(a)
                g.remove_edge(e)
    return g


def generate_all(seed=42) -> dict[str, dict]:
    """生成七个模型，返回 {name: {'graph': g, 'params': {...}}}。"""
    specs = {
        "ER":    (erdos_renyi, dict(n=2000, p=0.004)),
        "WS":    (watts_strogatz, dict(n=2000, k=3, p=0.1)),
        "BA":    (barabasi_albert, dict(n=2000, m=3)),
        "HK":    (holme_kim, dict(n=2000, m=3, p_tri=0.5)),
        "BBV":   (bbv, dict(n=1000, m=3, w0=1.0, delta=0.5)),
        "DHN":   (dhn, dict(t=6)),
        "KOSKK": (koskk, dict(n=1000, m=3, p_tri=0.5, p_glob=0.05, p_del=0.002,
                              w0=1.0, delta=0.1)),
    }
    out = {}
    for name, (fn, kw) in specs.items():
        g = fn(seed=seed, **kw) if name != "DHN" else fn(**kw)
        out[name] = {"graph": g, "params": kw}
    return out
