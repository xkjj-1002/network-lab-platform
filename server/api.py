"""可视化平台的后端计算层：把 src/core 的模块包成 JSON 接口。

不依赖 FastAPI：server/main.py 用标准库 http.server 提供 HTTP 服务。
"""

from __future__ import annotations

import json
import sys
from functools import lru_cache
from pathlib import Path

import numpy as np
import graph_tool.all as gt

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "src"))

import core.community as community          # noqa: E402
import core.diffusion as diffusion          # noqa: E402
import core.dismantle as dismantle          # noqa: E402
import core.linkpred as linkpred            # noqa: E402
import core.metrics as metrics              # noqa: E402
import core.models as models                # noqa: E402
import core.robust as robust                # noqa: E402
import core.topology as topology            # noqa: E402
import importer                             # noqa: E402
from common import load, simple             # noqa: E402

gt.openmp_set_num_threads(1)                # 保证结果可复现

GRAPH_CAP = 600         # 可视化最多画多少个点（按度取前 N）
EDGE_CAP = 30000

NETWORKS = {
    "wikispeedia":        {"label": "Wiki 网页网络",   "modules": ["metrics"]},
    "london_transport":   {"label": "伦敦交通网络",     "modules": ["metrics"]},
    "email_eu_core_temporal": {"label": "EU 邮件（带时间）", "modules": ["rich"]},
    "polblogs":           {"label": "政治博客",         "modules": ["dismantle"]},
    "crime":              {"label": "犯罪网络",         "modules": ["dismantle"]},
    "email_enron":        {"label": "Enron 邮件",       "modules": ["dismantle", "community"]},
    "email_company":      {"label": "公司邮件（带时间）", "modules": ["metrics", "dismantle", "community", "linkpred"]},
    "air500":             {"label": "美国航空网络",     "modules": ["linkpred"]},
    "celegans_metabolic": {"label": "线虫代谢网络",     "modules": ["linkpred"]},
    "netscience":         {"label": "科学合作网络",     "modules": ["community"]},
    "dolphins":           {"label": "海豚社交网络",     "modules": ["metrics"]},
    "sp_hospital":        {"label": "医院接触网络（带时间）", "modules": ["rich"]},
    "power":              {"label": "美国电网",         "modules": ["dismantle"]},
    "football":           {"label": "大学橄榄球网络",   "modules": ["linkpred"]},
    "highschool":         {"label": "高中社交网络",     "modules": ["community"]},
}

MODELS = {
    "ER":    {"label": "ER 随机网络",     "params": {"n": 1000, "p": 0.006}},
    "WS":    {"label": "WS 小世界",       "params": {"n": 1000, "k": 3, "p": 0.1}},
    "BA":    {"label": "BA 无标度",       "params": {"n": 1000, "m": 3}},
    "BBV":   {"label": "BBV 加权无标度",  "params": {"n": 800, "m": 3, "delta": 0.5}},
    "DHN":   {"label": "DHN 确定性层次",  "params": {"t": 5}},
    "KOSKK": {"label": "KOSKK 社会网络",  "params": {"n": 800, "m": 3, "p_tri": 0.5, "delta": 0.1}},
    "HK":    {"label": "HK 聚类无标度",   "params": {"n": 1000, "m": 3, "p_tri": 0.5}},
}

_IMPORTED: dict[str, dict] = {r["id"]: r for r in importer.scan()}
_net_meta: dict | None = None
_layout_cache: dict[str, np.ndarray] = {}
_full_cache: dict[str, tuple[gt.Graph, np.ndarray]] = {}
REGION_MAX_N = 8000
_model_cache: dict[str, dict] = {}
_metrics_cache: dict[str, dict] = {}


# ---------------------------------------------------------------------------
# 工具
# ---------------------------------------------------------------------------
def _name(g, v) -> str:
    for key in ("name", "label", "id", "member_id"):
        if key in g.vp:
            try:
                s = str(g.vp[key][v])
                if s:
                    return s
            except Exception:
                pass
    return str(int(v))


def _clean(x):
    if isinstance(x, dict):
        return {str(k): _clean(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [_clean(v) for v in x]
    if isinstance(x, np.ndarray):
        return [_clean(v) for v in x.tolist()]
    if isinstance(x, (np.integer,)):
        return int(x)
    if isinstance(x, (np.floating,)):
        return float(x)
    return x


def _hist(values, bins=40, log=False, integer=False):
    v = np.asarray(values, dtype=float)
    v = v[np.isfinite(v)]
    if v.size == 0:
        return {"x": [], "y": []}
    if integer:
        # 度是整数：按每个整数 k 统计，避免对数分箱里大量空箱
        vals, counts = np.unique(np.round(v).astype(int), return_counts=True)
        return {"x": vals, "y": counts}
    if log:
        v = v[v > 0]
        if v.size == 0:
            return {"x": [], "y": []}
        edges = np.logspace(np.log10(v.min()), np.log10(v.max()), bins)
    else:
        edges = np.linspace(v.min(), v.max(), bins)
    h, edges = np.histogram(v, bins=edges)
    centers = (edges[:-1] + edges[1:]) / 2
    return {"x": centers, "y": h}


def _layout(h: gt.Graph, key: str) -> np.ndarray:
    if key not in _layout_cache:
        pos = gt.sfdp_layout(h, max_iter=100)
        arr = np.array([[float(pos[v][0]), float(pos[v][1])] for v in h.vertices()])
        lo, hi = arr.min(0), arr.max(0)
        arr = (arr - lo) / np.maximum(hi - lo, 1e-9)
        _layout_cache[key] = arr
    return _layout_cache[key]


def graph_payload(g: gt.Graph, *, key: str, values=None, groups=None, cap=GRAPH_CAP, fields=None,
                  positions: np.ndarray | None = None):
    """把图裁成可视化友好的大小，返回节点/边/坐标。

    values/groups 与 g 的顶点编号对齐；超过 cap 时按度取前 cap 个点（明确标注 truncated）。
    """
    n = g.num_vertices()
    keep = np.arange(n)
    truncated = False
    if n > cap:
        deg = g.degree_property_map("total").a
        keep = np.argsort(-deg)[:cap]
        truncated = True

    k = len(keep)
    index = {int(v): i for i, v in enumerate(keep)}
    h = gt.Graph(directed=False)
    h.add_vertex(k)
    edges = [(index[a], index[b]) for a, b in g.get_edges()
             if a in index and b in index]
    if g.is_directed():
        # 反向边在无向可视化里是平行边，先去重再裁剪
        edges = sorted({(min(a, b), max(a, b)) for a, b in edges})
    if len(edges) > EDGE_CAP:
        edges = edges[:EDGE_CAP]
    h.add_edge_list(edges)

    xy = positions[keep] if positions is not None else _layout(h, f"{key}:{cap}")
    nodes = []
    for i, v in enumerate(keep):
        node = {"id": i, "name": _name(g, g.vertex(int(v))), "x": float(xy[i, 0]), "y": float(xy[i, 1])}
        if values is not None:
            node["value"] = float(values[int(v)])
        if groups is not None:
            node["group"] = int(groups[int(v)])
        if fields:
            for fname, arr in fields.items():
                val = arr[int(v)]
                node[fname] = int(val) if np.issubdtype(np.asarray(arr).dtype, np.integer) else float(val)
        nodes.append(node)

    return {"nodes": nodes, "edges": edges, "n": n, "shown": k, "truncated": truncated,
            "orig": [int(v) for v in keep]}


def _model_graph(p: dict):
    name = p["model"]
    params = {**MODELS[name]["params"], **(p.get("params") or {})}
    seed = int(p.get("seed", 42))
    key = json.dumps({"model": name, "params": params, "seed": seed}, sort_keys=True)
    if key not in _model_cache:
        fn = getattr(models, {
            "ER": "erdos_renyi", "WS": "watts_strogatz", "BA": "barabasi_albert",
            "BBV": "bbv", "DHN": "dhn", "KOSKK": "koskk", "HK": "holme_kim",
        }[name])
        g = fn(**params) if name == "DHN" else fn(seed=seed, **params)
        _model_cache[key] = {"graph": g, "params": params, "seed": seed, "key": key}
    return _model_cache[key]


def _full(name: str):
    """整张图 + 全图布局（放大时按视野补点用）。"""
    if name not in _full_cache:
        g = _network_graph(name)
        pos = gt.sfdp_layout(g, max_iter=100)
        arr = np.array([[float(pos[v][0]), float(pos[v][1])] for v in g.vertices()])
        lo, hi = arr.min(0), arr.max(0)
        _full_cache[name] = (g, (arr - lo) / np.maximum(hi - lo, 1e-9))
    return _full_cache[name]


def _network_graph(name: str):
    g = simple(load(name))
    return g


# ---------------------------------------------------------------------------
# 各模块
# ---------------------------------------------------------------------------
def _metric_fields(r: dict) -> dict:
    """把全部指标值 + 排名打包成 graph_payload 的 fields。"""
    arrays = {"degree": r["degree"], "in": r.get("degree_in"), "out": r.get("degree_out"),
              "betweenness": r["betweenness"], "pagerank": r["pagerank"],
              "closeness": r["closeness"], "hub": r["hub"], "authority": r["authority"],
              "clustering": r["clustering_local"]}
    fields = {}
    for k, arr in arrays.items():
        if arr is None:
            continue
        a = np.asarray(arr, dtype=float)
        fields[f"m_{k}"] = a
        fields[f"r_{k}"] = np.argsort(np.argsort(-a)) + 1
    return fields


def run_metrics(p: dict) -> dict:
    name = p["network"]
    if name not in _metrics_cache:
        _metrics_cache[name] = metrics.analyze(name)
    r = _metrics_cache[name]
    metric = p.get("metric", "degree")

    values = {
        "degree": r["degree"],
        "in": r.get("degree_in"),
        "out": r.get("degree_out"),
        "betweenness": r["betweenness"],
        "pagerank": r["pagerank"],
        "closeness": r["closeness"],
        "hub": r["hub"],
        "authority": r["authority"],
        "clustering": r["clustering_local"],
    }[metric]
    if values is None:
        raise ValueError(f"{name} 不支持指标 {metric}（无向图没有入度/出度）")

    g = _network_graph(name)
    top = sorted(
        [{"id": int(i), "name": _name(g, g.vertex(int(i))), "value": float(values[i])}
         for i in range(g.num_vertices())],
        key=lambda x: -x["value"],
    )[:10]

    ranks = np.argsort(np.argsort(-np.asarray(values, dtype=float))) + 1

    return {
        "network": name,
        "metric": metric,
        "summary": {k: r[k] for k in ("n", "m", "directed", "lcc_n", "density",
                                      "avg_degree", "clustering_global", "avg_path_lcc")},
        "hist": _hist(values,
                      integer=metric in ("degree", "in", "out"),
                      log=metric in ("betweenness", "pagerank", "hub", "authority")),
        "top": top,
        "graph": graph_payload(g, key=f"net:{name}:full", values=values,
                               fields={"rank": ranks, "degree": r["degree"], **_metric_fields(r)},
                               positions=_full(name)[1] if g.num_vertices() <= REGION_MAX_N else None),
        "region": g.num_vertices() <= REGION_MAX_N,
    }


def region(p: dict) -> dict:
    """按视野范围返回更多节点/边；known 是前端已显示的节点 id。"""
    name = p["network"]
    g, pos = _full(name)
    metric = p.get("metric", "degree")
    m = _metrics_cache.get(name) or metrics.analyze(name)
    values = {
        "degree": m["degree"], "in": m.get("degree_in"), "out": m.get("degree_out"),
        "betweenness": m["betweenness"], "pagerank": m["pagerank"],
        "closeness": m["closeness"], "hub": m["hub"], "authority": m["authority"],
    }[metric]
    ranks = np.argsort(np.argsort(-np.asarray(values, dtype=float))) + 1

    x0, y0, x1, y1 = [float(v) for v in p["bbox"]]
    pad = 0.10
    sel = np.flatnonzero((pos[:, 0] >= x0 - pad) & (pos[:, 0] <= x1 + pad) &
                         (pos[:, 1] >= y0 - pad) & (pos[:, 1] <= y1 + pad))
    known = {int(i) for i in p.get("known", [])}
    sel = np.array([i for i in sel if int(i) not in known])
    if sel.size > 800:      # 一次最多补 800 个，按度优先
        sel = sel[np.argsort(-m["degree"][sel])][:800]

    if sel.size == 0:
        return {"nodes": [], "edges": [], "added": 0}

    keep = known | {int(i) for i in sel}
    fields = _metric_fields(m)
    nodes = []
    for i in sel:
        i = int(i)
        node = {"id": i, "name": _name(g, g.vertex(i)),
                "x": float(pos[i, 0]), "y": float(pos[i, 1]),
                "value": float(values[i]), "rank": int(ranks[i]),
                "degree": int(m["degree"][i])}
        for k, arr in fields.items():
            node[k] = int(arr[i]) if k.startswith("r_") else float(arr[i])
        nodes.append(node)
    edges = [[int(a), int(b)] for a, b in g.get_edges()
             if int(a) in keep and int(b) in keep and (int(a) in sel or int(b) in sel)][:20000]
    return {"nodes": nodes, "edges": edges, "added": len(nodes)}


def run_rich(p: dict) -> dict:
    name = p.get("network", "email_eu_core_temporal")
    g = load(name)
    if "time" not in g.ep:
        raise ValueError(f"{name} 没有 time 边属性，无法做“富者越富”")
    r = metrics.rich_get_richer(name)
    return {"alpha": r["alpha"], "r2": r["r2"], "binning": r.get("binning", "fixed"),
            "min_nodes": r.get("min_nodes", 5),
            "top1pct_share": r["top1pct_share"], "top1_nodes": r["top1_nodes"],
            "top5pct_share": r["top5pct_share"], "top5_nodes": r["top5_nodes"],
            "top10pct_share": r["top10pct_share"], "gini": r["gini"],
            "max_min_ratio": r["max_min_ratio"],
            "old_nodes": r["old_nodes"], "new_nodes": r["new_nodes"], "bins": r["bins"],
            "points": {"x": [b["R_k"] for b in r["bins"]], "k": [b["lo"] for b in r["bins"]]}}


def run_dismantle(p: dict) -> dict:
    name = p["network"]
    r = dismantle.run(name, max_p=float(p.get("max_p", 0.6)))
    g, meta = dismantle.prepare(name)
    n = g.num_vertices()

    strategy = p.get("strategy", "degree")
    frac = float(p.get("p", 0.1))
    if strategy == "random":
        order = dismantle.order_random(g, 42)
    elif strategy == "betweenness":
        order = dismantle.order_betweenness(g, pivots=200 if n > 5000 else None, seed=7)
    elif strategy == "kcore":
        order = dismantle.order_kcore(g)
    else:
        order = dismantle.order_degree(g)
    removed = np.zeros(n, bool)
    removed[order[: int(round(frac * n))]] = True

    def thin(c):
        L = len(c["p"])
        idx = np.linspace(0, L - 1, min(L, 300)).astype(int)
        return {"p": c["p"][idx], "S": c["S"][idx]}

    graph = graph_payload(g, key=f"net:{name}:lcc", cap=2000, values=g.degree_property_map("total").a,
                           groups=removed.astype(int),
                           fields={"degree": g.degree_property_map("total").a})
    keep = {int(v): i for i, v in enumerate(graph["orig"])}
    order_ids = [keep[int(v)] for v in order if int(v) in keep]
    return {
        "meta": r["meta"],
        "curves": {k: thin(r[k]) for k in ("random", "degree", "betweenness", "kcore")},
        "summary": r["summary"],
        "betweenness_note": r["betweenness_note"],
        "graph": graph,
        "order": order_ids,
    }


def run_linkpred(p: dict) -> dict:
    name = p["network"]
    holdout = float(p.get("holdout", 0.1))
    r = linkpred.evaluate(name, holdout=holdout)
    alg = p.get("algorithm", "AA")
    if alg not in linkpred.ALGS:
        alg = "AA"

    # 单次固定种子（seed=1）的“预测过程”：训练图 + 隐藏边 + 候选对打分
    n, rows, cols = linkpred.simple_undirected(name)
    m = len(rows)
    existing = set(zip(rows.tolist(), cols.tolist()))
    rng = np.random.default_rng(1)
    n_test = int(round(holdout * m))
    perm = rng.permutation(m)
    test, train = perm[:n_test], perm[n_test:]
    S = linkpred.score_matrices(linkpred.adjacency(n, rows[train], cols[train]))

    pos = list(zip(rows[test].tolist(), cols[test].tolist()))
    neg = []
    while len(neg) < n_test:
        i, j = (int(x) for x in rng.integers(0, n, 2))
        if i == j:
            continue
        a, b = (i, j) if i < j else (j, i)
        if (a, b) in existing:
            continue
        neg.append((a, b))

    M = S[alg]
    pos_set = set(pos)
    if n <= 1500:
        # 在所有“训练图非边”里排序，才能看到真正的误报
        uu, vv = np.triu_indices(n, 1)
        train_mask = np.zeros((n, n), bool)
        train_mask[rows[train], cols[train]] = True
        train_mask[cols[train], rows[train]] = True
        keep = ~train_mask[uu, vv]
        uu, vv = uu[keep], vv[keep]
        sc = M[uu, vv]
        order_idx = np.argsort(-sc)[:120]
        pairs = []
        for rank, idx in enumerate(order_idx, 1):
            a, b = int(uu[idx]), int(vv[idx])
            pairs.append({"rank": rank, "u": a, "v": b, "score": float(sc[idx]),
                          "label": 1 if (a, b) in pos_set else 0})
    else:
        scored = [(float(M[u, v]), int(u), int(v), 1) for u, v in pos]
        scored += [(float(M[u, v]), int(u), int(v), 0) for u, v in neg]
        scored.sort(key=lambda x: -x[0])
        pairs = [{"rank": i + 1, "u": u, "v": v, "score": float(s), "label": lab}
                 for i, (s, u, v, lab) in enumerate(scored[:120])]

    h = gt.Graph(directed=False)
    h.add_vertex(n)
    h.add_edge_list([(int(u), int(v)) for u, v in zip(rows[train], cols[train])])
    graph = graph_payload(h, key=f"net:{name}:train:{holdout}", cap=2000,
                          values=h.degree_property_map("total").a)

    return {
        "network": name, "n": r["n"], "m": r["m"], "test_edges": r["test_edges"],
        "algorithms": {a: {k: r["algorithms"][a][k] for k in ("auc_mean", "auc_std", "ap_mean", "ap_std")}
                       for a in linkpred.ALGS},
        "graph": graph,
        "viz": {"algorithm": alg, "pairs": pairs,
                "hidden": [[int(u), int(v)] for u, v in pos],
                "n_pos": len(pos), "n_neg": len(neg)},
    }


def run_community(p: dict) -> dict:
    name = p["network"]
    seed = int(p.get("seed", 1))
    g, meta = community.prepare(name)

    stability = None
    if p.get("stability"):
        sr = community.run(name, seeds=(1, 2, 3, 4, 5))
        labels = sr["labels_first"]
        B = len(np.unique(labels))
        Q = float(sr["runs"][0]["Q"])
        stability = {
            "nmi_mean": sr["stability"]["nmi_mean"], "nmi_min": sr["stability"]["nmi_min"],
            "B_range": sr["B_range"], "Q_range": sr["Q_range"],
            "runs": sr["runs"],
        }
    else:
        r = community.detect(g, seed)
        labels, B, Q = r["labels"], r["B"], r["Q"]

    sizes = np.bincount(labels).tolist()
    return {
        "meta": meta, "B": B, "Q": Q, "seed": seed,
        "sizes": sizes, "stability": stability,
        "graph": graph_payload(g, key=f"net:{name}:lcc", cap=2000, groups=labels),
    }


def run_models(p: dict) -> dict:
    m = _model_graph(p)
    g = m["graph"]
    hist, _ = gt.vertex_hist(g, "total")     # 全图统计，不用可视化子图
    return {
        "model": p["model"], "params": m["params"], "seed": m["seed"],
        "n": g.num_vertices(), "m": g.num_edges(),
        "avg_degree": 2 * g.num_edges() / g.num_vertices(),
        "degree": {"x": np.arange(len(hist)), "count": np.asarray(hist)},
        "graph": graph_payload(g, key=f"model:{m['key']}", cap=3000, values=g.degree_property_map("total").a),
    }


def run_topology(p: dict) -> dict:
    """分析一个或多个构建实例；每个实例附带同 N、同 E 的 ER 基线。"""
    insts = p.get("instances") or ([p] if p.get("model") else [])
    rows, dist = [], {}
    for i, inst in enumerate(insts):
        m = _model_graph({"model": inst["model"], "params": inst.get("params") or {},
                          "seed": inst.get("seed", 42)})
        g = m["graph"]
        meas = topology.measure(g)
        t = topology.small_world(g)
        t["assortativity"] = meas["assortativity"]
        h = meas["degree_hist"]
        label = f"{inst['model']}#{i + 1}"
        rows.append({"label": label, "model": inst["model"],
                     "n": g.num_vertices(), "m": g.num_edges(),
                     "lcc_n": meas["lcc_n"], "avg_degree": meas["avg_degree"], **t})
        dist[label] = {"x": h["k"], "y": h["count"]}

    out = {"mode": "single" if len(rows) <= 1 else "compare", "rows": rows, "degree": dist}
    if rows:
        m0 = _model_graph({"model": insts[0]["model"], "params": insts[0].get("params") or {},
                           "seed": insts[0].get("seed", 42)})
        g0 = m0["graph"]
        out["graph"] = graph_payload(g0, key=f"model:{m0['key']}", cap=2000,
                                     values=g0.degree_property_map("total").a)
    return out


def run_robust(p: dict) -> dict:
    m = _model_graph(p)
    g = m["graph"]
    r = robust.run({p["model"]: m}, max_p=float(p.get("max_p", 0.5)), random_runs=int(p.get("runs", 10)))
    v = r[p["model"]]

    def thin(c):
        L = len(c["p"])
        idx = np.linspace(0, L - 1, min(L, 300)).astype(int)
        out = {"p": c["p"][idx], "S": c["S"][idx]}
        if "S_std" in c:
            out["S_std"] = c["S_std"][idx]
        return out

    def at_std(c, q):
        if "S_std" not in c:
            return None
        i = int(np.argmin(np.abs(np.asarray(c["p"]) - q)))
        return float(c["S_std"][i])

    summary = {}
    for k in ("random", "targeted", "iterative"):
        row = {q: v[k][q] for q in ("S10", "S20", "S30")}
        for q in ("S10", "S20", "S30"):
            sd = at_std(v[k], float(q[1:]) / 100)
            if sd is not None:
                row[q + "_std"] = sd
        summary[k] = row

    return {
        "model": p["model"], "params": m["params"],
        "curves": {k: thin(v[k]) for k in ("random", "targeted", "iterative")},
        "summary": summary,
        "graph": graph_payload(g, key=f"model:{m['key']}", cap=3000, values=g.degree_property_map("total").a),
    }


def run_diffusion(p: dict) -> dict:
    m = _model_graph(p)
    kw = dict(p=float(p.get("p", 0.35)), h=float(p.get("h", 0.2)),
              rounds=int(p.get("rounds", 20)), frac=float(p.get("frac", 0.01)))
    r = diffusion.run({p["model"]: m}, **kw, repeats=int(p.get("repeats", 10)))
    v = r[p["model"]]

    # 单次代表性运行：给动画提供每个节点的知晓/行动轮次
    g = m["graph"]
    A, deg, keep = diffusion.adjacency(g)
    sim = diffusion.simulate(A, deg, seed=1, **kw)
    tk = np.full(g.num_vertices(), -1, int)
    ta = np.full(g.num_vertices(), -1, int)
    for j, vid in enumerate(keep):
        tk[int(vid)] = int(sim["tk"][j])
        ta[int(vid)] = int(sim["ta"][j])

    return {
        "model": p["model"], "params": m["params"],
        "stats": {k: v[k] for k in ("know_rate", "act_rate", "delay_mean", "delay_median", "completed", "n")},
        "curves": {"know": v["know_rate_curve"], "act": v["act_rate_curve"]},
        "graph": graph_payload(g, key=f"model:{m['key']}", cap=2000,
                               values=g.degree_property_map("total").a,
                               fields={"tk": tk, "ta": ta}),
    }


DISPATCH = {
    "metrics": run_metrics,
    "region": region,
    "rich": run_rich,
    "dismantle": run_dismantle,
    "linkpred": run_linkpred,
    "community": run_community,
    "models": run_models,
    "topology": run_topology,
    "robust": run_robust,
    "diffusion": run_diffusion,
}


def _base_networks() -> dict:
    """内置网络的元信息（只算一次）。"""
    global _net_meta
    if _net_meta is not None:
        return _net_meta
    out = {}
    for name, conf in NETWORKS.items():
        item = {"label": conf["label"], "modules": list(conf["modules"])}
        try:
            g = load(name)          # 原始图口径（含重复边/自环）
            item.update(n=g.num_vertices(), m=g.num_edges(),
                        directed=g.is_directed(), has_time="time" in g.ep)
            if item["has_time"] and "rich" not in item["modules"]:
                item["modules"].append("rich")
        except Exception:
            pass
        out[name] = item
    _net_meta = out
    return out


def meta() -> dict:
    nets = {k: dict(v) for k, v in _base_networks().items()}
    for rec in _IMPORTED.values():
        nets[rec["id"]] = {k: rec[k] for k in ("label", "modules", "n", "m", "directed", "has_time", "source")}
    return _clean({"networks": nets, "models": MODELS})


def import_network(payload: dict) -> dict:
    kind = payload.get("kind")
    if kind == "library":
        rec = importer.import_library(payload.get("name", ""))
    elif kind == "file":
        import base64
        try:
            content = base64.b64decode(payload.get("content", ""), validate=True)
        except Exception as exc:
            raise ValueError("文件内容解码失败") from exc
        rec = importer.import_file(payload.get("filename", "network"),
                                   content, bool(payload.get("directed", False)))
    else:
        raise ValueError("未知导入方式")
    _IMPORTED[rec["id"]] = rec
    global _net_meta
    _net_meta = None
    _metrics_cache.pop(rec["id"], None)
    return rec


def run(payload: dict) -> dict:
    module = payload.get("module")
    if module not in DISPATCH:
        raise ValueError(f"未知模块：{module}")
    return _clean(DISPATCH[module](payload))
