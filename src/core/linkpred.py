"""实验一 4.3 核心计算：链路预测（CN / Jaccard / Adamic–Adar）。

隐藏 10% 边作正例，从原图非边中抽等量负例，5 个种子，算 AUC 与 AP。
只返回数据，不画图。
"""

from __future__ import annotations

import numpy as np

from common import load, simple

ALGS = ("CN", "Jaccard", "AA")


def simple_undirected(name: str):
    g = simple(load(name), undirected=True)
    n = g.num_vertices()
    e = g.get_edges()
    rows = np.minimum(e[:, 0], e[:, 1])
    cols = np.maximum(e[:, 0], e[:, 1])
    keep = rows != cols
    return n, rows[keep], cols[keep]


def adjacency(n, rows, cols) -> np.ndarray:
    a = np.zeros((n, n), dtype=float)
    a[rows, cols] = 1.0
    a[cols, rows] = 1.0
    return a


def score_matrices(a: np.ndarray) -> dict[str, np.ndarray]:
    deg = a.sum(1)
    cn = a @ a
    with np.errstate(divide="ignore", invalid="ignore"):
        jac = np.where(cn > 0, cn / (deg[:, None] + deg[None, :] - cn), 0.0)
        w = np.where(deg >= 2, 1.0 / np.log(np.maximum(deg, 2)), 0.0)  # log(1)=0 的坑
        aa = (a * w[None, :]) @ a
    return {"CN": cn, "Jaccard": jac, "AA": aa}


def auc(pos: np.ndarray, neg: np.ndarray) -> float:
    ranks = np.concatenate([pos, neg]).argsort().argsort() + 1
    n1, n2 = len(pos), len(neg)
    return float((ranks[:n1].sum() - n1 * (n1 + 1) / 2) / (n1 * n2))


def average_precision(pos: np.ndarray, neg: np.ndarray) -> float:
    y = np.r_[np.ones(len(pos)), np.zeros(len(neg))]
    order = np.argsort(-np.r_[pos, neg])
    y = y[order]
    tp = np.cumsum(y)
    prec = tp / np.arange(1, len(y) + 1)
    return float((prec * y).sum() / y.sum())


def evaluate(name: str, *, holdout=0.10, seeds=range(1, 6)) -> dict:
    n, rows, cols = simple_undirected(name)
    m = len(rows)
    existing = set(zip(rows.tolist(), cols.tolist()))
    n_test = int(round(holdout * m))

    acc = {a: {"auc": [], "ap": []} for a in ALGS}
    for seed in seeds:
        rng = np.random.default_rng(seed)
        perm = rng.permutation(m)
        test, train = perm[:n_test], perm[n_test:]

        S = score_matrices(adjacency(n, rows[train], cols[train]))

        pos_pairs = list(zip(rows[test], cols[test]))
        neg_pairs = []
        while len(neg_pairs) < n_test:
            i, j = rng.integers(0, n, 2)
            if i == j:
                continue
            a, b = (i, j) if i < j else (j, i)
            if (a, b) in existing:      # 排除全部原边（含被藏的边）
                continue
            neg_pairs.append((a, b))

        pi = np.array([p[0] for p in pos_pairs]); pj = np.array([p[1] for p in pos_pairs])
        ni = np.array([p[0] for p in neg_pairs]); nj = np.array([p[1] for p in neg_pairs])

        for alg in ALGS:
            M = S[alg]
            pos_s, neg_s = M[pi, pj], M[ni, nj]
            acc[alg]["auc"].append(auc(pos_s, neg_s))
            acc[alg]["ap"].append(average_precision(pos_s, neg_s))

    result = {"network": name, "n": n, "m": m, "holdout": holdout,
              "test_edges": n_test, "seeds": list(seeds), "algorithms": {}}
    for alg in ALGS:
        au, ap = np.array(acc[alg]["auc"]), np.array(acc[alg]["ap"])
        result["algorithms"][alg] = {
            "auc_mean": float(au.mean()), "auc_std": float(au.std()),
            "ap_mean": float(ap.mean()), "ap_std": float(ap.std()),
            "auc_per_seed": au,
        }
    return result
