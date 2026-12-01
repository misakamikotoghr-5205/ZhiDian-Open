---
name: process-interact
title: 图层进程识别与 Computer Use 操控
description: 截图后在后台与全屏帧像素比对定位坐标，返回全叠放窗口 overlappingLayers 与 #layercard .layer-switch 图层切换，支持 parseDesktopActionIntent 自然语言直连与「AI 指令操控」锁定，由 Qwen3.5-9B / 4B / UI-TARS 驱动 UIA/COM 优先 + SendInput 兜底执行可视化安全交互。
category: computer-use
version: 1.0.0
models:
  - qwen3.5-9b-fused
  - qwen3.5-9b-pruned
  - qwen3.5-9b
  - qwen3.5-4b-fused
  - qwen3.5-4b
  - ui-tars-1.5-7b
  - qwen2.5-vl-3b
triggers:
  - 识别进程
  - 图层
  - 点击
  - 操控
  - computer use
  - 自动操作
---

# Process Layer Recognition & Computer Use Skill

1. **Locate crop on screen**: When given an arbitrary small screenshot (e.g., from clipboard or `F8` crop), capture a fresh background full-screen frame and run coarse-to-fine template matching (`src/core/screen-match.js`) to pinpoint `(x, y, w, h)` with confidence.
2. **Resolve full stacked window layers & switch target (`overlappingLayers` / `.layer-switch`)**:
   - Intersect `(x, y, w, h)` against the OS top-to-bottom Z-order visible window stack (`EnumWindows` + `DWMWA_CLOAKED` filter on Windows) to return `overlappingLayers` — every intersecting window under the box, including 100%-occluded background Layer #2 with visibility/occlusion ratios, `HWND`, `PID`, process name, title, and window-relative coordinates.
   - When multiple windows overlap, `#layercard` renders the `.layer-switch` dropdown wired to `c:layer:select` (`selectLayerFromTarget` in `src/main/context/cu-runtime.js`), syncing the active target window, stripping stale Layer #1 files, isolating target UIA controls per `windowId`/`hwnd`, and preserving keyboard focus across 3+ layers.
3. **Zero-switch natural-language control & continuous replanning**:
   - **Auto-routing (`parseDesktopActionIntent`)**: `src/core/studio-intent.js` routes direct desktop action imperatives on framed app/editor windows (including `allowWithActiveDoc` on non-folder active-document editors, while safeguarding Q&A, translation, `@1/@2` cross-check, and Office file conversions) straight into `computerUse.planWorkflow`.
   - **One-click `AI 指令操控` lock & `#cuplan` replanning**: Clicking the purple **`AI 指令操控`** (`● AI 指令操控中`) toggle in `#layercard` routes every subsequent natural-language prompt directly to the locked process, and typing inside `#cuplan` continuously replans next-round steps.
4. **Live HWND UIA, auto focus release & hardened visual safety**:
   - Supports public dual-LoRA `qwen3.5-9b` / `qwen3.5-4b`, `ui-tars-1.5-7b`, and `localOnly: true` local Colab builds (`qwen3.5-9b-fused` 1.28M grounding pixels & `qwen3.5-4b-fused`).
   - `c:cu:planWorkflow` fetches the target `HWND`'s live UIA control tree (`resolveControlsForCuTarget`); `c:cu:runWorkflowStep` / `c:cu:runWorkflowAll` release overlay visibility and focus before Win32 UIA/COM or window-bounded `SendInput` execution (`beforeCuExecute` in both `pointing` and `idle` modes).
   - `#cuplan` previews target app/PID/title and exact `st.text`/`st.keys` payloads, supports per-step enable/skip toggles via server-side `c:cu:updateWorkflowStep` (re-running `classifyRisk()`), HiDPI/multi-monitor `#aicursor` coordinate mapping (`physicalToDisplayDip`), idle-mode `paused_high_risk` confirmation with clean dismissal, and refcounted live global **`Esc`** emergency stop (`createCuEscapeGuard`) + **`24 px` physical mouse kill-switch**.
