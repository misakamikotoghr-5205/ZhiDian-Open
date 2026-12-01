# ZhiDian v1.0.0 — Reproducible Benchmarks & Evaluation Boundaries

> **Methodology & Honesty Notice:** Every figure in this document is sourced directly from checked-in JSON artifacts under [`models/v06-adapters.json`](../models/v06-adapters.json) and [`train/v06-colab/results/`](../train/v06-colab/results/). Small-sample synthetic gates (`N = 64` and `N = 80`) are explicitly labeled as **internal structured-output regression gates** — they verify JSON schema adherence and synthetic routing fidelity after pruning, LoRA fine-tuning, and quantization, and **must not** be interpreted as OSWorld, ScreenSpot, or open-world GUI automation benchmarks.

---

## 1. Executive Summary (v1.0.0 Dual-Tier 4B & 9B Suite)

ZhiDian v1.0.0 retires the legacy v0.4/v0.5 `Qwen3.5-0.8B` weights and introduces a dual-tier **4B Basic + 9B Advanced** local inference stack verified against `llama.cpp b12110`:

| Model / Artifact | Status in Public Distribution | Footprint (Model + `mmproj`) | Size vs Unpruned Q4_K_M + F16 + 2 LoRAs | Synthetic Gate (`N`) | Overall Exact | Valid JSON | Avg Latency (CUDA L4) |
| --- | --- | --- | --- | ---: | ---: | ---: | ---: |
| `Qwen3.5-4B` + 4B CU LoRA (`zhidian-v06-computer-use-lora.gguf`) | **Base on HF/MS + LoRA published** | 2.74 GB + 0.67 GB + 40.5 MiB | Baseline (3.50 GB w/ 2 LoRAs) | 80 (CU) | **100.0%** (base 46.25%) | 100.0% | — |
| `Qwen3.5-9B` + 9B CU LoRA (`zhidian-v06-9b-computer-use-lora.gguf`) | **Base on HF/MS + LoRA published** | 5.68 GB + 0.92 GB + 55.5 MiB | Baseline (6.72 GB w/ 2 LoRAs) | 80 (CU) | **100.0%** (base 46.25%) | 100.0% | — |
| `qwen3.5-4b-pruned` (`Q4_K_M`, 28L, 131K vocab) | Local build slot (`localOnly: true`) | 2.18 GB + 0.67 GB = **2.85 GB** | -18.4% params (-16.44% raw) | Smoke test | Pass (`llama.cpp b12110`) | — | — |
| `qwen3.5-9b-pruned` (`Q4_K_M`, 28L, 131K vocab) | Local build slot (`localOnly: true`) | 4.42 GB + 0.92 GB = **5.34 GB** | -20.5% disk (-19.40% params) | Smoke test | Pass (`llama.cpp b12110`) | — | — |
| **`qwen3.5-4b-fused` (`IQ3_XS` + `Q8_0 mmproj`)** | Local build slot (`localOnly: true`) | 1.63 GB + 0.37 GB = **2.00 GB** | **-42.9%** (zero external LoRA) | 64 (40 FO + 24 CU) | **100.00%** | 100.0% | 522.4 ms |
| **`qwen3.5-9b-fused` (`IQ3_XS` + `Q8_0 mmproj`)** | Local build slot (`localOnly: true`) | 3.26 GB + 0.62 GB = **3.89 GB** | **-42.1%** (zero external LoRA) | 64 (40 FO + 24 CU) | **98.44%** | 100.0% | 748.6 ms |

---

## 2. The Impressive Finding: Structural Pruning + `imatrix` Quantization Cliff (`IQ2_S → IQ4_XS`)

To find the smallest functional single-file footprint without external LoRAs, [`train/v06-colab/fuse_and_quantize.py`](../train/v06-colab/fuse_and_quantize.py) runs a 4-stage pipeline:
1. **Structural Pruning**: Byte-level BPE Chinese-priority vocabulary slimming (`248,320 → 131,072` tokens, preserving BPE merge closure and all 33 special tokens) + hybrid-attention (`full_attention_interval=4`) 4-layer group removal (`32 → 28` layers).
   - **4B**: Drops layers `[24, 25, 26, 27]` (`4,539,265,536 → 3,792,854,464` params, **-16.44%**).
   - **9B**: Drops layers `[12, 13, 14, 15]` (`9,409,813,744 → 7,584,372,912` params, **-19.40%**).
2. **Joint Recovery & Native Fusion**: Rank-16 BF16 joint LoRA recovery on `1,000` synthetic samples (`400` Computer-Use + `600` File-Ops), followed by `merge_and_unload()` so zero external LoRA files are needed at runtime.
3. **Importance-Matrix (`llama-imatrix`) Sweeps**: Quantize fused weights across `IQ2_S → IQ2_M → IQ3_XS → IQ3_M → IQ4_XS` with `Q8_0` vision projector (`mmproj`).
4. **Live `llama-server` (`b12110`) Gate**: Every candidate is booted and scored on `N = 64` held-out synthetic prompts (`40` File-Ops + `24` Computer-Use). **Gate thresholds**: `Valid JSON ≥ 95.0%`, `File-Ops Exact ≥ 90.0%`, `Computer-Use Exact ≥ 85.0%`.

### 2.1 4B Fused Quantization Cliff (`train/v06-colab/results/fused-quant-benchmark-4b.json`)

| Quant | Model Size | + `mmproj-Q8_0` (`0.37 GB`) | Valid JSON (64) | File-Ops Exact (40) | Computer-Use Exact (24) | Overall Exact (64) | Avg Latency (L4) | Gate Verdict |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `IQ2_S` | 1.29 GB | 1.65 GB | 93.75% | 85.00% | **54.17%** | 73.44% | 488.7 ms | **FAIL** (severe CU cliff) |
| `IQ2_M` | 1.37 GB | 1.73 GB | 100.00% | 100.00% | **75.00%** | 90.62% | 499.9 ms | **FAIL** (CU < 85%) |
| **`IQ3_XS`** | **1.63 GB** | **2.00 GB** | **100.00%** | **100.00%** | **100.00%** | **100.00%** | **522.4 ms** | **PASS (Selected Winner)** |
| `IQ3_M` | 1.71 GB | 2.07 GB | 100.00% | 100.00% | 95.83% | 98.44% | 530.5 ms | PASS |
| `IQ4_XS` | 2.01 GB | 2.38 GB | 100.00% | 100.00% | 100.00% | 100.00% | 558.1 ms | PASS |

### 2.2 9B Fused Quantization Cliff (`train/v06-colab/results/fused-quant-benchmark-9b.json`)

| Quant | Model Size | + `mmproj-Q8_0` (`0.62 GB`) | Valid JSON (64) | File-Ops Exact (40) | Computer-Use Exact (24) | Overall Exact (64) | Avg Latency (L4) | Gate Verdict |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `IQ2_M` | 2.76 GB | 3.38 GB | 100.00% | 92.50% | **83.33%** | 89.06% | 697.5 ms | **FAIL** (CU < 85%) |
| **`IQ3_XS`** | **3.26 GB** | **3.89 GB** | **100.00%** | **100.00%** | **95.83%** | **98.44%** | **748.6 ms** | **PASS (Selected Winner)** |
| `IQ3_M` | 3.41 GB | 4.04 GB | 100.00% | 100.00% | 100.00% | 100.00% | 769.7 ms | PASS |
| `IQ4_XS` | 4.07 GB | 4.69 GB | 100.00% | 100.00% | 100.00% | 100.00% | 817.3 ms | PASS |

**Takeaway:** Across both 4B and 9B pruned/fused Qwen3.5 models, **2-bit quants (`IQ2_S` / `IQ2_M`) break structured Computer-Use coordinate & action selection** while File-Ops stays relatively resilient. **`IQ3_XS` is the exact Pareto knee** for both tiers, recovering `95.8%–100.0%` gate accuracy at `~42%` smaller total disk footprint than unpruned `Q4_K_M + F16 mmproj + 2 LoRAs`.

---

## 3. Published Standalone GGUF LoRA Adapters (`models/v06-adapters.json`)

For users running standard upstream `unsloth/Qwen3.5-4B-GGUF` or `unsloth/Qwen3.5-9B-GGUF` without rebuilding fused models, ZhiDian ships 4 standalone Rank-16 GGUF LoRA adapters (verified in `train/v06-colab/results/*-eval-report.json`):

| Adapter File | Base Model | Training Hardware & Mode | Steps | Eval (`N`) | Base Exact | LoRA Exact | Delta | Valid JSON | Size | SHA-256 (prefix) |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `zhidian-v06-computer-use-lora.gguf` | `Qwen/Qwen3.5-4B` | NVIDIA L4 (BF16) | 400 | 80 | 46.25% | **100.00%** | **+53.75 pp** | 100.0% | 40.5 MiB | `97cab8e99bd7...` |
| `zhidian-v06-file-ops-lora.gguf` | `Qwen/Qwen3.5-4B` | NVIDIA L4 (BF16) | 600 | 80 | 93.75% | **98.75%** | +5.00 pp | 100.0% | 40.5 MiB | `1b4f32776666...` |
| `zhidian-v06-9b-computer-use-lora.gguf` | `Qwen/Qwen3.5-9B` | NVIDIA A100-40GB (BF16) | 400 | 80 | 46.25% | **100.00%** | **+53.75 pp** | 100.0% | 55.5 MiB | `06d1e00391d0...` |
| `zhidian-v06-9b-file-ops-lora.gguf` | `Qwen/Qwen3.5-9B` | NVIDIA L4 (4-bit QLoRA) | 600 | 80 | 100.00% | **100.00%** | +0.00 pp* | 100.0% | 55.5 MiB | `ad1b9519d13a...` |

\* `Qwen/Qwen3.5-9B` base already hits `100.0%` on the 80-item synthetic File-Ops gate; the 9B File-Ops LoRA is retained for deterministic format locking rather than accuracy gain.

---

## 4. Hardware, Memory & Runtime Catalog (`src/main/local/catalog.js`)

All remote downloads are pinned to exact commit SHAs and SHA-256 digests (`llama.cpp b12110`, CPU & Vulkan backends on Windows/Linux, Metal on Apple Silicon):

| Model Slot (`id`) | Tier | Estimated RAM / VRAM | Context Budget | Distribution | Notes |
| --- | --- | --- | ---: | --- | --- |
| `qwen3.5-4b` | Basic (Default) | ~4.5 GB | 4,096 | Public HF / `hf-mirror` / ModelScope | Default bundled tier; mounts 4B CU & File-Ops LoRAs |
| `qwen3.5-4b-fused` | Basic (Minimal) | ~2.1 GB | 4,096 | Local Colab build (`localOnly: true`) | 2.00 GB total (`IQ3_XS` + `Q8_0 mmproj`), zero external LoRA |
| `qwen2.5-vl-3b` | Basic (Light VLM) | ~3.1 GB | 4,096 | Public HF (`ggml-org`) | Recommended for 8 GB RAM laptops |
| `qwen3.5-9b` | Advanced | ~8.2 GB | 8,192 | Public HF / `hf-mirror` / ModelScope | 16 GB+ machines; mounts 9B CU & File-Ops LoRAs |
| `qwen3.5-9b-fused` | Advanced (Minimal) | ~4.2 GB | 8,192 | Local Colab build (`localOnly: true`) | 3.89 GB total (`IQ3_XS` + `Q8_0 mmproj`), zero external LoRA |
| `ui-tars-1.5-7b` | Advanced (GUI) | ~6.5 GB | 8,192 | Public HF (`mradermacher`) | Specialized open-source GUI grounding model |
| `qwen2.5-vl-7b` | Advanced (OCR) | ~6.5 GB | 8,192 | Public HF (`ggml-org`) | High-accuracy OCR and document VQA |

### Optional Local ONNX Image Models (`src/main/image-models/catalog.js`)
Require optional `onnxruntime-node` (DirectML / CoreML / CPU):
- `briaai/RMBG-1.4` quantized (~44 MB) — background removal (`image.rmbg`)
- `RealESRGAN_x4plus.onnx` (~69 MB) — 4× tiled super-resolution (`image.upscale`)
- `Carve/LaMa-ONNX` (~208 MB) — masked watermark/region removal (`image.inpaint`)

---

## 5. Software Verification Suite (Unit & 4-Tier Opaque-Box E2E)

ZhiDian ships two independent verification harnesses that run natively on **Windows 11 and Linux** without cloud API keys:

1. **Pure-Node Unit & Integration Tests (`npm test`)**:
   - **561 passed, 0 failed, 2 skipped** (`563` total across `18` suites / `40` test files — 2 Linux environment skips: Windows-only PowerShell parser test in `test/desktop-context.test.js` and missing LibreOffice `soffice`) — covers deterministic PPT blueprint/OOXML charts & monotonic self-audit, live-formula `.xlsx` (`<f>SUM`/`AVERAGE`) analytics & Sheet Studio Undo (`c:sheetstudio:undo`), 4-stage RGBA image pipeline, bounded-LCS contract redline diff, screen template matching + Z-order window occlusion subtraction (`overlappingLayers`/`.layer-switch`), zero-switch `parseDesktopActionIntent()` routing, refcounted global `Esc` emergency stop, idle-mode high-risk confirmation, `#cuplan` `c:cu:updateWorkflowStep` server-side risk re-classification, 4-mode file organization & rollback, opt-in Auto-Archive defaults (`DEFAULTS.archive.enabled = false`), Skills registry, strict MCP path sandboxing, and `ghMirror`/`extraArgs` security invariants.
   - *Video baseline note*: Pre-rendered v1.0.0 launch videos were recorded at the baseline 543-test build; post-audit hardening & stacked-layer NL control tests expanded the passing unit suite to **561 passed, 0 failed, 2 skipped**.
2. **Dual-Track 4-Tier Opaque-Box E2E Harnesses (`python3 -B test/e2e/opaque/run_all.py`)**:
   - **Part A (Desktop App)**: **148 registered tests** (`122` baseline + `26` v1.0 / Anti-Human-UX hardening across 4 tiers: `T1 = 58` functional contracts, `T2 = 61` UI/strict-CSP/boundary checks, `T3 = 21` pairwise feature combinations, `T4 = 8` full end-to-end user scenarios; `5/5` `--self-check` gates).
   - **Part B (Platform Deliverables)**: **46 registered tests** (`T1 = 12`, `T2 = 14`, `T3 = 12`, `T4 = 8`; `5/5` `--self-check` gates) covering packaging ignores, Draft-safe CI release guards, honesty & PII gates, SHA-256 manifests, ModelScope sync, offline `dashboard.html`, and Hermes plugin admission compliance — **194 combined opaque-box E2E tests** (`10/10` self-check gates).
   - **5-Gate `--self-check`**: enforces discovery parity, JS/Python syntax validity, static anti-cheat scan (zero mocks/tautologies), binary fixture verification (`pdfjs-dist`, `.pptx`/`.xlsx`/`.docx`), and real Headless Chromium strict-CSP verification (`style-src 'self'`, zero `innerHTML`, zero `eval`, zero inline `style=`).

---

## 6. Explicit Evaluation Caveats & Failure Boundaries

To prevent overclaiming, keep these boundaries front and center:
1. **Synthetic vs. real-world GUI gap**: The `100%` / `98.44%` gate scores come from `N = 64` and `N = 80` synthetic Chinese/bilingual fixtures. Real third-party desktop applications (Electron apps with custom canvas rendering, unexposed legacy Win32 controls, dense multi-monitor HiDPI layouts) will experience lower grounding accuracy; that is why ZhiDian defaults to **Step-Confirm mode** with visual `#aicursor` preview and enforces both `Esc` and a `24 px` physical mouse kill-switch.
2. **Latency hardware dependence**: The `522.4 ms` (4B) and `748.6 ms` (9B) numbers were measured on an NVIDIA L4 GPU (`useCudaEval: true`). Pure CPU laptop inference is significantly slower (typically several seconds per turn depending on core count and memory bandwidth).
3. **Deterministic vs. model work**: All document transformations (42/42 office actions, OOXML `.pptx` charts, `.xlsx` formulas, redline diff HTML, RGBA compositing, file organization) are **100% deterministic pure Node.js code** with zero LLM hallucination risk and work cross-platform via `npm run demo` and standalone MCP (`bin/zhidian-mcp.mjs --standalone`).
4. **OS feature parity**: Native screen-layer occlusion (`EnumWindows` + `DWMWA_CLOAKED`), Shell COM file selection, and UIA/SendInput Computer Use are **Windows-native**. macOS and Linux users get full access to the 7-studio browser playground, cross-platform headless MCP server, and pure-Python Hermes Agent plugin.
5. **Reproducing locally**: Run `npm test` for unit verification, `python3 -B test/e2e/opaque/run_all.py --self-check` for the 5-gate E2E check, or `train/v06-colab/` notebooks to reproduce pruning, LoRA training, and `IQ2_S → IQ4_XS` quantization sweeps end to end.
