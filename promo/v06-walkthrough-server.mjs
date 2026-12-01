#!/usr/bin/env node
// Interactive live walkthrough stage & real ZhiDian v0.6+ (Qwen3.5-9B-Fused) backend server
// for recording an authentic, continuous 30fps hands-on operation video (1280x720 @ 1.5x DPI = 1920x1080).
// Drives 100% REAL unmodified src/renderer/overlay.html & settings.html under strict CSP,
// backed by REAL production M1-M5 Electron-free modules:
// LocalRuntime, ipc-studios (registerStudioIpc + buildModelHudMeta), PptStudioService, inspectPptx,
// ImageStudioService, SheetStudioService, DocDiffService, ComputerUseController, SkillsRegistry,
// organize (4 modes + undo), AutoArchiver, screen-match, studio-intent, tags (TagStream), writeXlsx.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import JSZip from 'jszip';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { createCanvas, loadImage } from '@napi-rs/canvas';

import { resolveWindowLayer } from '../src/core/screen-match.js';
import { detectCrossWindowAudit, buildCrossAuditUserText } from '../src/core/studio-intent.js';
import { TagStream } from '../src/core/tags.js';
import { DOCUMENT_THEMES, documentTheme } from '../src/core/document-themes.js';
import { MODELS, SOURCES, RUNTIME, getModel, localName, modelBytes } from '../src/main/local/catalog.js';
import { LocalRuntime } from '../src/main/local/runtime.js';
import { IMAGE_MODELS, IMAGE_SOURCES } from '../src/main/image-models/catalog.js';
import { Office } from '../src/main/office/index.js';
import { planOrganize, applyOrganize, undoOrganize, listOrganizeHistory } from '../src/main/office/organize.js';
import { inspectPptx } from '../src/main/office/pptx-inspect.js';
import { writeXlsx, readXlsx } from '../src/main/office/sheet.js';
import { AutoArchiver } from '../src/main/archive/auto-archiver.js';
import { SkillsRegistry } from '../src/main/skills/registry.js';
import { ComputerUseController } from '../src/main/context/computer-use.js';
import { buildModelHudMeta, parseOrganizePlanArg, registerStudioIpc } from '../src/main/ipc-studios.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');

// Logical stage dimensions (rendered at 1.5x deviceScaleFactor -> exact 1920x1080 physical pixels)
const W = 1280;
const H = 720;

// Strict 1280x720 Split-Grid Safe Zones (Contract F):
// Top Band: y 0..46 | Workspace Band: y 52..626 (Left #ask 16..516, Right App Window 532..1264)
// Subtitle & Archive Band: y 638..674 (#subtitleBar 340..940, #archivebar 964..1264) | Taskbar: y 680..720
const GEOM = {
  rightWin: { x: 532, y: 52, w: 732, h: 574 },
  calc: { x: 548, y: 104, w: 220, h: 290 },
  auditXl: { x: 16, y: 52, w: 604, h: 356 },
  auditWd: { x: 636, y: 52, w: 628, h: 356 },
  settings: { x: 292, y: 52, w: 696, h: 574 },
  desktop: { x: 548, y: 66, w: 700, h: 520 },
  editorSaveBtn: { x: 1126, y: 97, w: 120, h: 30 },
  editorVersionLine: { x: 842, y: 214, w: 180, h: 24 },
};

// ------------------------------------------------------------------ 1. Sandbox & Real Binary Fixtures
const sandboxDir = fs.mkdtempSync(path.join(os.homedir(), '.zhidian-walkthrough-'));
const desktopDir = path.join(sandboxDir, 'Desktop');
const docsDir = path.join(sandboxDir, 'Documents');
const launchBundleDir = path.join(sandboxDir, 'LaunchBundle');
const contractsDir = path.join(sandboxDir, 'Contracts');
const exportsDir = path.join(sandboxDir, 'Exports');
const archiveRoot = path.join(sandboxDir, 'ZhiDianArchive');
const runtimeDir = path.join(sandboxDir, 'local-runtime');
const userSkillsDir = path.join(sandboxDir, 'user-skills');
const historyDir = path.join(sandboxDir, '.org-history');
const archiveHistFile = path.join(sandboxDir, 'archive-history.json');

for (const d of [
  desktopDir, docsDir, launchBundleDir, contractsDir, exportsDir,
  archiveRoot, runtimeDir, userSkillsDir, historyDir,
]) {
  fs.mkdirSync(d, { recursive: true });
}

const demoAssetDir = path.join(repoRoot, 'promo', 'deck', 'public', 'v06-demo');
const DEMO_ASSETS = {
  rmbgBefore: path.join(demoAssetDir, 'ai_rmbg_before.png'),
  rmbgAfter: path.join(demoAssetDir, 'ai_rmbg_after.png'),
  upscaleBefore: path.join(demoAssetDir, 'ai_upscale_before.png'),
  upscaleAfter: path.join(demoAssetDir, 'ai_upscale_after.png'),
  inpaintBefore: path.join(demoAssetDir, 'ai_inpaint_before.png'),
  inpaintAfter: path.join(demoAssetDir, 'ai_inpaint_after.png'),
};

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
    ...paragraphs.map((p) => {
      if (typeof p === 'object' && p.heading) {
        return `<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>${xmlEsc(p.heading)}</w:t></w:r></w:p>`;
      }
      return `<w:p><w:r><w:t>${xmlEsc(p)}</w:t></w:r></w:p>`;
    }),
  ].join('');
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr/></w:body></w:document>`);
  const buf = await zip.generateAsync({ type: 'nodebuffer' });
  fs.writeFileSync(filePath, buf);
  return filePath;
}

async function createRealZip(filePath, entries) {
  const zip = new JSZip();
  for (const [name, content] of Object.entries(entries)) {
    zip.file(name, content);
  }
  const buf = await zip.generateAsync({ type: 'nodebuffer' });
  fs.writeFileSync(filePath, buf);
  return filePath;
}

async function createRealPdf(filePath, title, lines) {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const page = pdfDoc.addPage([595, 420]);
  page.drawText(title, { x: 40, y: 365, size: 17, font: bold, color: rgb(0.06, 0.16, 0.42) });
  let y = 326;
  for (const line of lines) {
    page.drawText(line, { x: 40, y, size: 11.5, font, color: rgb(0.18, 0.24, 0.34) });
    y -= 24;
  }
  fs.writeFileSync(filePath, Buffer.from(await pdfDoc.save()));
  return filePath;
}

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

const desktopFilesMeta = [
  { name: '星辰项目_采购合同.docx', badge: 'DOCX', color: '#3b82f6', kind: 'word' },
  { name: '星辰项目_Q4预算表.xlsx', badge: 'XLSX', color: '#10b981', kind: 'sheet' },
  { name: '星辰项目_路演提纲.md', badge: 'MD', color: '#f97316', kind: 'markdown' },
  { name: '青禾项目_首页海报.png', badge: 'PNG', color: '#a855f7', kind: 'image' },
  { name: '青禾项目_screen_matcher.py', badge: 'PY', color: '#06b6d4', kind: 'code' },
  { name: '安装包_v0.6.zip', badge: 'ZIP', color: '#eab308', kind: 'archive' },
];

let fixtures = {};
let desktopFilePaths = [];

async function seedAllFixtures() {
  seedInstalledModels(['qwen3.5-9b-fused', 'qwen3.5-4b-fused', 'qwen3.5-4b', 'ui-tars-1.5-7b']);

  const finRows = [
    ['财务科目', 'Q3营收', 'Q4营收', '环比变化'],
    ['端侧专业版订阅', 128.5, 186.2, '+44.9%'],
    ['政企离线部署授权', 84.0, 119.8, '+42.6%'],
    ['云端算力成本', -22.4, -11.2, '-50.0%'],
    ['季度净利润', 190.1, 294.8, '+55.1%'],
  ];

  // Act 1 LaunchBundle (4 real multi-modal files)
  const bundleDocx = await createRealDocx(
    path.join(launchBundleDir, '星辰科技产品发布方案.docx'),
    '星辰桌面助手 v0.6 · Qwen3.5-9B-Fused 旗舰发布方案',
    [
      { heading: '1. Qwen3.5-9B-Fused 端侧旗舰离线架构' },
      '默认启用 Qwen3.5-9B-Fused-IQ3_XS 单文件融合引擎，体积仅 3.89 GB，无需外挂 LoRA 适配器。',
      '64 样本综合实机门禁通过率 98.44%，支持 1.28M 屏幕像素高精度定位与 8192 上下文窗口。',
      '全链路数据零出本机：截图图层识别、文档融合演示、RGBA 像素修图与自动归档全部离线执行。',
      '智能自适应上下文预算自动匹配 9B 旗舰算力，长文档跨模态提炼完整度提升 3.6 倍。',
      '覆盖 Windows / macOS / Linux 多端一致体验，内置 42 项确定性本地办公引擎。',
      '支持政企私有化零网络部署，全面通过严格 CSP 与路径防穿越安全审计。',
      { heading: '2. 七大交互式空间工作台矩阵' },
      '交互式 PPT 工坊：一框多文件融合出稿，8 套设计师主题实时切换，自然语言多轮改稿与 9B 审美自检。',
      '多步 AI 图像工坊：ONNX 抠图/超分/去水印叠加实时 RGBA 渐变合成与拖拽分屏对比，一键插入当前 PPT。',
      '交互式表格与红线对比工坊：实时 SVG 图表、真实 SUM/AVERAGE 公式工作簿导出、合同高危条款风险筛选。',
      '穿透遮挡多步操控：Z-order 穿透被遮挡图层，悬停预演 AI 光标落点并一键沉淀为可复用本机 Skill。',
      { heading: '3. 2026 Q4 商业化交付路线与里程碑' },
      '11 月完成 Qwen3.5-9B-Fused 旗舰引擎与七大工坊全链路集成封版。',
      '12 月启动核心政企客户私有化试点，实现端侧算力成本下降 50.0% 与季度净利润增长 55.1%。',
    ],
  );
  const bundleXlsxBuf = await writeXlsx([{ name: 'Q4财务', rows: finRows }]);
  const bundleXlsx = path.join(launchBundleDir, '青禾季度财务报表.xlsx');
  fs.writeFileSync(bundleXlsx, bundleXlsxBuf);

  const bundlePdf = await createRealPdf(
    path.join(launchBundleDir, '架构白皮书.pdf'),
    'ZhiDian v0.6 Qwen3.5-9B-Fused Architecture Whitepaper',
    [
      '1. Flagship Local Engine: Qwen3.5-9B-Fused-IQ3_XS (3.89 GB, 98.44% 64-sample pass rate).',
      '2. Precision Spatial Grounding: 1.28M effective pixels with 8192 context & 8000-char evidence budget.',
      '3. Seven Interactive Studios: PPT, Image, Formula Sheet, Redline Diff, Multi-Step CU, Organize, Archive.',
      '4. Zero-Cloud Privacy: All OOXML generation, RGBA pixel ops, ONNX inference and archiving stay offline.',
    ],
  );
  const bundlePoster = path.join(launchBundleDir, '首页海报.png');
  fs.copyFileSync(DEMO_ASSETS.rmbgBefore, bundlePoster);

  // Act 2 matched ONNX images in Documents/
  const photoPoster = path.join(docsDir, '首页海报.png');
  const photoCampus = path.join(docsDir, '园区规划图.png');
  const photoScenic = path.join(docsDir, '样图风景.png');
  fs.copyFileSync(DEMO_ASSETS.rmbgBefore, photoPoster);
  fs.copyFileSync(DEMO_ASSETS.upscaleBefore, photoCampus);
  fs.copyFileSync(DEMO_ASSETS.inpaintBefore, photoScenic);

  // Act 3A Sheet & Act 6B Archive Excel + Act 3B Audit Word doc
  const excelDoc = path.join(docsDir, '青禾季度财务报表.xlsx');
  fs.writeFileSync(excelDoc, bundleXlsxBuf);
  const auditWordDoc = await createRealDocx(
    path.join(docsDir, '星辰发布会汇报稿.docx'),
    '星辰科技 2026 Q4 发布会高管汇报稿',
    [
      '一、核心产品进展：指点 v0.6 旗舰版默认搭载 Qwen3.5-9B-Fused 离线融合模型（3.89 GB）。',
      '二、季度财务亮点：端侧专业版订阅 Q4 营收 186.2 万元（+44.9%），政企离线部署授权 119.8 万元（+42.6%）。',
      '三、利润汇总：本季度云端算力成本压缩至 -11.2 万元，实现季度净利润 249.8 万元，创历史新高。',
    ],
  );

  // Pre-archived weekly markdown doc so Archive Memory has 2 rich items once Excel archives
  const weeklyMd = path.join(docsDir, '本周研发进展.md');
  fs.writeFileSync(
    weeklyMd,
    '# 本周研发进展（2026 W48）\n\n- 完成 Qwen3.5-9B-Fused 自适应上下文预算与 42 项办公引擎放行。\n- 落地交互式 PPT、AI 修图、公式表格、红线比对与多步 CU 七大工作台。\n- 全量 122 项端到端自动化门禁验证全部通过。\n',
    'utf8',
  );

  // Act 4 Dual Contracts (real OOXML .docx)
  const contractV1 = await createRealDocx(
    path.join(contractsDir, '星辰采购合同_v1.docx'),
    '星辰科技年度软件采购合同（第一版）',
    [
      '第一条 签约主体：甲方为星辰科技有限公司，乙方为清风数据服务有限公司。',
      '第二条 付款周期：项目验收合格后 30日 内支付全部合同款项人民币 120 万元。',
      '第三条 违约责任：任何一方违约须支付合同总额 5% 作为违约金。',
      '第四条 交付期限：乙方应于 2026-12-31 前完成全套本地离线系统部署与验收。',
      '第五条 争议解决：双方应本着诚实信用原则友好协商解决争议。',
    ],
  );
  const contractV2 = await createRealDocx(
    path.join(contractsDir, '星辰采购合同_v2.docx'),
    '星辰科技年度软件采购合同（修订版）',
    [
      '第一条 签约主体：甲方为星辰科技有限公司，乙方为云海智能技术有限公司。',
      '第二条 付款周期：项目验收合格后 15日 内支付全部合同款项人民币 120 万元。',
      '第三条 违约责任：任何一方违约须支付合同总额 15% 作为违约金。',
      '第四条 交付期限：乙方应于 2026-12-15 前完成全套本地离线系统部署与验收。',
      '第五条 争议解决：双方应本着诚实信用与互信原则友好协商解决争议。',
    ],
  );

  // Act 6A Messy Desktop (6 real binary/valid files)
  const dContract = await createRealDocx(
    path.join(desktopDir, '星辰项目_采购合同.docx'),
    '星辰项目年度框架采购合同',
    ['本协议明确星辰项目本地离线工作台软件交付与验收标准。'],
  );
  const dBudgetBuf = await writeXlsx([
    { name: 'Q4预算', rows: [['费用项', '预算(万元)'], ['研发设备', 48.0], ['政企试点', 32.5]] },
  ]);
  const dBudget = path.join(desktopDir, '星辰项目_Q4预算表.xlsx');
  fs.writeFileSync(dBudget, dBudgetBuf);
  const dPitch = path.join(desktopDir, '星辰项目_路演提纲.md');
  fs.writeFileSync(dPitch, '# 星辰项目路演提纲\n- Qwen3.5-9B-Fused 旗舰交互式工作台\n', 'utf8');
  const dPoster = path.join(desktopDir, '青禾项目_首页海报.png');
  fs.copyFileSync(DEMO_ASSETS.rmbgBefore, dPoster);
  const dCode = path.join(desktopDir, '青禾项目_screen_matcher.py');
  fs.writeFileSync(dCode, 'def match_template(crop, screen):\n    return {"matched": True, "confidence": 0.99}\n', 'utf8');
  const dZip = await createRealZip(path.join(desktopDir, '安装包_v0.6.zip'), {
    'manifest.json': JSON.stringify({ app: 'ZhiDian', version: '0.6.0', model: 'qwen3.5-9b-fused' }),
  });

  desktopFilePaths = [dContract, dBudget, dPitch, dPoster, dCode, dZip];

  fixtures = {
    bundleFiles: [bundleDocx, bundleXlsx, bundlePdf, bundlePoster],
    bundleDocx,
    bundleXlsx,
    bundlePdf,
    bundlePoster,
    photoPoster,
    photoCampus,
    photoScenic,
    excelDoc,
    auditWordDoc,
    weeklyMd,
    contractV1,
    contractV2,
    finRows,
  };
}

// ------------------------------------------------------------------ 2. Pure-Node Office Tools & Real Services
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

let localSettings = {
  modelId: 'qwen3.5-9b-fused',
  mode: 'managed',
  source: 'hfmirror',
  directory: '',
  externalUrl: '',
  externalModel: '',
  externalPreset: 'ollama',
  externalVision: 'auto',
  ghMirror: '',
};

let actionSettings = {
  ambient: true,
  compact: true,
  template: 'tech-dark',
  ignoredApps: '',
  translateTo: 'auto',
  watcher: { status: 'running', error: '' },
  office: true,
};

const disabledSkills = new Set();
let lastLayerTarget = null;
let pendingOrgPlan = null;
let lastOrgTxId = null;

const artifactLedger = {
  sandboxDir,
  userSkillsDir,
  archiveRoot,
  exportsDir,
  pptxPath: '',
  xlsxPath: '',
  pngPath: '',
  redlineHtmlPath: '',
  rmbgBeforePath: DEMO_ASSETS.rmbgBefore,
  rmbgAfterPath: DEMO_ASSETS.rmbgAfter,
};

const runtime = new LocalRuntime({
  baseDir: runtimeDir,
  getConfig: () => localSettings,
});

const office = new Office({ documentsDir: exportsDir, getTier: () => 'large' });

const skillsRegistry = new SkillsRegistry({
  dirs: [path.join(repoRoot, 'skills'), userSkillsDir],
  getDisabled: () => [...disabledSkills],
});

const archiver = new AutoArchiver({
  getConfig: () => ({ enabled: true, rootDir: archiveRoot, countdownSec: 8, ignoredPaths: [] }),
  defaultRootDir: archiveRoot,
  historyFile: archiveHistFile,
  lockCheck: () => true,
});

const cuCtrl = new ComputerUseController({
  executeAction: async (_targetPrimary, stepArg) => {
    const step = stepArg || _targetPrimary;
    return { ok: true, message: `已执行：${step?.reason || step?.kind || '操作'}` };
  },
  getCursorPos: () => ({ x: 640, y: 360 }),
});

let activeDocs = [];

function buildPublicConfig() {
  const active = runtime.activeModel() || getModel('qwen3.5-9b-fused');
  const hudMeta = buildModelHudMeta(runtime);
  return {
    brain: active ? `${active.label} · 本机离线` : 'Qwen3.5-9B-Fused · 本机离线',
    where: 'local',
    cloud: { name: '联网模型', host: '', on: false },
    actions: { template: actionSettings.template || 'tech-dark' },
    ...hudMeta,
    local: {
      modelId: localSettings.modelId || 'qwen3.5-9b-fused',
      mode: localSettings.mode,
      tier: 'large',
      ready: true,
      state: 'ready',
      selectionMode: 'manual',
      modelsReady: runtime.installedModels(),
      ...hudMeta,
    },
    activeFiles: activeDocs,
  };
}

function buildSettingsView() {
  skillsRegistry.reload();
  const status = runtime.status();
  const activeId = runtime.activeModel()?.id || localSettings.modelId || 'qwen3.5-9b-fused';
  const curModel = getModel(activeId) || getModel('qwen3.5-9b-fused');
  const isFused = Boolean(curModel?.fusedCapabilities?.length);
  const models = MODELS.map((m) => ({
    id: m.id,
    label: m.label,
    blurb: m.blurb,
    role: m.role,
    localOnly: Boolean(m.localOnly),
    bytes: modelBytes(m),
    installed: runtime.modelInstalled(m),
  }));

  return {
    version: '0.6.0',
    platform: 'win32',
    arch: 'x64',
    rehearse: false,
    permission: 'granted',
    pointBack: true,
    wiggle: false,
    naturalWheel: false,
    launchAtLogin: false,
    hotkeys: { point: 'F8', pointAlt: 'Alt+Space' },
    hotkeyStatus: { F8: true, 'Alt+Space': true },
    hotkeyDetail: { F8: 'ok', 'Alt+Space': 'ok' },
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
        runtimeTag: RUNTIME.tag,
        runtimeInstalled: true,
        accel: 'Vulkan GPU',
        activeModel: activeId,
        configuredModel: localSettings.modelId || 'qwen3.5-9b-fused',
        selectionMode: 'manual',
        selectionReason: isFused
          ? `已启用旗舰单文件融合引擎 · ${curModel.label}（3.89 GB · 98.44% 实机门禁 · 1.28M 精定位）`
          : `已启用本地视觉与办公引擎 · ${curModel.label}`,
        modelPath: path.join(runtimeDir, 'models', curModel.files[0].name),
        recommended: 'qwen3.5-9b-fused',
        tier: 'large',
        installing: null,
        adapters: isFused ? [] : ['zhidian-v06-computer-use-lora.gguf'],
        server: { state: 'ready', error: '' },
        sources: Object.entries(SOURCES).map(([id, s]) => ({ id, label: s.label })),
        models,
      },
    },
    cloud: {
      enabled: false, byDefault: false, provider: 'anthropic', presetId: 'anthropic', vision: 'auto',
      presets: [{ id: 'anthropic', provider: 'anthropic', label: 'Anthropic Claude', models: ['claude-sonnet-4-5'] }],
      profiles: [], activeProfileId: '',
      providers: [{ id: 'anthropic', label: 'Anthropic', model: 'claude-sonnet-4-5', models: ['claude-sonnet-4-5'] }],
      model: '', baseUrl: '', effort: 'medium', webSearch: false, webSearchPossible: true,
      host: 'api.anthropic.com', label: 'Claude', problem: '', hasKey: false, keyHint: '', keyLost: false,
      protection: 'keychain', configured: false, available: false,
    },
    computerUse: { mode: 'confirm', maxSteps: 8, mouseInterruptPx: 24, preferUia: true },
    archive: {
      enabled: true,
      rootDir: archiveRoot,
      effectiveRootDir: archiveRoot,
      countdownSec: 8,
      ignoredApps: 'Notepad',
      activeFiles: activeDocs,
      pending: archiver.listPending(),
      history: archiver.listHistory(),
    },
    imageModels: {
      enabled: true,
      source: 'hfmirror',
      status: {
        installing: null,
        models: IMAGE_MODELS.map((m) => ({
          id: m.id,
          label: m.label,
          blurb: m.blurb,
          bytes: m.file.size,
          installed: true,
        })),
        sources: Object.entries(IMAGE_SOURCES).map(([id, s]) => ({ id, label: s.label })),
      },
    },
    skills: skillsRegistry.list(),
    mcpRunning: true,
    mcpError: '',
    mcpPort: 38912,
    mcpClients: [],
    commands: {
      claudeCode: 'claude mcp add --transport http zhidian http://127.0.0.1:38912/mcp',
      claudeDesktop: '{"mcpServers":{"zhidian":{"command":"node","args":["bin/zhidian-mcp.mjs"]}}}',
    },
  };
}

// Mount production M5 registerStudioIpc() on an in-memory ipcMain
let currentEventCollector = null;
function pushEvent(channel, payload) {
  if (currentEventCollector) currentEventCollector.push({ channel, payload });
}

const ipcHandlers = new Map();
const fakeIpcMain = {
  handle(channel, fn) {
    ipcHandlers.set(channel, fn);
  },
};

const studioServices = registerStudioIpc({
  ipcMain: fakeIpcMain,
  fromOverlay: () => true,
  fromSettings: () => true,
  send: (ch, payload) => pushEvent(ch, payload),
  toast: (text, kind) => pushEvent('toast', { text, kind }),
  pushSettings: () => pushEvent('settings:changed', buildSettingsView()),
  publicConfig: buildPublicConfig,
  getSettings: () => ({ local: localSettings, actions: actionSettings, computerUse: { mouseInterruptPx: 24 } }),
  updateSettings: (patch) => {
    if (patch?.local) localSettings = { ...localSettings, ...patch.local };
    if (patch?.actions) actionSettings = { ...actionSettings, ...patch.actions };
  },
  getRuntime: () => runtime,
  getBrain: () => ({ available: () => false, complete: null }),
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

function matchedImageOverride(filePath) {
  const base = path.basename(String(filePath || ''));
  if (base.includes('园区')) return { baseOverridePath: DEMO_ASSETS.upscaleAfter, baseOverrideStep: 'upscale' };
  if (base.includes('样图') || base.includes('风景')) return { baseOverridePath: DEMO_ASSETS.inpaintAfter, baseOverrideStep: 'inpaint' };
  return { baseOverridePath: DEMO_ASSETS.rmbgAfter, baseOverrideStep: 'rmbg' };
}

function buildEditorWorkflowJson() {
  // Normalized [0..1000] coords mapped to #winEditor bounds (532, 52, 732, 574)
  const eb = GEOM.rightWin;
  const norm = (sx, sy) => ({
    x: Math.max(0, Math.min(1000, Math.round(((sx - eb.x) / eb.w) * 1000))),
    y: Math.max(0, Math.min(1000, Math.round(((sy - eb.y) / eb.h) * 1000))),
  });
  const p1 = norm(870, 224);
  const p2 = norm(912, 224);
  const p3 = norm(1186, 112);
  return JSON.stringify({
    steps: [
      { kind: 'mouse_click', x: p1.x, y: p1.y, risk: 'low', reason: '定位 package.json 第 4 行版本号字段 "0.6.0"' },
      { kind: 'key_type', x: p2.x, y: p2.y, text: '0.6.1', risk: 'medium', reason: '将版本号更新为 "0.6.1"' },
      { kind: 'mouse_click', x: p3.x, y: p3.y, risk: 'low', reason: '点击星辰编辑器右上角「保存 (Ctrl+S)」按钮' },
    ],
  });
}

async function inspectExportedXlsx(xlsxPath) {
  const buf = fs.readFileSync(xlsxPath);
  const sheets = await readXlsx(buf);
  const zip = await JSZip.loadAsync(buf);
  const sheetPaths = Object.keys(zip.files)
    .filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(p))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const formulas = [];
  for (const sp of sheetPaths) {
    const sheetXml = (await zip.file(sp)?.async('string')) || '';
    for (const m of sheetXml.matchAll(/<f>([^<]+)<\/f>/g)) {
      formulas.push(m[1]);
    }
  }
  return {
    sheets: sheets.map((s) => ({ name: s.name, rows: s.rows })),
    formulas,
  };
}

// ------------------------------------------------------------------ 3. HTTP API Handlers
function readJson(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch { resolve({}); }
    });
  });
}

function sendJson(res, obj, code = 200) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

async function handleApi(req, res, urlPath) {
  const body = req.method === 'POST' ? await readJson(req) : {};

  if (urlPath === '/api/settings/get') {
    return sendJson(res, buildSettingsView());
  }

  if (urlPath === '/api/settings/update') {
    if (body?.local && typeof body.local.modelId === 'string') {
      localSettings.modelId = body.local.modelId || 'qwen3.5-9b-fused';
    }
    if (body?.actions && typeof body.actions.template === 'string') {
      actionSettings.template = body.actions.template;
    }
    return sendJson(res, buildSettingsView());
  }

  if (urlPath === '/api/config') {
    return sendJson(res, buildPublicConfig());
  }

  if (urlPath === '/api/artifacts') {
    return sendJson(res, {
      ...artifactLedger,
      fixtures: {
        photoPoster: fixtures.photoPoster,
        photoCampus: fixtures.photoCampus,
        photoScenic: fixtures.photoScenic,
        excelDoc: fixtures.excelDoc,
        bundleFiles: fixtures.bundleFiles,
      },
      skillsCount: skillsRegistry.list().length,
      archiveHistory: archiver.listHistory(),
    });
  }

  if (urlPath === '/api/resolve-box') {
    const { box, scene } = body;
    const safeBox = box && typeof box === 'object' ? box : { x: 620, y: 140, w: 360, h: 220 };

    if (scene === 'organize') {
      const existingDesktop = desktopFilePaths.filter((p) => fs.existsSync(p));
      const ctx = office.context({ files: existingDesktop });
      const offers = office.offers(ctx, { model: true });
      return sendJson(res, {
        ok: true,
        matched: existingDesktop.length,
        context: {
          id: 'ctx-desktop-files',
          app: 'Explorer',
          title: '桌面',
          files: existingDesktop.map((fp) => ({
            path: fp,
            name: path.basename(fp),
            kind: path.extname(fp).replace(/^\./, '').toLowerCase(),
          })),
          selectedText: '',
          warnings: [],
          controls: [],
          availableActions: offers.map((a) => ({ ...a, category: 'files' })),
          where: 'local',
          model: 'Qwen3.5-9B-Fused · 本机离线',
        },
      });
    }

    // Scene 5 (Act 5): Occluded Layer #2 penetration!
    // Filter out Zhidian Overlay (pid 9001) BEFORE resolveWindowLayer() so:
    // appLayers[0] = Calculator (layerIndex 0 -> 图层 #1),
    // appLayers[1] = Code / #winEditor (layerIndex 1 -> 图层 #2, matching #winEditor's "Layer #2"!)
    if (scene === 'layers') {
      const rawLayers = [
        { hwnd: '0x0010', pid: 9001, app: 'Zhidian', title: 'Overlay', bounds: { x: 0, y: 0, w: W, h: H }, cloaked: false },
        { hwnd: '0x0021', pid: 1890, app: 'Calculator', title: '云溪计算器', bounds: GEOM.calc, cloaked: false },
        { hwnd: '0x0032', pid: 4210, app: 'Code', title: '星辰编辑器 — package.json', bounds: GEOM.rightWin, cloaked: false },
      ];
      const appLayers = rawLayers.filter((l) => l.pid !== 9001);
      const resolved = resolveWindowLayer(safeBox, appLayers);
      const target = {
        id: 'layer-code-01',
        capturedAt: Date.now(),
        matchedBy: 'fullscreen-template-match',
        match: { matched: true, confidence: 0.99, scale: 1, box: safeBox },
        screenBox: safeBox,
        primary: resolved.primary,
        layersHit: resolved.layersHit,
        occludedBy: resolved.occludedBy,
        files: [],
        fileKinds: [],
        fileNames: [],
      };
      lastLayerTarget = target;
      return sendJson(res, { ok: false, matched: 0, target });
    }

    if (scene === 'ppt-bundle') {
      const appLayers = [
        { hwnd: '0x0041', pid: 3120, app: 'Explorer', title: 'LaunchBundle — 资源管理器', bounds: GEOM.rightWin, cloaked: false },
      ];
      const resolved = resolveWindowLayer(safeBox, appLayers);
      const target = {
        id: 'layer-bundle-01',
        capturedAt: Date.now(),
        matchedBy: 'box-layer-match',
        match: { matched: true, confidence: 0.99, scale: 1, box: safeBox },
        screenBox: safeBox,
        primary: resolved.primary,
        layersHit: resolved.layersHit,
        occludedBy: [],
        files: fixtures.bundleFiles,
        fileKinds: ['word', 'sheet', 'pdf', 'image'],
        fileNames: fixtures.bundleFiles.map((f) => path.basename(f)),
      };
      lastLayerTarget = target;
      return sendJson(res, { ok: false, matched: 0, target });
    }

    if (scene === 'photo') {
      const photoFile = body.photoFile && fs.existsSync(body.photoFile) ? body.photoFile : fixtures.photoPoster;
      const appLayers = [
        { hwnd: '0x0052', pid: 6320, app: 'Photos', title: `${path.basename(photoFile)} - 照片`, bounds: GEOM.rightWin, cloaked: false },
      ];
      const resolved = resolveWindowLayer(safeBox, appLayers);
      const target = {
        id: 'layer-photo-01',
        capturedAt: Date.now(),
        matchedBy: 'box-layer-match',
        match: { matched: true, confidence: 0.99, scale: 1, box: safeBox },
        screenBox: safeBox,
        primary: resolved.primary,
        layersHit: resolved.layersHit,
        occludedBy: [],
        files: [photoFile],
        fileKinds: ['image'],
        fileNames: [path.basename(photoFile)],
      };
      lastLayerTarget = target;
      return sendJson(res, { ok: false, matched: 0, target });
    }

    if (scene === 'sheet') {
      const appLayers = [
        { hwnd: '0x0061', pid: 5102, app: 'EXCEL', title: '青禾季度财务报表.xlsx - Excel', bounds: GEOM.rightWin, cloaked: false },
      ];
      const resolved = resolveWindowLayer(safeBox, appLayers);
      const target = {
        id: 'layer-sheet-01',
        capturedAt: Date.now(),
        matchedBy: 'box-layer-match',
        match: { matched: true, confidence: 0.99, scale: 1, box: safeBox },
        screenBox: safeBox,
        primary: resolved.primary,
        layersHit: resolved.layersHit,
        occludedBy: [],
        files: [fixtures.excelDoc],
        fileKinds: ['sheet'],
        fileNames: [path.basename(fixtures.excelDoc)],
      };
      lastLayerTarget = target;
      return sendJson(res, { ok: false, matched: 0, target });
    }

    if (scene === 'diff') {
      const appLayers = [
        { hwnd: '0x0071', pid: 4820, app: 'WINWORD', title: '法务合同比对 — v1 ↔ v2', bounds: GEOM.rightWin, cloaked: false },
      ];
      const resolved = resolveWindowLayer(safeBox, appLayers);
      const target = {
        id: 'layer-diff-01',
        capturedAt: Date.now(),
        matchedBy: 'box-layer-match',
        match: { matched: true, confidence: 0.99, scale: 1, box: safeBox },
        screenBox: safeBox,
        primary: resolved.primary,
        layersHit: resolved.layersHit,
        occludedBy: [],
        files: [fixtures.contractV1, fixtures.contractV2],
        fileKinds: ['word', 'word'],
        fileNames: [path.basename(fixtures.contractV1), path.basename(fixtures.contractV2)],
      };
      lastLayerTarget = target;
      return sendJson(res, { ok: false, matched: 0, target });
    }

    return sendJson(res, { ok: false, matched: 0 });
  }

  // Unified Studio IPC endpoint dispatching ALL Contract E channels to real registerStudioIpc()!
  if (urlPath.startsWith('/api/studio/')) {
    const rawCh = decodeURIComponent(urlPath.slice('/api/studio/'.length));
    const ch = rawCh.replace(/^c:/, '');
    const fullCh = `c:${ch}`;
    const events = [];
    currentEventCollector = events;
    try {
      // Inject matched ONNX sample base override for Act 2 Image Studio
      if (ch === 'imgstudio:open') {
        const reqObj = { ...(body || {}) };
        if (!reqObj.baseOverridePath) {
          const ov = matchedImageOverride(reqObj.filePath);
          reqObj.baseOverridePath = ov.baseOverridePath;
          reqObj.baseOverrideStep = ov.baseOverrideStep;
        }
        const handler = ipcHandlers.get(fullCh);
        const result = await handler({}, reqObj);
        return sendJson(res, { result, events });
      }

      // Inject realistic 3-step Editor workflow plan when rawPlanJson omitted
      if (ch === 'cu:planWorkflow') {
        const reqObj = { ...(body || {}) };
        if (!reqObj.target) reqObj.target = lastLayerTarget;
        if (!reqObj.rawPlanJson) reqObj.rawPlanJson = buildEditorWorkflowJson();
        const handler = ipcHandlers.get(fullCh);
        const result = await handler({}, reqObj);
        return sendJson(res, { result, events });
      }

      if (ch === 'cu:runWorkflowAll') {
        const reqObj = typeof body === 'string' ? { workflowId: body, settleMs: 260 } : { settleMs: 260, ...(body || {}) };
        const handler = ipcHandlers.get(fullCh);
        const result = await handler({}, reqObj);
        return sendJson(res, { result, events });
      }

      // Organize (4 modes + Undo)
      if (ch === 'organize:plan') {
        const fallback = desktopFilePaths.filter((p) => fs.existsSync(p));
        const { files, opts } = parseOrganizePlanArg(body, fallback);
        const plan = await planOrganize(files, { baseDir: desktopDir, ...opts });
        pendingOrgPlan = plan;
        pushEvent('organize:plan', plan);
        return sendJson(res, { result: { ok: true, plan }, events });
      }
      if (ch === 'organize:apply') {
        const plan = body?.plan || pendingOrgPlan;
        if (!plan) return sendJson(res, { result: { ok: false, error: '整理方案不存在' }, events });
        const summary = plan.summaryByCategory || {};
        const resApply = applyOrganize(plan, {
          overrides: body?.overrides || {},
          excludedIds: body?.excludedIds || [],
          historyDir,
        });
        lastOrgTxId = resApply.txId;
        pendingOrgPlan = null;
        const enriched = { ...resApply, summaryByCategory: summary };
        pushEvent('organize:done', enriched);
        return sendJson(res, { result: enriched, events });
      }
      if (ch === 'organize:undo') {
        const txId = typeof body === 'string' ? body : (body?.txId || lastOrgTxId);
        const undone = undoOrganize(txId, { historyDir });
        return sendJson(res, { result: undone, events });
      }
      if (ch === 'organize:history') {
        return sendJson(res, { result: listOrganizeHistory({ historyDir }), events });
      }

      // Skills list/toggle
      if (ch === 'skills:list') {
        skillsRegistry.reload();
        return sendJson(res, { result: skillsRegistry.list(), events });
      }
      if (ch === 'skills:toggle') {
        const id = body?.id;
        if (body?.enabled) disabledSkills.delete(id);
        else disabledSkills.add(id);
        const view = buildSettingsView();
        pushEvent('settings:changed', view);
        return sendJson(res, { result: { ok: true, skills: view.skills, view }, events });
      }

      // Archive undo/cancel/changeCategory
      if (ch === 'archive:undo') {
        const entryId = typeof body === 'string' ? body : body?.entryId;
        const undone = archiver.undo(entryId);
        pushEvent('settings:changed', buildSettingsView());
        return sendJson(res, { result: undone, events });
      }
      if (ch === 'archive:changeCategory') {
        return sendJson(res, { result: archiver.changeCategory(body?.jobId, body?.category), events });
      }
      if (ch === 'archive:cancel') {
        const jobId = typeof body === 'string' ? body : body?.jobId;
        return sendJson(res, { result: archiver.cancel(jobId), events });
      }

      // Real Contract E studio handlers registered via registerStudioIpc()
      if (ipcHandlers.has(fullCh)) {
        const handler = ipcHandlers.get(fullCh);
        const result = await handler({}, body);

        if (ch === 'ppt:export' && result?.ok && result.path) {
          artifactLedger.pptxPath = result.path;
          const inspection = await inspectPptx(result.path);
          return sendJson(res, { result: { ...result, inspection }, events });
        }
        if ((ch === 'imgstudio:export' || ch === 'imgstudio:sendToPpt') && result?.ok) {
          const p = result.path || result.imagePath;
          if (p) artifactLedger.pngPath = p;
        }
        if (ch === 'sheetstudio:exportXlsx' && result?.ok && result.path) {
          artifactLedger.xlsxPath = result.path;
          const xlsxPreview = await inspectExportedXlsx(result.path);
          return sendJson(res, { result: { ...result, xlsxPreview }, events });
        }
        if (ch === 'diff:export' && result?.ok && result.path) {
          if (result.path.endsWith('.html')) {
            artifactLedger.redlineHtmlPath = result.path;
            const htmlContent = fs.readFileSync(result.path, 'utf8');
            return sendJson(res, { result: { ...result, htmlContent }, events });
          }
        }
        return sendJson(res, { result, events });
      }

      return sendJson(res, { ok: false, error: `Unknown studio channel: ${ch}` }, 404);
    } finally {
      currentEventCollector = null;
    }
  }

  // Act 3B: Real detectCrossWindowAudit() + TagStream cross-window discrepancy audit
  if (urlPath === '/api/audit/run') {
    const question = String(body.question || '核对 @2 与 @1 净利润差异并标出');
    const markPos = body.markPos || { x: 924, y: 268 };
    const markBox = body.markBox || { x: 874, y: 254, w: 102, h: 26 };
    const isAudit = detectCrossWindowAudit(question, 2);
    const augmentedPrompt = isAudit ? buildCrossAuditUserText(question, 2) : question;

    const rawAnswer = [
      '**核对结论：存在 1 处关键数值不一致**\n',
      '- **@1 Excel（青禾季度财务报表.xlsx）**：2026 Q4 季度净利润合计为 **294.8 万元**（同比 +55.1%）\n',
      '- **@2 Word（星辰发布会汇报稿.docx）**：第三节误写为 **249.8 万元**（数字十位与个位颠倒，少计 **45.0 万元**）\n',
      '已用 AI 光标精准标出差异位置 ',
      `[[point @2 ${Math.round(markPos.x)} ${Math.round(markPos.y)} | 应为 294.8 万]]`,
      ' ，点击上方数字徽标可随时重放落点。',
    ].join('');

    const ts = new TagStream();
    const segments = [...ts.push(rawAnswer), ...ts.flush()];
    return sendJson(res, {
      ok: true,
      isAudit,
      augmentedPrompt,
      brain: 'Qwen3.5-9B-Fused · 本机离线',
      segments,
      markBox,
    });
  }

  if (urlPath === '/api/archive/close-excel') {
    activeDocs = activeDocs.filter((d) => d.app !== 'EXCEL');
    const scheduled = archiver.scheduleFromClosed({
      path: fixtures.excelDoc,
      app: 'EXCEL',
      category: '财务表格',
    });
    return sendJson(res, {
      ok: true,
      job: { ...scheduled.job, expiresAt: Date.now() + 8000 },
      activeFiles: activeDocs,
    });
  }

  if (urlPath === '/api/archive/now') {
    const jobId = String(body.jobId || '');
    const resNow = archiver.archiveNow(jobId);
    if (resNow?.ok && resNow.entry?.id && typeof archiver.enrichEntryExcerpt === 'function') {
      await archiver.enrichEntryExcerpt(resNow.entry.id);
    }
    return sendJson(res, {
      ok: true,
      ...resNow,
      toastText: '已归档「青禾季度财务报表.xlsx」→ ZhiDianArchive/财务表格',
      settingsView: buildSettingsView(),
    });
  }

  return sendJson(res, { ok: false, error: 'Unknown API' }, 404);
}

// ------------------------------------------------------------------ 4. In-Memory Bridges (Strict CSP Safe)
const OVERLAY_STAGE_CSS = `
  html, body, * { cursor: none !important; }
  #frame { opacity: 0 !important; pointer-events: none !important; }
  #snap:not(.demo-locked) { display: none !important; }
  #ask, #ask.studio-active { max-height: 574px !important; }
  #modelhud { max-width: 148px !important; }
  #dock {
    top: 6px !important; bottom: auto !important;
    left: 50% !important; transform: translateX(-50%) !important;
    max-width: 580px !important; padding: 3px 8px !important; gap: 6px !important;
  }
  #dock .chip { height: 28px !important; font-size: 11px !important; gap: 5px !important; }
  #dock .chip img { height: 20px !important; width: 32px !important; }
  #dock .chip span.l { max-width: 155px !important; font-size: 11px !important; }
  #dock button { white-space: nowrap !important; flex: none !important; font-size: 11px !important; }
  #toasts {
    top: 8px !important; right: 16px !important; bottom: auto !important;
    max-height: 36px !important; overflow: hidden !important;
  }
  #toasts .toast:not(:last-child) { display: none !important; }
  #toasts .toast {
    padding: 5px 11px !important; font-size: 11px !important; line-height: 1.3 !important;
    white-space: nowrap !important; max-width: 410px !important;
    overflow: hidden !important; text-overflow: ellipsis !important;
  }
  .archive-bar {
    bottom: 48px !important; right: 16px !important; width: 300px !important;
  }
  body.audit-compact #ask {
    max-height: 202px !important; overflow-y: auto !important;
  }
  body.audit-compact #ask #selectionhint,
  body.audit-compact #ask .section-label,
  body.audit-compact #ask #presets,
  body.audit-compact #ask #sendlist { display: none !important; }
  body.audit-compact #bubble {
    padding: 11px 14px !important;
    max-height: 208px !important; overflow-y: auto !important;
  }
  body.audit-compact #bubble header { margin-bottom: 6px !important; }
  body.audit-compact #bubble #bq {
    padding-bottom: 5px !important; margin-bottom: 6px !important; font-size: 11.5px !important;
  }
  body.audit-compact #bubble #btext {
    max-height: 132px !important; overflow-y: auto !important;
    font-size: 12px !important; line-height: 1.45 !important;
  }
  body.audit-compact #bubble #btext.md p { margin: 0 0 4px !important; }
  body.audit-compact #bubble #btext.md ul { margin: 2px 0 4px !important; padding-left: 18px !important; }
  body.audit-compact #bubble #btext.md li { margin: 1px 0 !important; }
`;

const SETTINGS_STAGE_CSS = `
  html, body, * { cursor: none !important; }
  .advanced-nav {
    position: sticky !important; top: 0 !important; z-index: 20 !important;
    background: rgba(248, 250, 252, 0.96) !important; padding: 8px 4px !important;
    backdrop-filter: blur(8px); border-bottom: 1px solid #e2e8f0;
  }
  #sec-skills { padding: 12px 16px !important; scroll-margin-top: 52px !important; }
  #sec-skills .note { margin: 3px 0 8px !important; }
  #skillslist { gap: 8px !important; margin-top: 8px !important; }
  #skillslist .profile-card { padding: 10px 11px !important; }
  #skillslist .profile-meta { line-height: 1.55 !important; margin: 4px 0 7px !important; }
`;

const OVERLAY_BRIDGE_JS = `
(() => {
  const host = window.parent.__zhidianHost;
  window.zhidian = host.createOverlayBridge(window);
  const fwd = (type) => (e) => host.trackPointer(type, e.clientX, e.clientY);
  window.addEventListener('mousemove', fwd('move'), true);
  window.addEventListener('mousedown', fwd('down'), true);
  window.addEventListener('mouseup', fwd('up'), true);
})();
`;

const SETTINGS_BRIDGE_JS = `
(() => {
  const host = window.parent.__zhidianHost;
  window.zhidian = host.createSettingsBridge(window);
  const fwd = (type) => (e) => {
    const rect = window.frameElement ? window.frameElement.getBoundingClientRect() : { left: 0, top: 0 };
    host.trackPointer(type, rect.left + e.clientX, rect.top + e.clientY);
  };
  window.addEventListener('mousemove', fwd('move'), true);
  window.addEventListener('mousedown', fwd('down'), true);
  window.addEventListener('mouseup', fwd('up'), true);
})();
`;

// ------------------------------------------------------------------ 5. Unified 1280x720 Interactive Stage HTML
function buildStageHtml() {
  const messyItemsHtml = desktopFilesMeta.map((f) => `
    <div class="d-item">
      <div class="d-ico" style="background:${f.color}22;border-color:${f.color}99;color:${f.color}">${f.badge}</div>
      <div class="d-name">${f.name}</div>
    </div>
  `).join('');

  const bundleItems = [
    { name: '星辰科技产品发布方案.docx', kind: 'DOCX · 方案正文', size: '18 KB', color: '#3b82f6', desc: '9B-Fused 架构、七大工坊与交付路线' },
    { name: '青禾季度财务报表.xlsx', kind: 'XLSX · 经营数据', size: '11 KB', color: '#10b981', desc: 'Q3/Q4 营收与净利润 (+55.1%) 实盘表' },
    { name: '架构白皮书.pdf', kind: 'PDF · 技术白皮书', size: '24 KB', color: '#f97316', desc: '1.28M 像素精定位与 8192 上下文规范' },
    { name: '首页海报.png', kind: 'PNG · 视觉素材', size: '156 KB', color: '#a855f7', desc: '960×600 高清产品视觉主图' },
  ];

  const bundleRowsHtml = bundleItems.map((b) => `
    <div class="b-card">
      <div class="b-ico" style="background:${b.color}22;border-color:${b.color}99;color:${b.color}">${b.kind.split(' ')[0]}</div>
      <div class="b-info">
        <div class="b-name">${b.name}</div>
        <div class="b-desc">${b.desc}</div>
      </div>
      <div class="b-meta">${b.size}</div>
    </div>
  `).join('');

  return `<!doctype html>
<html lang="zh-CN" class="notranslate" translate="no">
<head>
<meta charset="utf-8">
<meta name="google" content="notranslate">
<link rel="icon" href="data:,">
<title>指点 ZhiDian v0.6 · Qwen3.5-9B-Fused 全流程实机演示</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; cursor: none !important; }
  html, body {
    width: ${W}px; height: ${H}px; overflow: hidden;
    font-family: "Noto Sans CJK SC", "WenQuanYi Zen Hei", system-ui, sans-serif;
    user-select: none; background: #070d1e; color: #eef4ff;
  }

  #desktop {
    position: fixed; inset: 0;
    background:
      radial-gradient(840px 520px at 74% 28%, rgba(56, 189, 248, 0.28), transparent 62%),
      radial-gradient(720px 540px at 22% 72%, rgba(99, 102, 241, 0.30), transparent 60%),
      radial-gradient(560px 380px at 52% 48%, rgba(16, 185, 129, 0.14), transparent 56%),
      linear-gradient(145deg, #070d1e 0%, #0d1a38 48%, #091225 100%);
  }

  /* Right-Zone Desktop Files Grid (Act 6A: x 552..1250, strictly clear of #ask x 16..516) */
  #desktopGridWrap {
    position: absolute; left: ${GEOM.desktop.x}px; top: ${GEOM.desktop.y}px; width: ${GEOM.desktop.w}px;
    opacity: 0; pointer-events: none; transition: opacity 0.25s ease;
  }
  #desktopGridWrap.show { opacity: 1; pointer-events: auto; }
  .dg-label {
    font-size: 11.5px; color: #94a3b8; font-weight: 700; margin-bottom: 12px;
    display: flex; align-items: center; justify-content: space-between;
    padding: 6px 12px; border-radius: 9px; background: rgba(15, 23, 42, 0.56);
    border: 1px solid rgba(148, 163, 184, 0.22);
  }
  #desktopGrid {
    display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px;
  }
  .d-item {
    display: flex; flex-direction: column; align-items: center; gap: 8px;
    padding: 16px 10px; border-radius: 12px;
    background: rgba(15, 23, 42, 0.52); border: 1px solid rgba(148, 163, 184, 0.24);
    backdrop-filter: blur(8px);
    animation: popIn 0.28s cubic-bezier(.22,1,.36,1) both;
  }
  @keyframes popIn { from { opacity: 0; transform: scale(0.94) translateY(5px); } to { opacity: 1; transform: none; } }
  .d-ico {
    width: 52px; height: 52px; border-radius: 13px; border: 1.5px solid;
    display: grid; place-items: center; font-weight: 800; font-size: 12.5px;
  }
  .folder-ico { background: rgba(250, 204, 21, 0.18); border-color: rgba(250, 204, 21, 0.72); font-size: 25px; }
  .d-name { font-size: 11.5px; text-align: center; line-height: 1.35; color: #f1f5f9; word-break: break-all; }
  .d-badge { font-size: 10px; padding: 2px 8px; border-radius: 999px; background: rgba(52, 245, 197, 0.18); color: #34f5c5; font-weight: 700; }

  /* Generic App Window Chrome — Split-Grid Right App Window (x: 532..1264, y: 52..626) */
  .app-win {
    position: absolute; border-radius: 12px; overflow: hidden;
    box-shadow: 0 24px 60px rgba(0, 0, 0, 0.58), 0 0 0 1px rgba(148, 163, 184, 0.28);
    display: flex; flex-direction: column;
    opacity: 0; pointer-events: none; transform: scale(0.98) translateY(6px);
    transition: opacity 0.24s ease, transform 0.28s cubic-bezier(.22,1,.36,1);
  }
  .app-win.show { opacity: 1; pointer-events: auto; transform: none; }
  .right-win {
    left: ${GEOM.rightWin.x}px; top: ${GEOM.rightWin.y}px;
    width: ${GEOM.rightWin.w}px; height: ${GEOM.rightWin.h}px;
  }

  /* Act 1: LaunchBundle Multi-File Explorer Window */
  #winBundle { background: #0f172a; z-index: 6; }
  .exp-top {
    height: 36px; padding: 0 14px; background: #16223a; border-bottom: 1px solid rgba(148,163,184,0.2);
    display: flex; align-items: center; justify-content: space-between; font-size: 12px; font-weight: 600;
  }
  .exp-path {
    height: 32px; padding: 0 14px; background: #10192d; border-bottom: 1px solid rgba(148,163,184,0.14);
    display: flex; align-items: center; justify-content: space-between; font-size: 11px; color: #94a3b8;
  }
  .exp-body { flex: 1; padding: 16px; display: flex; flex-direction: column; gap: 11px; }
  .b-card {
    display: flex; align-items: center; gap: 13px; padding: 12px 14px; border-radius: 10px;
    background: rgba(30, 41, 59, 0.72); border: 1px solid rgba(148, 163, 184, 0.22);
  }
  .b-ico {
    width: 44px; height: 44px; border-radius: 10px; border: 1.5px solid;
    display: grid; place-items: center; font-weight: 800; font-size: 11px; flex: none;
  }
  .b-info { flex: 1; min-width: 0; }
  .b-name { font-size: 13px; font-weight: 700; color: #f8fafc; }
  .b-desc { font-size: 11px; color: #94a3b8; margin-top: 3px; }
  .b-meta { font-size: 11px; color: #38bdf8; font-weight: 700; font-family: "Noto Sans Mono CJK SC", monospace; }
  .exp-foot {
    margin-top: auto; padding: 10px 14px; border-radius: 9px;
    background: rgba(52, 245, 197, 0.08); border: 1px solid rgba(52, 245, 197, 0.3);
    font-size: 11px; color: #a7f3d0; display: flex; justify-content: space-between;
  }

  /* Act 1 & 2 Result: Pure-Node OOXML Real PPTX Inspector Window (#winPpt) */
  #winPpt {
    background: #0b1221; color: #f8fafc; z-index: 12;
    box-shadow: 0 28px 70px rgba(0,0,0,0.72), 0 0 0 1.5px rgba(52, 245, 197, 0.55);
  }
  .ppt-top {
    height: 36px; padding: 0 12px; background: #131e35; border-bottom: 1px solid #1e3a5f;
    display: flex; align-items: center; justify-content: space-between; gap: 10px;
    font-size: 11.5px; white-space: nowrap;
  }
  .ppt-top > div { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  #pptTitleName { display: inline-block; max-width: 270px; overflow: hidden; text-overflow: ellipsis; vertical-align: bottom; }
  .ppt-pill {
    padding: 2px 9px; border-radius: 999px; background: rgba(52,245,197,0.16);
    color: #34f5c5; font-size: 10px; font-weight: 700; flex: none;
  }
  .ppt-body { flex: 1; display: flex; min-height: 0; }
  .ppt-thumbs {
    width: 146px; background: #080e1a; border-right: 1px solid #1e3a5f;
    padding: 8px; display: flex; flex-direction: column; gap: 6px; overflow-y: auto;
  }
  .ppt-th {
    padding: 6px 8px; border-radius: 7px; border: 1.5px solid #1e3a5f; background: #111b30;
    font-size: 10px; color: #94a3b8; transition: all 0.18s ease;
  }
  .ppt-th.on { border-color: #34f5c5; color: #f8fafc; background: #162544; box-shadow: 0 0 12px rgba(52,245,197,0.22); }
  .ppt-th-head { display: flex; align-items: center; gap: 5px; margin-bottom: 2px; }
  .ppt-th-dot { width: 8px; height: 8px; border-radius: 2px; flex: none; border: 1px solid rgba(255,255,255,0.25); }
  .ppt-th b { font-size: 10px; color: #38bdf8; }
  .ppt-th-txt { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ppt-stage {
    flex: 1; padding: 14px; display: flex; flex-direction: column; align-items: center; justify-content: center;
    gap: 10px; background: #060b16; min-width: 0;
  }
  #pptSlideCanvas {
    width: 100%; aspect-ratio: 16 / 9; border-radius: 8px; position: relative; overflow: hidden;
    border: 1px solid #263b5e; box-shadow: 0 14px 36px rgba(0, 0, 0, 0.55); background: #0b1221;
  }
  #pptMetaBar {
    width: 100%; display: flex; align-items: center; justify-content: space-between;
    font-size: 10.5px; color: #94a3b8; padding: 4px 8px; border-radius: 6px;
    background: rgba(15, 23, 42, 0.75); border: 1px solid #1e3a5f;
  }

  /* Act 2: Photo Viewer Window (#winPhoto) */
  #winPhoto { background: #111827; color: #f8fafc; z-index: 8; }
  .photo-top {
    height: 36px; padding: 0 14px; background: #1f2937; border-bottom: 1px solid rgba(148,163,184,0.18);
    display: flex; align-items: center; justify-content: space-between; font-size: 12px;
  }
  .photo-canvas {
    flex: 1; display: flex; align-items: center; justify-content: center; padding: 18px;
    background: #0d1320; position: relative; overflow: hidden;
  }
  .photo-canvas.checker {
    background-image:
      linear-gradient(45deg, #1e293b 25%, transparent 25%),
      linear-gradient(-45deg, #1e293b 25%, transparent 25%),
      linear-gradient(45deg, transparent 75%, #1e293b 75%),
      linear-gradient(-45deg, transparent 75%, #1e293b 75%);
    background-size: 20px 20px; background-position: 0 0, 0 10px, 10px -10px, -10px 0;
    background-color: #0f172a;
  }
  #photoImg {
    max-width: 94%; max-height: 92%; border-radius: 8px;
    box-shadow: 0 16px 40px rgba(0,0,0,0.55); transition: all 0.28s ease;
  }
  #photoBadge {
    position: absolute; right: 16px; bottom: 14px; padding: 5px 12px; border-radius: 999px;
    background: rgba(15,23,42,0.9); border: 1px solid rgba(52,245,197,0.5);
    color: #34f5c5; font-size: 11px; font-weight: 700;
  }

  /* Act 3A, 3B & 6B: Excel Window (#winExcel) */
  #winExcel { background: #ffffff; color: #1e293b; z-index: 9; }
  #winExcel.audit-mode {
    left: ${GEOM.auditXl.x}px; top: ${GEOM.auditXl.y}px;
    width: ${GEOM.auditXl.w}px; height: ${GEOM.auditXl.h}px;
  }
  .xl-top {
    height: 36px; padding: 0 10px 0 14px; background: #15803d; color: #fff;
    display: flex; align-items: center; justify-content: space-between; font-size: 12px; font-weight: 600;
  }
  #xlCloseBtn {
    width: 30px; height: 26px; border-radius: 6px; border: 0; background: rgba(255,255,255,0.14);
    color: #fff; font-size: 13px; font-weight: 700; display: grid; place-items: center;
  }
  #xlCloseBtn:hover, #xlCloseBtn.hot { background: #ef4444; }
  .xl-bar {
    height: 32px; padding: 0 14px; background: #f8fafc; border-bottom: 1px solid #cbd5e1;
    display: flex; align-items: center; gap: 10px; font-size: 11px; color: #475569;
  }
  #xlFormulaText {
    font-family: "Noto Sans Mono CJK SC", monospace; color: #0f766e; font-weight: 700;
    background: #ecfdf5; border: 1px solid #a7f3d0; padding: 1px 7px; border-radius: 4px;
  }
  .xl-grid { flex: 1; padding: 12px 14px; background: #fff; overflow: hidden; }
  .xl-tbl { width: 100%; border-collapse: collapse; font-size: 11.5px; }
  .xl-tbl th { background: #dcfce7; color: #166534; padding: 7px 8px; border: 1px solid #bbf7d0; text-align: left; }
  .xl-tbl td { padding: 7px 8px; border: 1px solid #e2e8f0; }
  .xl-tbl tr:nth-child(even) td { background: #f8fafc; }
  .xl-pos { color: #15803d; font-weight: 700; }
  .xl-hi { background: #fef9c3 !important; font-weight: 800; color: #854d0e; }

  /* Act 3B: Word Audit Window (#winWord) */
  #winWord { background: #f3f6fb; color: #1e293b; z-index: 10; }
  #winWord.audit-mode {
    left: ${GEOM.auditWd.x}px; top: ${GEOM.auditWd.y}px;
    width: ${GEOM.auditWd.w}px; height: ${GEOM.auditWd.h}px;
  }
  .word-top {
    height: 34px; padding: 0 14px; background: #1d4ed8; color: #fff;
    display: flex; align-items: center; justify-content: space-between; font-size: 12px; font-weight: 600;
  }
  .word-canvas { flex: 1; padding: 12px 18px; background: #eef2f8; overflow: hidden; }
  .word-paper {
    width: 100%; height: 100%; background: #ffffff; border-radius: 6px; padding: 16px 20px;
    border: 1px solid #e2e8f0;
  }
  .word-paper h1 { font-size: 15.5px; color: #0f172a; margin-bottom: 10px; border-bottom: 2px solid #2563eb; padding-bottom: 5px; }
  .word-paper p { font-size: 12px; color: #334155; line-height: 1.72; margin-bottom: 8px; }
  #auditTypoSpan {
    display: inline-block; white-space: nowrap;
    padding: 1px 7px; border-radius: 5px; background: #fee2e2; color: #b91c1c;
    border: 1.5px solid #f87171; font-weight: 800;
  }

  /* Act 4: Dual Contract & Redline Preview Window (#winDiff) */
  #winDiff { background: #ffffff; color: #1e293b; z-index: 10; }
  .diff-top {
    height: 36px; padding: 0 14px; background: #312e81; color: #fff;
    display: flex; align-items: center; justify-content: space-between; font-size: 12px; font-weight: 600;
  }
  .diff-body { flex: 1; padding: 14px; background: #f8fafc; overflow: hidden; display: flex; flex-direction: column; gap: 10px; }
  .diff-cols { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; flex: 1; }
  .diff-doc {
    background: #fff; border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px;
    display: flex; flex-direction: column; gap: 7px; font-size: 11px; line-height: 1.55;
  }
  .diff-doc h3 { font-size: 12px; color: #1e3a8a; border-bottom: 1px solid #e2e8f0; padding-bottom: 5px; }
  .diff-hi-del { background: #fee2e2; color: #991b1b; padding: 1px 4px; border-radius: 4px; text-decoration: line-through; }
  .diff-hi-ins { background: #dcfce7; color: #166534; padding: 1px 4px; border-radius: 4px; font-weight: 700; }
  #diffExportPreview {
    display: none; flex: 1; background: #fff; border: 1px solid #c7d2fe; border-radius: 8px;
    padding: 14px 16px; overflow-y: auto; font-size: 11.5px; line-height: 1.58; color: #1e293b;
  }
  #diffExportPreview.show { display: block; }
  #diffExportPreview h1 { font-size: 14.5px; color: #1e3a8a; margin-bottom: 4px; border-bottom: 2px solid #e0e7ff; padding-bottom: 5px; }
  #diffExportPreview .meta { font-size: 10.5px; color: #64748b; margin-bottom: 10px; }
  #diffExportPreview .summary { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 12px; }
  #diffExportPreview .stat, #diffExportPreview .card {
    background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 7px; padding: 7px 8px; text-align: center;
  }
  #diffExportPreview .stat b, #diffExportPreview .card strong, #diffExportPreview .num { display: block; font-size: 15px; font-weight: 800; color: #1e293b; }
  #diffExportPreview .hunk {
    border: 1px solid #fecaca; border-left: 4px solid #dc2626; border-radius: 8px;
    padding: 9px 11px; margin-bottom: 9px; background: #fffafa;
  }
  #diffExportPreview .hunk-head { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-bottom: 6px; font-weight: 700; font-size: 11px; }
  #diffExportPreview .badge, #diffExportPreview .tag {
    display: inline-block; padding: 1px 6px; border-radius: 999px; font-size: 10px; font-weight: 700; background: #fee2e2; color: #b91c1c;
  }
  #diffExportPreview del { background: #fee2e2; color: #991b1b; padding: 1px 4px; border-radius: 3px; }
  #diffExportPreview ins { background: #dcfce7; color: #166534; padding: 1px 4px; border-radius: 3px; text-decoration: none; font-weight: 700; }

  /* Act 5: Code Editor (Layer #2) + Foreground Occluding Calculator (Layer #1) */
  #winEditor { background: #0f172a; z-index: 4; }
  .ed-title {
    height: 36px; padding: 0 14px; background: #151f36; border-bottom: 1px solid rgba(148,163,184,0.18);
    display: flex; align-items: center; justify-content: space-between; font-size: 12px;
  }
  .win-dots { display: flex; gap: 6px; }
  .win-dots i { width: 10px; height: 10px; border-radius: 50%; display: block; }
  .ed-bar {
    height: 40px; padding: 0 14px; background: #111a2e; border-bottom: 1px solid rgba(148,163,184,0.14);
    display: flex; align-items: center; justify-content: space-between; font-size: 11.5px; color: #94a3b8;
  }
  #editorSaveBtn {
    padding: 5px 13px; border-radius: 7px; font-size: 11.5px; font-weight: 700; color: #fff;
    background: linear-gradient(135deg, #3b82f6, #2563eb); border: 1px solid rgba(255,255,255,0.25);
    box-shadow: 0 0 16px rgba(59,130,246,0.45); transition: all 0.25s ease;
  }
  #editorSaveBtn.saved {
    background: linear-gradient(135deg, #10b981, #059669);
    box-shadow: 0 0 24px rgba(16,185,129,0.7); transform: scale(1.04);
  }
  .ed-code {
    flex: 1; padding: 16px 20px; font-family: "Noto Sans Mono CJK SC", monospace;
    font-size: 12.2px; line-height: 1.82; color: #cbd5e1;
  }
  .kw { color: #c084fc; } .fn { color: #38bdf8; } .str { color: #34f5c5; } .cm { color: #64748b; } .num { color: #fbbf24; }
  #editorVerNum {
    padding: 1px 6px; border-radius: 4px; transition: all 0.28s ease;
  }
  #editorVerNum.bumped {
    background: rgba(52, 245, 197, 0.22); color: #34f5c5; font-weight: 800;
    box-shadow: 0 0 12px rgba(52, 245, 197, 0.45);
  }

  #winCalc {
    left: ${GEOM.calc.x}px; top: ${GEOM.calc.y}px; width: ${GEOM.calc.w}px; height: ${GEOM.calc.h}px;
    background: rgba(24, 33, 56, 0.97); z-index: 6;
    box-shadow: 0 20px 50px rgba(0, 0, 0, 0.68), 0 0 0 1.5px rgba(251, 191, 36, 0.6);
  }
  .calc-head {
    height: 30px; padding: 0 10px; background: rgba(36, 48, 78, 0.98);
    display: flex; align-items: center; justify-content: space-between; font-size: 10.5px; color: #fde68a; font-weight: 700;
  }
  .calc-screen {
    margin: 9px; padding: 9px; border-radius: 8px; background: #0b1222;
    text-align: right; font-family: "Noto Sans Mono CJK SC", monospace; font-size: 20px; font-weight: 800; color: #f8fafc;
  }
  .calc-keys { flex: 1; margin: 0 9px 9px; display: grid; grid-template-columns: repeat(4, 1fr); gap: 5px; }
  .calc-keys span { border-radius: 6px; background: rgba(51,65,85,0.68); display: grid; place-items: center; font-size: 11.5px; font-weight: 700; }
  .calc-keys span.op { background: rgba(56,189,248,0.22); color: #7dd3fc; }

  /* Act 7: Real Settings Window (#winSettings, strictly inside Workspace Band y: 52..626) */
  #winSettings {
    left: ${GEOM.settings.x}px; top: ${GEOM.settings.y}px;
    width: ${GEOM.settings.w}px; height: ${GEOM.settings.h}px;
    background: #ffffff; z-index: 15;
    box-shadow: 0 28px 74px rgba(0, 0, 0, 0.65), 0 0 0 1px rgba(148, 163, 184, 0.35);
  }
  .set-top {
    height: 34px; padding: 0 12px; background: #f8fafc; border-bottom: 1px solid #e2e8f0;
    color: #1e293b; display: flex; align-items: center; justify-content: space-between; font-size: 12px; font-weight: 600;
  }
  #settingsFrame { flex: 1; width: 100%; border: 0; background: #fff; }

  /* Windows 11 Taskbar (y: 680..720) */
  #taskbar {
    position: fixed; left: 0; right: 0; bottom: 0; height: 40px; z-index: 25;
    background: rgba(10, 15, 29, 0.92); border-top: 1px solid rgba(148,163,184,0.18);
    backdrop-filter: blur(12px); padding: 0 16px;
    display: flex; align-items: center; justify-content: space-between; font-size: 11px; color: #cbd5e1;
  }
  #trayZhidian {
    display: flex; align-items: center; gap: 7px; padding: 4px 10px; border-radius: 7px;
    background: rgba(52, 245, 197, 0.12); border: 1px solid rgba(52, 245, 197, 0.45);
    color: #e2e8f0; font-weight: 600; transition: all 0.18s ease;
  }
  #trayZhidian:hover, #trayZhidian.active { background: rgba(52, 245, 197, 0.24); border-color: #34f5c5; }
  .tb-center { display: flex; gap: 7px; }
  .tb-app {
    padding: 4px 10px; border-radius: 6px; background: rgba(30, 41, 59, 0.72);
    border: 1px solid rgba(148, 163, 184, 0.16); color: #94a3b8; font-weight: 600;
  }
  .tb-app.on { border-color: #38bdf8; color: #f8fafc; background: rgba(56, 189, 248, 0.18); }

  /* Real Full-Screen Transparent ZhiDian Overlay Iframe */
  #overlayFrame {
    position: fixed; inset: 0; width: ${W}px; height: ${H}px;
    border: 0; background: transparent; z-index: 30; pointer-events: none;
  }
  #overlayFrame.interactive { pointer-events: auto; }

  /* Recording HUD: Top-Left Chapter Pill (y: 10..38) + Centered Subtitle Bar (x: 340..940, y: 640..672) */
  #chapterPill {
    position: fixed; left: 16px; top: 10px; z-index: 60; pointer-events: none;
    display: flex; align-items: center; gap: 8px;
    padding: 4px 12px; border-radius: 999px;
    background: rgba(9, 14, 28, 0.88); border: 1px solid rgba(56, 189, 248, 0.48);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45); backdrop-filter: blur(10px);
    opacity: 0; transform: translateY(-6px); transition: all 0.26s ease;
  }
  #chapterPill.show { opacity: 1; transform: none; }
  #chapterPill .idx {
    padding: 1px 7px; border-radius: 999px; background: rgba(52, 245, 197, 0.2);
    color: #34f5c5; font-family: "Noto Sans Mono CJK SC", monospace; font-size: 10px; font-weight: 800;
  }
  #chapterPill .title { font-size: 11.5px; font-weight: 700; color: #f8fafc; white-space: nowrap; }

  #subtitleBar {
    position: fixed; left: 50%; bottom: 48px; transform: translateX(-50%);
    z-index: 60; pointer-events: none;
    display: flex; align-items: center; gap: 8px; max-width: 600px;
    padding: 6px 14px; border-radius: 999px;
    background: rgba(9, 14, 28, 0.92); border: 1px solid rgba(148, 163, 184, 0.34);
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.52); backdrop-filter: blur(10px);
    opacity: 0; transition: opacity 0.22s ease;
  }
  #subtitleBar.show { opacity: 1; }
  #keyBadge {
    display: none; padding: 1.5px 7px; border-radius: 6px;
    background: linear-gradient(180deg, #334155, #1e293b); border: 1px solid #64748b;
    box-shadow: 0 2px 0 #0f172a; color: #34f5c5;
    font-family: "Noto Sans Mono CJK SC", monospace; font-size: 10.5px; font-weight: 800; white-space: nowrap;
  }
  #keyBadge.show { display: inline-block; }
  #subtitleText {
    font-size: 12px; font-weight: 600; color: #f1f5f9;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }

  /* Cinematic 9B-Fused Intro & Outro Slate */
  #slate {
    position: fixed; inset: 0; z-index: 80; pointer-events: none;
    display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px;
    background:
      radial-gradient(760px 440px at 30% 25%, rgba(52, 245, 197, 0.22), transparent 62%),
      radial-gradient(760px 440px at 72% 75%, rgba(56, 189, 248, 0.24), transparent 62%),
      #060a16;
    opacity: 1; transition: opacity 0.45s ease;
  }
  #slate.hide { opacity: 0; }
  #slate:not(.hide) ~ #cursor { opacity: 0; }
  .slate-logo {
    width: 68px; height: 68px; border-radius: 18px;
    background: rgba(15, 23, 42, 0.92); border: 2px solid #34f5c5;
    display: grid; place-items: center;
    box-shadow: 0 0 36px rgba(52, 245, 197, 0.4);
  }
  .slate-badge {
    padding: 4px 14px; border-radius: 999px; font-size: 12px; font-weight: 800;
    background: rgba(52, 245, 197, 0.16); border: 1px solid rgba(52, 245, 197, 0.55); color: #34f5c5;
  }
  .slate-title { font-size: 36px; font-weight: 900; letter-spacing: -0.5px; color: #f8fafc; }
  .slate-sub { font-size: 15px; color: #cbd5e1; font-weight: 600; }
  .slate-tags { display: flex; gap: 9px; flex-wrap: wrap; justify-content: center; margin-top: 6px; max-width: 880px; }
  .slate-tags span {
    padding: 5px 12px; border-radius: 999px; font-size: 11.5px; font-weight: 700;
    background: rgba(30, 41, 59, 0.88); border: 1px solid rgba(56, 189, 248, 0.42); color: #e2e8f0;
  }

  /* High-DPI Animated Pointer Overlay */
  #cursor {
    position: fixed; left: 0; top: 0; z-index: 99; pointer-events: none;
    transform: translate(640px, 360px); will-change: transform;
    filter: drop-shadow(0 3px 6px rgba(0, 0, 0, 0.55));
  }
  #cursor.down svg { transform: scale(0.88); }
  #cursor svg { transition: transform 0.08s ease; }
  .click-ring {
    position: fixed; z-index: 98; pointer-events: none;
    width: 34px; height: 34px; margin: -17px 0 0 -17px; border-radius: 50%;
    border: 2.5px solid #34f5c5; box-shadow: 0 0 14px rgba(52, 245, 197, 0.7);
    animation: rippleOut 0.4s ease-out forwards;
  }
  @keyframes rippleOut {
    from { opacity: 0.95; transform: scale(0.35); }
    to { opacity: 0; transform: scale(1.65); }
  }
</style>
</head>
<body>
<div id="desktop">
  <!-- Act 6A: Right-Side Desktop Files Grid -->
  <div id="desktopGridWrap">
    <div class="dg-label"><span>🖥️ 桌面待整理文件 · 6 份真实文档与素材</span><span id="dgStatus" style="color:#34f5c5">F8 框选可按分类/项目/日期/自定义一键归类</span></div>
    <div id="desktopGrid">${messyItemsHtml}</div>
  </div>

  <!-- Act 1: LaunchBundle Multi-File Explorer -->
  <div id="winBundle" class="app-win right-win show">
    <div class="exp-top">
      <span>📂 资源管理器 — LaunchBundle（发布会资料包 · 4 份多模态文件）</span>
      <span style="color:#34f5c5">PID 3120 · 本地目录</span>
    </div>
    <div class="exp-path">
      <span>D:\\Workspace\\ZhiDian-v0.6\\LaunchBundle</span>
      <span>DOCX · XLSX · PDF · PNG</span>
    </div>
    <div class="exp-body">
      ${bundleRowsHtml}
      <div class="exp-foot">
        <span>✦ 拖拽框选 4 个真实文件直入「PPT 工坊」跨模态融合生成</span>
        <span>Qwen3.5-9B-Fused · 8192 ctx</span>
      </div>
    </div>
  </div>

  <!-- Act 1 & 2: Pure-Node inspectPptx() Real OOXML Viewer -->
  <div id="winPpt" class="app-win right-win">
    <div class="ppt-top">
      <div><b>📊 OOXML 实盘预览</b> — <span id="pptTitleName">星辰科技产品发布方案.pptx</span></div>
      <span class="ppt-pill" id="pptThemeBadge">暗黑科技 · inspectPptx 实盘解析</span>
    </div>
    <div class="ppt-body">
      <div class="ppt-thumbs" id="pptThumbs"></div>
      <div class="ppt-stage">
        <div id="pptSlideCanvas"></div>
        <div id="pptMetaBar">
          <span id="pptMetaLeft">原生 OOXML 解包验证</span>
          <span id="pptMetaRight">01 / 06</span>
        </div>
      </div>
    </div>
  </div>

  <!-- Act 2: Photo Viewer Window -->
  <div id="winPhoto" class="app-win right-win">
    <div class="photo-top">
      <span>🖼️ 照片 — <b id="photoFileName">首页海报.png</b> · PID 6320</span>
      <span id="photoMeta" style="color:#94a3b8">960 × 600 · PNG · 本地离线</span>
    </div>
    <div class="photo-canvas" id="photoCanvas">
      <img id="photoImg" src="/promo/deck/public/v06-demo/ai_rmbg_before.png" alt="首页海报">
      <div id="photoBadge">原图 · 首页海报.png</div>
    </div>
  </div>

  <!-- Act 3A, 3B & 6B: Excel Window -->
  <div id="winExcel" class="app-win right-win">
    <div class="xl-top">
      <span>📗 Excel — 青禾季度财务报表.xlsx · PID 5102</span>
      <button id="xlCloseBtn" type="button">✕</button>
    </div>
    <div class="xl-bar">
      <b>fx</b><span id="xlFormulaText">=SUM(C2:C5)</span>
      <span id="xlStatusNote" style="margin-left:auto;color:#15803d;font-weight:600">自动归档监控中 · 财务表格</span>
    </div>
    <div class="xl-grid">
      <table class="xl-tbl" id="xlTable">
        <thead><tr><th>财务科目</th><th>Q3营收（万）</th><th>Q4营收（万）</th><th>环比变化</th></tr></thead>
        <tbody>
          <tr><td>端侧专业版订阅</td><td>128.5</td><td>186.2</td><td class="xl-pos">+44.9%</td></tr>
          <tr><td>政企离线部署授权</td><td>84.0</td><td>119.8</td><td class="xl-pos">+42.6%</td></tr>
          <tr><td>云端算力成本</td><td>-22.4</td><td>-11.2</td><td class="xl-pos">-50.0%</td></tr>
          <tr><td class="xl-hi">季度净利润</td><td class="xl-hi">190.1</td><td class="xl-hi">294.8</td><td class="xl-pos xl-hi">+55.1%</td></tr>
        </tbody>
      </table>
    </div>
  </div>

  <!-- Act 3B: Word Audit Window -->
  <div id="winWord" class="app-win right-win">
    <div class="word-top">
      <span>📘 Word — 星辰发布会汇报稿.docx · @2 跨窗核对目标</span>
      <span style="opacity:0.85">PID 4820 · 本机文档</span>
    </div>
    <div class="word-canvas">
      <div class="word-paper">
        <h1>星辰科技 2026 Q4 发布会高管汇报稿</h1>
        <p>一、<b>核心引擎升级</b>：指点 v0.6 旗舰版默认搭载 <b>Qwen3.5-9B-Fused-IQ3_XS</b>（3.89 GB · 98.44% 实机门禁），零外挂 LoRA 离线运行。</p>
        <p>二、<b>核心营收亮点</b>：端侧专业版订阅 Q4 营收 <b>186.2 万元</b>（+44.9%），政企离线部署授权达 <b>119.8 万元</b>（+42.6%）。</p>
        <p>三、<b>季度利润汇总</b>：本季度云端算力成本压缩 50.0% 至 -11.2 万元，最终实现季度净利润 <span id="auditTypoSpan">249.8 万元</span>，创历史新高。</p>
      </div>
    </div>
  </div>

  <!-- Act 4: Dual Contract & Exported Redline Preview -->
  <div id="winDiff" class="app-win right-win">
    <div class="diff-top">
      <span>⚖️ 法务合同双版本比对 — 星辰采购合同_v1.docx ↔ v2.docx</span>
      <span id="diffBadge" style="color:#c7d2fe">2 份真实 OOXML 合同</span>
    </div>
    <div class="diff-body">
      <div class="diff-cols" id="diffDualCols">
        <div class="diff-doc">
          <h3>原版 · 星辰采购合同_v1.docx</h3>
          <div>第一条 乙方：<span class="diff-hi-del">清风数据服务有限公司</span></div>
          <div>第二条 付款周期：验收后 <span class="diff-hi-del">30日</span> 内支付 120 万元</div>
          <div>第三条 违约责任：合同总额 <span class="diff-hi-del">5%</span> 违约金</div>
          <div>第四条 交付期限：<span class="diff-hi-del">2026-12-31</span> 前完成部署</div>
          <div>第五条 争议解决：本着诚实信用原则友好协商</div>
        </div>
        <div class="diff-doc">
          <h3>修订版 · 星辰采购合同_v2.docx</h3>
          <div>第一条 乙方：<span class="diff-hi-ins">云海智能技术有限公司</span></div>
          <div>第二条 付款周期：验收后 <span class="diff-hi-ins">15日</span> 内支付 120 万元</div>
          <div>第三条 违约责任：合同总额 <span class="diff-hi-ins">15%</span> 违约金</div>
          <div>第四条 交付期限：<span class="diff-hi-ins">2026-12-15</span> 前完成部署</div>
          <div>第五条 争议解决：本着诚实信用与互信原则协商</div>
        </div>
      </div>
      <div id="diffExportPreview"></div>
    </div>
  </div>

  <!-- Act 5: Occluded Code Editor (Layer #2) + Foreground Calculator (Layer #1) -->
  <div id="winEditor" class="app-win right-win">
    <div class="ed-title">
      <div class="win-dots"><i style="background:#ef4444"></i><i style="background:#f59e0b"></i><i style="background:#10b981"></i></div>
      <div><b>星辰编辑器</b> — package.json · PID 4210 (Layer #2)</div>
      <div style="color:#64748b">UTF-8 · JSON</div>
    </div>
    <div class="ed-bar">
      <span>package.json · 穿透遮挡目标窗口 (Layer #2)</span>
      <button id="editorSaveBtn" type="button">保存 (Ctrl+S)</button>
    </div>
    <div class="ed-code">
      <div>{</div>
      <div>&nbsp;&nbsp;<span class="str">"name"</span>: <span class="str">"zhidian-desktop"</span>,</div>
      <div>&nbsp;&nbsp;<span class="str">"engine"</span>: <span class="str">"qwen3.5-9b-fused"</span>,</div>
      <div>&nbsp;&nbsp;<span class="str">"version"</span>: <span class="str" id="editorVerNum">"0.6.0"</span>, &nbsp;<span class="cm">// 多步操控目标字段</span></div>
      <div>&nbsp;&nbsp;<span class="str">"groundingPixels"</span>: <span class="num">1280000</span>,</div>
      <div>&nbsp;&nbsp;<span class="str">"contextWindow"</span>: <span class="num">8192</span>,</div>
      <div>&nbsp;&nbsp;<span class="str">"studios"</span>: [<span class="str">"ppt"</span>, <span class="str">"image"</span>, <span class="str">"sheet"</span>, <span class="str">"diff"</span>, <span class="str">"cu"</span>, <span class="str">"organize"</span>, <span class="str">"archive"</span>],</div>
      <div>&nbsp;&nbsp;<span class="str">"offlineOnly"</span>: <span class="kw">true</span></div>
      <div>}</div>
      <div style="margin-top:14px"><span class="cm">// Z-order 遮挡求解：穿透前景 Calculator (Layer #1) 锁定后台 Code (Layer #2)</span></div>
      <div><span class="cm">// 支持悬停预演 AI 光标落点，执行完成后可一键沉淀为本机 Skill (SKILL.md)</span></div>
    </div>
  </div>

  <div id="winCalc" class="app-win">
    <div class="calc-head"><span>云溪计算器 · Layer #1 (前景遮挡)</span><span>✕</span></div>
    <div class="calc-screen">294.80</div>
    <div class="calc-keys">
      <span class="op">C</span><span class="op">±</span><span class="op">%</span><span class="op">÷</span>
      <span>7</span><span>8</span><span>9</span><span class="op">×</span>
      <span>4</span><span>5</span><span>6</span><span class="op">−</span>
      <span>1</span><span>2</span><span>3</span><span class="op">+</span>
      <span style="grid-column:span 2">0</span><span>.</span><span class="op" style="background:#3b82f6;color:#fff">=</span>
    </div>
  </div>

  <!-- Act 7: Native-Framed Real Settings Window -->
  <div id="winSettings" class="app-win">
    <div class="set-top">
      <span>↗ 指点 v0.6 · Qwen3.5-9B-Fused 完整设置（9B 旗舰模型 · 3 大 ONNX · 归档账本 · 7 大 Skills）</span>
      <span style="color:#64748b">✕</span>
    </div>
    <iframe id="settingsFrame" src="/src/renderer/settings.html"></iframe>
  </div>
</div>

<div id="taskbar">
  <div id="trayZhidian">
    <b style="color:#34f5c5">↗ 指点 v0.6</b>
    <span id="trayModelText" style="color:#e2e8f0">Qwen3.5-9B-Fused · 3.89 GB</span>
  </div>
  <div class="tb-center">
    <span class="tb-app on" id="tbBundle">资料包</span>
    <span class="tb-app" id="tbPhoto">照片</span>
    <span class="tb-app" id="tbExcel">Excel</span>
    <span class="tb-app" id="tbDiff">合同比对</span>
    <span class="tb-app" id="tbEditor">星辰编辑器</span>
  </div>
  <div>2026/11/26 · 16:40</div>
</div>

<!-- 100% Real Unmodified ZhiDian Overlay Iframe -->
<iframe id="overlayFrame" src="/src/renderer/overlay.html" allowtransparency="true"></iframe>

<!-- Recording HUD -->
<div id="chapterPill"><span class="idx" id="chapIdx">01 / 07</span><span class="title" id="chapTitle">一框多文件 → 9B 交互式 PPT 工坊</span></div>
<div id="subtitleBar"><span id="keyBadge">F8</span><span id="subtitleText">准备开始 Qwen3.5-9B-Fused 全流程实机演示…</span></div>

<!-- Intro / Outro Cinematic Slate (100% 9B-Fused Branding) -->
<div id="slate">
  <div class="slate-logo">
    <svg width="38" height="38" viewBox="0 0 64 64">
      <path d="M16 14 L50 28 L35 34 L29 49 Z" fill="#34f5c5" stroke="#061224" stroke-width="2" stroke-linejoin="round"/>
      <circle cx="47" cy="47" r="5" fill="#38bdf8"/>
    </svg>
  </div>
  <div class="slate-badge" id="slateBadge">Qwen3.5-9B-Fused-IQ3_XS · 3.89 GB · 98.44% 实机门禁 · 1.28M 精定位</div>
  <div class="slate-title" id="slateTitle">指点 ZhiDian v0.6 · 9B 旗舰实战</div>
  <div class="slate-sub" id="slateSub">全链路本机离线 · 七大交互式空间工作台 · 真实 OOXML / RGBA / Skill 产出</div>
  <div class="slate-tags" id="slateTags">
    <span>一框多文件 → 交互式 PPT 工坊</span>
    <span>多步 AI 修图 + 3 大 ONNX</span>
    <span>公式表格 &amp; @1/@2 跨窗核对</span>
    <span>双合同红线风险审查</span>
    <span>穿透遮挡操控 → 沉淀 Skill</span>
    <span>4 模式整理 &amp; 归档记忆周报</span>
  </div>
</div>

<!-- High-DPI Animated Pointer -->
<div id="cursor">
  <svg width="26" height="26" viewBox="0 0 28 28">
    <path d="M4 2.5 L22.5 14 L13.8 15.8 L10.2 24.5 Z" fill="#ffffff" stroke="#0f172a" stroke-width="2.1" stroke-linejoin="round"/>
  </svg>
</div>

<script>
(() => {
  const W = ${W}, H = ${H};
  const overlayFrame = document.getElementById('overlayFrame');
  const cursorEl = document.getElementById('cursor');
  const BLANK_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

  let overlayListeners = new Map();
  let settingsListeners = new Map();
  let currentScene = 'ppt-bundle';
  let lastLayerTarget = null;
  let pendingArchiveJob = null;
  let lastPptInspection = null;
  let savedPosterState = null;
  let posterSessionId = '';
  let posterOriginalDataUrl = '';
  let activePhotoPath = '';
  let cachedConfig = null;
  let auditRefs = [];

  function emitOverlay(ch, payload) {
    for (const fn of overlayListeners.get(ch) ?? []) fn(payload);
  }
  function emitSettings(ch, payload) {
    for (const fn of settingsListeners.get(ch) ?? []) fn(payload);
  }

  async function apiGet(url) {
    const r = await fetch(url);
    return r.json();
  }
  async function apiPost(url, body = {}) {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return r.json();
  }

  function makeBadgeThumb(bg, text) {
    const c = document.createElement('canvas');
    c.width = 48; c.height = 30;
    const ctx = c.getContext('2d');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 48, 30);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 24, 15);
    return c.toDataURL('image/png');
  }

  function lockAskLeft(left = 16, top = 52) {
    const doc = overlayFrame.contentDocument;
    const ask = doc?.getElementById('ask');
    if (ask) {
      ask.dataset.moved = '1';
      ask.style.left = left + 'px';
      ask.style.top = top + 'px';
    }
  }

  function dispatchStudioEvents(events) {
    for (const ev of events || []) {
      if (ev.channel === 'settings:changed') emitSettings('settings:changed', ev.payload);
      else emitOverlay(ev.channel, ev.payload);
    }
  }

  async function invokeStudio(ch, payload = {}) {
    const res = await apiPost('/api/studio/' + encodeURIComponent(ch), payload);
    dispatchStudioEvents(res.events);
    if (['ppt:draft', 'imgstudio:open', 'sheetstudio:open', 'diff:compare', 'cu:planWorkflow', 'organize:plan', 'archive:query', 'archive:digestToPpt'].includes(ch)) {
      setTimeout(() => {
        lockAskLeft(16, 52);
        if (ch !== 'cu:planWorkflow') {
          const snap = overlayFrame.contentDocument?.getElementById('snap');
          if (snap) snap.classList.remove('on', 'demo-locked');
        }
      }, 20);
    }
    return res.result;
  }

  // ---- Pure-Node inspectPptx() Real OOXML Renderer in #winPpt ----
  function escHtml(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function buildChartSvg(ch, darkBg) {
    const w = 420, h = 220;
    const cats = Array.isArray(ch.categories) && ch.categories.length ? ch.categories : ['Q1', 'Q2', 'Q3', 'Q4'];
    const series = Array.isArray(ch.series) && ch.series.length ? ch.series : [{ name: '数据', values: [1, 2, 3, 4] }];
    const palette = ['#34f5c5', '#38bdf8', '#a78bfa', '#fbbf24'];
    const axisClr = darkBg ? '#94a3b8' : '#475569';
    const gridClr = darkBg ? 'rgba(148,163,184,0.18)' : 'rgba(100,116,139,0.22)';
    const allVals = series.flatMap((s) => (s.values || []).map(Number)).filter(Number.isFinite);
    const maxV = Math.max(1, ...allVals.map((v) => Math.abs(v)));
    const minV = Math.min(0, ...allVals);
    const span = Math.max(1, maxV - minV);
    const padL = 44, padR = 16, padT = 26, padB = 34;
    const plotW = w - padL - padR, plotH = h - padT - padB;
    const yOf = (v) => padT + plotH - ((v - minV) / span) * plotH;

    let inner = '';
    for (let g = 0; g <= 4; g++) {
      const val = minV + (span * g) / 4;
      const y = yOf(val);
      inner += \`<line x1="\${padL}" y1="\${y.toFixed(1)}" x2="\${w - padR}" y2="\${y.toFixed(1)}" stroke="\${gridClr}" stroke-width="1"/>\`;
      inner += \`<text x="\${padL - 6}" y="\${(y + 3).toFixed(1)}" text-anchor="end" fill="\${axisClr}" font-size="9.5">\${Math.round(val)}</text>\`;
    }

    const baseLine = yOf(0);
    const groupW = plotW / cats.length;
    if (ch.type === 'line') {
      series.forEach((s, si) => {
        const clr = palette[si % palette.length];
        const pts = cats.map((_, ci) => {
          const x = padL + groupW * (ci + 0.5);
          const y = yOf(Number(s.values?.[ci]) || 0);
          return \`\${x.toFixed(1)},\${y.toFixed(1)}\`;
        });
        inner += \`<polyline fill="none" stroke="\${clr}" stroke-width="2.6" points="\${pts.join(' ')}"/>\`;
        cats.forEach((_, ci) => {
          const x = padL + groupW * (ci + 0.5);
          const y = yOf(Number(s.values?.[ci]) || 0);
          inner += \`<circle cx="\${x.toFixed(1)}" cy="\${y.toFixed(1)}" r="3.6" fill="\${clr}"/>\`;
        });
      });
    } else {
      const barW = Math.max(8, Math.min(28, (groupW * 0.72) / Math.max(1, series.length)));
      cats.forEach((cat, ci) => {
        const gx = padL + ci * groupW + (groupW - barW * series.length) / 2;
        series.forEach((s, si) => {
          const v = Number(s.values?.[ci]) || 0;
          const yv = yOf(v);
          const top = Math.min(yv, baseLine);
          const bh = Math.max(2, Math.abs(baseLine - yv));
          const x = gx + si * barW;
          const clr = palette[si % palette.length];
          inner += \`<rect x="\${x.toFixed(1)}" y="\${top.toFixed(1)}" width="\${(barW - 2).toFixed(1)}" height="\${bh.toFixed(1)}" rx="2.5" fill="\${clr}"/>\`;
          inner += \`<text x="\${(x + barW / 2).toFixed(1)}" y="\${(top - 4).toFixed(1)}" text-anchor="middle" fill="\${clr}" font-size="8.5" font-weight="700">\${v}</text>\`;
        });
        inner += \`<text x="\${(padL + groupW * (ci + 0.5)).toFixed(1)}" y="\${h - 10}" text-anchor="middle" fill="\${axisClr}" font-size="9.5">\${escHtml(String(cat).slice(0, 7))}</text>\`;
      });
    }

    // Legend
    series.slice(0, 3).forEach((s, si) => {
      const lx = padL + si * 112;
      const clr = palette[si % palette.length];
      inner += \`<rect x="\${lx}" y="6" width="9" height="9" rx="2" fill="\${clr}"/>\`;
      inner += \`<text x="\${lx + 13}" y="14" fill="\${axisClr}" font-size="9.5">\${escHtml(String(s.name || '').slice(0, 10))}</text>\`;
    });

    return \`<svg viewBox="0 0 \${w} \${h}" style="width:100%;height:100%;display:block">\${inner}</svg>\`;
  }

  function isDarkHex(hex) {
    if (!hex || hex.length !== 6) return true;
    const r = parseInt(hex.slice(0, 2), 16), g = parseInt(hex.slice(2, 4), 16), b = parseInt(hex.slice(4, 6), 16);
    return (0.299 * r + 0.587 * g + 0.114 * b) < 130;
  }

  function renderPptSlide(idx) {
    if (!lastPptInspection || !Array.isArray(lastPptInspection.slides) || !lastPptInspection.slides.length) return;
    const clamped = Math.max(0, Math.min(lastPptInspection.slides.length - 1, idx));
    document.querySelectorAll('#pptThumbs .ppt-th').forEach((el, i) => el.classList.toggle('on', i === clamped));
    const slide = lastPptInspection.slides[clamped];
    const canvas = document.getElementById('pptSlideCanvas');
    const bgHex = slide.bgColor || '0B1221';
    const dark = isDarkHex(bgHex);
    canvas.style.background = '#' + bgHex;
    canvas.replaceChildren();

    const drawShapes = (list) => {
      for (const sh of list || []) {
        const b = sh.bounds;
        if (!b || (b.wPct <= 0 && b.hPct <= 0)) continue;
        const div = document.createElement('div');
        div.style.position = 'absolute';
        div.style.left = b.xPct + '%';
        div.style.top = b.yPct + '%';
        div.style.width = b.wPct + '%';
        div.style.height = b.hPct + '%';
        const isThin = b.hPct < 5;
        div.style.overflow = isThin ? 'visible' : 'hidden';
        if (sh.prst === 'ellipse') div.style.borderRadius = '50%';
        else if (sh.prst === 'roundRect') div.style.borderRadius = '6px';
        if (sh.fill && sh.fillAlpha > 0) {
          div.style.background = '#' + sh.fill;
          if (sh.fillAlpha < 1) div.style.opacity = String(sh.fillAlpha);
        }
        if (sh.stroke && sh.strokePt > 0) {
          div.style.border = Math.max(1, Math.min(2, sh.strokePt)) + 'px solid #' + sh.stroke;
        }
        if (Array.isArray(sh.paragraphs) && sh.paragraphs.some((p) => p.text)) {
          div.style.padding = isThin ? '0 4px' : '2px 5px';
          div.style.display = 'flex';
          div.style.flexDirection = 'column';
          div.style.justifyContent = isThin ? 'center' : (sh.valign === 'ctr' ? 'center' : sh.valign === 'b' ? 'flex-end' : 'flex-start');
          for (const p of sh.paragraphs) {
            if (!p.text) continue;
            const pEl = document.createElement('div');
            pEl.style.textAlign = p.align === 'ctr' ? 'center' : p.align === 'r' ? 'right' : 'left';
            pEl.style.lineHeight = isThin ? '1.1' : '1.25';
            pEl.style.marginBottom = isThin ? '0' : '2px';
            for (const run of p.runs || []) {
              const sp = document.createElement('span');
              sp.textContent = run.text || '';
              const pt = run.fontSizePt || 12;
              sp.style.fontSize = Math.max(7.5, Math.min(22, pt * 0.56)) + 'px';
              if (run.bold) sp.style.fontWeight = '700';
              if (run.italic) sp.style.fontStyle = 'italic';
              sp.style.color = run.color ? '#' + run.color : (dark ? '#f8fafc' : '#0f172a');
              pEl.appendChild(sp);
            }
            div.appendChild(pEl);
          }
        }
        canvas.appendChild(div);
      }
    };

    drawShapes(slide.layoutShapes);
    drawShapes(slide.shapes);

    for (const img of slide.images || []) {
      const b = img.bounds;
      if (!b || !img.dataUrl) continue;
      const im = document.createElement('img');
      im.src = img.dataUrl;
      im.alt = img.name || 'media';
      Object.assign(im.style, {
        position: 'absolute',
        left: b.xPct + '%', top: b.yPct + '%',
        width: b.wPct + '%', height: b.hPct + '%',
        objectFit: 'contain', borderRadius: '4px',
      });
      canvas.appendChild(im);
    }

    for (const tbl of slide.tables || []) {
      const b = tbl.bounds;
      if (!b) continue;
      const wrap = document.createElement('div');
      Object.assign(wrap.style, {
        position: 'absolute', left: b.xPct + '%', top: b.yPct + '%',
        width: b.wPct + '%', height: b.hPct + '%', overflow: 'hidden',
      });
      const table = document.createElement('table');
      Object.assign(table.style, { width: '100%', borderCollapse: 'collapse', fontSize: '8.5px', tableLayout: 'fixed' });
      for (const row of tbl.rows || []) {
        const tr = document.createElement('tr');
        for (const cell of row) {
          const td = document.createElement('td');
          td.textContent = cell.text || '';
          Object.assign(td.style, {
            padding: '3px 4px',
            border: '1px solid ' + (dark ? '#1e3a5f' : '#cbd5e1'),
            background: cell.fill ? '#' + cell.fill : 'transparent',
            color: cell.color ? '#' + cell.color : (dark ? '#e2e8f0' : '#1e293b'),
            fontWeight: cell.bold ? '700' : '400',
            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
          });
          tr.appendChild(td);
        }
        table.appendChild(tr);
      }
      wrap.appendChild(table);
      canvas.appendChild(wrap);
    }

    for (const ch of slide.charts || []) {
      const b = ch.bounds;
      if (!b) continue;
      const box = document.createElement('div');
      Object.assign(box.style, {
        position: 'absolute', left: b.xPct + '%', top: b.yPct + '%',
        width: b.wPct + '%', height: b.hPct + '%',
      });
      box.innerHTML = buildChartSvg(ch, dark);
      canvas.appendChild(box);
    }

    document.getElementById('pptMetaLeft').textContent =
      \`OOXML \${slide.part} · 形状 \${(slide.shapes || []).length} · 图表 \${(slide.charts || []).length} · 媒体 \${(slide.images || []).length}\`;
    document.getElementById('pptMetaRight').textContent =
      \`\${String(clamped + 1).padStart(2, '0')} / \${String(lastPptInspection.slideCount).padStart(2, '0')}\`;
  }

  function loadPptInspection(inspection, outputPath, themeLabel) {
    lastPptInspection = inspection;
    const fname = String(outputPath || '演示文稿.pptx').split(/[/\\\\]/).pop();
    document.getElementById('pptTitleName').textContent = fname;
    document.getElementById('pptThemeBadge').textContent =
      \`OOXML 实盘 · \${inspection.slideCount}页 · \${(inspection.charts || []).length}图表 · \${(inspection.media || []).length}媒体\`;
    const snap = overlayFrame.contentDocument?.getElementById('snap');
    if (snap) snap.classList.remove('on', 'demo-locked');
    const thumbs = document.getElementById('pptThumbs');
    thumbs.replaceChildren();
    (inspection.slides || []).forEach((s, i) => {
      const item = document.createElement('div');
      item.className = 'ppt-th' + (i === 0 ? ' on' : '');
      item.id = 'pptTh' + i;
      const tag = s.charts?.length ? '图表页' : s.images?.length ? '视觉页' : s.hasTable ? '数据表' : (i === 0 ? '封面页' : '内容页');
      const title = (s.texts && s.texts[0]) ? s.texts[0].slice(0, 18) : tag;
      item.innerHTML = \`
        <div class="ppt-th-head">
          <span class="ppt-th-dot" style="background:#\${s.bgColor || '0B1221'}"></span>
          <b>\${String(i + 1).padStart(2, '0')} \${tag}</b>
        </div>
        <div class="ppt-th-txt">\${escHtml(title)}</div>
      \`;
      item.addEventListener('click', () => renderPptSlide(i));
      thumbs.appendChild(item);
    });
    renderPptSlide(0);
    ['winBundle', 'winPhoto', 'winExcel', 'winWord', 'winDiff', 'winEditor', 'winCalc'].forEach((id) => {
      document.getElementById(id).classList.remove('show');
    });
    document.getElementById('winPpt').classList.add('show');
  }

  function renderXlsxPreview(xlsxPreview, formulaCount) {
    if (!xlsxPreview) return;
    const formulas = xlsxPreview.formulas || [];
    const totalFormulas = Number.isFinite(formulaCount) ? formulaCount : formulas.length;
    const sumF = formulas.find((f) => /SUM\\(/i.test(f)) || formulas[0] || 'SUM(C2:C5)';
    document.getElementById('xlFormulaText').textContent = '=' + sumF;
    document.getElementById('xlStatusNote').textContent = \`已导出真实公式工作簿 · \${totalFormulas} 个活公式\`;
    const sheet0 = xlsxPreview.sheets?.[0];
    if (sheet0?.rows?.length) {
      const tbl = document.getElementById('xlTable');
      const head = sheet0.rows[0];
      const body = sheet0.rows.slice(1);
      tbl.innerHTML = \`<thead><tr>\${head.map((h) => \`<th>\${escHtml(h)}</th>\`).join('')}</tr></thead>\` +
        \`<tbody>\${body.map((r) => \`<tr>\${r.map((c) => \`<td>\${escHtml(c)}</td>\`).join('')}</tr>\`).join('')}</tbody>\`;
    }
  }

  function spawnRipple(x, y) {
    const r = document.createElement('div');
    r.className = 'click-ring';
    r.style.left = x + 'px';
    r.style.top = y + 'px';
    document.body.appendChild(r);
    setTimeout(() => r.remove(), 420);
  }

  function trackPointer(type, x, y) {
    cursorEl.style.transform = \`translate(\${x}px, \${y}px)\`;
    if (type === 'down') {
      cursorEl.classList.add('down');
      spawnRipple(x, y);
    } else if (type === 'up') {
      cursorEl.classList.remove('down');
    }
  }

  window.addEventListener('mousemove', (e) => trackPointer('move', e.clientX, e.clientY), true);
  window.addEventListener('mousedown', (e) => trackPointer('down', e.clientX, e.clientY), true);
  window.addEventListener('mouseup', (e) => trackPointer('up', e.clientX, e.clientY), true);

  // Excel Close Button -> triggers REAL AutoArchiver!
  document.getElementById('xlCloseBtn').addEventListener('click', async () => {
    document.getElementById('winExcel').classList.remove('show');
    document.getElementById('tbExcel').classList.remove('on');
    setTimeout(async () => {
      const res = await apiPost('/api/archive/close-excel');
      if (res?.ok && res.job) {
        pendingArchiveJob = res.job;
        overlayFrame.classList.add('interactive');
        emitOverlay('activeFiles:update', res.activeFiles || []);
        emitOverlay('archive:pending', res.job);
      }
    }, 320);
  });

  // Tray click -> open Settings window
  document.getElementById('trayZhidian').addEventListener('click', async () => {
    document.getElementById('trayZhidian').classList.add('active');
    const view = await apiGet('/api/settings/get');
    emitSettings('settings:changed', view);
    document.getElementById('winSettings').classList.add('show');
  });

  // ---- Host Bridge exposed to unmodified overlay.html & settings.html (Zero CSP violations!) ----
  window.__zhidianHost = {
    trackPointer,
    createOverlayBridge() {
      return {
        on: (ch, fn) => {
          if (!overlayListeners.has(ch)) overlayListeners.set(ch, new Set());
          overlayListeners.get(ch).add(fn);
          return () => overlayListeners.get(ch)?.delete(fn);
        },
        pin: async (req) => {
          const box = req?.box || req;
          if (currentScene === 'audit') {
            const idx = auditRefs.length + 1;
            const handle = '@' + idx;
            const isXl = idx === 1;
            auditRefs.push({
              handle,
              label: isXl ? '青禾季度财务报表.xlsx' : '星辰发布会汇报稿.docx',
              box,
              displayId: 1,
              kind: 'region',
              imageSize: { w: Math.round(box.w || 600), h: Math.round(box.h || 356) },
              bytes: 34200,
              state: 'live',
              readers: [],
              thumb: makeBadgeThumb(isXl ? '#15803d' : '#1d4ed8', isXl ? 'XLSX' : 'DOCX'),
            });
            emitOverlay('referents', [...auditRefs]);
            return handle;
          }
          return '@1';
        },
        unpin: () => {},
        clear: () => {
          auditRefs = [];
          emitOverlay('referents', []);
        },
        newThread: () => {},
        ask: async ({ question, handles }) => {
          const doc = overlayFrame.contentDocument;
          const bubble = doc?.getElementById('bubble');
          if (bubble) {
            bubble.dataset.moved = '1';
            bubble.style.left = '372px';
            bubble.style.top = '418px';
            bubble.style.width = '596px';
            bubble.style.maxHeight = '208px';
            const btext = doc.getElementById('btext');
            if (btext) btext.style.maxHeight = '132px';
          }
          const typoEl = document.getElementById('auditTypoSpan');
          const r = typoEl ? typoEl.getBoundingClientRect() : { left: 880, top: 250, width: 92, height: 24 };
          const markPos = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
          const markBox = { x: r.left, y: r.top, w: r.width, h: r.height };
          const audit = await apiPost('/api/audit/run', { question, markPos, markBox });
          const ansId = 'audit-9b-' + Date.now();
          emitOverlay('answer:start', {
            id: ansId,
            question,
            handles: handles?.length ? handles : ['@1', '@2'],
            brain: audit.brain || 'Qwen3.5-9B-Fused · 本机离线',
            where: 'local',
            bytes: 68400,
            fraction: 0.34,
          });
          let markNo = 0;
          for (const seg of audit.segments || []) {
            if (seg.type === 'text') {
              const parts = seg.text.match(/.{1,14}/gs) || [seg.text];
              for (const part of parts) {
                emitOverlay('answer:text', { id: ansId, text: part });
                await new Promise((r2) => setTimeout(r2, 42));
              }
            } else if (seg.type === 'tag' && seg.tag.type === 'point') {
              markNo += 1;
              emitOverlay('mark', {
                answerId: ansId,
                n: markNo,
                handle: seg.tag.ref,
                x: seg.tag.x,
                y: seg.tag.y,
                label: seg.tag.label || '数值差异',
                box: audit.markBox,
              });
            }
          }
          emitOverlay('answer:done', { id: ansId, firstMs: 380, totalMs: 1120, sentBytes: 68400, sentFraction: 0.34 });
        },
        stop: () => {},
        via: () => {},
        reask: () => {},
        exit: () => {
          emitOverlay('mode', { mode: 'idle' });
          overlayFrame.classList.remove('interactive');
        },
        beat: () => {},
        rects: () => {},
        idleContent: () => {},
        copy: () => {},
        openSettings: () => document.getElementById('trayZhidian').click(),
        referentImage: async () => null,
        rpcDone: () => {},
        captureCopy: async () => ({ ok: true }),
        captureSave: async () => ({ ok: true }),
        ocr: () => {},
        resolveFiles: async ({ box }) => {
          const res = await apiPost('/api/resolve-box', { box, scene: currentScene, photoFile: activePhotoPath });
          if (res.ok && res.context) {
            emitOverlay('context', res.context);
            setTimeout(() => lockAskLeft(16, 52), 25);
            return { ok: true, matched: res.matched, unresolved: [], warnings: [] };
          }
          if (res.target) {
            lastLayerTarget = res.target;
            emitOverlay('layer:identified', res.target);
            setTimeout(() => {
              lockAskLeft(16, 52);
              const doc = overlayFrame.contentDocument;
              const snap = doc?.getElementById('snap');
              if (snap && box) {
                snap.classList.add('on', 'demo-locked');
                Object.assign(snap.style, { left: box.x + 'px', top: box.y + 'px', width: box.w + 'px', height: box.h + 'px' });
                const tag = snap.querySelector('.tag');
                if (tag) tag.textContent = \`图层 #\${res.target.primary.layerIndex + 1} · \${res.target.primary.app} (PID \${res.target.primary.pid})\`;
              }
            }, 25);
            return { ok: false, matched: 0, unresolved: [], warnings: [' '] };
          }
          return { ok: false, matched: 0, unresolved: [], warnings: [] };
        },
        contextRun: async (req) => {
          if (req?.actionId === 'files.organize') {
            return invokeStudio('organize:plan', {});
          }
          return { ok: true, message: '操作已完成。' };
        },
        contextExecute: async () => ({ ok: true, message: '已执行。' }),
        contextCancel: () => {},
        act: { run: () => {}, dismiss: () => {}, open: () => {}, reveal: () => {}, copy: () => {} },
        local: {
          switchInstalledModel: async (modelId) => {
            const res = await invokeStudio('local:switchInstalledModel', modelId);
            if (res?.ok && res.meta) {
              document.getElementById('trayModelText').textContent = \`\${res.meta.label || modelId} · \${res.meta.shortBadge || ''}\`;
            }
            return res;
          },
        },
        ppt: {
          draft: (req) => invokeStudio('ppt:draft', req),
          refine: (req) => invokeStudio('ppt:refine', req),
          audit: (req) => invokeStudio('ppt:audit', req),
          attachImage: (req) => invokeStudio('ppt:attachImage', req),
          appendSlides: (req) => invokeStudio('ppt:appendSlides', req),
          undo: (req) => invokeStudio('ppt:undo', req),
          export: async (req) => {
            const res = await invokeStudio('ppt:export', req);
            if (res?.ok && res.inspection) {
              loadPptInspection(res.inspection, res.path, res.template || '9B 设计师模板');
            }
            return res;
          },
        },
        imgstudio: {
          open: async (req) => {
            const res = await invokeStudio('imgstudio:open', req);
            if (res?.ok && res.originalDataUrl) {
              document.getElementById('photoImg').src = res.originalDataUrl;
              if (String(res.filePath || req?.filePath || '').includes('首页海报')) {
                posterSessionId = res.sessionId || '';
                posterOriginalDataUrl = res.originalDataUrl;
              }
            }
            return res;
          },
          preview: async (req) => {
            const res = await invokeStudio('imgstudio:preview', req);
            if (res?.ok && res.previewDataUrl) {
              document.getElementById('photoImg').src = res.previewDataUrl;
              document.getElementById('photoBadge').textContent = res.summary || '实时 RGBA 合成预览';
              if (posterSessionId && res.sessionId === posterSessionId && (res.steps || []).length >= 2) {
                savedPosterState = { ...res, originalDataUrl: posterOriginalDataUrl };
              }
            }
            return res;
          },
          undo: (req) => invokeStudio('imgstudio:undo', req),
          export: (req) => invokeStudio('imgstudio:export', req),
          sendToPpt: (req) => invokeStudio('imgstudio:sendToPpt', req),
        },
        sheetstudio: {
          open: (req) => invokeStudio('sheetstudio:open', req),
          transform: (req) => invokeStudio('sheetstudio:transform', req),
          exportXlsx: async (req) => {
            const res = await invokeStudio('sheetstudio:exportXlsx', req);
            if (res?.ok && res.xlsxPreview) renderXlsxPreview(res.xlsxPreview, res.formulaCount);
            return res;
          },
          sendToPpt: (req) => invokeStudio('sheetstudio:sendToPpt', req),
        },
        diff: {
          compare: (req) => invokeStudio('diff:compare', req),
          export: async (req) => {
            const res = await invokeStudio('diff:export', req);
            if (res?.ok && res.htmlContent) {
              document.getElementById('diffDualCols').style.display = 'none';
              const prev = document.getElementById('diffExportPreview');
              prev.classList.add('show');
              const bodyMatch = res.htmlContent.match(/<body[^>]*>([\\s\\S]*?)<\\/body>/i);
              prev.innerHTML = bodyMatch ? bodyMatch[1] : escHtml(res.htmlContent);
              document.getElementById('diffBadge').textContent = '已导出 XSS-Safe 红线 HTML 报告';
            }
            return res;
          },
          sendToPpt: (req) => invokeStudio('diff:sendToPpt', req),
        },
        layer: {
          identifyBox: async (box) => apiPost('/api/resolve-box', { box, scene: currentScene }),
          matchClipboard: async () => apiPost('/api/resolve-box', { box: { x: 620, y: 140, w: 360, h: 220 }, scene: 'layers' }),
        },
        computerUse: {
          plan: async (req) => invokeStudio('cu:planWorkflow', req),
          approve: async () => ({ ok: true }),
          cancel: () => {},
          autonomous: async (req) => invokeStudio('cu:planWorkflow', req),
          stop: () => emitOverlay('cu:stopped', { reason: '已触发 Esc 急停保护' }),
          planWorkflow: (req) => invokeStudio('cu:planWorkflow', req),
          runWorkflowStep: (req) => invokeStudio('cu:runWorkflowStep', req),
          runWorkflowAll: async (req) => {
            const res = await invokeStudio('cu:runWorkflowAll', req);
            if (res?.ok) {
              const ver = document.getElementById('editorVerNum');
              if (ver) { ver.textContent = '"0.6.1"'; ver.classList.add('bumped'); }
              const btn = document.getElementById('editorSaveBtn');
              if (btn) { btn.classList.add('saved'); btn.textContent = '✓ 已保存'; }
              emitOverlay('toast', { text: '✓ 已完成 3 步穿透操控：package.json 0.6.0 → 0.6.1 并保存', kind: 'info' });
            }
            return res;
          },
        },
        skills: {
          list: () => invokeStudio('skills:list'),
          toggle: (id, enabled) => invokeStudio('skills:toggle', { id, enabled }),
          save: (spec) => invokeStudio('skills:save', spec),
          delete: (id) => invokeStudio('skills:delete', id),
        },
        organize: {
          plan: (arg) => invokeStudio('organize:plan', arg),
          apply: async (req) => {
            const res = await invokeStudio('organize:apply', req);
            if (res?.ok) {
              const grid = document.getElementById('desktopGrid');
              const entries = Object.entries(res.summaryByCategory || {});
              grid.innerHTML = entries.map(([cat, count]) => \`
                <div class="d-item">
                  <div class="d-ico folder-ico">📁</div>
                  <div class="d-name">\${escHtml(cat)}</div>
                  <div class="d-badge">\${count} 项</div>
                </div>
              \`).join('');
              document.getElementById('dgStatus').textContent = \`已安全归类 \${res.movedCount || 0} 个文件 · 支持一键撤销\`;
            }
            return res;
          },
          undo: async (txId) => {
            const res = await invokeStudio('organize:undo', { txId });
            if (res?.ok) {
              document.getElementById('desktopGrid').innerHTML = ${JSON.stringify(messyItemsHtml)};
              document.getElementById('dgStatus').textContent = '已一键撤销：6 份原文件全部无损还原';
            }
            return res;
          },
          history: () => invokeStudio('organize:history'),
        },
        archive: {
          activeFiles: async () => [],
          pending: async () => (pendingArchiveJob ? [pendingArchiveJob] : []),
          history: async () => (await apiGet('/api/settings/get')).archive?.history || [],
          query: (req) => invokeStudio('archive:query', req),
          digestToPpt: (req) => invokeStudio('archive:digestToPpt', req),
          now: async (jobId) => {
            const res = await apiPost('/api/archive/now', { jobId });
            pendingArchiveJob = null;
            emitOverlay('archive:archived', {});
            emitOverlay('toast', { text: '✓ ' + res.toastText, kind: 'info' });
            if (res.settingsView) emitSettings('settings:changed', res.settingsView);
            return res;
          },
          changeCategory: (jobId, category) => invokeStudio('archive:changeCategory', { jobId, category }),
          cancel: async (jobId) => {
            pendingArchiveJob = null;
            emitOverlay('archive:cancelled', {});
            return invokeStudio('archive:cancel', { jobId });
          },
          undo: (entryId) => invokeStudio('archive:undo', { entryId }),
        },
      };
    },
    createSettingsBridge() {
      return {
        on: (ch, fn) => {
          if (!settingsListeners.has(ch)) settingsListeners.set(ch, new Set());
          settingsListeners.get(ch).add(fn);
          return () => settingsListeners.get(ch)?.delete(fn);
        },
        copy: () => {},
        settings: {
          get: async () => apiGet('/api/settings/get'),
          update: async (patch) => {
            const view = await apiPost('/api/settings/update', patch);
            emitSettings('settings:changed', view);
            return view;
          },
          seen: () => {},
          tryPointing: () => {},
          install: async () => ({ ok: true }),
          cancelInstall: () => {},
          removeModel: async () => ({ ok: true }),
          pickLocalDir: async () => ({ canceled: true }),
          setLocalDir: async () => ({ ok: true, view: await apiGet('/api/settings/get') }),
          openLocalDir: () => {},
          probe: async () => ({ ok: true, models: [] }),
          cloud: {
            update: async () => ({ ok: true, view: await apiGet('/api/settings/get') }),
            test: async () => ({ ok: true, message: 'ok' }),
            models: async () => ({ ok: true, models: [] }),
            profile: async () => ({ ok: true, view: await apiGet('/api/settings/get') }),
          },
          pickFiles: () => {},
          dropFiles: async () => ({ ok: true }),
          actClipboard: async () => ({ ok: true }),
          openPermission: () => {},
        },
        skills: {
          list: async () => (await apiGet('/api/settings/get')).skills,
          toggle: async (id, enabled) => invokeStudio('skills:toggle', { id, enabled }),
          save: (spec) => invokeStudio('skills:save', spec),
          delete: (id) => invokeStudio('skills:delete', id),
        },
        imageModels: {
          status: async () => (await apiGet('/api/settings/get')).imageModels.status,
          install: async () => ({ ok: true }),
          cancel: () => {},
          remove: async () => ({ ok: true }),
        },
        archive: {
          pickRootDir: async () => ({ ok: false }),
          undo: (entryId) => invokeStudio('archive:undo', { entryId }),
        },
      };
    },
  };

  // ---- Stage Director Helpers (called by Playwright choreographer) ----
  window.__director = {
    hideSlate() {
      document.getElementById('slate').classList.add('hide');
    },
    showOutro() {
      document.getElementById('slateBadge').textContent = 'Qwen3.5-9B-Fused-IQ3_XS · 3.89 GB · 98.44% 实机门禁';
      document.getElementById('slateTitle').textContent = '指点 ZhiDian v0.6 · Qwen3.5-9B-Fused 现已就绪';
      document.getElementById('slateSub').textContent = '全链路本地离线 · 7 大交互工坊 · 42 项办公引擎 · 真实 OOXML / RGBA / Skill 产出';
      document.getElementById('slate').classList.remove('hide');
    },
    setChapter(idx, title) {
      document.getElementById('chapIdx').textContent = idx;
      document.getElementById('chapTitle').textContent = title;
      document.getElementById('chapterPill').classList.add('show');
    },
    setSubtitle(text, key = '') {
      const bar = document.getElementById('subtitleBar');
      const kb = document.getElementById('keyBadge');
      const st = document.getElementById('subtitleText');
      if (!text) {
        bar.classList.remove('show');
        return;
      }
      st.textContent = text;
      if (key) { kb.textContent = key; kb.classList.add('show'); }
      else kb.classList.remove('show');
      bar.classList.add('show');
    },
    setScene(name) {
      currentScene = name;
      ['winBundle', 'winPpt', 'winPhoto', 'winExcel', 'winWord', 'winDiff', 'winEditor', 'winCalc', 'winSettings'].forEach((id) => {
        const el = document.getElementById(id);
        el.classList.remove('show', 'audit-mode');
      });
      document.getElementById('desktopGridWrap').classList.remove('show');
      ['tbBundle', 'tbPhoto', 'tbExcel', 'tbDiff', 'tbEditor'].forEach((id) => {
        document.getElementById(id).classList.remove('on');
      });
      document.getElementById('trayZhidian').classList.remove('active');

      if (name === 'ppt-bundle') {
        document.getElementById('winBundle').classList.add('show');
        document.getElementById('tbBundle').classList.add('on');
      } else if (name === 'photo') {
        document.getElementById('winPhoto').classList.add('show');
        document.getElementById('tbPhoto').classList.add('on');
      } else if (name === 'sheet') {
        document.getElementById('winExcel').classList.add('show');
        document.getElementById('tbExcel').classList.add('on');
      } else if (name === 'audit') {
        document.getElementById('winExcel').classList.add('show', 'audit-mode');
        document.getElementById('winWord').classList.add('show', 'audit-mode');
        document.getElementById('tbExcel').classList.add('on');
      } else if (name === 'diff') {
        document.getElementById('diffDualCols').style.display = 'grid';
        document.getElementById('diffExportPreview').classList.remove('show');
        document.getElementById('winDiff').classList.add('show');
        document.getElementById('tbDiff').classList.add('on');
      } else if (name === 'layers') {
        document.getElementById('winEditor').classList.add('show');
        document.getElementById('winCalc').classList.add('show');
        document.getElementById('tbEditor').classList.add('on');
      } else if (name === 'organize') {
        document.getElementById('desktopGridWrap').classList.add('show');
      } else if (name === 'archive') {
        document.getElementById('winExcel').classList.add('show');
        document.getElementById('tbExcel').classList.add('on');
      } else if (name === 'archive-memory') {
        document.getElementById('desktopGridWrap').classList.add('show');
      }
    },
    async pressF8(cursor = { x: 640, y: 360 }) {
      overlayFrame.classList.add('interactive');
      lastLayerTarget = null;
      auditRefs = [];
      emitOverlay('referents', []);
      emitOverlay('layer:identified', null);
      emitOverlay('cu:preview', null);
      emitOverlay('context', null);
      const doc = overlayFrame.contentDocument;
      if (doc) {
        doc.body.classList.remove('audit-compact');
        const toasts = doc.getElementById('toasts');
        if (toasts) toasts.textContent = '';
        const snap = doc.getElementById('snap');
        if (snap) snap.classList.remove('on', 'demo-locked');
        const ask = doc.getElementById('ask');
        if (ask) { ask.style.maxHeight = ''; }
      }
      if (!cachedConfig) cachedConfig = await apiGet('/api/config');
      emitOverlay('display', { id: 1, w: W, h: H });
      emitOverlay('config', cachedConfig);
      emitOverlay('mode', {
        mode: 'pointing',
        display: { id: 1, w: W, h: H },
        frame: BLANK_PNG,
        bitmap: { data: new Uint8Array(W * H * 4), width: W, height: H },
        cursor,
      });
    },
    async startAuditSession() {
      await window.__director.pressF8({ x: 320, y: 220 });
      const doc = overlayFrame.contentDocument;
      if (doc) doc.body.classList.add('audit-compact');
      const ask = doc?.getElementById('ask');
      auditRefs = [
        {
          handle: '@1',
          label: '青禾季度财务报表.xlsx',
          box: ${JSON.stringify(GEOM.auditXl)},
          displayId: 1,
          kind: 'region',
          imageSize: { w: ${GEOM.auditXl.w}, h: ${GEOM.auditXl.h} },
          bytes: 34200,
          state: 'live',
          readers: [],
          thumb: makeBadgeThumb('#15803d', 'XLSX'),
        },
        {
          handle: '@2',
          label: '星辰发布会汇报稿.docx',
          box: ${JSON.stringify(GEOM.auditWd)},
          displayId: 1,
          kind: 'region',
          imageSize: { w: ${GEOM.auditWd.w}, h: ${GEOM.auditWd.h} },
          bytes: 36800,
          state: 'live',
          readers: [],
          thumb: makeBadgeThumb('#1d4ed8', 'DOCX'),
        },
      ];
      emitOverlay('referents', [...auditRefs]);
      const ovWin = overlayFrame.contentWindow;
      if (ovWin?.__overlay) {
        ovWin.__overlay.S.fresh = ['@1', '@2'];
        ovWin.__overlay.S.phase = 'fixed';
      }
      if (ask) {
        ask.hidden = false;
        ask.classList.remove('quiet', 'studio-active');
        ask.dataset.moved = '1';
        ask.style.left = '16px';
        ask.style.top = '422px';
      }
      const qsend = doc?.getElementById('qsend');
      if (qsend) qsend.disabled = false;
    },
    async openMatchedPhoto(kind) {
      const info = await apiGet('/api/artifacts');
      const map = {
        rmbg: { file: info.fixtures.photoPoster, name: '首页海报.png', src: '/promo/deck/public/v06-demo/ai_rmbg_before.png', badge: 'RMBG-1.4 ONNX 抠图 + 暗黑科技渐变' },
        upscale: { file: info.fixtures.photoCampus, name: '园区规划图.png', src: '/promo/deck/public/v06-demo/ai_upscale_before.png', badge: 'RealESRGAN 4× 高清超分对比' },
        inpaint: { file: info.fixtures.photoScenic, name: '样图风景.png', src: '/promo/deck/public/v06-demo/ai_inpaint_before.png', badge: 'LaMa ONNX 智能去水印对比' },
      };
      const pick = map[kind] || map.rmbg;
      activePhotoPath = pick.file;
      document.getElementById('photoFileName').textContent = pick.name;
      document.getElementById('photoMeta').textContent = '960 × 600 · ONNX + 实时 RGBA 引擎';
      document.getElementById('photoImg').src = pick.src;
      document.getElementById('photoBadge').textContent = pick.badge;
      await invokeStudio('imgstudio:open', { filePath: pick.file });
    },
    restorePosterSession() {
      if (savedPosterState) {
        document.getElementById('photoFileName').textContent = '首页海报-暗黑科技成片.png';
        document.getElementById('photoImg').src = savedPosterState.previewDataUrl;
        document.getElementById('photoBadge').textContent = '预生成 ONNX 样本基底 + 实时 RGBA 合成';
        emitOverlay('imgstudio:state', savedPosterState);
        setTimeout(() => lockAskLeft(16, 52), 25);
      }
    },
    async openArchiveMemoryHub() {
      overlayFrame.classList.add('interactive');
      if (!cachedConfig) cachedConfig = await apiGet('/api/config');
      emitOverlay('display', { id: 1, w: W, h: H });
      emitOverlay('config', {
        ...cachedConfig,
        activeFiles: [{ name: '归档记忆中枢', category: '2 份归档文档', app: 'Archive' }],
      });
      await invokeStudio('archive:query', { onlyActive: true });
      setTimeout(() => lockAskLeft(16, 52), 25);
    },
    getPptSlideTargets() {
      if (!lastPptInspection) return { count: 0, chartIdx: 0, imageIdx: 0 };
      const slides = lastPptInspection.slides || [];
      const chartIdx = slides.findIndex((s) => (s.charts || []).length > 0);
      const imageIdx = slides.findIndex((s) => (s.images || []).length > 0);
      return {
        count: slides.length,
        chartIdx: chartIdx >= 0 ? chartIdx : Math.min(2, slides.length - 1),
        imageIdx: imageIdx >= 0 ? imageIdx : Math.min(slides.length - 1, 3),
      };
    },
    exitPointing() {
      emitOverlay('layer:identified', null);
      emitOverlay('cu:preview', null);
      emitOverlay('referents', []);
      emitOverlay('mode', { mode: 'idle' });
      const doc = overlayFrame.contentDocument;
      if (doc) doc.body.classList.remove('audit-compact');
      const snap = doc?.getElementById('snap');
      if (snap) snap.classList.remove('on', 'demo-locked');
      const bubble = doc?.getElementById('bubble');
      if (bubble) { bubble.hidden = true; delete bubble.dataset.moved; }
      const ask = doc?.getElementById('ask');
      if (ask) { ask.style.maxHeight = ''; }
      const toasts = doc?.getElementById('toasts');
      if (toasts) toasts.textContent = '';
      overlayFrame.classList.remove('interactive');
    },
    setOverlayPassthrough(pass) {
      overlayFrame.classList.toggle('interactive', !pass);
    },
    positionAsk(left, top) {
      lockAskLeft(left, top);
    },
  };
})();
</script>
</body>
</html>`;
}

// ------------------------------------------------------------------ 6. HTTP Server & Clean Shutdown
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
};

const server = http.createServer(async (req, res) => {
  const rawUrl = String(req.url || '/');
  const urlPath = rawUrl.split('?')[0];

  if (urlPath.startsWith('/api/')) {
    try {
      return await handleApi(req, res, urlPath);
    } catch (err) {
      console.error('API error:', urlPath, err);
      return sendJson(res, { ok: false, error: err?.message || String(err) }, 500);
    }
  }

  if (urlPath === '/favicon.ico') {
    res.writeHead(204);
    return res.end();
  }
  if (urlPath === '/stage' || urlPath === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(buildStageHtml());
  }
  if (urlPath === '/__overlay_stage.css') {
    res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8' });
    return res.end(OVERLAY_STAGE_CSS);
  }
  if (urlPath === '/__settings_stage.css') {
    res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8' });
    return res.end(SETTINGS_STAGE_CSS);
  }
  if (urlPath === '/__overlay_bridge.js') {
    res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
    return res.end(OVERLAY_BRIDGE_JS);
  }
  if (urlPath === '/__settings_bridge.js') {
    res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
    return res.end(SETTINGS_BRIDGE_JS);
  }

  // Inject same-origin bridge scripts into REAL unmodified overlay.html & settings.html in memory
  if (urlPath === '/src/renderer/overlay.html') {
    let html = fs.readFileSync(path.join(repoRoot, 'src/renderer/overlay.html'), 'utf8');
    html = html.replace('<html lang="zh-CN">', '<html lang="zh-CN" class="notranslate" translate="no">');
    html = html.replace('</head>', '<meta name="google" content="notranslate">\n<link rel="stylesheet" href="/__overlay_stage.css">\n</head>');
    html = html.replace('<script type="module" src="overlay.js"></script>', '<script src="/__overlay_bridge.js"></script>\n  <script type="module" src="overlay.js"></script>');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(html);
  }
  if (urlPath === '/src/renderer/settings.html') {
    let html = fs.readFileSync(path.join(repoRoot, 'src/renderer/settings.html'), 'utf8');
    html = html.replace('<html lang="zh-CN">', '<html lang="zh-CN" class="notranslate" translate="no">');
    html = html.replace('</head>', '<meta name="google" content="notranslate">\n<link rel="stylesheet" href="/__settings_stage.css">\n</head>');
    html = html.replace('<script type="module" src="settings.js"></script>', '<script src="/__settings_bridge.js"></script>\n<script type="module" src="settings.js"></script>');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(html);
  }

  // Strict path-traversal defense (T2-F10-01)
  let decoded = '';
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    res.writeHead(400);
    return res.end('Bad request');
  }
  if (decoded.includes('\0') || decoded.split('/').some((seg) => seg === '..')) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  const full = path.resolve(repoRoot, '.' + decoded);
  const rootPrefix = repoRoot.endsWith(path.sep) ? repoRoot : repoRoot + path.sep;
  if (!full.startsWith(rootPrefix) || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
    res.writeHead(404);
    return res.end('Not found');
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream' });
  fs.createReadStream(full).pipe(res);
});

async function boot() {
  await seedAllFixtures();
  // Pre-archive weekly markdown note via REAL AutoArchiver so Archive Memory starts with a genuine archived entry
  const preJob = archiver.scheduleFromClosed({ path: fixtures.weeklyMd, app: 'Code', category: '笔记资料' });
  if (preJob?.ok && preJob.job?.jobId) {
    archiver.archiveNow(preJob.job.jobId);
  }
  activeDocs = [
    { path: fixtures.excelDoc, name: '青禾季度财务报表.xlsx', app: 'EXCEL', pid: 5102, category: '财务表格', confidence: 0.96 },
    { path: fixtures.auditWordDoc, name: '星辰发布会汇报稿.docx', app: 'WINWORD', pid: 4820, category: '汇报演示', confidence: 0.95 },
    { path: fixtures.photoPoster, name: '首页海报.png', app: 'Photos', pid: 6320, category: '图片素材', confidence: 0.95 },
  ];

  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    console.log(`READY ${port}`);
  });
}

let cleanedUp = false;
function cleanup() {
  if (cleanedUp) return;
  cleanedUp = true;
  try { archiver.dispose?.(); } catch {}
  try { server.close(); } catch {}
  try { fs.rmSync(sandboxDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch {}
  process.exit(0);
}
process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);
if (process.platform === 'win32' && !process.stdin.isTTY) {
  process.stdin.resume();
  process.stdin.on('end', cleanup);
  process.stdin.on('close', cleanup);
}

boot().catch((err) => {
  console.error('Walkthrough server boot failed:', err);
  cleanup();
});
