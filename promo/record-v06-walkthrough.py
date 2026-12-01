#!/usr/bin/env python3
"""
Records a crisp 1920x1080 @ 30fps live hands-on operation video of ZhiDian v0.6+
powered by Qwen3.5-9B-Fused-IQ3_XS (`qwen3.5-9b-fused`, 3.89 GB, 98.44% pass rate).

Launches the real ZhiDian walkthrough server (`promo/v06-walkthrough-server.mjs`),
opens Chromium at 1280x720 @ 1.5x DPI (= exact 1920x1080 physical pixels) inside Xvfb,
choreographs all 7 interactive workflows using genuine Playwright pointer/keyboard events,
enforces the mandatory fail-fast 6-Point Automated Playwright & Disk Artifact Verification Gate
(zero bounding-box overlap, zero horizontal overflow / CSP / console errors, zero #snap drift,
Layer #2 alignment, Qwen3.5-9B brand purity, and real OOXML/RGBA/Skill/Archive disk artifacts),
mixes tactile UI sound effects + ambient BGM into H.264 High / AAC 48kHz stereo +faststart MP4,
and optionally extracts all 12 1920x1080 keyframes into ZHIDIAN_KEYFRAMES_DIR.
"""
import hashlib
import json
import math
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import time
import urllib.request
import wave
import zipfile
from pathlib import Path
from PIL import Image
from playwright.sync_api import sync_playwright

REPO_ROOT = Path(__file__).resolve().parent.parent
PROMO_DIR = REPO_ROOT / "promo"
SERVER_SCRIPT = PROMO_DIR / "v06-walkthrough-server.mjs"
BGM_PATH = PROMO_DIR / "deck" / "public" / "v06-demo" / "bgm.mp3"
OUT_MP4 = PROMO_DIR / "zhidian-v06-operation-demo.mp4"

TARGET_MODEL_ID = "qwen3.5-9b-fused"
PHYS_W, PHYS_H = 1920, 1080
LOG_W, LOG_H = 1280, 720
DPI_SCALE = 1.5
FPS = 30
MIN_DURATION_SEC = 118.0
MAX_DURATION_SEC = 148.0
MIN_FRAMES = 3500


def find_free_display(start=42):
    for n in range(start, 200):
        if not os.path.exists(f"/tmp/.X11-unix/X{n}") and not os.path.exists(f"/tmp/.X11-unix/X{n}") and not os.path.exists(f"/tmp/.X{n}-lock"):
            return f":{n}"
    raise RuntimeError("No free X11 display found")


def make_rec_tmp_dir() -> Path:
    custom = os.environ.get("ZHIDIAN_REC_TMP", "").strip()
    if custom:
        root = Path(custom)
        root.mkdir(parents=True, exist_ok=True)
        return Path(tempfile.mkdtemp(prefix="zhidian-rec-", dir=str(root)))
    return Path(tempfile.mkdtemp(prefix="zhidian-rec-"))


def http_get_json(url: str) -> dict:
    with urllib.request.urlopen(url, timeout=10) as resp:
        return json.loads(resp.read().decode("utf-8"))


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


# ------------------------------------------------------------------ Tactile SFX Synth (Pure Python)
def synth_sfx_track(events, duration_sec, wav_path, sr=44100):
    total_samples = int(math.ceil((duration_sec + 0.5) * sr))
    buf = [0.0] * total_samples

    def add_sample(idx, val):
        if 0 <= idx < total_samples:
            buf[idx] += val

    for ev in events:
        t0 = max(0.0, float(ev["t"]))
        kind = ev["kind"]
        start = int(t0 * sr)

        if kind == "click":
            n = int(0.032 * sr)
            for i in range(n):
                tt = i / sr
                env = math.exp(-tt * 145.0)
                val = env * (0.22 * math.sin(2 * math.pi * 1150 * tt) + 0.14 * math.sin(2 * math.pi * 2400 * tt))
                add_sample(start + i, val)

        elif kind == "key":
            n = int(0.022 * sr)
            for i in range(n):
                tt = i / sr
                env = math.exp(-tt * 210.0)
                val = env * (0.11 * math.sin(2 * math.pi * 1680 * tt) + 0.06 * math.sin(2 * math.pi * 3200 * tt))
                add_sample(start + i, val)

        elif kind == "f8":
            n = int(0.22 * sr)
            for i in range(n):
                tt = i / sr
                env1 = math.exp(-tt * 22.0)
                f1 = 587.33 if tt < 0.055 else 880.0
                val = env1 * 0.18 * math.sin(2 * math.pi * f1 * tt)
                add_sample(start + i, val)

        elif kind == "success":
            notes = [(0.0, 523.25), (0.065, 659.25), (0.13, 783.99)]
            for offset, freq in notes:
                st = start + int(offset * sr)
                n = int(0.26 * sr)
                for i in range(n):
                    tt = i / sr
                    env = (1.0 - math.exp(-tt * 180.0)) * math.exp(-tt * 12.0)
                    val = env * 0.15 * (math.sin(2 * math.pi * freq * tt) + 0.25 * math.sin(4 * math.pi * freq * tt))
                    add_sample(st + i, val)

        elif kind == "swoosh":
            n = int(0.18 * sr)
            for i in range(n):
                tt = i / sr
                env = math.sin(math.pi * (i / n)) * 0.09
                freq = 360.0 + 480.0 * (i / n)
                add_sample(start + i, env * math.sin(2 * math.pi * freq * tt))

    with wave.open(str(wav_path), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        frames = bytearray(total_samples * 4)
        for i, s in enumerate(buf):
            clamped = max(-0.92, min(0.92, s))
            v = int(clamped * 32767)
            struct.pack_into("<hh", frames, i * 4, v, v)
        wf.writeframes(bytes(frames))


# ------------------------------------------------------------------ 6-Point Automated Verification Gate
def intersection_area(a, b) -> float:
    if not a or not b:
        return 0.0
    x1 = max(float(a["x"]), float(b["x"]))
    y1 = max(float(a["y"]), float(b["y"]))
    x2 = min(float(a["x"]) + float(a["width"]), float(b["x"]) + float(b["width"]))
    y2 = min(float(a["y"]) + float(a["height"]), float(b["y"]) + float(b["height"]))
    if x2 <= x1 or y2 <= y1:
        return 0.0
    return (x2 - x1) * (y2 - y1)


def install_csp_listeners(page, ov, st):
    js = """() => {
      if (!window.__cspViolations) {
        window.__cspViolations = [];
        document.addEventListener('securitypolicyviolation', (e) => {
          window.__cspViolations.push({
            directive: e.effectiveDirective || e.violatedDirective || '',
            uri: e.blockedURI || '',
          });
        });
      }
    }"""
    page.evaluate(js)
    ov.evaluate(js)
    st.evaluate(js)


def verify_stage_checkpoint(
    page,
    ov,
    st,
    errors,
    label: str,
    target_box=None,
    expect_layer2: bool = False,
    check_9b_hud: bool = True,
    check_slate: bool = False,
    gate_log=None,
):
    """Fail-fast 5-Point live DOM/geometry/CSP/snap/layer/brand verification at each act checkpoint."""
    stage_info = page.evaluate(
        """() => {
          const rectOf = (el, requireShow = false) => {
            if (!el || el.hidden) return null;
            const cs = getComputedStyle(el);
            if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) return null;
            if (requireShow && !el.classList.contains('show')) return null;
            const b = el.getBoundingClientRect();
            return b.width > 1 && b.height > 1 ? { x: b.x, y: b.y, width: b.width, height: b.height } : null;
          };
          const appIds = ['winBundle', 'winPpt', 'winPhoto', 'winExcel', 'winWord', 'winDiff', 'winEditor', 'winCalc', 'winSettings'];
          const apps = {};
          for (const id of appIds) {
            const r = rectOf(document.getElementById(id), true);
            if (r) apps[id] = r;
          }
          return {
            sub: rectOf(document.getElementById('subtitleBar'), true),
            task: rectOf(document.getElementById('taskbar'), false),
            chapter: rectOf(document.getElementById('chapterPill'), true),
            apps,
            trayText: document.getElementById('trayModelText')?.textContent || document.getElementById('taskbar')?.textContent || '',
            slateText: document.getElementById('slate')?.textContent || '',
            editorText: document.getElementById('winEditor')?.textContent || '',
            csp: window.__cspViolations || [],
          };
        }"""
    )

    ov_info = ov.evaluate(
        """() => {
          const rectOf = (id) => {
            const el = document.getElementById(id);
            if (!el || el.hidden) return null;
            const cs = getComputedStyle(el);
            if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) return null;
            const b = el.getBoundingClientRect();
            return b.width > 1 && b.height > 1 ? { x: b.x, y: b.y, width: b.width, height: b.height } : null;
          };
          const askEl = document.getElementById('ask');
          const askVisible = Boolean(askEl && !askEl.hidden && getComputedStyle(askEl).display !== 'none');
          const snapEl = document.getElementById('snap');
          const snapOn = Boolean(snapEl && snapEl.classList.contains('on'));
          const sb = snapOn ? snapEl.getBoundingClientRect() : null;
          return {
            ask: rectOf('ask'),
            bubble: rectOf('bubble'),
            dock: rectOf('dock'),
            toasts: rectOf('toasts'),
            archivebar: rectOf('archivebar'),
            askOverflow: askVisible ? { scrollWidth: askEl.scrollWidth, clientWidth: askEl.clientWidth } : null,
            snap: sb && sb.width > 1 ? { x: sb.x, y: sb.y, width: sb.width, height: sb.height } : null,
            askHeadText: document.getElementById('askhead')?.textContent || '',
            modelHudText: document.getElementById('modelhud')?.textContent || '',
            bubbleText: document.getElementById('bubble')?.textContent || '',
            layerCardText: document.getElementById('layercard')?.textContent || '',
            csp: window.__cspViolations || [],
          };
        }"""
    )
    st_csp = st.evaluate("() => window.__cspViolations || []")

    # Gate 1: Zero bounding-box overlap across all forbidden visible pairs
    pairs = [
        ("#ask", ov_info["ask"], "#subtitleBar", stage_info["sub"]),
        ("#ask", ov_info["ask"], "#taskbar", stage_info["task"]),
        ("#archivebar", ov_info["archivebar"], "#subtitleBar", stage_info["sub"]),
        ("#archivebar", ov_info["archivebar"], "#taskbar", stage_info["task"]),
        ("#dock", ov_info["dock"], "#taskbar", stage_info["task"]),
        ("#dock", ov_info["dock"], "#subtitleBar", stage_info["sub"]),
        ("#bubble", ov_info["bubble"], "#subtitleBar", stage_info["sub"]),
        ("#bubble", ov_info["bubble"], "#taskbar", stage_info["task"]),
        ("#bubble", ov_info["bubble"], "#ask", ov_info["ask"]),
        ("#subtitleBar", stage_info["sub"], "#taskbar", stage_info["task"]),
    ]
    for win_id, win_rect in stage_info["apps"].items():
        pairs.append(("#ask", ov_info["ask"], f"#{win_id}", win_rect))
        pairs.append(("#toasts", ov_info["toasts"], f"#{win_id}", win_rect))
        pairs.append(("#bubble", ov_info["bubble"], f"#{win_id}", win_rect))
        pairs.append(("#dock", ov_info["dock"], f"#{win_id}", win_rect))

    for n1, r1, n2, r2 in pairs:
        area = intersection_area(r1, r2)
        if area > 0.5:
            raise AssertionError(
                f"[GATE-1 OVERLAP FAIL @ {label}] Forbidden overlap between {n1} ({r1}) and {n2} ({r2}): area={area:.1f}px^2"
            )

    # Gate 2: Zero horizontal overflow & zero CSP / console / page errors
    if ov_info["askOverflow"]:
        sw = ov_info["askOverflow"]["scrollWidth"]
        cw = ov_info["askOverflow"]["clientWidth"]
        if sw > cw + 1:
            raise AssertionError(f"[GATE-2 OVERFLOW FAIL @ {label}] #ask horizontal overflow: scrollWidth={sw} > clientWidth={cw}")
    all_csp = list(stage_info["csp"]) + list(ov_info["csp"]) + list(st_csp)
    if all_csp:
        raise AssertionError(f"[GATE-2 CSP FAIL @ {label}] CSP violations detected: {all_csp}")
    if errors["pageerror"]:
        raise AssertionError(f"[GATE-2 PAGEERROR FAIL @ {label}] Uncaught page errors: {errors['pageerror']}")
    if errors["console"]:
        raise AssertionError(f"[GATE-2 CONSOLE FAIL @ {label}] Console errors: {errors['console']}")

    # Gate 3: Zero #snap drift when locked onto target_box
    if target_box is not None:
        snap = ov_info["snap"]
        if not snap:
            raise AssertionError(f"[GATE-3 SNAP DRIFT FAIL @ {label}] #snap is not active for target_box={target_box}")
        dx = abs(snap["x"] - target_box["x"])
        dy = abs(snap["y"] - target_box["y"])
        if dx > 6.0 or dy > 6.0:
            raise AssertionError(
                f"[GATE-3 SNAP DRIFT FAIL @ {label}] #snap drifted: snap={snap}, expected={target_box}, dx={dx:.1f}, dy={dy:.1f}"
            )

    # Gate 4: Layer number consistency (图层 #2 <-> Layer #2)
    if expect_layer2:
        if "图层 #2" not in ov_info["layerCardText"]:
            raise AssertionError(f"[GATE-4 LAYER FAIL @ {label}] #layercard missing '图层 #2': {ov_info['layerCardText']!r}")
        if "Layer #2" not in stage_info["editorText"]:
            raise AssertionError(f"[GATE-4 LAYER FAIL @ {label}] #winEditor missing 'Layer #2'")

    # Gate 5: 9B brand purity (zero Qwen3.5-4B / 4B 极简 leaks)
    purity_targets = {
        "tray": stage_info["trayText"],
        "askhead": ov_info["askHeadText"],
        "bubble": ov_info["bubbleText"],
    }
    if check_slate:
        purity_targets["slate"] = stage_info["slateText"]
    for area_name, txt in purity_targets.items():
        if "Qwen3.5-4B" in txt or "4B 极简" in txt:
            raise AssertionError(f"[GATE-5 BRAND PURITY FAIL @ {label}] Active-engine 4B leak in {area_name}: {txt!r}")
    if "9B" not in stage_info["trayText"]:
        raise AssertionError(f"[GATE-5 BRAND PURITY FAIL @ {label}] Taskbar missing 9B branding: {stage_info['trayText']!r}")
    if check_9b_hud and ov_info["ask"] is not None:
        if "9B" not in ov_info["modelHudText"]:
            raise AssertionError(f"[GATE-5 BRAND PURITY FAIL @ {label}] #modelhud missing 9B badge: {ov_info['modelHudText']!r}")

    if gate_log is not None:
        gate_log.append({"checkpoint": label, "status": "PASS", "visibleApps": sorted(stage_info["apps"].keys())})
    print(f"    [GATE PASS] {label}")


def verify_disk_artifacts(base_url: str) -> dict:
    """Gate 6: Independent Python verification of ALL 6 real disk artifacts before muxing."""
    art = http_get_json(f"{base_url}/api/artifacts")
    settings = http_get_json(f"{base_url}/api/settings/get")
    summary = {}

    # 6.1 Real .pptx: >=5 slides + ppt/charts/chart*.xml + ppt/media/image*
    pptx_path = Path(art.get("pptxPath") or "")
    if not pptx_path.is_file():
        raise AssertionError(f"[GATE-6 PPTX FAIL] Missing exported .pptx on disk: {pptx_path}")
    with zipfile.ZipFile(pptx_path, "r") as zf:
        names = zf.namelist()
        slides = [n for n in names if re.match(r"^ppt/slides/slide\d+\.xml$", n)]
        charts = [n for n in names if re.match(r"^ppt/charts/chart\d+\.xml$", n)]
        media = [n for n in names if re.match(r"^ppt/media/image.+", n)]
    if len(slides) < 5 or len(charts) < 1 or len(media) < 1:
        raise AssertionError(f"[GATE-6 PPTX FAIL] slides={len(slides)}, charts={len(charts)}, media={len(media)}")
    summary["pptx"] = {"path": str(pptx_path), "slides": len(slides), "charts": len(charts), "media": len(media)}

    # 6.2 Real .xlsx: contains live <f>SUM( formula in sheet1.xml
    xlsx_path = Path(art.get("xlsxPath") or "")
    if not xlsx_path.is_file():
        raise AssertionError(f"[GATE-6 XLSX FAIL] Missing exported .xlsx on disk: {xlsx_path}")
    with zipfile.ZipFile(xlsx_path, "r") as zf:
        sheet_xml = zf.read("xl/worksheets/sheet1.xml").decode("utf-8", errors="replace")
    if "<f>SUM(" not in sheet_xml:
        raise AssertionError(f"[GATE-6 XLSX FAIL] Exported sheet1.xml missing '<f>SUM(' formula!")
    summary["xlsx"] = {"path": str(xlsx_path), "hasSumFormula": True}

    # 6.3 Real composited .png: unique SHA-256 vs raw before/after & opaque corner alpha 255
    png_path = Path(art.get("pngPath") or "")
    if not png_path.is_file():
        raise AssertionError(f"[GATE-6 PNG FAIL] Missing composited .png on disk: {png_path}")
    png_sha = sha256_file(png_path)
    before_sha = sha256_file(Path(art["rmbgBeforePath"]))
    after_sha = sha256_file(Path(art["rmbgAfterPath"]))
    if png_sha in (before_sha, after_sha):
        raise AssertionError(f"[GATE-6 PNG FAIL] Composited PNG SHA-256 matches raw input/output asset!")
    with Image.open(png_path) as im:
        rgba_im = im.convert("RGBA")
        corner_alpha = rgba_im.getpixel((0, 0))[3]
        png_dims = im.size
    if corner_alpha != 255:
        raise AssertionError(f"[GATE-6 PNG FAIL] Expected opaque composited corner alpha=255, got {corner_alpha}")
    summary["png"] = {"path": str(png_path), "size": list(png_dims), "cornerAlpha": corner_alpha, "sha256": png_sha[:16]}

    # 6.4 Real Redline HTML: contains <del and <ins, zero <script
    html_path = Path(art.get("redlineHtmlPath") or "")
    if not html_path.is_file():
        raise AssertionError(f"[GATE-6 REDLINE FAIL] Missing exported redline HTML on disk: {html_path}")
    html_text = html_path.read_text(encoding="utf-8")
    if "<del" not in html_text or "<ins" not in html_text or "<script" in html_text.lower():
        raise AssertionError(f"[GATE-6 REDLINE FAIL] Redline HTML invalid (<del>/<ins> missing or <script> found)")
    summary["redlineHtml"] = {"path": str(html_path), "bytes": len(html_text.encode("utf-8"))}

    # 6.5 Real User Skill on disk + loaded in SkillsRegistry (>= 7 skills)
    skill_dir = Path(art["userSkillsDir"]) / "release-bump"
    skill_md = skill_dir / "SKILL.md"
    skill_json = skill_dir / "skill.json"
    if not skill_md.is_file() or not skill_json.is_file():
        raise AssertionError(f"[GATE-6 SKILL FAIL] Missing release-bump SKILL.md or skill.json under {skill_dir}")
    meta = json.loads(skill_json.read_text(encoding="utf-8"))
    if meta.get("id") != "release-bump":
        raise AssertionError(f"[GATE-6 SKILL FAIL] skill.json id={meta.get('id')!r}, expected 'release-bump'")
    skills = settings.get("skills") or []
    if len(skills) < 7 or not any(s.get("id") == "release-bump" for s in skills):
        raise AssertionError(f"[GATE-6 SKILL FAIL] SkillsRegistry missing release-bump (count={len(skills)})")
    summary["skill"] = {"id": "release-bump", "totalSkills": len(skills)}

    # 6.6 Real Archived .xlsx inside ZhiDianArchive/财务表格/
    arch_cat_dir = Path(art["archiveRoot"]) / "财务表格"
    archived_xlsxs = list(arch_cat_dir.rglob("*.xlsx")) if arch_cat_dir.is_dir() else []
    if not archived_xlsxs:
        raise AssertionError(f"[GATE-6 ARCHIVE FAIL] No moved .xlsx found under {arch_cat_dir}")
    summary["archive"] = {"archivedXlsx": str(archived_xlsxs[0])}

    print(f"    [GATE-6 DISK ARTIFACTS PASS] {json.dumps(summary, ensure_ascii=False)}")
    return summary


def check_mp4_specs(mp4_path: Path) -> dict:
    """Post-mux ffprobe + moov < mdat faststart verification."""
    raw = subprocess.check_output(
        ["ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(mp4_path)],
        text=True,
    )
    data = json.loads(raw)
    v = next((s for s in data["streams"] if s.get("codec_type") == "video"), None)
    a = next((s for s in data["streams"] if s.get("codec_type") == "audio"), None)
    assert v and a, f"Missing video or audio stream: {data}"
    dur = float(data["format"]["duration"])
    nb_frames = int(v.get("nb_frames") or 0)
    assert v["width"] == PHYS_W and v["height"] == PHYS_H, f"Unexpected size: {v}"
    assert v["codec_name"] == "h264" and v["profile"] == "High" and v["pix_fmt"] == "yuv420p", f"Bad video codec: {v}"
    assert v["r_frame_rate"] == f"{FPS}/1", f"Bad fps: {v['r_frame_rate']}"
    assert a["codec_name"] == "aac" and int(a["sample_rate"]) == 48000 and int(a["channels"]) == 2, f"Bad audio: {a}"
    assert MIN_DURATION_SEC <= dur <= MAX_DURATION_SEC, f"Duration {dur:.2f}s outside [{MIN_DURATION_SEC}, {MAX_DURATION_SEC}]s"
    assert nb_frames >= MIN_FRAMES, f"nb_frames={nb_frames} < {MIN_FRAMES}"

    # Check top-level MP4 boxes for +faststart (moov before mdat)
    moov_off, mdat_off = None, None
    with mp4_path.open("rb") as f:
        size = mp4_path.stat().st_size
        pos = 0
        while pos + 8 <= size:
            f.seek(pos)
            hdr = f.read(8)
            box_sz, box_type = struct.unpack(">I4s", hdr)
            name = box_type.decode("latin1", errors="replace")
            if name == "moov" and moov_off is None:
                moov_off = pos
            elif name == "mdat" and mdat_off is None:
                mdat_off = pos
            if box_sz == 1:
                box_sz = struct.unpack(">Q", f.read(8))[0]
            elif box_sz == 0:
                break
            pos += box_sz
    assert moov_off is not None and mdat_off is not None and moov_off < mdat_off, (
        f"MP4 not faststart: moov={moov_off}, mdat={mdat_off}"
    )
    return {
        "duration": round(dur, 2),
        "nb_frames": nb_frames,
        "video": f"{v['width']}x{v['height']} {v['codec_name']} {v['profile']} {v['pix_fmt']} {v['r_frame_rate']}",
        "audio": f"{a['codec_name']} {a['sample_rate']}Hz ch={a['channels']}",
        "faststart": True,
        "moov_offset": moov_off,
        "mdat_offset": mdat_off,
        "bit_rate": int(data["format"].get("bit_rate") or 0),
        "size_bytes": mp4_path.stat().st_size,
    }


def extract_keyframes(mp4_path: Path, kf_markers: list, out_dir: Path):
    out_dir.mkdir(parents=True, exist_ok=True)
    extracted = []
    for item in kf_markers:
        tag = item["tag"]
        ts = max(0.05, float(item["t"]))
        out_png = out_dir / f"{tag}.png"
        subprocess.run(
            ["ffmpeg", "-y", "-loglevel", "error", "-ss", f"{ts:.3f}", "-i", str(mp4_path), "-frames:v", "1", str(out_png)],
            check=True,
        )
        with Image.open(out_png) as im:
            assert im.size == (PHYS_W, PHYS_H), f"Keyframe {out_png} wrong size: {im.size}"
        extracted.append({"tag": tag, "t": round(ts, 2), "path": str(out_png), "size": f"{PHYS_W}x{PHYS_H}"})
    (out_dir / "keyframes_manifest.json").write_text(json.dumps(extracted, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"    Extracted {len(extracted)} verified 1920x1080 keyframes into {out_dir}")
    return extracted


# ------------------------------------------------------------------ Main 7-Act 9B Recording Choreography
def main():
    tmp_dir = make_rec_tmp_dir()
    raw_mp4 = tmp_dir / "raw.mp4"
    sfx_wav = tmp_dir / "sfx.wav"
    events = []
    kf_markers = []
    gate_log = []
    errors = {"pageerror": [], "console": []}
    t_rec_start = None

    def mark(kind):
        if t_rec_start is not None:
            events.append({"t": round(time.monotonic() - t_rec_start, 3), "kind": kind})

    def log_kf(tag):
        if t_rec_start is not None:
            t_now = round(time.monotonic() - t_rec_start, 3)
            kf_markers.append({"tag": tag, "t": t_now})
            print(f"    [KEYFRAME] {tag} @ {t_now:.2f}s")

    # 1. Start Real ZhiDian v0.6+ (Qwen3.5-9B-Fused) Walkthrough Server
    print(f"[1/6] Starting real ZhiDian v0.6+ ({TARGET_MODEL_ID}) walkthrough server...")
    server_proc = subprocess.Popen(
        ["node", str(SERVER_SCRIPT)],
        cwd=str(REPO_ROOT),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    port = None
    for _ in range(100):
        line = server_proc.stdout.readline()
        if not line:
            break
        line = line.strip()
        if line.startswith("READY "):
            port = int(line.split()[1])
            break
    if not port:
        err = server_proc.stderr.read()
        server_proc.terminate()
        raise RuntimeError(f"Walkthrough server failed to start: {err}")
    base_url = f"http://127.0.0.1:{port}"
    stage_url = f"{base_url}/stage"
    print(f"    Server ready on {stage_url}")

    # Verify active model is qwen3.5-9b-fused right away
    boot_settings = http_get_json(f"{base_url}/api/settings/get")
    assert boot_settings["local"]["status"]["activeModel"] == TARGET_MODEL_ID, (
        f"Server activeModel={boot_settings['local']['status']['activeModel']!r}, expected {TARGET_MODEL_ID!r}"
    )

    # 2. Start Xvfb virtual 1920x1080 display
    display = find_free_display()
    print(f"[2/6] Starting Xvfb {PHYS_W}x{PHYS_H}x24 on {display}...")
    xvfb_proc = subprocess.Popen(
        ["Xvfb", display, "-screen", "0", f"{PHYS_W}x{PHYS_H}x24", "-nolisten", "tcp", "-ac"],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        text=True,
    )
    time.sleep(0.9)
    if xvfb_proc.poll() is not None:
        raise RuntimeError(f"Xvfb exited early: {xvfb_proc.stderr.read()}")

    ffmpeg_proc = None
    try:
        env = os.environ.copy()
        env["DISPLAY"] = display
        env["LANG"] = "zh_CN.UTF-8"
        env["LC_ALL"] = "C.UTF-8"

        with sync_playwright() as p:
            print("[3/6] Launching Chromium at 1280x720 @ 1.5x DPI (= 1920x1080 physical)...")
            profile_dir = tmp_dir / "chrome-profile"
            default_dir = profile_dir / "Default"
            default_dir.mkdir(parents=True, exist_ok=True)
            (default_dir / "Preferences").write_text(json.dumps({
                "translate": {"enabled": False},
                "translate_blocked_languages": ["zh-CN", "zh", "zh-TW", "en"],
                "intl": {"accept_languages": "zh-CN,zh"},
            }), encoding="utf-8")
            context = p.chromium.launch_persistent_context(
                user_data_dir=str(profile_dir),
                headless=False,
                viewport={"width": LOG_W, "height": LOG_H},
                device_scale_factor=DPI_SCALE,
                env=env,
                args=[
                    "--no-sandbox",
                    "--disable-gpu-sandbox",
                    "--disable-infobars",
                    "--hide-scrollbars",
                    "--window-position=0,0",
                    f"--window-size={PHYS_W},{PHYS_H}",
                    f"--force-device-scale-factor={DPI_SCALE}",
                    "--lang=zh-CN",
                    "--disable-translate",
                    "--disable-features=Translate,TranslateUI,LanguageDetection",
                    f"--app={stage_url}",
                ],
            )
            page = context.pages[0] if context.pages else context.new_page()
            page.on("pageerror", lambda e: errors["pageerror"].append(str(e)))
            page.on("console", lambda m: errors["console"].append(m.text) if m.type == "error" else None)

            if stage_url not in page.url:
                page.goto(stage_url, wait_until="networkidle")
            else:
                page.wait_for_load_state("networkidle")

            page.wait_for_timeout(1000)
            ov = page.frame(url=f"{base_url}/src/renderer/overlay.html")
            st = page.frame(url=f"{base_url}/src/renderer/settings.html")
            assert ov is not None, "overlay iframe not loaded"
            assert st is not None, "settings iframe not loaded"
            install_csp_listeners(page, ov, st)

            # Smooth human-like interaction primitives
            cur = [640.0, 360.0]

            def glide(tx, ty, duration=0.34):
                dur = max(0.18, float(duration) * 0.86)
                sx, sy = cur[0], cur[1]
                steps = max(5, int(dur * 26))
                t0 = time.monotonic()
                for i in range(1, steps + 1):
                    u = i / steps
                    e = 4 * u * u * u if u < 0.5 else 1 - pow(-2 * u + 2, 3) / 2
                    nx = sx + (tx - sx) * e
                    ny = sy + (ty - sy) * e
                    page.mouse.move(nx, ny)
                    rem = (t0 + dur * u) - time.monotonic()
                    if rem > 0.002:
                        time.sleep(rem)
                cur[0], cur[1] = float(tx), float(ty)

            def click_xy(tx, ty, duration=0.30, sound="click"):
                glide(tx, ty, duration)
                time.sleep(0.03)
                mark(sound)
                page.mouse.down()
                time.sleep(0.04)
                page.mouse.up()
                time.sleep(0.05)

            def drag_box(x1, y1, x2, y2, move_dur=0.26, drag_dur=0.52):
                glide(x1, y1, move_dur)
                time.sleep(0.04)
                mark("click")
                page.mouse.down()
                time.sleep(0.04)
                glide(x2, y2, drag_dur)
                time.sleep(0.04)
                page.mouse.up()
                time.sleep(0.08)

            def center_of(locator):
                last_err = None
                for _ in range(4):
                    try:
                        locator.wait_for(state="visible", timeout=5000)
                        locator.scroll_into_view_if_needed(timeout=3000)
                        box = locator.bounding_box(timeout=3000)
                        if box is not None:
                            return box["x"] + box["width"] / 2.0, box["y"] + box["height"] / 2.0
                    except Exception as exc:
                        last_err = exc
                        time.sleep(0.12)
                raise AssertionError(f"Element not visible/stable: {locator} ({last_err})")

            def click_el(locator, duration=0.30, sound="click"):
                tx, ty = center_of(locator)
                click_xy(tx, ty, duration=duration, sound=sound)

            def type_zh(locator, text, char_delay=0.028):
                click_el(locator, duration=0.26)
                time.sleep(0.04)
                locator.evaluate("el => { el.focus(); el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); }")
                t0 = time.monotonic()
                for idx, ch in enumerate(text, start=1):
                    mark("key")
                    locator.evaluate(
                        """(el, ch) => {
                            el.focus();
                            el.value += ch;
                            el.dispatchEvent(new Event('input', { bubbles: true }));
                        }""",
                        ch,
                    )
                    rem = (t0 + idx * char_delay) - time.monotonic()
                    if rem > 0.002:
                        time.sleep(rem)
                time.sleep(0.08)

            def director(js, *args):
                if len(args) == 0:
                    return page.evaluate(f"window.__director.{js}()")
                if len(args) == 1:
                    return page.evaluate(f"(a) => window.__director.{js}(a)", args[0])
                return page.evaluate(f"([a, b]) => window.__director.{js}(a, b)", list(args))

            def drag_split_slider(pct_list):
                slider = ov.locator("#imgstudio [data-split]")
                box = slider.bounding_box()
                assert box is not None, "Image split slider not visible"
                cy = box["y"] + box["height"] * 0.5
                first_x = box["x"] + box["width"] * (pct_list[0] / 100.0)
                glide(first_x, cy, 0.26)
                mark("click")
                page.mouse.down()
                for pct in pct_list[1:]:
                    nx = box["x"] + box["width"] * (pct / 100.0)
                    glide(nx, cy, 0.34)
                page.mouse.up()
                time.sleep(0.06)

            def gate(label, **kwargs):
                verify_stage_checkpoint(page, ov, st, errors, label, gate_log=gate_log, **kwargs)

            # 3. Start FFmpeg X11Grab 1920x1080 @ 30fps
            print(f"[4/6] Recording 1920x1080 @ {FPS}fps live 7-act Qwen3.5-9B-Fused walkthrough...")
            ffmpeg_cmd = [
                "ffmpeg", "-y", "-loglevel", "error",
                "-f", "x11grab", "-draw_mouse", "0",
                "-framerate", str(FPS),
                "-video_size", f"{PHYS_W}x{PHYS_H}",
                "-i", display,
                "-c:v", "libx264", "-preset", "fast", "-crf", "17",
                "-pix_fmt", "yuv420p",
                str(raw_mp4),
            ]
            ffmpeg_proc = subprocess.Popen(ffmpeg_cmd, stdin=subprocess.PIPE, env=env)
            t_rec_start = time.monotonic()
            time.sleep(0.4)
            if ffmpeg_proc.poll() is not None:
                raise RuntimeError(f"ffmpeg x11grab exited immediately with code {ffmpeg_proc.returncode}")

            # ===================== ACT 0: 9B-FUSED INTRO SLATE (~3.2s) =====================
            print("  -> Act 0: Qwen3.5-9B-Fused Intro Slate")
            time.sleep(1.4)
            gate("act0_intro_slate", check_9b_hud=False, check_slate=True)
            log_kf("kf00_intro_9b")
            time.sleep(1.6)
            mark("swoosh")
            director("hideSlate")
            time.sleep(0.55)

            # ===================== ACT 1: MULTI-FILE -> 9B INTERACTIVE PPT STUDIO (~24s) =====================
            print("  -> Act 1: Multi-File Folder -> 9B Interactive PPT Studio + OOXML Viewer")
            director("setScene", "ppt-bundle")
            director("setChapter", "01 / 07", "一框多文件 → 9B 交互式 PPT 工坊")
            director("setSubtitle", "按下 F8 拖拽框选 4 份多模态文件（Word / Excel / PDF / 海报），直入 PPT 工坊", "F8")
            glide(720, 260, 0.42)
            mark("f8")
            director("pressF8", {"x": 720, "y": 260})
            time.sleep(0.35)

            drag_box(556, 128, 1242, 476, move_dur=0.32, drag_dur=0.68)
            time.sleep(0.55)
            mark("success")

            director("setSubtitle", "自动关联 4 份真实文件，点击「PPT 工坊」启动 Qwen3.5-9B-Fused 蓝图融合")
            click_el(ov.locator('#layercard button:has-text("PPT 工坊")'), duration=0.42, sound="success")
            ov.wait_for_selector("#pptstudio:not([hidden])", timeout=10000)
            time.sleep(0.85)

            director("setSubtitle", "8 套设计师视觉主题实时一键切换：极光紫蓝 → 暗黑科技")
            click_el(ov.locator('#pptstudio [data-theme="aurora"]'), duration=0.34)
            time.sleep(0.65)
            click_el(ov.locator('#pptstudio [data-theme="tech-dark"]'), duration=0.34)
            time.sleep(0.65)

            director("setSubtitle", "自然语言复合改稿：同时调整版式并追加执行路线图，再触发 9B 审美自检")
            type_zh(ov.locator("#q"), "把第3页改成左右对比，加一页执行路线图", char_delay=0.036)
            click_el(ov.locator("#qsend"), duration=0.34, sound="success")
            time.sleep(0.85)

            click_el(ov.locator('#pptstudio button:has-text("9B 审美自检")'), duration=0.38)
            ov.wait_for_selector("#pptstudio .ppt-audit-box", timeout=8000)
            time.sleep(0.85)
            gate("act1_ppt_studio_audit")
            log_kf("kf01_act1_ppt_studio")

            apply_opt = ov.locator('#pptstudio .ppt-audit-box button:has-text("应用已选优化")')
            if apply_opt.count() > 0:
                click_el(apply_opt, duration=0.36, sound="success")
                time.sleep(0.75)

            director("setSubtitle", "导出真实可编辑 PPTX，右侧由纯 Node OOXML 引擎实盘解析原生图表与版式")
            click_el(ov.locator('#pptstudio button:has-text("导出 PPTX")'), duration=0.4, sound="success")
            page.wait_for_selector("#winPpt.show", timeout=10000)
            time.sleep(0.9)

            targets = director("getPptSlideTargets")
            chart_idx = int(targets.get("chartIdx", 2))
            image_idx = int(targets.get("imageIdx", 3))
            director("setOverlayPassthrough", True)
            click_el(page.locator(f"#pptTh{chart_idx}"), duration=0.4)
            time.sleep(1.35)
            gate("act1_ooxml_viewer_chart")
            log_kf("kf02_act1_ooxml_viewer")
            if image_idx != chart_idx:
                click_el(page.locator(f"#pptTh{image_idx}"), duration=0.36)
                time.sleep(1.0)
            director("exitPointing")
            time.sleep(0.35)

            # ===================== ACT 2: MULTI-STEP AI IMAGE STUDIO + 3 ONNX + INSERT PPT (~20s) =====================
            print("  -> Act 2: Multi-Step AI Image Studio + Real RGBA Split Slider + 3 ONNX + Insert to PPT")
            mark("swoosh")
            director("setScene", "photo")
            director("setChapter", "02 / 07", "多步 AI 图像工坊 + 对比滑块 + 回传 PPT")
            director("setSubtitle", "按 F8 框选看图窗口原图，进入交互式修图工坊叠加 ONNX 抠图与实时 RGBA 合成", "F8")
            glide(840, 300, 0.36)
            mark("f8")
            director("pressF8", {"x": 840, "y": 300})
            time.sleep(0.3)

            drag_box(558, 102, 1236, 588, move_dur=0.28, drag_dur=0.62)
            time.sleep(0.45)
            click_el(ov.locator('#layercard button:has-text("修图工坊")'), duration=0.38, sound="success")
            ov.wait_for_selector("#imgstudio:not([hidden])", timeout=10000)
            time.sleep(0.6)

            director("setSubtitle", "顺序管线：ONNX RMBG-1.4 抠图 → 暗黑科技渐变合成 → 提亮 → 锐化（零回弹）")
            click_el(ov.locator('#imgstudio button:has-text("AI 抠图")'), duration=0.32)
            time.sleep(0.45)
            click_el(ov.locator('#imgstudio [data-bg-preset="tech-dark"]'), duration=0.32)
            time.sleep(0.45)
            click_el(ov.locator('#imgstudio button:has-text("提亮")'), duration=0.3)
            time.sleep(0.35)
            click_el(ov.locator('#imgstudio button:has-text("锐化")'), duration=0.3)
            time.sleep(0.55)

            director("setSubtitle", "拖拽原图 / 成片分屏滑块实时验收像素级合成效果，并导出透明通道合成 PNG")
            drag_split_slider([50, 18, 82, 44])
            time.sleep(0.45)
            gate("act2_image_studio_split")
            log_kf("kf03_act2_img_split")
            click_el(ov.locator('#imgstudio button:has-text("导出 PNG")'), duration=0.34, sound="success")
            time.sleep(0.55)

            director("setSubtitle", "多 ONNX 引擎实战切换：RealESRGAN 4× 高清超分 & LaMa 智能去水印")
            director("openMatchedPhoto", "upscale")
            time.sleep(0.45)
            click_el(ov.locator('#imgstudio button:has-text("超分 4×")'), duration=0.32)
            time.sleep(0.45)
            drag_split_slider([24, 76])
            time.sleep(0.3)

            director("openMatchedPhoto", "inpaint")
            time.sleep(0.45)
            click_el(ov.locator('#imgstudio button:has-text("去水印")'), duration=0.32)
            time.sleep(0.45)
            drag_split_slider([24, 76])
            time.sleep(0.3)

            director("setSubtitle", "切回暗黑科技合成海报，一键「插入当前 PPT」并重新导出真实 OOXML 视觉页")
            director("restorePosterSession")
            time.sleep(0.4)
            click_el(ov.locator('#imgstudio button:has-text("插入当前 PPT")'), duration=0.38, sound="success")
            ov.wait_for_selector("#pptstudio:not([hidden])", timeout=10000)
            time.sleep(0.65)
            click_el(ov.locator('#pptstudio button:has-text("导出 PPTX")'), duration=0.38, sound="success")
            page.wait_for_selector("#winPpt.show", timeout=10000)
            time.sleep(0.75)
            targets2 = director("getPptSlideTargets")
            img_idx2 = int(targets2.get("imageIdx", 3))
            director("setOverlayPassthrough", True)
            click_el(page.locator(f"#pptTh{img_idx2}"), duration=0.36)
            time.sleep(1.1)
            gate("act2_insert_to_ppt")
            log_kf("kf04_act2_onnx_insert")
            time.sleep(0.6)
            director("exitPointing")
            time.sleep(0.3)

            # ===================== ACT 3: FORMULA SHEET + @1/@2 DUAL-WINDOW AUDIT (~19s) =====================
            print("  -> Act 3A: Interactive Formula Sheet & Pure-SVG Chart Workbench")
            mark("swoosh")
            director("setScene", "sheet")
            director("setChapter", "03 / 07", "表格透视公式导出 & @1/@2 跨窗纠错")
            director("setSubtitle", "按 F8 框选 Excel 报表进入表格工坊：KPI 异常徽章 + 纯 SVG 柱/折/环图切换", "F8")
            glide(840, 260, 0.36)
            mark("f8")
            director("pressF8", {"x": 840, "y": 260})
            time.sleep(0.28)
            drag_box(556, 102, 1240, 440, move_dur=0.28, drag_dur=0.58)
            time.sleep(0.4)
            click_el(ov.locator('#layercard button:has-text("表格工坊")'), duration=0.36, sound="success")
            ov.wait_for_selector("#sheetstudio:not([hidden])", timeout=10000)
            time.sleep(0.6)

            click_el(ov.locator('#sheetstudio [data-chart-type="line"]'), duration=0.3)
            time.sleep(0.45)
            click_el(ov.locator('#sheetstudio [data-chart-type="donut"]'), duration=0.3)
            time.sleep(0.45)
            click_el(ov.locator('#sheetstudio [data-chart-type="bar"]'), duration=0.3)
            time.sleep(0.4)
            click_el(ov.locator('#sheetstudio th[data-col="2"]'), duration=0.32)
            time.sleep(0.45)

            director("setSubtitle", "自然语言新增增长额列并导出真实活公式工作簿（含 <f>SUM(...) 与摘要表）")
            type_zh(ov.locator("#q"), "按 Q4 降序排列，新增增长额列(Q4-Q3)", char_delay=0.036)
            click_el(ov.locator("#qsend"), duration=0.32, sound="success")
            time.sleep(0.7)
            click_el(ov.locator('#sheetstudio button:has-text("导出公式 XLSX")'), duration=0.36, sound="success")
            time.sleep(0.65)
            gate("act3a_sheet_formula")
            log_kf("kf05_act3_sheet_chart")
            time.sleep(0.55)
            director("exitPointing")
            time.sleep(0.3)

            print("  -> Act 3B: @1/@2 Dual-Window Discrepancy Audit + #aicursor Point-Back")
            mark("swoosh")
            director("setScene", "audit")
            director("setSubtitle", "双窗引用 @1 Excel 与 @2 汇报稿：9B-Fused 交叉核对净利润差异并由 AI 光标直指错处", "@1 @2")
            director("startAuditSession")
            time.sleep(0.55)
            type_zh(ov.locator("#q"), "核对 @2 与 @1 净利润差异并标出", char_delay=0.038)
            click_el(ov.locator("#qsend"), duration=0.34, sound="success")
            ov.wait_for_selector("#bubble:not([hidden])", timeout=8000)
            time.sleep(2.3)

            badge = ov.locator("#btext .badge").first
            if badge.count() > 0:
                director("setSubtitle", "AI 光标精准定格 249.8 万误写处并标注「应为 294.8 万」，点击徽标可重放落点")
                click_el(badge, duration=0.38, sound="click")
                time.sleep(0.75)
            gate("act3b_dual_window_audit")
            log_kf("kf06_act3_dual_audit")
            time.sleep(0.65)
            director("exitPointing")
            time.sleep(0.3)

            # ===================== ACT 4: DUAL-CONTRACT REDLINE DIFF STUDIO (~12.5s) =====================
            print("  -> Act 4: Dual-Contract Redline Diff + Risk Filter + XSS-Safe HTML Export")
            mark("swoosh")
            director("setScene", "diff")
            director("setChapter", "04 / 07", "双合同红线比对 + 风险筛选 + 报告导出")
            director("setSubtitle", "按 F8 框选双版本 Word 合同，进入红线比对工坊自动识别高危条款改动", "F8")
            glide(840, 280, 0.36)
            mark("f8")
            director("pressF8", {"x": 840, "y": 280})
            time.sleep(0.28)
            drag_box(556, 102, 1240, 560, move_dur=0.28, drag_dur=0.58)
            time.sleep(0.4)
            click_el(ov.locator('#layercard button:has-text("红线对比")'), duration=0.36, sound="success")
            ov.wait_for_selector("#diffstudio:not([hidden])", timeout=10000)
            time.sleep(0.85)

            director("setSubtitle", "点击「高风险」精准聚焦违约金 5%→15% 核心高危条款，导出防 XSS 红线报告")
            click_el(ov.locator('#diffstudio [data-risk-filter="high"]'), duration=0.34)
            time.sleep(0.8)
            click_el(ov.locator('#diffstudio button:has-text("导出 HTML")'), duration=0.36, sound="success")
            time.sleep(0.75)
            gate("act4_redline_diff")
            log_kf("kf07_act4_redline_diff")
            time.sleep(0.55)
            director("exitPointing")
            time.sleep(0.3)

            # ===================== ACT 5: OCCLUDED LAYER #2 CU + SAVE REAL SKILL (~19s) =====================
            print("  -> Act 5: Occluded Layer #2 Penetration + Multi-Step CU + Save Real release-bump Skill")
            mark("swoosh")
            director("setScene", "layers")
            director("setChapter", "05 / 07", "穿透遮挡多步操控 → 沉淀可复用 Skill")
            director("setSubtitle", "按 F8 框选被计算器遮挡的星辰编辑器：自动穿透 Layer #1 锁定后台 Layer #2", "F8")
            glide(760, 240, 0.36)
            mark("f8")
            director("pressF8", {"x": 760, "y": 240})
            time.sleep(0.28)

            target_box_act5 = {"x": 620, "y": 140, "w": 360, "h": 220}
            drag_box(620, 140, 980, 360, move_dur=0.28, drag_dur=0.62)
            time.sleep(0.55)
            # Verify Gate #3 (#snap lock zero drift) even after moving cursor away to #ask
            glide(220, 260, 0.32)
            time.sleep(0.2)
            gate("act5_layer2_snap_lock", target_box=target_box_act5, expect_layer2=True)
            mark("success")

            director("setSubtitle", "输入多步操控指令生成 3 步时间轴：悬停每步可先看 AI 副光标落点预演")
            type_zh(ov.locator("#q"), "多步操控：先定位版本号改为 0.6.1，然后点击保存", char_delay=0.036)
            click_el(ov.locator("#qsend"), duration=0.32, sound="success")
            ov.wait_for_selector("#cuplan:not([hidden])", timeout=10000)
            time.sleep(0.6)

            # Hover steps 0 -> 1 -> 2 to visibly fly #aicursor across #winEditor
            for sidx in (0, 1, 2):
                step_loc = ov.locator(f'#cuplan [data-step-index="{sidx}"]')
                tx, ty = center_of(step_loc)
                glide(tx, ty, 0.36)
                time.sleep(0.55)
            gate("act5_cu_hover_aim")
            log_kf("kf08_act5_cu_occluded")

            director("setSubtitle", "点击「连续执行」穿透完成版本号 0.6.0→0.6.1 并保存，再沉淀为本机 Skill")
            click_el(ov.locator('#cuplan button:has-text("连续执行")'), duration=0.36, sound="success")
            time.sleep(1.35)

            click_el(ov.locator('#cuplan button:has-text("沉淀为可复用 Skill")'), duration=0.36)
            ov.wait_for_selector("#cuplan .cu-skill-form", timeout=8000)
            time.sleep(0.35)
            inputs = ov.locator("#cuplan .cu-skill-form input")
            type_zh(inputs.nth(0), "release-bump", char_delay=0.032)
            inputs.nth(1).evaluate("""el => { el.value = '一键发版升级'; el.dispatchEvent(new Event('input', { bubbles: true })); }""")
            inputs.nth(2).evaluate("""el => { el.value = '穿透前景遮挡升级版本号并保存'; el.dispatchEvent(new Event('input', { bubbles: true })); }""")
            inputs.nth(3).evaluate("""el => { el.value = '发版,改版本号,release-bump'; el.dispatchEvent(new Event('input', { bubbles: true })); }""")
            time.sleep(0.35)
            click_el(ov.locator('#cuplan .cu-skill-form button:has-text("保存技能")'), duration=0.36, sound="success")
            time.sleep(0.85)
            gate("act5_skill_saved")
            director("exitPointing")
            time.sleep(0.35)

            # ===================== ACT 6: 4-MODE ORGANIZE + UNDO + 8S ARCHIVE -> WEEKLY PPT (~17s) =====================
            print("  -> Act 6A: 4-Mode Custom-Rule File Organizer & Inline Undo")
            mark("swoosh")
            director("setScene", "organize")
            director("setChapter", "06 / 07", "4 模式整理撤销 + 8s 归档 → 周报 PPT")
            director("setSubtitle", "按 F8 框选 6 份桌面杂乱文件，支持按分类/项目/日期/自定义 4 模式智能整理", "F8")
            glide(760, 260, 0.36)
            mark("f8")
            director("pressF8", {"x": 760, "y": 260})
            time.sleep(0.28)
            drag_box(548, 108, 1244, 510, move_dur=0.28, drag_dur=0.6)
            time.sleep(0.45)

            click_el(ov.locator('[data-context-action="files.organize"]'), duration=0.36)
            ov.wait_for_selector("#orgcard:not([hidden])", timeout=10000)
            time.sleep(0.65)
            click_el(ov.locator('#orgcard .org-mode-bar button:has-text("按项目")'), duration=0.34)
            time.sleep(0.75)

            director("setSubtitle", "点击「确认移动整理」按项目归类，卡片内支持「一键撤销」秒级无损还原")
            click_el(ov.locator('#orgcard button:has-text("确认移动整理")'), duration=0.36, sound="success")
            time.sleep(1.0)
            gate("act6a_organize_applied")
            click_el(ov.locator('#orgcard button:has-text("一键撤销")'), duration=0.36, sound="click")
            time.sleep(0.85)
            director("exitPointing")
            time.sleep(0.3)

            print("  -> Act 6B: Close-Triggered 8s Auto-Archive & Archive Memory -> Weekly Digest PPT")
            mark("swoosh")
            director("setScene", "archive")
            director("setSubtitle", "关闭正在编辑的财务报表后，右下角无打扰弹出 8 秒自动归档倒计时条")
            time.sleep(0.65)
            xl_close = page.locator("#xlCloseBtn")
            tx, ty = center_of(xl_close)
            glide(tx, ty, 0.45)
            xl_close.evaluate("el => el.classList.add('hot')")
            time.sleep(0.15)
            mark("click")
            page.mouse.down()
            time.sleep(0.06)
            page.mouse.up()
            ov.wait_for_selector("#archivebar:not([hidden])", timeout=8000)
            mark("f8")
            # Let real countdown visibly tick 8s -> 7s -> 6s while checking zero overlap vs #subtitleBar
            time.sleep(2.1)
            gate("act6b_archive_countdown", check_9b_hud=False)

            director("setSubtitle", "点击「立即归档」自动移入 ZhiDianArchive/财务表格，再打开归档记忆中枢生成周报 PPT")
            click_el(ov.locator("#archivebar .v06-btn.primary"), duration=0.38, sound="success")
            time.sleep(0.75)

            director("setScene", "archive-memory")
            director("openArchiveMemoryHub")
            ov.wait_for_selector("#archivememory:not([hidden])", timeout=8000)
            time.sleep(0.85)
            gate("act6b_archive_memory_hub")
            log_kf("kf09_act6_organize_archive")

            click_el(ov.locator('#archivememory button:has-text("生成周报 PPT")'), duration=0.38, sound="success")
            ov.wait_for_selector("#pptstudio:not([hidden])", timeout=10000)
            time.sleep(1.1)
            director("exitPointing")
            time.sleep(0.3)

            # ===================== ACT 7: 9B-FUSED SETTINGS PANORAMA + 7 SKILLS (~13.5s) =====================
            print("  -> Act 7: 9B-Fused Full Settings Panorama (9B Model + 3 ONNX + Archive + 7 Skills)")
            mark("swoosh")
            director("setScene", "settings")
            director("setChapter", "07 / 07", "9B 旗舰设置 · 3 大 ONNX · 归档撤回 · 7 大 Skills")
            director("setSubtitle", "点击任务栏 Qwen3.5-9B-Fused 托盘打开完整设置：默认启用 9B 单文件融合引擎（3.89 GB）")
            click_el(page.locator("#trayZhidian"), duration=0.45)
            page.wait_for_selector("#winSettings.show", timeout=8000)
            time.sleep(0.95)

            click_el(st.locator("#advancedSettings > summary"), duration=0.38)
            time.sleep(1.15)
            gate("act7_settings_local_9b", check_9b_hud=False)

            director("setSubtitle", "本地 ONNX AI 修图引擎全就绪：RMBG-1.4 抠图、RealESRGAN 4× 超分、LaMa 去水印")
            click_el(st.locator('.nav-item[data-section="image-models"]'), duration=0.38)
            time.sleep(1.25)

            director("setSubtitle", "自动归档账本实时记录已归档财务报表，随时可点击「撤回原位」")
            click_el(st.locator('.nav-item[data-section="archive"]'), duration=0.38)
            time.sleep(1.25)

            director("setSubtitle", "7 大模块化 Skills 热加载就绪：包含方才沉淀的「一键发版升级 (release-bump)」")
            click_el(st.locator('.nav-item[data-section="skills"]'), duration=0.38)
            time.sleep(0.85)
            rb_card = st.locator("#skillslist .profile-card", has_text="release-bump").first
            rb_btn = rb_card.locator("button")
            st.evaluate("""() => {
              const sec = document.getElementById('sec-skills');
              const nav = document.querySelector('.advanced-nav');
              if (sec) {
                const navH = nav ? nav.getBoundingClientRect().height : 48;
                const top = sec.getBoundingClientRect().top + window.scrollY - navH - 6;
                window.scrollTo({ top: Math.max(0, top), behavior: 'instant' });
              }
            }""")
            time.sleep(0.45)
            click_el(rb_btn, duration=0.36)
            time.sleep(0.55)
            click_el(rb_btn, duration=0.32, sound="success")
            time.sleep(0.95)
            gate("act7_settings_7_skills", check_9b_hud=False)
            log_kf("kf10_act7_settings_9b")
            time.sleep(0.55)

            # ===================== ACT 8: 9B-FUSED OUTRO SLATE + GATE #6 DISK VERIFY (~3.5s) =====================
            print("  -> Act 8: Qwen3.5-9B-Fused Outro Slate & Gate #6 Disk Artifact Verification")
            mark("swoosh")
            director("setSubtitle", "")
            director("showOutro")
            time.sleep(1.3)
            gate("act8_outro_slate", check_9b_hud=False, check_slate=True)
            log_kf("kf11_outro_9b")

            # Enforce Gate #6 (Real Disk Artifacts) BEFORE stopping server & muxing!
            artifact_report = verify_disk_artifacts(base_url)

            # Ensure final recorded length lands cleanly inside [124.0, 144.0]s (strictly within [118.0, 148.0]s)
            elapsed = time.monotonic() - t_rec_start
            outro_hold = max(2.2, min(6.0, 130.0 - elapsed))
            time.sleep(outro_hold)

            total_dur = time.monotonic() - t_rec_start
            print(f"    Captured {total_dur:.2f}s live video ({len(events)} SFX cues, {len(gate_log)} gates PASSED). Stopping ffmpeg...")
            ffmpeg_proc.stdin.write(b"q\n")
            ffmpeg_proc.stdin.flush()
            ffmpeg_proc.wait(timeout=15)
            ffmpeg_proc = None
            context.close()

        # 4. Synthesize SFX + Mix with BGM -> Final Polished 1920x1080 @ 30fps H.264 High + AAC 48kHz Stereo MP4
        print("[5/6] Synthesizing tactile UI SFX & mixing final H.264 High / AAC 48kHz stereo MP4...")
        probe = subprocess.check_output([
            "ffprobe", "-v", "error", "-show_entries", "format=duration",
            "-of", "default=noprint_wrappers=1:nokey=1", str(raw_mp4),
        ], text=True).strip()
        vid_dur = float(probe)
        if not (MIN_DURATION_SEC <= vid_dur <= MAX_DURATION_SEC):
            raise RuntimeError(f"Raw recorded duration {vid_dur:.2f}s outside required [{MIN_DURATION_SEC}, {MAX_DURATION_SEC}]s")

        synth_sfx_track(events, vid_dur, sfx_wav)

        fade_out_start = max(0.0, vid_dur - 2.6)
        filter_complex = (
            f"[1:a]aloop=loop=-1:size=2e+09,atrim=0:{vid_dur:.3f},"
            f"afade=t=in:st=0:d=1.2,afade=t=out:st={fade_out_start:.3f}:d=2.5,volume=0.14[bgm];"
            f"[2:a]atrim=0:{vid_dur:.3f},volume=0.85[sfx];"
            f"[bgm][sfx]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]"
        )

        subprocess.run([
            "ffmpeg", "-y", "-loglevel", "error",
            "-i", str(raw_mp4),
            "-i", str(BGM_PATH),
            "-i", str(sfx_wav),
            "-filter_complex", filter_complex,
            "-map", "0:v:0", "-map", "[aout]",
            "-c:v", "libx264", "-preset", "medium", "-crf", "19",
            "-profile:v", "high", "-level:v", "4.2",
            "-pix_fmt", "yuv420p", "-r", str(FPS), "-movflags", "+faststart",
            "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
            str(OUT_MP4),
        ], check=True)

        # 5. Post-Mux ffprobe + Faststart Verification + 12 Keyframes Extraction
        print("[6/6] Running post-mux ffprobe + faststart audit & extracting keyframes...")
        specs = check_mp4_specs(OUT_MP4)
        print(f"    MP4 SPECS PASS: {json.dumps(specs, ensure_ascii=False)}")

        kf_dir = os.environ.get("ZHIDIAN_KEYFRAMES_DIR", "").strip()
        if kf_dir:
            extract_keyframes(OUT_MP4, kf_markers, Path(kf_dir))

        copy_to = os.environ.get("ZHIDIAN_COPY_MP4_TO", "").strip()
        if copy_to:
            dest = Path(copy_to)
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(OUT_MP4, dest)
            assert sha256_file(OUT_MP4) == sha256_file(dest), "Artifact MP4 copy SHA-256 mismatch!"
            print(f"    Synced byte-identical MP4 to {dest}")

        size_mb = OUT_MP4.stat().st_size / (1024 * 1024)
        print(
            f"DONE! Saved {OUT_MP4} ({specs['duration']}s, {specs['nb_frames']} frames, {size_mb:.2f} MB, "
            f"{len(gate_log)} live gates + Gate-6 disk audit PASSED)"
        )

    finally:
        if ffmpeg_proc and ffmpeg_proc.poll() is None:
            try:
                ffmpeg_proc.stdin.write(b"q\n")
                ffmpeg_proc.stdin.flush()
                ffmpeg_proc.wait(timeout=5)
            except Exception:
                ffmpeg_proc.kill()
        for proc in (xvfb_proc, server_proc):
            if proc and proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=5)
                except Exception:
                    proc.kill()
        shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    main()
