// Pure browser-safe PPT Blueprint schema, multi-modal synthesizer, immutable patch engine,
// undo history, compound CN/EN natural-language patch parser, and 9B JSON patch helpers.
// Strictly zero Node builtins, Electron, or third-party npm dependencies.
import { DOCUMENT_THEMES, DEFAULT_DOCUMENT_THEME, documentTheme } from './document-themes.js';
import { parseTemplateIntent } from './file-intent.js';

export const SLIDE_LAYOUTS = Object.freeze([
  'cover',
  'agenda',
  'pillars',
  'bento',
  'compare',
  'kpi-wall',
  'timeline',
  'chart',
  'table',
  'hero-image',
  'closing',
]);

export const DECK_AUDIENCES = Object.freeze(['executive', 'pitch', 'detailed']);
export const DECK_PRESETS = Object.freeze(['default', 'weekly-report', 'legal-review']);
export const CHART_TYPES = Object.freeze(['bar', 'line', 'pie', 'doughnut']);

export const LAYOUT_LABELS = Object.freeze({
  cover: '封面',
  agenda: '目录',
  pillars: '三栏支柱',
  bento: 'Bento 卡片',
  compare: '左右对比',
  'kpi-wall': 'KPI 指标墙',
  timeline: '时间轴路线',
  chart: '原生图表',
  table: '数据表格',
  'hero-image': '视觉大图',
  closing: '结尾致谢',
});

export const AUDIENCE_LABELS = Object.freeze({
  executive: '高管汇报',
  pitch: '路演提案',
  detailed: '详细分析',
});

const LAYOUT_SET = new Set(SLIDE_LAYOUTS);
const AUDIENCE_SET = new Set(DECK_AUDIENCES);
const PRESET_SET = new Set(DECK_PRESETS);
const CHART_TYPE_SET = new Set(CHART_TYPES);
const THEME_ID_SET = new Set(DOCUMENT_THEMES.map((t) => t.id));

const ALLOWED_PATCH_OPS = new Set([
  'setDeckMeta',
  'setTheme',
  'setAudience',
  'updateSlide',
  'setSlideLayout',
  'toggleSlide',
  'addSlide',
  'removeSlide',
  'reorderSlide',
  'splitSlide',
  'condenseSlide',
  'convertTableToChart',
  'attachImage',
  'appendSlides',
]);

let fallbackIdCounter = 0;

function makeId(prefix = 'bp') {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `${prefix}_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  }
  fallbackIdCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${fallbackIdCounter.toString(36)}`;
}

export function codePointLen(text) {
  return [...String(text ?? '')].length;
}

export function sliceCodePoints(text, max) {
  const chars = [...String(text ?? '')];
  if (chars.length <= max) return chars.join('');
  return chars.slice(0, Math.max(0, max)).join('');
}

const XML_LINEBREAK_CTRL_RE = /[\u000B\u000C]/g;
const XML_ILLEGAL_CTRL_RE = /[\u0000-\u0008\u000E-\u001F\uFFFE\uFFFF]/g;
const XML_LONE_SURROGATE_RE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const IMAGE_DATA_URL_RE = /^\s*data:image\/[a-z0-9+.-]+;base64,/i;
const MAX_IMAGE_DATA_URL_CHARS = 20 * 1024 * 1024;
const FORBIDDEN_OBJ_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function stripInvalidXmlChars(val) {
  if (val == null) return '';
  return String(val)
    .replace(XML_LINEBREAK_CTRL_RE, '\n')
    .replace(XML_ILLEGAL_CTRL_RE, '')
    .replace(XML_LONE_SURROGATE_RE, '');
}

export function isImageDataUrl(val) {
  return typeof val === 'string' && IMAGE_DATA_URL_RE.test(val);
}

function isPlainObject(val) {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
  const proto = Object.getPrototypeOf(val);
  return proto === Object.prototype || proto === null;
}

function cleanImageRef(val) {
  if (typeof val !== 'string') return '';
  const cleaned = stripInvalidXmlChars(val).replace(/\r\n?/g, '\n').trim();
  if (!cleaned) return '';
  if (IMAGE_DATA_URL_RE.test(cleaned)) {
    return cleaned.length <= MAX_IMAGE_DATA_URL_CHARS ? cleaned : '';
  }
  return sliceCodePoints(cleaned, 1024);
}

export function shortenBullet(text, limit = 48) {
  const clean = stripInvalidXmlChars(text).replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (codePointLen(clean) <= limit) return clean;
  let out = '';
  for (const piece of clean.split(/(?<=[。！？!?；;])/)) {
    if (codePointLen(out + piece) > limit) break;
    out += piece;
  }
  if (out.trim() && codePointLen(out.trim()) >= Math.min(12, Math.floor(limit * 0.45))) {
    return out.trim();
  }
  const head = sliceCodePoints(clean, limit - 1);
  const comma = Math.max(head.lastIndexOf('，'), head.lastIndexOf(','), head.lastIndexOf('、'), head.lastIndexOf(' '));
  const cut = comma > Math.floor(limit * 0.5) ? head.slice(0, comma).trim() : head.trim();
  return `${cut}…`;
}

function splitLeadPhrase(text) {
  const s = stripInvalidXmlChars(text).trim();
  const m = /^([^：:。\n]{2,18})[：:]\s*(.+)$/.exec(s);
  if (!m) return { lead: '', body: s };
  return { lead: m[1].trim(), body: m[2].trim() };
}

function stemOfName(name) {
  return stripInvalidXmlChars(name).replace(/^.*[/\\]/, '').replace(/\.[^.]+$/, '').trim() || '资料';
}

function cleanStr(val, maxLen = 400) {
  if (val == null) return '';
  const s = stripInvalidXmlChars(val).replace(/\r\n?/g, '\n').trim();
  return maxLen > 0 ? sliceCodePoints(s, maxLen) : s;
}

function dedupeStrings(arr, maxItems = 24, maxLen = 240) {
  const out = [];
  const seen = new Set();
  for (const item of Array.isArray(arr) ? arr : []) {
    const s = cleanStr(item, maxLen);
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function cloneBlueprint(bp) {
  if (!bp || typeof bp !== 'object') return bp;
  if (typeof structuredClone === 'function') return structuredClone(bp);
  return JSON.parse(JSON.stringify(bp));
}

// ---------------------------------------------------------------------------
// Deterministic numeric, chart, and KPI extractors
// ---------------------------------------------------------------------------

const SUMMARY_ROW_RE = /^(?:合计|总计|小计|汇总|平均|均值|共计|total|sum|average|avg|subtotal|grand\s*total)$/i;
const DATE_OR_VERSION_RE = /^(?:\d{4}[-/.]\d{1,2}(?:[-/.]\d{1,2})?|v?\d+\.\d+\.\d+|\d{1,2}:\d{2}(?::\d{2})?)$/i;
const TEMPORAL_CAT_RE = /(?:Q[1-4]|第[一二三四]季度|\d{1,2}月|\d{4}年?|周[一二三四五六日天]|W\d+|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|阶段\s*\d|阶段[一二三四五])/i;
const SHARE_HEADER_RE = /占比|份额|比例|构成|分布|权重|share|ratio|mix|portion/i;

/**
 * Parse CN/EN formatted numbers (currency, commas, %, units, negatives, accounting parens).
 * Rejects dates, version numbers, leading-zero IDs, and 11-digit phone/ID numbers.
 * @returns {{ num: number, unit: string, isPercent: boolean, raw: string } | null}
 */
export function parseNumericValue(raw) {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return null;
    return { num: raw, unit: '', isPercent: false, raw: String(raw) };
  }
  const s = String(raw ?? '').trim();
  if (!s || DATE_OR_VERSION_RE.test(s)) return null;
  // Reject leading-zero codes like "00123" and 11+ digit plain integer IDs/phone numbers
  if (/^0\d{2,}$/.test(s) || /^\d{10,}$/.test(s)) return null;

  let work = s;
  let negativeFromParens = false;
  if (/^\(.+\)$/.test(work)) {
    negativeFromParens = true;
    work = work.slice(1, -1).trim();
  }
  work = work.replace(/^([+-]?)\s*[¥￥$€£≈~约]\s*/u, '$1');
  const m = /^([+-]?\d[\d,]*(?:\.\d+)?)\s*(万元|亿元|千元|万|亿|千|%|％|倍|x|X|ms|秒|天|家|份|人|个|分|pt|K|M|B|k|m|b)?$/u.exec(work);
  if (!m) return null;

  const numStr = m[1].replace(/,/g, '');
  if (/^[+-]?0\d+$/.test(numStr)) return null;
  let num = Number(numStr);
  if (!Number.isFinite(num)) return null;
  if (negativeFromParens && num > 0) num = -num;

  const unit = m[2] || '';
  const isPercent = unit === '%' || unit === '％';
  return { num, unit, isPercent, raw: s };
}

/**
 * Extract a native OOXML chart specification from a structured table.
 * Filters summary rows ("合计"/"总计") from bars so category scales stay honest.
 */
export function extractChartFromTable(headers, rows, preferredType = null) {
  if (!Array.isArray(headers) || headers.length < 2 || !Array.isArray(rows) || rows.length < 2) {
    return null;
  }
  const cleanHeaders = headers.map((h, i) => cleanStr(h, 40) || `列${i + 1}`);
  const colCount = cleanHeaders.length;

  // Choose category column: first column that is predominantly non-numeric (default col 0)
  let catCol = 0;
  for (let c = 0; c < colCount; c++) {
    let numericHits = 0;
    let nonEmpty = 0;
    for (const r of rows) {
      const cell = cleanStr(r?.[c], 60);
      if (!cell) continue;
      nonEmpty++;
      if (parseNumericValue(cell)) numericHits++;
    }
    if (nonEmpty > 0 && numericHits / nonEmpty < 0.5) {
      catCol = c;
      break;
    }
  }

  // Filter out summary rows from chart categories
  const dataRows = rows.filter((r) => {
    const label = cleanStr(r?.[catCol], 60);
    return label && !SUMMARY_ROW_RE.test(label);
  }).slice(0, 12);

  if (dataRows.length < 2) return null;

  const categories = dataRows.map((r, i) => cleanStr(r?.[catCol], 36) || `项${i + 1}`);
  const candidates = [];

  for (let c = 0; c < colCount; c++) {
    if (c === catCol) continue;
    let parsedCount = 0;
    let pctCount = 0;
    const values = [];
    for (const r of dataRows) {
      const p = parseNumericValue(r?.[c]);
      if (p) {
        parsedCount++;
        if (p.isPercent) pctCount++;
        values.push(p.num);
      } else {
        values.push(0);
      }
    }
    if (parsedCount / dataRows.length >= 0.7 && values.some((v) => v !== 0)) {
      candidates.push({
        col: c,
        name: cleanHeaders[c],
        values,
        isPercent: pctCount / Math.max(1, parsedCount) >= 0.7,
      });
    }
  }

  if (!candidates.length) return null;

  // Prefer magnitude columns over percentage delta columns when both exist (avoid mixed scales)
  const magnitudeCols = candidates.filter((c) => !c.isPercent);
  const selected = (magnitudeCols.length ? magnitudeCols : candidates).slice(0, 3);
  const series = selected.map((c) => ({ name: c.name, values: c.values }));

  let type = CHART_TYPE_SET.has(preferredType) ? preferredType : null;
  if (!type) {
    const temporalHits = categories.filter((cat) => TEMPORAL_CAT_RE.test(cat)).length;
    const allPositive = series[0].values.every((v) => v > 0);
    if (series.length === 1 && allPositive && SHARE_HEADER_RE.test(series[0].name)) {
      type = 'doughnut';
    } else if (categories.length >= 3 && temporalHits >= Math.ceil(categories.length * 0.6)) {
      type = 'line';
    } else {
      type = 'bar';
    }
  }

  // If pie/doughnut requested on multi-series or negative data, keep single non-negative series or fall back to bar
  if (type === 'pie' || type === 'doughnut') {
    const first = series[0];
    const hasNeg = first.values.some((v) => v < 0);
    const sum = first.values.reduce((acc, v) => acc + Math.max(0, v), 0);
    if (hasNeg || sum <= 0) {
      type = 'bar';
    } else {
      return { type, categories, series: [first] };
    }
  }

  return { type, categories, series };
}

function formatCompactNumber(num, unit = '') {
  if (!Number.isFinite(num)) return '0';
  const rounded = Math.abs(num) >= 100
    ? Math.round(num * 10) / 10
    : Math.round(num * 100) / 100;
  const formatted = Number.isInteger(rounded)
    ? rounded.toLocaleString('en-US')
    : rounded.toLocaleString('en-US', { maximumFractionDigits: 2 });
  return `${formatted}${unit}`;
}

function extractKpisFromTableData(headers, rows, tableTitle = '') {
  if (!Array.isArray(headers) || headers.length < 2 || !Array.isArray(rows) || !rows.length) {
    return [];
  }
  const kpis = [];
  const summaryRow = rows.find((r) => SUMMARY_ROW_RE.test(cleanStr(r?.[0], 40)));
  const dataRows = rows.filter((r) => !SUMMARY_ROW_RE.test(cleanStr(r?.[0], 40)));
  if (!dataRows.length) return [];

  // Identify numeric columns and optional percentage delta column
  const numCols = [];
  const pctCols = [];
  for (let c = 1; c < headers.length; c++) {
    const parsed = dataRows.map((r) => parseNumericValue(r?.[c])).filter(Boolean);
    if (parsed.length / dataRows.length < 0.6) continue;
    const isPct = parsed.filter((p) => p.isPercent).length / parsed.length >= 0.6;
    const unit = parsed.find((p) => p.unit)?.unit || '';
    const entry = { col: c, header: cleanStr(headers[c], 24), parsed, isPct, unit };
    if (isPct) pctCols.push(entry);
    else numCols.push(entry);
  }

  const primaryCol = numCols[numCols.length - 1] || pctCols[0];
  const deltaCol = pctCols.find((p) => /同比|环比|增长|增幅|变化|delta|yoy|mom|growth|达成/i.test(p.header)) || pctCols[0];

  if (primaryCol) {
    const unitMatch = /[（(]([^）)]{1,6})[）)]/.exec(primaryCol.header);
    const inferredUnit = primaryCol.unit || (unitMatch ? unitMatch[1] : '');
    const cleanHeader = primaryCol.header.replace(/[（(][^）)]*[）)]/g, '').trim() || tableTitle || '核心指标';

    if (summaryRow) {
      const sumVal = parseNumericValue(summaryRow[primaryCol.col]);
      const sumDelta = deltaCol ? cleanStr(summaryRow[deltaCol.col], 16) : '';
      if (sumVal) {
        kpis.push({
          label: `${cleanHeader}合计`,
          value: formatCompactNumber(sumVal.num, sumVal.unit || inferredUnit),
          delta: sumDelta || undefined,
        });
      }
    } else if (!primaryCol.isPct) {
      const sum = primaryCol.parsed.reduce((a, p) => a + p.num, 0);
      kpis.push({
        label: `${cleanHeader}总计`,
        value: formatCompactNumber(sum, inferredUnit),
      });
    }

    // Top performer row
    let bestRow = null;
    let bestNum = -Infinity;
    for (const r of dataRows) {
      const p = parseNumericValue(r?.[primaryCol.col]);
      if (p && p.num > bestNum) {
        bestNum = p.num;
        bestRow = { label: cleanStr(r?.[0], 20), p, delta: deltaCol ? cleanStr(r?.[deltaCol.col], 16) : '' };
      }
    }
    if (bestRow && bestRow.label) {
      kpis.push({
        label: `领先项 · ${bestRow.label}`,
        value: formatCompactNumber(bestRow.p.num, bestRow.p.unit || inferredUnit),
        delta: bestRow.delta || undefined,
      });
    }
  }

  if (deltaCol && deltaCol !== primaryCol) {
    let topDelta = null;
    let bestAbs = -Infinity;
    for (const r of dataRows) {
      const p = parseNumericValue(r?.[deltaCol.col]);
      if (p && Math.abs(p.num) > bestAbs) {
        bestAbs = Math.abs(p.num);
        topDelta = { label: cleanStr(r?.[0], 20), raw: cleanStr(r?.[deltaCol.col], 18), num: p.num };
      }
    }
    if (topDelta) {
      kpis.push({
        label: `${deltaCol.header}峰值 · ${topDelta.label}`,
        value: topDelta.raw,
        delta: topDelta.num >= 0 ? '正增长' : '需关注',
      });
    }
  }

  return kpis;
}

const PROSE_KPI_RE = /(?:销售额|总营收|营收|收入|净利润|利润|回款|增长率|增长|同比|环比|续约率|留存率|转化率|满意度|准确率|通过率|覆盖率|归档率|活跃用户|用户数|客户数|响应延迟|延迟|耗时|提升|下降|预算|成本|金额|总额|可用能力|工具数)[^，。；：\n]{0,10}?[:：]?\s*([+-]?\d[\d,.]*\s*(?:万元|亿元|千元|万|亿|%|％|倍|x|X|ms|秒|天|家|份|分|pt|项|个))/giu;

export function extractKpisFromTexts(texts) {
  const found = [];
  const seen = new Set();
  for (const raw of Array.isArray(texts) ? texts : []) {
    const text = String(raw ?? '');
    PROSE_KPI_RE.lastIndex = 0;
    let m;
    while ((m = PROSE_KPI_RE.exec(text)) !== null) {
      const full = m[0];
      const value = m[1].replace(/\s+/g, '');
      const labelRaw = full.slice(0, full.length - m[1].length).replace(/[:：约达为至到是已超过突破]+$/u, '').trim();
      const label = sliceCodePoints(labelRaw || '关键指标', 18);
      const key = label.toLowerCase();
      if (!label || !value || seen.has(key)) continue;
      seen.add(key);
      const isDelta = /^[+-]/.test(value) && /[%％]/.test(value);
      found.push({
        label,
        value,
        delta: isDelta ? (value.startsWith('-') ? '下降趋势' : '正向增长') : undefined,
      });
      if (found.length >= 6) return found;
    }
  }
  return found;
}

export function extractKpisFromSources(sources) {
  const out = [];
  const seen = new Set();
  const push = (kpi) => {
    if (!kpi?.label || !kpi?.value) return;
    const key = cleanStr(kpi.label, 28).toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      label: cleanStr(kpi.label, 24),
      value: cleanStr(kpi.value, 24),
      ...(kpi.delta ? { delta: cleanStr(kpi.delta, 20) } : {}),
    });
  };

  const prosePool = [];
  for (const src of Array.isArray(sources) ? sources : []) {
    if (Array.isArray(src?.sheets)) {
      for (const sh of src.sheets) {
        for (const k of extractKpisFromTableData(sh.headers, sh.rows, sh.name)) push(k);
      }
    }
    if (Array.isArray(src?.sections)) {
      for (const sec of src.sections) {
        if (sec?.title) prosePool.push(sec.title);
        for (const blk of sec?.blocks || []) {
          if (blk.type === 'table' && Array.isArray(blk.rows) && blk.rows.length >= 2) {
            for (const k of extractKpisFromTableData(blk.rows[0], blk.rows.slice(1), sec.title)) push(k);
          } else if (blk.text) {
            prosePool.push(blk.text);
          }
        }
      }
    }
    if (src?.excerpt) prosePool.push(src.excerpt);
  }

  for (const k of extractKpisFromTexts(prosePool)) push(k);
  return out.slice(0, 4);
}

// ---------------------------------------------------------------------------
// Schema Normalizer, Validator & Layout Adaptation
// ---------------------------------------------------------------------------

function normalizeChart(rawChart) {
  if (!rawChart || typeof rawChart !== 'object') return undefined;
  const rawCats = Array.isArray(rawChart.categories) ? rawChart.categories : [];
  const categories = rawCats.map((c, i) => cleanStr(c, 40) || `项${i + 1}`).slice(0, 16);
  if (!categories.length) return undefined;

  const rawSeries = Array.isArray(rawChart.series) ? rawChart.series : [];
  const series = [];
  for (let i = 0; i < rawSeries.length && series.length < 6; i++) {
    const ser = rawSeries[i];
    if (!ser || typeof ser !== 'object') continue;
    const vals = Array.isArray(ser.values) ? ser.values : [];
    const aligned = categories.map((_, idx) => {
      const n = Number(vals[idx]);
      return Number.isFinite(n) ? n : 0;
    });
    series.push({
      name: cleanStr(ser.name, 36) || `系列 ${i + 1}`,
      values: aligned,
    });
  }
  if (!series.length) return undefined;

  const type = CHART_TYPE_SET.has(rawChart.type) ? rawChart.type : 'bar';
  return { type, categories, series };
}

function normalizeTable(rawTable) {
  if (!rawTable || typeof rawTable !== 'object') return undefined;
  const rawHeaders = Array.isArray(rawTable.headers) ? rawTable.headers : [];
  const rawRows = Array.isArray(rawTable.rows) ? rawTable.rows.slice(0, 40) : [];
  const maxRowCols = rawRows.reduce(
    (max, r) => Math.max(max, Array.isArray(r) ? r.length : (r != null ? 1 : 0)),
    0,
  );
  const cols = Math.min(32, Math.max(rawHeaders.length, maxRowCols, 0));
  if (cols === 0) return undefined;
  const headers = Array.from({ length: cols }, (_, i) => cleanStr(rawHeaders[i], 60) || `列${i + 1}`);
  const rows = rawRows.map((row) => {
    const arr = Array.isArray(row) ? row : [row];
    return Array.from({ length: cols }, (_, c) => cleanStr(arr[c], 120));
  });
  return { headers, rows };
}

function normalizeKpis(rawKpis) {
  if (!Array.isArray(rawKpis)) return undefined;
  const out = [];
  for (const item of rawKpis) {
    if (!item || typeof item !== 'object') continue;
    const label = cleanStr(item.label, 32);
    const value = cleanStr(item.value, 28);
    if (!label && !value) continue;
    const kpi = { label: label || '指标', value: value || '—' };
    const delta = cleanStr(item.delta, 24);
    if (delta) kpi.delta = delta;
    out.push(kpi);
    if (out.length >= 6) break;
  }
  return out.length ? out : undefined;
}

function normalizeMilestones(rawMilestones) {
  if (!Array.isArray(rawMilestones)) return undefined;
  const out = [];
  for (let i = 0; i < rawMilestones.length && out.length < 6; i++) {
    const item = rawMilestones[i];
    if (!item || typeof item !== 'object') continue;
    const phase = cleanStr(item.phase, 24) || `阶段 ${out.length + 1}`;
    const title = cleanStr(item.title, 44);
    const detail = cleanStr(item.detail, 140);
    if (!title && !detail) continue;
    out.push({ phase, title: title || phase, detail });
  }
  return out.length ? out : undefined;
}

function inferLayoutFromPayload(raw) {
  if (raw?.chart) return 'chart';
  if (raw?.table) return 'table';
  if (Array.isArray(raw?.kpis) && raw.kpis.length) return 'kpi-wall';
  if (Array.isArray(raw?.milestones) && raw.milestones.length) return 'timeline';
  if ((Array.isArray(raw?.leftPoints) && raw.leftPoints.length) || (Array.isArray(raw?.rightPoints) && raw.rightPoints.length)) {
    return 'compare';
  }
  if (raw?.imagePath || raw?.imageDataUrl) return 'hero-image';
  return 'pillars';
}

export function normalizeSlide(raw, index = 0) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const layout = LAYOUT_SET.has(src.layout) ? src.layout : inferLayoutFromPayload(src);
  const id = cleanStr(src.id, 48) || `s-${index + 1}`;
  const defaultTitle = layout === 'cover'
    ? '演示文稿'
    : layout === 'agenda'
      ? '内容目录'
      : layout === 'closing'
        ? '感谢聆听'
        : `第 ${index + 1} 页`;

  const slide = {
    id,
    enabled: src.enabled !== false,
    layout,
    title: cleanStr(src.title, 80) || defaultTitle,
  };

  const eyebrow = cleanStr(src.eyebrow, 40);
  if (eyebrow) slide.eyebrow = eyebrow;
  const subtitle = cleanStr(src.subtitle, 140);
  if (subtitle) slide.subtitle = subtitle;

  const points = dedupeStrings(src.points, 12, 220);
  if (points.length) slide.points = points;

  const leftTitle = cleanStr(src.leftTitle, 40);
  const leftPoints = dedupeStrings(src.leftPoints, 8, 180);
  const rightTitle = cleanStr(src.rightTitle, 40);
  const rightPoints = dedupeStrings(src.rightPoints, 8, 180);
  if (leftTitle) slide.leftTitle = leftTitle;
  if (leftPoints.length) slide.leftPoints = leftPoints;
  if (rightTitle) slide.rightTitle = rightTitle;
  if (rightPoints.length) slide.rightPoints = rightPoints;

  const kpis = normalizeKpis(src.kpis);
  if (kpis) slide.kpis = kpis;

  const milestones = normalizeMilestones(src.milestones);
  if (milestones) slide.milestones = milestones;

  const chart = normalizeChart(src.chart);
  if (chart) slide.chart = chart;

  const table = normalizeTable(src.table);
  if (table) slide.table = table;

  const imagePath = cleanImageRef(src.imagePath);
  if (imagePath) slide.imagePath = imagePath;
  const imageDataUrl = cleanImageRef(src.imageDataUrl);
  if (imageDataUrl && isImageDataUrl(imageDataUrl)) slide.imageDataUrl = imageDataUrl;
  const imageCaption = cleanStr(src.imageCaption, 120);
  if (imageCaption) slide.imageCaption = imageCaption;

  const sourceRefs = dedupeStrings(src.sourceRefs, 16, 120);
  if (sourceRefs.length) slide.sourceRefs = sourceRefs;

  const notes = cleanStr(src.notes, 8000);
  if (notes) slide.notes = notes;

  return slide;
}

export function normalizeBlueprint(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const template = documentTheme(src.template || DEFAULT_DOCUMENT_THEME).id;
  const audience = AUDIENCE_SET.has(src.audience) ? src.audience : 'executive';
  const preset = PRESET_SET.has(src.preset) ? src.preset : 'default';

  const sourceFiles = [];
  const seenPaths = new Set();
  for (const sf of Array.isArray(src.sourceFiles) ? src.sourceFiles : []) {
    if (!sf || typeof sf !== 'object') continue;
    const rawPath = typeof sf.path === 'string' ? sf.path : '';
    const isData = isImageDataUrl(rawPath);
    const p = isData ? '' : cleanStr(rawPath, 1024);
    const name = cleanStr(sf.name, 200) || (p ? p.split(/[/\\]/).pop() : (isData ? 'embedded-image.png' : ''));
    const kind = cleanStr(sf.kind, 24) || 'other';
    const key = p || name;
    if (!key || seenPaths.has(key)) continue;
    seenPaths.add(key);
    sourceFiles.push({ path: p, name: name || 'file', kind });
  }

  const rawSlides = Array.isArray(src.slides) && src.slides.length
    ? src.slides
    : [{ id: 's-1', enabled: true, layout: 'cover', title: cleanStr(src.title, 80) || '演示文稿' }];

  const seenIds = new Set();
  const slides = rawSlides.map((s, idx) => {
    const normalized = normalizeSlide(s, idx);
    let uniqueId = normalized.id;
    let suffix = 2;
    while (seenIds.has(uniqueId)) {
      uniqueId = `${normalized.id}-${suffix++}`;
    }
    seenIds.add(uniqueId);
    normalized.id = uniqueId;
    return normalized;
  });

  const revision = Number.isInteger(src.revision) && src.revision >= 1 ? src.revision : 1;

  return {
    id: cleanStr(src.id, 64) || makeId('bp'),
    title: cleanStr(src.title, 80) || slides[0]?.title || '演示文稿',
    subtitle: cleanStr(src.subtitle, 160),
    template,
    audience,
    preset,
    sourceFiles,
    slides,
    revision,
    canUndo: Boolean(src.canUndo),
  };
}

export function validateBlueprint(bp) {
  const errors = [];
  if (!bp || typeof bp !== 'object') {
    return { ok: false, errors: ['blueprint must be an object'] };
  }
  if (!THEME_ID_SET.has(bp.template)) errors.push(`invalid template: ${bp.template}`);
  if (!AUDIENCE_SET.has(bp.audience)) errors.push(`invalid audience: ${bp.audience}`);
  if (bp.preset && !PRESET_SET.has(bp.preset)) errors.push(`invalid preset: ${bp.preset}`);
  if (!Array.isArray(bp.slides) || !bp.slides.length) {
    errors.push('slides must be a non-empty array');
    return { ok: false, errors };
  }
  const enabledCount = bp.slides.filter((s) => s && s.enabled !== false).length;
  if (enabledCount < 1) errors.push('at least one slide must be enabled');

  const ids = new Set();
  bp.slides.forEach((s, idx) => {
    if (!s || typeof s !== 'object') {
      errors.push(`slide[${idx}] is not an object`);
      return;
    }
    if (!s.id) errors.push(`slide[${idx}] missing id`);
    else if (ids.has(s.id)) errors.push(`duplicate slide id: ${s.id}`);
    else ids.add(s.id);

    if (!LAYOUT_SET.has(s.layout)) errors.push(`slide[${idx}] invalid layout: ${s.layout}`);
    if (s.enabled === false) return;

    if (s.layout === 'chart') {
      if (!s.chart || !Array.isArray(s.chart.categories) || !s.chart.categories.length) {
        errors.push(`chart slide ${s.id} missing categories`);
      }
      if (!s.chart || !Array.isArray(s.chart.series) || !s.chart.series.length) {
        errors.push(`chart slide ${s.id} missing series`);
      } else {
        for (const ser of s.chart.series) {
          if (!Array.isArray(ser.values) || ser.values.some((v) => !Number.isFinite(Number(v)))) {
            errors.push(`chart slide ${s.id} has non-finite series values`);
          }
        }
      }
    }
    if (s.layout === 'table') {
      if (!s.table || !Array.isArray(s.table.headers) || !s.table.headers.length) {
        errors.push(`table slide ${s.id} missing headers`);
      }
    }
    if (s.layout === 'kpi-wall') {
      if (!Array.isArray(s.kpis) || !s.kpis.length) {
        errors.push(`kpi-wall slide ${s.id} missing kpis`);
      }
    }
    if (s.layout === 'timeline') {
      if (!Array.isArray(s.milestones) || !s.milestones.length) {
        errors.push(`timeline slide ${s.id} missing milestones`);
      }
    }
  });

  return { ok: errors.length === 0, errors };
}

function collectPointsFromAnySlide(slide) {
  if (Array.isArray(slide.points) && slide.points.length) return [...slide.points];
  const out = [];
  if (Array.isArray(slide.leftPoints)) out.push(...slide.leftPoints);
  if (Array.isArray(slide.rightPoints)) out.push(...slide.rightPoints);
  if (Array.isArray(slide.milestones)) {
    for (const m of slide.milestones) {
      out.push(m.detail ? `${m.phase} ${m.title}：${m.detail}` : `${m.phase}：${m.title}`);
    }
  }
  if (Array.isArray(slide.kpis)) {
    for (const k of slide.kpis) {
      out.push(`${k.label}：${k.value}${k.delta ? `（${k.delta}）` : ''}`);
    }
  }
  if (slide.table?.headers?.length && slide.table?.rows?.length) {
    for (const row of slide.table.rows.slice(0, 6)) {
      const head = row[0] || '';
      const rest = row.slice(1).map((cell, i) => `${slide.table.headers[i + 1] || ''} ${cell}`.trim()).filter(Boolean).join('，');
      if (head || rest) out.push(head && rest ? `${head}：${rest}` : (head || rest));
    }
  }
  if (slide.chart?.categories?.length && slide.chart?.series?.length) {
    const ser = slide.chart.series[0];
    slide.chart.categories.slice(0, 6).forEach((cat, idx) => {
      out.push(`${cat}：${ser.name} ${ser.values[idx] ?? 0}`);
    });
  }
  if (!out.length && slide.subtitle) out.push(slide.subtitle);
  return dedupeStrings(out, 10, 200);
}

function extractChartFromKpisOrPoints(slide, preferredType = 'bar') {
  const categories = [];
  const values = [];
  if (Array.isArray(slide.kpis) && slide.kpis.length >= 2) {
    for (const k of slide.kpis) {
      const p = parseNumericValue(k.value);
      if (p) {
        categories.push(sliceCodePoints(k.label, 18));
        values.push(p.num);
      }
    }
  }
  if (categories.length < 2) {
    categories.length = 0;
    values.length = 0;
    const pts = collectPointsFromAnySlide(slide);
    for (let i = 0; i < pts.length && categories.length < 6; i++) {
      const { lead, body } = splitLeadPhrase(pts[i]);
      const numMatch = /([+-]?\d[\d,]*(?:\.\d+)?)\s*(?:万元|亿元|万|亿|%|％|倍|ms)?/u.exec(body || pts[i]);
      if (numMatch) {
        const parsed = parseNumericValue(numMatch[0]);
        if (parsed) {
          categories.push(sliceCodePoints(lead || `项 ${i + 1}`, 16));
          values.push(parsed.num);
        }
      }
    }
  }
  if (categories.length >= 2) {
    let type = CHART_TYPE_SET.has(preferredType) ? preferredType : 'bar';
    if ((type === 'pie' || type === 'doughnut') && (values.some((v) => v < 0) || values.reduce((a, b) => a + b, 0) <= 0)) {
      type = 'bar';
    }
    return {
      type,
      categories,
      series: [{ name: sliceCodePoints(slide.title || '指标数值', 20), values }],
    };
  }
  return null;
}

function pointsToMilestones(points) {
  const list = (points.length ? points : ['明确核心目标与范围', '完成关键模块交付', '上线复盘与持续优化']).slice(0, 5);
  return list.map((pt, idx) => {
    const phaseMatch = /^(Q[1-4]|第[一二三四五]阶段|阶段\s*[一二三四五\d]+|\d{1,2}月|Week\s*\d+|W\d+|Step\s*\d+)[：:\s-]+(.+)$/i.exec(pt);
    if (phaseMatch) {
      const { lead, body } = splitLeadPhrase(phaseMatch[2]);
      return {
        phase: sliceCodePoints(phaseMatch[1].trim(), 16),
        title: sliceCodePoints(lead || shortenBullet(phaseMatch[2], 18), 32),
        detail: sliceCodePoints(lead ? body : phaseMatch[2], 100),
      };
    }
    const { lead, body } = splitLeadPhrase(pt);
    return {
      phase: `阶段 ${idx + 1}`,
      title: sliceCodePoints(lead || shortenBullet(pt, 18), 32),
      detail: sliceCodePoints(lead ? body : pt, 100),
    };
  });
}

function tableToNoteTsv(table) {
  if (!table?.headers?.length) return '';
  return [table.headers.join('\t'), ...(table.rows || []).map((r) => r.join('\t'))].join('\n');
}

function appendNote(existing, extra) {
  const a = cleanStr(existing, 6000);
  const b = cleanStr(extra, 3000);
  if (!b) return a || undefined;
  if (!a) return b;
  if (a.includes(b.slice(0, 40))) return a;
  return `${a}\n\n${b}`;
}

/**
 * Adapt any slide to a target layout without ever leaving an empty skeleton.
 */
export function adaptSlideToLayout(slide, targetLayout, { chartType } = {}) {
  const next = cloneBlueprint(slide);
  const layout = LAYOUT_SET.has(targetLayout) ? targetLayout : next.layout;
  next.layout = layout;
  const basePoints = collectPointsFromAnySlide(next);

  if (layout === 'compare') {
    if (!next.leftPoints?.length && !next.rightPoints?.length) {
      const pts = basePoints.length >= 2 ? basePoints : [basePoints[0] || '现状基线与痛点梳理', '目标方案与核心收益'];
      const mid = Math.ceil(pts.length / 2);
      next.leftTitle = next.leftTitle || '现状 / 方案 A';
      next.rightTitle = next.rightTitle || '目标 / 方案 B';
      next.leftPoints = pts.slice(0, mid);
      next.rightPoints = pts.slice(mid).length ? pts.slice(mid) : ['明确量化目标与交付标准'];
    } else {
      next.leftTitle = next.leftTitle || '方案 A';
      next.rightTitle = next.rightTitle || '方案 B';
      next.leftPoints = next.leftPoints || [];
      next.rightPoints = next.rightPoints || [];
    }
  } else if (layout === 'timeline') {
    if (!next.milestones?.length) {
      next.milestones = pointsToMilestones(basePoints);
    }
  } else if (layout === 'kpi-wall') {
    if (!next.kpis?.length) {
      let kpis = [];
      if (next.table?.headers?.length && next.table?.rows?.length) {
        kpis = extractKpisFromTableData(next.table.headers, next.table.rows, next.title);
      }
      if (kpis.length < 2) {
        kpis = [...kpis, ...extractKpisFromTexts([next.title, ...basePoints])];
      }
      if (!kpis.length) {
        kpis = (basePoints.length ? basePoints : ['核心目标达成', '关键效率提升', '交付质量保障']).slice(0, 4).map((pt, i) => {
          const { lead, body } = splitLeadPhrase(pt);
          return {
            label: sliceCodePoints(lead || shortenBullet(pt, 14), 20),
            value: `0${i + 1}`,
            delta: lead ? sliceCodePoints(shortenBullet(body, 14), 18) : undefined,
          };
        });
      }
      next.kpis = normalizeKpis(kpis);
    }
  } else if (layout === 'chart') {
    const desiredType = CHART_TYPE_SET.has(chartType) ? chartType : (next.chart?.type || 'bar');
    if (next.chart) {
      next.chart = normalizeChart({ ...next.chart, type: desiredType });
    } else if (next.table?.headers?.length && next.table?.rows?.length) {
      const extracted = extractChartFromTable(next.table.headers, next.table.rows, desiredType);
      if (extracted) {
        next.chart = extracted;
        next.notes = appendNote(next.notes, `原始表格数据：\n${tableToNoteTsv(next.table)}`);
      }
    }
    if (!next.chart) {
      const fromData = extractChartFromKpisOrPoints(next, desiredType);
      if (fromData) {
        next.chart = fromData;
      } else {
        const cats = (basePoints.length ? basePoints : ['维度一', '维度二', '维度三']).slice(0, 4).map((p, i) => {
          const { lead } = splitLeadPhrase(p);
          return sliceCodePoints(lead || `项 ${i + 1}`, 14);
        });
        next.chart = {
          type: desiredType,
          categories: cats,
          series: [{ name: '关键指标', values: cats.map((_, i) => (cats.length - i) * 20 + 20) }],
        };
      }
    }
  } else if (layout === 'table') {
    if (!next.table?.headers?.length) {
      if (next.chart?.categories?.length && next.chart?.series?.length) {
        next.table = {
          headers: ['类别', ...next.chart.series.map((s) => s.name)],
          rows: next.chart.categories.map((cat, idx) => [
            cat,
            ...next.chart.series.map((s) => String(s.values[idx] ?? '')),
          ]),
        };
      } else if (next.kpis?.length) {
        next.table = {
          headers: ['指标', '数值', '变化 / 说明'],
          rows: next.kpis.map((k) => [k.label, k.value, k.delta || '—']),
        };
      } else if (next.milestones?.length) {
        next.table = {
          headers: ['阶段', '里程碑', '关键内容'],
          rows: next.milestones.map((m) => [m.phase, m.title, m.detail]),
        };
      } else {
        const pts = basePoints.length ? basePoints : ['待补充要点'];
        next.table = {
          headers: ['序号', '核心要点', '详细说明'],
          rows: pts.map((p, idx) => {
            const { lead, body } = splitLeadPhrase(p);
            return [String(idx + 1).padStart(2, '0'), lead || shortenBullet(p, 16), lead ? body : p];
          }),
        };
      }
    }
  } else if (layout === 'pillars' || layout === 'bento' || layout === 'agenda') {
    if (!next.points?.length) {
      next.points = basePoints.length ? basePoints.slice(0, 6) : ['核心要点一', '核心要点二', '核心要点三'];
    }
  } else if (layout === 'hero-image') {
    next.imageCaption = next.imageCaption || next.subtitle || next.title;
  } else if (layout === 'closing') {
    if (!next.title || /^第 \d+ 页$/.test(next.title)) next.title = '感谢聆听';
    if (!next.subtitle) next.subtitle = 'THANK YOU FOR WATCHING';
  }

  return normalizeSlide(next);
}

// ---------------------------------------------------------------------------
// Deterministic Multi-Modal Blueprint Synthesis
// ---------------------------------------------------------------------------

const TIMELINE_TITLE_RE = /路线图|里程碑|阶段|时间表|排期|推进计划|实施计划|下一步|下周|roadmap|timeline|milestone|plan/i;
const COMPARE_TITLE_RE = /对比|比较|差异|竞品|优劣|修订|对照|风险与对策|问题与方案|compare|vs\b|diff|redline/i;

function audienceLimits(audience) {
  if (audience === 'pitch') return { maxPoints: 4, maxChars: 38, keepTableWithChart: false };
  if (audience === 'detailed') return { maxPoints: 5, maxChars: 66, keepTableWithChart: true };
  return { maxPoints: 5, maxChars: 48, keepTableWithChart: false };
}

function presetEyebrow(preset, themeLabel) {
  if (preset === 'weekly-report') return '周报摘要 · WEEKLY DIGEST';
  if (preset === 'legal-review') return '法务评审 · LEGAL REVIEW';
  return `演示文稿 · ${themeLabel}`;
}

/**
 * Synthesize a complete, balanced Contract B DeckBlueprint from pre-extracted source descriptors.
 */
export function synthesizeBlueprint(sources = [], options = {}) {
  const theme = documentTheme(options.template || DEFAULT_DOCUMENT_THEME);
  const audience = AUDIENCE_SET.has(options.audience) ? options.audience : 'executive';
  const preset = PRESET_SET.has(options.preset) ? options.preset : 'default';
  const limits = audienceLimits(audience);

  const list = Array.isArray(sources) ? sources : [];
  const sourceFiles = list.map((s) => {
    const isData = isImageDataUrl(s.path);
    const p = isData ? '' : cleanStr(s.path, 1024);
    return {
      path: p,
      name: cleanStr(s.name, 200) || (p ? p.split(/[/\\]/).pop() : (isData ? 'embedded-image.png' : 'source')),
      kind: cleanStr(s.kind, 24) || 'other',
    };
  });
  const allFileNames = dedupeStrings(sourceFiles.map((f) => f.name), 16, 120);

  // Derive deck title
  let deckTitle = cleanStr(options.title, 80);
  if (!deckTitle) {
    if (preset === 'weekly-report') {
      deckTitle = allFileNames.length ? `周报复盘 · ${allFileNames.length} 份归档资料` : '本周工作复盘周报';
    } else if (preset === 'legal-review') {
      deckTitle = allFileNames.length >= 2 ? `合同条款评审 · ${stemOfName(allFileNames[0])}` : '合同条款法务评审';
    } else if (list.length === 1) {
      deckTitle = cleanStr(list[0].title, 80) || stemOfName(list[0].name);
    } else if (list.length > 1) {
      const firstDoc = list.find((s) => s.title && s.kind !== 'image') || list[0];
      deckTitle = `${cleanStr(firstDoc?.title, 44) || stemOfName(firstDoc?.name)} · 综合汇报`;
    } else {
      deckTitle = '演示文稿';
    }
  }

  const deckSubtitle = cleanStr(options.subtitle, 160)
    || (allFileNames.length
      ? `${allFileNames.length} 份本地资料融合 · ${theme.label} · ${AUDIENCE_LABELS[audience]}`
      : `${theme.label} · ${AUDIENCE_LABELS[audience]}`);

  const bodySlides = [];
  let slideSeq = 2; // reserve s-1 for cover
  const nextId = () => `s-${slideSeq++}`;
  let prevLayout = '';

  const pickAlternatingTextLayout = (points) => {
    const maxLen = points.length ? Math.max(...points.map(codePointLen)) : 0;
    if (points.length === 3 && maxLen <= 56 && prevLayout !== 'pillars') return 'pillars';
    if (prevLayout === 'pillars') return 'bento';
    if (prevLayout === 'bento') return 'pillars';
    return points.length <= 3 ? 'pillars' : 'bento';
  };

  // 1. Extract cross-source KPIs
  const extractedKpis = extractKpisFromSources(list);
  if (extractedKpis.length >= 2) {
    bodySlides.push(normalizeSlide({
      id: nextId(),
      enabled: true,
      layout: 'kpi-wall',
      eyebrow: preset === 'legal-review' ? '风险概览 · KPI' : '核心指标 · KPI',
      title: preset === 'weekly-report' ? '本周核心指标总览' : preset === 'legal-review' ? '关键条款风险总览' : '核心数据指标总览',
      kpis: extractedKpis,
      sourceRefs: allFileNames.slice(0, 4),
      notes: `自动汇总自：${allFileNames.join('、')}`,
    }));
    prevLayout = 'kpi-wall';
  }

  // 2. Convert each source by kind
  const imageSources = [];
  for (const src of list) {
    const ref = src.name ? [src.name] : [];
    if (src.kind === 'image') {
      imageSources.push(src);
      continue;
    }

    if (src.kind === 'sheet') {
      const sheets = Array.isArray(src.sheets) ? src.sheets.slice(0, 2) : [];
      for (const sh of sheets) {
        if (!sh.headers?.length || !sh.rows?.length) continue;
        const slideTitle = sh.name && sh.name !== 'Sheet1'
          ? `${stemOfName(src.name)} · ${sh.name}`
          : stemOfName(src.name);
        const chart = extractChartFromTable(sh.headers, sh.rows);
        const tsv = tableToNoteTsv({ headers: sh.headers, rows: sh.rows });
        if (chart) {
          // Derive 2-3 insight takeaways from the table for the chart side panel
          const chartKpis = extractKpisFromTableData(sh.headers, sh.rows, sh.name);
          const insights = chartKpis.slice(0, 3).map((k) => `${k.label}：${k.value}${k.delta ? `（${k.delta}）` : ''}`);
          bodySlides.push(normalizeSlide({
            id: nextId(),
            enabled: true,
            layout: 'chart',
            eyebrow: '数据图表 · CHART',
            title: slideTitle,
            chart,
            points: insights.length ? insights : undefined,
            sourceRefs: ref,
            notes: `数据来源：${src.name}\n\n原始表格：\n${tsv}`,
          }));
          prevLayout = 'chart';
          if (limits.keepTableWithChart) {
            bodySlides.push(normalizeSlide({
              id: nextId(),
              enabled: true,
              layout: 'table',
              eyebrow: '明细数据 · TABLE',
              title: `${slideTitle}明细`,
              table: { headers: sh.headers, rows: sh.rows.slice(0, 8) },
              sourceRefs: ref,
              notes: `完整表格数据（${src.name}）：\n${tsv}`,
            }));
            prevLayout = 'table';
          }
        } else {
          bodySlides.push(normalizeSlide({
            id: nextId(),
            enabled: true,
            layout: 'table',
            eyebrow: '数据表格 · TABLE',
            title: slideTitle,
            table: { headers: sh.headers, rows: sh.rows.slice(0, 8) },
            sourceRefs: ref,
            notes: `完整表格数据（${src.name}）：\n${tsv}`,
          }));
          prevLayout = 'table';
        }
      }
      continue;
    }

    // Document / Markdown / Text / PDF
    const sections = Array.isArray(src.sections) ? src.sections : [];
    let emittedFromDoc = 0;
    for (const sec of sections) {
      if (emittedFromDoc >= 8) break;
      const secTitle = cleanStr(sec.title, 60) || stemOfName(src.name);
      const rawPoints = [];
      const fullNotes = [];

      for (const blk of sec.blocks || []) {
        if (blk.type === 'text' || blk.type === 'bullet') {
          const full = cleanStr(blk.text, 600);
          if (!full) continue;
          fullNotes.push(full);
          rawPoints.push(shortenBullet(full, limits.maxChars));
        } else if (blk.type === 'table' && Array.isArray(blk.rows) && blk.rows.length >= 2) {
          const headers = blk.rows[0];
          const dataRows = blk.rows.slice(1);
          const chart = extractChartFromTable(headers, dataRows);
          const tsv = tableToNoteTsv({ headers, rows: dataRows });
          if (chart && prevLayout !== 'chart') {
            bodySlides.push(normalizeSlide({
              id: nextId(),
              enabled: true,
              layout: 'chart',
              eyebrow: '数据洞察 · CHART',
              title: secTitle,
              chart,
              sourceRefs: ref,
              notes: `来源：${src.name}\n\n${tsv}`,
            }));
            prevLayout = 'chart';
          } else {
            bodySlides.push(normalizeSlide({
              id: nextId(),
              enabled: true,
              layout: 'table',
              eyebrow: '数据表格 · TABLE',
              title: secTitle,
              table: { headers, rows: dataRows.slice(0, 8) },
              sourceRefs: ref,
              notes: `来源：${src.name}\n\n${tsv}`,
            }));
            prevLayout = 'table';
          }
          emittedFromDoc++;
        } else if (blk.type === 'code' && blk.text) {
          fullNotes.push(blk.text);
          rawPoints.push(shortenBullet(`技术片段：${blk.text.split('\n')[0]}`, limits.maxChars));
        }
      }

      if (!rawPoints.length) continue;

      if (TIMELINE_TITLE_RE.test(secTitle) && rawPoints.length >= 2) {
        bodySlides.push(normalizeSlide({
          id: nextId(),
          enabled: true,
          layout: 'timeline',
          eyebrow: '推进路线 · TIMELINE',
          title: secTitle,
          milestones: pointsToMilestones(rawPoints),
          sourceRefs: ref,
          notes: `来源：${src.name}\n${fullNotes.join('\n')}`,
        }));
        prevLayout = 'timeline';
        emittedFromDoc++;
        continue;
      }

      if (COMPARE_TITLE_RE.test(secTitle) && rawPoints.length >= 2) {
        const mid = Math.ceil(rawPoints.length / 2);
        bodySlides.push(normalizeSlide({
          id: nextId(),
          enabled: true,
          layout: 'compare',
          eyebrow: '关键对比 · COMPARE',
          title: secTitle,
          leftTitle: preset === 'legal-review' ? '修订前条款' : '关键现状 / 维度 A',
          leftPoints: rawPoints.slice(0, mid).slice(0, 5),
          rightTitle: preset === 'legal-review' ? '修订后条款' : '优化目标 / 维度 B',
          rightPoints: rawPoints.slice(mid).slice(0, 5),
          sourceRefs: ref,
          notes: `来源：${src.name}\n${fullNotes.join('\n')}`,
        }));
        prevLayout = 'compare';
        emittedFromDoc++;
        continue;
      }

      // Split long bullet runs cleanly within audience limits
      for (let offset = 0; offset < rawPoints.length && emittedFromDoc < 8; offset += limits.maxPoints) {
        const chunk = rawPoints.slice(offset, offset + limits.maxPoints);
        const layout = pickAlternatingTextLayout(chunk);
        bodySlides.push(normalizeSlide({
          id: nextId(),
          enabled: true,
          layout,
          eyebrow: layout === 'pillars' ? '核心支柱 · PILLARS' : '重点洞察 · INSIGHTS',
          title: offset === 0 ? secTitle : `${secTitle}（续）`,
          points: chunk,
          sourceRefs: ref,
          notes: `来源：${src.name}\n${fullNotes.slice(offset, offset + limits.maxPoints).join('\n')}`,
        }));
        prevLayout = layout;
        emittedFromDoc++;
      }
    }

    if (emittedFromDoc === 0 && (src.excerpt || src.warnings?.length)) {
      const noteText = src.excerpt || src.warnings.join('；');
      bodySlides.push(normalizeSlide({
        id: nextId(),
        enabled: true,
        layout: 'bento',
        eyebrow: '资料摘录 · SUMMARY',
        title: stemOfName(src.name),
        points: [shortenBullet(noteText, limits.maxChars)],
        sourceRefs: ref,
        notes: `来源：${src.name}\n${noteText}`,
      }));
      prevLayout = 'bento';
    }
  }

  // 3. Add image sources as hero-image slides
  for (const img of imageSources) {
    const stem = stemOfName(img.name);
    bodySlides.push(normalizeSlide({
      id: nextId(),
      enabled: true,
      layout: 'hero-image',
      eyebrow: '视觉呈现 · VISUAL',
      title: stem,
      imagePath: img.imagePath || img.path,
      imageCaption: img.caption || stem,
      sourceRefs: img.name ? [img.name] : undefined,
      notes: `视觉素材来源：${img.name}`,
    }));
    prevLayout = 'hero-image';
  }

  // 4. Append caller-supplied extraSlides (e.g. Sheet Studio / Diff Studio handoff)
  for (const extra of Array.isArray(options.extraSlides) ? options.extraSlides : []) {
    bodySlides.push(normalizeSlide({ ...extra, id: extra?.id || nextId() }));
  }

  // 5. Assemble final slides: cover -> optional agenda -> bodySlides -> closing
  const slides = [];
  slides.push(normalizeSlide({
    id: 's-1',
    enabled: true,
    layout: 'cover',
    eyebrow: presetEyebrow(preset, theme.label),
    title: deckTitle,
    subtitle: deckSubtitle,
    sourceRefs: allFileNames,
    notes: allFileNames.length ? `整合来源：${allFileNames.join('、')}` : undefined,
  }));

  if (bodySlides.length >= 3) {
    const agendaItems = dedupeStrings(bodySlides.map((s) => s.title), 6, 42);
    slides.push(normalizeSlide({
      id: 's-agenda',
      enabled: true,
      layout: 'agenda',
      eyebrow: '目录 / AGENDA',
      title: preset === 'weekly-report' ? '本周汇报议程' : preset === 'legal-review' ? '法务评审目录' : '内容目录',
      points: agendaItems,
      sourceRefs: allFileNames.slice(0, 4),
      notes: `共包含 ${bodySlides.length} 页核心内容`,
    }));
  }

  slides.push(...bodySlides);

  // Add closing unless caller's extraSlides already end with closing
  if (slides[slides.length - 1]?.layout !== 'closing') {
    slides.push(normalizeSlide({
      id: 's-closing',
      enabled: true,
      layout: 'closing',
      eyebrow: '致谢 · CLOSING',
      title: '感谢聆听',
      subtitle: 'THANK YOU FOR WATCHING',
      sourceRefs: allFileNames.slice(0, 4),
      notes: `${deckTitle} · 整理自 ${allFileNames.length} 份本地资料 · ${theme.label}模板`,
    }));
  }

  return normalizeBlueprint({
    id: options.id || makeId('bp'),
    title: deckTitle,
    subtitle: deckSubtitle,
    template: theme.id,
    audience,
    preset,
    sourceFiles,
    slides,
    revision: 1,
    canUndo: false,
  });
}

// ---------------------------------------------------------------------------
// Immutable Patch Engine & Undo History
// ---------------------------------------------------------------------------

function resolveSlideIndex(slides, op) {
  if (op?.slideId != null) {
    const idx = slides.findIndex((s) => s.id === op.slideId);
    if (idx >= 0) return idx;
  }
  if (Number.isInteger(op?.slideIndex) && op.slideIndex >= 0 && op.slideIndex < slides.length) {
    return op.slideIndex;
  }
  if (Number.isInteger(op?.fromIndex) && op.fromIndex >= 0 && op.fromIndex < slides.length) {
    return op.fromIndex;
  }
  return -1;
}

function uniqueSlideId(slides, preferred = '') {
  const existing = new Set(slides.map((s) => s.id));
  if (preferred && !existing.has(preferred)) return preferred;
  let n = slides.length + 1;
  while (existing.has(`s-${n}`)) n++;
  return `s-${n}`;
}

/**
 * Apply one patch or an array of patches immutably. NEVER mutates `blueprint`.
 * @returns {{ blueprint: object, changedSlideIds: string[], diffSummary: string, appliedCount: number }}
 */
export function applyBlueprintPatch(blueprint, patchOrPatches) {
  const base = normalizeBlueprint(blueprint);
  const next = cloneBlueprint(base);
  const ops = (Array.isArray(patchOrPatches) ? patchOrPatches : [patchOrPatches]).filter(
    (p) => p && typeof p === 'object' && ALLOWED_PATCH_OPS.has(p.op),
  );

  const summaries = [];
  const changedIds = new Set();
  let appliedCount = 0;

  for (const op of ops) {
    if (op.op === 'setTheme') {
      const resolvedId = THEME_ID_SET.has(op.template)
        ? op.template
        : (typeof op.template === 'string' ? parseTemplateIntent(op.template) : null);
      if (!resolvedId || !THEME_ID_SET.has(resolvedId)) continue;
      const targetTheme = documentTheme(resolvedId);
      if (targetTheme.id !== next.template || op.force) {
        next.template = targetTheme.id;
        summaries.push(`切换主题为「${targetTheme.label}」`);
        appliedCount++;
      }
      continue;
    }

    if (op.op === 'setAudience') {
      if (AUDIENCE_SET.has(op.audience) && op.audience !== next.audience) {
        next.audience = op.audience;
        summaries.push(`调整受众为「${AUDIENCE_LABELS[op.audience]}」`);
        appliedCount++;
      }
      continue;
    }

    if (op.op === 'setDeckMeta') {
      let touched = false;
      if (typeof op.title === 'string' && op.title.trim()) {
        next.title = cleanStr(op.title, 80);
        const cover = next.slides.find((s) => s.layout === 'cover');
        if (cover) {
          cover.title = next.title;
          changedIds.add(cover.id);
        }
        touched = true;
      }
      if (typeof op.subtitle === 'string') {
        next.subtitle = cleanStr(op.subtitle, 160);
        const cover = next.slides.find((s) => s.layout === 'cover');
        if (cover) {
          cover.subtitle = next.subtitle;
          changedIds.add(cover.id);
        }
        touched = true;
      }
      if (op.template && THEME_ID_SET.has(op.template)) {
        next.template = op.template;
        touched = true;
      }
      if (op.audience && AUDIENCE_SET.has(op.audience)) {
        next.audience = op.audience;
        touched = true;
      }
      if (op.preset && PRESET_SET.has(op.preset)) {
        next.preset = op.preset;
        touched = true;
      }
      if (touched) {
        summaries.push('更新文稿元信息');
        appliedCount++;
      }
      continue;
    }

    if (op.op === 'updateSlide') {
      const idx = resolveSlideIndex(next.slides, op);
      if (idx < 0 || !isPlainObject(op.patch)) continue;
      const cleanPatch = {};
      for (const k of Object.keys(op.patch)) {
        if (!FORBIDDEN_OBJ_KEYS.has(k)) cleanPatch[k] = op.patch[k];
      }
      if (!Object.keys(cleanPatch).length) continue;
      const cur = next.slides[idx];
      if (cleanPatch.enabled === false && cur.enabled !== false) {
        const enabledCount = next.slides.filter((s) => s.enabled !== false).length;
        if (enabledCount <= 1) continue; // guard last enabled slide
      }
      const merged = { ...cur, ...cleanPatch, id: cur.id };
      const updated = cleanPatch.layout && cleanPatch.layout !== cur.layout
        ? adaptSlideToLayout(merged, cleanPatch.layout, { chartType: cleanPatch.chart?.type })
        : normalizeSlide(merged, idx);
      next.slides[idx] = updated;
      if (updated.layout === 'cover' && cleanPatch.title) next.title = updated.title;
      if (updated.layout === 'cover' && typeof cleanPatch.subtitle === 'string') next.subtitle = updated.subtitle || '';
      changedIds.add(updated.id);
      summaries.push(`更新第 ${idx + 1} 页「${updated.title}」`);
      appliedCount++;
      continue;
    }

    if (op.op === 'setSlideLayout') {
      const idx = resolveSlideIndex(next.slides, op);
      if (idx < 0 || !LAYOUT_SET.has(op.layout)) continue;
      const cur = next.slides[idx];
      const adapted = adaptSlideToLayout(cur, op.layout, { chartType: op.chartType });
      next.slides[idx] = adapted;
      changedIds.add(adapted.id);
      const chartTag = op.layout === 'chart' && adapted.chart?.type ? `(${adapted.chart.type})` : '';
      summaries.push(`第 ${idx + 1} 页改为${LAYOUT_LABELS[op.layout]}${chartTag}`);
      appliedCount++;
      continue;
    }

    if (op.op === 'toggleSlide') {
      const idx = resolveSlideIndex(next.slides, op);
      if (idx < 0) continue;
      const cur = next.slides[idx];
      const desired = typeof op.enabled === 'boolean' ? op.enabled : !cur.enabled;
      const enabledCount = next.slides.filter((s) => s.enabled !== false).length;
      if (!desired && cur.enabled !== false && enabledCount <= 1) continue; // guard last enabled slide
      if (cur.enabled === desired) continue;
      cur.enabled = desired;
      changedIds.add(cur.id);
      summaries.push(`${desired ? '启用' : '隐藏'}第 ${idx + 1} 页「${cur.title}」`);
      appliedCount++;
      continue;
    }

    if (op.op === 'addSlide') {
      if (!isPlainObject(op.slide)) continue;
      const cleanSlide = {};
      for (const k of Object.keys(op.slide)) {
        if (!FORBIDDEN_OBJ_KEYS.has(k)) cleanSlide[k] = op.slide[k];
      }
      const freshId = uniqueSlideId(next.slides, cleanStr(cleanSlide.id, 48));
      let normalized = normalizeSlide({ ...cleanSlide, id: freshId }, next.slides.length);
      normalized = adaptSlideToLayout(normalized, normalized.layout, { chartType: normalized.chart?.type });
      let insertAt = next.slides.length;
      if (op.afterSlideId) {
        const afterIdx = next.slides.findIndex((s) => s.id === op.afterSlideId);
        if (afterIdx >= 0) insertAt = afterIdx + 1;
      } else if (Number.isInteger(op.index)) {
        insertAt = Math.max(0, Math.min(next.slides.length, op.index));
      } else if (normalized.layout !== 'closing' && next.slides[next.slides.length - 1]?.layout === 'closing') {
        insertAt = next.slides.length - 1;
      }
      next.slides.splice(insertAt, 0, normalized);
      changedIds.add(normalized.id);
      summaries.push(`新增第 ${insertAt + 1} 页「${normalized.title}」`);
      appliedCount++;
      continue;
    }

    if (op.op === 'removeSlide') {
      if (next.slides.length <= 1) continue;
      const idx = resolveSlideIndex(next.slides, op);
      if (idx < 0) continue;
      const target = next.slides[idx];
      const remainingEnabled = next.slides.filter((s, i) => i !== idx && s.enabled !== false).length;
      if (remainingEnabled < 1) continue; // never leave 0 enabled slides
      next.slides.splice(idx, 1);
      changedIds.add(target.id);
      summaries.push(`删除第 ${idx + 1} 页「${target.title}」`);
      appliedCount++;
      continue;
    }

    if (op.op === 'reorderSlide') {
      const from = resolveSlideIndex(next.slides, op);
      if (from < 0) continue;
      let to = from;
      if (Number.isInteger(op.toIndex)) {
        to = Math.max(0, Math.min(next.slides.length - 1, op.toIndex));
      } else if (op.direction === 'up') {
        to = Math.max(0, from - 1);
      } else if (op.direction === 'down') {
        to = Math.min(next.slides.length - 1, from + 1);
      }
      if (to === from) continue;
      const [moved] = next.slides.splice(from, 1);
      next.slides.splice(to, 0, moved);
      changedIds.add(moved.id);
      summaries.push(`将「${moved.title}」移动至第 ${to + 1} 页`);
      appliedCount++;
      continue;
    }

    if (op.op === 'splitSlide') {
      const idx = resolveSlideIndex(next.slides, op);
      if (idx < 0) continue;
      const cur = next.slides[idx];
      const maxPts = Math.max(2, Number(op.maxPoints) || 4);
      if (!Array.isArray(cur.points) || cur.points.length <= maxPts) continue;

      const condenseLimit = Number(op.condenseChars) > 0 ? Math.max(20, Number(op.condenseChars)) : 0;
      const archived = [];
      if (condenseLimit > 0 && codePointLen(cur.title) > 28) {
        archived.push(`原标题：${cur.title}`);
        cur.title = shortenBullet(cur.title, 26);
      }
      const workingPoints = condenseLimit > 0
        ? cur.points.map((p) => {
          const s = shortenBullet(p, condenseLimit);
          if (s !== p) archived.push(p);
          return s;
        })
        : [...cur.points];

      const chunkCount = Math.ceil(workingPoints.length / maxPts);
      const chunkSize = Math.ceil(workingPoints.length / chunkCount);
      const chunks = [];
      for (let off = 0; off < workingPoints.length; off += chunkSize) {
        chunks.push(workingPoints.slice(off, off + chunkSize));
      }
      cur.points = chunks[0];
      if (archived.length) {
        cur.notes = appendNote(cur.notes, `精简前原文：\n${archived.join('\n')}`);
      }

      const nextEnabled = next.slides.slice(idx + 1).find(
        (s) => s.enabled !== false && s.layout !== 'cover' && s.layout !== 'agenda' && s.layout !== 'closing',
      );
      const inserted = [];
      let prevLayout = cur.layout;
      for (let ci = 1; ci < chunks.length; ci++) {
        const isLastChunk = ci === chunks.length - 1;
        const avoid = new Set([prevLayout, isLastChunk ? nextEnabled?.layout : ''].filter(Boolean));
        const altLayout = ['bento', 'pillars', 'compare'].find((l) => !avoid.has(l))
          || (prevLayout === 'pillars' ? 'bento' : 'pillars');
        const contId = uniqueSlideId([...next.slides, ...inserted], `${cur.id}-cont${ci > 1 ? `-${ci}` : ''}`);
        const baseTitle = cur.title.endsWith('（续）') ? cur.title : `${cur.title}（续）`;
        const contTitle = chunks.length > 2
          ? `${cur.title.replace(/（续\d*）$/, '')}（续${ci}）`
          : baseTitle;
        const contBase = {
          ...cloneBlueprint(cur),
          id: contId,
          layout: altLayout,
          title: contTitle,
          points: chunks[ci],
        };
        delete contBase.leftPoints;
        delete contBase.rightPoints;
        let contSlide;
        if (altLayout === 'compare') {
          contSlide = adaptSlideToLayout(contBase, 'compare');
          delete contSlide.points;
        } else {
          contSlide = normalizeSlide(contBase, idx + ci);
        }
        inserted.push(contSlide);
        prevLayout = altLayout;
      }

      next.slides.splice(idx + 1, 0, ...inserted);
      changedIds.add(cur.id);
      for (const s of inserted) changedIds.add(s.id);
      summaries.push(`拆分第 ${idx + 1} 页为 ${chunks.length} 页以降低文字密度`);
      appliedCount++;
      continue;
    }

    if (op.op === 'condenseSlide') {
      const idx = resolveSlideIndex(next.slides, op);
      if (idx < 0) continue;
      const cur = next.slides[idx];
      const maxChars = Math.max(20, Number(op.maxChars) || 42);
      let changed = false;
      const archived = [];

      if (codePointLen(cur.title) > 28) {
        archived.push(`原标题：${cur.title}`);
        cur.title = shortenBullet(cur.title, 26);
        changed = true;
      }
      if (Array.isArray(cur.points) && cur.points.length) {
        const totalChars = cur.points.reduce((sum, p) => sum + codePointLen(p), 0);
        const minFloor = cur.points.length > 10 ? Math.max(12, Math.floor(200 / cur.points.length)) : 20;
        const targetBudget = cur.points.length > 10 ? 200 : 175;
        const perPointLimit = totalChars > 190
          ? Math.min(maxChars, Math.floor(targetBudget / cur.points.length))
          : maxChars;
        const effectiveLimit = Math.max(minFloor, perPointLimit);
        const nextPoints = cur.points.map((p) => {
          const s = shortenBullet(p, effectiveLimit);
          if (s !== p) {
            archived.push(p);
            changed = true;
          }
          return s;
        });
        cur.points = nextPoints;
      }
      if (Array.isArray(cur.leftPoints)) {
        cur.leftPoints = cur.leftPoints.map((p) => {
          const s = shortenBullet(p, maxChars);
          if (s !== p) { archived.push(p); changed = true; }
          return s;
        });
      }
      if (Array.isArray(cur.rightPoints)) {
        cur.rightPoints = cur.rightPoints.map((p) => {
          const s = shortenBullet(p, maxChars);
          if (s !== p) { archived.push(p); changed = true; }
          return s;
        });
      }
      if (Array.isArray(cur.milestones)) {
        cur.milestones = cur.milestones.map((m) => {
          const detail = shortenBullet(m.detail, maxChars);
          if (detail !== m.detail) { archived.push(`${m.phase} ${m.title}：${m.detail}`); changed = true; }
          return { ...m, detail };
        });
      }
      if (changed) {
        if (archived.length) {
          cur.notes = appendNote(cur.notes, `精简前原文：\n${archived.join('\n')}`);
        }
        changedIds.add(cur.id);
        summaries.push(`精简第 ${idx + 1} 页文字表述并保留原文至备注`);
        appliedCount++;
      }
      continue;
    }

    if (op.op === 'convertTableToChart') {
      const idx = resolveSlideIndex(next.slides, op);
      if (idx < 0) continue;
      const cur = next.slides[idx];
      if (!cur.table?.headers?.length || !cur.table?.rows?.length) continue;
      const chart = extractChartFromTable(cur.table.headers, cur.table.rows, op.chartType);
      if (!chart) continue;
      const tsv = tableToNoteTsv(cur.table);
      const kpis = extractKpisFromTableData(cur.table.headers, cur.table.rows, cur.title);
      const insights = kpis.slice(0, 3).map((k) => `${k.label}：${k.value}${k.delta ? `（${k.delta}）` : ''}`);
      cur.layout = 'chart';
      cur.eyebrow = '数据图表 · CHART';
      cur.chart = chart;
      if (insights.length && !cur.points?.length) cur.points = insights;
      cur.notes = appendNote(cur.notes, `原始表格数据：\n${tsv}`);
      changedIds.add(cur.id);
      summaries.push(`第 ${idx + 1} 页表格转为原生${chart.type}图表`);
      appliedCount++;
      continue;
    }

    if (op.op === 'attachImage') {
      const imagePath = cleanImageRef(op.imagePath);
      if (!imagePath) continue;
      const isData = isImageDataUrl(imagePath);
      const caption = cleanStr(op.imageCaption || op.caption, 120);
      const fileName = isData
        ? (caption || 'embedded-image.png')
        : (imagePath.split(/[/\\]/).pop() || 'image.png');
      if (!isData && !next.sourceFiles.some((f) => f.path === imagePath)) {
        next.sourceFiles.push({ path: imagePath, name: fileName, kind: 'image' });
      }
      let idx = resolveSlideIndex(next.slides, op);
      if (idx < 0 && op.mode !== 'insert') {
        idx = next.slides.findIndex((s) => s.layout === 'hero-image');
      }
      if (idx >= 0) {
        const cur = next.slides[idx];
        cur.imagePath = imagePath;
        delete cur.imageDataUrl;
        if (caption) cur.imageCaption = caption;
        if (cur.layout !== 'cover' && cur.layout !== 'hero-image') {
          cur.layout = 'hero-image';
        }
        cur.sourceRefs = dedupeStrings([...(cur.sourceRefs || []), fileName], 16, 120);
        changedIds.add(cur.id);
        summaries.push(`更新第 ${idx + 1} 页视觉配图「${caption || fileName}」`);
      } else {
        const freshId = uniqueSlideId(next.slides, 's-img');
        const newSlide = normalizeSlide({
          id: freshId,
          enabled: true,
          layout: 'hero-image',
          eyebrow: '视觉呈现 · VISUAL',
          title: caption || stemOfName(fileName),
          imagePath,
          imageCaption: caption || stemOfName(fileName),
          sourceRefs: [fileName],
          notes: `视觉配图来源：${fileName}`,
        }, next.slides.length);
        const insertAt = next.slides[next.slides.length - 1]?.layout === 'closing'
          ? next.slides.length - 1
          : next.slides.length;
        next.slides.splice(insertAt, 0, newSlide);
        changedIds.add(newSlide.id);
        summaries.push(`插入视觉大图页「${newSlide.title}」`);
      }
      appliedCount++;
      continue;
    }

    if (op.op === 'appendSlides') {
      const incoming = Array.isArray(op.slides) ? op.slides : [];
      if (!incoming.length) continue;
      const insertBase = next.slides[next.slides.length - 1]?.layout === 'closing'
        ? next.slides.length - 1
        : next.slides.length;
      let cursor = insertBase;
      for (const rawSlide of incoming) {
        if (!isPlainObject(rawSlide)) continue;
        const freshId = uniqueSlideId(next.slides, cleanStr(rawSlide.id, 48));
        const norm = adaptSlideToLayout(
          normalizeSlide({ ...rawSlide, id: freshId }, cursor),
          LAYOUT_SET.has(rawSlide.layout) ? rawSlide.layout : inferLayoutFromPayload(rawSlide),
          { chartType: rawSlide.chart?.type },
        );
        next.slides.splice(cursor++, 0, norm);
        changedIds.add(norm.id);
      }
      if (cursor > insertBase) {
        for (const sf of Array.isArray(op.sourceFiles) ? op.sourceFiles : []) {
          if (!sf || typeof sf !== 'object') continue;
          const isData = isImageDataUrl(sf.path);
          const p = isData ? '' : cleanStr(sf.path, 1024);
          const name = cleanStr(sf.name, 200) || (p ? p.split(/[/\\]/).pop() : '');
          const kind = cleanStr(sf.kind, 24) || 'other';
          if ((p || name) && !next.sourceFiles.some((f) => (p ? f.path === p : f.name === name))) {
            next.sourceFiles.push({ path: p, name: name || 'source', kind });
          }
        }
        summaries.push(`追加 ${cursor - insertBase} 页幻灯片`);
        appliedCount++;
      }
    }
  }

  if (appliedCount > 0) {
    next.revision = (base.revision || 1) + 1;
  }

  return {
    blueprint: next,
    changedSlideIds: [...changedIds],
    diffSummary: summaries.join('、'),
    appliedCount,
  };
}

/**
 * Pure in-memory blueprint history stack with bounded depth and deep-cloned snapshots.
 */
export function createBlueprintHistory(initialBlueprint, maxDepth = 30) {
  let curr = normalizeBlueprint(initialBlueprint);
  const stack = [];
  const cap = Math.max(1, Number(maxDepth) || 30);

  return {
    current() {
      const snap = cloneBlueprint(curr);
      snap.canUndo = stack.length > 0;
      return snap;
    },
    commit(nextBlueprint) {
      stack.push(cloneBlueprint(curr));
      if (stack.length > cap) stack.shift();
      curr = normalizeBlueprint({ ...nextBlueprint, canUndo: true });
      return this.current();
    },
    undo() {
      if (!stack.length) return null;
      curr = stack.pop();
      return this.current();
    },
    canUndo() {
      return stack.length > 0;
    },
    size() {
      return stack.length;
    },
  };
}

// ---------------------------------------------------------------------------
// Compound CN/EN Natural-Language Patch Parser
// ---------------------------------------------------------------------------

const CN_NUM_MAP = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

function parseChineseNumeral(str) {
  const s = String(str ?? '').trim();
  if (/^\d+$/.test(s)) return Number(s);
  if (s === '十') return 10;
  if (s.includes('十')) {
    const [tens, ones] = s.split('十');
    const t = tens ? (CN_NUM_MAP[tens] ?? 0) : 1;
    const o = ones ? (CN_NUM_MAP[ones] ?? 0) : 0;
    return t * 10 + o;
  }
  return CN_NUM_MAP[s] ?? null;
}

const QUOTED_SEGMENT_RE = /「[^」]*」|“[^”]*”|"[^"]*"|《[^》]*》|(?<![A-Za-z0-9])'[^']*'/g;
const TRANSITION_VERB_RE = /(?:改为|改成|换成|切换为|变为|转为|变成|修改为|设为|\bto\b)/i;

function maskQuotedSegments(text) {
  const placeholders = [];
  const masked = String(text ?? '').replace(QUOTED_SEGMENT_RE, (match) => {
    const token = `__Q${placeholders.length}__`;
    placeholders.push(match);
    return token;
  });
  return {
    masked,
    restore: (s) => String(s ?? '').replace(/__Q(\d+)__/g, (_, i) => placeholders[Number(i)] || ''),
  };
}

function stripQuotedSegments(clause) {
  return String(clause ?? '').replace(QUOTED_SEGMENT_RE, ' ').replace(/\s+/g, ' ').trim();
}

function splitInstructionClauses(rawText) {
  const text = String(rawText ?? '').trim();
  if (!text) return [];
  const { masked, restore } = maskQuotedSegments(text);
  const parts = masked
    .split(/[，,；;。\n]+|\s*(?:并且|同时|然后|顺便|另外)\s*|\s+(?:and|then|also)\s+/i)
    .map((p) => restore(p).trim())
    .filter(Boolean);
  return parts;
}

function extractQuotedText(clause) {
  const m = /「([^」]+)」|“([^”]+)”|"([^"]+)"|《([^》]+)》|(?<![A-Za-z0-9])'([^']+)'/.exec(String(clause ?? ''));
  return m ? (m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5] ?? '').trim() : '';
}

function parseSlideRefIndex(clause, slides) {
  if (!Array.isArray(slides) || !slides.length) return { status: 'none' };
  const clean = stripQuotedSegments(clause);

  // 1. Explicit numeric / Chinese-numeral page refs FIRST (takes priority over named aliases!)
  const arabic = /第\s*([+-]?\d+(?:\.\d+)?)\s*[页张]|\b(?:slide|page|p)\s*#?\s*([+-]?\d+(?:\.\d+)?)\b/i.exec(clean);
  if (arabic) {
    const num = Number(arabic[1] ?? arabic[2]);
    if (Number.isInteger(num) && num >= 1 && num <= slides.length) return { status: 'found', index: num - 1 };
    return { status: 'out_of_range' };
  }
  if (/第\s*负\s*[零一二三四五六七八九十两百千万点]+\s*[页张]/.test(clean)) {
    return { status: 'out_of_range' };
  }
  if (/第\s*[零一二三四五六七八九十两]+点[零一二三四五六七八九]+\s*[页张]/.test(clean)) {
    return { status: 'out_of_range' };
  }
  const cn = /第\s*([零一二三四五六七八九十两百]{1,4})\s*[页张]/.exec(clean);
  if (cn) {
    const num = parseChineseNumeral(cn[1]);
    if (num != null && Number.isInteger(num) && num >= 1 && num <= slides.length) {
      return { status: 'found', index: num - 1 };
    }
    return { status: 'out_of_range' };
  }

  // 2. Named layout aliases ONLY in the subject portion BEFORE target transition verbs
  const subject = clean.split(TRANSITION_VERB_RE)[0] || clean;
  if (/封面|首页|\bcover\b/i.test(subject)) return { status: 'found', index: 0 };
  if (/最后一[页张]|末页|尾页|结尾页?|致谢页?|\b(?:last\s+slide|closing)\b/i.test(subject)) {
    return { status: 'found', index: slides.length - 1 };
  }
  if (/目录页?|\bagenda\b/i.test(subject)) {
    const idx = slides.findIndex((s) => s.layout === 'agenda');
    if (idx >= 0) return { status: 'found', index: idx };
    return { status: 'out_of_range' };
  }
  return { status: 'none' };
}

function detectTargetLayoutAndChart(clause) {
  if (/柱状图|条形图|\bbar(?:\s+chart)?\b/i.test(clause)) return { layout: 'chart', chartType: 'bar' };
  if (/折线图|曲线图|趋势图|\bline(?:\s+chart)?\b/i.test(clause)) return { layout: 'chart', chartType: 'line' };
  if (/环形图|甜甜圈图|\bdoughnut(?:\s+chart)?\b|\bdonut(?:\s+chart)?\b/i.test(clause)) return { layout: 'chart', chartType: 'doughnut' };
  if (/饼图|扇形图|\bpie(?:\s+chart)?\b/i.test(clause)) return { layout: 'chart', chartType: 'pie' };
  if (/图表|\bchart\b/i.test(clause)) return { layout: 'chart', chartType: 'bar' };
  if (/左右对比|对比布局|对比页|对比|\bcompare\b|\bvs\b/i.test(clause)) return { layout: 'compare' };
  if (/时间轴|路线图|里程碑|\btimeline\b|\broadmap\b/i.test(clause)) return { layout: 'timeline' };
  if (/kpi|指标墙|数据卡|关键指标/i.test(clause)) return { layout: 'kpi-wall' };
  if (/三栏|支柱|\bpillars?\b/i.test(clause)) return { layout: 'pillars' };
  if (/bento|卡片网格|卡片布局/i.test(clause)) return { layout: 'bento' };
  if (/表格|\btable\b/i.test(clause)) return { layout: 'table' };
  if (/视觉大图|大图|\bhero[-\s]?image\b/i.test(clause)) return { layout: 'hero-image' };
  if (/目录|\bagenda\b/i.test(clause)) return { layout: 'agenda' };
  if (/结尾|致谢|\bclosing\b/i.test(clause)) return { layout: 'closing' };
  return null;
}

function buildStarterSlideFromTopic(topic, clause) {
  const cleanTopic = cleanStr(topic, 48) || '新增内容页';
  const detected = detectTargetLayoutAndChart(`${cleanTopic} ${clause}`);
  const layout = detected?.layout || (TIMELINE_TITLE_RE.test(cleanTopic) ? 'timeline' : COMPARE_TITLE_RE.test(cleanTopic) ? 'compare' : 'pillars');

  if (layout === 'timeline') {
    return {
      layout: 'timeline',
      eyebrow: '推进路线 · TIMELINE',
      title: cleanTopic,
      milestones: [
        { phase: '阶段一', title: '目标对齐与启动', detail: '确认核心范围、责任分工与验收基线' },
        { phase: '阶段二', title: '关键能力交付', detail: '完成主体功能落地与端到端联调验证' },
        { phase: '阶段三', title: '上线推广与复盘', detail: '监控关键指标并沉淀标准化运营方案' },
      ],
    };
  }
  if (layout === 'compare') {
    return {
      layout: 'compare',
      eyebrow: '关键对比 · COMPARE',
      title: cleanTopic,
      leftTitle: '现状 / 方案 A',
      leftPoints: ['依赖人工处理，响应周期较长', '信息分散在多份本地文件中'],
      rightTitle: '目标 / 方案 B',
      rightPoints: ['自动化端侧融合，分钟级出稿', '统一结构化追溯，一键复用'],
    };
  }
  if (layout === 'kpi-wall') {
    return {
      layout: 'kpi-wall',
      eyebrow: '核心指标 · KPI',
      title: cleanTopic,
      kpis: [
        { label: '核心达成率', value: '96.5%', delta: '+12.4%' },
        { label: '效率提升', value: '3.2x', delta: '提速显著' },
        { label: '满意度评分', value: '4.8 / 5', delta: '+0.4' },
      ],
    };
  }
  if (layout === 'chart') {
    return {
      layout: 'chart',
      eyebrow: '数据图表 · CHART',
      title: cleanTopic,
      chart: {
        type: detected?.chartType || 'bar',
        categories: ['Q1', 'Q2', 'Q3', 'Q4'],
        series: [{ name: cleanTopic, values: [120, 155, 192, 238] }],
      },
    };
  }
  return {
    layout,
    eyebrow: '核心要点 · INSIGHTS',
    title: cleanTopic,
    points: [
      `${cleanTopic}核心目标：明确关键业务抓手与量化结果`,
      '落地执行路径：分阶段推进并设立里程碑验收机制',
      '风险管控措施：提前识别瓶颈并准备降级预案',
    ],
  };
}

/**
 * Deterministic compound CN/EN natural-language patch parser.
 * Resolves all slideId references against the current blueprint up front.
 */
export function parseBlueprintInstruction(instruction, blueprint) {
  const bp = normalizeBlueprint(blueprint);
  const slides = bp.slides;
  const clauses = splitInstructionClauses(instruction);
  const patches = [];

  for (const rawClause of clauses) {
    const clause = rawClause.replace(/^(?:并|再|请|帮我|帮忙|麻烦)\s*/, '').trim();
    if (!clause) continue;

    // 1. Add slide ("加一页执行路线图", "新增一页核心KPI", "add a roadmap slide")
    const addCn = /^(?:新?增|添?加|插入|补一?|再来)(?:一[页张]|个)?(?:关于)?(.+?)(?:页|幻灯片)?$/.exec(clause);
    const addEn = /^add\s+(?:a\s+|an\s+|new\s+)?(.+?)(?:\s+slide)?$/i.exec(clause);
    if (addCn || addEn) {
      const quoted = extractQuotedText(clause);
      const rawTopic = quoted || (addCn ? addCn[1] : addEn[1]).replace(/^[「“"《']|[」”"》']$/g, '').trim();
      patches.push({ op: 'addSlide', slide: buildStarterSlideFromTopic(rawTopic, clause) });
      continue;
    }

    const unquoted = stripQuotedSegments(clause);
    const { masked, restore } = maskQuotedSegments(clause);

    // Resolve slide reference once on quote-stripped text; abort clause immediately if out of range
    const slideRef = parseSlideRefIndex(unquoted, slides);
    if (slideRef.status === 'out_of_range') continue;

    // 2. Add bullet point ("第2页加一条：强化离线安全") — matches strictly outside quoted text
    const addBullet = /(?:加一条|新增一条|补充一条|添加要点|增加要点)[：:]\s*(.+)$/.exec(masked);
    if (addBullet && /(?:加一条|新增一条|补充一条|添加要点|增加要点)[：:]/.test(unquoted)) {
      const prefixRef = parseSlideRefIndex(restore(masked.slice(0, addBullet.index)), slides);
      if (prefixRef.status === 'out_of_range') continue;
      if (prefixRef.status === 'found') {
        const cur = slides[prefixRef.index];
        const bulletText = restore(addBullet[1]).trim();
        if (bulletText) {
          const nextPoints = [...(cur.points || []), bulletText];
          patches.push({ op: 'updateSlide', slideId: cur.id, patch: { points: nextPoints } });
          continue;
        }
      }
    }

    // 3. Title / Subtitle update — evaluated BEFORE delete/toggle/reorder so verbs inside titles never hijack!
    const isSubtitleEdit = /副标题|\bsubtitle\b/i.test(unquoted) && /(?:改为|改成|换成|修改为|设为|\bto\b)/i.test(unquoted);
    if (isSubtitleEdit) {
      const targetIdx = slideRef.status === 'found' ? slideRef.index : 0;
      const verbMatch = /(?:改为|改成|换成|修改为|设为|\bto\b)[：:\s]*(.+)$/i.exec(masked);
      const afterVerb = verbMatch ? restore(verbMatch[1]).trim() : '';
      const quoted = extractQuotedText(afterVerb);
      const newSub = (quoted || afterVerb.replace(/^[「“"《']|[」”"》']$/g, '')).trim();
      if (newSub) {
        patches.push({ op: 'updateSlide', slideId: slides[targetIdx].id, patch: { subtitle: newSub } });
        continue;
      }
    }
    const isTitleEdit = /(?:标题|\brename\b|\btitle\b)/i.test(unquoted) && /(?:改为|改成|换成|修改为|设为|\bto\b)/i.test(unquoted);
    if (isTitleEdit) {
      const targetIdx = slideRef.status === 'found' ? slideRef.index : 0;
      const verbMatch = /(?:改为|改成|换成|修改为|设为|\bto\b)[：:\s]*(.+)$/i.exec(masked);
      const afterVerb = verbMatch ? restore(verbMatch[1]).trim() : '';
      const quoted = extractQuotedText(afterVerb);
      const newTitle = (quoted || afterVerb.replace(/^[「“"《']|[」”"》']$/g, '')).trim();
      if (newTitle) {
        patches.push({ op: 'updateSlide', slideId: slides[targetIdx].id, patch: { title: newTitle } });
        continue;
      }
    }

    // 4. Reorder ("把第5页移到第2页", "第4页上移", "move slide 5 to 2")
    const moveTwo = /(?:把|将)?第?\s*([+-]?\d+(?:\.\d+)?|[零一二三四五六七八九十两]{1,3})\s*[页张]?(?:移到|移动到|调到|挪到|放到)第?\s*([+-]?\d+(?:\.\d+)?|[零一二三四五六七八九十两]{1,3})\s*[页张]?/.exec(unquoted)
      || /\bmove\s+(?:slide|page)\s*#?\s*([+-]?\d+(?:\.\d+)?)\s+to\s+(?:slide|page\s*)?#?\s*([+-]?\d+(?:\.\d+)?)\b/i.exec(unquoted);
    if (moveTwo) {
      const fromNum = parseChineseNumeral(moveTwo[1]);
      const toNum = parseChineseNumeral(moveTwo[2]);
      if (
        Number.isInteger(fromNum) &&
        Number.isInteger(toNum) &&
        fromNum >= 1 &&
        fromNum <= slides.length &&
        toNum >= 1 &&
        toNum <= slides.length
      ) {
        patches.push({ op: 'reorderSlide', slideId: slides[fromNum - 1].id, toIndex: toNum - 1 });
      }
      continue;
    }
    if (/上移|往前移|\bmove\s+up\b/i.test(unquoted)) {
      if (slideRef.status === 'found') {
        patches.push({ op: 'reorderSlide', slideId: slides[slideRef.index].id, direction: 'up' });
        continue;
      }
    }
    if (/下移|往后移|\bmove\s+down\b/i.test(unquoted)) {
      if (slideRef.status === 'found') {
        patches.push({ op: 'reorderSlide', slideId: slides[slideRef.index].id, direction: 'down' });
        continue;
      }
    }

    // 5. Delete / Remove slide
    if (/(?:删除|删掉|去掉|移除)|\b(?:delete|remove)\s+(?:slide|page)\b/i.test(unquoted)) {
      if (slideRef.status === 'found') {
        patches.push({ op: 'removeSlide', slideId: slides[slideRef.index].id });
        continue;
      }
    }

    // 6. Disable / Hide / Enable / Restore slide
    if (/(?:隐藏|禁用|停用|跳过|\bdisable\b|\bhide\b)/i.test(unquoted)) {
      if (slideRef.status === 'found') {
        patches.push({ op: 'toggleSlide', slideId: slides[slideRef.index].id, enabled: false });
        continue;
      }
    }
    if (/(?:恢复|启用|显示|开启|\benable\b|\bshow\b)/i.test(unquoted)) {
      if (slideRef.status === 'found') {
        patches.push({ op: 'toggleSlide', slideId: slides[slideRef.index].id, enabled: true });
        continue;
      }
    }

    // 7. Condense / shorten text
    if (/(?:精简|压缩|缩短|简练)(?:要点|文字|内容|表述)?|\bcondense\b|\bshorten\b/i.test(unquoted)) {
      if (slideRef.status === 'found') {
        patches.push({ op: 'condenseSlide', slideId: slides[slideRef.index].id });
      } else {
        // Condense all non-cover/closing content slides with points
        for (const s of slides) {
          if (s.enabled !== false && s.points?.length) {
            patches.push({ op: 'condenseSlide', slideId: s.id });
          }
        }
      }
      continue;
    }

    // 8. Audience switch ("改成高管汇报风格", "切换为路演风格", "改成详细版")
    if (/(?:高管|汇报模式|汇报风格|决策版|\bexecutive\b)/i.test(unquoted)) {
      patches.push({ op: 'setAudience', audience: 'executive' });
      continue;
    }
    if (/(?:路演|融资|投资人|推介|\bpitch\b)/i.test(unquoted)) {
      patches.push({ op: 'setAudience', audience: 'pitch' });
      continue;
    }
    if (/(?:详细版|详尽|深度版|\bdetailed\b)/i.test(unquoted)) {
      patches.push({ op: 'setAudience', audience: 'detailed' });
      continue;
    }

    // 9. Layout / Chart switch on a specific slide (prefer target portion after transition verb)
    const transParts = unquoted.split(TRANSITION_VERB_RE);
    const targetPhrase = transParts.length > 1 ? transParts.slice(1).join(' ') : unquoted;
    const targetLayout = detectTargetLayoutAndChart(targetPhrase) || detectTargetLayoutAndChart(unquoted);
    const refIdx = slideRef.status === 'found' ? slideRef.index : -1;
    if (targetLayout && (refIdx >= 0 || /(?:改成|改为|换成|切换为|转为|变成|变为|\bchange\b|\bswitch\b|\bconvert\b)/i.test(unquoted))) {
      let idx = refIdx;
      if (idx < 0 && targetLayout.layout === 'chart') {
        idx = slides.findIndex((s) => s.layout === 'table' || s.layout === 'chart');
      }
      if (idx >= 0) {
        const cur = slides[idx];
        if (targetLayout.layout === 'chart' && cur.layout === 'table' && cur.table?.headers?.length) {
          patches.push({ op: 'convertTableToChart', slideId: cur.id, chartType: targetLayout.chartType });
        } else {
          patches.push({
            op: 'setSlideLayout',
            slideId: cur.id,
            layout: targetLayout.layout,
            ...(targetLayout.chartType ? { chartType: targetLayout.chartType } : {}),
          });
        }
        continue;
      }
    }

    // 10. Theme switch ("换成暗黑科技风", "切换极光紫蓝模板", "change theme to aurora")
    const tpl = parseTemplateIntent(unquoted);
    if (tpl && /(?:换|切|改|用|模板|主题|风格|配色|\btheme\b|\btemplate\b|\bstyle\b)/i.test(unquoted)) {
      patches.push({ op: 'setTheme', template: tpl });
      continue;
    }
    // Also accept bare theme switch when the clause is specifically naming a theme
    if (tpl && codePointLen(unquoted) <= 16) {
      patches.push({ op: 'setTheme', template: tpl });
      continue;
    }
  }

  return patches;
}

export const parseNlPatchInstruction = parseBlueprintInstruction;

// ---------------------------------------------------------------------------
// 9B LLM JSON Patch Prompt Builder & Tolerant Response Parser
// ---------------------------------------------------------------------------

export function stripThinkBlocks(raw) {
  const s = String(raw ?? '');
  if (!s) return '';
  let cleaned = s.replace(/<think>[\s\S]*?<\/think>/gi, '');
  if (/<\/think>/i.test(cleaned)) {
    cleaned = cleaned.replace(/^[\s\S]*<\/think>/i, '');
  }
  if (/<think>/i.test(cleaned)) {
    cleaned = cleaned.replace(/<think>[\s\S]*$/i, '');
  }
  return cleaned.trim();
}

function scanAllBalancedJsonValues(source, maxResults = 64) {
  if (!source) return [];
  const results = [];
  const stack = [];
  const deferredSpans = [];
  let openObj = 0;
  let openArr = 0;
  let inStr = false;
  let esc = false;

  const tryParseSpan = (start, end) => {
    if (results.length >= maxResults) return false;
    try {
      results.push(JSON.parse(source.slice(start, end)));
      return true;
    } catch {
      return false;
    }
  };

  const recordDeferred = (start, end) => {
    while (deferredSpans.length && deferredSpans[deferredSpans.length - 1].start >= start) {
      deferredSpans.pop();
    }
    if (deferredSpans.length < maxResults * 4) {
      deferredSpans.push({ start, end });
    }
  };

  const flushDeferred = () => {
    for (let k = 0; k < deferredSpans.length && results.length < maxResults; k++) {
      tryParseSpan(deferredSpans[k].start, deferredSpans[k].end);
    }
    deferredSpans.length = 0;
  };

  for (let i = 0; i < source.length && results.length < maxResults; i++) {
    const c = source[i];
    if (inStr) {
      if (esc) {
        esc = false;
      } else if (c === '\\') {
        esc = true;
      } else if (c === '"') {
        inStr = false;
      } else if (c === '\n' || c === '\r') {
        // RFC 8259 forbids raw newlines in JSON strings; recover cleanly from unclosed prose quotes
        inStr = false;
      }
      continue;
    }

    if (c === '"') {
      if (stack.length > 0) inStr = true;
      continue;
    }
    if (c === '{') {
      stack.push({ ch: '{', pos: i });
      openObj++;
    } else if (c === '[') {
      stack.push({ ch: '[', pos: i });
      openArr++;
    } else if (c === '}' || c === ']') {
      const want = c === '}' ? '{' : '[';
      if (want === '{' ? openObj === 0 : openArr === 0) continue;
      let open = null;
      while (stack.length > 0) {
        const top = stack.pop();
        if (top.ch === '{') openObj--;
        else openArr--;
        if (top.ch === want) {
          open = top;
          break;
        }
      }
      if (!open) continue;
      if (stack.length === 0) {
        if (tryParseSpan(open.pos, i + 1)) {
          deferredSpans.length = 0;
        } else {
          flushDeferred();
        }
      } else {
        recordDeferred(open.pos, i + 1);
      }
    }
  }

  if (deferredSpans.length && results.length < maxResults) {
    flushDeferred();
  }
  return results;
}

function extractJsonCandidates(raw) {
  const text = stripThinkBlocks(raw);
  if (!text) return [];

  try {
    return [JSON.parse(text)];
  } catch { /* collect fence + full-text balanced candidates below */ }

  const candidates = [];
  const jsonFences = [];
  const otherFences = [];
  const fenceRe = /(`{3,})([^\n`]*)\n?([\s\S]*?)\1/g;
  let m;
  while ((m = fenceRe.exec(text)) !== null) {
    const lang = String(m[2] || '').trim().toLowerCase();
    const body = String(m[3] || '').trim();
    if (!body) continue;
    if (lang === 'json' || lang === 'jsonc') jsonFences.push(body);
    else otherFences.push(body);
  }

  // 1. Strict JSON.parse on json/jsonc fences first (never sub-scan truncated fence fragments)
  for (const block of jsonFences) {
    try {
      candidates.push(JSON.parse(block));
    } catch { /* fall through to string-aware full-text scanner */ }
  }

  // 2. Full-text string-aware O(N) scan (handles nested backticks, prose [1], unfenced JSON)
  for (const val of scanAllBalancedJsonValues(text)) {
    candidates.push(val);
  }

  // 3. Strict JSON.parse on non-json fences as final fallback
  for (const block of otherFences) {
    try {
      candidates.push(JSON.parse(block));
    } catch { /* ignore */ }
  }

  return candidates;
}

function scoreJsonCandidate(val) {
  if (isPlainObject(val)) {
    if (
      Array.isArray(val.patches) ||
      Array.isArray(val.refinements) ||
      typeof val.op === 'string' ||
      isPlainObject(val.patch) ||
      (typeof val.title === 'string' && Array.isArray(val.slides))
    ) {
      return 3;
    }
    return 1;
  }
  if (Array.isArray(val) && val.some((item) => isPlainObject(item))) {
    return 2;
  }
  return 0;
}

export function extractFirstJsonValue(raw) {
  const candidates = extractJsonCandidates(raw);
  if (!candidates.length) return null;
  let best = candidates[0];
  let bestScore = scoreJsonCandidate(best);
  for (let i = 1; i < candidates.length; i++) {
    const s = scoreJsonCandidate(candidates[i]);
    if (s > bestScore) {
      best = candidates[i];
      bestScore = s;
    }
  }
  return best;
}

export function buildBlueprintPatchPrompt(blueprint, instruction) {
  const bp = normalizeBlueprint(blueprint);
  const themeIds = DOCUMENT_THEMES.map((t) => t.id).join('|');
  const layoutIds = SLIDE_LAYOUTS.join('|');
  const system = [
    '你是 PPT 蓝图编辑引擎。严格输出合法 JSON，禁止输出多余解释。',
    '输出格式：{"patches":[...]}。',
    '允许的 op：setTheme, setAudience, setDeckMeta, updateSlide, setSlideLayout, toggleSlide, addSlide, removeSlide, reorderSlide, splitSlide, condenseSlide, convertTableToChart。',
    `可用 theme：${themeIds}。`,
    `可用 layout：${layoutIds}；chartType：bar|line|pie|doughnut；audience：executive|pitch|detailed。`,
  ].join('\n');

  const slideLines = bp.slides.map((s, idx) => {
    const meta = s.points?.length
      ? `要点${s.points.length}条`
      : s.kpis?.length
        ? `KPI ${s.kpis.length}项`
        : s.chart
          ? `图表(${s.chart.type})`
          : s.table
            ? `表格${s.table.rows.length}行`
            : s.milestones?.length
              ? `里程碑${s.milestones.length}项`
              : '';
    return `#${idx + 1} id=${s.id} [${s.layout}]${s.enabled === false ? '(隐藏)' : ''} 标题=${s.title} ${meta}`.trim();
  });

  const prompt = sliceCodePoints([
    `当前文稿：「${bp.title}」 主题=${bp.template} 受众=${bp.audience}`,
    '当前页列表：',
    ...slideLines,
    '',
    `用户修改指令：${cleanStr(instruction, 400)}`,
    '请仅返回 JSON：{"patches":[...]}',
  ].join('\n'), 2200);

  return { system, prompt };
}

const LLM_ALLOWED_SLIDE_FIELDS = new Set([
  'layout',
  'eyebrow',
  'title',
  'subtitle',
  'points',
  'leftTitle',
  'leftPoints',
  'rightTitle',
  'rightPoints',
  'kpis',
  'milestones',
  'chart',
  'table',
  'imageCaption',
  'sourceRefs',
  'notes',
  'enabled',
]);

function stripForbiddenDeep(val) {
  if (Array.isArray(val)) return val.map(stripForbiddenDeep);
  if (isPlainObject(val)) {
    const out = {};
    for (const k of Object.keys(val)) {
      if (FORBIDDEN_OBJ_KEYS.has(k)) continue;
      out[k] = stripForbiddenDeep(val[k]);
    }
    return out;
  }
  return val;
}

function sanitizeLlmSlideFields(rawObj) {
  if (!isPlainObject(rawObj)) return null;
  const out = {};
  for (const key of Object.keys(rawObj)) {
    if (FORBIDDEN_OBJ_KEYS.has(key) || !LLM_ALLOWED_SLIDE_FIELDS.has(key)) continue;
    if (key === 'layout' && !LAYOUT_SET.has(rawObj[key])) continue;
    out[key] = stripForbiddenDeep(rawObj[key]);
  }
  return out;
}

function sanitizeLlmPatchItem(item, bp) {
  if (!isPlainObject(item)) return null;
  const op = String(item.op || '').trim();
  if (!ALLOWED_PATCH_OPS.has(op)) return null;

  const slides = bp.slides || [];
  const resolveRef = (raw) => {
    if (typeof raw.slideId === 'string' && slides.some((s) => s.id === raw.slideId)) {
      return { slideId: raw.slideId };
    }
    if (Number.isInteger(raw.slideIndex) && raw.slideIndex >= 0 && raw.slideIndex < slides.length) {
      return { slideId: slides[raw.slideIndex].id };
    }
    if (Number.isInteger(raw.slideNumber) && raw.slideNumber >= 1 && raw.slideNumber <= slides.length) {
      return { slideId: slides[raw.slideNumber - 1].id };
    }
    return {};
  };

  if (op === 'setTheme') {
    const id = THEME_ID_SET.has(item.template) ? item.template : parseTemplateIntent(item.template);
    return id ? { op, template: id } : null;
  }
  if (op === 'setAudience') {
    return AUDIENCE_SET.has(item.audience) ? { op, audience: item.audience } : null;
  }
  if (op === 'setDeckMeta') {
    const out = { op };
    if (typeof item.title === 'string' && item.title.trim()) out.title = cleanStr(item.title, 80);
    if (typeof item.subtitle === 'string') out.subtitle = cleanStr(item.subtitle, 160);
    if (THEME_ID_SET.has(item.template)) out.template = item.template;
    if (AUDIENCE_SET.has(item.audience)) out.audience = item.audience;
    return Object.keys(out).length > 1 ? out : null;
  }
  if (op === 'setSlideLayout') {
    const ref = resolveRef(item);
    if (!ref.slideId || !LAYOUT_SET.has(item.layout)) return null;
    return {
      op,
      ...ref,
      layout: item.layout,
      ...(CHART_TYPE_SET.has(item.chartType) ? { chartType: item.chartType } : {}),
    };
  }
  if (op === 'updateSlide') {
    const ref = resolveRef(item);
    if (!ref.slideId || !isPlainObject(item.patch)) return null;
    const safePatch = sanitizeLlmSlideFields(item.patch);
    if (!safePatch || !Object.keys(safePatch).length) return null;
    return { op, ...ref, patch: safePatch };
  }
  if (op === 'toggleSlide') {
    const ref = resolveRef(item);
    if (!ref.slideId) return null;
    return { op, ...ref, ...(typeof item.enabled === 'boolean' ? { enabled: item.enabled } : {}) };
  }
  if (op === 'removeSlide' || op === 'splitSlide' || op === 'condenseSlide' || op === 'convertTableToChart') {
    const ref = resolveRef(item);
    if (!ref.slideId) return null;
    return {
      op,
      ...ref,
      ...(Number.isInteger(item.maxPoints) ? { maxPoints: item.maxPoints } : {}),
      ...(Number.isInteger(item.maxChars) ? { maxChars: item.maxChars } : {}),
      ...(Number.isInteger(item.condenseChars) ? { condenseChars: item.condenseChars } : {}),
      ...(CHART_TYPE_SET.has(item.chartType) ? { chartType: item.chartType } : {}),
    };
  }
  if (op === 'reorderSlide') {
    const ref = resolveRef(item);
    if (!ref.slideId) return null;
    if (Number.isInteger(item.toIndex)) return { op, ...ref, toIndex: item.toIndex };
    if (item.direction === 'up' || item.direction === 'down') return { op, ...ref, direction: item.direction };
    return null;
  }
  if (op === 'addSlide') {
    if (!isPlainObject(item.slide)) return null;
    const safeSlide = sanitizeLlmSlideFields(item.slide);
    if (!safeSlide || !Object.keys(safeSlide).length) return null;
    return {
      op,
      slide: safeSlide,
      ...(typeof item.afterSlideId === 'string' ? { afterSlideId: item.afterSlideId } : {}),
      ...(Number.isInteger(item.index) ? { index: item.index } : {}),
    };
  }
  return null;
}

/**
 * Parse 9B LLM output into a sanitized BlueprintPatch array.
 * Strips Qwen3.5 <think> blocks & markdown fences; discards malformed items cleanly.
 */
export function parseLlmBlueprintPatches(rawText, blueprint) {
  const candidates = extractJsonCandidates(rawText);
  if (!candidates.length) return [];
  const bp = normalizeBlueprint(blueprint);

  const patchRank = (val) => {
    if (isPlainObject(val)) {
      if (Array.isArray(val.patches)) return 4;
      if (typeof val.op === 'string' || isPlainObject(val.patch)) return 3;
      return 1;
    }
    if (Array.isArray(val) && val.some((item) => isPlainObject(item))) return 2;
    return 0;
  };
  const ordered = candidates
    .map((val, idx) => ({ val, idx, rank: patchRank(val) }))
    .sort((a, b) => (b.rank - a.rank) || (a.idx - b.idx));

  for (const { val } of ordered) {
    let list = [];
    if (Array.isArray(val)) list = val;
    else if (isPlainObject(val)) {
      if (Array.isArray(val.patches)) list = val.patches;
      else if (isPlainObject(val.patch)) list = [val.patch];
      else if (val.op) list = [val];
    }
    const sanitized = list.map((item) => sanitizeLlmPatchItem(item, bp)).filter(Boolean);
    if (sanitized.length > 0) return sanitized;
  }
  return [];
}
