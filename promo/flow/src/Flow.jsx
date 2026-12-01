// "指点是怎么工作的": an animated flowchart, 1920x1080, 50 seconds.
//
// Two pipelines are drawn on a canvas wider than the screen; a camera follows whichever step is
// active, then pulls back to show the whole line. Everything is positioned from the frame
// number, so every frame can be rendered on its own.
import React from 'react';
import { AbsoluteFill, Easing, interpolate, spring, useCurrentFrame } from 'remotion';

export const FPS = 30;
const C = { bg: '#0b0c10', panel: '#14151c', line: 'rgba(255,255,255,0.14)', text: '#f2f3f7', soft: '#d9dcea', dim: '#9aa0b4', me: '#7cffb2', app: '#7fd4ff', ai: '#b49cff', bad: '#ff7a85' };
// Who does each step: the person, an ordinary program on this computer, or the model on it.
const KIND = { you: { color: C.me, tag: '你' }, app: { color: C.app, tag: '本机程序' }, ai: { color: C.ai, tag: '本机模型' } };
const FONT = '"Noto Sans CJK SC", "PingFang SC", "Microsoft YaHei", sans-serif';

const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' };
const ease = Easing.bezier(0.22, 1, 0.36, 1);
const tween = (frame, from, to, a = 0, b = 1) => interpolate(frame, [from, to], [a, b], { ...clamp, easing: ease });

// ---------------------------------------------------------------- the two pipelines
const NODE_W = 330, NODE_H = 190, GAP = 190, PITCH = NODE_W + GAP, LEFT = 300, NODE_Y = 400;
const STEP = 84; // frames each step is in focus
const ZOOM = 1.7; // how close the camera is while a step is in focus

const ASK = {
  key: 'ask', title: '指着问', sub: '按热键 · 停住 · 右键 · 左键', color: C.me,
  summary: ['只截一帧', '只取一小块', '一趟推理'], after: '从按下热键到 AI 指回屏幕，全程在这台电脑上',
  nodes: [
    { icon: 'key', title: '热键', short: '热键', sub: 'Alt + `　或　F8', fact: '按一下，开始指', kind: 'you' },
    { icon: 'screen', title: '截一帧屏幕', short: '截一帧', sub: '只此一次', fact: '之后画面冻结：你看到的、算法分析的、交给模型的，是同一帧', kind: 'app' },
    { icon: 'snap', title: '本地吸附', short: '吸附', sub: '纯算法，不用模型', fact: '几毫秒算出词、行、段、按钮、卡片：鼠标停在哪，框就吸到哪', kind: 'app' },
    { icon: 'pin', title: '右键固定为 @1', short: '固定 @1', sub: '只取这一小块', fact: '交给模型的只有框住的部分：屏幕的一小角', kind: 'you' },
    { icon: 'chip', title: '本机模型', short: '本机模型', sub: 'Qwen3.5-0.8B + LoRA', fact: 'llama.cpp · 纯 CPU · 只监听 127.0.0.1 · 离线', kind: 'ai' },
    { icon: 'answer', title: '回答 + 坐标', short: '回答+坐标', sub: '一趟给出', fact: '我们训练的指针适配器：不用再问第二遍“答案在哪”', kind: 'ai' },
    { icon: 'cursor', title: 'AI 光标', short: 'AI 光标', sub: '指回你的屏幕', fact: '它不只是告诉你，它指给你看：“就是这一格”', kind: 'ai' },
  ],
};
const ACT = {
  key: 'act', title: '选中就办', sub: '不用热键 · 选中 · 左键', color: C.app,
  summary: ['不经过模型', '原文件不动', '结果放在旁边'], after: '确定的本地程序：做了什么、哪里没做到，如实告诉你',
  nodes: [
    { icon: 'select', title: '选中文件 / 文字', short: '选中', sub: '就像平时那样', fact: '不用热键，不用切窗口', kind: 'you' },
    { icon: 'read', title: '读出选中了什么', short: '读出选中项', sub: '系统自带的接口', fact: 'Windows 资源管理器 · macOS 访达 · X11 主选区。不读剪贴板，不模拟按键', kind: 'app' },
    { icon: 'panel', title: '面板列出动作', short: '列出动作', sub: '按选中的东西挑', fact: '', kind: 'app', chips: ['合并成 PDF', '做成 PPT', '一键排版', '转成 Word', '拆成单页', '压缩图片', '拼成长图', 'CSV ↔ Excel', '自动排版', '数字求和'], more: '… 共 33 个' },
    { icon: 'gear', title: '本机转换', short: '本机转换', sub: '确定的程序，不让模型猜', fact: 'pdf-lib · PptxGenJS · 直接改写 Word 的 OOXML', kind: 'app' },
    { icon: 'file', title: '新文件 / 剪贴板', short: '新文件', sub: '放在原文件旁边', fact: '原文件一个字节都不动', kind: 'app' },
  ],
};
const lineWidth = (p) => LEFT * 2 + p.nodes.length * NODE_W + (p.nodes.length - 1) * GAP;
const nodeX = (i) => LEFT + i * PITCH;
const HOLD = 130; // frames a finished line stays on screen, pulled back
ASK.start = 100;
const ASK_END = ASK.start + ASK.nodes.length * STEP;
ACT.start = ASK_END + HOLD;
const ACT_END = ACT.start + ACT.nodes.length * STEP;
const BOTH_AT = ACT_END + HOLD; // both lines together, inside "your computer"
const CLOSE_AT = BOTH_AT + 240;
export const TOTAL = CLOSE_AT + 150;

// ---------------------------------------------------------------- small drawings
const Icon = ({ name, color }) => {
  const s = { fill: 'none', stroke: color, strokeWidth: 2.4, strokeLinecap: 'round', strokeLinejoin: 'round' };
  const paths = {
    key: <><rect x="6" y="14" width="36" height="22" rx="5" {...s} /><path d="M14 22h3M22 22h3M30 22h3M16 29h16" {...s} /></>,
    screen: <><rect x="6" y="9" width="36" height="25" rx="3" {...s} /><path d="M18 41h12M24 34v7" {...s} /><circle cx="24" cy="21.5" r="5" {...s} /></>,
    snap: <><path d="M9 15V9h6M39 15V9h-6M9 33v6h6M39 33v6h-6" {...s} /><path d="M21 17l11 7.5-5 1.2 2.6 5.4-2.6 1.2-2.6-5.4-3.4 3.6z" {...s} /></>,
    pin: <><rect x="8" y="10" width="32" height="24" rx="3" strokeDasharray="5 4" {...s} /><path d="M17 41h14" {...s} /><text x="24" y="27" textAnchor="middle" fontSize="12" fontWeight="800" fill={color} fontFamily="sans-serif">@1</text></>,
    chip: <><rect x="13" y="13" width="22" height="22" rx="3" {...s} /><rect x="19" y="19" width="10" height="10" rx="1.5" {...s} /><path d="M18 13V7M24 13V7M30 13V7M18 41v-6M24 41v-6M30 41v-6M13 18H7M13 24H7M13 30H7M41 18h-6M41 24h-6M41 30h-6" {...s} /></>,
    answer: <><path d="M8 11h32v20H22l-8 8v-8H8z" {...s} /><path d="M14 18h20M14 24h12" {...s} /></>,
    cursor: <><path d="M38 8L8 20l12.5 4.8L25.5 38z" {...s} fill={color} fillOpacity="0.25" /></>,
    select: <><rect x="7" y="9" width="14" height="18" rx="2" {...s} /><rect x="27" y="9" width="14" height="18" rx="2" {...s} /><path d="M7 34h34M7 40h22" {...s} /><rect x="4" y="5" width="40" height="26" rx="3" strokeDasharray="4 4" {...s} strokeWidth="1.6" /></>,
    read: <><circle cx="21" cy="21" r="11" {...s} /><path d="M29.5 29.5L41 41" {...s} /><path d="M16 21h10M21 16v10" {...s} strokeWidth="1.8" /></>,
    panel: <><rect x="6" y="10" width="36" height="28" rx="5" {...s} /><rect x="11" y="24" width="11" height="8" rx="3" {...s} fill={color} fillOpacity="0.25" /><rect x="26" y="24" width="11" height="8" rx="3" {...s} /><path d="M11 17h18" {...s} /></>,
    gear: <><circle cx="24" cy="24" r="6.5" {...s} /><path d="M24 6v6M24 36v6M6 24h6M36 24h6M11.3 11.3l4.2 4.2M32.5 32.5l4.2 4.2M36.7 11.3l-4.2 4.2M15.5 32.5l-4.2 4.2" {...s} /></>,
    file: <><path d="M12 6h16l10 10v26H12z" {...s} /><path d="M28 6v10h10" {...s} /><path d="M18 26l5 5 8-9" {...s} /></>,
  };
  return <svg viewBox="0 0 48 48" width="64" height="64">{paths[name]}</svg>;
};

const Pointer = ({ color, size = 60, style }) => (
  <svg viewBox="0 0 28 28" width={size} height={size} style={style}>
    <path d="M4 3 L24 11.5 L15.5 14.8 L12.2 23.5 Z" fill={color} stroke="rgba(0,0,0,0.45)" strokeWidth="1" strokeLinejoin="round" />
  </svg>
);

// ---------------------------------------------------------------- background
const Backdrop = ({ frame, camX = 0 }) => {
  const drift = frame * 0.35;
  return (
    <AbsoluteFill style={{ background: C.bg, overflow: 'hidden' }}>
      <div style={{ position: 'absolute', inset: -200, backgroundImage: `linear-gradient(rgba(255,255,255,0.045) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.045) 1px, transparent 1px)`, backgroundSize: '80px 80px', transform: `translate(${(-(camX * 0.35) - drift) % 80}px, ${(-drift * 0.5) % 80}px)` }} />
      <div style={{ position: 'absolute', left: 1100 + Math.sin(frame / 90) * 120, top: -260, width: 900, height: 900, borderRadius: '50%', background: 'radial-gradient(circle, rgba(180,156,255,0.20), transparent 62%)' }} />
      <div style={{ position: 'absolute', left: -260 + Math.cos(frame / 110) * 100, top: 520, width: 900, height: 900, borderRadius: '50%', background: 'radial-gradient(circle, rgba(124,255,178,0.16), transparent 62%)' }} />
      <div style={{ position: 'absolute', inset: 0, background: 'radial-gradient(ellipse at center, transparent 55%, rgba(0,0,0,0.55))' }} />
    </AbsoluteFill>
  );
};

// ---------------------------------------------------------------- one pipeline
const hex2 = (v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0');

const Node = ({ node, x, y, appear, active, done }) => {
  const { color, tag } = KIND[node.kind];
  const glow = active ? 0.9 : done ? 0.25 : 0.12;
  return (
    <div style={{ position: 'absolute', left: x, top: y, width: NODE_W, height: NODE_H, opacity: Math.min(1, appear), transform: `scale(${0.7 + 0.3 * appear + active * 0.04})` }}>
      <div style={{ position: 'absolute', inset: 0, borderRadius: 28, background: 'linear-gradient(160deg, rgba(30,32,44,0.97), rgba(16,17,24,0.97))', border: `2px solid ${color}`, boxShadow: `0 0 ${20 + 60 * glow}px ${-4 + 10 * glow}px ${color}${hex2(40 + glow * 150)}, 0 24px 60px rgba(0,0,0,0.55)` }} />
      <div style={{ position: 'absolute', left: 26, top: 24 }}><Icon name={node.icon} color={color} /></div>
      <div style={{ position: 'absolute', left: 26, right: 16, top: 98, fontFamily: FONT, color: C.text, fontSize: 32, fontWeight: 800, whiteSpace: 'nowrap' }}>{node.title}</div>
      <div style={{ position: 'absolute', left: 26, right: 16, top: 146, fontFamily: FONT, color: C.dim, fontSize: 20, whiteSpace: 'nowrap' }}>{node.sub}</div>
      <div style={{ position: 'absolute', right: 20, top: 22, padding: '3px 12px', borderRadius: 999, border: `1.5px solid ${color}88`, fontFamily: FONT, fontSize: 16, fontWeight: 700, color }}>{tag}</div>
    </div>
  );
};

const Edge = ({ x1, x2, y, progress, color, flowing, frame }) => {
  const len = x2 - x1;
  return (
    <svg style={{ position: 'absolute', left: x1, top: y - 30, overflow: 'visible' }} width={len} height={60}>
      <line x1={0} y1={30} x2={len} y2={30} stroke="rgba(255,255,255,0.10)" strokeWidth={3} strokeDasharray="2 12" strokeLinecap="round" />
      <line x1={0} y1={30} x2={len * progress} y2={30} stroke={color} strokeWidth={4} strokeLinecap="round" style={{ filter: `drop-shadow(0 0 8px ${color})` }} />
      {progress > 0.98 && <path d={`M${len - 16} 18 L${len} 30 L${len - 16} 42`} fill="none" stroke={color} strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" />}
      {/* packets of data running along the wire */}
      {flowing > 0 && [0, 0.5].map((offset) => {
        const p = ((frame / 30 + offset) % 1) * len;
        return <circle key={offset} cx={p} cy={30} r={6} fill="#fff" opacity={flowing * (0.3 + 0.7 * Math.sin((p / len) * Math.PI))} style={{ filter: `drop-shadow(0 0 10px ${color})` }} />;
      })}
    </svg>
  );
};

const Fact = ({ node, x, y, show }) => {
  if (!node.fact) return null;
  const { color } = KIND[node.kind];
  return (
    <div style={{ position: 'absolute', left: x - 160, top: y, width: NODE_W + 320, opacity: show, transform: `translateY(${(1 - show) * 22}px)`, fontFamily: FONT, textAlign: 'center' }}>
      <div style={{ width: 3, height: 36, margin: '0 auto 12px', background: `linear-gradient(${color}, transparent)` }} />
      <div style={{ color: C.soft, fontSize: 23, lineHeight: 1.55 }}>{node.fact}</div>
    </div>
  );
};

/** The actions drop out of the panel step, the way they are listed next to the cursor. */
const Chips = ({ node, cx, y, local, start, fade }) => (
  <div style={{ position: 'absolute', left: cx - 400, top: y, width: 800, display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 12, opacity: fade }}>
    {[...node.chips, node.more].map((label, i) => {
      const t = spring({ frame: local - start - i * 3, fps: FPS, config: { damping: 13, mass: 0.7 } });
      const first = i === 0, last = i === node.chips.length;
      return (
        <div key={label} style={{ transform: `translateY(${(1 - t) * -70}px) scale(${0.4 + 0.6 * t})`, opacity: Math.min(1, t * 1.4), padding: '8px 18px', borderRadius: 999, border: `1.5px solid ${first ? C.me : last ? 'transparent' : 'rgba(127,212,255,0.55)'}`, background: first ? 'rgba(124,255,178,0.16)' : last ? 'transparent' : 'rgba(20,21,28,0.92)', color: first ? '#dfffee' : last ? C.dim : C.soft, fontFamily: FONT, fontSize: 20, fontWeight: 600, whiteSpace: 'nowrap', boxShadow: last ? 'none' : '0 8px 24px rgba(0,0,0,0.45)' }}>{label}</div>
      );
    })}
  </div>
);

const Pipeline = ({ p, frame }) => {
  const local = frame - p.start;
  const n = p.nodes.length;
  const idx = Math.floor(local / STEP);
  const finished = tween(local, n * STEP - 6, n * STEP + 30); // the walk is over: everything lights up
  return (
    <>
      {p.nodes.map((node, i) => {
        const t0 = i * STEP;
        const appear = spring({ frame: local - t0, fps: FPS, config: { damping: 14, mass: 0.8 } });
        const active = tween(local, t0, t0 + 10) * (1 - tween(local, t0 + STEP - 6, t0 + STEP + 6));
        const edge = tween(local, t0 + STEP - 30, t0 + STEP - 2);
        const shown = tween(local, t0 + 12, t0 + 26) * (1 - tween(local, t0 + STEP - 4, t0 + STEP + 8));
        return (
          <React.Fragment key={node.title}>
            {i < n - 1 && <Edge x1={nodeX(i) + NODE_W + 14} x2={nodeX(i + 1) - 14} y={NODE_Y + NODE_H / 2} progress={edge} color={KIND[node.kind].color} flowing={i < idx ? 0.9 : 0} frame={frame + i * 9} />}
            <Node node={node} x={nodeX(i)} y={NODE_Y} appear={appear} active={Math.max(active, finished * 0.5)} done={i < idx} />
            <Fact node={node} x={nodeX(i)} y={NODE_Y + NODE_H + 18} show={shown} />
            {node.chips && shown > 0 && <Chips node={node} cx={nodeX(i) + NODE_W / 2} y={NODE_Y + NODE_H + 40} local={local} start={t0 + 10} fade={shown > 0.99 ? 1 : Math.min(1, shown * 3)} />}
          </React.Fragment>
        );
      })}
    </>
  );
};

/** Where the camera is while a line is walked through: close on the active step, then pulled back. */
function camera(p, frame) {
  const local = frame - p.start;
  const n = p.nodes.length;
  const centre = (i) => nodeX(i) + NODE_W / 2;
  const stepF = Math.min(n - 1, Math.max(0, local / STEP));
  const i = Math.floor(stepF), f = stepF - i;
  // Hold on a step, then glide to the next during the last third of its time.
  const glide = interpolate(f, [0.64, 1], [0, 1], { ...clamp, easing: Easing.inOut(Easing.cubic) });
  const focusX = centre(i) + (centre(Math.min(n - 1, i + 1)) - centre(i)) * glide;
  const end = n * STEP;
  const out = interpolate(local, [end - 4, end + 44], [0, 1], { ...clamp, easing: Easing.inOut(Easing.cubic) });
  const fit = 1740 / (lineWidth(p) - 2 * LEFT + 40);
  const scale = ZOOM + (fit - ZOOM) * out;
  const x = focusX + (lineWidth(p) / 2 - focusX) * out;
  const ty = (290 - NODE_Y * ZOOM) * (1 - out) + (430 - (NODE_Y + NODE_H / 2) * fit) * out;
  return { x, scale, ty, out };
}

const Heading = ({ p, frame }) => {
  const local = frame - p.start;
  const end = p.nodes.length * STEP;
  const show = tween(local, -34, -10) * (1 - tween(local, end + HOLD - 34, end + HOLD - 14));
  return (
    <div style={{ position: 'absolute', left: 90, top: 64, opacity: show, transform: `translateX(${(1 - tween(local, -34, -10)) * -40}px)`, fontFamily: FONT, display: 'flex', alignItems: 'center', gap: 22 }}>
      <div style={{ width: 16, height: 84, borderRadius: 8, background: p.color, boxShadow: `0 0 30px ${p.color}` }} />
      <div>
        <div style={{ fontSize: 64, fontWeight: 900, color: C.text, lineHeight: 1.1 }}>{p.title}</div>
        <div style={{ fontSize: 26, color: C.dim, marginTop: 6 }}>{p.sub}</div>
      </div>
    </div>
  );
};

const StepCounter = ({ p, frame }) => {
  const local = frame - p.start;
  const n = p.nodes.length;
  const show = tween(local, 0, 12) * (1 - tween(local, n * STEP - 4, n * STEP + 10));
  const i = Math.min(n - 1, Math.max(0, Math.floor(local / STEP)));
  return (
    <div style={{ position: 'absolute', right: 90, top: 92, opacity: show, fontFamily: FONT, display: 'flex', gap: 10, alignItems: 'center' }}>
      {p.nodes.map((_n, k) => <div key={k} style={{ width: k === i ? 46 : 14, height: 14, borderRadius: 7, background: k <= i ? p.color : 'rgba(255,255,255,0.18)' }} />)}
      <div style={{ marginLeft: 14, fontSize: 26, color: C.dim, fontVariantNumeric: 'tabular-nums' }}>{i + 1} / {n}</div>
    </div>
  );
};

/** Who does what: shown while a line is on screen. */
const Legend = ({ show }) => (
  <div style={{ position: 'absolute', right: 90, bottom: 60, opacity: show * 0.95, fontFamily: FONT, display: 'flex', gap: 30, fontSize: 22, color: C.dim }}>
    {Object.values(KIND).map((k) => (
      <div key={k.tag} style={{ display: 'flex', alignItems: 'center', gap: 10 }}><div style={{ width: 16, height: 16, borderRadius: 5, border: `2px solid ${k.color}`, background: `${k.color}33` }} />{k.tag}</div>
    ))}
  </div>
);

/** What the finished line adds up to, under the pulled-back view. */
const Summary = ({ p, frame }) => {
  const local = frame - p.start - p.nodes.length * STEP;
  if (local < 20) return null;
  return (
    <div style={{ position: 'absolute', left: 0, right: 0, top: 610, fontFamily: FONT, textAlign: 'center' }}>
      <div style={{ display: 'flex', justifyContent: 'center', gap: 26 }}>
        {p.summary.map((word, i) => {
          const t = spring({ frame: local - 30 - i * 8, fps: FPS, config: { damping: 14 } });
          return <div key={word} style={{ opacity: Math.min(1, t), transform: `translateY(${(1 - t) * 30}px)`, padding: '14px 36px', borderRadius: 20, border: `2px solid ${p.color}`, background: `${p.color}1c`, color: C.text, fontSize: 46, fontWeight: 800 }}>{word}</div>;
        })}
      </div>
      <div style={{ marginTop: 34, fontSize: 30, color: C.dim, opacity: tween(local, 56, 76) }}>{p.after}</div>
    </div>
  );
};

const Walk = ({ p, frame }) => {
  const end = p.start + p.nodes.length * STEP;
  const visible = tween(frame, p.start - 30, p.start - 8) * (1 - tween(frame, end + HOLD - 34, end + HOLD - 14));
  if (visible <= 0) return null;
  const cam = camera(p, frame);
  return (
    <AbsoluteFill style={{ opacity: visible }}>
      <div style={{ position: 'absolute', left: 0, top: 0, width: lineWidth(p), height: 1080, transformOrigin: '0 0', transform: `translate(${960 - cam.x * cam.scale}px, ${cam.ty}px) scale(${cam.scale})` }}>
        <Pipeline p={p} frame={frame} />
      </div>
      <Summary p={p} frame={frame} />
      <Heading p={p} frame={frame} />
      <StepCounter p={p} frame={frame} />
      <Legend show={tween(frame, p.start + 10, p.start + 30)} />
    </AbsoluteFill>
  );
};

/** One line drawn small, for the picture of both of them inside the computer. */
const MiniRow = ({ p, frame, start, left, top, pitch }) => {
  const w = pitch - 40, h = 128;
  return (
    <>
      <div style={{ position: 'absolute', left, top: top - 62, fontFamily: FONT, fontSize: 34, fontWeight: 800, color: p.color, opacity: tween(frame, start, start + 16) }}>{p.title}</div>
      {p.nodes.map((node, i) => {
        const { color } = KIND[node.kind];
        const t = spring({ frame: frame - start - 6 - i * 4, fps: FPS, config: { damping: 14 } });
        const x = left + i * pitch;
        const packet = ((frame / 26 + i * 0.37) % 1);
        return (
          <React.Fragment key={node.title}>
            {i < p.nodes.length - 1 && (
              <svg style={{ position: 'absolute', left: x + w + 4, top: top + h / 2 - 10, opacity: Math.min(1, t) }} width={32} height={20}>
                <path d="M0 10 H28 M21 4 L29 10 L21 16" fill="none" stroke={color} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
                <circle cx={packet * 28} cy={10} r={3.5} fill="#fff" opacity={0.9 * Math.sin(packet * Math.PI)} />
              </svg>
            )}
            <div style={{ position: 'absolute', left: x, top, width: w, height: h, borderRadius: 20, border: `2px solid ${color}`, background: 'rgba(20,21,28,0.94)', boxShadow: `0 0 26px -6px ${color}aa`, opacity: Math.min(1, t), transform: `scale(${0.6 + 0.4 * t})`, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
              <div style={{ transform: 'scale(0.72)', height: 46, marginTop: -8 }}><Icon name={node.icon} color={color} /></div>
              <div style={{ fontFamily: FONT, fontSize: 23, fontWeight: 700, color: C.text, whiteSpace: 'nowrap' }}>{node.short}</div>
            </div>
          </React.Fragment>
        );
      })}
    </>
  );
};

// ---------------------------------------------------------------- scenes around the pipelines
const Title = ({ frame }) => {
  const out = 1 - tween(frame, 74, 94);
  if (out <= 0) return null;
  const a = spring({ frame: frame - 6, fps: FPS, config: { damping: 14 } });
  const b = spring({ frame: frame - 20, fps: FPS, config: { damping: 14 } });
  return (
    <AbsoluteFill style={{ opacity: out, fontFamily: FONT, alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ position: 'relative', width: 240, height: 150, marginBottom: 20 }}>
        <Pointer color={C.me} size={120} style={{ position: 'absolute', left: 20 - (1 - a) * 200, top: 0, opacity: a, filter: `drop-shadow(0 0 24px ${C.me})` }} />
        <Pointer color={C.ai} size={96} style={{ position: 'absolute', left: 120 + (1 - b) * 220, top: 44, opacity: b, transform: 'scaleX(-1)', filter: `drop-shadow(0 0 24px ${C.ai})` }} />
      </div>
      <div style={{ fontSize: 132, fontWeight: 900, color: C.text, letterSpacing: 8, opacity: a, transform: `translateY(${(1 - a) * 40}px)` }}><span style={{ color: C.me }}>指</span><span style={{ color: C.ai }}>点</span></div>
      <div style={{ fontSize: 46, fontWeight: 700, color: C.soft, marginTop: 10, opacity: b, transform: `translateY(${(1 - b) * 30}px)` }}>它是怎么工作的</div>
    </AbsoluteFill>
  );
};

const Both = ({ frame }) => {
  const local = frame - BOTH_AT;
  const show = tween(local, 0, 22) * (1 - tween(frame, CLOSE_AT - 22, CLOSE_AT));
  if (show <= 0) return null;
  const box = spring({ frame: local - 4, fps: FPS, config: { damping: 16 } });
  const cloud = tween(local, 84, 108);
  const cut = tween(local, 112, 132);
  return (
    <AbsoluteFill style={{ opacity: show, fontFamily: FONT }}>
      {/* the boundary: your computer */}
      <div style={{ position: 'absolute', left: 70, top: 170, width: 1440, height: 740, borderRadius: 44, border: `3px solid rgba(124,255,178,${0.6 * box})`, background: `rgba(124,255,178,${0.035 * box})`, boxShadow: `0 0 ${80 * box}px rgba(124,255,178,${0.18 * box}), inset 0 0 ${120 * box}px rgba(124,255,178,${0.05 * box})`, transform: `scale(${0.96 + 0.04 * box})` }} />
      <div style={{ position: 'absolute', left: 124, top: 140, padding: '10px 32px', borderRadius: 999, background: C.bg, border: `2px solid ${C.me}`, color: C.me, fontSize: 36, fontWeight: 800, opacity: box }}>你的电脑</div>
      <MiniRow p={ASK} frame={frame} start={BOTH_AT + 16} left={124} top={310} pitch={194} />
      <MiniRow p={ACT} frame={frame} start={BOTH_AT + 44} left={124} top={610} pitch={194} />
      <div style={{ position: 'absolute', left: 124 + 5 * 194 + 6, top: 610, height: 128, display: 'flex', alignItems: 'center', fontSize: 26, lineHeight: 1.5, color: C.app, opacity: tween(local, 70, 90) }}>全是确定的程序<br />不经过模型</div>
      <div style={{ position: 'absolute', left: 124, top: 800, fontSize: 28, color: C.dim, opacity: tween(local, 78, 98) }}>截屏、模型、文件转换，都在这条线以内。</div>
      {/* outside: the cloud nothing is sent to */}
      <svg style={{ position: 'absolute', left: 1512, top: 480, opacity: cloud }} width="100" height="20"><line x1="4" y1="10" x2="96" y2="10" stroke={C.dim} strokeWidth="3" strokeDasharray="6 10" strokeLinecap="round" /></svg>
      <div style={{ position: 'absolute', left: 1600, top: 380, width: 280, opacity: cloud, textAlign: 'center' }}>
        <svg viewBox="0 0 120 80" width="230" height="153">
          <path d="M34 62h54a20 20 0 0 0 3-39.8A28 28 0 0 0 37 26a18 18 0 0 0-3 36z" fill="none" stroke={C.dim} strokeWidth="3" strokeLinejoin="round" />
          {cut > 0 && <path d={`M22 12 L${22 + 78 * cut} ${12 + 58 * cut}`} stroke={C.bad} strokeWidth="6" strokeLinecap="round" />}
        </svg>
        <div style={{ fontSize: 30, color: C.dim, marginTop: 2 }}>云端</div>
        <div style={{ marginTop: 40, fontSize: 120, fontWeight: 900, color: C.me, lineHeight: 1, opacity: tween(local, 128, 146), transform: `scale(${0.6 + 0.4 * spring({ frame: local - 128, fps: FPS, config: { damping: 11 } })})` }}>0</div>
        <div style={{ fontSize: 34, fontWeight: 800, color: C.me, marginTop: 6, opacity: tween(local, 134, 152) }}>字节上传</div>
      </div>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 952, textAlign: 'center', fontSize: 38, fontWeight: 800, color: C.text, opacity: tween(local, 150, 172) }}>不联网，不要显卡，<span style={{ color: C.me }}>断网照常用</span></div>
    </AbsoluteFill>
  );
};

const Close = ({ frame }) => {
  const local = frame - CLOSE_AT;
  if (local < -4) return null;
  const a = spring({ frame: local - 4, fps: FPS, config: { damping: 16 } });
  const b = spring({ frame: local - 30, fps: FPS, config: { damping: 16 } });
  return (
    <AbsoluteFill style={{ fontFamily: FONT, alignItems: 'center', justifyContent: 'center', opacity: tween(local, -4, 14) }}>
      <div style={{ fontSize: 104, fontWeight: 900, color: C.text, textAlign: 'center', lineHeight: 1.25, opacity: a, transform: `translateY(${(1 - a) * 40}px)` }}>让所有人都能用上<br /><span style={{ color: C.me }}>更简单的 AI</span></div>
      <div style={{ marginTop: 50, display: 'flex', alignItems: 'center', gap: 22, opacity: b, transform: `translateY(${(1 - b) * 26}px)` }}>
        <Pointer color={C.me} size={54} />
        <div style={{ fontSize: 50, fontWeight: 800, color: C.text }}>指点 · 智能指针</div>
        <Pointer color={C.ai} size={54} style={{ transform: 'scaleX(-1)' }} />
      </div>
      <div style={{ marginTop: 22, fontSize: 26, color: C.dim, opacity: b }}>开源 · Apache-2.0　github.com/misakamikotoghr-5205/ZhiDian-Open</div>
    </AbsoluteFill>
  );
};

export const Flow = () => {
  const frame = useCurrentFrame();
  const camX = frame < ASK_END + HOLD ? camera(ASK, frame).x : frame < ACT_END + HOLD ? camera(ACT, frame).x : 0;
  return (
    <AbsoluteFill>
      <Backdrop frame={frame} camX={camX} />
      <Title frame={frame} />
      <Walk p={ASK} frame={frame} />
      <Walk p={ACT} frame={frame} />
      <Both frame={frame} />
      <Close frame={frame} />
      <div style={{ position: 'absolute', left: 0, top: 0, height: 6, width: (frame / TOTAL) * 1920, background: `linear-gradient(90deg, ${C.me}, ${C.ai})` }} />
    </AbsoluteFill>
  );
};
