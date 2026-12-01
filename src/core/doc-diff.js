// Pure zero-dependency browser-safe Bounded-LCS Redline Diff Engine, bilingual legal/numeric
// semantic shift classifier, optional 9B risk-triage merger, and XSS-safe HTML/Markdown report
// renderers. ZERO Node, Electron, DOM, or npm imports.

import { unifyRadicals } from './text-stats.js';

export const MAX_LCS_PARAGRAPHS = 400;
export const MAX_LCS_TOKENS = 200;
export const PARAGRAPH_WINDOW_RADIUS = 24;
export const TOKEN_WINDOW_RADIUS = 16;
export const DIFF_REPORT_CSP = "default-src 'none'; style-src 'unsafe-inline'";

const RISK_ORDER = Object.freeze(Object.assign(Object.create(null), { high: 0, medium: 1, low: 2 }));
const RISK_LABEL = Object.freeze(Object.assign(Object.create(null), { high: '高风险', medium: '中风险', low: '低风险' }));
const KIND_LABEL = Object.freeze(Object.assign(Object.create(null), { replace: '修改', insert: '新增', delete: '删除' }));

// ---------------------------------------------------------------- 1. HTML Escaping & Clause Splitting

const HTML_ESCAPE_MAP = Object.freeze(Object.assign(Object.create(null), {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}));

/** Escape all 5 HTML metacharacters (& < > " ') for XSS-proof report rendering. */
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch]);
}

/** Normalize Unicode radicals/breaks/tabs and split document text into clean non-empty clauses. */
export function splitClauses(text) {
  const normalized = unifyRadicals(String(text ?? ''))
    .replace(/[\u200b\u2060\ufeff\u00ad]/g, '')
    .replace(/\r\n?|[\u2028\u2029\u0085\u000b\u000c]/g, '\n');

  const clauses = [];
  for (const rawLine of normalized.split('\n')) {
    const trimmed = rawLine.replace(/^[\u00a0\u3000 \t]+|[\u00a0\u3000 \t]+$/g, '');
    if (!trimmed) continue;
    const cleaned = trimmed
      .replace(/\t+/g, ' | ')
      .replace(/[\u00a0\u3000 ]+/g, ' ')
      .trim();
    if (cleaned) clauses.push(cleaned);
  }
  return clauses;
}

// ---------------------------------------------------------------- 2. Bilingual Legal/Numeric Tokenizer

const PARTY_CN_PATTERN = '甲方|乙方|丙方|丁方|卖方|买方|委托方|受托方|发包方|承包方|出租方|承租方|供方|需方|服务方|客户方|许可方|被许可方|披露方|接收方|供应商|采购方|借款人|贷款人|担保方|保证人';

const TOKEN_RE = new RegExp(
  [
    // 1. Full dates
    '\\d{4}[-/.年]\\d{1,2}[-/.月]\\d{1,2}[日号]?',
    '\\d{1,2}月\\d{1,2}[日号]',
    // 2. Atomic currency / percentage / duration / numeric values
    '(?:(?:RMB|CNY|USD|EUR|HKD|JPY|[¥￥$€£])\\s*)?\\d+(?:,\\d{3})*(?:\\.\\d+)?(?:\\s*(?:%|％|‰|万元|亿元|千元|元|美元|港元|欧元|个?工作日|个?自然日|天|日|周|个?月|年|小时|倍|折))?',
    // 3. Legal party nouns
    PARTY_CN_PATTERN,
    // 4. English words
    "[A-Za-z][A-Za-z0-9_'-]*",
    // 5. Whitespace runs
    '\\s+',
    // 6. Single Unicode codepoint (CJK char or punctuation)
    '[\\s\\S]',
  ].join('|'),
  'gu',
);

/** Tokenize a clause into atomic semantic tokens satisfying `tokenizeClause(s).join('') === s`. */
export function tokenizeClause(text) {
  const s = String(text ?? '');
  if (!s) return [];
  const tokens = s.match(TOKEN_RE);
  return tokens ? tokens : [];
}

// ---------------------------------------------------------------- 3. Bounded-LCS & Sliding-Window Diff

function slidingWindowDiff(a, b, windowRadius) {
  const R = Math.max(4, Math.floor(Number(windowRadius) || 16));
  const ops = [];
  let i = 0;
  let j = 0;
  const m = a.length;
  const n = b.length;

  // Pre-index positions of each item in a and b once (O(M + N)) with monotonic cursors for O(1) amortized lookup
  const buildPosIndex = (arr) => {
    const pos = new Map();
    for (let idx = 0; idx < arr.length; idx++) {
      const val = arr[idx];
      let list = pos.get(val);
      if (!list) {
        list = [];
        pos.set(val, list);
      }
      list.push(idx);
    }
    return { pos, ptr: new Map() };
  };
  const aIdx = buildPosIndex(a);
  const bIdx = buildPosIndex(b);

  const findEarliestInWindow = (indexObj, val, minPos, maxPos) => {
    const list = indexObj.pos.get(val);
    if (!list) return -1;
    let p = indexObj.ptr.get(val) || 0;
    while (p < list.length && list[p] < minPos) p++;
    indexObj.ptr.set(val, p);
    return p < list.length && list[p] <= maxPos ? list[p] - minPos : -1;
  };

  const resyncSpan = Math.max(R * 4, 128);

  while (i < m && j < n) {
    if (a[i] === b[j]) {
      ops.push({ op: 'equal', value: a[i], indexA: i, indexB: j });
      i++;
      j++;
      continue;
    }

    const bEnd = Math.min(n - 1, j + R);
    const maxDi = Math.min(R, m - 1 - i);
    let bestDi = -1;
    let bestDj = -1;
    let bestScore = Infinity;

    for (let di = 0; di <= maxDi; di++) {
      if (di > bestScore) break;
      const dj = findEarliestInWindow(bIdx, a[i + di], j, bEnd);
      if (dj < 0) continue;
      const dist = di + dj;
      if (
        dist < bestScore
        || (dist === bestScore && Math.abs(di - dj) < Math.abs(bestDi - bestDj))
        || (dist === bestScore && Math.abs(di - dj) === Math.abs(bestDi - bestDj) && di < bestDi)
      ) {
        bestScore = dist;
        bestDi = di;
        bestDj = dj;
      }
    }

    // O(1) resync check when a large block (> R) was inserted or deleted
    if (bestDi < 0) {
      const insJump = findEarliestInWindow(bIdx, a[i], j, Math.min(n - 1, j + resyncSpan));
      const delJump = findEarliestInWindow(aIdx, b[j], i, Math.min(m - 1, i + resyncSpan));
      if (insJump >= 0 && (delJump < 0 || insJump <= delJump)) {
        bestDi = 0;
        bestDj = insJump;
      } else if (delJump >= 0) {
        bestDi = delJump;
        bestDj = 0;
      }
    }

    if (bestDi >= 0) {
      for (let k = 0; k < bestDi; k++) {
        ops.push({ op: 'delete', value: a[i + k], indexA: i + k });
      }
      for (let k = 0; k < bestDj; k++) {
        ops.push({ op: 'insert', value: b[j + k], indexB: j + k });
      }
      ops.push({ op: 'equal', value: a[i + bestDi], indexA: i + bestDi, indexB: j + bestDj });
      i += bestDi + 1;
      j += bestDj + 1;
    } else {
      ops.push({ op: 'delete', value: a[i], indexA: i });
      ops.push({ op: 'insert', value: b[j], indexB: j });
      i++;
      j++;
    }
  }

  while (i < m) {
    ops.push({ op: 'delete', value: a[i], indexA: i });
    i++;
  }
  while (j < n) {
    ops.push({ op: 'insert', value: b[j], indexB: j });
    j++;
  }
  return ops;
}

/**
 * Diff two string arrays using exact LCS DP when both lengths <= maxDp (checked BEFORE trim),
 * falling back deterministically to O(max(M, N) * R) sliding-window alignment above maxDp.
 */
export function diffSequence(a = [], b = [], { maxDp = MAX_LCS_PARAGRAPHS, windowRadius = PARAGRAPH_WINDOW_RADIUS } = {}) {
  const arrA = Array.isArray(a) ? a : [];
  const arrB = Array.isArray(b) ? b : [];
  const cap = Math.max(1, Math.floor(Number(maxDp) || MAX_LCS_PARAGRAPHS));

  // Complexity cap checked BEFORE prefix/suffix trim so >cap deterministically reports sliding-window fallback
  const overCap = arrA.length > cap || arrB.length > cap;
  if (overCap) {
    return {
      ops: slidingWindowDiff(arrA, arrB, windowRadius),
      usedFallback: true,
      algorithm: 'sliding-window',
    };
  }

  // Exact LCS with equal prefix/suffix trimming
  let prefix = 0;
  const minLen = Math.min(arrA.length, arrB.length);
  while (prefix < minLen && arrA[prefix] === arrB[prefix]) prefix++;

  let suffix = 0;
  while (
    suffix < arrA.length - prefix
    && suffix < arrB.length - prefix
    && arrA[arrA.length - 1 - suffix] === arrB[arrB.length - 1 - suffix]
  ) {
    suffix++;
  }

  const ops = [];
  for (let p = 0; p < prefix; p++) {
    ops.push({ op: 'equal', value: arrA[p], indexA: p, indexB: p });
  }

  const m = arrA.length - prefix - suffix;
  const n = arrB.length - prefix - suffix;

  if (m === 0) {
    for (let k = 0; k < n; k++) {
      ops.push({ op: 'insert', value: arrB[prefix + k], indexB: prefix + k });
    }
  } else if (n === 0) {
    for (let k = 0; k < m; k++) {
      ops.push({ op: 'delete', value: arrA[prefix + k], indexA: prefix + k });
    }
  } else {
    const cols = n + 1;
    const dp = new Int32Array((m + 1) * cols);

    // Bottom-up suffix LCS table so forward backtrack is naturally ordered
    for (let i = m - 1; i >= 0; i--) {
      const ai = arrA[prefix + i];
      const rowOff = i * cols;
      const nextRowOff = (i + 1) * cols;
      for (let j = n - 1; j >= 0; j--) {
        if (ai === arrB[prefix + j]) {
          dp[rowOff + j] = dp[nextRowOff + j + 1] + 1;
        } else {
          const delScore = dp[nextRowOff + j];
          const insScore = dp[rowOff + j + 1];
          dp[rowOff + j] = delScore >= insScore ? delScore : insScore;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (arrA[prefix + i] === arrB[prefix + j]) {
        ops.push({ op: 'equal', value: arrA[prefix + i], indexA: prefix + i, indexB: prefix + j });
        i++;
        j++;
      } else if (dp[(i + 1) * cols + j] >= dp[i * cols + j + 1]) {
        // Tie-break: delete before insert
        ops.push({ op: 'delete', value: arrA[prefix + i], indexA: prefix + i });
        i++;
      } else {
        ops.push({ op: 'insert', value: arrB[prefix + j], indexB: prefix + j });
        j++;
      }
    }
    while (i < m) {
      ops.push({ op: 'delete', value: arrA[prefix + i], indexA: prefix + i });
      i++;
    }
    while (j < n) {
      ops.push({ op: 'insert', value: arrB[prefix + j], indexB: prefix + j });
      j++;
    }
  }

  const sufStartA = arrA.length - suffix;
  const sufStartB = arrB.length - suffix;
  for (let s = 0; s < suffix; s++) {
    ops.push({ op: 'equal', value: arrA[sufStartA + s], indexA: sufStartA + s, indexB: sufStartB + s });
  }

  return {
    ops,
    usedFallback: false,
    algorithm: 'lcs',
  };
}

/** Inline token-level diff between two clause strings with adjacent same-op merging. */
export function diffTokens(before, after, { maxTokens = MAX_LCS_TOKENS, windowRadius = TOKEN_WINDOW_RADIUS } = {}) {
  const a = String(before ?? '');
  const b = String(after ?? '');
  if (!a && !b) return { tokens: [], usedFallback: false };
  if (!a) return { tokens: [{ op: 'insert', text: b }], usedFallback: false };
  if (!b) return { tokens: [{ op: 'delete', text: a }], usedFallback: false };

  const tokA = tokenizeClause(a);
  const tokB = tokenizeClause(b);
  const seq = diffSequence(tokA, tokB, { maxDp: maxTokens, windowRadius });

  const merged = [];
  for (const item of seq.ops) {
    const prev = merged[merged.length - 1];
    if (prev && prev.op === item.op) {
      prev.text += item.value;
    } else {
      merged.push({ op: item.op, text: item.value });
    }
  }
  return {
    tokens: merged,
    usedFallback: seq.usedFallback,
  };
}

// ---------------------------------------------------------------- 4. Multiset Semantic Shift Detector

const CURRENCY_RE = /(?:(?:RMB|CNY|USD|EUR|HKD|JPY|[¥￥$€£])\s*\d+(?:,\d{3})*(?:\.\d+)?(?:\s*[万亿千百]?元)?|\d+(?:,\d{3})*(?:\.\d+)?\s*(?:万元|亿元|千元|元|人民币|美元|港元|欧元)|[壹贰叁肆伍陆柒捌玖拾佰仟万亿]+(?:元|圆)整?)/gi;
const PERCENT_RE = /(?:\d+(?:\.\d+)?\s*[%％‰]|(?:百分之|千分之)[零一二三四五六七八九十百千点两\d.]+)/g;
const DATE_RE = /(?:\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}[日号]?|\d{4}年\d{1,2}月|(?<!\d)(?:19|20)\d{2}\s*年度?|\d{1,2}月\d{1,2}[日号]|\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4}\b)/gi;
const DURATION_RE = /(?:\d+(?:\.\d+)?\s*(?:个?工作日|个?自然日|天|日|周|个?月|年|小时|分钟)|\b\d+(?:\.\d+)?\s*(?:business\s+days?|calendar\s+days?|days?|weeks?|months?|years?|hours?)\b)/gi;
const PARTY_RE = new RegExp(
  `(?:${PARTY_CN_PATTERN}|\\b(?:Party\\s+[A-D]|Buyer|Seller|Client|Vendor|Supplier|Licensor|Licensee|Lessor|Lessee|Employer|Contractor)\\b)`,
  'gi',
);
const NUMBER_RE = /\d+(?:,\d{3})*(?:\.\d+)?/g;
const POLARITY_RE = /(?:不承担|免除|无需|不得|禁止|不可撤销|无条件|单方解除|自动续约|排他|独家|连带责任|shall\s+not|waive|irrevocable|unilateral|sole\s+liability)/gi;
const LEGAL_KW_RE = /(?:违约金|违约责任|赔偿|滞纳金|罚款|解除|终止|保密|知识产权|归属|竞业|免责|担保|管辖|仲裁|不可抗力|税费|penalty|liquidated\s+damages|indemnit|liability|termination|confidential|intellectual\s+property)/gi;

function extractMatches(text, regex) {
  if (!text) return [];
  regex.lastIndex = 0;
  const out = [];
  let m;
  while ((m = regex.exec(text)) !== null) {
    out.push(m[0].replace(/\s+/g, ' ').trim());
    if (m.index === regex.lastIndex) regex.lastIndex++;
  }
  return out;
}

function multisetDiff(listA, listB) {
  if (!listA.length && !listB.length) {
    return { removed: [], added: [], changed: false };
  }
  if (!listA.length) {
    return { removed: [], added: [...listB], changed: true };
  }
  if (!listB.length) {
    return { removed: [...listA], added: [], changed: true };
  }
  const countsA = new Map();
  const countsB = new Map();
  const norm = (s) => s.replace(/\s+/g, '').toLowerCase();
  const origA = new Map();
  const origB = new Map();

  for (const item of listA) {
    const k = norm(item);
    countsA.set(k, (countsA.get(k) || 0) + 1);
    if (!origA.has(k)) origA.set(k, item);
  }
  for (const item of listB) {
    const k = norm(item);
    countsB.set(k, (countsB.get(k) || 0) + 1);
    if (!origB.has(k)) origB.set(k, item);
  }

  const removed = [];
  const added = [];
  for (const [k, cntA] of countsA.entries()) {
    const cntB = countsB.get(k) || 0;
    for (let i = 0; i < cntA - cntB; i++) removed.push(origA.get(k));
  }
  for (const [k, cntB] of countsB.entries()) {
    const cntA = countsA.get(k) || 0;
    for (let i = 0; i < cntB - cntA; i++) added.push(origB.get(k));
  }
  return { removed, added, changed: removed.length > 0 || added.length > 0 };
}

function durationToDays(str) {
  const m = /(\d+(?:\.\d+)?)\s*(.+)/.exec(String(str ?? '').trim());
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return null;
  const unit = m[2].trim().toLowerCase();
  if (/^(?:分钟|minute)/.test(unit)) return n / 1440;
  if (/^(?:小时|hour)/.test(unit)) return n / 24;
  if (/^(?:周|week)/.test(unit)) return n * 7;
  if (/^(?:个?月|month)/.test(unit)) return n * 30;
  if (/^(?:年|year)/.test(unit)) return n * 365;
  return n;
}

const NUM_OR_CN_RE = /[\d零一二三四五六七八九十百千万亿壹贰叁肆伍陆柒捌玖拾佰仟]/;
const DIGIT_RE = /\d/;

function extractStandaloneNumbersMasked(noDateText, hasDigit, curList, pctList, durList) {
  if (!hasDigit || !noDateText) return [];
  let masked = noDateText;
  if (curList.length) masked = masked.replace(CURRENCY_RE, ' ');
  if (pctList.length) masked = masked.replace(PERCENT_RE, ' ');
  if (durList.length) masked = masked.replace(DURATION_RE, ' ');
  return extractMatches(masked, NUMBER_RE);
}

/**
 * Compute multiset-precise semantic shift report between `before` and `after`.
 * Unchanged dates/numbers/parties in the same clause never cause false-positive shifts.
 */
export function detectSemanticShifts(before, after) {
  const a = String(before ?? '');
  const b = String(after ?? '');

  const hasNumOrCnA = a.length > 0 && NUM_OR_CN_RE.test(a);
  const hasNumOrCnB = b.length > 0 && NUM_OR_CN_RE.test(b);
  const hasDigitA = hasNumOrCnA && DIGIT_RE.test(a);
  const hasDigitB = hasNumOrCnB && DIGIT_RE.test(b);

  const curA = hasNumOrCnA ? extractMatches(a, CURRENCY_RE) : [];
  const curB = hasNumOrCnB ? extractMatches(b, CURRENCY_RE) : [];
  const pctA = hasNumOrCnA ? extractMatches(a, PERCENT_RE) : [];
  const pctB = hasNumOrCnB ? extractMatches(b, PERCENT_RE) : [];
  const dateA = hasDigitA ? extractMatches(a, DATE_RE) : [];
  const dateB = hasDigitB ? extractMatches(b, DATE_RE) : [];

  // Mask calendar dates before extracting durations so '2026年1月30日' -> '2026年1月15日' never fires false '周期压缩'
  const noDateA = dateA.length ? a.replace(DATE_RE, ' ') : a;
  const noDateB = dateB.length ? b.replace(DATE_RE, ' ') : b;
  const durA = hasDigitA ? extractMatches(noDateA, DURATION_RE) : [];
  const durB = hasDigitB ? extractMatches(noDateB, DURATION_RE) : [];

  const currencies = multisetDiff(curA, curB);
  const percentages = multisetDiff(pctA, pctB);
  const dates = multisetDiff(dateA, dateB);
  const durations = multisetDiff(durA, durB);
  const parties = multisetDiff(extractMatches(a, PARTY_RE), extractMatches(b, PARTY_RE));
  const numbers = multisetDiff(
    extractStandaloneNumbersMasked(noDateA, hasDigitA, curA, pctA, durA),
    extractStandaloneNumbersMasked(noDateB, hasDigitB, curB, pctB, durB),
  );
  const polarity = multisetDiff(extractMatches(a, POLARITY_RE), extractMatches(b, POLARITY_RE));

  const legalA = extractMatches(a, LEGAL_KW_RE);
  const legalB = extractMatches(b, LEGAL_KW_RE);
  const legalKeywords = legalA.length || legalB.length ? [...new Set([...legalA, ...legalB])] : [];

  let durationDirection = null;
  if (durations.changed && durations.removed.length === 1 && durations.added.length === 1) {
    const dA = durationToDays(durations.removed[0]);
    const dB = durationToDays(durations.added[0]);
    if (dA !== null && dB !== null && dA !== dB) {
      durationDirection = dB < dA ? 'shortened' : 'extended';
    }
  }

  return {
    currencies,
    percentages,
    dates,
    durations: { ...durations, direction: durationDirection },
    parties,
    numbers,
    polarityFlip: polarity.changed,
    polarity,
    legalKeywords,
    hasHardHighShift: parties.changed || currencies.changed || percentages.changed || polarity.changed,
  };
}

// ---------------------------------------------------------------- 5. Deterministic Risk Classifier

function formatPairSummary(diffObj) {
  const left = diffObj.removed.slice(0, 2).join('、') || '无';
  const right = diffObj.added.slice(0, 2).join('、') || '无';
  return `${left} → ${right}`;
}

const OBLIGATION_RE = /(?:应当|必须|负责|约定|验收|交付|付款|支付|保证|承诺|权利|义务|shall|must|agree|deliver|pay)/i;

export function classifyHunkRisk(hunk) {
  const before = String(hunk?.before ?? '');
  const after = String(hunk?.after ?? '');
  const kind = hunk?.kind || (before && after ? 'replace' : after ? 'insert' : 'delete');
  const tokens = Array.isArray(hunk?.tokens) ? hunk.tokens : diffTokens(before, after).tokens;
  const shifts = detectSemanticShifts(before, after);

  const tags = [];
  const categories = [];
  const reasons = [];
  let risk = 'low';
  let riskScore = 20;

  const promote = (level, score) => {
    if (RISK_ORDER[level] < RISK_ORDER[risk]) {
      risk = level;
      riskScore = score;
    } else if (level === risk && score > riskScore) {
      riskScore = score;
    }
  };

  // --- HIGH RISK rules (80..100) ---
  if (shifts.parties.changed) {
    promote('high', 96);
    tags.push('责任主体翻转');
    categories.push('party');
    reasons.push(`责任主体发生变更（${formatPairSummary(shifts.parties)}），可能直接转移合同义务与风险`);
  }
  if (shifts.currencies.changed) {
    promote('high', shifts.legalKeywords.length ? 95 : 90);
    tags.push('金额变动');
    categories.push('currency');
    reasons.push(`涉及金额变动（${formatPairSummary(shifts.currencies)}），需重点核对财务影响`);
  }
  if (shifts.percentages.changed) {
    promote('high', shifts.legalKeywords.length ? 95 : 88);
    tags.push('数值突变', '百分比变化');
    categories.push('percentage');
    reasons.push(`比例/费率变动（${formatPairSummary(shifts.percentages)}）${shifts.legalKeywords.length ? '，且涉及核心法律条款' : ''}`);
  }
  if (shifts.polarityFlip) {
    promote('high', 92);
    tags.push('责任/义务反转');
    categories.push('polarity');
    reasons.push(`条款约束/免责极性变化（${formatPairSummary(shifts.polarity)}）`);
  }
  if ((kind === 'delete' || kind === 'insert') && shifts.legalKeywords.length > 0) {
    promote('high', 86);
    tags.push(kind === 'delete' ? '关键条款删除' : '关键条款新增');
    categories.push('legal-clause');
    reasons.push(`${kind === 'delete' ? '整段删除' : '新增'}涉及「${shifts.legalKeywords.slice(0, 3).join('、')}」的关键法务条款`);
  }

  // --- MEDIUM RISK rules (45..79) ---
  if (shifts.durations.changed) {
    const dirTag = shifts.durations.direction === 'shortened'
      ? '周期压缩'
      : shifts.durations.direction === 'extended'
        ? '周期延长'
        : '日期/期限变动';
    promote('medium', shifts.durations.direction === 'shortened' ? 74 : 66);
    tags.push(dirTag);
    categories.push('duration');
    reasons.push(`交付/履行期限变更（${formatPairSummary(shifts.durations)}）`);
  }
  if (shifts.dates.changed) {
    promote('medium', 68);
    tags.push('日期/期限变动');
    categories.push('date');
    reasons.push(`关键日期节点变更（${formatPairSummary(shifts.dates)}）`);
  }
  if (shifts.numbers.changed) {
    promote('medium', 60);
    tags.push('数值变动');
    categories.push('number');
    reasons.push(`条款数值调整（${formatPairSummary(shifts.numbers)}）`);
  }

  if (risk === 'low') {
    const contentLen = Math.max(before.length, after.length);
    if ((kind === 'insert' || kind === 'delete') && (contentLen >= 10 || OBLIGATION_RE.test(before + after))) {
      promote('medium', 56);
      tags.push(kind === 'insert' ? '条款新增' : '条款删除');
      categories.push(kind);
      reasons.push(`${kind === 'insert' ? '新增' : '删除'}实质性条款内容（${contentLen} 字），建议复核`);
    } else if (kind === 'replace' && contentLen >= 16) {
      let changedChars = 0;
      let totalChars = 0;
      for (const tk of tokens) {
        const len = tk.text.replace(/\s+/g, '').length;
        totalChars += len;
        if (tk.op !== 'equal') changedChars += len;
      }
      if (totalChars > 0 && changedChars / totalChars >= 0.55) {
        promote('medium', 54);
        tags.push('实质改写');
        categories.push('rewrite');
        reasons.push('条款文字改动幅度较大（超过 55%），建议人工核对语义');
      }
    }
  }

  // --- LOW RISK fallback (10..44) ---
  if (risk === 'low') {
    const stripPunct = (s) => s.replace(/[\s，。、；：！？,.;:!?'"“”‘’()（）【】[\]《》—\-]/g, '');
    const onlyPunct = kind === 'replace' && stripPunct(before) === stripPunct(after);
    riskScore = onlyPunct ? 12 : 24;
    tags.push(onlyPunct ? '格式/标点调整' : '措辞微调');
    categories.push(onlyPunct ? 'formatting' : 'wording');
    reasons.push(onlyPunct
      ? '仅标点符号或空白格式调整，未改变实质语义'
      : '措辞或表达微调，未检测到金额、日期或责任主体变化');
  }

  return {
    risk,
    riskScore,
    tags: [...new Set(tags)],
    categories: [...new Set(categories)],
    reason: reasons.join('；'),
    shifts,
  };
}

// ---------------------------------------------------------------- 6. Clause Pairing & Full Diff

function bigrams(str) {
  const s = String(str ?? '').replace(/\s+/g, '');
  const set = new Set();
  if (s.length <= 1) {
    if (s) set.add(s);
    return set;
  }
  for (let i = 0; i < s.length - 1; i++) {
    set.add(s.slice(i, i + 2));
  }
  return set;
}

function bigramSimilarity(sa, sb) {
  if (!sa.size || !sb.size) return 0;
  const [small, large] = sa.size <= sb.size ? [sa, sb] : [sb, sa];
  let inter = 0;
  for (const g of small) {
    if (large.has(g)) inter++;
  }
  return (2 * inter) / (sa.size + sb.size);
}

function pairChangeBlock(deletes, inserts) {
  const paired = [];
  if (!deletes.length) {
    for (const ins of inserts) {
      paired.push({ kind: 'insert', before: '', after: ins.value, indexA: null, indexB: ins.indexB });
    }
    return paired;
  }
  if (!inserts.length) {
    for (const del of deletes) {
      paired.push({ kind: 'delete', before: del.value, after: '', indexA: del.indexA, indexB: null });
    }
    return paired;
  }
  if (deletes.length === 1 && inserts.length === 1) {
    paired.push({
      kind: 'replace',
      before: deletes[0].value,
      after: inserts[0].value,
      indexA: deletes[0].indexA,
      indexB: inserts[0].indexB,
    });
    return paired;
  }
  if (deletes.length === inserts.length && deletes.length <= 4) {
    for (let i = 0; i < deletes.length; i++) {
      paired.push({
        kind: 'replace',
        before: deletes[i].value,
        after: inserts[i].value,
        indexA: deletes[i].indexA,
        indexB: inserts[i].indexB,
      });
    }
    return paired;
  }

  const totalItems = deletes.length + inserts.length;
  // Strict O(M + N) guard on huge disjoint/shifted change blocks (eliminates quadratic DoS stalls)
  if (totalItems > 800) {
    for (const del of deletes) {
      paired.push({ kind: 'delete', before: del.value, after: '', indexA: del.indexA, indexB: null });
    }
    for (const ins of inserts) {
      paired.push({ kind: 'insert', before: '', after: ins.value, indexA: null, indexB: ins.indexB });
    }
    return paired;
  }

  // Precompute bigrams ONCE per item outside nested loops; strictly bound lookahead window on large blocks
  const delBigrams = deletes.map((d) => bigrams(d.value));
  const insBigrams = inserts.map((ins) => bigrams(ins.value));
  const lookahead = totalItems > 400
    ? 16
    : (deletes.length * inserts.length > 4000 ? 32 : inserts.length);

  // Greedy monotonic pairing by bigram similarity >= 0.20 (strict > on tie keeps earlier closer match)
  let jCursor = 0;
  for (let i = 0; i < deletes.length; i++) {
    let bestJ = -1;
    let bestSim = 0;
    const jEnd = Math.min(inserts.length, jCursor + lookahead);
    const delBg = delBigrams[i];
    for (let j = jCursor; j < jEnd; j++) {
      const sim = bigramSimilarity(delBg, insBigrams[j]);
      if (sim >= 0.2 && sim > bestSim) {
        bestSim = sim;
        bestJ = j;
      }
    }
    if (bestJ >= 0) {
      while (jCursor < bestJ) {
        paired.push({ kind: 'insert', before: '', after: inserts[jCursor].value, indexA: null, indexB: inserts[jCursor].indexB });
        jCursor++;
      }
      paired.push({
        kind: 'replace',
        before: deletes[i].value,
        after: inserts[bestJ].value,
        indexA: deletes[i].indexA,
        indexB: inserts[bestJ].indexB,
      });
      jCursor = bestJ + 1;
    } else {
      paired.push({ kind: 'delete', before: deletes[i].value, after: '', indexA: deletes[i].indexA, indexB: null });
    }
  }
  while (jCursor < inserts.length) {
    paired.push({ kind: 'insert', before: '', after: inserts[jCursor].value, indexA: null, indexB: inserts[jCursor].indexB });
    jCursor++;
  }
  return paired;
}

/**
 * Diff two document texts with bounded LCS (400 paragraphs / 200 tokens) and high-risk-first triage.
 */
export function diffDocuments(textA, textB, options = {}) {
  const maxParagraphs = options?.maxParagraphs || MAX_LCS_PARAGRAPHS;
  const maxTokens = options?.maxTokens || MAX_LCS_TOKENS;
  const clausesA = splitClauses(textA);
  const clausesB = splitClauses(textB);

  const paraDiff = diffSequence(clausesA, clausesB, {
    maxDp: maxParagraphs,
    windowRadius: options?.paragraphWindowRadius || PARAGRAPH_WINDOW_RADIUS,
  });

  let unchanged = 0;
  const rawBlocks = [];
  let delBuf = [];
  let insBuf = [];

  const flushBlock = () => {
    if (!delBuf.length && !insBuf.length) return;
    rawBlocks.push(...pairChangeBlock(delBuf, insBuf));
    delBuf = [];
    insBuf = [];
  };

  for (const op of paraDiff.ops) {
    if (op.op === 'equal') {
      flushBlock();
      unchanged++;
    } else if (op.op === 'delete') {
      delBuf.push(op);
    } else if (op.op === 'insert') {
      insBuf.push(op);
    }
  }
  flushBlock();

  let tokenFallbackCount = 0;
  const rawHunks = rawBlocks.map((blk, orderIndex) => {
    const tokDiff = diffTokens(blk.before, blk.after, {
      maxTokens,
      windowRadius: options?.tokenWindowRadius || TOKEN_WINDOW_RADIUS,
    });
    if (tokDiff.usedFallback) tokenFallbackCount++;
    const triage = classifyHunkRisk({ ...blk, tokens: tokDiff.tokens });
    return {
      id: '',
      orderIndex,
      kind: blk.kind,
      risk: triage.risk,
      riskScore: triage.riskScore,
      tags: triage.tags,
      categories: triage.categories,
      before: blk.before,
      after: blk.after,
      reason: triage.reason,
      indexA: blk.indexA,
      indexB: blk.indexB,
      tokens: tokDiff.tokens,
      shifts: triage.shifts,
      source: 'rules',
    };
  });

  // Sort high-risk first: high -> medium -> low, then riskScore desc, then document order
  rawHunks.sort(
    (a, b) => (RISK_ORDER[a.risk] ?? 2) - (RISK_ORDER[b.risk] ?? 2)
      || b.riskScore - a.riskScore
      || a.orderIndex - b.orderIndex,
  );

  let high = 0, medium = 0, low = 0, added = 0, removed = 0, replaced = 0;
  const hunks = rawHunks.map((h, i) => {
    if (h.risk === 'high') high++;
    else if (h.risk === 'medium') medium++;
    else low++;
    if (h.kind === 'insert') added++;
    else if (h.kind === 'delete') removed++;
    else replaced++;
    return { ...h, id: `hunk_${i + 1}` };
  });

  return {
    stats: {
      total: hunks.length,
      high,
      medium,
      low,
      added,
      removed,
      replaced,
      unchanged,
      paragraphsA: clausesA.length,
      paragraphsB: clausesB.length,
      usedFallback: paraDiff.usedFallback || tokenFallbackCount > 0,
      paragraphAlgorithm: paraDiff.algorithm,
      tokenFallbackCount,
    },
    hunks,
  };
}

// ---------------------------------------------------------------- 7. Optional 9B Semantic Risk Triage

function clipText(s, maxChars) {
  const str = String(s ?? '').replace(/\s+/g, ' ').trim();
  const chars = [...str];
  return chars.length > maxChars ? `${chars.slice(0, maxChars - 1).join('')}…` : str;
}

export function buildRiskTriagePrompt(hunks = [], { nameA = '原版', nameB = '修订版', maxHunks = 16 } = {}) {
  const system = '你是专业法务与文档变更审核助手。仅输出严格 JSON 数组，不要输出任何额外解释：[{"id":"hunk_1","risk":"high|medium|low","reason":"不超过50字的业务影响说明","tags":["标签"]}]。重点识别隐藏义务转移、违约/赔偿变动、期限压缩与免责反转。';
  const target = hunks.slice(0, Math.max(1, maxHunks));
  const lines = [`对比文档：《${clipText(nameA, 40)}》 → 《${clipText(nameB, 40)}》`];
  let totalChars = lines[0].length;

  for (const h of target) {
    const entry = `${h.id} [${h.kind}|规则:${h.risk}|${(h.tags || []).slice(0, 3).join(',')}] 原:${clipText(h.before || '无', 110)} => 新:${clipText(h.after || '无', 110)}`;
    if (totalChars + entry.length + 1 > 2350) break;
    lines.push(entry);
    totalChars += entry.length + 1;
  }

  return {
    system,
    prompt: lines.join('\n'),
  };
}

function higherRisk(r1, r2) {
  return (RISK_ORDER[r1] ?? 2) <= (RISK_ORDER[r2] ?? 2) ? r1 : r2;
}

/**
 * Parse optional 9B/4B JSON triage response and merge cleanly into deterministic hunks.
 * Monotone safety floor: cannot downgrade deterministic hard financial/party/polarity shifts
 * unless `allowDowngrade === true`. Always re-sorts high-risk first.
 */
export function mergeModelRiskTriage(hunks = [], rawModelOutput, { allowDowngrade = false } = {}) {
  const list = Array.isArray(hunks) ? hunks.map((h) => ({ ...h, tags: [...(h.tags || [])] })) : [];
  const raw = String(rawModelOutput ?? '').trim();
  if (!raw || !list.length) return { hunks: list, applied: 0 };

  const cleaned = raw
    .split('</think>')
    .pop()
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();

  let parsed = null;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const arrMatch = /\[[\s\S]*\]/.exec(cleaned);
    if (arrMatch) {
      try {
        parsed = JSON.parse(arrMatch[0]);
      } catch {
        parsed = null;
      }
    }
  }

  const items = Array.isArray(parsed)
    ? parsed
    : (Array.isArray(parsed?.hunks) ? parsed.hunks : (Array.isArray(parsed?.items) ? parsed.items : null));
  if (!items) return { hunks: list, applied: 0 };

  const byId = new Map(list.map((h) => [h.id, h]));
  let applied = 0;

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const hunk = byId.get(String(item.id ?? '').trim());
    if (!hunk) continue;

    const modelRisk = typeof item.risk === 'string' ? item.risk.trim().toLowerCase() : '';
    const validRisk = modelRisk === 'high' || modelRisk === 'medium' || modelRisk === 'low';
    const modelReason = typeof item.reason === 'string' ? clipText(item.reason, 160) : '';
    const modelTags = Array.isArray(item.tags)
      ? item.tags
          .filter((t) => typeof t === 'string' && t.trim())
          .map((t) => clipText(t, 20))
          .slice(0, 6)
      : [];

    if (!validRisk && !modelReason && !modelTags.length) continue;

    if (validRisk) {
      const hasHardFloor = Boolean(hunk.shifts?.hasHardHighShift);
      if (!allowDowngrade && hasHardFloor) {
        hunk.risk = higherRisk(hunk.risk, modelRisk);
      } else if (!allowDowngrade && RISK_ORDER[modelRisk] > RISK_ORDER[hunk.risk]) {
        // Keep monotone safety floor by default
        hunk.risk = higherRisk(hunk.risk, modelRisk);
      } else {
        hunk.risk = modelRisk;
      }
      if (hunk.risk === 'high' && hunk.riskScore < 85) hunk.riskScore = 88;
      else if (hunk.risk === 'medium' && hunk.riskScore < 50) hunk.riskScore = 60;
    }

    if (modelReason) hunk.reason = modelReason;
    if (modelTags.length) {
      hunk.tags = [...new Set([...hunk.tags, ...modelTags])].slice(0, 6);
    }
    hunk.source = 'model';
    applied++;
  }

  list.sort(
    (a, b) => (RISK_ORDER[a.risk] ?? 2) - (RISK_ORDER[b.risk] ?? 2)
      || b.riskScore - a.riskScore
      || (a.orderIndex ?? 0) - (b.orderIndex ?? 0),
  );

  return { hunks: list, applied };
}

// ---------------------------------------------------------------- 8. XSS-Safe Standalone HTML & Markdown Renderers

function selectHunks(diffResult, selectedIds) {
  const all = Array.isArray(diffResult?.hunks) ? diffResult.hunks : [];
  if (!Array.isArray(selectedIds)) return all;
  const set = new Set(selectedIds);
  return all.filter((h) => set.has(h.id));
}

function renderInlineRedlineHtml(hunk) {
  const tokens = Array.isArray(hunk.tokens) && hunk.tokens.length
    ? hunk.tokens
    : diffTokens(hunk.before, hunk.after).tokens;
  return tokens
    .map((tk) => {
      const safe = escapeHtml(tk.text);
      if (tk.op === 'delete') return `<del>${safe}</del>`;
      if (tk.op === 'insert') return `<ins>${safe}</ins>`;
      return safe;
    })
    .join('');
}

function renderInlineRedlineMarkdown(hunk) {
  const tokens = Array.isArray(hunk.tokens) && hunk.tokens.length
    ? hunk.tokens
    : diffTokens(hunk.before, hunk.after).tokens;
  return tokens
    .map((tk) => {
      const safe = escapeHtml(tk.text);
      if (tk.op === 'delete') return `<del>${safe}</del>`;
      if (tk.op === 'insert') return `<ins>${safe}</ins>`;
      return safe;
    })
    .join('');
}

function sanitizeCount(val) {
  const n = Number(val);
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
}

/**
 * Render a standalone offline XSS-hardened Redline HTML report (zero <script>, exact CSP meta).
 */
export function renderRedlineHtml(diffResult, { title, selectedIds, generatedAt } = {}) {
  const hunks = selectHunks(diffResult, selectedIds);
  const nameA = diffResult?.fileA?.name || '原版文档';
  const nameB = diffResult?.fileB?.name || '修订版文档';
  const docTitle = title || `文档红线对比报告：${nameA} vs ${nameB}`;
  const timeText = generatedAt || new Date().toISOString().slice(0, 19).replace('T', ' ');

  const highCount = hunks.filter((h) => h.risk === 'high').length;
  const medCount = hunks.filter((h) => h.risk === 'medium').length;
  const lowCount = hunks.filter((h) => h.risk === 'low').length;
  const unchanged = sanitizeCount(diffResult?.stats?.unchanged);
  const warnings = Array.isArray(diffResult?.warnings)
    ? diffResult.warnings.map((w) => String(w ?? '').trim()).filter(Boolean)
    : [];
  const isPartial = Boolean(diffResult?.partial || warnings.length);

  const warnHtml = warnings.length
    ? `<section class="warn-box"><h2>部分检查提示</h2><ul>${warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join('')}</ul></section>`
    : '';

  const hunkCards = hunks.length
    ? hunks.map((h, idx) => {
        const riskCls = h.risk === 'high' ? 'risk-high' : h.risk === 'medium' ? 'risk-medium' : 'risk-low';
        const tagsHtml = (h.tags || [])
          .map((t) => `<span class="tag">${escapeHtml(t)}</span>`)
          .join('');
        const idxA = typeof h.indexA === 'number' && Number.isFinite(h.indexA) ? Math.floor(h.indexA) : null;
        const idxB = typeof h.indexB === 'number' && Number.isFinite(h.indexB) ? Math.floor(h.indexB) : null;
        const locA = idxA !== null ? `原版第 ${idxA + 1} 段` : '原版无';
        const locB = idxB !== null ? `修订版第 ${idxB + 1} 段` : '修订版已删';
        return `<section class="hunk ${riskCls}">
  <header class="hunk-head">
    <span class="badge ${riskCls}">${escapeHtml(RISK_LABEL[h.risk] || '低风险')}</span>
    <span class="kind">${escapeHtml(KIND_LABEL[h.kind] || '修改')}</span>
    <span class="hunk-id">#${idx + 1} (${escapeHtml(h.id)})</span>
    <span class="loc">${escapeHtml(locA)} → ${escapeHtml(locB)}</span>
    <span class="tags">${tagsHtml}</span>
  </header>
  <div class="redline">${renderInlineRedlineHtml(h)}</div>
  <div class="compare-grid">
    <div class="col col-before"><div class="col-label">原版</div><p>${escapeHtml(h.before || '（无）')}</p></div>
    <div class="col col-after"><div class="col-label">修订版</div><p>${escapeHtml(h.after || '（已删除）')}</p></div>
  </div>
  <footer class="reason"><strong>风险说明：</strong>${escapeHtml(h.reason || '常规修改')}</footer>
</section>`;
      }).join('\n')
    : isPartial
      ? '<section class="empty-state"><h2>仅完成部分检查</h2><p>在已提取文本范围内未发现差异，但存在未检查页码或缺少文本层的页面，请勿直接视为两份文档完全一致。</p></section>'
      : '<section class="empty-state"><h2>未发现实质差异</h2><p>两份文档的提取正文完全一致。</p></section>';

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${DIFF_REPORT_CSP}">
<title>${escapeHtml(docTitle)}</title>
<style>
@page { size: A4; margin: 18mm; }
* { box-sizing: border-box; }
body { margin: 0; padding: 24px; font-family: "Noto Sans CJK SC", "Microsoft YaHei", "PingFang SC", sans-serif; color: #0f172a; background: #f8fafc; line-height: 1.6; }
.wrap { max-width: 960px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 28px 32px; }
.hero { border-bottom: 2px solid #0f172a; padding-bottom: 16px; margin-bottom: 20px; }
.hero h1 { margin: 0 0 8px; font-size: 22px; color: #0f172a; }
.meta { font-size: 13px; color: #475569; display: flex; flex-wrap: wrap; gap: 16px; }
.stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin: 18px 0 24px; }
.stat { border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 14px; background: #f8fafc; }
.stat .num { font-size: 22px; font-weight: 700; }
.stat .lbl { font-size: 12px; color: #64748b; }
.stat-high .num { color: #dc2626; }
.stat-medium .num { color: #d97706; }
.stat-low .num { color: #2563eb; }
.hunk { border: 1px solid #e2e8f0; border-left: 4px solid #64748b; border-radius: 8px; padding: 14px 16px; margin-bottom: 14px; page-break-inside: avoid; background: #ffffff; }
.hunk.risk-high { border-left-color: #dc2626; }
.hunk.risk-medium { border-left-color: #d97706; }
.hunk.risk-low { border-left-color: #2563eb; }
.hunk-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 10px; font-size: 12px; }
.badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-weight: 700; color: #fff; }
.badge.risk-high { background: #dc2626; }
.badge.risk-medium { background: #d97706; }
.badge.risk-low { background: #2563eb; }
.kind { background: #e2e8f0; color: #334155; padding: 2px 6px; border-radius: 4px; font-weight: 600; }
.hunk-id, .loc { color: #64748b; }
.tag { display: inline-block; background: #eff6ff; color: #1d4ed8; border: 1px solid #bfdbfe; padding: 1px 6px; border-radius: 4px; margin-right: 4px; }
.redline { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 10px 12px; font-size: 14px; word-break: break-word; }
del { background: #fee2e2; color: #991b1b; text-decoration: line-through; padding: 0 2px; border-radius: 2px; }
ins { background: #dcfce7; color: #166534; text-decoration: none; font-weight: 600; padding: 0 2px; border-radius: 2px; }
.compare-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 10px; }
.col { background: #fafafa; border: 1px solid #f1f5f9; border-radius: 6px; padding: 8px 10px; font-size: 13px; }
.col-label { font-size: 11px; font-weight: 700; color: #64748b; margin-bottom: 4px; }
.col p { margin: 0; word-break: break-word; }
.reason { margin-top: 10px; font-size: 13px; color: #334155; background: #fffbeb; border: 1px solid #fef3c7; padding: 6px 10px; border-radius: 6px; }
.warn-box { margin: 0 0 18px; padding: 12px 16px; border-radius: 8px; border: 1px solid #f59e0b; background: #fffbeb; color: #92400e; font-size: 13px; }
.warn-box h2 { margin: 0 0 6px; font-size: 14px; color: #92400e; }
.warn-box ul { margin: 0; padding-left: 18px; }
.empty-state { text-align: center; padding: 36px 16px; color: #475569; }
</style>
</head>
<body>
<main class="wrap">
  <header class="hero">
    <h1>${escapeHtml(docTitle)}</h1>
    <div class="meta">
      <span>原版：${escapeHtml(nameA)}</span>
      <span>修订版：${escapeHtml(nameB)}</span>
      <span>生成时间：${escapeHtml(timeText)}</span>
    </div>
  </header>
  <section class="stats">
    <div class="stat stat-high"><div class="num">${highCount}</div><div class="lbl">高风险条款</div></div>
    <div class="stat stat-medium"><div class="num">${medCount}</div><div class="lbl">中风险条款</div></div>
    <div class="stat stat-low"><div class="num">${lowCount}</div><div class="lbl">低风险微调</div></div>
    <div class="stat"><div class="num">${hunks.length}</div><div class="lbl">变更总计（未变更 ${unchanged} 段）</div></div>
  </section>
  ${warnHtml}
  ${hunkCards}
</main>
</body>
</html>`;
}

/** Render a clean Markdown redline report with escaped source text and <del>/<ins> highlights. */
export function renderRedlineMarkdown(diffResult, { title, selectedIds } = {}) {
  const hunks = selectHunks(diffResult, selectedIds);
  const nameA = diffResult?.fileA?.name || '原版文档';
  const nameB = diffResult?.fileB?.name || '修订版文档';
  const docTitle = title || `文档红线对比报告：${nameA} vs ${nameB}`;

  const highCount = hunks.filter((h) => h.risk === 'high').length;
  const medCount = hunks.filter((h) => h.risk === 'medium').length;
  const lowCount = hunks.filter((h) => h.risk === 'low').length;
  const unchanged = sanitizeCount(diffResult?.stats?.unchanged);
  const warnings = Array.isArray(diffResult?.warnings)
    ? diffResult.warnings.map((w) => String(w ?? '').trim()).filter(Boolean)
    : [];
  const isPartial = Boolean(diffResult?.partial || warnings.length);

  const lines = [
    `# ${escapeHtml(docTitle)}`,
    '',
    `- **原版文档**：${escapeHtml(nameA)}`,
    `- **修订版文档**：${escapeHtml(nameB)}`,
    '',
    '| 统计项 | 数量 |',
    '| --- | ---: |',
    `| 高风险条款 | ${highCount} |`,
    `| 中风险条款 | ${medCount} |`,
    `| 低风险微调 | ${lowCount} |`,
    `| 变更总计 | ${hunks.length} |`,
    `| 未变更段落 | ${unchanged} |`,
    '',
  ];

  if (warnings.length) {
    lines.push('## 部分检查提示', '');
    for (const w of warnings) {
      lines.push(`> ⚠️ ${escapeHtml(w)}`);
    }
    lines.push('');
  }

  if (!hunks.length) {
    lines.push(
      '## 对比结论',
      '',
      isPartial
        ? '仅完成部分检查：在已提取文本范围内未发现差异，但存在未检查页码或缺少文本层的页面，不能判定两份文档完全一致。'
        : '未发现实质差异，两份文档提取正文完全一致。',
      '',
    );
    return lines.join('\n');
  }

  lines.push('## 逐条红线差异（按高风险优先排序）', '');
  hunks.forEach((h, idx) => {
    const badge = RISK_LABEL[h.risk] || '低风险';
    const kindLbl = KIND_LABEL[h.kind] || '修改';
    const tagStr = (h.tags || []).map((t) => `\`${escapeHtml(t)}\``).join(' ');
    lines.push(`### ${idx + 1}. [${badge}] ${kindLbl} (${escapeHtml(h.id)}) ${tagStr}`.trim());
    lines.push('');
    lines.push(`**红线高亮**：${renderInlineRedlineMarkdown(h)}`);
    lines.push('');
    lines.push(`> **原版**：${escapeHtml(h.before || '（无）')}`);
    lines.push(`> **修订版**：${escapeHtml(h.after || '（已删除）')}`);
    lines.push('');
    lines.push(`- **风险说明**：${escapeHtml(h.reason || '常规修改')}`);
    lines.push('');
  });

  return lines.join('\n');
}
