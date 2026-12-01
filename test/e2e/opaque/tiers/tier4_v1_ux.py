"""Tier 4 Real-World E2E Scenarios — Stacked Desktop Workflow & Resilient Playground Smoke (T4-UX-01..02)."""
from __future__ import annotations

import json
import os
import re
import socket
import subprocess
import time
from pathlib import Path

from ..lib.browser import (
    assert_authoritative_z_index,
    assert_clean_page,
    assert_fits_viewport,
    assert_no_xss_executed,
    assert_single_active_studio,
)
from ..lib.runner_core import TestContext, register_test


def _wait_raf2(page) -> None:
    page.evaluate("() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")


def _parse_translate_px(tf: str) -> tuple[float, float] | None:
    m = re.search(r"translate\(\s*([+-]?\d+(?:\.\d+)?)px\s*,\s*([+-]?\d+(?:\.\d+)?)px\s*\)", tf or "")
    if m:
        return float(m.group(1)), float(m.group(2))
    m2 = re.search(r"matrix\(\s*[^,]+,\s*[^,]+,\s*[^,]+,\s*[^,]+,\s*([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)\s*\)", tf or "")
    if m2:
        return float(m2.group(1)), float(m2.group(2))
    return None


def _spawn_playground(repo_root: Path, port: int = 0) -> tuple[subprocess.Popen[str], dict]:
    proc = subprocess.Popen(
        ["node", "bin/zhidian-playground.mjs", "--port", str(port), "--no-open", "--json"],
        cwd=str(repo_root),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        bufsize=1,
    )
    assert proc.stdout is not None
    deadline = time.monotonic() + 20.0
    parsed = None
    lines: list[str] = []
    while time.monotonic() < deadline:
        line = proc.stdout.readline()
        if not line:
            if proc.poll() is not None:
                err = proc.stderr.read() if proc.stderr else ""
                raise AssertionError(f"Playground exited early (rc={proc.returncode}): {err} lines={lines}")
            time.sleep(0.05)
            continue
        s = line.strip()
        lines.append(s)
        if s.startswith("{"):
            try:
                obj = json.loads(s)
                if isinstance(obj, dict) and obj.get("ok") and "port" in obj and "url" in obj:
                    parsed = obj
                    break
            except json.JSONDecodeError:
                pass
    if parsed is None:
        proc.kill()
        err = proc.stderr.read() if proc.stderr else ""
        raise AssertionError(f"Playground timed out waiting for JSON readiness: lines={lines} stderr={err}")
    return proc, parsed


@register_test(
    "T4-UX-01",
    tier=4,
    feature="F6",
    tags=("V1", "AH-01", "AH-02", "AH-03", "AH-04", "AH-05", "AH-06"),
    title="Scenario — Full Stacked-Window Desktop Workflow: F8 -> switch to 100%-occluded Layer #2 -> NL plan -> HiDPI cursor -> skip step -> idle high-risk pause -> Esc abort",
)
def t4_ux_01(ctx: TestContext) -> None:
    srv = ctx.fresh_ui_server()
    layer1 = {
        "hwnd": "0xA101",
        "windowId": 10101,
        "pid": 6100,
        "app": "Chrome",
        "title": "设计评审文档 - Chrome",
        "layerIndex": 0,
        "windowBounds": {"x": 1920, "y": 0, "w": 1920, "h": 1080},
        "visibleRatio": 1.0,
        "rawOverlapRatio": 1.0,
        "fullyOccluded": False,
        "files": ["/tmp/chrome-stale-design.pdf"],
        "fileNames": ["chrome-stale-design.pdf"],
        "fileKinds": ["pdf"],
    }
    layer2 = {
        "hwnd": "0xA202",
        "windowId": 10202,
        "pid": 6200,
        "app": "Code",
        "title": "ZhiDian - package.json",
        "layerIndex": 1,
        "windowBounds": {"x": 1920, "y": 0, "w": 1920, "h": 1080},
        "visibleRatio": 0.0,
        "rawOverlapRatio": 1.0,
        "fullyOccluded": True,
        "files": [],
        "fileNames": [],
        "fileKinds": [],
    }
    stacked_target = {
        "id": "tgt-sc-stacked",
        "primary": layer1,
        "layersHit": [layer1],
        "occludedBy": [],
        "overlappingLayers": [layer1, layer2],
        "files": list(layer1["files"]),
        "fileNames": list(layer1["fileNames"]),
        "fileKinds": list(layer1["fileKinds"]),
        "fileSource": "active-doc",
        "displayOriginPx": {"x": 1920, "y": 0},
        "displayScale": 1.5,
    }
    srv.post_json("/__control/state", {"lastLayerTarget": stacked_target})
    h = ctx.browser().open_overlay(srv, show_ask=True)
    try:
        # 1. Fresh F8 pointing resets stale layer card
        h.emit(
            "mode",
            {
                "mode": "pointing",
                "display": {"id": 1, "w": 1280, "h": 720},
                "frame": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
                "bitmap": {"data": [0, 0, 0, 255], "width": 1, "height": 1},
                "cursor": {"x": 200, "y": 200},
            },
        )
        h.page.wait_for_timeout(60)
        assert h.page.locator("#layercard").is_hidden()

        # 2. Identify stacked layers -> switch to 100%-occluded Layer #2 Code
        h.emit("layer:identified", stacked_target)
        h.page.wait_for_selector("#layercard select.layer-switch")
        sel = h.page.locator("#layercard select.layer-switch")
        opt2 = sel.locator("option").nth(1).get_attribute("value")
        assert opt2 is not None
        h.clear_calls()
        sel.select_option(opt2)
        h.page.wait_for_timeout(140)
        assert len(h.calls("c:layer:select")) >= 1
        assert h.page.evaluate("() => window.__overlay.S.layerTarget?.primary?.app") == "Code"
        assert h.page.evaluate("() => window.__overlay.S.layerTarget?.files || []") == []
        # c:config with stale Layer #1 must NOT revert
        h.emit("config", {"lastLayer": stacked_target})
        h.page.wait_for_timeout(80)
        assert h.page.evaluate("() => window.__overlay.S.layerTarget?.primary?.app") == "Code"

        # 3. Type NL desktop action directly into #q & Enter (zero-switch routing -> #cuplan)
        h.clear_calls()
        h.page.locator("#q").fill("把版本号改成 1.0.0 并保存")
        h.page.locator("#q").press("Enter")
        h.page.wait_for_selector("#cuplan:not([hidden])")
        assert_single_active_studio(h.page, "#cuplan")
        assert len(h.calls("c:cu:planWorkflow")) >= 1, "Typing NL prompt on Layer #2 did not auto-route to c:cu:planWorkflow"

        # Now load a HiDPI + high-risk workflow on the same Layer #2 target for step inspection, skip, execute & idle pause
        # Normalized (250, 500) on windowBounds {x:1920,y:0,w:1920,h:1080} -> physical (2400, 540)
        # At displayScale=1.5, displayOriginPx={x:1920,y:0} -> CSS DIP ((2400-1920)/1.5, 540/1.5) = (320, 360)!
        raw_wf = json.dumps(
            {
                "steps": [
                    {"kind": "mouse_click", "x": 250, "y": 500, "reason": "定位 package.json 版本行"},
                    {"kind": "key_type", "text": "1.0.0", "reason": "写入版本号"},
                    {"kind": "key_hotkey", "keys": "Alt+F4", "risk": "high", "reason": "关闭当前窗口"},
                ]
            },
            ensure_ascii=False,
        )
        wf_res = h.page.evaluate(
            "async ([raw]) => await window.zhidian.computerUse.planWorkflow({ target: window.__overlay.S.layerTarget, instruction: '把版本号改成 1.0.0 并关闭窗口', rawPlanJson: raw })",
            [raw_wf],
        )
        assert wf_res and wf_res.get("ok") is True
        h.page.wait_for_selector("#cuplan:not([hidden])")

        plan_text = h.page.locator("#cuplan").inner_text()
        assert "Code" in plan_text and "6200" in plan_text and "package.json" in plan_text
        assert "1.0.0" in h.page.locator('#cuplan [data-step-index="1"]').inner_text()

        # 4. Hover step 0 verifies HiDPI 150% + 1920px offset -> (320, 360)
        h.page.locator('#cuplan [data-step-index="0"]').hover()
        h.page.wait_for_timeout(100)
        tf = h.page.locator("#aicursor").evaluate("(el) => el.style.transform || getComputedStyle(el).transform")
        xy = _parse_translate_px(tf)
        assert xy is not None and abs(xy[0] - 320.0) <= 6.0 and abs(xy[1] - 360.0) <= 6.0, (
            f"HiDPI 150% cursor transform mismatch in scenario: {xy} ({tf!r})"
        )

        # 5. Uncheck step 0 via checkbox -> c:cu:updateWorkflowStep, and execute step 1 -> c:cu:runWorkflowStep
        h.clear_calls()
        h.page.locator('#cuplan [data-step-index="0"] input[type="checkbox"]').uncheck()
        h.page.wait_for_timeout(140)
        assert len(h.calls("c:cu:updateWorkflowStep")) >= 1
        step1_run = h.page.locator('#cuplan [data-step-index="1"] button', has_text=re.compile(r"执行|单步|run", re.I))
        assert step1_run.count() >= 1, "Missing per-step Run button on step 1 in scenario"
        step1_run.first.click()
        h.page.wait_for_timeout(140)
        assert len(h.calls("c:cu:runWorkflowStep")) >= 1, "Per-step Run did not invoke c:cu:runWorkflowStep"

        # 6. Simulate exit to idle -> high-risk pause reopens #cuplan -> Esc aborts cleanly
        h.enter_idle()
        h.page.wait_for_timeout(60)
        h.clear_calls()
        h.emit(
            "cu:stepStatus",
            {
                "workflowId": wf_res["workflow"]["id"],
                "stepIndex": 2,
                "status": "paused_high_risk",
                "step": wf_res["workflow"]["steps"][2],
            },
        )
        h.page.wait_for_selector("#ask:not([hidden])")
        h.page.wait_for_selector("#cuplan:not([hidden])")
        _wait_raf2(h.page)
        assert_fits_viewport(h.page.locator("#ask").bounding_box(), 1280, 720, "T4-UX-01 idle #cuplan")
        assert any(c.get("arg") is True for c in h.calls("c:idleContent"))

        h.page.evaluate("() => { const t = document.getElementById('toasts'); if (t) t.replaceChildren(); }")
        h.clear_calls()
        h.page.keyboard.press("Escape")
        _wait_raf2(h.page)
        assert len(h.calls("c:cu:stop")) >= 1, "Idle Escape did not call c:cu:stop"
        assert h.page.locator("#ask").is_hidden(), "Idle Escape left zombie #ask visible"
        assert any(c.get("arg") is False for c in h.calls("c:idleContent"))

        assert_authoritative_z_index(h.page)
        assert_no_xss_executed(h.page)
        assert_clean_page(h, "T4-UX-01")
    finally:
        h.close()


@register_test(
    "T4-UX-02",
    tier=4,
    feature="F10",
    tags=("V1", "AH-16", "LK-09"),
    title="Scenario — Resilient Playground (npm run demo): canvas-free static guard, --port 0 boot, CU multi-layer + Back recovery, EADDRINUSE fallback & SIGTERM cleanup",
)
def t4_ux_02(ctx: TestContext) -> None:
    # 1. Static guard: neither bin/zhidian-playground.mjs nor test/e2e/studio-e2e-server.mjs hard-imports @napi-rs/canvas at top level
    hard_import_re = re.compile(
        r"""^\s*import\b(?!\s*[(.])(?:[^;'"`]*?\bfrom\s*|\s*)['"]@napi-rs/canvas['"]""",
        re.MULTILINE,
    )
    for rel in ("bin/zhidian-playground.mjs", "test/e2e/studio-e2e-server.mjs"):
        src = (ctx.repo_root / rel).read_text(encoding="utf-8")
        assert not hard_import_re.search(src), (
            f"{rel} still performs a hard top-level static import of optional '@napi-rs/canvas'!"
        )

    # 2. Spawn Playground on ephemeral port --port 0 --no-open --json
    proc1, meta1 = _spawn_playground(ctx.repo_root, port=0)
    scratch1 = Path(meta1["scratchDir"])
    try:
        assert meta1["port"] > 0 and str(meta1["url"]).startswith("http://127.0.0.1:")
        assert scratch1.is_dir(), f"Playground scratchDir does not exist: {scratch1}"

        # 3. Open in headless Chromium -> 0 CSP / page / console errors
        h = ctx.browser().open_external_url(meta1["url"], viewport=(1280, 720))
        try:
            h.page.wait_for_selector('#pgTabs button[data-studio="cu"]')
            h.page.locator('#pgTabs button[data-studio="cu"]').click()
            h.page.wait_for_timeout(600)

            frame = h.page.frame_locator("iframe#pgFrame")
            # Wait for either #cuplan or #layercard inside the embedded overlay iframe
            frame.locator("#ask:not([hidden])").wait_for(timeout=10000)
            if frame.locator("#studioback:not([hidden])").count() > 0 and frame.locator("#studioback").is_visible():
                frame.locator("#studioback").click()
                h.page.wait_for_timeout(200)

            # Verify interactive pointing mode (NOT dead-ended idle) + multi-layer .layer-switch + AI Control toggle
            iframe_el = h.page.locator("iframe#pgFrame").element_handle()
            assert iframe_el is not None
            cframe = iframe_el.content_frame()
            assert cframe is not None
            mode = cframe.evaluate("() => window.__overlay?.S?.mode || ''")
            assert mode == "pointing", f"Playground Back/CU recovery dead-ended in mode={mode!r} (expected 'pointing')"
            assert cframe.locator("#layercard select.layer-switch").count() == 1, (
                "Playground CU tab missing multi-layer .layer-switch demo fixture"
            )
            assert cframe.locator('#layercard [data-direct-cu-toggle="1"]').count() == 1, (
                "Playground CU tab missing purple [data-direct-cu-toggle='1'] demo control"
            )
            assert_clean_page(h, "T4-UX-02 Playground")
        finally:
            h.close()

        # 4. EADDRINUSE fallback: occupy a loopback TCP port and launch Playground targeting that exact port
        blocker = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        blocker.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        blocker.bind(("127.0.0.1", 0))
        blocker.listen(1)
        held_port = blocker.getsockname()[1]
        proc2 = None
        try:
            proc2, meta2 = _spawn_playground(ctx.repo_root, port=held_port)
            assert meta2["port"] != held_port and meta2["port"] > 0, (
                f"Playground did not fall back to a free port on EADDRINUSE (held={held_port}, got={meta2})"
            )
        finally:
            if proc2 is not None:
                proc2.terminate()
                try:
                    proc2.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    proc2.kill()
            blocker.close()
    finally:
        # 5. SIGTERM exits 0 and cleans up scratchDir
        proc1.terminate()
        try:
            rc = proc1.wait(timeout=6)
        except subprocess.TimeoutExpired:
            proc1.kill()
            rc = proc1.wait(timeout=3)
        assert rc == 0, f"Playground SIGTERM exited with rc={rc} (expected 0)"
        deadline = time.monotonic() + 3.0
        while scratch1.exists() and time.monotonic() < deadline:
            time.sleep(0.05)
        assert not scratch1.exists(), f"Playground SIGTERM did not delete scratchDir: {scratch1}"
