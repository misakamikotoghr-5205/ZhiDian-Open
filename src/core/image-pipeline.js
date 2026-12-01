// Pure zero-dependency composable RGBA image pipeline + multi-turn NL patch parser.
// Browser-safe ESM (no Node/Electron/npm imports) shared between renderer preview logic and
// main-side ImageStudioService.
//
// Strict 4-phase ordering eliminates snap-back permanently:
//   Phase 1: AI / Base steps (inpaint -> rmbg -> upscale)
//   Phase 2: Alpha-aware background compositing (compositeBackground: transparent | solid | gradient)
//   Phase 3: RGBA pixel edits delegated to src/core/image-ops.js
//   Phase 4: Finish (roundedCorners with smooth 1px anti-aliasing)

import { applyImageEditOps, describeImageEditOps, parseImageEditOps } from './image-ops.js';

export const AI_STEP_TYPES = Object.freeze(['inpaint', 'rmbg', 'upscale']);

export const PIXEL_STEP_TYPES = Object.freeze([
  'rotate', 'flipH', 'flipV', 'trim', 'cropAspect', 'resize', 'scale',
  'brightness', 'contrast', 'saturation', 'grayscale', 'sepia', 'warmth',
  'invert', 'sharpen', 'blur', 'border',
]);

const AI_ORDER = Object.freeze(Object.assign(Object.create(null), { inpaint: 0, rmbg: 1, upscale: 2 }));
const PIXEL_SET = new Set(PIXEL_STEP_TYPES);
const ALL_VALID_TYPES = new Set([...AI_STEP_TYPES, 'compositeBackground', ...PIXEL_STEP_TYPES, 'roundedCorners']);

// Aligned with src/core/document-themes.js palettes
export const BACKGROUND_PRESETS = Object.freeze({
  transparent: Object.freeze({ id: 'transparent', label: '透明底', style: 'transparent', colors: [], angle: 135 }),
  white:       Object.freeze({ id: 'white',       label: '纯白底', style: 'solid', colors: ['#FFFFFF'], angle: 135 }),
  'id-blue':   Object.freeze({ id: 'id-blue',     label: '证件蓝', style: 'solid', colors: ['#2B6CB0'], angle: 135 }),
  'id-red':    Object.freeze({ id: 'id-red',      label: '证件红', style: 'solid', colors: ['#C53030'], angle: 135 }),
  black:       Object.freeze({ id: 'black',       label: '纯黑底', style: 'solid', colors: ['#0B1221'], angle: 135 }),
  'tech-dark': Object.freeze({ id: 'tech-dark',   label: '暗黑科技蓝渐变', style: 'gradient', colors: ['#060B16', '#0EA5E9'], angle: 135 }),
  business:    Object.freeze({ id: 'business',    label: '商务深蓝渐变', style: 'gradient', colors: ['#0F1E3D', '#2563EB'], angle: 135 }),
  aurora:      Object.freeze({ id: 'aurora',      label: '极光紫蓝渐变', style: 'gradient', colors: ['#13112B', '#7C3AED', '#06B6D4'], angle: 135 }),
  morandi:     Object.freeze({ id: 'morandi',     label: '莫兰迪雅灰渐变', style: 'gradient', colors: ['#243D38', '#B59461'], angle: 135 }),
  warm:        Object.freeze({ id: 'warm',        label: '暖调羊皮纸', style: 'gradient', colors: ['#F5ECE1', '#E5D9CB'], angle: 135 }),
});

const clampByte = (v) => (v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v));
const clampUnit = (v) => (v <= 0 ? 0 : v >= 1 ? 1 : v);

/**
 * Parse a color spec ('#RGB', '#RRGGBB', 'RRGGBB', '#RRGGBBAA', or [r, g, b, a?]) into [r, g, b, a].
 */
export function parseColorRgba(color, fallback = [255, 255, 255, 255]) {
  const fb = Array.isArray(fallback) && fallback.length >= 3
    ? [clampByte(fallback[0]), clampByte(fallback[1]), clampByte(fallback[2]), clampByte(fallback[3] ?? 255)]
    : [255, 255, 255, 255];

  if (Array.isArray(color) || ArrayBuffer.isView(color)) {
    if (color.length < 3) return fb;
    const r = Number(color[0]);
    const g = Number(color[1]);
    const b = Number(color[2]);
    const a = color.length >= 4 ? Number(color[3]) : 255;
    if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return fb;
    return [clampByte(r), clampByte(g), clampByte(b), clampByte(Number.isFinite(a) ? a : 255)];
  }

  if (typeof color !== 'string') return fb;
  const raw = color.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(raw)) {
    return [
      parseInt(raw[0] + raw[0], 16),
      parseInt(raw[1] + raw[1], 16),
      parseInt(raw[2] + raw[2], 16),
      255,
    ];
  }
  if (/^[0-9a-fA-F]{6}$/.test(raw)) {
    return [
      parseInt(raw.slice(0, 2), 16),
      parseInt(raw.slice(2, 4), 16),
      parseInt(raw.slice(4, 6), 16),
      255,
    ];
  }
  if (/^[0-9a-fA-F]{8}$/.test(raw)) {
    return [
      parseInt(raw.slice(0, 2), 16),
      parseInt(raw.slice(2, 4), 16),
      parseInt(raw.slice(4, 6), 16),
      parseInt(raw.slice(6, 8), 16),
    ];
  }
  return fb;
}

/**
 * Straight-alpha Porter-Duff Source-Over composite of an RGBA image onto a transparent, solid,
 * or multi-stop linear gradient background. Never mutates input `rgba`.
 */
export function compositeBackground(rgba, width, height, options = {}) {
  const w = Math.max(0, Math.floor(Number(width) || 0));
  const h = Math.max(0, Math.floor(Number(height) || 0));
  if (w <= 0 || h <= 0 || !rgba || rgba.length < w * h * 4) {
    return new Uint8Array(0);
  }

  const presetDef = options?.preset && Object.prototype.hasOwnProperty.call(BACKGROUND_PRESETS, options.preset)
    ? BACKGROUND_PRESETS[options.preset]
    : null;
  const style = options?.style || presetDef?.style || 'transparent';
  const rawColors = Array.isArray(options?.colors) && options.colors.length > 0
    ? options.colors
    : (presetDef?.colors ?? []);
  const angle = Number.isFinite(Number(options?.angle))
    ? Number(options.angle)
    : (presetDef?.angle ?? 135);

  if (style === 'transparent') {
    return new Uint8Array(rgba.subarray(0, w * h * 4));
  }

  const out = new Uint8Array(w * h * 4);
  const blendPixel = (idx, bgR, bgG, bgB, bgA) => {
    const fgA = rgba[idx + 3];
    if (fgA === 255) {
      out[idx] = rgba[idx];
      out[idx + 1] = rgba[idx + 1];
      out[idx + 2] = rgba[idx + 2];
      out[idx + 3] = 255;
      return;
    }
    if (fgA === 0) {
      out[idx] = clampByte(bgR);
      out[idx + 1] = clampByte(bgG);
      out[idx + 2] = clampByte(bgB);
      out[idx + 3] = clampByte(bgA);
      return;
    }
    const a = fgA / 255;
    const inv = 1 - a;
    if (bgA === 255) {
      out[idx] = clampByte(rgba[idx] * a + bgR * inv);
      out[idx + 1] = clampByte(rgba[idx + 1] * a + bgG * inv);
      out[idx + 2] = clampByte(rgba[idx + 2] * a + bgB * inv);
      out[idx + 3] = 255;
      return;
    }
    const ba = bgA / 255;
    const outA = a + ba * inv;
    if (outA <= 0) {
      out[idx] = 0;
      out[idx + 1] = 0;
      out[idx + 2] = 0;
      out[idx + 3] = 0;
      return;
    }
    const bgWeight = ba * inv;
    out[idx] = clampByte((rgba[idx] * a + bgR * bgWeight) / outA);
    out[idx + 1] = clampByte((rgba[idx + 1] * a + bgG * bgWeight) / outA);
    out[idx + 2] = clampByte((rgba[idx + 2] * a + bgB * bgWeight) / outA);
    out[idx + 3] = clampByte(outA * 255);
  };

  if (style === 'solid' || (style === 'gradient' && rawColors.length === 1)) {
    const [bgR, bgG, bgB, bgA] = parseColorRgba(rawColors[0] ?? '#FFFFFF', [255, 255, 255, 255]);
    const total = w * h * 4;
    for (let idx = 0; idx < total; idx += 4) {
      blendPixel(idx, bgR, bgG, bgB, bgA);
    }
    return out;
  }

  // Multi-stop linear gradient (CSS angle convention: 0° bottom->top, 90° left->right, 135° TL->BR)
  const stopList = rawColors.length >= 2 ? rawColors : ['#060B16', '#0EA5E9'];
  const stops = stopList.map((c) => parseColorRgba(c, [6, 11, 22, 255]));
  const segCount = stops.length - 1;

  const rad = ((angle - 90) * Math.PI) / 180;
  const dx = Math.cos(rad);
  const dy = Math.sin(rad);
  const maxProj = (Math.abs(dx) + Math.abs(dy)) * 0.5 || 1;
  const invSpan = 1 / (2 * maxProj);

  for (let y = 0; y < h; y++) {
    const v = h > 1 ? y / (h - 1) - 0.5 : 0;
    const vProj = v * dy;
    const rowBase = y * w * 4;
    for (let x = 0; x < w; x++) {
      const u = w > 1 ? x / (w - 1) - 0.5 : 0;
      const t = clampUnit((u * dx + vProj) * invSpan + 0.5);
      const scaled = t * segCount;
      const s0 = Math.min(segCount - 1, Math.floor(scaled));
      const localT = scaled - s0;
      const c0 = stops[s0];
      const c1 = stops[s0 + 1];
      const bgR = c0[0] + (c1[0] - c0[0]) * localT;
      const bgG = c0[1] + (c1[1] - c0[1]) * localT;
      const bgB = c0[2] + (c1[2] - c0[2]) * localT;
      const bgA = Math.round(c0[3] + (c1[3] - c0[3]) * localT);
      blendPixel(rowBase + x * 4, bgR, bgG, bgB, bgA);
    }
  }
  return out;
}

/**
 * Apply smooth 1px anti-aliased rounded corners to an RGBA image. Never mutates input `rgba`.
 */
export function roundedCorners(rgba, width, height, radius = 24) {
  const w = Math.max(0, Math.floor(Number(width) || 0));
  const h = Math.max(0, Math.floor(Number(height) || 0));
  if (w <= 0 || h <= 0 || !rgba || rgba.length < w * h * 4) {
    return new Uint8Array(0);
  }
  const out = new Uint8Array(rgba.subarray(0, w * h * 4));
  const maxR = Math.floor(Math.min(w, h) / 2);
  const r = Math.max(0, Math.min(maxR, Math.round(Number(radius) || 0)));
  if (r <= 0) return out;

  const rInner = r - 1;
  const applyCornerPixel = (px, py, cx, cy) => {
    const dx = (px + 0.5) - cx;
    const dy = (py + 0.5) - cy;
    const dist = Math.hypot(dx, dy);
    if (dist <= rInner) return;
    const idx = (py * w + px) * 4 + 3;
    if (dist >= r) {
      out[idx] = 0;
    } else {
      out[idx] = clampByte(out[idx] * (r - dist));
    }
  };

  for (let y = 0; y < r; y++) {
    for (let x = 0; x < r; x++) {
      // Top-left
      applyCornerPixel(x, y, r, r);
      // Top-right
      applyCornerPixel(w - 1 - x, y, w - r, r);
      // Bottom-left
      applyCornerPixel(x, h - 1 - y, r, h - r);
      // Bottom-right
      applyCornerPixel(w - 1 - x, h - 1 - y, w - r, h - r);
    }
  }
  return out;
}

// ---------------------------------------------------------------- Step schema & ordering

function sanitizeSerializable(val) {
  if (val === null || val === undefined) return val;
  const t = typeof val;
  if (t === 'string' || t === 'boolean') return val;
  if (t === 'number') return Number.isFinite(val) ? val : 0;
  if (Array.isArray(val)) return val.map(sanitizeSerializable).filter((x) => x !== undefined);
  if (t === 'object') {
    const obj = {};
    for (const [k, v] of Object.entries(val)) {
      if (typeof v === 'function' || typeof v === 'symbol') continue;
      obj[k] = sanitizeSerializable(v);
    }
    return obj;
  }
  return undefined;
}

function defaultStepLabel(type, params = {}) {
  switch (type) {
    case 'rmbg': return 'AI 抠图(RMBG-1.4)';
    case 'upscale': return 'AI 高清超分(RealESRGAN 4×)';
    case 'inpaint': {
      const regionMap = Object.assign(Object.create(null), {
        'bottom-right': '右下角',
        'top-right': '右上角',
        'bottom-left': '左下角',
        'top-left': '左上角',
        center: '中央',
      });
      const region = params.region || params.param || 'bottom-right';
      return `AI 去水印(${regionMap[region] || region})`;
    }
    case 'compositeBackground': {
      const preset = params.preset && Object.prototype.hasOwnProperty.call(BACKGROUND_PRESETS, params.preset)
        ? BACKGROUND_PRESETS[params.preset]
        : null;
      if (preset) return preset.label;
      if (params.style === 'transparent') return '透明底';
      if (params.style === 'gradient') return '渐变背景合成';
      return '纯色背景合成';
    }
    case 'roundedCorners':
      return `圆角 ${Math.max(0, Math.round(Number(params.radius ?? 24)))}px`;
    default:
      return describeImageEditOps([{ op: type, ...params }]);
  }
}

function toFiniteNumber(val) {
  if (typeof val === 'number') return Number.isFinite(val) ? val : NaN;
  if (typeof val === 'string' && val.trim() !== '') {
    const n = Number(val.trim());
    return Number.isFinite(n) ? n : NaN;
  }
  return NaN;
}

/**
 * Sanitize numeric & color parameters for pixel ops before delegating to src/core/image-ops.js.
 * Returns `null` when a step has no valid actionable parameters (e.g. empty/non-numeric resize or cropAspect).
 */
function sanitizePixelStepParams(type, rawParams = {}) {
  const p = rawParams && typeof rawParams === 'object' ? rawParams : {};
  switch (type) {
    case 'resize': {
      const out = {};
      const w = toFiniteNumber(p.width);
      const h = toFiniteNumber(p.height);
      if (Number.isFinite(w) && w > 0) out.width = Math.max(1, Math.round(w));
      if (Number.isFinite(h) && h > 0) out.height = Math.max(1, Math.round(h));
      if (out.width === undefined && out.height === undefined) return null;
      return out;
    }
    case 'border': {
      const sz = toFiniteNumber(p.size);
      const size = Number.isFinite(sz) && sz > 0 ? Math.max(2, Math.min(200, Math.round(sz))) : 24;
      const color = parseColorRgba(p.color, [255, 255, 255, 255]);
      return { size, color };
    }
    case 'scale': {
      const f = toFiniteNumber(p.factor);
      const factor = Number.isFinite(f) && f > 0 ? Math.max(0.1, Math.min(4, f)) : 1;
      return { factor };
    }
    case 'cropAspect': {
      const rw = toFiniteNumber(p.w);
      const rh = toFiniteNumber(p.h);
      if (!Number.isFinite(rw) || !(rw > 0) || !Number.isFinite(rh) || !(rh > 0)) return null;
      return { w: rw, h: rh };
    }
    case 'rotate': {
      const rawDeg = toFiniteNumber(p.deg);
      const deg = Number.isFinite(rawDeg)
        ? ((((Math.round(rawDeg / 90) * 90) % 360) + 360) % 360)
        : 90;
      return { deg };
    }
    case 'trim': {
      const tol = toFiniteNumber(p.tolerance);
      const tolerance = Number.isFinite(tol) && tol >= 0 ? Math.min(255, Math.round(tol)) : 24;
      return { tolerance };
    }
    case 'brightness': {
      const d = toFiniteNumber(p.delta);
      const delta = Number.isFinite(d) ? Math.max(-1, Math.min(1, d)) : 0;
      return { delta };
    }
    case 'contrast': {
      const f = toFiniteNumber(p.factor);
      const factor = Number.isFinite(f) && f >= 0 ? Math.max(0, Math.min(4, f)) : 1;
      return { factor };
    }
    case 'saturation': {
      const f = toFiniteNumber(p.factor);
      const factor = Number.isFinite(f) && f >= 0 ? Math.max(0, Math.min(4, f)) : 1;
      return { factor };
    }
    case 'sepia': {
      const a = toFiniteNumber(p.amount);
      const amount = Number.isFinite(a) ? Math.max(0, Math.min(1, a)) : 0.55;
      return { amount };
    }
    case 'warmth': {
      const d = toFiniteNumber(p.delta);
      const delta = Number.isFinite(d) ? Math.max(-100, Math.min(100, d)) : 0;
      return { delta };
    }
    case 'sharpen': {
      const a = toFiniteNumber(p.amount);
      const amount = Number.isFinite(a) && a >= 0 ? Math.max(0, Math.min(3, a)) : 0.65;
      return { amount };
    }
    case 'blur': {
      const r = toFiniteNumber(p.radius);
      const radius = Number.isFinite(r) && r > 0 ? Math.max(1, Math.min(12, Math.round(r))) : 2;
      return { radius };
    }
    case 'flipH':
    case 'flipV':
    case 'grayscale':
    case 'invert':
      return {};
    default:
      return sanitizeSerializable(p);
  }
}

/**
 * Normalize an array of canonical or shorthand step definitions into clean serializable PipelineStep[].
 */
export function normalizePipelineSteps(steps = []) {
  if (!Array.isArray(steps)) return [];
  const out = [];
  const seenIds = new Set();

  for (let i = 0; i < steps.length; i++) {
    const raw = steps[i];
    if (!raw || typeof raw !== 'object') continue;
    const type = typeof raw.type === 'string' ? raw.type : (typeof raw.op === 'string' ? raw.op : '');
    if (!ALL_VALID_TYPES.has(type)) continue;

    let rawParams;
    if (raw.params && typeof raw.params === 'object' && !Array.isArray(raw.params)) {
      rawParams = raw.params;
    } else {
      const extra = {};
      for (const [k, v] of Object.entries(raw)) {
        if (k === 'id' || k === 'type' || k === 'op' || k === 'enabled' || k === 'label' || k === 'params') continue;
        if (typeof v === 'function' || typeof v === 'symbol') continue;
        extra[k] = v;
      }
      rawParams = extra;
    }

    let params;
    if (PIXEL_SET.has(type)) {
      const cleanPixel = sanitizePixelStepParams(type, rawParams);
      if (cleanPixel === null) continue;
      params = sanitizeSerializable(cleanPixel);
    } else {
      params = sanitizeSerializable(rawParams);
    }

    // Normalize preset defaults for compositeBackground, roundedCorners, inpaint, upscale
    if (type === 'compositeBackground') {
      const presetDef = params.preset && Object.prototype.hasOwnProperty.call(BACKGROUND_PRESETS, params.preset)
        ? BACKGROUND_PRESETS[params.preset]
        : null;
      if (presetDef) {
        if (!params.style) params.style = presetDef.style;
        if (!Array.isArray(params.colors) || params.colors.length === 0) params.colors = [...presetDef.colors];
        if (!Number.isFinite(toFiniteNumber(rawParams.angle))) params.angle = presetDef.angle;
      } else {
        if (!params.style) params.style = Array.isArray(params.colors) && params.colors.length >= 2 ? 'gradient' : (Array.isArray(params.colors) && params.colors.length === 1 ? 'solid' : 'transparent');
        if (!Array.isArray(params.colors)) params.colors = [];
        if (!Number.isFinite(toFiniteNumber(rawParams.angle))) params.angle = 135;
      }
    } else if (type === 'roundedCorners') {
      const r = toFiniteNumber(rawParams.radius);
      params.radius = Number.isFinite(r) ? Math.max(0, Math.min(256, Math.round(r))) : 24;
    } else if (type === 'inpaint') {
      const region = String(params.region ?? params.param ?? 'bottom-right').trim() || 'bottom-right';
      params.region = region;
    } else if (type === 'upscale') {
      const f = toFiniteNumber(rawParams.factor);
      params.factor = Number.isFinite(f) && f > 0 ? Math.max(1, Math.min(4, Math.round(f))) : 4;
    }

    let id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `step-${type}`;
    if (seenIds.has(id)) {
      let n = 2;
      while (seenIds.has(`${id}-${n}`)) n++;
      id = `${id}-${n}`;
    }
    seenIds.add(id);

    const enabled = raw.enabled !== false;
    const label = typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim() : defaultStepLabel(type, params);

    out.push({ id, type, params, enabled, label });
  }
  return out;
}

/**
 * Filter enabled steps and enforce the strict 4-phase order so snap-back is impossible:
 *   Phase 1: AI (inpaint -> rmbg -> upscale)
 *   Phase 2: compositeBackground
 *   Phase 3: image-ops.js pixel ops (preserving user relative order)
 *   Phase 4: roundedCorners
 */
export function orderPipelineSteps(steps = []) {
  const normalized = normalizePipelineSteps(steps).filter((s) => s.enabled !== false);
  const ai = [];
  const bg = [];
  const pixel = [];
  const finish = [];

  for (const step of normalized) {
    if (step.type in AI_ORDER) ai.push(step);
    else if (step.type === 'compositeBackground') bg.push(step);
    else if (PIXEL_SET.has(step.type)) pixel.push(step);
    else if (step.type === 'roundedCorners') finish.push(step);
  }

  ai.sort((a, b) => AI_ORDER[a.type] - AI_ORDER[b.type]);
  return [...ai, ...bg, ...pixel, ...finish];
}

export function describePipelineSteps(steps = []) {
  const ordered = orderPipelineSteps(steps);
  if (!ordered.length) return '原图（未添加处理步骤）';
  return ordered.map((s) => defaultStepLabel(s.type, s.params)).join(' → ');
}

// ---------------------------------------------------------------- Multi-turn NL patch parser

function upsertStep(list, type, params, tracker) {
  const label = defaultStepLabel(type, params);
  const idx = list.findIndex((s) => s.type === type);
  if (idx >= 0) {
    list[idx] = { ...list[idx], type, params: sanitizeSerializable(params), enabled: true, label };
    tracker.updatedTypes.add(type);
  } else {
    list.push({ id: `step-${type}`, type, params: sanitizeSerializable(params), enabled: true, label });
    tracker.addedTypes.add(type);
  }
}

function removeStep(list, type, tracker) {
  const prevLen = list.length;
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i].type === type) list.splice(i, 1);
  }
  if (list.length !== prevLen) {
    tracker.removedTypes.add(type);
    return true;
  }
  return false;
}

function parseInpaintRegion(text) {
  const rect = /(\d{1,4})\s*[,，]\s*(\d{1,4})\s*[,，]\s*(\d{1,4})\s*[,，]\s*(\d{1,4})/.exec(text);
  if (rect) return `${rect[1]},${rect[2]},${rect[3]},${rect[4]}`;
  if (/(?:右上|top[\s-]?right)/i.test(text)) return 'top-right';
  if (/(?:左上|top[\s-]?left)/i.test(text)) return 'top-left';
  if (/(?:左下|bottom[\s-]?left)/i.test(text)) return 'bottom-left';
  if (/(?:中央|中间|居中|center)/i.test(text)) return 'center';
  return 'bottom-right';
}

const BG_MATCHERS = [
  { preset: 'tech-dark', re: /(?:暗黑科技蓝?渐变底?|暗黑科技底|科技蓝渐变底?|深空科技底|tech-dark)/i },
  { preset: 'business',  re: /(?:商务深蓝渐变底?|商务蓝底|深蓝渐变底?|business\s*(?:bg|background|gradient))/i },
  { preset: 'aurora',    re: /(?:极光紫蓝渐变底?|极光渐变底?|极光底|紫蓝渐变底?|aurora)/i },
  { preset: 'morandi',   re: /(?:莫兰迪雅灰渐变底?|莫兰迪渐变底?|莫兰迪底|雅灰渐变底?|morandi)/i },
  { preset: 'warm',      re: /(?:暖调羊皮纸底?|羊皮纸底|暖色背景|米色背景|warm\s*(?:bg|background|gradient))/i },
  { preset: 'id-blue',   re: /(?:证件蓝底?|纯蓝底|换蓝底|蓝色背景|蓝底|id-blue)/i },
  { preset: 'id-red',    re: /(?:证件红底?|纯红底|换红底|红色背景|红底|id-red)/i },
  { preset: 'white',     re: /(?:纯白底|白色背景|白背景|换白底|改白底|设(?:置)?为?白底|白底(?!色)|white\s*(?:bg|background))/i },
  { preset: 'black',     re: /(?:纯黑底|黑色背景|黑背景|换黑底|改黑底|黑底|black\s*(?:bg|background))/i },
  { preset: 'transparent', re: /(?:透明底|透明背景|去背景色|transparent\s*(?:bg|background)?)/i },
];

/**
 * Multi-turn natural-language pipeline patcher.
 * Preserves existing untouched steps while upserting/removing steps mentioned in `instruction`.
 */
export function parseImagePipelinePatch(instruction, currentSteps = []) {
  const raw = String(instruction ?? '').trim();
  const baseSteps = normalizePipelineSteps(currentSteps).map((s) => ({
    ...s,
    params: sanitizeSerializable(s.params),
  }));

  if (!raw) {
    return {
      matched: false,
      reset: false,
      steps: baseSteps,
      addedTypes: [],
      updatedTypes: [],
      removedTypes: [],
      summary: describePipelineSteps(baseSteps),
    };
  }

  // Reset intent
  if (/^(?:重置|恢复原图|还原原图|清空步骤|清空全部|reset(?:\s+all)?)$/i.test(raw) || /(?:重置全部|恢复原图|清空所有步骤|清空步骤)/i.test(raw)) {
    return {
      matched: true,
      reset: true,
      steps: [],
      addedTypes: [],
      updatedTypes: [],
      removedTypes: baseSteps.map((s) => s.type),
      summary: describePipelineSteps([]),
    };
  }

  const next = baseSteps.map((s) => ({ ...s, params: sanitizeSerializable(s.params) }));
  const tracker = { addedTypes: new Set(), updatedTypes: new Set(), removedTypes: new Set() };
  let matched = false;
  let residual = raw;

  // 1. AI step negations (checked BEFORE positive AI triggers)
  const negRmbg = /(?:取消|关闭|不要|去掉|移除)\s*(?:ai\s*)?(?:抠图|去背景(?!色)|去底|rmbg|cutout)|恢复原背景/gi;
  if (negRmbg.test(residual)) {
    removeStep(next, 'rmbg', tracker);
    matched = true;
    residual = residual.replace(negRmbg, ' ');
  }

  const negUpscale = /(?:取消|关闭|不要|去掉|移除)\s*(?:ai\s*)?(?:超分|高清放大|4\s*[xX×倍]|esrgan|upscale)/gi;
  if (negUpscale.test(residual)) {
    removeStep(next, 'upscale', tracker);
    matched = true;
    residual = residual.replace(negUpscale, ' ');
  }

  const negInpaint = /(?:取消|关闭|不要|去掉|移除)\s*(?:ai\s*)?(?:去水印|消除水印|修补|inpaint)/gi;
  if (negInpaint.test(residual)) {
    removeStep(next, 'inpaint', tracker);
    matched = true;
    residual = residual.replace(negInpaint, ' ');
  }

  // 2. AI step positives
  const posInpaint = /(?:去(?:除|掉)?(?:右上角|左上角|左下角|右下角|中央|中间)?水印|消除(?:右上角|左上角|左下角|右下角|中央|中间)?(?:水印|区域)|inpaint|lama)/gi;
  if (posInpaint.test(residual)) {
    const region = parseInpaintRegion(residual);
    upsertStep(next, 'inpaint', { region }, tracker);
    matched = true;
    residual = residual.replace(posInpaint, ' ');
  }

  const posRmbg = /(?:ai\s*抠图|抠图|抠出主体|去背景(?!色)|去除背景(?!色)|去掉背景(?!色)|rmbg|cutout|remove\s*background)/gi;
  if (posRmbg.test(residual)) {
    upsertStep(next, 'rmbg', {}, tracker);
    matched = true;
    residual = residual.replace(posRmbg, ' ');
  }

  let matchedUpscale = false;
  const posUpscale = /(?:ai\s*)?(?:超分(?:辨率)?|高清放大|放大\s*4\s*[倍xX×]|4\s*[倍xX×]\s*(?:超分|放大|高清)|realesrgan|esrgan|upscale)/gi;
  if (posUpscale.test(residual)) {
    upsertStep(next, 'upscale', { factor: 4 }, tracker);
    matched = true;
    matchedUpscale = true;
    residual = residual.replace(posUpscale, ' ');
  }

  // 3. Background compositing (disable, preset, or explicit hex colors)
  // Requires explicit 底/背景 after color names (or 证件[蓝红]) so "去白边"/"去掉白边" always reaches trim.
  const negBg = /(?:取消|关闭|不要|去掉|移除)\s*(?:(?:暗黑科技蓝?|商务深蓝?|极光紫蓝?|莫兰迪雅灰?|暖调羊皮纸|科技蓝|深空科技|深蓝|紫蓝|雅灰|极光|莫兰迪|羊皮纸)\s*(?:渐变)?(?:底色?背景?|背景色?)?|证件[蓝红]底?|(?:纯?[白黑蓝红]|透明|暖色|米色)\s*(?:渐变)?(?:色?背景|底色?背景?|底色?)|(?:渐变|纯色)(?:背景|底色?)?|背景色?|底色)/gi;
  if (negBg.test(residual)) {
    removeStep(next, 'compositeBackground', tracker);
    matched = true;
    residual = residual.replace(negBg, ' ');
  }

  let bgMatched = false;
  for (const { preset, re } of BG_MATCHERS) {
    if (re.test(residual)) {
      const def = BACKGROUND_PRESETS[preset];
      upsertStep(next, 'compositeBackground', {
        preset: def.id,
        style: def.style,
        colors: [...def.colors],
        angle: def.angle,
      }, tracker);
      matched = true;
      bgMatched = true;
      residual = residual.replace(new RegExp(re.source, 'gi'), ' ');
      break;
    }
  }
  if (!bgMatched) {
    const hexColors = residual.match(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g);
    if (hexColors && hexColors.length > 0 && /(?:底|背景|渐变|background|bg|gradient|solid)/i.test(residual)) {
      const isGrad = hexColors.length >= 2 || /渐变|gradient/i.test(residual);
      const angleMatch = /(\d{1,3})\s*(?:度|deg|°)/i.exec(residual);
      const angle = angleMatch ? Number(angleMatch[1]) : 135;
      upsertStep(next, 'compositeBackground', {
        style: isGrad ? 'gradient' : 'solid',
        colors: isGrad && hexColors.length === 1 ? [hexColors[0], '#0EA5E9'] : hexColors.slice(0, 4),
        angle,
      }, tracker);
      matched = true;
      residual = residual.replace(/#[0-9a-fA-F]{3,6}\b/g, ' ');
    }
  }

  // 4. Rounded corners (negation before positive; explicit radius 0 disables roundedCorners)
  const negRound = /(?:取消|关闭|不要|去掉|移除)\s*圆角|no\s*rounded\s*corners?/gi;
  if (negRound.test(residual)) {
    removeStep(next, 'roundedCorners', tracker);
    matched = true;
    residual = residual.replace(negRound, ' ');
  } else {
    const posRound = /(?:(?:加|添加|开启|设置|改成)?\s*圆角\s*(\d{1,3})?\s*(?:px|像素)?|rounded(?:\s*corners?)?\s*(\d{1,3})?\s*(?:px)?)/i;
    const rm = posRound.exec(residual);
    if (rm) {
      const rawRadiusStr = rm[1] !== undefined ? rm[1] : rm[2];
      const radius = rawRadiusStr !== undefined ? Number(rawRadiusStr) : 24;
      if (radius === 0) {
        removeStep(next, 'roundedCorners', tracker);
      } else {
        upsertStep(next, 'roundedCorners', { radius: Math.max(2, Math.min(256, radius)) }, tracker);
      }
      matched = true;
      residual = residual.replace(new RegExp(posRound.source, 'gi'), ' ');
    }
  }

  // 5. Pixel op negations (grayscale / border / blur / sharpen / invert / sepia)
  const pixelNegations = [
    { type: 'grayscale', re: /(?:恢复彩色|取消黑白|不要黑白|去掉黑白|取消灰度)/gi },
    { type: 'border',    re: /(?:取消白边|取消边框|去掉边框|不要边框|不要白框)/gi },
    { type: 'blur',      re: /(?:取消模糊|不要模糊|去掉模糊)/gi },
    { type: 'sharpen',   re: /(?:取消锐化|不要锐化|去掉锐化)/gi },
    { type: 'invert',    re: /(?:取消反色|不要反色)/gi },
    { type: 'sepia',     re: /(?:取消复古|不要复古)/gi },
  ];
  for (const { type, re } of pixelNegations) {
    if (re.test(residual)) {
      removeStep(next, type, tracker);
      matched = true;
      residual = residual.replace(re, ' ');
    }
  }

  // 6. Delegate remaining pixel ops to src/core/image-ops.js
  const pixelOps = parseImageEditOps(residual);
  for (const opObj of pixelOps) {
    if (!opObj || !opObj.op || !PIXEL_SET.has(opObj.op)) continue;
    if (matchedUpscale && opObj.op === 'scale') continue;
    const { op: opType, ...params } = opObj;
    upsertStep(next, opType, params, tracker);
    matched = true;
  }

  return {
    matched,
    reset: false,
    steps: next,
    addedTypes: [...tracker.addedTypes],
    updatedTypes: [...tracker.updatedTypes],
    removedTypes: [...tracker.removedTypes],
    summary: describePipelineSteps(next),
  };
}

// ---------------------------------------------------------------- Deterministic pure-RGBA fallbacks

/**
 * Deterministic border-seeded BFS background removal fallback (protects interior subject pixels).
 */
export function fallbackRmbgRgba(rgba, width, height, { tolerance = 42, feather = 22 } = {}) {
  const w = Math.max(0, Math.floor(Number(width) || 0));
  const h = Math.max(0, Math.floor(Number(height) || 0));
  if (w <= 0 || h <= 0 || !rgba || rgba.length < w * h * 4) {
    return new Uint8Array(0);
  }
  const out = new Uint8Array(rgba.subarray(0, w * h * 4));

  // Sample average RGB of up to 4 corner regions
  const corners = [
    [0, 0],
    [w - 1, 0],
    [0, h - 1],
    [w - 1, h - 1],
  ];
  const samples = [];
  for (const [cx, cy] of corners) {
    const idx = (cy * w + cx) * 4;
    if (rgba[idx + 3] > 32) {
      samples.push([rgba[idx], rgba[idx + 1], rgba[idx + 2]]);
    }
  }
  if (!samples.length) return out;

  const tol = Math.max(4, Number(tolerance) || 42);
  const fth = Math.max(1, Number(feather) || 22);
  const maxDist = tol + fth;

  const distAt = (pixelIdx) => {
    const i = pixelIdx * 4;
    if (rgba[i + 3] === 0) return 0;
    const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
    let best = Infinity;
    for (let s = 0; s < samples.length; s++) {
      const dr = r - samples[s][0];
      const dg = g - samples[s][1];
      const db = b - samples[s][2];
      const d = Math.sqrt(dr * dr + dg * dg + db * db);
      if (d < best) best = d;
    }
    return best;
  };

  const total = w * h;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const trySeed = (x, y) => {
    const idx = y * w + x;
    if (visited[idx]) return;
    if (distAt(idx) <= maxDist) {
      visited[idx] = 1;
      queue[tail++] = idx;
    }
  };

  for (let x = 0; x < w; x++) {
    trySeed(x, 0);
    trySeed(x, h - 1);
  }
  for (let y = 1; y < h - 1; y++) {
    trySeed(0, y);
    trySeed(w - 1, y);
  }

  while (head < tail) {
    const idx = queue[head++];
    const d = distAt(idx);
    const aOff = idx * 4 + 3;
    if (d <= tol) {
      out[aOff] = 0;
    } else {
      const ratio = (d - tol) / fth;
      out[aOff] = clampByte(out[aOff] * clampUnit(ratio));
    }

    // Only continue flooding cleanly through strong background pixels
    if (d <= maxDist) {
      const x = idx % w;
      const y = (idx - x) / w;
      if (x > 0) trySeed(x - 1, y);
      if (x + 1 < w) trySeed(x + 1, y);
      if (y > 0) trySeed(x, y - 1);
      if (y + 1 < h) trySeed(x, y + 1);
    }
  }
  return out;
}

function resolveRegionBox(region, width, height) {
  const s = String(region ?? 'bottom-right').trim().toLowerCase();
  const m = /^(\d+)\s*[,，]\s*(\d+)\s*[,，]\s*(\d+)\s*[,，]\s*(\d+)$/.exec(s);
  if (m) {
    const x0 = Math.max(0, Math.min(width - 1, Number(m[1])));
    const y0 = Math.max(0, Math.min(height - 1, Number(m[2])));
    const x1 = Math.max(x0 + 1, Math.min(width, x0 + Math.max(1, Number(m[3]))));
    const y1 = Math.max(y0 + 1, Math.min(height, y0 + Math.max(1, Number(m[4]))));
    return { x0, y0, x1, y1 };
  }
  const bw = Math.max(2, Math.round(width * 0.28));
  const bh = Math.max(2, Math.round(height * 0.16));
  const mx = Math.max(1, Math.round(width * 0.02));
  const my = Math.max(1, Math.round(height * 0.02));
  switch (s) {
    case 'top-right':
      return { x0: Math.max(0, width - bw - mx), y0: my, x1: Math.max(1, width - mx), y1: Math.min(height, my + bh) };
    case 'top-left':
      return { x0: mx, y0: my, x1: Math.min(width, mx + bw), y1: Math.min(height, my + bh) };
    case 'bottom-left':
      return { x0: mx, y0: Math.max(0, height - bh - my), x1: Math.min(width, mx + bw), y1: Math.max(1, height - my) };
    case 'center': {
      const cx0 = Math.max(0, Math.floor((width - bw) / 2));
      const cy0 = Math.max(0, Math.floor((height - bh) / 2));
      return { x0: cx0, y0: cy0, x1: Math.min(width, cx0 + bw), y1: Math.min(height, cy0 + bh) };
    }
    case 'bottom-right':
    default:
      return { x0: Math.max(0, width - bw - mx), y0: Math.max(0, height - bh - my), x1: Math.max(1, width - mx), y1: Math.max(1, height - my) };
  }
}

/**
 * Deterministic boundary-interpolated patch inpaint fallback (leaves unmasked pixels byte-identical).
 */
export function fallbackInpaintRgba(rgba, width, height, { region = 'bottom-right' } = {}) {
  const w = Math.max(0, Math.floor(Number(width) || 0));
  const h = Math.max(0, Math.floor(Number(height) || 0));
  if (w <= 0 || h <= 0 || !rgba || rgba.length < w * h * 4) {
    return new Uint8Array(0);
  }
  const out = new Uint8Array(rgba.subarray(0, w * h * 4));
  const { x0, y0, x1, y1 } = resolveRegionBox(region, w, h);

  const hasLeft = x0 > 0;
  const hasRight = x1 < w;
  const hasTop = y0 > 0;
  const hasBottom = y1 < h;
  if (!hasLeft && !hasRight && !hasTop && !hasBottom) return out;

  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      let wr = 0, wg = 0, wb = 0, wa = 0, wsum = 0;
      const acc = (sx, sy, dist) => {
        const weight = 1 / Math.max(1, dist);
        const si = (sy * w + sx) * 4;
        wr += rgba[si] * weight;
        wg += rgba[si + 1] * weight;
        wb += rgba[si + 2] * weight;
        wa += rgba[si + 3] * weight;
        wsum += weight;
      };
      if (hasLeft) acc(x0 - 1, y, x - (x0 - 1));
      if (hasRight) acc(x1, y, x1 - x);
      if (hasTop) acc(x, y0 - 1, y - (y0 - 1));
      if (hasBottom) acc(x, y1, y1 - y);

      if (wsum > 0) {
        const di = (y * w + x) * 4;
        out[di] = clampByte(wr / wsum);
        out[di + 1] = clampByte(wg / wsum);
        out[di + 2] = clampByte(wb / wsum);
        out[di + 3] = clampByte(wa / wsum);
      }
    }
  }

  // Smooth strictly inside the masked rectangle (2 passes of 3x3 box blur)
  const tmp = new Uint8Array(out);
  for (let pass = 0; pass < 2; pass++) {
    const src = pass % 2 === 0 ? out : tmp;
    const dst = pass % 2 === 0 ? tmp : out;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        let sr = 0, sg = 0, sb = 0, sa = 0, cnt = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= w) continue;
            const ni = (ny * w + nx) * 4;
            sr += src[ni]; sg += src[ni + 1]; sb += src[ni + 2]; sa += src[ni + 3];
            cnt++;
          }
        }
        const di = (y * w + x) * 4;
        dst[di] = clampByte(sr / cnt);
        dst[di + 1] = clampByte(sg / cnt);
        dst[di + 2] = clampByte(sb / cnt);
        dst[di + 3] = clampByte(sa / cnt);
      }
    }
  }
  return out;
}

/**
 * Deterministic bilinear + mild-sharpen upscale fallback clamped to maxEdge.
 */
export function fallbackUpscaleRgba(rgba, width, height, { factor = 2, maxEdge = 1600 } = {}) {
  const w = Math.max(1, Math.floor(Number(width) || 1));
  const h = Math.max(1, Math.floor(Number(height) || 1));
  const f = Math.max(1, Math.min(4, Number(factor) || 2));
  let nw = Math.round(w * f);
  let nh = Math.round(h * f);
  const cap = Number(maxEdge) > 0 ? Math.floor(Number(maxEdge)) : 0;
  if (cap > 0 && Math.max(nw, nh) > cap) {
    const ratio = cap / Math.max(nw, nh);
    nw = Math.max(1, Math.round(nw * ratio));
    nh = Math.max(1, Math.round(nh * ratio));
  }
  return applyImageEditOps(
    { rgba: new Uint8Array(rgba), width: w, height: h },
    [
      { op: 'resize', width: nw, height: nh },
      { op: 'sharpen', amount: 0.45 },
    ],
  );
}

// ---------------------------------------------------------------- Ordered Pipeline Executor

function fallbackLabelForAi(type) {
  switch (type) {
    case 'rmbg': return 'RGBA 边框去底预览（未安装 ONNX RMBG-1.4 模型）';
    case 'upscale': return '双线性超分锐化预览（未安装 ONNX RealESRGAN 模型）';
    case 'inpaint': return 'RGBA 边界插值修复预览（未安装 ONNX LaMa 模型）';
    default: return '离线 RGBA 预览回退';
  }
}

const MAX_PIPELINE_DIMENSION = 32_768;

function makePipelineTooLargeError(width, height, maxPixels) {
  const mpLabel = maxPixels >= 1_000_000
    ? `${Math.round(maxPixels / 1_000_000)}MP 安全上限`
    : '安全像素上限';
  const err = new Error(`输出图像尺寸 ${width}×${height} 超过 ${mpLabel} (${maxPixels})`);
  err.code = 'IMAGE_TOO_LARGE';
  return err;
}

function clampPreviewPixelBatch(startW, startH, batch, maxEdge) {
  if (!(maxEdge > 0)) return batch;
  let w = startW;
  let h = startH;
  return batch.map((op) => {
    if (!op || !op.op) return op;
    if (op.op === 'rotate') {
      const d = (((Number(op.deg ?? 90) || 0) % 360) + 360) % 360;
      if (d === 90 || d === 270) {
        const tmp = w;
        w = h;
        h = tmp;
      }
      return op;
    }
    if (op.op === 'cropAspect') {
      const rw = Number(op.w);
      const rh = Number(op.h);
      if (rw > 0 && rh > 0) {
        const targetRatio = rw / rh;
        const curRatio = w / h;
        if (Math.abs(curRatio - targetRatio) > 0.005) {
          if (curRatio > targetRatio) w = Math.max(1, Math.round(h * targetRatio));
          else h = Math.max(1, Math.round(w / targetRatio));
        }
      }
      return op;
    }
    if (op.op === 'resize') {
      const rawW = Number(op.width) || 0;
      const rawH = Number(op.height) || 0;
      let tw = Math.max(1, Math.min(8192, Math.round(rawW || (rawH ? (w * rawH) / h : w))));
      let th = Math.max(1, Math.min(8192, Math.round(rawH || (rawW ? (h * rawW) / w : h))));
      if (Math.max(tw, th) > maxEdge) {
        const ratio = maxEdge / Math.max(tw, th);
        tw = Math.max(1, Math.round(tw * ratio));
        th = Math.max(1, Math.round(th * ratio));
        w = tw;
        h = th;
        return { ...op, width: tw, height: th };
      }
      w = tw;
      h = th;
      return op;
    }
    if (op.op === 'scale') {
      const f = Math.max(0.1, Math.min(4, Number(op.factor) || 1));
      let tw = Math.max(1, Math.min(8192, Math.round(w * f)));
      let th = Math.max(1, Math.min(8192, Math.round(h * f)));
      if (Math.max(tw, th) > maxEdge) {
        const ratio = maxEdge / Math.max(tw, th);
        tw = Math.max(1, Math.round(tw * ratio));
        th = Math.max(1, Math.round(th * ratio));
        w = tw;
        h = th;
        return { op: 'resize', width: tw, height: th };
      }
      w = tw;
      h = th;
      return op;
    }
    if (op.op === 'border') {
      const pad = Math.max(2, Math.min(200, Math.round(Number(op.size ?? 24) || 24)));
      w += pad * 2;
      h += pad * 2;
      return op;
    }
    return op;
  });
}

export function assertPixelBatchWithinBounds(startW, startH, batch, maxPixels) {
  let w = Math.max(1, Math.floor(Number(startW) || 0));
  let h = Math.max(1, Math.floor(Number(startH) || 0));
  const verify = () => {
    if (w > MAX_PIPELINE_DIMENSION || h > MAX_PIPELINE_DIMENSION || (maxPixels > 0 && w * h > maxPixels)) {
      throw makePipelineTooLargeError(w, h, maxPixels);
    }
  };
  verify();
  if (!Array.isArray(batch)) return;
  for (const op of batch) {
    if (!op || !op.op) continue;
    switch (op.op) {
      case 'rotate': {
        const rawDeg = toFiniteNumber(op.deg);
        const d = Number.isFinite(rawDeg) ? ((((Math.round(rawDeg / 90) * 90) % 360) + 360) % 360) : 90;
        if (d === 90 || d === 270) {
          const tmp = w;
          w = h;
          h = tmp;
        }
        break;
      }
      case 'cropAspect': {
        const rw = toFiniteNumber(op.w);
        const rh = toFiniteNumber(op.h);
        if (Number.isFinite(rw) && rw > 0 && Number.isFinite(rh) && rh > 0) {
          const targetRatio = rw / rh;
          const curRatio = w / h;
          if (Math.abs(curRatio - targetRatio) > 0.005) {
            if (curRatio > targetRatio) {
              w = Math.max(1, Math.round(h * targetRatio));
            } else {
              h = Math.max(1, Math.round(w / targetRatio));
            }
          }
        }
        break;
      }
      case 'resize': {
        const rawW = toFiniteNumber(op.width);
        const rawH = toFiniteNumber(op.height);
        const validW = Number.isFinite(rawW) && rawW > 0 ? rawW : 0;
        const validH = Number.isFinite(rawH) && rawH > 0 ? rawH : 0;
        if (!validW && !validH) break;
        const tw = validW || Math.round((w * validH) / h);
        const th = validH || Math.round((h * validW) / w);
        w = Math.max(1, Math.min(8192, Math.round(tw)));
        h = Math.max(1, Math.min(8192, Math.round(th)));
        verify();
        break;
      }
      case 'scale': {
        const rawF = toFiniteNumber(op.factor);
        const f = Number.isFinite(rawF) && rawF > 0 ? Math.max(0.1, Math.min(4, rawF)) : 1;
        w = Math.max(1, Math.min(8192, Math.round(w * f)));
        h = Math.max(1, Math.min(8192, Math.round(h * f)));
        verify();
        break;
      }
      case 'border': {
        const rawSz = toFiniteNumber(op.size);
        const pad = Number.isFinite(rawSz) && rawSz > 0 ? Math.max(2, Math.min(200, Math.round(rawSz))) : 24;
        w += pad * 2;
        h += pad * 2;
        verify();
        break;
      }
      default:
        break;
    }
  }
}

/**
 * Execute the full 4-phase composable pipeline on an RGBA image without mutating `input.rgba`.
 */
export async function executeImagePipeline(input, steps = [], options = {}) {
  if (!input || !input.rgba || !(input.width > 0) || !(input.height > 0)) {
    throw new Error('无效的 RGBA 图像输入');
  }

  const orderedSteps = orderPipelineSteps(steps);
  const maxEdge = Number(options?.maxEdge) > 0 ? Math.floor(Number(options.maxEdge)) : 0;
  const maxPixels = Number(options?.maxPixels) > 0 ? Math.floor(Number(options.maxPixels)) : 0;
  const runAiStep = typeof options?.runAiStep === 'function' ? options.runAiStep : null;

  let cur = {
    rgba: new Uint8Array(input.rgba.subarray(0, input.width * input.height * 4)),
    width: input.width,
    height: input.height,
  };

  const fallbackLabels = [];
  const pixelBatch = [];

  const flushPixelBatch = () => {
    if (!pixelBatch.length) return;
    // Sanitize pixel op params defensively before preview clamping, bounds checking, and image-ops execution.
    const sanitizedBatch = [];
    for (const op of pixelBatch) {
      if (!op || !op.op || !PIXEL_SET.has(op.op)) continue;
      const cleanParams = sanitizePixelStepParams(op.op, op);
      if (cleanParams === null) continue;
      sanitizedBatch.push({ op: op.op, ...cleanParams });
    }
    pixelBatch.length = 0;
    if (!sanitizedBatch.length) return;

    // Preview mode clamps resize/scale targets to maxEdge before allocation; export mode enforces strict maxPixels guard.
    const effectiveBatch = maxEdge > 0
      ? clampPreviewPixelBatch(cur.width, cur.height, sanitizedBatch, maxEdge)
      : sanitizedBatch;
    if (maxPixels > 0) {
      assertPixelBatchWithinBounds(cur.width, cur.height, effectiveBatch, maxPixels);
    }
    cur = applyImageEditOps(cur, effectiveBatch);
  };

  for (const step of orderedSteps) {
    if (step.type in AI_ORDER) {
      let aiRes = null;
      if (runAiStep) {
        aiRes = await runAiStep(step, cur);
      }
      if (aiRes && aiRes.rgba && aiRes.width > 0 && aiRes.height > 0) {
        cur = {
          rgba: new Uint8Array(aiRes.rgba.subarray(0, aiRes.width * aiRes.height * 4)),
          width: aiRes.width,
          height: aiRes.height,
        };
        if (aiRes.fallbackLabel) fallbackLabels.push(aiRes.fallbackLabel);
      } else {
        // Pure deterministic RGBA fallback
        if (step.type === 'rmbg') {
          cur = {
            rgba: fallbackRmbgRgba(cur.rgba, cur.width, cur.height, step.params),
            width: cur.width,
            height: cur.height,
          };
        } else if (step.type === 'inpaint') {
          cur = {
            rgba: fallbackInpaintRgba(cur.rgba, cur.width, cur.height, step.params),
            width: cur.width,
            height: cur.height,
          };
        } else if (step.type === 'upscale') {
          const requestedFactor = Math.max(1, Number(step.params?.factor) || 4);
          if (!maxEdge && maxPixels > 0) {
            const projW = Math.round(cur.width * requestedFactor);
            const projH = Math.round(cur.height * requestedFactor);
            if (projW > MAX_PIPELINE_DIMENSION || projH > MAX_PIPELINE_DIMENSION || projW * projH > maxPixels) {
              throw makePipelineTooLargeError(projW, projH, maxPixels);
            }
          }
          const capEdge = maxEdge > 0 ? maxEdge : (maxPixels > 0 ? Math.floor(Math.sqrt(maxPixels)) : 4096);
          cur = fallbackUpscaleRgba(cur.rgba, cur.width, cur.height, {
            factor: Math.min(2, requestedFactor),
            maxEdge: capEdge,
          });
        }
        fallbackLabels.push(fallbackLabelForAi(step.type));
      }
    } else if (step.type === 'compositeBackground') {
      cur = {
        rgba: compositeBackground(cur.rgba, cur.width, cur.height, step.params),
        width: cur.width,
        height: cur.height,
      };
    } else if (PIXEL_SET.has(step.type)) {
      pixelBatch.push({ op: step.type, ...(step.params || {}) });
    } else if (step.type === 'roundedCorners') {
      flushPixelBatch();
      cur = {
        rgba: roundedCorners(cur.rgba, cur.width, cur.height, step.params?.radius ?? 24),
        width: cur.width,
        height: cur.height,
      };
    }
  }

  flushPixelBatch();

  if (maxEdge > 0 && Math.max(cur.width, cur.height) > maxEdge) {
    const ratio = maxEdge / Math.max(cur.width, cur.height);
    const tw = Math.max(1, Math.round(cur.width * ratio));
    const th = Math.max(1, Math.round(cur.height * ratio));
    cur = applyImageEditOps(cur, [{ op: 'resize', width: tw, height: th }]);
  }

  if (!Number.isInteger(cur.width) || !Number.isInteger(cur.height) || cur.width <= 0 || cur.height <= 0 || !cur.rgba || cur.rgba.length !== cur.width * cur.height * 4) {
    throw new Error('图像管线输出尺寸异常');
  }

  if (maxPixels > 0 && cur.width * cur.height > maxPixels) {
    throw makePipelineTooLargeError(cur.width, cur.height, maxPixels);
  }

  const dedupedLabels = [...new Set(fallbackLabels)];
  return {
    rgba: cur.rgba,
    width: cur.width,
    height: cur.height,
    orderedSteps,
    summary: describePipelineSteps(orderedSteps),
    usedFallbackLabel: dedupedLabels.length ? dedupedLabels.join('；') : null,
  };
}
