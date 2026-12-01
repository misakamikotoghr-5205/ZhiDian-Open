// Interactive PPT Blueprint Studio UI (#pptstudio).
// Strictly CSP-safe: all DOM built via dom() + textContent + CSSOM style objects.
import { DOCUMENT_THEMES } from '../../core/document-themes.js';
import { dom, clearEl, setChildren } from './dom-helpers.js';
import { isEn, t, translateBackendText, translateThemeDesc, translateThemeLabel } from '../i18n.js';

const SLIDE_LAYOUTS = ['cover', 'agenda', 'pillars', 'bento', 'compare', 'kpi-wall', 'timeline', 'chart', 'table', 'hero-image', 'closing'];
const LAYOUT_LABELS_ZH = {
  cover: '封面', agenda: '目录', pillars: '三栏支柱', bento: 'Bento 卡片',
  compare: '左右对比', 'kpi-wall': 'KPI 指标墙', timeline: '时间轴路线',
  chart: '原生图表', table: '数据表格', 'hero-image': '视觉大图', closing: '结尾致谢',
};
const LAYOUT_LABELS_EN = {
  cover: 'Cover', agenda: 'Agenda', pillars: '3-Column Pillars', bento: 'Bento Cards',
  compare: 'Side-by-Side', 'kpi-wall': 'KPI Wall', timeline: 'Timeline',
  chart: 'Native Chart', table: 'Data Table', 'hero-image': 'Hero Visual', closing: 'Closing',
};
const layoutLabel = (l) => (isEn() ? LAYOUT_LABELS_EN[l] : LAYOUT_LABELS_ZH[l]) || l;

const AUDIENCE_KEYS = ['executive', 'pitch', 'detailed'];
const audienceLabel = (k) => (isEn()
  ? { executive: 'Executive', pitch: 'Pitch Deck', detailed: 'Deep Dive' }[k]
  : { executive: '高管汇报', pitch: '路演提案', detailed: '详细分析' }[k]) || k;

export function mountPptStudio({ container, api, toast, openStudio }) {
  let blueprint = null;
  let selectedSlideId = '';
  let auditResult = null;
  let selectedSuggestionIds = new Set();
  let busy = false;
  let refineChain = Promise.resolve();

  function runRefine(payload) {
    if (!blueprint || !api?.ppt?.refine) return Promise.resolve(false);
    const task = refineChain.then(async () => {
      if (!blueprint) return false;
      busy = true;
      try {
        const res = await api.ppt.refine({ blueprintId: blueprint.id, ...payload });
        if (!res?.ok) {
          toast?.({ text: translateBackendText(res?.error) || t('修改蓝图失败', 'Failed to refine blueprint'), kind: 'error' });
          return false;
        }
        if (res.blueprint) {
          setBlueprint(res.blueprint, { open: false });
        }
        return true;
      } catch (err) {
        toast?.({ text: translateBackendText(err?.message) || t('修改蓝图失败', 'Failed to refine blueprint'), kind: 'error' });
        return false;
      } finally {
        busy = false;
        render();
      }
    });
    refineChain = task.catch(() => {});
    return task;
  }

  async function runAudit() {
    await refineChain;
    if (!blueprint || busy || !api?.ppt?.audit) return;
    busy = true;
    render();
    try {
      const res = await api.ppt.audit({ blueprintId: blueprint.id });
      if (res?.ok) {
        auditResult = res;
        selectedSuggestionIds = new Set((res.suggestions || []).map((s) => s.id));
      } else {
        toast?.({ text: translateBackendText(res?.error) || t('审美自检失败', 'Self-audit failed'), kind: 'error' });
      }
    } catch (err) {
      toast?.({ text: translateBackendText(err?.message) || t('审美自检失败', 'Self-audit failed'), kind: 'error' });
    } finally {
      busy = false;
      render();
    }
  }

  async function runExport() {
    await refineChain;
    if (!blueprint || busy || !api?.ppt?.export) return;
    busy = true;
    render();
    try {
      const res = await api.ppt.export({ blueprintId: blueprint.id });
      if (res?.ok) {
        const name = String(res.path || '').split(/[/\\]/).pop() || t('演示文稿.pptx', 'presentation.pptx');
        toast?.({
          text: isEn()
            ? `Exported ${name} (${res.slides || 0} slides · ${res.charts || 0} charts)`
            : `已导出 ${name}（${res.slides || 0} 页 · ${res.charts || 0} 图表）`,
        });
      } else {
        toast?.({ text: translateBackendText(res?.error) || t('导出 PPTX 失败', 'PPTX export failed'), kind: 'error' });
      }
    } catch (err) {
      toast?.({ text: translateBackendText(err?.message) || t('导出 PPTX 失败', 'PPTX export failed'), kind: 'error' });
    } finally {
      busy = false;
      render();
    }
  }

  async function runUndo() {
    await refineChain;
    if (!blueprint || !blueprint.canUndo || busy || !api?.ppt?.undo) return;
    busy = true;
    render();
    try {
      const res = await api.ppt.undo({ blueprintId: blueprint.id });
      if (res?.ok && res.blueprint) setBlueprint(res.blueprint, { open: false });
      else if (!res?.ok) toast?.({ text: translateBackendText(res?.error) || t('撤销失败', 'Undo failed'), kind: 'error' });
    } finally {
      busy = false;
      render();
    }
  }

  function renderAuditPanel() {
    if (!auditResult) return null;
    const suggestions = Array.isArray(auditResult.suggestions) ? auditResult.suggestions : [];
    return dom('div', { class: 'ppt-audit-box' },
      dom('div', { class: 'st-head' },
        dom('span', { class: 'st-pill' }, isEn()
          ? `9B Self-Audit ${auditResult.scoreBefore ?? '--'} → ${auditResult.scoreAfterProjected ?? '--'}`
          : `9B 自检评分 ${auditResult.scoreBefore ?? '--'} → ${auditResult.scoreAfterProjected ?? '--'}`),
        suggestions.length > 0
          ? dom('button', {
              type: 'button',
              class: 'st-btn primary',
              disabled: busy,
              onclick: async () => {
                const chosen = suggestions.filter((s) => selectedSuggestionIds.has(s.id) && s.patch);
                for (const s of chosen) {
                  await runRefine({ patch: s.patch });
                }
                auditResult = null;
                render();
              },
            }, t('应用已选优化', 'Apply Selected'))
          : dom('span', { class: 'st-muted' }, t('版面均衡，无需调整', 'Layout balanced — no adjustments needed')),
      ),
      ...suggestions.slice(0, 6).map((s) => dom('div', { class: 'ppt-audit-item' },
        dom('label', { class: 'ppt-row' },
          dom('input', {
            type: 'checkbox',
            checked: selectedSuggestionIds.has(s.id),
            onchange: (e) => {
              if (e.target.checked) selectedSuggestionIds.add(s.id);
              else selectedSuggestionIds.delete(s.id);
            },
          }),
          dom('span', {}, translateBackendText(s.title || s.id)),
        ),
        s.patch
          ? dom('button', {
              type: 'button',
              class: 'ppt-mini-btn',
              disabled: busy,
              onclick: () => runRefine({ patch: s.patch }),
            }, t('应用', 'Apply'))
          : null,
      )),
    );
  }

  function renderInspector(slide) {
    if (!slide) return dom('div', { class: 'ppt-inspector' }, dom('span', { class: 'st-muted' }, t('请选择左侧幻灯片进行编辑', 'Select a slide on the left to edit')));
    const layoutSelect = dom('select', {
      class: 'st-select',
      disabled: busy,
      onchange: (e) => runRefine({ patch: { op: 'setSlideLayout', slideId: slide.id, layout: e.target.value } }),
    }, ...SLIDE_LAYOUTS.map((l) => dom('option', { value: l, selected: l === slide.layout }, layoutLabel(l))));

    const titleInput = dom('input', {
      type: 'text',
      class: 'st-input',
      value: translateBackendText(slide.title || ''),
      placeholder: t('幻灯片标题', 'Slide title'),
      onchange: (e) => runRefine({ patch: { op: 'updateSlide', slideId: slide.id, patch: { title: e.target.value } } }),
    });

    const pointsText = Array.isArray(slide.points) ? slide.points.join('\n') : '';
    const pointsArea = dom('textarea', {
      class: 'st-textarea',
      rows: '4',
      value: pointsText,
      placeholder: t('每行一条要点（失焦自动同步）', 'One bullet per line (syncs on blur)'),
      onchange: (e) => {
        const pts = e.target.value.split('\n').map((l) => l.trim()).filter(Boolean);
        void runRefine({ patch: { op: 'updateSlide', slideId: slide.id, patch: { points: pts } } });
      },
    });

    const extras = [];
    if (slide.chart?.categories?.length) {
      extras.push(dom('span', { class: 'st-pill ok' }, isEn()
        ? `Native Chart: ${slide.chart.type || 'bar'} (${slide.chart.categories.length} items)`
        : `原生图表: ${slide.chart.type || 'bar'} (${slide.chart.categories.length} 项)`));
    }
    if (Array.isArray(slide.kpis) && slide.kpis.length) {
      extras.push(dom('span', { class: 'st-pill' }, isEn() ? `KPIs ×${slide.kpis.length}` : `KPI 指标 ×${slide.kpis.length}`));
    }
    if (slide.imagePath) {
      const cap = slide.imageCaption || String(slide.imagePath).split(/[/\\]/).pop();
      extras.push(dom('span', { class: 'st-pill ok' }, isEn() ? `Visual: ${cap}` : `视觉配图: ${cap}`));
    }

    const refs = Array.isArray(slide.sourceRefs) && slide.sourceRefs.length
      ? dom('div', { class: 'ppt-refs' }, ...slide.sourceRefs.slice(0, 4).map((r) => dom('span', { class: 'ppt-ref-chip' }, String(r))))
      : null;

    return dom('div', { class: 'ppt-inspector' },
      dom('div', { class: 'ppt-row' }, dom('label', {}, t('版式', 'Layout')), layoutSelect),
      dom('div', { class: 'ppt-row' }, dom('label', {}, t('标题', 'Title')), titleInput),
      pointsArea,
      extras.length ? dom('div', { class: 'ppt-refs' }, ...extras) : null,
      refs,
    );
  }

  function render() {
    if (!container) return;
    if (!blueprint) {
      clearEl(container);
      return;
    }
    const slides = Array.isArray(blueprint.slides) ? blueprint.slides : [];
    const activeSlide = slides.find((s) => s.id === selectedSlideId) || slides[0] || null;
    if (activeSlide) selectedSlideId = activeSlide.id;
    const enabledCount = slides.filter((s) => s.enabled !== false).length;

    const head = dom('div', { class: 'st-head' },
      dom('div', { class: 'st-title-wrap' },
        dom('span', { class: 'st-pill' }, t('PPT 工坊', 'PPT Studio')),
        dom('span', { class: 'st-title', title: blueprint.title || '' }, blueprint.title || t('交互式演示文稿', 'Interactive Deck')),
        dom('span', { class: 'st-muted' }, isEn() ? `v${blueprint.revision || 1} · ${enabledCount} slides` : `v${blueprint.revision || 1} · ${enabledCount} 页`),
      ),
      dom('button', { type: 'button', class: 'st-btn', disabled: busy || !blueprint.canUndo, onclick: runUndo }, t('撤销', 'Undo')),
    );

    const swatches = dom('div', { class: 'ppt-swatches' },
      ...DOCUMENT_THEMES.map((th) => dom('button', {
        type: 'button',
        class: 'ppt-swatch' + (blueprint.template === th.id ? ' active' : ''),
        dataset: { theme: th.id },
        title: translateThemeDesc(th.id, th.description || th.label),
        disabled: busy,
        onclick: () => runRefine({ patch: { op: 'setTheme', template: th.id } }),
      },
        dom('span', { class: 'ppt-swatch-dot', style: { '--swatch-bg': `#${th.cover}`, '--swatch-accent': `#${th.accent}` } }),
        dom('span', { class: 'ppt-swatch-lbl' }, translateThemeLabel(th.id, th.label)),
      )),
    );

    const audienceSel = dom('select', {
      class: 'st-select',
      disabled: busy,
      style: { width: 'auto' },
      onchange: (e) => runRefine({ patch: { op: 'setAudience', audience: e.target.value } }),
    }, ...AUDIENCE_KEYS.map((k) => dom('option', { value: k, selected: blueprint.audience === k }, audienceLabel(k))));

    const toolbar = dom('div', { class: 'st-toolbar' },
      audienceSel,
      dom('button', { type: 'button', class: 'st-btn', disabled: busy, onclick: runAudit }, t('9B 审美自检', '9B Self-Audit')),
      dom('button', {
        type: 'button',
        class: 'st-btn',
        disabled: busy,
        onclick: () => runRefine({
          patch: {
            op: 'addSlide',
            slide: {
              layout: 'pillars',
              title: t('新增内容页', 'New Content Slide'),
              points: isEn() ? ['Key thesis point', 'Supporting evidence'] : ['补充核心论点', '补充支撑数据'],
            },
            afterSlideId: selectedSlideId,
          },
        }),
      }, t('+ 加页', '+ Add Slide')),
      dom('button', { type: 'button', class: 'st-btn primary', disabled: busy, onclick: runExport }, t('导出 PPTX', 'Export PPTX')),
    );

    const rail = dom('div', { class: 'ppt-rail' },
      ...slides.map((s, idx) => dom('div', {
        class: 'ppt-thumb' + (s.id === selectedSlideId ? ' selected' : '') + (s.enabled === false ? ' disabled' : ''),
        onclick: () => { selectedSlideId = s.id; render(); },
      },
        dom('div', { class: 'ppt-thumb-top' },
          dom('input', {
            type: 'checkbox',
            checked: s.enabled !== false,
            onclick: (e) => e.stopPropagation(),
            onchange: (e) => runRefine({ patch: { op: 'toggleSlide', slideId: s.id, enabled: e.target.checked } }),
          }),
          dom('span', { class: 'ppt-thumb-title', title: translateBackendText(s.title || '') }, `${idx + 1}. ${translateBackendText(s.title || '') || t('未命名', 'Untitled')}`),
        ),
        dom('div', { class: 'ppt-thumb-ops' },
          dom('span', { class: 'st-muted' }, layoutLabel(s.layout)),
          dom('span', { class: 'grow' }),
          dom('button', {
            type: 'button',
            class: 'ppt-mini-btn',
            disabled: busy || idx === 0,
            onclick: (e) => { e.stopPropagation(); void runRefine({ patch: { op: 'reorderSlide', slideId: s.id, direction: 'up' } }); },
          }, '↑'),
          dom('button', {
            type: 'button',
            class: 'ppt-mini-btn',
            disabled: busy || idx === slides.length - 1,
            onclick: (e) => { e.stopPropagation(); void runRefine({ patch: { op: 'reorderSlide', slideId: s.id, direction: 'down' } }); },
          }, '↓'),
        ),
      )),
    );

    const grid = dom('div', { class: 'ppt-grid' }, rail, renderInspector(activeSlide));
    setChildren(container, head, swatches, toolbar, renderAuditPanel(), grid);
  }

  function setBlueprint(bp, { open = true } = {}) {
    if (!bp) return;
    const revChanged = !blueprint || blueprint.id !== bp.id || blueprint.revision !== bp.revision;
    blueprint = bp;
    if (revChanged) auditResult = null;
    if (!selectedSlideId || !(bp.slides || []).some((s) => s.id === selectedSlideId)) {
      selectedSlideId = bp.slides?.[0]?.id || '';
    }
    render();
    if (open) openStudio?.('ppt');
  }

  async function handlePrompt(text) {
    if (!blueprint || !text) return false;
    return runRefine({ instruction: text });
  }

  return {
    setBlueprint,
    handlePrompt,
    getBlueprint: () => blueprint,
    render,
  };
}
