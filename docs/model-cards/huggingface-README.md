---
license: apache-2.0
license_link: LICENSE-Qwen.txt
language:
  - en
  - zh
pipeline_tag: text-generation
library_name: gguf
base_model:
  - Qwen/Qwen3.5-4B
  - Qwen/Qwen3.5-9B
tags:
  - lora
  - gguf
  - llama.cpp
  - qwen3.5
  - computer-use
  - office-automation
  - zhidian
  - offline-ai
---

# ZhiDian v1.0 — Qwen3.5 4B & 9B GGUF LoRA Adapters

Official GGUF LoRA adapter suite for **[ZhiDian (`ZhiDian-Open`) v1.0.0](https://github.com/misakamikotoghr-5205/ZhiDian-Open)** — a local-first, offline-capable spatial desktop AI workbench for Windows with stacked-window layer switching (`overlappingLayers` / `.layer-switch`), zero-switch natural-language desktop action control (`parseDesktopActionIntent` + `AI Command Control`), 7 strict-CSP interactive studios, and cross-platform headless MCP tooling.

> **Important Scope Disclosure:**
> 1. This Hugging Face repository hosts **exact 8 files**: the **4 verified GGUF LoRA adapters** (`40.5 MiB` × 2 + `55.5 MiB` × 2 = `192.1 MiB` total) plus `v06-adapters.json`, `LICENSE-Qwen.txt`, `SHA256SUMS.txt`, and `README.md`. The adapters mount directly onto upstream public `unsloth/Qwen3.5-4B-GGUF` and `unsloth/Qwen3.5-9B-GGUF` weights via `llama.cpp` (`b12110`).
> 2. The pruned/fused single-file `IQ3_XS` builds (`Qwen3.5-4B-ZhiDian-Fused-IQ3_XS.gguf`, `2.00 GB` total with `Q8_0` mmproj; `Qwen3.5-9B-ZhiDian-Fused-IQ3_XS.gguf`, `3.89 GB` total) are marked **`localOnly: true`** and are **not** bundled in this LoRA repository — they are reproducible locally/on Colab via [`train/v06-colab/fuse_and_quantize.py`](https://github.com/misakamikotoghr-5205/ZhiDian-Open/tree/main/train/v06-colab).
> 3. All accuracy numbers below come from **internal synthetic structured-output regression gates (`N = 80` per LoRA)** measuring JSON schema adherence and synthetic routing accuracy — **not** OSWorld, ScreenSpot, or open-ended real-world GUI benchmarks.

---

## Included Artifacts & SHA-256 Manifest

| File | Target Base Model | Task | Size (Bytes) | Size | SHA-256 |
| --- | --- | --- | ---: | ---: | --- |
| `zhidian-v06-computer-use-lora.gguf` | `Qwen/Qwen3.5-4B` | Window layer grounding & Computer-Use action JSON | `42,485,376` | 40.5 MiB | `97cab8e99bd7d2d2d1321774d31f393a52dc07d16fd6082b9e7bcc261962879c` |
| `zhidian-v06-file-ops-lora.gguf` | `Qwen/Qwen3.5-4B` | File classification, archiving & office skill routing | `42,485,376` | 40.5 MiB | `1b4f32776666ef0a22cbbc0272163c26e5c2368790dfa661b07aee683ebf512e` |
| `zhidian-v06-9b-computer-use-lora.gguf` | `Qwen/Qwen3.5-9B` | Window layer grounding & Computer-Use action JSON | `58,214,016` | 55.5 MiB | `06d1e00391d056ad2c7f81bedc82fdea50d372cb36f60393a2bfb3cb47aee2d1` |
| `zhidian-v06-9b-file-ops-lora.gguf` | `Qwen/Qwen3.5-9B` | File classification, archiving & office skill routing | `58,214,016` | 55.5 MiB | `ad1b9519d13ae555429c47ceea1e2cf5a4c8f31f5082d2e605b97a39a0d69fd1` |
| `v06-adapters.json` | — | Registry manifest (sizes, SHA-256, eval metadata) | `7,878` | 7.7 KiB | `68ef4560f0f9e7fe264d9179c11665a848032eb0b79b261217ba958ed45f4ad7` |
| `LICENSE-Qwen.txt` | — | Upstream Qwen / Apache-2.0 license attribution | `11,544` | 11.3 KiB | `bbedc3fda3305820b977265f01b8619d87570a6739de3a5582c3464840f1e57a` |
| `SHA256SUMS.txt` | — | GNU `sha256sum -c` manifest covering the 6 data artifacts above (4 LoRAs + `v06-adapters.json` + `LICENSE-Qwen.txt`) | — | ~0.6 KiB | Verified on release staging |
| `README.md` | — | This Hugging Face model card | — | — | Included |

Verify all 6 downloaded data artifacts locally in one command (`6 OK`):

```bash
sha256sum -c SHA256SUMS.txt
```

### Pinned Compatible Upstream Base Models

| Tier | Upstream GGUF Repo | Pinned Revision | Model File | Vision Projector (`mmproj`) |
| --- | --- | --- | --- | --- |
| **4B Basic** | [`unsloth/Qwen3.5-4B-GGUF`](https://huggingface.co/unsloth/Qwen3.5-4B-GGUF) | `e87f176479d0855a907a41277aca2f8ee7a09523` | `Qwen3.5-4B-Q4_K_M.gguf` (`2.74 GB`) | `mmproj-F16.gguf` (`672 MB`) |
| **9B Advanced** | [`unsloth/Qwen3.5-9B-GGUF`](https://huggingface.co/unsloth/Qwen3.5-9B-GGUF) | `3885219b6810b007914f3a7950a8d1b469d598a5` | `Qwen3.5-9B-Q4_K_M.gguf` (`5.68 GB`) | `mmproj-F16.gguf` (`918 MB`) |

---

## Quickstart (`llama.cpp` `b12110+`)

No Python runtime is required for inference. Mount any adapter directly onto `llama-server`:

> **Local `mmproj-F16.gguf` rename note:** Both `unsloth/Qwen3.5-4B-GGUF` and `unsloth/Qwen3.5-9B-GGUF` publish their vision projector upstream as `mmproj-F16.gguf`. To prevent filename collisions inside a shared `models/` directory, ZhiDian (`src/main/local/catalog.js`) saves them locally as `Qwen3.5-4B-mmproj-F16.gguf` and `Qwen3.5-9B-mmproj-F16.gguf`. If you store the 4B and 9B downloads in separate folders without renaming, pass `--mmproj mmproj-F16.gguf`.

```bash
# 1. 4B Computer-Use LoRA (multimodal + window grounding)
llama-server \
  -m Qwen3.5-4B-Q4_K_M.gguf \
  --mmproj Qwen3.5-4B-mmproj-F16.gguf \
  --lora zhidian-v06-computer-use-lora.gguf \
  --host 127.0.0.1 --port 18080 -ngl 99 --ctx-size 4096

# 2. 4B File-Ops LoRA (file organization, archiving & skill routing)
llama-server \
  -m Qwen3.5-4B-Q4_K_M.gguf \
  --lora zhidian-v06-file-ops-lora.gguf \
  --host 127.0.0.1 --port 18081 -ngl 99 --ctx-size 4096

# 3. 9B Computer-Use LoRA (higher-capacity multi-step planning)
llama-server \
  -m Qwen3.5-9B-Q4_K_M.gguf \
  --mmproj Qwen3.5-9B-mmproj-F16.gguf \
  --lora zhidian-v06-9b-computer-use-lora.gguf \
  --host 127.0.0.1 --port 18082 -ngl 99 --ctx-size 8192

# 4. 9B File-Ops LoRA
llama-server \
  -m Qwen3.5-9B-Q4_K_M.gguf \
  --lora zhidian-v06-9b-file-ops-lora.gguf \
  --host 127.0.0.1 --port 18083 -ngl 99 --ctx-size 8192
```

Inside **ZhiDian Desktop**, place the `.gguf` files in `models/` (or your configured custom model folder in **Settings → Local Models**); ZhiDian automatically resolves and mounts the matching adapter per tier.

---

## Training & Synthetic Gate Evaluation Summary

All 4 adapters were trained exclusively on **100% synthetic, privacy-free datasets** generated by `train/v06-colab/gen_computer_use_data.py` and `train/v06-colab/gen_file_ops_data.py` (Rank 16, frozen vision tower, exported via `llama.cpp b12110`).

| Adapter | Base Model | GPU / Precision | Steps | Trainable Params | Synthetic Eval (`N`) | Base Exact | LoRA Exact | Delta | Valid JSON |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `zhidian-v06-computer-use-lora.gguf` | `Qwen/Qwen3.5-4B` | NVIDIA L4 (BF16) | 400 | 21.23M | 80 | 46.25% | **100.00%** | **+53.75 pp** | 100.0% |
| `zhidian-v06-file-ops-lora.gguf` | `Qwen/Qwen3.5-4B` | NVIDIA L4 (BF16) | 600 | 21.23M | 80 | 93.75% | **98.75%** | +5.00 pp | 100.0% |
| `zhidian-v06-9b-computer-use-lora.gguf` | `Qwen/Qwen3.5-9B` | NVIDIA A100-40GB (BF16) | 400 | 29.10M | 80 | 46.25% | **100.00%** | **+53.75 pp** | 100.0% |
| `zhidian-v06-9b-file-ops-lora.gguf` | `Qwen/Qwen3.5-9B` | NVIDIA L4 (4-bit QLoRA) | 600 | 29.10M | 80 | 100.00% | **100.00%** | +0.00 pp* | 100.0% |

\* *Note on `file-ops-9b`: `Qwen/Qwen3.5-9B` base already achieves `100.0%` on the 80-item synthetic File-Ops gate; the adapter is provided for uniform formatting consistency across ZhiDian's routing pipeline rather than claiming an accuracy gain over base.*

### Limitations & Intended Use
- **Synthetic distribution**: Training and evaluation fixtures are synthetic Chinese/bilingual desktop layouts and file metadata. Accuracy on unseen third-party applications, dense spreadsheets, or ambiguous user phrasings will be substantially lower than the `N = 80` synthetic regression gate.
- **Deterministic decoupling**: ZhiDian never lets the LLM directly write `.pptx`, `.docx`, `.xlsx`, or `.pdf` bytes; adapters output structured action JSON while deterministic Node engines perform file mutations and UIA/SendInput safety checks (including `Esc` and `24 px` physical mouse kill-switch).
- **Not a general benchmark**: Do not cite these numbers as OSWorld / ScreenSpot / MMBench scores.

---

## License & Attribution

- **ZhiDian Adapter Weights & Training Scripts**: Licensed under **Apache License 2.0**.
- **Base Models**: Built on `Qwen/Qwen3.5-4B` and `Qwen/Qwen3.5-9B` — see included [`LICENSE-Qwen.txt`](LICENSE-Qwen.txt).
- **Source Code, Reproducible Colab Notebooks & Full Benchmarks**: [github.com/misakamikotoghr-5205/ZhiDian-Open](https://github.com/misakamikotoghr-5205/ZhiDian-Open)
