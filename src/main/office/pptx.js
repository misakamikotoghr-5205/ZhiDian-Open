// Files into editable multi-template designer slides.
// Supports 8 distinct aesthetics (`document-themes.js`), automatic alternating Bento/Pillar/Hero/List
// layouts, auto agenda & closing slides for multi-file decks, dark terminal code blocks, and full
// native editable tables with repeated headers. PDF text stays native editable shapes.
import fs from 'node:fs';
import PptxGenJS from 'pptxgenjs';
import { documentTheme } from '../../core/document-themes.js';
import { outlineFromText, readText } from './convert.js';
import { detectDelimiter, fitTable, parseCsv, readXlsx } from './sheet.js';
import { unifyRadicals } from '../../core/text-stats.js';

const Pptx = PptxGenJS.default ?? PptxGenJS;
const W = 13.333, H = 7.5; // 16:9, inches
export const SLIDE_W = W;
export const SLIDE_H = H;
const MAX_POINTS = 5;
const POINT_CHARS = 64;
const MAX_PDF_PAGES = 80;
const TABLE_HEIGHT = 4.45;

const chars = (s) => [...s].length;
const XML_LONE_SURROGATE_RE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const cleanXml = (v) => String(v ?? '')
  .replace(/[\u000B\u000C]/g, '\n')
  .replace(/[\u0000-\u0008\u000E-\u001F\uFFFE\uFFFF]/g, '')
  .replace(XML_LONE_SURROGATE_RE, '');

/** The first sentence or two of a paragraph, short enough to read on a slide. */
export function shorten(text, limit = POINT_CHARS) {
  const t = cleanXml(text).replace(/\s+/g, ' ').trim();
  if (chars(t) <= limit) return t;
  let out = '';
  for (const piece of t.split(/(?<=[。！？!?；;])/)) {
    if (chars(out + piece) > limit) break;
    out += piece;
  }
  if (out) return out.trim();
  // One long sentence: cut at the last comma that fits, else hard.
  const head = [...t].slice(0, limit).join('');
  const comma = Math.max(head.lastIndexOf('，'), head.lastIndexOf(','), head.lastIndexOf('、'));
  return (comma > limit * 0.5 ? head.slice(0, comma) : head) + '…';
}

/** Split "关键词：说明文字" into a bold lead heading and clean body when appropriate. */
export function splitLead(text) {
  const m = /^([^：:。\n]{2,18})[：:]\s*(.+)$/.exec(text);
  if (!m) return { lead: '', body: text };
  return { lead: m[1].trim(), body: m[2].trim() };
}

export function fit(w, h, boxW, boxH) {
  if (!(w > 0) || !(h > 0)) return { w: boxW, h: boxH };
  const s = Math.min(boxW / w, boxH / h);
  return { w: w * s, h: h * s };
}

export function parsePngSize(buf, requireEnd = false) {
  if (buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47 || buf.readUInt32BE(4) !== 0x0d0a1a0a) return null;
  if (buf.readUInt32BE(8) !== 13 || buf.toString('latin1', 12, 16) !== 'IHDR') return null;
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
  if (w <= 0 || h <= 0) return null;
  if (!requireEnd) return { w, h };
  for (let o = 8; o + 12 <= buf.length; ) {
    const len = buf.readUInt32BE(o);
    if (o + 12 + len > buf.length) return null;
    if (buf.toString('latin1', o + 4, o + 8) === 'IEND') return { w, h };
    o += 12 + len;
  }
  return null;
}

export function parseJpegSize(buf, requireEnd = false) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) return null;
  let o = 2;
  let size = null;
  while (o < buf.length) {
    if (buf[o] !== 0xff) return null;
    while (o < buf.length && buf[o] === 0xff) o++;
    if (o >= buf.length) return null;
    const marker = buf[o++];
    if (marker === 0xd9) return size;
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
    if (o + 2 > buf.length) return null;
    const len = buf.readUInt16BE(o);
    if (len < 2 || o + len > buf.length) return null;
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (len < 7) return null;
      const h = buf.readUInt16BE(o + 3), w = buf.readUInt16BE(o + 5);
      if (w <= 0 || h <= 0) return null;
      if (!requireEnd) return { w, h };
      size = { w, h };
    } else if (marker === 0xda) {
      if (!size) return null;
      if (!requireEnd) return size;
      return buf.indexOf(Buffer.from([0xff, 0xd9]), o + len) >= 0 ? size : null;
    }
    o += len;
  }
  return null;
}

export function readDirectImage(buf) {
  const png = parsePngSize(buf, true);
  if (png) return { mime: 'image/png', ...png };
  const jpg = parseJpegSize(buf, true);
  if (jpg) return { mime: 'image/jpeg', ...jpg };
  return null;
}

export const imageSize = (dataUrl) => {
  const buf = Buffer.from(dataUrl.split(',')[1] ?? '', 'base64');
  return parsePngSize(buf) ?? parseJpegSize(buf) ?? { w: 4, h: 3 };
};

// Conservative character widths plus explicit line breaks keep native table cells inside
// their measured rows. Long cells continue on later slides; the unwrapped source is in notes.
function wrapTableCell(value, width, fontSize) {
  const max = Math.max(1, (width - 0.28) * 72 / fontSize);
  const lines = [];
  for (const paragraph of cleanXml(value).replace(/\r\n?/g, '\n').split('\n')) {
    let line = '', used = 0;
    for (const char of paragraph) {
      const advance = /\s/u.test(char) ? 0.35 : /[MW@#%]/.test(char) ? 0.9 : char.codePointAt(0) > 0xff ? 1.05 : /[ilI.,:;'!|]/.test(char) ? 0.32 : 0.62;
      if (line && used + advance > max) { lines.push(line); line = ''; used = 0; }
      line += char; used += advance;
    }
    lines.push(line);
  }
  return lines;
}

export function tablePages(sourceRows) {
  if (!sourceRows.length) return [];
  const columns = Math.max(1, ...sourceRows.map((r) => r.length));
  const groups = [];
  if (columns <= 6) groups.push(Array.from({ length: columns }, (_, i) => i));
  else for (let start = 1; start < columns; start += 5) groups.push([0, ...Array.from({ length: Math.min(5, columns - start) }, (_, i) => start + i)]);
  const pages = [];
  for (const indices of groups) {
    const fontSize = indices.length > 4 ? 13 : 15;
    const colWidth = (W - 1.6) / indices.length;
    const lineHeight = fontSize * 1.32 / 72;
    const rawHeader = indices.map((c) => String(sourceRows[0][c] ?? ''));
    const headerLines = rawHeader.map((v) => wrapTableCell(v, colWidth, fontSize));
    const headerParts = Math.max(...headerLines.map((v) => Math.ceil(v.length / 8)));
    // An unusually long heading also gets native continuation pages, never an ellipsis.
    if (headerParts > 1) {
      for (let part = 0; part < headerParts; part++) {
        const lines = headerLines.map((v) => v.slice(part * 8, (part + 1) * 8));
        pages.push({ indices, fontSize, rows: [lines.map((v) => v.join('\n'))], heights: [Math.max(0.45, Math.max(...lines.map((v) => v.length)) * lineHeight + 0.2)], notes: [rawHeader], headerContinuation: true });
      }
    }
    const shownHeader = headerLines.map((v) => v.slice(0, 8).join('\n'));
    const headerHeight = Math.max(0.45, Math.min(8, Math.max(...headerLines.map((v) => v.length))) * lineHeight + 0.2);
    const maxLines = Math.max(1, Math.floor((TABLE_HEIGHT - headerHeight - 0.2) / lineHeight));
    let rows = [shownHeader], heights = [headerHeight], notes = [rawHeader], height = headerHeight;
    const flush = () => {
      if (rows.length > 1 || sourceRows.length === 1 && headerParts === 1) pages.push({ indices, fontSize, rows, heights, notes });
      rows = [shownHeader]; heights = [headerHeight]; notes = [rawHeader]; height = headerHeight;
    };
    for (const source of sourceRows.slice(1)) {
      const raw = indices.map((c) => String(source[c] ?? ''));
      const lines = raw.map((v) => wrapTableCell(v, colWidth, fontSize));
      const parts = Math.max(...lines.map((v) => Math.ceil(v.length / maxLines)));
      for (let part = 0; part < parts; part++) {
        const pieces = lines.map((v) => v.slice(part * maxLines, (part + 1) * maxLines));
        const rowHeight = Math.max(0.45, Math.max(...pieces.map((v) => v.length)) * lineHeight + 0.2);
        if (height + rowHeight > TABLE_HEIGHT + 0.001) flush();
        rows.push(pieces.map((v) => v.join('\n'))); heights.push(rowHeight); notes.push(raw); height += rowHeight;
      }
    }
    flush();
  }
  return pages;
}

export function pdfBodyText(text, page, pages, filename) {
  const lines = text.split('\n');
  const last = lines[lines.length - 1]?.replace(/\s/g, '');
  if (last === `${page}/${pages}` || last === `第${page}页共${pages}页`) {
    lines.pop();
    if (lines[lines.length - 1]?.trim() === filename.replace(/\.[^.]+$/, '')) lines.pop();
  }
  return lines.join('\n').trim();
}

/** Paint bespoke decorative cover artwork matching each of the 8 theme personalities. */
export function decorateCover(pptx, s, theme, ACCENT, ACCENT2) {
  const style = theme.coverStyle || 'prism';
  const noLine = { type: 'none' };
  const noFill = { type: 'none' };
  if (style === 'cyber') {
    // Dark obsidian cyber geometry + neon mint/cyan HUD accents
    s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: W, h: 0.08, line: noLine, fill: { color: ACCENT2 } });
    s.addShape(pptx.ShapeType.roundRect, { x: 9.05, y: 0.72, w: 3.7, h: 6.06, rectRadius: 0.14, line: { color: ACCENT, width: 1.4, transparency: 35 }, fill: { color: ACCENT, transparency: 90 } });
    s.addShape(pptx.ShapeType.roundRect, { x: 9.48, y: 1.32, w: 2.86, h: 4.86, rectRadius: 0.12, line: { color: ACCENT2, width: 1.2, transparency: 40 }, fill: { color: ACCENT2, transparency: 92 } });
    s.addShape(pptx.ShapeType.ellipse, { x: 10.18, y: 2.85, w: 1.5, h: 1.5, line: { color: ACCENT2, width: 2 }, fill: { color: ACCENT, transparency: 78 } });
    s.addShape(pptx.ShapeType.rect, { x: 0.95, y: 6.65, w: 6.8, h: 0.025, line: noLine, fill: { color: ACCENT, transparency: 50 } });
  } else if (style === 'editorial') {
    // Swiss magazine high-contrast crimson margin + bold editorial framing
    s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 0.36, h: H, line: noLine, fill: { color: ACCENT } });
    s.addShape(pptx.ShapeType.rect, { x: 0.72, y: 0.52, w: W - 1.24, h: H - 1.04, line: { color: theme.coverInk, width: 0.8, transparency: 72 }, fill: noFill });
    s.addShape(pptx.ShapeType.rect, { x: 9.65, y: 0.52, w: 0.02, h: H - 1.04, line: noLine, fill: { color: theme.coverInk, transparency: 76 } });
    s.addText('01', { x: 9.85, y: 4.15, w: 2.8, h: 2.4, fontSize: 112, bold: true, color: ACCENT, transparency: 22, align: 'right', valign: 'bottom', margin: 0 });
  } else if (style === 'botanical') {
    // Morandi sage rounded architectural arches + warm gold hairline
    s.addShape(pptx.ShapeType.roundRect, { x: 9.15, y: -0.6, w: 4.6, h: 8.6, rectRadius: 0.35, line: noLine, fill: { color: ACCENT, transparency: 42 } });
    s.addShape(pptx.ShapeType.roundRect, { x: 9.85, y: 1.05, w: 2.75, h: 5.4, rectRadius: 0.25, line: { color: ACCENT2, width: 1.4, transparency: 20 }, fill: noFill });
    s.addShape(pptx.ShapeType.ellipse, { x: 10.62, y: 1.55, w: 1.2, h: 1.2, line: noLine, fill: { color: ACCENT2, transparency: 65 } });
  } else if (style === 'aurora') {
    // Midnight indigo with overlapping translucent violet & cyan glow blocks
    s.addShape(pptx.ShapeType.ellipse, { x: 8.6, y: -1.1, w: 5.8, h: 5.8, line: noLine, fill: { color: ACCENT, transparency: 68 } });
    s.addShape(pptx.ShapeType.ellipse, { x: 9.6, y: 2.9, w: 4.8, h: 4.8, line: noLine, fill: { color: ACCENT2, transparency: 74 } });
    s.addShape(pptx.ShapeType.roundRect, { x: 9.25, y: 1.25, w: 3.2, h: 5.0, rectRadius: 0.18, line: { color: 'FFFFFF', width: 1, transparency: 78 }, fill: { color: 'FFFFFF', transparency: 93 } });
  } else if (style === 'crimson') {
    // Heritage crimson with stately gold honor ribbons & inner frame
    s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: W, h: 0.16, line: noLine, fill: { color: ACCENT2 } });
    s.addShape(pptx.ShapeType.rect, { x: 0, y: H - 0.16, w: W, h: 0.16, line: noLine, fill: { color: ACCENT2 } });
    s.addShape(pptx.ShapeType.rect, { x: 0.55, y: 0.48, w: W - 1.1, h: H - 0.96, line: { color: ACCENT2, width: 1.1, transparency: 45 }, fill: noFill });
    s.addShape(pptx.ShapeType.rect, { x: 10.1, y: 0.48, w: 2.68, h: H - 0.96, line: noLine, fill: { color: ACCENT2, transparency: 86 } });
  } else if (style === 'swiss') {
    // Architectural clean slate block + emerald precision stripe
    s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 0.24, h: H, line: noLine, fill: { color: ACCENT } });
    s.addShape(pptx.ShapeType.rect, { x: 0.24, y: 0, w: 0.08, h: H, line: noLine, fill: { color: ACCENT2 } });
    s.addShape(pptx.ShapeType.rect, { x: 9.6, y: 0.75, w: 3.0, h: 6.0, line: { color: theme.line, width: 1 }, fill: { color: 'FFFFFF' } });
    s.addShape(pptx.ShapeType.rect, { x: 9.95, y: 1.2, w: 2.3, h: 0.12, line: noLine, fill: { color: ACCENT } });
    s.addShape(pptx.ShapeType.rect, { x: 9.95, y: 1.5, w: 1.35, h: 0.08, line: noLine, fill: { color: ACCENT2 } });
  } else if (style === 'parchment') {
    // Literary warm paper double border + terracotta seal
    s.addShape(pptx.ShapeType.rect, { x: 0.5, y: 0.45, w: W - 1.0, h: H - 0.9, line: { color: ACCENT, width: 1.2, transparency: 55 }, fill: noFill });
    s.addShape(pptx.ShapeType.rect, { x: 0.62, y: 0.57, w: W - 1.24, h: H - 1.14, line: { color: ACCENT2, width: 0.6, transparency: 45 }, fill: noFill });
    s.addShape(pptx.ShapeType.roundRect, { x: 10.35, y: 1.15, w: 1.9, h: 5.2, rectRadius: 0.1, line: noLine, fill: { color: ACCENT, transparency: 88 } });
  } else {
    // Default 'prism' (Executive Navy): layered stepped geometric prism
    s.addShape(pptx.ShapeType.rect, { x: 9.55, y: 0, w: W - 9.55, h: H, line: noLine, fill: { color: ACCENT, transparency: 80 } });
    s.addShape(pptx.ShapeType.rect, { x: 10.45, y: 0, w: W - 10.45, h: H, line: noLine, fill: { color: ACCENT2, transparency: 82 } });
    s.addShape(pptx.ShapeType.rect, { x: 9.55, y: 0, w: 0.06, h: H, line: noLine, fill: { color: ACCENT2 } });
    s.addShape(pptx.ShapeType.roundRect, { x: 10.15, y: 1.45, w: 2.35, h: 4.6, rectRadius: 0.14, line: { color: 'FFFFFF', width: 1, transparency: 78 }, fill: { color: 'FFFFFF', transparency: 92 } });
  }
}

/** Resolve PPTX palette + platform-safe fonts from a documentTheme id. */
export function resolveSlidePalette(template) {
  const theme = documentTheme(template);
  const FONT = process.platform === 'linux' ? 'Noto Sans CJK SC' : theme.font;
  const BODY_FONT = process.platform === 'linux' ? (theme.serif ? 'Noto Serif CJK SC' : FONT) : theme.bodyFont;
  return {
    theme,
    FONT,
    BODY_FONT,
    BG: theme.slideBg || theme.paper,
    CARD: theme.slideCard || theme.surface,
    INK: theme.slideInk || theme.ink,
    DIM: theme.slideMuted || theme.muted,
    LINE: theme.slideLine || theme.line,
    ACCENT: theme.accent,
    ACCENT2: theme.accent2 || theme.accent,
    BADGE_BG: theme.badgeBg || theme.surface,
    BADGE_INK: theme.badgeInk || theme.accent,
    noLine: { type: 'none' },
  };
}

/** Configure 16:9 LAYOUT_WIDE, zh-CN theme fonts, and CONTENT / PICTURE slide masters. */
export function configurePptxMasters(pptx, palette) {
  const { theme, FONT, BODY_FONT, BG, DIM, ACCENT, ACCENT2, noLine } = palette;
  pptx.layout = 'LAYOUT_WIDE';
  pptx.author = 'Zhidian';
  pptx.company = '';
  pptx.subject = `${theme.label}模板`;
  pptx.theme = { headFontFace: FONT, bodyFontFace: BODY_FONT, lang: 'zh-CN' };
  const footer = [
    { line: { x: 0.8, y: 7.02, w: W - 1.6, h: 0, line: { color: theme.line, width: 0.75 } } },
    { rect: { x: 0.8, y: 7.15, w: 0.36, h: 0.04, line: noLine, fill: { color: ACCENT } } },
    { rect: { x: 1.22, y: 7.15, w: 0.14, h: 0.04, line: noLine, fill: { color: ACCENT2 } } },
  ];
  pptx.defineSlideMaster({
    title: 'CONTENT',
    background: { color: BG },
    objects: [
      { rect: { x: 0.8, y: 0, w: 1.15, h: 0.075, line: noLine, fill: { color: ACCENT } } },
      { rect: { x: 2.02, y: 0, w: 0.42, h: 0.075, line: noLine, fill: { color: ACCENT2 } } },
      ...footer,
    ],
    slideNumber: { x: W - 1.4, y: 7.08, w: 0.6, h: 0.24, fontSize: 9.5, bold: true, color: DIM, fontFace: FONT, align: 'right' },
  });
  pptx.defineSlideMaster({
    title: 'PICTURE',
    background: { color: BG },
    objects: footer,
    slideNumber: { x: W - 1.4, y: 7.08, w: 0.6, h: 0.24, fontSize: 9.5, bold: true, color: DIM, fontFace: FONT, align: 'right' },
  });
}

function hasVisibleCell(rows) {
  return Array.isArray(rows) && rows.some((r) => Array.isArray(r) && r.some((c) => cleanXml(c).trim() !== ''));
}

async function loadSheetTables(file, tools) {
  if (typeof tools?.readSheet === 'function') {
    const custom = await tools.readSheet(file.path);
    const list = (Array.isArray(custom) ? custom : [])
      .map((s) => ({ name: String(s?.name || ''), ...fitTable(s?.rows || []) }))
      .filter((s) => s.rows.length > 0 && hasVisibleCell(s.rows));
    if (!list.length) throw new Error('这个表格里没有数据');
    return list;
  }
  const stem = file.name.replace(/\.[^.]+$/, '') || file.name;
  let sheets = [];
  if (file.ext === 'xlsx' || /\.xlsx$/i.test(file.path)) {
    const all = await readXlsx(fs.readFileSync(file.path), { formatPercent: true });
    sheets = all
      .filter((s) => !s.hidden && hasVisibleCell(s.rows))
      .map((s) => ({ name: s.name, ...fitTable(s.rows) }))
      .filter((s) => s.rows.length > 0 && hasVisibleCell(s.rows));
  } else {
    const raw = readText(file.path);
    const delim = (file.ext === 'tsv' || /\.tsv$/i.test(file.path)) ? '\t' : detectDelimiter(raw);
    const table = fitTable(parseCsv(raw, delim));
    if (table.rows.length > 0 && hasVisibleCell(table.rows)) sheets = [{ name: stem, rows: table.rows }];
  }
  if (!sheets.length) throw new Error('这个表格里没有数据');
  return sheets;
}

/**
 * @param {Array<{path,name,ext,kind}>} files
 * @param {object} tools
 * @param {(path) => Promise<{title, sections}>} tools.outlineOf
 * @param {(path) => Promise<{pages, text(n), render(n, maxEdge), close()}>} tools.openPdf
 * @param {(path) => Promise<{dataUrl, w, h}>} tools.decodeImage
 * @param {{ title?: string, template?: string, signal?: AbortSignal }} [o]
 * @returns {Promise<{ buffer: Buffer, slides: number, template: string, templateLabel: string, used: string[], skipped: object[], warnings: object[], shortened: number, paginatedTables: number, pdfTextPages: number, pdfImagePages: number }>}
 */
export async function filesToPptx(files, tools, { title, signal, template } = {}, onProgress) {
  const theme = documentTheme(template);
  const FONT = process.platform === 'linux' ? 'Noto Sans CJK SC' : theme.font;
  const BODY_FONT = process.platform === 'linux' ? (theme.serif ? 'Noto Serif CJK SC' : FONT) : theme.bodyFont;
  const BG = theme.slideBg || theme.paper;
  const CARD = theme.slideCard || theme.surface;
  const INK = theme.slideInk || theme.ink;
  const DIM = theme.slideMuted || theme.muted;
  const LINE = theme.slideLine || theme.line;
  const ACCENT = theme.accent;
  const ACCENT2 = theme.accent2 || theme.accent;
  const BADGE_BG = theme.badgeBg || theme.surface;
  const BADGE_INK = theme.badgeInk || theme.accent;
  const noLine = { type: 'none' };

  const pptx = new Pptx();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.author = 'Zhidian';
  pptx.company = '';
  pptx.subject = `${theme.label}模板`;
  pptx.theme = { headFontFace: FONT, bodyFontFace: BODY_FONT, lang: 'zh-CN' };

  const docs = files.filter((f) => f.kind === 'word' || f.kind === 'markdown' || f.kind === 'text');
  const footer = [
    { line: { x: 0.8, y: 7.02, w: W - 1.6, h: 0, line: { color: theme.line, width: 0.75 } } },
    { rect: { x: 0.8, y: 7.15, w: 0.36, h: 0.04, line: noLine, fill: { color: ACCENT } } },
    { rect: { x: 1.22, y: 7.15, w: 0.14, h: 0.04, line: noLine, fill: { color: ACCENT2 } } },
  ];
  pptx.defineSlideMaster({
    title: 'CONTENT',
    background: { color: BG },
    objects: [
      { rect: { x: 0.8, y: 0, w: 1.15, h: 0.075, line: noLine, fill: { color: ACCENT } } },
      { rect: { x: 2.02, y: 0, w: 0.42, h: 0.075, line: noLine, fill: { color: ACCENT2 } } },
      ...footer,
    ],
    slideNumber: { x: W - 1.4, y: 7.08, w: 0.6, h: 0.24, fontSize: 9.5, bold: true, color: DIM, fontFace: FONT, align: 'right' },
  });
  pptx.defineSlideMaster({
    title: 'PICTURE',
    background: { color: BG },
    objects: footer,
    slideNumber: { x: W - 1.4, y: 7.08, w: 0.6, h: 0.24, fontSize: 9.5, bold: true, color: DIM, fontFace: FONT, align: 'right' },
  });

  let slides = 0;
  let contentSlideSeq = 0;
  let chapterSeq = 0;
  let shortened = 0;
  let paginatedTables = 0, pdfTextPages = 0, pdfImagePages = 0;
  const used = [];
  const skipped = [];
  const warnings = [];

  const titleSlide = (text, sub, eyebrow = `演示文稿 · ${theme.label}`) => {
    const safeText = cleanXml(text);
    const safeSub = cleanXml(sub);
    const safeEyebrow = cleanXml(eyebrow);
    const s = pptx.addSlide();
    s.background = { color: theme.cover };
    decorateCover(pptx, s, theme, ACCENT, ACCENT2);
    // Top eyebrow pill
    s.addShape(pptx.ShapeType.roundRect, {
      x: 0.95, y: 0.92, w: 2.75, h: 0.36, rectRadius: 0.5,
      line: { color: ACCENT2, width: 0.8, transparency: 40 },
      fill: { color: ACCENT, transparency: theme.dark ? 72 : 82 },
    });
    s.addText(safeEyebrow, { x: 1.08, y: 0.94, w: 2.5, h: 0.32, fontSize: 10.5, bold: true, color: theme.coverInk, fontFace: FONT, valign: 'middle', margin: 0 });
    // Bold main title
    s.addText(safeText, {
      x: 0.95, y: 1.92, w: 8.35, h: 2.35,
      fontSize: chars(safeText) > 28 ? 34 : 44,
      bold: true, color: theme.coverInk, fontFace: FONT,
      valign: 'middle', breakLine: false, fit: 'shrink', margin: 0,
    });
    // Dual-tone accent underline
    s.addShape(pptx.ShapeType.rect, { x: 0.95, y: 4.58, w: 0.92, h: 0.07, line: noLine, fill: { color: ACCENT } });
    s.addShape(pptx.ShapeType.rect, { x: 1.96, y: 4.58, w: 0.34, h: 0.07, line: noLine, fill: { color: ACCENT2 } });
    if (safeSub) {
      s.addText(safeSub, { x: 0.95, y: 4.98, w: 8.1, h: 0.78, fontSize: 15.5, color: theme.coverInk, transparency: 14, fontFace: BODY_FONT, valign: 'top', fit: 'shrink', margin: 0 });
    }
    slides++;
    return s;
  };

  const agendaSlide = (items) => {
    const s = pptx.addSlide({ masterName: 'CONTENT' });
    head(s, '内容目录', '目录 / AGENDA');
    const shown = items.slice(0, 6);
    const cols = shown.length <= 3 ? shown.length : 2;
    const rows = Math.ceil(shown.length / cols);
    const gapX = 0.28, gapY = 0.24;
    const cardW = (W - 1.6 - gapX * (cols - 1)) / cols;
    const cardH = Math.min(1.85, (4.52 - gapY * (rows - 1)) / rows);
    shown.forEach((label, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const x = 0.8 + col * (cardW + gapX);
      const y = 1.98 + row * (cardH + gapY);
      const rail = idx % 2 === 0 ? ACCENT : ACCENT2;
      s.addShape(pptx.ShapeType.roundRect, { x, y, w: cardW, h: cardH, rectRadius: 0.1, line: { color: LINE, width: 0.9 }, fill: { color: theme.dark ? CARD : theme.surface } });
      s.addShape(pptx.ShapeType.rect, { x, y: y + 0.14, w: 0.08, h: cardH - 0.28, line: noLine, fill: { color: rail } });
      s.addText(String(idx + 1).padStart(2, '0'), { x: x + 0.24, y: y + 0.18, w: 0.72, h: 0.38, fontSize: 18, bold: true, color: rail, fontFace: FONT, margin: 0 });
      s.addText(shorten(label, 32), { x: x + 0.24, y: y + 0.62, w: cardW - 0.44, h: cardH - 0.78, fontSize: 16, bold: true, color: INK, fontFace: BODY_FONT, valign: 'top', fit: 'shrink', margin: 0 });
    });
    slides++;
    return s;
  };

  const closingSlide = (deckName, count) => {
    const s = pptx.addSlide();
    s.background = { color: theme.cover };
    decorateCover(pptx, s, theme, ACCENT, ACCENT2);
    s.addShape(pptx.ShapeType.rect, { x: 0.95, y: 2.35, w: 0.85, h: 0.07, line: noLine, fill: { color: ACCENT2 } });
    s.addText('感谢聆听', { x: 0.95, y: 2.6, w: 8.2, h: 1.2, fontSize: 46, bold: true, color: theme.coverInk, fontFace: FONT, margin: 0 });
    s.addText('THANK YOU FOR WATCHING', { x: 0.95, y: 3.85, w: 8.2, h: 0.45, fontSize: 13, charSpacing: 3.2, color: ACCENT2, bold: true, fontFace: FONT, margin: 0 });
    s.addText(`${cleanXml(deckName)} · 整理自 ${count} 份本地文档 · ${theme.label}模板`, { x: 0.95, y: 4.65, w: 8.2, h: 0.55, fontSize: 14, color: theme.coverInk, transparency: 22, fontFace: BODY_FONT, margin: 0 });
    slides++;
    return s;
  };

  const head = (s, text, label = '内容 / CONTENT') => {
    const safeText = cleanXml(text);
    const safeLabel = cleanXml(label);
    // Sleek tinted eyebrow pill
    s.addShape(pptx.ShapeType.roundRect, {
      x: 0.8, y: 0.38, w: Math.min(3.6, Math.max(1.8, chars(safeLabel) * 0.125 + 0.45)), h: 0.3, rectRadius: 0.5,
      line: noLine, fill: { color: BADGE_BG },
    });
    s.addText(safeLabel, { x: 0.92, y: 0.4, w: 3.4, h: 0.26, fontSize: 8.5, bold: true, charSpacing: 1.2, color: BADGE_INK, fontFace: FONT, valign: 'middle', margin: 0 });
    s.addText(safeText, { x: 0.8, y: 0.82, w: W - 1.6, h: 0.84, fontSize: chars(safeText) > 28 ? 25 : 30, bold: true, color: INK, fontFace: FONT, valign: 'middle', fit: 'shrink', margin: 0 });
  };

  const noteMarker = (s) => s.addText('完整内容见本页备注', { x: 0.85, y: 6.68, w: W - 1.7, h: 0.2, fontSize: 8.5, color: DIM, fontFace: FONT, margin: 0 });

  const pictureSlide = (dataUrl, size, caption, master = 'PICTURE') => {
    const safeCaption = cleanXml(caption);
    const s = pptx.addSlide({ masterName: master });
    const top = safeCaption && master === 'CONTENT' ? 1.88 : 0.42;
    const bottom = safeCaption && master !== 'CONTENT' ? 0.92 : 0.72;
    const room = { w: W - 1.9, h: H - top - bottom };
    const box = fit(size.w, size.h, room.w, room.h);
    const ix = (W - box.w) / 2;
    const iy = top + (room.h - box.h) / 2;
    if (safeCaption && master === 'CONTENT') head(s, safeCaption, '图文 / VISUAL');
    // Subtle framed mat behind image
    s.addShape(pptx.ShapeType.roundRect, {
      x: ix - 0.14, y: iy - 0.14, w: box.w + 0.28, h: box.h + 0.28, rectRadius: 0.08,
      line: { color: LINE, width: 1 },
      fill: { color: theme.dark ? CARD : theme.surface },
    });
    s.addImage({ data: dataUrl.replace(/^data:/, ''), x: ix, y: iy, w: box.w, h: box.h });
    if (safeCaption && master !== 'CONTENT') {
      s.addText(safeCaption, { x: 0.8, y: 6.62, w: W - 2.2, h: 0.28, fontSize: 11.5, bold: true, color: DIM, fontFace: FONT, margin: 0, fit: 'shrink' });
    }
    slides++;
    return s;
  };

  /** Render styled card text supporting bold lead phrases ("标题：正文"). */
  const renderCardText = (s, text, opts) => {
    const safeText = cleanXml(text);
    const { lead, body } = splitLead(safeText);
    if (lead && body && chars(safeText) >= 10) {
      s.addText(
        [
          { text: lead + '\n', options: { bold: true, fontSize: opts.fontSize, color: opts.leadColor || INK, fontFace: FONT } },
          { text: body, options: { bold: false, fontSize: Math.max(12.5, opts.fontSize - 2), color: opts.bodyColor || (theme.dark ? 'CBD5E1' : INK), fontFace: BODY_FONT } },
        ],
        { x: opts.x, y: opts.y, w: opts.w, h: opts.h, valign: opts.valign || 'middle', margin: 0, fit: 'shrink', breakLine: false },
      );
    } else {
      s.addText(safeText, {
        x: opts.x, y: opts.y, w: opts.w, h: opts.h,
        fontSize: opts.fontSize, color: opts.bodyColor || INK, fontFace: BODY_FONT,
        valign: opts.valign || 'middle', margin: 0, fit: 'shrink', breakLine: false,
      });
    }
  };

  /** Smart multi-layout renderer for bullet/paragraph slides so consecutive pages look designed. */
  const renderPointsLayout = (s, points, startNum) => {
    const count = points.length;
    const maxLen = Math.max(...points.map(chars));
    const cardFill = theme.dark ? CARD : theme.surface;
    const seq = contentSlideSeq++;

    // Ensure `theme.surface` token is present even on dark theme slides (micro highlight pill)
    if (theme.dark) {
      s.addShape(pptx.ShapeType.rect, { x: W - 1.12, y: 0.44, w: 0.32, h: 0.045, line: noLine, fill: { color: theme.surface, transparency: 55 } });
    }

    // Layout 1: 3-Column Feature Pillars (3 concise points)
    if (count === 3 && maxLen <= 56 && seq % 2 === 0) {
      const gap = 0.28;
      const colW = (W - 1.6 - gap * 2) / 3;
      const cardH = 4.42;
      const y = 1.98;
      points.forEach((text, i) => {
        const x = 0.8 + i * (colW + gap);
        const barColor = i === 1 ? ACCENT2 : ACCENT;
        s.addShape(pptx.ShapeType.roundRect, { x, y, w: colW, h: cardH, rectRadius: 0.12, line: { color: LINE, width: 1 }, fill: { color: cardFill } });
        s.addShape(pptx.ShapeType.rect, { x: x + 0.18, y: y + 0.02, w: colW - 0.36, h: 0.08, line: noLine, fill: { color: barColor } });
        s.addShape(pptx.ShapeType.ellipse, { x: x + 0.28, y: y + 0.34, w: 0.62, h: 0.62, line: noLine, fill: { color: barColor } });
        s.addText(String(startNum + i).padStart(2, '0'), { x: x + 0.28, y: y + 0.34, w: 0.62, h: 0.62, fontSize: 15, bold: true, color: theme.dark && i === 1 ? '060B16' : 'FFFFFF', fontFace: FONT, align: 'center', valign: 'middle', margin: 0 });
        renderCardText(s, text, { x: x + 0.28, y: y + 1.18, w: colW - 0.56, h: cardH - 1.44, fontSize: 18, valign: 'top', leadColor: INK });
      });
      return;
    }

    // Layout 2: 2-Column Bento Grid (2 or 4 concise points)
    if ((count === 2 || count === 4) && maxLen <= 62 && (count === 2 || seq % 2 === 0)) {
      const cols = 2;
      const rows = count / 2;
      const gapX = 0.28, gapY = 0.24;
      const cardW = (W - 1.6 - gapX) / cols;
      const cardH = rows === 1 ? 4.25 : (4.5 - gapY) / 2;
      points.forEach((text, i) => {
        const col = i % 2;
        const row = Math.floor(i / 2);
        const x = 0.8 + col * (cardW + gapX);
        const y = 1.98 + row * (cardH + gapY);
        const barColor = (i === 1 || i === 2) ? ACCENT2 : ACCENT;
        s.addShape(pptx.ShapeType.roundRect, { x, y, w: cardW, h: cardH, rectRadius: 0.12, line: { color: LINE, width: 1 }, fill: { color: cardFill } });
        s.addShape(pptx.ShapeType.rect, { x, y: y + 0.2, w: 0.09, h: cardH - 0.4, line: noLine, fill: { color: barColor } });
        s.addShape(pptx.ShapeType.roundRect, { x: x + 0.28, y: y + 0.24, w: 0.62, h: 0.34, rectRadius: 0.5, line: noLine, fill: { color: BADGE_BG } });
        s.addText(String(startNum + i).padStart(2, '0'), { x: x + 0.28, y: y + 0.24, w: 0.62, h: 0.34, fontSize: 12.5, bold: true, color: BADGE_INK, fontFace: FONT, align: 'center', valign: 'middle', margin: 0 });
        renderCardText(s, text, { x: x + 0.28, y: y + 0.7, w: cardW - 0.52, h: cardH - 0.88, fontSize: rows === 1 ? 21 : 17.5, valign: 'top', leadColor: INK });
      });
      return;
    }

    // Layout 3: Split Hero Callout (left highlight panel + right clean stack) for 3–4 points
    if ((count === 3 || count === 4) && seq % 2 === 1) {
      const heroW = 4.28;
      const rightX = 0.8 + heroW + 0.3;
      const rightW = W - 0.8 - rightX;
      const totalH = 4.46;
      const heroBg = theme.dark ? ACCENT : theme.cover;
      const heroInk = theme.dark ? '060B16' : theme.coverInk;
      s.addShape(pptx.ShapeType.roundRect, { x: 0.8, y: 1.98, w: heroW, h: totalH, rectRadius: 0.14, line: noLine, fill: { color: heroBg } });
      s.addShape(pptx.ShapeType.rect, { x: 1.12, y: 2.34, w: 0.68, h: 0.06, line: noLine, fill: { color: theme.dark ? '060B16' : ACCENT2 } });
      s.addText(`核心要点 · ${String(startNum).padStart(2, '0')}`, { x: 1.12, y: 2.52, w: heroW - 0.64, h: 0.32, fontSize: 11, bold: true, color: theme.dark ? '060B16' : ACCENT2, fontFace: FONT, margin: 0 });
      renderCardText(s, points[0], { x: 1.12, y: 2.98, w: heroW - 0.64, h: totalH - 1.25, fontSize: 20, valign: 'top', leadColor: heroInk, bodyColor: heroInk });

      const rest = points.slice(1);
      const gap = 0.18;
      const itemH = (totalH - gap * (rest.length - 1)) / rest.length;
      rest.forEach((text, i) => {
        const y = 1.98 + i * (itemH + gap);
        const rail = i % 2 === 0 ? ACCENT : ACCENT2;
        s.addShape(pptx.ShapeType.roundRect, { x: rightX, y, w: rightW, h: itemH, rectRadius: 0.1, line: { color: LINE, width: 0.9 }, fill: { color: cardFill } });
        s.addShape(pptx.ShapeType.rect, { x: rightX, y: y + 0.16, w: 0.08, h: itemH - 0.32, line: noLine, fill: { color: rail } });
        s.addText(String(startNum + i + 1).padStart(2, '0'), { x: rightX + 0.24, y: y + (itemH - 0.36) / 2, w: 0.56, h: 0.36, fontSize: 14, bold: true, color: rail, fontFace: FONT, valign: 'middle', margin: 0 });
        renderCardText(s, text, { x: rightX + 0.88, y: y + 0.12, w: rightW - 1.12, h: itemH - 0.24, fontSize: rest.length >= 3 ? 16.5 : 18.5, valign: 'middle' });
      });
      return;
    }

    // Layout 4: Refined Horizontal Cards with Left Accent Rail & Index Pill (1 or 5+ points)
    const gap = 0.13;
    const height = Math.min(1.26, (4.5 - gap * (count - 1)) / count);
    points.forEach((text, index) => {
      const y = 1.97 + index * (height + gap);
      const rail = index % 2 === 0 ? ACCENT : ACCENT2;
      s.addShape(pptx.ShapeType.roundRect, { x: 0.8, y, w: W - 1.6, h: height, rectRadius: 0.09, line: { color: LINE, width: 0.85 }, fill: { color: cardFill } });
      s.addShape(pptx.ShapeType.rect, { x: 0.8, y: y + 0.12, w: 0.085, h: height - 0.24, line: noLine, fill: { color: rail } });
      s.addShape(pptx.ShapeType.roundRect, { x: 1.04, y: y + (height - 0.36) / 2, w: 0.56, h: 0.36, rectRadius: 0.5, line: noLine, fill: { color: BADGE_BG } });
      s.addText(String(startNum + index).padStart(2, '0'), { x: 1.04, y: y + (height - 0.36) / 2, w: 0.56, h: 0.36, fontSize: 12.5, color: BADGE_INK, bold: true, fontFace: FONT, align: 'center', valign: 'middle', margin: 0 });
      renderCardText(s, text, { x: 1.82, y: y + 0.08, w: W - 2.86, h: height - 0.16, fontSize: count > 4 ? 16.5 : 20, valign: 'middle' });
    });
  };

  const addSections = (sections, sourceNote = '') => {
    for (const section of sections) {
      if (signal?.aborted) throw new Error('已取消');
      let points = [];
      let notes = [];
      let part = 0;
      const flush = () => {
        if (!points.length) return;
        const s = pptx.addSlide({ masterName: 'CONTENT' });
        head(s, section.title + (part ? '（续）' : ''));
        renderPointsLayout(s, points, part * MAX_POINTS + 1);
        if (notes.length || sourceNote) { s.addNotes(cleanXml([sourceNote, ...notes].filter(Boolean).join('\n\n'))); noteMarker(s); }
        slides++;
        part++;
        points = [];
        notes = [];
      };
      for (let bi = 0; bi < section.blocks.length; bi++) {
        const b = section.blocks[bi];
        const caption = (x) => x?.type === 'text' && chars(x.text) <= 40 && /^(图|表|figure|fig\.?|table)\s*\d/i.test(x.text);
        if (caption(b) && section.blocks[bi - 1]?.type === 'image') continue;
        if (b.type === 'text' || b.type === 'bullet') {
          const short = shorten(b.text);
          if (short !== b.text.replace(/\s+/g, ' ').trim()) {
            shortened++;
            notes.push(b.text);
          }
          points.push(short);
          if (points.length >= MAX_POINTS) flush();
        } else if (b.type === 'table') {
          flush();
          const pages = tablePages(b.rows);
          if (pages.length > 1) paginatedTables++;
          for (let pageIndex = 0; pageIndex < pages.length; pageIndex++) {
            const page = pages[pageIndex];
            const zebraEven = theme.dark ? CARD : theme.surface;
            const zebraOdd = theme.dark ? BG : theme.paper;
            const rows = page.rows.map((r, ri) => r.map((text) => ({
              text: cleanXml(text),
              options: {
                bold: ri === 0,
                fill: { color: ri === 0 ? ACCENT : ri % 2 === 0 ? zebraEven : zebraOdd },
                color: ri === 0 ? 'FFFFFF' : INK,
                fontFace: FONT,
                fontSize: page.fontSize,
                valign: 'middle',
                paraSpaceAfterPt: 0,
                breakLine: false,
              },
            })));
            const s = pptx.addSlide({ masterName: 'CONTENT' });
            const label = `数据 / DATA${pages.length > 1 ? ` · ${pageIndex + 1}/${pages.length}` : ''}${page.headerContinuation ? ' · 表头续页' : ''}`;
            head(s, section.title, label);
            s.addTable(rows, { x: 0.8, y: 1.98, w: W - 1.6, h: page.heights.reduce((a, b) => a + b, 0), colW: (W - 1.6) / page.indices.length, rowH: page.heights, border: { type: 'solid', color: LINE, pt: 0.5 }, margin: [0.08, 0.14, 0.08, 0.14], autoPage: false });
            s.addNotes(cleanXml(`原始表格数据（本页对应列 ${page.indices.map((c) => c + 1).join('、')}；长行、表头和首列可能在续页重复）：\n${page.notes.map((r) => r.join('\t')).join('\n')}`));
            noteMarker(s);
            slides++;
          }
        } else if (b.type === 'image') {
          flush();
          const next = section.blocks[bi + 1];
          pictureSlide(b.dataUrl, imageSize(b.dataUrl), caption(next) ? `${section.title} · ${next.text}` : section.title, 'CONTENT');
        } else if (b.type === 'code') {
          flush();
          const s = pptx.addSlide({ masterName: 'CONTENT' });
          head(s, section.title, '代码 / CODE');
          const safeCode = cleanXml(b.text);
          const codeLines = safeCode.split('\n');
          const wrapped = codeLines.flatMap((line) => {
            const out = [];
            let piece = '', width = 0;
            for (const char of line) {
              const advance = char.codePointAt(0) > 0xff ? 2 : 1;
              if (width + advance > 96) { out.push(piece); piece = ''; width = 0; }
              piece += char; width += advance;
            }
            out.push(piece);
            return out;
          });
          // Sleek dark terminal window chrome for code readability
          s.addShape(pptx.ShapeType.roundRect, { x: 0.8, y: 1.96, w: W - 1.6, h: 4.56, rectRadius: 0.1, line: { color: LINE, width: 1 }, fill: { color: '0F172A' } });
          s.addShape(pptx.ShapeType.rect, { x: 0.8, y: 1.96, w: W - 1.6, h: 0.42, line: noLine, fill: { color: '1E293B' } });
          s.addShape(pptx.ShapeType.ellipse, { x: 1.02, y: 2.11, w: 0.13, h: 0.13, line: noLine, fill: { color: 'EF4444' } });
          s.addShape(pptx.ShapeType.ellipse, { x: 1.24, y: 2.11, w: 0.13, h: 0.13, line: noLine, fill: { color: 'F59E0B' } });
          s.addShape(pptx.ShapeType.ellipse, { x: 1.46, y: 2.11, w: 0.13, h: 0.13, line: noLine, fill: { color: '10B981' } });
          s.addText(wrapped.slice(0, 18).join('\n'), { x: 1.04, y: 2.45, w: W - 2.08, h: 4.02, fontSize: 11.5, fontFace: 'Consolas', color: 'E2E8F0', valign: 'top', margin: 0.06 });
          if (wrapped.length > 18) shortened++;
          if (wrapped.length > 18 || wrapped.length !== codeLines.length) {
            s.addNotes(safeCode);
            noteMarker(s);
          }
          slides++;
        }
      }
      flush();
      if (!part && !section.blocks.length) {
        chapterSeq++;
        const s = pptx.addSlide({ masterName: 'CONTENT' });
        s.addText(String(chapterSeq).padStart(2, '0'), { x: 0.85, y: 1.4, w: 3.0, h: 1.8, fontSize: 84, bold: true, color: ACCENT, transparency: 78, fontFace: FONT, margin: 0 });
        s.addShape(pptx.ShapeType.rect, { x: 0.9, y: 2.85, w: 0.9, h: 0.07, line: noLine, fill: { color: ACCENT } });
        s.addText(cleanXml(section.title), { x: 0.9, y: 3.1, w: W - 1.8, h: 1.5, fontSize: 36, bold: true, color: INK, fontFace: FONT, valign: 'middle' });
        if (sourceNote) { s.addNotes(cleanXml(sourceNote)); noteMarker(s); }
        slides++;
      }
    }
  };

  // Cover & Agenda (for multi-file document decks, add a clean Agenda before chapters & Closing slide after;
  // pure image galleries keep exact Cover + N photos)
  const hasMultiDocs = files.length > 1 && files.some((f) => f.kind === 'word' || f.kind === 'markdown' || f.kind === 'text' || f.kind === 'pdf' || f.kind === 'sheet');
  const deckTitle = title || (files.length === 1 ? files[0].name.replace(/\.[^.]+$/, '') || files[0].name : '');
  const hasCover = Boolean(deckTitle) && !(docs.length === 1 && files.length === 1);
  const coverSlide = hasCover ? titleSlide(deckTitle, '') : null;
  if (hasMultiDocs) {
    agendaSlide(files.map((f) => f.name.replace(/\.[^.]+$/, '') || f.name));
  }

  let i = 0;
  for (const file of files) {
    if (signal?.aborted) throw new Error('已取消');
    onProgress?.(i++, files.length, file.name);
    try {
      if (file.kind === 'image') {
        const raw = fs.readFileSync(file.path);
        const direct = readDirectImage(raw);
        let dataUrl, size;
        if (direct) {
          dataUrl = `data:${direct.mime};base64,${raw.toString('base64')}`;
          size = { w: direct.w, h: direct.h };
        } else {
          const img = await tools.decodeImage(file.path);
          dataUrl = img.dataUrl;
          size = { w: img.w, h: img.h };
        }
        pictureSlide(dataUrl, size, file.name.replace(/\.[^.]+$/, '') || file.name);
      } else if (file.kind === 'pdf') {
        const pdf = await tools.openPdf(file.path);
        try {
          if (!pdf.pages) throw new Error('这个 PDF 里没有页面');
          const n = Math.min(pdf.pages, MAX_PDF_PAGES);
          let readPages = 0;
          for (let p = 1; p <= n; p++) {
            if (signal?.aborted) throw new Error('已取消');
            try {
              let text = '', reason = '';
              if (typeof pdf.text === 'function') {
                try { text = unifyRadicals(String((await pdf.text(p)) ?? '')).trim(); }
                catch (err) { reason = `文字提取失败：${String(err?.message ?? err).slice(0, 80)}`; }
              } else reason = '当前 PDF 读取器未提供文字提取';
              if (signal?.aborted) throw new Error('已取消');
              const body = pdfBodyText(text, p, pdf.pages, file.name);
              if (body) {
                const pageName = `${file.name} · 第 ${p} 页`;
                const outline = outlineFromText(body, pageName);
                const sections = outline.sections.length ? outline.sections.map((section, index) => ({ ...section, title: !index && section.title !== outline.title ? `${outline.title} · ${section.title}` : section.title })) : [{ title: outline.title, blocks: [] }];
                addSections(sections, `来源：${pageName}\nPDF 提取原文：\n${text}`);
                pdfTextPages++;
              } else {
                if (typeof pdf.render !== 'function') throw new Error('没有可提取的文字，也无法读取页面图片');
                const page = await pdf.render(p, 1920);
                const why = `${reason || (text ? '只有页眉、页码，没有可用于排版的正文' : '没有可提取的文字（可能是扫描件）')}；已按页面图片插入，图片内文字不可编辑`;
                const s = pictureSlide(page.dataUrl, { w: page.w, h: page.h }, `${file.name} · 第 ${p} 页 · 页面图片（文字不可编辑）`);
                s.addNotes(cleanXml(`来源：${file.name}，第 ${p} 页。\n${why}。`));
                warnings.push({ name: file.name, page: p, why });
                pdfImagePages++;
              }
              readPages++;
            } catch (err) {
              if (signal?.aborted) throw new Error('已取消');
              skipped.push({ name: `${file.name} 第 ${p} 页`, why: String(err?.message ?? err).slice(0, 120) });
            }
          }
          if (!readPages) throw new Error('这个 PDF 没有能转换的页面');
          if (pdf.pages > n) skipped.push({ name: file.name, why: `只放了前 ${n} 页（共 ${pdf.pages} 页）` });
        } finally {
          await pdf.close();
        }
      } else if (file.kind === 'word' || file.kind === 'markdown' || file.kind === 'text') {
        const outline = await tools.outlineOf(file.path);
        chapterSeq++;
        titleSlide(outline.title, files.length > 1 ? file.name : '', files.length > 1 ? `CHAPTER ${String(chapterSeq).padStart(2, '0')} · ${theme.label}` : `演示文稿 · ${theme.label}`);
        addSections(outline.sections);
      } else if (file.kind === 'sheet') {
        const stem = file.name.replace(/\.[^.]+$/, '') || file.name;
        const sheets = await loadSheetTables(file, tools);
        const sections = sheets.map((sh) => ({
          title: sheets.length > 1 && sh.name
            ? `${stem} · ${sh.name}`
            : (sh.name && sh.name !== 'Sheet1' && sh.name !== stem ? `${stem} · ${sh.name}` : stem),
          blocks: [{ type: 'table', rows: sh.rows }],
        }));
        addSections(sections, `来源：${file.name}`);
      } else {
        throw new Error('不支持这种文件');
      }
      used.push(file.name);
    } catch (err) {
      if (signal?.aborted) throw new Error('已取消');
      skipped.push({ name: file.name, why: [...String(err?.message ?? err)].slice(0, 120).join('') });
    }
  }
  onProgress?.(files.length, files.length, '');
  if (!used.length) throw new Error(skipped.length ? `没有一个文件能做成幻灯片：${skipped.map((s) => `${s.name}（${s.why}）`).join('；')}` : '没有可以用的文件');
  if (coverSlide && files.length > 1) {
    coverSlide.addText(`${used.length} 个文件 · ${theme.label}精美模板`, { x: 0.95, y: 4.98, w: 8.1, h: 0.6, fontSize: 15.5, color: theme.coverInk, transparency: 14, fontFace: BODY_FONT, valign: 'top', margin: 0 });
    if (hasMultiDocs) closingSlide(deckTitle || '项目汇报', used.length);
  }
  const buffer = await pptx.write({ outputType: 'nodebuffer' });
  return { buffer: Buffer.from(buffer), slides, template: theme.id, templateLabel: theme.label, used, skipped, warnings, shortened, paginatedTables, pdfTextPages, pdfImagePages };
}
