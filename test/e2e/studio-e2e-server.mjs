#!/usr/bin/env node
/**
 * Reusable Electron-free Interactive Studio E2E Server (M5).
 *
 * - 100% drop-in compatible with `ZHIDIAN_E2E_SERVER=test/e2e/studio-e2e-server.mjs`
 *   in `test/e2e/opaque/run_all.py` and `test/e2e/smoke-studios.py`.
 * - Exercises production `src/main/ipc-studios.js` (`registerStudioIpc`, `buildModelHudMeta`,
 *   `parseOrganizePlanArg`) + real M1-M4 Electron-free services against unmodified
 *   `src/renderer/overlay.html` and `src/renderer/settings.html` under strict CSP.
 * - Seeds genuine binary fixtures (.docx, .xlsx, .pdf, RGBA .png, .md) in `<scratchDir>/fixtures`.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import JSZip from 'jszip';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

import { MODELS, SOURCES, getModel, localName } from '../../src/main/local/catalog.js';
import { LocalRuntime } from '../../src/main/local/runtime.js';
import { IMAGE_MODELS, IMAGE_SOURCES } from '../../src/main/image-models/catalog.js';
import { DOCUMENT_THEMES } from '../../src/core/document-themes.js';
import { SkillsRegistry } from '../../src/main/skills/registry.js';
import { AutoArchiver } from '../../src/main/archive/auto-archiver.js';
import { planOrganize, applyOrganize, undoOrganize, listOrganizeHistory } from '../../src/main/office/organize.js';
import { ComputerUseController } from '../../src/main/context/computer-use.js';
import { selectLayerFromTarget } from '../../src/main/context/cu-runtime.js';
import { decodeImageRgba, encodeRgbaPng, sniffImageFormat } from '../../src/main/office/image-codec.js';
import { inspectPptx } from '../../src/main/office/pptx-inspect.js';
import { writeXlsx } from '../../src/main/office/sheet.js';
import { buildModelHudMeta, parseOrganizePlanArg, registerStudioIpc } from '../../src/main/ipc-studios.js';

let canvasModPromise = null;
async function loadCanvasModule() {
  if (!canvasModPromise) {
    canvasModPromise = import('@napi-rs/canvas').catch(() => null);
  }
  return canvasModPromise;
}

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../..');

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
  : fs.mkdtempSync(path.join(os.tmpdir(), 'zhidian-studio-e2e-'));

const runtimeDir = path.join(scratchDir, 'local-runtime');
const userSkillsDir = path.join(scratchDir, 'user-skills');
const archiveRootDir = path.join(scratchDir, 'ZhiDianArchive');
const archiveHistFile = path.join(scratchDir, 'archive-history.json');
const orgHistoryDir = path.join(scratchDir, 'org-history');
const exportsDir = path.join(scratchDir, 'exports');
const fixturesDir = path.join(scratchDir, 'fixtures');

for (const d of [runtimeDir, userSkillsDir, archiveRootDir, orgHistoryDir, exportsDir, fixturesDir]) {
  fs.mkdirSync(d, { recursive: true });
}

// Seed sparse GGUF files so real LocalRuntime.modelInstalled() recognizes 9B-Fused / 4B-Fused / 4B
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

// ------------------------------------------------------------------ Seed Real Binary Fixtures

function xmlEsc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

async function createRealDocx(filePath, title, paragraphs) {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`);
  const body = [
    `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>${xmlEsc(title)}</w:t></w:r></w:p>`,
    ...paragraphs.map((p) => `<w:p><w:r><w:t>${xmlEsc(p)}</w:t></w:r></w:p>`),
  ].join('');
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr/></w:body></w:document>`);
  const buf = await zip.generateAsync({ type: 'nodebuffer' });
  fs.writeFileSync(filePath, buf);
  return filePath;
}

async function seedFixtures() {
  const briefDocx = await createRealDocx(
    path.join(fixturesDir, '星辰科技Q4产品发布规划.docx'),
    '星辰科技 Q4 旗舰版本发布规划',
    [
      '一、核心架构升级：默认搭载 Qwen3.5-9B-Fused 本地融合视觉模型，1.28M 定位像素。',
      '二、多模态工坊体验：支持从截图直出交互式 PPT、多步修图与实时数据透视。',
      '三、交付里程碑：11月完成引擎封版，12月开启全量政企私有化部署。',
    ],
  );

  const xlsxBuf = await writeXlsx([
    {
      name: 'Q4财务',
      rows: [
        ['部门', 'Q3营收', 'Q4营收', '同比'],
        ['产品订阅', '¥128.5万', '¥186.2万', '+44.9%'],
        ['企业授权', '¥84.0万', '¥119.8万', '+42.6%'],
        ['云端成本', '-22.4', '-11.2', '-50.0%'],
        ['净利润', '¥190.1万', '¥294.8万', '+55.1%'],
      ],
    },
  ]);
  const finXlsx = path.join(fixturesDir, 'Q4经营财务报表.xlsx');
  fs.writeFileSync(finXlsx, xlsxBuf);

  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const page = pdfDoc.addPage([595, 420]);
  page.drawText('ZhiDian v1.0 Qwen3.5-9B-Fused Architecture Brief', { x: 40, y: 360, size: 18, font, color: rgb(0.1, 0.2, 0.45) });
  page.drawText('Milestone Q4: Local 9B-Fused (3.89 GB, 98.44% pass rate).', { x: 40, y: 320, size: 12, font });
  const roadmapPdf = path.join(fixturesDir, '架构白皮书.pdf');
  fs.writeFileSync(roadmapPdf, Buffer.from(await pdfDoc.save()));

  const posterW = 320;
  const posterH = 200;
  const posterRgba = new Uint8Array(posterW * posterH * 4);
  for (let y = 40; y < 160; y++) {
    for (let x = 80; x < 240; x++) {
      const idx = (y * posterW + x) * 4;
      const inInner = x >= 120 && x < 200 && y >= 75 && y < 125;
      posterRgba[idx] = inInner ? 52 : 50;
      posterRgba[idx + 1] = inInner ? 245 : 140;
      posterRgba[idx + 2] = inInner ? 197 : 220;
      posterRgba[idx + 3] = 255;
    }
  }
  const posterPng = path.join(fixturesDir, '旗舰产品主视觉.png');
  fs.writeFileSync(posterPng, encodeRgbaPng({ rgba: posterRgba, width: posterW, height: posterH }));

  const contractV1 = await createRealDocx(
    path.join(fixturesDir, '星辰采购合同_v1.docx'),
    '星辰科技年度软件采购合同（第一版）',
    [
      '第一条 甲方：星辰科技有限公司，乙方：清风数据服务有限公司。',
      '第二条 付款周期：验收合格后 30日 内支付全部合同款项。',
      '第三条 违约责任：任何一方违约须支付合同总额 5% 作为违约金。',
      '第四条 争议解决：双方应本着诚实信用原则友好协商解决。',
    ],
  );
  const contractV2 = await createRealDocx(
    path.join(fixturesDir, '星辰采购合同_v2.docx'),
    '星辰科技年度软件采购合同（修订版）',
    [
      '第一条 甲方：星辰科技有限公司，乙方：云海智能技术有限公司。',
      '第二条 付款周期：验收合格后 15日 内支付全部合同款项。',
      '第三条 违约责任：任何一方违约须支付合同总额 15% 作为违约金。',
      '第四条 争议解决：双方应本着诚实信用与互信原则友好协商解决。',
    ],
  );

  const weeklyMd = path.join(fixturesDir, '本周研发总结.md');
  fs.writeFileSync(weeklyMd, '# 本周研发总结\n已完成 Qwen3.5-9B-Fused 交互式工作台全链路集成。\n', 'utf8');

  return { briefDocx, finXlsx, roadmapPdf, posterPng, contractV1, contractV2, weeklyMd };
}

// ------------------------------------------------------------------ Pure-Node Office Tools

async function openPdfPureNode(filePath) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const data = new Uint8Array(fs.readFileSync(filePath));
  const stdFontDir = pathToFileURL(path.resolve(repoRoot, 'node_modules/pdfjs-dist/standard_fonts')).href.replace(/\/?$/, '/');
  const loadingTask = pdfjs.getDocument({ data, standardFontDataUrl: stdFontDir, verbosity: 0, isEvalSupported: false });
  const doc = await loadingTask.promise;
  const text = async (n) => {
    const p = await doc.getPage(n);
    const tc = await p.getTextContent();
    return tc.items.map((it) => it.str || '').join(' ');
  };
  return {
    pages: doc.numPages,
    text,
    pageText: (n) => text(n),
    async render(n, scale = 1.2) {
      const p = await doc.getPage(n);
      const vp = p.getViewport({ scale });
      const width = Math.max(1, Math.round(vp.width));
      const height = Math.max(1, Math.round(vp.height));
      const canvasMod = await loadCanvasModule();
      if (typeof canvasMod?.createCanvas === 'function') {
        try {
          const c = canvasMod.createCanvas(width, height);
          return { buffer: c.toBuffer('image/png'), width: c.width, height: c.height };
        } catch {
          // fall through to pure-Node PNG
        }
      }
      return {
        buffer: encodeRgbaPng({ rgba: new Uint8Array(width * height * 4), width, height }),
        width,
        height,
      };
    },
    async close() {
      try { await doc.cleanup(); } catch {}
      try { await loadingTask.destroy(); } catch {}
    },
  };
}

async function decodeRgbaPureOrCanvas(filePath) {
  return decodeImageRgba(filePath, null);
}

const officeTools = {
  openPdf: openPdfPureNode,
  decodeRgba: decodeRgbaPureOrCanvas,
  encodePng: encodeRgbaPng,
  decodeImage: async (fp) => {
    const buf = fs.readFileSync(fp);
    if (sniffImageFormat(buf) === 'png' && buf.length >= 24) {
      const width = buf.readUInt32BE(16);
      const height = buf.readUInt32BE(20);
      return {
        width,
        height,
        w: width,
        h: height,
        buffer: buf,
        dataUrl: `data:image/png;base64,${buf.toString('base64')}`,
      };
    }
    const canvasMod = await loadCanvasModule();
    if (typeof canvasMod?.loadImage === 'function' && typeof canvasMod?.createCanvas === 'function') {
      const img = await canvasMod.loadImage(buf);
      const c = canvasMod.createCanvas(img.width, img.height);
      c.getContext('2d').drawImage(img, 0, 0);
      const pngBuf = c.toBuffer('image/png');
      return {
        width: img.width,
        height: img.height,
        w: img.width,
        h: img.height,
        buffer: pngBuf,
        dataUrl: `data:image/png;base64,${pngBuf.toString('base64')}`,
      };
    }
    throw new Error('缺少离线图像解码器 (@napi-rs/canvas)');
  },
};

// ------------------------------------------------------------------ Live Services + Production IPC Registry

let uiLanguage = 'zh-CN';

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
let lastOrganizePlan = null;
let lastLayerTarget = null;
const cuExecutedSteps = [];

const runtime = new LocalRuntime({
  baseDir: runtimeDir,
  getConfig: () => localSettings,
});

const skillsRegistry = new SkillsRegistry({
  dirs: [path.join(repoRoot, 'skills'), userSkillsDir],
  getDisabled: () => [...disabledSkills],
});

const archiveCfg = { enabled: true, rootDir: archiveRootDir, countdownSec: 8, ignoredPaths: [] };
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

// SSE Event Bus + Per-request Event Collector
let eventSeq = 0;
const sseClients = new Set();
const collectorStore = new AsyncLocalStorage();

function broadcastEvent(channel, payload, collector = collectorStore.getStore() || null) {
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
  if (info?.preview) broadcastEvent('cu:preview', { ...info.preview, pausedHighRisk: true });
});

function buildPublicConfig() {
  const active = runtime.activeModel();
  const hudMeta = buildModelHudMeta(runtime);
  return {
    uiLanguage,
    brain: active ? `${active.label} · 本机离线` : 'Qwen3.5-9B-Fused · 本机离线',
    where: 'local',
    cloud: { name: '联网模型', host: '', on: false },
    actions: { template: actionSettings.template || 'business' },
    ...hudMeta,
    local: {
      modelId: localSettings.modelId,
      mode: localSettings.mode,
      tier: runtime.tier(),
      ready: true,
      state: 'ready',
      modelsReady: runtime.installedModels(),
      ...hudMeta,
    },
    activeFiles: [],
    ...(lastLayerTarget ? { lastLayer: lastLayerTarget } : {}),
  };
}

function buildSettingsView() {
  const status = runtime.status();
  const models = MODELS.map((m) => ({ ...m, installed: runtime.modelInstalled(m) }));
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
    actions: { ...actionSettings, templates: DOCUMENT_THEMES },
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
      provider: 'openai',
      presetId: 'openai',
      vision: 'auto',
      presets: [{ id: 'openai', provider: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', models: ['gpt-4o-mini', 'gpt-4o'] }],
      profiles: [],
      activeProfileId: '',
      providers: [{ id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', models: ['gpt-4o-mini', 'gpt-4o'] }],
      model: '',
      baseUrl: '',
      effort: 'medium',
      host: '',
      label: '未配置',
      enabled: false,
      byDefault: false,
      webSearch: false,
      webSearchPossible: false,
      configured: false,
      available: false,
      hasKey: false,
      keyHint: '',
      keyLost: false,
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
        models: IMAGE_MODELS.map((m) => ({ ...m, installed: false })),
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

// Lightweight in-memory ipcMain adapter driving REAL production src/main/ipc-studios.js!
const ipcHandlers = new Map();
const fakeIpcMain = {
  handle(channel, fn) {
    ipcHandlers.set(channel, fn);
  },
};

function buildDefaultWorkflowPlanJson(req = {}) {
  const instr = String(req?.instruction || '');
  const isEnReq = req?.lang === 'en' || (instr.length > 0 && !/[\u4e00-\u9fff]/.test(instr));
  const verMatches = instr.match(/v?\d+\.\d+\.\d+/g);
  const ver = verMatches ? verMatches[verMatches.length - 1] : (isEnReq ? '1.0.0' : 'v1.0.0');
  if (isEnReq) {
    return JSON.stringify({
      steps: [
        { kind: 'mouse_click', x: 240, y: 220, reason: 'Locate "version": "0.9.9" in package.json' },
        { kind: 'key_type', text: ver, reason: `Bump version to ${ver}` },
        { kind: 'key_hotkey', keys: 'Ctrl+S', reason: 'Save file (Ctrl+S)' },
      ],
    });
  }
  return JSON.stringify({
    steps: [
      { kind: 'mouse_click', x: 240, y: 220, reason: '定位 package.json 版本号行' },
      { kind: 'key_type', text: ver, reason: `更新版本号为 ${ver}` },
      { kind: 'key_hotkey', keys: 'Ctrl+S', reason: '保存文件 (Ctrl+S)' },
    ],
  });
}

registerStudioIpc({
  ipcMain: fakeIpcMain,
  fromOverlay: () => true,
  fromSettings: () => true,
  send: (ch, payload) => broadcastEvent(ch, payload),
  toast: (text, kind) => broadcastEvent('toast', { text, kind }),
  pushSettings: () => broadcastEvent('settings:changed', buildSettingsView()),
  publicConfig: buildPublicConfig,
  getSettings: () => ({ local: localSettings, actions: actionSettings, computerUse: { mouseInterruptPx: 24 } }),
  updateSettings: (patch) => {
    if (patch?.local) localSettings = { ...localSettings, ...patch.local };
    if (patch?.actions) actionSettings = { ...actionSettings, ...patch.actions };
  },
  getRuntime: () => runtime,
  getBrain: () => ({
    available: () => false,
    complete: null,
  }),
  getState: () => ({ ask: null, fileSnapshot: { controls: [] } }),
  getDesktopContext: () => ({ busy: false }),
  getComputerUse: () => cuCtrl,
  getLastLayerTarget: () => lastLayerTarget,
  getAutoArchiver: () => archiver,
  getSkillsRegistry: () => skillsRegistry,
  getImageModels: () => null,
  userSkillsDir: () => userSkillsDir,
  documentsDir: () => exportsDir,
  tools: officeTools,
});

// ------------------------------------------------------------------ Channel Router

async function dispatchChannel(rawChannel, body) {
  const ch = rawChannel.replace(/^c:/, '');
  const fullCh = `c:${ch}`;
  const events = [];
  return collectorStore.run(events, async () => {
    // Fire-and-forget overlay lifecycle notifications
    if (['exit', 'beat', 'rects', 'idleContent', 'copy', 'openSettings', 'stop', 'context:cancel', 'cu:cancel', 'cu:stop', 'settings:seen', 'rpc', 'unpin', 'clear', 'newThread', 'via', 'reask'].includes(ch)) {
      return { result: { ok: true }, events };
    }

    // Settings
    if (ch === 'settings:get') return { result: buildSettingsView(), events };
    if (ch === 'settings:update') {
      if (body?.uiLanguage === 'en' || body?.uiLanguage === 'zh-CN') uiLanguage = body.uiLanguage;
      if (body?.local?.modelId !== undefined) localSettings.modelId = body.local.modelId;
      if (body?.actions?.template) actionSettings.template = body.actions.template;
      const view = buildSettingsView();
      broadcastEvent('settings:changed', view, events);
      broadcastEvent('config', buildPublicConfig(), events);
      return { result: view, events };
    }

    // Stacked-window layer identification & selection (frozen M1 IPC contract)
    if (ch === 'layer:identifyBox') {
      if (body?.target?.primary) {
        lastLayerTarget = body.target;
      }
      return { result: { ok: Boolean(lastLayerTarget), target: lastLayerTarget }, events };
    }
    if (ch === 'layer:matchClipboard') {
      return { result: { ok: Boolean(lastLayerTarget), target: lastLayerTarget }, events };
    }
    if (ch === 'layer:select') {
      const req = body && typeof body === 'object' ? body : {};
      const base = req.target || lastLayerTarget;
      const sel = selectLayerFromTarget(base, req, { defaultOriginPx: { x: 0, y: 0 }, defaultScale: 1 });
      if (!sel.ok || !sel.target) {
        return { result: sel, events };
      }
      const picked = sel.target.primary;
      const nextFiles = Array.isArray(picked?.files) ? [...picked.files] : [];
      const nextFileNames = Array.isArray(picked?.fileNames) ? [...picked.fileNames] : [];
      const nextFileKinds = Array.isArray(picked?.fileKinds) ? [...picked.fileKinds] : [];
      const nextTarget = {
        ...sel.target,
        files: nextFiles,
        fileNames: nextFileNames,
        fileKinds: nextFileKinds,
        fileSource: nextFiles.length ? (picked?.isFolder ? 'folder' : 'active-doc') : 'none',
      };
      lastLayerTarget = nextTarget;
      return { result: { ok: true, target: nextTarget }, events };
    }

    // Single-step CU preview & approve + context file resolution fallback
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
    if (ch === 'context:resolveFiles') {
      return { result: { ok: false, matched: 0, unresolved: [], warnings: [] }, events };
    }

    // Multi-step CU workflow: supply deterministic default plan when caller omits rawPlanJson
    if (ch === 'cu:planWorkflow') {
      const req = { ...(body || {}) };
      if (!req.rawPlanJson) req.rawPlanJson = buildDefaultWorkflowPlanJson(req);
      const handler = ipcHandlers.get(fullCh);
      const result = await handler({}, req);
      return { result, events };
    }
    if (ch === 'cu:updateWorkflowStep') {
      const req = Array.isArray(body)
        ? {
            workflowId: body[0],
            stepIndex: body[1],
            ...(body[2] && typeof body[2] === 'object' && !Array.isArray(body[2]) ? body[2] : {}),
          }
        : (body || {});
      const handler = ipcHandlers.get(fullCh);
      const result = await handler({}, req);
      return { result, events };
    }
    if (ch === 'cu:runWorkflowAll') {
      const req = typeof body === 'string'
        ? { workflowId: body, settleMs: 10 }
        : Array.isArray(body)
          ? { workflowId: body[0], settleMs: 10, ...(body[1] || {}) }
          : { settleMs: 10, ...(body || {}) };
      const handler = ipcHandlers.get(fullCh);
      const result = await handler({}, req);
      return { result, events };
    }
    if (ch === 'cu:runWorkflowStep') {
      const req = Array.isArray(body)
        ? { workflowId: body[0], stepIndex: body[1], allowHighRisk: (body[2]?.allowHighRisk ?? body[2]) === true }
        : (body || {});
      const handler = ipcHandlers.get(fullCh);
      const result = await handler({}, req);
      return { result, events };
    }

    // Archive query with optional locale filter for bilingual Playground isolation
    if (ch === 'archive:query' && body?.locale) {
      const loc = String(body.locale);
      const itemsAll = archiver.queryHistory(body || {});
      const items = itemsAll.filter((it) => !it.locale || it.locale === loc);
      broadcastEvent('archive:memory', { items }, events);
      return { result: { ok: true, items }, events };
    }

    // Production ipc-studios.js handlers (Contract E)
    if (ipcHandlers.has(fullCh)) {
      const handler = ipcHandlers.get(fullCh);
      const result = await handler({}, body);
      return { result, events };
    }

    // Baseline Skills list/toggle
    if (ch === 'skills:list') {
      skillsRegistry.reload();
      return { result: skillsRegistry.list(), events };
    }
    if (ch === 'skills:toggle') {
      const id = body?.id;
      if (body?.enabled) disabledSkills.delete(id);
      else disabledSkills.add(id);
      broadcastEvent('settings:changed', buildSettingsView(), events);
      return { result: { ok: true, skills: skillsRegistry.list() }, events };
    }

    // Organize (4-mode + Undo)
    if (ch === 'organize:plan') {
      const { files, opts } = parseOrganizePlanArg(body, []);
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
      return { result: undoOrganize(txId, { historyDir: orgHistoryDir }), events };
    }
    if (ch === 'organize:history') {
      return { result: listOrganizeHistory({ historyDir: orgHistoryDir }), events };
    }
    if (ch === 'context:run') {
      const files = Array.isArray(body?.files) && body.files.length ? body.files : [fixtures.briefDocx, fixtures.finXlsx];
      const plan = await planOrganize(files, { mode: body?.mode || 'category' });
      lastOrganizePlan = plan;
      return { result: { ok: true, message: '已生成整理方案', organizePlan: plan }, events };
    }

    // Archive (baseline + sync archiveNow + async OOXML enrichment)
    if (ch === 'archive:history') return { result: archiver.listHistory(), events };
    if (ch === 'archive:pending') return { result: archiver.listPending(), events };
    if (ch === 'archive:activeFiles') return { result: [], events };
    if (ch === 'archive:schedule') {
      const normalized = { ...(body || {}), path: body?.path || body?.filePath };
      return { result: archiver.scheduleFromClosed(normalized), events };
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
      return { result: archiver.changeCategory(body?.jobId, body?.category), events };
    }
    if (ch === 'archive:cancel') {
      const jobId = typeof body === 'string' ? body : body?.jobId;
      return { result: archiver.cancelPending(jobId), events };
    }
    if (ch === 'archive:undo') {
      const entryId = typeof body === 'string' ? body : body?.entryId;
      const res = archiver.undoArchive(entryId);
      broadcastEvent('settings:changed', buildSettingsView(), events);
      return { result: res, events };
    }

    return { result: { ok: false, error: `Unknown channel: ${ch}` }, status: 404, events };
  });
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

const fixtures = await seedFixtures();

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

  // SSE event stream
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

  // Control metadata endpoint
  if (req.method === 'GET' && pathname === '/__control/info') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({
      scratchDir,
      exportsDir,
      userSkillsDir,
      archiveRootDir,
      orgHistoryDir,
      fixturesDir,
      fixtures,
      config: buildPublicConfig(),
    }));
  }

  // Seed realistic archived documents into archiveRootDir (used by local Playground)
  if (req.method === 'POST' && pathname === '/__control/seed-archive') {
    let body = {};
    try {
      body = await readJsonBody(req);
    } catch (err) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: false, error: `Invalid JSON body: ${err.message}` }));
    }
    const items = Array.isArray(body?.items) ? body.items : [];
    const now = Date.now();
    const ym = new Date(now).toISOString().slice(0, 7);
    const inboxDir = path.join(scratchDir, 'archive-inbox');
    fs.mkdirSync(inboxDir, { recursive: true });
    const seeded = [];
    for (let i = 0; i < items.length; i++) {
      const it = items[i] || {};
      const fileName = path.basename(String(it.fileName || `doc-${i + 1}.md`));
      const category = String(it.category || '文档资料');
      const destDir = path.join(archiveRootDir, category, ym);
      fs.mkdirSync(destDir, { recursive: true });
      const destPath = path.join(destDir, fileName);
      if (fileName.toLowerCase().endsWith('.docx')) {
        const title = String(it.title || fileName.replace(/\.docx$/i, ''));
        const paragraphs = Array.isArray(it.paragraphs) && it.paragraphs.length
          ? it.paragraphs
          : [String(it.excerpt || it.content || title)];
        await createRealDocx(destPath, title, paragraphs);
      } else {
        fs.writeFileSync(destPath, String(it.content || it.excerpt || `# ${fileName}\n`), 'utf8');
      }
      const stat = fs.statSync(destPath);
      const entry = {
        id: crypto.randomUUID(),
        fileName,
        app: String(it.app || 'Code'),
        category,
        from: path.join(inboxDir, fileName),
        to: destPath,
        destDir,
        createdDir: false,
        archivedAt: now - (items.length - i) * 60_000,
        undoneAt: null,
        sizeBytes: stat.size,
        excerpt: String(it.excerpt || it.content || '').slice(0, 500),
        locale: it.locale ? String(it.locale) : '',
      };
      archiver.history.unshift(entry);
      seeded.push(entry);
    }
    try {
      fs.writeFileSync(archiveHistFile, JSON.stringify(archiver.history, null, 2), 'utf8');
    } catch {}
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ ok: true, count: seeded.length, entries: seeded }));
  }

  // Pure-Node OOXML PPTX verification endpoint
  if (req.method === 'GET' && pathname === '/__verify/inspect-pptx') {
    const rawPath = url.searchParams.get('path') || '';
    const resolved = path.resolve(rawPath);
    if (!rawPath || !fs.existsSync(resolved) || path.extname(resolved).toLowerCase() !== '.pptx') {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: false, error: 'Invalid PPTX path' }));
    }
    try {
      const inspection = await inspectPptx(resolved);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: true, inspection }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: false, error: err?.message || String(err) }));
    }
  }

  // API invoke router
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
      res.writeHead(out.status || 200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ __envelope: true, result: out.result, events: out.events || [] }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ __envelope: true, result: { ok: false, error: err?.message || String(err) }, events: [] }));
    }
  }

  if (req.method === 'GET' && pathname === '/favicon.ico') {
    res.writeHead(204);
    return res.end();
  }

  // Static unmodified renderer file serving jailed to repoRoot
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

server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;
server.listen(requestedPort, '127.0.0.1', () => {
  const { port } = server.address();
  process.stdout.write(JSON.stringify({
    port,
    scratchDir,
    exportsDir,
    userSkillsDir,
    archiveRootDir,
    orgHistoryDir,
    fixturesDir,
    fixtures,
  }) + '\n');
});

let cleaning = false;
function cleanup() {
  if (cleaning) return;
  cleaning = true;
  try { archiver.dispose(); } catch {}
  for (const res of sseClients) {
    try { res.end(); } catch {}
  }
  try { server.closeAllConnections?.(); } catch {}
  try { server.close(); } catch {}
  if (ownsScratch) {
    try { fs.rmSync(scratchDir, { recursive: true, force: true }); } catch {}
  }
  process.exit(0);
}

process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);
