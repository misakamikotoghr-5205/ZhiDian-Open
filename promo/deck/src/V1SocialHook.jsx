import React from 'react';
import {
  AbsoluteFill,
  Audio,
  Easing,
  Img,
  OffthreadVideo,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { TransitionSeries, linearTiming } from '@remotion/transitions';
import { fade } from '@remotion/transitions/fade';
import { slide } from '@remotion/transitions/slide';
import { wipe } from '@remotion/transitions/wipe';
import { C, FONT_MONO, FONT_SANS, clamp, easeOut } from './theme.jsx';

export const HOOK_FPS = 30;
const OVERLAP = 9;
// 96 + 192 + 108 + 81 - 3*9 = 450 frames = 15.00s exact!
// Exact scene starts: S1=0.00s, S2=2.90s (t=3s-9s rapid feature showcase!), S3=9.00s, S4=12.30s
const HDURS = [96, 192, 108, 81];
export const HOOK_TOTAL_FRAMES = HDURS.reduce((a, b) => a + b, 0) - OVERLAP * (HDURS.length - 1);

const EMERALD = '#34F5C5';
const VIOLET = '#A78BFA';
const ROSE = '#FB7185';
const BLUE = '#60A5FA';
const AMBER = '#F59E0B';

const HOOK_PARTICLES = Array.from({ length: 14 }, (_, i) => ({
  x: (i * 137.5) % 100,
  y: (i * 61.8 + 14) % 100,
  r: 2.2 + (i % 3) * 1.4,
  ph: i * 0.85,
}));

const HookSheen = ({ delay = 0, period = 72, opacity = 0.24 }) => {
  const frame = useCurrentFrame();
  const phase = ((frame - delay + period * 10) % period) / period;
  const x = interpolate(phase, [0, 0.55, 1], [-140, 220, 220], clamp);
  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden', borderRadius: 'inherit', zIndex: 8 }}>
      <div style={{ position: 'absolute', top: '-30%', bottom: '-30%', left: `${x}%`, width: '44%', transform: 'skewX(-24deg)', background: `linear-gradient(90deg, transparent, rgba(255,255,255,${opacity}), transparent)` }} />
    </div>
  );
};

const HookBackdrop = ({ a = EMERALD, b = C.cyan }) => {
  const frame = useCurrentFrame();
  const s = Math.sin(frame * 0.06) * 36;
  const rot = frame * 0.7;
  const gridShift = (frame * 1.8) % 60;
  return (
    <AbsoluteFill style={{ backgroundColor: '#03060E', overflow: 'hidden' }}>
      <AbsoluteFill
        style={{
          backgroundImage: `
            radial-gradient(840px 620px at ${20 + s * 0.22}% 15%, ${a}34, transparent 62%),
            radial-gradient(820px 620px at ${82 - s * 0.22}% 85%, ${b}2e, transparent 62%)
          `,
        }}
      />
      <div
        style={{
          position: 'absolute',
          left: '50%',
          top: '50%',
          width: 2400,
          height: 2400,
          marginLeft: -1200,
          marginTop: -1200,
          background: `conic-gradient(from ${rot}deg, transparent 0deg, ${a}16 26deg, transparent 62deg, ${b}14 185deg, transparent 235deg, ${VIOLET}14 315deg, transparent 360deg)`,
          pointerEvents: 'none',
        }}
      />
      <div
        style={{
          position: 'absolute',
          left: '-18%',
          right: '-18%',
          bottom: '-18%',
          height: '56%',
          transform: 'perspective(760px) rotateX(64deg)',
          backgroundImage: `
            linear-gradient(to right, ${b}26 1px, transparent 1px),
            linear-gradient(to bottom, ${a}28 1px, transparent 1px)
          `,
          backgroundSize: '60px 60px',
          backgroundPosition: `0px ${gridShift}px`,
          maskImage: 'linear-gradient(to top, rgba(0,0,0,0.9) 0%, rgba(0,0,0,0.2) 55%, transparent 100%)',
          WebkitMaskImage: 'linear-gradient(to top, rgba(0,0,0,0.9) 0%, rgba(0,0,0,0.2) 55%, transparent 100%)',
          pointerEvents: 'none',
        }}
      />
      {HOOK_PARTICLES.map((pt, i) => {
        const py = (pt.y - frame * 0.14 + 100) % 100;
        const op = 0.25 + 0.4 * (0.5 + 0.5 * Math.sin(frame * 0.09 + pt.ph));
        const col = i % 2 === 0 ? a : b;
        return (
          <div key={i} style={{ position: 'absolute', left: `${pt.x}%`, top: `${py}%`, width: pt.r * 2, height: pt.r * 2, borderRadius: '50%', background: col, boxShadow: `0 0 ${pt.r * 5}px ${col}`, opacity: op, pointerEvents: 'none' }} />
        );
      })}
      <AbsoluteFill style={{ background: 'radial-gradient(ellipse at center, transparent 54%, rgba(2,4,10,0.72) 100%)', pointerEvents: 'none' }} />
    </AbsoluteFill>
  );
};

const HookF8Badge = ({ pressFrame = 12 }) => {
  const frame = useCurrentFrame();
  const down = interpolate(frame, [pressFrame, pressFrame + 5, pressFrame + 13], [0, 1, 0], clamp);
  const ring = interpolate(frame, [pressFrame + 2, pressFrame + 32], [0.45, 3.1], { ...clamp, easing: easeOut });
  const ringOp = interpolate(frame, [pressFrame + 2, pressFrame + 8, pressFrame + 32], [0, 0.9, 0], clamp);
  return (
    <div style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ position: 'absolute', width: 72, height: 52, borderRadius: 14, border: `3px solid ${EMERALD}`, boxShadow: `0 0 28px ${EMERALD}`, transform: `scale(${ring})`, opacity: ringOp, pointerEvents: 'none' }} />
      <div
        style={{
          padding: '8px 20px',
          borderRadius: 12,
          background: down > 0.35 ? `linear-gradient(180deg, ${EMERALD}, #10B981)` : 'linear-gradient(180deg, #1E293B, #0F172A)',
          border: `2px solid ${down > 0.35 ? '#FFF' : EMERALD}`,
          boxShadow: down > 0.35 ? `0 2px 0 #065F46, 0 0 34px ${EMERALD}` : `0 6px 0 #064E3B, 0 0 22px ${EMERALD}55`,
          transform: `translateY(${down * 5}px)`,
          fontFamily: FONT_MONO,
          fontSize: 22,
          fontWeight: 900,
          color: down > 0.35 ? '#03120E' : EMERALD,
        }}
      >
        F8
      </div>
    </div>
  );
};

// ===========================================================================
// 16:9 ENGLISH SOCIAL HOOK (X / Reddit / Show HN) — 100% EN · v1.2 CINEMA
// ===========================================================================
export const ZhidianV1Hook16x9 = () => (
  <AbsoluteFill style={{ backgroundColor: '#03060E', fontFamily: FONT_SANS, color: C.text }}>
    <Audio src={staticFile('v1-live-en/audio_hook_15s.mp3')} volume={1.0} />
    <TransitionSeries>
      <TransitionSeries.Sequence durationInFrames={HDURS[0]}><Hook16Scene1 /></TransitionSeries.Sequence>
      <TransitionSeries.Transition presentation={wipe({ direction: 'from-right' })} timing={linearTiming({ durationInFrames: OVERLAP })} />
      <TransitionSeries.Sequence durationInFrames={HDURS[1]}><Hook16Scene2 /></TransitionSeries.Sequence>
      <TransitionSeries.Transition presentation={slide({ direction: 'from-bottom' })} timing={linearTiming({ durationInFrames: OVERLAP })} />
      <TransitionSeries.Sequence durationInFrames={HDURS[2]}><Hook16Scene3 /></TransitionSeries.Sequence>
      <TransitionSeries.Transition presentation={fade()} timing={linearTiming({ durationInFrames: OVERLAP })} />
      <TransitionSeries.Sequence durationInFrames={HDURS[3]}><Hook16Scene4 /></TransitionSeries.Sequence>
    </TransitionSeries>
  </AbsoluteFill>
);

const Hook16Scene1 = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const p = spring({ frame, fps, config: { damping: 15, stiffness: 155 } });
  const p2 = spring({ frame: Math.max(0, frame - 14), fps, config: { damping: 16, stiffness: 155 } });
  return (
    <AbsoluteFill>
      <HookBackdrop a={EMERALD} b={VIOLET} />
      <AbsoluteFill style={{ padding: '72px 92px', display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 26 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 18, opacity: p }}>
          <HookF8Badge pressFrame={14} />
          <div style={{ fontFamily: FONT_MONO, fontSize: 22, fontWeight: 800, color: EMERALD, letterSpacing: '0.1em' }}>
            ● ZHIDIAN v1.2 · 100% OFFLINE LOCAL DESKTOP AGENT
          </div>
        </div>
        <div style={{ fontSize: 80, fontWeight: 900, lineHeight: 1.06, letterSpacing: '-0.035em', opacity: p, filter: `blur(${interpolate(p, [0, 1], [10, 0], clamp)}px)`, transform: `translateY(${interpolate(p, [0, 1], [40, 0], clamp)}px)` }}>
          Press F8. Switch occluded layers. Type NL.
          <br />
          <span style={{ background: `linear-gradient(90deg, ${EMERALD}, ${C.cyan}, ${VIOLET})`, WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>
            7 Local Studios. 63ms Esc Kill.
          </span>
        </div>
        <div style={{ display: 'flex', gap: 14, marginTop: 8, opacity: p2, flexWrap: 'wrap' }}>
          {[
            '.layer-switch & Zero-Dup CU',
            '63ms Esc + 24px Kill-Switch',
            'Alpha-Safe ONNX Cutout + 4×',
            'Opt-In 8s Archive & Undo',
            'Exact % Sheet · PDF Guards',
          ].map((x) => (
            <span key={x} style={{ padding: '11px 20px', borderRadius: 12, background: 'rgba(15,23,42,0.92)', border: `1.5px solid ${C.cyan}88`, fontFamily: FONT_MONO, fontSize: 18, fontWeight: 700, color: '#F8FAFC' }}>
              {x}
            </span>
          ))}
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

// Rapid 3-Beat Visual Feature Showcase (t=2.9s - 9.0s, 192f = 3 x 64f!)
const Hook16Scene2 = () => {
  const frame = useCurrentFrame();
  const beat = Math.min(2, Math.floor(frame / 64));
  const local = frame - beat * 64;
  const wipePct = interpolate(local, [4, 52], [14, 86], { ...clamp, easing: Easing.inOut(Easing.cubic) });

  const headers = [
    { k: '1 / 3 · v1.2 .LAYER-SWITCH & ZERO-DUP CU', t: 'Switch Occluded Layer #2 · NL Command · 63ms Esc Abort', pill: '⚡ 63ms ESC + 24px STOP', c: EMERALD },
    { k: '2 / 3 · ALPHA-SAFE ONNX + OPT-IN 8s ARCHIVE', t: 'RMBG + 4× Alpha-Safe Upscale · Cross-Root Undo & Full PPT', pill: 'ALPHA-SAFE ONNX · OPT-IN ARCHIVE', c: ROSE },
    { k: '3 / 3 · EXACT % SHEET + ANTI-BLIND-SPOT PDF DIFF', t: '44.90% → +44.9% KPI · Scanned & >120p PDF Guards · Native PPT', pill: 'v1.2 · STRICT CSP · 6 SKILLS', c: C.cyan },
  ];
  const h = headers[beat];

  return (
    <AbsoluteFill>
      <HookBackdrop a={h.c} b={VIOLET} />
      <AbsoluteFill style={{ padding: '30px 52px', display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16 }}>
          <div>
            <div style={{ fontFamily: FONT_MONO, fontSize: 15, fontWeight: 800, color: h.c }}>{h.k}</div>
            <div style={{ fontSize: 34, fontWeight: 900, marginTop: 2 }}>{h.t}</div>
          </div>
          <span style={{ padding: '8px 18px', borderRadius: 999, background: `${h.c}22`, border: `1.5px solid ${h.c}`, color: '#F8FAFC', fontFamily: FONT_MONO, fontSize: 16, fontWeight: 800, whiteSpace: 'nowrap' }}>
            {h.pill}
          </span>
        </div>

        {/* Beat 0: Live Occluded Computer Use + 63ms Esc + 24px Kill-Switch HUD */}
        {beat === 0 && (
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 0 }}>
            <div style={{ position: 'relative', height: '100%', aspectRatio: '16 / 9', borderRadius: 20, overflow: 'hidden', border: `2px solid ${EMERALD}`, boxShadow: `0 26px 76px rgba(0,0,0,0.78), 0 0 42px ${EMERALD}30`, background: '#070B14', transform: `perspective(1400px) rotateY(${interpolate(local, [0, 64], [-2.2, 1.8], clamp)}deg)` }}>
              <HookSheen delay={4} period={64} opacity={0.22} />
              <OffthreadVideo
                src={staticFile('v1-live-en/cu_live_clip.mp4')}
                muted
                style={{ width: '100%', height: '100%', objectFit: 'contain' }}
              />
              <div style={{ position: 'absolute', right: 18, bottom: 18, padding: '8px 16px', borderRadius: 999, background: 'rgba(10,16,32,0.9)', border: `1.5px solid ${ROSE}`, color: '#FECDD3', fontFamily: FONT_MONO, fontSize: 13.5, fontWeight: 900, boxShadow: `0 0 24px ${ROSE}55`, opacity: interpolate(local, [16, 26], [0, 1], clamp) }}>
                ⚡ ESC ABORT → child.kill() · 63 ms · ZERO-DUP HISTORY
              </div>
            </div>
          </div>
        )}

        {/* Beat 1: Side-by-Side Live ONNX Split-Sliders (RMBG-1.4 + 4x Upscale) + Organizer/8s Archive Strip */}
        {beat === 1 && (
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 16, minHeight: 0 }}>
            <div style={{ flex: 1, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 22, alignItems: 'center', minHeight: 0 }}>
              {[
                { name: 'RMBG-1.4 Cutout (44 MB)', b: 'ai_rmbg_before.png', a: 'ai_rmbg_after.png', checker: true, col: ROSE },
                { name: 'Real-ESRGAN 4× Alpha-Safe (69 MB)', b: 'ai_upscale_before.png', a: 'ai_upscale_after.png', checker: false, col: C.cyan },
              ].map((pair) => (
                <div key={pair.name} style={{ borderRadius: 20, overflow: 'hidden', border: `2px solid ${pair.col}`, background: '#070C17', display: 'flex', flexDirection: 'column', boxShadow: `0 24px 60px rgba(0,0,0,0.68), 0 0 28px ${pair.col}28` }}>
                  <div style={{ height: 34, padding: '0 16px', background: '#0B1222', borderBottom: '1px solid rgba(148,163,184,0.18)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontFamily: FONT_MONO, fontSize: 13.5, fontWeight: 800, color: pair.col }}>● {pair.name}</span>
                    <span style={{ fontFamily: FONT_MONO, fontSize: 12, color: C.soft }}>LASER SPLIT LIVE</span>
                  </div>
                  <div
                    style={{
                      position: 'relative',
                      width: '100%',
                      aspectRatio: '960 / 600',
                      overflow: 'hidden',
                      backgroundColor: pair.checker ? '#e2e8f0' : '#0b101d',
                      backgroundImage: pair.checker
                        ? 'linear-gradient(45deg, #cbd5e1 25%, transparent 25%), linear-gradient(-45deg, #cbd5e1 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #cbd5e1 75%), linear-gradient(-45deg, transparent 75%, #cbd5e1 75%)'
                        : 'none',
                      backgroundSize: '20px 20px',
                      backgroundPosition: '0 0, 0 10px, 10px -10px, -10px 0',
                    }}
                  >
                    <Img src={staticFile(`v1-live-en/${pair.a}`)} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
                    <div style={{ position: 'absolute', inset: 0, clipPath: `inset(0 0 0 ${wipePct}%)` }}>
                      <Img src={staticFile(`v1-live-en/${pair.b}`)} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
                    </div>
                    {/* Volumetric neon laser glow cone */}
                    <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${wipePct}%`, width: 54, marginLeft: -27, background: `linear-gradient(90deg, transparent, ${pair.col}55, #FFFFFFCC, ${pair.col}55, transparent)`, pointerEvents: 'none' }} />
                    <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${wipePct}%`, width: 4, marginLeft: -2, background: '#FFF', boxShadow: `0 0 22px ${pair.col}, 0 0 8px #FFF` }} />
                  </div>
                </div>
              ))}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 14, flexShrink: 0 }}>
              {[
                { k: 'F8 SMART ORGANIZER', v: '4 Modes · Dry-Run Tree · 1-Click Undo', c: C.cyan },
                { k: 'v1.2 OPT-IN 8s ARCHIVE', v: 'Instant Disable · Cross-Root Undo · #51+ PPT', c: AMBER },
                { k: 'v1.2 ALPHA-SAFE ONNX', v: 'Cutout → 4× Alpha Preserved → BG Swap', c: EMERALD },
              ].map((card) => (
                <div key={card.k} style={{ position: 'relative', overflow: 'hidden', padding: '14px 18px', borderRadius: 14, background: 'rgba(13,20,36,0.94)', border: `1.5px solid ${card.c}88` }}>
                  <HookSheen delay={8} period={70} opacity={0.14} />
                  <div style={{ fontFamily: FONT_MONO, fontSize: 13, fontWeight: 800, color: card.c }}>{card.k}</div>
                  <div style={{ fontSize: 17.5, fontWeight: 800, color: '#F8FAFC', marginTop: 4 }}>{card.v}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Beat 2: @1/@2 Cross-Check + Contract Redline Diff Side-by-Side (aspect-locked contain + 3D zoom!) */}
        {beat === 2 && (
          <div style={{ flex: 1, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 22, alignItems: 'center', minHeight: 0 }}>
            {[
              { tag: 'v1.2 EXACT % SHEET · 44.90% → +44.9% KPI', img: 'still_sheet.png', c: EMERALD },
              { tag: 'v1.2 PDF GUARD · SCANNED OCR & >120p WARN', img: 'still_redline.png', c: ROSE },
            ].map((pane, idx) => (
              <div key={pane.tag} style={{ position: 'relative', borderRadius: 20, overflow: 'hidden', border: `2px solid ${pane.c}`, background: '#070B14', display: 'flex', flexDirection: 'column', boxShadow: `0 24px 60px rgba(0,0,0,0.68), 0 0 28px ${pane.c}25`, transform: `perspective(1200px) rotateY(${idx === 0 ? 2 : -2}deg)` }}>
                <HookSheen delay={idx * 10} period={64} opacity={0.18} />
                <div style={{ height: 34, padding: '0 16px', background: '#0B1222', borderBottom: '1px solid rgba(148,163,184,0.18)', display: 'flex', alignItems: 'center' }}>
                  <span style={{ fontFamily: FONT_MONO, fontSize: 13, fontWeight: 800, color: pane.c }}>● {pane.tag}</span>
                </div>
                <div style={{ width: '100%', aspectRatio: '16 / 9', background: '#070B14', overflow: 'hidden' }}>
                  <Img src={staticFile(`v1-live-en/${pane.img}`)} style={{ width: '100%', height: '100%', objectFit: 'contain', transform: `scale(${interpolate(local, [0, 64], [1.0, 1.05], clamp)})` }} />
                </div>
              </div>
            ))}
          </div>
        )}
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

const Hook16Scene3 = () => {
  const frame = useCurrentFrame();
  const w1 = interpolate(frame, [6, 36], [0, 54.17], { ...clamp, easing: easeOut });
  const w2 = interpolate(frame, [18, 48], [0, 75.0], { ...clamp, easing: easeOut });
  const w3 = interpolate(frame, [30, 62], [0, 100.0], { ...clamp, easing: easeOut });

  return (
    <AbsoluteFill>
      <HookBackdrop a={ROSE} b={EMERALD} />
      <AbsoluteFill style={{ padding: '52px 88px', display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 26 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontFamily: FONT_MONO, fontSize: 21, color: EMERALD, fontWeight: 800 }}>
            VERIFIED 4B-FUSED QUANTIZATION CLIFF (N=64 GATE · CU EXACT)
          </span>
          <span style={{ fontFamily: FONT_MONO, fontSize: 16, color: C.soft, padding: '6px 14px', borderRadius: 999, background: 'rgba(15,23,42,0.85)', border: '1px solid rgba(148,163,184,0.28)' }}>
            DOCS/BENCHMARKS.MD
          </span>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 27, fontWeight: 800, marginBottom: 8 }}>
              <span>4B IQ2_S (1.65 GB) — 2-bit CU Cliff (FAIL)</span>
              <span style={{ color: ROSE, fontFamily: FONT_MONO }}>{w1.toFixed(2)}%</span>
            </div>
            <div style={{ height: 36, borderRadius: 12, background: 'rgba(30,41,59,0.78)', overflow: 'hidden' }}>
              <div style={{ width: `${w1}%`, height: '100%', background: ROSE }} />
            </div>
          </div>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 27, fontWeight: 800, marginBottom: 8 }}>
              <span>4B IQ2_M (1.73 GB) — Below 85% Gate (FAIL)</span>
              <span style={{ color: AMBER, fontFamily: FONT_MONO }}>{w2.toFixed(2)}%</span>
            </div>
            <div style={{ height: 36, borderRadius: 12, background: 'rgba(30,41,59,0.78)', overflow: 'hidden' }}>
              <div style={{ width: `${w2}%`, height: '100%', background: AMBER }} />
            </div>
          </div>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 32, fontWeight: 900, marginBottom: 8 }}>
              <span>4B IQ3_XS (2.00 GB) — Pareto Knee (+45.83 pp for +0.35 GB)</span>
              <span style={{ color: EMERALD, fontFamily: FONT_MONO }}>{w3.toFixed(2)}%</span>
            </div>
            <div style={{ height: 48, borderRadius: 14, background: 'rgba(30,41,59,0.78)', overflow: 'hidden' }}>
              <div style={{ width: `${w3}%`, height: '100%', background: `linear-gradient(90deg, ${C.cyan}, ${EMERALD})`, boxShadow: `0 0 24px ${EMERALD}88` }} />
            </div>
          </div>
        </div>

        <div style={{ fontFamily: FONT_MONO, fontSize: 20, color: C.cyan, fontWeight: 700 }}>
          9B-Fused IQ3_XS (3.89 GB): 95.83% CU / 98.44% overall  ·  LoRA CU Lift (N=80): 46.25% → 100.0% (+53.75 pp)
        </div>

        <div style={{ display: 'flex', gap: 28, fontFamily: FONT_MONO, fontSize: 23, fontWeight: 800, color: C.soft }}>
          <span style={{ color: EMERALD }}>✓ 573 Pass · 0 Fail (v1.2)</span>
          <span style={{ color: C.cyan }}>✓ 194 Opaque E2E</span>
          <span style={{ color: VIOLET }}>✓ 49/49 Hermes Plugin</span>
          <span style={{ color: EMERALD }}>✓ 0 Cloud Egress</span>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

const Hook16Scene4 = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const p = spring({ frame, fps, config: { damping: 16, stiffness: 155 } });
  return (
    <AbsoluteFill>
      <HookBackdrop a={EMERALD} b={C.cyan} />
      <AbsoluteFill style={{ padding: '64px 90px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', gap: 26, opacity: p, transform: `scale(${interpolate(p, [0, 1], [0.9, 1], clamp)})` }}>
        <div style={{ fontSize: 72, fontWeight: 900, letterSpacing: '-0.03em', background: `linear-gradient(92deg, #FFF, ${EMERALD}, ${C.cyan})`, WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent', filter: 'drop-shadow(0 0 28px rgba(52,245,197,0.35))' }}>Try All 7 Studios in 15s (No GPU)</div>
        <div style={{ position: 'relative', overflow: 'hidden', padding: '22px 44px', borderRadius: 18, background: '#070C17', border: `2.5px solid ${EMERALD}`, boxShadow: `0 0 48px ${EMERALD}55`, fontFamily: FONT_MONO, fontSize: 33, fontWeight: 800, color: EMERALD }}>
          <HookSheen delay={6} period={64} opacity={0.28} />
          $ npm ci --ignore-scripts && npm run demo
        </div>
        <div style={{ fontFamily: FONT_MONO, fontSize: 26, color: C.cyan, fontWeight: 700 }}>
          github.com/misakamikotoghr-5205/ZhiDian-Open  ·  v1.2 Apache-2.0
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

// ===========================================================================
// 9:16 CHINESE VERTICAL SOCIAL HOOK (小红书 / 视频号 / 即刻) — 100% ZH · v1.2 CINEMA
// ===========================================================================
export const ZhidianV1Hook9x16 = () => (
  <AbsoluteFill style={{ backgroundColor: '#03060E', fontFamily: FONT_SANS, color: C.text }}>
    <Audio src={staticFile('v1-live-zh/audio_hook_15s.mp3')} volume={1.0} />
    <TransitionSeries>
      <TransitionSeries.Sequence durationInFrames={HDURS[0]}><Hook9x16Scene1 /></TransitionSeries.Sequence>
      <TransitionSeries.Transition presentation={wipe({ direction: 'from-bottom' })} timing={linearTiming({ durationInFrames: OVERLAP })} />
      <TransitionSeries.Sequence durationInFrames={HDURS[1]}><Hook9x16Scene2 /></TransitionSeries.Sequence>
      <TransitionSeries.Transition presentation={slide({ direction: 'from-right' })} timing={linearTiming({ durationInFrames: OVERLAP })} />
      <TransitionSeries.Sequence durationInFrames={HDURS[2]}><Hook9x16Scene3 /></TransitionSeries.Sequence>
      <TransitionSeries.Transition presentation={fade()} timing={linearTiming({ durationInFrames: OVERLAP })} />
      <TransitionSeries.Sequence durationInFrames={HDURS[3]}><Hook9x16Scene4 /></TransitionSeries.Sequence>
    </TransitionSeries>
  </AbsoluteFill>
);

const Hook9x16Scene1 = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const p = spring({ frame, fps, config: { damping: 16, stiffness: 150 } });
  const zoomImg = interpolate(frame, [0, 96], [1.0, 1.06], { ...clamp, easing: easeOut });
  return (
    <AbsoluteFill>
      <HookBackdrop a={EMERALD} b={VIOLET} />
      <AbsoluteFill style={{ padding: '112px 54px', display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 40 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
          <HookF8Badge pressFrame={14} />
          <div style={{ display: 'inline-flex', padding: '12px 24px', borderRadius: 999, background: `${EMERALD}22`, border: `2px solid ${EMERALD}`, color: EMERALD, fontFamily: FONT_MONO, fontSize: 24, fontWeight: 800, boxShadow: `0 0 24px ${EMERALD}33` }}>
            ● 开源免费 · 100% 本地离线
          </div>
        </div>
        <div style={{ opacity: p, filter: `blur(${interpolate(p, [0, 1], [10, 0], clamp)}px)`, transform: `translateY(${interpolate(p, [0, 1], [40, 0], clamp)}px)` }}>
          <div style={{ fontSize: 88, fontWeight: 900, lineHeight: 1.12, letterSpacing: '-0.02em' }}>
            按 F8 框选万物
            <br />
            <span style={{ background: `linear-gradient(90deg, ${EMERALD}, ${C.cyan}, ${VIOLET})`, WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>
              不抢鼠 · 不上云！
            </span>
          </div>
          <div style={{ fontSize: 30, color: C.soft, marginTop: 24, lineHeight: 1.5 }}>
            指点 ZhiDian v1.2 全功能加固版
            <br />
            切叠放图层 · 63ms 急停 · 抠图超分保透明 · 精准办公
          </div>
        </div>
        <div style={{ position: 'relative', width: 972, height: 547, borderRadius: 24, overflow: 'hidden', border: `2.5px solid ${C.cyan}`, boxShadow: `0 28px 76px rgba(0,0,0,0.78), 0 0 38px ${C.cyan}33`, background: '#070B14', transform: 'perspective(1200px) rotateX(2deg)' }}>
          <HookSheen delay={10} period={84} opacity={0.2} />
          <Img src={staticFile('v1-live-zh/v1_crosscheck_pure.png')} style={{ width: '100%', height: '100%', objectFit: 'contain', transform: `scale(${zoomImg})` }} />
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

// Vertical 3-Beat Rapid Feature Showcase (t=2.9s - 9.0s, 192f = 3 x 64f!)
const Hook9x16Scene2 = () => {
  const frame = useCurrentFrame();
  const beat = Math.min(2, Math.floor(frame / 64));
  const local = frame - beat * 64;
  const wipePct = interpolate(local, [4, 52], [14, 86], { ...clamp, easing: Easing.inOut(Easing.cubic) });

  const meta = [
    { k: '1 / 3 · v1.2 切图层与防重复操控', t1: '一键切 100% 遮挡底层', t2: '63ms Esc + 24px 急停', c: EMERALD },
    { k: '2 / 3 · ONNX 保透明 + 可选归档', t1: '抠图+4×超分保留透明', t2: '跨目录撤销 · 全量出周报', c: ROSE },
    { k: '3 / 3 · 百分比精准 + 合同防漏检', t1: '44.90% 精准统计 + 纠错', t2: '扫描件 & 超 120 页预警', c: C.cyan },
  ][beat];

  return (
    <AbsoluteFill>
      <HookBackdrop a={meta.c} b={VIOLET} />
      <AbsoluteFill style={{ padding: '96px 50px', display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 32 }}>
        <div>
          <div style={{ fontFamily: FONT_MONO, fontSize: 24, color: meta.c, fontWeight: 800 }}>{meta.k}</div>
          <div style={{ fontSize: 64, fontWeight: 900, lineHeight: 1.16, marginTop: 10 }}>
            {meta.t1}
            <br />
            <span style={{ color: meta.c }}>{meta.t2}</span>
          </div>
        </div>

        {/* Beat 0: Live ZH Computer Use + 63ms Esc HUD */}
        {beat === 0 && (
          <>
            <div style={{ position: 'relative', width: 980, height: 551, borderRadius: 24, overflow: 'hidden', border: `2.5px solid ${EMERALD}`, boxShadow: `0 28px 80px rgba(0,0,0,0.78), 0 0 40px ${EMERALD}30`, background: '#070B14', transform: `perspective(1200px) rotateX(${interpolate(local, [0, 64], [2.4, -1.2], clamp)}deg)` }}>
              <HookSheen delay={4} period={64} opacity={0.22} />
              <OffthreadVideo src={staticFile('v1-live-zh/cu_live_clip.mp4')} muted style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
              <div style={{ position: 'absolute', right: 18, bottom: 18, padding: '10px 18px', borderRadius: 999, background: 'rgba(10,16,32,0.92)', border: `2px solid ${ROSE}`, color: '#FECDD3', fontFamily: FONT_MONO, fontSize: 19, fontWeight: 900, boxShadow: `0 0 26px ${ROSE}60`, opacity: interpolate(local, [14, 24], [0, 1], clamp) }}>
                ⚡ Esc 实时急停 · 63 ms · 防重复执行
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 18 }}>
              {[
                ['.layer-switch 切图层', '直切底层 · 自然语言防重复', EMERALD],
                ['63ms Esc + 24px 急停', '实时杀进程 · 沉淀 SKILL.md', ROSE],
              ].map(([k, v, col]) => (
                <div key={k} style={{ position: 'relative', overflow: 'hidden', padding: '24px', borderRadius: 20, background: 'rgba(13,20,36,0.95)', border: `1.5px solid ${col}` }}>
                  <HookSheen delay={8} period={70} opacity={0.14} />
                  <div style={{ fontSize: 30, fontWeight: 900, color: col }}>{k}</div>
                  <div style={{ fontSize: 22, color: C.soft, marginTop: 8 }}>{v}</div>
                </div>
              ))}
            </div>
          </>
        )}

        {/* Beat 1: Live ONNX Volumetric Laser Split-Slider (RMBG-1.4 + 4x Upscale) + Organizer/8s Archive Cards */}
        {beat === 1 && (
          <>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              <div style={{ width: 980, height: 612, borderRadius: 22, overflow: 'hidden', border: `2.5px solid ${ROSE}`, boxShadow: `0 26px 70px rgba(0,0,0,0.75), 0 0 36px ${ROSE}30`, background: '#e2e8f0', backgroundImage: 'linear-gradient(45deg, #cbd5e1 25%, transparent 25%), linear-gradient(-45deg, #cbd5e1 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #cbd5e1 75%), linear-gradient(-45deg, transparent 75%, #cbd5e1 75%)', backgroundSize: '26px 26px', backgroundPosition: '0 0, 0 13px, 13px -13px, -13px 0', position: 'relative' }}>
                <Img src={staticFile('v1-live-zh/ai_rmbg_after.png')} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
                <div style={{ position: 'absolute', inset: 0, clipPath: `inset(0 0 0 ${wipePct}%)` }}>
                  <Img src={staticFile('v1-live-zh/ai_rmbg_before.png')} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
                </div>
                <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${wipePct}%`, width: 72, marginLeft: -36, background: `linear-gradient(90deg, transparent, ${ROSE}55, #FFFFFFCC, ${ROSE}55, transparent)`, pointerEvents: 'none' }} />
                <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${wipePct}%`, width: 5, marginLeft: -2.5, background: '#FFF', boxShadow: `0 0 26px ${ROSE}, 0 0 10px #FFF` }} />
                <div style={{ position: 'absolute', left: 18, top: 18, padding: '8px 16px', borderRadius: 12, background: 'rgba(8,14,28,0.92)', border: `1.5px solid ${ROSE}`, color: ROSE, fontSize: 20, fontWeight: 800 }}>
                  v1.2 本地 ONNX 抠图 + 4×超分保透明
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 18 }}>
                {[
                  ['F8 智能整理', '4 模式预览 · 一键撤销', C.cyan],
                  ['v1.2 可选归档', '关即停 · 换目录可撤 · 全量周报', AMBER],
                ].map(([k, v, col]) => (
                  <div key={k} style={{ position: 'relative', overflow: 'hidden', padding: '24px', borderRadius: 20, background: 'rgba(13,20,36,0.95)', border: `1.5px solid ${col}` }}>
                    <HookSheen delay={8} period={70} opacity={0.14} />
                    <div style={{ fontSize: 30, fontWeight: 900, color: col }}>{k}</div>
                    <div style={{ fontSize: 22, color: C.soft, marginTop: 8 }}>{v}</div>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}

        {/* Beat 2: @1/@2 Cross-Check + Contract Redline Diff Stacked */}
        {beat === 2 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
            <div style={{ position: 'relative', width: 980, height: 551, borderRadius: 22, overflow: 'hidden', border: `2.5px solid ${C.cyan}`, boxShadow: `0 26px 70px rgba(0,0,0,0.75), 0 0 36px ${C.cyan}30`, background: '#070B14' }}>
              <HookSheen delay={4} period={64} opacity={0.22} />
              <Img src={staticFile('v1-live-zh/still_redline.png')} style={{ width: '100%', height: '100%', objectFit: 'contain', transform: `scale(${interpolate(local, [0, 64], [1.0, 1.06], clamp)})` }} />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 18 }}>
              {[
                ['Excel 精准百分比', '44.90%→+44.9% · 可撤销', EMERALD],
                ['PDF 合同防漏检', '扫描件 OCR · 超 120 页提示', VIOLET],
              ].map(([k, v, col]) => (
                <div key={k} style={{ position: 'relative', overflow: 'hidden', padding: '24px', borderRadius: 20, background: 'rgba(13,20,36,0.95)', border: `1.5px solid ${col}` }}>
                  <HookSheen delay={8} period={70} opacity={0.14} />
                  <div style={{ fontSize: 30, fontWeight: 900, color: col }}>{k}</div>
                  <div style={{ fontSize: 22, color: C.soft, marginTop: 8 }}>{v}</div>
                </div>
              ))}
            </div>
          </div>
        )}
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

const Hook9x16Scene3 = () => {
  const frame = useCurrentFrame();
  const w1 = interpolate(frame, [6, 34], [0, 54.17], { ...clamp, easing: easeOut });
  const w2 = interpolate(frame, [18, 46], [0, 75.0], { ...clamp, easing: easeOut });
  const w3 = interpolate(frame, [30, 60], [0, 100.0], { ...clamp, easing: easeOut });

  return (
    <AbsoluteFill>
      <HookBackdrop a={ROSE} b={EMERALD} />
      <AbsoluteFill style={{ padding: '108px 56px', display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 38 }}>
        <div>
          <div style={{ fontFamily: FONT_MONO, fontSize: 23, color: ROSE, fontWeight: 800 }}>QWEN3.5-4B 融合版量化断崖（N=64 门禁）</div>
          <div style={{ fontSize: 64, fontWeight: 900, lineHeight: 1.15, marginTop: 14 }}>
            仅多 0.35 GB 显存
            <br />
            <span style={{ color: EMERALD }}>操控准确率暴涨 +45.83 pp！</span>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 26, padding: '32px 30px', borderRadius: 26, background: 'rgba(11,17,31,0.95)', border: '1.5px solid rgba(148,163,184,0.24)' }}>
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 30, fontWeight: 800, marginBottom: 10 }}>
              <span>IQ2_S (1.65 GB)</span>
              <span style={{ color: ROSE, fontFamily: FONT_MONO }}>{w1.toFixed(2)}%</span>
            </div>
            <div style={{ height: 38, borderRadius: 12, background: 'rgba(30,41,59,0.82)', overflow: 'hidden' }}>
              <div style={{ width: `${w1}%`, height: '100%', background: ROSE }} />
            </div>
          </div>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 30, fontWeight: 800, marginBottom: 10 }}>
              <span>IQ2_M (1.73 GB)</span>
              <span style={{ color: AMBER, fontFamily: FONT_MONO }}>{w2.toFixed(2)}%</span>
            </div>
            <div style={{ height: 38, borderRadius: 12, background: 'rgba(30,41,59,0.82)', overflow: 'hidden' }}>
              <div style={{ width: `${w2}%`, height: '100%', background: AMBER }} />
            </div>
          </div>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 34, fontWeight: 900, marginBottom: 10 }}>
              <span>IQ3_XS (2.00 GB · 推荐)</span>
              <span style={{ color: EMERALD, fontFamily: FONT_MONO }}>{w3.toFixed(2)}%</span>
            </div>
            <div style={{ height: 52, borderRadius: 14, background: 'rgba(30,41,59,0.82)', overflow: 'hidden' }}>
              <div style={{ width: `${w3}%`, height: '100%', background: `linear-gradient(90deg, ${C.cyan}, ${EMERALD})`, boxShadow: `0 0 24px ${EMERALD}88` }} />
            </div>
          </div>

          <div style={{ fontSize: 22, color: C.cyan, fontFamily: FONT_MONO, fontWeight: 700, paddingTop: 6, borderTop: '1px solid rgba(148,163,184,0.18)' }}>
            9B 融合版 IQ3_XS (3.89 GB)：95.83% CU / 98.44% 综合
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20, textAlign: 'center', fontFamily: FONT_MONO }}>
          <div style={{ padding: 24, borderRadius: 20, background: 'rgba(14,22,38,0.94)', border: `1.5px solid ${EMERALD}` }}>
            <div style={{ fontSize: 42, fontWeight: 900, color: EMERALD }}>573 全绿</div>
            <div style={{ fontSize: 21, color: C.soft, marginTop: 6 }}>Win11 单测（含 8 项修复）</div>
          </div>
          <div style={{ padding: 24, borderRadius: 20, background: 'rgba(14,22,38,0.94)', border: `1.5px solid ${C.cyan}` }}>
            <div style={{ fontSize: 42, fontWeight: 900, color: C.cyan }}>194 E2E</div>
            <div style={{ fontSize: 21, color: C.soft, marginTop: 6 }}>4 层黑盒 + 49/49 Hermes</div>
          </div>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

const Hook9x16Scene4 = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const p = spring({ frame, fps, config: { damping: 16, stiffness: 155 } });
  return (
    <AbsoluteFill>
      <HookBackdrop a={EMERALD} b={C.cyan} />
      <AbsoluteFill style={{ padding: '140px 60px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', gap: 38, opacity: p, transform: `scale(${interpolate(p, [0, 1], [0.92, 1], clamp)})` }}>
        <div style={{ fontSize: 82, fontWeight: 900, lineHeight: 1.12 }}>
          指点 ZhiDian
          <br />
          <span style={{ color: EMERALD }}>v1.2 开源发布</span>
        </div>
        <div style={{ fontSize: 33, color: C.soft, lineHeight: 1.52 }}>
          不用显卡，15 秒本地浏览器试玩
          <br />
          自带跨平台无头 MCP &amp; Hermes 插件
        </div>
        <div style={{ position: 'relative', overflow: 'hidden', padding: '24px 40px', borderRadius: 20, background: '#070C17', border: `2.5px solid ${EMERALD}`, boxShadow: `0 0 46px ${EMERALD}55`, fontFamily: FONT_MONO, fontSize: 34, fontWeight: 800, color: EMERALD }}>
          <HookSheen delay={4} period={64} opacity={0.28} />
          npm run demo
        </div>
        <div style={{ fontFamily: FONT_MONO, fontSize: 25, color: C.cyan, fontWeight: 700 }}>
          GitHub: misakamikotoghr-5205/ZhiDian-Open
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
