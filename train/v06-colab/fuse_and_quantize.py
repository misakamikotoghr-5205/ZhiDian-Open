#!/usr/bin/env python3
"""ZhiDian v0.6 End-to-End Prune -> Joint Recovery & LoRA Fusion -> imatrix Deep-Quant Ladder
-> Real llama-server Multimodal + Text Accuracy Gate (4B Basic & 9B Advanced).

Pipeline:
  1. Structural Pruning (delegates to prune_weights.py --skip-gguf):
     32 -> 28 layers (Qwen3.5 hybrid full_attention_interval=4 intact) + 248k -> 131k CJK/ASCII vocab.
  2. Joint Recovery Healing + Capability Fusion LoRA on the 28-layer pruned model:
     Trains unified LoRA on mixed synthetic Multimodal Computer-Use + File-Ops (Word/PDF/8-Theme-PPT/Image-Edit)
     with vision tower frozen, then fuses directly via `merge_and_unload()` into single-file weights.
  3. Export Fused F16 GGUF + Q8_0 (or F16 fallback) mmproj via llama.cpp b12110.
  4. Compute Chinese Office + Computer-Use Importance Matrix (`llama-imatrix`).
  5. Quantize F16 + imatrix across ladder: IQ2_M, IQ3_XS, IQ3_M, IQ4_XS.
  6. Boot real `llama-server` (b12110) with `--mmproj` for EVERY candidate, run held-out
     multimodal Computer-Use + File-Ops benchmark, and pick the SMALLEST candidate passing the gate!
"""
from __future__ import annotations

import argparse
import base64
import gc
import glob
import hashlib
import json
import math
import os
import random
import shutil
import socket
import subprocess
import sys
import tarfile
import time
import urllib.request
from pathlib import Path
from typing import Dict, List, Optional, Tuple


LLAMA_CPP_TAG = "b12110"
TEXT_LORA_MODULES = ("q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj")
DEFAULT_QUANTS = ["IQ2_S", "IQ2_M", "IQ3_XS", "IQ3_M", "IQ4_XS"]

STOCK_MMPROJ_URLS = {
    "4b": "https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/resolve/e87f176479d0855a907a41277aca2f8ee7a09523/mmproj-F16.gguf",
    "9b": "https://huggingface.co/unsloth/Qwen3.5-9B-GGUF/resolve/3885219b6810b007914f3a7950a8d1b469d598a5/mmproj-F16.gguf",
}

DEFAULT_QWEN35_PREPROCESSOR_CONFIG = {
    "size": {"longest_edge": 16777216, "shortest_edge": 65536},
    "patch_size": 16,
    "temporal_patch_size": 2,
    "merge_size": 2,
    "image_mean": [0.5, 0.5, 0.5],
    "image_std": [0.5, 0.5, 0.5],
    "processor_class": "Qwen3VLProcessor",
    "image_processor_type": "Qwen2VLImageProcessorFast",
}


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(4 * 1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def load_jsonl(path: Path) -> List[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def infer_tier(base_model: str) -> Tuple[str, str]:
    is_9b = "9b" in base_model.lower()
    return ("9b", "Qwen3.5-9B") if is_9b else ("4b", "Qwen3.5-4B")


def run_cmd(cmd: List[str], env: Optional[dict] = None) -> None:
    print("$", " ".join(map(str, cmd)), flush=True)
    subprocess.run(cmd, check=True, env=env)


def copy_tokenizer_and_processor_files(src: Path, dst: Path) -> None:
    """Copy pruned tokenizer & processor metadata from pruned-hf into fused-hf without overwriting weights."""
    keep_names = {
        "tokenizer.json",
        "tokenizer_config.json",
        "vocab.json",
        "merges.txt",
        "special_tokens_map.json",
        "added_tokens.json",
        "chat_template.jinja",
        "processor_config.json",
        "preprocessor_config.json",
        "video_preprocessor_config.json",
    }
    for name in keep_names:
        p = src / name
        if p.exists():
            shutil.copy2(p, dst / name)


def ensure_preprocessor_config(hf_dir: Path, base_model: str) -> None:
    """Guarantee `preprocessor_config.json` contains `image_mean` & `image_std` required by
    llama.cpp `convert_hf_to_gguf.py --mmproj` (transformers >=5 writes `processor_config.json` instead)."""
    preproc_path = hf_dir / "preprocessor_config.json"
    if preproc_path.exists():
        try:
            data = json.loads(preproc_path.read_text(encoding="utf-8"))
            if "image_mean" in data and "image_std" in data:
                return
        except Exception:
            pass
    try:
        from huggingface_hub import hf_hub_download
        cached = hf_hub_download(repo_id=base_model, filename="preprocessor_config.json")
        shutil.copy2(cached, preproc_path)
        data = json.loads(preproc_path.read_text(encoding="utf-8"))
        if "image_mean" in data and "image_std" in data:
            print(f"[Fused] Synced preprocessor_config.json from {base_model}", flush=True)
            return
    except Exception as exc:
        print(f"[Fused] Could not fetch preprocessor_config.json from HF ({exc}), writing Qwen3.5 default", flush=True)
    preproc_path.write_text(json.dumps(DEFAULT_QWEN35_PREPROCESSOR_CONFIG, indent=2) + "\n", encoding="utf-8")


def build_imatrix_corpus(fo_rows: List[dict], cu_rows: List[dict], out_file: Path) -> Path:
    """Build 100% synthetic Chinese Office + Computer-Use + strict JSON calibration corpus for llama-imatrix."""
    blocks: List[str] = []
    for row in fo_rows[:180]:
        blocks.append(
            f"<|im_start|>system\n{row['system']}<|im_end|>\n"
            f"<|im_start|>user\n{row['user']}<|im_end|>\n"
            f"<|im_start|>assistant\n<think>\n\n</think>\n\n{row['answer']}<|im_end|>\n"
        )
    for row in cu_rows[:120]:
        blocks.append(
            f"<|im_start|>system\n{row['system']}<|im_end|>\n"
            f"<|im_start|>user\n{row['user']}<|im_end|>\n"
            f"<|im_start|>assistant\n<think>\n\n</think>\n\n{row['answer']}<|im_end|>\n"
        )
    text = "\n".join(blocks)
    out_file.write_text(text, encoding="utf-8")
    print(f"[Fused] Wrote imatrix calibration corpus: {out_file} ({len(text)} chars)", flush=True)
    return out_file


def collect_cuda_lib_dirs(bin_dir: Path) -> List[str]:
    dirs: List[str] = [str(bin_dir)]
    patterns = [
        "/usr/local/lib/python*/dist-packages/nvidia/*/lib",
        "/usr/local/cuda-12*/targets/x86_64-linux/lib",
        "/usr/local/cuda-12*/lib64",
        "/usr/local/cuda/targets/x86_64-linux/lib",
        "/usr/local/cuda/lib64",
    ]
    for pat in patterns:
        for d in sorted(glob.glob(pat)):
            if d not in dirs and os.path.isdir(d):
                dirs.append(d)
    return dirs


def ensure_cuda12_runtime_libs() -> None:
    """Ensure libcudart.so.12 & libcublas.so.12 exist so llama.cpp cuda-12.8 binaries
    run at full A100/L4 GPU speed even on Colab hosts whose default /usr/local/cuda is 13.0."""
    have_rt = bool(
        glob.glob("/usr/local/cuda-12*/**/libcudart.so.12*", recursive=True)
        or glob.glob("/usr/local/lib/python*/dist-packages/nvidia/*/lib/libcudart.so.12*")
    )
    have_blas = bool(
        glob.glob("/usr/local/cuda-12*/**/libcublas.so.12*", recursive=True)
        or glob.glob("/usr/local/lib/python*/dist-packages/nvidia/*/lib/libcublas.so.12*")
    )
    if have_rt and have_blas:
        return
    print("[Fused] Installing nvidia-cuda-runtime-cu12 + nvidia-cublas-cu12 for GPU llama.cpp...", flush=True)
    subprocess.run(
        [sys.executable, "-m", "pip", "install", "-q", "nvidia-cuda-runtime-cu12", "nvidia-cublas-cu12"],
        check=False,
    )


def llama_env(bin_dir: Path) -> dict:
    env = os.environ.copy()
    extra_libs = collect_cuda_lib_dirs(bin_dir)
    env["LD_LIBRARY_PATH"] = ":".join(extra_libs + [env.get("LD_LIBRARY_PATH", "")])
    return env


def ensure_llama_bins(out_dir: Path, llama_dir: Path) -> Tuple[Path, bool]:
    """Download prebuilt llama.cpp b12110 CUDA (preferred) or CPU binaries and verify execution."""
    rt_dir = out_dir / "llama-bin"
    rt_dir.mkdir(parents=True, exist_ok=True)

    # Detect host CUDA major/minor so we grab matching prebuilt CUDA binaries if possible
    cuda_ver = ""
    try:
        smi = subprocess.run("nvidia-smi", shell=True, capture_output=True, text=True).stdout
        for tok in smi.split():
            if tok.startswith("13.") or tok.startswith("12."):
                cuda_ver = tok
                break
    except Exception:
        pass

    # Prefer CUDA 12.8 prebuilt binary FIRST: its PTX is forward-compatible with CUDA 12.8, 12.9, 13.0+ drivers
    # (whereas cuda-13.4 PTX triggers `CUDA error: the provided PTX was compiled with an unsupported toolchain`
    # on Colab hosts running CUDA 13.0 drivers!).
    candidates = []
    if cuda_ver:
        try:
            maj, min_v = (int(x) for x in cuda_ver.split(".")[:2])
        except Exception:
            maj, min_v = 12, 8
        if (maj, min_v) >= (13, 4):
            candidates.append((f"llama-{LLAMA_CPP_TAG}-bin-ubuntu-cuda-13.4-x64.tar.gz", True))
            candidates.append((f"llama-{LLAMA_CPP_TAG}-bin-ubuntu-cuda-12.8-x64.tar.gz", True))
        else:
            ensure_cuda12_runtime_libs()
            candidates.append((f"llama-{LLAMA_CPP_TAG}-bin-ubuntu-cuda-12.8-x64.tar.gz", True))
    candidates.append((f"llama-{LLAMA_CPP_TAG}-bin-ubuntu-x64.tar.gz", False))

    for asset_name, is_cuda in candidates:
        sub = rt_dir / ("cuda-" + asset_name.split("cuda-")[1].split("-x64")[0] if is_cuda else "cpu")
        if not list(sub.glob("**/llama-server")):
            sub.mkdir(parents=True, exist_ok=True)
            tgz = sub / asset_name
            url = f"https://github.com/ggml-org/llama.cpp/releases/download/{LLAMA_CPP_TAG}/{asset_name}"
            print(f"[Fused] Fetching {asset_name}...", flush=True)
            try:
                urllib.request.urlretrieve(url, tgz)
                with tarfile.open(tgz) as tar:
                    tar.extractall(sub, filter="data")
                tgz.unlink(missing_ok=True)
            except Exception as exc:
                print(f"[Fused] Download/extract failed for {asset_name}: {exc}", flush=True)
                continue
        servers = list(sub.glob("**/llama-server"))
        quants = list(sub.glob("**/llama-quantize"))
        imatrices = list(sub.glob("**/llama-imatrix"))
        if not (servers and quants and imatrices):
            continue
        bdir = servers[0].parent
        env = llama_env(bdir)
        probe = subprocess.run([str(servers[0]), "--version"], env=env, capture_output=True, text=True)
        if probe.returncode == 0:
            devs = subprocess.run([str(servers[0]), "--list-devices"], env=env, capture_output=True, text=True)
            dev_txt = (devs.stdout + devs.stderr).strip().replace("\n", " | ")
            cuda_active = is_cuda and ("CUDA" in dev_txt or "NVIDIA" in dev_txt)
            print(f"[Fused] Verified llama.cpp binaries (CUDA_ACTIVE={cuda_active}) at {bdir} | devices: {dev_txt[:220]}", flush=True)
            return bdir, cuda_active
        print(f"[Fused] Binary probe failed for {asset_name}: {(probe.stderr or probe.stdout)[:200]}", flush=True)

    raise RuntimeError("Failed to obtain working llama.cpp b12110 binaries.")


def convert_hf_to_gguf_qwen35(llama_dir: Path, hf_dir: Path, outfile: Path, base_model: str, mmproj: bool = False, outtype: str = "f16") -> None:
    conv_env = os.environ.copy()
    gguf_py = str(llama_dir / "gguf-py")
    conv_env["PYTHONPATH"] = f"{llama_dir}:{gguf_py}:{conv_env.get('PYTHONPATH', '')}"
    if mmproj:
        cmd = [
            sys.executable,
            str(llama_dir / "convert_hf_to_gguf.py"),
            str(hf_dir),
            "--mmproj",
            "--outtype",
            outtype,
            "--outfile",
            str(outfile),
        ]
        run_cmd(cmd, env=conv_env)
        return

    pre_tok = "qwen35" if "3.5" in base_model or "3_5" in base_model.lower() else "qwen2"
    wrapper = (
        "import runpy, sys\n"
        "from conversion import base as _b\n"
        "for _cname in ('ModelBase', 'TextModel'):\n"
        "    _cls = getattr(_b, _cname, None)\n"
        "    if _cls is not None and hasattr(_cls, 'get_vocab_base_pre'):\n"
        "        _orig = _cls.get_vocab_base_pre\n"
        "        def _make_patched(_o):\n"
        "            def _patched(self, tokenizer):\n"
        "                try:\n"
        "                    return _o(self, tokenizer)\n"
        "                except NotImplementedError:\n"
        f"                    return {pre_tok!r}\n"
        "            return _patched\n"
        "        _cls.get_vocab_base_pre = _make_patched(_orig)\n"
        "sys.argv = sys.argv[1:]\n"
        "runpy.run_path(sys.argv[0], run_name='__main__')\n"
    )
    run_cmd(
        [sys.executable, "-c", wrapper, str(llama_dir / "convert_hf_to_gguf.py"), str(hf_dir), "--outtype", outtype, "--outfile", str(outfile)],
        env=conv_env,
    )


def train_and_fuse_pruned_model(
    pruned_hf: Path,
    fused_hf: Path,
    cu_dir: Path,
    fo_dir: Path,
    args: argparse.Namespace,
) -> dict:
    import torch
    from PIL import Image
    from peft import LoraConfig, get_peft_model, prepare_model_for_kbit_training
    from transformers import AutoModelForImageTextToText, AutoProcessor, AutoTokenizer, BitsAndBytesConfig

    t0 = time.time()
    assert torch.cuda.is_available(), "CUDA GPU required for joint LoRA healing & fusion."
    device = torch.device("cuda")
    dtype = torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16
    vram_gb = torch.cuda.get_device_properties(0).total_memory / (1024 ** 3)
    tier_tag, _ = infer_tier(args.base_model)
    # 9B pruned 28L pure BF16 peaks at ~16.6 GB VRAM (measured on A100), so L4 (22 GB) and A100 (40 GB)
    # both run pure BF16 cleanly (~40% faster than 4-bit QLoRA and zero CPU merge overhead).
    use_4bit = (args.load_in_4bit == "true") or (args.load_in_4bit == "auto" and tier_tag == "9b" and vram_gb < 20.0)

    torch.manual_seed(args.seed)
    random.seed(args.seed)

    print(f"[Fused:{tier_tag}] Joint LoRA healing on pruned 28L model | GPU={torch.cuda.get_device_name(0)} ({vram_gb:.1f}GB) 4bit={use_4bit}", flush=True)
    processor = AutoProcessor.from_pretrained(pruned_hf)
    tokenizer = getattr(processor, "tokenizer", None) or AutoTokenizer.from_pretrained(pruned_hf)
    if tokenizer.pad_token is None:
        tokenizer.pad_token = tokenizer.eos_token
    eos_id = tokenizer.convert_tokens_to_ids("<|im_end|>")
    if not isinstance(eos_id, int) or eos_id < 0:
        eos_id = tokenizer.eos_token_id

    load_kwargs = {"torch_dtype": dtype, "attn_implementation": "sdpa"}
    if use_4bit:
        load_kwargs["quantization_config"] = BitsAndBytesConfig(
            load_in_4bit=True,
            bnb_4bit_quant_type="nf4",
            bnb_4bit_use_double_quant=True,
            bnb_4bit_compute_dtype=dtype,
            llm_int8_skip_modules=["visual", "vision_tower", "lm_head"],
        )
        load_kwargs["device_map"] = {"": 0}
        model = AutoModelForImageTextToText.from_pretrained(pruned_hf, **load_kwargs)
        model = prepare_model_for_kbit_training(model, use_gradient_checkpointing=True)
    else:
        model = AutoModelForImageTextToText.from_pretrained(pruned_hf, **load_kwargs).to(device)

    targets = [
        name
        for name, mod in model.named_modules()
        if (isinstance(mod, torch.nn.Linear) or (use_4bit and "Linear4bit" in type(mod).__name__))
        and "visual" not in name
        and "vision" not in name
        and name.rsplit(".", 1)[-1] in TEXT_LORA_MODULES
    ]
    assert targets, "No text linear layers matched for joint LoRA."
    model = get_peft_model(
        model,
        LoraConfig(r=args.rank, lora_alpha=args.rank * 2, lora_dropout=0.05, target_modules=targets, bias="none"),
    )
    if not use_4bit:
        model.gradient_checkpointing_enable(gradient_checkpointing_kwargs={"use_reentrant": False})
        model.enable_input_require_grads()
    model.config.use_cache = False
    trainable = sum(p.numel() for p in model.parameters() if p.requires_grad)
    print(f"[Fused:{tier_tag}] Joint LoRA modules={len(targets)} trainable={trainable/1e6:.2f}M", flush=True)

    cu_train = load_jsonl(cu_dir / "train.jsonl")
    fo_train = load_jsonl(fo_dir / "train.jsonl")
    for r in cu_train:
        r["_kind"] = "computer-use"
    for r in fo_train:
        r["_kind"] = "file-ops"
    mixed = cu_train + fo_train
    random.shuffle(mixed)

    def encode_row(row: dict):
        if row["_kind"] == "computer-use":
            img = Image.open(cu_dir / row["image"]).convert("RGB")
            messages = [
                {"role": "system", "content": [{"type": "text", "text": row["system"]}]},
                {"role": "user", "content": [{"type": "image", "image": img}, {"type": "text", "text": row["user"]}]},
            ]
            enc = processor.apply_chat_template(
                messages, add_generation_prompt=True, tokenize=True, return_dict=True, return_tensors="pt", enable_thinking=False
            )
            enc = {k: v.to(device) for k, v in enc.items()}
            prompt_len = enc["input_ids"].shape[1]
            ans_ids = tokenizer.encode(row["answer"], add_special_tokens=False) + [eos_id]
            ans_t = torch.tensor([ans_ids], dtype=enc["input_ids"].dtype, device=device)
            for key, val in list(enc.items()):
                if key not in ("input_ids", "attention_mask") and val.dim() == 2 and val.shape[1] == prompt_len:
                    enc[key] = torch.cat([val, torch.zeros((1, ans_t.shape[1]), dtype=val.dtype, device=device)], dim=1)
            enc["input_ids"] = torch.cat([enc["input_ids"], ans_t], dim=1)
            enc["attention_mask"] = torch.ones_like(enc["input_ids"])
            return enc, prompt_len

        prompt_txt = tokenizer.apply_chat_template(
            [{"role": "system", "content": row["system"]}, {"role": "user", "content": row["user"]}],
            tokenize=False, add_generation_prompt=True, enable_thinking=False,
        )
        p_ids = tokenizer.encode(prompt_txt, add_special_tokens=False)
        a_ids = tokenizer.encode(row["answer"], add_special_tokens=False) + [eos_id]
        t = torch.tensor([p_ids + a_ids], device=device)
        return {"input_ids": t, "attention_mask": torch.ones_like(t)}, len(p_ids)

    params = [p for p in model.parameters() if p.requires_grad]
    opt = torch.optim.AdamW(params, lr=args.lr, weight_decay=0.01)
    total_steps = args.steps if args.steps > 0 else math.ceil(len(mixed) * args.epochs / args.accum)
    warm = max(1, int(total_steps * 0.06))
    sched = torch.optim.lr_scheduler.LambdaLR(
        opt,
        lambda s: (s + 1) / warm if s < warm else 0.5 * (1 + math.cos(math.pi * (s - warm) / max(1, total_steps - warm))),
    )

    model.train()
    opt.zero_grad(set_to_none=True)
    losses: List[float] = []
    for step in range(total_steps):
        step_loss = 0.0
        for micro in range(args.accum):
            row = mixed[(step * args.accum + micro) % len(mixed)]
            batch, prompt_len = encode_row(row)
            labels = batch["input_ids"].clone()
            labels[:, :prompt_len] = -100
            out = model(**batch, labels=labels, use_cache=False)
            (out.loss / args.accum).backward()
            step_loss += float(out.loss.item()) / args.accum
        torch.nn.utils.clip_grad_norm_(params, 1.0)
        opt.step()
        sched.step()
        opt.zero_grad(set_to_none=True)
        losses.append(step_loss)
        if step % 20 == 0 or step + 1 == total_steps:
            print(
                f"[Fused:{tier_tag}] step {step+1}/{total_steps} loss={step_loss:.4f} "
                f"mem={torch.cuda.max_memory_allocated()/2**20:.0f}MiB elapsed={time.time()-t0:.0f}s",
                flush=True,
            )

    if fused_hf.exists():
        shutil.rmtree(fused_hf)
    fused_hf.mkdir(parents=True, exist_ok=True)

    if use_4bit:
        # Save adapter, free 4-bit model, reload clean BF16 pruned model on CPU, merge losslessly!
        tmp_adapter = fused_hf.parent / "joint-adapter-tmp"
        model.save_pretrained(tmp_adapter)
        del model, opt, sched, params
        gc.collect()
        torch.cuda.empty_cache()
        from peft import PeftModel
        print(f"[Fused:{tier_tag}] Reloading BF16 pruned base on CPU for lossless LoRA fusion...", flush=True)
        clean_base = AutoModelForImageTextToText.from_pretrained(pruned_hf, torch_dtype=dtype)
        merged = PeftModel.from_pretrained(clean_base, tmp_adapter).merge_and_unload()
        merged.save_pretrained(fused_hf, safe_serialization=True)
        del merged, clean_base
        gc.collect()
        torch.cuda.empty_cache()
    else:
        print(f"[Fused:{tier_tag}] Fusing LoRA directly into BF16 pruned weights via merge_and_unload()...", flush=True)
        merged = model.merge_and_unload()
        merged.save_pretrained(fused_hf, safe_serialization=True)
        del merged, model, opt, sched, params
        gc.collect()
        torch.cuda.empty_cache()

    copy_tokenizer_and_processor_files(pruned_hf, fused_hf)
    return {
        "trainMixedCount": len(mixed),
        "cuTrainCount": len(cu_train),
        "foTrainCount": len(fo_train),
        "rank": args.rank,
        "steps": total_steps,
        "loadIn4Bit": use_4bit,
        "lossFirst": round(losses[0], 4),
        "lossLast": round(losses[-1], 4),
        "trainSeconds": round(time.time() - t0, 1),
    }


def benchmark_gguf_in_llama_server(
    bin_dir: Path,
    use_cuda: bool,
    model_path: Path,
    mmproj_path: Path,
    fo_eval: List[dict],
    cu_eval: List[dict],
    cu_dir: Path,
) -> dict:
    """Boot real llama-server b12110 with --mmproj and evaluate held-out File-Ops + Multimodal Computer-Use."""
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from train_v06_lora import parse_json_reply, score_prediction

    port = free_port()
    server_bin = bin_dir / "llama-server"
    cmd = [
        str(server_bin),
        "--host", "127.0.0.1",
        "--port", str(port),
        "-m", str(model_path),
        "--mmproj", str(mmproj_path),
        "-c", "4096",
        "-np", "1",
        "--reasoning", "off",
        "--image-min-tokens", "64",
        "-ngl", "99" if use_cuda else "0",
    ]
    env = llama_env(bin_dir)
    server_log = model_path.with_suffix(".server.log")
    log_fh = server_log.open("w", encoding="utf-8")
    # CRITICAL: Redirect llama-server output to a file (NEVER an unread subprocess.PIPE,
    # whose 64 KB Linux kernel pipe buffer deadlocks llama-server after ~20 requests!).
    proc = subprocess.Popen(cmd, env=env, stdout=log_fh, stderr=subprocess.STDOUT, text=True)
    t_boot = time.time()
    try:
        # Wait for /health == 200
        ready = False
        for _ in range(240):
            if proc.poll() is not None:
                log_fh.flush()
                out = server_log.read_text(encoding="utf-8", errors="replace") if server_log.exists() else ""
                raise RuntimeError(f"llama-server exited early ({proc.returncode}): {out[-600:]}")
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=2) as r:
                    if r.status == 200:
                        ready = True
                        break
            except Exception:
                time.sleep(0.5)
        if not ready:
            log_fh.flush()
            out = server_log.read_text(encoding="utf-8", errors="replace") if server_log.exists() else ""
            raise RuntimeError(f"llama-server health timeout: {out[-600:]}")

        def ask(messages: list) -> Tuple[str, float]:
            payload = json.dumps({
                "model": "local",
                "messages": messages,
                "temperature": 0.0,
                "max_tokens": 192,
                "chat_template_kwargs": {"enable_thinking": False},
            }).encode("utf-8")
            req = urllib.request.Request(
                f"http://127.0.0.1:{port}/v1/chat/completions",
                data=payload,
                headers={"Content-Type": "application/json"},
            )
            t1 = time.time()
            with urllib.request.urlopen(req, timeout=120) as r:
                body = json.loads(r.read().decode("utf-8"))
            lat_ms = (time.time() - t1) * 1000.0
            choice_msg = body["choices"][0]["message"]
            msg = choice_msg.get("content") or choice_msg.get("reasoning_content") or ""
            return msg, lat_ms

        fo_vj, fo_ex, cu_vj, cu_ex = 0, 0, 0, 0
        lats: List[float] = []
        sample_errs: List[str] = []

        for row in fo_eval:
            reply, lat = ask([
                {"role": "system", "content": row["system"]},
                {"role": "user", "content": row["user"]},
            ])
            lats.append(lat)
            sc = score_prediction("file-ops", row["expected"], parse_json_reply(reply))
            fo_vj += int(sc["valid_json"])
            fo_ex += int(sc["exact"])
            if not sc["exact"] and len(sample_errs) < 2:
                sample_errs.append(f"FO_MISS expected={row['expected']} got={reply[:140]!r}")

        for row in cu_eval:
            img_b64 = base64.b64encode((cu_dir / row["image"]).read_bytes()).decode("ascii")
            reply, lat = ask([
                {"role": "system", "content": row["system"]},
                {
                    "role": "user",
                    "content": [
                        {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{img_b64}"}},
                        {"type": "text", "text": row["user"]},
                    ],
                },
            ])
            lats.append(lat)
            sc = score_prediction("computer-use", row["expected"], parse_json_reply(reply))
            cu_vj += int(sc["valid_json"])
            cu_ex += int(sc["exact"])
            if not sc["exact"] and len(sample_errs) < 4:
                sample_errs.append(f"CU_MISS expected={row['expected']} got={reply[:140]!r}")
        if sample_errs:
            print(f"[Fused] Sample eval misses ({model_path.name}): " + " | ".join(sample_errs[:3]), flush=True)

        n_fo = max(1, len(fo_eval))
        n_cu = max(1, len(cu_eval))
        fo_vj_pct = round(fo_vj / n_fo * 100, 2)
        fo_ex_pct = round(fo_ex / n_fo * 100, 2)
        cu_vj_pct = round(cu_vj / n_cu * 100, 2)
        cu_ex_pct = round(cu_ex / n_cu * 100, 2)
        overall_ex_pct = round((fo_ex + cu_ex) / max(1, len(fo_eval) + len(cu_eval)) * 100, 2)
        overall_vj_pct = round((fo_vj + cu_vj) / max(1, len(fo_eval) + len(cu_eval)) * 100, 2)
        return {
            "ok": True,
            "bootSeconds": round(time.time() - t_boot, 1),
            "avgLatencyMs": round(sum(lats) / max(1, len(lats)), 1),
            "fileOpsEvalCount": len(fo_eval),
            "fileOpsValidJsonPct": fo_vj_pct,
            "fileOpsExactPct": fo_ex_pct,
            "computerUseEvalCount": len(cu_eval),
            "computerUseValidJsonPct": cu_vj_pct,
            "computerUseExactPct": cu_ex_pct,
            "overallValidJsonPct": overall_vj_pct,
            "overallExactPct": overall_ex_pct,
        }
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()
        try:
            log_fh.close()
        except Exception:
            pass
        server_log.unlink(missing_ok=True)


def run_pipeline(args: argparse.Namespace) -> None:
    t0 = time.time()
    tier_tag, model_prefix = infer_tier(args.base_model)
    scripts_dir = Path(__file__).resolve().parent
    out_dir = Path(args.out).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    save_dir = Path(args.save_dir).resolve() if args.save_dir else (out_dir / "artifacts")
    save_dir.mkdir(parents=True, exist_ok=True)

    # ---- Step 1: Structural pruning (HF only, skip GGUF until after fusion)
    prune_out = out_dir / "step1-prune"
    pruned_hf = prune_out / "pruned-hf"
    prune_manifest_path = prune_out / f"pruned-{tier_tag}-manifest.json"
    fused_hf = out_dir / "step2-fused-hf"
    train_stats_path = out_dir / "step2-train-stats.json"
    fused_f16 = out_dir / f"{model_prefix}-ZhiDian-Fused-F16.gguf"

    if not prune_manifest_path.exists() and not fused_f16.exists():
        run_cmd([
            sys.executable, str(scripts_dir / "prune_weights.py"),
            "--base-model", args.base_model,
            "--target-vocab-size", str(args.target_vocab_size),
            "--prune-layers", str(args.prune_layers),
            "--out", str(prune_out),
            "--skip-gguf",
        ])
    prune_manifest = json.loads(prune_manifest_path.read_text(encoding="utf-8"))

    # ---- Step 2: Generate disjoint synthetic training + evaluation datasets
    cu_dir = out_dir / "data-cu"
    fo_dir = out_dir / "data-fo"
    if not (cu_dir / "eval.jsonl").exists():
        run_cmd([
            sys.executable, str(scripts_dir / "gen_computer_use_data.py"),
            "--out", str(cu_dir),
            "--train-count", str(args.cu_train_count),
            "--eval-count", str(max(40, args.cu_eval_count)),
            "--seed", str(args.seed),
        ])
    if not (fo_dir / "eval.jsonl").exists():
        run_cmd([
            sys.executable, str(scripts_dir / "gen_file_ops_data.py"),
            "--out", str(fo_dir),
            "--train-count", str(args.fo_train_count),
            "--eval-count", str(max(60, args.fo_eval_count)),
            "--seed", str(args.seed),
        ])

    # ---- Step 3: Joint recovery + Computer-Use & File-Ops LoRA fusion into 28L pruned weights
    if train_stats_path.exists() and ((fused_hf / "config.json").exists() or fused_f16.exists()):
        print(f"[Fused:{tier_tag}] Resuming from existing fused checkpoint ({train_stats_path.name})", flush=True)
        train_stats = json.loads(train_stats_path.read_text(encoding="utf-8"))
    else:
        train_stats = train_and_fuse_pruned_model(pruned_hf, fused_hf, cu_dir, fo_dir, args)
        train_stats_path.write_text(json.dumps(train_stats, indent=2) + "\n", encoding="utf-8")
        # Free pruned-hf disk space once fused-hf is saved
        shutil.rmtree(pruned_hf, ignore_errors=True)

    # ---- Step 4: Export Fused F16 GGUF + Q8_0 (or F16 fallback) mmproj
    llama_dir = out_dir / "llama.cpp"
    if not llama_dir.exists():
        run_cmd(["git", "clone", "--depth", "1", "--branch", LLAMA_CPP_TAG, "https://github.com/ggml-org/llama.cpp", str(llama_dir)])
    bin_dir, use_cuda = ensure_llama_bins(out_dir, llama_dir)

    if fused_hf.exists():
        ensure_preprocessor_config(fused_hf, args.base_model)

    if not fused_f16.exists():
        convert_hf_to_gguf_qwen35(llama_dir, fused_hf, fused_f16, args.base_model, mmproj=False, outtype="f16")

    mmproj_q8 = out_dir / f"{model_prefix}-mmproj-Q8_0.gguf"
    mmproj_f16 = out_dir / f"{model_prefix}-mmproj-F16.gguf"
    mmproj_path = mmproj_q8
    mmproj_quant = "Q8_0"
    if mmproj_q8.exists() and mmproj_q8.stat().st_size > 10_000_000:
        print(f"[Fused:{tier_tag}] Reusing existing {mmproj_q8.name}", flush=True)
    elif mmproj_f16.exists() and mmproj_f16.stat().st_size > 10_000_000:
        mmproj_path = mmproj_f16
        mmproj_quant = "F16"
        print(f"[Fused:{tier_tag}] Reusing existing {mmproj_f16.name}", flush=True)
    else:
        exported = False
        if fused_hf.exists():
            try:
                convert_hf_to_gguf_qwen35(llama_dir, fused_hf, mmproj_q8, args.base_model, mmproj=True, outtype="q8_0")
                mmproj_path = mmproj_q8
                mmproj_quant = "Q8_0"
                exported = True
            except Exception as exc:
                print(f"[Fused:{tier_tag}] mmproj Q8_0 export failed ({exc}), trying F16 mmproj...", flush=True)
                mmproj_q8.unlink(missing_ok=True)
                try:
                    convert_hf_to_gguf_qwen35(llama_dir, fused_hf, mmproj_f16, args.base_model, mmproj=True, outtype="f16")
                    mmproj_path = mmproj_f16
                    mmproj_quant = "F16"
                    exported = True
                except Exception as exc2:
                    print(f"[Fused:{tier_tag}] mmproj F16 export failed ({exc2}), downloading pinned stock mmproj...", flush=True)
                    mmproj_f16.unlink(missing_ok=True)
        if not exported:
            url = STOCK_MMPROJ_URLS[tier_tag]
            print(f"[Fused:{tier_tag}] Downloading pinned stock mmproj-F16 from {url}", flush=True)
            urllib.request.urlretrieve(url, mmproj_f16)
            mmproj_path = mmproj_f16
            mmproj_quant = "F16"

    # Free fused-hf weights on disk before generating multiple quantized GGUF files
    shutil.rmtree(fused_hf, ignore_errors=True)

    # ---- Step 5: Compute imatrix on Chinese Office + Computer-Use JSON calibration corpus
    fo_train_rows = load_jsonl(fo_dir / "train.jsonl")
    cu_train_rows = load_jsonl(cu_dir / "train.jsonl")
    calib_txt = build_imatrix_corpus(fo_train_rows, cu_train_rows, out_dir / "imatrix_calib.txt")
    imatrix_file = out_dir / "imatrix.gguf"
    if not (imatrix_file.exists() and imatrix_file.stat().st_size > 1024):
        imatrix_base_cmd = [
            str(bin_dir / "llama-imatrix"),
            "-m", str(fused_f16),
            "-f", str(calib_txt),
            "-o", str(imatrix_file),
            "--chunks", str(args.imatrix_chunks),
            "-c", "512",
            "--no-ppl",
        ]
        ngl_attempts = ["99", "20", "0"] if use_cuda else ["0"]
        last_exc: Optional[Exception] = None
        for ngl in ngl_attempts:
            try:
                run_cmd(imatrix_base_cmd + ["-ngl", ngl], env=llama_env(bin_dir))
                last_exc = None
                break
            except subprocess.CalledProcessError as exc:
                last_exc = exc
                print(f"[Fused:{tier_tag}] llama-imatrix -ngl {ngl} failed ({exc}), trying next offload tier...", flush=True)
        if last_exc is not None:
            raise last_exc

    # ---- Step 6: Deep-quantize ladder from F16 + imatrix and run real llama-server gate on EACH!
    fo_eval = load_jsonl(fo_dir / "eval.jsonl")[: args.fo_eval_count]
    cu_eval = load_jsonl(cu_dir / "eval.jsonl")[: args.cu_eval_count]
    quants = [q.strip().upper() for q in args.quants.split(",") if q.strip()]

    candidates_report = []
    candidate_files: Dict[str, Path] = {}

    def eval_quant(q: str) -> dict:
        q_path = out_dir / f"{model_prefix}-ZhiDian-Fused-{q}.gguf"
        try:
            run_cmd([
                str(bin_dir / "llama-quantize"),
                "--imatrix", str(imatrix_file),
                str(fused_f16),
                str(q_path),
                q,
                str(os.cpu_count() or 8),
            ], env=llama_env(bin_dir))
            q_size = q_path.stat().st_size
            print(f"[Fused:{tier_tag}] Quantized {q}: {q_size/1e9:.2f} GB — booting llama-server gate...", flush=True)
            bench = benchmark_gguf_in_llama_server(bin_dir, use_cuda, q_path, mmproj_path, fo_eval, cu_eval, cu_dir)
            passed = (
                bench["ok"]
                and bench["overallValidJsonPct"] >= args.min_json_pct
                and bench["fileOpsExactPct"] >= args.min_fo_pct
                and bench["computerUseExactPct"] >= args.min_cu_pct
            )
            entry = {
                "quant": q,
                "file": q_path.name,
                "size": q_size,
                "sizeGB": round(q_size / 1e9, 3),
                "passedGate": passed,
                **bench,
            }
            candidates_report.append(entry)
            candidate_files[q] = q_path
            print(f"[Fused:{tier_tag}] GATE {q}: passed={passed} | {json.dumps(entry, ensure_ascii=False)}", flush=True)
            return entry
        except Exception as exc:
            print(f"[Fused:{tier_tag}] Quant/eval failed for {q}: {exc}", flush=True)
            entry = {"quant": q, "ok": False, "passedGate": False, "error": str(exc)}
            candidates_report.append(entry)
            q_path.unlink(missing_ok=True)
            return entry

    for q in quants:
        eval_quant(q)

    # Safety-net ceiling: if none of the ultra-compact quants passed the gate and Q4_K_M wasn't tested yet, test Q4_K_M
    if not any(c.get("passedGate") for c in candidates_report) and "Q4_K_M" not in quants:
        print(f"[Fused:{tier_tag}] No ultra-low quant passed gate; running Q4_K_M safety-net...", flush=True)
        eval_quant("Q4_K_M")

    # Clean up massive F16 intermediate file
    fused_f16.unlink(missing_ok=True)

    # Pick SMALLEST candidate that passed the accuracy gate (fallback to highest overallExactPct)
    passing = [c for c in candidates_report if c.get("passedGate")]
    if passing:
        winner = min(passing, key=lambda c: c["size"])
    else:
        valid = [c for c in candidates_report if c.get("ok")]
        if not valid:
            raise RuntimeError("No quantized candidate succeeded in llama-server benchmark!")
        winner = max(valid, key=lambda c: (c["overallExactPct"], -c["size"]))

    win_path = candidate_files[winner["quant"]]
    winner["sha256"] = sha256_file(win_path)
    mmproj_size = mmproj_path.stat().st_size
    mmproj_sha = sha256_file(mmproj_path)

    # Copy winning smallest fused GGUF + mmproj + full benchmark report into save_dir
    shutil.copy2(win_path, save_dir / win_path.name)
    shutil.copy2(mmproj_path, save_dir / mmproj_path.name)
    for q_name, p in candidate_files.items():
        if q_name != winner["quant"]:
            p.unlink(missing_ok=True)

    report = {
        "id": f"qwen3.5-{tier_tag}-fused",
        "tier": "advanced" if tier_tag == "9b" else "basic",
        "baseModel": args.base_model,
        "llamaCppTag": LLAMA_CPP_TAG,
        "useCudaEval": use_cuda,
        "pruning": {
            "originalParams": prune_manifest["originalParams"],
            "prunedParams": prune_manifest["prunedParams"],
            "reductionPct": prune_manifest["reductionPct"],
            "originalLayers": prune_manifest["originalLayers"],
            "keptLayers": prune_manifest["keptLayers"],
            "prunedLayerIndices": prune_manifest["prunedLayerIndices"],
            "originalVocab": prune_manifest["originalVocab"],
            "prunedVocab": prune_manifest["prunedVocab"],
        },
        "fusionTraining": train_stats,
        "gateThresholds": {
            "minValidJsonPct": args.min_json_pct,
            "minFileOpsExactPct": args.min_fo_pct,
            "minComputerUseExactPct": args.min_cu_pct,
        },
        "mmproj": {
            "file": mmproj_path.name,
            "quant": mmproj_quant,
            "size": mmproj_size,
            "sha256": mmproj_sha,
        },
        "winner": winner,
        "candidates": candidates_report,
        "totalSeconds": round(time.time() - t0, 1),
    }
    report_file = save_dir / f"fused-quant-benchmark-{tier_tag}.json"
    report_file.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"[Fused:{tier_tag}] WINNER={winner['quant']} ({winner['sizeGB']} GB) DONE:", json.dumps(report, indent=2, ensure_ascii=False), flush=True)


def main() -> int:
    p = argparse.ArgumentParser(description="ZhiDian v0.6 Prune -> Joint Heal/Fuse -> imatrix Deep-Quant + llama-server Gate")
    p.add_argument("--base-model", default="Qwen/Qwen3.5-4B")
    p.add_argument("--out", default="/content/zhidian-fused")
    p.add_argument("--save-dir", default="/content/zhidian-v06/artifacts")
    p.add_argument("--target-vocab-size", type=int, default=131072)
    p.add_argument("--prune-layers", type=int, default=4)
    p.add_argument("--cu-train-count", type=int, default=600)
    p.add_argument("--fo-train-count", type=int, default=800)
    p.add_argument("--cu-eval-count", type=int, default=24)
    p.add_argument("--fo-eval-count", type=int, default=40)
    p.add_argument("--rank", type=int, default=16)
    p.add_argument("--lr", type=float, default=1.5e-4)
    p.add_argument("--epochs", type=int, default=2)
    p.add_argument("--steps", type=int, default=0)
    p.add_argument("--accum", type=int, default=4)
    p.add_argument("--load-in-4bit", default="auto", choices=["auto", "true", "false"])
    p.add_argument("--imatrix-chunks", type=int, default=40)
    p.add_argument("--quants", default=",".join(DEFAULT_QUANTS))
    p.add_argument("--min-json-pct", type=float, default=95.0)
    p.add_argument("--min-fo-pct", type=float, default=90.0)
    p.add_argument("--min-cu-pct", type=float, default=85.0)
    p.add_argument("--seed", type=int, default=2026)
    p.add_argument("--validate-only", action="store_true")
    args = p.parse_args()
    if args.validate_only:
        print(json.dumps({"ok": True, "tier": infer_tier(args.base_model)[0], "quants": args.quants.split(",")}))
        return 0
    run_pipeline(args)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
