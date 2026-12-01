import React from 'react';
import {
  AbsoluteFill,
  Audio,
  Easing,
  Img,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { TransitionSeries, linearTiming, springTiming } from '@remotion/transitions';
import { fade } from '@remotion/transitions/fade';
import { slide } from '@remotion/transitions/slide';
import { wipe } from '@remotion/transitions/wipe';
import { C, FONT_MONO, FONT_SANS, AnimatedCounter, BentoCard, clamp, easeOut } from './theme.jsx';

export const V06_FPS = 30;
const T_OVERLAP = 15;
const SCENE_DURS = [145, 315, 285, 255, 315, 255, 285, 170];
export const V06_TOTAL_FRAMES = SCENE_DURS.reduce((a, b) => a + b, 0) - T_OVERLAP * (SCENE_DURS.length - 1); // 1920 frames = 64.0s

const VIOLET = '#A78BFA';
const BLUE = '#60A5FA';

const CHAPTER_LABELS = [
  { id: '00', name: 'v0.6 总览' },
  { id: '01', name: '识图层 · Computer Use' },
  { id: '02', name: '框选智能整理' },
  { id: '03', name: '运行关闭自动归档' },
  { id: '04', name: 'ONNX AI 修图' },
  { id: '05', name: '办公 & 6大Skills' },
  { id: '06', name: '模型瘦身 & 3卡Colab' },
  { id: '07', name: '交付总结' },
];

// ------------------------------------------------------------------ Shared Visual Primitives

const PointerLogo = ({ size = 64, glow = C.mint }) => (
  <svg width={size} height={size} viewBox="0 0 64 64" style={{ filter: `drop-shadow(0 0 18px ${glow}99)` }}>
    <defs>
      <linearGradient id="zdPtr" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor={C.mint} />
        <stop offset="55%" stopColor={C.cyan} />
        <stop offset="100%" stopColor={VIOLET} />
      </linearGradient>
    </defs>
    <rect x="4" y="4" width="56" height="56" rx="16" fill="rgba(12, 18, 32, 0.92)" stroke="url(#zdPtr)" strokeWidth="2.4" />
    <path d="M18 15 L48 27.5 L34.5 33.2 L29 47 Z" fill="url(#zdPtr)" stroke="#050811" strokeWidth="1.6" strokeLinejoin="round" />
    <circle cx="45" cy="45" r="5" fill={C.mint} />
  </svg>
);

const AmbientBackdrop = ({ accentA = C.mint, accentB = C.cyan }) => {
  const frame = useCurrentFrame();
  const driftA = Math.sin(frame * 0.025) * 40;
  const driftB = Math.cos(frame * 0.02) * 36;
  return (
    <AbsoluteFill
      style={{
        zIndex: 0,
        backgroundColor: '#050811',
        backgroundImage: `
          radial-gradient(920px 580px at ${16 + driftA * 0.12}% ${12 + driftB * 0.12}%, ${accentA}1e, transparent 62%),
          radial-gradient(880px 560px at ${84 - driftB * 0.12}% ${86 - driftA * 0.12}%, ${accentB}1e, transparent 62%),
          linear-gradient(rgba(148,163,184,0.035) 1px, transparent 1px),
          linear-gradient(90deg, rgba(148,163,184,0.035) 1px, transparent 1px)
        `,
        backgroundSize: '100% 100%, 100% 100%, 48px 48px, 48px 48px',
      }}
    />
  );
};

/** Guaranteed foreground layer above AmbientBackdrop with clean padding & flex column layout. */
const SceneShell = ({ accentA, accentB, children }) => (
  <AbsoluteFill style={{ fontFamily: FONT_SANS, color: C.text }}>
    <AmbientBackdrop accentA={accentA} accentB={accentB} />
    <AbsoluteFill
      style={{
        zIndex: 1,
        padding: '24px 38px 56px',
        display: 'flex',
        flexDirection: 'column',
        gap: 16,
      }}
    >
      {children}
    </AbsoluteFill>
  </AbsoluteFill>
);

const SceneHeader = ({ idx, badge, title, accent = C.mint, rightTag = 'ZhiDian v0.6.0 Live' }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const p = spring({ frame, fps, config: { damping: 18, stiffness: 140, mass: 0.8 } });
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 18,
        flexShrink: 0,
        opacity: p,
        transform: `translateY(${interpolate(p, [0, 1], [-16, 0], clamp)}px)`,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
        <div
          style={{
            padding: '7px 15px',
            borderRadius: 999,
            background: `${accent}20`,
            border: `1.5px solid ${accent}bb`,
            color: accent,
            fontFamily: FONT_MONO,
            fontSize: 15,
            fontWeight: 800,
            letterSpacing: 0.6,
            boxShadow: `0 0 22px ${accent}33`,
            whiteSpace: 'nowrap',
          }}
        >
          {idx} · {badge}
        </div>
        <div style={{ fontSize: 22.5, fontWeight: 800, color: C.text, letterSpacing: -0.3 }}>{title}</div>
      </div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          padding: '6px 14px',
          borderRadius: 999,
          background: 'rgba(12, 18, 32, 0.9)',
          border: `1px solid ${C.lineStrong}`,
          fontSize: 13.5,
          fontWeight: 700,
          color: C.soft,
          fontFamily: FONT_MONO,
          whiteSpace: 'nowrap',
        }}
      >
        <span style={{ width: 8, height: 8, borderRadius: '50%', background: accent, boxShadow: `0 0 10px ${accent}` }} />
        {rightTag}
      </div>
    </div>
  );
};

const StepBar = ({ steps, activeIdx, accent = C.mint, caption }) => (
  <div
    style={{
      position: 'relative',
      flexShrink: 0,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 18,
      padding: '13px 20px',
      borderRadius: 16,
      background: 'rgba(11, 17, 30, 0.94)',
      border: `1.5px solid ${accent}55`,
      boxShadow: `0 12px 32px rgba(0,0,0,0.45), 0 0 20px ${accent}14`,
    }}
  >
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, flex: 1, minWidth: 0 }}>
      <span
        style={{
          padding: '4px 11px',
          borderRadius: 8,
          background: `${accent}26`,
          color: accent,
          fontFamily: FONT_MONO,
          fontSize: 13.5,
          fontWeight: 900,
          flexShrink: 0,
        }}
      >
        STEP {activeIdx + 1}/{steps.length}
      </span>
      <span style={{ fontSize: 17.5, fontWeight: 700, color: C.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
        {caption}
      </span>
    </div>
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
      {steps.map((_s, i) => (
        <div
          key={i}
          style={{
            height: 7,
            width: i === activeIdx ? 40 : 16,
            borderRadius: 999,
            background: i === activeIdx ? accent : i < activeIdx ? `${accent}66` : 'rgba(148,163,184,0.25)',
            boxShadow: i === activeIdx ? `0 0 12px ${accent}` : 'none',
          }}
        />
      ))}
    </div>
  </div>
);

/** Uncropped, aspect-exact 1440x860 desktop monitor frame with crossfade & gentle micro-zoom */
const ScreenStage = ({ frames, totalFrames, accent = C.mint, overlay = null }) => {
  const frame = useCurrentFrame();
  const n = frames.length;
  const seg = totalFrames / n;
  const idx = Math.min(n - 1, Math.floor(frame / seg));
  const local = frame - idx * seg;
  const fadePrev = idx > 0 ? interpolate(local, [0, 10], [1, 0], clamp) : 0;
  const zoom = interpolate(local, [0, seg], [1.0, 1.015], { ...clamp, easing: easeOut });
  const cur = frames[idx];
  const prev = idx > 0 ? frames[idx - 1] : null;

  return (
    <div
      style={{
        position: 'relative',
        flex: 1,
        minHeight: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 20,
        overflow: 'hidden',
        border: `1.5px solid ${accent}66`,
        background: '#070d1e',
        boxShadow: `0 26px 64px rgba(0,0,0,0.65), 0 0 38px ${accent}1a`,
      }}
    >
      {/* Inner 1440:860 exact aspect wrapper so overlay coordinates align pixel-for-pixel! */}
      <div style={{ position: 'relative', width: '100%', aspectRatio: '1440 / 860', maxHeight: '100%', overflow: 'hidden' }}>
        <Img
          src={staticFile(`v06-demo/${cur.file}`)}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'contain',
            transform: `scale(${zoom})`,
            transformOrigin: cur.origin || '50% 50%',
          }}
        />
        {prev && fadePrev > 0.01 && (
          <Img
            src={staticFile(`v06-demo/${prev.file}`)}
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              objectFit: 'contain',
              opacity: fadePrev,
            }}
          />
        )}
        {overlay && overlay({ idx, local, seg, frame })}
      </div>
    </div>
  );
};

// ------------------------------------------------------------------ SCENE 0: Kinetic Intro
const SceneIntro = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const logoSpring = spring({ frame: Math.max(0, frame - 4), fps, config: { damping: 14, stiffness: 120 } });
  const titleSpring = spring({ frame: Math.max(0, frame - 16), fps, config: { damping: 18, stiffness: 130 } });
  const subSpring = spring({ frame: Math.max(0, frame - 28), fps, config: { damping: 18, stiffness: 130 } });
  const ringScale = interpolate(frame, [6, 56], [0.6, 2.3], { ...clamp, easing: easeOut });
  const ringOp = interpolate(frame, [6, 20, 56], [0, 0.55, 0], clamp);

  const pills = [
    { t: '截图自动识图层进程', c: C.mint },
    { t: '混合 Computer Use', c: VIOLET },
    { t: '框选文件智能整理', c: C.cyan },
    { t: '关闭 8s 自动归档', c: C.amber },
    { t: '6 套标准 Skills', c: C.mint },
    { t: '本地 ONNX AI 修图', c: C.coral },
  ];

  return (
    <SceneShell accentA={C.mint} accentB={VIOLET}>
      <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 22 }}>
        <div style={{ position: 'relative', display: 'grid', placeItems: 'center' }}>
          <div
            style={{
              position: 'absolute',
              width: 118,
              height: 118,
              borderRadius: '50%',
              border: `2px solid ${C.mint}`,
              transform: `scale(${ringScale})`,
              opacity: ringOp,
            }}
          />
          <div style={{ transform: `scale(${logoSpring}) rotate(${interpolate(logoSpring, [0, 1], [-18, 0], clamp)}deg)` }}>
            <PointerLogo size={108} glow={C.mint} />
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 20,
            opacity: titleSpring,
            transform: `translateY(${interpolate(titleSpring, [0, 1], [34, 0], clamp)}px)`,
          }}
        >
          <span
            style={{
              fontSize: 92,
              fontWeight: 900,
              letterSpacing: -2.5,
              background: `linear-gradient(125deg, #FFFFFF 0%, ${C.mint} 52%, ${C.cyan} 100%)`,
              WebkitBackgroundClip: 'text',
              WebkitTextFillColor: 'transparent',
            }}
          >
            指点 ZhiDian
          </span>
          <span
            style={{
              fontSize: 34,
              fontWeight: 900,
              fontFamily: FONT_MONO,
              padding: '10px 22px',
              borderRadius: 18,
              background: 'linear-gradient(135deg, rgba(52,245,197,0.22), rgba(167,139,250,0.26))',
              border: `2px solid ${C.mint}`,
              color: C.mint,
              boxShadow: `0 0 36px ${C.mint}44`,
            }}
          >
            v0.6.0
          </span>
        </div>

        <div
          style={{
            fontSize: 30,
            fontWeight: 600,
            color: C.soft,
            letterSpacing: 0.4,
            opacity: subSpring,
            transform: `translateY(${interpolate(subSpring, [0, 1], [20, 0], clamp)}px)`,
          }}
        >
          全功能实机操作演示 · 视觉图层识进程 × 安全桌面操控 × 智能整理归档 × ONNX AI 修图
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 14, maxWidth: 1280, marginTop: 12 }}>
          {pills.map((pill, i) => {
            const sp = spring({ frame: Math.max(0, frame - 38 - i * 5), fps, config: { damping: 16, stiffness: 150 } });
            return (
              <div
                key={pill.t}
                style={{
                  padding: '11px 22px',
                  borderRadius: 999,
                  background: `${pill.c}1a`,
                  border: `1.5px solid ${pill.c}88`,
                  color: C.text,
                  fontSize: 19,
                  fontWeight: 700,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  opacity: sp,
                  transform: `translateY(${interpolate(sp, [0, 1], [24, 0], clamp)}px) scale(${interpolate(sp, [0, 1], [0.9, 1], clamp)})`,
                  boxShadow: `0 10px 26px ${pill.c}22`,
                }}
              >
                <span style={{ width: 9, height: 9, borderRadius: '50%', background: pill.c, boxShadow: `0 0 10px ${pill.c}` }} />
                {pill.t}
              </div>
            );
          })}
        </div>

        <div
          style={{
            marginTop: 18,
            padding: '9px 22px',
            borderRadius: 999,
            background: 'rgba(15,23,42,0.82)',
            border: `1px solid ${C.lineStrong}`,
            fontSize: 15,
            color: C.soft,
            fontFamily: FONT_MONO,
            opacity: interpolate(frame, [66, 84], [0, 1], clamp),
          }}
        >
          已彻底移除语音操控 &amp; 旧 0.8B 权重 · 100% 纯虚构演示数据 · 357 项单测全绿
        </div>
      </div>
    </SceneShell>
  );
};

// ------------------------------------------------------------------ SCENE 1: Layer Recognition + Computer Use
const SceneLayersCU = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const dur = SCENE_DURS[1];
  const frames = [
    { file: 'v06_s1_01_desktop_layers.png', caption: '后台实时截取全屏 → 多尺度像素模板匹配定位小图区域', origin: '65% 40%' },
    { file: 'v06_s1_02_layer_identified.png', caption: 'Z-order 遮挡求解自动过滤前景「云溪计算器」，精准锁定 Code (PID 4210)', origin: '25% 45%' },
    { file: 'v06_s1_03_cu_preview.png', caption: '视觉安全闭环：#aicursor 飞向目标「保存」按钮落点，单步确认再动手', origin: '72% 28%' },
    { file: 'v06_s1_04_cu_executed.png', caption: 'UIA 精准触发保存成功 · 支持可选自主循环（Esc / 鼠标移动 >24px 即刻急停）', origin: '72% 28%' },
  ];
  const seg = dur / frames.length;
  const activeIdx = Math.min(frames.length - 1, Math.floor(frame / seg));
  const explode = spring({ frame: Math.max(0, frame - 18), fps, config: { damping: 16, stiffness: 110 } });

  const layers = [
    { z: 'Layer #0', app: 'Zhidian Overlay (PID 9001)', tag: '自动排除自身', color: C.dim, strike: true, hit: false },
    { z: 'Layer #1', app: '云溪计算器 (PID 1890)', tag: '前景遮挡已扣除', color: C.amber, strike: false, hit: false },
    { z: 'Layer #2', app: 'Code · 星辰编辑器 (PID 4210)', tag: '✓ 命中目标 99%', color: C.mint, strike: false, hit: true },
  ];

  return (
    <SceneShell accentA={C.mint} accentB={VIOLET}>
      <SceneHeader idx="01" badge="自动识别图层进程 & Computer Use" title="小图比对后台全屏 → Z-order 反查进程 → UIA / SendInput 视觉安全操控" accent={C.mint} />

      <div style={{ flex: 1, display: 'flex', gap: 22, minHeight: 0 }}>
        <div style={{ flex: 2.05, display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0, minHeight: 0 }}>
          <ScreenStage
            frames={frames}
            totalFrames={dur}
            accent={activeIdx >= 2 ? VIOLET : C.mint}
            overlay={({ idx, local, seg }) => (
              <>
                {idx === 0 && (
                  <div
                    style={{
                      position: 'absolute',
                      left: '44%',
                      right: '8%',
                      top: `${interpolate(local, [0, seg], [13, 61], clamp)}%`,
                      height: 3.5,
                      background: `linear-gradient(90deg, transparent, ${C.mint}, ${C.cyan}, transparent)`,
                      boxShadow: `0 0 24px ${C.mint}`,
                    }}
                  />
                )}
                {idx === 2 && (
                  <div
                    style={{
                      position: 'absolute',
                      left: '89.6%',
                      top: '17.4%',
                      width: 72,
                      height: 44,
                      marginLeft: -36,
                      marginTop: -22,
                      borderRadius: 12,
                      border: `3px solid ${VIOLET}`,
                      transform: `scale(${1 + 0.14 * Math.sin(local * 0.35)})`,
                      boxShadow: `0 0 28px ${VIOLET}`,
                    }}
                  />
                )}
              </>
            )}
          />
          <StepBar steps={frames} activeIdx={activeIdx} accent={activeIdx >= 2 ? VIOLET : C.mint} caption={frames[activeIdx].caption} />
        </div>

        <div style={{ flex: 0.9, display: 'flex', flexDirection: 'column', gap: 16, minHeight: 0 }}>
          <BentoCard elevated glow="mint" padding={22} style={{ flex: 1.15, display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div>
              <div style={{ fontSize: 12.5, fontFamily: FONT_MONO, color: C.mint, fontWeight: 800, letterSpacing: 1 }}>3D WINDOW Z-ORDER SOLVER</div>
              <div style={{ fontSize: 21, fontWeight: 800, marginTop: 4 }}>实时窗口图层遮挡剥离</div>
              <div style={{ fontSize: 13.5, color: C.muted, marginTop: 4 }}>EnumWindows + DWMWA_CLOAKED 精确扣减前景重叠区</div>
            </div>

            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 13, perspective: 700 }}>
              {layers.map((l, i) => {
                const offset = interpolate(explode, [0, 1], [0, (i - 1) * 4], clamp);
                const isActive = l.hit && activeIdx >= 1;
                return (
                  <div
                    key={l.z}
                    style={{
                      padding: '15px 16px',
                      borderRadius: 14,
                      background: isActive ? 'rgba(52, 245, 197, 0.15)' : 'rgba(15, 23, 42, 0.85)',
                      border: `1.5px solid ${isActive ? C.mint : l.color + '55'}`,
                      transform: `rotateX(${interpolate(explode, [0, 1], [0, 7], clamp)}deg) translateY(${offset}px)`,
                      boxShadow: isActive ? `0 0 28px ${C.mint}36` : 'none',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                      <span style={{ fontFamily: FONT_MONO, fontSize: 12.5, fontWeight: 800, color: l.color }}>{l.z}</span>
                      <span style={{ fontSize: 12, fontWeight: 800, padding: '3px 9px', borderRadius: 999, background: `${l.color}24`, color: l.color }}>{l.tag}</span>
                    </div>
                    <div style={{ fontSize: 16, fontWeight: 800, textDecoration: l.strike ? 'line-through' : 'none', opacity: l.strike ? 0.55 : 1 }}>{l.app}</div>
                  </div>
                );
              })}
            </div>
          </BentoCard>

          <BentoCard elevated glow="cyan" padding={22} style={{ flex: 0.9, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div>
              <div style={{ fontSize: 12.5, fontFamily: FONT_MONO, color: VIOLET, fontWeight: 800, letterSpacing: 1 }}>HYBRID SAFETY LOOP</div>
              <div style={{ fontSize: 21, fontWeight: 800, marginTop: 4 }}>双引擎安全操控护栏</div>
            </div>
            <div style={{ flex: 1, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              {[
                { k: '引擎优先', v: 'Windows UIA', desc: '原生控件无偏移', c: VIOLET },
                { k: '回退操控', v: 'SendInput 锁界', desc: '绝不越出窗口框', c: C.cyan },
                { k: '默认策略', v: '落点单步确认', desc: '紫箭头预览再点击', c: C.mint },
                { k: '双保险急停', v: 'Esc / 鼠标>24px', desc: '物理接管即刻中止', c: C.coral },
              ].map((m) => (
                <div key={m.k} style={{ padding: '12px 13px', borderRadius: 13, background: 'rgba(15,23,42,0.78)', border: `1px solid ${m.c}48`, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                  <div style={{ fontSize: 11.5, color: C.muted }}>{m.k}</div>
                  <div style={{ fontSize: 15.5, fontWeight: 900, color: m.c, marginTop: 3 }}>{m.v}</div>
                  <div style={{ fontSize: 11.5, color: C.soft, marginTop: 3 }}>{m.desc}</div>
                </div>
              ))}
            </div>
          </BentoCard>
        </div>
      </div>
    </SceneShell>
  );
};

// ------------------------------------------------------------------ SCENE 2: Box-Select File Auto-Organize
const SceneOrganize = () => {
  const frame = useCurrentFrame();
  const dur = SCENE_DURS[2];
  const frames = [
    { file: 'v06_s2_01_drag_files.png', caption: '按 F8 左键拖拽框选桌面 6 个杂乱文件图标', origin: '24% 35%' },
    { file: 'v06_s2_02_context_resolved.png', caption: '操作系统确认 6 份真实路径 → 顶部高亮「智能整理这 6 个文件」', origin: '36% 35%' },
    { file: 'v06_s2_03_org_preview.png', caption: '打开 #orgcard 预览树：支持逐项勾选与 9 分类下拉覆盖', origin: '42% 38%' },
    { file: 'v06_s2_04_org_done.png', caption: '防覆盖安全归类至 6 个中文目录 · 持久化回滚清单支持一键撤销', origin: '24% 35%' },
  ];
  const seg = dur / frames.length;
  const activeIdx = Math.min(frames.length - 1, Math.floor(frame / seg));

  const cats = [
    { name: '合同协议', hit: true, sample: '采购合同.docx', c: BLUE },
    { name: '财务表格', hit: true, sample: '报销表.xlsx', c: C.mint },
    { name: '汇报演示', hit: true, sample: '路演方案.pptx', c: C.amber },
    { name: '文档资料', hit: false, sample: '纪要 / 报告', c: C.muted },
    { name: '图片素材', hit: true, sample: '首页海报.png', c: VIOLET },
    { name: '音视频', hit: false, sample: '录屏 / 音频', c: C.muted },
    { name: '代码开发', hit: true, sample: 'matcher.py', c: C.cyan },
    { name: '压缩与安装包', hit: true, sample: '安装包.zip', c: '#FACC15' },
    { name: '其他', hit: false, sample: '兜底目录', c: C.dim },
  ];

  return (
    <SceneShell accentA={C.cyan} accentB={C.mint}>
      <SceneHeader idx="02" badge="框选文件智能整理" title="规则快路径 + 歧义文件名模型兜底 → 9 分类预览确认 → 防覆盖移动 & 一键撤销" accent={C.cyan} />

      <div style={{ flex: 1, display: 'flex', gap: 22, minHeight: 0 }}>
        <div style={{ flex: 2.05, display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0, minHeight: 0 }}>
          <ScreenStage frames={frames} totalFrames={dur} accent={C.cyan} />
          <StepBar steps={frames} activeIdx={activeIdx} accent={C.cyan} caption={frames[activeIdx].caption} />
        </div>

        <div style={{ flex: 0.9, display: 'flex', flexDirection: 'column', gap: 16, minHeight: 0 }}>
          <BentoCard elevated glow="cyan" padding={22} style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div>
              <div style={{ fontSize: 12.5, fontFamily: FONT_MONO, color: C.cyan, fontWeight: 800, letterSpacing: 1 }}>9 STANDARD CATEGORIES</div>
              <div style={{ fontSize: 21, fontWeight: 800, marginTop: 4 }}>实时混合分类命中矩阵</div>
              <div style={{ fontSize: 13.5, color: C.muted, marginTop: 4 }}>扩展名 + 关键词 + 900 字摘录秒级判定，歧义再走本地模型</div>
            </div>

            <div style={{ flex: 1, display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 11, alignContent: 'center' }}>
              {cats.map((cat, idx) => {
                const lit = cat.hit && activeIdx >= 2;
                const pulse = lit && activeIdx === 3 ? 1 + 0.03 * Math.sin(frame * 0.25 + idx) : 1;
                return (
                  <div
                    key={cat.name}
                    style={{
                      padding: '15px 11px',
                      borderRadius: 13,
                      background: lit ? `${cat.c}24` : 'rgba(15,23,42,0.72)',
                      border: `1.5px solid ${lit ? cat.c : 'rgba(148,163,184,0.18)'}`,
                      transform: `scale(${pulse})`,
                      boxShadow: lit ? `0 0 20px ${cat.c}30` : 'none',
                    }}
                  >
                    <div style={{ fontSize: 15, fontWeight: 800, color: lit ? C.text : C.muted }}>{cat.name}</div>
                    <div style={{ fontSize: 11.5, color: lit ? cat.c : C.dim, marginTop: 6, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {lit ? `✓ ${cat.sample}` : cat.sample}
                    </div>
                  </div>
                );
              })}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ padding: '12px 14px', borderRadius: 12, background: 'rgba(52,245,197,0.12)', border: `1px solid ${C.mint}55`, fontSize: 13.5, fontWeight: 700, color: C.mint }}>
                ✓ 重名自动编号 (2) · 跨分区 EXDEV 校验 · 绝不覆盖原文件
              </div>
              <div style={{ padding: '12px 14px', borderRadius: 12, background: 'rgba(56,189,248,0.12)', border: `1px solid ${C.cyan}55`, fontSize: 13.5, fontWeight: 800, color: C.cyan }}>
                ↶ 持久化回滚事务清单 · 支持 1-Click 一键撤销还原
              </div>
            </div>
          </BentoCard>
        </div>
      </div>
    </SceneShell>
  );
};

// ------------------------------------------------------------------ SCENE 3: Active Running Files & Auto-Archive
const SceneAutoArchive = () => {
  const frame = useCurrentFrame();
  const dur = SCENE_DURS[3];
  const frames = [
    { file: 'v06_s3_01_active_pill.png', caption: '后台实时监测活动文档（Office COM 只附着不拉起）→ 悬浮胶囊显示实时分类', origin: '42% 52%' },
    { file: 'v06_s3_02_archive_countdown.png', caption: '文档关闭并确认文件锁释放 → 右下角弹出 8 秒非打扰倒计时条（可改分类 / 取消）', origin: '85% 88%' },
    { file: 'v06_s3_03_archive_done.png', caption: '自动归档至 ZhidianArchive/财务表格/2026-11/ · 持久化账本一键撤回', origin: '60% 60%' },
  ];
  const seg = dur / frames.length;
  const activeIdx = Math.min(frames.length - 1, Math.floor(frame / seg));

  const cdProgress = activeIdx === 0 ? 0 : activeIdx === 1 ? interpolate(frame - seg, [0, seg], [0, 0.85], clamp) : 1;
  const secLeft = activeIdx === 0 ? 8 : activeIdx === 1 ? Math.max(1, Math.ceil(8 * (1 - cdProgress))) : 0;
  const r = 50;
  const circ = 2 * Math.PI * r;

  return (
    <SceneShell accentA={C.amber} accentB={C.mint}>
      <SceneHeader idx="03" badge="运行文档分类 & 关闭自动归档" title="编辑中实时识别文档分类 → 关闭释放文件锁后 8 秒倒计时归档" accent={C.amber} />

      <div style={{ flex: 1, display: 'flex', gap: 22, minHeight: 0 }}>
        <div style={{ flex: 2.05, display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0, minHeight: 0 }}>
          <ScreenStage frames={frames} totalFrames={dur} accent={C.amber} />
          <StepBar steps={frames} activeIdx={activeIdx} accent={C.amber} caption={frames[activeIdx].caption} />
        </div>

        <div style={{ flex: 0.9, display: 'flex', flexDirection: 'column', gap: 16, minHeight: 0 }}>
          <BentoCard elevated glow="amber" padding={22} style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 18 }}>
            <div>
              <div style={{ fontSize: 12.5, fontFamily: FONT_MONO, color: C.amber, fontWeight: 800, letterSpacing: 1 }}>CLOSE-TRIGGERED ARCHIVER</div>
              <div style={{ fontSize: 21, fontWeight: 800, marginTop: 4 }}>零打扰关闭归档闭环</div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 18, padding: '18px 16px', borderRadius: 16, background: 'rgba(15,23,42,0.85)', border: `1.5px solid ${activeIdx === 2 ? C.mint : C.amber}55` }}>
              <svg width="120" height="120" viewBox="0 0 120 120" style={{ flexShrink: 0 }}>
                <circle cx="60" cy="60" r={r} fill="none" stroke="rgba(148,163,184,0.2)" strokeWidth="9" />
                <circle
                  cx="60"
                  cy="60"
                  r={r}
                  fill="none"
                  stroke={activeIdx === 2 ? C.mint : C.amber}
                  strokeWidth="9"
                  strokeLinecap="round"
                  strokeDasharray={circ}
                  strokeDashoffset={circ * (1 - cdProgress)}
                  transform="rotate(-90 60 60)"
                />
                <text x="60" y="58" textAnchor="middle" fill={C.text} fontSize="28" fontWeight="900" fontFamily={FONT_MONO}>
                  {activeIdx === 2 ? '✓' : `${secLeft}s`}
                </text>
                <text x="60" y="79" textAnchor="middle" fill={C.muted} fontSize="11.5" fontWeight="700">
                  {activeIdx === 0 ? '监测运行中' : activeIdx === 1 ? '归档倒计时' : '已安全归档'}
                </text>
              </svg>
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
                <div style={{ fontSize: 16, fontWeight: 800 }}>青禾季度财务报表.xlsx</div>
                <div style={{ fontSize: 13, color: C.mint, fontFamily: FONT_MONO }}>→ 财务表格 / 2026-11 /</div>
                <div style={{ fontSize: 12.5, color: C.soft, lineHeight: 1.45 }}>
                  {activeIdx === 0 ? 'EXCEL 进程编辑中 · 实时分类胶囊已就绪' : activeIdx === 1 ? '🔓 文件锁已释放 · 可随时改分类或取消' : '✓ 已写入 archive-history.json 可一键撤回'}
                </div>
              </div>
            </div>

            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 12 }}>
              {[
                { label: '严格过滤锁与临时文件', desc: '自动忽略 ~$* · .tmp · .crdownload · AppData · 归档根目录自身', color: C.amber },
                { label: '连续轮询防抖 + 文件锁验证', desc: '连续 2 次缺席 + r+ 句柄释放校验，绝不中断编辑', color: C.cyan },
                { label: '持久化归档账本 · 一键撤回', desc: '设置页随时点击「撤回原位」恢复至精确原目录', color: C.mint },
              ].map((row) => (
                <div key={row.label} style={{ padding: '13px 15px', borderRadius: 13, background: 'rgba(15,23,42,0.78)', border: `1px solid ${row.color}44` }}>
                  <div style={{ fontSize: 15, fontWeight: 800, color: row.color }}>{row.label}</div>
                  <div style={{ fontSize: 12.5, color: C.soft, marginTop: 4, lineHeight: 1.4 }}>{row.desc}</div>
                </div>
              ))}
            </div>
          </BentoCard>
        </div>
      </div>
    </SceneShell>
  );
};

// ------------------------------------------------------------------ SCENE 4: Local ONNX AI Image Studio (Split-Wipe!)
const SceneImageStudio = () => {
  const frame = useCurrentFrame();
  const dur = SCENE_DURS[4];
  const seg = dur / 3;
  const act = Math.min(2, Math.floor(frame / seg));
  const local = frame - act * seg;
  const wipePct = interpolate(local, [10, 84], [10, 90], { ...clamp, easing: Easing.inOut(Easing.cubic) });

  const acts = [
    {
      id: 'rmbg-1.4',
      name: 'AI 抠图去背景 · RMBG-1.4',
      size: '44 MB 量化 ONNX',
      before: 'ai_rmbg_before.png',
      after: 'ai_rmbg_after.png',
      checker: true,
      accent: C.coral,
      caption: '离线 RMBG-1.4 毫秒级主体分割，直接输出透明底 PNG（原图零改动）',
    },
    {
      id: 'realesrgan-x4',
      name: 'AI 高清超分 4× · Real-ESRGAN',
      size: '69 MB 分块羽化',
      before: 'ai_upscale_before.png',
      after: 'ai_upscale_after.png',
      checker: false,
      accent: C.cyan,
      caption: '纯 JS 重叠分块羽化拼接（128px Tile），低显存电脑也能稳定 4× 无损放大',
    },
    {
      id: 'lama-inpaint',
      name: 'AI 去水印消除 · LaMa Inpaint',
      size: '208 MB 掩码修复',
      before: 'ai_inpaint_before.png',
      after: 'ai_inpaint_after.png',
      checker: false,
      accent: C.mint,
      caption: '严格限定仅替换掩码区像素（支持右下角预设或 x,y,w,h），未选区逐字节保留',
    },
  ];
  const cur = acts[act];

  return (
    <SceneShell accentA={cur.accent} accentB={VIOLET}>
      <SceneHeader idx="04" badge="本地 ONNX AI 图片处理工作室" title="按需下载 SHA-256 校验模型 · DirectML / CoreML / CPU 离线抠图、超分与去水印" accent={cur.accent} />

      <div style={{ flex: 1, display: 'flex', gap: 22, minHeight: 0 }}>
        {/* Left: Exact 16:10 Interactive Split-Wipe Comparison Stage */}
        <div style={{ flex: 1.88, display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0, minHeight: 0 }}>
          <div
            style={{
              position: 'relative',
              flex: 1,
              minHeight: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: 20,
              overflow: 'hidden',
              border: `2px solid ${cur.accent}88`,
              boxShadow: `0 26px 68px rgba(0,0,0,0.65), 0 0 40px ${cur.accent}22`,
              backgroundColor: '#090f1d',
            }}
          >
            <div
              style={{
                position: 'relative',
                width: '100%',
                aspectRatio: '960 / 600',
                maxHeight: '100%',
                overflow: 'hidden',
                backgroundColor: cur.checker ? '#e2e8f0' : '#0b101d',
                backgroundImage: cur.checker
                  ? 'linear-gradient(45deg, #cbd5e1 25%, transparent 25%), linear-gradient(-45deg, #cbd5e1 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #cbd5e1 75%), linear-gradient(-45deg, transparent 75%, #cbd5e1 75%)'
                  : 'none',
                backgroundSize: '26px 26px',
                backgroundPosition: '0 0, 0 13px, 13px -13px, -13px 0',
              }}
            >
              <Img src={staticFile(`v06-demo/${cur.after}`)} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
              <div style={{ position: 'absolute', inset: 0, clipPath: `inset(0 0 0 ${wipePct}%)` }}>
                <Img src={staticFile(`v06-demo/${cur.before}`)} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
              </div>

              {act === 2 && (
                <div
                  style={{
                    position: 'absolute',
                    left: '69.3%',
                    top: '83.2%',
                    width: '28.5%',
                    height: '13.5%',
                    border: `2.5px dashed ${C.mint}`,
                    borderRadius: 10,
                    boxShadow: `0 0 22px ${C.mint}66`,
                    opacity: interpolate(local, [0, 14, 72, 95], [0, 1, 1, 0.25], clamp),
                  }}
                />
              )}

              <div
                style={{
                  position: 'absolute',
                  top: 0,
                  bottom: 0,
                  left: `${wipePct}%`,
                  width: 4,
                  marginLeft: -2,
                  background: cur.accent,
                  boxShadow: `0 0 24px ${cur.accent}`,
                }}
              >
                <div
                  style={{
                    position: 'absolute',
                    top: '50%',
                    left: '50%',
                    transform: 'translate(-50%, -50%)',
                    width: 46,
                    height: 46,
                    borderRadius: '50%',
                    background: '#090f1d',
                    border: `3px solid ${cur.accent}`,
                    display: 'grid',
                    placeItems: 'center',
                    color: cur.accent,
                    fontWeight: 900,
                    fontSize: 17,
                    boxShadow: `0 0 24px ${cur.accent}`,
                  }}
                >
                  ⇄
                </div>
              </div>

              <div style={{ position: 'absolute', left: 18, top: 16, padding: '7px 14px', borderRadius: 10, background: 'rgba(8,14,28,0.9)', border: `1.5px solid ${cur.accent}`, fontSize: 15, fontWeight: 800, color: cur.accent }}>
                处理后 · {cur.name}
              </div>
              <div style={{ position: 'absolute', right: 18, top: 16, padding: '7px 14px', borderRadius: 10, background: 'rgba(8,14,28,0.86)', border: `1px solid ${C.lineStrong}`, fontSize: 15, fontWeight: 700, color: C.soft }}>
                原始输入图
              </div>
            </div>
          </div>

          <StepBar steps={acts} activeIdx={act} accent={cur.accent} caption={cur.caption} />
        </div>

        {/* Right: Real Overlay Image Actions Capture + 3 ONNX Model Cards */}
        <div style={{ flex: 0.96, display: 'flex', flexDirection: 'column', gap: 14, minHeight: 0 }}>
          <div style={{ height: 330, flexShrink: 0, borderRadius: 18, overflow: 'hidden', border: `1.5px solid ${C.lineStrong}`, position: 'relative', background: '#070d1e' }}>
            <Img src={staticFile('v06-demo/v06_s4_01_image_actions.png')} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
            <div style={{ position: 'absolute', bottom: 10, left: 12, padding: '5px 11px', borderRadius: 8, background: 'rgba(7,12,24,0.92)', border: `1px solid ${C.mint}55`, fontSize: 12.5, fontWeight: 700, color: C.mint }}>
              F8 框选图片直出 3 项离线 AI 修图动作
            </div>
          </div>

          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 11, minHeight: 0 }}>
            {acts.map((m, i) => {
              const on = i === act;
              return (
                <div
                  key={m.id}
                  style={{
                    flex: 1,
                    padding: '14px 18px',
                    borderRadius: 15,
                    background: on ? `${m.accent}22` : 'rgba(13,20,34,0.9)',
                    border: `1.5px solid ${on ? m.accent : C.lineStrong}`,
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'center',
                    boxShadow: on ? `0 0 26px ${m.accent}28` : 'none',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 16, fontWeight: 800, color: on ? C.text : C.soft }}>{m.name}</span>
                    <span style={{ fontFamily: FONT_MONO, fontSize: 12.5, fontWeight: 800, color: m.accent, padding: '3px 8px', borderRadius: 6, background: `${m.accent}18` }}>{m.size}</span>
                  </div>
                  <div style={{ fontSize: 12.5, color: C.muted, marginTop: 6 }}>SHA-256 校验锁定 · HF / hf-mirror / ModelScope 按需下载</div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </SceneShell>
  );
};

// ------------------------------------------------------------------ SCENE 5: Office Docs + 6 Standard Skills + MCP
const SceneSkillsOffice = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({ frame, fps, config: { damping: 18, stiffness: 130 } });

  const mcpTools = [
    { name: 'list_skills', desc: '按任务检索启用技能包' },
    { name: 'identify_screen_layer', desc: '比对截图反查进程图层' },
    { name: 'list_active_files', desc: '读取活动文档与归档队列' },
  ];

  return (
    <SceneShell accentA={C.mint} accentB={BLUE}>
      <SceneHeader idx="05" badge="确定性办公 & 6 套标准 Skills" title="单文件四大核心办公按钮零干扰保留 + 可独立开关的模块化 Skills 与 MCP 工具" accent={C.mint} />

      <div style={{ flex: 1, display: 'flex', gap: 22, minHeight: 0 }}>
        <div style={{ flex: 1.32, display: 'flex', flexDirection: 'column', gap: 14, minHeight: 0 }}>
          <div style={{ flex: 1, minHeight: 0, borderRadius: 20, overflow: 'hidden', border: `1.5px solid ${C.mint}66`, position: 'relative', background: '#070d1e', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 22px 54px rgba(0,0,0,0.55)' }}>
            <Img src={staticFile('v06-demo/v06_s5_01_word_office.png')} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
            <div style={{ position: 'absolute', left: 16, bottom: 14, padding: '8px 15px', borderRadius: 10, background: 'rgba(7,12,24,0.92)', border: `1px solid ${C.mint}77`, fontSize: 14.5, fontWeight: 700, color: C.mint }}>
              实测界面：单 Word 文档保留「转成 PDF · 一键排版 · 字数统计 · 做成 PPT」
            </div>
          </div>

          <BentoCard padding={18} style={{ flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14 }}>
            <div style={{ fontFamily: FONT_MONO, fontSize: 13.5, fontWeight: 900, color: C.cyan }}>v0.6 MCP SERVER</div>
            <div style={{ display: 'flex', gap: 10, flex: 1, justifyContent: 'flex-end' }}>
              {mcpTools.map((t) => (
                <div key={t.name} style={{ padding: '9px 13px', borderRadius: 11, background: 'rgba(56,189,248,0.12)', border: `1px solid ${C.cyan}48` }}>
                  <div style={{ fontFamily: FONT_MONO, fontSize: 13.5, fontWeight: 800, color: C.cyan }}>{t.name}</div>
                  <div style={{ fontSize: 11.5, color: C.soft, marginTop: 3 }}>{t.desc}</div>
                </div>
              ))}
            </div>
          </BentoCard>
        </div>

        <div
          style={{
            flex: 0.88,
            display: 'flex',
            flexDirection: 'column',
            minHeight: 0,
            opacity: enter,
            transform: `translateX(${interpolate(enter, [0, 1], [30, 0], clamp)}px)`,
          }}
        >
          <div
            style={{
              flex: 1,
              minHeight: 0,
              borderRadius: 20,
              overflow: 'hidden',
              border: `1.5px solid ${BLUE}88`,
              background: '#f6f8fc',
              boxShadow: '0 24px 60px rgba(0,0,0,0.58)',
              position: 'relative',
            }}
          >
            <Img src={staticFile('v06-demo/v06_s5_02_settings_skills.png')} style={{ width: '100%', height: '100%', objectFit: 'contain', objectPosition: '50% 0%' }} />
            <div style={{ position: 'absolute', left: 14, right: 14, bottom: 12, padding: '8px 14px', borderRadius: 10, background: 'rgba(9,15,29,0.92)', border: `1px solid ${C.mint}`, fontSize: 13.5, fontWeight: 800, color: C.mint, textAlign: 'center' }}>
              skills/&lt;id&gt;/SKILL.md + skill.json · 6 大技能包独立热开关
            </div>
          </div>
        </div>
      </div>
    </SceneShell>
  );
};

// ------------------------------------------------------------------ SCENE 6: Modular Open Models & 3-GPU Colab Suite
const SceneModelsColab = () => {
  const frame = useCurrentFrame();
  const dur = SCENE_DURS[6];
  const seg = dur / 3;
  const sIdx = Math.min(2, Math.floor(frame / seg));
  const settingsShots = [
    { file: 'v06_s6_01_settings_basic.png', label: '全新设置首页 · 已彻底移除语音操控模块' },
    { file: 'v06_s6_02_settings_models.png', label: '5 档开源视觉 / Computer Use 模型 & 双 LoRA 挂载' },
    { file: 'v06_s6_03_settings_img_archive.png', label: '本地 ONNX 修图模型 & 归档账本一键撤回' },
  ];

  const models = [
    { id: 'Qwen3.5-4B', tag: '默认主力', note: '多模态视觉 + 办公文档核心', c: C.mint },
    { id: '4B-Pruned', tag: '裁剪槽位', note: 'Card 1 词表+BI层瘦身产物', c: C.cyan },
    { id: 'Qwen2.5-VL-3B', tag: '轻量小档', note: '8GB 轻薄本替代旧 0.8B', c: BLUE },
    { id: 'UI-TARS-1.5-7B', tag: 'CU 专精', note: '开源桌面 GUI 操控与定位', c: VIOLET },
    { id: 'Qwen2.5-VL-7B', tag: '高精度 OCR', note: '复杂图表与长文视觉问答', c: C.amber },
  ];

  const cards = [
    { gpu: 'GPU Card 1', nb: '01_card1_prune_qwen35_4b.ipynb', title: '结构化权重裁剪', desc: '中英办公词表裁剪 + Block-Importance 冗余层移除 → 导出 Q4_K_M GGUF', c: C.mint },
    { gpu: 'GPU Card 2', nb: '02_card2_train_computer_use_lora.ipynb', title: 'Computer Use LoRA', desc: '纯虚构合成多层窗口与遮挡坐标数据集 → 多模态 GUI 定位与动作微调', c: VIOLET },
    { gpu: 'GPU Card 3', nb: '03_card3_train_file_ops_lora.ipynb', title: 'File-Ops & Skills LoRA', desc: '纯虚构合成 9 分类文件整理 / 自动归档 / 6 技能包路由微调', c: C.cyan },
  ];

  return (
    <SceneShell accentA={VIOLET} accentB={C.cyan}>
      <SceneHeader idx="06" badge="开源模型目录 & Colab 3 卡套件" title="剥离旧 0.8B 权重 · SHA-256 锁定 5 档开源视觉/CU 模型 · 3 卡并行裁剪微调" accent={VIOLET} />

      <div style={{ flex: 1, display: 'flex', gap: 22, minHeight: 0 }}>
        <div style={{ flex: 0.82, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          <div style={{ flex: 1, minHeight: 0, borderRadius: 20, overflow: 'hidden', border: `1.5px solid ${VIOLET}88`, background: '#f6f8fc', position: 'relative', boxShadow: '0 24px 60px rgba(0,0,0,0.58)' }}>
            <Img src={staticFile(`v06-demo/${settingsShots[sIdx].file}`)} style={{ width: '100%', height: '100%', objectFit: 'contain', objectPosition: '50% 0%' }} />
            <div style={{ position: 'absolute', left: 12, right: 12, bottom: 12, padding: '9px 14px', borderRadius: 12, background: 'rgba(8,14,28,0.92)', border: `1px solid ${VIOLET}99`, fontSize: 13.5, fontWeight: 700, color: C.text, textAlign: 'center' }}>
              {settingsShots[sIdx].label}
            </div>
          </div>
        </div>

        <div style={{ flex: 1.4, display: 'flex', flexDirection: 'column', gap: 16, minHeight: 0 }}>
          <BentoCard elevated glow="cyan" padding={22} style={{ flex: 0.92, display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontSize: 12.5, fontFamily: FONT_MONO, color: C.cyan, fontWeight: 800 }}>MODULAR MODEL CATALOG · SHA-256 PINNED</div>
                <div style={{ fontSize: 21, fontWeight: 800, marginTop: 3 }}>模块化本地模型与多 LoRA 动态挂载</div>
              </div>
              <span style={{ fontSize: 12.5, fontFamily: FONT_MONO, color: C.mint, padding: '5px 12px', borderRadius: 999, background: `${C.mint}18`, border: `1px solid ${C.mint}66` }}>
                HF / hf-mirror / ModelScope
              </span>
            </div>
            <div style={{ flex: 1, display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 11, alignItems: 'stretch' }}>
              {models.map((m) => (
                <div key={m.id} style={{ padding: '16px 12px', borderRadius: 14, background: 'rgba(15,23,42,0.85)', border: `1.5px solid ${m.c}60`, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                  <div>
                    <div style={{ fontSize: 11.5, fontWeight: 800, color: m.c }}>{m.tag}</div>
                    <div style={{ fontSize: 14.5, fontWeight: 900, marginTop: 7, fontFamily: FONT_MONO, color: C.text }}>{m.id}</div>
                  </div>
                  <div style={{ fontSize: 12, color: C.soft, marginTop: 10, lineHeight: 1.45 }}>{m.note}</div>
                </div>
              ))}
            </div>
          </BentoCard>

          <BentoCard elevated glow="mint" padding={22} style={{ flex: 1.08, display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontSize: 12.5, fontFamily: FONT_MONO, color: VIOLET, fontWeight: 800 }}>TRAIN / V06-COLAB · 3-GPU PARALLEL SUITE</div>
                <div style={{ fontSize: 21, fontWeight: 800, marginTop: 3 }}>三卡并行 Google Colab 裁剪与微调流水线（CPU 合成干跑已通过）</div>
              </div>
              <span style={{ fontSize: 12.5, fontFamily: FONT_MONO, color: C.amber, padding: '5px 12px', borderRadius: 999, background: `${C.amber}18`, border: `1px solid ${C.amber}55` }}>
                models/*.gguf 即插即用
              </span>
            </div>

            <div style={{ flex: 1, display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 14 }}>
              {cards.map((c, idx) => {
                const barW = interpolate(frame, [16 + idx * 14, 150 + idx * 24], [12, 100], { ...clamp, easing: easeOut });
                return (
                  <div key={c.gpu} style={{ padding: '16px 15px', borderRadius: 15, background: 'rgba(13,20,35,0.9)', border: `1.5px solid ${c.c}66`, display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontFamily: FONT_MONO, fontSize: 13, fontWeight: 900, color: c.c }}>{c.gpu}</span>
                      <span style={{ fontFamily: FONT_MONO, fontSize: 12, fontWeight: 800, color: C.mint }}>{Math.round(barW)}%</span>
                    </div>
                    <div style={{ fontSize: 17.5, fontWeight: 800 }}>{c.title}</div>
                    <div style={{ fontSize: 13, color: C.soft, lineHeight: 1.5, flex: 1 }}>{c.desc}</div>
                    <div style={{ height: 7, borderRadius: 999, background: 'rgba(148,163,184,0.2)', overflow: 'hidden' }}>
                      <div style={{ width: `${barW}%`, height: '100%', background: c.c, boxShadow: `0 0 12px ${c.c}` }} />
                    </div>
                    <div style={{ fontFamily: FONT_MONO, fontSize: 11, color: C.muted, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.nb}</div>
                  </div>
                );
              })}
            </div>
          </BentoCard>
        </div>
      </div>
    </SceneShell>
  );
};

// ------------------------------------------------------------------ SCENE 7: Finale Launch Card
const SceneOutro = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pop = spring({ frame: Math.max(0, frame - 6), fps, config: { damping: 16, stiffness: 120 } });

  const stats = [
    { val: 357, suffix: '', label: '全量单元测试 0 失败', color: C.mint },
    { val: 6, suffix: ' 套', label: '标准模块化 Skills', color: C.cyan },
    { val: 5, suffix: ' 档', label: '开源视觉 / CU 模型槽位', color: VIOLET },
    { val: 3, suffix: ' 款', label: '本地 ONNX AI 修图模型', color: C.coral },
    { val: 3, suffix: ' 卡', label: 'Colab 并行裁剪与微调', color: C.amber },
  ];

  return (
    <SceneShell accentA={C.mint} accentB={C.cyan}>
      <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 30, padding: '0 40px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 22, transform: `scale(${pop})`, opacity: pop }}>
          <PointerLogo size={88} glow={C.mint} />
          <div>
            <div style={{ fontSize: 64, fontWeight: 900, letterSpacing: -1.5, background: `linear-gradient(120deg,#FFF,${C.mint},${C.cyan})`, WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>
              指点 ZhiDian v0.6.0
            </div>
            <div style={{ fontSize: 23, color: C.soft, fontWeight: 600 }}>
              识图层进程 · 安全桌面操控 · 框选智能整理 · 关闭自动归档 · 本地 ONNX 修图
            </div>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 18, width: '100%', maxWidth: 1560 }}>
          {stats.map((s, i) => {
            const sp = spring({ frame: Math.max(0, frame - 18 - i * 6), fps, config: { damping: 16, stiffness: 140 } });
            return (
              <BentoCard
                key={s.label}
                elevated
                padding={24}
                style={{
                  textAlign: 'center',
                  opacity: sp,
                  transform: `translateY(${interpolate(sp, [0, 1], [28, 0], clamp)}px)`,
                  borderColor: `${s.color}55`,
                }}
              >
                <AnimatedCounter
                  from={0}
                  to={s.val}
                  start={20 + i * 5}
                  duration={36}
                  suffix={s.suffix}
                  style={{ fontSize: 52, fontWeight: 900, color: s.color, fontFamily: FONT_MONO }}
                />
                <div style={{ fontSize: 16.5, fontWeight: 700, color: C.soft, marginTop: 10 }}>{s.label}</div>
              </BentoCard>
            );
          })}
        </div>

        <div
          style={{
            marginTop: 8,
            padding: '13px 30px',
            borderRadius: 999,
            background: 'rgba(12, 18, 32, 0.92)',
            border: `1.5px solid ${C.mint}88`,
            fontSize: 18,
            fontWeight: 700,
            color: C.mint,
            fontFamily: FONT_MONO,
            boxShadow: `0 0 32px ${C.mint}2a`,
            opacity: interpolate(frame, [45, 68], [0, 1], clamp),
          }}
        >
          私有库 main 分支已验证交付 · 全链路离线隐私优先 · 演示结束
        </div>
      </div>
    </SceneShell>
  );
};

// ------------------------------------------------------------------ Persistent Bottom Chapter Timeline
const GlobalTimeline = () => {
  const frame = useCurrentFrame();
  const progress = interpolate(frame, [0, V06_TOTAL_FRAMES - 1], [0, 1], clamp);
  let cursor = 0;
  let active = 0;
  for (let i = 0; i < SCENE_DURS.length; i++) {
    const start = cursor;
    const end = start + SCENE_DURS[i] - (i < SCENE_DURS.length - 1 ? T_OVERLAP : 0);
    if (frame >= start && frame < end) {
      active = i;
      break;
    }
    if (i === SCENE_DURS.length - 1) active = i;
    cursor = end;
  }

  return (
    <div
      style={{
        position: 'absolute',
        zIndex: 20,
        left: 38,
        right: 38,
        bottom: 12,
        height: 30,
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        pointerEvents: 'none',
        fontFamily: FONT_SANS,
      }}
    >
      <div style={{ display: 'flex', gap: 7, flex: 1 }}>
        {CHAPTER_LABELS.map((ch, i) => {
          const isCur = i === active;
          const isDone = i < active;
          return (
            <div key={ch.id} style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div style={{ fontSize: 11.5, fontWeight: isCur ? 800 : 600, color: isCur ? C.mint : isDone ? C.soft : C.dim, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {ch.id} {ch.name}
              </div>
              <div style={{ height: 3, borderRadius: 99, background: isCur ? C.mint : isDone ? `${C.mint}66` : 'rgba(148,163,184,0.22)', boxShadow: isCur ? `0 0 10px ${C.mint}` : 'none' }} />
            </div>
          );
        })}
      </div>
      <div style={{ fontFamily: FONT_MONO, fontSize: 12.5, fontWeight: 700, color: C.muted, width: 92, textAlign: 'right' }}>
        {Math.floor(frame / V06_FPS).toString().padStart(2, '0')}s / {Math.round(V06_TOTAL_FRAMES / V06_FPS)}s
      </div>
      <div style={{ position: 'fixed', left: 0, right: 0, bottom: 0, height: 3, background: 'rgba(255,255,255,0.06)' }}>
        <div style={{ width: `${progress * 100}%`, height: '100%', background: `linear-gradient(90deg, ${C.mint}, ${C.cyan}, ${VIOLET})` }} />
      </div>
    </div>
  );
};

// ------------------------------------------------------------------ Master Composition with @remotion/transitions
export const ZhidianV06Showcase = () => (
  <AbsoluteFill style={{ backgroundColor: '#050811' }}>
    <Audio
      src={staticFile('v06-demo/bgm.mp3')}
      volume={(f) => interpolate(f, [0, 30, V06_TOTAL_FRAMES - 45, V06_TOTAL_FRAMES], [0, 0.42, 0.42, 0], clamp)}
    />

    <TransitionSeries>
      <TransitionSeries.Sequence durationInFrames={SCENE_DURS[0]}>
        <SceneIntro />
      </TransitionSeries.Sequence>
      <TransitionSeries.Transition presentation={wipe({ direction: 'from-left' })} timing={linearTiming({ durationInFrames: T_OVERLAP })} />

      <TransitionSeries.Sequence durationInFrames={SCENE_DURS[1]}>
        <SceneLayersCU />
      </TransitionSeries.Sequence>
      <TransitionSeries.Transition presentation={slide({ direction: 'from-right' })} timing={springTiming({ config: { damping: 200 }, durationInFrames: T_OVERLAP })} />

      <TransitionSeries.Sequence durationInFrames={SCENE_DURS[2]}>
        <SceneOrganize />
      </TransitionSeries.Sequence>
      <TransitionSeries.Transition presentation={fade()} timing={linearTiming({ durationInFrames: T_OVERLAP })} />

      <TransitionSeries.Sequence durationInFrames={SCENE_DURS[3]}>
        <SceneAutoArchive />
      </TransitionSeries.Sequence>
      <TransitionSeries.Transition presentation={wipe({ direction: 'from-bottom' })} timing={linearTiming({ durationInFrames: T_OVERLAP })} />

      <TransitionSeries.Sequence durationInFrames={SCENE_DURS[4]}>
        <SceneImageStudio />
      </TransitionSeries.Sequence>
      <TransitionSeries.Transition presentation={slide({ direction: 'from-left' })} timing={springTiming({ config: { damping: 200 }, durationInFrames: T_OVERLAP })} />

      <TransitionSeries.Sequence durationInFrames={SCENE_DURS[5]}>
        <SceneSkillsOffice />
      </TransitionSeries.Sequence>
      <TransitionSeries.Transition presentation={fade()} timing={linearTiming({ durationInFrames: T_OVERLAP })} />

      <TransitionSeries.Sequence durationInFrames={SCENE_DURS[6]}>
        <SceneModelsColab />
      </TransitionSeries.Sequence>
      <TransitionSeries.Transition presentation={wipe({ direction: 'from-top' })} timing={linearTiming({ durationInFrames: T_OVERLAP })} />

      <TransitionSeries.Sequence durationInFrames={SCENE_DURS[7]}>
        <SceneOutro />
      </TransitionSeries.Sequence>
    </TransitionSeries>

    <GlobalTimeline />
  </AbsoluteFill>
);
