// Pure zero-dependency browser-safe table analytics, CN/EN financial parser, deterministic
// table transform engine, and data-driven SVG chart geometry builder.
// ZERO Node, Electron, DOM, or npm imports.

const DEFAULT_CHART_COLORS = Object.freeze([
  '#2563EB', '#0EA5E9', '#7C3AED', '#10B981', '#F59E0B', '#E11D48', '#06B6D4', '#6366F1',
]);

const SUMMARY_LABEL_RE = /^(?:合计|总计|小计|汇总|总和|均值|平均|平均值|总计行|合计行|total|sub[\s-]?total|grand\s*total|average|avg\.?|sum|summary)(?:\s*(?:$|[(（:：·\-—/]))/i;
const EXACT_SUMMARY_LABEL_RE = /^(?:合计|总计|小计|汇总|总和|均值|平均|平均值|总计行|合计行|total|sub[\s-]?total|grand\s*total|average|avg\.?|sum|summary)$/i;
const DATE_CELL_RE = /^(?:\d{4}[-/.年]\d{1,2}(?:[-/.月]\d{1,2}[日号]?)?|\d{1,2}月\d{1,2}[日号]?|\d{4}[-/.]\d{1,2})$/;
const TIME_CELL_RE = /^\d{1,2}[:：]\d{2}(?:[:：]\d{2})?$/;
const TIME_LABEL_RE = /^(?:\d{4}年?(?:Q[1-4]|[01]?\d月)?|Q[1-4]|第[一二三四1-4]季度|[01]?\d月|周[一二三四五六日天]|星期[一二三四五六日天]|W\d{1,2}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?(?:\s+\d{2,4})?|\d{4}[-/.]\d{1,2}(?:[-/.]\d{1,2})?)$/i;
const PROFIT_ROW_RE = /(?:净利润|归母净利|利润总额|毛利|总营收|营业收入|总收入|净收益|net\s*profit|revenue|net\s*income)/i;

function roundClean(n, places = 4) {
  if (!Number.isFinite(n)) return 0;
  const factor = 10 ** places;
  const r = Math.round((n + Number.EPSILON) * factor) / factor;
  return Object.is(r, -0) ? 0 : r;
}

function normalizeZero(n) {
  return Object.is(n, -0) ? 0 : n;
}

// ---------------------------------------------------------------- 1. Financial & CN Number Parsing

const UNIT_SCALE_SUFFIXES = [
  { re: /百万元$/,     unit: '百万', scale: 1e6, currency: '元' },
  { re: /万元$/,       unit: '万',   scale: 1e4, currency: '元' },
  { re: /亿元$/,       unit: '亿',   scale: 1e8, currency: '元' },
  { re: /千元$/,       unit: '千',   scale: 1e3, currency: '元' },
  { re: /百万美元$/,   unit: '百万', scale: 1e6, currency: '$' },
  { re: /亿美元$/,     unit: '亿',   scale: 1e8, currency: '$' },
  { re: /万美元$/,     unit: '万',   scale: 1e4, currency: '$' },
  { re: /千美元$/,     unit: '千',   scale: 1e3, currency: '$' },
  { re: /百万欧元$/,   unit: '百万', scale: 1e6, currency: '€' },
  { re: /亿欧元$/,     unit: '亿',   scale: 1e8, currency: '€' },
  { re: /万欧元$/,     unit: '万',   scale: 1e4, currency: '€' },
  { re: /千欧元$/,     unit: '千',   scale: 1e3, currency: '€' },
  { re: /百万英镑$/,   unit: '百万', scale: 1e6, currency: '£' },
  { re: /亿英镑$/,     unit: '亿',   scale: 1e8, currency: '£' },
  { re: /万英镑$/,     unit: '万',   scale: 1e4, currency: '£' },
  { re: /千英镑$/,     unit: '千',   scale: 1e3, currency: '£' },
  { re: /百万港[元币]$/, unit: '百万', scale: 1e6, currency: 'HK$' },
  { re: /亿港[元币]$/,   unit: '亿',   scale: 1e8, currency: 'HK$' },
  { re: /万港[元币]$/,   unit: '万',   scale: 1e4, currency: 'HK$' },
  { re: /千港[元币]$/,   unit: '千',   scale: 1e3, currency: 'HK$' },
  { re: /百万$/,       unit: '百万', scale: 1e6, currency: '' },
  { re: /万$/,         unit: '万',   scale: 1e4, currency: '' },
  { re: /亿$/,         unit: '亿',   scale: 1e8, currency: '' },
  { re: /千$/,         unit: '千',   scale: 1e3, currency: '' },
  { re: /人民币$/,     unit: '',     scale: 1,   currency: '元' },
  { re: /美元$/,       unit: '',     scale: 1,   currency: '$' },
  { re: /欧元$/,       unit: '',     scale: 1,   currency: '€' },
  { re: /英镑$/,       unit: '',     scale: 1,   currency: '£' },
  { re: /港[元币]$/,   unit: '',     scale: 1,   currency: 'HK$' },
  { re: /元$/,         unit: '',     scale: 1,   currency: '元' },
  { re: /MM$/,         unit: 'MM',   scale: 1e6, currency: '' },
  { re: /[Bb]$/,       unit: 'B',    scale: 1e9, currency: '' },
  { re: /[Mm]$/,       unit: 'M',    scale: 1e6, currency: '' },
  { re: /[Kk]$/,       unit: 'K',    scale: 1e3, currency: '' },
];

const CURRENCY_PREFIX_RE = /^(?:(RMB|CNY|US\$|USD|EUR|GBP|HKD|HK\$|JPY)\s*|(¥|￥|\$|€|£)\s*)/i;
const TRAILING_CURRENCY_RE = /\s+(RMB|CNY|US\$|USD|EUR|GBP|HKD|HK\$|JPY)$/i;

function normalizeCurrencyToken(raw) {
  const token = String(raw ?? '').trim().toUpperCase();
  if (token === '￥' || token === 'RMB' || token === 'CNY' || token === 'JPY') return '¥';
  if (token === 'USD' || token === 'US$') return '$';
  if (token === 'EUR') return '€';
  if (token === 'GBP') return '£';
  if (token === 'HKD' || token === 'HK$') return 'HK$';
  return token;
}

/**
 * Parse CN/EN financial numbers, currencies, units, percentages, and accounting negatives.
 * Rejects dates, phone numbers, leading-zero codes, and >=15-digit ID strings.
 */
export function parseNumericValue(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'object') {
    if (Object.prototype.hasOwnProperty.call(raw, 'value')) {
      return parseNumericValue(raw.value);
    }
    return null;
  }
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return null;
    const v = normalizeZero(raw);
    return {
      value: v,
      rawNumber: v,
      scale: 1,
      unit: '',
      currency: '',
      isPercent: false,
      isCurrency: false,
    };
  }
  if (typeof raw !== 'string') return null;

  let s = raw.replace(/\u00a0/g, ' ').trim();
  if (!s || /^[-—–~]+$/.test(s)) return null;
  if (DATE_CELL_RE.test(s) || TIME_CELL_RE.test(s)) return null;
  // Reject international phone numbers (+8613800138000) and landline patterns (0755-1234567)
  if (/^\+\d{8,}$/.test(s) || /^\d{3,4}-\d{6,8}$/.test(s)) return null;

  // Accounting negatives: (22.4) or （¥1,234.50）
  let accountingNeg = false;
  if ((s.startsWith('(') && s.endsWith(')')) || (s.startsWith('（') && s.endsWith('）'))) {
    accountingNeg = true;
    s = s.slice(1, -1).trim();
  }
  if (!s) return null;

  // Normalize Unicode minus & full-width signs
  s = s.replace(/[\u2212－]/g, '-').replace(/＋/g, '+').replace(/％/g, '%').trim();

  let sign = accountingNeg ? -1 : 1;
  let explicitSign = false;
  if (s.startsWith('-')) {
    sign *= -1;
    explicitSign = true;
    s = s.slice(1).trim();
  } else if (s.startsWith('+')) {
    explicitSign = true;
    s = s.slice(1).trim();
  }

  let currency = '';
  let isCurrency = false;
  const pref = CURRENCY_PREFIX_RE.exec(s);
  if (pref) {
    currency = normalizeCurrencyToken(pref[1] || pref[2] || '');
    isCurrency = true;
    s = s.slice(pref[0].length).trim();
    // Handle sign appearing after currency symbol, e.g. '¥-12.5'
    if (!explicitSign && s.startsWith('-')) {
      sign *= -1;
      explicitSign = true;
      s = s.slice(1).trim();
    } else if (!explicitSign && s.startsWith('+')) {
      explicitSign = true;
      s = s.slice(1).trim();
    }
  }

  let isPercent = false;
  let unit = '';
  let scale = 1;

  if (s.endsWith('%')) {
    isPercent = true;
    unit = '%';
    s = s.slice(0, -1).trim();
  } else {
    const trailCur = TRAILING_CURRENCY_RE.exec(s);
    if (trailCur) {
      if (!currency) currency = normalizeCurrencyToken(trailCur[1]);
      isCurrency = true;
      s = s.slice(0, trailCur.index).trim();
    }
    for (const suf of UNIT_SCALE_SUFFIXES) {
      if (suf.re.test(s)) {
        unit = suf.unit;
        scale = suf.scale;
        if (suf.currency) {
          if (!currency) currency = suf.currency;
          isCurrency = true;
        }
        s = s.replace(suf.re, '').trim();
        break;
      }
    }
  }

  if (!s) return null;

  // Validate numeric core (either grouped thousands or plain digits with optional decimal)
  const hasComma = s.includes(',');
  const validCore = hasComma
    ? /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(s)
    : /^\d+(?:\.\d+)?$/.test(s);
  if (!validCore) return null;

  const bare = hasComma ? s.replace(/,/g, '') : s;

  // Reject leading-zero codes ('00123', '007') and >=15-digit plain ID numbers
  const hasFinancialDecorator = isCurrency || isPercent || scale !== 1 || hasComma;
  if (!hasFinancialDecorator && !bare.includes('.')) {
    if (/^0\d+$/.test(bare)) return null;
    if (bare.length >= 15) return null;
  }

  const absNum = Number(bare);
  if (!Number.isFinite(absNum)) return null;

  const rawNumber = normalizeZero(sign * absNum);
  const value = roundClean(rawNumber * scale, 6);

  return {
    value,
    rawNumber,
    scale,
    unit,
    currency,
    isPercent,
    isCurrency,
  };
}

export function parseNumber(raw) {
  const parsed = parseNumericValue(raw);
  return parsed ? parsed.value : null;
}

export function formatMetricValue(value, { unit = '', currency = '', isPercent = false, signed = false, decimals } = {}) {
  if (!Number.isFinite(value)) return '—';
  const v = normalizeZero(value);
  const pctMode = isPercent || unit === '%';
  const oneDecimalExact = Math.abs(v * 10 - Math.round(v * 10)) < 1e-6;
  const autoDec = decimals !== undefined
    ? decimals
    : (pctMode
      ? 1
      : (Number.isInteger(v) ? 0 : (oneDecimalExact || Math.abs(v) >= 100 ? 1 : 2)));
  const signPrefix = signed && v > 0 ? '+' : '';
  const numStr = v.toLocaleString('en-US', {
    minimumFractionDigits: autoDec,
    maximumFractionDigits: autoDec,
  });
  if (pctMode) {
    return `${signPrefix}${numStr}%`;
  }
  const curPrefix = currency && currency !== '元' ? currency : '';
  const unitSuffix = unit ? (curPrefix ? unit : ` ${unit}`) : (currency === '元' ? ' 元' : '');
  return `${signPrefix}${curPrefix}${numStr}${unitSuffix}`.trim();
}

// ---------------------------------------------------------------- 2. Column Profiling & Table Analysis

export function formatColumnUnit(col) {
  if (!col || typeof col !== 'object') return '';
  const unit = String(col.unit ?? '').trim();
  const currency = String(col.currency ?? '').trim();
  if (unit === '%') return '%';
  if (currency && currency !== '元') {
    if (!unit) return currency;
    if (unit.startsWith(currency) || unit.endsWith(currency)) return unit;
    return `${currency}${unit}`;
  }
  return unit || currency || '';
}

const PURE_CURRENCY_MAP = Object.freeze(Object.assign(Object.create(null), {
  '$': '$',
  'us$': '$',
  usd: '$',
  美元: '$',
  '€': '€',
  eur: '€',
  欧元: '€',
  '£': '£',
  gbp: '£',
  英镑: '£',
  '¥': '¥',
  '￥': '¥',
  rmb: '¥',
  cny: '¥',
  jpy: '¥',
  'hk$': 'HK$',
  hkd: 'HK$',
  港元: 'HK$',
  港币: 'HK$',
}));

function stripScaleFromUnit(rawUnit) {
  const u = String(rawUnit ?? '').trim();
  if (!u) return '';
  if (/^(?:百万|万|亿|千)(?:元|人民币)$/.test(u)) {
    return '元';
  }
  const curCnYuan = /^(RMB|CNY|JPY|[¥￥])\s*(?:百万|万|亿|千)(?:元|人民币)$/i.exec(u);
  if (curCnYuan) {
    return PURE_CURRENCY_MAP[curCnYuan[1].toLowerCase()] || '¥';
  }
  const cnScaledCur = /^(?:百万|万|亿|千)(美元|港元|港币|欧元|英镑)$/.exec(u);
  if (cnScaledCur) {
    return cnScaledCur[1];
  }
  if (/^(?:百万|万|亿|千|MM|[KkMmBb])$/.test(u)) {
    return '';
  }
  const curScaled = /^(HK\$|HKD|US\$|USD|RMB|CNY|EUR|GBP|JPY|[¥￥$€£])\s*(?:百万|MM|[KkMmBb万亿千])$/i.exec(u);
  if (curScaled) {
    const key = curScaled[1].toLowerCase();
    return PURE_CURRENCY_MAP[key] || curScaled[1];
  }
  const scalePrefixCur = /^(?:百万|MM|[KkMmBb万亿千])\s*(HK\$|HKD|US\$|USD|RMB|CNY|EUR|GBP|JPY|[¥￥$€£])$/i.exec(u);
  if (scalePrefixCur) {
    const key = scalePrefixCur[1].toLowerCase();
    return PURE_CURRENCY_MAP[key] || scalePrefixCur[1];
  }
  return u;
}

export function stripScaleFromHeader(header) {
  const name = String(header ?? '').trim();
  const paren = /([（(])([^()（）]{1,12})([)）])\s*$/.exec(name);
  if (paren) {
    const rawUnit = paren[2].trim();
    const stripped = stripScaleFromUnit(rawUnit);
    if (stripped !== rawUnit) {
      const base = name.slice(0, paren.index).trim();
      return stripped ? `${base}${paren[1]}${stripped}${paren[3]}` : base;
    }
    return name;
  }
  const slash = /([/／])([^/／]{1,8})\s*$/.exec(name);
  if (slash) {
    const rawUnit = slash[2].trim();
    const stripped = stripScaleFromUnit(rawUnit);
    if (stripped !== rawUnit) {
      const base = name.slice(0, slash.index).trim();
      return stripped ? `${base}${slash[1]}${stripped}` : base;
    }
  }
  return name;
}

const EXTRACT_CUR_TOKEN_RE = /(HK\$|HKD|US\$|USD|RMB|CNY|EUR|GBP|JPY|[¥￥$€£]|美元|欧元|英镑|港元|港币)/i;

function extractHeaderMeta(header) {
  const name = String(header ?? '').trim();
  const paren = /[（(]([^()（）]{1,12})[)）]\s*$/.exec(name) || /[/／]([^/／]{1,8})\s*$/.exec(name);
  const rawUnit = paren ? paren[1].trim() : '';
  const rawLower = rawUnit.toLowerCase();
  const isCurrencyUnit = /(?:万元|亿元|千元|百万元|元|人民币|美元|港元|港币|欧元|英镑|HK\$|US\$|USD|RMB|CNY|EUR|GBP|HKD|JPY|¥|￥|\$|€|£)/i.test(rawUnit);
  const isCurrencyName = /(?:金额|营收|收入|成本|利润|费用|预算|价格|单价|总额|销售额|产值|净利|开支|支出|amount|revenue|cost|profit|price|sales)/i.test(name);
  const isPercentName = /(?:%|％|同比|环比|占比|增长率|增速|毛利率|净利率|转化率|比例|变化|涨跌|rate|ratio|growth|share|change)/i.test(name);

  let currency = '';
  let unit = rawUnit;

  if (Object.prototype.hasOwnProperty.call(PURE_CURRENCY_MAP, rawLower)) {
    currency = PURE_CURRENCY_MAP[rawLower];
    unit = '';
  } else if (isCurrencyUnit) {
    const curCnYuan = /^(RMB|CNY|JPY|[¥￥])\s*((?:百万|万|亿|千)元)$/i.exec(rawUnit);
    const curPrefixScale = /^(HK\$|HKD|US\$|USD|RMB|CNY|EUR|GBP|JPY|[¥￥$€£])\s*(百万|MM|[KkMmBb万亿千])$/i.exec(rawUnit);
    const scalePrefixCur = /^(百万|MM|[KkMmBb万亿千])\s*(HK\$|HKD|US\$|USD|RMB|CNY|EUR|GBP|JPY|[¥￥$€£])$/i.exec(rawUnit);
    const cnScaleCur = /^(百万|万|亿|千)(美元|港元|港币|欧元|英镑)$/.exec(rawUnit);
    if (curCnYuan) {
      currency = PURE_CURRENCY_MAP[curCnYuan[1].toLowerCase()] || '¥';
      unit = curCnYuan[2];
    } else if (curPrefixScale) {
      currency = PURE_CURRENCY_MAP[curPrefixScale[1].toLowerCase()] || '';
      unit = curPrefixScale[2];
    } else if (scalePrefixCur) {
      currency = PURE_CURRENCY_MAP[scalePrefixCur[2].toLowerCase()] || '';
      unit = scalePrefixCur[1];
    } else if (cnScaleCur) {
      currency = PURE_CURRENCY_MAP[cnScaleCur[2]] || '';
      unit = cnScaleCur[1];
    } else {
      const curMatch = EXTRACT_CUR_TOKEN_RE.exec(rawUnit);
      if (curMatch) {
        currency = PURE_CURRENCY_MAP[curMatch[1].toLowerCase()] || '';
        unit = rawUnit.replace(curMatch[1], '').trim();
      } else {
        currency = '元';
      }
    }
  }

  return {
    unit,
    isCurrency: isCurrencyUnit || (isCurrencyName && rawUnit !== '%' && rawUnit !== '％'),
    isPercent: rawUnit === '%' || rawUnit === '％' || isPercentName,
    currency,
  };
}

export function isSummaryRow(row) {
  if (!Array.isArray(row) || !row.length) return false;
  for (let i = 0; i < Math.min(2, row.length); i++) {
    const txt = cellRawText(row[i]);
    if (txt && SUMMARY_LABEL_RE.test(txt)) return true;
  }
  for (let i = 2; i < row.length; i++) {
    const txt = cellRawText(row[i]);
    if (!txt || !SUMMARY_LABEL_RE.test(txt)) continue;
    let hasNumeric = false;
    let allOtherNumericOrEmpty = true;
    for (let j = 0; j < row.length; j++) {
      if (j === i) continue;
      const otherTxt = cellRawText(row[j]);
      if (!otherTxt) continue;
      if (parseNumericValue(row[j]) !== null) {
        hasNumeric = true;
      } else {
        allOtherNumericOrEmpty = false;
        break;
      }
    }
    if (allOtherNumericOrEmpty && (hasNumeric || EXACT_SUMMARY_LABEL_RE.test(txt))) {
      return true;
    }
  }
  return false;
}

export function profileColumns(headers, rows) {
  const safeHeaders = Array.isArray(headers) ? headers.map((h, i) => String(h ?? '').trim() || `列${i + 1}`) : [];
  const safeRows = Array.isArray(rows) ? rows : [];
  const dataRows = safeRows.filter((r) => Array.isArray(r) && !isSummaryRow(r));
  const sampleRows = dataRows.length ? dataRows : safeRows;

  return safeHeaders.map((name, index) => {
    const hMeta = extractHeaderMeta(name);
    let nonEmptyCount = 0;
    let numericCount = 0;
    let percentCount = 0;
    let currencyCount = 0;
    let dateCount = 0;
    let inlineScaledCount = 0;
    const nums = [];
    const inlineUnits = new Map();
    const inlineCurrencies = new Map();

    for (const row of sampleRows) {
      if (!Array.isArray(row)) continue;
      const cell = row[index];
      const text = typeof cell === 'object' && cell !== null && Object.prototype.hasOwnProperty.call(cell, 'value')
        ? String(cell.value ?? '').trim()
        : String(cell ?? '').trim();
      if (!text) continue;
      nonEmptyCount++;
      if (DATE_CELL_RE.test(text)) {
        dateCount++;
        continue;
      }
      const parsed = parseNumericValue(cell);
      if (parsed) {
        numericCount++;
        nums.push(parsed.value);
        if (parsed.isPercent) percentCount++;
        if (parsed.isCurrency) currencyCount++;
        if (parsed.scale !== 1) inlineScaledCount++;
        // Only record non-multiplier inline units; scaled suffixes (万/亿/千/K/M/B) are already folded into 1x base value
        if (parsed.unit && parsed.scale === 1) {
          inlineUnits.set(parsed.unit, (inlineUnits.get(parsed.unit) || 0) + 1);
        }
        if (parsed.currency) inlineCurrencies.set(parsed.currency, (inlineCurrencies.get(parsed.currency) || 0) + 1);
      }
    }

    const isDate = nonEmptyCount > 0 && dateCount / nonEmptyCount >= 0.7;
    const isNumeric = !isDate && nonEmptyCount > 0 && numericCount / nonEmptyCount >= 0.6;

    let type = 'category';
    const effectiveMeta = inlineScaledCount > 0 ? extractHeaderMeta(stripScaleFromHeader(name)) : hMeta;
    let unit = effectiveMeta.unit;
    let currency = effectiveMeta.currency || hMeta.currency;

    if (isDate) {
      type = 'date';
    } else if (isNumeric) {
      const hasExplicitCurrency = Boolean(hMeta.currency) || currencyCount / numericCount >= 0.5;
      if (percentCount / numericCount >= 0.5 || (hMeta.isPercent && !hasExplicitCurrency && !hMeta.isCurrency && currencyCount === 0)) {
        type = 'percent';
        unit = '%';
        currency = '';
      } else if (hasExplicitCurrency || hMeta.isCurrency) {
        type = 'currency';
        if (!unit && inlineUnits.size) {
          unit = [...inlineUnits.entries()].sort((a, b) => b[1] - a[1])[0][0];
        }
        if (!currency && inlineCurrencies.size) {
          currency = [...inlineCurrencies.entries()].sort((a, b) => b[1] - a[1])[0][0];
        }
      } else {
        type = 'number';
        if (!unit && inlineUnits.size) {
          unit = [...inlineUnits.entries()].sort((a, b) => b[1] - a[1])[0][0];
        }
        if (!currency && inlineCurrencies.size) {
          currency = [...inlineCurrencies.entries()].sort((a, b) => b[1] - a[1])[0][0];
        }
      }
    }

    let stats = null;
    if (isNumeric && nums.length > 0) {
      const sum = roundClean(nums.reduce((a, b) => a + b, 0));
      const mean = roundClean(sum / nums.length);
      const min = Math.min(...nums);
      const max = Math.max(...nums);
      const variance = nums.reduce((acc, v) => acc + (v - mean) ** 2, 0) / nums.length;
      const stdDev = roundClean(Math.sqrt(variance));
      stats = { count: nums.length, sum, mean, min, max, stdDev };
    }

    return {
      index,
      name,
      type,
      unit,
      currency,
      isNumeric,
      hasInlineScale: inlineScaledCount > 0,
      nonEmptyCount,
      stats,
    };
  });
}

function cellRawText(cell) {
  if (cell === null || cell === undefined) return '';
  if (typeof cell === 'object' && Object.prototype.hasOwnProperty.call(cell, 'value')) {
    return String(cell.value ?? '').trim();
  }
  return String(cell).trim();
}

export function analyzeTable(headers, rows, options = {}) {
  const safeHeaders = Array.isArray(headers) ? headers : [];
  const safeRows = Array.isArray(rows) ? rows : [];
  const columns = profileColumns(safeHeaders, safeRows);

  // Exclude trailing summary rows from KPI/anomaly calculations
  const activeIndices = [];
  for (let r = 0; r < safeRows.length; r++) {
    if (!isSummaryRow(safeRows[r])) activeIndices.push(r);
  }
  const rowIndices = activeIndices.length ? activeIndices : safeRows.map((_, i) => i);

  // Determine label column (first category/date column, fallback 0)
  let labelColIndex = columns.findIndex((c) => c.type === 'category' || c.type === 'date');
  if (labelColIndex < 0) labelColIndex = 0;

  const valueColIndices = columns
    .filter((c) => c.type === 'currency' || c.type === 'number')
    .map((c) => c.index);
  const percentColIndices = columns
    .filter((c) => c.type === 'percent')
    .map((c) => c.index);

  const primaryValCol = valueColIndices.length ? valueColIndices[valueColIndices.length - 1] : -1;
  const primaryPctCol = percentColIndices.length ? percentColIndices[0] : -1;

  // Build KPIs
  const kpis = [];
  const kpiUsedIds = new Set();
  const pushKpi = (kpi) => {
    if (kpiUsedIds.has(kpi.id)) return;
    kpiUsedIds.add(kpi.id);
    kpis.push(kpi);
  };

  if (primaryValCol >= 0 && rowIndices.length > 0) {
    const col = columns[primaryValCol];

    // Check if there is an explicit highlight row (e.g. '净利润', '总营收')
    let highlightRowIdx = -1;
    for (const r of rowIndices) {
      const lbl = cellRawText(safeRows[r]?.[labelColIndex]);
      if (PROFIT_ROW_RE.test(lbl)) {
        highlightRowIdx = r;
        break;
      }
    }

    if (highlightRowIdx >= 0) {
      const val = parseNumber(safeRows[highlightRowIdx]?.[primaryValCol]);
      const pct = primaryPctCol >= 0 ? parseNumber(safeRows[highlightRowIdx]?.[primaryPctCol]) : null;
      const lbl = cellRawText(safeRows[highlightRowIdx]?.[labelColIndex]);
      if (val !== null) {
        pushKpi({
          id: `highlight-${highlightRowIdx}-${primaryValCol}`,
          label: lbl,
          value: formatMetricValue(val, { unit: col.unit, currency: col.currency }),
          rawValue: val,
          delta: pct !== null ? formatMetricValue(pct, { isPercent: true, signed: true }) : undefined,
          trend: pct !== null ? (pct > 0 ? 'up' : pct < 0 ? 'down' : 'flat') : (val >= 0 ? 'up' : 'down'),
          colIndex: primaryValCol,
          rowIndex: highlightRowIdx,
        });
      }
    }

    // Column sum & average KPIs
    if (col.stats) {
      const colDisplayName = col.hasInlineScale ? stripScaleFromHeader(col.name) : col.name;
      pushKpi({
        id: `sum-${primaryValCol}`,
        label: `${colDisplayName} 合计`,
        value: formatMetricValue(col.stats.sum, { unit: col.unit, currency: col.currency }),
        rawValue: col.stats.sum,
        trend: col.stats.sum >= 0 ? 'up' : 'down',
        colIndex: primaryValCol,
      });
      pushKpi({
        id: `avg-${primaryValCol}`,
        label: `${colDisplayName} 均值`,
        value: formatMetricValue(col.stats.mean, { unit: col.unit, currency: col.currency }),
        rawValue: col.stats.mean,
        trend: 'flat',
        colIndex: primaryValCol,
      });
    }
  }

  // Detect anomalies (max gain, max drop, negative cost/loss, statistical outliers)
  const anomalies = [];
  const anomalyRowSeen = new Set();

  if (primaryPctCol >= 0 && rowIndices.length > 0) {
    const pctCol = columns[primaryPctCol];
    let bestGain = null;
    let worstDrop = null;

    for (const r of rowIndices) {
      const v = parseNumber(safeRows[r]?.[primaryPctCol]);
      if (v === null) continue;
      const rowLabel = cellRawText(safeRows[r]?.[labelColIndex]) || `第${r + 1}行`;
      if (v > 0 && (!bestGain || v > bestGain.value)) {
        bestGain = { rowIndex: r, rowLabel, value: v };
      }
      if (v < 0 && (!worstDrop || v < worstDrop.value)) {
        worstDrop = { rowIndex: r, rowLabel, value: v };
      }
    }

    if (bestGain) {
      const displayValue = formatMetricValue(bestGain.value, { isPercent: true, signed: true });
      anomalies.push({
        id: `gain-${bestGain.rowIndex}-${primaryPctCol}`,
        rowIndex: bestGain.rowIndex,
        colIndex: primaryPctCol,
        rowLabel: bestGain.rowLabel,
        colName: pctCol.name,
        value: bestGain.value,
        displayValue,
        kind: 'max-gain',
        severity: 'positive',
        badge: `${displayValue} ▲`,
        reason: `${bestGain.rowLabel}在「${pctCol.name}」增幅最高（${displayValue}）`,
      });
      anomalyRowSeen.add(`${bestGain.rowIndex}:${primaryPctCol}`);
      pushKpi({
        id: 'max-gain',
        label: `最大增幅 · ${bestGain.rowLabel}`,
        value: displayValue,
        rawValue: bestGain.value,
        delta: `${displayValue} ▲`,
        trend: 'up',
        colIndex: primaryPctCol,
        rowIndex: bestGain.rowIndex,
      });
    }

    if (worstDrop) {
      const displayValue = formatMetricValue(worstDrop.value, { isPercent: true, signed: true });
      anomalies.push({
        id: `drop-${worstDrop.rowIndex}-${primaryPctCol}`,
        rowIndex: worstDrop.rowIndex,
        colIndex: primaryPctCol,
        rowLabel: worstDrop.rowLabel,
        colName: pctCol.name,
        value: worstDrop.value,
        displayValue,
        kind: 'max-drop',
        severity: 'negative',
        badge: `${displayValue} ▼`,
        reason: `${worstDrop.rowLabel}在「${pctCol.name}」出现最大降幅（${displayValue}）`,
      });
      anomalyRowSeen.add(`${worstDrop.rowIndex}:${primaryPctCol}`);
      pushKpi({
        id: 'max-drop',
        label: `最大降幅 · ${worstDrop.rowLabel}`,
        value: displayValue,
        rawValue: worstDrop.value,
        delta: `${displayValue} ▼`,
        trend: 'down',
        colIndex: primaryPctCol,
        rowIndex: worstDrop.rowIndex,
      });
    }
  } else if (primaryValCol >= 0 && rowIndices.length >= 2) {
    // Fallback peak/trough anomaly detection when no percent column exists
    const col = columns[primaryValCol];
    const colDisplayName = col.hasInlineScale ? stripScaleFromHeader(col.name) : col.name;
    let best = null;
    let worst = null;
    for (const r of rowIndices) {
      const v = parseNumber(safeRows[r]?.[primaryValCol]);
      if (v === null) continue;
      const rowLabel = cellRawText(safeRows[r]?.[labelColIndex]) || `第${r + 1}行`;
      if (!best || v > best.value) best = { rowIndex: r, rowLabel, value: v };
      if (!worst || v < worst.value) worst = { rowIndex: r, rowLabel, value: v };
    }
    if (best) {
      const dv = formatMetricValue(best.value, { unit: col.unit, currency: col.currency });
      anomalies.push({
        id: `peak-${best.rowIndex}-${primaryValCol}`,
        rowIndex: best.rowIndex,
        colIndex: primaryValCol,
        rowLabel: best.rowLabel,
        colName: colDisplayName,
        value: best.value,
        displayValue: dv,
        kind: 'max-gain',
        severity: 'positive',
        badge: `${dv} ▲`,
        reason: `${best.rowLabel}在「${colDisplayName}」数值最高（${dv}）`,
      });
    }
    if (worst && worst.value < 0) {
      const dv = formatMetricValue(worst.value, { unit: col.unit, currency: col.currency });
      anomalies.push({
        id: `neg-${worst.rowIndex}-${primaryValCol}`,
        rowIndex: worst.rowIndex,
        colIndex: primaryValCol,
        rowLabel: worst.rowLabel,
        colName: colDisplayName,
        value: worst.value,
        displayValue: dv,
        kind: 'negative-value',
        severity: 'negative',
        badge: `${dv} ▼`,
        reason: `${worst.rowLabel}在「${colDisplayName}」为负值（${dv}）`,
      });
    }
  }

  // Statistical z-score outlier check for larger tables (>= 5 rows)
  if (primaryValCol >= 0 && rowIndices.length >= 5) {
    const col = columns[primaryValCol];
    const colDisplayName = col.hasInlineScale ? stripScaleFromHeader(col.name) : col.name;
    if (col.stats && col.stats.stdDev > 0) {
      for (const r of rowIndices) {
        if (anomalyRowSeen.has(`${r}:${primaryValCol}`)) continue;
        const v = parseNumber(safeRows[r]?.[primaryValCol]);
        if (v === null) continue;
        const z = (v - col.stats.mean) / col.stats.stdDev;
        if (Math.abs(z) >= 1.8) {
          const rowLabel = cellRawText(safeRows[r]?.[labelColIndex]) || `第${r + 1}行`;
          const dv = formatMetricValue(v, { unit: col.unit, currency: col.currency });
          anomalies.push({
            id: `outlier-${r}-${primaryValCol}`,
            rowIndex: r,
            colIndex: primaryValCol,
            rowLabel,
            colName: colDisplayName,
            value: v,
            displayValue: dv,
            kind: 'outlier',
            severity: z > 0 ? 'positive' : 'negative',
            badge: z > 0 ? '高位异常 ▲' : '低位异常 ▼',
            reason: `${rowLabel}显著偏离均值（z=${roundClean(z, 2)}）`,
          });
        }
      }
    }
  }

  // Recommend chart type
  let recommendedChartType = 'bar';
  const labelCol = columns[labelColIndex];
  const labels = rowIndices.map((r) => cellRawText(safeRows[r]?.[labelColIndex]));
  const timeMatches = labels.filter((l) => TIME_LABEL_RE.test(l)).length;
  const isTimeSeries = labelCol?.type === 'date'
    || (labels.length >= 2 && timeMatches / labels.length >= 0.6);

  if (isTimeSeries && (valueColIndices.length >= 1 || percentColIndices.length >= 1)) {
    recommendedChartType = 'line';
  } else if (
    rowIndices.length >= 2 && rowIndices.length <= 7
    && (valueColIndices.length === 1 || (valueColIndices.length === 0 && percentColIndices.length === 1))
  ) {
    const colIdx = valueColIndices.length === 1 ? valueColIndices[0] : percentColIndices[0];
    let totalAbs = 0;
    const allNonNeg = rowIndices.every((r) => {
      const v = parseNumber(safeRows[r]?.[colIdx]);
      if (v === null || v < 0) return false;
      totalAbs += Math.abs(v);
      return true;
    });
    if (allNonNeg && totalAbs > 0) recommendedChartType = 'donut';
  }

  const rawMaxKpis = Number(options?.maxKpis);
  const maxKpis = Number.isFinite(rawMaxKpis) && rawMaxKpis > 0 ? Math.floor(rawMaxKpis) : 6;
  const rawMaxAnoms = Number(options?.maxAnomalies);
  const maxAnomalies = Number.isFinite(rawMaxAnoms) && rawMaxAnoms > 0 ? Math.floor(rawMaxAnoms) : 6;

  return {
    rowCount: safeRows.length,
    colCount: safeHeaders.length,
    columns,
    labelColIndex,
    valueColIndices,
    percentColIndices,
    kpis: kpis.slice(0, maxKpis),
    anomalies: anomalies.slice(0, maxAnomalies),
    recommendedChartType,
  };
}

// ---------------------------------------------------------------- 3. Column Resolver, NL Parser & Deterministic Transforms

function normalizeColKey(s) {
  return String(s ?? '')
    .trim()
    .replace(/[（(][^()（）]*[)）]/g, '')
    .replace(/\s+/g, '')
    .toLowerCase();
}

export function resolveColumnIndex(query, headers, columns = null) {
  if (!Array.isArray(headers) || !headers.length) return -1;
  if (typeof query === 'number' && Number.isInteger(query)) {
    return query >= 0 && query < headers.length ? query : -1;
  }
  const raw = String(query ?? '').trim();
  if (!raw) return -1;

  // Exact match (case-sensitive then case-insensitive)
  const exact = headers.findIndex((h) => String(h ?? '').trim() === raw);
  if (exact >= 0) return exact;
  const exactCi = headers.findIndex((h) => String(h ?? '').trim().toLowerCase() === raw.toLowerCase());
  if (exactCi >= 0) return exactCi;

  // Case-insensitive & unit-stripped exact match ('Q4' -> 'Q4(万元)')
  const qNorm = normalizeColKey(raw);
  if (qNorm) {
    const normExact = headers.findIndex((h) => normalizeColKey(h) === qNorm);
    if (normExact >= 0) return normExact;

    // Substring match
    const sub = headers.findIndex((h) => {
      const hn = normalizeColKey(h);
      return Boolean(hn) && (hn.includes(qNorm) || (qNorm.length >= 2 && qNorm.includes(hn) && hn.length >= 2));
    });
    if (sub >= 0) return sub;
  }

  // Semantic alias match (e.g., '增长'/'同比'/'增速' -> first percent column)
  if (/(?:增长|同比|环比|涨幅|变化|比例|占比|growth|change|rate|percent)/i.test(raw)) {
    const cols = columns || headers.map((h, i) => ({ index: i, name: h, type: extractHeaderMeta(h).isPercent ? 'percent' : 'other' }));
    const pct = cols.find((c) => c.type === 'percent');
    if (pct) return pct.index;
  }
  return -1;
}

const OP_SIGN_MAP = Object.freeze(Object.assign(Object.create(null), {
  '+': 'sum',
  '-': 'diff',
  '−': 'diff',
  '*': 'product',
  '×': 'product',
  '/': 'ratio',
  '÷': 'ratio',
}));

const FILTER_OP_MAP = Object.freeze(Object.assign(Object.create(null), {
  '>': '>',
  '>=': '>=',
  '<': '<',
  '<=': '<=',
  '=': '=',
  '==': '=',
  '!=': '!=',
  '<>': '!=',
  大于: '>',
  高于: '>',
  超过: '>',
  大于等于: '>=',
  不低于: '>=',
  小于: '<',
  低于: '<',
  小于等于: '<=',
  不超过: '<=',
  等于: '=',
  不等于: '!=',
}));

function computeDeriveTarget(rawName, kind, leftColMeta, curHeaders) {
  const baseName = String(rawName ?? '').trim() || '计算列';
  const leftUnit = formatColumnUnit(leftColMeta);
  const colHeader = (kind !== 'pctChange' && kind !== 'ratio')
    && leftUnit
    && !baseName.includes('(')
    && !baseName.includes('（')
    && leftUnit !== '%'
    ? `${baseName}(${leftUnit})`
    : baseName;

  const baseKey = normalizeColKey(baseName);
  const targetCol = baseKey
    ? curHeaders.findIndex((h) => normalizeColKey(h) === baseKey)
    : curHeaders.findIndex((h) => String(h ?? '').trim().toLowerCase() === baseName.toLowerCase());

  return { baseName, colHeader, targetCol };
}

/**
 * Parse compound CN/EN natural-language table instructions into deterministic TransformOp[].
 */
export function parseTableInstruction(instruction, headers = [], columns = null) {
  const raw = String(instruction ?? '').trim();
  if (!raw) return [];

  const simHeaders = Array.isArray(headers) ? headers.map((h) => String(h ?? '')) : [];
  const simCols = (Array.isArray(columns) && columns.length === simHeaders.length)
    ? columns.map((c, i) => ({
        ...c,
        index: i,
        name: String(c?.name ?? simHeaders[i] ?? ''),
      }))
    : simHeaders.map((h, i) => {
        const m = extractHeaderMeta(h);
        const type = (m.isPercent && !m.currency && !m.isCurrency)
          ? 'percent'
          : (m.isCurrency ? 'currency' : 'category');
        return {
          index: i,
          name: h,
          type,
          unit: m.unit,
          currency: m.currency,
          isNumeric: type === 'percent' || type === 'currency',
        };
      });

  const getValueCols = () => simCols.filter((c) => c.type === 'currency' || c.type === 'number').map((c) => c.index);
  const getPercentCols = () => simCols.filter((c) => c.type === 'percent').map((c) => c.index);

  const applySimDerive = (rawName, kind, leftIdx) => {
    const leftColMeta = simCols[leftIdx];
    const { colHeader, targetCol } = computeDeriveTarget(rawName, kind, leftColMeta, simHeaders);
    const inferredType = kind === 'pctChange'
      ? 'percent'
      : (leftColMeta?.type === 'currency' || Boolean(leftColMeta?.currency) ? 'currency' : 'number');
    const inferredMeta = {
      index: targetCol >= 0 ? targetCol : simHeaders.length,
      name: colHeader,
      type: inferredType,
      unit: kind === 'pctChange' ? '%' : (kind === 'ratio' ? '' : (leftColMeta?.unit || '')),
      currency: (kind === 'pctChange' || kind === 'ratio') ? '' : (leftColMeta?.currency || ''),
      isNumeric: true,
    };
    if (targetCol >= 0) {
      simHeaders[targetCol] = colHeader;
      simCols[targetCol] = inferredMeta;
    } else {
      simHeaders.push(colHeader);
      simCols.push(inferredMeta);
    }
  };

  // Split compound instructions into clauses (keeping parenthesized expressions intact)
  const clauses = [];
  let buf = '';
  let depth = 0;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '(' || ch === '（') depth++;
    else if (ch === ')' || ch === '）') depth = Math.max(0, depth - 1);
    if (depth === 0 && /[，,;；\n]/.test(ch)) {
      if (buf.trim()) clauses.push(buf.trim());
      buf = '';
    } else {
      buf += ch;
    }
  }
  if (buf.trim()) clauses.push(buf.trim());

  // Further split clauses on '并且' / '然后' / '并' (only when not inside '并导出' etc.)
  const atomicClauses = [];
  for (const cl of clauses) {
    const parts = cl.split(/(?:并且|然后|以及|and\s+|并(?=(?:按|只看|仅看|筛选|过滤|新增|添加|增加|计算|切换|改为|改成|重命名|导出)))/i);
    for (const p of parts) {
      const t = p.trim();
      if (t) atomicClauses.push(t);
    }
  }

  const ops = [];

  for (const clause of atomicClauses) {
    // Gracefully skip trailing export/handoff directives ('导出公式 Excel', '送入 PPT')
    if (/^(?:导出|保存|生成|送入|发送).*(?:excel|xlsx|csv|ppt|pptx|工坊)$/i.test(clause)) {
      continue;
    }

    // 1. Chart type switch
    if (/(?:折线图|趋势图|曲线图|line\s*chart|switch.*line)/i.test(clause)) {
      ops.push({ type: 'chartType', chartType: 'line' });
      continue;
    }
    if (/(?:占比环图|环形图|环图|圆环图|饼图|占比图|donut|doughnut|pie\s*chart)/i.test(clause)) {
      ops.push({ type: 'chartType', chartType: 'donut' });
      continue;
    }
    if (/(?:柱状图|条形图|柱图|bar\s*chart|switch.*bar)/i.test(clause)) {
      ops.push({ type: 'chartType', chartType: 'bar' });
      continue;
    }

    // 2. Sort
    const sortCn = /(?:按|根据|以)\s*(.+?)\s*(?:列)?\s*(降序|从高到低|由高到低|倒序|从大到小|升序|从低到高|由低到高|正序|从小到大|排序|desc|asc)/i.exec(clause);
    const sortEn = /sort\s+(?:by\s+)?(.+?)\s+(desc|asc|descending|ascending)\b/i.exec(clause);
    if (sortCn || sortEn) {
      const colText = (sortCn ? sortCn[1] : sortEn[1]).trim();
      const dirText = (sortCn ? sortCn[2] : sortEn[2]).toLowerCase();
      const direction = /(?:升序|从低到高|由低到高|正序|从小到大|asc)/i.test(dirText) ? 'asc' : 'desc';
      const colIndex = resolveColumnIndex(colText, simHeaders, simCols);
      if (colIndex >= 0) {
        ops.push({ type: 'sort', colIndex, column: simHeaders[colIndex], direction });
        continue;
      }
    }

    // 3. Derived column with explicit formula in parentheses: '新增增长额列(Q4-Q3)'
    const deriveExplicit = /(?:新增|添加|增加|计算)\s*([^\s(（:：]+?)(?:列)?\s*[(（]\s*([^+\-−*/×÷)）]+?)\s*([+\-−*/×÷])\s*([^)）]+?)\s*[)）]/.exec(clause);
    if (deriveExplicit) {
      const rawName = deriveExplicit[1].replace(/列$/, '').trim() || '计算列';
      const leftIdx = resolveColumnIndex(deriveExplicit[2].trim(), simHeaders, simCols);
      const opChar = deriveExplicit[3];
      const rightIdx = resolveColumnIndex(deriveExplicit[4].trim(), simHeaders, simCols);
      const kind = OP_SIGN_MAP[opChar] || 'diff';
      if (leftIdx >= 0 && rightIdx >= 0) {
        ops.push({
          type: 'derive',
          name: rawName,
          kind,
          leftColIndex: leftIdx,
          rightColIndex: rightIdx,
        });
        applySimDerive(rawName, kind, leftIdx);
        continue;
      }
    }

    // 4. Derived column implicit shorthand: '新增增长额列' / '新增差额列' / '新增合计列'
    const deriveImplicit = /(?:新增|添加|增加|计算)\s*(增长额|差额|变化额|增量|差值|增长率|变化率|涨幅|合计|总和)(?:列)?/.exec(clause);
    const curValueCols = getValueCols();
    if (deriveImplicit && curValueCols.length >= 2) {
      const name = deriveImplicit[1];
      const leftColIndex = curValueCols[curValueCols.length - 1];
      const rightColIndex = curValueCols[curValueCols.length - 2];
      let kind = 'diff';
      if (/率|涨幅/.test(name)) kind = 'pctChange';
      else if (/合计|总和/.test(name)) kind = 'sum';
      ops.push({
        type: 'derive',
        name,
        kind,
        leftColIndex,
        rightColIndex,
      });
      applySimDerive(name, kind, leftColIndex);
      continue;
    }

    // 5. Filter: positive / negative shorthand
    const curPercentCols = getPercentCols();
    if (/(?:只看|仅看|筛选|过滤)?\s*(?:正增长|正向增长|正数|正值|盈利|positive)/i.test(clause)) {
      const targetCol = curPercentCols.length ? curPercentCols[0] : (curValueCols.length ? curValueCols[curValueCols.length - 1] : -1);
      if (targetCol >= 0) {
        ops.push({ type: 'filter', colIndex: targetCol, column: simHeaders[targetCol], operator: 'positive' });
        continue;
      }
    }
    if (/(?:只看|仅看|筛选|过滤)?\s*(?:负增长|下降|亏损|负数|负值|negative)/i.test(clause)) {
      const targetCol = curPercentCols.length ? curPercentCols[0] : (curValueCols.length ? curValueCols[curValueCols.length - 1] : -1);
      if (targetCol >= 0) {
        ops.push({ type: 'filter', colIndex: targetCol, column: simHeaders[targetCol], operator: 'negative' });
        continue;
      }
    }

    // 6. Filter with comparison operator: '筛选增长>45%' / '只看 Q4 >= 100'
    const filterCmp = /(?:筛选|过滤|只看|仅看|filter)\s*(.+?)\s*(>=|<=|!=|<>|==|>|<|=|大于等于|小于等于|不等于|不低于|不超过|大于|高于|超过|小于|低于|等于)\s*([+-]?\d+(?:,\d{3})*(?:\.\d+)?\s*(?:%|％|万元|亿元|万|亿|千)?)/i.exec(clause);
    if (filterCmp) {
      const colQuery = filterCmp[1].trim();
      const operator = FILTER_OP_MAP[filterCmp[2]] || '>';
      const parsedVal = parseNumericValue(filterCmp[3].trim());
      let colIndex = resolveColumnIndex(colQuery, simHeaders, simCols);
      if (colIndex < 0 && parsedVal?.isPercent && curPercentCols.length) {
        colIndex = curPercentCols[0];
      }
      if (colIndex >= 0 && parsedVal) {
        ops.push({
          type: 'filter',
          colIndex,
          column: simHeaders[colIndex],
          operator,
          value: parsedVal.value,
        });
        continue;
      }
    }

    // 7. Filter contains text: '筛选包含订阅'
    const filterContains = /(?:筛选|过滤|只看|仅看)\s*(?:(.+?)\s*)?(?:包含|含有)\s*[「"']?([^」"']+)[」"']?/.exec(clause);
    if (filterContains) {
      const colQuery = (filterContains[1] || '').trim();
      const colIndex = colQuery ? resolveColumnIndex(colQuery, simHeaders, simCols) : 0;
      const needle = filterContains[2].trim();
      if (needle) {
        ops.push({ type: 'filter', colIndex: colIndex >= 0 ? colIndex : 0, operator: 'contains', value: needle });
        continue;
      }
    }

    // 8. Rename column: '把Q4改名为第四季度'
    const renameMatch = /(?:将|把)\s*(.+?)\s*(?:重命名为|改名为|改为)\s*([^\s，,;；]+)/.exec(clause);
    if (renameMatch) {
      const colIndex = resolveColumnIndex(renameMatch[1].trim(), simHeaders, simCols);
      const newName = renameMatch[2].trim();
      if (colIndex >= 0 && newName) {
        ops.push({ type: 'rename', colIndex, newName });
        const renamedMeta = extractHeaderMeta(newName);
        simHeaders[colIndex] = newName;
        simCols[colIndex] = {
          ...simCols[colIndex],
          name: newName,
          ...(renamedMeta.unit || renamedMeta.currency ? { unit: renamedMeta.unit, currency: renamedMeta.currency } : {}),
        };
        continue;
      }
    }
  }

  return ops;
}

const DERIVE_OPERATOR = Object.freeze(Object.assign(Object.create(null), {
  diff: '-',
  sum: '+',
  product: '*',
  ratio: '/',
}));

const VALID_DERIVE_KINDS = new Set(['diff', 'sum', 'product', 'ratio', 'pctChange']);

function derivedReachesCol(derivedCols, fromCol, targetCol, visited = new Set()) {
  if (fromCol === targetCol) return true;
  if (visited.has(fromCol)) return false;
  visited.add(fromCol);
  if (!derivedCols || !Object.prototype.hasOwnProperty.call(derivedCols, fromCol)) return false;
  const dep = derivedCols[fromCol];
  if (!dep || typeof dep !== 'object') return false;
  return (
    (Number.isInteger(dep.leftColIndex) && derivedReachesCol(derivedCols, dep.leftColIndex, targetCol, visited))
    || (Number.isInteger(dep.rightColIndex) && derivedReachesCol(derivedCols, dep.rightColIndex, targetCol, visited))
  );
}

/**
 * Apply one or more deterministic immutable table transforms.
 * Never mutates input `table.headers` or `table.rows`.
 */
export function applyTableTransform(table, opOrOps) {
  const ops = Array.isArray(opOrOps) ? opOrOps : (opOrOps ? [opOrOps] : []);
  let headers = Array.isArray(table?.headers) ? [...table.headers] : [];
  let rows = Array.isArray(table?.rows) ? table.rows.map((r) => (Array.isArray(r) ? [...r] : [])) : [];
  let chartType = table?.chartType || 'bar';
  const derivedCols = Object.create(null);
  if (table?.derivedCols && typeof table.derivedCols === 'object') {
    for (const [k, v] of Object.entries(table.derivedCols)) {
      if (!/^\d+$/.test(k)) continue;
      const colIdx = Number(k);
      if (!Number.isInteger(colIdx) || colIdx < 0 || !v || typeof v !== 'object') continue;
      derivedCols[colIdx] = { ...v };
    }
  }

  const summaries = [];
  let changed = false;

  for (const op of ops) {
    if (!op || !op.type) continue;
    const cols = profileColumns(headers, rows);

    if (op.type === 'chartType') {
      const nextType = ['bar', 'line', 'donut'].includes(op.chartType) ? op.chartType : chartType;
      if (nextType !== chartType) {
        chartType = nextType;
        changed = true;
      }
      const label = nextType === 'line' ? '折线图' : nextType === 'donut' ? '占比环图' : '柱状图';
      summaries.push(`切换为${label}`);
      continue;
    }

    if (op.type === 'sort') {
      const idx = op.colIndex !== undefined ? op.colIndex : resolveColumnIndex(op.column, headers, cols);
      if (!Number.isInteger(idx) || idx < 0 || idx >= headers.length) continue;
      const dir = op.direction === 'asc' ? 1 : -1;

      const dataRows = [];
      const trailingSummary = [];
      for (const r of rows) {
        if (isSummaryRow(r)) trailingSummary.push(r);
        else dataRows.push(r);
      }

      dataRows.sort((a, b) => {
        const na = parseNumber(a[idx]);
        const nb = parseNumber(b[idx]);
        if (na !== null && nb !== null) {
          return (na - nb) * dir;
        }
        if (na !== null) return -1;
        if (nb !== null) return 1;
        return cellRawText(a[idx]).localeCompare(cellRawText(b[idx]), 'zh-CN') * dir;
      });
      rows = [...dataRows, ...trailingSummary];
      changed = true;
      summaries.push(`按「${headers[idx]}」${dir === -1 ? '降序' : '升序'}排列`);
      continue;
    }

    if (op.type === 'filter') {
      const idx = op.colIndex !== undefined ? op.colIndex : resolveColumnIndex(op.column, headers, cols);
      if (!Number.isInteger(idx) || idx < 0 || idx >= headers.length) continue;
      const operator = op.operator || 'positive';
      const cmpVal = typeof op.value === 'number' ? op.value : parseNumber(op.value);
      const beforeCount = rows.length;

      rows = rows.filter((r) => {
        if (isSummaryRow(r)) return false;
        const cell = r[idx];
        if (operator === 'contains') {
          return cellRawText(cell).toLowerCase().includes(String(op.value ?? '').toLowerCase());
        }
        const n = parseNumber(cell);
        if (n === null) return false;
        switch (operator) {
          case 'positive': return n > 0;
          case 'negative': return n < 0;
          case '>':  return cmpVal !== null && n > cmpVal;
          case '>=': return cmpVal !== null && n >= cmpVal;
          case '<':  return cmpVal !== null && n < cmpVal;
          case '<=': return cmpVal !== null && n <= cmpVal;
          case '=':  return cmpVal !== null && Math.abs(n - cmpVal) < 1e-9;
          case '!=': return cmpVal !== null && Math.abs(n - cmpVal) >= 1e-9;
          default: return true;
        }
      });
      changed = true;
      const opDesc = operator === 'positive'
        ? '仅看正增长'
        : operator === 'negative'
          ? '仅看负值'
          : `${operator} ${op.value ?? ''}`;
      summaries.push(`筛选「${headers[idx]}」${opDesc}（保留 ${rows.length}/${beforeCount} 行）`);
      continue;
    }

    if (op.type === 'derive') {
      const leftIdx = op.leftColIndex !== undefined ? op.leftColIndex : resolveColumnIndex(op.leftCol, headers, cols);
      const rightIdx = op.rightColIndex !== undefined ? op.rightColIndex : resolveColumnIndex(op.rightCol, headers, cols);
      if (
        !Number.isInteger(leftIdx) || !Number.isInteger(rightIdx)
        || leftIdx < 0 || rightIdx < 0
        || leftIdx >= headers.length || rightIdx >= headers.length
      ) continue;

      const kind = op.kind === undefined ? 'diff' : String(op.kind);
      if (!VALID_DERIVE_KINDS.has(kind)) continue;
      const leftColMeta = cols[leftIdx];
      const { colHeader, targetCol: existingTarget } = computeDeriveTarget(op.name, kind, leftColMeta, headers);

      // Replace if a column with the same normalized name already exists, else append
      const prevHeaderCount = headers.length;
      let targetCol = existingTarget;
      if (targetCol < 0) {
        targetCol = headers.length;
        headers.push(colHeader);
      } else {
        headers[targetCol] = colHeader;
      }

      for (const r of rows) {
        while (r.length < headers.length) r.push('');
        const lv = parseNumber(r[leftIdx]);
        const rv = parseNumber(r[rightIdx]);
        if (lv === null || rv === null) {
          r[targetCol] = '';
          continue;
        }
        let computed;
        if (kind === 'diff') computed = roundClean(lv - rv);
        else if (kind === 'sum') computed = roundClean(lv + rv);
        else if (kind === 'product') computed = roundClean(lv * rv);
        else if (kind === 'ratio') computed = rv === 0 ? '' : roundClean(lv / rv);
        else if (kind === 'pctChange') {
          computed = rv === 0 ? '' : `${lv - rv >= 0 ? '+' : ''}${roundClean(((lv - rv) / Math.abs(rv)) * 100, 1)}%`;
        }
        r[targetCol] = computed;
      }

      // When overwriting an existing column, clear dependent derived formulas whose operands mutated
      if (targetCol < prevHeaderCount) {
        for (const k of Object.keys(derivedCols)) {
          const dep = derivedCols[k];
          if (dep && (dep.leftColIndex === targetCol || dep.rightColIndex === targetCol)) {
            delete derivedCols[k];
          }
        }
      }

      const createsCycle = targetCol === leftIdx
        || targetCol === rightIdx
        || derivedReachesCol(derivedCols, leftIdx, targetCol)
        || derivedReachesCol(derivedCols, rightIdx, targetCol);

      if (DERIVE_OPERATOR[kind] && !createsCycle) {
        derivedCols[targetCol] = {
          name: colHeader,
          kind,
          operator: DERIVE_OPERATOR[kind],
          leftColIndex: leftIdx,
          rightColIndex: rightIdx,
        };
      } else {
        delete derivedCols[targetCol];
      }
      changed = true;
      summaries.push(`新增计算列「${colHeader}」`);
      continue;
    }

    if (op.type === 'rename') {
      const idx = op.colIndex !== undefined ? op.colIndex : resolveColumnIndex(op.column, headers, cols);
      const newName = String(op.newName ?? '').trim();
      if (!Number.isInteger(idx) || idx < 0 || idx >= headers.length || !newName) continue;
      const oldName = headers[idx];
      headers[idx] = newName;
      if (Object.prototype.hasOwnProperty.call(derivedCols, idx)) derivedCols[idx].name = newName;
      changed = true;
      summaries.push(`将「${oldName}」重命名为「${newName}」`);
    }
  }

  return {
    headers,
    rows,
    chartType,
    derivedCols,
    summary: summaries.length ? summaries.join('；') : '未应用表格变更',
    changed,
  };
}

// ---------------------------------------------------------------- 4. Pure-SVG Chart Geometry Builder

function niceTickStep(span, count = 4) {
  if (!(span > 0) || !Number.isFinite(span)) return 1;
  const raw = span / Math.max(1, count);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const nice = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
  return nice * mag;
}

function buildArcAnnulusPath(cx, cy, rOuter, rInner, startAngle, endAngle) {
  const sweep = endAngle - startAngle;
  // Split full 360deg ring into two 180deg arcs so SVG <path> never collapses to 0 pixels!
  if (sweep >= Math.PI * 2 - 1e-4) {
    const mid = startAngle + Math.PI;
    const ox0 = roundClean(cx + rOuter * Math.cos(startAngle), 2);
    const oy0 = roundClean(cy + rOuter * Math.sin(startAngle), 2);
    const ox1 = roundClean(cx + rOuter * Math.cos(mid), 2);
    const oy1 = roundClean(cy + rOuter * Math.sin(mid), 2);
    const ix0 = roundClean(cx + rInner * Math.cos(startAngle), 2);
    const iy0 = roundClean(cy + rInner * Math.sin(startAngle), 2);
    const ix1 = roundClean(cx + rInner * Math.cos(mid), 2);
    const iy1 = roundClean(cy + rInner * Math.sin(mid), 2);
    return [
      `M ${ox0} ${oy0}`,
      `A ${rOuter} ${rOuter} 0 1 1 ${ox1} ${oy1}`,
      `A ${rOuter} ${rOuter} 0 1 1 ${ox0} ${oy0}`,
      `M ${ix0} ${iy0}`,
      `A ${rInner} ${rInner} 0 1 0 ${ix1} ${iy1}`,
      `A ${rInner} ${rInner} 0 1 0 ${ix0} ${iy0}`,
      'Z',
    ].join(' ');
  }

  const largeArc = sweep > Math.PI ? 1 : 0;
  const ox0 = roundClean(cx + rOuter * Math.cos(startAngle), 2);
  const oy0 = roundClean(cy + rOuter * Math.sin(startAngle), 2);
  const ox1 = roundClean(cx + rOuter * Math.cos(endAngle), 2);
  const oy1 = roundClean(cy + rOuter * Math.sin(endAngle), 2);
  const ix1 = roundClean(cx + rInner * Math.cos(endAngle), 2);
  const iy1 = roundClean(cy + rInner * Math.sin(endAngle), 2);
  const ix0 = roundClean(cx + rInner * Math.cos(startAngle), 2);
  const iy0 = roundClean(cy + rInner * Math.sin(startAngle), 2);
  return `M ${ox0} ${oy0} A ${rOuter} ${rOuter} 0 ${largeArc} 1 ${ox1} ${oy1} L ${ix1} ${iy1} A ${rInner} ${rInner} 0 ${largeArc} 0 ${ix0} ${iy0} Z`;
}

/**
 * Build a pure data-driven SVG chart geometry specification ('bar' | 'line' | 'donut').
 * Consumed directly by CSP-safe renderer svgEl() and PPT handoff.
 */
export function buildChartSpec(headers, rows, options = {}) {
  const rawW = Number(options?.width);
  const rawH = Number(options?.height);
  const rawMaxCats = Number(options?.maxCategories);
  const width = Math.max(200, Math.round(Number.isFinite(rawW) && rawW > 0 ? rawW : 440));
  const height = Math.max(140, Math.round(Number.isFinite(rawH) && rawH > 0 ? rawH : 220));
  const palette = Array.isArray(options?.colors) && options.colors.length ? options.colors : DEFAULT_CHART_COLORS;
  const maxCategories = Math.max(1, Math.round(Number.isFinite(rawMaxCats) && rawMaxCats > 0 ? rawMaxCats : 12));

  const safeHeaders = Array.isArray(headers) ? headers : [];
  const safeRows = Array.isArray(rows) ? rows.filter((r) => Array.isArray(r) && !isSummaryRow(r)) : [];
  const columns = profileColumns(safeHeaders, safeRows);

  const labelColIndex = Number.isInteger(options?.labelColIndex) && options.labelColIndex >= 0 && options.labelColIndex < safeHeaders.length
    ? options.labelColIndex
    : (() => {
        const idx = columns.findIndex((c) => c.type === 'category' || c.type === 'date');
        return idx >= 0 ? idx : 0;
      })();

  let valueColIndices = Array.isArray(options?.valueColIndices) && options.valueColIndices.length
    ? options.valueColIndices.filter((i) => Number.isInteger(i) && i >= 0 && i < safeHeaders.length)
    : columns.filter((c) => c.type === 'currency' || c.type === 'number').map((c) => c.index);

  if (!valueColIndices.length) {
    valueColIndices = columns.filter((c) => c.type === 'percent').map((c) => c.index);
  }
  valueColIndices = valueColIndices.slice(0, 4);

  const type = ['bar', 'line', 'donut'].includes(options?.type) ? options.type : 'bar';

  const emptySpec = {
    type,
    title: String(options?.title || ''),
    width,
    height,
    unit: '',
    categories: [],
    series: [],
    domain: { min: 0, max: 1 },
    zeroY: roundClean(height - 32, 2),
    gridLines: [],
    bars: [],
    lines: [],
    slices: [],
    donutCenter: null,
    xLabels: [],
    legend: [],
    empty: true,
  };

  if (!safeRows.length || !valueColIndices.length) {
    return emptySpec;
  }

  const slicedRows = safeRows.slice(0, maxCategories);
  const categories = slicedRows.map((r, i) => cellRawText(r[labelColIndex]) || `项${i + 1}`);
  const primaryChartCol = columns[valueColIndices[valueColIndices.length - 1]];
  const unit = formatColumnUnit(primaryChartCol);

  const series = valueColIndices.map((colIdx, sIdx) => {
    const colMeta = columns[colIdx];
    const fallbackName = String(safeHeaders[colIdx] ?? `系列${sIdx + 1}`);
    const displayName = colMeta?.hasInlineScale ? stripScaleFromHeader(colMeta.name) : fallbackName;
    return {
      name: displayName,
      colIndex: colIdx,
      color: palette[sIdx % palette.length],
      values: slicedRows.map((r) => {
        const n = parseNumber(r[colIdx]);
        return n === null ? 0 : roundClean(n, 4);
      }),
    };
  });

  const title = String(options?.title || (series.length === 1 ? series[0].name : series.map((s) => s.name).join(' vs ')));

  // Compute domain across all series
  const allVals = series.flatMap((s) => s.values);
  let rawMin = Math.min(...allVals);
  let rawMax = Math.max(...allVals);
  if (type === 'bar') {
    rawMin = Math.min(0, rawMin);
    rawMax = Math.max(0, rawMax);
  }
  if (rawMin === rawMax) {
    if (rawMax === 0) {
      rawMin = 0;
      rawMax = 1;
    } else if (rawMax > 0) {
      rawMin = 0;
      rawMax = rawMax * 1.15;
    } else {
      rawMin = rawMin * 1.15;
      rawMax = 0;
    }
  } else {
    const pad = (rawMax - rawMin) * 0.1;
    if (rawMax > 0) rawMax += pad;
    if (rawMin < 0) rawMin -= pad;
  }

  const step = niceTickStep(rawMax - rawMin, 4);
  const domMin = roundClean(Math.floor(rawMin / step) * step, 4);
  const domMax = roundClean(Math.ceil(rawMax / step) * step, 4);
  const span = domMax - domMin || 1;

  const padLeft = 48;
  const padRight = 18;
  const padTop = 20;
  const padBottom = 34;
  const plotW = Math.max(40, width - padLeft - padRight);
  const plotH = Math.max(40, height - padTop - padBottom);

  const mapY = (val) => roundClean(padTop + ((domMax - val) / span) * plotH, 2);
  const zeroY = mapY(Math.max(domMin, Math.min(domMax, 0)));

  const gridLines = [];
  const tickCount = Math.min(8, Math.max(2, Math.round(span / step)));
  for (let t = 0; t <= tickCount; t++) {
    const val = roundClean(domMin + (span * t) / tickCount, 2);
    gridLines.push({
      y: mapY(val),
      value: val,
      label: formatMetricValue(val, { decimals: Number.isInteger(val) ? 0 : 1 }),
    });
  }

  const bars = [];
  const lines = [];
  const slices = [];
  let donutCenter = null;
  const xLabels = [];
  let legend = series.map((s) => ({ label: s.name, color: s.color }));

  if (type === 'bar') {
    const catCount = categories.length;
    const groupW = plotW / catCount;
    const innerPad = Math.min(12, groupW * 0.18);
    const usableW = Math.max(6, groupW - innerPad * 2);
    const barGap = series.length > 1 ? Math.min(4, usableW * 0.08) : 0;
    const barW = Math.max(4, roundClean((usableW - barGap * (series.length - 1)) / series.length, 2));

    for (let c = 0; c < catCount; c++) {
      const gx = padLeft + c * groupW;
      xLabels.push({
        catIndex: c,
        x: roundClean(gx + groupW / 2, 2),
        y: roundClean(height - 12, 2),
        text: categories[c],
      });
      for (let s = 0; s < series.length; s++) {
        const sCol = columns[series[s].colIndex];
        const val = series[s].values[c];
        const vy = mapY(val);
        const negative = val < 0;
        const y = negative ? zeroY : vy;
        const h = Math.max(1, roundClean(Math.abs(vy - zeroY), 2));
        const x = roundClean(gx + innerPad + s * (barW + barGap), 2);
        bars.push({
          seriesIndex: s,
          catIndex: c,
          x,
          y,
          w: barW,
          h,
          value: val,
          label: formatMetricValue(val, { unit: sCol?.unit || '', currency: sCol?.currency || '' }),
          color: series[s].color,
          negative,
        });
      }
    }
  } else if (type === 'line') {
    const catCount = categories.length;
    const xAt = (c) => (catCount === 1
      ? roundClean(padLeft + plotW / 2, 2)
      : roundClean(padLeft + (c / (catCount - 1)) * plotW, 2));

    for (let c = 0; c < catCount; c++) {
      xLabels.push({
        catIndex: c,
        x: xAt(c),
        y: roundClean(height - 12, 2),
        text: categories[c],
      });
    }

    for (let s = 0; s < series.length; s++) {
      const sCol = columns[series[s].colIndex];
      const pts = series[s].values.map((val, c) => ({
        catIndex: c,
        x: xAt(c),
        y: mapY(val),
        value: val,
        label: formatMetricValue(val, { unit: sCol?.unit || '', currency: sCol?.currency || '' }),
      }));
      const pathD = pts.length
        ? pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ')
        : '';
      lines.push({
        seriesIndex: s,
        name: series[s].name,
        color: series[s].color,
        pathD,
        points: pts,
      });
    }
  } else if (type === 'donut') {
    // Use latest primary series for composition ring
    const targetSeries = series[series.length - 1];
    const tCol = columns[targetSeries.colIndex];
    const absValues = targetSeries.values.map((v) => Math.abs(v));
    const totalAbs = absValues.reduce((a, b) => a + b, 0);
    const cx = roundClean(width * 0.36, 2);
    const cy = roundClean(height * 0.52, 2);
    const rOuter = roundClean(Math.max(24, Math.min(cx - 14, cy - 14, height * 0.4)), 2);
    const rInner = roundClean(rOuter * 0.58, 2);

    if (totalAbs <= 0) {
      return {
        ...emptySpec,
        title,
        unit,
        categories,
        series,
        empty: true,
      };
    }

    let curAngle = -Math.PI / 2;
    for (let c = 0; c < categories.length; c++) {
      const absVal = absValues[c];
      if (absVal <= 0) continue;
      const share = absVal / totalAbs;
      const sweep = share * Math.PI * 2;
      const startAngle = curAngle;
      const endAngle = curAngle + sweep;
      curAngle = endAngle;
      slices.push({
        catIndex: c,
        label: categories[c],
        value: targetSeries.values[c],
        absValue: absVal,
        share: roundClean(share, 6),
        pctText: `${roundClean(share * 100, 1)}%`,
        color: palette[c % palette.length],
        pathD: buildArcAnnulusPath(cx, cy, rOuter, rInner, startAngle, endAngle),
        startAngle: roundClean(startAngle, 4),
        endAngle: roundClean(endAngle, 4),
        negative: targetSeries.values[c] < 0,
      });
    }
    donutCenter = {
      cx,
      cy,
      rOuter,
      rInner,
      totalLabel: targetSeries.name,
      totalValue: formatMetricValue(roundClean(totalAbs, 2), { unit: tCol?.unit || '', currency: tCol?.currency || '' }),
    };
    legend = slices.map((sl) => ({ label: `${sl.label} (${sl.pctText})`, color: sl.color }));
  }

  return {
    type,
    title,
    width,
    height,
    unit,
    categories,
    series,
    domain: { min: domMin, max: domMax },
    zeroY,
    gridLines: type === 'donut' ? [] : gridLines,
    bars,
    lines,
    slices,
    donutCenter,
    xLabels: type === 'donut' ? [] : xLabels,
    legend,
    empty: false,
  };
}
