#!/usr/bin/env python3
"""Colab Card 1 / Card 4 — Structural Weight Stripping & Pruning for Qwen3.5-4B & Qwen3.5-9B (ZhiDian v0.6).

Performs two complementary, hardware-friendly model slimming passes:
  1. Vocabulary & Embedding/LM-Head Pruning (GPT-2 byte-level BPE aware + merge-ancestor closure):
     decodes byte-level BPE tokens to real UTF-8 before classifying CJK/ASCII, preserves 100% of
     256 byte tokens, all special/added tokens (including added_tokens_decoder), all BPE merge
     ancestors, Chinese (CJK) vocabulary, and high-frequency English/code/JSON subwords.
     Rewrites tokenizer.json, vocab.json, merges.txt, tokenizer_config.json, and config.json consistently.
  2. Block-Importance (ShortGPT cosine-distance) Structured Layer Pruning: scores each
     decoder layer on Chinese Office + GUI Computer-Use calibration prompts and removes
     whole `full_attention_interval`-aligned hybrid blocks (Qwen3.5 interval=4) so GGUF
     and llama.cpp remain 100% compliant.
  3. llama.cpp b12110 GGUF export (Q4_K_M / IQ4_XS / Q5_K_M) + real llama-completion smoke test
     + SHA-256 manifest ready for ZhiDian `models/v06-adapters.json`.

Dry-run self-test (runs on CPU without downloading multi-GB weights):
    python3 train/v06-colab/prune_weights.py --dry-run-synthetic --out /tmp/prune_check
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tarfile
import time
import unicodedata
import urllib.request
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

import numpy as np


BASE_MODEL_DEFAULT = "Qwen/Qwen3.5-4B"
LLAMA_CPP_TAG = "b12110"

CALIBRATION_PROMPTS = [
    "你是办公文件助手。请将框选的「年度财务预算表.xlsx」与「项目采购合同.docx」分别分类整理到对应子目录，并输出严格 JSON。",
    "你是桌面图层进程交互智能体。目标进程 EXCEL.EXE (PID 4210)，请点击工具栏上的「导出 PDF」按钮，输出归一化 [0..1000] 坐标 JSON。",
    "当前正在运行的文件为「季度汇报路演.pptx」，已关闭且释放文件锁。请给出归档分类与路径建议。",
    "请分析截图中的红色超支行，标出具体单元格坐标，并说明偏差百分比与可能原因。",
    "用户框选了 3 张 PNG 截图，要求使用 RMBG-1.4 去除背景并输出透明底 PNG，请规划动作步骤 JSON。",
    "把这几份文档用暗黑科技风多布局模板生成原生可编辑 PPTX，并输出 JSON 行动步骤。",
    "Summarize the attached contract clauses regarding payment milestones, confidentiality, and delivery deadlines in concise Chinese.",
    '{"kind":"mouse_click","x":640,"y":220,"reason":"点击确认导出按钮","done":false}',
    '{"category":"合同协议","reason":"正文包含甲方乙方签章与付款条款"}',
]


def _build_gpt2_unicode_to_bytes() -> Dict[str, int]:
    bs = (
        list(range(ord("!"), ord("~") + 1))
        + list(range(ord("¡"), ord("¬") + 1))
        + list(range(ord("®"), ord("ÿ") + 1))
    )
    cs = bs[:]
    n = 0
    for b in range(256):
        if b not in bs:
            bs.append(b)
            cs.append(256 + n)
            n += 1
    return {chr(c): b for b, c in zip(bs, cs)}


_GPT2_U2B = _build_gpt2_unicode_to_bytes()


def decode_bpe_token(token_str: str) -> Optional[str]:
    """Decode GPT-2/Qwen byte-level BPE token string to UTF-8 text.
    Returns None for partial multi-byte UTF-8 intermediates (kept via BPE merge closure)."""
    if not token_str:
        return ""
    if token_str.startswith("<") and token_str.endswith(">"):
        return token_str
    if all(ch in _GPT2_U2B for ch in token_str):
        raw = bytes(_GPT2_U2B[ch] for ch in token_str)
        try:
            return raw.decode("utf-8")
        except UnicodeDecodeError:
            return None
    return token_str


def classify_token(token_str: str) -> str:
    """Classify a vocab token as 'ascii', 'cjk', 'partial', or 'other'."""
    if not token_str:
        return "ascii"
    if token_str.startswith("<") and token_str.endswith(">"):
        return "ascii"
    dec = decode_bpe_token(token_str)
    if dec is None:
        return "partial"
    if all(ord(ch) < 128 for ch in dec):
        return "ascii"
    kept = 0
    has_cjk = False
    for ch in dec:
        cp = ord(ch)
        if cp < 128:
            kept += 1
        elif 0x4E00 <= cp <= 0x9FFF or 0x3400 <= cp <= 0x4DBF:
            kept += 1
            has_cjk = True
        elif 0x3000 <= cp <= 0x303F or 0xFF00 <= cp <= 0xFFEF:
            kept += 1
            has_cjk = True
        elif unicodedata.category(ch).startswith(("P", "S", "Z", "N")):
            kept += 1
    if len(dec) > 0 and (kept / len(dec)) >= 0.75:
        return "cjk" if has_cjk else "ascii"
    return "other"


def is_cjk_or_ascii_token(token_str: str) -> bool:
    return classify_token(token_str) in ("ascii", "cjk")


def _parse_merge_parents(merges: Optional[Sequence]) -> Dict[str, Tuple[str, str]]:
    parents: Dict[str, Tuple[str, str]] = {}
    if not merges:
        return parents
    for m in merges:
        if isinstance(m, str):
            parts = m.split(" ")
            if len(parts) == 2:
                parents[parts[0] + parts[1]] = (parts[0], parts[1])
        elif isinstance(m, list) and len(m) == 2:
            parents[m[0] + m[1]] = (m[0], m[1])
    return parents


def _collect_ancestors(tok: str, vocab: Dict[str, int], parents: Dict[str, Tuple[str, str]], keep_ids: set) -> List[int]:
    """Return missing token IDs needed to keep the full BPE merge chain for `tok` intact."""
    stack = [tok]
    needed: List[int] = []
    seen = set()
    while stack:
        cur = stack.pop()
        if cur in seen or cur not in vocab:
            continue
        seen.add(cur)
        cid = int(vocab[cur])
        if cid in keep_ids:
            continue
        needed.append(cid)
        if cur in parents:
            a, b = parents[cur]
            if a in vocab and int(vocab[a]) not in keep_ids:
                stack.append(a)
            if b in vocab and int(vocab[b]) not in keep_ids:
                stack.append(b)
    return needed


def select_pruned_vocab_ids(
    vocab: Dict[str, int],
    special_ids: Sequence[int],
    target_vocab_size: int,
    max_embedding_rows: int = 0,
    merges: Optional[Sequence] = None,
) -> Tuple[List[int], Dict[int, int]]:
    """Select sorted original token IDs to retain and build old_id -> new_id remap table.
    Preserves ALL 256 byte tokens, ALL added/special token IDs, balanced high-frequency
    ASCII/code/JSON + Chinese (CJK) tokens, and complete BPE merge ancestor chains."""
    max_vocab_id = max(vocab.values()) + 1 if vocab else 0
    max_spec_id = max((int(i) for i in special_ids if int(i) >= 0), default=-1) + 1
    total_vocab = max(len(vocab), max_vocab_id, max_spec_id, int(max_embedding_rows))
    target = max(256, min(total_vocab, int(target_vocab_size)))
    special_set = set(int(i) for i in special_ids if 0 <= int(i) < total_vocab)

    id_to_tok = {int(idx): tok for tok, idx in vocab.items()}
    parents = _parse_merge_parents(merges)
    mandatory = set(special_set)
    # Preserve first 256 byte-level tokens unconditionally so fallback encoding never breaks.
    for i in range(min(256, total_vocab)):
        mandatory.add(i)

    ascii_ids: List[int] = []
    cjk_ids: List[int] = []
    partial_ids: List[int] = []
    fallback_ids: List[int] = []
    for idx in sorted(id_to_tok.keys()):
        if idx in mandatory:
            continue
        kind = classify_token(id_to_tok[idx])
        if kind == "ascii":
            ascii_ids.append(idx)
        elif kind == "cjk":
            cjk_ids.append(idx)
        elif kind == "partial":
            partial_ids.append(idx)
        else:
            fallback_ids.append(idx)

    keep = set(mandatory)

    def try_add(idx: int) -> bool:
        if idx in keep:
            return True
        tok = id_to_tok.get(idx)
        if tok is None:
            if len(keep) + 1 <= target:
                keep.add(idx)
                return True
            return False
        needed = _collect_ancestors(tok, vocab, parents, keep)
        if len(keep) + len(needed) <= target:
            keep.update(needed)
            return True
        return False

    # Pass 1: Keep core ASCII/English/code/JSON tokens up to half of budget (lowest ID = highest BPE frequency)
    ascii_core_cap = max(256, (target - len(keep)) // 2)
    ascii_added = 0
    for idx in ascii_ids:
        if len(keep) >= target or ascii_added >= ascii_core_cap:
            break
        before = len(keep)
        if try_add(idx):
            ascii_added += len(keep) - before

    # Pass 2: Keep ALL Chinese / CJK tokens + their UTF-8 merge ancestors (up to budget)
    for idx in cjk_ids:
        if len(keep) >= target:
            break
        try_add(idx)

    # Pass 3: Fill remaining budget with remaining ASCII, partial UTF-8 intermediates, then fallback
    for pool in (ascii_ids, partial_ids, fallback_ids):
        for idx in pool:
            if len(keep) >= target:
                break
            try_add(idx)

    kept_sorted = sorted(keep)
    old_to_new = {old_id: new_id for new_id, old_id in enumerate(kept_sorted)}
    return kept_sorted, old_to_new


def remap_tokenizer_json(tok_json: dict, kept_ids: List[int], old_to_new: Dict[int, int]) -> dict:
    """Rewrite Hugging Face fast `tokenizer.json` vocab, BPE merges & added_tokens consistently."""
    out = json.loads(json.dumps(tok_json))
    model = out.get("model", {})
    old_vocab: Dict[str, int] = model.get("vocab", {})
    kept_tokens = set()
    new_vocab: Dict[str, int] = {}
    for tok, old_id in old_vocab.items():
        if old_id in old_to_new:
            new_vocab[tok] = old_to_new[old_id]
            kept_tokens.add(tok)
    model["vocab"] = new_vocab

    if isinstance(model.get("merges"), list):
        new_merges = []
        for merge in model["merges"]:
            if isinstance(merge, str):
                parts = merge.split(" ")
                if len(parts) == 2 and parts[0] in kept_tokens and parts[1] in kept_tokens and (parts[0] + parts[1]) in kept_tokens:
                    new_merges.append(merge)
            elif isinstance(merge, list) and len(merge) == 2:
                a, b = merge
                if a in kept_tokens and b in kept_tokens and (a + b) in kept_tokens:
                    new_merges.append(merge)
        model["merges"] = new_merges
    out["model"] = model

    if isinstance(out.get("added_tokens"), list):
        remapped_added = []
        for item in out["added_tokens"]:
            oid = item.get("id")
            if oid in old_to_new:
                cloned = dict(item)
                cloned["id"] = old_to_new[oid]
                remapped_added.append(cloned)
        out["added_tokens"] = remapped_added
    return out


def sync_legacy_bpe_files(hf_out: Path, remapped_tok: dict) -> None:
    """Keep vocab.json and merges.txt strictly synchronized with remapped tokenizer.json
    so llama.cpp convert_hf_to_gguf.py never loads stale unpruned vocab files."""
    model = remapped_tok.get("model", {})
    new_vocab = model.get("vocab")
    if isinstance(new_vocab, dict) and (hf_out / "vocab.json").exists():
        (hf_out / "vocab.json").write_text(
            json.dumps(new_vocab, ensure_ascii=False),
            encoding="utf-8",
        )
    new_merges = model.get("merges")
    if isinstance(new_merges, list) and (hf_out / "merges.txt").exists():
        lines = ["#version: 0.2"]
        for m in new_merges:
            if isinstance(m, str):
                lines.append(m)
            elif isinstance(m, list) and len(m) == 2:
                lines.append(f"{m[0]} {m[1]}")
        (hf_out / "merges.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")


def compute_block_importance(layer_inputs: List[np.ndarray], layer_outputs: List[np.ndarray]) -> List[float]:
    """ShortGPT Block Importance: BI_l = 1 - E[cos(h_l, h_{l+1})]. Lower BI => more redundant layer."""
    scores: List[float] = []
    for h_in, h_out in zip(layer_inputs, layer_outputs):
        a = h_in.reshape(-1, h_in.shape[-1]).astype(np.float64)
        b = h_out.reshape(-1, h_out.shape[-1]).astype(np.float64)
        dot = np.sum(a * b, axis=-1)
        norm = np.linalg.norm(a, axis=-1) * np.linalg.norm(b, axis=-1) + 1e-12
        cos = np.clip(dot / norm, -1.0, 1.0)
        scores.append(float(1.0 - np.mean(cos)))
    return scores


def select_layers_to_prune(
    bi_scores: Sequence[float],
    prune_count: int,
    keep_first: int = 2,
    keep_last: int = 2,
) -> Tuple[List[int], List[int]]:
    """Choose `prune_count` lowest-importance interior layers to remove."""
    n = len(bi_scores)
    candidates = [i for i in range(keep_first, max(keep_first, n - keep_last))]
    k = max(0, min(prune_count, len(candidates)))
    ranked = sorted(candidates, key=lambda idx: (bi_scores[idx], idx))
    pruned = sorted(ranked[:k])
    pruned_set = set(pruned)
    kept = [i for i in range(n) if i not in pruned_set]
    return kept, pruned


def select_hybrid_blocks_to_prune(
    bi_scores: Sequence[float],
    prune_layers: int,
    interval: int,
    keep_first: int = 4,
    keep_last: int = 4,
) -> Tuple[List[int], List[int]]:
    """For hybrid models (e.g. Qwen3.5 with full_attention_interval=4), prune whole interval-sized
    blocks so `full_attention_interval` and `layer_types` remain 100% GGUF / llama.cpp compliant."""
    n = len(bi_scores)
    if interval <= 1 or n % interval != 0:
        return select_layers_to_prune(bi_scores, prune_layers, keep_first=keep_first, keep_last=keep_last)
    num_blocks = n // interval
    first_blk = max(1, (keep_first + interval - 1) // interval)
    last_blk = max(1, (keep_last + interval - 1) // interval)
    candidate_blocks = list(range(first_blk, max(first_blk, num_blocks - last_blk)))
    blocks_to_drop = max(0, min(len(candidate_blocks), max(1, round(prune_layers / interval)) if prune_layers > 0 else 0))
    scored = []
    for b in candidate_blocks:
        start = b * interval
        avg_bi = float(np.mean(bi_scores[start : start + interval]))
        scored.append((avg_bi, b))
    scored.sort()
    dropped_blocks = sorted(b for _, b in scored[:blocks_to_drop])
    pruned = []
    for b in dropped_blocks:
        pruned.extend(range(b * interval, (b + 1) * interval))
    pruned_set = set(pruned)
    kept = [i for i in range(n) if i not in pruned_set]
    return kept, pruned


def infer_model_spec(base_model: str, explicit_id: str = "") -> Tuple[str, str, str]:
    """Return (catalog_id, gguf_prefix, tier_tag) for 4B or 9B base models."""
    low = base_model.lower()
    if explicit_id:
        mid = explicit_id
    elif "9b" in low:
        mid = "qwen3.5-9b-pruned"
    else:
        mid = "qwen3.5-4b-pruned"
    if "9b" in mid or "9b" in low:
        return mid, "Qwen3.5-9B-ZhiDian-Pruned", "9b"
    return mid, "Qwen3.5-4B-ZhiDian-Pruned", "4b"


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def run_dry_run_synthetic(out_dir: Path, target_vocab_size: int, prune_layers: int) -> dict:
    """CPU-only end-to-end verification of byte-level BPE CJK decoding, merge closure, and BI pruning."""
    out_dir.mkdir(parents=True, exist_ok=True)
    rng = np.random.default_rng(42)

    # Verify real GPT-2 byte-level BPE CJK decoding ('金额' -> 'éĩĳé¢Ŀ')
    b2u = {v: k for k, v in _GPT2_U2B.items()}
    cjk_bpe_word = "".join(b2u[b] for b in "金额".encode("utf-8"))
    assert decode_bpe_token(cjk_bpe_word) == "金额"
    assert classify_token(cjk_bpe_word) == "cjk"

    # 1. Synthetic 2048-token multilingual vocab (bytes + ASCII + CJK byte-BPE + unused scripts)
    vocab = {}
    for i in range(256):
        vocab[b2u[i]] = i
    specials = ["<|endoftext|>", "<|im_start|>", "<|im_end|>", "<|vision_start|>", "<|vision_end|>"]
    for s in specials:
        vocab[s] = len(vocab)
    for i in range(500):
        vocab[f"tok_{i}"] = len(vocab)
    merges = []
    # Add real UTF-8 byte-level BPE CJK characters with partial 2-byte merge ancestors
    for i in range(400):
        ch_bytes = chr(0x4E00 + i).encode("utf-8")
        b0, b1, b2 = b2u[ch_bytes[0]], b2u[ch_bytes[1]], b2u[ch_bytes[2]]
        p01 = b0 + b1
        if p01 not in vocab:
            vocab[p01] = len(vocab)
            merges.append(f"{b0} {b1}")
        full = p01 + b2
        if full not in vocab:
            vocab[full] = len(vocab)
            merges.append(f"{p01} {b2}")
    # Non-CJK / non-ASCII filler tokens (Arabic) to be stripped
    while len(vocab) < 2048:
        raw = chr(0x0627 + (len(vocab) % 25)).encode("utf-8") + f"_{len(vocab)}".encode("utf-8")
        tok = "".join(b2u[b] for b in raw)
        if tok not in vocab:
            vocab[tok] = len(vocab)

    special_ids = [vocab[s] for s in specials]
    kept_ids, old_to_new = select_pruned_vocab_ids(
        vocab, special_ids, min(target_vocab_size, 1280), merges=merges
    )
    tok_json = {
        "model": {"type": "BPE", "vocab": vocab, "merges": merges},
        "added_tokens": [{"id": vocab[s], "content": s, "special": True} for s in specials],
    }
    remapped_tok = remap_tokenizer_json(tok_json, kept_ids, old_to_new)
    assert len(remapped_tok["model"]["vocab"]) == len(kept_ids)
    for s in specials:
        assert s in remapped_tok["model"]["vocab"], f"Special token {s} dropped!"
    # Verify CJK byte-level BPE tokens AND their 2-byte ancestors survived
    sample_cjk = "".join(b2u[b] for b in chr(0x4E00).encode("utf-8"))
    assert sample_cjk in remapped_tok["model"]["vocab"], "CJK BPE token was wrongly dropped!"
    assert len(remapped_tok["model"]["merges"]) >= 400, "CJK BPE merge chain broken!"

    # 2. Synthetic 16-layer hybrid block-importance (interval=4, make block 2 [layers 8..11] redundant)
    n_layers = 16
    hidden = 64
    layer_in, layer_out = [], []
    for l in range(n_layers):
        x = rng.standard_normal((8, hidden)).astype(np.float32)
        noise_scale = 0.02 if l in (8, 9, 10, 11) else 0.75
        y = x + noise_scale * rng.standard_normal((8, hidden)).astype(np.float32)
        layer_in.append(x)
        layer_out.append(y)
    bi = compute_block_importance(layer_in, layer_out)
    kept_layers, pruned_layer_ids = select_hybrid_blocks_to_prune(bi, 4, interval=4, keep_first=4, keep_last=4)
    assert pruned_layer_ids == [8, 9, 10, 11], f"Expected hybrid block [8,9,10,11], got {pruned_layer_ids}"

    report = {
        "mode": "dry-run-synthetic",
        "original_vocab": len(vocab),
        "pruned_vocab": len(kept_ids),
        "vocab_reduction_pct": round((1 - len(kept_ids) / len(vocab)) * 100, 2),
        "preserved_merges": len(remapped_tok["model"]["merges"]),
        "original_layers": n_layers,
        "kept_layers": len(kept_layers),
        "pruned_layer_indices": pruned_layer_ids,
        "bi_scores": [round(s, 4) for s in bi],
        "special_tokens_preserved": len(specials),
        "status": "PASSED",
    }
    (out_dir / "pruned-manifest.json").write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(report, indent=2, ensure_ascii=False))
    return report


def _remap_id_field(obj, attr: str, old_to_new: Dict[int, int]) -> None:
    if obj is None or not hasattr(obj, attr):
        return
    val = getattr(obj, attr)
    if isinstance(val, int) and val in old_to_new:
        setattr(obj, attr, old_to_new[val])
    elif isinstance(val, list):
        setattr(obj, attr, [old_to_new[x] if isinstance(x, int) and x in old_to_new else x for x in val])


def _collect_config_special_ids(model) -> List[int]:
    ids: List[int] = []
    attrs = (
        "bos_token_id", "eos_token_id", "pad_token_id", "sep_token_id", "unk_token_id",
        "image_token_id", "video_token_id", "vision_start_token_id", "vision_end_token_id",
        "vision_token_id", "audio_token_id", "audio_start_token_id", "audio_end_token_id",
    )
    for cfg in (getattr(model, "config", None), getattr(getattr(model, "config", None), "text_config", None), getattr(model, "generation_config", None)):
        if cfg is None:
            continue
        for a in attrs:
            v = getattr(cfg, a, None)
            if isinstance(v, int) and v >= 0:
                ids.append(v)
            elif isinstance(v, list):
                ids.extend(x for x in v if isinstance(x, int) and x >= 0)
    return ids


def _ensure_llama_bins(out_dir: Path, llama_dir: Path) -> Tuple[str, Optional[str]]:
    """Download prebuilt llama.cpp b12110 Ubuntu x64 binaries (or build llama-quantize as fallback)."""
    rt_dir = out_dir / "llama-bin"
    rt_dir.mkdir(exist_ok=True)
    quant_bins = list(rt_dir.glob("**/llama-quantize"))
    if not quant_bins:
        try:
            tgz = rt_dir / "llama-bin.tar.gz"
            url = f"https://github.com/ggml-org/llama.cpp/releases/download/{LLAMA_CPP_TAG}/llama-{LLAMA_CPP_TAG}-bin-ubuntu-x64.tar.gz"
            print(f"[Prune] Downloading prebuilt llama.cpp {LLAMA_CPP_TAG} binaries...", flush=True)
            urllib.request.urlretrieve(url, tgz)
            with tarfile.open(tgz) as tar:
                tar.extractall(rt_dir)
            quant_bins = list(rt_dir.glob("**/llama-quantize"))
        except Exception as exc:
            print(f"[Prune] Prebuilt download failed ({exc}), falling back to cmake build...", flush=True)
    if quant_bins:
        quant_bin = str(quant_bins[0])
    elif shutil.which("llama-quantize"):
        quant_bin = shutil.which("llama-quantize")
    else:
        subprocess.run(["cmake", "-B", str(llama_dir / "build"), str(llama_dir), "-DGGML_CUDA=OFF"], check=True)
        subprocess.run(["cmake", "--build", str(llama_dir / "build"), "--target", "llama-quantize", "-j"], check=True)
        quant_bin = str(llama_dir / "build" / "bin" / "llama-quantize")
    comp_bins = list(rt_dir.glob("**/llama-completion")) or list(rt_dir.glob("**/llama-cli"))
    smoke_bin = str(comp_bins[0]) if comp_bins else None
    return quant_bin, smoke_bin


def _smoke_test_gguf(smoke_bin: Optional[str], gguf_path: Path) -> dict:
    if not smoke_bin or not gguf_path.exists():
        return {"ran": False, "ok": False, "reason": "no llama-completion/llama-cli binary"}
    env = os.environ.copy()
    bdir = str(Path(smoke_bin).parent)
    env["LD_LIBRARY_PATH"] = f"{bdir}:{env.get('LD_LIBRARY_PATH', '')}"
    prompt = "<|im_start|>user\n请用一行JSON把「年度采购合同.docx」分类到：合同协议/财务表格/文档资料。<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n"
    cmd = [smoke_bin, "-m", str(gguf_path), "-p", prompt, "-n", "48", "--temp", "0", "-ngl", "0", "--no-display-prompt"]
    try:
        res = subprocess.run(cmd, env=env, capture_output=True, text=True, timeout=180)
        out = (res.stdout or "").strip()
        ok = res.returncode == 0 and len(out) > 4
        return {"ran": True, "ok": ok, "returncode": res.returncode, "sampleOutput": out[:240]}
    except Exception as exc:
        return {"ran": True, "ok": False, "error": str(exc)}


def run_gpu_prune(args: argparse.Namespace) -> None:
    import torch
    from transformers import AutoModelForImageTextToText, AutoProcessor, AutoTokenizer

    t0 = time.time()
    model_id, gguf_prefix, tier_tag = infer_model_spec(args.base_model, args.model_id)
    out_dir = Path(args.out).resolve()
    hf_out = out_dir / "pruned-hf"
    if hf_out.exists():
        shutil.rmtree(hf_out)
    hf_out.mkdir(parents=True, exist_ok=True)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    dtype = torch.bfloat16 if (device == "cuda" and torch.cuda.is_bf16_supported()) else torch.float16

    print(f"[Prune {tier_tag.upper()}] Loading {args.base_model} on {device} ({dtype}) -> {model_id}...", flush=True)
    tokenizer = AutoTokenizer.from_pretrained(args.base_model)
    processor = AutoProcessor.from_pretrained(args.base_model)
    model = AutoModelForImageTextToText.from_pretrained(args.base_model, torch_dtype=dtype).to(device)
    model.eval()

    # Locate language model & decoder layers cleanly across Qwen3.5 / Qwen2.5-VL layouts.
    lm = getattr(model, "model", model)
    text_model = getattr(lm, "language_model", lm)
    layers = getattr(text_model, "layers", None)
    if layers is None:
        raise RuntimeError("Could not locate decoder `.layers` module on base model.")
    orig_layers = len(layers)
    orig_params = sum(p.numel() for p in model.parameters())
    text_cfg = getattr(model.config, "text_config", model.config)
    interval = int(getattr(text_cfg, "full_attention_interval", 1) or 1)
    layer_types = getattr(text_cfg, "layer_types", None)

    # ---- Step 1: Block-Importance (ShortGPT) calibration & structured hybrid layer pruning
    layer_in_buf: List[List[np.ndarray]] = [[] for _ in range(orig_layers)]
    layer_out_buf: List[List[np.ndarray]] = [[] for _ in range(orig_layers)]
    hooks = []

    def make_hook(idx: int):
        def _hook(_mod, inp, out):
            x = inp[0].detach().float().cpu().numpy()
            y = (out[0] if isinstance(out, tuple) else out).detach().float().cpu().numpy()
            layer_in_buf[idx].append(x)
            layer_out_buf[idx].append(y)
        return _hook

    for i, layer in enumerate(layers):
        hooks.append(layer.register_forward_hook(make_hook(i)))

    with torch.inference_mode():
        for prompt in CALIBRATION_PROMPTS:
            enc = tokenizer(prompt, return_tensors="pt").to(device)
            _ = model(**enc, use_cache=False)

    for h in hooks:
        h.remove()

    # Calibration is complete; move model to CPU RAM before layer/embedding slicing so 9B pruning never OOMs on 24GB GPUs.
    if device == "cuda":
        model.to("cpu")
        torch.cuda.empty_cache()
        device = "cpu"

    bi_scores = compute_block_importance(
        [np.concatenate(b, axis=1) for b in layer_in_buf],
        [np.concatenate(b, axis=1) for b in layer_out_buf],
    )
    if interval > 1 and isinstance(layer_types, list) and len(layer_types) == orig_layers:
        kept_layers, pruned_layers = select_hybrid_blocks_to_prune(
            bi_scores, args.prune_layers, interval=interval, keep_first=max(args.keep_first, interval), keep_last=max(args.keep_last, interval)
        )
    else:
        kept_layers, pruned_layers = select_layers_to_prune(
            bi_scores, args.prune_layers, keep_first=args.keep_first, keep_last=args.keep_last
        )
    print(f"[Prune {tier_tag.upper()}] Hybrid interval={interval} | Pruning {len(pruned_layers)} layers: {pruned_layers}", flush=True)
    text_model.layers = torch.nn.ModuleList([layers[i] for i in kept_layers])
    for new_idx, layer in enumerate(text_model.layers):
        for sub_name in ("self_attn", "linear_attn"):
            sub = getattr(layer, sub_name, None)
            if sub is not None and hasattr(sub, "layer_idx"):
                sub.layer_idx = new_idx
    if isinstance(layer_types, list) and len(layer_types) == orig_layers:
        new_layer_types = [layer_types[i] for i in kept_layers]
        text_cfg.layer_types = new_layer_types
        if hasattr(model.config, "layer_types"):
            model.config.layer_types = new_layer_types
    if hasattr(model.config, "text_config"):
        model.config.text_config.num_hidden_layers = len(kept_layers)
    if hasattr(model.config, "num_hidden_layers"):
        model.config.num_hidden_layers = len(kept_layers)

    # Save processor / image_processor metadata FIRST so it never overwrites pruned tokenizer later.
    try:
        processor.save_pretrained(hf_out)
    except Exception:
        tokenizer.save_pretrained(hf_out)

    # Transformers >=5 writes `processor_config.json` and may omit `preprocessor_config.json`,
    # which llama.cpp convert_hf_to_gguf.py --mmproj requires (`image_mean`, `image_std`).
    preproc_dst = hf_out / "preprocessor_config.json"
    need_preproc = True
    if preproc_dst.exists():
        try:
            need_preproc = "image_mean" not in json.loads(preproc_dst.read_text(encoding="utf-8"))
        except Exception:
            need_preproc = True
    if need_preproc:
        try:
            from huggingface_hub import hf_hub_download
            cached_pre = hf_hub_download(repo_id=args.base_model, filename="preprocessor_config.json")
            shutil.copy2(cached_pre, preproc_dst)
        except Exception:
            pass

    # ---- Step 2: Byte-level BPE Vocabulary & Embedding/LM-Head pruning with merge-ancestor closure
    orig_vocab = model.get_input_embeddings().weight.shape[0]
    pruned_vocab = orig_vocab
    if args.target_vocab_size > 0 and args.target_vocab_size < orig_vocab:
        tok_file = hf_out / "tokenizer.json"
        if not tok_file.exists():
            tokenizer.save_pretrained(hf_out)
        if tok_file.exists():
            tok_json = json.loads(tok_file.read_text(encoding="utf-8"))
            vocab_map = tok_json.get("model", {}).get("vocab", {})
            merges = tok_json.get("model", {}).get("merges", [])
            added_ids = [item.get("id") for item in tok_json.get("added_tokens", []) if isinstance(item.get("id"), int)]
            tcfg_file = hf_out / "tokenizer_config.json"
            tcfg = json.loads(tcfg_file.read_text(encoding="utf-8")) if tcfg_file.exists() else {}
            dec_ids = [int(k) for k in (tcfg.get("added_tokens_decoder") or {}).keys() if str(k).isdigit()]
            special_ids = list(set(list(tokenizer.all_special_ids or []) + _collect_config_special_ids(model) + added_ids + dec_ids))
            kept_ids, old_to_new = select_pruned_vocab_ids(
                vocab_map, special_ids, args.target_vocab_size, max_embedding_rows=orig_vocab, merges=merges
            )
            idx_t = torch.tensor(kept_ids, dtype=torch.long, device=device)

            old_emb = model.get_input_embeddings()
            new_emb = torch.nn.Embedding(len(kept_ids), old_emb.embedding_dim, device=device, dtype=old_emb.weight.dtype)
            with torch.no_grad():
                new_emb.weight.copy_(old_emb.weight.index_select(0, idx_t))
            model.set_input_embeddings(new_emb)

            old_head = model.get_output_embeddings()
            if old_head is not None and old_head.weight.shape[0] == orig_vocab:
                new_head = torch.nn.Linear(old_head.in_features, len(kept_ids), bias=old_head.bias is not None, device=device, dtype=old_head.weight.dtype)
                with torch.no_grad():
                    new_head.weight.copy_(old_head.weight.index_select(0, idx_t))
                    if old_head.bias is not None:
                        new_head.bias.copy_(old_head.bias.index_select(0, idx_t))
                model.set_output_embeddings(new_head)
            if getattr(text_cfg, "tie_word_embeddings", False) or getattr(model.config, "tie_word_embeddings", False):
                model.tie_weights()

            # Remap vocab_size & every special token ID in config + generation_config
            if hasattr(model.config, "text_config"):
                model.config.text_config.vocab_size = len(kept_ids)
            if hasattr(model.config, "vocab_size"):
                model.config.vocab_size = len(kept_ids)
            for cfg in (model.config, getattr(model.config, "text_config", None), getattr(model, "generation_config", None)):
                for attr in ("bos_token_id", "eos_token_id", "pad_token_id", "sep_token_id", "unk_token_id",
                             "image_token_id", "video_token_id", "vision_start_token_id", "vision_end_token_id",
                             "vision_token_id", "audio_token_id"):
                    _remap_id_field(cfg, attr, old_to_new)

            remapped = remap_tokenizer_json(tok_json, kept_ids, old_to_new)
            tok_file.write_text(json.dumps(remapped, ensure_ascii=False), encoding="utf-8")
            sync_legacy_bpe_files(hf_out, remapped)
            if tcfg_file.exists() and isinstance(tcfg.get("added_tokens_decoder"), dict):
                tcfg["added_tokens_decoder"] = {
                    str(old_to_new[int(k)]): v
                    for k, v in tcfg["added_tokens_decoder"].items()
                    if str(k).isdigit() and int(k) in old_to_new
                }
                tcfg_file.write_text(json.dumps(tcfg, indent=2, ensure_ascii=False), encoding="utf-8")
            pruned_vocab = len(kept_ids)
            print(f"[Prune {tier_tag.upper()}] Vocab pruned: {orig_vocab} -> {pruned_vocab} (CJK+ASCII+merges synced)", flush=True)

    new_params = sum(p.numel() for p in model.parameters())
    print(f"[Prune {tier_tag.upper()}] Parameters reduced: {orig_params/1e9:.2f}B -> {new_params/1e9:.2f}B ({(1 - new_params/orig_params)*100:.1f}% smaller)", flush=True)

    # Save pruned HF checkpoint (does NOT overwrite tokenizer files)
    model.save_pretrained(hf_out, safe_serialization=True)
    check_tok = AutoTokenizer.from_pretrained(hf_out)
    sample_txt = "把这几个文件做成暗黑科技风PPT，输出JSON。"
    enc_ids = check_tok.encode(sample_txt, add_special_tokens=False)
    dec_txt = check_tok.decode(enc_ids)
    print(f"[Prune {tier_tag.upper()}] Tokenizer roundtrip ({len(enc_ids)} toks): {dec_txt}", flush=True)
    assert dec_txt == sample_txt, f"Tokenizer roundtrip mismatch: {dec_txt!r} != {sample_txt!r}"

    # Free GPU memory before llama.cpp conversion
    del model
    if torch.cuda.is_available():
        torch.cuda.empty_cache()

    # ---- Step 3: Convert to GGUF + Quantize via llama.cpp b12110
    gguf_out = None
    gguf_sha = ""
    gguf_size = 0
    smoke = {"ran": False, "ok": False}
    if not args.skip_gguf:
        llama_dir = out_dir / "llama.cpp"
        if not llama_dir.exists():
            subprocess.run(["git", "clone", "--depth", "1", "--branch", LLAMA_CPP_TAG, "https://github.com/ggml-org/llama.cpp", str(llama_dir)], check=True)
        conv_env = os.environ.copy()
        gguf_py = str(llama_dir / "gguf-py")
        conv_env["PYTHONPATH"] = f"{llama_dir}:{gguf_py}:{conv_env.get('PYTHONPATH', '')}"
        f16_gguf = out_dir / f"{gguf_prefix}-F16.gguf"
        pre_tok = "qwen35" if "3.5" in args.base_model or "3_5" in args.base_model.lower() else "qwen2"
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
        subprocess.run(
            [sys.executable, "-c", wrapper, str(llama_dir / "convert_hf_to_gguf.py"), str(hf_out), "--outtype", "f16", "--outfile", str(f16_gguf)],
            check=True,
            env=conv_env,
        )
        quant_bin, smoke_bin = _ensure_llama_bins(out_dir, llama_dir)
        gguf_out = out_dir / f"{gguf_prefix}-{args.quant}.gguf"
        env_q = os.environ.copy()
        qdir = str(Path(quant_bin).parent)
        env_q["LD_LIBRARY_PATH"] = f"{qdir}:{env_q.get('LD_LIBRARY_PATH', '')}"
        subprocess.run([quant_bin, str(f16_gguf), str(gguf_out), args.quant], check=True, env=env_q)
        f16_gguf.unlink(missing_ok=True)
        gguf_size = gguf_out.stat().st_size
        gguf_sha = sha256_file(gguf_out)
        smoke = _smoke_test_gguf(smoke_bin, gguf_out)
        print(f"[Prune {tier_tag.upper()}] Smoke test: {json.dumps(smoke, ensure_ascii=False)}", flush=True)

    manifest = {
        "id": model_id,
        "tier": "advanced" if tier_tag == "9b" else "basic",
        "baseModel": args.base_model,
        "originalParams": orig_params,
        "prunedParams": new_params,
        "reductionPct": round((1 - new_params / orig_params) * 100, 2),
        "originalLayers": orig_layers,
        "keptLayers": len(kept_layers),
        "prunedLayerIndices": pruned_layers,
        "originalVocab": orig_vocab,
        "prunedVocab": pruned_vocab,
        "tokenizerCheckTokens": len(enc_ids),
        "quant": args.quant,
        "modelFile": gguf_out.name if gguf_out else "",
        "size": gguf_size,
        "sha256": gguf_sha,
        "smokeTest": smoke,
        "seconds": round(time.time() - t0, 1),
    }
    manifest_name = f"pruned-{tier_tag}-manifest.json"
    (out_dir / manifest_name).write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    if tier_tag == "4b":
        (out_dir / "pruned-manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    if args.save_dir:
        save_dir = Path(args.save_dir)
        save_dir.mkdir(parents=True, exist_ok=True)
        shutil.copy2(out_dir / manifest_name, save_dir / manifest_name)
        if tier_tag == "4b":
            shutil.copy2(out_dir / manifest_name, save_dir / "pruned-manifest.json")
        if gguf_out and gguf_out.exists():
            shutil.copy2(gguf_out, save_dir / gguf_out.name)
    print(f"[Prune {tier_tag.upper()}] DONE:", json.dumps(manifest, indent=2, ensure_ascii=False), flush=True)


def main() -> int:
    p = argparse.ArgumentParser(description="ZhiDian v0.6 dual-tier (4B/9B) structural weight pruning pipeline")
    p.add_argument("--base-model", default=BASE_MODEL_DEFAULT)
    p.add_argument("--model-id", default="", help="Optional catalog id override (default auto-inferred from base-model)")
    p.add_argument("--out", default="/content/zhidian_card1_prune")
    p.add_argument("--save-dir", default="", help="Optional Google Drive / artifacts folder to persist final GGUF & manifest")
    p.add_argument("--target-vocab-size", type=int, default=131072, help="Pruned vocabulary size (0 to keep original; 131072 keeps 100%% CJK + top 65k ASCII)")
    p.add_argument("--prune-layers", type=int, default=4, help="Number of lowest-importance decoder layers to strip (rounded to full_attention_interval for hybrid models)")
    p.add_argument("--keep-first", type=int, default=4)
    p.add_argument("--keep-last", type=int, default=4)
    p.add_argument("--quant", default="Q4_K_M", choices=["Q4_K_M", "IQ4_XS", "Q5_K_M"])
    p.add_argument("--skip-gguf", action="store_true")
    p.add_argument("--dry-run-synthetic", action="store_true", help="Run CPU synthetic verification test")
    args = p.parse_args()
    if args.dry_run_synthetic:
        run_dry_run_synthetic(Path(args.out), args.target_vocab_size, args.prune_layers)
        return 0
    run_gpu_prune(args)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
