// Strictly Electron-free Interactive Formula Sheet Workbench Service (Contract C).
// Opens real .xlsx/.csv/.tsv files (or inline tables), runs deterministic sort/filter/derive/rename/chart
// transforms with Undo history, exports themed multi-sheet OOXML .xlsx workbooks containing real
// allowlisted <f>SUM(...)</f>, <f>AVERAGE(...)</f>, derived row arithmetic, and same-sheet KPI摘要
// formulas, and generates Contract B-compliant PPT Blueprint slides (`kpi-wall` + `chart`/`table`).

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { documentTheme, DEFAULT_DOCUMENT_THEME } from '../../core/document-themes.js';
import {
  analyzeTable,
  applyTableTransform,
  buildChartSpec,
  formatMetricValue,
  isSummaryRow,
  parseNumber,
  parseNumericValue,
  parseTableInstruction,
  profileColumns,
  stripScaleFromHeader,
} from '../../core/table-analytics.js';
import { readText } from './convert.js';
import {
  colName,
  detectDelimiter,
  fitTable,
  parseCsv,
  readXlsx,
  toMarkdownTable,
  writeXlsx,
} from './sheet.js';

const MAX_UNDO_HISTORY = 30;

// ---------------------------------------------------------------- Self-contained safe atomic path helper

function cleanFilenamePart(name, fallback = '结果') {
  let s = [...String(name ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_')
    .replace(/[. ]+$/, '')
    .trim()]
    .slice(0, 120)
    .join('')
    .replace(/[. ]+$/, '');
  if (!s || s === '.' || s === '..') s = fallback;
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s)) s = `_${s}`;
  return s;
}

function safeFreePath(dir, name) {
  const str = String(name ?? '');
  const ext = path.extname(str) || (/^\.[A-Za-z0-9]{1,8}$/.test(str) ? str : '');
  const rawStem = ext === str ? '' : str.slice(0, str.length - ext.length);
  const stem = cleanFilenamePart(rawStem, '结果');
  const safeExt = ext ? `.${cleanFilenamePart(ext.slice(1), 'out')}` : '';
  for (let i = 1; i < 500; i++) {
    const candidate = path.join(dir, i === 1 ? `${stem}${safeExt}` : `${stem} (${i})${safeExt}`);
    if (!fs.existsSync(candidate)) return candidate;
  }
  return path.join(dir, `${stem}-${Date.now()}${safeExt}`);
}

function saveFileAtomic(dir, name, data) {
  fs.mkdirSync(dir, { recursive: true });
  for (let attempt = 0; attempt < 25; attempt++) {
    const file = safeFreePath(dir, name);
    try {
      fs.writeFileSync(file, data, { flag: 'wx' });
      return file;
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err;
    }
  }
  throw new Error('保存工作簿失败：目标目录文件名冲突');
}

function roundClean(n, places = 4) {
  if (!Number.isFinite(n)) return 0;
  const f = 10 ** places;
  const r = Math.round((n + Number.EPSILON) * f) / f;
  return Object.is(r, -0) ? 0 : r;
}

function cloneDerivedCols(src) {
  const out = Object.create(null);
  if (src && typeof src === 'object') {
    for (const [k, v] of Object.entries(src)) {
      const idx = Number(k);
      if (!Number.isInteger(idx) || idx < 0 || !v || typeof v !== 'object') continue;
      out[idx] = { ...v };
    }
  }
  return out;
}

function isDerivedFormulaAcyclic(derivedCols, startCol) {
  const state = new Map(); // 1 = visiting, 2 = clean
  const dfs = (c) => {
    const st = state.get(c);
    if (st === 1) return false;
    if (st === 2) return true;
    if (!derivedCols || !Object.prototype.hasOwnProperty.call(derivedCols, c)) {
      state.set(c, 2);
      return true;
    }
    const d = derivedCols[c];
    if (!d || typeof d !== 'object') {
      state.set(c, 2);
      return true;
    }
    if (!Number.isInteger(d.leftColIndex) || !Number.isInteger(d.rightColIndex)) return false;
    if (d.leftColIndex === c || d.rightColIndex === c) return false;
    state.set(c, 1);
    if (!dfs(d.leftColIndex) || !dfs(d.rightColIndex)) return false;
    state.set(c, 2);
    return true;
  };
  return dfs(startCol);
}

function cloneState(state) {
  return {
    headers: [...state.headers],
    rows: state.rows.map((r) => [...r]),
    chartType: state.chartType,
    derivedCols: cloneDerivedCols(state.derivedCols),
  };
}

// ---------------------------------------------------------------- SheetStudioService

export class SheetStudioService {
  constructor({ defaultOutputDir = '', defaultTemplate = DEFAULT_DOCUMENT_THEME, maxSessions = 24 } = {}) {
    this.defaultOutputDir = defaultOutputDir;
    this.defaultTemplate = defaultTemplate;
    this.maxSessions = Math.max(1, Number(maxSessions) || 24);
    this.sessions = new Map();
  }

  _evictIfNeeded() {
    while (this.sessions.size >= this.maxSessions) {
      const oldestKey = this.sessions.keys().next().value;
      if (oldestKey === undefined) break;
      this.sessions.delete(oldestKey);
    }
  }

  _touchSession(sessionId) {
    const s = this.sessions.get(sessionId);
    if (!s) return null;
    this.sessions.delete(sessionId);
    this.sessions.set(sessionId, s);
    return s;
  }

  _buildSnapshot(session, summary = '') {
    const analysis = analyzeTable(session.headers, session.rows);
    const chartSpec = buildChartSpec(session.headers, session.rows, {
      type: session.chartType,
      labelColIndex: analysis.labelColIndex,
      valueColIndices: analysis.valueColIndices,
    });
    return {
      ok: true,
      sessionId: session.sessionId,
      name: session.name,
      filePath: session.filePath,
      headers: [...session.headers],
      rows: session.rows.map((r) => [...r]),
      columns: analysis.columns,
      kpis: analysis.kpis,
      anomalies: analysis.anomalies,
      chartSpec,
      chartType: session.chartType,
      sheetNames: [...session.sheetNames],
      canUndo: session.history.length > 0,
      ...(summary ? { summary } : {}),
    };
  }

  async open({ filePath, name, headers, rows, sheetIndex = 0 } = {}) {
    try {
      let tableHeaders = [];
      let tableRows = [];
      let sheetName = String(name ?? '').trim();
      let sheetNames = [];
      const targetPath = typeof filePath === 'string' ? filePath.trim() : '';

      if (targetPath) {
        if (!fs.existsSync(targetPath)) {
          return { ok: false, error: `找不到表格文件：${path.basename(targetPath)}` };
        }
        const ext = path.extname(targetPath).toLowerCase();
        const stem = path.basename(targetPath, ext);
        if (ext === '.xlsx') {
          const buf = fs.readFileSync(targetPath);
          const allSheets = await readXlsx(buf, { formatPercent: true });
          const visible = allSheets.filter((s) => !s.hidden);
          const usable = visible.length ? visible : allSheets;
          if (!usable.length) {
            return { ok: false, error: '该工作簿不包含任何可读取的工作表' };
          }
          sheetNames = usable.map((s) => s.name);
          const idx = Math.max(0, Math.min(usable.length - 1, Number(sheetIndex) || 0));
          const chosen = usable[idx];
          const fitted = fitTable(chosen.rows);
          if (!fitted.rows.length) {
            return { ok: false, error: `工作表「${chosen.name}」为空，没有可分析的数据` };
          }
          tableHeaders = fitted.rows[0].map((v, i) => String(v ?? '').trim() || `列${i + 1}`);
          tableRows = fitted.rows.slice(1).map((r) => {
            const copy = new Array(tableHeaders.length).fill('');
            for (let c = 0; c < tableHeaders.length; c++) copy[c] = r[c] ?? '';
            return copy;
          });
          if (!sheetName) sheetName = chosen.name || stem;
        } else if (ext === '.csv' || ext === '.tsv' || ext === '.txt') {
          const text = readText(targetPath);
          if (!text.trim()) {
            return { ok: false, error: '表格文件内容为空，没有可分析的数据' };
          }
          const delim = ext === '.tsv' ? '\t' : detectDelimiter(text);
          const fitted = fitTable(parseCsv(text, delim));
          if (!fitted.rows.length) {
            return { ok: false, error: '未能从表格文件解析出有效数据行' };
          }
          tableHeaders = fitted.rows[0].map((v, i) => String(v ?? '').trim() || `列${i + 1}`);
          tableRows = fitted.rows.slice(1).map((r) => {
            const copy = new Array(tableHeaders.length).fill('');
            for (let c = 0; c < tableHeaders.length; c++) copy[c] = r[c] ?? '';
            return copy;
          });
          if (!sheetName) sheetName = stem;
          sheetNames = [sheetName];
        } else {
          return { ok: false, error: `暂不支持该表格格式：${ext || '未知'}（请使用 .xlsx、.csv 或 .tsv）` };
        }
      } else if (Array.isArray(headers) && headers.length > 0 && Array.isArray(rows)) {
        tableHeaders = headers.map((h, i) => String(h ?? '').trim() || `列${i + 1}`);
        tableRows = rows.map((r) => {
          const copy = new Array(tableHeaders.length).fill('');
          for (let c = 0; c < tableHeaders.length; c++) copy[c] = r?.[c] ?? '';
          return copy;
        });
        if (!sheetName) sheetName = '数据透视表';
        sheetNames = [sheetName];
      } else {
        return { ok: false, error: '请提供有效的表格文件路径或表头/数据行' };
      }

      if (!tableHeaders.length) {
        return { ok: false, error: '表头为空，无法初始化数据工坊' };
      }

      const initialAnalysis = analyzeTable(tableHeaders, tableRows);
      const sessionId = `sheet_${crypto.randomBytes(6).toString('hex')}`;
      const session = {
        sessionId,
        name: sheetName || '数据表',
        filePath: targetPath,
        sheetNames,
        headers: tableHeaders,
        rows: tableRows,
        chartType: initialAnalysis.recommendedChartType || 'bar',
        derivedCols: Object.create(null),
        history: [],
        createdAt: Date.now(),
      };

      this._evictIfNeeded();
      this.sessions.set(sessionId, session);
      return this._buildSnapshot(session);
    } catch (err) {
      return { ok: false, error: err?.message || '打开表格工坊失败' };
    }
  }

  async transform({ sessionId, op, instruction } = {}) {
    try {
      const session = this._touchSession(sessionId);
      if (!session) {
        return { ok: false, error: '找不到对应的表格工坊会话，请重新打开表格' };
      }

      const ops = [];
      if (op) {
        if (Array.isArray(op)) ops.push(...op);
        else ops.push(op);
      }
      if (typeof instruction === 'string' && instruction.trim()) {
        const cols = profileColumns(session.headers, session.rows);
        const parsed = parseTableInstruction(instruction, session.headers, cols);
        ops.push(...parsed);
      }

      if (!ops.length) {
        return this._buildSnapshot(session, '未识别到可执行的表格变换指令');
      }

      const prevState = cloneState(session);
      const result = applyTableTransform(session, ops);
      if (result.changed) {
        session.history.push(prevState);
        if (session.history.length > MAX_UNDO_HISTORY) {
          session.history.shift();
        }
        session.headers = result.headers;
        session.rows = result.rows;
        session.chartType = result.chartType;
        session.derivedCols = cloneDerivedCols(result.derivedCols);
      }

      return this._buildSnapshot(session, result.summary);
    } catch (err) {
      return { ok: false, error: err?.message || '执行表格变换失败' };
    }
  }

  undo({ sessionId } = {}) {
    const session = this._touchSession(sessionId);
    if (!session) {
      return { ok: false, error: '找不到对应的表格工坊会话' };
    }
    if (!session.history.length) {
      return this._buildSnapshot(session, '没有可撤销的历史步骤');
    }
    const prev = session.history.pop();
    session.headers = prev.headers;
    session.rows = prev.rows;
    session.chartType = prev.chartType;
    session.derivedCols = cloneDerivedCols(prev.derivedCols);
    return this._buildSnapshot(session, '已撤销上一步表格操作');
  }

  get(arg) {
    const sessionId = typeof arg === 'string' ? arg : arg?.sessionId;
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    return this._buildSnapshot(session);
  }

  toMarkdown({ sessionId, maxRows = 200 } = {}) {
    const session = this.sessions.get(sessionId);
    if (!session) {
      return { ok: false, error: '找不到对应的表格工坊会话' };
    }
    const limit = Math.max(1, Number(maxRows) || 200);
    const md = toMarkdownTable([session.headers, ...session.rows.slice(0, limit)]);
    return { ok: true, markdown: md };
  }

  async exportFormulaXlsx({ sessionId, template, outputDir } = {}) {
    try {
      const session = this._touchSession(sessionId);
      if (!session) {
        return { ok: false, error: '找不到对应的表格工坊会话' };
      }

      const theme = documentTheme(template || this.defaultTemplate);
      const analysis = analyzeTable(session.headers, session.rows);
      const cols = analysis.columns;

      // Strip any existing trailing summary rows so re-export never double-sums
      const dataRows = session.rows.filter((r) => !isSummaryRow(r));
      const numericColSet = new Set(
        cols.filter((c) => c.type === 'currency' || c.type === 'number').map((c) => c.index),
      );

      const numericColsList = [...numericColSet].sort((a, b) => a - b);
      let formulaCount = 0;

      // If every column is numeric and summary rows will be appended, prepend a '项目' label column
      // so '合计'/'均值' are never overwritten by SUM/AVERAGE formulas.
      const allNumericTable = dataRows.length >= 1
        && numericColsList.length >= 1
        && cols.length > 0
        && !cols.some((c) => !c.isNumeric);
      const colShift = allNumericTable ? 1 : 0;

      // Sheet 1: Data + Derived row formulas + SUM / AVERAGE summary rows
      const normalizedHeaders = session.headers.map((h, c) => (
        cols[c]?.hasInlineScale ? stripScaleFromHeader(h) : String(h ?? '')
      ));
      const sheet1Headers = allNumericTable
        ? ['项目', ...normalizedHeaders]
        : normalizedHeaders;
      const sheet1Rows = [sheet1Headers];
      const colSums = new Map();
      const colCounts = new Map();

      for (let r = 0; r < dataRows.length; r++) {
        const excelRow = r + 2;
        const srcRow = dataRows[r];
        const outRow = allNumericTable ? [`第${r + 1}行`] : [];

        for (let c = 0; c < session.headers.length; c++) {
          const derived = session.derivedCols && Object.prototype.hasOwnProperty.call(session.derivedCols, c)
            ? session.derivedCols[c]
            : null;
          const rawCell = srcRow[c];

          const validDerived = Boolean(
            derived
            && typeof derived.operator === 'string'
            && derived.operator
            && Number.isInteger(derived.leftColIndex)
            && Number.isInteger(derived.rightColIndex)
            && derived.leftColIndex !== c
            && derived.rightColIndex !== c
            && numericColSet.has(derived.leftColIndex)
            && numericColSet.has(derived.rightColIndex)
            && isDerivedFormulaAcyclic(session.derivedCols, c),
          );

          if (validDerived) {
            const numVal = parseNumber(rawCell);
            const leftRef = `${colName(derived.leftColIndex + colShift)}${excelRow}`;
            const rightRef = `${colName(derived.rightColIndex + colShift)}${excelRow}`;
            if (numVal !== null) {
              const cleanVal = roundClean(numVal);
              outRow.push({
                formula: `${leftRef}${derived.operator}${rightRef}`,
                value: cleanVal,
              });
              formulaCount++;
              colSums.set(c, (colSums.get(c) || 0) + cleanVal);
              colCounts.set(c, (colCounts.get(c) || 0) + 1);
            } else {
              outRow.push(rawCell ?? '');
            }
          } else if (numericColSet.has(c)) {
            const parsed = parseNumericValue(rawCell);
            if (parsed) {
              // Emit clean numeric cell so Excel/LibreOffice SUM/AVERAGE evaluate natively
              const numVal = roundClean(parsed.scale === 1 ? parsed.rawNumber : parsed.value);
              outRow.push(numVal);
              colSums.set(c, (colSums.get(c) || 0) + numVal);
              colCounts.set(c, (colCounts.get(c) || 0) + 1);
            } else {
              outRow.push(rawCell ?? '');
            }
          } else {
            outRow.push(rawCell ?? '');
          }
        }
        sheet1Rows.push(outRow);
      }

      const dataEndRow = dataRows.length + 1;

      if (dataRows.length >= 1 && numericColsList.length >= 1) {
        const totalWidth = session.headers.length + colShift;
        const sumRow = new Array(totalWidth).fill('');
        const avgRow = new Array(totalWidth).fill('');
        const lblIdx = allNumericTable
          ? 0
          : (analysis.labelColIndex >= 0 && !numericColSet.has(analysis.labelColIndex)
              ? analysis.labelColIndex
              : Math.max(0, cols.findIndex((c) => !numericColSet.has(c.index))));
        sumRow[lblIdx] = '合计';
        avgRow[lblIdx] = '均值';

        for (const c of numericColsList) {
          const outCol = c + colShift;
          const letter = colName(outCol);
          const count = colCounts.get(c) || 0;
          const total = roundClean(colSums.get(c) || 0);
          const avg = count > 0 ? roundClean(total / count) : 0;
          sumRow[outCol] = { formula: `SUM(${letter}2:${letter}${dataEndRow})`, value: total };
          avgRow[outCol] = { formula: `AVERAGE(${letter}2:${letter}${dataEndRow})`, value: avg };
          formulaCount += 2;
        }
        sheet1Rows.push(sumRow, avgRow);
      }

      // Sheet 2: KPI摘要 (strictly same-sheet COUNT formula; NEVER cross-sheet '!' refs!)
      const kpiRows = [['指标项', '指标数值', '单位', '变化 / 洞察说明']];
      for (const kpi of analysis.kpis) {
        const colMeta = kpi.colIndex !== undefined ? cols[kpi.colIndex] : null;
        kpiRows.push([
          kpi.label,
          typeof kpi.rawValue === 'number' ? roundClean(kpi.rawValue) : kpi.value,
          colMeta?.unit || colMeta?.currency || '',
          kpi.delta ? `${kpi.value}（${kpi.delta}）` : kpi.value,
        ]);
      }
      for (const anom of analysis.anomalies) {
        const colMeta = cols[anom.colIndex];
        kpiRows.push([
          `异动 · ${anom.rowLabel}`,
          roundClean(anom.value),
          colMeta?.unit || colMeta?.currency || '',
          `${anom.badge} ${anom.reason}`,
        ]);
      }
      if (kpiRows.length === 1) {
        kpiRows.push(['数据行数', dataRows.length, '行', `共 ${session.headers.length} 列`]);
      }
      const kpiNumericEndRow = kpiRows.length;
      const numericKpiCount = kpiRows.slice(1).filter((r) => typeof r[1] === 'number' && Number.isFinite(r[1])).length;
      kpiRows.push([
        '已统计指标数',
        { formula: `COUNT(B2:B${kpiNumericEndRow})`, value: numericKpiCount },
        '项',
        '由公式自动统计',
      ]);
      formulaCount++;

      const sheet1Name = session.name || '数据表';
      const sheetsPayload = [
        { name: sheet1Name, rows: sheet1Rows },
        { name: 'KPI摘要', rows: kpiRows },
      ];

      const buffer = await writeXlsx(sheetsPayload, { template: theme.id });
      const targetDir = (typeof outputDir === 'string' && outputDir.trim())
        ? outputDir.trim()
        : (session.filePath ? path.dirname(session.filePath) : (this.defaultOutputDir || os.tmpdir()));
      const stem = session.filePath
        ? path.basename(session.filePath, path.extname(session.filePath))
        : sheet1Name;
      const outPath = saveFileAtomic(targetDir, `${stem}-公式分析.xlsx`, buffer);

      return {
        ok: true,
        path: outPath,
        formulaCount,
        sheets: sheetsPayload.map((s) => s.name),
        template: theme.id,
        bytes: buffer.length,
      };
    } catch (err) {
      return { ok: false, error: err?.message || '导出公式 Excel 失败' };
    }
  }

  toPptSlides({ sessionId } = {}) {
    const session = this._touchSession(sessionId);
    if (!session) {
      return { ok: false, error: '找不到对应的表格工坊会话', slides: [], sourceFile: null };
    }

    const analysis = analyzeTable(session.headers, session.rows);
    const chartSpec = buildChartSpec(session.headers, session.rows, {
      type: session.chartType,
      labelColIndex: analysis.labelColIndex,
      valueColIndices: analysis.valueColIndices,
    });

    const sourceName = session.filePath ? path.basename(session.filePath) : `${session.name}.xlsx`;
    const sourceFile = {
      path: session.filePath || '',
      name: sourceName,
      kind: 'sheet',
    };

    const slides = [];

    // Slide 1: Contract B `kpi-wall`
    const kpiCards = analysis.kpis.slice(0, 4).map((k) => ({
      label: k.label,
      value: k.value,
      ...(k.delta ? { delta: k.delta } : {}),
    }));
    if (!kpiCards.length) {
      kpiCards.push(
        { label: '数据行数', value: String(session.rows.length) },
        { label: '字段列数', value: String(session.headers.length) },
      );
    }
    const insightPoints = analysis.anomalies.slice(0, 3).map((a) => `${a.badge} ${a.reason}`);
    if (!insightPoints.length) {
      insightPoints.push(`数据来源：${sourceName}（共 ${session.rows.length} 行 × ${session.headers.length} 列）`);
    }

    slides.push({
      id: `sheet_kpi_${session.sessionId}`,
      enabled: true,
      layout: 'kpi-wall',
      eyebrow: '数据洞察 / KPI',
      title: `${session.name} · 核心指标总览`,
      subtitle: `基于 ${sourceName} 自动提炼 ${kpiCards.length} 项关键指标与异动亮点`,
      kpis: kpiCards,
      points: insightPoints,
      sourceRefs: [sourceName],
      notes: insightPoints.join('\n'),
    });

    // Slide 2: Contract B `chart` (with 'donut' -> 'doughnut' normalization!) or `table` fallback
    const tablePayload = {
      headers: [...session.headers],
      rows: session.rows.slice(0, 12).map((r) => r.map((c) => String(c ?? ''))),
    };

    const hasChartData = chartSpec.categories.length > 0 && chartSpec.series.length > 0;
    let pptChartType = session.chartType === 'donut'
      ? 'doughnut'
      : (session.chartType === 'line' ? 'line' : 'bar');

    if (pptChartType === 'doughnut' && hasChartData) {
      const primary = chartSpec.series[chartSpec.series.length - 1];
      const totalAbs = primary.values.reduce((acc, v) => acc + Math.abs(v), 0);
      if (totalAbs <= 0) {
        pptChartType = 'bar';
      }
    }

    if (hasChartData && (!chartSpec.empty || pptChartType === 'bar')) {
      let pptSeries;
      if (pptChartType === 'doughnut') {
        // Single non-negative series for pptxgenjs doughnut chart safety
        const primary = chartSpec.series[chartSpec.series.length - 1];
        pptSeries = [{
          name: primary.name,
          values: primary.values.map((v) => Math.abs(v)),
        }];
      } else {
        pptSeries = chartSpec.series.slice(0, 4).map((s) => ({
          name: s.name,
          values: [...s.values],
        }));
      }

      slides.push({
        id: `sheet_chart_${session.sessionId}`,
        enabled: true,
        layout: 'chart',
        eyebrow: '可视化 / CHART',
        title: `${session.name} · ${chartSpec.title || '趋势与对比分析'}`,
        subtitle: chartSpec.unit ? `单位：${chartSpec.unit} · 来源：${sourceName}` : `来源：${sourceName}`,
        chart: {
          type: pptChartType,
          categories: [...chartSpec.categories],
          series: pptSeries,
        },
        table: tablePayload,
        sourceRefs: [sourceName],
        notes: `图表类型：${pptChartType}；分类：${chartSpec.categories.join('、')}`,
      });
    } else {
      slides.push({
        id: `sheet_table_${session.sessionId}`,
        enabled: true,
        layout: 'table',
        eyebrow: '数据明细 / TABLE',
        title: `${session.name} · 明细汇总`,
        subtitle: `来源：${sourceName}`,
        table: tablePayload,
        sourceRefs: [sourceName],
        notes: `共 ${session.rows.length} 行数据`,
      });
    }

    return {
      ok: true,
      slides,
      sourceFile,
    };
  }
}
