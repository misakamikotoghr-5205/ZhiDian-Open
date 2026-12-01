// Standard modular Skills registry for ZhiDian v1.0.
// Discovers skill folders (`skills/<id>/SKILL.md` + optional `skill.json`) from both the app's
// built-in skills directory and an optional user skills directory, validates metadata, tracks
// enabled/disabled toggles, and exposes tool schemas to the overlay, agent planner, and MCP server.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const USER_SKILL_ID_RE = /^[a-z0-9][a-z0-9_-]{1,47}$/;
const WINDOWS_RESERVED_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const MAX_TRIGGERS = 12;
const MAX_STEPS = 12;
const MAX_ACTIONS = 12;
const MAX_MODELS = 12;
const MAX_INSTRUCTIONS_CHARS = 8000;
const MAX_SKILL_FILE_BYTES = 64 * 1024;
const DEFAULT_USER_SKILL_MODELS = Object.freeze(['qwen3.5-9b-fused', 'qwen3.5-9b', 'qwen3.5-4b']);
const BUNDLED_BUILTIN_SKILLS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../skills',
);
const DEFAULT_BUILTIN_SKILL_IDS = new Set([
  'auto-archiver',
  'file-organizer',
  'image-studio',
  'office-docs',
  'process-interact',
  'vision-grounding',
]);

function unquoteYamlScalar(raw) {
  const s = String(raw ?? '').trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    try {
      const parsed = JSON.parse(s);
      return typeof parsed === 'string' ? parsed : s.slice(1, -1);
    } catch {
      return s.slice(1, -1);
    }
  }
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) {
    return s.slice(1, -1);
  }
  return s;
}

function sanitizeYamlScalar(raw, maxLen = 300) {
  return String(raw ?? '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .replace(/[\r\n\u0085\u2028\u2029]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function yamlQuote(raw, maxLen = 300) {
  return JSON.stringify(sanitizeYamlScalar(raw, maxLen));
}

function safeLstat(p) {
  try {
    return fs.lstatSync(p);
  } catch {
    return null;
  }
}

function writeFileAtomic(filePath, content) {
  const tmp = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}.tmp`;
  try {
    fs.writeFileSync(tmp, content, 'utf8');
    fs.renameSync(tmp, filePath);
  } catch (err) {
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch { /* ignore */ }
    throw err;
  }
}

function sanitizeStringList(list, maxItems, maxItemLen) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const clean = sanitizeYamlScalar(item, maxItemLen);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out;
}

function sanitizeActions(actions) {
  if (!Array.isArray(actions)) return [];
  const out = [];
  for (const a of actions) {
    if (!a || typeof a !== 'object') continue;
    const id = sanitizeYamlScalar(a.id, 64);
    if (!id) continue;
    const risk = a.risk === 'high' || a.risk === 'low' ? a.risk : 'medium';
    out.push({
      id,
      label: sanitizeYamlScalar(a.label || id, 80) || id,
      risk,
    });
    if (out.length >= MAX_ACTIONS) break;
  }
  return out;
}

function sanitizeSteps(steps) {
  if (!Array.isArray(steps)) return [];
  const out = [];
  for (const s of steps) {
    if (!s || typeof s !== 'object') continue;
    const kind = sanitizeYamlScalar(s.kind, 40);
    if (!kind) continue;
    const clean = {
      kind,
      engine: sanitizeYamlScalar(s.engine || (kind.startsWith('uia_') ? 'uia' : 'sendinput'), 24),
      risk: s.risk === 'high' || s.risk === 'low' ? s.risk : 'medium',
      reason: sanitizeYamlScalar(s.reason || '', 300),
    };
    for (const numKey of ['x', 'y', 'normX', 'normY', 'toX', 'toY', 'delta']) {
      const rawNum = s[numKey];
      if (typeof rawNum === 'number' && Number.isFinite(rawNum)) {
        clean[numKey] = rawNum;
      } else if (typeof rawNum === 'string' && rawNum.trim() !== '') {
        const parsedNum = Number(rawNum);
        if (Number.isFinite(parsedNum)) clean[numKey] = parsedNum;
      }
    }
    if (s.text !== undefined && s.text !== '') {
      clean.text = String(s.text).replace(/\0/g, '').slice(0, 2000);
    }
    if (s.keys !== undefined && s.keys !== '') {
      clean.keys = sanitizeYamlScalar(s.keys, 64);
    }
    if (s.controlId !== undefined && s.controlId !== '') {
      clean.controlId = sanitizeYamlScalar(s.controlId, 128);
    }
    if (s.controlName !== undefined && s.controlName !== '') {
      clean.controlName = sanitizeYamlScalar(s.controlName, 128);
    }
    if (s.direction === 'up' || s.direction === 'down') {
      clean.direction = s.direction;
    }
    out.push(clean);
    if (out.length >= MAX_STEPS) break;
  }
  return out;
}

function getEffectiveDefaultBuiltinIds() {
  const ids = new Set(DEFAULT_BUILTIN_SKILL_IDS);
  try {
    if (fs.existsSync(BUNDLED_BUILTIN_SKILLS_DIR)) {
      for (const entry of fs.readdirSync(BUNDLED_BUILTIN_SKILLS_DIR, { withFileTypes: true })) {
        if (entry.isDirectory() && USER_SKILL_ID_RE.test(entry.name)) {
          ids.add(entry.name);
        }
      }
    }
  } catch {
    // keep static defaults
  }
  return ids;
}

function canonicalizePath(targetPath, depth = 0) {
  if (typeof targetPath !== 'string' || !targetPath.trim() || targetPath.includes('\0')) return '';
  let cur = path.resolve(targetPath);
  const tail = [];
  while (true) {
    const st = safeLstat(cur);
    if (st || fs.existsSync(cur)) {
      let realCur;
      try {
        realCur = fs.realpathSync(cur);
      } catch {
        if (st?.isSymbolicLink() && depth < 16) {
          try {
            const linkTarget = fs.readlinkSync(cur);
            const parentDir = path.dirname(cur);
            let realParent;
            try {
              realParent = fs.realpathSync(parentDir);
            } catch {
              realParent = parentDir !== cur
                ? (canonicalizePath(parentDir, depth + 1) || parentDir)
                : parentDir;
            }
            const resolvedLink = path.resolve(realParent, linkTarget);
            const joined = tail.length ? path.join(resolvedLink, ...tail) : resolvedLink;
            return canonicalizePath(joined, depth + 1);
          } catch {
            // fall through to parent walk
          }
        }
        const parent = path.dirname(cur);
        if (parent === cur) return tail.length ? path.join(cur, ...tail) : cur;
        tail.unshift(path.basename(cur));
        cur = parent;
        continue;
      }
      return tail.length ? path.join(realCur, ...tail) : realCur;
    }
    const parent = path.dirname(cur);
    if (parent === cur) {
      return tail.length ? path.join(cur, ...tail) : cur;
    }
    tail.unshift(path.basename(cur));
    cur = parent;
  }
}

function isWithinOrEqualDir(targetPath, rootDir) {
  if (!targetPath || !rootDir) return false;
  const realTarget = canonicalizePath(targetPath);
  const realRoot = canonicalizePath(rootDir);
  if (!realTarget || !realRoot) return false;
  const normTarget = process.platform === 'win32' ? realTarget.toLowerCase() : realTarget;
  const normRoot = process.platform === 'win32' ? realRoot.toLowerCase() : realRoot;
  const rootPrefix = normRoot.endsWith(path.sep) ? normRoot : normRoot + path.sep;
  return normTarget === normRoot || normTarget.startsWith(rootPrefix);
}

function normalizeProtectedDirs(protectedDirs) {
  const dirs = [BUNDLED_BUILTIN_SKILLS_DIR];
  if (Array.isArray(protectedDirs) || protectedDirs instanceof Set) {
    for (const d of protectedDirs) {
      if (typeof d === 'string' && d.trim() && !d.includes('\0')) {
        dirs.push(path.resolve(d));
      }
    }
  }
  return dirs;
}

function isProtectedPath(targetPath, protectedDirs) {
  for (const pDir of protectedDirs) {
    if (isWithinOrEqualDir(targetPath, pDir)) return true;
  }
  return false;
}

function isLexicalWithinOrEqual(candidatePath, baseDir) {
  if (typeof candidatePath !== 'string' || !candidatePath.trim() || candidatePath.includes('\0')) return false;
  if (typeof baseDir !== 'string' || !baseDir.trim() || baseDir.includes('\0')) return false;
  const resolvedCandidate = path.resolve(candidatePath);
  const resolvedBase = path.resolve(baseDir);
  const normCandidate = process.platform === 'win32' ? resolvedCandidate.toLowerCase() : resolvedCandidate;
  const normBase = process.platform === 'win32' ? resolvedBase.toLowerCase() : resolvedBase;
  const basePrefix = normBase.endsWith(path.sep) ? normBase : normBase + path.sep;
  return normCandidate === normBase || normCandidate.startsWith(basePrefix);
}

function overlapsProtectedDir(targetPath, protectedDirs) {
  for (const pDir of protectedDirs) {
    if (
      isWithinOrEqualDir(targetPath, pDir)
      || isWithinOrEqualDir(pDir, targetPath)
      || isLexicalWithinOrEqual(targetPath, pDir)
      || isLexicalWithinOrEqual(pDir, targetPath)
    ) {
      return true;
    }
    // Walk lexical ancestors of pDir so a wrapper directory hosting a nested symlink along
    // builtinDir's configured path cannot be deleted/overwritten even via an outer symlink alias.
    let anc = path.resolve(pDir);
    while (anc) {
      if (isWithinOrEqualDir(anc, targetPath)) return true;
      const parent = path.dirname(anc);
      if (parent === anc) break;
      anc = parent;
    }
  }
  return false;
}

function isNonSymlinkRegularFile(filePath) {
  const st = safeLstat(filePath);
  return Boolean(st && !st.isSymbolicLink() && st.isFile());
}

function normalizeBuiltinIdSet(builtinIds) {
  const merged = new Set();
  for (const v of getEffectiveDefaultBuiltinIds()) merged.add(String(v).toLowerCase());
  if (builtinIds instanceof Set) {
    for (const v of builtinIds) merged.add(String(v).toLowerCase());
  } else if (Array.isArray(builtinIds)) {
    for (const v of builtinIds) merged.add(String(v).toLowerCase());
  }
  return merged;
}

function validateUserSkillId(id, builtinIds) {
  if (typeof id !== 'string' || !USER_SKILL_ID_RE.test(id)) {
    return { ok: false, error: 'Skill ID 无效：仅支持 2-48 位小写字母、数字、下划线或短横线，且须以字母或数字开头。' };
  }
  if (WINDOWS_RESERVED_RE.test(id)) {
    return { ok: false, error: `Skill ID「${id}」为系统保留设备名，禁止使用。` };
  }
  if (builtinIds.has(id.toLowerCase())) {
    return { ok: false, error: `内置 Skill「${id}」不可覆盖或删除。` };
  }
  return { ok: true };
}

function resolveSafeSkillDir(userSkillsDir, id, { createRoot = false } = {}) {
  if (typeof userSkillsDir !== 'string' || !userSkillsDir.trim() || userSkillsDir.includes('\0')) {
    return { ok: false, error: '用户 Skill 目录路径无效。' };
  }
  const rootDir = path.resolve(userSkillsDir);
  const skillDir = path.resolve(rootDir, id);

  // Strict lexical containment before touching the filesystem
  if (!skillDir.startsWith(rootDir + path.sep) || path.dirname(skillDir) !== rootDir) {
    return { ok: false, error: 'Skill 目录路径越界，已拒绝操作。' };
  }

  let rootLstat = safeLstat(rootDir);
  if (rootLstat) {
    if (rootLstat.isSymbolicLink()) {
      return { ok: false, error: '用户 Skill 根目录为符号链接，已拒绝操作。' };
    }
    if (!rootLstat.isDirectory()) {
      return { ok: false, error: '用户 Skill 根目录不是有效文件夹。' };
    }
  } else {
    if (!createRoot) {
      return { ok: false, error: `未找到用户 Skill「${id}」。` };
    }
    fs.mkdirSync(rootDir, { recursive: true });
    rootLstat = safeLstat(rootDir);
    if (!rootLstat || rootLstat.isSymbolicLink() || !rootLstat.isDirectory()) {
      return { ok: false, error: '无法安全创建用户 Skill 根目录。' };
    }
  }

  const realRoot = fs.realpathSync(rootDir);
  const skillLstat = safeLstat(skillDir);
  if (skillLstat) {
    if (skillLstat.isSymbolicLink()) {
      return { ok: false, error: `目标 Skill 目录「${id}」为符号链接，已拒绝操作。` };
    }
    if (!skillLstat.isDirectory()) {
      return { ok: false, error: `目标 Skill 路径「${id}」不是目录。` };
    }
    const realSkill = fs.realpathSync(skillDir);
    if (!realSkill.startsWith(realRoot + path.sep) || path.dirname(realSkill) !== realRoot) {
      return { ok: false, error: '目标 Skill 真实路径超出用户 Skill 根目录，已拒绝操作。' };
    }
  } else if (!createRoot) {
    return { ok: false, error: `未找到用户 Skill「${id}」。` };
  }

  return { ok: true, rootDir, realRoot, skillDir, existed: Boolean(skillLstat) };
}

function renderSkillMarkdown(record) {
  const lines = [
    '---',
    `name: ${yamlQuote(record.id, 48)}`,
    `title: ${yamlQuote(record.name, 80)}`,
    `description: ${yamlQuote(record.description, 300)}`,
    `category: ${yamlQuote(record.category, 32)}`,
    `version: ${yamlQuote(record.version, 24)}`,
  ];
  if (record.models.length) {
    lines.push('models:');
    for (const m of record.models) lines.push(`  - ${yamlQuote(m, 64)}`);
  } else {
    lines.push('models: []');
  }
  if (record.triggers.length) {
    lines.push('triggers:');
    for (const t of record.triggers) lines.push(`  - ${yamlQuote(t, 64)}`);
  } else {
    lines.push('triggers: []');
  }
  lines.push('---', '');

  if (record.instructions) {
    return `${lines.join('\n')}${record.instructions}\n`;
  }

  const body = [`# ${record.name}`];
  if (record.description) body.push('', record.description);
  if (record.steps.length) {
    body.push('', '## Steps');
    record.steps.forEach((st, idx) => {
      const detail = st.reason || st.keys || st.controlName || st.text || '';
      body.push(`${idx + 1}. \`${st.kind}\`${detail ? ` — ${detail}` : ''}`);
    });
  }
  return `${lines.join('\n')}${body.join('\n')}\n`;
}

/**
 * Validate, sanitize, and atomically persist a user-authored Skill (`SKILL.md` + `skill.json`)
 * inside `userSkillsDir/<id>`. Enforces strict ID rules, Windows reserved-name rejection,
 * builtin immutability, path/symlink containment, YAML injection prevention, and field caps.
 */
export function saveUserSkill(userSkillsDir, spec, { builtinIds = new Set(), protectedDirs = [] } = {}) {
  if (!spec || typeof spec !== 'object') {
    return { ok: false, error: 'Skill 配置对象无效。' };
  }
  const id = typeof spec.id === 'string' ? spec.id : '';
  const builtins = normalizeBuiltinIdSet(builtinIds);
  const idCheck = validateUserSkillId(id, builtins);
  if (!idCheck.ok) return idCheck;

  if (typeof userSkillsDir !== 'string' || !userSkillsDir.trim() || userSkillsDir.includes('\0')) {
    return { ok: false, error: '用户 Skill 目录路径无效。' };
  }
  const pDirs = normalizeProtectedDirs(protectedDirs);
  const candidateSkillDir = path.resolve(path.resolve(userSkillsDir), id);
  if (isProtectedPath(userSkillsDir, pDirs) || overlapsProtectedDir(candidateSkillDir, pDirs)) {
    return { ok: false, error: '禁止直接写入内置 Skills 目录或其上级目录。' };
  }

  let resolved;
  try {
    resolved = resolveSafeSkillDir(userSkillsDir, id, { createRoot: true });
  } catch (err) {
    return { ok: false, error: `校验用户 Skill 目录失败：${err?.message || String(err)}` };
  }
  if (!resolved.ok) return resolved;
  if (overlapsProtectedDir(resolved.skillDir, pDirs)) {
    return { ok: false, error: '禁止直接写入内置 Skills 目录或其上级目录。' };
  }

  const { realRoot, skillDir, existed } = resolved;
  try {
    if (!existed) {
      fs.mkdirSync(skillDir, { recursive: true });
      const createdLstat = safeLstat(skillDir);
      if (!createdLstat || createdLstat.isSymbolicLink() || !createdLstat.isDirectory()) {
        return { ok: false, error: '目标 Skill 目录校验失败。' };
      }
      const realSkill = fs.realpathSync(skillDir);
      if (!realSkill.startsWith(realRoot + path.sep) || path.dirname(realSkill) !== realRoot) {
        return { ok: false, error: '目标 Skill 真实路径超出用户 Skill 根目录，已拒绝写入。' };
      }
    }

    const mdPath = path.join(skillDir, 'SKILL.md');
    const jsonPath = path.join(skillDir, 'skill.json');
    if (safeLstat(mdPath)?.isSymbolicLink() || safeLstat(jsonPath)?.isSymbolicLink()) {
      return { ok: false, error: '目标 Skill 文件为符号链接，已拒绝覆盖。' };
    }

    const name = sanitizeYamlScalar(spec.name, 80) || id;
    const description = sanitizeYamlScalar(spec.description, 300);
    const category = sanitizeYamlScalar(spec.category || 'custom', 32).replace(/[^a-z0-9_-]/gi, '').toLowerCase() || 'custom';
    const version = sanitizeYamlScalar(spec.version || '1.0.0', 24) || '1.0.0';
    const models = Array.isArray(spec.models)
      ? sanitizeStringList(spec.models, MAX_MODELS, 64)
      : [...DEFAULT_USER_SKILL_MODELS];
    const triggers = sanitizeStringList(spec.triggers, MAX_TRIGGERS, 64);
    const steps = sanitizeSteps(spec.steps);
    const actions = sanitizeActions(spec.actions);
    const instructions = String(spec.instructions ?? '')
      .replace(/\0/g, '')
      .replace(/\r\n/g, '\n')
      .trim()
      .slice(0, MAX_INSTRUCTIONS_CHARS);

    const manifest = {
      id,
      name,
      description,
      category,
      version,
      models,
      triggers,
      actions,
      ...(steps.length ? { steps } : {}),
    };
    const markdown = renderSkillMarkdown({ ...manifest, steps, instructions });

    writeFileAtomic(mdPath, markdown);
    writeFileAtomic(jsonPath, `${JSON.stringify(manifest, null, 2)}\n`);

    const loaded = loadSkillDir(skillDir, 'user');
    if (!loaded) {
      return { ok: false, error: '写入 Skill 后校验加载失败。' };
    }
    return { ok: true, skill: loaded, dir: skillDir };
  } catch (err) {
    return { ok: false, error: `保存用户 Skill 失败：${err?.message || String(err)}` };
  }
}

/**
 * Safely delete a user-authored Skill directory under `userSkillsDir/<id>`.
 * Refuses invalid IDs, Windows reserved names, builtin IDs, and symlinks/escapes.
 */
export function deleteUserSkill(userSkillsDir, id, { builtinIds = new Set(), protectedDirs = [] } = {}) {
  const builtins = normalizeBuiltinIdSet(builtinIds);
  const idCheck = validateUserSkillId(id, builtins);
  if (!idCheck.ok) return idCheck;

  if (typeof userSkillsDir !== 'string' || !userSkillsDir.trim() || userSkillsDir.includes('\0')) {
    return { ok: false, error: '用户 Skill 目录路径无效。' };
  }
  const pDirs = normalizeProtectedDirs(protectedDirs);
  const candidateSkillDir = path.resolve(path.resolve(userSkillsDir), id);
  if (isProtectedPath(userSkillsDir, pDirs) || overlapsProtectedDir(candidateSkillDir, pDirs)) {
    return { ok: false, error: '禁止删除内置 Skills 目录或其上级目录。' };
  }

  let resolved;
  try {
    resolved = resolveSafeSkillDir(userSkillsDir, id, { createRoot: false });
  } catch (err) {
    return { ok: false, error: `校验用户 Skill 目录失败：${err?.message || String(err)}` };
  }
  if (!resolved.ok) return resolved;
  if (overlapsProtectedDir(resolved.skillDir, pDirs)) {
    return { ok: false, error: '禁止删除内置 Skills 目录或其上级目录。' };
  }

  const hasSkillMarker = isNonSymlinkRegularFile(path.join(resolved.skillDir, 'SKILL.md'))
    || isNonSymlinkRegularFile(path.join(resolved.skillDir, 'skill.json'));
  if (!hasSkillMarker) {
    return { ok: false, error: `目标目录「${id}」不是有效的 Skill 目录（缺少 SKILL.md 或 skill.json），已拒绝删除。` };
  }

  try {
    fs.rmSync(resolved.skillDir, { recursive: true, force: true });
    return { ok: true, id };
  } catch (err) {
    return { ok: false, error: `删除用户 Skill 失败：${err?.message || String(err)}` };
  }
}

/** Minimal zero-dependency YAML frontmatter parser for SKILL.md files. */
export function parseSkillFrontmatter(markdown) {
  const text = String(markdown ?? '').replace(/^\uFEFF/, '');
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!match) return { meta: {}, body: text.trim() };
  const meta = {};
  let currentKey = '';
  for (const rawLine of match[1].split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const listItem = /^\s*-\s+(.*)$/.exec(line);
    if (listItem && currentKey) {
      if (!Array.isArray(meta[currentKey])) meta[currentKey] = [];
      meta[currentKey].push(unquoteYamlScalar(listItem[1]));
      continue;
    }
    const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (!kv) continue;
    currentKey = kv[1];
    const val = kv[2].trim();
    if (!val) {
      meta[currentKey] = [];
    } else if (val.startsWith('[') && val.endsWith(']')) {
      meta[currentKey] = val
        .slice(1, -1)
        .split(',')
        .map((s) => unquoteYamlScalar(s))
        .filter(Boolean);
    } else if (val === 'true' || val === 'false') {
      meta[currentKey] = val === 'true';
    } else {
      meta[currentKey] = unquoteYamlScalar(val);
    }
  }
  return { meta, body: match[2].trim() };
}

function readSafeSkillFile(filePath) {
  const st = safeLstat(filePath);
  if (!st) return { exists: false, invalid: false, text: null };
  if (st.isSymbolicLink() || !st.isFile() || st.size > MAX_SKILL_FILE_BYTES) {
    return { exists: true, invalid: true, text: null };
  }
  try {
    const buf = fs.readFileSync(filePath);
    if (buf.length > MAX_SKILL_FILE_BYTES) {
      return { exists: true, invalid: true, text: null };
    }
    return { exists: true, invalid: false, text: buf.toString('utf8') };
  } catch {
    return { exists: true, invalid: true, text: null };
  }
}

function loadSkillDir(dir, source) {
  const dirSt = safeLstat(dir);
  if (!dirSt || dirSt.isSymbolicLink() || !dirSt.isDirectory()) return null;

  const skillMd = path.join(dir, 'SKILL.md');
  const skillJson = path.join(dir, 'skill.json');

  const mdRead = readSafeSkillFile(skillMd);
  if (mdRead.invalid) return null;
  const jsonRead = readSafeSkillFile(skillJson);
  if (jsonRead.invalid) return null;

  if (!mdRead.exists && !jsonRead.exists) return null;

  let mdMeta = {};
  let instructions = '';
  if (mdRead.exists) {
    try {
      const parsed = parseSkillFrontmatter(mdRead.text);
      mdMeta = parsed.meta;
      instructions = parsed.body;
    } catch {
      return null;
    }
  }

  let manifest = {};
  if (jsonRead.exists) {
    try {
      const parsed = JSON.parse(jsonRead.text);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      manifest = parsed;
    } catch {
      return null;
    }
  }

  const id = String(manifest.id || mdMeta.name || path.basename(dir)).trim();
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(id)) return null;

  const actions = (Array.isArray(manifest.actions) ? manifest.actions : [])
    .filter((a) => a && typeof a === 'object' && !Array.isArray(a));

  return {
    id,
    name: String(manifest.name || mdMeta.title || id),
    description: String(manifest.description || mdMeta.description || ''),
    category: String(manifest.category || mdMeta.category || 'general'),
    version: String(manifest.version || mdMeta.version || '1.0.0'),
    models: Array.isArray(manifest.models) ? manifest.models : Array.isArray(mdMeta.models) ? mdMeta.models : [],
    triggers: Array.isArray(manifest.triggers) ? manifest.triggers : Array.isArray(mdMeta.triggers) ? mdMeta.triggers : [],
    actions,
    steps: Array.isArray(manifest.steps) ? manifest.steps : [],
    instructions,
    source,
    dir,
  };
}

export class SkillsRegistry {
  /**
   * @param {object} o
   * @param {string[]} o.dirs         Ordered directories to scan (later directories override earlier ones by id)
   * @param {() => string[]} [o.getDisabled]  Returns array of disabled skill IDs from settings
   */
  constructor({ dirs = [], getDisabled = () => [] } = {}) {
    this.dirs = dirs.filter(Boolean);
    this.builtinDir = this.dirs.length > 0 ? path.resolve(this.dirs[0]) : '';
    this.userDirs = new Set();
    for (const d of this.dirs.slice(1)) {
      const resolved = path.resolve(d);
      if (this.builtinDir && isWithinOrEqualDir(resolved, this.builtinDir)) continue;
      this.userDirs.add(resolved);
    }
    this.builtinIds = new Set();
    this.getDisabled = getDisabled;
    this.skills = new Map();
    this.reload();
  }

  get userSkillsDir() {
    for (const d of this.dirs.slice(1)) {
      if (!this.builtinDir || !isWithinOrEqualDir(d, this.builtinDir)) return d;
    }
    for (const d of this.userDirs) return d;
    return '';
  }

  #isBuiltinDir(dirPath) {
    if (this.builtinDir && isWithinOrEqualDir(dirPath, this.builtinDir)) return true;
    if (isWithinOrEqualDir(dirPath, BUNDLED_BUILTIN_SKILLS_DIR)) return true;
    return false;
  }

  #protectedDirs() {
    return this.builtinDir
      ? [this.builtinDir, BUNDLED_BUILTIN_SKILLS_DIR]
      : [BUNDLED_BUILTIN_SKILLS_DIR];
  }

  reload() {
    this.skills.clear();
    this.builtinIds.clear();
    const builtinIdsLower = new Set(
      [...getEffectiveDefaultBuiltinIds()].map((s) => String(s).toLowerCase()),
    );
    for (let i = 0; i < this.dirs.length; i++) {
      const root = this.dirs[i];
      if (!fs.existsSync(root)) continue;
      let entries = [];
      try {
        entries = fs.readdirSync(root, { withFileTypes: true });
      } catch {
        continue;
      }
      const isBuiltinRoot = Boolean(this.builtinDir && isWithinOrEqualDir(root, this.builtinDir));
      const source = isBuiltinRoot ? 'builtin' : 'user';
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const loaded = loadSkillDir(path.join(root, entry.name), source);
        if (!loaded) continue;
        if (source === 'builtin') {
          this.builtinIds.add(loaded.id);
          builtinIdsLower.add(loaded.id.toLowerCase());
          this.skills.set(loaded.id, loaded);
        } else {
          // User directories can NEVER shadow a built-in skill (case-insensitively)
          if (this.builtinIds.has(loaded.id) || builtinIdsLower.has(loaded.id.toLowerCase())) continue;
          this.skills.set(loaded.id, loaded);
        }
      }
    }
    return this.list();
  }

  /**
   * Persist a user skill and immediately hot-reload the registry.
   * Supports both `saveUserSkill(userSkillsDir, spec)` and `saveUserSkill(spec)` (using `this.userSkillsDir`).
   */
  saveUserSkill(userSkillsDirOrSpec, maybeSpec) {
    let targetDir;
    let spec;
    if (typeof userSkillsDirOrSpec === 'object' && userSkillsDirOrSpec !== null && maybeSpec === undefined) {
      targetDir = this.userSkillsDir;
      spec = userSkillsDirOrSpec;
    } else {
      targetDir = userSkillsDirOrSpec;
      spec = maybeSpec;
    }

    if (typeof targetDir !== 'string' || !targetDir.trim() || targetDir.includes('\0')) {
      return { ok: false, error: '未配置有效的用户 Skill 存储目录。' };
    }
    if (this.#isBuiltinDir(targetDir)) {
      return { ok: false, error: '禁止直接写入内置 Skills 目录。' };
    }

    const res = saveUserSkill(targetDir, spec, {
      builtinIds: this.builtinIds,
      protectedDirs: this.#protectedDirs(),
    });
    if (!res.ok) return res;

    const resolvedTarget = path.resolve(targetDir);
    this.userDirs.add(resolvedTarget);
    if (!this.dirs.some((d) => path.resolve(d) === resolvedTarget)) {
      this.dirs.push(resolvedTarget);
    }
    this.reload();
    return {
      ok: true,
      skill: this.get(res.skill.id) || res.skill,
      dir: res.dir,
    };
  }

  /**
   * Delete a user skill from disk and immediately hot-reload the registry.
   * Supports both `deleteUserSkill(userSkillsDir, id)` and `deleteUserSkill(id)` (using `this.userSkillsDir`).
   */
  deleteUserSkill(userSkillsDirOrId, maybeId) {
    let targetDir;
    let id;
    if (maybeId === undefined) {
      targetDir = this.userSkillsDir;
      id = userSkillsDirOrId;
    } else {
      targetDir = userSkillsDirOrId;
      id = maybeId;
    }

    if (typeof targetDir !== 'string' || !targetDir.trim() || targetDir.includes('\0')) {
      return { ok: false, error: '未配置有效的用户 Skill 存储目录。' };
    }
    if (this.#isBuiltinDir(targetDir)) {
      return { ok: false, error: '禁止删除内置 Skills 目录中的技能。' };
    }
    if (typeof id === 'string' && this.skills.get(id)?.source === 'builtin') {
      return { ok: false, error: `内置 Skill「${id}」不可删除。` };
    }

    const res = deleteUserSkill(targetDir, id, {
      builtinIds: this.builtinIds,
      protectedDirs: this.#protectedDirs(),
    });
    if (!res.ok) return res;

    this.reload();
    return { ok: true, id: res.id };
  }

  isEnabled(id) {
    const disabled = new Set(this.getDisabled?.() ?? []);
    return this.skills.has(id) && !disabled.has(id);
  }

  get(id) {
    const s = this.skills.get(id);
    if (!s) return null;
    return { ...s, enabled: this.isEnabled(id) };
  }

  list({ onlyEnabled = false } = {}) {
    const disabled = new Set(this.getDisabled?.() ?? []);
    return [...this.skills.values()]
      .map((s) => ({
        id: s.id,
        name: s.name,
        description: s.description,
        category: s.category,
        version: s.version,
        models: s.models,
        triggers: s.triggers,
        actions: s.actions,
        source: s.source,
        enabled: !disabled.has(s.id),
      }))
      .filter((s) => (!onlyEnabled || s.enabled))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  /** Match skills relevant to a natural-language request or action ID. */
  match(query = '') {
    const q = String(query).toLowerCase().trim();
    if (!q) return this.list({ onlyEnabled: true });
    return this.list({ onlyEnabled: true }).filter((s) => {
      if (s.id.toLowerCase().includes(q) || s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q)) return true;
      if (s.triggers.some((t) => {
        const tok = typeof t === 'string' ? t.trim().toLowerCase() : '';
        return Boolean(tok) && q.includes(tok);
      })) return true;
      if (s.actions.some((a) => a && typeof a === 'object' && String(a.id || '').toLowerCase() === q)) return true;
      return false;
    });
  }

  /** Compact prompt summary injected into local/cloud agent system prompts. */
  promptSummary() {
    return this.list({ onlyEnabled: true })
      .map((s) => `- ${s.id} (${s.name}): ${s.description} [actions: ${s.actions.map((a) => a?.id).filter(Boolean).join(', ')}]`)
      .join('\n');
  }
}
