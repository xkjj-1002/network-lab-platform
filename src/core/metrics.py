"""实验一 4.1 核心计算：度分布、介数、接近中心性、聚集系数、HITS、PageRank、富者越富。

所有函数只返回数据，不画图、不写文件。
"""

from __future__ import annotations

import numpy as np
import graph_tool.all as gt

from common import load, simple

# 拓扑图 / 可视化不在这里：这里只算指标。


def degree_distribution(g: gt.Graph, kind: str = "total") -> dict:
    """返回 {'k': [...], 'count': [...]}，k 从 0 开始。"""
    hist, _ = gt.vertex_hist(g, kind)
    return {"k": np.arange(len(hist)), "count": np.asarray(hist)}


def _top(g: gt.Graph, values: np.ndarray, k: int = 10) -> list[dict]:
    names = []
    for v in g.vertices():
        s = None
        for key in ("name", "label", "id", "member_id"):
            if key in g.vp:
                try:
                    s = str(g.vp[key][v])
                except Exception:
                    s = None
                if s:
                    break
        names.append(s or str(int(v)))
    order = np.argsort(-np.asarray(values))[:k]
    return [{"id": int(i), "name": names[i], "value": float(values[i])} for i in order]


def analyze(name: str) -> dict:
    """算一个网络的 8 个结构指标。

    返回的数组按 simple 图的顶点编号排列；聚集系数/平均路径在无向 LCC 上算。
    """
    g = simple(load(name))
    directed = g.is_directed()
    n, m = g.num_vertices(), g.num_edges()

    bv, _ = gt.betweenness(g, norm=True)
    _, auth, hub = gt.hits(g)
    pr = gt.pagerank(g, damping=0.85)
    # 调和接近中心性：对断连/不可达更稳健（不可达距离贡献 0），归一化到 0–1
    close = gt.closeness(g, harmonic=True, norm=True)

    ug_all = gt.Graph(gt.GraphView(g, directed=False)) if directed else gt.Graph(g)
    # 有向图转无向后，(a,b)/(b,a) 会变成平行边，必须先去掉，
    # 否则局部/全局聚集系数会重复计边，甚至超过 1
    gt.remove_parallel_edges(ug_all) if directed else None
    ug = gt.extract_largest_component(ug_all, prune=True)
    C = float(gt.global_clustering(ug)[0])
    L = float(gt.average_shortest_path_length(ug))
    local = gt.local_clustering(ug_all).a  # 全图（不裁 LCC），与顶点编号对齐

    deg = g.degree_property_map("total").a
    density = m / (n * (n - 1)) if directed else m / (n * (n - 1) / 2)

    out = {
        "network": name,
        "n": n,
        "m": m,
        "directed": directed,
        "lcc_n": ug.num_vertices(),
        "density": float(density),
        "avg_degree": float(deg.mean()),
        "clustering_global": C,
        "avg_path_lcc": L,
        "degree": deg,
        "degree_dist_total": degree_distribution(g, "total"),
        "betweenness": bv.a,
        "pagerank": pr.a,
        "closeness": close.a,
        "hub": hub.a,
        "authority": auth.a,
        "clustering_local": local,
        "top": {
            "betweenness": _top(g, bv.a),
            "pagerank": _top(g, pr.a),
            "closeness": _top(g, close.a),
            "hub": _top(g, hub.a),
            "authority": _top(g, auth.a),
        },
    }
    if directed:
        out["degree_in"] = g.degree_property_map("in").a
        out["degree_out"] = g.degree_property_map("out").a
        out["degree_dist_in"] = degree_distribution(g, "in")
        out["degree_dist_out"] = degree_distribution(g, "out")
    return out


def rich_get_richer(name: str, *, split: float = 0.8, min_nodes: int = 5) -> dict:
    """按时间切分，统计各历史度区间的人均新增边数 R(k)，并拟合 R(k)~k^α。

    只统计历史度 >= 1 的老节点（度为 0 的是新入场者）。
    """
    g = load(name)                      # 保留重复边：重复邮件就是重复的连接事件
    t = g.ep["time"].a.astype(np.int64)
    e = g.get_edges()
    s, d = e[:, 0], e[:, 1]
    order = np.argsort(t, kind="stable")
    t, s, d = t[order], s[order], d[order]
    cut = int(len(t) * split)

    deg = np.zeros(g.num_vertices())
    new = np.zeros(g.num_vertices())
    for a, b in zip(s[:cut], d[:cut]):
        if a != b:
            deg[a] += 1
            deg[b] += 1
    for a, b in zip(s[cut:], d[cut:]):
        if a != b:
            new[a] += 1
            new[b] += 1

    valid = deg >= 1
    total_new = max(float(new[valid].sum()), 1.0)

    fixed = [(1, 2), (2, 3), (3, 5), (5, 9), (9, 17), (17, 33),
             (33, 65), (65, 129), (129, 257), (257, 10**9)]

    def make_rows(edges):
        out = []
        for lo, hi in edges:
            m = valid & (deg >= lo) & (deg < hi)
            nk = int(m.sum())
            if nk == 0:
                continue
            dE = float(new[m].sum())
            out.append({"lo": lo, "hi": hi if hi < 10**9 else None,
                        "n_k": nk, "dE_k": dE, "R_k": dE / nk, "pi_k": dE / total_new})
        return out

    rows = make_rows(fixed)
    binning = "fixed"
    usable = [r for r in rows if r["n_k"] >= min_nodes and r["R_k"] > 0]

    # 小样本：固定 2 的幂分箱会把节点拆成 1 个一箱，R(k) 没法读。
    # 退化为按历史度排序的等频分箱，保证每箱至少有 min_nodes 个节点。
    if len(usable) < 4:
        idx = np.flatnonzero(valid)
        idx = idx[np.argsort(deg[idx], kind="stable")]
        n_valid = len(idx)
        if n_valid >= max(8, min_nodes * 2):
            nb = min(10, max(4, int(round(np.sqrt(n_valid)))))
            cuts = np.linspace(0, n_valid, nb + 1).round().astype(int)
            qrows = []
            for a, b in zip(cuts[:-1], cuts[1:]):
                group = idx[a:b]
                if len(group) < min_nodes:
                    continue
                nk = len(group)
                lo, hi = int(deg[group].min()), int(deg[group].max())
                dE = float(new[group].sum())
                qrows.append({"lo": lo, "hi": hi, "n_k": nk, "dE_k": dE,
                              "R_k": dE / nk, "pi_k": dE / total_new})
            if len(qrows) >= 3:
                rows, binning = qrows, "quantile"

    pairs = [(np.sqrt(r["lo"] * (r["hi"] if r["hi"] else 512)), r["R_k"])
             for r in rows
             if r["n_k"] >= min_nodes and r["R_k"] > 0]
    alpha = r2 = float("nan")
    if len(pairs) >= 3:
        xs = np.array([p[0] for p in pairs])
        rs = np.array([p[1] for p in pairs])
        lx, ly = np.log(xs), np.log(rs)
        coef = np.polyfit(lx, ly, 1)
        alpha = float(coef[0])
        pred = np.polyval(coef, lx)
        ss_res = float(((ly - pred) ** 2).sum())
        ss_tot = float(((ly - ly.mean()) ** 2).sum())
        r2 = 1.0 - ss_res / ss_tot if ss_tot > 0 else float("nan")

    # 描述值：头部 10% 节点拿走了多少比例的新边
    deg_valid = deg[valid]
    if deg_valid.size:
        cutoff = float(np.quantile(deg_valid, 0.90))
        top = valid & (deg >= cutoff)
        top_share = float(new[top].sum() / total_new)
    else:
        top_share = float("nan")

    def share_at(q):
        c = float(np.quantile(deg_valid, q))
        top = valid & (deg >= c)
        return float(new[top].sum() / total_new), int(top.sum())

    top1pct_share, top1_nodes = share_at(0.99)
    top5pct_share, top5_nodes = share_at(0.95)

    # 新边在“老节点”之间的 Gini：0 表示完全均匀，1 表示完全集中
    x = np.sort(new[valid])
    if x.size and x.sum() > 0:
        cum = np.cumsum(x)
        gini = float((x.size + 1 - 2 * (cum / cum[-1]).sum()) / x.size)
    else:
        gini = float("nan")

    # 最高 / 最低分箱的人均新增比（低端分箱样本少时波动大，仅作参考）
    positive = [r["R_k"] for r in rows if r["R_k"] > 0]
    ratio = float(max(positive) / min(positive)) if positive else float("inf")

    return {"network": name, "split": split, "cut_edges": cut,
            "old_nodes": int(valid.sum()), "new_nodes": int((~valid).sum()),
            "bins": rows, "binning": binning, "min_nodes": min_nodes,
            "alpha": alpha, "r2": r2,
            "top1pct_share": top1pct_share, "top1_nodes": top1_nodes,
            "top5pct_share": top5pct_share, "top5_nodes": top5_nodes,
            "top10pct_share": top_share, "gini": gini, "max_min_ratio": ratio}
