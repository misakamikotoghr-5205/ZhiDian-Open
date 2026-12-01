// Electron-free multi-modal PPT Blueprint Studio service (Contract B).
// Ingests .docx / .md / .txt / .pdf / .xlsx / .csv / .tsv / .png / .jpg / .webp locally,
// synthesizes & refines interactive DeckBlueprints with undo history, runs self-critique audits,
// supports cross-studio image & slide handoffs, and exports verified native OOXML .pptx files.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { describeFiles, resultName } from '../../core/office-kinds.js';
import { unifyRadicals } from '../../core/text-stats.js';
import {
  applyBlueprintPatch,
  buildBlueprintPatchPrompt,
  createBlueprintHistory,
  extractFirstJsonValue,
  parseBlueprintInstruction,
  parseLlmBlueprintPatches,
  sliceCodePoints,
  stripInvalidXmlChars,
  synthesizeBlueprint,
} from '../../core/ppt-blueprint.js';
import { auditBlueprint, refineAuditWithLlm } from '../../core/ppt-audit.js';
import { outlineFromText, outlineOf, readText } from './convert.js';
import { freePath } from './index.js';
import { pdfBodyText, readDirectImage } from './pptx.js';
import { blueprintToPptx } from './pptx-blueprint.js';
import { inspectPptx } from './pptx-inspect.js';
import { detectDelimiter, fitTable, parseCsv, readXlsx } from './sheet.js';
import { sniff } from './tools-image.js';

const MAX_PDF_BLUEPRINT_PAGES = 20;
const MAX_LOCAL_IMAGE_BYTES = 50 * 1024 * 1024;
const WIN_RESERVED_STEM_RE = /^(?:con|prn|aux|nul|com\d|lpt\d)$/i;
const require = createRequire(import.meta.url);

function hasVisibleCell(rows) {
  return Array.isArray(rows) && rows.some((r) => Array.isArray(r) && r.some((c) => stripInvalidXmlChars(c).trim() !== ''));
}

function sanitizeExportStem(raw, fallback = '演示文稿') {
  let s = stripInvalidXmlChars(raw)
    .replace(/\.pptx$/i, '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[/\\<>:"|?*]+/g, '_')
    .replace(/^\.+|\.+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  s = s.replace(/\.{2,}/g, '.').replace(/^[.\s]+|[.\s]+$/g, '');
  if (!s || s === '.' || s === '..') s = fallback;
  const firstSegment = s.split('.')[0].trim();
  if (WIN_RESERVED_STEM_RE.test(firstSegment)) {
    s = `_${s}`;
  }
  const clipped = sliceCodePoints(s, 96).replace(/[.\s]+$/g, '');
  return clipped || fallback;
}

function assertContainedPath(baseDir, candidatePath) {
  const resolvedBase = path.resolve(baseDir);
  const resolvedCandidate = path.resolve(candidatePath);
  const rel = path.relative(resolvedBase, resolvedCandidate);
  if (!rel || rel === '.' || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new Error(`非法导出路径（越界拦截）：${candidatePath}`);
  }
  return resolvedCandidate;
}

let cachedPdfjs = null;
let cachedPdfjsPaths = null;

async function getPdfjs() {
  if (!cachedPdfjs) {
    cachedPdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const pkgDir = path.dirname(require.resolve('pdfjs-dist/package.json'));
    cachedPdfjsPaths = {
      cMapUrl: `${pathToFileURL(path.join(pkgDir, 'cmaps')).href}/`,
      standardFontDataUrl: `${pathToFileURL(path.join(pkgDir, 'standard_fonts')).href}/`,
    };
  }
  return { pdfjs: cachedPdfjs, ...cachedPdfjsPaths };
}

function reconstructPdfLines(items) {
  const lines = [];
  let line = '';
  let lastY = null;
  for (const item of Array.isArray(items) ? items : []) {
    const str = typeof item?.str === 'string' ? item.str : '';
    const y = Array.isArray(item?.transform) ? Number(item.transform[5]) : null;
    if (lastY !== null && y !== null && Math.abs(y - lastY) > 2) {
      if (line.trim()) lines.push(line.trim());
      line = '';
    }
    line += str;
    if (item?.hasEOL) {
      if (line.trim()) lines.push(line.trim());
      line = '';
      lastY = null;
    } else if (y !== null) {
      lastY = y;
    }
  }
  if (line.trim()) lines.push(line.trim());
  return lines.join('\n');
}

async function extractPdfSource(file, tools, signal) {
  if (signal?.aborted) throw new Error('已取消');
  const stem = file.name.replace(/\.[^.]+$/, '') || file.name;
  const pageTexts = [];
  const warnings = [];

  if (typeof tools?.openPdf === 'function') {
    const pdf = await tools.openPdf(file.path);
    try {
      const total = Math.min(Number(pdf.pages) || 0, MAX_PDF_BLUEPRINT_PAGES);
      for (let p = 1; p <= total; p++) {
        if (signal?.aborted) throw new Error('已取消');
        if (typeof pdf.text !== 'function') break;
        const raw = unifyRadicals(String((await pdf.text(p)) ?? '')).trim();
        if (signal?.aborted) throw new Error('已取消');
        const body = pdfBodyText(raw, p, pdf.pages, file.name);
        if (body) pageTexts.push({ page: p, text: body });
      }
      if ((Number(pdf.pages) || 0) > total) {
        warnings.push(`仅提炼前 ${total} 页（共 ${pdf.pages} 页）`);
      }
    } finally {
      if (typeof pdf?.close === 'function') await pdf.close();
    }
  } else {
    const { pdfjs, cMapUrl, standardFontDataUrl } = await getPdfjs();
    if (signal?.aborted) throw new Error('已取消');
    const data = new Uint8Array(fs.readFileSync(file.path));
    const task = pdfjs.getDocument({
      data,
      cMapUrl,
      cMapPacked: true,
      standardFontDataUrl,
      useSystemFonts: true,
      disableFontFace: true,
      useWorkerFetch: false,
      isEvalSupported: false,
      verbosity: 0,
    });
    let doc = null;
    try {
      doc = await task.promise;
      if (signal?.aborted) throw new Error('已取消');
      const total = Math.min(Number(doc.numPages) || 0, MAX_PDF_BLUEPRINT_PAGES);
      for (let p = 1; p <= total; p++) {
        if (signal?.aborted) throw new Error('已取消');
        const page = await doc.getPage(p);
        const content = await page.getTextContent();
        if (signal?.aborted) throw new Error('已取消');
        const raw = unifyRadicals(reconstructPdfLines(content.items)).trim();
        const body = pdfBodyText(raw, p, doc.numPages, file.name);
        if (body) pageTexts.push({ page: p, text: body });
      }
      if ((Number(doc.numPages) || 0) > total) {
        warnings.push(`仅提炼前 ${total} 页（共 ${doc.numPages} 页）`);
      }
    } finally {
      try { await doc?.cleanup?.(); } catch { /* ignore cleanup error */ }
      try { await task?.destroy?.(); } catch { /* ignore destroy error */ }
    }
  }

  if (!pageTexts.length) {
    warnings.push('PDF 未检测到可提取文本（可能为纯扫描件），建议转为图片页展示');
    return {
      path: file.path,
      name: file.name,
      kind: 'pdf',
      title: stem,
      sections: [],
      warnings,
      excerpt: warnings[0],
    };
  }

  const combined = pageTexts.map((p) => p.text).join('\n\n');
  const outline = outlineFromText(combined, file.name);
  return {
    path: file.path,
    name: file.name,
    kind: 'pdf',
    title: outline.title || stem,
    sections: outline.sections,
    warnings,
    excerpt: sliceCodePoints(combined.replace(/\s+/g, ' ').trim(), 240),
  };
}

async function extractSheetSource(file) {
  const stem = file.name.replace(/\.[^.]+$/, '') || file.name;
  const sheets = [];

  if (file.ext === 'xlsx' || /\.xlsx$/i.test(file.path)) {
    const workbook = await readXlsx(fs.readFileSync(file.path), { formatPercent: true });
    for (const sh of workbook) {
      if (sh.hidden) continue;
      if (!hasVisibleCell(sh.rows)) continue;
      const fitted = fitTable(sh.rows);
      if (fitted.rows.length >= 2 && hasVisibleCell(fitted.rows) && hasVisibleCell(fitted.rows.slice(1))) {
        sheets.push({
          name: sh.name || stem,
          headers: fitted.rows[0].map((v) => String(v ?? '')),
          rows: fitted.rows.slice(1).map((r) => r.map((v) => String(v ?? ''))),
        });
      }
    }
  } else {
    const raw = readText(file.path);
    const delim = (file.ext === 'tsv' || /\.tsv$/i.test(file.path)) ? '\t' : detectDelimiter(raw);
    const fitted = fitTable(parseCsv(raw, delim));
    if (fitted.rows.length >= 2 && hasVisibleCell(fitted.rows) && hasVisibleCell(fitted.rows.slice(1))) {
      sheets.push({
        name: stem,
        headers: fitted.rows[0].map((v) => String(v ?? '')),
        rows: fitted.rows.slice(1).map((r) => r.map((v) => String(v ?? ''))),
      });
    }
  }

  return {
    path: file.path,
    name: file.name,
    kind: 'sheet',
    title: stem,
    sheets,
    warnings: sheets.length ? [] : ['表格文件为空或缺少有效数据行'],
  };
}

function parseWebpSize(buf) {
  if (buf.length < 30 || buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WEBP') {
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

function extractImageSource(file) {
  const stem = file.name.replace(/\.[^.]+$/, '') || file.name;
  const stat = fs.statSync(file.path);
  if (stat.size > MAX_LOCAL_IMAGE_BYTES) {
    throw new Error(`图片文件超过 50MB 上限：${file.name}`);
  }
  const buf = fs.readFileSync(file.path);
  const direct = readDirectImage(buf);
  const sniffed = sniff(buf);
  const meta = direct
    ? { w: direct.w, h: direct.h, mime: direct.mime }
    : (sniffed.type === 'webp'
      ? { ...(parseWebpSize(buf) || { w: 1280, h: 720 }), mime: 'image/webp' }
      : { w: 1280, h: 720, mime: sniffed.type ? `image/${sniffed.type}` : 'image/png' });
  return {
    path: file.path,
    name: file.name,
    kind: 'image',
    title: stem,
    imagePath: file.path,
    caption: stem,
    imageMeta: meta,
  };
}

async function extractMultiModalSources(rawFiles, tools, signal) {
  const rawPaths = [];
  for (const item of Array.isArray(rawFiles) ? rawFiles : []) {
    if (typeof item === 'string' && item.trim()) rawPaths.push(item.trim());
    else if (item && typeof item === 'object' && typeof item.path === 'string' && item.path.trim()) {
      rawPaths.push(item.path.trim());
    }
  }
  const described = describeFiles(rawPaths).filter((f) => {
    try { return fs.statSync(f.path).isFile(); } catch { return false; }
  });

  const sources = [];
  for (const file of described) {
    if (signal?.aborted) throw new Error('已取消');
    try {
      if (file.kind === 'word' || file.kind === 'markdown' || file.kind === 'text') {
        const outline = await outlineOf(file.path);
        sources.push({
          path: file.path,
          name: file.name,
          kind: file.kind,
          title: outline.title,
          sections: outline.sections,
        });
      } else if (file.kind === 'pdf') {
        sources.push(await extractPdfSource(file, tools, signal));
      } else if (file.kind === 'sheet') {
        sources.push(await extractSheetSource(file));
      } else if (file.kind === 'image') {
        sources.push(extractImageSource(file));
      } else {
        // Attempt plain text read for unknown text-like extensions
        const raw = readText(file.path);
        if (raw && raw.trim()) {
          const outline = outlineFromText(raw, file.name);
          sources.push({
            path: file.path,
            name: file.name,
            kind: 'text',
            title: outline.title,
            sections: outline.sections,
          });
        }
      }
    } catch (err) {
      if (signal?.aborted) throw new Error('已取消');
      sources.push({
        path: file.path,
        name: file.name,
        kind: file.kind,
        title: file.name.replace(/\.[^.]+$/, '') || file.name,
        sections: [],
        warnings: [`读取失败：${String(err?.message ?? err).slice(0, 120)}`],
      });
    }
  }
  return sources;
}

async function polishDraftWithLlm(blueprint, complete, signal) {
  if (typeof complete !== 'function' || signal?.aborted) return blueprint;
  const editableSlides = blueprint.slides
    .filter((s) => s.enabled !== false && (s.layout === 'pillars' || s.layout === 'bento'))
    .slice(0, 6);
  const system = '你是资深中文演示文稿策划师。请优化文稿封面主副标题与文本页标题，使其更具高管汇报冲击力。严格返回 JSON：{"title":"<=28字","subtitle":"<=48字","slides":[{"id":"...","title":"<=24字"}]}，不要杜撰数据。';
  const prompt = sliceCodePoints(JSON.stringify({
    title: blueprint.title,
    subtitle: blueprint.subtitle,
    audience: blueprint.audience,
    slides: editableSlides.map((s) => ({ id: s.id, title: s.title, points: (s.points || []).slice(0, 3) })),
  }), 2200);

  try {
    const raw = await complete({ system, prompt, signal });
    if (!raw || signal?.aborted) return blueprint;
    const parsed = extractFirstJsonValue(raw);
    if (!parsed || typeof parsed !== 'object') return blueprint;

    const patches = [];
    if (typeof parsed.title === 'string' && parsed.title.trim()) {
      patches.push({
        op: 'setDeckMeta',
        title: sliceCodePoints(parsed.title.trim(), 60),
        ...(typeof parsed.subtitle === 'string' && parsed.subtitle.trim()
          ? { subtitle: sliceCodePoints(parsed.subtitle.trim(), 120) }
          : {}),
      });
    }
    if (Array.isArray(parsed.slides)) {
      const validIds = new Set(editableSlides.map((s) => s.id));
      for (const item of parsed.slides) {
        if (!item || !validIds.has(item.id)) continue;
        const patch = {};
        if (typeof item.title === 'string' && item.title.trim()) {
          patch.title = sliceCodePoints(item.title.trim(), 48);
        }
        if (Object.keys(patch).length) patches.push({ op: 'updateSlide', slideId: item.id, patch });
      }
    }
    if (!patches.length) return blueprint;
    const applied = applyBlueprintPatch(blueprint, patches);
    // Keep draft initial revision at 1 so user starts cleanly at rev 1
    applied.blueprint.revision = 1;
    return applied.blueprint;
  } catch {
    return blueprint;
  }
}

export class PptStudioService {
  #sessions = new Map();

  constructor({
    documentsDir = '',
    tools = {},
    complete = null,
    maxSessions = 24,
    maxUndo = 25,
  } = {}) {
    this.documentsDir = String(documentsDir || '');
    this.tools = tools && typeof tools === 'object' ? tools : {};
    this.defaultComplete = typeof complete === 'function' ? complete : null;
    this.maxSessions = Math.max(2, Number(maxSessions) || 24);
    this.maxUndo = Math.max(1, Number(maxUndo) || 25);
  }

  #touchSession(blueprintId) {
    const id = typeof blueprintId === 'string' ? blueprintId : blueprintId?.blueprintId;
    if (!id) return null;
    const session = this.#sessions.get(id) || null;
    if (session) {
      session.updatedAt = Date.now();
      // O(1) true LRU refresh via Map insertion order
      this.#sessions.delete(id);
      this.#sessions.set(id, session);
    }
    return session;
  }

  #evictIfNeeded() {
    while (this.#sessions.size > this.maxSessions) {
      const oldestId = this.#sessions.keys().next().value;
      if (oldestId !== undefined) this.#sessions.delete(oldestId);
      else break;
    }
  }

  #resolveOutputDir(outputDir, blueprint) {
    if (outputDir && typeof outputDir === 'string') {
      fs.mkdirSync(outputDir, { recursive: true });
      return outputDir;
    }
    const firstFile = (blueprint.sourceFiles || []).find((f) => f?.path && fs.existsSync(f.path));
    if (firstFile) {
      const dir = path.dirname(firstFile.path);
      try {
        fs.accessSync(dir, fs.constants.W_OK);
        return dir;
      } catch { /* fall through to fallbackDir */ }
    }
    const fallback = this.documentsDir
      ? path.join(this.documentsDir, 'Zhidian')
      : os.tmpdir();
    fs.mkdirSync(fallback, { recursive: true });
    return fallback;
  }

  async draft({ files = [], template, audience = 'executive', preset = 'default', title, extraSlides = [], complete, signal } = {}) {
    try {
      const sources = await extractMultiModalSources(files, this.tools, signal);
      const hasExtras = Array.isArray(extraSlides) && extraSlides.length > 0;
      if (!sources.length && !hasExtras) {
        return { ok: false, error: '未找到可用的本地文件或幻灯片素材。' };
      }

      let bp = synthesizeBlueprint(sources, { template, audience, preset, title, extraSlides });
      const completeFn = typeof complete === 'function' ? complete : this.defaultComplete;
      if (completeFn) {
        bp = await polishDraftWithLlm(bp, completeFn, signal);
      }

      const history = createBlueprintHistory(bp, this.maxUndo);
      const now = Date.now();
      this.#sessions.set(bp.id, {
        id: bp.id,
        history,
        lastExportPath: null,
        createdAt: now,
        updatedAt: now,
      });
      this.#evictIfNeeded();
      return { ok: true, blueprint: history.current() };
    } catch (err) {
      return { ok: false, error: String(err?.message ?? err) || '生成 PPT 蓝图失败' };
    }
  }

  async refine({ blueprintId, instruction, patch, complete, signal } = {}) {
    const session = this.#touchSession(blueprintId);
    if (!session) return { ok: false, error: '未找到对应的 PPT 蓝图会话。' };

    const curr = session.history.current();
    let patchesToApply = [];

    if (patch && (Array.isArray(patch) ? patch.length > 0 : typeof patch === 'object')) {
      patchesToApply = Array.isArray(patch) ? patch : [patch];
    } else if (typeof instruction === 'string' && instruction.trim()) {
      patchesToApply = parseBlueprintInstruction(instruction, curr);
      if (!patchesToApply.length) {
        const completeFn = typeof complete === 'function' ? complete : this.defaultComplete;
        if (completeFn) {
          try {
            const promptPack = buildBlueprintPatchPrompt(curr, instruction);
            const raw = await completeFn({ ...promptPack, signal });
            if (raw && !signal?.aborted) {
              patchesToApply = parseLlmBlueprintPatches(raw, curr);
            }
          } catch {
            patchesToApply = [];
          }
        }
      }
    }

    if (!patchesToApply.length) {
      return { ok: false, error: '未识别到可执行的修改指令，请指定页码、版式或主题。' };
    }

    const res = applyBlueprintPatch(curr, patchesToApply);
    if (res.appliedCount <= 0) {
      return { ok: false, error: '当前修改未产生有效变更（可能已是目标状态或受安全限制）。' };
    }

    const committed = session.history.commit(res.blueprint);
    return {
      ok: true,
      blueprint: committed,
      diffSummary: res.diffSummary || '已更新蓝图',
    };
  }

  async audit({ blueprintId, complete, signal } = {}) {
    const session = this.#touchSession(blueprintId);
    if (!session) return { ok: false, error: '未找到对应的 PPT 蓝图会话。' };

    const curr = session.history.current();
    const base = auditBlueprint(curr);
    const completeFn = typeof complete === 'function' ? complete : this.defaultComplete;
    const finalAudit = completeFn
      ? await refineAuditWithLlm(base, curr, { complete: completeFn, signal })
      : { ...base, refinedByModel: false };

    return {
      ok: true,
      scoreBefore: finalAudit.scoreBefore,
      scoreAfterProjected: finalAudit.scoreAfterProjected,
      breakdown: finalAudit.breakdown,
      suggestions: finalAudit.suggestions,
      refinedByModel: Boolean(finalAudit.refinedByModel),
    };
  }

  attachImage({ blueprintId, slideId, imagePath, caption } = {}) {
    const session = this.#touchSession(blueprintId);
    if (!session) return { ok: false, error: '未找到对应的 PPT 蓝图会话。' };

    const rawPath = String(imagePath || '').trim();
    if (!rawPath) return { ok: false, error: '未提供图片路径。' };
    const isDataUrl = /^data:image\/[a-z0-9+.-]+;base64,/i.test(rawPath);
    if (!isDataUrl) {
      let okFile = false;
      try { okFile = fs.statSync(rawPath).isFile(); } catch { okFile = false; }
      if (!okFile) return { ok: false, error: `图片文件不存在或不可读取：${rawPath}` };
    }

    const curr = session.history.current();
    const res = applyBlueprintPatch(curr, {
      op: 'attachImage',
      ...(slideId ? { slideId } : {}),
      imagePath: rawPath,
      ...(caption ? { imageCaption: String(caption) } : {}),
    });
    if (res.appliedCount <= 0) return { ok: false, error: '未能插入图片到当前蓝图。' };

    const committed = session.history.commit(res.blueprint);
    return { ok: true, blueprint: committed };
  }

  appendSlides({ blueprintId, slides = [], sourceFiles = [] } = {}) {
    const session = this.#touchSession(blueprintId);
    if (!session) return { ok: false, error: '未找到对应的 PPT 蓝图会话。' };
    if (!Array.isArray(slides) || !slides.length) {
      return { ok: false, error: '没有可追加的幻灯片数据。' };
    }

    const curr = session.history.current();
    const res = applyBlueprintPatch(curr, {
      op: 'appendSlides',
      slides,
      sourceFiles: Array.isArray(sourceFiles) ? sourceFiles : [],
    });
    if (res.appliedCount <= 0) return { ok: false, error: '追加幻灯片失败。' };

    const committed = session.history.commit(res.blueprint);
    return { ok: true, blueprint: committed };
  }

  undo({ blueprintId } = {}) {
    const session = this.#touchSession(blueprintId);
    if (!session) return { ok: false, error: '未找到对应的 PPT 蓝图会话。' };
    const restored = session.history.undo();
    if (!restored) return { ok: false, error: '当前没有可撤销的修改。' };
    return { ok: true, blueprint: restored };
  }

  get(arg) {
    const session = this.#touchSession(arg);
    return session ? session.history.current() : null;
  }

  close(arg) {
    const id = typeof arg === 'string' ? arg : arg?.blueprintId;
    return id ? this.#sessions.delete(id) : false;
  }

  async exportPptx({ blueprintId, outputDir, signal, defaultStem = '演示文稿', defaultSuffix = '-演示文稿' } = {}) {
    const session = this.#touchSession(blueprintId);
    if (!session) return { ok: false, error: '未找到对应的 PPT 蓝图会话。' };

    try {
      const curr = session.history.current();
      const dir = this.#resolveOutputDir(outputDir, curr);
      const rawTitle = String(curr.title || '').trim();
      const rawName = rawTitle && rawTitle !== '演示文稿' && rawTitle !== defaultStem
        ? rawTitle
        : (curr.sourceFiles.length ? resultName(curr.sourceFiles, defaultSuffix, 'pptx') : defaultStem);
      const safeStem = sanitizeExportStem(rawName, defaultStem);
      const fileName = `${safeStem}.pptx`;

      const compiled = await blueprintToPptx(curr, this.tools, { signal });

      // Atomic non-overwriting write with strict sanitization & path-containment assertion
      let writtenPath = '';
      for (let attempt = 0; attempt < 5; attempt++) {
        const candidate = assertContainedPath(dir, freePath(dir, fileName));
        try {
          fs.writeFileSync(candidate, compiled.buffer, { flag: 'wx' });
          writtenPath = candidate;
          break;
        } catch (err) {
          if (err?.code !== 'EEXIST') throw err;
        }
      }
      if (!writtenPath) {
        for (let extra = 0; extra < 16; extra++) {
          const uniq = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${extra ? `-${extra}` : ''}`;
          const candidate = assertContainedPath(dir, freePath(dir, `${safeStem}-${uniq}.pptx`));
          try {
            fs.writeFileSync(candidate, compiled.buffer, { flag: 'wx' });
            writtenPath = candidate;
            break;
          } catch (err) {
            if (err?.code !== 'EEXIST') throw err;
          }
        }
        if (!writtenPath) throw new Error('导出文件名冲突，请更换输出目录后重试');
      }

      const inspection = await inspectPptx(compiled.buffer);
      // Session intentionally persists after export so Image/Sheet/Diff handoffs & re-theming work!
      session.lastExportPath = writtenPath;
      this.#touchSession(session.id);

      return {
        ok: true,
        path: writtenPath,
        slides: inspection.slideCount,
        charts: inspection.charts.length,
        media: inspection.media.length,
        inspection,
      };
    } catch (err) {
      return { ok: false, error: String(err?.message ?? err) || '导出 PPTX 失败' };
    }
  }
}
