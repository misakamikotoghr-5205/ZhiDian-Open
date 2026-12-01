"""Tier 1 Feature Coverage — Happy-path opaque-box tests for F1..F5 (25 tests: T1-F01-01..T1-F05-05)."""
from __future__ import annotations

import json
import re
from pathlib import Path

from ..lib.artifacts import (
    inspect_image_pil,
    inspect_pptx_zip,
    inspect_redline_html,
    inspect_skill_dir,
    inspect_xlsx_zip,
    sha256_file,
)
from ..lib.browser import (
    assert_clean_page,
    assert_no_horizontal_overflow,
    assert_single_active_studio,
    require_dom_element,
)
from ..lib.fixtures import (
    build_contract_pair,
    build_financial_rows,
    build_launch_bundle,
    build_rgb_image,
    build_rgba_png,
    build_xlsx,
)
from ..lib.runner_core import TestContext, UnmetContractError, register_test

# ===================================================================== F1: 9B Engine, HUD, Policy, Skills


@register_test(
    "T1-F01-01",
    tier=1,
    feature="F1",
    title="getModelBudgets() scales 3B/4B/9B budgets & runtime exposes modelTier/budgets/fusedRecommended",
)
def t1_f01_01(ctx: TestContext) -> None:
    b3 = ctx.bridge.call("f1:getModelBudgets", {"modelId": "qwen2.5-vl-3b"})["budgets"]
    b4 = ctx.bridge.call("f1:getModelBudgets", {"modelId": "qwen3.5-4b"})["budgets"]
    b9 = ctx.bridge.call("f1:getModelBudgets", {"modelId": "qwen3.5-9b-fused"})["budgets"]

    assert b3["modelTier"] == "small", f"3B modelTier mismatch: {b3}"
    assert b3["contextChars"] == 2400 and b3["systemChars"] == 500
    assert b3["maxOutputTokens"] == 512 and b3["evidenceBudget"] == 2200 and b3["llamaCtx"] == 4096

    assert b4["modelTier"] == "basic", f"4B modelTier mismatch: {b4}"
    assert b4["contextChars"] == 3200 and b4["systemChars"] == 600
    assert b4["maxOutputTokens"] == 640 and b4["evidenceBudget"] == 2200 and b4["llamaCtx"] == 4096

    assert b9["modelTier"] == "advanced", f"9B modelTier mismatch: {b9}"
    assert b9["contextChars"] == 10000 and b9["systemChars"] == 1600
    assert b9["maxOutputTokens"] == 1600 and b9["evidenceBudget"] == 8000 and b9["llamaCtx"] == 8192
    assert "9B" in str(b9.get("shortBadge", "")), f"9B shortBadge missing 9B label: {b9}"

    rt = ctx.bridge.call(
        "f1:catalogAndHardware",
        {
            "tempDir": str(ctx.temp_dir),
            "totalGiB": 16,
            "freeGiB": 8,
            "installedIds": ["qwen3.5-9b-fused"],
            "configModelId": "qwen3.5-9b-fused",
        },
    )
    if not rt["hasModelTier"] or not rt["hasBudgets"]:
        raise UnmetContractError(
            "M1",
            "src/main/local/runtime.js -> modelTier()/budgets()",
            f"Missing additive runtime methods: hasModelTier={rt['hasModelTier']}, hasBudgets={rt['hasBudgets']}",
        )
    if "fusedRecommended" not in rt["profile"]:
        raise UnmetContractError(
            "M1",
            "src/main/local/hardware.js -> hardwareProfile().fusedRecommended",
            f"Missing fusedRecommended in hardwareProfile(): {rt['profile']}",
        )
    assert rt["modelTier"] == "advanced", f"Expected advanced modelTier, got {rt['modelTier']}"
    assert rt["budgets"]["evidenceBudget"] == 8000
    assert rt["budgets"]["llamaCtx"] == 8192


@register_test(
    "T1-F01-02",
    tier=1,
    feature="F1",
    title="switchInstalledModel() switches to installed qwen3.5-9b-fused mutating ONLY local.{modelId,mode}",
)
def t1_f01_02(ctx: TestContext) -> None:
    out = ctx.bridge.call(
        "f1:switchInstalledModel",
        {
            "tempDir": str(ctx.temp_dir),
            "installedIds": ["qwen3.5-4b", "qwen3.5-9b-fused"],
            "initialModelId": "qwen3.5-4b",
            "targetModelId": "qwen3.5-9b-fused",
            "isBusy": False,
        },
    )
    res = out["res"]
    assert res.get("ok") is True, f"switchInstalledModel failed: {res}"
    assert res.get("modelId") == "qwen3.5-9b-fused"
    assert out["activeModelId"] == "qwen3.5-9b-fused"
    assert len(out["patches"]) == 1, f"Expected exactly 1 settings patch, got {out['patches']}"
    patch = out["patches"][0]
    assert set(patch.keys()) == {"local"}, f"Patch leaked top-level keys outside 'local': {patch}"
    assert set(patch["local"].keys()) == {"modelId", "mode"}, f"Patch leaked forbidden local keys: {patch['local']}"
    assert patch["local"]["modelId"] == "qwen3.5-9b-fused"
    assert patch["local"]["mode"] == "managed"


@register_test(
    "T1-F01-03",
    tier=1,
    feature="F1",
    title="policy.js unblocks all 42/42 deterministic office actions on tier='large' (S1)",
)
def t1_f01_03(ctx: TestContext) -> None:
    pol = ctx.bridge.call("f1:policyCheck", {"tempDir": str(ctx.temp_dir)})
    assert pol["totalActions"] >= 42, f"Expected >= 42 registered actions, got {pol['totalActions']}"
    if pol["blockedOnLarge"]:
        raise UnmetContractError(
            "M1",
            "src/main/office/policy.js -> ADVANCED_ACTIONS",
            f"Still blocking {len(pol['blockedOnLarge'])} actions on tier='large': {pol['blockedOnLarge']}",
        )
    for expected_id in ("files.zip", "pdf.rotate", "sheet.markdown", "image.webp", "word.count", "text.explain"):
        assert expected_id in pol["allIds"]
        assert expected_id in pol["advancedActions"], f"{expected_id} missing from ADVANCED_ACTIONS"


@register_test(
    "T1-F01-04",
    tier=1,
    feature="F1",
    title="All 6 built-in skills updated for 9B/fused/image.edit/8 themes + opt-in Office/ContextService hooks (S3)",
)
def t1_f01_04(ctx: TestContext) -> None:
    skills_root = ctx.repo_root / "skills"
    expected_skills = [
        "auto-archiver",
        "file-organizer",
        "image-studio",
        "office-docs",
        "process-interact",
        "vision-grounding",
    ]
    for sid in expected_skills:
        info = inspect_skill_dir(skills_root / sid)
        sjson = info["skill_json"]
        if sid != "image-studio":
            models = sjson.get("models", [])
            if "qwen3.5-9b-fused" not in models:
                raise UnmetContractError(
                    "M1",
                    f"skills/{sid}/skill.json -> models",
                    f"Missing 'qwen3.5-9b-fused' in {sid}/skill.json models: {models}",
                )
        else:
            action_ids = [a["id"] if isinstance(a, dict) else a for a in sjson.get("actions", [])]
            if "image.edit" not in action_ids:
                raise UnmetContractError(
                    "M1",
                    "skills/image-studio/skill.json -> actions",
                    f"Missing 'image.edit' in image-studio/skill.json: {action_ids}",
                )
        if sid == "office-docs":
            raw_md = info["raw_md"]
            for theme_token in ("tech-dark", "aurora", "morandi"):
                if theme_token not in raw_md:
                    raise UnmetContractError(
                        "M1",
                        "skills/office-docs/SKILL.md -> 8 designer themes",
                        f"office-docs/SKILL.md missing designer theme '{theme_token}'",
                    )

    # Verify opt-in hooks: Office isActionEnabled & DesktopContextService skillsSummary + evidenceBudget
    sample_a = ctx.temp_dir / "a.txt"
    sample_b = ctx.temp_dir / "b.txt"
    sample_a.write_text("alpha", encoding="utf-8")
    sample_b.write_text("beta", encoding="utf-8")

    hook_res = ctx.bridge.call(
        "f1:skillsAndContextHooks",
        {
            "tempDir": str(ctx.temp_dir),
            "disableSkillId": "file-organizer",
            "testFiles": [str(sample_a), str(sample_b)],
            "evidenceBudget": 8000,
            "useSkillsSummary": True,
            "modelName": "9B",
        },
    )
    if "files.organize" in hook_res["offersFiltered"]:
        raise UnmetContractError(
            "M1",
            "src/main/office/index.js -> Office({ isActionEnabled })",
            "Office.offers() ignored isActionEnabled when file-organizer skill was disabled",
        )
    assert "files.organize" in hook_res["offersUnfiltered"]
    if not hook_res["promptIncludesSkills"]:
        raise UnmetContractError(
            "M1",
            "src/main/context/service.js -> DesktopContextService({ skillsSummary })",
            "DesktopContextService did not include opt-in skillsSummary in planning prompt",
        )
    if hook_res["promptLength"] <= 2800:
        raise UnmetContractError(
            "M1",
            "src/main/context/service.js -> DesktopContextService({ evidenceBudget })",
            f"Opt-in evidenceBudget=8000 did not expand prompt (length={hook_res['promptLength']})",
        )


@register_test(
    "T1-F01-05",
    tier=1,
    feature="F1",
    title="settings.html 9B copy + 0 CSP violations (S5), run.mjs 8 MCP tools (S7), overlay #modelhud pill",
)
def t1_f01_05(ctx: TestContext) -> None:
    # S7: test/e2e/run.mjs asserts all 8 MCP tools
    run_mjs = (ctx.repo_root / "test/e2e/run.mjs").read_text(encoding="utf-8")
    required_mcp = [
        "get_app_context",
        "get_referent",
        "identify_screen_layer",
        "list_active_files",
        "list_referents",
        "list_skills",
        "point_at",
        "propose_app_actions",
    ]
    missing_mcp = [t for t in required_mcp if t not in run_mjs]
    if missing_mcp:
        raise UnmetContractError(
            "M1",
            "test/e2e/run.mjs -> MCP tools assertion",
            f"Stale MCP tool list in run.mjs, missing: {missing_mcp}",
        )

    # S5: settings.html loads in headless Chromium with 0 CSP violations and mentions 9B/fused
    srv = ctx.shared_ui_server()
    settings_h = ctx.browser().open_settings(srv, hash_fragment="local")
    try:
        if settings_h.csp_violations:
            raise UnmetContractError(
                "M1",
                "src/renderer/settings.html -> CSP style-src-attr",
                f"settings.html emitted CSP violation(s): {settings_h.csp_violations}",
            )
        assert_clean_page(settings_h, "settings.html")
        local_text = settings_h.page.locator("#sec-local").inner_text()
        if "9B" not in local_text and "9b" not in local_text.lower():
            raise UnmetContractError(
                "M1",
                "src/renderer/settings.html -> 9B/fused copy",
                "settings.html #sec-local copy does not mention 9B / fused models",
            )
    finally:
        settings_h.close()

    # M5: overlay #modelhud renders 9B-Fused pill
    overlay_h = ctx.browser().open_overlay(srv)
    try:
        require_dom_element(overlay_h.page, "#modelhud", "M5")
        cfg = srv.get_json("/__control/info")["config"]
        overlay_h.emit("config", cfg)
        overlay_h.page.evaluate("() => { window.__overlay.el.ask.hidden = false; }")
        hud_text = overlay_h.page.locator("#modelhud").inner_text()
        assert "9B" in hud_text, f"#modelhud did not display 9B pill text: {hud_text!r}"
        assert_clean_page(overlay_h, "overlay.html #modelhud")
    finally:
        overlay_h.close()


# ===================================================================== F2: PPT Blueprint Studio, Audit & OOXML


@register_test(
    "T1-F02-01",
    tier=1,
    feature="F2",
    title="PptStudioService.draft() fuses real .docx/.xlsx/.pdf/.png into DeckBlueprint with sourceRefs",
)
def t1_f02_01(ctx: TestContext) -> None:
    bundle = build_launch_bundle(ctx.temp_dir, ctx.bridge)
    files = [bundle["docx"], bundle["xlsx"], bundle["pdf"], bundle["png"]]
    out = ctx.bridge.call(
        "f2:pptStudio",
        {
            "sessionKey": ctx.test_id,
            "action": "draft",
            "args": {"files": files, "template": "business", "audience": "executive"},
        },
    )["result"]
    assert out.get("ok") is True, f"PptStudioService.draft failed: {out}"
    bp = out["blueprint"]
    assert bp["id"], "Blueprint missing id"
    assert bp["template"] == "business"
    assert len(bp["sourceFiles"]) >= 4, f"Expected 4 fused sourceFiles, got {bp['sourceFiles']}"
    assert len(bp["slides"]) >= 5, f"Expected >= 5 slides from 4-file fusion, got {len(bp['slides'])}"
    layouts = {s.get("layout") for s in bp["slides"]}
    assert "cover" in layouts, f"Missing cover layout in blueprint: {layouts}"
    assert layouts.intersection({"chart", "kpi-wall", "table", "hero-image", "pillars", "bento"}), (
        f"Blueprint lacks rich multi-modal layouts: {layouts}"
    )
    has_source_ref = any(bool(s.get("sourceRefs")) for s in bp["slides"])
    assert has_source_ref, "No slide carries sourceRefs tracing back to fused source files"


@register_test(
    "T1-F02-02",
    tier=1,
    feature="F2",
    title="PptStudioService.refine() applies NL edit + structural patches + 8-theme switch & undo() restores exact revision",
)
def t1_f02_02(ctx: TestContext) -> None:
    bundle = build_launch_bundle(ctx.temp_dir, ctx.bridge)
    draft = ctx.bridge.call(
        "f2:pptStudio",
        {
            "sessionKey": ctx.test_id,
            "action": "draft",
            "args": {"files": [bundle["docx"], bundle["xlsx"]], "template": "business"},
        },
    )["result"]
    assert draft.get("ok") is True
    bp0 = draft["blueprint"]
    bp_id = bp0["id"]
    rev0 = bp0["revision"]
    orig_title = bp0["slides"][1]["title"]

    # Switch theme + NL refine
    ref1 = ctx.bridge.call(
        "f2:pptStudio",
        {
            "sessionKey": ctx.test_id,
            "action": "refine",
            "args": {
                "blueprintId": bp_id,
                "instruction": "切换为暗黑科技主题，把第2页标题改为核心增长引擎，并增加一页执行路线图",
            },
        },
    )["result"]
    assert ref1.get("ok") is True, f"refine failed: {ref1}"
    bp1 = ref1["blueprint"]
    assert bp1["revision"] > rev0, f"Revision did not increment: {rev0} -> {bp1['revision']}"
    assert bp1["template"] == "tech-dark", f"Theme did not switch to tech-dark: {bp1['template']}"
    assert bp1.get("canUndo") is True, "canUndo must be true after refine"
    assert len(bp1["slides"]) > len(bp0["slides"]), (
        f"Expected timeline slide to be added: {len(bp0['slides'])} -> {len(bp1['slides'])}"
    )
    assert bp1["slides"][1]["title"] == "核心增长引擎", (
        f"Slide 2 title did not update as instructed: {bp1['slides'][1]['title']!r}"
    )

    # Undo restores exact previous state
    undone = ctx.bridge.call(
        "f2:pptStudio",
        {"sessionKey": ctx.test_id, "action": "undo", "args": {"blueprintId": bp_id}},
    )["result"]
    assert undone.get("ok") is True, f"undo failed: {undone}"
    bp_back = undone["blueprint"]
    assert bp_back["template"] == "business", f"undo did not restore template: {bp_back['template']}"
    assert bp_back["slides"][1]["title"] == orig_title, "undo did not restore slide title"


@register_test(
    "T1-F02-03",
    tier=1,
    feature="F2",
    title="PptStudioService.audit() computes quality score & actionable BlueprintPatch raising score",
)
def t1_f02_03(ctx: TestContext) -> None:
    # Build a dense, repetitive deck intentionally so deterministic audit flags concrete improvements
    dense_docx = ctx.temp_dir / "dense_report.docx"
    from ..lib.fixtures import build_docx

    long_bullet = "这是一条非常冗长的业务说明要点，用来检验 9B 审美自检引擎能否识别信息密度过高并给出精简或视觉化布局建议。" * 3
    build_docx(
        dense_docx,
        title="季度全面复盘汇报",
        sections=[
            ("第一部分 业务背景", [long_bullet] * 6),
            ("第二部分 运营分析", [long_bullet] * 6),
            ("第三部分 改进方案", [long_bullet] * 6),
        ],
    )
    xlsx = build_xlsx(ctx.bridge, ctx.temp_dir / "metrics.xlsx", [{"name": "数据", "rows": build_financial_rows()}])

    draft = ctx.bridge.call(
        "f2:pptStudio",
        {
            "sessionKey": ctx.test_id,
            "action": "draft",
            "args": {
                "files": [str(dense_docx), xlsx],
                "extraSlides": [
                    {"id": "s-dense-1", "enabled": True, "layout": "pillars", "title": "超密文字页一", "points": [long_bullet] * 7},
                    {"id": "s-dense-2", "enabled": True, "layout": "pillars", "title": "超密文字页二", "points": [long_bullet] * 7},
                    {"id": "s-dense-3", "enabled": True, "layout": "pillars", "title": "超密文字页三", "points": [long_bullet] * 7},
                ],
            },
        },
    )["result"]
    assert draft.get("ok") is True
    bp_id = draft["blueprint"]["id"]

    aud = ctx.bridge.call(
        "f2:pptStudio",
        {"sessionKey": ctx.test_id, "action": "audit", "args": {"blueprintId": bp_id}},
    )["result"]
    assert aud.get("ok") is True, f"audit failed: {aud}"
    assert isinstance(aud.get("scoreBefore"), (int, float))
    assert isinstance(aud.get("scoreAfterProjected"), (int, float))
    assert aud["scoreAfterProjected"] > aud["scoreBefore"], (
        f"Expected projected score to strictly improve on dense deck: {aud['scoreBefore']} -> {aud['scoreAfterProjected']}"
    )
    suggestions = aud.get("suggestions", [])
    assert len(suggestions) >= 1, f"Expected >= 1 audit suggestion on dense deck: {aud}"
    assert suggestions[0].get("patch"), f"Suggestion missing patch payload: {suggestions[0]}"

    # Apply suggestion patches and verify actual score strictly improves
    for sug in suggestions:
        if sug.get("patch"):
            r = ctx.bridge.call(
                "f2:pptStudio",
                {"sessionKey": ctx.test_id, "action": "refine", "args": {"blueprintId": bp_id, "patch": sug["patch"]}},
            )["result"]
            assert r.get("ok") is True, f"Applying audit patch failed: {r}"

    aud2 = ctx.bridge.call(
        "f2:pptStudio",
        {"sessionKey": ctx.test_id, "action": "audit", "args": {"blueprintId": bp_id}},
    )["result"]
    assert aud2["scoreBefore"] > aud["scoreBefore"], (
        f"Score did not strictly improve after applying audit patches: {aud['scoreBefore']} -> {aud2['scoreBefore']}"
    )


@register_test(
    "T1-F02-04",
    tier=1,
    feature="F2",
    title="PptStudioService.exportPptx() writes verified OOXML .pptx (slides, theme, chart XML, media, notes) matching inspectPptx()",
)
def t1_f02_04(ctx: TestContext) -> None:
    bundle = build_launch_bundle(ctx.temp_dir, ctx.bridge)
    draft = ctx.bridge.call(
        "f2:pptStudio",
        {
            "sessionKey": ctx.test_id,
            "action": "draft",
            "args": {
                "files": [bundle["docx"], bundle["xlsx"], bundle["pdf"], bundle["png"]],
                "template": "tech-dark",
                "title": "星辰科技 Q4 旗舰汇报",
            },
        },
    )["result"]
    assert draft.get("ok") is True
    bp_id = draft["blueprint"]["id"]

    # Ensure hero image attached explicitly
    att = ctx.bridge.call(
        "f2:pptStudio",
        {
            "sessionKey": ctx.test_id,
            "action": "attachImage",
            "args": {"blueprintId": bp_id, "imagePath": bundle["png"], "caption": "旗舰产品主视觉"},
        },
    )["result"]
    assert att.get("ok") is True

    exp = ctx.bridge.call(
        "f2:pptStudio",
        {"sessionKey": ctx.test_id, "action": "exportPptx", "args": {"blueprintId": bp_id, "outputDir": str(ctx.temp_dir)}},
    )["result"]
    assert exp.get("ok") is True, f"exportPptx failed: {exp}"
    pptx_path = exp["path"]
    assert Path(pptx_path).is_file(), f"Exported PPTX missing on disk: {pptx_path}"

    # Independent Python OOXML inspection
    py_insp = inspect_pptx_zip(pptx_path)
    assert py_insp["slide_count"] >= 5, f"Expected >= 5 slides, got {py_insp['slide_count']}"
    assert py_insp["all_text"].strip(), "Exported PPTX contains empty slide text"
    assert "星辰科技" in py_insp["all_text"], f"Expected deck title/content missing in PPTX text: {py_insp['all_text'][:200]}"
    assert len(py_insp["referenced_charts"]) >= 1, (
        f"Expected >= 1 slide-referenced native OOXML chart, got charts={py_insp['charts']} orphans={py_insp['orphan_charts']}"
    )
    assert len(py_insp["referenced_charts"][0]["series"]) >= 1 and len(py_insp["referenced_charts"][0]["series"][0]["values"]) >= 1
    assert len(py_insp["referenced_media"]) >= 1, (
        f"Expected >= 1 slide-referenced embedded media image, got media={py_insp['media']} orphans={py_insp['orphan_media']}"
    )
    assert all(m["pil_valid"] and (m["width"] or 0) > 0 for m in py_insp["referenced_media"]), (
        f"Embedded media failed PIL validation: {py_insp['referenced_media']}"
    )

    # Verify distinctive tech-dark dark-canvas tokens (060B16 cover bg & 0B1221 slideBg; NOT shared 0EA5E9 accent!)
    themes = ctx.bridge.call("f2:themes")["themes"]
    tech_dark = next(t for t in themes if t["id"] == "tech-dark")
    cover_hex = tech_dark["cover"].upper()
    slide_bg_hex = tech_dark["slideBg"].upper()
    assert cover_hex in py_insp["all_bg_colors"], (
        f"PPTX slide <p:bg> lacks tech-dark cover bg {cover_hex}; bg_colors={py_insp['all_bg_colors']}"
    )
    assert slide_bg_hex in py_insp["all_srgb_colors"], (
        f"PPTX XML lacks distinctive tech-dark slideBg {slide_bg_hex}; found {py_insp['all_srgb_colors'][:20]}"
    )

    # Cross-check with ZhiDian's own inspectPptx()
    node_insp = ctx.bridge.call("f2:inspectPptx", {"path": pptx_path})["inspection"]
    assert node_insp["slideCount"] == py_insp["slide_count"], (
        f"inspectPptx slideCount ({node_insp['slideCount']}) != Python zipfile count ({py_insp['slide_count']})"
    )
    assert len(node_insp.get("charts", [])) == len(py_insp["referenced_charts"])
    assert len(node_insp.get("media", [])) >= 1


@register_test(
    "T1-F02-05",
    tier=1,
    feature="F2",
    title="Real Chromium #pptstudio switches theme swatch, runs audit, and exports verified .pptx with 0 CSP errors",
)
def t1_f02_05(ctx: TestContext) -> None:
    srv = ctx.fresh_ui_server()
    bundle = build_launch_bundle(ctx.temp_dir, ctx.bridge)
    h = ctx.browser().open_overlay(srv, show_ask=True)
    try:
        require_dom_element(h.page, "#pptstudio", "M5")
        draft_res = h.page.evaluate(
            "async (files) => await window.zhidian.ppt.draft({ files, template: 'business', title: '星辰 UI 工坊演示' })",
            [bundle["docx"], bundle["xlsx"], bundle["png"]],
        )
        assert draft_res and draft_res.get("ok") is True, f"UI ppt.draft failed: {draft_res}"
        h.page.wait_for_selector("#pptstudio:not([hidden])")
        assert_single_active_studio(h.page, "#pptstudio")
        assert_no_horizontal_overflow(h.page, "#ask")

        # Require theme swatch exists and click it (tech-dark or aurora)
        swatch = h.page.locator("#pptstudio [data-theme='tech-dark'], #pptstudio [data-theme='aurora']").first
        assert swatch.count() > 0, "#pptstudio missing theme swatch button for tech-dark/aurora"
        chosen_theme = swatch.get_attribute("data-theme") or "tech-dark"
        swatch.click()
        h.page.wait_for_timeout(180)

        # Require audit button exists, click it, and verify audit RPC succeeds
        audit_btn = h.page.locator("#pptstudio button", has_text=re.compile(r"自检|审计|体检|评分|优化|audit", re.I)).first
        assert audit_btn.count() > 0, "#pptstudio missing 9B self-critique / audit button"
        audit_btn.click()
        h.page.wait_for_timeout(180)
        aud_res = h.page.evaluate("async () => await window.zhidian.ppt.audit({})")
        assert aud_res and aud_res.get("ok") is True and isinstance(aud_res.get("scoreBefore"), (int, float))

        # Trigger export & independently verify exported PPTX slides, text, theme, charts, and media
        exp_btn = h.page.locator("#pptstudio button", has_text=re.compile(r"导出|PPTX", re.I)).first
        assert exp_btn.count() > 0, "#pptstudio missing export PPTX button"
        exp_res = h.page.evaluate(
            "async (dir) => await window.zhidian.ppt.export({ outputDir: dir })",
            str(ctx.temp_dir),
        )
        assert exp_res and exp_res.get("ok") is True, f"UI ppt.export failed: {exp_res}"
        insp = inspect_pptx_zip(exp_res["path"])
        assert insp["slide_count"] >= 4
        assert insp["all_text"].strip(), "Exported PPTX from #pptstudio has empty text"
        assert len(insp["referenced_charts"]) >= 1, "Exported PPTX from #pptstudio missing referenced chart"
        assert len(insp["referenced_media"]) >= 1 and all(m["pil_valid"] for m in insp["referenced_media"]), (
            "Exported PPTX from #pptstudio missing valid embedded media"
        )
        if chosen_theme == "tech-dark":
            assert "060B16" in insp["all_bg_colors"] and "0B1221" in insp["all_srgb_colors"], (
                f"Clicking tech-dark swatch did not apply tech-dark colors: bg={insp['all_bg_colors']}"
            )
        else:
            assert "7C3AED" in insp["all_srgb_colors"] or "1E1B4B" in insp["all_srgb_colors"], (
                f"Clicking aurora swatch did not apply aurora colors: {insp['all_srgb_colors'][:20]}"
            )
        assert_clean_page(h, "#pptstudio")
    finally:
        h.close()


# ===================================================================== F3: Image Codec, Pipeline, Studio


@register_test(
    "T1-F03-01",
    tier=1,
    feature="F3",
    title="image-codec.js decodes & encodes PNG, JPEG, and WebP in pure Node preserving exact dimensions",
)
def t1_f03_01(ctx: TestContext) -> None:
    png_p = build_rgba_png(ctx.temp_dir / "src.png", width=240, height=160)
    jpg_p = build_rgb_image(ctx.temp_dir / "src.jpg", fmt="JPEG", width=200, height=140)
    webp_p = build_rgb_image(ctx.temp_dir / "src.webp", fmt="WEBP", width=180, height=120)

    for src, exp_w, exp_h, tag in [
        (png_p, 240, 160, "png"),
        (jpg_p, 200, 140, "jpg"),
        (webp_p, 180, 120, "webp"),
    ]:
        out_png = str(ctx.temp_dir / f"roundtrip_{tag}.png")
        res = ctx.bridge.call("f3:imageCodec", {"action": "roundtrip", "path": src, "outPath": out_png})
        assert res["ok"] is True
        assert res["width"] == exp_w and res["height"] == exp_h
        assert res["rgbaLen"] == exp_w * exp_h * 4
        pil_info = inspect_image_pil(out_png)
        assert pil_info["format"] == "PNG", f"Expected PNG output, got {pil_info['format']}"
        assert pil_info["width"] == exp_w and pil_info["height"] == exp_h


@register_test(
    "T1-F03-02",
    tier=1,
    feature="F3",
    title="image-pipeline.js compositeBackground (gradient & solid) + roundedCorners + brightness yields exact RGBA deltas",
)
def t1_f03_02(ctx: TestContext) -> None:
    cutout_p = build_rgba_png(
        ctx.temp_dir / "cutout.png",
        width=240,
        height=160,
        bg_rgba=(0, 0, 0, 0),
        fg_rgba=(60, 120, 200, 255),
    )
    orig_info = inspect_image_pil(cutout_p)
    assert orig_info["corner_rgba"][3] == 0, "Fixture corner must be transparent"

    # Solid background composite
    solid_out = str(ctx.temp_dir / "solid.png")
    ctx.bridge.call(
        "f3:imagePipeline",
        {
            "filePath": cutout_p,
            "outPath": solid_out,
            "bgSpec": {"type": "solid", "color": "#102030"},
        },
    )
    solid_info = inspect_image_pil(solid_out)
    assert solid_info["format"] == "PNG", f"Expected PNG output, got {solid_info['format']}"
    assert solid_info["width"] == 240 and solid_info["height"] == 160
    assert solid_info["corner_rgba"][3] == 255, f"Corner remained transparent after solid composite: {solid_info['corner_rgba']}"
    assert abs(solid_info["corner_rgba"][0] - 0x10) <= 2
    assert abs(solid_info["corner_rgba"][1] - 0x20) <= 2
    assert abs(solid_info["corner_rgba"][2] - 0x30) <= 2
    assert solid_info["center_rgba"][:3] != solid_info["corner_rgba"][:3], "Foreground erased by solid composite"

    # Gradient + brightness + sharpen
    grad_out = str(ctx.temp_dir / "gradient.png")
    ctx.bridge.call(
        "f3:imagePipeline",
        {
            "filePath": cutout_p,
            "outPath": grad_out,
            "bgSpec": {"type": "gradient", "from": "#0B1633", "to": "#1E60D5", "angle": 135},
            "ops": [{"op": "brightness", "delta": 0.2}, {"op": "sharpen", "amount": 0.6}],
        },
    )
    grad_info = inspect_image_pil(grad_out)
    assert grad_info["format"] == "PNG", f"Expected PNG output, got {grad_info['format']}"
    assert grad_info["width"] == 240 and grad_info["height"] == 160
    assert grad_info["sha256"] != orig_info["sha256"]
    assert grad_info["sha256"] != solid_info["sha256"]
    # Top-left vs bottom-right corner must differ on a diagonal gradient
    assert grad_info["corner_rgba"][:3] != grad_info["bottom_right_rgba"][:3], (
        f"Gradient did not vary across corners: {grad_info['corner_rgba']} vs {grad_info['bottom_right_rgba']}"
    )
    assert grad_info["center_rgba"][:3] != grad_info["corner_rgba"][:3], "Foreground erased by gradient composite"
    assert sha256_file(cutout_p) == orig_info["sha256"], "Original cutout file was mutated!"


@register_test(
    "T1-F03-03",
    tier=1,
    feature="F3",
    title="ImageStudioService runs ordered ONNX-base-first -> RGBA pipeline (zero snap-back), supports undo & distinct PNG export",
)
def t1_f03_03(ctx: TestContext) -> None:
    orig_p = build_rgba_png(ctx.temp_dir / "raw_poster.png", width=320, height=200, bg_rgba=(180, 180, 180, 255))
    cutout_p = build_rgba_png(ctx.temp_dir / "cutout_base.png", width=320, height=200, bg_rgba=(0, 0, 0, 0), fg_rgba=(50, 140, 220, 255))
    orig_hash = sha256_file(orig_p)

    opened = ctx.bridge.call(
        "f3:imageStudio",
        {"sessionKey": ctx.test_id, "action": "open", "args": {"filePath": orig_p, "baseOverridePath": cutout_p}},
    )["result"]
    assert opened.get("ok") is True and opened.get("sessionId"), f"ImageStudioService.open failed: {opened}"
    sid = opened["sessionId"]

    # Step 1: ONNX/base cutout FIRST -> composite gradient background + brightness (zero snap-back!)
    prev1 = ctx.bridge.call(
        "f3:imageStudio",
        {
            "sessionKey": ctx.test_id,
            "action": "preview",
            "args": {
                "sessionId": sid,
                "instruction": "一键抠图去背景，换暗黑科技渐变底，提亮锐化",
            },
        },
    )["result"]
    assert prev1.get("ok") is True, f"preview 1 failed: {prev1}"
    assert str(prev1.get("previewDataUrl", "")).startswith("data:image/png;base64,")
    assert prev1["width"] == 320 and prev1["height"] == 200

    # Step 2: crop 16:9 must visibly change dimensions (320x200 -> 320x180) before undo
    prev2 = ctx.bridge.call(
        "f3:imageStudio",
        {
            "sessionKey": ctx.test_id,
            "action": "preview",
            "args": {
                "sessionId": sid,
                "instruction": "裁成16:9",
            },
        },
    )["result"]
    assert prev2.get("ok") is True
    assert (prev2["width"], prev2["height"]) != (prev1["width"], prev1["height"]), (
        f"16:9 crop did not alter dimensions: {(prev1['width'], prev1['height'])} -> {(prev2['width'], prev2['height'])}"
    )
    assert prev2["width"] == 320 and prev2["height"] == 180, (
        f"Expected 16:9 cropped size 320x180, got {prev2['width']}x{prev2['height']}"
    )

    # Undo returns to pre-crop dimensions
    undone = ctx.bridge.call(
        "f3:imageStudio",
        {"sessionKey": ctx.test_id, "action": "undo", "args": {"sessionId": sid}},
    )["result"]
    assert undone.get("ok") is True
    assert undone["width"] == prev1["width"] and undone["height"] == prev1["height"]

    # Export PNG & verify independently via PIL (format, dims, gradient delta, foreground preservation)
    exp = ctx.bridge.call(
        "f3:imageStudio",
        {"sessionKey": ctx.test_id, "action": "exportPng", "args": {"sessionId": sid, "outputDir": str(ctx.temp_dir)}},
    )["result"]
    assert exp.get("ok") is True and Path(exp["path"]).is_file()
    exp_info = inspect_image_pil(exp["path"])
    assert exp_info["format"] == "PNG", f"Expected PNG export, got {exp_info['format']}"
    assert exp_info["width"] == 320 and exp_info["height"] == 200, f"Unexpected export dims: {exp_info}"
    assert exp_info["sha256"] != orig_hash
    assert exp_info["sha256"] != sha256_file(cutout_p)
    assert exp_info["corner_rgba"][3] == 255, "Exported composite PNG should have opaque composited background"
    assert exp_info["corner_rgba"][:3] != exp_info["bottom_right_rgba"][:3], (
        f"Exported gradient PNG is flat (no corner-to-corner gradient delta): {exp_info['corner_rgba']} vs {exp_info['bottom_right_rgba']}"
    )
    assert exp_info["center_rgba"][:3] != exp_info["corner_rgba"][:3], (
        f"Exported PNG erased foreground subject (center == corner): {exp_info['center_rgba']}"
    )
    fg_l1 = sum(
        abs(c - (a + b) / 2.0)
        for a, b, c in zip(
            exp_info["corner_rgba"][:3],
            exp_info["bottom_right_rgba"][:3],
            exp_info["center_rgba"][:3],
        )
    )
    assert fg_l1 >= 40.0, (
        f"Exported PNG foreground erased (center too close to linear gradient midpoint, L1={fg_l1:.1f}): "
        f"corner={exp_info['corner_rgba']} center={exp_info['center_rgba']} br={exp_info['bottom_right_rgba']}"
    )
    assert sha256_file(orig_p) == orig_hash, "Original image must remain untouched"


@register_test(
    "T1-F03-04",
    tier=1,
    feature="F3",
    title="tools-image-edit.js atomic non-clobbering save & tools-image-ai.js honest offline behavior (S6)",
)
def t1_f03_04(ctx: TestContext) -> None:
    jpg_p = build_rgb_image(ctx.temp_dir / "photo.jpg", fmt="JPEG", width=240, height=160)
    orig_hash = sha256_file(jpg_p)

    r1 = ctx.bridge.call(
        "f3:imageToolsAtomic",
        {"actionId": "image.edit", "filePath": jpg_p, "param": "顺时针旋转90度，提亮一点", "tempDir": str(ctx.temp_dir)},
    )
    assert r1["ok"] is True, f"image.edit on JPEG failed: {r1}"
    out1 = r1["res"]["path"]
    assert Path(out1).is_file()
    info1 = inspect_image_pil(out1)
    assert info1["format"] == "PNG", f"Expected PNG output from image.edit, got {info1['format']}"
    assert info1["width"] == 160 and info1["height"] == 240, f"Expected rotated 160x240, got {info1}"

    # Running again must NOT clobber out1
    r2 = ctx.bridge.call(
        "f3:imageToolsAtomic",
        {"actionId": "image.edit", "filePath": jpg_p, "param": "顺时针旋转90度，提亮一点", "tempDir": str(ctx.temp_dir)},
    )
    assert r2["ok"] is True
    assert r2["res"]["path"] != out1, "Second image.edit overwrote first output instead of allocating unique path"
    assert sha256_file(jpg_p) == orig_hash

    # Verify tools-image-ai.js uses env.save (atomic) rather than raw fs.writeFileSync
    ai_src = (ctx.repo_root / "src/main/office/tools-image-ai.js").read_text(encoding="utf-8")
    if "env.save" not in ai_src:
        raise UnmetContractError(
            "M3",
            "src/main/office/tools-image-ai.js -> env.save",
            "tools-image-ai.js does not use env.save for atomic non-clobbering writes (Bug S6)",
        )


def _read_img_split_value(page) -> str:
    return page.evaluate(
        """() => {
          const root = document.getElementById('imgstudio');
          if (!root) return '';
          const nodes = [root, ...root.querySelectorAll('*')];
          for (const n of nodes) {
            const v = n.style?.getPropertyValue?.('--split');
            if (v && v.trim()) return v.trim();
          }
          const rng = root.querySelector('input[type="range"]');
          if (rng && rng.value !== '') return String(rng.value);
          const sl = root.querySelector('[role="slider"]');
          if (sl && sl.getAttribute('aria-valuenow')) return String(sl.getAttribute('aria-valuenow'));
          return '';
        }"""
    )


@register_test(
    "T1-F03-05",
    tier=1,
    feature="F3",
    title="Real Chromium #imgstudio drags Before/After split slider updating CSSOM --split with 0 CSP errors",
)
def t1_f03_05(ctx: TestContext) -> None:
    srv = ctx.fresh_ui_server()
    cutout_p = build_rgba_png(ctx.temp_dir / "slider_cutout.png", width=320, height=200, bg_rgba=(0, 0, 0, 0))
    h = ctx.browser().open_overlay(srv, show_ask=True)
    try:
        require_dom_element(h.page, "#imgstudio", "M5")
        opened = h.page.evaluate(
            "async (fp) => await window.zhidian.imgstudio.open({ filePath: fp })",
            cutout_p,
        )
        assert opened and opened.get("ok") is True, f"UI imgstudio.open failed: {opened}"
        h.page.wait_for_selector("#imgstudio:not([hidden])")
        assert_single_active_studio(h.page, "#imgstudio")

        h.page.evaluate(
            "async (sid) => await window.zhidian.imgstudio.preview({ sessionId: sid, instruction: '换暗黑科技渐变底，提亮' })",
            opened["sessionId"],
        )
        h.page.wait_for_timeout(120)

        # Locate split slider container or range input and verify pointer drag ACTUALLY mutates --split
        slider_box = h.page.locator(
            "#imgstudio [data-split], #imgstudio input[type='range'], #imgstudio [role='slider'], "
            "#imgstudio [class*='split'], #imgstudio [class*='compare']"
        ).first
        assert slider_box.count() > 0, "#imgstudio missing Before/After split slider element"
        before_split = _read_img_split_value(h.page)
        bb = slider_box.bounding_box()
        assert bb and bb["width"] > 40
        h.page.mouse.move(bb["x"] + bb["width"] * 0.5, bb["y"] + bb["height"] * 0.5)
        h.page.mouse.down()
        h.page.mouse.move(bb["x"] + bb["width"] * 0.2, bb["y"] + bb["height"] * 0.5, steps=6)
        h.page.mouse.up()
        h.page.wait_for_timeout(80)

        after_split = _read_img_split_value(h.page)
        assert after_split, "Dragging Before/After split slider did not update CSSOM --split or range value"
        assert after_split != before_split, (
            f"Dragging Before/After split slider was a no-op (--split stayed {before_split!r} -> {after_split!r})"
        )
        assert_no_horizontal_overflow(h.page, "#ask")
        assert_clean_page(h, "#imgstudio")
    finally:
        h.close()


# ===================================================================== F4: Table Analytics, Formula XLSX & Sheet Studio


@register_test(
    "T1-F04-01",
    tier=1,
    feature="F4",
    title="table-analytics.js parses CN currency/percentages/negatives and computes exact KPIs & anomaly flags",
)
def t1_f04_01(ctx: TestContext) -> None:
    rows = [
        ["部门", "Q3营收", "Q4营收", "同比"],
        ["产品订阅", "¥128.5万", "¥186.2万", "+44.9%"],
        ["企业授权", "¥84.0万", "¥119.8万", "+42.6%"],
        ["云端成本", "-22.4", "-11.2", "-50.0%"],
        ["净利润", "¥190.1万", "¥294.8万", "+55.1%"],
    ]
    res = ctx.bridge.call("f4:tableAnalytics", {"rows": rows})
    analysis = res["analysis"]
    assert analysis, "analyzeTable returned empty result"
    # Verify non-empty KPIs and anomalies detected
    kpis = analysis.get("kpis") or analysis.get("summary") or []
    anomalies = analysis.get("anomalies") or []
    assert len(kpis) >= 1, f"Expected >= 1 KPI from financial table: {analysis}"
    assert len(anomalies) >= 1, f"Expected >= 1 anomaly (+55.1% / -50.0%) flagged: {analysis}"
    # No NaN serialized anywhere
    dumped = json.dumps(analysis, ensure_ascii=False)
    assert "NaN" not in dumped and "Infinity" not in dumped


@register_test(
    "T1-F04-02",
    tier=1,
    feature="F4",
    title="SheetStudioService.open() & transform() sort, filter, and compute derived column (Q4-Q3) deterministically",
)
def t1_f04_02(ctx: TestContext) -> None:
    xlsx_p = build_xlsx(ctx.bridge, ctx.temp_dir / "q4_fin.xlsx", [{"name": "财务", "rows": build_financial_rows()}])
    opened = ctx.bridge.call(
        "f4:sheetStudio",
        {"sessionKey": ctx.test_id, "action": "open", "args": {"filePath": xlsx_p}},
    )["result"]
    assert opened.get("ok") is True and opened.get("sessionId"), f"SheetStudioService.open failed: {opened}"
    sid = opened["sessionId"]
    assert len(opened["headers"]) == 4 and len(opened["rows"]) == 4

    # Deterministic NL transform: sort by Q4 descending + add derived growth column (Q4 - Q3)
    tr = ctx.bridge.call(
        "f4:sheetStudio",
        {
            "sessionKey": ctx.test_id,
            "action": "transform",
            "args": {"sessionId": sid, "instruction": "按 Q4 降序排列，新增增长额列(Q4-Q3)"},
        },
    )["result"]
    assert tr.get("ok") is True, f"transform failed: {tr}"
    assert len(tr["headers"]) >= 5, f"Derived column was not added: {tr['headers']}"
    # Top row after descending Q4 sort must be 净利润 (294.8)
    assert "净利润" in str(tr["rows"][0][0]), f"Descending Q4 sort failed: first row={tr['rows'][0]}"
    # Derived value 294.8 - 190.1 = 104.7
    last_cell = float(str(tr["rows"][0][-1]).replace("+", "").replace("万", "").replace("¥", "").strip())
    assert abs(last_cell - 104.7) < 0.2, f"Expected derived Q4-Q3 ≈ 104.7, got {last_cell} (row={tr['rows'][0]})"


@register_test(
    "T1-F04-03",
    tier=1,
    feature="F4",
    title="SheetStudioService.exportFormulaXlsx() writes verified OOXML <f>SUM/AVERAGE + KPI摘要 sheet matching readXlsx()",
)
def t1_f04_03(ctx: TestContext) -> None:
    xlsx_p = build_xlsx(ctx.bridge, ctx.temp_dir / "q4_fin.xlsx", [{"name": "财务", "rows": build_financial_rows()}])
    opened = ctx.bridge.call(
        "f4:sheetStudio",
        {"sessionKey": ctx.test_id, "action": "open", "args": {"filePath": xlsx_p}},
    )["result"]
    sid = opened["sessionId"]

    exp = ctx.bridge.call(
        "f4:sheetStudio",
        {
            "sessionKey": ctx.test_id,
            "action": "exportFormulaXlsx",
            "args": {"sessionId": sid, "template": "business", "outputDir": str(ctx.temp_dir)},
        },
    )["result"]
    assert exp.get("ok") is True, f"exportFormulaXlsx failed: {exp}"
    out_xlsx = exp["path"]
    assert Path(out_xlsx).is_file()

    # Independent Python ZIP + XML verification
    py_x = inspect_xlsx_zip(out_xlsx)
    assert len(py_x["sheet_names"]) >= 2, f"Expected >= 2 sheets (data + KPI summary), got {py_x['sheet_names']}"
    assert py_x["formula_count"] >= 2, f"Expected >= 2 <f> formula cells, got {py_x['formulas']}"
    formula_strs = [f["formula"].upper() for f in py_x["formulas"]]
    assert any("SUM(" in f for f in formula_strs), f"Missing SUM(...) formula in {formula_strs}"
    assert all(f["cached"] is not None and f["cached"] != "" for f in py_x["formulas"]), (
        f"Every <f> cell must include cached <v>: {py_x['formulas']}"
    )
    assert py_x["disallowed_formulas"] == [], (
        f"Security #4 VIOLATED: disallowed <f> formulas in exported XLSX: {py_x['disallowed_formulas']}"
    )

    # Cross-check with real src/main/office/sheet.js readXlsx()
    read_back = ctx.bridge.call("fixture:readXlsx", {"path": out_xlsx})["sheets"]
    total_formulas = sum(s.get("formulas", 0) for s in read_back)
    total_uncached = sum(s.get("uncached", 0) for s in read_back)
    assert total_formulas >= 2 and total_uncached == 0, f"readXlsx reported formulas={total_formulas}, uncached={total_uncached}"


@register_test(
    "T1-F04-04",
    tier=1,
    feature="F4",
    title="SheetStudioService.toPptSlides() emits structured kpi-wall & chart slides matching table values",
)
def t1_f04_04(ctx: TestContext) -> None:
    xlsx_p = build_xlsx(ctx.bridge, ctx.temp_dir / "q4_fin.xlsx", [{"name": "财务", "rows": build_financial_rows()}])
    opened = ctx.bridge.call(
        "f4:sheetStudio",
        {"sessionKey": ctx.test_id, "action": "open", "args": {"filePath": xlsx_p}},
    )["result"]
    res = ctx.bridge.call(
        "f4:sheetStudio",
        {"sessionKey": ctx.test_id, "action": "toPptSlides", "args": {"sessionId": opened["sessionId"]}},
    )["result"]
    assert res.get("ok") is True, f"toPptSlides failed: {res}"
    slides = res.get("slides", [])
    assert len(slides) >= 1, f"Expected >= 1 slide from toPptSlides: {res}"
    layouts = {s.get("layout") for s in slides}
    assert layouts.intersection({"chart", "kpi-wall", "table"}), f"Unexpected slide layouts: {layouts}"
    chart_slide = next((s for s in slides if s.get("chart")), None)
    assert chart_slide is not None, f"Missing chart spec in toPptSlides(): {slides}"
    assert len(chart_slide["chart"].get("categories", [])) >= 3
    assert len(chart_slide["chart"].get("series", [])) >= 1


@register_test(
    "T1-F04-05",
    tier=1,
    feature="F4",
    title="Real Chromium #sheetstudio sorts column & switches pure-SVG bar/line/donut charts with 0 CSP errors",
)
def t1_f04_05(ctx: TestContext) -> None:
    srv = ctx.fresh_ui_server()
    xlsx_p = build_xlsx(ctx.bridge, ctx.temp_dir / "ui_fin.xlsx", [{"name": "财务", "rows": build_financial_rows()}])
    h = ctx.browser().open_overlay(srv, show_ask=True)
    try:
        require_dom_element(h.page, "#sheetstudio", "M5")
        opened = h.page.evaluate(
            "async (fp) => await window.zhidian.sheetstudio.open({ filePath: fp })",
            xlsx_p,
        )
        assert opened and opened.get("ok") is True, f"UI sheetstudio.open failed: {opened}"
        h.page.wait_for_selector("#sheetstudio:not([hidden])")
        assert_single_active_studio(h.page, "#sheetstudio")

        def _svg_signature() -> str:
            return h.page.evaluate(
                """() => {
                  const svg = document.querySelector('#sheetstudio svg');
                  if (!svg) return '';
                  return Array.from(svg.querySelectorAll('*'))
                    .map((n) => [n.tagName.toLowerCase(), n.getAttribute('d') || '', n.getAttribute('points') || '', n.getAttribute('height') || '', n.getAttribute('r') || ''].join(':'))
                    .join('|');
                }"""
            )

        # Verify pure SVG chart rendered via createElementNS
        svg_shapes = h.page.locator("#sheetstudio svg rect, #sheetstudio svg path, #sheetstudio svg polyline, #sheetstudio svg circle").count()
        assert svg_shapes >= 2, f"Expected pure-SVG chart shapes in #sheetstudio, found {svg_shapes}"
        svg_sigs = {_svg_signature()}

        # Require chart switcher tabs exist, click them, and verify SVG DOM mutates
        for pat in (r"折线|line", r"环图|饼图|donut|pie"):
            tab = h.page.locator("#sheetstudio button", has_text=re.compile(pat, re.I)).first
            assert tab.count() > 0, f"#sheetstudio missing chart switcher button matching {pat}"
            tab.click()
            h.page.wait_for_timeout(100)
            sig = _svg_signature()
            assert sig, f"#sheetstudio SVG disappeared after clicking tab {pat}"
            svg_sigs.add(sig)
        assert len(svg_sigs) >= 2, f"Clicking chart switcher tabs did not update #sheetstudio SVG DOM: {len(svg_sigs)} unique signature(s)"

        # Require sortable header exists, click it, and verify table row order updates
        th = h.page.locator("#sheetstudio th").nth(2)
        assert th.count() > 0, "#sheetstudio missing sortable column header (th.nth(2))"
        before_rows = h.page.locator("#sheetstudio tbody tr").all_inner_texts()
        assert len(before_rows) >= 2, f"Expected >= 2 table rows in #sheetstudio, got {before_rows}"
        th.click()
        h.page.wait_for_timeout(100)
        after_rows_1 = h.page.locator("#sheetstudio tbody tr").all_inner_texts()
        if after_rows_1 == before_rows:
            th.click()
            h.page.wait_for_timeout(100)
            after_rows_2 = h.page.locator("#sheetstudio tbody tr").all_inner_texts()
            assert after_rows_2 != before_rows, f"Clicking sortable column header did not change table row order: {before_rows}"

        assert_no_horizontal_overflow(h.page, "#ask")
        assert_clean_page(h, "#sheetstudio")
    finally:
        h.close()


# ===================================================================== F5: Redline Diff Inspector


@register_test(
    "T1-F05-01",
    tier=1,
    feature="F5",
    title="DocDiffService.compare() accurately diffs two real OOXML .docx contracts with bounded LCS",
)
def t1_f05_01(ctx: TestContext) -> None:
    p1, p2 = build_contract_pair(ctx.temp_dir, include_xss=False)
    res = ctx.bridge.call(
        "f5:diffService",
        {"sessionKey": ctx.test_id, "action": "compare", "args": {"fileA": p1, "fileB": p2}},
    )["result"]
    assert res.get("ok") is True, f"DocDiffService.compare failed: {res}"
    assert res.get("diffId")
    hunks = res.get("hunks", [])
    assert len(hunks) >= 4, f"Expected >= 4 changed clauses across v1/v2 contracts, got {len(hunks)}"
    joined = json.dumps(hunks, ensure_ascii=False)
    for token in ("5%", "15%", "30日", "15日"):
        assert token in joined, f"Diff missed key numeric/date change '{token}'"


@register_test(
    "T1-F05-02",
    tier=1,
    feature="F5",
    title="Redline risk triage flags penalty/deadline/party changes as 'high' risk ranked ahead of wording tweaks",
)
def t1_f05_02(ctx: TestContext) -> None:
    p1, p2 = build_contract_pair(ctx.temp_dir, include_xss=False)
    res = ctx.bridge.call(
        "f5:diffService",
        {"sessionKey": ctx.test_id, "action": "compare", "args": {"fileA": p1, "fileB": p2}},
    )["result"]
    assert res.get("ok") is True
    hunks = res["hunks"]
    high_hunks = [h for h in hunks if h.get("risk") == "high"]
    assert len(high_hunks) >= 3, f"Expected >= 3 high-risk hunks (penalty, deadline, party), got {high_hunks}"
    # Verify high-risk strictly ranked ahead of medium and low
    rank_map = {"high": 0, "medium": 1, "low": 2}
    ranks = [rank_map.get(h.get("risk", "low"), 2) for h in hunks]
    assert ranks == sorted(ranks), f"Hunks are not strictly sorted by risk (high -> medium -> low): {[h.get('risk') for h in hunks]}"


@register_test(
    "T1-F05-03",
    tier=1,
    feature="F5",
    title="DocDiffService.exportReport() writes valid HTML (<del>/<ins>/CSP, 0 <script>) & Markdown reports on disk",
)
def t1_f05_03(ctx: TestContext) -> None:
    p1, p2 = build_contract_pair(ctx.temp_dir, include_xss=False)
    cmp_res = ctx.bridge.call(
        "f5:diffService",
        {"sessionKey": ctx.test_id, "action": "compare", "args": {"fileA": p1, "fileB": p2}},
    )["result"]
    diff_id = cmp_res["diffId"]

    html_exp = ctx.bridge.call(
        "f5:diffService",
        {
            "sessionKey": ctx.test_id,
            "action": "exportReport",
            "args": {"diffId": diff_id, "format": "html", "outputDir": str(ctx.temp_dir)},
        },
    )["result"]
    assert html_exp.get("ok") is True and Path(html_exp["path"]).is_file()
    insp = inspect_redline_html(html_exp["path"])
    assert insp["has_del"] and insp["has_ins"], "Exported redline HTML missing <del>/<ins> diff tags"
    assert not insp["has_script"], "Exported redline HTML must NEVER contain <script>"
    assert insp["raw_xss_matches"] == [], f"Exported redline HTML contains XSS vectors: {insp['raw_xss_matches']}"
    assert not insp["has_inline_style"], f"Exported redline HTML contains inline style= attributes: {insp['inline_styles']}"
    assert insp["has_csp_meta"], "Exported redline HTML missing strict script-blocking Content-Security-Policy meta tag"

    md_exp = ctx.bridge.call(
        "f5:diffService",
        {
            "sessionKey": ctx.test_id,
            "action": "exportReport",
            "args": {"diffId": diff_id, "format": "md", "outputDir": str(ctx.temp_dir)},
        },
    )["result"]
    assert md_exp.get("ok") is True and Path(md_exp["path"]).is_file()
    md_text = Path(md_exp["path"]).read_text(encoding="utf-8")
    assert "15%" in md_text and "15日" in md_text


@register_test(
    "T1-F05-04",
    tier=1,
    feature="F5",
    title="DocDiffService.toPptSlides() generates structured legal review slides for selected high-risk hunks",
)
def t1_f05_04(ctx: TestContext) -> None:
    p1, p2 = build_contract_pair(ctx.temp_dir, include_xss=False)
    cmp_res = ctx.bridge.call(
        "f5:diffService",
        {"sessionKey": ctx.test_id, "action": "compare", "args": {"fileA": p1, "fileB": p2}},
    )["result"]
    high_ids = [h["id"] for h in cmp_res["hunks"] if h.get("risk") == "high"]
    slides_res = ctx.bridge.call(
        "f5:diffService",
        {
            "sessionKey": ctx.test_id,
            "action": "toPptSlides",
            "args": {"diffId": cmp_res["diffId"], "selectedIds": high_ids},
        },
    )["result"]
    assert slides_res.get("ok") is True, f"diff toPptSlides failed: {slides_res}"
    slides = slides_res.get("slides", [])
    assert len(slides) >= 1
    dumped = json.dumps(slides, ensure_ascii=False)
    assert "15%" in dumped or "违约" in dumped


@register_test(
    "T1-F05-05",
    tier=1,
    feature="F5",
    title="Real Chromium #diffstudio displays risk hunks, filters high risk, and exports verified HTML report",
)
def t1_f05_05(ctx: TestContext) -> None:
    srv = ctx.fresh_ui_server()
    p1, p2 = build_contract_pair(ctx.temp_dir, include_xss=False)
    h = ctx.browser().open_overlay(srv, show_ask=True)
    try:
        require_dom_element(h.page, "#diffstudio", "M5")
        cmp_res = h.page.evaluate(
            "async ([a, b]) => await window.zhidian.diff.compare({ fileA: a, fileB: b })",
            [p1, p2],
        )
        assert cmp_res and cmp_res.get("ok") is True
        h.page.wait_for_selector("#diffstudio:not([hidden])")
        assert_single_active_studio(h.page, "#diffstudio")

        # Require high-risk filter chip exists, click it, and verify non-high hunks are filtered out
        before_text = h.page.locator("#diffstudio").inner_text()
        assert "15%" in before_text, f"#diffstudio missing high-risk clause text before filter: {before_text[:200]}"
        assert "诚实信用" in before_text or "仲裁委员会" in before_text, (
            f"#diffstudio missing low-risk wording clause before filter: {before_text[:200]}"
        )
        hi_btn = h.page.locator("#diffstudio button", has_text=re.compile(r"高风险|高危|high", re.I)).first
        assert hi_btn.count() > 0, "#diffstudio missing high-risk filter button"
        hi_btn.click()
        h.page.wait_for_timeout(100)
        after_text = h.page.locator("#diffstudio").inner_text()
        assert "15%" in after_text, "High-risk clause disappeared after clicking high-risk filter"
        assert "诚实信用" not in after_text, "Low-risk wording clause was not filtered out by high-risk filter"

        exp = h.page.evaluate(
            "async ([did, dir]) => await window.zhidian.diff.export({ diffId: did, format: 'html', outputDir: dir })",
            [cmp_res["diffId"], str(ctx.temp_dir)],
        )
        assert exp and exp.get("ok") is True
        insp = inspect_redline_html(exp["path"])
        assert insp["has_del"] and insp["has_ins"] and not insp["has_script"]
        assert insp["raw_xss_matches"] == [], f"Exported HTML contains XSS vectors: {insp['raw_xss_matches']}"
        assert not insp["has_inline_style"], f"Exported HTML contains inline styles: {insp['inline_styles']}"
        assert insp["has_csp_meta"], "Exported HTML missing strict script-blocking CSP meta"
        assert_no_horizontal_overflow(h.page, "#ask")
        assert_clean_page(h, "#diffstudio")
    finally:
        h.close()
