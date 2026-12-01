import React from 'react';
import { AbsoluteFill, Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';

export const FPS = 30;
export const SLIDE_FRAMES = 240; // 8 seconds per slide -> 48s total 6-slide video, settles cleanly by frame 175
export const TOTAL_SLIDES = 6;
export const TOTAL_FRAMES = SLIDE_FRAMES * TOTAL_SLIDES;

export const C = {
  bg: '#06080D',
  bgDeep: '#030508',
  surface: '#0C121D',
  surfaceHi: '#121B2B',
  surfaceElevated: '#172235',
  line: 'rgba(226, 232, 240, 0.11)',
  lineStrong: 'rgba(226, 232, 240, 0.20)',
  specular: 'rgba(255, 255, 255, 0.12)',
  text: '#F8FAFC',
  soft: '#CBD5E1',
  muted: '#94A3B8',
  dim: '#64748B',
  mint: '#34F5C5',
  mintSoft: 'rgba(52, 245, 197, 0.12)',
  cyan: '#38BDF8',
  cyanSoft: 'rgba(56, 189, 248, 0.12)',
  amber: '#F59E0B',
  amberSoft: 'rgba(245, 158, 11, 0.13)',
  coral: '#FB7185',
  coralSoft: 'rgba(251, 113, 133, 0.12)',
  ink: '#031C14',
};

export const FONT_SANS = '"Noto Sans CJK SC", "PingFang SC", "Microsoft YaHei", system-ui, -apple-system, sans-serif';
export const FONT_MONO = '"JetBrains Mono", "SFMono-Regular", Consolas, monospace';

export const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' };
export const easeOut = Easing.bezier(0.16, 1, 0.3, 1);

export function useEnter(delay = 0, config = { damping: 19, stiffness: 135, mass: 0.85 }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return spring({ frame: Math.max(0, frame - delay), fps, config });
}

export function tween(frame, from, to, a = 0, b = 1) {
  return interpolate(frame, [from, to], [a, b], { ...clamp, easing: easeOut });
}

export function enterStyle(progress, dy = 26, scaleFrom = 0.98) {
  return {
    opacity: interpolate(progress, [0, 1], [0, 1], clamp),
    transform: `translate3d(0, ${interpolate(progress, [0, 1], [dy, 0], clamp)}px, 0) scale(${interpolate(progress, [0, 1], [scaleFrom, 1], clamp)})`,
  };
}

export function maskRevealStyle(progress, dy = 36) {
  return {
    opacity: interpolate(progress, [0, 0.5, 1], [0, 0.9, 1], clamp),
    transform: `translate3d(0, ${interpolate(progress, [0, 1], [dy, 0], clamp)}px, 0)`,
  };
}

export const AnimatedCounter = ({ from = 0, to = 100, start = 12, duration = 42, decimals = 0, prefix = '', suffix = '', style = {} }) => {
  const frame = useCurrentFrame();
  const val = interpolate(frame, [start, start + duration], [from, to], { ...clamp, easing: easeOut });
  return (
    <span style={{ fontVariantNumeric: 'tabular-nums', ...style }}>
      {prefix}{val.toFixed(decimals)}{suffix}
    </span>
  );
};

export const BentoCard = ({
  children,
  style = {},
  elevated = false,
  glow = null,
  padding = 28,
}) => {
  const glowMap = {
    mint: 'radial-gradient(120% 90% at 15% 0%, rgba(52, 245, 197, 0.11) 0%, rgba(12, 18, 29, 0) 62%)',
    cyan: 'radial-gradient(120% 90% at 85% 0%, rgba(56, 189, 248, 0.11) 0%, rgba(12, 18, 29, 0) 62%)',
    amber: 'radial-gradient(120% 90% at 50% 0%, rgba(245, 158, 11, 0.11) 0%, rgba(12, 18, 29, 0) 62%)',
    coral: 'radial-gradient(120% 90% at 15% 0%, rgba(251, 113, 133, 0.11) 0%, rgba(12, 18, 29, 0) 62%)',
  };
  const baseGrad = elevated
    ? 'linear-gradient(170deg, rgba(23, 34, 53, 0.94) 0%, rgba(12, 18, 29, 0.96) 100%)'
    : 'linear-gradient(170deg, rgba(17, 25, 40, 0.92) 0%, rgba(10, 15, 24, 0.96) 100%)';

  return (
    <div style={{
      background: glow && glowMap[glow] ? `${glowMap[glow]}, ${baseGrad}` : baseGrad,
      border: `1px solid ${elevated ? C.lineStrong : C.line}`,
      borderRadius: 24,
      boxShadow: elevated
        ? `0 28px 64px rgba(0, 0, 0, 0.52), inset 0 1px 0 ${C.specular}`
        : `0 18px 42px rgba(0, 0, 0, 0.38), inset 0 1px 0 rgba(255, 255, 255, 0.07)`,
      padding,
      position: 'relative',
      overflow: 'hidden',
      ...style,
    }}>
      {children}
    </div>
  );
};

export const Eyebrow = ({ index, label, right, color = C.mint }) => (
  <div style={{
    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
    marginBottom: 14,
  }}>
    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
      {index ? (
        <span style={{
          fontFamily: FONT_MONO, fontSize: 13, fontWeight: 700,
          color, letterSpacing: 1.2,
          padding: '3px 9px', borderRadius: 6,
          background: 'rgba(255,255,255,0.05)',
        }}>
          {index}
        </span>
      ) : null}
      <span style={{
        fontFamily: FONT_MONO, fontSize: 13, fontWeight: 700,
        color: C.muted, letterSpacing: 1.6, textTransform: 'uppercase',
      }}>
        {label}
      </span>
    </div>
    {right ? (
      <span style={{ fontFamily: FONT_MONO, fontSize: 13, color, fontWeight: 600 }}>
        {right}
      </span>
    ) : null}
  </div>
);

export const CursorPointer = ({ x, y, color = C.mint, label = '', ripple = 0, scale = 1 }) => (
  <div style={{
    position: 'absolute', left: x, top: y,
    transform: `translate(-4px, -3px) scale(${scale})`,
    pointerEvents: 'none', zIndex: 40,
  }}>
    {ripple > 0 && ripple < 1 ? (
      <div style={{
        position: 'absolute', left: 4, top: 4,
        width: 58, height: 58, borderRadius: '50%',
        border: `2.5px solid ${color}`,
        transform: `translate(-50%, -50%) scale(${0.35 + ripple * 1.55})`,
        opacity: 1 - ripple,
      }} />
    ) : null}
    <svg width="34" height="34" viewBox="0 0 28 28" style={{ filter: 'drop-shadow(0 6px 14px rgba(0,0,0,0.68))' }}>
      <path d="M4 3 L24 11.5 L15.2 15.0 L11.8 23.8 Z" fill={color} stroke="#05080D" strokeWidth="1.8" strokeLinejoin="round" />
    </svg>
    {label ? (
      <div style={{
        position: 'absolute', left: 24, top: 21,
        background: color, color: C.ink,
        padding: '4px 12px', borderRadius: 8,
        fontSize: 13, fontWeight: 800, whiteSpace: 'nowrap',
        boxShadow: '0 8px 20px rgba(0,0,0,0.48)',
      }}>
        {label}
      </div>
    ) : null}
  </div>
);

/**
 * Engineering pillar icons used on Slide 04:
 * - ui -> Interaction & UI pillar
 * - systems -> Systems & Geometry pillar
 * - eval -> Verification & Full-Stack pillar
 */
export const ModelIcon = ({ model, size = 56 }) => {
  if (model === 'ui') {
    return (
      <div style={{
        width: size, height: size, borderRadius: 16,
        background: 'linear-gradient(145deg, rgba(217, 119, 87, 0.22), rgba(24, 15, 13, 0.96))',
        border: '1px solid rgba(217, 119, 87, 0.48)',
        boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.16), 0 10px 24px rgba(0,0,0,0.38)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
      }}>
        <svg width={size * 0.62} height={size * 0.62} viewBox="0 0 24 24" fill="none">
          <path
            d="m4.7144 15.9555 4.7174-2.6471.079-.2307-.079-.1275h-.2307l-.7893-.0486-2.6956-.0729-2.3375-.0971-2.2646-.1214-.5707-.1215-.5343-.7042.0546-.3522.4797-.3218.686.0608 1.5179.1032 2.2767.1578 1.6514.0972 2.4468.255h.3886l.0546-.1579-.1336-.0971-.1032-.0972L6.973 9.8356l-2.55-1.6879-1.3356-.9714-.7225-.4918-.3643-.4614-.1578-1.0078.6557-.7225.8803.0607.2246.0607.8925.686 1.9064 1.4754 2.4893 1.8336.3643.3035.1457-.1032.0182-.0728-.164-.2733-1.3539-2.4467-1.445-2.4893-.6435-1.032-.17-.6194c-.0607-.255-.1032-.4674-.1032-.7285L6.287.1335 6.6997 0l.9957.1336.419.3642.6192 1.4147 1.0018 2.2282 1.5543 3.0296.4553.8985.2429.8318.091.255h.1579v-.1457l.1275-1.706.2368-2.0947.2307-2.6957.0789-.7589.3764-.9107.7468-.4918.5828.2793.4797.686-.0668.4433-.2853 1.8517-.5586 2.9021-.3643 1.9429h.2125l.2429-.2429.9835-1.3053 1.6514-2.0643.7286-.8196.85-.9046.5464-.4311h1.0321l.759 1.1293-.34 1.1657-1.0625 1.3478-.8804 1.1414-1.2628 1.7-.7893 1.36.0729.1093.1882-.0183 2.8535-.607 1.5421-.2794 1.8396-.3157.8318.3886.091.3946-.3278.8075-1.967.4857-2.3072.4614-3.4364.8136-.0425.0304.0486.0607 1.5482.1457.6618.0364h1.621l3.0175.2247.7892.522.4736.6376-.079.4857-1.2142.6193-1.6393-.3886-3.825-.9107-1.3113-.3279h-.1822v.1093l1.0929 1.0686 2.0035 1.8092 2.5075 2.3314.1275.5768-.3218.4554-.34-.0486-2.2039-1.6575-.85-.7468-1.9246-1.621h-.1275v.17l.4432.6496 2.3436 3.5214.1214 1.0807-.17.3521-.6071.2125-.6679-.1214-1.3721-1.9246L14.38 17.959l-1.1414-1.9428-.1397.079-.674 7.2552-.3156.3703-.7286.2793-.6071-.4614-.3218-.7468.3218-1.4753.3886-1.9246.3157-1.53.2853-1.9004.17-.6314-.0121-.0425-.1397.0182-1.4328 1.9672-2.1796 2.9446-1.7243 1.8456-.4128.164-.7164-.3704.0667-.6618.4008-.5889 2.386-3.0357 1.4389-1.882.929-1.0868-.0062-.1579h-.0546l-6.3385 4.1164-1.1293.1457-.4857-.4554.0608-.7467.2307-.2429 1.9064-1.3114Z"
            fill="#D97757"
          />
        </svg>
      </div>
    );
  }
  if (model === 'systems') {
    return (
      <div style={{
        width: size, height: size, borderRadius: 16,
        background: 'linear-gradient(145deg, rgba(16, 163, 127, 0.24), rgba(10, 22, 20, 0.96))',
        border: '1px solid rgba(16, 163, 127, 0.50)',
        boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.16), 0 10px 24px rgba(0,0,0,0.38)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
      }}>
        <svg width={size * 0.62} height={size * 0.62} viewBox="0 0 24 24" fill="none">
          <path
            fillRule="evenodd"
            clipRule="evenodd"
            d="M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z"
            fill="#19C37D"
          />
        </svg>
      </div>
    );
  }
  // Verification & Full-Stack pillar icon
  return (
    <div style={{
      width: size, height: size, borderRadius: 16,
      background: 'linear-gradient(145deg, rgba(49, 134, 255, 0.22), rgba(14, 18, 30, 0.96))',
      border: '1px solid rgba(96, 165, 250, 0.45)',
      boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.16), 0 10px 24px rgba(0,0,0,0.38)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
    }}>
      <svg width={size * 0.64} height={size * 0.64} viewBox="0 0 24 24" fill="none">
        <defs>
          <linearGradient gradientUnits="userSpaceOnUse" id="gemG0" x1="7" x2="11" y1="15.5" y2="12">
            <stop stopColor="#08B962" />
            <stop offset="1" stopColor="#08B962" stopOpacity="0" />
          </linearGradient>
          <linearGradient gradientUnits="userSpaceOnUse" id="gemG1" x1="8" x2="11.5" y1="5.5" y2="11">
            <stop stopColor="#F94543" />
            <stop offset="1" stopColor="#F94543" stopOpacity="0" />
          </linearGradient>
          <linearGradient gradientUnits="userSpaceOnUse" id="gemG2" x1="3.5" x2="17.5" y1="13.5" y2="12">
            <stop stopColor="#FABC12" />
            <stop offset="0.46" stopColor="#FABC12" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d="M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z" fill="#3186FF" />
        <path d="M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z" fill="url(#gemG0)" />
        <path d="M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z" fill="url(#gemG1)" />
        <path d="M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z" fill="url(#gemG2)" />
      </svg>
    </div>
  );
};

export const SlideShell = ({
  index,
  total = TOTAL_SLIDES,
  section,
  sectionEn,
  title,
  subtitle,
  accent = C.mint,
  noExitFade = false,
  showFooter = true,
  children,
}) => {
  const frame = useCurrentFrame();
  const fadeIn = tween(frame, 0, 14, 0, 1);
  const fadeOut = noExitFade ? 1 : interpolate(frame, [SLIDE_FRAMES - 14, SLIDE_FRAMES], [1, 0], clamp);
  const opacity = Math.min(fadeIn, fadeOut);
  const scale = noExitFade
    ? interpolate(frame, [0, 18], [0.992, 1], { ...clamp, easing: easeOut })
    : interpolate(frame, [0, 18, SLIDE_FRAMES - 14, SLIDE_FRAMES], [0.992, 1, 1, 0.994], clamp);
  const headEnter = useEnter(2);
  const driftX = Math.sin(frame / 52) * 32;
  const driftY = Math.cos(frame / 60) * 20;

  return (
    <AbsoluteFill style={{
      backgroundColor: C.bg,
      fontFamily: FONT_SANS,
      color: C.text,
      opacity,
      transform: `scale(${scale})`,
      overflow: 'hidden',
    }}>
      {/* Soft atmospheric aurora light pools */}
      <div style={{
        position: 'absolute', width: 1080, height: 1080, borderRadius: '50%',
        left: -260 + driftX, top: -420 + driftY,
        background: 'radial-gradient(circle, rgba(52, 245, 197, 0.08) 0%, rgba(52, 245, 197, 0) 68%)',
        pointerEvents: 'none',
      }} />
      <div style={{
        position: 'absolute', width: 1020, height: 1020, borderRadius: '50%',
        right: -260 - driftX, bottom: -420 - driftY,
        background: 'radial-gradient(circle, rgba(56, 189, 248, 0.075) 0%, rgba(56, 189, 248, 0) 68%)',
        pointerEvents: 'none',
      }} />

      {/* Top Precision Timeline Progress Bar */}
      <div style={{ position: 'absolute', left: 0, top: 0, right: 0, height: 4, background: 'rgba(255,255,255,0.05)' }}>
        <div style={{
          height: '100%',
          width: `${((index - 1 + Math.min(1, frame / (SLIDE_FRAMES - 1))) / total) * 100}%`,
          background: `linear-gradient(90deg, ${C.mint}, ${C.cyan})`,
        }} />
      </div>

      {/* Restrained Header Bar (Slides 02..06 only — NO repeated author or model spam) */}
      {section ? (
        <div style={{
          position: 'absolute', left: 72, right: 72, top: 34,
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          ...enterStyle(headEnter, 14, 1),
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <span style={{
              fontFamily: FONT_MONO, fontWeight: 800, fontSize: 14,
              color: C.ink, background: accent,
              padding: '4px 11px', borderRadius: 6, letterSpacing: 0.8,
            }}>
              0{index}
            </span>
            <span style={{ fontWeight: 700, fontSize: 16, color: C.soft, letterSpacing: 0.5 }}>
              {section}
            </span>
            <span style={{ color: C.dim, fontSize: 14, fontFamily: FONT_MONO, letterSpacing: 1.6 }}>
              / {sectionEn}
            </span>
          </div>

          <div style={{
            display: 'flex', alignItems: 'center', gap: 14,
            fontSize: 14, fontFamily: FONT_MONO, color: C.muted,
          }}>
            <span style={{ color: C.soft, fontWeight: 600 }}>指点 ZhiDian v0.5</span>
            <span style={{ color: C.dim }}>|</span>
            <span style={{ color: accent, fontWeight: 700 }}>
              {String(index).padStart(2, '0')} / {String(total).padStart(2, '0')}
            </span>
          </div>
        </div>
      ) : null}

      {/* Main Slide Title Block */}
      {title ? (
        <div style={{
          position: 'absolute', left: 72, right: 72, top: 84,
          ...maskRevealStyle(headEnter, 20),
        }}>
          <div style={{
            fontSize: 42, fontWeight: 800, letterSpacing: -0.9,
            lineHeight: 1.16, color: C.text,
          }}>
            {title}
          </div>
          {subtitle ? (
            <div style={{ fontSize: 19, color: C.muted, marginTop: 8, fontWeight: 400, letterSpacing: 0.1 }}>
              {subtitle}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Slide Content Stage */}
      <div style={{ position: 'absolute', inset: 0 }}>
        {children}
      </div>

      {/* Minimal Footer (Slides 02..06 only — zero author/model repetition) */}
      {showFooter ? (
        <div style={{
          position: 'absolute', left: 72, right: 72, bottom: 20,
          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          fontSize: 13.5, color: C.dim, letterSpacing: 0.3,
          borderTop: '1px solid rgba(226, 232, 240, 0.08)', paddingTop: 10,
        }}>
          <span>指点 ZhiDian · Screen-Native Offline Desktop Agent</span>
          <span style={{ fontFamily: FONT_MONO }}>Apache-2.0 · github.com/misakamikotoghr-5205/ZhiDian-Open</span>
        </div>
      ) : null}
    </AbsoluteFill>
  );
};
