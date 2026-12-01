#!/usr/bin/env python3
"""Unified Dual-Tier (4B Basic & 9B Advanced) LoRA/QLoRA Trainer, Base-vs-LoRA Held-Out Evaluator
& GGUF Converter for Colab Cards 2, 3, 5, 6 (ZhiDian v0.6).

Supports:
  - `--task computer-use` (Card 2 for 4B / Card 5 for 9B): Multimodal VLM LoRA
    (vision tower frozen -> stock mmproj works unchanged!)
    Outputs `zhidian-v06-computer-use-lora.gguf` (4B) or `zhidian-v06-9b-computer-use-lora.gguf` (9B).
  - `--task file-ops` (Card 3 for 4B / Card 6 for 9B): Text/JSON File Classification,
    Word/PDF/8-Theme-PPT/Image-Edit & Skills Routing LoRA.
    Outputs `zhidian-v06-file-ops-lora.gguf` (4B) or `zhidian-v06-9b-file-ops-lora.gguf` (9B).

CPU validation mode (verifies dataset formatting & evaluation metrics without GPU):
    python3 train/v06-colab/train_v06_lora.py --task file-ops --data /tmp/file_ops_data --validate-only
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import random
import shutil
import subprocess
import sys
import time
from pathlib import Path
from typing import Dict, List, Tuple


LLAMA_CPP_TAG = "b12110"
TEXT_LORA_MODULES = ("q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj")


def load_jsonl(path: Path) -> List[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def infer_tier_and_output(task: str, base_model: str, explicit_name: str = "") -> Tuple[str, str, str]:
    """Return (tier_tag, gguf_filename, report_filename)."""
    is_9b = "9b" in base_model.lower()
    tier_tag = "9b" if is_9b else "4b"
    if explicit_name:
        gguf_name = explicit_name
    elif is_9b:
        gguf_name = f"zhidian-v06-9b-{task}-lora.gguf"
    else:
        gguf_name = f"zhidian-v06-{task}-lora.gguf"
    report_name = f"{task}-{tier_tag}-eval-report.json"
    return tier_tag, gguf_name, report_name


def parse_json_reply(raw: str):
    cleaned = str(raw or "").strip().split("</think>")[-1].strip()
    if cleaned.startswith("```"):
        cleaned = cleaned.removeprefix("```json").removeprefix("```").removesuffix("```").strip()
    try:
        return json.loads(cleaned)
    except Exception:
        start, end = cleaned.find("{"), cleaned.rfind("}")
        if start >= 0 and end > start:
            try:
                return json.loads(cleaned[start : end + 1])
            except Exception:
                return None
    return None


def score_prediction(task: str, expected: dict, actual: dict | None) -> Dict[str, bool]:
    if not isinstance(actual, dict):
        return {"valid_json": False, "exact": False, "point_hit": False}
    if task == "computer-use":
        kind_ok = actual.get("kind") == expected.get("kind")
        if expected.get("kind") in ("mouse_click", "mouse_double_click", "mouse_right_click", "mouse_scroll"):
            try:
                dx = abs(float(actual.get("x", -999)) - float(expected["x"]))
                dy = abs(float(actual.get("y", -999)) - float(expected["y"]))
                hit = kind_ok and dx <= 75 and dy <= 75
            except Exception:
                hit = False
            return {"valid_json": True, "exact": hit, "point_hit": hit}
        if expected.get("kind", "").startswith("uia_"):
            ok = kind_ok and actual.get("controlId") == expected.get("controlId")
            return {"valid_json": True, "exact": ok, "point_hit": ok}
        if expected.get("kind") == "key_hotkey":
            ok = kind_ok and str(actual.get("keys", "")).lower() == str(expected.get("keys", "")).lower()
            return {"valid_json": True, "exact": ok, "point_hit": ok}
        return {"valid_json": True, "exact": kind_ok, "point_hit": kind_ok}

    # file-ops task: either classification (`category`) or action plan (`steps`)
    if "category" in expected:
        ok = actual.get("category") == expected.get("category")
        return {"valid_json": True, "exact": ok, "point_hit": ok}
    exp_steps = expected.get("steps") or []
    act_steps = actual.get("steps") or []
    ok = (
        isinstance(act_steps, list)
        and len(act_steps) == len(exp_steps)
        and all(
            isinstance(a, dict) and a.get("actionId") == e.get("actionId")
            for a, e in zip(act_steps, exp_steps)
        )
    )
    return {"valid_json": True, "exact": ok, "point_hit": ok}


def validate_dataset(task: str, data_dir: Path) -> dict:
    train_rows = load_jsonl(data_dir / "train.jsonl")
    eval_rows = load_jsonl(data_dir / "eval.jsonl")
    assert len(train_rows) > 0 and len(eval_rows) > 0
    for split_name, rows in [("train", train_rows), ("eval", eval_rows)]:
        for row in rows:
            parsed = parse_json_reply(row["answer"])
            s = score_prediction(task, row["expected"], parsed)
            assert s["valid_json"] and s["exact"], f"Broken ground truth in {split_name} {row['id']}: {row['answer']}"
            if task == "computer-use":
                img_path = data_dir / row["image"]
                assert img_path.is_file(), f"Missing image {img_path}"
    report = {
        "task": task,
        "train_count": len(train_rows),
        "eval_count": len(eval_rows),
        "ground_truth_valid": True,
    }
    print(json.dumps(report, indent=2, ensure_ascii=False))
    return report


def run_training(args: argparse.Namespace) -> None:
    import torch
    from PIL import Image
    from peft import LoraConfig, get_peft_model, prepare_model_for_kbit_training
    from transformers import AutoModelForImageTextToText, AutoProcessor, AutoTokenizer, BitsAndBytesConfig

    t0 = time.time()
    tier_tag, gguf_name, report_name = infer_tier_and_output(args.task, args.base_model, args.output_name)
    data_dir = Path(args.data).resolve()
    out_dir = Path(args.out).resolve()
    adapter_dir = out_dir / "adapter"
    out_dir.mkdir(parents=True, exist_ok=True)
    validate_dataset(args.task, data_dir)

    assert torch.cuda.is_available(), "Colab CUDA GPU is required for training (use --validate-only on CPU)."
    device = torch.device("cuda")
    dtype = torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16
    vram_gb = torch.cuda.get_device_properties(0).total_memory / (1024 ** 3)
    use_4bit = (args.load_in_4bit == "true") or (args.load_in_4bit == "auto" and tier_tag == "9b" and vram_gb < 30.0)
    torch.manual_seed(args.seed)
    random.seed(args.seed)

    print(
        f"[{args.task}:{tier_tag}] GPU={torch.cuda.get_device_name(0)} ({vram_gb:.1f}GB) "
        f"dtype={dtype} 4bit={use_4bit} base={args.base_model}",
        flush=True,
    )
    processor = AutoProcessor.from_pretrained(args.base_model)
    tokenizer = getattr(processor, "tokenizer", None) or AutoTokenizer.from_pretrained(args.base_model)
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
        )
        load_kwargs["device_map"] = {"": 0}
        model = AutoModelForImageTextToText.from_pretrained(args.base_model, **load_kwargs)
        model = prepare_model_for_kbit_training(model, use_gradient_checkpointing=True)
    else:
        model = AutoModelForImageTextToText.from_pretrained(args.base_model, **load_kwargs).to(device)

    # Freeze vision tower so the resulting GGUF LoRA applies cleanly to the text GGUF + stock mmproj!
    targets = [
        name
        for name, mod in model.named_modules()
        if isinstance(mod, torch.nn.Linear)
        and "visual" not in name
        and "vision" not in name
        and name.rsplit(".", 1)[-1] in TEXT_LORA_MODULES
    ]
    if use_4bit:
        # In 4-bit QLoRA, quantized linear modules are bitsandbytes Linear4bit rather than nn.Linear
        targets = [
            name
            for name, mod in model.named_modules()
            if (isinstance(mod, torch.nn.Linear) or "Linear4bit" in type(mod).__name__)
            and "visual" not in name
            and "vision" not in name
            and name.rsplit(".", 1)[-1] in TEXT_LORA_MODULES
        ]
    assert targets, "No language-model linear layers matched for LoRA."
    model = get_peft_model(
        model,
        LoraConfig(
            r=args.rank,
            lora_alpha=args.rank * 2,
            lora_dropout=0.05,
            target_modules=targets,
            bias="none",
        ),
    )
    if not use_4bit:
        model.gradient_checkpointing_enable(gradient_checkpointing_kwargs={"use_reentrant": False})
        model.enable_input_require_grads()
    model.config.use_cache = False
    trainable = sum(p.numel() for p in model.parameters() if p.requires_grad)
    print(f"[{args.task}:{tier_tag}] LoRA modules={len(targets)} trainable={trainable/1e6:.2f}M", flush=True)

    train_rows = load_jsonl(data_dir / "train.jsonl")
    eval_rows = load_jsonl(data_dir / "eval.jsonl")
    random.shuffle(train_rows)

    def encode_row(row: dict, with_answer: bool):
        if args.task == "computer-use":
            img = Image.open(data_dir / row["image"]).convert("RGB")
            messages = [
                {"role": "system", "content": [{"type": "text", "text": row["system"]}]},
                {"role": "user", "content": [{"type": "image", "image": img}, {"type": "text", "text": row["user"]}]},
            ]
            enc = processor.apply_chat_template(
                messages, add_generation_prompt=True, tokenize=True, return_dict=True, return_tensors="pt", enable_thinking=False
            )
            enc = {k: v.to(device) for k, v in enc.items()}
            prompt_len = enc["input_ids"].shape[1]
            if not with_answer:
                return enc, prompt_len
            ans_ids = tokenizer.encode(row["answer"], add_special_tokens=False) + [eos_id]
            ans_t = torch.tensor([ans_ids], dtype=enc["input_ids"].dtype, device=device)
            for key, val in list(enc.items()):
                if key not in ("input_ids", "attention_mask") and val.dim() == 2 and val.shape[1] == prompt_len:
                    enc[key] = torch.cat([val, torch.zeros((1, ans_t.shape[1]), dtype=val.dtype, device=device)], dim=1)
            enc["input_ids"] = torch.cat([enc["input_ids"], ans_t], dim=1)
            enc["attention_mask"] = torch.ones_like(enc["input_ids"])
            return enc, prompt_len
        else:
            prompt_txt = tokenizer.apply_chat_template(
                [{"role": "system", "content": row["system"]}, {"role": "user", "content": row["user"]}],
                tokenize=False, add_generation_prompt=True, enable_thinking=False,
            )
            p_ids = tokenizer.encode(prompt_txt, add_special_tokens=False)
            if not with_answer:
                t = torch.tensor([p_ids], device=device)
                return {"input_ids": t, "attention_mask": torch.ones_like(t)}, len(p_ids)
            a_ids = tokenizer.encode(row["answer"], add_special_tokens=False) + [eos_id]
            t = torch.tensor([p_ids + a_ids], device=device)
            return {"input_ids": t, "attention_mask": torch.ones_like(t)}, len(p_ids)

    params = [p for p in model.parameters() if p.requires_grad]
    opt = torch.optim.AdamW(params, lr=args.lr, weight_decay=0.01)
    total_steps = args.steps if args.steps > 0 else math.ceil(len(train_rows) * args.epochs / args.accum)
    warm = max(1, int(total_steps * 0.06))
    sched = torch.optim.lr_scheduler.LambdaLR(
        opt,
        lambda s: (s + 1) / warm if s < warm else 0.5 * (1 + math.cos(math.pi * (s - warm) / max(1, total_steps - warm))),
    )

    model.train()
    opt.zero_grad(set_to_none=True)
    losses = []
    for step in range(total_steps):
        step_loss = 0.0
        for micro in range(args.accum):
            row = train_rows[(step * args.accum + micro) % len(train_rows)]
            batch, prompt_len = encode_row(row, with_answer=True)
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
        if step % 10 == 0 or step + 1 == total_steps:
            print(
                f"[{args.task}:{tier_tag}] step {step+1}/{total_steps} loss={step_loss:.4f} "
                f"mem={torch.cuda.max_memory_allocated()/2**20:.0f}MiB elapsed={time.time()-t0:.0f}s",
                flush=True,
            )

    model.save_pretrained(adapter_dir)
    tokenizer.save_pretrained(adapter_dir)

    # Held-out evaluation: evaluate BOTH LoRA AND base model (via disable_adapter) on the exact same split
    model.gradient_checkpointing_disable()
    model.config.use_cache = True
    model.eval()
    eval_subset = eval_rows[: args.eval_limit] if args.eval_limit > 0 else eval_rows

    def run_eval_pass(tag: str) -> Tuple[float, float]:
        vj, ex = 0, 0
        for idx, row in enumerate(eval_subset):
            enc, p_len = encode_row(row, with_answer=False)
            with torch.inference_mode():
                gen = model.generate(
                    **enc,
                    max_new_tokens=160,
                    do_sample=False,
                    pad_token_id=tokenizer.pad_token_id,
                    eos_token_id=eos_id,
                )
            reply = tokenizer.decode(gen[0, p_len:], skip_special_tokens=True)
            sc = score_prediction(args.task, row["expected"], parse_json_reply(reply))
            vj += int(sc["valid_json"])
            ex += int(sc["exact"])
            if (idx + 1) % 25 == 0 or idx + 1 == len(eval_subset):
                print(
                    f"[{args.task}:{tier_tag}][eval:{tag}] {idx+1}/{len(eval_subset)} "
                    f"valid_json={vj/(idx+1)*100:.1f}% exact={ex/(idx+1)*100:.1f}%",
                    flush=True,
                )
        n = max(1, len(eval_subset))
        return round(vj / n * 100, 2), round(ex / n * 100, 2)

    lora_vj, lora_ex = run_eval_pass("lora")
    base_vj, base_ex = 0.0, 0.0
    if not args.skip_base_eval:
        with model.disable_adapter():
            base_vj, base_ex = run_eval_pass("base")

    # Convert PEFT adapter -> GGUF via llama.cpp b12110
    gguf_path = out_dir / gguf_name
    gguf_size, gguf_sha = 0, ""
    if not args.skip_gguf:
        llama_dir = out_dir / "llama.cpp"
        if not llama_dir.exists():
            subprocess.run(["git", "clone", "--depth", "1", "--branch", LLAMA_CPP_TAG, "https://github.com/ggml-org/llama.cpp", str(llama_dir)], check=True)
        from huggingface_hub import snapshot_download
        base_local = args.base_model if Path(args.base_model).is_dir() else snapshot_download(args.base_model)
        conv_env = os.environ.copy()
        conv_env["PYTHONPATH"] = f"{llama_dir / 'gguf-py'}:{conv_env.get('PYTHONPATH', '')}"
        subprocess.run(
            [sys.executable, str(llama_dir / "convert_lora_to_gguf.py"), "--base", base_local, "--outtype", "f16", "--outfile", str(gguf_path), str(adapter_dir)],
            check=True,
            env=conv_env,
        )
        gguf_size = gguf_path.stat().st_size
        gguf_sha = sha256_file(gguf_path)

    report = {
        "task": args.task,
        "tier": "advanced" if tier_tag == "9b" else "basic",
        "baseModel": args.base_model,
        "gpu": torch.cuda.get_device_name(0),
        "loadIn4Bit": use_4bit,
        "rank": args.rank,
        "trainableParams": trainable,
        "steps": total_steps,
        "lossFirst": round(losses[0], 4),
        "lossLast": round(losses[-1], 4),
        "evalCount": len(eval_subset),
        "baseValidJsonPct": base_vj,
        "baseExactAccuracyPct": base_ex,
        "validJsonPct": lora_vj,
        "exactAccuracyPct": lora_ex,
        "deltaExactAccuracyPct": round(lora_ex - base_ex, 2),
        "adapterFile": gguf_name,
        "size": gguf_size,
        "sha256": gguf_sha,
        "seconds": round(time.time() - t0, 1),
    }
    (out_dir / report_name).write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    (out_dir / "eval-report.json").write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    if args.save_dir:
        save_dir = Path(args.save_dir)
        save_dir.mkdir(parents=True, exist_ok=True)
        shutil.copy2(out_dir / report_name, save_dir / report_name)
        if tier_tag == "4b":
            shutil.copy2(out_dir / report_name, save_dir / f"{args.task}-eval-report.json")
        if gguf_path.exists():
            shutil.copy2(gguf_path, save_dir / gguf_path.name)
    print(f"[{args.task}:{tier_tag}] DONE:", json.dumps(report, indent=2, ensure_ascii=False), flush=True)


def main() -> int:
    p = argparse.ArgumentParser(description="ZhiDian v0.6 dual-tier (4B/9B) unified Colab LoRA trainer")
    p.add_argument("--task", required=True, choices=["computer-use", "file-ops"])
    p.add_argument("--base-model", default="Qwen/Qwen3.5-4B")
    p.add_argument("--output-name", default="", help="Optional GGUF filename override")
    p.add_argument("--data", required=True)
    p.add_argument("--out", default="/content/zhidian_lora_out")
    p.add_argument("--save-dir", default="", help="Optional Google Drive / artifacts folder to copy final GGUF & report")
    p.add_argument("--rank", type=int, default=16)
    p.add_argument("--lr", type=float, default=1.5e-4)
    p.add_argument("--epochs", type=int, default=2)
    p.add_argument("--steps", type=int, default=0, help="Override total optimizer steps (0 = use epochs)")
    p.add_argument("--accum", type=int, default=4)
    p.add_argument("--eval-limit", type=int, default=80)
    p.add_argument("--load-in-4bit", default="auto", choices=["auto", "true", "false"])
    p.add_argument("--skip-base-eval", action="store_true")
    p.add_argument("--seed", type=int, default=2026)
    p.add_argument("--skip-gguf", action="store_true")
    p.add_argument("--validate-only", action="store_true", help="CPU-only dataset and scorer verification")
    args = p.parse_args()
    if args.validate_only:
        validate_dataset(args.task, Path(args.data))
        return 0
    run_training(args)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
