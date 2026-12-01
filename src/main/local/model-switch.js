// Hardened local-only installed model switcher (Security Invariant #1).
// Strictly Electron-free for pure-Node unit testing; mutates ONLY { local: { modelId, mode: 'managed' } }.
import { getModel, modelBytes } from './catalog.js';
import { getModelBudgets } from '../../core/model-budgets.js';

function formatError(err, fallback) {
  if (err != null) {
    try {
      if (typeof err.message === 'string' && err.message.trim()) {
        return err.message.trim();
      }
    } catch {
      // Ignore throwing message getter
    }
    if (typeof err === 'string') {
      const s = err.trim();
      return s || fallback;
    }
    if (!(err instanceof Error)) {
      try {
        const s = String(err).trim();
        if (s && s !== '[object Object]' && !/^[A-Za-z]*Error:?$/.test(s)) return s;
      } catch {
        // Non-primitive-convertible thrown value
      }
    }
  }
  return fallback;
}

/**
 * Validate and switch the active managed local model to an already-installed catalog entry.
 * Fails closed on invalid IDs, non-catalog IDs, busy/installing state, or uninstalled models.
 *
 * @param {object} o
 * @param {string} o.modelId
 * @param {object} o.runtime
 * @param {(patch: object) => void} o.updateSettings
 * @param {boolean | (() => boolean)} [o.isBusy]
 * @returns {{ ok: boolean, modelId?: string, meta?: object, error?: string }}
 */
export function switchInstalledModel(opts) {
  const { modelId, runtime, updateSettings, isBusy = false } = (opts && typeof opts === 'object') ? opts : {};
  if (typeof modelId !== 'string' || !modelId || modelId.trim() !== modelId) {
    return { ok: false, error: '无效的模型 ID：必须为非空字符串。' };
  }

  const model = getModel(modelId);
  if (!model) {
    return { ok: false, error: `不支持的模型：${modelId}` };
  }

  if (!runtime || typeof runtime.modelInstalled !== 'function') {
    return { ok: false, error: '本地模型运行时不可用。' };
  }
  if (typeof updateSettings !== 'function') {
    return { ok: false, error: '设置存储服务不可用。' };
  }

  let callerBusy = false;
  if (typeof isBusy === 'function') {
    try {
      callerBusy = Boolean(isBusy());
    } catch {
      callerBusy = true;
    }
  } else {
    callerBusy = Boolean(isBusy);
  }
  if (Boolean(runtime.installing) || Boolean(runtime.starting) || runtime.server?.state === 'starting' || callerBusy) {
    return { ok: false, error: '当前有任务、模型启动或下载正在进行，请等待完成后再切换模型。' };
  }

  let installed = false;
  try {
    installed = runtime.modelInstalled(model) === true;
  } catch {
    installed = false;
  }
  if (!installed) {
    return { ok: false, error: `模型 ${model.label || model.id} 尚未安装到本地，无法切换。` };
  }

  // Security Invariant #1: fresh literal patch touching ONLY local.modelId and local.mode='managed'.
  try {
    updateSettings({ local: { modelId: model.id, mode: 'managed' } });
  } catch (err) {
    return { ok: false, error: formatError(err, '保存设置失败') };
  }

  // Stop any running llama-server serving a different model so the next request boots the new one.
  if (
    typeof runtime.stop === 'function'
    && runtime.server?.state
    && runtime.server.state !== 'stopped'
    && runtime.server.modelId !== model.id
  ) {
    try {
      runtime.stop();
    } catch (err) {
      return { ok: false, error: formatError(err, '停止旧模型服务失败') };
    }
  }

  const budgets = getModelBudgets(model);
  return {
    ok: true,
    modelId: model.id,
    meta: {
      id: model.id,
      label: model.label,
      tier: model.tier,
      modelTier: budgets.modelTier,
      role: model.role,
      ram: model.ram,
      bytes: modelBytes(model),
      groundPixels: model.groundPixels,
      fusedCapabilities: [...(model.fusedCapabilities ?? [])],
      passRate: model.passRate ?? null,
      shortBadge: budgets.shortBadge,
      budgets,
    },
  };
}
