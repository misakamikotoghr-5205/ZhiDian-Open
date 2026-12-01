"""Tier 1 Feature Coverage — v1.0 Layered NL Desktop Control & Anti-Human-UX Contracts (T1-UX-01..08)."""
from __future__ import annotations

import json
import re
from pathlib import Path

from ..lib.browser import (
    assert_clean_page,
    assert_single_active_studio,
    require_dom_element,
)
from ..lib.fixtures import build_contract_pair, build_financial_rows, build_xlsx
from ..lib.runner_core import TestContext, register_test


def _stacked_layers_payload() -> dict:
    layer1 = {
        "hwnd": "0x1001",
        "windowId": 1001,
        "pid": 3100,
        "app": "Chrome",
        "title": "产品需求文档 - Google Chrome",
        "layerIndex": 0,
        "windowBounds": {"x": 0, "y": 0, "w": 1200, "h": 700},
        "visibleRatio": 1.0,
        "rawOverlapRatio": 1.0,
        "fullyOccluded": False,
        "files": ["/tmp/layer1-stale-report.docx"],
        "fileNames": ["layer1-stale-report.docx"],
        "fileKinds": ["docx"],
    }
    layer2 = {
        "hwnd": "0x2002",
        "windowId": 2002,
        "pid": 4210,
        "app": "Code",
        "title": "ZhiDian - package.json",
        "layerIndex": 1,
        "windowBounds": {"x": 80, "y": 40, "w": 1000, "h": 620},
        "visibleRatio": 0.0,
        "rawOverlapRatio": 1.0,
        "fullyOccluded": True,
        "files": [],
        "fileNames": [],
        "fileKinds": [],
    }
    return {
        "id": "tgt-stacked-01",
        "primary": layer1,
        "layersHit": [layer1],
        "occludedBy": [],
        "overlappingLayers": [layer1, layer2],
        "files": list(layer1["files"]),
        "fileNames": list(layer1["fileNames"]),
        "fileKinds": list(layer1["fileKinds"]),
        "fileSource": "active-doc",
        "displayOriginPx": {"x": 0, "y": 0},
        "displayScale": 1,
    }


@register_test(
    "T1-UX-01",
    tier=1,
    feature="F6",
    tags=("V1", "AH-05"),
    title="Stacked-window overlappingLayers (100%-occluded Layer #2) + .layer-switch c:layer:select + file strip & c:config non-revert",
)
def t1_ux_01(ctx: TestContext) -> None:
    # 1. Pure-Node resolveWindowLayer includes 100%-occluded Layer #2 in overlappingLayers
    layers = [
        {
            "hwnd": "0x1001",
            "windowId": 1001,
            "pid": 3100,
            "app": "Chrome",
            "title": "Front Browser",
            "bounds": {"x": 0, "y": 0, "w": 1000, "h": 700},
            "layerIndex": 0,
        },
        {
            "hwnd": "0x2002",
            "windowId": 2002,
            "pid": 4210,
            "app": "Code",
            "title": "Occluded Editor - package.json",
            "bounds": {"x": 100, "y": 80, "w": 800, "h": 540},
            "layerIndex": 1,
        },
    ]
    res = ctx.bridge.call(
        "v1:resolveWindowLayer",
        {"box": {"x": 200, "y": 150, "w": 220, "h": 140}, "layers": layers},
    )["result"]
    assert res.get("found") is True, f"resolveWindowLayer did not match front layer: {res}"
    assert res["primary"]["app"] == "Chrome"
    overlapping = res.get("overlappingLayers") or []
    occluded_hits = [l for l in overlapping if l.get("app") == "Code"]
    assert len(occluded_hits) == 1, f"100%-occluded Layer #2 missing from overlappingLayers: {overlapping}"
    assert occluded_hits[0].get("fullyOccluded") is True
    assert float(occluded_hits[0].get("rawOverlapRatio", 0)) > 0.9

    # 2. Chromium .layer-switch UI switches to Layer #2, invokes c:layer:select, strips stale files, survives c:config
    srv = ctx.fresh_ui_server()
    target = _stacked_layers_payload()
    srv.post_json("/__control/state", {"lastLayerTarget": target})
    h = ctx.browser().open_overlay(srv, show_ask=True)
    try:
        h.emit("layer:identified", target)
        h.page.wait_for_selector("#layercard:not([hidden])")
        sel = h.page.locator("#layercard select.layer-switch")
        assert sel.count() == 1, "Expected .layer-switch dropdown in #layercard for multi-layer target"
        opts = sel.locator("option")
        assert opts.count() == 2, f"Expected 2 stacked options, got {opts.count()}"

        h.clear_calls()
        second_val = opts.nth(1).get_attribute("value")
        assert second_val is not None
        sel.select_option(second_val)
        h.page.wait_for_timeout(150)

        select_calls = h.calls("c:layer:select")
        assert len(select_calls) >= 1, f"Switching .layer-switch must invoke c:layer:select; calls={h.calls()}"
        card_text = h.page.locator("#layercard").inner_text()
        assert "Code" in card_text, f"#layercard did not switch primary to Code: {card_text}"
        assert "layer1-stale-report.docx" not in card_text, f"Stale Layer #1 filename leaked into Layer #2 card: {card_text}"
        state_files = h.page.evaluate("() => window.__overlay.S.layerTarget?.files || []")
        assert state_files == [], f"Stale Layer #1 files remained on S.layerTarget after layer switch: {state_files}"

        # Emitting a config update with old Layer #1 lastLayer must NOT revert Layer #2 selection
        h.emit("config", {"lastLayer": target})
        h.page.wait_for_timeout(100)
        after_app = h.page.evaluate("() => window.__overlay.S.layerTarget?.primary?.app || ''")
        assert after_app == "Code", f"c:config reverted switched layer back to {after_app!r}"
        assert_clean_page(h, "T1-UX-01")
    finally:
        h.close()


@register_test(
    "T1-UX-02",
    tier=1,
    feature="F6",
    tags=("V1", "AH-06"),
    title="parseDesktopActionIntent + parseStudioIntent active-doc routing, backward-compat hasFiles guard, Office/Q&A/@1 exclusions",
)
def t1_ux_02(ctx: TestContext) -> None:
    positives = [
        "把版本号改成 1.0.0 并保存",
        "帮我回复：好的马上到",
        "在搜索框输入 Q4 财报并回车",
        "按 Ctrl+S",
        "按回车",
        "帮我点发送",
        "滚动到底部",
        "click the Send button",
    ]
    for prompt in positives:
        r = ctx.bridge.call(
            "v1:desktopActionIntent",
            {"text": prompt, "opts": {"hasLayerTarget": True, "hasFiles": True, "allowWithActiveDoc": True}},
        )
        assert r["result"] is True, f"Expected desktop action intent True with allowWithActiveDoc for {prompt!r}"

    # parseStudioIntent with active doc opts routes to 'cu'
    st = ctx.bridge.call(
        "f1:studioIntent",
        {
            "text": "把版本号改成 1.0.0 并保存",
            "files": ["/tmp/package.json"],
            "opts": {"hasLayerTarget": True, "allowWithActiveDoc": True},
        },
    )["result"]
    assert st and st.get("studio") == "cu", f"Expected studio=='cu' for active-doc editor command, got {st}"

    # Strict backward compatibility (v06-9b-and-policy.test.js:532): hasFiles:true WITHOUT allowWithActiveDoc === False
    compat = ctx.bridge.call(
        "v1:desktopActionIntent",
        {"text": "帮我回复：好的", "opts": {"hasLayerTarget": True, "hasFiles": True}},
    )
    assert compat["result"] is False, "Backward-compat broken: hasFiles:true without allowWithActiveDoc must return False"

    # Negative Office/file verbs & prose/safety Q&A & @1/@2 must return False even with allowWithActiveDoc:true
    negatives = [
        "把这个文件转成 PDF",
        "合并成 PDF",
        "润色文档",
        "把这段话改成正式语气",
        "点击这个按钮会怎样",
        "回复这句话合适吗",
        "change this tone to formal",
        "enter key is broken",
        "核对 @1 和 @2 的差异",
    ]
    for prompt in negatives:
        r = ctx.bridge.call(
            "v1:desktopActionIntent",
            {"text": prompt, "opts": {"hasLayerTarget": True, "hasFiles": True, "allowWithActiveDoc": True}},
        )
        assert r["result"] is False, f"False positive desktop action intent for {prompt!r}"


@register_test(
    "T1-UX-03",
    tier=1,
    feature="F6",
    tags=("V1", "AH-06"),
    title="Purple AI Control toggle ([data-direct-cu-toggle='1']) routes NL prompts to planWorkflow + continuous #cuplan replanning",
)
def t1_ux_03(ctx: TestContext) -> None:
    srv = ctx.fresh_ui_server()
    target = {
        "id": "tgt-editor-03",
        "primary": {
            "hwnd": "0x3003",
            "windowId": 3003,
            "pid": 4210,
            "app": "Code",
            "title": "ZhiDian - package.json",
            "layerIndex": 0,
            "windowBounds": {"x": 100, "y": 60, "w": 900, "h": 620},
        },
        "overlappingLayers": [],
        "displayOriginPx": {"x": 0, "y": 0},
        "displayScale": 1,
    }
    srv.post_json("/__control/state", {"lastLayerTarget": target})
    h = ctx.browser().open_overlay(srv, show_ask=True)
    try:
        h.emit("layer:identified", target)
        h.page.wait_for_selector("#layercard:not([hidden])")
        toggle = h.page.locator('#layercard [data-direct-cu-toggle="1"]')
        assert toggle.count() == 1, "Missing purple AI Control toggle [data-direct-cu-toggle='1']"
        toggle.click()
        h.page.wait_for_timeout(80)
        assert "active" in (toggle.get_attribute("class") or ""), "Toggle button did not gain .active class"
        assert h.page.evaluate("() => Boolean(window.__overlay.S.processControlMode)") is True

        # Verify the prompt is genuinely NOT auto-routed without purple AI Control lock
        lock_prompt = "帮我看看右侧面板的当前状态"
        auto_check = ctx.bridge.call(
            "v1:desktopActionIntent",
            {"text": lock_prompt, "opts": {"hasLayerTarget": True}},
        )
        assert auto_check["result"] is False, (
            f"Precondition failed: {lock_prompt!r} must return False from parseDesktopActionIntent"
        )
        studio_check = ctx.bridge.call(
            "f1:studioIntent",
            {"text": lock_prompt, "files": [], "opts": {"hasLayerTarget": True}},
        )
        assert studio_check["result"] is None, (
            f"Precondition failed: {lock_prompt!r} must return None from parseStudioIntent"
        )

        h.clear_calls()
        h.page.locator("#q").fill(lock_prompt)
        h.page.locator("#q").press("Enter")
        h.page.wait_for_selector("#cuplan:not([hidden])")
        assert_single_active_studio(h.page, "#cuplan")
        plan_calls_1 = h.calls("c:cu:planWorkflow")
        assert len(plan_calls_1) == 1, f"Expected 1 c:cu:planWorkflow call under AI Control lock, got {plan_calls_1}"
        assert lock_prompt in str(plan_calls_1[0].get("arg", "")), (
            f"c:cu:planWorkflow did not receive locked NL prompt: {plan_calls_1}"
        )
        assert h.calls("c:ask") == [], f"Locked AI Control mode leaked prompt to c:ask: {h.calls('c:ask')}"

        # Continuous replanning inside open #cuplan via #q
        h.page.locator("#q").fill("顺便打开终端跑一次测试")
        h.page.locator("#q").press("Enter")
        h.page.wait_for_timeout(200)
        plan_calls_2 = h.calls("c:cu:planWorkflow")
        assert len(plan_calls_2) >= 2, f"Expected continuous replanning inside #cuplan to invoke c:cu:planWorkflow again: {plan_calls_2}"
        assert "测试" in str(plan_calls_2[-1].get("arg", ""))
        assert_clean_page(h, "T1-UX-03")
    finally:
        h.close()


@register_test(
    "T1-UX-04",
    tier=1,
    feature="F6",
    tags=("V1", "AH-03"),
    title="#cuplan shows target app/PID/title, actual st.text & st.keys, per-step enable/skip & run buttons, and unique Skill slug",
)
def t1_ux_04(ctx: TestContext) -> None:
    srv = ctx.fresh_ui_server()
    h = ctx.browser().open_overlay(srv, show_ask=True)
    try:
        require_dom_element(h.page, "#cuplan", "M1")
        target = {
            "primary": {
                "hwnd": "0x4004",
                "windowId": 4004,
                "pid": 5321,
                "app": "Code",
                "title": "ZhiDian-Release - package.json",
                "layerIndex": 1,
                "windowBounds": {"x": 120, "y": 40, "w": 920, "h": 620},
            },
            "displayOriginPx": {"x": 0, "y": 0},
            "displayScale": 1,
        }
        raw_plan = json.dumps(
            {
                "steps": [
                    {"kind": "mouse_click", "x": 200, "y": 210, "reason": "定位版本号行"},
                    {"kind": "key_type", "text": "1.0.0-final", "reason": "写入新版本号"},
                    {"kind": "key_hotkey", "keys": "Ctrl+S", "reason": "保存配置文件"},
                ]
            },
            ensure_ascii=False,
        )
        res = h.page.evaluate(
            "async ([t, raw]) => await window.zhidian.computerUse.planWorkflow({ target: t, instruction: '升级发布版本号并保存', rawPlanJson: raw })",
            [target, raw_plan],
        )
        assert res and res.get("ok") is True, f"planWorkflow failed: {res}"
        h.page.wait_for_selector("#cuplan:not([hidden])")

        # 1. Header shows target app, PID, and window title
        plan_text = h.page.locator("#cuplan").inner_text()
        assert "Code" in plan_text, f"#cuplan missing target app 'Code': {plan_text}"
        assert "5321" in plan_text, f"#cuplan missing target PID '5321': {plan_text}"
        assert "package.json" in plan_text or "ZhiDian-Release" in plan_text, (
            f"#cuplan missing target window title: {plan_text}"
        )

        # 2. Step rows show actual st.text & st.keys alongside st.reason
        step1_text = h.page.locator('#cuplan [data-step-index="1"]').inner_text()
        assert "1.0.0-final" in step1_text and "写入新版本号" in step1_text, (
            f"Step 1 must display BOTH st.text and st.reason, got: {step1_text!r}"
        )
        step2_text = h.page.locator('#cuplan [data-step-index="2"]').inner_text()
        assert "Ctrl+S" in step2_text and "保存配置文件" in step2_text, (
            f"Step 2 must display BOTH st.keys and st.reason, got: {step2_text!r}"
        )

        # 3. Per-step enable/skip checkbox invokes c:cu:updateWorkflowStep
        h.clear_calls()
        cb0 = h.page.locator('#cuplan [data-step-index="0"] input[type="checkbox"]')
        assert cb0.count() == 1, "Expected per-step enable/skip checkbox inside [data-step-index='0']"
        cb0.uncheck()
        h.page.wait_for_timeout(150)
        upd_calls = h.calls("c:cu:updateWorkflowStep")
        assert len(upd_calls) >= 1, f"Unchecking step checkbox did not invoke c:cu:updateWorkflowStep: {h.calls()}"
        assert upd_calls[-1]["arg"].get("enabled") is False

        # 4. Per-step run button invokes c:cu:runWorkflowStep
        h.clear_calls()
        run_btn = h.page.locator('#cuplan [data-step-index="1"] button', has_text=re.compile(r"执行|单步|run", re.I))
        assert run_btn.count() >= 1, "Expected per-step Run button inside [data-step-index='1']"
        run_btn.first.click()
        h.page.wait_for_timeout(150)
        run_calls = h.calls("c:cu:runWorkflowStep")
        assert len(run_calls) >= 1, f"Clicking per-step Run did not invoke c:cu:runWorkflowStep: {h.calls()}"

        # 5. Save-as-Skill generates non-hardcoded unique slug (not literal 'custom-workflow')
        skill_btn = h.page.locator("#cuplan button", has_text=re.compile(r"沉淀.*Skill|Save.*Skill", re.I))
        assert skill_btn.count() >= 1, "Missing Save-as-Skill button in #cuplan"
        skill_btn.first.click()
        h.page.wait_for_selector("#cuplan .cu-skill-form input")
        slug_val = h.page.locator("#cuplan .cu-skill-form input").first.input_value().strip()
        assert slug_val != "", "Save-as-Skill generated an empty slug"
        assert slug_val != "custom-workflow", "Save-as-Skill still hardcodes literal 'custom-workflow' slug"
        assert_clean_page(h, "T1-UX-04")
    finally:
        h.close()


@register_test(
    "T1-UX-05",
    tier=1,
    feature="F4",
    tags=("V1", "AH-12"),
    title="#sheetstudio Undo/Reset invokes c:sheetstudio:undo & restores filtered rows; 70-row XLSX shows explicit >60 truncation notice",
)
def t1_ux_05(ctx: TestContext) -> None:
    xlsx_small = build_xlsx(
        ctx.bridge,
        ctx.temp_dir / "fin-small.xlsx",
        [{"name": "财务", "rows": build_financial_rows()}],
    )
    # 1. Pure-Node SheetStudioService.undo() verification
    nb = ctx.bridge.call("v1:sheetStudioUndo", {"filePath": xlsx_small, "transformInstruction": "仅看正增长"})
    assert nb["ok"] is True and nb["filteredCount"] < nb["initialCount"] and nb["undoneCount"] == nb["initialCount"], (
        f"SheetStudioService.undo did not restore rows: {nb}"
    )

    # 2. 70-row XLSX fixture for truncation notice check
    big_rows = [["序号", "项目", "金额", "增长"]] + [
        [i, f"条目-{i:02d}", 100 + i, f"+{i % 15 + 1}%"] for i in range(1, 71)
    ]
    xlsx_big = build_xlsx(
        ctx.bridge,
        ctx.temp_dir / "fin-70.xlsx",
        [{"name": "大表", "rows": big_rows}],
    )

    srv = ctx.fresh_ui_server()
    h = ctx.browser().open_overlay(srv, show_ask=True)
    try:
        # Part A: Filter Positive Only -> Undo restores rows via c:sheetstudio:undo
        res = h.page.evaluate("async (fp) => await window.zhidian.sheetstudio.open({ filePath: fp })", xlsx_small)
        assert res and res.get("ok") is True, f"sheetstudio.open failed: {res}"
        h.page.wait_for_selector("#sheetstudio:not([hidden])")
        initial_tr = h.page.locator("#sheetstudio tbody tr").count()
        assert initial_tr == 4, f"Expected 4 initial rows, got {initial_tr}"

        pos_btn = h.page.locator("#sheetstudio button", has_text=re.compile(r"仅看正增长|Positive Only", re.I))
        assert pos_btn.count() >= 1
        pos_btn.first.click()
        h.page.wait_for_timeout(200)
        filtered_tr = h.page.locator("#sheetstudio tbody tr").count()
        assert filtered_tr < initial_tr, f"Positive Only filter did not narrow rows ({filtered_tr} vs {initial_tr})"

        h.clear_calls()
        undo_btn = h.page.locator("#sheetstudio button", has_text=re.compile(r"撤销|重置|还原|undo|reset", re.I))
        assert undo_btn.count() >= 1, "Missing Undo/Reset button in #sheetstudio"
        undo_btn.first.click()
        h.page.wait_for_timeout(200)
        undo_calls = h.calls("c:sheetstudio:undo")
        assert len(undo_calls) >= 1, f"Clicking Sheet Studio Undo did not invoke c:sheetstudio:undo: {h.calls()}"
        restored_tr = h.page.locator("#sheetstudio tbody tr").count()
        assert restored_tr == initial_tr, f"Sheet Studio Undo did not restore rows ({restored_tr} vs {initial_tr})"

        # Part B: 70-row sheet renders explicit >60 row truncation notice
        res2 = h.page.evaluate("async (fp) => await window.zhidian.sheetstudio.open({ filePath: fp })", xlsx_big)
        assert res2 and res2.get("ok") is True, f"sheetstudio.open(70-row) failed: {res2}"
        h.page.wait_for_timeout(150)
        big_tr = h.page.locator("#sheetstudio tbody tr").count()
        assert big_tr == 60, f"Expected 60 visible rows for 70-row sheet, got {big_tr}"
        sheet_text = h.page.locator("#sheetstudio").inner_text()
        assert re.search(r"60[^\d]{1,20}70|70[^\d]{1,20}60", sheet_text), (
            f"#sheetstudio silently truncated 70 rows without mentioning 60 and 70: {sheet_text[-300:]!r}"
        )
        assert_clean_page(h, "T1-UX-05")
    finally:
        h.close()


@register_test(
    "T1-UX-06",
    tier=1,
    feature="F5",
    tags=("V1", "AH-13"),
    title="#diffstudio handles #q prompts (filters high-risk hunks or emits clear feedback without silently swallowing #q)",
)
def t1_ux_06(ctx: TestContext) -> None:
    p1, p2 = build_contract_pair(ctx.temp_dir)
    srv = ctx.fresh_ui_server()
    h = ctx.browser().open_overlay(srv, show_ask=True)
    try:
        res = h.page.evaluate(
            "async ([a, b]) => await window.zhidian.diff.compare({ fileA: a, fileB: b })",
            [p1, p2],
        )
        assert res and res.get("ok") is True
        h.page.wait_for_selector("#diffstudio:not([hidden])")
        total_cards = h.page.locator("#diffstudio .diff-card").count()
        assert total_cards >= 2, f"Expected >= 2 diff cards, got {total_cards}"

        h.page.locator("#q").fill("只看高风险")
        h.page.locator("#q").press("Enter")
        h.page.wait_for_timeout(180)

        after_cards = h.page.locator("#diffstudio .diff-card").count()
        toasts = h.page.locator("#toasts .toast").all_inner_texts()
        q_val = h.page.locator("#q").input_value()
        filtered_ok = after_cards > 0 and after_cards < total_cards and "15%" in h.page.locator("#diffstudio").inner_text()
        feedback_ok = len(toasts) > 0 and q_val == "只看高风险"
        assert filtered_ok or feedback_ok, (
            f"#diffstudio swallowed #q prompt silently! cards={total_cards}->{after_cards}, toasts={toasts}, q={q_val!r}"
        )
        assert_clean_page(h, "T1-UX-06")
    finally:
        h.close()


@register_test(
    "T1-UX-07",
    tier=1,
    feature="F8",
    tags=("V1", "AH-11"),
    title="Safe Auto-Archive opt-in: DEFAULTS.archive.enabled===false, changeCategory() extends expiresAt, settings checkboxes unchecked",
)
def t1_ux_07(ctx: TestContext) -> None:
    # 1. Real src/main/settings.js default archive.enabled === False
    defaults = ctx.bridge.call("v1:settingsDefaults")
    assert defaults["archive"]["enabled"] is False, (
        f"Expected DEFAULTS.archive.enabled === False (explicit opt-in), got {defaults['archive']}"
    )

    # 2. AutoArchiver.changeCategory() extends expiresAt & emits pending-updated
    work_dir = ctx.archive_work_dir()
    src_file = work_dir / "客户合同草案.txt"
    src_file.write_text("合同内容草案", encoding="utf-8")
    arch_res = ctx.bridge.call(
        "v1:archiverChangeCategory",
        {
            "rootDir": str(work_dir / "ArchiveRoot"),
            "historyFile": str(work_dir / "history.json"),
            "filePath": str(src_file),
            "countdownSec": 2,
            "waitMs": 350,
            "newCategory": "合同协议",
        },
    )
    assert arch_res["updatedCategory"] == "合同协议"
    assert arch_res["updatedExpiresAt"] > arch_res["initialExpiresAt"], (
        f"changeCategory did not extend countdown timer: initial={arch_res['initialExpiresAt']} updated={arch_res['updatedExpiresAt']}"
    )
    assert len(arch_res["pendingUpdatedEvents"]) >= 1, "changeCategory did not emit pending-updated event"

    # 3. Chromium settings.html leaves both checkboxes unchecked when archive.enabled is False OR undefined
    srv = ctx.fresh_ui_server()
    srv.post_json("/__control/state", {"archiveCfg": {"enabled": False}})
    sh = ctx.browser().open_settings(srv, hash_fragment="archive")
    try:
        assert sh.page.locator("#archiveenabled_quick").is_checked() is False, (
            "#archiveenabled_quick checked when archive.enabled=false"
        )
        assert sh.page.locator("#archiveenabled").is_checked() is False, (
            "#archiveenabled checked when archive.enabled=false"
        )
        # Emit settings:changed with archive.enabled omitted (undefined) -> strict Boolean(enabled) must remain False!
        sh.page.evaluate(
            """async () => {
              const cur = await window.zhidian.settings.get();
              const clone = structuredClone(cur);
              delete clone.archive.enabled;
              window.__zdEmit('settings:changed', clone);
            }"""
        )
        sh.page.wait_for_timeout(120)
        assert sh.page.locator("#archiveenabled_quick").is_checked() is False, (
            "#archiveenabled_quick defaulted to checked when archive.enabled was undefined"
        )
        assert sh.page.locator("#archiveenabled").is_checked() is False, (
            "#archiveenabled defaulted to checked when archive.enabled was undefined"
        )
        assert_clean_page(sh, "T1-UX-07")
    finally:
        sh.close()


@register_test(
    "T1-UX-08",
    tier=1,
    feature="F6",
    tags=("V1", "AH-01"),
    title="Live Esc Emergency Stop: ComputerUseController beforeStep/afterStep & emergencyStop + main.js refcounted Escape audit + idle Escape",
)
def t1_ux_08(ctx: TestContext) -> None:
    target = {
        "primary": {
            "hwnd": "0x5005",
            "windowId": 5005,
            "pid": 6010,
            "app": "Code",
            "title": "Editor",
            "layerIndex": 0,
            "windowBounds": {"x": 0, "y": 0, "w": 1200, "h": 700},
        }
    }
    raw_plan = json.dumps(
        {
            "steps": [
                {"kind": "mouse_click", "x": 200, "y": 200, "reason": "点击弹窗"},
                {"kind": "key_hotkey", "keys": "Esc", "reason": "按 Esc 关闭弹窗"},
            ]
        },
        ensure_ascii=False,
    )
    audit = ctx.bridge.call(
        "v1:cuEscapeHookAudit",
        {"target": target, "instruction": "关闭弹窗", "rawPlanJson": raw_plan},
    )
    assert len(audit["beforeCalls"]) >= 2 and len(audit["afterCalls"]) >= 2, (
        f"ComputerUseController did not invoke beforeStep/afterStep hooks: {audit}"
    )
    assert any(c.get("keys") == "Esc" for c in audit["beforeCalls"]), (
        f"beforeStep did not receive deliberate Esc step: {audit['beforeCalls']}"
    )
    assert any(c.get("keys") == "Esc" for c in audit["afterCalls"]), (
        f"afterStep did not receive deliberate Esc step: {audit['afterCalls']}"
    )
    executed = audit["executed"]
    assert len(executed) == 2, f"Expected 2 executed steps, got {executed}"
    assert executed[0]["guardStatus"]["registered"] is True and executed[0]["guardStatus"]["suspendCount"] == 0, (
        f"Global Escape was NOT armed during normal mouse_click step: {executed[0]}"
    )
    assert executed[1]["keys"] == "Esc" and executed[1]["guardStatus"]["registered"] is False and executed[1]["guardStatus"]["suspendCount"] == 1, (
        f"Global Escape was NOT suspended during deliberate key_hotkey:Esc step: {executed[1]}"
    )

    ga = audit["guardAudit"]
    assert ga["unregisterAllCalls"] == 0, f"createCuEscapeGuard called forbidden unregisterAll(): {ga}"
    assert ga["escapeRegisterCalls"] >= 2 and ga["escapeUnregisterCalls"] >= 2, (
        f"createCuEscapeGuard missing register/unregister('Escape') symmetry: {ga}"
    )
    assert ga["statusAfterFinally"] == {"activeCount": 0, "suspendCount": 0, "registered": False}, (
        f"withEscapeStop did not disarm in finally: {ga['statusAfterFinally']}"
    )
    assert ga["statusAfterError"] == {"activeCount": 0, "suspendCount": 0, "registered": False}, (
        f"withEscapeStop did not disarm after thrown error: {ga['statusAfterError']}"
    )
    assert ga["statusAfterReregActive"]["registered"] is True and ga["statusAfterReregIdle"]["registered"] is False, (
        f"onHotkeysReregistered() failed active/idle symmetry: {ga}"
    )
    assert ga["statusAfterPaused"]["registered"] is False, f"onPaused() did not disarm Escape: {ga}"
    assert ga["statusAfterTrigger"]["registered"] is False and ga["guardTriggersCount"] == 1, (
        f"Escape trigger callback did not disarm & invoke onTrigger: {ga}"
    )
    assert ga["statusAfterDisarmAll"] == {"activeCount": 0, "suspendCount": 0, "registered": False}, (
        f"disarmAll() did not fully reset guard: {ga['statusAfterDisarmAll']}"
    )

    assert audit["stopRes"].get("aborted") is True and audit["exec2Count"] == 1, (
        f"emergencyStop() did not halt workflow before step 2: {audit['stopRes']} exec={audit['exec2Count']}"
    )
    assert audit["stopped2Count"] >= 1, "emergencyStop() did not emit 'stopped' event"
    ma = audit["mainAudit"]
    assert ma["registersEscape"] is True, "src/main/main.js does not register global Escape shortcut during CU execution"
    assert ma["unregistersEscapeIndividually"] is True, (
        "src/main/main.js must disarm Escape via globalShortcut.unregister('Escape') (never unregisterAll)"
    )
    assert ma["quitDisarmsEscapeGuard"] is True, (
        "src/main/main.js does not invoke cuEscapeGuard.disarmAll() inside app.on('before-quit'/'will-quit')!"
    )
    assert ma["wiresBeforeAfterStepToGuard"] is True, (
        "src/main/main.js does not wire beforeStep/afterStep to cuEscapeGuard"
    )
    assert ma["wiresPausedToGuard"] is True, "src/main/main.js does not call cuEscapeGuard.onPaused() on paused"
    assert ma["wiresHotkeysReregisterToGuard"] is True, "src/main/main.js does not call cuEscapeGuard.onHotkeysReregistered()"

    # Chromium idle-mode Escape invokes c:cu:stop and closes idle confirmation panel
    srv = ctx.fresh_ui_server()
    h = ctx.browser().open_overlay(srv, show_ask=False)
    try:
        h.enter_idle()
        h.emit(
            "cu:preview",
            {
                "id": "prev-esc-01",
                "pausedHighRisk": True,
                "target": target,
                "step": {"kind": "key_hotkey", "keys": "Alt+F4", "risk": "high", "reason": "关闭窗口"},
            },
        )
        h.page.wait_for_selector("#ask:not([hidden])")
        h.clear_calls()
        h.page.keyboard.press("Escape")
        h.page.wait_for_timeout(120)
        stop_calls = h.calls("c:cu:stop")
        assert len(stop_calls) >= 1, f"Pressing Escape in idle mode did not invoke c:cu:stop: {h.calls()}"
        assert h.page.locator("#ask").is_hidden(), "#ask remained visible after idle Escape"
        assert_clean_page(h, "T1-UX-08")
    finally:
        h.close()
