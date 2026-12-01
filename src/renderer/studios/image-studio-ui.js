// Interactive Multi-Step AI & RGBA Image Studio UI (#imgstudio).
// Strictly CSP-safe: Before/After split slider updates CSSOM --split with zero inline style strings.
import { dom, clearEl, setChildren } from './dom-helpers.js';
import { isEn, t, translateBackendText } from '../i18n.js';

const BACKGROUND_PRESETS = {
  transparent: { id: 'transparent', label: '透明底', labelEn: 'Transparent', style: 'transparent', colors: [], angle: 135 },
  white: { id: 'white', label: '纯白底', labelEn: 'Pure White', style: 'solid', colors: ['#FFFFFF'], angle: 135 },
  'id-blue': { id: 'id-blue', label: '证件蓝', labelEn: 'ID Blue', style: 'solid', colors: ['#2B6CB0'], angle: 135 },
  'id-red': { id: 'id-red', label: '证件红', labelEn: 'ID Red', style: 'solid', colors: ['#C53030'], angle: 135 },
  black: { id: 'black', label: '纯黑底', labelEn: 'Pure Black', style: 'solid', colors: ['#0B1221'], angle: 135 },
  'tech-dark': { id: 'tech-dark', label: '暗黑科技蓝渐变', labelEn: 'Dark Tech', style: 'gradient', colors: ['#060B16', '#0EA5E9'], angle: 135 },
  business: { id: 'business', label: '商务深蓝渐变', labelEn: 'Business Navy', style: 'gradient', colors: ['#0F1E3D', '#2563EB'], angle: 135 },
  aurora: { id: 'aurora', label: '极光紫蓝渐变', labelEn: 'Aurora', style: 'gradient', colors: ['#13112B', '#7C3AED', '#06B6D4'], angle: 135 },
  morandi: { id: 'morandi', label: '莫兰迪雅灰渐变', labelEn: 'Morandi Sage', style: 'gradient', colors: ['#243D38', '#B59461'], angle: 135 },
  warm: { id: 'warm', label: '暖调羊皮纸', labelEn: 'Warm Paper', style: 'gradient', colors: ['#F5ECE1', '#E5D9CB'], angle: 135 },
};

const AI_BUTTONS = [
  { type: 'rmbg', label: 'AI 抠图', labelEn: 'AI Cutout' },
  { type: 'upscale', label: '超分 4×', labelEn: 'Upscale 4×' },
  { type: 'inpaint', label: '去水印', labelEn: 'De-watermark' },
];

const QUICK_PIXEL_OPS = [
  { label: '提亮', labelEn: 'Brighten', step: { type: 'brightness', delta: 0.16 } },
  { label: '锐化', labelEn: 'Sharpen', step: { type: 'sharpen', amount: 0.6 } },
  { label: '16:9', labelEn: '16:9', step: { type: 'cropAspect', w: 16, h: 9 } },
  { label: '圆角', labelEn: 'Round Corners', step: { type: 'roundedCorners', radius: 24 } },
];

function previewBgValue(preset) {
  if (preset.style === 'transparent') return 'repeating-conic-gradient(#cbd5e1 0% 25%, #fff 0% 50%)';
  if (preset.style === 'gradient' && preset.colors.length >= 2) {
    return `linear-gradient(${preset.angle || 135}deg, ${preset.colors.join(', ')})`;
  }
  return preset.colors[0] || '#ffffff';
}

export function mountImageStudio({ container, api, toast, openStudio }) {
  const originalsBySession = new Map();
  let state = null;
  let splitPct = 50;
  let busy = false;
  let cleanupDrag = null;

  function detachDrag() {
    if (cleanupDrag) {
      cleanupDrag();
      cleanupDrag = null;
    }
  }

  async function applyPreview(payload) {
    if (!state?.sessionId || busy || !api?.imgstudio?.preview) return false;
    busy = true;
    render();
    try {
      const res = await api.imgstudio.preview({ sessionId: state.sessionId, ...payload });
      if (res?.ok) {
        setState(res, { open: false });
        return true;
      }
      toast?.({ text: translateBackendText(res?.error) || t('图像预览失败', 'Image preview failed'), kind: 'error' });
      return false;
    } catch (err) {
      toast?.({ text: translateBackendText(err?.message) || t('图像预览失败', 'Image preview failed'), kind: 'error' });
      return false;
    } finally {
      busy = false;
      render();
    }
  }

  async function toggleStep(stepObj) {
    const cur = Array.isArray(state?.steps) ? state.steps.map((s) => ({ ...s })) : [];
    const existsIdx = cur.findIndex((s) => s.type === stepObj.type);
    if (stepObj.type === 'compositeBackground') {
      const filtered = cur.filter((s) => s.type !== 'compositeBackground');
      filtered.push(stepObj);
      await applyPreview({ steps: filtered });
      return;
    }
    const TOGGLEABLE_STEPS = ['rmbg', 'upscale', 'inpaint', 'roundedCorners', 'cropAspect', 'brightness', 'sharpen'];
    if (existsIdx >= 0 && TOGGLEABLE_STEPS.includes(stepObj.type)) {
      await applyPreview({ steps: cur.filter((s) => s.type !== stepObj.type) });
      return;
    }
    cur.push(stepObj);
    await applyPreview({ steps: cur });
  }

  async function runUndo() {
    if (!state?.sessionId || busy || !api?.imgstudio?.undo) return;
    busy = true;
    render();
    try {
      const res = await api.imgstudio.undo({ sessionId: state.sessionId });
      if (res?.ok) setState(res, { open: false });
      else toast?.({ text: translateBackendText(res?.error) || t('没有可撤销的修图步骤', 'Nothing to undo'), kind: 'error' });
    } finally {
      busy = false;
      render();
    }
  }

  async function runExport() {
    if (!state?.sessionId || busy || !api?.imgstudio?.export) return;
    busy = true;
    render();
    try {
      const res = await api.imgstudio.export({ sessionId: state.sessionId });
      if (res?.ok) {
        const name = String(res.path || '').split(/[/\\]/).pop() || t('成片.png', 'export.png');
        toast?.({
          text: isEn()
            ? `Exported ${name} (${res.width}×${res.height})`
            : `已导出 ${name}（${res.width}×${res.height}）`,
        });
      } else {
        toast?.({ text: translateBackendText(res?.error) || t('导出 PNG 失败', 'PNG export failed'), kind: 'error' });
      }
    } finally {
      busy = false;
      render();
    }
  }

  async function runSendToPpt() {
    if (!state?.sessionId || busy || !api?.imgstudio?.sendToPpt) return;
    busy = true;
    render();
    try {
      const res = await api.imgstudio.sendToPpt({
        sessionId: state.sessionId,
        caption: translateBackendText(state.summary) || t('AI 图像工坊成片', 'AI Image Studio Render'),
      });
      if (!res?.ok) toast?.({ text: translateBackendText(res?.error) || t('插入 PPT 失败', 'Failed to insert into PPT'), kind: 'error' });
    } finally {
      busy = false;
      render();
    }
  }

  function render() {
    detachDrag();
    if (!container) return;
    if (!state) {
      clearEl(container);
      return;
    }

    const origUrl = originalsBySession.get(state.sessionId) || state.originalDataUrl || state.previewDataUrl || '';
    const afterUrl = state.previewDataUrl || origUrl;
    const activeSteps = Array.isArray(state.steps) ? state.steps : [];
    const bgStep = activeSteps.find((s) => s.type === 'compositeBackground');
    const activeBg = bgStep?.params?.preset || bgStep?.preset || '';

    const onnxLabel = state.usedFallbackLabel
      ? translateBackendText(state.usedFallbackLabel)
      : (state.onnxStatus?.runtimeAvailable ? t('ONNX 引擎就绪', 'ONNX Engine Ready') : t('本地 RGBA 引擎', 'Local RGBA Engine'));

    const head = dom('div', { class: 'st-head' },
      dom('div', { class: 'st-title-wrap' },
        dom('span', { class: 'st-pill' }, t('图像工坊', 'Image Studio')),
        dom('span', { class: 'st-title' }, `${state.width || 0}×${state.height || 0}`),
        dom('span', { class: 'st-pill ' + (state.usedFallbackLabel ? 'warn' : 'ok') }, onnxLabel),
      ),
      dom('button', { type: 'button', class: 'st-btn', disabled: busy || !state.canUndo, onclick: runUndo }, t('撤销', 'Undo')),
    );

    const stage = dom('div', {
      class: 'img-split-stage',
      dataset: { split: '1' },
      role: 'slider',
      tabindex: '0',
      'aria-label': t('原图与修图前后对比滑块', 'Before/After image comparison slider'),
      'aria-valuemin': '5',
      'aria-valuemax': '95',
      'aria-valuenow': String(splitPct),
      style: { '--split': `${splitPct}%` },
    },
      dom('img', { class: 'img-split-layer img-split-before', src: origUrl, alt: t('原图', 'Original'), draggable: 'false' }),
      dom('img', { class: 'img-split-layer img-split-after', src: afterUrl, alt: t('预览效果', 'Preview'), draggable: 'false' }),
      dom('div', { class: 'img-split-line' }, dom('span', { class: 'img-split-knob', 'aria-hidden': 'true' }, '⇆')),
      dom('span', { class: 'img-split-tag left' }, t('效果', 'After')),
      dom('span', { class: 'img-split-tag right' }, t('原图', 'Original')),
    );

    const setSplit = (pct) => {
      splitPct = Math.max(5, Math.min(95, Math.round(pct)));
      stage.style.setProperty('--split', `${splitPct}%`);
      stage.setAttribute('aria-valuenow', String(splitPct));
    };
    const updateFromClientX = (clientX) => {
      const r = stage.getBoundingClientRect();
      if (r.width <= 0) return;
      setSplit(((clientX - r.left) / r.width) * 100);
    };

    let dragging = false;
    const onMove = (e) => {
      if (!dragging) return;
      updateFromClientX(e.clientX);
    };
    const onUp = () => {
      dragging = false;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    stage.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      dragging = true;
      stage.focus({ preventScroll: true });
      updateFromClientX(e.clientX);
      e.preventDefault();
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });
    stage.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') { e.preventDefault(); setSplit(splitPct - 5); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); setSplit(splitPct + 5); }
      else if (e.key === 'Home') { e.preventDefault(); setSplit(5); }
      else if (e.key === 'End') { e.preventDefault(); setSplit(95); }
    });
    cleanupDrag = () => {
      dragging = false;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    const aiRow = dom('div', { class: 'st-toolbar' },
      ...AI_BUTTONS.map((btn) => {
        const on = activeSteps.some((s) => s.type === btn.type);
        return dom('button', {
          type: 'button',
          class: 'st-btn' + (on ? ' active' : ''),
          'aria-pressed': on ? 'true' : 'false',
          disabled: busy,
          onclick: () => toggleStep({ type: btn.type }),
        }, t(btn.label, btn.labelEn));
      }),
      ...QUICK_PIXEL_OPS.map((q) => {
        const on = activeSteps.some((s) => s.type === q.step.type);
        return dom('button', {
          type: 'button',
          class: 'st-btn' + (on ? ' active' : ''),
          'aria-pressed': on ? 'true' : 'false',
          disabled: busy,
          onclick: () => toggleStep(q.step),
        }, t(q.label, q.labelEn));
      }),
    );

    const bgRow = dom('div', { class: 'img-bg-grid' },
      ...Object.values(BACKGROUND_PRESETS).map((preset) => dom('button', {
        type: 'button',
        class: 'img-bg-chip' + (activeBg === preset.id ? ' active' : ''),
        dataset: { bgPreset: preset.id },
        disabled: busy,
        onclick: () => toggleStep({ type: 'compositeBackground', preset: preset.id }),
      },
        dom('span', { class: 'img-bg-dot', style: { '--bg-preview': previewBgValue(preset) } }),
        dom('span', {}, t(preset.label, preset.labelEn)),
      )),
    );

    const foot = dom('div', { class: 'st-toolbar' },
      dom('button', { type: 'button', class: 'st-btn', disabled: busy, onclick: runExport }, t('导出 PNG', 'Export PNG')),
      dom('button', { type: 'button', class: 'st-btn primary', disabled: busy, onclick: runSendToPpt }, t('插入当前 PPT', 'Insert into PPT')),
      state.summary ? dom('span', { class: 'st-muted' }, translateBackendText(state.summary)) : null,
    );

    setChildren(container, head, stage, aiRow, bgRow, foot);
  }

  function setState(st, { open = true } = {}) {
    if (!st) return;
    if (st.sessionId && st.originalDataUrl) {
      originalsBySession.set(st.sessionId, st.originalDataUrl);
    }
    const prev = state && state.sessionId === st.sessionId ? state : {};
    state = {
      ...prev,
      ...st,
      originalDataUrl: st.originalDataUrl || originalsBySession.get(st.sessionId) || prev.originalDataUrl || '',
    };
    render();
    if (open) openStudio?.('image');
  }

  async function handlePrompt(text) {
    if (!state?.sessionId || !text) return false;
    return applyPreview({ instruction: text });
  }

  return {
    setState,
    handlePrompt,
    getState: () => state,
    render,
  };
}
