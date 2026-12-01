# ZhiDian v0.6 · 双档（4B 基础档 + 9B 高级档）并行 Google Colab 权重瘦身与 LoRA 训练套件

本目录提供一套支持 **4B 量化基础模型 (`Qwen/Qwen3.5-4B`) + 9B 量化高级模型 (`Qwen/Qwen3.5-9B`)** 的多卡并行 Google Colab 裁剪与 LoRA 训练管线，支持 Notebook 网页运行或通过官方 `google-colab-cli` (`colab`) 远程并发调度。

## 6 卡双档并行任务分配

| 显卡 / Notebook | 模型档位 | 推荐 GPU | 产出文件（GGUF + 评测/裁剪清单） |
| --- | --- | --- | --- |
| **卡 1**：[`01_card1_prune_qwen35_4b.ipynb`](01_card1_prune_qwen35_4b.ipynb) | 4B 基础档 | L4 / A100 | `Qwen3.5-4B-ZhiDian-Pruned-Q4_K_M.gguf` + `pruned-4b-manifest.json` |
| **卡 2**：[`02_card2_train_computer_use_lora.ipynb`](02_card2_train_computer_use_lora.ipynb) | 4B 基础档 | L4 / A100 | `zhidian-v06-computer-use-lora.gguf` + `computer-use-4b-eval-report.json` |
| **卡 3**：[`03_card3_train_file_ops_lora.ipynb`](03_card3_train_file_ops_lora.ipynb) | 4B 基础档 | L4 | `zhidian-v06-file-ops-lora.gguf` + `file-ops-4b-eval-report.json` |
| **卡 4**：[`04_card4_prune_qwen35_9b.ipynb`](04_card4_prune_qwen35_9b.ipynb) | 9B 高级档 | A100 High-RAM | `Qwen3.5-9B-ZhiDian-Pruned-Q4_K_M.gguf` + `pruned-9b-manifest.json` |
| **卡 5**：[`05_card5_train_9b_computer_use_lora.ipynb`](05_card5_train_9b_computer_use_lora.ipynb) | 9B 高级档 | A100 | `zhidian-v06-9b-computer-use-lora.gguf` + `computer-use-9b-eval-report.json` |
| **卡 6**：[`06_card6_train_9b_file_ops_lora.ipynb`](06_card6_train_9b_file_ops_lora.ipynb) | 9B 高级档 | A100 / L4 | `zhidian-v06-9b-file-ops-lora.gguf` + `file-ops-9b-eval-report.json` |
| **卡 7**：`ZHIDIAN_CARD=4b-fused` (`fuse_and_quantize.py`) | 4B 极简融合 | L4 / A100 | `Qwen3.5-4B-ZhiDian-Fused-IQ3_XS.gguf` (1.63 GB) + `Qwen3.5-4B-mmproj-Q8_0.gguf` (0.37 GB) + `fused-quant-benchmark-4b.json` |
| **卡 8**：`ZHIDIAN_CARD=9b-fused` (`fuse_and_quantize.py`) | 9B 极简融合 | L4 / A100 | `Qwen3.5-9B-ZhiDian-Fused-IQ3_XS.gguf` (3.26 GB) + `Qwen3.5-9B-mmproj-Q8_0.gguf` (0.62 GB) + `fused-quant-benchmark-9b.json` |

## 最小功能深度量化 + 原生能力融合实测结果（`llama.cpp b12110` GPU 实机 64 样本门禁）

通过 `fuse_and_quantize.py` 执行「**28 层结构化剪枝 + 131k 中文词表瘦身 → Computer-Use 与办公文件操作联合 BF16 LoRA 恢复并 `merge_and_unload()` 原生融合 → `mmproj-Q8_0` 导出 → 中文办公/GUI `llama-imatrix` → `IQ2_S..IQ4_XS` 阶梯量化 + 实机 `llama-server` 门禁（Valid JSON ≥ 95%, File-Ops ≥ 90%, Computer-Use ≥ 85%）**」，实测双档最小可用甜点均为 **`IQ3_XS`**：

| 档位 | 胜出量化 | 模型 + Q8_0 mmproj 总大小 | 相比原版 Q4_K_M + F16 + 双 LoRA | Valid JSON | File-Ops (40) | Computer-Use (24) | 平均延迟 (L4) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **4B 基础档融合** (`qwen3.5-4b-fused`) | `IQ3_XS` | **2.00 GB** (1.63 + 0.37 GB) | **-42.9%**（零外挂 LoRA） | **100.0%** | **100.0%** | **100.0%** | 522.4 ms |
| **9B 高级档融合** (`qwen3.5-9b-fused`) | `IQ3_XS` | **3.89 GB** (3.26 + 0.62 GB) | **-42.1%**（零外挂 LoRA） | **100.0%** | **100.0%** | **95.83%** | 748.6 ms |

## 通过 Google 官方 Colab CLI (`colab`) 远程并发执行

```bash
uv tool install google-colab-cli
colab new -s zd-4b-prune --gpu L4
colab upload -s zd-4b-prune train/v06-colab /content/zhidian-v06/scripts
echo "import os; os.environ['ZHIDIAN_CARD']='4b-prune'" | colab exec -s zd-4b-prune
colab exec -s zd-4b-prune -f train/v06-colab/colab_cli_job.py
```

- 全部合成训练数据 100% 虚构（零真实个人/公司隐私）。
- 裁剪管线已适配 Qwen3.5 字节级 BPE 中文词表解码 + BPE 合并祖先闭包 + `full_attention_interval=4` 混合注意力整组裁剪 + `vocab.json`/`merges.txt`/`added_tokens_decoder` 同步重写 + `llama.cpp b12110` 实机冒烟校验。
- 训练完成后把 `.gguf` 放入 `models/` 目录（并将 `size` / `sha256` 写入 `models/v06-adapters.json` 与 `src/main/local/catalog.js`），客户端即可在 **4B 基础档** 与 **9B 高级档** 间无缝切换并自动挂载对应 LoRA。
