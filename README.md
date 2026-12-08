# 网络实验可视化平台 —— 众智科学与网络化产业

面向《众智科学与网络化产业》课程实验的可视化平台：把真实网络与生成网络的结构分析、网络瓦解、链路预测、社团划分、鲁棒性和扩散过程，做成**打开即算、改参数即重算**的交互界面。

平台包含 **实验一（实证网络）** 的 5 个页面和 **实验二（生成模型）** 的 1 个页面（内含 4 个标签），所有图表、拓扑和数值都由同一套 `graph-tool` 计算内核实时生成。

可视化平台由 **DeepSeek-V4.1-Flash** 驱动 **DeepSeek Harness**，依据 [docs/需求文档.md](docs/需求文档.md) 完成；平台设计依据 [docs/视觉设计.md](docs/视觉设计.md)。

## 技术栈

| 层 | 技术 |
| --- | --- |
| 计算内核 | Python 3.13 · [graph-tool 4.1](https://graph-tool.skewed.de/) · NumPy · SciPy |
| 服务层 | 标准库 `http.server`（无 FastAPI/Flask、无 Node 构建） |
| 前端 | 原生 JavaScript · [Cytoscape.js](https://js.cytoscape.org/)（拓扑）· [Apache ECharts](https://echarts.apache.org/)（统计图）· 本地 [Lucide](https://lucide.dev/) 图标 |
| 数据 | 15 个 `.gt.zst` 实证网络 + 运行时导入（GraphML / GML / CSV / `.gt`） |
| 环境 | Conda（`environment.yml`，环境名 `gt`） |

## 功能特性

**实验一 · 实证网络**

- **结构指标**：度 / 入度 / 出度、介数、PageRank、接近中心性、HITS、局部聚集系数；分布图、Top10、节点全指标面板。
- **富者越富**：按时间切片，拟合 `R(k) ∝ k^α`，给出 α、R²、头部新边占比、最高/最低人均比。
- **网络瓦解**：随机 / 初始度 / 初始介数 / k-core 四种删除顺序，S(p) 曲线、AUC、p50/p90，支持逐步删除动画。
- **链路预测**：CN / Jaccard / AA，隐藏边评估 AUC / AP，并在拓扑上标出隐藏边、预测正确与预测错误，支持逐条揭示。
- **社团划分**：度校正 SBM，模块度 Q、社团规模；可开启 5 个种子的稳定性评估（NMI、B/Q 范围）。

**实验二 · 生成模型**

- **模型构建**：ER / WS / BA / HK / BBV / DHN / KOSKK，参数化生成，可保存多个实例。
- **拓扑特性**：多个实例并列比较度分布、C、L、σ、同配系数，并给出同 N、同 E 的 ER 基线。
- **鲁棒性**：随机失效、蓄意攻击（初始度）、迭代攻击（当前度），随机失效带标准差。
- **事物扩散**：知晓 → 行动两阶段，传播概率、行动阈值、初始比例、重复次数可调；支持逐轮回放。

**交互与可视化**

- 无“运行”按钮：打开即算，改任意参数自动重算（计算中再改会排队执行最新一次）。
- 点击节点查看**全部指标与排名**；右上角指标下拉只切换图表，不改变节点面板。
- 滚轮缩放、点击聚焦、双击看 1 跳邻域；放大可按视野补点，标签可一键关闭。
- 网络瓦解、链路预测、事物扩散均有播放/暂停动画。
- 右上角可导入 Netzschleuder 库网络或本地文件，导入后出现在实验一各模块。

## 系统架构

```mermaid
flowchart LR
    B["浏览器"] --> W["web/<br/>index.html · app.js · style.css"]
    W -->|"/api/meta · /api/run · /api/import"| S["server/main.py<br/>http.server :8600"]
    S --> A["server/api.py<br/>JSON 接口 / 缓存"]
    A --> C["src/core/<br/>8 个计算模块"]
    C --> D[("data/raw<br/>15 个 .gt.zst")]
    A --> I[("data/imported<br/>运行时导入")]
    R["src/run_core.py"] --> C
    C --> O[("results/core<br/>离线结果 JSON")]
```

**请求链路**：浏览器 → 静态前端 → `POST /api/run` → `server/api.py` 分发 → `src/core/*` 计算（带缓存）→ JSON → Cytoscape / ECharts 渲染。

## 目录结构

```
实验/
├── README.md
├── environment.yml              # conda 环境（graph-tool 4.1）
├── 启动平台.command              # macOS 双击启动
├── 启动平台.sh                   # Linux / macOS 通用
├── 启动平台_windows.bat          # Windows（WSL2）
├── 启动平台_docker.bat           # Windows + Docker 一键
├── 停止平台.sh                   # 停止本机 8600 服务
├── 停止平台.command              # macOS 双击停止
├── 停止平台_docker.bat           # Windows + Docker 停止
├── data/
│   ├── raw/                     # 15 个实证网络
│   ├── manifest.json            # 来源 URL + sha256
│   └── imported/                # 运行时导入（自动生成）
├── src/
│   ├── common.py                # load / simple（无向、去重、LCC）
│   ├── importer.py              # 库导入 / 本地文件导入
│   ├── run_core.py              # 批量计算 -> results/core/*.json
│   └── core/                    # 8 个计算模块
│       ├── metrics.py           # 结构指标 + 富者越富
│       ├── topology.py          # C / L / σ / 同配
│       ├── dismantle.py         # 删除顺序与 S(p)
│       ├── linkpred.py          # CN / Jaccard / AA
│       ├── community.py         # SBM / 模块度 / 稳定性
│       ├── models.py            # 7 种生成模型
│       ├── robust.py            # 随机 / 蓄意 / 迭代
│       └── diffusion.py         # 知晓 → 行动
├── server/
│   ├── main.py                  # HTTP 服务与静态文件
│   └── api.py                   # 平台接口
├── web/
│   ├── index.html · app.js · style.css
│   └── vendor/                  # ECharts / Cytoscape / Lucide（离线）
├── scripts/fetch_networks.py    # 下载并校验网络
├── results/core/                # 运行 run_core.py 后生成
├── docs/
│   ├── 需求文档.md              # 平台需求与验收标准
│   ├── 视觉设计.md              # 视觉设计规范（DSH 适配版）
│   └── screenshots/             # 界面截图
└── 实验报告.md                  # 平台实现与结果分析
```

## 界面预览

| 结构指标 | 网络瓦解 |
|:---:|:---:|
| ![结构指标](docs/screenshots/metrics.png) | ![网络瓦解](docs/screenshots/dismantle.png) |

| 链路预测 | 生成模型实验 |
|:---:|:---:|
| ![链路预测](docs/screenshots/linkpred.png) | ![生成模型](docs/screenshots/exp2.png) |

## 环境要求

| 依赖 | 版本 | 说明 |
| --- | --- | --- |
| Python | 3.13 | `environment.yml` 已锁定 |
| graph-tool | 4.1 | 仅 Linux / macOS 有原生包 |
| Conda / Mamba | 任意较新版本 | 推荐 Miniforge |
| 浏览器 | Chrome / Edge / Safari | 无需前端构建 |

> graph-tool 没有 Windows 原生版本；Windows 请走 WSL2 或 Docker，见“Windows 启动”。

## 快速开始

### 1. 获取项目

把整个目录解压/复制到本地即可（不是 git 仓库也能运行）。

### 2. 创建环境

```bash
mamba env create -f environment.yml
conda activate gt
```

### 3. 启动平台

```bash
python -m server --port 8600
```

打开 `http://127.0.0.1:8600`。也可以加 `--open` 自动打开浏览器。

macOS / Linux 也可以直接运行 `./启动平台.command` 或 `./启动平台.sh`，脚本会自动寻找 `gt` 环境。

停止平台：

```bash
./停止平台.sh
# macOS 也可以双击 停止平台.command
```

macOS 下停止脚本还会关闭 Chrome / Safari / Edge 中打开的 `127.0.0.1:8600` 标签页；Linux 下浏览器标签需手动关闭（刷新会显示无法连接）。

### 4. 只算结果（可选）

```bash
python src/run_core.py
```

结果写入 `results/core/*.json`，终端同时打印关键数值。

### 5. 导入网络（可选）

平台右上角“导入网络”支持：

- **从库导入**：输入 Netzschleuder 网络名（如 `karate`、`dolphins`），需要联网；
- **本地文件**：GraphML / GML / graph-tool（`.gt`、`.gt.zst`）/ CSV·TXT 边表，单文件 ≤25 MB。

导入的图保存在 `data/imported/`，重启后自动恢复。

## 实验口径

- 无向分析统一做“去自环 + 去平行边 + 取最大连通分量（LCC）”，有向指标保留方向。
- 平均路径、全局聚集系数、SBM 都在 LCC 上计算；节点面板会标注总数与排名。
- 随机过程固定种子可复现；SBM 固定单线程，避免 OpenMP 结果漂移。
- 结构指标页默认按度取前 600 点，放大后按视野补点（每次 ≤800、总计 ≤3000，网络规模 ≤8000 时可用）；网络瓦解/社团/实验二默认最多 2000–3000 点。
- 随机失效、链路预测、扩散的“均值/标准差”来自多次重复；动画展示其中一次具体过程。

## 模块与输出

| 模块 | 入口 | 结果 |
| --- | --- | --- |
| 结构指标 | `src/core/metrics.py` | 指标数组、分布、Top10、Rich-get-richer |
| 拓扑特性 | `src/core/topology.py` | C、L、σ、同配、ER 基线 |
| 网络瓦解 | `src/core/dismantle.py` | S(p) 曲线、AUC、p50/p90、删除顺序 |
| 链路预测 | `src/core/linkpred.py` | AUC / AP、候选对打分 |
| 社团划分 | `src/core/community.py` | 社团标签、Q、B、NMI 稳定性 |
| 生成模型 | `src/core/models.py` | 7 种模型生成的图 |
| 鲁棒性 | `src/core/robust.py` | 三种攻击的 S(p) 与 S(10/20/30%) |
| 扩散 | `src/core/diffusion.py` | 知晓/行动曲线、延时、逐节点轮次 |

## Windows 启动

graph-tool 没有 Windows 原生包，两条路线：

**WSL2（推荐）**

```powershell
wsl --install -d Ubuntu
```

在 Ubuntu 中安装 Miniforge、创建 `gt` 环境，然后：

```bash
cd ~/实验
conda activate gt
python -m server --port 8600
```

之后在 Windows 双击 `启动平台_windows.bat` 即可。首次配置约 10–20 分钟。

**Docker Desktop**

双击 `启动平台_docker.bat`（首次会拉取镜像，约 1–2 GB），或手动：

```powershell
docker run --rm -p 8600:8600 -v "${PWD}:/work" -w /work tiagopeixoto/graph-tool python -m server --port 8600 --host 0.0.0.0
```

## 常见问题

| 问题 | 排查方向 |
| --- | --- |
| `ModuleNotFoundError: graph_tool` | 没有激活 `gt` 环境；先 `conda activate gt` |
| 端口被占用 | 换端口 `python -m server --port 8601` |
| 页面空白 / 资源 404 | 从项目根目录启动；确认 `web/vendor` 完整 |
| Windows 上无法安装 graph-tool | 使用 WSL2 或 Docker，不要尝试 `pip install graph-tool` |
| 导入网络失败 | 检查格式、大小（≤25 MB）；Netzschleuder 需要联网 |
| 结构指标很慢 | Wiki 网络 4604 点，介数/接近中心性首次计算需要数十秒，之后有缓存 |
| 拓扑图点很少 | 默认按度取前 600；放大后会自动补点 |
| 图表数字跳动/动画 | 可在系统设置中开启“减少动态效果”，或等待动画结束 |

## 相关文档

- [平台需求文档](docs/需求文档.md)：功能边界、交互约定、接口与验收标准
- [视觉设计规范](docs/视觉设计.md)：设计系统、组件、图表与 DSH 审查流程
- [实验报告](实验报告.md)：模块实现、调试过程与结果分析
- [界面截图](docs/screenshots/)：结构指标、网络瓦解、链路预测、生成模型等页面
