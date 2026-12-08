/* 众智科学 · 实验可视化平台前端 */

const $ = (s) => document.querySelector(s);

const MODEL_FIELDS = {
  ER:    [["n", "节点数", 1000, 100, 4000, 100], ["p", "连边概率", 0.006, 0.0005, 0.05, 0.0005]],
  WS:    [["n", "节点数", 1000, 100, 4000, 100], ["k", "每侧邻居", 3, 1, 20, 1], ["p", "重连概率", 0.1, 0, 1, 0.01]],
  BA:    [["n", "节点数", 1000, 100, 4000, 100], ["m", "每点连边", 3, 1, 20, 1]],
  BBV:   [["n", "节点数", 800, 100, 3000, 100], ["m", "每点连边", 3, 1, 20, 1], ["delta", "强化 δ", 0.5, 0, 3, 0.1]],
  DHN:   [["t", "层数 t", 5, 1, 8, 1]],
  KOSKK: [["n", "节点数", 800, 100, 3000, 100], ["m", "邻居数", 3, 1, 10, 1],
          ["p_tri", "三角闭合", 0.5, 0, 1, 0.05], ["delta", "强化 δ", 0.1, 0, 2, 0.05]],
  HK:    [["n", "节点数", 1000, 100, 4000, 100], ["m", "每点连边", 3, 1, 20, 1],
          ["p_tri", "三角闭合", 0.5, 0, 1, 0.05]],
};

const state = {
  meta: null,
  view: "metrics",
  tab: "models",
  params: {},
  instance: null,
  instances: [],
  activeId: null,
  model: "ER",
  cy: null,
  charts: [],
  graph: null,
  canvas: { W: 800, H: 600 },
  colorScale: { vmin: 0, vmax: 1 },
  shown: new Set(),
  region: { enabled: false, network: null, metric: null, loading: false },
  anim: { timer: null },
  lpTimer: null,
  diffTimer: null,
  diffusion: null,
  diffChart: null,
  lp: null,
};

/* ---------------------------------------------------------------- 工具 */
const fmt = (x, d = 3) => (x === null || x === undefined || Number.isNaN(x)) ? "—" : Number(x).toFixed(d);

function el(tag, cls, html) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  return e;
}

const reduceMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/* 数值滚动：保留前后缀、小数位与千分位，只动数字本身 */
function countUp(node, raw) {
  const text = String(raw ?? "");
  if (reduceMotion() || !/\d/.test(text)) { node.textContent = text; return; }
  const m = text.match(/^(\D*?)(-?[\d,]*\.?\d+)(.*)$/s);
  if (!m) { node.textContent = text; return; }
  const [, pre, numStr, post] = m;
  if (/[A-Za-z]/.test(pre) || /[A-Za-z]/.test(post)) { node.textContent = text; return; }
  const target = Number(numStr.replace(/,/g, ""));
  if (!Number.isFinite(target) || target === 0) { node.textContent = text; return; }
  const dec = (numStr.split(".")[1] || "").length;
  const comma = numStr.includes(",");
  const fmtVal = (v) => {
    let out = dec ? v.toFixed(dec) : String(Math.round(v));
    if (comma) out = Number(out).toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec });
    return out;
  };
  const t0 = performance.now(), dur = state.chartMotion === false ? 260 : 620;
  const tick = (now) => {
    const t = Math.min(Math.max((now - t0) / dur, 0), 1);
    const e = 1 - Math.pow(1 - t, 3);
    node.textContent = pre + fmtVal(target * e) + post;
    if (t < 1) requestAnimationFrame(tick);
    else node.textContent = text;
  };
  node.textContent = pre + fmtVal(0) + post;
  requestAnimationFrame(tick);
}

function ramp(t) {
  if (!Number.isFinite(t)) return "#8aa0a8";
  const stops = [[98, 164, 176], [46, 134, 150], [15, 109, 125], [7, 45, 55]];
  t = Math.max(0, Math.min(1, t));
  const x = t * (stops.length - 1);
  const i = Math.min(Math.floor(x), stops.length - 2);
  const f = x - i;
  const c = stops[i].map((v, k) => Math.round(v + (stops[i + 1][k] - v) * f));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

const PALETTE = ["#0f6d7d", "#bd7a33", "#6a5acd", "#b8556a", "#2c7a5b",
  "#127c8e", "#8aa0a8", "#5b7078", "#d08a4a", "#8f79d9", "#4f9d8b", "#a35d72",
  "#3f7f8c", "#c2a15a"];
const FONT = '"IBM Plex Sans","PingFang SC","Microsoft YaHei",system-ui,sans-serif';

function iconSvg(name, size = 16) {
  const body = (globalThis.ICONS && globalThis.ICONS[name]) || "";
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

function hydrateIcons(root = document) {
  root.querySelectorAll("[data-icon]").forEach((el) => {
    if (el.dataset.iconDone) return;
    if (el.tagName === "BUTTON" && el.textContent.trim()) {
      el.insertAdjacentHTML("afterbegin", iconSvg(el.dataset.icon));
    } else {
      el.innerHTML = iconSvg(el.dataset.icon);
    }
    el.dataset.iconDone = "1";
  });
  root.querySelectorAll("[data-icon-text]").forEach((el) => {
    if (el.dataset.iconDone) return;
    el.insertAdjacentHTML("afterbegin", iconSvg(el.dataset.iconText));
    el.dataset.iconDone = "1";
  });
}

const METRIC_LABEL = {
  degree: "度", in: "入度", out: "出度", betweenness: "介数",
  pagerank: "PageRank", closeness: "接近中心性", hub: "HITS 枢纽", authority: "HITS 权威", clustering: "局部聚集系数",
};

const METRIC_HELP = {
  degree: "<b>度</b>：直接相连的边数；有向图分入度和出度。",
  in: "<b>入度</b>：指向该节点的边数；越高说明被越多节点引用。",
  out: "<b>出度</b>：该节点指出去的边数；越高说明它越主动连接别人。",
  betweenness: "<b>介数</b>：经过该节点的最短路径比例；高介数说明它是网络里的“桥”。",
  pagerank: "<b>PageRank</b>：随机游走长期停留在该节点的概率，被重要节点指向会更高。",
  closeness: "<b>接近中心性</b>：到其他节点的距离越短越高；这里用调和形式 <code>H = Σ1/d</code>，断连节点按 0 贡献。",
  hub: "<b>HITS 枢纽</b>：指向很多好权威的节点；与 Authority 互相定义。",
  authority: "<b>HITS 权威</b>：被很多好枢纽指向的节点。",
};

const STRATEGY_HELP = {
  degree: "<b>初始度</b>：按原图度排序，先删连接最多的节点；模拟“知道枢纽在哪”。",
  betweenness: "<b>初始介数</b>：按原图介数排序，先删最短路径上的桥；模拟“知道哪里卡脖子”。",
  kcore: "<b>k-core 核数</b>：反复剥掉度小于 k 的节点，剩下的骨架的 k 就是核数；先删高核层，等于先拆网络最密的骨架。",
  random: "<b>随机删除</b>：作为对照基线，用来衡量针对性策略的收益。",
};

const MODEL_HELP = {
  ER: "<b>ER 随机网络</b>：每对节点以概率 p 相连，度分布近似泊松，聚集系数低。",
  WS: "<b>WS 小世界</b>：环上每点连 k 个邻居，以 p 重连；p 小高聚集长路径，p 中等呈小世界。",
  BA: "<b>BA 无标度</b>：每次加 m 条边并优先连接高度节点，度分布重尾，聚集系数低。",
  BBV: "<b>BBV 加权无标度</b>：按强度优先连接，并做局部强化，度分布更宽。",
  DHN: "<b>DHN 确定性层次</b>：三角形起步，每轮对每条边加一个新点连两端，形成层次结构。",
  KOSKK: "<b>KOSKK 社会网络</b>：三角闭合 + 局部强化 + 重连，模拟社会关系。",
  HK: "<b>Holme–Kim</b>：在 BA 优先连接上加入三角闭合；<code>p_tri=0</code> 退化为 BA，<code>p_tri</code> 越大局部三角越多、聚集系数越高。",
};

const TOPOLOGY_HELP = "<b>同配 r</b>：度相近的节点是否更愿意相连；<code>r>0</code> 同配（大度连大度，如社交网络），<code>r<0</code> 异配（枢纽连小节点，如电网/航空网），ER 基线接近 0。";

function updateExplain(data) {
  const box = $("#explain");
  if (!box) return;
  const view = activeView();
  box.innerHTML = (view && view.note) ? (view.note(state.params, data) || "") : "";
}

const GROUP_COLORS = PALETTE;

function groupColor(k) { return GROUP_COLORS[Math.abs(k) % GROUP_COLORS.length]; }

/* ---------------------------------------------------------------- 图 */
function initCy() {
  state.cy = cytoscape({
    container: $("#cy"),
    wheelSensitivity: 0.2,
    style: [
      { selector: "node", style: {
          "background-color": "data(color)", width: "data(size)", height: "data(size)",
          "border-width": "data(bw)", "border-color": "data(border)",
          label: "data(label)", "font-size": 9, color: "#13272e",
          "text-valign": "bottom", "text-margin-y": 3, "text-opacity": 0,
          "min-zoomed-font-size": 8,
      }},
      { selector: "edge", style: {
          width: 0.8, "line-color": "#c2cfd3", opacity: 0.32,
          "curve-style": "straight",
      }},
      { selector: "edge.faded", style: { opacity: 0.1 }},
      { selector: "node.hl", style: {
          "border-width": 3, "border-color": "#b4443f", "text-opacity": 1, "z-index": 99,
      }},
      { selector: "node:selected", style: {
          "border-width": 3, "border-color": "#0a3c47", "text-opacity": 1,
      }},
      { selector: "node.zoomlabel", style: {
          "text-opacity": 1, "font-size": 8, "text-max-width": 90,
          "text-wrap": "ellipsis", "text-background-color": "#ffffff",
          "text-background-opacity": 0.8, "text-background-padding": 1,
      }},
      { selector: "node.diff-unknown", style: {
          "background-color": "#c9d9dd", "border-color": "#ffffff", width: 6, height: 6,
      }},
      { selector: "node.diff-know", style: {
          "background-color": "#f1c21b", "border-color": "#ffffff", width: 9, height: 9,
      }},
      { selector: "node.diff-act", style: {
          "background-color": "#2c7a5b", "border-color": "#ffffff", width: 10, height: 10,
      }},
      { selector: "node.diff-new", style: { "border-color": "#0a5563", "border-width": 2 } },
      { selector: "node.removed", style: {
          "background-color": "#eef2f7", "border-color": "#93a5b9", "border-width": 1.2,
          width: 7, height: 7, "text-opacity": 0,
      }},
      { selector: "edge.removed", style: { opacity: 0.06 } },
      { selector: "edge.base", style: { opacity: 0.35 } },
      { selector: "node.lp-node", style: { "border-color": "#5b7078", "border-width": 1.5 } },
      { selector: "edge.hidden", style: {
          "line-color": "#bd7a33", "line-style": "dashed", width: 1.0, opacity: 0.4,
      }},
      { selector: "edge.pred-tp", style: {
          "line-color": "#2c7a5b", width: 2.6, opacity: 0.95, "line-style": "solid",
      }},
      { selector: "edge.pred-fp", style: {
          "line-color": "#b4443f", width: 2.0, opacity: 1, "line-style": "dashed",
      }},
      { selector: ".dim", style: { opacity: 0.08 }},
    ],
    layout: { name: "preset" },
  });

  if (new URLSearchParams(location.search).get("debug")) window.__cy = state.cy;

  state.showZoomLabels = localStorage.getItem("zoomLabels") !== "0";
  const toggle = $("#label-toggle");
  if (toggle) {
    toggle.checked = state.showZoomLabels;
    toggle.addEventListener("change", () => {
      state.showZoomLabels = toggle.checked;
      localStorage.setItem("zoomLabels", toggle.checked ? "1" : "0");
      applyZoomLabels();
    });
  }

  state.cy.on("zoom", () => {
    applyZoomLabels();
    scheduleRegion();
  });
  state.cy.on("pan", () => scheduleRegion());

  state.cy.on("dbltap", "node", (e) => {
    const n = e.target.data();
    const vid = Number(n.origId);
    const g = state.graph;
    const nbr = new Set([vid]);
    g.edges.forEach(([a, b]) => {
      if (a === vid) nbr.add(b);
      if (b === vid) nbr.add(a);
    });
    const nodes = g.nodes.filter((x) => nbr.has(x.id));
    const ids = new Set(nodes.map((x) => x.id));
    const edges = g.edges.filter(([a, b]) => ids.has(a) && ids.has(b));
    drawGraph({ ...g, nodes, edges, shown: nodes.length }, { ...state.rootOpts, subset: true });
    $("#graph-note").textContent = `邻域：${nodes.length} 个点（${n.label} 的 1 跳邻居）· 双击空白返回全图`;
  });

  state.cy.on("dbltap", (e) => {
    if (e.target === state.cy && state.rootGraph) {
      drawGraph(state.rootGraph, state.rootOpts || {});
      $("#graph-note").textContent = state.graphNote || "";
    }
  });

  state.cy.on("mouseover", "node", (e) => {
    const n = e.target.data();
    $("#graph-note").textContent = `${n.label}${n.value !== undefined ? " · " + fmt(n.value, 4) : ""}`;
  });
  state.cy.on("mouseout", "node", () => { $("#graph-note").textContent = state.graphNote || ""; });
  state.cy.on("tap", "node", (e) => {
    const n = e.target.data();
    $("#graph-note").textContent = `节点 ${n.label}${n.value !== undefined ? " · 指标值 " + fmt(n.value, 4) : ""}`;
    state.cy.elements().removeClass("dim");
    state.cy.elements().addClass("dim");
    e.target.closedNeighborhood().removeClass("dim");
    showNodeInfo(n);
  });
  state.cy.on("tap", (e) => {
    if (e.target === state.cy) {
      state.cy.$("node").unselect();
      state.cy.elements().removeClass("dim");
      showNodeInfo(null);
      $("#graph-note").textContent = state.graphNote || "";
    }
  });

  $("#search").addEventListener("input", (e) => {
    const q = e.target.value.trim().toLowerCase();
    state.cy.nodes().removeClass("hl");
    if (!q) return;
    state.cy.nodes().forEach((n) => {
      if ((n.data("label") || "").toLowerCase().includes(q)) n.addClass("hl");
    });
  });

  window.addEventListener("resize", () => {
    if (state.cy) state.cy.resize();
    state.charts.forEach((c) => c.resize());
  });
}

function drawGraph(g, opts = {}) {
  if (!g || !g.nodes.length) return;
  const box = $("#cy");
  const W = Math.max(box.clientWidth, 400), H = Math.max(box.clientHeight, 400);

  const vals = opts.colorByValue ? g.nodes.map((n) => n.value ?? 0) : null;
  const vmin = vals ? Math.min(...vals) : 0;
  const vmax = vals ? Math.max(...vals) : 1;

  const baseSize = opts.baseSize ?? 9;
  state.sizeByValue = !!opts.sizeByValue;
  state.baseSize = baseSize;
  const nodes = g.nodes.map((n) => {
    let color = "#0f6d7d";
    if (opts.colorByValue) color = ramp((n.value - vmin) / Math.max(vmax - vmin, 1e-9));
    if (opts.colorByGroup) color = groupColor(n.group ?? 0);
    if (opts.colorFn) color = opts.colorFn(n);
    let size = opts.sizeByValue ? baseSize + 14 * Math.sqrt((n.value - vmin) / Math.max(vmax - vmin, 1e-9)) : baseSize;
    if (opts.sizeFn) size = opts.sizeFn(n);
    const border = opts.borderFn ? opts.borderFn(n) : "#ffffff";
    const bw = opts.bw ? opts.bw(n) : 0.8;
    return { data: { ...n, origId: n.id, id: "n" + n.id, label: n.name, value: n.value, group: n.group,
                     color, size, border, bw } };
  });
  const faded = opts.fadeNodes || new Set();
  const edges = g.edges.map(([a, b]) => ({
    data: { id: `e${a}_${b}`, source: "n" + a, target: "n" + b },
    classes: (faded.has(a) || faded.has(b)) ? "faded" : "",
  }));

  state.cy.elements().remove();
  state.cy.add([...nodes, ...edges]);
  const xs = g.nodes.map((n) => n.x), ys = g.nodes.map((n) => n.y);
  const tf = {
    minx: Math.min(...xs), miny: Math.min(...ys),
    spanx: Math.max(Math.max(...xs) - Math.min(...xs), 1e-9),
    spany: Math.max(Math.max(...ys) - Math.min(...ys), 1e-9),
  };
  state.transform = tf;
  const positions = {};
  g.nodes.forEach((n) => {
    positions["n" + n.id] = {
      x: ((n.x - tf.minx) / tf.spanx) * W,
      y: ((n.y - tf.miny) / tf.spany) * H,
    };
  });
  state.cy.layout({ name: "preset", positions, fit: true, padding: 26 }).run();
  state.cy.fit(undefined, 26);

  state.graph = g;
  state.region.enabled = false;
  state.canvas = { W, H };
  state.colorScale = { vmin, vmax };
  state.shown = new Set(g.nodes.map((n) => n.id));
  if (!opts.subset) { state.rootGraph = g; state.rootOpts = opts; }
  state.graphNote = g.truncated ? `显示 ${g.shown}/${g.n} 个点（按度取前 ${g.shown}）` : `${g.n} 个点`;
  $("#graph-note").textContent = state.graphNote;
  const cyEl = $("#cy");
  if (cyEl) { cyEl.style.animation = "none"; void cyEl.offsetWidth; cyEl.style.animation = ""; }
  drawLegend(opts, vmin, vmax);
}

function applyZoomLabels() {
  const z = state.cy.zoom();
  state.cy.nodes().forEach((n) => {
    if (!state.showZoomLabels) { n.removeClass("zoomlabel"); return; }
    const big = (Number(n.data("size")) || 9) * z >= 20;
    n.toggleClass("zoomlabel", big);
  });
}

function stopDismantleAnim() {
  if (state.anim.timer) { clearInterval(state.anim.timer); state.anim.timer = null; }
}

function syncDismantleControl(p) {
  const r = $("#controls input[type=range]");
  if (r) {
    r.value = p;
    const v = r.parentElement.querySelector(".val");
    if (v) v.textContent = fmt(p, 2);
  }
}

function applyDismantle(p) {
  const D = state.dismantle;
  if (!D || !state.cy) return;
  const k = Math.round(p * D.n);
  const cut = new Set(D.order.slice(0, k));
  state.cy.batch(() => {
    state.cy.nodes().forEach((n) => n.toggleClass("removed", cut.has(Number(n.data("origId")))));
    state.cy.edges().forEach((e) => {
      const a = Number(e.source().data("origId")), b = Number(e.target().data("origId"));
      e.toggleClass("removed", cut.has(a) || cut.has(b));
    });
  });
  $("#graph-note").textContent = `已移除 ${k} / ${D.n} 个节点 · 滚轮放大看节点标签`;
}

function toggleDismantleAnim() {
  if (state.anim.timer) { stopDismantleAnim(); return; }
  if (!state.dismantle) return;
  let p = 0;
  state.anim.timer = setInterval(() => {
    p = Math.min(0.6, p + 0.006);
    state.params.p = Number(p.toFixed(3));
    applyDismantle(state.params.p);
    syncDismantleControl(state.params.p);
    if (p >= 0.6) stopDismantleAnim();
  }, 60);
}

function stopDiffusionAnim() {
  if (state.diffTimer) { clearInterval(state.diffTimer); state.diffTimer = null; }
}

function applyDiffusion(t) {
  const D = state.diffusion;
  if (!D || !state.cy) return;
  let know = 0, act = 0;
  state.cy.batch(() => {
    state.cy.nodes().forEach((n) => {
      const tk = Number(n.data("tk")), ta = Number(n.data("ta"));
      n.removeClass("diff-unknown diff-know diff-act diff-new");
      if (ta >= 0 && ta <= t) { n.addClass("diff-act"); act += 1; }
      else if (tk >= 0 && tk <= t) { n.addClass("diff-know"); know += 1; }
      else n.addClass("diff-unknown");
      if (tk === t || ta === t) n.addClass("diff-new");
    });
  });
  $("#graph-note").textContent = `第 ${t} 轮 · 知晓 ${know} · 行动 ${act}`;
  if (state.diffChart) {
    state.diffChart.setOption({ series: [{ markLine: { silent: true, symbol: "none",
      lineStyle: { color: "#13272e", type: "dashed", width: 1 },
      data: [{ xAxis: String(t) }] } }] });
  }
}

function toggleDiffusionAnim() {
  if (state.diffTimer) { stopDiffusionAnim(); return; }
  const D = state.diffusion;
  if (!D) return;
  let t = 0;
  applyDiffusion(t);
  state.diffTimer = setInterval(() => {
    t += 1;
    applyDiffusion(t);
    if (t >= D.maxT) stopDiffusionAnim();
  }, 650);
}

function stopLinkpredPlay() {
  if (state.lpTimer) { clearInterval(state.lpTimer); state.lpTimer = null; }
}

function syncLinkpredK(k) {
  const r = $("#controls input[type=range]");
  if (r) {
    r.value = k;
    const v = r.parentElement.querySelector(".val");
    if (v) v.textContent = String(k);
  }
}

function renderLinkpred(k) {
  const L = state.lp;
  if (!L || !state.cy) return;
  const cy = state.cy;
  cy.edges(".pred-tp, .pred-fp").remove();
  const shown = L.viz.pairs.slice(0, k);
  let tp = 0, fp = 0;
  shown.forEach((p) => {
    const u = L.map.get(p.u), v = L.map.get(p.v);
    if (u === undefined || v === undefined) return;
    if (p.label) tp += 1; else fp += 1;
    cy.add({ data: { id: `p${u}_${v}`, source: "n" + u, target: "n" + v },
             classes: p.label ? "pred-tp" : "pred-fp" });
  });
  const scanned = tp + fp;
  const set = (key, text) => {
    const elv = document.querySelector(`#lp-stats [data-k="${key}"]`);
    if (elv) elv.textContent = text;
  };
  set("k", String(scanned));
  set("tp", String(tp));
  set("fp", String(fp));
  set("prec", scanned ? `${(100 * tp / scanned).toFixed(0)}%` : "—");
  $("#graph-note").textContent = `预测前 ${scanned} 条：命中 ${tp}，误报 ${fp}；黄虚线为隐藏边`;
}

function toggleLinkpredPlay() {
  if (state.lpTimer) { stopLinkpredPlay(); return; }
  if (!state.lp) return;
  let k = Number(state.params.k) || 0;
  state.lpTimer = setInterval(() => {
    k = Math.min(120, k + 4);
    state.params.k = k;
    syncLinkpredK(k);
    renderLinkpred(k);
    if (k >= 120) stopLinkpredPlay();
  }, 90);
}

let regionTimer = null;

function scheduleRegion() {
  if (!state.region.enabled || state.region.loading) return;
  clearTimeout(regionTimer);
  regionTimer = setTimeout(loadRegion, 300);
}

async function loadRegion() {
  const cy = state.cy;
  if (!state.region.enabled || state.region.loading) return;
  if (cy.zoom() < 1.15 || state.shown.size >= 3000) return;

  const { W, H } = state.canvas;
  const tf = state.transform || { minx: 0, miny: 0, spanx: 1, spany: 1 };
  const ext = cy.extent();
  const bbox = [
    tf.minx + (ext.x1 / W) * tf.spanx,
    tf.miny + (ext.y1 / H) * tf.spany,
    tf.minx + (ext.x2 / W) * tf.spanx,
    tf.miny + (ext.y2 / H) * tf.spany,
  ];
  state.region.loading = true;
  try {
    const res = await fetch("/api/run", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ module: "region", network: state.region.network,
        metric: state.region.metric, bbox, known: [...state.shown] }),
    });
    const data = await res.json();
    if (data.error || !data.nodes || !data.nodes.length) return;
    addRegion(data);
  } catch (e) {
    /* 静默失败，不影响主视图 */
  } finally {
    state.region.loading = false;
  }
}

function addRegion(data) {
  const { W, H } = state.canvas;
  const { vmin, vmax } = state.colorScale;
  const eles = [];
  data.nodes.forEach((n) => {
    if (state.cy.getElementById("n" + n.id).length) return;
    const t = (Number(n.value) - vmin) / Math.max(vmax - vmin, 1e-9);
    const size = state.sizeByValue
      ? state.baseSize + 14 * Math.sqrt(Math.max(0, Math.min(1, t)))
      : state.baseSize;
    eles.push({ data: { ...n, origId: n.id, id: "n" + n.id, label: n.name,
      value: n.value, color: ramp(t), size, border: "#ffffff", bw: 0.8 },
      position: { x: ((n.x - (state.transform?.minx ?? 0)) / (state.transform?.spanx ?? 1)) * W,
                  y: ((n.y - (state.transform?.miny ?? 0)) / (state.transform?.spany ?? 1)) * H } });
    state.shown.add(n.id);
    state.graph.nodes.push(n);
  });
  data.edges.forEach(([a, b]) => {
    if (!state.cy.getElementById("n" + a).length || !state.cy.getElementById("n" + b).length) return;
    if (state.cy.getElementById(`e${a}_${b}`).length) return;
    eles.push({ data: { id: `e${a}_${b}`, source: "n" + a, target: "n" + b } });
    state.graph.edges.push([a, b]);
  });
  if (eles.length) {
    state.cy.add(eles);
    state.cy.nodes(".zoomlabel").removeClass("zoomlabel");
  }
  if (state.graph.truncated) {
    $("#graph-note").textContent =
      `已显示 ${state.shown.size} / ${state.graph.n} 个点（放大自动补充细节）`;
  }
}

function drawLegend(opts, vmin, vmax) {
  const box = $("#legend");
  box.innerHTML = "";
  if (opts.colorByValue) {
    box.appendChild(el("span", "", `低 ${fmt(vmin, Math.abs(vmin) >= 10 ? 0 : 3)}`));
    const bar = el("span", "");
    bar.style.cssText = "width:120px;height:6px;background:linear-gradient(90deg,#d0e2ff,#4f9aa8,#0f6d7d,#0a3c47)";
    box.appendChild(bar);
    box.appendChild(el("span", "", `高 ${fmt(vmax, Math.abs(vmax) >= 10 ? 0 : 3)}`));
  }
  if (opts.legend) {
    opts.legend.forEach(([label, color]) => {
      box.appendChild(el("span", "", `<span class="sw" style="background:${color}"></span>${label}`));
    });
  }
  if (opts.colorByGroup && !opts.colorFn && !opts.legend) {
    box.appendChild(el("span", "", `共 ${new Set(state.graph.nodes.map((n) => n.group)).size} 个社团，颜色区分`));
  }
}

/* ---------------------------------------------------------------- 控件 */
function makeField(spec, value, onChange) {
  const f = el("div", "field");
  const lab = el("label", "", spec.label);
  if (spec.help) { f.title = spec.help; lab.title = spec.help; }
  f.appendChild(lab);

  if (spec.type === "button") {
    const b = el("button", spec.variant === "ghost" ? "ghost" : "primary", spec.label);
    b.type = "button";
    b.addEventListener("click", () => { if (spec.onClick) spec.onClick(state.params); });
    f.appendChild(b);
    return f;
  }

  if (spec.type === "select") {
    const s = el("select");
    spec.options.forEach(([v, t]) => {
      const o = el("option", "", t);
      o.value = v;
      if (String(v) === String(value)) o.selected = true;
      s.appendChild(o);
    });
    if (spec.help) s.title = spec.help;
    s.addEventListener("change", () => onChange(s.value));
    f.appendChild(s);
  } else if (spec.type === "range") {
    const row = el("div");
    row.style.cssText = "display:flex;align-items:center;gap:8px";
    const r = el("input");
    r.type = "range"; r.min = spec.min; r.max = spec.max; r.step = spec.step; r.value = value;
    const v = el("span", "val", fmt(value, spec.step < 0.01 ? 3 : 2));
    r.addEventListener("input", () => { v.textContent = fmt(r.value, spec.step < 0.01 ? 3 : 2); onChange(Number(r.value)); });
    row.appendChild(r); row.appendChild(v);
    f.appendChild(row);
  } else {
    const i = el("input");
    i.type = "number";
    if (spec.min !== undefined) i.min = spec.min;
    if (spec.max !== undefined) i.max = spec.max;
    if (spec.step !== undefined) i.step = spec.step;
    if (spec.help) i.title = spec.help;
    i.value = value;
    i.addEventListener("change", () => onChange(Number(i.value)));
    f.appendChild(i);
  }
  return f;
}

function renderControls(specs) {
  const box = $("#controls");
  box.innerHTML = "";
  specs.forEach((spec) => {
    box.appendChild(makeField(spec, state.params[spec.key], (v) => {
      state.params[spec.key] = (spec.type === "select" && spec.numeric) ? Number(v) : v;
      if (spec.onChange) {
        spec.onChange(v);
      } else {
        // 滑块拖动时给长一点防抖，下拉/数字框更即时
        scheduleRun(spec.type === "range" ? 450 : 150);
      }
    }));
  });
}

/* ---------------------------------------------------------------- 图表/表 */
function addChart(title, option, hint) {
  const card = el("div", "chart-card");
  card.appendChild(el("h2", "", title));
  if (hint) card.appendChild(el("div", "hint", hint));
  card.style.setProperty("--i", String(state.charts.length % 4));
  const div = el("div", "chart");
  card.appendChild(div);
  $("#charts").appendChild(card);
  const chart = echarts.init(div);
  chart.setOption(option, { notMerge: true });
  state.charts.push(chart);
  return chart;
}

function addNarrative(title, items) {
  const card = el("div", "table-card narrative");
  card.appendChild(el("h2", "", title));
  const ul = el("ul");
  items.forEach((html) => ul.appendChild(el("li", "", html)));
  card.appendChild(ul);
  $("#tables").appendChild(card);
}

function addTable(title, headers, rows, onRow) {
  const card = el("div", "table-card");
  card.style.setProperty("--i", String($("#tables").children.length % 4));
  card.appendChild(el("h2", "", title));
  const t = el("table");
  const thead = el("thead");
  const tr = el("tr");
  headers.forEach((h) => tr.appendChild(el("th", "", h)));
  thead.appendChild(tr); t.appendChild(thead);
  const tbody = el("tbody");
  rows.forEach((row) => {
    const r = el("tr");
    row.forEach((c) => r.appendChild(el("td", "", c)));
    if (onRow) r.addEventListener("click", () => onRow(row));
    tbody.appendChild(r);
  });
  t.appendChild(tbody);
  card.appendChild(t);
  $("#tables").appendChild(card);
}

function showNodeInfo(n) {
  const box = $("#node-info");
  if (!n) {
    box.innerHTML = '<div class="ni-empty">点击左侧网络中的节点，查看全部指标值与排名</div>';
    return;
  }
  const d = state.lastData || {};
  const view = state.view;
  const rows = [["名称", n.label]];

  if (view === "metrics" && n.m_degree !== undefined) {
    const specs = [
      ["m_degree", "度", true], ["m_in", "入度", true], ["m_out", "出度", true],
      ["m_betweenness", "介数", false], ["m_pagerank", "PageRank", false],
      ["m_closeness", "接近中心性", false], ["m_clustering", "局部聚集", false],
      ["m_hub", "Hub", false], ["m_authority", "Authority", false],
    ];
    specs.forEach(([key, label, isInt]) => {
      const val = n[key];
      if (val === undefined || val === null) return;
      const num = Number(val);
      const rank = n[key.replace(/^m_/, "r_")];
      const text = isInt || Number.isInteger(num) ? String(num) : fmt(num, 4);
      rows.push([label, text, rank ? `第 ${rank} / ${d.summary ? d.summary.n : "?"}` : ""]);
    });
  } else if (n.value !== undefined) {
    const label = view === "metrics" ? (METRIC_LABEL[state.params.metric] || "指标值") : "度";
    const num = Number(n.value);
    const v = Number.isInteger(num) ? String(num)
      : Math.abs(num) >= 100 ? num.toFixed(1)
      : Math.abs(num) >= 1e-3 ? num.toFixed(5)
      : num.toExponential(2);
    rows.push([label, v]);
  }
  if (n.rank !== undefined && d.summary && view !== "metrics") rows.push(["指标排名", `#${n.rank} / ${d.summary.n}`]);
  if (n.degree !== undefined && n.degree !== n.value && view !== "metrics") rows.push(["度", n.degree]);
  if (n.group !== undefined) {
    if (view === "community") {
      const size = d.sizes ? d.sizes[n.group] : "?";
      rows.push(["所属社团", `C${n.group + 1}（${size} 人）`]);
    } else if (view === "dismantle") {
      rows.push(["状态", n.group ? "已移除" : "保留"]);
    }
  }

  box.innerHTML = '<h4>节点信息</h4><div class="ni-grid">' + rows.map(([k, v, hint]) =>
    `<div class="ni-item"><div class="k">${k}</div><div class="v">${v}</div>${
      hint ? `<div class="hint">${hint}</div>` : ""}</div>`).join("") + "</div>";
}

function showSkeleton() {
  const frag = document.createDocumentFragment();
  for (let i = 0; i < 2; i++) {
    const card = el("div", "skeleton-card");
    card.innerHTML = '<div class="sk-line" style="width:34%"></div>'
      + '<div class="sk-line" style="width:58%"></div>'
      + '<div class="sk-block"></div>';
    frag.appendChild(card);
  }
  $("#charts").appendChild(frag);
}

function clearResults() {
  state.charts.forEach((c) => { try { c.dispose(); } catch (e) {} });
  state.charts = [];
  $("#charts").innerHTML = "";
  $("#tables").innerHTML = "";
  const summary = $("#summary");
  if (summary) summary.innerHTML = "";
}

function addStats(items) {
  const host = $("#summary") || $("#charts");
  const box = el("div", "stats");
  items.forEach(([label, value, hint], i) => {
    const card = el("div", "stat");
    card.style.setProperty("--i", String(i));
    card.appendChild(el("div", "s-label", label));
    const v = el("div", "s-value");
    card.appendChild(v);
    countUp(v, value);
    if (hint) card.appendChild(el("div", "s-hint", hint));
    box.appendChild(card);
  });
  host.appendChild(box);
}

function baseOption(extra = {}) {
  const opt = Object.assign({
    animation: !reduceMotion(),
    animationDuration: state.chartMotion === false ? 220 : 560,
    animationEasing: "cubicOut",
    animationDurationUpdate: 200,
    animationEasingUpdate: "cubicOut",
    color: PALETTE,
    grid: { left: 52, right: 46, top: 34, bottom: 44, containLabel: true },
    tooltip: {
      trigger: "axis", backgroundColor: "#ffffff", borderColor: "#dfe9ec", borderWidth: 1,
      padding: [8, 10], extraCssText: "box-shadow:0 8px 24px rgba(16,40,48,.10);border-radius:8px;",
      textStyle: { color: "#13272e", fontFamily: FONT, fontSize: 12 },
      axisPointer: { lineStyle: { color: "#8aa0a8", type: "dashed" } },
    },
    textStyle: { fontFamily: FONT, fontSize: 11 },
  }, extra);
  if (extra.legend) {
    opt.legend = Object.assign({
      top: 0, right: 4, itemWidth: 12, itemHeight: 6, itemGap: 12,
      textStyle: { fontSize: 11, color: "#5b7078", fontFamily: FONT },
    }, extra.legend);
    opt.grid = Object.assign({}, opt.grid, { top: Math.max(opt.grid.top || 34, 54) });
  }
  return opt;
}

function axisX(name) {
  return Object.assign(axis(name), { nameLocation: "middle", nameGap: 30 });
}

function axis(name) {
  return {
    name,
    nameTextStyle: { fontSize: 11, color: "#5b7078", fontFamily: FONT },
    axisLabel: { fontSize: 10.5, color: "#5b7078", fontFamily: FONT },
    axisLine: { lineStyle: { color: "#dfe9ec" } },
    splitLine: { lineStyle: { color: "#eef4f5" } },
  };
}

/* ---------------------------------------------------------------- 自动运行 */
let runTimer = null;
let running = false;
let pendingRun = false;

function scheduleRun(delay = 150) {
  clearTimeout(runTimer);
  runTimer = setTimeout(() => { run(); }, delay);
}

/* ---------------------------------------------------------------- 数据 */
async function callApi(payload) {
  const res = await fetch("/api/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok || data.error) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

/* ---------------------------------------------------------------- 视图定义 */
function netsFor(view) {
  return Object.entries(state.meta.networks)
    .filter(([, v]) => v.modules.includes(view) && (view !== "rich" || v.has_time))
    .map(([k, v]) => [k, `${v.label}（${v.n} 点 / ${v.m} 边）`]);
}

function modelSelect() {
  return { key: "model", type: "select", label: "模型",
    options: Object.entries(state.meta.models).map(([k, v]) => [k, v.label]),
    onChange: (v) => { state.model = v; resetModelParams(); buildView(false); scheduleRun(0); } };
}

function modelHelp(model, key) {
  const t = {
    ER: { p: "每对节点连边的概率" },
    WS: { k: "环上每侧邻居数，平均度 = 2k", p: "重连概率：越大越随机" },
    BA: { m: "每个新节点带来的边数" },
    BBV: { m: "每个新节点带来的边数", delta: "优先连接强化强度" },
    DHN: { t: "层数；总节点数随层数增长（1095 / 2187 …）" },
    HK: { m: "每个新节点带来的边数", p_tri: "三角闭合概率：越大越聚集" },
    KOSKK: { m: "每个新节点的邻居数", p_tri: "三角闭合概率", delta: "强化强度" },
    HK: { m: "每个新节点的连边数", p_tri: "三角闭合概率：越大聚集越强" },
  }[model] || {};
  return t[key] || "该模型的生成参数";
}

function modelParamFields() {
  return MODEL_FIELDS[state.model].map(([key, label, def, min, max, step]) => ({
    key, type: "number", label, min, max, step, help: modelHelp(state.model, key),
  }));
}

function instanceSig(inst) {
  return JSON.stringify({ model: inst.model, params: inst.params, seed: Number(inst.seed) });
}

function addInstance(inst) {
  const sig = instanceSig(inst);
  const hit = state.instances.find((x) => instanceSig(x) === sig);
  if (hit) {
    hit.n = inst.n; hit.m = inst.m; state.activeId = hit.id;
  } else {
    const item = { ...inst, id: "i" + Date.now() + Math.random().toString(16).slice(2, 6) };
    state.instances.push(item);
    state.activeId = item.id;
  }
  renderInstances();
}

function activeInstance() {
  return state.instances.find((x) => x.id === state.activeId) || state.instances[0] || null;
}

function renderInstances() {
  const box = $("#instances");
  if (!box) return;
  box.innerHTML = "";
  if (state.view !== "exp2" || !state.instances.length) return;
  state.instances.forEach((inst) => {
    const chip = el("span", "instance-chip" + (inst.id === state.activeId ? " active" : ""));
    chip.appendChild(el("span", "", `${inst.model} · ${inst.n ?? "?"} 点`));
    const x = el("span", "x", "×");
    x.title = "移除这个实例";
    x.addEventListener("click", (e) => {
      e.stopPropagation();
      state.instances = state.instances.filter((y) => y.id !== inst.id);
      if (state.activeId === inst.id) state.activeId = state.instances[0]?.id || null;
      renderInstances();
      if (state.view === "exp2") scheduleRun(0);
    });
    chip.appendChild(x);
    chip.title = `${inst.model} ${JSON.stringify(inst.params)} seed=${inst.seed}`;
    chip.addEventListener("click", () => {
      state.activeId = inst.id;
      state.model = inst.model;
      state.params = { ...inst.params, seed: Number(inst.seed), model: inst.model };
      renderInstances();
      if (state.view === "exp2") {
        buildView(false);      // 重建参数表单（模型可能不同）
        scheduleRun(0);
      }
    });
    box.appendChild(chip);
  });
}

function ensureInstance() {
  const act = activeInstance();
  if (act) return act;
  if (state.instance) return state.instance;
  if (!MODEL_FIELDS[state.model]) state.model = "ER";
  MODEL_FIELDS[state.model].forEach(([k, , def]) => {
    if (state.params[k] === undefined) state.params[k] = def;
  });
  const params = {};
  MODEL_FIELDS[state.model].forEach(([k]) => { params[k] = Number(state.params[k]); });
  state.instance = { model: state.model, params, seed: Number(state.params.seed ?? 42) };
  return state.instance;
}

function resetModelParams() {
  MODEL_FIELDS[state.model].forEach(([key, , def]) => { state.params[key] = def; });
  state.params.seed = state.params.seed ?? 42;
}

const VIEWS = {
  metrics: {
    title: "结构指标",
    desc: "选一个中心性/度指标：左侧按指标值着色，右侧看分布与 Top10。",
    controls: () => {
      const net = state.params.network || "london_transport";
      const directed = !!state.meta.networks[net]?.directed;
      const metricOpts = [["degree", "度"],
        ...(directed ? [["in", "入度"], ["out", "出度"]] : []),
        ["betweenness", "介数"], ["pagerank", "PageRank"], ["closeness", "接近中心性"],
        ["clustering", "局部聚集系数"], ["hub", "HITS 枢纽"], ["authority", "HITS 权威"]];
      return [
        { key: "network", type: "select", label: "网络", options: netsFor("metrics"),
          help: "切换网络会重新计算全部结构指标",
          onChange: (v) => {
            state.params.network = v;
            if (!state.meta.networks[v].directed && ["in", "out"].includes(state.params.metric)) {
              state.params.metric = "degree";
            }
            buildView(false);
            scheduleRun(0);
          } },
        { key: "metric", type: "select", label: "指标", options: metricOpts,
          help: "只切换右侧分布图、Top10 和左图着色；节点信息始终显示全部指标",
          onChange: (v) => { state.params.metric = v; updateExplain(); scheduleRun(150); } },
      ];
    },
    defaults: { network: "london_transport", metric: "degree" },
    note: (p) => METRIC_HELP[p.metric] || "",
    payload: (p) => ({ module: "metrics", ...p }),
    render(d) {
      addStats([
        ["节点 V", d.summary.n.toLocaleString("en-US"), "网络规模"],
        ["边 E", d.summary.m.toLocaleString("en-US"), d.summary.directed ? "有向网络" : "无向网络"],
        ["平均度", fmt(d.summary.avg_degree, 2), "2E / V"],
        ["平均路径", fmt(d.summary.avg_path_lcc, 2), "LCC 内"],
      ]);
      drawGraph(d.graph, { colorByValue: true, baseSize: 7 });
      state.region = { enabled: !!d.region, network: d.network, metric: d.metric, loading: false };
      const heavy = ["degree", "in", "out", "betweenness", "pagerank", "hub", "authority"].includes(d.metric);
      addChart(`${METRIC_LABEL[d.metric] || d.metric} 分布`, baseOption({
        xAxis: Object.assign(axisX("指标值"), { type: heavy ? "log" : "value" }),
        yAxis: Object.assign(axis("节点数"), { type: heavy ? "log" : "value" }),
        series: [{ type: "line", showSymbol: true, symbolSize: 3, smooth: false,
          data: heavy ? logPairs(d.hist) : d.hist.x.map((x, i) => [x, d.hist.y[i]]),
          lineStyle: { width: 1.4, color: "#0f6d7d" }, itemStyle: { color: "#0f6d7d" },
          areaStyle: { opacity: 0.1, color: "#0f6d7d" } }],
      }), heavy
        ? "横轴＝指标值，纵轴＝节点数（双对数）；曲线越接近直线，重尾越明显"
        : "横轴＝指标值，纵轴＝节点数；峰越窄说明取值越集中");
      const topChart = addChart("Top10", baseOption({
        grid: { left: 110, right: 76, top: 20, bottom: 30 },
        xAxis: Object.assign(axisX(""), { type: "value" }),
        yAxis: Object.assign(axis(""), { type: "category", inverse: true,
          data: d.top.map((t) => t.name.length > 14 ? t.name.slice(0, 14) + "…" : t.name) }),
        series: [{ type: "bar", data: d.top.map((t) => t.value), itemStyle: { color: "#0f6d7d" },
          label: { show: true, position: "right", color: "#5b7078", fontSize: 11,
            formatter: (p) => fmt(p.value, p.value >= 10 ? 0 : 3) } }],
        tooltip: { trigger: "item", formatter: (p) => {
          const t = d.top[p.dataIndex];
          return `${t.name}<br/>${d.metric}: ${fmt(t.value, 4)}`;
        } },
      }), "柱长为选定指标值；点击柱子可在左图定位并查看节点全部指标");
      topChart.on("click", (p) => {
        const name = d.top[p.dataIndex].name;
        state.cy.elements().removeClass("hl");
        const hit = state.cy.nodes().filter((x) => x.data("label") === name);
        if (hit.length) {
          hit.addClass("hl").select();
          state.cy.animate({ center: { eles: hit }, zoom: 1.3 }, { duration: 260 });
          showNodeInfo(hit[0].data());
        } else {
          showNodeInfo({ label: name, value: d.top[p.dataIndex].value });
        }
      });
      addTable("网络概况", ["V", "E", "有向", "LCC", "平均度", "密度", "聚集系数", "平均路径"], [[
        d.summary.n, d.summary.m, d.summary.directed ? "是" : "否", d.summary.lcc_n,
        fmt(d.summary.avg_degree, 2), fmt(d.summary.density, 4),
        fmt(d.summary.clustering_global, 3), fmt(d.summary.avg_path_lcc, 2),
      ]]);
      addNarrative("指标释义与读法", [
        "<b>度</b>：直接相连的边数；有向图分入度（被指向）和出度（指向别人）。",
        "<b>介数</b>：经过该节点的最短路径比例，高介数说明它是“桥”，删掉最影响连通。",
        "<b>PageRank</b>：随机游走长期停留在该节点的概率，被重要节点指向会更高。",
        "<b>接近中心性</b>：到其他节点的平均距离越短越高；这里用调和形式（H = Σ1/d），断连节点按 0 贡献处理。",
        "<b>HITS</b>：Hub 指向很多好权威，Authority 被很多好 Hub 指向，两者互相定义。",
        "<b>局部聚集系数</b>：某节点的邻居之间实际连边 / 可能连边；全局 C 是它的平均。",
        "分布图看形状：双对数下近似直线＝重尾；在某个值后陡降＝窄分布。",
        "点击节点可看全部指标与排名；右上角指标下拉只切换图表，不改变节点面板。",
        "wiki 网络有 4604 点，先按度显示前 600 个；放大后按视野自动补点（最多 3000）。",
        "概况表：V/E＝节点/边数，LCC＝最大连通分量节点数，密度＝实际边/可能边，C/L 只在 LCC 内计算。",
      ]);
    },
  },

  rich: {
    title: "富者越富",
    desc: "按时间切分：历史度越高，观察窗内人均新增边是否越多。α≈1 表示线性优先连接。",
    controls: () => [
      { key: "network", type: "select", label: "网络", options: netsFor("rich"),
        help: "只列出带时间戳、可做时间切片的网络" },
    ],
    defaults: { network: "email_eu_core_temporal" },
    noGraph: true,
    payload: (p) => ({ module: "rich", network: p.network }),
    render(d) {
      state.cy.elements().remove(); $("#graph-note").textContent = "该实验基于时间戳统计，不绘制静态拓扑";
      const pct = (x) => fmt(x * 100, 1) + "%";
      const lift = (x, q) => fmt(x / q, 1) + "×";
      addStats([
        ["α（拟合斜率）", fmt(d.alpha, 3), "≈1 表示线性优先连接"],
        ["拟合 R²", fmt(d.r2, 3), "越高越接近幂律"],
        ["头部 1% 新边占比", pct(d.top1pct_share), `均匀基线 1% 的 ${lift(d.top1pct_share, 0.01)}`],
        ["头部 5% 新边占比", pct(d.top5pct_share), `均匀基线 5% 的 ${lift(d.top5pct_share, 0.05)}`],
        ["头部 10% 新边占比", pct(d.top10pct_share), `均匀基线 10% 的 ${lift(d.top10pct_share, 0.10)}`],
        ["新边 Gini", fmt(d.gini, 3), "0=完全均匀，1=完全集中"],
      ]);
      addChart("R(k) vs 历史度", baseOption({
        xAxis: Object.assign(axisX("历史度 k"), { type: "log" }),
        yAxis: Object.assign(axis("人均新增边 R(k)"), { type: "log" }),
        series: [{
          type: "line", symbolSize: 7, lineStyle: { width: 2, color: "#0f6d7d" },
          itemStyle: { color: "#0f6d7d" },
          data: d.bins.map((b) => [Math.sqrt(b.lo * (b.hi || b.lo * 2)), b.R_k]),
        }],
      }), "横轴＝历史度 k，纵轴＝观察窗内人均新增边 R(k)；双对数下斜率即 α"
        + (d.binning === "quantile" ? "；样本较少，按历史度等频分箱" : ""));
      addTable("分箱统计", ["度区间", "节点数", "新增边", "人均 R(k)", "新边占比"],
        d.bins.map((b) => [`${b.lo}–${b.hi || "+"}`, b.n_k, fmt(b.dE_k, 0), fmt(b.R_k, 3), fmt(b.pi_k, 4)]));
      addNarrative("怎么读", [
        "把带时间戳的边切成<b>历史窗</b>和<b>观察窗</b>：k 是历史窗里的度，R(k) 是该度分箱在观察窗内的人均新增边。",
        "<b>α</b> 是 log R(k) 对 log k 的斜率：α≈1 表示新增连接与历史度成正比（线性优先连接）；α>1 富者越富更强。",
        "<b>R²</b> 是拟合优度，点少或区间窄时不要过度解读。",
        `即使不看斜率，头部 1% / 5% / 10% 的节点分别拿走 <b>${pct(d.top1pct_share)}</b> / <b>${pct(d.top5pct_share)}</b> / <b>${pct(d.top10pct_share)}</b> 的新边，是均匀基线的 ${lift(d.top1pct_share, 0.01)} / ${lift(d.top5pct_share, 0.05)} / ${lift(d.top10pct_share, 0.10)}。`,
        `新边 Gini 为 <b>${fmt(d.gini, 3)}</b>；固定分箱极差 ${fmt(d.max_min_ratio, 0)}×，但最低分箱样本少，极差只作参考。`,
        d.binning === "quantile"
          ? "该网络节点较少，固定 2 的幂分箱会出现很多 1 个点的小箱，所以改用等频分箱：每箱节点数尽量相同，横轴范围不等宽，斜率仍可比较。"
          : "分箱按 2 的幂划分；每个箱至少 " + (d.min_nodes || 5) + " 个节点才参与拟合。",
        "只有带时间戳的网络（如 EU 邮件、医院接触）能算；普通静态网络不会出现在下拉里。",
      ]);
    },
  },

  dismantle: {
    title: "网络瓦解",
    desc: "四种删除顺序：随机 / 初始度 / 初始介数 / 核数。点“播放删除过程”可看网络逐步被打散。",
    controls: () => [
      { key: "network", type: "select", label: "网络", options: netsFor("dismantle") },
      { key: "strategy", type: "select", label: "着色策略", options: [["degree", "初始度"], ["betweenness", "初始介数"], ["kcore", "核数"], ["random", "随机"]],
        help: "度=优先删高连接节点；介数=优先删桥节点；核数=优先删高 k-core 层；随机=对照组",
        onChange: (v) => { state.params.strategy = v; updateExplain(); scheduleRun(0); } },
      { key: "p", type: "range", label: "已移除比例 p", min: 0, max: 0.6, step: 0.01,
        help: "拖动会重新计算；用“播放”可本地回放已有删除顺序" },
      { key: "_play", type: "button", label: "播放 / 暂停", onClick: () => toggleDismantleAnim() },
      { key: "_reset", type: "button", variant: "ghost", label: "回到 p=0", onClick: () => {
        stopDismantleAnim();
        state.params.p = 0;
        syncDismantleControl(0);
        applyDismantle(0);
      } },
    ],
    defaults: { network: "polblogs", strategy: "degree", p: 0.1 },
    note: (p) => STRATEGY_HELP[p.strategy] || "",
    payload: (p) => ({ module: "dismantle", ...p }),
    render(d) {
      state.dismantle = { order: d.order || [], n: d.meta.n };
      drawGraph(d.graph, { legend: [["保留", "#0f6d7d"], ["已移除", "#d8e4e7"]] });
      applyDismantle(Number(state.params.p));

      const colors = { random: "#8aa0a8", degree: "#0f6d7d", betweenness: "#b4443f", kcore: "#bd7a33" };
      const names = { random: "随机", degree: "初始度", betweenness: "初始介数", kcore: "核数" };
      addChart("S(p) 曲线", baseOption({
        legend: { top: 0, textStyle: { fontSize: 11 } },
        xAxis: Object.assign(axisX("已移除比例 p"), { type: "value", max: 0.6 }),
        yAxis: Object.assign(axis("最大连通分量占比 S"), { type: "value", max: 1 }),
        series: Object.keys(d.curves).map((k) => ({
          name: names[k], type: "line", showSymbol: false, lineStyle: { width: 2, color: colors[k] },
          itemStyle: { color: colors[k] },
          data: d.curves[k].p.map((x, i) => [x, d.curves[k].S[i]]),
        })),
      }), `横轴＝删除比例 p，纵轴＝剩余最大连通分量占比 S${d.betweenness_note ? `；介数口径：${d.betweenness_note}` : ""}`);
      addNarrative("怎么读 S(p)", [
        "p=0.1 表示按当前策略删掉 10% 的节点；S 是剩下最大的连通分量占原图比例。",
        "<b>p50 / p90</b>：S 跌破 0.5 / 0.1 时所需的删除比例，越小说明瓦解越快。",
        "<b>AUC</b> 是 S(p) 曲线下面积（0–1），越小表示整体瓦解越高效。",
        "灰色随机曲线是基线；蓝/红/橙与它的差距就是针对性攻击（按度/介数/核数）的收益。",
        "“播放”只是把已有删除顺序演出来，不会重新计算，也不改变右侧曲线。",
      ]);
      addNarrative("对比分析", dismantleNarrative(d));
      addTable("关键数值", ["策略", "AUC", "p50", "p90", "S(5%)", "S(10%)", "S(20%)"],
        Object.entries(d.summary).map(([k, s]) => [names[k], fmt(s.auc, 3), fmt(s.p50, 3), fmt(s.p90, 3),
          fmt(s.S05, 3), fmt(s.S10, 3), fmt(s.S20, 3)]));
    },
  },

  linkpred: {
    title: "链路预测",
    desc: "隐藏一部分边，用 CN / Jaccard / AA 给候选对打分；图上黄虚线是隐藏边，绿边预测正确、红边预测错误。",
    controls: () => [
      { key: "network", type: "select", label: "网络", options: netsFor("linkpred") },
      { key: "holdout", type: "select", label: "隐藏比例", numeric: true, options: [[0.1, "10%"], [0.2, "20%"]],
        help: "隐藏边比例；越大训练信息越少，预测越难" },
      { key: "algorithm", type: "select", label: "打分算法", options: [["AA", "AA"], ["CN", "CN"], ["Jaccard", "Jaccard"]],
        help: "CN 共同邻居；Jaccard 归一化共同邻居；AA 给低度共同邻居更高权重" },
      { key: "k", type: "range", label: "显示前 K 条预测", min: 0, max: 120, step: 4,
        help: "按得分从高到低揭示前 K 条，不重新计算分数",
        onChange: (v) => { state.params.k = Number(v); renderLinkpred(Number(v)); } },
      { key: "_play", type: "button", label: "播放 / 暂停", onClick: () => toggleLinkpredPlay() },
    ],
    defaults: { network: "air500", holdout: 0.1, algorithm: "AA", k: 20 },
    payload: (p) => ({ module: "linkpred", ...p }),
    render(d) {
      state.lp = { viz: d.viz, map: new Map((d.graph.orig || d.graph.nodes.map((n) => n.id)).map((v, i) => [v, i])) };
      drawGraph(d.graph, {
        baseSize: 5,
        legend: [["训练边", "#c2cfd3"], ["隐藏边", "#bd7a33"], ["预测正确", "#2c7a5b"], ["预测错误", "#b4443f"]],
      });
      const cand = new Set();
      d.viz.pairs.forEach((p) => {
        const u = state.lp.map.get(p.u), v = state.lp.map.get(p.v);
        if (u !== undefined) cand.add(u);
        if (v !== undefined) cand.add(v);
      });
      state.cy.edges().addClass("base");
      state.cy.nodes().forEach((n) => n.toggleClass("lp-node", cand.has(Number(n.data("origId")))));
      const hidden = d.viz.hidden
        .map(([u, v]) => [state.lp.map.get(u), state.lp.map.get(v)])
        .filter(([u, v]) => u !== undefined && v !== undefined && cand.has(u) && cand.has(v));
      state.cy.add(hidden.slice(0, 4000).map(([u, v]) => ({
        data: { id: `h${u}_${v}`, source: "n" + u, target: "n" + v }, classes: "hidden",
      })));
      const focus = state.cy.nodes().filter((n) => cand.has(Number(n.data("origId"))));

      const stats = el("div", "stats");
      stats.id = "lp-stats";
      [["k", "已扫描", "0"], ["tp", "预测正确", "0"], ["fp", "预测错误", "0"], ["prec", "精确率", "—"]]
        .forEach(([key, label, val]) => {
          const card = el("div", "stat");
          card.appendChild(el("div", "s-label", label));
          const v = el("div", "s-value", val);
          v.dataset.k = key;
          card.appendChild(v);
          stats.appendChild(card);
        });
      $("#charts").appendChild(stats);

      renderLinkpred(Number(state.params.k));
      state.cy.resize();
      if (focus.length > 1) state.cy.fit(focus, 40);
      $("#graph-note").textContent = `训练图（已移除隐藏边）· 算法 ${d.viz.algorithm}`;

      const algs = Object.keys(d.algorithms);
      const aucs = algs.map((a) => d.algorithms[a].auc_mean);
      const aps = algs.map((a) => d.algorithms[a].ap_mean);
      const aucStd = algs.map((a) => d.algorithms[a].auc_std);
      const apStd = algs.map((a) => d.algorithms[a].ap_std);
      const errBar = (name, offset) => ({
        name, type: "custom", silent: true, z: 5,
        data: algs.map((a, i) => [i]),
        renderItem: (params, api) => {
          const i = api.value(0);
          const vals = offset < 0 ? aucs : aps;
          const stds = offset < 0 ? aucStd : apStd;
          const low = vals[i] - stds[i], high = vals[i] + stds[i];
          const w = api.size([1, 0])[0];
          const x = api.coord([i, 0])[0] + w * offset;
          const y1 = api.coord([i, low])[1], y2 = api.coord([i, high])[1];
          const cap = 5;
          return { type: "group", children: [
            { type: "line", shape: { x1: x, y1, x2: x, y2 }, style: { stroke: "#13272e", lineWidth: 1.2 } },
            { type: "line", shape: { x1: x - cap, y1, x2: x + cap, y2: y1 }, style: { stroke: "#13272e", lineWidth: 1.2 } },
            { type: "line", shape: { x1: x - cap, y1: y2, x2: x + cap, y2: y2 }, style: { stroke: "#13272e", lineWidth: 1.2 } },
          ] };
        },
      });
      addChart("AUC / AP", baseOption({
        legend: { top: 0, data: ["AUC", "AP"] },
        xAxis: Object.assign(axisX(""), { type: "category", data: algs }),
        yAxis: Object.assign(axis("得分"), { type: "value", min: 0.5, max: 1 }),
        tooltip: { trigger: "item", formatter: (p) => {
          const a = algs[p.dataIndex];
          const std = p.seriesName === "AUC" ? d.algorithms[a].auc_std : d.algorithms[a].ap_std;
          return `${a} · ${p.seriesName}<br/>${fmt(p.value, 4)} ± ${fmt(std, 4)}`;
        } },
        series: [
          { name: "AUC", type: "bar", data: aucs, itemStyle: { color: "#0f6d7d" },
            label: { show: true, position: "top", lineHeight: 12, fontSize: 11,
              formatter: (p) => `${fmt(p.value, 3)}\n±${fmt(d.algorithms[algs[p.dataIndex]].auc_std, 3)}` } },
          { name: "AP", type: "bar", data: aps, itemStyle: { color: "#6929c4" },
            label: { show: true, position: "top", lineHeight: 12, fontSize: 11,
              formatter: (p) => `${fmt(p.value, 3)}\n±${fmt(d.algorithms[algs[p.dataIndex]].ap_std, 3)}` } },
          errBar("AUC 误差", -0.2),
          errBar("AP 误差", 0.2),
        ],
      }), "柱为 5 次重复均值；柱顶 ± 与黑色误差线为 1 个标准差（5 次重复）");
      addTable("数据", ["网络", "V", "E", "测试边"], [[d.network, d.n, d.m, d.test_edges]]);
      addNarrative("怎么读", [
        "把 10%（或 20%）的边藏起来当正例，训练图里去掉它们；再从非边里抽等量负例。",
        "<b>AUC</b>＝随机取一条正例和一条负例，正例得分更高的概率；<b>AP</b>＝按得分排序时正例精确率的均值。",
        "左图：黄虚线是隐藏边（真实存在但训练时看不到），绿色是预测正确，红色是预测错误。",
        "前 K 条按分数从高到低揭示；“已扫描 / 正确 / 错误 / 精确率”随之更新。",
        "AUC/AP 越高越好；AP 更看头部，适合“只推荐前几条”的场景。",
        "换算法或隐藏比例会重新打分；拖动 K 只改变揭示数量。",
        "数据表：V/E 是网络规模，测试边＝被隐藏的正例数量，也就是评估用的“标准答案”条数。",
      ]);
    },
  },

  community: {
    title: "社团划分",
    desc: "度校正随机块模型（SBM），自动定社团数；颜色区分社团，右侧看规模分布。",
    controls: () => [
      { key: "network", type: "select", label: "网络", options: netsFor("community") },
      { key: "seed", type: "number", label: "种子", min: 1, max: 9999, step: 1,
        help: "SBM 的随机初始化；开启稳定性评估时固定跑 1–5 号种子" },
      { key: "stability", type: "select", label: "稳定性评估", options: [["off", "关闭（单种子）"], ["on", "5 个种子（较慢）"]],
        help: "额外跑 5 个种子，给出 NMI 与 B/Q 的波动范围" },
    ],
    defaults: { network: "netscience", seed: 1, stability: "off" },
    payload: (p) => ({ module: "community", ...p }),
    render(d) {
      drawGraph(d.graph, { colorByGroup: true });
      addChart("社团规模", baseOption({
        xAxis: Object.assign(axisX("社团编号"), { type: "category", data: d.sizes.map((_, i) => i + 1) }),
        yAxis: Object.assign(axis("节点数"), { type: "value" }),
        series: [{ type: "bar", data: d.sizes, itemStyle: { color: "#0f6d7d" } }],
      }), "柱高＝社团节点数；编号按 SBM 块顺序，不代表重要性");
      if (d.stability) {
        addStats([
          ["NMI 均值", fmt(d.stability.nmi_mean, 3), "两次划分的平均重合度（1=完全一致）"],
          ["NMI 最小", fmt(d.stability.nmi_min, 3), "最不一致的一对种子"],
          ["B 范围", `${d.stability.B_range[0]}–${d.stability.B_range[1]}`, "5 个种子的社团数"],
          ["Q 范围", `${fmt(d.stability.Q_range[0], 3)}–${fmt(d.stability.Q_range[1], 3)}`, "5 个种子的模块度"],
        ]);
        addTable("5 个种子的逐次结果", ["种子", "社团数 B", "模块度 Q", "描述长度"],
          d.stability.runs.map((r) => [r.seed, r.B, fmt(r.Q, 4), fmt(r.description_length, 1)]));
        addNarrative("稳定性", [
          "<b>NMI</b>（标准化互信息）：两次划分的吻合程度，1 表示完全一致，0 表示与随机无关。",
          "均值高、最小值也不低，说明社团结构稳定；最小值明显偏低说明某些种子会给出很不一样的划分。",
          "B 范围 / Q 范围给出 5 个种子的社团数与模块度波动；范围宽说明该网络的社团边界本身模糊。",
          "关闭稳定性时只跑当前种子，结果快但看不出随机性。",
        ]);
      }
      addTable("划分结果", ["社团数 B", "模块度 Q", "种子", "LCC 点数", "覆盖率"],
        [[d.B, fmt(d.Q, 4), d.seed, d.meta.n, fmt(d.meta.coverage, 3)]]);
      addNarrative("怎么读", [
        "SBM 把节点分成若干块，使块内连接多、块间连接少，并自动决定社团数 B。",
        "<b>模块度 Q</b>：一般 >0.3 说明社团结构明显；但 Q 的高低依赖网络，不宜跨网络直接比较。",
        "规模图看分布是否均衡；出现一个超大社团时，可能是分辨率或模型选择不合适。",
        "换种子看 B 和 Q 是否稳定——变化大说明该网络的社团边界本身模糊。",
        "节点面板会显示所属社团和规模；颜色只用于区分，没有顺序含义。",
        "覆盖率＝LCC 节点数 / 原图节点数，说明这次划分实际覆盖了多少节点。",
      ]);
    },
  },

  models: {
    title: "模型构建",
    desc: "选模型和参数生成网络，左侧查看拓扑；实验二其余模块沿用这里的模型与参数。",
    controls: () => [modelSelect(), ...modelParamFields(),
      { key: "seed", type: "number", label: "种子", min: 1, max: 9999, step: 1,
        help: "固定种子才能复现同一个网络；换种子得到同分布的另一张图" }],
    defaults: {},
    note: () => MODEL_HELP[state.model] || "",
    payload(p) {
      const params = {};
      MODEL_FIELDS[state.model].forEach(([k]) => { params[k] = Number(state.params[k]); });
      return { module: "models", model: state.model, params, seed: Number(p.seed) };
    },
    render(d) {
      state.instance = { model: d.model, params: d.params, seed: d.seed };
      addInstance({ model: d.model, params: d.params, seed: d.seed, n: d.n, m: d.m });
      $("#desc").textContent = `当前网络：${d.model} · ${d.n} 点 / ${d.m} 边 · 种子 ${d.seed}；鲁棒性/扩散分析当前选中实例，拓扑特性并列比较所有实例`;
      drawGraph(d.graph, { colorByValue: true, baseSize: 7 });
      const pairs = d.degree.x.map((x, i) => [x, d.degree.count[i]])
        .filter(([x, y]) => x > 0 && y > 0);
      const narrow = pairs.length > 0 && pairs[pairs.length - 1][0] / Math.max(pairs[0][0], 1) < 20;
      addChart("度分布", narrow
        ? baseOption({
            xAxis: Object.assign(axisX("度"), { type: "category", data: pairs.map((p) => p[0]) }),
            yAxis: Object.assign(axis("节点数"), { type: "value" }),
            series: [{ type: "bar", data: pairs.map((p) => p[1]), itemStyle: { color: "#0f6d7d" } }],
          })
        : baseOption({
            xAxis: Object.assign(axisX("度"), { type: "log" }),
            yAxis: Object.assign(axis("节点数"), { type: "log" }),
            series: [{ type: "line", showSymbol: true, symbolSize: 3, data: pairs,
              lineStyle: { width: 1.4 }, areaStyle: { opacity: 0.08 } }],
          }),
        narrow ? "全图统计（度分布较窄，用线性坐标）" : "全图统计（双对数）");
      addTable("模型信息", ["模型", "V", "E", "平均度", "参数"],
        [[d.model, d.n, d.m, fmt(d.avg_degree, 2), JSON.stringify(d.params)]]);
      addNarrative("模型与参数", [
        "<b>ER</b>：每对节点以概率 p 相连，度分布近似泊松，聚集系数低。",
        "<b>WS</b>：环上每点连 k 个邻居，以 p 重连；p 小→高聚集长路径，p 中等→小世界。",
        "<b>BA</b>：每次加 m 条边并优先连接高度节点，度分布出现重尾，聚集系数低。",
        "<b>HK</b>：在 BA 之上以 p_tri 做三角闭合；p_tri=0 退化为 BA，p_tri 越大聚集系数越高。",
        "<b>BBV</b>：带权优先连接，度分布更宽；<b>DHN / KOSKK</b> 是动态增长/重连模型。",
        "看度分布：窄而集中≈泊松/随机；双对数近似直线≈重尾。",
        "改参数会自动生成新实例并出现在顶部 chip；拓扑特性页可把多个实例并列比较。",
      ]);
    },
  },

  topology: {
    title: "拓扑特性",
    desc: "在“模型构建”里可保存多个网络；这里对它们并列比较度分布、聚集系数 C、平均路径 L、小世界系数 σ 和同配系数 r，并给出同 N、同 E 的 ER 随机基线。",
    controls: () => [],
    defaults: {},
    note: (p, d) => {
      const row = d && d.rows && d.rows[0];
      const r = row ? row.assortativity : null;
      const tail = Number.isFinite(r)
        ? ` 当前 ${row.label}：<b>r = ${r.toFixed(3)}</b>，${r > 0.05 ? "同配" : r < -0.05 ? "异配" : "接近中性"}。`
        : "";
      return TOPOLOGY_HELP + tail;
    },
    payload: () => {
      let insts = state.instances.length ? state.instances : [ensureInstance()];
      insts = [...insts].sort((a, b) =>
        (a.id === state.activeId ? -1 : b.id === state.activeId ? 1 : 0));
      return { module: "topology",
        instances: insts.map(({ model, params, seed }) => ({ model, params, seed })) };
    },
    render(d) {
      const rows = d.rows || [];
      if (d.graph) drawGraph(d.graph, { colorByValue: true, baseSize: 7 });
      else { state.cy.elements().remove(); $("#graph-note").textContent = "该页不绘制拓扑"; }
      if (!rows.length) return;

      const main = rows[0];
      addStats([
        ["同配 r", fmt(main.assortativity, 3),
          main.assortativity > 0.05 ? "r>0 同配" : main.assortativity < -0.05 ? "r<0 异配" : "r≈0 中性"],
        ["聚集系数 C", fmt(main.C, 3), `随机基线 ${fmt(main.C_rand, 3)}`],
        ["平均路径 L", fmt(main.L, 2), `随机基线 ${fmt(main.L_rand, 2)}`],
        ["小世界 σ", fmt(main.sigma, 1), ">1 判为小世界"],
      ]);

      const colors = ["#0f6d7d", "#b4443f", "#2c7a5b", "#8a5fb0", "#c98a1b", "#c05a86", "#4b8bbf", "#9c5f9c"];
      addChart("度分布（双对数）", baseOption({
        legend: { top: 0, textStyle: { fontSize: 10 } },
        xAxis: Object.assign(axisX("度"), { type: "log" }),
        yAxis: Object.assign(axis("节点数"), { type: "log" }),
        series: rows.slice(0, 8).map((r, i) => {
          const h = d.degree[r.label] || { x: [], y: [] };
          return { name: r.label, type: "line", showSymbol: true, symbolSize: 2.5,
            lineStyle: { width: 1.3, color: colors[i % colors.length] },
            itemStyle: { color: colors[i % colors.length] },
            data: h.x.map((x, k) => [x, h.y[k]]).filter(([x, y]) => x > 0 && y > 0) };
        }),
      }));

      addChart("聚集系数：实际 vs 随机基线", baseOption({
        legend: { top: 0 },
        xAxis: Object.assign(axisX(""), { type: "category", data: rows.map((r) => r.label) }),
        yAxis: Object.assign(axis("C"), { type: "value" }),
        series: [
          { name: "实际 C", type: "bar", data: rows.map((r) => r.C), itemStyle: { color: "#0f6d7d" },
            label: { show: true, position: "top", formatter: (p) => fmt(p.value, 3) } },
          { name: "随机基线 C_rand", type: "bar", data: rows.map((r) => r.C_rand), itemStyle: { color: "#b7c6d6" },
            label: { show: true, position: "top", formatter: (p) => fmt(p.value, 3) } },
        ],
      }));

      const table = [];
      rows.forEach((r) => {
        table.push([r.label, "实际", r.n, r.m, fmt(r.C, 3), fmt(r.L, 2), fmt(r.sigma, 2), fmt(r.assortativity, 3)]);
        table.push(["", "ER 基线", r.n, r.m, fmt(r.C_rand, 3), fmt(r.L_rand, 2), "1.00", fmt(r.assortativity_rand, 3)]);
      });
      addTable("各网络与同规模随机基线", ["网络", "类型", "V", "E", "C", "L", "σ", "同配 r"], table);
      addNarrative("怎么看", [
        "<b>C</b> 是聚集系数：邻居之间也相连的平均概率；<b>L</b> 是最大连通分量内的平均最短路径。",
        "每个实际网络下面跟一行 <b>ER 基线</b>：同节点数、同边数的随机图，C_rand、L_rand 就是对照值。",
        "σ = (C/C_rand) / (L/L_rand)。实际网络 C 明显高于基线、L 又不比基线长太多时，σ 才会大于 1（小世界）。",
        "<b>同配 r</b>：度相近的节点是否更愿意相连。r>0 同配（大度连大度，如社交网络），r<0 异配（枢纽连小节点，如电网/航空网），ER 基线接近 0。",
        "WS 的 σ 通常远大于 1；ER 的 σ 在 1 附近波动；BA 聚集系数低，σ 往往小于 1。",
        "多个实例会一起出现在度分布图和下表里；在“模型构建”里改参数再构建，就会多一个实例。",
        "点击 chip 可切换当前实例；拓扑特性页始终并列比较全部实例。",
      ]);
    },
  },

  robust: {
    title: "鲁棒性",
    desc: "同一模型上比较随机失效、蓄意攻击（初始度）、迭代攻击（当前度）。",
    controls: () => [
      { key: "max_p", type: "range", label: "最大删除比例", min: 0.1, max: 0.9, step: 0.05,
        help: "曲线一直算到这个删除比例为止" },
      { key: "runs", type: "number", label: "随机重复次数", min: 1, max: 50, step: 1,
        help: "随机失效的重复次数，取平均后画灰线" }],
    defaults: { max_p: 0.5, runs: 10 },
    payload(p) {
      const inst = activeInstance() || ensureInstance();
      return { module: "robust", model: inst.model, params: inst.params,
               seed: inst.seed, max_p: Number(p.max_p), runs: Number(p.runs) };
    },
    render(d) {
      drawGraph(d.graph, { colorByValue: true, sizeByValue: true });
      const colors = { random: "#8aa0a8", targeted: "#0f6d7d", iterative: "#b4443f" };
      const names = { random: "随机失效", targeted: "蓄意（初始度）", iterative: "迭代（当前度）" };
      addChart("S(p) 曲线", baseOption({
        legend: { top: 0 },
        xAxis: Object.assign(axisX("已移除比例 p"), { type: "value" }),
        yAxis: Object.assign(axis("最大连通分量占比 S"), { type: "value", max: 1 }),
        series: Object.keys(d.curves).map((k) => ({
          name: names[k], type: "line", showSymbol: false, lineStyle: { width: 2, color: colors[k] },
          itemStyle: { color: colors[k] },
          data: d.curves[k].p.map((x, i) => [x, d.curves[k].S[i]]),
        })),
      }), "横轴＝删除比例 p，纵轴＝剩余最大连通分量占比 S；越低越脆弱");
      const cell = (k, q) => {
        const row = d.summary[k];
        const v = fmt(row[q], 3);
        return row[q + "_std"] !== undefined ? `${v} ± ${fmt(row[q + "_std"], 3)}` : v;
      };
      addTable("关键数值", ["攻击", "S(10%)", "S(20%)", "S(30%)"],
        Object.keys(d.summary).map((k) => [names[k], cell(k, "S10"), cell(k, "S20"), cell(k, "S30")]));
      addNarrative("怎么读", [
        "<b>随机失效</b>：随机删点，作为基线；<b>蓄意（初始度）</b>：按原图度排序删，模拟“知道谁最重要”。",
        "<b>迭代（当前度）</b>：每删一步按当前网络重新排序，通常比一次性排序更狠。",
        "S(p) 下降越快越脆弱；三条曲线的差距说明网络对针对性攻击有多敏感。",
        "表里的 S(10%)/S(20%)/S(30%) 是删掉对应比例后剩下的最大连通分量占比，可直接横向比较。",
        "随机失效后面的 ± 是 10 次重复的 1 个标准差；蓄意/迭代是确定性过程，没有误差项。",
      ]);
    },
  },

  diffusion: {
    title: "事物扩散",
    desc: "知晓 → 行动两阶段：已行动者按概率告知邻居，已知晓者在行动邻居占比达标后行动。",
    controls: () => [
      { key: "spread", type: "range", label: "传播概率 p", min: 0, max: 1, step: 0.05,
        help: "已行动者每轮把信息告诉一个邻居的概率" },
      { key: "h", type: "range", label: "行动阈值 h", min: 0, max: 1, step: 0.05,
        help: "已知晓者的行动邻居占比达到 h 才行动" },
      { key: "rounds", type: "number", label: "观察轮数", min: 5, max: 60, step: 1,
        help: "模拟推进的最大轮数" },
      { key: "frac", type: "range", label: "初始行动比例", min: 0.001, max: 0.1, step: 0.001,
        help: "第 0 轮随机选中的已行动节点比例，默认 1%" },
      { key: "repeats", type: "number", label: "重复次数", min: 1, max: 50, step: 1,
        help: "曲线和统计取多少次模拟的平均；动画始终展示其中一次" },
      { key: "_play", type: "button", label: "播放 / 暂停", onClick: () => toggleDiffusionAnim() },
      { key: "_reset", type: "button", variant: "ghost", label: "回到第 0 轮", onClick: () => {
        stopDiffusionAnim();
        applyDiffusion(0);
      } }],
    defaults: { spread: 0.35, h: 0.2, rounds: 20, frac: 0.01, repeats: 10 },
    payload(p) {
      const inst = activeInstance() || ensureInstance();
      return { module: "diffusion", model: inst.model, params: inst.params, seed: inst.seed,
               p: Number(p.spread), h: Number(p.h), rounds: Number(p.rounds),
               frac: Number(p.frac), repeats: Number(p.repeats) };
    },
    render(d) {
      state.diffusion = { maxT: Math.max(1, d.curves.know.length - 1) };
      drawGraph(d.graph, { baseSize: 7, legend: [["未知晓", "#c9d9dd"], ["已知晓", "#f1c21b"], ["已行动", "#2c7a5b"]] });
      applyDiffusion(0);
      const chart = addChart("知晓率 / 行动率", baseOption({
        legend: { top: 0 },
        xAxis: Object.assign(axisX("轮次"), { type: "category", data: d.curves.know.map((_, i) => i) }),
        yAxis: Object.assign(axis("占全网络比例"), { type: "value", max: 1 }),
        series: [
          { name: "知晓率", type: "line", showSymbol: false, lineStyle: { width: 2, color: "#0f6d7d" },
            data: d.curves.know },
          { name: "行动率", type: "line", showSymbol: false, lineStyle: { width: 2, color: "#b4443f", type: "dashed" },
            data: d.curves.act },
        ],
      }), "横轴＝轮次，纵轴＝占全网络比例；平台期表示饱和，虚线标记当前播放轮次");
      state.diffChart = chart;
      addTable("结果", ["知晓率", "行动率", "平均延时", "中位延时", "完成转变"],
        [[fmt(d.stats.know_rate, 3), fmt(d.stats.act_rate, 3), fmt(d.stats.delay_mean, 2),
          fmt(d.stats.delay_median, 1), fmt(d.stats.completed, 0)]]);
      addNarrative("怎么读", [
        "<b>知晓</b>：已行动者每轮以概率 p 告知邻居；<b>行动</b>：已知晓者若行动邻居占比 ≥ h 才行动。",
        "p 越大、h 越小，扩散越快越广；曲线陡升通常对应一次“临界雪崩”。",
        "曲线走平＝饱和；知晓率一般高于行动率，两者的差额就是“知道但不行动”。",
        "<b>延时</b>是知晓到行动经过的轮数；中位数比均值更抗极端值。",
        "右侧结果表是最后一轮的快照；拖动 p / h 会自动重算整条曲线。",
        "“播放”按轮次回放<b>单次</b>模拟（灰→黄→绿），曲线与统计是 N 次重复的平均；两者趋势一致但具体数值可能略有差异。",
        "初始行动比例 frac 决定第 0 轮的种子规模；重复次数越多，曲线越平滑，但计算越慢。",
      ]);
    },
  },
};

function logPairs(hist) {
  return hist.x.map((x, i) => [x, hist.y[i]]).filter(([x, y]) => x > 0 && y > 0);
}

function dismantleNarrative(d) {
  const S = d.summary;
  const label = { random: "随机", degree: "按度", betweenness: "按介数", kcore: "按核数" };
  const pct = (x) => (x * 100).toFixed(1) + "%";
  const p90 = (s) => s.p90 >= 0.599 ? "60% 内未跌破 0.1" : `p=${fmt(s.p90, 3)}`;
  const diff = (s) => (s.S10 - S.random.S10) * 100;
  const rank = Object.entries(S).sort((a, b) => a[1].auc - b[1].auc);
  const best = rank[0][0], bestAuc = rank[0][1].auc;
  const vsDegree = (S.kcore.S10 - S.degree.S10) * 100;

  return [
    "四条曲线：<b>灰</b>为随机基线，<b>蓝</b>按初始度、<b>红</b>按初始介数、<b>橙</b>按核数移除。曲线越低、掉得越早，说明该策略越能快速打穿网络。",
    `同样删掉 10% 节点：随机还剩 <b>${pct(S.random.S10)}</b>，按度 <b>${pct(S.degree.S10)}</b>（比随机低 ${Math.abs(diff(S.degree)).toFixed(1)}pp），按介数 <b>${pct(S.betweenness.S10)}</b>（低 ${Math.abs(diff(S.betweenness)).toFixed(1)}pp），按核数 <b>${pct(S.kcore.S10)}</b>（低 ${Math.abs(diff(S.kcore)).toFixed(1)}pp）。`,
    `崩溃点 p50：随机 ${fmt(S.random.p50, 3)}、按度 ${fmt(S.degree.p50, 3)}、按介数 ${fmt(S.betweenness.p50, 3)}、按核数 ${fmt(S.kcore.p50, 3)}；p90（首次跌破 0.1 的 p）：随机 ${p90(S.random)}、按度 ${p90(S.degree)}、按介数 ${p90(S.betweenness)}、按核数 ${p90(S.kcore)}。`,
    `综合 AUC（越低越有效）：随机 <b>${fmt(S.random.auc, 3)}</b>、按度 <b>${fmt(S.degree.auc, 3)}</b>、按介数 <b>${fmt(S.betweenness.auc, 3)}</b>、按核数 <b>${fmt(S.kcore.auc, 3)}</b>，<b>${label[best]}</b>最有效。`,
    vsDegree < -2
      ? `核数攻击比按度再低 <b>${Math.abs(vsDegree).toFixed(1)}pp</b>（S10）：高 k-core 层是网络里最“抱团”的骨架，先拆骨架比单纯拆枢纽更彻底。`
      : vsDegree > 2
        ? `核数攻击反而比按度高 <b>${vsDegree.toFixed(1)}pp</b>（S10）：该网络的核层与高度节点重合度不高，拆核层不如直接拆枢纽。`
        : "核数与按度的效果接近：该网络的核层与高度节点高度重合，两种策略打的是同一批节点。",
  ];
}

function degreeFromEdges(g) {
  const deg = new Map();
  g.nodes.forEach((n) => deg.set(n.id, 0));
  g.edges.forEach(([a, b]) => { deg.set(a, (deg.get(a) || 0) + 1); deg.set(b, (deg.get(b) || 0) + 1); });
  const cnt = new Map();
  deg.forEach((k) => cnt.set(k, (cnt.get(k) || 0) + 1));
  return [...cnt.entries()].sort((x, y) => x[0] - y[0]).map(([k, c]) => [k, c]);
}

/* ---------------------------------------------------------------- 导入网络 */
function toB64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function openImport() {
  $("#modal").classList.remove("hidden");
  const msg = $("#import-msg");
  msg.textContent = "";
  msg.className = "";
  $("#lib-name").focus();
}

function closeImport() {
  $("#modal").classList.add("hidden");
}

async function doImport() {
  const tab = document.querySelector(".modal-tabs .tab.active").dataset.tab;
  const btn = $("#import-ok");
  const msg = $("#import-msg");
  msg.className = "";
  msg.textContent = "导入中…";
  btn.disabled = true;
  try {
    let payload;
    if (tab === "library") {
      const name = $("#lib-name").value.trim();
      if (!name) throw new Error("请填写网络名");
      payload = { kind: "library", name };
    } else {
      const f = $("#file-input").files[0];
      if (!f) throw new Error("请选择文件");
      const buf = await f.arrayBuffer();
      payload = { kind: "file", filename: f.name, content: toB64(buf),
                  directed: $("#file-directed").checked };
    }
    const res = await fetch("/api/import", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const rec = await res.json();
    if (!res.ok || rec.error) throw new Error(rec.error || `HTTP ${res.status}`);

    state.meta = await fetch("/api/meta").then((r) => r.json());
    const compatible = (state.meta.networks[rec.id]?.modules || []).includes(state.view);
    closeImport();
    if (compatible) {
      state.params.network = rec.id;
      buildView(false);
      scheduleRun(0);
    }
    $("#status").className = "";
    $("#status").textContent = compatible
      ? `已导入 ${rec.label}（${rec.n} 点 / ${rec.m} 边）`
      : `已导入 ${rec.label}；当前模块不适用，可在其他实验一模块选择`;
  } catch (err) {
    msg.className = "err";
    msg.textContent = err.message;
  } finally {
    btn.disabled = false;
  }
}

/* ---------------------------------------------------------------- 主流程 */
const EXP2_TABS = [
  ["models", "模型构建"],
  ["topology", "拓扑特性"],
  ["robust", "鲁棒性"],
  ["diffusion", "事物扩散"],
];

function activeView() {
  return state.view === "exp2" ? VIEWS[state.tab] : VIEWS[state.view];
}

function renderTabs() {
  const box = $("#tabs");
  box.innerHTML = "";
  if (state.view !== "exp2") return;
  EXP2_TABS.forEach(([key, label]) => {
    const b = el("button", key === state.tab ? "active" : "", label);
    b.addEventListener("click", () => {
      if (state.tab === key) return;
      state.tab = key;
      buildView(true);
    });
    box.appendChild(b);
  });
}

function buildView(autoRun = true) {
  stopDismantleAnim();
  stopLinkpredPlay();
  stopDiffusionAnim();
  const view = activeView();
  $("#title").textContent = state.view === "exp2" ? "实验二 · 生成网络" : view.title;
  if (state.view === "exp2") {
    if (state.tab !== "models") ensureInstance();
    const inst = state.instance;
    $("#desc").textContent = inst
      ? `${view.desc}　当前网络：${inst.model}（种子 ${inst.seed}）`
      : view.desc;
  } else {
    $("#desc").textContent = view.desc;
  }
  renderTabs();
  renderInstances();
  const mainEl = document.querySelector("main");
  mainEl.classList.remove("view-enter");
  void mainEl.offsetWidth;
  mainEl.classList.add("view-enter");
  clearTimeout(buildView.enterTimer);
  buildView.enterTimer = setTimeout(() => mainEl.classList.remove("view-enter"), 700);
  document.querySelector(".workspace").classList.toggle("no-graph", !!view.noGraph);
  clearResults();
  showSkeleton();
  state.chartMotion = true;
  if (state.cy) state.cy.elements().remove();
  $("#legend").innerHTML = "";
  $("#graph-note").textContent = "";

  if (state.view === "exp2" && state.tab !== "topology") {
    state.params.model = state.model;
  }
  const specs = view.controls();
  specs.forEach((s) => { if (state.params[s.key] === undefined) state.params[s.key] = view.defaults?.[s.key]; });
  renderControls(specs);
  updateExplain();
  if (autoRun) run();
}

async function run() {
  stopDismantleAnim();
  stopLinkpredPlay();
  stopDiffusionAnim();
  if (running) { pendingRun = true; return; }
  running = true;
  document.body.classList.add("is-busy");
  const view = activeView();
  const payload = view.payload(state.params);
  $("#status").className = "busy";
  $("#status").textContent = "计算中…";
  try {
    const data = await callApi(payload);
    state.lastData = data;
    clearResults();
    showNodeInfo(null);
    view.render(data);
    updateExplain(data);
    state.chartMotion = false;
    const focus = new URLSearchParams(location.search).get("node");
    if (focus) {
      const hit = state.cy.nodes().filter((x) => x.data("label") === focus);
      if (hit.length) {
        hit.select();
        showNodeInfo(hit[0].data());
        state.cy.animate({ center: { eles: hit }, zoom: 1.3 }, { duration: 260 });
      }
    }
    $("#status").className = "";
    $("#status").textContent = `完成 · ${new Date().toLocaleTimeString("zh-CN", { hour12: false })}`;
    setTimeout(() => { if (state.cy) state.cy.resize(); }, 60);
  } catch (err) {
    $("#status").className = "err";
    $("#status").textContent = "失败：" + err.message;
    clearResults();
    $("#charts").innerHTML = `<div class="empty error">${err.message}</div>`;
  } finally {
    running = false;
    if (pendingRun) { pendingRun = false; run(); }
    else document.body.classList.remove("is-busy");
  }
}

/* 侧栏 Dock：指针距离放大图标；选中胶囊滑动；点击弹跳 */
function initDockNav() {
  const nav = document.querySelector(".nav");
  const indicator = nav && nav.querySelector(".nav-indicator");
  if (!nav || !indicator) return;
  const items = [...nav.querySelectorAll("button")];
  if (!items.length) return;
  const desktop = () => window.innerWidth > 760;
  let raf = null;

  const activeItem = () => items.find((b) => b.classList.contains("active")) || items[0];
  const place = (b) => {
    if (!desktop()) { indicator.style.opacity = "0"; return; }
    indicator.style.height = b.offsetHeight + "px";
    indicator.style.transform = `translateY(${b.offsetTop}px)`;
    indicator.style.opacity = "1";
  };
  const sync = () => place(activeItem());

  requestAnimationFrame(() => {
    indicator.style.transition = "none";
    place(activeItem());
    nav.classList.add("dock-ready");
    requestAnimationFrame(() => { indicator.style.transition = ""; });
  });
  window.addEventListener("resize", () => requestAnimationFrame(sync));

  items.forEach((b) => {
    b.addEventListener("click", () => {
      requestAnimationFrame(() => place(b));
      bounce(b);
    });
  });

  function reset() {
    items.forEach((b) => b.style.removeProperty("--s"));
  }

  function bounce(b) {
    if (reduceMotion()) return;
    // 类保留不影响样式；下次点击先移除并强制回流，动画即重新开始
    b.classList.remove("dock-bounce");
    void b.offsetWidth;
    b.classList.add("dock-bounce");
  }

  const canHover = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  if (canHover && !reduceMotion()) {
    nav.addEventListener("pointermove", (e) => {
      if (!desktop()) return;
      const first = items[0].getBoundingClientRect();
      const last = items[items.length - 1].getBoundingClientRect();
      if (e.clientY < first.top - 10 || e.clientY > last.bottom + 10) { reset(); return; }
      if (raf) cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        items.forEach((b) => {
          const r = b.getBoundingClientRect();
          const d = Math.abs(e.clientY - (r.top + r.height / 2));
          const s = 1 + 0.55 * Math.exp(-Math.pow(d / 60, 2));
          b.style.setProperty("--s", s.toFixed(3));
        });
      });
    });
    nav.addEventListener("pointerleave", reset);
  }
}

async function boot() {
  state.meta = await fetch("/api/meta").then((r) => r.json());
  hydrateIcons();
  initCy();

  document.querySelectorAll(".nav button").forEach((b) => {
    b.addEventListener("click", () => {
      document.querySelectorAll(".nav button").forEach((x) => x.classList.remove("active"));
      b.classList.add("active");
      state.view = b.dataset.view;
      location.hash = state.view;
      state.params = {};
      if (state.view === "exp2") {
        state.tab = state.tab || "models";
        resetModelParams();
      }
      buildView(true);
    });
  });

  initDockNav();

  $("#import-open").addEventListener("click", openImport);
  $("#import-close").addEventListener("click", closeImport);
  $("#import-cancel").addEventListener("click", closeImport);
  $("#import-ok").addEventListener("click", doImport);
  $("#modal").addEventListener("click", (e) => { if (e.target.id === "modal") closeImport(); });
  document.querySelectorAll(".modal-tabs .tab").forEach((t) => {
    t.addEventListener("click", () => {
      document.querySelectorAll(".modal-tabs .tab").forEach((x) => x.classList.remove("active"));
      t.classList.add("active");
      $("#tab-library").classList.toggle("hidden", t.dataset.tab !== "library");
      $("#tab-file").classList.toggle("hidden", t.dataset.tab !== "file");
      $("#import-msg").textContent = "";
    });
  });

  const initial = location.hash.slice(1);
  const tabMap = { models: "models", topology: "topology", robust: "robust", diffusion: "diffusion" };
  if (tabMap[initial]) { state.view = "exp2"; state.tab = tabMap[initial]; }
  else if (initial === "exp2" || VIEWS[initial]) state.view = initial;
  document.querySelectorAll(".nav button").forEach((x) => {
    x.classList.toggle("active", x.dataset.view === state.view);
  });
  if (state.view === "exp2") {
    state.tab = state.tab || "models";
    resetModelParams();
  }
  buildView(true);
}

boot();
