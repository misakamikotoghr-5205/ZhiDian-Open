// Interactive Formula Sheet & Pure-SVG Chart Studio UI (#sheetstudio).
// Strictly CSP-safe: pure-SVG charts built via svgEl(), table cells strictly via text nodes (0 XSS).
import { dom, svgEl, clearEl, setChildren } from './dom-helpers.js';
import { isEn, t, translateBackendText } from '../i18n.js';

const CHART_TABS = [
  { type: 'bar', label: '柱状图', labelEn: 'Bar Chart' },
  { type: 'line', label: '折线图', labelEn: 'Line Chart' },
  { type: 'donut', label: '占比环图', labelEn: 'Donut Chart' },
];

function renderChartSvg(spec) {
  const w = Number(spec?.width) || 440;
  const h = Number(spec?.height) || 200;
  const children = [
    svgEl('rect', { x: 0, y: 0, width: w, height: h, rx: 6, fill: '#f8fafc' }),
  ];

  if (!spec || spec.empty) {
    children.push(
      svgEl('text', { x: w / 2, y: h / 2, 'text-anchor': 'middle', fill: '#64748b', 'font-size': 12 }, t('暂无可视化数值列', 'No plottable numeric column')),
    );
    return svgEl('svg', { class: 'sheet-chart-svg', viewBox: `0 0 ${w} ${h}`, role: 'img', 'aria-label': t('数据图表', 'Data chart') }, ...children);
  }

  for (const g of spec.gridLines || []) {
    children.push(
      svgEl('line', { x1: 44, y1: g.y, x2: w - 14, y2: g.y, stroke: '#e2e8f0', 'stroke-width': 1 }),
      svgEl('text', { x: 40, y: g.y + 3, 'text-anchor': 'end', fill: '#64748b', 'font-size': 9 }, String(g.label ?? '')),
    );
  }

  if (spec.type === 'bar') {
    for (const b of spec.bars || []) {
      children.push(
        svgEl('rect', {
          x: b.x,
          y: b.y,
          width: Math.max(2, b.w),
          height: Math.max(2, b.h),
          rx: 2,
          fill: b.color || '#2563eb',
        }),
      );
    }
  } else if (spec.type === 'line') {
    for (const ln of spec.lines || []) {
      if (ln.pathD) {
        children.push(
          svgEl('path', {
            d: ln.pathD,
            fill: 'none',
            stroke: ln.color || '#2563eb',
            'stroke-width': 2.5,
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
          }),
        );
      }
      for (const pt of ln.points || []) {
        children.push(
          svgEl('circle', { cx: pt.x, cy: pt.y, r: 3.5, fill: ln.color || '#2563eb', stroke: '#ffffff', 'stroke-width': 1.2 }),
        );
      }
    }
  } else if (spec.type === 'donut') {
    for (const sl of spec.slices || []) {
      if (sl.pathD) {
        children.push(
          svgEl('path', { d: sl.pathD, fill: sl.color || '#2563eb', stroke: '#ffffff', 'stroke-width': 1.5 }),
        );
      }
    }
    if (spec.donutCenter) {
      children.push(
        svgEl('text', { x: spec.donutCenter.cx, y: spec.donutCenter.cy - 4, 'text-anchor': 'middle', fill: '#0f172a', 'font-size': 12, 'font-weight': '700' }, String(spec.donutCenter.totalValue || '')),
        svgEl('text', { x: spec.donutCenter.cx, y: spec.donutCenter.cy + 12, 'text-anchor': 'middle', fill: '#64748b', 'font-size': 9 }, String(spec.donutCenter.totalLabel || '').slice(0, 12)),
      );
    }
    const legX = Math.round(w * 0.66);
    (spec.legend || []).slice(0, 6).forEach((item, idx) => {
      const ly = 26 + idx * 18;
      children.push(
        svgEl('rect', { x: legX, y: ly - 7, width: 8, height: 8, rx: 2, fill: item.color || '#2563eb' }),
        svgEl('text', { x: legX + 12, y: ly, fill: '#334155', 'font-size': 9.5 }, String(item.label || '').slice(0, 18)),
      );
    });
  }

  for (const xl of spec.xLabels || []) {
    children.push(
      svgEl('text', { x: xl.x, y: xl.y, 'text-anchor': 'middle', fill: '#475569', 'font-size': 9.5 }, String(xl.text || '').slice(0, 8)),
    );
  }

  return svgEl('svg', { class: 'sheet-chart-svg', viewBox: `0 0 ${w} ${h}`, role: 'img', 'aria-label': spec.title || t('数据图表', 'Data chart') }, ...children);
}

export function mountSheetStudio({ container, api, toast, openStudio }) {
  let state = null;
  let sortCol = -1;
  let sortDir = 'desc';
  let busy = false;

  async function runTransform(payload) {
    if (!state?.sessionId || busy || !api?.sheetstudio?.transform) return false;
    busy = true;
    render();
    try {
      const res = await api.sheetstudio.transform({ sessionId: state.sessionId, ...payload });
      if (res?.ok) {
        setState(res, { open: false });
        return true;
      }
      toast?.({ text: translateBackendText(res?.error) || t('表格变换失败', 'Sheet transform failed'), kind: 'error' });
      return false;
    } catch (err) {
      toast?.({ text: translateBackendText(err?.message) || t('表格变换失败', 'Sheet transform failed'), kind: 'error' });
      return false;
    } finally {
      busy = false;
      render();
    }
  }

  async function runUndo() {
    if (!state?.sessionId || !state.canUndo || busy || !api?.sheetstudio?.undo) return false;
    busy = true;
    render();
    try {
      const res = await api.sheetstudio.undo({ sessionId: state.sessionId });
      if (res?.ok) {
        sortCol = -1;
        setState(res, { open: false });
        return true;
      }
      toast?.({ text: translateBackendText(res?.error) || t('没有可撤销的表格操作', 'Nothing to undo'), kind: 'error' });
      return false;
    } catch (err) {
      toast?.({ text: translateBackendText(err?.message) || t('撤销失败', 'Undo failed'), kind: 'error' });
      return false;
    } finally {
      busy = false;
      render();
    }
  }

  async function runExportXlsx() {
    if (!state?.sessionId || busy || !api?.sheetstudio?.exportXlsx) return;
    busy = true;
    render();
    try {
      const res = await api.sheetstudio.exportXlsx({ sessionId: state.sessionId });
      if (res?.ok) {
        const name = String(res.path || '').split(/[/\\]/).pop() || t('报表.xlsx', 'report.xlsx');
        toast?.({
          text: isEn()
            ? `Exported formula workbook ${name} (${res.formulaCount || 0} formulas)`
            : `已导出公式工作簿 ${name}（${res.formulaCount || 0} 个公式）`,
        });
      } else {
        toast?.({ text: translateBackendText(res?.error) || t('导出公式 XLSX 失败', 'Formula XLSX export failed'), kind: 'error' });
      }
    } finally {
      busy = false;
      render();
    }
  }

  async function runSendToPpt() {
    if (!state?.sessionId || busy || !api?.sheetstudio?.sendToPpt) return;
    busy = true;
    render();
    try {
      const res = await api.sheetstudio.sendToPpt({ sessionId: state.sessionId });
      if (!res?.ok) toast?.({ text: translateBackendText(res?.error) || t('送入 PPT 工坊失败', 'Failed to send to PPT Studio'), kind: 'error' });
    } finally {
      busy = false;
      render();
    }
  }

  function render() {
    if (!container) return;
    if (!state) {
      clearEl(container);
      return;
    }

    const headers = Array.isArray(state.headers) ? state.headers : [];
    const rows = Array.isArray(state.rows) ? state.rows : [];
    const kpis = Array.isArray(state.kpis) ? state.kpis : [];
    const anomalies = Array.isArray(state.anomalies) ? state.anomalies : [];
    const activeChartType = state.chartType || state.chartSpec?.type || 'bar';

    const head = dom('div', { class: 'st-head' },
      dom('div', { class: 'st-title-wrap' },
        dom('span', { class: 'st-pill' }, t('表格工坊', 'Formula Sheet')),
        dom('span', { class: 'st-title', title: state.name || '' }, state.name || t('数据透视表', 'Data Pivot')),
        dom('span', { class: 'st-muted' }, isEn() ? `${rows.length} rows × ${headers.length} cols` : `${rows.length} 行 × ${headers.length} 列`),
      ),
      dom('button', {
        type: 'button',
        class: 'st-btn',
        dataset: { sheetUndo: '1' },
        disabled: busy || !state.canUndo || !api?.sheetstudio?.undo,
        title: t('撤销上一步 / 重置筛选', 'Undo / Reset Filter'),
        'aria-label': t('撤销上一步 / 重置筛选', 'Undo / Reset Filter'),
        onclick: runUndo,
      }, t('撤销', 'Undo')),
    );

    const kpiRow = (kpis.length || anomalies.length)
      ? dom('div', { class: 'sheet-kpis' },
          ...kpis.slice(0, 4).map((k) => dom('div', { class: 'sheet-kpi-pill' },
            dom('span', { class: 'st-muted' }, translateBackendText(String(k.label || ''))),
            dom('b', {}, String(k.value ?? '')),
            k.delta ? dom('span', { class: 'st-pill ok' }, translateBackendText(String(k.delta))) : null,
          )),
          ...anomalies.slice(0, 2).map((a) => dom('div', { class: 'sheet-kpi-pill anomaly' },
            dom('span', {}, isEn() ? `Anomaly: ${a.rowLabel || ''} ${a.formattedValue || ''}` : `异常: ${a.rowLabel || ''} ${a.formattedValue || ''}`),
          )),
        )
      : null;

    const toolbar = dom('div', { class: 'st-toolbar' },
      ...CHART_TABS.map((ct) => dom('button', {
        type: 'button',
        class: 'st-btn' + (activeChartType === ct.type ? ' active' : ''),
        dataset: { chartType: ct.type },
        disabled: busy,
        onclick: () => runTransform({ op: { type: 'chartType', chartType: ct.type } }),
      }, t(ct.label, ct.labelEn))),
      dom('button', {
        type: 'button',
        class: 'st-btn',
        disabled: busy,
        onclick: () => {
          const pctCol = (state.columns || []).findIndex((c) => c.type === 'percent');
          const numCol = (state.columns || []).findIndex((c) => c.isNumeric);
          const colIndex = pctCol >= 0 ? pctCol : Math.max(0, numCol);
          void runTransform({ op: { type: 'filter', colIndex, operator: 'positive' } });
        },
      }, t('仅看正增长', 'Positive Only')),
      dom('button', { type: 'button', class: 'st-btn', disabled: busy, onclick: runExportXlsx }, t('导出公式 XLSX', 'Export Formula XLSX')),
      dom('button', { type: 'button', class: 'st-btn primary', disabled: busy, onclick: runSendToPpt }, t('送入 PPT 工坊', 'Send to PPT')),
    );

    const chartWrap = dom('div', { class: 'sheet-chart-wrap' }, renderChartSvg(state.chartSpec));

    const thead = dom('thead', {},
      dom('tr', {},
        ...headers.map((colTitle, colIdx) => {
          const arrow = sortCol === colIdx ? (sortDir === 'asc' ? ' ↑' : ' ↓') : '';
          return dom('th', {
            dataset: { col: String(colIdx) },
            title: t('点击按此列排序', 'Click to sort by this column'),
            onclick: () => {
              if (sortCol === colIdx) sortDir = sortDir === 'desc' ? 'asc' : 'desc';
              else { sortCol = colIdx; sortDir = 'desc'; }
              void runTransform({ op: { type: 'sort', colIndex: colIdx, direction: sortDir } });
            },
          }, `${String(colTitle ?? '')}${arrow}`);
        }),
      ),
    );

    const MAX_PREVIEW_ROWS = 60;
    const tbody = dom('tbody', {},
      ...rows.slice(0, MAX_PREVIEW_ROWS).map((row) => dom('tr', {},
        ...headers.map((_h, colIdx) => {
          const cell = Array.isArray(row) ? row[colIdx] : '';
          const text = (cell && typeof cell === 'object' && Object.prototype.hasOwnProperty.call(cell, 'value'))
            ? String(cell.value ?? '')
            : String(cell ?? '');
          return dom('td', { title: text }, text);
        }),
      )),
    );

    const tableWrap = dom('div', { class: 'sheet-table-wrap' }, dom('table', { class: 'sheet-table' }, thead, tbody));
    const truncNotice = rows.length > MAX_PREVIEW_ROWS
      ? dom('div', { class: 'sheet-trunc-notice', role: 'status' },
          isEn()
            ? `Showing first ${MAX_PREVIEW_ROWS} / ${rows.length} rows; Export XLSX includes all data`
            : `仅展示前 ${MAX_PREVIEW_ROWS} / ${rows.length} 行，导出 XLSX 包含全部数据`)
      : null;
    setChildren(container, head, kpiRow, toolbar, chartWrap, tableWrap, truncNotice);
  }

  function setState(st, { open = true } = {}) {
    if (!st) return;
    if (!state || state.sessionId !== st.sessionId) {
      sortCol = -1;
      sortDir = 'desc';
    }
    state = st;
    render();
    if (open) openStudio?.('sheet');
  }

  async function handlePrompt(text) {
    if (!state?.sessionId || !text) return false;
    return runTransform({ instruction: text });
  }

  return {
    setState,
    handlePrompt,
    getState: () => state,
    render,
  };
}
