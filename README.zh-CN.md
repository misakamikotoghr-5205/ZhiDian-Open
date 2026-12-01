<div align="center">

# 指点 ZhiDian · v1.0.0

**本地优先空间智能桌面工作台 · 七大严格 CSP 交互式工坊 · 离线 Qwen3.5 4B/9B · 跨平台无头 MCP**

**[English (README.md)](README.md)** | **中文文档**

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)
[![Node >= 22.13](https://img.shields.io/badge/Node-%3E%3D22.13-339933.svg)](package.json)
[![Strict CSP](https://img.shields.io/badge/CSP-style--src%20'self'%20零内联样式-0ea5e9.svg)](#系统架构与安全不变量)
[![Opaque E2E](https://img.shields.io/badge/Opaque%20E2E-194%20项测试-10b981.svg)](docs/benchmarks.md)

</div>

---

**指点（ZhiDian）** 将离线多模态能力与确定性文档引擎直接融入鼠标光标：在 Windows 上按下 **`F8`** 框选桌面文件或任意窗口区域——支持 **全叠放窗口图层识别与 `.layer-switch` 一键切换（含 100% 被遮挡的底层 Layer #2）**，以及 **截图后直接打自然语言让 AI 执行**（`parseDesktopActionIntent()` 免切换直连 + 紫色 **「AI 指令操控」** 锁定模式 + 实机 `HWND` UIA 抓取、自动退指向释放焦点、空闲态高危确认与全局 **`Esc` + 物理鼠标移动 `24px` 急停**）——同时内置 **七大严格 CSP 交互式空间工坊**（原生 OOXML 图表 PPT 蓝图工坊、可撤销活公式表格分析与 `@1/@2` 双窗交叉核对、ONNX + 4 阶段 RGBA 修图、合同红线比对、4 模式可撤销文件整理、可选开启且设置中默认关闭的关闭后 8 秒自动归档记忆中枢、以及混合 Computer Use 操控引擎）。

如果当前使用 macOS / Linux，或希望先免装大模型快速体验：全部 7 大工坊引擎均为 **100% 去 Electron 的纯 Node.js 模块**，支持 **15 秒本地浏览器沙盒试玩（`npm run demo`）**、**跨平台无头 MCP Server**（适配 Claude Code / Cursor / Hermes Agent）以及纯 Python 零依赖的 **Hermes Agent 插件**。

---

## 实机视觉实证与 v1.0.0 宣传片套件（1080p）

> 为保证 `git clone ZhiDian-Open` 保持轻量化（约 25 MiB），全部 5 支 v1.0.0 发布视频与 4 颗 GGUF LoRA 权重均直接托管于 **[GitHub Release `v1.0.0`](https://github.com/misakamikotoghr-5205/ZhiDian-Open/releases/tag/v1.0.0)**（同时保留本地 `promo/` 复现路径）。

| 视频资产 | 规格 | 核心看点 |
| --- | --- | --- |
| [**v1.0.0 中文全功能发布大片 (Remotion 4)**](https://github.com/misakamikotoghr-5205/ZhiDian-Open/releases/download/v1.0.0/zhidian-v1-launch-trailer-zh.mp4) (`promo/zhidian-v1-launch-trailer-zh.mp4`) | `76s · 1080p30 · Remotion 4` | 8 章节全功能大片：穿透遮挡操控与 24px 急停、F8 四模式智能整理、关文档 8 秒归档中枢、ONNX 抠图/4×超分/去水印实图对比、三大办公工坊 + `@1/@2` 纠错 + 6 大 Skills、`4B/9B` 量化断崖与 MCP / Hermes 生态 |
| [**v1.0.0 英文国际版全功能大片 (Remotion 4)**](https://github.com/misakamikotoghr-5205/ZhiDian-Open/releases/download/v1.0.0/zhidian-v1-launch-trailer-en.mp4) (`promo/zhidian-v1-launch-trailer-en.mp4`) | `76s · 1080p30 · Remotion 4` | 面向 GitHub / X / Show HN / r/LocalLLaMA 的 76 秒 8 章节英文原版发布大片 |
| [**Windows 11 真机实测全流程录屏**](https://github.com/misakamikotoghr-5205/ZhiDian-Open/releases/download/v1.0.0/zhidian-v1-real-desktop-demo.mp4) (`promo/zhidian-v1-real-desktop-demo.mp4`) | `1080p30 · 真机实录` | 实机运行 Electron `45.3.1`、离线 `llama-server.exe` `Qwen3.5-4B` 视觉核对、`npm run demo`、无头 MCP 与 v1.0.0 基线 543 项单测录屏（最新加固后为 **561 passed, 0 failed, 2 skipped**）+ **148** 桌面 / **194** 项双轨黑盒 E2E |
| [**15 秒社媒爆款切片（竖屏 ZH / 横屏 EN）**](https://github.com/misakamikotoghr-5205/ZhiDian-Open/releases/download/v1.0.0/zhidian-v1-xhs-vertical-15s.mp4) (`promo/zhidian-v1-xhs-vertical-15s.mp4`) | `15s · 1080p30 · Remotion 4` | 小红书 / 即刻 / 视频号 `9:16` 竖屏高能切片 + [X / Reddit `16:9` 英文静音首图钩子](https://github.com/misakamikotoghr-5205/ZhiDian-Open/releases/download/v1.0.0/zhidian-v1-x-hook-15s.mp4) (`promo/zhidian-v1-x-hook-15s.mp4`) |
| [**完整 7 幕 130 秒深度操作实录**](promo/zhidian-v06-operation-demo.mp4) | `130s · 1080p30 · 真实落盘` | 完整演示 7 大工坊全闭环并真实导出 `.pptx` / `.xlsx` / `.png` / 红线报告 / `SKILL.md`（由 `T4-SC-06` 黑盒 E2E 校验） |

| 交互式 PPT 工坊 + 纯 Node OOXML 原生图表实盘预览 | `@1` Excel × `@2` Word 双窗核对与 AI 副光标指错 |
| :---: | :---: |
| ![PPT 工坊与 OOXML 原生图表预览](docs/assets/zh-ppt-studio.png) | ![双窗 @1/@2 交叉核对与 AI 副光标](docs/assets/zh-sheet-crosscheck.png) |
| **穿透遮挡图层 #2 Computer Use + 急停 + 一键沉淀 Skill** | **ONNX + RGBA 可组合修图工坊与实时分屏滑块** |
| ![穿透遮挡 Computer Use 与沉淀 Skill](docs/assets/zh-cu-killswitch.png) | ![AI 修图工坊前后对比滑块](docs/assets/zh-image-studio.png) |

<details>
<summary>查看更多 1080p 实机截帧（合同红线比对工坊 & 智能整理 / 8 秒自动归档记忆中枢）</summary>

| 合同红线比对工坊（`#diffstudio`） | 4 模式智能整理与 8 秒自动归档记忆中枢 |
| :---: | :---: |
| ![合同红线比对工坊](docs/assets/zh-redline-diff.png) | ![智能整理与自动归档记忆中枢](docs/assets/zh-organizer-archive.png) |

</details>

---

## 三条零门槛上手路径

### 路径一：15 秒本地浏览器沙盒试玩（macOS / Linux / Windows · 免 GPU 免 Electron）

在纯本机回环地址 `127.0.0.1:47610` 直接启动 **100% 真实未删减的严格 CSP 7 大交互式工坊**（内置 `.docx`/`.xlsx`/`.pdf`/`.png` 与合同示例），无需下载 Electron 与大模型权重：

```bash
git clone https://github.com/misakamikotoghr-5205/ZhiDian-Open.git
cd ZhiDian-Open
npm ci --ignore-scripts
npm run demo
# 自动提供本地试玩地址 http://127.0.0.1:47610
```

### 路径二：跨平台无头 MCP Server & Hermes Agent 插件（macOS / Linux / Windows）

直接将指点的确定性文档/表格/PPT/修图/文件整理引擎接入 **Claude Code**、**Cursor**、**Claude Desktop** 或 **Hermes Agent**——默认只读 / 干跑预览（Dry-Run），严格限制在 `--workspace` 工作区目录内：

```bash
# 启动无头独立 MCP 服务（零 Electron，工作区路径沙盒隔离）
node bin/zhidian-mcp.mjs --standalone --workspace ./my-docs

# 按需开启写入权限（未加该参数时绝不修改磁盘文件）
node bin/zhidian-mcp.mjs --standalone --workspace ./my-docs --allow-write
```

- **独立无头 MCP 工具（6 项确定性工具）**：`zhidian_diff_compare`、`zhidian_sheet_analyze`、`zhidian_ppt_blueprint`、`zhidian_image_inspect`、`zhidian_organize_plan`、`zhidian_list_skills`。
- **Windows 桌面实时 MCP 工具（8 项空间感知工具，桌面端运行时可用）**：`list_referents`、`get_referent`、`point_at`、`get_app_context`、`propose_app_actions`、`list_skills`、`identify_screen_layer`、`list_active_files`。
- **Claude Code 一行接入**：
  ```bash
  claude mcp add zhidian -- node /abs/path/to/ZhiDian-Open/bin/zhidian-mcp.mjs --standalone --workspace /abs/path/to/workspace
  ```
- **Hermes Agent 专属插件（纯 Python 3.11+ 标准库、零第三方依赖）**：见 [`misakamikotoghr-5205/hermes-zhidian-workbench`](https://github.com/misakamikotoghr-5205/hermes-zhidian-workbench)（接入 `agent.file_safety` 安全拦截、零 `/tmp` 字面量、可选 `ZHIDIAN_MCP_TOKEN` 作用域回环桥接）。

### 路径三：Windows 11 完整离线桌面端

环境要求：**Node.js `>= 22.13.0`**：

```bash
git clone https://github.com/misakamikotoghr-5205/ZhiDian-Open.git
cd ZhiDian-Open
npm ci
npm test
npm start
```

构建全量 SHA-256 校验离线包（内置 `llama.cpp b12110` + 默认 `Qwen3.5-4B` + 自动下载/校验 LoRA 适配器；精简预发布环境可传 `--allow-missing-adapters`）：

```bash
# 国内网络可选 hf-mirror 或 modelscope 镜像源：ZHIDIAN_BUILD_SOURCE=hfmirror
npm run bundle
node build/bundle-local.mjs --verify-only
npm run package
```

---

## 系统架构与安全不变量

指点坚持 **「大模型只负责理解意图与输出结构化 JSON，确定性代码负责读写文件与执行安全门禁」** 的解耦原则：

```mermaid
flowchart LR
  subgraph Capture["空间捕获与系统层（Windows 原生）"]
    F8["F8 框选 / 剪贴板 / @1 @2 多指代"]
    ZOrder["多尺度模板匹配\n+ Win32 EnumWindows & DWMWA_CLOAKED"]
    Shell["Shell COM 真实文件句柄\n与活跃文档监控"]
    F8 --> ZOrder
    F8 --> Shell
  end

  subgraph Brain["本地离线推理层（llama.cpp b12110）"]
    Models["Qwen3.5 4B / 9B + GGUF LoRA\n（或本地自建剪枝融合 IQ3_XS）"]
    MCP["双模 MCP 服务\n8 项桌面实时工具（127.0.0.1）\n+ 6 项跨平台无头工坊工具"]
  end

  subgraph Studios["七大严格 CSP 去 Electron 交互式工坊"]
    S1["1. PPT 蓝图与原生 OOXML 图表"]
    S2["2. 活公式表格与 @1/@2 交叉核对"]
    S3["3. ONNX + 4 阶段 RGBA 修图"]
    S4["4. 合同红线比对与风险筛选"]
    S5["5. 混合 Computer Use 与沉淀 Skill"]
    S6["6. 4 模式智能整理与一键撤销"]
    S7["7. 可选 8 秒自动归档记忆中枢（默认关闭）"]
  end

  subgraph Safety["硬性安全边界"]
    Kill["默认单步确认 · 高风险强制暂停\nEsc & 24px 物理鼠标位移急停"]
    CSP["严格 CSP style-src 'self'\n零 innerHTML · 零 eval"]
    Sandbox["工作区 realpath 路径沙盒\n拒绝 ../、符号链接越界、UNC 与设备路径"]
  end

  Capture --> Brain
  Brain --> Studios
  Studios --> Safety
  MCP --> Studios
```

### 七大内置交互式空间工坊

| # | 工坊模块 | 核心源码（`src/`） | 核心能力 |
| --- | --- | --- | --- |
| 1 | **交互式 PPT 蓝图工坊（`#pptstudio`）** | `ppt-blueprint.js`, `pptx-blueprint.js`, `pptx-inspect.js` | `F8` 一框多份混杂文件（`.docx`/`.xlsx`/`.pdf`/`.png`）直出蓝图；8 套设计师主题实时切换、多轮自然语言复合改稿、审美自检修复、导出含原生 OOXML 图表的可编辑 `.pptx` 并实时预览。 |
| 2 | **活公式表格与 `@1/@2` 核对（`#sheetstudio`）** | `table-analytics.js`, `sheet-studio.js`, `sheet.js` | 自动财务 KPI 与异常值检测、纯 SVG 柱/折/环图切换、支持可撤销筛选（`c:sheetstudio:undo`）与超 60 行截断提示、白名单活公式（`<f>SUM`/`AVERAGE`）`.xlsx` 导出；支持同时钉住 `@1` 表格与 `@2` 汇报稿，由 AI 副光标直指误差数值。 |
| 3 | **可组合 AI 修图工坊（`#imgstudio`）** | `image-pipeline.js`, `image-studio.js`, `image-models/runner.js` | 按需挂载本地 ONNX（`RMBG-1.4` 抠图 / `RealESRGAN_x4plus` 4× 分块超分 / `LaMa` 掩码去水印）与 4 阶段 RGBA 合成管线，提供支持键盘方向键的前后分屏对比滑块、可开关的「提亮 / 锐化」预设与一键「插入当前 PPT」。 |
| 4 | **合同红线比对工坊（`#diffstudio`）** | `doc-diff.js`, `diff-service.js` | 有界 LCS 条款与词级红线差异解析、高风险金额/违约金条款筛选、输入框交互指令响应、防 XSS 红线 HTML/Markdown/PDF 导出及一键生成评审 PPT。 |
| 5 | **混合 Computer Use 与 Skill 沉淀（`#cuplan`）** | `screen-match.js`, `computer-use.js`, `cu-runtime.js`, `windows-layers.js` | 返回选框下全部叠放窗口 `overlappingLayers`（含 100% 被遮挡底层 Layer #2）与 `#layercard .layer-switch` 切换（`c:layer:select`）；支持 `parseDesktopActionIntent()` 免切换自然语言操控、紫色「AI 指令操控」锁定开关与 `#cuplan` 续聊重规划；实时抓取目标 `HWND` UIA 控件树并在执行前自动退出指向释放焦点；透明展示目标应用/PID/标题与实际输入内容（`st.text`/`st.keys`）、支持单步勾选跳过（服务端 `c:cu:updateWorkflowStep` 重算风险）与单步执行、HiDPI `#aicursor` 映射、空闲态高危确认弹窗、全局 `Esc` 与 `24px` 移鼠急停，以及防覆盖唯一 slug 的 `SKILL.md` 沉淀。 |
| 6 | **4 模式智能文件整理（`#orgcard`）** | `file-classifier.js`, `organize.js` | 规则快路径 + 本地模型语义兜底，支持按分类 / 项目 / 日期 / 自定义 4 模式预览整理树、防覆盖两阶段原子移动与一键回滚。 |
| 7 | **可选 8 秒关闭自动归档记忆中枢（`#archivememory`）** | `active-files.js`, `auto-archiver.js` | **默认关闭、在设置中按需手动开启（`DEFAULTS.archive.enabled = false`）**；默认仅只读感知活跃文档，开启后在文档关闭且释放文件锁时弹出 8 秒倒计时条（下拉切换分类时自动顺延倒计时）归档至 `<根目录>/<分类>/<YYYY-MM>/`，支持正文摘录检索、一键撤回与周报 PPT 生成。 |

---

## 量化悬崖与模型实测数据（含诚实边界说明）

完整方法论、SHA-256 清单与原始评测 JSON 见 **[`docs/benchmarks.md`](docs/benchmarks.md)** 及 [`train/v06-colab/results/`](train/v06-colab/results/)。

### 28 层结构化剪枝 + 131K 词表瘦身 + `imatrix` 量化悬崖（`N = 64` 合成门禁）

在 `llama.cpp b12110`（CUDA L4）上对每个量化档位进行实机冷启动评测（`40` 条 File-Ops + `24` 条 Computer-Use；门禁阈值：Valid JSON ≥ 95%、File-Ops ≥ 90%、CU ≥ 85%）：

| 档位与量化 | 模型 + `Q8_0 mmproj` 总大小 | 相比原版 Q4_K_M + 双 LoRA | 合法 JSON | File-Ops (40) | Computer-Use (24) | 综合精准匹配 (64) | 平均延迟 | 门禁结果 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| **4B** `IQ2_S` | 1.65 GB（`1.29 + 0.37`） | -52.8% | 93.75% | 85.00% | **54.17%** | 73.44% | 488.7 ms | **未通过** |
| **4B** `IQ2_M` | 1.73 GB（`1.37 + 0.37`） | -50.6% | 100.00% | 100.00% | **75.00%** | 90.62% | 499.9 ms | **未通过** |
| **4B `IQ3_XS`** | **2.00 GB**（`1.63 + 0.37`） | **-42.9%**（零外挂 LoRA） | **100.00%** | **100.00%** | **100.00%** | **100.00%** | **522.4 ms** | **通过（最优）** |
| **9B** `IQ2_M` | 3.38 GB（`2.76 + 0.62`） | -49.7% | 100.00% | 92.50% | **83.33%** | 89.06% | 697.5 ms | **未通过** |
| **9B `IQ3_XS`** | **3.89 GB**（`3.26 + 0.62`） | **-42.1%**（零外挂 LoRA） | **100.00%** | **100.00%** | **95.83%** | **98.44%** | **748.6 ms** | **通过（最优）** |
| **9B** `IQ3_M` | 4.04 GB（`3.41 + 0.62`） | -39.9% | 100.00% | 100.00% | 100.00% | 100.00% | 769.7 ms | 通过 |

### 已公开发布的 4 颗独立 GGUF LoRA 适配器（`N = 80` 合成门禁）

可直接挂载于公开基座 `unsloth/Qwen3.5-4B-GGUF` / `unsloth/Qwen3.5-9B-GGUF`（模型卡片：[`docs/model-cards/modelscope-README.md`](docs/model-cards/modelscope-README.md) · [`docs/model-cards/huggingface-README.md`](docs/model-cards/huggingface-README.md)）：

| 适配器文件名 | 适配基座 | 体积 | 基座精准匹配 | 加 LoRA 精准匹配 | 提升幅度 | 合法 JSON |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `zhidian-v06-computer-use-lora.gguf` | `Qwen/Qwen3.5-4B` | 40.5 MiB | 46.25% | **100.00%** | **+53.75 pp** | 100.0% |
| `zhidian-v06-file-ops-lora.gguf` | `Qwen/Qwen3.5-4B` | 40.5 MiB | 93.75% | **98.75%** | +5.00 pp | 100.0% |
| `zhidian-v06-9b-computer-use-lora.gguf` | `Qwen/Qwen3.5-9B` | 55.5 MiB | 46.25% | **100.00%** | **+53.75 pp** | 100.0% |
| `zhidian-v06-9b-file-ops-lora.gguf` | `Qwen/Qwen3.5-9B` | 55.5 MiB | 100.00% | **100.00%** | +0.00 pp | 100.0% |

---

## 诚实边界与已知限制

- **合成门禁 ≠ 真实桌面通用基准**：上述 `N = 64` 与 `N = 80` 成绩用于验证剪枝/量化/微调后的结构化 JSON 输出稳定性，**不是** OSWorld 或 ScreenSpot 公开榜单成绩；在复杂未见第三方软件中仍依赖单步确认与 `24px` 急停机制。
- **融合单文件模型为本地自建槽位**：v1.0.0 公开 Release 与模型库托管的是 **4 颗已校验 SHA-256 的 GGUF LoRA 适配器**（`40.5 MiB` × 2 + `55.5 MiB` × 2，合计 `192.1 MiB`）；`2.00 GB` / `3.89 GB` 的 `IQ3_XS` 融合单文件模型标记为 `localOnly: true`，可通过 [`train/v06-colab/`](train/v06-colab/README.md) 自行复现构建。
- **跨平台能力分工**：窗口 Z-order 遮挡穿透、Shell COM 图标绑定与 UIA/SendInput Computer Use 为 **Windows 原生能力**；macOS 与 Linux 用户可直接使用 15 秒 `npm run demo` 浏览器工坊、跨平台无头 MCP 服务与纯 Python Hermes 插件。
- **延迟受硬件制约**：`522 ms` / `748 ms` 为 NVIDIA L4 显卡实测值，纯 CPU 笔记本上的推理延迟会明显更长。

---

## 本地测试与验证

- **纯 Node 单元测试与安全回归（`npm test`）**：**`561 passed, 0 failed, 2 skipped`**（**561 项纯 Node 单元测试通过**，0 失败，2 项环境跳过：Linux 环境跳过 Windows PowerShell 解析与未装 LibreOffice 项；共 `563` 项 / `18` 个测试集 / `40` 个测试文件），Windows / Linux 原生直跑，无需下载 Electron。
  - *注*：发布视频录制于 v1.0.0 基线 543 项单测版本；后续叠放图层自然语言操控与反人类 UX 加固新增 18 项回归单测，当前为 **561 passed, 0 failed, 2 skipped**。
- **双轨 4 层独立黑盒 E2E 验证框架**：**148 项桌面端黑盒 E2E**（`122` 基线 + `26` v1.0 / 反人类 UX 加固，`5/5` `--self-check` 防作弊 + 严格 CSP Chromium 门禁）+ **46 项平台交付黑盒 E2E** = **194 项双轨黑盒 E2E**（`10/10` 自检门禁）。

```bash
# 1. 纯 Node 单元测试与安全回归（561 passed, 0 failed, 2 skipped；共 563 项）
npm test

# 2. 4 层独立黑盒 E2E 验证框架（148 项桌面端测试，5 道防作弊 + 严格 CSP Chromium 校验）
python3 -B test/e2e/opaque/run_all.py --self-check
python3 -B test/e2e/opaque/run_all.py --list
```

## 许可证与社区文档

- 项目源码与指点 LoRA 适配器：**[Apache-2.0](LICENSE)** · 版权与第三方声明：**[`NOTICE`](NOTICE)**
- 上游 Qwen3.5 基座许可声明：[`models/LICENSE-Qwen.txt`](models/LICENSE-Qwen.txt)
- 版本发布与安装包说明：[`docs/releases/v1.0.0.md`](docs/releases/v1.0.0.md) · [`docs/releases/desktop-installers.md`](docs/releases/desktop-installers.md) · [`CHANGELOG.md`](CHANGELOG.md)
- 贡献指南与安全响应：[`CONTRIBUTING.md`](CONTRIBUTING.md) · [`SECURITY.md`](SECURITY.md)
