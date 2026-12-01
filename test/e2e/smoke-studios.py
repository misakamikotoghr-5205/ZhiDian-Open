#!/usr/bin/env python3
"""Standalone M5 Smoke Verification for all 7 Interactive Studios, #modelhud, #snap lock,
authoritative z-index stack, multi-viewport ergonomics, and real disk artifact generation.
"""
from __future__ import annotations

import io
import json
import os
import re
import shutil
import sys
import tempfile
import urllib.parse
from pathlib import Path
from PIL import Image

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "test" / "e2e"))

from opaque.lib.artifacts import inspect_image_pil, inspect_pptx_zip, inspect_redline_html, inspect_skill_dir, inspect_xlsx_zip
from opaque.lib.browser import (
    BrowserSession,
    UiServerProcess,
    assert_authoritative_z_index,
    assert_clean_page,
    assert_fits_viewport,
    assert_no_horizontal_overflow,
    assert_no_xss_executed,
    assert_single_active_studio,
    setup_pointing_with_locked_snap,
)


def assert_no_null_text_nodes(page, selector: str) -> None:
    bad = page.evaluate(
        """(sel) => {
          const root = document.querySelector(sel);
          if (!root) return ['MISSING:' + sel];
          const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
          const hits = [];
          let n;
          while ((n = w.nextNode())) {
            const t = (n.textContent || '').trim();
            if (t === 'null' || t === 'undefined') hits.push(t);
          }
          return hits;
        }""",
        selector,
    )
    assert bad == [], f"Regression #1 failed: literal null/undefined text nodes in {selector}: {bad}"


def main() -> int:
    os.environ.setdefault("PLAYWRIGHT_BROWSERS_PATH", "/opt/ms-playwright")
    scratch = tempfile.mkdtemp(prefix="zhidian-smoke-studios-")
    server_script = str(REPO_ROOT / "test" / "e2e" / "studio-e2e-server.mjs")
    srv = UiServerProcess(scratch, server_script=server_script)
    browser = BrowserSession()
    try:
        info = srv.get_json("/__control/info")
        fixtures = info["fixtures"]
        cfg = info["config"]

        # 1. Full 7-studio smoke + all 7 M5 regression gates at 1280x720
        h = browser.open_overlay(srv, viewport=(1280, 720), show_ask=True)
        try:
            # Authoritative 17-element z-index stack
            assert_authoritative_z_index(h.page)

            # Polish check: dom-helpers.js rejects bulk css+text style key with TypeError
            css_key_rejected = h.page.evaluate(
                """async () => {
                  const { dom } = await import('/src/renderer/studios/dom-helpers.js');
                  try {
                    dom('div', { style: { ['css' + 'Text']: 'color: red' } });
                    return false;
                  } catch (e) {
                    return e instanceof TypeError;
                  }
                }"""
            )
            assert css_key_rejected is True, "dom-helpers.js must throw TypeError on bulk style text key"

            # #modelhud live 9B <-> 4B <-> 9B switch
            h.emit("config", cfg)
            assert "9B" in h.page.locator("#modelhud").inner_text()
            r_4b = h.page.evaluate("async () => await window.zhidian.local.switchInstalledModel('qwen3.5-4b-fused')")
            assert r_4b and r_4b.get("ok") is True
            h.page.wait_for_timeout(80)
            assert "4B" in h.page.locator("#modelhud").inner_text()
            r_9b = h.page.evaluate("async () => await window.zhidian.local.switchInstalledModel('qwen3.5-9b-fused')")
            assert r_9b and r_9b.get("ok") is True
            h.page.wait_for_timeout(80)
            assert "9B" in h.page.locator("#modelhud").inner_text()

            # #snap lock in S.phase='fixed'
            setup_pointing_with_locked_snap(h.page, {"x": 540, "y": 80, "w": 420, "h": 320})
            snap_b = h.page.locator("#snap").bounding_box()
            h.page.mouse.move(160, 500, steps=6)
            h.page.wait_for_timeout(80)
            snap_a = h.page.locator("#snap").bounding_box()
            assert h.page.locator("#snap").evaluate("(e) => e.classList.contains('on')") is True
            assert snap_b and snap_a and abs(snap_a["x"] - snap_b["x"]) <= 2 and abs(snap_a["y"] - snap_b["y"]) <= 2

            # Studio 1: #pptstudio draft -> null-node check -> real pointing-mode typing -> hover-phase sweep -> export
            draft = h.page.evaluate(
                "async (files) => await window.zhidian.ppt.draft({ files, template: 'business', title: '烟雾测试演示' })",
                [fixtures["briefDocx"], fixtures["finXlsx"], fixtures["posterPng"]],
            )
            assert draft and draft.get("ok") is True
            h.page.wait_for_selector("#pptstudio:not([hidden])")
            assert_single_active_studio(h.page, "#pptstudio")
            assert_no_null_text_nodes(h.page, "#pptstudio")

            # Regression #2: Real keyboard.type() & Enter inside #pptstudio inputs in pointing mode
            h.page.evaluate("() => { document.getElementById('q').value = ''; }")
            title_in = h.page.locator("#pptstudio .ppt-inspector input.st-input").first
            title_in.click()
            h.page.keyboard.press("End")
            h.page.keyboard.type("ABC")
            assert "ABC" in title_in.input_value(), f"Regression #2 failed: title={title_in.input_value()!r}"
            assert h.page.locator("#q").input_value() == "", f"Regression #2 failed: stolen to #q={h.page.locator('#q').input_value()!r}"
            title_in.blur()
            h.page.wait_for_timeout(160)

            pts_ta = h.page.locator("#pptstudio .ppt-inspector textarea.st-textarea").first
            pts_ta.click()
            h.page.keyboard.press("End")
            h.page.keyboard.type("L1")
            h.page.keyboard.press("Enter")
            h.page.keyboard.type("L2")
            assert "L1\nL2" in pts_ta.input_value(), f"Regression #2 textarea failed: {pts_ta.input_value()!r}"
            assert h.page.locator("#q").input_value() == "", f"Regression #2 textarea stolen to #q={h.page.locator('#q').input_value()!r}"

            # Regression #6: Hover-phase mouse sweep keeps open studio visible (no .quiet)
            h.page.evaluate("""() => {
              const { S } = window.__overlay;
              S.mode = 'pointing';
              S.phase = 'hover';
              S.inputMode = 'screen';
              S.target = { x: 540, y: 80, w: 420, h: 320 };
            }""")
            h.page.mouse.move(950, 360, steps=6)
            h.page.wait_for_timeout(120)
            assert h.page.locator("#ask").evaluate("(el) => !el.classList.contains('quiet')") is True, \
                "Regression #6 failed: #ask gained .quiet on hover-phase mouse sweep while studio is open"
            h.page.evaluate("() => { window.__overlay.S.phase = 'fixed'; }")

            h.page.locator("#pptstudio [data-theme='tech-dark']").click()
            h.page.wait_for_timeout(120)
            h.page.locator("#pptstudio button", has_text=re.compile(r"自检")).first.click()
            h.page.wait_for_timeout(120)
            ppt_exp = h.page.evaluate("async () => await window.zhidian.ppt.export({})")
            assert ppt_exp and ppt_exp.get("ok") is True
            ppt_insp = inspect_pptx_zip(ppt_exp["path"])
            assert ppt_insp["slide_count"] >= 4 and len(ppt_insp["referenced_charts"]) >= 1
            assert "060B16" in ppt_insp["all_bg_colors"]

            # Also verify /__verify/inspect-pptx endpoint
            qpath = urllib.parse.quote(ppt_exp["path"], safe="")
            verify_resp = srv.get_json(f"/__verify/inspect-pptx?path={qpath}")
            assert verify_resp.get("ok") is True and verify_resp["inspection"]["slideCount"] == ppt_insp["slide_count"]

            # Studio 2: #imgstudio + Regressions #4 (.img-split-before clip-path, 0 red bleed) & #5 (16:9 + active bg chip)
            red_png = Path(scratch) / "solid_red.png"
            Image.new("RGBA", (160, 160), (255, 0, 0, 255)).save(red_png)
            red_op = h.page.evaluate("async (fp) => await window.zhidian.imgstudio.open({ filePath: fp })", str(red_png))
            assert red_op and red_op.get("ok") is True
            h.page.wait_for_selector("#imgstudio:not([hidden])")
            assert_single_active_studio(h.page, "#imgstudio")
            assert_no_null_text_nodes(h.page, "#imgstudio")

            # Regression #4: .img-split-before has inset clip-path AND rounded corners show checkerboard (not RGB(255,0,0))
            before_clip = h.page.locator("#imgstudio .img-split-before").evaluate("(el) => getComputedStyle(el).clipPath")
            assert before_clip.startswith("inset("), f"Regression #4 failed: .img-split-before clipPath={before_clip!r}"
            h.page.evaluate(
                "async (sid) => await window.zhidian.imgstudio.preview({ sessionId: sid, steps: [{ type: 'roundedCorners', radius: 60 }] })",
                red_op["sessionId"],
            )
            h.page.wait_for_timeout(120)
            stage_png = h.page.locator("#imgstudio .img-split-stage").screenshot()
            stage_im = Image.open(io.BytesIO(stage_png)).convert("RGB")
            # Sample top-left corner of the centered 160x160 square inside the stage (left '效果' half)
            sw, sh = stage_im.size
            img_left = max(2, int((sw - sh) / 2) + 4)
            px = stage_im.getpixel((img_left, 4))
            assert not (px[0] > 220 and px[1] < 35 and px[2] < 35), \
                f"Regression #4 failed: opaque red Before image bled through transparent rounded corner: RGB={px}"

            # Regression #5: 16:9 button adds real cropAspect {w:16,h:9} step + clicking tech-dark activates .img-bg-chip.active
            h.page.locator("#imgstudio button", has_text="16:9").click()
            h.page.wait_for_timeout(140)
            crop_ok = h.page.evaluate("""() => {
              const st = window.__overlay?.S?.activeStudio;
              const btn = [...document.querySelectorAll('#imgstudio button')].find((b) => b.textContent === '16:9');
              return Boolean(st === 'image' && btn?.classList.contains('active'));
            }""")
            assert crop_ok is True, "Regression #5 failed: 16:9 quick-crop button did not activate cropAspect(16,9)"

            h.page.locator("#imgstudio [data-bg-preset='tech-dark']").click()
            h.page.wait_for_timeout(140)
            assert h.page.locator("#imgstudio .img-bg-chip.active").count() == 1, \
                "Regression #5 failed: .img-bg-chip.active count != 1 after clicking tech-dark"
            assert h.page.locator("#imgstudio [data-bg-preset='tech-dark']").evaluate("(el) => el.classList.contains('active')") is True

            # Regression #2 (slider): ArrowRight on #imgstudio [role="slider"] updates --split without stealing focus to #q
            slider = h.page.locator("#imgstudio [data-split]").first
            slider.focus()
            before_key_sp = slider.evaluate("(el) => el.style.getPropertyValue('--split')")
            h.page.keyboard.press("ArrowRight")
            h.page.wait_for_timeout(60)
            after_key_sp = slider.evaluate("(el) => el.style.getPropertyValue('--split')")
            assert after_key_sp != before_key_sp, f"Regression #2 slider failed: {before_key_sp} -> {after_key_sp}"
            assert h.page.evaluate("() => document.activeElement?.getAttribute('role') === 'slider'") is True

            # Also verify pointer drag & real PNG export on posterPng
            img_op = h.page.evaluate("async (fp) => await window.zhidian.imgstudio.open({ filePath: fp })", fixtures["posterPng"])
            assert img_op and img_op.get("ok") is True
            h.page.evaluate(
                "async (sid) => await window.zhidian.imgstudio.preview({ sessionId: sid, instruction: '换暗黑科技渐变底，提亮锐化' })",
                img_op["sessionId"],
            )
            h.page.wait_for_timeout(100)
            slider = h.page.locator("#imgstudio [data-split]").first
            bb = slider.bounding_box()
            assert bb and bb["width"] > 40
            before_sp = slider.evaluate("(el) => el.style.getPropertyValue('--split')")
            h.page.mouse.move(bb["x"] + bb["width"] * 0.5, bb["y"] + bb["height"] * 0.5)
            h.page.mouse.down()
            h.page.mouse.move(bb["x"] + bb["width"] * 0.25, bb["y"] + bb["height"] * 0.5, steps=5)
            h.page.mouse.up()
            h.page.wait_for_timeout(60)
            after_sp = slider.evaluate("(el) => el.style.getPropertyValue('--split')")
            assert after_sp and after_sp != before_sp
            img_exp = h.page.evaluate("async (sid) => await window.zhidian.imgstudio.export({ sessionId: sid })", img_op["sessionId"])
            assert img_exp and img_exp.get("ok") is True and inspect_image_pil(img_exp["path"])["format"] == "PNG"

            # Studio 3: #sheetstudio open -> null-node check -> SVG chart switch -> header sort -> formula XLSX
            sh_op = h.page.evaluate("async (fp) => await window.zhidian.sheetstudio.open({ filePath: fp })", fixtures["finXlsx"])
            assert sh_op and sh_op.get("ok") is True
            h.page.wait_for_selector("#sheetstudio:not([hidden])")
            assert_single_active_studio(h.page, "#sheetstudio")
            assert_no_null_text_nodes(h.page, "#sheetstudio")
            assert h.page.locator("#sheetstudio svg rect, #sheetstudio svg path").count() >= 2
            h.page.locator("#sheetstudio button", has_text="折线图").click()
            h.page.wait_for_timeout(80)
            h.page.locator("#sheetstudio button", has_text="占比环图").click()
            h.page.wait_for_timeout(80)
            h.page.locator("#sheetstudio th").nth(2).click()
            h.page.wait_for_timeout(80)
            xlsx_exp = h.page.evaluate("async (sid) => await window.zhidian.sheetstudio.exportXlsx({ sessionId: sid })", sh_op["sessionId"])
            assert xlsx_exp and xlsx_exp.get("ok") is True
            xlsx_insp = inspect_xlsx_zip(xlsx_exp["path"])
            assert xlsx_insp["formula_count"] >= 2 and xlsx_insp["disallowed_formulas"] == []

            # Studio 4: #diffstudio DOCX compare + Regression #3 PDF c:diff:compare
            pdf_diff = h.page.evaluate(
                "async ([a, b]) => await window.zhidian.diff.compare({ fileA: a, fileB: b })",
                [fixtures["roadmapPdf"], fixtures["contractV1"]],
            )
            assert pdf_diff and pdf_diff.get("ok") is True, f"Regression #3 failed: PDF diff error={pdf_diff}"
            assert_no_null_text_nodes(h.page, "#diffstudio")

            diff_res = h.page.evaluate(
                "async ([a, b]) => await window.zhidian.diff.compare({ fileA: a, fileB: b })",
                [fixtures["contractV1"], fixtures["contractV2"]],
            )
            assert diff_res and diff_res.get("ok") is True
            h.page.wait_for_selector("#diffstudio:not([hidden])")
            assert_single_active_studio(h.page, "#diffstudio")
            assert_no_null_text_nodes(h.page, "#diffstudio")
            h.page.locator("#diffstudio button", has_text="高风险").click()
            h.page.wait_for_timeout(80)
            assert "15%" in h.page.locator("#diffstudio").inner_text()
            assert "诚实信用" not in h.page.locator("#diffstudio").inner_text()
            diff_exp = h.page.evaluate("async (id) => await window.zhidian.diff.export({ diffId: id, format: 'html' })", diff_res["diffId"])
            assert diff_exp and diff_exp.get("ok") is True
            red_insp = inspect_redline_html(diff_exp["path"])
            assert red_insp["has_del"] and red_insp["has_ins"] and not red_insp["has_script"]

            # Studio 5: #cuplan workflow + null-node check + hover #aicursor + Regression #2 real typing in Skill form + Save-as-Skill
            cu_target = {"primary": {"hwnd": "0x1", "pid": 100, "app": "Code", "title": "package.json", "layerIndex": 1, "windowBounds": {"x": 532, "y": 52, "w": 732, "h": 574}}}
            cu_plan = json.dumps({"steps": [
                {"kind": "mouse_click", "x": 150, "y": 180, "reason": "步骤1"},
                {"kind": "mouse_click", "x": 500, "y": 420, "reason": "步骤2"},
                {"kind": "mouse_click", "x": 820, "y": 820, "reason": "步骤3"},
            ]})
            wf_res = h.page.evaluate(
                "async ([t, raw]) => await window.zhidian.computerUse.planWorkflow({ target: t, instruction: '升级版本', rawPlanJson: raw })",
                [cu_target, cu_plan],
            )
            assert wf_res and wf_res.get("ok") is True
            h.page.wait_for_selector("#cuplan:not([hidden])")
            assert_single_active_studio(h.page, "#cuplan")
            assert_no_null_text_nodes(h.page, "#cuplan")
            rows = h.page.locator("#cuplan [data-step-index]")
            tfs = set()
            for i in range(3):
                rows.nth(i).hover()
                h.page.wait_for_timeout(50)
                tfs.add(h.page.locator("#aicursor").evaluate("(el) => el.style.transform"))
            assert len(tfs) >= 2

            # Regression #2 on #cuplan Save-as-Skill input in pointing mode
            h.page.locator("#cuplan button", has_text="沉淀为可复用 Skill").click()
            h.page.wait_for_selector("#cuplan .cu-skill-form input.st-input")
            h.page.evaluate("() => { document.getElementById('q').value = ''; }")
            sk_in = h.page.locator("#cuplan .cu-skill-form input.st-input").first
            sk_in.click()
            h.page.keyboard.press("End")
            h.page.keyboard.type("-ok")
            assert sk_in.input_value().endswith("-ok"), f"Regression #2 CU skill input failed: {sk_in.input_value()!r}"
            assert h.page.locator("#q").input_value() == "", f"Regression #2 CU stolen to #q={h.page.locator('#q').input_value()!r}"

            sk_res = h.page.evaluate("""async () => await window.zhidian.skills.save({
              id: 'smoke-skill', name: '烟雾技能', description: '自动保存', triggers: ['smoke'], instructions: '保存'
            })""")
            assert sk_res and sk_res.get("ok") is True
            assert inspect_skill_dir(Path(info["userSkillsDir"]) / "smoke-skill")["skill_json"]["id"] == "smoke-skill"

            # Studio 6: #orgcard >10 items + null-node check + inline Undo + Regression #7 Context Mode result.organizePlan
            org_dir = Path(scratch) / "org12"
            org_dir.mkdir()
            org_files = []
            for idx in range(12):
                p = org_dir / f"item_{idx:02d}.txt"
                p.write_text(f"file {idx}", encoding="utf-8")
                org_files.append(str(p))
            h.page.evaluate("async ([f, d]) => await window.zhidian.organize.plan({ files: f, baseDir: d, mode: 'category' })", [org_files, str(org_dir)])
            h.page.wait_for_selector("#orgcard:not([hidden])")
            assert_single_active_studio(h.page, "#orgcard")
            assert_no_null_text_nodes(h.page, "#orgcard")
            assert "+2" in h.page.locator("#orgcard").inner_text()
            h.page.evaluate("async () => await window.zhidian.organize.apply({})")
            h.page.wait_for_timeout(80)
            h.page.locator("#orgcard button", has_text="一键撤销").click()
            h.page.wait_for_timeout(150)
            assert sum(1 for p in org_files if Path(p).is_file()) == 12

            # Regression #7: Context Mode runContext() returning result.organizePlan visibly opens #orgcard
            h.emit("context", {
                "app": "Explorer",
                "title": "Demo",
                "files": [
                    {"name": "星辰科技Q4产品发布规划.docx", "path": fixtures["briefDocx"], "kind": "word"},
                    {"name": "Q4经营财务报表.xlsx", "path": fixtures["finXlsx"], "kind": "sheet"},
                ],
                "selectedText": "",
                "warnings": [],
                "controls": [],
                "availableActions": [],
            })
            h.page.wait_for_timeout(60)
            h.page.locator("#q").fill("整理这些文件")
            h.page.locator("#qsend").click()
            h.page.wait_for_selector("#orgcard:not([hidden])")
            assert_single_active_studio(h.page, "#orgcard")
            assert_no_null_text_nodes(h.page, "#orgcard")
            assert h.page.evaluate("() => window.__overlay.S.activeStudio === 'organize'") is True

            # Polish check: #layercard failed studio launch toasts error + tryOpenFromPrompt opens PPT studio
            h.page.locator("#studioback").click()
            h.page.wait_for_timeout(60)
            h.page.evaluate("() => { window.__overlay.S.inputMode = 'screen'; }")
            h.emit("layer:identified", {
                "primary": {"hwnd": "0x2", "pid": 200, "app": "Explorer", "title": "Folder", "layerIndex": 0, "windowBounds": {"x": 540, "y": 80, "w": 420, "h": 320}},
                "files": [fixtures["posterPng"], fixtures["briefDocx"]],
                "fileKinds": ["image", "word"],
            })
            h.page.wait_for_selector("#layercard:not([hidden])")
            h.page.locator("#layercard button", has_text="红线对比").click()
            h.page.wait_for_timeout(140)
            assert h.page.locator("#toasts .toast").count() >= 1, "#layercard failed studio launch must show error toast"

            # Polish check: natural-language prompt opens PPT studio via parseStudioIntent() when !forceDirect
            h.page.locator("#q").fill("做成极光风ppt")
            h.page.locator("#qsend").click()
            h.page.wait_for_selector("#pptstudio:not([hidden])")
            assert h.page.locator("#pptstudio [data-theme='aurora']").evaluate("(el) => el.classList.contains('active')") is True

            # Studio 7: #archivememory drawer -> null-node check -> Weekly Digest PPT
            arch_base = "/dev/shm" if os.path.isdir("/dev/shm") and os.access("/dev/shm", os.W_OK) else str(Path.home())
            arch_work = Path(tempfile.mkdtemp(prefix="zhidian-smoke-arch-", dir=arch_base))
            try:
                arch_src = arch_work / "周报原件.md"
                arch_src.write_text("# 本周进展\n完成 9B 工作台烟雾验收。\n", encoding="utf-8")
                _st, sc, _ev = srv.post_api("c:archive:schedule", {"path": str(arch_src), "name": arch_src.name, "category": "文档资料"})
                assert sc.get("ok") is True, f"archive:schedule failed: {sc}"
                _st, dn, _ev = srv.post_api("c:archive:now", sc["job"]["jobId"])
                assert dn.get("ok") is True, f"archive:now failed: {dn}"
                h.emit("activeFiles:update", [{"name": arch_src.name, "path": str(arch_src), "category": "文档资料"}])
                h.page.locator("#activefilepill").click()
                h.page.wait_for_selector("#archivememory:not([hidden])")
                assert_single_active_studio(h.page, "#archivememory")
                assert_no_null_text_nodes(h.page, "#archivememory")
                assert "周报原件" in h.page.locator("#archivememory").inner_text()
                h.page.evaluate("async () => await window.zhidian.archive.digestToPpt({})")
                h.page.wait_for_selector("#pptstudio:not([hidden])")
            finally:
                shutil.rmtree(arch_work, ignore_errors=True)

            assert_no_xss_executed(h.page)
            assert_clean_page(h, "smoke 1280x720")
        finally:
            h.close()

        # 2. Responsive multi-viewport check (800x600 & 390x740)
        for vw, vh in [(800, 600), (390, 740)]:
            rh = browser.open_overlay(srv, viewport=(vw, vh), show_ask=True)
            try:
                rh.emit("config", cfg)
                rh.page.evaluate("async (f) => await window.zhidian.ppt.draft({ files: [f] })", fixtures["briefDocx"])
                rh.page.wait_for_selector("#pptstudio:not([hidden])")
                assert_single_active_studio(rh.page, "#pptstudio")
                assert_no_null_text_nodes(rh.page, "#pptstudio")
                assert_no_horizontal_overflow(rh.page, "#ask")
                assert_fits_viewport(rh.page.locator("#ask").bounding_box(), vw, vh, f"#ask @ {vw}x{vh}")
                assert_clean_page(rh, f"smoke {vw}x{vh}")
            finally:
                rh.close()

        print("SMOKE_STUDIOS_OK: all 7 studios, 7 regression fixes, #modelhud, #snap lock, z-index, 3 viewports, and real disk artifacts verified.")
        return 0
    finally:
        browser.close()
        srv.close()
        shutil.rmtree(scratch, ignore_errors=True)


if __name__ == "__main__":
    raise SystemExit(main())
