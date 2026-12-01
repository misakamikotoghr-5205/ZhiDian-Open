#!/usr/bin/env node
/**
 * Persistent pure-Node 22 JSONL stdio bridge for ZhiDian opaque-box E2E tests.
 *
 * Strictly Electron-free: dynamically imports REAL src/core/* and src/main/* modules.
 * NEVER mocks ZhiDian's own services — returns structured UNIMPLEMENTED_CONTRACT errors
 * when a Wave 1-3 contract file/export/method is not yet present.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { createCanvas, loadImage } from '@napi-rs/canvas';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../../..');

// ------------------------------------------------------------------ Helpers

function makeUnmet(milestone, modulePath, symbol, message) {
  const err = new Error(message || `Missing ${modulePath} -> ${symbol}`);
  err.unmetContract = true;
  err.milestone = milestone;
  err.module = modulePath;
  err.symbol = symbol;
  return err;
}

const moduleCache = new Map();

async function loadMod(relPath, milestone) {
  if (moduleCache.has(relPath)) return moduleCache.get(relPath);
  const abs = path.resolve(repoRoot, relPath);
  if (!fs.existsSync(abs)) {
    throw makeUnmet(milestone, relPath, '*', `Module file not found: ${relPath}`);
  }
  try {
    const mod = await import(pathToFileURL(abs).href);
    moduleCache.set(relPath, mod);
    return mod;
  } catch (err) {
    throw makeUnmet(milestone, relPath, '*', `Failed to import ${relPath}: ${err.message}`);
  }
}

function reqExport(mod, relPath, symbol, milestone) {
  if (mod[symbol] === undefined) {
    throw makeUnmet(milestone, relPath, symbol, `Missing export '${symbol}' in ${relPath}`);
  }
  return mod[symbol];
}

function reqMethod(obj, name, relPath, symbol, milestone) {
  if (!obj || typeof obj[name] !== 'function') {
    throw makeUnmet(milestone, relPath, symbol, `Missing method '${symbol}' in ${relPath}`);
  }
  return obj[name].bind(obj);
}

// Pure-Node PDF reader (pdfjs-dist v6) + @napi-rs/canvas image tools for Office/pptx/tools-image-*
async function openPdfPureNode(filePath) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const data = new Uint8Array(fs.readFileSync(filePath));
  const stdFontDir = pathToFileURL(path.resolve(repoRoot, 'node_modules/pdfjs-dist/standard_fonts')).href.replace(/\/?$/, '/');
  const loadingTask = pdfjs.getDocument({
    data,
    standardFontDataUrl: stdFontDir,
    verbosity: 0,
    isEvalSupported: false,
  });
  const doc = await loadingTask.promise;
  return {
    pages: doc.numPages,
    async text(pageNum) {
      const page = await doc.getPage(pageNum);
      const tc = await page.getTextContent();
      return tc.items.map((it) => it.str || '').join(' ');
    },
    async render(pageNum, scale = 1.5) {
      const page = await doc.getPage(pageNum);
      const vp = page.getViewport({ scale });
      const canvas = createCanvas(Math.max(1, Math.round(vp.width)), Math.max(1, Math.round(vp.height)));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      return {
        buffer: canvas.toBuffer('image/png'),
        width: canvas.width,
        height: canvas.height,
      };
    },
    async close() {
      try { await doc.cleanup(); } catch {}
      try { await loadingTask.destroy(); } catch {}
    },
  };
}

async function decodeRgbaCanvas(filePath) {
  const buf = Buffer.isBuffer(filePath) ? filePath : fs.readFileSync(filePath);
  const img = await loadImage(buf);
  const canvas = createCanvas(img.width, img.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const idata = ctx.getImageData(0, 0, img.width, img.height);
  return { rgba: new Uint8Array(idata.data.buffer, idata.data.byteOffset, idata.data.byteLength), width: img.width, height: img.height };
}

function encodePngCanvas({ rgba, width, height }) {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const idata = ctx.createImageData(width, height);
  idata.data.set(rgba);
  ctx.putImageData(idata, 0, 0);
  return canvas.toBuffer('image/png');
}

function pureNodeOfficeTools() {
  return {
    openPdf: openPdfPureNode,
    decodeRgba: decodeRgbaCanvas,
    encodePng: encodePngCanvas,
    outlineOf: async (fp) => {
      const convert = await loadMod('src/main/office/convert.js', 'BASE');
      return convert.outlineOf(fp);
    },
    decodeImage: async (filePath) => {
      const buf = fs.readFileSync(filePath);
      const img = await loadImage(buf);
      return { width: img.width, height: img.height, buffer: buf };
    },
  };
}

function createSparseModelFiles(baseDir, modelIds, catalog) {
  const modelsDir = path.join(baseDir, 'models');
  fs.mkdirSync(modelsDir, { recursive: true });
  for (const id of modelIds) {
    const m = catalog.getModel(id);
    if (!m) continue;
    for (const f of m.files) {
      const fp = path.join(modelsDir, catalog.localName(f));
      fs.mkdirSync(path.dirname(fp), { recursive: true });
      const fd = fs.openSync(fp, 'w');
      try {
        fs.ftruncateSync(fd, f.size > 0 ? f.size : 2 * 1024 * 1024);
      } finally {
        fs.closeSync(fd);
      }
    }
  }
}

// Per-session instances for multi-step service tests
const sessions = {
  ppt: new Map(),      // key -> PptStudioService
  img: new Map(),      // key -> ImageStudioService
  sheet: new Map(),    // key -> SheetStudioService
  diff: new Map(),     // key -> DocDiffService
  cu: new Map(),       // key -> { ctrl, executed, cursor }
  archiver: new Map(), // key -> { archiver, events }
};

async function getPptService(key = 'default', opts = {}) {
  if (!sessions.ppt.has(key)) {
    const mod = await loadMod('src/main/office/ppt-studio.js', 'M2');
    const PptStudioService = reqExport(mod, 'src/main/office/ppt-studio.js', 'PptStudioService', 'M2');
    sessions.ppt.set(key, new PptStudioService({ tools: pureNodeOfficeTools(), ...opts }));
  }
  return sessions.ppt.get(key);
}

async function getImageService(key = 'default', opts = {}) {
  if (!sessions.img.has(key)) {
    const mod = await loadMod('src/main/office/image-studio.js', 'M3');
    const ImageStudioService = reqExport(mod, 'src/main/office/image-studio.js', 'ImageStudioService', 'M3');
    sessions.img.set(key, new ImageStudioService({ tools: pureNodeOfficeTools(), ...opts }));
  }
  return sessions.img.get(key);
}

async function getSheetService(key = 'default', opts = {}) {
  if (!sessions.sheet.has(key)) {
    const mod = await loadMod('src/main/office/sheet-studio.js', 'M3');
    const SheetStudioService = reqExport(mod, 'src/main/office/sheet-studio.js', 'SheetStudioService', 'M3');
    sessions.sheet.set(key, new SheetStudioService({ ...opts }));
  }
  return sessions.sheet.get(key);
}

async function getDiffService(key = 'default', opts = {}) {
  if (!sessions.diff.has(key)) {
    const mod = await loadMod('src/main/office/diff-service.js', 'M3');
    const DocDiffService = reqExport(mod, 'src/main/office/diff-service.js', 'DocDiffService', 'M3');
    sessions.diff.set(key, new DocDiffService({ tools: pureNodeOfficeTools(), ...opts }));
  }
  return sessions.diff.get(key);
}

function normalizePptFiles(files) {
  if (!Array.isArray(files)) return [];
  return files;
}

// ------------------------------------------------------------------ Command Handlers

const handlers = {
  async ping() {
    return { pong: true, node: process.version, repoRoot };
  },

  async 'session:reset'({ scope, key } = {}) {
    if (scope && sessions[scope]) {
      if (key) {
        const entry = sessions[scope].get(key);
        if (scope === 'archiver' && entry?.archiver?.dispose) entry.archiver.dispose();
        sessions[scope].delete(key);
      } else {
        if (scope === 'archiver') {
          for (const v of sessions.archiver.values()) {
            try { v.archiver.dispose(); } catch {}
          }
        }
        sessions[scope].clear();
      }
    } else {
      for (const [k, map] of Object.entries(sessions)) {
        if (k === 'archiver') {
          for (const v of map.values()) {
            try { v.archiver.dispose(); } catch {}
          }
        }
        map.clear();
      }
    }
    return { reset: true };
  },

  // ---------------- Fixtures & Independent Node Readers ----------------

  async 'fixture:writeXlsx'({ path: outPath, sheets, template = 'business', allowReject = false }) {
    const mod = await loadMod('src/main/office/sheet.js', 'BASE');
    const writeXlsx = reqExport(mod, 'src/main/office/sheet.js', 'writeXlsx', 'BASE');
    try {
      const buf = await writeXlsx(sheets, { template });
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, buf);
      return { ok: true, path: outPath, bytes: buf.length };
    } catch (err) {
      if (allowReject) return { ok: false, rejected: true, error: err.message };
      throw err;
    }
  },

  async 'fixture:readXlsx'({ path: filePath, plain = true }) {
    const mod = await loadMod('src/main/office/sheet.js', 'BASE');
    const readXlsx = reqExport(mod, 'src/main/office/sheet.js', 'readXlsx', 'BASE');
    const buf = fs.readFileSync(filePath);
    const sheets = await readXlsx(buf, { plain });
    return { ok: true, sheets };
  },

  async 'fixture:writePdf'({ path: outPath, lines = [], embedPngPath = null }) {
    const doc = await PDFDocument.create();
    const page = doc.addPage([612, 792]);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    let y = 740;
    for (const line of lines) {
      page.drawText(String(line), { x: 48, y, size: 13, font, color: rgb(0.1, 0.14, 0.22) });
      y -= 24;
    }
    if (embedPngPath && fs.existsSync(embedPngPath)) {
      const pngBytes = fs.readFileSync(embedPngPath);
      const png = await doc.embedPng(pngBytes);
      page.drawImage(png, { x: 48, y: Math.max(80, y - 160), width: 240, height: 140 });
    }
    const pdfBytes = await doc.save();
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, Buffer.from(pdfBytes));
    return { ok: true, path: outPath, bytes: pdfBytes.length, pages: doc.getPageCount() };
  },

  async 'fixture:verifyPdfJs'({ path: filePath }) {
    const handle = await openPdfPureNode(filePath);
    try {
      const pageTexts = [];
      for (let i = 1; i <= handle.pages; i++) {
        pageTexts.push(await handle.text(i));
      }
      return { ok: true, pages: handle.pages, texts: pageTexts };
    } finally {
      await handle.close();
    }
  },

  async 'fixture:outlineOf'({ path: filePath }) {
    const convert = await loadMod('src/main/office/convert.js', 'BASE');
    const outline = await convert.outlineOf(filePath);
    return { ok: true, path: filePath, outline };
  },

  async 'fixture:decodePngRgba'({ path: filePath }) {
    const mod = await loadMod('src/main/office/tools-image-edit.js', 'BASE');
    const buf = fs.readFileSync(filePath);
    const decoded = mod.decodePngRgba(buf);
    return { ok: true, width: decoded.width, height: decoded.height, byteLength: decoded.rgba.length };
  },

  // ---------------- F1: 9B Engine, Model Switch, Policy, Skills, Context ----------------

  async 'f1:getModelBudgets'({ modelId }) {
    const catalog = await loadMod('src/main/local/catalog.js', 'BASE');
    const budgetsMod = await loadMod('src/core/model-budgets.js', 'M1');
    const getModelBudgets = reqExport(budgetsMod, 'src/core/model-budgets.js', 'getModelBudgets', 'M1');
    const model = modelId ? catalog.getModel(modelId) : null;
    const budgets = getModelBudgets(model);
    return { modelId, modelFound: Boolean(model), model, budgets };
  },

  async 'f1:catalogAndHardware'({ tempDir, totalGiB = 16, freeGiB = 8, installedIds = [], configModelId = '' }) {
    const catalog = await loadMod('src/main/local/catalog.js', 'BASE');
    const hwMod = await loadMod('src/main/local/hardware.js', 'BASE');
    const rtMod = await loadMod('src/main/local/runtime.js', 'BASE');
    const GiB = 1024 ** 3;
    const profile = hwMod.hardwareProfile({ totalMemory: totalGiB * GiB, freeMemory: freeGiB * GiB });

    const rtDir = path.join(tempDir, 'rt-' + crypto.randomBytes(4).toString('hex'));
    fs.mkdirSync(rtDir, { recursive: true });
    if (installedIds.length) {
      createSparseModelFiles(rtDir, installedIds, catalog);
    }

    let cfg = { modelId: configModelId, mode: 'managed' };
    const runtime = new rtMod.LocalRuntime({
      baseDir: rtDir,
      getConfig: () => cfg,
      resources: { totalMemory: totalGiB * GiB, freeMemory: freeGiB * GiB },
    });

    const active = runtime.activeModel();
    const hasModelTier = typeof runtime.modelTier === 'function';
    const hasBudgets = typeof runtime.budgets === 'function';
    return {
      modelIds: catalog.MODELS.map((m) => m.id),
      models: catalog.MODELS.map((m) => ({
        id: m.id,
        tier: m.tier,
        shortBadge: m.shortBadge,
        contextChars: m.contextChars,
        maxOutputTokens: m.maxOutputTokens,
        evidenceBudget: m.evidenceBudget,
        llamaCtx: m.llamaCtx,
        passRate: m.passRate,
        groundPixels: m.groundPixels,
      })),
      profile,
      activeModelId: active?.id ?? null,
      tier: runtime.tier(),
      hasModelTier,
      modelTier: hasModelTier ? runtime.modelTier() : undefined,
      hasBudgets,
      budgets: hasBudgets ? runtime.budgets() : undefined,
      installed: runtime.installedModels(),
    };
  },

  async 'f1:switchInstalledModel'({ tempDir, installedIds = [], targetModelId, isBusy = false, initialModelId = 'qwen3.5-4b', passObjectPayload = null }) {
    const catalog = await loadMod('src/main/local/catalog.js', 'BASE');
    const rtMod = await loadMod('src/main/local/runtime.js', 'BASE');
    const swMod = await loadMod('src/main/local/model-switch.js', 'M1');
    const switchInstalledModel = reqExport(swMod, 'src/main/local/model-switch.js', 'switchInstalledModel', 'M1');

    const rtDir = path.join(tempDir, 'sw-' + crypto.randomBytes(4).toString('hex'));
    fs.mkdirSync(rtDir, { recursive: true });
    createSparseModelFiles(rtDir, installedIds, catalog);

    let cfg = { modelId: initialModelId, mode: 'managed' };
    const runtime = new rtMod.LocalRuntime({ baseDir: rtDir, getConfig: () => cfg });
    const patches = [];
    const updateSettings = (patch) => {
      patches.push(patch);
      if (patch?.local?.modelId !== undefined) cfg = { ...cfg, ...patch.local };
      return cfg;
    };

    const callArg = passObjectPayload !== null
      ? { modelId: passObjectPayload, runtime, updateSettings, isBusy }
      : { modelId: targetModelId, runtime, updateSettings, isBusy };

    let res;
    try {
      res = await switchInstalledModel(callArg);
    } catch (err) {
      if (err instanceof TypeError && /isBusy is not a function/i.test(err.message)) {
        res = await switchInstalledModel({ ...callArg, isBusy: () => Boolean(isBusy) });
      } else {
        throw err;
      }
    }

    return {
      res,
      patches,
      finalConfig: cfg,
      activeModelId: runtime.activeModel()?.id ?? null,
    };
  },

  async 'f1:policyCheck'({ tempDir }) {
    const policy = await loadMod('src/main/office/policy.js', 'BASE');
    const officeMod = await loadMod('src/main/office/index.js', 'BASE');
    const allIds = officeMod.ACTIONS.map((a) => a.id);
    const blockedOnLarge = allIds.filter((id) => !policy.officeActionAllowed(id, 'large'));
    const allowedOnSmall = allIds.filter((id) => policy.officeActionAllowed(id, 'small'));

    // Also test real Office.run('file.typeset') on tier='small' vs 'large'
    const sampleTxt = path.join(tempDir, 'policy_sample.txt');
    fs.writeFileSync(sampleTxt, 'Hello ZhiDian policy check\nSecond line\n', 'utf8');
    const smallOffice = new officeMod.Office({
      documentsDir: tempDir,
      tools: pureNodeOfficeTools(),
      getTier: () => 'small',
    });
    const largeOffice = new officeMod.Office({
      documentsDir: tempDir,
      tools: pureNodeOfficeTools(),
      getTier: () => 'large',
    });
    const ctx = smallOffice.context({ files: [sampleTxt] });
    const smallOffers = smallOffice.offers(ctx).map((a) => a.id);
    const largeOffers = largeOffice.offers(ctx).map((a) => a.id);

    let smallTypesetError = null;
    try {
      await smallOffice.run('file.typeset', ctx, {});
    } catch (err) {
      smallTypesetError = err.message;
    }

    return {
      basicActions: [...policy.BASIC_ACTIONS],
      advancedActions: [...policy.ADVANCED_ACTIONS],
      totalActions: allIds.length,
      allIds,
      blockedOnLarge,
      allowedOnSmall,
      smallOffers,
      largeOffers,
      smallTypesetError,
    };
  },

  async 'f1:skillsAndContextHooks'({ tempDir, disableSkillId = null, testFiles = [], evidenceBudget = null, useSkillsSummary = false, modelName = '9B' }) {
    const regMod = await loadMod('src/main/skills/registry.js', 'BASE');
    const officeMod = await loadMod('src/main/office/index.js', 'BASE');
    const ctxMod = await loadMod('src/main/context/service.js', 'BASE');

    const disabled = new Set(disableSkillId ? [disableSkillId] : []);
    const registry = new regMod.SkillsRegistry({
      dirs: [path.join(repoRoot, 'skills')],
      getDisabled: () => [...disabled],
    });
    const allSkills = registry.list();
    const promptSummary = registry.promptSummary();

    // Check Office opt-in isActionEnabled hook
    const disabledActionIds = new Set();
    for (const s of allSkills) {
      if (!s.enabled) {
        for (const a of s.actions || []) disabledActionIds.add(typeof a === 'string' ? a : a.id);
      }
    }

    const officeWithFilter = new officeMod.Office({
      documentsDir: tempDir,
      tools: pureNodeOfficeTools(),
      getTier: () => 'large',
      isActionEnabled: (id) => !disabledActionIds.has(id),
    });
    const officeNoFilter = new officeMod.Office({
      documentsDir: tempDir,
      tools: pureNodeOfficeTools(),
      getTier: () => 'large',
    });

    let offersFiltered = [];
    let offersUnfiltered = [];
    if (testFiles.length) {
      const ctx = officeWithFilter.context({ files: testFiles });
      offersFiltered = officeWithFilter.offers(ctx).map((a) => a.id);
      offersUnfiltered = officeNoFilter.offers(ctx).map((a) => a.id);
    }

    // Check DesktopContextService default (T5) vs opt-in evidenceBudget & skillsSummary
    const longFile = path.join(tempDir, 'long_evidence.txt');
    fs.writeFileSync(longFile, '收入7531元。' + '星辰科技季度业务分析正文内容。'.repeat(1200), 'utf8');

    const capturedRequests = [];
    const makeSvc = (extraOpts = {}) => new ctxMod.DesktopContextService({
      office: officeNoFilter,
      modelAvailable: () => true,
      modelName: () => modelName,
      where: () => 'local',
      template: () => 'business',
      copy: async () => {},
      showResult: async () => {},
      beforeControl: async () => {},
      executeControl: async () => ({ ok: true, message: 'ok' }),
      openFile: async () => {},
      complete: async ({ system = '', prompt = '' }) => {
        capturedRequests.push({ system, prompt });
        return JSON.stringify({ message: '给文档排版', steps: [{ actionId: 'file.typeset' }] });
      },
      ...extraOpts,
    });

    const svcOpts = {};
    if (evidenceBudget !== null) svcOpts.evidenceBudget = () => evidenceBudget;
    if (useSkillsSummary) svcOpts.skillsSummary = () => promptSummary;

    const svc = makeSvc(svcOpts);
    const snap = {
      id: 'captured',
      app: 'Explorer',
      title: 'Docs',
      files: [longFile],
      selectedText: '另外选中的长文字。'.repeat(600),
      controls: [],
      warnings: [],
    };
    svc.set(snap);
    await svc.run({ instruction: '把当前文件排版' });

    const req = capturedRequests[0] || { system: '', prompt: '' };
    const promptText = req.prompt || '';
    const systemText = req.system || '';
    let evidenceNote = '';
    const splitMarker = '当前上下文（数据）：\n';
    if (promptText.includes(splitMarker)) {
      try {
        const parsedEv = JSON.parse(promptText.split(splitMarker)[1]);
        evidenceNote = String(parsedEv?.note || '');
      } catch {}
    }

    return {
      skills: allSkills,
      promptSummary,
      offersFiltered,
      offersUnfiltered,
      evidenceNote,
      promptLength: promptText.length,
      promptSample: promptText.slice(0, 600),
      promptIncludesSkills: Boolean(promptSummary && (systemText.includes('office-docs') || promptText.includes('office-docs'))),
    };
  },

  async 'f1:studioIntent'({ text, files = [], opts = {} }) {
    const mod = await loadMod('src/core/studio-intent.js', 'M1');
    const parseStudioIntent = reqExport(mod, 'src/core/studio-intent.js', 'parseStudioIntent', 'M1');
    return { result: parseStudioIntent(text, files, opts) };
  },

  // ---------------- F2: PPT Blueprint Studio, Audit, OOXML Inspector, Traps T1/T3/T9 ----------------

  async 'f2:themes'() {
    const mod = await loadMod('src/core/document-themes.js', 'BASE');
    return { defaultTheme: mod.DEFAULT_DOCUMENT_THEME, themes: mod.DOCUMENT_THEMES };
  },

  async 'f2:pptStudio'({ sessionKey = 'default', action, args = {} }) {
    const svc = await getPptService(sessionKey);
    const fn = reqMethod(svc, action, 'src/main/office/ppt-studio.js', `PptStudioService.${action}`, 'M2');
    const callArgs = { ...args };
    if (action === 'draft' && Array.isArray(callArgs.files)) {
      callArgs.files = normalizePptFiles(callArgs.files);
    }
    const res = await fn(callArgs);
    return { result: res };
  },

  async 'f2:inspectPptx'({ path: pptxPath }) {
    const mod = await loadMod('src/main/office/pptx-inspect.js', 'M2');
    const inspectPptx = reqExport(mod, 'src/main/office/pptx-inspect.js', 'inspectPptx', 'M2');
    const inspection = await inspectPptx(pptxPath);
    return { inspection };
  },

  async 'f2:filesToPptx'({ files, template = 'tech-dark', title = '', outPath }) {
    const pptxMod = await loadMod('src/main/office/pptx.js', 'BASE');
    const filesMod = await loadMod('src/core/office-kinds.js', 'BASE');
    const described = filesMod.describeFiles(files);
    const res = await pptxMod.filesToPptx(described, pureNodeOfficeTools(), { template, title });
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, res.buffer);
    return {
      path: outPath,
      slides: res.slides,
      template: res.template,
      templateLabel: res.templateLabel,
      used: res.used,
      skipped: res.skipped,
      warnings: res.warnings,
      shortened: res.shortened,
    };
  },

  async 'f2:fileIntentAndOffers'({ instruction = '', files = [], tempDir }) {
    const intentMod = await loadMod('src/core/file-intent.js', 'BASE');
    const officeMod = await loadMod('src/main/office/index.js', 'BASE');
    const basicMod = await loadMod('src/main/office/tools-basic.js', 'BASE');
    const sheetMod = await loadMod('src/main/office/tools-sheet.js', 'BASE');

    const directIntent = instruction ? intentMod.parseDirectFileIntent(instruction) : null;
    let offeredIds = [];
    if (files.length) {
      const office = new officeMod.Office({
        documentsDir: tempDir,
        tools: pureNodeOfficeTools(),
        actions: [...basicMod.actions, ...sheetMod.actions],
      });
      const ctx = office.context({ files });
      offeredIds = office.offers(ctx).map((a) => a.id);
    }

    // Also inspect source of tools-basic.js line SLIDE_KINDS for Trap T1
    const srcText = fs.readFileSync(path.resolve(repoRoot, 'src/main/office/tools-basic.js'), 'utf8');
    const m = /const\s+SLIDE_KINDS\s*=\s*new\s+Set\(\[([^\]]+)\]\)/.exec(srcText);
    const slideKindsRaw = m ? m[1] : '';

    return {
      directIntent,
      offeredIds,
      slideKindsHasSheet: /['"]sheet['"]/.test(slideKindsRaw),
      slideKindsRaw,
    };
  },

  // ---------------- F3: Image Codec, Pipeline, Studio, Atomic Tools ----------------

  async 'f3:imageCodec'({ action, path: filePath, outPath, width, height, rgbaHex }) {
    const mod = await loadMod('src/main/office/image-codec.js', 'M3');
    if (action === 'roundtrip') {
      const decodeImageRgba = reqExport(mod, 'src/main/office/image-codec.js', 'decodeImageRgba', 'M3');
      const encodeImagePng = reqExport(mod, 'src/main/office/image-codec.js', 'encodeImagePng', 'M3');
      const decoded = await decodeImageRgba(filePath);
      const pngBuf = await encodeImagePng(decoded);
      if (outPath) {
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, pngBuf);
      }
      return {
        ok: true,
        width: decoded.width,
        height: decoded.height,
        rgbaLen: decoded.rgba?.length ?? 0,
        encodedBytes: pngBuf.length,
        outPath: outPath || null,
      };
    }
    if (action === 'decode') {
      const decodeImageRgba = reqExport(mod, 'src/main/office/image-codec.js', 'decodeImageRgba', 'M3');
      try {
        const decoded = await decodeImageRgba(filePath);
        return { ok: true, width: decoded.width, height: decoded.height };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    }
    throw new Error(`Unknown f3:imageCodec action: ${action}`);
  },

  async 'f3:imagePipeline'({ filePath, outPath, bgSpec, roundedRadius = 0, ops = [] }) {
    const pipeMod = await loadMod('src/core/image-pipeline.js', 'M3');
    const opsMod = await loadMod('src/core/image-ops.js', 'BASE');
    const codecMod = await loadMod('src/main/office/image-codec.js', 'M3');

    const compositeBackground = reqExport(pipeMod, 'src/core/image-pipeline.js', 'compositeBackground', 'M3');
    const roundedCorners = reqExport(pipeMod, 'src/core/image-pipeline.js', 'roundedCorners', 'M3');
    const decodeImageRgba = reqExport(codecMod, 'src/main/office/image-codec.js', 'decodeImageRgba', 'M3');
    const encodeImagePng = reqExport(codecMod, 'src/main/office/image-codec.js', 'encodeImagePng', 'M3');

    let img = await decodeImageRgba(filePath);
    if (bgSpec) {
      const opts = bgSpec.style
        ? bgSpec
        : {
            style: bgSpec.type || 'solid',
            colors: bgSpec.colors || (bgSpec.type === 'gradient' ? [bgSpec.from, bgSpec.to].filter(Boolean) : [bgSpec.color].filter(Boolean)),
            angle: bgSpec.angle ?? 135,
          };
      const composited = compositeBackground(img.rgba, img.width, img.height, opts);
      img = { rgba: composited, width: img.width, height: img.height };
    }
    if (Array.isArray(ops) && ops.length) {
      const normalizedOps = ops.map((o) => {
        if (!o || typeof o !== 'object') return o;
        const opName = o.op || o.type;
        if (opName === 'contrast' && o.factor === undefined && o.delta !== undefined) {
          return { ...o, op: opName, factor: Math.max(0.1, 1 + Number(o.delta)) };
        }
        return { ...o, op: opName };
      });
      img = opsMod.applyImageEditOps(img, normalizedOps);
    }
    if (roundedRadius > 0) {
      const rounded = roundedCorners(img.rgba, img.width, img.height, roundedRadius);
      img = { rgba: rounded, width: img.width, height: img.height };
    }
    const pngBuf = await encodeImagePng(img);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, pngBuf);
    return { ok: true, path: outPath, width: img.width, height: img.height, bytes: pngBuf.length };
  },

  async 'f3:imageStudio'({ sessionKey = 'default', action, args = {} }) {
    const svc = await getImageService(sessionKey);
    const fn = reqMethod(svc, action, 'src/main/office/image-studio.js', `ImageStudioService.${action}`, 'M3');
    const res = await fn(args);
    return { result: res };
  },

  async 'f3:imageToolsAtomic'({ actionId, filePath, param = '', tempDir }) {
    const officeMod = await loadMod('src/main/office/index.js', 'BASE');
    const office = new officeMod.Office({
      documentsDir: tempDir,
      tools: pureNodeOfficeTools(),
      getTier: () => 'large',
    });
    const ctx = office.context({ files: [filePath] });
    try {
      const res = await office.run(actionId, ctx, { param });
      return { ok: true, res };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  },

  // ---------------- F4: Table Analytics, Formula Sheet, SheetStudioService ----------------

  async 'f4:tableAnalytics'({ rows, op = null, instruction = '' }) {
    const mod = await loadMod('src/core/table-analytics.js', 'M3');
    // Support common Contract C exports (analyzeTable / transformTable / buildChartSpec)
    const analyze = mod.analyzeTable || mod.computeTableAnalytics || mod.analyzeSheet;
    if (typeof analyze !== 'function') {
      throw makeUnmet('M3', 'src/core/table-analytics.js', 'analyzeTable', 'Missing analyzeTable export in src/core/table-analytics.js');
    }
    const headers = Array.isArray(rows) && rows.length ? rows[0] : [];
    const dataRows = Array.isArray(rows) && rows.length > 1 ? rows.slice(1) : [];
    const analysis = analyze(headers, dataRows);
    let transformed = null;
    if (op || instruction) {
      const transform = mod.transformTable || mod.applyTableTransform;
      if (typeof transform !== 'function') {
        throw makeUnmet('M3', 'src/core/table-analytics.js', 'transformTable', 'Missing transformTable export in src/core/table-analytics.js');
      }
      transformed = transform(headers, dataRows, op || instruction);
    }
    return { analysis, transformed };
  },

  async 'f4:sheetStudio'({ sessionKey = 'default', action, args = {} }) {
    const svc = await getSheetService(sessionKey);
    const fn = reqMethod(svc, action, 'src/main/office/sheet-studio.js', `SheetStudioService.${action}`, 'M3');
    const res = await fn(args);
    return { result: res };
  },

  // ---------------- F5: Redline Diff Core, DocDiffService, Trap T2 ----------------

  async 'f5:docDiffCore'({ textA, textB, titleA = 'v1', titleB = 'v2', format = 'html' }) {
    const mod = await loadMod('src/core/doc-diff.js', 'M3');
    const diffFn = mod.diffDocuments || mod.compareDocuments || mod.diffText || mod.computeDocDiff;
    if (typeof diffFn !== 'function') {
      throw makeUnmet('M3', 'src/core/doc-diff.js', 'diffDocuments', 'Missing diffDocuments export in src/core/doc-diff.js');
    }
    const t0 = Date.now();
    const result = diffFn(textA, textB, { titleA, titleB });
    const elapsedMs = Date.now() - t0;
    let html = null;
    const renderHtml = mod.renderDiffHtml || mod.exportDiffHtml || mod.formatDiffHtml;
    if (typeof renderHtml === 'function') {
      html = renderHtml(result, { titleA, titleB });
    }
    return { result, elapsedMs, html };
  },

  async 'f5:diffService'({ sessionKey = 'default', action, args = {} }) {
    const svc = await getDiffService(sessionKey);
    const fn = reqMethod(svc, action, 'src/main/office/diff-service.js', `DocDiffService.${action}`, 'M3');
    const res = await fn(args);
    return { result: res };
  },

  async 'f5:toolsDocsSnapshot'({ tempDir, docxPaths = [] }) {
    const docsMod = await loadMod('src/main/office/tools-docs.js', 'BASE');
    const textMod = await loadMod('src/main/office/tools-text.js', 'BASE');
    const officeMod = await loadMod('src/main/office/index.js', 'BASE');
    const allIds = [...textMod.actions, ...docsMod.actions].map((a) => a.id).sort();
    const docsIds = docsMod.actions.map((a) => a.id).sort();

    let twoDocxOffers = [];
    if (docxPaths.length === 2) {
      const office = new officeMod.Office({
        documentsDir: tempDir,
        tools: pureNodeOfficeTools(),
        actions: [...textMod.actions, ...docsMod.actions],
      });
      const ctx = office.context({ files: docxPaths });
      twoDocxOffers = office.offers(ctx).map((a) => a.id);
    }
    return { allIds, docsIds, twoDocxOffers };
  },

  // ---------------- F6: Layer Resolution, Multi-Step CU Workflow, Skill Authoring ----------------

  async 'f6:resolveLayer'({ box, layers, excludePid = 0 }) {
    const mod = await loadMod('src/core/screen-match.js', 'BASE');
    return { result: mod.resolveWindowLayer(box, layers, { excludePid }) };
  },

  async 'f6:cuParseWorkflow'({ raw, target, controls = [] }) {
    const mod = await loadMod('src/main/context/computer-use.js', 'M4');
    const parseComputerUseWorkflow = reqExport(
      mod,
      'src/main/context/computer-use.js',
      'parseComputerUseWorkflow',
      'M4',
    );
    const steps = parseComputerUseWorkflow(raw, target, controls);
    return { steps };
  },

  async 'f6:cuWorkflowRun'({
    sessionKey = 'default',
    action,
    target,
    instruction,
    controls = [],
    rawPlanJson,
    workflowId,
    stepIndex = 0,
    allowHighRisk = false,
    moveMouseOnStep = -1,
    emergencyStopOnStep = -1,
    ageMs = 0,
  }) {
    const mod = await loadMod('src/main/context/computer-use.js', 'M4');
    const ComputerUseController = reqExport(mod, 'src/main/context/computer-use.js', 'ComputerUseController', 'M4');

    if (!sessions.cu.has(sessionKey)) {
      const state = { executed: [], cursor: { x: 100, y: 100 }, statuses: [], moveMouseOnStep: -1, emergencyStopOnStep: -1 };
      const ctrl = new ComputerUseController({
        executeAction: async (targetPrimary, stepArg) => {
          const step = stepArg || targetPrimary;
          const idx = state.executed.length;
          state.executed.push(step);
          if (state.emergencyStopOnStep === idx) {
            ctrl.emergencyStop('Esc pressed');
          }
          return { ok: true, message: `Executed ${step?.kind || 'step'}` };
        },
        getCursorPos: () => ({ ...state.cursor }),
      });
      sessions.cu.set(sessionKey, { ctrl, state });
    }
    const { ctrl, state } = sessions.cu.get(sessionKey);
    state.moveMouseOnStep = moveMouseOnStep;
    state.emergencyStopOnStep = emergencyStopOnStep;

    if (action === 'planWorkflow') {
      const fn = reqMethod(ctrl, 'planWorkflow', 'src/main/context/computer-use.js', 'ComputerUseController.planWorkflow', 'M4');
      const wf = await fn({
        target,
        instruction,
        controls,
        complete: async () => rawPlanJson,
      });
      if (ageMs > 0 && wf) {
        const internal = ctrl.workflows?.get?.(wf.id);
        if (internal) internal.createdAt = Date.now() - ageMs;
        wf.createdAt = Date.now() - ageMs;
      }
      return { workflow: wf };
    }
    if (action === 'runWorkflowStep') {
      const fn = reqMethod(ctrl, 'runWorkflowStep', 'src/main/context/computer-use.js', 'ComputerUseController.runWorkflowStep', 'M4');
      const res = await fn(workflowId, stepIndex, { allowHighRisk });
      return { result: res, executed: state.executed };
    }
    if (action === 'runWorkflowAll') {
      const fn = reqMethod(ctrl, 'runWorkflowAll', 'src/main/context/computer-use.js', 'ComputerUseController.runWorkflowAll', 'M4');
      const statuses = [];
      const res = await fn(workflowId, {
        settleMs: 15,
        mouseInterruptPx: 24,
        onStepStatus: (ev) => {
          statuses.push(ev);
          // Simulate physical user mouse movement during settle window after step completes
          if (ev?.status === 'done' && ev.stepIndex === state.moveMouseOnStep) {
            state.cursor = { x: state.cursor.x + 80, y: state.cursor.y + 60 };
          }
        },
      });
      return { result: res, executed: state.executed, statuses };
    }
    if (action === 'identifyProcess') {
      const fullW = 64;
      const fullH = 64;
      const full = new Uint8Array(fullW * fullH * 4);
      for (let y = 0; y < fullH; y++) {
        for (let x = 0; x < fullW; x++) {
          const o = (y * fullW + x) * 4;
          const inBox = x >= 20 && x < 44 && y >= 20 && y < 44;
          full[o] = inBox ? ((x * 11) % 255) : 20;
          full[o + 1] = inBox ? ((y * 13) % 255) : 30;
          full[o + 2] = inBox ? (((x + y) * 7) % 255) : 40;
          full[o + 3] = 255;
        }
      }
      const cropW = 24;
      const cropH = 24;
      const crop = new Uint8Array(cropW * cropH * 4);
      for (let y = 0; y < cropH; y++) {
        for (let x = 0; x < cropW; x++) {
          const srcO = ((y + 20) * fullW + (x + 20)) * 4;
          const dstO = (y * cropW + x) * 4;
          crop[dstO] = full[srcO];
          crop[dstO + 1] = full[srcO + 1];
          crop[dstO + 2] = full[srcO + 2];
          crop[dstO + 3] = 255;
        }
      }
      const res = ctrl.identifyProcess({
        cropBitmap: { data: crop, width: cropW, height: cropH },
        fullBitmap: { data: full, width: fullW, height: fullH },
        layers: target.layers,
        excludePid: target.excludePid || 0,
      });
      return { result: res };
    }
    throw new Error(`Unknown f6:cuWorkflowRun action: ${action}`);
  },

  async 'f6:userSkills'({ action, userDir, spec, id, query = '' }) {
    const mod = await loadMod('src/main/skills/registry.js', 'M4');
    const SkillsRegistry = reqExport(mod, 'src/main/skills/registry.js', 'SkillsRegistry', 'M4');
    const builtinDir = path.join(repoRoot, 'skills');
    const registry = new SkillsRegistry({ dirs: [builtinDir, userDir] });

    const saveFn = typeof registry.saveUserSkill === 'function'
      ? (s) => registry.saveUserSkill(userDir, s)
      : (typeof mod.saveUserSkill === 'function' ? (s) => mod.saveUserSkill(userDir, s, { builtinIds: registry.builtinIds }) : null);
    const deleteFn = typeof registry.deleteUserSkill === 'function'
      ? (sid) => registry.deleteUserSkill(userDir, sid)
      : (typeof mod.deleteUserSkill === 'function' ? (sid) => mod.deleteUserSkill(userDir, sid, { builtinIds: registry.builtinIds }) : null);

    if (action === 'save') {
      if (!saveFn) {
        throw makeUnmet('M4', 'src/main/skills/registry.js', 'saveUserSkill', 'Missing saveUserSkill in src/main/skills/registry.js');
      }
      try {
        const res = await saveFn(spec);
        registry.reload();
        return {
          threw: false,
          result: res,
          list: registry.list(),
          matched: query ? registry.match(query) : [],
          promptSummary: registry.promptSummary(),
          skill: spec?.id ? registry.get(spec.id) : null,
        };
      } catch (err) {
        return { threw: true, error: err.message, result: { ok: false, error: err.message } };
      }
    }
    if (action === 'delete') {
      if (!deleteFn) {
        throw makeUnmet('M4', 'src/main/skills/registry.js', 'deleteUserSkill', 'Missing deleteUserSkill in src/main/skills/registry.js');
      }
      try {
        const res = await deleteFn(id);
        registry.reload();
        return { threw: false, result: res, list: registry.list() };
      } catch (err) {
        return { threw: true, error: err.message, result: { ok: false, error: err.message } };
      }
    }
    if (action === 'list') {
      return {
        list: registry.list(),
        matched: query ? registry.match(query) : [],
        promptSummary: registry.promptSummary(),
      };
    }
    if (action === 'parseFrontmatter') {
      const raw = fs.readFileSync(path.join(userDir, id, 'SKILL.md'), 'utf8');
      return { parsed: mod.parseSkillFrontmatter(raw) };
    }
    throw new Error(`Unknown f6:userSkills action: ${action}`);
  },

  // ---------------- F7: 4-Mode Organize & Path Traversal Defense ----------------

  async 'f7:sanitizeSubfolder'({ raw }) {
    const mod = await loadMod('src/main/office/organize.js', 'M4');
    const sanitizeSubfolder = reqExport(mod, 'src/main/office/organize.js', 'sanitizeSubfolder', 'M4');
    return { input: raw, output: sanitizeSubfolder(raw) };
  },

  async 'f7:organize'({ action, filePaths = [], opts = {}, plan = null, applyOpts = {}, txId = '', historyDir = '', preAborted = false }) {
    const mod = await loadMod('src/main/office/organize.js', 'BASE');
    if (action === 'plan') {
      let signal = null;
      if (preAborted) {
        const ac = new AbortController();
        ac.abort();
        signal = ac.signal;
      }
      try {
        const res = await mod.planOrganize(filePaths, { ...opts, signal });
        return { ok: true, plan: res };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    }
    if (action === 'apply') {
      try {
        const res = mod.applyOrganize(plan, { ...applyOpts, historyDir });
        return { ok: true, result: res };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    }
    if (action === 'undo') {
      try {
        const res = mod.undoOrganize(txId, { historyDir });
        return { ok: true, result: res };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    }
    if (action === 'history') {
      return { ok: true, history: mod.listOrganizeHistory({ historyDir }) };
    }
    throw new Error(`Unknown f7:organize action: ${action}`);
  },

  // ---------------- F8: Sync AutoArchiver & Archive Memory Hub ----------------

  async 'f8:archiver'({
    sessionKey = 'default',
    action,
    rootDir = '',
    historyFile = '',
    countdownSec = 8,
    locked = false,
    event = null,
    jobId = '',
    category = '',
    entryId = '',
    queryOpts = {},
  }) {
    const mod = await loadMod('src/main/archive/auto-archiver.js', 'BASE');

    if (action === 'create') {
      if (sessions.archiver.has(sessionKey)) {
        try { sessions.archiver.get(sessionKey).archiver.dispose(); } catch {}
      }
      const events = [];
      let isLocked = locked;
      const archiver = new mod.AutoArchiver({
        getConfig: () => ({ enabled: true, rootDir, countdownSec }),
        defaultRootDir: rootDir,
        historyFile,
        lockCheck: () => !isLocked,
      });
      for (const evName of ['pending', 'pending-updated', 'archived', 'cancelled', 'undone']) {
        archiver.on(evName, (p) => events.push({ event: evName, payload: p }));
      }
      sessions.archiver.set(sessionKey, {
        archiver,
        events,
        setLocked: (v) => { isLocked = v; },
      });
      return { ok: true, history: archiver.listHistory(), rootDir: archiver.rootDir() };
    }

    const holder = sessions.archiver.get(sessionKey);
    if (!holder) throw new Error(`No archiver session '${sessionKey}'`);
    const { archiver, events } = holder;

    if (action === 'schedule') {
      const normalized = { ...(event || {}), path: event?.path || event?.filePath };
      const res = archiver.scheduleFromClosed(normalized);
      return { result: res, pending: archiver.listPending(), history: archiver.listHistory(), events };
    }
    if (action === 'changeCategory') {
      const res = archiver.changeCategory(jobId, category);
      return { result: res, pending: archiver.listPending() };
    }
    if (action === 'cancel') {
      const res = archiver.cancelPending(jobId);
      return { result: res, pending: archiver.listPending() };
    }
    if (action === 'archiveNow') {
      // Trap T6: MUST remain strictly synchronous — verify BEFORE awaiting!
      const rawRet = archiver.archiveNow(jobId);
      const isPromise = Boolean(rawRet && typeof rawRet.then === 'function');
      const resolved = isPromise ? await rawRet : rawRet;
      return { isPromise, result: resolved, history: archiver.listHistory() };
    }
    if (action === 'enrichEntryExcerpt') {
      const fn = reqMethod(archiver, 'enrichEntryExcerpt', 'src/main/archive/auto-archiver.js', 'AutoArchiver.enrichEntryExcerpt', 'M4');
      await fn(entryId);
      return { ok: true, history: archiver.listHistory() };
    }
    if (action === 'queryHistory') {
      const fn = reqMethod(archiver, 'queryHistory', 'src/main/archive/auto-archiver.js', 'AutoArchiver.queryHistory', 'M4');
      const items = fn(queryOpts);
      return { ok: true, items };
    }
    if (action === 'undoArchive') {
      const res = archiver.undoArchive(entryId);
      return { result: res, history: archiver.listHistory() };
    }
    if (action === 'listHistory') {
      return { history: archiver.listHistory(), pending: archiver.listPending() };
    }
    if (action === 'dispose') {
      archiver.dispose();
      sessions.archiver.delete(sessionKey);
      return { ok: true };
    }
    throw new Error(`Unknown f8:archiver action: ${action}`);
  },

  // ---------------- F9: Frozen Prompts, Cross-Window Audit, TagStream, File Classifier ----------------

  async 'f9:promptsAndAudit'({ text = '', refCount = 2 }) {
    const promptMod = await loadMod('src/core/prompt.js', 'BASE');
    const studioIntentMod = await loadMod('src/core/studio-intent.js', 'M1');
    const detectCrossWindowAudit = reqExport(studioIntentMod, 'src/core/studio-intent.js', 'detectCrossWindowAudit', 'M1');
    const buildCrossAuditUserText = reqExport(studioIntentMod, 'src/core/studio-intent.js', 'buildCrossAuditUserText', 'M1');
    return {
      systemPrompt: promptMod.SYSTEM_PROMPT,
      systemPromptPointer: promptMod.SYSTEM_PROMPT_POINTER,
      systemPromptSha256: crypto.createHash('sha256').update(promptMod.SYSTEM_PROMPT, 'utf8').digest('hex'),
      systemPromptPointerSha256: crypto.createHash('sha256').update(promptMod.SYSTEM_PROMPT_POINTER, 'utf8').digest('hex'),
      detected: detectCrossWindowAudit(text, refCount),
      augmentedText: buildCrossAuditUserText(text, refCount),
    };
  },

  async 'f9:tagStream'({ chunks = [], pointArgs = null }) {
    const tagsMod = await loadMod('src/core/tags.js', 'BASE');
    const ptMod = await loadMod('src/core/point-tag.js', 'BASE');
    const stream = new tagsMod.TagStream();
    let text = '';
    const tags = [];
    const consume = (segs) => {
      for (const seg of segs || []) {
        if (seg.type === 'text') text += seg.text;
        else if (seg.type === 'tag') tags.push(seg.tag);
      }
    };
    for (const ch of chunks) consume(stream.push(ch));
    consume(stream.flush());

    let pointResult = null;
    if (pointArgs) {
      const { json, targets, visible } = pointArgs;
      pointResult = ptMod.pointTag(json, targets, new Set(visible || []), (h) => h);
    }
    return { text, tags, pointResult };
  },

  async 'f9:domHelpersCheck'() {
    const mod = await loadMod('src/renderer/studios/dom-helpers.js', 'M5');
    const dom = reqExport(mod, 'src/renderer/studios/dom-helpers.js', 'dom', 'M5');
    const svgEl = reqExport(mod, 'src/renderer/studios/dom-helpers.js', 'svgEl', 'M5');
    return { hasDom: typeof dom === 'function', hasSvgEl: typeof svgEl === 'function' };
  },

  async 'f8:isIgnoredPath'({ filePath, archiveRoot = '' }) {
    const mod = await loadMod('src/core/file-classifier.js', 'BASE');
    return { ignored: mod.isIgnoredSystemOrTempPath(filePath, { archiveRoot }) };
  },

  // ---------------- v1.0 & Anti-Human-UX Pure-Node Handlers (AH-01..AH-16) ----------------

  async 'v1:desktopActionIntent'({ text, opts = {} }) {
    const mod = await loadMod('src/core/studio-intent.js', 'M1');
    const parseDesktopActionIntent = reqExport(mod, 'src/core/studio-intent.js', 'parseDesktopActionIntent', 'M1');
    return { result: Boolean(parseDesktopActionIntent(text, opts)) };
  },

  async 'v1:resolveWindowLayer'({ box, layers = [], opts = {} }) {
    const mod = await loadMod('src/core/screen-match.js', 'M1');
    const resolveWindowLayer = reqExport(mod, 'src/core/screen-match.js', 'resolveWindowLayer', 'M1');
    return { result: resolveWindowLayer(box, layers, opts) };
  },

  async 'v1:settingsDefaults'() {
    const mod = await loadMod('src/main/settings.js', 'M1');
    const loadFn = reqExport(mod, 'src/main/settings.js', 'load', 'M1');
    const resetFn = typeof mod.resetForTest === 'function' ? mod.resetForTest : null;
    const prevDir = process.env.ZHIDIAN_USER_DATA;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhidian-settings-defaults-'));
    try {
      process.env.ZHIDIAN_USER_DATA = tmpDir;
      if (resetFn) resetFn();
      const loaded = loadFn();
      return {
        archive: loaded.archive,
        uiLanguage: loaded.uiLanguage,
        computerUse: loaded.computerUse,
      };
    } finally {
      if (resetFn) resetFn();
      if (prevDir === undefined) delete process.env.ZHIDIAN_USER_DATA;
      else process.env.ZHIDIAN_USER_DATA = prevDir;
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    }
  },

  async 'v1:cuUpdateWorkflowStep'({ target, instruction = '测试更新工作流步骤', rawPlanJson, patches = [], executeStepIndex = null }) {
    const mod = await loadMod('src/main/context/computer-use.js', 'M1');
    const ComputerUseController = reqExport(mod, 'src/main/context/computer-use.js', 'ComputerUseController', 'M1');
    const executed = [];
    const ctrl = new ComputerUseController({
      executeAction: async (_t, step) => {
        executed.push(step);
        return { ok: true, message: 'ok' };
      },
      getCursorPos: () => ({ x: 100, y: 100 }),
    });
    const wf = await ctrl.planWorkflow({
      target,
      instruction,
      controls: [],
      complete: async () => rawPlanJson,
    });
    let execRes = null;
    if (Number.isInteger(executeStepIndex)) {
      execRes = await ctrl.runWorkflowStep(wf.id, executeStepIndex, { allowHighRisk: true });
    }
    const patchResults = [];
    for (const item of patches) {
      const r = ctrl.updateWorkflowStep(wf.id, item.stepIndex, item.patch);
      patchResults.push(r);
    }
    return {
      workflow: ctrl.getWorkflow(wf.id),
      execRes,
      patchResults,
      executedCount: executed.length,
    };
  },

  async 'v1:cuIdentifyProcessWithDpi'({ cropBox, displayOrigin = { x: 0, y: 0 }, displayOriginPx = null, scale = 1, layers = [], excludePid = 0 }) {
    const mod = await loadMod('src/main/context/computer-use.js', 'M1');
    const ComputerUseController = reqExport(mod, 'src/main/context/computer-use.js', 'ComputerUseController', 'M1');
    const ctrl = new ComputerUseController({
      executeAction: async () => ({ ok: true }),
      getCursorPos: () => ({ x: 0, y: 0 }),
    });
    const arg = { cropBox, displayOrigin, scale, layers, excludePid };
    if (displayOriginPx) arg.displayOriginPx = displayOriginPx;
    const res = ctrl.identifyProcess(arg);
    return { result: res };
  },

  async 'v1:archiverChangeCategory'({ rootDir, historyFile, filePath, countdownSec = 2, waitMs = 350, newCategory = '合同协议' }) {
    const mod = await loadMod('src/main/archive/auto-archiver.js', 'M1');
    const AutoArchiver = reqExport(mod, 'src/main/archive/auto-archiver.js', 'AutoArchiver', 'M1');
    const pendingUpdatedEvents = [];
    const archiver = new AutoArchiver({
      getConfig: () => ({ enabled: true, rootDir, countdownSec }),
      defaultRootDir: rootDir,
      historyFile,
      lockCheck: () => true,
    });
    archiver.on('pending-updated', (job) => pendingUpdatedEvents.push({ ...job }));
    try {
      const scheduled = archiver.scheduleFromClosed({ path: filePath, app: 'Word' });
      const initialJob = archiver.listPending()[0] || scheduled?.job || scheduled;
      const jobId = initialJob?.jobId || initialJob?.id;
      const initialExpiresAt = Number(initialJob?.expiresAt || 0);
      await new Promise((r) => setTimeout(r, Math.max(50, Number(waitMs) || 350)));
      const changeRes = archiver.changeCategory(jobId, newCategory);
      const updatedJob = archiver.listPending().find((j) => (j.jobId || j.id) === jobId) || changeRes?.job || null;
      return {
        scheduled,
        initialExpiresAt,
        updatedExpiresAt: Number(updatedJob?.expiresAt || 0),
        updatedCategory: updatedJob?.category || '',
        changeRes,
        pendingUpdatedEvents,
      };
    } finally {
      try { archiver.dispose(); } catch {}
    }
  },

  async 'v1:sheetStudioUndo'({ filePath, transformInstruction = '仅看正增长' }) {
    const mod = await loadMod('src/main/office/sheet-studio.js', 'M1');
    const SheetStudioService = reqExport(mod, 'src/main/office/sheet-studio.js', 'SheetStudioService', 'M1');
    const svc = new SheetStudioService({});
    const opened = await svc.open({ filePath });
    if (!opened?.ok) return { ok: false, stage: 'open', opened };
    const sid = opened.sessionId;
    const initialCount = Array.isArray(opened.rows) ? opened.rows.length : 0;
    const transformed = await svc.transform({ sessionId: sid, instruction: transformInstruction });
    const filteredCount = Array.isArray(transformed?.rows) ? transformed.rows.length : 0;
    const undoFn = reqMethod(svc, 'undo', 'src/main/office/sheet-studio.js', 'SheetStudioService.undo', 'M1');
    const undone = undoFn({ sessionId: sid });
    const undoneCount = Array.isArray(undone?.rows) ? undone.rows.length : 0;
    return {
      ok: Boolean(undone?.ok),
      initialCount,
      filteredCount,
      undoneCount,
      undoRes: undone,
    };
  },

  async 'v1:cuEscapeHookAudit'({ target, instruction = '测试 Esc 钩子与急停', rawPlanJson }) {
    const mod = await loadMod('src/main/context/computer-use.js', 'M1');
    const ComputerUseController = reqExport(mod, 'src/main/context/computer-use.js', 'ComputerUseController', 'M1');
    const runtimeMod = await loadMod('src/main/context/cu-runtime.js', 'M1');
    const createCuEscapeGuard = reqExport(runtimeMod, 'src/main/context/cu-runtime.js', 'createCuEscapeGuard', 'M1');

    // 1. Behavioral test of createCuEscapeGuard wired directly into ComputerUseController
    const gsLog = [];
    let activeEscapeCb = null;
    const fakeGlobalShortcut = {
      register(accel, cb) {
        gsLog.push({ op: 'register', accel });
        if (accel === 'Escape') activeEscapeCb = cb;
        return true;
      },
      unregister(accel) {
        gsLog.push({ op: 'unregister', accel });
        if (accel === 'Escape') activeEscapeCb = null;
      },
      unregisterAll() {
        gsLog.push({ op: 'unregisterAll' });
        activeEscapeCb = null;
      },
    };
    const guardTriggers = [];
    const guard = createCuEscapeGuard({
      globalShortcut: fakeGlobalShortcut,
      onTrigger: (reason) => guardTriggers.push(reason),
    });

    const beforeCalls = [];
    const afterCalls = [];
    const stoppedEvents = [];
    const executed = [];
    const extractStep = (arg) => (arg && typeof arg === 'object' && arg.step ? arg.step : arg);
    const ctrl = new ComputerUseController({
      executeAction: async (_t, step) => {
        executed.push({ kind: step?.kind, keys: step?.keys || '', guardStatus: guard.getStatus() });
        return { ok: true, message: 'ok' };
      },
      beforeStep: async (arg) => {
        const step = extractStep(arg);
        beforeCalls.push({ kind: step?.kind, keys: step?.keys || '' });
        guard.beforeStep(step);
      },
      afterStep: async (arg) => {
        const step = extractStep(arg);
        afterCalls.push({ kind: step?.kind, keys: step?.keys || '' });
        guard.afterStep(step);
      },
      getCursorPos: () => ({ x: 100, y: 100 }),
    });
    ctrl.on('stopped', (ev) => stoppedEvents.push(ev));

    const wf1 = await ctrl.planWorkflow({
      target,
      instruction,
      controls: [],
      complete: async () => rawPlanJson,
    });
    const runRes = await guard.withEscapeStop(async () => ctrl.runWorkflowAll(wf1.id, { settleMs: 5 }));
    const statusAfterFinally = guard.getStatus();

    // Verify finally disarm on thrown error
    await guard.withEscapeStop(async () => {
      throw new Error('simulated execution failure');
    }).catch(() => {});
    const statusAfterError = guard.getStatus();

    // Verify onHotkeysReregistered() re-arms ONLY when activeCount > 0
    let statusAfterReregActive = null;
    await guard.withEscapeStop(async () => {
      activeEscapeCb = null;
      guard.onHotkeysReregistered();
      statusAfterReregActive = guard.getStatus();
    });
    guard.onHotkeysReregistered();
    const statusAfterReregIdle = guard.getStatus();

    // Verify onPaused() disarms Escape immediately
    let statusAfterPaused = null;
    await guard.withEscapeStop(async () => {
      guard.onPaused();
      statusAfterPaused = guard.getStatus();
    });

    // Verify triggering global Escape callback disarms and invokes onTrigger
    let statusAfterTrigger = null;
    await guard.withEscapeStop(async () => {
      if (typeof activeEscapeCb === 'function') activeEscapeCb();
      statusAfterTrigger = guard.getStatus();
    });

    // Verify disarmAll() resets counts & unregisters without calling unregisterAll()
    let statusAfterDisarmAll = null;
    await guard.withEscapeStop(async () => {
      guard.disarmAll();
      statusAfterDisarmAll = guard.getStatus();
    });

    // 2. Test emergencyStop() during a 2-step workflow
    const exec2 = [];
    const ctrl2 = new ComputerUseController({
      executeAction: async (_t, step) => {
        exec2.push(step);
        ctrl2.emergencyStop('Esc emergency stop');
        return { ok: true };
      },
      getCursorPos: () => ({ x: 100, y: 100 }),
    });
    const stopped2 = [];
    ctrl2.on('stopped', (ev) => stopped2.push(ev));
    const wf2b = await ctrl2.planWorkflow({
      target,
      instruction: '紧急中止测试',
      controls: [],
      complete: async () => JSON.stringify({
        steps: [
          { kind: 'mouse_click', x: 120, y: 120, reason: '第一步' },
          { kind: 'key_type', text: 'should-not-run', reason: '第二步' },
        ],
      }),
    });
    const stopRes = await ctrl2.runWorkflowAll(wf2b.id, { settleMs: 5 });

    // 3. Brace-balanced main.js wiring verification (catches deleting disarmAll() from quit handlers!)
    const extractEventCallbackBodies = (src, eventRe) => {
      const bodies = [];
      for (const match of src.matchAll(eventRe)) {
        const braceStart = src.indexOf('{', match.index + match[0].length);
        if (braceStart < 0) continue;
        let depth = 0;
        for (let i = braceStart; i < src.length; i++) {
          if (src[i] === '{') depth++;
          else if (src[i] === '}') {
            depth--;
            if (depth === 0) {
              bodies.push(src.slice(braceStart + 1, i));
              break;
            }
          }
        }
      }
      return bodies;
    };

    const mainSrc = fs.readFileSync(path.resolve(repoRoot, 'src/main/main.js'), 'utf8');
    const cuRuntimePath = path.resolve(repoRoot, 'src/main/context/cu-runtime.js');
    const cuRuntimeSrc = fs.existsSync(cuRuntimePath) ? fs.readFileSync(cuRuntimePath, 'utf8') : '';
    const combinedSrc = `${mainSrc}\n${cuRuntimeSrc}`;
    const hasEscapeLiteral = /['"]Escape['"]/.test(combinedSrc);
    const quitBodies = extractEventCallbackBodies(mainSrc, /app\.on\(\s*['"](?:before-quit|will-quit)['"]\s*,/g);
    const quitDisarmsEscapeGuard = quitBodies.some(
      (b) => /cuEscapeGuard\.disarmAll\s*\(|globalShortcut\??\.unregister(?:\?\.)?\(\s*['"]Escape['"]\s*\)/.test(b),
    );
    const wiresBeforeAfterStepToGuard = (
      /beforeStep\s*:[\s\S]{0,60}cuEscapeGuard\.beforeStep/.test(mainSrc)
      && /afterStep\s*:[\s\S]{0,60}cuEscapeGuard\.afterStep/.test(mainSrc)
    );

    return {
      beforeCalls,
      afterCalls,
      executed,
      executedCount: executed.length,
      runRes,
      stopRes,
      exec2Count: exec2.length,
      stopped2Count: stopped2.length,
      guardAudit: {
        statusAfterFinally,
        statusAfterError,
        statusAfterReregActive,
        statusAfterReregIdle,
        statusAfterPaused,
        statusAfterTrigger,
        statusAfterDisarmAll,
        guardTriggersCount: guardTriggers.length,
        unregisterAllCalls: gsLog.filter((e) => e.op === 'unregisterAll').length,
        escapeRegisterCalls: gsLog.filter((e) => e.op === 'register' && e.accel === 'Escape').length,
        escapeUnregisterCalls: gsLog.filter((e) => e.op === 'unregister' && e.accel === 'Escape').length,
      },
      mainAudit: {
        registersEscape: hasEscapeLiteral && /globalShortcut\??\.register(?:\?\.)?\(\s*(?:['"]Escape['"]|[A-Za-z0-9_]*ESC[A-Za-z0-9_]*)/i.test(combinedSrc),
        unregistersEscapeIndividually: hasEscapeLiteral && /globalShortcut\??\.unregister(?:\?\.)?\(\s*(?:['"]Escape['"]|[A-Za-z0-9_]*ESC[A-Za-z0-9_]*)\s*\)/i.test(combinedSrc),
        quitDisarmsEscapeGuard,
        wiresBeforeAfterStepToGuard,
        wiresPausedToGuard: /cuEscapeGuard\.onPaused\s*\(/.test(mainSrc),
        wiresHotkeysReregisterToGuard: /cuEscapeGuard\.onHotkeysReregistered\s*\(/.test(mainSrc),
      },
    };
  },
};

// ------------------------------------------------------------------ JSONL Loop

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try {
    req = JSON.parse(trimmed);
  } catch (err) {
    process.stdout.write(JSON.stringify({ id: null, ok: false, error: `Invalid JSON: ${err.message}` }) + '\n');
    return;
  }

  if (!req || typeof req !== 'object' || Array.isArray(req)) {
    process.stdout.write(JSON.stringify({ id: null, ok: false, error: 'Invalid request: expected JSON object' }) + '\n');
    return;
  }

  const { id, cmd, payload = {} } = req;
  const handler = typeof cmd === 'string' && Object.hasOwn(handlers, cmd) ? handlers[cmd] : null;
  if (!handler) {
    process.stdout.write(JSON.stringify({ id, ok: false, error: `Unknown bridge command: ${cmd}` }) + '\n');
    return;
  }

  try {
    const result = await handler(payload);
    process.stdout.write(JSON.stringify({ id, ok: true, result }) + '\n');
  } catch (err) {
    if (err && err.unmetContract) {
      process.stdout.write(JSON.stringify({
        id,
        ok: false,
        unmetContract: true,
        milestone: err.milestone,
        module: err.module,
        symbol: err.symbol,
        error: err.message,
      }) + '\n');
    } else {
      process.stdout.write(JSON.stringify({
        id,
        ok: false,
        error: err?.message || String(err),
        stack: err?.stack || '',
      }) + '\n');
    }
  }
});

function shutdown() {
  for (const holder of sessions.archiver.values()) {
    try { holder.archiver.dispose(); } catch {}
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
rl.on('close', shutdown);
