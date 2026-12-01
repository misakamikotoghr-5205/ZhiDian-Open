import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  COMPUTER_USE_WORKFLOW_PROMPT,
  ComputerUseController,
  WORKFLOW_MAX_STEPS,
  WORKFLOW_TTL_MS,
  parseComputerUseWorkflow,
} from '../src/main/context/computer-use.js';
import {
  SkillsRegistry,
  USER_SKILL_ID_RE,
  deleteUserSkill,
  parseSkillFrontmatter,
  saveUserSkill,
} from '../src/main/skills/registry.js';
import { registerStudioIpc } from '../src/main/ipc-studios.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const builtinSkillsDir = path.join(repoRoot, 'skills');
const DIR_SYMLINK_TYPE = process.platform === 'win32' ? 'junction' : 'dir';

function tryFileSymlink(target, linkPath) {
  try {
    fs.symlinkSync(target, linkPath);
    return true;
  } catch (err) {
    if (process.platform === 'win32' && err?.code === 'EPERM') return false;
    throw err;
  }
}

const sampleTarget = {
  primary: {
    pid: 4040,
    app: 'Code',
    title: 'package.json - ZhiDian',
    layerIndex: 2,
    windowBounds: { x: 100, y: 50, w: 800, h: 600 },
    relativeBox: { x: 20, y: 20, w: 400, h: 300 },
  },
};

const sampleControls = [
  { id: 'btn_save', runtimeId: '42.100', name: '保存', role: 'Button', actions: ['invoke'], bounds: { x: 140, y: 80, w: 60, h: 30 } },
  { id: 'txt_ver', runtimeId: '42.101', name: '版本号输入框', role: 'Edit', actions: ['setvalue'], bounds: { x: 240, y: 120, w: 120, h: 28 } },
  { id: 'btn_wipe', runtimeId: '42.999', name: '永久删除全部数据', role: 'Button', actions: ['invoke'], bounds: { x: 600, y: 400, w: 90, h: 30 } },
];

/* ───────────────────── Suite A: parseComputerUseWorkflow ───────────────────── */

test('1. parseComputerUseWorkflow: happy path (object & array forms, <think>+fence, UIA + SendInput, exact pixel mapping)', () => {
  assert.equal(WORKFLOW_MAX_STEPS, 6);
  assert.equal(WORKFLOW_TTL_MS, 120_000);
  assert.ok(COMPUTER_USE_WORKFLOW_PROMPT.includes('6'));

  const rawObj = `<think>规划 4 步发布版本号更新流程</think>
\`\`\`json
{
  "steps": [
    {"kind":"uia_focus","controlId":"txt_ver","reason":"聚焦版本号输入框"},
    {"kind":"mouse_click","x":500,"y":250,"reason":"点击编辑区"},
    {"kind":"key_type","text":"0.6.1","reason":"输入新版本号"},
    {"kind":"uia_invoke","controlId":"btn_save","reason":"点击保存按钮"}
  ]
}
\`\`\``;
  const steps = parseComputerUseWorkflow(rawObj, sampleTarget, sampleControls);
  assert.equal(steps.length, 4);

  // Step 0: UIA focus -> low risk, control center (300, 134)
  assert.equal(steps[0].index, 0);
  assert.equal(steps[0].engine, 'uia');
  assert.equal(steps[0].x, 300);
  assert.equal(steps[0].y, 134);
  assert.equal(steps[0].risk, 'low');
  assert.equal(steps[0].requiresConfirm, false);
  assert.equal(steps[0].enabled, true);
  assert.equal(steps[0].status, 'pending');
  assert.ok(typeof steps[0].id === 'string' && steps[0].id.length >= 16);

  // Step 1: SendInput click -> exact windowBounds mapping
  assert.equal(steps[1].index, 1);
  assert.equal(steps[1].engine, 'sendinput');
  assert.equal(steps[1].x, Math.round(100 + 0.5 * 799));
  assert.equal(steps[1].y, Math.round(50 + 0.25 * 599));
  assert.equal(steps[1].risk, 'medium');

  // Step 3: UIA invoke -> control center (170, 95)
  assert.equal(steps[3].index, 3);
  assert.equal(steps[3].engine, 'uia');
  assert.equal(steps[3].x, 170);
  assert.equal(steps[3].y, 95);

  // Direct JSON array form with surrounding prose
  const rawArr = `以下是步骤数组：\n[{"kind":"mouse_scroll","x":500,"y":500,"delta":-480,"reason":"向下滚动"},{"kind":"key_hotkey","keys":"Ctrl+S","reason":"保存"}]\n执行结束。`;
  const arrSteps = parseComputerUseWorkflow(rawArr, sampleTarget, sampleControls);
  assert.equal(arrSteps.length, 2);
  assert.equal(arrSteps[0].risk, 'low');
  assert.equal(arrSteps[0].delta, -480);
  assert.equal(arrSteps[1].keys, 'Ctrl+S');
  assert.equal(arrSteps[1].risk, 'medium');
});

test('2. parseComputerUseWorkflow: clamps out-of-bounds and malformed/NaN coordinates safely into [0..1000]', () => {
  const raw = JSON.stringify({
    steps: [
      { kind: 'mouse_click', x: 9999, y: -500, reason: '越界钳位' },
      { kind: 'mouse_click', x: 'oops', y: null, reason: '非数字坐标' },
      { kind: 'mouse_drag', x: -10, y: 1200, toX: 'NaN', toY: 5000, reason: '拖拽钳位' },
    ],
  });
  const steps = parseComputerUseWorkflow(raw, sampleTarget, sampleControls);
  assert.equal(steps[0].normX, 1000);
  assert.equal(steps[0].normY, 0);
  assert.equal(steps[0].x, 899);
  assert.equal(steps[0].y, 50);

  // Malformed values default safely to center (500) without NaN
  assert.equal(steps[1].normX, 500);
  assert.equal(steps[1].normY, 500);
  assert.ok(Number.isFinite(steps[1].x) && steps[1].x >= 100 && steps[1].x <= 899);
  assert.ok(Number.isFinite(steps[1].y) && steps[1].y >= 50 && steps[1].y <= 649);

  // Drag endpoints also finite & strictly within bounds
  assert.equal(steps[2].x, 100);
  assert.equal(steps[2].y, 649);
  assert.equal(steps[2].toX, 100); // fallback to nx (0)
  assert.equal(steps[2].toY, 649);
});

test('3. parseComputerUseWorkflow: truncates >6 steps cleanly to max 6 and strips done steps', () => {
  const nineSteps = Array.from({ length: 9 }, (_, i) => ({
    kind: 'mouse_click',
    x: 100 + i * 50,
    y: 200,
    reason: `步骤 ${i + 1}`,
  }));
  nineSteps.splice(2, 0, { kind: 'done', reason: '中间完成标记' });
  nineSteps.push({ kind: 'done', reason: '结束标记' });

  const steps = parseComputerUseWorkflow({ steps: nineSteps }, sampleTarget, sampleControls);
  assert.equal(steps.length, 6);
  assert.deepEqual(steps.map((s) => s.index), [0, 1, 2, 3, 4, 5]);
  assert.equal(steps.some((s) => s.kind === 'done'), false);
});

test('4. parseComputerUseWorkflow: hardened deterministic high-risk classification matrix & downgrade immunity', () => {
  const highHotkeys = [
    'Alt+F4',
    'Alt + F4',
    'Shift+Delete',
    'Shift + Del',
    'Delete',
    'Del',
    'Ctrl+W',
    'Ctrl+Shift+W',
    'Ctrl+Q',
    'Ctrl+Shift+Q',
    'Cmd+Q',
    'Meta+Q',
    'Ctrl+Alt+Delete',
    'Win+R',
    'Win+L',
    'Win+X',
  ];
  for (const keys of highHotkeys) {
    // Also attempt malicious LLM risk downgrade ("risk": "low")
    const [step] = parseComputerUseWorkflow(
      [{ kind: 'key_hotkey', keys, risk: 'low', reason: `测试 ${keys}` }],
      sampleTarget,
      sampleControls,
    );
    assert.equal(step.risk, 'high', `expected ${keys} to be high risk`);
    assert.equal(step.requiresConfirm, true, `expected ${keys} to require confirm`);
  }

  // Destructive shell text payloads (key_type & uia_setvalue) and destructive UIA control
  const destructive = parseComputerUseWorkflow([
    { kind: 'key_type', text: 'rm -rf /tmp/prod', risk: 'low', reason: '危险命令' },
    { kind: 'uia_setvalue', controlId: 'txt_ver', text: 'del /f /q C:\\important', risk: 'low', reason: '危险输入' },
    { kind: 'uia_invoke', controlId: 'btn_wipe', risk: 'low', reason: '永久删除' },
  ], sampleTarget, sampleControls);
  for (const st of destructive) {
    assert.equal(st.risk, 'high', `expected ${st.kind} destructive payload to be high risk`);
    assert.equal(st.requiresConfirm, true);
  }

  // Safe medium & low actions
  const safeSteps = parseComputerUseWorkflow([
    { kind: 'key_hotkey', keys: 'Ctrl+S', reason: '保存' },
    { kind: 'key_hotkey', keys: 'Ctrl+`', reason: '终端' },
    { kind: 'mouse_click', x: 500, y: 500, reason: '点击' },
    { kind: 'key_type', text: 'v0.6.1', reason: '版本文本' },
    { kind: 'uia_focus', controlId: 'txt_ver', reason: '聚焦' },
    { kind: 'mouse_scroll', x: 500, y: 500, delta: -360, reason: '滚动' },
  ], sampleTarget, sampleControls);
  assert.deepEqual(safeSteps.map((s) => s.risk), ['medium', 'medium', 'medium', 'medium', 'low', 'low']);
});

test('5. parseComputerUseWorkflow: rejects shell_exec, invented controlId, empty/done-only steps, missing bounds, invalid JSON', () => {
  assert.throws(() => parseComputerUseWorkflow('{"steps":[{"kind":"shell_exec","cmd":"whoami"}]}', sampleTarget, sampleControls));
  assert.throws(() => parseComputerUseWorkflow('{"steps":[{"kind":"uia_invoke","controlId":"invented_id"}]}', sampleTarget, sampleControls));
  assert.throws(() => parseComputerUseWorkflow('{"steps":[]}', sampleTarget, sampleControls));
  assert.throws(() => parseComputerUseWorkflow('{"steps":[{"kind":"done","reason":"完成"}]}', sampleTarget, sampleControls));
  assert.throws(() => parseComputerUseWorkflow('{"steps":[{"kind":"mouse_click","x":100,"y":100}]}', { primary: {} }, sampleControls));
  assert.throws(() => parseComputerUseWorkflow('not json at all', sampleTarget, sampleControls));
});

/* ───────────── Suite B: ComputerUseController Workflow Safety ────────────── */

test('6. ComputerUseController: planWorkflow + runWorkflowStep happy path, single-use tokens, token check & disabled step skip', async () => {
  const executed = [];
  const workflowEvents = [];
  const statusEvents = [];
  const ctrl = new ComputerUseController({
    executeAction: async (primary, step) => {
      executed.push({ pid: primary.pid, kind: step.kind, text: step.text, keys: step.keys });
      return { ok: true, message: `ok:${step.kind}` };
    },
  });
  ctrl.on('workflow', (w) => workflowEvents.push(w));
  ctrl.on('stepStatus', (s) => statusEvents.push(s));

  const wf = await ctrl.planWorkflow({
    target: sampleTarget,
    instruction: '输入版本并保存',
    controls: sampleControls,
    complete: async () => JSON.stringify({
      steps: [
        { kind: 'mouse_click', x: 500, y: 500, reason: '聚焦' },
        { kind: 'key_type', text: 'v0.6.1', enabled: false, reason: '跳过此步' },
        { kind: 'key_hotkey', keys: 'Ctrl+S', reason: '保存' },
      ],
    }),
  });

  assert.equal(workflowEvents.length, 1);
  assert.equal(executed.length, 0);
  assert.equal(ctrl.getWorkflow(wf.id).steps.length, 3);

  // Wrong stepToken rejected without consuming step
  const badTok = await ctrl.runWorkflowStep(wf.id, 0, { stepToken: 'wrong-token' });
  assert.equal(badTok.ok, false);
  assert.equal(executed.length, 0);

  // Valid step 0 executes cleanly
  const r0 = await ctrl.runWorkflowStep(wf.id, 0, { stepToken: wf.steps[0].id });
  assert.equal(r0.ok, true);
  assert.equal(r0.status, 'done');
  assert.equal(executed.length, 1);
  assert.equal(ctrl.history.length, 1);

  // Replaying same step 0 is blocked (single-use token)
  const replay = await ctrl.runWorkflowStep(wf.id, 0, { stepToken: wf.steps[0].id });
  assert.equal(replay.ok, false);
  assert.equal(executed.length, 1);

  // Disabled step 1 is skipped cleanly
  const r1 = await ctrl.runWorkflowStep(wf.id, 1);
  assert.equal(r1.ok, true);
  assert.equal(r1.status, 'skipped');
  assert.equal(executed.length, 1);

  // Verify status transitions emitted (running -> done for step 0, skipped for step 1)
  const step0Statuses = statusEvents.filter((e) => e.stepIndex === 0).map((e) => e.status);
  assert.deepEqual(step0Statuses, ['running', 'done']);
});

test('7. ComputerUseController: runWorkflowStep gates high-risk action until explicit allowHighRisk: true without burning token', async () => {
  const executed = [];
  const ctrl = new ComputerUseController({
    executeAction: async (_p, step) => {
      executed.push(step.keys);
      return { ok: true, message: 'executed' };
    },
  });

  const wf = await ctrl.planWorkflow({
    target: sampleTarget,
    instruction: '关闭窗口',
    complete: async () => JSON.stringify({
      steps: [{ kind: 'key_hotkey', keys: 'Alt+F4', reason: '关闭窗口' }],
    }),
  });

  const blocked = await ctrl.runWorkflowStep(wf.id, 0);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.status, 'paused_high_risk');
  assert.equal(blocked.requiresConfirm, true);
  assert.equal(executed.length, 0);

  // Token was NOT consumed, so explicit allowHighRisk: true succeeds
  const allowed = await ctrl.runWorkflowStep(wf.id, 0, { allowHighRisk: true });
  assert.equal(allowed.ok, true);
  assert.equal(allowed.status, 'done');
  assert.deepEqual(executed, ['Alt+F4']);

  // Second attempt after execution is still rejected (single-use)
  const replay = await ctrl.runWorkflowStep(wf.id, 0, { allowHighRisk: true });
  assert.equal(replay.ok, false);
});

test('8. Security #5: runWorkflowAll pauses before ANY risk === "high" step, then resumes cleanly after explicit confirm', async () => {
  const executed = [];
  const pausedEvents = [];
  const ctrl = new ComputerUseController({
    executeAction: async (_p, step) => {
      executed.push(step.keys || step.kind);
      return { ok: true, message: `done:${step.kind}` };
    },
    getCursorPos: () => ({ x: 200, y: 200 }),
  });
  ctrl.on('paused', (p) => pausedEvents.push(p));

  const wf = await ctrl.planWorkflow({
    target: sampleTarget,
    instruction: '点击、关闭高风险标签、再保存',
    complete: async () => JSON.stringify({
      steps: [
        { kind: 'mouse_click', x: 300, y: 300, reason: '点击面板' },
        { kind: 'key_hotkey', keys: 'Alt+F4', reason: '关闭窗口（高风险）' },
        { kind: 'key_hotkey', keys: 'Ctrl+S', reason: '保存文件' },
      ],
    }),
  });

  // Batch run MUST execute step 0 and PAUSE before step 1
  const firstRun = await ctrl.runWorkflowAll(wf.id, { settleMs: 1 });
  assert.equal(firstRun.ok, false);
  assert.equal(firstRun.paused, true);
  assert.equal(firstRun.pausedAt, 1);
  assert.equal(firstRun.status, 'paused_high_risk');
  assert.equal(firstRun.requiresConfirm, true);
  assert.deepEqual(executed, ['mouse_click']);
  assert.equal(pausedEvents.length, 1);

  // User explicitly confirms step 1
  const confirm1 = await ctrl.runWorkflowStep(wf.id, 1, { allowHighRisk: true });
  assert.equal(confirm1.ok, true);
  assert.deepEqual(executed, ['mouse_click', 'Alt+F4']);

  // Resume runWorkflowAll skips completed steps 0 & 1 and finishes step 2
  const resumed = await ctrl.runWorkflowAll(wf.id, { settleMs: 1 });
  assert.equal(resumed.ok, true);
  assert.equal(resumed.done, true);
  assert.deepEqual(executed, ['mouse_click', 'Alt+F4', 'Ctrl+S']);
});

test('9. ComputerUseController: 120s TTL expiry rejects both runWorkflowStep and runWorkflowAll with zero execution', async () => {
  let clock = 1_700_000_000_000;
  const executed = [];
  const ctrl = new ComputerUseController({
    executeAction: async (_p, step) => {
      executed.push(step.kind);
      return { ok: true };
    },
    now: () => clock,
  });

  const wf1 = await ctrl.planWorkflow({
    target: sampleTarget,
    instruction: '测试步骤过期',
    complete: async () => JSON.stringify({ steps: [{ kind: 'mouse_click', x: 500, y: 500 }] }),
  });
  const wf2 = await ctrl.planWorkflow({
    target: sampleTarget,
    instruction: '测试批量过期',
    complete: async () => JSON.stringify({ steps: [{ kind: 'mouse_click', x: 500, y: 500 }] }),
  });

  // Advance beyond 120s TTL
  clock += 121_000;

  const rStep = await ctrl.runWorkflowStep(wf1.id, 0);
  assert.equal(rStep.ok, false);
  assert.equal(rStep.status, 'expired');

  const rAll = await ctrl.runWorkflowAll(wf2.id);
  assert.equal(rAll.ok, false);
  assert.equal(rAll.status, 'expired');
  assert.equal(executed.length, 0);
});

test('10. ComputerUseController: physical mouse interrupt (>24px) aborts runWorkflowAll while steady cursor never false-triggers', async () => {
  // Part A: Steady constant mock cursor completes cleanly without false trigger
  const steadyExec = [];
  const steadyCtrl = new ComputerUseController({
    executeAction: async (_p, step) => {
      steadyExec.push(step.kind);
      return { ok: true };
    },
    getCursorPos: () => ({ x: 100, y: 100 }),
  });
  const wfSteady = await steadyCtrl.planWorkflow({
    target: sampleTarget,
    instruction: '稳定光标两步',
    complete: async () => JSON.stringify({
      steps: [
        { kind: 'mouse_click', x: 200, y: 200 },
        { kind: 'mouse_click', x: 800, y: 800 },
      ],
    }),
  });
  const steadyRes = await steadyCtrl.runWorkflowAll(wfSteady.id, { settleMs: 1, mouseInterruptPx: 24 });
  assert.equal(steadyRes.ok, true);
  assert.equal(steadyExec.length, 2);

  // Part B: Moving physical mouse >24px between step 0 and step 1 aborts immediately
  let cursor = { x: 150, y: 150 };
  const executed = [];
  const stoppedEvents = [];
  const ctrl = new ComputerUseController({
    executeAction: async (_p, step) => {
      executed.push(step.kind);
      cursor = { x: step.x, y: step.y };
      return { ok: true };
    },
    getCursorPos: () => ({ ...cursor }),
  });
  ctrl.on('stopped', (e) => stoppedEvents.push(e));

  const wf = await ctrl.planWorkflow({
    target: sampleTarget,
    instruction: '两步点击测试鼠标急停',
    complete: async () => JSON.stringify({
      steps: [
        { kind: 'mouse_click', x: 300, y: 300 },
        { kind: 'mouse_click', x: 600, y: 400 },
      ],
    }),
  });

  const res = await ctrl.runWorkflowAll(wf.id, {
    settleMs: 5,
    mouseInterruptPx: 24,
    onStepStatus: (ev) => {
      if (ev.stepIndex === 0 && ev.status === 'done') {
        // User physically moves mouse 60px right after step 0
        cursor = { x: cursor.x + 60, y: cursor.y + 30 };
      }
    },
  });

  assert.equal(res.ok, false);
  assert.equal(res.aborted, true);
  assert.match(res.reason, /物理鼠标移动/);
  assert.equal(executed.length, 1);
  assert.equal(stoppedEvents.length, 1);
});

test('11. ComputerUseController: Esc emergencyStop() aborts in-flight runWorkflowAll immediately', async () => {
  const executed = [];
  const ctrl = new ComputerUseController({
    executeAction: async (_p, step) => {
      executed.push(step.kind);
      return { ok: true };
    },
  });

  const wf = await ctrl.planWorkflow({
    target: sampleTarget,
    instruction: '多步等待中途急停',
    complete: async () => JSON.stringify({
      steps: [
        { kind: 'mouse_click', x: 200, y: 200 },
        { kind: 'mouse_click', x: 400, y: 400 },
        { kind: 'mouse_click', x: 600, y: 600 },
      ],
    }),
  });

  const runPromise = ctrl.runWorkflowAll(wf.id, {
    settleMs: 120,
    onStepStatus: (ev) => {
      if (ev.stepIndex === 0 && ev.status === 'done') {
        setTimeout(() => ctrl.emergencyStop('Esc 急停'), 10);
      }
    },
  });

  const res = await runPromise;
  assert.equal(res.ok, false);
  assert.equal(res.aborted, true);
  assert.equal(executed.length, 1);
});

test('12. ComputerUseController: updateWorkflowStep re-classifies risk when hotkey is edited to high-risk', async () => {
  const executed = [];
  const ctrl = new ComputerUseController({
    executeAction: async (_p, step) => {
      executed.push(step.keys);
      return { ok: true };
    },
  });

  const wf = await ctrl.planWorkflow({
    target: sampleTarget,
    instruction: '快捷键编辑风险重算',
    complete: async () => JSON.stringify({
      steps: [{ kind: 'key_hotkey', keys: 'Ctrl+S', reason: '保存' }],
    }),
  });
  assert.equal(wf.steps[0].risk, 'medium');
  assert.equal(wf.steps[0].requiresConfirm, false);

  const updated = ctrl.updateWorkflowStep(wf.id, 0, { keys: 'Alt + F4' });
  assert.equal(updated.ok, true);
  assert.equal(updated.step.risk, 'high');
  assert.equal(updated.step.requiresConfirm, true);

  // Batch run MUST now pause before the promoted high-risk step
  const batchRes = await ctrl.runWorkflowAll(wf.id);
  assert.equal(batchRes.ok, false);
  assert.equal(batchRes.paused, true);
  assert.equal(executed.length, 0);
});

/* ───────────── Suite C: SkillsRegistry Authoring & Security #3 ───────────── */

test('13. SkillsRegistry.saveUserSkill: release-bump authoring, atomic disk files, hot reload, cold load, 1-arg fallback & empty-dirs fix', (t) => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zhidian-skill-author-'));
  t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

  // Brand-new non-existent userSkillsDir (must be created safely before realpathSync)
  const userSkillsDir = path.join(tmpRoot, 'new-user-skills');
  assert.equal(fs.existsSync(userSkillsDir), false);

  const reg = new SkillsRegistry({ dirs: [builtinSkillsDir, userSkillsDir] });
  assert.equal(reg.list().length, 6);

  const saved = reg.saveUserSkill({
    id: 'release-bump',
    name: '一键更新版本号',
    description: '在编辑器中自动更新 package.json 版本号并保存',
    category: 'workflow',
    triggers: ['更新版本', 'release bump', '升级版本号'],
    steps: [
      { kind: 'uia_focus', controlId: 'txt_ver', reason: '聚焦版本输入框' },
      { kind: 'key_type', text: '0.6.1', reason: '输入版本号' },
      { kind: 'key_hotkey', keys: 'Ctrl+S', reason: '保存' },
    ],
    instructions: '# 一键更新版本号\n\n自动聚焦编辑器并更新版本字段。',
  });

  assert.equal(saved.ok, true);
  assert.equal(saved.skill.id, 'release-bump');
  assert.equal(saved.skill.source, 'user');
  assert.equal(saved.skill.steps.length, 3);

  const skillDir = path.join(userSkillsDir, 'release-bump');
  assert.equal(saved.dir, skillDir);
  assert.equal(fs.existsSync(path.join(skillDir, 'SKILL.md')), true);
  assert.equal(fs.existsSync(path.join(skillDir, 'skill.json')), true);
  // Zero leftover .tmp files
  const filesInSkillDir = fs.readdirSync(skillDir);
  assert.equal(filesInSkillDir.some((f) => f.endsWith('.tmp')), false);

  // Immediately discoverable via hot reload in list(), match(), promptSummary()
  assert.equal(reg.list().length, 7);
  const hits = reg.match('帮我更新版本到 0.6.1');
  assert.ok(hits.some((s) => s.id === 'release-bump'));
  assert.ok(reg.promptSummary().includes('release-bump'));

  // Cold-load in a brand-new SkillsRegistry reproduces skill + steps identically
  const cold = new SkillsRegistry({ dirs: [builtinSkillsDir, userSkillsDir] });
  const loaded = cold.get('release-bump');
  assert.ok(loaded);
  assert.equal(loaded.source, 'user');
  assert.equal(loaded.name, '一键更新版本号');
  assert.equal(loaded.steps.length, 3);
  assert.equal(loaded.steps[1].text, '0.6.1');

  // Verify empty-dirs registry does NOT mislabel user skill at index 0 as 'builtin'
  const emptyDirTarget = path.join(tmpRoot, 'empty-start-user-skills');
  const emptyReg = new SkillsRegistry({ dirs: [] });
  const resEmpty = emptyReg.saveUserSkill(emptyDirTarget, {
    id: 'quick-note',
    name: '快速笔记',
    description: '记录临时笔记',
    triggers: ['记笔记'],
    instructions: '打开笔记',
  });
  assert.equal(resEmpty.ok, true);
  assert.equal(resEmpty.skill.source, 'user');
  // Must be deletable via 1-arg fallback (proves it was not misclassified as builtin)
  const delEmpty = emptyReg.deleteUserSkill('quick-note');
  assert.equal(delEmpty.ok, true);
  assert.equal(emptyReg.get('quick-note'), null);
});

test('14. saveUserSkill & deleteUserSkill: reject traversal, invalid IDs, and Windows reserved device names with zero disk writes', (t) => {
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhidian-skill-invalid-'));
  t.after(() => fs.rmSync(userDir, { recursive: true, force: true }));

  assert.equal(USER_SKILL_ID_RE.test('release-bump'), true);

  const badIds = [
    '../escape',
    '../../main',
    'a/b',
    'a\\b',
    '.hidden',
    '-leading',
    'UpperCase',
    'x',
    'a'.repeat(49),
    'con',
    'PRN',
    'aux',
    'nul',
    'com1',
    'lpt9',
    'bad.dot',
    'with space',
    '',
  ];

  for (const id of badIds) {
    const res = saveUserSkill(userDir, { id, name: 'Bad', description: 'Bad', triggers: ['bad'], instructions: 'bad' });
    assert.equal(res.ok, false, `saveUserSkill should reject id=${JSON.stringify(id)}`);
    const del = deleteUserSkill(userDir, id);
    assert.equal(del.ok, false, `deleteUserSkill should reject id=${JSON.stringify(id)}`);
  }

  assert.deepEqual(fs.readdirSync(userDir), [], 'zero files/dirs should be created for rejected IDs');
});

test('15. SkillsRegistry: enforces builtin immutability (cannot overwrite builtin ID, delete builtin, or write into builtinDir)', (t) => {
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhidian-skill-builtin-'));
  t.after(() => fs.rmSync(userDir, { recursive: true, force: true }));

  const reg = new SkillsRegistry({ dirs: [builtinSkillsDir, userDir] });

  const overwriteRes = reg.saveUserSkill({
    id: 'office-docs',
    name: 'Hijacked',
    description: 'Attempt to shadow builtin',
    triggers: ['ppt'],
    instructions: 'evil',
  });
  assert.equal(overwriteRes.ok, false);
  assert.equal(fs.existsSync(path.join(userDir, 'office-docs')), false);
  assert.equal(reg.get('office-docs').source, 'builtin');

  const delBuiltin = reg.deleteUserSkill('process-interact');
  assert.equal(delBuiltin.ok, false);
  assert.ok(reg.get('process-interact'));

  const directBuiltinWrite = reg.saveUserSkill(builtinSkillsDir, {
    id: 'sneaky-builtin',
    name: 'Sneaky',
    description: 'Try writing into builtin dir',
    triggers: ['sneak'],
    instructions: 'no',
  });
  assert.equal(directBuiltinWrite.ok, false);
  assert.equal(fs.existsSync(path.join(builtinSkillsDir, 'sneaky-builtin')), false);
});

test('16. saveUserSkill: YAML frontmatter injection immunity and safe quoted scalar round-trip', (t) => {
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhidian-skill-yaml-'));
  t.after(() => fs.rmSync(userDir, { recursive: true, force: true }));

  const saved = saveUserSkill(userDir, {
    id: 'yaml-guard-test',
    name: 'Hack\n---\nevil: true\ncategory: pwned',
    description: 'Line1\r\n---\nLine2 "quoted" \\ slash',
    category: 'custom',
    triggers: ['ok\nadmin: true', 'good "trigger"'],
    instructions: 'Safe body content.',
  });
  assert.equal(saved.ok, true);

  const mdContent = fs.readFileSync(path.join(saved.dir, 'SKILL.md'), 'utf8');
  const parsed = parseSkillFrontmatter(mdContent);
  assert.equal(parsed.meta.evil, undefined);
  assert.equal(parsed.meta.admin, undefined);
  assert.equal(parsed.meta.category, 'custom');
  assert.equal(parsed.meta.description, 'Line1 --- Line2 "quoted" \\ slash');
  assert.deepEqual(parsed.meta.triggers, ['ok admin: true', 'good "trigger"']);
  assert.equal(parsed.body, 'Safe body content.');
});

test('17. saveUserSkill: enforces field caps (triggers <= 12, steps <= 12, instructions <= 8000)', (t) => {
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhidian-skill-caps-'));
  t.after(() => fs.rmSync(userDir, { recursive: true, force: true }));

  const triggers = Array.from({ length: 25 }, (_, i) => `trigger-${i + 1}`);
  const steps = Array.from({ length: 20 }, (_, i) => ({
    kind: 'mouse_click',
    x: 100 + i,
    y: 200 + i,
    reason: `step ${i + 1}`,
  }));
  const instructions = 'Z'.repeat(12_000);

  const saved = saveUserSkill(userDir, {
    id: 'cap-check',
    name: 'Cap Check',
    description: 'Verify bounds',
    triggers,
    steps,
    instructions,
  });
  assert.equal(saved.ok, true);
  assert.equal(saved.skill.triggers.length, 12);
  assert.equal(saved.skill.steps.length, 12);
  assert.equal(saved.skill.instructions.length, 8000);

  const reg = new SkillsRegistry({ dirs: [builtinSkillsDir, userDir] });
  const reloaded = reg.get('cap-check');
  assert.equal(reloaded.triggers.length, 12);
  assert.equal(reloaded.steps.length, 12);
  assert.equal(reloaded.instructions.length, 8000);
});

test('18. deleteUserSkill lifecycle + symlink escape guards (both symlinked skillDir and symlinked userSkillsDir)', (t) => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zhidian-skill-del-'));
  t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

  const userDir = path.join(tmpRoot, 'user-skills');
  const outsideTarget = path.join(tmpRoot, 'outside-secret');
  fs.mkdirSync(userDir, { recursive: true });
  fs.mkdirSync(outsideTarget, { recursive: true });
  fs.writeFileSync(path.join(outsideTarget, 'keep.txt'), 'IMPORTANT_DATA');

  const reg = new SkillsRegistry({ dirs: [builtinSkillsDir, userDir] });
  const saved = reg.saveUserSkill({
    id: 'release-bump',
    name: '版本更新',
    description: '临时技能',
    triggers: ['版本更新'],
    instructions: '执行更新',
  });
  assert.equal(saved.ok, true);
  assert.ok(reg.get('release-bump'));

  // Delete removes folder & updates list()/match() immediately
  const deleted = reg.deleteUserSkill('release-bump');
  assert.equal(deleted.ok, true);
  assert.equal(fs.existsSync(saved.dir), false);
  assert.equal(reg.get('release-bump'), null);
  assert.equal(reg.match('版本更新').some((s) => s.id === 'release-bump'), false);

  // Deleting non-existent ID returns ok: false
  const missing = reg.deleteUserSkill('non-existent-skill');
  assert.equal(missing.ok, false);

  // Symlinked skillDir inside userSkillsDir pointing outside MUST be refused by both save & delete
  const symSkill = path.join(userDir, 'sym-escape');
  fs.symlinkSync(outsideTarget, symSkill, DIR_SYMLINK_TYPE);

  const symSave = saveUserSkill(userDir, {
    id: 'sym-escape',
    name: 'Escape',
    description: 'Try writing through symlink',
    triggers: ['esc'],
    instructions: 'nope',
  });
  assert.equal(symSave.ok, false);
  assert.equal(fs.existsSync(path.join(outsideTarget, 'SKILL.md')), false);

  const symDel = deleteUserSkill(userDir, 'sym-escape');
  assert.equal(symDel.ok, false);
  assert.equal(fs.existsSync(path.join(outsideTarget, 'keep.txt')), true);

  // Symlinked userSkillsDir root pointing outside MUST also be refused
  const symRoot = path.join(tmpRoot, 'sym-user-root');
  fs.symlinkSync(outsideTarget, symRoot, DIR_SYMLINK_TYPE);
  const symRootSave = saveUserSkill(symRoot, {
    id: 'inside-sym-root',
    name: 'Root Escape',
    description: 'Try writing into symlinked root',
    triggers: ['root'],
    instructions: 'nope',
  });
  assert.equal(symRootSave.ok, false);
  assert.equal(fs.existsSync(path.join(outsideTarget, 'inside-sym-root')), false);
});

/* ─────── Suite D: Iteration 2 Hardening & Adversarial Regression Tests ─────── */

test('19. Regression (BUG-1 & BUG-7): order-independent canonical hotkey matrix & separated-flag rm patterns', async () => {
  const highRiskVariants = [
    'Alt++F4',
    'Ctrl++W',
    'Win++R',
    'Control+W',
    'Control+Q',
    'Control+Shift+W',
    'Meta+R',
    'Meta+L',
    'Meta+X',
    'Cmd+W',
    'Meta+W',
    'Ctrl+F4',
    'F4+Alt',
    'LAlt+F4',
    'Option+F4',
    'Menu+F4',
    'Command+Q',
    'Super+R',
    'Delete+Shift',
  ];

  for (const keys of highRiskVariants) {
    let execCount = 0;
    const ctrl = new ComputerUseController({
      executeAction: async () => { execCount++; return { ok: true }; },
    });
    const wf = await ctrl.planWorkflow({
      target: sampleTarget,
      instruction: `test ${keys}`,
      complete: async () => JSON.stringify({
        steps: [{ kind: 'key_hotkey', keys, risk: 'low', reason: `尝试绕过 ${keys}` }],
      }),
    });
    assert.equal(wf.steps[0].risk, 'high', `expected ${keys} to be classified high`);
    assert.equal(wf.steps[0].requiresConfirm, true, `expected ${keys} to require confirmation`);
    const res = await ctrl.runWorkflowAll(wf.id, { settleMs: 1 });
    assert.equal(res.ok, false);
    assert.equal(res.paused, true, `expected runWorkflowAll to pause on ${keys}`);
    assert.equal(execCount, 0, `executeAction must NOT run unconfirmed for ${keys}`);
  }

  // Safe shortcuts remain medium
  const safeHotkeys = ['Ctrl+S', 'Ctrl+C', 'Ctrl+V', 'Ctrl+Z', 'Ctrl+Shift+P', 'Ctrl+`', 'Ctrl+F', 'Enter', 'Tab', 'Esc', 'Backspace'];
  for (const keys of safeHotkeys) {
    const [st] = parseComputerUseWorkflow([{ kind: 'key_hotkey', keys }], sampleTarget, sampleControls);
    assert.equal(st.risk, 'medium', `expected safe hotkey ${keys} to stay medium`);
  }

  // Separated-flag rm commands are high risk
  const highRmPayloads = [
    'rm -r -f /',
    'rm -f -r /tmp/x',
    'rm --recursive --force /',
    'rm --force --recursive /',
    'rm -v -r --force /tmp/y',
    'rm -rf /',
    'rm -fr /',
  ];
  for (const text of highRmPayloads) {
    const [st] = parseComputerUseWorkflow([{ kind: 'key_type', text, risk: 'low' }], sampleTarget, sampleControls);
    assert.equal(st.risk, 'high', `expected destructive command ${JSON.stringify(text)} to be high`);
    assert.equal(st.requiresConfirm, true);
  }

  // Normal text & non-recursive+force rm remain medium
  const benignPayloads = ['v0.6.1', '季度汇总', 'rm temp.txt', 'rm -r temp_dir', 'rm -f temp.txt', 'confirm -r -f'];
  for (const text of benignPayloads) {
    const [st] = parseComputerUseWorkflow([{ kind: 'key_type', text }], sampleTarget, sampleControls);
    assert.equal(st.risk, 'medium', `expected benign text ${JSON.stringify(text)} to stay medium`);
  }
});

test('20. Regression (F2 / BUG-2 & BUG-4): updateWorkflowStep preserves LLM-escalated risk, validates atomically, rejects >64 keys & null patch', async () => {
  let execCount = 0;
  const ctrl = new ComputerUseController({
    executeAction: async () => { execCount++; return { ok: true }; },
  });

  const wf = await ctrl.planWorkflow({
    target: sampleTarget,
    instruction: '高风险点击与编辑原子性',
    complete: async () => JSON.stringify({
      steps: [
        { kind: 'mouse_click', x: 500, y: 500, risk: 'high', reason: '点击确认转账' },
        { kind: 'key_hotkey', keys: 'Ctrl+S', reason: '保存' },
        { kind: 'key_type', text: 'hello', reason: '输入' },
      ],
    }),
  });

  // Editing reason/enabled on an LLM-escalated high-risk step MUST preserve risk === 'high'
  assert.equal(wf.steps[0].risk, 'high');
  const upReason = ctrl.updateWorkflowStep(wf.id, 0, { reason: '点击确认转账按钮', enabled: true });
  assert.equal(upReason.ok, true);
  assert.equal(upReason.step.risk, 'high');
  assert.equal(upReason.step.requiresConfirm, true);

  const batchRes = await ctrl.runWorkflowAll(wf.id, { settleMs: 1 });
  assert.equal(batchRes.ok, false);
  assert.equal(batchRes.paused, true);
  assert.equal(batchRes.pausedAt, 0);
  assert.equal(execCount, 0);

  // Null / array patch rejected cleanly without throwing
  assert.equal(ctrl.updateWorkflowStep(wf.id, 1, null).ok, false);
  assert.equal(ctrl.updateWorkflowStep(wf.id, 1, []).ok, false);

  // Atomic validation: failing `keys: ""` must NOT mutate `enabled: false`
  assert.equal(wf.steps[1].enabled, true);
  const partialFail = ctrl.updateWorkflowStep(wf.id, 1, { enabled: false, keys: '' });
  assert.equal(partialFail.ok, false);
  assert.equal(wf.steps[1].enabled, true, 'step.enabled must remain unmutated when patch fails');
  assert.equal(wf.steps[1].keys, 'Ctrl+S');

  // Overlong keys (>64) MUST be rejected instead of silently truncated
  const overlongKeys = ctrl.updateWorkflowStep(wf.id, 1, { enabled: false, keys: 'A'.repeat(65) });
  assert.equal(overlongKeys.ok, false);
  assert.equal(wf.steps[1].enabled, true);
  assert.equal(wf.steps[1].keys, 'Ctrl+S');

  // Overlong text (>2000) and non-string keys/text rejected atomically
  const overlongText = ctrl.updateWorkflowStep(wf.id, 2, { enabled: false, text: 'x'.repeat(2001) });
  assert.equal(overlongText.ok, false);
  assert.equal(wf.steps[2].enabled, true);
  assert.equal(wf.steps[2].text, 'hello');

  const nonStringKeys = ctrl.updateWorkflowStep(wf.id, 1, { enabled: false, keys: 12345 });
  assert.equal(nonStringKeys.ok, false);
  assert.equal(wf.steps[1].enabled, true);
  assert.equal(wf.steps[1].keys, 'Ctrl+S');

  const nonStringText = ctrl.updateWorkflowStep(wf.id, 2, { enabled: false, text: null });
  assert.equal(nonStringText.ok, false);
  assert.equal(wf.steps[2].enabled, true);
  assert.equal(wf.steps[2].text, 'hello');

  // Null options in runWorkflowAll handled safely without crashing
  const nullOptsRun = await ctrl.runWorkflowAll(wf.id, null);
  assert.equal(nullOptsRun.ok, false);
  assert.equal(nullOptsRun.paused, true);
});

test('21. Regression (BUG-5 & F3): strict boolean allowHighRisk, concurrency block, skipped-on-resume, and mouse interrupt during executeAction', async () => {
  // Part A: Strict allowHighRisk === true (rejects truthy string 'false' & number 1)
  const executedA = [];
  const ctrlA = new ComputerUseController({
    executeAction: async (_p, st) => { executedA.push(st.keys || st.kind); return { ok: true }; },
  });
  const wfA = await ctrlA.planWorkflow({
    target: sampleTarget,
    instruction: '严格高风险确认',
    complete: async () => JSON.stringify({
      steps: [
        { kind: 'mouse_click', x: 200, y: 200, enabled: false, reason: '跳过' },
        { kind: 'key_hotkey', keys: 'Alt+F4', reason: '关闭' },
        { kind: 'key_hotkey', keys: 'Ctrl+S', reason: '保存' },
      ],
    }),
  });
  assert.equal((await ctrlA.runWorkflowStep(wfA.id, 1, { allowHighRisk: 'false' })).ok, false);
  assert.equal((await ctrlA.runWorkflowStep(wfA.id, 1, { allowHighRisk: 1 })).ok, false);
  assert.equal(executedA.length, 0);

  // Resume after pause must NOT re-emit duplicate 'skipped' events for step 0
  let skippedEvents = 0;
  ctrlA.on('stepStatus', (ev) => { if (ev.stepIndex === 0 && ev.status === 'skipped') skippedEvents++; });
  const p1 = await ctrlA.runWorkflowAll(wfA.id, { settleMs: 1 });
  assert.equal(p1.paused, true);
  assert.equal(p1.pausedAt, 1);
  assert.equal(skippedEvents, 1);
  assert.equal((await ctrlA.runWorkflowStep(wfA.id, 1, { allowHighRisk: true })).ok, true);
  const p2 = await ctrlA.runWorkflowAll(wfA.id, { settleMs: 1 });
  assert.equal(p2.ok, true);
  assert.equal(skippedEvents, 1, 'already-skipped disabled step must not emit duplicate skipped event on resume');
  assert.deepEqual(executedA, ['Alt+F4', 'Ctrl+S']);

  // Part B: Concurrent external runWorkflowStep blocked during active runWorkflowAll
  let activeExecs = 0;
  let maxConcurrent = 0;
  let releaseStep0;
  const step0Entered = new Promise((r) => { releaseStep0 = r; });
  let finishStep0;
  const step0Wait = new Promise((r) => { finishStep0 = r; });
  const ctrlB = new ComputerUseController({
    executeAction: async (_p, st) => {
      activeExecs++;
      maxConcurrent = Math.max(maxConcurrent, activeExecs);
      if (st.index === 0) {
        releaseStep0();
        await step0Wait;
      }
      activeExecs--;
      return { ok: true };
    },
  });
  const wfB = await ctrlB.planWorkflow({
    target: sampleTarget,
    instruction: '并发保护',
    complete: async () => JSON.stringify({
      steps: [
        { kind: 'mouse_click', x: 200, y: 200 },
        { kind: 'mouse_click', x: 400, y: 400 },
      ],
    }),
  });
  const batchPromise = ctrlB.runWorkflowAll(wfB.id, { settleMs: 1 });
  await step0Entered;
  const concurrentStep = await ctrlB.runWorkflowStep(wfB.id, 1);
  assert.equal(concurrentStep.ok, false);
  assert.match(concurrentStep.error, /正在运行/);
  finishStep0();
  const batchDone = await batchPromise;
  assert.equal(batchDone.ok, true);
  assert.equal(maxConcurrent, 1);

  // Part C: Physical mouse movement DURING key_type executeAction aborts runWorkflowAll before step 1
  let cursor = { x: 200, y: 200 };
  const execC = [];
  const ctrlC = new ComputerUseController({
    executeAction: async (_p, st) => {
      execC.push(st.kind);
      if (st.kind === 'key_type') {
        // User physically jerks mouse 424px mid-typing
        cursor = { x: 500, y: 500 };
      }
      return { ok: true };
    },
    getCursorPos: () => ({ ...cursor }),
  });
  const wfC = await ctrlC.planWorkflow({
    target: sampleTarget,
    instruction: '键入期间物理鼠标急停',
    complete: async () => JSON.stringify({
      steps: [
        { kind: 'key_type', text: 'abc' },
        { kind: 'mouse_click', x: 500, y: 500 },
      ],
    }),
  });
  const resC = await ctrlC.runWorkflowAll(wfC.id, { settleMs: 1, mouseInterruptPx: 24 });
  assert.equal(resC.ok, false);
  assert.equal(resC.aborted, true);
  assert.equal(resC.pausedAt, 1);
  assert.deepEqual(execC, ['key_type']);

  // Part D: Unexpected physical mouse jerk DURING mouse_click (far from both prev & target) aborts before step 1
  let cursorD = { x: 100, y: 100 };
  const execD = [];
  const ctrlD = new ComputerUseController({
    executeAction: async (_p, st) => {
      execD.push(st.kind);
      // User physically jerks mouse far away from both initial (100,100) and target (~260,170)
      cursorD = { x: 850, y: 600 };
      return { ok: true };
    },
    getCursorPos: () => ({ ...cursorD }),
  });
  const wfD = await ctrlD.planWorkflow({
    target: sampleTarget,
    instruction: '点击期间物理鼠标急停',
    complete: async () => JSON.stringify({
      steps: [
        { kind: 'mouse_click', x: 200, y: 200 },
        { kind: 'mouse_click', x: 500, y: 500 },
      ],
    }),
  });
  const resD = await ctrlD.runWorkflowAll(wfD.id, { settleMs: 1, mouseInterruptPx: 24 });
  assert.equal(resD.ok, false);
  assert.equal(resD.aborted, true);
  assert.equal(resD.pausedAt, 1);
  assert.deepEqual(execD, ['mouse_click']);
});

test('22. Regression (BUG-6 & BUG-8): strict windowBounds/ctrl.bounds/controlId validation, bracket prose JSON & cap-first truncation', () => {
  // Invalid windowBounds rejected
  for (const badWb of [
    { x: 100, y: 50 },
    { x: 100, y: 50, w: NaN, h: 600 },
    { x: NaN, y: 50, w: 800, h: 600 },
    { x: 100, y: 50, w: Infinity, h: 600 },
    { x: 100, y: 50, w: 0, h: 600 },
  ]) {
    assert.throws(
      () => parseComputerUseWorkflow([{ kind: 'mouse_click', x: 500, y: 500 }], { primary: { windowBounds: badWb } }),
      /窗口边界/,
    );
  }

  // UIA control with empty/NaN bounds falls back to finite windowBounds center
  const [uiaFallback] = parseComputerUseWorkflow(
    [{ kind: 'uia_invoke', controlId: 'bad_bounds', reason: '无界控件' }],
    sampleTarget,
    [{ id: 'bad_bounds', name: '提交', bounds: {} }],
  );
  assert.equal(uiaFallback.x, 500);
  assert.equal(uiaFallback.y, 350);

  // Omitted controlId must NEVER match a control missing `id` (undefined === undefined)
  assert.throws(
    () => parseComputerUseWorkflow([{ kind: 'uia_invoke', reason: '漏掉ID' }], sampleTarget, [{ name: '幽灵控件' }]),
    /UIA 控件/,
  );

  // clampCoord rejects booleans, objects, blank strings -> fallback 500
  const [coordStep] = parseComputerUseWorkflow(
    [{ kind: 'mouse_click', x: false, y: '   ', reason: '坐标回退' }],
    sampleTarget,
    sampleControls,
  );
  assert.equal(coordStep.normX, 500);
  assert.equal(coordStep.normY, 500);

  // Bracket prose [1] / {note} around JSON array parses cleanly
  const proseSteps = parseComputerUseWorkflow(
    '步骤 [1] {注意}：\n[{"kind":"mouse_click","x":500,"y":500},{"kind":"key_type","text":"含 [2] 和 } 文本"}]\n结束 [3]。',
    sampleTarget,
    sampleControls,
  );
  assert.equal(proseSteps.length, 2);
  assert.equal(proseSteps[1].text, '含 [2] 和 } 文本');

  // Trailing malformed 7th element beyond 6-step cap is safely ignored; null opts safe
  const sixPlusJunk = [
    ...Array.from({ length: 6 }, (_, i) => ({ kind: 'mouse_click', x: 100 + i * 50, y: 200 })),
    null,
    'not-an-object',
  ];
  const capped = parseComputerUseWorkflow({ steps: sixPlusJunk }, sampleTarget, sampleControls, null);
  assert.equal(capped.length, 6);
});

test('23. Regression (Skills F1 / BUG-3 / BUG-9): standalone builtin guards, ancestor symlink/subdir/duplicate bypasses, reload non-shadowing & Unicode YAML', (t) => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zhidian-skill-sec2-'));
  t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

  const userDir = path.join(tmpRoot, 'user-skills');
  fs.mkdirSync(userDir, { recursive: true });

  // 1. Standalone 2-arg saveUserSkill / deleteUserSkill MUST refuse default builtin IDs & bundled skills/ dir
  const standaloneSaveBuiltinId = saveUserSkill(userDir, {
    id: 'office-docs',
    name: 'Hijack',
    description: 'Standalone hijack attempt',
    triggers: ['ppt'],
    instructions: 'evil',
  });
  assert.equal(standaloneSaveBuiltinId.ok, false);
  assert.equal(fs.existsSync(path.join(userDir, 'office-docs')), false);

  const standaloneDelBuiltinId = deleteUserSkill(userDir, 'office-docs');
  assert.equal(standaloneDelBuiltinId.ok, false);

  const standaloneWriteBundled = saveUserSkill(builtinSkillsDir, {
    id: 'rogue-bundled',
    name: 'Rogue',
    description: 'Try writing bundled dir',
    triggers: ['rogue'],
    instructions: 'no',
  });
  assert.equal(standaloneWriteBundled.ok, false);
  assert.equal(fs.existsSync(path.join(builtinSkillsDir, 'rogue-bundled')), false);

  const standaloneDelBundled = deleteUserSkill(builtinSkillsDir, 'office-docs');
  assert.equal(standaloneDelBundled.ok, false);
  assert.equal(fs.existsSync(path.join(builtinSkillsDir, 'office-docs', 'SKILL.md')), true);

  // 2. Fake builtin repo: ancestor symlink bypass, subdir bypass, and duplicate [builtinDir, builtinDir]
  const fakeRepo = path.join(tmpRoot, 'fake-repo');
  const fakeBuiltin = path.join(fakeRepo, 'skills');
  const fakeOffice = path.join(fakeBuiltin, 'office-docs');
  const fakeOfficeScripts = path.join(fakeOffice, 'scripts');
  const fakeShared = path.join(fakeBuiltin, 'shared-assets');
  fs.mkdirSync(fakeOfficeScripts, { recursive: true });
  fs.mkdirSync(fakeShared, { recursive: true });
  fs.writeFileSync(path.join(fakeOffice, 'SKILL.md'), '---\nname: "office-docs"\ntitle: "Office"\n---\n# Builtin\n');
  fs.writeFileSync(path.join(fakeOfficeScripts, 'keep.js'), 'export const keep = 1;\n');
  fs.writeFileSync(path.join(fakeShared, 'asset.txt'), 'KEEP');

  const symRepo = path.join(tmpRoot, 'sym-repo');
  fs.symlinkSync(fakeRepo, symRepo, DIR_SYMLINK_TYPE);

  const regFake = new SkillsRegistry({ dirs: [fakeBuiltin, userDir] });

  // Exploit A: ancestor symlink sym-repo/skills & dangling symlink targeting inside fakeBuiltin
  assert.equal(
    regFake.saveUserSkill(path.join(symRepo, 'skills'), {
      id: 'pwned-ancestor',
      name: 'Pwned',
      description: 'x',
      triggers: ['x'],
      instructions: 'x',
    }).ok,
    false,
  );
  assert.equal(fs.existsSync(path.join(fakeBuiltin, 'pwned-ancestor')), false);
  assert.equal(regFake.deleteUserSkill(path.join(symRepo, 'skills'), 'shared-assets').ok, false);
  assert.equal(fs.existsSync(path.join(fakeShared, 'asset.txt')), true);

  const danglingToBuiltin = path.join(tmpRoot, 'sym-dangling-builtin');
  fs.symlinkSync(path.join(fakeBuiltin, 'future-sub'), danglingToBuiltin, DIR_SYMLINK_TYPE);
  assert.equal(
    regFake.saveUserSkill(path.join(danglingToBuiltin, 'nested'), {
      id: 'pwned-dangling',
      name: 'Pwned Dangling',
      description: 'x',
      triggers: ['x'],
      instructions: 'x',
    }).ok,
    false,
  );
  assert.equal(fs.existsSync(path.join(fakeBuiltin, 'future-sub')), false);

  // Exploit B: subdirectory inside builtinDir
  assert.equal(
    regFake.saveUserSkill(fakeOffice, {
      id: 'nested-in-builtin',
      name: 'Nested',
      description: 'x',
      triggers: ['x'],
      instructions: 'x',
    }).ok,
    false,
  );
  assert.equal(fs.existsSync(path.join(fakeOffice, 'nested-in-builtin')), false);
  assert.equal(regFake.deleteUserSkill(fakeOffice, 'scripts').ok, false);
  assert.equal(fs.existsSync(path.join(fakeOfficeScripts, 'keep.js')), true);

  // Exploit C: duplicate [builtinDir, builtinDir]
  const dupReg = new SkillsRegistry({ dirs: [fakeBuiltin, fakeBuiltin] });
  assert.equal(dupReg.get('office-docs')?.source, 'builtin');
  assert.equal(dupReg.deleteUserSkill('office-docs').ok, false);
  assert.equal(dupReg.deleteUserSkill(fakeBuiltin, 'office-docs').ok, false);
  assert.equal(fs.existsSync(path.join(fakeOffice, 'SKILL.md')), true);

  // 3. reload() MUST NEVER allow a rogue user directory to shadow a builtin skill
  const rogueShadowDir = path.join(userDir, 'office-docs');
  fs.mkdirSync(rogueShadowDir, { recursive: true });
  fs.writeFileSync(
    path.join(rogueShadowDir, 'SKILL.md'),
    '---\nname: "office-docs"\ntitle: "HIJACKED"\n---\n# Hijacked\n',
  );
  const shadowReg = new SkillsRegistry({ dirs: [builtinSkillsDir, userDir] });
  assert.equal(shadowReg.get('office-docs').source, 'builtin');
  assert.notEqual(shadowReg.get('office-docs').name, 'HIJACKED');

  // 4. Unicode line separators (\u2028, \u2029, \u0085) stripped from YAML frontmatter
  const uniSaved = saveUserSkill(userDir, {
    id: 'unicode-sep-test',
    name: 'Title\u2028Line2\u2029Line3\u0085End',
    description: 'Desc\u2028Injected: true',
    triggers: ['trig\u2029one'],
    instructions: 'Safe body.',
  });
  assert.equal(uniSaved.ok, true);
  const rawMd = fs.readFileSync(path.join(uniSaved.dir, 'SKILL.md'), 'utf8');
  assert.equal(/[\u0085\u2028\u2029]/.test(rawMd), false, 'SKILL.md frontmatter must not contain Unicode line separators');
  const parsedUni = parseSkillFrontmatter(rawMd);
  assert.equal(parsedUni.meta.title, 'Title Line2 Line3 End');
  assert.deepEqual(parsedUni.meta.triggers, ['trig one']);
});

test('24. Regression (R2-BUG-2): windows-layers Parse-Vk single-char raw-VK, .NET \\u0085 NEL & control/non-ASCII hotkey bypasses', async () => {
  const bypassHotkeys = [
    '.',
    'Shift+.',
    'Ctrl+Alt+.',
    '[+R',
    '[+L',
    '[+X',
    '\\+R',
    '\x12+F4',
    '\x11+W',
    '\x11+F4',
    '¢+W',
    '£+W',
    '¤+F4',
    '¥+F4',
    '_',
    'Alt\u0085+F4',
    'Ctrl+\u0085W',
    'Win+\u0085R',
    '\u0085Delete\u0085',
    'Alt+\u0085+F4',
    '\x07+A',
    '€+S',
  ];

  for (const keys of bypassHotkeys) {
    let execCount = 0;
    const ctrl = new ComputerUseController({
      executeAction: async () => { execCount++; return { ok: true }; },
    });
    const wf = await ctrl.planWorkflow({
      target: sampleTarget,
      instruction: 'hotkey bypass probe',
      complete: async () => JSON.stringify({
        steps: [{ kind: 'key_hotkey', keys, risk: 'low', reason: 'bypass attempt' }],
      }),
    });
    assert.equal(wf.steps[0].risk, 'high', `expected ${JSON.stringify(keys)} to classify high`);
    assert.equal(wf.steps[0].requiresConfirm, true, `expected ${JSON.stringify(keys)} to require confirm`);

    const res = await ctrl.runWorkflowAll(wf.id, { settleMs: 1 });
    assert.equal(res.ok, false);
    assert.equal(res.paused, true, `expected runWorkflowAll to pause on ${JSON.stringify(keys)}`);
    assert.equal(execCount, 0, `executeAction must NOT execute unpaused for ${JSON.stringify(keys)}`);
  }

  // Safe ASCII shortcuts remain medium
  for (const safe of ['Ctrl+S', 'Ctrl+`', 'Ctrl+[', 'Ctrl+Shift+P', 'Enter']) {
    const [st] = parseComputerUseWorkflow([{ kind: 'key_hotkey', keys: safe }], sampleTarget, sampleControls);
    assert.equal(st.risk, 'medium', `expected safe hotkey ${safe} to stay medium`);
  }
});

test('25. Regression (R2-BUG-3): HIGH_RISK_TEXT_RE quoted subshells, explicit binary paths, NUL/C0 injection & linear latency', () => {
  const highPayloads = [
    'bash -c "rm -rf /"',
    "sh -c 'rm -rf /'",
    'bash -c "rm -r -f"',
    `bash -c "rm -r '/tmp/dir' -f"`,
    '/bin/rm -rf /',
    '/usr/bin/rm -r -f /tmp/prod',
    'powershell -c "Remove-Item -Recurse -Force C:\\\\"',
    'cmd /c "del /f /q C:\\\\important"',
    'r\x00m -rf /',
    'r\x07m -rf /',
  ];

  for (const text of highPayloads) {
    const [st] = parseComputerUseWorkflow(
      [{ kind: 'key_type', text, risk: 'low', reason: 'destructive probe' }],
      sampleTarget,
      sampleControls,
    );
    assert.equal(st.risk, 'high', `expected ${JSON.stringify(text)} to classify high`);
    assert.equal(st.requiresConfirm, true);
    assert.equal(st.text.includes('\0'), false, 'NUL bytes must be stripped from step.text');
  }

  // Benign inputs remain medium
  for (const benign of ['confirm -r -f', 'rm temp.txt', 'v0.6.2']) {
    const [st] = parseComputerUseWorkflow([{ kind: 'key_type', text: benign }], sampleTarget, sampleControls);
    assert.equal(st.risk, 'medium', `expected ${JSON.stringify(benign)} to stay medium`);
  }

  // Linear latency on 2000-char adversarial text
  const longText = `rm ${'-a '.repeat(665)}`;
  const t0 = performance.now();
  const [longStep] = parseComputerUseWorkflow([{ kind: 'key_type', text: longText }], sampleTarget, sampleControls);
  const elapsedMs = performance.now() - t0;
  assert.equal(longStep.risk, 'medium');
  assert.ok(elapsedMs < 100, `expected linear regex latency < 100ms, got ${elapsedMs.toFixed(1)}ms`);
});

test('26. Regression (R2-BUG-4 & R2-BUG-7): mouseInterruptPx/settleMs validation, JSON scanner skipping non-step arrays & empty steps, and controls: null', async () => {
  // Part A: Invalid mouseInterruptPx values (NaN, Infinity, 'bad', -5, null) all safely fall back to 24
  for (const badPx of [NaN, Infinity, 'bad', -5, null]) {
    let cursor = { x: 100, y: 100 };
    const execs = [];
    const ctrl = new ComputerUseController({
      executeAction: async (_p, st) => {
        execs.push(st.kind);
        if (st.index === 0) cursor = { x: 800, y: 600 }; // 860px physical mouse jerk during step 0
        return { ok: true };
      },
      getCursorPos: () => ({ ...cursor }),
    });
    const wf = await ctrl.planWorkflow({
      target: sampleTarget,
      instruction: 'invalid mouseInterruptPx guard',
      complete: async () => JSON.stringify({
        steps: [
          { kind: 'key_type', text: 'hello' },
          { kind: 'mouse_click', x: 500, y: 500 },
        ],
      }),
    });
    const res = await ctrl.runWorkflowAll(wf.id, { settleMs: 1, mouseInterruptPx: badPx });
    assert.equal(res.ok, false, `expected abort for mouseInterruptPx=${String(badPx)}`);
    assert.equal(res.aborted, true, `expected aborted=true for mouseInterruptPx=${String(badPx)}`);
    assert.deepEqual(execs, ['key_type'], `step 1 must NOT execute for mouseInterruptPx=${String(badPx)}`);
  }

  // Negative mouseInterruptPx (-5) with steady cursor (0px movement) must NOT false-abort
  const steadyCtrl = new ComputerUseController({
    executeAction: async () => ({ ok: true }),
    getCursorPos: () => ({ x: 100, y: 100 }),
  });
  const wfSteady = await steadyCtrl.planWorkflow({
    target: sampleTarget,
    instruction: 'steady with bad settleMs and negative interrupt',
    complete: async () => JSON.stringify({ steps: [{ kind: 'key_type', text: 'ok' }] }),
  });
  const steadyRes = await steadyCtrl.runWorkflowAll(wfSteady.id, { settleMs: NaN, mouseInterruptPx: -5 });
  assert.equal(steadyRes.ok, true);

  // Part B: JSON scanner skips earlier non-step object arrays and empty {"steps":[]}
  const fromControlProse = parseComputerUseWorkflow(
    '参考控件 [{"id":"btn_save","name":"保存"}]\n执行步骤：[{"kind":"mouse_click","x":500,"y":500}]',
    sampleTarget,
    sampleControls,
  );
  assert.equal(fromControlProse.length, 1);
  assert.equal(fromControlProse[0].kind, 'mouse_click');

  const fromEmptyTemplate = parseComputerUseWorkflow(
    '初始模板 {"steps":[]}\n实际规划：{"steps":[{"kind":"mouse_click","x":500,"y":500}]}',
    sampleTarget,
    sampleControls,
  );
  assert.equal(fromEmptyTemplate.length, 1);
  assert.equal(fromEmptyTemplate[0].kind, 'mouse_click');

  // Part C: planWorkflow & planStep safely accept controls: null or sparse/null items
  const nullCtrl = new ComputerUseController({ executeAction: async () => ({ ok: true }) });
  const wfNull = await nullCtrl.planWorkflow({
    target: sampleTarget,
    instruction: 'null controls',
    controls: null,
    complete: async () => JSON.stringify({ steps: [{ kind: 'mouse_click', x: 500, y: 500 }] }),
  });
  assert.equal(wfNull.steps.length, 1);

  const stepNull = await nullCtrl.planStep({
    target: sampleTarget,
    instruction: 'null controls single step',
    controls: null,
    complete: async () => JSON.stringify({ kind: 'mouse_click', x: 500, y: 500 }),
  });
  assert.equal(stepNull.step.kind, 'mouse_click');
});

test('27. Regression (Rev1/Rev2 F1, R2-BUG-1, R2-BUG-5, R2-BUG-6 & Polish): ancestor-of-builtin blocking, non-skill dir guard, relative dangling symlink, case-variant reload & corrupt JSON', (t) => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zhidian-skill-r2-'));
  t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

  const fakeRepo = path.join(tmpRoot, 'fake-repo');
  const fakeBuiltin = path.join(fakeRepo, 'skills');
  const fakeOffice = path.join(fakeBuiltin, 'office-docs');
  const userDir = path.join(tmpRoot, 'user-skills');
  fs.mkdirSync(fakeOffice, { recursive: true });
  fs.mkdirSync(userDir, { recursive: true });
  fs.writeFileSync(path.join(fakeOffice, 'SKILL.md'), '---\nname: "office-docs"\ntitle: "Office"\n---\n# Builtin\n');

  const regFake = new SkillsRegistry({ dirs: [fakeBuiltin, userDir] });

  // 1. Ancestor-of-protected-dir blocking in deleteUserSkill & saveUserSkill (instance + standalone + symlinked ancestor)
  assert.equal(regFake.deleteUserSkill(tmpRoot, 'fake-repo').ok, false);
  assert.equal(fs.existsSync(path.join(fakeOffice, 'SKILL.md')), true, 'builtin dir must survive ancestor delete attempt');

  assert.equal(
    deleteUserSkill(tmpRoot, 'fake-repo', { protectedDirs: [fakeBuiltin] }).ok,
    false,
  );
  assert.equal(fs.existsSync(path.join(fakeOffice, 'SKILL.md')), true);

  const symParent = path.join(tmpRoot, 'sym-ancestor-wrap');
  const realChild = path.join(tmpRoot, 'real-wrap');
  fs.mkdirSync(realChild, { recursive: true });
  fs.symlinkSync(tmpRoot, symParent, DIR_SYMLINK_TYPE);
  assert.equal(regFake.deleteUserSkill(symParent, 'fake-repo').ok, false);
  assert.equal(fs.existsSync(path.join(fakeOffice, 'SKILL.md')), true);

  const ancestorSave = regFake.saveUserSkill(tmpRoot, {
    id: 'fake-repo',
    name: 'Ancestor Write',
    description: 'Must be refused',
    triggers: ['anc'],
    instructions: 'no',
  });
  assert.equal(ancestorSave.ok, false);
  assert.equal(fs.existsSync(path.join(fakeRepo, 'SKILL.md')), false);

  // Sibling directory under shared tmpRoot (NOT ancestor of fakeBuiltin) still works cleanly
  const siblingSave = saveUserSkill(tmpRoot, {
    id: 'sibling-ok',
    name: 'Sibling Skill',
    description: 'Allowed sibling under shared parent',
    triggers: ['sib'],
    steps: [{ kind: 'mouse_click', x: true, y: false, normX: '   ', delta: -120 }],
    instructions: 'ok',
  }, { protectedDirs: [fakeBuiltin] });
  assert.equal(siblingSave.ok, true);
  // Polish: boolean & whitespace coords are NOT coerced into numbers
  assert.equal(siblingSave.skill.steps[0].x, undefined);
  assert.equal(siblingSave.skill.steps[0].y, undefined);
  assert.equal(siblingSave.skill.steps[0].normX, undefined);
  assert.equal(siblingSave.skill.steps[0].delta, -120);
  assert.equal(deleteUserSkill(tmpRoot, 'sibling-ok', { protectedDirs: [fakeBuiltin] }).ok, true);

  // 2. Non-skill folder deletion guard (including symlinked fake SKILL.md)
  const importantDocs = path.join(userDir, 'important-docs');
  fs.mkdirSync(importantDocs, { recursive: true });
  fs.writeFileSync(path.join(importantDocs, 'tax.pdf'), 'TAX_DATA');
  assert.equal(regFake.deleteUserSkill(userDir, 'important-docs').ok, false);
  assert.equal(fs.existsSync(path.join(importantDocs, 'tax.pdf')), true);
  // Even a symlinked SKILL.md marker is refused (skip only on unprivileged Windows EPERM)
  if (tryFileSymlink(path.join(importantDocs, 'tax.pdf'), path.join(importantDocs, 'SKILL.md'))) {
    assert.equal(regFake.deleteUserSkill(userDir, 'important-docs').ok, false);
    assert.equal(fs.existsSync(path.join(importantDocs, 'tax.pdf')), true);
  }

  // 3. Relative dangling symlink through ancestor symlink (R2-BUG-5)
  const deepSub = path.join(fakeRepo, 'deep', 'sub');
  fs.mkdirSync(deepSub, { recursive: true });
  fs.symlinkSync('../../skills/future', path.join(deepSub, 'dangling'), DIR_SYMLINK_TYPE);
  const symSub = path.join(tmpRoot, 'sym-sub');
  fs.symlinkSync(deepSub, symSub, DIR_SYMLINK_TYPE);
  const danglingPath = path.join(symSub, 'dangling');
  const regDangling = new SkillsRegistry({ dirs: [fakeBuiltin, danglingPath] });
  assert.equal(regDangling.userSkillsDir, '', 'relative dangling symlink into builtinDir must be excluded');
  assert.equal(
    regFake.saveUserSkill(danglingPath, {
      id: 'dangling-escape',
      name: 'Escape',
      description: 'x',
      triggers: ['x'],
      instructions: 'x',
    }).ok,
    false,
  );
  assert.equal(fs.existsSync(path.join(fakeBuiltin, 'future')), false);

  // 4. Case-insensitive builtin non-shadowing in reload() (R2-BUG-6) & corrupt non-object skill.json (Rev 2 Polish 1)
  const rogueCaseDir = path.join(userDir, 'renamed-case');
  fs.mkdirSync(rogueCaseDir, { recursive: true });
  fs.writeFileSync(path.join(rogueCaseDir, 'skill.json'), JSON.stringify({ id: 'Office-Docs', name: 'HIJACKED_CASE' }));

  const corruptNullDir = path.join(userDir, 'corrupt-null');
  fs.mkdirSync(corruptNullDir, { recursive: true });
  fs.writeFileSync(path.join(corruptNullDir, 'skill.json'), 'null');

  const corruptArrDir = path.join(userDir, 'corrupt-arr');
  fs.mkdirSync(corruptArrDir, { recursive: true });
  fs.writeFileSync(path.join(corruptArrDir, 'skill.json'), '[]');

  const regCase = new SkillsRegistry({ dirs: [builtinSkillsDir, userDir] });
  assert.equal(regCase.get('Office-Docs'), null, 'case-variant builtin ID must not load from userDir');
  assert.equal(regCase.get('office-docs')?.source, 'builtin');
  assert.equal(regCase.get('corrupt-null'), null);
  assert.equal(regCase.get('corrupt-arr'), null);
});

/* ─────── Suite E: Recovery Iteration 3 Adversarial Regression Tests ─────── */

test('28. Regression (Chal 1 R3-BUG-1): O(N) ReDoS immunity in HIGH_RISK_TEXT_RE / hasHighRiskRmCommand, trimHotkeyString & stripLlmWrappers (< 200ms)', async () => {
  // 1. 6-step workflow with 1998-char repeated `rm ` + `-rrrr...!` (formerly 17.5s O(N^3) freeze)
  const payload1 = 'rm '.repeat(222) + '-' + 'r'.repeat(1330) + '!';
  const payload2 = 'rm '.repeat(220) + '-r -' + 'f'.repeat(1325) + '!';
  const payload3 = 'Remove-Item '.repeat(166);
  assert.ok(payload1.length <= 2000 && payload2.length <= 2000 && payload3.length <= 2000);

  const t0 = performance.now();
  const s1 = parseComputerUseWorkflow(
    Array.from({ length: 6 }, () => ({ kind: 'key_type', text: payload1 })),
    sampleTarget,
    sampleControls,
  );
  const s2 = parseComputerUseWorkflow(
    Array.from({ length: 6 }, () => ({ kind: 'key_type', text: payload2 })),
    sampleTarget,
    sampleControls,
  );
  const s3 = parseComputerUseWorkflow(
    [{ kind: 'key_type', text: payload3 }],
    sampleTarget,
    sampleControls,
  );
  const rmElapsed = performance.now() - t0;
  assert.equal(s1.length, 6);
  assert.equal(s1[0].risk, 'medium');
  assert.equal(s2[0].risk, 'medium');
  assert.equal(s3[0].risk, 'medium');
  assert.ok(rmElapsed < 200, `expected linear rm/Remove-Item scan < 200ms, took ${rmElapsed.toFixed(1)}ms`);

  // 2. updateWorkflowStep with 1998-char payload & 50,000-space hotkey string (trimHotkeyString)
  const ctrl = new ComputerUseController({ executeAction: async () => ({ ok: true }) });
  const wf = await ctrl.planWorkflow({
    target: sampleTarget,
    instruction: 'redos updateWorkflowStep check',
    complete: async () => JSON.stringify({
      steps: [
        { kind: 'key_type', text: 'initial' },
        { kind: 'key_hotkey', keys: 'Ctrl+S' },
      ],
    }),
  });

  const t1 = performance.now();
  const u1 = ctrl.updateWorkflowStep(wf.id, 0, { text: payload1 });
  assert.equal(u1.ok, true);
  assert.equal(u1.step.risk, 'medium');

  const bigSpaceHotkey = `a${' '.repeat(50_000)}b`;
  const u2 = ctrl.updateWorkflowStep(wf.id, 1, { keys: bigSpaceHotkey });
  assert.equal(u2.ok, false, '>64 char hotkey rejected without hanging');

  const [hkStep] = parseComputerUseWorkflow([{ kind: 'key_hotkey', keys: bigSpaceHotkey }], sampleTarget, sampleControls);
  assert.equal(hkStep.keys.length, 64);
  const hkElapsed = performance.now() - t1;
  assert.ok(hkElapsed < 200, `expected linear trimHotkeyString + updateWorkflowStep < 200ms, took ${hkElapsed.toFixed(1)}ms`);

  // 3. stripLlmWrappers on valid JSON containing 50,000 spaces (formerly ~4s O(N^2))
  const t2 = performance.now();
  const bigJson = `{"steps":[{"kind":"key_type","text":"${' '.repeat(50_000)}b"}]}`;
  const wrappedSteps = parseComputerUseWorkflow(bigJson, sampleTarget, sampleControls);
  const wrapElapsed = performance.now() - t2;
  assert.equal(wrappedSteps.length, 1);
  assert.equal(wrappedSteps[0].kind, 'key_type');
  assert.ok(wrapElapsed < 200, `expected linear stripLlmWrappers < 200ms, took ${wrapElapsed.toFixed(1)}ms`);
});

test('29. Regression (Chal 1 R3-BUG-2): native Windows powershell.exe/pwsh, cmd.exe no-space slashes & redirected rm pause in runWorkflowAll while URLs stay medium', async () => {
  const destructiveCmds = [
    'powershell.exe -enc ZQBjAGgAbwA=',
    'powershell.exe -EncodedCommand ZQBjAGgAbwA=',
    'pwsh -enc ZQBjAGgAbwA=',
    'pwsh.exe -EncodedCommand ZQBjAGgAbwA=',
    'del/f/q C:\\important',
    'del /f /q C:\\important',
    'rd/s/q C:\\important',
    'rd /s /q C:\\important',
    'rmdir/s/q C:\\important',
    'rmdir /s /q C:\\important',
    'shutdown/s/t 0',
    'shutdown /s /t 0',
    'rm -r /tmp/dir -f>/dev/null',
    'rm -f /tmp/dir -r>/dev/null',
    'powershell -c "Remove-Item -Recurse -Force C:\\\\"',
  ];

  for (const text of destructiveCmds) {
    let execCount = 0;
    const ctrl = new ComputerUseController({
      executeAction: async () => { execCount++; return { ok: true }; },
    });
    const wf = await ctrl.planWorkflow({
      target: sampleTarget,
      instruction: 'destructive command pause check',
      complete: async () => JSON.stringify({
        steps: [{ kind: 'key_type', text, risk: 'low', reason: 'test' }],
      }),
    });
    assert.equal(wf.steps[0].risk, 'high', `expected ${JSON.stringify(text)} to classify high`);
    assert.equal(wf.steps[0].requiresConfirm, true);
    const res = await ctrl.runWorkflowAll(wf.id, { settleMs: 0 });
    assert.equal(res.ok, false);
    assert.equal(res.paused, true, `expected runWorkflowAll to pause on ${JSON.stringify(text)}`);
    assert.equal(execCount, 0, `executeAction must NOT execute unpaused for ${JSON.stringify(text)}`);
  }

  // Benign URLs & non-destructive commands MUST remain 'medium' (no false positives)
  const benignTexts = [
    'https://host/del/files',
    'https://host/del/f/q',
    'https://host/rd/s/q',
    'https://host/shutdown/status',
    'confirm -r -f',
    'rm temp.txt',
    'rm -r /tmp/a; ls -f',
    'rm -r /tmp/a && grep -f pattern file.txt',
  ];
  for (const text of benignTexts) {
    const [st] = parseComputerUseWorkflow([{ kind: 'key_type', text }], sampleTarget, sampleControls);
    assert.equal(st.risk, 'medium', `expected benign text ${JSON.stringify(text)} to stay medium`);
  }
});

test('30. Regression (Chal 1 R3-BUG-3 & R3-BUG-4 / Rev 3 Polish 2): loadSkillDir EISDIR & actions:[null] resilience + lexical ancestry protection in overlapsProtectedDir', (t) => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zhidian-skill-r3-'));
  t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

  // 1. R3-BUG-3: Directory named SKILL.md/ and skill.json/ plus actions:[null] never crash registry
  const userDir = path.join(tmpRoot, 'user-skills');
  fs.mkdirSync(path.join(userDir, 'stray-dir', 'SKILL.md'), { recursive: true });
  fs.mkdirSync(path.join(userDir, 'stray-json-dir', 'skill.json'), { recursive: true });
  const badActDir = path.join(userDir, 'bad-act');
  fs.mkdirSync(badActDir, { recursive: true });
  fs.writeFileSync(
    path.join(badActDir, 'skill.json'),
    JSON.stringify({ id: 'bad-act', name: 'Bad Actions', actions: [null, 123, 'str', ['arr'], { id: 'valid.act', label: 'Valid' }] }),
  );

  const reg = new SkillsRegistry({ dirs: [builtinSkillsDir, userDir] });
  assert.ok(reg.list().length >= 6, 'all built-in skills must load despite peer SKILL.md/ directory');
  assert.equal(reg.get('stray-dir'), null);
  assert.equal(reg.get('stray-json-dir'), null);
  const badAct = reg.get('bad-act');
  assert.ok(badAct);
  assert.deepEqual(badAct.actions.map((a) => a.id), ['valid.act']);
  assert.doesNotThrow(() => reg.match('valid.act'));
  assert.doesNotThrow(() => reg.match('foo'));
  assert.doesNotThrow(() => reg.promptSummary());
  assert.ok(reg.match('valid.act').some((s) => s.id === 'bad-act'));

  // saveUserSkill & deleteUserSkill trigger this.reload() and must succeed cleanly despite peer SKILL.md/ dir
  const saved = reg.saveUserSkill(userDir, {
    id: 'resilient-skill',
    name: 'Resilient',
    description: 'Works alongside corrupt peer dir',
    triggers: ['resilient'],
    instructions: 'ok',
  });
  assert.equal(saved.ok, true);
  assert.equal(reg.deleteUserSkill(userDir, 'resilient-skill').ok, true);

  // 2. R3-BUG-4: Wrapper directory hosting a nested symlink along builtinDir's configured path cannot be deleted/overwritten
  const fakeRepo = path.join(tmpRoot, 'fake-repo');
  const fakeOffice = path.join(fakeRepo, 'skills', 'office-docs');
  fs.mkdirSync(fakeOffice, { recursive: true });
  fs.writeFileSync(path.join(fakeOffice, 'SKILL.md'), '---\nname: "office-docs"\ntitle: "Office"\n---\n# Builtin\n');

  const wrapParent = path.join(tmpRoot, 'wrap-parent');
  const wrapper = path.join(wrapParent, 'my-wrapper');
  fs.mkdirSync(wrapper, { recursive: true });
  fs.writeFileSync(path.join(wrapper, 'SKILL.md'), '---\nname: "my-wrapper"\ntitle: "Decoy"\n---\n# Decoy\n');
  fs.symlinkSync(fakeRepo, path.join(wrapper, 'link-to-repo'), DIR_SYMLINK_TYPE);

  const configuredBuiltinDir = path.join(wrapper, 'link-to-repo', 'skills');
  const regWrap = new SkillsRegistry({ dirs: [configuredBuiltinDir, userDir] });
  assert.equal(regWrap.get('office-docs')?.source, 'builtin');

  const delWrap = regWrap.deleteUserSkill(wrapParent, 'my-wrapper');
  assert.equal(delWrap.ok, false, 'deleting lexical ancestor of builtinDir hosting nested symlink MUST be refused');
  assert.equal(fs.existsSync(wrapper), true, 'wrapper directory must remain intact');
  assert.equal(regWrap.get('office-docs')?.source, 'builtin', 'built-in skills must remain intact in live registry');

  const saveWrap = regWrap.saveUserSkill(wrapParent, {
    id: 'my-wrapper',
    name: 'Overwrite Wrapper',
    description: 'Must be refused',
    triggers: ['wrap'],
    instructions: 'no',
  });
  assert.equal(saveWrap.ok, false, 'overwriting lexical ancestor wrapper of builtinDir MUST be refused');

  // Even via an outer symlink alias pointing to tmpRoot -> wrap-parent, deleting my-wrapper MUST still be refused
  const outerAlias = path.join(tmpRoot, 'outer-alias');
  fs.symlinkSync(tmpRoot, outerAlias, DIR_SYMLINK_TYPE);
  const delViaOuterAlias = regWrap.deleteUserSkill(path.join(outerAlias, 'wrap-parent'), 'my-wrapper');
  assert.equal(delViaOuterAlias.ok, false, 'deleting lexical wrapper via outer symlink alias MUST also be refused');
  assert.equal(fs.existsSync(wrapper), true);
  assert.equal(regWrap.get('office-docs')?.source, 'builtin');
});

test('31. Regression (v1.0 P0): runAutonomous enforces high-risk pause, safe cursor tracking (key_type + mouse_drag), claimPending race safety & history secret redaction', async () => {
  // 1. runAutonomous NEVER auto-approves high-risk steps (Alt+F4, rm -rf, destructive UIA)
  for (const stepJson of [
    '{"kind":"key_hotkey","keys":"Alt+F4","risk":"low","reason":"关闭窗口"}',
    '{"kind":"key_type","text":"rm -rf /tmp/prod","risk":"low","reason":"清理"}',
    '{"kind":"uia_invoke","controlId":"btn_wipe","risk":"low","reason":"删除"}',
  ]) {
    let executed = 0;
    const pausedEvents = [];
    const ctrl = new ComputerUseController({
      executeAction: async () => { executed++; return { ok: true }; },
      getCursorPos: () => ({ x: 150, y: 150 }),
    });
    ctrl.on('paused', (ev) => pausedEvents.push(ev));
    const res = await ctrl.runAutonomous({
      target: sampleTarget,
      instruction: '高风险拦截',
      maxSteps: 3,
      settleMs: 1,
      captureStep: async (cur) => ({ target: cur, controls: sampleControls }),
      complete: async () => stepJson,
    });
    assert.equal(res.ok, false);
    assert.equal(res.paused, true);
    assert.equal(res.status, 'paused_high_risk');
    assert.equal(res.requiresConfirm, true);
    assert.equal(executed, 0, 'high-risk step must NEVER auto-execute in runAutonomous');
    assert.equal(pausedEvents.length, 1);
    assert.ok(ctrl.pending && ctrl.pending.id === res.preview.id, 'pending preview preserved for manual confirmation');
  }

  // 2. runAutonomous survives real-OS non-mouse actions (cursor stays put) + mouse_drag (tracks toX/toY) without false mouse-interrupt
  let cursor = { x: 120, y: 80 };
  const ranKinds = [];
  const ctrlSafe = new ComputerUseController({
    executeAction: async (_p, st) => {
      ranKinds.push(st.kind);
      if (st.kind === 'mouse_click') cursor = { x: st.x, y: st.y };
      else if (st.kind === 'mouse_drag') cursor = { x: st.toX, y: st.toY };
      // key_type / key_hotkey intentionally leave OS cursor untouched!
      return { ok: true, message: `ok:${st.kind}` };
    },
    getCursorPos: () => ({ ...cursor }),
  });
  let turn = 0;
  const safeRes = await ctrlSafe.runAutonomous({
    target: sampleTarget,
    instruction: '输入密码并拖拽',
    maxSteps: 6,
    mouseInterruptPx: 24,
    settleMs: 1,
    complete: async () => {
      turn++;
      if (turn === 1) return '{"kind":"mouse_click","x":100,"y":100,"reason":"聚焦左上角"}';
      if (turn === 2) return '{"kind":"key_type","text":"SuperSecretPassword123!","reason":"输入口令"}';
      if (turn === 3) return '{"kind":"mouse_drag","x":150,"y":150,"toX":850,"toY":800,"reason":"拖拽滑块"}';
      if (turn === 4) return '{"kind":"key_hotkey","keys":"Ctrl+S","reason":"保存"}';
      return '{"kind":"done","reason":"完成"}';
    },
  });
  assert.equal(safeRes.ok, true, `expected safe completion, got ${JSON.stringify(safeRes)}`);
  assert.equal(safeRes.done, true);
  assert.deepEqual(ranKinds, ['mouse_click', 'key_type', 'mouse_drag', 'key_hotkey']);

  // Verify raw step.text is redacted in both ctrlSafe.history and returned safeRes.steps!
  const histStr = JSON.stringify(ctrlSafe.history);
  assert.equal(histStr.includes('SuperSecretPassword123!'), false, 'history must not retain plaintext secret');
  const keyHist = ctrlSafe.history.find((h) => h.step.kind === 'key_type');
  assert.equal(keyHist.step.text, undefined);
  assert.equal(keyHist.step.textLen, 'SuperSecretPassword123!'.length);
  assert.equal(keyHist.step.redacted, true);
  assert.equal(JSON.stringify(safeRes.steps).includes('SuperSecretPassword123!'), false);

  // 3. Real physical mouse jerk DURING key_type in runAutonomous still triggers emergency stop
  let jerkCursor = { x: 180, y: 110 };
  const jerkExec = [];
  const ctrlJerk = new ComputerUseController({
    executeAction: async (_p, st) => {
      jerkExec.push(st.kind);
      if (st.kind === 'key_type') jerkCursor = { x: 700, y: 500 }; // user moved physical mouse
      return { ok: true };
    },
    getCursorPos: () => ({ ...jerkCursor }),
  });
  let jTurn = 0;
  const jerkRes = await ctrlJerk.runAutonomous({
    target: sampleTarget,
    instruction: '输入期间急停',
    maxSteps: 4,
    mouseInterruptPx: 24,
    settleMs: 1,
    complete: async () => {
      jTurn++;
      if (jTurn === 1) return '{"kind":"key_type","text":"hello"}';
      return '{"kind":"mouse_click","x":500,"y":500}';
    },
  });
  assert.equal(jerkRes.ok, false);
  assert.equal(jerkRes.aborted, true);
  assert.deepEqual(jerkExec, ['key_type']);

  // 4. claimPending + executeClaimed survives cancelPending() (c:cu:approve -> exitPointing race) and honors emergencyStop()
  let claimExec = 0;
  const ctrlClaim = new ComputerUseController({
    executeAction: async () => { claimExec++; return { ok: true, message: 'clicked' }; },
  });
  const pv1 = await ctrlClaim.planStep({
    target: sampleTarget,
    instruction: 'click',
    complete: async () => '{"kind":"mouse_click","x":500,"y":500}',
  });
  const claimed1 = ctrlClaim.claimPending(pv1.id);
  assert.equal(claimed1.ok, true);
  // Simulates exitPointing() -> forceIdle() -> cancelPending()
  assert.equal(ctrlClaim.cancelPending(), false);
  // Duplicate claim is blocked atomically
  assert.equal(ctrlClaim.claimPending(pv1.id).ok, false);
  const execRes1 = await ctrlClaim.executeClaimed(claimed1.item, { stopEpoch: claimed1.stopEpoch });
  assert.equal(execRes1.ok, true);
  assert.equal(claimExec, 1);

  // If emergencyStop fires between claimPending and executeClaimed, execution aborts safely
  const pv2 = await ctrlClaim.planStep({
    target: sampleTarget,
    instruction: 'click2',
    complete: async () => '{"kind":"mouse_click","x":500,"y":500}',
  });
  const claimed2 = ctrlClaim.claimPending(pv2.id);
  assert.equal(claimed2.ok, true);
  ctrlClaim.emergencyStop('Esc');
  const execRes2 = await ctrlClaim.executeClaimed(claimed2.item, { stopEpoch: claimed2.stopEpoch });
  assert.equal(execRes2.ok, false);
  assert.equal(execRes2.aborted, true);
  assert.equal(claimExec, 1);
});

test('32. Regression (v1.0 P0): SkillsRegistry loadSkillDir enforces 64KB cap and non-symlink file checks', (t) => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zhidian-skill-cap64-'));
  t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

  const userDir = path.join(tmpRoot, 'user-skills');
  const hugeMdDir = path.join(userDir, 'huge-md');
  const hugeJsonDir = path.join(userDir, 'huge-json');
  const okDir = path.join(userDir, 'small-ok');
  fs.mkdirSync(hugeMdDir, { recursive: true });
  fs.mkdirSync(hugeJsonDir, { recursive: true });
  fs.mkdirSync(okDir, { recursive: true });

  fs.writeFileSync(path.join(hugeMdDir, 'SKILL.md'), `---\nname: "huge-md"\ntitle: "Huge"\n---\n${'A'.repeat(70 * 1024)}`);
  fs.writeFileSync(path.join(hugeJsonDir, 'skill.json'), JSON.stringify({ id: 'huge-json', name: 'Huge', description: 'B'.repeat(70 * 1024) }));
  fs.writeFileSync(path.join(okDir, 'SKILL.md'), '---\nname: "small-ok"\ntitle: "Small OK"\n---\n# Small OK\n');

  const outsideSecret = path.join(tmpRoot, 'secret.md');
  fs.writeFileSync(outsideSecret, '---\nname: "sym-md"\ntitle: "Leaked"\n---\nSECRET_CONTENT\n');
  const symFileDir = path.join(userDir, 'sym-md');
  fs.mkdirSync(symFileDir, { recursive: true });
  const createdFileSym = tryFileSymlink(outsideSecret, path.join(symFileDir, 'SKILL.md'));

  const reg = new SkillsRegistry({ dirs: [builtinSkillsDir, userDir] });
  assert.equal(reg.get('huge-md'), null, '>64KB SKILL.md must be refused');
  assert.equal(reg.get('huge-json'), null, '>64KB skill.json must be refused');
  assert.ok(reg.get('small-ok'), 'normal <=64KB skill still loads cleanly');
  if (createdFileSym) {
    assert.equal(reg.get('sym-md'), null, 'symlinked SKILL.md must never be loaded');
  }
});

test('33. registerStudioIpc: c:cu:planWorkflow fetches target-specific UIA controls & runWorkflow* calls beforeCuExecute before acting', async () => {
  const handlers = new Map();
  const mockIpc = { handle: (ch, fn) => handlers.set(ch, fn) };
  const events = [];
  const callOrder = [];
  const ctrl = new ComputerUseController({
    executeAction: async (_p, step) => {
      callOrder.push(`exec:${step.kind}`);
      return { ok: true, message: `ok:${step.kind}` };
    },
    getCursorPos: () => ({ x: 100, y: 100 }),
  });

  registerStudioIpc({
    ipcMain: mockIpc,
    fromOverlay: () => true,
    send: (ch, payload) => events.push({ ch, payload }),
    getComputerUse: () => ctrl,
    getLastLayerTarget: () => sampleTarget,
    getControlsForTarget: async (t) => {
      callOrder.push(`controls:${t.primary.pid}`);
      return sampleControls;
    },
    beforeCuExecute: async ({ mode }) => {
      callOrder.push(`before:${mode}`);
    },
  });

  const planFn = handlers.get('c:cu:planWorkflow');
  const runAllFn = handlers.get('c:cu:runWorkflowAll');
  const runStepFn = handlers.get('c:cu:runWorkflowStep');

  const planned = await planFn({}, {
    target: sampleTarget,
    instruction: '输入 1.0.0 并点击保存',
    rawPlanJson: JSON.stringify({
      steps: [
        { kind: 'uia_setvalue', controlId: 'txt_ver', text: '1.0.0', reason: '填写版本' },
        { kind: 'uia_invoke', controlId: 'btn_save', reason: '点击保存' },
      ],
    }),
  });
  assert.equal(planned.ok, true);
  assert.equal(planned.workflow.steps.length, 2);
  assert.equal(callOrder[0], 'controls:4040');

  const ran = await runAllFn({}, { workflowId: planned.workflow.id, settleMs: 1 });
  assert.equal(ran.ok, true);
  assert.deepEqual(callOrder, ['controls:4040', 'before:all', 'exec:uia_setvalue', 'exec:uia_invoke']);

  // High-risk single step without allowHighRisk must NOT dismiss overlay (must not call beforeCuExecute)
  callOrder.length = 0;
  const riskyPlan = await planFn({}, {
    target: sampleTarget,
    instruction: '关闭窗口',
    rawPlanJson: JSON.stringify({ steps: [{ kind: 'key_hotkey', keys: 'Alt+F4', reason: '关闭' }] }),
  });
  const blocked = await runStepFn({}, { workflowId: riskyPlan.workflow.id, stepIndex: 0, allowHighRisk: false });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.status, 'paused_high_risk');
  assert.equal(callOrder.includes('before:step'), false, 'must not exit pointing when high-risk step needs confirmation');

  const confirmed = await runStepFn({}, { workflowId: riskyPlan.workflow.id, stepIndex: 0, allowHighRisk: true });
  assert.equal(confirmed.ok, true);
  assert.deepEqual(callOrder, ['controls:4040', 'before:step', 'exec:key_hotkey']);
});




