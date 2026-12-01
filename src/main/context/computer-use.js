// Hybrid Computer Use controller with visual safety closed loop:
// - Identifies owning process & window layer from either an F8 crop box or an arbitrary small
//   screenshot matched against a fresh background full-screen capture (via screen-match.js).
// - Plans bounded Computer Use steps (preferring UIA/COM, falling back to verified SendInput).
// - Emits visual reticle previews (`preview`) so the overlay flies #aicursor to the exact target
//   before acting; supports Step-Confirm (default) and opt-in Autonomous Loop with Esc + physical
//   mouse-movement emergency stop.
import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import { matchTemplateInScreen, resolveWindowLayer } from '../../core/screen-match.js';

export const ALLOWED_CU_KINDS = new Set([
  'uia_invoke', 'uia_focus', 'uia_setvalue', 'uia_scroll',
  'mouse_click', 'mouse_double_click', 'mouse_right_click', 'mouse_drag', 'mouse_scroll',
  'key_type', 'key_hotkey', 'done',
]);

export const COMPUTER_USE_PROMPT = `你是桌面图层进程交互智能体（ZhiDian Computer Use v0.6）。
你会收到已由操作系统确认的目标进程信息（app、pid、title、窗口矩形、可选 UIA 控件列表）以及当前目标任务。
规则：
1. 只能操作当前已确认的目标进程，绝不编造外部路径或命令行。
2. 若 controls 中存在匹配的 UIA 控件，优先使用 uia_invoke / uia_setvalue / uia_scroll；否则使用 mouse_click / mouse_double_click / mouse_right_click / mouse_drag / mouse_scroll / key_type / key_hotkey。
3. 鼠标坐标使用目标窗口归一化坐标 [0..1000, 0..1000]（左上 [0,0]，右下 [1000,1000]），系统会自动映射到真实屏幕像素并检查边界。
4. 仅输出单行严格 JSON，不要 Markdown 围栏：
{"kind":"mouse_click|mouse_double_click|mouse_right_click|mouse_drag|mouse_scroll|key_type|key_hotkey|uia_invoke|uia_setvalue|uia_scroll|done","x":500,"y":500,"toX":500,"toY":500,"delta":-360,"text":"","keys":"Ctrl+S","controlId":"","direction":"down","reason":"简短中文说明","done":false}`;

export const WORKFLOW_MAX_STEPS = 6;
export const WORKFLOW_TTL_MS = 120_000;

export const COMPUTER_USE_WORKFLOW_PROMPT = `你是桌面图层进程多步编排智能体（ZhiDian Computer Use Workflow v0.6）。
你会收到已由操作系统确认的目标进程信息（app、pid、title、窗口矩形、可选 UIA 控件列表）以及用户的复合任务目标。
规则：
1. 只能操作当前已确认的目标进程，绝不编造外部路径或命令行。
2. 将任务拆解为 1 到 6 个有序可执行步骤（最多 6 步）；优先使用 controls 中存在的 UIA 控件（uia_invoke / uia_setvalue / uia_scroll / uia_focus），否则使用 SendInput（mouse_click / mouse_double_click / mouse_right_click / mouse_drag / mouse_scroll / key_type / key_hotkey）。
3. 鼠标坐标使用目标窗口归一化坐标 [0..1000, 0..1000]（左上 [0,0]，右下 [1000,1000]），系统会自动钳位并映射到真实屏幕像素。
4. 仅输出严格 JSON，不要 Markdown 围栏，不要在 steps 中包含 shell 命令：
{"steps":[{"kind":"uia_invoke|uia_setvalue|uia_scroll|uia_focus|mouse_click|mouse_double_click|mouse_right_click|mouse_drag|mouse_scroll|key_type|key_hotkey","x":500,"y":500,"toX":500,"toY":500,"delta":-360,"text":"","keys":"Ctrl+S","controlId":"","direction":"down","reason":"简短中文步骤说明"}]}`;

const HOTKEY_ALIAS_MAP = new Map([
  ['control', 'ctrl'],
  ['lctrl', 'ctrl'],
  ['rctrl', 'ctrl'],
  ['lcontrol', 'ctrl'],
  ['rcontrol', 'ctrl'],
  ['ctrl', 'ctrl'],
  ['lalt', 'alt'],
  ['ralt', 'alt'],
  ['menu', 'alt'],
  ['lmenu', 'alt'],
  ['rmenu', 'alt'],
  ['option', 'alt'],
  ['alt', 'alt'],
  ['lshift', 'shift'],
  ['rshift', 'shift'],
  ['shift', 'shift'],
  ['win', 'meta'],
  ['lwin', 'meta'],
  ['rwin', 'meta'],
  ['windows', 'meta'],
  ['super', 'meta'],
  ['meta', 'meta'],
  ['cmd', 'meta'],
  ['command', 'meta'],
  ['del', 'delete'],
  ['delete', 'delete'],
  // Win32 Parse-Vk single-character raw UTF-16 VK collisions (windows-layers.js:143)
  ['.', 'delete'],         // 0x2E VK_DELETE
  ['[', 'meta'],           // 0x5B VK_LWIN
  ['\\', 'meta'],          // 0x5C VK_RWIN
  ['_', 'sleep'],          // 0x5F VK_SLEEP
  ['\x11', 'ctrl'],        // 0x11 VK_CONTROL
  ['\u00a2', 'ctrl'],      // 0xA2 VK_LCONTROL ('¢')
  ['\u00a3', 'ctrl'],      // 0xA3 VK_RCONTROL ('£')
  ['\x12', 'alt'],         // 0x12 VK_MENU (Alt)
  ['\u00a4', 'alt'],       // 0xA4 VK_LMENU ('¤')
  ['\u00a5', 'alt'],       // 0xA5 VK_RMENU ('¥')
]);

const HIGH_RISK_TEXT_RE = /(?:^|[\s;&|`("'])(?:del(?:\s+\/[sfq]|\/[sfq])(?=$|[\s/"'&|;<>])|(?:rd|rmdir)(?:\s+\/q|\/q)?(?:\s+\/s|\/s)(?=$|[\s/"'&|;<>])|shutdown(?:\.exe)?(?:\s+[/-]|\/[a-z](?=$|[\s/"'&|;<>])))|(?:^|[\s;&|`("'/\\])(?:format\s+[a-z]:|(?:powershell|pwsh)(?:\.exe)?\s+-(?:enc|encodedcommand)\b|mkfs(?:\.[a-z0-9]+)?\b|dd\s+if=)/i;
const HIGH_RISK_CONTROL_RE = /(?:永久删除|彻底删除|格式化|清空回收站|卸载|删除全部|format\s+disk|permanently\s+delete|empty\s+recycle\s+bin)/i;
const DECLARED_HIGH_RISK = Symbol('declaredHighRisk');
const HOTKEY_SPACE_CHAR_RE = /[\s\u0085]/;
const SHORT_ALPHA_FLAG_RE = /^-[a-z]+$/;

function sanitizeInputText(raw) {
  return String(raw ?? '').replace(/\0/g, '').slice(0, 2000);
}

function normalizeTextForRisk(raw) {
  return String(raw ?? '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
}

/**
 * Strictly O(N) linear command-segment scanner for destructive `rm` (recursive + force,
 * combined or separated flags, explicit binary paths, quoted subshells, and POSIX `<`/`>`
 * redirections) and PowerShell `Remove-Item ... -Recurse` — zero regex backtracking.
 */
function hasHighRiskRmCommand(text) {
  if (!text) return false;
  const segments = text.split(/[\r\n;&|`]+/);
  for (const seg of segments) {
    if (!seg) continue;
    const tokens = seg.split(/[\s"'()<>]+/);
    let sawRm = false;
    let hasRec = false;
    let hasForce = false;
    let sawRemoveItem = false;
    for (const rawTok of tokens) {
      if (!rawTok) continue;
      const lower = rawTok.toLowerCase();
      if (!sawRm) {
        const lastSlash = Math.max(lower.lastIndexOf('/'), lower.lastIndexOf('\\'));
        const base = lastSlash === -1 ? lower : lower.slice(lastSlash + 1);
        if (base === 'rm' || base === 'rm.exe') {
          sawRm = true;
        }
      } else {
        if (lower === '--recursive') {
          hasRec = true;
        } else if (lower === '--force') {
          hasForce = true;
        } else if (lower.length >= 2 && lower.charCodeAt(0) === 45 && lower.charCodeAt(1) !== 45 && SHORT_ALPHA_FLAG_RE.test(lower)) {
          if (lower.includes('r')) hasRec = true;
          if (lower.includes('f')) hasForce = true;
        }
        if (hasRec && hasForce) return true;
      }
      if (!sawRemoveItem) {
        if (lower === 'remove-item') sawRemoveItem = true;
      } else if (lower === '-recurse') {
        return true;
      }
    }
  }
  return false;
}

function isHighRiskText(raw) {
  const normalized = normalizeTextForRisk(raw);
  return hasHighRiskRmCommand(normalized) || HIGH_RISK_TEXT_RE.test(normalized);
}

function sanitizeNonNegativeFinite(val, fallback) {
  return typeof val === 'number' && Number.isFinite(val) && val >= 0 ? val : fallback;
}

function isHotkeySpace(ch) {
  return ch === '\u0085' || HOTKEY_SPACE_CHAR_RE.test(ch);
}

function trimHotkeyString(raw) {
  const s = String(raw ?? '');
  let start = 0;
  let end = s.length;
  while (start < end && isHotkeySpace(s[start])) start++;
  while (end > start && isHotkeySpace(s[end - 1])) end--;
  return s.slice(start, end);
}

function splitRawHotkeyTokens(keys) {
  const raw = trimHotkeyString(keys);
  if (!raw) return [];
  return raw
    .split(/[+,\s\u0085]+/)
    .map((t) => trimHotkeyString(t).toLowerCase())
    .filter(Boolean);
}

function canonicalizeHotkeyTokens(keys) {
  const rawTokens = splitRawHotkeyTokens(keys);
  if (rawTokens.length === 0) return new Set();
  return new Set(rawTokens.map((t) => HOTKEY_ALIAS_MAP.get(t) ?? t));
}

function isHighRiskHotkey(keys) {
  const raw = String(keys ?? '');
  const rawTokens = splitRawHotkeyTokens(raw);
  if (rawTokens.length === 0) return false;
  // Defense-in-depth: any C0/DEL control char or non-ASCII token (after splitting on .NET whitespace incl. \u0085)
  // could map to arbitrary Win32 VK codes via Parse-Vk single-char fallback -> treat as high-risk.
  if (/[\x00-\x1F\x7F]/.test(raw)) return true;
  if (rawTokens.some((t) => /[^\x20-\x7E]/.test(t))) return true;
  const toks = new Set(rawTokens.map((t) => HOTKEY_ALIAS_MAP.get(t) ?? t));
  if (toks.has('delete') || toks.has('sleep')) return true;
  if (toks.has('alt') && toks.has('f4')) return true;
  if (toks.has('ctrl') && (toks.has('f4') || toks.has('w') || toks.has('q'))) return true;
  if (toks.has('meta') && (toks.has('w') || toks.has('q') || toks.has('r') || toks.has('l') || toks.has('x'))) return true;
  return false;
}

function isValidBounds(b) {
  return Boolean(
    b
    && typeof b === 'object'
    && [b.x, b.y, b.w, b.h].every((v) => typeof v === 'number' && Number.isFinite(v))
    && b.w > 0
    && b.h > 0,
  );
}

function clamp(n, min, max) {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function clampCoord(val, fallback = 500) {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? clamp(val, 0, 1000) : fallback;
  }
  if (typeof val === 'string' && val.trim() !== '') {
    const n = Number(val);
    return Number.isFinite(n) ? clamp(n, 0, 1000) : fallback;
  }
  return fallback;
}

function classifyRisk(kind, keys = '', text = '', controlName = '', declaredRisk = '') {
  if (kind === 'done') return 'low';

  let risk = 'medium';
  if (kind === 'uia_focus' || kind === 'mouse_scroll' || kind === 'uia_scroll') {
    risk = 'low';
  } else if (kind === 'key_hotkey') {
    if (isHighRiskHotkey(keys)) risk = 'high';
  } else if (kind === 'key_type' || kind === 'uia_setvalue') {
    if (isHighRiskText(text)) risk = 'high';
  } else if (kind === 'uia_invoke') {
    if (HIGH_RISK_CONTROL_RE.test(String(controlName || ''))) risk = 'high';
  }

  // Allow explicit escalation to 'high', NEVER allow LLM downgrade from deterministic 'high'.
  if (risk !== 'high' && String(declaredRisk || '').trim().toLowerCase() === 'high') {
    risk = 'high';
  }
  return risk;
}

function stripLlmWrappers(raw) {
  let s = String(raw ?? '').trim().split('</think>').pop().trim();
  if (s.startsWith('```')) {
    s = s.slice(3);
    if (/^json(?=[\s{\[]|$)/i.test(s)) s = s.slice(4);
    s = s.trimStart();
  }
  if (s.endsWith('```')) {
    s = s.slice(0, -3).trimEnd();
  }
  return s;
}

function isStepLikeObject(el) {
  return Boolean(el && typeof el === 'object' && !Array.isArray(el) && ('kind' in el || 'done' in el));
}

function isPreferredJsonCandidate(val, allowArray) {
  if (allowArray) {
    if (
      val
      && typeof val === 'object'
      && !Array.isArray(val)
      && Array.isArray(val.steps)
      && val.steps.length > 0
      && val.steps.some(isStepLikeObject)
    ) {
      return true;
    }
    if (
      Array.isArray(val)
      && val.length > 0
      && val.every((el) => el && typeof el === 'object' && !Array.isArray(el))
      && val.some(isStepLikeObject)
    ) {
      return true;
    }
    return false;
  }
  return isStepLikeObject(val);
}

function scanBalancedJsonCandidates(text, { allowArray = false } = {}) {
  let matchedAnyDelimiter = false;
  let firstParsed = null;
  let hasFirstParsed = false;
  let attempts = 0;

  for (let i = 0; i < text.length && attempts < 200; i++) {
    const startCh = text[i];
    if (startCh !== '{' && (!allowArray || startCh !== '[')) continue;
    matchedAnyDelimiter = true;
    attempts++;

    const stack = [startCh === '{' ? '}' : ']'];
    let inString = false;
    let escaped = false;
    let endIdx = -1;

    for (let j = i + 1; j < text.length; j++) {
      const ch = text[j];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        stack.push('}');
      } else if (ch === '[') {
        stack.push(']');
      } else if (ch === '}' || ch === ']') {
        if (stack[stack.length - 1] !== ch) break;
        stack.pop();
        if (stack.length === 0) {
          endIdx = j;
          break;
        }
      }
    }

    if (endIdx === -1) continue;
    try {
      const parsed = JSON.parse(text.slice(i, endIdx + 1));
      if (isPreferredJsonCandidate(parsed, allowArray)) {
        return { found: true, value: parsed, matchedAnyDelimiter };
      }
      if (!hasFirstParsed) {
        firstParsed = parsed;
        hasFirstParsed = true;
      }
    } catch {
      // keep scanning subsequent candidates
    }
  }

  return { found: hasFirstParsed, value: firstParsed, matchedAnyDelimiter };
}

function extractJsonPayload(raw, { allowArray = false } = {}) {
  if (allowArray && raw && typeof raw === 'object') return raw;
  const cleaned = stripLlmWrappers(raw);
  try {
    return JSON.parse(cleaned);
  } catch {
    const scanned = scanBalancedJsonCandidates(cleaned, { allowArray });
    if (scanned.found) return scanned.value;
    if (!scanned.matchedAnyDelimiter) {
      throw new Error(allowArray ? '模型未返回有效的 Computer Use 工作流 JSON 步骤列表。' : '模型未返回有效的 Computer Use JSON 步骤。');
    }
    throw new Error(allowArray ? '模型返回的 Computer Use 工作流 JSON 格式无效。' : '模型返回的 Computer Use JSON 格式无效。');
  }
}

function parseStepObject(parsed, target, controls = []) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('模型未返回有效的 Computer Use JSON 步骤。');
  }
  const kind = String(parsed?.kind || (parsed?.done ? 'done' : '')).trim();
  if (!ALLOWED_CU_KINDS.has(kind)) throw new Error(`模型返回了不支持的交互动作：${kind || '空'}`);
  const reason = String(parsed.reason || '').slice(0, 300) || (kind === 'done' ? '任务已完成' : `执行 ${kind}`);
  if (kind === 'done') {
    return { kind: 'done', done: true, reason, risk: 'low', engine: 'none' };
  }

  const wb = target?.primary?.windowBounds;
  if (!isValidBounds(wb)) throw new Error('缺少目标进程窗口边界，无法定位坐标。');

  const declaredRisk = String(parsed.risk || '').trim().toLowerCase();
  const markDeclaredHigh = (s) => {
    if (declaredRisk === 'high') {
      Object.defineProperty(s, DECLARED_HIGH_RISK, { value: true, enumerable: false });
    }
    return s;
  };
  const step = {
    kind,
    done: Boolean(parsed.done),
    reason,
    risk: 'medium',
    engine: kind.startsWith('uia_') ? 'uia' : 'sendinput',
  };

  if (kind.startsWith('uia_')) {
    const reqId = typeof parsed.controlId === 'string' ? parsed.controlId.trim() : '';
    const reqRuntimeId = typeof parsed.runtimeId === 'string' ? parsed.runtimeId.trim() : '';
    const ctrlList = Array.isArray(controls) ? controls : [];
    const ctrl = ctrlList.find((c) => (
      c && typeof c === 'object' && (
        (reqId !== '' && c.id === reqId)
        || (reqRuntimeId !== '' && c.runtimeId === reqRuntimeId)
      )
    ));
    if (!ctrl) throw new Error('指定的 UIA 控件不在当前进程快照中。');
    step.controlId = ctrl.id ?? '';
    step.runtimeId = ctrl.runtimeId || '';
    step.controlName = ctrl.name || '';
    if (isValidBounds(ctrl.bounds)) {
      step.x = Math.round(ctrl.bounds.x + ctrl.bounds.w / 2);
      step.y = Math.round(ctrl.bounds.y + ctrl.bounds.h / 2);
    } else {
      step.x = Math.round(wb.x + wb.w / 2);
      step.y = Math.round(wb.y + wb.h / 2);
    }
    if (kind === 'uia_setvalue') step.text = sanitizeInputText(parsed.text);
    if (kind === 'uia_scroll') step.direction = parsed.direction === 'up' ? 'up' : 'down';
    step.risk = classifyRisk(kind, '', step.text || '', step.controlName, declaredRisk);
    return markDeclaredHigh(step);
  }

  if (['mouse_click', 'mouse_double_click', 'mouse_right_click', 'mouse_drag', 'mouse_scroll'].includes(kind)) {
    const nx = clampCoord(parsed.x, 500);
    const ny = clampCoord(parsed.y, 500);
    step.normX = nx;
    step.normY = ny;
    step.x = Math.round(wb.x + (nx / 1000) * Math.max(1, wb.w - 1));
    step.y = Math.round(wb.y + (ny / 1000) * Math.max(1, wb.h - 1));
    if (kind === 'mouse_drag') {
      const tnx = clampCoord(parsed.toX, nx);
      const tny = clampCoord(parsed.toY, ny);
      step.toX = Math.round(wb.x + (tnx / 1000) * Math.max(1, wb.w - 1));
      step.toY = Math.round(wb.y + (tny / 1000) * Math.max(1, wb.h - 1));
    }
    if (kind === 'mouse_scroll') {
      const rawDelta = Number(parsed.delta);
      step.delta = Number.isFinite(rawDelta) && rawDelta !== 0 ? clamp(Math.round(rawDelta), -2400, 2400) : -360;
    }
    step.risk = classifyRisk(kind, '', '', '', declaredRisk);
    return markDeclaredHigh(step);
  }

  if (kind === 'key_type') {
    step.text = sanitizeInputText(parsed.text);
    if (!step.text) throw new Error('key_type 动作缺少要输入的文字。');
    step.x = Math.round(wb.x + wb.w / 2);
    step.y = Math.round(wb.y + wb.h / 2);
    step.risk = classifyRisk(kind, '', step.text, '', declaredRisk);
    return markDeclaredHigh(step);
  }

  if (kind === 'key_hotkey') {
    step.keys = trimHotkeyString(parsed.keys).slice(0, 64);
    if (!step.keys) throw new Error('key_hotkey 动作缺少快捷键组合。');
    step.x = Math.round(wb.x + wb.w / 2);
    step.y = Math.round(wb.y + wb.h / 2);
    step.risk = classifyRisk(kind, step.keys, '', '', declaredRisk);
    return markDeclaredHigh(step);
  }

  step.risk = classifyRisk(kind, '', '', '', declaredRisk);
  return markDeclaredHigh(step);
}

/**
 * Parse and sanitize one Computer Use JSON step from a VLM/LLM reply, mapping normalized
 * window coordinates [0..1000] into real screen coordinates inside `target.primary.windowBounds`.
 */
export function parseComputerUseStep(raw, target, controls = []) {
  const parsed = extractJsonPayload(raw, { allowArray: false });
  return parseStepObject(parsed, target, controls);
}

/**
 * Parse and sanitize a multi-step Computer Use workflow (max 6 executable steps), clamping all
 * normalized coordinates into [0..1000], tagging deterministic risk, and minting single-use step IDs.
 */
export function parseComputerUseWorkflow(raw, target, controls = [], opts = {}) {
  const { maxSteps = WORKFLOW_MAX_STEPS } = opts ?? {};
  const parsed = extractJsonPayload(raw, { allowArray: true });
  const rawSteps = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.steps)
      ? parsed.steps
      : null;
  if (!rawSteps) {
    throw new Error('模型未返回有效的 Computer Use 工作流 JSON 步骤列表。');
  }

  const wb = target?.primary?.windowBounds;
  if (!isValidBounds(wb)) {
    throw new Error('缺少目标进程窗口边界，无法定位坐标。');
  }

  const requestedCap = Number(maxSteps);
  const cap = clamp(
    Number.isFinite(requestedCap) && requestedCap > 0 ? Math.round(requestedCap) : WORKFLOW_MAX_STEPS,
    1,
    WORKFLOW_MAX_STEPS,
  );

  const steps = [];
  for (const item of rawSteps) {
    if (steps.length >= cap) break;
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('工作流包含无效的步骤对象。');
    }
    const rawKind = String(item.kind || (item.done ? 'done' : '')).trim();
    if (rawKind === 'done') continue;

    const sanitized = parseStepObject(item, target, controls);
    const stepEntry = {
      ...sanitized,
      done: false,
      index: steps.length,
      id: crypto.randomUUID(),
      enabled: item.enabled !== false,
      status: 'pending',
      requiresConfirm: sanitized.risk === 'high',
    };
    if (sanitized[DECLARED_HIGH_RISK]) {
      Object.defineProperty(stepEntry, DECLARED_HIGH_RISK, { value: true, enumerable: false });
    }
    steps.push(stepEntry);
  }

  if (steps.length === 0) {
    throw new Error('工作流未包含可执行的 Computer Use 操作步骤。');
  }
  return steps;
}

function sleepAbortable(ms, signal) {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function redactStepForHistory(step) {
  if (!step || typeof step !== 'object') return step;
  if (typeof step.text === 'string') {
    const { text, ...rest } = step;
    return { ...rest, textLen: text.length, redacted: true };
  }
  return { ...step };
}

export class ComputerUseController extends EventEmitter {
  /**
   * @param {object} deps
   * @param {(target: object, command: object) => Promise<{ ok: boolean, message?: string, engine?: string }>} deps.executeAction
   * @param {() => { x: number, y: number } | null} [deps.getCursorPos]
   * @param {() => number} [deps.now]
   * @param {number} [deps.workflowTtlMs]
   */
  constructor({
    executeAction,
    getCursorPos = () => null,
    now = () => Date.now(),
    workflowTtlMs = WORKFLOW_TTL_MS,
    beforeStep = null,
    afterStep = null,
  } = {}) {
    super();
    this.executeAction = executeAction;
    this.getCursorPos = getCursorPos;
    this.now = now;
    this.workflowTtlMs = workflowTtlMs;
    this.beforeStep = typeof beforeStep === 'function' ? beforeStep : null;
    this.afterStep = typeof afterStep === 'function' ? afterStep : null;
    this.pending = null; // { id, target, step, createdAt }
    this.running = null; // { id, abort, mode: 'autonomous'|'workflow', workflowId?, stepsExecuted }
    this.history = [];
    this.workflows = new Map(); // workflowId -> { id, target, instruction, steps, createdAt, consumedSteps: Set<string> }
    this._lastPostExecCursor = null;
    this._stopEpoch = 0;
  }

  /**
   * Identify the exact owning process & window layer for either:
   * - an F8 box (`cropBox` already in display-relative coordinates), OR
   * - an arbitrary small screenshot (`cropBitmap`) matched against a fresh background full-screen
   *   capture (`fullBitmap`).
   */
  identifyProcess({ cropBitmap = null, cropBox = null, fullBitmap = null, displayOrigin = { x: 0, y: 0 }, displayOriginPx = null, scale = 1, layers = [], excludePid = 0, minConfidence = 0.72 } = {}) {
    let matchInfo = null;
    let localBox = cropBox ? { ...cropBox } : null;

    if (!localBox && cropBitmap && fullBitmap) {
      matchInfo = matchTemplateInScreen(cropBitmap, fullBitmap, {
        minConfidence,
        scales: [1, 1.25, 1.5, 0.8, 0.667, 0.5, 2],
      });
      if (!matchInfo.matched || !matchInfo.box) {
        return {
          ok: false,
          matched: false,
          match: matchInfo,
          layer: { found: false, primary: null, layersHit: [], occludedBy: [], overlappingLayers: [] },
          error: '未在当前全屏截图中匹配到该小图区域（窗口可能已移动、关闭或缩放比例变化）。',
        };
      }
      localBox = matchInfo.box;
    }

    if (!localBox) {
      return {
        ok: false,
        matched: false,
        match: null,
        layer: { found: false, primary: null, layersHit: [], occludedBy: [], overlappingLayers: [] },
        error: '缺少截图区域或位图，无法识别进程图层。',
      };
    }

    // Convert display-local coordinates to OS screen-physical coordinates matching EnumWindows rects.
    const safeScale = typeof scale === 'number' && Number.isFinite(scale) && scale > 0 ? scale : 1;
    const originX = Number(displayOrigin?.x);
    const originY = Number(displayOrigin?.y);
    const originPx = (displayOriginPx && typeof displayOriginPx.x === 'number' && Number.isFinite(displayOriginPx.x) && typeof displayOriginPx.y === 'number' && Number.isFinite(displayOriginPx.y))
      ? { x: Math.round(displayOriginPx.x), y: Math.round(displayOriginPx.y) }
      : {
          x: Math.round((Number.isFinite(originX) ? originX : 0) * safeScale),
          y: Math.round((Number.isFinite(originY) ? originY : 0) * safeScale),
        };
    const screenBox = {
      x: Math.round(originPx.x + localBox.x * safeScale),
      y: Math.round(originPx.y + localBox.y * safeScale),
      w: Math.round(localBox.w * safeScale),
      h: Math.round(localBox.h * safeScale),
    };

    const layer = resolveWindowLayer(screenBox, layers, { excludePid });
    if (!layer.found || !layer.primary) {
      return {
        ok: false,
        matched: Boolean(matchInfo ? matchInfo.matched : true),
        match: matchInfo,
        screenBox,
        layer,
        error: '该截图区域未对应到可见的应用窗口图层。',
      };
    }

    const target = {
      id: crypto.randomUUID(),
      capturedAt: this.now(),
      matchedBy: matchInfo ? 'fullscreen-template-match' : 'direct-screen-box',
      match: matchInfo,
      screenBox,
      displayOriginPx: originPx,
      displayScale: safeScale,
      primary: layer.primary,
      layersHit: layer.layersHit,
      occludedBy: layer.occludedBy,
      overlappingLayers: layer.overlappingLayers ?? layer.layersHit,
    };
    this.emit('identified', target);
    return { ok: true, matched: true, target };
  }

  /** Plan one visual-previewed Computer Use step without executing it yet. */
  async planStep({ target, instruction, controls = [], previousSteps = [], complete, signal }) {
    if (!target?.primary) throw new Error('请先识别截图所属的进程图层。');
    const safeControls = (Array.isArray(controls) ? controls : []).filter((c) => c && typeof c === 'object');
    const prevList = Array.isArray(previousSteps)
      ? previousSteps.slice(-10).map((entry, idx) => {
          const st = entry?.step || entry || {};
          const res = entry?.result || {};
          return {
            index: Number.isFinite(entry?.index) ? entry.index : idx + 1,
            kind: st.kind || '',
            ...(st.controlId ? { controlId: st.controlId } : {}),
            ...(st.controlName ? { controlName: st.controlName } : {}),
            ...(st.keys ? { keys: st.keys } : {}),
            ...(Number.isFinite(st.textLen) ? { textLen: st.textLen } : {}),
            ...(Number.isFinite(st.x) && Number.isFinite(st.y) ? { x: st.x, y: st.y } : {}),
            reason: String(st.reason || '').slice(0, 120),
            ok: res.ok !== false,
            ...(res.message ? { message: String(res.message).slice(0, 120) } : {}),
          };
        })
      : [];
    const contextJson = JSON.stringify({
      process: {
        app: target.primary.app,
        pid: target.primary.pid,
        title: target.primary.title,
        layerIndex: target.primary.layerIndex,
        windowBounds: target.primary.windowBounds,
        relativeBox: target.primary.relativeBox,
      },
      controls: safeControls.slice(0, 40).map((c) => ({ id: c.id, name: c.name, role: c.role, actions: c.actions, bounds: c.bounds })),
      ...(prevList.length ? { executedSteps: prevList } : {}),
    });
    const historyNote = prevList.length
      ? '\n\n【已执行步骤记录】上下文中的 executedSteps 列出了本轮任务已经执行完成的动作。若目标任务已达成，请直接返回 {"kind":"done","reason":"任务已完成","done":true}，绝不要重复执行已成功的相同输入或点击。'
      : '';
    const raw = await complete({
      system: COMPUTER_USE_PROMPT,
      prompt: `目标任务：${String(instruction || '').slice(0, 600)}${historyNote}\n\n目标进程上下文：\n${contextJson}`,
      signal,
    });
    const step = parseComputerUseStep(raw, target, safeControls);
    const preview = {
      id: crypto.randomUUID(),
      target,
      step,
      createdAt: this.now(),
      requiresConfirm: step.kind !== 'done',
    };
    this.pending = step.kind === 'done' ? null : preview;
    this.emit('preview', preview);
    return preview;
  }

  /** Atomically claim and remove a pending preview step before handing focus back to the target window. */
  claimPending(stepId) {
    const item = this.pending;
    if (!item || item.id !== stepId) return { ok: false, error: '该交互预览已失效或已执行，请重新规划。' };
    this.pending = null;
    if (this.now() - item.createdAt > this.workflowTtlMs) {
      return { ok: false, error: '交互预览已过期，请重新截图识别进程。' };
    }
    return { ok: true, item, stopEpoch: this._stopEpoch };
  }

  async #runActionWithHooks(primary, step, { signal = null } = {}) {
    if (signal?.aborted) {
      return { ok: false, aborted: true, message: '用户已紧急中止交互。' };
    }
    let ownAbort = null;
    let effectiveSignal = signal;
    if (!effectiveSignal) {
      ownAbort = new AbortController();
      effectiveSignal = ownAbort.signal;
      this._activeActionAbort = ownAbort;
    }
    if (this.beforeStep) {
      try { await this.beforeStep(step, primary); } catch {}
    }
    try {
      if (effectiveSignal.aborted) {
        return { ok: false, aborted: true, message: '用户已紧急中止交互。' };
      }
      const res = await this.executeAction(primary, step, { signal: effectiveSignal });
      if (effectiveSignal.aborted && !res?.aborted) {
        return { ...(res && typeof res === 'object' ? res : {}), ok: false, aborted: true, message: '用户已紧急中止交互。' };
      }
      return res;
    } finally {
      if (ownAbort && this._activeActionAbort === ownAbort) {
        this._activeActionAbort = null;
      }
      if (this.afterStep) {
        try { await this.afterStep(step, primary); } catch {}
      }
    }
  }

  /** Execute a previously claimed preview item (aborts safely if emergencyStop fired in between). */
  async executeClaimed(item, { stopEpoch, signal = null } = {}) {
    if (!item) return { ok: false, error: '该交互预览已失效或已执行，请重新规划。' };
    if (stopEpoch !== undefined && stopEpoch !== this._stopEpoch) {
      return { ok: false, aborted: true, error: '交互已中止。' };
    }
    if (signal?.aborted) {
      return { ok: false, aborted: true, error: '交互已中止。' };
    }
    if (this.now() - item.createdAt > this.workflowTtlMs) {
      return { ok: false, error: '交互预览已过期，请重新截图识别进程。' };
    }
    const result = await this.#runActionWithHooks(item.target.primary, item.step, { signal });
    this._lastPostExecCursor = this.getCursorPos?.() ?? null;
    const entry = {
      id: item.id,
      at: this.now(),
      app: item.target.primary.app,
      pid: item.target.primary.pid,
      step: redactStepForHistory(item.step),
      result,
    };
    this.history.push(entry);
    if (this.history.length > 50) this.history.shift();
    this.emit('executed', entry);
    return result;
  }

  /** Execute a previously previewed step after explicit user approval (single-use). */
  async approveStep(stepId, { signal = null } = {}) {
    const claimed = this.claimPending(stepId);
    if (!claimed.ok) return claimed;
    return this.executeClaimed(claimed.item, { stopEpoch: claimed.stopEpoch, signal });
  }

  cancelPending(reason = '已取消待执行的进程交互。') {
    if (!this.pending) return false;
    const old = this.pending;
    this.pending = null;
    this.emit('cancelled', { id: old.id, reason });
    return true;
  }

  /**
   * Plan a multi-step (1..6) visual Computer Use workflow without executing any action yet.
   * Each step receives a single-use execution token and deterministic risk tag.
   */
  async planWorkflow({ target, instruction, controls = [], complete, signal }) {
    if (!target?.primary) throw new Error('请先识别截图所属的进程图层。');
    if (typeof complete !== 'function') throw new Error('缺少模型规划器（complete）。');

    const safeControls = (Array.isArray(controls) ? controls : []).filter((c) => c && typeof c === 'object');
    const contextJson = JSON.stringify({
      process: {
        app: target.primary.app,
        pid: target.primary.pid,
        title: target.primary.title,
        layerIndex: target.primary.layerIndex,
        windowBounds: target.primary.windowBounds,
        relativeBox: target.primary.relativeBox,
      },
      controls: safeControls.slice(0, 40).map((c) => ({ id: c.id, name: c.name, role: c.role, actions: c.actions, bounds: c.bounds })),
    });
    const raw = await complete({
      system: COMPUTER_USE_WORKFLOW_PROMPT,
      prompt: `目标任务：${String(instruction || '').slice(0, 600)}\n\n目标进程上下文：\n${contextJson}`,
      signal,
    });
    const steps = parseComputerUseWorkflow(raw, target, safeControls);
    const id = crypto.randomUUID();
    const escalatedStepIds = new Set(
      steps.filter((s) => Boolean(s[DECLARED_HIGH_RISK])).map((s) => s.id),
    );
    const record = {
      id,
      target,
      instruction: String(instruction || '').slice(0, 600),
      steps,
      createdAt: this.now(),
      consumedSteps: new Set(),
      escalatedStepIds,
    };
    if (this.workflows.size >= 20) {
      const oldestKey = this.workflows.keys().next().value;
      if (oldestKey !== undefined) this.workflows.delete(oldestKey);
    }
    this.workflows.set(id, record);

    const workflow = {
      id: record.id,
      target: record.target,
      instruction: record.instruction,
      steps: record.steps,
      createdAt: record.createdAt,
    };
    this.emit('workflow', workflow);
    return workflow;
  }

  getWorkflow(workflowId) {
    const wf = this.workflows.get(workflowId);
    if (!wf) return null;
    return {
      id: wf.id,
      target: wf.target,
      instruction: wf.instruction,
      steps: wf.steps,
      createdAt: wf.createdAt,
    };
  }

  /** Toggle or edit a pending workflow step (atomic validation & risk preservation). */
  updateWorkflowStep(workflowId, stepIndex, patch) {
    if (this.running) {
      return { ok: false, error: '当前交互任务正在执行，无法修改步骤。' };
    }
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      return { ok: false, error: '无效的步骤更新参数。' };
    }
    const wf = this.workflows.get(workflowId);
    if (!wf) return { ok: false, error: '该交互工作流不存在或已失效。' };
    if (this.now() - wf.createdAt > this.workflowTtlMs) {
      this.workflows.delete(workflowId);
      return { ok: false, status: 'expired', error: '交互工作流已过期（超过 120 秒），请重新规划。' };
    }
    if (!Number.isInteger(stepIndex) || stepIndex < 0 || stepIndex >= wf.steps.length) {
      return { ok: false, error: '无效的步骤索引。' };
    }
    const step = wf.steps[stepIndex];
    if (
      wf.consumedSteps.has(step.id)
      || step.status === 'done'
      || step.status === 'failed'
      || step.status === 'running'
      || step.status === 'aborted'
    ) {
      return { ok: false, error: '该步骤已执行，无法修改。' };
    }

    // Validate EVERY candidate field before mutating any property on `step`
    let hasEnabled = false;
    let nextEnabled = step.enabled;
    if (patch.enabled !== undefined) {
      if (typeof patch.enabled !== 'boolean') {
        return { ok: false, error: 'enabled 参数必须为布尔值。' };
      }
      hasEnabled = true;
      nextEnabled = patch.enabled;
    }

    let hasText = false;
    let nextText = step.text;
    if (patch.text !== undefined && (step.kind === 'key_type' || step.kind === 'uia_setvalue')) {
      if (typeof patch.text !== 'string') {
        return { ok: false, error: 'text 参数必须为字符串。' };
      }
      if (patch.text.length > 2000) {
        return { ok: false, error: '输入文字超过 2000 字符上限。' };
      }
      const cleanText = patch.text.replace(/\0/g, '');
      if (step.kind === 'key_type' && !cleanText) {
        return { ok: false, error: 'key_type 动作缺少要输入的文字。' };
      }
      hasText = true;
      nextText = cleanText;
    }

    let hasKeys = false;
    let nextKeys = step.keys;
    if (patch.keys !== undefined && step.kind === 'key_hotkey') {
      if (typeof patch.keys !== 'string') {
        return { ok: false, error: 'keys 参数必须为字符串。' };
      }
      const rawKeys = trimHotkeyString(patch.keys);
      if (!rawKeys) {
        return { ok: false, error: 'key_hotkey 动作缺少快捷键组合。' };
      }
      if (rawKeys.length > 64) {
        return { ok: false, error: 'key_hotkey 快捷键组合超过 64 字符上限。' };
      }
      hasKeys = true;
      nextKeys = rawKeys;
    }

    let hasReason = false;
    let nextReason = step.reason;
    if (patch.reason !== undefined) {
      if (typeof patch.reason !== 'string') {
        return { ok: false, error: 'reason 参数必须为字符串。' };
      }
      hasReason = true;
      nextReason = patch.reason.slice(0, 300);
    }

    // Commit all validated fields atomically
    if (hasEnabled) {
      step.enabled = nextEnabled;
      if (nextEnabled === true && step.status === 'skipped') {
        step.status = 'pending';
      } else if (nextEnabled === false && step.status === 'paused_high_risk') {
        step.status = 'skipped';
      }
    }
    if (hasText) step.text = nextText;
    if (hasKeys) step.keys = nextKeys;
    if (hasReason) step.reason = nextReason;

    const declaredRisk = wf.escalatedStepIds?.has(step.id) ? 'high' : '';
    step.risk = classifyRisk(step.kind, step.keys || '', step.text || '', step.controlName || '', declaredRisk);
    step.requiresConfirm = step.risk === 'high';
    if (step.status === 'paused_high_risk' && step.risk !== 'high') {
      step.status = 'pending';
    }
    return { ok: true, step };
  }

  cancelWorkflow(workflowId, reason = '已取消多步交互工作流。') {
    if (this.running?.workflowId === workflowId) {
      this.running.abort.abort();
    }
    if (!this.workflows.has(workflowId)) return false;
    this.workflows.delete(workflowId);
    this.emit('cancelled', { id: workflowId, workflowId, reason });
    return true;
  }

  async #executeWorkflowStep(workflowId, stepIndex, opts = {}) {
    const { allowHighRisk = false, stepToken, onStepStatus, signal = null } = opts ?? {};
    const emitStatus = (payload) => {
      this.emit('stepStatus', payload);
      onStepStatus?.(payload);
    };

    const wf = this.workflows.get(workflowId);
    if (!wf) {
      const msg = '该交互工作流不存在或已失效。';
      return { ok: false, stepIndex, status: 'failed', error: msg, message: msg };
    }
    if (this.now() - wf.createdAt > this.workflowTtlMs) {
      this.workflows.delete(workflowId);
      const msg = '交互工作流已过期（超过 120 秒），请重新规划。';
      return { ok: false, stepIndex, status: 'expired', error: msg, message: msg };
    }
    if (!Number.isInteger(stepIndex) || stepIndex < 0 || stepIndex >= wf.steps.length) {
      const msg = '无效的步骤索引。';
      return { ok: false, stepIndex, status: 'failed', error: msg, message: msg };
    }

    const step = wf.steps[stepIndex];
    if (step.enabled === false) {
      step.status = 'skipped';
      const msg = '已跳过禁用步骤。';
      emitStatus({ workflowId, stepIndex, stepId: step.id, status: 'skipped', message: msg, step });
      return { ok: true, stepIndex, stepId: step.id, status: 'skipped', message: msg };
    }

    if (
      wf.consumedSteps.has(step.id)
      || step.status === 'done'
      || step.status === 'failed'
      || step.status === 'running'
      || step.status === 'aborted'
      || step.status === 'skipped'
    ) {
      const msg = '该步骤已执行（单次令牌已失效），禁止重复执行。';
      return { ok: false, stepIndex, stepId: step.id, status: step.status, error: msg, message: msg };
    }
    if (stepToken !== undefined && stepToken !== step.id) {
      const msg = '步骤执行令牌不匹配。';
      return { ok: false, stepIndex, status: 'failed', error: msg, message: msg };
    }

    if (step.risk === 'high' && allowHighRisk !== true) {
      step.status = 'paused_high_risk';
      const msg = '高风险操作需要显式确认后方可执行。';
      emitStatus({
        workflowId,
        stepIndex,
        stepId: step.id,
        status: 'paused_high_risk',
        risk: 'high',
        requiresConfirm: true,
        message: msg,
        step,
      });
      return {
        ok: false,
        stepIndex,
        stepId: step.id,
        status: 'paused_high_risk',
        requiresConfirm: true,
        risk: 'high',
        error: '高风险操作需要显式确认（allowHighRisk: true）后方可执行。',
        message: msg,
      };
    }

    // Atomically consume single-use token BEFORE awaiting execution to prevent double-run races.
    wf.consumedSteps.add(step.id);
    step.status = 'running';
    emitStatus({ workflowId, stepIndex, stepId: step.id, status: 'running', message: step.reason, step });

    let res;
    try {
      res = await this.#runActionWithHooks(wf.target.primary, step, { signal });
    } catch (err) {
      res = { ok: false, aborted: Boolean(signal?.aborted || err?.aborted), message: err?.message || String(err) };
    }

    // Sample cursor immediately after execution settles, BEFORE notifying callers or settling.
    this._lastPostExecCursor = this.getCursorPos?.() ?? null;

    const entry = {
      id: step.id,
      workflowId,
      stepIndex,
      at: this.now(),
      app: wf.target.primary.app,
      pid: wf.target.primary.pid,
      step: redactStepForHistory(step),
      result: res,
    };
    this.history.push(entry);
    if (this.history.length > 50) this.history.shift();
    this.emit('executed', entry);

    const aborted = Boolean(res?.aborted || signal?.aborted);
    const ok = !aborted && Boolean(res?.ok);
    step.status = aborted ? 'aborted' : (ok ? 'done' : 'failed');
    const message = aborted
      ? (res?.message || '用户已紧急中止交互。')
      : (res?.message || res?.error || (ok ? `已执行 ${step.kind}` : `步骤 ${stepIndex + 1} 执行失败`));
    emitStatus({ workflowId, stepIndex, stepId: step.id, status: step.status, ...(aborted ? { aborted: true } : {}), message, result: res, step });
    return {
      ok,
      ...(aborted ? { aborted: true } : {}),
      stepIndex,
      stepId: step.id,
      status: step.status,
      message,
      ...(ok ? {} : { error: message }),
      result: res,
    };
  }

  /**
   * Execute a single step in a planned workflow.
   * Enforces concurrency mutual exclusion, 120s TTL, single-use step token,
   * and strict boolean `allowHighRisk === true` for high-risk steps.
   */
  async runWorkflowStep(workflowId, stepIndex, opts = {}) {
    if (this.running) {
      const msg = '已有正在运行的交互任务。';
      return { ok: false, stepIndex, status: 'failed', error: msg, message: msg };
    }
    const abort = new AbortController();
    const runId = crypto.randomUUID();
    this.running = { id: runId, abort, mode: 'step', workflowId, stepsExecuted: 0 };
    try {
      return await this.#executeWorkflowStep(workflowId, stepIndex, { ...opts, signal: abort.signal });
    } finally {
      if (this.running?.id === runId) this.running = null;
    }
  }

  /**
   * Sequentially run remaining workflow steps with safety rails:
   * - Security #5: ALWAYS pauses immediately before any `risk === 'high'` step without consuming its token.
   * - Stops on 120s TTL expiry, `emergencyStop()` (Esc), or physical mouse movement > `mouseInterruptPx`.
   * - Skips steps already marked `done` or `skipped` so callers can pause -> confirm high-risk step -> resume cleanly.
   */
  async runWorkflowAll(workflowId, opts = {}) {
    const { settleMs = 150, mouseInterruptPx = 24, onStepStatus, startIndex = 0 } = opts ?? {};
    const interruptPx = sanitizeNonNegativeFinite(mouseInterruptPx, 24);
    const safeSettleMs = sanitizeNonNegativeFinite(settleMs, 150);
    if (this.running) {
      const msg = '已有正在运行的交互任务。';
      return { ok: false, error: msg, message: msg, steps: [] };
    }
    const wf = this.workflows.get(workflowId);
    if (!wf) {
      const msg = '该交互工作流不存在或已失效。';
      return { ok: false, status: 'failed', error: msg, message: msg, steps: [] };
    }
    if (this.now() - wf.createdAt > this.workflowTtlMs) {
      this.workflows.delete(workflowId);
      const msg = '交互工作流已过期（超过 120 秒），请重新规划。';
      return { ok: false, status: 'expired', error: msg, message: msg, steps: [] };
    }

    const abort = new AbortController();
    const runId = crypto.randomUUID();
    this.running = { id: runId, abort, mode: 'workflow', workflowId, stepsExecuted: 0 };
    const results = [];
    const initCursor = this.getCursorPos?.() ?? null;
    let lastExpectedCursor = (initCursor && Number.isFinite(initCursor.x) && Number.isFinite(initCursor.y))
      ? initCursor
      : null;
    const firstIdx = Math.max(0, Math.floor(Number(startIndex) || 0));

    try {
      for (let i = firstIdx; i < wf.steps.length; i++) {
        if (abort.signal.aborted) {
          const reason = '用户已紧急中止工作流。';
          return { ok: false, aborted: true, status: 'aborted', pausedAt: i, reason, message: reason, steps: results };
        }
        if (this.now() - wf.createdAt > this.workflowTtlMs) {
          this.workflows.delete(workflowId);
          const msg = '交互工作流已过期，已安全停止。';
          return { ok: false, status: 'expired', error: msg, message: msg, steps: results };
        }

        const step = wf.steps[i];
        if (step.status === 'done' || step.status === 'skipped') continue;

        if (step.enabled === false) {
          const skipRes = await this.#executeWorkflowStep(workflowId, i, { allowHighRisk: false, onStepStatus });
          results.push(skipRes);
          continue;
        }

        // Physical mouse interrupt check (> interruptPx) before executing step.
        if (lastExpectedCursor) {
          const nowPos = this.getCursorPos?.();
          if (
            nowPos
            && Number.isFinite(nowPos.x)
            && Number.isFinite(nowPos.y)
            && Math.hypot(nowPos.x - lastExpectedCursor.x, nowPos.y - lastExpectedCursor.y) > interruptPx
          ) {
            abort.abort();
            const reason = '检测到物理鼠标移动，已自动急停。';
            this.emit('stopped', { id: runId, workflowId, stepIndex: i, reason });
            return { ok: false, aborted: true, status: 'aborted', pausedAt: i, reason, message: reason, steps: results };
          }
        }

        // Security Invariant #5: pause immediately before any high-risk step without consuming token.
        if (step.risk === 'high') {
          step.status = 'paused_high_risk';
          const reason = `第 ${i + 1} 步为高风险操作（${step.keys || step.kind}），批量执行已暂停，请单独确认后再执行。`;
          const payload = {
            workflowId,
            stepIndex: i,
            stepId: step.id,
            status: 'paused_high_risk',
            risk: 'high',
            requiresConfirm: true,
            message: reason,
            step,
          };
          this.emit('stepStatus', payload);
          onStepStatus?.(payload);
          this.emit('paused', { workflowId, stepIndex: i, step, reason });
          return {
            ok: false,
            paused: true,
            pausedAt: i,
            status: 'paused_high_risk',
            requiresConfirm: true,
            step,
            reason,
            message: reason,
            steps: results,
          };
        }

        this._lastPostExecCursor = null;
        const stepRes = await this.#executeWorkflowStep(workflowId, i, { allowHighRisk: false, onStepStatus, signal: abort.signal });
        results.push(stepRes);
        this.running.stepsExecuted = results.length;

        if (stepRes.aborted || abort.signal.aborted) {
          const reason = '用户已紧急中止工作流。';
          return { ok: false, aborted: true, status: 'aborted', pausedAt: i, reason, message: reason, steps: results };
        }

        // Only update expected cursor for mouse_* actions when postCursor landed near the commanded
        // target or stayed near previous expected cursor; never overwrite for non-mouse actions so
        // physical mouse movement during key_type / uia_* triggers an immediate interrupt.
        if (step.kind.startsWith('mouse_')) {
          const postCursor = this._lastPostExecCursor;
          if (postCursor && Number.isFinite(postCursor.x) && Number.isFinite(postCursor.y)) {
            const tx = step.kind === 'mouse_drag' ? step.toX : step.x;
            const ty = step.kind === 'mouse_drag' ? step.toY : step.y;
            const nearTarget = Number.isFinite(tx) && Number.isFinite(ty)
              && Math.hypot(postCursor.x - tx, postCursor.y - ty) <= interruptPx;
            const nearPrev = lastExpectedCursor
              && Math.hypot(postCursor.x - lastExpectedCursor.x, postCursor.y - lastExpectedCursor.y) <= interruptPx;
            if (nearTarget || nearPrev) {
              lastExpectedCursor = postCursor;
            }
          }
        }

        if (!stepRes.ok) {
          return {
            ok: false,
            status: stepRes.status,
            failedAt: i,
            error: stepRes.message || stepRes.error,
            message: stepRes.message || stepRes.error,
            steps: results,
          };
        }

        if (abort.signal.aborted) {
          const reason = '用户已紧急中止工作流。';
          return { ok: false, aborted: true, status: 'aborted', pausedAt: i + 1, reason, message: reason, steps: results };
        }

        if (i < wf.steps.length - 1 && safeSettleMs > 0) {
          await sleepAbortable(safeSettleMs, abort.signal);
        }
      }

      return {
        ok: true,
        done: true,
        status: 'done',
        message: `已完成全部 ${results.length} 步交互工作流。`,
        steps: results,
      };
    } finally {
      if (this.running?.id === runId) this.running = null;
    }
  }

  /**
   * Opt-in bounded autonomous Computer Use loop with instant Emergency Stop:
   * - Stops immediately when `emergencyStop()` is invoked (e.g. Esc hotkey)
   * - Stops immediately when physical mouse pointer moves more than `mouseInterruptPx` from
   *   the last expected cursor position between steps!
   */
  async runAutonomous({ target, instruction, maxSteps = 8, mouseInterruptPx = 24, settleMs = 150, captureStep, complete }) {
    if (this.running) return { ok: false, error: '已有正在运行的自主交互循环。' };
    if (!target?.primary) return { ok: false, error: '请先识别截图所属的进程图层。' };

    const interruptPx = sanitizeNonNegativeFinite(mouseInterruptPx, 24);
    const safeSettleMs = sanitizeNonNegativeFinite(settleMs, 150);
    const safeMaxSteps = typeof maxSteps === 'number' && Number.isFinite(maxSteps)
      ? Math.max(1, Math.min(20, Math.floor(maxSteps)))
      : 8;

    const abort = new AbortController();
    const runId = crypto.randomUUID();
    this.running = { id: runId, abort, mode: 'autonomous', stepsExecuted: 0 };
    const log = [];
    let currentTarget = target;
    const initCursor = this.getCursorPos?.() ?? null;
    let lastExpectedCursor = (initCursor && Number.isFinite(initCursor.x) && Number.isFinite(initCursor.y))
      ? initCursor
      : null;

    const checkMouseInterrupt = () => {
      if (!lastExpectedCursor) return false;
      const nowPos = this.getCursorPos?.();
      if (!nowPos || !Number.isFinite(nowPos.x) || !Number.isFinite(nowPos.y)) return false;
      const dist = Math.hypot(nowPos.x - lastExpectedCursor.x, nowPos.y - lastExpectedCursor.y);
      return dist > interruptPx;
    };

    let preservePending = false;
    const validPos = (p) => Boolean(p && Number.isFinite(p.x) && Number.isFinite(p.y));

    try {
      for (let i = 0; i < safeMaxSteps; i++) {
        if (abort.signal.aborted) {
          return { ok: false, aborted: true, reason: '用户已紧急中止自主交互。', steps: log };
        }
        if (i > 0 && checkMouseInterrupt()) {
          abort.abort();
          this.emit('stopped', { id: runId, reason: '检测到物理鼠标移动，已自动急停。' });
          return { ok: false, aborted: true, reason: '检测到物理鼠标移动，已自动急停。', steps: log };
        }

        const stepCtx = captureStep ? await captureStep(currentTarget, i, abort.signal) : { target: currentTarget, controls: [] };
        if (stepCtx?.target) currentTarget = stepCtx.target;
        const preview = await this.planStep({
          target: currentTarget,
          instruction,
          controls: stepCtx?.controls ?? [],
          previousSteps: log,
          complete,
          signal: abort.signal,
        });
        if (preview.step.kind === 'done') {
          this.pending = null;
          return { ok: true, done: true, message: preview.step.reason, steps: log };
        }
        if (abort.signal.aborted) {
          this.pending = null;
          return { ok: false, aborted: true, reason: '用户已紧急中止自主交互。', steps: log };
        }
        if (checkMouseInterrupt()) {
          this.pending = null;
          abort.abort();
          this.emit('stopped', { id: runId, reason: '检测到物理鼠标移动，已自动急停。' });
          return { ok: false, aborted: true, reason: '检测到物理鼠标移动，已自动急停。', steps: log };
        }

        // Security Invariant #5: NEVER auto-approve high-risk steps in autonomous mode.
        if (preview.step.risk === 'high') {
          preservePending = true;
          const reason = `第 ${i + 1} 步为高风险操作（${preview.step.keys || preview.step.kind}），自主交互已安全暂停，请手动确认后再执行。`;
          this.emit('paused', { id: runId, stepIndex: i, preview, step: preview.step, reason });
          return {
            ok: false,
            paused: true,
            pausedAt: i,
            status: 'paused_high_risk',
            requiresConfirm: true,
            preview,
            step: preview.step,
            reason,
            message: reason,
            steps: log,
          };
        }

        const preExecCursor = this.getCursorPos?.() ?? null;
        this._lastPostExecCursor = null;
        const res = await this.approveStep(preview.id, { signal: abort.signal });
        log.push({ index: i + 1, step: redactStepForHistory(preview.step), result: res });
        this.running.stepsExecuted = log.length;
        if (res.aborted || abort.signal.aborted) {
          return { ok: false, aborted: true, reason: '用户已紧急中止自主交互。', steps: log };
        }
        if (!res.ok) {
          return { ok: false, error: res.message || res.error || '交互步骤执行失败', steps: log };
        }

        const step = preview.step;
        const postCursor = this._lastPostExecCursor ?? this.getCursorPos?.() ?? null;
        if (step.kind.startsWith('mouse_')) {
          const tx = step.kind === 'mouse_drag' ? step.toX : step.x;
          const ty = step.kind === 'mouse_drag' ? step.toY : step.y;
          if (validPos(postCursor)) {
            const nearTarget = Number.isFinite(tx) && Number.isFinite(ty)
              && Math.hypot(postCursor.x - tx, postCursor.y - ty) <= interruptPx;
            const nearPrev = lastExpectedCursor
              && Math.hypot(postCursor.x - lastExpectedCursor.x, postCursor.y - lastExpectedCursor.y) <= interruptPx;
            if (nearTarget || nearPrev) {
              lastExpectedCursor = { x: postCursor.x, y: postCursor.y };
            }
          } else if (Number.isFinite(tx) && Number.isFinite(ty)) {
            lastExpectedCursor = { x: tx, y: ty };
          }
        } else if (validPos(postCursor)) {
          // Non-mouse actions do not move the real OS pointer; never overwrite lastExpectedCursor
          // with synthetic window-center coords when the pointer stayed put. Only advance if the
          // executor itself moved the pointer to exact (step.x, step.y) (e.g. mock test harness).
          const stayedPut = validPos(preExecCursor)
            && Math.hypot(postCursor.x - preExecCursor.x, postCursor.y - preExecCursor.y) <= 1;
          const movedExactlyToStep = Number.isFinite(step.x) && Number.isFinite(step.y)
            && postCursor.x === step.x && postCursor.y === step.y;
          if (stayedPut) {
            if (!lastExpectedCursor) lastExpectedCursor = { x: postCursor.x, y: postCursor.y };
          } else if (movedExactlyToStep) {
            lastExpectedCursor = { x: postCursor.x, y: postCursor.y };
          }
        }
        if (safeSettleMs > 0) await sleepAbortable(safeSettleMs, abort.signal);
      }
      return { ok: true, done: false, message: `已达到单次自主执行上限（${safeMaxSteps} 步），已安全停止。`, steps: log };
    } catch (err) {
      return { ok: false, aborted: abort.signal.aborted, error: err.message, steps: log };
    } finally {
      if (!preservePending) this.pending = null;
      if (this.running?.id === runId) this.running = null;
    }
  }

  emergencyStop(reason = '用户按下 Esc 紧急中止。') {
    this._stopEpoch++;
    let stopped = false;
    if (this.running) {
      this.running.abort.abort();
      stopped = true;
    }
    if (this._activeActionAbort) {
      this._activeActionAbort.abort();
      stopped = true;
    }
    if (this.cancelPending(reason)) stopped = true;
    if (stopped) this.emit('stopped', { reason });
    return stopped;
  }
}
