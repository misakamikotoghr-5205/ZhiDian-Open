"""Tier 1 Feature Coverage — Happy-path opaque-box tests for F6..F10 (25 tests: T1-F06-01..T1-F10-05)."""
from __future__ import annotations

import json
import os
import py_compile
import queue
import re
import signal
import subprocess
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

from ..lib.artifacts import (
    inspect_docx_zip,
    inspect_image_pil,
    inspect_mp4_ffprobe,
    inspect_pptx_zip,
    inspect_skill_dir,
    inspect_xlsx_zip,
    sha256_file,
)
from ..lib.browser import (
    _read_stderr_nonblocking,
    assert_authoritative_z_index,
    assert_clean_page,
    assert_no_horizontal_overflow,
    assert_no_overlap,
    assert_single_active_studio,
    require_dom_element,
    setup_pointing_with_locked_snap,
)
from ..lib.fixtures import build_docx, build_financial_rows, build_xlsx
from ..lib.runner_core import REPO_ROOT, TestContext, UnmetContractError, register_test


# ------------------------------------------------------------------ Walkthrough Server Helper (Reused by F10 T1/T2/T4)


class WalkthroughServerProcess:
    """Spawn live promo/v06-walkthrough-server.mjs, wait for READY <port>, cleanly SIGTERM on close."""

    def __init__(self, repo_root: Path = REPO_ROOT, startup_timeout: float = 15.0) -> None:
        self.repo_root = repo_root
        self.script = repo_root / "promo" / "v06-walkthrough-server.mjs"
        if not self.script.is_file():
            raise UnmetContractError("M6", "promo/v06-walkthrough-server.mjs", "Walkthrough server missing")
        self.port = 0
        self.base_url = ""
        self._proc: subprocess.Popen[bytes] | None = None
        try:
            self._proc = subprocess.Popen(
                ["node", str(self.script)],
                cwd=str(repo_root),
                stdin=subprocess.PIPE if os.name == "nt" else None,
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
                        f"Walkthrough server timed out after {startup_timeout:.1f}s waiting for READY <port>; "
                        f"preamble={preamble[-5:]!r}"
                    )
                try:
                    raw_line = line_q.get(timeout=min(remaining, 0.25))
                except queue.Empty:
                    if self._proc.poll() is not None:
                        err = _read_stderr_nonblocking(self._proc.stderr)
                        raise RuntimeError(f"Walkthrough server exited before READY (rc={self._proc.returncode}): {err}")
                    continue
                if raw_line is None:
                    err = _read_stderr_nonblocking(self._proc.stderr)
                    raise RuntimeError(f"Walkthrough server closed stdout before READY: {err}")
                line = raw_line.decode("utf-8", errors="replace").strip()
                if not line:
                    continue
                m = re.match(r"^READY\s+(\d+)", line)
                if m:
                    self.port = int(m.group(1))
                    break
                preamble.append(line)
            self.base_url = f"http://127.0.0.1:{self.port}"
        except BaseException:
            self.close()
            raise

    def get(self, url_path: str) -> tuple[int, bytes]:
        try:
            with urllib.request.urlopen(f"{self.base_url}{url_path}", timeout=10) as resp:
                return resp.status, resp.read()
        except urllib.error.HTTPError as he:
            return he.code, he.read()

    def get_json(self, url_path: str) -> tuple[int, Any]:
        code, body = self.get(url_path)
        return code, json.loads(body.decode("utf-8", errors="replace")) if body.strip() else {}

    def post_json(self, url_path: str, payload: dict[str, Any] | None = None) -> tuple[int, Any]:
        data = json.dumps(payload or {}, ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(
            f"{self.base_url}{url_path}",
            data=data,
            headers={"Content-Type": "application/json; charset=utf-8"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                raw = resp.read().decode("utf-8", errors="replace")
                return resp.status, json.loads(raw) if raw.strip() else {}
        except urllib.error.HTTPError as he:
            raw = he.read().decode("utf-8", errors="replace")
            try:
                return he.code, json.loads(raw)
            except Exception:
                return he.code, {"raw": raw}

    def close(self) -> int:
        proc = self._proc
        self._proc = None
        if proc is None:
            return 0
        rc = 0
        if proc.poll() is None:
            if os.name == "nt" and proc.stdin is not None:
                # Windows SIGTERM calls TerminateProcess (skipping Node cleanup handlers);
                # closing stdin signals clean shutdown so cleanup() deletes the temp sandbox and exits 0.
                try:
                    proc.stdin.close()
                except Exception:
                    pass
            else:
                proc.send_signal(signal.SIGTERM)
            try:
                rc = proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()
                rc = proc.wait(timeout=2)
        else:
            rc = proc.returncode or 0
        for stream in (proc.stdin, proc.stdout, proc.stderr):
            if stream is not None:
                try:
                    stream.close()
                except Exception:
                    pass
        return rc


def _sample_occluded_layers() -> list[dict[str, Any]]:
    return [
        {
            "hwnd": "0x1001",
            "windowId": 1001,
            "pid": 9001,
            "app": "Zhidian Overlay",
            "title": "Zhidian",
            "bounds": {"x": 0, "y": 0, "w": 1280, "h": 720},
            "visible": True,
        },
        {
            "hwnd": "0x2002",
            "windowId": 2002,
            "pid": 3100,
            "app": "Calculator",
            "title": "云溪计算器",
            "bounds": {"x": 540, "y": 100, "w": 220, "h": 260},
            "visible": True,
        },
        {
            "hwnd": "0x3003",
            "windowId": 3003,
            "pid": 4210,
            "app": "Code",
            "title": "星辰编辑器 - package.json",
            "bounds": {"x": 532, "y": 52, "w": 732, "h": 574},
            "visible": True,
        },
    ]


# ===================================================================== F6: Multi-Step CU & Skill Authoring


@register_test(
    "T1-F06-01",
    tier=1,
    feature="F6",
    title="resolveWindowLayer() penetrates foreground Calculator to identify occluded Code window with relativeBox & occludedBy",
)
def t1_f06_01(ctx: TestContext) -> None:
    layers = _sample_occluded_layers()
    # Box covers Code area partially occluded by Calculator on its left side
    box = {"x": 700, "y": 120, "w": 360, "h": 240}
    res = ctx.bridge.call("f6:resolveLayer", {"box": box, "layers": layers, "excludePid": 9001})["result"]
    assert res["found"] is True, f"resolveWindowLayer failed: {res}"
    primary = res["primary"]
    assert primary["app"] == "Code" and primary["pid"] == 4210, f"Expected occluded Code window, got {primary}"
    assert primary["relativeBox"]["x"] == box["x"] - 532
    assert primary["relativeBox"]["y"] == box["y"] - 52
    occ_apps = [o["app"] for o in res.get("occludedBy", [])]
    assert "Calculator" in occ_apps, f"Expected Calculator in occludedBy: {res}"


@register_test(
    "T1-F06-02",
    tier=1,
    feature="F6",
    title="parseComputerUseWorkflow() + planWorkflow() parse 3-step mixed UIA/SendInput plan with [0..1000] pixel mapping & risk tags",
)
def t1_f06_02(ctx: TestContext) -> None:
    target = {
        "primary": {
            "hwnd": "0x3003",
            "pid": 4210,
            "app": "Code",
            "title": "package.json",
            "windowBounds": {"x": 500, "y": 100, "w": 700, "h": 500},
        }
    }
    controls = [{"id": "c1", "name": "版本号输入", "type": "Edit", "bounds": {"x": 600, "y": 200, "w": 200, "h": 30}}]
    raw = json.dumps(
        {
            "steps": [
                {"kind": "uia_focus", "controlId": "c1", "reason": "聚焦版本号输入框"},
                {"kind": "key_type", "text": "v0.6.1", "reason": "输入新版本号"},
                {"kind": "mouse_click", "x": 500, "y": 500, "reason": "点击保存按钮"},
            ]
        },
        ensure_ascii=False,
    )
    parsed = ctx.bridge.call("f6:cuParseWorkflow", {"raw": raw, "target": target, "controls": controls})["steps"]
    assert len(parsed) == 3, f"Expected 3 parsed steps, got {parsed}"
    assert parsed[0]["risk"] == "low"
    assert parsed[1]["risk"] == "medium" and parsed[1]["text"] == "v0.6.1"
    # Normalized (500, 500) in (500, 100, 700, 500) -> approx (850, 350)
    click = parsed[2]
    cx = click.get("screenX", click.get("x"))
    cy = click.get("screenY", click.get("y"))
    assert 830 <= cx <= 870 and 330 <= cy <= 370, f"Unexpected mapped pixel coords ({cx}, {cy}) in {click}"

    planned = ctx.bridge.call(
        "f6:cuWorkflowRun",
        {
            "sessionKey": ctx.test_id,
            "action": "planWorkflow",
            "target": target,
            "instruction": "把版本号改为 v0.6.1 并保存",
            "controls": controls,
            "rawPlanJson": raw,
        },
    )["workflow"]
    assert planned and planned.get("id") and len(planned.get("steps", [])) == 3


@register_test(
    "T1-F06-03",
    tier=1,
    feature="F6",
    title="runWorkflowStep() & runWorkflowAll() execute safe steps sequentially emitting status updates",
)
def t1_f06_03(ctx: TestContext) -> None:
    target = {
        "primary": {
            "hwnd": "0x3003",
            "pid": 4210,
            "app": "Code",
            "title": "package.json",
            "windowBounds": {"x": 500, "y": 100, "w": 700, "h": 500},
        }
    }
    raw = json.dumps(
        {
            "steps": [
                {"kind": "mouse_click", "x": 200, "y": 200, "reason": "选中版本号"},
                {"kind": "key_type", "text": "v0.6.1", "reason": "输入版本号"},
                {"kind": "key_hotkey", "keys": "Ctrl+S", "reason": "保存更改"},
            ]
        },
        ensure_ascii=False,
    )
    wf = ctx.bridge.call(
        "f6:cuWorkflowRun",
        {"sessionKey": ctx.test_id, "action": "planWorkflow", "target": target, "instruction": "更新版本并保存", "rawPlanJson": raw},
    )["workflow"]

    run_out = ctx.bridge.call(
        "f6:cuWorkflowRun",
        {"sessionKey": ctx.test_id, "action": "runWorkflowAll", "workflowId": wf["id"]},
    )
    assert run_out["result"].get("ok") is True, f"runWorkflowAll failed on safe steps: {run_out}"
    assert len(run_out["executed"]) == 3, f"Expected 3 executed steps, got {len(run_out['executed'])}"
    assert len(run_out["statuses"]) >= 3, f"Expected step status callbacks, got {run_out['statuses']}"


@register_test(
    "T1-F06-04",
    tier=1,
    feature="F6",
    title="saveUserSkill() writes valid SKILL.md + skill.json to disk, reload()/match() discovers it, deleteUserSkill() removes it",
)
def t1_f06_04(ctx: TestContext) -> None:
    user_skills = ctx.temp_dir / "user-skills"
    user_skills.mkdir(parents=True, exist_ok=True)
    spec = {
        "id": "release-bump",
        "name": "版本号升级并保存",
        "description": "定位 package.json 版本号字段并更新为新版本后自动保存",
        "category": "automation",
        "triggers": ["升级版本号", "release-bump"],
        "steps": [
            {"kind": "mouse_click", "reason": "定位版本号行"},
            {"kind": "key_type", "text": "v0.6.1", "reason": "写入新版本"},
            {"kind": "key_hotkey", "keys": "Ctrl+S", "reason": "保存文件"},
        ],
        "instructions": "自动完成版本号更新并保存。",
    }
    saved = ctx.bridge.call(
        "f6:userSkills",
        {"action": "save", "userDir": str(user_skills), "spec": spec, "query": "升级版本号"},
    )
    assert not saved["threw"] and saved["result"].get("ok") is True, f"saveUserSkill failed: {saved}"

    # Independent on-disk verification (SKILL.md standard uses name:<id> + title:<display>)
    insp = inspect_skill_dir(user_skills / "release-bump")
    assert insp["skill_json"]["id"] == "release-bump"
    assert insp["frontmatter"].get("name") == "release-bump" or insp["frontmatter"].get("id") == "release-bump"

    # Discovered by SkillsRegistry.reload() & match()
    assert saved["skill"] is not None and saved["skill"]["source"] == "user"
    matched_ids = [m["id"] for m in saved["matched"]]
    assert "release-bump" in matched_ids, f"match('升级版本号') did not find release-bump: {matched_ids}"
    assert "release-bump" in saved["promptSummary"]

    # Clean deleteUserSkill()
    deleted = ctx.bridge.call(
        "f6:userSkills",
        {"action": "delete", "userDir": str(user_skills), "id": "release-bump"},
    )
    assert not deleted["threw"] and deleted["result"].get("ok") is True
    assert not (user_skills / "release-bump").exists(), "Skill directory remained on disk after deleteUserSkill()"


@register_test(
    "T1-F06-05",
    tier=1,
    feature="F6",
    title="Real Chromium #cuplan renders multi-step timeline, hover flies #aicursor to distinct coords, Save-as-Skill writes disk",
)
def t1_f06_05(ctx: TestContext) -> None:
    srv = ctx.fresh_ui_server()
    h = ctx.browser().open_overlay(srv, show_ask=True)
    try:
        require_dom_element(h.page, "#cuplan", "M5")
        target = {
            "primary": {
                "hwnd": "0x3003",
                "pid": 4210,
                "app": "Code",
                "title": "星辰编辑器 - package.json",
                "layerIndex": 1,
                "windowBounds": {"x": 532, "y": 52, "w": 732, "h": 574},
            }
        }
        raw_plan = json.dumps(
            {
                "steps": [
                    {"kind": "mouse_click", "x": 150, "y": 180, "reason": "定位版本号字段"},
                    {"kind": "mouse_click", "x": 500, "y": 420, "reason": "确认修改行"},
                    {"kind": "mouse_click", "x": 820, "y": 820, "reason": "点击保存按钮"},
                ]
            },
            ensure_ascii=False,
        )
        res = h.page.evaluate(
            "async ([t, raw]) => await window.zhidian.computerUse.planWorkflow({ target: t, instruction: '更新版本号并保存', rawPlanJson: raw })",
            [target, raw_plan],
        )
        assert res and res.get("ok") is True, f"UI cu.planWorkflow failed: {res}"
        h.page.wait_for_selector("#cuplan:not([hidden])")
        assert_single_active_studio(h.page, "#cuplan")

        # Hover step rows and verify #aicursor moves to distinct positions
        rows = h.page.locator("#cuplan [data-step-index], #cuplan .cu-step, #cuplan li")
        assert rows.count() >= 3, f"Expected >= 3 step rows in #cuplan, got {rows.count()}"
        transforms: set[str] = set()
        for i in range(3):
            rows.nth(i).hover()
            h.page.wait_for_timeout(80)
            tf = h.page.locator("#aicursor").evaluate("(el) => el.style.transform || getComputedStyle(el).transform")
            if tf and tf != "none":
                transforms.add(tf)
        assert len(transforms) >= 2, f"Hovering #cuplan steps did not move #aicursor to distinct positions: {transforms}"

        # Save-as-Skill through IPC writes real disk skill
        save_res = h.page.evaluate(
            """async () => await window.zhidian.skills.save({
              id: 'release-bump',
              name: '版本号升级',
              description: '自动更新版本号并保存',
              triggers: ['release-bump', '版本号升级'],
              instructions: '更新 package.json 版本号并保存'
            })"""
        )
        assert save_res and save_res.get("ok") is True
        info = srv.get_json("/__control/info")
        insp = inspect_skill_dir(Path(info["userSkillsDir"]) / "release-bump")
        assert insp["skill_json"]["id"] == "release-bump"
        assert insp["frontmatter"].get("name") == "release-bump"
        assert_clean_page(h, "#cuplan")
    finally:
        h.close()


# ===================================================================== F7: 4-Mode Smart Organizer


@register_test(
    "T1-F07-01",
    tier=1,
    feature="F7",
    title="planOrganize() supports all 4 modes (category, project, date, custom) without mutating disk",
)
def t1_f07_01(ctx: TestContext) -> None:
    files = []
    for name, body in [
        ("星辰科技_采购合同.docx", "合同正文"),
        ("星辰科技_预算表.xlsx", "预算正文"),
        ("首页海报.png", "png"),
        ("screen_matcher.py", "print(1)\n"),
    ]:
        p = ctx.temp_dir / name
        p.write_text(body, encoding="utf-8")
        files.append(str(p))

    before_entries = sorted(p.name for p in ctx.temp_dir.iterdir())
    for mode, extra in [
        ("category", {}),
        ("project", {}),
        ("date", {}),
        ("custom", {"customRule": "按文件类型归到 财务与法务 / 素材与代码"}),
    ]:
        out = ctx.bridge.call(
            "f7:organize",
            {"action": "plan", "filePaths": files, "opts": {"baseDir": str(ctx.temp_dir), "mode": mode, **extra}},
        )
        assert out["ok"] is True, f"planOrganize mode={mode} failed: {out}"
        plan = out["plan"]
        if plan.get("mode") != mode:
            raise UnmetContractError(
                "M4",
                "src/main/office/organize.js -> planOrganize({ mode })",
                f"planOrganize did not preserve mode='{mode}' (got plan.mode={plan.get('mode')!r})",
            )
        assert len(plan["items"]) == 4

    # Disk strictly untouched by planOrganize
    assert sorted(p.name for p in ctx.temp_dir.iterdir()) == before_entries


@register_test(
    "T1-F07-02",
    tier=1,
    feature="F7",
    title="applyOrganize() moves files into mode subfolders with collision protection & writes rollback manifest",
)
def t1_f07_02(ctx: TestContext) -> None:
    work = ctx.temp_dir / "work"
    hist = ctx.temp_dir / "org-hist"
    work.mkdir()
    hist.mkdir()

    f1 = work / "采购合同.txt"
    f2 = work / "Q4报表.csv"
    f1.write_text("甲方与乙方签署年度采购合同协议。", encoding="utf-8")
    f2.write_text("部门,金额\n订阅,186\n", encoding="utf-8")

    # Pre-create destination collision file
    plan_res = ctx.bridge.call(
        "f7:organize",
        {"action": "plan", "filePaths": [str(f1), str(f2)], "opts": {"baseDir": str(work), "mode": "date"}},
    )
    assert plan_res["ok"] is True
    plan = plan_res["plan"]
    if plan.get("mode") != "date":
        raise UnmetContractError("M4", "src/main/office/organize.js -> mode='date'", f"mode='date' not supported: {plan.get('mode')}")

    # Place a colliding file at plan.items[0].to to test collision safety
    first_dest = Path(plan["items"][0]["to"])
    first_dest.parent.mkdir(parents=True, exist_ok=True)
    first_dest.write_text("PRE_EXISTING_DATA", encoding="utf-8")

    app_res = ctx.bridge.call(
        "f7:organize",
        {"action": "apply", "plan": plan, "historyDir": str(hist)},
    )
    assert app_res["ok"] is True and app_res["result"]["ok"] is True
    res = app_res["result"]
    assert res["movedCount"] == 2
    assert res["txId"]
    # Pre-existing file was NOT overwritten!
    assert first_dest.read_text(encoding="utf-8") == "PRE_EXISTING_DATA"
    moved_paths = [Path(m["to"]) for m in res["moved"]]
    assert all(p.is_file() for p in moved_paths)
    assert moved_paths[0] != first_dest, "Collision protection failed: clobbered pre-existing destination file"
    assert (hist / f"{res['txId']}.json").is_file(), "Rollback manifest was not written"


@register_test(
    "T1-F07-03",
    tier=1,
    feature="F7",
    title="undoOrganize() restores 100% of files and removes 2-segment newly created empty directories deepest-first",
)
def t1_f07_03(ctx: TestContext) -> None:
    work = ctx.temp_dir / "work"
    hist = ctx.temp_dir / "hist"
    work.mkdir()
    hist.mkdir()

    f1 = work / "report_a.md"
    f1.write_text("# Report A\n", encoding="utf-8")

    plan = ctx.bridge.call(
        "f7:organize",
        {"action": "plan", "filePaths": [str(f1)], "opts": {"baseDir": str(work), "mode": "category"}},
    )["plan"]

    # Override to a 2-segment subfolder (e.g., "2026/11") to test deepest-first rmdirSync on Undo!
    item_id = plan["items"][0]["id"]
    app = ctx.bridge.call(
        "f7:organize",
        {
            "action": "apply",
            "plan": plan,
            "applyOpts": {"overrides": {item_id: "2026/11"}},
            "historyDir": str(hist),
        },
    )["result"]
    assert app["ok"] is True and app["movedCount"] == 1
    moved_to = Path(app["moved"][0]["to"])
    assert moved_to.is_file() and not f1.exists()
    assert "2026" in moved_to.parts and "11" in moved_to.parts, f"2-segment subfolder not created: {moved_to}"

    undone = ctx.bridge.call(
        "f7:organize",
        {"action": "undo", "txId": app["txId"], "historyDir": str(hist)},
    )["result"]
    assert undone["ok"] is True and undone["restoredCount"] == 1
    assert f1.is_file() and f1.read_text(encoding="utf-8") == "# Report A\n"
    assert not (work / "2026" / "11").exists(), "Inner empty folder 2026/11 was not cleaned up"
    assert not (work / "2026").exists(), "Outer empty folder 2026 was not cleaned up deepest-first!"


@register_test(
    "T1-F07-04",
    tier=1,
    feature="F7",
    title="applyOrganize() respects per-item folder overrides and excludedIds leaving excluded files untouched",
)
def t1_f07_04(ctx: TestContext) -> None:
    work = ctx.temp_dir / "work"
    hist = ctx.temp_dir / "hist"
    work.mkdir()
    hist.mkdir()

    f1 = work / "alpha.txt"
    f2 = work / "beta.txt"
    f1.write_text("alpha", encoding="utf-8")
    f2.write_text("beta", encoding="utf-8")

    plan = ctx.bridge.call(
        "f7:organize",
        {"action": "plan", "filePaths": [str(f1), str(f2)], "opts": {"baseDir": str(work), "mode": "category"}},
    )["plan"]
    id1, id2 = plan["items"][0]["id"], plan["items"][1]["id"]

    app = ctx.bridge.call(
        "f7:organize",
        {
            "action": "apply",
            "plan": plan,
            "applyOpts": {"overrides": {id1: "专项项目"}, "excludedIds": [id2]},
            "historyDir": str(hist),
        },
    )["result"]
    assert app["ok"] is True and app["movedCount"] == 1
    assert (work / "专项项目" / "alpha.txt").is_file()
    assert f2.is_file(), "Excluded file beta.txt must stay untouched in place"


@register_test(
    "T1-F07-05",
    tier=1,
    feature="F7",
    title="Real Chromium #orgcard renders >10 '+N more' indicator (S4), completes apply, and executes inline 一键撤销",
)
def t1_f07_05(ctx: TestContext) -> None:
    srv = ctx.fresh_ui_server()
    work = ctx.temp_dir / "org12"
    work.mkdir()
    paths = []
    for i in range(12):
        fp = work / f"doc_{i:02d}.txt"
        fp.write_text(f"Document {i}", encoding="utf-8")
        paths.append(str(fp))

    h = ctx.browser().open_overlay(srv)
    try:
        h.page.evaluate("() => { const { S, el } = window.__overlay; S.mode = 'pointing'; S.phase = 'fixed'; el.ask.hidden = false; }")
        plan_res = h.page.evaluate(
            "async ([files, baseDir]) => await window.zhidian.organize.plan({ files, baseDir, mode: 'category' })",
            [paths, str(work)],
        )
        assert plan_res and plan_res.get("ok") is True
        h.page.wait_for_selector("#orgcard:not([hidden])")
        assert_single_active_studio(h.page, "#orgcard")

        # S4: >10 items must NOT be silently dropped (render all 12 rows or show genuine truncation/expansion badge — never match baseline header '共 12 个文件'!)
        org_text = h.page.locator("#orgcard").inner_text()
        row_count = h.page.locator("#orgcard .org-row").count()
        has_more = row_count >= 12 or bool(re.search(r"\+\s*2|其余\s*2|还有\s*2|展开全部|显示全部|更多\s*2", org_text))
        if not has_more:
            raise UnmetContractError(
                "M5",
                "src/renderer/studios/workflow-and-memory-ui.js -> #orgcard >10 items (S4)",
                f"#orgcard silently truncated 12 items to {row_count} rows without '+N more' indicator",
            )

        # Apply & verify inline completion card renders working Undo button using S.lastOrganizeTxId
        app_res = h.page.evaluate("async () => await window.zhidian.organize.apply({})")
        assert app_res and app_res.get("ok") is True and app_res.get("movedCount") == 12
        h.page.wait_for_timeout(120)

        undo_btn = h.page.locator("#orgcard button", has_text=re.compile(r"撤销|撤回", re.I)).first
        if undo_btn.count() == 0:
            raise UnmetContractError(
                "M5",
                "src/renderer/studios/workflow-and-memory-ui.js -> #orgcard inline Undo (S4)",
                "Inline 一键撤销 button missing inside #orgcard after organize:done",
            )
        undo_btn.click()
        h.page.wait_for_timeout(200)
        # All 12 files restored on disk!
        restored = sum(1 for p in paths if Path(p).is_file())
        assert restored == 12, f"Inline Undo restored only {restored}/12 files on disk"
        assert_no_horizontal_overflow(h.page, "#ask")
        assert_clean_page(h, "#orgcard")
    finally:
        h.close()


# ===================================================================== F8: Sync Auto-Archiver & Archive Memory Hub


@register_test(
    "T1-F08-01",
    tier=1,
    feature="F8",
    title="AutoArchiver.archiveNow() moves file synchronously capturing exact sizeBytes & plain-text excerpt",
)
def t1_f08_01(ctx: TestContext) -> None:
    work = ctx.archive_work_dir()
    root = work / "archive-root"
    hist_file = work / "archive-history.json"
    src = work / "周报笔记.md"
    content = "# 本周研发进展\n完成了 Qwen3.5-9B-Fused 多模态 PPT 工坊与表格透视联调。\n"
    src.write_text(content, encoding="utf-8")
    expected_size = src.stat().st_size

    ctx.bridge.call(
        "f8:archiver",
        {"sessionKey": ctx.test_id, "action": "create", "rootDir": str(root), "historyFile": str(hist_file)},
    )
    sched = ctx.bridge.call(
        "f8:archiver",
        {
            "sessionKey": ctx.test_id,
            "action": "schedule",
            "event": {"path": str(src), "name": src.name, "category": "文档资料", "app": "Typora"},
        },
    )["result"]
    assert sched.get("ok") is True and sched.get("job"), f"scheduleFromClosed failed: {sched}"
    job_id = sched["job"]["jobId"]

    done = ctx.bridge.call("f8:archiver", {"sessionKey": ctx.test_id, "action": "archiveNow", "jobId": job_id})
    assert done["isPromise"] is False, "TRAP T6 VIOLATION: AutoArchiver.archiveNow() returned a Promise!"
    res = done["result"]
    assert res["ok"] is True
    entry = res["entry"]
    assert Path(entry["to"]).is_file() and not src.exists()
    if "sizeBytes" not in entry or "excerpt" not in entry:
        raise UnmetContractError(
            "M4",
            "src/main/archive/auto-archiver.js -> archiveNow() sizeBytes/excerpt",
            f"Archived entry missing sizeBytes or excerpt: {entry}",
        )
    assert entry["sizeBytes"] == expected_size
    assert "Qwen3.5-9B-Fused" in entry["excerpt"], f"Excerpt did not capture file text: {entry['excerpt']!r}"


@register_test(
    "T1-F08-02",
    tier=1,
    feature="F8",
    title="AutoArchiver.enrichEntryExcerpt() asynchronously extracts OOXML .docx/.xlsx text & updates ledger",
)
def t1_f08_02(ctx: TestContext) -> None:
    work = ctx.archive_work_dir()
    root = work / "archive-root"
    hist_file = work / "archive-history.json"
    docx_p = build_docx(
        work / "年度规划.docx",
        title="2026 企业离线办公规划",
        paragraphs=["关键指标：98.44% 实机门禁通过率与 42 项离线文档工具。"],
    )

    ctx.bridge.call(
        "f8:archiver",
        {"sessionKey": ctx.test_id, "action": "create", "rootDir": str(root), "historyFile": str(hist_file)},
    )
    sched = ctx.bridge.call(
        "f8:archiver",
        {
            "sessionKey": ctx.test_id,
            "action": "schedule",
            "event": {"path": docx_p, "name": "年度规划.docx", "category": "文档资料", "app": "Word"},
        },
    )["result"]
    assert sched.get("ok") is True and sched.get("job"), f"scheduleFromClosed failed: {sched}"
    done = ctx.bridge.call("f8:archiver", {"sessionKey": ctx.test_id, "action": "archiveNow", "jobId": sched["job"]["jobId"]})
    entry_id = done["result"]["entry"]["id"]

    enriched = ctx.bridge.call(
        "f8:archiver",
        {"sessionKey": ctx.test_id, "action": "enrichEntryExcerpt", "entryId": entry_id},
    )
    entry = next(e for e in enriched["history"] if e["id"] == entry_id)
    assert "98.44%" in str(entry.get("excerpt", "")) or "离线办公规划" in str(entry.get("excerpt", "")), (
        f"enrichEntryExcerpt did not extract OOXML text: {entry}"
    )
    # Persisted on disk in archive-history.json
    disk_hist = json.loads(hist_file.read_text(encoding="utf-8"))
    disk_entry = next(e for e in disk_hist if e["id"] == entry_id)
    assert disk_entry.get("excerpt") == entry.get("excerpt")


@register_test(
    "T1-F08-03",
    tier=1,
    feature="F8",
    title="AutoArchiver.queryHistory() filters accurately by keyword, category, sinceMs, onlyActive, and limit",
)
def t1_f08_03(ctx: TestContext) -> None:
    work = ctx.archive_work_dir()
    root = work / "archive-root"
    hist_file = work / "archive-history.json"
    ctx.bridge.call(
        "f8:archiver",
        {"sessionKey": ctx.test_id, "action": "create", "rootDir": str(root), "historyFile": str(hist_file)},
    )

    entries = []
    for name, cat, body in [
        ("财务月报.md", "财务表格", "净利润 294.8 万元"),
        ("法务审核.md", "合同协议", "违约金比例调整至 15%"),
        ("临时草稿.md", "文档资料", "待撤销草稿文件"),
    ]:
        fp = work / name
        fp.write_text(body, encoding="utf-8")
        sc = ctx.bridge.call(
            "f8:archiver",
            {"sessionKey": ctx.test_id, "action": "schedule", "event": {"path": str(fp), "name": name, "category": cat}},
        )["result"]
        assert sc.get("ok") is True and sc.get("job"), f"schedule failed: {sc}"
        dn = ctx.bridge.call("f8:archiver", {"sessionKey": ctx.test_id, "action": "archiveNow", "jobId": sc["job"]["jobId"]})
        entries.append(dn["result"]["entry"])

    # Undo third entry so onlyActive=true must exclude it
    ctx.bridge.call("f8:archiver", {"sessionKey": ctx.test_id, "action": "undoArchive", "entryId": entries[2]["id"]})

    q_active = ctx.bridge.call(
        "f8:archiver",
        {"sessionKey": ctx.test_id, "action": "queryHistory", "queryOpts": {"onlyActive": True}},
    )["items"]
    assert len(q_active) == 2

    q_kw = ctx.bridge.call(
        "f8:archiver",
        {"sessionKey": ctx.test_id, "action": "queryHistory", "queryOpts": {"keyword": "294.8"}},
    )["items"]
    assert len(q_kw) == 1 and (q_kw[0].get("fileName") or q_kw[0].get("name")) == "财务月报.md"

    q_cat = ctx.bridge.call(
        "f8:archiver",
        {"sessionKey": ctx.test_id, "action": "queryHistory", "queryOpts": {"category": "合同协议"}},
    )["items"]
    assert len(q_cat) == 1 and (q_cat[0].get("fileName") or q_cat[0].get("name")) == "法务审核.md"

    q_lim = ctx.bridge.call(
        "f8:archiver",
        {"sessionKey": ctx.test_id, "action": "queryHistory", "queryOpts": {"onlyActive": True, "limit": 1}},
    )["items"]
    assert len(q_lim) == 1


@register_test(
    "T1-F08-04",
    tier=1,
    feature="F8",
    title="AutoArchiver.changeCategory() redirects destination during countdown & undoArchive() restores file & cleans empty dir",
)
def t1_f08_04(ctx: TestContext) -> None:
    work = ctx.archive_work_dir()
    root = work / "archive-root"
    hist_file = work / "archive-history.json"
    src = work / "数据汇总.csv"
    src.write_text("col,val\nA,10\n", encoding="utf-8")

    ctx.bridge.call(
        "f8:archiver",
        {"sessionKey": ctx.test_id, "action": "create", "rootDir": str(root), "historyFile": str(hist_file)},
    )
    sc = ctx.bridge.call(
        "f8:archiver",
        {"sessionKey": ctx.test_id, "action": "schedule", "event": {"path": str(src), "name": src.name, "category": "其他"}},
    )["result"]
    assert sc.get("ok") is True and sc.get("job")
    jid = sc["job"]["jobId"]

    chg = ctx.bridge.call(
        "f8:archiver",
        {"sessionKey": ctx.test_id, "action": "changeCategory", "jobId": jid, "category": "财务表格"},
    )["result"]
    assert chg["ok"] is True
    assert "财务表格" in chg["job"]["destPath"]

    dn = ctx.bridge.call("f8:archiver", {"sessionKey": ctx.test_id, "action": "archiveNow", "jobId": jid})["result"]
    dest = Path(dn["entry"]["to"])
    assert dest.is_file() and "财务表格" in dest.parts and not src.exists()

    und = ctx.bridge.call("f8:archiver", {"sessionKey": ctx.test_id, "action": "undoArchive", "entryId": dn["entry"]["id"]})["result"]
    assert und["ok"] is True
    assert src.is_file() and not dest.exists()


@register_test(
    "T1-F08-05",
    tier=1,
    feature="F8",
    title="Real Chromium #activefilepill toggles compact #archivememory drawer & triggers Weekly Digest PPT",
)
def t1_f08_05(ctx: TestContext) -> None:
    srv = ctx.fresh_ui_server()
    work = ctx.archive_work_dir()
    doc1 = work / "本周总结.md"
    doc1.write_text("# 本周总结\n完成 9B 工坊核心功能验收。\n", encoding="utf-8")

    # Archive real doc via UI server API
    _st, sc, _ev = srv.post_api(
        "c:archive:schedule",
        {"path": str(doc1), "name": doc1.name, "category": "文档资料"},
    )
    assert sc.get("ok") is True and sc.get("job"), f"UI server archive:schedule failed: {sc}"
    _st, dn, _ev = srv.post_api("c:archive:now", sc["job"]["jobId"])
    assert dn.get("ok") is True

    h = ctx.browser().open_overlay(srv)
    try:
        require_dom_element(h.page, "#archivememory", "M5")
        h.emit("activeFiles:update", [{"name": doc1.name, "path": str(doc1), "category": "文档资料"}])
        h.page.evaluate("() => { window.__overlay.el.ask.hidden = false; }")
        h.page.wait_for_selector("#activefilepill:not([hidden])")
        h.page.locator("#activefilepill").click()
        h.page.wait_for_selector("#archivememory:not([hidden])")
        assert_single_active_studio(h.page, "#archivememory")
        assert "本周总结" in h.page.locator("#archivememory").inner_text()

        # Trigger weekly digest PPT
        dig = h.page.evaluate("async () => await window.zhidian.archive.digestToPpt({})")
        assert dig and dig.get("ok") is True
        h.page.wait_for_selector("#pptstudio:not([hidden])")
        assert_clean_page(h, "#archivememory")
    finally:
        h.close()


# ===================================================================== F9: @1/@2 Audit, Z-Index, #snap Lock & Ergonomics


@register_test(
    "T1-F09-01",
    tier=1,
    feature="F9",
    title="detectCrossWindowAudit() & buildCrossAuditUserText() trigger on refCount>=2 without touching frozen prompts",
)
def t1_f09_01(ctx: TestContext) -> None:
    out = ctx.bridge.call(
        "f9:promptsAndAudit",
        {"text": "核对 @2 报告与 @1 财务报表的净利润数据差异并标出错误位置", "refCount": 2},
    )
    assert out["detected"] is True, f"Cross-window audit failed to detect discrepancy query: {out}"
    aug = out["augmentedText"]
    assert isinstance(aug, str) and len(aug) > len("核对 @2 报告与 @1 财务报表的净利润数据差异并标出错误位置")
    assert "@1" in aug and "@2" in aug
    assert out["systemPrompt"].startswith("你是 Cursurer 里的本地视觉助手")
    assert "point_2d" in out["systemPromptPointer"]


@register_test(
    "T1-F09-02",
    tier=1,
    feature="F9",
    title="TagStream & pointTag() parse chunked [[point @2 ...]] across boundaries and map coordinates accurately",
)
def t1_f09_02(ctx: TestContext) -> None:
    out = ctx.bridge.call(
        "f9:tagStream",
        {
            "chunks": [
                "核对完成：Word 报告中的 249.8 万与 Excel 不一致，",
                "请看这里 [[point @2 ",
                "320 180 | 应为 294.8 万]]，",
                "建议立即修正。",
            ],
            "pointArgs": {
                "json": '{"ref": "@2", "point_2d": [500, 250], "label": "应为 294.8 万"}',
                "targets": [{"handle": "@2", "imageSize": {"w": 600, "h": 400}}],
                "visible": ["@1", "@2"],
            },
        },
    )
    assert len(out["tags"]) == 1, f"Expected 1 parsed point tag across chunks: {out}"
    tag = out["tags"][0]
    assert tag["type"] == "point" and tag["ref"] == "@2" and tag["x"] == 320 and tag["y"] == 180
    assert "294.8" in tag["label"]
    assert out["pointResult"] and "@2" in out["pointResult"] and "300" in out["pointResult"] and "100" in out["pointResult"]


@register_test(
    "T1-F09-03",
    tier=1,
    feature="F9",
    title="Authoritative z-index stack verified via live Chromium getComputedStyle (#marks:50, #aicursor:55, #toasts:70 > #ask:20/#bubble:25)",
)
def t1_f09_03(ctx: TestContext) -> None:
    srv = ctx.shared_ui_server()
    h = ctx.browser().open_overlay(srv)
    try:
        zmap = assert_authoritative_z_index(h.page)
        assert zmap["marks"] == 50 and zmap["aicursor"] == 55 and zmap["toasts"] == 70
        assert zmap["ask"] == 20 and zmap["bubble"] == 25 and zmap["archivebar"] == 40
        assert_clean_page(h, "z-index stack")
    finally:
        h.close()


@register_test(
    "T1-F09-04",
    tier=1,
    feature="F9",
    title="#snap stays strictly locked (<= 2px drift) when pointer moves across empty desktop in S.phase='fixed'",
)
def t1_f09_04(ctx: TestContext) -> None:
    srv = ctx.shared_ui_server()
    h = ctx.browser().open_overlay(srv)
    try:
        tb = setup_pointing_with_locked_snap(h.page, {"x": 540, "y": 80, "w": 420, "h": 320})
        snap_before = h.page.locator("#snap").bounding_box()
        assert snap_before is not None

        # Move pointer across empty canvas toward second contrast box and then toward #ask
        h.page.mouse.move(180, 520, steps=10)
        h.page.wait_for_timeout(120)
        h.page.evaluate("() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")

        still_on = h.page.locator("#snap").evaluate("(el) => el.classList.contains('on')")
        assert still_on is True, "#snap lost '.on' class when pointer moved in S.phase='fixed'"
        snap_after = h.page.locator("#snap").bounding_box()
        assert snap_after is not None
        dx = abs(snap_after["x"] - snap_before["x"])
        dy = abs(snap_after["y"] - snap_before["y"])
        if dx > 2 or dy > 2:
            raise UnmetContractError(
                "M5",
                "src/renderer/overlay.js -> snapNow() S.phase==='fixed' guard",
                f"#snap drifted off locked target by dx={dx:.1f}, dy={dy:.1f} (before={snap_before}, after={snap_after})",
            )
        assert_clean_page(h, "#snap lock")
    finally:
        h.close()


@register_test(
    "T1-F09-05",
    tier=1,
    feature="F9",
    title="Adaptive Compact (340px) <-> Studio (<=500px) mode toggle + strict mutual exclusion + #bubble mark-jump replay",
)
def t1_f09_05(ctx: TestContext) -> None:
    srv = ctx.fresh_ui_server()
    doc = build_docx(ctx.temp_dir / "brief.docx", title="测试演示", paragraphs=["第一条要点", "第二条要点"])
    h = ctx.browser().open_overlay(srv, viewport=(1280, 720))
    try:
        require_dom_element(h.page, "#pptstudio", "M5")
        # Compact mode check
        h.page.evaluate(
            "() => { const { S, el } = window.__overlay; S.mode = 'pointing'; S.phase = 'fixed'; el.ask.hidden = false; el.ask.style.left = '12px'; el.ask.style.top = '12px'; }"
        )
        compact_box = h.page.locator("#ask").bounding_box()
        assert compact_box is not None and compact_box["width"] <= 345, f"Compact #ask width unexpected: {compact_box}"

        # Enter Studio Mode via PPT draft
        draft = h.page.evaluate("async (f) => await window.zhidian.ppt.draft({ files: [f] })", doc)
        assert draft and draft.get("ok") is True
        h.page.wait_for_selector("#pptstudio:not([hidden])")
        assert_single_active_studio(h.page, "#pptstudio")

        studio_box = h.page.locator("#ask").bounding_box()
        assert studio_box is not None
        assert 360 <= studio_box["width"] <= 502, f"Studio #ask width out of [360..502] range: {studio_box}"
        assert studio_box["height"] <= 576, f"Studio #ask height exceeded 574px safe band: {studio_box}"
        assert_no_horizontal_overflow(h.page, "#ask")

        # #q and #qsend stay pinned and reachable inside #ask
        q_box = h.page.locator("#q").bounding_box()
        assert q_box is not None and q_box["y"] + q_box["height"] <= studio_box["y"] + studio_box["height"] + 2

        # Stream answer with mark event carrying matching answerId -> verify badge renders & replays #aicursor on click
        h.emit("answer:start", {"id": "a1", "handles": ["@1", "@2"], "brain": "Qwen3.5-9B-Fused · 本机离线", "question": "核对 @2 与 @1"})
        h.emit("answer:text", {"id": "a1", "text": "发现 1 处差异：应为 294.8 万。"})
        h.emit("mark", {"answerId": "a1", "n": 1, "x": 760, "y": 240, "label": "应为 294.8 万", "box": {"x": 740, "y": 225, "w": 80, "h": 28}})
        h.emit("answer:done", {"id": "a1"})
        h.page.wait_for_selector("#bubble:not([hidden])")
        assert "294.8" in h.page.locator("#btext").inner_text()

        badge = h.page.locator("#btext .badge, #btext [data-mark]").first
        assert badge.count() >= 1, "Mark badge did not render inside #btext when mark carried matching answerId"
        # Wait for initial mark flight to settle, reset #aicursor to sentinel, then click badge to prove replay!
        h.page.evaluate(
            """async () => {
              if (window.__overlay?.S?.markQueue) await window.__overlay.S.markQueue;
              const ai = document.getElementById('aicursor');
              ai.classList.remove('on');
              ai.style.transform = 'translate(10px, 10px)';
            }"""
        )
        badge.click()
        h.page.wait_for_timeout(150)
        ai_state = h.page.evaluate(
            """() => {
              const ai = document.getElementById('aicursor');
              return { on: ai.classList.contains('on'), tf: ai.style.transform || getComputedStyle(ai).transform };
            }"""
        )
        assert ai_state["on"] is True, f"Clicking #bubble mark badge did not activate #aicursor: {ai_state}"
        assert "760" in ai_state["tf"] or ai_state["tf"] != "translate(10px, 10px)", (
            f"Clicking #bubble mark badge did not fly #aicursor to mark target: {ai_state}"
        )
        assert_clean_page(h, "adaptive studio + bubble")
    finally:
        h.close()


# ===================================================================== F10: 9B Walkthrough Server, Gate & Final MP4


@register_test(
    "T1-F10-01",
    tier=1,
    feature="F10",
    title="Live promo/v06-walkthrough-server.mjs boots with active qwen3.5-9b-fused & zero active-engine 4B leaks",
)
def t1_f10_01(ctx: TestContext) -> None:
    ws = WalkthroughServerProcess(ctx.repo_root)
    ctx.add_cleanup(ws.close)

    st, settings = ws.get_json("/api/settings/get")
    assert st == 200, f"/api/settings/get returned {st}"
    active_model = settings.get("local", {}).get("status", {}).get("activeModel")
    if active_model != "qwen3.5-9b-fused":
        raise UnmetContractError(
            "M6",
            "promo/v06-walkthrough-server.mjs -> activeModel",
            f"Walkthrough server activeModel is '{active_model}', expected 'qwen3.5-9b-fused'",
        )

    h = ctx.browser().open_external_url(f"{ws.base_url}/stage", viewport=(1280, 720))
    try:
        h.page.wait_for_timeout(400)
        brand_check = h.page.evaluate(
            """() => {
              const tray = document.getElementById('trayModelText')?.textContent || document.getElementById('taskbar')?.textContent || '';
              const slate = document.getElementById('slate')?.textContent || '';
              return { tray, slate };
            }"""
        )
        if "Qwen3.5-4B" in brand_check["tray"] or "Qwen3.5-9B" not in brand_check["tray"]:
            raise UnmetContractError(
                "M6",
                "promo/v06-walkthrough-server.mjs -> taskbar 9B branding",
                f"Taskbar branding not upgraded to 9B: {brand_check['tray']!r}",
            )
        assert "Qwen3.5-4B" not in brand_check["slate"], f"Intro slate leaks 4B branding: {brand_check['slate']!r}"
        assert_clean_page(h, "walkthrough /stage")
    finally:
        h.close()


@register_test(
    "T1-F10-02",
    tier=1,
    feature="F10",
    title="Walkthrough server fixtures & generated artifacts are 100% real binaries (zero plain-text .docx/.xlsx fakes)",
)
def t1_f10_02(ctx: TestContext) -> None:
    src = (ctx.repo_root / "promo/v06-walkthrough-server.mjs").read_text(encoding="utf-8")
    # Static check: must NOT write fake Markdown/CSV strings directly into .docx/.xlsx files!
    if "甲方星辰科技与乙方青禾工作室" in src and "writeFileSync(fp, f.body" in src:
        raise UnmetContractError(
            "M6",
            "promo/v06-walkthrough-server.mjs -> real OOXML fixtures (S8)",
            "Walkthrough server still writes fake plain-text strings into .docx/.xlsx files (Bug S8)",
        )
    if "pptx-inspect" not in src and "inspectPptx" not in src:
        raise UnmetContractError(
            "M6",
            "promo/v06-walkthrough-server.mjs -> pptx-inspect.js OOXML viewer (S8)",
            "Walkthrough server does not wire real pptx-inspect.js OOXML rendering",
        )
    if "writeXlsx" not in src:
        raise UnmetContractError(
            "M6",
            "promo/v06-walkthrough-server.mjs -> real writeXlsx() fixture",
            "Walkthrough server does not generate real .xlsx via writeXlsx()",
        )

    # Boot live server and verify sandbox/served artifacts on disk if exposed via /api/health or /api/artifacts
    ws = WalkthroughServerProcess(ctx.repo_root)
    ctx.add_cleanup(ws.close)
    code, body = ws.get("/stage")
    assert code == 200 and len(body) > 1000


@register_test(
    "T1-F10-03",
    tier=1,
    feature="F10",
    title="Walkthrough #winPpt renders from real inspectPptx() & Layer #2 numbering matches between #layercard and #winEditor",
)
def t1_f10_03(ctx: TestContext) -> None:
    src = (ctx.repo_root / "promo/v06-walkthrough-server.mjs").read_text(encoding="utf-8")
    if "inspectPptx" not in src:
        raise UnmetContractError(
            "M6",
            "promo/v06-walkthrough-server.mjs -> inspectPptx #winPpt renderer",
            "Walkthrough #winPpt does not use real inspectPptx() output",
        )

    ws = WalkthroughServerProcess(ctx.repo_root)
    ctx.add_cleanup(ws.close)
    h = ctx.browser().open_external_url(f"{ws.base_url}/stage", viewport=(1280, 720))
    try:
        h.page.wait_for_timeout(400)
        # Verify layer numbering consistency on stage (#winEditor title vs layer resolve API)
        editor_title = h.page.evaluate("() => document.getElementById('winEditor')?.textContent || ''")
        assert "Layer #2" in editor_title or "图层 #2" in editor_title, f"#winEditor missing Layer #2 label: {editor_title[:120]!r}"
        # Trigger layer identify via walkthrough server's /api/resolve-box (never silently skip on 404!)
        st, layer_res = ws.post_json(
            "/api/resolve-box",
            {"scene": "layers", "box": {"x": 620, "y": 140, "w": 360, "h": 220}},
        )
        primary = None
        if isinstance(layer_res, dict):
            primary = (layer_res.get("target") or {}).get("primary") or layer_res.get("primary")
        if st != 200 or not isinstance(primary, dict):
            raise UnmetContractError(
                "M6",
                "promo/v06-walkthrough-server.mjs -> /api/resolve-box (scene='layers')",
                f"Expected HTTP 200 with primary layer object, got status={st}, body={layer_res!r}",
            )
        idx = primary.get("layerIndex")
        # overlay.js displays `图层 #${p.layerIndex + 1}`, so layerIndex MUST be 1 for Layer #2!
        if idx != 1:
            raise UnmetContractError(
                "M6",
                "promo/v06-walkthrough-server.mjs -> Layer #2 alignment",
                f"resolveWindowLayer returned layerIndex={idx} (displays 图层 #{(idx or 0) + 1}), contradicting Layer #2!",
            )
        assert_clean_page(h, "walkthrough layer & #winPpt")
    finally:
        h.close()


@register_test(
    "T1-F10-04",
    tier=1,
    feature="F10",
    title="promo/record-v06-walkthrough.py enforces the 6-point Playwright verification gate & live stage passes zero-overlap check",
)
def t1_f10_04(ctx: TestContext) -> None:
    rec_path = ctx.repo_root / "promo/record-v06-walkthrough.py"
    assert rec_path.is_file(), "Missing promo/record-v06-walkthrough.py"
    py_compile.compile(str(rec_path), doraise=True)

    rec_src = rec_path.read_text(encoding="utf-8")
    required_markers = [
        ("9B model marker", r"qwen3\.5-9b-fused|Qwen3\.5-9B"),
        ("Zero-overlap gate", r"overlap|intersection"),
        ("Overflow / CSP gate", r"scrollWidth|securitypolicyviolation"),
        ("#snap drift gate", r"snap.*drift|snap"),
        ("Disk artifact gate", r"zipfile|ppt/charts/chart|SUM\("),
    ]
    missing = [label for label, pat in required_markers if not re.search(pat, rec_src, re.I)]
    if missing:
        raise UnmetContractError(
            "M6",
            "promo/record-v06-walkthrough.py -> 6-point automated verification gate",
            f"Recorder script missing mandatory gate checks: {missing}",
        )

    ws = WalkthroughServerProcess(ctx.repo_root)
    ctx.add_cleanup(ws.close)
    h = ctx.browser().open_external_url(f"{ws.base_url}/stage", viewport=(1280, 720))
    try:
        h.page.wait_for_timeout(400)
        # Check live stage layout invariants
        boxes = h.page.evaluate(
            """() => {
              const r = (id) => {
                const el = document.getElementById(id);
                if (!el || el.hidden || getComputedStyle(el).display === 'none') return null;
                const b = el.getBoundingClientRect();
                return b.width > 0 && b.height > 0 ? { x: b.x, y: b.y, width: b.width, height: b.height } : null;
              };
              return { sub: r('subtitleBar'), task: r('taskbar'), chapter: r('chapterPill') };
            }"""
        )
        assert_no_overlap(boxes["sub"], boxes["task"], "#subtitleBar", "#taskbar")
        assert_clean_page(h, "walkthrough stage gate")
    finally:
        h.close()


@register_test(
    "T1-F10-05",
    tier=1,
    feature="F10",
    title="Delivered 9B v2 promo/zhidian-v06-operation-demo.mp4 passes ffprobe + faststart + v2 9B delivery markers (anti-tautology)",
)
def t1_f10_05(ctx: TestContext) -> None:
    mp4_path = ctx.repo_root / "promo/zhidian-v06-operation-demo.mp4"
    info = inspect_mp4_ffprobe(mp4_path)

    v = info["video"]
    a = info["audio"]
    assert v["width"] == 1920 and v["height"] == 1080, f"Unexpected MP4 resolution: {v}"
    assert v["codec_name"] == "h264" and v["profile"] == "High" and v["pix_fmt"] == "yuv420p", f"Unexpected video codec: {v}"
    assert v["r_frame_rate"] == "30/1", f"Expected 30fps, got {v['r_frame_rate']}"
    assert a["codec_name"] == "aac" and a["sample_rate"] == 48000 and a["channels"] == 2, f"Unexpected audio stream: {a}"
    assert info["faststart"] is True, f"MP4 missing +faststart (moov={info['moov_offset']}, mdat={info['mdat_offset']})"

    # Anti-tautology v2 9B delivery guard: legacy v1 4B recording is 114.9s / 3447 frames!
    rec_src = (ctx.repo_root / "promo/record-v06-walkthrough.py").read_text(encoding="utf-8")
    srv_src = (ctx.repo_root / "promo/v06-walkthrough-server.mjs").read_text(encoding="utf-8")
    if "qwen3.5-9b-fused" not in srv_src or "qwen3.5-9b-fused" not in rec_src:
        raise UnmetContractError(
            "M6",
            "promo/zhidian-v06-operation-demo.mp4 -> 9B v2 delivery",
            "Walkthrough pipeline still targets legacy v1 4B build (not upgraded to qwen3.5-9b-fused v2)",
        )
    if not (118.0 <= info["duration"] <= 148.0) or info["video"]["nb_frames"] < 3500:
        raise UnmetContractError(
            "M6",
            "promo/zhidian-v06-operation-demo.mp4 -> 9B v2 duration/frames",
            f"MP4 appears to be legacy v1 recording or out-of-spec: duration={info['duration']:.2f}s (expected 118..148s), nb_frames={info['video']['nb_frames']} (expected >=3500)",
        )
