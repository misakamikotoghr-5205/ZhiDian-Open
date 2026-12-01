// Regression tests for all 8 functional & safety defects identified in the v1.1 (3ecf601) audit:
//  1. Desktop CU autonomous loop stale UIA controls & missing executed-step history (duplicate actions)
//  2. Esc emergency stop not cancelling in-flight native action / child process
//  3. Excel percentage cells imported 100x too small (44.90% -> +0.4%)
//  4. PDF contract diff silent blind spots (0-text scanned PDFs & pages > 120 truncation)
//  5. Disabling Auto-Archive failing to cancel active countdown or re-check enabled flag
//  6. ONNX Real-ESRGAN upscale overwriting alpha channel to 255 after RMBG cutout
//  7. Changing archive.rootDir breaking undoArchive for previously archived entries (while preserving tamper protection)
//  8. Archive search results at rank 51+ excluded from Weekly Digest PPT (c:archive:digestToPpt)

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { PDFDocument, rgb } from 'pdf-lib';

import { resolveControlsForCuTarget } from '../src/main/context/cu-runtime.js';
import { ComputerUseController } from '../src/main/context/computer-use.js';
import { executeComputerUse } from '../src/main/context/desktop.js';
import { readXlsx, isPercentFormatCode } from '../src/main/office/sheet.js';
import { SheetStudioService } from '../src/main/office/sheet-studio.js';
import { DocDiffService } from '../src/main/office/diff-service.js';
import { renderRedlineHtml, renderRedlineMarkdown } from '../src/core/doc-diff.js';
import { AutoArchiver } from '../src/main/archive/auto-archiver.js';
import { runRmbg, runUpscale } from '../src/main/image-models/runner.js';
import { executeImagePipeline } from '../src/core/image-pipeline.js';
import { registerStudioIpc } from '../src/main/ipc-studios.js';

function mkTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function mkArchiveDir(prefix) {
  return fs.mkdtempSync(path.join(os.homedir(), prefix));
}

async function buildPercentXlsxBuffer() {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
      '</Types>',
  );
  zip.file(
    '_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '</Relationships>',
  );
  zip.file(
    'xl/workbook.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<sheets><sheet name="业绩" sheetId="1" r:id="rId1"/></sheets>' +
      '</workbook>',
  );
  zip.file(
    'xl/_rels/workbook.xml.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      '</Relationships>',
  );
  // Style 0 = General, Style 1 = built-in 0.00% (numFmtId=10), Style 2 = custom 0.0% (numFmtId=164)
  zip.file(
    'xl/styles.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<numFmts count="1"><numFmt numFmtId="164" formatCode="0.0%"/></numFmts>' +
      '<cellXfs count="3">' +
      '<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>' +
      '<xf numFmtId="10" fontId="0" fillId="0" borderId="0" applyNumberFormat="1"/>' +
      '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" applyNumberFormat="1"/>' +
      '</cellXfs>' +
      '</styleSheet>',
  );
  zip.file(
    'xl/worksheets/sheet1.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
      '<row r="1">' +
      '<c r="A1" t="inlineStr"><is><t>季度</t></is></c>' +
      '<c r="B1" t="inlineStr"><is><t>同比增速</t></is></c>' +
      '</row>' +
      '<row r="2">' +
      '<c r="A2" t="inlineStr"><is><t>Q1</t></is></c>' +
      '<c r="B2" s="1"><v>0.449</v></c>' +
      '</row>' +
      '<row r="3">' +
      '<c r="A3" t="inlineStr"><is><t>Q2</t></is></c>' +
      '<c r="B3" s="2"><v>0.14</v></c>' +
      '</row>' +
      '</sheetData></worksheet>',
  );
  return zip.generateAsync({ type: 'nodebuffer' });
}

// ------------------------------------------------------------------ 1. CU duplicate execution

test('Bug 1a: resolveControlsForCuTarget forceRefresh bypasses stale cached controls on same window', async () => {
  const target = { primary: { windowId: '0x1234', pid: 4242, app: 'notepad' } };
  const cachedSnap = {
    windowId: '0x1234',
    pid: 4242,
    controls: [{ name: '旧输入框', role: 'Edit', actions: ['setvalue'], value: '' }],
  };
  let calls = 0;
  let updatedSnap = null;
  const captureContextFn = async () => {
    calls++;
    return {
      windowId: '0x1234',
      pid: 4242,
      controls: [{ name: '旧输入框', role: 'Edit', actions: ['setvalue'], value: '已输入文本' }],
    };
  };

  const cached = await resolveControlsForCuTarget(target, {
    fileSnapshot: cachedSnap,
    captureContextFn,
    forceRefresh: false,
  });
  assert.equal(calls, 0);
  assert.equal(cached[0].value, '');

  const fresh = await resolveControlsForCuTarget(target, {
    fileSnapshot: cachedSnap,
    captureContextFn,
    onFreshSnapshot: (s) => { updatedSnap = s; },
    forceRefresh: true,
  });
  assert.equal(calls, 1);
  assert.equal(fresh[0].value, '已输入文本');
  assert.equal(updatedSnap?.controls?.[0]?.value, '已输入文本');
});

test('Bug 1b: ComputerUseController.runAutonomous passes executedSteps history to turn 2 and stops without repeating', async () => {
  const executedCommands = [];
  const plannerPrompts = [];
  let captureTurn = 0;

  const ctrl = new ComputerUseController({
    executeAction: async (_target, step) => {
      executedCommands.push(step);
      return { ok: true, message: `已输入 ${step.text || ''}` };
    },
  });

  const initialTarget = {
    primary: { windowId: '0x999', app: 'notepad', title: '无标题 - 记事本', windowBounds: { x: 0, y: 0, w: 800, h: 600 } },
  };

  const res = await ctrl.runAutonomous({
    target: initialTarget,
    instruction: '在记事本里输入 Hello',
    maxSteps: 4,
    settleMs: 0,
    complete: async ({ prompt }) => {
      plannerPrompts.push(prompt);
      const hasPriorKeyType = prompt.includes('"executedSteps"') && prompt.includes('"key_type"');
      if (!hasPriorKeyType) {
        return JSON.stringify({
          kind: 'key_type',
          text: 'Hello',
          reason: '输入目标文字 Hello',
          done: false,
        });
      }
      return JSON.stringify({
        kind: 'done',
        done: true,
        reason: 'Hello 已成功输入，任务完成',
      });
    },
    captureStep: async (curTarget, idx) => {
      captureTurn = idx;
      return {
        target: curTarget,
        controls: idx === 0
          ? [{ name: '文本编辑器', role: 'Edit', actions: ['setvalue'], value: '' }]
          : [{ name: '文本编辑器', role: 'Edit', actions: ['setvalue'], value: 'Hello' }],
      };
    },
  });

  assert.equal(res.ok, true);
  assert.equal(res.done, true);
  assert.equal(executedCommands.length, 1, 'should execute key_type exactly once and never duplicate');
  assert.equal(executedCommands[0].text, 'Hello');
  assert.equal(plannerPrompts.length, 2);
  assert.match(plannerPrompts[1], /"executedSteps"/);
  assert.match(plannerPrompts[1], /Hello/);
  assert.equal(captureTurn, 1);
});

// ------------------------------------------------------------------ 2. Esc emergency stop

test('Bug 2a: emergencyStop aborts in-flight executeAction via AbortSignal in both autonomous and standalone modes', async () => {
  let receivedSignal = null;
  const ctrl = new ComputerUseController({
    executeAction: (_target, _step, { signal } = {}) => new Promise((resolve) => {
      receivedSignal = signal;
      if (signal?.aborted) {
        resolve({ ok: false, aborted: true, message: '用户已紧急中止交互' });
        return;
      }
      signal?.addEventListener('abort', () => {
        resolve({ ok: false, aborted: true, message: '用户已紧急中止交互' });
      }, { once: true });
    }),
  });

  const target = {
    primary: { windowId: '0x111', app: 'demo', windowBounds: { x: 0, y: 0, w: 800, h: 600 } },
  };

  // Autonomous mode
  const autoPromise = ctrl.runAutonomous({
    target,
    instruction: '点击按钮',
    maxSteps: 2,
    settleMs: 0,
    complete: async () => JSON.stringify({ kind: 'mouse_click', x: 100, y: 100, reason: '测试点击', done: false }),
    captureStep: async (curTarget) => ({ target: curTarget, controls: [] }),
  });

  // Wait until executeAction has started
  for (let i = 0; i < 40 && !receivedSignal; i++) {
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.ok(receivedSignal, 'executeAction should receive an AbortSignal');
  assert.equal(receivedSignal.aborted, false);

  ctrl.emergencyStop();
  assert.equal(receivedSignal.aborted, true, 'emergencyStop must abort in-flight signal immediately');

  const autoRes = await autoPromise;
  assert.equal(autoRes.ok, false);
  assert.equal(autoRes.aborted, true);
  assert.equal(autoRes.steps[0]?.result?.aborted, true);

  // Standalone approveStep / executeClaimed mode
  receivedSignal = null;
  const preview = await ctrl.planStep({
    target,
    instruction: '单步测试点击',
    controls: [],
    complete: async () => JSON.stringify({ kind: 'mouse_click', x: 50, y: 50, reason: '单步测试' }),
  });
  const singlePromise = ctrl.approveStep(preview.id);
  for (let i = 0; i < 40 && !receivedSignal; i++) {
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.ok(receivedSignal, 'standalone approveStep must pass AbortSignal to executeAction');
  ctrl.emergencyStop();
  assert.equal(receivedSignal.aborted, true);
  const singleRes = await singlePromise;
  assert.equal(singleRes.ok, false);
  assert.equal(singleRes.aborted, true);
});

test('Bug 2b: executeComputerUse honors pre-aborted AbortSignal without executing native action', async () => {
  const ac = new AbortController();
  ac.abort();
  const res = await executeComputerUse(
    { windowId: '0x1', pid: 1, app: 'notepad', bounds: { x: 0, y: 0, w: 400, h: 300 } },
    { kind: 'mouse_click', x: 20, y: 20 },
    { signal: ac.signal },
  );
  assert.equal(res.ok, false);
  assert.equal(res.aborted, true);
});

// ------------------------------------------------------------------ 3. Excel percentage cells

test('Bug 3: Excel percentage cells display 44.9% (not +0.4%) in SheetStudio while keeping readXlsx default compat', async () => {
  assert.equal(isPercentFormatCode('0.00%'), true);
  assert.equal(isPercentFormatCode('+#,##0.0%;-#,##0.0%'), true);
  assert.equal(isPercentFormatCode('0.00"%"'), false);
  assert.equal(isPercentFormatCode('General'), false);

  const buf = await buildPercentXlsxBuffer();

  // Default readXlsx preserves backward-compatible raw numbers
  const rawSheets = await readXlsx(buf);
  assert.equal(rawSheets[0].rows[1][1], '0.449');
  assert.equal(rawSheets[0].rows[2][1], '0.14');
  assert.equal(rawSheets[0].formatted, 2);

  // formatPercent: true converts decimal ratios to percentages identically in plain and tree modes
  const pctPlain = await readXlsx(buf, { plain: true, formatPercent: true });
  const pctTree = await readXlsx(buf, { plain: false, formatPercent: true });
  assert.deepEqual(pctPlain[0].rows, pctTree[0].rows);
  assert.equal(pctPlain[0].rows[1][1], '44.9%');
  assert.equal(pctPlain[0].rows[2][1], '14%');

  // End-to-end SheetStudioService KPI check (was wrongly +0.4% before fix)
  const dir = mkTempDir('zhidian-pct-');
  try {
    const xlsxPath = path.join(dir, 'growth.xlsx');
    fs.writeFileSync(xlsxPath, buf);
    const svc = new SheetStudioService({ defaultOutputDir: dir });
    const snap = await svc.open({ filePath: xlsxPath });
    assert.equal(snap.ok, true);
    assert.equal(snap.rows[0][1], '44.9%');
    assert.equal(snap.rows[1][1], '14%');
    const kpiValues = (snap.kpis || []).map((k) => String(k.value || ''));
    assert.ok(
      kpiValues.some((v) => /44\.9%|29\.5%|29\.4%/.test(v)),
      `expected percent KPI on 100x scale (e.g. 44.9% or 29.5%), got: ${JSON.stringify(kpiValues)}`,
    );
    assert.ok(
      !kpiValues.some((v) => /^\+?0\.[1-4]%$/.test(v)),
      `KPI must NOT shrink percent 100x to +0.4%: ${JSON.stringify(kpiValues)}`,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ------------------------------------------------------------------ 4. PDF contract diff blind spots

test('Bug 4a: Two differing zero-text (scanned) PDFs are NOT reported as zero-diff', async () => {
  const dir = mkTempDir('zhidian-pdf-notext-');
  try {
    const pdfA = await PDFDocument.create();
    const pageA = pdfA.addPage([400, 400]);
    pageA.drawRectangle({ x: 20, y: 20, width: 100, height: 100, color: rgb(0.1, 0.2, 0.3) });
    const fileA = path.join(dir, 'scan-a.pdf');
    fs.writeFileSync(fileA, await pdfA.save());

    const pdfB = await PDFDocument.create();
    const pageB = pdfB.addPage([400, 400]);
    pageB.drawRectangle({ x: 80, y: 80, width: 220, height: 150, color: rgb(0.8, 0.1, 0.1) });
    const fileB = path.join(dir, 'scan-b.pdf');
    fs.writeFileSync(fileB, await pdfB.save());

    const svc = new DocDiffService({ outputDir: dir });
    const res = await svc.compare({ fileA, fileB });
    assert.equal(res.ok, false, 'differing image-only PDFs must not pass as 0-diff');
    assert.equal(res.unreadableTextLayer, true);
    assert.equal(res.partial, true);
    assert.match(res.error, /文本层|扫描件|OCR/);

    // Identical bytes scanned PDFs still flag partial + unreadableTextLayer warning
    const fileA2 = path.join(dir, 'scan-a-copy.pdf');
    fs.copyFileSync(fileA, fileA2);
    const sameRes = await svc.compare({ fileA, fileB: fileA2 });
    assert.equal(sameRes.ok, true);
    assert.equal(sameRes.partial, true);
    assert.equal(sameRes.unreadableTextLayer, true);
    assert.ok(sameRes.warnings.length >= 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Bug 4b: PDFs over 120 pages surface explicit partial-check warnings in result, HTML, Markdown, and PPT', async () => {
  const dir = mkTempDir('zhidian-pdf-trunc-');
  try {
    const fileA = path.join(dir, 'long-a.pdf');
    const fileB = path.join(dir, 'long-b.pdf');
    fs.writeFileSync(fileA, '%PDF-1.4\n%stubA\n');
    fs.writeFileSync(fileB, '%PDF-1.4\n%stubB\n');

    const svc = new DocDiffService({
      outputDir: dir,
      openPdf: async (fp) => ({
        pages: fp.endsWith('long-b.pdf') ? 125 : 120,
        pageText: async (p) => `第 ${p} 页合同正文条款一致。`,
        close: async () => {},
      }),
    });

    const res = await svc.compare({ fileA, fileB });
    assert.equal(res.ok, true);
    assert.equal(res.partial, true);
    assert.equal(res.truncated, true);
    assert.equal(res.fileB.totalPages, 125);
    assert.equal(res.fileB.extractedPages, 120);
    assert.equal(res.fileB.truncated, true);
    assert.ok(res.warnings.some((w) => w.includes('121') && w.includes('125')));

    const html = renderRedlineHtml(res);
    assert.match(html, /部分检查/);
    assert.match(html, /121–125/);
    assert.ok(!html.includes('两份文档的提取正文完全一致'), 'partial HTML report must not claim docs are identical');

    const md = renderRedlineMarkdown(res);
    assert.match(md, /部分检查/);
    assert.match(md, /121–125/);
    assert.ok(!md.includes('两份文档提取正文完全一致'));

    const ppt = svc.toPptSlides({ diffId: res.diffId });
    assert.equal(ppt.ok, true);
    assert.match(ppt.slides[0].subtitle, /部分检查/);
    assert.ok(!ppt.slides[0].points.join('\n').includes('两份文档提取正文完全一致'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ------------------------------------------------------------------ 5. Disabling Auto-Archive

test('Bug 5: Disabling Auto-Archive cancels pending countdowns and archiveNow re-checks cfg.enabled', async () => {
  const dir = mkArchiveDir('.zhidian-arch-disable-');
  try {
    const srcDir = path.join(dir, 'downloads');
    const rootDir = path.join(dir, 'vault');
    fs.mkdirSync(srcDir, { recursive: true });
    const f1 = path.join(srcDir, 'report1.txt');
    const f2 = path.join(srcDir, 'report2.txt');
    fs.writeFileSync(f1, 'hello 1');
    fs.writeFileSync(f2, 'hello 2');

    const cfg = { enabled: true, rootDir, countdownSec: 60 };
    const arch = new AutoArchiver({
      historyFile: path.join(dir, 'history.json'),
      defaultRootDir: rootDir,
      getConfig: () => cfg,
    });

    const cancelledEvents = [];
    arch.on('cancelled', (ev) => cancelledEvents.push(ev));

    // Case 1: active countdown cancelled when toggling disabled
    const enq1 = arch.scheduleFromClosed({ path: f1, app: 'wechat' });
    assert.equal(enq1.ok, true);
    assert.equal(arch.listPending().length, 1);

    cfg.enabled = false;
    const cancelRes = arch.cancelAllPending();
    assert.equal(cancelRes.cancelled, 1);
    assert.equal(arch.listPending().length, 0);
    assert.equal(fs.existsSync(f1), true, 'source file must remain untouched after cancelAllPending');
    assert.equal(cancelledEvents.length, 1);

    // Case 2: even if archiveNow fires directly while disabled (race), it refuses to move file
    cfg.enabled = true;
    const enq2 = arch.scheduleFromClosed({ path: f2, app: 'wechat' });
    assert.equal(enq2.ok, true);
    cfg.enabled = false;
    const nowRes = arch.archiveNow(enq2.job.jobId);
    assert.equal(nowRes.ok, false);
    assert.equal(nowRes.cancelled, true);
    assert.equal(fs.existsSync(f2), true, 'source file must NOT be moved when archive.enabled is false');
    assert.equal(arch.listHistory().length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ------------------------------------------------------------------ 6. ONNX upscale alpha preservation

test('Bug 6: ONNX RMBG cutout followed by Real-ESRGAN upscale preserves alpha transparency for background replacement', async () => {
  const w = 4;
  const h = 4;
  const srcRgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    srcRgba[i * 4] = 220;
    srcRgba[i * 4 + 1] = 40;
    srcRgba[i * 4 + 2] = 40;
    srcRgba[i * 4 + 3] = 255;
  }

  // Synthetic RMBG session: center 2x2 is opaque (1.0), border is transparent (0.0)
  const rmbgSession = {
    inputNames: ['input'],
    outputNames: ['output'],
    async run() {
      const matte = new Float32Array(w * h);
      matte[1 * w + 1] = 1;
      matte[1 * w + 2] = 1;
      matte[2 * w + 1] = 1;
      matte[2 * w + 2] = 1;
      return { output: { data: matte, dims: [1, 1, h, w] } };
    },
  };

  const cutout = await runRmbg({ rgba: srcRgba, width: w, height: h, session: rmbgSession, inputSize: 4 });
  assert.equal(cutout.rgba[3], 0, 'top-left corner should be transparent after RMBG');
  assert.equal(cutout.rgba[(1 * w + 1) * 4 + 3], 255, 'center subject pixel should be opaque after RMBG');

  // Synthetic Real-ESRGAN 2x session: outputs solid red RGB (1.0, 0.2, 0.2)
  const upscaleSession = {
    inputNames: ['input'],
    outputNames: ['output'],
    async run(feeds) {
      const [, , th, tw] = feeds.input.dims;
      const outW = tw * 2;
      const outH = th * 2;
      const plane = outW * outH;
      const data = new Float32Array(3 * plane);
      for (let i = 0; i < plane; i++) {
        data[i] = 0.9;
        data[plane + i] = 0.2;
        data[2 * plane + i] = 0.2;
      }
      return { output: { data, dims: [1, 3, outH, outW] } };
    },
  };

  const upscaled = await runUpscale({
    rgba: cutout.rgba,
    width: cutout.width,
    height: cutout.height,
    session: upscaleSession,
    scale: 2,
    tileSize: 16,
    overlap: 0,
  });

  assert.equal(upscaled.width, 8);
  assert.equal(upscaled.height, 8);
  // Top-left corner (0,0) must remain transparent (alpha === 0), NOT forced to 255!
  assert.equal(upscaled.rgba[3], 0, 'upscale must preserve transparent corner alpha === 0');
  // Center subject pixel (3,3) must remain opaque (alpha === 255)
  assert.equal(upscaled.rgba[(3 * 8 + 3) * 4 + 3], 255, 'upscale must keep opaque subject alpha === 255');

  // Subsequent background replacement to pure blue (#0066FF) via full image pipeline must paint transparent corner blue!
  const swapped = await executeImagePipeline(
    upscaled,
    [{ type: 'compositeBackground', params: { preset: 'custom', style: 'solid', colors: ['#0066FF'] } }],
  );
  assert.equal(swapped.rgba[0], 0);
  assert.equal(swapped.rgba[1], 102);
  assert.equal(swapped.rgba[2], 255);
  assert.equal(swapped.rgba[3], 255);
  // Center subject pixel stays reddish, not overwritten by blue background
  assert.ok(swapped.rgba[(3 * 8 + 3) * 4] > 180, 'subject red channel must survive background swap');
});

// ------------------------------------------------------------------ 7. Undo after changing archive.rootDir

test('Bug 7: Changing archive.rootDir still allows undoing older entries while blocking forged history paths', () => {
  const dir = mkArchiveDir('.zhidian-arch-roots-');
  try {
    const srcDir = path.join(dir, 'inbox');
    const rootA = path.join(dir, 'vaultA');
    const rootB = path.join(dir, 'vaultB');
    const evilDir = path.join(dir, 'outside');
    fs.mkdirSync(srcDir, { recursive: true });
    fs.mkdirSync(evilDir, { recursive: true });

    const f1 = path.join(srcDir, 'invoice.txt');
    fs.writeFileSync(f1, 'invoice body');
    const historyFile = path.join(dir, 'archive-history.json');

    let currentRoot = rootA;
    const arch1 = new AutoArchiver({
      historyFile,
      defaultRootDir: rootA,
      getConfig: () => ({ enabled: true, rootDir: currentRoot, countdownSec: 0 }),
    });

    const res = arch1.scheduleFromClosed({ path: f1, app: 'wechat' });
    assert.equal(res.ok, true);
    const entryId = res.entry.id;
    assert.equal(fs.existsSync(f1), false);
    assert.equal(fs.existsSync(res.entry.to), true);

    // Switch archive rootDir to rootB and reload a fresh AutoArchiver instance
    currentRoot = rootB;
    const arch2 = new AutoArchiver({
      historyFile,
      defaultRootDir: rootB,
      getConfig: () => ({ enabled: true, rootDir: currentRoot, countdownSec: 0 }),
    });

    const undoRes = arch2.undoArchive(entryId);
    assert.equal(undoRes.ok, true, `undo after rootDir switch failed: ${undoRes.error}`);
    assert.equal(fs.existsSync(f1), true);
    assert.equal(fs.readFileSync(f1, 'utf8'), 'invoice body');

    // Security regression: forged entry pointing outside all trusted roots MUST still fail!
    const secretFile = path.join(evilDir, 'secret.txt');
    fs.writeFileSync(secretFile, 'do not touch');
    const tampered = JSON.parse(fs.readFileSync(historyFile, 'utf8'));
    tampered.unshift({
      id: 'forged-outside',
      from: path.join(srcDir, 'stolen.txt'),
      to: secretFile,
      archiveRoot: evilDir,
      fileName: 'secret.txt',
      archivedAt: Date.now(),
    });
    fs.writeFileSync(historyFile, JSON.stringify(tampered, null, 2));

    const arch3 = new AutoArchiver({
      historyFile,
      defaultRootDir: rootB,
      getConfig: () => ({ enabled: true, rootDir: rootB, countdownSec: 0 }),
    });
    const attackRes = arch3.undoArchive('forged-outside');
    assert.equal(attackRes.ok, false, 'forged history entry outside trusted roots must be rejected');
    assert.equal(fs.existsSync(secretFile), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ------------------------------------------------------------------ 8. Archive search rank 51+ into Weekly Digest PPT

test('Bug 8: c:archive:digestToPpt includes archived entries ranked 51st and older', async () => {
  const dir = mkArchiveDir('.zhidian-arch-digest51-');
  try {
    const srcDir = path.join(dir, 'inbox');
    const rootDir = path.join(dir, 'vault');
    fs.mkdirSync(srcDir, { recursive: true });

    let clock = 1_700_000_000_000;
    const arch = new AutoArchiver({
      historyFile: path.join(dir, 'history.json'),
      defaultRootDir: rootDir,
      now: () => (clock += 1000),
      getConfig: () => ({ enabled: true, rootDir, countdownSec: 0 }),
    });

    const entries = [];
    for (let i = 1; i <= 55; i++) {
      const fp = path.join(srcDir, `note-${String(i).padStart(2, '0')}.txt`);
      fs.writeFileSync(fp, `第 ${i} 份项目周报归档内容，关键字：ALPHA_${i}`);
      const r = arch.scheduleFromClosed({ path: fp, app: 'wechat' });
      assert.equal(r.ok, true);
      entries.push(r.entry);
    }

    // entries[0] is the oldest (rank #55 in newest-first order), beyond listHistory()'s default 50 cap!
    const oldest = entries[0];
    assert.equal(arch.listHistory().some((e) => e.id === oldest.id), false, 'sanity: default listHistory(50) omits rank #55');
    const searched = arch.queryHistory({ keyword: 'ALPHA_1', onlyActive: true });
    assert.ok(searched.some((e) => e.id === oldest.id), 'queryHistory finds rank #55 entry');

    const handlers = new Map();
    const ipcMain = { handle: (ch, fn) => handlers.set(ch, fn) };
    registerStudioIpc({
      ipcMain,
      fromOverlay: () => true,
      send: () => {},
      toast: () => {},
      getSettings: () => ({ actions: { template: 'business' } }),
      getAutoArchiver: () => arch,
      getSkillsRegistry: () => null,
      userSkillsDir: () => dir,
      documentsDir: () => dir,
      pushSettings: () => {},
    });

    const digestHandler = handlers.get('c:archive:digestToPpt');
    assert.equal(typeof digestHandler, 'function');

    const pptRes = await digestHandler({}, { entryIds: [oldest.id], title: '旧归档专题周报' });
    assert.equal(pptRes.ok, true, `digestToPpt failed for rank #55 entry: ${pptRes.error}`);
    assert.ok(
      pptRes.blueprint.sourceFiles.some((f) => path.resolve(f.path) === path.resolve(oldest.to)),
      'Weekly Digest PPT must include the rank #55 archived file',
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
