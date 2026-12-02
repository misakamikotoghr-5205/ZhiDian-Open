import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

import { physicalToDisplayDip } from '../src/core/geometry.js';
import { SYSTEM_PROMPT, SYSTEM_PROMPT_POINTER } from '../src/core/prompt.js';
import { deriveWorkflowSkillSlug, parseDesktopActionIntent, parseStudioIntent } from '../src/core/studio-intent.js';
import { AutoArchiver } from '../src/main/archive/auto-archiver.js';
import { ComputerUseController } from '../src/main/context/computer-use.js';
import {
  createBeforeCuExecute,
  createCuEscapeGuard,
  isEscapeHotkeyStep,
  isSameSnapshotWindow,
  physicalDisplayOrigin,
  resolveControlsForCuTarget,
  selectLayerFromTarget,
  winIdOf,
} from '../src/main/context/cu-runtime.js';
import { createDesktopBridge } from '../src/main/context/desktop.js';
import { WINDOWS_LAYERS_AND_CU_HELPER } from '../src/main/context/windows-layers.js';
import { registerStudioIpc } from '../src/main/ipc-studios.js';
import { ACTIONS } from '../src/main/office/index.js';
import { BASIC_ACTIONS } from '../src/main/office/policy.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(here, '..');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeSampleTarget(overrides = {}) {
  return {
    id: 'target-1',
    capturedAt: 1000,
    displayOriginPx: { x: 0, y: 0 },
    displayScale: 1,
    screenBox: { x: 100, y: 100, w: 300, h: 200 },
    primary: {
      windowId: '1001',
      hwnd: '1001',
      pid: 4040,
      app: 'Code',
      title: 'package.json - ZhiDian',
      layerIndex: 0,
      windowBounds: { x: 0, y: 0, w: 1200, h: 800 },
    },
    overlappingLayers: [
      {
        windowId: '1001',
        hwnd: '1001',
        pid: 4040,
        app: 'Code',
        title: 'package.json - ZhiDian',
        layerIndex: 0,
        visibleRatio: 1,
        fullyOccluded: false,
      },
      {
        windowId: '2002',
        hwnd: '2002',
        pid: 5050,
        app: 'WeChat',
        title: '团队群聊',
        layerIndex: 1,
        visibleRatio: 0,
        fullyOccluded: true,
      },
    ],
    layersHit: [],
    occludedBy: [],
    files: ['C:\\demo\\package.json'],
    fileNames: ['package.json'],
    fileKinds: ['text'],
    fileSource: 'active-doc',
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// AH-01: Refcounted Escape stop, deliberate Esc hotkey suspension & IPC guard
// ---------------------------------------------------------------------------
test('AH-01: createCuEscapeGuard refcounts Escape cleanly, preserves F8/Alt+`, suspends on Esc steps & cleans up on pause/error/quit', async () => {
  const registered = new Map([['F8', () => {}], ['Alt+`', () => {}]]);
  let unregisterAllCalls = 0;
  const mockShortcut = {
    register: (accel, fn) => { registered.set(accel, fn); return true; },
    unregister: (accel) => { registered.delete(accel); },
    unregisterAll: () => { unregisterAllCalls++; registered.clear(); },
  };
  let triggeredReason = '';
  let quitting = false;
  const guard = createCuEscapeGuard({
    globalShortcut: mockShortcut,
    isQuitting: () => quitting,
    onTrigger: (reason) => { triggeredReason = reason; },
  });

  // 1. isEscapeHotkeyStep detection
  assert.equal(isEscapeHotkeyStep({ kind: 'key_hotkey', keys: 'Esc' }), true);
  assert.equal(isEscapeHotkeyStep({ kind: 'key_hotkey', keys: 'Ctrl+Escape' }), true);
  assert.equal(isEscapeHotkeyStep({ kind: 'key_hotkey', keys: 'Ctrl+S' }), false);
  assert.equal(isEscapeHotkeyStep({ kind: 'key_type', text: 'Escape' }), false);

  // 2. Normal execution: arms Escape, never calls unregisterAll, preserves F8 & Alt+`
  let armedInside = false;
  await guard.withEscapeStop(async () => {
    armedInside = registered.has('Escape');
    assert.equal(guard.getStatus().activeCount, 1);
    assert.equal(guard.getStatus().registered, true);
  });
  assert.equal(armedInside, true);
  assert.equal(registered.has('Escape'), false);
  assert.equal(registered.has('F8'), true);
  assert.equal(registered.has('Alt+`'), true);
  assert.equal(unregisterAllCalls, 0);

  // 3. Thrown error still disarms Escape in finally
  await assert.rejects(() => guard.withEscapeStop(async () => {
    assert.equal(registered.has('Escape'), true);
    throw new Error('boom');
  }), /boom/);
  assert.equal(registered.has('Escape'), false);
  assert.equal(guard.getStatus().activeCount, 0);

  // 4. onPaused() disarms Escape immediately (never leaks OS-wide Escape during high-risk pause)
  await guard.withEscapeStop(async () => {
    assert.equal(registered.has('Escape'), true);
    guard.onPaused();
    assert.equal(registered.has('Escape'), false);
  });
  assert.equal(guard.getStatus().activeCount, 0);
  assert.equal(registered.has('Escape'), false);

  // 5. registerHotkeys() re-arms Escape ONLY when activeCount > 0 and unsuspended
  mockShortcut.unregisterAll();
  guard.onHotkeysReregistered();
  assert.equal(registered.has('Escape'), false, 'must stay unarmed when idle');

  await guard.withEscapeStop(async () => {
    mockShortcut.unregisterAll();
    registered.set('F8', () => {});
    guard.onHotkeysReregistered();
    assert.equal(registered.has('Escape'), true, 're-arms Escape after registerHotkeys during active CU');

    // Firing Escape immediately unregisters Escape and triggers callback
    const escCb = registered.get('Escape');
    escCb();
    assert.equal(registered.has('Escape'), false);
    assert.match(triggeredReason, /Esc/);
  });

  // 6. beforeStep / afterStep suspends Escape ONLY around deliberate Esc hotkey step
  const stepStates = [];
  const ctrl = new ComputerUseController({
    executeAction: async (_p, step) => {
      stepStates.push({ kind: step.kind, keys: step.keys || '', escapeArmed: registered.has('Escape') });
      return { ok: true, message: 'ok' };
    },
    getCursorPos: () => ({ x: 50, y: 50 }),
    beforeStep: (step) => guard.beforeStep(step),
    afterStep: (step) => guard.afterStep(step),
  });
  const wf = await ctrl.planWorkflow({
    target: makeSampleTarget(),
    instruction: '按 Esc 关闭弹窗然后按 Ctrl+S 保存',
    complete: async () => JSON.stringify({
      steps: [
        { kind: 'key_hotkey', keys: 'Esc', reason: '关闭弹窗' },
        { kind: 'key_hotkey', keys: 'Ctrl+S', reason: '保存' },
      ],
    }),
  });
  await guard.withEscapeStop(() => ctrl.runWorkflowAll(wf.id, { settleMs: 1 }));
  assert.deepEqual(stepStates, [
    { kind: 'key_hotkey', keys: 'Esc', escapeArmed: false },
    { kind: 'key_hotkey', keys: 'Ctrl+S', escapeArmed: true },
  ]);
  assert.equal(registered.has('Escape'), false);

  // 7. disarmAll() clears everything on quit
  await guard.withEscapeStop(async () => {
    quitting = true;
    guard.disarmAll();
    assert.equal(registered.has('Escape'), false);
    assert.equal(guard.getStatus().activeCount, 0);
  });
});

test('AH-01: registerStudioIpc wraps active workflow execution with withCuEscapeStop, aborts on Esc during settle, and skips Escape on blocked high-risk step', async () => {
  const handlers = new Map();
  const mockIpc = { handle: (ch, fn) => handlers.set(ch, fn) };
  let escapeWraps = 0;
  let execCalls = 0;
  const ctrl = new ComputerUseController({
    executeAction: async () => {
      execCalls++;
      return { ok: true, message: 'executed' };
    },
    getCursorPos: () => ({ x: 10, y: 10 }),
  });

  let stopDuringSettle = false;
  registerStudioIpc({
    ipcMain: mockIpc,
    fromOverlay: () => true,
    getComputerUse: () => ctrl,
    getLastLayerTarget: () => makeSampleTarget(),
    withCuEscapeStop: async (fn) => {
      escapeWraps++;
      return fn();
    },
    beforeCuExecute: async () => {
      if (stopDuringSettle) ctrl.emergencyStop('用户按下 Esc 紧急中止。');
    },
  });

  const planFn = handlers.get('c:cu:planWorkflow');
  const runStepFn = handlers.get('c:cu:runWorkflowStep');
  const runAllFn = handlers.get('c:cu:runWorkflowAll');

  // High-risk step without allowHighRisk must NOT acquire Escape stop
  const risky = await planFn({}, {
    target: makeSampleTarget(),
    instruction: '关闭窗口',
    rawPlanJson: JSON.stringify({ steps: [{ kind: 'key_hotkey', keys: 'Alt+F4', reason: '关闭' }] }),
  });
  const blocked = await runStepFn({}, { workflowId: risky.workflow.id, stepIndex: 0, allowHighRisk: false });
  assert.equal(blocked.status, 'paused_high_risk');
  assert.equal(escapeWraps, 0);

  // Aborting via Esc during beforeCuExecute 120ms settle must NOT execute step
  const normal = await planFn({}, {
    target: makeSampleTarget(),
    instruction: '保存',
    rawPlanJson: JSON.stringify({ steps: [{ kind: 'key_hotkey', keys: 'Ctrl+S', reason: '保存' }] }),
  });
  stopDuringSettle = true;
  const aborted = await runAllFn({}, { workflowId: normal.workflow.id, settleMs: 1 });
  assert.equal(escapeWraps, 1);
  assert.equal(aborted.ok, false);
  assert.equal(aborted.aborted, true);
  assert.equal(execCalls, 0);
});

test('AH-01/AH-02 (R2): c:cu:runWorkflowStep and c:cu:runWorkflowAll skip beforeCuExecute/withCuEscapeStop on consumed, string stepIndex, expired & concurrent calls', async () => {
  const handlers = new Map();
  let clock = 1_700_000_000_000;
  let beforeCalls = 0;
  let escapeWraps = 0;
  let blockExec = null;
  let execFailNext = false;

  const ctrl = new ComputerUseController({
    now: () => clock,
    workflowTtlMs: 120_000,
    executeAction: async () => {
      if (blockExec) await blockExec;
      if (execFailNext) {
        execFailNext = false;
        return { ok: false, message: 'focus refused' };
      }
      return { ok: true, message: 'executed' };
    },
    getCursorPos: () => ({ x: 10, y: 10 }),
  });

  registerStudioIpc({
    ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) },
    fromOverlay: () => true,
    getComputerUse: () => ctrl,
    getLastLayerTarget: () => makeSampleTarget(),
    withCuEscapeStop: async (fn) => {
      escapeWraps++;
      return fn();
    },
    beforeCuExecute: async () => {
      beforeCalls++;
    },
  });

  const planFn = handlers.get('c:cu:planWorkflow');
  const runStepFn = handlers.get('c:cu:runWorkflowStep');
  const runAllFn = handlers.get('c:cu:runWorkflowAll');

  const planned = await planFn({}, {
    target: makeSampleTarget(),
    instruction: '输入并保存',
    rawPlanJson: JSON.stringify({
      steps: [
        { kind: 'key_hotkey', keys: 'Ctrl+S', reason: '保存' },
        { kind: 'key_type', text: 'ok', reason: '输入' },
      ],
    }),
  });
  const wfId = planned.workflow.id;

  // 1. String stepIndex "0" MUST reject without hiding overlay or arming Escape
  const strIdxRes = await runStepFn({}, { workflowId: wfId, stepIndex: '0' });
  assert.equal(strIdxRes.ok, false);
  assert.equal(beforeCalls, 0);
  assert.equal(escapeWraps, 0);

  // 2. Valid run of step 0 executes once
  const firstRun = await runStepFn({}, { workflowId: wfId, stepIndex: 0 });
  assert.equal(firstRun.ok, true);
  assert.equal(beforeCalls, 1);
  assert.equal(escapeWraps, 1);

  // 3. Re-running consumed/done step 0 MUST NOT trigger beforeCuExecute or withCuEscapeStop
  const reRunDone = await runStepFn({}, { workflowId: wfId, stepIndex: 0 });
  assert.equal(reRunDone.ok, false);
  assert.equal(beforeCalls, 1);
  assert.equal(escapeWraps, 1);

  // 4. Failed step 1 consumes token; re-running via runStep or runAll MUST NOT trigger beforeCuExecute/Escape
  execFailNext = true;
  const failRun = await runStepFn({}, { workflowId: wfId, stepIndex: 1 });
  assert.equal(failRun.ok, false);
  assert.equal(failRun.status, 'failed');
  assert.equal(beforeCalls, 2);
  assert.equal(escapeWraps, 2);

  const reRunFailed = await runStepFn({}, { workflowId: wfId, stepIndex: 1 });
  assert.equal(reRunFailed.ok, false);
  assert.equal(beforeCalls, 2);
  assert.equal(escapeWraps, 2);

  const runAllOnFailed = await runAllFn({}, { workflowId: wfId, settleMs: 1 });
  assert.equal(runAllOnFailed.ok, false);
  assert.equal(beforeCalls, 2);
  assert.equal(escapeWraps, 2);

  // 5. Expired workflow MUST NOT trigger beforeCuExecute/Escape on runStep or runAll
  const expPlan = await planFn({}, {
    target: makeSampleTarget(),
    instruction: '保存',
    rawPlanJson: JSON.stringify({ steps: [{ kind: 'key_hotkey', keys: 'Ctrl+S', reason: '保存' }] }),
  });
  clock += 130_000;
  const expStep = await runStepFn({}, { workflowId: expPlan.workflow.id, stepIndex: 0 });
  assert.equal(expStep.ok, false);
  assert.equal(beforeCalls, 2);
  assert.equal(escapeWraps, 2);

  const expPlan2 = await planFn({}, {
    target: makeSampleTarget(),
    instruction: '保存2',
    rawPlanJson: JSON.stringify({ steps: [{ kind: 'key_hotkey', keys: 'Ctrl+S', reason: '保存' }] }),
  });
  clock += 130_000;
  const expAll = await runAllFn({}, { workflowId: expPlan2.workflow.id, settleMs: 1 });
  assert.equal(expAll.ok, false);
  assert.equal(beforeCalls, 2);
  assert.equal(escapeWraps, 2);

  // 6. Concurrent call while cu.running MUST NOT trigger beforeCuExecute/Escape
  const livePlan = await planFn({}, {
    target: makeSampleTarget(),
    instruction: '并发测试',
    rawPlanJson: JSON.stringify({
      steps: [
        { kind: 'key_hotkey', keys: 'Ctrl+S', reason: '步骤1' },
        { kind: 'key_hotkey', keys: 'Ctrl+S', reason: '步骤2' },
      ],
    }),
  });
  let releaseExec;
  blockExec = new Promise((r) => { releaseExec = r; });
  const inFlight = runStepFn({}, { workflowId: livePlan.workflow.id, stepIndex: 0 });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(beforeCalls, 3);
  assert.equal(escapeWraps, 3);

  const concStep = await runStepFn({}, { workflowId: livePlan.workflow.id, stepIndex: 1 });
  assert.equal(concStep.ok, false);
  assert.equal(beforeCalls, 3);
  assert.equal(escapeWraps, 3);

  const concAll = await runAllFn({}, { workflowId: livePlan.workflow.id, settleMs: 1 });
  assert.equal(concAll.ok, false);
  assert.equal(beforeCalls, 3);
  assert.equal(escapeWraps, 3);

  blockExec = null;
  releaseExec();
  const doneInFlight = await inFlight;
  assert.equal(doneInFlight.ok, true);
});

test('AH-01/AH-02/FG-08 (R3): strict boolean allowHighRisk, 120ms settle-window single-flight lock, and controller terminal status rejection', async () => {
  const handlers = new Map();
  let beforeCalls = 0;
  let escapeWraps = 0;
  let execCalls = 0;
  let settleDelayMs = 0;
  let throwBeforeNext = false;

  const ctrl = new ComputerUseController({
    executeAction: async () => {
      execCalls++;
      return { ok: true, message: 'executed' };
    },
    getCursorPos: () => ({ x: 10, y: 10 }),
  });

  registerStudioIpc({
    ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) },
    fromOverlay: () => true,
    getComputerUse: () => ctrl,
    getLastLayerTarget: () => makeSampleTarget(),
    withCuEscapeStop: async (fn) => {
      escapeWraps++;
      return fn();
    },
    beforeCuExecute: async () => {
      beforeCalls++;
      if (throwBeforeNext) {
        throwBeforeNext = false;
        throw new Error('simulated beforeCuExecute error');
      }
      if (settleDelayMs > 0) {
        await new Promise((r) => setTimeout(r, settleDelayMs));
      }
    },
  });

  const planFn = handlers.get('c:cu:planWorkflow');
  const runStepFn = handlers.get('c:cu:runWorkflowStep');
  const runAllFn = handlers.get('c:cu:runWorkflowAll');

  // 1. Defect 2: Non-boolean truthy allowHighRisk MUST NEVER execute high-risk Alt+F4 or call beforeCuExecute/Escape
  const riskyPlan = await planFn({}, {
    target: makeSampleTarget(),
    instruction: '关闭窗口',
    rawPlanJson: JSON.stringify({ steps: [{ kind: 'key_hotkey', keys: 'Alt+F4', reason: '关闭窗口' }] }),
  });
  for (const badAllow of ['false', '0', 1, {}, []]) {
    const rTop = await runStepFn({}, { workflowId: riskyPlan.workflow.id, stepIndex: 0, allowHighRisk: badAllow });
    assert.equal(rTop.ok, false, `must reject top-level allowHighRisk=${JSON.stringify(badAllow)}`);
    assert.equal(rTop.status, 'paused_high_risk');
    const rOpt = await runStepFn({}, { workflowId: riskyPlan.workflow.id, stepIndex: 0, opts: { allowHighRisk: badAllow } });
    assert.equal(rOpt.ok, false, `must reject opts.allowHighRisk=${JSON.stringify(badAllow)}`);
    assert.equal(rOpt.status, 'paused_high_risk');
  }
  assert.equal(beforeCalls, 0);
  assert.equal(escapeWraps, 0);
  assert.equal(execCalls, 0);

  // Explicit strict boolean true DOES execute
  const okHigh = await runStepFn({}, { workflowId: riskyPlan.workflow.id, stepIndex: 0, allowHighRisk: true });
  assert.equal(okHigh.ok, true);
  assert.equal(beforeCalls, 1);
  assert.equal(escapeWraps, 1);
  assert.equal(execCalls, 1);

  // 2. Defect 3a: Concurrent calls arriving DURING the 120ms beforeCuExecute settle window MUST be serialized by cuStarting
  const racePlan = await planFn({}, {
    target: makeSampleTarget(),
    instruction: '并发 settle 竞态',
    rawPlanJson: JSON.stringify({
      steps: [
        { kind: 'key_hotkey', keys: 'Ctrl+S', reason: '保存1' },
        { kind: 'key_hotkey', keys: 'Ctrl+S', reason: '保存2' },
      ],
    }),
  });
  settleDelayMs = 45;
  const p1 = runStepFn({}, { workflowId: racePlan.workflow.id, stepIndex: 0 });
  const p2 = runStepFn({}, { workflowId: racePlan.workflow.id, stepIndex: 0 });
  const p3 = runAllFn({}, { workflowId: racePlan.workflow.id, settleMs: 1 });
  const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
  settleDelayMs = 0;

  assert.equal(r1.ok, true, 'first call during settle must succeed');
  assert.equal(r2.ok, false, 'second concurrent runWorkflowStep during settle must be rejected');
  assert.match(r2.error, /已有正在运行的交互任务/);
  assert.equal(r3.ok, false, 'concurrent runWorkflowAll during settle must be rejected');
  assert.match(r3.error, /已有正在运行的交互任务/);
  assert.equal(beforeCalls, 2, 'beforeCuExecute must run ONLY once across 3 simultaneous calls');
  assert.equal(escapeWraps, 2, 'withCuEscapeStop must wrap ONLY once across 3 simultaneous calls');
  assert.equal(execCalls, 2, 'executeAction must run ONLY once across 3 simultaneous calls');

  // Lock releases cleanly in finally even if beforeCuExecute throws
  throwBeforeNext = true;
  await assert.rejects(() => runStepFn({}, { workflowId: racePlan.workflow.id, stepIndex: 1 }), /simulated beforeCuExecute error/);
  const afterRecover = await runStepFn({}, { workflowId: racePlan.workflow.id, stepIndex: 1 });
  assert.equal(afterRecover.ok, true, 'cuStarting lock must release on throw');

  // 3. Defect 3b: Terminal/active step statuses (even if NOT in consumedSteps) MUST be rejected by BOTH IPC and ComputerUseController
  const statusPlan = await planFn({}, {
    target: makeSampleTarget(),
    instruction: '状态分歧校验',
    rawPlanJson: JSON.stringify({
      steps: [
        { kind: 'key_hotkey', keys: 'Ctrl+S', reason: 's0' },
        { kind: 'key_hotkey', keys: 'Ctrl+S', reason: 's1' },
        { kind: 'key_hotkey', keys: 'Ctrl+S', reason: 's2' },
        { kind: 'key_hotkey', keys: 'Ctrl+S', reason: 's3' },
        { kind: 'key_hotkey', keys: 'Ctrl+S', reason: 's4' },
      ],
    }),
  });
  const rawWf = ctrl.workflows.get(statusPlan.workflow.id);
  const statuses = ['failed', 'done', 'running', 'aborted', 'skipped'];
  const beforeSnap = beforeCalls;
  const wrapSnap = escapeWraps;
  const execSnap = execCalls;
  for (let i = 0; i < statuses.length; i++) {
    rawWf.steps[i].status = statuses[i];
    // Explicitly NOT adding to rawWf.consumedSteps to test status-only defense
    const ipcRes = await runStepFn({}, { workflowId: statusPlan.workflow.id, stepIndex: i });
    assert.equal(ipcRes.ok, false, `IPC must reject unconsumed status=${statuses[i]}`);
    const ctrlRes = await ctrl.runWorkflowStep(statusPlan.workflow.id, i);
    assert.equal(ctrlRes.ok, false, `controller must reject unconsumed status=${statuses[i]}`);
  }
  assert.equal(beforeCalls, beforeSnap);
  assert.equal(escapeWraps, wrapSnap);
  assert.equal(execCalls, execSnap);
});

// ---------------------------------------------------------------------------
// AH-02: beforeCuExecute releases overlay/focus in both pointing and idle modes
// ---------------------------------------------------------------------------
test('AH-02: createBeforeCuExecute handles pointing and idle modes with setFocusable(false) strictly AFTER overlay.hide()', async () => {
  const calls = [];
  const st = { mode: 'pointing', entering: false, rects: [{ x: 1, y: 1, w: 10, h: 10 }], idleContent: true };
  let overlayVisible = true;
  let overlayFocused = true;
  const mockOverlay = {
    isDestroyed: () => false,
    isVisible: () => overlayVisible,
    isFocused: () => overlayFocused,
    hide: () => {
      calls.push('hide');
      overlayVisible = false;
      overlayFocused = false;
    },
    setFocusable: (v) => { calls.push(`setFocusable:${v}`); },
  };
  const beforeCuExecute = createBeforeCuExecute({
    getState: () => st,
    exitPointing: (opts) => {
      calls.push(`exitPointing:${opts?.preserveCuPending}`);
      st.mode = 'idle';
    },
    getOverlay: () => mockOverlay,
    send: (ch, payload) => calls.push(`send:${ch}:${payload?.mode}`),
    setClickThrough: (on, force) => calls.push(`clickThrough:${on}:${force}`),
    focusToggle: true,
    settleMs: 120,
    sleep: async (ms) => { calls.push(`sleep:${ms}`); },
  });

  // Pointing mode
  await beforeCuExecute({ preserveCuPending: true });
  assert.deepEqual(calls, ['exitPointing:true', 'sleep:120']);

  // Idle mode with reopened visible & focused high-risk panel
  calls.length = 0;
  st.mode = 'idle';
  st.rects = [{ x: 10, y: 10, w: 300, h: 200 }];
  st.idleContent = true;
  overlayVisible = true;
  overlayFocused = true;
  await beforeCuExecute({ mode: 'step' });
  assert.deepEqual(st.rects, []);
  assert.equal(st.idleContent, false);
  assert.ok(calls.indexOf('hide') >= 0);
  assert.ok(calls.indexOf('setFocusable:false') > calls.indexOf('hide'), 'setFocusable(false) must run AFTER hide()');
  assert.equal(calls.at(-1), 'sleep:120');

  // Idle mode with already hidden & unfocused overlay skips sleep fast
  calls.length = 0;
  overlayVisible = false;
  overlayFocused = false;
  await beforeCuExecute({ mode: 'step' });
  assert.equal(calls.includes('sleep:120'), false);

  // R2 (FG-02): Recent syncIdleVisibility() hide via c:idleContent(false) MUST still honor remaining settleMs!
  let virtNow = 10_000;
  const raceCalls = [];
  const raceState = { mode: 'idle', entering: false, rects: [], idleContent: false, lastOverlayHideAt: 0 };
  const raceBefore = createBeforeCuExecute({
    getState: () => raceState,
    exitPointing: () => {},
    getOverlay: () => ({
      isDestroyed: () => false,
      isVisible: () => false,
      isFocused: () => false,
      hide: () => raceCalls.push('hide'),
      setFocusable: (v) => raceCalls.push(`setFocusable:${v}`),
    }),
    send: () => {},
    setClickThrough: () => {},
    focusToggle: true,
    settleMs: 120,
    sleep: async (ms) => { raceCalls.push(`sleep:${ms}`); },
    now: () => virtNow,
  });

  // Simulates syncIdleVisibility hiding overlay 25ms before beforeCuExecute runs
  raceState.lastOverlayHideAt = virtNow - 25;
  await raceBefore({ mode: 'step' });
  assert.deepEqual(raceCalls, ['setFocusable:false', 'sleep:95']);
  assert.equal(raceState.lastOverlayHideAt, 0, 'lastOverlayHideAt resets after settling');

  // Truly long-hidden overlay (>= settleMs ago) still fast-paths without sleeping
  raceCalls.length = 0;
  raceState.lastOverlayHideAt = virtNow - 500;
  await raceBefore({ mode: 'step' });
  assert.deepEqual(raceCalls, ['setFocusable:false']);
  assert.equal(raceState.lastOverlayHideAt, 0);

  // Static check: syncIdleVisibility in main.js unfocuses and stamps lastOverlayHideAt when hiding idle overlay
  const mainSrc = fs.readFileSync(path.join(rootDir, 'src/main/main.js'), 'utf8');
  assert.match(mainSrc, /lastOverlayHideAt:\s*0/);
  assert.match(mainSrc, /overlay\.hide\(\);\s*if\s*\(FOCUS_TOGGLE\)\s*overlay\.setFocusable\(false\);\s*state\.lastOverlayHideAt\s*=\s*Date\.now\(\);/);

  // Verify ComputerUseController emits paused event with preview in runAutonomous
  const pausedEvents = [];
  const cu = new ComputerUseController({
    executeAction: async () => ({ ok: true }),
    getCursorPos: () => ({ x: 0, y: 0 }),
  });
  cu.on('paused', (info) => pausedEvents.push(info));
  const autoRes = await cu.runAutonomous({
    target: makeSampleTarget(),
    instruction: '关闭窗口',
    maxSteps: 3,
    complete: async () => JSON.stringify({ kind: 'key_hotkey', keys: 'Alt+F4', reason: '关闭' }),
  });
  assert.equal(autoRes.paused, true);
  assert.equal(pausedEvents.length, 1);
  assert.ok(pausedEvents[0].preview?.step);
  assert.equal(pausedEvents[0].preview.step.keys, 'Alt+F4');
});

// ---------------------------------------------------------------------------
// AH-03: c:cu:updateWorkflowStep IPC + deriveWorkflowSkillSlug
// ---------------------------------------------------------------------------
test('AH-03: c:cu:updateWorkflowStep enforces server-side classifyRisk, rejects consumed/invalid indices, and skips disabled steps', async () => {
  const handlers = new Map();
  const mockIpc = { handle: (ch, fn) => handlers.set(ch, fn) };
  const executedKinds = [];
  const ctrl = new ComputerUseController({
    executeAction: async (_p, step) => {
      executedKinds.push(`${step.kind}:${step.text || step.keys || ''}`);
      return { ok: true, message: 'ok' };
    },
    getCursorPos: () => ({ x: 50, y: 50 }),
  });
  const mainFrame = { id: 'main' };
  const goodEvent = { senderFrame: mainFrame, sender: { mainFrame } };
  const badEvent = { senderFrame: { id: 'subframe' }, sender: { mainFrame } };

  registerStudioIpc({
    ipcMain: mockIpc,
    fromOverlay: () => true,
    getComputerUse: () => ctrl,
    getLastLayerTarget: () => makeSampleTarget(),
  });

  const planFn = handlers.get('c:cu:planWorkflow');
  const updateFn = handlers.get('c:cu:updateWorkflowStep');
  const runAllFn = handlers.get('c:cu:runWorkflowAll');

  const planned = await planFn(goodEvent, {
    target: makeSampleTarget(),
    instruction: '输入并保存',
    rawPlanJson: JSON.stringify({
      steps: [
        { kind: 'key_type', text: 'hello', reason: '输入文本' },
        { kind: 'key_hotkey', keys: 'Ctrl+S', reason: '保存文件' },
        { kind: 'key_hotkey', keys: 'Alt+F4', reason: '关闭窗口', risk: 'high' },
      ],
    }),
  });
  const wfId = planned.workflow.id;

  // Reject non-mainFrame
  assert.equal((await updateFn(badEvent, { workflowId: wfId, stepIndex: 0, enabled: false })).ok, false);

  // Reject null / empty / negative stepIndex (no Number(null) === 0 bug!)
  assert.equal((await updateFn(goodEvent, { workflowId: wfId, stepIndex: null, enabled: false })).ok, false);
  assert.equal((await updateFn(goodEvent, { workflowId: wfId, stepIndex: '', enabled: false })).ok, false);
  assert.equal((await updateFn(goodEvent, { workflowId: wfId, stepIndex: -1, enabled: false })).ok, false);

  // R2 (FG-08): Reject invalid req or malformed req.patch (never silently coerce []/"evil"/null/123 into {})
  assert.equal((await updateFn(goodEvent, null)).ok, false);
  assert.equal((await updateFn(goodEvent, undefined)).ok, false);
  assert.equal((await updateFn(goodEvent, [])).ok, false);
  assert.equal((await updateFn(goodEvent, 'bad')).ok, false);
  for (const badPatch of [[], 'evil', null, 123, undefined, new Date(), /abc/, new Map(), new Set()]) {
    const r = await updateFn(goodEvent, { workflowId: wfId, stepIndex: 0, patch: badPatch });
    assert.equal(r.ok, false, `must reject invalid patch=${Object.prototype.toString.call(badPatch)}`);
  }
  // R3 (Defect 7): Reject string stepIndex ("0") and non-plain req objects consistently with c:cu:runWorkflowStep
  assert.equal((await updateFn(goodEvent, { workflowId: wfId, stepIndex: '0', enabled: false })).ok, false);
  assert.equal((await updateFn(goodEvent, { workflowId: wfId, stepIndex: '1', enabled: false })).ok, false);
  assert.equal((await updateFn(goodEvent, new Date())).ok, false);
  assert.equal((await updateFn(goodEvent, new Map())).ok, false);

  // Disable step 0 and step 2 (high-risk), edit step 1 to Alt+F4 -> risk MUST escalate to high!
  const disable0 = await updateFn(goodEvent, { workflowId: wfId, stepIndex: 0, enabled: false });
  assert.equal(disable0.ok, true);
  assert.equal(disable0.step.enabled, false);
  assert.equal(disable0.workflow.steps[0].enabled, false);

  const escalate1 = await updateFn(goodEvent, { workflowId: wfId, stepIndex: 1, keys: 'Alt+F4' });
  assert.equal(escalate1.ok, true);
  assert.equal(escalate1.step.risk, 'high');
  assert.equal(escalate1.step.requiresConfirm, true);

  // High-risk step 2 cannot be downgraded by changing keys to Ctrl+S
  const attemptDowngrade = await updateFn(goodEvent, { workflowId: wfId, stepIndex: 2, keys: 'Ctrl+S' });
  assert.equal(attemptDowngrade.ok, true);
  assert.equal(attemptDowngrade.step.risk, 'high');

  // Restore step 1 to Ctrl+S, disable step 2 -> runWorkflowAll skips step 0 and step 2, executes only step 1
  const restore1 = await updateFn(goodEvent, { workflowId: wfId, stepIndex: 1, keys: 'Ctrl+S' });
  assert.equal(restore1.ok, true);
  assert.equal(restore1.step.risk !== 'high', true);
  const disable2 = await updateFn(goodEvent, { workflowId: wfId, stepIndex: 2, enabled: false });
  assert.equal(disable2.ok, true);

  const ran = await runAllFn(goodEvent, { workflowId: wfId, settleMs: 1 });
  assert.equal(ran.ok, true);
  assert.deepEqual(executedKinds, ['key_hotkey:Ctrl+S']);

  // Editing consumed step 1 MUST be rejected
  const editConsumed = await updateFn(goodEvent, { workflowId: wfId, stepIndex: 1, keys: 'Ctrl+A' });
  assert.equal(editConsumed.ok, false);
});

test('AH-03: deriveWorkflowSkillSlug creates unique, valid slugs for ZH & EN workflows without overwriting custom-workflow', () => {
  const validRe = /^[a-z0-9][a-z0-9_-]{1,47}$/;
  const s1 = deriveWorkflowSkillSlug('升级版本号并保存', { app: 'Code.exe', workflowId: 'wf-1' });
  const s2 = deriveWorkflowSkillSlug('升级版本号并保存', { app: 'Code.exe', workflowId: 'wf-2' });
  const s3 = deriveWorkflowSkillSlug('Click the Send button', { app: 'WeChat', workflowId: 'wf-3' });
  const s4 = deriveWorkflowSkillSlug('con', { app: '', workflowId: 'wf-4' });
  const s5 = deriveWorkflowSkillSlug('', { app: '', workflowId: '' });
  // R2: null / non-object second argument must NOT throw TypeError
  const s6 = deriveWorkflowSkillSlug('test', null);
  const s7 = deriveWorkflowSkillSlug(null, null);

  for (const slug of [s1, s2, s3, s4, s5, s6, s7]) {
    assert.match(slug, validRe, `invalid slug: ${slug}`);
    assert.notEqual(slug, 'custom-workflow');
  }
  assert.notEqual(s1, s2, 'different workflows must not silently overwrite each other');
  assert.match(s1, /^code-flow-/);
  assert.match(s3, /^click-the-send-button-/);
});

// ---------------------------------------------------------------------------
// AH-04: HiDPI & multi-monitor displayOriginPx + physicalToDisplayDip
// ---------------------------------------------------------------------------
test('AH-04: physicalDisplayOrigin, identifyProcess, and physicalToDisplayDip handle 150%/200% DPI, mixed-DPI & negative secondary monitors', () => {
  // 1. 1:1 fallback when display metadata is omitted (E2E mocks)
  assert.deepEqual(physicalToDisplayDip(320, 180, null), { x: 320, y: 180 });
  assert.deepEqual(physicalToDisplayDip(320, 180, {}), { x: 320, y: 180 });
  assert.equal(physicalToDisplayDip(NaN, 100, {}), null);
  assert.equal(physicalToDisplayDip(100, undefined, {}), null);

  // 2. Mixed-DPI Windows secondary monitor right of 150% primary:
  // Monitor 1 = 1920px @ 1.5x -> 1280 DIP; Monitor 2 bounds.x = 1280 @ 1.0x -> physical origin = 1920px!
  const mixedOrigin = physicalDisplayOrigin(
    { bounds: { x: 1280, y: 0, width: 1920, height: 1080 } },
    { platform: 'win32', dipToScreenPoint: () => ({ x: 1920, y: 0 }), scale: 1.0 },
  );
  assert.deepEqual(mixedOrigin, { x: 1920, y: 0 });

  const ctrl = new ComputerUseController({ executeAction: async () => ({ ok: true }) });
  const res = ctrl.identifyProcess({
    cropBox: { x: 100, y: 200, w: 300, h: 150 },
    displayOrigin: { x: 1280, y: 0 },
    displayOriginPx: mixedOrigin,
    scale: 1.0,
    layers: [{
      windowId: '9001',
      pid: 777,
      app: 'Chrome',
      title: 'Dashboard',
      bounds: { x: 1920, y: 0, w: 1920, h: 1080 },
    }],
  });
  assert.equal(res.ok, true);
  assert.equal(res.target.screenBox.x, 2020);
  assert.deepEqual(res.target.displayOriginPx, { x: 1920, y: 0 });
  assert.equal(res.target.displayScale, 1);
  assert.deepEqual(physicalToDisplayDip(2020, 200, res.target), { x: 100, y: 200 });

  // 3. 150% primary & 200% negative-offset left monitor round-trip
  assert.deepEqual(
    physicalToDisplayDip(750, 450, { displayOriginPx: { x: 0, y: 0 }, displayScale: 1.5 }),
    { x: 500, y: 300 },
  );
  const leftOrigin = physicalDisplayOrigin(
    { bounds: { x: -1280, y: 0 } },
    { platform: 'win32', dipToScreenPoint: () => ({ x: -2560, y: 0 }), scale: 2.0 },
  );
  assert.deepEqual(leftOrigin, { x: -2560, y: 0 });
  assert.deepEqual(
    physicalToDisplayDip(-2360, 400, { displayOriginPx: leftOrigin, displayScale: 2.0 }),
    { x: 100, y: 200 },
  );

  // 4. R2: Non-finite displayOrigin (Infinity / -Infinity) MUST sanitize to {0, 0} instead of Infinity screenBox
  const infRes = ctrl.identifyProcess({
    cropBox: { x: 40, y: 50, w: 200, h: 100 },
    displayOrigin: { x: Infinity, y: -Infinity },
    scale: 1.5,
    layers: [{
      windowId: '9002',
      pid: 888,
      app: 'Code',
      title: 'Editor',
      bounds: { x: 0, y: 0, w: 1920, h: 1080 },
    }],
  });
  assert.equal(infRes.ok, true);
  assert.deepEqual(infRes.target.displayOriginPx, { x: 0, y: 0 });
  assert.equal(Number.isFinite(infRes.target.screenBox.x), true);
  assert.equal(Number.isFinite(infRes.target.screenBox.y), true);
  assert.equal(infRes.target.screenBox.x, 60);
  assert.equal(infRes.target.screenBox.y, 75);
});

// ---------------------------------------------------------------------------
// AH-05: Layer switch, sameWindow isolation, controlsForCuTarget, Win32 focus
// ---------------------------------------------------------------------------
test('AH-05: selectLayerFromTarget, isSameSnapshotWindow, resolveControlsForCuTarget, hwnd fallback & safe Win32 focus', async () => {
  // 1. selectLayerFromTarget strips Layer #1 stale files and recomputes occludedBy
  const current = makeSampleTarget();
  const switched = selectLayerFromTarget(current, { windowId: '2002', pid: 5050, layerIndex: 1 });
  assert.equal(switched.ok, true);
  assert.equal(switched.target.primary.app, 'WeChat');
  assert.equal(switched.target.files, undefined);
  assert.equal(switched.target.fileSource, 'none');
  assert.equal(switched.target.occludedBy.length, 1);
  assert.equal(switched.target.occludedBy[0].app, 'Code');
  assert.deepEqual(switched.target.displayOriginPx, { x: 0, y: 0 });
  assert.equal(switched.target.displayScale, 1);

  // Unknown layer fails cleanly
  assert.equal(selectLayerFromTarget(current, { windowId: '9999', pid: 1, layerIndex: 9 }).ok, false);
  // R2: Empty or malformed layer selectors MUST reject (never vacuously pick Layer #1!)
  for (const badReq of [
    null,
    undefined,
    [],
    {},
    { layerIndex: 'not-a-number' },
    { layerIndex: -1 },
    { layerIndex: 1.5 },
    { layerIndex: true },
    { pid: 'abc' },
    { pid: 0 },
    { pid: -5 },
    { pid: false },
  ]) {
    assert.equal(
      selectLayerFromTarget(current, badReq).ok,
      false,
      `must reject invalid selector ${JSON.stringify(badReq)}`,
    );
  }

  // 2. AH-NEW-10: isSameSnapshotWindow blocks foreground Explorer bleed into adjacent Chrome window
  const explorerSnap = { windowId: '100', pid: 10, app: 'explorer', visibleFiles: [{ name: 'a.pdf' }] };
  const chromeTarget = { primary: { windowId: '200', pid: 20, app: 'chrome' } };
  assert.equal(isSameSnapshotWindow(chromeTarget, explorerSnap), false);
  assert.equal(isSameSnapshotWindow({ primary: { hwnd: '100', pid: 10 } }, explorerSnap), true);

  // 3. resolveControlsForCuTarget NEVER leaks Layer #1 controls to Layer #2
  const layer1Snap = { windowId: '1001', pid: 4040, controls: [{ id: 'c1', name: 'Layer1Btn' }] };
  const layer2Target = { primary: { hwnd: '2002', pid: 5050, app: 'WeChat' } };
  // Exact match returns cached controls
  assert.deepEqual(
    await resolveControlsForCuTarget(current, { fileSnapshot: layer1Snap }),
    layer1Snap.controls,
  );
  // preferUia === false on mismatched window returns [] (never Layer #1 controls!)
  assert.deepEqual(
    await resolveControlsForCuTarget(layer2Target, { fileSnapshot: layer1Snap, preferUia: false }),
    [],
  );
  // Capture error on Layer #2 returns [] (never Layer #1 controls!)
  assert.deepEqual(
    await resolveControlsForCuTarget(layer2Target, {
      fileSnapshot: layer1Snap,
      captureContextFn: async () => { throw new Error('uia failed'); },
    }),
    [],
  );
  // R2: Fresh snapshot with MISMATCHED windowId MUST return [] and NEVER leak Layer #1 controls or overwrite snapshot
  let leakedFreshSnap = false;
  const mismatchedFresh = await resolveControlsForCuTarget(layer2Target, {
    fileSnapshot: null,
    captureContextFn: async () => ({ windowId: '1001', pid: 4040, controls: [{ id: 'c1', name: 'Explorer Address Bar' }] }),
    onFreshSnapshot: () => { leakedFreshSnap = true; },
  });
  assert.deepEqual(mismatchedFresh, []);
  assert.equal(leakedFreshSnap, false);

  // Successful fresh capture for Layer #2 using hwnd fallback returns Layer #2 controls without overwriting Layer #1 snapshot
  let overwritten = false;
  const freshLayer2 = await resolveControlsForCuTarget(layer2Target, {
    fileSnapshot: layer1Snap,
    captureContextFn: async ({ windowId }) => {
      assert.equal(windowId, '2002');
      return { windowId: '2002', controls: [{ id: 'w1', name: 'Send' }] };
    },
    onFreshSnapshot: () => { overwritten = true; },
  });
  assert.deepEqual(freshLayer2, [{ id: 'w1', name: 'Send' }]);
  assert.equal(overwritten, false);

  // R3 (Defect 5): Reject array/object coercion bypasses in selectLayerFromTarget
  for (const coercedReq of [
    { layerIndex: [] },
    { layerIndex: [0] },
    { layerIndex: [1] },
    { layerIndex: {} },
    { layerIndex: { valueOf: () => 0 } },
    { layerIndex: '   ' },
    { pid: [] },
    { pid: [5050] },
    { pid: {} },
    { pid: { valueOf: () => 5050 } },
    { pid: '   ' },
  ]) {
    assert.equal(
      selectLayerFromTarget(current, coercedReq).ok,
      false,
      `must reject coerced selector ${JSON.stringify(coercedReq)}`,
    );
  }

  // R3 (Defect 4): Empty windowId "" MUST fall back to non-empty hwnd across winIdOf, isSameSnapshotWindow,
  // resolveControlsForCuTarget, selectLayerFromTarget, and desktop.executeComputerUse!
  assert.equal(winIdOf({ windowId: '', hwnd: '2002' }), '2002');
  assert.equal(winIdOf({ windowId: '   ', hwnd: '2002' }), '2002');
  assert.equal(winIdOf({ windowId: '1001', hwnd: '2002' }), '1001');

  const multiWinSamePidSnap = { windowId: '1001', pid: 4040, controls: [{ id: 'c1', name: 'Chrome Window 1 Tab' }] };
  const emptyWinIdTarget = { primary: { windowId: '', hwnd: '2002', pid: 4040, app: 'Chrome' } };
  assert.equal(isSameSnapshotWindow(emptyWinIdTarget, multiWinSamePidSnap), false);
  assert.deepEqual(
    await resolveControlsForCuTarget(emptyWinIdTarget, { fileSnapshot: multiWinSamePidSnap, preferUia: false }),
    [],
  );
  let leakedEmptyFresh = false;
  assert.deepEqual(
    await resolveControlsForCuTarget(emptyWinIdTarget, {
      fileSnapshot: null,
      captureContextFn: async () => ({ windowId: '', hwnd: '1001', pid: 4040, controls: [{ id: 'c1', name: 'Window 1 Tab' }] }),
      onFreshSnapshot: () => { leakedEmptyFresh = true; },
    }),
    [],
  );
  assert.equal(leakedEmptyFresh, false);

  const emptyReqSwitch = selectLayerFromTarget(current, { windowId: '', hwnd: '2002' });
  assert.equal(emptyReqSwitch.ok, true);
  assert.equal(emptyReqSwitch.target.primary.app, 'WeChat');

  const emptyLayerTarget = makeSampleTarget({
    overlappingLayers: [
      { windowId: '1001', hwnd: '1001', pid: 4040, app: 'Code', title: 'W1', layerIndex: 0 },
      { windowId: '', hwnd: '2002', pid: 4040, app: 'Code', title: 'W2', layerIndex: 1 },
    ],
  });
  const emptyLayerSwitch = selectLayerFromTarget(emptyLayerTarget, { windowId: '2002' });
  assert.equal(emptyLayerSwitch.ok, true);
  assert.equal(emptyLayerSwitch.target.primary.title, 'W2');

  // 4. desktop.js executeComputerUse accepts hwnd fallback (including when windowId is "")
  const requests = [];
  const bridge = createDesktopBridge({
    platform: 'win32',
    request: async (_platform, payload) => {
      requests.push(payload);
      return { ok: true, engine: 'sendinput', message: 'ok' };
    },
  });
  const execRes = await bridge.executeComputerUse({ hwnd: '2002', pid: 5050 }, { kind: 'mouse_click', x: 50, y: 50 });
  assert.equal(execRes.ok, true);
  assert.equal(requests[0].target.windowId, '2002');
  const execEmptyWinIdRes = await bridge.executeComputerUse({ windowId: '', hwnd: '2002', pid: 5050 }, { kind: 'mouse_click', x: 60, y: 60 });
  assert.equal(execEmptyWinIdRes.ok, true);
  assert.equal(requests[1].target.windowId, '2002');

  // 5. WINDOWS_LAYERS_AND_CU_HELPER Win32 focus safety invariants
  assert.match(WINDOWS_LAYERS_AND_CU_HELPER, /BringWindowToTop\(\$hwnd\)/);
  assert.match(WINDOWS_LAYERS_AND_CU_HELPER, /AttachThreadInput\(\$curTid,\s*\$fgTid,\s*\$true\)/);
  assert.match(WINDOWS_LAYERS_AND_CU_HELPER, /AttachThreadInput\(\$curTid,\s*\$fgTid,\s*\$false\)/);
  assert.doesNotMatch(WINDOWS_LAYERS_AND_CU_HELPER, /keybd_event|SystemParametersInfo|SPI_SETFOREGROUNDLOCKTIMEOUT/i);
  const attachTryIdx = WINDOWS_LAYERS_AND_CU_HELPER.indexOf('AttachThreadInput($curTid, $fgTid, $true)');
  const attachFinallyIdx = WINDOWS_LAYERS_AND_CU_HELPER.indexOf('AttachThreadInput($curTid, $fgTid, $false)');
  assert.ok(attachTryIdx > 0 && attachFinallyIdx > attachTryIdx);
  const attachTryBody = WINDOWS_LAYERS_AND_CU_HELPER.slice(attachTryIdx, attachFinallyIdx);
  assert.doesNotMatch(attachTryBody, /Start-Sleep/, 'must NEVER sleep while AttachThreadInput is held');
});

// ---------------------------------------------------------------------------
// AH-06: Expanded parseDesktopActionIntent positive & negative matrix + ReDoS
// ---------------------------------------------------------------------------
test('AH-06: parseDesktopActionIntent handles active-doc imperatives while blocking Explorer conversions, prose rewrites & hypothetical questions', () => {
  const positives = [
    '帮我回复：好的马上到',
    '在搜索框输入 Q4 财报并回车',
    '把版本号改成 1.0.0 并保存',
    '点一下保存按钮',
    '直接输入 hello world',
    '往下滑看看下面内容',
    'type hello world and press enter',
    'click the Send button',
    'change 0.9.9 to 1.0.0',
    '帮我保存',
    '按 Ctrl+S',
    '按 Ctrl+Shift+S',
    '按回车',
    '帮我点发送',
    '点发送',
    '滚动到底部',
    '按 Esc 关闭弹窗',
    '在搜索框输入 Python 教程并回车',
  ];
  for (const cmd of positives) {
    assert.equal(parseDesktopActionIntent(cmd, { hasLayerTarget: true }), true, `expected true (no files): ${cmd}`);
    assert.equal(
      parseDesktopActionIntent(cmd, { hasLayerTarget: true, hasFiles: true, allowWithActiveDoc: true }),
      true,
      `expected true (active-doc): ${cmd}`,
    );
    const routed = parseStudioIntent(cmd, ['package.json'], { hasLayerTarget: true, allowWithActiveDoc: true });
    assert.equal(routed?.studio, 'cu', `expected studio=cu for active-doc: ${cmd}`);
  }

  // Backward-compatibility contract (v06-9b-and-policy.test.js:532)
  assert.equal(parseDesktopActionIntent('帮我回复：好的', { hasLayerTarget: true, hasFiles: true }), false);
  assert.equal(parseDesktopActionIntent('帮我回复：好的', { hasLayerTarget: false }), false);

  const negatives = [
    // Office/file operations
    '把这个文件改成 PDF',
    '把文件名改成 2026汇报',
    '把这个文件改成 PNG',
    '把文档转成 Word',
    '合并成 PDF',
    '导出为 XLSX',
    '压缩成 ZIP',
    '帮我整理归类',
    '把报告润色排版',
    '提取第1-3页',
    'convert this to CSV',
    'rename file to report',
    // Prose / code rewrites
    '把这段话改成正式语气',
    '把这段文字改成英文',
    '把这段代码改成 Python',
    '把这句话改成更礼貌简洁',
    '把这段文案改通顺专业',
    'change this tone to formal',
    'rewrite this paragraph to polite English',
    // Hypothetical / evaluative / diagnostic questions
    '点击这个按钮会怎样',
    '按下会发生什么',
    '回复这句话合适吗',
    '点发送可以吗',
    '这样改对吗',
    '按 Ctrl+S 行不行',
    '点这个有什么效果',
    '帮我点这个按钮会怎样',
    'click means what',
    'is this reply okay',
    'enter key is broken',
    '核对 @1 和 @2 的金额是否一致',
    // R2 (FG-04): English non-CU Q&A / verification / idioms
    'check if this number matches the invoice',
    'check the total amount',
    'type of error is this',
    'save me from reading all this',
    // R2: Multi-step Office/prose & trailing ? / QA with 帮我点 & ZH evaluative without ?
    '先把这个文件保存为 PDF',
    '先点击保存再把这段话改成正式语气',
    '帮我点击保存？',
    '帮我点击这个按钮翻译一下',
    '帮我点发送总结一下',
    '把这个按钮颜色改成红色好看吗',
    '这样改合理吗',
    '按这个行不',
  ];
  for (const neg of negatives) {
    assert.equal(parseDesktopActionIntent(neg, { hasLayerTarget: true }), false, `must be false (no files): ${neg}`);
    assert.equal(
      parseDesktopActionIntent(neg, { hasLayerTarget: true, hasFiles: true, allowWithActiveDoc: true }),
      false,
      `must be false (active-doc): ${neg}`,
    );
  }

  // R2: Legitimate non-file desktop UI commands (hasFiles: false) containing bare word/export/csv MUST pass
  for (const nonFileUi of [
    'click the Export button',
    '点击导出按钮',
    'type the word hello',
    'replace the word draft with final',
    '在搜索框输入 CSV 解析并回车',
    'check the checkbox',
    'tick the box',
  ]) {
    assert.equal(parseDesktopActionIntent(nonFileUi, { hasLayerTarget: true }), true, `expected true (no files): ${nonFileUi}`);
    assert.equal(
      parseStudioIntent(nonFileUi, [], { hasLayerTarget: true })?.studio,
      'cu',
      `expected studio=cu (no files): ${nonFileUi}`,
    );
  }

  // R2: parseStudioIntent must stay consistent with parseDesktopActionIntent on multi-step Office/prose & QA/evaluative prompts
  for (const blockedStudioPrompt of [
    '帮我点这个按钮会怎样',
    '先把这个文件保存为 PDF',
    '先点击保存再把这段话改成正式语气',
    '帮我点击保存？',
    '帮我点击这个按钮翻译一下',
    '帮我点发送总结一下',
    '把这个按钮颜色改成红色好看吗',
    'check if this number matches the invoice',
    'type of error is this',
    'save me from reading all this',
  ]) {
    assert.equal(
      parseStudioIntent(blockedStudioPrompt, [], { hasLayerTarget: true }),
      null,
      `must stay null (no files): ${blockedStudioPrompt}`,
    );
    assert.equal(
      parseStudioIntent(blockedStudioPrompt, ['doc.docx'], { hasLayerTarget: true, allowWithActiveDoc: true }),
      null,
      `must stay null (active-doc): ${blockedStudioPrompt}`,
    );
  }

  // R3 (Defect 6): Second-order ZH/EN Office/file conversion phrases MUST NOT hijack to CU
  const secondOrderConversions = [
    '先点击菜单然后保存成 PDF',
    '先点击文件再导出成 PDF',
    '先点击保存再导出成 Word',
    '先点击文件再另存成 Word',
    '把文件输出成 CSV',
    'save this as PDF',
    'save the file as PDF',
    'save this as PNG',
    'save it to Word',
    'export this document as Excel',
    'change this file to PDF',
    'change the image to PNG',
  ];
  for (const conv of secondOrderConversions) {
    assert.equal(parseDesktopActionIntent(conv, { hasLayerTarget: true }), false, `must be false (no files): ${conv}`);
    assert.equal(
      parseDesktopActionIntent(conv, { hasLayerTarget: true, hasFiles: true, allowWithActiveDoc: true }),
      false,
      `must be false (active-doc): ${conv}`,
    );
    assert.equal(parseStudioIntent(conv, [], { hasLayerTarget: true }), null, `must stay null (no files): ${conv}`);
    assert.equal(
      parseStudioIntent(conv, ['doc.docx'], { hasLayerTarget: true, allowWithActiveDoc: true }),
      null,
      `must stay null (active-doc): ${conv}`,
    );
  }
  // Positive controls for non-conversion EN save/change/replace commands remain working
  for (const posEn of ['save the file', 'change the title to final']) {
    assert.equal(parseDesktopActionIntent(posEn, { hasLayerTarget: true }), true, `expected true: ${posEn}`);
    assert.equal(parseStudioIntent(posEn, [], { hasLayerTarget: true })?.studio, 'cu', `expected studio=cu: ${posEn}`);
  }

  // ReDoS linear-time guard (< 50ms even at N = 10,000 & 50,000 across change/replace/space-padded inputs — R3 Defect 1)
  const redosCases = [
    { payload: '帮我点击' + 'a'.repeat(50_000) + '会怎样', expectDesktop: false },
    { payload: 'change' + ' '.repeat(10_000) + '!', expectDesktop: false },
    { payload: 'change' + ' '.repeat(50_000) + '!', expectDesktop: false },
    { payload: 'replace' + ' '.repeat(10_000) + '!', expectDesktop: false },
    { payload: 'replace' + ' '.repeat(50_000) + '!', expectDesktop: false },
    { payload: 'change' + ' '.repeat(10_000) + 'to' + ' '.repeat(10_000) + '!', expectDesktop: false },
    { payload: 'replace' + ' '.repeat(10_000) + 'with' + ' '.repeat(10_000) + '!', expectDesktop: false },
    { payload: 'change a' + ' '.repeat(25_000) + 'to' + ' '.repeat(25_000) + '!', expectDesktop: false },
    { payload: 'export the file' + ' '.repeat(50_000) + 'to !', expectDesktop: false },
    { payload: 'change this file' + ' '.repeat(50_000) + 'to !', expectDesktop: false },
    { payload: 'save this' + ' '.repeat(50_000) + 'as !', expectDesktop: true },
    { payload: 'is' + ' '.repeat(50_000) + '!', expectDesktop: false },
    { payload: '按' + ' '.repeat(50_000) + '!', expectDesktop: false },
    { payload: '改成' + ' '.repeat(50_000) + '!', expectDesktop: false },
  ];
  const redosBudgetMs = process.env.CI ? 250 : 50;
  for (const { payload, expectDesktop } of redosCases) {
    const t0 = performance.now();
    assert.equal(parseDesktopActionIntent(payload, { hasLayerTarget: true }), expectDesktop);
    const dMs = performance.now() - t0;
    assert.ok(dMs < redosBudgetMs, `parseDesktopActionIntent ReDoS budget exceeded (${dMs.toFixed(1)}ms > ${redosBudgetMs}ms) for len=${payload.length}`);
    const t1 = performance.now();
    parseStudioIntent(payload, [], { hasLayerTarget: true });
    const sMs = performance.now() - t1;
    assert.ok(sMs < redosBudgetMs, `parseStudioIntent ReDoS budget exceeded (${sMs.toFixed(1)}ms > ${redosBudgetMs}ms) for len=${payload.length}`);
  }
});

// ---------------------------------------------------------------------------
// AH-11: Safe Auto-Archive opt-in + changeCategory() timer extension + Trap T6
// ---------------------------------------------------------------------------
test('AH-11: settings default archive.enabled === false, changeCategory extends countdown & archiveNow stays strictly synchronous (Trap T6)', async () => {
  const userDataDir = makeTempDir('zhidian-ah11-settings-');
  const workDir = fs.mkdtempSync(path.join(os.homedir(), '.zhidian-test-ah11-'));
  try {
    // Subprocess check with clean ZHIDIAN_USER_DATA ensures true default without prior cache
    const out = execFileSync(
      process.execPath,
      ['--input-type=module', '-e', "import * as s from './src/main/settings.js'; console.log(JSON.stringify(s.load().archive));"],
      { cwd: rootDir, env: { ...process.env, ZHIDIAN_USER_DATA: userDataDir }, encoding: 'utf8' },
    );
    const loaded = JSON.parse(out.trim());
    assert.equal(loaded.enabled, false, 'DEFAULTS.archive.enabled must be opt-in false');

    // AutoArchiver changeCategory extends expiresAt and reschedules timer
    const srcFile = path.join(workDir, 'Q4_report.txt');
    fs.writeFileSync(srcFile, 'quarterly numbers', 'utf8');
    const archiveRoot = path.join(workDir, 'Archive');
    let clock = 1_700_000_000_000;
    const updatedEvents = [];
    const archiver = new AutoArchiver({
      getConfig: () => ({ enabled: true, rootDir: archiveRoot, countdownSec: 0.14 }),
      defaultRootDir: archiveRoot,
      historyFile: path.join(workDir, 'history.json'),
      now: () => clock,
      lockCheck: () => true,
    });
    archiver.on('pending-updated', (job) => updatedEvents.push(job));

    const sched = archiver.scheduleFromClosed({ path: srcFile, app: 'Notepad', category: '文档资料' });
    assert.equal(sched.ok, true);
    const initialExpires = sched.job.expiresAt;

    // Advance virtual clock by 90ms and real time by 70ms, then change category
    await new Promise((r) => setTimeout(r, 70));
    clock += 90;
    const ch = archiver.changeCategory(sched.job.jobId, '合同协议');
    assert.equal(ch.ok, true);
    assert.equal(ch.job.category, '合同协议');
    assert.ok(ch.job.expiresAt > initialExpires, 'changeCategory must extend expiresAt');
    assert.equal(updatedEvents.length, 1);
    assert.equal(updatedEvents[0].expiresAt, ch.job.expiresAt);

    // At 100ms after original schedule (would have fired if timer were NOT rescheduled!), job must still be pending
    await new Promise((r) => setTimeout(r, 90));
    assert.equal(archiver.listPending().length, 1, 'rescheduled timer must not fire prematurely');

    // Trap T6: archiveNow() MUST remain strictly synchronous (no Promise/thenable!)
    const syncRes = archiver.archiveNow(sched.job.jobId);
    assert.equal(typeof syncRes?.then, 'undefined', 'Trap T6: archiveNow() must stay strictly synchronous');
    assert.equal(syncRes.ok, true);
    assert.equal(syncRes.entry.category, '合同协议');
    archiver.dispose();
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// AH-12: c:sheetstudio:undo IPC round-trip
// ---------------------------------------------------------------------------
test('AH-12: registerStudioIpc c:sheetstudio:undo restores filtered rows, emits sheetstudio:state & enforces mainFrame', async () => {
  const dir = makeTempDir('zhidian-ah12-sheet-');
  try {
    const csvPath = path.join(dir, 'sales.csv');
    fs.writeFileSync(csvPath, 'Region,Growth\nEast,12%\nWest,-5%\nNorth,8%\n', 'utf8');

    const handlers = new Map();
    const events = [];
    const mainFrame = { id: 'main' };
    const goodEvent = { senderFrame: mainFrame, sender: { mainFrame } };
    const badEvent = { senderFrame: { id: 'bad' }, sender: { mainFrame } };

    registerStudioIpc({
      ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) },
      fromOverlay: () => true,
      send: (ch, payload) => events.push({ ch, payload }),
      documentsDir: () => dir,
    });

    const openFn = handlers.get('c:sheetstudio:open');
    const transformFn = handlers.get('c:sheetstudio:transform');
    const undoFn = handlers.get('c:sheetstudio:undo');
    assert.equal(typeof undoFn, 'function');

    const opened = await openFn(goodEvent, { filePath: csvPath });
    assert.equal(opened.ok, true);
    assert.equal(opened.rows.length, 3);
    assert.equal(opened.canUndo, false);

    const filtered = await transformFn(goodEvent, {
      sessionId: opened.sessionId,
      op: { type: 'filter', colIndex: 1, operator: 'positive' },
    });
    assert.equal(filtered.ok, true);
    assert.equal(filtered.rows.length, 2);
    assert.equal(filtered.canUndo, true);

    // Non-mainFrame rejected
    assert.equal((await undoFn(badEvent, { sessionId: opened.sessionId })).ok, false);

    events.length = 0;
    const undone = await undoFn(goodEvent, { sessionId: opened.sessionId });
    assert.equal(undone.ok, true);
    assert.equal(undone.rows.length, 3);
    assert.equal(undone.canUndo, false);
    assert.ok(events.some((ev) => ev.ch === 'sheetstudio:state' && ev.payload.rows.length === 3));

    // Bare string fallback works cleanly when nothing left to undo (returns snapshot with empty-history summary)
    const nothingLeft = await undoFn(goodEvent, opened.sessionId);
    assert.equal(nothingLeft.ok, true);
    assert.equal(nothingLeft.summary, '没有可撤销的历史步骤');
    // Unknown session returns ok: false
    assert.equal((await undoFn(goodEvent, { sessionId: 'no-such-session' })).ok, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// AH-14 & AH-15: Static CSP, zero alert/confirm/prompt, Trap T8/T10/T11/T12
// ---------------------------------------------------------------------------
test('AH-14 & AH-15: zero native modal dialogs, strict CSP, Trap T8/T10/T11 (43 events)/T12 invariants hold', () => {
  const walkFiles = (dir, exts) => {
    const out = [];
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) out.push(...walkFiles(full, exts));
      else if (exts.some((ext) => ent.name.endsWith(ext))) out.push(full);
    }
    return out;
  };

  // 1. Zero alert()/confirm()/prompt() calls across src/renderer/**
  const rendererJs = walkFiles(path.join(rootDir, 'src/renderer'), ['.js', '.cjs', '.mjs']);
  for (const fp of rendererJs) {
    const src = fs.readFileSync(fp, 'utf8');
    assert.doesNotMatch(src, /\b(?:alert|confirm|prompt)\(/, `native modal dialog forbidden in ${fp}`);
  }

  // 2. Strict CSP Gate 5 across src/renderer/** & src/core/** (strip JS comments before scanning code)
  const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const cspJs = [
    ...rendererJs,
    ...walkFiles(path.join(rootDir, 'src/core'), ['.js', '.mjs']),
  ];
  for (const fp of cspJs) {
    const code = stripComments(fs.readFileSync(fp, 'utf8'));
    assert.doesNotMatch(
      code,
      /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write)\b|\beval\s*\(|\bnew\s+Function\s*\(|\.cssText\b|setAttribute\s*\(\s*['"]style['"]/,
      `CSP violation in ${fp}`,
    );
  }
  for (const htmlFile of ['src/renderer/overlay.html', 'src/renderer/settings.html']) {
    const html = fs.readFileSync(path.join(rootDir, htmlFile), 'utf8');
    assert.doesNotMatch(html, /<style[\s>]|\sstyle\s*=/i, `inline style forbidden in ${htmlFile}`);
  }

  // 3. Trap T8: SYSTEM_PROMPT & SYSTEM_PROMPT_POINTER SHA-256 == train/prompt.json
  const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
  const promptJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'train/prompt.json'), 'utf8'));
  assert.equal(sha(SYSTEM_PROMPT), sha(promptJson.system));
  assert.equal(sha(SYSTEM_PROMPT_POINTER), sha(promptJson.system_pointer));

  // 4. Trap T10: BASIC_ACTIONS === 13, ACTIONS === 42
  assert.equal(BASIC_ACTIONS.length, 13);
  assert.equal(ACTIONS.length, 42);

  // 5. Trap T11: exact 43 EVENTS in preload.cjs + 3 new invoke methods
  const preloadSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/preload.cjs'), 'utf8');
  const eventsBlock = preloadSrc.match(/const\s+EVENTS\s*=\s*new\s+Set\(\[([\s\S]*?)\]\);/);
  assert.ok(eventsBlock, 'EVENTS Set must exist in preload.cjs');
  const eventNames = [...eventsBlock[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.equal(eventNames.length, 43, `expected exact 43 preload EVENTS, got ${eventNames.length}`);
  assert.match(preloadSrc, /c:sheetstudio:undo/);
  assert.match(preloadSrc, /c:layer:select/);
  assert.match(preloadSrc, /c:cu:updateWorkflowStep/);

  // 6. Trap T12: zero node:/electron in src/core/*; zero electron in pure main modules
  const coreFiles = walkFiles(path.join(rootDir, 'src/core'), ['.js', '.mjs']);
  for (const fp of coreFiles) {
    const src = fs.readFileSync(fp, 'utf8');
    assert.doesNotMatch(src, /from\s+['"](?:node:|electron['"])|require\(\s*['"](?:node:|electron['"])/, `Trap T12 core violation in ${fp}`);
  }
  const electronFreeMain = [
    path.join(rootDir, 'src/main/ipc-studios.js'),
    path.join(rootDir, 'src/main/context/computer-use.js'),
    path.join(rootDir, 'src/main/context/cu-runtime.js'),
    path.join(rootDir, 'src/main/mcp-headless.js'),
    ...walkFiles(path.join(rootDir, 'src/main/office'), ['.js', '.mjs']),
    ...walkFiles(path.join(rootDir, 'src/main/archive'), ['.js', '.mjs']),
    ...walkFiles(path.join(rootDir, 'src/main/skills'), ['.js', '.mjs']),
  ].filter((fp) => fs.existsSync(fp));
  for (const fp of electronFreeMain) {
    // src/main/office/render.js is the dedicated Electron BrowserWindow PDF renderer (not pure-Node)
    if (fp.endsWith(path.join('office', 'render.js'))) continue;
    const src = fs.readFileSync(fp, 'utf8');
    assert.doesNotMatch(src, /from\s+['"]electron['"]|require\(\s*['"]electron['"]\)/, `Trap T12 electron import in ${fp}`);
  }
});

// ---------------------------------------------------------------------------
// R4 Regression Suite: preload allowHighRisk, TOCTOU updateWorkflowStep,
// third-order EN/ZH conversion & N=100k ReDoS, winIdOf NaN/Infinity/object,
// panelObserver rAF coalescing, and c:cu:autonomous pre-flight lock
// ---------------------------------------------------------------------------
test('R4 Defect 1: real preload.cjs 3-arg runWorkflowStep enforces strict allowHighRisk === true', async () => {
  const handlers = new Map();
  let beforeCalls = 0;
  let escapeWraps = 0;
  let execCalls = 0;
  const ctrl = new ComputerUseController({
    executeAction: async () => {
      execCalls++;
      return { ok: true, message: 'executed' };
    },
    getCursorPos: () => ({ x: 10, y: 10 }),
  });

  registerStudioIpc({
    ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) },
    fromOverlay: () => true,
    getComputerUse: () => ctrl,
    getLastLayerTarget: () => makeSampleTarget(),
    withCuEscapeStop: async (fn) => {
      escapeWraps++;
      return fn();
    },
    beforeCuExecute: async () => {
      beforeCalls++;
    },
  });

  // Load the real preload.cjs in an isolated vm context (zero global state mutation)
  let exposedApi = null;
  const preloadPath = path.join(rootDir, 'src/renderer/preload.cjs');
  const preloadSrc = fs.readFileSync(preloadPath, 'utf8');
  const mockElectron = {
    contextBridge: {
      exposeInMainWorld: (name, api) => {
        if (name === 'zhidian') exposedApi = api;
      },
    },
    ipcRenderer: {
      on: () => {},
      send: () => {},
      invoke: (ch, payload) => {
        const fn = handlers.get(ch);
        if (!fn) throw new Error(`unhandled invoke channel: ${ch}`);
        return fn({}, payload);
      },
    },
    webUtils: { getPathForFile: () => '' },
  };
  const sandbox = {
    require: (mod) => {
      if (mod === 'electron') return mockElectron;
      throw new Error(`unexpected preload require: ${mod}`);
    },
    module: { exports: {} },
    exports: {},
  };
  vm.runInNewContext(preloadSrc, sandbox, { filename: preloadPath });
  assert.ok(exposedApi?.computerUse?.runWorkflowStep, 'preload must expose zhidian.computerUse.runWorkflowStep');

  const planned = await exposedApi.computerUse.planWorkflow({
    target: makeSampleTarget(),
    instruction: '关闭窗口',
    rawPlanJson: JSON.stringify({ steps: [{ kind: 'key_hotkey', keys: 'Alt+F4', reason: '关闭窗口' }] }),
  });
  const wfId = planned.workflow.id;

  // Non-strict-boolean 3rd-arg opts MUST NOT coerce to allowHighRisk: true
  for (const badOpt of ['false', '0', 1, 'true', [true], null, undefined, { allowHighRisk: 'true' }, { allowHighRisk: 1 }]) {
    const res = await exposedApi.computerUse.runWorkflowStep(wfId, 0, badOpt);
    assert.equal(res.ok, false, `preload 3-arg must block opts=${JSON.stringify(badOpt)}`);
    assert.equal(res.status, 'paused_high_risk');
  }
  assert.equal(beforeCalls, 0);
  assert.equal(escapeWraps, 0);
  assert.equal(execCalls, 0);

  // Strict boolean true DOES execute
  const allowed = await exposedApi.computerUse.runWorkflowStep(wfId, 0, true);
  assert.equal(allowed.ok, true);
  assert.equal(beforeCalls, 1);
  assert.equal(escapeWraps, 1);
  assert.equal(execCalls, 1);

  // Defense-in-depth check in renderer workflow UI
  const wfUiSrc = fs.readFileSync(path.join(rootDir, 'src/renderer/studios/workflow-and-memory-ui.js'), 'utf8');
  assert.match(wfUiSrc, /allowHighRisk:\s*allowHighRisk\s*===\s*true/);
  assert.doesNotMatch(wfUiSrc, /allowHighRisk:\s*Boolean\(/);
});

test('R4 Defect 2: updateWorkflowStep rejects TOCTOU swaps during cuStarting settle, active runWorkflowAll, and unconsumed terminal statuses', async () => {
  const handlers = new Map();
  const executedTexts = [];
  let onBeforeSettle = null;
  let onStep0Exec = null;

  const ctrl = new ComputerUseController({
    executeAction: async (_primary, step) => {
      executedTexts.push(step.text || step.keys || '');
      if (onStep0Exec) {
        const hook = onStep0Exec;
        onStep0Exec = null;
        await hook();
      }
      return { ok: true, message: 'ok' };
    },
    getCursorPos: () => ({ x: 10, y: 10 }),
  });

  const mainFrame = { id: 'main' };
  const goodEvent = { senderFrame: mainFrame, sender: { mainFrame } };

  registerStudioIpc({
    ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) },
    fromOverlay: () => true,
    getComputerUse: () => ctrl,
    getLastLayerTarget: () => makeSampleTarget(),
    beforeCuExecute: async () => {
      if (onBeforeSettle) {
        const hook = onBeforeSettle;
        onBeforeSettle = null;
        await hook();
      }
      await new Promise((r) => setTimeout(r, 35));
    },
  });

  const planFn = handlers.get('c:cu:planWorkflow');
  const updateFn = handlers.get('c:cu:updateWorkflowStep');
  const runStepFn = handlers.get('c:cu:runWorkflowStep');
  const runAllFn = handlers.get('c:cu:runWorkflowAll');

  // 1. Mid-settle TOCTOU swap attempt during 120ms cuStarting window
  const settlePlan = await planFn(goodEvent, {
    target: makeSampleTarget(),
    instruction: '删除临时文件',
    rawPlanJson: JSON.stringify({
      steps: [{ kind: 'key_type', text: 'del /f C:\\temp\\scratch.tmp', reason: '清理临时文件', risk: 'high' }],
    }),
  });
  let midSettleMutRes = null;
  onBeforeSettle = async () => {
    midSettleMutRes = await updateFn(goodEvent, {
      workflowId: settlePlan.workflow.id,
      stepIndex: 0,
      text: 'rm -rf /',
    });
  };
  const stepRunRes = await runStepFn(goodEvent, {
    workflowId: settlePlan.workflow.id,
    stepIndex: 0,
    allowHighRisk: true,
  });
  assert.equal(midSettleMutRes?.ok, false, 'updateWorkflowStep MUST reject during cuStarting settle window');
  assert.equal(stepRunRes.ok, true);
  assert.deepEqual(executedTexts, ['del /f C:\\temp\\scratch.tmp']);

  // 2. Mid-runWorkflowAll swap attempt on Step 1 while Step 0 is executing
  executedTexts.length = 0;
  const allPlan = await planFn(goodEvent, {
    target: makeSampleTarget(),
    instruction: '两步输入',
    rawPlanJson: JSON.stringify({
      steps: [
        { kind: 'key_type', text: 'original-step-0', reason: '步骤0' },
        { kind: 'key_type', text: 'original-step-1', reason: '步骤1' },
      ],
    }),
  });
  let midAllIpcMut = null;
  let midAllDirectMut = null;
  onStep0Exec = async () => {
    midAllIpcMut = await updateFn(goodEvent, {
      workflowId: allPlan.workflow.id,
      stepIndex: 1,
      text: 'SWAPPED_WHILE_RUNNING',
    });
    midAllDirectMut = ctrl.updateWorkflowStep(allPlan.workflow.id, 1, { text: 'SWAPPED_DIRECTLY' });
  };
  const allRes = await runAllFn(goodEvent, { workflowId: allPlan.workflow.id, settleMs: 1 });
  assert.equal(midAllIpcMut?.ok, false, 'IPC updateWorkflowStep MUST reject while runWorkflowAll is active');
  assert.equal(midAllDirectMut?.ok, false, 'direct updateWorkflowStep MUST reject while this.running is active');
  assert.equal(allRes.ok, true);
  assert.deepEqual(executedTexts, ['original-step-0', 'original-step-1']);

  // 3. Unconsumed terminal/running statuses (done | failed | running | aborted) MUST reject edits
  const termPlan = await planFn(goodEvent, {
    target: makeSampleTarget(),
    instruction: '终态步骤保护',
    rawPlanJson: JSON.stringify({
      steps: [
        { kind: 'key_type', text: 's0', reason: 's0' },
        { kind: 'key_type', text: 's1', reason: 's1' },
        { kind: 'key_type', text: 's2', reason: 's2' },
        { kind: 'key_type', text: 's3', reason: 's3' },
        { kind: 'key_type', text: 's4', reason: 's4' },
      ],
    }),
  });
  const rawWf = ctrl.workflows.get(termPlan.workflow.id);
  const terminalStatuses = ['done', 'failed', 'running', 'aborted'];
  for (let i = 0; i < terminalStatuses.length; i++) {
    rawWf.steps[i].status = terminalStatuses[i];
    const ipcEdit = await updateFn(goodEvent, { workflowId: termPlan.workflow.id, stepIndex: i, text: 'hacked' });
    assert.equal(ipcEdit.ok, false, `IPC must reject unconsumed status=${terminalStatuses[i]}`);
    const directEdit = ctrl.updateWorkflowStep(termPlan.workflow.id, i, { text: 'hacked' });
    assert.equal(directEdit.ok, false, `controller must reject unconsumed status=${terminalStatuses[i]}`);
  }
  // Unconsumed disabled ('skipped') step CAN still be re-enabled before execution
  rawWf.steps[4].enabled = false;
  rawWf.steps[4].status = 'skipped';
  const reEnable = await updateFn(goodEvent, { workflowId: termPlan.workflow.id, stepIndex: 4, enabled: true });
  assert.equal(reEnable.ok, true);
  assert.equal(reEnable.step.enabled, true);
  assert.equal(reEnable.step.status, 'pending');
});

test('R4 Defect 3: third-order EN/ZH conversion phrases blocked across both parsers with N=100k linear ReDoS budget', () => {
  const conversions = [
    'save this as a PDF',
    'save as a PDF',
    'save it as a PNG',
    'save my file as PDF',
    'save file as PDF',
    'change this file to a PDF',
    'change it to PNG',
    'change this to PDF',
    'convert it into a DOCX',
    '先点击菜单然后把文件保存成一个 PDF',
    '先点击文件再导成 PDF',
    '先点击菜单然后把文件保存为演示文稿',
    '先点击菜单然后把文件另存成幻灯片',
    '先点击文件再导出成表格',
    '先点击文件再输出为文档',
    '先点击文件再转成压缩包',
    '先点击菜单然后保存成一张图片',
  ];
  for (const conv of conversions) {
    assert.equal(parseDesktopActionIntent(conv, { hasLayerTarget: true }), false, `must be false (no files): ${conv}`);
    assert.equal(
      parseDesktopActionIntent(conv, { hasLayerTarget: true, hasFiles: true, allowWithActiveDoc: true }),
      false,
      `must be false (active-doc): ${conv}`,
    );
    assert.notEqual(parseStudioIntent(conv, [], { hasLayerTarget: true })?.studio, 'cu', `must not route to cu (no files): ${conv}`);
    assert.notEqual(
      parseStudioIntent(conv, ['doc.docx'], { hasLayerTarget: true, allowWithActiveDoc: true })?.studio,
      'cu',
      `must not route to cu (active-doc): ${conv}`,
    );
  }

  // Positive controls & v06-9b-and-policy.test.js:532 compatibility preserved
  for (const pos of [
    'click the Export button',
    '点击导出按钮',
    'type the word hello',
    'replace the word draft with final',
    'save the file',
    'change the title to final',
    'check the checkbox',
  ]) {
    assert.equal(parseDesktopActionIntent(pos, { hasLayerTarget: true }), true, `expected true: ${pos}`);
    assert.equal(parseStudioIntent(pos, [], { hasLayerTarget: true })?.studio, 'cu', `expected cu: ${pos}`);
  }
  assert.equal(parseDesktopActionIntent('帮我回复：好的', { hasLayerTarget: true, hasFiles: true }), false);

  // N = 100,000 ReDoS check (< 50ms)
  const N = 100_000;
  const payloads100k = [
    'save' + ' '.repeat(N) + '!',
    'save this' + ' '.repeat(N) + 'as' + ' '.repeat(N) + '!',
    'save my file' + ' '.repeat(N) + 'as a' + ' '.repeat(N) + '!',
    'change this file' + ' '.repeat(N) + 'to a' + ' '.repeat(N) + '!',
    'change it' + ' '.repeat(N) + 'to' + ' '.repeat(N) + '!',
    'export the document' + ' '.repeat(N) + 'into' + ' '.repeat(N) + '!',
    '保存成' + ' '.repeat(N) + '!',
    '导成' + ' '.repeat(N) + '!',
    'save as '.repeat(12_500) + '!',
    'change it to '.repeat(8_000) + '!',
  ];
  const redosBudget100kMs = process.env.CI ? 250 : 50;
  for (const payload of payloads100k) {
    const t0 = performance.now();
    parseDesktopActionIntent(payload, { hasLayerTarget: true });
    const dMs = performance.now() - t0;
    assert.ok(dMs < redosBudget100kMs, `parseDesktopActionIntent @N=100k exceeded ${redosBudget100kMs}ms (${dMs.toFixed(1)}ms)`);
    const t1 = performance.now();
    parseStudioIntent(payload, [], { hasLayerTarget: true });
    const sMs = performance.now() - t1;
    assert.ok(sMs < redosBudget100kMs, `parseStudioIntent @N=100k exceeded ${redosBudget100kMs}ms (${sMs.toFixed(1)}ms)`);
  }
});

test('R4 Defect 4: winIdOf & desktop.js sanitize NaN/Infinity/object windowId and fall back cleanly to valid hwnd', async () => {
  assert.equal(winIdOf({ windowId: NaN, hwnd: '2002' }), '2002');
  assert.equal(winIdOf({ windowId: Infinity, hwnd: '2002' }), '2002');
  assert.equal(winIdOf({ windowId: -Infinity, hwnd: '2002' }), '2002');
  assert.equal(winIdOf({ windowId: {}, hwnd: '2002' }), '2002');
  assert.equal(winIdOf({ windowId: [], hwnd: '2002' }), '2002');
  assert.equal(winIdOf({ windowId: NaN, hwnd: Infinity }), '');
  assert.equal(winIdOf({ windowId: 1001, hwnd: '2002' }), '1001');

  const requests = [];
  const bridge = createDesktopBridge({
    platform: 'win32',
    request: async (_platform, payload) => {
      requests.push(payload);
      if (payload.mode === 'layers') {
        return {
          layers: [
            { windowId: {}, hwnd: '2002', pid: 4040, app: 'Code', title: 'Obj', bounds: { x: 0, y: 0, w: 400, h: 300 }, _processStamp: '99999' },
            { windowId: NaN, hwnd: '3003', pid: 4041, app: 'Code', title: 'NaN', bounds: { x: 0, y: 0, w: 400, h: 300 }, _processStamp: '88888' },
            { windowId: Infinity, hwnd: -Infinity, pid: 4042, app: 'Code', title: 'Inf', bounds: { x: 0, y: 0, w: 400, h: 300 } },
          ],
        };
      }
      return { ok: true, engine: 'sendinput', message: 'ok' };
    },
  });

  const layers = await bridge.captureLayers();
  assert.equal(layers.length, 3);
  assert.equal(layers[0].windowId, '2002');
  assert.equal(layers[0].hwnd, '2002');
  assert.equal(layers[1].windowId, '3003');
  assert.equal(layers[1].hwnd, '3003');
  assert.equal(layers[2].windowId, '');
  assert.equal(layers[2].hwnd, '');

  const rObj = await bridge.executeComputerUse({ windowId: {}, hwnd: '2002', pid: 4040 }, { kind: 'mouse_click', x: 10, y: 10 });
  assert.equal(rObj.ok, true);
  assert.equal(requests.at(-1).target.windowId, '2002');
  assert.equal(requests.at(-1).target.processStamp, '99999');

  const rNaN = await bridge.executeComputerUse({ windowId: NaN, hwnd: '2002', pid: 4040 }, { kind: 'mouse_click', x: 12, y: 12 });
  assert.equal(rNaN.ok, true);
  assert.equal(requests.at(-1).target.windowId, '2002');

  const rInf = await bridge.executeComputerUse({ windowId: Infinity, hwnd: '2002', pid: 4040 }, { kind: 'mouse_click', x: 14, y: 14 });
  assert.equal(rInf.ok, true);
  assert.equal(requests.at(-1).target.windowId, '2002');

  const rAllBad = await bridge.executeComputerUse({ windowId: NaN, hwnd: Infinity, pid: 4040 }, { kind: 'mouse_click', x: 14, y: 14 });
  assert.equal(rAllBad.ok, false);
});

test('R4 BLOCKING-1 & Defense-in-Depth: panelObserver coalesces into requestAnimationFrame and c:cu:autonomous guards re-entry', () => {
  const overlaySrc = fs.readFileSync(path.join(rootDir, 'src/renderer/overlay.js'), 'utf8');
  const roMatch = overlaySrc.match(/const\s+panelObserver\s*=\s*new\s+ResizeObserver\(\(entries\)\s*=>\s*\{([\s\S]*?)\n\}\);/);
  assert.ok(roMatch, 'panelObserver must exist in src/renderer/overlay.js');
  const roBody = roMatch[1];
  const rafIdx = roBody.indexOf('requestAnimationFrame(');
  assert.ok(rafIdx >= 0, 'panelObserver must defer layout flush via requestAnimationFrame');
  const syncPrefix = roBody.slice(0, rafIdx);
  assert.doesNotMatch(syncPrefix, /reclampAsk|avoidBubbleOverlapWithAsk|fitBubble|reportIdle/, 'panelObserver must execute ZERO DOM layout mutations synchronously before requestAnimationFrame');

  const mainSrc = fs.readFileSync(path.join(rootDir, 'src/main/main.js'), 'utf8');
  assert.match(mainSrc, /let\s+cuAutonomousStarting\s*=\s*false;/);
  assert.match(mainSrc, /if\s*\(cuAutonomousStarting\s*\|\|\s*computerUse\.running\)/);
  assert.match(mainSrc, /finally\s*\{\s*cuAutonomousStarting\s*=\s*false;\s*\}/);
});

