import React from 'react';
import {
  AbsoluteFill,
  Audio,
  Easing,
  Img,
  interpolate,
  Sequence,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { FONT_MONO, FONT_SANS } from './theme.jsx';

export const C_HOOK_FPS = 30;
export const C_HOOK_FRAMES = 450; // 15.0s exact sync with audio_cinema_15s.mp3

const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' };
const easeInOut = Easing.inOut(Easing.cubic);

const EMERALD = '#34F5C5';
const CYAN = '#38BDF8';
const VIOLET = '#A78BFA';
const ROSE = '#FB7185';
const AMBER = '#F59E0B';
const CRIMSON = '#EF4444';

const CursorSVG = ({ color = '#FFFFFF', glow = '#FFFFFF', size = 40 }) => (
  <svg width={size} height={size} viewBox="0 0 28 28" style={{ filter: `drop-shadow(0 0 12px ${glow})` }}>
    <path d="M5 3 L23 13 L14.5 15.8 L11.5 24 Z" fill={color} stroke="#03060E" strokeWidth="1.8" />
  </svg>
);

const FolderSVG = ({ color = EMERALD, size = 38 }) => (
  <svg width={size} height={size} viewBox="0 0 36 32" style={{ filter: `drop-shadow(0 0 10px ${color}66)` }}>
    <path d="M2 7 C2 4.8 3.8 3 6 3 L13 3 L16 7 L30 7 C32.2 7 34 8.8 34 11 L34 26 C34 28.2 32.2 30 30 30 L6 30 C3.8 30 2 28.2 2 26 Z" fill={`${color}30`} stroke={color} strokeWidth="2.4" />
  </svg>
);

const TrashBin3D = ({ openAngle = 0, glowing = false, size = 210 }) => (
  <svg width={size} height={size * 1.12} viewBox="0 0 240 270" style={{ filter: glowing ? `drop-shadow(0 0 46px ${EMERALD}AA)` : 'drop-shadow(0 28px 50px rgba(0,0,0,0.88))' }}>
    <defs>
      <linearGradient id="hBinM" x1="0" y1="0" x2="1" y2="0.4">
        <stop offset="0%" stopColor="#334155" />
        <stop offset="40%" stopColor="#1E293B" />
        <stop offset="80%" stopColor="#0F172A" />
        <stop offset="100%" stopColor="#1E293B" />
      </linearGradient>
    </defs>
    <ellipse cx="120" cy="86" rx="76" ry="15" fill={glowing ? '#064E3B' : '#020617'} stroke={glowing ? EMERALD : '#475569'} strokeWidth="3" />
    <g style={{ transformOrigin: '196px 80px', transform: `rotate(${openAngle}deg)` }}>
      <ellipse cx="120" cy="76" rx="82" ry="14" fill="#334155" stroke={glowing ? EMERALD : '#94A3B8'} strokeWidth="3" />
      <rect x="92" y="54" width="56" height="16" rx="8" fill="#1E293B" stroke={glowing ? EMERALD : '#94A3B8'} strokeWidth="3" />
    </g>
    <path d="M 44 86 L 62 246 C 64 256 176 256 178 246 L 196 86 C 196 96 44 96 44 86 Z" fill="url(#hBinM)" stroke={glowing ? EMERALD : '#64748B'} strokeWidth="3" />
    {glowing && <ellipse cx="120" cy="88" rx="68" ry="8" fill={EMERALD} opacity="0.88" />}
    <line x1="88" y1="114" x2="94" y2="232" stroke={glowing ? `${EMERALD}88` : 'rgba(148,163,184,0.35)'} strokeWidth="5" strokeLinecap="round" />
    <line x1="120" y1="116" x2="120" y2="236" stroke={glowing ? `${EMERALD}AA` : 'rgba(148,163,184,0.45)'} strokeWidth="5" strokeLinecap="round" />
    <line x1="152" y1="114" x2="146" y2="232" stroke={glowing ? `${EMERALD}88` : 'rgba(148,163,184,0.35)'} strokeWidth="5" strokeLinecap="round" />
  </svg>
);

const SMOOTH_SPRING = { damping: 200, stiffness: 120, overshootClamping: true };

const Stage = ({ a = EMERALD, b = CYAN, danger = 0, children }) => (
  <AbsoluteFill style={{ backgroundColor: '#03060E', overflow: 'hidden', fontFamily: FONT_SANS, color: '#F8FAFC' }}>
    <div style={{ position: 'absolute', inset: -220, background: danger > 0.1 ? `radial-gradient(circle at 50% 45%, rgba(239,68,68,${0.26 * danger}), transparent 55%)` : `radial-gradient(circle at 22% 20%, ${a}28, transparent 48%), radial-gradient(circle at 80% 78%, ${b}22, transparent 50%)`, filter: 'blur(24px)' }} />
    <AbsoluteFill>{children}</AbsoluteFill>
    <div style={{ position: 'absolute', inset: 0, background: 'radial-gradient(ellipse at 50% 50%, transparent 55%, rgba(2,4,10,0.72) 100%)', pointerEvents: 'none' }} />
  </AbsoluteFill>
);

// Beat 1 (0..126f): Full Bloated AI Chat Window Grabbed by Cursor -> Smoothly Dropped into 3D Metallic Trash Bin -> Forged F8 Cursor!
const HookTrashForge = ({ vertical, zh }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const throwP = interpolate(frame, [28, 63], [0, 1], { ...clamp, easing: easeInOut });
  const inBin = frame >= 63;
  const forged = frame >= 94;
  const pop = spring({ frame: Math.max(0, frame - 94), fps, config: SMOOTH_SPRING });

  return (
    <Stage a={inBin ? EMERALD : CRIMSON} b={CYAN} danger={inBin ? 0 : 0.65}>
      <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', padding: vertical ? '0 52px' : '0 90px', textAlign: 'center' }}>
        {!forged ? (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: vertical ? 44 : 26 }}>
            <div style={{ fontSize: vertical ? 76 : 70, fontWeight: 900, lineHeight: 1.12 }}>
              {inBin ? (zh ? '直接扔进垃圾桶！' : 'TRASHED FOR GOOD!') : zh ? '受够臃肿的\nAI 聊天窗口？' : 'Tired of clunky\nAI chat windows?'}
            </div>

            {!inBin && (
              <div style={{ position: 'relative', width: vertical ? 880 : 960, borderRadius: 24, background: 'linear-gradient(160deg, rgba(24,28,42,0.98), rgba(12,15,26,0.99))', border: `3px solid ${CRIMSON}`, boxShadow: '0 34px 86px rgba(0,0,0,0.88)', overflow: 'hidden', textAlign: 'left', transform: `translate3d(${throwP * (vertical ? 120 : 280)}px, ${throwP * 240}px, 0) scale(${1 - throwP * 0.76}) rotate(${throwP * 16}deg)` }}>
                <div style={{ height: 48, padding: '0 22px', background: '#1E2436', borderBottom: '1px solid rgba(148,163,184,0.2)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span style={{ width: 12, height: 12, borderRadius: '50%', background: '#EF4444' }} />
                    <span style={{ width: 12, height: 12, borderRadius: '50%', background: '#F59E0B' }} />
                    <span style={{ fontFamily: FONT_MONO, fontSize: 18, fontWeight: 900, color: '#CBD5E1', marginLeft: 8 }}>
                      {zh ? '传统 AI Agent 聊天窗口' : 'Traditional AI Agent Chat Window'}
                    </span>
                  </div>
                  <span style={{ fontFamily: FONT_MONO, fontSize: 14, color: ROSE }}>CLOUD ONLY</span>
                </div>
                <div style={{ padding: '22px 26px', display: 'flex', flexDirection: 'column', gap: 14, fontFamily: FONT_MONO }}>
                  <div style={{ padding: '14px 18px', borderRadius: 12, background: 'rgba(51,65,85,0.45)', border: '2px dashed #94A3B8', fontSize: 21, color: '#E2E8F0' }}>
                    {zh ? '↑ 正在上传机密文件 48 MB… 12%' : '↑ Uploading confidential.pdf (48 MB)… 12%'}
                  </div>
                  <div style={{ padding: '14px 18px', borderRadius: 12, background: 'rgba(127,29,29,0.92)', border: `2px solid ${CRIMSON}`, fontSize: 21, fontWeight: 900, color: '#FECACA' }}>
                    {zh ? '! 文件超限 · 请复制完整路径并反复切窗' : '! File Too Large · Paste Full Path & Alt-Tab Hell'}
                  </div>
                </div>
                {/* Grabbing White Cursor Locked on Window Title Bar! */}
                <div style={{ position: 'absolute', left: 260, top: 16 }}>
                  <CursorSVG color="#FFFFFF" glow="#FFFFFF" size={44} />
                </div>
              </div>
            )}

            <TrashBin3D openAngle={!inBin && frame > 30 ? 60 : 0} glowing={inBin} size={vertical ? 230 : 195} />
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 30, opacity: pop, transform: `scale(${0.86 + pop * 0.14})` }}>
            <div style={{ padding: '24px 48px', borderRadius: 28, background: 'linear-gradient(180deg, #1E3254, #081224)', border: `4px solid ${EMERALD}`, boxShadow: `0 12px 0 #052620, 0 0 80px ${EMERALD}88`, fontFamily: FONT_MONO, fontSize: 82, fontWeight: 900, color: EMERALD }}>
              F8
            </div>
            <div style={{ fontSize: vertical ? 76 : 74, fontWeight: 900, color: EMERALD, lineHeight: 1.15 }}>
              {zh ? '把 Agent 直接\n融进鼠标里！' : 'Fuse the Agent\nInto Your Cursor!'}
            </div>
          </div>
        )}
      </AbsoluteFill>
    </Stage>
  );
};

// Beat 2 (126..228f): Penetrate Occluded Layer + Curved 24px Physical Shield Stop (ZERO Screen Shake!)
const HookPenetrateStop = ({ vertical, zh }) => {
  const frame = useCurrentFrame();
  const frozen = frame >= 51;
  return (
    <Stage a={EMERALD} b={VIOLET} danger={frozen ? 0.25 : 0}>
      <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', padding: vertical ? '0 50px' : '0 100px', gap: vertical ? 44 : 28, textAlign: 'center' }}>
        <div style={{ fontSize: vertical ? 66 : 64, fontWeight: 900, lineHeight: 1.15 }}>
          {frozen
            ? (zh ? '微移鼠标 24px / 按 Esc\n硬件级瞬间急停！' : 'Nudge 24px or Tap Esc —\nInstant Hardware Stop!')
            : (zh ? '穿透 100% 遮挡窗口\n一句话操控 · 不抢物理鼠' : 'See Through Occluded Windows\n1-Line Control · Zero Hijack')}
        </div>
        {!frozen ? (
          <div style={{ width: vertical ? 920 : 1120, padding: 34, borderRadius: 24, background: 'rgba(10,18,36,0.96)', border: `3px solid ${EMERALD}`, boxShadow: `0 0 48px ${EMERALD}44`, textAlign: 'left', fontFamily: FONT_MONO }}>
            <div style={{ fontSize: 22, color: EMERALD, fontWeight: 900 }}>● Layer #2 · Code · package.json</div>
            <div style={{ fontSize: 38, fontWeight: 900, marginTop: 22 }}>"version": <span style={{ color: EMERALD }}>"1.2.0" ✓</span></div>
            <div style={{ marginTop: 22, padding: '14px 22px', borderRadius: 14, background: 'rgba(24,14,56,0.95)', border: `2px solid ${VIOLET}`, fontSize: 24 }}>
              {zh ? '✦ 已存为可复用技能：一键发版' : '✦ Saved as Reusable Skill: One-Click Release'}
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: 28 }}>
            <div style={{ padding: '20px 34px', borderRadius: 18, background: 'rgba(10,18,36,0.95)', border: `3px solid ${EMERALD}`, fontFamily: FONT_MONO, fontSize: 32, fontWeight: 900, color: EMERALD }}>
              {zh ? '24px / Esc 急停' : '24px / ESC STOP'}
            </div>
            <svg width="46" height="140" viewBox="0 0 46 140" style={{ filter: `drop-shadow(0 0 22px ${EMERALD})` }}>
              <path d="M 36 8 Q 6 70 36 132" fill="none" stroke={EMERALD} strokeWidth="9" strokeLinecap="round" />
              <path d="M 36 8 Q 6 70 36 132" fill="none" stroke="#FFF" strokeWidth="3" strokeLinecap="round" />
            </svg>
            <div style={{ padding: '22px 34px', borderRadius: 18, background: 'rgba(127,29,29,0.95)', border: `3px solid ${ROSE}`, fontSize: 30, fontWeight: 900 }}>
              {zh ? '高危操作 · 已拦截' : 'HIGH-RISK · BLOCKED'}
            </div>
          </div>
        )}
      </AbsoluteFill>
    </Stage>
  );
};

// Beat 3 (228..372f): 3 Clean 1.6s Visual Jaw-Droppers (Tall 9:16 Vertical Hero Framing — ZERO Empty Void!)
const HookThreeShowcase = ({ vertical, zh }) => {
  const frame = useCurrentFrame(); // 0..144f
  const beat = Math.min(2, Math.floor(frame / 48));
  const local = frame - beat * 48;
  const wipe = interpolate(local, [4, 42], [18, 82], { ...clamp, easing: easeInOut });
  const assetDir = zh ? 'v1-live-zh' : 'v1-live-en';

  return (
    <Stage a={[EMERALD, CYAN, AMBER][beat]} b={VIOLET}>
      <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', padding: vertical ? '140px 48px 180px' : '0 90px', gap: vertical ? 44 : 24 }}>
        {/* 1.6s Beat A: Tall 9:16 Hero Crop + Oversized 330px 2.5x Magnifying Loupe! */}
        {beat === 0 && (() => {
          const vw = vertical ? 980 : 1200;
          const vh = vertical ? 960 : 675; // Tall portrait crop on 9:16 so mobile viewers see HUGE detail!
          const lsz = vertical ? 330 : 270;
          const lzm = 2.4;
          const lx = (wipe / 100) * vw;
          const ly = vh * 0.48;
          return (
            <>
              <div style={{ textAlign: 'center' }}>
                <div style={{ fontFamily: FONT_MONO, fontSize: vertical ? 26 : 20, fontWeight: 900, color: EMERALD, marginBottom: 10 }}>
                  {zh ? '● F8 本地离线修图引擎' : '● F8 OFFLINE AI PHOTO STUDIO'}
                </div>
                <div style={{ fontSize: vertical ? 66 : 56, fontWeight: 900, lineHeight: 1.15 }}>
                  {zh ? '离线抠图 · 真 4× 超分 · 去水印' : 'Cutout · True 4× Upscale · De-Watermark'}
                </div>
              </div>
              <div style={{ position: 'relative', width: vw, height: vh, borderRadius: 28, overflow: 'hidden', border: `3px solid ${EMERALD}`, boxShadow: `0 28px 80px rgba(0,0,0,0.85)` }}>
                <Img src={staticFile(`${assetDir}/ai_upscale_after.png`)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                <div style={{ position: 'absolute', inset: 0, clipPath: `inset(0 0 0 ${wipe}%)` }}>
                  <Img src={staticFile(`${assetDir}/ai_upscale_before.png`)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                </div>
                <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${wipe}%`, width: 64, marginLeft: -32, background: `linear-gradient(90deg, transparent, ${EMERALD}66, #FFF, ${EMERALD}66, transparent)` }} />
                {/* Unclipped Loupe + Top Rim Pill (GPU Smooth translate3d!) */}
                <div style={{ position: 'absolute', left: 0, top: 0, width: lsz, height: lsz, transform: `translate3d(${lx - lsz / 2}px, ${ly - lsz / 2}px, 0)`, zIndex: 25 }}>
                  <div style={{ position: 'relative', width: '100%', height: '100%', borderRadius: '50%', overflow: 'hidden', border: `4px solid ${EMERALD}`, boxShadow: `0 18px 54px rgba(0,0,0,0.9), 0 0 38px ${EMERALD}88` }}>
                    <div style={{ position: 'absolute', inset: 0, clipPath: 'inset(0 50% 0 0)' }}>
                      <Img src={staticFile(`${assetDir}/ai_upscale_after.png`)} style={{ position: 'absolute', left: 0, top: 0, width: vw * lzm, height: vh * lzm, transform: `translate3d(${lsz / 2 - lx * lzm}px, ${lsz / 2 - ly * lzm}px, 0)`, objectFit: 'cover', maxWidth: 'none' }} />
                    </div>
                    <div style={{ position: 'absolute', inset: 0, clipPath: 'inset(0 0 0 50%)' }}>
                      <Img src={staticFile(`${assetDir}/ai_upscale_before.png`)} style={{ position: 'absolute', left: 0, top: 0, width: vw * lzm, height: vh * lzm, transform: `translate3d(${lsz / 2 - lx * lzm}px, ${lsz / 2 - ly * lzm}px, 0)`, objectFit: 'cover', maxWidth: 'none' }} />
                    </div>
                    <div style={{ position: 'absolute', left: '50%', top: 0, bottom: 0, width: 3, marginLeft: -1.5, background: '#FFF' }} />
                  </div>
                  <div style={{ position: 'absolute', left: '50%', top: -18, transform: 'translateX(-50%)', padding: '5px 18px', borderRadius: 999, background: '#041214', border: `2px solid ${EMERALD}`, fontFamily: FONT_MONO, fontSize: 18, fontWeight: 900, color: EMERALD, whiteSpace: 'nowrap' }}>
                    4× HD | 2.5×
                  </div>
                </div>
                <div style={{ position: 'absolute', left: 24, top: 24, padding: '10px 20px', borderRadius: 12, background: 'rgba(4,10,22,0.9)', border: `2px solid ${EMERALD}`, fontFamily: FONT_MONO, fontSize: 22, fontWeight: 900, color: EMERALD, zIndex: 35 }}>
                  {zh ? '真 4× 超清画质重建' : 'TRUE 4× SUPER-RESOLUTION'}
                </div>
              </div>
              {vertical && (
                <div style={{ padding: '14px 30px', borderRadius: 999, background: 'rgba(10,18,36,0.92)', border: `2px solid ${CYAN}`, fontFamily: FONT_MONO, fontSize: 24, fontWeight: 900, color: CYAN }}>
                  {zh ? '✦ 全程断网本地运行 · 成品一键插入当前 PPT' : '✦ 100% Offline · Insert Directly into PPT'}
                </div>
              )}
            </>
          );
        })()}

        {/* 1.6s Beat B: @1/@2 Dual-Window -45.0M Catch + Contract Redline & Editable PPT */}
        {beat === 1 && (
          <>
            <div style={{ fontSize: vertical ? 64 : 56, fontWeight: 900, textAlign: 'center' }}>
              {zh ? 'PPT 图表 · 双窗查账 · 合同红线' : 'Editable PPT · @1/@2 Audit · Contract Redline'}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: vertical ? '1fr' : '1fr 1fr', gap: 28, width: vertical ? 960 : 1320 }}>
              <div style={{ padding: 38, borderRadius: 24, background: 'rgba(9,16,32,0.96)', border: `3px solid ${EMERALD}` }}>
                <div style={{ fontFamily: FONT_MONO, fontSize: 24, color: EMERALD, fontWeight: 900 }}>@1 Excel × @2 Word</div>
                <div style={{ fontFamily: FONT_MONO, fontSize: 58, fontWeight: 900, marginTop: 22 }}>294.8 vs <span style={{ color: ROSE }}>249.8</span></div>
                <div style={{ marginTop: 22, padding: '14px 20px', borderRadius: 14, background: `${AMBER}24`, border: `2px solid ${AMBER}`, fontFamily: FONT_MONO, fontSize: 26, fontWeight: 900, color: '#FDE68A' }}>
                  {zh ? '! AI 光标直指少计 -45.0 万' : '! -$45.0M Discrepancy Pinpointed'}
                </div>
              </div>
              <div style={{ padding: 38, borderRadius: 24, background: 'rgba(9,16,32,0.96)', border: `3px solid ${ROSE}` }}>
                <div style={{ fontFamily: FONT_MONO, fontSize: 24, color: ROSE, fontWeight: 900 }}>{zh ? '合同红线高危分级' : 'Contract Risk Redline'}</div>
                <div style={{ fontFamily: FONT_MONO, fontSize: 34, fontWeight: 900, color: '#FECACA', marginTop: 26 }}>
                  {zh ? '高危 · 违约金：5% → 15%' : 'HIGH · Damages: 5% → 15%'}
                </div>
                <div style={{ fontFamily: FONT_MONO, fontSize: 24, color: EMERALD, fontWeight: 900, marginTop: 26 }}>
                  {zh ? '✦ 直出原生可编辑 PPT 与评审报告' : '✦ Export Editable PPT & Risk Report'}
                </div>
              </div>
            </div>
          </>
        )}

        {/* 1.6s Beat C: F8 4-Mode Magnetic File Sort + Auto-Archive Weekly PPT (Custom SVG Folders!) */}
        {beat === 2 && (
          <>
            <div style={{ fontSize: vertical ? 64 : 56, fontWeight: 900, textAlign: 'center' }}>
              {zh ? 'F8 磁吸整理 · 归档秒出周报 PPT' : 'F8 Magnetic File Sort · Auto-Archive Digest'}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 26, width: vertical ? 960 : 1240 }}>
              {(zh ? ['合同协议', '财务报表', '产品文档', '设计素材'] : ['Contracts', 'Finance', 'Docs', 'Media']).map((lbl, i) => {
                const col = [EMERALD, CYAN, VIOLET, AMBER][i];
                return (
                  <div key={i} style={{ padding: '40px 28px', borderRadius: 24, background: 'rgba(10,18,36,0.96)', border: `3px solid ${col}`, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16, boxShadow: `0 0 34px ${col}38` }}>
                    <FolderSVG color={col} size={48} />
                    <span style={{ fontFamily: FONT_MONO, fontSize: 32, fontWeight: 900 }}>{lbl}</span>
                  </div>
                );
              })}
            </div>
            <div style={{ fontFamily: FONT_MONO, fontSize: 26, fontWeight: 900, color: EMERALD, textAlign: 'center' }}>
              {zh ? '↺ 一键撤销整理 · 关闭文档 8 秒归档 · 一键出周报 PPT' : '↺ 1-Click Undo · 8s Auto-Archive · Weekly Digest PPT'}
            </div>
          </>
        )}
      </AbsoluteFill>
    </Stage>
  );
};

// Beat 4 (372..450f): Clean Billboard Finale!
const HookFinale = ({ vertical, zh }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const p = spring({ frame, fps, config: SMOOTH_SPRING });
  return (
    <Stage a={EMERALD} b={CYAN}>
      <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', padding: vertical ? '0 54px' : '0 100px', gap: vertical ? 36 : 24, textAlign: 'center', opacity: p, transform: `scale(${interpolate(p, [0, 1], [0.9, 1], clamp)})` }}>
        <div style={{ fontSize: vertical ? 88 : 92, fontWeight: 900, background: `linear-gradient(92deg, #FFF, ${EMERALD}, ${CYAN})`, WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>
          {zh ? '指点 ZhiDian v1.2' : 'ZhiDian v1.2'}
        </div>
        <div style={{ fontSize: vertical ? 40 : 38, fontWeight: 900, color: '#F8FAFC' }}>
          {zh ? '扔掉聊天框，把 AI Agent 装进鼠标。' : 'Trash the chat box. Your cursor is the AI Agent.'}
        </div>
        <div style={{ padding: '22px 48px', borderRadius: 18, background: '#070C17', border: `3px solid ${EMERALD}`, boxShadow: `0 0 54px ${EMERALD}55`, fontFamily: FONT_MONO, fontSize: 38, fontWeight: 900, color: EMERALD }}>
          $ npm run demo
        </div>
        <div style={{ fontFamily: FONT_MONO, fontSize: vertical ? 26 : 24, color: CYAN, fontWeight: 800 }}>
          {zh ? '100% 本地离线 · 15 秒免显卡试玩 · Apache-2.0 开源' : '100% Offline · 15s Zero-GPU Demo · Apache-2.0'}
        </div>
      </AbsoluteFill>
    </Stage>
  );
};

const CinemaHookCore = ({ vertical = false, zh = false }) => (
  <AbsoluteFill style={{ backgroundColor: '#03060E' }}>
    <Audio src={staticFile(`${zh ? 'v1-live-zh' : 'v1-live-en'}/audio_cinema_15s.mp3`)} volume={1.0} />
    <Sequence from={0} durationInFrames={126}><HookTrashForge vertical={vertical} zh={zh} /></Sequence>
    <Sequence from={126} durationInFrames={102}><HookPenetrateStop vertical={vertical} zh={zh} /></Sequence>
    <Sequence from={228} durationInFrames={144}><HookThreeShowcase vertical={vertical} zh={zh} /></Sequence>
    <Sequence from={372} durationInFrames={78}><HookFinale vertical={vertical} zh={zh} /></Sequence>
  </AbsoluteFill>
);

export const V12CinemaHook16x9 = () => <CinemaHookCore vertical={false} zh={false} />;
export const V12CinemaHook9x16 = () => <CinemaHookCore vertical={true} zh={true} />;
