// Pure-Node OOXML .pptx verifier & inspector (JSZip + @xmldom/xmldom).
// Strictly Electron-free. Parses presentation slide order, inherited layout/master backgrounds,
// shape geometry & typography, native tables, native OOXML charts (bar/line/pie/doughnut with
// both multiLvlStrCache and strCache/numCache), embedded media dataUrls, and body-only speaker notes.
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { DOMParser } from '@xmldom/xmldom';
import { sniff } from './tools-image.js';

const EMU_PER_INCH = 914400;
const EMU_PER_PT = 12700;
const DEFAULT_SLIDE_CX = 12192000; // 13.333 in (16:9 LAYOUT_WIDE)
const DEFAULT_SLIDE_CY = 6858000;  // 7.5 in
const MAX_MEDIA_BYTES = 50 * 1024 * 1024;

const EXT_MIME = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.jfif': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
});

const SNIFF_MIME = Object.freeze({
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  avif: 'image/avif',
});

function parseXml(xmlText) {
  if (!xmlText || typeof xmlText !== 'string') return null;
  try {
    return new DOMParser({ onError: () => {} }).parseFromString(xmlText, 'text/xml');
  } catch {
    return null;
  }
}

function localOf(node) {
  if (!node || node.nodeType !== 1) return '';
  if (node.localName) return String(node.localName);
  const tag = String(node.tagName || '');
  const idx = tag.indexOf(':');
  return idx >= 0 ? tag.slice(idx + 1) : tag;
}

function childElements(parent, localName = null) {
  if (!parent || !parent.childNodes) return [];
  const out = [];
  for (let i = 0; i < parent.childNodes.length; i++) {
    const n = parent.childNodes[i];
    if (n && n.nodeType === 1 && (!localName || localOf(n) === localName)) {
      out.push(n);
    }
  }
  return out;
}

function firstChild(parent, localName) {
  if (!parent || !parent.childNodes) return null;
  for (let i = 0; i < parent.childNodes.length; i++) {
    const n = parent.childNodes[i];
    if (n && n.nodeType === 1 && localOf(n) === localName) return n;
  }
  return null;
}

function allByLocal(root, localName) {
  if (!root) return [];
  const out = [];
  const stack = [root];
  while (stack.length) {
    const cur = stack.pop();
    if (!cur || !cur.childNodes) continue;
    for (let i = cur.childNodes.length - 1; i >= 0; i--) {
      const n = cur.childNodes[i];
      if (!n || n.nodeType !== 1) continue;
      if (localOf(n) === localName) out.push(n);
      stack.push(n);
    }
  }
  return out;
}

function firstDescendant(root, localName) {
  if (!root) return null;
  const queue = childElements(root);
  while (queue.length) {
    const cur = queue.shift();
    if (localOf(cur) === localName) return cur;
    for (const ch of childElements(cur)) queue.push(ch);
  }
  return null;
}

const REL_NS_SET = new Set([
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  'http://purl.oclc.org/ooxml/officeDocument/relationships',
]);

function attrByLocal(el, localName) {
  if (!el || !el.attributes) return '';
  for (let i = 0; i < el.attributes.length; i++) {
    const a = el.attributes[i];
    const name = a.localName || (a.name.includes(':') ? a.name.split(':').pop() : a.name);
    if (name === localName) return String(a.value ?? '');
  }
  return '';
}

function attrRel(el, localName, allowUnprefixedFallback = false) {
  if (!el || !el.attributes) return '';
  // 1. Strict OOXML relationships namespace match (Transitional + ISO/IEC 29500 Strict)
  for (let i = 0; i < el.attributes.length; i++) {
    const a = el.attributes[i];
    const name = a.localName || (a.name.includes(':') ? a.name.split(':').pop() : a.name);
    if (REL_NS_SET.has(a.namespaceURI) && name === localName) {
      return String(a.value ?? '');
    }
  }
  // 2. Explicit r:<localName> prefix match
  for (let i = 0; i < el.attributes.length; i++) {
    const a = el.attributes[i];
    if (a.name === `r:${localName}`) return String(a.value ?? '');
  }
  // 3. Any other prefixed <prefix>:<localName> match (avoids matching unprefixed id="256")
  for (let i = 0; i < el.attributes.length; i++) {
    const a = el.attributes[i];
    if (a.name.includes(':') && a.name.split(':').pop() === localName) {
      return String(a.value ?? '');
    }
  }
  return allowUnprefixedFallback ? attrByLocal(el, localName) : '';
}

function normalizeZipPath(p) {
  return String(p ?? '').replace(/\\/g, '/').replace(/^\/+/, '');
}

/**
 * Resolve an OOXML relationship Target relative to the source part.
 * Handles BOTH leading-slash targets (e.g. "/ppt/charts/chart1.xml") AND relative targets ("../media/image-2-1.png").
 */
function resolvePart(fromPart, target) {
  const raw = String(target ?? '').trim().replace(/\\/g, '/');
  if (!raw || /^[a-z]+:\/\//i.test(raw)) return '';
  if (raw.startsWith('/')) return normalizeZipPath(raw);
  const fromNorm = normalizeZipPath(fromPart);
  const dir = fromNorm.includes('/') ? fromNorm.slice(0, fromNorm.lastIndexOf('/')) : '';
  const parts = (dir ? dir.split('/') : []).concat(raw.split('/'));
  const stack = [];
  for (const seg of parts) {
    if (!seg || seg === '.') continue;
    if (seg === '..') stack.pop();
    else stack.push(seg);
  }
  return stack.join('/');
}

function relsPartFor(partPath) {
  const norm = normalizeZipPath(partPath);
  const slash = norm.lastIndexOf('/');
  if (slash < 0) return `_rels/${norm}.rels`;
  return `${norm.slice(0, slash)}/_rels/${norm.slice(slash + 1)}.rels`;
}

function clampPct(v) {
  if (!Number.isFinite(v)) return 0;
  return Math.round(v * 100) / 100;
}

function emuToBounds(emu, slideSize) {
  const cx = slideSize.cx || DEFAULT_SLIDE_CX;
  const cy = slideSize.cy || DEFAULT_SLIDE_CY;
  return {
    xPct: clampPct((emu.x / cx) * 100),
    yPct: clampPct((emu.y / cy) * 100),
    wPct: clampPct((emu.cx / cx) * 100),
    hPct: clampPct((emu.cy / cy) * 100),
  };
}

function extractColorAndAlpha(fillContainer) {
  if (!fillContainer) return { color: null, alpha: 1 };
  if (firstChild(fillContainer, 'noFill')) return { color: null, alpha: 0 };
  const solid = firstChild(fillContainer, 'solidFill');
  if (!solid) return { color: null, alpha: 1 };
  const srgb = firstChild(solid, 'srgbClr');
  if (!srgb) return { color: null, alpha: 1 };
  const rawHex = String(srgb.getAttribute('val') || '').replace(/^#/, '').trim().toUpperCase();
  const color = /^[0-9A-F]{6}$/.test(rawHex) ? rawHex : null;
  let alpha = 1;
  const alphaEl = firstChild(srgb, 'alpha');
  if (alphaEl) {
    const v = Number(alphaEl.getAttribute('val'));
    if (Number.isFinite(v)) alpha = Math.max(0, Math.min(1, Math.round((v / 100000) * 1000) / 1000));
  }
  return { color, alpha };
}

function extractBgColor(doc) {
  if (!doc) return null;
  const bg = firstDescendant(doc.documentElement, 'bg');
  if (!bg) return null;
  const bgPr = firstChild(bg, 'bgPr');
  if (!bgPr) return null;
  return extractColorAndAlpha(bgPr).color;
}

function extractXfrm(node) {
  // Works for BOTH <p:spPr><a:xfrm> (sp/pic) AND <p:graphicFrame><p:xfrm> (table/chart)!
  const spPr = firstChild(node, 'spPr');
  const xfrm = (spPr ? firstChild(spPr, 'xfrm') : null) || firstChild(node, 'xfrm');
  if (!xfrm) return { x: 0, y: 0, cx: 0, cy: 0 };
  const off = firstChild(xfrm, 'off');
  const ext = firstChild(xfrm, 'ext');
  return {
    x: Number(off?.getAttribute('x')) || 0,
    y: Number(off?.getAttribute('y')) || 0,
    cx: Number(ext?.getAttribute('cx')) || 0,
    cy: Number(ext?.getAttribute('cy')) || 0,
  };
}

function parseRunProps(rPr) {
  if (!rPr) {
    return { fontSizePt: null, bold: false, italic: false, color: null, alpha: 1, fontFace: null };
  }
  const sz = Number(rPr.getAttribute('sz'));
  const fontSizePt = Number.isFinite(sz) && sz > 0 ? Math.round((sz / 100) * 100) / 100 : null;
  const bAttr = String(rPr.getAttribute('b') || '').toLowerCase();
  const iAttr = String(rPr.getAttribute('i') || '').toLowerCase();
  const { color, alpha } = extractColorAndAlpha(rPr);
  const latin = firstChild(rPr, 'latin');
  const ea = firstChild(rPr, 'ea');
  const fontFace = (latin?.getAttribute('typeface') || ea?.getAttribute('typeface') || '') || null;
  return {
    fontSizePt,
    bold: bAttr === '1' || bAttr === 'true',
    italic: iAttr === '1' || iAttr === 'true',
    color,
    alpha,
    fontFace,
  };
}

function parseParagraphs(txBody) {
  if (!txBody) return { paragraphs: [], text: '', valign: 't', colors: [] };
  const bodyPr = firstChild(txBody, 'bodyPr');
  const valign = String(bodyPr?.getAttribute('anchor') || 't');
  const paragraphs = [];
  const colors = [];

  for (const pEl of childElements(txBody, 'p')) {
    const pPr = firstChild(pEl, 'pPr');
    const align = String(pPr?.getAttribute('algn') || 'l');
    const runs = [];
    let paraText = '';

    for (const ch of childElements(pEl)) {
      const ln = localOf(ch);
      if (ln === 'r' || ln === 'fld') {
        const rPr = firstChild(ch, 'rPr');
        const props = parseRunProps(rPr);
        const tNodes = childElements(ch, 't');
        const text = tNodes.map((t) => t.textContent ?? '').join('');
        if (props.color) colors.push(props.color);
        runs.push({ text, ...props });
        paraText += text;
      } else if (ln === 'br') {
        runs.push({ text: '\n', fontSizePt: null, bold: false, italic: false, color: null, alpha: 1, fontFace: null });
        paraText += '\n';
      }
    }

    paragraphs.push({ align, text: paraText, runs });
  }

  const joined = paragraphs.map((p) => p.text).join('\n').replace(/\n+$/, '');
  return { paragraphs, text: joined, valign, colors };
}

function parseShapeNode(sp, slideSize) {
  const nvSpPr = firstChild(sp, 'nvSpPr');
  const cNvPr = nvSpPr ? firstChild(nvSpPr, 'cNvPr') : null;
  const nvPr = nvSpPr ? firstChild(nvSpPr, 'nvPr') : null;
  const ph = nvPr ? firstChild(nvPr, 'ph') : null;
  const phType = String(ph?.getAttribute('type') || '');
  const name = String(cNvPr?.getAttribute('name') || '');

  const spPr = firstChild(sp, 'spPr');
  const prstGeom = spPr ? firstChild(spPr, 'prstGeom') : null;
  const prst = String(prstGeom?.getAttribute('prst') || '');
  const emu = extractXfrm(sp);
  const bounds = emuToBounds(emu, slideSize);

  const { color: fill, alpha: fillAlpha } = extractColorAndAlpha(spPr);
  const ln = spPr ? firstChild(spPr, 'ln') : null;
  const { color: stroke, alpha: strokeAlpha } = extractColorAndAlpha(ln);
  const lnW = Number(ln?.getAttribute('w'));
  const strokePt = Number.isFinite(lnW) && lnW > 0 ? Math.round((lnW / EMU_PER_PT) * 100) / 100 : 0;

  const txBody = firstChild(sp, 'txBody');
  const parsedText = parseParagraphs(txBody);
  const hasSldNumFld = allByLocal(sp, 'fld').some((f) => String(f.getAttribute('type') || '').toLowerCase() === 'slidenum');
  const isSlideNumber = phType === 'sldNum' || hasSldNumFld;

  const colors = [];
  if (fill) colors.push(fill);
  if (stroke) colors.push(stroke);
  colors.push(...parsedText.colors);

  return {
    shape: {
      name,
      prst,
      isSlideNumber,
      emu,
      bounds,
      fill,
      fillAlpha,
      stroke,
      strokePt,
      strokeAlpha,
      valign: parsedText.valign,
      text: parsedText.text,
      paragraphs: parsedText.paragraphs,
    },
    colors,
  };
}

function parseTableNode(graphicFrame, tblNode, slideSize) {
  const emu = extractXfrm(graphicFrame);
  const bounds = emuToBounds(emu, slideSize);
  const tblGrid = firstChild(tblNode, 'tblGrid');
  const gridCols = tblGrid ? childElements(tblGrid, 'gridCol').map((g) => Number(g.getAttribute('w')) || 0) : [];
  const totalColW = gridCols.reduce((a, b) => a + b, 0) || 1;
  const colWidthsPct = gridCols.map((w) => clampPct((w / totalColW) * 100));

  const rows = [];
  const plainRows = [];
  const colors = [];

  for (const tr of childElements(tblNode, 'tr')) {
    const styledRow = [];
    const plainRow = [];
    for (const tc of childElements(tr, 'tc')) {
      const tcPr = firstChild(tc, 'tcPr');
      const { color: fill } = extractColorAndAlpha(tcPr);
      if (fill) colors.push(fill);
      const txBody = firstChild(tc, 'txBody');
      const parsed = parseParagraphs(txBody);
      colors.push(...parsed.colors);
      const firstRun = parsed.paragraphs.flatMap((p) => p.runs).find((r) => r.text.length > 0) || null;
      const cellText = parsed.text.trim();
      styledRow.push({
        text: cellText,
        fill,
        color: firstRun?.color || null,
        bold: Boolean(firstRun?.bold),
        fontSizePt: firstRun?.fontSizePt ?? null,
      });
      plainRow.push(cellText);
    }
    rows.push(styledRow);
    plainRows.push(plainRow);
  }

  return {
    table: { bounds, colWidthsPct, rows },
    plainRows,
    colors,
  };
}

function readSortedPts(container) {
  if (!container) return [];
  const pts = childElements(container, 'pt');
  if (!pts.length) return [];
  return pts
    .map((pt, i) => ({
      idx: Number.isFinite(Number(pt.getAttribute('idx'))) ? Number(pt.getAttribute('idx')) : i,
      val: firstChild(pt, 'v')?.textContent ?? '',
    }))
    .sort((a, b) => a.idx - b.idx)
    .map((item) => item.val);
}

/**
 * Parse OOXML chart category/value cache supporting BOTH:
 * - <c:multiLvlStrRef><c:multiLvlStrCache><c:lvl><c:pt idx="N"><c:v> (bar/line in pptxgenjs 4.0.1)
 * - <c:strRef><c:strCache> / <c:numRef><c:numCache> / <c:strLit> / <c:numLit> (pie/doughnut & values)
 */
function readChartCacheValues(node) {
  if (!node) return [];
  // 1. multiLvlStrCache (bar/line categories in pptxgenjs 4.0.1)
  const multi = firstDescendant(node, 'multiLvlStrCache');
  if (multi) {
    const lvls = childElements(multi, 'lvl');
    if (lvls.length === 1) return readSortedPts(lvls[0]);
    if (lvls.length > 1) {
      const levelArrays = lvls.map((lvl) => readSortedPts(lvl)).filter((a) => a.length > 0);
      if (levelArrays.length === 1) return levelArrays[0];
      const maxLen = Math.max(0, ...levelArrays.map((a) => a.length));
      const out = [];
      for (let i = 0; i < maxLen; i++) {
        out.push(levelArrays.map((a) => a[i] || '').filter(Boolean).join(' '));
      }
      return out;
    }
  }
  // 2. Standard strCache / numCache / strLit / numLit
  for (const tag of ['strCache', 'numCache', 'strLit', 'numLit']) {
    const cache = firstDescendant(node, tag);
    if (cache) {
      const vals = readSortedPts(cache);
      if (vals.length) return vals;
    }
  }
  return [];
}

function parseChartXml(chartDoc, partPath) {
  if (!chartDoc) return null;
  const chartEl = firstDescendant(chartDoc.documentElement, 'chart');
  const plotArea = chartEl ? firstChild(chartEl, 'plotArea') : firstDescendant(chartDoc.documentElement, 'plotArea');
  if (!plotArea) return null;

  // Title if present
  let title = '';
  const titleEl = chartEl ? firstChild(chartEl, 'title') : null;
  if (titleEl) {
    title = allByLocal(titleEl, 't').map((t) => t.textContent ?? '').join('').trim();
  }

  let type = 'unknown';
  let chartNode = null;
  for (const ch of childElements(plotArea)) {
    const ln = localOf(ch);
    if (ln === 'barChart' || ln === 'bar3DChart') { type = 'bar'; chartNode = ch; break; }
    if (ln === 'lineChart' || ln === 'line3DChart') { type = 'line'; chartNode = ch; break; }
    if (ln === 'pieChart' || ln === 'pie3DChart' || ln === 'ofPieChart') { type = 'pie'; chartNode = ch; break; }
    if (ln === 'doughnutChart') { type = 'doughnut'; chartNode = ch; break; }
    if (ln === 'areaChart' || ln === 'area3DChart') { type = 'area'; chartNode = ch; break; }
  }
  if (!chartNode) return null;

  const barDirNode = firstChild(chartNode, 'barDir');
  const barDir = type === 'bar' ? String(barDirNode?.getAttribute('val') || 'col') : null;
  const holeSizeNode = firstChild(chartNode, 'holeSize');
  const holeSize = type === 'doughnut' ? (Number(holeSizeNode?.getAttribute('val')) || 50) : null;

  const serNodes = childElements(chartNode, 'ser');
  let categories = [];
  const series = [];
  const colors = [];

  serNodes.forEach((ser, idx) => {
    // Series name
    const tx = firstChild(ser, 'tx');
    let name = '';
    if (tx) {
      const cached = readChartCacheValues(tx);
      name = cached[0] || firstChild(tx, 'v')?.textContent || '';
    }
    name = String(name).trim() || `系列 ${idx + 1}`;

    // Categories (take from first series that provides them)
    if (!categories.length) {
      const cat = firstChild(ser, 'cat');
      const parsedCats = readChartCacheValues(cat);
      if (parsedCats.length) categories = parsedCats.map((c) => String(c));
    }

    // Values
    const valNode = firstChild(ser, 'val');
    const rawVals = readChartCacheValues(valNode);
    const values = rawVals.map((v) => {
      const n = Number(v);
      return Number.isFinite(n) ? n : 0;
    });

    // Series color (solidFill for bar, ln/solidFill for line)
    const spPr = firstChild(ser, 'spPr');
    let color = extractColorAndAlpha(spPr).color;
    if (!color && spPr) {
      const ln = firstChild(spPr, 'ln');
      color = extractColorAndAlpha(ln).color;
    }
    if (color) colors.push(color);

    // Slice colors (<c:dPt>) for pie / doughnut / single-series custom points
    const dPts = childElements(ser, 'dPt')
      .map((dp, i) => {
        const idxEl = firstChild(dp, 'idx');
        const dpIdx = Number.isFinite(Number(idxEl?.getAttribute('val'))) ? Number(idxEl.getAttribute('val')) : i;
        const dpSpPr = firstChild(dp, 'spPr');
        const dpColor = extractColorAndAlpha(dpSpPr).color;
        return { idx: dpIdx, color: dpColor };
      })
      .filter((x) => x.color)
      .sort((a, b) => a.idx - b.idx);
    const sliceColors = dPts.map((x) => x.color);
    colors.push(...sliceColors);

    series.push({ name, values, color, sliceColors });
  });

  if (!categories.length && series.length) {
    const maxLen = Math.max(0, ...series.map((s) => s.values.length));
    categories = Array.from({ length: maxLen }, (_, i) => String(i + 1));
  }

  return {
    part: partPath,
    type,
    barDir,
    holeSize,
    title,
    categories,
    series,
    colors,
  };
}

function parseNotesBody(notesDoc) {
  if (!notesDoc) return '';
  const shapes = allByLocal(notesDoc.documentElement, 'sp');
  let bodyShape = null;
  let fallbackShape = null;

  for (const sp of shapes) {
    const nvSpPr = firstChild(sp, 'nvSpPr');
    const nvPr = nvSpPr ? firstChild(nvSpPr, 'nvPr') : null;
    const ph = nvPr ? firstChild(nvPr, 'ph') : null;
    const phType = String(ph?.getAttribute('type') || '');
    if (phType === 'body') {
      bodyShape = sp;
      break;
    }
    if (phType !== 'sldNum' && phType !== 'sldImg') {
      const txBody = firstChild(sp, 'txBody');
      const hasSldNumFld = allByLocal(sp, 'fld').some((f) => String(f.getAttribute('type') || '').toLowerCase() === 'slidenum');
      if (txBody && !hasSldNumFld && !fallbackShape) fallbackShape = sp;
    }
  }

  const target = bodyShape || fallbackShape;
  if (!target) return '';
  const txBody = firstChild(target, 'txBody');
  return parseParagraphs(txBody).text.trim();
}

function numericSuffix(partPath) {
  const m = /(\d+)\.xml$/i.exec(partPath);
  return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER;
}

/**
 * Inspect a .pptx Buffer, Uint8Array, ArrayBuffer, or file path purely in Node.
 * Returns Contract B inspection structure plus geometry/bounds/tables/images for M6 #winPpt.
 */
export async function inspectPptx(bufferOrPath) {
  const buf = typeof bufferOrPath === 'string'
    ? fs.readFileSync(bufferOrPath)
    : Buffer.isBuffer(bufferOrPath)
      ? bufferOrPath
      : Buffer.from(bufferOrPath);

  const zip = await JSZip.loadAsync(buf);

  // Build case-insensitive entry lookup
  const byLower = new Map();
  for (const [rawName, entry] of Object.entries(zip.files)) {
    const norm = normalizeZipPath(rawName);
    byLower.set(norm.toLowerCase(), { name: norm, entry });
  }

  const readTextPart = async (partPath) => {
    const hit = byLower.get(normalizeZipPath(partPath).toLowerCase());
    if (!hit || hit.entry.dir) return null;
    return hit.entry.async('string');
  };

  const readRels = async (partPath) => {
    const xml = await readTextPart(relsPartFor(partPath));
    const doc = parseXml(xml);
    const map = new Map();
    if (!doc) return map;
    for (const rel of allByLocal(doc.documentElement, 'Relationship')) {
      const id = String(rel.getAttribute('Id') || '');
      const type = String(rel.getAttribute('Type') || '');
      const target = String(rel.getAttribute('Target') || '');
      const targetMode = String(rel.getAttribute('TargetMode') || '');
      if (!id) continue;
      map.set(id, {
        id,
        type,
        target,
        targetMode,
        resolved: targetMode.toLowerCase() === 'external' ? target : resolvePart(partPath, target),
      });
    }
    return map;
  };

  // 1. Parse ppt/presentation.xml for slideSize and authoritative slide order
  const presXml = await readTextPart('ppt/presentation.xml');
  const presDoc = parseXml(presXml);
  const presRels = await readRels('ppt/presentation.xml');

  let slideCx = DEFAULT_SLIDE_CX;
  let slideCy = DEFAULT_SLIDE_CY;
  const sldSz = presDoc ? firstDescendant(presDoc.documentElement, 'sldSz') : null;
  if (sldSz) {
    const cx = Number(sldSz.getAttribute('cx'));
    const cy = Number(sldSz.getAttribute('cy'));
    if (cx > 0 && cy > 0) {
      slideCx = cx;
      slideCy = cy;
    }
  }
  const slideSize = {
    cx: slideCx,
    cy: slideCy,
    widthIn: Math.round((slideCx / EMU_PER_INCH) * 1000) / 1000,
    heightIn: Math.round((slideCy / EMU_PER_INCH) * 1000) / 1000,
  };

  let slideParts = [];
  if (presDoc) {
    const sldIdLst = firstDescendant(presDoc.documentElement, 'sldIdLst');
    if (sldIdLst) {
      for (const sldId of childElements(sldIdLst, 'sldId')) {
        const rid = attrRel(sldId, 'id', false);
        const rel = rid ? presRels.get(rid) : null;
        if (rel?.resolved && byLower.has(rel.resolved.toLowerCase())) {
          slideParts.push(byLower.get(rel.resolved.toLowerCase()).name);
        }
      }
    }
  }
  if (!slideParts.length) {
    slideParts = [...byLower.values()]
      .filter(({ name, entry }) => !entry.dir && /^ppt\/slides\/slide\d+\.xml$/i.test(name))
      .map(({ name }) => name)
      .sort((a, b) => numericSuffix(a) - numericSuffix(b));
  }

  // 2. Collect all media parts (skipping directory entries like "ppt/media/")
  const mediaByPart = new Map();
  const media = [];
  const mediaEntries = [...byLower.values()]
    .filter(({ name, entry }) => !entry.dir && /^ppt\/media\/.+/i.test(name))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

  for (const { name: partPath, entry } of mediaEntries) {
    const rawBuf = Buffer.from(await entry.async('nodebuffer'));
    if (rawBuf.length > MAX_MEDIA_BYTES) continue;
    const base = path.posix.basename(partPath);
    const ext = path.posix.extname(base).toLowerCase();
    let mime = EXT_MIME[ext] || '';
    if (!mime) {
      const sniffed = sniff(rawBuf);
      mime = SNIFF_MIME[sniffed.type] || 'application/octet-stream';
    }
    const item = {
      name: base,
      part: partPath,
      mime,
      bytes: rawBuf.length,
      dataUrl: `data:${mime};base64,${rawBuf.toString('base64')}`,
    };
    media.push(item);
    mediaByPart.set(partPath.toLowerCase(), item);
  }

  // Cache parsed slideLayouts & slideMasters for bgColor + layoutShapes
  const layoutCache = new Map();
  const loadLayoutInfo = async (layoutPart) => {
    const key = layoutPart.toLowerCase();
    if (layoutCache.has(key)) return layoutCache.get(key);
    const xml = await readTextPart(layoutPart);
    const doc = parseXml(xml);
    let bgColor = extractBgColor(doc);
    const layoutShapes = [];
    const layoutColors = [];
    if (bgColor) layoutColors.push(bgColor);

    if (doc) {
      const spTree = firstDescendant(doc.documentElement, 'spTree');
      for (const sp of childElements(spTree, 'sp')) {
        const parsed = parseShapeNode(sp, slideSize);
        if (!parsed.shape.isSlideNumber) {
          layoutShapes.push(parsed.shape);
          layoutColors.push(...parsed.colors);
        }
      }
    }

    if (!bgColor) {
      const lRels = await readRels(layoutPart);
      for (const rel of lRels.values()) {
        if (/\/slideMaster$/i.test(rel.type) && rel.resolved) {
          const masterXml = await readTextPart(rel.resolved);
          const masterBg = extractBgColor(parseXml(masterXml));
          if (masterBg) {
            bgColor = masterBg;
            layoutColors.push(masterBg);
            break;
          }
        }
      }
    }

    const info = { bgColor, layoutShapes, layoutColors };
    layoutCache.set(key, info);
    return info;
  };

  // 3. Parse each slide in true presentation order
  const slides = [];
  const deckCharts = [];
  const seenChartParts = new Set();

  for (let i = 0; i < slideParts.length; i++) {
    const partPath = slideParts[i];
    const slideIndex = i + 1;
    const xml = await readTextPart(partPath);
    const doc = parseXml(xml);
    const rels = await readRels(partPath);

    let bgColor = extractBgColor(doc);
    let layoutShapes = [];
    const colorSet = new Set();
    if (bgColor) colorSet.add(bgColor);

    // Resolve slideLayout fallback for bgColor & layout chrome shapes
    let layoutRel = null;
    let notesRel = null;
    for (const rel of rels.values()) {
      if (/\/slideLayout$/i.test(rel.type)) layoutRel = rel;
      else if (/\/notesSlide$/i.test(rel.type)) notesRel = rel;
    }
    if (layoutRel?.resolved) {
      const lInfo = await loadLayoutInfo(layoutRel.resolved);
      if (!bgColor && lInfo.bgColor) bgColor = lInfo.bgColor;
      layoutShapes = lInfo.layoutShapes;
      for (const c of lInfo.layoutColors) colorSet.add(c);
    }
    if (bgColor) colorSet.add(bgColor);

    const shapes = [];
    const texts = [];
    const tables = [];
    const tableRows = [];
    const slideCharts = [];
    const mediaRefs = [];
    const images = [];

    const spTree = doc ? firstDescendant(doc.documentElement, 'spTree') : null;
    for (const node of childElements(spTree)) {
      const ln = localOf(node);

      if (ln === 'sp') {
        const parsed = parseShapeNode(node, slideSize);
        shapes.push(parsed.shape);
        for (const c of parsed.colors) colorSet.add(c);
        const trimmed = parsed.shape.text.trim();
        if (trimmed && !parsed.shape.isSlideNumber) {
          texts.push(trimmed);
        }
      } else if (ln === 'pic') {
        const blip = firstDescendant(node, 'blip');
        const embedId = blip ? attrRel(blip, 'embed', true) : '';
        const rel = embedId ? rels.get(embedId) : null;
        if (rel?.resolved) {
          const mediaItem = mediaByPart.get(rel.resolved.toLowerCase());
          const emu = extractXfrm(node);
          const bounds = emuToBounds(emu, slideSize);
          if (mediaItem) {
            if (!mediaRefs.includes(mediaItem.name)) mediaRefs.push(mediaItem.name);
            images.push({
              name: mediaItem.name,
              part: mediaItem.part,
              mime: mediaItem.mime,
              dataUrl: mediaItem.dataUrl,
              bounds,
            });
          }
        }
      } else if (ln === 'graphicFrame') {
        const tbl = firstDescendant(node, 'tbl');
        if (tbl) {
          const parsedTbl = parseTableNode(node, tbl, slideSize);
          tables.push(parsedTbl.table);
          for (const row of parsedTbl.plainRows) {
            tableRows.push(row);
            for (const cell of row) {
              if (cell) texts.push(cell);
            }
          }
          for (const c of parsedTbl.colors) colorSet.add(c);
        }

        const chartRef = firstDescendant(node, 'chart');
        if (chartRef) {
          const rid = attrRel(chartRef, 'id', true);
          const rel = rid ? rels.get(rid) : null;
          if (rel?.resolved) {
            const chartEntry = byLower.get(rel.resolved.toLowerCase());
            const chartPart = chartEntry ? chartEntry.name : rel.resolved;
            const chartXml = await readTextPart(chartPart);
            const parsedChart = parseChartXml(parseXml(chartXml), chartPart);
            if (parsedChart) {
              const emu = extractXfrm(node);
              const bounds = emuToBounds(emu, slideSize);
              for (const c of parsedChart.colors) colorSet.add(c);
              const slideChartObj = {
                part: parsedChart.part,
                type: parsedChart.type,
                barDir: parsedChart.barDir,
                holeSize: parsedChart.holeSize,
                title: parsedChart.title,
                categories: parsedChart.categories,
                series: parsedChart.series,
                bounds,
              };
              slideCharts.push(slideChartObj);
              seenChartParts.add(chartPart.toLowerCase());
              deckCharts.push({
                part: parsedChart.part,
                slideIndex,
                type: parsedChart.type,
                barDir: parsedChart.barDir,
                holeSize: parsedChart.holeSize,
                title: parsedChart.title,
                categories: parsedChart.categories,
                series: parsedChart.series,
              });
            }
          }
        }
      }
    }

    let notes = '';
    if (notesRel?.resolved) {
      const notesXml = await readTextPart(notesRel.resolved);
      notes = parseNotesBody(parseXml(notesXml));
    }

    slides.push({
      index: slideIndex,
      part: partPath,
      bgColor,
      texts,
      shapes,
      layoutShapes,
      colors: [...colorSet],
      hasTable: tables.length > 0,
      tableRows,
      tables,
      charts: slideCharts,
      mediaRefs,
      images,
      notes,
    });
  }

  // Fallback sweep for any unreferenced ppt/charts/chart*.xml parts (dynamically matched, never hardcoded chart1.xml)
  const orphanCharts = [...byLower.values()]
    .filter(({ name, entry }) => !entry.dir && /^ppt\/charts\/chart\d+\.xml$/i.test(name) && !seenChartParts.has(name.toLowerCase()))
    .sort((a, b) => numericSuffix(a.name) - numericSuffix(b.name));

  for (const { name: chartPart } of orphanCharts) {
    const parsedChart = parseChartXml(parseXml(await readTextPart(chartPart)), chartPart);
    if (parsedChart) {
      deckCharts.push({
        part: parsedChart.part,
        slideIndex: null,
        type: parsedChart.type,
        barDir: parsedChart.barDir,
        holeSize: parsedChart.holeSize,
        title: parsedChart.title,
        categories: parsedChart.categories,
        series: parsedChart.series,
      });
    }
  }

  return {
    slideCount: slides.length,
    slideSize,
    slides,
    charts: deckCharts,
    media,
  };
}
