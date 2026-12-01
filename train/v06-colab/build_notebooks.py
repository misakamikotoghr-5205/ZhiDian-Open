#!/usr/bin/env python3
"""Generate the 6 ready-to-run parallel Google Colab notebooks (.ipynb) for ZhiDian v0.6
Dual-Tier (4B Basic + 9B Advanced) pruning & LoRA training suite."""
from __future__ import annotations

import json
from pathlib import Path


HERE = Path(__file__).resolve().parent


def md_cell(text: str) -> dict:
    return {"cell_type": "markdown", "metadata": {}, "source": [line + "\n" for line in text.strip().splitlines()]}


def code_cell(code: str) -> dict:
    return {"cell_type": "code", "execution_count": None, "metadata": {}, "outputs": [], "source": [line + "\n" for line in code.strip().splitlines()]}


def make_notebook(cells: list, gpu_hint: str = "A100") -> dict:
    return {
        "nbformat": 4,
        "nbformat_minor": 5,
        "metadata": {
            "colab": {"provenance": [], "gpuType": gpu_hint},
            "kernelspec": {"name": "python3", "display_name": "Python 3"},
            "language_info": {"name": "python"},
            "accelerator": "GPU",
        },
        "cells": cells,
    }


SETUP_CELL = """# 1. 挂载 Google Drive 持久化输出 + 安装依赖
from google.colab import drive
drive.mount('/content/drive')

import os
SAVE_DIR = '/content/drive/MyDrive/ZhiDian-v06-Artifacts'
os.makedirs(SAVE_DIR, exist_ok=True)
!nvidia-smi --query-gpu=name,memory.total --format=csv,noheader
!pip install -q -U "transformers>=4.49" "peft>=0.14" "accelerate>=1.2" bitsandbytes huggingface_hub gguf sentencepiece pillow
!pip uninstall -q -y torchao"""

CLONE_HINT_CELL = """# 2. 准备训练脚本（从公开开源仓库克隆或把 train/v06-colab/ 上传到 Drive）
import pathlib
SCRIPT_DIR = pathlib.Path('/content/drive/MyDrive/ZhiDian-v06-Scripts')
if not SCRIPT_DIR.exists():
    !git clone --depth 1 https://github.com/misakamikotoghr-5205/ZhiDian-Open.git /content/ZhiDian-Open
    SCRIPT_DIR = pathlib.Path('/content/ZhiDian-Open/train/v06-colab')
print('SCRIPT_DIR =', SCRIPT_DIR)"""


def make_prune_nb(card_num: int, tier_label: str, base_model: str, manifest_file: str, gpu_hint: str) -> dict:
    return make_notebook([
        md_cell(
            f"# 卡 {card_num} · {base_model} 权重瘦身剪枝管线（{tier_label} · ZhiDian v0.6）\n\n"
            f"- **推荐算力**：Colab {gpu_hint}\n"
            "- **执行内容**：字节级 BPE 中文优先词表裁剪（保留 100% 中文词表 + BPE 合并闭包 + 全量 33 个特殊 token）+ "
            "Qwen3.5 `full_attention_interval=4` 混合注意力整组剪枝 + `llama.cpp b12110` Q4_K_M 量化 + 实机冒烟校验\n"
            "- **输出位置**：`/content/drive/MyDrive/ZhiDian-v06-Artifacts/`"
        ),
        code_cell(SETUP_CELL),
        code_cell(CLONE_HINT_CELL),
        code_cell(
            f"# 3. 一键执行权重裁剪 + GGUF Q4_K_M 导出并存入 Google Drive\n"
            f"!python3 {{SCRIPT_DIR}}/prune_weights.py \\\n"
            f"  --base-model {base_model} \\\n"
            f"  --target-vocab-size 131072 \\\n"
            f"  --prune-layers 4 \\\n"
            f"  --quant Q4_K_M \\\n"
            f"  --out /content/card{card_num}_out \\\n"
            f"  --save-dir {{SAVE_DIR}}"
        ),
        code_cell(
            f"# 4. 查看裁剪报告与 SHA-256（复制进 ZhiDian models/v06-adapters.json）\n"
            f"!cat {{SAVE_DIR}}/{manifest_file}"
        ),
    ], gpu_hint=gpu_hint)


def make_cu_nb(card_num: int, tier_label: str, base_model: str, report_file: str, gpu_hint: str) -> dict:
    return make_notebook([
        md_cell(
            f"# 卡 {card_num} · {base_model} 图层进程识别与 Computer Use 多模态 LoRA 训练（{tier_label} · ZhiDian v0.6）\n\n"
            f"- **推荐算力**：Colab {gpu_hint}\n"
            "- **执行内容**：生成 1,000 条多层叠加桌面 GUI 合成样本 → 冻结视觉塔训练多模态 Computer-Use LoRA → "
            "Base vs LoRA 同集留出评测 → `llama.cpp b12110` 导出 GGUF LoRA\n"
            "- **输出位置**：`/content/drive/MyDrive/ZhiDian-v06-Artifacts/`"
        ),
        code_cell(SETUP_CELL),
        code_cell(CLONE_HINT_CELL),
        code_cell(
            f"# 3. 生成多层桌面窗口合成数据集（100% 虚拟数据，零真实隐私）\n"
            f"!python3 {{SCRIPT_DIR}}/gen_computer_use_data.py \\\n"
            f"  --out /content/card{card_num}_data \\\n"
            f"  --train-count 1000 \\\n"
            f"  --eval-count 140"
        ),
        code_cell(
            f"# 4. 启动多模态 Computer-Use LoRA 训练 + Base/LoRA 对比评测 + GGUF 转换\n"
            f"!python3 {{SCRIPT_DIR}}/train_v06_lora.py \\\n"
            f"  --task computer-use \\\n"
            f"  --base-model {base_model} \\\n"
            f"  --data /content/card{card_num}_data \\\n"
            f"  --out /content/card{card_num}_out \\\n"
            f"  --rank 16 \\\n"
            f"  --epochs 2 \\\n"
            f"  --eval-limit 80 \\\n"
            f"  --save-dir {{SAVE_DIR}}"
        ),
        code_cell(
            f"# 5. 查看 Computer-Use 留出集评测报告与 GGUF SHA-256\n"
            f"!cat {{SAVE_DIR}}/{report_file}"
        ),
    ], gpu_hint=gpu_hint)


def make_file_ops_nb(card_num: int, tier_label: str, base_model: str, report_file: str, gpu_hint: str) -> dict:
    return make_notebook([
        md_cell(
            f"# 卡 {card_num} · {base_model} 文件智能整理、Word/PDF/8模板PPT/改图与 Skills 路由 LoRA 训练（{tier_label} · ZhiDian v0.6）\n\n"
            f"- **推荐算力**：Colab {gpu_hint}\n"
            "- **执行内容**：生成 1,600 条中文办公文件分类、整理、Word/PDF/8模板PPT/改图与 ONNX 修图动作规划样本 → "
            "Base vs LoRA 同集留出评测 → `llama.cpp b12110` 导出 GGUF LoRA\n"
            "- **输出位置**：`/content/drive/MyDrive/ZhiDian-v06-Artifacts/`"
        ),
        code_cell(SETUP_CELL),
        code_cell(CLONE_HINT_CELL),
        code_cell(
            f"# 3. 生成文件归类、自动归档与多模态办公动作合成数据集\n"
            f"!python3 {{SCRIPT_DIR}}/gen_file_ops_data.py \\\n"
            f"  --out /content/card{card_num}_data \\\n"
            f"  --train-count 1600 \\\n"
            f"  --eval-count 180"
        ),
        code_cell(
            f"# 4. 启动 File-Ops LoRA 训练 + Base/LoRA 对比评测 + GGUF 导出\n"
            f"!python3 {{SCRIPT_DIR}}/train_v06_lora.py \\\n"
            f"  --task file-ops \\\n"
            f"  --base-model {base_model} \\\n"
            f"  --data /content/card{card_num}_data \\\n"
            f"  --out /content/card{card_num}_out \\\n"
            f"  --rank 16 \\\n"
            f"  --epochs 2 \\\n"
            f"  --eval-limit 80 \\\n"
            f"  --save-dir {{SAVE_DIR}}"
        ),
        code_cell(
            f"# 5. 查看 File-Ops 评测报告与 GGUF SHA-256\n"
            f"!cat {{SAVE_DIR}}/{report_file}"
        ),
    ], gpu_hint=gpu_hint)


def build_all() -> None:
    targets = [
        (HERE / "01_card1_prune_qwen35_4b.ipynb", make_prune_nb(1, "4B 基础档", "Qwen/Qwen3.5-4B", "pruned-4b-manifest.json", "L4")),
        (HERE / "02_card2_train_computer_use_lora.ipynb", make_cu_nb(2, "4B 基础档", "Qwen/Qwen3.5-4B", "computer-use-4b-eval-report.json", "L4")),
        (HERE / "03_card3_train_file_ops_lora.ipynb", make_file_ops_nb(3, "4B 基础档", "Qwen/Qwen3.5-4B", "file-ops-4b-eval-report.json", "L4")),
        (HERE / "04_card4_prune_qwen35_9b.ipynb", make_prune_nb(4, "9B 高级档", "Qwen/Qwen3.5-9B", "pruned-9b-manifest.json", "A100")),
        (HERE / "05_card5_train_9b_computer_use_lora.ipynb", make_cu_nb(5, "9B 高级档", "Qwen/Qwen3.5-9B", "computer-use-9b-eval-report.json", "A100")),
        (HERE / "06_card6_train_9b_file_ops_lora.ipynb", make_file_ops_nb(6, "9B 高级档", "Qwen/Qwen3.5-9B", "file-ops-9b-eval-report.json", "A100")),
    ]
    for path, nb in targets:
        path.write_text(json.dumps(nb, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        print(f"Wrote {path.name} ({len(nb['cells'])} cells)")


if __name__ == "__main__":
    build_all()
