// Interactive Dual-Document Redline Diff Studio UI (#diffstudio).
// Strictly CSP-safe & XSS-hardened: all clause text rendered strictly via text nodes.
import { dom, clearEl, setChildren } from './dom-helpers.js';
import { isEn, t, translateBackendText, translateDiffTag } from '../i18n.js';

const RISK_FILTERS = [
  { id: 'all', label: '全部', labelEn: 'All' },
  { id: 'high', label: '高风险', labelEn: 'High Risk' },
  { id: 'medium', label: '中风险', labelEn: 'Medium' },
  { id: 'low', label: '低风险', labelEn: 'Low' },
];

const RISK_LABEL_ZH = { high: '高风险', medium: '中风险', low: '低风险' };
const RISK_LABEL_EN = { high: 'High Risk', medium: 'Medium', low: 'Low' };
const riskLabel = (r) => (isEn() ? RISK_LABEL_EN[r] || 'Low' : RISK_LABEL_ZH[r] || '低风险');
const RISK_PILL_CLS = { high: 'high', medium: 'med', low: 'low' };

function baseName(fp) {
  return String(fp || '').split(/[/\\]/).pop() || '';
}

export function mountDiffStudio({ container, api, toast, openStudio }) {
  let result = null;
  let riskFilter = 'all';
  let selectedIds = new Set();
  let busy = false;

  async function runExport(format) {
    if (!result?.diffId || busy || !api?.diff?.export) return false;
    busy = true;
    render();
    try {
      const ids = selectedIds.size ? [...selectedIds] : undefined;
      const res = await api.diff.export({ diffId: result.diffId, format, selectedIds: ids });
      if (res?.ok) {
        toast?.({
          text: isEn()
            ? `Exported redline report ${baseName(res.path)}`
            : `已导出红线报告 ${baseName(res.path)}`,
        });
        return true;
      }
      toast?.({ text: translateBackendText(res?.error) || t('导出红线报告失败', 'Failed to export redline report'), kind: 'error' });
      return false;
    } catch (err) {
      toast?.({ text: translateBackendText(err?.message) || t('导出红线报告失败', 'Failed to export redline report'), kind: 'error' });
      return false;
    } finally {
      busy = false;
      render();
    }
  }

  async function runSendToPpt() {
    if (!result?.diffId || busy || !api?.diff?.sendToPpt) return false;
    busy = true;
    render();
    try {
      const ids = selectedIds.size ? [...selectedIds] : undefined;
      const res = await api.diff.sendToPpt({ diffId: result.diffId, selectedIds: ids });
      if (res?.ok) return true;
      toast?.({ text: translateBackendText(res?.error) || t('生成评审 PPT 失败', 'Failed to generate review PPT'), kind: 'error' });
      return false;
    } catch (err) {
      toast?.({ text: translateBackendText(err?.message) || t('生成评审 PPT 失败', 'Failed to generate review PPT'), kind: 'error' });
      return false;
    } finally {
      busy = false;
      render();
    }
  }

  function render() {
    if (!container) return;
    if (!result) {
      clearEl(container);
      return;
    }

    const hunks = Array.isArray(result.hunks) ? result.hunks : [];
    const stats = result.stats || {};
    const filtered = riskFilter === 'all' ? hunks : hunks.filter((h) => h.risk === riskFilter);
    const nameA = baseName(result.fileA?.name || result.fileA?.path || result.fileA);
    const nameB = baseName(result.fileB?.name || result.fileB?.path || result.fileB);

    const head = dom('div', { class: 'st-head' },
      dom('div', { class: 'st-title-wrap' },
        dom('span', { class: 'st-pill' }, t('红线对比', 'Redline Diff')),
        dom('span', { class: 'st-title', title: `${nameA} ↔ ${nameB}` }, `${nameA || t('原版', 'Baseline')} ↔ ${nameB || t('新版', 'Revised')}`),
      ),
    );

    const hiCount = stats.high ?? hunks.filter((h) => h.risk === 'high').length;
    const medCount = stats.medium ?? hunks.filter((h) => h.risk === 'medium').length;
    const loCount = stats.low ?? hunks.filter((h) => h.risk === 'low').length;

    const statsRow = dom('div', { class: 'diff-stats' },
      dom('span', { class: 'st-pill' }, isEn() ? `${hunks.length} changes` : `共 ${hunks.length} 处变更`),
      dom('span', { class: 'st-pill high' }, isEn() ? `High Risk ${hiCount}` : `高风险 ${hiCount}`),
      dom('span', { class: 'st-pill med' }, isEn() ? `Medium ${medCount}` : `中风险 ${medCount}`),
      dom('span', { class: 'st-pill low' }, isEn() ? `Low ${loCount}` : `低风险 ${loCount}`),
    );

    const filterRow = dom('div', { class: 'st-toolbar' },
      ...RISK_FILTERS.map((f) => dom('button', {
        type: 'button',
        class: 'st-btn' + (riskFilter === f.id ? ' active' : ''),
        dataset: { riskFilter: f.id },
        onclick: () => { riskFilter = f.id; render(); },
      }, t(f.label, f.labelEn))),
    );

    const actionRow = dom('div', { class: 'st-toolbar' },
      dom('button', { type: 'button', class: 'st-btn', disabled: busy, onclick: () => runExport('html') }, t('导出 HTML', 'Export HTML')),
      dom('button', { type: 'button', class: 'st-btn', disabled: busy, onclick: () => runExport('md') }, t('导出 MD', 'Export MD')),
      dom('button', { type: 'button', class: 'st-btn', disabled: busy, onclick: () => runExport('pdf') }, t('导出 PDF', 'Export PDF')),
      dom('button', { type: 'button', class: 'st-btn primary', disabled: busy, onclick: runSendToPpt }, t('生成评审 PPT', 'Build Review PPT')),
    );

    const warnings = Array.isArray(result.warnings)
      ? result.warnings.map((w) => String(w ?? '').trim()).filter(Boolean)
      : [];
    const warnBanner = warnings.length
      ? dom('div', { class: 'diff-warn-box' },
          ...warnings.map((w) => dom('div', { class: 'diff-warn-item' }, translateBackendText(w))),
        )
      : null;

    const list = dom('div', { class: 'diff-list' },
      ...(filtered.length
        ? filtered.map((hk) => dom('div', { class: `diff-card risk-${hk.risk || 'low'}`, dataset: { hunkId: hk.id || '' } },
            dom('div', { class: 'diff-card-head' },
              dom('input', {
                type: 'checkbox',
                checked: selectedIds.has(hk.id),
                onchange: (e) => {
                  if (e.target.checked) selectedIds.add(hk.id);
                  else selectedIds.delete(hk.id);
                },
              }),
              dom('span', { class: 'st-pill ' + (RISK_PILL_CLS[hk.risk] || 'low') }, riskLabel(hk.risk)),
              ...(Array.isArray(hk.tags) ? hk.tags.slice(0, 3).map((tag) => dom('span', { class: 'st-pill' }, translateDiffTag(tag))) : []),
            ),
            hk.before ? dom('div', { class: 'diff-before' }, `- ${String(hk.before)}`) : null,
            hk.after ? dom('div', { class: 'diff-after' }, `+ ${String(hk.after)}`) : null,
            hk.reason ? dom('div', { class: 'diff-reason' }, translateBackendText(hk.reason)) : null,
          ))
        : [dom('div', { class: 'st-muted' }, result.partial
            ? t('在已检查范围内暂未发现差异（存在未检查页面或缺少文本层，详见上方提示）', 'No differences found in checked range (partial check — see warning above)')
            : t('当前风险筛选条件下暂无差异条款', 'No matching diff clauses for this risk filter'))]),
    );

    setChildren(container, head, statsRow, warnBanner, filterRow, actionRow, list);
  }

  function setResult(res, { open = true } = {}) {
    if (!res) return;
    result = res;
    riskFilter = 'all';
    const hunks = Array.isArray(res.hunks) ? res.hunks : [];
    const hi = hunks.filter((h) => h.risk === 'high').map((h) => h.id);
    selectedIds = new Set(hi.length ? hi : hunks.map((h) => h.id));
    render();
    if (open) openStudio?.('diff');
  }

  async function handlePrompt(text) {
    if (!result || !text) return false;
    const q = String(text).trim();
    if (!q) return false;
    if (/(?:导出|生成|保存).{0,6}pdf|\bexport\s+pdf\b/i.test(q)) return runExport('pdf');
    if (/(?:导出|生成|保存).{0,6}(?:md|markdown)|\bexport\s+(?:md|markdown)\b/i.test(q)) return runExport('md');
    if (/(?:导出|生成|保存).{0,6}html|\bexport\s+html\b/i.test(q)) return runExport('html');
    if (/(?:ppt|pptx|评审|汇报|幻灯片|\breview\s+(?:ppt|deck|slides?)\b)/i.test(q)) return runSendToPpt();
    if (/(?:高风险|高危|\bhigh(?:\s*risk)?\b)/i.test(q)) {
      riskFilter = 'high';
      render();
      toast?.({ text: t('已筛选：仅看高风险条款', 'Filtered: High Risk clauses only') });
      return true;
    }
    if (/(?:中风险|中危|\bmedium\b|\bmed\b)/i.test(q)) {
      riskFilter = 'medium';
      render();
      toast?.({ text: t('已筛选：仅看中风险条款', 'Filtered: Medium Risk clauses only') });
      return true;
    }
    if (/(?:低风险|低危|\blow\b)/i.test(q)) {
      riskFilter = 'low';
      render();
      toast?.({ text: t('已筛选：仅看低风险条款', 'Filtered: Low Risk clauses only') });
      return true;
    }
    if (/(?:全部|所有|重置|清除筛选|\ball\b|\breset\b)/i.test(q)) {
      riskFilter = 'all';
      render();
      toast?.({ text: t('已显示全部差异条款', 'Showing all diff clauses') });
      return true;
    }
    toast?.({
      text: t(
        '支持输入：高风险 / 中风险 / 低风险 / 全部 / 导出 HTML / MD / PDF / 生成评审 PPT',
        'Try: high risk / medium / low / all / export HTML / MD / PDF / build review PPT',
      ),
    });
    return false;
  }

  return {
    setResult,
    handlePrompt,
    getResult: () => result,
    render,
  };
}
