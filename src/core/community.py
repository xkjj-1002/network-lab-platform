"""实验一 4.4 核心计算：社团划分（度校正 SBM）+ 稳定性。

对 netscience（先取 LCC）和 email_enron 跑 SBM，5 个种子，返回 B、Q、NMI。
注意：大图上 graph-tool 的 OpenMP 会让结果随线程调度漂移；调用方先执行
gt.openmp_set_num_threads(1) 才能保证同种子可复现。
"""

from __future__ import annotations

import numpy as np
import graph_tool.all as gt

from common import load, simple


def prepare(name: str) -> tuple[gt.Graph, dict]:
    g0 = load(name)
    n0 = g0.num_vertices()
    g = simple(g0, undirected=True, lcc=True)
    return g, {"network": name, "n0": n0, "n": g.num_vertices(), "m": g.num_edges(),
               "coverage": g.num_vertices() / n0}


def dense(labels: np.ndarray):
    """SBM 的块标签可能是稀疏整数，重排成 0..B-1。"""
    uniq, inv = np.unique(labels, return_inverse=True)
    return inv.astype(int), len(uniq)


def detect(g: gt.Graph, seed: int = 1, *, deg_corr: bool = True) -> dict:
    gt.seed_rng(seed)          # 注意 seed=0 表示系统熵源，不可复现
    st = gt.minimize_blockmodel_dl(g, state_args=dict(deg_corr=deg_corr))
    labels, B = dense(np.array(st.get_blocks().a))
    Q = float(gt.modularity(g, g.new_vertex_property("int", labels)))
    return {"seed": seed, "labels": labels, "B": B, "Q": Q,
            "description_length": float(st.entropy())}


def nmi(labels_a: np.ndarray, labels_b: np.ndarray, g: gt.Graph) -> float:
    pa = g.new_vertex_property("int", labels_a)
    pb = g.new_vertex_property("int", labels_b)
    return float(gt.partition_overlap(pa, pb))


def run(name: str, *, seeds=(1, 2, 3, 4, 5)) -> dict:
    g, meta = prepare(name)
    runs = [detect(g, s) for s in seeds]

    nmis = [nmi(runs[i]["labels"], runs[j]["labels"], g)
            for i in range(len(runs)) for j in range(i + 1, len(runs))]

    return {
        "meta": meta,
        "runs": [{k: r[k] for k in ("seed", "B", "Q", "description_length")} for r in runs],
        "labels_first": runs[0]["labels"],
        "stability": {
            "nmi_mean": float(np.mean(nmis)) if nmis else 1.0,
            "nmi_min": float(np.min(nmis)) if nmis else 1.0,
        },
        "B_range": [min(r["B"] for r in runs), max(r["B"] for r in runs)],
        "Q_range": [min(r["Q"] for r in runs), max(r["Q"] for r in runs)],
    }
