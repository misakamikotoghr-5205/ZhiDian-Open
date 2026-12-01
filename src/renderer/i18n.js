// Strict-CSP bilingual (ZH-CN / EN) UI localization for ZhiDian v1.0 renderer.
// Security invariant: uses ONLY textContent and setAttribute (zero innerHTML, zero inline style=).
// Language precedence: URL query `?lang=en|zh` (Playground / live capture) > settings.uiLanguage > 'zh-CN'.

function normalizeLang(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'en' || s.startsWith('en-')) return 'en';
  if (s === 'zh' || s.startsWith('zh-')) return 'zh-CN';
  return '';
}

function readUrlLang() {
  try {
    if (typeof location === 'undefined' || !location.search) return '';
    const params = new URLSearchParams(location.search);
    return normalizeLang(params.get('lang'));
  } catch {
    return '';
  }
}

const URL_LANG = readUrlLang();
let runtimeLang = URL_LANG || 'zh-CN';

export function getUrlLang() {
  return URL_LANG;
}

export function getLang() {
  return URL_LANG || runtimeLang || 'zh-CN';
}

export function isEn() {
  return getLang() === 'en';
}

export function setLang(lang, { respectUrl = true } = {}) {
  const norm = normalizeLang(lang) || 'zh-CN';
  if (!respectUrl || !URL_LANG) {
    runtimeLang = norm;
  }
  const active = getLang();
  try {
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.lang = active;
    }
  } catch {
    // non-DOM test environment
  }
  return active;
}

/** Pick Chinese (default) or English string based on active UI language. */
export function t(zh, en) {
  return isEn() ? en : zh;
}

export const CATEGORY_EN_MAP = Object.freeze({
  '合同协议': 'Contracts',
  '财务表格': 'Finance',
  '汇报演示': 'Presentations',
  '文档资料': 'Documents',
  '图片素材': 'Images',
  '音视频': 'Media',
  '代码开发': 'Code',
  '压缩与安装包': 'Archives',
  '其他': 'Other',
  '未归属项目': 'Unassigned',
});

export function translateCategory(cat) {
  const s = String(cat ?? '').trim();
  if (!isEn() || !s) return s;
  if (CATEGORY_EN_MAP[s]) return CATEGORY_EN_MAP[s];
  if (s.includes('/')) {
    return s.split('/').map((part) => CATEGORY_EN_MAP[part] || part).join('/');
  }
  return s;
}

const THEME_EN = Object.freeze({
  business: { label: 'Business Navy', desc: 'Deep navy cover with cobalt prism accents and crisp data cards for executive decks' },
  'tech-dark': { label: 'Dark Tech', desc: 'Obsidian dark canvas with neon mint & electric cyan Bento cards for product launches' },
  editorial: { label: 'Editorial', desc: 'Swiss magazine whitespace with crimson rule accents for brand & strategy reviews' },
  morandi: { label: 'Morandi Sage', desc: 'Muted sage cover with warm sand cards and gold accents for advisory reports' },
  aurora: { label: 'Aurora Violet', desc: 'Deep indigo cover with violet & cyan highlights for AI and software decks' },
  'executive-red': { label: 'Crimson Exec', desc: 'Deep crimson cover with champagne gold accents for formal annual reviews' },
  clean: { label: 'Nordic Gray', desc: 'Architectural monochrome grid with emerald highlights for technical specs' },
  warm: { label: 'Warm Paper', desc: 'Terracotta and warm parchment typography for reading decks and creative pitches' },
});

export function translateThemeLabel(id, fallback) {
  if (!isEn()) return fallback || id;
  return THEME_EN[id]?.label || fallback || id;
}

export function translateThemeDesc(id, fallback) {
  if (!isEn()) return fallback || '';
  return THEME_EN[id]?.desc || fallback || '';
}

const MODEL_EN = Object.freeze({
  'qwen3.5-4b': { label: 'Qwen3.5-4B (Basic · 4B Primary)', blurb: 'Default local vision & office model · supports v1.0 4B Computer-Use & File-Ops LoRAs' },
  'qwen3.5-4b-pruned': { label: 'Qwen3.5-4B-Pruned (Basic · Pruned)', blurb: 'Pruned 4B build (28-layer hybrid attention pruning) for faster inference and smaller footprint' },
  'qwen3.5-4b-fused': { label: 'Qwen3.5-4B-Fused-IQ3_XS (Basic · 2.00 GB Fused)', blurb: '28-layer pruned + native Computer-Use/File-Ops fused + imatrix IQ3_XS + Q8_0 mmproj (2.00 GB, 100% gate)' },
  'qwen3.5-9b': { label: 'Qwen3.5-9B (Advanced · 9B Flagship)', blurb: 'On-demand flagship model for 16 GB+ systems: deep document reasoning & cross-process Computer Use' },
  'qwen3.5-9b-pruned': { label: 'Qwen3.5-9B-Pruned (Advanced · Pruned)', blurb: 'Pruned 9B build retaining high reasoning accuracy with substantially lower VRAM usage' },
  'qwen3.5-9b-fused': { label: 'Qwen3.5-9B-Fused-IQ3_XS (Advanced · 3.89 GB Fused)', blurb: '28-layer pruned + native Computer-Use/File-Ops fused + imatrix IQ3_XS + Q8_0 mmproj (3.89 GB, 98.44% gate)' },
  'qwen2.5-vl-3b': { label: 'Qwen2.5-VL-3B (Lightweight Vision)', blurb: 'On-demand lightweight vision model for 8 GB laptops with GUI grounding' },
  'ui-tars-1.5-7b': { label: 'UI-TARS-1.5-7B (Computer Use Specialist)', blurb: 'Open-source desktop GUI grounding & multi-step Computer Use model' },
  'qwen2.5-vl-7b': { label: 'Qwen2.5-VL-7B (High-Precision Vision)', blurb: 'High-precision document OCR, complex chart understanding, and visual QA' },
  'rmbg-1.4': { label: 'RMBG-1.4 (Background Removal)', blurb: 'Salient object matting to lossless transparent PNG (~176 MB ONNX)' },
  'realesrgan-x4': { label: 'Real-ESRGAN x4 (Super-Resolution)', blurb: 'Tiled 4× local image upscaling without memory spikes (~64 MB ONNX)' },
  'lama-inpaint': { label: 'LaMa Inpaint (De-watermark)', blurb: 'Mask-guided object & watermark removal with feathered compositing (~208 MB ONNX)' },
});

export function translateModelLabel(id, fallback) {
  if (!isEn()) return fallback || id;
  return MODEL_EN[id]?.label || fallback || id;
}

export function translateModelBlurb(id, fallback) {
  if (!isEn()) return fallback || '';
  return MODEL_EN[id]?.blurb || fallback || '';
}

const SOURCE_EN = Object.freeze({
  huggingface: 'Hugging Face',
  hfmirror: 'hf-mirror (CN Mirror)',
  modelscope: 'ModelScope',
});

export function translateSourceLabel(id, fallback) {
  if (!isEn()) return fallback || id;
  return SOURCE_EN[id] || fallback || id;
}

const SKILL_EN = Object.freeze({
  'auto-archiver': {
    name: 'Active File Classifier & Auto-Archive',
    description: 'Detects active Office/PDF/editor files and archives them after close with 8s countdown and 1-click Undo.',
  },
  'file-organizer': {
    name: 'Smart File Organizer',
    description: 'Classifies selected files across 4 modes (Category, Project, Date, Custom) with collision-safe moves and Undo.',
  },
  'image-studio': {
    name: 'Local AI Image Studio',
    description: 'Offline ONNX cutout (RMBG-1.4), 4× upscale (Real-ESRGAN), inpaint (LaMa), and 4-stage RGBA editing.',
  },
  'office-docs': {
    name: 'Deterministic Office Engine',
    description: 'Generates 8-theme native OOXML PPTX, styled Word, PDF merge/split, and formula XLSX completely offline.',
  },
  'process-interact': {
    name: 'Layer Recognition & Computer Use',
    description: 'Identifies occluded windows in Z-order and runs UIA/SendInput workflows with visual preview and 24px kill-switch.',
  },
  'vision-grounding': {
    name: 'Vision Grounding & Dual Cursor',
    description: 'Multimodal visual QA & OCR on pinned @1/@2 crops with non-intrusive secondary AI cursor grounding.',
  },
});

export function translateSkillMeta(skill) {
  if (!isEn() || !skill) return { name: skill?.name || '', description: skill?.description || '' };
  const en = SKILL_EN[skill.id];
  return {
    name: skill.name_en || en?.name || skill.name || skill.id,
    description: skill.description_en || en?.description || skill.description || '',
  };
}

const DIFF_TAG_EN = Object.freeze({
  '金额变更': 'Amount',
  '金额变动': 'Amount Change',
  '数值突变': 'Numeric Jump',
  '百分比变化': 'Percentage Shift',
  '数值变动': 'Numeric Change',
  '比例/违约金': 'Penalty / %',
  '期限/日期': 'Deadline / Term',
  '日期/期限变动': 'Deadline / Date',
  '周期压缩': 'Timeline Shortened',
  '周期延长': 'Timeline Extended',
  '主体/签章': 'Parties',
  '责任主体翻转': 'Party Reversal',
  '责任/义务反转': 'Obligation Flip',
  '违约/责任': 'Liability',
  '争议/管辖': 'Arbitration',
  '关键条款新增': 'Key Clause Added',
  '关键条款删除': 'Key Clause Removed',
  '新增条款': 'Added Clause',
  '删除条款': 'Removed Clause',
  '条款新增': 'Clause Added',
  '条款删除': 'Clause Removed',
  '实质改写': 'Substantial Rewrite',
  '格式/标点调整': 'Formatting',
  '措辞微调': 'Wording',
});

export function translateDiffTag(tag) {
  const s = String(tag ?? '').trim();
  if (!isEn() || !s) return s;
  return DIFF_TAG_EN[s] || s;
}

/** Translate common backend status/summary/error/audit messages when UI is in English. */
export function translateBackendText(raw) {
  const s = String(raw ?? '');
  if (!isEn() || !s) return s;

  // Known exact / prefix matches from deterministic backend services
  if (/已选择本地\s+(.+)/.test(s)) return s.replace(/已选择本地\s+/, 'Selected local ');
  if (s === '未修改（原图）' || s === '原图' || s === '原图（未添加处理步骤）') return 'Original (no edits applied)';
  if (s.includes('本地 RGBA 引擎') || s.includes('预生成 ONNX')) return 'Local RGBA Engine';
  if (s.includes('当前修改未产生有效变更')) return 'Already in target state — no blueprint change needed.';
  if (s.includes('未识别到可执行的修改指令')) return 'Could not parse an actionable edit instruction. Try specifying a slide, layout, or theme.';
  if (s.includes('缺少目标进程窗口边界')) return 'Missing target process window bounds for coordinate mapping.';
  if (s.includes('请先框选窗口或识别进程图层')) return 'Select a window region or identify a process layer first.';
  if (s.includes('用户按下 Esc 紧急中止') || s.includes('已按 Esc 紧急停止 Computer Use')) return 'Emergency-stopped Computer Use via Esc.';
  if (s.includes('检测到物理移鼠') || s.includes('物理移动鼠标')) return 'Emergency-stopped due to physical mouse movement.';
  if (s.includes('未找到该工作流') || s.includes('该交互工作流不存在或已失效')) return 'Workflow not found or step token expired.';
  if (s.includes('无法切换目标窗口图层')) return 'Failed to switch target window layer.';
  if (s.includes('目标窗口未能切换到前台') || s.includes('无法将目标窗口置前')) return 'Could not bring target window to front (may be elevated/UAC).';
  if (s.includes('已撤销上一步表格操作')) return 'Undid last sheet transform.';
  if (s.includes('没有可撤销的历史步骤') || s.includes('没有可撤销的表格')) return 'No sheet history steps to undo.';
  if (s.includes('框内没有找到可确认的文件')) return 'No verifiable files found in selection. Drag over file icons and names.';
  if (s.includes('请重新按 F8 后框选文件')) return 'Press F8 again and drag over files to select.';

  // Translate common Chinese fragments in pipeline summaries, audit items, diff reasons, KPIs, and deck headings
  let out = s
    .replace(/已整理\s*(\d+)\s*个文件/g, 'Organized $1 files')
    .replace(/已撤回\s*(\d+)\s*个文件/g, 'Restored $1 files')
    .replace(/已导出\s*PPTX[：:]\s*(\d+)\s*页/g, 'Exported PPTX: $1 slides')
    .replace(/已导出公式工作簿[（(](\d+)\s*个公式[)）]/g, 'Exported formula workbook ($1 formulas)')
    .replace(/已导出红线差异报告/g, 'Exported redline diff report')
    .replace(/已导出\s*PNG\s*成片/g, 'Exported PNG image')
    .replace(/已保存可复用技能[：:]\s*/g, 'Saved reusable skill: ')
    .replace(/已自动归档/g, 'Auto-archived ')
    .replace(/内容目录/g, 'Agenda')
    .replace(/核心数据指标总览/g, 'Key Metrics Overview')
    .replace(/数据可视化分析/g, 'Data Visualization')
    .replace(/感谢聆听/g, 'Thank You')
    .replace(/核心结论/g, 'Key Takeaways')
    .replace(/执行概览/g, 'Executive Summary')
    .replace(/最大增幅/g, 'Top Gain')
    .replace(/最大降幅/g, 'Largest Drop')
    .replace(/最大值/g, 'Max')
    .replace(/最小值/g, 'Min')
    .replace(/中位数/g, 'Median')
    .replace(/合计/g, 'Total')
    .replace(/均值/g, 'Average')
    .replace(/责任主体发生变更（([^）]*)），可能直接转移合同义务与风险/g, 'Contracting party changed ($1) — shifts obligations & liability')
    .replace(/涉及金额变动（([^）]*)），需重点核对财务影响/g, 'Monetary amount changed ($1) — verify financial impact')
    .replace(/比例\/费率变动（([^）]*)），且涉及核心法律条款/g, 'Rate/percentage changed ($1) in a core legal clause')
    .replace(/比例\/费率变动（([^）]*)）/g, 'Rate/percentage changed ($1)')
    .replace(/条款约束\/免责极性变化（([^）]*)）/g, 'Obligation/liability polarity flipped ($1)')
    .replace(/整段删除涉及「([^」]*)」的关键法务条款/g, 'Removed key legal clause involving "$1"')
    .replace(/新增涉及「([^」]*)」的关键法务条款/g, 'Added key legal clause involving "$1"')
    .replace(/交付\/履行期限变更（([^）]*)）/g, 'Delivery/payment timeline changed ($1)')
    .replace(/关键日期节点变更（([^）]*)）/g, 'Key date milestone changed ($1)')
    .replace(/条款数值调整（([^）]*)）/g, 'Clause numeric parameter changed ($1)')
    .replace(/新增实质性条款内容（(\d+)\s*字），建议复核/g, 'Added substantive clause ($1 chars) — review recommended')
    .replace(/删除实质性条款内容（(\d+)\s*字），建议复核/g, 'Removed substantive clause ($1 chars) — review recommended')
    .replace(/条款文字改动幅度较大（超过 55%），建议人工核对语义/g, 'Substantial clause rewrite (>55% changed) — manual review advised')
    .replace(/仅标点符号或空白格式调整，未改变实质语义/g, 'Punctuation/whitespace formatting tweak only')
    .replace(/措辞或表达微调，未检测到金额、日期或责任主体变化/g, 'Minor wording edit — no amount, deadline, or party change detected')
    .replace(/高风险条款/g, 'High-risk clause')
    .replace(/中风险条款/g, 'Medium-risk clause')
    .replace(/低风险微调/g, 'Minor wording edit')
    .replace(/涉及金额或数字变更/g, 'Monetary or numeric figure changed')
    .replace(/涉及比例、税率或违约金变更/g, 'Percentage, rate, or liquidated damages changed')
    .replace(/涉及付款周期、截止日期或履行期限变更/g, 'Payment cycle, deadline, or term changed')
    .replace(/涉及签约主体、甲乙方或归属主体变更/g, 'Contracting party or entity changed')
    .replace(/涉及违约责任、赔偿或争议仲裁条款变更/g, 'Liability, indemnity, or arbitration clause changed')
    .replace(/仅措辞或格式调整/g, 'Minor wording or formatting adjustment')
    .replace(/新增条款/g, 'New clause added')
    .replace(/删除条款/g, 'Clause removed')
    .replace(/条款内容修改/g, 'Clause modified')
    .replace(/AI\s*抠图/g, 'AI Cutout')
    .replace(/超分\s*4[×x]/g, 'Upscale 4×')
    .replace(/去水印/g, 'De-watermark')
    .replace(/提亮/g, 'Brighten')
    .replace(/锐化/g, 'Sharpen')
    .replace(/圆角/g, 'Round Corners')
    .replace(/裁剪/g, 'Crop')
    .replace(/背景合成/g, 'Background Composite')
    .replace(/换底/g, 'Background')
    .replace(/第\s*(\d+)\s*页/g, 'Slide $1')
    .replace(/要点过多，建议精简或拆分/g, 'Too many bullets — condense or split slide')
    .replace(/正文偏长，建议提炼关键短句/g, 'Copy is dense — tighten bullet points')
    .replace(/连续使用相同版式，建议切换视觉布局/g, 'Consecutive identical layouts — vary visual rhythm')
    .replace(/建议补充\s*KPI\s*核心指标墙/g, 'Add a KPI summary wall for key figures')
    .replace(/建议补充结尾致谢页/g, 'Add a closing summary slide')
    .replace(/建议补充来源引用标注/g, 'Add source provenance badges')
    .replace(/已生成整理方案/g, 'Organization plan ready')
    .replace(/联网模型/g, 'Cloud Model')
    .replace(/本地模型/g, 'Local Model')
    .replace(/本机离线/g, 'Local Offline')
    .replace(/无\s*→/g, 'none →')
    .replace(/→\s*无/g, '→ none')
    .replace(/；/g, '; ')
    .replace(/、/g, ', ');

  for (const [zh, en] of Object.entries(CATEGORY_EN_MAP)) {
    if (out.includes(zh)) out = out.split(zh).join(en);
  }
  return out;
}

// ------------------------------------------------------------------ Static DOM Localization

const savedZhText = new WeakMap();
const savedZhAttrs = new WeakMap();

function rememberText(node) {
  if (!savedZhText.has(node)) savedZhText.set(node, node.textContent);
  return savedZhText.get(node);
}

function setText(elOrSel, enText) {
  const node = typeof elOrSel === 'string' ? document.querySelector(elOrSel) : elOrSel;
  if (!node) return;
  const zh = rememberText(node);
  node.textContent = isEn() ? enText : zh;
}

function setAttr(elOrSel, attr, enVal) {
  const node = typeof elOrSel === 'string' ? document.querySelector(elOrSel) : elOrSel;
  if (!node) return;
  let map = savedZhAttrs.get(node);
  if (!map) {
    map = new Map();
    savedZhAttrs.set(node, map);
  }
  if (!map.has(attr)) map.set(attr, node.getAttribute(attr) ?? '');
  const zh = map.get(attr);
  node.setAttribute(attr, isEn() ? enVal : zh);
}

function setLeadingTextNode(parentEl, enText) {
  const node = typeof parentEl === 'string' ? document.querySelector(parentEl) : parentEl;
  if (!node) return;
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE && child.textContent.trim()) {
      const zh = rememberText(child);
      child.textContent = isEn() ? enText : zh;
      return;
    }
  }
}

function setTrailingTextNode(parentEl, enText) {
  const node = typeof parentEl === 'string' ? document.querySelector(parentEl) : parentEl;
  if (!node) return;
  for (let i = node.childNodes.length - 1; i >= 0; i--) {
    const child = node.childNodes[i];
    if (child.nodeType === Node.TEXT_NODE && child.textContent.trim()) {
      const zh = rememberText(child);
      child.textContent = isEn() ? enText : zh;
      return;
    }
  }
}

function setSelectOptionsEn(selectId, map) {
  const sel = document.getElementById(selectId);
  if (!sel) return;
  for (const opt of sel.options) {
    if (Object.prototype.hasOwnProperty.call(map, opt.value)) {
      setText(opt, map[opt.value]);
    }
  }
}

/** Localize all static chrome in overlay.html without touching raw source HTML or violating CSP. */
export function applyOverlayStaticI18n() {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = getLang();
  document.title = t('指点', 'ZhiDian v1.0');

  setText('#askhead .assistant-title b', 'ZhiDian v1.0');
  setText('#compactmode', 'Layers · Smart Organize · AI Image Studio');
  setAttr('#modelhud', 'title', 'Switch installed local model');
  setText('#studioback', '← Back');
  setAttr('#askclose', 'title', 'Exit pointing (Esc)');
  setAttr('#askclose', 'aria-label', 'Exit pointing');
  setText('#selectionhint', 'Drag over desktop file icons or any window area to identify process layers');
  setText('#quicklabel', 'Quick Start');
  setText('#quicknote', 'Or type any instruction below');
  setText('label[for="q"]', 'Enter your instruction');
  setAttr('#q', 'placeholder', 'e.g. Organize these files / Click Save / Remove background');
  setText('#inputhint', 'Enter to send · Shift+Enter for newline');
  setText('#qmatchclip', 'Match Clipboard');
  setAttr('#qmatchclip', 'title', 'Match a clipboard crop against the desktop to identify its owning process');
  setLeadingTextNode('#qsend', 'Send ');
  setAttr('#qsend', 'title', 'Send (Enter)');
  setText('#quickadvanced > summary', 'Advanced');
  setText('#asksettings', 'Open Full Settings');
  setAttr('#inputmodes', 'aria-label', 'Target mode');
  setText('#contextmode', 'Files / Organize');
  setText('#screenmode', 'Vision / Computer Use');
  setText('#asktools [data-qact="copy"]', 'Copy Crop');
  setAttr('#asktools [data-qact="copy"]', 'title', 'Copy crop to clipboard (Ctrl+C)');
  setText('#asktools [data-qact="save"]', 'Save PNG');
  setAttr('#asktools [data-qact="save"]', 'title', 'Save crop as PNG (Ctrl+S)');
  setText('#asktools [data-qact="ocr"]', 'Extract Text');
  setAttr('#asktools [data-qact="ocr"]', 'title', 'Run OCR on crop and copy text');
  setText('#asktools [data-scope="-1"]', 'Scope −');
  setAttr('#asktools [data-scope="-1"]', 'title', 'Shrink snap scope ([)');
  setAttr('#asktools [data-scope="1"]', 'title', 'Expand snap scope (])');

  setText('#bscripted', 'Rehearsal');
  setText('#bstop', 'Stop');
  setText('#bcopy', 'Copy');
  setAttr('#bcopy', 'title', 'Copy answer');
  setAttr('#bclose', 'title', 'Close');
  setText('#snapshot > p', 'This screen area changed after pinning, so marks are shown on the captured snapshot instead of the live screen.');
  setText('#act .eyebrow', 'Actions for selection');
  setAttr('#actclose', 'title', 'Close');
  setAttr('#actpill', 'title', 'ZhiDian: actions for selection');
  setAttr('#dock .brand', 'title', 'ZhiDian');
  setText('#dclear', 'Clear');
  setAttr('#dclear', 'title', 'Release all pinned referents');
}

/** Localize all static chrome in settings.html without touching raw source HTML or violating CSP. */
export function applySettingsStaticI18n() {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = getLang();
  document.title = t('指点 设置', 'ZhiDian Settings');

  setText('.page-header h1', 'ZhiDian v1.0');
  setText('.page-header p', 'F8 Layer Recognition · Smart File Organizer · Auto-Archive · AI Image Studio');
  setText('label[for="uilang"] .lang-lbl', 'Interface Language');
  setSelectOptionsEn('uilang', { 'zh-CN': 'Chinese (ZH)', en: 'English' });

  const labelOf = (id) => document.getElementById(id)?.closest('label') || null;

  // Basic settings
  setText('.basic-settings .check b', 'Auto-archive documents after closing');
  setText('.basic-settings .check small', 'Archives closed documents after an 8s countdown with 1-click Undo (off by default).');
  setLeadingTextNode('#try', 'Press F8 to Select Files / Identify Layer ');
  setText('#advancedSettings > summary', 'Advanced Settings');
  setAttr('.advanced-nav', 'aria-label', 'Advanced Settings Sections');

  // Nav tabs
  const navEn = {
    local: 'Local Models',
    'image-models': 'Image Models',
    archive: 'Auto-Archive',
    skills: 'Skills',
    options: 'Workflow',
    cloud: 'API',
    hotkeys: 'Hotkeys',
    mcp: 'MCP',
  };
  for (const btn of document.querySelectorAll('.advanced-nav .nav-item')) {
    const key = btn.dataset.section;
    if (navEn[key]) setText(btn, navEn[key]);
  }

  // sec-local
  setLeadingTextNode('#sec-local h2', 'Local Vision & Computer Use ');
  setText('#sec-local > p.note', 'Supports Qwen3.5-4B (Basic), Qwen3.5-9B (Advanced), zero-LoRA fused single-file builds (4B-Fused / 9B-Fused), and on-demand UI-TARS-1.5-7B / Qwen2.5-VL.');
  setLeadingTextNode('label[for="modelchoice"]', 'Active Model');
  setText('#sec-local .connection-card:nth-of-type(1) h3', 'Computer Use Safety Boundaries');
  setLeadingTextNode(labelOf('cumode'), 'Interaction Mode');
  setSelectOptionsEn('cumode', {
    confirm: 'Step-by-step visual preview confirm (Recommended · AI cursor shows target first)',
    autonomous: 'Bounded autonomous loop (Esc & 24px mouse movement kill-switch)',
  });
  setLeadingTextNode(labelOf('cumaxsteps'), 'Max Autonomous Steps ');
  setTrailingTextNode(labelOf('cupreferuia'), ' Prefer Windows UIA / Office COM; fall back to bounded SendInput only when needed');

  setText('#localdirheading', 'Models & Runtime Directory');
  setText('#localdirhelp', 'Local models, mmproj projectors, llama.cpp runtime, LoRA adapters, and ONNX image models are stored here.');
  setLeadingTextNode('label[for="localdir"]', 'Install Directory');
  setAttr('#localdir', 'placeholder', 'Choose a folder or enter full path');
  setText('#choosedir', 'Browse…');
  setText('#savedir', 'Save Directory');
  setText('#resetdir', 'Reset Default');
  setText('#opendir', 'Open Folder');
  setText('#localdirnote', 'Takes effect immediately without moving existing files. Place 4B/9B pruned, fused, or LoRA GGUF files in models/ to auto-load.');

  setText('#downloadheading', 'Download Vision / Computer Use Models');
  setText('#modeldownloads > p.note', 'All remote weights are pinned to verified commits with SHA-256 checksums.');
  setLeadingTextNode('label[for="downloadmodel"]', 'Model to Download');
  setLeadingTextNode(labelOf('source'), 'Download Source');
  setText('#cancel', 'Cancel');
  setText('#modeldownloads details > summary', 'Download Mirror (Optional)');
  setLeadingTextNode(labelOf('ghmirror'), 'GitHub Acceleration Prefix (Runtime)');
  setAttr('#ghmirror', 'placeholder', 'Leave empty for direct github.com');

  setText('#adv > summary', 'Connect External Local Server · Ollama / LM Studio');
  setTrailingTextNode(labelOf('external'), ' Use external local server instead of bundled llama.cpp');
  setLeadingTextNode(labelOf('localpreset'), 'Local Preset');
  setSelectOptionsEn('localpreset', {
    ollama: 'Ollama · Port 11434',
    lmstudio: 'LM Studio · Port 1234',
    custom: 'Custom OpenAI-Compatible Server',
  });
  setLeadingTextNode(labelOf('extvision'), 'Vision Support');
  setSelectOptionsEn('extvision', {
    auto: 'Auto-detect (try vision if unknown)',
    vision: 'Vision-capable model',
    text: 'Text-only model',
  });
  setLeadingTextNode(labelOf('exturl'), 'Base URL ');
  setLeadingTextNode(labelOf('extmodel'), 'Model Name ');
  setAttr('#extmodel', 'placeholder', 'Model name served by endpoint');
  setText('#probe', 'List Models');
  setLeadingTextNode(labelOf('extmodels'), 'Available Models');

  // sec-image-models
  setText('#sec-image-models h2', 'Local ONNX Image Models');
  setText('#sec-image-models > p.note', 'Lightweight local ONNX models (CPU / DirectML / CoreML, 44–208 MB each) for offline cutout, 4× upscaling, and watermark removal.');
  setLeadingTextNode(labelOf('imgsource'), 'Download Source');
  setSelectOptionsEn('imgsource', {
    huggingface: 'Hugging Face',
    hfmirror: 'hf-mirror (CN Mirror)',
    modelscope: 'ModelScope',
  });

  // sec-archive
  setLeadingTextNode('#sec-archive h2', 'Active File Classifier & Auto-Archive ');
  setText('#sec-archive > p.note', 'Tracks open Office, PDF, and editor files while ignoring temp/lock files. When enabled, prompts an 8s countdown after close with 1-click Undo.');
  setTrailingTextNode(labelOf('archiveenabled'), ' Enable close-triggered auto-archive (off by default; active document detection stays read-only)');
  setLeadingTextNode(labelOf('archiveroot'), 'Archive Root Directory ');
  setAttr('#archiveroot', 'placeholder', 'Default: Documents/ZhiDian-Archive');
  setText('#archivepickdir', 'Browse…');
  setLeadingTextNode(labelOf('archivecountdown'), 'Countdown (sec) ');
  setLeadingTextNode(labelOf('archiveignored'), 'Ignored Apps (comma-separated) ');
  setAttr('#archiveignored', 'placeholder', 'e.g. Code, notepad');
  setText('#sec-archive .connection-card:nth-of-type(2) h3', 'Currently Active Documents');
  setText('#sec-archive .connection-card:nth-of-type(3) h3', 'Recent Archive History (1-Click Undo)');

  // sec-skills
  setText('#sec-skills h2', 'Modular Skills Registry');
  setText('#sec-skills > p.note', 'Standard skills/<id>/SKILL.md + skill.json packages exposed to the local agent, overlay actions, and MCP server.');

  // sec-cloud
  setLeadingTextNode('#sec-cloud h2', 'API Connections ');
  setText('#sec-cloud > p.note', 'Optional cloud model connections with separate saved keys. Target host and sent payloads are always disclosed before sending.');
  setText('#sec-cloud .profile-toolbar h3', 'Saved Connections');
  setText('#sec-cloud .profile-toolbar .note', 'Keys are stored per profile and never overwrite each other.');
  setText('#cnew', '+ New Connection');
  setText('#sec-cloud .connection-head .note', 'Auto-saved');
  setLeadingTextNode(labelOf('cpreset'), 'Provider Preset');
  setLeadingTextNode(labelOf('cvision'), 'Vision Support');
  setSelectOptionsEn('cvision', { auto: 'Auto / Unspecified', vision: 'Vision', text: 'Text-only' });
  setLeadingTextNode(labelOf('cprovider'), 'API Protocol');
  setLeadingTextNode(labelOf('cmodel'), 'Model ');
  setLeadingTextNode('#ceffortbox', 'Reasoning Effort');
  setSelectOptionsEn('ceffort', { low: 'Fast (Default)', medium: 'Balanced', high: 'Thorough (Slower)' });
  setLeadingTextNode(labelOf('curl'), 'Base URL ');
  setLeadingTextNode(labelOf('cmodelselect'), 'Available Models');
  setText('#cdiscover', 'List Models');
  setLeadingTextNode(labelOf('ckey'), 'API Key ');
  setText('#cksave', 'Save Key');
  setText('#ckdel', 'Delete');
  setText('#ctest', 'Test Connection');
  setTrailingTextNode(labelOf('cenabled'), ' Enable cloud fallback: show "Re-ask with Cloud" button in answers');
  setTrailingTextNode(labelOf('cdefault'), ' Use cloud model by default (unchecked: only send when explicitly clicked)');
  setTrailingTextNode(labelOf('cweb'), ' Allow web search during replies (Claude only)');
  setLeadingTextNode(labelOf('cprofilename'), 'Profile Name');
  setAttr('#cprofilename', 'placeholder', 'e.g. My DeepSeek / Corporate Gateway');
  setText('#cprofilesave', 'Save As Profile');

  // sec-hotkeys
  setText('#sec-hotkeys h2', 'Hotkeys');
  setLeadingTextNode(labelOf('hk1'), 'Start / Exit Pointing ');
  setAttr('#hk1', 'title', 'Click and press any shortcut to record');
  setLeadingTextNode(labelOf('hk2'), 'Alternate ');
  setAttr('#hk2', 'title', 'Click and press any shortcut to record');
  setText('#hksave', 'Save');
  setText('#sec-hotkeys > p.note', 'Click an input and press your key combination to record (Backspace clears, Esc cancels). Pointing mode: left-click captures, drag selects region, right-click outside panel or Esc cancels (right-click inside inputs preserves Copy/Paste), wheel or [ ] adjusts scope, Ctrl+C copies.');

  // sec-permission
  setLeadingTextNode('#sec-permission h2', 'Screen Recording Permission ');
  setText('#sec-permission > p.note', 'macOS requires Screen Recording permission to capture pinned regions. Captures happen only when you invoke the hotkey and stay 100% local.');
  setText('#openperm', 'Open System Settings');

  // sec-options
  setText('#sec-options h2', 'Workflow & Document Style');
  setLeadingTextNode(labelOf('doctemplate'), 'Export Theme');
  setTrailingTextNode(labelOf('pointback'), ' Point secondary AI cursor back at referenced screen elements');
  setTrailingTextNode(labelOf('naturalwheel'), ' Invert scroll wheel snap direction (for natural trackpad scrolling)');
  setTrailingTextNode(labelOf('wiggle'), ' Shake cursor horizontally to trigger pointing mode (off by default)');
  setTrailingTextNode(labelOf('launchlogin'), ' Launch ZhiDian at OS login');
  setTrailingTextNode(labelOf('ambient'), ' Show ambient quick actions near selected files or text (Organize, PDF, PPT, Image Studio)');
  setTrailingTextNode('#compactwrap', ' Show compact micro-pill first; expand on hover or click (Recommended)');
  setLeadingTextNode(labelOf('ignoredapps'), 'Ignore Selection In Apps (comma-separated)');
  setAttr('#ignoredapps', 'placeholder', 'e.g. Code, Cursor, Terminal, iTerm2, WindowsTerminal');
  setLeadingTextNode(labelOf('translateto'), 'Default Translation Target');
  setSelectOptionsEn('translateto', {
    auto: 'Auto (EN ↔ ZH)',
    zh: 'Chinese',
    en: 'English',
    ja: 'Japanese',
    ko: 'Korean',
    fr: 'French',
    de: 'German',
  });
  setText('#ignorechips .note', 'Quick ignore:');
  setText('#ignorechips [data-ignore*="Cursor"]', '+ Editors');
  setText('#ignorechips [data-ignore*="Terminal"]', '+ Terminals');
  setText('#dropzone .dz-text b', 'Manual File Picker (Fallback)');
  setTrailingTextNode('#dropzone .dz-text', 'Organize files, run AI cutout/upscale, merge PDFs, or draft PPT decks');
  setText('#pickfiles', 'Choose Files…');
  setText('#actclip', 'Process Clipboard Text / Image');

  // sec-mcp
  setLeadingTextNode('#sec-mcp h2', 'MCP Integration ');
  setText('#sec-mcp > p.note', 'Connect any standard MCP client (Hermes Agent, Claude Code, Cursor, VS Code) to read pinned crops, inspect process layers, query archives, and run deterministic studios.');
  setLeadingTextNode(labelOf('mcpclient'), 'Select Client');
  setText('#sec-mcp button[data-copy="mcpconfig"]', 'Copy Config');
  setText('#sec-mcp > details > summary', 'Claude Code CLI & Claude Desktop Config');
  setText('#sec-mcp button[data-copy="cmd1"]', 'Copy');
  setText('#sec-mcp > details details > summary', 'Claude Desktop Config');
  setText('#sec-mcp button[data-copy="cmd2"]', 'Copy');
  setText('#sec-mcp .hint-box', 'HTTP config includes your local loopback Bearer token. Store it only in trusted clients. This server binds strictly to 127.0.0.1.');
}
