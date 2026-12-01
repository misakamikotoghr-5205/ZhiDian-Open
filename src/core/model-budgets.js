// Pure browser-safe adaptive context, output, evidence, and runtime budgets per model tier.
// Used identically across renderer HUD, catalog metadata, llama-server args, LocalBrain, and DesktopContextService.

export const BUDGET_PRESETS = Object.freeze({
  small: Object.freeze({
    modelTier: 'small',
    contextChars: 2400,
    systemChars: 500,
    maxOutputTokens: 512,
    evidenceBudget: 2200,
    llamaCtx: 4096,
  }),
  basic: Object.freeze({
    modelTier: 'basic',
    contextChars: 3200,
    systemChars: 600,
    maxOutputTokens: 640,
    evidenceBudget: 2200,
    llamaCtx: 4096,
  }),
  advanced: Object.freeze({
    modelTier: 'advanced',
    contextChars: 10000,
    systemChars: 1600,
    maxOutputTokens: 1600,
    evidenceBudget: 8000,
    llamaCtx: 8192,
  }),
});

const KNOWN_MODEL_BUDGETS = Object.freeze({
  'qwen3.5-4b': Object.freeze({ modelTier: 'basic', shortBadge: '4B · 3.41GB' }),
  'qwen3.5-4b-pruned': Object.freeze({ modelTier: 'basic', shortBadge: '4B-Pruned · 2.85GB' }),
  'qwen3.5-4b-fused': Object.freeze({ modelTier: 'basic', shortBadge: '4B-Fused · 2.00GB' }),
  'qwen3.5-9b': Object.freeze({ modelTier: 'advanced', shortBadge: '9B · 6.60GB' }),
  'qwen3.5-9b-pruned': Object.freeze({ modelTier: 'advanced', shortBadge: '9B-Pruned · 5.34GB' }),
  'qwen3.5-9b-fused': Object.freeze({ modelTier: 'advanced', shortBadge: '9B-Fused · 3.89GB' }),
  'qwen2.5-vl-3b': Object.freeze({ modelTier: 'small', shortBadge: '3B · 2.77GB' }),
  'ui-tars-1.5-7b': Object.freeze({ modelTier: 'advanced', shortBadge: '7B-CU · 5.54GB' }),
  'qwen2.5-vl-7b': Object.freeze({ modelTier: 'advanced', shortBadge: '7B-VL · 5.54GB' }),
});

const VALID_TIERS = new Set(['small', 'basic', 'advanced']);
const MOE_PARAM_RE = /(?:^|[^a-z0-9.]|(?<!\d)\.)([2-9]|[1-9][0-9]+)x([0-9]+(?:\.[0-9]+)?)b(?![a-z0-9])/i;
const SMALL_PARAM_RE = /(?:^|[^a-z0-9.]|(?<!\d)\.)(?:0\.[0-9]+|[12](?:\.[0-9]+)?|3(?:\.[0-4])?)b(?![a-z0-9])/i;
const LARGE_PARAM_RE = /(?:^|[^a-z0-9.]|(?<!\d)\.)(?:7|8|9|[1-9][0-9]+)(?:\.[0-9]+)?b(?![a-z0-9])/i;

const hasOwn = Object.prototype.hasOwnProperty;
const own = (o, k) => (o != null && hasOwn.call(o, k) ? o[k] : undefined);

function resolveModelTier(obj, id) {
  const explicitModelTier = own(obj, 'modelTier');
  if (typeof explicitModelTier === 'string' && VALID_TIERS.has(explicitModelTier)) {
    return explicitModelTier;
  }
  const known = id && hasOwn.call(KNOWN_MODEL_BUDGETS, id)
    ? KNOWN_MODEL_BUDGETS[id]
    : null;
  if (known) return known.modelTier;
  const explicitTier = own(obj, 'tier');
  const explicitRole = own(obj, 'role');
  if (explicitTier === 'small' || explicitRole === 'lightweight-vision') {
    return 'small';
  }
  if (explicitTier === 'advanced') {
    return 'advanced';
  }
  const moe = id ? id.match(MOE_PARAM_RE) : null;
  if (moe) {
    const totalB = Number(moe[1]) * Number(moe[2]);
    if (totalB >= 7) return 'advanced';
    if (totalB > 0 && totalB <= 3.4) return 'small';
    return 'basic';
  }
  if (id && LARGE_PARAM_RE.test(id)) {
    return 'advanced';
  }
  if (id && SMALL_PARAM_RE.test(id)) {
    return 'small';
  }
  return 'basic';
}

function positiveFinite(value, fallback) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const floored = Math.floor(value);
  return Number.isSafeInteger(floored) && floored >= 1 ? floored : fallback;
}

function formatCustomBadge(obj, id) {
  const explicitBadge = own(obj, 'shortBadge');
  if (typeof explicitBadge === 'string' && explicitBadge.trim()) {
    return explicitBadge.trim();
  }
  const known = id && hasOwn.call(KNOWN_MODEL_BUDGETS, id)
    ? KNOWN_MODEL_BUDGETS[id]
    : null;
  if (known) return known.shortBadge;
  if (!id) return '本地模型';
  const compact = id.split('/').pop().trim() || id;
  let bytes = 0;
  const files = own(obj, 'files');
  if (Array.isArray(files)) {
    for (const f of files) {
      const sz = f && typeof f === 'object' ? own(f, 'size') : undefined;
      if (typeof sz === 'number' && Number.isFinite(sz) && sz > 0) bytes += sz;
    }
  }
  const raw = Number.isFinite(bytes) && bytes >= 100_000_000
    ? `${compact} · ${(bytes / 1e9).toFixed(2)}GB`
    : compact;
  return raw.length > 26 ? `${raw.slice(0, 25)}…` : raw;
}

/**
 * Resolve adaptive context, system, output, evidence, and llama-server ctx budgets for a model.
 * Accepts a catalog model object, partial metadata object, bare string model ID, or null/undefined.
 */
export function getModelBudgets(model) {
  if (model == null || model === '') {
    return { ...BUDGET_PRESETS.basic, shortBadge: '本地模型' };
  }
  const obj = typeof model === 'string'
    ? Object.assign(Object.create(null), { id: model.trim() })
    : (typeof model === 'object' ? model : null);
  if (!obj) {
    return { ...BUDGET_PRESETS.basic, shortBadge: '本地模型' };
  }
  const rawId = own(obj, 'id');
  const id = typeof rawId === 'string' ? rawId.trim() : '';
  const modelTier = resolveModelTier(obj, id);
  const preset = BUDGET_PRESETS[modelTier];
  return {
    modelTier,
    contextChars: positiveFinite(own(obj, 'contextChars'), preset.contextChars),
    systemChars: positiveFinite(own(obj, 'systemChars'), preset.systemChars),
    maxOutputTokens: positiveFinite(own(obj, 'maxOutputTokens'), preset.maxOutputTokens),
    evidenceBudget: positiveFinite(own(obj, 'evidenceBudget'), preset.evidenceBudget),
    llamaCtx: positiveFinite(own(obj, 'llamaCtx'), preset.llamaCtx),
    shortBadge: formatCustomBadge(obj, id),
  };
}
