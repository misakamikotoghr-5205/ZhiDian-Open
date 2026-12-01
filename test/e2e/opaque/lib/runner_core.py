"""Core runner, test registry, UnmetContractError, and persistent NodeBridge client for opaque-box E2E tests."""
from __future__ import annotations

import atexit
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import traceback
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

REPO_ROOT = Path(__file__).resolve().parents[4]
OPAQUE_ROOT = Path(__file__).resolve().parents[1]
NODE_BRIDGE_SCRIPT = Path(__file__).resolve().parent / "node_bridge.mjs"

ALL_FEATURES = [f"F{i}" for i in range(1, 11)]


class UnmetContractError(AssertionError):
    """Raised whenever a required Wave 1-3 contract file/export/DOM element is not yet implemented.

    Subclasses AssertionError so it is ALWAYS recorded as FAIL — never silently skipped or passed.
    """

    def __init__(self, milestone: str, target: str, detail: str):
        self.milestone = milestone
        self.target = target
        self.detail = detail
        super().__init__(f"[UNMET CONTRACT {milestone}] {target}: {detail}")


@dataclass
class TestCase:
    test_id: str
    tier: int
    feature: str
    title: str
    fn: Callable[["TestContext"], None]
    tags: tuple[str, ...] = ()


class TestRegistry:
    def __init__(self) -> None:
        self._tests: list[TestCase] = []
        self._by_id: dict[str, TestCase] = {}

    def register(
        self,
        test_id: str,
        tier: int,
        feature: str,
        title: str,
        tags: tuple[str, ...] = (),
    ) -> Callable[[Callable[["TestContext"], None]], Callable[["TestContext"], None]]:
        def decorator(fn: Callable[["TestContext"], None]) -> Callable[["TestContext"], None]:
            if test_id in self._by_id:
                raise ValueError(f"Duplicate opaque test ID registered: {test_id}")
            tc = TestCase(test_id=test_id, tier=tier, feature=feature, title=title, fn=fn, tags=tags)
            self._tests.append(tc)
            self._by_id[test_id] = tc
            return fn

        return decorator

    def all(self) -> list[TestCase]:
        return list(self._tests)

    def filter(
        self,
        tier: int | None = None,
        feature: str | None = None,
        test_id: str | None = None,
    ) -> list[TestCase]:
        out = self._tests
        if tier is not None:
            out = [t for t in out if t.tier == tier]
        if feature is not None:
            f_up = feature.upper()
            out = [t for t in out if t.feature.upper() == f_up or f_up in [x.upper() for x in t.tags]]
        if test_id is not None:
            out = [t for t in out if t.test_id == test_id or test_id in t.test_id]
        return out

    def validate_minimums(self) -> dict[str, Any]:
        """Validate strict minimum test counts across all 4 tiers and F1..F10."""
        tier_counts = {1: 0, 2: 0, 3: 0, 4: 0}
        t1_by_f: dict[str, int] = {f: 0 for f in ALL_FEATURES}
        t2_by_f: dict[str, int] = {f: 0 for f in ALL_FEATURES}
        seen: set[str] = set()
        errors: list[str] = []

        for tc in self._tests:
            if tc.test_id in seen:
                errors.append(f"Duplicate test ID: {tc.test_id}")
            seen.add(tc.test_id)
            if tc.tier not in tier_counts:
                errors.append(f"Invalid tier {tc.tier} on {tc.test_id}")
                continue
            tier_counts[tc.tier] += 1
            if tc.tier == 1:
                t1_by_f[tc.feature] = t1_by_f.get(tc.feature, 0) + 1
            elif tc.tier == 2:
                t2_by_f[tc.feature] = t2_by_f.get(tc.feature, 0) + 1

        if tier_counts[1] < 50:
            errors.append(f"Tier 1 count {tier_counts[1]} < 50")
        if tier_counts[2] < 50:
            errors.append(f"Tier 2 count {tier_counts[2]} < 50")
        if tier_counts[3] < 15:
            errors.append(f"Tier 3 count {tier_counts[3]} < 15")
        if tier_counts[4] < 6:
            errors.append(f"Tier 4 count {tier_counts[4]} < 6")
        if len(self._tests) < 121:
            errors.append(f"Total test count {len(self._tests)} < 121")

        for f in ALL_FEATURES:
            if t1_by_f.get(f, 0) < 5:
                errors.append(f"Tier 1 feature {f} count {t1_by_f.get(f, 0)} < 5")
            if t2_by_f.get(f, 0) < 5:
                errors.append(f"Tier 2 feature {f} count {t2_by_f.get(f, 0)} < 5")

        return {
            "ok": len(errors) == 0,
            "total": len(self._tests),
            "tiers": tier_counts,
            "tier1_by_feature": t1_by_f,
            "tier2_by_feature": t2_by_f,
            "errors": errors,
        }


REGISTRY = TestRegistry()


def register_test(
    test_id: str,
    tier: int,
    feature: str,
    title: str,
    tags: tuple[str, ...] = (),
):
    return REGISTRY.register(test_id=test_id, tier=tier, feature=feature, title=title, tags=tags)


# ------------------------------------------------------------------ Persistent NodeBridge Client


class NodeBridge:
    """Persistent pure-Node 22 JSONL stdio client invoking REAL ZhiDian modules."""

    def __init__(self) -> None:
        self._proc: subprocess.Popen[str] | None = None
        self._lock = threading.Lock()
        self._req_id = 0
        self._stderr_lines: list[str] = []
        atexit.register(self.close)

    def _ensure_started(self) -> None:
        if self._proc is not None and self._proc.poll() is None:
            return
        self._stderr_lines.clear()
        self._proc = subprocess.Popen(
            ["node", str(NODE_BRIDGE_SCRIPT)],
            cwd=str(REPO_ROOT),
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            bufsize=1,
        )

        def _drain_stderr(stream: Any) -> None:
            try:
                for line in stream:
                    self._stderr_lines.append(line.rstrip())
            except Exception:
                pass

        t = threading.Thread(target=_drain_stderr, args=(self._proc.stderr,), daemon=True)
        t.start()

    def call(self, cmd: str, payload: dict[str, Any] | None = None, *, raise_unmet: bool = True) -> dict[str, Any]:
        with self._lock:
            self._ensure_started()
            assert self._proc is not None and self._proc.stdin is not None and self._proc.stdout is not None
            self._req_id += 1
            rid = self._req_id
            req_line = json.dumps({"id": rid, "cmd": cmd, "payload": payload or {}}, ensure_ascii=False)
            self._proc.stdin.write(req_line + "\n")
            self._proc.stdin.flush()

            resp_line = self._proc.stdout.readline()
            if not resp_line:
                rc = self._proc.poll()
                tail = "\n".join(self._stderr_lines[-20:])
                raise RuntimeError(f"node_bridge.mjs exited unexpectedly (rc={rc}) during '{cmd}':\n{tail}")

            resp = json.loads(resp_line)
            if not resp.get("ok"):
                if resp.get("unmetContract"):
                    if raise_unmet:
                        raise UnmetContractError(
                            resp.get("milestone", "M?"),
                            f"{resp.get('module', '?')} -> {resp.get('symbol', '?')}",
                            resp.get("error", "Unmet contract"),
                        )
                    return resp
                raise RuntimeError(f"node_bridge '{cmd}' error: {resp.get('error', 'unknown error')}")
            return resp.get("result", {})

    def close(self) -> None:
        proc = self._proc
        self._proc = None
        if proc is None:
            return
        try:
            if proc.stdin:
                proc.stdin.close()
        except Exception:
            pass
        try:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait(timeout=2)
        except Exception:
            pass


# ------------------------------------------------------------------ Shared Suite Runtime & Per-Test Context


class SuiteRuntime:
    """Owns shared persistent NodeBridge and lazy headless BrowserSession across a run."""

    def __init__(self) -> None:
        self.bridge = NodeBridge()
        self._browser_session: Any = None
        self._ui_server: Any = None
        self._ui_scratch: str | None = None

    def get_browser(self) -> Any:
        if self._browser_session is None:
            from .browser import BrowserSession

            self._browser_session = BrowserSession()
        return self._browser_session

    def start_ui_server(self, scratch_dir: str) -> Any:
        from .browser import UiServerProcess

        return UiServerProcess(scratch_dir=scratch_dir)

    def get_shared_ui_server(self) -> Any:
        if self._ui_server is None:
            self._ui_scratch = tempfile.mkdtemp(prefix="zhidian-opaque-uisrv-")
            self._ui_server = self.start_ui_server(self._ui_scratch)
        return self._ui_server

    def close(self) -> None:
        if self._browser_session is not None:
            try:
                self._browser_session.close()
            except Exception:
                pass
            self._browser_session = None
        if self._ui_server is not None:
            try:
                self._ui_server.close()
            except Exception:
                pass
            self._ui_server = None
        if self._ui_scratch and os.environ.get("ZHIDIAN_OPAQUE_KEEP", "0") != "1":
            shutil.rmtree(self._ui_scratch, ignore_errors=True)
            self._ui_scratch = None
        self.bridge.close()


class TestContext:
    """Isolated per-test context with dedicated tempfile.mkdtemp() cleaned up in finally."""

    def __init__(self, test_id: str, runtime: SuiteRuntime) -> None:
        self.test_id = test_id
        self.runtime = runtime
        self.bridge = runtime.bridge
        self.repo_root = REPO_ROOT
        self.temp_dir = Path(tempfile.mkdtemp(prefix=f"zhidian-opaque-{test_id.lower()}-"))
        self._cleanups: list[Callable[[], None]] = []

    def add_cleanup(self, fn: Callable[[], None]) -> None:
        self._cleanups.append(fn)

    def archive_work_dir(self) -> Path:
        """Return an isolated temp dir NOT under /tmp (since AutoArchiver intentionally ignores /tmp)."""
        base = "/dev/shm" if os.path.isdir("/dev/shm") and os.access("/dev/shm", os.W_OK) else str(Path.home())
        d = Path(tempfile.mkdtemp(prefix=f"zhidian-opaque-arch-{self.test_id.lower()}-", dir=base))
        if os.environ.get("ZHIDIAN_OPAQUE_KEEP", "0") != "1":
            self.add_cleanup(lambda p=d: shutil.rmtree(p, ignore_errors=True))
        return d

    def browser(self) -> Any:
        return self.runtime.get_browser()

    def fresh_ui_server(self) -> Any:
        srv_dir = self.temp_dir / "ui-srv"
        srv_dir.mkdir(parents=True, exist_ok=True)
        srv = self.runtime.start_ui_server(str(srv_dir))
        self.add_cleanup(srv.close)
        return srv

    def shared_ui_server(self) -> Any:
        return self.runtime.get_shared_ui_server()

    def cleanup(self) -> None:
        for fn in reversed(self._cleanups):
            try:
                fn()
            except Exception:
                pass
        self._cleanups.clear()
        if os.environ.get("ZHIDIAN_OPAQUE_KEEP", "0") != "1":
            shutil.rmtree(self.temp_dir, ignore_errors=True)


# ------------------------------------------------------------------ Test Execution Engine


@dataclass
class TestResult:
    test_id: str
    tier: int
    feature: str
    title: str
    passed: bool
    duration_ms: int
    error_kind: str = ""
    error_message: str = ""
    milestone: str = ""


@dataclass
class RunReport:
    results: list[TestResult] = field(default_factory=list)
    total_duration_ms: int = 0

    @property
    def passed_count(self) -> int:
        return sum(1 for r in self.results if r.passed)

    @property
    def failed_count(self) -> int:
        return sum(1 for r in self.results if not r.passed)

    @property
    def unmet_count(self) -> int:
        return sum(1 for r in self.results if r.error_kind == "UNMET_CONTRACT")

    def to_dict(self) -> dict[str, Any]:
        by_tier: dict[str, dict[str, int]] = {}
        for r in self.results:
            tk = f"T{r.tier}"
            by_tier.setdefault(tk, {"total": 0, "passed": 0, "failed": 0, "unmet_contract": 0})
            by_tier[tk]["total"] += 1
            if r.passed:
                by_tier[tk]["passed"] += 1
            else:
                by_tier[tk]["failed"] += 1
                if r.error_kind == "UNMET_CONTRACT":
                    by_tier[tk]["unmet_contract"] += 1

        return {
            "summary": {
                "total": len(self.results),
                "passed": self.passed_count,
                "failed": self.failed_count,
                "unmet_contract": self.unmet_count,
                "duration_ms": self.total_duration_ms,
                "by_tier": by_tier,
            },
            "results": [
                {
                    "id": r.test_id,
                    "tier": r.tier,
                    "feature": r.feature,
                    "title": r.title,
                    "status": "PASS" if r.passed else "FAIL",
                    "duration_ms": r.duration_ms,
                    "error_kind": r.error_kind,
                    "milestone": r.milestone,
                    "error": r.error_message,
                }
                for r in self.results
            ],
        }


def execute_tests(
    cases: list[TestCase],
    *,
    fail_fast: bool = False,
    verbose: bool = True,
) -> RunReport:
    report = RunReport()
    runtime = SuiteRuntime()
    t_start = time.monotonic()

    try:
        for tc in cases:
            ctx = TestContext(tc.test_id, runtime)
            t0 = time.monotonic()
            passed = False
            err_kind = ""
            err_msg = ""
            milestone = ""
            try:
                tc.fn(ctx)
                passed = True
            except UnmetContractError as exc:
                err_kind = "UNMET_CONTRACT"
                milestone = exc.milestone
                err_msg = str(exc)
            except AssertionError as exc:
                err_kind = "ASSERTION_FAILED"
                err_msg = str(exc) or traceback.format_exc(limit=4)
            except Exception as exc:
                err_kind = type(exc).__name__
                err_msg = f"{exc}\n{traceback.format_exc(limit=6)}"
            finally:
                ctx.cleanup()

            dur_ms = int((time.monotonic() - t0) * 1000)
            res = TestResult(
                test_id=tc.test_id,
                tier=tc.tier,
                feature=tc.feature,
                title=tc.title,
                passed=passed,
                duration_ms=dur_ms,
                error_kind=err_kind,
                error_message=err_msg,
                milestone=milestone,
            )
            report.results.append(res)

            if verbose:
                status = "PASS" if passed else "FAIL"
                line = f"[{status}] {tc.test_id} (T{tc.tier}/{tc.feature}, {dur_ms}ms) {tc.title}"
                print(line, flush=True)
                if not passed:
                    first_line = err_msg.splitlines()[0] if err_msg else "Unknown error"
                    print(f"       -> {first_line}", flush=True)

            if fail_fast and not passed:
                break
    finally:
        runtime.close()
        report.total_duration_ms = int((time.monotonic() - t_start) * 1000)

    return report
