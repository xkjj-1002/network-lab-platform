"""core 计算模块的统一入口：跑完 8 项核心计算，输出 JSON（不含任何绘图）。

跑法：
    python src/run_core.py

输出：
    results/core/metrics_<network>.json
    results/core/richgetricher.json
    results/core/dismantle_<network>.json
    results/core/linkpred_<network>.json
    results/core/community_<network>.json
    results/core/models.json
    results/core/topology.json
    results/core/robust.json
    results/core/diffusion.json
"""

from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np
import graph_tool.all as gt

import core.community as community
import core.diffusion as diffusion
import core.dismantle as dismantle
import core.linkpred as linkpred
import core.metrics as metrics
import core.models as models
import core.robust as robust
import core.topology as topology

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "results" / "core"


def jsonable(x):
    if isinstance(x, dict):
        return {str(k): jsonable(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [jsonable(v) for v in x]
    if isinstance(x, np.ndarray):
        return [jsonable(v) for v in x.tolist()]
    if isinstance(x, (np.integer,)):
        return int(x)
    if isinstance(x, (np.floating,)):
        x = float(x)
    if isinstance(x, float):
        return None if math.isnan(x) else round(x, 6)
    return x


def thin(c: dict, n: int = 400) -> dict:
    """把长曲线的采样点压到 n 个，JSON 不至于几 MB。"""
    if "p" not in c:
        return c
    L = len(c["p"])
    if L <= n:
        return c
    idx = np.linspace(0, L - 1, n).astype(int)
    return {k: (v[idx] if isinstance(v, np.ndarray) and len(v) == L else v) for k, v in c.items()}


def dump(name: str, obj):
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / f"{name}.json"
    path.write_text(json.dumps(jsonable(obj), ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"[json] {path.relative_to(ROOT)}")


def main():
    gt.openmp_set_num_threads(1)     # SBM/生成器可复现

    print("== 4.1 结构指标 ==")
    for net in ("wikispeedia", "london_transport", "dolphins"):
        r = metrics.analyze(net)
        dump(f"metrics_{net}", r)
        print(f"  {net}: n={r['n']} C={r['clustering_global']:.3f} L={r['avg_path_lcc']:.2f}")
    rich = metrics.rich_get_richer("email_eu_core_temporal")
    dump("richgetricher", rich)
    print(f"  富者越富 α={rich['alpha']:.3f}")

    print("== 4.2 网络瓦解 ==")
    for net in ("polblogs", "crime", "email_enron"):
        r = dismantle.run(net)
        for key in ("random", "degree", "betweenness", "kcore"):
            r[key] = thin(r[key])
        dump(f"dismantle_{net}", r)
        s = r["summary"]
        print(f"  {net}: S10 随机={s['random']['S10']:.3f} "
              f"度={s['degree']['S10']:.3f} 介数={s['betweenness']['S10']:.3f} "
              f"核数={s['kcore']['S10']:.3f}")

    print("== 4.3 链路预测 ==")
    for net in ("air500", "celegans_metabolic"):
        r = linkpred.evaluate(net)
        dump(f"linkpred_{net}", r)
        print("  " + net + ": " + "  ".join(
            f"{a}={r['algorithms'][a]['auc_mean']:.3f}" for a in linkpred.ALGS))

    print("== 4.4 社团划分 ==")
    for net in ("netscience", "email_enron"):
        r = community.run(net)
        dump(f"community_{net}", r)
        print(f"  {net}: B={r['B_range']} Q={r['runs'][0]['Q']:.3f} "
              f"NMI={r['stability']['nmi_mean']:.3f}")

    print("== 5.1 模型生成 ==")
    ms = models.generate_all(seed=42)
    dump("models", {k: {"n": v["graph"].num_vertices(),
                        "m": v["graph"].num_edges(),
                        "params": v["params"]} for k, v in ms.items()})
    for k, v in ms.items():
        print(f"  {k}: {v['graph'].num_vertices()} 点 / {v['graph'].num_edges()} 边")

    print("== 5.2 拓扑特性 ==")
    topo = topology.run(ms)
    dump("topology", topo)
    for k, v in topo.items():
        print(f"  {k}: C={v['C']:.3f} L={v['L']:.2f} σ={v['sigma']:.2f}")

    print("== 5.3 鲁棒性 ==")
    rob = robust.run(ms)
    for v in rob.values():
        for key in ("random", "targeted", "iterative"):
            v[key] = thin(v[key])
    dump("robust", rob)
    for k, v in rob.items():
        print(f"  {k}: S10 随机={v['random']['S10']:.3f} "
              f"蓄意={v['targeted']['S10']:.3f} 迭代={v['iterative']['S10']:.3f}")

    print("== 5.4 扩散 ==")
    dif = diffusion.run(ms)
    dump("diffusion", dif)
    for k, v in dif.items():
        print(f"  {k}: 知晓={v['know_rate']:.1%} 行动={v['act_rate']:.1%} "
              f"平均延时={v['delay_mean']:.2f}")


if __name__ == "__main__":
    main()
