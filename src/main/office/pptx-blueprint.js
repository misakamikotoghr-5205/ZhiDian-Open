// Multi-layout native OOXML PPTX compiler for Contract B DeckBlueprint.
// Supports all 11 layouts across all 8 ZhiDian designer themes, native OOXML charts
// (bar / line / pie / doughnut) via pptxgenjs 4.0.1, paginated native tables, aspect-fit
// embedded images, disabled-slide skipping, and single-call speaker notes with provenance.
// Strictly Electron-free (pure Node 22 ESM).
import fs from 'node:fs';
import path from 'node:path';
import PptxGenJS from 'pptxgenjs';
import { isImageDataUrl, normalizeBlueprint, stripInvalidXmlChars } from '../../core/ppt-blueprint.js';
import {
  SLIDE_W as W,
  SLIDE_H as H,
  shorten,
  splitLead,
  fit,
  readDirectImage,
  imageSize,
  tablePages,
  decorateCover,
  resolveSlidePalette,
  configurePptxMasters,
} from './pptx.js';

const Pptx = PptxGenJS.default ?? PptxGenJS;
const MAX_IMAGE_FILE_BYTES = 50 * 1024 * 1024;
const DATA_URL_IMAGE_RE = /^data:(image\/[a-z0-9+.-]+);base64,([\s\S]+)$/i;
const xStr = (v) => stripInvalidXmlChars(v);
const chars = (s) => [...String(s ?? '')].length;

function cleanHex(hex, fallback = '2563EB') {
  const s = String(hex ?? '').replace(/^#/, '').trim().toUpperCase();
  return /^[0-9A-F]{6}$/.test(s) ? s : fallback;
}

function relativeLuminance(hex) {
  const c = cleanHex(hex, '000000');
  const rgb = [0, 2, 4].map((off) => {
    const s = parseInt(c.slice(off, off + 2), 16) / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

function contrastRatio(hexA, hexB) {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function pickHighContrastOnBg(bgHex, candidates, fallbackHex, minRatio = 4.5) {
  for (const cand of candidates) {
    if (!cand) continue;
    if (contrastRatio(bgHex, cand) >= minRatio) return cleanHex(cand);
  }
  const fb = cleanHex(fallbackHex, '');
  if (fb && contrastRatio(bgHex, fb) >= minRatio) return fb;
  return relativeLuminance(bgHex) > 0.35 ? '111827' : 'FFFFFF';
}

function buildChartPalette(palette, count = 8) {
  const base = palette.theme.dark
    ? [palette.ACCENT, palette.ACCENT2, 'A78BFA', 'F59E0B', 'F472B6', '38BDF8', '4ADE80', 'FB923C']
    : [palette.ACCENT, palette.ACCENT2, '10B981', 'F59E0B', '8B5CF6', 'EC4899', '14B8A6', '6366F1'];
  const uniq = [...new Set(base.map((c) => cleanHex(c)))];
  const out = [];
  const target = Math.max(count, uniq.length, 6);
  for (let i = 0; i < target; i++) out.push(uniq[i % uniq.length]);
  return out;
}

function contrastOnAccent(hex, isDarkTheme) {
  const bg = cleanHex(hex, '2563EB');
  const lightChoice = isDarkTheme ? 'F8FAFC' : 'FFFFFF';
  const darkChoice = '060B16';
  return contrastRatio(bg, darkChoice) > contrastRatio(bg, lightChoice) ? darkChoice : lightChoice;
}

function sanitizeChartSpec(rawChart, warnings, slideId) {
  if (!rawChart || typeof rawChart !== 'object') return null;
  const rawCats = Array.isArray(rawChart.categories) ? rawChart.categories : [];
  const categories = rawCats.map((c, i) => xStr(c ?? `项${i + 1}`).trim() || `项${i + 1}`);
  if (!categories.length) return null;

  const rawSeries = Array.isArray(rawChart.series) ? rawChart.series : [];
  const series = rawSeries
    .map((ser, idx) => {
      const vals = Array.isArray(ser?.values) ? ser.values : [];
      const aligned = categories.map((_, i) => {
        const n = Number(vals[i]);
        return Number.isFinite(n) ? n : 0;
      });
      return { name: xStr(ser?.name || `系列 ${idx + 1}`).trim() || `系列 ${idx + 1}`, values: aligned };
    })
    .filter((s) => s.values.length === categories.length);
  if (!series.length) return null;

  let type = ['bar', 'line', 'pie', 'doughnut'].includes(rawChart.type) ? rawChart.type : 'bar';
  const allValues = series.flatMap((s) => s.values);
  const hasNegative = allValues.some((v) => v < 0);

  // Pie / Doughnut only support a single non-negative series with positive sum.
  if (type === 'pie' || type === 'doughnut') {
    const first = series[0];
    const hasNegFirst = first.values.some((v) => v < 0);
    const sum = first.values.reduce((a, b) => a + Math.max(0, b), 0);
    if (hasNegFirst || sum <= 0) {
      warnings.push({ slideId, why: `饼图/环形图含负值或总和为 0，已自动切换为柱状图呈现` });
      return { type: 'bar', categories, series, hasNegative };
    }
    return { type, categories, series: [first], hasNegative: false };
  }
  return { type, categories, series, hasNegative };
}

const MAX_TRANSCODE_EDGE = 8192;
const MAX_TRANSCODE_PIXELS = 33_554_432;
const MAX_TRANSCODE_OUT_EDGE = 2560;

function isSvgOrXmlPayload(buf) {
  if (!buf || !buf.length) return false;
  const head = buf.subarray(0, Math.min(buf.length, 512)).toString('utf8');
  const trimmed = head.replace(/^\uFEFF/, '').trimStart();
  if (/^(?:<\?xml\b|<!DOCTYPE\s+svg\b|<svg\b)/i.test(trimmed)) return true;
  if (trimmed.startsWith('<!--') && /<svg\b/i.test(head)) return true;
  return false;
}

function sniffWebpDimensions(buf) {
  if (!buf || buf.length < 30 || buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WEBP') {
    return null;
  }
  const chunk = buf.toString('latin1', 12, 16);
  if (chunk === 'VP8X' && buf.length >= 30) {
    const w = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
    const h = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
    return w > 0 && h > 0 ? { w, h } : null;
  }
  if (chunk === 'VP8 ' && buf.length >= 30 && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
    const w = buf.readUInt16LE(26) & 0x3fff;
    const h = buf.readUInt16LE(28) & 0x3fff;
    return w > 0 && h > 0 ? { w, h } : null;
  }
  if (chunk === 'VP8L' && buf.length >= 25 && buf[20] === 0x2f) {
    const bits = buf.readUInt32LE(21);
    const w = (bits & 0x3fff) + 1;
    const h = ((bits >> 14) & 0x3fff) + 1;
    return w > 0 && h > 0 ? { w, h } : null;
  }
  return null;
}

async function transcodeImageViaCanvas(input) {
  try {
    if (Buffer.isBuffer(input)) {
      if (isSvgOrXmlPayload(input)) return null;
      const webpDim = sniffWebpDimensions(input);
      if (webpDim && (webpDim.w > MAX_TRANSCODE_EDGE || webpDim.h > MAX_TRANSCODE_EDGE || webpDim.w * webpDim.h > MAX_TRANSCODE_PIXELS)) {
        return null;
      }
    }
    const mod = await import('@napi-rs/canvas');
    const loadImage = mod.loadImage || mod.default?.loadImage;
    const createCanvas = mod.createCanvas || mod.default?.createCanvas;
    if (typeof loadImage !== 'function' || typeof createCanvas !== 'function') return null;
    const img = await loadImage(input);
    const w = Number(img.width) || 0;
    const h = Number(img.height) || 0;
    if (!(w > 0) || !(h > 0)) return null;
    if (w > MAX_TRANSCODE_EDGE || h > MAX_TRANSCODE_EDGE || w * h > MAX_TRANSCODE_PIXELS) {
      return null;
    }
    const scale = Math.min(1, MAX_TRANSCODE_OUT_EDGE / Math.max(w, h));
    const outW = Math.max(1, Math.round(w * scale));
    const outH = Math.max(1, Math.round(h * scale));
    const canvas = createCanvas(outW, outH);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, outW, outH);
    const pngBuf = canvas.toBuffer('image/png');
    return { dataUrl: `data:image/png;base64,${pngBuf.toString('base64')}`, w: outW, h: outH };
  } catch {
    return null;
  }
}

async function decodeImageBuffer(buf, tools, filePath = '') {
  if (!buf || !buf.length || buf.length > MAX_IMAGE_FILE_BYTES) return null;
  if (isSvgOrXmlPayload(buf)) return null;
  const direct = readDirectImage(buf);
  if (direct) {
    return {
      dataUrl: `data:${direct.mime};base64,${buf.toString('base64')}`,
      w: direct.w,
      h: direct.h,
    };
  }
  if (filePath && typeof tools?.decodeImage === 'function') {
    try {
      const decoded = await tools.decodeImage(filePath);
      if (decoded?.dataUrl) {
        const verified = await decodeDataUrlImage(decoded.dataUrl);
        if (verified) return verified;
      }
    } catch { /* fall through to canvas transcode */ }
  }
  return transcodeImageViaCanvas(buf);
}

async function decodeDataUrlImage(rawDataUrl) {
  const m = DATA_URL_IMAGE_RE.exec(String(rawDataUrl || '').trim());
  if (!m) return null;
  const mime = String(m[1] || '').toLowerCase();
  if (/svg/i.test(mime)) return null;
  const b64 = m[2].replace(/\s+/g, '');
  if (!b64 || b64.length % 4 === 1) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return null;
  if (b64.includes('=') && b64.length % 4 !== 0) return null;
  const padded = b64.length % 4 === 0 ? b64 : `${b64}${'='.repeat(4 - (b64.length % 4))}`;
  let buf;
  try {
    buf = Buffer.from(padded, 'base64');
  } catch {
    return null;
  }
  if (!buf.length || buf.length > MAX_IMAGE_FILE_BYTES) return null;
  return decodeImageBuffer(buf, null, '');
}

async function loadSlideImage(slide, tools, warnings = null) {
  const rawPath = String(slide.imagePath || '').trim();
  const rawDataUrl = String(slide.imageDataUrl || '').trim();

  if (rawDataUrl && isImageDataUrl(rawDataUrl)) {
    const decoded = await decodeDataUrlImage(rawDataUrl);
    if (decoded) return decoded;
    warnings?.push({ slideId: slide.id, why: '内嵌图片 dataUrl 编码无效或已损坏，已降级为占位图' });
    return null;
  }
  if (rawPath && isImageDataUrl(rawPath)) {
    const decoded = await decodeDataUrlImage(rawPath);
    if (decoded) return decoded;
    warnings?.push({ slideId: slide.id, why: '内嵌图片 dataUrl 编码无效或已损坏，已降级为占位图' });
    return null;
  }
  if (!rawPath || !fs.existsSync(rawPath)) return null;

  try {
    const stat = fs.statSync(rawPath);
    if (!stat.isFile() || stat.size <= 0) return null;
    if (stat.size > MAX_IMAGE_FILE_BYTES) {
      warnings?.push({ slideId: slide.id, why: `图片体积超过 50MB 上限，已跳过嵌入：${path.basename(rawPath)}` });
      return null;
    }
    const buf = fs.readFileSync(rawPath);
    return await decodeImageBuffer(buf, tools, rawPath);
  } catch {
    return null;
  }
}

function deltaBadgeColor(delta) {
  const s = String(delta ?? '').trim();
  if (/^[+↑]|增长|提升|正向|提速/u.test(s)) return { bg: '10B981', ink: 'FFFFFF' };
  if (/^[-↓]|下降|减少|风险|下滑|关注/u.test(s)) return { bg: 'EF4444', ink: 'FFFFFF' };
  return null;
}

/**
 * Compile a Contract B DeckBlueprint into a native OOXML .pptx Buffer.
 *
 * @param {object} rawBlueprint - Contract B DeckBlueprint
 * @param {object} [tools] - Optional `{ decodeImage?: (filePath) => Promise<{ dataUrl, w, h }> }`
 * @param {object} [opts] - Optional `{ signal?: AbortSignal, onProgress?: (done, total, title) => void }`
 * @returns {Promise<{
 *   buffer: Buffer,
 *   slides: number,
 *   charts: number,
 *   media: number,
 *   template: string,
 *   templateLabel: string,
 *   warnings: Array<{ slideId: string, why: string }>,
 *   skippedSlides: number,
 * }>}
 */
export async function blueprintToPptx(rawBlueprint, tools = {}, opts = {}) {
  const toolBag = tools && typeof tools === 'object' && tools.tools ? tools.tools : (tools || {});
  const options = {
    signal: opts?.signal ?? tools?.signal,
    onProgress: opts?.onProgress ?? tools?.onProgress,
  };
  if (options.signal?.aborted) throw new Error('已取消');

  const blueprint = normalizeBlueprint(rawBlueprint);
  const palette = resolveSlidePalette(blueprint.template);
  const { theme, FONT, BODY_FONT, BG, CARD, INK, DIM, LINE, ACCENT, ACCENT2, BADGE_BG, BADGE_INK, noLine } = palette;
  const cardFill = theme.dark ? CARD : (theme.slideCard || theme.surface);
  const softFill = theme.dark ? CARD : theme.surface;

  const pptx = new Pptx();
  configurePptxMasters(pptx, palette);
  pptx.title = xStr(blueprint.title || '演示文稿');
  const coverAccentBar = pickHighContrastOnBg(theme.cover, [ACCENT2, ACCENT], theme.coverInk, 3.0);
  const coverAccentText = pickHighContrastOnBg(theme.cover, [ACCENT2, ACCENT], theme.coverInk, 4.5);

  const warnings = [];
  const allSlides = blueprint.slides || [];
  let enabledSlides = allSlides.filter((s) => s && s.enabled !== false);
  const skippedSlides = allSlides.length - enabledSlides.length;

  if (!enabledSlides.length) {
    warnings.push({ slideId: 'deck', why: '所有幻灯片均已停用，已生成默认封面页' });
    enabledSlides = [{
      id: 's-fallback-cover',
      enabled: true,
      layout: 'cover',
      title: blueprint.title || '演示文稿',
      subtitle: blueprint.subtitle || '',
      sourceRefs: blueprint.sourceFiles.map((f) => f.name),
    }];
  }

  let slideCount = 0;
  let chartCount = 0;
  let mediaCount = 0;

  const addNoteMarker = (s) => {
    s.addText('完整内容及来源见本页备注', {
      x: 0.85, y: 6.68, w: W - 1.7, h: 0.2,
      fontSize: 8.5, color: DIM, fontFace: FONT, margin: 0,
    });
  };

  /** Single-call speaker notes helper (pptxgenjs 4.0.1 concatenates multiple addNotes calls without newline). */
  const attachSlideNotes = (s, slide, extraParts = [], showMarker = true) => {
    const parts = [];
    if (slide?.notes && xStr(slide.notes).trim()) parts.push(xStr(slide.notes).trim());
    if (Array.isArray(slide?.sourceRefs) && slide.sourceRefs.length) {
      parts.push(`来源依据：${slide.sourceRefs.map((r) => xStr(r)).join('；')}`);
    }
    for (const extra of extraParts) {
      if (extra && xStr(extra).trim()) parts.push(xStr(extra).trim());
    }
    if (parts.length) {
      s.addNotes(xStr(parts.join('\n\n')));
      if (showMarker) addNoteMarker(s);
    }
  };

  /** Standard header on CONTENT master slides; returns contentTop coordinate. */
  const addSlideHeader = (s, slide, defaultEyebrow = '内容 / CONTENT') => {
    const label = xStr(slide.eyebrow || defaultEyebrow).trim();
    const pillW = Math.min(4.2, Math.max(1.85, chars(label) * 0.13 + 0.48));
    s.addShape(pptx.ShapeType.roundRect, {
      x: 0.8, y: 0.36, w: pillW, h: 0.3, rectRadius: 0.5,
      line: noLine, fill: { color: BADGE_BG },
    });
    s.addText(label, {
      x: 0.92, y: 0.38, w: pillW - 0.22, h: 0.26,
      fontSize: 8.5, bold: true, charSpacing: 1.1, color: BADGE_INK, fontFace: FONT, valign: 'middle', margin: 0,
    });
    if (theme.dark) {
      // Preserve theme.surface signature on dark theme slides (matches pptx.js convention)
      s.addShape(pptx.ShapeType.rect, {
        x: W - 1.12, y: 0.44, w: 0.32, h: 0.045, line: noLine,
        fill: { color: theme.surface, transparency: 55 },
      });
    }
    const titleText = xStr(slide.title || '内容页');
    s.addText(titleText, {
      x: 0.8, y: 0.76, w: W - 1.6, h: 0.74,
      fontSize: chars(titleText) > 28 ? 24 : 29,
      bold: true, color: INK, fontFace: FONT, valign: 'middle', fit: 'shrink', margin: 0,
    });
    if (slide.subtitle && xStr(slide.subtitle).trim()) {
      s.addText(xStr(slide.subtitle).trim(), {
        x: 0.8, y: 1.5, w: W - 1.6, h: 0.32,
        fontSize: 12.5, color: DIM, fontFace: BODY_FONT, valign: 'middle', fit: 'shrink', margin: 0,
      });
      return 1.94;
    }
    return 1.76;
  };

  /** Styled lead+body text inside cards. */
  const renderCardText = (s, text, box) => {
    const clean = xStr(text).trim();
    const { lead, body } = splitLead(clean);
    if (lead && body && chars(clean) >= 10) {
      s.addText(
        [
          { text: `${lead}\n`, options: { bold: true, fontSize: box.fontSize, color: box.leadColor || INK, fontFace: FONT } },
          { text: body, options: { bold: false, fontSize: Math.max(11.5, box.fontSize - 2), color: box.bodyColor || (theme.dark ? 'CBD5E1' : INK), fontFace: BODY_FONT } },
        ],
        { x: box.x, y: box.y, w: box.w, h: box.h, valign: box.valign || 'top', margin: 0, fit: 'shrink', breakLine: false },
      );
    } else {
      s.addText(clean, {
        x: box.x, y: box.y, w: box.w, h: box.h,
        fontSize: box.fontSize, color: box.bodyColor || INK, fontFace: BODY_FONT,
        valign: box.valign || 'top', margin: 0, fit: 'shrink', breakLine: false,
      });
    }
  };

  // --- Layout 1: cover ---
  const renderCover = async (slide) => {
    const s = pptx.addSlide();
    s.background = { color: theme.cover };
    decorateCover(pptx, s, theme, ACCENT, ACCENT2);

    const eyebrow = xStr(slide.eyebrow || `演示文稿 · ${theme.label}`);
    const pillW = Math.min(4.6, Math.max(2.6, chars(eyebrow) * 0.14 + 0.6));
    s.addShape(pptx.ShapeType.roundRect, {
      x: 0.95, y: 0.92, w: pillW, h: 0.36, rectRadius: 0.5,
      line: { color: coverAccentBar, width: 0.8, transparency: 40 },
      fill: { color: ACCENT, transparency: theme.dark ? 72 : 82 },
    });
    s.addText(eyebrow, {
      x: 1.08, y: 0.94, w: pillW - 0.24, h: 0.32,
      fontSize: 10.5, bold: true, color: theme.coverInk, fontFace: FONT, valign: 'middle', margin: 0,
    });

    const titleText = xStr(slide.title || blueprint.title || '演示文稿');
    s.addText(titleText, {
      x: 0.95, y: 1.88, w: 8.15, h: 2.28,
      fontSize: chars(titleText) > 28 ? 34 : 44,
      bold: true, color: theme.coverInk, fontFace: FONT, valign: 'middle', fit: 'shrink', margin: 0,
    });

    s.addShape(pptx.ShapeType.rect, { x: 0.95, y: 4.46, w: 0.95, h: 0.07, line: noLine, fill: { color: ACCENT } });
    s.addShape(pptx.ShapeType.rect, { x: 1.98, y: 4.46, w: 0.36, h: 0.07, line: noLine, fill: { color: coverAccentBar } });

    const subText = xStr(slide.subtitle || blueprint.subtitle || '').trim();
    if (subText) {
      s.addText(subText, {
        x: 0.95, y: 4.8, w: 8.0, h: 0.85,
        fontSize: 15.5, color: theme.coverInk, transparency: 14, fontFace: BODY_FONT, valign: 'top', fit: 'shrink', margin: 0,
      });
    }

    if (blueprint.sourceFiles.length) {
      const meta = `${blueprint.sourceFiles.length} 份素材 · ${theme.label}模板`;
      s.addText(meta, {
        x: 0.95, y: 5.95, w: 8.0, h: 0.4,
        fontSize: 11.5, bold: true, color: theme.coverInk, transparency: 28, fontFace: FONT, valign: 'middle', margin: 0,
      });
    }

    if (slide.imagePath || slide.imageDataUrl) {
      const coverImg = await loadSlideImage(slide, toolBag, warnings);
      if (coverImg) {
        const frame = { x: 9.35, y: 1.35, w: 3.25, h: 4.8 };
        s.addShape(pptx.ShapeType.roundRect, {
          x: frame.x, y: frame.y, w: frame.w, h: frame.h, rectRadius: 0.14,
          line: { color: coverAccentBar, width: 1.2, transparency: 30 },
          fill: { color: cardFill },
        });
        const box = fit(coverImg.w, coverImg.h, frame.w - 0.24, frame.h - 0.24);
        s.addImage({
          data: coverImg.dataUrl.replace(/^data:/, ''),
          x: frame.x + (frame.w - box.w) / 2,
          y: frame.y + (frame.h - box.h) / 2,
          w: box.w,
          h: box.h,
        });
        mediaCount++;
      } else if (!warnings.some((w) => w.slideId === slide.id)) {
        warnings.push({ slideId: slide.id, why: '封面配图未找到或无法解码，已跳过嵌入' });
      }
    }

    attachSlideNotes(s, slide, [], false);
    slideCount++;
  };

  // --- Layout 2: agenda ---
  const renderAgenda = (slide) => {
    const s = pptx.addSlide({ masterName: 'CONTENT' });
    const top = addSlideHeader(s, { ...slide, title: slide.title || '内容目录' }, '目录 / AGENDA');
    const autoItems = enabledSlides
      .filter((sl) => sl.layout !== 'cover' && sl.layout !== 'agenda' && sl.layout !== 'closing')
      .map((sl) => sl.title);
    const allItems = slide.points?.length ? slide.points : (autoItems.length ? autoItems : ['核心议题总览']);
    const shown = allItems.slice(0, 6);
    const overflow = allItems.slice(6);

    const cols = shown.length <= 3 ? Math.max(1, shown.length) : 2;
    const rows = Math.ceil(shown.length / cols);
    const gapX = 0.28;
    const gapY = 0.24;
    const contentW = W - 1.6;
    const contentH = 6.54 - top;
    const cardW = (contentW - gapX * (cols - 1)) / cols;
    const cardH = Math.min(2.0, (contentH - gapY * (rows - 1)) / rows);

    shown.forEach((label, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const x = 0.8 + col * (cardW + gapX);
      const y = top + row * (cardH + gapY);
      const rail = idx % 2 === 0 ? ACCENT : ACCENT2;
      s.addShape(pptx.ShapeType.roundRect, {
        x, y, w: cardW, h: cardH, rectRadius: 0.1,
        line: { color: LINE, width: 0.9 }, fill: { color: softFill },
      });
      s.addShape(pptx.ShapeType.rect, { x, y: y + 0.14, w: 0.08, h: cardH - 0.28, line: noLine, fill: { color: rail } });
      s.addText(String(idx + 1).padStart(2, '0'), {
        x: x + 0.24, y: y + 0.18, w: 0.72, h: 0.36,
        fontSize: 18, bold: true, color: rail, fontFace: FONT, margin: 0,
      });
      s.addText(shorten(xStr(label), 42), {
        x: x + 0.24, y: y + 0.6, w: cardW - 0.44, h: cardH - 0.74,
        fontSize: 15.5, bold: true, color: INK, fontFace: BODY_FONT, valign: 'top', fit: 'shrink', margin: 0,
      });
    });

    attachSlideNotes(s, slide, overflow.length ? [`其余议程：${overflow.join('；')}`] : []);
    slideCount++;
  };

  // --- Layout 3: pillars ---
  const renderPillars = (slide) => {
    const s = pptx.addSlide({ masterName: 'CONTENT' });
    const top = addSlideHeader(s, slide, '核心支柱 / PILLARS');
    const rawPts = slide.points?.length ? slide.points : [slide.subtitle || slide.title];
    const shown = rawPts.slice(0, 4);
    const overflow = rawPts.slice(4);
    const contentW = W - 1.6;
    const contentH = 6.54 - top;

    if (shown.length === 1) {
      const cardW = 8.8;
      const x = (W - cardW) / 2;
      s.addShape(pptx.ShapeType.roundRect, {
        x, y: top + 0.15, w: cardW, h: contentH - 0.3, rectRadius: 0.14,
        line: { color: LINE, width: 1 }, fill: { color: softFill },
      });
      s.addShape(pptx.ShapeType.rect, { x: x + 0.24, y: top + 0.17, w: cardW - 0.48, h: 0.08, line: noLine, fill: { color: ACCENT } });
      renderCardText(s, shown[0], { x: x + 0.4, y: top + 0.55, w: cardW - 0.8, h: contentH - 1.0, fontSize: 20, valign: 'middle' });
    } else {
      const gap = 0.24;
      const colW = (contentW - gap * (shown.length - 1)) / shown.length;
      shown.forEach((pt, idx) => {
        const x = 0.8 + idx * (colW + gap);
        const bar = idx % 2 === 0 ? ACCENT : ACCENT2;
        const badgeInk = contrastOnAccent(bar, theme.dark);
        s.addShape(pptx.ShapeType.roundRect, {
          x, y: top, w: colW, h: contentH, rectRadius: 0.12,
          line: { color: LINE, width: 1 }, fill: { color: softFill },
        });
        s.addShape(pptx.ShapeType.rect, { x: x + 0.16, y: top + 0.02, w: colW - 0.32, h: 0.08, line: noLine, fill: { color: bar } });
        s.addShape(pptx.ShapeType.ellipse, { x: x + 0.24, y: top + 0.32, w: 0.56, h: 0.56, line: noLine, fill: { color: bar } });
        s.addText(String(idx + 1).padStart(2, '0'), {
          x: x + 0.24, y: top + 0.32, w: 0.56, h: 0.56,
          fontSize: 14, bold: true, color: badgeInk, fontFace: FONT, align: 'center', valign: 'middle', margin: 0,
        });
        renderCardText(s, pt, {
          x: x + 0.24, y: top + 1.08, w: colW - 0.48, h: contentH - 1.32,
          fontSize: shown.length >= 4 ? 15.5 : 17.5, valign: 'top',
        });
      });
    }

    attachSlideNotes(s, slide, overflow.length ? [`补充要点：\n${overflow.join('\n')}`] : []);
    slideCount++;
  };

  // --- Layout 4: bento ---
  const renderBento = (slide) => {
    const s = pptx.addSlide({ masterName: 'CONTENT' });
    const top = addSlideHeader(s, slide, '重点卡片 / BENTO');
    const rawPts = slide.points?.length ? slide.points : [slide.subtitle || slide.title];
    const shown = rawPts.slice(0, 6);
    const overflow = rawPts.slice(6);
    const contentW = W - 1.6;
    const contentH = 6.54 - top;

    if (shown.length === 1) {
      s.addShape(pptx.ShapeType.roundRect, {
        x: 0.8, y: top, w: contentW, h: contentH, rectRadius: 0.14,
        line: { color: LINE, width: 1 }, fill: { color: softFill },
      });
      s.addShape(pptx.ShapeType.rect, { x: 0.8, y: top + 0.22, w: 0.1, h: contentH - 0.44, line: noLine, fill: { color: ACCENT } });
      renderCardText(s, shown[0], { x: 1.24, y: top + 0.32, w: contentW - 0.72, h: contentH - 0.64, fontSize: 21, valign: 'middle' });
    } else if (shown.length === 3) {
      // Asymmetric hero bento: left featured card + right 2 stacked cards
      const heroW = 4.45;
      const rightX = 0.8 + heroW + 0.28;
      const rightW = W - 0.8 - rightX;
      const heroBg = theme.dark ? ACCENT : theme.cover;
      const heroInk = theme.dark ? contrastOnAccent(ACCENT, true) : theme.coverInk;
      const heroBarColor = theme.dark ? heroInk : coverAccentBar;
      const heroTagInk = theme.dark ? heroInk : coverAccentText;

      s.addShape(pptx.ShapeType.roundRect, { x: 0.8, y: top, w: heroW, h: contentH, rectRadius: 0.14, line: noLine, fill: { color: heroBg } });
      s.addShape(pptx.ShapeType.rect, { x: 1.12, y: top + 0.34, w: 0.68, h: 0.06, line: noLine, fill: { color: heroBarColor } });
      s.addText('核心洞察 · 01', { x: 1.12, y: top + 0.52, w: heroW - 0.64, h: 0.3, fontSize: 11, bold: true, color: heroTagInk, fontFace: FONT, margin: 0 });
      renderCardText(s, shown[0], { x: 1.12, y: top + 0.96, w: heroW - 0.64, h: contentH - 1.22, fontSize: 19, valign: 'top', leadColor: heroInk, bodyColor: heroInk });

      const gapY = 0.22;
      const subH = (contentH - gapY) / 2;
      shown.slice(1).forEach((pt, idx) => {
        const y = top + idx * (subH + gapY);
        const rail = idx === 0 ? ACCENT2 : ACCENT;
        s.addShape(pptx.ShapeType.roundRect, { x: rightX, y, w: rightW, h: subH, rectRadius: 0.12, line: { color: LINE, width: 1 }, fill: { color: softFill } });
        s.addShape(pptx.ShapeType.rect, { x: rightX, y: y + 0.18, w: 0.09, h: subH - 0.36, line: noLine, fill: { color: rail } });
        s.addShape(pptx.ShapeType.roundRect, { x: rightX + 0.26, y: y + 0.22, w: 0.56, h: 0.32, rectRadius: 0.5, line: noLine, fill: { color: BADGE_BG } });
        s.addText(String(idx + 2).padStart(2, '0'), { x: rightX + 0.26, y: y + 0.22, w: 0.56, h: 0.32, fontSize: 11.5, bold: true, color: BADGE_INK, fontFace: FONT, align: 'center', valign: 'middle', margin: 0 });
        renderCardText(s, pt, { x: rightX + 0.26, y: y + 0.64, w: rightW - 0.5, h: subH - 0.8, fontSize: 16.5, valign: 'top' });
      });
    } else {
      const cols = shown.length >= 5 ? 3 : 2;
      const rows = Math.ceil(shown.length / cols);
      const gapX = 0.24;
      const gapY = 0.22;
      const cardW = (contentW - gapX * (cols - 1)) / cols;
      const cardH = (contentH - gapY * (rows - 1)) / rows;

      shown.forEach((pt, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const x = 0.8 + col * (cardW + gapX);
        const y = top + row * (cardH + gapY);
        const rail = (idx === 1 || idx === 2 || idx === 5) ? ACCENT2 : ACCENT;
        s.addShape(pptx.ShapeType.roundRect, { x, y, w: cardW, h: cardH, rectRadius: 0.12, line: { color: LINE, width: 1 }, fill: { color: softFill } });
        s.addShape(pptx.ShapeType.rect, { x, y: y + 0.18, w: 0.085, h: cardH - 0.36, line: noLine, fill: { color: rail } });
        s.addShape(pptx.ShapeType.roundRect, { x: x + 0.24, y: y + 0.2, w: 0.54, h: 0.3, rectRadius: 0.5, line: noLine, fill: { color: BADGE_BG } });
        s.addText(String(idx + 1).padStart(2, '0'), { x: x + 0.24, y: y + 0.2, w: 0.54, h: 0.3, fontSize: 11, bold: true, color: BADGE_INK, fontFace: FONT, align: 'center', valign: 'middle', margin: 0 });
        renderCardText(s, pt, {
          x: x + 0.24, y: y + 0.6, w: cardW - 0.44, h: cardH - 0.74,
          fontSize: rows === 1 ? 19 : (cols === 3 ? 14.5 : 16), valign: 'top',
        });
      });
    }

    attachSlideNotes(s, slide, overflow.length ? [`补充要点：\n${overflow.join('\n')}`] : []);
    slideCount++;
  };

  // --- Layout 5: compare ---
  const renderCompare = (slide) => {
    const s = pptx.addSlide({ masterName: 'CONTENT' });
    const top = addSlideHeader(s, slide, '方案对比 / COMPARE');
    const contentW = W - 1.6;
    const contentH = 6.54 - top;
    const gap = 0.44;
    const panelW = (contentW - gap) / 2;

    let leftPts = slide.leftPoints?.length ? slide.leftPoints : [];
    let rightPts = slide.rightPoints?.length ? slide.rightPoints : [];
    if (!leftPts.length && !rightPts.length) {
      const pts = slide.points || ['方案 A 核心特征', '方案 B 核心特征'];
      const mid = Math.ceil(pts.length / 2);
      leftPts = pts.slice(0, mid);
      rightPts = pts.slice(mid);
    }
    const leftShown = leftPts.slice(0, 5);
    const rightShown = rightPts.slice(0, 5);
    const overflow = [...leftPts.slice(5), ...rightPts.slice(5)];

    const panels = [
      { x: 0.8, title: slide.leftTitle || '现状 / 方案 A', items: leftShown, accent: ACCENT },
      { x: 0.8 + panelW + gap, title: slide.rightTitle || '目标 / 方案 B', items: rightShown, accent: ACCENT2 },
    ];

    for (const panel of panels) {
      const headInk = contrastOnAccent(panel.accent, theme.dark);
      s.addShape(pptx.ShapeType.roundRect, {
        x: panel.x, y: top, w: panelW, h: contentH, rectRadius: 0.12,
        line: { color: LINE, width: 1 }, fill: { color: softFill },
      });
      s.addShape(pptx.ShapeType.roundRect, {
        x: panel.x, y: top, w: panelW, h: 0.62, rectRadius: 0.1,
        line: noLine, fill: { color: panel.accent },
      });
      s.addText(xStr(panel.title), {
        x: panel.x + 0.24, y: top + 0.06, w: panelW - 0.48, h: 0.5,
        fontSize: 16, bold: true, color: headInk, fontFace: FONT, valign: 'middle', fit: 'shrink', margin: 0,
      });

      const listTop = top + 0.82;
      const listH = contentH - 1.0;
      const items = panel.items.length ? panel.items : ['待补充要点'];
      const rowGap = 0.14;
      const rowH = Math.min(0.92, (listH - rowGap * (items.length - 1)) / items.length);

      items.forEach((pt, idx) => {
        const y = listTop + idx * (rowH + rowGap);
        s.addShape(pptx.ShapeType.ellipse, {
          x: panel.x + 0.26, y: y + rowH / 2 - 0.07, w: 0.14, h: 0.14,
          line: noLine, fill: { color: panel.accent },
        });
        renderCardText(s, pt, {
          x: panel.x + 0.52, y, w: panelW - 0.74, h: rowH,
          fontSize: items.length >= 4 ? 13.5 : 15, valign: 'middle',
        });
      });
    }

    // Center VS badge
    s.addShape(pptx.ShapeType.ellipse, {
      x: W / 2 - 0.28, y: top + 0.04, w: 0.56, h: 0.56,
      line: { color: ACCENT, width: 1.5 }, fill: { color: BG },
    });
    s.addText('VS', {
      x: W / 2 - 0.28, y: top + 0.04, w: 0.56, h: 0.56,
      fontSize: 12, bold: true, color: ACCENT, fontFace: FONT, align: 'center', valign: 'middle', margin: 0,
    });

    attachSlideNotes(s, slide, overflow.length ? [`更多对比项：\n${overflow.join('\n')}`] : []);
    slideCount++;
  };

  // --- Layout 6: kpi-wall ---
  const renderKpiWall = (slide) => {
    const s = pptx.addSlide({ masterName: 'CONTENT' });
    const top = addSlideHeader(s, slide, '核心指标 / KPI WALL');
    const contentW = W - 1.6;
    const contentH = 6.54 - top;

    const hasExplicitKpis = Array.isArray(slide.kpis) && slide.kpis.length > 0;
    let kpis = hasExplicitKpis ? slide.kpis.slice(0, 6) : [];
    if (!hasExplicitKpis && slide.points?.length) {
      kpis = slide.points.slice(0, 4).map((p, i) => {
        const cleanPt = xStr(p);
        const { lead, body } = splitLead(cleanPt);
        return { label: lead || `指标 ${i + 1}`, value: body || cleanPt };
      });
    }
    if (!kpis.length) kpis = [{ label: '核心指标', value: '—' }];

    const hasTakeaways = hasExplicitKpis && kpis.length <= 4 && Array.isArray(slide.points) && slide.points.length > 0;
    const cols = kpis.length <= 4 ? kpis.length : 3;
    const rows = Math.ceil(kpis.length / cols);
    const gapX = 0.24;
    const gapY = 0.24;
    const kpiAreaH = hasTakeaways ? 2.75 : (rows === 1 ? Math.min(3.55, contentH - 0.2) : contentH);
    const kpiAreaTop = !hasTakeaways && rows === 1 ? top + (contentH - kpiAreaH) / 2 : top;
    const cardW = (contentW - gapX * (cols - 1)) / cols;
    const cardH = (kpiAreaH - gapY * (rows - 1)) / rows;

    kpis.forEach((kpi, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const x = 0.8 + col * (cardW + gapX);
      const y = kpiAreaTop + row * (cardH + gapY);
      const bar = idx % 2 === 0 ? ACCENT : ACCENT2;

      s.addShape(pptx.ShapeType.roundRect, {
        x, y, w: cardW, h: cardH, rectRadius: 0.14,
        line: { color: LINE, width: 1 }, fill: { color: softFill },
      });
      s.addShape(pptx.ShapeType.rect, { x: x + 0.16, y: y + 0.02, w: cardW - 0.32, h: 0.08, line: noLine, fill: { color: bar } });

      s.addText(xStr(kpi.label || '指标'), {
        x: x + 0.22, y: y + 0.26, w: cardW - 0.44, h: 0.42,
        fontSize: 12.5, bold: true, color: DIM, fontFace: FONT, valign: 'middle', fit: 'shrink', margin: 0,
      });

      const valText = xStr(kpi.value ?? '—');
      const valFontSize = rows === 2 ? 26 : (chars(valText) > 9 ? 28 : 36);
      s.addText(valText, {
        x: x + 0.22, y: y + (rows === 2 ? 0.68 : 0.82), w: cardW - 0.44, h: rows === 2 ? 0.82 : 1.15,
        fontSize: valFontSize, bold: true, color: idx === 0 ? ACCENT : INK, fontFace: FONT, valign: 'middle', fit: 'shrink', margin: 0,
      });

      if (kpi.delta && xStr(kpi.delta).trim()) {
        const deltaText = xStr(kpi.delta).trim();
        const customBadge = deltaBadgeColor(deltaText);
        const pillBg = customBadge ? customBadge.bg : BADGE_BG;
        const pillInk = customBadge ? customBadge.ink : BADGE_INK;
        const pillW = Math.min(cardW - 0.44, Math.max(1.15, chars(deltaText) * 0.15 + 0.42));
        const pillY = y + cardH - 0.56;
        s.addShape(pptx.ShapeType.roundRect, {
          x: x + 0.22, y: pillY, w: pillW, h: 0.34, rectRadius: 0.5,
          line: noLine, fill: { color: pillBg },
        });
        s.addText(deltaText, {
          x: x + 0.28, y: pillY, w: pillW - 0.12, h: 0.34,
          fontSize: 10.5, bold: true, color: pillInk, fontFace: FONT, align: 'center', valign: 'middle', fit: 'shrink', margin: 0,
        });
      }
    });

    if (hasTakeaways) {
      const boxY = top + kpiAreaH + 0.24;
      const boxH = Math.max(1.2, 6.54 - boxY);
      s.addShape(pptx.ShapeType.roundRect, {
        x: 0.8, y: boxY, w: contentW, h: boxH, rectRadius: 0.12,
        line: { color: LINE, width: 0.9 }, fill: { color: cardFill },
      });
      s.addShape(pptx.ShapeType.rect, { x: 0.8, y: boxY + 0.16, w: 0.08, h: boxH - 0.32, line: noLine, fill: { color: ACCENT } });
      const bullets = slide.points.slice(0, 3).map((p) => `• ${shorten(xStr(p), 72)}`).join('\n');
      s.addText(bullets, {
        x: 1.08, y: boxY + 0.14, w: contentW - 0.44, h: boxH - 0.28,
        fontSize: 13.5, color: INK, fontFace: BODY_FONT, valign: 'middle', fit: 'shrink', margin: 0,
      });
    }

    attachSlideNotes(s, slide);
    slideCount++;
  };

  // --- Layout 7: timeline ---
  const renderTimeline = (slide) => {
    const s = pptx.addSlide({ masterName: 'CONTENT' });
    const top = addSlideHeader(s, slide, '推进路线 / TIMELINE');
    const contentW = W - 1.6;
    const contentH = 6.54 - top;

    let milestones = Array.isArray(slide.milestones) && slide.milestones.length ? slide.milestones : [];
    if (!milestones.length) {
      const pts = slide.points?.length ? slide.points : ['启动规划', '开发交付', '上线复盘'];
      milestones = pts.map((p, i) => {
        const { lead, body } = splitLead(p);
        return { phase: `阶段 ${i + 1}`, title: lead || shorten(p, 16), detail: lead ? body : p };
      });
    }
    const shown = milestones.slice(0, 5);
    const overflow = milestones.slice(5);

    const gap = 0.2;
    const colW = (contentW - gap * (shown.length - 1)) / shown.length;
    const trackY = top + 0.68;

    // Horizontal track bar spanning first node center to last node center
    if (shown.length > 1) {
      const startX = 0.8 + colW / 2;
      const endX = 0.8 + (shown.length - 1) * (colW + gap) + colW / 2;
      s.addShape(pptx.ShapeType.rect, {
        x: startX, y: trackY, w: Math.max(0.5, endX - startX), h: 0.05,
        line: noLine, fill: { color: LINE },
      });
    }

    shown.forEach((m, idx) => {
      const x = 0.8 + idx * (colW + gap);
      const cx = x + colW / 2;
      const color = idx % 2 === 0 ? ACCENT : ACCENT2;
      const nodeInk = contrastOnAccent(color, theme.dark);

      // Phase pill above track
      const phaseLabel = xStr(m.phase || `阶段 ${idx + 1}`);
      const pillW = Math.min(colW - 0.12, Math.max(1.0, chars(phaseLabel) * 0.16 + 0.36));
      s.addShape(pptx.ShapeType.roundRect, {
        x: cx - pillW / 2, y: top, w: pillW, h: 0.34, rectRadius: 0.5,
        line: noLine, fill: { color: BADGE_BG },
      });
      s.addText(phaseLabel, {
        x: cx - pillW / 2 + 0.06, y: top, w: pillW - 0.12, h: 0.34,
        fontSize: 10.5, bold: true, color: BADGE_INK, fontFace: FONT, align: 'center', valign: 'middle', fit: 'shrink', margin: 0,
      });

      // Milestone node circle on track
      s.addShape(pptx.ShapeType.ellipse, {
        x: cx - 0.21, y: trackY - 0.18, w: 0.42, h: 0.42,
        line: { color: BG, width: 1.5 }, fill: { color },
      });
      s.addText(String(idx + 1), {
        x: cx - 0.21, y: trackY - 0.18, w: 0.42, h: 0.42,
        fontSize: 11.5, bold: true, color: nodeInk, fontFace: FONT, align: 'center', valign: 'middle', margin: 0,
      });

      // Vertical stem to card
      s.addShape(pptx.ShapeType.rect, { x: cx - 0.015, y: trackY + 0.24, w: 0.03, h: 0.22, line: noLine, fill: { color } });

      // Detail card
      const cardY = trackY + 0.46;
      const cardH = Math.max(2.2, contentH - (cardY - top));
      s.addShape(pptx.ShapeType.roundRect, {
        x, y: cardY, w: colW, h: cardH, rectRadius: 0.12,
        line: { color: LINE, width: 1 }, fill: { color: softFill },
      });
      s.addShape(pptx.ShapeType.rect, { x: x + 0.14, y: cardY + 0.02, w: colW - 0.28, h: 0.07, line: noLine, fill: { color } });
      s.addText(xStr(m.title || phaseLabel), {
        x: x + 0.18, y: cardY + 0.22, w: colW - 0.36, h: 0.62,
        fontSize: shown.length >= 5 ? 13 : 15, bold: true, color: INK, fontFace: FONT, valign: 'top', fit: 'shrink', margin: 0,
      });
      if (m.detail) {
        s.addText(xStr(m.detail), {
          x: x + 0.18, y: cardY + 0.9, w: colW - 0.36, h: cardH - 1.08,
          fontSize: shown.length >= 5 ? 11 : 12.5, color: DIM, fontFace: BODY_FONT, valign: 'top', fit: 'shrink', margin: 0,
        });
      }
    });

    attachSlideNotes(s, slide, overflow.length ? [`后续里程碑：\n${overflow.map((m) => `${m.phase} ${m.title}：${m.detail}`).join('\n')}`] : []);
    slideCount++;
  };

  // --- Layout 8: chart (native OOXML addChart) ---
  const renderChart = (slide) => {
    const spec = sanitizeChartSpec(slide.chart, warnings, slide.id);
    if (!spec) {
      warnings.push({ slideId: slide.id, why: '图表数据为空或无效，已降级为卡片布局' });
      if (slide.table?.headers?.length) {
        renderTable(slide);
      } else {
        renderBento(slide);
      }
      return;
    }

    const s = pptx.addSlide({ masterName: 'CONTENT' });
    const top = addSlideHeader(s, slide, '数据图表 / CHART');
    const contentW = W - 1.6;
    const contentH = 6.54 - top;
    const hasInsights = Array.isArray(slide.points) && slide.points.length > 0;

    const chartCardW = hasInsights ? 7.82 : contentW;
    s.addShape(pptx.ShapeType.roundRect, {
      x: 0.8, y: top, w: chartCardW, h: contentH, rectRadius: 0.14,
      line: { color: LINE, width: 1 }, fill: { color: cardFill },
    });

    const isPieLike = spec.type === 'pie' || spec.type === 'doughnut';
    const colorCount = Math.max(spec.categories.length, spec.series.length, 6);
    const fullPalette = buildChartPalette(palette, colorCount);

    // Fresh cloned objects so pptxgenjs 4.0.1 in-place mutation never leaks into caller blueprint
    const chartData = spec.series.map((ser) => ({
      name: ser.name,
      labels: [...spec.categories],
      values: [...ser.values],
    }));

    const chartOpts = {
      x: 0.98,
      y: top + 0.16,
      w: chartCardW - 0.36,
      h: contentH - 0.32,
      lang: 'zh-CN',
      chartColors: isPieLike
        ? fullPalette
        : (spec.series.length === 1 ? [cleanHex(ACCENT)] : fullPalette.slice(0, spec.series.length)),
      showLegend: isPieLike || spec.series.length > 1,
      legendPos: isPieLike ? 'b' : 't',
      legendColor: cleanHex(INK),
      legendFontFace: FONT,
      legendFontSize: 10,
      showTitle: false,
      dataLabelColor: cleanHex(INK),
      dataLabelFontFace: FONT,
      dataLabelFontSize: 10,
      dataLabelFontBold: false,
    };

    if (spec.type === 'bar') {
      Object.assign(chartOpts, {
        barDir: 'col',
        barGrouping: 'clustered',
        barGapWidthPct: 90,
        showValue: true,
        dataLabelFormatCode: 'General', // prevents '#,##0' rounding decimals
        // Omit dataLabelPosition on clustered bar (pptxgenjs 4.0.1 deletes 'outEnd' due to swapped negation)
        ...(spec.series.length === 1 && spec.hasNegative ? { invertedColors: ['EF4444'] } : {}),
        catAxisLabelColor: cleanHex(INK),
        catAxisLabelFontFace: FONT,
        catAxisLabelFontSize: 10.5,
        catAxisLineColor: cleanHex(LINE),
        valAxisLabelColor: cleanHex(DIM),
        valAxisLabelFontFace: FONT,
        valAxisLabelFontSize: 9.5,
        valAxisLineShow: false,
        valGridLine: { color: cleanHex(LINE), style: 'dash', size: 0.5 },
      });
    } else if (spec.type === 'line') {
      Object.assign(chartOpts, {
        lineSmooth: false,
        lineSize: 2.5,
        lineDataSymbol: 'circle',
        lineDataSymbolSize: 6,
        showValue: true,
        dataLabelPosition: 't',
        dataLabelFormatCode: 'General',
        catAxisLabelColor: cleanHex(INK),
        catAxisLabelFontFace: FONT,
        catAxisLabelFontSize: 10.5,
        catAxisLineColor: cleanHex(LINE),
        valAxisLabelColor: cleanHex(DIM),
        valAxisLabelFontFace: FONT,
        valAxisLabelFontSize: 9.5,
        valAxisLineShow: false,
        valGridLine: { color: cleanHex(LINE), style: 'dash', size: 0.5 },
      });
    } else if (spec.type === 'pie') {
      Object.assign(chartOpts, {
        showPercent: true, // MUST pass explicitly in pptxgenjs 4.0.1
        showValue: false,
        showLabel: false,
        dataLabelPosition: 'outEnd',
        dataLabelFormatCode: '0%',
        dataBorder: { pt: 1, color: cleanHex(cardFill) },
      });
    } else if (spec.type === 'doughnut') {
      Object.assign(chartOpts, {
        holeSize: 55,
        showPercent: true, // MUST pass explicitly in pptxgenjs 4.0.1
        showValue: false,
        showLabel: false,
        // Omit dataLabelPosition on doughnut (deleted unconditionally in pptxgenjs 4.0.1)
        dataLabelFormatCode: '0%',
        dataBorder: { pt: 1, color: cleanHex(cardFill) },
      });
    }

    const typeMap = {
      bar: pptx.ChartType.bar,
      line: pptx.ChartType.line,
      pie: pptx.ChartType.pie,
      doughnut: pptx.ChartType.doughnut,
    };
    s.addChart(typeMap[spec.type], chartData, chartOpts);
    chartCount++;

    if (hasInsights) {
      const sideX = 0.8 + chartCardW + 0.26;
      const sideW = W - 0.8 - sideX;
      s.addShape(pptx.ShapeType.roundRect, {
        x: sideX, y: top, w: sideW, h: contentH, rectRadius: 0.14,
        line: { color: LINE, width: 1 }, fill: { color: softFill },
      });
      s.addShape(pptx.ShapeType.rect, { x: sideX + 0.2, y: top + 0.22, w: 0.56, h: 0.06, line: noLine, fill: { color: ACCENT } });
      s.addText('关键洞察', {
        x: sideX + 0.2, y: top + 0.36, w: sideW - 0.4, h: 0.34,
        fontSize: 14, bold: true, color: INK, fontFace: FONT, margin: 0,
      });
      const shown = slide.points.slice(0, 4);
      const gap = 0.16;
      const availH = contentH - 0.96;
      const itemH = (availH - gap * (shown.length - 1)) / shown.length;
      shown.forEach((pt, idx) => {
        const y = top + 0.82 + idx * (itemH + gap);
        s.addShape(pptx.ShapeType.rect, { x: sideX + 0.2, y: y + 0.06, w: 0.06, h: Math.max(0.24, itemH - 0.12), line: noLine, fill: { color: idx % 2 === 0 ? ACCENT : ACCENT2 } });
        renderCardText(s, pt, { x: sideX + 0.36, y, w: sideW - 0.54, h: itemH, fontSize: 12.5, valign: 'middle' });
      });
    }

    const summary = `图表数据（${spec.type}）：${spec.series.map((ser) => `${ser.name}=[${ser.values.join(', ')}]`).join('；')}`;
    attachSlideNotes(s, slide, [summary]);
    slideCount++;
  };

  // --- Layout 9: table ---
  const renderTable = (slide) => {
    const headers = (slide.table?.headers || []).map((h) => xStr(h));
    const rows = (slide.table?.rows || []).map((r) => (Array.isArray(r) ? r.map((c) => xStr(c)) : [xStr(r)]));
    const sourceRows = headers.length ? [headers, ...rows] : rows;
    if (!sourceRows.length) {
      warnings.push({ slideId: slide.id, why: '表格数据为空，已降级为卡片布局' });
      renderBento(slide);
      return;
    }

    const pages = tablePages(sourceRows);
    const zebraEven = theme.dark ? CARD : theme.surface;
    const zebraOdd = theme.dark ? BG : theme.paper;
    const headerInk = contrastOnAccent(ACCENT, theme.dark);

    pages.forEach((page, pageIndex) => {
      const s = pptx.addSlide({ masterName: 'CONTENT' });
      const label = `${xStr(slide.eyebrow || '数据表格 / DATA')}${pages.length > 1 ? ` · ${pageIndex + 1}/${pages.length}` : ''}${page.headerContinuation ? ' · 表头续页' : ''}`;
      addSlideHeader(s, { ...slide, eyebrow: label, subtitle: pageIndex === 0 ? slide.subtitle : '' }, '数据表格 / DATA');

      const styledRows = page.rows.map((r, ri) => r.map((text) => ({
        text: xStr(text),
        options: {
          bold: ri === 0,
          fill: { color: ri === 0 ? ACCENT : (ri % 2 === 0 ? zebraEven : zebraOdd) },
          color: ri === 0 ? headerInk : INK,
          fontFace: FONT,
          fontSize: page.fontSize,
          valign: 'middle',
          paraSpaceAfterPt: 0,
          breakLine: false,
        },
      })));

      const tableY = pageIndex === 0 && slide.subtitle ? 2.0 : 1.96;
      const totalH = page.heights.reduce((a, b) => a + b, 0);
      s.addTable(styledRows, {
        x: 0.8,
        y: tableY,
        w: W - 1.6,
        h: totalH,
        colW: (W - 1.6) / page.indices.length,
        rowH: page.heights,
        border: { type: 'solid', color: LINE, pt: 0.5 },
        margin: [0.08, 0.14, 0.08, 0.14],
        autoPage: false,
      });

      const tsv = `原始表格数据（列 ${page.indices.map((c) => c + 1).join('、')}）：\n${page.notes.map((r) => r.map((c) => xStr(c)).join('\t')).join('\n')}`;
      attachSlideNotes(s, slide, [tsv]);
      slideCount++;
    });
  };

  // --- Layout 10: hero-image ---
  const renderHeroImage = async (slide) => {
    const s = pptx.addSlide({ masterName: 'CONTENT' });
    const top = addSlideHeader(s, slide, '视觉呈现 / VISUAL');
    const contentW = W - 1.6;
    const contentH = 6.54 - top;
    const hasPoints = Array.isArray(slide.points) && slide.points.length > 0;
    const img = await loadSlideImage(slide, toolBag, warnings);
    const caption = xStr(slide.imageCaption || '').trim();

    const frameX = hasPoints ? 0.8 : 1.35;
    const frameW = hasPoints ? 6.95 : (W - 2.7);
    const frameH = caption ? contentH - 0.36 : contentH;

    s.addShape(pptx.ShapeType.roundRect, {
      x: frameX, y: top, w: frameW, h: frameH, rectRadius: 0.12,
      line: { color: LINE, width: 1 }, fill: { color: softFill },
    });

    if (img) {
      const box = fit(img.w, img.h, frameW - 0.32, frameH - 0.32);
      const ix = frameX + (frameW - box.w) / 2;
      const iy = top + (frameH - box.h) / 2;
      s.addImage({ data: img.dataUrl.replace(/^data:/, ''), x: ix, y: iy, w: box.w, h: box.h });
      mediaCount++;
    } else {
      const missingName = slide.imagePath && !isImageDataUrl(slide.imagePath)
        ? xStr(path.basename(slide.imagePath))
        : (caption || (slide.imagePath || slide.imageDataUrl ? '内嵌图片数据无效' : '未指定图片'));
      if (!warnings.some((w) => w.slideId === slide.id)) {
        warnings.push({ slideId: slide.id, why: `图片未找到或无法读取：${missingName}` });
      }
      s.addText(`图片占位（未找到：${missingName}）`, {
        x: frameX + 0.3, y: top + 0.3, w: frameW - 0.6, h: frameH - 0.6,
        fontSize: 15, bold: true, color: DIM, fontFace: FONT, align: 'center', valign: 'middle', margin: 0,
      });
    }

    if (caption) {
      s.addText(caption, {
        x: frameX, y: top + frameH + 0.08, w: frameW, h: 0.28,
        fontSize: 11, color: DIM, fontFace: BODY_FONT, align: hasPoints ? 'left' : 'center', valign: 'middle', fit: 'shrink', margin: 0,
      });
    }

    if (hasPoints) {
      const sideX = frameX + frameW + 0.28;
      const sideW = W - 0.8 - sideX;
      s.addShape(pptx.ShapeType.roundRect, {
        x: sideX, y: top, w: sideW, h: contentH, rectRadius: 0.12,
        line: { color: LINE, width: 1 }, fill: { color: cardFill },
      });
      const shown = slide.points.slice(0, 4);
      const gap = 0.16;
      const itemH = (contentH - 0.48 - gap * (shown.length - 1)) / shown.length;
      shown.forEach((pt, idx) => {
        const y = top + 0.24 + idx * (itemH + gap);
        s.addShape(pptx.ShapeType.rect, { x: sideX + 0.2, y: y + 0.06, w: 0.07, h: Math.max(0.24, itemH - 0.12), line: noLine, fill: { color: idx % 2 === 0 ? ACCENT : ACCENT2 } });
        renderCardText(s, pt, { x: sideX + 0.38, y, w: sideW - 0.58, h: itemH, fontSize: 13.5, valign: 'middle' });
      });
    }

    attachSlideNotes(s, slide);
    slideCount++;
  };

  // --- Layout 11: closing ---
  const renderClosing = (slide) => {
    const s = pptx.addSlide();
    s.background = { color: theme.cover };
    decorateCover(pptx, s, theme, ACCENT, ACCENT2);

    s.addShape(pptx.ShapeType.rect, { x: 0.95, y: 2.15, w: 0.88, h: 0.07, line: noLine, fill: { color: coverAccentBar } });
    s.addText(xStr(slide.title || '感谢聆听'), {
      x: 0.95, y: 2.4, w: 8.2, h: 1.2,
      fontSize: 46, bold: true, color: theme.coverInk, fontFace: FONT, fit: 'shrink', margin: 0,
    });
    s.addText(xStr(slide.subtitle || 'THANK YOU FOR WATCHING'), {
      x: 0.95, y: 3.68, w: 8.2, h: 0.45,
      fontSize: 13, charSpacing: 3.0, bold: true, color: coverAccentText, fontFace: FONT, margin: 0,
    });

    const footerLine = `${xStr(blueprint.title)}${blueprint.sourceFiles.length ? ` · 整理自 ${blueprint.sourceFiles.length} 份本地资料` : ''} · ${theme.label}模板`;
    s.addText(footerLine, {
      x: 0.95, y: 4.42, w: 8.2, h: 0.5,
      fontSize: 13.5, color: theme.coverInk, transparency: 22, fontFace: BODY_FONT, margin: 0,
    });

    if (Array.isArray(slide.points) && slide.points.length) {
      const chips = slide.points.slice(0, 3);
      chips.forEach((chip, idx) => {
        const x = 0.95 + idx * 2.82;
        s.addShape(pptx.ShapeType.roundRect, {
          x, y: 5.32, w: 2.62, h: 0.56, rectRadius: 0.1,
          line: { color: coverAccentBar, width: 0.8, transparency: 40 },
          fill: { color: ACCENT, transparency: theme.dark ? 74 : 82 },
        });
        s.addText(shorten(xStr(chip), 22), {
          x: x + 0.14, y: 5.36, w: 2.34, h: 0.48,
          fontSize: 11.5, bold: true, color: theme.coverInk, fontFace: FONT, valign: 'middle', fit: 'shrink', margin: 0,
        });
      });
    }

    attachSlideNotes(s, slide, [], false);
    slideCount++;
  };

  // --- Main Compilation Loop ---
  for (let i = 0; i < enabledSlides.length; i++) {
    if (options.signal?.aborted) throw new Error('已取消');
    const slide = enabledSlides[i];
    options.onProgress?.(i, enabledSlides.length, slide.title || '');

    switch (slide.layout) {
      case 'cover':
        await renderCover(slide);
        break;
      case 'agenda':
        renderAgenda(slide);
        break;
      case 'pillars':
        renderPillars(slide);
        break;
      case 'bento':
        renderBento(slide);
        break;
      case 'compare':
        renderCompare(slide);
        break;
      case 'kpi-wall':
        renderKpiWall(slide);
        break;
      case 'timeline':
        renderTimeline(slide);
        break;
      case 'chart':
        renderChart(slide);
        break;
      case 'table':
        renderTable(slide);
        break;
      case 'hero-image':
        await renderHeroImage(slide);
        break;
      case 'closing':
        renderClosing(slide);
        break;
      default:
        renderBento(slide);
        break;
    }
  }

  options.onProgress?.(enabledSlides.length, enabledSlides.length, '');
  const rawBuf = await pptx.write({ outputType: 'nodebuffer' });
  return {
    buffer: Buffer.from(rawBuf),
    slides: slideCount,
    charts: chartCount,
    media: mediaCount,
    template: theme.id,
    templateLabel: theme.label,
    warnings,
    skippedSlides,
  };
}
