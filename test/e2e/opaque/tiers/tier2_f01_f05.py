"""Tier 2 Boundary, Security & Backward-Compat Traps — F1..F5 (25 tests: T2-F01-01..T2-F05-05)."""
from __future__ import annotations

import json
from pathlib import Path

from ..lib.artifacts import (
    inspect_image_pil,
    inspect_pptx_zip,
    inspect_redline_html,
    inspect_xlsx_zip,
    sha256_file,
    strip_js_comments,
)
from ..lib.browser import (
    assert_clean_page,
    assert_no_xss_executed,
    require_dom_element,
)
from ..lib.fixtures import (
    build_contract_pair,
    build_docx,
    build_rgba_png,
    build_xlsx,
)
from ..lib.runner_core import TestContext, UnmetContractError, register_test

# ===================================================================== F1: Security #1, Concurrency, Traps T4/T5/T10/T12


@register_test(
    "T2-F01-01",
    tier=2,
    feature="F1",
    title="Security #1 + Trap T12: switchInstalledModel() rejects uninstalled/unknown/object-injection payloads & stays Electron-free",
)
def t2_f01_01(ctx: TestContext) -> None:
    # Trap T12: zero electron imports in model-budgets.js & model-switch.js (strip comments first)
    import re
    for rel in ("src/core/model-budgets.js", "src/main/local/model-switch.js"):
        p = ctx.repo_root / rel
        if not p.is_file():
            raise UnmetContractError("M1", rel, f"Missing Electron-free M1 module: {rel}")
        src = p.read_text(encoding="utf-8")
        code_only = strip_js_comments(src)
        assert not re.search(r"""(?:from|import|require)\s*\(?\s*['"]electron['"]""", code_only), (
            f"Trap T12 violated: {rel} imports electron"
        )

    # 1. Uninstalled catalog model rejected
    r_uninst = ctx.bridge.call(
        "f1:switchInstalledModel",
        {
            "tempDir": str(ctx.temp_dir),
            "installedIds": ["qwen3.5-4b"],
            "initialModelId": "qwen3.5-4b",
            "targetModelId": "qwen3.5-9b-fused",
        },
    )
    assert r_uninst["res"].get("ok") is False, f"Uninstalled model must be rejected: {r_uninst['res']}"
    assert r_uninst["patches"] == [], f"Uninstalled switch mutated settings: {r_uninst['patches']}"

    # 2. Unknown non-catalog modelId rejected
    r_unknown = ctx.bridge.call(
        "f1:switchInstalledModel",
        {
            "tempDir": str(ctx.temp_dir),
            "installedIds": ["qwen3.5-4b"],
            "initialModelId": "qwen3.5-4b",
            "targetModelId": "evil-remote-model",
        },
    )
    assert r_unknown["res"].get("ok") is False
    assert r_unknown["patches"] == []

    # 3. Malicious non-string / externalUrl / cloud injection rejected
    r_obj = ctx.bridge.call(
        "f1:switchInstalledModel",
        {
            "tempDir": str(ctx.temp_dir),
            "installedIds": ["qwen3.5-4b", "qwen3.5-9b-fused"],
            "initialModelId": "qwen3.5-4b",
            "passObjectPayload": {
                "modelId": "qwen3.5-9b-fused",
                "externalUrl": "https://evil.example/v1",
                "externalKey": "sk-stolen",
                "binaryPath": "/tmp/evil",
                "cloud": {"enabled": True},
            },
        },
    )
    assert r_obj["res"].get("ok") is False, f"Object injection payload must be rejected: {r_obj['res']}"
    assert r_obj["patches"] == [], f"Object injection mutated settings: {r_obj['patches']}"


@register_test(
    "T2-F01-02",
    tier=2,
    feature="F1",
    title="Concurrency guard: switchInstalledModel() refuses switching while busy without mutating settings",
)
def t2_f01_02(ctx: TestContext) -> None:
    out = ctx.bridge.call(
        "f1:switchInstalledModel",
        {
            "tempDir": str(ctx.temp_dir),
            "installedIds": ["qwen3.5-4b", "qwen3.5-9b-fused"],
            "initialModelId": "qwen3.5-4b",
            "targetModelId": "qwen3.5-9b-fused",
            "isBusy": True,
        },
    )
    assert out["res"].get("ok") is False, f"switchInstalledModel succeeded while busy: {out['res']}"
    assert out["patches"] == [], f"Settings mutated while busy: {out['patches']}"
    assert out["activeModelId"] == "qwen3.5-4b"


@register_test(
    "T2-F01-03",
    tier=2,
    feature="F1",
    title="Trap T10: BASIC_ACTIONS preserves exact 13 IDs & tier='small' rejects file.typeset while tier='large' allows all 42",
)
def t2_f01_03(ctx: TestContext) -> None:
    expected_basic = [
        "files.pdf",
        "files.pptx",
        "files.organize",
        "word.restyle",
        "pdf.split",
        "pdf.extract",
        "sheets.merge",
        "images.shrink",
        "image.edit",
        "image.rmbg",
        "image.upscale",
        "image.inpaint",
        "text.typeset",
    ]
    pol = ctx.bridge.call("f1:policyCheck", {"tempDir": str(ctx.temp_dir)})
    assert pol["basicActions"] == expected_basic, (
        f"Trap T10 violated: BASIC_ACTIONS changed! got={pol['basicActions']}"
    )
    assert "file.typeset" not in pol["smallOffers"]
    assert pol["smallTypesetError"] and "模型档位" in pol["smallTypesetError"], (
        f"tier='small' did not reject file.typeset with model-tier error: {pol['smallTypesetError']}"
    )
    assert "file.typeset" in pol["largeOffers"]
    assert "files.zip" not in pol["largeOffers"], "1-file context must NOT offer files.zip"
    if pol["blockedOnLarge"]:
        raise UnmetContractError(
            "M1",
            "src/main/office/policy.js -> ADVANCED_ACTIONS",
            f"Still blocking {len(pol['blockedOnLarge'])} actions on large: {pol['blockedOnLarge']}",
        )


@register_test(
    "T2-F01-04",
    tier=2,
    feature="F1",
    title="Trap T4: MODELS 9-ID order, hardwareProfile() legacy fields, activeModel() auto-order & runtime.tier() domain unchanged",
)
def t2_f01_04(ctx: TestContext) -> None:
    expected_order = [
        "qwen3.5-4b",
        "qwen3.5-4b-pruned",
        "qwen3.5-4b-fused",
        "qwen3.5-9b",
        "qwen3.5-9b-pruned",
        "qwen3.5-9b-fused",
        "qwen2.5-vl-3b",
        "ui-tars-1.5-7b",
        "qwen2.5-vl-7b",
    ]
    r16 = ctx.bridge.call(
        "f1:catalogAndHardware",
        {
            "tempDir": str(ctx.temp_dir),
            "totalGiB": 16,
            "freeGiB": 8,
            "installedIds": expected_order,
            "configModelId": "",
        },
    )
    assert r16["modelIds"] == expected_order, f"Trap T4 violated: MODELS order changed: {r16['modelIds']}"
    assert r16["profile"]["tier"] == "large"
    assert r16["profile"]["recommended"] == "qwen3.5-4b"
    assert r16["profile"]["advancedRecommended"] == "qwen3.5-9b-pruned"
    assert r16["activeModelId"] == "qwen3.5-4b", f"Trap T4 violated: auto activeModel changed to {r16['activeModelId']}"
    assert r16["tier"] in ("small", "large") and r16["tier"] == "large"

    r32 = ctx.bridge.call(
        "f1:catalogAndHardware",
        {"tempDir": str(ctx.temp_dir), "totalGiB": 32, "freeGiB": 16, "installedIds": ["qwen3.5-9b-fused"], "configModelId": "qwen3.5-9b-fused"},
    )
    assert r32["profile"]["advancedRecommended"] == "qwen3.5-9b"
    assert r32["tier"] == "large", f"Trap T4 violated: runtime.tier() must stay 'small'|'large', got {r32['tier']}"


@register_test(
    "T2-F01-05",
    tier=2,
    feature="F1",
    title="Trap T5: DesktopContextService defaults to 2200 evidence budget (<2800 prompt) & empty skillsSummary even when modelName='9B'",
)
def t2_f01_05(ctx: TestContext) -> None:
    res = ctx.bridge.call(
        "f1:skillsAndContextHooks",
        {
            "tempDir": str(ctx.temp_dir),
            "evidenceBudget": None,
            "useSkillsSummary": False,
            "modelName": "9B",
        },
    )
    assert res["promptLength"] < 2800, (
        f"Trap T5 violated: default promptLength={res['promptLength']} >= 2800 without opt-in evidenceBudget"
    )
    assert "截断" in res["evidenceNote"], f"Trap T5 violated: missing truncation note: {res['evidenceNote']!r}"
    assert res["promptIncludesSkills"] is False, "Trap T5 violated: skillsSummary injected without opt-in callback"


# ===================================================================== F2: PPT Studio Boundaries & Traps T1/T3/T9


@register_test(
    "T2-F02-01",
    tier=2,
    feature="F2",
    title="Corrupt/empty/missing input files to PptStudioService.draft() handled cleanly without crash or NaN/undefined XML",
)
def t2_f02_01(ctx: TestContext) -> None:
    corrupt_docx = ctx.temp_dir / "corrupt.docx"
    corrupt_docx.write_bytes(b"NOT_A_VALID_ZIP_OR_DOCX_FILE")
    empty_txt = ctx.temp_dir / "empty.txt"
    empty_txt.write_text("   \n\n  ", encoding="utf-8")
    missing_path = str(ctx.temp_dir / "does_not_exist.docx")

    res_all_bad = ctx.bridge.call(
        "f2:pptStudio",
        {
            "sessionKey": ctx.test_id,
            "action": "draft",
            "args": {"files": [str(corrupt_docx), str(empty_txt), missing_path]},
        },
    )["result"]
    # Either clean { ok: false, error } OR graceful minimal blueprint with zero NaN/undefined
    if res_all_bad.get("ok"):
        dumped = json.dumps(res_all_bad["blueprint"], ensure_ascii=False)
        assert "NaN" not in dumped and "undefined" not in dumped
    else:
        assert res_all_bad.get("error"), f"Expected error message on corrupt inputs: {res_all_bad}"

    # Mix 1 valid doc + 1 corrupt file: valid content succeeds, corrupt skipped safely
    good_md = ctx.temp_dir / "good.md"
    good_md.write_text("# 有效方案\n- 核心要点一\n- 核心要点二\n", encoding="utf-8")
    res_mixed = ctx.bridge.call(
        "f2:pptStudio",
        {
            "sessionKey": ctx.test_id,
            "action": "draft",
            "args": {"files": [str(good_md), str(corrupt_docx)]},
        },
    )["result"]
    assert res_mixed.get("ok") is True
    dumped = json.dumps(res_mixed["blueprint"], ensure_ascii=False)
    assert "NaN" not in dumped and "undefined" not in dumped


@register_test(
    "T2-F02-02",
    tier=2,
    feature="F2",
    title="Unknown blueprintId, empty undo stack, and out-of-range slide patch return clean {ok: false} without side effects",
)
def t2_f02_02(ctx: TestContext) -> None:
    good_md = ctx.temp_dir / "notes.md"
    good_md.write_text("# 演示标题\n- 第一条\n- 第二条\n", encoding="utf-8")
    draft = ctx.bridge.call(
        "f2:pptStudio",
        {"sessionKey": ctx.test_id, "action": "draft", "args": {"files": [str(good_md)]}},
    )["result"]
    assert draft.get("ok") is True
    bp_id = draft["blueprint"]["id"]

    # Empty undo stack returns ok:false cleanly
    u_empty = ctx.bridge.call(
        "f2:pptStudio",
        {"sessionKey": ctx.test_id, "action": "undo", "args": {"blueprintId": bp_id}},
    )["result"]
    assert u_empty.get("ok") is False, f"Empty undo stack should return ok:false: {u_empty}"

    # Unknown blueprintId returns ok:false
    u_bad = ctx.bridge.call(
        "f2:pptStudio",
        {"sessionKey": ctx.test_id, "action": "refine", "args": {"blueprintId": "nonexistent-bp-999", "instruction": "改主题"}},
    )["result"]
    assert u_bad.get("ok") is False

    # Existing blueprint remains intact
    still = ctx.bridge.call(
        "f2:pptStudio",
        {"sessionKey": ctx.test_id, "action": "get", "args": {"blueprintId": bp_id}},
    )["result"]
    assert still is not None and still["id"] == bp_id


@register_test(
    "T2-F02-03",
    tier=2,
    feature="F2",
    title="Trap T9: Legacy filesToPptx() preserves cover wording, agenda/closing slides, and structure on non-sheet inputs",
)
def t2_f02_03(ctx: TestContext) -> None:
    f1 = ctx.temp_dir / "plan.md"
    f2 = ctx.temp_dir / "summary.docx"
    f3 = ctx.temp_dir / "poster.png"
    f1.write_text("# 第一章 概述\n- 要点甲\n- 要点乙\n- 要点丙\n", encoding="utf-8")
    build_docx(f2, title="第二章 实施计划", paragraphs=["里程碑一：完成 9B 适配。", "里程碑二：完成离线验收。"])
    build_rgba_png(f3, width=320, height=200, bg_rgba=(30, 50, 80, 255))

    out_pptx = str(ctx.temp_dir / "legacy_out.pptx")
    res = ctx.bridge.call(
        "f2:filesToPptx",
        {"files": [str(f1), str(f2), str(f3)], "template": "tech-dark", "title": "季度项目汇总", "outPath": out_pptx},
    )
    assert res["template"] == "tech-dark"
    assert res["slides"] >= 4, f"Expected >= 4 slides from legacy filesToPptx, got {res['slides']}"
    insp = inspect_pptx_zip(out_pptx)
    assert insp["slide_count"] == res["slides"]
    all_text = insp["all_text"]
    assert "3 个文件" in all_text and "暗黑科技" in all_text, f"Trap T9 cover wording regressed: {all_text[:250]!r}"
    assert "内容目录" in all_text, "Trap T9 missing 内容目录 agenda slide"
    assert "感谢聆听" in all_text or "THANK YOU" in all_text.upper(), "Trap T9 missing closing slide"


@register_test(
    "T2-F02-04",
    tier=2,
    feature="F2",
    title="Trap T3: files.pptx retains autoExecute:true/interactivePreview:false while parseStudioIntent() handles studio & forceDirect",
)
def t2_f02_04(ctx: TestContext) -> None:
    res = ctx.bridge.call(
        "f2:fileIntentAndOffers",
        {"instruction": "把这几个文件用暗黑科技模板做成ppt", "tempDir": str(ctx.temp_dir)},
    )
    di = res["directIntent"]
    assert di is not None and di["actionId"] == "files.pptx"
    assert di["autoExecute"] is True, f"Trap T3 violated: autoExecute={di.get('autoExecute')}"
    assert not di.get("interactivePreview"), f"Trap T3 violated: interactivePreview={di.get('interactivePreview')}"
    assert di.get("template") == "tech-dark"

    # Contract A studio-intent.js routing
    st_studio = ctx.bridge.call(
        "f1:studioIntent",
        {"text": "打开交互式 PPT 工坊编辑这几个文件", "files": [{"name": "a.docx", "kind": "word"}]},
    )["result"]
    assert st_studio is not None and st_studio.get("studio") == "ppt", f"parseStudioIntent failed: {st_studio}"

    st_direct = ctx.bridge.call(
        "f1:studioIntent",
        {"text": "直接一键生成暗黑科技 PPT", "files": [{"name": "a.docx", "kind": "word"}]},
    )["result"]
    assert st_direct is not None and st_direct.get("forceDirect") is True, (
        f"Expected non-null parseStudioIntent with forceDirect:true for '直接一键': {st_direct}"
    )


@register_test(
    "T2-F02-05",
    tier=2,
    feature="F2",
    title="Trap T1: tools-basic.js SLIDE_KINDS excludes 'sheet' & standalone .csv/.xlsx offers exclude 'files.pptx'",
)
def t2_f02_05(ctx: TestContext) -> None:
    csv_p = ctx.temp_dir / "data.csv"
    csv_p.write_text("名称,金额\nA,10\nB,20\n", encoding="utf-8")
    xlsx_p = build_xlsx(ctx.bridge, ctx.temp_dir / "data.xlsx", [{"name": "S1", "rows": [["名称", "金额"], ["A", 10]]}])

    r_csv = ctx.bridge.call("f2:fileIntentAndOffers", {"files": [str(csv_p)], "tempDir": str(ctx.temp_dir)})
    r_xlsx = ctx.bridge.call("f2:fileIntentAndOffers", {"files": [xlsx_p], "tempDir": str(ctx.temp_dir)})

    assert r_csv["slideKindsHasSheet"] is False, f"Trap T1 violated: SLIDE_KINDS contains 'sheet': {r_csv['slideKindsRaw']}"
    assert "files.pptx" not in r_csv["offeredIds"], f"Trap T1 violated: standalone CSV offered files.pptx: {r_csv['offeredIds']}"
    assert "files.pptx" not in r_xlsx["offeredIds"], f"Trap T1 violated: standalone XLSX offered files.pptx: {r_xlsx['offeredIds']}"


# ===================================================================== F3: Image Security, DoS Cap, Error Handling


@register_test(
    "T2-F03-01",
    tier=2,
    feature="F3",
    title="Corrupt/truncated image bytes & non-image files rejected cleanly by decodeImageRgba() and ImageStudioService.open()",
)
def t2_f03_01(ctx: TestContext) -> None:
    bad_png = ctx.temp_dir / "broken.png"
    bad_png.write_bytes(b"\x89PNG\r\n\x1a\nTRUNCATED_GARBAGE")
    txt_fake = ctx.temp_dir / "fake.jpg"
    txt_fake.write_text("definitely not a jpeg", encoding="utf-8")

    for bad in (str(bad_png), str(txt_fake), str(ctx.temp_dir / "missing.png")):
        dec = ctx.bridge.call("f3:imageCodec", {"action": "decode", "path": bad})
        assert dec["ok"] is False, f"decodeImageRgba accepted invalid image {bad}: {dec}"
        op = ctx.bridge.call("f3:imageStudio", {"sessionKey": ctx.test_id, "action": "open", "args": {"filePath": bad}})["result"]
        assert op.get("ok") is False, f"ImageStudioService.open accepted invalid image {bad}: {op}"


@register_test(
    "T2-F03-02",
    tier=2,
    feature="F3",
    title="Security #7 Image DoS guard: live preview caps longest edge <= 1600px while preserving export",
)
def t2_f03_02(ctx: TestContext) -> None:
    big_p = build_rgba_png(ctx.temp_dir / "wide_2400.png", width=2400, height=1200, bg_rgba=(20, 40, 80, 255))
    opened = ctx.bridge.call(
        "f3:imageStudio",
        {"sessionKey": ctx.test_id, "action": "open", "args": {"filePath": big_p}},
    )["result"]
    assert opened.get("ok") is True
    sid = opened["sessionId"]

    prev = ctx.bridge.call(
        "f3:imageStudio",
        {"sessionKey": ctx.test_id, "action": "preview", "args": {"sessionId": sid, "instruction": "提亮一点"}},
    )["result"]
    assert prev.get("ok") is True
    # Decode previewDataUrl via PIL to independently verify longest edge <= 1600px!
    import base64
    import io
    from PIL import Image

    data_url = prev.get("previewDataUrl", "")
    assert data_url.startswith("data:image/png;base64,")
    raw = base64.b64decode(data_url.split(",", 1)[1])
    with Image.open(io.BytesIO(raw)) as im:
        assert im.format == "PNG", f"Expected PNG preview dataUrl, got {im.format}"
        assert max(im.width, im.height) <= 1600, (
            f"Security #7 violated: live preview longest edge {max(im.width, im.height)}px > 1600px"
        )

    # Full-resolution export must preserve original 2400x1200 dimensions!
    exp = ctx.bridge.call(
        "f3:imageStudio",
        {"sessionKey": ctx.test_id, "action": "exportPng", "args": {"sessionId": sid, "outputDir": str(ctx.temp_dir)}},
    )["result"]
    assert exp.get("ok") is True and Path(exp["path"]).is_file(), f"Full-res exportPng failed: {exp}"
    exp_info = inspect_image_pil(exp["path"])
    assert exp_info["format"] == "PNG", f"Expected PNG export, got {exp_info['format']}"
    assert exp_info["width"] == 2400 and exp_info["height"] == 1200, (
        f"Full-resolution export did not preserve 2400x1200: got {exp_info['width']}x{exp_info['height']}"
    )


@register_test(
    "T2-F03-03",
    tier=2,
    feature="F3",
    title="Extreme brightness (+500/-500), out-of-range rounded radius & crop aspect safely clamped to valid RGBA PNG",
)
def t2_f03_03(ctx: TestContext) -> None:
    src = build_rgba_png(ctx.temp_dir / "extreme.png", width=120, height=90, bg_rgba=(0, 0, 0, 0))
    # Baseline composite without brightness boost to measure genuine brightness increase
    base_p = str(ctx.temp_dir / "base_solid.png")
    ctx.bridge.call(
        "f3:imagePipeline",
        {"filePath": src, "outPath": base_p, "bgSpec": {"type": "solid", "color": "#223344"}},
    )
    base_info = inspect_image_pil(base_p)

    out_p = str(ctx.temp_dir / "clamped.png")
    res = ctx.bridge.call(
        "f3:imagePipeline",
        {
            "filePath": src,
            "outPath": out_p,
            "bgSpec": {"type": "solid", "color": "#223344"},
            "roundedRadius": 9999,
            "ops": [{"op": "brightness", "delta": 5.0}, {"op": "contrast", "factor": 5.0}],
        },
    )
    assert res["ok"] is True
    info = inspect_image_pil(out_p)
    assert info["format"] == "PNG", f"Expected PNG output, got {info['format']}"
    assert info["width"] == 120 and info["height"] == 90
    assert info["corner_rgba"][3] == 0, f"Clamped roundedCorners did not make corner transparent: {info['corner_rgba']}"
    assert info["center_rgba"][3] == 255, f"Center pixel lost opacity after roundedCorners: {info['center_rgba']}"
    assert info["mean_rgb"][0] > base_info["mean_rgb"][0] + 20, (
        f"Extreme brightness op did not increase luminance over solid base: base={base_info['mean_rgb']} vs out={info['mean_rgb']}"
    )


@register_test(
    "T2-F03-04",
    tier=2,
    feature="F3",
    title="ImageStudioService undo on empty stack and unknown sessionId return safe {ok: false} without mutating disk",
)
def t2_f03_04(ctx: TestContext) -> None:
    src = build_rgba_png(ctx.temp_dir / "clean.png", width=100, height=80)
    h0 = sha256_file(src)
    opened = ctx.bridge.call(
        "f3:imageStudio",
        {"sessionKey": ctx.test_id, "action": "open", "args": {"filePath": src}},
    )["result"]
    sid = opened["sessionId"]

    u1 = ctx.bridge.call("f3:imageStudio", {"sessionKey": ctx.test_id, "action": "undo", "args": {"sessionId": sid}})["result"]
    assert u1.get("ok") is False or u1.get("undone") is False or u1.get("canUndo") is False, (
        f"Empty undo should report ok:false or undone:false/canUndo:false: {u1}"
    )
    u2 = ctx.bridge.call("f3:imageStudio", {"sessionKey": ctx.test_id, "action": "undo", "args": {"sessionId": "bad-session-404"}})["result"]
    assert u2.get("ok") is False
    assert sha256_file(src) == h0


@register_test(
    "T2-F03-05",
    tier=2,
    feature="F3",
    title="Missing ONNX runtime/weights reports honest offline/fallback status (never faking live ONNX) & preserves source SHA-256",
)
def t2_f03_05(ctx: TestContext) -> None:
    src = build_rgba_png(ctx.temp_dir / "subject.png", width=200, height=140, bg_rgba=(240, 240, 240, 255))
    h0 = sha256_file(src)
    opened = ctx.bridge.call(
        "f3:imageStudio",
        {"sessionKey": ctx.test_id, "action": "open", "args": {"filePath": src}},
    )["result"]
    assert opened.get("ok") is True
    assert "onnxStatus" in opened, f"ImageStudioService.open missing onnxStatus honesty field: {opened}"

    prev = ctx.bridge.call(
        "f3:imageStudio",
        {"sessionKey": ctx.test_id, "action": "preview", "args": {"sessionId": opened["sessionId"], "instruction": "一键抠图去背景"}},
    )["result"]
    # Either honest error OR honest usedFallbackLabel when onnxruntime-node is absent on Linux devbox
    if prev.get("ok"):
        has_honest_label = bool(prev.get("usedFallbackLabel")) or "降级" in str(prev.get("summary", "")) or "RGBA" in str(prev.get("summary", "")) or "离线" in str(prev.get("summary", ""))
        assert has_honest_label, f"ONNX step ran without onnxruntime-node and failed to surface honest fallback badge: {prev}"
    assert sha256_file(src) == h0


# ===================================================================== F4: Formula Injection (T7/Sec #4), Edge Tables & XSS


@register_test(
    "T2-F04-01",
    tier=2,
    feature="F4",
    title="Security #4 + Trap T7: Plain strings '=SUM(...)', '=HYPERLINK(...)', '=CMD|...' ALWAYS emit literal inlineStr (0 <f> tags)",
)
def t2_f04_01(ctx: TestContext) -> None:
    out_p = build_xlsx(
        ctx.bridge,
        ctx.temp_dir / "literal_formulas.xlsx",
        [
            {
                "name": "SafeStrings",
                "rows": [
                    ["条目", "危险文本"],
                    ["汇总文本", "=SUM(A1:A9)"],
                    ["链接注入", '=HYPERLINK("http://evil.example","Click")'],
                    ["命令注入", "=CMD|'/C calc'!A0"],
                ],
            }
        ],
    )
    insp = inspect_xlsx_zip(out_p)
    assert insp["formula_count"] == 0, f"Trap T7 / Security #4 VIOLATED! Plain string emitted <f>: {insp['formulas']}"
    sheet_xml = insp["sheets"][0]["raw_xml"]
    assert "<f>" not in sheet_xml and "<f " not in sheet_xml
    texts = [c["text"] for c in insp["sheets"][0]["inline_strings"]]
    assert "=SUM(A1:A9)" in texts, f"Literal '=SUM(A1:A9)' missing from inlineStr: {texts}"
    assert any("HYPERLINK" in t for t in texts)


@register_test(
    "T2-F04-02",
    tier=2,
    feature="F4",
    title="Security #4: Typed {formula,value} allows SUM/AVERAGE/arithmetic and blocks HYPERLINK/WEBSERVICE/IMPORTXML",
)
def t2_f04_02(ctx: TestContext) -> None:
    # 1. Valid allowlisted typed { formula, value } cells emit real OOXML <f> + <v>
    out_p = build_xlsx(
        ctx.bridge,
        ctx.temp_dir / "typed_formulas.xlsx",
        [
            {
                "name": "TypedCheck",
                "rows": [
                    ["项", "Q3", "Q4", "差额"],
                    ["订阅", 100, 150, {"formula": "C2-B2", "value": 50}],
                    ["授权", 80, 120, {"formula": "C3-B3", "value": 40}],
                    ["合计", {"formula": "SUM(B2:B3)", "value": 180}, {"formula": "SUM(C2:C3)", "value": 270}, {"formula": "AVERAGE(D2:D3)", "value": 45}],
                ],
            }
        ],
    )
    insp = inspect_xlsx_zip(out_p)
    if insp["formula_count"] == 0:
        raise UnmetContractError(
            "M3",
            "src/main/office/sheet.js -> typed { formula, value } <f> support",
            "writeXlsx() did not emit <f> tags for allowlisted typed { formula, value } cells",
        )
    f_texts = [f["formula"] for f in insp["formulas"]]
    assert any("SUM(B2:B3)" in f for f in f_texts), f"Missing allowlisted SUM formula: {f_texts}"
    assert any("C2-B2" in f for f in f_texts), f"Missing allowlisted binary arithmetic formula: {f_texts}"
    assert all(f["cached"] is not None and f["cached"] != "" for f in insp["formulas"]), (
        f"Every <f> cell must include cached <v>: {insp['formulas']}"
    )
    assert insp["disallowed_formulas"] == [], f"Unexpected disallowed formulas: {insp['disallowed_formulas']}"

    # 2. Disallowed dangerous functions MUST be rejected (fail-closed throw OR zero disallowed <f> tags)
    for tag, bad_formula in [
        ("hyperlink", 'HYPERLINK("http://evil.example")'),
        ("webservice", 'WEBSERVICE("http://evil.example")'),
        ("importxml", 'IMPORTXML("http://evil.example","/")'),
    ]:
        bad_path = str(ctx.temp_dir / f"bad_{tag}.xlsx")
        res = ctx.bridge.call(
            "fixture:writeXlsx",
            {
                "path": bad_path,
                "sheets": [{"name": "Bad", "rows": [["X"], [{"formula": bad_formula, "value": 0}]]}],
                "allowReject": True,
            },
        )
        if res.get("ok"):
            bad_insp = inspect_xlsx_zip(bad_path)
            assert not any(tag.upper() in f["formula"].upper() for f in bad_insp["formulas"]), (
                f"Security #4 VIOLATED: disallowed formula {bad_formula} emitted in {bad_insp['formulas']}"
            )
        else:
            assert res.get("rejected") is True and res.get("error")


@register_test(
    "T2-F04-03",
    tier=2,
    feature="F4",
    title="Empty CSV, header-only CSV, UTF-8 BOM, and all-text table handled cleanly without NaN or crashes",
)
def t2_f04_03(ctx: TestContext) -> None:
    empty_csv = ctx.temp_dir / "empty.csv"
    empty_csv.write_text("", encoding="utf-8")
    r_empty = ctx.bridge.call("f4:sheetStudio", {"sessionKey": ctx.test_id, "action": "open", "args": {"filePath": str(empty_csv)}})["result"]
    assert r_empty.get("ok") is False or len(r_empty.get("rows", [])) == 0

    bom_text_csv = ctx.temp_dir / "bom_text.csv"
    bom_text_csv.write_bytes("\ufeff姓名,城市,备注\n张三,北京,正常\n李四,上海,备注\n".encode("utf-8"))
    r_text = ctx.bridge.call("f4:sheetStudio", {"sessionKey": ctx.test_id, "action": "open", "args": {"filePath": str(bom_text_csv)}})["result"]
    assert r_text.get("ok") is True
    assert r_text["headers"][0] == "姓名", f"UTF-8 BOM was not stripped from first header: {r_text['headers']}"
    dumped = json.dumps(r_text, ensure_ascii=False)
    assert "NaN" not in dumped and "Infinity" not in dumped


@register_test(
    "T2-F04-04",
    tier=2,
    feature="F4",
    title="Zero-denominator growth (0->100) and thousand-separator CN currency (￥1,280.50万) yield finite analytics",
)
def t2_f04_04(ctx: TestContext) -> None:
    rows = [
        ["区域", "Q3", "Q4"],
        ["华东", "￥1,280.50万", "￥1,540.25万"],
        ["新业务", 0, 100],
        ["退费项", -50.5, 0],
    ]
    res = ctx.bridge.call("f4:tableAnalytics", {"rows": rows})["analysis"]
    dumped = json.dumps(res, ensure_ascii=False)
    assert "NaN" not in dumped and "Infinity" not in dumped, f"Non-finite value leaked in analytics: {dumped}"


@register_test(
    "T2-F04-05",
    tier=2,
    feature="F4",
    title="Security #6 XSS in #sheetstudio: cell '<img src=x onerror=window.__xss=1>' renders via textContent with 0 XSS & 0 CSP violations",
)
def t2_f04_05(ctx: TestContext) -> None:
    srv = ctx.fresh_ui_server()
    xss_payload = '<img src=x onerror="window.__xss=1"><svg onload="window.__xss=2">'
    xlsx_p = build_xlsx(
        ctx.bridge,
        ctx.temp_dir / "xss_sheet.xlsx",
        [
            {
                "name": "XSS",
                "rows": [
                    ["项目", "Q3", "Q4"],
                    [xss_payload, 100, 220],
                    ["正常项", 80, 120],
                ],
            }
        ],
    )
    h = ctx.browser().open_overlay(srv, show_ask=True)
    try:
        require_dom_element(h.page, "#sheetstudio", "M5")
        opened = h.page.evaluate("async (fp) => await window.zhidian.sheetstudio.open({ filePath: fp })", xlsx_p)
        assert opened and opened.get("ok") is True
        h.page.wait_for_selector("#sheetstudio:not([hidden])")
        assert_no_xss_executed(h.page)
        assert "<img" in h.page.locator("#sheetstudio").inner_text()
        assert_clean_page(h, "#sheetstudio XSS")
    finally:
        h.close()


# ===================================================================== F5: DoS Guard, XSS, Empty/Corrupt Diff, Trap T2


@register_test(
    "T2-F05-01",
    tier=2,
    feature="F5",
    title="Security #7 Algorithmic DoS guard: 600-paragraph contract (>400 cap) diffs in <2.5s without hang or OOM",
)
def t2_f05_01(ctx: TestContext) -> None:
    paras_a = [f"第{i}条 标准合同约定内容，用于验证大规模文档分段对比性能边界，原金额为 {100 + i} 万元。" for i in range(600)]
    paras_b = list(paras_a)
    paras_b[50] = "第50条 标准合同约定内容，违约金比例由 5% 提高至 15%，付款周期缩短至 15日。"
    paras_b[550] = "第550条 甲方与乙方权利义务重新划分，赔偿上限调整为 999 万元。"

    res = ctx.bridge.call("f5:docDiffCore", {"textA": "\n".join(paras_a), "textB": "\n".join(paras_b)})
    assert res["elapsedMs"] < 2500, f"Bounded LCS DoS guard too slow: {res['elapsedMs']}ms on 600 paragraphs"
    hunks = res["result"].get("hunks", [])
    assert len(hunks) >= 2, f"Bounded diff missed injected changes in 600-paragraph contract: {len(hunks)}"


@register_test(
    "T2-F05-02",
    tier=2,
    feature="F5",
    title="Security #6 XSS escape: exported redline HTML escapes <script>/<img onerror>/<svg onload> with strict CSP meta",
)
def t2_f05_02(ctx: TestContext) -> None:
    p1, p2 = build_contract_pair(ctx.temp_dir, include_xss=True)
    cmp_res = ctx.bridge.call(
        "f5:diffService",
        {"sessionKey": ctx.test_id, "action": "compare", "args": {"fileA": p1, "fileB": p2}},
    )["result"]
    assert cmp_res.get("ok") is True

    exp = ctx.bridge.call(
        "f5:diffService",
        {
            "sessionKey": ctx.test_id,
            "action": "exportReport",
            "args": {"diffId": cmp_res["diffId"], "format": "html", "outputDir": str(ctx.temp_dir)},
        },
    )["result"]
    assert exp.get("ok") is True
    insp = inspect_redline_html(exp["path"])
    assert insp["has_del"] and insp["has_ins"], "Exported redline HTML missing real <del>/<ins> tags"
    assert not insp["has_script"], "Security #6 VIOLATED: raw <script> found in exported redline HTML"
    assert insp["raw_xss_matches"] == [], f"Security #6 VIOLATED: raw XSS sink found: {insp['raw_xss_matches']}"
    assert not insp["has_inline_style"], f"Security #6 VIOLATED: inline style= attribute found: {insp['inline_styles']}"
    assert insp["has_csp_meta"], "Exported redline HTML missing strict script-blocking Content-Security-Policy meta"
    assert "&lt;script&gt;" in insp["html"] or "&lt;img" in insp["html"], "Expected HTML-escaped payload text in report"


@register_test(
    "T2-F05-03",
    tier=2,
    feature="F5",
    title="Identical documents produce 0 changed hunks and export a clean report without crashing",
)
def t2_f05_03(ctx: TestContext) -> None:
    p1 = build_docx(ctx.temp_dir / "same_a.docx", title="相同合同", paragraphs=["第一条 全部条款完全一致。"])
    p2 = build_docx(ctx.temp_dir / "same_b.docx", title="相同合同", paragraphs=["第一条 全部条款完全一致。"])
    cmp_res = ctx.bridge.call(
        "f5:diffService",
        {"sessionKey": ctx.test_id, "action": "compare", "args": {"fileA": p1, "fileB": p2}},
    )["result"]
    assert cmp_res.get("ok") is True
    changed = [h for h in cmp_res.get("hunks", []) if h.get("kind") != "equal"]
    assert len(changed) == 0, f"Expected 0 changed hunks for identical documents, got {changed}"
    exp = ctx.bridge.call(
        "f5:diffService",
        {
            "sessionKey": ctx.test_id,
            "action": "exportReport",
            "args": {"diffId": cmp_res["diffId"], "format": "html", "outputDir": str(ctx.temp_dir)},
        },
    )["result"]
    assert exp.get("ok") is True and Path(exp["path"]).is_file()


@register_test(
    "T2-F05-04",
    tier=2,
    feature="F5",
    title="Corrupt non-ZIP .docx or missing fileB rejected cleanly by DocDiffService.compare()",
)
def t2_f05_04(ctx: TestContext) -> None:
    good = build_docx(ctx.temp_dir / "good.docx", title="正常", paragraphs=["条款一"])
    bad = ctx.temp_dir / "corrupt.docx"
    bad.write_bytes(b"INVALID_DOCX_CONTENT")

    r_bad = ctx.bridge.call(
        "f5:diffService",
        {"sessionKey": ctx.test_id, "action": "compare", "args": {"fileA": good, "fileB": str(bad)}},
    )["result"]
    assert r_bad.get("ok") is False, f"Expected ok:false on corrupt docx: {r_bad}"

    r_miss = ctx.bridge.call(
        "f5:diffService",
        {"sessionKey": ctx.test_id, "action": "compare", "args": {"fileA": good, "fileB": str(ctx.temp_dir / "missing.docx")}},
    )["result"]
    assert r_miss.get("ok") is False


@register_test(
    "T2-F05-05",
    tier=2,
    feature="F5",
    title="Trap T2: tools-docs.js + tools-text.js retain exact 11 baseline action IDs (zero doc.diff leakage)",
)
def t2_f05_05(ctx: TestContext) -> None:
    p1, p2 = build_contract_pair(ctx.temp_dir)
    snap = ctx.bridge.call("f5:toolsDocsSnapshot", {"tempDir": str(ctx.temp_dir), "docxPaths": [p1, p2]})
    expected_11 = [
        "doc.summary",
        "files.names",
        "files.zip",
        "text.count",
        "text.oneline",
        "text.polish",
        "text.sum",
        "text.summary",
        "word.count",
        "word.images",
        "word.text",
    ]
    assert snap["allIds"] == expected_11, f"Trap T2 violated: tools-docs/text action IDs changed: {snap['allIds']}"
    assert "doc.diff" not in snap["allIds"]
    assert snap["twoDocxOffers"] == ["files.zip", "files.names"], (
        f"Trap T2 violated: 2-docx offers changed: {snap['twoDocxOffers']}"
    )
