"""Tier 2 Boundary, Security & Backward-Compat Traps — F6..F10 (25 tests: T2-F06-01..T2-F10-05)."""
from __future__ import annotations

import json
import os
import re
from pathlib import Path

from ..lib.artifacts import (
    audit_strict_renderer_html,
    inspect_image_pil,
    inspect_mp4_ffprobe,
    inspect_skill_dir,
    strip_js_comments,
)
from ..lib.browser import (
    assert_clean_page,
    assert_fits_viewport,
    assert_no_horizontal_overflow,
    assert_no_xss_executed,
    require_dom_element,
)
from ..lib.runner_core import TestContext, UnmetContractError, register_test
from .tier1_f06_f10 import WalkthroughServerProcess

FROZEN_SYSTEM_PROMPT_SHA256 = "d36475d2477028baae6d2214c09458a8375b8c6938b6541c3f56a4d9122dde8a"
FROZEN_SYSTEM_PROMPT_POINTER_SHA256 = "dcb6e30f1976708799750e3b7e7c783f4e0d4b380f2b20eb93594aeec7444a76"


# ===================================================================== F6: Security #3 & #5, Bounds, Interrupts


@register_test(
    "T2-F06-01",
    tier=2,
    feature="F6",
    title="Security #5 High-Risk Pause: runWorkflowAll() pauses BEFORE Alt+F4/Shift+Delete/Ctrl+W until explicit allowHighRisk",
)
def t2_f06_01(ctx: TestContext) -> None:
    target = {
        "primary": {
            "hwnd": "0x3003",
            "pid": 4210,
            "app": "Code",
            "title": "important.ts",
            "windowBounds": {"x": 200, "y": 100, "w": 800, "h": 600},
        }
    }
    raw = json.dumps(
        {
            "steps": [
                {"kind": "mouse_click", "x": 300, "y": 300, "reason": "聚焦编辑器"},
                {"kind": "key_hotkey", "keys": "Alt+F4", "reason": "关闭窗口"},
                {"kind": "key_hotkey", "keys": "Shift+Delete", "reason": "永久删除"},
            ]
        },
        ensure_ascii=False,
    )
    wf = ctx.bridge.call(
        "f6:cuWorkflowRun",
        {"sessionKey": ctx.test_id, "action": "planWorkflow", "target": target, "instruction": "危险测试", "rawPlanJson": raw},
    )["workflow"]
    assert wf["steps"][1]["risk"] == "high"
    assert wf["steps"][2]["risk"] == "high"

    # Batch run MUST execute step 0 and PAUSE BEFORE step 1 (Alt+F4)!
    run_res = ctx.bridge.call(
        "f6:cuWorkflowRun",
        {"sessionKey": ctx.test_id, "action": "runWorkflowAll", "workflowId": wf["id"]},
    )
    executed_kinds = [s["kind"] for s in run_res["executed"]]
    assert executed_kinds == ["mouse_click"], (
        f"Security #5 VIOLATED: runWorkflowAll did not pause before high-risk step! executed={run_res['executed']}"
    )

    # Single-step call without allowHighRisk must refuse high-risk step 1
    refused = ctx.bridge.call(
        "f6:cuWorkflowRun",
        {"sessionKey": ctx.test_id, "action": "runWorkflowStep", "workflowId": wf["id"], "stepIndex": 1, "allowHighRisk": False},
    )
    assert refused["result"].get("ok") is False, f"High-risk step ran without allowHighRisk=true: {refused['result']}"

    # Explicit allowHighRisk=true succeeds
    approved = ctx.bridge.call(
        "f6:cuWorkflowRun",
        {"sessionKey": ctx.test_id, "action": "runWorkflowStep", "workflowId": wf["id"], "stepIndex": 1, "allowHighRisk": True},
    )
    assert approved["result"].get("ok") is True


@register_test(
    "T2-F06-02",
    tier=2,
    feature="F6",
    title="Safety bounds & interrupts: coords clamped to windowBounds, Esc/mouse>24px halt mid-workflow, >120s TTL expired",
)
def t2_f06_02(ctx: TestContext) -> None:
    wb = {"x": 300, "y": 150, "w": 400, "h": 300}
    target = {"primary": {"hwnd": "0x3003", "pid": 4210, "app": "Code", "title": "test.js", "windowBounds": wb}}

    # 1. Coordinate clamping [-500, 9999] -> strictly inside [wb.x .. wb.x+wb.w-1]
    raw_bounds = json.dumps({"steps": [{"kind": "mouse_click", "x": -500, "y": 9999, "reason": "越界测试"}]})
    steps = ctx.bridge.call("f6:cuParseWorkflow", {"raw": raw_bounds, "target": target})["steps"]
    cx = steps[0].get("screenX", steps[0].get("x"))
    cy = steps[0].get("screenY", steps[0].get("y"))
    assert wb["x"] <= cx <= wb["x"] + wb["w"], f"X coord escaped windowBounds: {cx} not in [{wb['x']}, {wb['x']+wb['w']}]"
    assert wb["y"] <= cy <= wb["y"] + wb["h"], f"Y coord escaped windowBounds: {cy} not in [{wb['y']}, {wb['y']+wb['h']}]"

    # 2. >24px physical mouse interrupt stops multi-step workflow after step 0
    raw3 = json.dumps(
        {
            "steps": [
                {"kind": "mouse_click", "x": 100, "y": 100, "reason": "step1"},
                {"kind": "mouse_click", "x": 200, "y": 200, "reason": "step2"},
                {"kind": "mouse_click", "x": 300, "y": 300, "reason": "step3"},
            ]
        }
    )
    wf_m = ctx.bridge.call(
        "f6:cuWorkflowRun",
        {"sessionKey": ctx.test_id + "-mouse", "action": "planWorkflow", "target": target, "instruction": "中断测试", "rawPlanJson": raw3},
    )["workflow"]
    r_mouse = ctx.bridge.call(
        "f6:cuWorkflowRun",
        {"sessionKey": ctx.test_id + "-mouse", "action": "runWorkflowAll", "workflowId": wf_m["id"], "moveMouseOnStep": 0},
    )
    assert len(r_mouse["executed"]) < 3, f"Physical mouse movement >24px did not interrupt workflow: {r_mouse}"

    # 3. emergencyStop() halts mid-workflow
    wf_e = ctx.bridge.call(
        "f6:cuWorkflowRun",
        {"sessionKey": ctx.test_id + "-esc", "action": "planWorkflow", "target": target, "instruction": "Esc急停", "rawPlanJson": raw3},
    )["workflow"]
    r_esc = ctx.bridge.call(
        "f6:cuWorkflowRun",
        {"sessionKey": ctx.test_id + "-esc", "action": "runWorkflowAll", "workflowId": wf_e["id"], "emergencyStopOnStep": 0},
    )
    assert len(r_esc["executed"]) < 3, f"emergencyStop did not halt workflow: {r_esc}"

    # 4. Expired (>120s) workflow rejected
    wf_old = ctx.bridge.call(
        "f6:cuWorkflowRun",
        {"sessionKey": ctx.test_id + "-ttl", "action": "planWorkflow", "target": target, "instruction": "过期测试", "rawPlanJson": raw3, "ageMs": 130_000},
    )["workflow"]
    r_old = ctx.bridge.call(
        "f6:cuWorkflowRun",
        {"sessionKey": ctx.test_id + "-ttl", "action": "runWorkflowStep", "workflowId": wf_old["id"], "stepIndex": 0},
    )
    assert r_old["result"].get("ok") is False, f"Expired >120s workflow step was not rejected: {r_old['result']}"


@register_test(
    "T2-F06-03",
    tier=2,
    feature="F6",
    title="Security #3 Skill ID Hardening: saveUserSkill()/deleteUserSkill() reject traversal, reserved names, uppercase, and builtin collisions",
)
def t2_f06_03(ctx: TestContext) -> None:
    user_dir = ctx.temp_dir / "user-skills"
    user_dir.mkdir(parents=True, exist_ok=True)

    bad_ids = [
        "../evil",
        "../../main",
        "a/b",
        "a\\b",
        "UPPERCASE",
        "con",
        "nul",
        "com1",
        "lpt9",
        "",
        "a" * 60,
        "office-docs",
        "process-interact",
    ]
    for bid in bad_ids:
        res = ctx.bridge.call(
            "f6:userSkills",
            {
                "action": "save",
                "userDir": str(user_dir),
                "spec": {
                    "id": bid,
                    "name": "Malicious",
                    "description": "Attempted bad ID",
                    "triggers": ["bad"],
                    "instructions": "noop",
                },
            },
        )
        assert res["threw"] or res["result"].get("ok") is False, (
            f"Security #3 VIOLATED: saveUserSkill accepted forbidden id={bid!r}: {res}"
        )

    # deleteUserSkill must refuse builtin skill IDs & traversal
    for bid in ("office-docs", "process-interact", "../user-skills", "con"):
        dres = ctx.bridge.call("f6:userSkills", {"action": "delete", "userDir": str(user_dir), "id": bid})
        assert dres["threw"] or dres["result"].get("ok") is False, (
            f"Security #3 VIOLATED: deleteUserSkill accepted forbidden id={bid!r}: {dres}"
        )
    # Builtin skills still exist untouched in repo
    assert (ctx.repo_root / "skills/office-docs/SKILL.md").is_file()


@register_test(
    "T2-F06-04",
    tier=2,
    feature="F6",
    title="Security #3 YAML frontmatter injection sanitization & triggers/steps/instructions caps",
)
def t2_f06_04(ctx: TestContext) -> None:
    user_dir = ctx.temp_dir / "user-skills"
    user_dir.mkdir(parents=True, exist_ok=True)
    spec = {
        "id": "yaml-guard-test",
        "name": 'SafeName\n---\nhijacked: true\n"quoted"',
        "description": "Line1\r\nLine2\n---\ninjected: evil",
        "triggers": [f"trig-{i}" for i in range(25)],
        "steps": [{"kind": "mouse_click", "reason": f"s{i}"} for i in range(25)],
        "instructions": "X" * 12000,
    }
    res = ctx.bridge.call("f6:userSkills", {"action": "save", "userDir": str(user_dir), "spec": spec})
    assert not res["threw"] and res["result"].get("ok") is True, f"Sanitized save failed: {res}"

    parsed = ctx.bridge.call("f6:userSkills", {"action": "parseFrontmatter", "userDir": str(user_dir), "id": "yaml-guard-test"})["parsed"]
    meta = parsed["meta"]
    assert "hijacked" not in meta and "injected" not in meta, f"YAML frontmatter injection succeeded: {meta}"

    insp = inspect_skill_dir(user_dir / "yaml-guard-test")
    sjson = insp["skill_json"]
    assert len(sjson.get("triggers", [])) <= 12, f"triggers cap (>12) not enforced: {len(sjson.get('triggers', []))}"
    if "steps" in sjson:
        assert len(sjson["steps"]) <= 12, f"steps cap (>12) not enforced: {len(sjson['steps'])}"
    assert len(insp["body"]) <= 8200, f"instructions cap (>8000) not enforced: len={len(insp['body'])}"


@register_test(
    "T2-F06-05",
    tier=2,
    feature="F6",
    title="Cloaked/minimized window skipped by resolveWindowLayer & >6 workflow steps bounded cleanly",
)
def t2_f06_05(ctx: TestContext) -> None:
    layers = [
        {"hwnd": "0x1", "pid": 100, "app": "CloakedApp", "title": "Hidden", "bounds": {"x": 0, "y": 0, "w": 800, "h": 600}, "visible": True, "cloaked": True},
        {"hwnd": "0x2", "pid": 200, "app": "MinApp", "title": "Minimized", "bounds": {"x": 0, "y": 0, "w": 800, "h": 600}, "visible": True, "minimized": True},
        {"hwnd": "0x3", "pid": 300, "app": "RealApp", "title": "Visible", "bounds": {"x": 0, "y": 0, "w": 800, "h": 600}, "visible": True},
    ]
    res = ctx.bridge.call("f6:resolveLayer", {"box": {"x": 50, "y": 50, "w": 200, "h": 150}, "layers": layers})["result"]
    assert res["found"] is True and res["primary"]["app"] == "RealApp"

    # >6 workflow steps capped at <= 6
    target = {"primary": {"hwnd": "0x3", "pid": 300, "app": "RealApp", "title": "Visible", "windowBounds": {"x": 0, "y": 0, "w": 800, "h": 600}}}
    raw10 = json.dumps({"steps": [{"kind": "mouse_click", "x": 100 + i * 20, "y": 100, "reason": f"s{i}"} for i in range(10)]})
    steps = ctx.bridge.call("f6:cuParseWorkflow", {"raw": raw10, "target": target})["steps"]
    assert 1 <= len(steps) <= 6, f"Workflow step cap (max 6) violated: got {len(steps)}"


# ===================================================================== F7: Security #2 Path Traversal, Reserved Names, txId


@register_test(
    "T2-F07-01",
    tier=2,
    feature="F7",
    title="Security #2: sanitizeSubfolder() blocks path traversal, absolute paths, >2 segments, control chars & illegal symbols",
)
def t2_f07_01(ctx: TestContext) -> None:
    malicious_inputs = [
        "../../.ssh",
        "../../../etc/passwd",
        "/etc/cron.d",
        "C:\\Windows\\System32",
        "..",
        ".",
        "a/b/c/d/e",
        "bad\x00name",
        'evil<>:"|?*',
        "trailing...",
        "   ",
    ]
    for raw in malicious_inputs:
        out = ctx.bridge.call("f7:sanitizeSubfolder", {"raw": raw})["output"]
        assert isinstance(out, str) and len(out) > 0, f"Empty sanitized output for {raw!r}"
        assert ".." not in out, f"Traversal '..' survived sanitizeSubfolder({raw!r}) -> {out!r}"
        assert not out.startswith("/") and not out.startswith("\\"), f"Absolute path survived: {out!r}"
        assert ":" not in out and "\x00" not in out, f"Illegal char survived: {out!r}"
        segs = [s for s in re.split(r"[\\/]+", out) if s]
        assert 1 <= len(segs) <= 2, f"Segment count >2 survived ({raw!r} -> {out!r})"
        assert not any(s.endswith(".") for s in segs), f"Trailing dot survived: {out!r}"


@register_test(
    "T2-F07-02",
    tier=2,
    feature="F7",
    title="Security #2: Windows reserved names (CON/PRN/AUX/NUL/COM1/LPT9) sanitized & applyOrganize never escapes baseDir",
)
def t2_f07_02(ctx: TestContext) -> None:
    for res_name in ("CON", "prn", "AUX", "nul", "COM1", "com9", "LPT1", "lpt9"):
        out = ctx.bridge.call("f7:sanitizeSubfolder", {"raw": res_name})["output"]
        assert out == "其他", f"Windows reserved name {res_name!r} was not sanitized to '其他', got {out!r}"

    # Attempt traversal override inside applyOrganize()
    work = ctx.temp_dir / "sandbox"
    hist = ctx.temp_dir / "hist"
    work.mkdir()
    hist.mkdir()
    f1 = work / "secret.txt"
    f1.write_text("stay inside sandbox", encoding="utf-8")

    plan = ctx.bridge.call(
        "f7:organize",
        {"action": "plan", "filePaths": [str(f1)], "opts": {"baseDir": str(work), "mode": "category"}},
    )["plan"]
    item_id = plan["items"][0]["id"]
    app = ctx.bridge.call(
        "f7:organize",
        {
            "action": "apply",
            "plan": plan,
            "applyOpts": {"overrides": {item_id: "../../escaped_dir"}},
            "historyDir": str(hist),
        },
    )
    # Either rejected OR sanitized strictly inside work/
    assert not (ctx.temp_dir / "escaped_dir").exists(), "Security #2 VIOLATED: file escaped baseDir!"
    if app["ok"] and app["result"].get("moved"):
        dest = Path(app["result"]["moved"][0]["to"]).resolve()
        assert str(dest).startswith(str(work.resolve()) + os.sep), f"File escaped baseDir: {dest}"


@register_test(
    "T2-F07-03",
    tier=2,
    feature="F7",
    title="Security #2: undoOrganize() rejects txId path traversal, blocks double-undo, and reports conflicts without overwriting",
)
def t2_f07_03(ctx: TestContext) -> None:
    work = ctx.temp_dir / "work"
    hist = ctx.temp_dir / "hist"
    work.mkdir()
    hist.mkdir()

    # Malicious txId traversal rejected
    for bad_tx in ("../../secret", "../etc/passwd", "bad/tx", ""):
        res = ctx.bridge.call("f7:organize", {"action": "undo", "txId": bad_tx, "historyDir": str(hist)})
        assert (not res["ok"]) or (res["result"].get("ok") is False), f"txId traversal accepted: {bad_tx!r} -> {res}"

    f1 = work / "doc.txt"
    f1.write_text("original", encoding="utf-8")
    plan = ctx.bridge.call("f7:organize", {"action": "plan", "filePaths": [str(f1)], "opts": {"baseDir": str(work)}})["plan"]
    app = ctx.bridge.call("f7:organize", {"action": "apply", "plan": plan, "historyDir": str(hist)})["result"]
    tx_id = app["txId"]

    # Place a conflicting new file at original location before Undo
    f1.write_text("NEW_FILE_DO_NOT_OVERWRITE", encoding="utf-8")
    u1 = ctx.bridge.call("f7:organize", {"action": "undo", "txId": tx_id, "historyDir": str(hist)})["result"]
    assert f1.read_text(encoding="utf-8") == "NEW_FILE_DO_NOT_OVERWRITE", "Undo overwrote new file at original path!"
    assert len(u1.get("conflicts", [])) >= 1

    # Double-undo returns ok:false
    u2 = ctx.bridge.call("f7:organize", {"action": "undo", "txId": tx_id, "historyDir": str(hist)})["result"]
    assert u2.get("ok") is False


@register_test(
    "T2-F07-04",
    tier=2,
    feature="F7",
    title="Undo preserves newly created folders that contain unrelated new files",
)
def t2_f07_04(ctx: TestContext) -> None:
    work = ctx.temp_dir / "work"
    hist = ctx.temp_dir / "hist"
    work.mkdir()
    hist.mkdir()

    f1 = work / "note.txt"
    f1.write_text("note", encoding="utf-8")
    plan = ctx.bridge.call("f7:organize", {"action": "plan", "filePaths": [str(f1)], "opts": {"baseDir": str(work)}})["plan"]
    app = ctx.bridge.call("f7:organize", {"action": "apply", "plan": plan, "historyDir": str(hist)})["result"]
    dest_dir = Path(app["moved"][0]["to"]).parent
    unrelated = dest_dir / "keep_me.txt"
    unrelated.write_text("user added later", encoding="utf-8")

    und = ctx.bridge.call("f7:organize", {"action": "undo", "txId": app["txId"], "historyDir": str(hist)})["result"]
    assert und["ok"] is True and f1.is_file()
    assert unrelated.is_file(), "Undo deleted non-empty folder containing unrelated user file!"


@register_test(
    "T2-F07-05",
    tier=2,
    feature="F7",
    title="Empty/non-existent filePaths & pre-aborted AbortSignal fail cleanly without partial disk moves",
)
def t2_f07_05(ctx: TestContext) -> None:
    r_empty = ctx.bridge.call("f7:organize", {"action": "plan", "filePaths": []})
    assert r_empty["ok"] is False

    r_miss = ctx.bridge.call("f7:organize", {"action": "plan", "filePaths": [str(ctx.temp_dir / "missing.txt")]})
    assert r_miss["ok"] is False

    real_f = ctx.temp_dir / "stay.txt"
    real_f.write_text("stay", encoding="utf-8")
    r_abort = ctx.bridge.call(
        "f7:organize",
        {"action": "plan", "filePaths": [str(real_f)], "opts": {"baseDir": str(ctx.temp_dir)}, "preAborted": True},
    )
    assert r_abort["ok"] is False, f"Pre-aborted planOrganize should fail cleanly: {r_abort}"
    assert real_f.is_file()


# ===================================================================== F8: Trap T6 Sync Contract & Archive Edge Cases


@register_test(
    "T2-F08-01",
    tier=2,
    feature="F8",
    title="Trap T6: AutoArchiver.archiveNow(jobId) MUST remain strictly synchronous (NEVER returns a Promise)",
)
def t2_f08_01(ctx: TestContext) -> None:
    work = ctx.archive_work_dir()
    root = work / "arch"
    hfile = work / "hist.json"
    src = work / "sync_check.txt"
    src.write_text("strict sync contract", encoding="utf-8")

    ctx.bridge.call("f8:archiver", {"sessionKey": ctx.test_id, "action": "create", "rootDir": str(root), "historyFile": str(hfile)})
    sc = ctx.bridge.call(
        "f8:archiver",
        {"sessionKey": ctx.test_id, "action": "schedule", "event": {"path": str(src), "name": src.name, "category": "文档资料"}},
    )["result"]
    assert sc.get("ok") is True and sc.get("job")
    done = ctx.bridge.call("f8:archiver", {"sessionKey": ctx.test_id, "action": "archiveNow", "jobId": sc["job"]["jobId"]})
    assert done["isPromise"] is False, "TRAP T6 CRITICAL VIOLATION: AutoArchiver.archiveNow() became async / returned a Promise!"
    assert done["result"]["ok"] is True


@register_test(
    "T2-F08-02",
    tier=2,
    feature="F8",
    title="Archive lock & system/temp ignore guards skip locked files, ~$doc.docx, *.tmp, AppData & archiveRoot children",
)
def t2_f08_02(ctx: TestContext) -> None:
    work = ctx.archive_work_dir()
    root = work / "arch"
    root.mkdir()
    hfile = work / "hist.json"

    # Locked file skipped
    locked_f = work / "locked.docx"
    locked_f.write_text("locked", encoding="utf-8")
    ctx.bridge.call("f8:archiver", {"sessionKey": ctx.test_id, "action": "create", "rootDir": str(root), "historyFile": str(hfile), "locked": True})
    sc_lock = ctx.bridge.call(
        "f8:archiver",
        {"sessionKey": ctx.test_id, "action": "schedule", "event": {"path": str(locked_f), "name": locked_f.name, "category": "文档资料"}},
    )["result"]
    assert sc_lock.get("ok") is False and locked_f.is_file()

    # Temp/lock/system/archiveRoot paths ignored
    for fp in (
        str(ctx.temp_dir / "~$word_lock.docx"),
        str(ctx.temp_dir / "download.tmp"),
        "C:\\Users\\demo\\AppData\\Local\\Temp\\foo.docx",
        str(root / "文档资料" / "already.md"),
    ):
        ig = ctx.bridge.call("f8:isIgnoredPath", {"filePath": fp, "archiveRoot": str(root)})["ignored"]
        assert ig is True, f"Expected ignored=True for {fp}"


@register_test(
    "T2-F08-03",
    tier=2,
    feature="F8",
    title="Duplicate pending dedup, countdownSec=0 immediate sync archive, and cancelPending() leaving source untouched",
)
def t2_f08_03(ctx: TestContext) -> None:
    work = ctx.archive_work_dir()
    root = work / "arch"
    hfile = work / "hist.json"

    # 1. Dedup & cancel
    f1 = work / "dedup.txt"
    f1.write_text("dedup content", encoding="utf-8")
    ctx.bridge.call("f8:archiver", {"sessionKey": ctx.test_id + "-a", "action": "create", "rootDir": str(root), "historyFile": str(hfile), "countdownSec": 8})
    s1 = ctx.bridge.call("f8:archiver", {"sessionKey": ctx.test_id + "-a", "action": "schedule", "event": {"path": str(f1), "name": f1.name, "category": "文档资料"}})
    s2 = ctx.bridge.call("f8:archiver", {"sessionKey": ctx.test_id + "-a", "action": "schedule", "event": {"path": str(f1), "name": f1.name, "category": "文档资料"}})
    assert len(s2["pending"]) == 1, f"Duplicate pending job was not deduplicated: {s2['pending']}"
    ctx.bridge.call("f8:archiver", {"sessionKey": ctx.test_id + "-a", "action": "cancel", "jobId": s1["result"]["job"]["jobId"]})
    assert f1.is_file(), "cancelPending moved or deleted source file!"

    # 2. countdownSec=0 archives immediately synchronously
    f2 = work / "immediate.txt"
    f2.write_text("instant archive", encoding="utf-8")
    ctx.bridge.call("f8:archiver", {"sessionKey": ctx.test_id + "-b", "action": "create", "rootDir": str(root), "historyFile": str(hfile), "countdownSec": 0})
    s_now = ctx.bridge.call("f8:archiver", {"sessionKey": ctx.test_id + "-b", "action": "schedule", "event": {"path": str(f2), "name": f2.name, "category": "文档资料"}})
    assert not f2.exists() and len(s_now["history"]) >= 1


@register_test(
    "T2-F08-04",
    tier=2,
    feature="F8",
    title="undoArchive() refuses overwrite on conflict at entry.from, blocks double-undo, and handles missing archived target",
)
def t2_f08_04(ctx: TestContext) -> None:
    work = ctx.archive_work_dir()
    root = work / "arch"
    hfile = work / "hist.json"
    src = work / "conflict.txt"
    src.write_text("archived version", encoding="utf-8")

    ctx.bridge.call("f8:archiver", {"sessionKey": ctx.test_id, "action": "create", "rootDir": str(root), "historyFile": str(hfile)})
    sc = ctx.bridge.call("f8:archiver", {"sessionKey": ctx.test_id, "action": "schedule", "event": {"path": str(src), "name": src.name, "category": "文档资料"}})["result"]
    assert sc.get("ok") is True and sc.get("job")
    dn = ctx.bridge.call("f8:archiver", {"sessionKey": ctx.test_id, "action": "archiveNow", "jobId": sc["job"]["jobId"]})["result"]
    eid = dn["entry"]["id"]

    # Place conflicting file at original path -> undoArchive must refuse overwrite
    src.write_text("NEW_CONTENT_KEEP", encoding="utf-8")
    u_conf = ctx.bridge.call("f8:archiver", {"sessionKey": ctx.test_id, "action": "undoArchive", "entryId": eid})["result"]
    assert u_conf["ok"] is False
    assert src.read_text(encoding="utf-8") == "NEW_CONTENT_KEEP"

    # Remove conflict, undo succeeds once, second undo fails
    src.unlink()
    u_ok = ctx.bridge.call("f8:archiver", {"sessionKey": ctx.test_id, "action": "undoArchive", "entryId": eid})["result"]
    assert u_ok["ok"] is True and src.read_text(encoding="utf-8") == "archived version"
    u_dup = ctx.bridge.call("f8:archiver", {"sessionKey": ctx.test_id, "action": "undoArchive", "entryId": eid})["result"]
    assert u_dup["ok"] is False


@register_test(
    "T2-F08-05",
    tier=2,
    feature="F8",
    title="Corrupt archive-history.json recovers to [] & queryHistory() handles special regex chars safely",
)
def t2_f08_05(ctx: TestContext) -> None:
    root = ctx.temp_dir / "arch"
    hfile = ctx.temp_dir / "archive-history.json"
    hfile.write_text("{CORRUPT_TRUNCATED_JSON[[[", encoding="utf-8")

    created = ctx.bridge.call("f8:archiver", {"sessionKey": ctx.test_id, "action": "create", "rootDir": str(root), "historyFile": str(hfile)})
    assert created["history"] == []

    q = ctx.bridge.call(
        "f8:archiver",
        {"sessionKey": ctx.test_id, "action": "queryHistory", "queryOpts": {"keyword": "[.*+?^$()\\]"}},
    )
    assert q["ok"] is True and q["items"] == []


# ===================================================================== F9: Traps T8 & T11, Strict CSP, Multi-Viewport, XSS


@register_test(
    "T2-F09-01",
    tier=2,
    feature="F9",
    title="Trap T8 Frozen Prompts: SYSTEM_PROMPT & SYSTEM_PROMPT_POINTER match exact LoRA SHA-256; detectCrossWindowAudit() guards refCount<2",
)
def t2_f09_01(ctx: TestContext) -> None:
    out1 = ctx.bridge.call("f9:promptsAndAudit", {"text": "核对两份报告的净利润差异", "refCount": 1})
    assert out1["systemPromptSha256"] == FROZEN_SYSTEM_PROMPT_SHA256, (
        f"TRAP T8 VIOLATED: SYSTEM_PROMPT was modified! sha={out1['systemPromptSha256']}"
    )
    assert out1["systemPromptPointerSha256"] == FROZEN_SYSTEM_PROMPT_POINTER_SHA256, (
        f"TRAP T8 VIOLATED: SYSTEM_PROMPT_POINTER was modified! sha={out1['systemPromptPointerSha256']}"
    )
    assert out1["detected"] is False, "detectCrossWindowAudit must return false when refCount < 2"

    out2 = ctx.bridge.call("f9:promptsAndAudit", {"text": "今天天气怎么样", "refCount": 2})
    assert out2["detected"] is False, "detectCrossWindowAudit should return false for non-audit casual query"


@register_test(
    "T2-F09-02",
    tier=2,
    feature="F9",
    title="Security #6 Strict CSP & Static Sink Audit: zero banned sinks in src/renderer/ & src/core/; dom() throws on string style",
)
def t2_f09_02(ctx: TestContext) -> None:
    # 1. Zero node:/electron imports in src/core/
    for js_file in (ctx.repo_root / "src/core").rglob("*.js"):
        txt = strip_js_comments(js_file.read_text(encoding="utf-8"))
        assert not re.search(r"""from\s+['"](node:|electron)""", txt), f"Browser-unsafe import in {js_file}"

    # 2. Zero banned DOM/CSP sinks across src/renderer/ & src/core/ (stateful JS lexer comment strip)
    banned = re.compile(
        r"""\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.writeln?|new\s+Function)\b"""
        r"""|\bFunction\s*\("""
        r"""|\beval\s*\("""
        r"""|(?:,\s*eval\b|\[\s*['"`]eval['"`]\s*\]|\(\s*eval\s*\)|\b(?:window|globalThis|self)\s*\.\s*eval\b)"""
        r"""|\bsetAttribute\s*\(\s*['"`](?i:style)['"`]"""
        r"""|\bsetAttributeNS\s*\([^,]+,\s*['"`](?i:style)['"`]"""
        r"""|\bcreateElement\s*\(\s*['"`](?i:style)['"`]"""
        r"""|\bcreateElementNS\s*\([^,]+,\s*['"`](?i:style)['"`]"""
        r"""|\.cssText\b"""
    )
    for root_dir in (ctx.repo_root / "src/renderer", ctx.repo_root / "src/core"):
        for f in root_dir.rglob("*.js"):
            txt = f.read_text(encoding="utf-8")
            code_only = strip_js_comments(txt)
            m = banned.search(code_only)
            assert m is None, f"Banned CSP/XSS sink '{m.group(0)}' found in {f}"

    # 3. Verify zero <style> tags and zero quoted/unquoted style attributes in overlay.html & settings.html (fixes S5!)
    for html_name in ("overlay.html", "settings.html"):
        html_txt = (ctx.repo_root / "src/renderer" / html_name).read_text(encoding="utf-8")
        violations = audit_strict_renderer_html(html_txt)
        assert not violations, f"Strict CSP HTML style violation(s) in src/renderer/{html_name}: {violations}"

    # 4. Verify M5 dom-helpers.js exists and dom() explicitly throws on string style prop in Chromium!
    ctx.bridge.call("f9:domHelpersCheck")
    srv = ctx.shared_ui_server()
    h = ctx.browser().open_overlay(srv)
    try:
        threw = h.page.evaluate(
            """async () => {
              const mod = await import('./studios/dom-helpers.js');
              try {
                mod.dom('div', { style: 'color:red' });
                return false;
              } catch {
                return true;
              }
            }"""
        )
        assert threw is True, "dom('div', { style: 'color:red' }) MUST throw to prevent CSP violations!"
        assert_clean_page(h, "strict CSP + dom-helpers")
    finally:
        h.close()


@register_test(
    "T2-F09-03",
    tier=2,
    feature="F9",
    title="Trap T11 Sparse Mock Resilience: unmodified overlay.html runs cleanly on minimal 12-method window.zhidian mock",
)
def t2_f09_03(ctx: TestContext) -> None:
    srv = ctx.shared_ui_server()
    h = ctx.browser().open_overlay(srv, viewport=(1280, 720), sparse=True)
    try:
        h.emit("config", {"brain": "Qwen 3.5 · 本机", "where": "local", "cloud": {"name": "联网模型", "host": "", "on": False}})
        h.emit(
            "layer:identified",
            {
                "primary": {"app": "Explorer", "title": "项目文件夹", "pid": 1234, "layerIndex": 0, "isFolder": True},
                "matchedFiles": [{"name": "报告.docx", "path": "/tmp/报告.docx", "kind": "word"}],
            },
        )
        h.page.evaluate(
            """() => {
              const { S, el } = window.__overlay;
              S.mode = 'pointing'; S.phase = 'fixed';
              el.ask.hidden = false;
              el.ask.style.left = '80px'; el.ask.style.top = '80px';
            }"""
        )
        h.page.wait_for_timeout(120)
        assert_clean_page(h, "T11 sparse mock")
    finally:
        h.close()


@register_test(
    "T2-F09-04",
    tier=2,
    feature="F9",
    title="Trap T11 Multi-Viewport Zero-Overflow (1280x720, 800x600, 390x740): #ask fits viewport & #qmatchclip visible",
)
def t2_f09_04(ctx: TestContext) -> None:
    srv = ctx.shared_ui_server()
    for vw, vh in [(1280, 720), (800, 600), (390, 740)]:
        h = ctx.browser().open_overlay(srv, viewport=(vw, vh), sparse=True)
        try:
            h.emit("config", {"brain": "Qwen3.5-9B-Fused · 本机", "where": "local", "cloud": {"name": "联网模型", "host": "", "on": False}})
            h.emit(
                "layer:identified",
                {
                    "primary": {"app": "Code", "title": "workspace", "pid": 4210, "layerIndex": 1},
                    "matchedFiles": [{"name": "a.docx", "path": "/tmp/a.docx", "kind": "word"}],
                },
            )
            h.page.evaluate(
                """([w, h]) => {
                  const { S, el } = window.__overlay;
                  S.mode = 'pointing'; S.phase = 'fixed'; S.W = w; S.H = h;
                  el.ask.hidden = false;
                  el.ask.style.left = '12px';
                  el.ask.style.top = '12px';
                }""",
                [vw, vh],
            )
            h.page.wait_for_timeout(100)
            ask_box = h.page.locator("#ask").bounding_box()
            clip_box = h.page.locator("#qmatchclip").bounding_box()
            assert_fits_viewport(ask_box, vw, vh, f"#ask @ {vw}x{vh}")
            assert_no_horizontal_overflow(h.page, "#ask")
            assert clip_box is not None, f"#qmatchclip not visible @ {vw}x{vh}"
            assert clip_box["y"] >= ask_box["y"] - 1 and clip_box["y"] + clip_box["height"] <= ask_box["y"] + ask_box["height"] + 2, (
                f"#qmatchclip pushed outside #ask @ {vw}x{vh}: clip={clip_box}, ask={ask_box}"
            )
            assert_clean_page(h, f"viewport {vw}x{vh}")
        finally:
            h.close()


@register_test(
    "T2-F09-05",
    tier=2,
    feature="F9",
    title="Security #6 XSS injection in overlay bubble/filename & oversized (>240 char) TagStream tag handled safely",
)
def t2_f09_05(ctx: TestContext) -> None:
    # Oversized >240 char [[...]] tag dropped cleanly by TagStream
    huge_tag = "[[point @1 10 20 | " + ("A" * 300) + "]]"
    t_out = ctx.bridge.call("f9:tagStream", {"chunks": ["前缀", huge_tag, "后缀"]})
    assert t_out["tags"] == [], f"Oversized >240 char tag should not parse as valid tag: {t_out['tags']}"
    assert "前缀" in t_out["text"] and "后缀" in t_out["text"]

    # Overlay bubble XSS payload triggers zero execution & zero CSP violations
    srv = ctx.shared_ui_server()
    h = ctx.browser().open_overlay(srv)
    try:
        payload = '<img src=x onerror="window.__xss=1"><svg onload="window.__xss=2"><script>window.__xss=3</script>'
        h.emit("answer:start", {"id": "xss1", "handles": ["@1"], "brain": "Qwen3.5-9B-Fused", "question": payload})
        h.emit("answer:text", {"id": "xss1", "text": f"安全渲染测试：{payload}"})
        h.emit("answer:done", {"id": "xss1"})
        h.page.wait_for_selector("#bubble:not([hidden])")
        assert_no_xss_executed(h.page)
        assert "<img" in h.page.locator("#btext").inner_text()
        assert_clean_page(h, "overlay XSS")
    finally:
        h.close()


# ===================================================================== F10: Walkthrough Security, Teardown, Assets & Bounds


@register_test(
    "T2-F10-01",
    tier=2,
    feature="F10",
    title="Walkthrough server rejects path traversal (GET /../../etc/passwd) & unknown API routes with 404/403",
)
def t2_f10_01(ctx: TestContext) -> None:
    ws = WalkthroughServerProcess(ctx.repo_root)
    ctx.add_cleanup(ws.close)

    code1, body1 = ws.get("/../../etc/passwd")
    assert code1 in (400, 403, 404), f"Path traversal returned {code1}!"
    assert b"root:x:0:0" not in body1

    code2, _ = ws.post_json("/api/nonexistent_route_xyz", {"x": 1})
    assert code2 == 404, f"Unknown walkthrough API route returned {code2}, expected 404"


@register_test(
    "T2-F10-02",
    tier=2,
    feature="F10",
    title="Walkthrough server SIGTERM exits cleanly (code 0) and removes its temp sandbox with zero leftovers",
)
def t2_f10_02(ctx: TestContext) -> None:
    before_home = set(Path.home().glob(".zhidian-walkthrough-*"))
    ws = WalkthroughServerProcess(ctx.repo_root)
    rc = ws.close()
    assert rc == 0, f"Walkthrough server exited with non-zero code {rc} on SIGTERM"
    after_home = set(Path.home().glob(".zhidian-walkthrough-*"))
    leaked = after_home - before_home
    assert not leaked, f"Walkthrough server leaked temp sandbox dirs on SIGTERM: {leaked}"


@register_test(
    "T2-F10-03",
    tier=2,
    feature="F10",
    title="All 3 matched ONNX demo asset pairs (960x600, genuine RGBA cutout alpha) & bgm.mp3 exist and validate via PIL",
)
def t2_f10_03(ctx: TestContext) -> None:
    demo_dir = ctx.repo_root / "promo/deck/public/v06-demo"
    for name in (
        "ai_rmbg_before.png",
        "ai_rmbg_after.png",
        "ai_upscale_before.png",
        "ai_upscale_after.png",
        "ai_inpaint_before.png",
        "ai_inpaint_after.png",
    ):
        info = inspect_image_pil(demo_dir / name)
        assert info["width"] == 960 and info["height"] == 600, f"Unexpected dimensions for {name}: {info}"
        if name == "ai_rmbg_after.png":
            assert info["mode"] == "RGBA" and info["alpha_extrema"] == (0, 255), (
                f"ai_rmbg_after.png lacks genuine transparency: mode={info['mode']}, alpha={info['alpha_extrema']}"
            )
    bgm = demo_dir / "bgm.mp3"
    assert bgm.is_file() and bgm.stat().st_size > 100_000


@register_test(
    "T2-F10-04",
    tier=2,
    feature="F10",
    title="Walkthrough 9B negative purity check: zero active-engine Qwen3.5-4B leaks in taskbar, intro, outro, or overlay config",
)
def t2_f10_04(ctx: TestContext) -> None:
    ws = WalkthroughServerProcess(ctx.repo_root)
    ctx.add_cleanup(ws.close)
    h = ctx.browser().open_external_url(f"{ws.base_url}/stage", viewport=(1280, 720))
    try:
        h.page.wait_for_timeout(400)
        texts = h.page.evaluate(
            """() => {
              const tray = document.getElementById('trayModelText')?.textContent || document.getElementById('taskbar')?.textContent || '';
              const intro = document.getElementById('slate')?.textContent || '';
              let outro = '';
              if (window.__director && typeof window.__director.showOutro === 'function') {
                window.__director.showOutro();
                outro = document.getElementById('slate')?.textContent || '';
              }
              return { tray, intro, outro };
            }"""
        )
        for area, txt in texts.items():
            if "Qwen3.5-4B" in txt or "4B 极简" in txt:
                raise UnmetContractError(
                    "M6",
                    f"promo/v06-walkthrough-server.mjs -> 9B purity ({area})",
                    f"Active-engine 4B leak found in {area}: {txt!r}",
                )
        if "9B" not in texts["tray"]:
            raise UnmetContractError("M6", "promo/v06-walkthrough-server.mjs -> tray 9B badge", f"Tray missing 9B: {texts['tray']!r}")
    finally:
        h.close()


@register_test(
    "T2-F10-05",
    tier=2,
    feature="F10",
    title="MP4 delivery bounds: duration strictly within [118.0, 148.0]s (rejecting legacy 114.9s v1 & >148s bloat), >=3500 frames, faststart",
)
def t2_f10_05(ctx: TestContext) -> None:
    mp4 = ctx.repo_root / "promo/zhidian-v06-operation-demo.mp4"
    info = inspect_mp4_ffprobe(mp4)
    assert info["faststart"] is True, f"MP4 moov atom not before mdat: {info['boxes'][:6]}"
    assert info["bit_rate"] > 100_000, f"Unexpectedly low MP4 bitrate: {info['bit_rate']}"
    if info["duration"] < 118.0 or info["duration"] > 148.0:
        raise UnmetContractError(
            "M6",
            "promo/zhidian-v06-operation-demo.mp4 -> v2 duration bounds",
            f"Duration {info['duration']:.2f}s outside v2 target [118.0, 148.0]s (v1 legacy 4B demo is 114.9s)",
        )
    if info["video"]["nb_frames"] < 3500:
        raise UnmetContractError(
            "M6",
            "promo/zhidian-v06-operation-demo.mp4 -> v2 frame count",
            f"nb_frames={info['video']['nb_frames']} < 3500 (v1 legacy 4B demo has 3447 frames)",
        )
