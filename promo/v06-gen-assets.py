#!/usr/bin/env python3
"""Generate crisp studio-quality synthetic visual assets (100% fictional) for ZhiDian v0.6
ONNX AI Image Studio demonstrations + synthesize a clean electronic product-launch soundtrack."""
import math
import os
import subprocess
import wave
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

OUT_DIR = Path(__file__).resolve().parent / 'deck' / 'public' / 'v06-demo'
OUT_DIR.mkdir(parents=True, exist_ok=True)

FONT_BOLD = '/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc'
FONT_REG = '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc'


def load_font(path, size):
    try:
        return ImageFont.truetype(path, size)
    except Exception:
        return ImageFont.load_default()


def make_rmbg_pair():
    """Create a sleek futuristic smart-speaker/desk-orb product on a colorful studio gradient backdrop,
    plus its exact transparent alpha cutout (demonstrating RMBG-1.4 background removal)."""
    W, H = 960, 600
    # 1. Colorful studio backdrop (warm coral-indigo bokeh room)
    y, x = np.mgrid[0:H, 0:W].astype(np.float32)
    nx, ny = x / W, y / H
    r = np.clip(40 + 185 * (1 - ny) * (0.4 + 0.6 * nx) + 35 * np.sin(nx * 6.0), 0, 255)
    g = np.clip(32 + 120 * (1 - nx) * (0.5 + 0.5 * ny) + 45 * np.exp(-((nx - 0.25) ** 2 + (ny - 0.35) ** 2) * 14), 0, 255)
    b = np.clip(95 + 150 * ny + 65 * np.exp(-((nx - 0.78) ** 2 + (ny - 0.28) ** 2) * 10), 0, 255)
    bg = np.stack([r, g, b, np.full((H, W), 255, dtype=np.float32)], axis=-1).astype(np.uint8)
    bg_img = Image.fromarray(bg, 'RGBA')
    bd = ImageDraw.Draw(bg_img, 'RGBA')
    # Studio desk surface & soft bokeh circles
    bd.rectangle([0, int(H * 0.74), W, H], fill=(28, 34, 58, 220))
    bd.line([0, int(H * 0.74), W, int(H * 0.74)], fill=(255, 255, 255, 65), width=2)
    for cx, cy, rad, col in [
        (165, 145, 78, (255, 196, 120, 52)),
        (800, 130, 96, (96, 215, 255, 58)),
        (745, 360, 62, (190, 130, 255, 48)),
        (220, 340, 52, (52, 245, 197, 46)),
    ]:
        bd.ellipse([cx - rad, cy - rad, cx + rad, cy + rad], fill=col)
    bg_img = bg_img.filter(ImageFilter.GaussianBlur(radius=3))

    # 2. High-detail 2x supersampled futuristic wireless headphones + aluminum stand (subject)
    S = 2
    sub = Image.new('RGBA', (W * S, H * S), (0, 0, 0, 0))
    sd = ImageDraw.Draw(sub, 'RGBA')
    cx, cy = W * S // 2, H * S // 2 + 20

    # Base stand
    sd.rounded_rectangle([cx - 210, cy + 330, cx + 210, cy + 382], radius=26, fill=(24, 32, 48, 255), outline=(110, 145, 195, 255), width=5)
    sd.rectangle([cx - 22, cy + 20, cx + 22, cy + 340], fill=(42, 54, 78, 255), outline=(145, 185, 230, 200), width=4)
    sd.rounded_rectangle([cx - 110, cy - 12, cx + 110, cy + 34], radius=16, fill=(32, 44, 66, 255), outline=(96, 225, 255, 220), width=4)

    # Headband outer + inner cushion arc
    sd.arc([cx - 340, cy - 410, cx + 340, cy + 250], start=188, end=352, fill=(238, 244, 255, 255), width=56)
    sd.arc([cx - 306, cy - 376, cx + 306, cy + 216], start=192, end=348, fill=(52, 245, 197, 255), width=22)

    # Left & Right earcups
    for side in (-1, 1):
        ex = cx + side * 290
        ey = cy + 60
        # Yoke
        sd.rounded_rectangle([ex - 26, ey - 170, ex + 26, ey - 30], radius=14, fill=(190, 205, 228, 255))
        # Outer metallic shell
        sd.rounded_rectangle([ex - 96, ey - 135, ex + 96, ey + 155], radius=82, fill=(228, 236, 248, 255), outline=(255, 255, 255, 255), width=6)
        # Inner dark ring + neon accent
        sd.rounded_rectangle([ex - 68, ey - 102, ex + 68, ey + 122], radius=58, fill=(18, 26, 44, 255), outline=(52, 245, 197, 255), width=8)
        # Glowing core emblem
        sd.ellipse([ex - 30, ey - 20, ex + 30, ey + 40], fill=(56, 189, 248, 255))
        sd.ellipse([ex - 14, ey - 4, ex + 14, ey + 24], fill=(245, 252, 255, 255))
        # Cushion pad facing inward
        px0 = ex - 120 if side == 1 else ex + 72
        px1 = ex - 72 if side == 1 else ex + 120
        sd.rounded_rectangle([px0, ey - 115, px1, ey + 135], radius=24, fill=(32, 41, 60, 255))

    subject = sub.resize((W, H), Image.Resampling.LANCZOS)

    # Composite before (with realistic ground shadow) & save pure alpha cutout after
    before = bg_img.copy()
    sh = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(sh).ellipse([W // 2 - 145, int(H * 0.78), W // 2 + 145, int(H * 0.87)], fill=(8, 12, 24, 150))
    sh = sh.filter(ImageFilter.GaussianBlur(radius=14))
    before = Image.alpha_composite(before, sh)
    before = Image.alpha_composite(before, subject)
    before.convert('RGB').save(OUT_DIR / 'ai_rmbg_before.png', quality=95)
    subject.save(OUT_DIR / 'ai_rmbg_after.png')


def make_upscale_pair():
    """Create a razor-sharp architectural/tech-spec poster (4x target) and its blocky 1/4-res input."""
    W, H = 960, 600
    img = Image.new('RGB', (W, H), (14, 20, 36))
    d = ImageDraw.Draw(img)
    # Crisp blueprint grid & futuristic building facade + sharp Chinese/English micro-labels
    for x in range(0, W, 32):
        d.line([(x, 0), (x, H)], fill=(25, 38, 66), width=1)
    for y in range(0, H, 32):
        d.line([(0, y), (W, y)], fill=(25, 38, 66), width=1)

    # Architectural glass tower blocks
    towers = [
        (110, 140, 290, 560, (30, 52, 92), (56, 189, 248)),
        (310, 70, 560, 560, (24, 46, 84), (52, 245, 197)),
        (580, 190, 840, 560, (36, 44, 86), (167, 139, 250)),
    ]
    for x0, y0, x1, y1, fill, accent in towers:
        d.rectangle([x0, y0, x1, y1], fill=fill, outline=accent, width=3)
        for wy in range(y0 + 22, y1 - 24, 26):
            for wx in range(x0 + 18, x1 - 24, 28):
                lit = ((wx * 7 + wy * 13) % 5) != 0
                c = accent if lit else (19, 30, 52)
                d.rectangle([wx, wy, wx + 16, wy + 12], fill=c)

    # Crisp typography badge in upper-left
    f_big = load_font(FONT_BOLD, 34)
    f_sm = load_font(FONT_REG, 18)
    d.rounded_rectangle([42, 34, 495, 126], radius=14, fill=(11, 17, 32), outline=(52, 245, 197), width=2)
    d.text((64, 46), '星辰设计院 · 园区规划图', font=f_big, fill=(241, 245, 249))
    d.text((64, 92), 'SCALE 1:250  |  4K UHD DETAIL  |  REAL-ESRGAN x4', font=f_sm, fill=(52, 245, 197))

    img.save(OUT_DIR / 'ai_upscale_after.png')
    # Downscale 4.5x and upscale nearest/bilinear with blur to show genuine low-res input
    small = img.resize((W // 5, H // 5), Image.Resampling.BILINEAR)
    lowres = small.resize((W, H), Image.Resampling.NEAREST).filter(ImageFilter.GaussianBlur(radius=0.8))
    lowres.save(OUT_DIR / 'ai_upscale_before.png')


def make_inpaint_pair():
    """Create a serene mountain-lake twilight editorial photo (clean after) and add a prominent
    bottom-right watermark stamp (before) to demonstrate LaMa mask-only watermark removal."""
    W, H = 960, 600
    y, x = np.mgrid[0:H, 0:W].astype(np.float32)
    nx, ny = x / W, y / H
    # Sunset sky -> twilight lake reflection
    horizon = 0.58
    sky_t = np.clip(ny / horizon, 0, 1)
    r = np.where(ny < horizon, 28 + 205 * (sky_t ** 1.4), 22 + 120 * np.exp(-((ny - horizon) * 5)))
    g = np.where(ny < horizon, 42 + 110 * (sky_t ** 1.2), 36 + 75 * np.exp(-((ny - horizon) * 6)))
    b = np.where(ny < horizon, 108 + 70 * (1 - sky_t), 84 + 55 * (1 - (ny - horizon)))
    # Glowing sun near horizon
    sun_d = np.sqrt(((nx - 0.42) * 1.6) ** 2 + ((ny - 0.50) ** 2))
    glow = np.exp(-sun_d * 8.5)
    r = np.clip(r + 165 * glow, 0, 255)
    g = np.clip(g + 125 * glow, 0, 255)
    b = np.clip(b + 55 * glow, 0, 255)
    # Subtle water ripples
    ripple = np.where(ny >= horizon, 10 * np.sin(ny * 260 + nx * 18), 0)
    arr = np.stack([np.clip(r + ripple, 0, 255), np.clip(g + ripple * 0.7, 0, 255), np.clip(b + ripple * 0.5, 0, 255)], axis=-1).astype(np.uint8)
    clean = Image.fromarray(arr, 'RGB')
    d = ImageDraw.Draw(clean, 'RGBA')
    # Layered mountain silhouettes
    d.polygon([(0, 355), (140, 240), (290, 310), (470, 215), (650, 295), (810, 225), (960, 320), (960, 360), (0, 360)], fill=(38, 36, 74, 245))
    d.polygon([(0, 358), (190, 285), (360, 338), (580, 272), (760, 325), (960, 280), (960, 360), (0, 360)], fill=(20, 24, 48, 255))
    # Subtle lake reflection of peaks
    d.polygon([(0, 358), (190, 425), (360, 375), (580, 440), (760, 385), (960, 425), (960, 358), (0, 358)], fill=(18, 24, 52, 120))

    clean.save(OUT_DIR / 'ai_inpaint_after.png')

    # Add realistic watermark strictly in the bottom-right region (680..935, 505..580)
    watermarked = clean.copy()
    wd = ImageDraw.Draw(watermarked, 'RGBA')
    wd.rounded_rectangle([668, 502, 938, 578], radius=12, fill=(255, 255, 255, 165), outline=(255, 255, 255, 220), width=2)
    f_wm = load_font(FONT_BOLD, 24)
    f_sub = load_font(FONT_REG, 14)
    wd.text((688, 512), '样图水印 · SAMPLE', font=f_wm, fill=(24, 30, 48, 225))
    wd.text((688, 546), 'STOCK PREVIEW ID #882910', font=f_sub, fill=(45, 55, 78, 210))
    watermarked.save(OUT_DIR / 'ai_inpaint_before.png')


def make_soundtrack(duration_sec=64.0, sr=44100):
    """Synthesize a polished, non-intrusive cyber-minimal ambient electronic soundtrack
    with gentle chord pads, rhythmic soft pulse, and subtle scene-transition chimes."""
    n = int(duration_sec * sr)
    t = np.linspace(0, duration_sec, n, endpoint=False, dtype=np.float32)

    # Chord progression in A minor / F major / C major / G major (warm Apple-Keynote ambient feel)
    chords = [
        (220.00, 261.63, 329.63, 440.00),  # Am
        (174.61, 220.00, 261.63, 349.23),  # F
        (130.81, 196.00, 261.63, 329.63),  # C
        (196.00, 246.94, 293.66, 392.00),  # G
    ]
    bar_sec = 4.0
    pad_l = np.zeros(n, dtype=np.float32)
    pad_r = np.zeros(n, dtype=np.float32)

    for bar_idx in range(int(math.ceil(duration_sec / bar_sec))):
        start = int(bar_idx * bar_sec * sr)
        end = min(n, int((bar_idx + 1) * bar_sec * sr))
        if start >= end:
            break
        lt = np.linspace(0, (end - start) / sr, end - start, endpoint=False, dtype=np.float32)
        # Smooth crossfade envelope
        env = np.sin(np.pi * np.clip(lt / bar_sec, 0, 1)) ** 0.55
        freqs = chords[bar_idx % len(chords)]
        seg_l = np.zeros_like(lt)
        seg_r = np.zeros_like(lt)
        for k, f in enumerate(freqs):
            detune = 1.0 + (0.0022 if k % 2 == 0 else -0.0022)
            w1 = np.sin(2 * np.pi * f * lt)
            w2 = np.sin(2 * np.pi * f * detune * lt + 0.7 * k)
            seg_l += (0.65 * w1 + 0.35 * w2) * (0.28 / len(freqs))
            seg_r += (0.35 * w1 + 0.65 * w2) * (0.28 / len(freqs))
        # Subtle warm bass root
        bass = np.sin(2 * np.pi * (freqs[0] * 0.5) * lt) * 0.12
        pad_l[start:end] += (seg_l + bass) * env
        pad_r[start:end] += (seg_r + bass) * env

    # Crisp 120 BPM soft arpeggio plucks (0.25s grid)
    arp_notes = [440.0, 523.25, 659.25, 783.99, 659.25, 523.25, 587.33, 659.25]
    step = 0.25
    for idx in range(int(duration_sec / step)):
        ts = idx * step
        if ts < 1.2 or ts > duration_sec - 3.0:
            continue
        start = int(ts * sr)
        length = min(n - start, int(0.22 * sr))
        if length <= 0:
            break
        lt = np.linspace(0, length / sr, length, endpoint=False, dtype=np.float32)
        freq = arp_notes[idx % len(arp_notes)]
        pluck = (np.sin(2 * np.pi * freq * lt) + 0.3 * np.sin(4 * np.pi * freq * lt)) * np.exp(-lt * 16.0) * 0.055
        pan = 0.5 + 0.28 * math.sin(idx * 0.8)
        pad_l[start:start + length] += pluck * (1.0 - pan * 0.4)
        pad_r[start:start + length] += pluck * (0.6 + pan * 0.4)

    # Subtle glass shimmer chimes at scene boundaries (in seconds)
    scene_cuts = [0.2, 4.5, 14.5, 23.5, 32.0, 41.5, 49.5, 58.5]
    for ts in scene_cuts:
        start = int(ts * sr)
        length = min(n - start, int(0.85 * sr))
        if length <= 0:
            break
        lt = np.linspace(0, length / sr, length, endpoint=False, dtype=np.float32)
        chime = (
            np.sin(2 * np.pi * 880.0 * lt) * np.exp(-lt * 6.5) * 0.065
            + np.sin(2 * np.pi * 1318.5 * lt) * np.exp(-lt * 8.0) * 0.045
        )
        pad_l[start:start + length] += chime
        pad_r[start:start + length] += chime

    # Master fade-in / fade-out and soft limiting
    fade_in = np.clip(t / 1.2, 0, 1)
    fade_out = np.clip((duration_sec - t) / 2.4, 0, 1)
    gain = fade_in * fade_out * 0.72
    left = np.tanh(pad_l * gain * 1.4) * 0.75
    right = np.tanh(pad_r * gain * 1.4) * 0.75

    stereo = np.stack([left, right], axis=-1)
    pcm = np.clip(stereo * 32767.0, -32768, 32767).astype(np.int16)
    wav_path = OUT_DIR / '_bgm.wav'
    mp3_path = OUT_DIR / 'bgm.mp3'
    with wave.open(str(wav_path), 'wb') as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm.tobytes())
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', str(wav_path), '-b:a', '192k', str(mp3_path)], check=True)
    wav_path.unlink(missing_ok=True)


if __name__ == '__main__':
    make_rmbg_pair()
    make_upscale_pair()
    make_inpaint_pair()
    make_soundtrack(65.0)
    print('ASSETS_AND_BGM_READY:', sorted(p.name for p in OUT_DIR.iterdir()))
