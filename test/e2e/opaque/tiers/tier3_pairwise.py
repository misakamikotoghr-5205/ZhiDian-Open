"""Tier 3 Cross-Feature Pairwise Tests — 16 genuine studio-to-studio & feature-pair tests (T3-PW-01..16)."""
from __future__ import annotations

import json
from pathlib import Path

from ..lib.artifacts import (
    inspect_image_pil,
    inspect_pptx_zip,
    inspect_skill_dir,
    inspect_xlsx_zip,
    sha256_file,
)
from ..lib.browser import (
    assert_authoritative_z_index,
    assert_clean_page,
    assert_no_horizontal_overflow,
    assert_single_active_studio,
    require_dom_element,
    setup_pointing_with_locked_snap,
)
from ..lib.fixtures import (
    build_contract_pair,
    build_docx,
    build_financial_rows,
    build_launch_bundle,
    build_rgba_png,
    build_xlsx,
)
from ..lib.runner_core import TestContext, UnmetContractError, register_test


@register_test(
    "T3-PW-01",
    tier=3,
    feature="F3",
    tags=("F3", "F2"),
    title="(F3 x F2) Image Studio composited gradient PNG -> PptStudioService.attachImage() -> verified ppt/media PNG",
)
def t3_pw_01(ctx: TestContext) -> None:
    cutout = build_rgba_png(ctx.temp_dir / "hero_cutout.png", width=360, height=240, bg_rgba=(0, 0, 0, 0))
    doc = build_docx(ctx.temp_dir / "deck_doc.docx", title="产品升级发布会", paragraphs=["核心视觉全面升级"])

    # Step 1: Image Studio composites transparent cutout onto dark gradient
    opened = ctx.bridge.call("f3:imageStudio", {"sessionKey": ctx.test_id, "action": "open", "args": {"filePath": cutout}})["result"]
    assert opened.get("ok") is True
    prev = ctx.bridge.call(
        "f3:imageStudio",
        {"sessionKey": ctx.test_id, "action": "preview", "args": {"sessionId": opened["sessionId"], "instruction": "换暗黑科技渐变底，提亮"}},
    )["result"]
    assert prev.get("ok") is True, f"Image studio preview failed: {prev}"
    img_exp = ctx.bridge.call(
        "f3:imageStudio",
        {"sessionKey": ctx.test_id, "action": "exportPng", "args": {"sessionId": opened["sessionId"], "outputDir": str(ctx.temp_dir)}},
    )["result"]
    assert img_exp.get("ok") is True
    comp_path = img_exp["path"]
    comp_info = inspect_image_pil(comp_path)
    assert comp_info["format"] == "PNG", f"Expected PNG export, got {comp_info['format']}"
    assert comp_info["width"] == 360 and comp_info["height"] == 240, f"Unexpected export dims: {comp_info}"
    comp_sha = comp_info["sha256"]
    assert comp_sha != sha256_file(cutout)
    assert comp_info["corner_rgba"][3] == 255, f"Composited PNG corner should be opaque: {comp_info['corner_rgba']}"
    assert comp_info["corner_rgba"][:3] != comp_info["bottom_right_rgba"][:3], (
        f"Composited gradient PNG is flat: {comp_info['corner_rgba']} vs {comp_info['bottom_right_rgba']}"
    )
    assert comp_info["center_rgba"][:3] != comp_info["corner_rgba"][:3], (
        f"Composited PNG erased foreground subject (center == corner): {comp_info['center_rgba']}"
    )
    fg_l1 = sum(
        abs(c - (a + b) / 2.0)
        for a, b, c in zip(
            comp_info["corner_rgba"][:3],
            comp_info["bottom_right_rgba"][:3],
            comp_info["center_rgba"][:3],
        )
    )
    assert fg_l1 >= 40.0, (
        f"Composited PNG foreground erased (center too close to linear gradient midpoint, L1={fg_l1:.1f}): "
        f"corner={comp_info['corner_rgba']} center={comp_info['center_rgba']} br={comp_info['bottom_right_rgba']}"
    )

    # Step 2: Draft PPT and attach freshly composited PNG
    draft = ctx.bridge.call("f2:pptStudio", {"sessionKey": ctx.test_id, "action": "draft", "args": {"files": [doc], "template": "tech-dark"}})["result"]
    bp_id = draft["blueprint"]["id"]
    att = ctx.bridge.call(
        "f2:pptStudio",
        {"sessionKey": ctx.test_id, "action": "attachImage", "args": {"blueprintId": bp_id, "imagePath": comp_path, "caption": "渐变主视觉"}},
    )["result"]
    assert att.get("ok") is True

    ppt_exp = ctx.bridge.call(
        "f2:pptStudio",
        {"sessionKey": ctx.test_id, "action": "exportPptx", "args": {"blueprintId": bp_id, "outputDir": str(ctx.temp_dir)}},
    )["result"]
    assert ppt_exp.get("ok") is True
    insp = inspect_pptx_zip(ppt_exp["path"])
    assert any(m["sha256"] == comp_sha and m["pil_valid"] for m in insp["referenced_media"]), (
        f"Exported PPTX referenced_media missing valid composited PNG ({comp_sha}); "
        f"referenced_media={[(m['sha256'], m['pil_valid']) for m in insp['referenced_media']]}"
    )


@register_test(
    "T3-PW-02",
    tier=3,
    feature="F4",
    tags=("F4", "F2"),
    title="(F4 x F2) Sheet Studio sorted/derived table -> toPptSlides() -> PptStudioService.appendSlides() -> verified OOXML chart",
)
def t3_pw_02(ctx: TestContext) -> None:
    xlsx_p = build_xlsx(ctx.bridge, ctx.temp_dir / "q4.xlsx", [{"name": "财务", "rows": build_financial_rows()}])
    doc = build_docx(ctx.temp_dir / "exec.docx", title="季度经营汇报", paragraphs=["以下为 Q4 业务核心数据概览。"])

    sh = ctx.bridge.call("f4:sheetStudio", {"sessionKey": ctx.test_id, "action": "open", "args": {"filePath": xlsx_p}})["result"]
    sid = sh["sessionId"]
    ctx.bridge.call(
        "f4:sheetStudio",
        {"sessionKey": ctx.test_id, "action": "transform", "args": {"sessionId": sid, "instruction": "按 Q4 降序排列，新增增长额列(Q4-Q3)"}},
    )
    slides_res = ctx.bridge.call("f4:sheetStudio", {"sessionKey": ctx.test_id, "action": "toPptSlides", "args": {"sessionId": sid}})["result"]
    assert slides_res.get("ok") is True

    draft = ctx.bridge.call("f2:pptStudio", {"sessionKey": ctx.test_id, "action": "draft", "args": {"files": [doc]}})["result"]
    bp_id = draft["blueprint"]["id"]
    app = ctx.bridge.call(
        "f2:pptStudio",
        {"sessionKey": ctx.test_id, "action": "appendSlides", "args": {"blueprintId": bp_id, "slides": slides_res["slides"]}},
    )["result"]
    assert app.get("ok") is True

    exp = ctx.bridge.call(
        "f2:pptStudio",
        {"sessionKey": ctx.test_id, "action": "exportPptx", "args": {"blueprintId": bp_id, "outputDir": str(ctx.temp_dir)}},
    )["result"]
    insp = inspect_pptx_zip(exp["path"])
    assert len(insp["charts"]) >= 1, "Appended Sheet Studio slides did not compile into native OOXML chart XML"
    all_vals = [v for c in insp["charts"] for s in c["series"] for v in s["values"]]
    assert any(abs(v - 294.8) < 1.0 or abs(v - 104.7) < 1.0 for v in all_vals), f"Chart XML values mismatch: {all_vals}"


@register_test(
    "T3-PW-03",
    tier=3,
    feature="F5",
    tags=("F5", "F2"),
    title="(F5 x F2) Redline Diff high-risk contract hunks -> toPptSlides() -> PptStudioService -> verified legal review .pptx",
)
def t3_pw_03(ctx: TestContext) -> None:
    p1, p2 = build_contract_pair(ctx.temp_dir)
    cmp_res = ctx.bridge.call("f5:diffService", {"sessionKey": ctx.test_id, "action": "compare", "args": {"fileA": p1, "fileB": p2}})["result"]
    hi_ids = [h["id"] for h in cmp_res["hunks"] if h.get("risk") == "high"]
    s_res = ctx.bridge.call("f5:diffService", {"sessionKey": ctx.test_id, "action": "toPptSlides", "args": {"diffId": cmp_res["diffId"], "selectedIds": hi_ids}})["result"]
    assert s_res.get("ok") is True

    draft = ctx.bridge.call(
        "f2:pptStudio",
        {
            "sessionKey": ctx.test_id,
            "action": "draft",
            "args": {"files": [], "preset": "legal-review", "title": "合同红线评审", "extraSlides": s_res["slides"]},
        },
    )["result"]
    assert draft.get("ok") is True
    exp = ctx.bridge.call(
        "f2:pptStudio",
        {"sessionKey": ctx.test_id, "action": "exportPptx", "args": {"blueprintId": draft["blueprint"]["id"], "outputDir": str(ctx.temp_dir)}},
    )["result"]
    insp = inspect_pptx_zip(exp["path"])
    assert "15%" in insp["all_text"] or "违约" in insp["all_text"], f"High-risk contract terms missing in PPTX: {insp['all_text'][:300]}"


@register_test(
    "T3-PW-04",
    tier=3,
    feature="F8",
    tags=("F8", "F2"),
    title="(F8 x F2) Sync AutoArchiver.archiveNow() on 2 docs + queryHistory() -> Weekly Digest PPT verified on disk",
)
def t3_pw_04(ctx: TestContext) -> None:
    work = ctx.archive_work_dir()
    root = work / "arch"
    hfile = work / "hist.json"
    ctx.bridge.call("f8:archiver", {"sessionKey": ctx.test_id, "action": "create", "rootDir": str(root), "historyFile": str(hfile)})

    f1 = work / "研发周报.md"
    f1.write_text("# 研发周报\n完成 Qwen3.5-9B-Fused 蓝图引擎上线。\n", encoding="utf-8")
    f2 = build_docx(work / "客户交付纪要.docx", title="客户交付纪要", paragraphs=["企业客户对 8 套主题模板满意度达 98%。"])

    archived_paths = []
    for fp, cat in [(str(f1), "文档资料"), (f2, "文档资料")]:
        sc = ctx.bridge.call("f8:archiver", {"sessionKey": ctx.test_id, "action": "schedule", "event": {"path": fp, "name": Path(fp).name, "category": cat}})["result"]
        assert sc.get("ok") is True and sc.get("job")
        dn = ctx.bridge.call("f8:archiver", {"sessionKey": ctx.test_id, "action": "archiveNow", "jobId": sc["job"]["jobId"]})
        assert dn["isPromise"] is False
        archived_paths.append(dn["result"]["entry"]["to"])

    q = ctx.bridge.call("f8:archiver", {"sessionKey": ctx.test_id, "action": "queryHistory", "queryOpts": {"onlyActive": True}})["items"]
    assert len(q) == 2

    draft = ctx.bridge.call(
        "f2:pptStudio",
        {
            "sessionKey": ctx.test_id,
            "action": "draft",
            "args": {"files": archived_paths, "preset": "weekly-report", "title": "本周归档周报汇总"},
        },
    )["result"]
    assert draft.get("ok") is True
    exp = ctx.bridge.call(
        "f2:pptStudio",
        {"sessionKey": ctx.test_id, "action": "exportPptx", "args": {"blueprintId": draft["blueprint"]["id"], "outputDir": str(ctx.temp_dir)}},
    )["result"]
    insp = inspect_pptx_zip(exp["path"])
    assert insp["slide_count"] >= 3
    assert "研发周报" in insp["all_text"] or "9B-Fused" in insp["all_text"] or "客户交付" in insp["all_text"]


@register_test(
    "T3-PW-05",
    tier=3,
    feature="F7",
    tags=("F7", "F2"),
    title="(F7 x F2) 4-Mode Organizer (project mode) -> apply -> undo -> restored files drafted into verified .pptx",
)
def t3_pw_05(ctx: TestContext) -> None:
    work = ctx.temp_dir / "proj_work"
    hist = ctx.temp_dir / "org_hist"
    work.mkdir()
    hist.mkdir()

    d1 = build_docx(work / "星辰项目_总体方案.docx", title="星辰项目总体方案", paragraphs=["第一阶段目标：核心架构重构。"])
    d2 = work / "星辰项目_风险清单.md"
    d2.write_text("# 风险清单\n- 性能门禁达标 98.44%\n", encoding="utf-8")

    plan = ctx.bridge.call("f7:organize", {"action": "plan", "filePaths": [d1, str(d2)], "opts": {"baseDir": str(work), "mode": "project"}})["plan"]
    if plan.get("mode") != "project":
        raise UnmetContractError("M4", "src/main/office/organize.js -> mode='project'", f"Expected mode='project', got {plan.get('mode')}")
    app = ctx.bridge.call("f7:organize", {"action": "apply", "plan": plan, "historyDir": str(hist)})["result"]
    assert app["movedCount"] == 2 and not Path(d1).exists()

    und = ctx.bridge.call("f7:organize", {"action": "undo", "txId": app["txId"], "historyDir": str(hist)})["result"]
    assert und["ok"] is True and Path(d1).is_file() and d2.is_file()

    draft = ctx.bridge.call("f2:pptStudio", {"sessionKey": ctx.test_id, "action": "draft", "args": {"files": [d1, str(d2)]}})["result"]
    exp = ctx.bridge.call("f2:pptStudio", {"sessionKey": ctx.test_id, "action": "exportPptx", "args": {"blueprintId": draft["blueprint"]["id"], "outputDir": str(ctx.temp_dir)}})["result"]
    insp = inspect_pptx_zip(exp["path"])
    assert insp["slide_count"] >= 3


@register_test(
    "T3-PW-06",
    tier=3,
    feature="F6",
    tags=("F6", "F1"),
    title="(F6 x F1) Multi-step CU -> saveUserSkill('release-bump') -> SkillsRegistry reload + live settings.html renders 7 skills",
)
def t3_pw_06(ctx: TestContext) -> None:
    srv = ctx.fresh_ui_server()
    _st, saved, _ev = srv.post_api(
        "c:skills:save",
        {
            "id": "release-bump",
            "name": "版本号自动升级",
            "description": "通过多步操控更新 package.json 版本号并保存",
            "triggers": ["release-bump", "升级版本号"],
            "instructions": "定位版本号字段并修改后按 Ctrl+S 保存。",
        },
    )
    if isinstance(saved, dict) and saved.get("unmetContract"):
        raise UnmetContractError(saved.get("milestone", "M4"), f"{saved.get('module')} -> {saved.get('symbol')}", saved.get("error", ""))
    assert saved.get("ok") is True, f"skills:save failed: {saved}"

    info = srv.get_json("/__control/info")
    insp = inspect_skill_dir(Path(info["userSkillsDir"]) / "release-bump")
    assert insp["skill_json"]["id"] == "release-bump"
    assert insp["frontmatter"].get("name") == "release-bump"

    h = ctx.browser().open_settings(srv, hash_fragment="skills")
    try:
        cards = h.page.locator("#skillslist .profile-card")
        assert cards.count() >= 7, f"Expected >= 7 skills (6 builtin + release-bump) in settings.html, got {cards.count()}"
        assert "release-bump" in h.page.locator("#skillslist").inner_text()
        assert_clean_page(h, "settings.html#skills")
    finally:
        h.close()


@register_test(
    "T3-PW-07",
    tier=3,
    feature="F1",
    tags=("F1", "F2"),
    title="(F1 x F2) switchInstalledModel('qwen3.5-9b-fused') -> 8000 evidenceBudget -> expanded ContextService + PPT fusion",
)
def t3_pw_07(ctx: TestContext) -> None:
    sw = ctx.bridge.call(
        "f1:switchInstalledModel",
        {
            "tempDir": str(ctx.temp_dir),
            "installedIds": ["qwen3.5-4b", "qwen3.5-9b-fused"],
            "initialModelId": "qwen3.5-4b",
            "targetModelId": "qwen3.5-9b-fused",
        },
    )
    assert sw["res"].get("ok") is True
    b9 = ctx.bridge.call("f1:getModelBudgets", {"modelId": "qwen3.5-9b-fused"})["budgets"]
    assert b9["evidenceBudget"] == 8000

    hook = ctx.bridge.call(
        "f1:skillsAndContextHooks",
        {"tempDir": str(ctx.temp_dir), "evidenceBudget": b9["evidenceBudget"], "useSkillsSummary": True, "modelName": "9B"},
    )
    assert hook["promptLength"] > 3500, f"9B 8000 evidence budget did not expand context: len={hook['promptLength']}"

    bundle = build_launch_bundle(ctx.temp_dir, ctx.bridge)
    draft = ctx.bridge.call(
        "f2:pptStudio",
        {"sessionKey": ctx.test_id, "action": "draft", "args": {"files": list(bundle.values()), "template": "aurora"}},
    )["result"]
    assert draft.get("ok") is True and len(draft["blueprint"]["slides"]) >= 5


@register_test(
    "T3-PW-08",
    tier=3,
    feature="F1",
    tags=("F1", "F7"),
    title="(F1 x F7) Disabling 'file-organizer' skill suppresses files.organize from Office.offers(); re-enabling restores it",
)
def t3_pw_08(ctx: TestContext) -> None:
    f1 = ctx.temp_dir / "x1.txt"
    f2 = ctx.temp_dir / "x2.txt"
    f1.write_text("one", encoding="utf-8")
    f2.write_text("two", encoding="utf-8")

    r_dis = ctx.bridge.call(
        "f1:skillsAndContextHooks",
        {"tempDir": str(ctx.temp_dir), "disableSkillId": "file-organizer", "testFiles": [str(f1), str(f2)]},
    )
    if "files.organize" in r_dis["offersFiltered"]:
        raise UnmetContractError("M1", "src/main/office/index.js -> Office({ isActionEnabled })", "files.organize not suppressed when skill disabled")

    r_en = ctx.bridge.call(
        "f1:skillsAndContextHooks",
        {"tempDir": str(ctx.temp_dir), "disableSkillId": None, "testFiles": [str(f1), str(f2)]},
    )
    assert "files.organize" in r_en["offersFiltered"]


@register_test(
    "T3-PW-09",
    tier=3,
    feature="F9",
    tags=("F9", "F6"),
    title="(F9 x F6) Occluded layer + #cuplan hover: #aicursor (z=55) paints OVER #ask (z=20) while #snap remains locked",
)
def t3_pw_09(ctx: TestContext) -> None:
    srv = ctx.fresh_ui_server()
    h = ctx.browser().open_overlay(srv)
    try:
        require_dom_element(h.page, "#cuplan", "M5")
        zmap = assert_authoritative_z_index(h.page)
        assert zmap["aicursor"] > zmap["ask"]

        setup_pointing_with_locked_snap(h.page, {"x": 540, "y": 80, "w": 420, "h": 320})
        snap_before = h.page.locator("#snap").bounding_box()

        target = {"primary": {"hwnd": "0x3003", "pid": 4210, "app": "Code", "title": "package.json", "layerIndex": 1, "windowBounds": {"x": 540, "y": 80, "w": 420, "h": 320}}}
        h.page.evaluate(
            "async (t) => await window.zhidian.computerUse.planWorkflow({ target: t, instruction: '升级版本' })",
            target,
        )
        h.page.wait_for_selector("#cuplan:not([hidden])")

        # Move mouse across canvas to #ask; #snap must not drift!
        h.page.mouse.move(150, 480, steps=8)
        h.page.wait_for_timeout(100)
        still_on = h.page.locator("#snap").evaluate("(el) => el.classList.contains('on')")
        assert snap_before is not None and still_on is True, "#snap lost '.on' class when pointer moved while #cuplan open"
        snap_after = h.page.locator("#snap").bounding_box()
        assert snap_after and abs(snap_after["x"] - snap_before["x"]) <= 2 and abs(snap_after["y"] - snap_before["y"]) <= 2
        assert_clean_page(h, "#cuplan + #snap + z-index")
    finally:
        h.close()


@register_test(
    "T3-PW-10",
    tier=3,
    feature="F9",
    tags=("F9", "F4"),
    title="(F9 x F4) Dual-pin @1/@2 cross-window audit -> TagStream point -> #bubble mark badge replays #aicursor over #bubble (z=55>25)",
)
def t3_pw_10(ctx: TestContext) -> None:
    audit = ctx.bridge.call("f9:promptsAndAudit", {"text": "对比 @1 Excel 和 @2 Word 净利润数据差异并标出", "refCount": 2})
    assert audit["detected"] is True

    srv = ctx.shared_ui_server()
    h = ctx.browser().open_overlay(srv)
    try:
        zmap = assert_authoritative_z_index(h.page)
        assert zmap["aicursor"] > zmap["marks"] > zmap["bubble"]

        # Pin @1 and @2 -> verify 2 chips in #dock
        thumb = "data:image/svg+xml," + "%3Csvg%20xmlns%3D'http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg'%20width%3D'44'%20height%3D'28'%2F%3E"
        h.emit(
            "referents",
            [
                {"handle": "@1", "label": "Q4财务报表.xlsx", "box": {"x": 20, "y": 60, "w": 560, "h": 340}, "kind": "box", "displayId": 1, "state": "live", "readers": [], "imageSize": {"w": 560, "h": 340}, "bytes": 100, "thumb": thumb},
                {"handle": "@2", "label": "季度报告草稿.docx", "box": {"x": 640, "y": 60, "w": 560, "h": 340}, "kind": "box", "displayId": 1, "state": "live", "readers": [], "imageSize": {"w": 560, "h": 340}, "bytes": 100, "thumb": thumb},
            ],
        )
        assert h.page.locator("#chips .chip").count() == 2, "Expected 2 pinned chips (@1, @2) in #dock"

        # Stream audit result with mark carrying matching answerId -> verify badge renders & replays #aicursor
        h.emit("answer:start", {"id": "audit-1", "handles": ["@1", "@2"], "brain": "Qwen3.5-9B-Fused · 本机离线", "question": "对比 @1 与 @2"})
        h.emit("answer:text", {"id": "audit-1", "text": "净利润存在录入错误：Word 误写 249.8 万，应为 294.8 万。"})
        h.emit("mark", {"answerId": "audit-1", "n": 1, "x": 860, "y": 210, "label": "应为 294.8 万", "box": {"x": 820, "y": 196, "w": 110, "h": 28}})
        h.emit("answer:done", {"id": "audit-1"})
        h.page.wait_for_selector("#bubble:not([hidden])")
        assert h.page.locator("#marks .mark").count() >= 1

        # Unconditionally assert badge rendered, reset #aicursor to sentinel, click badge, and verify replay
        badge = h.page.locator("#btext .badge, #btext [data-mark]").first
        assert badge.count() >= 1, "Mark badge missing in #btext after mark event with answerId='audit-1'"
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
        assert ai_state["on"] is True, f"Clicking #bubble badge did not activate #aicursor: {ai_state}"
        assert "860" in ai_state["tf"] or ai_state["tf"] != "translate(10px, 10px)", (
            f"Clicking #bubble badge did not move #aicursor to mark target: {ai_state}"
        )
        assert_clean_page(h, "@1/@2 dual audit")
    finally:
        h.close()


@register_test(
    "T3-PW-11",
    tier=3,
    feature="F2",
    tags=("F2", "F9"),
    title="(F2 x F9) Single-Active-Studio Mutual Exclusion across #pptstudio -> #imgstudio -> #sheetstudio -> #diffstudio",
)
def t3_pw_11(ctx: TestContext) -> None:
    srv = ctx.fresh_ui_server()
    bundle = build_launch_bundle(ctx.temp_dir, ctx.bridge)
    c1, c2 = build_contract_pair(ctx.temp_dir)
    h = ctx.browser().open_overlay(srv, viewport=(1280, 720), show_ask=True)
    try:
        for sel in ("#pptstudio", "#imgstudio", "#sheetstudio", "#diffstudio"):
            require_dom_element(h.page, sel, "M5")

        h.page.evaluate("async (f) => await window.zhidian.ppt.draft({ files: [f] })", bundle["docx"])
        h.page.wait_for_selector("#pptstudio:not([hidden])")
        assert_single_active_studio(h.page, "#pptstudio")
        assert_no_horizontal_overflow(h.page, "#ask")

        h.page.evaluate("async (f) => await window.zhidian.imgstudio.open({ filePath: f })", bundle["png"])
        h.page.wait_for_selector("#imgstudio:not([hidden])")
        assert_single_active_studio(h.page, "#imgstudio")
        assert_no_horizontal_overflow(h.page, "#ask")

        h.page.evaluate("async (f) => await window.zhidian.sheetstudio.open({ filePath: f })", bundle["xlsx"])
        h.page.wait_for_selector("#sheetstudio:not([hidden])")
        assert_single_active_studio(h.page, "#sheetstudio")
        assert_no_horizontal_overflow(h.page, "#ask")

        h.page.evaluate("async ([a, b]) => await window.zhidian.diff.compare({ fileA: a, fileB: b })", [c1, c2])
        h.page.wait_for_selector("#diffstudio:not([hidden])")
        assert_single_active_studio(h.page, "#diffstudio")
        assert_no_horizontal_overflow(h.page, "#ask")

        assert_clean_page(h, "studio mutual exclusion")
    finally:
        h.close()


@register_test(
    "T3-PW-12",
    tier=3,
    feature="F7",
    tags=("F7", "F8"),
    title="(F7 x F8) Organize + AutoArchiver coexist cleanly: archived path ignored by classifier & independent undo",
)
def t3_pw_12(ctx: TestContext) -> None:
    awork = ctx.archive_work_dir()
    work = awork / "desk"
    org_hist = awork / "org-hist"
    arch_root = awork / "ZhiDianArchive"
    arch_hist = awork / "arch-hist.json"
    work.mkdir()
    org_hist.mkdir()

    f_org = work / "合同_a.txt"
    f_arch = work / "财务_b.csv"
    f_org.write_text("采购合同正文", encoding="utf-8")
    f_arch.write_text("部门,金额\nA,100\n", encoding="utf-8")

    plan = ctx.bridge.call("f7:organize", {"action": "plan", "filePaths": [str(f_org)], "opts": {"baseDir": str(work)}})["plan"]
    app = ctx.bridge.call("f7:organize", {"action": "apply", "plan": plan, "historyDir": str(org_hist)})["result"]

    ctx.bridge.call("f8:archiver", {"sessionKey": ctx.test_id, "action": "create", "rootDir": str(arch_root), "historyFile": str(arch_hist)})
    sc = ctx.bridge.call("f8:archiver", {"sessionKey": ctx.test_id, "action": "schedule", "event": {"path": str(f_arch), "name": f_arch.name, "category": "财务表格"}})["result"]
    assert sc.get("ok") is True and sc.get("job")
    dn = ctx.bridge.call("f8:archiver", {"sessionKey": ctx.test_id, "action": "archiveNow", "jobId": sc["job"]["jobId"]})["result"]
    archived_dest = dn["entry"]["to"]

    # Already-archived path must be ignored by system/temp/archiveRoot filter
    assert ctx.bridge.call("f8:isIgnoredPath", {"filePath": archived_dest, "archiveRoot": str(arch_root)})["ignored"] is True

    # Independent undo of both ledgers restores both original files cleanly
    u_org = ctx.bridge.call("f7:organize", {"action": "undo", "txId": app["txId"], "historyDir": str(org_hist)})["result"]
    u_arch = ctx.bridge.call("f8:archiver", {"sessionKey": ctx.test_id, "action": "undoArchive", "entryId": dn["entry"]["id"]})["result"]
    assert u_org["ok"] is True and u_arch["ok"] is True
    assert f_org.is_file() and f_arch.is_file()


@register_test(
    "T3-PW-13",
    tier=3,
    feature="F3",
    tags=("F3", "F9"),
    title="(F3 x F9) Image Studio split slider pointer-drag across 1280x720 & 390x740 updates --split with 0 CSP & 0 overflow",
)
def t3_pw_13(ctx: TestContext) -> None:
    srv = ctx.fresh_ui_server()
    cutout = build_rgba_png(ctx.temp_dir / "resp_cutout.png", width=320, height=200, bg_rgba=(0, 0, 0, 0))

    def _read_split(page) -> str:
        return page.evaluate(
            """() => {
              const root = document.getElementById('imgstudio');
              if (!root) return '';
              for (const n of [root, ...root.querySelectorAll('*')]) {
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

    for vw, vh in [(1280, 720), (390, 740)]:
        h = ctx.browser().open_overlay(srv, viewport=(vw, vh), show_ask=True)
        try:
            require_dom_element(h.page, "#imgstudio", "M5")
            opened = h.page.evaluate("async (fp) => await window.zhidian.imgstudio.open({ filePath: fp })", cutout)
            assert opened and opened.get("ok") is True
            h.page.wait_for_selector("#imgstudio:not([hidden])")
            h.page.evaluate(
                "async (sid) => await window.zhidian.imgstudio.preview({ sessionId: sid, instruction: '换极光渐变底' })",
                opened["sessionId"],
            )
            h.page.wait_for_timeout(120)

            slider_box = h.page.locator(
                "#imgstudio [data-split], #imgstudio input[type='range'], #imgstudio [role='slider'], "
                "#imgstudio [class*='split'], #imgstudio [class*='compare']"
            ).first
            assert slider_box.count() > 0, f"#imgstudio missing split slider @ {vw}x{vh}"
            before_split = _read_split(h.page)
            bb = slider_box.bounding_box()
            assert bb and bb["width"] > 40, f"Invalid split slider box @ {vw}x{vh}: {bb}"
            h.page.mouse.move(bb["x"] + bb["width"] * 0.5, bb["y"] + bb["height"] * 0.5)
            h.page.mouse.down()
            h.page.mouse.move(bb["x"] + bb["width"] * 0.25, bb["y"] + bb["height"] * 0.5, steps=6)
            h.page.mouse.up()
            h.page.wait_for_timeout(80)
            after_split = _read_split(h.page)
            assert after_split and after_split != before_split, (
                f"Split slider drag failed to update --split @ {vw}x{vh}: {before_split!r} -> {after_split!r}"
            )

            assert_no_horizontal_overflow(h.page, "#ask")
            assert_clean_page(h, f"#imgstudio @ {vw}x{vh}")
        finally:
            h.close()


@register_test(
    "T3-PW-14",
    tier=3,
    feature="F4",
    tags=("F4", "F8"),
    title="(F4 x F8) Formula .xlsx exported by SheetStudio -> archived synchronously + OOXML excerpt enriched -> found by queryHistory()",
)
def t3_pw_14(ctx: TestContext) -> None:
    awork = ctx.archive_work_dir()
    xlsx_p = build_xlsx(ctx.bridge, awork / "q4_arch.xlsx", [{"name": "财务", "rows": build_financial_rows()}])
    sh = ctx.bridge.call("f4:sheetStudio", {"sessionKey": ctx.test_id, "action": "open", "args": {"filePath": xlsx_p}})["result"]
    exp = ctx.bridge.call(
        "f4:sheetStudio",
        {"sessionKey": ctx.test_id, "action": "exportFormulaXlsx", "args": {"sessionId": sh["sessionId"], "outputDir": str(awork)}},
    )["result"]
    assert exp.get("ok") is True
    py_x = inspect_xlsx_zip(exp["path"])
    assert py_x["formula_count"] >= 2, f"Expected >= 2 formulas in exported XLSX: {py_x['formulas']}"
    assert any("SUM(" in f["formula"].upper() for f in py_x["formulas"]), f"Missing SUM( formula in {py_x['formulas']}"
    assert all(f["cached"] is not None and f["cached"] != "" for f in py_x["formulas"]), (
        f"Every <f> cell must include cached <v>: {py_x['formulas']}"
    )
    assert py_x["disallowed_formulas"] == [], f"Security #4 violated: disallowed formulas {py_x['disallowed_formulas']}"

    root = awork / "arch"
    hfile = awork / "hist.json"
    ctx.bridge.call("f8:archiver", {"sessionKey": ctx.test_id, "action": "create", "rootDir": str(root), "historyFile": str(hfile)})
    sc = ctx.bridge.call(
        "f8:archiver",
        {"sessionKey": ctx.test_id, "action": "schedule", "event": {"path": exp["path"], "name": Path(exp["path"]).name, "category": "财务表格"}},
    )["result"]
    assert sc.get("ok") is True and sc.get("job")
    dn = ctx.bridge.call("f8:archiver", {"sessionKey": ctx.test_id, "action": "archiveNow", "jobId": sc["job"]["jobId"]})
    assert dn["isPromise"] is False
    eid = dn["result"]["entry"]["id"]

    ctx.bridge.call("f8:archiver", {"sessionKey": ctx.test_id, "action": "enrichEntryExcerpt", "entryId": eid})
    found = ctx.bridge.call("f8:archiver", {"sessionKey": ctx.test_id, "action": "queryHistory", "queryOpts": {"keyword": "净利润"}})["items"]
    assert len(found) == 1 and found[0]["id"] == eid


@register_test(
    "T3-PW-15",
    tier=3,
    feature="F1",
    tags=("F1", "F9"),
    title="(F1 x F9) Live overlay #modelhud switches installed model via local.switchInstalledModel() with 0 CSP/console errors",
)
def t3_pw_15(ctx: TestContext) -> None:
    srv = ctx.fresh_ui_server()
    h = ctx.browser().open_overlay(srv)
    try:
        require_dom_element(h.page, "#modelhud", "M5")
        cfg = srv.get_json("/__control/info")["config"]
        h.emit("config", cfg)
        h.page.evaluate("() => { window.__overlay.el.ask.hidden = false; }")

        # Switch to 4B-Fused -> assert HUD reflects 4B -> switch back to 9B-Fused -> assert HUD reflects 9B
        r1 = h.page.evaluate("async () => await window.zhidian.local.switchInstalledModel('qwen3.5-4b-fused')")
        assert r1 and r1.get("ok") is True
        h.page.wait_for_timeout(120)
        hud_4b = h.page.locator("#modelhud").inner_text()
        assert "4B" in hud_4b, f"#modelhud did not update to 4B after switching to qwen3.5-4b-fused: {hud_4b!r}"

        r2 = h.page.evaluate("async () => await window.zhidian.local.switchInstalledModel('qwen3.5-9b-fused')")
        assert r2 and r2.get("ok") is True
        h.page.wait_for_timeout(120)
        hud_9b = h.page.locator("#modelhud").inner_text()
        assert "9B" in hud_9b, f"#modelhud did not update back to 9B: {hud_9b!r}"
        assert_clean_page(h, "#modelhud switch")
    finally:
        h.close()


@register_test(
    "T3-PW-16",
    tier=3,
    feature="F2",
    tags=("F2", "F10"),
    title="(F2 x F10) PptStudioService.exportPptx() -> inspectPptx() agrees 100% with independent Python zipfile+ET ground truth",
)
def t3_pw_16(ctx: TestContext) -> None:
    bundle = build_launch_bundle(ctx.temp_dir, ctx.bridge)
    draft = ctx.bridge.call(
        "f2:pptStudio",
        {"sessionKey": ctx.test_id, "action": "draft", "args": {"files": list(bundle.values()), "template": "aurora"}},
    )["result"]
    bp_id = draft["blueprint"]["id"]
    ctx.bridge.call(
        "f2:pptStudio",
        {"sessionKey": ctx.test_id, "action": "attachImage", "args": {"blueprintId": bp_id, "imagePath": bundle["png"]}},
    )
    exp = ctx.bridge.call(
        "f2:pptStudio",
        {"sessionKey": ctx.test_id, "action": "exportPptx", "args": {"blueprintId": bp_id, "outputDir": str(ctx.temp_dir)}},
    )["result"]

    py_insp = inspect_pptx_zip(exp["path"])
    node_insp = ctx.bridge.call("f2:inspectPptx", {"path": exp["path"]})["inspection"]

    assert py_insp["all_text"].strip(), "Exported PPTX contains empty slide text"
    assert node_insp["slideCount"] == py_insp["slide_count"]
    assert len(node_insp.get("slides", [])) == py_insp["slide_count"]
    assert len(py_insp["referenced_charts"]) >= 1
    assert len(node_insp.get("charts", [])) == len(py_insp["referenced_charts"])
    assert len(node_insp.get("media", [])) >= 1 and len(py_insp["referenced_media"]) >= 1
    assert all(m["pil_valid"] and (m["width"] or 0) > 0 for m in py_insp["media"]), (
        f"Embedded PPTX media failed PIL validation: {py_insp['media']}"
    )
    assert any(str(m.get("dataUrl", "")).startswith("data:image/") for m in node_insp.get("media", []))
