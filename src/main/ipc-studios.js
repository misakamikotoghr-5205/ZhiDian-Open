// Strictly Electron-free Studio IPC wiring & model HUD metadata helper (Contract E).
// Accepts `ipcMain` and runtime getters via dependency injection so pure-Node tests can load it cleanly.
import fs from 'node:fs';
import { getModel } from './local/catalog.js';
import { switchInstalledModel } from './local/model-switch.js';
import { getModelBudgets } from '../core/model-budgets.js';
import { PptStudioService } from './office/ppt-studio.js';
import { ImageStudioService } from './office/image-studio.js';
import { SheetStudioService } from './office/sheet-studio.js';
import { DocDiffService } from './office/diff-service.js';

/** Build compact active + installed local model metadata for #modelhud and #modelpop. */
export function buildModelHudMeta(runtime) {
  if (!runtime) return { activeModelMeta: null, installedModelsMeta: [] };
  const active = typeof runtime.activeModel === 'function' ? runtime.activeModel() : null;
  const budgets = typeof runtime.budgets === 'function' ? runtime.budgets() : (active ? getModelBudgets(active) : null);
  const activeModelMeta = active ? {
    id: active.id,
    label: active.label,
    shortBadge: active.shortBadge || budgets?.shortBadge || active.label,
    tier: active.tier,
    ...(budgets || {}),
  } : null;
  const installedIds = typeof runtime.installedModels === 'function' ? runtime.installedModels() : [];
  const installedModelsMeta = installedIds
    .map((id) => getModel(id))
    .filter(Boolean)
    .map((m) => {
      const mb = getModelBudgets(m);
      return {
        id: m.id,
        label: m.label,
        shortBadge: m.shortBadge || mb.shortBadge || m.label,
        tier: m.tier,
        modelTier: mb.modelTier,
        installed: true,
      };
    });
  return { activeModelMeta, installedModelsMeta };
}

/** Normalize c:organize:plan payload: accepts legacy string[] or { files, baseDir, mode, customRule }. */
export function parseOrganizePlanArg(arg, fallbackFiles = []) {
  if (Array.isArray(arg)) {
    return { files: arg.length ? arg : fallbackFiles, opts: {} };
  }
  const obj = (arg && typeof arg === 'object') ? arg : {};
  const files = Array.isArray(obj.files) && obj.files.length ? obj.files : fallbackFiles;
  const opts = {};
  if (obj.baseDir) opts.baseDir = obj.baseDir;
  if (obj.mode) opts.mode = obj.mode;
  if (obj.customRule) opts.customRule = obj.customRule;
  return { files, opts };
}

/** Check whether an Office actionId is enabled under SkillsRegistry (actions unclaimed by skills stay enabled). */
export function isOfficeActionEnabled(skillsRegistry, actionId) {
  if (!skillsRegistry || typeof skillsRegistry.list !== 'function') return true;
  const all = skillsRegistry.list();
  const owners = all.filter((s) => Array.isArray(s.actions) && s.actions.some((a) => (typeof a === 'string' ? a : a?.id) === actionId));
  return owners.length === 0 || owners.some((s) => s.enabled !== false);
}

/**
 * Register all Contract E interactive studio, model-switch, workflow, skill, and archive memory IPC handlers.
 */
export function registerStudioIpc(deps) {
  const {
    ipcMain,
    fromOverlay = () => false,
    fromSettings = () => false,
    send = () => {},
    toast = () => {},
    pushSettings = () => {},
    publicConfig = () => ({}),
    getSettings = () => ({}),
    updateSettings = () => {},
    getRuntime = () => null,
    getBrain = () => null,
    getState = () => ({}),
    getDesktopContext = () => null,
    getComputerUse = () => null,
    getLastLayerTarget = () => null,
    getControlsForTarget = null,
    beforeCuExecute = null,
    withCuEscapeStop = null,
    getAutoArchiver = () => null,
    getSkillsRegistry = () => null,
    getImageModels = () => null,
    userSkillsDir = () => '',
    documentsDir = () => '',
    tools = {},
  } = deps || {};

  const allow = (e) => {
    if (!(fromOverlay(e) || fromSettings(e))) return false;
    if (e && typeof e === 'object' && ('senderFrame' in e || 'sender' in e)) {
      return Boolean(e.senderFrame && e.sender?.mainFrame && e.senderFrame === e.sender.mainFrame);
    }
    return true;
  };
  const completeFn = () => {
    const b = getBrain();
    return b?.available?.() && typeof b.complete === 'function' ? (args) => b.complete(args) : null;
  };
  const docsDir = () => (typeof documentsDir === 'function' ? documentsDir() : String(documentsDir || ''));

  const pptService = new PptStudioService({
    documentsDir: docsDir(),
    tools,
    complete: (args) => {
      const fn = completeFn();
      return fn ? fn(args) : null;
    },
  });
  const imgService = new ImageStudioService({
    imageModels: getImageModels(),
    tools,
    documentsDir: docsDir(),
  });
  const sheetService = new SheetStudioService({
    defaultOutputDir: docsDir(),
    defaultTemplate: getSettings()?.actions?.template || 'business',
  });
  const diffOpenPdf = typeof tools.openPdf === 'function'
    ? async (filePath) => {
        const pdf = await tools.openPdf(filePath);
        return pdf && typeof pdf.pageText !== 'function' && typeof pdf.text === 'function'
          ? { ...pdf, pageText: (p) => pdf.text(p) }
          : pdf;
      }
    : null;
  const diffService = new DocDiffService({
    outputDir: docsDir(),
    openPdf: diffOpenPdf,
    htmlToPdf: tools.htmlToPdf || null,
    complete: (args) => {
      const fn = completeFn();
      return fn ? fn(args) : null;
    },
  });

  let activeBlueprintId = null;

  // Local installed-model quick switch (Security Invariant #1)
  ipcMain.handle('c:local:switchInstalledModel', (e, modelIdOrObj) => {
    if (!allow(e)) return { ok: false, error: '请求无效。' };
    const modelId = typeof modelIdOrObj === 'string' ? modelIdOrObj : modelIdOrObj?.modelId;
    const res = switchInstalledModel({
      modelId,
      runtime: getRuntime(),
      updateSettings,
      isBusy: () => Boolean(getRuntime()?.installing || getState()?.ask || getDesktopContext()?.busy),
    });
    if (res?.ok) {
      send('config', publicConfig());
      pushSettings();
    }
    return res;
  });

  // PPT Blueprint Studio (Contract B + E)
  ipcMain.handle('c:ppt:draft', async (e, req = {}) => {
    if (!allow(e)) return { ok: false, error: '请求无效。' };
    const defaultTpl = getSettings()?.actions?.template || 'business';
    const res = await pptService.draft({ template: defaultTpl, ...(req || {}), complete: completeFn() });
    if (res?.ok && res.blueprint) {
      activeBlueprintId = res.blueprint.id;
      send('ppt:blueprint', res.blueprint);
    }
    return res;
  });
  ipcMain.handle('c:ppt:refine', async (e, req = {}) => {
    if (!allow(e)) return { ok: false, error: '请求无效。' };
    const res = await pptService.refine({ blueprintId: activeBlueprintId, ...(req || {}), complete: completeFn() });
    if (res?.ok && res.blueprint) {
      activeBlueprintId = res.blueprint.id;
      send('ppt:blueprint', res.blueprint);
    }
    return res;
  });
  ipcMain.handle('c:ppt:audit', async (e, req = {}) => {
    if (!allow(e)) return { ok: false, error: '请求无效。' };
    return pptService.audit({ blueprintId: activeBlueprintId, ...(req || {}), complete: completeFn() });
  });
  ipcMain.handle('c:ppt:attachImage', (e, req = {}) => {
    if (!allow(e)) return { ok: false, error: '请求无效。' };
    const res = pptService.attachImage({ blueprintId: activeBlueprintId, ...(req || {}) });
    if (res?.ok && res.blueprint) send('ppt:blueprint', res.blueprint);
    return res;
  });
  ipcMain.handle('c:ppt:appendSlides', (e, req = {}) => {
    if (!allow(e)) return { ok: false, error: '请求无效。' };
    const res = pptService.appendSlides({ blueprintId: activeBlueprintId, ...(req || {}) });
    if (res?.ok && res.blueprint) send('ppt:blueprint', res.blueprint);
    return res;
  });
  ipcMain.handle('c:ppt:undo', (e, req = {}) => {
    if (!allow(e)) return { ok: false, error: '请求无效。' };
    const res = pptService.undo({ blueprintId: activeBlueprintId, ...(req || {}) });
    if (res?.ok && res.blueprint) send('ppt:blueprint', res.blueprint);
    return res;
  });
  ipcMain.handle('c:ppt:export', async (e, req = {}) => {
    if (!allow(e)) return { ok: false, error: '请求无效。' };
    const res = await pptService.exportPptx({ blueprintId: activeBlueprintId, ...(req || {}) });
    if (res?.ok && res.path) toast(`已导出 PPTX：${res.slides} 页`);
    return res;
  });

  // Image Studio (Contract C + E)
  ipcMain.handle('c:imgstudio:open', async (e, req = {}) => {
    if (!allow(e)) return { ok: false, error: '请求无效。' };
    const res = await imgService.open(req || {});
    if (res?.ok) send('imgstudio:state', res);
    return res;
  });
  ipcMain.handle('c:imgstudio:preview', async (e, req = {}) => {
    if (!allow(e)) return { ok: false, error: '请求无效。' };
    const res = await imgService.preview(req || {});
    if (res?.ok) send('imgstudio:state', res);
    return res;
  });
  ipcMain.handle('c:imgstudio:undo', async (e, req = {}) => {
    if (!allow(e)) return { ok: false, error: '请求无效。' };
    const res = await imgService.undo(req || {});
    if (res?.ok) send('imgstudio:state', res);
    return res;
  });
  ipcMain.handle('c:imgstudio:export', async (e, req = {}) => {
    if (!allow(e)) return { ok: false, error: '请求无效。' };
    const res = await imgService.exportPng(req || {});
    if (res?.ok && res.path) toast('已导出 PNG 成片');
    return res;
  });
  ipcMain.handle('c:imgstudio:sendToPpt', async (e, req = {}) => {
    if (!allow(e)) return { ok: false, error: '请求无效。' };
    const exp = await imgService.exportPng({ sessionId: req?.sessionId, outputDir: req?.outputDir });
    if (!exp?.ok) return exp;
    const targetId = req?.blueprintId || activeBlueprintId;
    const res = (targetId && pptService.get(targetId))
      ? pptService.attachImage({ blueprintId: targetId, slideId: req?.slideId, imagePath: exp.path, caption: req?.caption || 'AI 图像工坊成片' })
      : await pptService.draft({ files: [exp.path], title: req?.title || '图像成片演示', template: getSettings()?.actions?.template || 'business' });
    if (res?.ok && res.blueprint) {
      activeBlueprintId = res.blueprint.id;
      send('ppt:blueprint', res.blueprint);
    }
    return { ...res, imagePath: exp.path };
  });

  // Sheet Studio (Contract C + E)
  ipcMain.handle('c:sheetstudio:open', async (e, req = {}) => {
    if (!allow(e)) return { ok: false, error: '请求无效。' };
    const res = await sheetService.open(req || {});
    if (res?.ok) send('sheetstudio:state', res);
    return res;
  });
  ipcMain.handle('c:sheetstudio:transform', async (e, req = {}) => {
    if (!allow(e)) return { ok: false, error: '请求无效。' };
    const res = await sheetService.transform(req || {});
    if (res?.ok) send('sheetstudio:state', res);
    return res;
  });
  ipcMain.handle('c:sheetstudio:undo', (e, req = {}) => {
    if (!allow(e)) return { ok: false, error: '请求无效。' };
    const sessionId = typeof req === 'string' ? req : req?.sessionId;
    const res = sheetService.undo({ sessionId });
    if (res?.ok) send('sheetstudio:state', res);
    return res;
  });
  ipcMain.handle('c:sheetstudio:exportXlsx', async (e, req = {}) => {
    if (!allow(e)) return { ok: false, error: '请求无效。' };
    const res = await sheetService.exportFormulaXlsx({ template: getSettings()?.actions?.template || 'business', ...(req || {}) });
    if (res?.ok && res.path) toast(`已导出公式工作簿（${res.formulaCount || 0} 个公式）`);
    return res;
  });
  ipcMain.handle('c:sheetstudio:sendToPpt', async (e, req = {}) => {
    if (!allow(e)) return { ok: false, error: '请求无效。' };
    const slideRes = sheetService.toPptSlides({ sessionId: req?.sessionId });
    if (!slideRes?.ok) return slideRes;
    const targetId = req?.blueprintId || activeBlueprintId;
    const res = (targetId && pptService.get(targetId))
      ? pptService.appendSlides({ blueprintId: targetId, slides: slideRes.slides, sourceFiles: slideRes.sourceFile ? [slideRes.sourceFile] : [] })
      : await pptService.draft({
        files: slideRes.sourceFile ? [slideRes.sourceFile.path || slideRes.sourceFile] : [],
        extraSlides: slideRes.slides,
        title: req?.title || '经营数据透视汇报',
        template: getSettings()?.actions?.template || 'business',
      });
    if (res?.ok && res.blueprint) {
      activeBlueprintId = res.blueprint.id;
      send('ppt:blueprint', res.blueprint);
    }
    return res;
  });

  // Redline Diff Studio (Contract C + E)
  ipcMain.handle('c:diff:compare', async (e, req = {}) => {
    if (!allow(e)) return { ok: false, error: '请求无效。' };
    const res = await diffService.compare({ ...(req || {}), complete: completeFn() });
    if (res?.ok) send('diff:result', res);
    return res;
  });
  ipcMain.handle('c:diff:export', async (e, req = {}) => {
    if (!allow(e)) return { ok: false, error: '请求无效。' };
    const res = await diffService.exportReport({ htmlToPdf: tools.htmlToPdf || null, ...(req || {}) });
    if (res?.ok && res.path) toast('已导出红线差异报告');
    return res;
  });
  ipcMain.handle('c:diff:sendToPpt', async (e, req = {}) => {
    if (!allow(e)) return { ok: false, error: '请求无效。' };
    const slideRes = diffService.toPptSlides(req || {});
    if (!slideRes?.ok) return slideRes;
    const res = await pptService.draft({
      files: [],
      preset: 'legal-review',
      title: req?.title || '合同红线差异法务评审',
      extraSlides: slideRes.slides,
      template: getSettings()?.actions?.template || 'business',
    });
    if (res?.ok && res.blueprint) {
      activeBlueprintId = res.blueprint.id;
      send('ppt:blueprint', res.blueprint);
    }
    return res;
  });

  // Multi-Step Computer Use Workflows (Contract D + E)
  ipcMain.handle('c:cu:planWorkflow', async (e, req = {}) => {
    const cu = getComputerUse();
    if (!allow(e) || !cu) return { ok: false, error: 'Computer Use 引擎未就绪。' };
    const target = req?.target || getLastLayerTarget();
    if (!target?.primary) return { ok: false, error: '请先框选窗口或识别进程图层。' };
    const fn = completeFn();
    if (!fn && !req?.rawPlanJson) return { ok: false, error: '请先就绪本地或云端模型后再规划多步操作。' };
    try {
      const controls = Array.isArray(req?.controls)
        ? req.controls
        : typeof getControlsForTarget === 'function'
          ? await getControlsForTarget(target)
          : (getState()?.fileSnapshot?.controls ?? []);
      const wf = await cu.planWorkflow({
        target,
        instruction: String(req?.instruction ?? '').slice(0, 600),
        controls,
        complete: req?.rawPlanJson ? async () => req.rawPlanJson : fn,
      });
      send('cu:workflow', wf);
      return { ok: true, workflow: wf };
    } catch (err) {
      return { ok: false, error: err?.message ?? String(err) };
    }
  });
  let cuStarting = false;
  const isLiveWorkflow = (cu, wf) => {
    if (!cu || cu.running || cuStarting || !wf) return false;
    const nowMs = typeof cu.now === 'function' ? cu.now() : Date.now();
    const ttlMs = Number.isFinite(cu.workflowTtlMs) ? cu.workflowTtlMs : 120_000;
    if (Number.isFinite(wf.createdAt) && nowMs - wf.createdAt > ttlMs) return false;
    return true;
  };
  const isPlainObj = (v) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
    const proto = Object.getPrototypeOf(v);
    return proto === Object.prototype || proto === null;
  };
  ipcMain.handle('c:cu:updateWorkflowStep', (e, req) => {
    const cu = getComputerUse();
    if (!allow(e) || !cu) return { ok: false, error: 'Computer Use 引擎未就绪。' };
    if (cuStarting || cu.running) {
      return { ok: false, error: '当前交互任务正在执行，无法修改步骤。' };
    }
    if (typeof cu.updateWorkflowStep !== 'function') {
      return { ok: false, error: '当前引擎不支持修改工作流步骤。' };
    }
    if (!isPlainObj(req)) {
      return { ok: false, error: '无效的步骤更新参数。' };
    }
    if ('patch' in req && !isPlainObj(req.patch)) {
      return { ok: false, error: '无效的步骤更新参数。' };
    }
    const workflowId = req.workflowId ?? req.id;
    const rawIdx = req.stepIndex ?? req.index;
    if (!Number.isInteger(rawIdx) || rawIdx < 0) {
      return { ok: false, error: '无效的步骤索引。' };
    }
    const basePatch = ('patch' in req) ? req.patch : {};
    const patch = {
      ...basePatch,
      ...('enabled' in req ? { enabled: req.enabled } : {}),
      ...('text' in req ? { text: req.text } : {}),
      ...('keys' in req ? { keys: req.keys } : {}),
      ...('reason' in req ? { reason: req.reason } : {}),
    };
    const res = cu.updateWorkflowStep(workflowId, rawIdx, patch);
    if (res?.ok) {
      const workflow = cu.getWorkflow?.(workflowId) ?? null;
      return { ok: true, step: res.step, workflow };
    }
    return res;
  });
  ipcMain.handle('c:cu:runWorkflowStep', async (e, req = {}) => {
    const cu = getComputerUse();
    if (!allow(e) || !cu) return { ok: false, error: 'Computer Use 引擎未就绪。' };
    const workflowId = req?.workflowId ?? req?.id;
    const stepIndex = req?.stepIndex ?? req?.index;
    if (cuStarting) {
      const msg = '已有正在运行的交互任务。';
      return { ok: false, stepIndex, status: 'failed', error: msg, message: msg };
    }
    const allowHighRisk = (req?.allowHighRisk ?? req?.opts?.allowHighRisk) === true;
    const wf = cu.getWorkflow?.(workflowId);
    const rawWf = cu.workflows?.get?.(workflowId);
    const consumedSteps = rawWf?.consumedSteps ?? wf?.consumedSteps;
    const validIndex = Number.isInteger(stepIndex) && stepIndex >= 0;
    const step = validIndex ? wf?.steps?.[stepIndex] : null;
    const willRun = Boolean(
      isLiveWorkflow(cu, wf)
      && step
      && step.enabled !== false
      && step.status !== 'done'
      && step.status !== 'skipped'
      && step.status !== 'failed'
      && step.status !== 'running'
      && step.status !== 'aborted'
      && (!consumedSteps || !consumedSteps.has(step.id))
      && (step.risk !== 'high' || allowHighRisk),
    );
    if (willRun) cuStarting = true;
    let res;
    try {
      const wrap = (willRun && typeof withCuEscapeStop === 'function') ? withCuEscapeStop : (fn) => fn();
      res = await wrap(async () => {
        const epochBefore = cu._stopEpoch;
        if (willRun && typeof beforeCuExecute === 'function') {
          await beforeCuExecute({ workflowId, stepIndex, mode: 'step', target: wf?.target });
        }
        if (willRun && typeof epochBefore === 'number' && cu._stopEpoch !== epochBefore) {
          const msg = '用户按下 Esc 紧急中止。';
          return { ok: false, aborted: true, stepIndex, status: 'aborted', reason: msg, error: msg, message: msg };
        }
        return cu.runWorkflowStep(workflowId, stepIndex, { allowHighRisk });
      });
    } finally {
      if (willRun) cuStarting = false;
    }
    send('cu:stepStatus', res);
    if (willRun && (res?.message || res?.error)) {
      toast(res.message || res.error, res.ok ? 'info' : 'error');
    }
    return res;
  });
  ipcMain.handle('c:cu:runWorkflowAll', async (e, req = {}) => {
    const cu = getComputerUse();
    if (!allow(e) || !cu) return { ok: false, error: 'Computer Use 引擎未就绪。' };
    if (cuStarting) {
      const msg = '已有正在运行的交互任务。';
      return { ok: false, error: msg, message: msg, steps: [] };
    }
    const workflowId = typeof req === 'string' ? req : (req?.workflowId ?? req?.id);
    const cuCfg = getSettings()?.computerUse ?? {};
    const wf = cu.getWorkflow?.(workflowId);
    const rawWf = cu.workflows?.get?.(workflowId);
    const consumedSteps = rawWf?.consumedSteps ?? wf?.consumedSteps;
    const firstPending = wf?.steps?.find((s) => s.enabled !== false && s.status !== 'done' && s.status !== 'skipped');
    const willRun = Boolean(
      isLiveWorkflow(cu, wf)
      && firstPending
      && firstPending.status !== 'failed'
      && firstPending.status !== 'running'
      && firstPending.status !== 'aborted'
      && (!consumedSteps || !consumedSteps.has(firstPending.id))
      && firstPending.risk !== 'high',
    );
    if (willRun) cuStarting = true;
    let res;
    try {
      const wrap = (willRun && typeof withCuEscapeStop === 'function') ? withCuEscapeStop : (fn) => fn();
      res = await wrap(async () => {
        const epochBefore = cu._stopEpoch;
        if (willRun && typeof beforeCuExecute === 'function') {
          await beforeCuExecute({ workflowId, mode: 'all', target: wf?.target });
        }
        if (willRun && typeof epochBefore === 'number' && cu._stopEpoch !== epochBefore) {
          const msg = '用户按下 Esc 紧急中止。';
          return { ok: false, aborted: true, status: 'aborted', reason: msg, error: msg, message: msg, steps: [] };
        }
        return cu.runWorkflowAll(workflowId, {
          settleMs: req?.settleMs ?? 120,
          mouseInterruptPx: Number(req?.mouseInterruptPx ?? cuCfg.mouseInterruptPx ?? 24),
          onStepStatus: (st) => send('cu:stepStatus', st),
        });
      });
    } finally {
      if (willRun) cuStarting = false;
    }
    if (willRun && (res?.message || res?.reason || res?.error)) {
      toast(res.message || res.reason || res.error, (res.ok || res.paused) ? 'info' : 'error');
    }
    return res;
  });

  // User Skill Authoring (Contract D + E, Security Invariant #3)
  ipcMain.handle('c:skills:save', (e, spec = {}) => {
    const reg = getSkillsRegistry();
    if (!allow(e) || !reg) return { ok: false, error: '技能注册表未就绪。' };
    const res = reg.saveUserSkill(userSkillsDir(), spec);
    if (res?.ok) {
      pushSettings();
      toast(`已保存可复用技能：${res.skill?.name || res.skill?.id}`);
    }
    return res;
  });
  ipcMain.handle('c:skills:delete', (e, idOrObj) => {
    const reg = getSkillsRegistry();
    if (!allow(e) || !reg) return { ok: false, error: '技能注册表未就绪。' };
    const id = typeof idOrObj === 'string' ? idOrObj : idOrObj?.id;
    const res = reg.deleteUserSkill(userSkillsDir(), id);
    if (res?.ok) pushSettings();
    return res;
  });

  // Archive Memory Hub & Weekly Digest PPT (Contract D + E)
  ipcMain.handle('c:archive:query', (e, req = {}) => {
    const arch = getAutoArchiver();
    if (!allow(e) || !arch) return { ok: false, items: [], error: '归档服务未就绪。' };
    const items = arch.queryHistory(req || {});
    send('archive:memory', { items });
    return { ok: true, items };
  });
  ipcMain.handle('c:archive:digestToPpt', async (e, req = {}) => {
    const arch = getAutoArchiver();
    if (!allow(e) || !arch) return { ok: false, error: '归档服务未就绪。' };
    const ids = new Set(Array.isArray(req?.entryIds) ? req.entryIds : []);
    const allEntries = typeof arch.queryHistory === 'function'
      ? arch.queryHistory({ onlyActive: true, limit: Infinity })
      : (typeof arch.listHistory === 'function' ? arch.listHistory(Infinity) : []);
    const hist = allEntries.filter((entry) => !entry.undoneAt && (ids.size === 0 || ids.has(entry.id)));
    const filePaths = hist.map((entry) => entry.to).filter((p) => p && fs.existsSync(p));
    const res = await pptService.draft({
      files: filePaths,
      preset: 'weekly-report',
      title: req?.title || '本周归档资料周报汇总',
      template: getSettings()?.actions?.template || 'business',
      complete: completeFn(),
    });
    if (res?.ok && res.blueprint) {
      activeBlueprintId = res.blueprint.id;
      send('ppt:blueprint', res.blueprint);
    }
    return res;
  });

  return { pptService, imgService, sheetService, diffService };
}
