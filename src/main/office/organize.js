// Box-select intelligent file organizer with 4 modes (category/project/date/custom),
// path-traversal defense, collision-safe move, and hardened 1-click Undo.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { FILE_CATEGORIES, classifyFileHybrid } from '../../core/file-classifier.js';
import { freePath } from './index.js';

export const ORGANIZE_MODES = Object.freeze(['category', 'project', 'date', 'custom']);

const WIN_RESERVED_RE = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i;
const TX_ID_RE = /^[0-9a-f-]{8,64}$/i;
const MAX_SUBFOLDER_SEGMENTS = 2;
const MAX_SEGMENT_CHARS = 48;
const MAX_SNIPPET_XML_BYTES = 10 * 1024 * 1024;

/**
 * Sanitize an untrusted relative subfolder name into at most 2 safe, canonical `/`-separated
 * segments. Enforces exact security ordering:
 * 1. Strip ASCII control chars first so \x00/etc or \x00C:\ cannot smuggle past prefix checks.
 * 2. Reject leading '/', '\', UNC, and Windows drive prefixes (/^[A-Za-z]:/) BEFORE stripping ':'.
 * 3. Validate EVERY segment against empty/'.'/'..'/leading-dot/Windows reserved names BEFORE
 *    clamping valid paths to max 2 segments.
 */
export function sanitizeSubfolder(raw, fallback = '其他') {
  if (typeof raw !== 'string') return fallback;

  // 1. Strip ASCII control chars first
  const noCtrl = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!noCtrl) return fallback;

  // 2. Reject POSIX absolute, Windows root/UNC, and drive-letter prefixes BEFORE stripping ':'
  if (noCtrl.startsWith('/') || noCtrl.startsWith('\\') || /^[A-Za-z]:/.test(noCtrl)) {
    return fallback;
  }

  // 3. Strip trailing slashes only
  const trimmedPath = noCtrl.replace(/[\\/]+$/, '');
  if (!trimmedPath) return fallback;

  // 4. Split and validate EVERY segment before enforcing max-2-segment depth cap
  const rawParts = trimmedPath.split(/[\\/]+/);
  const cleanParts = [];
  for (const part of rawParts) {
    const rawSeg = part.trim();
    if (!rawSeg || rawSeg === '.' || rawSeg === '..' || rawSeg.startsWith('.')) {
      return fallback;
    }

    const cleaned = [...rawSeg
      .replace(/[<>:"|?*]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[. ]+$/, '')]
      .slice(0, MAX_SEGMENT_CHARS)
      .join('')
      .trim()
      .replace(/[. ]+$/, '');

    if (!cleaned || cleaned === '.' || cleaned === '..' || cleaned.startsWith('.') || WIN_RESERVED_RE.test(cleaned)) {
      return fallback;
    }
    cleanParts.push(cleaned);
  }

  if (!cleanParts.length) return fallback;
  return cleanParts.slice(0, MAX_SUBFOLDER_SEGMENTS).join('/');
}

function isStrictSubpath(baseDir, targetPath) {
  if (typeof baseDir !== 'string' || !baseDir || typeof targetPath !== 'string' || !targetPath) return false;
  if (targetPath.includes('\0') || baseDir.includes('\0')) return false;
  const absBase = path.resolve(baseDir);
  const absTarget = path.resolve(targetPath);
  const rel = path.relative(absBase, absTarget);
  return Boolean(rel) && rel !== '.' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * Verify `targetPath` is strictly contained within `absBase` both lexically AND after resolving
 * symlinks, walking EVERY path segment below `absBase` via `lstatSync` to reject any intermediate
 * or terminal symlink inside `absBase`.
 */
function isRealContainedSubpath(absBase, targetPath) {
  if (!isStrictSubpath(absBase, targetPath)) return false;
  let baseStat;
  try {
    baseStat = fs.statSync(absBase);
  } catch {
    return false;
  }
  if (!baseStat.isDirectory()) return false;

  let realBase;
  try {
    realBase = fs.realpathSync(absBase);
  } catch {
    return false;
  }

  const absTarget = path.resolve(targetPath);
  const rel = path.relative(absBase, absTarget);
  const parts = rel.split(path.sep).filter(Boolean);
  if (parts.length === 0) return false;

  let cur = absBase;
  let deepestExisting = absBase;
  for (const part of parts) {
    cur = path.join(cur, part);
    let st = null;
    try {
      st = fs.lstatSync(cur);
    } catch {
      st = null;
    }
    if (st) {
      if (st.isSymbolicLink()) return false;
      deepestExisting = cur;
    } else {
      break;
    }
  }

  let realDeepest;
  try {
    realDeepest = fs.realpathSync(deepestExisting);
  } catch {
    return false;
  }
  const basePrefix = realBase.endsWith(path.sep) ? realBase : realBase + path.sep;
  return realDeepest === realBase || realDeepest.startsWith(basePrefix);
}

function assertContainedPath(baseDir, targetPath, label = '目标路径') {
  if (!isStrictSubpath(baseDir, targetPath)) {
    throw new Error(`${label}超出整理根目录范围，已阻止移动。`);
  }
  return path.resolve(targetPath);
}

function assertSafeTamperCheck(absBase, rawFolder, label = '目标目录') {
  if (typeof rawFolder !== 'string' || !rawFolder.trim()) {
    throw new Error(`${label}非法，已阻止移动。`);
  }
  const noCtrl = rawFolder.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!noCtrl) {
    throw new Error(`${label}非法，已阻止移动。`);
  }
  if (noCtrl.startsWith('/') || noCtrl.startsWith('\\') || /^[A-Za-z]:/.test(noCtrl)) {
    throw new Error(`${label}包含绝对路径或盘符，已阻止移动。`);
  }
  const segs = noCtrl.replace(/[\\/]+$/, '').split(/[\\/]+/);
  for (const seg of segs) {
    const s = seg.trim();
    if (!s || s === '.' || s === '..' || s.startsWith('.') || WIN_RESERVED_RE.test(s.replace(/[. ]+$/, ''))) {
      throw new Error(`${label}包含非法或越界目录段，已阻止移动。`);
    }
  }
  assertContainedPath(absBase, path.resolve(absBase, ...segs), label);
}

function collectMissingDirs(absBase, absDestDir) {
  const rel = path.relative(absBase, absDestDir);
  if (!rel || rel === '.' || rel.startsWith('..') || path.isAbsolute(rel)) return [];
  const parts = rel.split(path.sep).filter(Boolean);
  const missing = [];
  let cur = absBase;
  for (const part of parts) {
    cur = path.join(cur, part);
    let st = null;
    try { st = fs.lstatSync(cur); } catch { st = null; }
    if (st) {
      if (st.isSymbolicLink()) {
        throw new Error(`目标路径包含符号链接目录，已阻止移动：${part}`);
      }
      if (!st.isDirectory()) {
        throw new Error(`目标路径被同名文件占用，无法创建目录：${part}`);
      }
    } else {
      missing.push(cur);
    }
  }
  return missing;
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const payload = JSON.stringify(data, null, 2);
  const tmp = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}.tmp`;
  try {
    fs.writeFileSync(tmp, payload, 'utf8');
    fs.renameSync(tmp, filePath);
  } catch {
    try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
    fs.writeFileSync(filePath, payload, 'utf8');
  }
}

/**
 * Strictly O(N) single-pass quote-aware XML tag stripper emitting `' '` for closed tags.
 * Visits each character at most twice even on adversarial unclosed `<` runs and respects
 * literal `>` inside quoted attribute values.
 */
function stripXmlTagsWithSpace(xml) {
  if (!xml || !xml.includes('<')) return String(xml ?? '');
  const parts = [];
  const len = xml.length;
  let pos = 0;
  let lastCopied = 0;

  while (pos < len) {
    const start = xml.indexOf('<', pos);
    if (start === -1) break;

    let quote = 0;
    let closedAt = -1;
    let nextUnclosedAt = -1;

    for (let i = start + 1; i < len; i++) {
      const ch = xml.charCodeAt(i);
      if (quote !== 0) {
        if (ch === quote) quote = 0;
        continue;
      }
      if (ch === 34 || ch === 39) {
        quote = ch;
      } else if (ch === 60) {
        nextUnclosedAt = i;
        break;
      } else if (ch === 62) {
        closedAt = i;
        break;
      }
    }

    if (nextUnclosedAt !== -1) {
      pos = nextUnclosedAt;
      continue;
    }
    if (closedAt === -1) break;
    if (closedAt === start + 1) {
      pos = closedAt + 1;
      continue;
    }

    if (start > lastCopied) parts.push(xml.slice(lastCopied, start));
    parts.push(' ');
    pos = closedAt + 1;
    lastCopied = pos;
  }

  if (lastCopied === 0) return xml;
  if (lastCopied < len) parts.push(xml.slice(lastCopied));
  return parts.join('');
}

/** Safely read a bounded text excerpt from common text/markdown/CSV/DOCX files for semantic classification. */
export async function readBoundedSnippet(filePath, maxChars = 1200) {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size === 0 || stat.size > 25 * 1024 * 1024) return '';
    const ext = path.extname(filePath).toLowerCase();
    if (['.txt', '.md', '.csv', '.tsv', '.json', '.xml', '.html', '.log', '.yaml', '.yml', '.js', '.ts', '.py'].includes(ext)) {
      const fd = fs.openSync(filePath, 'r');
      try {
        const buf = Buffer.alloc(Math.min(stat.size, 8192));
        const read = fs.readSync(fd, buf, 0, buf.length, 0);
        return buf.subarray(0, read).toString('utf8').replace(/\0/g, '').slice(0, maxChars);
      } finally {
        fs.closeSync(fd);
      }
    }
    if (ext === '.docx' || ext === '.pptx' || ext === '.xlsx') {
      const buf = fs.readFileSync(filePath);
      if (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b) return '';
      const zip = await JSZip.loadAsync(buf);
      const xmlTargets = ext === '.docx'
        ? ['word/document.xml']
        : ext === '.pptx'
          ? Object.keys(zip.files).filter((k) => /^ppt\/slides\/slide[1-3]\.xml$/.test(k)).sort()
          : ['xl/sharedStrings.xml'];
      let text = '';
      for (const name of xmlTargets) {
        const entry = zip.file(name);
        if (!entry || entry.dir) continue;
        const rawSize = entry._data?.uncompressedSize;
        if (Number.isFinite(rawSize) && rawSize > MAX_SNIPPET_XML_BYTES) continue;
        const xml = await entry.async('string');
        if (!xml || xml.length > MAX_SNIPPET_XML_BYTES) continue;
        text += ' ' + stripXmlTagsWithSpace(xml).replace(/\s+/g, ' ').trim();
        if (text.length >= maxChars) break;
      }
      return text.trim().slice(0, maxChars);
    }
    return '';
  } catch {
    return '';
  }
}

function pathExistsOrSymlink(p) {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return fs.existsSync(p);
  }
}

/** Collision-safe path generator that also reserves destinations planned within the same batch. */
function reserveFreePath(dir, fileName, reserved) {
  const safeName = path.basename(String(fileName ?? '').replace(/\0/g, ''));
  const ext = path.extname(safeName);
  const stem = ext ? safeName.slice(0, -ext.length) : safeName;
  for (let i = 1; i < 500; i++) {
    const name = i === 1 ? `${stem}${ext}` : `${stem} (${i})${ext}`;
    const candidate = path.join(dir, name);
    const key = candidate.toLowerCase();
    if (!reserved.has(key) && !pathExistsOrSymlink(candidate)) {
      reserved.add(key);
      return candidate;
    }
  }
  let fallback = freePath(dir, safeName);
  let suffix = 500;
  while (reserved.has(fallback.toLowerCase()) || pathExistsOrSymlink(fallback)) {
    fallback = path.join(dir, `${stem} (${Date.now()}_${suffix++})${ext}`);
  }
  reserved.add(fallback.toLowerCase());
  return fallback;
}

/** Safe file move supporting cross-filesystem EXDEV (copy + size check + unlink). */
export function safeMoveFile(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  try {
    fs.renameSync(from, to);
  } catch (err) {
    if (err?.code !== 'EXDEV') throw err;
    const srcStat = fs.statSync(from);
    fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
    const dstStat = fs.statSync(to);
    if (dstStat.size !== srcStat.size) {
      fs.rmSync(to, { force: true });
      throw new Error(`跨分区移动校验失败：${path.basename(from)}`);
    }
    fs.unlinkSync(from);
  }
}

/* ─────────────────────────── Date Mode Helpers ─────────────────────────── */

function extractYearMonth(name, stat) {
  const s = String(name ?? '');
  const sepMatch = /(?:^|[^\d])((?:199|20\d)\d)[-_.年/](0?[1-9]|1[0-2])(?:$|[^\d])/.exec(s);
  if (sepMatch) {
    return {
      ym: `${sepMatch[1]}-${String(sepMatch[2]).padStart(2, '0')}`,
      reason: '文件名日期 YYYY-MM',
    };
  }
  const compactMatch = /(?:^|[^\d])((?:199|20\d)\d)(0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?:$|[^\d])/.exec(s);
  if (compactMatch) {
    return {
      ym: `${compactMatch[1]}-${compactMatch[2]}`,
      reason: '文件名日期 YYYY-MM',
    };
  }
  const mtime = Number.isFinite(stat?.mtimeMs) ? stat.mtimeMs : Date.now();
  const d = new Date(mtime);
  const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  return { ym, reason: '文件修改时间 YYYY-MM' };
}

/* ────────────────────────── Project Mode Helpers ───────────────────────── */

const PROJECT_STOPWORDS_RE = /^(?:新建|未命名|文档|文件|表格|图片|截图|扫描|副本|最终|定稿|草稿|会议|周报|月报|季报|年报|资料|汇总|清单|数据|测试|临时|保留|默认|未归属|new|untitled|copy|final|draft|temp|tmp|img|image|screenshot|scan|test|doc|document|file|report|data|backup|misc)$/i;
const BRACKET_IGNORE_RE = /^(?:20\d{2}(?:[-_.年]?\d{1,2})?|q[1-4]|v?\d+(?:\.\d+)*|final|draft|定稿|草稿|最新版|终版|内部|公开)$/i;
const LEADING_DATE_QUARTER_RE = /^(?:20\d{2}[-_.年]?(?:0?[1-9]|1[0-2])?(?:[-_.日]?\d{1,2})?|Q[1-4]|第[一二三四1-4]季度)[\s_\-—–·]*/i;
const ENTITY_PREFIX_RE = /^([\u4e00-\u9fa5A-Za-z0-9]{2,12}?(?:项目|工程|计划|科技|集团|公司|工作室|系统|平台|品牌|客户))/;
const DOC_SUFFIX_RE = /(?:季度|年度|月度|Q[1-4]|第?\d+期)?(?:采购|供应商|年度|季度|财务|产品|研发|运营|市场|商务|项目|发布)?(?:合同书|合同|协议|方案|报表|预算|报销|明细|纪要|周报|月报|季报|年报|总结|报告|复盘|路演|演示|海报|素材|路线图|清单|台账|手册|规范|文档|资料|表格|数据|发票|报价单|报价|设计稿|设计|原型|需求|计划|说明|备忘录).*$/i;
const DELIVERABLE_HINT_RE = /(?:合同|协议|方案|报表|预算|报销|明细|纪要|周报|月报|季报|年报|总结|报告|复盘|路演|演示|海报|素材|路线图|清单|台账|手册|规范|文档|资料|表格|数据|发票|报价|设计|原型|需求|计划|说明|源码|代码|测试|日志|spec|doc|report|plan|design|sheet|deck|slides|contract|budget|invoice|notes|brief|draft|v\d)/i;

function isCjkString(s) {
  return /[\u4e00-\u9fa5]/.test(s);
}

function isValidProjectKey(key) {
  if (!key) return false;
  const k = key.trim();
  if (k.length < 2 || k.length > 24) return false;
  if (/^\d+$/.test(k)) return false;
  if (PROJECT_STOPWORDS_RE.test(k)) return false;
  return true;
}

function extractProjectCandidate(name, excerpt) {
  const ext = path.extname(name);
  const stem = (ext ? name.slice(0, -ext.length) : name).trim();

  // Priority 1: Explicit bracketed project tag (【星辰科技】, [Alpha], 《凤凰》)
  const bracketMatch = /[【\[《]([^】\]》]{2,20})[】\]》]/.exec(stem);
  if (bracketMatch) {
    const rawKey = bracketMatch[1].trim();
    if (!BRACKET_IGNORE_RE.test(rawKey) && isValidProjectKey(rawKey)) {
      return { key: rawKey, strong: true, reason: '文件名项目标签' };
    }
  }

  // Priority 2: Delimiter-separated prefix after stripping leading date/quarter
  const stripped = stem.replace(LEADING_DATE_QUARTER_RE, '').trim();
  const tokens = stripped.split(/[\s_\-—–·|]+/).filter(Boolean);
  if (tokens.length >= 2) {
    const firstRaw = tokens[0].trim();
    const firstTrimmed = firstRaw.replace(DOC_SUFFIX_RE, '').trim() || firstRaw;
    const candidate = isValidProjectKey(firstTrimmed) ? firstTrimmed : firstRaw;
    if (isValidProjectKey(candidate)) {
      const rest = tokens.slice(1).join(' ');
      const strong = ENTITY_PREFIX_RE.test(candidate) || DELIVERABLE_HINT_RE.test(rest) || isCjkString(candidate);
      return { key: candidate, strong, reason: '文件名项目前缀' };
    }
  }

  // Priority 3a: Compound Chinese org/project entity prefix (e.g. 星辰科技采购合同)
  const entityMatch = ENTITY_PREFIX_RE.exec(stripped);
  if (entityMatch && isValidProjectKey(entityMatch[1])) {
    return { key: entityMatch[1], strong: true, reason: '文件名实体项目前缀' };
  }

  // Priority 3b: Strip trailing generic document-type suffix (e.g. 星火产品路线图 -> 星火)
  if (DOC_SUFFIX_RE.test(stripped)) {
    const prefix = stripped.replace(DOC_SUFFIX_RE, '').trim();
    if (prefix.length >= 2 && prefix.length <= 12 && isValidProjectKey(prefix)) {
      return { key: prefix, strong: true, reason: '文件名前缀聚簇' };
    }
  }

  // Priority 4: Excerpt metadata (rescues generic names like 新建文档.txt with "项目名称：星辰科技")
  const text = String(excerpt ?? '');
  const cnExcerpt = /(?:项目(?:名称)?|课题|客户)\s*[：:]\s*([^\s，。；,、\r\n]{2,16})/.exec(text);
  if (cnExcerpt && isValidProjectKey(cnExcerpt[1])) {
    return { key: cnExcerpt[1].trim(), strong: true, reason: '正文项目字段提取' };
  }
  const enExcerpt = /\bProject\s*[:：]\s*([A-Za-z0-9_-]{2,20})/i.exec(text);
  if (enExcerpt && isValidProjectKey(enExcerpt[1])) {
    return { key: enExcerpt[1].trim(), strong: true, reason: '正文项目字段提取' };
  }

  return null;
}

function commonPrefix(a, b) {
  const len = Math.min(a.length, b.length);
  let i = 0;
  while (i < len && a[i] === b[i]) i++;
  return a.slice(0, i);
}

function parseLlmFolderMap(raw) {
  let cleaned = String(raw ?? '').trim().split('</think>').pop().trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.slice(3);
    if (/^json(?=[\s{\[]|$)/i.test(cleaned)) cleaned = cleaned.slice(4);
    cleaned = cleaned.trimStart();
  }
  if (cleaned.endsWith('```')) {
    cleaned = cleaned.slice(0, -3).trimEnd();
  }
  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const match = /\{[\s\S]*\}/.exec(cleaned);
    if (!match) return null;
    parsed = JSON.parse(match[0]);
  }
  const out = new Map();
  if (Array.isArray(parsed?.items)) {
    for (const it of parsed.items) {
      if (!it || typeof it !== 'object' || !it.id) continue;
      const folder = it.folder ?? it.category;
      if (typeof folder === 'string') {
        out.set(String(it.id), { folder, reason: String(it.reason || '').slice(0, 80) });
      }
    }
  } else if (parsed?.assignments && typeof parsed.assignments === 'object' && !Array.isArray(parsed.assignments)) {
    for (const [id, folder] of Object.entries(parsed.assignments)) {
      if (typeof folder === 'string') {
        out.set(String(id), { folder, reason: '' });
      }
    }
  }
  return out;
}

async function assignProjectFolders(entries, { complete = null, signal = null } = {}) {
  const candidates = entries.map((e) => extractProjectCandidate(e.name, e.excerpt));

  // Count case-insensitive occurrences across the batch
  const countByLower = new Map();
  const canonicalByLower = new Map();
  for (const c of candidates) {
    if (!c) continue;
    const lower = c.key.toLowerCase();
    countByLower.set(lower, (countByLower.get(lower) || 0) + 1);
    if (!canonicalByLower.has(lower)) canonicalByLower.set(lower, c.key);
  }

  // Promote strong keys or repeated weak keys (>= 2 files); drop singleton weak keys
  const resolvedKeys = candidates.map((c) => {
    if (!c) return null;
    const lower = c.key.toLowerCase();
    const count = countByLower.get(lower) || 0;
    if (!c.strong && count < 2) return null;
    return { key: canonicalByLower.get(lower), reason: c.reason };
  });

  // Unify strict prefix pairs (e.g. '星辰' vs '星辰科技')
  const activeCounts = new Map();
  const activeCanonical = new Map();
  for (const rk of resolvedKeys) {
    if (!rk) continue;
    const lower = rk.key.toLowerCase();
    activeCounts.set(lower, (activeCounts.get(lower) || 0) + 1);
    if (!activeCanonical.has(lower)) activeCanonical.set(lower, rk.key);
  }

  const uniqueLowers = [...activeCounts.keys()];
  const mergeMap = new Map();
  for (const shortL of uniqueLowers) {
    const shortKey = activeCanonical.get(shortL);
    const minLen = isCjkString(shortKey) ? 2 : 3;
    if (shortKey.length < minLen) continue;
    for (const longL of uniqueLowers) {
      if (shortL === longL || !longL.startsWith(shortL)) continue;
      const shortCnt = activeCounts.get(shortL) || 0;
      const longCnt = activeCounts.get(longL) || 0;
      if (longCnt === 1 && shortCnt >= 1) {
        mergeMap.set(longL, shortKey);
      } else if (shortCnt === 1 && longCnt >= 2) {
        mergeMap.set(shortL, activeCanonical.get(longL));
      }
    }
  }
  for (const rk of resolvedKeys) {
    if (!rk) continue;
    const target = mergeMap.get(rk.key.toLowerCase());
    if (target) rk.key = target;
  }

  // Pairwise longest common prefix among remaining unclustered files
  const unclusteredIdx = [];
  for (let i = 0; i < entries.length; i++) {
    if (!resolvedKeys[i]) unclusteredIdx.push(i);
  }
  if (unclusteredIdx.length >= 2) {
    const stems = unclusteredIdx.map((idx) => {
      const ext = path.extname(entries[idx].name);
      return (ext ? entries[idx].name.slice(0, -ext.length) : entries[idx].name)
        .replace(LEADING_DATE_QUARTER_RE, '')
        .trim();
    });
    for (let a = 0; a < unclusteredIdx.length; a++) {
      if (resolvedKeys[unclusteredIdx[a]]) continue;
      let bestPrefix = '';
      const matched = [unclusteredIdx[a]];
      for (let b = a + 1; b < unclusteredIdx.length; b++) {
        if (resolvedKeys[unclusteredIdx[b]]) continue;
        const lcp = commonPrefix(stems[a], stems[b]).replace(/[\s_\-—–·|]+$/, '').trim();
        const minLen = isCjkString(lcp) ? 2 : 3;
        if (lcp.length >= minLen && isValidProjectKey(lcp)) {
          if (!bestPrefix || lcp.length >= bestPrefix.length) {
            bestPrefix = lcp;
            matched.push(unclusteredIdx[b]);
          }
        }
      }
      if (bestPrefix && matched.length >= 2) {
        for (const idx of matched) {
          resolvedKeys[idx] = { key: bestPrefix, reason: '批量公共前缀聚簇' };
        }
      }
    }
  }

  const results = entries.map((e, i) => {
    const rk = resolvedKeys[i];
    if (rk) {
      return {
        folder: sanitizeSubfolder(rk.key, '未归属项目'),
        confidence: 0.88,
        method: 'rule',
        reason: rk.reason,
      };
    }
    return {
      folder: '未归属项目',
      confidence: 0.5,
      method: 'rule',
      reason: '未识别明确项目名，暂归「未归属项目」',
    };
  });

  // Optional LLM refinement ONLY for unresolved files
  const unresolvedIndices = [];
  for (let i = 0; i < results.length; i++) {
    if (results[i].folder === '未归属项目') unresolvedIndices.push(i);
  }
  if (typeof complete === 'function' && unresolvedIndices.length > 0) {
    const existingClusters = [...new Set(results.map((r) => r.folder).filter((f) => f !== '未归属项目'))];
    const unresolvedPayload = unresolvedIndices.map((idx) => ({
      id: entries[idx].id,
      name: entries[idx].name,
      baseCategory: entries[idx].baseCategory,
      excerpt: entries[idx].excerpt.slice(0, 200),
    }));
    try {
      const raw = await complete({
        system: '你是本地项目文件归类助手。根据已有项目簇和文件信息，为未归属文件分配简短项目文件夹名（1-2级相对路径，禁止绝对路径或..）；若无法判断则填"未归属项目"。仅输出严格 JSON：{"items":[{"id":"org_1","folder":"项目名","reason":"15字以内理由"}]}',
        prompt: `已有项目簇：${existingClusters.length ? existingClusters.join('、') : '（无）'}\n待归类文件：\n${JSON.stringify(unresolvedPayload)}`,
        signal,
      });
      const map = parseLlmFolderMap(raw);
      if (map) {
        for (const idx of unresolvedIndices) {
          const hit = map.get(entries[idx].id);
          if (!hit) continue;
          const sanitized = sanitizeSubfolder(hit.folder, '未归属项目');
          results[idx] = {
            folder: sanitized,
            confidence: sanitized === '未归属项目' ? 0.55 : 0.82,
            method: 'model',
            reason: hit.reason || `模型按项目归类至「${sanitized}」`,
          };
        }
      }
    } catch {
      // keep deterministic fallback silently
    }
  }

  return results;
}

/* ────────────────────────── Custom Mode Helpers ────────────────────────── */

const CUSTOM_CATEGORY_ALIASES = [
  { re: /合同|协议|法务|nda/i, category: '合同协议', kwRe: /合同|协议|法务|nda/i },
  { re: /报销|发票|财务|预算|表格|账单|报价/i, category: '财务表格', kwRe: /报销|发票|财务|预算|表格|账单|报价/i },
  { re: /海报|图片|设计|照片|截图|素材|banner/i, category: '图片素材', kwRe: /海报|图片|设计|照片|截图|素材|banner/i },
  { re: /代码|脚本|源码|程序|开发/i, category: '代码开发', kwRe: /代码|脚本|源码|程序|开发/i },
  { re: /安装包|压缩包|压缩/i, category: '压缩与安装包', kwRe: /安装包|压缩包|压缩/i },
  { re: /汇报|路演|演示|幻灯片/i, category: '汇报演示', kwRe: /汇报|路演|演示|幻灯片/i },
  { re: /文档|纪要|周报|报告|方案|资料/i, category: '文档资料', kwRe: /文档|纪要|周报|报告|方案|资料/i },
  { re: /视频|音频|录屏|录音/i, category: '音视频', kwRe: /视频|音频|录屏|录音/i },
];

const CUSTOM_EXT_RE = /(?:^|[^a-z0-9])\.?(pdf|docx|doc|xlsx|xlsm|xls|csv|tsv|pptx|ppt|png|jpg|jpeg|webp|gif|mp4|mov|zip|7z|rar|js|ts|py|md|txt)(?=$|[^a-z0-9])/gi;
const QUOTED_TARGET_RE = /『([^』]{1,80})』|「([^」]{1,80})」|《([^》]{1,80})》|【([^】]{1,80})】|"([^"]{1,80})"|“([^”]{1,80})”|'([^']{1,80})'|‘([^’]{1,80})’/;
const QUOTED_TARGET_GLOBAL_RE = new RegExp(QUOTED_TARGET_RE.source, 'g');
const DEST_VERB_RE = /(?:放到|放进|归入|归到|移到|移至|放入|存到|整理到|分组到|->|=>|→)\s*([^\s，,；;。]+)/;
const KW_PREDICATE_RE = /(?:包含|含有?|带|名字有|文件名有)\s*(?:『([^』]{1,40})』|「([^」]{1,40})」|《([^》]{1,40})》|【([^】]{1,40})】|"([^"]{1,40})"|“([^”]{1,40})”|'([^']{1,40})'|‘([^’]{1,40})’|([^」』"'》”’】\s的,，；;、/]{2,20}))/g;

function maskQuotedSpans(text) {
  // Replace balanced quoted spans with equal-length neutral non-whitespace sentinels so
  // character indices stay 1:1 aligned while verbs/arrows inside quoted keywords never trigger.
  return String(text ?? '').replace(QUOTED_TARGET_GLOBAL_RE, (m) => '\uE000'.repeat(m.length));
}

function extractFirstGroup(match) {
  if (!match) return '';
  for (let i = 1; i < match.length; i++) {
    if (match[i] !== undefined) return match[i];
  }
  return '';
}

function parseCustomClauses(customRule) {
  const rawClauses = String(customRule ?? '')
    .split(/[；;。，,\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const specific = [];
  const catchAll = [];
  const fallback = [];

  for (const clause of rawClauses) {
    let byCategory = false;
    let targetFolder = '';
    let predText = clause;

    const maskedClause = maskQuotedSpans(clause);
    const vMatch = DEST_VERB_RE.exec(maskedClause);
    const catActionMatch = /按(?:类型|分类|类别)/.exec(maskedClause);

    if (vMatch) {
      const postVerb = clause.slice(vMatch.index);
      const postQuote = QUOTED_TARGET_RE.exec(postVerb);
      const rawVerbMatch = DEST_VERB_RE.exec(postVerb);
      const rawTarget = postQuote
        ? extractFirstGroup(postQuote)
        : String(rawVerbMatch?.[1] ?? '').replace(/^[『「《【"“'‘]+|[』」》】"”'’]+$/g, '');
      targetFolder = sanitizeSubfolder(rawTarget);
      predText = clause.slice(0, vMatch.index).trim();
    } else if (catActionMatch) {
      byCategory = true;
      predText = clause.slice(0, catActionMatch.index).trim();
    } else {
      const qMatch = QUOTED_TARGET_RE.exec(clause);
      if (qMatch) {
        targetFolder = sanitizeSubfolder(extractFirstGroup(qMatch));
        predText = clause.slice(0, qMatch.index).trim();
      } else {
        continue;
      }
    }

    // Extract keyword predicates FIRST (preserving spaces/'的' inside balanced quotes) and replace
    // matched keyword spans with a neutral marker before scanning extensions & category aliases.
    const keywords = [];
    const predWithoutKw = predText.replace(KW_PREDICATE_RE, (...args) => {
      for (let i = 1; i <= 9; i++) {
        if (args[i] !== undefined && String(args[i]).trim()) {
          keywords.push(String(args[i]).trim().toLowerCase());
          break;
        }
      }
      return ' __KW__ ';
    });

    const exts = new Set();
    for (const m of predWithoutKw.matchAll(CUSTOM_EXT_RE)) {
      exts.add(`.${m[1].toLowerCase()}`);
    }

    const aliasMatchers = [];
    for (const alias of CUSTOM_CATEGORY_ALIASES) {
      if (alias.re.test(predWithoutKw)) aliasMatchers.push(alias);
    }

    // Detect restrictive modifier: `包含...的<类型/扩展名>` (e.g. `包含「星辰」的文档`, `包含「星辰」的pdf`)
    // where `的` directly links keyword predicate to a type/ext without coordinating siblings.
    let restrictiveKwAndType = false;
    if (keywords.length > 0 && (exts.size > 0 || aliasMatchers.length > 0)) {
      const deMatch = /__KW__\s*的\s*(.+)$/.exec(predWithoutKw);
      if (deMatch) {
        const afterDe = deMatch[1].trim();
        const modifiesGenericFile = /^文件(?:$|[\s和或、/])/.test(afterDe);
        if (!modifiesGenericFile) {
          const afterHasExt = Array.from(afterDe.matchAll(CUSTOM_EXT_RE)).length > 0;
          const afterHasAlias = CUSTOM_CATEGORY_ALIASES.some((a) => a.re.test(afterDe));
          const beforeKw = predWithoutKw.slice(0, deMatch.index);
          const beforeHasCoord = /[和或、/]/.test(beforeKw);
          const beforeHasType = CUSTOM_CATEGORY_ALIASES.some((a) => a.re.test(beforeKw))
            || Array.from(beforeKw.matchAll(CUSTOM_EXT_RE)).length > 0;
          if ((afterHasExt || afterHasAlias) && !(beforeHasCoord && beforeHasType)) {
            restrictiveKwAndType = true;
          }
        }
      }
    }

    const hasNarrowPredicate = exts.size > 0 || aliasMatchers.length > 0 || keywords.length > 0;
    const isFallback = /(?:其余|其他|剩下|默认|兜底)/.test(predWithoutKw);
    const isCatchAll = !hasNarrowPredicate && /(?:全部|所有|统一)/.test(predWithoutKw);

    const ruleObj = {
      clause,
      byCategory,
      targetFolder,
      exts,
      aliasMatchers,
      keywords,
      restrictiveKwAndType,
      matches(entry) {
        const hasTypeOrExt = exts.size > 0 || aliasMatchers.length > 0;
        const typeHit = (exts.size > 0 && exts.has(entry.ext))
          || aliasMatchers.some((a) => entry.baseCategory === a.category || a.kwRe.test(entry.name));
        let kwHit = false;
        if (keywords.length > 0) {
          const hay = `${entry.name} ${entry.excerpt}`.toLowerCase();
          kwHit = keywords.some((kw) => hay.includes(kw));
        }
        if (restrictiveKwAndType && keywords.length > 0 && hasTypeOrExt) {
          return kwHit && typeHit;
        }
        return typeHit || kwHit;
      },
    };

    if (hasNarrowPredicate) {
      specific.push(ruleObj);
    } else if (isFallback) {
      fallback.push(ruleObj);
    } else if (isCatchAll || (!predText && (targetFolder || byCategory))) {
      catchAll.push(ruleObj);
    }
  }

  return { specific, catchAll, fallback };
}

async function applyDeterministicCustomRule(entries, customRule) {
  const rule = String(customRule ?? '').trim();
  if (!rule) {
    return entries.map((e) => ({
      folder: sanitizeSubfolder(e.baseCategory),
      confidence: e.baseConfidence,
      method: 'rule',
      reason: e.baseReason,
    }));
  }

  const hasExplicitMapping = QUOTED_TARGET_RE.test(rule) || DEST_VERB_RE.test(rule);

  // Multi-dimension compound rules (when no explicit target-folder quote/verb is given)
  if (!hasExplicitMapping) {
    const hasDate = /(?:年月|日期|时间|月份)/.test(rule);
    const hasCat = /(?:分类|类型|类别|细分)/.test(rule);
    const hasProj = /(?:项目|客户|公司)/.test(rule);

    if (hasDate && hasCat) {
      return entries.map((e) => ({
        folder: sanitizeSubfolder(`${e.ym}/${e.baseCategory}`),
        confidence: 0.9,
        method: 'rule',
        reason: '自定义规则：按年月与分类整理',
      }));
    }
    if (hasProj && hasCat) {
      const proj = await assignProjectFolders(entries, { complete: null });
      return entries.map((e, i) => ({
        folder: sanitizeSubfolder(`${proj[i].folder}/${e.baseCategory}`),
        confidence: 0.86,
        method: 'rule',
        reason: '自定义规则：按项目与分类整理',
      }));
    }
    if (/(?:按项目|项目名|项目聚簇)/.test(rule)) {
      return assignProjectFolders(entries, { complete: null });
    }
    if (/(?:按年月|按日期|按时间)/.test(rule)) {
      return entries.map((e) => ({
        folder: sanitizeSubfolder(e.ym),
        confidence: 0.9,
        method: 'rule',
        reason: `自定义规则：${e.ymReason}`,
      }));
    }
  }

  const { specific, catchAll, fallback } = parseCustomClauses(rule);
  return entries.map((e) => {
    for (const r of specific) {
      if (r.matches(e)) {
        const folder = r.byCategory ? sanitizeSubfolder(e.baseCategory) : sanitizeSubfolder(r.targetFolder);
        return {
          folder,
          confidence: 0.9,
          method: 'rule',
          reason: r.byCategory ? `自定义规则：按类型归入「${folder}」` : `自定义规则匹配 → ${folder}`,
        };
      }
    }
    if (catchAll.length > 0) {
      const r = catchAll[0];
      const folder = r.byCategory ? sanitizeSubfolder(e.baseCategory) : sanitizeSubfolder(r.targetFolder);
      return {
        folder,
        confidence: 0.86,
        method: 'rule',
        reason: r.byCategory ? `自定义规则：按类型归入「${folder}」` : `自定义规则统一归入 → ${folder}`,
      };
    }
    if (fallback.length > 0) {
      const r = fallback[0];
      const folder = r.byCategory ? sanitizeSubfolder(e.baseCategory) : sanitizeSubfolder(r.targetFolder);
      return {
        folder,
        confidence: 0.82,
        method: 'rule',
        reason: r.byCategory ? `自定义规则其余按类型 → ${folder}` : `自定义规则其余归入 → ${folder}`,
      };
    }
    return {
      folder: sanitizeSubfolder(e.baseCategory),
      confidence: e.baseConfidence,
      method: 'rule',
      reason: e.baseReason,
    };
  });
}

async function assignCustomFolders(entries, customRule, { complete = null, signal = null } = {}) {
  const rule = String(customRule ?? '').trim();
  const deterministic = await applyDeterministicCustomRule(entries, rule);

  if (typeof complete !== 'function' || !rule) {
    return deterministic;
  }

  const fileSummary = entries.map((e) => ({
    id: e.id,
    name: e.name,
    baseCategory: e.baseCategory,
    yearMonth: e.ym,
    excerpt: e.excerpt.slice(0, 200),
  }));
  try {
    const raw = await complete({
      system: '你是本地文件整理规划器。严格按用户的自定义整理规则为每个文件分配 1-2 级相对目标子目录（禁止绝对路径、盘符、.. 或保留设备名）。仅输出严格 JSON：{"items":[{"id":"org_1","folder":"目标子目录","reason":"15字以内理由"}]}',
      prompt: `用户自定义规则：${rule.slice(0, 500)}\n\n待整理文件列表：\n${JSON.stringify(fileSummary)}`,
      signal,
    });
    const map = parseLlmFolderMap(raw);
    if (!map || map.size === 0) return deterministic;

    return entries.map((e, i) => {
      const hit = map.get(e.id);
      if (!hit) return deterministic[i];
      const folder = sanitizeSubfolder(hit.folder, '其他');
      return {
        folder,
        confidence: 0.86,
        method: 'model',
        reason: hit.reason || `模型按自定义规则归入「${folder}」`,
      };
    });
  } catch {
    return deterministic;
  }
}

/**
 * Build a previewable organization plan for a set of boxed/selected file paths.
 * Supports 4 modes: 'category' (default), 'project', 'date', and 'custom'.
 * Does NOT modify disk until `applyOrganize()` is called.
 */
export async function planOrganize(
  filePaths,
  { baseDir = '', mode = 'category', customRule = '', complete = null, signal = null } = {},
) {
  const candidateFiles = [...new Set((filePaths ?? []).filter((p) => {
    try {
      const st = fs.lstatSync(p);
      return !st.isSymbolicLink() && st.isFile();
    } catch {
      return false;
    }
  }))];
  if (!candidateFiles.length) throw new Error('没有可整理的本地文件。');

  const normalizedMode = ORGANIZE_MODES.includes(mode) ? mode : 'category';
  const trimmedRule = String(customRule ?? '').trim();
  const root = path.resolve(baseDir || path.dirname(candidateFiles[0]));

  // Reject sources reached through an in-base symlinked directory while keeping legitimate
  // cross-directory organizes (outside `root`) and symlinked `baseDir` roots intact.
  const validFiles = candidateFiles.filter((p) => (
    !isStrictSubpath(root, p) || isRealContainedSubpath(root, p)
  ));
  if (!validFiles.length) throw new Error('没有可整理的本地文件。');

  const preEntries = [];
  for (let i = 0; i < validFiles.length; i++) {
    if (signal?.aborted) throw new Error('已取消整理规划。');
    const src = validFiles[i];
    const name = path.basename(src);
    const stat = fs.lstatSync(src);
    const excerpt = await readBoundedSnippet(src, 900);
    const cls = await classifyFileHybrid({
      filePath: src,
      name,
      excerpt,
      complete: normalizedMode === 'category' ? complete : null,
      signal,
    });
    const { ym, reason: ymReason } = extractYearMonth(name, stat);
    preEntries.push({
      id: `org_${i + 1}`,
      from: src,
      name,
      ext: path.extname(name).toLowerCase(),
      stat,
      excerpt,
      ym,
      ymReason,
      baseCategory: cls.category,
      baseConfidence: cls.confidence,
      baseMethod: cls.method,
      baseReason: cls.reason,
    });
  }

  let assignments;
  if (normalizedMode === 'project') {
    assignments = await assignProjectFolders(preEntries, { complete, signal });
  } else if (normalizedMode === 'date') {
    const withCategory = trimmedRule && /(?:分类|类型|类别|细分)/.test(trimmedRule);
    assignments = preEntries.map((e) => {
      const folder = withCategory
        ? sanitizeSubfolder(`${e.ym}/${e.baseCategory}`)
        : sanitizeSubfolder(e.ym);
      return {
        folder,
        confidence: 0.92,
        method: 'rule',
        reason: withCategory ? `${e.ymReason} + 分类细分` : e.ymReason,
      };
    });
  } else if (normalizedMode === 'custom') {
    assignments = await assignCustomFolders(preEntries, trimmedRule, { complete, signal });
  } else {
    assignments = preEntries.map((e) => ({
      folder: sanitizeSubfolder(e.baseCategory),
      confidence: e.baseConfidence,
      method: e.baseMethod,
      reason: e.baseReason,
    }));
  }

  const reserved = new Set();
  const items = [];
  for (let i = 0; i < preEntries.length; i++) {
    const e = preEntries[i];
    const asgn = assignments[i];
    const folder = sanitizeSubfolder(asgn.folder);
    const destDir = path.resolve(root, ...folder.split('/'));
    const alreadyInPlace = path.resolve(path.dirname(e.from)) === destDir;
    const dest = alreadyInPlace ? e.from : reserveFreePath(destDir, e.name, reserved);
    items.push({
      id: e.id,
      from: e.from,
      name: e.name,
      folder,
      category: folder,
      baseCategory: e.baseCategory,
      confidence: asgn.confidence,
      method: asgn.method,
      reason: asgn.reason,
      to: dest,
      alreadyInPlace,
    });
  }

  const summaryByCategory = {};
  const summaryByFolder = {};
  const folders = [];
  for (const item of items) {
    summaryByCategory[item.category] = (summaryByCategory[item.category] || 0) + 1;
    summaryByFolder[item.folder] = (summaryByFolder[item.folder] || 0) + 1;
    if (!folders.includes(item.folder)) folders.push(item.folder);
  }

  return {
    id: crypto.randomUUID(),
    createdAt: Date.now(),
    baseDir: root,
    mode: normalizedMode,
    customRule: trimmedRule,
    categories: [...FILE_CATEGORIES],
    folders,
    items,
    summaryByCategory,
    summaryByFolder,
  };
}

/**
 * Apply an organization plan (with optional per-item folder overrides or unchecked exclusions),
 * enforcing strict path-containment inside `plan.baseDir`, tracking all created intermediate and
 * leaf directories, and persisting a rollback manifest for 1-click Undo.
 */
export function applyOrganize(plan, { overrides = {}, excludedIds = [], historyDir } = {}) {
  if (
    !plan
    || !Array.isArray(plan.items)
    || !plan.items.length
    || typeof plan.baseDir !== 'string'
    || !plan.baseDir.trim()
    || plan.baseDir.includes('\0')
  ) {
    return { ok: false, error: '整理方案为空或已失效。' };
  }
  const absBase = path.resolve(plan.baseDir);
  const excluded = new Set(excludedIds ?? []);
  const reserved = new Set();
  const createdDirs = [];
  const plannedOps = [];
  const skipped = [];

  // Phase 1: Pure validation & planning — ZERO disk writes.
  // If ANY item fails tamper/containment/symlink/file-collision validation, throw before moving anything.
  for (const item of plan.items) {
    if (excluded.has(item.id)) {
      skipped.push({ id: item.id, name: item.name, reason: '用户取消勾选' });
      continue;
    }
    if (!item.from || typeof item.from !== 'string' || item.from.includes('\0')) {
      skipped.push({ id: item.id, name: item.name, reason: '原文件已不存在' });
      continue;
    }
    let srcLstat;
    try {
      srcLstat = fs.lstatSync(item.from);
    } catch (err) {
      if (err?.code === 'ENOENT' || err?.code === 'ENOTDIR') {
        skipped.push({ id: item.id, name: item.name, reason: '原文件已不存在' });
        continue;
      }
      throw err;
    }
    if (srcLstat.isSymbolicLink() || !srcLstat.isFile()) {
      throw new Error(`源路径不是普通文件（目录或符号链接禁止移动）：${path.basename(item.from)}`);
    }
    if (isStrictSubpath(absBase, item.from) && !isRealContainedSubpath(absBase, item.from)) {
      throw new Error(`源文件路径包含工作目录内的符号链接，已阻止移动：${path.basename(item.from)}`);
    }

    // Validate item filename strictly against path-separator / traversal tampering
    const rawName = String(item.name ?? path.basename(item.from));
    const safeName = path.basename(rawName);
    if (!safeName || safeName === '.' || safeName === '..' || rawName !== safeName || rawName.includes('/') || rawName.includes('\\') || rawName.includes('\0')) {
      throw new Error('目标文件名非法，已阻止移动。');
    }

    const hasOverride = Boolean(
      overrides
      && Object.prototype.hasOwnProperty.call(overrides, item.id)
      && overrides[item.id] !== null
      && overrides[item.id] !== undefined
      && String(overrides[item.id]).trim() !== '',
    );

    if (!hasOverride) {
      if (item.folder !== undefined) {
        assertSafeTamperCheck(absBase, String(item.folder), '目标目录');
      }
      if (item.category !== undefined) {
        assertSafeTamperCheck(absBase, String(item.category), '目标分类');
      }
      if (item.to !== undefined && item.to !== null && String(item.to).trim() !== '' && path.resolve(String(item.to)) !== path.resolve(item.from)) {
        assertContainedPath(absBase, String(item.to), '目标文件路径');
      }
    }

    const rawFolder = hasOverride
      ? String(overrides[item.id])
      : String(item.folder ?? item.category ?? '');
    const folder = sanitizeSubfolder(rawFolder);
    const destDir = assertContainedPath(absBase, path.resolve(absBase, ...folder.split('/')), '目标目录');

    if (path.resolve(path.dirname(item.from)) === destDir) {
      skipped.push({ id: item.id, name: safeName, reason: '已在目标分类文件夹内' });
      continue;
    }

    const missingDirs = collectMissingDirs(absBase, destDir);
    for (const d of missingDirs) {
      if (!createdDirs.includes(d)) createdDirs.push(d);
    }

    const dest = reserveFreePath(destDir, safeName, reserved);
    assertContainedPath(absBase, destDir, '目标目录');
    assertContainedPath(absBase, dest, '目标文件路径');
    plannedOps.push({ id: item.id, name: safeName, folder, category: folder, from: item.from, to: dest });
  }

  // Phase 2: Execute validated moves with best-effort rollback on unexpected mid-flight I/O errors.
  const moved = [];
  try {
    for (const op of plannedOps) {
      safeMoveFile(op.from, op.to);
      moved.push(op);
    }
  } catch (err) {
    for (const doneOp of [...moved].reverse()) {
      try {
        if (fs.existsSync(doneOp.to) && !pathExistsOrSymlink(doneOp.from)) {
          safeMoveFile(doneOp.to, doneOp.from);
        }
      } catch {
        // best-effort rollback
      }
    }
    const cleanupDirs = [...createdDirs]
      .filter((d) => isRealContainedSubpath(absBase, d))
      .sort((a, b) => {
        const depthA = path.relative(absBase, a).split(path.sep).length;
        const depthB = path.relative(absBase, b).split(path.sep).length;
        if (depthB !== depthA) return depthB - depthA;
        return b.length - a.length;
      });
    for (const dir of cleanupDirs) {
      try {
        const st = fs.lstatSync(dir);
        if (!st.isSymbolicLink() && st.isDirectory() && fs.readdirSync(dir).length === 0) {
          fs.rmdirSync(dir);
        }
      } catch {
        // best-effort cleanup
      }
    }
    throw err;
  }

  const txId = crypto.randomUUID();
  const manifest = {
    txId,
    planId: plan.id,
    mode: plan.mode || 'category',
    createdAt: Date.now(),
    baseDir: absBase,
    sourcesWithinBase: moved.every((m) => isStrictSubpath(absBase, m.from)),
    createdDirs,
    moved,
    skipped,
    undoneAt: null,
  };
  if (historyDir && moved.length > 0) {
    writeJsonAtomic(path.join(historyDir, `${txId}.json`), manifest);
  }

  const byCat = {};
  for (const m of moved) byCat[m.category] = (byCat[m.category] || 0) + 1;
  const catText = Object.entries(byCat).map(([k, v]) => `${k}(${v})`).join('、');
  return {
    ok: true,
    txId,
    movedCount: moved.length,
    moved,
    skipped,
    baseDir: absBase,
    message: moved.length
      ? `已整理 ${moved.length} 个文件：${catText}。支持一键撤销还原。`
      : '所选文件均已在对应分类目录中，未移动文件。',
  };
}

export function listOrganizeHistory({ historyDir } = {}) {
  if (!historyDir || !fs.existsSync(historyDir)) return [];
  return fs.readdirSync(historyDir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      try { return JSON.parse(fs.readFileSync(path.join(historyDir, f), 'utf8')); } catch { return null; }
    })
    .filter(Boolean)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .slice(0, 30);
}

/**
 * Undo a previously applied organize transaction: validates `txId` and manifest containment,
 * moves every in-bounds file back to its exact original path without clobbering existing files,
 * and removes empty created folders strictly deepest-first within `manifest.baseDir`.
 */
export function undoOrganize(txId, { historyDir } = {}) {
  if (!historyDir || !txId) return { ok: false, error: '缺少整理撤销记录标识。' };
  const rawTxId = String(txId).trim();
  if (!TX_ID_RE.test(rawTxId)) {
    return { ok: false, error: '整理撤销记录标识无效。' };
  }

  const absHistory = path.resolve(historyDir);
  const file = path.resolve(absHistory, `${rawTxId}.json`);
  if (!isStrictSubpath(absHistory, file)) {
    return { ok: false, error: '整理撤销记录路径非法。' };
  }
  if (!fs.existsSync(file)) return { ok: false, error: '未找到该次整理回滚记录。' };

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return { ok: false, error: '整理回滚记录已损坏。' };
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return { ok: false, error: '整理回滚记录已损坏。' };
  }
  if (
    (manifest.moved !== undefined && !Array.isArray(manifest.moved))
    || (manifest.createdDirs !== undefined && !Array.isArray(manifest.createdDirs))
  ) {
    return { ok: false, error: '整理回滚记录已损坏。' };
  }
  if (manifest.undoneAt) return { ok: false, error: '该次整理已经撤销过了。' };

  const absBase = typeof manifest.baseDir === 'string'
    && manifest.baseDir.trim()
    && !manifest.baseDir.includes('\0')
    ? path.resolve(manifest.baseDir)
    : '';
  if (!absBase) return { ok: false, error: '整理回滚记录缺少有效根目录。' };

  const enforceFromInBase = manifest.sourcesWithinBase !== false;
  const restored = [];
  const conflicts = [];

  for (const entry of [...(manifest.moved ?? [])].reverse()) {
    const entryName = String(entry?.name || '');
    if (!isRealContainedSubpath(absBase, entry?.to)) {
      conflicts.push({ name: entryName, reason: '归类后文件路径超出工作目录范围或包含符号链接，已跳过' });
      continue;
    }
    const validFrom = typeof entry?.from === 'string'
      && entry.from.trim().length > 0
      && !entry.from.includes('\0')
      && path.isAbsolute(entry.from)
      && (enforceFromInBase
        ? isRealContainedSubpath(absBase, entry.from)
        : (!isStrictSubpath(absBase, entry.from) || isRealContainedSubpath(absBase, entry.from)));
    if (!validFrom) {
      conflicts.push({ name: entryName, reason: '原文件路径非法、超出工作目录范围或包含符号链接，已跳过' });
      continue;
    }

    let toStat = null;
    try { toStat = fs.lstatSync(entry.to); } catch { toStat = null; }
    if (!toStat || toStat.isSymbolicLink() || !toStat.isFile()) {
      conflicts.push({ name: entryName, reason: '归类后的文件已不存在或被手动移走' });
      continue;
    }
    if (pathExistsOrSymlink(entry.from)) {
      conflicts.push({ name: entryName, reason: '原位置已存在同名文件，未覆盖' });
      continue;
    }
    try {
      safeMoveFile(entry.to, entry.from);
      restored.push(entry);
    } catch (err) {
      conflicts.push({
        name: entryName,
        reason: `还原文件失败：${err?.message || String(err)}`,
      });
    }
  }

  // Containment-filtered (symlink-free), deepest-first removal of empty createdDirs (never removes baseDir or outside dirs)
  const dirsToRemove = [
    ...new Set(
      (manifest.createdDirs ?? [])
        .filter((d) => typeof d === 'string' && d.trim())
        .map((d) => path.resolve(d)),
    ),
  ]
    .filter((d) => isRealContainedSubpath(absBase, d))
    .sort((a, b) => {
      const depthA = path.relative(absBase, a).split(path.sep).length;
      const depthB = path.relative(absBase, b).split(path.sep).length;
      if (depthB !== depthA) return depthB - depthA;
      return b.length - a.length;
    });

  for (const dir of dirsToRemove) {
    if (!isRealContainedSubpath(absBase, dir)) continue;
    try {
      const st = fs.lstatSync(dir);
      if (!st.isSymbolicLink() && st.isDirectory() && fs.readdirSync(dir).length === 0) {
        fs.rmdirSync(dir);
      }
    } catch {
      // keep non-empty or already-removed directory safely
    }
  }

  const ok = restored.length > 0 || conflicts.length === 0;
  if (ok) {
    manifest.undoneAt = Date.now();
    writeJsonAtomic(file, manifest);
  }
  return {
    ok,
    restoredCount: restored.length,
    conflicts,
    message: conflicts.length
      ? `已还原 ${restored.length} 个文件，另有 ${conflicts.length} 个因路径冲突跳过。`
      : `已完整撤销整理，${restored.length} 个文件全部恢复原位。`,
  };
}
