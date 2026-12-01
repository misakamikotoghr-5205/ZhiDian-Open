"""Headless Chromium harness with strict-CSP page.expose_function window.zhidian shim.

CRITICAL CSP INVARIANT:
  src/renderer/overlay.html and src/renderer/settings.html enforce:
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:">
  Because connect-src inherits 'none', this harness NEVER injects in-page fetch() or EventSource.
  All RPC/SSE communication runs on the Python side and crosses into Chromium via Playwright's
  page.expose_function (CDP Runtime.addBinding), producing 0 CSP violations while leaving the real
  <meta> CSP 100% live and unmodified!
"""
from __future__ import annotations

import collections
import json
import os
import queue
import select
import socket
import subprocess
import threading
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from playwright.sync_api import Browser, Page, sync_playwright

from .runner_core import REPO_ROOT, UnmetContractError

UI_SERVER_SCRIPT = Path(__file__).resolve().parent / "ui_server.mjs"

# All 43 preload EVENTS (36 baseline src/renderer/preload.cjs + 7 Contract E additions)
ALL_PRELOAD_EVENTS = [
    "mode", "referents", "config", "display", "blank", "toast", "mark", "thread:reset", "focus",
    "answer:start", "answer:first", "answer:text", "answer:status", "answer:done", "answer:error",
    "context", "context:plan",
    "settings:changed", "local:progress", "imageModels:progress",
    "act:offer", "act:progress", "act:done", "act:error", "act:hide", "idle:hover",
    "layer:identified", "cu:preview", "cu:status", "cu:stopped",
    "organize:plan", "organize:done",
    "activeFiles:update", "archive:pending", "archive:archived", "archive:cancelled",
    # Contract E (+7)
    "ppt:blueprint", "imgstudio:state", "sheetstudio:state", "diff:result",
    "cu:workflow", "cu:stepStatus", "archive:memory",
]

# Authoritative Z-Index Stack (PROJECT.md:26)
AUTHORITATIVE_Z_INDEX: dict[str, int] = {
    "frame": 1,
    "veil": 2,
    "pins": 5,
    "snap": 6,
    "drag": 6,
    "dock": 15,
    "ask": 20,
    "bubble": 25,
    "snapshot": 25,
    "act": 30,
    "actpill": 30,
    "archivebar": 40,
    "marks": 50,
    "aicursor": 55,
    "hint": 60,
    "toasts": 70,
    "halo": 75,
}

STUDIO_SELECTORS = [
    "#pptstudio",
    "#imgstudio",
    "#sheetstudio",
    "#diffstudio",
    "#cuplan",
    "#orgcard",
    "#archivememory",
]

COMPACT_SIBLING_SELECTORS = [
    "#layercard",
    "#contextcard",
    "#contextactions",
    "#presets",
    ".section-label",
    "#selectionhint",
    "#sendlist",
]


def discover_chromium_executable() -> str | None:
    """Deterministically discover an executable Chromium binary on Linux or Windows."""
    candidates: list[str] = []
    env_chr = os.environ.get("CHROMIUM_PATH", "")
    if env_chr:
        candidates.append(env_chr)

    if os.name == "nt":
        pw_roots = [
            os.environ.get("PLAYWRIGHT_BROWSERS_PATH", ""),
            str(Path(os.environ.get("LOCALAPPDATA", "")) / "ms-playwright"),
        ]
        for root_str in pw_roots:
            if not root_str:
                continue
            pw_root = Path(root_str)
            if pw_root.is_dir():
                for p in sorted(pw_root.glob("chromium-*/chrome-win*/chrome.exe"), reverse=True):
                    candidates.append(str(p))
                for p in sorted(pw_root.glob("chromium_headless_shell-*/chrome-headless-shell-win*/chrome-headless-shell.exe"), reverse=True):
                    candidates.append(str(p))
        candidates.extend([
            os.environ.get("CHROME_EXECUTABLE", ""),
            r"C:\Program Files\Google\Chrome\Application\chrome.exe",
            r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
            r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
            r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        ])
        for cand in candidates:
            if cand and os.path.isfile(cand):
                return cand
        return None

    pw_root = Path(os.environ.get("PLAYWRIGHT_BROWSERS_PATH", "/opt/ms-playwright"))
    if pw_root.is_dir():
        for p in sorted(pw_root.glob("chromium-*/chrome-linux64/chrome"), reverse=True):
            candidates.append(str(p))
        for p in sorted(pw_root.glob("chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell"), reverse=True):
            candidates.append(str(p))

    candidates.extend([
        "/opt/ms-playwright/chromium-1255/chrome-linux64/chrome",
        "/opt/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell",
        os.environ.get("CHROME_EXECUTABLE", ""),
        "/usr/bin/google-chrome",
    ])
    for cand in candidates:
        if cand and os.path.isfile(cand) and os.access(cand, os.X_OK):
            return cand
    return None


def _read_stderr_nonblocking(stream: Any, timeout: float = 0.2, max_bytes: int = 8192) -> str:
    """Drain currently available stderr bytes without blocking indefinitely if child keeps stderr open."""
    if stream is None:
        return ""
    if os.name == "nt":
        buf: list[bytes] = []
        done = threading.Event()

        def _drain() -> None:
            try:
                data = stream.read(max_bytes)
                if data:
                    buf.append(data)
            except Exception:
                pass
            finally:
                done.set()

        t = threading.Thread(target=_drain, daemon=True)
        t.start()
        done.wait(timeout=timeout)
        return b"".join(buf).decode("utf-8", errors="replace")
    try:
        sfd = stream.fileno()
    except (ValueError, OSError):
        return ""
    chunks: list[bytes] = []
    total = 0
    deadline = time.monotonic() + timeout
    while total < max_bytes:
        rem = deadline - time.monotonic()
        if rem <= 0:
            break
        try:
            rlist, _, _ = select.select([sfd], [], [], rem)
        except (ValueError, OSError):
            break
        if not rlist:
            break
        try:
            data = os.read(sfd, min(4096, max_bytes - total))
        except OSError:
            break
        if not data:
            break
        chunks.append(data)
        total += len(data)
    return b"".join(chunks).decode("utf-8", errors="replace")


class UiServerProcess:
    """Manages ui_server.mjs (or ZHIDIAN_E2E_SERVER) + background SSE consumer."""

    def __init__(self, scratch_dir: str, server_script: str | None = None, startup_timeout: float = 15.0) -> None:
        script = server_script or os.environ.get("ZHIDIAN_E2E_SERVER") or str(UI_SERVER_SCRIPT)
        self.script = script
        self.scratch_dir = scratch_dir
        self.port = 0
        self.info: dict[str, Any] = {}
        self.base_url = ""
        self._proc: subprocess.Popen[bytes] | None = None
        self._sse_queue: collections.deque[dict[str, Any]] = collections.deque()
        self._sse_lock = threading.Lock()
        self._seen_seqs: set[int] = set()
        self._stop_sse = threading.Event()
        self._sse_connected = threading.Event()
        self._sse_thread: threading.Thread | None = None

        try:
            self._proc = subprocess.Popen(
                ["node", script, "--port", "0", "--scratch", scratch_dir],
                cwd=str(REPO_ROOT),
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                bufsize=0,
            )
            assert self._proc.stdout is not None
            line_q: queue.Queue[bytes | None] = queue.Queue()

            def _stdout_pump(stream: Any) -> None:
                try:
                    for raw_line in iter(stream.readline, b""):
                        line_q.put(raw_line)
                except Exception:
                    pass
                finally:
                    line_q.put(None)

            threading.Thread(target=_stdout_pump, args=(self._proc.stdout,), daemon=True).start()
            preamble: list[str] = []
            deadline = time.monotonic() + float(startup_timeout)

            while self.port <= 0:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise TimeoutError(
                        f"UI server timed out after {startup_timeout:.1f}s waiting for READY/JSON port "
                        f"({script}); preamble={preamble[-5:]!r}"
                    )
                try:
                    raw_line = line_q.get(timeout=min(remaining, 0.25))
                except queue.Empty:
                    if self._proc.poll() is not None:
                        err = _read_stderr_nonblocking(self._proc.stderr)
                        raise RuntimeError(
                            f"UI server exited before boot ({script}, rc={self._proc.returncode}): "
                            f"{err} preamble={preamble[-5:]!r}"
                        )
                    continue
                if raw_line is None:
                    err = _read_stderr_nonblocking(self._proc.stderr)
                    raise RuntimeError(
                        f"UI server closed stdout before ready ({script}, rc={self._proc.poll()}): "
                        f"{err} preamble={preamble[-5:]!r}"
                    )
                line = raw_line.decode("utf-8", errors="replace").strip()
                if not line:
                    continue
                if line.startswith("READY "):
                    parts = line.split()
                    if len(parts) >= 2 and parts[1].isdigit():
                        self.port = int(parts[1])
                        self.info = {"port": self.port, "scratchDir": scratch_dir}
                        break
                elif line.startswith("{"):
                    try:
                        parsed = json.loads(line)
                        if isinstance(parsed, dict) and "port" in parsed:
                            self.info = parsed
                            self.port = int(parsed["port"])
                            break
                    except json.JSONDecodeError:
                        pass
                preamble.append(line)

            self.base_url = f"http://127.0.0.1:{self.port}"
            self._sse_thread = threading.Thread(target=self._sse_reader, daemon=True)
            self._sse_thread.start()
            self._sse_connected.wait(timeout=2.0)
        except BaseException:
            self.close()
            raise

    def _sse_reader(self) -> None:
        while not self._stop_sse.is_set():
            try:
                req = urllib.request.Request(
                    f"{self.base_url}/api/events",
                    headers={"Accept": "text/event-stream"},
                )
                with urllib.request.urlopen(req, timeout=5) as resp:
                    raw_sock = getattr(getattr(resp, "fp", None), "raw", None)
                    sock = getattr(raw_sock, "_sock", None)
                    if sock is not None:
                        try:
                            sock.settimeout(None)
                        except Exception:
                            pass
                    self._sse_connected.set()
                    pending_event: str | None = None
                    data_lines: list[str] = []

                    def _flush_event() -> None:
                        nonlocal pending_event, data_lines
                        if not data_lines:
                            pending_event = None
                            return
                        body = "\n".join(data_lines).strip()
                        ev_name = pending_event
                        pending_event = None
                        data_lines = []
                        if not body:
                            return
                        try:
                            parsed: Any = json.loads(body)
                        except Exception:
                            parsed = body
                        if isinstance(parsed, dict) and "channel" in parsed:
                            ev = parsed
                        elif ev_name:
                            ev = {"channel": ev_name, "payload": parsed}
                        else:
                            return
                        with self._sse_lock:
                            self._sse_queue.append(ev)

                    while not self._stop_sse.is_set():
                        try:
                            raw = resp.readline()
                        except (TimeoutError, socket.timeout):
                            continue
                        if not raw:
                            _flush_event()
                            break
                        line = raw.decode("utf-8", errors="replace").rstrip("\r\n")
                        if line == "":
                            _flush_event()
                            continue
                        if line.startswith(":"):
                            self._sse_connected.set()
                            continue
                        if line.startswith("event:"):
                            pending_event = line[6:].strip() or None
                            continue
                        if line.startswith("data:"):
                            val = line[5:]
                            if val.startswith(" "):
                                val = val[1:]
                            data_lines.append(val)
                            continue
            except urllib.error.HTTPError as he:
                if he.code in (404, 405):
                    self._sse_connected.set()
                    break
                if self._stop_sse.is_set():
                    break
                self._stop_sse.wait(0.15)
            except Exception:
                if self._stop_sse.is_set():
                    break
                if self._proc is not None and self._proc.poll() is not None:
                    break
                self._stop_sse.wait(0.15)

    def drain_sse(self) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        with self._sse_lock:
            while self._sse_queue:
                ev = self._sse_queue.popleft()
                seq = ev.get("seq")
                if isinstance(seq, int):
                    if seq in self._seen_seqs:
                        continue
                    self._seen_seqs.add(seq)
                out.append(ev)
        return out

    def post_api(
        self,
        channel: str,
        payload: Any = None,
        *,
        drain_events: bool = True,
    ) -> tuple[int, dict[str, Any], list[dict[str, Any]]]:
        """POST /api/:channel — supports both ui_server.mjs envelope and M5 studio-e2e-server.mjs plain JSON."""
        data = json.dumps(payload if payload is not None else {}, ensure_ascii=False).encode("utf-8")
        url = f"{self.base_url}/api/{channel}"
        req = urllib.request.Request(
            url,
            data=data,
            headers={"Content-Type": "application/json; charset=utf-8"},
            method="POST",
        )
        status = 200
        raw_body = ""
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                status = resp.status
                raw_body = resp.read().decode("utf-8", errors="replace")
        except urllib.error.HTTPError as he:
            status = he.code
            raw_body = he.read().decode("utf-8", errors="replace")

        if raw_body.strip():
            try:
                parsed: Any = json.loads(raw_body)
            except json.JSONDecodeError:
                parsed = {"ok": False, "error": raw_body}
        else:
            parsed = {}

        events: list[dict[str, Any]] = []
        if isinstance(parsed, dict) and parsed.get("__envelope"):
            result = parsed.get("result", {})
            if drain_events:
                for ev in parsed.get("events", []):
                    seq = ev.get("seq")
                    if isinstance(seq, int):
                        with self._sse_lock:
                            self._seen_seqs.add(seq)
                    events.append(ev)
        else:
            result = parsed

        if drain_events:
            # Merge any out-of-band SSE events
            events.extend(self.drain_sse())
        return status, result, events

    def get_json(self, path_str: str) -> dict[str, Any]:
        with urllib.request.urlopen(f"{self.base_url}{path_str}", timeout=10) as resp:
            return json.loads(resp.read().decode("utf-8", errors="replace"))

    def post_json(self, path_str: str, payload: Any = None) -> dict[str, Any]:
        data = json.dumps(payload if payload is not None else {}, ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(
            f"{self.base_url}{path_str}",
            data=data,
            headers={"Content-Type": "application/json; charset=utf-8"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=10) as resp:
            return json.loads(resp.read().decode("utf-8", errors="replace"))

    def close(self) -> None:
        self._stop_sse.set()
        proc = self._proc
        self._proc = None
        if proc is not None:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait(timeout=2)
            for stream in (proc.stdout, proc.stderr):
                if stream is not None:
                    try:
                        stream.close()
                    except Exception:
                        pass


def _build_full_init_script() -> str:
    events_json = json.dumps(ALL_PRELOAD_EVENTS)
    return f"""
(() => {{
  window.__zdCspViolations = [];
  document.addEventListener('securitypolicyviolation', (e) => {{
    const info = {{
      violatedDirective: e.violatedDirective || '',
      effectiveDirective: e.effectiveDirective || '',
      blockedURI: e.blockedURI || '',
      sourceFile: e.sourceFile || '',
      lineNumber: e.lineNumber || 0,
      columnNumber: e.columnNumber || 0,
    }};
    window.__zdCspViolations.push(info);
    if (typeof window.__zdReportCsp === 'function') {{
      try {{ window.__zdReportCsp(info); }} catch {{}}
    }}
  }}, true);

  const EVENTS = new Set({events_json});
  const listeners = new Map();
  const callLog = [];
  window.__zdCalls = callLog;

  window.__zdEmit = (channel, payload) => {{
    const set = listeners.get(channel);
    if (!set) return;
    for (const fn of [...set]) {{
      try {{ fn(payload); }} catch (err) {{ setTimeout(() => {{ throw err; }}, 0); }}
    }}
  }};

  async function invoke(ch, arg) {{
    callLog.push({{ kind: 'invoke', ch, arg }});
    const packet = await window.__zdInvoke(ch, arg === undefined ? null : arg);
    if (packet && Array.isArray(packet.events)) {{
      for (const ev of packet.events) {{
        if (ev && ev.channel) window.__zdEmit(ev.channel, ev.payload);
      }}
    }}
    return packet ? packet.result : undefined;
  }}

  function send(ch, arg) {{
    callLog.push({{ kind: 'send', ch, arg }});
    if (typeof window.__zdSend === 'function') {{
      try {{ window.__zdSend(ch, arg === undefined ? null : arg); }} catch {{}}
    }}
  }}

  window.__zdPumpSse = async () => {{
    if (typeof window.__zdDrainSse !== 'function') return [];
    const evs = await window.__zdDrainSse();
    for (const ev of evs || []) {{
      if (ev && ev.channel) window.__zdEmit(ev.channel, ev.payload);
    }}
    return evs || [];
  }};

  let pinCounter = 0;
  window.zhidian = {{
    on(channel, fn) {{
      if (!EVENTS.has(channel)) throw new Error(`unknown channel ${{channel}}`);
      if (!listeners.has(channel)) listeners.set(channel, new Set());
      listeners.get(channel).add(fn);
    }},
    rpcDone: (id, value) => send('c:rpc', {{ id, value }}),
    pin: async (p) => {{
      callLog.push({{ kind: 'invoke', ch: 'c:pin', arg: p }});
      pinCounter += 1;
      return '@' + pinCounter;
    }},
    ask: (p) => send('c:ask', p),
    ocr: (p) => send('c:ocr', p),
    captureCopy: (p) => invoke('c:capture:copy', p),
    captureSave: (p) => invoke('c:capture:save', p),
    stop: () => send('c:stop'),
    contextRun: (req) => invoke('c:context:run', req),
    resolveFiles: (req) => invoke('c:context:resolveFiles', req),
    contextExecute: (id) => invoke('c:context:execute', id),
    contextCancel: () => send('c:context:cancel'),
    unpin: (h) => send('c:unpin', h),
    clear: () => send('c:clear'),
    newThread: () => send('c:newThread'),
    via: (w) => send('c:via', w),
    reask: (w) => send('c:reask', w),
    exit: () => send('c:exit'),
    beat: () => send('c:beat'),
    rects: (r) => send('c:rects', r),
    idleContent: (has) => send('c:idleContent', has),
    copy: (t) => send('c:copy', t),
    openSettings: (f) => send('c:openSettings', f),
    referentImage: (h) => invoke('c:referentImage', h),
    layer: {{
      identifyBox: (box) => invoke('c:layer:identifyBox', box),
      matchClipboard: () => invoke('c:layer:matchClipboard'),
      select: (req) => invoke('c:layer:select', req),
    }},
    local: {{
      switchInstalledModel: (modelId) => invoke('c:local:switchInstalledModel', modelId),
    }},
    ppt: {{
      draft: (req) => invoke('c:ppt:draft', req),
      refine: (req) => invoke('c:ppt:refine', req),
      audit: (req) => invoke('c:ppt:audit', req),
      attachImage: (req) => invoke('c:ppt:attachImage', req),
      appendSlides: (req) => invoke('c:ppt:appendSlides', req),
      undo: (req) => invoke('c:ppt:undo', req),
      export: (req) => invoke('c:ppt:export', req),
    }},
    imgstudio: {{
      open: (req) => invoke('c:imgstudio:open', req),
      preview: (req) => invoke('c:imgstudio:preview', req),
      undo: (req) => invoke('c:imgstudio:undo', req),
      export: (req) => invoke('c:imgstudio:export', req),
      sendToPpt: (req) => invoke('c:imgstudio:sendToPpt', req),
    }},
    sheetstudio: {{
      open: (req) => invoke('c:sheetstudio:open', req),
      transform: (req) => invoke('c:sheetstudio:transform', req),
      undo: (req) => invoke('c:sheetstudio:undo', req),
      exportXlsx: (req) => invoke('c:sheetstudio:exportXlsx', req),
      sendToPpt: (req) => invoke('c:sheetstudio:sendToPpt', req),
    }},
    diff: {{
      compare: (req) => invoke('c:diff:compare', req),
      export: (req) => invoke('c:diff:export', req),
      sendToPpt: (req) => invoke('c:diff:sendToPpt', req),
    }},
    computerUse: {{
      plan: (req) => invoke('c:cu:plan', req),
      approve: (id) => invoke('c:cu:approve', id),
      cancel: () => send('c:cu:cancel'),
      autonomous: (req) => invoke('c:cu:autonomous', req),
      stop: () => send('c:cu:stop'),
      planWorkflow: (req) => invoke('c:cu:planWorkflow', req),
      runWorkflowStep: (reqOrId, stepIndex, opts) => {{
        const payload = (reqOrId && typeof reqOrId === 'object')
          ? reqOrId
          : {{ workflowId: reqOrId, stepIndex, ...(opts && typeof opts === 'object' ? opts : {{ allowHighRisk: Boolean(opts) }}) }};
        return invoke('c:cu:runWorkflowStep', payload);
      }},
      runWorkflowAll: (reqOrId, opts) => {{
        const payload = (reqOrId && typeof reqOrId === 'object')
          ? reqOrId
          : {{ workflowId: reqOrId, ...(opts && typeof opts === 'object' ? opts : {{}}) }};
        return invoke('c:cu:runWorkflowAll', payload);
      }},
      updateWorkflowStep: (reqOrId, stepIndex, patch) => {{
        const payload = (reqOrId && typeof reqOrId === 'object')
          ? reqOrId
          : {{ workflowId: reqOrId, stepIndex, ...(patch && typeof patch === 'object' ? patch : {{}}) }};
        return invoke('c:cu:updateWorkflowStep', payload);
      }},
    }},
    organize: {{
      plan: (files) => invoke('c:organize:plan', files),
      apply: (req) => invoke('c:organize:apply', req),
      undo: (txId) => invoke('c:organize:undo', txId),
      history: () => invoke('c:organize:history'),
    }},
    archive: {{
      activeFiles: () => invoke('c:archive:activeFiles'),
      pending: () => invoke('c:archive:pending'),
      history: () => invoke('c:archive:history'),
      now: (jobId) => invoke('c:archive:now', jobId),
      changeCategory: (jobId, category) => invoke('c:archive:changeCategory', {{ jobId, category }}),
      cancel: (jobId) => invoke('c:archive:cancel', jobId),
      undo: (entryId) => invoke('c:archive:undo', entryId),
      pickRootDir: () => invoke('c:archive:pickRootDir'),
      query: (req) => invoke('c:archive:query', req),
      digestToPpt: (req) => invoke('c:archive:digestToPpt', req),
    }},
    skills: {{
      list: () => invoke('c:skills:list'),
      toggle: (id, enabled) => invoke('c:skills:toggle', {{ id, enabled }}),
      save: (spec) => invoke('c:skills:save', spec),
      delete: (id) => invoke('c:skills:delete', id),
    }},
    imageModels: {{
      status: () => invoke('c:imageModels:status'),
      install: (opts) => invoke('c:imageModels:install', opts),
      cancel: () => send('c:imageModels:cancel'),
      remove: (id) => invoke('c:imageModels:remove', id),
    }},
    act: {{
      run: (id, action, param) => send('c:act:run', {{ id, action, param }}),
      open: (id) => send('c:act:open', id),
      reveal: (id) => send('c:act:reveal', id),
      copy: (id) => send('c:act:copy', id),
      dismiss: (id) => send('c:act:dismiss', id),
    }},
    settings: {{
      get: () => invoke('c:settings:get'),
      update: (patch) => invoke('c:settings:update', patch),
      install: (opts) => invoke('c:local:install', opts),
      removeModel: (id) => invoke('c:local:remove', id),
      openLocalDir: () => send('c:local:openDir'),
      pickLocalDir: () => invoke('c:local:pickDir'),
      setLocalDir: (d) => invoke('c:local:setDir', d),
      cancelInstall: () => send('c:local:cancel'),
      start: () => invoke('c:local:start'),
      probe: (u) => invoke('c:local:probe', u),
      openPermission: () => send('c:settings:openPermission'),
      seen: () => send('c:settings:seen'),
      tryPointing: () => send('c:settings:tryPointing'),
      pickFiles: () => send('c:settings:pickFiles'),
      dropFiles: (f) => invoke('c:settings:dropFiles', f),
      actClipboard: () => invoke('c:settings:actClipboard'),
      cloud: {{
        update: (p) => invoke('c:cloud:update', p),
        test: () => invoke('c:cloud:test'),
        profile: (a, args) => invoke('c:cloud:profile', {{ a, args }}),
        models: () => invoke('c:cloud:models'),
      }},
    }},
  }};
}})();
"""


def _build_sparse_t11_init_script() -> str:
    """Exact sparse window.zhidian mock matching test/e2e/overlay-workspace.mjs:33-56 (Trap T11)."""
    return """
(() => {
  window.__zdCspViolations = [];
  document.addEventListener('securitypolicyviolation', (e) => {
    const info = {
      violatedDirective: e.violatedDirective || '',
      effectiveDirective: e.effectiveDirective || '',
      blockedURI: e.blockedURI || '',
      sourceFile: e.sourceFile || '',
      lineNumber: e.lineNumber || 0,
      columnNumber: e.columnNumber || 0,
    };
    window.__zdCspViolations.push(info);
    if (typeof window.__zdReportCsp === 'function') {
      try { window.__zdReportCsp(info); } catch {}
    }
  }, true);

  const events = window.testEvents = {};
  const calls = window.testCalls = { contexts: [], executions: [], asks: [], pins: [], settings: [], models: [], cancels: 0 };
  window.__zdEmit = (name, payload) => {
    if (typeof events[name] === 'function') events[name](payload);
  };
  window.zhidian = {
    on: (name, fn) => { events[name] = fn; },
    idleContent() {},
    rects(r) { window.testRects = r; },
    beat() {},
    exit() {},
    openSettings: (section) => calls.settings.push(section),
    via: (model) => calls.models.push(model),
    pin: async (p) => {
      calls.pins.push(p);
      return '@' + calls.pins.length;
    },
    ask: (req) => calls.asks.push(req),
    contextRun: async (req) => {
      calls.contexts.push(req);
      return { ok: true, message: '已完成所选操作。' };
    },
    contextExecute: async (id) => { calls.executions.push(id); return { ok: true, message: '已执行。' }; },
    contextCancel: () => { calls.cancels++; },
  };
})();
"""


@dataclass
class PageHarness:
    page: Page
    server: UiServerProcess | None
    page_errors: list[str] = field(default_factory=list)
    console_errors: list[str] = field(default_factory=list)
    csp_violations: list[dict[str, Any]] = field(default_factory=list)
    unmet_calls: list[dict[str, Any]] = field(default_factory=list)

    def emit(self, channel: str, payload: Any = None) -> None:
        self.page.evaluate("([ch, p]) => window.__zdEmit(ch, p)", [channel, payload])

    def pump_sse(self) -> list[dict[str, Any]]:
        return self.page.evaluate("() => window.__zdPumpSse ? window.__zdPumpSse() : []")

    def calls(self, ch: str | None = None) -> list[dict[str, Any]]:
        items = self.page.evaluate("() => Array.isArray(window.__zdCalls) ? window.__zdCalls.slice() : []")
        if ch is None:
            return items
        return [c for c in items if isinstance(c, dict) and c.get("ch") == ch]

    def clear_calls(self) -> None:
        self.page.evaluate("() => { if (Array.isArray(window.__zdCalls)) window.__zdCalls.length = 0; }")

    def enter_idle(self) -> None:
        self.emit("mode", {"mode": "idle"})

    def close(self) -> None:
        try:
            self.page.close()
        except Exception:
            pass


class BrowserSession:
    """Reusable headless Chromium launcher for fast opaque-box UI tests."""

    def __init__(self) -> None:
        if os.name != "nt" and os.path.isdir("/opt/ms-playwright"):
            os.environ.setdefault("PLAYWRIGHT_BROWSERS_PATH", "/opt/ms-playwright")
        self._pw = sync_playwright().start()
        launch_kwargs: dict[str, Any] = {
            "headless": True,
            "args": ["--no-sandbox", "--disable-dev-shm-usage", "--lang=zh-CN"],
        }
        exe = discover_chromium_executable()
        if exe:
            launch_kwargs["executable_path"] = exe
        self.executable = exe
        self.browser: Browser = self._pw.chromium.launch(**launch_kwargs)
        self.default_timeout = int(os.environ.get("ZHIDIAN_E2E_TIMEOUT_MS", "15000"))

    def _wire_page(
        self,
        server: UiServerProcess | None,
        *,
        viewport: tuple[int, int] = (1280, 720),
        sparse: bool = False,
        inject_shim: bool = True,
    ) -> PageHarness:
        page = self.browser.new_page(viewport={"width": viewport[0], "height": viewport[1]})
        page.set_default_timeout(self.default_timeout)
        harness = PageHarness(page=page, server=server)

        page.on("pageerror", lambda err: harness.page_errors.append(str(err)))
        page.on("console", lambda msg: harness.console_errors.append(msg.text) if msg.type == "error" else None)

        page.expose_function("__zdReportCsp", lambda info: harness.csp_violations.append(info))

        if inject_shim and server is not None:
            def _handle_invoke(channel: str, arg: Any = None) -> dict[str, Any]:
                status, result, events = server.post_api(channel, arg)
                if status == 501 and isinstance(result, dict) and result.get("unmetContract"):
                    harness.unmet_calls.append(result)
                return {"result": result, "events": events}

            def _handle_send(channel: str, arg: Any = None) -> None:
                try:
                    server.post_api(channel, arg, drain_events=False)
                except Exception:
                    pass

            page.expose_function("__zdInvoke", _handle_invoke)
            page.expose_function("__zdSend", _handle_send)
            page.expose_function("__zdDrainSse", lambda: server.drain_sse())
            page.add_init_script(_build_sparse_t11_init_script() if sparse else _build_full_init_script())
        elif inject_shim and sparse:
            page.add_init_script(_build_sparse_t11_init_script())
        else:
            # Passive CSP listener only (e.g., for walkthrough /stage which injects its own iframe bridges)
            page.add_init_script("""
(() => {
  window.__zdCspViolations = [];
  document.addEventListener('securitypolicyviolation', (e) => {
    const info = {
      violatedDirective: e.violatedDirective || '',
      effectiveDirective: e.effectiveDirective || '',
      blockedURI: e.blockedURI || '',
      sourceFile: e.sourceFile || '',
      lineNumber: e.lineNumber || 0,
      columnNumber: e.columnNumber || 0,
    };
    window.__zdCspViolations.push(info);
    if (typeof window.__zdReportCsp === 'function') {
      try { window.__zdReportCsp(info); } catch {}
    }
  }, true);
})();
""")
        return harness

    def open_overlay(
        self,
        server: UiServerProcess,
        *,
        viewport: tuple[int, int] = (1280, 720),
        sparse: bool = False,
        show_ask: bool = False,
    ) -> PageHarness:
        harness = self._wire_page(server, viewport=viewport, sparse=sparse, inject_shim=True)
        harness.page.goto(f"{server.base_url}/src/renderer/overlay.html", wait_until="domcontentloaded")
        harness.page.wait_for_function("() => Boolean(window.__overlay)")
        harness.emit("display", {"id": 1, "w": viewport[0], "h": viewport[1]})
        if show_ask:
            show_ask_panel(harness.page)
        return harness

    def open_settings(
        self,
        server: UiServerProcess,
        *,
        viewport: tuple[int, int] = (1280, 720),
        hash_fragment: str = "",
    ) -> PageHarness:
        harness = self._wire_page(server, viewport=viewport, sparse=False, inject_shim=True)
        frag = f"#{hash_fragment.lstrip('#')}" if hash_fragment else ""
        harness.page.goto(f"{server.base_url}/src/renderer/settings.html{frag}", wait_until="domcontentloaded")
        harness.page.wait_for_selector("#modelchoice", state="attached")
        harness.page.wait_for_function("() => document.querySelectorAll('#modelchoice option').length > 0")
        harness.page.wait_for_timeout(120)
        return harness

    def open_external_url(
        self,
        url: str,
        *,
        viewport: tuple[int, int] = (1280, 720),
    ) -> PageHarness:
        harness = self._wire_page(None, viewport=viewport, sparse=False, inject_shim=False)
        harness.page.goto(url, wait_until="domcontentloaded")
        return harness

    def close(self) -> None:
        try:
            self.browser.close()
        except Exception:
            pass
        try:
            self._pw.stop()
        except Exception:
            pass


# ------------------------------------------------------------------ Shared UI Assertion Helpers


def assert_clean_page(harness: PageHarness, label: str = "page") -> None:
    if harness.unmet_calls:
        u = harness.unmet_calls[0]
        raise UnmetContractError(
            u.get("milestone", "M5"),
            f"{u.get('module', '?')} -> {u.get('symbol', '?')}",
            u.get("error", "Unmet IPC contract"),
        )
    assert harness.page_errors == [], f"{label} uncaught pageerrors: {harness.page_errors}"
    assert harness.console_errors == [], f"{label} console errors: {harness.console_errors}"
    assert harness.csp_violations == [], f"{label} CSP violations: {harness.csp_violations}"


def require_dom_element(page: Page, selector: str, milestone: str = "M5") -> None:
    cnt = page.locator(selector).count()
    if cnt == 0:
        raise UnmetContractError(
            milestone,
            f"src/renderer/overlay.html -> {selector}",
            f"Required DOM container '{selector}' not found",
        )


def intersection_area(a: dict[str, float], b: dict[str, float]) -> float:
    x0 = max(a["x"], b["x"])
    y0 = max(a["y"], b["y"])
    x1 = min(a["x"] + a["width"], b["x"] + b["width"])
    y1 = min(a["y"] + a["height"], b["y"] + b["height"])
    return max(0.0, x1 - x0) * max(0.0, y1 - y0)


def assert_no_overlap(
    rect_a: dict[str, float] | None,
    rect_b: dict[str, float] | None,
    label_a: str,
    label_b: str,
    tolerance_area: float = 0.5,
) -> None:
    if not rect_a or not rect_b:
        return
    if rect_a["width"] <= 0 or rect_a["height"] <= 0 or rect_b["width"] <= 0 or rect_b["height"] <= 0:
        return
    area = intersection_area(rect_a, rect_b)
    assert area <= tolerance_area, (
        f"Forbidden overlap between {label_a} ({rect_a}) and {label_b} ({rect_b}): area={area:.1f}px^2"
    )


def assert_fits_viewport(box: dict[str, float] | None, vw: int, vh: int, label: str) -> None:
    assert box is not None, f"{label} is not visible / has no bounding box"
    assert box["x"] >= -1.0 and box["y"] >= -1.0, f"{label} clipped top/left: {box}"
    assert box["x"] + box["width"] <= vw + 1.0, f"{label} clipped right ({vw}): {box}"
    assert box["y"] + box["height"] <= vh + 1.0, f"{label} clipped bottom ({vh}): {box}"


def assert_no_horizontal_overflow(page: Page, selector: str = "#ask") -> dict[str, int]:
    info = page.locator(selector).evaluate("(el) => ({ sw: el.scrollWidth, cw: el.clientWidth })")
    assert info["sw"] <= info["cw"] + 1, f"{selector} horizontal overflow: scrollWidth={info['sw']} > clientWidth={info['cw']}"
    return info


def get_z_index_map(page: Page) -> dict[str, int | None]:
    return page.evaluate(
        """(ids) => {
          const out = {};
          for (const id of ids) {
            const node = document.getElementById(id);
            if (!node) { out[id] = null; continue; }
            const raw = getComputedStyle(node).zIndex;
            out[id] = (raw === 'auto' || raw === '' || raw === null) ? null : Number(raw);
          }
          return out;
        }""",
        list(AUTHORITATIVE_Z_INDEX.keys()),
    )


def assert_authoritative_z_index(page: Page) -> dict[str, int | None]:
    zmap = get_z_index_map(page)
    missing_or_wrong = []
    for elem_id, expected in AUTHORITATIVE_Z_INDEX.items():
        actual = zmap.get(elem_id)
        if actual != expected:
            missing_or_wrong.append(f"#{elem_id}: got {actual}, expected {expected}")
    if missing_or_wrong:
        raise UnmetContractError(
            "M5",
            "src/renderer/overlay.css -> z-index stack",
            "; ".join(missing_or_wrong),
        )
    # Critical stacking inequalities & no transform on #ask
    assert zmap["aicursor"] > zmap["marks"] > zmap["archivebar"] > zmap["bubble"] > zmap["ask"] > zmap["dock"] > zmap["snap"]
    assert zmap["toasts"] > zmap["aicursor"]
    ask_tf = page.locator("#ask").evaluate("(el) => getComputedStyle(el).transform")
    assert ask_tf in ("none", ""), f"#ask must not use CSS transform (breaks hit-regions): {ask_tf}"
    return zmap


def assert_single_active_studio(page: Page, active_selector: str) -> None:
    require_dom_element(page, active_selector, "M5")
    state = page.evaluate(
        """([studios, siblings]) => {
          const isVis = (sel) => {
            const el = document.querySelector(sel);
            if (!el) return false;
            if (el.hidden) return false;
            const cs = getComputedStyle(el);
            return cs.display !== 'none' && cs.visibility !== 'hidden';
          };
          return {
            visibleStudios: studios.filter(isVis),
            visibleSiblings: siblings.filter(isVis),
            studioActiveClass: document.getElementById('ask')?.classList.contains('studio-active') || false,
          };
        }""",
        [STUDIO_SELECTORS, COMPACT_SIBLING_SELECTORS],
    )
    if not state["studioActiveClass"]:
        raise UnmetContractError(
            "M5",
            f"src/renderer/overlay.js -> #ask.studio-active ({active_selector})",
            f"#ask missing .studio-active class when {active_selector} is open",
        )
    assert state["visibleStudios"] == [active_selector], (
        f"Single-active-studio mutual exclusion violated: visible={state['visibleStudios']}, expected=[{active_selector}]"
    )
    assert state["visibleSiblings"] == [], (
        f"Redundant compact cards still visible during {active_selector}: {state['visibleSiblings']}"
    )


def show_ask_panel(page: Page, *, left: int = 12, top: int = 12) -> None:
    """Explicitly put overlay into active visible #ask pointing state before opening studios."""
    page.evaluate(
        """([left, top]) => {
          const { S, el } = window.__overlay;
          S.mode = 'pointing';
          S.phase = 'fixed';
          document.body.classList.remove('idle');
          document.body.classList.add('pointing');
          el.ask.hidden = false;
          el.ask.style.left = left + 'px';
          el.ask.style.top = top + 'px';
        }""",
        [left, top],
    )


def assert_no_xss_executed(page: Page) -> None:
    res = page.evaluate(
        """() => {
          const badHandlers = [];
          const badUrls = [];
          const badTags = [];
          const URL_ATTRS = new Set(['href', 'src', 'xlink:href', 'action', 'formaction', 'data', 'poster', 'background', 'cite']);
          const FORBIDDEN_TAGS = new Set(['IFRAME', 'OBJECT', 'EMBED', 'APPLET', 'BASE']);
          const SVG_ANIM_TAGS = new Set(['SET', 'ANIMATE', 'ANIMATETRANSFORM', 'ANIMATEMOTION']);
          const SVG_DANGEROUS_TARGETS = new Set(['href', 'xlink:href', 'src', 'action', 'formaction', 'srcdoc']);
          const isDangerousUri = (raw) => {
            const norm = String(raw || '').replace(/[\\x00-\\x20]+/g, '').toLowerCase();
            return norm.startsWith('javascript:')
              || norm.startsWith('vbscript:')
              || norm.startsWith('data:text/html')
              || norm.startsWith('data:image/svg+xml')
              || norm.startsWith('data:application/xhtml+xml')
              || norm.startsWith('data:text/javascript')
              || norm.startsWith('data:application/javascript');
          };
          for (const el of document.querySelectorAll('*')) {
            const tag = el.tagName.toUpperCase();
            if (FORBIDDEN_TAGS.has(tag)) {
              badTags.push(tag);
            } else if (tag === 'SCRIPT') {
              const src = (el.getAttribute('src') || '').trim();
              const allowedSameOrigin = Boolean(src)
                && !/^\\s*(?:https?:|\\/\\/|javascript:|data:|vbscript:)/i.test(src)
                && !el.textContent.trim();
              if (!allowedSameOrigin) {
                badTags.push(src ? `SCRIPT(src=${src})` : 'SCRIPT(inline)');
              }
            } else if (tag === 'META') {
              const he = (el.getAttribute('http-equiv') || '').trim().toLowerCase();
              if (he === 'refresh') {
                badTags.push('META(http-equiv=refresh)');
              }
            }
            if (SVG_ANIM_TAGS.has(tag)) {
              const targetAttr = (el.getAttribute('attributeName') || '').trim().toLowerCase();
              if (targetAttr.startsWith('on') || SVG_DANGEROUS_TARGETS.has(targetAttr)) {
                badHandlers.push(`${tag}[attributeName=${targetAttr}]`);
              }
              for (const k of ['to', 'from', 'by', 'values']) {
                const rv = el.getAttribute(k) || '';
                if (!rv) continue;
                const segs = k === 'values' ? rv.split(';') : [rv];
                for (const seg of segs) {
                  if (isDangerousUri(seg)) {
                    badUrls.push(`${tag}[${k}=${seg.slice(0, 40)}]`);
                  }
                }
              }
            }
            for (const attr of Array.from(el.attributes || [])) {
              const name = attr.name.toLowerCase();
              const val = attr.value || '';
              if (/^on[a-z]+$/.test(name)) {
                badHandlers.push(`${tag}[${name}]`);
              } else if (name === 'srcdoc') {
                badUrls.push(`${tag}[srcdoc]`);
              } else if (URL_ATTRS.has(name)) {
                if (isDangerousUri(val)) {
                  badUrls.push(`${tag}[${name}=${val.slice(0, 40)}]`);
                }
              } else if (name === 'srcset') {
                for (const cand of val.split(',')) {
                  const u = cand.trim().split(/\\s+/)[0] || '';
                  if (isDangerousUri(u)) {
                    badUrls.push(`${tag}[srcset=${u.slice(0, 40)}]`);
                  }
                }
              }
            }
          }
          return {
            xssFlag: window.__xss ?? null,
            badHandlers,
            badUrls,
            badTags,
          };
        }"""
    )
    assert res["xssFlag"] is None, f"XSS payload executed! window.__xss={res['xssFlag']}"
    assert res["badHandlers"] == [], f"Raw event-handler XSS attributes in DOM: {res['badHandlers']}"
    assert res["badUrls"] == [], f"Dangerous URL/srcdoc XSS attributes in DOM: {res['badUrls']}"
    assert res["badTags"] == [], f"Unauthorized/dangerous tags in DOM: {res['badTags']}"


def make_two_box_bitmap_payload(w: int = 1280, h: int = 720) -> dict[str, Any]:
    """Build a synthetic 1280x720 RGBA bitmap payload with 2 high-contrast boxes for snapLadder()."""
    # Generate compact base64 or fill directly inside page.evaluate to keep IPC fast
    return {
        "w": w,
        "h": h,
        "boxA": {"x": 540, "y": 80, "w": 420, "h": 320},
        "boxB": {"x": 80, "y": 460, "w": 280, "h": 180},
    }


def setup_pointing_with_locked_snap(page: Page, target_box: dict[str, int] | None = None) -> dict[str, int]:
    """Enter pointing mode with a synthetic 1280x720 contrast bitmap and lock #snap onto target_box."""
    tb = target_box or {"x": 540, "y": 80, "w": 420, "h": 320}
    page.evaluate(
        """(tb) => {
          const W = 1280, H = 720;
          const data = new Uint8ClampedArray(W * H * 4);
          // Fill dark slate background
          for (let i = 0; i < data.length; i += 4) {
            data[i] = 24; data[i+1] = 30; data[i+2] = 44; data[i+3] = 255;
          }
          const fillRect = (r, R, G, B) => {
            for (let y = r.y; y < r.y + r.h; y++) {
              for (let x = r.x; x < r.x + r.w; x++) {
                const o = (y * W + x) * 4;
                data[o] = R; data[o+1] = G; data[o+2] = B; data[o+3] = 255;
              }
            }
          };
          fillRect(tb, 240, 244, 250);
          fillRect({ x: 80, y: 460, w: 280, h: 180 }, 220, 230, 245);

          const { S, el } = window.__overlay;
          S.mode = 'pointing';
          S.W = W; S.H = H; S.displayId = 1;
          S.bitmap = { data, width: W, height: H };
          S.phase = 'fixed';
          S.overPanel = false;
          S.box = { ...tb };
          S.target = { ...tb };
          document.body.classList.remove('idle');
          document.body.classList.add('pointing');
          el.snap.classList.add('on');
          el.snap.style.left = (tb.x - 2) + 'px';
          el.snap.style.top = (tb.y - 2) + 'px';
          el.snap.style.width = (tb.w + 4) + 'px';
          el.snap.style.height = (tb.h + 4) + 'px';
          el.ask.hidden = false;
          el.ask.style.left = '20px';
          el.ask.style.top = '60px';
        }""",
        tb,
    )
    return tb
