#!/usr/bin/env python3
"""ZhiDian v0.6+ Independent Opaque-Box 4-Tier E2E Test Runner (Zero-pytest, Zero-Electron).

Usage:
  PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright python3 test/e2e/opaque/run_all.py --self-check
  PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright python3 test/e2e/opaque/run_all.py --list
  PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright python3 test/e2e/opaque/run_all.py --tier 1|2|3|4|all [--feature F1..F10] [--json-out path]
"""
from __future__ import annotations

import argparse
import json
import os
import py_compile
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

# Allow running directly as `python3 test/e2e/opaque/run_all.py`
OPAQUE_DIR = Path(__file__).resolve().parent
REPO_ROOT = OPAQUE_DIR.parents[2]
if str(OPAQUE_DIR.parent) not in sys.path:
    sys.path.insert(0, str(OPAQUE_DIR.parent))

from opaque.lib.artifacts import (
    inspect_docx_zip,
    inspect_image_pil,
    inspect_pdf_bytes,
    inspect_xlsx_zip,
)
from opaque.lib.browser import BrowserSession, UiServerProcess, assert_clean_page
from opaque.lib.fixtures import (
    build_docx,
    build_financial_rows,
    build_pdf,
    build_rgb_image,
    build_rgba_png,
    build_xlsx,
)
from opaque.lib.runner_core import ALL_FEATURES, NodeBridge, REGISTRY, execute_tests
from opaque.tiers import load_all_tiers


def run_list() -> int:
    load_all_tiers()
    stats = REGISTRY.validate_minimums()
    print("=== ZhiDian v0.6+ Opaque-Box E2E Test Catalog ===")
    print(f"Total tests: {stats['total']} (minimum >= 121)")
    print(
        f"Tier counts: T1={stats['tiers'][1]} (>=50), T2={stats['tiers'][2]} (>=50), "
        f"T3={stats['tiers'][3]} (>=15), T4={stats['tiers'][4]} (>=6)"
    )
    print(
        "Tier 1 by feature: "
        + ", ".join(f"{f}={stats['tier1_by_feature'][f]}" for f in ALL_FEATURES)
    )
    print(
        "Tier 2 by feature: "
        + ", ".join(f"{f}={stats['tier2_by_feature'][f]}" for f in ALL_FEATURES)
    )
    print("")
    for tc in REGISTRY.all():
        tags = f" [{','.join(tc.tags)}]" if tc.tags else ""
        print(f"  {tc.test_id:10s}  T{tc.tier}  {tc.feature:3s}{tags}  {tc.title}")
    if not stats["ok"]:
        print("\nCOUNT VALIDATION ERRORS:", stats["errors"], file=sys.stderr)
        return 1
    return 0


def run_self_check() -> int:
    """Execute all 5 mandatory self-check gates (safe to run during parallel Wave 1-3)."""
    print("=== ZhiDian Opaque-Box E2E Self-Check ===")

    # Gate 1: Discovery & strict count validation
    load_all_tiers()
    stats = REGISTRY.validate_minimums()
    if not stats["ok"]:
        print("[FAIL] Gate 1 — Test discovery & minimum counts:", stats["errors"], file=sys.stderr)
        return 1
    print(
        f"[PASS] Gate 1 — Discovery & counts: Total={stats['total']} "
        f"(T1={stats['tiers'][1]} [5x10], T2={stats['tiers'][2]} [5x10], "
        f"T3={stats['tiers'][3]}, T4={stats['tiers'][4]}, 0 duplicates)"
    )

    # Gate 2: Python py_compile & Node --check on EVERY file under test/e2e/opaque/
    py_files = sorted(OPAQUE_DIR.rglob("*.py"))
    mjs_files = sorted(OPAQUE_DIR.rglob("*.mjs"))
    for pf in py_files:
        py_compile.compile(str(pf), doraise=True)
    for mf in mjs_files:
        proc = subprocess.run(
            ["node", "--check", str(mf)],
            cwd=str(REPO_ROOT),
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
        if proc.returncode != 0:
            print(f"[FAIL] Gate 2 — node --check failed on {mf}:\n{proc.stderr}", file=sys.stderr)
            return 1
    print(f"[PASS] Gate 2 — Syntax checks: {len(py_files)} .py (py_compile) + {len(mjs_files)} .mjs (node --check)")

    # Gate 3: Static anti-cheat check across test/e2e/opaque/tiers/
    forbidden_patterns = [
        ("unittest.mock / MagicMock", re.compile(r"\b(?:unittest\.mock|MagicMock|monkeypatch)\b")),
        ("tautological assert True", re.compile(r"^\s*assert\s+True\b", re.MULTILINE)),
        ("except AssertionError: pass", re.compile(r"except\s+AssertionError\s*:\s*pass")),
    ]
    tier_files = sorted((OPAQUE_DIR / "tiers").glob("*.py"))
    for tf in tier_files:
        src = tf.read_text(encoding="utf-8")
        for label, pat in forbidden_patterns:
            m = pat.search(src)
            if m:
                print(f"[FAIL] Gate 3 — Anti-cheat violation ({label}) in {tf}: {m.group(0)}", file=sys.stderr)
                return 1
    print(f"[PASS] Gate 3 — Anti-cheat static scan across {len(tier_files)} tier modules (0 core mocks, 0 tautologies)")

    # Gate 4: Real binary fixture generation + dual verification (Python + NodeBridge) + clean teardown
    tmp_dir = Path(tempfile.mkdtemp(prefix="zhidian-opaque-selfcheck-"))
    bridge = NodeBridge()
    try:
        ping = bridge.call("ping")
        assert ping.get("pong") is True, f"node_bridge ping failed: {ping}"

        png_p = build_rgba_png(tmp_dir / "sample.png", width=240, height=160, bg_rgba=(0, 0, 0, 0))
        jpg_p = build_rgb_image(tmp_dir / "sample.jpg", fmt="JPEG", width=200, height=140)
        webp_p = build_rgb_image(tmp_dir / "sample.webp", fmt="WEBP", width=180, height=120)
        docx_p = build_docx(
            tmp_dir / "sample.docx",
            title="自检方案",
            paragraphs=["这是一份真实 OOXML Word 测试夹具。"],
            embed_png_bytes=Path(png_p).read_bytes(),
        )
        xlsx_p = build_xlsx(bridge, tmp_dir / "sample.xlsx", [{"name": "财务", "rows": build_financial_rows()}])
        pdf_p = build_pdf(bridge, tmp_dir / "sample.pdf", ["ZhiDian Self-Check PDF", "Line 2 Revenue 294.8M"], embed_png_path=png_p)

        # Independent Python binary inspections
        py_docx = inspect_docx_zip(docx_p)
        assert len(py_docx["paragraphs"]) >= 2 and len(py_docx["media"]) == 1
        py_xlsx = inspect_xlsx_zip(xlsx_p)
        assert py_xlsx["sheet_names"] == ["财务"] and len(py_xlsx["sheets"][0]["cells"]) >= 12
        py_pdf = inspect_pdf_bytes(pdf_p)
        assert py_pdf["magic_ok"] and py_pdf["eof_ok"]
        py_png = inspect_image_pil(png_p)
        assert py_png["width"] == 240 and py_png["height"] == 160 and py_png["alpha_extrema"] == (0, 255)
        assert inspect_image_pil(jpg_p)["width"] == 200
        assert inspect_image_pil(webp_p)["width"] == 180

        # Real Node reader verification (outlineOf, readXlsx, pdfjs-dist v6, decodePngRgba)
        n_docx = bridge.call("fixture:outlineOf", {"path": docx_p})
        assert n_docx["ok"] is True and n_docx["outline"]["title"]
        n_xlsx = bridge.call("fixture:readXlsx", {"path": xlsx_p})
        assert n_xlsx["ok"] is True and len(n_xlsx["sheets"][0]["rows"]) == 5
        n_pdf = bridge.call("fixture:verifyPdfJs", {"path": pdf_p})
        assert n_pdf["ok"] is True and n_pdf["pages"] == 1 and "ZhiDian" in n_pdf["texts"][0]
        n_png = bridge.call("fixture:decodePngRgba", {"path": png_p})
        assert n_png["ok"] is True and n_png["width"] == 240 and n_png["height"] == 160
    finally:
        bridge.close()
        shutil.rmtree(tmp_dir, ignore_errors=True)

    assert not tmp_dir.exists(), f"Self-check temp dir was not removed cleanly: {tmp_dir}"
    print("[PASS] Gate 4 — Real binary fixtures (.docx/.xlsx/.pdf/.png/.jpg/.webp) verified via Python + NodeBridge & cleaned up")

    # Gate 5: Headless Chromium + strict CSP page.expose_function roundtrip + live CSP detector probe
    ui_tmp = Path(tempfile.mkdtemp(prefix="zhidian-opaque-selfcheck-ui-"))
    srv = UiServerProcess(scratch_dir=str(ui_tmp))
    browser = BrowserSession()
    try:
        h = browser.open_overlay(srv, viewport=(1280, 720), sparse=False)
        try:
            # (a) window.__overlay booted with 0 pageerror, 0 console error, 0 CSP violation
            has_overlay = h.page.evaluate("() => Boolean(window.__overlay && window.__overlay.S && window.__overlay.el)")
            assert has_overlay is True, "window.__overlay did not initialize"
            assert_clean_page(h, "self-check clean overlay boot")

            # (b) Real page.expose_function round-trip succeeds with 0 CSP violations
            settings_view = h.page.evaluate("async () => await window.zhidian.settings.get()")
            assert isinstance(settings_view, dict) and "local" in settings_view and "skills" in settings_view, (
                f"page.expose_function roundtrip returned invalid settings view: {settings_view}"
            )
            assert_clean_page(h, "self-check expose_function roundtrip")

            # (c) Inject intentional CSP-violating inline style attribute and prove listener catches it!
            h.page.evaluate(
                """() => {
                  const probe = document.createElement('div');
                  probe.setAttribute('style', 'color: red');
                  document.body.appendChild(probe);
                  probe.remove();
                }"""
            )
            h.page.wait_for_timeout(120)
            assert len(h.csp_violations) >= 1, (
                "CSP detector probe FAILED: intentional setAttribute('style', 'color: red') did NOT trigger securitypolicyviolation!"
            )
            eff = h.csp_violations[0].get("effectiveDirective", "")
            viol = h.csp_violations[0].get("violatedDirective", "")
            assert "style-src" in eff or "style-src" in viol, f"Unexpected CSP violation directive: {h.csp_violations[0]}"
        finally:
            h.close()
    finally:
        browser.close()
        srv.close()
        shutil.rmtree(ui_tmp, ignore_errors=True)

    assert not ui_tmp.exists(), f"Self-check UI temp dir was not removed cleanly: {ui_tmp}"
    print(
        f"[PASS] Gate 5 — Headless Chromium ({browser.executable or 'playwright-default'}): "
        "unmodified overlay.html booted (0 errors, 0 CSP), expose_function round-trip OK, live CSP detector probe caught style-src-attr!"
    )
    print("\nALL 5 SELF-CHECK GATES PASSED.")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="ZhiDian v0.6+ Opaque-Box 4-Tier E2E Test Runner")
    parser.add_argument("--tier", default="all", choices=["1", "2", "3", "4", "all"], help="Tier to execute (default: all)")
    parser.add_argument("--feature", default=None, help="Filter by feature area (F1..F10)")
    parser.add_argument("--test", default=None, help="Filter by test ID or substring (e.g. T1-F02-01)")
    parser.add_argument("--list", action="store_true", help="List all registered tests and tier/feature counts")
    parser.add_argument("--self-check", action="store_true", help="Run harness self-check gates without running full tiers")
    parser.add_argument("--json-out", default=None, help="Optional path to write machine-readable JSON test report")
    parser.add_argument("--fail-fast", action="store_true", help="Stop immediately on first failing test")
    args = parser.parse_args(argv)

    os.environ.setdefault("PLAYWRIGHT_BROWSERS_PATH", "/opt/ms-playwright")

    if args.self_check:
        return run_self_check()
    if args.list:
        return run_list()

    load_all_tiers()
    stats = REGISTRY.validate_minimums()
    if not stats["ok"]:
        print("Test registry minimum-count validation failed:", stats["errors"], file=sys.stderr)
        return 2

    tier_num = None if args.tier == "all" else int(args.tier)
    cases = REGISTRY.filter(tier=tier_num, feature=args.feature, test_id=args.test)
    if not cases:
        print(f"No tests matched filter (tier={args.tier}, feature={args.feature}, test={args.test})", file=sys.stderr)
        return 2

    print(f"Running {len(cases)} opaque-box E2E test(s) [tier={args.tier}, feature={args.feature or 'ALL'}]...", flush=True)
    report = execute_tests(cases, fail_fast=args.fail_fast, verbose=True)
    summary = report.to_dict()["summary"]

    print("\n=== Summary ===", flush=True)
    print(
        f"Total: {summary['total']} | Passed: {summary['passed']} | Failed: {summary['failed']} "
        f"(Unmet Contracts: {summary['unmet_contract']}) | Duration: {summary['duration_ms']}ms",
        flush=True,
    )
    for tk, tv in sorted(summary["by_tier"].items()):
        print(
            f"  {tk}: {tv['passed']}/{tv['total']} passed, {tv['failed']} failed "
            f"({tv['unmet_contract']} unmet contract)",
            flush=True,
        )

    if args.json_out:
        out_p = Path(args.json_out)
        out_p.parent.mkdir(parents=True, exist_ok=True)
        out_p.write_text(json.dumps(report.to_dict(), indent=2, ensure_ascii=False), encoding="utf-8")
        print(f"JSON report written to: {out_p}", flush=True)

    return 0 if report.failed_count == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
