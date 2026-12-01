#!/usr/bin/env python3
"""Synthesize frame-exact cinematic soundtrack + SFX for ZhiDian v1.2 75s Narrative Film & 15s Hook.

Outputs (48kHz stereo, -14 LUFS broadcast normalized via imageio-ffmpeg):
  - promo/deck/public/v1-live-zh/audio_cinema_75s.mp3  (and copied to v1-live-en/)
  - promo/deck/public/v1-live-zh/audio_cinema_15s.mp3  (and copied to v1-live-en/)
"""
from __future__ import annotations

import math
import pathlib
import random
import shutil
import struct
import subprocess
import wave
import imageio_ffmpeg

FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
PUB = pathlib.Path(__file__).resolve().parent.parent / "public"
SR = 48000


class SoundStage:
    def __init__(self, duration_s: float):
        self.dur = duration_s
        self.n = int(round(duration_s * SR))
        self.L = [0.0] * self.n
        self.R = [0.0] * self.n

    def _add(self, idx: int, v_l: float, v_r: float):
        if 0 <= idx < self.n:
            self.L[idx] += v_l
            self.R[idx] += v_r

    def tone(self, t0: float, dur: float, f0: float, f1: float, amp: float, pan: float = 0.0, wave_type: str = "sine", decay: float = 3.5):
        st = int(t0 * SR)
        ln = int(dur * SR)
        gl = math.cos((pan + 1.0) * math.pi * 0.25)
        gr = math.sin((pan + 1.0) * math.pi * 0.25)
        phase = 0.0
        for i in range(ln):
            idx = st + i
            if idx < 0 or idx >= self.n:
                continue
            tt = i / SR
            u = tt / max(dur, 1e-6)
            freq = f0 + (f1 - f0) * u
            phase += 2.0 * math.pi * freq / SR
            env = math.sin(math.pi * min(1.0, u / 0.06) * 0.5) if u < 0.06 else math.exp(-(u - 0.06) * decay)
            env *= max(0.0, 1.0 - max(0.0, (u - 0.85) / 0.15))
            if wave_type == "sine":
                s = math.sin(phase)
            elif wave_type == "tri":
                s = (2.0 / math.pi) * math.asin(math.sin(phase))
            elif wave_type == "saw":
                s = (2.0 * ((phase / (2.0 * math.pi)) % 1.0) - 1.0) * 0.65
            else:
                s = math.tanh(math.sin(phase) * 2.4)
            v = s * amp * env
            self._add(idx, v * gl, v * gr)

    def pad_chord(self, t0: float, dur: float, freqs: list[float], amp: float):
        st = int(t0 * SR)
        ln = int(dur * SR)
        for fi, f in enumerate(freqs):
            pan = -0.35 + 0.7 * (fi / max(1, len(freqs) - 1))
            gl = math.cos((pan + 1.0) * math.pi * 0.25)
            gr = math.sin((pan + 1.0) * math.pi * 0.25)
            w1 = 2.0 * math.pi * f / SR
            w2 = 2.0 * math.pi * (f * 1.003) / SR
            for i in range(ln):
                idx = st + i
                if idx < 0 or idx >= self.n:
                    continue
                u = i / max(1, ln)
                env = min(1.0, u / 0.16) * min(1.0, (1.0 - u) / 0.20)
                s = 0.6 * math.sin(w1 * i) + 0.4 * math.sin(w2 * i) + 0.14 * math.sin(w1 * 2 * i)
                v = s * amp * env / math.sqrt(len(freqs))
                self._add(idx, v * gl, v * gr)

    def impact(self, t0: float, amp: float = 0.78, sub_hz: float = 46.0):
        self.tone(t0, 0.90, sub_hz * 2.5, sub_hz * 0.68, amp, 0.0, "sine", decay=4.4)
        self.tone(t0, 0.18, 240.0, 62.0, amp * 0.55, 0.0, "sat", decay=7.5)
        rng = random.Random(int(t0 * 1000) + 17)
        st = int(t0 * SR)
        ln = int(0.14 * SR)
        lp_l = lp_r = 0.0
        for i in range(ln):
            u = i / ln
            env = math.exp(-u * 11.0)
            lp_l = lp_l * 0.62 + rng.uniform(-1, 1) * 0.38
            lp_r = lp_r * 0.62 + rng.uniform(-1, 1) * 0.38
            self._add(st + i, lp_l * amp * 0.58 * env, lp_r * amp * 0.58 * env)

    def crumple(self, t0: float, dur: float = 0.55, amp: float = 0.32):
        rng = random.Random(int(t0 * 1000) + 41)
        st = int(t0 * SR)
        ln = int(dur * SR)
        prev = 0.0
        for i in range(ln):
            u = i / ln
            burst = 0.35 + 0.65 * abs(math.sin(u * math.pi * 7.0))
            x = rng.uniform(-1, 1)
            hp = x - prev * 0.72
            prev = x
            v = hp * amp * burst * math.sin(math.pi * u)
            self._add(st + i, v * 0.85, v * 1.0)

    def whoosh(self, t0: float, dur: float = 0.42, amp: float = 0.35, pan_from: float = -0.7, pan_to: float = 0.7):
        rng = random.Random(int(t0 * 1000) + 99)
        st = int(t0 * SR)
        ln = int(dur * SR)
        lp = 0.0
        for i in range(ln):
            u = i / ln
            env = math.sin(math.pi * u) ** 1.4
            alpha = 0.04 + 0.32 * math.sin(math.pi * u)
            lp = lp * (1.0 - alpha) + rng.uniform(-1, 1) * alpha
            pan = pan_from + (pan_to - pan_from) * u
            gl = math.cos((pan + 1.0) * math.pi * 0.25)
            gr = math.sin((pan + 1.0) * math.pi * 0.25)
            v = lp * amp * env
            self._add(st + i, v * gl, v * gr)

    def keyclick(self, t0: float, amp: float = 0.22, pitch: float = 1180.0, pan: float = 0.0):
        self.tone(t0, 0.032, pitch, pitch * 0.55, amp, pan, "tri", decay=16.0)
        self.tone(t0, 0.015, pitch * 2.8, pitch * 1.4, amp * 0.45, pan, "sine", decay=22.0)

    def kick(self, t0: float, amp: float = 0.45):
        self.tone(t0, 0.22, 138.0, 44.0, amp, 0.0, "sine", decay=8.5)

    def hihat(self, t0: float, amp: float = 0.09, pan: float = 0.25):
        rng = random.Random(int(t0 * 10000) + 7)
        st = int(t0 * SR)
        ln = int(0.045 * SR)
        prev = 0.0
        gl = math.cos((pan + 1.0) * math.pi * 0.25)
        gr = math.sin((pan + 1.0) * math.pi * 0.25)
        for i in range(ln):
            u = i / ln
            x = rng.uniform(-1, 1)
            hp = x - prev * 0.85
            prev = x
            v = hp * amp * math.exp(-u * 14.0)
            self._add(st + i, v * gl, v * gr)

    def riser(self, t0: float, dur: float, f0: float = 130.0, f1: float = 1040.0, amp: float = 0.26):
        st = int(t0 * SR)
        ln = int(dur * SR)
        phase = 0.0
        for i in range(ln):
            u = i / ln
            freq = f0 * ((f1 / f0) ** u)
            phase += 2.0 * math.pi * freq / SR
            env = (u ** 1.8) * (1.0 - max(0.0, (u - 0.94) / 0.06))
            v = math.tanh(math.sin(phase) * 1.8) * amp * env
            self._add(st + i, v, v)

    def export_mp3(self, out_paths: list[pathlib.Path]):
        tmp_wav = out_paths[0].with_suffix(".tmp.wav")
        with wave.open(str(tmp_wav), "wb") as wf:
            wf.setnchannels(2)
            wf.setsampwidth(2)
            wf.setframerate(SR)
            buf = bytearray(self.n * 4)
            for i in range(self.n):
                vl = max(-32767, min(32767, int(math.tanh(self.L[i]) * 30500)))
                vr = max(-32767, min(32767, int(math.tanh(self.R[i]) * 30500)))
                struct.pack_into("<hh", buf, i * 4, vl, vr)
            wf.writeframes(buf)

        tmp_mp3 = out_paths[0].with_suffix(".tmp.mp3")
        subprocess.run(
            [
                FFMPEG, "-y", "-i", str(tmp_wav),
                "-af", "loudnorm=I=-14:TP=-1.5:LRA=11",
                "-c:a", "libmp3lame", "-b:a", "192k", "-ar", "48000",
                "-map_metadata", "-1",
                str(tmp_mp3),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        tmp_wav.unlink(missing_ok=True)
        for p in out_paths:
            p.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(tmp_mp3, p)
        tmp_mp3.unlink(missing_ok=True)
        print(f"[OK] Exported {out_paths[0].name} ({self.dur:.1f}s) -> {len(out_paths)} dirs")


def build_cinema_75s():
    s = SoundStage(75.0)

    # ---- ACT 1 (0.0 - 9.5s): Clunky Chat Box -> Crumple & Trash Slam (3.4s) -> Forge F8 Cursor (6.2s)! ----
    s.pad_chord(0.0, 3.2, [55.0, 110.0, 130.81], 0.20)
    for dt in (0.35, 0.72, 1.15, 1.52):
        s.keyclick(dt, 0.16, 760.0)
    s.tone(1.65, 0.25, 340.0, 220.0, 0.22, 0.0, "saw", decay=8.0)  # Error buzz
    # 2.1s: Grab & Crumple chat box -> 3.4s: HEAVY TRASH SLAM!
    s.crumple(2.2, 1.05, 0.34)
    s.whoosh(2.8, 0.55, 0.36, -0.5, 0.8)
    s.impact(3.4, amp=0.92, sub_hz=42.0)
    s.tone(3.42, 0.22, 620.0, 190.0, 0.26, 0.5, "tri", decay=10.0)  # Metallic lid slam
    # 4.5s - 6.2s: Emerald Vortex Forging F8 Cursor!
    s.riser(4.5, 1.65, 180.0, 1046.5, 0.28)
    s.impact(6.2, amp=0.80, sub_hz=48.0)
    s.keyclick(6.2, amp=0.45, pitch=1480.0)
    s.pad_chord(6.2, 3.5, [82.41, 164.81, 246.94, 329.63, 392.0], 0.26)

    # ---- ACT 2 (9.5 - 22.5s): 3D Occluded Penetration + Skill Chip -> 24px Physical Shield Stop (19.0s) ----
    s.whoosh(9.6, 0.50, 0.34, -0.8, 0.7)
    s.pad_chord(9.6, 7.0, [65.41, 130.81, 196.0, 246.94, 329.63], 0.25)
    for k in range(11):
        s.keyclick(11.6 + k * 0.18, 0.16, 1120.0 + (k % 4) * 90.0)
    s.tone(14.5, 0.42, 659.25, 987.77, 0.22, 0.2, "sine", decay=4.2)  # Saved
    s.tone(15.2, 0.45, 783.99, 1318.5, 0.20, -0.2, "sine", decay=4.0)  # Skill docked!
    # 16.5 - 22.5s: Red Button Crisis -> 19.0s: 24px Mouse Flinch Shield!
    s.pad_chord(16.5, 2.4, [73.42, 146.83, 207.65, 293.66], 0.22)
    s.riser(16.7, 2.2, 160.0, 1120.0, 0.28)
    for idx, dt in enumerate((16.8, 17.4, 17.95, 18.45)):
        s.kick(dt, 0.44 + idx * 0.04)
    s.impact(19.0, amp=0.92, sub_hz=42.0)
    s.tone(19.02, 0.60, 1760.0, 440.0, 0.26, 0.0, "tri", decay=5.5)
    s.pad_chord(19.4, 3.2, [65.41, 130.81, 196.0, 261.63], 0.22)

    # ---- ACTS 3 & 4 (22.5 - 63.5s): Upbeat Modern Apple/Linear Kinetic Groove (124 BPM) ----
    beat = 60.0 / 124.0
    prog = [
        [65.41, 130.81, 196.0, 246.94, 329.63],  # Cmaj7
        [73.42, 146.83, 220.0, 293.66, 369.99],  # Dadd9
        [82.41, 164.81, 246.94, 329.63, 392.0],  # Em7
        [55.00, 110.00, 164.81, 220.0, 261.63],  # Am7
    ]
    for bar in range(21):
        t_bar = 22.5 + bar * (beat * 4)
        if t_bar >= 63.3:
            break
        s.pad_chord(t_bar, beat * 4.1, prog[bar % len(prog)], 0.23)
        for step in range(8):
            ts = t_bar + step * (beat * 0.5)
            if ts >= 63.3:
                break
            if step in (0, 4):
                s.kick(ts, 0.44)
            if step in (2, 6):
                s.hihat(ts, 0.10, 0.28)
            else:
                s.hihat(ts, 0.05, -0.25)
            arp_hz = prog[bar % len(prog)][(step % 4) + 1] * 2.0
            s.tone(ts, 0.15, arp_hz, arp_hz, 0.09, -0.35 + (step % 4) * 0.23, "tri", decay=8.5)

    # Precision visual cues across Acts 3 & 4
    s.impact(22.5, amp=0.60, sub_hz=50.0)       # 3A PPT F8 lasso
    s.tone(26.2, 0.35, 587.33, 880.0, 0.20)     # Chart bar edit grow
    s.whoosh(29.5, 0.38, 0.32, -0.7, 0.7)       # 3B-1 Sheet
    s.tone(31.8, 0.32, 659.25, 987.77, 0.20)    # =SUM live recalc
    s.whoosh(34.0, 0.38, 0.32, 0.7, -0.7)       # 3B-2 @1/@2 Cross-check
    s.tone(36.3, 0.30, 880.0, 620.0, 0.20, 0.2, "saw", decay=6.5)  # -45.0M catch
    s.whoosh(38.5, 0.40, 0.34, -0.8, 0.8)       # 3C Redline Radar
    s.impact(44.0, amp=0.64, sub_hz=48.0)       # 4A Photo Trio start (Cutout)
    s.whoosh(44.4, 0.45, 0.36, -0.8, 0.8)       # Cutout laser
    s.whoosh(47.1, 0.48, 0.38, -0.8, 0.8)       # True 4x Upscale loupe laser!
    s.whoosh(50.5, 0.45, 0.36, -0.8, 0.8)       # De-watermark laser
    s.tone(52.4, 0.42, 659.25, 1318.5, 0.22)    # Fly into Act 3 PPT!
    s.whoosh(53.5, 0.40, 0.34, 0.8, -0.8)       # 4B-1 Magnetic Organizer
    for j, hz in enumerate((523.25, 659.25, 783.99, 1046.5)):
        s.tone(55.0 + j * 0.12, 0.28, hz, hz * 1.02, 0.16, -0.4 + j * 0.26, "sine", decay=5.0)
    s.whoosh(58.5, 0.38, 0.30, -0.6, 0.6)       # 4B-2 Archive Memory Hub
    s.tone(61.5, 0.45, 523.25, 1046.5, 0.20)    # Weekly Digest PPT out!

    # ---- ACT 5 (63.5 - 75.0s): Airplane Mode Proof -> Cross-Platform Cascade -> Grand Cinema Finale ----
    s.keyclick(64.0, amp=0.42, pitch=1320.0)    # Airplane mode click!
    s.impact(64.2, amp=0.70, sub_hz=46.0)
    s.pad_chord(64.2, 5.2, [65.41, 130.81, 196.0, 261.63, 392.0], 0.28)
    for dt in (65.6, 67.0, 68.3):
        s.whoosh(dt, 0.32, 0.30, -0.6, 0.6)     # 3-beat cross-platform cascade
    s.impact(69.5, amp=0.84, sub_hz=44.0)       # Finale Logo Reveal!
    s.pad_chord(69.5, 5.4, [65.41, 130.81, 196.0, 261.63, 329.63, 523.25], 0.34)
    for j, hz in enumerate((523.25, 659.25, 783.99, 1046.5, 1318.5)):
        s.tone(69.6 + j * 0.11, 1.8, hz, hz, 0.15, -0.5 + j * 0.25, "sine", decay=2.2)

    s.export_mp3([
        PUB / "v1-live-zh" / "audio_cinema_75s.mp3",
        PUB / "v1-live-en" / "audio_cinema_75s.mp3",
    ])


def build_cinema_15s():
    s = SoundStage(15.0)
    # 0.0 - 4.2s: Chat box grab -> crumple (1.3s) -> Trash Slam (2.1s) -> Forge F8 Cursor (3.1s)
    s.pad_chord(0.0, 2.0, [55.0, 110.0, 130.81], 0.22)
    s.crumple(1.2, 0.85, 0.34)
    s.impact(2.1, amp=0.92, sub_hz=42.0)
    s.riser(2.3, 0.85, 220.0, 1046.5, 0.26)
    s.keyclick(3.15, amp=0.48, pitch=1500.0)
    # 3.15 - 12.4s: Energetic 128 BPM drive
    beat = 60.0 / 128.0
    s.pad_chord(3.2, 4.4, [82.41, 164.81, 246.94, 329.63], 0.26)
    s.pad_chord(7.6, 4.8, [65.41, 130.81, 196.0, 261.63, 329.63], 0.28)
    for k in range(20):
        ts = 3.2 + k * (beat * 0.5)
        if ts >= 12.2:
            break
        if k % 2 == 0:
            s.kick(ts, 0.45)
        else:
            s.hihat(ts, 0.10, 0.25)
    # Exact cuts: 24px shield (5.9s), 4x loupe laser (7.6s), @1/@2 catch (9.2s), F8 sort (10.8s), Finale (12.4s)
    s.impact(5.9, amp=0.88, sub_hz=42.0)
    s.whoosh(7.6, 0.40, 0.38, -0.8, 0.8)
    s.whoosh(9.2, 0.35, 0.34, 0.7, -0.7)
    s.whoosh(10.8, 0.35, 0.34, -0.7, 0.7)
    s.impact(12.4, amp=0.84, sub_hz=44.0)
    s.pad_chord(12.4, 2.5, [65.41, 130.81, 196.0, 261.63, 392.0, 523.25], 0.34)
    for j, hz in enumerate((523.25, 659.25, 783.99, 1046.5)):
        s.tone(12.45 + j * 0.09, 1.3, hz, hz, 0.17, -0.4 + j * 0.26, "sine", decay=2.6)

    s.export_mp3([
        PUB / "v1-live-zh" / "audio_cinema_15s.mp3",
        PUB / "v1-live-en" / "audio_cinema_15s.mp3",
    ])


if __name__ == "__main__":
    build_cinema_75s()
    build_cinema_15s()
