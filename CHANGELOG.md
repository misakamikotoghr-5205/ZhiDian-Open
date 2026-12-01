# Changelog

All notable changes to **ZhiDian (`ZhiDian-Open`)** are documented in this file.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

## [1.0.0] - 2026-11-27

Full release notes: [`docs/releases/v1.0.0.md`](docs/releases/v1.0.0.md) · macOS/Linux Lite installers: [`docs/releases/desktop-installers.md`](docs/releases/desktop-installers.md).

### Added
- **7 Strict-CSP Electron-Free Interactive Studios**: `#pptstudio` (PPT Blueprint + native OOXML charts + self-audit), `#sheetstudio` (Formula Sheet + SVG charts + `@1/@2` dual-window cross-check + reversible Undo `c:sheetstudio:undo` + `>60`-row truncation notice), `#imgstudio` (optional local ONNX `RMBG-1.4`/`RealESRGAN_x4plus`/`LaMa` + 4-stage RGBA compositing + keyboard split-slider), `#diffstudio` (bounded-LCS contract redline diff + risk triage), `#cuplan` (guarded multi-step Computer Use + unique-slug `SKILL.md` authoring), `#orgcard` (4-mode dry-run file organizer + atomic rollback), and `#archivememory` (opt-in 8s Auto-Archiver Memory Hub).
- **Stacked-Window Full-Layer Identification & Zero-Switch Natural-Language Control**:
  - `src/core/screen-match.js` and `src/main/context/computer-use.js` return `overlappingLayers` (all intersecting windows under the selection box, including 100%-occluded Layer #2 with visibility/occlusion ratios).
  - `#layercard` renders `.layer-switch` wired to `c:layer:select` (syncing `lastLayerTarget`, stripping stale Layer #1 files, strictly re-resolving via `sameWindow`, isolating target UIA controls per `windowId`/`hwnd`, and preserving keyboard focus across 3+ layers).
  - `src/core/studio-intent.js` adds `parseDesktopActionIntent()` with `allowWithActiveDoc` support for non-folder editor/app windows while safeguarding Q&A, translation, `@1/@2` cross-checks, and Office file conversions; `#layercard` adds the purple **`AI 指令操控`** lock toggle and `#cuplan` supports continuous NL replanning.
- **Dual-Tier Qwen3.5 4B / 9B GGUF LoRAs & Reproducible Local Fusion Pipeline**: 4 SHA-256-verified GGUF LoRA adapters (`192.1 MiB` total) for upstream `unsloth/Qwen3.5-{4B,9B}-GGUF`, plus local Colab `IQ3_XS` pruning/fusion scripts (`localOnly: true` local builds, `N=64`/`N=80` internal synthetic structured-output regression gates — not OSWorld/ScreenSpot — with latencies measured on NVIDIA L4 GPU).
- **Cross-Platform Headless MCP Server & Hermes Agent Plugin**: `bin/zhidian-mcp.mjs --standalone --workspace <dir>` (6 deterministic studio tools, read-only/dry-run by default, `realpath` workspace sandbox) + 8 live Windows spatial tools on `127.0.0.1`, plus standalone pure-Python Hermes plugin (`hermes-zhidian-workbench`).
- **Resilient 15-Second Browser Playground (`npm run demo`)**: Pure-Node `node:zlib` PNG fallback (no static `@napi-rs/canvas` import), automatic `EADDRINUSE` loopback port fallback, interactive pointing mode with non-dead-ending `← 返回`/`✕` recovery, and 3-layer stacked CU demo fixture.
- **Packaging, Draft-Safe CI & macOS/Linux Lite Installers**: Mirror-aware `build/bundle-local.mjs` LoRA fetch + `--allow-missing-adapters`, `build/package-desktop.mjs`, Draft-safe `.github/workflows/{ci,desktop-installers}.yml`, and standard OSS health files (`CHANGELOG.md`, `CONTRIBUTING.md`, `SECURITY.md`, issue/PR templates).

### Changed & Hardened
- **Safe Opt-In Auto-Archive**: Changed `DEFAULTS.archive.enabled` to `false` (explicit opt-in in Settings) while keeping read-only `ActiveFileMonitor` active; changing category during the 8s countdown automatically extends `expiresAt`.
- **Computer Use Safety & Transparency**: Added refcounted global `Esc` emergency stop (`createCuEscapeGuard`, suspending around deliberate `key_hotkey: Esc` steps without clobbering `F8`/`Alt+\``), idle-mode `paused_high_risk` confirmation with zero-zombie dismissal, `beforeCuExecute` focus release in both `pointing` and `idle` modes, `#cuplan` app/PID/title & actual `st.text`/`st.keys` display, server-side `c:cu:updateWorkflowStep` `classifyRisk()` re-check, HiDPI/multi-monitor `#aicursor` mapping, and inline 2-click confirm on `自主操控`.
- **Ergonomics & Settings Safety**: Preserved pointing mode and native `contextmenu` on right-click inside `.panel` while keeping bare-canvas right-click cancel; fixed `Control` keydown focus steal breaking `Ctrl+C`; paused 150s watchdog while studios/planning/context are active; removed all native `alert()`/`confirm()`/`prompt()` calls in Settings and added inline 2-click confirmations for ONNX weight, API key, and user-skill deletions.

### Verification
- **Pure-Node Unit & Security Suite (`npm test`)**: **561 passed, 0 failed, 2 skipped** (`563` total across `18` suites / `40` test files; pre-M1 launch videos were recorded at the baseline 543-test build).
- **Dual-Track 4-Tier Opaque-Box E2E**: **148** desktop app tests (`122` baseline + `26` v1.0 / Anti-Human-UX hardening) + **46** platform-deliverable tests = **194** combined opaque-box E2E tests (`10/10` self-check gates).

## Earlier Releases

- **[0.6.0]** — Dual-tier 4B/9B modular LoRA adapters, Z-order window occlusion identification, 4-mode file organizer, auto-archiver, and 6 built-in Skills ([`docs/releases/v0.6.0.md`](docs/releases/v0.6.0.md)).
- **[0.5.0]** — Offline Windows bundle, desktop installers, and deterministic office actions ([`docs/releases/v0.5.0.md`](docs/releases/v0.5.0.md)).
- **[0.4.0]** — Context-aware file regions, PDF/DOCX/XLSX/PPTX deterministic engines ([`docs/releases/v0.4.0.md`](docs/releases/v0.4.0.md)).
- **[0.3.0]** — Multi-referent `@1`/`@2` pinning and local model manager ([`docs/releases/v0.3.0.md`](docs/releases/v0.3.0.md)).
- **[0.2.1]** — Hotkey and capture ergonomics fixes ([`docs/releases/v0.2.1.md`](docs/releases/v0.2.1.md)).
- **[0.2.0]** — Spatial pointer overlay and local `llama.cpp` inference ([`docs/releases/v0.2.0.md`](docs/releases/v0.2.0.md)).
- **[0.1.0]** — Initial ZhiDian desktop prototype ([`docs/releases/v0.1.0.md`](docs/releases/v0.1.0.md)).
