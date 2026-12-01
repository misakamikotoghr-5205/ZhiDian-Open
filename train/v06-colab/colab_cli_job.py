#!/usr/bin/env python3
"""
ZhiDian v0.6 Dual-Tier (4B Basic + 9B Advanced) Colab CLI Entrypoint
(`colab exec -s <session> -f train/v06-colab/colab_cli_job.py`).

Environment variables:
  ZHIDIAN_CARD        :
      '1' / '4b-prune'    -> Qwen3.5-4B structural pruning + Q4_K_M GGUF
      '2' / '4b-cu'       -> Qwen3.5-4B Multimodal Computer-Use LoRA
      '3' / '4b-file-ops' -> Qwen3.5-4B File-Ops / Word / PDF / PPT / Image-Edit LoRA
      '4' / '9b-prune'    -> Qwen3.5-9B structural pruning + Q4_K_M GGUF
      '5' / '9b-cu'       -> Qwen3.5-9B Multimodal Computer-Use LoRA
      '6' / '9b-file-ops' -> Qwen3.5-9B File-Ops / Word / PDF / PPT / Image-Edit LoRA
      'all-4b'            -> Cards 1 + 2 + 3
      'all-9b'            -> Cards 4 + 5 + 6
      'all'               -> All 6 cards
  ZHIDIAN_BASE_MODEL  : Optional override base HF repo id (auto-selected per card if omitted)
  ZHIDIAN_WORK_DIR    : Working directory on Colab VM (default: '/content/zhidian-v06')
  ZHIDIAN_SAVE_DIR    : Persistent output folder (default: '/content/zhidian-v06/artifacts')
  ZHIDIAN_QUANT       : GGUF quantization for pruning cards (default: 'Q4_K_M')
  ZHIDIAN_VOCAB_SIZE  : Pruned vocab size (default: '131072')
  ZHIDIAN_PRUNE_LAYERS: Layers to prune rounded to full_attention_interval (default: '4')
  ZHIDIAN_EPOCHS      : LoRA epochs (default: '2')
  ZHIDIAN_CU_COUNT    : Synthetic Computer-Use train samples (default: '1000')
  ZHIDIAN_FO_COUNT    : Synthetic File-Ops train samples (default: '1600')
  ZHIDIAN_EVAL_LIMIT  : Held-out evaluation samples per pass (default: '80')
  ZHIDIAN_LOAD_4BIT   : 'auto' | 'true' | 'false' (default: 'auto')
"""
import json
import os
import subprocess
import sys
import time
from pathlib import Path

CARD = os.environ.get("ZHIDIAN_CARD", "all-4b").strip().lower()
BASE_MODEL_OVERRIDE = os.environ.get("ZHIDIAN_BASE_MODEL", "").strip()
WORK = Path(os.environ.get("ZHIDIAN_WORK_DIR", "/content/zhidian-v06"))
SCRIPTS = WORK / "scripts"
SAVE_DIR = Path(os.environ.get("ZHIDIAN_SAVE_DIR", str(WORK / "artifacts")))
QUANT = os.environ.get("ZHIDIAN_QUANT", "Q4_K_M")
VOCAB_SIZE = os.environ.get("ZHIDIAN_VOCAB_SIZE", "131072")
PRUNE_LAYERS = os.environ.get("ZHIDIAN_PRUNE_LAYERS", "4")
EPOCHS = os.environ.get("ZHIDIAN_EPOCHS", "2")
CU_COUNT = os.environ.get("ZHIDIAN_CU_COUNT", os.environ.get("ZHIDIAN_TRAIN_COUNT", "1000"))
FO_COUNT = os.environ.get("ZHIDIAN_FO_COUNT", os.environ.get("ZHIDIAN_TRAIN_COUNT", "1600"))
EVAL_LIMIT = os.environ.get("ZHIDIAN_EVAL_LIMIT", "80")
LOAD_4BIT = os.environ.get("ZHIDIAN_LOAD_4BIT", "auto")

WORK.mkdir(parents=True, exist_ok=True)
SAVE_DIR.mkdir(parents=True, exist_ok=True)


LIVE_LOG = WORK / "live.log"


def sh(cmd):
    hdr = "$ " + (cmd if isinstance(cmd, str) else " ".join(map(str, cmd)))
    print(hdr, flush=True)
    with LIVE_LOG.open("a", encoding="utf-8") as lf:
        lf.write(hdr + "\n")
        lf.flush()
        proc = subprocess.Popen(
            cmd,
            shell=isinstance(cmd, str),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            bufsize=1,
        )
        assert proc.stdout is not None
        for line in proc.stdout:
            print(line, end="", flush=True)
            lf.write(line)
            lf.flush()
    rc = proc.wait()
    if rc != 0:
        raise subprocess.CalledProcessError(rc, cmd)


def find_script(name: str) -> Path:
    for base in (SCRIPTS, WORK, Path.cwd() / "train" / "v06-colab", Path.cwd()):
        p = base / name
        if p.exists():
            return p
    raise FileNotFoundError(f"Missing required script {name} in {SCRIPTS} or {WORK}")


def setup_env():
    gpu = subprocess.run(
        "nvidia-smi --query-gpu=name,memory.total --format=csv,noheader",
        shell=True,
        capture_output=True,
        text=True,
    ).stdout.strip()
    print(f"[ZhiDian v0.6 Colab CLI] Card={CARD} | GPU={gpu or 'CPU'} | OverrideBase={BASE_MODEL_OVERRIDE or 'auto'}", flush=True)
    sh([
        sys.executable, "-m", "pip", "install", "-q", "-U",
        "transformers>=4.49", "peft>=0.14", "accelerate>=1.2",
        "bitsandbytes", "gguf", "sentencepiece", "huggingface_hub", "datasets", "pillow",
    ])
    subprocess.run([sys.executable, "-m", "pip", "uninstall", "-q", "-y", "torchao"], check=False)
    return gpu


def run_prune(tier: str):
    base = BASE_MODEL_OVERRIDE or ("Qwen/Qwen3.5-9B" if tier == "9b" else "Qwen/Qwen3.5-4B")
    out = WORK / f"out-prune-{tier}"
    sh([
        sys.executable, str(find_script("prune_weights.py")),
        "--base-model", base,
        "--target-vocab-size", VOCAB_SIZE,
        "--prune-layers", PRUNE_LAYERS,
        "--out", str(out),
        "--save-dir", str(SAVE_DIR),
        "--quant", QUANT,
    ])


def run_cu(tier: str):
    base = BASE_MODEL_OVERRIDE or ("Qwen/Qwen3.5-9B" if tier == "9b" else "Qwen/Qwen3.5-4B")
    data = WORK / f"data-computer-use-{tier}"
    out = WORK / f"out-computer-use-{tier}"
    sh([
        sys.executable, str(find_script("gen_computer_use_data.py")),
        "--out", str(data),
        "--train-count", CU_COUNT,
        "--eval-count", "140",
    ])
    sh([
        sys.executable, str(find_script("train_v06_lora.py")),
        "--task", "computer-use",
        "--base-model", base,
        "--data", str(data),
        "--out", str(out),
        "--save-dir", str(SAVE_DIR),
        "--epochs", EPOCHS,
        "--eval-limit", EVAL_LIMIT,
        "--load-in-4bit", LOAD_4BIT,
    ])


def run_file_ops(tier: str):
    base = BASE_MODEL_OVERRIDE or ("Qwen/Qwen3.5-9B" if tier == "9b" else "Qwen/Qwen3.5-4B")
    data = WORK / f"data-file-ops-{tier}"
    out = WORK / f"out-file-ops-{tier}"
    sh([
        sys.executable, str(find_script("gen_file_ops_data.py")),
        "--out", str(data),
        "--train-count", FO_COUNT,
        "--eval-count", "180",
    ])
    sh([
        sys.executable, str(find_script("train_v06_lora.py")),
        "--task", "file-ops",
        "--base-model", base,
        "--data", str(data),
        "--out", str(out),
        "--save-dir", str(SAVE_DIR),
        "--epochs", EPOCHS,
        "--eval-limit", EVAL_LIMIT,
        "--load-in-4bit", LOAD_4BIT,
    ])


def run_fused(tier: str):
    base = BASE_MODEL_OVERRIDE or ("Qwen/Qwen3.5-9B" if tier == "9b" else "Qwen/Qwen3.5-4B")
    out = WORK / f"out-fused-{tier}"
    sh([
        sys.executable, str(find_script("fuse_and_quantize.py")),
        "--base-model", base,
        "--target-vocab-size", VOCAB_SIZE,
        "--prune-layers", PRUNE_LAYERS,
        "--cu-train-count", os.environ.get("ZHIDIAN_FUSED_CU_COUNT", "400"),
        "--fo-train-count", os.environ.get("ZHIDIAN_FUSED_FO_COUNT", "600"),
        "--cu-eval-count", os.environ.get("ZHIDIAN_FUSED_CU_EVAL", "24"),
        "--fo-eval-count", os.environ.get("ZHIDIAN_FUSED_FO_EVAL", "40"),
        "--epochs", EPOCHS,
        "--steps", os.environ.get("ZHIDIAN_FUSED_STEPS", "360"),
        "--load-in-4bit", LOAD_4BIT,
        "--quants", os.environ.get("ZHIDIAN_FUSED_QUANTS", "IQ2_S,IQ2_M,IQ3_XS,IQ3_M,IQ4_XS"),
        "--out", str(out),
        "--save-dir", str(SAVE_DIR),
    ])


def main():
    t0 = time.time()
    gpu = setup_env()
    ran = []
    if CARD in ("1", "card1", "prune", "4b-prune", "all-4b", "all"):
        run_prune("4b")
        ran.append("card1_prune_4b")
    if CARD in ("2", "card2", "cu", "computer-use", "4b-cu", "all-4b", "all"):
        run_cu("4b")
        ran.append("card2_computer_use_4b")
    if CARD in ("3", "card3", "file-ops", "files", "4b-file-ops", "all-4b", "all"):
        run_file_ops("4b")
        ran.append("card3_file_ops_4b")
    if CARD in ("4", "card4", "9b-prune", "all-9b", "all"):
        run_prune("9b")
        ran.append("card4_prune_9b")
    if CARD in ("5", "card5", "9b-cu", "all-9b", "all"):
        run_cu("9b")
        ran.append("card5_computer_use_9b")
    if CARD in ("6", "card6", "9b-file-ops", "all-9b", "all"):
        run_file_ops("9b")
        ran.append("card6_file_ops_9b")
    if CARD in ("7", "4b-fused", "all-fused"):
        run_fused("4b")
        ran.append("card7_fused_4b")
    if CARD in ("8", "9b-fused", "all-fused"):
        run_fused("9b")
        ran.append("card8_fused_9b")
    if not ran:
        raise SystemExit(f"Unsupported ZHIDIAN_CARD={CARD!r}. Use 1..8, 4b-*, 9b-*, all-4b, all-9b, all-fused, or all.")
    summary = {
        "card": CARD,
        "stages": ran,
        "gpu": gpu,
        "seconds": round(time.time() - t0, 1),
        "artifacts": sorted(p.name for p in SAVE_DIR.iterdir()) if SAVE_DIR.exists() else [],
    }
    (SAVE_DIR / f"colab_cli_summary_{CARD}.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2))
    print("[ZhiDian v0.6 Colab CLI] DONE:", json.dumps(summary, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
