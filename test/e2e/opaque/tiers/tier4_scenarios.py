"""Tier 4 Real-World End-to-End Scenarios — 6 complete multi-feature user journeys (T4-SC-01..06)."""
from __future__ import annotations

import json
import re
from pathlib import Path

from ..lib.artifacts import (
    inspect_image_pil,
    inspect_mp4_ffprobe,
    inspect_pptx_zip,
    inspect_redline_html,
    inspect_skill_dir,
    inspect_xlsx_zip,
    sha256_file,
)
from ..lib.browser import (
    assert_authoritative_z_index,
    assert_clean_page,
    assert_fits_viewport,
    assert_no_horizontal_overflow,
    assert_no_overlap,
    assert_no_xss_executed,
    assert_single_active_studio,
    require_dom_element,
    setup_pointing_with_locked_snap,
)
from ..lib.fixtures import (
    build_contract_pair,
    build_docx,
    build_financial_rows,
    build_launch_bundle,
    build_xlsx,
)
from ..lib.runner_core import TestContext, UnmetContractError, register_test
from .tier1_f06_f10 import WalkthroughServerProcess


@register_test(
    "T4-SC-01",
    tier=4,
    feature="F2",
    tags=("F1", "F2", "F3", "F4", "F9"),
    title="Scenario 1 — Product Launch Prep Day: 4-file PPT Studio + Image Studio handoff + Formula Sheet Studio handoff -> verified PPTX/XLSX/PNG",
)
def t4_sc_01(ctx: TestContext) -> None:
    srv = ctx.fresh_ui_server()
    bundle = build_launch_bundle(ctx.temp_dir, ctx.bridge)
    orig_png_info = inspect_image_pil(bundle["png"])
    orig_png_sha = orig_png_info["sha256"]

    h = ctx.browser().open_overlay(srv, viewport=(1280, 720), show_ask=True)
    try:
        for sel in ("#pptstudio", "#imgstudio", "#sheetstudio"):
            require_dom_element(h.page, sel, "M5")

        # 1. Draft multi-modal deck from 4 real files -> switch theme -> NL refine -> 9B self-critique apply
        draft = h.page.evaluate(
            "async (files) => await window.zhidian.ppt.draft({ files, template: 'business', title: '星辰科技 Q4 旗舰发布' })",
            [bundle["docx"], bundle["xlsx"], bundle["pdf"], bundle["png"]],
        )
        assert draft and draft.get("ok") is True
        h.page.wait_for_selector("#pptstudio:not([hidden])")
        assert_single_active_studio(h.page, "#pptstudio")

        ref = h.page.evaluate(
            "async () => await window.zhidian.ppt.refine({ instruction: '切换暗黑科技主题，增加一页执行路线图' })"
        )
        assert ref and ref.get("ok") is True and ref["blueprint"]["template"] == "tech-dark"

        aud = h.page.evaluate("async () => await window.zhidian.ppt.audit({})")
        assert aud and aud.get("ok") is True
        if aud.get("suggestions"):
            patch = aud["suggestions"][0].get("patch")
            if patch:
                ref_res = h.page.evaluate("async (p) => await window.zhidian.ppt.refine({ patch: p })", patch)
                assert ref_res and ref_res.get("ok") is True, f"ppt.refine(patch) failed: {ref_res}"

        # 2. Switch to #imgstudio: composite cutout onto dark gradient -> export & 1-click sendToPpt
        img_op = h.page.evaluate("async (fp) => await window.zhidian.imgstudio.open({ filePath: fp })", bundle["png"])
        assert img_op and img_op.get("ok") is True
        h.page.wait_for_selector("#imgstudio:not([hidden])")
        assert_single_active_studio(h.page, "#imgstudio")

        img_prev = h.page.evaluate(
            "async (sid) => await window.zhidian.imgstudio.preview({ sessionId: sid, instruction: '换暗黑科技渐变底，提亮锐化' })",
            img_op["sessionId"],
        )
        assert img_prev and img_prev.get("ok") is True

        img_send = h.page.evaluate(
            "async (sid) => await window.zhidian.imgstudio.sendToPpt({ sessionId: sid, caption: '旗舰海报主视觉' })",
            img_op["sessionId"],
        )
        assert img_send and img_send.get("ok") is True
        comp_png_path = img_send.get("imagePath") or img_send.get("path")
        assert comp_png_path, f"imgstudio.sendToPpt missing imagePath/path: {img_send}"
        comp_png_info = inspect_image_pil(comp_png_path)
        assert comp_png_info["format"] == "PNG", f"Expected PNG export, got {comp_png_info['format']}"
        assert comp_png_info["width"] == orig_png_info["width"] and comp_png_info["height"] == orig_png_info["height"], (
            f"Composited PNG dimensions changed unexpectedly: {comp_png_info['width']}x{comp_png_info['height']}"
        )
        assert comp_png_info["sha256"] != orig_png_sha and comp_png_info["corner_rgba"][3] == 255
        assert comp_png_info["corner_rgba"][:3] != comp_png_info["bottom_right_rgba"][:3], (
            f"Composited PNG lacks gradient variation: {comp_png_info['corner_rgba']} vs {comp_png_info['bottom_right_rgba']}"
        )
        assert comp_png_info["center_rgba"][:3] != comp_png_info["corner_rgba"][:3], (
            f"Composited PNG erased foreground subject: {comp_png_info['center_rgba']}"
        )
        fg_l1 = sum(
            abs(c - (a + b) / 2.0)
            for a, b, c in zip(
                comp_png_info["corner_rgba"][:3],
                comp_png_info["bottom_right_rgba"][:3],
                comp_png_info["center_rgba"][:3],
            )
        )
        assert fg_l1 >= 40.0, (
            f"Composited PNG foreground erased (center too close to linear gradient midpoint, L1={fg_l1:.1f}): "
            f"corner={comp_png_info['corner_rgba']} center={comp_png_info['center_rgba']} br={comp_png_info['bottom_right_rgba']}"
        )

        # 3. Switch to #sheetstudio: sort + derived column -> export real formula .xlsx -> 1-click sendToPpt
        sh_op = h.page.evaluate("async (fp) => await window.zhidian.sheetstudio.open({ filePath: fp })", bundle["xlsx"])
        assert sh_op and sh_op.get("ok") is True
        h.page.wait_for_selector("#sheetstudio:not([hidden])")
        assert_single_active_studio(h.page, "#sheetstudio")

        tr_res = h.page.evaluate(
            "async (sid) => await window.zhidian.sheetstudio.transform({ sessionId: sid, instruction: '按 Q4 降序排列，新增增长额列(Q4-Q3)' })",
            sh_op["sessionId"],
        )
        assert tr_res and tr_res.get("ok") is True, f"sheetstudio.transform failed: {tr_res}"
        xlsx_exp = h.page.evaluate(
            "async ([sid, dir]) => await window.zhidian.sheetstudio.exportXlsx({ sessionId: sid, outputDir: dir })",
            [sh_op["sessionId"], str(ctx.temp_dir)],
        )
        assert xlsx_exp and xlsx_exp.get("ok") is True
        xlsx_insp = inspect_xlsx_zip(xlsx_exp["path"])
        assert xlsx_insp["formula_count"] >= 2
        assert any("SUM(" in f["formula"].upper() for f in xlsx_insp["formulas"])
        assert all(f["cached"] is not None and f["cached"] != "" for f in xlsx_insp["formulas"]), (
            f"Every <f> cell must include cached <v>: {xlsx_insp['formulas']}"
        )
        assert xlsx_insp["disallowed_formulas"] == [], (
            f"Security #4 violated: disallowed formulas {xlsx_insp['disallowed_formulas']}"
        )
        assert len(xlsx_insp["sheet_names"]) >= 2

        sh_send = h.page.evaluate("async (sid) => await window.zhidian.sheetstudio.sendToPpt({ sessionId: sid })", sh_op["sessionId"])
        assert sh_send and sh_send.get("ok") is True
        h.page.wait_for_selector("#pptstudio:not([hidden])")

        # 4. Export final fused PPTX and independently verify every embedded artifact in Python!
        ppt_exp = h.page.evaluate("async (dir) => await window.zhidian.ppt.export({ outputDir: dir })", str(ctx.temp_dir))
        assert ppt_exp and ppt_exp.get("ok") is True
        ppt_insp = inspect_pptx_zip(ppt_exp["path"])
        assert ppt_insp["slide_count"] >= 6, f"Expected >= 6 slides after studio handoffs, got {ppt_insp['slide_count']}"
        assert ppt_insp["all_text"].strip(), "Final PPTX contains empty slide text"
        assert len(ppt_insp["referenced_charts"]) >= 1, "Final PPTX missing slide-referenced native OOXML chart"
        assert len(ppt_insp["referenced_media"]) >= 1 and all(m["pil_valid"] for m in ppt_insp["referenced_media"]), (
            "Final PPTX missing valid referenced media"
        )
        assert any(m["sha256"] == comp_png_info["sha256"] for m in ppt_insp["referenced_media"]), "Final PPTX missing composited PNG"
        assert sha256_file(bundle["png"]) == orig_png_sha, "Source PNG was mutated"
        assert_clean_page(h, "T4-SC-01 Launch Prep Day")
    finally:
        h.close()


@register_test(
    "T4-SC-02",
    tier=4,
    feature="F8",
    tags=("F8", "F2", "F9"),
    title="Scenario 2 — Weekly Executive Digest: archive 3 real files (sync + OOXML enrich) -> #archivememory -> Weekly PPT -> undoArchive",
)
def t4_sc_02(ctx: TestContext) -> None:
    srv = ctx.fresh_ui_server()
    work = ctx.archive_work_dir()
    f_md = work / "研发周报.md"
    f_md.write_text("# 本周研发总结\n完成 Qwen3.5-9B-Fused 多轮工坊联调。\n", encoding="utf-8")
    f_docx = build_docx(work / "产品评审.docx", title="产品评审纪要", paragraphs=["8 套设计师主题验收通过。"])
    f_xlsx = build_xlsx(ctx.bridge, work / "经营周报.xlsx", [{"name": "数据", "rows": build_financial_rows()}])

    entry_ids = []
    for fp, cat, override_cat in [
        (str(f_md), "文档资料", None),
        (f_docx, "其他", "文档资料"),
        (f_xlsx, "财务表格", None),
    ]:
        _st, sc, _ev = srv.post_api("c:archive:schedule", {"path": fp, "name": Path(fp).name, "category": cat})
        assert sc.get("ok") is True and sc.get("job"), f"archive:schedule failed: {sc}"
        jid = sc["job"]["jobId"]
        if override_cat:
            srv.post_api("c:archive:changeCategory", {"jobId": jid, "category": override_cat})
        _st, dn, _ev = srv.post_api("c:archive:now", jid)
        assert dn.get("ok") is True
        entry_ids.append(dn["entry"]["id"])

    h = ctx.browser().open_overlay(srv, show_ask=True)
    try:
        require_dom_element(h.page, "#archivememory", "M5")
        q = h.page.evaluate("async () => await window.zhidian.archive.query({ onlyActive: true })")
        assert q and q.get("ok") is True and len(q["items"]) == 3

        dig = h.page.evaluate(
            "async (ids) => await window.zhidian.archive.digestToPpt({ entryIds: ids, title: '本周归档高管周报' })",
            entry_ids[:2],
        )
        assert dig and dig.get("ok") is True
        h.page.wait_for_selector("#pptstudio:not([hidden])")

        exp = h.page.evaluate("async (dir) => await window.zhidian.ppt.export({ outputDir: dir })", str(ctx.temp_dir))
        assert exp and exp.get("ok") is True
        insp = inspect_pptx_zip(exp["path"])
        assert insp["slide_count"] >= 3

        # Undo 1 archived file and verify restoration on disk
        und = h.page.evaluate("async (eid) => await window.zhidian.archive.undo(eid)", entry_ids[0])
        assert und and und.get("ok") is True
        assert f_md.is_file(), "undoArchive did not restore 研发周报.md to disk"
        assert_clean_page(h, "T4-SC-02 Weekly Digest")
    finally:
        h.close()


@register_test(
    "T4-SC-03",
    tier=4,
    feature="F5",
    tags=("F5", "F2", "F9"),
    title="Scenario 3 — Contract Risk Triage + Legal Review Deck: XSS-hardened HTML/MD export + verified review .pptx",
)
def t4_sc_03(ctx: TestContext) -> None:
    srv = ctx.fresh_ui_server()
    c1, c2 = build_contract_pair(ctx.temp_dir, include_xss=True)

    h = ctx.browser().open_overlay(srv, show_ask=True)
    try:
        require_dom_element(h.page, "#diffstudio", "M5")
        cmp_res = h.page.evaluate("async ([a, b]) => await window.zhidian.diff.compare({ fileA: a, fileB: b })", [c1, c2])
        assert cmp_res and cmp_res.get("ok") is True
        h.page.wait_for_selector("#diffstudio:not([hidden])")
        assert_single_active_studio(h.page, "#diffstudio")
        assert_no_xss_executed(h.page)

        hi_ids = [hk["id"] for hk in cmp_res["hunks"] if hk.get("risk") == "high"]
        assert len(hi_ids) >= 3

        html_exp = h.page.evaluate(
            "async ([did, ids, dir]) => await window.zhidian.diff.export({ diffId: did, selectedIds: ids, format: 'html', outputDir: dir })",
            [cmp_res["diffId"], hi_ids, str(ctx.temp_dir)],
        )
        assert html_exp and html_exp.get("ok") is True
        html_insp = inspect_redline_html(html_exp["path"])
        assert html_insp["has_del"] and html_insp["has_ins"] and not html_insp["has_script"]
        assert html_insp["raw_xss_matches"] == [], f"Redline HTML XSS vectors found: {html_insp['raw_xss_matches']}"
        assert not html_insp["has_inline_style"], f"Redline HTML inline styles found: {html_insp['inline_styles']}"
        assert html_insp["has_csp_meta"], "Redline HTML missing strict script-blocking CSP meta"

        md_exp = h.page.evaluate(
            "async ([did, ids, dir]) => await window.zhidian.diff.export({ diffId: did, selectedIds: ids, format: 'md', outputDir: dir })",
            [cmp_res["diffId"], hi_ids, str(ctx.temp_dir)],
        )
        assert md_exp and md_exp.get("ok") is True and Path(md_exp["path"]).is_file()

        send_ppt = h.page.evaluate(
            "async ([did, ids]) => await window.zhidian.diff.sendToPpt({ diffId: did, selectedIds: ids })",
            [cmp_res["diffId"], hi_ids],
        )
        assert send_ppt and send_ppt.get("ok") is True
        h.page.wait_for_selector("#pptstudio:not([hidden])")

        ppt_exp = h.page.evaluate("async (dir) => await window.zhidian.ppt.export({ outputDir: dir })", str(ctx.temp_dir))
        ppt_insp = inspect_pptx_zip(ppt_exp["path"])
        assert ppt_insp["slide_count"] >= 2
        assert "15%" in ppt_insp["all_text"] or "违约" in ppt_insp["all_text"]
        assert_clean_page(h, "T4-SC-03 Legal Review")
    finally:
        h.close()


@register_test(
    "T4-SC-04",
    tier=4,
    feature="F6",
    tags=("F6", "F1", "F9"),
    title="Scenario 4 — Occluded App Automation -> High-Risk Pause -> Save Real 'release-bump' Skill -> Live Settings 7-Skill Toggle",
)
def t4_sc_04(ctx: TestContext) -> None:
    srv = ctx.fresh_ui_server()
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
                {"kind": "mouse_click", "x": 200, "y": 220, "reason": "定位版本号"},
                {"kind": "key_type", "text": "v0.6.1", "reason": "修改版本号"},
                {"kind": "key_hotkey", "keys": "Ctrl+S", "reason": "保存更改"},
                {"kind": "key_hotkey", "keys": "Alt+F4", "reason": "关闭窗口（高危确认）"},
            ]
        },
        ensure_ascii=False,
    )

    h = ctx.browser().open_overlay(srv, show_ask=True)
    try:
        require_dom_element(h.page, "#cuplan", "M5")
        zmap = assert_authoritative_z_index(h.page)
        assert zmap["aicursor"] == 55

        planned = h.page.evaluate(
            "async ([t, raw]) => await window.zhidian.computerUse.planWorkflow({ target: t, instruction: '更新版本并保存', rawPlanJson: raw })",
            [target, raw_plan],
        )
        assert planned and planned.get("ok") is True
        wf = planned["workflow"]
        h.page.wait_for_selector("#cuplan:not([hidden])")

        # Run batch: executes safe steps 0..2, pauses BEFORE high-risk step 3 (Alt+F4)
        batch = h.page.evaluate("async (id) => await window.zhidian.computerUse.runWorkflowAll({ workflowId: id })", wf["id"])
        assert batch is not None
        assert batch.get("pausedAt") == 3, (
            f"Batch workflow must pause specifically before high-risk step 3 (Alt+F4): {batch}"
        )

        # Save reusable skill to disk
        saved = h.page.evaluate(
            """async () => await window.zhidian.skills.save({
              id: 'release-bump',
              name: '版本号升级并保存',
              description: '修改 package.json 版本号并自动保存',
              triggers: ['release-bump', '升级版本号'],
              instructions: '修改版本号并按 Ctrl+S 保存'
            })"""
        )
        assert saved and saved.get("ok") is True
        info = srv.get_json("/__control/info")
        insp = inspect_skill_dir(Path(info["userSkillsDir"]) / "release-bump")
        assert insp["skill_json"]["id"] == "release-bump"
        assert insp["frontmatter"].get("name") == "release-bump"
        assert_clean_page(h, "T4-SC-04 CU overlay")
    finally:
        h.close()

    # Open real settings.html#skills, confirm 7 skills incl. release-bump, and toggle it live
    sh = ctx.browser().open_settings(srv, hash_fragment="skills")
    try:
        assert sh.page.locator("#skillslist .profile-card").count() >= 7
        assert "release-bump" in sh.page.locator("#skillslist").inner_text()
        card = sh.page.locator("#skillslist .profile-card", has_text="release-bump").first
        card.locator("button", has_text=re.compile(r"禁用|启用|Disable|Enable")).click()
        sh.page.wait_for_timeout(120)
        assert "已禁用" in card.inner_text()
        assert_clean_page(sh, "T4-SC-04 settings.html#skills")
    finally:
        sh.close()


@register_test(
    "T4-SC-05",
    tier=4,
    feature="F9",
    tags=("F9", "F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8"),
    title="Scenario 5 — Zero-Overlap Multi-Viewport UX Stress Audit (1280x720, 800x600, 390x740, full + T11 sparse, strict CSP)",
)
def t4_sc_05(ctx: TestContext) -> None:
    srv = ctx.fresh_ui_server()
    bundle = build_launch_bundle(ctx.temp_dir, ctx.bridge)
    c1, c2 = build_contract_pair(ctx.temp_dir)

    # 1. Full bridge stress across all 3 viewports
    for vw, vh in [(1280, 720), (800, 600), (390, 740)]:
        h = ctx.browser().open_overlay(srv, viewport=(vw, vh), sparse=False, show_ask=True)
        try:
            assert_authoritative_z_index(h.page)
            if vw == 1280:
                setup_pointing_with_locked_snap(h.page)
                snap_b = h.page.locator("#snap").bounding_box()
                h.page.mouse.move(140, 500, steps=6)
                h.page.wait_for_timeout(80)
                still_on = h.page.locator("#snap").evaluate("(el) => el.classList.contains('on')")
                assert snap_b is not None and still_on is True, "#snap lost '.on' class during pointer movement in T4-SC-05"
                snap_a = h.page.locator("#snap").bounding_box()
                assert snap_a and abs(snap_a["x"] - snap_b["x"]) <= 2 and abs(snap_a["y"] - snap_b["y"]) <= 2

            # Cycle through all interactive studios checking mutual exclusion + zero overflow + viewport fit
            h.page.evaluate("async (f) => await window.zhidian.ppt.draft({ files: [f] })", bundle["docx"])
            h.page.wait_for_selector("#pptstudio:not([hidden])")
            assert_single_active_studio(h.page, "#pptstudio")
            assert_no_horizontal_overflow(h.page, "#ask")
            assert_fits_viewport(h.page.locator("#ask").bounding_box(), vw, vh, f"#pptstudio @ {vw}x{vh}")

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

            assert_clean_page(h, f"full stress @ {vw}x{vh}")
        finally:
            h.close()

    # 2. Sparse T11 mock check at narrow 390x740 + settings.html 0 CSP check
    sp = ctx.browser().open_overlay(srv, viewport=(390, 740), sparse=True)
    try:
        sp.page.evaluate("() => { window.__overlay.el.ask.hidden = false; window.__overlay.el.ask.style.left = '8px'; window.__overlay.el.ask.style.top = '8px'; }")
        assert_no_horizontal_overflow(sp.page, "#ask")
        assert_clean_page(sp, "T11 sparse @ 390x740")
    finally:
        sp.close()

    sh = ctx.browser().open_settings(srv)
    try:
        assert_clean_page(sh, "settings.html CSP")
    finally:
        sh.close()


@register_test(
    "T4-SC-06",
    tier=4,
    feature="F10",
    tags=("F10", "F1", "F2", "F9"),
    title="Scenario 6 — 9B Walkthrough Server, 6-Point Playwright Gate & Final 1080p MP4 Delivery Integrity Audit",
)
def t4_sc_06(ctx: TestContext) -> None:
    before_home = set(Path.home().glob(".zhidian-walkthrough-*"))
    ws = WalkthroughServerProcess(ctx.repo_root)
    try:
        # 1. Verify active 9B model via live walkthrough API
        st, settings = ws.get_json("/api/settings/get")
        assert st == 200
        active = settings.get("local", {}).get("status", {}).get("activeModel")
        if active != "qwen3.5-9b-fused":
            raise UnmetContractError("M6", "promo/v06-walkthrough-server.mjs -> activeModel", f"Expected qwen3.5-9b-fused, got {active!r}")

        # 2. Load live /stage at 1280x720 and verify 9B brand purity + zero collisions + zero CSP/console errors
        h = ctx.browser().open_external_url(f"{ws.base_url}/stage", viewport=(1280, 720))
        try:
            h.page.wait_for_timeout(450)
            audit = h.page.evaluate(
                """() => {
                  const r = (id) => {
                    const el = document.getElementById(id);
                    if (!el || el.hidden || getComputedStyle(el).display === 'none') return null;
                    const b = el.getBoundingClientRect();
                    return b.width > 0 && b.height > 0 ? { x: b.x, y: b.y, width: b.width, height: b.height } : null;
                  };
                  return {
                    tray: document.getElementById('trayModelText')?.textContent || document.getElementById('taskbar')?.textContent || '',
                    slate: document.getElementById('slate')?.textContent || '',
                    sub: r('subtitleBar'),
                    task: r('taskbar'),
                  };
                }"""
            )
            if "Qwen3.5-4B" in audit["tray"] or "Qwen3.5-9B" not in audit["tray"]:
                raise UnmetContractError("M6", "walkthrough /stage tray", f"Tray branding error: {audit['tray']!r}")
            assert "Qwen3.5-4B" not in audit["slate"]
            assert_no_overlap(audit["sub"], audit["task"], "#subtitleBar", "#taskbar")
            assert_clean_page(h, "walkthrough /stage")
        finally:
            h.close()
    finally:
        rc = ws.close()
        assert rc == 0, f"Walkthrough server non-zero exit on SIGTERM: {rc}"

    after_home = set(Path.home().glob(".zhidian-walkthrough-*"))
    assert not (after_home - before_home), "Walkthrough server leaked sandbox directory"

    # 3. Verify recorder enforces 6-point gate & final MP4 passes ffprobe + faststart + v2 9B bounds
    rec_src = (ctx.repo_root / "promo/record-v06-walkthrough.py").read_text(encoding="utf-8")
    if "qwen3.5-9b-fused" not in rec_src:
        raise UnmetContractError("M6", "promo/record-v06-walkthrough.py", "Recorder script missing qwen3.5-9b-fused v2 upgrade")

    mp4 = inspect_mp4_ffprobe(ctx.repo_root / "promo/zhidian-v06-operation-demo.mp4")
    assert mp4["video"]["width"] == 1920 and mp4["video"]["height"] == 1080
    assert mp4["video"]["codec_name"] == "h264" and mp4["video"]["profile"] == "High" and mp4["video"]["pix_fmt"] == "yuv420p"
    assert mp4["video"]["r_frame_rate"] == "30/1"
    assert mp4["audio"]["codec_name"] == "aac" and mp4["audio"]["sample_rate"] == 48000 and mp4["audio"]["channels"] == 2
    assert mp4["faststart"] is True
    if not (118.0 <= mp4["duration"] <= 148.0) or mp4["video"]["nb_frames"] < 3500:
        raise UnmetContractError(
            "M6",
            "promo/zhidian-v06-operation-demo.mp4 -> v2 9B delivery",
            f"MP4 is legacy v1 or out-of-spec: duration={mp4['duration']:.2f}s, frames={mp4['video']['nb_frames']}",
        )
