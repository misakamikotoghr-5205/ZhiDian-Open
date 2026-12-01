// Strictly Electron-free Computer Use runtime guards & multi-layer helpers (Trap T12).
// Shared by src/main/main.js and pure-Node unit tests without importing Electron.

/**
 * Returns true iff a workflow/CU step is a deliberate `key_hotkey` containing Esc / Escape.
 * Used to temporarily suspend the global Escape emergency-stop shortcut across that single step
 * so SendInput(VK_ESCAPE) reaches the target app instead of self-aborting ZhiDian.
 */
export function isEscapeHotkeyStep(step) {
  if (!step || step.kind !== 'key_hotkey') return false;
  const tokens = String(step.keys ?? '')
    .trim()
    .split(/[+,\s\u0085]+/)
    .map((tok) => tok.trim().toLowerCase())
    .filter(Boolean);
  return tokens.includes('esc') || tokens.includes('escape');
}

/**
 * Refcounted global `Escape` emergency-stop guard.
 * - Armed ONLY during active CU execution (`withEscapeStop`), NEVER left armed across pauses/idle.
 * - Never calls `globalShortcut.unregisterAll()` (preserves F8 / Alt+`).
 * - Suspends global Escape across deliberate `key_hotkey: Esc/Escape` steps via beforeStep/afterStep.
 * - Survives `registerHotkeys()` via `onHotkeysReregistered()` and cleans up on pause/stop/quit.
 */
export function createCuEscapeGuard({ globalShortcut, onTrigger = null, isQuitting = () => false } = {}) {
  let activeCount = 0;
  let suspendCount = 0;
  let registered = false;

  const unregisterEscapeOnly = () => {
    if (!registered) return;
    registered = false;
    try {
      globalShortcut?.unregister?.('Escape');
    } catch {}
  };

  const handleEscape = () => {
    unregisterEscapeOnly();
    try {
      onTrigger?.('用户按下 Esc 紧急中止。');
    } catch {}
  };

  const sync = () => {
    const shouldBeRegistered = !isQuitting() && activeCount > 0 && suspendCount === 0;
    if (shouldBeRegistered && !registered) {
      try {
        registered = Boolean(globalShortcut?.register?.('Escape', handleEscape));
      } catch {
        registered = false;
      }
    } else if (!shouldBeRegistered && registered) {
      unregisterEscapeOnly();
    }
  };

  return {
    async withEscapeStop(fn) {
      activeCount++;
      sync();
      try {
        return await fn();
      } finally {
        activeCount = Math.max(0, activeCount - 1);
        sync();
      }
    },
    beforeStep(step) {
      if (isEscapeHotkeyStep(step)) {
        suspendCount++;
        sync();
      }
    },
    afterStep(step) {
      if (isEscapeHotkeyStep(step)) {
        suspendCount = Math.max(0, suspendCount - 1);
        sync();
      }
    },
    onHotkeysReregistered() {
      registered = false;
      sync();
    },
    onPaused() {
      unregisterEscapeOnly();
    },
    onStopped() {
      unregisterEscapeOnly();
    },
    disarmAll() {
      activeCount = 0;
      suspendCount = 0;
      unregisterEscapeOnly();
    },
    getStatus() {
      return { activeCount, suspendCount, registered };
    },
  };
}

/**
 * Releases overlay visibility & keyboard focus before Win32 SendInput/UIA execution in BOTH
 * `pointing` AND `idle` modes (e.g., when confirming a high-risk step from a reopened idle panel).
 * Note: `overlay.setFocusable(false)` MUST run AFTER `overlay.hide()` because `overlayFocusable()`
 * keeps `focusable=true` while `overlay.isFocused()` is still true.
 */
export function createBeforeCuExecute({
  getState,
  exitPointing,
  getOverlay,
  send = () => {},
  setClickThrough = () => {},
  focusToggle = false,
  settleMs = 120,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  now = () => Date.now(),
} = {}) {
  const isFocusToggle = () => (typeof focusToggle === 'function' ? Boolean(focusToggle()) : Boolean(focusToggle));

  return async function beforeCuExecute(opts = {}) {
    const st = getState?.() || {};
    const preserveCuPending = opts?.preserveCuPending ?? true;
    if (st.mode === 'pointing' || st.entering) {
      exitPointing?.({ preserveCuPending });
      if (settleMs > 0) await sleep(settleMs);
      st.lastOverlayHideAt = 0;
      return;
    }
    send('mode', { mode: 'idle' });
    st.rects = [];
    st.idleContent = false;
    const ov = getOverlay?.();
    if (ov && !ov.isDestroyed?.()) {
      const wasVisible = Boolean(ov.isVisible?.());
      const wasFocused = Boolean(ov.isFocused?.());
      const sinceHide = Number.isFinite(st.lastOverlayHideAt) && st.lastOverlayHideAt > 0
        ? Math.max(0, now() - st.lastOverlayHideAt)
        : Infinity;
      setClickThrough(true, true);
      if (wasVisible) ov.hide?.();
      // MUST run AFTER ov.hide(): overlayFocusable() returns true while ov.isFocused() is true.
      if (isFocusToggle()) ov.setFocusable?.(false);
      if (settleMs > 0) {
        if (wasVisible || wasFocused) {
          await sleep(settleMs);
        } else if (sinceHide < settleMs) {
          await sleep(settleMs - sinceHide);
        }
      }
      st.lastOverlayHideAt = 0;
    }
  };
}

/**
 * Compute physical OS screen pixel origin for a display.
 * On Windows mixed-DPI multi-monitor setups, `display.bounds.x * scale` is wrong when a secondary
 * monitor sits to the right of a HiDPI primary monitor; `screen.dipToScreenPoint` gives the exact
 * physical origin.
 */
export function physicalDisplayOrigin(
  display,
  { platform = process.platform, dipToScreenPoint = null, scale = 1 } = {},
) {
  const safeScale = typeof scale === 'number' && Number.isFinite(scale) && scale > 0 ? scale : 1;
  const bx = Number.isFinite(Number(display?.bounds?.x)) ? Number(display.bounds.x) : 0;
  const by = Number.isFinite(Number(display?.bounds?.y)) ? Number(display.bounds.y) : 0;
  if (platform === 'win32' && typeof dipToScreenPoint === 'function') {
    try {
      const pt = dipToScreenPoint({ x: bx, y: by });
      if (pt && Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
        return { x: Math.round(pt.x), y: Math.round(pt.y) };
      }
    } catch {}
  }
  return {
    x: Math.round(bx * safeScale),
    y: Math.round(by * safeScale),
  };
}

/**
 * Resolve non-empty window identifier, falling back cleanly from empty/whitespace `windowId` to `hwnd`.
 * Prevents empty string `windowId: ""` from shadowing a valid `hwnd` on multi-window same-PID apps.
 */
export function winIdOf(obj) {
  if (!obj || typeof obj !== 'object') return '';
  const w = obj.windowId;
  if (typeof w === 'string' || (typeof w === 'number' && Number.isFinite(w))) {
    const s = String(w).trim();
    if (s) return s;
  }
  const h = obj.hwnd;
  if (typeof h === 'string' || (typeof h === 'number' && Number.isFinite(h))) {
    const s = String(h).trim();
    if (s) return s;
  }
  return '';
}

/**
 * Strict window identity match between a layer target and a foreground desktop fileSnapshot.
 * Prevents foreground Explorer `visibleFiles` from bleeding into adjacent non-Explorer windows.
 */
export function isSameSnapshotWindow(target, snap) {
  if (!target?.primary || !snap) return false;
  const targetWinId = winIdOf(target.primary);
  const snapWinId = winIdOf(snap);
  if (targetWinId && snapWinId) {
    return snapWinId === targetWinId;
  }
  const tPid = Number(target.primary.pid);
  const sPid = Number(snap.pid);
  return Boolean(Number.isFinite(tPid) && tPid > 0 && Number.isFinite(sPid) && sPid > 0 && tPid === sPid);
}

/**
 * Resolve UIA controls strictly for `target`'s own window (supporting `windowId || hwnd`).
 * NEVER leaks Layer #1's `fileSnapshot.controls` when targeting an occluded/different window.
 */
export async function resolveControlsForCuTarget(
  target,
  { fileSnapshot = null, preferUia = true, captureContextFn = null, excludePid = 0, onFreshSnapshot = null, forceRefresh = false } = {},
) {
  if (!target?.primary) return [];
  const winId = winIdOf(target.primary);
  const snapWinId = winIdOf(fileSnapshot);
  const sameSnap = Boolean(
    !forceRefresh
    && fileSnapshot?.controls?.length
    && (winId
      ? (snapWinId === winId)
      : (Number(target.primary.pid) > 0 && Number(fileSnapshot.pid) === Number(target.primary.pid))),
  );
  if (sameSnap) {
    return fileSnapshot.controls;
  }
  if (preferUia === false || !winId || typeof captureContextFn !== 'function') {
    return [];
  }
  try {
    const fresh = await captureContextFn({
      windowId: winId,
      excludePid,
      includeControls: true,
      timeoutMs: 4000,
    });
    if (fresh?.controls?.length) {
      const freshWinId = winIdOf(fresh);
      const freshMatches = freshWinId ? freshWinId === winId : isSameSnapshotWindow(target, fresh);
      if (freshMatches) {
        if (!fileSnapshot || snapWinId === winId) {
          onFreshSnapshot?.(fresh);
        }
        return fresh.controls;
      }
    }
  } catch {}
  return [];
}

/**
 * Switch the active primary layer inside a multi-layer LayerTarget (`c:layer:select`).
 * Strips stale Layer #1 files/fileNames/fileKinds/fileSource, recomputes `occludedBy`,
 * and preserves/attaches `displayOriginPx` and `displayScale`.
 */
export function selectLayerFromTarget(
  currentTarget,
  req,
  { defaultOriginPx = { x: 0, y: 0 }, defaultScale = 1 } = {},
) {
  if (!currentTarget?.primary) {
    return { ok: false, error: '当前没有可切换的目标窗口图层。' };
  }
  if (!req || typeof req !== 'object' || Array.isArray(req)) {
    return { ok: false, error: '无效的图层切换参数。' };
  }
  const pool = Array.isArray(currentTarget.overlappingLayers) && currentTarget.overlappingLayers.length
    ? currentTarget.overlappingLayers
    : (Array.isArray(currentTarget.layersHit) && currentTarget.layersHit.length
      ? currentTarget.layersHit
      : [currentTarget.primary]);

  const reqWinId = winIdOf(req);
  const hasPid = req.pid !== undefined && req.pid !== null && req.pid !== '';
  let reqPid = NaN;
  if (hasPid) {
    const validPidType = typeof req.pid === 'number'
      || (typeof req.pid === 'string' && /^\d+$/.test(req.pid.trim()));
    if (!validPidType) {
      return { ok: false, error: '无效的图层进程 PID 参数。' };
    }
    reqPid = Number(req.pid);
    if (!Number.isInteger(reqPid) || reqPid <= 0) {
      return { ok: false, error: '无效的图层进程 PID 参数。' };
    }
  }
  const hasLayerIndex = req.layerIndex !== undefined && req.layerIndex !== null && req.layerIndex !== '';
  let reqLayerIndex = NaN;
  if (hasLayerIndex) {
    const validIdxType = typeof req.layerIndex === 'number'
      || (typeof req.layerIndex === 'string' && /^\d+$/.test(req.layerIndex.trim()));
    if (!validIdxType) {
      return { ok: false, error: '无效的图层索引参数。' };
    }
    reqLayerIndex = Number(req.layerIndex);
    if (!Number.isInteger(reqLayerIndex) || reqLayerIndex < 0) {
      return { ok: false, error: '无效的图层索引参数。' };
    }
  }
  if (!reqWinId && !hasPid && !hasLayerIndex) {
    return { ok: false, error: '缺少图层切换标识参数。' };
  }

  let picked = null;
  for (const ly of pool) {
    if (!ly) continue;
    const lyWinId = winIdOf(ly);
    const winOk = !reqWinId || lyWinId === reqWinId;
    const pidOk = !hasPid || Number(ly.pid) === reqPid;
    const idxOk = !hasLayerIndex || Number(ly.layerIndex ?? 0) === reqLayerIndex;
    if (winOk && pidOk && idxOk) {
      picked = ly;
      break;
    }
  }
  if (!picked && reqWinId) {
    picked = pool.find((ly) => winIdOf(ly) === reqWinId) || null;
  }
  if (!picked) {
    return { ok: false, error: '无法切换目标窗口图层，未找到匹配图层。' };
  }

  const pickedIdx = Number.isFinite(Number(picked.layerIndex)) ? Number(picked.layerIndex) : 0;
  const occludedBy = pool.filter((ly) => {
    const idx = Number.isFinite(Number(ly?.layerIndex)) ? Number(ly.layerIndex) : 0;
    return idx < pickedIdx;
  });

  const safeScale = typeof currentTarget.displayScale === 'number' && Number.isFinite(currentTarget.displayScale) && currentTarget.displayScale > 0
    ? currentTarget.displayScale
    : (typeof defaultScale === 'number' && Number.isFinite(defaultScale) && defaultScale > 0 ? defaultScale : 1);
  const defOx = Number(defaultOriginPx?.x);
  const defOy = Number(defaultOriginPx?.y);
  const originPx = (currentTarget.displayOriginPx && Number.isFinite(currentTarget.displayOriginPx.x) && Number.isFinite(currentTarget.displayOriginPx.y))
    ? { x: Math.round(currentTarget.displayOriginPx.x), y: Math.round(currentTarget.displayOriginPx.y) }
    : { x: Math.round(Number.isFinite(defOx) ? defOx : 0), y: Math.round(Number.isFinite(defOy) ? defOy : 0) };

  const { files: _f, fileNames: _fn, fileKinds: _fk, fileSource: _fs, ...rest } = currentTarget;
  const nextTarget = {
    ...rest,
    primary: picked,
    occludedBy,
    displayOriginPx: originPx,
    displayScale: safeScale,
    fileSource: 'none',
  };
  return { ok: true, target: nextTarget };
}
