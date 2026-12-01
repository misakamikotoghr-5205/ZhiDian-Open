// Pure browser-safe natural-language file-intent, active-document matcher & PPT template recognizer.
// Bridges screenshots of folders, Word/WPS/Excel/PPT/PDF/Editor/Photo-viewer windows, AND arbitrary
// screen-captured images directly to real OS file actions & direct pixel editing.
import { parseImageEditOps } from './image-ops.js';

const TEMPLATE_PATTERNS = [
  { id: 'tech-dark', patterns: [/暗黑|深色|黑金|科技|赛博|极客|夜空|dark|cyber|tech/i] },
  { id: 'editorial', patterns: [/杂志|期刊|画报|红白|瑞士|高级白|editorial|magazine|swiss/i] },
  { id: 'morandi', patterns: [/莫兰迪|莫兰迪绿|莫兰迪灰|鼠尾草|柔和|青灰|清雅|morandi|sage/i] },
  { id: 'aurora', patterns: [/极光|紫蓝|梦幻紫|渐变紫|紫色|aurora|violet|purple/i] },
  { id: 'executive-red', patterns: [/政务|党建|红头|中国红|典雅红|国风|红色|crimson|red/i] },
  { id: 'business', patterns: [/商务|深蓝|商务蓝|正式|蓝白|business|navy|blue/i] },
  { id: 'clean', patterns: [/极简灰|黑白|极简|简约|素雅|clean|minimal|mono/i] },
  { id: 'warm', patterns: [/暖调|暖色|米白|纸感|手帐|复古|暖纸|warm|paper|craft/i] },
];

/** Detect whether the user explicitly named one of ZhiDian's 8 document/PPT themes. */
export function parseTemplateIntent(text) {
  const s = String(text ?? '').trim();
  if (!s) return null;
  for (const item of TEMPLATE_PATTERNS) {
    if (item.patterns.some((re) => re.test(s))) return item.id;
  }
  return null;
}

const FOLDER_APP_RE = /^(explorer|explorer\.exe|progman|workerw|shelldll_defview|desktop|finder|nautilus|dolphin|thunar|nemo|files)$/i;
const DOC_OR_MEDIA_APP_RE = /^(winword|word|wps|excel|et|powerpnt|powerpoint|wpp|acrobat|acrord32|foxitpdfreader|foxitreader|sumatrapdf|notepad|notepad\+\+|code|obsidian|typora|soffice|libreoffice|swriter|scalc|simpress|photos|microsoft\.photos|applicationframehost|i_view64|i_view32|irfanview|honeyview|xnview|xnviewmp|mspaint|photoshop|gimp|preview)(\.exe)?$/i;

/** Check whether a resolved OS window layer / snapshot represents a file folder or Desktop surface. */
export function isFolderLayer(layerOrSnapshot) {
  if (!layerOrSnapshot) return false;
  const app = String(layerOrSnapshot.app ?? layerOrSnapshot.primary?.app ?? '').trim();
  if (FOLDER_APP_RE.test(app)) return true;
  if (layerOrSnapshot.fileSurface?.kind === 'explorer' || layerOrSnapshot.fileSurface?.kind === 'desktop') return true;
  return false;
}

/** Check whether a resolved OS window layer / snapshot belongs to a folder, Office/PDF/Editor, or Image Viewer. */
export function isDocumentOrMediaLayer(layerOrSnapshot) {
  if (!layerOrSnapshot) return false;
  if (isFolderLayer(layerOrSnapshot)) return true;
  const app = String(layerOrSnapshot.app ?? layerOrSnapshot.primary?.app ?? '').trim();
  return DOC_OR_MEDIA_APP_RE.test(app);
}

function normalizeAppFamily(appName) {
  const s = String(appName ?? '').trim().toLowerCase().replace(/\.exe$/i, '');
  if (!s) return '';
  if (s === 'winword' || s === 'word' || s === 'swriter') return 'word';
  if (s === 'excel' || s === 'scalc') return 'excel';
  if (s === 'powerpnt' || s === 'powerpoint' || s === 'simpress') return 'ppt';
  if (s === 'wps' || s === 'et' || s === 'wpp') return s;
  if (['acrobat', 'acrord32', 'foxitpdfreader', 'foxitreader', 'sumatrapdf'].includes(s)) return 'pdf';
  if (['photos', 'microsoft.photos', 'applicationframehost', 'i_view64', 'i_view32', 'irfanview', 'honeyview', 'xnview', 'xnviewmp', 'mspaint', 'photoshop', 'gimp', 'preview'].includes(s)) return 'image';
  return s;
}

function baseNameOf(filePath) {
  const parts = String(filePath ?? '').split(/[/\\]/);
  return parts[parts.length - 1] || '';
}

function stemOf(name) {
  return String(name ?? '').replace(/\.[^.]+$/, '');
}

/**
 * Match a resolved window layer (e.g. WINWORD, WPS, Acrobat, Photos, VS Code) to real currently open
 * local file path(s) reported by ActiveFileMonitor.
 */
export function matchActiveFilesForLayer(target, activeList = []) {
  const primary = target?.primary ?? target;
  if (!primary || !Array.isArray(activeList) || !activeList.length) return [];
  const targetPid = Number(primary.pid) || 0;
  const targetFamily = normalizeAppFamily(primary.app);
  const titleLower = String(primary.title ?? '').toLowerCase();

  // 1. Exact PID match (preferred whenever the process exposes its own PID)
  const byPid = targetPid > 0 ? activeList.filter((item) => Number(item.pid) === targetPid && item.path) : [];
  if (byPid.length === 1) return [byPid[0].path];
  if (byPid.length > 1 && titleLower) {
    const titleHit = byPid.filter((item) => {
      const bn = baseNameOf(item.path).toLowerCase();
      const st = stemOf(bn);
      return (bn && titleLower.includes(bn)) || (st.length >= 2 && titleLower.includes(st));
    });
    if (titleHit.length) return [...new Set(titleHit.map((x) => x.path))];
  }

  // 2. Same app family (handles Office COM where ActiveFileMonitor sets pid=0 or shared multi-window apps)
  const byApp = targetFamily
    ? activeList.filter((item) => item.path && normalizeAppFamily(item.app) === targetFamily)
    : [];
  if (byApp.length) {
    if (titleLower) {
      const titleHit = byApp.filter((item) => {
        const bn = baseNameOf(item.path).toLowerCase();
        const st = stemOf(bn);
        return (bn && titleLower.includes(bn)) || (st.length >= 2 && titleLower.includes(st));
      });
      if (titleHit.length) return [...new Set(titleHit.map((x) => x.path))];
    }
    if (byApp.length === 1) return [byApp[0].path];
  }

  // 3. Fallback: window title contains the exact filename of an actively open document
  if (titleLower) {
    const exactTitleHit = activeList.filter((item) => {
      if (!item.path) return false;
      const bn = baseNameOf(item.path).toLowerCase();
      return bn.length >= 4 && titleLower.includes(bn);
    });
    if (exactTitleHit.length) return [...new Set(exactTitleHit.map((x) => x.path))];
  }

  return [];
}

function extractWatermarkRegion(text) {
  if (/右上/.test(text)) return 'top-right';
  if (/左下/.test(text)) return 'bottom-left';
  if (/左上/.test(text)) return 'top-left';
  if (/中间|中央|居中/.test(text)) return 'center';
  if (/右下/.test(text)) return 'bottom-right';
  return undefined;
}

function extractPageRange(text) {
  const m = /第?\s*(\d+\s*[-~—到至]\s*\d+|\d+(?:\s*[,，、]\s*\d+)+|\d+)\s*页/.exec(text);
  if (m) return m[1].replace(/[到至~—]/g, '-').replace(/\s+/g, '');
  const firstN = /前\s*(\d+)\s*页/.exec(text);
  if (firstN) return `1-${firstN[1]}`;
  return undefined;
}

function extractPdfRotation(text) {
  if (/180/.test(text)) return '180';
  if (/逆时针|向左|左转|270/.test(text)) return '270';
  return '90';
}

const DIRECT_INTENTS = [
  {
    actionId: 'files.pptx',
    label: '做成 PPT',
    autoExecute: true,
    usesTemplate: true,
    supportsStudio: true,
    patterns: [
      /(?:做成|生成|转成|转为|制作|做个|做一份|做一个|导出为?|变成)\s*[^，。！？\n]{0,18}(?:ppt|pptx|幻灯片|演示文稿|演示|课件|汇报稿)/i,
      /(?:ppt|pptx|幻灯片|演示文稿).{0,10}(?:做出来|生成|制作|导出)/i,
      /\b(?:make|create|generate|convert\s+to|export\s+as)\b.{0,24}\b(?:ppt|pptx|slides?|deck|presentation)\b/i,
    ],
  },
  {
    actionId: 'pdf.word',
    label: 'PDF 转 Word',
    autoExecute: true,
    patterns: [
      /(?:pdf\s*转\s*(?:word|docx)|(?:转成|转为|导出为?|变成)\s*(?:word|docx|文档))/i,
      /\bconvert\s+(?:pdf\s+)?to\s+(?:word|docx)\b/i,
    ],
  },
  {
    actionId: 'pdf.split',
    label: '拆成单页 PDF',
    autoExecute: true,
    patterns: [
      /(?:拆成单页|拆分\s*pdf|按页拆[分开]?|每一页拆成)/i,
      /\bsplit\s+pdf\b/i,
    ],
  },
  {
    actionId: 'pdf.extract',
    label: '提取 PDF 指定页',
    autoExecute: true,
    extractParam: extractPageRange,
    patterns: [
      /(?:提取|抽取|导出|只要|留下)\s*(?:pdf\s*)?(?:第?\s*\d+\s*[-~—到至,，、]?\s*\d*\s*页|前\s*\d+\s*页)/i,
    ],
  },
  {
    actionId: 'pdf.compress',
    label: '压缩 PDF',
    autoExecute: true,
    patterns: [
      /(?:压缩\s*pdf|把\s*pdf\s*(?:压小|变小|瘦身))/i,
      /\bcompress\s+pdf\b/i,
    ],
  },
  {
    actionId: 'pdf.images',
    label: 'PDF 导出为图片',
    autoExecute: true,
    patterns: [
      /(?:pdf\s*(?:转成?|导出为?)\s*图片|把每页导出成?图片|每页转图片)/i,
    ],
  },
  {
    actionId: 'pdf.number',
    label: '给 PDF 加页码',
    autoExecute: true,
    patterns: [
      /(?:加页码|加上页码|添加页码|编页码)/i,
    ],
  },
  {
    actionId: 'pdf.text',
    label: '提取 PDF 文字',
    autoExecute: true,
    patterns: [
      /(?:提取\s*pdf\s*文字|pdf\s*转\s*txt|导出\s*pdf\s*文本)/i,
    ],
  },
  {
    actionId: 'pdf.rotate',
    label: '旋转 PDF 页面',
    autoExecute: true,
    extractParam: extractPdfRotation,
    patterns: [
      /(?:pdf.{0,8}(?:旋转|顺时针|逆时针)|(?:旋转|顺时针|逆时针).{0,8}pdf)/i,
    ],
  },
  {
    actionId: 'files.pdf',
    label: '合并/转成 PDF',
    autoExecute: true,
    usesTemplate: true,
    patterns: [
      /(?:合并成?|合成|转成|转为|生成|导出为?|拼成|存成)\s*[^，。！？\n]{0,12}pdf/i,
      /\b(?:merge|combine|convert\s+to|export\s+as)\b.{0,20}\bpdf\b/i,
    ],
  },
  {
    actionId: 'word.markdown',
    label: 'Word 转 Markdown',
    autoExecute: true,
    patterns: [
      /(?:转成|转为|导出为?)\s*(?:markdown|md)\b/i,
    ],
  },
  {
    actionId: 'word.images',
    label: '提取 Word 里的图片',
    autoExecute: true,
    patterns: [
      /(?:提取|导出|抠出)\s*(?:word|文档|里面|其中)?(?:里的|中的|全部|所有)?图片/i,
    ],
  },
  {
    actionId: 'word.text',
    label: 'Word 导出纯文本',
    autoExecute: true,
    patterns: [
      /(?:word|文档).{0,6}(?:导出|转成?|提取)\s*(?:纯文本|txt)/i,
      /(?:导出|转成)\s*(?:纯文本|txt)/i,
    ],
  },
  {
    actionId: 'word.count',
    label: '统计文档字数',
    autoExecute: true,
    patterns: [
      /(?:统计字数|算一下多少字|一共多少字|字数统计)/i,
    ],
  },
  {
    actionId: 'word.restyle',
    label: '一键排版',
    // Explicit "一键排版"/"公文排版"/"美化排版" executes directly; bare "把当前文件排版" is NOT matched
    // so DesktopContextService's confirmation-plan flow for generic phrasing stays intact.
    autoExecute: true,
    usesTemplate: true,
    patterns: [
      /(?:一键排版|公文排版|重新排版|美化排版|word\s*排版|套用.{0,10}模板排版)/i,
    ],
  },
  {
    actionId: 'files.organize',
    label: '智能分类整理',
    autoExecute: false,
    interactivePreview: true,
    patterns: [
      /(?:自动|智能|分类|帮我|把这[些几个份]{0,2}文件?)?\s*(?:整理|归类|分类整理)(?:一下|这[些几个份]{0,2}文件?|文件夹)?/i,
      /\borganize\s+(?:these\s+)?files?\b/i,
    ],
  },
  {
    actionId: 'sheets.merge',
    label: '合并表格',
    autoExecute: true,
    patterns: [
      /(?:合并|汇总|合成)\s*[^，。！？\n]{0,8}(?:表格|excel|xlsx|csv)/i,
      /\bmerge\s+(?:sheets?|excel|xlsx|csv)\b/i,
    ],
  },
  {
    actionId: 'sheet.xlsx',
    label: '转成 Excel (XLSX)',
    autoExecute: true,
    patterns: [
      /(?:转成|转为|导出为?)\s*(?:excel|xlsx)/i,
    ],
  },
  {
    actionId: 'sheet.csv',
    label: '转成 CSV',
    autoExecute: true,
    patterns: [
      /(?:转成|转为|导出为?)\s*csv/i,
    ],
  },
  {
    actionId: 'sheet.markdown',
    label: '表格转 Markdown',
    autoExecute: true,
    patterns: [
      /(?:表格|excel|csv).{0,6}(?:转成|导出为?)\s*(?:markdown|md)/i,
    ],
  },
  {
    actionId: 'image.rmbg',
    label: 'AI 抠图去背景',
    autoExecute: true,
    allowsScreenImage: true,
    patterns: [
      /(?:一键|帮我|自动)?\s*(?:抠图|去背景|去除背景|去掉背景|变透明底|透明底)/i,
      /\b(?:remove\s+background|rmbg|cutout)\b/i,
    ],
  },
  {
    actionId: 'image.upscale',
    label: 'AI 高清超分 4×',
    autoExecute: true,
    allowsScreenImage: true,
    patterns: [
      /(?:高清放大|超分|超分辨率|变清晰|修复画质|放大\s*4\s*倍|4x\s*放大)/i,
      /\b(?:upscale|super\s*res|esrgan)\b/i,
    ],
  },
  {
    actionId: 'image.inpaint',
    label: 'AI 去水印',
    autoExecute: true,
    allowsScreenImage: true,
    extractParam: extractWatermarkRegion,
    patterns: [
      /(?:去|去除|消除|去掉|抹掉|清除)\s*[^，。！？\n]{0,8}水印/i,
      /\b(?:remove\s+watermark|inpaint)\b/i,
    ],
  },
  {
    actionId: 'images.long',
    label: '拼成长图',
    autoExecute: true,
    patterns: [
      /(?:拼成长图|合并成长图|合成长图|纵向拼接)/i,
    ],
  },
  {
    actionId: 'images.shrink',
    label: '压缩图片',
    autoExecute: true,
    allowsScreenImage: true,
    patterns: [
      /(?:压缩图片|把图片压小|图片瘦身|压缩一下这张?图)/i,
      /\bcompress\s+images?\b/i,
    ],
  },
  {
    actionId: 'image.webp',
    label: '转成 WebP',
    autoExecute: true,
    allowsScreenImage: true,
    patterns: [
      /(?:转成|转为|存成|保存为?|导出为?)\s*webp/i,
    ],
  },
  {
    actionId: 'image.jpg',
    label: '转成 JPG',
    autoExecute: true,
    allowsScreenImage: true,
    patterns: [
      /(?:转成|转为|存成|保存为?|导出为?)\s*(?:jpg|jpeg)/i,
    ],
  },
  {
    actionId: 'image.png',
    label: '转成 PNG',
    autoExecute: true,
    allowsScreenImage: true,
    patterns: [
      /(?:转成|转为|存成|保存为?|导出为?)\s*png/i,
    ],
  },
  {
    actionId: 'files.zip',
    label: '打包成 ZIP',
    autoExecute: true,
    patterns: [
      /(?:打包成?|压缩成?|打成)\s*[^，。！？\n]{0,6}(?:zip|压缩包)/i,
      /\b(?:zip|archive)\s+(?:these\s+)?files?\b/i,
    ],
  },
];

/**
 * Parse a natural-language user command into a direct executable file or image action intent.
 * Returns null if the utterance is a general visual question / non-actionable chat.
 */
export function parseDirectFileIntent(instruction, availableActions = null) {
  const text = String(instruction ?? '').trim();
  if (!text) return null;

  const hasActionVerb = /(?:做成|生成|转成|转为|合并|整理|归类|抠图|超分|去水印|打包|压缩|提取|拆分|拆成|一键排版|公文排版|美化排版|重新排版|统计字数|旋转|翻转|镜像|调亮|提亮|调暗|对比度|饱和度|黑白|灰度|复古|暖色|冷色|反色|锐化|模糊|去白边|裁剪|缩放|放大|缩小|加白边|加页码|拼成长图)/i.test(text);
  // Don't hijack pure questions like "这个ppt讲了什么" or "pdf第3页写了什么"
  if (/(?:讲了什么|说了什么|什么意思|为什么|怎么|如何|解释|总结|概括|翻译|哪里|哪行|有没有|是否正确|报错|错误)/.test(text) && !hasActionVerb) {
    return null;
  }

  const allowed = Array.isArray(availableActions) && availableActions.length > 0
    ? new Set(availableActions.map((a) => a.id))
    : null;

  const forceDirect = /(?:直接|立即|马上|一键|快速)/.test(text);

  for (const rule of DIRECT_INTENTS) {
    if (!rule.patterns.some((re) => re.test(text))) continue;
    if (allowed && !allowed.has(rule.actionId)) continue;
    const template = rule.usesTemplate ? parseTemplateIntent(text) : null;
    const param = typeof rule.extractParam === 'function' ? rule.extractParam(text) : undefined;
    const immediateOrganize = rule.actionId === 'files.organize' && /(?:直接|立即|马上)/.test(text);
    return {
      actionId: rule.actionId,
      label: rule.label,
      template,
      param,
      autoExecute: immediateOrganize ? true : Boolean(rule.autoExecute),
      interactivePreview: rule.actionId === 'files.organize' && !immediateOrganize,
      allowsScreenImage: Boolean(rule.allowsScreenImage),
      supportsStudio: Boolean(rule.supportsStudio),
      forceDirect,
    };
  }

  // Fallback: direct pixel-level image editing ("旋转90度调亮锐化", "改成黑白裁剪16:9", "去白边缩放到800宽")
  const imageOps = parseImageEditOps(text);
  if (imageOps.length > 0 && (!allowed || allowed.has('image.edit'))) {
    return {
      actionId: 'image.edit',
      label: '直接修改图片',
      template: null,
      param: text,
      autoExecute: true,
      interactivePreview: false,
      allowsScreenImage: true,
      supportsStudio: true,
      forceDirect,
    };
  }

  return null;
}
