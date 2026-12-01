// Running-file close-triggered Auto-Archiver & Archive Memory Hub:
// - Verifies file lock release before scheduling archive
// - Surfaces an 8-second non-intrusive countdown (`pending`) where user can override category,
//   archive immediately, or cancel
// - Moves cleanly to `<archiveRoot>/<category>/<YYYY-MM>/<filename>` without ever overwriting
// - Synchronously captures `sizeBytes` + bounded plain-text `excerpt` (or binary metadata fallback)
// - Supports optional non-blocking OOXML excerpt enrichment (`.docx`/`.xlsx`/`.pptx`) & `queryHistory()`
// - Persists an atomic undoable ledger (`archive-history.json`) supporting 1-click restore.
import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { isIgnoredSystemOrTempPath, normalizeCategory } from '../../core/file-classifier.js';
import { safeMoveFile } from '../office/organize.js';

const SYNC_TEXT_MAX_BYTES = 8192;
const SYNC_EXCERPT_MAX_CHARS = 200;
const OOXML_EXCERPT_MAX_CHARS = 240;
const MAX_OOXML_FILE_BYTES = 25 * 1024 * 1024;
const MAX_OOXML_XML_PART_BYTES = 10 * 1024 * 1024;
const MAX_SHARED_STRINGS = 2000;

const SYNC_TEXT_EXTS = new Set([
  '.txt', '.md', '.markdown', '.csv', '.tsv', '.json', '.jsonl',
  '.xml', '.html', '.htm', '.log', '.yaml', '.yml', '.toml', '.ini', '.conf',
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.java', '.go', '.rs',
  '.c', '.cpp', '.h', '.hpp', '.cs', '.rb', '.php', '.sh', '.ps1', '.sql',
  '.css', '.scss', '.vue', '.svelte',
]);

const OOXML_EXTS = new Set(['.docx', '.xlsx', '.xlsm', '.pptx']);
const DOCX_SPACE_TAGS = new Set(['/p', '/tc', '/tr', '/w:p', '/w:tc', '/w:tr', 'w:br', 'w:cr', 'w:tab']);
const PPTX_SPACE_TAGS = new Set(['/p', '/tc', '/tr', '/a:p', '/a:tc', '/a:tr', 'a:br']);

const XML_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function yearMonthOf(ts) {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function trimIncompleteUtf8(buf) {
  const len = buf.length;
  if (!len) return buf;
  let i = len - 1;
  const minIdx = Math.max(0, len - 4);
  while (i >= minIdx && (buf[i] & 0xc0) === 0x80) i--;
  if (i < minIdx) return buf.subarray(0, minIdx);
  const lead = buf[i];
  let expected = 1;
  if ((lead & 0x80) === 0x00) expected = 1;
  else if ((lead & 0xe0) === 0xc0) expected = 2;
  else if ((lead & 0xf0) === 0xe0) expected = 3;
  else if ((lead & 0xf8) === 0xf0) expected = 4;
  else return buf.subarray(0, i);
  return i + expected <= len ? buf : buf.subarray(0, i);
}

function trimTrailingHighSurrogateUtf16(buf, isBigEndian) {
  if (buf.length < 2) return buf;
  const lastUnit = isBigEndian
    ? buf.readUInt16BE(buf.length - 2)
    : buf.readUInt16LE(buf.length - 2);
  if (lastUnit >= 0xd800 && lastUnit <= 0xdbff) {
    return buf.subarray(0, buf.length - 2);
  }
  return buf;
}

function decodeTextHead(rawBuf, wasTruncated) {
  if (!rawBuf || rawBuf.length === 0) return '';
  // UTF-16LE BOM
  if (rawBuf.length >= 2 && rawBuf[0] === 0xff && rawBuf[1] === 0xfe) {
    const bodyLen = rawBuf.length - 2;
    let aligned = rawBuf.subarray(2, 2 + (bodyLen - (bodyLen & 1)));
    if (wasTruncated) aligned = trimTrailingHighSurrogateUtf16(aligned, false);
    return new TextDecoder('utf-16le').decode(aligned);
  }
  // UTF-16BE BOM
  if (rawBuf.length >= 2 && rawBuf[0] === 0xfe && rawBuf[1] === 0xff) {
    const bodyLen = rawBuf.length - 2;
    let aligned = rawBuf.subarray(2, 2 + (bodyLen - (bodyLen & 1)));
    if (wasTruncated) aligned = trimTrailingHighSurrogateUtf16(aligned, true);
    return new TextDecoder('utf-16be').decode(aligned);
  }
  const slice = wasTruncated ? trimIncompleteUtf8(rawBuf) : rawBuf;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(slice);
  } catch {
    try {
      return new TextDecoder('gb18030').decode(slice);
    } catch {
      return new TextDecoder('utf-8').decode(slice);
    }
  }
}

function normalizeAndTruncate(text, maxChars) {
  const clean = String(text ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return '';
  if (clean.length <= maxChars) return clean;
  // Walk Unicode code points up to maxChars + 1 without allocating a full-length array
  const limit = Math.max(1, maxChars - 1);
  let cpCount = 0;
  let cutIdx = 0;
  for (const cp of clean) {
    cpCount++;
    if (cpCount <= limit) cutIdx += cp.length;
    if (cpCount > maxChars) {
      return `${clean.slice(0, cutIdx).trimEnd()}…`;
    }
  }
  return clean;
}

function formatSizeCompact(bytes) {
  const n = Number.isFinite(bytes) && bytes >= 0 ? bytes : 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

function buildBinaryMetaExcerpt(fileName, sizeBytes) {
  const ext = path.extname(String(fileName || '')).toLowerCase();
  let label;
  if (ext === '.docx' || ext === '.doc') label = 'Word 文档';
  else if (ext === '.xlsx' || ext === '.xlsm' || ext === '.xls') label = 'Excel 表格';
  else if (ext === '.pptx' || ext === '.ppt') label = 'PPT 演示';
  else if (ext === '.pdf') label = 'PDF 文档';
  else if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg', '.tif', '.tiff', '.heic'].includes(ext)) label = '图片文件';
  else if (['.mp4', '.mov', '.mkv', '.avi', '.webm', '.mp3', '.wav', '.flac', '.m4a'].includes(ext)) label = '音视频文件';
  else if (['.zip', '.7z', '.rar', '.tar', '.gz', '.bz2', '.xz'].includes(ext)) label = '压缩包';
  else label = ext ? `${ext.slice(1).toUpperCase()} 文件` : '文件';
  return `${label} · ${formatSizeCompact(sizeBytes)}`;
}

function captureSyncMetadata(filePath, fileName) {
  let sizeBytes = 0;
  try {
    const stat = fs.lstatSync(filePath);
    if (!stat.isSymbolicLink() && stat.isFile()) sizeBytes = stat.size;
    else return { sizeBytes: 0, excerpt: '' };
  } catch {
    return { sizeBytes: 0, excerpt: '' };
  }
  const ext = path.extname(fileName || filePath).toLowerCase();
  if (SYNC_TEXT_EXTS.has(ext)) {
    if (sizeBytes === 0) return { sizeBytes: 0, excerpt: '' };
    let fd;
    try {
      fd = fs.openSync(filePath, 'r');
      const toRead = Math.min(sizeBytes, SYNC_TEXT_MAX_BYTES);
      const buf = Buffer.allocUnsafe(toRead);
      const read = fs.readSync(fd, buf, 0, toRead, 0);
      const text = decodeTextHead(buf.subarray(0, read), sizeBytes > read);
      return { sizeBytes, excerpt: normalizeAndTruncate(text, SYNC_EXCERPT_MAX_CHARS) };
    } catch {
      return { sizeBytes, excerpt: buildBinaryMetaExcerpt(fileName, sizeBytes) };
    } finally {
      if (fd !== undefined) {
        try { fs.closeSync(fd); } catch { /* ignore */ }
      }
    }
  }
  return { sizeBytes, excerpt: buildBinaryMetaExcerpt(fileName, sizeBytes) };
}

function decodeXmlEntities(str) {
  if (!str || !str.includes('&')) return str;
  return str.replace(/&(?:#x([0-9a-fA-F]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos|nbsp));/g, (_all, hex, dec, name) => {
    if (name) return XML_ENTITIES[name];
    const cp = hex ? parseInt(hex, 16) : Number(dec);
    if (cp === 9 || cp === 10 || cp === 13) return ' ';
    if (Number.isFinite(cp) && cp >= 0x20 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff)) {
      return String.fromCodePoint(cp);
    }
    return '';
  });
}

function toAsciiLower(str) {
  // Strictly preserves 1:1 UTF-16 index alignment (unlike toLowerCase on U+0130).
  return str.replace(/[A-Z]+/g, (m) => m.toLowerCase());
}

function isXmlTagBoundaryChar(code) {
  // space (32), tab (9), LF (10), CR (13), '/' (47), '>' (62)
  return code === 32 || code === 9 || code === 10 || code === 13 || code === 47 || code === 62;
}

function stripXmlComments(xml) {
  if (!xml || !xml.includes('<!--')) return xml;
  const parts = [];
  let pos = 0;
  while (pos < xml.length) {
    const start = xml.indexOf('<!--', pos);
    if (start === -1) {
      parts.push(xml.slice(pos));
      break;
    }
    parts.push(xml.slice(pos, start));
    const end = xml.indexOf('-->', start + 4);
    if (end === -1) break;
    pos = end + 3;
  }
  return parts.join('');
}

function findOpeningTagEnd(xml, idx) {
  const len = xml.length;
  let quote = 0;
  for (let i = idx; i < len; i++) {
    const ch = xml.charCodeAt(i);
    if (quote !== 0) {
      if (ch === quote) quote = 0;
      continue;
    }
    if (ch === 34 || ch === 39) {
      quote = ch;
    } else if (ch === 62) {
      return { endIdx: i, selfClosing: i > idx && xml.charCodeAt(i - 1) === 47 };
    }
  }
  return null;
}

function findClosingTag(lowerXml, closePrefix, fromIdx) {
  let search = fromIdx;
  const prefixLen = closePrefix.length;
  const len = lowerXml.length;
  while (search < len) {
    const idx = lowerXml.indexOf(closePrefix, search);
    if (idx === -1) return null;
    let j = idx + prefixLen;
    while (j < len) {
      const c = lowerXml.charCodeAt(j);
      if (c === 32 || c === 9 || c === 10 || c === 13) {
        j++;
        continue;
      }
      if (c === 62) {
        return { startIdx: idx, endIdx: j };
      }
      break;
    }
    search = idx + prefixLen;
  }
  return null;
}

/**
 * Strictly O(N) single-pass removal of `<tagName .../>` and `<tagName ...>...</tagName>` blocks.
 * Enforces exact tag-name boundaries (`[\s/>]`, never matching `<f:meta>` as `<f>`),
 * respects quoted attributes, and bails out in O(1) when no closing tag exists ahead.
 */
function stripXmlTagBlocks(xml, tagName) {
  if (!xml) return '';
  const lower = toAsciiLower(xml);
  const openPrefix = `<${tagName.toLowerCase()}`;
  const closePrefix = `</${tagName.toLowerCase()}`;
  const openLen = openPrefix.length;
  if (!lower.includes(openPrefix)) return xml;

  const parts = [];
  let pos = 0;
  let lastCopied = 0;

  while (pos < xml.length) {
    const start = lower.indexOf(openPrefix, pos);
    if (start === -1) break;
    const afterName = start + openLen;
    if (afterName >= xml.length || !isXmlTagBoundaryChar(xml.charCodeAt(afterName))) {
      pos = afterName;
      continue;
    }
    const tagEnd = findOpeningTagEnd(xml, afterName);
    if (!tagEnd) break;
    if (tagEnd.selfClosing) {
      parts.push(xml.slice(lastCopied, start));
      pos = tagEnd.endIdx + 1;
      lastCopied = pos;
      continue;
    }
    const closeTag = findClosingTag(lower, closePrefix, tagEnd.endIdx + 1);
    if (!closeTag) break;
    parts.push(xml.slice(lastCopied, start));
    pos = closeTag.endIdx + 1;
    lastCopied = pos;
  }

  if (lastCopied === 0) return xml;
  parts.push(xml.slice(lastCopied));
  return parts.join('');
}

/**
 * Strictly O(N) single-pass iterator over `<tagName .../>` (`body = null`) and
 * `<tagName ...>body</tagName>` elements with exact tag-name boundaries and O(1) bailout.
 */
function forEachXmlElement(xml, tagName, onElem) {
  if (!xml) return;
  const lower = toAsciiLower(xml);
  const openPrefix = `<${tagName.toLowerCase()}`;
  const closePrefix = `</${tagName.toLowerCase()}`;
  const openLen = openPrefix.length;
  if (!lower.includes(openPrefix)) return;

  let pos = 0;
  while (pos < xml.length) {
    const start = lower.indexOf(openPrefix, pos);
    if (start === -1) break;
    const afterName = start + openLen;
    if (afterName >= xml.length || !isXmlTagBoundaryChar(xml.charCodeAt(afterName))) {
      pos = afterName;
      continue;
    }
    const tagEnd = findOpeningTagEnd(xml, afterName);
    if (!tagEnd) break;
    if (tagEnd.selfClosing) {
      const attrs = xml.slice(afterName, tagEnd.endIdx - 1);
      if (onElem(attrs, null) === false) break;
      pos = tagEnd.endIdx + 1;
      continue;
    }
    const closeTag = findClosingTag(lower, closePrefix, tagEnd.endIdx + 1);
    if (!closeTag) break;
    const attrs = xml.slice(afterName, tagEnd.endIdx);
    const body = xml.slice(tagEnd.endIdx + 1, closeTag.startIdx);
    if (onElem(attrs, body) === false) break;
    pos = closeTag.endIdx + 1;
  }
}

function firstXmlElementBody(xml, tagName) {
  let found = null;
  forEachXmlElement(xml, tagName, (_attrs, body) => {
    if (body !== null) {
      found = body;
      return false;
    }
    return undefined;
  });
  return found;
}

/**
 * Strictly O(N) single-pass quote-aware XML tag stripper.
 * Visits every character at most twice even on adversarial unclosed `<w:br ` / `<a:br ` / `<` runs
 * (with or without a trailing `>`), respects quoted `>` inside attributes, and emits `' '` for
 * lowercased tag names present in `spaceTagSet`.
 */
function stripXmlTagsToText(xml, spaceTagSet = null) {
  if (!xml || !xml.includes('<')) return xml || '';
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
      // Unclosed `<` fragment stays in [lastCopied..nextUnclosedAt); resume scanning at `<` (strictly O(N))
      pos = nextUnclosedAt;
      continue;
    }
    if (closedAt === -1) {
      break;
    }
    if (closedAt === start + 1) {
      pos = closedAt + 1;
      continue;
    }

    if (start > lastCopied) parts.push(xml.slice(lastCopied, start));
    if (spaceTagSet) {
      let nameEnd = start + 1;
      if (nameEnd < closedAt && xml.charCodeAt(nameEnd) === 47) nameEnd++; // leading '/'
      while (nameEnd < closedAt && !isXmlTagBoundaryChar(xml.charCodeAt(nameEnd))) nameEnd++;
      const tagName = toAsciiLower(xml.slice(start + 1, nameEnd));
      if (spaceTagSet.has(tagName)) parts.push(' ');
    }
    pos = closedAt + 1;
    lastCopied = pos;
  }

  if (lastCopied === 0) return xml;
  if (lastCopied < len) parts.push(xml.slice(lastCopied));
  return parts.join('');
}

/**
 * Strictly O(N) quote-aware XML attribute parser.
 * Prevents attribute values inside other quoted attributes (e.g. `custom="x t='e'"`) or
 * prefixed/suffixed attribute names (`x:t="e"`, `data-t="e"`) from spoofing `targetName`.
 */
function getXmlAttr(attrs, targetName) {
  if (!attrs || !targetName) return '';
  const targetLower = toAsciiLower(targetName);
  const len = attrs.length;
  let i = 0;

  while (i < len) {
    while (i < len) {
      const c = attrs.charCodeAt(i);
      if (c === 32 || c === 9 || c === 10 || c === 13 || c === 47) i++;
      else break;
    }
    if (i >= len) break;

    const nameStart = i;
    while (i < len) {
      const c = attrs.charCodeAt(i);
      if (c === 32 || c === 9 || c === 10 || c === 13 || c === 61 || c === 47) break;
      i++;
    }
    const name = attrs.slice(nameStart, i);

    while (i < len) {
      const c = attrs.charCodeAt(i);
      if (c === 32 || c === 9 || c === 10 || c === 13) i++;
      else break;
    }
    if (i >= len || attrs.charCodeAt(i) !== 61) {
      if (i === nameStart) i++;
      continue;
    }
    i++; // consume '='

    while (i < len) {
      const c = attrs.charCodeAt(i);
      if (c === 32 || c === 9 || c === 10 || c === 13) i++;
      else break;
    }
    if (i >= len) break;

    const q = attrs.charCodeAt(i);
    let val = '';
    if (q === 34 || q === 39) {
      const valStart = i + 1;
      const closeIdx = attrs.indexOf(q === 34 ? '"' : "'", valStart);
      if (closeIdx === -1) break;
      val = attrs.slice(valStart, closeIdx);
      i = closeIdx + 1;
    } else {
      const valStart = i;
      while (i < len) {
        const c = attrs.charCodeAt(i);
        if (c === 32 || c === 9 || c === 10 || c === 13 || c === 47) break;
        i++;
      }
      val = attrs.slice(valStart, i);
    }

    if (toAsciiLower(name) === targetLower) {
      return val;
    }
  }
  return '';
}

async function extractOoxmlExcerpt(filePath, maxChars = OOXML_EXCERPT_MAX_CHARS) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  if (!OOXML_EXTS.has(ext)) return '';

  const stat = await fs.promises.lstat(filePath);
  if (stat.isSymbolicLink() || !stat.isFile() || stat.size < 4 || stat.size > MAX_OOXML_FILE_BYTES) return '';

  const buf = await fs.promises.readFile(filePath);
  // Fast ZIP magic check (PK) — immediately skips non-ZIP & OLE2 encrypted Office files
  if (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b) return '';

  const zip = await JSZip.loadAsync(buf);
  const byLower = new Map(
    Object.keys(zip.files).map((k) => [k.replace(/\\/g, '/').toLowerCase(), k]),
  );

  const readPart = async (partPath) => {
    const key = zip.files[partPath] ? partPath : byLower.get(partPath.toLowerCase());
    if (!key) return '';
    const entry = zip.files[key];
    if (!entry || entry.dir) return '';
    const rawSize = entry._data?.uncompressedSize;
    if (Number.isFinite(rawSize) && rawSize > MAX_OOXML_XML_PART_BYTES) return '';
    const text = await entry.async('string');
    if (!text || text.length > MAX_OOXML_XML_PART_BYTES) return '';
    return text;
  };

  if (ext === '.docx') {
    const xml = await readPart('word/document.xml');
    if (!xml) return '';
    let cleaned = stripXmlComments(xml);
    cleaned = stripXmlTagBlocks(cleaned, 'w:instrText');
    cleaned = stripXmlTagBlocks(cleaned, 'w:delText');
    cleaned = stripXmlTagsToText(cleaned, DOCX_SPACE_TAGS);
    return normalizeAndTruncate(decodeXmlEntities(cleaned), maxChars);
  }

  if (ext === '.xlsx' || ext === '.xlsm') {
    const sharedStrings = [];
    const ssXml = await readPart('xl/sharedStrings.xml');
    if (ssXml) {
      const strippedSs = stripXmlTagBlocks(stripXmlComments(ssXml), 'rPh');
      forEachXmlElement(strippedSs, 'si', (_attrs, body) => {
        const inner = body ?? '';
        const text = decodeXmlEntities(stripXmlTagsToText(inner)).trim();
        sharedStrings.push(text);
        if (sharedStrings.length >= MAX_SHARED_STRINGS) return false;
        return undefined;
      });
    }

    const sheetEntries = [];
    for (const [lowerKey, origKey] of byLower.entries()) {
      const m = /^xl\/worksheets\/sheet(\d+)\.xml$/i.exec(lowerKey);
      if (m) sheetEntries.push({ num: Number(m[1]), key: origKey });
    }
    sheetEntries.sort((a, b) => a.num - b.num);

    const tokens = [];
    let accLen = 0;
    const stopLen = maxChars * 2;

    for (const sh of sheetEntries.slice(0, 3)) {
      if (accLen >= stopLen) break;
      const xml = await readPart(sh.key);
      if (!xml) continue;
      // Strip comments and <f> formula expressions (including self-closing shared formulas) while preserving cached <v> values
      const stripped = stripXmlTagBlocks(stripXmlComments(xml), 'f');
      forEachXmlElement(stripped, 'c', (attrs, body) => {
        if (!body) return undefined;
        const cellType = getXmlAttr(attrs, 't');
        if (cellType === 'e') return undefined;

        let val = '';
        if (cellType === 's') {
          const vBody = firstXmlElementBody(body, 'v');
          const vm = /^\s*(\d+)\s*$/.exec(vBody ?? '');
          if (vm) {
            const idx = Number(vm[1]);
            if (Number.isInteger(idx) && idx >= 0 && idx < sharedStrings.length) {
              val = sharedStrings[idx];
            }
          }
        } else if (cellType === 'inlineStr' || /<is(?=[\s/>])/i.test(body)) {
          const isBody = firstXmlElementBody(body, 'is');
          if (isBody !== null) {
            const cleanIs = stripXmlTagBlocks(isBody, 'rPh');
            val = decodeXmlEntities(stripXmlTagsToText(cleanIs)).trim();
          }
        } else {
          const vBody = firstXmlElementBody(body, 'v');
          if (vBody !== null) {
            val = decodeXmlEntities(vBody).trim();
          }
        }

        if (val) {
          tokens.push(val);
          accLen += val.length + 1;
          if (accLen >= stopLen) return false;
        }
        return undefined;
      });
    }

    if (tokens.length === 0 && sharedStrings.length > 0) {
      return normalizeAndTruncate(sharedStrings.filter(Boolean).slice(0, 60).join(' '), maxChars);
    }
    return normalizeAndTruncate(tokens.join(' '), maxChars);
  }

  if (ext === '.pptx') {
    const slideEntries = [];
    for (const [lowerKey, origKey] of byLower.entries()) {
      const m = /^ppt\/slides\/slide(\d+)\.xml$/i.exec(lowerKey);
      if (m) slideEntries.push({ num: Number(m[1]), key: origKey });
    }
    slideEntries.sort((a, b) => a.num - b.num);

    const parts = [];
    let accLen = 0;
    const stopLen = maxChars * 2;
    for (const sl of slideEntries.slice(0, 6)) {
      if (accLen >= stopLen) break;
      const xml = await readPart(sl.key);
      if (!xml) continue;
      const cleaned = stripXmlTagsToText(stripXmlComments(xml), PPTX_SPACE_TAGS);
      const text = decodeXmlEntities(cleaned).replace(/\s+/g, ' ').trim();
      if (text) {
        parts.push(text);
        accLen += text.length + 1;
      }
    }
    return normalizeAndTruncate(parts.join(' '), maxChars);
  }

  return '';
}

function pathExistsOrSymlink(p) {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return fs.existsSync(p);
  }
}

function isRegularNonSymlinkFile(filePath) {
  if (typeof filePath !== 'string' || !filePath.trim() || filePath.includes('\0')) return false;
  try {
    const st = fs.lstatSync(filePath);
    return !st.isSymbolicLink() && st.isFile();
  } catch {
    return false;
  }
}

function cleanArchiveName(name, fallback = '结果') {
  let s = [...String(name ?? '').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_').replace(/[. ]+$/, '').trim()]
    .slice(0, 120)
    .join('')
    .replace(/[. ]+$/, '');
  if (!s || s === '.' || s === '..') s = fallback;
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s)) s = `_${s}`;
  return s;
}

/**
 * Collision-safe destination path generator that checks `pathExistsOrSymlink()` (`fs.lstatSync`)
 * so dangling symlinks at archive destinations are never overwritten or destroyed.
 */
function freeArchivePath(dir, name) {
  const str = String(name ?? '');
  const ext = path.extname(str) || (/^\.[A-Za-z0-9]{1,8}$/.test(str) ? str : '');
  const rawStem = ext === str ? '' : str.slice(0, str.length - ext.length);
  const stem = cleanArchiveName(rawStem, '结果');
  const safeExt = ext ? `.${cleanArchiveName(ext.slice(1), 'out')}` : '';
  for (let i = 1; i < 500; i++) {
    const candidate = path.join(dir, i === 1 ? `${stem}${safeExt}` : `${stem} (${i})${safeExt}`);
    if (!pathExistsOrSymlink(candidate)) return candidate;
  }
  let suffix = 500;
  let fallback = path.join(dir, `${stem}-${Date.now()}${safeExt}`);
  while (pathExistsOrSymlink(fallback)) {
    fallback = path.join(dir, `${stem}-${Date.now()}_${suffix++}${safeExt}`);
  }
  return fallback;
}

/**
 * Verify `targetPath` is strictly inside `rootDir` with ZERO symlink segments strictly below `absRoot`.
 * Allows `rootDir` itself to be a valid symlinked directory (and, when `allowMissingTail` is true,
 * allows `rootDir` or trailing destination segments not to exist yet as long as no existing ancestor
 * is a dangling symlink or file collision).
 */
function isContainedNonSymlinkPath(rootDir, targetPath, { allowMissingTail = false, requireDirectory = false } = {}) {
  if (typeof rootDir !== 'string' || !rootDir.trim() || rootDir.includes('\0')) return false;
  if (typeof targetPath !== 'string' || !targetPath.trim() || targetPath.includes('\0')) return false;
  const absRoot = path.resolve(rootDir);
  const absTarget = path.resolve(targetPath);
  const rel = path.relative(absRoot, absTarget);
  if (!rel || rel === '.' || rel.startsWith('..') || path.isAbsolute(rel)) return false;

  let rootStat = null;
  try {
    rootStat = fs.statSync(absRoot);
  } catch (err) {
    if (err?.code !== 'ENOENT') return false;
    // Reject dangling symlink at rootDir itself
    try {
      const rootLstat = fs.lstatSync(absRoot);
      if (rootLstat.isSymbolicLink() || !rootLstat.isDirectory()) return false;
    } catch {
      // absRoot does not exist yet
    }
    if (!allowMissingTail) return false;
    // Ensure deepest existing ancestor of absRoot is a real directory (not a regular file)
    let anc = path.dirname(absRoot);
    while (anc) {
      try {
        const ancStat = fs.statSync(anc);
        return ancStat.isDirectory();
      } catch (ancErr) {
        if (ancErr?.code !== 'ENOENT') return false;
        try {
          if (fs.lstatSync(anc).isSymbolicLink()) return false;
        } catch {
          // keep walking up
        }
        const parent = path.dirname(anc);
        if (parent === anc) return false;
        anc = parent;
      }
    }
    return false;
  }
  if (!rootStat.isDirectory()) return false;

  let realRoot;
  try {
    realRoot = fs.realpathSync(absRoot);
  } catch {
    return false;
  }

  const parts = rel.split(path.sep).filter(Boolean);
  if (parts.length === 0) return false;

  let cur = absRoot;
  let deepestExisting = absRoot;
  for (let idx = 0; idx < parts.length; idx++) {
    cur = path.join(cur, parts[idx]);
    const isLast = idx === parts.length - 1;
    let st;
    try {
      st = fs.lstatSync(cur);
    } catch (err) {
      if (allowMissingTail && err?.code === 'ENOENT') {
        break;
      }
      return false;
    }
    if (st.isSymbolicLink()) return false;
    if (!isLast && !st.isDirectory()) return false;
    if (isLast && requireDirectory && !st.isDirectory()) return false;
    deepestExisting = cur;
  }

  let realDeepest;
  try {
    realDeepest = fs.realpathSync(deepestExisting);
  } catch {
    return false;
  }
  const rootPrefix = realRoot.endsWith(path.sep) ? realRoot : realRoot + path.sep;
  if (!allowMissingTail) {
    return realDeepest.startsWith(rootPrefix);
  }
  return realDeepest === realRoot || realDeepest.startsWith(rootPrefix);
}

function isContainedNonSymlinkSubdir(rootDir, targetDir) {
  return isContainedNonSymlinkPath(rootDir, targetDir, { allowMissingTail: false, requireDirectory: true });
}

/**
 * Non-destructive lock check: verifies the path is a regular non-symlink file and can be opened
 * for read/write (on Windows an open Office/PDF exclusive handle rejects r+ with EBUSY/EACCES/EPERM).
 */
export function isFileUnlocked(filePath) {
  try {
    if (!isRegularNonSymlinkFile(filePath)) return false;
    const fd = fs.openSync(filePath, 'r+');
    fs.closeSync(fd);
    return true;
  } catch {
    return false;
  }
}

export class AutoArchiver extends EventEmitter {
  #disposed = false;

  /**
   * @param {object} o
   * @param {() => { enabled?: boolean, rootDir?: string, countdownSec?: number, ignoredPaths?: string[] }} o.getConfig
   * @param {string} o.defaultRootDir
   * @param {string} o.historyFile
   * @param {(filePath: string) => boolean} [o.lockCheck]
   * @param {() => number} [o.now]
   * @param {boolean} [o.autoEnrich]
   */
  constructor({
    getConfig,
    defaultRootDir,
    historyFile,
    lockCheck = isFileUnlocked,
    now = Date.now,
    autoEnrich = false,
  } = {}) {
    super();
    this.getConfig = getConfig;
    this.defaultRootDir = defaultRootDir;
    this.historyFile = historyFile;
    this.lockCheck = lockCheck;
    this.now = now;
    this.autoEnrich = Boolean(autoEnrich);
    this.pending = new Map(); // jobId -> { jobId, filePath, fileName, app, category, destDir, destPath, createdAt, expiresAt, countdownSec, timer }
    this.knownRoots = new Set();
    this._persistedRoots = new Set();
    if (defaultRootDir) this.knownRoots.add(path.resolve(defaultRootDir));
    this.#loadKnownRoots();
    this.history = this.#loadHistory();
  }

  #rootsFile() {
    if (!this.historyFile) return '';
    return path.join(path.dirname(this.historyFile), `${path.basename(this.historyFile, path.extname(this.historyFile))}.roots.json`);
  }

  #loadKnownRoots() {
    const f = this.#rootsFile();
    if (!f || !fs.existsSync(f)) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (Array.isArray(parsed)) {
        for (const r of parsed) {
          if (typeof r === 'string' && r.trim() && !r.includes('\0') && path.isAbsolute(r)) {
            const abs = path.resolve(r);
            this.knownRoots.add(abs);
            this._persistedRoots.add(abs);
          }
        }
      }
    } catch {
      // ignore corrupt sidecar
    }
  }

  #rememberRoot(root) {
    if (typeof root !== 'string' || !root.trim() || root.includes('\0') || !path.isAbsolute(root)) return;
    const abs = path.resolve(root);
    this.knownRoots.add(abs);
    if (this._persistedRoots.has(abs)) return;
    this._persistedRoots.add(abs);
    const f = this.#rootsFile();
    if (!f) return;
    try {
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, JSON.stringify([...this._persistedRoots], null, 2), 'utf8');
    } catch {
      // best-effort persistence
    }
  }

  rootDir() {
    const cfg = this.getConfig?.() ?? {};
    return String(cfg.rootDir || '').trim() || this.defaultRootDir;
  }

  #loadHistory() {
    if (!this.historyFile || !fs.existsSync(this.historyFile)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(this.historyFile, 'utf8'));
      return Array.isArray(parsed)
        ? parsed.filter((x) => x && typeof x === 'object' && !Array.isArray(x))
        : [];
    } catch {
      return [];
    }
  }

  #saveHistory() {
    if (!this.historyFile) return;
    const dir = path.dirname(this.historyFile);
    fs.mkdirSync(dir, { recursive: true });
    const payload = JSON.stringify(this.history.slice(0, 200), null, 2);
    const tmp = `${this.historyFile}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}.tmp`;
    try {
      fs.writeFileSync(tmp, payload, 'utf8');
      fs.renameSync(tmp, this.historyFile);
    } catch {
      try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
      fs.writeFileSync(this.historyFile, payload, 'utf8');
    }
  }

  #computeDest(filePath, category, ts) {
    const root = this.rootDir();
    const ym = yearMonthOf(ts);
    const destDir = path.join(root, category, ym);
    const destPath = freeArchivePath(destDir, path.basename(filePath));
    return { destDir, destPath };
  }

  listPending() {
    const ts = this.now();
    return [...this.pending.values()].map((j) => ({
      jobId: j.jobId,
      filePath: j.filePath,
      fileName: j.fileName,
      app: j.app,
      category: j.category,
      destDir: j.destDir,
      destPath: j.destPath,
      secondsLeft: Math.max(0, Math.ceil((j.expiresAt - ts) / 1000)),
      countdownSec: j.countdownSec,
      expiresAt: j.expiresAt,
    }));
  }

  listHistory(limit = 50) {
    if (limit === Infinity) return [...this.history];
    const n = Number(limit);
    const cap = Number.isFinite(n) && n >= 0 ? Math.floor(n) : 50;
    return this.history.slice(0, cap);
  }

  /**
   * Filter and search archive ledger entries (newest `archivedAt` first).
   * @param {{ keyword?: string, category?: string, sinceMs?: number|string|Date|null, onlyActive?: boolean, limit?: number }} [options]
   * @returns {Array<object>}
   */
  queryHistory(options = {}) {
    const {
      keyword = '',
      category = '',
      sinceMs = null,
      onlyActive = true,
      limit = 50,
    } = options ?? {};

    let maxItems = 50;
    if (limit !== undefined && limit !== null && !(typeof limit === 'string' && limit.trim() === '')) {
      const n = Number(limit);
      if (n === Infinity) {
        maxItems = Infinity;
      } else if (n === -Infinity || n <= 0) {
        return [];
      } else if (Number.isFinite(n)) {
        const floored = Math.floor(n);
        if (floored <= 0) return [];
        maxItems = floored;
      }
    }

    let cutoff = null;
    if (sinceMs !== null && sinceMs !== undefined && sinceMs !== '') {
      if (sinceMs instanceof Date) {
        const t = sinceMs.getTime();
        if (Number.isFinite(t)) cutoff = t;
      } else if (typeof sinceMs === 'number') {
        if (Number.isFinite(sinceMs)) cutoff = sinceMs;
      } else if (typeof sinceMs === 'string') {
        const trimmed = sinceMs.trim();
        if (trimmed) {
          const asNum = /^-?\d+(?:\.\d+)?$/.test(trimmed) ? Number(trimmed) : Date.parse(trimmed);
          if (Number.isFinite(asNum)) cutoff = asNum;
        }
      }
    }

    const rawCat = String(category ?? '').trim();
    const catFilter = rawCat && rawCat.toLowerCase() !== 'all' && rawCat !== '全部' ? rawCat : '';

    const kwTokens = String(keyword ?? '')
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);

    const ordered = [...this.history].sort((a, b) => (Number(b?.archivedAt) || 0) - (Number(a?.archivedAt) || 0));

    const out = [];
    for (const entry of ordered) {
      if (!entry || typeof entry !== 'object') continue;
      if (onlyActive && entry.undoneAt) continue;
      if (catFilter && String(entry.category ?? '').trim() !== catFilter) continue;
      if (cutoff !== null) {
        const ts = Number(entry.archivedAt);
        if (!Number.isFinite(ts) || ts < cutoff) continue;
      }
      if (kwTokens.length) {
        const haystack = [
          entry.fileName,
          entry.category,
          entry.excerpt,
          entry.from,
          entry.to,
          entry.app,
        ]
          .map((v) => String(v ?? '').toLowerCase())
          .join('\n');
        if (!kwTokens.every((tok) => haystack.includes(tok))) continue;
      }
      out.push(entry);
      if (out.length >= maxItems) break;
    }
    return out;
  }

  /**
   * Called when `ActiveFileMonitor` detects a previously running file has closed.
   * Schedules the non-intrusive countdown toast (`countdownSec`, default 8s).
   */
  scheduleFromClosed(event) {
    const cfg = this.getConfig?.() ?? {};
    if (cfg.enabled === false) return { ok: false, skipped: true, reason: '自动归档已关闭' };
    const rawPath = String(event?.path ?? '').trim();
    if (!rawPath || rawPath.includes('\0')) return { ok: false, skipped: true, reason: '文件不存在' };
    const filePath = path.resolve(rawPath);
    if (!isRegularNonSymlinkFile(filePath)) {
      return { ok: false, skipped: true, reason: '文件不存在或非普通文件（目录或符号链接暂不归档）' };
    }
    const root = this.rootDir();
    if (isIgnoredSystemOrTempPath(filePath, { archiveRoot: root, ignoredPaths: cfg.ignoredPaths })) {
      return { ok: false, skipped: true, reason: '系统/临时文件或已在归档目录中' };
    }
    if (!this.lockCheck(filePath)) {
      return { ok: false, skipped: true, reason: '文件句柄尚未释放，暂不归档' };
    }
    // Avoid duplicating an already-pending job for the same file.
    for (const existing of this.pending.values()) {
      if (existing.filePath.toLowerCase() === filePath.toLowerCase()) {
        return { ok: true, duplicate: true, job: this.#publicJob(existing) };
      }
    }

    const ts = this.now();
    const category = normalizeCategory(event.category);
    const countdownSec = Math.max(0, Math.min(60, Number.isFinite(cfg.countdownSec) ? Number(cfg.countdownSec) : 8));
    const { destDir, destPath } = this.#computeDest(filePath, category, ts);
    const jobId = crypto.randomUUID();
    const job = {
      jobId,
      filePath,
      fileName: path.basename(filePath),
      app: String(event.app || ''),
      category,
      destDir,
      destPath,
      createdAt: ts,
      expiresAt: ts + countdownSec * 1000,
      countdownSec,
      timer: null,
    };

    if (countdownSec === 0) {
      this.pending.set(jobId, job);
      return this.archiveNow(jobId);
    }

    job.timer = setTimeout(() => {
      try {
        void this.archiveNow(jobId);
      } catch {
        // guard countdown callback from unexpected synchronous failures
      }
    }, countdownSec * 1000);
    job.timer.unref?.();
    this.pending.set(jobId, job);
    const pub = this.#publicJob(job);
    this.emit('pending', pub);
    return { ok: true, job: pub };
  }

  #publicJob(j) {
    return {
      jobId: j.jobId,
      filePath: j.filePath,
      fileName: j.fileName,
      app: j.app,
      category: j.category,
      destDir: j.destDir,
      destPath: j.destPath,
      secondsLeft: Math.max(0, Math.ceil((j.expiresAt - this.now()) / 1000)),
      countdownSec: j.countdownSec,
      expiresAt: j.expiresAt,
    };
  }

  /** Change destination category while countdown is active (extends countdown so user isn't raced). */
  changeCategory(jobId, newCategory) {
    const job = this.pending.get(jobId);
    if (!job) return { ok: false, error: '该待归档任务已结束或取消。' };
    const ts = this.now();
    job.category = normalizeCategory(newCategory);
    const { destDir, destPath } = this.#computeDest(job.filePath, job.category, ts);
    job.destDir = destDir;
    job.destPath = destPath;
    if (job.countdownSec > 0) {
      if (job.timer) clearTimeout(job.timer);
      job.expiresAt = ts + job.countdownSec * 1000;
      job.timer = setTimeout(() => {
        try {
          void this.archiveNow(jobId);
        } catch {
          // guard countdown callback from unexpected synchronous failures
        }
      }, job.countdownSec * 1000);
      job.timer.unref?.();
    }
    const pub = this.#publicJob(job);
    this.emit('pending-updated', pub);
    return { ok: true, job: pub };
  }

  cancelPending(jobId) {
    const job = this.pending.get(jobId);
    if (!job) return { ok: false, error: '未找到该待归档任务。' };
    clearTimeout(job.timer);
    this.pending.delete(jobId);
    this.emit('cancelled', { jobId, fileName: job.fileName });
    return { ok: true, jobId };
  }

  cancelAllPending(reason = '自动归档已关闭，已取消待归档任务。') {
    const jobs = [...this.pending.values()];
    for (const job of jobs) {
      clearTimeout(job.timer);
      this.pending.delete(job.jobId);
      this.emit('cancelled', { jobId: job.jobId, fileName: job.fileName, reason });
    }
    return { ok: true, cancelled: jobs.length };
  }

  /**
   * Synchronously archive a pending job (Trap T6: MUST remain strictly synchronous).
   * Records `sizeBytes` and bounded plain-text `excerpt` (or metadata fallback) synchronously.
   */
  archiveNow(jobId) {
    const job = this.pending.get(jobId);
    if (!job) return { ok: false, error: '待归档任务已过期或不存在。' };
    clearTimeout(job.timer);
    this.pending.delete(jobId);

    const cfg = this.getConfig?.() ?? {};
    if (cfg.enabled === false) {
      this.emit('cancelled', { jobId, fileName: job.fileName, reason: '自动归档已关闭' });
      return { ok: false, cancelled: true, error: '自动归档已关闭，已取消本次归档。' };
    }

    if (!isRegularNonSymlinkFile(job.filePath)) {
      return { ok: false, error: `文件「${job.fileName}」已不存在或非普通文件（目录或符号链接禁止归档）。` };
    }
    if (!this.lockCheck(job.filePath)) {
      return { ok: false, error: `文件「${job.fileName}」当前仍被占用，已跳过本次归档。` };
    }

    const ts = this.now();
    const root = this.rootDir();
    this.#rememberRoot(root);
    const { destDir, destPath } = this.#computeDest(job.filePath, job.category, ts);
    if (
      !isContainedNonSymlinkPath(root, destDir, { allowMissingTail: true, requireDirectory: true })
      || !isContainedNonSymlinkPath(root, destPath, { allowMissingTail: true })
    ) {
      return { ok: false, error: '归档目标路径非法、存在文件冲突或包含符号链接，已阻止归档。' };
    }

    let dirExisted = false;
    try {
      dirExisted = fs.existsSync(destDir);
      safeMoveFile(job.filePath, destPath);
    } catch (err) {
      return { ok: false, error: `归档移动失败：${err?.message || String(err)}` };
    }
    const { sizeBytes, excerpt } = captureSyncMetadata(destPath, job.fileName);

    const entry = {
      id: crypto.randomUUID(),
      fileName: job.fileName,
      app: job.app,
      category: job.category,
      from: job.filePath,
      to: destPath,
      destDir,
      archiveRoot: path.resolve(root),
      createdDir: !dirExisted,
      archivedAt: ts,
      undoneAt: null,
      sizeBytes,
      excerpt,
    };
    this.history.unshift(entry);
    try {
      this.#saveHistory();
    } catch {
      // keep in-memory ledger consistent even if disk history write fails transiently
    }
    this.emit('archived', entry);

    if (this.autoEnrich && !this.#disposed && OOXML_EXTS.has(path.extname(destPath).toLowerCase())) {
      void this.enrichEntryExcerpt(entry.id);
    }

    return {
      ok: true,
      entry,
      message: `已自动归档「${entry.fileName}」→ ${entry.category}/${yearMonthOf(ts)}`,
    };
  }

  /**
   * Optional non-blocking OOXML excerpt upgrade (`.docx`, `.xlsx`/`.xlsm`, `.pptx`).
   * Safe against corrupt/non-ZIP/missing/undone/disposed states — never throws.
   */
  async enrichEntryExcerpt(entryId) {
    try {
      if (this.#disposed || !entryId) return;
      const entry = this.history.find((h) => h?.id === entryId);
      if (!entry || entry.undoneAt) return;
      const filePath = String(entry.to || '');
      const ext = path.extname(filePath || entry.fileName || '').toLowerCase();
      if (!OOXML_EXTS.has(ext) || !filePath) return;

      const extracted = await extractOoxmlExcerpt(filePath, OOXML_EXCERPT_MAX_CHARS);
      // Re-check invariants AFTER await in case undoArchive() or dispose() ran mid-flight
      if (this.#disposed || !extracted) return;
      const current = this.history.find((h) => h?.id === entryId);
      if (!current || current.undoneAt) return;
      if (current.excerpt === extracted) return;

      current.excerpt = extracted;
      this.#saveHistory();
      this.emit('enriched', current);
    } catch {
      // Never throw on corrupt, missing, locked, or unreadable OOXML files
    }
  }

  undoArchive(entryId) {
    if (!entryId) return { ok: false, error: '未找到该归档记录。' };
    const entry = this.history.find((h) => h?.id === entryId);
    if (!entry) return { ok: false, error: '未找到该归档记录。' };
    if (entry.undoneAt) return { ok: false, error: '该条归档记录已撤回。' };
    if (
      typeof entry.to !== 'string' || !entry.to.trim() || entry.to.includes('\0') || !path.isAbsolute(entry.to)
      || typeof entry.from !== 'string' || !entry.from.trim() || entry.from.includes('\0') || !path.isAbsolute(entry.from)
    ) {
      return { ok: false, error: '归档记录路径已损坏。' };
    }
    const candidateRoots = [];
    const addCandidateRoot = (r) => {
      if (typeof r !== 'string' || !r.trim() || r.includes('\0') || !path.isAbsolute(r)) return;
      const abs = path.resolve(r);
      if (!candidateRoots.includes(abs)) candidateRoots.push(abs);
    };
    addCandidateRoot(this.rootDir());
    addCandidateRoot(this.defaultRootDir);
    for (const r of this.knownRoots) addCandidateRoot(r);

    const matchedRoot = candidateRoots.find((cand) => isContainedNonSymlinkPath(cand, entry.to, { allowMissingTail: false }));
    if (!matchedRoot) {
      return { ok: false, error: '归档目标路径超出归档根目录范围或包含符号链接，已阻止撤销。' };
    }
    const absFrom = path.resolve(entry.from);
    for (const checkRoot of [matchedRoot, path.resolve(this.rootDir())]) {
      const relFrom = path.relative(checkRoot, absFrom);
      const fromInsideRoot = Boolean(relFrom) && relFrom !== '.' && !relFrom.startsWith('..') && !path.isAbsolute(relFrom);
      if (absFrom === checkRoot || (fromInsideRoot && !isContainedNonSymlinkPath(checkRoot, entry.from, { allowMissingTail: true }))) {
        return { ok: false, error: '原文件路径非法或包含归档目录内符号链接，已阻止撤销。' };
      }
    }
    let toLstat = null;
    try { toLstat = fs.lstatSync(entry.to); } catch { toLstat = null; }
    if (!toLstat || toLstat.isSymbolicLink() || !toLstat.isFile()) {
      return { ok: false, error: '归档目标文件已不存在或已被移动。' };
    }
    if (pathExistsOrSymlink(entry.from)) {
      return { ok: false, error: '原位置已存在同名文件，无法撤销归档。' };
    }

    try {
      safeMoveFile(entry.to, entry.from);
    } catch (err) {
      return { ok: false, error: `撤销归档移动失败：${err?.message || String(err)}` };
    }
    if (entry.createdDir && typeof entry.destDir === 'string' && entry.destDir.trim()) {
      try {
        if (
          isContainedNonSymlinkSubdir(matchedRoot, entry.destDir)
          && fs.readdirSync(entry.destDir).length === 0
        ) {
          fs.rmdirSync(entry.destDir);
        }
      } catch {
        // leave non-empty or invalid archive folder intact
      }
    }
    entry.undoneAt = this.now();
    this.#saveHistory();
    this.emit('undone', entry);
    return { ok: true, entry, message: `已撤回归档，「${entry.fileName}」已恢复至原目录。` };
  }

  dispose() {
    this.#disposed = true;
    for (const job of this.pending.values()) clearTimeout(job.timer);
    this.pending.clear();
  }
}
