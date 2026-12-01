import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchTemplateInScreen, resolveWindowLayer, subtractRect } from '../src/core/screen-match.js';
import { ComputerUseController, parseComputerUseStep } from '../src/main/context/computer-use.js';

/** Build a deterministic, richly textured synthetic RGBA bitmap (no flat regions). */
function makeTexturedScreen(width, height) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const band = ((x >> 4) * 37 + (y >> 4) * 73) & 255;
      const wave = Math.round(127 + 60 * Math.sin(x * 0.13 + y * 0.05) + 40 * Math.cos(y * 0.19 - x * 0.07));
      data[i] = (wave + band) & 255;
      data[i + 1] = ((x * 5 + y * 3) ^ band) & 255;
      data[i + 2] = (255 - ((wave >> 1) + (x % 67) * 2)) & 255;
      data[i + 3] = 255;
    }
  }
  return { width, height, data };
}

function cropBitmap(src, x, y, w, h) {
  const data = new Uint8Array(w * h * 4);
  for (let row = 0; row < h; row++) {
    const srcStart = ((y + row) * src.width + x) * 4;
    const dstStart = row * w * 4;
    data.set(src.data.subarray(srcStart, srcStart + w * 4), dstStart);
  }
  return { width: w, height: h, data };
}

function scaleBitmapNearest(src, factor) {
  const width = Math.max(1, Math.round(src.width * factor));
  const height = Math.max(1, Math.round(src.height * factor));
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const sy = Math.min(src.height - 1, Math.floor(y / factor));
    for (let x = 0; x < width; x++) {
      const sx = Math.min(src.width - 1, Math.floor(x / factor));
      const si = (sy * src.width + sx) * 4;
      const di = (y * width + x) * 4;
      data[di] = src.data[si];
      data[di + 1] = src.data[si + 1];
      data[di + 2] = src.data[si + 2];
      data[di + 3] = 255;
    }
  }
  return { width, height, data };
}

test('matchTemplateInScreen: exact, shifted, scaled crops match accurately and unrelated image is rejected', () => {
  const full = makeTexturedScreen(320, 200);
  const sub = cropBitmap(full, 118, 64, 56, 42);

  const exact = matchTemplateInScreen(sub, full, { minConfidence: 0.85, scales: [1] });
  assert.equal(exact.matched, true);
  assert.ok(exact.confidence > 0.98, `expected >0.98 got ${exact.confidence}`);
  assert.ok(Math.abs(exact.box.x - 118) <= 2 && Math.abs(exact.box.y - 64) <= 2, JSON.stringify(exact.box));
  assert.equal(exact.box.w, 56);
  assert.equal(exact.box.h, 42);

  // 2x HiDPI crop matched back onto 1x logical full-screen bitmap using multi-scale search (0.5x)
  const hiDpiCrop = scaleBitmapNearest(sub, 2);
  const scaled = matchTemplateInScreen(hiDpiCrop, full, { minConfidence: 0.72, scales: [1, 0.5, 2] });
  assert.equal(scaled.matched, true);
  assert.equal(scaled.scale, 0.5);
  assert.ok(Math.abs(scaled.box.x - 118) <= 3 && Math.abs(scaled.box.y - 64) <= 3, JSON.stringify(scaled.box));

  // Unrelated inverted/scrambled crop should NOT match
  const fake = { width: 56, height: 42, data: new Uint8Array(56 * 42 * 4) };
  for (let i = 0; i < fake.data.length; i += 4) {
    const px = i >> 2;
    fake.data[i] = (px * 131) & 255;
    fake.data[i + 1] = (px * 17) & 255;
    fake.data[i + 2] = (px * 251) & 255;
    fake.data[i + 3] = 255;
  }
  const miss = matchTemplateInScreen(fake, full, { minConfidence: 0.85, scales: [1] });
  assert.equal(miss.matched, false);
});

test('ComputerUseController.identifyProcess matches Windows fractional 125% (1.25x) and 150% (1.5x) DPI crops', () => {
  const full = makeTexturedScreen(360, 240);
  const sub = cropBitmap(full, 120, 72, 64, 48);
  const layers = [
    { hwnd: '0x20', pid: 707, app: 'Code', title: 'app.js', bounds: { x: 40, y: 20, w: 300, h: 200 }, cloaked: false },
  ];
  const ctrl = new ComputerUseController({ executeAction: async () => ({ ok: true }) });

  for (const [dpiFactor, expectedScale] of [[1.25, 0.8], [1.5, 0.667]]) {
    const scaledCrop = scaleBitmapNearest(sub, dpiFactor);
    const idRes = ctrl.identifyProcess({ cropBitmap: scaledCrop, fullBitmap: full, layers, scale: 1 });
    assert.equal(idRes.ok, true, `expected match for ${dpiFactor}x crop: ${JSON.stringify(idRes)}`);
    assert.equal(idRes.target.primary.pid, 707);
    assert.equal(idRes.target.match.scale, expectedScale);
    assert.ok(Math.abs(idRes.target.match.box.x - 120) <= 4 && Math.abs(idRes.target.match.box.y - 72) <= 4, JSON.stringify(idRes.target.match.box));
  }
});

test('subtractRect & resolveWindowLayer: exact Z-order occlusion geometry and overlay PID exclusion', () => {
  const pieces = subtractRect({ x: 0, y: 0, w: 100, h: 100 }, { x: 25, y: 25, w: 50, h: 50 });
  const totalArea = pieces.reduce((sum, r) => sum + r.w * r.h, 0);
  assert.equal(totalArea, 100 * 100 - 50 * 50);

  const layers = [
    // Layer 0: our own overlay PID (must be ignored)
    { hwnd: '0x1', pid: 999, app: 'Zhidian', title: 'Overlay', bounds: { x: 0, y: 0, w: 1920, h: 1080 }, cloaked: false },
    // Layer 1: foreground floating dialog covering left half of crop
    { hwnd: '0x2', pid: 200, app: 'Calculator', title: '计算器', bounds: { x: 100, y: 100, w: 150, h: 200 }, cloaked: false },
    // Layer 2: cloaked virtual-desktop window (must be ignored)
    { hwnd: '0x3', pid: 300, app: 'HiddenApp', title: 'Cloaked', bounds: { x: 0, y: 0, w: 1920, h: 1080 }, cloaked: true },
    // Layer 3: editor window behind calculator, covering right 75% of crop
    { hwnd: '0x4', pid: 400, app: 'Code', title: '星辰编辑器 - app.js', bounds: { x: 80, y: 80, w: 1000, h: 700 }, cloaked: false },
  ];

  // Crop box (200..400, 150..250): Calculator covers 200..250 (25%), Code owns visible 250..400 (75%)!
  const res = resolveWindowLayer({ x: 200, y: 150, w: 200, h: 100 }, layers, { excludePid: 999 });
  assert.equal(res.found, true);
  assert.equal(res.primary.pid, 400);
  assert.equal(res.primary.app, 'Code');
  assert.equal(res.primary.relativeBox.x, 120);
  assert.equal(res.primary.relativeBox.y, 70);
  assert.ok(res.occludedBy.some((o) => o.pid === 200));
  assert.equal(res.overlappingLayers.length, 2);
  assert.equal(res.overlappingLayers[0].pid, 200);
  assert.equal(res.overlappingLayers[1].pid, 400);
  assert.equal(res.overlappingLayers[1].fullyOccluded, false);

  // Fully occluded case: crop lies 100% inside Calculator (120..220, 120..220), while Code sits directly behind it.
  // Primary remains the visible foreground window (Calculator), AND overlappingLayers still exposes Code for explicit layer switching.
  const fullOcc = resolveWindowLayer({ x: 120, y: 120, w: 100, h: 100 }, layers, { excludePid: 999 });
  assert.equal(fullOcc.found, true);
  assert.equal(fullOcc.primary.pid, 200);
  assert.equal(fullOcc.layersHit.length, 1);
  assert.equal(fullOcc.overlappingLayers.length, 2);
  assert.equal(fullOcc.overlappingLayers[0].pid, 200);
  assert.equal(fullOcc.overlappingLayers[0].fullyOccluded, false);
  assert.equal(fullOcc.overlappingLayers[1].pid, 400);
  assert.equal(fullOcc.overlappingLayers[1].fullyOccluded, true);
  assert.equal(fullOcc.overlappingLayers[1].rawOverlapRatio, 1);
  assert.equal(fullOcc.overlappingLayers[1].relativeBox.x, 40);
  assert.equal(fullOcc.overlappingLayers[1].relativeBox.y, 40);
});

test('parseComputerUseStep: normalized coordinate mapping, UIA preference, risk tagging & sanitization', () => {
  const target = {
    primary: {
      pid: 400,
      app: 'Code',
      windowBounds: { x: 100, y: 50, w: 800, h: 600 },
    },
  };
  const controls = [{ id: 'btn_save', runtimeId: '42.100', name: '保存', bounds: { x: 140, y: 80, w: 60, h: 30 } }];

  // Wrapped in <think> + markdown fence, normalized coords [500, 250]
  const rawClick = '<think>定位保存按钮</think>\n```json\n{"kind":"mouse_click","x":500,"y":250,"reason":"点击按钮"}\n```';
  const step = parseComputerUseStep(rawClick, target, controls);
  assert.equal(step.engine, 'sendinput');
  assert.equal(step.kind, 'mouse_click');
  assert.equal(step.x, Math.round(100 + 0.5 * 799));
  assert.equal(step.y, Math.round(50 + 0.25 * 599));
  assert.equal(step.risk, 'medium');

  // Out-of-bounds coords clamped strictly inside target window
  const clamped = parseComputerUseStep('{"kind":"mouse_click","x":9999,"y":-500}', target, controls);
  assert.equal(clamped.x, 899);
  assert.equal(clamped.y, 50);

  // UIA invoke targets real control center
  const uia = parseComputerUseStep('{"kind":"uia_invoke","controlId":"btn_save","reason":"通过 UIA 点击保存"}', target, controls);
  assert.equal(uia.engine, 'uia');
  assert.equal(uia.x, 170);
  assert.equal(uia.y, 95);

  // High-risk hotkey tagged
  const risky = parseComputerUseStep('{"kind":"key_hotkey","keys":"Alt+F4","reason":"关闭窗口"}', target, controls);
  assert.equal(risky.risk, 'high');

  // Unknown action or invented UIA control rejected
  assert.throws(() => parseComputerUseStep('{"kind":"shell_exec","cmd":"rm -rf"}', target, controls));
  assert.throws(() => parseComputerUseStep('{"kind":"uia_invoke","controlId":"invented_id"}', target, controls));
});

test('ComputerUseController: template-match identify, Step-Confirm single-use, Autonomous Loop + Esc & Mouse Emergency Stop', async () => {
  const full = makeTexturedScreen(240, 160);
  const sub = cropBitmap(full, 80, 40, 50, 40);
  const layers = [
    { hwnd: '0x10', pid: 555, app: '星辰文档', title: '季度计划.docx', bounds: { x: 20, y: 10, w: 200, h: 140 }, cloaked: false },
  ];

  const executed = [];
  let cursor = { x: 100, y: 80 };
  const ctrl = new ComputerUseController({
    executeAction: async (primary, step) => {
      executed.push({ pid: primary.pid, kind: step.kind, x: step.x, y: step.y });
      if (Number.isFinite(step.x) && Number.isFinite(step.y)) cursor = { x: step.x, y: step.y };
      return { ok: true, message: `Executed ${step.kind}` };
    },
    getCursorPos: () => ({ ...cursor }),
  });

  // 1. Identify via background full-screen template matching
  const idRes = ctrl.identifyProcess({ cropBitmap: sub, fullBitmap: full, layers, scale: 1 });
  assert.equal(idRes.ok, true);
  assert.equal(idRes.target.matchedBy, 'fullscreen-template-match');
  assert.equal(idRes.target.primary.pid, 555);

  // 2. Step-Confirm: plan emits preview, does NOT execute until approveStep, single-use
  const previews = [];
  ctrl.on('preview', (p) => previews.push(p));
  const pv = await ctrl.planStep({
    target: idRes.target,
    instruction: '点击文档正文区',
    complete: async () => '{"kind":"mouse_click","x":500,"y":500,"reason":"点击正文中心"}',
  });
  assert.equal(previews.length, 1);
  assert.equal(executed.length, 0);

  const okApprove = await ctrl.approveStep(pv.id);
  assert.equal(okApprove.ok, true);
  assert.equal(executed.length, 1);
  // Second replay must fail
  const replay = await ctrl.approveStep(pv.id);
  assert.equal(replay.ok, false);

  // 3. Autonomous loop stops cleanly on `done`
  let turn = 0;
  const autoDone = await ctrl.runAutonomous({
    target: idRes.target,
    instruction: '输入并保存',
    maxSteps: 5,
    settleMs: 5,
    complete: async () => {
      turn++;
      if (turn === 1) return '{"kind":"mouse_click","x":400,"y":400,"reason":"聚焦"}';
      if (turn === 2) return '{"kind":"key_hotkey","keys":"Ctrl+S","reason":"保存"}';
      return '{"kind":"done","reason":"已保存完毕"}';
    },
  });
  assert.equal(autoDone.ok, true);
  assert.equal(autoDone.done, true);
  assert.equal(autoDone.steps.length, 2);

  // 4. Autonomous loop emergency-stops immediately when physical mouse moves > 24px
  let stepN = 0;
  const mouseAbort = await ctrl.runAutonomous({
    target: idRes.target,
    instruction: '连续点击',
    maxSteps: 6,
    mouseInterruptPx: 24,
    settleMs: 5,
    complete: async () => {
      stepN++;
      if (stepN === 2) cursor = { x: cursor.x + 80, y: cursor.y + 60 }; // user moved physical mouse!
      return '{"kind":"mouse_click","x":300,"y":300,"reason":"点击"}';
    },
  });
  assert.equal(mouseAbort.ok, false);
  assert.equal(mouseAbort.aborted, true);
  assert.match(mouseAbort.reason, /物理鼠标移动/);
  assert.equal(mouseAbort.steps.length, 1);

  // 5. Esc emergencyStop aborts in-flight autonomous loop
  const escPromise = ctrl.runAutonomous({
    target: idRes.target,
    instruction: '等待取消',
    maxSteps: 4,
    settleMs: 5,
    complete: async ({ signal }) => new Promise((resolve, reject) => {
      const t = setTimeout(() => resolve('{"kind":"done"}'), 1500);
      signal.addEventListener('abort', () => { clearTimeout(t); reject(new Error('aborted')); }, { once: true });
    }),
  });
  setTimeout(() => ctrl.emergencyStop('Esc 急停'), 20);
  const escRes = await escPromise;
  assert.equal(escRes.ok, false);
  assert.equal(escRes.aborted, true);
});
