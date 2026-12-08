"""实验二 5.2 核心计算：度分布、聚集系数、平均路径、小世界 σ、同配系数。"""

from __future__ import annotations

import numpy as np
import graph_tool.all as gt


def lcc(g: gt.Graph) -> gt.Graph:
    h = gt.Graph(g)
    if h.is_directed():
        h = gt.Graph(gt.GraphView(h, directed=False))
    return gt.extract_largest_component(h, prune=True)


def measure(g: gt.Graph) -> dict:
    n, m = g.num_vertices(), g.num_edges()
    h = lcc(g)
    hist, _ = gt.vertex_hist(h, "total")
    assort, _ = gt.assortativity(h, "total")
    return {
        "n": n,
        "m": m,
        "lcc_n": h.num_vertices(),
        "avg_degree": 2 * m / n,
        "clustering": float(gt.global_clustering(h)[0]),
        "avg_path": float(gt.average_shortest_path_length(h)),
        "assortativity": float(assort),
        "degree_hist": {"k": np.arange(len(hist)), "count": np.asarray(hist)},
    }


def small_world(g: gt.Graph, *, seed=123) -> dict:
    """与同 N、同边数的 ER 基线比：σ = (C/C_rand)/(L/L_rand)。"""
    h = lcc(g)
    n, m = h.num_vertices(), h.num_edges()
    p = 2 * m / (n * (n - 1))
    gt.seed_rng(seed)
    r = lcc(gt.generate_erdos_renyi(n, p))

    C, L = float(gt.global_clustering(h)[0]), float(gt.average_shortest_path_length(h))
    C0, L0 = float(gt.global_clustering(r)[0]), float(gt.average_shortest_path_length(r))
    assort_rand, _ = gt.assortativity(r, "total")
    return {
        "C": C, "L": L, "C_rand": C0, "L_rand": L0,
        "C_ratio": C / C0, "L_ratio": L / L0,
        "sigma": (C / C0) / (L / L0),
        "assortativity_rand": float(assort_rand),
    }


def run(models: dict, *, seed=123) -> dict:
    return {name: {**measure(v["graph"]), **small_world(v["graph"], seed=seed)}
            for name, v in models.items()}
