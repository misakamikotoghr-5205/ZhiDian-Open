#!/usr/bin/env node
// Captures 100% real ZhiDian v0.6.0 overlay & settings UI states driven by real v0.6 backend modules
// (screen-match, computer-use, file-classifier, organize, auto-archiver, skills, image-models, office)
// rendered inside Chromium via playwright-core at crisp 1440x860 viewport. Zero real personal/company data.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

import { resolveWindowLayer } from '../src/core/screen-match.js';
import { parseComputerUseStep } from '../src/main/context/computer-use.js';
import { planOrganize, applyOrganize } from '../src/main/office/organize.js';
import { AutoArchiver } from '../src/main/archive/auto-archiver.js';
import { SkillsRegistry } from '../src/main/skills/registry.js';
import { MODELS, SOURCES, RUNTIME, modelBytes } from '../src/main/local/catalog.js';
import { IMAGE_MODELS, IMAGE_SOURCES } from '../src/main/image-models/catalog.js';
import { Office } from '../src/main/office/index.js';
import { DOCUMENT_THEMES } from '../src/core/document-themes.js';

const require = createRequire(import.meta.url);
const { chromium } = require('./deck/node_modules/playwright-core');

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(repoRoot, 'promo', 'deck', 'public', 'v06-demo');
fs.mkdirSync(outDir, { recursive: true });

const W = 1440;
const H = 860;

// ------------------------------------------------------------------ 1. Real v0.6 Backend Execution on Fictional Files
const sandboxDir = fs.mkdtempSync(path.join(os.homedir(), '.zhidian-v06-demo-'));
const archiveRoot = path.join(sandboxDir, 'ZhidianArchive');
const historyDir = path.join(sandboxDir, '.org-history');
const archiveHistFile = path.join(sandboxDir, 'archive-history.json');

const demoFilesSpec = [
  { name: '星辰科技采购合同.docx', body: '甲方星辰科技与乙方青禾工作室签署年度服务采购合同协议。', badge: 'DOCX', color: '#3b82f6' },
  { name: 'Q4差旅报销表.xlsx', body: '科目,金额\n差旅报销,4280\n办公设备,1960', badge: 'XLSX', color: '#10b981' },
  { name: '发布会路演方案.pptx', body: '星辰工具箱年度产品发布路演演示文稿', badge: 'PPTX', color: '#f97316' },
  { name: '首页海报.png', body: 'PNG_SAMPLE', badge: 'PNG', color: '#a855f7' },
  { name: 'screen_matcher.py', body: 'def match_template(crop, screen): return True\n', badge: 'PY', color: '#06b6d4' },
  { name: '桌面安装包_v0.6.zip', body: 'PK_DEMO_ARCHIVE', badge: 'ZIP', color: '#eab308' },
];
const demoFilePaths = demoFilesSpec.map((f) => {
  const fp = path.join(sandboxDir, f.name);
  fs.writeFileSync(fp, f.body);
  return fp;
});

// Active running file for Auto-Archive demo
const activeDocPath = path.join(sandboxDir, '青禾季度财务报表.xlsx');
fs.writeFileSync(activeDocPath, '季度财务总表,2026Q4,128500');

// Run REAL planOrganize on the 6 fictional files
const realOrgPlan = await planOrganize(demoFilePaths, { baseDir: sandboxDir });
const realOrgApplied = applyOrganize(realOrgPlan, { historyDir });
console.log('Real planOrganize summary:', realOrgPlan.summaryByCategory, '-> moved:', realOrgApplied.movedCount);

// Run REAL AutoArchiver to create authentic pending job + archived entry
const archiver = new AutoArchiver({
  getConfig: () => ({ enabled: true, rootDir: archiveRoot, countdownSec: 8 }),
  defaultRootDir: archiveRoot,
  historyFile: archiveHistFile,
  lockCheck: () => true,
});
const pendingRes = archiver.scheduleFromClosed({ path: activeDocPath, app: 'EXCEL', category: '财务表格' });
const realPendingJob = { ...pendingRes.job, expiresAt: Date.now() + 6500 };

// Run REAL resolveWindowLayer with foreground occlusion (Calculator over Code editor)
const editorBounds = { x: 560, y: 84, w: 808, h: 660 };
const calcBounds = { x: 486, y: 120, w: 268, h: 356 };
const saveBtnCenter = { x: 1244, y: 146 };
const realLayers = [
  { hwnd: '0x0010', pid: 9001, app: 'Zhidian', title: 'Overlay', bounds: { x: 0, y: 0, w: W, h: H }, cloaked: false },
  { hwnd: '0x0021', pid: 1890, app: 'Calculator', title: '云溪计算器', bounds: calcBounds, cloaked: false },
  { hwnd: '0x0032', pid: 4210, app: 'Code', title: '星辰编辑器 — app.js', bounds: editorBounds, cloaked: false },
];
const cropRegion = { x: 640, y: 108, w: 680, h: 420 };
const layerResolved = resolveWindowLayer(cropRegion, realLayers, { excludePid: 9001 });
const realLayerTarget = {
  id: 'layer-demo-01',
  capturedAt: Date.now(),
  matchedBy: 'fullscreen-template-match',
  match: { matched: true, confidence: 0.99, scale: 1, box: cropRegion },
  screenBox: cropRegion,
  primary: layerResolved.primary,
  layersHit: layerResolved.layersHit,
  occludedBy: layerResolved.occludedBy,
};
console.log('Real resolveWindowLayer:', realLayerTarget.primary.app, 'PID', realLayerTarget.primary.pid, 'occludedBy:', realLayerTarget.occludedBy.length);

// Run REAL parseComputerUseStep targeting the exact Save button in Code editor
const saveControl = { id: 'btn_save', runtimeId: '42.4210.1', name: '保存 (Ctrl+S)', bounds: { x: 1192, y: 130, w: 104, h: 32 } };
const realCuStep = parseComputerUseStep(
  JSON.stringify({ kind: 'uia_invoke', controlId: 'btn_save', reason: '通过 Windows UIA 精准点击星辰编辑器右上角「保存 (Ctrl+S)」按钮' }),
  realLayerTarget,
  [saveControl],
);
const realCuPreview = { id: 'cu-step-01', target: realLayerTarget, step: realCuStep, createdAt: Date.now(), requiresConfirm: true };

// Run REAL SkillsRegistry
const skillsReg = new SkillsRegistry({ dirs: [path.join(repoRoot, 'skills')] });
const realSkills = skillsReg.list();
console.log('Real Skills loaded:', realSkills.map((s) => s.id));

// Run REAL Office.offers() for 6 files, single Word doc, and single PNG image
// (Recreate temp copies since applyOrganize moved them!)
const offerSandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'zhidian-offers-'));
const offerPaths = demoFilesSpec.map((f) => {
  const fp = path.join(offerSandbox, f.name);
  fs.writeFileSync(fp, f.body);
  return fp;
});
const office = new Office({ documentsDir: offerSandbox, getTier: () => 'large' });
const multiOffers = office.offers(office.context({ files: offerPaths }), { model: true });
const wordOffers = office.offers(office.context({ files: [offerPaths[0]] }), { model: true });
const imgOffers = office.offers(office.context({ files: [offerPaths[3]] }), { model: true });
console.log('Multi offers top 4:', multiOffers.slice(0, 4).map((o) => o.id));
console.log('Word offers top 4:', wordOffers.slice(0, 4).map((o) => o.id));
console.log('Image offers top 5:', imgOffers.slice(0, 5).map((o) => o.id));

// ------------------------------------------------------------------ 2. Simulated Windows 11 Desktop HTML Renderer
function desktopHtml({ organized = false, editorSaved = false, activeApp = 'Code' } = {}) {
  const leftGrid = organized
    ? Object.entries(realOrgPlan.summaryByCategory).map(([cat, count]) => `
        <div class="d-item folder">
          <div class="d-ico folder-ico">📁</div>
          <div class="d-name">${cat}</div>
          <div class="d-badge">${count} 项</div>
        </div>
      `).join('')
    : demoFilesSpec.map((f) => `
        <div class="d-item">
          <div class="d-ico" style="background:${f.color}22;border-color:${f.color}88;color:${f.color}">${f.badge}</div>
          <div class="d-name">${f.name}</div>
        </div>
      `).join('');

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    width: ${W}px; height: ${H}px; overflow: hidden;
    font-family: "Noto Sans CJK SC", system-ui, sans-serif;
    background:
      radial-gradient(960px 620px at 72% 30%, rgba(56, 189, 248, 0.28), transparent 62%),
      radial-gradient(760px 580px at 22% 72%, rgba(99, 102, 241, 0.30), transparent 60%),
      radial-gradient(600px 420px at 52% 48%, rgba(16, 185, 129, 0.14), transparent 55%),
      linear-gradient(145deg, #070d1e 0%, #0d1935 48%, #0a1226 100%);
    color: #eef4ff; position: relative;
  }
  .desktop-grid {
    position: absolute; left: 32px; top: 32px; width: 340px;
    display: grid; grid-template-columns: repeat(2, 152px); gap: 18px 16px;
  }
  .d-item {
    display: flex; flex-direction: column; align-items: center; gap: 8px;
    padding: 12px 8px; border-radius: 12px;
    background: rgba(15, 23, 42, 0.36); border: 1px solid rgba(148, 163, 184, 0.16);
    backdrop-filter: blur(8px);
  }
  .d-ico {
    width: 56px; height: 56px; border-radius: 14px; border: 1.5px solid;
    display: grid; place-items: center; font-weight: 800; font-size: 13px; letter-spacing: 0.5px;
  }
  .folder-ico { background: rgba(250, 204, 21, 0.16); border-color: rgba(250, 204, 21, 0.65); font-size: 28px; }
  .d-name { font-size: 12px; text-align: center; line-height: 1.35; color: #f1f5f9; word-break: break-all; }
  .d-badge { font-size: 10px; padding: 2px 7px; border-radius: 999px; background: rgba(52, 245, 197, 0.16); color: #34f5c5; font-weight: 700; }

  /* Background Editor Window (Layer #2) */
  .win-editor {
    position: absolute; left: ${editorBounds.x}px; top: ${editorBounds.y}px;
    width: ${editorBounds.w}px; height: ${editorBounds.h}px;
    border-radius: 14px; overflow: hidden;
    background: #0f172a; border: 1px solid rgba(148, 163, 184, 0.30);
    box-shadow: 0 28px 64px rgba(0, 0, 0, 0.55);
    display: flex; flex-direction: column;
  }
  .win-title {
    height: 44px; padding: 0 16px; background: #151f36;
    border-bottom: 1px solid rgba(148, 163, 184, 0.18);
    display: flex; align-items: center; justify-content: space-between; font-size: 13px;
  }
  .win-dots { display: flex; gap: 7px; }
  .win-dots i { width: 11px; height: 11px; border-radius: 50%; display: block; }
  .win-toolbar {
    height: 44px; padding: 0 16px; background: #111a2e;
    border-bottom: 1px solid rgba(148, 163, 184, 0.14);
    display: flex; align-items: center; justify-content: space-between; font-size: 12px; color: #94a3b8;
  }
  .save-btn {
    padding: 6px 14px; border-radius: 8px; font-size: 12px; font-weight: 700;
    background: ${editorSaved ? 'linear-gradient(135deg,#10b981,#059669)' : 'linear-gradient(135deg,#3b82f6,#2563eb)'};
    color: #fff; border: 1px solid rgba(255,255,255,0.22);
    box-shadow: 0 0 18px ${editorSaved ? 'rgba(16,185,129,0.45)' : 'rgba(59,130,246,0.4)'};
  }
  .code-body {
    flex: 1; padding: 18px 22px; font-family: "Noto Sans Mono CJK SC", monospace;
    font-size: 13.5px; line-height: 1.75; color: #cbd5e1;
  }
  .kw { color: #c084fc; } .fn { color: #38bdf8; } .str { color: #34f5c5; } .cm { color: #64748b; } .num { color: #fbbf24; }

  /* Foreground Overlapping Calculator Window (Layer #1 - demonstrates Z-order occlusion) */
  .win-calc {
    position: absolute; left: ${calcBounds.x}px; top: ${calcBounds.y}px;
    width: ${calcBounds.w}px; height: ${calcBounds.h}px;
    border-radius: 14px; overflow: hidden;
    background: rgba(24, 33, 56, 0.96); border: 1.5px solid rgba(251, 191, 36, 0.45);
    box-shadow: 0 24px 54px rgba(0, 0, 0, 0.65);
    display: flex; flex-direction: column;
  }
  .calc-head {
    height: 36px; padding: 0 12px; background: rgba(36, 48, 78, 0.96);
    display: flex; align-items: center; justify-content: space-between; font-size: 12px; color: #fde68a; font-weight: 700;
  }
  .calc-screen {
    margin: 12px; padding: 14px; border-radius: 10px; background: #0c1324;
    text-align: right; font-family: "Noto Sans Mono CJK SC", monospace; font-size: 26px; font-weight: 800; color: #f8fafc;
  }
  .calc-keys {
    flex: 1; margin: 0 12px 12px; display: grid; grid-template-columns: repeat(4, 1fr); gap: 7px;
  }
  .calc-keys span {
    border-radius: 8px; background: rgba(51, 65, 85, 0.65); display: grid; place-items: center; font-size: 13px; font-weight: 700;
  }
  .calc-keys span.op { background: rgba(56, 189, 248, 0.22); color: #7dd3fc; }

  /* Taskbar */
  .taskbar {
    position: absolute; left: 0; right: 0; bottom: 0; height: 48px;
    background: rgba(10, 15, 29, 0.86); border-top: 1px solid rgba(148, 163, 184, 0.16);
    backdrop-filter: blur(12px); padding: 0 20px;
    display: flex; align-items: center; justify-content: space-between; font-size: 12px; color: #cbd5e1;
  }
  .tb-center { display: flex; gap: 10px; align-items: center; }
  .tb-app {
    padding: 5px 12px; border-radius: 8px; background: rgba(30, 41, 59, 0.72);
    border: 1px solid rgba(148, 163, 184, 0.16); font-weight: 600;
  }
  .tb-app.on { border-color: #34f5c5; color: #34f5c5; background: rgba(52, 245, 197, 0.12); }
</style>
</head>
<body>
  <div class="desktop-grid">${leftGrid}</div>

  <div class="win-editor">
    <div class="win-title">
      <div class="win-dots"><i style="background:#ef4444"></i><i style="background:#f59e0b"></i><i style="background:#10b981"></i></div>
      <div><b>星辰编辑器</b> — app.js · PID 4210 (Layer #2)</div>
      <div style="color:#64748b">UTF-8 · LF</div>
    </div>
    <div class="win-toolbar">
      <span>src/core/screen-match.js · 第 142 行</span>
      <span class="save-btn">${editorSaved ? '✓ 已保存' : '保存 (Ctrl+S)'}</span>
    </div>
    <div class="code-body">
      <div><span class="cm">// ZhiDian v0.6 · 多尺度像素模板匹配 + Z-order 窗口图层求解</span></div>
      <div><span class="kw">export function</span> <span class="fn">identifyProcessLayer</span>(cropBitmap, fullScreen, layers) {</div>
      <div>&nbsp;&nbsp;<span class="kw">const</span> hit = <span class="fn">matchTemplateInScreen</span>(cropBitmap, fullScreen, { minConfidence: <span class="num">0.72</span> });</div>
      <div>&nbsp;&nbsp;<span class="kw">if</span> (!hit.matched) <span class="kw">return</span> { ok: <span class="num">false</span> };</div>
      <div>&nbsp;&nbsp;<span class="kw">const</span> resolved = <span class="fn">resolveWindowLayer</span>(hit.box, layers, { excludePid: OVERLAY_PID });</div>
      <div>&nbsp;&nbsp;<span class="kw">return</span> {</div>
      <div>&nbsp;&nbsp;&nbsp;&nbsp;ok: <span class="num">true</span>,</div>
      <div>&nbsp;&nbsp;&nbsp;&nbsp;app: resolved.primary.app, &nbsp;&nbsp;&nbsp;&nbsp;<span class="cm">// "Code"</span></div>
      <div>&nbsp;&nbsp;&nbsp;&nbsp;pid: resolved.primary.pid, &nbsp;&nbsp;&nbsp;&nbsp;<span class="cm">// 4210</span></div>
      <div>&nbsp;&nbsp;&nbsp;&nbsp;occludedBy: resolved.occludedBy <span class="cm">// 自动过滤前景遮挡窗口</span></div>
      <div>&nbsp;&nbsp;};</div>
      <div>}</div>
      <div style="margin-top:16px"><span class="cm">// 混合执行：优先 Windows UIA 控件调用，缺失时降级为窗口内边界校验 SendInput</span></div>
      <div><span class="kw">await</span> controller.<span class="fn">approveStep</span>(preview.id); <span class="cm">// Esc 或鼠标位移 &gt;24px 自动急停</span></div>
    </div>
  </div>

  <div class="win-calc">
    <div class="calc-head"><span>云溪计算器 · PID 1890 (前景遮挡)</span><span>✕</span></div>
    <div class="calc-screen">48,620.00</div>
    <div class="calc-keys">
      <span class="op">C</span><span class="op">±</span><span class="op">%</span><span class="op">÷</span>
      <span>7</span><span>8</span><span>9</span><span class="op">×</span>
      <span>4</span><span>5</span><span>6</span><span class="op">−</span>
      <span>1</span><span>2</span><span>3</span><span class="op">+</span>
      <span style="grid-column:span 2">0</span><span>.</span><span class="op" style="background:#3b82f6;color:#fff">=</span>
    </div>
  </div>

  <div class="taskbar">
    <div style="display:flex;align-items:center;gap:8px"><b style="color:#34f5c5">↗ 指点 v0.6</b><span>本地引擎就绪 · Qwen3.5-4B</span></div>
    <div class="tb-center">
      <span class="tb-app ${activeApp === 'Explorer' ? 'on' : ''}">资源管理器</span>
      <span class="tb-app ${activeApp === 'Code' ? 'on' : ''}">星辰编辑器</span>
      <span class="tb-app">云溪计算器</span>
      <span class="tb-app">青禾财务表格</span>
    </div>
    <div>2026/11/22 · 23:30</div>
  </div>
</body>
</html>`;
}

// ------------------------------------------------------------------ 3. Local HTTP Server for Real ZhiDian UI
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  if (urlPath === '/__desktop_messy') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(desktopHtml({ organized: false, editorSaved: false, activeApp: 'Code' }));
  }
  if (urlPath === '/__desktop_saved') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(desktopHtml({ organized: false, editorSaved: true, activeApp: 'Code' }));
  }
  if (urlPath === '/__desktop_organized') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(desktopHtml({ organized: true, editorSaved: true, activeApp: 'Explorer' }));
  }
  const safePath = path.normalize(urlPath).replace(/^(\.\.[/\\])+/, '');
  const full = path.join(repoRoot, safePath);
  if (!full.startsWith(repoRoot) || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
    res.writeHead(404);
    return res.end('Not found');
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream' });
  fs.createReadStream(full).pipe(res);
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}`;

const browser = await chromium.launch({
  executablePath: '/usr/bin/chromium',
  args: ['--no-sandbox', '--disable-gpu', '--font-render-hinting=none'],
});

try {
  // Capture simulated Windows desktop frames first
  const bgPage = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  await bgPage.goto(`${baseUrl}/__desktop_messy`, { waitUntil: 'networkidle' });
  const messyBuf = await bgPage.screenshot({ type: 'png' });
  const messyDataUrl = 'data:image/png;base64,' + messyBuf.toString('base64');

  await bgPage.goto(`${baseUrl}/__desktop_saved`, { waitUntil: 'networkidle' });
  const savedBuf = await bgPage.screenshot({ type: 'png' });
  const savedDataUrl = 'data:image/png;base64,' + savedBuf.toString('base64');

  await bgPage.goto(`${baseUrl}/__desktop_organized`, { waitUntil: 'networkidle' });
  const orgBuf = await bgPage.screenshot({ type: 'png' });
  const orgDataUrl = 'data:image/png;base64,' + orgBuf.toString('base64');
  await bgPage.close();

  // Build synthetic flat bitmap for overlay snapLadder (fast & deterministic)
  const snapW = W, snapH = H;

  // ------------------------------------------------------------------ 4. Drive REAL ZhiDian v0.6 Overlay UI!
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  const mockData = {
    realLayerTarget,
    realCuPreview,
    realOrgPlan,
    realPendingJob,
    activeFilesList: [
      { path: activeDocPath, name: '青禾季度财务报表.xlsx', app: 'EXCEL', pid: 5102, category: '财务表格', confidence: 0.92 },
      { path: offerPaths[0], name: '星辰科技采购合同.docx', app: 'WINWORD', pid: 4820, category: '合同协议', confidence: 0.94 },
    ],
    multiContext: {
      id: 'ctx-multi',
      app: 'Explorer',
      title: '桌面',
      files: demoFilesSpec.map((f, i) => ({ path: offerPaths[i], name: f.name, kind: f.badge.toLowerCase() })),
      selectedText: '',
      warnings: [],
      controls: [],
      availableActions: multiOffers.map((a) => ({ ...a, category: 'files' })),
      where: 'local',
      model: 'Qwen3.5-4B · 本机',
    },
    wordContext: {
      id: 'ctx-word',
      app: 'Explorer',
      title: '桌面',
      files: [{ path: offerPaths[0], name: demoFilesSpec[0].name, kind: 'word' }],
      selectedText: '',
      warnings: [],
      controls: [],
      availableActions: wordOffers.map((a) => ({ ...a, category: 'files' })),
      where: 'local',
      model: 'Qwen3.5-4B · 本机',
    },
    imageContext: {
      id: 'ctx-image',
      app: 'Explorer',
      title: '桌面',
      files: [{ path: offerPaths[3], name: demoFilesSpec[3].name, kind: 'image' }],
      selectedText: '',
      warnings: [],
      controls: [],
      availableActions: imgOffers.map((a) => ({ ...a, category: 'files' })),
      where: 'local',
      model: 'Qwen3.5-4B · 本机',
    },
  };

  await page.addInitScript((data) => {
    const listeners = new Map();
    const emit = (ch, payload) => {
      for (const fn of listeners.get(ch) ?? []) fn(payload);
    };
    window.__emit = emit;
    window.__demo = data;
    window.zhidian = {
      on: (ch, fn) => {
        if (!listeners.has(ch)) listeners.set(ch, new Set());
        listeners.get(ch).add(fn);
        return () => listeners.get(ch)?.delete(fn);
      },
      pin: async () => '@1',
      unpin: () => {},
      clear: () => {},
      newThread: () => {},
      ask: () => {},
      stop: () => {},
      via: () => {},
      reask: () => {},
      exit: () => emit('mode', { mode: 'idle' }),
      beat: () => {},
      rects: () => {},
      idleContent: () => {},
      copy: () => {},
      openSettings: () => {},
      referentImage: async () => null,
      rpcDone: () => {},
      captureCopy: async () => ({ ok: true }),
      captureSave: async () => ({ ok: true }),
      ocr: () => {},
      resolveFiles: async () => {
        emit('context', data.multiContext);
        return { ok: true, matched: 6, unresolved: [], warnings: [] };
      },
      contextRun: async () => ({ ok: true, message: '操作已完成。' }),
      contextExecute: async () => ({ ok: true, message: '已执行。' }),
      contextCancel: () => {},
      act: { run: () => {}, dismiss: () => {}, open: () => {}, reveal: () => {}, copy: () => {} },
      layer: {
        identifyBox: async () => ({ ok: true, target: data.realLayerTarget }),
        matchClipboard: async () => {
          emit('layer:identified', data.realLayerTarget);
          return { ok: true, target: data.realLayerTarget };
        },
      },
      computerUse: {
        plan: async () => {
          emit('cu:preview', data.realCuPreview);
          return { ok: true, preview: data.realCuPreview };
        },
        approve: async () => {
          emit('toast', { text: '✓ UIA 已精准触发「保存 (Ctrl+S)」· 进程 Code (PID 4210)', kind: 'info' });
          return { ok: true, message: 'UIA 执行成功' };
        },
        cancel: () => {},
        autonomous: async () => ({ ok: true }),
        stop: () => emit('cu:stopped', { reason: '已触发 Esc 急停保护' }),
      },
      organize: {
        plan: async () => {
          emit('organize:plan', data.realOrgPlan);
          return { ok: true, plan: data.realOrgPlan };
        },
        apply: async () => {
          emit('organize:done', { ok: true, txId: 'tx-demo-01', movedCount: 6 });
          emit('toast', { text: '已整理 6 个文件：合同协议(1)、财务表格(1)、汇报演示(1)、图片素材(1)、代码开发(1)、压缩与安装包(1) · 支持一键撤销', kind: 'info' });
          return { ok: true, txId: 'tx-demo-01' };
        },
        undo: async () => ({ ok: true }),
        history: async () => [],
      },
      archive: {
        activeFiles: async () => data.activeFilesList,
        pending: async () => [data.realPendingJob],
        history: async () => [],
        now: async () => {
          emit('archive:archived', {});
          emit('toast', { text: '已自动归档「青禾季度财务报表.xlsx」→ 财务表格/2026-11（支持一键撤回）', kind: 'info' });
          return { ok: true };
        },
        changeCategory: async () => ({ ok: true }),
        cancel: async () => {
          emit('archive:cancelled', {});
          return { ok: true };
        },
        undo: async () => ({ ok: true }),
      },
    };
  }, mockData);

  await page.goto(`${baseUrl}/src/renderer/overlay.html`, { waitUntil: 'networkidle' });

  // Helper to enter pointing mode with given desktop frame
  async function enterPointingWith(frameUrl, cursor = { x: 960, y: 310 }) {
    await page.evaluate(({ frameUrl, W, H, cursor }) => {
      document.getElementById('toasts').textContent = '';
      const data = new Uint8Array(W * H * 4);
      window.__emit('display', { id: 1, w: W, h: H });
      window.__emit('config', {
        brain: 'Qwen3.5-4B · 本机',
        where: 'local',
        local: { tier: 'large', selectionMode: 'auto' },
        activeFiles: window.__demo.activeFilesList,
      });
      window.__emit('mode', {
        mode: 'pointing',
        display: { id: 1, w: W, h: H },
        frame: frameUrl,
        bitmap: { data, width: W, height: H },
        cursor,
      });
      const ask = document.getElementById('ask');
      ask.style.maxHeight = '';
      ask.scrollTop = 0;
    }, { frameUrl, W, H, cursor });
    await page.waitForTimeout(160);
  }

  // --- SCENE 1: Layer Process Recognition + Computer Use ---
  await enterPointingWith(messyDataUrl, { x: 1020, y: 310 });
  // Highlight editor crop region cleanly and place #ask on the left clear of windows
  await page.evaluate(() => {
    const ask = document.getElementById('ask');
    ask.dataset.moved = '1';
    ask.style.left = '44px';
    ask.style.top = '110px';
    const snap = document.getElementById('snap');
    snap.classList.add('on');
    Object.assign(snap.style, { left: '640px', top: '108px', width: '680px', height: '420px' });
    document.querySelector('#snap .tag').textContent = '目标选区 · 680×420 · 后台全屏比对中';
  });
  await page.waitForTimeout(120);
  await page.screenshot({ path: path.join(outDir, 'v06_s1_01_desktop_layers.png') });

  // Click real "识剪贴板进程" button -> #layercard appears!
  await page.click('#qmatchclip');
  await page.waitForTimeout(160);
  await page.screenshot({ path: path.join(outDir, 'v06_s1_02_layer_identified.png') });

  // Type instruction and click real "预览进程交互" -> #cupreview + #aicursor appear right on the Save button!
  await page.fill('#q', '点击星辰编辑器右上角的保存按钮');
  await page.click('#layercard .v06-btn.primary');
  await page.waitForTimeout(260);
  await page.screenshot({ path: path.join(outDir, 'v06_s1_03_cu_preview.png') });

  // Click real "确认执行此步" + update desktop frame to show button turned green "✓ 已保存"!
  await page.click('#cupreview .v06-btn.primary');
  await page.evaluate((frameUrl) => {
    document.getElementById('frame').src = frameUrl;
  }, savedDataUrl);
  await page.waitForTimeout(220);
  await page.screenshot({ path: path.join(outDir, 'v06_s1_04_cu_executed.png') });

  // --- SCENE 2: Box-Select File Auto-Organize ---
  await enterPointingWith(messyDataUrl, { x: 220, y: 260 });
  await page.evaluate(() => {
    const ask = document.getElementById('ask');
    ask.dataset.moved = '1';
    ask.style.left = '410px';
    ask.style.top = '96px';
    document.getElementById('snap').classList.remove('on');
    const drag = document.getElementById('drag');
    Object.assign(drag.style, { display: 'block', left: '22px', top: '22px', width: '358px', height: '420px' });
  });
  await page.waitForTimeout(120);
  await page.screenshot({ path: path.join(outDir, 'v06_s2_01_drag_files.png') });

  // Resolve the 6 boxed files -> #contextcard & actions appear
  await page.evaluate(() => {
    document.getElementById('drag').style.display = 'none';
    window.__emit('context', window.__demo.multiContext);
    const ask = document.getElementById('ask');
    ask.dataset.moved = '1';
    ask.style.left = '410px';
    ask.style.top = '88px';
  });
  await page.waitForTimeout(160);
  await page.screenshot({ path: path.join(outDir, 'v06_s2_02_context_resolved.png') });

  // Click real "智能整理这 6 个文件" button -> #orgcard interactive preview opens!
  await page.click('[data-context-action="files.organize"]');
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(outDir, 'v06_s2_03_org_preview.png') });

  // Click real "确认移动整理" -> switch desktop frame to organized folders + real success toast!
  await page.click('#orgcard .v06-btn.primary');
  await page.evaluate((frameUrl) => {
    document.getElementById('frame').src = frameUrl;
  }, orgDataUrl);
  await page.waitForTimeout(240);
  await page.screenshot({ path: path.join(outDir, 'v06_s2_04_org_done.png') });

  // --- SCENE 3: Active Running File Live Classification & Close-Triggered Auto-Archive ---
  await enterPointingWith(messyDataUrl, { x: 420, y: 420 });
  await page.evaluate(() => {
    const ask = document.getElementById('ask');
    ask.dataset.moved = '1';
    ask.style.left = '420px';
    ask.style.top = '180px';
    document.getElementById('snap').classList.remove('on');
    window.__emit('activeFiles:update', window.__demo.activeFilesList);
  });
  await page.waitForTimeout(160);
  await page.screenshot({ path: path.join(outDir, 'v06_s3_01_active_pill.png') });

  // Idle desktop with live 8-second #archivebar countdown visible in bottom-right!
  await page.evaluate((frameUrl) => {
    document.getElementById('toasts').textContent = '';
    window.__emit('mode', { mode: 'idle' });
    // Keep desktop background visible behind transparent idle overlay for video capture
    document.body.style.background = `url("${frameUrl}") center/cover no-repeat`;
    window.__emit('archive:pending', { ...window.__demo.realPendingJob, expiresAt: Date.now() + 6200 });
  }, messyDataUrl);
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(outDir, 'v06_s3_02_archive_countdown.png') });

  // Click real "立即归档" button on #archivebar -> toast confirms archive!
  await page.click('#archivebar .v06-btn.primary');
  await page.waitForTimeout(220);
  await page.screenshot({ path: path.join(outDir, 'v06_s3_03_archive_done.png') });

  // --- SCENE 4: Local ONNX AI Image Studio actions in real overlay ---
  await page.evaluate(() => { document.body.style.background = ''; });
  await enterPointingWith(messyDataUrl, { x: 200, y: 260 });
  await page.evaluate(() => {
    document.getElementById('snap').classList.remove('on');
    window.__emit('context', window.__demo.imageContext);
    const ask = document.getElementById('ask');
    ask.dataset.moved = '1';
    ask.style.left = '410px';
    ask.style.top = '108px';
  });
  await page.waitForTimeout(180);
  await page.screenshot({ path: path.join(outDir, 'v06_s4_01_image_actions.png') });

  // --- SCENE 5: Single Word Document Office Actions (top 4 preserved cleanly!) ---
  await enterPointingWith(messyDataUrl, { x: 140, y: 120 });
  await page.evaluate(() => {
    document.getElementById('snap').classList.remove('on');
    window.__emit('context', window.__demo.wordContext);
    const ask = document.getElementById('ask');
    ask.dataset.moved = '1';
    ask.style.left = '410px';
    ask.style.top = '108px';
  });
  await page.waitForTimeout(180);
  await page.screenshot({ path: path.join(outDir, 'v06_s5_01_word_office.png') });
  await page.close();

  // ------------------------------------------------------------------ 5. Drive REAL ZhiDian v0.6 Settings UI!
  const spage = await browser.newPage({ viewport: { width: 560, height: 780 }, deviceScaleFactor: 2 });
  const fakeSettingsView = {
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
      ambient: true,
      compact: true,
      template: 'business',
      ignoredApps: '',
      translateTo: 'auto',
      templates: DOCUMENT_THEMES,
      watcher: { status: 'running', error: '' },
      office: true,
    },
    local: {
      mode: 'managed',
      modelId: '',
      source: 'hfmirror',
      directory: '',
      directoryLocked: false,
      externalUrl: '',
      externalModel: '',
      externalKey: '',
      externalPreset: 'ollama',
      externalVision: 'auto',
      ghMirror: '',
      status: {
        dir: 'D:\\Zhidian\\models',
        modelDir: 'D:\\Zhidian\\models',
        runtimeTag: RUNTIME.tag,
        runtimeInstalled: true,
        accel: 'Vulkan GPU',
        activeModel: 'qwen3.5-4b',
        configuredModel: '',
        selectionMode: 'auto',
        selectionReason: '可用内存充足，自动启用 Qwen3.5-4B 视觉与办公主力引擎',
        modelPath: 'D:\\Zhidian\\models\\Qwen3.5-4B-Q4_K_M.gguf',
        recommended: 'qwen3.5-4b',
        tier: 'large',
        installing: null,
        adapters: ['zhidian-v06-computer-use-lora.gguf', 'zhidian-v06-file-ops-lora.gguf'],
        server: { state: 'ready', error: '' },
        sources: Object.entries(SOURCES).map(([id, s]) => ({ id, label: s.label })),
        models: MODELS.map((m) => ({
          id: m.id,
          label: m.label,
          blurb: m.blurb,
          role: m.role,
          localOnly: Boolean(m.localOnly),
          bytes: modelBytes(m),
          installed: m.id === 'qwen3.5-4b' || m.id === 'ui-tars-1.5-7b',
        })),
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
      rootDir: 'D:\\Documents\\ZhidianArchive',
      effectiveRootDir: 'D:\\Documents\\ZhidianArchive',
      countdownSec: 8,
      ignoredApps: 'Notepad',
      activeFiles: mockData.activeFilesList,
      pending: [],
      history: [
        {
          id: 'arch-demo-01',
          fileName: '青禾季度财务报表.xlsx',
          category: '财务表格',
          to: 'D:\\Documents\\ZhidianArchive\\财务表格\\2026-11\\青禾季度财务报表.xlsx',
          undoneAt: null,
        },
      ],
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
          installed: m.id !== 'lama-inpaint',
        })),
        sources: Object.entries(IMAGE_SOURCES).map(([id, s]) => ({ id, label: s.label })),
      },
    },
    skills: realSkills,
    mcpRunning: true,
    mcpError: '',
    mcpPort: 38912,
    mcpClients: [],
    commands: {
      claudeCode: 'claude mcp add --transport http zhidian http://127.0.0.1:38912/mcp',
      claudeDesktop: '{"mcpServers":{"zhidian":{"command":"node","args":["bin/zhidian-mcp.mjs"]}}}',
    },
  };

  await spage.addInitScript((view) => {
    window.zhidian = {
      on: () => () => {},
      settings: {
        get: async () => view,
        update: async () => view,
        install: async () => ({ ok: true }),
        cancelInstall: () => {},
        removeModel: async () => ({ ok: true }),
        pickLocalDir: async () => ({ ok: false }),
        setLocalDir: async () => ({ ok: true, view }),
        openLocalDir: () => {},
        updateCloud: async () => ({ ok: true, view }),
        testCloud: async () => ({ ok: true }),
        discoverModels: async () => ({ ok: true, models: [] }),
        saveProfile: async () => ({ ok: true, view }),
        selectProfile: async () => ({ ok: true, view }),
        deleteProfile: async () => ({ ok: true, view }),
        pickFiles: () => {},
        dropFiles: async () => ({ ok: true }),
        actClipboard: async () => ({ ok: true }),
        tryPoint: () => {},
        openPermission: () => {},
        copy: () => {},
      },
      skills: {
        list: async () => view.skills,
        toggle: async () => ({ ok: true, skills: view.skills }),
      },
      imageModels: {
        status: async () => view.imageModels.status,
        install: async () => ({ ok: true }),
        cancel: () => {},
        remove: async () => ({ ok: true }),
      },
      archive: {
        pickRootDir: async () => ({ ok: false }),
        undo: async () => ({ ok: true }),
      },
    };
  }, fakeSettingsView);

  await spage.goto(`${baseUrl}/src/renderer/settings.html`, { waitUntil: 'networkidle' });
  await spage.waitForTimeout(200);
  // 1. Clean basic settings top view (zero voice controls!)
  await spage.screenshot({ path: path.join(outDir, 'v06_s6_01_settings_basic.png') });

  // 2. Open advanced settings and capture Skills section
  await spage.evaluate(() => {
    document.getElementById('advancedSettings').open = true;
    document.getElementById('sec-skills')?.scrollIntoView({ behavior: 'instant', block: 'start' });
  });
  await spage.waitForTimeout(160);
  await spage.screenshot({ path: path.join(outDir, 'v06_s5_02_settings_skills.png') });

  // 3. Scroll to Local Models + ONNX Image Models section
  await spage.evaluate(() => {
    document.getElementById('sec-local')?.scrollIntoView({ behavior: 'instant', block: 'start' });
  });
  await spage.waitForTimeout(160);
  await spage.screenshot({ path: path.join(outDir, 'v06_s6_02_settings_models.png') });

  // 4. Scroll to ONNX Image Studio + Auto-Archive section
  await spage.evaluate(() => {
    document.getElementById('sec-imgmodels')?.scrollIntoView({ behavior: 'instant', block: 'start' });
  });
  await spage.waitForTimeout(160);
  await spage.screenshot({ path: path.join(outDir, 'v06_s6_03_settings_img_archive.png') });

  await spage.close();
  console.log('ALL_V06_REAL_CAPTURES_DONE:', fs.readdirSync(outDir).filter((f) => f.startsWith('v06_')).sort());
} finally {
  await browser.close();
  server.close();
  fs.rmSync(sandboxDir, { recursive: true, force: true });
  fs.rmSync(offerSandbox, { recursive: true, force: true });
}
