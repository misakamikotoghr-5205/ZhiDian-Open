"""Independent Python binary artifact inspectors (zipfile, ElementTree, PIL, SHA-256, ffprobe, MP4 boxes).

Never relies on ZhiDian API JSON return flags alone — always opens and verifies the real on-disk artifact.
"""
from __future__ import annotations

import hashlib
from html.parser import HTMLParser
import io
import json
import os
import posixpath
import re
import shutil
import struct
import subprocess
from fractions import Fraction
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
from typing import Any

from PIL import Image

SAFE_XLSX_FORMULA_RE = re.compile(
    r"^(?:SUM|AVERAGE|MIN|MAX|COUNT|ROUND)\([A-Z]{1,3}\d+(?::[A-Z]{1,3}\d+)?(?:,\s*\d+)?\)$"
    r"|^[A-Z]{1,3}\d+\s*[+\-*/]\s*[A-Z]{1,3}\d+$"
)
SKILL_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{1,47}$")
WINDOWS_RESERVED_RE = re.compile(r"^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$", re.IGNORECASE)


def sha256_file(path: str | os.PathLike[str]) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            chunk = f.read(65536)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _local_name(tag: str) -> str:
    return tag.rsplit("}", 1)[-1] if "}" in tag else tag


def _parse_rels(zf: zipfile.ZipFile, rels_path: str) -> dict[str, tuple[str, str]]:
    """Return map rId -> (target, type) for internal (non-External) OOXML relationships."""
    if rels_path not in zf.namelist():
        return {}
    root = ET.fromstring(zf.read(rels_path))
    out: dict[str, tuple[str, str]] = {}
    for elem in root:
        if _local_name(elem.tag) == "Relationship":
            if elem.attrib.get("TargetMode", "").strip().lower() == "external":
                continue
            rid = elem.attrib.get("Id", "")
            target = elem.attrib.get("Target", "")
            rtype = elem.attrib.get("Type", "")
            if rid:
                out[rid] = (target, rtype)
    return out


def _resolve_zip_target(base_part: str, target: str) -> str:
    if target.startswith("/"):
        return target.lstrip("/")
    base_dir = posixpath.dirname(base_part)
    return posixpath.normpath(posixpath.join(base_dir, target))


def inspect_pptx_zip(path: str | os.PathLike[str]) -> dict[str, Any]:
    """Independently unzip and parse a .pptx OOXML package."""
    p = Path(path)
    if not p.is_file():
        raise AssertionError(f"PPTX artifact does not exist: {p}")
    if not zipfile.is_zipfile(p):
        raise AssertionError(f"PPTX artifact is not a valid ZIP archive: {p}")

    with zipfile.ZipFile(p, "r") as zf:
        bad_member = zf.testzip()
        if bad_member is not None:
            raise AssertionError(f"PPTX ZIP CRC corruption detected in member '{bad_member}': {p}")
        names = [n for n in zf.namelist() if not n.endswith("/")]
        name_set = set(names)
        parsed_req: dict[str, ET.Element] = {}
        for req_part in (
            "[Content_Types].xml",
            "_rels/.rels",
            "ppt/presentation.xml",
            "ppt/_rels/presentation.xml.rels",
        ):
            if req_part not in name_set:
                raise AssertionError(f"PPTX missing mandatory OOXML part '{req_part}': {p}")
            parsed_req[req_part] = ET.fromstring(zf.read(req_part))

        pres_root = parsed_req["ppt/presentation.xml"]
        pres_rels = _parse_rels(zf, "ppt/_rels/presentation.xml.rels")

        # Resolve <p:sldIdLst>/<p:sldId r:id="..."/> against ppt/_rels/presentation.xml.rels
        sld_id_rids: list[str] = []
        for elem in pres_root.iter():
            if _local_name(elem.tag) == "sldId":
                rid = ""
                for k, v in elem.attrib.items():
                    if _local_name(k) == "id" and k != "id":
                        rid = v.strip()
                        break
                if not rid:
                    raise AssertionError(f"PPTX <p:sldId> missing r:id attribute in ppt/presentation.xml: {p}")
                sld_id_rids.append(rid)

        if not sld_id_rids:
            raise AssertionError(f"PPTX ppt/presentation.xml has 0 <p:sldId> entries in <p:sldIdLst>: {p}")

        pres_slide_parts: list[str] = []
        for rid in sld_id_rids:
            if rid not in pres_rels:
                raise AssertionError(
                    f"PPTX <p:sldId r:id='{rid}'> missing from ppt/_rels/presentation.xml.rels: {p}"
                )
            target, _rtype = pres_rels[rid]
            resolved = _resolve_zip_target("ppt/presentation.xml", target)
            if not re.fullmatch(r"ppt/slides/slide\d+\.xml", resolved) or resolved not in name_set:
                raise AssertionError(
                    f"PPTX <p:sldId r:id='{rid}'> resolves to missing/invalid slide part '{resolved}': {p}"
                )
            pres_slide_parts.append(resolved)

        zip_slide_parts = sorted(
            (n for n in names if re.fullmatch(r"ppt/slides/slide\d+\.xml", n)),
            key=lambda s: int(re.search(r"(\d+)\.xml$", s).group(1)),
        )
        if not zip_slide_parts:
            raise AssertionError(f"PPTX has 0 slide XML entries: {p}")
        if set(pres_slide_parts) != set(zip_slide_parts):
            raise AssertionError(
                f"PPTX slide parts mismatch between <p:sldIdLst> ({pres_slide_parts}) "
                f"and ZIP members ({zip_slide_parts}): {p}"
            )
        slide_parts = pres_slide_parts

        slides: list[dict[str, Any]] = []
        all_texts: list[str] = []
        all_srgb: set[str] = set()

        for idx, spart in enumerate(slide_parts, start=1):
            xml_bytes = zf.read(spart)
            root = ET.fromstring(xml_bytes)

            texts: list[str] = []
            srgb_colors: set[str] = set()
            bg_colors: list[str] = []
            has_table = False
            table_rows = 0

            for elem in root.iter():
                lname = _local_name(elem.tag)
                if lname == "t" and elem.text:
                    txt = elem.text.strip()
                    if txt:
                        texts.append(txt)
                elif lname == "srgbClr":
                    val = elem.attrib.get("val", "").upper()
                    if val:
                        srgb_colors.add(val)
                        all_srgb.add(val)
                elif lname == "bg":
                    for sub in elem.iter():
                        if _local_name(sub.tag) == "srgbClr":
                            val = sub.attrib.get("val", "").upper()
                            if val:
                                bg_colors.append(val)
                elif lname == "tbl":
                    has_table = True
                    table_rows += sum(1 for ch in elem if _local_name(ch.tag) == "tr")

            rels_path = posixpath.join(
                posixpath.dirname(spart), "_rels", posixpath.basename(spart) + ".rels"
            )
            rels = _parse_rels(zf, rels_path)
            chart_refs: list[str] = []
            media_refs: list[str] = []
            notes_texts: list[str] = []

            for _rid, (target, rtype) in rels.items():
                resolved = _resolve_zip_target(spart, target)
                if "/chart" in rtype or re.search(r"charts/chart\d+\.xml$", resolved):
                    if resolved not in name_set:
                        raise AssertionError(
                            f"PPTX slide '{spart}' references missing chart part '{resolved}' (target={target!r}): {p}"
                        )
                    chart_refs.append(resolved)
                elif "/image" in rtype or resolved.startswith("ppt/media/"):
                    if resolved not in name_set:
                        raise AssertionError(
                            f"PPTX slide '{spart}' references missing media part '{resolved}' (target={target!r}): {p}"
                        )
                    media_refs.append(resolved)
                elif "/notesSlide" in rtype and resolved in name_set:
                    nroot = ET.fromstring(zf.read(resolved))
                    for ne in nroot.iter():
                        if _local_name(ne.tag) == "t" and ne.text and ne.text.strip():
                            notes_texts.append(ne.text.strip())

            all_texts.extend(texts)
            slides.append(
                {
                    "index": idx,
                    "part": spart,
                    "texts": texts,
                    "joined_text": "\n".join(texts),
                    "bg_colors": bg_colors,
                    "srgb_colors": sorted(srgb_colors),
                    "has_table": has_table,
                    "table_rows": table_rows,
                    "chart_refs": sorted(set(chart_refs)),
                    "media_refs": sorted(set(media_refs)),
                    "notes": "\n".join(notes_texts),
                }
            )

        # Charts
        chart_parts = sorted(
            (n for n in names if re.fullmatch(r"ppt/charts/chart\d+\.xml", n)),
            key=lambda s: int(re.search(r"(\d+)\.xml$", s).group(1)),
        )
        charts: list[dict[str, Any]] = []
        chart_type_tags = {
            "barChart": "bar",
            "bar3DChart": "bar",
            "lineChart": "line",
            "pieChart": "pie",
            "doughnutChart": "doughnut",
            "areaChart": "area",
            "scatterChart": "scatter",
        }
        for cpart in chart_parts:
            croot = ET.fromstring(zf.read(cpart))
            ctype = "unknown"
            categories: list[str] = []
            series_list: list[dict[str, Any]] = []

            for elem in croot.iter():
                lname = _local_name(elem.tag)
                if lname in chart_type_tags and ctype == "unknown":
                    ctype = chart_type_tags[lname]
                if lname == "ser":
                    sname = ""
                    svals: list[float] = []
                    scats: list[str] = []
                    for child in elem:
                        cl = _local_name(child.tag)
                        if cl == "tx":
                            for sub in child.iter():
                                if _local_name(sub.tag) == "v" and sub.text:
                                    sname = sub.text.strip()
                                    break
                        elif cl == "cat":
                            for sub in child.iter():
                                if _local_name(sub.tag) == "v" and sub.text is not None:
                                    scats.append(sub.text.strip())
                        elif cl == "val":
                            for sub in child.iter():
                                if _local_name(sub.tag) == "v" and sub.text is not None:
                                    try:
                                        svals.append(float(sub.text.strip()))
                                    except ValueError:
                                        pass
                    if scats and not categories:
                        categories = scats
                    series_list.append({"name": sname, "values": svals})

            charts.append(
                {
                    "part": cpart,
                    "type": ctype,
                    "categories": categories,
                    "series": series_list,
                }
            )

        # Media
        media_parts = sorted(n for n in names if n.startswith("ppt/media/"))
        media: list[dict[str, Any]] = []
        for mpart in media_parts:
            raw = zf.read(mpart)
            info: dict[str, Any] = {
                "name": mpart,
                "size": len(raw),
                "sha256": sha256_bytes(raw),
                "pil_valid": False,
                "width": None,
                "height": None,
                "format": None,
                "mode": None,
            }
            try:
                with Image.open(io.BytesIO(raw)) as im:
                    im.load()
                    info["pil_valid"] = True
                    info["width"] = im.width
                    info["height"] = im.height
                    info["format"] = im.format
                    info["mode"] = im.mode
            except Exception:
                pass
            media.append(info)

        # Track slide-referenced charts & media (and detect unreferenced orphans)
        slide_chart_refs: set[str] = set()
        slide_media_refs: set[str] = set()
        for sl in slides:
            slide_chart_refs.update(sl["chart_refs"])
            slide_media_refs.update(sl["media_refs"])

        # Also inspect slideLayout / slideMaster _rels so template-level background images aren't misclassified as orphans
        package_media_refs: set[str] = set(slide_media_refs)
        for rels_part in names:
            if re.fullmatch(r"ppt/(?:slideLayouts|slideMasters)/_rels/[^/]+\.rels", rels_part):
                base_part = rels_part.replace("/_rels/", "/").removesuffix(".rels")
                for _rid, (target, rtype) in _parse_rels(zf, rels_part).items():
                    resolved = _resolve_zip_target(base_part, target)
                    if "/image" in rtype or resolved.startswith("ppt/media/"):
                        package_media_refs.add(resolved)

        referenced_charts: list[dict[str, Any]] = []
        orphan_charts: list[str] = []
        for ch in charts:
            is_ref = ch["part"] in slide_chart_refs
            ch["referenced"] = is_ref
            if is_ref:
                referenced_charts.append(ch)
            else:
                orphan_charts.append(ch["part"])

        referenced_media: list[dict[str, Any]] = []
        orphan_media: list[str] = []
        for med in media:
            is_slide_ref = med["name"] in slide_media_refs
            med["referenced"] = is_slide_ref
            if is_slide_ref:
                referenced_media.append(med)
            elif med["name"] not in package_media_refs:
                orphan_media.append(med["name"])

        if orphan_charts:
            raise AssertionError(f"PPTX contains unreferenced orphan chart part(s): {orphan_charts} ({p})")
        if orphan_media:
            raise AssertionError(f"PPTX contains unreferenced orphan media part(s): {orphan_media} ({p})")

        # Theme colors (ppt/theme/*.xml)
        theme_colors: set[str] = set()
        for tpart in (n for n in names if re.fullmatch(r"ppt/theme/theme\d+\.xml", n)):
            troot = ET.fromstring(zf.read(tpart))
            for elem in troot.iter():
                if _local_name(elem.tag) == "srgbClr":
                    val = elem.attrib.get("val", "").upper()
                    if val:
                        theme_colors.add(val)
                        all_srgb.add(val)

    all_bg_colors = sorted({c for sl in slides for c in sl["bg_colors"]})

    return {
        "path": str(p),
        "size": p.stat().st_size,
        "sha256": sha256_file(p),
        "slide_count": len(slides),
        "slides": slides,
        "all_text": "\n".join(all_texts),
        "all_srgb_colors": sorted(all_srgb),
        "all_bg_colors": all_bg_colors,
        "theme_colors": sorted(theme_colors),
        "charts": charts,
        "referenced_charts": referenced_charts,
        "orphan_charts": orphan_charts,
        "media": media,
        "referenced_media": referenced_media,
        "orphan_media": orphan_media,
        "entries": names,
    }


def inspect_xlsx_zip(path: str | os.PathLike[str]) -> dict[str, Any]:
    """Independently unzip and parse an .xlsx OOXML workbook, checking <f> formulas and inlineStr cells."""
    p = Path(path)
    if not p.is_file():
        raise AssertionError(f"XLSX artifact does not exist: {p}")
    if not zipfile.is_zipfile(p):
        raise AssertionError(f"XLSX artifact is not a valid ZIP archive: {p}")

    with zipfile.ZipFile(p, "r") as zf:
        bad_member = zf.testzip()
        if bad_member is not None:
            raise AssertionError(f"XLSX ZIP CRC corruption detected in member '{bad_member}': {p}")
        names = [n for n in zf.namelist() if not n.endswith("/")]
        name_set = set(names)
        for req_part in ("[Content_Types].xml", "_rels/.rels", "xl/workbook.xml", "xl/_rels/workbook.xml.rels"):
            if req_part not in name_set:
                raise AssertionError(f"XLSX missing mandatory OOXML part '{req_part}': {p}")
        ET.fromstring(zf.read("[Content_Types].xml"))
        ET.fromstring(zf.read("_rels/.rels"))

        # Shared strings if present
        shared_strings: list[str] = []
        if "xl/sharedStrings.xml" in name_set:
            ss_root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in ss_root:
                if _local_name(si.tag) == "si":
                    parts = [
                        t.text or ""
                        for t in si.iter()
                        if _local_name(t.tag) == "t"
                    ]
                    shared_strings.append("".join(parts))

        wb_rels = _parse_rels(zf, "xl/_rels/workbook.xml.rels")
        wb_root = ET.fromstring(zf.read("xl/workbook.xml"))

        sheet_specs: list[tuple[str, str]] = []
        for elem in wb_root.iter():
            if _local_name(elem.tag) == "sheet":
                sname = elem.attrib.get("name", "")
                rid = ""
                for k, v in elem.attrib.items():
                    if _local_name(k) == "id":
                        rid = v
                        break
                target = wb_rels.get(rid, ("", ""))[0]
                part = _resolve_zip_target("xl/workbook.xml", target) if target else ""
                sheet_specs.append((sname, part))

        if not sheet_specs:
            raise AssertionError(f"XLSX workbook has 0 <sheet> entries: {p}")

        sheets: list[dict[str, Any]] = []
        all_formulas: list[dict[str, Any]] = []
        for sname, part in sheet_specs:
            if not part or part not in name_set:
                raise AssertionError(
                    f"XLSX sheet '{sname}' target '{part}' missing from workbook.xml.rels or ZIP: {p}"
                )
            raw_xml = zf.read(part).decode("utf-8", errors="replace")
            sroot = ET.fromstring(raw_xml.encode("utf-8"))

            formula_cells: list[dict[str, Any]] = []
            inline_strings: list[dict[str, Any]] = []
            numeric_cells: list[dict[str, Any]] = []
            all_cells: list[dict[str, Any]] = []
            has_frozen_pane = False

            for elem in sroot.iter():
                lname = _local_name(elem.tag)
                if lname == "pane":
                    if elem.attrib.get("state") == "frozen" or elem.attrib.get("ySplit"):
                        has_frozen_pane = True
                elif lname == "c":
                    ref = elem.attrib.get("r", "")
                    ctype = elem.attrib.get("t", "")
                    f_text: str | None = None
                    v_text: str | None = None
                    is_text: str | None = None
                    for ch in elem:
                        cl = _local_name(ch.tag)
                        if cl == "f":
                            f_text = (ch.text or "").strip()
                        elif cl == "v":
                            v_text = (ch.text or "").strip()
                        elif cl == "is":
                            is_text = "".join(
                                (t.text or "") for t in ch.iter() if _local_name(t.tag) == "t"
                            )

                    cell_rec = {
                        "ref": ref,
                        "type": ctype,
                        "formula": f_text,
                        "value": v_text,
                        "inline_text": is_text,
                    }
                    if ctype == "s" and v_text is not None and v_text.isdigit():
                        idx = int(v_text)
                        if 0 <= idx < len(shared_strings):
                            cell_rec["shared_text"] = shared_strings[idx]
                    all_cells.append(cell_rec)

                    if f_text is not None:
                        rec = {"sheet": sname, "ref": ref, "formula": f_text, "cached": v_text}
                        formula_cells.append(rec)
                        all_formulas.append(rec)
                    elif ctype == "inlineStr":
                        inline_strings.append({"ref": ref, "text": is_text or ""})
                    elif v_text is not None:
                        numeric_cells.append({"ref": ref, "value": v_text})

            sheets.append(
                {
                    "name": sname,
                    "part": part,
                    "raw_xml": raw_xml,
                    "formula_cells": formula_cells,
                    "inline_strings": inline_strings,
                    "numeric_cells": numeric_cells,
                    "cells": all_cells,
                    "has_frozen_pane": has_frozen_pane,
                }
            )

    disallowed_formulas = [
        rec for rec in all_formulas
        if not SAFE_XLSX_FORMULA_RE.fullmatch(rec["formula"].strip())
    ]

    return {
        "path": str(p),
        "size": p.stat().st_size,
        "sha256": sha256_file(p),
        "sheet_names": [s["name"] for s in sheets],
        "sheets": sheets,
        "formula_count": len(all_formulas),
        "formulas": all_formulas,
        "disallowed_formulas": disallowed_formulas,
        "entries": names,
    }


def inspect_image_pil(path: str | os.PathLike[str]) -> dict[str, Any]:
    """Independently decode an image with PIL and inspect dimensions, RGBA channels, and SHA-256."""
    p = Path(path)
    if not p.is_file():
        raise AssertionError(f"Image artifact does not exist: {p}")
    with Image.open(p) as im:
        im.load()
        orig_format = im.format
        orig_mode = im.mode
        w, h = im.size
        rgba = im.convert("RGBA")
        pixels = list(rgba.getdata())
        total = max(1, len(pixels))
        r_mean = sum(px[0] for px in pixels) / total
        g_mean = sum(px[1] for px in pixels) / total
        b_mean = sum(px[2] for px in pixels) / total
        a_mean = sum(px[3] for px in pixels) / total
        alphas = [px[3] for px in pixels]
        corner = rgba.getpixel((0, 0))
        center = rgba.getpixel((w // 2, h // 2))
        bottom_right = rgba.getpixel((max(0, w - 1), max(0, h - 1)))

    return {
        "path": str(p),
        "size": p.stat().st_size,
        "sha256": sha256_file(p),
        "format": orig_format,
        "mode": orig_mode,
        "width": w,
        "height": h,
        "mean_rgb": (round(r_mean, 3), round(g_mean, 3), round(b_mean, 3)),
        "mean_alpha": round(a_mean, 3),
        "alpha_extrema": (min(alphas), max(alphas)),
        "corner_rgba": corner,
        "center_rgba": center,
        "bottom_right_rgba": bottom_right,
    }


def inspect_docx_zip(path: str | os.PathLike[str]) -> dict[str, Any]:
    """Independently unzip and verify a real OOXML .docx document."""
    p = Path(path)
    if not p.is_file():
        raise AssertionError(f"DOCX artifact does not exist: {p}")
    if not zipfile.is_zipfile(p):
        raise AssertionError(f"DOCX is not a valid ZIP archive: {p}")

    with zipfile.ZipFile(p, "r") as zf:
        names = [n for n in zf.namelist() if not n.endswith("/")]
        if "word/document.xml" not in names:
            raise AssertionError(f"DOCX missing word/document.xml: {p}")
        root = ET.fromstring(zf.read("word/document.xml"))
        paragraphs: list[str] = []
        for elem in root.iter():
            if _local_name(elem.tag) == "p":
                txt = "".join(
                    (t.text or "") for t in elem.iter() if _local_name(t.tag) == "t"
                ).strip()
                if txt:
                    paragraphs.append(txt)
        media = sorted(n for n in names if n.startswith("word/media/"))

    return {
        "path": str(p),
        "size": p.stat().st_size,
        "sha256": sha256_file(p),
        "entries": names,
        "paragraphs": paragraphs,
        "media": media,
    }


def inspect_pdf_bytes(path: str | os.PathLike[str]) -> dict[str, Any]:
    """Verify basic %PDF magic header and EOF marker."""
    p = Path(path)
    if not p.is_file():
        raise AssertionError(f"PDF artifact does not exist: {p}")
    raw = p.read_bytes()
    header = raw[:16].decode("latin-1", errors="replace")
    return {
        "path": str(p),
        "size": len(raw),
        "sha256": sha256_bytes(raw),
        "magic_ok": raw.startswith(b"%PDF-"),
        "eof_ok": b"%%EOF" in raw[-1024:],
        "header": header,
    }


_DANGEROUS_URI_PREFIXES = (
    "javascript:",
    "vbscript:",
    "data:text/html",
    "data:image/svg+xml",
    "data:application/xhtml+xml",
    "data:text/javascript",
    "data:application/javascript",
)


def _is_dangerous_uri(val: str) -> bool:
    norm = re.sub(r"[\x00-\x20]+", "", val or "").lower()
    return norm.startswith(_DANGEROUS_URI_PREFIXES)


def _is_strict_script_blocking_csp(content: str) -> bool:
    """Validate that a standalone redline HTML CSP strictly requires default-src 'none' and blocks all scripts/external origins."""
    raw = content.strip()
    if not raw:
        return False
    directives: dict[str, list[str]] = {}
    all_entries: list[tuple[str, list[str]]] = []
    for part in raw.split(";"):
        toks = part.strip().lower().split()
        if not toks:
            continue
        dname = toks[0]
        dvals = toks[1:]
        all_entries.append((dname, dvals))
        if dname not in directives:
            directives[dname] = dvals

    # Must explicitly lock down default-src to 'none'
    if directives.get("default-src") != ["'none'"]:
        return False

    # Inspect every directive (including any duplicates) for wildcards, eval, or external schemes
    for dname, dvals in all_entries:
        if not dvals:
            return False
        for tok in dvals:
            if tok == "*" or tok == "'unsafe-eval'":
                return False
            if (
                tok.startswith(("http:", "https:", "//", "data:", "blob:", "ws:", "wss:"))
                or "http:" in tok
                or "https:" in tok
            ):
                return False
            if tok == "'unsafe-inline'" and dname != "style-src":
                return False

    # Any explicit script-src* directive must be strictly 'none'
    for sdir in ("script-src", "script-src-elem", "script-src-attr"):
        if sdir in directives and directives[sdir] != ["'none'"]:
            return False

    return True


class _RedlineHtmlAuditParser(HTMLParser):
    """Entity-decoding HTML parser ignoring comments to audit Redline HTML reports."""

    FORBIDDEN_TAGS = frozenset({"script", "iframe", "object", "embed", "base", "applet"})
    URL_ATTRS = frozenset({"href", "src", "action", "formaction", "xlink:href", "data", "poster", "background", "cite"})
    SVG_ANIM_TAGS = frozenset({"set", "animate", "animatetransform", "animatemotion"})
    SVG_DANGEROUS_ATTR_TARGETS = frozenset({"href", "xlink:href", "src", "action", "formaction", "srcdoc"})

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.del_count = 0
        self.ins_count = 0
        self.has_script = False
        self.head_csp_metas: list[str] = []
        self.has_invalid_head_csp = False
        self.csp_content = ""
        self.inline_styles: list[str] = []
        self.raw_xss_matches: list[str] = []
        self._in_head = False
        self._seen_body = False
        self._in_style = False
        self._style_chunks: list[str] = []
        self._rawtext_depth = 0

    @property
    def has_valid_csp(self) -> bool:
        return len(self.head_csp_metas) > 0 and not self.has_invalid_head_csp

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        if t == "head" and not self._seen_body:
            self._in_head = True
        elif t == "body":
            self._in_head = False
            self._seen_body = True
        elif t == "style":
            self._in_style = True
            self._style_chunks = []
        elif t in ("title", "textarea"):
            self._rawtext_depth += 1

        if self._rawtext_depth == 0 and not self._in_style:
            if t == "del":
                self.del_count += 1
            elif t == "ins":
                self.ins_count += 1

        if t in self.FORBIDDEN_TAGS:
            if t == "script":
                self.has_script = True
            self.raw_xss_matches.append(f"forbidden tag <{t}>")

        attr_map: dict[str, str] = {}
        for k, v in attrs:
            ak = (k or "").lower().strip()
            av = "" if v is None else str(v)
            attr_map[ak] = av
            if re.fullmatch(r"on[a-z]+", ak):
                self.raw_xss_matches.append(f"event handler {t}[{ak}]")
            elif ak == "srcdoc":
                self.raw_xss_matches.append(f"dangerous attribute {t}[srcdoc]")
            elif ak == "style":
                self.inline_styles.append(f"{t}[style={av[:40]}]")
            elif ak in self.URL_ATTRS:
                if _is_dangerous_uri(av):
                    self.raw_xss_matches.append(f"dangerous uri {t}[{ak}={av[:40]}]")
            elif ak == "srcset":
                for cand in av.split(","):
                    url_part = cand.strip().split()[0] if cand.strip() else ""
                    if _is_dangerous_uri(url_part):
                        self.raw_xss_matches.append(f"dangerous uri {t}[srcset={url_part[:40]}]")

        if t in self.SVG_ANIM_TAGS:
            target_attr = attr_map.get("attributename", "").strip().lower()
            if target_attr.startswith("on") or target_attr in self.SVG_DANGEROUS_ATTR_TARGETS:
                self.raw_xss_matches.append(f"svg animation target {t}[attributeName={target_attr}]")
            for anim_val_attr in ("to", "from", "by", "values"):
                raw_val = attr_map.get(anim_val_attr, "")
                if not raw_val:
                    continue
                parts = raw_val.split(";") if anim_val_attr == "values" else [raw_val]
                for seg in parts:
                    if _is_dangerous_uri(seg):
                        self.raw_xss_matches.append(f"svg animation dangerous uri {t}[{anim_val_attr}={seg[:40]}]")

        if t == "link":
            href = attr_map.get("href", "")
            norm_href = re.sub(r"[\x00-\x20]+", "", href).lower()
            if norm_href.startswith(("http:", "https:", "//")) or _is_dangerous_uri(href):
                self.raw_xss_matches.append(f"external/dangerous link[href={href[:40]}]")

        if t == "meta":
            http_equiv = attr_map.get("http-equiv", "").strip().lower()
            if http_equiv == "refresh":
                self.raw_xss_matches.append("forbidden meta http-equiv=refresh")
            elif http_equiv == "content-security-policy" and self._in_head:
                content = attr_map.get("content", "")
                self.head_csp_metas.append(content)
                self.csp_content = content
                if not _is_strict_script_blocking_csp(content):
                    self.has_invalid_head_csp = True
                    self.raw_xss_matches.append(f"weak/invalid CSP meta in <head>: {content[:80]}")

    def handle_data(self, data: str) -> None:
        if self._in_style:
            self._style_chunks.append(data)

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t == "head":
            self._in_head = False
        elif t in ("title", "textarea") and self._rawtext_depth > 0:
            self._rawtext_depth -= 1
        elif t == "style" and self._in_style:
            self._in_style = False
            css_raw = "".join(self._style_chunks)
            self._style_chunks = []
            css_clean = re.sub(r"/\*[\s\S]*?\*/", "", css_raw)
            css_compact = re.sub(r"[\x00-\x20]+", "", css_clean).lower()
            if "javascript:" in css_compact or "vbscript:" in css_compact:
                self.raw_xss_matches.append("dangerous script uri inside <style>")
            if re.search(r"expression\s*\(", css_clean, re.I):
                self.raw_xss_matches.append("dangerous CSS expression() inside <style>")
            if re.search(r"@import\b", css_clean, re.I):
                self.raw_xss_matches.append("forbidden @import inside <style>")
            if re.search(r"url\s*\(\s*['\"]?\s*(?:https?:|//|javascript:|vbscript:|data:text/html|data:image/svg\+xml)", css_clean, re.I):
                self.raw_xss_matches.append("external/dangerous url() inside <style>")


def inspect_redline_html(path: str | os.PathLike[str]) -> dict[str, Any]:
    """Verify exported redline HTML via HTMLParser for real <del>/<ins>, strict <head> CSP, zero inline styles, and zero XSS."""
    p = Path(path)
    if not p.is_file():
        raise AssertionError(f"Redline HTML artifact does not exist: {p}")
    html = p.read_text(encoding="utf-8")
    parser = _RedlineHtmlAuditParser()
    parser.feed(html)
    parser.close()
    return {
        "path": str(p),
        "size": p.stat().st_size,
        "has_del": parser.del_count > 0,
        "has_ins": parser.ins_count > 0,
        "del_count": parser.del_count,
        "ins_count": parser.ins_count,
        "has_script": parser.has_script,
        "has_csp_meta": parser.has_valid_csp,
        "csp_content": parser.csp_content,
        "has_inline_style": len(parser.inline_styles) > 0,
        "inline_styles": parser.inline_styles,
        "raw_xss_matches": parser.raw_xss_matches,
        "html": html,
    }


_JS_REGEX_PREFIX_KEYWORDS = frozenset(
    {
        "return",
        "case",
        "throw",
        "in",
        "of",
        "typeof",
        "void",
        "delete",
        "new",
        "yield",
        "await",
        "else",
        "do",
        "instanceof",
        "export",
        "default",
    }
)
_JS_CONTROL_PAREN_KEYWORDS = frozenset({"if", "while", "for", "with", "switch", "catch"})
_JS_EXPR_PUNCT = frozenset("=([,!&|?:;{~^*%<>+-")


def strip_js_comments(src: str) -> str:
    """Stateful JS lexer that strips // and /*...*/ comments while preserving strings, nested template literals, and regex literals."""
    n = len(src)
    i = 0
    out: list[str] = []
    in_template = False
    template_depths: list[int] = []
    paren_stack: list[bool] = []
    expr_allowed = True
    prev_dot = False
    last_control_kw = False

    if src.startswith("#!"):
        nl = src.find("\n")
        if nl == -1:
            return " "
        out.append(" ")
        i = nl

    while i < n:
        ch = src[i]

        if in_template:
            if ch == "\\" and i + 1 < n:
                if src[i + 1] == "\r" and i + 2 < n and src[i + 2] == "\n":
                    out.append(src[i : i + 3])
                    i += 3
                else:
                    out.append(src[i : i + 2])
                    i += 2
                continue
            if ch == "`":
                out.append("`")
                i += 1
                in_template = False
                expr_allowed = False
                prev_dot = False
                last_control_kw = False
                continue
            if ch == "$" and i + 1 < n and src[i + 1] == "{":
                out.append("${")
                i += 2
                template_depths.append(0)
                in_template = False
                expr_allowed = True
                prev_dot = False
                last_control_kw = False
                continue
            out.append(ch)
            i += 1
            continue

        # Whitespace: preserve without mutating lexer expression state
        if ch in " \t\r\n\f\v\ufeff":
            out.append(ch)
            i += 1
            continue

        # Single- or double-quoted string literal (with escapes and \\\n / \\\r\n line continuations)
        if ch == '"' or ch == "'":
            quote = ch
            out.append(ch)
            i += 1
            while i < n:
                c = src[i]
                if c == "\\" and i + 1 < n:
                    if src[i + 1] == "\r" and i + 2 < n and src[i + 2] == "\n":
                        out.append(src[i : i + 3])
                        i += 3
                    else:
                        out.append(src[i : i + 2])
                        i += 2
                    continue
                out.append(c)
                i += 1
                if c == quote or c == "\n":
                    break
            expr_allowed = False
            prev_dot = False
            last_control_kw = False
            continue

        # Template literal start
        if ch == "`":
            out.append("`")
            i += 1
            in_template = True
            prev_dot = False
            last_control_kw = False
            continue

        # Slash: line comment, block comment, regex literal, or division operator
        if ch == "/":
            nxt = src[i + 1] if i + 1 < n else ""
            if nxt == "/":
                out.append(" ")
                i += 2
                while i < n and src[i] != "\n":
                    i += 1
                continue
            if nxt == "*":
                i += 2
                nl_count = 0
                while i < n:
                    if src[i] == "*" and i + 1 < n and src[i + 1] == "/":
                        i += 2
                        break
                    if src[i] == "\n":
                        nl_count += 1
                    i += 1
                out.append("\n" * nl_count if nl_count else " ")
                continue
            if expr_allowed:
                # Regex literal /.../flags with [...] character class tracking
                out.append("/")
                i += 1
                in_char_class = False
                while i < n:
                    c = src[i]
                    if c == "\\" and i + 1 < n:
                        out.append(src[i : i + 2])
                        i += 2
                        continue
                    if c in ("\n", "\r"):
                        break
                    if c == "[":
                        in_char_class = True
                    elif c == "]":
                        in_char_class = False
                    elif c == "/" and not in_char_class:
                        out.append("/")
                        i += 1
                        while i < n and (src[i].isalnum() or src[i] in ("_", "$")):
                            out.append(src[i])
                            i += 1
                        break
                    out.append(c)
                    i += 1
                expr_allowed = False
                prev_dot = False
                last_control_kw = False
                continue
            # Division operator / or /=
            out.append("/")
            i += 1
            expr_allowed = True
            prev_dot = False
            last_control_kw = False
            continue

        # Identifier or keyword
        if ch.isalpha() or ch in ("_", "$") or ord(ch) >= 0x80:
            start = i
            i += 1
            while i < n and (src[i].isalnum() or src[i] in ("_", "$") or ord(src[i]) >= 0x80):
                i += 1
            word = src[start:i]
            out.append(word)
            if not prev_dot and word in _JS_REGEX_PREFIX_KEYWORDS:
                expr_allowed = True
            else:
                expr_allowed = False
            last_control_kw = (not prev_dot) and (word in _JS_CONTROL_PAREN_KEYWORDS)
            prev_dot = False
            continue

        # Number literal
        if ch.isdigit() or (ch == "." and i + 1 < n and src[i + 1].isdigit()):
            start = i
            i += 1
            while i < n and (src[i].isalnum() or src[i] in (".", "_")):
                i += 1
            out.append(src[start:i])
            expr_allowed = False
            prev_dot = False
            last_control_kw = False
            continue

        # Braces (with template literal ${...} depth stack)
        if ch == "{":
            if template_depths:
                template_depths[-1] += 1
            out.append("{")
            i += 1
            expr_allowed = True
            prev_dot = False
            last_control_kw = False
            continue

        if ch == "}":
            out.append("}")
            i += 1
            prev_dot = False
            last_control_kw = False
            if template_depths:
                if template_depths[-1] == 0:
                    template_depths.pop()
                    in_template = True
                else:
                    template_depths[-1] -= 1
                    expr_allowed = True
            else:
                expr_allowed = True
            continue

        # Parentheses (control-header parens allow regex after ')')
        if ch == "(":
            paren_stack.append(last_control_kw)
            out.append("(")
            i += 1
            expr_allowed = True
            prev_dot = False
            last_control_kw = False
            continue

        if ch == ")":
            was_ctrl = paren_stack.pop() if paren_stack else False
            out.append(")")
            i += 1
            expr_allowed = was_ctrl
            prev_dot = False
            last_control_kw = False
            continue

        if ch == "]":
            out.append("]")
            i += 1
            expr_allowed = False
            prev_dot = False
            last_control_kw = False
            continue

        # Spread operator '...' vs property access '.'
        if ch == ".":
            if src[i : i + 3] == "...":
                out.append("...")
                i += 3
                expr_allowed = True
                prev_dot = False
                last_control_kw = False
            else:
                out.append(".")
                i += 1
                expr_allowed = False
                prev_dot = True
                last_control_kw = False
            continue

        # ++ and -- preserve expr_allowed (e.g. x++ / 2 stays division)
        if (ch == "+" or ch == "-") and i + 1 < n and src[i + 1] == ch:
            out.append(src[i : i + 2])
            i += 2
            prev_dot = False
            last_control_kw = False
            continue

        out.append(ch)
        i += 1
        expr_allowed = ch in _JS_EXPR_PUNCT
        prev_dot = False
        last_control_kw = False

    return "".join(out)


class _StrictRendererHtmlAuditParser(HTMLParser):
    """HTMLParser auditor for strict CSP renderer HTML (overlay.html, settings.html): forbids <style> tags and any style attr."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.violations: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        if t == "style":
            self.violations.append("forbidden <style> tag")
        for k, v in attrs:
            ak = (k or "").lower().strip()
            if ak == "style":
                av = "" if v is None else str(v)
                self.violations.append(f"forbidden inline style attribute on <{t}> ({av[:40]!r})")


def audit_strict_renderer_html(html_text: str) -> list[str]:
    """Return list of CSP style violations (<style> tags or any quoted/unquoted style attributes) in renderer HTML."""
    parser = _StrictRendererHtmlAuditParser()
    parser.feed(html_text)
    parser.close()
    return parser.violations


def _parse_yaml_scalar(raw: str, *, context: str = "") -> Any:
    v = raw.strip()
    if not v:
        return ""
    if v.startswith('"'):
        if len(v) < 2 or not v.endswith('"'):
            raise AssertionError(f"Unterminated double-quoted YAML scalar ({context}): {raw!r}")
        try:
            parsed = json.loads(v)
        except json.JSONDecodeError as exc:
            raise AssertionError(f"Invalid double-quoted YAML scalar ({context}): {raw!r} ({exc})") from exc
        if not isinstance(parsed, str):
            raise AssertionError(f"Invalid double-quoted YAML scalar ({context}): {raw!r}")
        return parsed
    if v.startswith("'"):
        if len(v) < 2 or not v.endswith("'"):
            raise AssertionError(f"Unterminated single-quoted YAML scalar ({context}): {raw!r}")
        inner = v[1:-1]
        if "'" in inner.replace("''", ""):
            raise AssertionError(f"Malformed single-quoted YAML scalar ({context}): {raw!r}")
        return inner.replace("''", "'")
    if any(ch in v for ch in "[]{}"):
        raise AssertionError(f"Unclosed/invalid YAML collection character in plain scalar ({context}): {raw!r}")
    if re.search(r":(?:\s|$)", v):
        raise AssertionError(f"Invalid unquoted colon in YAML plain scalar ({context}): {raw!r}")
    if v.lower() in ("true", "false"):
        return v.lower() == "true"
    return v


def _split_yaml_inline_list(inner: str, *, context: str) -> list[str]:
    """Split a YAML flow sequence body [...] on commas outside single/double quotes, rejecting unbalanced brackets."""
    items: list[str] = []
    cur: list[str] = []
    quote: str | None = None
    i = 0
    n = len(inner)
    while i < n:
        ch = inner[i]
        if quote == '"':
            cur.append(ch)
            if ch == "\\" and i + 1 < n:
                cur.append(inner[i + 1])
                i += 2
                continue
            if ch == '"':
                quote = None
            i += 1
            continue
        if quote == "'":
            cur.append(ch)
            if ch == "'":
                if i + 1 < n and inner[i + 1] == "'":
                    cur.append("'")
                    i += 2
                    continue
                quote = None
            i += 1
            continue
        if ch in ('"', "'"):
            quote = ch
            cur.append(ch)
            i += 1
            continue
        if ch in "[]{}":
            raise AssertionError(
                f"Unexpected/unbalanced bracket {ch!r} in YAML inline list ({context}): {inner!r}"
            )
        if ch == ",":
            item_s = "".join(cur).strip()
            if not item_s:
                raise AssertionError(f"Empty element in YAML inline list ({context}): {inner!r}")
            items.append(item_s)
            cur = []
            i += 1
            continue
        cur.append(ch)
        i += 1

    if quote is not None:
        raise AssertionError(f"Unterminated {quote}-quoted scalar in YAML inline list ({context}): {inner!r}")
    tail = "".join(cur).strip()
    if tail:
        items.append(tail)
    elif items:
        raise AssertionError(f"Trailing comma with empty element in YAML inline list ({context}): {inner!r}")
    return items


def parse_yaml_frontmatter(markdown_text: str) -> tuple[dict[str, Any], str]:
    """Strictly parse minimal YAML frontmatter from SKILL.md, rejecting malformed syntax and empty frontmatter."""
    m = re.match(r"^---\r?\n(.*?)\r?\n---(?:\r?\n(.*))?$", markdown_text, flags=re.DOTALL)
    if not m:
        raise AssertionError("SKILL.md missing valid YAML frontmatter delimited by ---")
    fm_text, body = m.group(1), m.group(2) or ""
    meta: dict[str, Any] = {}
    current_key: str | None = None
    for raw_line in fm_text.splitlines():
        line = raw_line.rstrip()
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        list_m = re.match(r"^\s*-\s+(.*)$", line)
        if list_m:
            if current_key is None:
                raise AssertionError(f"Invalid YAML list item without parent key: {line!r}")
            item_val = _parse_yaml_scalar(list_m.group(1), context=f"list item of {current_key}")
            if not isinstance(meta.get(current_key), list):
                meta[current_key] = []
            meta[current_key].append(item_val)
            continue
        kv_m = re.match(r"^([A-Za-z_][A-Za-z0-9_-]*)\s*:(.*)$", line)
        if kv_m:
            k = kv_m.group(1)
            if k in meta:
                raise AssertionError(f"Duplicate YAML frontmatter key {k!r}")
            v = kv_m.group(2).strip()
            current_key = k
            if v == "":
                meta[k] = []
            elif v.startswith("["):
                if not v.endswith("]"):
                    raise AssertionError(f"Unclosed YAML inline list for '{k}': {v!r}")
                inner = v[1:-1].strip()
                if not inner:
                    meta[k] = []
                else:
                    parts = _split_yaml_inline_list(inner, context=f"inline list {k}")
                    meta[k] = [
                        _parse_yaml_scalar(part, context=f"inline list {k}")
                        for part in parts
                    ]
            elif v.startswith("{"):
                if not v.endswith("}"):
                    raise AssertionError(f"Unclosed YAML inline mapping for '{k}': {v!r}")
                try:
                    meta[k] = json.loads(v)
                except json.JSONDecodeError as exc:
                    raise AssertionError(f"Invalid YAML inline mapping for '{k}': {v!r}") from exc
            else:
                meta[k] = _parse_yaml_scalar(v, context=f"key {k}")
            continue
        raise AssertionError(f"Invalid YAML frontmatter syntax line: {line!r}")

    if not meta:
        raise AssertionError("SKILL.md YAML frontmatter is empty")
    return meta, body


def inspect_skill_dir(skill_dir: str | os.PathLike[str]) -> dict[str, Any]:
    """Verify skill.json and SKILL.md schema, ID safety, reserved-name defense, and cross-file consistency."""
    d = Path(skill_dir)
    if not d.is_dir():
        raise AssertionError(f"Skill directory does not exist: {d}")
    json_path = d / "skill.json"
    md_path = d / "SKILL.md"
    if not json_path.is_file():
        raise AssertionError(f"Missing skill.json in {d}")
    if not md_path.is_file():
        raise AssertionError(f"Missing SKILL.md in {d}")

    skill_json = json.loads(json_path.read_text(encoding="utf-8"))
    if not isinstance(skill_json, dict):
        raise AssertionError(f"skill.json must be a JSON object: {json_path}")

    skill_id = skill_json.get("id")
    if not isinstance(skill_id, str) or not SKILL_ID_RE.fullmatch(skill_id):
        raise AssertionError(f"Invalid skill.json id {skill_id!r} in {json_path}")
    if WINDOWS_RESERVED_RE.fullmatch(skill_id):
        raise AssertionError(f"Forbidden Windows reserved skill id {skill_id!r} in {json_path}")

    for req_str_key in ("name", "description"):
        val = skill_json.get(req_str_key)
        if not isinstance(val, str) or not val.strip():
            raise AssertionError(f"skill.json missing non-empty '{req_str_key}' in {json_path}")

    triggers = skill_json.get("triggers")
    if not isinstance(triggers, list) or len(triggers) == 0 or not all(isinstance(t, str) and t.strip() for t in triggers):
        raise AssertionError(f"skill.json missing non-empty string list 'triggers' in {json_path}")

    md_text = md_path.read_text(encoding="utf-8")
    fm_meta, body = parse_yaml_frontmatter(md_text)

    has_fm_name = "name" in fm_meta
    has_fm_id = "id" in fm_meta
    if not has_fm_name and not has_fm_id:
        raise AssertionError(f"SKILL.md frontmatter missing 'name'/'id' in {md_path}")
    if skill_id != d.name:
        raise AssertionError(f"Skill ID mismatch: skill.json={skill_id!r}, dir={d.name!r}")
    if has_fm_name:
        fm_name = fm_meta["name"]
        if not isinstance(fm_name, str) or not fm_name.strip():
            raise AssertionError(f"SKILL.md frontmatter 'name' must be non-empty string in {md_path}: {fm_name!r}")
        if fm_name != skill_id:
            raise AssertionError(
                f"Skill ID mismatch: skill.json={skill_id!r}, dir={d.name!r}, SKILL.md name={fm_name!r}"
            )
    if has_fm_id:
        fm_id_val = fm_meta["id"]
        if not isinstance(fm_id_val, str) or not fm_id_val.strip():
            raise AssertionError(f"SKILL.md frontmatter 'id' must be non-empty string in {md_path}: {fm_id_val!r}")
        if fm_id_val != skill_id:
            raise AssertionError(
                f"Skill ID mismatch: skill.json={skill_id!r}, dir={d.name!r}, SKILL.md id={fm_id_val!r}"
            )

    fm_desc = fm_meta.get("description")
    if not isinstance(fm_desc, str) or not fm_desc.strip():
        raise AssertionError(f"SKILL.md frontmatter missing non-empty 'description' in {md_path}")
    if not body.strip():
        raise AssertionError(f"SKILL.md markdown body is empty in {md_path}")

    return {
        "dir": str(d),
        "skill_json": skill_json,
        "frontmatter": fm_meta,
        "body": body,
        "raw_md": md_text,
    }


def _scan_mp4_top_boxes(path: Path) -> list[tuple[str, int, int]]:
    """Parse top-level ISO BMFF / MP4 atoms returning [(type, offset, size), ...]."""
    boxes: list[tuple[str, int, int]] = []
    file_size = path.stat().st_size
    with open(path, "rb") as f:
        offset = 0
        while offset + 8 <= file_size:
            f.seek(offset)
            hdr = f.read(8)
            if len(hdr) < 8:
                break
            size, btype_bytes = struct.unpack(">I4s", hdr)
            btype = btype_bytes.decode("latin-1", errors="replace")
            if size == 1:
                ext = f.read(8)
                if len(ext) < 8:
                    break
                size = struct.unpack(">Q", ext)[0]
            elif size == 0:
                size = file_size - offset
            if size < 8:
                break
            boxes.append((btype, offset, size))
            offset += size
    return boxes


def _iter_mp4_child_boxes(data: bytes, start: int, end: int) -> list[tuple[str, int, int]]:
    """Iterate MP4 child boxes inside [start, end), returning (box_type, payload_start, box_end)."""
    out: list[tuple[str, int, int]] = []
    pos = start
    while pos + 8 <= end:
        size, btype_bytes = struct.unpack(">I4s", data[pos : pos + 8])
        hdr = 8
        if size == 1:
            if pos + 16 > end:
                break
            size = struct.unpack(">Q", data[pos + 8 : pos + 16])[0]
            hdr = 16
        elif size == 0:
            size = end - pos
        if size < hdr or pos + size > end:
            break
        btype = btype_bytes.decode("latin-1", errors="replace")
        out.append((btype, pos + hdr, pos + size))
        pos += size
    return out


def _mp4_video_sample_count(path: Path, moov_offset: int | None, moov_size: int | None) -> int:
    """Read exact video frame count from the MP4 moov -> trak (vide) -> mdia -> minf -> stbl -> stsz box."""
    if moov_offset is None or not moov_size or moov_size < 16 or moov_size > 64 * 1024 * 1024:
        return 0
    with open(path, "rb") as f:
        f.seek(moov_offset)
        moov = f.read(moov_size)
    if len(moov) < 16:
        return 0
    hdr = 16 if struct.unpack(">I", moov[:4])[0] == 1 else 8
    for bt, p0, p1 in _iter_mp4_child_boxes(moov, hdr, len(moov)):
        if bt != "trak":
            continue
        for mbt, mp0, mp1 in _iter_mp4_child_boxes(moov, p0, p1):
            if mbt != "mdia":
                continue
            is_video = False
            stsz_count = 0
            for cbt, cp0, cp1 in _iter_mp4_child_boxes(moov, mp0, mp1):
                if cbt == "hdlr" and cp1 - cp0 >= 12:
                    handler_type = moov[cp0 + 8 : cp0 + 12]
                    if handler_type == b"vide":
                        is_video = True
                elif cbt == "minf":
                    for sbt, sp0, sp1 in _iter_mp4_child_boxes(moov, cp0, cp1):
                        if sbt != "stbl":
                            continue
                        for tbt, tp0, tp1 in _iter_mp4_child_boxes(moov, sp0, sp1):
                            if tbt == "stsz" and tp1 - tp0 >= 12:
                                # FullBox: 4 bytes version+flags, 4 bytes sample_size, 4 bytes sample_count
                                stsz_count = struct.unpack(">I", moov[tp0 + 8 : tp0 + 12])[0]
            if is_video and stsz_count > 0:
                return stsz_count
    return 0


def _probe_mp4_via_ffmpeg(p: Path, boxes: list[tuple[str, int, int]]) -> dict[str, Any]:
    """Fallback MP4 inspector using ffmpeg (-i) + exact MP4 stsz box parsing when ffprobe is unavailable."""
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        try:
            import imageio_ffmpeg  # type: ignore

            ffmpeg_bin = imageio_ffmpeg.get_ffmpeg_exe()
        except Exception as exc:
            raise AssertionError(f"Neither ffprobe nor ffmpeg/imageio_ffmpeg is available to inspect {p}: {exc}") from exc

    proc = subprocess.run(
        [ffmpeg_bin, "-hide_banner", "-i", str(p)],
        capture_output=True,
        text=True,
        timeout=20,
        check=False,
    )
    stderr = proc.stderr or ""
    if "Input #0," not in stderr:
        raise AssertionError(f"ffmpeg probe failed on {p}: {stderr.strip()}")

    duration = 0.0
    bit_rate = 0
    m_dur = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", stderr)
    if m_dur:
        duration = int(m_dur.group(1)) * 3600 + int(m_dur.group(2)) * 60 + float(m_dur.group(3))
    m_br = re.search(r"bitrate:\s*(\d+)\s*kb/s", stderr)
    if m_br:
        bit_rate = int(m_br.group(1)) * 1000

    video_stream: dict[str, Any] = {}
    audio_stream: dict[str, Any] = {}
    stream_count = 0

    for line in stderr.splitlines():
        if "Stream #" not in line:
            continue
        stream_count += 1
        if "Video:" in line and not video_stream:
            after = line.split("Video:", 1)[1].strip()
            m_codec = re.match(r"([A-Za-z0-9_]+)(?:\s*\(([^()]+)\))?", after)
            codec_name = m_codec.group(1).lower() if m_codec else None
            profile = m_codec.group(2).strip() if m_codec and m_codec.group(2) else None
            m_pix = re.search(r",\s*(yuv[0-9a-zA-Z_]+|rgb[0-9a-zA-Z_]+|bgr[0-9a-zA-Z_]+|nv12|gray)(?:\([^)]*\))?(?:,|\s|$)", after)
            pix_fmt = m_pix.group(1) if m_pix else None
            m_dim = re.search(r",\s*(\d{2,5})x(\d{2,5})(?:\s*\[|,|\s|$)", after)
            width = int(m_dim.group(1)) if m_dim else None
            height = int(m_dim.group(2)) if m_dim else None
            m_fps = re.search(r",\s*(\d+(?:\.\d+)?)\s*fps\b", after)
            r_frame_rate = None
            if m_fps:
                fps_val = float(m_fps.group(1))
                frac = Fraction(fps_val).limit_denominator(1001)
                r_frame_rate = f"{frac.numerator}/{frac.denominator}"
            video_stream = {
                "codec_name": codec_name,
                "profile": profile,
                "width": width,
                "height": height,
                "pix_fmt": pix_fmt,
                "r_frame_rate": r_frame_rate,
                "avg_frame_rate": r_frame_rate,
            }
        elif "Audio:" in line and not audio_stream:
            after = line.split("Audio:", 1)[1].strip()
            m_codec = re.match(r"([A-Za-z0-9_]+)", after)
            codec_name = m_codec.group(1).lower() if m_codec else None
            m_sr = re.search(r",\s*(\d+)\s*Hz\b", after)
            sample_rate = int(m_sr.group(1)) if m_sr else 0
            m_layout = re.search(r",\s*\d+\s*Hz,\s*([^,]+)", after)
            layout = m_layout.group(1).strip() if m_layout else None
            channels = 0
            if layout:
                low = layout.lower()
                if "mono" in low:
                    channels = 1
                elif "stereo" in low:
                    channels = 2
                elif "5.1" in low:
                    channels = 6
                elif "7.1" in low:
                    channels = 8
                else:
                    m_ch = re.search(r"(\d+)\s*channels?", low)
                    if m_ch:
                        channels = int(m_ch.group(1))
            audio_stream = {
                "codec_name": codec_name,
                "sample_rate": sample_rate,
                "channels": channels,
                "channel_layout": layout,
            }

    moov_box = next(((off, sz) for bt, off, sz in boxes if bt == "moov"), (None, None))
    moov_offset, moov_size = moov_box
    mdat_offset = next((off for bt, off, _sz in boxes if bt == "mdat"), None)
    faststart = moov_offset is not None and mdat_offset is not None and moov_offset < mdat_offset
    nb_frames = _mp4_video_sample_count(p, moov_offset, moov_size)

    return {
        "path": str(p),
        "size": p.stat().st_size,
        "duration": duration,
        "bit_rate": bit_rate,
        "nb_streams": stream_count,
        "video": {
            "codec_name": video_stream.get("codec_name"),
            "profile": video_stream.get("profile"),
            "width": video_stream.get("width"),
            "height": video_stream.get("height"),
            "pix_fmt": video_stream.get("pix_fmt"),
            "r_frame_rate": video_stream.get("r_frame_rate"),
            "avg_frame_rate": video_stream.get("avg_frame_rate"),
            "nb_frames": nb_frames,
        },
        "audio": {
            "codec_name": audio_stream.get("codec_name"),
            "sample_rate": int(audio_stream.get("sample_rate") or 0),
            "channels": int(audio_stream.get("channels") or 0),
            "channel_layout": audio_stream.get("channel_layout"),
        },
        "boxes": [(bt, off) for bt, off, _ in boxes],
        "moov_offset": moov_offset,
        "mdat_offset": mdat_offset,
        "faststart": faststart,
    }


def inspect_mp4_ffprobe(path: str | os.PathLike[str]) -> dict[str, Any]:
    """Inspect MP4 stream specs via ffprobe (or ffmpeg + MP4 stsz fallback) and check moov-before-mdat (+faststart)."""
    p = Path(path)
    if not p.is_file():
        raise AssertionError(f"MP4 file does not exist: {p}")

    boxes = _scan_mp4_top_boxes(p)
    ffprobe_bin = shutil.which("ffprobe")
    if not ffprobe_bin:
        return _probe_mp4_via_ffmpeg(p, boxes)

    proc = subprocess.run(
        [
            ffprobe_bin,
            "-v",
            "error",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            str(p),
        ],
        capture_output=True,
        text=True,
        timeout=20,
        check=False,
    )
    if proc.returncode != 0:
        raise AssertionError(f"ffprobe failed on {p}: {proc.stderr.strip()}")

    data = json.loads(proc.stdout)
    streams = data.get("streams", [])
    fmt = data.get("format", {})

    video = next((s for s in streams if s.get("codec_type") == "video"), None)
    audio = next((s for s in streams if s.get("codec_type") == "audio"), None)

    moov_offset = next((off for bt, off, _sz in boxes if bt == "moov"), None)
    mdat_offset = next((off for bt, off, _sz in boxes if bt == "mdat"), None)
    faststart = (
        moov_offset is not None
        and mdat_offset is not None
        and moov_offset < mdat_offset
    )

    duration = float(fmt.get("duration") or (video or {}).get("duration") or 0.0)
    nb_frames = 0
    if video and video.get("nb_frames") and str(video["nb_frames"]).isdigit():
        nb_frames = int(video["nb_frames"])

    return {
        "path": str(p),
        "size": p.stat().st_size,
        "duration": duration,
        "bit_rate": int(fmt.get("bit_rate") or 0),
        "nb_streams": len(streams),
        "video": {
            "codec_name": (video or {}).get("codec_name"),
            "profile": (video or {}).get("profile"),
            "width": (video or {}).get("width"),
            "height": (video or {}).get("height"),
            "pix_fmt": (video or {}).get("pix_fmt"),
            "r_frame_rate": (video or {}).get("r_frame_rate"),
            "avg_frame_rate": (video or {}).get("avg_frame_rate"),
            "nb_frames": nb_frames,
        },
        "audio": {
            "codec_name": (audio or {}).get("codec_name"),
            "sample_rate": int((audio or {}).get("sample_rate") or 0),
            "channels": int((audio or {}).get("channels") or 0),
            "channel_layout": (audio or {}).get("channel_layout"),
        },
        "boxes": [(bt, off) for bt, off, _ in boxes],
        "moov_offset": moov_offset,
        "mdat_offset": mdat_offset,
        "faststart": faststart,
    }
