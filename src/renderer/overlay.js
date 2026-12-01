// Overlay UI. While pointing, the window shows a frozen frame of the screen and takes the mouse
// and keyboard; while idle it is transparent and click-through except over its own panels.
import { snapLadder } from '../core/snap.js';
import { boxFromPoints, clamp, contains, iou, physicalToDisplayDip, placeNear } from '../core/geometry.js';
import { badgeToken, renderMarkdown } from '../core/markdown.js';
import { FILE_CATEGORIES } from '../core/file-classifier.js';
import { isFolderLayer } from '../core/file-intent.js';
import { DOCUMENT_THEMES } from '../core/document-themes.js';
import { createStudioHost } from './studios/workflow-and-memory-ui.js';
import { applyOverlayStaticI18n, isEn, setLang, t, translateBackendText, translateCategory, translateThemeLabel } from './i18n.js';

const api = window.zhidian;
const $ = (id) => document.getElementById(id);
const el = {
  frame: $('frame'), snap: $('snap'), tag: document.querySelector('#snap .tag'), drag: $('drag'), halo: $('halo'),
  pins: $('pins'), marks: $('marks'), ai: $('aicursor'), ask: $('ask'), sendlist: $('sendlist'), q: $('q'),
  presets: $('presets'), asktools: $('asktools'), hud: $('hud'), bubble: $('bubble'), bwho: $('bwho'), bscripted: $('bscripted'),
  bstop: $('bstop'), bcopy: $('bcopy'), bclose: $('bclose'), bhistory: $('bhistory'), bq: $('bq'), btext: $('btext'), bstatus: $('bstatus'),
  bfoot: $('bfoot'), snapshot: $('snapshot'), stitle: $('stitle'), sclose: $('sclose'), simg: $('simg'),
  smarks: $('smarks'), dock: $('dock'), chips: $('chips'), dclear: $('dclear'), hint: $('hint'), toasts: $('toasts'),
  act: $('act'), actwhat: $('actwhat'), actclose: $('actclose'), actbtns: $('actbtns'), actparam: $('actparam'),
  actstatus: $('actstatus'), actmsg: $('actmsg'), actdone: $('actdone'), actpill: $('actpill'),
  askhead: $('askhead'), contextcard: $('contextcard'), contextactions: $('contextactions'),
  contextmode: $('contextmode'), screenmode: $('screenmode'), qsend: $('qsend'),
  qmatchclip: $('qmatchclip'), layercard: $('layercard'), cupreview: $('cupreview'), orgcard: $('orgcard'),
  activefilepill: $('activefilepill'), archivebar: $('archivebar'),
  modelhud: $('modelhud'), modelpop: $('modelpop'), studioback: $('studioback'),
  pptstudio: $('pptstudio'), imgstudio: $('imgstudio'), sheetstudio: $('sheetstudio'),
  diffstudio: $('diffstudio'), cuplan: $('cuplan'), archivememory: $('archivememory'),
};

const S = {
  mode: 'idle',
  W: window.innerWidth,
  H: window.innerHeight,
  displayId: null,
  bitmap: null,
  cursor: { x: -100, y: -100 },
  overPanel: false,
  ladder: null,
  index: 0,
  bias: 0, // wheel steps away from the default scope
  biasAt: null,
  box: null,
  phase: 'track',
  target: null,
  hoverFrom: null,
  dwellTimer: 0,
  drag: null,
  refs: [],
  fresh: [], // handles pinned since the last question
  extra: new Set(), // older handles the user clicked back in
  anchor: null,
  asked: [], // boxes of what the last question was about
  pinnedAt: new Map(), // handle -> the box it was pinned from, known before the store reports back
  bubbleFit: null, // how the answer bubble is anchored, so it can be re-fitted as it grows
  wheel: { acc: 0, at: 0 },
  autoPinning: null,
  answer: null,
  history: [], // completed { q, streamText, text } turns in the active topic
  lastTurn: null,
  marks: [],
  answerMarks: new Map(),
  markQueue: Promise.resolve(),
  markGeneration: 0, // invalidates queued animations and image requests when marks are cleared
  aiAt: null,
  config: {},
  context: null,
  inputMode: 'screen',
  contextBusy: false,
  contextStopping: false,
  contextRequest: 0,
  contextResult: null,
  contextParam: null,
  selectionMessage: '',
  resolvingFiles: false,
  selectionGeneration: 0,
  // v0.6 Layer/Process recognition, Computer Use, Organize & Auto-Archive state
  activeStudio: null,
  layerTarget: null,
  layerSwitchSeq: 0,
  layerClearedAt: 0,
  processControlMode: false,
  cuPlanning: false,
  cuPlanSeq: 0,
  cuPlanSuppressNext: false,
  autonomousConfirmArmed: false,
  autonomousConfirmTimer: 0,
  cuPreview: null,
  organizePlan: null,
  organizeOverrides: {},
  organizeExcluded: new Set(),
  lastOrganizeTxId: '',
  activeFiles: [],
  pendingArchive: null,
  archiveTickTimer: 0,
  lastInput: Date.now(),
  timers: { marks: 0, bubble: 0, act: 0, pill: 0 },
  act: null,
};

const ASK_W = 340;
const DWELL_MS = 380;
const DWELL_AFTER_MS = 650;
const kb = (bytes) => (bytes < 10240 ? (bytes / 1024).toFixed(1) : Math.round(bytes / 1024)) + ' KB';
const refOf = (handle) => S.refs.find((r) => r.handle === handle);
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null) node.append(c);
  return node;
}

// ------------------------------------------------------------------ v0.6 Layer / Computer Use / Organize / Archive UI

const layerKeyOf = (ly) => `${ly?.windowId || ly?.hwnd || ''}:${ly?.pid || 0}:${Number.isFinite(Number(ly?.layerIndex)) ? Number(ly.layerIndex) : 0}`;
const safeLayerIndex = (ly) => (Number.isFinite(Number(ly?.layerIndex)) ? Number(ly.layerIndex) : 0);

async function planProcessInstruction(instruction) {
  const instr = String(instruction ?? '').trim();
  const target = S.layerTarget;
  if (!instr || !target?.primary || S.cuPlanning) return false;
  const mySeq = ++S.cuPlanSeq;
  S.cuPlanSuppressNext = false;
  S.cuPlanning = true;
  if (el.qsend) el.qsend.disabled = true;
  const appName = target.primary.app || t('目标进程', 'target app');
  toast({ text: t(`正在为 ${appName} 规划 AI 执行步骤…`, `Planning AI steps for ${appName}…`) });
  try {
    const res = api.computerUse?.planWorkflow
      ? await api.computerUse.planWorkflow({ target, instruction: instr })
      : await api.computerUse?.plan?.({ target, instruction: instr });
    if (mySeq !== S.cuPlanSeq) return false;
    if (res?.ok) return true;
    toast({ text: translateBackendText(res?.error) || t('AI 执行规划失败，请确认本地或云端模型已就绪', 'AI action planning failed — ensure a local or cloud model is ready'), kind: 'error' });
    return false;
  } catch (err) {
    if (mySeq !== S.cuPlanSeq) return false;
    toast({ text: translateBackendText(err?.message) || t('AI 执行规划失败', 'AI action planning failed'), kind: 'error' });
    return false;
  } finally {
    if (mySeq === S.cuPlanSeq) {
      S.cuPlanning = false;
      renderContext();
    }
  }
}

function isIdleHighRiskPreview() {
  return S.mode === 'idle' && Boolean(S.cuPreview?.pausedHighRisk);
}

function hideIdlePreviewSiblings() {
  for (const node of [
    el.layercard,
    el.contextcard,
    el.contextactions,
    el.presets,
    el.sendlist,
    $('selectionhint'),
    document.querySelector('.section-label'),
  ]) {
    if (node) node.hidden = true;
  }
}

function renderLayerCard({ restoreSelectFocus = false } = {}) {
  if (!el.layercard) return;
  if (isIdleHighRiskPreview()) {
    el.layercard.hidden = true;
    return;
  }
  const target = S.layerTarget;
  if (!target?.primary) {
    S.processControlMode = false;
    S.autonomousConfirmArmed = false;
    clearTimeout(S.autonomousConfirmTimer);
    el.layercard.hidden = true;
    el.layercard.replaceChildren();
    return;
  }
  const p = target.primary;
  const pLayerIdx = safeLayerIndex(p);
  const confPct = target.match?.confidence ? Math.round(target.match.confidence * 100) : 0;
  const conf = confPct ? t(` · 匹配 ${confPct}%`, ` · ${confPct}% match`) : '';
  const titleText = p.title ? ` — ${p.title.slice(0, 32)}` : '';
  const occCount = target.occludedBy?.length || 0;
  const occluded = occCount
    ? t(`（已过滤 ${occCount} 个前景遮挡层）`, ` (${occCount} foreground occluder${occCount > 1 ? 's' : ''} filtered)`)
    : '';
  const stackedLayers = Array.isArray(target.overlappingLayers) && target.overlappingLayers.length > 1
    ? target.overlappingLayers
    : (Array.isArray(target.layersHit) && target.layersHit.length > 1 ? target.layersHit : []);
  const currentKey = layerKeyOf(p);
  const layerSelect = stackedLayers.length > 1
    ? h('select', {
        class: 'v06-select layer-switch',
        title: t('切换选框下方叠放的目标窗口图层', 'Switch among stacked windows under this region'),
        onchange: async (e) => {
          const picked = stackedLayers.find((ly) => layerKeyOf(ly) === e.target.value);
          if (!picked) return;
          const keepSelectFocus = document.activeElement === e.target;
          const seq = ++S.layerSwitchSeq;
          const pickedIdx = safeLayerIndex(picked);
          S.autonomousConfirmArmed = false;
          clearTimeout(S.autonomousConfirmTimer);
          const nextOptimistic = {
            ...S.layerTarget,
            primary: picked,
            occludedBy: stackedLayers.filter((ly) => safeLayerIndex(ly) < pickedIdx),
            files: [],
            fileNames: [],
            fileKinds: [],
            fileSource: 'none',
            _userSwitched: true,
          };
          S.layerTarget = nextOptimistic;
          if (!isFolderLayer(nextOptimistic) && S.inputMode === 'context') {
            S.inputMode = 'screen';
            S.selectionMessage = '';
          }
          renderLayerCard({ restoreSelectFocus: keepSelectFocus });
          renderContext();
          toast({
            text: t(
              `已切换目标进程：${picked.app || '窗口'} (图层 #${pickedIdx + 1})`,
              `Switched target process: ${picked.app || 'Window'} (Layer #${pickedIdx + 1})`,
            ),
          });
          try {
            const res = await api.layer?.select?.({
              windowId: picked.windowId || picked.hwnd || '',
              pid: picked.pid,
              layerIndex: pickedIdx,
            });
            if (res?.ok && res.target?.primary && seq === S.layerSwitchSeq) {
              S.layerTarget = { ...res.target, _userSwitched: true };
              if (res.target.fileSource !== 'folder' && !isFolderLayer(res.target) && S.inputMode === 'context') {
                S.inputMode = 'screen';
                S.selectionMessage = '';
              }
              renderLayerCard({
                restoreSelectFocus: Boolean(document.activeElement?.classList?.contains('layer-switch')),
              });
              renderContext();
            }
          } catch {}
        },
      }, ...stackedLayers.map((ly) => {
        const idxLabel = safeLayerIndex(ly) + 1;
        const visPct = Math.round((ly.visibleRatio ?? 0) * 100);
        const stateTag = ly.fullyOccluded
          ? t('被遮挡', 'occluded')
          : visPct < 99
            ? t(`可见 ${visPct}%`, `${visPct}% visible`)
            : t('顶层', 'top');
        return h('option', { value: layerKeyOf(ly), selected: layerKeyOf(ly) === currentKey },
          `#${idxLabel} ${ly.app || t('窗口', 'App')} (${stateTag})`);
      }))
    : null;
  const realFiles = Array.isArray(target.files) ? target.files : [];
  const fileKinds = Array.isArray(target.fileKinds) ? target.fileKinds : [];
  const fileNames = Array.isArray(target.fileNames) && target.fileNames.length
    ? target.fileNames
    : realFiles.map((f) => String(f).split(/[/\\]/).pop());

  const singleKind = realFiles.length === 1 ? fileKinds[0] : null;
  const allImages = realFiles.length > 0 && fileKinds.length === realFiles.length && fileKinds.every((k) => k === 'image');
  const allSheets = realFiles.length > 0 && fileKinds.length === realFiles.length && fileKinds.every((k) => k === 'sheet');
  const canPpt = realFiles.length > 0 && (!fileKinds.length || fileKinds.some((k) => ['word', 'markdown', 'text', 'pdf', 'image'].includes(k)));

  const buttons = [];
  if (allImages) {
    buttons.push(
      h('button', {
        type: 'button',
        class: 'v06-btn primary',
        onclick: async () => {
          const instr = el.q.value.trim() || t('调亮并锐化', 'Brighten and sharpen');
          await runContext({ actionId: 'image.edit', param: instr });
        },
      }, t('直接修改图片', 'Edit Image')),
      h('button', {
        type: 'button',
        class: 'v06-btn',
        onclick: () => runContext({ actionId: 'image.rmbg' }),
      }, t('AI 抠图', 'AI Cutout')),
      h('button', {
        type: 'button',
        class: 'v06-btn',
        onclick: () => runContext({ actionId: 'image.upscale' }),
      }, t('超分 4×', 'Upscale 4×')),
      h('button', {
        type: 'button',
        class: 'v06-btn',
        onclick: () => runContext({ actionId: 'image.webp' }),
      }, t('转 WebP', 'To WebP')),
    );
  } else if (singleKind === 'word') {
    const defaultTpl = S.config?.actions?.template || 'business';
    const tplSel = h('select', { class: 'v06-select', title: t('选择文档/PPT 模板', 'Select document/PPT theme') },
      ...DOCUMENT_THEMES.map((th) => h('option', { value: th.id, selected: th.id === defaultTpl }, translateThemeLabel(th.id, th.label))),
    );
    buttons.push(
      tplSel,
      h('button', {
        type: 'button',
        class: 'v06-btn primary',
        onclick: () => runContext({ actionId: 'files.pptx', param: tplSel.value }),
      }, t('做成 PPT', 'Make PPT')),
      h('button', {
        type: 'button',
        class: 'v06-btn',
        onclick: () => runContext({ actionId: 'word.restyle' }),
      }, t('一键排版', 'Auto Style')),
      h('button', {
        type: 'button',
        class: 'v06-btn',
        onclick: () => runContext({ actionId: 'files.pdf' }),
      }, t('转成 PDF', 'To PDF')),
      h('button', {
        type: 'button',
        class: 'v06-btn',
        onclick: () => runContext({ actionId: 'word.images' }),
      }, t('提取图片', 'Extract Images')),
    );
  } else if (singleKind === 'pdf') {
    const defaultTpl = S.config?.actions?.template || 'business';
    const tplSel = h('select', { class: 'v06-select', title: t('选择 PPT 视觉模板', 'Select PPT visual theme') },
      ...DOCUMENT_THEMES.map((th) => h('option', { value: th.id, selected: th.id === defaultTpl }, translateThemeLabel(th.id, th.label))),
    );
    buttons.push(
      tplSel,
      h('button', {
        type: 'button',
        class: 'v06-btn primary',
        onclick: () => runContext({ actionId: 'files.pptx', param: tplSel.value }),
      }, t('做成 PPT', 'Make PPT')),
      h('button', {
        type: 'button',
        class: 'v06-btn',
        onclick: () => runContext({ actionId: 'pdf.word' }),
      }, t('转成 Word', 'To Word')),
      h('button', {
        type: 'button',
        class: 'v06-btn',
        onclick: () => runContext({ actionId: 'pdf.split' }),
      }, t('拆成单页', 'Split Pages')),
    );
  } else if (allSheets) {
    buttons.push(
      h('button', {
        type: 'button',
        class: 'v06-btn primary',
        onclick: () => runContext({ actionId: realFiles.length > 1 ? 'sheets.merge' : 'sheet.xlsx' }),
      }, realFiles.length > 1 ? t('合并表格', 'Merge Sheets') : t('转 XLSX', 'To XLSX')),
      h('button', {
        type: 'button',
        class: 'v06-btn',
        onclick: () => runContext({ actionId: 'sheet.csv' }),
      }, t('转 CSV', 'To CSV')),
    );
  } else if (realFiles.length > 0 && canPpt) {
    const defaultTpl = S.config?.actions?.template || 'business';
    const tplSel = h('select', { class: 'v06-select', title: t('选择 PPT 视觉模板', 'Select PPT visual theme') },
      ...DOCUMENT_THEMES.map((th) => h('option', { value: th.id, selected: th.id === defaultTpl }, translateThemeLabel(th.id, th.label))),
    );
    buttons.push(
      tplSel,
      h('button', {
        type: 'button',
        class: 'v06-btn primary',
        onclick: () => runContext({ actionId: 'files.pptx', param: tplSel.value }),
      }, t('做成 PPT', 'Make PPT')),
      h('button', {
        type: 'button',
        class: 'v06-btn',
        onclick: async () => {
          const res = await api.organize?.plan?.(realFiles);
          if (!res?.ok) toast({ text: res?.error || t('生成整理预览失败', 'Failed to generate organize preview'), kind: 'error' });
        },
      }, t('智能整理', 'Smart Organize')),
    );
  } else {
    buttons.push(
      h('button', {
        type: 'button',
        class: 'v06-btn',
        onclick: () => {
          if (S.processControlMode) {
            S.processControlMode = false;
            renderLayerCard();
          }
          const instr = el.q.value.trim() || t('调亮并锐化', 'Brighten and sharpen');
          void submit(instr);
        },
      }, t('直接修这张图', 'Edit This Image')),
    );
  }

  buttons.push(
    ...studios.layerStudioButtons(target),
    h('button', {
      type: 'button',
      class: S.processControlMode ? 'v06-btn active' : (realFiles.length > 0 ? 'v06-btn' : 'v06-btn primary'),
      dataset: { directCuToggle: '1' },
      onclick: () => {
        S.processControlMode = !S.processControlMode;
        if (S.processControlMode && S.inputMode === 'context') S.inputMode = 'screen';
        renderLayerCard();
        renderContext();
        el.q?.focus();
      },
    }, S.processControlMode
      ? t('● AI 指令操控中', '● AI Control ON')
      : t('AI 指令操控', 'AI Control')),
    h('button', {
      type: 'button',
      class: 'v06-btn',
      onclick: async () => {
        const instr = el.q.value.trim();
        if (!instr) {
          toast({ text: t('请先在下方输入框描述要执行的动作（如：点击保存按钮）', 'Describe the action to preview below first (e.g. Click the Save button)') });
          el.q?.focus();
          return;
        }
        const res = await api.computerUse?.plan?.({ target, instruction: instr });
        if (!res?.ok) toast({ text: translateBackendText(res?.error) || t('规划失败', 'Planning failed'), kind: 'error' });
      },
    }, t('单步预览', 'Single Step')),
    h('button', {
      type: 'button',
      class: S.autonomousConfirmArmed ? 'v06-btn danger' : 'v06-btn',
      onclick: async () => {
        const instr = el.q.value.trim();
        if (!instr) {
          toast({ text: t('请先在下方输入要对该进程执行的连续任务。', 'Enter a multi-step task for this process below first.') });
          el.q?.focus();
          return;
        }
        if (!S.autonomousConfirmArmed) {
          S.autonomousConfirmArmed = true;
          clearTimeout(S.autonomousConfirmTimer);
          S.autonomousConfirmTimer = setTimeout(() => {
            S.autonomousConfirmArmed = false;
            renderLayerCard();
          }, 4500);
          renderLayerCard();
          toast({ text: t('再次点击确认开始多步自主操控；运行中可随时按 Esc 或移鼠 24px 急停。', 'Click again to confirm autonomous run. Press Esc or move mouse 24px to stop anytime.') });
          return;
        }
        S.autonomousConfirmArmed = false;
        clearTimeout(S.autonomousConfirmTimer);
        renderLayerCard();
        await api.computerUse?.autonomous?.({ target, instruction: instr });
      },
    }, S.autonomousConfirmArmed
      ? t('确认开始自主操控？(Esc急停)', 'Confirm Autonomous Run? (Esc Stop)')
      : t('自主操控 (Esc急停)', 'Autonomous (Esc Stop)')),
  );

  const sep = isEn() ? ', ' : '、';
  const subHint = S.processControlMode
    ? t(
      `已锁定 ${p.app || '当前进程'} · 输入指令按 Enter 自动规划步骤预览（执行时 Esc/移鼠24px急停）`,
      `Locked ${p.app || 'process'} · Press Enter to auto-plan step preview (Esc / 24px stop during run)`,
    )
    : allImages
    ? t(
      `图片：${fileNames.slice(0, 3).join('、')} · 可直接输入“旋转90度调亮锐化 / 抠图 / 去水印”改图`,
      `Images: ${fileNames.slice(0, 3).join(sep)} · Type edits like "brighten & sharpen / cutout / de-watermark"`,
    )
    : singleKind === 'word'
      ? t(
        `Word 文档：${fileNames[0]} · 可直接输入“一键排版 / 做成暗黑科技风ppt / 转pdf”`,
        `Word doc: ${fileNames[0]} · Try "auto style / build Dark Tech PPT / export PDF"`,
      )
      : singleKind === 'pdf'
        ? t(
          `PDF 文档：${fileNames[0]} · 可直接输入“转word / 提取第1-3页 / 做成ppt”`,
          `PDF doc: ${fileNames[0]} · Try "convert to Word / extract pages 1-3 / build PPT"`,
        )
        : realFiles.length > 0
          ? t(
            `文件：${fileNames.slice(0, 3).join('、')}${realFiles.length > 3 ? ` 等 ${realFiles.length} 个` : ''} · 可直接输入“做成暗黑科技风ppt”或点击下方按钮`,
            `Files: ${fileNames.slice(0, 3).join(sep)}${realFiles.length > 3 ? ` +${realFiles.length - 3} more` : ''} · Type a command or open a Studio below`,
          )
          : t(
            `窗口${titleText} · 直接输入操作指令（如“输入…并发送”）或提问`,
            `Window${titleText} · Type an AI action command or ask a question`,
          );

  const pidPart = Number.isFinite(Number(p.pid)) && Number(p.pid) > 0 ? ` (PID ${p.pid})` : '';
  el.layercard.hidden = false;
  el.layercard.replaceChildren(
    h('div', { class: 'v06-head' },
      h('span', { class: 'v06-badge' }, t(`图层 #${pLayerIdx + 1}`, `Layer #${pLayerIdx + 1}`)),
      realFiles.length > 0 ? h('span', { class: 'v06-badge org' }, t(`已关联 ${realFiles.length} 个真实文件`, `${realFiles.length} linked file${realFiles.length > 1 ? 's' : ''}`)) : null,
      h('b', {}, `${p.app || t('未知进程', 'Unknown process')}${pidPart}`),
      layerSelect,
      h('span', { class: 'v06-meta' }, `${conf}${occluded}`),
    ),
    h('div', { class: 'v06-sub', title: subHint }, subHint),
    h('div', { class: 'v06-btns' }, ...buttons),
  );
  if (restoreSelectFocus) {
    el.layercard.querySelector('.layer-switch')?.focus({ preventScroll: true });
  }
  el.ask.style.maxHeight = '';
  el.ask.scrollTop = 0;
  if ((realFiles.length > 0 || p) && el.qsend) el.qsend.disabled = false;
  if (S.activeStudio) studios.syncVisibility();
  reportIdle();
}

function renderCuPreview() {
  if (!el.cupreview) return;
  const pv = S.cuPreview;
  if (!pv?.step) {
    el.cupreview.hidden = true;
    el.cupreview.replaceChildren();
    if (!S.marks.length) el.ai?.classList.remove('on');
    return;
  }
  const st = pv.step;
  const isIdleHighRisk = Boolean(pv.pausedHighRisk || S.mode === 'idle');
  const payloadParts = [];
  if (typeof st.text === 'string' && st.text) payloadParts.push(t(`输入: "${st.text}"`, `Type: "${st.text}"`));
  if (typeof st.keys === 'string' && st.keys) payloadParts.push(t(`快捷键: ${st.keys}`, `Keys: ${st.keys}`));
  const subText = st.reason ? translateBackendText(st.reason) : t('准备执行进程交互', 'Ready to execute process interaction');
  el.cupreview.hidden = false;
  el.cupreview.replaceChildren(...[
    isIdleHighRisk
      ? h('div', { class: 'cu-idle-banner', role: 'alert' },
          t('高危步骤暂停 — 确认后将先隐藏此面板再执行，按 Esc 或点 ✕ 取消', 'High-risk step paused — panel hides before running; press Esc or ✕ to cancel'))
      : null,
    h('div', { class: 'v06-head' },
      h('span', { class: 'v06-badge cu' }, `Computer Use · ${st.engine === 'uia' ? 'UIA' : 'SendInput'}`),
      h('b', {}, String(st.kind || 'action')),
      h('span', { class: 'v06-meta' }, Number.isFinite(st.x) && Number.isFinite(st.y) ? `(${st.x}, ${st.y})` : ''),
    ),
    h('div', { class: 'v06-sub', title: subText }, subText),
    payloadParts.length ? h('div', { class: 'cu-step-payload' }, payloadParts.join(' · ')) : null,
    h('div', { class: 'v06-btns' },
      h('button', {
        type: 'button',
        class: 'v06-btn primary',
        onclick: async () => {
          const id = pv.id;
          const wasIdle = S.mode === 'idle';
          S.cuPreview = null;
          renderCuPreview();
          if (wasIdle && !S.activeStudio && el.ask) {
            el.ask.hidden = true;
            reportIdle();
          }
          const res = await api.computerUse?.approve?.(id);
          if (!res?.ok) toast({ text: translateBackendText(res?.message || res?.error) || t('执行未完成', 'Execution did not complete'), kind: 'error' });
        },
      }, t('确认执行此步', 'Approve & Run Step')),
      h('button', {
        type: 'button',
        class: 'v06-btn',
        onclick: () => {
          const wasIdle = S.mode === 'idle';
          S.cuPreview = null;
          renderCuPreview();
          api.computerUse?.cancel?.();
          if (wasIdle) {
            api.computerUse?.stop?.();
            if (!S.activeStudio && el.ask) el.ask.hidden = true;
            reportIdle();
            api.exit?.();
          }
        },
      }, t('取消', 'Cancel')),
    ),
  ].filter(Boolean));
  if (Number.isFinite(st.x) && Number.isFinite(st.y) && el.ai) {
    const dip = physicalToDisplayDip(st.x, st.y, pv.target || S.layerTarget);
    if (dip) {
      const cx = clamp(Math.round(dip.x), 8, Math.max(8, (S.W || window.innerWidth) - 12));
      const cy = clamp(Math.round(dip.y), 8, Math.max(8, (S.H || window.innerHeight) - 12));
      el.ai.style.transform = `translate(${cx}px, ${cy}px)`;
      el.ai.classList.add('on');
    }
  }
  if (S.activeStudio) studios.syncVisibility();
  reportIdle();
}

function renderOrganizeCard() {
  studios.renderOrganize();
}

function renderActiveFilePill() {
  if (!el.activefilepill) return;
  const list = S.activeFiles ?? [];
  if (!list.length) {
    el.activefilepill.hidden = true;
    el.activefilepill.textContent = '';
    return;
  }
  const top = list[0];
  const more = list.length > 1 ? ` (+${list.length - 1})` : '';
  el.activefilepill.hidden = false;
  el.activefilepill.textContent = t(
    `运行中：${top.name} · ${top.category}${more}`,
    `Active: ${top.name} · ${translateCategory(top.category)}${more}`,
  );
  el.activefilepill.title = list.map((f) => `${f.app}: ${f.name} → ${translateCategory(f.category)}`).join('\n');
}

function renderArchiveBar({ restoreCatFocus = false } = {}) {
  if (!el.archivebar) return;
  clearInterval(S.archiveTickTimer);
  const job = S.pendingArchive;
  if (!job) {
    el.archivebar.hidden = true;
    el.archivebar.replaceChildren();
    reportIdle();
    return;
  }
  const leftSec = () => Math.max(0, Math.ceil((job.expiresAt - Date.now()) / 1000));
  const counterText = (s) => t(`${s}s 后自动归档`, `Auto-archiving in ${s}s`);
  const counter = h('span', { class: 'archive-sec' }, counterText(leftSec()));
  const catSel = h('select', {
    onchange: async (e) => {
      const keepFocus = document.activeElement === e.target;
      const res = await api.archive?.changeCategory?.(job.jobId, e.target.value);
      if (res?.ok && res.job && S.pendingArchive?.jobId === job.jobId) {
        S.pendingArchive = res.job;
        renderArchiveBar({ restoreCatFocus: keepFocus });
      }
    },
  }, ...FILE_CATEGORIES.map((c) => h('option', { value: c, selected: c === job.category }, translateCategory(c))));
  el.archivebar.hidden = false;
  el.archivebar.replaceChildren(
    h('div', { class: 'v06-head' },
      h('span', { class: 'v06-badge org' }, t('文档已关闭', 'Document Closed')),
      h('b', { title: job.filePath }, job.fileName),
      counter,
    ),
    h('div', { class: 'v06-btns' },
      catSel,
      h('button', {
        type: 'button',
        class: 'v06-btn primary',
        onclick: async () => {
          S.pendingArchive = null;
          renderArchiveBar();
          await api.archive?.now?.(job.jobId);
        },
      }, t('立即归档', 'Archive Now')),
      h('button', {
        type: 'button',
        class: 'v06-btn',
        onclick: async () => {
          S.pendingArchive = null;
          renderArchiveBar();
          await api.archive?.cancel?.(job.jobId);
        },
      }, t('取消', 'Cancel')),
    ),
  );
  if (restoreCatFocus) catSel.focus({ preventScroll: true });
  S.archiveTickTimer = setInterval(() => {
    const s = leftSec();
    counter.textContent = counterText(s);
    if (s <= 0) clearInterval(S.archiveTickTimer);
  }, 500);
  reportIdle();
}

el.qmatchclip?.addEventListener('click', async () => {
  const res = await api.layer?.matchClipboard?.();
  if (!res?.ok) toast({ text: res?.error || t('未能识别剪贴板小图对应进程', 'Could not match clipboard image to a running process'), kind: 'error' });
});
el.activefilepill?.addEventListener('click', () => void studios.openArchiveMemory());
el.btext?.addEventListener('click', (e) => {
  const badge = e.target.closest?.('.badge,[data-mark]');
  if (!badge || !el.ai) return;
  const n = Number(badge.dataset.mark || badge.textContent.trim());
  const hit = S.answerMarks.get(n) || S.marks.find((x) => Number(x.mark?.n) === n)?.mark;
  if (!hit || !Number.isFinite(hit.x) || !Number.isFinite(hit.y)) return;
  const cx = clamp(Math.round(hit.x), 8, Math.max(8, (S.W || window.innerWidth) - 12));
  const cy = clamp(Math.round(hit.y), 8, Math.max(8, (S.H || window.innerHeight) - 12));
  el.ai.style.transform = `translate(${cx}px, ${cy}px)`;
  el.ai.classList.add('on');
  S.aiAt = { x: cx, y: cy };
});

document.addEventListener('pointerdown', (event) => {
  const button = event.target.closest?.('.mode-tabs button, #presets button, .context-action, #qsend, .v06-btn, .primary-button');
  if (!button || button.disabled || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const rect = button.getBoundingClientRect();
  button.style.setProperty('--ripple-x', `${event.clientX - rect.left}px`);
  button.style.setProperty('--ripple-y', `${event.clientY - rect.top}px`);
  button.classList.remove('press-ripple');
  void button.offsetWidth;
  button.classList.add('press-ripple');
  button.addEventListener('animationend', () => button.classList.remove('press-ripple'), { once: true });
});
document.addEventListener('animationend', (event) => { if (event.target.matches?.('.panel')) reportIdle(); });

// ------------------------------------------------------------------ mode

function enterPointing(p) {
  S.cuPreview = null;
  S.layerTarget = null;
  S.layerClearedAt = Date.now();
  S.layerSwitchSeq++;
  S.processControlMode = false;
  S.cuPlanning = false;
  S.cuPlanSeq++;
  S.cuPlanSuppressNext = false;
  S.autonomousConfirmArmed = false;
  clearTimeout(S.autonomousConfirmTimer);
  S.organizePlan = null;
  studios.closeStudio();
  renderLayerCard();
  renderCuPreview();
  renderOrganizeCard();
  S.selectionGeneration++;
  S.mode = 'pointing';
  S.W = p.display.w;
  S.H = p.display.h;
  S.displayId = p.display.id;
  S.bitmap = { data: p.bitmap.data, width: p.bitmap.width, height: p.bitmap.height };
  S.cursor = { ...p.cursor };
  S.fresh = [];
  S.extra.clear();
  S.bias = 0;
  S.biasAt = null;
  S.drag = null;
  S.autoPinning = null;
  S.anchor = null;
  S.asked = [];
  S.pinnedAt.clear();
  S.phase = 'track';
  S.target = null;
  S.answer = null;
  S.contextRequest++;
  S.contextBusy = false;
  S.contextStopping = false;
  S.contextResult = null;
  S.context = null; // a fresh foreground snapshot follows the mode event
  S.contextParam = null;
  S.selectionMessage = '';
  S.resolvingFiles = false;
  S.inputMode = 'screen';
  // The last pointer event of the previous session was very likely on one of our own panels
  // (an option, a button). This is a new screen: nothing is under the cursor until it moves.
  S.overPanel = false;
  S.wheel = { acc: 0, at: 0 };
  S.lastInput = Date.now();
  delete el.ask.dataset.moved;
  delete el.bubble.dataset.moved;
  delete el.snapshot.dataset.moved;
  clearTimeout(S.timers.marks);
  clearTimeout(S.timers.bubble);
  clearTimeout(S.timers.act); // an action panel that is up stays while pointing
  if (S.act?.state === 'pill') expandActPill();
  clearMarks();
  el.bubble.hidden = true;
  // Draw the frame at exactly the display's size, not the window's: on X11 Chromium makes a
  // window that matches the screen one pixel smaller, and stretching the screenshot to fit
  // that would blur every pixel of it.
  el.frame.style.width = S.W + 'px';
  el.frame.style.height = S.H + 'px';
  el.frame.src = p.frame;
  document.body.classList.remove('idle', 'blank');
  document.body.classList.add('pointing');
  el.q.value = '';
  el.ask.hidden = false;
  el.ask.classList.remove('quiet');
  $('quickadvanced').open = false;
  el.hint.hidden = false;
  renderAll();
  moveHalo();
  snapNow();
  armDwell();
  showDialog({ x: S.cursor.x, y: S.cursor.y, w: 1, h: 1 });
  el.q.focus();
}

function enterIdle() {
  if (S.cuPlanning) {
    S.cuPlanSeq++;
    S.cuPlanSuppressNext = true;
  }
  S.cuPreview = null;
  S.processControlMode = false;
  S.cuPlanning = false;
  S.autonomousConfirmArmed = false;
  clearTimeout(S.autonomousConfirmTimer);
  studios.closeStudio();
  renderCuPreview();
  S.selectionGeneration++;
  S.mode = 'idle';
  S.bitmap = null;
  S.drag = null;
  S.autoPinning = null;
  S.box = null;
  S.target = null;
  clearTimeout(S.dwellTimer);
  el.frame.removeAttribute('src');
  document.body.classList.remove('pointing');
  document.body.classList.add('idle');
  el.snap.classList.remove('on');
  el.drag.style.display = 'none';
  el.ask.hidden = true;
  el.hint.hidden = true;
  el.q.blur();
  // The answer and the marks stay for a while: "press Retry" is most useful once the person
  // is back in their app. They time out because the live screen moves on.
  clearTimeout(S.timers.marks);
  S.timers.marks = setTimeout(() => fadeMarks(), 14000);
  clearTimeout(S.timers.bubble);
  S.timers.bubble = setTimeout(() => { el.bubble.hidden = true; reportIdle(); }, 90000);
  if (S.act && S.act.state !== 'working') actTimeout(S.act.state === 'done' ? 30000 : S.act.state === 'pill' ? 4500 : 9000);
  renderAll();
}

// ------------------------------------------------------------------ snapping

function moveHalo() {
  el.halo.style.transform = `translate(${S.cursor.x}px, ${S.cursor.y}px)`;
}

function renderSnapBox(b, n, repositionAsk = true) {
  Object.assign(el.snap.style, { left: b.x - 2 + 'px', top: b.y - 2 + 'px', width: b.w + 4 + 'px', height: b.h + 4 + 'px' });
  el.snap.classList.add('on');
  el.snap.classList.toggle('flip', b.y < 30);
  el.snap.classList.toggle('inside', b.y < 30 && b.y + b.h > S.H - 30);
  el.snap.classList.toggle('big', b.w * b.h > S.W * S.H * 0.3);
  el.tag.textContent = b.kind === 'screen'
    ? t(`整个屏幕 · ${S.index + 1}/${n}`, `Full screen · ${S.index + 1}/${n}`)
    : t(`范围 ${S.index + 1}/${n} · ${b.w}×${b.h}`, `Scope ${S.index + 1}/${n} · ${b.w}×${b.h}`);
  if (S.phase === 'hover' && S.inputMode === 'screen') {
    S.target = b;
    if (repositionAsk) {
      placeAsk(b);
      const d = distToDialog(S.cursor.x, S.cursor.y);
      S.hoverFrom = { x: S.cursor.x, y: S.cursor.y, start: d, min: d };
    }
  }
}

function snapNow() {
  if (S.mode !== 'pointing' || !S.bitmap || S.phase === 'fixed' || S.activeStudio) return;
  if (S.drag?.active) {
    el.snap.classList.remove('on');
    return;
  }
  if (S.overPanel) return; // over our own dialog: keep whatever is boxed
  if (S.biasAt && Math.hypot(S.cursor.x - S.biasAt.x, S.cursor.y - S.biasAt.y) > 90) {
    S.bias = 0;
    S.biasAt = null;
  }
  S.ladder = snapLadder(S.bitmap, S.cursor.x, S.cursor.y);
  const n = S.ladder.boxes.length;
  S.index = clamp(S.ladder.defaultIndex + S.bias, 0, n - 1);
  S.box = S.ladder.boxes[S.index];
  renderSnapBox(S.box, n, true);
}

function changeScope(step) {
  if (!S.ladder) return;
  const n = S.ladder.boxes.length;
  const next = clamp(S.index + step, 0, n - 1);
  S.bias = next - S.ladder.defaultIndex;
  S.biasAt = { ...S.cursor };
  if (S.overPanel) {
    S.index = next;
    S.box = S.ladder.boxes[S.index];
    renderSnapBox(S.box, n, false);
    return;
  }
  snapNow();
}

let snapQueued = false;
function queueSnap() {
  if (snapQueued) return;
  snapQueued = true;
  requestAnimationFrame(() => {
    snapQueued = false;
    snapNow();
  });
}

// ------------------------------------------------------------------ hover dialog

/** Start (or restart) the rest timer: when the cursor stays put, the dialog comes up by itself. */
function armDwell() {
  clearTimeout(S.dwellTimer);
  if (S.mode !== 'pointing') return;
  S.dwellTimer = setTimeout(onDwell, S.phase === 'after' ? DWELL_AFTER_MS : DWELL_MS);
}

function onDwell() {
  if (S.mode !== 'pointing' || S.inputMode === 'context' || S.activeStudio || S.drag || S.overPanel || !S.box) return;
  if (S.phase !== 'track' && S.phase !== 'after') return;
  if (el.q.value) return; // a half-typed follow-up keeps its dialog
  // Resting on the very thing that was just asked about is not a new target: the dialog stays
  // where it is, ready for a follow-up, instead of starting over on the same block.
  if (S.phase === 'after' && S.asked.some((b) => iou(b, S.box) > 0.9)) return;
  S.phase = 'hover';
  S.target = S.box;
  showDialog(S.box);
  const d = distToDialog(S.cursor.x, S.cursor.y);
  S.hoverFrom = { x: S.cursor.x, y: S.cursor.y, start: d, min: d };
}

function showDialog(box) {
  el.hint.hidden = true;
  el.ask.classList.remove('quiet');
  renderSendList();
  renderHud();
  placeAsk(box);
}

function hideDialog() {
  if (S.inputMode === 'context' || S.activeStudio) return;
  el.ask.classList.add('quiet');
}

/**
 * The dialog has lost what it was about (the hover was left, the last pin was removed). Before
 * any answer it disappears and the box follows the cursor again. After an answer it goes back to
 * where the question was asked and offers follow-ups, so there is always a visible place to type.
 */
function releaseDialog() {
  S.target = null;
  if (S.answer) {
    S.phase = 'after';
    showDialog(S.anchor ?? { x: S.cursor.x, y: S.cursor.y, w: 1, h: 1, kind: 'window' });
  } else {
    S.phase = 'track';
    S.anchor = null;
    hideDialog();
  }
}

/** Distance from a point to the dialog (0 inside it). */
function distToDialog(x, y) {
  const a = el.ask.getBoundingClientRect();
  const dx = Math.max(a.left - x, 0, x - a.right);
  const dy = Math.max(a.top - y, 0, y - a.bottom);
  return Math.hypot(dx, dy);
}

/**
 * While the dialog floats, the cursor may travel to it without losing it. Anything else, such
 * as drifting off to look at something different, lets go: the cursor has to be getting
 * closer to the dialog for the distance it has covered since it came to rest.
 */
function headingToDialog(x, y) {
  const h = S.hoverFrom;
  if (!h) return false;
  const d = distToDialog(x, y);
  if (d === 0) return true;
  h.min = Math.min(h.min, d);
  if (d > h.min + 16) return false;
  const moved = Math.hypot(x - h.x, y - h.y);
  return moved < 40 || h.start - d >= moved * 0.35;
}

// ------------------------------------------------------------------ pinning

/** Fix the dialog: what it was floating next to becomes a referent (@n) and it stops moving. */
async function pin(box, kind) {
  const generation = S.selectionGeneration;
  const displayId = S.displayId;
  const first = !S.fresh.length && !S.extra.size;
  const handle = await api.pin({ box: { x: box.x, y: box.y, w: box.w, h: box.h }, kind });
  if (!handle) return null;
  if (S.mode !== 'pointing' || generation !== S.selectionGeneration || displayId !== S.displayId) {
    api.unpin(handle);
    return null;
  }
  S.pinnedAt.set(handle, { x: box.x, y: box.y, w: box.w, h: box.h });
  S.fresh.push(handle);
  S.phase = 'fixed';
  S.target = null;
  el.hint.hidden = true;
  el.ask.classList.remove('quiet');
  if (first) {
    S.anchor = box;
    placeAsk(box);
  }
  renderAll();
  return handle;
}

/** A left click captures the tracked region; coalesce clicks while its IPC is pending. */
function pinCurrent() {
  if (S.autoPinning) return S.autoPinning;
  const box = S.phase === 'hover' && S.target ? S.target : S.box;
  if (!box) return null;
  const generation = S.selectionGeneration;
  const pending = pin(box, box.kind).catch(err => {
    if (S.mode === 'pointing' && generation === S.selectionGeneration) toast({ text: err?.message || t('截图失败，请重试。', 'Capture failed. Please try again.'), kind: 'error' });
    return null;
  });
  S.autoPinning = pending;
  void pending.then(() => {
    if (S.autoPinning === pending) S.autoPinning = null;
  });
  return pending;
}

function unpinLastFresh() {
  const handle = S.fresh.pop();
  if (handle) api.unpin(handle);
  if (!S.fresh.length && !S.extra.size) releaseDialog();
  renderAll();
}

function placeAsk(box) {
  if (el.ask.dataset.moved) return;
  el.ask.style.maxHeight = '';
  const hgt = el.ask.offsetHeight || 168;
  const width = el.ask.offsetWidth || ASK_W;
  const anchor = box.kind === 'screen' ? { x: S.cursor.x, y: S.cursor.y, w: 1, h: 1 } : box;
  let pos;
  if (S.inputMode === 'screen') {
    // A richer dialog should not hide the neighbouring item someone wants to pin next.
    // Keep useful space below/above the target by scrolling a small overflow instead of
    // moving the entire dialog over the content immediately to its right.
    const below = S.H - 8 - (anchor.y + anchor.h + 14);
    const above = anchor.y - 14 - 8;
    const useful = (room) => room >= 380 && room >= hgt * 0.7;
    if (useful(below) || useful(above)) {
      const down = useful(below);
      const height = Math.min(hgt, down ? below : above);
      el.ask.style.maxHeight = height + 'px';
      pos = { x: clamp(anchor.x, 8, Math.max(8, S.W - width - 8)), y: down ? anchor.y + anchor.h + 14 : anchor.y - 14 - height };
    }
  }
  pos ??= placeNear(anchor, width, hgt, S.W, S.H, 14);
  el.ask.style.left = pos.x + 'px';
  el.ask.style.top = pos.y + 'px';
}

function mdOpts() {
  return {
    isRef: (x) => Boolean(refOf(x)),
    onCopyCode: (code) => {
      api.copy(code);
      toast({ text: t('已复制代码', 'Code copied') });
    },
  };
}

function renderHistory() {
  if (!S.history.length) {
    el.bhistory.hidden = true;
    el.bhistory.textContent = '';
    return;
  }
  el.bhistory.hidden = false;
  el.bhistory.replaceChildren(
    ...S.history.map((turn, idx) => {
      const body = h('div', { class: 'bturn-body' }, renderMarkdown(turn.streamText || turn.text, mdOpts()));
      return h('details', { class: 'bturn' }, h('summary', {}, t(`第 ${idx + 1} 问：${turn.q}`, `Turn ${idx + 1}: ${turn.q}`)), body);
    }),
  );
}

// ------------------------------------------------------------------ asking

async function submit(text) {
  if (S.activeStudio) {
    const q = (text ?? el.q.value).trim();
    if (!q) return el.q.focus();
    const ok = await studios.handlePrompt(q);
    if (ok && text == null && el.q.value.trim() === q) el.q.value = '';
    return;
  }
  if (S.mode !== 'pointing') return;
  if (S.resolvingFiles) return;
  const rawQ = (text ?? el.q.value).trim();
  if (S.processControlMode && S.layerTarget?.primary) {
    if (!rawQ) return el.q.focus();
    const ok = await planProcessInstruction(rawQ);
    if (ok && text == null && el.q.value.trim() === rawQ) el.q.value = '';
    return;
  }
  if (rawQ) {
    const studioRes = await studios.tryOpenFromPrompt(rawQ);
    if (studioRes === true || studioRes?.handled) {
      if ((studioRes === true || studioRes?.ok) && text == null && el.q.value.trim() === rawQ) {
        el.q.value = '';
      }
      return;
    }
  }
  if (S.inputMode === 'context') {
    if (!contextHasSelection()) return toast({ text: t('请先框住需要处理的文件。', 'Select files to process first.') });
    const instruction = (text ?? el.q.value).trim();
    if (!instruction) return el.q.focus();
    await runContext({ instruction });
    return;
  }
  const generation = S.selectionGeneration;
  if (S.autoPinning) {
    await S.autoPinning;
    if (S.mode !== 'pointing' || generation !== S.selectionGeneration) return;
  }
  const hasLayerFiles = Boolean(S.layerTarget?.files?.length);
  if (!S.fresh.length && !S.extra.size && !S.answer && !hasLayerFiles) {
    return toast({ text: t('请先左键点击截图，或拖拽框选文件和截图区域。', 'Left-click to capture a region, or drag to select files or a window area.') });
  }
  const question = (text ?? el.q.value).trim();
  if (!S.fresh.length && !S.extra.size) {
    if (hasLayerFiles) {
      if (!question) return el.q.focus();
    } else if (S.phase === 'hover' && S.target) {
      if (!(await pin(S.target, S.target.kind))) return;
    } else if (!S.answer) {
      if (!S.box || !(await pin(S.box, S.box.kind))) return;
    } else if (!question) {
      return; // a follow-up needs words
    }
    // Otherwise: a follow-up on what was already asked about, with nothing new pinned.
  }
  const handles = [...S.fresh, ...S.extra];
  if (handles.length) S.asked = handles.map((x) => S.pinnedAt.get(x) ?? refOf(x)?.box).filter(Boolean);
  S.fresh = [];
  S.extra.clear();
  S.phase = 'after';
  S.target = null;
  el.q.value = '';
  clearMarks();
  api.ask({ question, handles });
  renderAll();
}

function onAnswerStart(a) {
  const defaultQ = a.handles.length > 1 ? t('这些分别是什么？', 'What are these?') : t('这是什么？', 'What is this?');
  const qLabel = `${a.handles.join(' ')}  ${a.question || defaultQ}`.trim();
  if (!a.redo && S.lastTurn && S.lastTurn.text) {
    S.history.push(S.lastTurn);
    if (S.history.length > 6) S.history.shift();
    S.lastTurn = null;
  }
  renderHistory();
  S.answer = { id: a.id, q: qLabel, text: '', streamText: '', done: false, firstMs: null, bytes: a.bytes, fraction: a.fraction, marks: 0, where: a.where ?? 'local', cloud: Boolean(a.cloud) };
  el.bwho.textContent = translateBackendText(a.brain);
  el.bscripted.hidden = !a.scripted;
  el.bscripted.textContent = a.badge ? translateBackendText(a.badge) : t('排练脚本', 'Rehearsal');
  el.bq.textContent = qLabel;
  el.btext.textContent = '';
  el.btext.classList.remove('error', 'md');
  el.bstatus.hidden = true;
  el.bfoot.textContent = '';
  el.bstop.hidden = false;
  el.bubble.classList.add('busy');
  el.bubble.hidden = false;
  placeBubble();
  if (needsBubbleOverlapGuard()) avoidBubbleOverlapWithAsk();
  reportIdle();
}

function placeBubble() {
  if (el.bubble.dataset.moved) return;
  const w = el.bubble.offsetWidth || Math.min(ASK_W, S.W - 24);
  // The bubble is empty now and grows as the answer streams in, so decide which way it may
  // grow and how tall it may get; fitBubble() keeps it there.
  el.btext.style.maxHeight = '';
  const chrome = Math.max(el.bubble.offsetHeight, 70) + 40; // header, padding, and the footer still to come
  const cap = (room) => Math.max(72, Math.min(S.H * 0.46, room - chrome)) + 'px';
  let x;
  if (!el.ask.hidden && !el.ask.classList.contains('quiet')) {
    const r = el.ask.getBoundingClientRect();
    const below = S.H - 8 - (r.bottom + 10), above = r.top - 10 - 8;
    x = r.left;
    const sideX = r.right + 14 + w <= S.W - 8 ? r.right + 14 : r.left - 14 - w >= 8 ? r.left - 14 - w : null;
    if (below < 250 && above < 250 && sideX !== null) {
      x = sideX;
      S.bubbleFit = { side: 'below', edge: Math.max(8, Math.min(r.top, S.H - 250)) };
      el.btext.style.maxHeight = cap(S.H - 8 - S.bubbleFit.edge);
    } else if (below >= 250 || below >= above) {
      S.bubbleFit = { side: 'below', edge: r.bottom + 10 };
      el.btext.style.maxHeight = cap(below);
    } else {
      S.bubbleFit = { side: 'above', edge: r.top - 10 }; // anchored by its bottom edge: grows upwards
      el.btext.style.maxHeight = cap(above);
    }
  } else {
    const pos = placeNear(S.anchor ?? { x: S.W / 2 - 1, y: S.H / 3, w: 2, h: 2 }, w, 170, S.W, S.H, 14);
    x = pos.x;
    S.bubbleFit = { side: 'below', edge: pos.y };
    el.btext.style.maxHeight = cap(S.H - 8 - pos.y);
  }
  el.bubble.style.left = clamp(x, 8, Math.max(8, S.W - w - 8)) + 'px';
  fitBubble();
}

let avoidingBubbleOverlap = false;

function needsBubbleOverlapGuard() {
  return Boolean(S.activeStudio || isIdleHighRiskPreview());
}

/** Keep the whole bubble on screen, and clear of the dialog, whatever its height is now. */
function fitBubble() {
  if (!el.bubble || el.bubble.hidden) return;
  if (!el.bubble.dataset.moved) {
    const fit = S.bubbleFit;
    if (fit) {
      const hgt = el.bubble.offsetHeight;
      const top = fit.side === 'above' ? fit.edge - hgt : Math.min(fit.edge, S.H - 8 - hgt);
      el.bubble.style.top = Math.max(8, top) + 'px';
    }
  }
  if (!avoidingBubbleOverlap && needsBubbleOverlapGuard()) {
    avoidBubbleOverlapWithAsk();
  }
}

function rectsOverlap(a, b) {
  return a.width > 0 && a.height > 0 && b.width > 0 && b.height > 0
    && a.left < b.right && a.right > b.left
    && a.top < b.bottom && a.bottom > b.top;
}

/** Ensure #bubble (z-index: 25) never physically covers active Studio or idle high-risk controls inside #ask (z-index: 20). */
function avoidBubbleOverlapWithAsk() {
  if (avoidingBubbleOverlap || !el.bubble || el.bubble.hidden || !el.ask || el.ask.hidden) return;
  const askRect0 = el.ask.getBoundingClientRect();
  const bubRect0 = el.bubble.getBoundingClientRect();
  if (!rectsOverlap(askRect0, bubRect0)) return;
  avoidingBubbleOverlap = true;
  try {
    if (!el.bubble.dataset.moved) placeBubble();
    const askRect = el.ask.getBoundingClientRect();
    const bubRect = el.bubble.getBoundingClientRect();
    if (rectsOverlap(askRect, bubRect)) {
      el.bubble.hidden = true;
    }
  } finally {
    avoidingBubbleOverlap = false;
  }
}

function appendAnswerText(text) {
  // Handles such as @2 are tinted so the answer visibly refers to what was pinned.
  for (const part of text.split(/(@\d{1,3})/)) {
    if (!part) continue;
    if (/^@\d{1,3}$/.test(part) && refOf(part)) el.btext.append(h('span', { class: 'ref' }, part));
    else el.btext.append(part);
  }
  el.btext.scrollTop = el.btext.scrollHeight;
  fitBubble();
}

function renderFinishedAnswer() {
  if (!S.answer) return;
  el.btext.classList.add('md');
  el.btext.replaceChildren(renderMarkdown(S.answer.streamText || S.answer.text, mdOpts()));
}

function onAnswerDone(d) {
  if (!S.answer || S.answer.id !== d.id) return;
  S.answer.done = true;
  el.bubble.classList.remove('busy');
  el.bstop.hidden = true;
  el.bstatus.hidden = true;
  if (S.answer.text) {
    renderFinishedAnswer();
    S.lastTurn = { q: S.answer.q, streamText: S.answer.streamText, text: S.answer.text };
  }
  const parts = [];
  if (d.copied) parts.push(h('span', { class: 'copied' }, t('✓ 已自动复制结果（按 Ctrl+V 粘贴）', '✓ Result copied (Ctrl+V to paste)')));
  if (d.firstMs != null) parts.push(h('span', {}, t('首字 ', 'TTFT '), h('b', {}, (d.firstMs / 1000).toFixed(1) + t(' 秒', 's'))));
  if (d.totalMs != null) {
    const locNote = d.locateMs > 300
      ? t(`（其中定位 ${(d.locateMs / 1000).toFixed(1)} 秒）`, ` (grounding ${(d.locateMs / 1000).toFixed(1)}s)`)
      : '';
    parts.push(h('span', {}, t('共 ', 'Total '), h('b', {}, (d.totalMs / 1000).toFixed(1) + t(' 秒', 's')), locNote));
  }
  const out = S.answer.where !== 'local'; // the question left this computer
  // What actually went with the question, which can be more than was announced when it was
  // asked (a conversation too long for the model is asked again with its screenshots).
  const bytes = d.sentBytes ?? S.answer.bytes;
  const fraction = d.sentFraction ?? S.answer.fraction;
  if (bytes) {
    const pct = Math.max(1, Math.round(fraction * 100));
    parts.push(h('span', {}, out ? t('发送了 ', 'Sent ') : t('读入 ', 'Read '), h('b', {}, kb(bytes)), fraction ? t(`（屏幕的 ${pct}%）`, ` (${pct}% of screen)`) : ''));
  }
  parts.push(h('span', { class: out ? 'out' : '' }, S.config.badge === '回放'
    ? t('回放：真实模型在另一台机器上的回答与耗时', 'Replay: recorded response from a real model')
    : out ? t(`已发送到 ${S.answer.where}`, `Sent to ${S.answer.where}`) : t('全程在本机', '100% Local')));
  if (d.note) parts.push(h('span', {}, translateBackendText(d.note)));
  // The local model's answer not good enough: the same question, to the network model. Only
  // offered when that is set up and switched on; the button says where the question would go.
  if (!S.answer.cloud && S.config.cloud && !S.config.scripted) {
    const cloudName = translateBackendText(S.config.cloud.name);
    parts.push(h('button', {
      class: 'link',
      dataset: { reask: 'cloud' },
      title: t(`把这个问题和它的截图发送到 ${S.config.cloud.host}`, `Send this question and crop to ${S.config.cloud.host}`),
    }, t(`${S.config.cloud.name} 重答`, `Retry with ${cloudName}`)));
  }
  el.bfoot.replaceChildren(...parts);
  fitBubble();
  reportIdle();
}

function onAnswerError(e) {
  if (!S.answer || S.answer.id !== e.id) return;
  S.answer.done = true;
  el.bubble.classList.remove('busy');
  el.bstop.hidden = true;
  el.bstatus.hidden = true;
  if (e.kind === 'aborted') {
    el.bfoot.textContent = t('已停止', 'Stopped');
    return;
  }
  if (!S.answer.text) el.btext.textContent = '';
  el.btext.classList.remove('md');
  el.btext.classList.toggle('error', !S.answer.text);
  const errMsg = translateBackendText(e.message);
  el.btext.append(S.answer.text ? '\n\n' + errMsg : errMsg);
  if (e.kind === 'nomodel' || e.kind === 'local') {
    el.btext.append(' ', h('button', { class: 'link', onclick: () => api.openSettings('local') }, t('打开设置', 'Open Settings')));
    if (S.config.cloud) {
      const cloudName = translateBackendText(S.config.cloud.name);
      el.btext.append(' ', h('button', {
        class: 'link',
        dataset: { reask: 'cloud' },
        title: t(`把这个问题和它的截图发送到 ${S.config.cloud.host}`, `Send this question and crop to ${S.config.cloud.host}`),
      }, t(`改用${S.config.cloud.name}`, `Switch to ${cloudName}`)));
    }
  } else if (e.kind === 'cloud' || e.kind === 'refusal') {
    el.btext.append(
      ' ',
      h('button', { class: 'link', onclick: () => api.openSettings('cloud') }, t('打开设置', 'Open Settings')),
      ' ',
      h('button', { class: 'link', dataset: { reask: 'local' } }, t('改用本机模型', 'Use Local Model')),
    );
  }
  fitBubble();
  reportIdle();
}

// ------------------------------------------------------------------ the AI points back

function clearMarks() {
  S.markGeneration++;
  S.markQueue = Promise.resolve();
  clearTimeout(S.timers.marks);
  for (const m of S.marks) m.el.remove();
  S.marks = [];
  S.answerMarks.clear();
  S.aiAt = null;
  el.ai.classList.remove('on');
  el.snapshot.hidden = true;
  el.smarks.textContent = '';
}

function fadeMarks() {
  const generation = S.markGeneration;
  for (const m of S.marks) m.el.classList.add('fade');
  el.ai.classList.remove('on');
  setTimeout(() => {
    if (S.mode === 'idle' && generation === S.markGeneration) {
      clearMarks();
      reportIdle();
    }
  }, 900);
}

function onMark(m) {
  if (m && Number.isFinite(Number(m.n))) S.answerMarks.set(Number(m.n), m);
  if (S.answer && m.answerId === S.answer.id) {
    S.answer.streamText += badgeToken(m.n);
    S.answer.marks++;
    if (S.answer.done) {
      renderFinishedAnswer();
      if (S.lastTurn) S.lastTurn.streamText = S.answer.streamText;
    } else {
      el.btext.append(h('span', { class: 'badge' }, String(m.n)));
    }
    fitBubble();
  }
  if (S.mode === 'idle') {
    clearTimeout(S.timers.marks);
    S.timers.marks = setTimeout(() => fadeMarks(), 14000);
  }
  // Marks arrive faster than the cursor can fly: play them one after another.
  const generation = S.markGeneration;
  S.markQueue = S.markQueue.then(() => {
    if (generation !== S.markGeneration) return;
    return m.where === 'snapshot' ? showOnSnapshot(m, generation) : flyTo(m, generation);
  }).catch(() => {});
}

async function flyTo(m, generation) {
  const node = h('div', { class: 'mark' + (m.x > S.W - 240 ? ' left' : '') + (m.y < 60 ? ' low' : '') });
  node.style.transform = `translate(${m.x}px, ${m.y}px)`;
  if (m.box) {
    const area = h('div', { class: 'area' });
    Object.assign(area.style, { left: m.box.x - m.x - 4 + 'px', top: m.box.y - m.y - 4 + 'px', width: m.box.w + 8 + 'px', height: m.box.h + 8 + 'px' });
    node.append(area);
  } else {
    node.append(h('div', { class: 'ring' }));
  }
  node.append(h('div', { class: 'lab' }, h('span', { class: 'n' }, String(m.n)), m.label || m.handle));
  el.marks.append(node);
  S.marks.push({ el: node, mark: m });
  reportIdle();

  // The AI's cursor starts from the answer bubble (or from where it last was) and flies over.
  if (!S.aiAt) {
    const r = el.bubble.hidden ? { left: S.W / 2, top: S.H / 2, width: 0, height: 0 } : el.bubble.getBoundingClientRect();
    S.aiAt = { x: r.left + r.width / 2, y: r.top + 14 };
    el.ai.style.transition = 'none';
    el.ai.style.transform = `translate(${S.aiAt.x}px, ${S.aiAt.y}px)`;
    el.ai.classList.add('on');
    await nextFrame();
    await nextFrame();
    if (generation !== S.markGeneration) return;
    el.ai.style.transition = '';
  }
  el.ai.style.transform = `translate(${m.x}px, ${m.y}px)`;
  S.aiAt = { x: m.x, y: m.y };
  await new Promise((r) => setTimeout(r, 720));
  if (generation !== S.markGeneration) return;
  node.classList.add('on');
  await new Promise((r) => setTimeout(r, 380));
}

async function showOnSnapshot(m, generation) {
  const url = await api.referentImage(m.handle);
  if (!url || generation !== S.markGeneration) return;
  if (el.snapshot.dataset.handle !== m.handle || el.snapshot.hidden) {
    el.smarks.textContent = '';
    el.simg.src = url;
    el.snapshot.dataset.handle = m.handle;
  }
  el.stitle.textContent = t(`${m.handle} 已悬空 · ${m.who} 指在快照上`, `${m.handle} changed · ${m.who} pointed on snapshot`);
  const px = (v, total) => (v / total) * 100 + '%';
  if (m.kind === 'box') {
    const ar = h('div', { class: 'ar' });
    Object.assign(ar.style, { left: px(m.image.x, m.image.iw), top: px(m.image.y, m.image.ih), width: px(m.image.w, m.image.iw), height: px(m.image.h, m.image.ih) });
    el.smarks.append(ar);
  }
  const cx = m.kind === 'box' ? m.image.x + m.image.w / 2 : m.image.x;
  const cy = m.kind === 'box' ? m.image.y + m.image.h / 2 : m.image.y;
  const pt = h('div', { class: 'pt' }, m.kind === 'box' ? null : h('div', { class: 'ring' }), h('span', { class: 'n' }, String(m.n)));
  Object.assign(pt.style, { left: px(cx, m.image.iw), top: px(cy, m.image.ih) });
  el.smarks.append(pt);
  el.snapshot.hidden = false;
  if (!el.snapshot.dataset.moved) {
    const r = el.bubble.hidden ? null : el.bubble.getBoundingClientRect();
    const pos = r
      ? placeNear({ x: r.left, y: r.top, w: r.width, h: r.height }, 440, 300, S.W, S.H, 12)
      : { x: S.W - 460, y: 70 };
    el.snapshot.style.left = clamp(pos.x, 8, S.W - 448) + 'px';
    el.snapshot.style.top = clamp(pos.y, 8, S.H - 200) + 'px';
  }
  reportIdle();
}

// ------------------------------------------------------------------ rendering

function renderAll() {
  renderDock();
  renderPins();
  renderSendList();
  renderHud();
  renderHint();
  renderContext();
  reportIdle();
}

function renderDock() {
  el.dock.hidden = S.refs.length === 0;
  const pointing = S.mode === 'pointing';
  el.chips.replaceChildren(
    ...S.refs.map((r) => {
      const selected = S.fresh.includes(r.handle) || S.extra.has(r.handle);
      return h(
        'div',
        { class: 'chip' + (r.state === 'dangling' ? ' dangling' : '') + (selected && pointing ? ' sel' : ''), dataset: { handle: r.handle }, title: chipTitle(r) },
        h('img', { src: r.thumb, alt: '' }),
        h('b', {}, r.handle),
        r.label ? h('span', { class: 'l' }, r.label) : null,
        h('i', { class: 'st' }),
        r.readers.length ? h('span', { class: 'use' }, t(`已读 ${r.readers.length}`, `Read ${r.readers.length}`)) : null,
        h('button', { class: 'ghost', title: t('释放这个引用', 'Release this referent'), dataset: { release: r.handle } }, '✕'),
      );
    }),
  );
}

function chipTitle(r) {
  const lines = [`${r.handle} · ${r.imageSize.w}×${r.imageSize.h} · ${kb(r.bytes)}`];
  lines.push(r.state === 'dangling'
    ? t('悬空：屏幕上这里已经变了', 'Dangling: this screen region has changed')
    : t('有效：屏幕上还是这个内容', 'Live: matches current screen'));
  if (r.readers.length) lines.push(t('读过它的：' + r.readers.join('、'), 'Read by: ' + r.readers.join(', ')));
  return lines.join('\n');
}

function renderPins() {
  if (S.mode !== 'pointing') {
    el.pins.textContent = '';
    return;
  }
  el.pins.replaceChildren(
    ...S.refs
      .filter((r) => r.displayId === S.displayId && r.kind !== 'screen')
      .map((r) => {
        const active = S.fresh.includes(r.handle) || S.extra.has(r.handle);
        const node = h('div', { class: 'pin' + (active ? '' : ' old') + (r.state === 'dangling' ? ' dangling' : '') }, h('b', {}, r.handle));
        Object.assign(node.style, { left: r.box.x - 2 + 'px', top: r.box.y - 2 + 'px', width: r.box.w + 4 + 'px', height: r.box.h + 4 + 'px' });
        return node;
      }),
  );
}

function renderSendList() {
  const handles = [...S.fresh, ...S.extra].filter(refOf);
  // "Read" on this computer; "sent" when the next question goes to the network model.
  const nodes = [h('span', { class: 'lead' }, S.config.where && S.config.where !== 'local' ? t('将发送', 'Will send') : t('将读入', 'Will read'))];
  if (!handles.length) {
    nodes.push(h('span', { class: 'send ghostchip' }, S.phase === 'after' ? t('接着上面的话题', 'Continue current thread') : t('你正指着的这一块 · 左键截图', 'Pointed region · Left-click to capture')));
    // A follow-up names nothing, but it may still take screenshots along: the ones the topic is
    // about, when the model that answers next has not been shown them. They are listed.
    if (S.phase === 'after') {
      for (const c of S.config.carry ?? []) {
        const r = refOf(c.handle);
        const carryTitle = S.config.where && S.config.where !== 'local'
          ? t('这个话题的截图，会随这次提问一起发送', 'Carried screenshot will be sent with this follow-up')
          : t('这个话题的截图，会随这次提问一起读入', 'Carried screenshot will be read locally with this follow-up');
        nodes.push(h('span', { class: 'send carried', title: carryTitle }, r ? h('img', { src: r.thumb, alt: '' }) : null, h('b', {}, c.handle)));
      }
    }
  }
  for (const handle of handles) {
    const r = refOf(handle);
    nodes.push(
      h(
        'span',
        { class: 'send' + (r.state === 'dangling' ? ' dangling' : '') },
        h('img', { src: r.thumb, alt: '' }),
        h('b', {}, handle),
        h('button', { class: 'ghost', title: t('不带它', 'Remove'), dataset: { drop: handle } }, '✕'),
      ),
    );
  }
  el.sendlist.replaceChildren(...nodes);
  el.sendlist.hidden = S.inputMode === 'context' || (!handles.length && S.phase !== 'after');
  const followUp = !handles.length && S.phase === 'after';
  const selected = handles.length || followUp;
  const tools = selected
    ? [h('button', { type: 'button', dataset: { qact: 'copy' } }, t('复制截图', 'Copy Crop')), h('button', { type: 'button', dataset: { qact: 'save' } }, t('保存截图', 'Save PNG'))]
    : [];
  if (selected && S.config.local?.tier === 'large') tools.push(h('button', { type: 'button', dataset: { qact: 'ocr' } }, t('提取文字', 'Extract Text')));
  el.presets.replaceChildren(...(tools.length ? [h('div', { class: 'quick-group' }, ...tools)] : []));
  el.presets.hidden = S.inputMode === 'context' || !tools.length;
  document.querySelector('.section-label').hidden = S.inputMode !== 'context' && !tools.length;
  if (S.activeStudio) studios.syncVisibility();
  else if (isIdleHighRiskPreview()) hideIdlePreviewSiblings();
}

function contextHasSelection() {
  return Boolean(S.context?.files?.length || S.context?.selectedText?.trim());
}

function setInputMode(mode) {
  S.inputMode = mode === 'context' ? 'context' : 'screen';
  if (S.inputMode === 'context') S.processControlMode = false;
  if (S.inputMode === 'screen' && !S.fresh.length && !S.extra.size && !S.answer && S.box) {
    S.phase = 'hover';
    S.target = S.box;
  }
  renderContext();
  renderHud();
  showDialog(S.anchor ?? S.target ?? S.box ?? { x: S.cursor.x, y: S.cursor.y, w: 1, h: 1 });
  const d = distToDialog(S.cursor.x, S.cursor.y);
  S.hoverFrom = { x: S.cursor.x, y: S.cursor.y, start: d, min: d };
  el.q.focus();
}

function renderContext() {
  const active = S.inputMode === 'context';
  const c = S.context;
  const hasSelection = Boolean(c?.files?.length || c?.selectedText?.trim());
  const basic = S.config.local?.tier !== 'large';
  $('compactmode').textContent = t(
    `${basic ? '基础办公' : '文档助手'} · ${S.config?.local?.selectionMode === 'manual' ? '使用指定模型' : '自动匹配本机资源'}`,
    `${basic ? 'Office Core' : 'Doc Workbench'} · ${S.config?.local?.selectionMode === 'manual' ? 'Pinned Local Model' : 'Auto Hardware Match'}`,
  );
  $('selectionhint').hidden = !S.resolvingFiles && !S.selectionMessage && ((active && hasSelection) || Boolean(S.layerTarget?.primary));
  $('selectionhint').textContent = S.resolvingFiles
    ? t('正在查找框内的真实文件…', 'Resolving files inside selection…')
    : S.selectionMessage || t('拖动框住桌面或文件夹里的文件图标', 'Drag over desktop or folder file icons to select');
  el.screenmode.setAttribute('aria-selected', String(!active));
  el.contextmode.setAttribute('aria-selected', String(active));
  el.contextcard.hidden = !active;
  el.contextactions.hidden = !active;
  el.sendlist.hidden = active || (!S.fresh.length && !S.extra.size && S.phase !== 'after');
  el.presets.hidden = active || !el.presets.childElementCount;
  el.asktools.hidden = active;
  el.asktools.querySelector('[data-qact="ocr"]').hidden = basic;
  const hasLayerProcess = Boolean(S.layerTarget?.primary);
  el.qsend.disabled = S.resolvingFiles || S.cuPlanning || (active ? S.contextBusy || !hasSelection : !S.fresh.length && !S.extra.size && !S.answer && !S.layerTarget?.files?.length && !hasLayerProcess);
  document.querySelector('.section-label').hidden = active ? !hasSelection : el.presets.hidden;
  $('quicklabel').textContent = active ? t('处理这些文件', 'File Actions') : t('截图工具', 'Capture Tools');
  $('quicknote').textContent = '';
  const targetApp = S.layerTarget?.primary?.app || t('目标程序', 'target app');
  const layerAllowsDirectCu = hasLayerProcess && (
    !S.layerTarget?.files?.length
    || (!isFolderLayer(S.layerTarget) && S.layerTarget?.fileSource !== 'folder')
  );
  el.q.placeholder = active
    ? c?.files?.length ? t('例如：合并成 PDF', 'e.g. Merge into PDF') : t('例如：整理这段文字', 'e.g. Summarize this text')
    : S.processControlMode && hasLayerProcess
      ? t(`已锁定 ${targetApp}：输入自然语言指令直接操控（如：回复“好的”并点击发送）`, `Locked ${targetApp}: type a natural-language action (e.g. Type "OK" and click Send)`)
      : layerAllowsDirectCu
        ? t(`向 ${targetApp} 提问，或直接输入 AI 执行指令（如：把版本改成 1.0.0 并保存）`, `Ask about ${targetApp}, or type an AI action (e.g. Change version to 1.0.0 and save)`)
        : S.fresh.length || S.extra.size || S.answer ? t('输入与截图有关的问题', 'Ask about the capture') : t('先框住文件，再输入操作', 'Select files or type an action');
  if (S.activeStudio) { studios.syncVisibility(); return; }
  if (isIdleHighRiskPreview()) { hideIdlePreviewSiblings(); return; }
  if (!active) return;

  const files = c?.files ?? [];
  const text = c?.selectedText ?? '';
  const fileNodes = files.slice(0, 3).map((f) => h('div', { class: 'context-file', title: f.path ?? f.name },
    h('span', { class: 'file-type' }, (f.kind || f.name?.split('.').pop() || t('文件', 'FILE')).slice(0, 5).toUpperCase()),
    h('span', {}, f.name || f.path?.split(/[/\\]/).pop() || t('已选文件', 'Selected file'))));
  el.contextcard.replaceChildren(...[
    h('div', { class: 'context-source' }, h('span', { class: 'context-dot' }), h('b', {}, files.length ? t(`已找到 ${files.length} 个文件`, `${files.length} file${files.length > 1 ? 's' : ''} matched`) : t('已选文字', 'Selected text')), h('span', { class: 'grow' })),
    ...fileNodes,
    files.length > 3 ? h('div', { class: 'context-more' }, t(`另有 ${files.length - 3} 个文件`, `+${files.length - 3} more files`)) : null,
    text ? h('blockquote', { class: 'context-selection' }, text.length > 220 ? text.slice(0, 220) + '…' : text) : null,
    !files.length && !text ? h('div', { class: 'context-empty' }, t('拖动框住文件图标，显示对应操作。', 'Drag over file icons to show available actions.')) : null,
    ...(c?.warnings ?? []).slice(0, 1).map((warning) => h('div', { class: 'context-warning' }, translateBackendText(warning))),
  ].filter((node) => node != null));

  const actions = (c?.availableActions ?? []).filter((action) => action.category !== 'controls' && !action.id.startsWith('file.'));
  const button = (action) => h('button', {
    type: 'button', class: 'context-action', disabled: S.contextBusy, title: translateBackendText(action.hint || action.label),
    dataset: { contextAction: action.id },
    onclick: () => {
      if (action.id === 'files.organize') {
        void api.organize?.plan?.(files.map((f) => f.path))?.then((res) => {
          if (!res?.ok) toast({ text: res?.error || t('生成整理预览失败', 'Failed to generate organize preview'), kind: 'error' });
        });
        return;
      }
      if (action.param) {
        S.contextParam = action;
        renderContext();
        requestAnimationFrame(() => el.contextactions.querySelector('.context-param input, .context-param select')?.focus());
      } else void runContext({ actionId: action.id });
    },
  }, h('span', {}, translateBackendText(action.label)), h('span', { class: 'action-arrow', 'aria-hidden': 'true' }, '↗'));
  const nodes = [];
  if (actions.length) {
    const groups = [
      { label: t('文件与内容', 'Files & Content'), actions: actions.filter((a) => a.category !== 'controls') },
    ].filter((group) => group.actions.length);
    for (const group of groups) {
      nodes.push(h('div', { class: 'context-action-section' },
        groups.length > 1 ? h('div', { class: 'quick-group-label' }, group.label) : null,
        h('div', { class: 'context-action-grid' }, ...group.actions.slice(0, 4).map(button)),
        group.actions.length > 4 ? h('details', { class: 'more-prompts' }, h('summary', {}, t(`查看全部${group.label}（${group.actions.length}）`, `View all (${group.actions.length})`)), h('div', { class: 'context-action-grid' }, ...group.actions.slice(4).map(button))) : null,
      ));
    }
  } else if (text && !basic) {
    const textPrompts = isEn()
      ? ['Summarize selection', 'Translate to English', 'Extract action items', 'Polish tone']
      : ['总结选中的文字', '翻译成中文', '提炼待办事项', '润色表达'];
    nodes.push(h('div', { class: 'context-action-grid' }, ...textPrompts.map((instruction) => h('button', { type: 'button', class: 'context-action', disabled: S.contextBusy, onclick: () => runContext({ instruction }) }, instruction))));
  }
  if (S.contextParam) {
    const action = S.contextParam, p = action.param;
    const defaultVal = action.id === 'files.pptx' ? (S.config?.actions?.template || p.defaultValue) : p.defaultValue;
    const input = p.kind === 'select'
      ? h('select', {}, ...(p.options ?? []).map((o) => h('option', { value: o.value, selected: o.value === defaultVal }, action.id === 'files.pptx' ? translateThemeLabel(o.value, o.label) : translateBackendText(o.label))))
      : h('input', { type: 'text', value: defaultVal ?? '', placeholder: translateBackendText(p.placeholder ?? t('输入操作参数', 'Enter parameter')) });
    nodes.push(h('div', { class: 'context-param' }, h('label', {}, translateBackendText(action.label)), input,
      h('button', { type: 'button', class: 'primary-button', disabled: S.contextBusy, onclick: () => runContext({ actionId: action.id, param: input.value.trim() }) }, translateBackendText(p.submitLabel || t('执行', 'Run'))),
      h('button', { type: 'button', class: 'ghost', onclick: () => { S.contextParam = null; renderContext(); } }, t('取消', 'Cancel'))));
  }
  const result = S.contextResult;
  if (S.contextBusy) {
    nodes.push(h('div', { class: 'context-status busy', role: 'status' }, h('span', { class: 'spin' }), h('span', { class: 'grow' }, translateBackendText(result?.text || t('正在处理…', 'Processing…'))), h('button', { type: 'button', class: 'ghost', disabled: S.contextStopping, onclick: cancelContext }, S.contextStopping ? t('停止中', 'Stopping') : t('停止', 'Stop'))));
  } else if (result) {
    const plan = result.plan;
    nodes.push(h('div', { class: 'context-status ' + result.kind, role: 'status' },
      h('b', {}, plan ? t('操作预览', 'Action Preview') : result.kind === 'error' ? t('需要调整一下', 'Needs Adjustment') : t('处理结果', 'Result')),
      h('div', { class: 'context-result-text' }, translateBackendText(plan?.summary || result.text)),
      plan ? h('ol', {}, ...(plan.steps ?? []).map((step) => h('li', {}, translateBackendText(step.label || step.description || step.actionId), step.param != null ? h('div', { class: 'plan-param' }, String(step.param)) : null))) : null,
      plan ? h('div', { class: 'context-plan-buttons' },
        h('button', { class: 'primary-button', type: 'button', dataset: { executePlan: plan.id }, onclick: () => runContext(null, plan.id) }, t('确认执行', 'Confirm & Run')),
        h('button', { class: 'ghost', type: 'button', onclick: cancelContext }, t('取消', 'Cancel'))) : null,
    ));
  }
  el.contextactions.replaceChildren(...nodes);
  if (S.mode === 'pointing' && !el.ask.classList.contains('quiet')) placeAsk(S.anchor ?? S.target ?? S.box ?? { x: S.cursor.x, y: S.cursor.y, w: 1, h: 1 });
  reportIdle();
}

function cancelContext() {
  api.contextCancel();
  if (S.contextBusy) {
    S.contextStopping = true;
    S.contextResult = { text: t('正在停止…', 'Stopping…') };
  } else {
    S.contextResult = null;
  }
  renderContext();
}

async function runContext(request, planId) {
  if (S.contextBusy) return;
  const generation = ++S.contextRequest;
  S.contextBusy = true;
  S.contextStopping = false;
  S.contextResult = {
    text: planId
      ? t('正在执行已确认的操作…', 'Running confirmed action…')
      : request?.actionId ? t('正在执行操作…', 'Running action…') : t('正在理解你的需求…', 'Analyzing request…'),
  };
  renderContext();
  try {
    const result = planId ? await api.contextExecute(planId) : await api.contextRun(request);
    if (generation !== S.contextRequest) return;
    S.contextResult = result?.ok
      ? { kind: 'success', text: result.message || (result.plan ? '' : t('操作已完成。', 'Done.')), plan: result.plan }
      : { kind: 'error', text: result?.error || result?.message || t('暂时未能完成，请换一种方式描述需求。', 'Could not complete request. Try rephrasing.') };
    if (result?.ok) {
      el.q.value = '';
      S.contextParam = null;
      if (result.organizePlan) studios.onOrganizePlan(result.organizePlan);
    }
  } catch (error) {
    if (generation !== S.contextRequest) return;
    S.contextResult = { kind: 'error', text: error.message || t('操作失败，请重试。', 'Action failed. Please try again.') };
  } finally {
    if (generation === S.contextRequest) {
      S.contextBusy = false;
      S.contextStopping = false;
      renderContext();
    }
  }
}

function renderHud() {
  const handles = [...S.fresh, ...S.extra].filter(refOf);
  const c = S.config;
  if (S.inputMode === 'context') {
    const where = c.where || S.context?.where || 'local';
    const out = where !== 'local';
    const nodes = [
      h('span', {}, h('b', {}, translateBackendText(c.brain || S.context?.model || t('本地模型', 'Local Model')))),
      h('span', { class: out ? 'lock out' : 'lock' }, out ? t(`模型任务发送到 ${where}`, `Model routed to ${where}`) : t('文件操作在本机完成', 'File operations run locally')),
    ];
    if (c.cloud) {
      const cloudName = translateBackendText(c.cloud.name);
      nodes.push(h('button', { class: 'switch', dataset: { via: c.cloud.on ? 'local' : 'cloud' } }, c.cloud.on ? t('换回本机模型', 'Switch to Local') : t(`换${c.cloud.name}`, `Use ${cloudName}`)));
    }
    el.hud.replaceChildren(...nodes);
    return;
  }
  // Nothing pinned after an answer: what goes along is what the follow-up carries, if anything.
  const carry = !handles.length && S.phase === 'after' ? (c.carry ?? []) : [];
  const bytes = handles.reduce((n, x) => n + refOf(x).bytes, 0) + carry.reduce((n, x) => n + x.bytes, 0);
  const area = handles.reduce((n, x) => n + (refOf(x).box.w * refOf(x).box.h) / (S.W * S.H), 0) + carry.reduce((n, x) => n + x.fraction, 0);
  const nodes = [h('span', {}, h('b', {}, translateBackendText(c.brain ?? t('本地模型', 'Local Model'))), c.scripted && c.badge !== '回放' ? t('（排练脚本）', ' (Rehearsal)') : '')];
  const out = c.where && c.where !== 'local'; // the next question goes to the network
  if (bytes) {
    const pct = Math.max(1, Math.round(area * 100));
    nodes.push(h('span', {}, out ? t('只发送 ', 'Sends ') : t('只读入 ', 'Reads '), h('b', {}, kb(bytes)), area ? t(`，屏幕的 ${pct}%`, `, ${pct}% of screen`) : ''));
  }
  nodes.push(h('span', { class: out ? 'lock out' : 'lock' }, c.badge === '回放'
    ? t('回放真实模型的记录', 'Replay of real model run')
    : c.scripted ? t('不调用任何模型', 'No model called') : out ? t(`发送到 ${c.where}`, `Sent to ${c.where}`) : t('不出本机', '100% Local')));
  if (c.brainAvailable === false) nodes.push(h('span', {}, t('模型未安装', 'Model not installed')));
  // With the network model switched on in the settings: one click changes who answers this topic.
  if (c.cloud) {
    const cloudName = translateBackendText(c.cloud.name);
    nodes.push(h('button', { class: 'switch', dataset: { via: c.cloud.on ? 'local' : 'cloud' } }, c.cloud.on ? t('换回本机模型', 'Switch to Local') : t(`换${c.cloud.name}`, `Use ${cloudName}`)));
  }
  el.hud.replaceChildren(...nodes);
}

function renderHint() {
  if (el.hint.hidden) return;
  const sep = () => h('i', {}, '·');
  if (isEn()) {
    el.hint.replaceChildren(
      'Left-click ', h('b', {}, 'Capture'), sep(), 'Right-click / Esc ', h('b', {}, 'Exit'), sep(),
      'Wheel / [ ] ', h('b', {}, 'Scope'), sep(), 'Ctrl+C ', h('b', {}, 'Copy'), sep(),
      'Drag ', h('b', {}, 'Select Files'),
    );
    return;
  }
  el.hint.replaceChildren(
    '左键 ', h('b', {}, '截图'), sep(), '右键或 Esc ', h('b', {}, '取消截图'), sep(),
    '滚轮或 [ ] ', h('b', {}, '换范围'), sep(), 'Ctrl+C ', h('b', {}, '复制截图'), sep(),
    '左键拖拽 ', h('b', {}, '框选'),
  );
}

function toast({ text, kind }) {
  const node = h('div', { class: 'toast ' + (kind ?? 'info') }, translateBackendText(text));
  el.toasts.append(node);
  reportIdle();
  setTimeout(() => node.classList.add('out'), 3200);
  setTimeout(() => {
    node.remove();
    reportIdle();
  }, 3800);
}

// Tell the main process whether the idle overlay has anything to show, and where its
// clickable panels are, so the window can stay hidden or click-through everywhere else.
let idleQueued = false;
function reportIdle() {
  if (idleQueued) return;
  idleQueued = true;
  requestAnimationFrame(() => {
    idleQueued = false;
    const panels = [el.dock, el.bubble, el.snapshot, el.act, el.actpill, el.archivebar, ...(S.mode === 'idle' ? [el.ask] : [])].filter((p) => p && !p.hidden);
    api.idleContent(panels.length > 0 || S.marks.length > 0 || el.toasts.childElementCount > 0);
    api.rects(panels.map((p) => {
      const r = p.getBoundingClientRect();
      return { x: r.left, y: r.top, w: r.width, h: r.height };
    }));
  });
}

// Native history disclosure changes the bubble without going through a render function.
// Keep both its screen position and the main process's click-through regions in sync.
let panelLayoutQueued = false;
let panelAskResized = false;
const panelObserver = new ResizeObserver((entries) => {
  if (entries.some((entry) => entry.target === el.ask)) panelAskResized = true;
  if (panelLayoutQueued) return;
  panelLayoutQueued = true;
  requestAnimationFrame(() => {
    panelLayoutQueued = false;
    const askResized = panelAskResized;
    panelAskResized = false;
    if (needsBubbleOverlapGuard()) {
      if (askResized) studios.reclampAsk();
      if (!el.bubble.hidden) avoidBubbleOverlapWithAsk();
    }
    fitBubble();
    reportIdle();
  });
});
for (const panel of [el.ask, el.bubble, el.snapshot, el.act, el.dock, el.archivebar].filter(Boolean)) panelObserver.observe(panel);

function makeDraggable(panel, grip) {
  let drag = null;
  grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest?.('button,input,textarea,select,a,summary')) return;
    const r = panel.getBoundingClientRect();
    drag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, left: r.left, top: r.top, w: r.width, h: r.height, moved: false };
    grip.setPointerCapture?.(e.pointerId);
    e.preventDefault();
  });
  grip.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
    if (!drag.moved && Math.hypot(dx, dy) <= 4) return;
    drag.moved = true;
    panel.dataset.moved = '1';
    const W = S.W || window.innerWidth, H = S.H || window.innerHeight;
    panel.style.left = clamp(drag.left + dx, 4, Math.max(4, W - drag.w - 4)) + 'px';
    panel.style.top = clamp(drag.top + dy, 4, Math.max(4, H - drag.h - 4)) + 'px';
  });
  const finish = (e) => {
    if (!drag || (e && e.pointerId !== drag.id)) return;
    const wasMoved = drag.moved;
    drag = null;
    if (wasMoved) reportIdle();
  };
  grip.addEventListener('pointerup', finish);
  grip.addEventListener('pointercancel', finish);
}
makeDraggable(el.ask, el.sendlist);
makeDraggable(el.ask, el.askhead);
makeDraggable(el.bubble, el.bubble.querySelector('header'));
makeDraggable(el.snapshot, el.snapshot.querySelector('header'));
makeDraggable(el.act, el.act.querySelector('header'));

function currentTargetPayload() {
  const box = S.phase === 'track' ? S.box : (S.phase === 'hover' && S.target) ? S.target : (S.anchor ?? S.box);
  return box ? { box: { x: box.x, y: box.y, w: box.w, h: box.h } } : {};
}

function pinnedUnder(x, y, curBox) {
  const candidates = S.refs.filter((r) => r.displayId === S.displayId && r.kind !== 'screen');
  if (curBox) {
    const exact = candidates.find((r) => iou(curBox, r.box) > 0.72);
    if (exact) return exact;
    const inside = candidates.find((r) => contains(r.box, x, y) && iou(curBox, r.box) > 0.45);
    if (inside) return inside;
  }
  return null;
}

// ------------------------------------------------------------------ input

function cancelScreenshot() {
  // Stop local gestures immediately, before the main-process exit acknowledgement arrives.
  // A late left-button release or pending screenshot must not create another capture.
  enterIdle();
  api.exit();
}

// Pointer Events emits no second pointerdown when right is pressed while left is held.
// Listen for that mouse-button chord too, so right-click can cancel an active drag.
window.addEventListener('mousedown', (e) => {
  if (S.mode !== 'pointing' || e.button !== 2) return;
  if (!S.drag?.active && e.target?.closest?.('.panel')) return;
  e.preventDefault();
  cancelScreenshot();
});

window.addEventListener('pointermove', (e) => {
  if (S.mode !== 'pointing') return;
  S.lastInput = Date.now();
  // Chromium reports an additional pressed button as pointermove. Cancelling the
  // initial pointerdown may also suppress compatibility mousedown during this drag.
  if (e.pointerType === 'mouse' && (e.buttons & 2)) {
    if (!S.drag?.active && e.target?.closest?.('.panel')) return;
    e.preventDefault();
    cancelScreenshot();
    return;
  }
  const moved = Math.hypot(e.clientX - S.cursor.x, e.clientY - S.cursor.y);
  S.cursor = { x: e.clientX, y: e.clientY };
  S.overPanel = Boolean(e.target.closest?.('.panel'));
  moveHalo();
  if (S.drag && !(e.buttons & 1)) {
    // The left button is no longer down, but no release reached us (two buttons were pressed
    // together and the other one came up last): this is not a drag any more.
    S.drag = null;
    el.drag.style.display = 'none';
  }
  if (S.drag) {
    const d = Math.hypot(e.clientX - S.drag.x, e.clientY - S.drag.y);
    if (d > 6) S.drag.active = true;
    if (S.drag.active) {
      const b = boxFromPoints(S.drag, S.cursor);
      Object.assign(el.drag.style, { display: 'block', left: b.x + 'px', top: b.y + 'px', width: b.w + 'px', height: b.h + 'px' });
      el.snap.classList.remove('on');
      return;
    }
  }
  if (S.phase === 'hover' && S.inputMode === 'screen' && !S.activeStudio) {
    // The dialog floats beside its target. Travelling between the two keeps both; leaving
    // lets the box follow the cursor again and the dialog wait for the next rest.
    if (headingToDialog(e.clientX, e.clientY)) return;
    releaseDialog();
  }
  if (S.phase !== 'fixed' && !S.activeStudio) queueSnap();
  if (moved > 2) armDwell();
});

window.addEventListener('pointerdown', (e) => {
  if (S.mode !== 'pointing') return;
  S.lastInput = Date.now();
  if (e.button === 2) {
    if (!S.drag?.active && e.target?.closest?.('.panel')) return;
    e.preventDefault();
    cancelScreenshot();
    return;
  }
  if (e.target.closest?.('.panel')) return;
  e.preventDefault(); // keep the keyboard focus in the question field
  if (S.inputMode === 'context') setInputMode('screen');
  clearTimeout(S.dwellTimer);
  if (e.button === 0) S.drag = { x: e.clientX, y: e.clientY, active: false };
});

async function resolveFileRegion(box) {
  if (S.resolvingFiles) return;
  const generation = ++S.selectionGeneration;
  const displayId = S.displayId;
  S.anchor = box;
  S.target = box;
  S.phase = 'fixed';
  S.selectionMessage = '';
  S.resolvingFiles = true;
  renderContext();
  showDialog(box);
  try {
    const result = await api.resolveFiles({ box });
    if (generation !== S.selectionGeneration || S.mode !== 'pointing' || S.displayId !== displayId) return;
    if (result?.ok && result.matched) {
      S.inputMode = 'context';
      S.processControlMode = false;
      S.selectionMessage = '';
    } else {
      const isFolderCtx = Boolean(
        result?.isFolderSurface
        || result?.isFolder
        || isFolderLayer(S.context)
        || isFolderLayer(S.layerTarget)
        || S.inputMode === 'context',
      );
      S.selectionMessage = isFolderCtx
        ? (translateBackendText(result?.error || result?.warnings?.[0]) || t('框内没有找到可确认的文件。请框住文件图标和名称。', 'No verifiable files found in selection. Drag over file icons and names.'))
        : '';
      // The screenshot stays usable, but no ambiguous path becomes an executable file action.
      await pin({ ...box, kind: 'region' }, 'region');
    }
  } catch (err) {
    if (generation === S.selectionGeneration) {
      S.selectionMessage = /No handler/.test(err?.message || '')
        ? t('文件框选功能已更新，请完整退出并重新打开指点。', 'File selection handler updated — please restart ZhiDian.')
        : t('暂时无法读取这些文件，请回到文件夹后重新按 F8。', 'Could not read selected files — return to the folder and press F8.');
    }
  } finally {
    if (generation === S.selectionGeneration) {
      S.resolvingFiles = false;
      if (S.mode === 'pointing') { renderContext(); showDialog(box); }
    }
  }
}

window.addEventListener('pointerup', (e) => {
  if (S.mode !== 'pointing' || e.button !== 0 || !S.drag) return;
  const drag = S.drag;
  S.drag = null;
  el.drag.style.display = 'none';
  if (drag.active) {
    const b = boxFromPoints(drag, { x: e.clientX, y: e.clientY });
    if (b.w >= 8 && b.h >= 8) void resolveFileRegion(b);
  } else {
    const curBox = S.phase === 'hover' && S.target ? S.target : S.box;
    const existing = pinnedUnder(e.clientX, e.clientY, curBox);
    if (existing) {
      if (!S.fresh.includes(existing.handle)) S.extra.add(existing.handle);
      S.phase = 'fixed';
      showDialog(S.anchor ?? existing.box);
      renderAll();
    } else void pinCurrent();
  }
  if (S.phase !== 'fixed' && !S.activeStudio) queueSnap();
  el.q.focus();
});

window.addEventListener('pointercancel', () => {
  S.drag = null;
  el.drag.style.display = 'none';
});

window.addEventListener('contextmenu', (e) => {
  if (e.target?.closest?.('.panel, input, textarea, [contenteditable="true"]')) return;
  e.preventDefault();
});

window.addEventListener('wheel', (e) => {
  if (S.mode !== 'pointing' || e.target.closest?.('.panel')) return;
  e.preventDefault();
  S.lastInput = Date.now();
  // A mouse wheel sends one event of about 100 per notch; a touchpad sends dozens of small
  // ones per swipe, and sideways swipes with no vertical part at all. One notch, or that much
  // travel, is one step.
  if (!e.deltaY) return;
  const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
  const now = Date.now();
  if (now - S.wheel.at > 220 || Math.sign(dy) !== Math.sign(S.wheel.acc)) S.wheel.acc = 0;
  S.wheel.at = now;
  S.wheel.acc += dy;
  if (Math.abs(S.wheel.acc) < 40) return;
  const dir = (S.wheel.acc < 0 ? 1 : -1) * (S.config.naturalWheel ? -1 : 1);
  changeScope(dir);
  S.wheel.acc = 0;
  if (S.phase === 'track' || S.phase === 'after') armDwell();
}, { passive: false });

document.addEventListener('keydown', (e) => {
  if (e.isComposing || e.keyCode === 229) return; // an input method is composing: not ours
  if (S.mode !== 'pointing') {
    if (e.key === 'Escape') {
      if (S.cuPreview) {
        e.preventDefault();
        S.cuPreview = null;
        renderCuPreview();
        if (el.ask) el.ask.hidden = true;
        api.computerUse?.cancel?.();
        api.computerUse?.stop?.();
        reportIdle();
        api.exit?.();
        return;
      }
      if (S.activeStudio) {
        e.preventDefault();
        const wasCu = S.activeStudio === 'cu';
        studios.closeStudio();
        if (wasCu) api.computerUse?.stop?.();
        if (el.ask) el.ask.hidden = true;
        reportIdle();
        api.exit?.();
        return;
      }
      if (el.ask && !el.ask.hidden) {
        e.preventDefault();
        el.ask.hidden = true;
        api.computerUse?.stop?.();
        reportIdle();
        api.exit?.();
        return;
      }
      if (S.pendingArchive?.jobId) {
        e.preventDefault();
        const jid = S.pendingArchive.jobId;
        S.pendingArchive = null;
        renderArchiveBar();
        void api.archive?.cancel?.(jid);
        return;
      }
      if (S.act && S.act.state !== 'working') {
        e.preventDefault();
        hideAct(true);
        return;
      }
      api.computerUse?.stop?.();
    }
    return;
  }
  S.lastInput = Date.now();
  if (e.key === 'Escape' && S.cuPreview) {
    e.preventDefault();
    S.cuPreview = null;
    renderCuPreview();
    api.computerUse?.cancel?.();
    api.computerUse?.stop?.();
    return;
  }
  if (e.target?.closest?.('.context-param')) {
    if (e.key === 'Escape') {
      e.preventDefault();
      S.contextParam = null;
      renderContext();
      el.q.focus();
    } else if (e.key === 'Enter' && e.target.matches('input')) {
      e.preventDefault();
      e.target.closest('.context-param').querySelector('.primary-button')?.click();
    }
    return;
  }
  const inParamInput = e.target?.closest?.('#actparam input');
  if (inParamInput) {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeActParam();
    }
    return;
  }
  if (e.key === 'Escape') {
    e.preventDefault();
    if (S.cuPlanning) {
      S.cuPlanning = false;
      S.cuPlanSeq++;
      S.cuPlanSuppressNext = true;
      renderContext();
      toast({ text: t('已取消本次 AI 步骤规划', 'Cancelled AI step planning') });
      return;
    }
    if (S.activeStudio) {
      studios.closeStudio();
      return;
    }
    if (S.inputMode === 'context' && (S.contextBusy || S.contextResult?.plan)) {
      cancelContext();
      return;
    }
    // First Esc stops an answer that is still coming; if it is already stopping (or there is
    // none), Esc clears what was typed, or dismisses an open action card, and then leaves.
    if (S.answer && !S.answer.done && !S.answer.stopping) {
      S.answer.stopping = true;
      api.stop();
    } else if (el.q.value) el.q.value = '';
    else if (S.act && S.act.state !== 'working') hideAct(true);
    else cancelScreenshot();
    return;
  }
  if (e.target?.closest?.('.studio-panel input, .studio-panel textarea, .studio-panel select, .studio-panel [role="slider"], .studio-panel [contenteditable="true"]')) return;
  if (e.key === 'Enter') {
    if (e.defaultPrevented || e.target?.isConnected === false) return;
    if ((e.shiftKey && e.target === el.q) || e.target?.closest?.('button,select,summary')) return;
    e.preventDefault();
    submit();
    return;
  }
  if (e.key === 'Tab') {
    if (S.inputMode === 'context' || S.activeStudio) return;
    e.preventDefault();
    changeScope(e.shiftKey ? -1 : 1);
    return;
  }
  if (S.inputMode === 'screen' && !S.activeStudio && (e.key === '[' || e.key === ']') && !el.q.value && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    changeScope(e.key === ']' ? 1 : -1);
    return;
  }
  if (e.key === 'Backspace' && S.inputMode === 'screen' && !S.activeStudio && !el.q.value && S.fresh.length) {
    e.preventDefault();
    unpinLastFresh();
    return;
  }
  if (S.inputMode === 'screen' && !S.activeStudio && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
    const qSel = document.activeElement === el.q && el.q.selectionStart !== el.q.selectionEnd;
    if (!qSel && !String(window.getSelection())) {
      e.preventDefault();
      void api.captureCopy(currentTargetPayload()).then((res) => { if (res?.ok) api.exit(); });
      return;
    }
  }
  if (S.inputMode === 'screen' && !S.activeStudio && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    void api.captureSave(currentTargetPayload());
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    api.newThread();
    forgetAnswer();
    toast({ text: t('已开始新话题', 'Started a new topic') });
    return;
  }
  // Only route printable character keys into #q; NEVER steal focus on Control/Meta/Alt/Shift/arrows
  // or while the user has active text selection (preserves Ctrl+C in #bubble & Studios!).
  const isPrintableKey = typeof e.key === 'string' && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;
  if (
    isPrintableKey
    && document.activeElement !== el.q
    && !String(window.getSelection())
    && !e.target?.closest?.('input,textarea,button,select,summary,a,[role="slider"],[contenteditable="true"],[tabindex]')
  ) {
    el.q.focus();
  }
});

/** A new topic: the next question is a first question again and needs something to be about. */
function forgetAnswer() {
  S.answer = null;
  S.history = [];
  S.lastTurn = null;
  S.asked = [];
  delete el.bubble.dataset.moved;
  renderHistory();
  el.bubble.hidden = true;
  clearMarks();
  if (S.mode === 'pointing' && S.phase === 'after') {
    S.phase = 'track';
    hideDialog();
  }
  renderAll();
}

el.q.addEventListener('input', () => {
  S.lastInput = Date.now();
});

document.addEventListener('click', (e) => {
  const t = e.target.closest?.('[data-release],[data-drop],[data-preset],[data-via],[data-reask],[data-qact],[data-scope],.chip');
  if (!t) return;
  if (t.dataset.via) {
    api.via(t.dataset.via);
  } else if (t.dataset.reask) {
    clearMarks();
    api.reask(t.dataset.reask);
  } else if (t.dataset.release) {
    api.unpin(t.dataset.release);
  } else if (t.dataset.drop) {
    const handle = t.dataset.drop;
    if (S.fresh.includes(handle)) {
      S.fresh = S.fresh.filter((x) => x !== handle);
      api.unpin(handle);
    }
    S.extra.delete(handle);
    if (!S.extra.size && !S.fresh.length && S.phase === 'fixed') releaseDialog();
    renderAll();
  } else if (t.dataset.preset) {
    submit(t.dataset.preset);
  } else if (t.dataset.qact === 'copy') {
    void api.captureCopy(currentTargetPayload()).then((res) => { if (res?.ok) api.exit(); });
  } else if (t.dataset.qact === 'save') {
    void api.captureSave(currentTargetPayload());
  } else if (t.dataset.qact === 'ocr') {
    api.ocr(currentTargetPayload());
  } else if (t.dataset.scope) {
    changeScope(Number(t.dataset.scope));
  } else if (t.classList.contains('chip') && S.mode === 'pointing') {
    const handle = t.dataset.handle;
    if (S.fresh.includes(handle)) return;
    if (S.extra.has(handle)) S.extra.delete(handle);
    else S.extra.add(handle);
    if (S.extra.size || S.fresh.length) {
      S.phase = 'fixed';
      showDialog(S.anchor ?? S.box ?? { x: S.cursor.x, y: S.cursor.y, w: 1, h: 1, kind: 'window' });
    } else if (S.phase === 'fixed') {
      releaseDialog();
    }
    renderAll();
  }
});

// A click on one of our panels takes the keyboard focus away from the question field. Give it
// back straight away: with an input method, a key typed while nothing editable has the focus
// would arrive as a raw letter instead of starting a composition.
document.addEventListener('click', (e) => {
  S.lastInput = Date.now();
  if (
    S.mode === 'pointing'
    && !String(window.getSelection())
    && !e.target?.closest?.('input,textarea,select,summary,button,a,[role="slider"],[contenteditable="true"],[tabindex],.studio-panel')
  ) {
    el.q.focus();
  }
});
for (const evType of ['input', 'change', 'pointerdown']) {
  document.addEventListener(evType, () => { S.lastInput = Date.now(); }, { capture: true, passive: true });
}

$('inputmodes').addEventListener('click', (e) => {
  const mode = e.target.closest('[data-input-mode]')?.dataset.inputMode;
  if (mode) setInputMode(mode);
});
el.qsend.addEventListener('click', () => submit());
$('asksettings').addEventListener('click', () => api.openSettings('local'));
$('quickadvanced').addEventListener('toggle', () => {
  if (S.mode === 'pointing') placeAsk(S.anchor ?? S.target ?? { x: S.cursor.x, y: S.cursor.y, w: 1, h: 1 });
});
$('askclose').addEventListener('click', () => {
  if (S.mode !== 'pointing') {
    if (S.cuPreview) {
      S.cuPreview = null;
      renderCuPreview();
      api.computerUse?.cancel?.();
    }
    if (S.activeStudio) studios.closeStudio();
    api.computerUse?.stop?.();
    if (el.ask) el.ask.hidden = true;
    reportIdle();
    api.exit?.();
    return;
  }
  api.exit();
});

el.dclear.addEventListener('click', () => api.clear());
el.bstop.addEventListener('click', () => api.stop());
el.bcopy.addEventListener('click', () => {
  api.copy(S.answer?.text ?? el.btext.textContent);
  toast({ text: t('已复制回答', 'Answer copied') });
});
el.bclose.addEventListener('click', () => {
  el.bubble.hidden = true;
  clearMarks();
  reportIdle();
});
el.sclose.addEventListener('click', () => {
  el.snapshot.hidden = true;
  reportIdle();
});

// ------------------------------------------------------------------ office actions

/** Hide the panel after a while unless the cursor is on it. */
function actTimeout(ms) {
  clearTimeout(S.timers.act);
  if (ms) S.timers.act = setTimeout(() => {
    if (!el.act.hidden && (el.act.matches(':hover') || el.act.contains(document.activeElement))) return actTimeout(4000);
    if (!el.actpill.hidden && el.actpill.matches(':hover')) return actTimeout(2500);
    hideAct(true);
  }, ms);
}

function hideAct(tell = false) {
  clearTimeout(S.timers.act);
  clearTimeout(S.timers.pill);
  if (tell && S.act) api.act.dismiss(S.act.id);
  S.act = null;
  el.act.hidden = true;
  el.actpill.hidden = true;
  el.actparam.hidden = true;
  el.actparam.textContent = '';
  reportIdle();
}

function placeAct(at) {
  if (el.act.dataset.moved) return;
  const w = el.act.offsetWidth || 356, hgt = el.act.offsetHeight || 96;
  const W = S.W || window.innerWidth, H = S.H || window.innerHeight;
  let pos = placeNear({ x: at.x, y: at.y, w: 1, h: 1 }, w, hgt, W, H, 16);
  const occupied = [el.ask, el.bubble, el.snapshot]
    .filter((panel) => !panel.hidden && !panel.classList.contains('quiet'))
    .map((panel) => panel.getBoundingClientRect());
  const fits = (p) => p.x >= 8 && p.y >= 8 && p.x + w <= W - 8 && p.y + hgt <= H - 8
    && occupied.every((r) => p.x + w + 8 <= r.left || p.x >= r.right + 8 || p.y + hgt + 8 <= r.top || p.y >= r.bottom + 8);
  if (!fits(pos)) {
    const candidates = occupied.flatMap((r) => [
      { x: r.right + 14, y: clamp(r.top, 8, H - hgt - 8) },
      { x: r.left - w - 14, y: clamp(r.top, 8, H - hgt - 8) },
      { x: clamp(r.left, 8, W - w - 8), y: r.bottom + 14 },
      { x: clamp(r.left, 8, W - w - 8), y: r.top - hgt - 14 },
    ]).filter(fits);
    candidates.sort((a, b) => Math.hypot(a.x - pos.x, a.y - pos.y) - Math.hypot(b.x - pos.x, b.y - pos.y));
    if (candidates.length) pos = candidates[0];
  }
  el.act.style.left = pos.x + 'px';
  el.act.style.top = pos.y + 'px';
}

function placeActPill(at) {
  const W = S.W || window.innerWidth, H = S.H || window.innerHeight;
  el.actpill.style.left = clamp(at.x + 14, 8, Math.max(8, W - 40)) + 'px';
  el.actpill.style.top = clamp(at.y + 14, 8, Math.max(8, H - 40)) + 'px';
}

function closeActParam() {
  el.actparam.hidden = true;
  el.actparam.textContent = '';
  el.actbtns.hidden = false;
  if (S.act?.at) placeAct(S.act.at);
  reportIdle();
}

function openActParam(offer) {
  const p = offer.param;
  const input = h('input', {
    type: 'text',
    value: p.defaultValue ?? '',
    placeholder: p.placeholder ?? '',
    onkeydown: (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (S.act?.state === 'offer') api.act.run(S.act.id, offer.id, input.value.trim());
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeActParam();
      }
    },
  });
  el.actbtns.hidden = true;
  el.actparam.replaceChildren(
    input,
    h('button', { class: 'main', type: 'button', onclick: () => S.act?.state === 'offer' && api.act.run(S.act.id, offer.id, input.value.trim()) }, translateBackendText(p.submitLabel || t('确定', 'OK'))),
    h('button', { type: 'button', onclick: closeActParam }, t('返回', 'Back')),
  );
  el.actparam.hidden = false;
  if (S.act?.at) placeAct(S.act.at);
  actTimeout(S.mode === 'pointing' ? 0 : 20000);
  reportIdle();
  requestAnimationFrame(() => {
    input.focus();
    input.select();
  });
}

function openActPanel(p) {
  delete el.act.dataset.moved;
  S.act = { id: p.id, state: 'offer', offer: p, at: p.at };
  el.actpill.hidden = true;
  el.actwhat.textContent = p.summary;
  el.actwhat.title = p.summary;
  // The four most likely actions show; the rest wait behind "更多".
  // A job for the model that would leave this computer is marked as one, and says where to.
  const out = p.where && p.where !== 'local';
  const leaves = (o) => out && o.usesModel;
  const renderOffer = (o) => {
    const label = translateBackendText(o.label);
    const btn = h(
      'button',
      {
        class: leaves(o) ? 'out' : '',
        title: leaves(o)
          ? t(`会把选中的内容发送到 ${p.where}，由联网模型处理`, `Sends selection to ${p.where} (cloud model)`)
          : translateBackendText(o.hint ?? ''),
        dataset: { act: o.id },
      },
      leaves(o) ? `${label} ↗` : label,
    );
    if (o.param?.kind === 'select' && Array.isArray(o.param.options)) {
      const def = o.id === 'text.translate' && p.translateTo
        ? p.translateTo
        : o.id === 'files.pptx'
          ? (S.config?.actions?.template || o.param.defaultValue)
          : o.param.defaultValue;
      const sel = h(
        'select',
        { class: 'actselect', title: translateBackendText(o.param.label || t('选择参数', 'Select option')), dataset: { paramFor: o.id }, onchange: () => actTimeout(S.mode === 'pointing' ? 0 : 12000) },
        ...o.param.options.map((opt) => h('option', { value: opt.value, selected: opt.value === def }, o.id === 'files.pptx' ? translateThemeLabel(opt.value, opt.label) : translateBackendText(opt.label))),
      );
      return h('span', { class: 'actgroup' }, btn, sel);
    }
    return btn;
  };
  const shown = p.offers.length > 5 ? p.offers.slice(0, 4) : p.offers;
  const rest = p.offers.slice(shown.length);
  el.actbtns.replaceChildren(
    ...shown.map(renderOffer),
    ...(rest.length
      ? [
          h('button', { class: 'more', dataset: { actmore: '1' }, title: rest.map((o) => translateBackendText(o.label)).join(isEn() ? ', ' : '、') }, t(`更多 ${rest.length}`, `More ${rest.length}`)),
          h('div', { class: 'rest', hidden: true }, ...rest.map(renderOffer)),
        ]
      : []),
  );
  if (p.offers.some(leaves)) {
    el.actbtns.append(h('div', { class: 'outnote' }, t(`带 ↗ 的会把选中的内容发送到 ${p.where}；其余都在本机完成。`, `Actions marked ↗ send selection to ${p.where}; all others run locally.`)));
  }
  el.actbtns.hidden = false;
  el.actparam.hidden = true;
  el.actparam.textContent = '';
  el.actstatus.hidden = true;
  el.actdone.hidden = true;
  el.actdone.classList.remove('error');
  el.act.hidden = false;
  placeAct(p.at);
  // While pointing the panel stays until it is used or closed; over the live desktop it is a
  // suggestion and takes itself away.
  actTimeout(S.mode === 'pointing' ? 0 : 9000);
  reportIdle();
}

function expandActPill() {
  clearTimeout(S.timers.pill);
  if (S.act?.state === 'pill' && S.act.offer) openActPanel(S.act.offer);
}

function onActOffer(p) {
  clearTimeout(S.timers.pill);
  if (p.compact && S.mode === 'idle') {
    S.act = { id: p.id, state: 'pill', offer: p, at: p.at };
    el.act.hidden = true;
    el.actpill.hidden = false;
    el.actpill.title = `${translateBackendText(p.summary)} · ${t('移上去查看操作', 'Hover for actions')}`;
    placeActPill(p.at);
    actTimeout(4500);
    reportIdle();
    return;
  }
  openActPanel(p);
}

function armPillExpand() {
  if (!S.timers.pill) S.timers.pill = setTimeout(expandActPill, 65);
}
el.actpill.addEventListener('pointerenter', () => {
  clearTimeout(S.timers.pill);
  S.timers.pill = setTimeout(expandActPill, 65);
});
el.actpill.addEventListener('pointermove', armPillExpand);
el.actpill.addEventListener('pointerleave', () => {
  clearTimeout(S.timers.pill);
  S.timers.pill = 0;
});
el.actpill.addEventListener('click', expandActPill);

function onActProgress(p) {
  if (!S.act || S.act.id !== p.id) return;
  S.act.state = 'working';
  clearTimeout(S.timers.act);
  el.actpill.hidden = true;
  el.act.hidden = false;
  el.actbtns.hidden = true;
  el.actparam.hidden = true;
  el.actdone.hidden = true;
  el.actstatus.hidden = false;
  const label = translateBackendText(p.label);
  el.actmsg.textContent = p.total > 1 && p.done < p.total
    ? t(`正在${p.label}（${p.done + 1}/${p.total}）${p.name ? '：' + p.name : ''}`, `Running ${label} (${p.done + 1}/${p.total})${p.name ? ': ' + p.name : ''}`)
    : t(`正在${p.label}…`, `Running ${label}…`);
  reportIdle();
}

function onActDone(p, failed = false) {
  if (!S.act || S.act.id !== p.id) return;
  S.act.state = 'done';
  el.actpill.hidden = true;
  el.act.hidden = false;
  el.actbtns.hidden = true;
  el.actparam.hidden = true;
  el.actstatus.hidden = true;
  el.actdone.classList.toggle('error', failed);
  const nodes = [];
  if (failed) {
    nodes.push(
      h('div', { class: 'name' }, t(`没能${p.label || '完成'}`, `Failed: ${translateBackendText(p.label || 'Action')}`)),
      h('div', { class: 'note' }, translateBackendText(p.message)),
    );
  } else {
    if (p.name) nodes.push(h('div', { class: 'name' }, p.name));
    nodes.push(h('div', { class: p.name ? 'note' : 'lines' }, translateBackendText(p.message)));
  }
  const buttons = [];
  if (!failed && p.kind === 'file') buttons.push(h('button', { class: 'main', dataset: { actdo: 'open' } }, t('打开', 'Open')), h('button', { dataset: { actdo: 'reveal' } }, t('在文件夹中显示', 'Reveal in Folder')));
  if (!failed && p.kind === 'folder') buttons.push(h('button', { class: 'main', dataset: { actdo: 'open' } }, t('打开文件夹', 'Open Folder')));
  if (!failed && p.canCopy) buttons.push(h('button', { class: 'main', dataset: { actdo: 'copy' } }, t('复制', 'Copy')));
  buttons.push(h('button', { dataset: { actdo: 'close' } }, !failed && (p.kind === 'file' || p.kind === 'folder') ? t('关闭', 'Close') : t('好的', 'OK')));
  nodes.push(h('div', { class: 'row' }, ...buttons));
  el.actdone.replaceChildren(...nodes);
  el.actdone.hidden = false;
  if (S.act.at) placeAct(S.act.at);
  actTimeout(S.mode === 'pointing' ? 0 : 30000);
  reportIdle();
}

el.act.addEventListener('click', (e) => {
  const btn = e.target.closest?.('[data-act],[data-actdo],[data-actmore]');
  if (!btn || !S.act) return;
  if (btn.dataset.actmore) {
    // Unfold the rest of the actions in place.
    el.actbtns.querySelector('.rest').hidden = false;
    btn.remove();
    if (S.act.at) placeAct(S.act.at);
    actTimeout(S.mode === 'pointing' ? 0 : 15000);
    reportIdle();
  } else if (btn.dataset.act && S.act.state === 'offer') {
    const offer = S.act.offer?.offers?.find((o) => o.id === btn.dataset.act);
    if (offer?.param?.kind === 'text') {
      openActParam(offer);
      return;
    }
    const sel = el.actbtns.querySelector(`select[data-param-for="${btn.dataset.act}"]`);
    api.act.run(S.act.id, btn.dataset.act, sel ? sel.value : undefined);
  } else if (btn.dataset.actdo === 'copy') {
    api.act.copy(S.act.id);
    btn.textContent = t('已复制', 'Copied');
  }
  else if (btn.dataset.actdo === 'open') api.act.open(S.act.id);
  else if (btn.dataset.actdo === 'reveal') api.act.reveal(S.act.id);
  else if (btn.dataset.actdo === 'close') hideAct(true);
});
el.actclose.addEventListener('click', () => hideAct(true));

// ------------------------------------------------------------------ messages from the main process

const studios = createStudioHost({
  S, el, api, toast, reportIdle, clamp, renderLayerCard, renderContext, renderSendList,
  onStudioOpen: avoidBubbleOverlapWithAsk,
});
applyOverlayStaticI18n();

api.on('mode', (p) => (p.mode === 'pointing' ? enterPointing(p) : enterIdle()));
api.on('referents', (refs) => {
  S.refs = refs;
  S.fresh = S.fresh.filter(refOf);
  for (const x of [...S.extra]) if (!refOf(x)) S.extra.delete(x);
  if (!S.fresh.length && !S.extra.size && S.phase === 'fixed') releaseDialog();
  renderAll();
});
api.on('config', (c) => {
  S.config = c;
  if (c?.uiLanguage) setLang(c.uiLanguage);
  applyOverlayStaticI18n();
  studios.onConfig(c);
  if (Array.isArray(c.activeFiles)) {
    S.activeFiles = c.activeFiles;
    renderActiveFilePill();
  }
  if (c.lastLayer) {
    const capAt = Number(c.lastLayer.capturedAt || 0);
    const curCapAt = Number(S.layerTarget?.capturedAt || 0);
    const staleAfterClear = !S.layerTarget
      && S.layerClearedAt > 0
      && capAt < S.layerClearedAt;
    const olderOrSameStale = Boolean(
      S.layerTarget?.primary
      && capAt <= curCapAt,
    );
    const wouldRevertSwitch = Boolean(
      S.layerTarget?.primary
      && (
        (S.layerTarget.id && c.lastLayer.id === S.layerTarget.id)
        || (!S.layerTarget.id && !c.lastLayer.id && S.layerTarget._userSwitched)
      )
      && layerKeyOf(c.lastLayer.primary) !== layerKeyOf(S.layerTarget.primary),
    );
    if (!staleAfterClear && !olderOrSameStale && !wouldRevertSwitch) {
      S.layerTarget = c.lastLayer;
      if (!isIdleHighRiskPreview()) renderLayerCard();
    }
  }
  renderHud();
  renderSendList();
  renderContext();
  if (S.activeStudio) studios.rerenderActive?.();
});
api.on('layer:identified', (target) => {
  S.layerTarget = target;
  S.autonomousConfirmArmed = false;
  clearTimeout(S.autonomousConfirmTimer);
  if (!isFolderLayer(target) && S.inputMode !== 'context') S.selectionMessage = '';
  renderLayerCard();
  renderContext();
});
api.on('cu:preview', (preview) => {
  if (S.mode === 'idle' && !preview?.pausedHighRisk) return;
  S.cuPreview = preview;
  if (S.mode === 'idle' && preview?.pausedHighRisk && el.ask) {
    el.ask.hidden = false;
    el.ask.classList.remove('quiet');
    hideIdlePreviewSiblings();
  }
  renderCuPreview();
  if (S.mode === 'idle' && preview?.pausedHighRisk) {
    studios.reclampAsk();
    avoidBubbleOverlapWithAsk();
    reportIdle();
  } else if (preview?.step && !el.bubble.hidden) {
    avoidBubbleOverlapWithAsk();
  }
});
api.on('cu:stopped', ({ reason } = {}) => {
  S.cuPreview = null;
  renderCuPreview();
  if (S.mode === 'idle' && S.activeStudio === 'cu') {
    studios.closeStudio();
  }
  if (S.mode === 'idle' && !S.activeStudio && el.ask && !el.ask.hidden) {
    el.ask.hidden = true;
    reportIdle();
  }
  if (reason) toast({ text: translateBackendText(reason) });
});
api.on('organize:plan', (plan) => studios.onOrganizePlan(plan));
api.on('organize:done', (res) => studios.onOrganizeDone(res));
api.on('activeFiles:update', (list) => {
  S.activeFiles = Array.isArray(list) ? list : [];
  renderActiveFilePill();
});
api.on('archive:pending', (job) => {
  const sameJobSelectFocused = Boolean(
    job?.jobId
    && S.pendingArchive?.jobId === job.jobId
    && document.activeElement?.closest?.('#archivebar select'),
  );
  S.pendingArchive = job;
  renderArchiveBar({ restoreCatFocus: sameJobSelectFocused });
});
api.on('archive:archived', () => {
  S.pendingArchive = null;
  renderArchiveBar();
});
api.on('archive:cancelled', () => {
  S.pendingArchive = null;
  renderArchiveBar();
});
api.on('context', (context) => {
  S.context = context;
  S.contextRequest++;
  S.contextBusy = false;
  S.contextStopping = false;
  S.contextResult = null;
  S.contextParam = null;
  if (contextHasSelection()) {
    S.inputMode = 'context';
    S.processControlMode = false;
  }
  renderContext();
  renderHud();
  if (S.mode === 'pointing' && S.inputMode === 'context') showDialog(S.box ?? { x: S.cursor.x, y: S.cursor.y, w: 1, h: 1 });
});
api.on('context:plan', (result) => {
  if (!result?.ok || !result.plan || S.mode !== 'pointing') return;
  S.contextRequest++;
  S.contextBusy = false;
  S.contextStopping = false;
  S.contextResult = { kind: 'success', plan: result.plan };
  setInputMode('context');
});
api.on('display', (d) => {
  S.W = d.w;
  S.H = d.h;
  S.displayId = d.id;
  if (S.activeStudio || isIdleHighRiskPreview()) {
    studios.reclampAsk();
    if (!el.bubble.hidden && !el.bubble.dataset.moved) placeBubble();
    avoidBubbleOverlapWithAsk();
    reportIdle();
  }
});
api.on('blank', async (p) => {
  document.body.classList.toggle('blank', Boolean(p.on));
  if (p.rpc) {
    await nextFrame();
    await nextFrame();
    setTimeout(() => api.rpcDone(p.rpc, true), 30);
  }
});
api.on('toast', toast);
api.on('mark', onMark);
api.on('thread:reset', forgetAnswer);
api.on('act:offer', onActOffer);
api.on('act:progress', onActProgress);
api.on('act:done', (p) => onActDone(p));
api.on('act:error', (p) => onActDone(p, true));
api.on('act:hide', () => hideAct());
api.on('idle:hover', ({ x, y }) => {
  if (S.mode === 'idle' && S.act?.state === 'pill' && !el.actpill.hidden) {
    const r = el.actpill.getBoundingClientRect();
    if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
      clearTimeout(S.timers.pill);
      S.timers.pill = setTimeout(expandActPill, 65);
    }
  }
});
api.on('answer:start', onAnswerStart);
api.on('answer:first', (p) => {
  if (S.answer?.id === p.id) S.answer.firstMs = p.ms;
});
api.on('answer:text', (p) => {
  if (S.answer?.id !== p.id) return;
  S.answer.text += p.text;
  S.answer.streamText += p.text;
  appendAnswerText(p.text);
});
api.on('answer:status', (p) => {
  if (S.answer?.id !== p.id) return;
  el.bstatus.hidden = !p.text;
  el.bstatus.textContent = p.text;
  fitBubble();
});
api.on('answer:done', onAnswerDone);
api.on('answer:error', onAnswerError);

// Heartbeat for the main-process watchdog, and an automatic exit if the person walked away
// while the overlay was holding their screen.
setInterval(() => {
  if (S.mode !== 'pointing') return;
  api.beat();
  const busyWork = Boolean(
    S.activeStudio
    || S.cuPlanning
    || S.contextBusy
    || S.resolvingFiles
    || (S.answer && !S.answer.done),
  );
  if (!busyWork && Date.now() - S.lastInput > 150000) api.exit();
}, 1000);

// Test hook: lets the end-to-end test read the UI state without scraping pixels.
window.__overlay = { S, el, studios, expandActPill, renderLayerCard, renderCuPreview, renderOrganizeCard, renderArchiveBar };
