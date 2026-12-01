#!/usr/bin/env node
/**
 * Static unmodified renderer server + real Node service HTTP/SSE API router for opaque-box E2E tests.
 *
 * - Serves EXACT unmodified src/renderer/overlay.html, settings.html, *.css, *.js, src/core/*.js
 *   with ZERO HTML rewriting and ZERO CSP loosening.
 * - Exposes POST /api/:channel and GET /api/events (SSE), interoperable with M5 studio-e2e-server.mjs.
 * - Dynamically imports Wave 1-3 real ZhiDian services and returns HTTP 501 UNIMPLEMENTED_CONTRACT
 *   when a contract file/export is absent (NEVER mocking ZhiDian core/main logic).
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { createCanvas, loadImage } from '@napi-rs/canvas';

import { MODELS, SOURCES, getModel, localName } from '../../../../src/main/local/catalog.js';
import { LocalRuntime } from '../../../../src/main/local/runtime.js';
import { IMAGE_MODELS, IMAGE_SOURCES } from '../../../../src/main/image-models/catalog.js';
import { DOCUMENT_THEMES } from '../../../../src/core/document-themes.js';
import { SkillsRegistry } from '../../../../src/main/skills/registry.js';
import { AutoArchiver } from '../../../../src/main/archive/auto-archiver.js';
import { planOrganize, applyOrganize, undoOrganize, listOrganizeHistory } from '../../../../src/main/office/organize.js';
import { ComputerUseController } from '../../../../src/main/context/computer-use.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../../..');

const argv = process.argv.slice(2);
function argVal(flag, fallback = '') {
  const i = argv.indexOf(flag);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
}

const requestedPort = Number(argVal('--port', '0')) || 0;
const customScratch = argVal('--scratch', '');
const ownsScratch = !customScratch;
const scratchDir = customScratch
  ? path.resolve(customScratch)
  : fs.mkdtempSync(path.join(os.tmpdir(), 'zhidian-opaque-ui-'));

const runtimeDir = path.join(scratchDir, 'local-runtime');
const userSkillsDir = path.join(scratchDir, 'user-skills');
const archiveRootDir = path.join(scratchDir, 'ZhiDianArchive');
const archiveHistFile = path.join(scratchDir, 'archive-history.json');
const orgHistoryDir = path.join(scratchDir, 'org-history');
const exportsDir = path.join(scratchDir, 'exports');

for (const d of [runtimeDir, userSkillsDir, archiveRootDir, orgHistoryDir, exportsDir]) {
  fs.mkdirSync(d, { recursive: true });
}

// Create sparse installed files for 9B-Fused & 4B-Fused so real LocalRuntime.modelInstalled() is true
function seedInstalledModels(ids) {
  const mdir = path.join(runtimeDir, 'models');
  fs.mkdirSync(mdir, { recursive: true });
  for (const id of ids) {
    const m = getModel(id);
    if (!m) continue;
    for (const f of m.files) {
      const fp = path.join(mdir, localName(f));
      const fd = fs.openSync(fp, 'w');
      try {
        fs.ftruncateSync(fd, f.size > 0 ? f.size : 2 * 1024 * 1024);
      } finally {
        fs.closeSync(fd);
      }
    }
  }
}
seedInstalledModels(['qwen3.5-9b-fused', 'qwen3.5-4b-fused', 'qwen3.5-4b']);

// ------------------------------------------------------------------ Dynamic Contract Loader

function makeUnmet(milestone, modulePath, symbol, message) {
  const err = new Error(message || `Missing ${modulePath} -> ${symbol}`);
  err.unmetContract = true;
  err.milestone = milestone;
  err.module = modulePath;
  err.symbol = symbol;
  return err;
}

const modCache = new Map();
async function loadContract(relPath, milestone) {
  if (modCache.has(relPath)) return modCache.get(relPath);
  const abs = path.resolve(repoRoot, relPath);
  if (!fs.existsSync(abs)) {
    throw makeUnmet(milestone, relPath, '*', `Module file not found: ${relPath}`);
  }
  const mod = await import(pathToFileURL(abs).href);
  modCache.set(relPath, mod);
  return mod;
}

function reqExport(mod, relPath, symbol, milestone) {
  if (mod[symbol] === undefined) {
    throw makeUnmet(milestone, relPath, symbol, `Missing export '${symbol}' in ${relPath}`);
  }
  return mod[symbol];
}

// Pure-Node tools for office/studio services
async function openPdfPureNode(filePath) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const data = new Uint8Array(fs.readFileSync(filePath));
  const stdFontDir = pathToFileURL(path.resolve(repoRoot, 'node_modules/pdfjs-dist/standard_fonts')).href.replace(/\/?$/, '/');
  const loadingTask = pdfjs.getDocument({ data, standardFontDataUrl: stdFontDir, verbosity: 0, isEvalSupported: false });
  const doc = await loadingTask.promise;
  return {
    pages: doc.numPages,
    async text(n) {
      const p = await doc.getPage(n);
      const tc = await p.getTextContent();
      return tc.items.map((it) => it.str || '').join(' ');
    },
    async render(n, scale = 1.2) {
      const p = await doc.getPage(n);
      const vp = p.getViewport({ scale });
      const c = createCanvas(Math.max(1, Math.round(vp.width)), Math.max(1, Math.round(vp.height)));
      return { buffer: c.toBuffer('image/png'), width: c.width, height: c.height };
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
  const c = createCanvas(img.width, img.height);
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const idata = ctx.getImageData(0, 0, img.width, img.height);
  return { rgba: new Uint8Array(idata.data.buffer, idata.data.byteOffset, idata.data.byteLength), width: img.width, height: img.height };
}

function encodePngCanvas({ rgba, width, height }) {
  const c = createCanvas(width, height);
  const ctx = c.getContext('2d');
  const idata = ctx.createImageData(width, height);
  idata.data.set(rgba);
  ctx.putImageData(idata, 0, 0);
  return c.toBuffer('image/png');
}

const officeTools = {
  openPdf: openPdfPureNode,
  decodeRgba: decodeRgbaCanvas,
  encodePng: encodePngCanvas,
  decodeImage: async (fp) => {
    const buf = fs.readFileSync(fp);
    const img = await loadImage(buf);
    return { width: img.width, height: img.height, buffer: buf };
  },
};

// ------------------------------------------------------------------ Live Real Services State

let localSettings = {
  modelId: 'qwen3.5-9b-fused',
  mode: 'managed',
  source: 'modelscope',
  directory: '',
  externalUrl: '',
  externalModel: '',
  externalPreset: 'ollama',
  externalVision: true,
  ghMirror: 'direct',
};

let actionSettings = {
  ambient: true,
  compact: true,
  template: 'business',
  ignoredApps: [],
  translateTo: 'zh',
  watcher: true,
  office: true,
};

const disabledSkills = new Set();
let activeBlueprintId = null;
let lastOrganizePlan = null;
const cuExecutedSteps = [];
let uiLanguage = 'zh-CN';
let lastLayerTarget = null;
let forceCuPlanError = '';
const installedImageModels = new Set();
const failingImageModels = new Set();
let cloudState = {
  provider: 'openai',
  presetId: 'openai',
  model: '',
  baseUrl: '',
  host: '',
  label: '未配置',
  enabled: false,
  byDefault: false,
  configured: false,
  available: false,
  hasKey: false,
  keyHint: '',
  keyLost: false,
};

const runtime = new LocalRuntime({
  baseDir: runtimeDir,
  getConfig: () => localSettings,
});

const skillsRegistry = new SkillsRegistry({
  dirs: [path.join(repoRoot, 'skills'), userSkillsDir],
  getDisabled: () => [...disabledSkills],
});

let archiveCfg = { enabled: true, rootDir: archiveRootDir, countdownSec: 8, ignoredPaths: [] };
const archiver = new AutoArchiver({
  getConfig: () => archiveCfg,
  defaultRootDir: archiveRootDir,
  historyFile: archiveHistFile,
});

const cuCtrl = new ComputerUseController({
  executeAction: async (targetPrimary, stepArg) => {
    const step = stepArg || targetPrimary;
    cuExecutedSteps.push(step);
    return { ok: true, message: `Executed ${step?.kind || 'action'}` };
  },
  getCursorPos: () => ({ x: 640, y: 360 }),
});

let pptService = null;
let imgService = null;
let sheetService = null;
let diffService = null;

async function ensurePptService() {
  if (!pptService) {
    const mod = await loadContract('src/main/office/ppt-studio.js', 'M2');
    const PptStudioService = reqExport(mod, 'src/main/office/ppt-studio.js', 'PptStudioService', 'M2');
    pptService = new PptStudioService({ tools: officeTools });
  }
  return pptService;
}

async function ensureImgService() {
  if (!imgService) {
    const mod = await loadContract('src/main/office/image-studio.js', 'M3');
    const ImageStudioService = reqExport(mod, 'src/main/office/image-studio.js', 'ImageStudioService', 'M3');
    imgService = new ImageStudioService({ tools: officeTools });
  }
  return imgService;
}

async function ensureSheetService() {
  if (!sheetService) {
    const mod = await loadContract('src/main/office/sheet-studio.js', 'M3');
    const SheetStudioService = reqExport(mod, 'src/main/office/sheet-studio.js', 'SheetStudioService', 'M3');
    sheetService = new SheetStudioService({});
  }
  return sheetService;
}

async function ensureDiffService() {
  if (!diffService) {
    const mod = await loadContract('src/main/office/diff-service.js', 'M3');
    const DocDiffService = reqExport(mod, 'src/main/office/diff-service.js', 'DocDiffService', 'M3');
    diffService = new DocDiffService({ tools: officeTools });
  }
  return diffService;
}

// ------------------------------------------------------------------ SSE Event Bus

let eventSeq = 0;
const sseClients = new Set();

function broadcastEvent(channel, payload, collector = null) {
  const ev = { seq: ++eventSeq, channel, payload };
  if (collector) collector.push(ev);
  const frame = `data: ${JSON.stringify(ev)}\n\n`;
  for (const res of sseClients) {
    try { res.write(frame); } catch {}
  }
}

archiver.on('pending', (job) => broadcastEvent('archive:pending', job));
archiver.on('pending-updated', (job) => broadcastEvent('archive:pending', job));
archiver.on('archived', (entry) => broadcastEvent('archive:archived', entry));
archiver.on('cancelled', (info) => broadcastEvent('archive:cancelled', info));
cuCtrl.on('paused', (info) => {
  if (info?.preview) {
    broadcastEvent('cu:preview', { ...info.preview, pausedHighRisk: true });
  }
});

function buildPublicConfig() {
  const active = runtime.activeModel();
  const budgets = typeof runtime.budgets === 'function' ? runtime.budgets() : null;
  const activeModelMeta = active ? {
    id: active.id,
    label: active.label,
    shortBadge: active.shortBadge || budgets?.shortBadge || '9B-Fused · 3.89GB',
    tier: active.tier,
    ...(budgets || {}),
  } : null;
  const installedModelsMeta = runtime.installedModels().map((id) => {
    const m = getModel(id);
    return {
      id: m.id,
      label: m.label,
      shortBadge: m.shortBadge || m.label,
      tier: m.tier,
      installed: true,
    };
  });

  return {
    uiLanguage,
    brain: active ? `${active.label} · 本机离线` : 'Qwen3.5-9B-Fused · 本机离线',
    where: 'local',
    cloud: { name: cloudState.label || '联网模型', host: cloudState.host || '', on: Boolean(cloudState.enabled && cloudState.hasKey) },
    actions: { template: actionSettings.template || 'business' },
    activeModelMeta,
    installedModelsMeta,
    local: {
      modelId: localSettings.modelId,
      mode: localSettings.mode,
      tier: runtime.tier(),
      ready: true,
      state: 'ready',
      modelsReady: runtime.installedModels(),
      activeModelMeta,
      installedModelsMeta,
    },
    activeFiles: [],
    ...(lastLayerTarget ? { lastLayer: lastLayerTarget } : {}),
  };
}

function buildSettingsView() {
  const status = runtime.status();
  const models = MODELS.map((m) => ({
    ...m,
    installed: runtime.modelInstalled(m),
  }));
  return {
    version: '1.0.0',
    uiLanguage,
    platform: process.platform,
    rehearse: false,
    permission: true,
    pointBack: true,
    wiggle: false,
    naturalWheel: false,
    launchAtLogin: false,
    hotkeys: { point: 'F8', pointAlt: 'CommandOrControl+Shift+Space' },
    hotkeyStatus: { point: 'ok', pointAlt: 'ok' },
    hotkeyDetail: {},
    actions: {
      ...actionSettings,
      templates: DOCUMENT_THEMES,
    },
    local: {
      ...localSettings,
      directoryLocked: false,
      status: {
        ...status,
        dir: runtimeDir,
        modelDir: path.join(runtimeDir, 'models'),
        runtimeTag: 'b5120',
        runtimeInstalled: true,
        accel: 'cpu',
        activeModel: runtime.activeModel()?.id || '',
        configuredModel: localSettings.modelId || '',
        selectionMode: localSettings.modelId ? 'explicit' : 'auto',
        selectionReason: '已选择本地 Qwen3.5-9B-Fused',
        modelPath: path.join(runtimeDir, 'models', 'Qwen3.5-9B-Fused.gguf'),
        recommended: status.recommended || 'qwen3.5-4b',
        tier: runtime.tier(),
        installing: false,
        adapters: [],
        server: { state: 'ready', error: null },
        sources: Array.isArray(status.sources) ? status.sources : Object.entries(SOURCES).map(([id, s]) => ({ id, ...s })),
        models,
      },
    },
    cloud: {
      provider: cloudState.provider || 'openai',
      presetId: cloudState.presetId || 'openai',
      vision: 'auto',
      presets: [{ id: 'openai', provider: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', models: ['gpt-4o-mini', 'gpt-4o'] }],
      profiles: [],
      activeProfileId: '',
      providers: [{ id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', models: ['gpt-4o-mini', 'gpt-4o'] }],
      model: cloudState.model || '',
      baseUrl: cloudState.baseUrl || '',
      effort: 'medium',
      host: cloudState.host || '',
      label: cloudState.label || '未配置',
      enabled: Boolean(cloudState.enabled),
      byDefault: Boolean(cloudState.byDefault),
      webSearch: false,
      webSearchPossible: false,
      configured: Boolean(cloudState.configured),
      available: Boolean(cloudState.available),
      hasKey: Boolean(cloudState.hasKey),
      keyHint: cloudState.keyHint || '',
      keyLost: Boolean(cloudState.keyLost),
      protection: 'none',
      problem: null,
    },
    computerUse: { enabled: true, confirmMode: 'preview', maxSteps: 8 },
    archive: {
      enabled: archiveCfg.enabled,
      rootDir: archiveCfg.rootDir,
      effectiveDir: archiver.rootDir(),
      countdownSec: archiveCfg.countdownSec,
      ignoredPaths: archiveCfg.ignoredPaths,
      activeFiles: [],
      pending: archiver.listPending(),
      history: archiver.listHistory(),
    },
    imageModels: {
      status: {
        dir: path.join(scratchDir, 'image-models'),
        installing: false,
        sources: Object.entries(IMAGE_SOURCES).map(([id, s]) => ({ id, ...s })),
        models: IMAGE_MODELS.map((m) => ({ ...m, installed: installedImageModels.has(m.id) })),
      },
    },
    skills: skillsRegistry.list(),
    mcpRunning: true,
    mcpError: null,
    mcpPort: 0,
    mcpClients: [],
    commands: { claudeCode: '', claudeDesktop: '' },
  };
}

// ------------------------------------------------------------------ Channel Router

async function dispatchChannel(rawChannel, body) {
  const ch = rawChannel.replace(/^c:/, '');
  const events = [];

  // Fire-and-forget no-ops from overlay lifecycle
  if (['exit', 'beat', 'rects', 'idleContent', 'copy', 'openSettings', 'stop', 'context:cancel', 'cu:cancel', 'cu:stop', 'settings:seen', 'rpc', 'unpin', 'clear', 'newThread', 'via', 'reask'].includes(ch)) {
    return { result: { ok: true }, events };
  }

  // Settings
  if (ch === 'settings:get') {
    return { result: buildSettingsView(), events };
  }
  if (ch === 'settings:update') {
    if (body?.local?.modelId !== undefined) localSettings.modelId = body.local.modelId;
    if (body?.actions?.template) actionSettings.template = body.actions.template;
    if (typeof body?.uiLanguage === 'string' && body.uiLanguage) uiLanguage = body.uiLanguage;
    if (body?.archive && typeof body.archive === 'object') {
      if (body.archive.enabled !== undefined) archiveCfg.enabled = Boolean(body.archive.enabled);
      if (body.archive.countdownSec !== undefined) archiveCfg.countdownSec = Number(body.archive.countdownSec) || 8;
      if (typeof body.archive.rootDir === 'string') archiveCfg.rootDir = body.archive.rootDir;
      if (Array.isArray(body.archive.ignoredPaths)) archiveCfg.ignoredPaths = body.archive.ignoredPaths;
    }
    const view = buildSettingsView();
    broadcastEvent('settings:changed', view, events);
    broadcastEvent('config', buildPublicConfig(), events);
    return { result: view, events };
  }

  // Image models & cloud settings channels (for AH-14 settings.html safety E2E)
  if (ch === 'imageModels:status') {
    return { result: buildSettingsView().imageModels.status, events };
  }
  if (ch === 'imageModels:install') {
    const id = typeof body === 'string' ? body : (body?.id || body?.modelId || '');
    if (failingImageModels.has(id) || body?.forceError) {
      return { result: { ok: false, error: body?.forceError || `模型 ${id || 'unknown'} 下载校验失败（网络不可达）` }, events };
    }
    if (id) installedImageModels.add(id);
    const view = buildSettingsView();
    broadcastEvent('settings:changed', view, events);
    return { result: { ok: true, id, view }, events };
  }
  if (ch === 'imageModels:remove') {
    const id = typeof body === 'string' ? body : (body?.id || body?.modelId || '');
    if (id) installedImageModels.delete(id);
    const view = buildSettingsView();
    broadcastEvent('settings:changed', view, events);
    return { result: { ok: true, id, view }, events };
  }
  if (ch === 'cloud:update') {
    if (body && typeof body === 'object') {
      if (body.key === null || body.key === '') {
        cloudState = { ...cloudState, hasKey: false, keyHint: '', keyLost: false, configured: false, available: false, enabled: false };
      } else if (typeof body.key === 'string' && body.key.trim()) {
        const k = body.key.trim();
        cloudState = {
          ...cloudState,
          hasKey: true,
          keyHint: `${k.slice(0, 4)}…${k.slice(-4)}`,
          keyLost: false,
          configured: true,
          available: true,
          enabled: true,
        };
      }
      if (typeof body.provider === 'string') cloudState.provider = body.provider;
      if (typeof body.model === 'string') cloudState.model = body.model;
      if (typeof body.enabled === 'boolean') cloudState.enabled = body.enabled;
    }
    const view = buildSettingsView();
    broadcastEvent('settings:changed', view, events);
    broadcastEvent('config', buildPublicConfig(), events);
    return { result: { ok: true, view }, events };
  }
  if (ch === 'cloud:test') {
    return { result: { ok: Boolean(cloudState.hasKey), message: cloudState.hasKey ? '连接正常' : '未配置 API Key' }, events };
  }
  if (ch === 'cloud:profile') {
    return { result: { ok: true, view: buildSettingsView() }, events };
  }
  if (ch === 'cloud:models') {
    return { result: { ok: true, models: ['gpt-4o-mini', 'gpt-4o'] }, events };
  }
  if (ch === 'context:resolveFiles') {
    return { result: { ok: false, matched: 0, unresolved: [], warnings: [] }, events };
  }

  // Contract E: Local Model Switch (M1)
  if (ch === 'local:switchInstalledModel') {
    const mod = await loadContract('src/main/local/model-switch.js', 'M1');
    const switchInstalledModel = reqExport(mod, 'src/main/local/model-switch.js', 'switchInstalledModel', 'M1');
    const modelId = typeof body === 'string' ? body : body?.modelId;
    const updateSettings = (patch) => {
      if (patch?.local) localSettings = { ...localSettings, ...patch.local };
      return localSettings;
    };
    let res;
    try {
      res = await switchInstalledModel({ modelId, runtime, updateSettings, isBusy: false });
    } catch (err) {
      if (err instanceof TypeError && /isBusy is not a function/i.test(err.message)) {
        res = await switchInstalledModel({ modelId, runtime, updateSettings, isBusy: () => false });
      } else {
        throw err;
      }
    }
    if (res?.ok) {
      broadcastEvent('config', buildPublicConfig(), events);
      broadcastEvent('settings:changed', buildSettingsView(), events);
    }
    return { result: res, events };
  }

  // Contract E: PPT Studio (M2)
  if (ch.startsWith('ppt:')) {
    const svc = await ensurePptService();
    const method = ch.slice('ppt:'.length);
    if (method === 'draft') {
      const res = await svc.draft(body || {});
      if (res?.ok && res.blueprint) {
        activeBlueprintId = res.blueprint.id;
        broadcastEvent('ppt:blueprint', res.blueprint, events);
      }
      return { result: res, events };
    }
    if (method === 'refine') {
      const res = await svc.refine({ blueprintId: activeBlueprintId, ...(body || {}) });
      if (res?.ok && res.blueprint) {
        activeBlueprintId = res.blueprint.id;
        broadcastEvent('ppt:blueprint', res.blueprint, events);
      }
      return { result: res, events };
    }
    if (method === 'audit') {
      const res = await svc.audit({ blueprintId: activeBlueprintId, ...(body || {}) });
      return { result: res, events };
    }
    if (method === 'attachImage') {
      const res = await svc.attachImage({ blueprintId: activeBlueprintId, ...(body || {}) });
      if (res?.ok && res.blueprint) {
        broadcastEvent('ppt:blueprint', res.blueprint, events);
      }
      return { result: res, events };
    }
    if (method === 'appendSlides') {
      const res = await svc.appendSlides({ blueprintId: activeBlueprintId, ...(body || {}) });
      if (res?.ok && res.blueprint) {
        broadcastEvent('ppt:blueprint', res.blueprint, events);
      }
      return { result: res, events };
    }
    if (method === 'undo') {
      const res = await svc.undo({ blueprintId: activeBlueprintId, ...(body || {}) });
      if (res?.ok && res.blueprint) {
        broadcastEvent('ppt:blueprint', res.blueprint, events);
      }
      return { result: res, events };
    }
    if (method === 'export') {
      const res = await svc.exportPptx({ blueprintId: activeBlueprintId, outputDir: exportsDir, ...(body || {}) });
      return { result: res, events };
    }
  }

  // Contract E: Image Studio (M3)
  if (ch.startsWith('imgstudio:')) {
    const svc = await ensureImgService();
    const method = ch.slice('imgstudio:'.length);
    if (method === 'open') {
      const res = await svc.open(body || {});
      if (res?.ok) broadcastEvent('imgstudio:state', res, events);
      return { result: res, events };
    }
    if (method === 'preview') {
      const res = await svc.preview(body || {});
      if (res?.ok) broadcastEvent('imgstudio:state', res, events);
      return { result: res, events };
    }
    if (method === 'undo') {
      const res = await svc.undo(body || {});
      if (res?.ok) broadcastEvent('imgstudio:state', res, events);
      return { result: res, events };
    }
    if (method === 'export') {
      const res = await svc.exportPng({ outputDir: exportsDir, ...(body || {}) });
      return { result: res, events };
    }
    if (method === 'sendToPpt') {
      const exp = await svc.exportPng({ outputDir: exportsDir, sessionId: body?.sessionId });
      if (!exp?.ok) return { result: exp, events };
      const ppt = await ensurePptService();
      const targetId = body?.blueprintId || activeBlueprintId;
      let res;
      if (targetId && ppt.get({ blueprintId: targetId })) {
        res = await ppt.attachImage({ blueprintId: targetId, slideId: body?.slideId, imagePath: exp.path, caption: body?.caption || 'AI 图像工坊成片' });
      } else {
        res = await ppt.draft({ files: [exp.path], title: body?.title || '图像成片演示' });
      }
      if (res?.ok && res.blueprint) {
        activeBlueprintId = res.blueprint.id;
        broadcastEvent('ppt:blueprint', res.blueprint, events);
      }
      return { result: { ...res, imagePath: exp.path }, events };
    }
  }

  // Contract E: Sheet Studio (M3)
  if (ch.startsWith('sheetstudio:')) {
    const svc = await ensureSheetService();
    const method = ch.slice('sheetstudio:'.length);
    if (method === 'open') {
      const res = await svc.open(body || {});
      if (res?.ok) broadcastEvent('sheetstudio:state', res, events);
      return { result: res, events };
    }
    if (method === 'transform') {
      const res = await svc.transform(body || {});
      if (res?.ok) broadcastEvent('sheetstudio:state', res, events);
      return { result: res, events };
    }
    if (method === 'undo') {
      if (typeof svc.undo !== 'function') {
        throw makeUnmet('M1', 'src/main/office/sheet-studio.js', 'SheetStudioService.undo', 'Missing SheetStudioService.undo');
      }
      const res = svc.undo(body || {});
      if (res?.ok) broadcastEvent('sheetstudio:state', res, events);
      return { result: res, events };
    }
    if (method === 'exportXlsx') {
      const res = await svc.exportFormulaXlsx({ outputDir: exportsDir, ...(body || {}) });
      return { result: res, events };
    }
    if (method === 'sendToPpt') {
      const slideRes = await svc.toPptSlides({ sessionId: body?.sessionId });
      if (!slideRes?.ok) return { result: slideRes, events };
      const ppt = await ensurePptService();
      const targetId = body?.blueprintId || activeBlueprintId;
      let res;
      if (targetId && ppt.get({ blueprintId: targetId })) {
        res = await ppt.appendSlides({
          blueprintId: targetId,
          slides: slideRes.slides,
          sourceFiles: slideRes.sourceFile ? [slideRes.sourceFile] : [],
        });
      } else {
        res = await ppt.draft({
          files: slideRes.sourceFile ? [slideRes.sourceFile.path || slideRes.sourceFile] : [],
          extraSlides: slideRes.slides,
          title: body?.title || '经营数据透视汇报',
        });
      }
      if (res?.ok && res.blueprint) {
        activeBlueprintId = res.blueprint.id;
        broadcastEvent('ppt:blueprint', res.blueprint, events);
      }
      return { result: res, events };
    }
  }

  // Contract E: Redline Diff (M3)
  if (ch.startsWith('diff:')) {
    const svc = await ensureDiffService();
    const method = ch.slice('diff:'.length);
    if (method === 'compare') {
      const res = await svc.compare(body || {});
      if (res?.ok) broadcastEvent('diff:result', res, events);
      return { result: res, events };
    }
    if (method === 'export') {
      const res = await svc.exportReport({ outputDir: exportsDir, ...(body || {}) });
      return { result: res, events };
    }
    if (method === 'sendToPpt') {
      const slideRes = await svc.toPptSlides(body || {});
      if (!slideRes?.ok) return { result: slideRes, events };
      const ppt = await ensurePptService();
      const res = await ppt.draft({
        files: [],
        preset: 'legal-review',
        title: '合同红线差异法务评审',
        extraSlides: slideRes.slides,
      });
      if (res?.ok && res.blueprint) {
        activeBlueprintId = res.blueprint.id;
        broadcastEvent('ppt:blueprint', res.blueprint, events);
      }
      return { result: res, events };
    }
  }

  // Stacked-window layer identification & selection (v1.0 frozen IPC)
  if (ch === 'layer:identifyBox') {
    if (body?.target) {
      lastLayerTarget = body.target;
    }
    return { result: { ok: Boolean(lastLayerTarget), target: lastLayerTarget }, events };
  }
  if (ch === 'layer:select') {
    const req = body && typeof body === 'object' ? body : {};
    const base = req.target || lastLayerTarget || {};
    const pool = Array.isArray(base.overlappingLayers) && base.overlappingLayers.length
      ? base.overlappingLayers
      : (Array.isArray(base.layersHit) ? base.layersHit : []);
    const reqWin = req.windowId ?? req.hwnd;
    const picked = pool.find((l) => {
      if (reqWin !== undefined && reqWin !== null && String(reqWin) !== '') {
        if (String(l.windowId ?? l.hwnd ?? '') === String(reqWin)) return true;
      }
      if (req.pid && l.pid === req.pid && (req.layerIndex === undefined || l.layerIndex === req.layerIndex)) return true;
      if (req.layerIndex !== undefined && l.layerIndex === req.layerIndex) return true;
      return false;
    }) || (req.primary && typeof req.primary === 'object' ? req.primary : null);
    if (!picked) {
      return { result: { ok: false, error: '未找到指定图层' }, events };
    }
    const nextFiles = Array.isArray(picked.files) ? [...picked.files] : [];
    const nextFileNames = Array.isArray(picked.fileNames) ? [...picked.fileNames] : [];
    const nextFileKinds = Array.isArray(picked.fileKinds) ? [...picked.fileKinds] : [];
    const nextTarget = {
      ...base,
      primary: picked,
      files: nextFiles,
      fileNames: nextFileNames,
      fileKinds: nextFileKinds,
      fileSource: nextFiles.length ? (picked.isFolder ? 'folder' : 'active-doc') : 'none',
      displayOriginPx: base.displayOriginPx || { x: 0, y: 0 },
      displayScale: Number.isFinite(base.displayScale) && base.displayScale > 0 ? base.displayScale : 1,
    };
    lastLayerTarget = nextTarget;
    return { result: { ok: true, target: nextTarget }, events };
  }

  // Single-step & Autonomous CU channels
  if (ch === 'cu:plan') {
    const target = body?.target || lastLayerTarget;
    const rawStepJson = body?.rawStepJson || JSON.stringify({
      kind: 'mouse_click',
      x: 260,
      y: 220,
      reason: body?.instruction || '点击目标控件',
    });
    const preview = await cuCtrl.planStep({
      target,
      instruction: body?.instruction || '',
      controls: body?.controls || [],
      complete: async () => rawStepJson,
    });
    broadcastEvent('cu:preview', preview, events);
    return { result: { ok: true, preview }, events };
  }
  if (ch === 'cu:approve') {
    const id = typeof body === 'string' ? body : (body?.id || body?.previewId);
    if (cuCtrl.pending && (!id || cuCtrl.pending.id === id)) {
      const res = await cuCtrl.approveStep(cuCtrl.pending.id);
      return { result: res, events };
    }
    return { result: { ok: true, id }, events };
  }
  if (ch === 'cu:autonomous') {
    const target = body?.target || lastLayerTarget;
    const stepsSeq = Array.isArray(body?.rawStepsJson) && body.rawStepsJson.length
      ? body.rawStepsJson
      : [JSON.stringify({ kind: 'done', reason: '已完成自主演示步骤' })];
    let idx = 0;
    const res = await cuCtrl.runAutonomous({
      target,
      instruction: body?.instruction || '',
      maxSteps: body?.maxSteps || stepsSeq.length,
      settleMs: 10,
      complete: async () => stepsSeq[Math.min(idx++, stepsSeq.length - 1)],
    });
    return { result: res, events };
  }

  // Contract E: Multi-Step CU Workflow (M4)
  if (ch === 'cu:planWorkflow') {
    if (typeof cuCtrl.planWorkflow !== 'function') {
      throw makeUnmet('M4', 'src/main/context/computer-use.js', 'ComputerUseController.planWorkflow', 'Missing planWorkflow');
    }
    if (forceCuPlanError || body?.forcePlanError) {
      return { result: { ok: false, error: body?.forcePlanError || forceCuPlanError }, events };
    }
    const wf = await cuCtrl.planWorkflow({
      target: body?.target || lastLayerTarget,
      instruction: body?.instruction || '',
      controls: body?.controls || [],
      complete: async () => body?.rawPlanJson || JSON.stringify({
        steps: [
          { kind: 'mouse_click', x: 240, y: 220, reason: '定位版本号行' },
          { kind: 'key_type', text: 'v0.6.1', reason: '更新版本号为 v0.6.1' },
          { kind: 'key_hotkey', keys: 'Ctrl+S', reason: '保存文件' },
        ],
      }),
    });
    broadcastEvent('cu:workflow', wf, events);
    return { result: { ok: true, workflow: wf }, events };
  }
  if (ch === 'cu:runWorkflowStep') {
    if (typeof cuCtrl.runWorkflowStep !== 'function') {
      throw makeUnmet('M4', 'src/main/context/computer-use.js', 'ComputerUseController.runWorkflowStep', 'Missing runWorkflowStep');
    }
    let workflowId;
    let stepIndex;
    let allowHighRisk = false;
    if (Array.isArray(body)) {
      [workflowId, stepIndex] = body;
      allowHighRisk = Boolean(body[2]?.allowHighRisk ?? body[2]);
    } else if (body && typeof body === 'object') {
      workflowId = body.workflowId ?? body.id;
      stepIndex = body.stepIndex ?? body.index;
      allowHighRisk = Boolean(body.allowHighRisk ?? body.opts?.allowHighRisk);
    }
    const res = await cuCtrl.runWorkflowStep(workflowId, stepIndex, { allowHighRisk });
    broadcastEvent('cu:stepStatus', res, events);
    return { result: res, events };
  }
  if (ch === 'cu:runWorkflowAll') {
    if (typeof cuCtrl.runWorkflowAll !== 'function') {
      throw makeUnmet('M4', 'src/main/context/computer-use.js', 'ComputerUseController.runWorkflowAll', 'Missing runWorkflowAll');
    }
    let workflowId;
    let opts = {};
    if (typeof body === 'string') {
      workflowId = body;
    } else if (Array.isArray(body)) {
      workflowId = body[0];
      opts = (body[1] && typeof body[1] === 'object') ? body[1] : {};
    } else if (body && typeof body === 'object') {
      workflowId = body.workflowId ?? body.id;
      opts = (body.opts && typeof body.opts === 'object') ? body.opts : body;
    }
    const res = await cuCtrl.runWorkflowAll(workflowId, {
      settleMs: opts.settleMs ?? 10,
      ...(opts.mouseInterruptPx !== undefined ? { mouseInterruptPx: opts.mouseInterruptPx } : {}),
      onStepStatus: (st) => broadcastEvent('cu:stepStatus', st, events),
    });
    return { result: res, events };
  }
  if (ch === 'cu:updateWorkflowStep') {
    if (typeof cuCtrl.updateWorkflowStep !== 'function') {
      throw makeUnmet('M1', 'src/main/context/computer-use.js', 'ComputerUseController.updateWorkflowStep', 'Missing updateWorkflowStep');
    }
    let workflowId;
    let stepIndex;
    let patch = {};
    if (Array.isArray(body)) {
      [workflowId, stepIndex, patch] = body;
    } else if (body && typeof body === 'object') {
      workflowId = body.workflowId ?? body.id;
      stepIndex = body.stepIndex ?? body.index;
      if (body.patch && typeof body.patch === 'object') {
        patch = body.patch;
      } else {
        patch = {};
        if (body.enabled !== undefined) patch.enabled = body.enabled;
        if (body.text !== undefined) patch.text = body.text;
        if (body.keys !== undefined) patch.keys = body.keys;
        if (body.reason !== undefined) patch.reason = body.reason;
      }
    }
    const res = cuCtrl.updateWorkflowStep(workflowId, stepIndex, patch);
    return { result: { ...res, workflow: cuCtrl.getWorkflow?.(workflowId) || null }, events };
  }

  // Contract E: Skills (M4)
  if (ch === 'skills:list') {
    skillsRegistry.reload();
    return { result: skillsRegistry.list(), events };
  }
  if (ch === 'skills:toggle') {
    const id = body?.id;
    const enabled = Boolean(body?.enabled);
    if (enabled) disabledSkills.delete(id);
    else disabledSkills.add(id);
    broadcastEvent('settings:changed', buildSettingsView(), events);
    return { result: { ok: true, skills: skillsRegistry.list() }, events };
  }
  if (ch === 'skills:save') {
    const regMod = await loadContract('src/main/skills/registry.js', 'M4');
    const saveFn = typeof skillsRegistry.saveUserSkill === 'function'
      ? (s) => skillsRegistry.saveUserSkill(userSkillsDir, s)
      : (typeof regMod.saveUserSkill === 'function' ? (s) => regMod.saveUserSkill(userSkillsDir, s, { builtinIds: skillsRegistry.builtinIds }) : null);
    if (!saveFn) {
      throw makeUnmet('M4', 'src/main/skills/registry.js', 'saveUserSkill', 'Missing saveUserSkill');
    }
    const res = await saveFn(body);
    skillsRegistry.reload();
    broadcastEvent('settings:changed', buildSettingsView(), events);
    return { result: res, events };
  }
  if (ch === 'skills:delete') {
    const regMod = await loadContract('src/main/skills/registry.js', 'M4');
    const delFn = typeof skillsRegistry.deleteUserSkill === 'function'
      ? (id) => skillsRegistry.deleteUserSkill(userSkillsDir, id)
      : (typeof regMod.deleteUserSkill === 'function' ? (id) => regMod.deleteUserSkill(userSkillsDir, id, { builtinIds: skillsRegistry.builtinIds }) : null);
    if (!delFn) {
      throw makeUnmet('M4', 'src/main/skills/registry.js', 'deleteUserSkill', 'Missing deleteUserSkill');
    }
    const id = typeof body === 'string' ? body : body?.id;
    const res = await delFn(id);
    skillsRegistry.reload();
    broadcastEvent('settings:changed', buildSettingsView(), events);
    return { result: res, events };
  }

  // Organize (Baseline + M4)
  if (ch === 'organize:plan') {
    const files = Array.isArray(body) ? body : (body?.files || []);
    const opts = Array.isArray(body) ? {} : { baseDir: body?.baseDir, mode: body?.mode, customRule: body?.customRule };
    const plan = await planOrganize(files, opts);
    lastOrganizePlan = plan;
    broadcastEvent('organize:plan', plan, events);
    return { result: { ok: true, plan }, events };
  }
  if (ch === 'organize:apply') {
    const plan = body?.plan || lastOrganizePlan;
    const res = applyOrganize(plan, {
      overrides: body?.overrides || {},
      excludedIds: body?.excludedIds || [],
      historyDir: orgHistoryDir,
    });
    broadcastEvent('organize:done', res, events);
    return { result: res, events };
  }
  if (ch === 'organize:undo') {
    const txId = typeof body === 'string' ? body : body?.txId;
    const res = undoOrganize(txId, { historyDir: orgHistoryDir });
    return { result: res, events };
  }
  if (ch === 'organize:history') {
    return { result: listOrganizeHistory({ historyDir: orgHistoryDir }), events };
  }

  // Archive (Baseline + M4)
  if (ch === 'archive:history') {
    return { result: archiver.listHistory(), events };
  }
  if (ch === 'archive:pending') {
    return { result: archiver.listPending(), events };
  }
  if (ch === 'archive:activeFiles') {
    return { result: [], events };
  }
  if (ch === 'archive:schedule') {
    const normalized = { ...(body || {}), path: body?.path || body?.filePath };
    const res = archiver.scheduleFromClosed(normalized);
    return { result: res, events };
  }
  if (ch === 'archive:now') {
    const jobId = typeof body === 'string' ? body : body?.jobId;
    const res = archiver.archiveNow(jobId);
    if (res?.ok && res.entry?.id && typeof archiver.enrichEntryExcerpt === 'function') {
      await archiver.enrichEntryExcerpt(res.entry.id);
    }
    broadcastEvent('settings:changed', buildSettingsView(), events);
    return { result: res, events };
  }
  if (ch === 'archive:changeCategory') {
    const res = archiver.changeCategory(body?.jobId, body?.category);
    return { result: res, events };
  }
  if (ch === 'archive:cancel') {
    const jobId = typeof body === 'string' ? body : body?.jobId;
    const res = archiver.cancelPending(jobId);
    return { result: res, events };
  }
  if (ch === 'archive:undo') {
    const entryId = typeof body === 'string' ? body : body?.entryId;
    const res = archiver.undoArchive(entryId);
    broadcastEvent('settings:changed', buildSettingsView(), events);
    return { result: res, events };
  }
  if (ch === 'archive:query') {
    if (typeof archiver.queryHistory !== 'function') {
      throw makeUnmet('M4', 'src/main/archive/auto-archiver.js', 'AutoArchiver.queryHistory', 'Missing queryHistory');
    }
    const items = archiver.queryHistory(body || {});
    broadcastEvent('archive:memory', { items }, events);
    return { result: { ok: true, items }, events };
  }
  if (ch === 'archive:digestToPpt') {
    const ppt = await ensurePptService();
    const ids = new Set(body?.entryIds || []);
    const hist = archiver.listHistory().filter((e) => !e.undoneAt && (ids.size === 0 || ids.has(e.id)));
    const filePaths = hist.map((e) => e.to).filter((p) => fs.existsSync(p));
    const res = await ppt.draft({
      files: filePaths,
      preset: 'weekly-report',
      title: body?.title || '本周归档资料周报汇总',
    });
    if (res?.ok && res.blueprint) {
      activeBlueprintId = res.blueprint.id;
      broadcastEvent('ppt:blueprint', res.blueprint, events);
    }
    return { result: res, events };
  }

  return { result: { ok: false, error: `Unknown channel: ${ch}` }, status: 404, events };
}

// ------------------------------------------------------------------ HTTP Server

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (err) { reject(err); }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  let url;
  let pathname;
  try {
    url = new URL(req.url, 'http://127.0.0.1');
    pathname = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ ok: false, error: 'Malformed URI' }));
  }

  // SSE stream
  if (req.method === 'GET' && pathname === '/api/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    res.write(': connected\n\n');
    sseClients.add(res);
    const keepalive = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        clearInterval(keepalive);
        sseClients.delete(res);
      }
    }, 3000);
    if (typeof keepalive.unref === 'function') keepalive.unref();
    req.on('close', () => {
      clearInterval(keepalive);
      sseClients.delete(res);
    });
    return;
  }

  // Test control helpers
  if (req.method === 'GET' && pathname === '/__control/info') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({
      scratchDir,
      exportsDir,
      userSkillsDir,
      archiveRootDir,
      orgHistoryDir,
      config: buildPublicConfig(),
    }));
  }
  if (req.method === 'POST' && pathname === '/__control/state') {
    let body = {};
    try { body = await readJsonBody(req); } catch { body = {}; }
    if ('lastLayerTarget' in body) lastLayerTarget = body.lastLayerTarget;
    if ('forceCuPlanError' in body) forceCuPlanError = String(body.forceCuPlanError || '');
    if ('uiLanguage' in body && typeof body.uiLanguage === 'string') uiLanguage = body.uiLanguage;
    if (Array.isArray(body.installedImageModels)) {
      installedImageModels.clear();
      for (const id of body.installedImageModels) installedImageModels.add(String(id));
    }
    if (Array.isArray(body.failingImageModels)) {
      failingImageModels.clear();
      for (const id of body.failingImageModels) failingImageModels.add(String(id));
    }
    if (body.cloudState && typeof body.cloudState === 'object') {
      cloudState = { ...cloudState, ...body.cloudState };
    }
    if (body.archiveCfg && typeof body.archiveCfg === 'object') {
      archiveCfg = { ...archiveCfg, ...body.archiveCfg };
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ ok: true, config: buildPublicConfig(), settings: buildSettingsView() }));
  }
  if (req.method === 'POST' && pathname === '/__control/emit') {
    let body = {};
    try { body = await readJsonBody(req); } catch { body = {}; }
    if (body?.channel) {
      broadcastEvent(String(body.channel), body.payload);
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ ok: true }));
  }

  // API invoke router: POST /api/:channel
  if (req.method === 'POST' && pathname.startsWith('/api/')) {
    const channel = pathname.slice('/api/'.length);
    let body = {};
    try {
      body = await readJsonBody(req);
    } catch (err) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: false, error: `Invalid JSON body: ${err.message}` }));
    }

    try {
      const out = await dispatchChannel(channel, body);
      const status = out.status || 200;
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ __envelope: true, result: out.result, events: out.events || [] }));
    } catch (err) {
      if (err && err.unmetContract) {
        res.writeHead(501, { 'Content-Type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify({
          __envelope: true,
          result: {
            ok: false,
            unmetContract: true,
            milestone: err.milestone,
            module: err.module,
            symbol: err.symbol,
            error: err.message,
          },
          events: [],
        }));
      }
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({
        __envelope: true,
        result: { ok: false, error: err?.message || String(err) },
        events: [],
      }));
    }
  }

  // Browser-automatic favicon request (prevents spurious 404 console error without touching production HTML)
  if (req.method === 'GET' && pathname === '/favicon.ico') {
    res.writeHead(204);
    return res.end();
  }

  // Static production file serving (EXACT unmodified HTML/JS/CSS, jailed to repoRoot)
  if (req.method === 'GET') {
    const rel = pathname.replace(/^\/+/, '');
    const resolved = path.resolve(repoRoot, rel);
    if (!resolved.startsWith(repoRoot + path.sep) || !fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not found');
    }
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    fs.createReadStream(resolved).pipe(res);
    return;
  }

  res.writeHead(405).end();
});

server.listen(requestedPort, '127.0.0.1', () => {
  const { port } = server.address();
  process.stdout.write(JSON.stringify({
    port,
    scratchDir,
    exportsDir,
    userSkillsDir,
    archiveRootDir,
    orgHistoryDir,
  }) + '\n');
});

function cleanup() {
  try { archiver.dispose(); } catch {}
  for (const res of sseClients) {
    try { res.end(); } catch {}
  }
  try { server.close(); } catch {}
  if (ownsScratch) {
    try { fs.rmSync(scratchDir, { recursive: true, force: true }); } catch {}
  }
  process.exit(0);
}

process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);
