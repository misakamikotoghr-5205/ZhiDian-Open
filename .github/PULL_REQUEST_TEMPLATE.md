## Summary
<!-- Briefly describe what this PR changes and why. -->

Closes #

## Type of Change
- [ ] Bug fix
- [ ] New feature
- [ ] Anti-Human-UX hardening / ergonomics
- [ ] Documentation / model cards
- [ ] Packaging / CI / installers

## Invariant & Security Checklist
- [ ] `src/core/*` has zero `node:` / `electron` imports, and pure-Node `src/main/` studio/MCP modules stay Electron-free
- [ ] Strict CSP preserved (`style-src 'self'`, zero `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `eval`, `new Function`, `.cssText`, or inline `style=`)
- [ ] Any new `window.zhidian` renderer calls use optional chaining (`?.`) for sparse-mock safety
- [ ] `src/core/prompt.js` remains byte-identical to `train/prompt.json`, `AutoArchiver.archiveNow()` remains synchronous, and z-index / `#ask` no-`transform` invariants hold
- [ ] Zero PII, personal email addresses, API tokens, or local machine paths added
- [ ] Any benchmark/doc edits maintain honest scope disclosures (`N=64`/`N=80` synthetic regression gates, `localOnly: true` for local fused `IQ3_XS` builds, NVIDIA L4 GPU latency)

## Verification Run
<!-- Check commands executed locally after your final edit and paste concise pass counts: -->
- [ ] `ELECTRON_OVERRIDE_DIST_PATH=/tmp/unused npm test`
- [ ] `PYTHONDONTWRITEBYTECODE=1 python3 -B test/e2e/opaque/run_all.py --self-check`
- [ ] Relevant tier / studio E2E checks (e.g., `--tier all` or `smoke-studios.py`)
