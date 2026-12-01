"""Tier 2 Boundary, Corner & Anti-Human-UX E2E Tests (T2-UX-01..11)."""
from __future__ import annotations

import json
import re
from pathlib import Path

from ..lib.browser import (
    assert_clean_page,
    assert_fits_viewport,
    assert_no_horizontal_overflow,
    setup_pointing_with_locked_snap,
)
from ..lib.fixtures import build_contract_pair, build_docx, build_rgba_png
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


def _basic_target() -> dict:
    return {
        "id": "tgt-basic",
        "primary": {
            "hwnd": "0x7007",
            "windowId": 7007,
            "pid": 8801,
            "app": "Code",
            "title": "ZhiDian - main.js",
            "layerIndex": 0,
            "windowBounds": {"x": 80, "y": 40, "w": 1000, "h": 620},
        },
        "overlappingLayers": [],
        "displayOriginPx": {"x": 0, "y": 0},
        "displayScale": 1,
    }


@register_test(
    "T2-UX-01",
    tier=2,
    feature="F6",
    tags=("V1", "AH-02"),
    title="Idle-mode paused_high_risk reopens #cuplan/#cupreview w/o low-risk flash; all 4 dismiss paths hide #ask & report idleContent(false)",
)
def t2_ux_01(ctx: TestContext) -> None:
    srv = ctx.fresh_ui_server()
    target = _basic_target()
    h = ctx.browser().open_overlay(srv, show_ask=True)
    try:
        # 1. Enter idle mode; normal low-risk cu:preview must NOT flash #ask
        h.enter_idle()
        h.page.wait_for_timeout(80)
        assert h.page.locator("#ask").is_hidden()
        h.clear_calls()
        h.emit(
            "cu:preview",
            {
                "id": "prev-low-1",
                "target": target,
                "step": {"kind": "mouse_click", "x": 300, "y": 240, "risk": "low", "reason": "点击普通按钮"},
            },
        )
        _wait_raf2(h.page)
        assert h.page.locator("#ask").is_hidden(), "Normal low-risk cu:preview flashed #ask open during idle mode!"

        # 2. Autonomous pausedHighRisk:true cu:preview reopens #ask & #cupreview inside viewport + idleContent(true)
        h.emit(
            "cu:preview",
            {
                "id": "prev-high-1",
                "pausedHighRisk": True,
                "target": target,
                "step": {"kind": "key_hotkey", "keys": "Alt+F4", "risk": "high", "reason": "关闭当前窗口"},
            },
        )
        h.page.wait_for_selector("#ask:not([hidden])")
        h.page.wait_for_selector("#cupreview:not([hidden])")
        _wait_raf2(h.page)
        assert_fits_viewport(h.page.locator("#ask").bounding_box(), 1280, 720, "idle #cupreview #ask")
        idle_trues = [c for c in h.calls("c:idleContent") if c.get("arg") is True]
        assert len(idle_trues) >= 1, f"Expected c:idleContent(true) on idle high-risk preview: {h.calls('c:idleContent')}"

        # Dismiss Path A: Cancel button inside #cupreview
        h.clear_calls()
        cancel_btn = h.page.locator("#cupreview button", has_text=re.compile(r"取消|Cancel", re.I))
        assert cancel_btn.count() >= 1
        cancel_btn.first.click()
        _wait_raf2(h.page)
        assert h.page.locator("#ask").is_hidden(), "Cancel button left zombie #ask in idle mode"
        idle_falses = [c for c in h.calls("c:idleContent") if c.get("arg") is False]
        assert len(idle_falses) >= 1, f"Expected c:idleContent(false) after Cancel: {h.calls('c:idleContent')}"

        # 3. Workflow cu:stepStatus paused_high_risk reopens #cuplan in idle mode -> test #askclose, #studioback, Esc
        raw_plan = json.dumps(
            {
                "steps": [
                    {"kind": "mouse_click", "x": 200, "y": 200, "reason": "聚焦"},
                    {"kind": "key_hotkey", "keys": "Alt+F4", "reason": "关闭目标窗口"},
                ]
            },
            ensure_ascii=False,
        )
        wf_res = h.page.evaluate(
            "async ([t, raw]) => await window.zhidian.computerUse.planWorkflow({ target: t, instruction: '关闭窗口', rawPlanJson: raw })",
            [target, raw_plan],
        )
        wf_id = wf_res["workflow"]["id"]

        for dismiss_kind in ("askclose", "studioback", "escape"):
            h.enter_idle()
            h.page.wait_for_timeout(60)
            assert h.page.locator("#ask").is_hidden()
            h.clear_calls()
            h.emit(
                "cu:stepStatus",
                {
                    "workflowId": wf_id,
                    "stepIndex": 1,
                    "status": "paused_high_risk",
                    "step": wf_res["workflow"]["steps"][1],
                },
            )
            h.page.wait_for_selector("#ask:not([hidden])")
            h.page.wait_for_selector("#cuplan:not([hidden])")
            _wait_raf2(h.page)
            assert_fits_viewport(h.page.locator("#ask").bounding_box(), 1280, 720, f"idle #cuplan ({dismiss_kind})")
            assert any(c.get("arg") is True for c in h.calls("c:idleContent")), (
                f"Missing c:idleContent(true) on paused_high_risk ({dismiss_kind})"
            )

            h.clear_calls()
            if dismiss_kind == "askclose":
                h.page.locator("#askclose").click()
            elif dismiss_kind == "studioback":
                h.page.locator("#studioback").click()
            else:
                h.page.keyboard.press("Escape")
            _wait_raf2(h.page)
            assert h.page.locator("#ask").is_hidden(), f"Dismiss path '{dismiss_kind}' left zombie #ask in idle mode!"
            assert any(c.get("arg") is False for c in h.calls("c:idleContent")), (
                f"Dismiss path '{dismiss_kind}' did not report c:idleContent(false): {h.calls('c:idleContent')}"
            )

        assert_clean_page(h, "T2-UX-01")
    finally:
        h.close()


@register_test(
    "T2-UX-02",
    tier=2,
    feature="F9",
    tags=("V1", "AH-07"),
    title="Right-click inside .panel (#q, open Studio) preserves pointing/draft & native contextmenu; bare canvas & drag abort exit",
)
def t2_ux_02(ctx: TestContext) -> None:
    srv = ctx.fresh_ui_server()
    h = ctx.browser().open_overlay(srv, show_ask=True)
    try:
        # 1. Right-click inside #q preserves pointing, typed draft, AND native contextmenu (defaultPrevented===false)
        draft_text = "保留我的未发送草稿"
        h.page.locator("#q").fill(draft_text)
        h.clear_calls()
        ctx_prevented = h.page.evaluate(
            """() => {
              const q = document.getElementById('q');
              const r = q.getBoundingClientRect();
              const cx = r.left + 20, cy = r.top + 10;
              q.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'mouse', button: 2, buttons: 2, clientX: cx, clientY: cy }));
              q.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 2, buttons: 2, clientX: cx, clientY: cy }));
              q.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, pointerType: 'mouse', buttons: 2, clientX: cx + 2, clientY: cy + 2 }));
              const cm = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: cx, clientY: cy });
              q.dispatchEvent(cm);
              return cm.defaultPrevented;
            }"""
        )
        h.page.wait_for_timeout(100)
        assert h.page.evaluate("() => window.__overlay.S.mode") == "pointing", "Right-click on #q exited pointing mode!"
        assert h.page.locator("#q").input_value() == draft_text, "Right-click on #q erased user draft!"
        assert h.calls("c:exit") == [], f"Right-click on #q emitted c:exit: {h.calls('c:exit')}"
        assert ctx_prevented is False, "Native contextmenu was preventDefault()'d inside #q (kills right-click Paste!)"

        # 2. Right-click (pointerdown + mousedown + pointermove buttons:2 + contextmenu) inside open #pptstudio preserves studio & pointing
        doc_path = build_docx(ctx.temp_dir / "ppt-rc.docx", title="右键保护测试", paragraphs=["第一页正文内容"])
        res = h.page.evaluate(
            "async (f) => await window.zhidian.ppt.draft({ files: [f], template: 'business', title: '右键保护测试演示' })",
            doc_path,
        )
        assert res and res.get("ok") is True, f"ppt.draft failed: {res}"
        h.page.wait_for_selector("#pptstudio:not([hidden])")
        h.clear_calls()
        ppt_ctx_prevented = h.page.evaluate(
            """() => {
              const st = document.getElementById('pptstudio');
              const r = st.getBoundingClientRect();
              const cx = r.left + 30, cy = r.top + 30;
              st.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'mouse', button: 2, buttons: 2, clientX: cx, clientY: cy }));
              st.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 2, buttons: 2, clientX: cx, clientY: cy }));
              st.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, pointerType: 'mouse', buttons: 2, clientX: cx + 2, clientY: cy + 2 }));
              const cm = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: cx, clientY: cy });
              st.dispatchEvent(cm);
              return cm.defaultPrevented;
            }"""
        )
        h.page.wait_for_timeout(100)
        assert h.page.evaluate("() => window.__overlay.S.mode") == "pointing", "Right-click inside #pptstudio exited pointing mode!"
        assert h.page.locator("#pptstudio").is_visible(), "Right-click inside #pptstudio closed the studio!"
        assert h.calls("c:exit") == [], f"Right-click inside #pptstudio emitted c:exit: {h.calls('c:exit')}"
        assert ppt_ctx_prevented is False, "Native contextmenu was preventDefault()'d inside #pptstudio!"
        h.page.locator("#studioback").click()
        h.page.wait_for_timeout(80)

        # 3. Right-click on bare canvas (#veil outside .panel) exits pointing mode
        h.clear_calls()
        h.page.evaluate(
            """() => {
              const veil = document.getElementById('veil');
              veil.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 2, buttons: 2, clientX: 1120, clientY: 600 }));
            }"""
        )
        h.page.wait_for_timeout(100)
        assert len(h.calls("c:exit")) >= 1, "Right-click on bare #veil canvas did not call c:exit"

        # 4. Right-click during active drag aborts drag & exits pointing
        setup_pointing_with_locked_snap(h.page)
        h.clear_calls()
        h.page.evaluate(
            """() => {
              const veil = document.getElementById('veil');
              veil.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: 700, clientY: 300 }));
              veil.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: 780, clientY: 360 }));
              veil.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 2, buttons: 3, clientX: 780, clientY: 360 }));
            }"""
        )
        h.page.wait_for_timeout(100)
        assert len(h.calls("c:exit")) >= 1, "Right-click during active drag did not abort drag and exit"
        assert_clean_page(h, "T2-UX-02")
    finally:
        h.close()


@register_test(
    "T2-UX-03",
    tier=2,
    feature="F9",
    tags=("V1", "AH-08"),
    title="Control keydown + Ctrl+C over #bubble selection preserves selection/pointing; Studio isolates Tab/Backspace/Ctrl+S",
)
def t2_ux_03(ctx: TestContext) -> None:
    p1, p2 = build_contract_pair(ctx.temp_dir)
    srv = ctx.fresh_ui_server()
    h = ctx.browser().open_overlay(srv, show_ask=True)
    try:
        # 1. Show #bubble with answer text, select text inside #btext, press Control then Ctrl+C
        h.emit("answer:start", {"id": "ans-1", "handles": ["@1"], "question": "总结条款", "brain": "Qwen3.5-9B", "where": "local"})
        h.emit("answer:text", {"id": "ans-1", "text": "甲方应在 15 日内完成全部验收并支付尾款。"})
        h.emit("answer:done", {"id": "ans-1", "ok": True})
        h.page.wait_for_selector("#bubble:not([hidden])")
        h.page.evaluate(
            """() => {
              document.getElementById('q').blur();
              const btext = document.getElementById('btext');
              const range = document.createRange();
              range.selectNodeContents(btext);
              const sel = window.getSelection();
              sel.removeAllRanges();
              sel.addRange(range);
            }"""
        )
        h.clear_calls()
        # Dispatch bare Control keydown first (reproducing AH-NEW-01)
        h.page.evaluate(
            """() => {
              const btext = document.getElementById('btext');
              btext.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control', ctrlKey: true, bubbles: true, cancelable: true }));
            }"""
        )
        state_after_ctrl = h.page.evaluate(
            """() => ({
              activeId: document.activeElement?.id || '',
              selText: String(window.getSelection() || ''),
            })"""
        )
        assert state_after_ctrl["activeId"] != "q", "Bare Control keydown stole focus to #q!"
        assert len(state_after_ctrl["selText"]) >= 4, (
            f"Bare Control keydown destroyed #btext selection: {state_after_ctrl}"
        )

        # Now dispatch Ctrl+C
        h.page.evaluate(
            """() => {
              const btext = document.getElementById('btext');
              btext.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, bubbles: true, cancelable: true }));
            }"""
        )
        h.page.wait_for_timeout(100)
        assert h.calls("c:capture:copy") == [], f"Ctrl+C over selected #btext hijacked into screenshot copy: {h.calls('c:capture:copy')}"
        assert h.calls("c:exit") == [], f"Ctrl+C over selected #btext exited pointing mode: {h.calls('c:exit')}"
        assert h.page.evaluate("() => window.__overlay.S.mode") == "pointing"

        # 2. Seed a real pinned referent in S.fresh AND a 2-level S.ladder BEFORE opening Studio,
        #    so removing !S.activeStudio on Tab / Backspace / Ctrl+S genuinely mutates state & fires IPC!
        setup_pointing_with_locked_snap(h.page)
        h.page.evaluate(
            """() => {
              const { S } = window.__overlay;
              S.ladder = {
                boxes: [
                  { x: 540, y: 80, w: 420, h: 320, kind: 'region' },
                  { x: 0, y: 0, w: 1280, h: 720, kind: 'screen' },
                ],
                defaultIndex: 0,
              };
              S.index = 0;
              S.bias = 0;
              S.overPanel = true;
              const veil = document.getElementById('veil');
              veil.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'mouse', button: 0, buttons: 1, clientX: 600, clientY: 150 }));
              veil.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerType: 'mouse', button: 0, buttons: 0, clientX: 600, clientY: 150 }));
            }"""
        )
        h.page.wait_for_timeout(120)

        res = h.page.evaluate(
            "async ([a, b]) => await window.zhidian.diff.compare({ fileA: a, fileB: b })",
            [p1, p2],
        )
        assert res and res.get("ok") is True
        h.page.wait_for_selector("#diffstudio:not([hidden])")
        h.page.locator("#q").fill("")

        pre = h.page.evaluate(
            """() => ({
              freshLen: window.__overlay.S.fresh.length,
              inputMode: window.__overlay.S.inputMode,
              activeStudio: window.__overlay.S.activeStudio,
              index: window.__overlay.S.index,
              bias: window.__overlay.S.bias,
              ladderLen: window.__overlay.S.ladder?.boxes?.length || 0,
            })"""
        )
        assert pre["freshLen"] >= 1 and pre["inputMode"] == "screen" and pre["activeStudio"] == "diff" and pre["ladderLen"] >= 2, (
            f"T2-UX-03 Studio keyboard-isolation preconditions not met: {pre}"
        )

        h.clear_calls()
        key_res = h.page.evaluate(
            """() => {
              const q = document.getElementById('q');
              q.focus();
              const tabEv = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
              q.dispatchEvent(tabEv);
              const bsEv = new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true });
              q.dispatchEvent(bsEv);
              const saveEv = new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true });
              q.dispatchEvent(saveEv);
              return {
                tabPrevented: tabEv.defaultPrevented,
                bsPrevented: bsEv.defaultPrevented,
                savePrevented: saveEv.defaultPrevented,
                indexAfter: window.__overlay.S.index,
                biasAfter: window.__overlay.S.bias,
                freshLenAfter: window.__overlay.S.fresh.length,
              };
            }"""
        )
        h.page.wait_for_timeout(120)
        assert key_res["tabPrevented"] is False, "Tab keydown was defaultPrevented while #diffstudio was open!"
        assert key_res["indexAfter"] == pre["index"] and key_res["biasAfter"] == pre["bias"], (
            f"Tab mutated snap scope while #diffstudio was open: before=({pre['index']},{pre['bias']}) after=({key_res['indexAfter']},{key_res['biasAfter']})"
        )
        assert key_res["bsPrevented"] is False, "Backspace keydown was defaultPrevented (unpin hijack) while #diffstudio was open!"
        assert key_res["freshLenAfter"] == pre["freshLen"], (
            f"Backspace popped S.fresh while #diffstudio was open: {pre['freshLen']} -> {key_res['freshLenAfter']}"
        )
        assert h.calls("c:unpin") == [], f"Backspace hijacked open studio into unpin: {h.calls('c:unpin')}"
        assert key_res["savePrevented"] is False, "Ctrl+S keydown was defaultPrevented (capture:save hijack) while #diffstudio was open!"
        assert h.calls("c:capture:save") == [], f"Ctrl+S hijacked open studio into capture:save: {h.calls('c:capture:save')}"
        assert h.page.locator("#diffstudio").is_visible(), "Studio closed unexpectedly on Tab/Backspace/Ctrl+S"
        assert_clean_page(h, "T2-UX-03")
    finally:
        h.close()


@register_test(
    "T2-UX-04",
    tier=2,
    feature="F6",
    tags=("V1", "AH-04", "AH-03"),
    title="HiDPI 150%/200% & offset-monitor displayOriginPx/displayScale conversion + 1:1 fallback + #aicursor cleanup on leave/close",
)
def t2_ux_04(ctx: TestContext) -> None:
    # 1. Pure-Node identifyProcess attaches displayOriginPx & displayScale and computes physical screenBox
    layers = [
        {
            "hwnd": "0x8008",
            "windowId": 8008,
            "pid": 7710,
            "app": "Code",
            "title": "Monitor 2 Editor",
            "bounds": {"x": 1920, "y": 0, "w": 1920, "h": 1080},
            "layerIndex": 0,
        }
    ]
    id_res = ctx.bridge.call(
        "v1:cuIdentifyProcessWithDpi",
        {
            "cropBox": {"x": 100, "y": 80, "w": 200, "h": 120},
            "displayOrigin": {"x": 1280, "y": 0},
            "displayOriginPx": {"x": 1920, "y": 0},
            "scale": 1.5,
            "layers": layers,
        },
    )["result"]
    assert id_res.get("ok") is True, f"identifyProcess failed on HiDPI offset monitor: {id_res}"
    tgt = id_res["target"]
    assert tgt.get("displayScale") == 1.5, f"target missing displayScale=1.5: {tgt}"
    origin_px = tgt.get("displayOriginPx") or tgt.get("displayOrigin")
    assert origin_px == {"x": 1920, "y": 0}, f"target missing displayOriginPx={{x:1920,y:0}}: {tgt}"
    assert tgt["screenBox"]["x"] == 2070, f"Expected physical screenBox.x=2070 (1920+100*1.5), got {tgt['screenBox']}"

    # 2. Chromium flyAiCursorToStep & renderCuPreview DPI conversion + pointerleave/closeStudio cleanup
    srv = ctx.fresh_ui_server()
    h = ctx.browser().open_overlay(srv, show_ask=True)
    try:
        hidpi_target = {
            "primary": {
                "hwnd": "0x8008",
                "windowId": 8008,
                "pid": 7710,
                "app": "Code",
                "title": "HiDPI Editor",
                "layerIndex": 0,
                "windowBounds": {"x": 1920, "y": 0, "w": 1920, "h": 1080},
            },
            "displayOriginPx": {"x": 1920, "y": 0},
            "displayScale": 2,
        }
        # parseComputerUseWorkflow takes 0..1000 normalized window coordinates:
        # windowBounds={x:1920,y:0,w:1920,h:1080} + normalized (250, 500) -> physical (2400, 540)
        # At displayScale=2, displayOriginPx={x:1920,y:0} -> CSS DIP ((2400-1920)/2, 540/2) = (240, 270)!
        raw_plan = json.dumps(
            {
                "steps": [
                    {"kind": "mouse_click", "x": 250, "y": 500, "reason": "HiDPI 目标按钮"},
                ]
            },
            ensure_ascii=False,
        )
        wf_res = h.page.evaluate(
            "async ([t, raw]) => await window.zhidian.computerUse.planWorkflow({ target: t, instruction: 'HiDPI 测试', rawPlanJson: raw })",
            [hidpi_target, raw_plan],
        )
        assert wf_res and wf_res.get("ok") is True
        h.page.wait_for_selector("#cuplan:not([hidden])")

        step0 = h.page.locator('#cuplan [data-step-index="0"]')
        step0.hover()
        h.page.wait_for_timeout(100)
        has_on = h.page.locator("#aicursor").evaluate("(el) => el.classList.contains('on')")
        assert has_on is True, "#aicursor did not gain .on class on step hover"
        tf = h.page.locator("#aicursor").evaluate("(el) => el.style.transform || getComputedStyle(el).transform")
        xy = _parse_translate_px(tf)
        assert xy is not None, f"Could not parse #aicursor transform: {tf!r}"
        assert abs(xy[0] - 240.0) <= 6.0 and abs(xy[1] - 270.0) <= 6.0, (
            f"HiDPI 200% + offset conversion failed: expected ~(240, 270), got {xy} (tf={tf!r})"
        )

        # pointerleave clears #aicursor .on
        step0.evaluate("(el) => el.dispatchEvent(new PointerEvent('pointerleave', { bubbles: false }))")
        h.page.locator("#cuplan").evaluate("(el) => el.dispatchEvent(new PointerEvent('pointerleave', { bubbles: false }))")
        h.page.mouse.move(10, 10)
        h.page.wait_for_timeout(100)
        assert h.page.locator("#aicursor").evaluate("(el) => el.classList.contains('on')") is False, (
            "#aicursor stayed stuck with .on after pointerleave"
        )

        # Hover again, then closeStudio() clears #aicursor .on
        step0.hover()
        h.page.wait_for_timeout(80)
        assert h.page.locator("#aicursor").evaluate("(el) => el.classList.contains('on')") is True
        h.page.locator("#studioback").click()
        h.page.wait_for_timeout(100)
        assert h.page.locator("#aicursor").evaluate("(el) => el.classList.contains('on')") is False, (
            "#aicursor stayed stuck with .on after closeStudio()"
        )

        # renderCuPreview 150% + offset conversion & 1:1 fallback
        h.emit(
            "cu:preview",
            {
                "id": "prev-dpi-150",
                "target": {
                    **hidpi_target,
                    "displayOriginPx": {"x": 1920, "y": 100},
                    "displayScale": 1.5,
                },
                "step": {"kind": "mouse_click", "x": 2220, "y": 400, "risk": "low", "reason": "150% DPI"},
            },
        )
        h.page.wait_for_timeout(80)
        tf_prev = h.page.locator("#aicursor").evaluate("(el) => el.style.transform || getComputedStyle(el).transform")
        xy_prev = _parse_translate_px(tf_prev)
        assert xy_prev is not None and abs(xy_prev[0] - 200.0) <= 6.0 and abs(xy_prev[1] - 200.0) <= 6.0, (
            f"cu:preview 150% DPI conversion failed: expected ~(200, 200), got {xy_prev} ({tf_prev!r})"
        )

        # 1:1 fallback when displayOriginPx/displayScale omitted
        h.emit(
            "cu:preview",
            {
                "id": "prev-dpi-1x",
                "target": {"primary": hidpi_target["primary"]},
                "step": {"kind": "mouse_click", "x": 310, "y": 260, "risk": "low", "reason": "1x fallback"},
            },
        )
        h.page.wait_for_timeout(80)
        tf_1x = h.page.locator("#aicursor").evaluate("(el) => el.style.transform || getComputedStyle(el).transform")
        xy_1x = _parse_translate_px(tf_1x)
        assert xy_1x is not None and abs(xy_1x[0] - 310.0) <= 6.0 and abs(xy_1x[1] - 260.0) <= 6.0, (
            f"cu:preview 1:1 fallback failed: expected ~(310, 260), got {xy_1x} ({tf_1x!r})"
        )
        assert_clean_page(h, "T2-UX-04")
    finally:
        h.close()


@register_test(
    "T2-UX-05",
    tier=2,
    feature="F3",
    tags=("V1", "AH-08", "AH-12"),
    title="#imgstudio slider retains focus on click & responds to ArrowLeft/ArrowRight; Brighten & Sharpen toggle on/off cleanly without stacking duplicates",
)
def t2_ux_05(ctx: TestContext) -> None:
    png_path = build_rgba_png(ctx.temp_dir / "sample-photo.png", width=300, height=200)
    srv = ctx.fresh_ui_server()
    h = ctx.browser().open_overlay(srv, show_ask=True)
    try:
        res = h.page.evaluate("async (fp) => await window.zhidian.imgstudio.open({ filePath: fp })", png_path)
        assert res and res.get("ok") is True, f"imgstudio.open failed: {res}"
        h.page.wait_for_selector("#imgstudio:not([hidden])")

        slider = h.page.locator('#imgstudio .img-split-stage[role="slider"]')
        assert slider.count() == 1, "Missing .img-split-stage[role='slider'] in #imgstudio"
        slider.click()
        h.page.wait_for_timeout(80)
        focused_role = h.page.evaluate("() => document.activeElement?.getAttribute?.('role') || ''")
        assert focused_role == "slider", f"Clicking image split slider lost focus (activeElement role={focused_role!r})"

        v0 = int(slider.get_attribute("aria-valuenow") or "50")
        h.page.keyboard.press("ArrowRight")
        h.page.wait_for_timeout(60)
        v1 = int(slider.get_attribute("aria-valuenow") or "50")
        assert v1 > v0, f"ArrowRight on image slider did not increase aria-valuenow ({v0} -> {v1})"
        h.page.keyboard.press("ArrowLeft")
        h.page.keyboard.press("ArrowLeft")
        h.page.wait_for_timeout(60)
        v2 = int(slider.get_attribute("aria-valuenow") or "50")
        assert v2 < v0, f"ArrowLeft x2 on image slider did not decrease aria-valuenow ({v1} -> {v2})"

        # Both Brighten ('brightness') and Sharpen ('sharpen') must add 1 step on Click 1 and toggle cleanly off on Click 2
        for label_re, step_type in ((r"提亮|Brighten", "brightness"), (r"锐化|Sharpen", "sharpen")):
            btn = h.page.locator("#imgstudio button", has_text=re.compile(label_re, re.I)).first
            assert btn.count() == 1, f"Missing {step_type} quick-op button in #imgstudio"

            h.clear_calls()
            btn.click()
            h.page.wait_for_timeout(220)
            calls_1 = h.calls("c:imgstudio:preview")
            assert len(calls_1) >= 1, f"Click 1 on {step_type} did not invoke c:imgstudio:preview"
            steps_1 = calls_1[-1].get("arg", {}).get("steps", [])
            count_1 = sum(1 for s in steps_1 if isinstance(s, dict) and s.get("type") == step_type)
            assert count_1 == 1, f"Click 1 on {step_type} must add exactly 1 step, got count={count_1} steps={steps_1}"
            assert "active" in (btn.get_attribute("class") or ""), f"Click 1 on {step_type} did not set .active class"
            assert btn.get_attribute("aria-pressed") == "true", f"Click 1 on {step_type} did not set aria-pressed=true"

            h.clear_calls()
            btn.click()
            h.page.wait_for_timeout(220)
            calls_2 = h.calls("c:imgstudio:preview")
            assert len(calls_2) >= 1, f"Click 2 on {step_type} did not invoke c:imgstudio:preview"
            steps_2 = calls_2[-1].get("arg", {}).get("steps", [])
            count_2 = sum(1 for s in steps_2 if isinstance(s, dict) and s.get("type") == step_type)
            assert count_2 == 0, f"Click 2 on {step_type} did not toggle off cleanly (stacked count={count_2}): {steps_2}"
            assert "active" not in (btn.get_attribute("class") or ""), f"Click 2 on {step_type} left .active class on button"
            assert btn.get_attribute("aria-pressed") == "false", f"Click 2 on {step_type} left aria-pressed!=false"

        assert_clean_page(h, "T2-UX-05")
    finally:
        h.close()


@register_test(
    "T2-UX-06",
    tier=2,
    feature="F9",
    tags=("V1", "AH-14"),
    title="Safe Settings UI: zero alert/confirm/prompt in src/renderer; 2-click ONNX remove, API-key delete & user-skill delete; inline install error",
)
def t2_ux_06(ctx: TestContext) -> None:
    # 1. Static scan across src/renderer/**/*.js for zero alert()/confirm()/prompt() calls (ignoring comments & string literals)
    renderer_dir = ctx.repo_root / "src" / "renderer"
    strip_str_and_comments_re = re.compile(
        r"//[^\n]*|/\*.*?\*/|'(?:\\.|[^'\\])*'|\"(?:\\.|[^\"\\])*\"|`(?:\\.|[^`\\])*`",
        re.S,
    )
    dialog_re = re.compile(r"(?<![.\w$])(?:alert|confirm|prompt)\s*\(")
    hits: list[str] = []
    for js_file in sorted(renderer_dir.rglob("*.js")):
        text = js_file.read_text(encoding="utf-8")
        cleaned = strip_str_and_comments_re.sub(lambda m: "\n" * m.group(0).count("\n"), text)
        for lineno, line in enumerate(cleaned.splitlines(), 1):
            if dialog_re.search(line):
                hits.append(f"{js_file.relative_to(ctx.repo_root)}:{lineno}: {line.strip()}")
    assert hits == [], f"Forbidden browser dialog calls (alert/confirm/prompt) in src/renderer/: {hits}"

    # 2. Seed installed & failing ONNX weights, configured cloud key, and 1 user skill
    srv = ctx.fresh_ui_server()
    srv.post_json(
        "/__control/state",
        {
            "installedImageModels": ["rmbg-1.4"],
            "failingImageModels": ["realesrgan-x4"],
            "cloudState": {
                "hasKey": True,
                "configured": True,
                "available": True,
                "enabled": True,
                "keyHint": "sk-t…9999",
            },
        },
    )
    status, saved, _ = srv.post_api(
        "skills:save",
        {
            "id": "my-user-skill",
            "name": "自定义测试技能",
            "description": "用于验证两步确认删除的用户技能",
            "triggers": ["my-user-skill"],
            "instructions": "演示用户技能删除流程",
        },
    )
    assert status == 200 and saved.get("ok") is True, f"Failed to seed user skill: {saved}"

    # 3. ONNX weight 2-click Remove & failed install inline error (zero dialogs)
    sh = ctx.browser().open_settings(srv, hash_fragment="image-models")
    dialogs: list[str] = []
    sh.page.on("dialog", lambda d: (dialogs.append(d.message), d.dismiss()))
    try:
        rmbg_card = sh.page.locator("#imgmodellist .profile-card", has_text=re.compile(r"RMBG|抠图|rmbg", re.I)).first
        rm_btn = rmbg_card.locator("button", has_text=re.compile(r"移除|删除|Remove|Delete", re.I)).first
        sh.clear_calls()
        rm_btn.click()
        sh.page.wait_for_timeout(100)
        assert sh.calls("c:imageModels:remove") == [], (
            "1st click on ONNX Remove immediately deleted model without 2-click confirmation!"
        )
        rm_btn.click()
        sh.page.wait_for_timeout(150)
        assert len(sh.calls("c:imageModels:remove")) >= 1, (
            "2nd click on ONNX Remove did not invoke c:imageModels:remove"
        )

        # Trigger failed install -> zero browser dialogs + inline #sec-image-models #imgerror visible (no body fallback)
        img_err = sh.page.locator("#sec-image-models #imgerror")
        assert img_err.count() == 1 and img_err.is_hidden(), "#sec-image-models #imgerror must start hidden"
        up_card = sh.page.locator("#imgmodellist .profile-card", has_text=re.compile(r"Real-ESRGAN|超分|realesrgan", re.I)).first
        dl_btn = up_card.locator("button", has_text=re.compile(r"下载|安装|Download|Install", re.I)).first
        dl_btn.click()
        sh.page.wait_for_selector("#sec-image-models #imgerror:not([hidden])")
        assert dialogs == [], f"Failed ONNX install triggered native browser dialog: {dialogs}"
        assert img_err.is_visible(), "Failed ONNX install did not make #sec-image-models #imgerror visible"
        err_text = img_err.inner_text().strip()
        assert re.search(r"失败|不可达|error|failed", err_text, re.I), (
            f"Failed ONNX install rendered unexpected #imgerror text: {err_text!r}"
        )

        # 4. Cloud API key 2-click Delete (#ckdel)
        sh.page.locator('.nav-item[data-section="cloud"]').click()
        sh.page.wait_for_selector("#ckdel:not([hidden])")
        sh.clear_calls()
        sh.page.locator("#ckdel").click()
        sh.page.wait_for_timeout(100)
        assert sh.calls("c:cloud:update") == [], (
            "1st click on #ckdel immediately deleted API key without 2-click confirmation!"
        )
        sh.page.locator("#ckdel").click()
        sh.page.wait_for_timeout(150)
        cloud_calls = sh.calls("c:cloud:update")
        assert len(cloud_calls) >= 1 and cloud_calls[-1].get("arg", {}).get("key") is None, (
            f"2nd click on #ckdel did not invoke c:cloud:update({{key: null}}): {cloud_calls}"
        )

        # 5. Skills list: builtin has NO delete button; user skill has 2-click confirmed Delete button
        sh.page.locator('.nav-item[data-section="skills"]').click()
        sh.page.wait_for_selector("#skillslist .profile-card")
        builtin_card = sh.page.locator("#skillslist .profile-card", has_text="office-docs").first
        assert builtin_card.locator("button[data-skill-delete]").count() == 0, (
            "Built-in skill unexpectedly rendered a Delete button!"
        )
        assert builtin_card.locator("button", has_text=re.compile(r"删除|Delete", re.I)).count() == 0, (
            "Built-in skill unexpectedly rendered a Delete button!"
        )

        user_card = sh.page.locator("#skillslist .profile-card", has_text="my-user-skill").first
        del_btn = user_card.locator('button[data-skill-delete="my-user-skill"]')
        if del_btn.count() == 0:
            del_btn = user_card.locator("button", has_text=re.compile(r"删除|Delete", re.I))
        assert del_btn.count() == 1, "User skill card missing confirmed Delete button"
        sh.clear_calls()
        del_btn.first.click()
        sh.page.wait_for_timeout(100)
        assert sh.calls("c:skills:delete") == [], (
            "1st click on user-skill Delete immediately deleted skill without 2-click confirmation!"
        )
        del_btn.first.click()
        sh.page.wait_for_timeout(150)
        del_calls = sh.calls("c:skills:delete")
        assert len(del_calls) >= 1, f"2nd click on user-skill Delete did not invoke c:skills:delete: {del_calls}"
        assert dialogs == [], f"Unexpected native browser dialogs during Settings operations: {dialogs}"
        assert_clean_page(sh, "T2-UX-06")
    finally:
        sh.close()


@register_test(
    "T2-UX-07",
    tier=2,
    feature="F9",
    tags=("V1", "AH-09"),
    title="150s inactivity watchdog does NOT exit while Studio open, cuPlanning, or contextBusy; exits cleanly when idle-pointing",
)
def t2_ux_07(ctx: TestContext) -> None:
    p1, p2 = build_contract_pair(ctx.temp_dir)
    srv = ctx.fresh_ui_server()
    h = ctx.browser().open_overlay(srv, show_ask=True)
    try:
        # 1. Open Studio protects against stale lastInput
        res = h.page.evaluate(
            "async ([a, b]) => await window.zhidian.diff.compare({ fileA: a, fileB: b })",
            [p1, p2],
        )
        assert res and res.get("ok") is True
        h.page.wait_for_selector("#diffstudio:not([hidden])")
        h.clear_calls()
        h.page.evaluate("() => { window.__overlay.S.lastInput = Date.now() - 200000; }")
        h.page.wait_for_timeout(1300)
        assert h.calls("c:exit") == [], "150s watchdog auto-exited while #diffstudio was open!"

        # 2. Close studio, test S.cuPlanning = true
        h.page.locator("#studioback").click()
        h.page.wait_for_timeout(80)
        h.clear_calls()
        h.page.evaluate("() => { window.__overlay.S.cuPlanning = true; window.__overlay.S.lastInput = Date.now() - 200000; }")
        h.page.wait_for_timeout(1300)
        assert h.calls("c:exit") == [], "150s watchdog auto-exited while S.cuPlanning was true!"

        # 3. Test S.contextBusy = true
        h.clear_calls()
        h.page.evaluate(
            "() => { window.__overlay.S.cuPlanning = false; window.__overlay.S.contextBusy = true; window.__overlay.S.lastInput = Date.now() - 200000; }"
        )
        h.page.wait_for_timeout(1300)
        assert h.calls("c:exit") == [], "150s watchdog auto-exited while S.contextBusy was true!"

        # 4. Contrast: when none of those are active, stale pointing auto-exits
        h.clear_calls()
        h.page.evaluate(
            "() => { window.__overlay.S.contextBusy = false; window.__overlay.S.lastInput = Date.now() - 200000; }"
        )
        h.page.wait_for_timeout(1350)
        assert len(h.calls("c:exit")) >= 1, "150s watchdog did not exit when pointing was genuinely idle"
        assert_clean_page(h, "T2-UX-07")
    finally:
        h.close()


@register_test(
    "T2-UX-08",
    tier=2,
    feature="F9",
    tags=("V1", "AH-10", "AH-15"),
    title=".v06-sub zero clipped safety copy & accurate preview wording; zero overflow & #qmatchclip inside #ask at 800x600 & 390x740",
)
def t2_ux_08(ctx: TestContext) -> None:
    srv = ctx.fresh_ui_server()
    target = _basic_target()
    for vw, vh in [(800, 600), (390, 740)]:
        h = ctx.browser().open_overlay(srv, viewport=(vw, vh), show_ask=True)
        try:
            h.emit("layer:identified", target)
            h.page.wait_for_selector("#layercard:not([hidden])")
            toggle = h.page.locator('#layercard [data-direct-cu-toggle="1"]')
            toggle.click()
            h.page.wait_for_timeout(100)

            sub_info = h.page.locator("#layercard .v06-sub").first.evaluate(
                """(el) => ({
                  text: el.textContent || '',
                  title: el.getAttribute('title') || '',
                  whiteSpace: getComputedStyle(el).whiteSpace,
                })"""
            )
            assert sub_info["whiteSpace"] != "nowrap", (
                f".v06-sub must wrap (not nowrap) at {vw}x{vh}: {sub_info}"
            )
            assert "Esc" in sub_info["title"] and "24px" in sub_info["title"], (
                f".v06-sub missing full Esc/24px title tooltip at {vw}x{vh}: {sub_info}"
            )
            assert "Esc" in sub_info["text"] and "24px" in sub_info["text"], (
                f".v06-sub missing Esc/24px kill-switch copy at {vw}x{vh}: {sub_info}"
            )
            assert re.search(r"步骤预览|preview", sub_info["text"], re.I), (
                f".v06-sub missing accurate preview copy ('步骤预览'/'preview') at {vw}x{vh}: {sub_info}"
            )
            assert "自动规划并执行" not in sub_info["text"] and "自动规划并执行" not in sub_info["title"], (
                f".v06-sub still uses inaccurate blind-execution wording: {sub_info}"
            )

            ask_box = h.page.locator("#ask").bounding_box()
            clip_box = h.page.locator("#qmatchclip").bounding_box()
            assert ask_box is not None and clip_box is not None, (
                f"#ask or #qmatchclip missing/hidden at {vw}x{vh}: ask={ask_box} clip={clip_box}"
            )
            assert_fits_viewport(ask_box, vw, vh, f"#ask at {vw}x{vh}")
            assert_no_horizontal_overflow(h.page, "#ask")
            assert clip_box["x"] >= ask_box["x"] - 1.5 and clip_box["x"] + clip_box["width"] <= ask_box["x"] + ask_box["width"] + 1.5, (
                f"#qmatchclip escaped #ask horizontally at {vw}x{vh}: clip={clip_box} ask={ask_box}"
            )
            assert clip_box["y"] >= ask_box["y"] - 1.5 and clip_box["y"] + clip_box["height"] <= ask_box["y"] + ask_box["height"] + 2.0, (
                f"#qmatchclip escaped #ask vertically at {vw}x{vh}: clip={clip_box} ask={ask_box}"
            )
            assert_clean_page(h, f"T2-UX-08 {vw}x{vh}")
        finally:
            h.close()


@register_test(
    "T2-UX-09",
    tier=2,
    feature="F6",
    tags=("V1", "AH-10"),
    title="Empty #q + Single Step refuses fabricated dummy click (0 c:cu:plan); Autonomous requires inline 2-click confirmation",
)
def t2_ux_09(ctx: TestContext) -> None:
    srv = ctx.fresh_ui_server()
    target = _basic_target()
    srv.post_json("/__control/state", {"lastLayerTarget": target})
    h = ctx.browser().open_overlay(srv, show_ask=True)
    try:
        h.emit("layer:identified", target)
        h.page.wait_for_selector("#layercard:not([hidden])")
        h.page.locator("#q").fill("")
        h.page.evaluate(
            "() => { document.getElementById('toasts')?.replaceChildren(); document.getElementById('q')?.blur(); }"
        )
        assert h.page.evaluate("() => document.activeElement?.id || ''") != "q", (
            "Precondition failed: #q should be blurred before clicking Single Step"
        )
        h.clear_calls()

        step_btn = h.page.locator("#layercard button", has_text=re.compile(r"单步预览|Single Step", re.I))
        assert step_btn.count() >= 1, "Missing Single Step preview button in #layercard"
        step_btn.first.click()
        h.page.wait_for_timeout(120)
        assert h.calls("c:cu:plan") == [], (
            f"Empty #q + Single Step fabricated a dummy c:cu:plan call: {h.calls('c:cu:plan')}"
        )
        toast_loc = h.page.locator("#toasts .toast")
        toast_visible = toast_loc.count() >= 1 and toast_loc.first.is_visible() and bool(toast_loc.first.inner_text().strip())
        q_focused = h.page.evaluate("() => document.activeElement?.id") == "q"
        assert toast_visible or q_focused, (
            f"Empty #q + Single Step silently returned with zero user feedback (toast_visible={toast_visible}, q_focused={q_focused})!"
        )

        # Autonomous requires 2-click confirmation with non-empty instruction
        h.page.locator("#q").fill("在搜索框输入 Q4 财报并回车")
        auto_btn = h.page.locator("#layercard button", has_text=re.compile(r"自主操控|Autonomous", re.I))
        assert auto_btn.count() >= 1, "Missing Autonomous button in #layercard"
        h.clear_calls()
        auto_btn.first.click()
        h.page.wait_for_timeout(120)
        assert h.calls("c:cu:autonomous") == [], (
            "1st click on Autonomous immediately launched c:cu:autonomous without 2-click confirmation!"
        )
        auto_btn = h.page.locator("#layercard button", has_text=re.compile(r"确认.*自主|自主操控|Confirm.*Autonomous|Autonomous", re.I))
        auto_btn.first.click()
        h.page.wait_for_timeout(180)
        assert len(h.calls("c:cu:autonomous")) >= 1, (
            f"2nd click on Autonomous did not invoke c:cu:autonomous: {h.calls()}"
        )
        assert_clean_page(h, "T2-UX-09")
    finally:
        h.close()


@register_test(
    "T2-UX-10",
    tier=2,
    feature="F7",
    tags=("V1", "AH-13"),
    title="#orgcard Custom Rule submits on Enter & disables Apply when 0 files checked; #cuplan Skill form submits on Enter",
)
def t2_ux_10(ctx: TestContext) -> None:
    d = ctx.temp_dir / "org-files"
    d.mkdir(parents=True, exist_ok=True)
    files = []
    for name in ["Q4预算.xlsx", "合同草案.docx", "设计图.png"]:
        p = d / name
        p.write_text("demo", encoding="utf-8")
        files.append(str(p))

    srv = ctx.fresh_ui_server()
    h = ctx.browser().open_overlay(srv, show_ask=True)
    try:
        res = h.page.evaluate("async (fs) => await window.zhidian.organize.plan({ files: fs })", files)
        assert res and res.get("ok") is True
        h.page.wait_for_selector("#orgcard:not([hidden])")

        # 1. Custom Rule input submits on Enter
        custom_btn = h.page.locator("#orgcard button", has_text=re.compile(r"自定义|Custom", re.I)).first
        custom_btn.click()
        h.page.wait_for_selector("#orgcard input.st-input, #orgcard input[type='text']")
        rule_in = h.page.locator("#orgcard input.st-input, #orgcard input[type='text']").first
        h.clear_calls()
        rule_in.click()
        rule_in.fill("按季度归档")
        rule_in.press("Enter")
        h.page.wait_for_timeout(180)
        plan_calls = h.calls("c:organize:plan")
        assert len(plan_calls) >= 1 and plan_calls[-1].get("arg", {}).get("customRule") == "按季度归档", (
            f"Enter in #orgcard Custom Rule did not submit c:organize:plan: {plan_calls}"
        )

        # 2. Uncheck all files -> Apply button disabled
        cbs = h.page.locator('#orgcard .org-row input[type="checkbox"]')
        cnt = cbs.count()
        assert cnt >= 3, f"Expected >= 3 organize rows, got {cnt}"
        for i in range(cnt):
            if cbs.nth(i).is_checked():
                cbs.nth(i).uncheck()
        h.page.wait_for_timeout(80)
        apply_btn = h.page.locator("#orgcard button", has_text=re.compile(r"确认移动整理|Apply Moves", re.I)).first
        assert apply_btn.is_disabled(), "#orgcard Apply button remained enabled when 0 files were checked!"

        # 3. #cuplan .cu-skill-form submits on Enter
        h.page.locator("#studioback").click()
        h.page.wait_for_timeout(80)
        wf = h.page.evaluate(
            "async (t) => await window.zhidian.computerUse.planWorkflow({ target: t, instruction: '回车保存技能测试' })",
            _basic_target(),
        )
        assert wf and wf.get("ok") is True
        h.page.wait_for_selector("#cuplan:not([hidden])")
        h.page.locator("#cuplan button", has_text=re.compile(r"沉淀.*Skill|Save.*Skill", re.I)).first.click()
        h.page.wait_for_selector("#cuplan .cu-skill-form input")
        h.clear_calls()
        skill_in = h.page.locator("#cuplan .cu-skill-form input").first
        skill_in.click()
        skill_in.fill("enter-saved-skill")
        skill_in.press("Enter")
        h.page.wait_for_timeout(180)
        save_calls = h.calls("c:skills:save")
        assert len(save_calls) >= 1, f"Enter in .cu-skill-form did not invoke c:skills:save: {save_calls}"
        assert_clean_page(h, "T2-UX-10")
    finally:
        h.close()


@register_test(
    "T2-UX-11",
    tier=2,
    feature="F6",
    tags=("V1", "AH-03"),
    title="Server-side ComputerUseController.updateWorkflowStep re-evaluates classifyRisk, blocks risk downgrade & rejects consumed steps",
)
def t2_ux_11(ctx: TestContext) -> None:
    raw_plan = json.dumps(
        {
            "steps": [
                {"kind": "mouse_click", "x": 150, "y": 150, "reason": "普通点击"},
                {"kind": "key_hotkey", "keys": "Ctrl+S", "reason": "普通保存"},
                {"kind": "key_hotkey", "keys": "Alt+F4", "risk": "high", "reason": "高危关闭"},
            ]
        },
        ensure_ascii=False,
    )
    res = ctx.bridge.call(
        "v1:cuUpdateWorkflowStep",
        {
            "target": _basic_target(),
            "instruction": "安全风险重算验证",
            "rawPlanJson": raw_plan,
            "executeStepIndex": 0,
            "patches": [
                {"stepIndex": 1, "patch": {"keys": "Alt+F4"}},
                {"stepIndex": 2, "patch": {"keys": "Ctrl+S"}},
                {"stepIndex": 0, "patch": {"enabled": False}},
            ],
        },
    )
    assert res["executedCount"] == 1
    p_escalate, p_downgrade, p_consumed = res["patchResults"]
    assert p_escalate.get("ok") is True and p_escalate["step"]["risk"] == "high" and p_escalate["step"]["requiresConfirm"] is True, (
        f"Editing step 1 to Alt+F4 did not escalate risk to high: {p_escalate}"
    )
    assert p_downgrade.get("ok") is True and p_downgrade["step"]["risk"] == "high", (
        f"High-risk step 2 was improperly downgraded to {p_downgrade['step']['risk']!r}!"
    )
    assert p_consumed.get("ok") is False, f"Already-executed step 0 was allowed to be mutated: {p_consumed}"
