// Strictly Electron-free Dual-Document Redline Diff Service (Contract C).
// Isolated completely from src/main/office/tools-docs.js actions (Trap T2).
// Supports real .docx (mammoth + read-only docxText), .pdf (injected openPdf OR pure-Node pdfjs-dist
// with cMapUrl + standardFontDataUrl + unifyRadicals), .md/.txt (UTF-8/UTF-16/GB18030 readText),
// optional 9B risk triage, 3-tier PDF/HTML/MD redline export, and Contract B PPT slide generation.

import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import mammoth from 'mammoth';
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';

import { extOf, kindOf } from '../../core/office-kinds.js';
import { unifyRadicals } from '../../core/text-stats.js';
import {
  buildRiskTriagePrompt,
  diffDocuments,
  mergeModelRiskTriage,
  renderRedlineHtml,
  renderRedlineMarkdown,
} from '../../core/doc-diff.js';
import { readText } from './convert.js';
import { docxText } from './tools-docs.js'; // Read-only helper reuse (Trap T2: never modify tools-docs.js)

const MAX_FILE_BYTES = 25 * 1024 * 1024; // 25 MB safety cap
const MAX_PDF_PAGES = 120;
const TEXT_EXTS = new Set(['md', 'markdown', 'txt', 'log', 'csv', 'tsv', 'json', 'xml', 'yaml', 'yml']);

const req = createRequire(import.meta.url);
let pdfjsModulePromise = null;
let canvasModulePromise = null;

async function loadPdfJs() {
  if (!pdfjsModulePromise) {
    pdfjsModulePromise = import('pdfjs-dist/legacy/build/pdf.mjs');
  }
  return pdfjsModulePromise;
}

async function loadCanvasModule() {
  if (!canvasModulePromise) {
    canvasModulePromise = import('@napi-rs/canvas').catch(() => null);
  }
  return canvasModulePromise;
}

// ---------------------------------------------------------------- Self-contained safe atomic path helper

function cleanFilenamePart(name, fallback = '结果') {
  let s = [...String(name ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_')
    .replace(/[. ]+$/, '')
    .trim()]
    .slice(0, 120)
    .join('')
    .replace(/[. ]+$/, '');
  if (!s || s === '.' || s === '..') s = fallback;
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s)) s = `_${s}`;
  return s;
}

function safeFreePath(dir, name) {
  const str = String(name ?? '');
  const ext = path.extname(str) || (/^\.[A-Za-z0-9]{1,8}$/.test(str) ? str : '');
  const rawStem = ext === str ? '' : str.slice(0, str.length - ext.length);
  const stem = cleanFilenamePart(rawStem, '结果');
  const safeExt = ext ? `.${cleanFilenamePart(ext.slice(1), 'out')}` : '';
  for (let i = 1; i < 500; i++) {
    const candidate = path.join(dir, i === 1 ? `${stem}${safeExt}` : `${stem} (${i})${safeExt}`);
    if (!fs.existsSync(candidate)) return candidate;
  }
  return path.join(dir, `${stem}-${Date.now()}${safeExt}`);
}

function saveFileAtomic(dir, name, data) {
  fs.mkdirSync(dir, { recursive: true });
  for (let attempt = 0; attempt < 25; attempt++) {
    const file = safeFreePath(dir, name);
    try {
      fs.writeFileSync(file, data, { flag: 'wx' });
      return file;
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err;
    }
  }
  throw new Error('保存红线对比报告失败：目标目录文件名冲突');
}

function checkAbort(signal) {
  if (signal?.aborted) throw new Error('已取消');
}

function isValidPdfBytes(b) {
  return Boolean(
    b
    && (Buffer.isBuffer(b) || b instanceof Uint8Array)
    && b.length >= 5
    && b[0] === 0x25
    && b[1] === 0x50
    && b[2] === 0x44
    && b[3] === 0x46
    && b[4] === 0x2d,
  );
}

function sanitizeCount(val) {
  const n = Number(val);
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
}

// ---------------------------------------------------------------- Multi-format document text extraction

async function extractPdfPureNode(filePath, signal) {
  const pdfjsRoot = path.dirname(req.resolve('pdfjs-dist/package.json'));
  const pdfjs = await loadPdfJs();
  const data = new Uint8Array(fs.readFileSync(filePath));
  const task = pdfjs.getDocument({
    data,
    cMapUrl: pathToFileURL(path.join(pdfjsRoot, 'cmaps') + path.sep).href,
    cMapPacked: true,
    standardFontDataUrl: pathToFileURL(path.join(pdfjsRoot, 'standard_fonts') + path.sep).href,
    useWorkerFetch: false,
    isEvalSupported: false,
    verbosity: 0,
  });

  try {
    const doc = await task.promise;
    const totalPages = Math.max(0, Math.floor(Number(doc.numPages) || 0));
    const extractedPages = Math.min(totalPages, MAX_PDF_PAGES);
    const pages = [];
    for (let p = 1; p <= extractedPages; p++) {
      checkAbort(signal);
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      let lastY = null;
      let pageStr = '';
      for (const item of content.items || []) {
        const str = typeof item.str === 'string' ? item.str : '';
        const y = Array.isArray(item.transform) ? item.transform[5] : null;
        if (lastY !== null && y !== null && Math.abs(y - lastY) > 2) {
          pageStr += '\n';
        }
        pageStr += str;
        if (item.hasEOL) pageStr += '\n';
        if (y !== null) lastY = y;
      }
      pages.push(unifyRadicals(pageStr));
    }
    return {
      text: pages.join('\n'),
      totalPages,
      extractedPages,
      truncated: totalPages > MAX_PDF_PAGES,
    };
  } finally {
    await task.destroy().catch(() => {});
  }
}

async function extractDocxText(filePath, name) {
  const buffer = fs.readFileSync(filePath);
  if (buffer.length >= 4 && buffer[0] === 0xd0 && buffer[1] === 0xcf && buffer[2] === 0x11 && buffer[3] === 0xe0) {
    throw new Error(`暂不支持旧版 .doc 或加密 Word 文档：${name}（请另存为未加密的 .docx）`);
  }
  let tree = null;
  try {
    await mammoth.convertToHtml({ buffer }, {
      transformDocument: (doc) => {
        tree = doc;
        return { ...doc, children: [] };
      },
    });
  } catch {
    tree = null;
  }
  if (!tree) {
    throw new Error(`无法解析 Word 文档：${name}（请确认是有效的 .docx 文件）`);
  }
  return docxText(tree, { tables: 'rows' }).text;
}

/**
 * Extract plain paragraph-preserving text from .docx, .pdf, .md, .txt, and related text files.
 */
export async function extractDocumentText(filePath, { openPdf = null, signal = null } = {}) {
  checkAbort(signal);
  const resolved = String(filePath ?? '').trim();
  if (!resolved) throw new Error('请提供有效的对比文件路径');
  if (!fs.existsSync(resolved)) throw new Error(`找不到对比文件：${path.basename(resolved)}`);

  const stat = fs.statSync(resolved);
  if (!stat.isFile()) throw new Error(`目标不是可读取的文件：${path.basename(resolved)}`);
  if (stat.size > MAX_FILE_BYTES) {
    throw new Error(`文件过大（超过 25MB 安全上限）：${path.basename(resolved)}`);
  }

  const name = path.basename(resolved);
  const ext = extOf(name);
  const kind = kindOf(name);

  if (ext === 'docx') {
    const text = await extractDocxText(resolved, name);
    return { text, kind: 'word', name, path: resolved };
  }

  if (ext === 'pdf') {
    let text = '';
    let totalPages = 0;
    let extractedPages = 0;
    let truncated = false;
    if (typeof openPdf === 'function') {
      const pdf = await openPdf(resolved);
      try {
        totalPages = Math.max(0, Math.floor(Number(pdf.pages) || 0));
        extractedPages = Math.min(totalPages, MAX_PDF_PAGES);
        truncated = totalPages > MAX_PDF_PAGES;
        const parts = [];
        for (let p = 1; p <= extractedPages; p++) {
          checkAbort(signal);
          parts.push(unifyRadicals(await pdf.pageText(p)));
        }
        text = parts.join('\n');
      } finally {
        await pdf.close?.().catch?.(() => {});
      }
    } else {
      const pdfRes = await extractPdfPureNode(resolved, signal);
      text = pdfRes.text;
      totalPages = pdfRes.totalPages;
      extractedPages = pdfRes.extractedPages;
      truncated = pdfRes.truncated;
    }
    const textEmpty = !String(text || '').trim();
    const sha256 = textEmpty
      ? crypto.createHash('sha256').update(fs.readFileSync(resolved)).digest('hex')
      : null;
    return {
      text,
      kind: 'pdf',
      name,
      path: resolved,
      totalPages,
      extractedPages,
      truncated,
      textEmpty,
      sha256,
    };
  }

  if (TEXT_EXTS.has(ext)) {
    const text = readText(resolved);
    return { text, kind: kind === 'other' ? 'text' : kind, name, path: resolved };
  }

  throw new Error(`暂不支持对比这种文件格式：${ext ? `.${ext}` : '未知格式'}（支持 .docx、.pdf、.md、.txt）`);
}

// ---------------------------------------------------------------- 3-Tier Offline PDF Renderer

function toWinAnsiSafe(str) {
  return String(str ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/→/g, '->')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[—–]/g, '-')
    .replace(/[^\x20-\x7e]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function wrapCanvasText(ctx, text, maxWidth) {
  const raw = String(text ?? '');
  if (!raw) return [''];
  const lines = [];
  let cur = '';
  for (const ch of [...raw]) {
    if (ch === '\n') {
      lines.push(cur);
      cur = '';
      continue;
    }
    const test = cur + ch;
    if (ctx.measureText(test).width > maxWidth && cur) {
      lines.push(cur);
      cur = ch;
    } else {
      cur = test;
    }
  }
  if (cur || !lines.length) lines.push(cur);
  return lines;
}

async function renderCanvasPdfFallback(session, selectedHunks) {
  const canvasMod = await loadCanvasModule();
  if (!canvasMod || typeof canvasMod.createCanvas !== 'function') return null;

  const W = 1190; // A4 @ 144 DPI
  const H = 1684;
  const margin = 64;
  const contentW = W - margin * 2;
  const bottomLimit = H - 108;
  const fontFamily = '"Noto Sans CJK SC", "Microsoft YaHei", "PingFang SC", sans-serif';

  const pages = [];
  let canvas;
  let ctx;
  let y = 0;

  const newPage = (isFirst) => {
    canvas = canvasMod.createCanvas(W, H);
    ctx = canvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, W, H);
    y = margin;

    if (isFirst) {
      // Dark header banner
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(margin, y, contentW, 118);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `bold 32px ${fontFamily}`;
      ctx.fillText('文档红线对比审查报告', margin + 28, y + 50);
      ctx.fillStyle = '#CBD5E1';
      ctx.font = `18px ${fontFamily}`;
      const sub = `${session.fileA.name}  →  ${session.fileB.name}`;
      ctx.fillText(sub.slice(0, 72), margin + 28, y + 90);
      y += 140;

      // Summary stat strip
      const high = selectedHunks.filter((h) => h.risk === 'high').length;
      const med = selectedHunks.filter((h) => h.risk === 'medium').length;
      const low = selectedHunks.filter((h) => h.risk === 'low').length;
      const cards = [
        { label: '高风险条款', val: String(high), color: '#DC2626' },
        { label: '中风险条款', val: String(med), color: '#D97706' },
        { label: '低风险微调', val: String(low), color: '#2563EB' },
        { label: '变更总计', val: String(selectedHunks.length), color: '#0F172A' },
      ];
      const cardGap = 16;
      const cardW = (contentW - cardGap * 3) / 4;
      cards.forEach((c, idx) => {
        const cx = margin + idx * (cardW + cardGap);
        ctx.fillStyle = '#F8FAFC';
        ctx.fillRect(cx, y, cardW, 76);
        ctx.strokeStyle = '#E2E8F0';
        ctx.lineWidth = 2;
        ctx.strokeRect(cx, y, cardW, 76);
        ctx.fillStyle = c.color;
        ctx.font = `bold 30px ${fontFamily}`;
        ctx.fillText(c.val, cx + 18, y + 38);
        ctx.fillStyle = '#64748B';
        ctx.font = `16px ${fontFamily}`;
        ctx.fillText(c.label, cx + 18, y + 64);
      });
      y += 100;
    }
    pages.push(canvas);
  };

  newPage(true);

  const warnings = Array.isArray(session.warnings)
    ? session.warnings.map((w) => String(w ?? '').trim()).filter(Boolean)
    : [];
  if (warnings.length) {
    ctx.font = `17px ${fontFamily}`;
    const warnLines = warnings.flatMap((w) => wrapCanvasText(ctx, `提示：${w}`, contentW - 36).slice(0, 3));
    const boxH = 22 + warnLines.length * 24;
    ctx.fillStyle = '#FFFBEB';
    ctx.fillRect(margin, y, contentW, boxH);
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 2;
    ctx.strokeRect(margin, y, contentW, boxH);
    ctx.fillStyle = '#92400E';
    warnLines.forEach((line, i) => {
      ctx.fillText(line, margin + 16, y + 26 + i * 24);
    });
    y += boxH + 18;
  }

  if (!selectedHunks.length) {
    ctx.fillStyle = '#334155';
    ctx.font = `24px ${fontFamily}`;
    ctx.fillText(
      session.partial
        ? '仅完成部分检查：已检查范围内暂未发现差异（详见上方提示）。'
        : '未发现实质差异：两份文档正文内容完全一致。',
      margin,
      y + 40,
    );
  } else {
    const riskColors = Object.assign(Object.create(null), { high: '#DC2626', medium: '#D97706', low: '#2563EB' });
    const riskNames = Object.assign(Object.create(null), { high: '高风险', medium: '中风险', low: '低风险' });

    for (let idx = 0; idx < selectedHunks.length; idx++) {
      const h = selectedHunks[idx];
      ctx.font = `18px ${fontFamily}`;
      const beforeLines = wrapCanvasText(ctx, `原版：${h.before || '（无）'}`, contentW - 44).slice(0, 5);
      const afterLines = wrapCanvasText(ctx, `修订：${h.after || '（已删除）'}`, contentW - 44).slice(0, 5);
      const reasonLines = wrapCanvasText(ctx, `风险说明：${h.reason || '常规调整'}`, contentW - 44).slice(0, 3);
      const boxH = 52 + (beforeLines.length + afterLines.length + reasonLines.length) * 26 + 34;

      if (y + boxH > bottomLimit) {
        newPage(false);
      }

      const accent = riskColors[h.risk] || '#2563EB';
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(margin, y, contentW, boxH);
      ctx.strokeStyle = '#CBD5E1';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(margin, y, contentW, boxH);
      ctx.fillStyle = accent;
      ctx.fillRect(margin, y, 8, boxH);

      // Header line
      ctx.fillStyle = accent;
      ctx.font = `bold 20px ${fontFamily}`;
      const tagText = (h.tags || []).slice(0, 3).join(' · ');
      ctx.fillText(`#${idx + 1} [${riskNames[h.risk] || '低风险'}] ${tagText}`, margin + 24, y + 32);

      let ly = y + 64;
      ctx.font = `18px ${fontFamily}`;
      ctx.fillStyle = '#991B1B';
      for (const line of beforeLines) {
        ctx.fillText(line, margin + 24, ly);
        ly += 26;
      }
      ctx.fillStyle = '#166534';
      for (const line of afterLines) {
        ctx.fillText(line, margin + 24, ly);
        ly += 26;
      }
      ctx.fillStyle = '#475569';
      for (const line of reasonLines) {
        ctx.fillText(line, margin + 24, ly);
        ly += 26;
      }
      y += boxH + 18;
    }
  }

  // Embed rendered CJK canvas PNGs into pdf-lib A4 pages with strictly ASCII Helvetica footer
  const pdfDoc = await PDFDocument.create();
  const helv = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const high = selectedHunks.filter((h) => h.risk === 'high').length;
  const med = selectedHunks.filter((h) => h.risk === 'medium').length;
  const low = selectedHunks.filter((h) => h.risk === 'low').length;

  for (let i = 0; i < pages.length; i++) {
    const pngBuf = pages[i].toBuffer('image/png');
    const embedded = await pdfDoc.embedPng(pngBuf);
    const page = pdfDoc.addPage([595.28, 841.89]);
    page.drawImage(embedded, { x: 0, y: 24, width: 595.28, height: 817.89 });
    const footer = toWinAnsiSafe(
      `ZhiDian Redline Diff | High: ${high} Medium: ${med} Low: ${low} Total: ${selectedHunks.length} | Page ${i + 1}/${pages.length}`,
    );
    page.drawText(footer, {
      x: 32,
      y: 10,
      size: 9,
      font: helv,
      color: rgb(0.39, 0.45, 0.55),
    });
  }

  return Buffer.from(await pdfDoc.save());
}

async function renderWinAnsiPdfFallback(session, selectedHunks) {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const high = selectedHunks.filter((h) => h.risk === 'high').length;
  const med = selectedHunks.filter((h) => h.risk === 'medium').length;
  const low = selectedHunks.filter((h) => h.risk === 'low').length;

  let page = pdfDoc.addPage([595.28, 841.89]);
  let y = 800;

  page.drawText('ZhiDian Redline Diff Report', { x: 40, y, size: 18, font: bold, color: rgb(0.06, 0.09, 0.16) });
  y -= 24;
  page.drawText(
    toWinAnsiSafe(`Summary: High=${high} | Medium=${med} | Low=${low} | Total=${selectedHunks.length}${session.partial ? ' | PARTIAL CHECK' : ''}`),
    { x: 40, y, size: 11, font, color: rgb(0.28, 0.33, 0.41) },
  );
  y -= 24;

  const colors = Object.assign(Object.create(null), {
    high: rgb(0.86, 0.15, 0.15),
    medium: rgb(0.85, 0.47, 0.02),
    low: rgb(0.15, 0.39, 0.92),
  });

  for (let i = 0; i < selectedHunks.length; i++) {
    if (y < 90) {
      page = pdfDoc.addPage([595.28, 841.89]);
      y = 800;
    }
    const h = selectedHunks[i];
    const barColor = colors[h.risk] || colors.low;
    page.drawRectangle({ x: 36, y: y - 44, width: 4, height: 54, color: barColor });
    page.drawText(
      toWinAnsiSafe(`#${i + 1} [${h.risk.toUpperCase()}] ${h.id} (${h.kind})`),
      { x: 48, y, size: 11, font: bold, color: barColor },
    );
    y -= 16;
    const beforeSafe = toWinAnsiSafe(h.before).slice(0, 86) || '(see HTML/MD for CJK text)';
    const afterSafe = toWinAnsiSafe(h.after).slice(0, 86) || '(see HTML/MD for CJK text)';
    page.drawText(`Before: ${beforeSafe}`, { x: 48, y, size: 9.5, font, color: rgb(0.6, 0.11, 0.11) });
    y -= 14;
    page.drawText(`After : ${afterSafe}`, { x: 48, y, size: 9.5, font, color: rgb(0.09, 0.4, 0.2) });
    y -= 24;
  }

  return Buffer.from(await pdfDoc.save());
}

// ---------------------------------------------------------------- DocDiffService (Contract C)

function clip(s, max) {
  const str = String(s ?? '').replace(/\s+/g, ' ').trim();
  const chars = [...str];
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : str;
}

export class DocDiffService {
  constructor({ outputDir = '', openPdf = null, htmlToPdf = null, complete = null, maxSessions = 32 } = {}) {
    this.outputDir = outputDir;
    this.openPdf = typeof openPdf === 'function' ? openPdf : null;
    this.htmlToPdf = typeof htmlToPdf === 'function' ? htmlToPdf : null;
    this.complete = typeof complete === 'function' ? complete : null;
    this.maxSessions = Math.max(1, Number(maxSessions) || 32);
    this.sessions = new Map();
  }

  _evictIfNeeded() {
    while (this.sessions.size >= this.maxSessions) {
      const oldest = this.sessions.keys().next().value;
      if (oldest === undefined) break;
      this.sessions.delete(oldest);
    }
  }

  get(arg) {
    const diffId = typeof arg === 'string' ? arg : arg?.diffId;
    return this.sessions.get(diffId) || null;
  }

  async compare({ fileA, fileB, complete = null, signal = null } = {}) {
    try {
      checkAbort(signal);
      const docA = await extractDocumentText(fileA, { openPdf: this.openPdf, signal });
      checkAbort(signal);
      const docB = await extractDocumentText(fileB, { openPdf: this.openPdf, signal });
      checkAbort(signal);

      const warnings = [];
      let partial = false;
      let truncated = false;
      let unreadableTextLayer = false;

      const emptyPdfA = docA.kind === 'pdf' && Boolean(docA.textEmpty);
      const emptyPdfB = docB.kind === 'pdf' && Boolean(docB.textEmpty);
      if (emptyPdfA && emptyPdfB) {
        const sameBytes = Boolean(docA.sha256 && docB.sha256 && docA.sha256 === docB.sha256);
        if (!sameBytes) {
          const msg = `无法完成文本红线对比：「${docA.name}」与「${docB.name}」均缺少可提取文本层（可能为扫描件或纯图 PDF），且两份文件二进制内容不同，不能判定为零差异；请先进行 OCR 文字识别后再比对。`;
          return {
            ok: false,
            error: msg,
            partial: true,
            unreadableTextLayer: true,
            warnings: [msg],
          };
        }
        partial = true;
        unreadableTextLayer = true;
        warnings.push(`「${docA.name}」与「${docB.name}」均缺少可提取文本层（可能为扫描件），虽文件二进制内容一致，但未能进行条款级文本比对。`);
      } else if (emptyPdfA || emptyPdfB) {
        partial = true;
        unreadableTextLayer = true;
        const emptyDoc = emptyPdfA ? docA : docB;
        warnings.push(`「${emptyDoc.name}」缺少可提取文本层（可能为扫描件或纯图 PDF），对比结果不完整，请先 OCR 后复核。`);
      }

      for (const doc of [docA, docB]) {
        if (doc.kind === 'pdf' && doc.truncated) {
          partial = true;
          truncated = true;
          warnings.push(`「${doc.name}」共 ${doc.totalPages} 页，已检查前 ${doc.extractedPages} 页，第 ${doc.extractedPages + 1}–${doc.totalPages} 页未检查（部分检查结果）。`);
        }
      }

      const diff = diffDocuments(docA.text, docB.text);
      let hunks = diff.hunks;
      const stats = { ...diff.stats };

      const llmComplete = typeof complete === 'function' ? complete : this.complete;
      if (llmComplete && hunks.length > 0) {
        checkAbort(signal);
        const promptObj = buildRiskTriagePrompt(hunks, { nameA: docA.name, nameB: docB.name });
        let rawModel = '';
        try {
          rawModel = await llmComplete({
            system: promptObj.system,
            prompt: promptObj.prompt,
            signal,
          });
        } catch (err) {
          if (signal?.aborted || /已取消/.test(String(err?.message || ''))) {
            throw new Error('已取消');
          }
          // Non-abort model failure degrades gracefully to deterministic rules
          rawModel = '';
        }
        checkAbort(signal);
        if (rawModel) {
          const merged = mergeModelRiskTriage(hunks, rawModel);
          hunks = merged.hunks;
          stats.high = hunks.filter((h) => h.risk === 'high').length;
          stats.medium = hunks.filter((h) => h.risk === 'medium').length;
          stats.low = hunks.filter((h) => h.risk === 'low').length;
        }
      }

      const diffId = `diff_${crypto.randomBytes(6).toString('hex')}`;
      const record = {
        ok: true,
        diffId,
        fileA: {
          path: docA.path,
          name: docA.name,
          kind: docA.kind,
          paragraphs: stats.paragraphsA,
          ...(docA.kind === 'pdf'
            ? {
                totalPages: docA.totalPages,
                extractedPages: docA.extractedPages,
                truncated: Boolean(docA.truncated),
                textEmpty: Boolean(docA.textEmpty),
              }
            : {}),
        },
        fileB: {
          path: docB.path,
          name: docB.name,
          kind: docB.kind,
          paragraphs: stats.paragraphsB,
          ...(docB.kind === 'pdf'
            ? {
                totalPages: docB.totalPages,
                extractedPages: docB.extractedPages,
                truncated: Boolean(docB.truncated),
                textEmpty: Boolean(docB.textEmpty),
              }
            : {}),
        },
        stats,
        hunks,
        partial,
        truncated,
        unreadableTextLayer,
        warnings,
        createdAt: Date.now(),
      };

      this._evictIfNeeded();
      this.sessions.set(diffId, record);
      return record;
    } catch (err) {
      if (signal?.aborted || /已取消/.test(String(err?.message || ''))) {
        throw new Error('已取消');
      }
      return { ok: false, error: err?.message || '文档红线对比失败' };
    }
  }

  async exportReport({ diffId, format = 'html', selectedIds = null, outputDir = '', htmlToPdf = null } = {}) {
    try {
      const session = this.sessions.get(diffId);
      if (!session) {
        return { ok: false, error: '找不到对应的红线对比会话' };
      }

      const fmt = String(format ?? 'html').toLowerCase().trim();
      if (!['html', 'md', 'pdf'].includes(fmt)) {
        return { ok: false, error: `不支持的报告导出格式：${format}（仅支持 html、md、pdf）` };
      }

      const selectedHunks = Array.isArray(selectedIds)
        ? session.hunks.filter((h) => selectedIds.includes(h.id))
        : session.hunks;

      const targetDir = (typeof outputDir === 'string' && outputDir.trim())
        ? outputDir.trim()
        : (this.outputDir || (session.fileA?.path ? path.dirname(session.fileA.path) : os.tmpdir()));

      const stemA = path.basename(session.fileA.name, path.extname(session.fileA.name));
      const stemB = path.basename(session.fileB.name, path.extname(session.fileB.name));
      const baseName = `${stemA}_vs_${stemB}_红线报告`;

      if (fmt === 'html') {
        const html = renderRedlineHtml(session, { selectedIds });
        const outPath = saveFileAtomic(targetDir, `${baseName}.html`, Buffer.from(html, 'utf8'));
        return { ok: true, path: outPath, format: 'html', hunkCount: selectedHunks.length };
      }

      if (fmt === 'md') {
        const md = renderRedlineMarkdown(session, { selectedIds });
        const outPath = saveFileAtomic(targetDir, `${baseName}.md`, Buffer.from(md, 'utf8'));
        return { ok: true, path: outPath, format: 'md', hunkCount: selectedHunks.length };
      }

      // 3-Tier PDF Export:
      //   Tier 1: Injected htmlToPdf callback
      //   Tier 2: Pure-Node @napi-rs/canvas CJK A4 PNG pages embedded into pdf-lib + ASCII footer
      //   Tier 3: Zero-canvas WinAnsi-sanitized pdf-lib vector fallback
      const pdfFn = typeof htmlToPdf === 'function' ? htmlToPdf : this.htmlToPdf;
      let pdfBytes = null;
      if (pdfFn) {
        try {
          const html = renderRedlineHtml(session, { selectedIds });
          const out = await pdfFn(html, { title: `${stemA} vs ${stemB} 红线对比报告` });
          if (isValidPdfBytes(out)) {
            pdfBytes = Buffer.isBuffer(out) ? out : Buffer.from(out);
          }
        } catch {
          pdfBytes = null;
        }
      }
      if (!pdfBytes) {
        try {
          const out2 = await renderCanvasPdfFallback(session, selectedHunks);
          if (isValidPdfBytes(out2)) {
            pdfBytes = Buffer.isBuffer(out2) ? out2 : Buffer.from(out2);
          }
        } catch {
          pdfBytes = null;
        }
      }
      if (!pdfBytes) {
        pdfBytes = await renderWinAnsiPdfFallback(session, selectedHunks);
      }

      const outPath = saveFileAtomic(targetDir, `${baseName}.pdf`, pdfBytes);
      return { ok: true, path: outPath, format: 'pdf', hunkCount: selectedHunks.length };
    } catch (err) {
      return { ok: false, error: err?.message || '导出红线对比报告失败' };
    }
  }

  toPptSlides({ diffId, selectedIds = null } = {}) {
    const session = this.sessions.get(diffId);
    if (!session) {
      return { ok: false, error: '找不到对应的红线对比会话', slides: [], sourceFiles: [] };
    }

    const hunks = Array.isArray(selectedIds)
      ? session.hunks.filter((h) => selectedIds.includes(h.id))
      : session.hunks;

    const sourceFiles = [
      { path: session.fileA.path, name: session.fileA.name, kind: session.fileA.kind },
      { path: session.fileB.path, name: session.fileB.name, kind: session.fileB.kind },
    ];
    const sourceRefs = [session.fileA.name, session.fileB.name];

    const high = hunks.filter((h) => h.risk === 'high').length;
    const medium = hunks.filter((h) => h.risk === 'medium').length;
    const low = hunks.filter((h) => h.risk === 'low').length;
    const unchanged = sanitizeCount(session.stats?.unchanged);

    const slides = [];

    // Slide 1: Contract B `kpi-wall`
    const sessionWarnings = Array.isArray(session.warnings)
      ? session.warnings.map((w) => String(w ?? '').trim()).filter(Boolean)
      : [];
    const topHighlights = hunks.length
      ? [
          ...sessionWarnings.slice(0, 1).map((w) => `[部分检查] ${clip(w, 56)}`),
          ...hunks.slice(0, sessionWarnings.length ? 2 : 3).map((h) => `[${h.risk === 'high' ? '高危' : h.risk === 'medium' ? '中危' : '微调'}] ${clip(h.reason, 52)}`),
        ]
      : sessionWarnings.length
        ? sessionWarnings.slice(0, 3).map((w) => `[部分检查] ${clip(w, 60)}`)
        : ['两份文档提取正文完全一致，未检测到风险变更条款。'];

    slides.push({
      id: 'diff_overview',
      enabled: true,
      layout: 'kpi-wall',
      eyebrow: '红线评审 / DIFF',
      title: `版本差异风险总览 · ${clip(session.fileA.name, 22)} vs ${clip(session.fileB.name, 22)}`,
      subtitle: session.partial
        ? `部分检查：已检出 ${hunks.length} 处差异（存在未检查页码或无文本层页面，详见提示）`
        : `共检出 ${hunks.length} 处差异条款，按高风险优先分级呈现`,
      kpis: [
        { label: '高风险条款', value: String(high), delta: high ? '需法务复核' : '无高危项' },
        { label: '中风险条款', value: String(medium), delta: '建议核对' },
        { label: '低风险微调', value: String(low), delta: '措辞/格式' },
        { label: '变更总计', value: String(hunks.length), delta: session.partial ? '部分检查' : `未变更 ${unchanged} 段` },
      ],
      points: topHighlights,
      sourceRefs,
      notes: [...sessionWarnings, ...topHighlights].join('\n'),
    });

    if (hunks.length > 0) {
      // Slide 2..K: Contract B `compare` (max 2 slides, up to 3 hunks each)
      const compareHunks = hunks.slice(0, 6);
      for (let pageIdx = 0; pageIdx < compareHunks.length; pageIdx += 3) {
        const chunk = compareHunks.slice(pageIdx, pageIdx + 3);
        const slideNum = Math.floor(pageIdx / 3) + 1;
        const leftPoints = chunk.map((h, idx) => {
          const tag = h.tags?.[0] ? `[${h.tags[0]}] ` : '';
          return `${pageIdx + idx + 1}. ${tag}${h.before ? clip(h.before, 64) : '（原版无此条款）'}`;
        });
        const rightPoints = chunk.map((h, idx) => {
          const tag = h.tags?.[0] ? `[${h.tags[0]}] ` : '';
          return `${pageIdx + idx + 1}. ${tag}${h.after ? clip(h.after, 64) : '（修订版已删除该条款）'}`;
        });
        const notes = chunk
          .map((h, i) => `${i + 1}. [${h.risk}] ${h.reason}\n   原版：${h.before || '（无）'}\n   修订：${h.after || '（已删除）'}`)
          .join('\n');

        slides.push({
          id: `diff_compare_${slideNum}`,
          enabled: true,
          layout: 'compare',
          eyebrow: '关键条款对照 / COMPARE',
          title: `核心变更逐条对照${compareHunks.length > 3 ? ` (${slideNum}/2)` : ''}`,
          subtitle: '优先聚焦金额、比例、期限与责任主体变化',
          leftTitle: `原版 · ${session.fileA.name}`,
          leftPoints,
          rightTitle: `修订版 · ${session.fileB.name}`,
          rightPoints,
          sourceRefs,
          notes,
        });
      }

      // Final Slide: Contract B `table`
      const riskLabel = Object.assign(Object.create(null), { high: '高风险', medium: '中风险', low: '低风险' });
      const tableRows = hunks.slice(0, 12).map((h) => [
        riskLabel[h.risk] || '低风险',
        (h.tags || []).slice(0, 2).join(' / ') || h.kind,
        clip(h.before || '（无）', 36),
        clip(h.after || '（已删）', 36),
        clip(h.reason || '', 44),
      ]);

      slides.push({
        id: 'diff_table',
        enabled: true,
        layout: 'table',
        eyebrow: '变更清单 / TABLE',
        title: '红线差异核对清单',
        subtitle: hunks.length > 12 ? `展示前 12 条高优差异（共 ${hunks.length} 条，完整明细见备注）` : `共 ${hunks.length} 条差异`,
        table: {
          headers: ['风险', '类型', '原版摘录', '修订版摘录', '风险说明'],
          rows: tableRows,
        },
        sourceRefs,
        notes: hunks.map((h) => `${h.id} [${h.risk}] ${h.reason}`).join('\n'),
      });
    }

    return {
      ok: true,
      slides,
      sourceFiles,
    };
  }
}
