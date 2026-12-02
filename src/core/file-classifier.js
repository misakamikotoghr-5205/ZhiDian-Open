// Intelligent hybrid file classifier (rule fast-pass + optional local LLM semantic fallback)
// shared by Box-Select Auto-Organize, Active Running File Auto-Archive, and renderer UI.
// Pure browser-safe ES module (no node:* imports).

function baseName(p) {
  const s = String(p ?? '').replace(/\\/g, '/').replace(/\/+$/, '');
  const idx = s.lastIndexOf('/');
  return idx >= 0 ? s.slice(idx + 1) : s;
}

function extName(name) {
  const b = baseName(name);
  const idx = b.lastIndexOf('.');
  return idx > 0 ? b.slice(idx) : '';
}

export const FILE_CATEGORIES = Object.freeze([
  '合同协议',
  '财务表格',
  '汇报演示',
  '文档资料',
  '图片素材',
  '音视频',
  '代码开发',
  '压缩与安装包',
  '其他',
]);

const CATEGORY_SET = new Set(FILE_CATEGORIES);

const EXT_GROUPS = {
  '图片素材': new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif', '.svg', '.tif', '.tiff', '.ico', '.psd', '.ai', '.heic', '.avif']),
  '音视频': new Set(['.mp4', '.mov', '.mkv', '.avi', '.webm', '.wmv', '.flv', '.mp3', '.wav', '.flac', '.aac', '.m4a', '.ogg']),
  '代码开发': new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.java', '.go', '.rs', '.c', '.cpp', '.h', '.cs', '.rb', '.php', '.sh', '.ps1', '.sql', '.json', '.yaml', '.yml', '.toml', '.xml', '.html', '.css', '.scss', '.vue', '.svelte', '.ipynb']),
  '压缩与安装包': new Set(['.zip', '.7z', '.rar', '.tar', '.gz', '.bz2', '.xz', '.exe', '.msi', '.dmg', '.pkg', '.deb', '.rpm', '.apk', '.iso']),
  '汇报演示': new Set(['.ppt', '.pptx', '.key', '.odp']),
  '财务表格': new Set(['.xls', '.xlsx', '.xlsm', '.csv', '.tsv', '.ods', '.numbers']),
  '文档资料': new Set(['.doc', '.docx', '.pdf', '.md', '.txt', '.rtf', '.odt', '.wps', '.pages', '.epub']),
};

const KEYWORD_RULES = [
  {
    category: '合同协议',
    weight: 0.92,
    patterns: [
      /合同|协议|保密|授权书|委托书|承诺书|条款|甲方|乙方|签章|标书|招标|投标|法务|起诉|律师|租赁|采购单|框架协议/i,
      /\b(contract|agreement|mou|nda|legal|terms|lease|tender|proposal)\b/i,
    ],
  },
  {
    category: '财务表格',
    weight: 0.90,
    patterns: [
      /报销|发票|预算|决算|财务|账单|对账|结算|收支|税务|纳税|工资|薪资|流水|资产负债|利润表|现金流|成本|报价单|清单|采购明细|台账|核算/i,
      /\b(invoice|receipt|budget|finance|ledger|payroll|tax|quote|billing|expense|reconcil|statement)\b/i,
    ],
  },
  {
    category: '汇报演示',
    weight: 0.88,
    patterns: [
      /汇报|路演|演示|宣讲|答辩|述职|复盘|方案展示|发布会|培训课件|课件/i,
      /\b(bp|pitch|deck|slides|keynote)\b/i,
    ],
  },
  {
    category: '文档资料',
    weight: 0.80,
    patterns: [
      /纪要|周报|月报|季报|年报|总结|报告|调研|说明书|手册|规范|白皮书|简历|论文|笔记|方案|规划|制度|公告|通知|公文|请示|批复/i,
      /\b(minutes|report|summary|manual|spec|readme|guide|policy|memo|resume|cv|whitepaper|plan|notes|release)\b/i,
    ],
  },
];

const GENERIC_NAME = /^(新建|未命名|文档|文件|扫描|图片|截图|表格|演示|副本|copy|new|untitled|document|doc|file|scan|img|image|screenshot|book|sheet|slide|test|temp|tmp)[\s_\-()0-9]*$/i;

export function normalizeCategory(raw) {
  const s = String(raw ?? '').trim();
  if (CATEGORY_SET.has(s)) return s;
  for (const cat of FILE_CATEGORIES) {
    if (s.includes(cat)) return cat;
  }
  return '其他';
}

/**
 * Check whether a file path is a temporary, lock, system, or already-archived file that must be ignored.
 */
export function isIgnoredSystemOrTempPath(filePath, { archiveRoot = '', ignoredPaths = [] } = {}) {
  const raw = String(filePath ?? '').trim();
  if (!raw) return true;
  const norm = raw.replace(/\\/g, '/');
  const base = baseName(norm);
  const lower = norm.toLowerCase();
  const baseLower = base.toLowerCase();

  // Office/WPS/browser/editor temp & lock files
  if (
    baseLower.startsWith('~$') ||
    baseLower.startsWith('.~lock.') ||
    baseLower.startsWith('~wrl') ||
    baseLower.startsWith('.#') ||
    baseLower.endsWith('.tmp') ||
    baseLower.endsWith('.temp') ||
    baseLower.endsWith('.part') ||
    baseLower.endsWith('.crdownload') ||
    baseLower.endsWith('.download') ||
    baseLower.endsWith('.lnk') ||
    baseLower.endsWith('.swp') ||
    baseLower.endsWith('.bak') ||
    baseLower === 'thumbs.db' ||
    baseLower === 'desktop.ini' ||
    baseLower === '.ds_store'
  ) {
    return true;
  }

  // System / cache / OS temp directories (Windows, Linux, macOS)
  if (
    /(^|\/)(appdata|windows|program files|program files \(x86\)|programdata|\$recycle\.bin|system volume information|node_modules|\.git|\.cache|tmp|temp)(\/|$)/i.test(lower)
    || /^(?:\/private)?\/var\/folders(\/|$)/.test(lower)
    || /(^|\/)library\/caches(\/|$)/.test(lower)
  ) {
    return true;
  }

  // Already inside the archive root
  if (archiveRoot) {
    const rootNorm = archiveRoot.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    if (rootNorm && (lower === rootNorm || lower.startsWith(rootNorm + '/'))) return true;
  }

  // User-configured ignored prefixes
  for (const pref of ignoredPaths ?? []) {
    const pNorm = String(pref ?? '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    if (pNorm && (lower === pNorm || lower.startsWith(pNorm + '/'))) return true;
  }

  return false;
}

/**
 * Deterministic fast-pass classifier using file extension, filename semantics, and optional text excerpt.
 */
export function classifyFileRule({ filePath = '', name = '', excerpt = '' } = {}) {
  const fileName = name || baseName(filePath);
  const ext = extName(fileName).toLowerCase();
  const stem = ext ? fileName.slice(0, -ext.length) : fileName;
  const snippet = String(excerpt ?? '').slice(0, 1200);

  // 1. High-specificity non-document extensions first (media, code, archives, images)
  for (const cat of ['音视频', '压缩与安装包', '代码开发']) {
    if (EXT_GROUPS[cat].has(ext)) {
      return { category: cat, confidence: 0.94, ambiguous: false, reason: `扩展名 ${ext} 归属「${cat}」`, method: 'rule' };
    }
  }

  // 2. Semantic keyword matching on filename (can override generic .pdf / .docx / .xlsx / .png)
  for (const rule of KEYWORD_RULES) {
    if (rule.patterns.some((p) => p.test(stem))) {
      // An image named "发票扫描件.jpg" belongs in 财务表格 or 图片素材? If image, keep invoice/contract semantic match!
      return {
        category: rule.category,
        confidence: rule.weight,
        ambiguous: false,
        reason: `文件名语义匹配「${rule.category}」`,
        method: 'rule',
      };
    }
  }

  // 3. Semantic keyword matching on content excerpt (resolves generic names like "文档1.docx" or "扫描件.pdf")
  if (snippet.trim().length >= 8) {
    for (const rule of KEYWORD_RULES) {
      if (rule.patterns.some((p) => p.test(snippet))) {
        return {
          category: rule.category,
          confidence: Number((rule.weight - 0.04).toFixed(2)),
          ambiguous: false,
          reason: `正文摘录匹配「${rule.category}」`,
          method: 'rule-excerpt',
        };
      }
    }
  }

  // 4. Presentation / spreadsheet / image extension defaults
  if (EXT_GROUPS['汇报演示'].has(ext)) {
    return { category: '汇报演示', confidence: 0.9, ambiguous: false, reason: `演示文稿扩展名 ${ext}`, method: 'rule' };
  }
  if (EXT_GROUPS['财务表格'].has(ext)) {
    const isGeneric = GENERIC_NAME.test(stem.trim());
    return {
      category: '财务表格',
      confidence: isGeneric ? 0.65 : 0.84,
      ambiguous: isGeneric,
      reason: `表格文件扩展名 ${ext}`,
      method: 'rule',
    };
  }
  if (EXT_GROUPS['图片素材'].has(ext)) {
    return { category: '图片素材', confidence: 0.88, ambiguous: false, reason: `图片格式 ${ext}`, method: 'rule' };
  }
  if (EXT_GROUPS['文档资料'].has(ext)) {
    const isGeneric = GENERIC_NAME.test(stem.trim()) || !snippet.trim();
    return {
      category: '文档资料',
      confidence: isGeneric ? 0.58 : 0.78,
      ambiguous: isGeneric,
      reason: isGeneric ? `通用文件名 ${fileName}，默认暂归「文档资料」` : `文档扩展名 ${ext}`,
      method: 'rule',
    };
  }

  return {
    category: '其他',
    confidence: 0.4,
    ambiguous: true,
    reason: ext ? `未识别扩展名 ${ext}` : '无扩展名文件',
    method: 'rule',
  };
}

const CLASSIFY_SYSTEM_PROMPT = `你是本地办公文件分类器。根据文件名和有限内容摘录，把文件归入以下唯一一个分类：
${FILE_CATEGORIES.join(' / ')}
严格输出单行 JSON，不输出 Markdown 围栏：
{"category":"分类名","reason":"15字以内简短理由"}`;

/**
 * Hybrid classifier: runs fast deterministic rules first; when confidence is low / filename is
 * ambiguous AND a local/cloud `complete` function is available, refines semantically via model.
 */
export async function classifyFileHybrid({ filePath = '', name = '', excerpt = '', complete = null, signal = null, forceModel = false } = {}) {
  const base = classifyFileRule({ filePath, name, excerpt });
  if ((!base.ambiguous && !forceModel) || typeof complete !== 'function') {
    return base;
  }
  try {
    const fileName = name || baseName(filePath);
    const raw = await complete({
      system: CLASSIFY_SYSTEM_PROMPT,
      prompt: `文件名：${fileName}\n内容摘录：\n${String(excerpt ?? '').slice(0, 900) || '（无文字摘录）'}`,
      signal,
    });
    const cleaned = String(raw ?? '').trim().split('</think>').pop().trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    const match = /\{[\s\S]*\}/.exec(cleaned);
    if (!match) return base;
    const parsed = JSON.parse(match[0]);
    const cat = normalizeCategory(parsed.category);
    if (cat === '其他' && base.category !== '其他') return base;
    return {
      category: cat,
      confidence: 0.86,
      ambiguous: false,
      reason: String(parsed.reason || `模型语义归类为「${cat}」`).slice(0, 80),
      method: 'model',
    };
  } catch {
    return base;
  }
}
