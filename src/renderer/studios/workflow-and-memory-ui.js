// Unified Studio Host: Single-Active-Studio mutual exclusion, #modelhud 9B switcher,
// #cuplan multi-step timeline + Save-as-Skill, #orgcard 4-mode organizer (Bug S4 fixes),
// and #archivememory drawer -> Weekly Digest PPT.
// Strictly CSP-safe & Trap T11 safe (registers ONLY the 7 new Contract E events).
import { FILE_CATEGORIES } from '../../core/file-classifier.js';
import { isFolderLayer } from '../../core/file-intent.js';
import { physicalToDisplayDip } from '../../core/geometry.js';
import { kindOf } from '../../core/office-kinds.js';
import { deriveWorkflowSkillSlug, parseStudioIntent } from '../../core/studio-intent.js';
import { dom, clearEl, setChildren } from './dom-helpers.js';
import { mountPptStudio } from './ppt-studio-ui.js';
import { mountImageStudio } from './image-studio-ui.js';
import { mountSheetStudio } from './sheet-studio-ui.js';
import { mountDiffStudio } from './diff-studio-ui.js';
import { isEn, t, translateBackendText, translateCategory, translateModelLabel } from '../i18n.js';

const ORG_MODES = [
  { id: 'category', label: '按分类', labelEn: 'By Category' },
  { id: 'project', label: '按项目', labelEn: 'By Project' },
  { id: 'date', label: '按日期', labelEn: 'By Date' },
  { id: 'custom', label: '自定义', labelEn: 'Custom' },
];

const STUDIO_PLACEHOLDERS_ZH = {
  ppt: '输入改稿指令，例如：切换极光主题，把第3页改成数据对比',
  image: '输入修图指令，例如：换暗黑科技渐变底，提亮锐化并加圆角',
  sheet: '输入数据指令，例如：按 Q4 降序排列，新增增长额列(Q4-Q3)',
  diff: '输入指令，例如：只看高风险 / 显示全部 / 导出 PDF / 生成评审 PPT',
  cu: '输入新的自然语言指令重新规划；悬停步骤预演 AI 光标，点「连续执行」立即操控',
  organize: '切换分类/项目/日期/自定义模式预览整理方案，支持一键撤销',
  archive: '搜索已自动归档的历史文档，勾选后可一键生成周报 PPT',
};

const STUDIO_PLACEHOLDERS_EN = {
  ppt: 'Type a deck edit, e.g. Switch to Dark Tech theme, make slide 3 a comparison',
  image: 'Type an image edit, e.g. Dark Tech gradient background, brighten & round corners',
  sheet: 'Type a data command, e.g. Sort by Q4 descending, add growth column (Q4-Q3)',
  diff: 'Type a command, e.g. High risk only / Show all / Export PDF / Build review PPT',
  cu: 'Type a new natural-language command to replan; hover steps to preview AI cursor or Run All',
  organize: 'Switch Category / Project / Date / Custom modes to preview, apply & undo',
  archive: 'Search auto-archived documents and build a Weekly Digest PPT in one click',
};

function studioPlaceholder(name) {
  return (isEn() ? STUDIO_PLACEHOLDERS_EN[name] : STUDIO_PLACEHOLDERS_ZH[name]) || '';
}

function deriveModelBadge(cfg) {
  const meta = cfg?.activeModelMeta || cfg?.local?.activeModelMeta;
  if (meta?.shortBadge) return String(meta.shortBadge);
  if (meta?.label) return String(meta.label).slice(0, 20);
  const brain = String(cfg?.brain || '').trim();
  if (!brain) return '';
  if (/9b.*fused/i.test(brain)) return '9B-Fused';
  if (/4b.*fused/i.test(brain)) return '4B-Fused';
  if (/9b/i.test(brain)) return 'Qwen 9B';
  if (/4b/i.test(brain)) return 'Qwen 4B';
  return brain.split(/[·(]/)[0].trim().slice(0, 16);
}

export function createStudioHost({
  S,
  el,
  api,
  toast,
  reportIdle,
  clamp,
  renderLayerCard,
  renderContext,
  renderSendList,
  onStudioOpen = null,
}) {
  const studioEls = {
    ppt: el.pptstudio,
    image: el.imgstudio,
    sheet: el.sheetstudio,
    diff: el.diffstudio,
    cu: el.cuplan,
    organize: el.orgcard,
    archive: el.archivememory,
  };

  let installedModels = [];
  let activeModelId = '';
  let cuWorkflow = null;
  let cuSkillOpen = false;
  let cuBusy = false;
  let cuIdlePaused = false;

  let orgExpanded = false;
  let orgMode = 'category';
  let orgCustomRule = '';
  let orgSourceFiles = [];
  let orgBaseDir = '';
  let orgDoneResult = null;
  let orgBusy = false;

  let archiveItems = [];
  let archiveSelected = new Set();
  let archiveKeyword = '';
  let archiveBusy = false;

  function compactSiblings() {
    return [
      el.layercard,
      el.cupreview,
      el.contextcard,
      el.contextactions,
      el.presets,
      el.sendlist,
      document.getElementById('selectionhint'),
      document.querySelector('.section-label'),
    ].filter(Boolean);
  }

  function reclampAsk() {
    if (!el.ask || el.ask.hidden) return;
    const vw = Math.min(S.W || window.innerWidth, window.innerWidth || S.W || 1280);
    const vh = Math.min(S.H || window.innerHeight, window.innerHeight || S.H || 720);
    el.ask.style.maxHeight = '';
    const w = el.ask.offsetWidth || Math.min(500, vw - 24);
    const h = el.ask.offsetHeight || Math.min(574, vh - 96);
    const curLeft = parseFloat(el.ask.style.left);
    const curTop = parseFloat(el.ask.style.top);
    const rect = el.ask.getBoundingClientRect();
    const left = clamp(Number.isFinite(curLeft) ? curLeft : rect.left || 12, 8, Math.max(8, vw - w - 8));
    const top = clamp(Number.isFinite(curTop) ? curTop : rect.top || 12, 8, Math.max(8, vh - h - 8));
    el.ask.style.left = `${left}px`;
    el.ask.style.top = `${top}px`;
  }

  function syncVisibility() {
    const active = S.activeStudio;
    if (!active) {
      el.ask?.classList.remove('studio-active');
      if (el.studioback) el.studioback.hidden = true;
      for (const node of Object.values(studioEls)) {
        if (node) node.hidden = true;
      }
      return;
    }
    if (el.ask) {
      el.ask.hidden = false;
      el.ask.classList.remove('quiet');
      el.ask.classList.add('studio-active');
    }
    if (el.studioback) el.studioback.hidden = false;
    for (const [key, node] of Object.entries(studioEls)) {
      if (node) node.hidden = key !== active;
    }
    for (const sib of compactSiblings()) {
      sib.hidden = true;
    }
    if (el.qsend) el.qsend.disabled = false;
    const ph = studioPlaceholder(active);
    if (el.q && ph) {
      el.q.placeholder = ph;
    }
    reclampAsk();
  }

  function clearAiCursorPreview() {
    if (!S.marks?.length && !S.cuPreview?.step) {
      el.ai?.classList.remove('on');
    }
  }

  function openStudio(name) {
    if (!studioEls[name]) return;
    if (S.activeStudio === 'cu' && name !== 'cu') {
      clearAiCursorPreview();
      cuIdlePaused = false;
    }
    S.activeStudio = name;
    if (el.modelpop) el.modelpop.hidden = true;
    syncVisibility();
    onStudioOpen?.(name);
    reportIdle?.();
  }

  function closeStudio() {
    const wasActive = S.activeStudio;
    if (!wasActive) {
      if (S.mode === 'idle' && !S.cuPreview?.step && el.ask && !el.ask.hidden) {
        el.ask.hidden = true;
        clearAiCursorPreview();
        reportIdle?.();
        return true;
      }
      return false;
    }
    S.activeStudio = null;
    cuIdlePaused = false;
    clearAiCursorPreview();
    syncVisibility();
    if (S.mode === 'idle') {
      if (!S.cuPreview?.step && el.ask) el.ask.hidden = true;
      reportIdle?.();
      return true;
    }
    renderLayerCard?.();
    renderSendList?.();
    renderContext?.();
    reportIdle?.();
    return true;
  }

  el.studioback?.addEventListener('click', () => {
    const wasIdle = S.mode === 'idle';
    const wasCu = S.activeStudio === 'cu';
    closeStudio();
    if (wasIdle) {
      if (wasCu) api?.computerUse?.stop?.();
      api?.exit?.();
    }
  });

  // Mount the 4 dedicated studios
  const pptUi = mountPptStudio({ container: el.pptstudio, api, toast, openStudio });
  const imgUi = mountImageStudio({ container: el.imgstudio, api, toast, openStudio });
  const sheetUi = mountSheetStudio({ container: el.sheetstudio, api, toast, openStudio });
  const diffUi = mountDiffStudio({ container: el.diffstudio, api, toast, openStudio });

  // ------------------------------------------------------------------ #modelhud + #modelpop

  function renderModelPop() {
    if (!el.modelpop) return;
    if (el.modelpop.hidden) {
      clearEl(el.modelpop);
      return;
    }
    const items = installedModels.length
      ? installedModels
      : (activeModelId ? [{ id: activeModelId, label: activeModelId, shortBadge: el.modelhud?.textContent || activeModelId }] : []);
    setChildren(el.modelpop,
      dom('div', { class: 'model-pop-head' }, t('已安装的本机模型（离线热切换）', 'Installed Local Models (Offline Hot-Switch)')),
      ...(items.length
        ? items.map((m) => dom('button', {
            type: 'button',
            class: 'model-pop-item' + (m.id === activeModelId ? ' active' : ''),
            dataset: { modelId: m.id },
            onclick: async () => {
              el.modelpop.hidden = true;
              const res = await api?.local?.switchInstalledModel?.(m.id);
              if (res && !res.ok) toast?.({ text: translateBackendText(res.error) || t('切换模型失败', 'Failed to switch model'), kind: 'error' });
            },
          },
            dom('span', {}, translateModelLabel(m.id, m.label || m.id)),
            dom('span', { class: 'model-pop-badge' }, m.shortBadge || m.tier || ''),
          ))
        : [dom('div', { class: 'st-muted' }, t('暂无可切换的本地模型', 'No switchable local models found'))]),
    );
  }

  el.modelhud?.addEventListener('click', () => {
    if (!el.modelpop) return;
    el.modelpop.hidden = !el.modelpop.hidden;
    renderModelPop();
  });

  function onConfig(cfg) {
    if (!cfg || !el.modelhud) return;
    const meta = cfg.activeModelMeta || cfg.local?.activeModelMeta || null;
    activeModelId = meta?.id || cfg.local?.modelId || activeModelId;
    const list = cfg.installedModelsMeta || cfg.local?.installedModelsMeta;
    if (Array.isArray(list)) installedModels = list;
    const badge = deriveModelBadge(cfg);
    el.modelhud.textContent = badge;
    el.modelhud.hidden = !badge;
    if (el.modelpop && !el.modelpop.hidden) renderModelPop();
  }

  // ------------------------------------------------------------------ #cuplan

  function flyAiCursorToStep(step) {
    if (!el.ai || !step) return;
    const wb = cuWorkflow?.target?.primary?.windowBounds;
    const hasRawStep = Number.isFinite(step.x) && Number.isFinite(step.y);
    const hasWb = Boolean(wb && Number.isFinite(wb.x) && Number.isFinite(wb.y) && Number.isFinite(wb.w) && Number.isFinite(wb.h));
    let dipX = 640;
    let dipY = 360;
    if (hasRawStep || hasWb) {
      const rawX = hasRawStep ? step.x : wb.x + wb.w / 2;
      const rawY = hasRawStep ? step.y : wb.y + wb.h / 2;
      const dip = physicalToDisplayDip(rawX, rawY, cuWorkflow?.target || S.layerTarget);
      if (dip) {
        dipX = dip.x;
        dipY = dip.y;
      }
    }
    const cx = clamp(Math.round(dipX), 8, Math.max(8, (S.W || window.innerWidth) - 12));
    const cy = clamp(Math.round(dipY), 8, Math.max(8, (S.H || window.innerHeight) - 12));
    el.ai.style.transform = `translate(${cx}px, ${cy}px)`;
    el.ai.classList.add('on');
    S.aiAt = { x: cx, y: cy };
  }

  const isStepRunnable = (s) => Boolean(
    s && s.enabled !== false && (!s.status || s.status === 'pending' || s.status === 'paused_high_risk'),
  );

  async function runSingleStep(idx, allowHighRisk) {
    if (!cuWorkflow || cuBusy || !api?.computerUse?.runWorkflowStep) return;
    const initialSteps = Array.isArray(cuWorkflow.steps) ? cuWorkflow.steps : [];
    const st = initialSteps[idx];
    if (!st) return;
    const wasIdle = S.mode === 'idle';
    cuBusy = true;
    if (wasIdle) {
      if (el.ask) el.ask.hidden = true;
      clearAiCursorPreview();
      reportIdle?.();
    } else {
      renderCuPlan();
    }
    let res = null;
    try {
      res = await api.computerUse.runWorkflowStep({
        workflowId: cuWorkflow.id,
        stepIndex: idx,
        allowHighRisk: allowHighRisk === true,
      });
      const liveStep = cuWorkflow?.steps?.[idx] || st;
      if (res?.status) {
        liveStep.status = res.status;
      } else if (res?.ok) {
        liveStep.status = 'done';
      } else if (res) {
        liveStep.status = 'failed';
      }
      if (res && !res.ok && res.status !== 'paused_high_risk') {
        toast?.({
          text: translateBackendText(res.error || res.message)
            || (allowHighRisk ? t('高危步骤未完成', 'High-risk step did not complete') : t('单步执行未完成', 'Step did not complete')),
          kind: 'error',
        });
      }
    } catch (err) {
      toast?.({ text: translateBackendText(err?.message) || t('单步执行未完成', 'Step did not complete'), kind: 'error' });
    } finally {
      cuBusy = false;
      const liveSteps = Array.isArray(cuWorkflow?.steps) ? cuWorkflow.steps : [];
      if (S.mode === 'idle') {
        const wasAborted = Boolean(!res || res.aborted || res.status === 'aborted');
        const hasPending = liveSteps.some(isStepRunnable);
        const shouldReopen = !wasAborted && (
          res?.status === 'paused_high_risk'
          || (res?.ok === true && hasPending)
        );
        if (shouldReopen) {
          cuIdlePaused = liveSteps.some((s) => s.status === 'paused_high_risk');
          renderCuPlan();
          openStudio('cu');
          reclampAsk();
          reportIdle?.();
        } else {
          S.activeStudio = null;
          cuIdlePaused = false;
          clearAiCursorPreview();
          syncVisibility();
          if (el.ask) el.ask.hidden = true;
          reportIdle?.();
        }
      } else {
        renderCuPlan();
      }
    }
  }

  function renderCuPlan() {
    if (!el.cuplan) return;
    if (!cuWorkflow) {
      clearEl(el.cuplan);
      return;
    }
    const p = cuWorkflow.target?.primary || {};
    const steps = Array.isArray(cuWorkflow.steps) ? cuWorkflow.steps : [];
    const layerNum = Number.isFinite(Number(p.layerIndex)) ? Number(p.layerIndex) + 1 : 1;
    const pidPart = Number.isFinite(Number(p.pid)) && Number(p.pid) > 0 ? ` (PID ${p.pid})` : '';
    const rawTitle = typeof p.title === 'string' ? p.title.trim() : '';
    const shortTitle = rawTitle.length > 36 ? `${rawTitle.slice(0, 36)}…` : rawTitle;

    const head = dom('div', { class: 'st-head' },
      dom('div', { class: 'st-title-wrap' },
        dom('span', { class: 'st-pill' }, isEn() ? `Layer #${layerNum}` : `图层 #${layerNum}`),
        dom('span', { class: 'st-title' }, isEn()
          ? `${p.app || 'Target Process'}${pidPart} · ${steps.length} steps`
          : `${p.app || '目标进程'}${pidPart} · 多步编排 (${steps.length} 步)`),
      ),
    );
    const titleLine = shortTitle
      ? dom('div', { class: 'cu-target-title', title: rawTitle }, shortTitle)
      : null;

    const showIdleBanner = (cuIdlePaused || S.mode === 'idle') && steps.some((s) => s.status === 'paused_high_risk');
    const idleBanner = showIdleBanner
      ? dom('div', { class: 'cu-idle-banner', role: 'alert' },
          t('高危步骤暂停 — 确认后将先隐藏此面板再执行，按 Esc 或点 ✕ 取消', 'High-risk step paused — confirming hides this panel before input; press Esc or ✕ to cancel'))
      : null;

    const stepNodes = dom('div', {
      class: 'cu-steps',
      onpointerleave: clearAiCursorPreview,
      onmouseleave: clearAiCursorPreview,
    },
      ...steps.map((st, idx) => {
        const disabled = st.enabled === false;
        const riskCls = st.risk === 'high' ? 'high' : st.risk === 'low' ? 'low' : 'med';
        const riskText = st.risk === 'high'
          ? t('高危', 'High Risk')
          : st.risk === 'low'
            ? t('低风险', 'Low Risk')
            : t('常规', 'Normal');
        const statusText = disabled || st.status === 'skipped'
          ? t('已跳过', 'Skipped')
          : st.status === 'done'
            ? t('已完成', 'Done')
            : st.status === 'paused_high_risk'
              ? t('高危待确认', 'Confirm High Risk')
              : st.status === 'running'
                ? t('执行中', 'Running')
                : st.status === 'aborted'
                  ? t('已中止', 'Aborted')
                  : st.status === 'failed'
                    ? t('失败', 'Failed')
                    : t('待执行', 'Pending');
        const onHover = () => flyAiCursorToStep(st);
        const needConfirmBtn = isStepRunnable(st) && (st.status === 'paused_high_risk' || st.risk === 'high');
        const canRunNormal = isStepRunnable(st) && !needConfirmBtn;

        const payloadItems = [];
        if (typeof st.text === 'string' && st.text) {
          const shownTxt = st.text.length > 80 ? `${st.text.slice(0, 80)}…` : st.text;
          payloadItems.push(t(`输入: "${shownTxt}"`, `Type: "${shownTxt}"`));
        }
        if (typeof st.keys === 'string' && st.keys) {
          payloadItems.push(t(`快捷键: ${st.keys}`, `Keys: ${st.keys}`));
        }
        if (typeof st.controlName === 'string' && st.controlName && !payloadItems.length) {
          payloadItems.push(t(`控件: ${st.controlName}`, `Control: ${st.controlName}`));
        }
        const reasonText = translateBackendText(String(st.reason || t('桌面交互动作', 'Desktop interaction step')));

        return dom('div', {
          class: `cu-step status-${st.status || 'pending'}` + (disabled ? ' is-disabled' : ''),
          dataset: { stepIndex: String(idx) },
          onpointerenter: onHover,
          onmouseenter: onHover,
        },
          dom('div', { class: 'cu-step-head' },
            dom('input', {
              type: 'checkbox',
              class: 'cu-step-check',
              checked: !disabled,
              disabled: cuBusy || st.status === 'done' || st.status === 'running' || st.status === 'failed' || st.status === 'aborted',
              title: t('启用或跳过此步', 'Enable or skip step'),
              'aria-label': t(`启用步骤 ${idx + 1}`, `Enable step ${idx + 1}`),
              onclick: (e) => e.stopPropagation(),
              onchange: async (e) => {
                const nextEnabled = Boolean(e.target.checked);
                if (!api?.computerUse?.updateWorkflowStep) {
                  toast?.({ text: t('当前引擎不支持修改步骤状态', 'Step toggle unavailable in current engine'), kind: 'error' });
                  renderCuPlan();
                  return;
                }
                cuBusy = true;
                try {
                  const res = await api.computerUse.updateWorkflowStep({
                    workflowId: cuWorkflow.id,
                    stepIndex: idx,
                    enabled: nextEnabled,
                  });
                  if (res?.ok) {
                    if (res.workflow?.steps) cuWorkflow = res.workflow;
                    else if (res.step) cuWorkflow.steps[idx] = { ...cuWorkflow.steps[idx], ...res.step };
                  } else {
                    toast?.({ text: translateBackendText(res?.error) || t('更新步骤失败', 'Failed to update step'), kind: 'error' });
                  }
                } catch (err) {
                  toast?.({ text: translateBackendText(err?.message) || t('更新步骤失败', 'Failed to update step'), kind: 'error' });
                } finally {
                  cuBusy = false;
                  renderCuPlan();
                }
              },
            }),
            dom('span', { class: 'st-pill' }, `#${idx + 1}`),
            dom('b', {}, String(st.kind || 'action')),
            dom('span', { class: `st-pill ${riskCls}` }, riskText),
            dom('span', { class: 'st-muted' }, Number.isFinite(st.x) && Number.isFinite(st.y) ? `(${st.x}, ${st.y})` : ''),
            dom('span', { class: 'grow' }),
            dom('span', { class: 'st-muted' }, statusText),
            canRunNormal
              ? dom('button', {
                  type: 'button',
                  class: 'ppt-mini-btn cu-step-run',
                  dataset: { cuRunStep: String(idx) },
                  disabled: cuBusy,
                  onclick: (e) => {
                    e.stopPropagation();
                    void runSingleStep(idx, false);
                  },
                }, t('单步执行', 'Run Step'))
              : null,
          ),
          dom('div', { class: 'diff-reason' }, reasonText),
          payloadItems.length ? dom('div', { class: 'cu-step-payload' }, payloadItems.join(' · ')) : null,
          needConfirmBtn
            ? dom('div', { class: 'st-toolbar' },
                dom('button', {
                  type: 'button',
                  class: 'st-btn danger',
                  disabled: cuBusy,
                  onclick: () => void runSingleStep(idx, true),
                }, t('确认执行高危步骤', 'Confirm High-Risk Step')),
              )
            : null,
        );
      }),
    );

    const hasRunnableSteps = steps.some(isStepRunnable);
    const toolbar = dom('div', { class: 'st-toolbar' },
      dom('button', {
        type: 'button',
        class: 'st-btn primary',
        disabled: cuBusy || !hasRunnableSteps,
        onclick: async () => {
          const wasIdle = S.mode === 'idle';
          cuBusy = true;
          if (wasIdle) {
            if (el.ask) el.ask.hidden = true;
            clearAiCursorPreview();
            reportIdle?.();
          } else {
            renderCuPlan();
          }
          let res = null;
          try {
            res = await api?.computerUse?.runWorkflowAll?.({ workflowId: cuWorkflow.id });
            if (res && !res.ok && res.pausedAt == null && !res.paused) {
              toast?.({ text: translateBackendText(res.error || res.message) || t('执行已中止', 'Execution aborted'), kind: 'error' });
            }
          } catch (err) {
            res = { ok: false, aborted: true, status: 'failed', error: err?.message || String(err) };
            toast?.({ text: translateBackendText(err?.message) || t('执行已中止', 'Execution aborted'), kind: 'error' });
          } finally {
            cuBusy = false;
            const liveSteps = Array.isArray(cuWorkflow?.steps) ? cuWorkflow.steps : [];
            if (S.mode === 'idle') {
              const pausedNow = !res?.aborted
                && res?.status !== 'aborted'
                && res?.status !== 'expired'
                && res?.status !== 'failed'
                && (res?.status === 'paused_high_risk' || res?.paused === true || liveSteps.some((s) => s.status === 'paused_high_risk'));
              if (pausedNow) {
                cuIdlePaused = true;
                renderCuPlan();
                openStudio('cu');
                reclampAsk();
                reportIdle?.();
              } else {
                S.activeStudio = null;
                cuIdlePaused = false;
                clearAiCursorPreview();
                syncVisibility();
                if (el.ask) el.ask.hidden = true;
                reportIdle?.();
              }
            } else {
              renderCuPlan();
            }
          }
        },
      }, t('连续执行', 'Run All')),
      dom('button', {
        type: 'button',
        class: 'st-btn danger',
        onclick: () => {
          api?.computerUse?.stop?.();
          if (S.mode === 'idle') {
            closeStudio();
            api?.exit?.();
          }
        },
      }, t('急停', 'E-Stop')),
      dom('button', {
        type: 'button',
        class: 'st-btn' + (cuSkillOpen ? ' active' : ''),
        onclick: () => { cuSkillOpen = !cuSkillOpen; renderCuPlan(); },
      }, t('沉淀为可复用 Skill', 'Save as Reusable Skill')),
    );

    let skillForm = null;
    if (cuSkillOpen) {
      const defaultSlug = deriveWorkflowSkillSlug(cuWorkflow.instruction, { app: p.app, workflowId: cuWorkflow.id });
      const idIn = dom('input', { type: 'text', class: 'st-input', value: defaultSlug, placeholder: t('Skill ID (小写字母/数字/-/_)', 'Skill ID (lowercase, digits, -, _)') });
      const nameIn = dom('input', { type: 'text', class: 'st-input', value: cuWorkflow.instruction || t('自动化流程', 'Automation Workflow'), placeholder: t('技能名称', 'Skill name') });
      const descIn = dom('input', {
        type: 'text',
        class: 'st-input',
        value: isEn() ? `Automated ${steps.length}-step desktop workflow` : `自动编排 ${steps.length} 步桌面操作`,
        placeholder: t('简短描述', 'Short description'),
      });
      const trigIn = dom('input', { type: 'text', class: 'st-input', value: t('自动化,一键执行', 'automation,release-bump'), placeholder: t('触发词（逗号分隔）', 'Triggers (comma-separated)') });
      const submitSkill = async () => {
        const triggers = trigIn.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
        const res = await api?.skills?.save?.({
          id: idIn.value.trim(),
          name: nameIn.value.trim(),
          description: descIn.value.trim(),
          triggers: triggers.length ? triggers : [idIn.value.trim()],
          steps,
          instructions: cuWorkflow.instruction || descIn.value.trim(),
        });
        if (res?.ok) {
          cuSkillOpen = false;
          const sid = res.skill?.id || idIn.value.trim();
          toast?.({ text: isEn() ? `Saved Skill: ${sid}` : `已沉淀 Skill：${sid}` });
          renderCuPlan();
        } else {
          toast?.({ text: translateBackendText(res?.error) || t('保存 Skill 失败', 'Failed to save skill'), kind: 'error' });
        }
      };
      const onSkillKey = (e) => {
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          void submitSkill();
        }
      };
      for (const inp of [idIn, nameIn, descIn, trigIn]) inp.addEventListener('keydown', onSkillKey);
      skillForm = dom('div', { class: 'cu-skill-form' },
        dom('b', {}, t('保存为本机 Skill（写入 SKILL.md + skill.json）', 'Save as Local Skill (SKILL.md + skill.json)')),
        idIn,
        nameIn,
        descIn,
        trigIn,
        dom('button', {
          type: 'button',
          class: 'st-btn primary',
          onclick: submitSkill,
        }, t('保存技能', 'Save Skill')),
      );
    }

    setChildren(el.cuplan, head, titleLine, idleBanner, stepNodes, toolbar, skillForm);
  }

  // ------------------------------------------------------------------ #orgcard (4-mode + Bug S4)

  async function replanOrganize(mode, customRule = '') {
    if (orgBusy || !api?.organize?.plan) return false;
    orgMode = mode;
    orgCustomRule = customRule;
    orgBusy = true;
    renderOrganize();
    try {
      const res = await api.organize.plan({
        files: orgSourceFiles,
        baseDir: orgBaseDir || undefined,
        mode,
        customRule: customRule || undefined,
      });
      if (!res?.ok) toast?.({ text: translateBackendText(res?.error) || t('生成整理方案失败', 'Failed to generate organization plan'), kind: 'error' });
      return Boolean(res?.ok);
    } catch (err) {
      toast?.({ text: translateBackendText(err?.message) || t('生成整理方案失败', 'Failed to generate organization plan'), kind: 'error' });
      return false;
    } finally {
      orgBusy = false;
      renderOrganize();
    }
  }

  function renderOrganize() {
    if (!el.orgcard) return;
    if (orgDoneResult && !S.organizePlan) {
      const done = orgDoneResult;
      const movedPaths = Array.isArray(done.moved) ? done.moved.map((m) => m.to).filter(Boolean) : [];
      setChildren(el.orgcard,
        dom('div', { class: 'org-done-box' },
          dom('div', { class: 'st-head' },
            dom('span', { class: 'st-pill ok' }, t('整理完成', 'Organized')),
            dom('span', { class: 'st-title' }, translateBackendText(done.message) || (isEn() ? `Moved ${done.movedCount || 0} files` : `已整理 ${done.movedCount || 0} 个文件`)),
          ),
          dom('div', { class: 'st-toolbar' },
            S.lastOrganizeTxId
              ? dom('button', {
                  type: 'button',
                  class: 'st-btn primary',
                  disabled: orgBusy,
                  onclick: async () => {
                    orgBusy = true;
                    renderOrganize();
                    try {
                      const res = await api?.organize?.undo?.(S.lastOrganizeTxId);
                      if (res?.ok) {
                        toast?.({ text: translateBackendText(res.message) || (isEn() ? `Restored ${res.restoredCount || 0} files` : `已撤回 ${res.restoredCount || 0} 个文件`) });
                        S.lastOrganizeTxId = '';
                        orgDoneResult = null;
                        closeStudio();
                      } else {
                        toast?.({ text: translateBackendText(res?.error) || t('撤销整理失败', 'Undo failed'), kind: 'error' });
                      }
                    } finally {
                      orgBusy = false;
                      renderOrganize();
                    }
                  },
                }, t('一键撤销', '1-Click Undo'))
              : null,
            movedPaths.length && api?.ppt?.draft
              ? dom('button', {
                  type: 'button',
                  class: 'st-btn',
                  onclick: () => api.ppt.draft({ files: movedPaths }),
                }, t('做成 PPT', 'Make PPT'))
              : null,
            dom('button', {
              type: 'button',
              class: 'st-btn',
              onclick: () => { orgDoneResult = null; closeStudio(); },
            }, t('完成', 'Done')),
          ),
        ),
      );
      return;
    }

    const plan = S.organizePlan;
    if (!plan?.items?.length) {
      clearEl(el.orgcard);
      if (S.activeStudio === 'organize') closeStudio();
      return;
    }

    const items = plan.items;
    const shown = orgExpanded ? items : items.slice(0, 10);
    const remaining = items.length - shown.length;

    const head = dom('div', { class: 'st-head' },
      dom('div', { class: 'st-title-wrap' },
        dom('span', { class: 'st-pill ok' }, t('智能整理工坊', 'Smart Organizer')),
        dom('span', { class: 'st-title' }, isEn() ? `${items.length} files` : `共 ${items.length} 个文件`),
      ),
    );

    const modeBar = dom('div', { class: 'org-mode-bar' },
      ...ORG_MODES.map((m) => dom('button', {
        type: 'button',
        class: 'st-btn' + (orgMode === m.id ? ' active' : ''),
        disabled: orgBusy,
        onclick: () => {
          if (m.id === 'custom') { orgMode = 'custom'; renderOrganize(); }
          else void replanOrganize(m.id);
        },
      }, t(m.label, m.labelEn))),
    );

    let customBox = null;
    if (orgMode === 'custom') {
      const ruleIn = dom('input', {
        type: 'text',
        class: 'st-input',
        value: orgCustomRule,
        placeholder: t('输入自定义分类规则（如：按项目/季度归档）', 'Custom rule (e.g. group by project / quarter)'),
        oninput: (e) => { orgCustomRule = e.target.value; },
        onkeydown: (e) => {
          if (e.isComposing || e.keyCode === 229) return;
          if (e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            void replanOrganize('custom', ruleIn.value.trim());
          }
        },
      });
      customBox = dom('div', { class: 'st-toolbar' },
        ruleIn,
        dom('button', {
          type: 'button',
          class: 'st-btn primary',
          disabled: orgBusy,
          onclick: () => replanOrganize('custom', ruleIn.value.trim()),
        }, t('生成方案', 'Generate Plan')),
      );
    }

    const countChecked = () => items.filter((it) => !S.organizeExcluded.has(it.id)).length;
    const applyBtn = dom('button', {
      type: 'button',
      class: 'st-btn primary',
      disabled: orgBusy || countChecked() === 0,
      onclick: async () => {
        if (countChecked() === 0) return;
        orgBusy = true;
        renderOrganize();
        try {
          const res = await api?.organize?.apply?.({
            planId: plan.id,
            overrides: S.organizeOverrides,
            excludedIds: [...S.organizeExcluded],
          });
          if (res && !res.ok) toast?.({ text: translateBackendText(res.error) || t('整理失败', 'Organization failed'), kind: 'error' });
        } finally {
          orgBusy = false;
          renderOrganize();
        }
      },
    }, '');
    const syncApplyBtn = () => {
      const n = countChecked();
      applyBtn.disabled = orgBusy || n === 0;
      applyBtn.textContent = isEn() ? `Apply Moves (${n}/${items.length})` : `确认移动整理 (${n}/${items.length})`;
      applyBtn.title = n === 0 ? t('请至少勾选 1 个文件', 'Select at least 1 file') : '';
    };
    syncApplyBtn();

    const list = dom('div', { class: 'org-list' },
      ...shown.map((item) => {
        const checked = !S.organizeExcluded.has(item.id);
        const curCat = S.organizeOverrides[item.id] || item.subfolder || item.category;
        const cats = FILE_CATEGORIES.includes(curCat) ? FILE_CATEGORIES : [curCat, ...FILE_CATEGORIES];
        const sel = dom('select', {
          onchange: (e) => { S.organizeOverrides[item.id] = e.target.value; },
        }, ...cats.map((c) => dom('option', { value: c, selected: c === curCat }, translateCategory(c))));
        return dom('div', { class: 'org-row' },
          dom('input', {
            type: 'checkbox',
            checked,
            onchange: (e) => {
              if (e.target.checked) S.organizeExcluded.delete(item.id);
              else S.organizeExcluded.add(item.id);
              syncApplyBtn();
            },
          }),
          dom('span', { class: 'org-name', title: item.from || '' }, item.name || ''),
          sel,
        );
      }),
    );

    const moreBtn = remaining > 0
      ? dom('button', {
          type: 'button',
          class: 'st-btn org-more-btn',
          onclick: () => { orgExpanded = true; renderOrganize(); },
        }, isEn() ? `+${remaining} more · Show all` : `+${remaining} 更多 · 展开全部`)
      : null;

    const actions = dom('div', { class: 'st-toolbar' },
      applyBtn,
      dom('button', {
        type: 'button',
        class: 'st-btn',
        onclick: () => { S.organizePlan = null; orgDoneResult = null; closeStudio(); },
      }, t('取消', 'Cancel')),
    );

    setChildren(el.orgcard, head, modeBar, customBox, list, moreBtn, actions);
  }

  function onOrganizePlan(plan) {
    S.organizePlan = plan;
    S.organizeOverrides = {};
    S.organizeExcluded.clear();
    orgDoneResult = null;
    orgExpanded = false;
    if (plan?.mode) orgMode = plan.mode;
    if (plan?.baseDir) orgBaseDir = plan.baseDir;
    if (Array.isArray(plan?.items)) {
      orgSourceFiles = plan.items.map((it) => it.from).filter(Boolean);
    }
    renderOrganize();
    if (plan?.items?.length) openStudio('organize');
  }

  function onOrganizeDone(res) {
    S.organizePlan = null;
    S.organizeOverrides = {};
    S.organizeExcluded.clear();
    if (res?.txId) S.lastOrganizeTxId = res.txId;
    orgDoneResult = res || { ok: true };
    renderOrganize();
    openStudio('organize');
  }

  // ------------------------------------------------------------------ #archivememory

  function renderArchiveMemory() {
    if (!el.archivememory) return;
    const head = dom('div', { class: 'st-head' },
      dom('div', { class: 'st-title-wrap' },
        dom('span', { class: 'st-pill ok' }, t('归档记忆中枢', 'Archive Memory')),
        dom('span', { class: 'st-title' }, isEn() ? `${archiveItems.length} archived docs` : `已归档 ${archiveItems.length} 份文档`),
      ),
    );

    const searchInput = dom('input', {
      type: 'text',
      class: 'st-input',
      value: archiveKeyword,
      placeholder: t('按文件名或摘要关键词搜索归档记忆…', 'Search archived files by filename or excerpt…'),
      onkeydown: (e) => {
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          void queryArchive(searchInput.value.trim());
        }
      },
    });

    const toolbar = dom('div', { class: 'st-toolbar' },
      dom('button', {
        type: 'button',
        class: 'st-btn',
        disabled: archiveBusy,
        onclick: () => queryArchive(searchInput.value.trim()),
      }, t('搜索', 'Search')),
      dom('button', {
        type: 'button',
        class: 'st-btn primary',
        disabled: archiveBusy || !archiveItems.length,
        onclick: async () => {
          if (!api?.archive?.digestToPpt) return;
          archiveBusy = true;
          renderArchiveMemory();
          try {
            const entryIds = archiveSelected.size ? [...archiveSelected] : archiveItems.map((it) => it.id);
            const res = await api.archive.digestToPpt({
              entryIds,
              title: t('本周归档资料周报汇总', 'Weekly Archive Digest Deck'),
            });
            if (!res?.ok) toast?.({ text: translateBackendText(res?.error) || t('生成周报 PPT 失败', 'Failed to build Weekly Digest PPT'), kind: 'error' });
          } finally {
            archiveBusy = false;
            renderArchiveMemory();
          }
        },
      }, t('生成周报 PPT', 'Weekly Digest PPT')),
    );

    const list = dom('div', { class: 'arch-list' },
      ...(archiveItems.length
        ? archiveItems.map((item) => dom('div', { class: 'arch-row' },
            dom('input', {
              type: 'checkbox',
              checked: archiveSelected.has(item.id),
              onchange: (e) => {
                if (e.target.checked) archiveSelected.add(item.id);
                else archiveSelected.delete(item.id);
              },
            }),
            dom('div', { class: 'arch-body' },
              dom('div', { class: 'arch-name', title: item.to || item.fileName || '' }, String(item.fileName || item.name || '')),
              dom('div', { class: 'st-toolbar' },
                dom('span', { class: 'st-pill' }, translateCategory(String(item.category || '其他'))),
                item.sizeBytes ? dom('span', { class: 'st-muted' }, `${Math.max(1, Math.round(item.sizeBytes / 1024))} KB`) : null,
              ),
              item.excerpt ? dom('div', { class: 'arch-excerpt', title: item.excerpt }, translateBackendText(String(item.excerpt))) : null,
            ),
            dom('button', {
              type: 'button',
              class: 'ppt-mini-btn',
              disabled: archiveBusy,
              onclick: async () => {
                const res = await api?.archive?.undo?.(item.id);
                if (res?.ok) {
                  toast?.({
                    text: isEn()
                      ? `Restored "${item.fileName || ''}"`
                      : `已撤回「${item.fileName || ''}」`,
                  });
                  await queryArchive(archiveKeyword);
                } else {
                  toast?.({ text: translateBackendText(res?.error) || t('撤回归档失败', 'Failed to undo archive'), kind: 'error' });
                }
              },
            }, t('撤回', 'Undo')),
          ))
        : [dom('div', { class: 'st-muted' }, t('暂无匹配的归档记录', 'No matching archived documents'))]),
    );

    setChildren(el.archivememory, head, searchInput, toolbar, list);
  }

  async function queryArchive(keyword = '') {
    archiveKeyword = keyword;
    archiveBusy = true;
    try {
      const res = await api?.archive?.query?.({ keyword: keyword || undefined, onlyActive: true });
      if (Array.isArray(res?.items)) {
        archiveItems = res.items;
        archiveSelected = new Set(archiveItems.map((it) => it.id));
      }
    } finally {
      archiveBusy = false;
      renderArchiveMemory();
    }
  }

  async function openArchiveMemory() {
    await queryArchive('');
    openStudio('archive');
  }

  // ------------------------------------------------------------------ LayerCard quick studio buttons

  function layerStudioButtons(tTarget) {
    const files = Array.isArray(tTarget?.files) ? tTarget.files : [];
    const kinds = Array.isArray(tTarget?.fileKinds) ? tTarget.fileKinds : [];
    const out = [];
    const launch = async (fn, fallbackMsg = t('打开工坊失败', 'Failed to open studio')) => {
      try {
        const res = await fn();
        if (res && !res.ok) toast?.({ text: translateBackendText(res.error) || fallbackMsg, kind: 'error' });
      } catch (err) {
        toast?.({ text: translateBackendText(err?.message) || fallbackMsg, kind: 'error' });
      }
    };
    if (files.length && api?.ppt?.draft) {
      out.push(dom('button', {
        type: 'button',
        class: 'v06-btn',
        onclick: () => launch(() => api.ppt.draft({ files, template: S.config?.actions?.template || 'business' }), t('打开 PPT 工坊失败', 'Failed to open PPT Studio')),
      }, t('PPT 工坊', 'PPT Studio')));
    }
    if (files.length && kinds.includes('image') && api?.imgstudio?.open) {
      const imgFile = files[kinds.indexOf('image')] || files[0];
      out.push(dom('button', {
        type: 'button',
        class: 'v06-btn',
        onclick: () => launch(() => api.imgstudio.open({ filePath: imgFile }), t('打开修图工坊失败', 'Failed to open Image Studio')),
      }, t('修图工坊', 'Image Studio')));
    }
    if (files.length && kinds.includes('sheet') && api?.sheetstudio?.open) {
      const shFile = files[kinds.indexOf('sheet')] || files[0];
      out.push(dom('button', {
        type: 'button',
        class: 'v06-btn',
        onclick: () => launch(() => api.sheetstudio.open({ filePath: shFile }), t('打开表格工坊失败', 'Failed to open Sheet Studio')),
      }, t('表格工坊', 'Sheet Studio')));
    }
    if (files.length >= 2 && api?.diff?.compare) {
      out.push(dom('button', {
        type: 'button',
        class: 'v06-btn',
        onclick: () => launch(() => api.diff.compare({ fileA: files[0], fileB: files[1] }), t('打开红线对比失败', 'Failed to open Redline Diff')),
      }, t('红线对比', 'Redline Diff')));
    }
    return out;
  }

  // ------------------------------------------------------------------ Register ONLY the 7 Contract E events (Trap T11!)

  const safeOn = (ch, fn) => {
    try {
      api?.on?.(ch, fn);
    } catch {
      // Ignore if sparse mock or older preload does not declare channel
    }
  };

  safeOn('ppt:blueprint', (bp) => pptUi.setBlueprint(bp, { open: true }));
  safeOn('imgstudio:state', (st) => imgUi.setState(st, { open: true }));
  safeOn('sheetstudio:state', (st) => sheetUi.setState(st, { open: true }));
  safeOn('diff:result', (res) => diffUi.setResult(res, { open: true }));
  safeOn('cu:workflow', (wf) => {
    if (!wf) return;
    if (S.cuPlanSuppressNext) {
      S.cuPlanSuppressNext = false;
      return;
    }
    cuWorkflow = wf;
    cuSkillOpen = false;
    cuIdlePaused = false;
    renderCuPlan();
    openStudio('cu');
  });
  safeOn('cu:stepStatus', (st) => {
    if (!st) return;
    if (!cuWorkflow && st.status === 'paused_high_risk' && st.step) {
      cuWorkflow = {
        id: st.workflowId || 'wf-paused',
        target: st.target || S.layerTarget || { primary: {} },
        instruction: st.message || '',
        steps: [st.step],
      };
    }
    if (!cuWorkflow) return;
    if (st.workflowId && cuWorkflow.id && st.workflowId !== cuWorkflow.id) return;
    const idx = Number(st.stepIndex);
    if (Number.isInteger(idx) && cuWorkflow.steps?.[idx]) {
      if (st.step && typeof st.step === 'object') {
        cuWorkflow.steps[idx] = { ...cuWorkflow.steps[idx], ...st.step };
      }
      cuWorkflow.steps[idx].status = st.status || (st.ok ? 'done' : 'failed');
    }
    if (st.status === 'paused_high_risk') {
      cuIdlePaused = S.mode === 'idle';
      renderCuPlan();
      openStudio('cu');
      reclampAsk();
      reportIdle?.();
      return;
    }
    renderCuPlan();
  });
  safeOn('archive:memory', (payload) => {
    archiveItems = Array.isArray(payload?.items) ? payload.items : [];
    archiveSelected = new Set(archiveItems.map((it) => it.id));
    renderArchiveMemory();
    openStudio('archive');
  });

  async function tryOpenFromPrompt(text) {
    const q = String(text || '').trim();
    if (!q || S.activeStudio) return false;
    const rawFiles = S.inputMode === 'context'
      ? (S.context?.files ?? []).map((f) => (typeof f === 'string' ? f : f?.path)).filter(Boolean)
      : (Array.isArray(S.layerTarget?.files) ? S.layerTarget.files.filter(Boolean) : []);
    const isFolder = isFolderLayer(S.layerTarget) || S.layerTarget?.fileSource === 'folder';
    const allowWithActiveDoc = S.inputMode !== 'context' && Boolean(S.layerTarget?.primary) && !isFolder;
    const intent = parseStudioIntent(q, rawFiles, {
      hasLayerTarget: Boolean(S.layerTarget?.primary),
      allowWithActiveDoc,
    });
    if (!intent || (intent.forceDirect && intent.studio !== 'cu')) return false;

    const run = async (fn) => {
      try {
        const res = await fn();
        if (res?.ok) return { handled: true, ok: true };
        if (res && !res.ok) toast?.({ text: translateBackendText(res.error) || t('打开工坊失败', 'Failed to open studio'), kind: 'error' });
        return { handled: true, ok: false };
      } catch (err) {
        toast?.({ text: translateBackendText(err?.message) || t('打开工坊失败', 'Failed to open studio'), kind: 'error' });
        return { handled: true, ok: false };
      }
    };

    if (intent.studio === 'ppt' && rawFiles.length && api?.ppt?.draft) {
      return run(() => api.ppt.draft({ files: rawFiles, template: intent.template || S.config?.actions?.template || 'business' }));
    }
    if (intent.studio === 'image' && rawFiles.length && api?.imgstudio?.open) {
      const imgFile = rawFiles.find((f) => kindOf(f) === 'image');
      if (imgFile) return run(() => api.imgstudio.open({ filePath: imgFile }));
    }
    if (intent.studio === 'sheet' && rawFiles.length && api?.sheetstudio?.open) {
      const shFile = rawFiles.find((f) => kindOf(f) === 'sheet');
      if (shFile) return run(() => api.sheetstudio.open({ filePath: shFile }));
    }
    if (intent.studio === 'diff' && rawFiles.length >= 2 && api?.diff?.compare) {
      const docFiles = rawFiles.filter((f) => ['word', 'pdf', 'markdown', 'text'].includes(kindOf(f)));
      if (docFiles.length >= 2) return run(() => api.diff.compare({ fileA: docFiles[0], fileB: docFiles[1] }));
    }
    if (intent.studio === 'archive' && api?.archive?.query) {
      await openArchiveMemory();
      return { handled: true, ok: true };
    }
    if (intent.studio === 'organize' && S.inputMode !== 'context' && rawFiles.length && api?.organize?.plan && !/(?:pdf|word|docx|excel|xlsx|ppt|pptx|zip)/i.test(q)) {
      return run(() => api.organize.plan({ files: rawFiles }));
    }
    if (intent.studio === 'cu' && S.layerTarget?.primary && api?.computerUse?.planWorkflow) {
      const mySeq = ++S.cuPlanSeq;
      S.cuPlanSuppressNext = false;
      S.cuPlanning = true;
      renderContext?.();
      try {
        const res = await api.computerUse.planWorkflow({ target: S.layerTarget, instruction: q });
        if (mySeq !== S.cuPlanSeq) return { handled: true, ok: false };
        if (res?.ok) return { handled: true, ok: true };
        toast?.({ text: translateBackendText(res?.error) || t('规划 AI 执行步骤失败', 'Failed to plan AI steps'), kind: 'error' });
        return { handled: true, ok: false };
      } catch (err) {
        if (mySeq !== S.cuPlanSeq) return { handled: true, ok: false };
        toast?.({ text: translateBackendText(err?.message) || t('规划 AI 执行步骤失败', 'Failed to plan AI steps'), kind: 'error' });
        return { handled: true, ok: false };
      } finally {
        if (mySeq === S.cuPlanSeq) {
          S.cuPlanning = false;
          renderContext?.();
        }
      }
    }
    return false;
  }

  async function handlePrompt(text) {
    const q = String(text || '').trim();
    if (!q || !S.activeStudio) return false;
    if (S.activeStudio === 'ppt') return pptUi.handlePrompt(q);
    if (S.activeStudio === 'image') return imgUi.handlePrompt(q);
    if (S.activeStudio === 'sheet') return sheetUi.handlePrompt(q);
    if (S.activeStudio === 'diff') return diffUi.handlePrompt(q);
    if (S.activeStudio === 'archive') {
      await queryArchive(q);
      return true;
    }
    if (S.activeStudio === 'organize') {
      return replanOrganize('custom', q);
    }
    if (S.activeStudio === 'cu' && api?.computerUse?.planWorkflow) {
      const target = cuWorkflow?.target || S.layerTarget;
      if (!target?.primary) return false;
      const mySeq = ++S.cuPlanSeq;
      S.cuPlanSuppressNext = false;
      S.cuPlanning = true;
      cuBusy = true;
      renderCuPlan();
      try {
        const res = await api.computerUse.planWorkflow({ target, instruction: q });
        if (mySeq !== S.cuPlanSeq) return false;
        if (!res?.ok) toast?.({ text: translateBackendText(res?.error) || t('规划 AI 执行步骤失败', 'Failed to plan AI steps'), kind: 'error' });
        return Boolean(res?.ok);
      } catch (err) {
        if (mySeq !== S.cuPlanSeq) return false;
        toast?.({ text: translateBackendText(err?.message) || t('规划 AI 执行步骤失败', 'Failed to plan AI steps'), kind: 'error' });
        return false;
      } finally {
        cuBusy = false;
        if (mySeq === S.cuPlanSeq) S.cuPlanning = false;
        renderCuPlan();
      }
    }
    return false;
  }

  function rerenderActive() {
    if (S.activeStudio === 'ppt') pptUi.render();
    else if (S.activeStudio === 'image') imgUi.render();
    else if (S.activeStudio === 'sheet') sheetUi.render();
    else if (S.activeStudio === 'diff') diffUi.render();
    else if (S.activeStudio === 'cu') renderCuPlan();
    else if (S.activeStudio === 'organize') renderOrganize();
    else if (S.activeStudio === 'archive') renderArchiveMemory();
    if (S.activeStudio && el.q) {
      const ph = studioPlaceholder(S.activeStudio);
      if (ph) el.q.placeholder = ph;
    }
    if (el.modelpop && !el.modelpop.hidden) renderModelPop();
  }

  return {
    openStudio,
    closeStudio,
    syncVisibility,
    reclampAsk,
    onConfig,
    onOrganizePlan,
    onOrganizeDone,
    renderOrganize,
    openArchiveMemory,
    tryOpenFromPrompt,
    handlePrompt,
    layerStudioButtons,
    rerenderActive,
    pptUi,
    imgUi,
    sheetUi,
    diffUi,
  };
}
