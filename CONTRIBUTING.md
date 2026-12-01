# Contributing to ZhiDian

Thank you for your interest in contributing to **ZhiDian (`ZhiDian-Open`)**! ZhiDian is a local-first, offline-capable spatial desktop AI workbench and deterministic office studio suite licensed under [Apache-2.0](LICENSE).

## Prerequisites

- **Node.js `>= 22.13.0`** (matches `package.json` `engines.node`)
- **Python `3.11+`** (required only for the 4-tier opaque-box E2E harness under `test/e2e/opaque/`)
- For headless, macOS, or Linux development (without downloading Electron binaries):

```bash
npm ci --ignore-scripts
```

- For full Windows desktop development:

```bash
npm ci
```

## Mandatory Architectural & Safety Invariants

Every pull request must uphold these frozen contracts:

1. **Electron-Free Core & Studio Engines**:
   - `src/core/*` must contain **zero** `node:*` or `electron` imports.
   - `src/main/ipc-studios.js`, `src/main/context/computer-use.js`, `src/main/context/cu-runtime.js`, `src/main/office/*`, `src/main/archive/*`, `src/main/skills/*`, and `src/main/mcp-headless.js` must remain strictly Electron-free so `npm test`, `npm run demo`, and standalone MCP (`bin/zhidian-mcp.mjs --standalone`) run cross-platform in pure Node.js.
2. **Strict Content Security Policy (`style-src 'self'`)**:
   - Zero `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `eval`, `new Function`, `.cssText`, `setAttribute('style', ...)`, `<style>`, or inline `style="..."` anywhere in `src/renderer/*` or `src/core/*`.
   - Build DOM elements via safe helpers (`textContent` / `document.createElement`).
3. **Frozen Runtime & Mock Contracts**:
   - Keep `src/core/prompt.js` (`SYSTEM_PROMPT` & `SYSTEM_PROMPT_POINTER`) byte-identical to `train/prompt.json`.
   - Keep `BASIC_ACTIONS` (13 IDs in `src/main/office/policy.js`) and `ACTIONS` (42 IDs in `src/main/office/index.js`) intact.
   - Keep `AutoArchiver.archiveNow()` strictly synchronous.
   - Guard any new renderer calls on `window.zhidian` with optional chaining (`?.`) so sparse-mock tests remain safe, and do not add uncoordinated `preload.cjs` event channels.
   - Preserve the authoritative overlay z-index stack (`#ask: 20` .. `#halo: 75`) and never apply CSS `transform` to `#ask`.
4. **Repository Hygiene & Honesty**:
   - Never commit multi-gigabyte base GGUFs, `.gguf` LoRA binaries into `ZhiDian-Open`, API keys/tokens, personal email addresses, or local machine paths.
   - Any benchmark references must preserve honest scope disclosures (`N=64`/`N=80` internal synthetic structured-output regression gates — not OSWorld/ScreenSpot; `localOnly: true` for local Colab fused `IQ3_XS` builds; NVIDIA L4 GPU latency).

## Local Verification Commands

Run the verification suite locally before opening a pull request:

```bash
# 1. Pure-Node unit & security suite (561 passed, 0 failed, 2 skipped on Linux)
ELECTRON_OVERRIDE_DIST_PATH=/tmp/unused npm test

# 2. 15-second zero-Electron browser playground (127.0.0.1 loopback only)
npm run demo

# 3. 4-tier opaque-box E2E self-check (discovery, syntax, anti-cheat, fixtures, strict-CSP Chromium)
PYTHONDONTWRITEBYTECODE=1 python3 -B test/e2e/opaque/run_all.py --self-check
PYTHONDONTWRITEBYTECODE=1 python3 -B test/e2e/opaque/run_all.py --tier all
```

## Issues, Pull Requests & Security

- **Bug reports & feature proposals**: Please use the templates under `.github/ISSUE_TEMPLATE/`.
- **Pull requests**: Complete the checklist in `.github/PULL_REQUEST_TEMPLATE.md` and keep diffs focused.
- **Security vulnerabilities**: Do **not** open public issues for security vulnerabilities — follow [`SECURITY.md`](SECURITY.md) to report privately via GitHub Security Advisories.
- **Licensing**: By submitting a contribution, you agree that your work will be licensed under the [Apache License 2.0](LICENSE) (see also [`NOTICE`](NOTICE)).
