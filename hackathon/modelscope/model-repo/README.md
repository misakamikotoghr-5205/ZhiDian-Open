---
tasks:
  - text-generation
  - visual-question-answering
domain:
  - multi-modal
  - nlp
frameworks:
  - gguf
  - llama.cpp
base_model:
  - Qwen/Qwen3.5-4B
  - Qwen/Qwen3.5-9B
license: Apache License 2.0
language:
  - zh
  - en
tags:
  - LoRA
  - GGUF
  - Qwen3.5
  - Computer-Use
  - Office-Agent
  - ZhiDian
---

# ZhiDian v1.0 · Qwen3.5 4B / 9B 双档 GGUF LoRA 适配器套件

本仓库为开源项目 **[指点 ZhiDian (`ZhiDian-Open`) v1.0.0](https://github.com/misakamikotoghr-5205/ZhiDian-Open)** 的官方公开 GGUF LoRA 适配器套件，适配 `llama.cpp b12110+` 与上游公开 `Qwen3.5-4B` / `Qwen3.5-9B` GGUF 基座，面向离线桌面办公路由、文件整理归档、全叠放窗口图层切换（`overlappingLayers` / `.layer-switch`）与截图后自然语言 Computer-Use 动作规划（`parseDesktopActionIntent` + 紫色「AI 指令操控」）。

> **重要范围与诚实边界声明**：
> 1. 本魔搭仓库精确托管 **9 个文件**：**4 颗已校验 SHA-256 的 GGUF LoRA 适配器**（`40.5 MiB` × 2 + `55.5 MiB` × 2，合计 `192.1 MiB`）以及 `v06-adapters.json`、`LICENSE-Qwen.txt`、`configuration.json`、`SHA256SUMS.txt` 与 `README.md`，需配合公开基座模型（`unsloth/Qwen3.5-4B-GGUF` 或 `unsloth/Qwen3.5-9B-GGUF`）挂载使用。
> 2. 仓库文档中提到的 28 层剪枝融合单文件权重（`4B-Fused-IQ3_XS` 约 `2.00 GB`、`9B-Fused-IQ3_XS` 约 `3.89 GB`）**未上传至本模型库**，属于本地自建槽位（`localOnly: true`），可通过开源仓库 `train/v06-colab/fuse_and_quantize.py` 完整复现。
> 3. 下表所有准确率均为 **内部合成结构化输出回归门禁（每项 `N = 80`）** 的测试结果，仅衡量 JSON Schema 合法率与合成指令路由一致性，**不代表 OSWorld / ScreenSpot 或任意真实第三方软件上的端到端成功率**。

---

## 仓库文件与 SHA-256 校验清单

| 文件名 | 适配基座 | 核心任务 | 字节数 | 体积 | SHA-256 |
| --- | --- | --- | ---: | ---: | --- |
| `zhidian-v06-computer-use-lora.gguf` | `Qwen/Qwen3.5-4B` | 屏幕图层进程定位与 Computer-Use 动作 JSON 规划 | `42,485,376` | 40.5 MiB | `97cab8e99bd7d2d2d1321774d31f393a52dc07d16fd6082b9e7bcc261962879c` |
| `zhidian-v06-file-ops-lora.gguf` | `Qwen/Qwen3.5-4B` | 9 类文件整理、自动归档与办公 Skills 路由 | `42,485,376` | 40.5 MiB | `1b4f32776666ef0a22cbbc0272163c26e5c2368790dfa661b07aee683ebf512e` |
| `zhidian-v06-9b-computer-use-lora.gguf` | `Qwen/Qwen3.5-9B` | 9B 档屏幕图层定位与多步 Computer-Use 规划 | `58,214,016` | 55.5 MiB | `06d1e00391d056ad2c7f81bedc82fdea50d372cb36f60393a2bfb3cb47aee2d1` |
| `zhidian-v06-9b-file-ops-lora.gguf` | `Qwen/Qwen3.5-9B` | 9B 档文件整理、归档与确定性办公动作路由 | `58,214,016` | 55.5 MiB | `ad1b9519d13ae555429c47ceea1e2cf5a4c8f31f5082d2e605b97a39a0d69fd1` |
| `v06-adapters.json` | — | 适配器注册清单（体积、SHA-256 与评测元数据） | `7,878` | 7.7 KiB | `68ef4560f0f9e7fe264d9179c11665a848032eb0b79b261217ba958ed45f4ad7` |
| `LICENSE-Qwen.txt` | — | Apache-2.0 / Qwen 许可声明 | `11,544` | 11.3 KiB | `bbedc3fda3305820b977265f01b8619d87570a6739de3a5582c3464840f1e57a` |
| `configuration.json` | — | ModelScope Hub 模型元数据配置 | `1,638` | 1.6 KiB | `75f065c27a14f9147b0d2b5e3111cbbfda9702dca089fe6d09811162fd628be5` |
| `SHA256SUMS.txt` | — | GNU `sha256sum -c` 校验清单（覆盖上述 7 份数据与配置文件：4 颗 LoRA + `v06-adapters.json` + `LICENSE-Qwen.txt` + `configuration.json`） | — | ~0.7 KiB | 发布前自动生成并校验 |
| `README.md` | — | ModelScope 模型卡片说明（与主仓 `docs/model-cards/modelscope-README.md` 字节一致） | — | — | 已内置 |

下载完成后可一行校验全部 7 份数据与配置文件（输出 `7 OK`）：

```bash
sha256sum -c SHA256SUMS.txt
```

### 锁定版本的兼容基座模型

| 档位 | 上游 GGUF 仓库 | 锁定提交 | 主模型文件 | 视觉投影 (`mmproj`) |
| --- | --- | --- | --- | --- |
| **4B 基础档** | `unsloth/Qwen3.5-4B-GGUF` | `e87f176479d0855a907a41277aca2f8ee7a09523` | `Qwen3.5-4B-Q4_K_M.gguf` (`2.74 GB`) | `mmproj-F16.gguf` (`672 MB`) |
| **9B 高级档** | `unsloth/Qwen3.5-9B-GGUF` | `3885219b6810b007914f3a7950a8d1b469d598a5` | `Qwen3.5-9B-Q4_K_M.gguf` (`5.68 GB`) | `mmproj-F16.gguf` (`918 MB`) |

---

## 快速挂载（`llama.cpp` `b12110+`）

无需 Python 推理环境，直接使用 `llama-server` 即可在 CPU / Vulkan / CUDA / Metal 设备启动：

> **本地 `mmproj-F16.gguf` 重命名说明**：上游 `unsloth/Qwen3.5-4B-GGUF` 与 `unsloth/Qwen3.5-9B-GGUF` 的视觉投影文件均命名为 `mmproj-F16.gguf`。为避免同一 `models/` 目录下 4B 与 9B 文件重名覆盖，指点客户端（`src/main/local/catalog.js`）将其分别保存为 `Qwen3.5-4B-mmproj-F16.gguf` 与 `Qwen3.5-9B-mmproj-F16.gguf`；若你在独立目录中保留原名，请改传 `--mmproj mmproj-F16.gguf`。

```bash
# 1. 4B 多模态 Computer-Use 适配器
llama-server \
  -m Qwen3.5-4B-Q4_K_M.gguf \
  --mmproj Qwen3.5-4B-mmproj-F16.gguf \
  --lora zhidian-v06-computer-use-lora.gguf \
  --host 127.0.0.1 --port 18080 -ngl 99 --ctx-size 4096

# 2. 4B 办公文件操作与 Skills 路由适配器
llama-server \
  -m Qwen3.5-4B-Q4_K_M.gguf \
  --lora zhidian-v06-file-ops-lora.gguf \
  --host 127.0.0.1 --port 18081 -ngl 99 --ctx-size 4096

# 3. 9B 多模态 Computer-Use 适配器
llama-server \
  -m Qwen3.5-9B-Q4_K_M.gguf \
  --mmproj Qwen3.5-9B-mmproj-F16.gguf \
  --lora zhidian-v06-9b-computer-use-lora.gguf \
  --host 127.0.0.1 --port 18082 -ngl 99 --ctx-size 8192

# 4. 9B 办公文件操作适配器
llama-server \
  -m Qwen3.5-9B-Q4_K_M.gguf \
  --lora zhidian-v06-9b-file-ops-lora.gguf \
  --host 127.0.0.1 --port 18083 -ngl 99 --ctx-size 8192
```

在 **指点 ZhiDian 桌面端** 中，将上述 `.gguf` 放入 `models/`（或「设置 → 本地模型」配置的自定义目录），客户端会按当前档位自动识别并挂载对应 LoRA。

---

## 训练与合成门禁评测汇总（`N = 80`）

全部 4 颗适配器均使用 `train/v06-colab/gen_computer_use_data.py` 与 `gen_file_ops_data.py` 生成的 **100% 虚构合成数据**（零真实个人/公司隐私）微调（Rank 16，冻结视觉编码器，经 `llama.cpp b12110` 导出）：

| 适配器 | 基座模型 | 训练硬件 / 精度 | 步数 | 可训练参数 | 合成门禁样本 | 基座精准匹配 | 加 LoRA 精准匹配 | 提升幅度 | 合法 JSON |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `zhidian-v06-computer-use-lora.gguf` | `Qwen/Qwen3.5-4B` | NVIDIA L4 (BF16) | 400 | 21.23M | 80 | 46.25% | **100.00%** | **+53.75 pp** | 100.0% |
| `zhidian-v06-file-ops-lora.gguf` | `Qwen/Qwen3.5-4B` | NVIDIA L4 (BF16) | 600 | 21.23M | 80 | 93.75% | **98.75%** | +5.00 pp | 100.0% |
| `zhidian-v06-9b-computer-use-lora.gguf` | `Qwen/Qwen3.5-9B` | NVIDIA A100-40GB (BF16) | 400 | 29.10M | 80 | 46.25% | **100.00%** | **+53.75 pp** | 100.0% |
| `zhidian-v06-9b-file-ops-lora.gguf` | `Qwen/Qwen3.5-9B` | NVIDIA L4 (4-bit QLoRA) | 600 | 29.10M | 80 | 100.00% | **100.00%** | +0.00 pp* | 100.0% |

\* *说明：`Qwen/Qwen3.5-9B` 原始基座在 80 题合成 File-Ops 门禁上已达 `100.0%`，9B File-Ops LoRA 主要用于保持跨档位输出格式一致，不宣称相对基座有额外准确率增益。*

---

## 相关链接与许可

- **开源主仓库 & 离线桌面客户端**：https://github.com/misakamikotoghr-5205/ZhiDian-Open
- **完整基准报告与量化悬崖实测**：见主仓库 `docs/benchmarks.md` 与 `train/v06-colab/results/`
- **许可证**：适配器代码与权重采用 **Apache-2.0**，基础模型遵循通义千问 Qwen 许可协议（见同目录 `LICENSE-Qwen.txt`）。
