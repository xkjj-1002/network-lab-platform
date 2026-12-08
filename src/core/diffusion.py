"""实验二 5.4 核心计算：知晓 → 行动扩散与延时。

规则（同步更新）：
  第 0 轮随机 frac 比例的节点已行动；
  每轮已行动节点以概率 p 告知未知晓邻居；
  已知晓且“已行动邻居占比 >= h”的节点转为行动。
"""

from __future__ import annotations

import numpy as np
import scipy.sparse as sp
import graph_tool.all as gt


def adjacency(g: gt.Graph) -> tuple[sp.csr_matrix, np.ndarray, np.ndarray]:
    h = gt.Graph(g)
    if h.is_directed():
        h = gt.Graph(gt.GraphView(h, directed=False))
    lab = gt.label_largest_component(h)
    keep = np.flatnonzero(lab.a)
    h = gt.Graph(gt.GraphView(h, lab), prune=True)
    n = h.num_vertices()
    e = h.get_edges()
    A = sp.coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), shape=(n, n))
    A = (A + A.T).tocsr()
    A.data[:] = 1.0
    return A, np.asarray(A.sum(1)).ravel(), keep


def simulate(A, degree, *, p=0.35, h=0.2, rounds=20, frac=0.01, seed=0) -> dict:
    n = A.shape[0]
    rng = np.random.default_rng(seed)
    start = rng.choice(n, max(1, int(round(frac * n))), replace=False)

    acted = np.zeros(n, bool)
    known = np.zeros(n, bool)
    acted[start] = known[start] = True
    tk = np.full(n, -1)
    ta = np.full(n, -1)
    tk[start] = ta[start] = 0

    know_rate, act_rate = [known.mean()], [acted.mean()]
    for r in range(1, rounds + 1):
        acted_nb = np.asarray(A @ acted.astype(float)).ravel()
        cand = (acted_nb > 0) & (~known)
        newk = cand & (rng.random(n) < 1.0 - (1.0 - p) ** acted_nb)
        newa = known & (~acted) & (acted_nb / np.maximum(degree, 1) >= h)  # 用上一轮判定

        tk[newk] = r
        known |= newk
        ta[newa] = r
        acted |= newa
        know_rate.append(known.mean())
        act_rate.append(acted.mean())

    done = ta > 0
    delay = np.where(done, ta - tk, np.nan)
    return {"tk": tk, "ta": ta, "known": known, "acted": acted, "delay": delay,
            "know_rate": np.asarray(know_rate), "act_rate": np.asarray(act_rate)}


def run(models: dict, *, p=0.35, h=0.2, rounds=20, frac=0.01, repeats=20, seed=2024) -> dict:
    out = {}
    for name, v in models.items():
        A, deg, _ = adjacency(v["graph"])
        runs = [simulate(A, deg, p=p, h=h, rounds=rounds, frac=frac, seed=seed + i)
                for i in range(repeats)]
        delays = np.concatenate([r["delay"][np.isfinite(r["delay"])] for r in runs])
        out[name] = {
            "n": A.shape[0],
            "know_rate": float(np.mean([r["known"].mean() for r in runs])),
            "act_rate": float(np.mean([r["acted"].mean() for r in runs])),
            "delay_mean": float(np.mean(delays)) if delays.size else float("nan"),
            "delay_median": float(np.median(delays)) if delays.size else float("nan"),
            "completed": float(np.mean([np.isfinite(r["delay"]).sum() for r in runs])),
            "know_rate_curve": np.mean([r["know_rate"] for r in runs], axis=0),
            "act_rate_curve": np.mean([r["act_rate"] for r in runs], axis=0),
        }
    return out
