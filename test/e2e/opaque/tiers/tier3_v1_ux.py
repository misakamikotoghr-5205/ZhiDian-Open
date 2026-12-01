"""Tier 3 Cross-Feature Pairwise E2E Tests — v1.0 Layered Control, Mode Hygiene & Sparse T11 (T3-UX-01..05)."""
from __future__ import annotations

import json
import re

from ..lib.browser import (
    assert_clean_page,
    assert_fits_viewport,
    assert_single_active_studio,
)
from ..lib.fixtures import build_rgba_png
from ..lib.runner_core import TestContext, register_test


def _wait_raf2(page) -> None:
    page.evaluate("() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")


def _three_layer_target(*, omit_layer2_index: bool = False) -> dict:
    l1 = {
        "hwnd": "0x9101",
        "windowId": 9101,
        "pid": 5100,
        "app": "Chrome",
        "title": "浏览器前端 - Chrome",
        "layerIndex": 0,
        "windowBounds": {"x": 0, "y": 0, "w": 1200, "h": 700},
        "visibleRatio": 1.0,
        "rawOverlapRatio": 1.0,
        "fullyOccluded": False,
        "files": ["/tmp/layer1-only.docx"],
        "fileNames": ["layer1-only.docx"],
        "fileKinds": ["docx"],
    }
    l2 = {
        "hwnd": "0x9202",
        "windowId": 9202,
        "pid": 5200,
        "app": "Code",
        "title": "ZhiDian - package.json",
        "windowBounds": {"x": 60, "y": 30, "w": 1000, "h": 620},
        "visibleRatio": 0.0,
        "rawOverlapRatio": 1.0,
        "fullyOccluded": True,
        "files": [],
        "fileNames": [],
        "fileKinds": [],
    }
    if not omit_layer2_index:
        l2["layerIndex"] = 1
    l3 = {
        "hwnd": "0x9303",
        "windowId": 9303,
        "pid": 5300,
        "app": "Notepad",
        "title": "release-notes.txt - Notepad",
        "layerIndex": 2,
        "windowBounds": {"x": 100, "y": 60, "w": 900, "h": 560},
        "visibleRatio": 0.0,
        "rawOverlapRatio": 0.9,
        "fullyOccluded": True,
        "files": [],
        "fileNames": [],
        "fileKinds": [],
    }
    return {
        "id": "tgt-3layer",
        "primary": l1,
        "layersHit": [l1],
        "occludedBy": [],
        "overlappingLayers": [l1, l2, l3],
        "files": list(l1["files"]),
        "fileNames": list(l1["fileNames"]),
        "fileKinds": list(l1["fileKinds"]),
        "fileSource": "active-doc",
        "displayOriginPx": {"x": 0, "y": 0},
        "displayScale": 1,
    }


@register_test(
    "T3-UX-01",
    tier=3,
    feature="F6",
    tags=("V1", "AH-05", "AH-02", "AH-03"),
    title="Pairwise chain: Layer #1 (files) -> .layer-switch Layer #2 -> NL plan -> #cuplan replan -> idle paused_high_risk -> clean dismiss",
)
def t3_ux_01(ctx: TestContext) -> None:
    srv = ctx.fresh_ui_server()
    target = _three_layer_target()
    srv.post_json("/__control/state", {"lastLayerTarget": target})
    h = ctx.browser().open_overlay(srv, show_ask=True)
    try:
        h.emit("layer:identified", target)
        h.page.wait_for_selector("#layercard select.layer-switch")
        sel = h.page.locator("#layercard select.layer-switch")
        opt2 = sel.locator("option").nth(1).get_attribute("value")
        assert opt2 is not None
        sel.select_option(opt2)
        h.page.wait_for_timeout(120)

        assert h.page.evaluate("() => window.__overlay.S.layerTarget?.primary?.app") == "Code"
        assert h.page.evaluate("() => window.__overlay.S.layerTarget?.files || []") == []

        # NL command directly after layer switch routes into #cuplan
        h.page.locator("#q").fill("把版本号改成 1.0.0 并保存")
        h.page.locator("#q").press("Enter")
        h.page.wait_for_selector("#cuplan:not([hidden])")
        assert_single_active_studio(h.page, "#cuplan")
        assert "Code" in h.page.locator("#cuplan").inner_text()

        # Replan inside #cuplan with a high-risk step
        raw_high = json.dumps(
            {
                "steps": [
                    {"kind": "mouse_click", "x": 200, "y": 200, "reason": "聚焦"},
                    {"kind": "key_hotkey", "keys": "Alt+F4", "reason": "关闭编辑器"},
                ]
            },
            ensure_ascii=False,
        )
        wf_res = h.page.evaluate(
            "async ([raw]) => await window.zhidian.computerUse.planWorkflow({ target: window.__overlay.S.layerTarget, instruction: '关闭编辑器', rawPlanJson: raw })",
            [raw_high],
        )
        assert wf_res and wf_res.get("ok") is True

        # Transition to idle, then pause on high-risk step -> #cuplan reopens inside viewport
        h.enter_idle()
        h.page.wait_for_timeout(60)
        h.clear_calls()
        h.emit(
            "cu:stepStatus",
            {
                "workflowId": wf_res["workflow"]["id"],
                "stepIndex": 1,
                "status": "paused_high_risk",
                "step": wf_res["workflow"]["steps"][1],
            },
        )
        h.page.wait_for_selector("#ask:not([hidden])")
        h.page.wait_for_selector("#cuplan:not([hidden])")
        _wait_raf2(h.page)
        assert_fits_viewport(h.page.locator("#ask").bounding_box(), 1280, 720, "T3-UX-01 idle #cuplan")
        assert any(c.get("arg") is True for c in h.calls("c:idleContent"))

        # Dismiss cleanly via #askclose (clear any prior fading toast so reportIdle reflects #ask dismissal cleanly)
        h.page.evaluate("() => { const t = document.getElementById('toasts'); if (t) t.replaceChildren(); }")
        h.clear_calls()
        h.page.locator("#askclose").click()
        _wait_raf2(h.page)
        assert h.page.locator("#ask").is_hidden()
        assert any(c.get("arg") is False for c in h.calls("c:idleContent")), (
            f"Expected c:idleContent(false) after idle #askclose: {h.calls('c:idleContent')}"
        )
        assert_clean_page(h, "T3-UX-01")
    finally:
        h.close()


@register_test(
    "T3-UX-02",
    tier=3,
    feature="F6",
    tags=("V1", "AH-06"),
    title="Pairwise mode hygiene: entering context mode clears AI Control lock; 'Edit This Image' is never hijacked by processControlMode",
)
def t3_ux_02(ctx: TestContext) -> None:
    png_path = build_rgba_png(ctx.temp_dir / "hero.png", width=280, height=180)
    srv = ctx.fresh_ui_server()
    target = {
        "id": "tgt-img-02",
        "primary": {
            "hwnd": "0x9404",
            "windowId": 9404,
            "pid": 5400,
            "app": "Photos",
            "title": "hero.png - Photos",
            "layerIndex": 0,
            "windowBounds": {"x": 80, "y": 40, "w": 900, "h": 600},
        },
        "overlappingLayers": [],
        "files": [png_path],
        "fileNames": ["hero.png"],
        "fileKinds": ["image"],
        "fileSource": "active-doc",
    }
    h = ctx.browser().open_overlay(srv, show_ask=True)
    try:
        h.emit("layer:identified", target)
        h.page.wait_for_selector('#layercard [data-direct-cu-toggle="1"]')
        toggle = h.page.locator('#layercard [data-direct-cu-toggle="1"]')
        toggle.click()
        h.page.wait_for_timeout(80)
        assert h.page.evaluate("() => Boolean(window.__overlay.S.processControlMode)") is True

        # 1. Clicking '直接修这张图' / 'Edit This Image' while processControlMode is ON must open #imgstudio, NOT planWorkflow
        edit_img_btn = h.page.locator("#layercard button", has_text=re.compile(r"直接修这张图|修图|Edit.*Image", re.I))
        assert edit_img_btn.count() >= 1, "Missing 'Edit This Image' button on image layer card"
        h.clear_calls()
        edit_img_btn.first.click()
        h.page.wait_for_selector("#imgstudio:not([hidden])")
        assert h.calls("c:cu:planWorkflow") == [], "processControlMode hijacked '直接修这张图'!"
        assert len(h.calls("c:imgstudio:open")) >= 1

        # 2. Return, re-enable processControlMode, emit context event with files -> processControlMode MUST clear
        h.page.locator("#studioback").click()
        h.page.wait_for_selector('#layercard [data-direct-cu-toggle="1"]')
        if not h.page.evaluate("() => Boolean(window.__overlay.S.processControlMode)"):
            h.page.locator('#layercard [data-direct-cu-toggle="1"]').click()
            h.page.wait_for_timeout(60)
        assert h.page.evaluate("() => Boolean(window.__overlay.S.processControlMode)") is True

        h.emit(
            "context",
            {
                "app": "Explorer",
                "files": [png_path],
                "selection": {"kind": "files", "files": [png_path], "count": 1},
            },
        )
        h.page.wait_for_timeout(100)
        assert h.page.evaluate("() => Boolean(window.__overlay.S.processControlMode)") is False, (
            "Entering context mode did not clear S.processControlMode!"
        )
        assert h.page.evaluate("() => window.__overlay.S.inputMode") == "context"
        assert_clean_page(h, "T3-UX-02")
    finally:
        h.close()


@register_test(
    "T3-UX-03",
    tier=3,
    feature="F6",
    tags=("V1", "AH-06"),
    title="Failed CU plan preserves #q & never falls through; Esc ignores late cu:workflow; dragging over non-folder app suppresses folder-missing scolding",
)
def t3_ux_03(ctx: TestContext) -> None:
    srv = ctx.fresh_ui_server()
    target = {
        "id": "tgt-err-03",
        "primary": {
            "hwnd": "0x9505",
            "windowId": 9505,
            "pid": 5500,
            "app": "Code",
            "title": "ZhiDian - index.js",
            "layerIndex": 0,
            "windowBounds": {"x": 80, "y": 40, "w": 900, "h": 600},
        },
        "overlappingLayers": [],
    }
    srv.post_json("/__control/state", {"lastLayerTarget": target, "forceCuPlanError": "模型规划临时超时"})
    h = ctx.browser().open_overlay(srv, show_ask=True)
    try:
        h.emit("layer:identified", target)
        h.page.wait_for_selector('#layercard [data-direct-cu-toggle="1"]')
        h.page.locator('#layercard [data-direct-cu-toggle="1"]').click()
        h.page.wait_for_timeout(60)

        prompt = "帮我把第 12 行改成 v1.0.0 并保存"
        h.page.locator("#q").fill(prompt)
        h.clear_calls()
        h.page.locator("#q").press("Enter")
        h.page.wait_for_timeout(200)

        assert len(h.calls("c:cu:planWorkflow")) >= 1, "Expected c:cu:planWorkflow to be attempted"
        assert h.calls("c:ask") == [], f"Failed CU plan fell through to c:ask! {h.calls('c:ask')}"
        assert h.calls("c:context:run") == [], f"Failed CU plan fell through to c:context:run! {h.calls('c:context:run')}"
        assert h.page.locator("#q").input_value() == prompt, (
            f"Failed CU plan wiped user prompt from #q! got={h.page.locator('#q').input_value()!r}"
        )

        # Escape during S.cuPlanning must ignore a late cu:workflow so #cuplan does NOT pop up uninvited
        srv.post_json("/__control/state", {"forceCuPlanError": ""})
        h.page.evaluate("() => { window.__overlay.S.cuPlanning = true; }")
        h.page.keyboard.press("Escape")
        h.page.wait_for_timeout(80)
        h.emit(
            "cu:workflow",
            {
                "id": "late-wf-01",
                "target": target,
                "instruction": "迟到的工作流",
                "steps": [{"id": "s1", "kind": "mouse_click", "x": 100, "y": 100, "reason": "迟到步骤", "status": "pending"}],
            },
        )
        h.page.wait_for_timeout(120)
        assert h.page.locator("#cuplan").is_hidden(), "Late cu:workflow popped up #cuplan after user cancelled with Esc!"

        # Dragging over non-folder app window (Code) when c:context:resolveFiles returns matched:0
        # must suppress folder scolding ("框内没有找到可确认的文件") while still pinning region capture!
        h.clear_calls()
        h.page.evaluate(
            """() => {
              const veil = document.getElementById('veil');
              veil.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'mouse', button: 0, buttons: 1, clientX: 700, clientY: 280 }));
              veil.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, pointerType: 'mouse', button: 0, buttons: 1, clientX: 880, clientY: 420 }));
              veil.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerType: 'mouse', button: 0, buttons: 0, clientX: 880, clientY: 420 }));
            }"""
        )
        h.page.wait_for_function("() => !window.__overlay.S.resolvingFiles", timeout=5000)
        h.page.wait_for_timeout(120)
        assert len(h.calls("c:context:resolveFiles")) >= 1, "Dragging on #veil did not invoke c:context:resolveFiles"
        assert len(h.calls("c:pin")) >= 1, "Dragging over non-folder app did not pin region capture"
        assert h.page.evaluate("() => window.__overlay.S.selectionMessage") == "", (
            "Dragging over non-folder app Code set non-empty S.selectionMessage!"
        )
        assert h.page.locator("#selectionhint").is_hidden(), (
            "#selectionhint remained visible after dragging over non-folder app window Code"
        )
        assert "框内没有找到可确认的文件" not in h.page.locator("#ask").inner_text(), (
            "Folder scolding text appeared when dragging over non-folder app Code!"
        )

        # Positive contrast: on an Explorer folder target, matched:0 drag DOES display the folder hint
        h.emit(
            "layer:identified",
            {
                "id": "tgt-folder-03",
                "primary": {
                    "hwnd": "0x9606",
                    "windowId": 9606,
                    "pid": 5600,
                    "app": "Explorer",
                    "title": "文档 - File Explorer",
                    "layerIndex": 0,
                    "windowBounds": {"x": 0, "y": 0, "w": 1200, "h": 700},
                },
                "overlappingLayers": [],
            },
        )
        h.clear_calls()
        h.page.evaluate(
            """() => {
              const veil = document.getElementById('veil');
              veil.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'mouse', button: 0, buttons: 1, clientX: 720, clientY: 300 }));
              veil.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, pointerType: 'mouse', button: 0, buttons: 1, clientX: 900, clientY: 440 }));
              veil.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerType: 'mouse', button: 0, buttons: 0, clientX: 900, clientY: 440 }));
            }"""
        )
        h.page.wait_for_function("() => !window.__overlay.S.resolvingFiles", timeout=5000)
        h.page.wait_for_timeout(120)
        assert len(h.calls("c:context:resolveFiles")) >= 1
        assert h.page.locator("#selectionhint").is_visible(), (
            "Contrast failed: #selectionhint stayed hidden on Explorer folder drag with matched:0"
        )
        assert "框内没有找到可确认的文件" in h.page.locator("#selectionhint").inner_text(), (
            f"Contrast failed: Explorer folder drag missing guidance hint: {h.page.locator('#selectionhint').inner_text()!r}"
        )
        assert_clean_page(h, "T3-UX-03")
    finally:
        h.close()


@register_test(
    "T3-UX-04",
    tier=3,
    feature="F6",
    tags=("V1", "AH-05"),
    title="F8 enterPointing() clears stale #layercard; missing layerIndex never renders Layer #NaN; .layer-switch change preserves focus",
)
def t3_ux_04(ctx: TestContext) -> None:
    srv = ctx.fresh_ui_server()
    target = _three_layer_target(omit_layer2_index=True)
    srv.post_json("/__control/state", {"lastLayerTarget": target})
    h = ctx.browser().open_overlay(srv, show_ask=True)
    try:
        h.emit("layer:identified", target)
        h.page.wait_for_selector("#layercard select.layer-switch")
        sel = h.page.locator("#layercard select.layer-switch")

        # 1. Focus .layer-switch, switch to Layer #2 (which omits layerIndex) -> NO 'NaN' & focus preserved!
        sel.focus()
        h.page.evaluate(
            """() => {
              const s = document.querySelector('#layercard select.layer-switch');
              s.focus();
              s.selectedIndex = 1;
              s.dispatchEvent(new Event('change', { bubbles: true }));
            }"""
        )
        h.page.wait_for_timeout(140)
        card_text = h.page.locator("#layercard").inner_text()
        assert "NaN" not in card_text, f"#layercard rendered NaN when layerIndex was omitted: {card_text!r}"

        active_cls = h.page.evaluate("() => document.activeElement?.className || ''")
        active_id = h.page.evaluate("() => document.activeElement?.id || ''")
        assert "layer-switch" in active_cls and active_id != "q", (
            f"Changing .layer-switch stole keyboard focus away from select (active id={active_id!r}, class={active_cls!r})"
        )

        # 2. Fresh F8 pointing session (mode: pointing) clears stale #layercard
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
        h.page.wait_for_timeout(100)
        assert h.page.locator("#layercard").is_hidden(), "Fresh F8 enterPointing() did not clear stale #layercard!"
        assert h.page.evaluate("() => window.__overlay.S.layerTarget") is None, (
            "Fresh F8 enterPointing() left stale S.layerTarget in state!"
        )
        assert_clean_page(h, "T3-UX-04")
    finally:
        h.close()


@register_test(
    "T3-UX-05",
    tier=3,
    feature="F9",
    tags=("V1", "AH-15", "T11"),
    title="Trap T11 sparse mock (12 baseline methods only) survives .layer-switch, layer:identified, cu:preview, cu:stepStatus & c:config with 0 errors",
)
def t3_ux_05(ctx: TestContext) -> None:
    srv = ctx.fresh_ui_server()
    target = _three_layer_target()
    h = ctx.browser().open_overlay(srv, sparse=True, show_ask=True)
    try:
        # Confirm sparse mock truly lacks the 3 new optional methods
        has_new = h.page.evaluate(
            "() => Boolean(window.zhidian.layer || window.zhidian.sheetstudio || window.zhidian.computerUse)"
        )
        assert has_new is False, "Sparse T11 mock must NOT expose layer/sheetstudio/computerUse!"

        h.emit("layer:identified", target)
        h.page.wait_for_selector("#layercard select.layer-switch")
        sel = h.page.locator("#layercard select.layer-switch")
        opt2 = sel.locator("option").nth(1).get_attribute("value")
        assert opt2 is not None
        sel.select_option(opt2)
        h.page.wait_for_timeout(120)

        h.emit("config", {"lastLayer": target})
        h.emit(
            "cu:preview",
            {
                "id": "t11-prev",
                "pausedHighRisk": True,
                "target": target,
                "step": {"kind": "key_hotkey", "keys": "Alt+F4", "risk": "high", "reason": "T11 测试"},
            },
        )
        h.emit(
            "cu:stepStatus",
            {
                "workflowId": "t11-wf",
                "stepIndex": 0,
                "status": "paused_high_risk",
                "step": {"id": "s0", "kind": "key_hotkey", "keys": "Alt+F4", "risk": "high", "reason": "T11"},
            },
        )
        h.enter_idle()
        h.page.keyboard.press("Escape")
        h.page.wait_for_timeout(120)
        assert_clean_page(h, "T3-UX-05 sparse T11")
    finally:
        h.close()
