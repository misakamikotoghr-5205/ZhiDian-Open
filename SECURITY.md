# Security Policy

## Supported Versions

| Version | Supported |
| --- | --- |
| `1.0.x` | Yes (active maintenance) |
| `< 1.0.0` | No (end of life — please upgrade to `1.0.0` or later) |

## Reporting a Vulnerability

Please **do not** report security vulnerabilities through public GitHub issues, pull requests, or discussions.

Report vulnerabilities privately using **GitHub Private Vulnerability Reporting** at:

https://github.com/misakamikotoghr-5205/ZhiDian-Open/security/advisories/new

When submitting an advisory, please include:
- The affected component (e.g., Electron overlay/renderer, preload IPC bridge, standalone MCP server, Computer Use controller, packaging/downloader, or Hermes plugin).
- Clear reproduction steps or a minimal proof of concept.
- Your operating system, Node.js version, and ZhiDian version/commit.
- Impact assessment and any suggested mitigation.

We aim to acknowledge new advisories within **72 hours** and coordinate remediation and disclosure before publishing details.

## Security Architecture & Defensive Boundaries

ZhiDian is designed around strict local-first isolation:

1. **Strict Renderer Content Security Policy (CSP)**:
   - `overlay.html` and `settings.html` enforce `style-src 'self'` with zero `innerHTML`, zero `outerHTML`, zero `insertAdjacentHTML`, zero `eval`, zero `new Function`, and zero inline styles, combined with `contextIsolation: true` and `nodeIntegration: false`.
2. **Loopback-Only Local MCP Server & Workspace Sandbox**:
   - The local MCP server binds strictly to `127.0.0.1` (never `0.0.0.0`), rejects non-loopback `Host` headers (`403`) and any `Origin` header (`403`), and requires callers to verify unauthenticated `GET /health` (`{"ok": true, "name": "zhidian"}`) before transmitting `Authorization: Bearer` tokens.
   - Standalone headless MCP (`bin/zhidian-mcp.mjs --standalone --workspace <dir>`) enforces `realpath` workspace containment rejecting `..` traversal, symlink/junction escapes, UNC paths, Windows device names, and NUL bytes, and operates strictly read-only / dry-run unless `--allow-write` is explicitly passed.
3. **Guarded Computer Use & Emergency Stop**:
   - Defaults to Step-Confirm preview mode; server-side `c:cu:updateWorkflowStep` re-runs `classifyRisk()` on every edit and rejects risk downgrades or consumed workflow tokens.
   - High-risk actions require explicit human confirmation (`allowHighRisk === true`), and live execution maintains both a refcounted global `Esc` emergency stop and a HiDPI-aware `24 px` physical mouse movement kill-switch.
4. **Opt-In Auto-Archive & Verified Artifact Downloads**:
   - Auto-Archive is disabled by default (`DEFAULTS.archive.enabled = false`) and requires explicit opt-in in Settings.
   - All bundled/downloaded models, LoRA adapters, and `llama.cpp` runtimes are pinned to exact byte sizes and SHA-256 checksums.
