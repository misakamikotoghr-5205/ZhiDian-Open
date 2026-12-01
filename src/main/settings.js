// Settings live in one JSON file under the app's userData directory.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { migrateLegacyProfiles } from './cloud/profiles.js';

const electron = process.versions.electron ? createRequire(import.meta.url)('electron') : null;

const userDataDir = () =>
  typeof electron === 'object' && electron?.app
    ? electron.app.getPath('userData')
    : process.env.ZHIDIAN_USER_DATA || path.join(os.tmpdir(), 'zhidian-userdata');

const DEFAULTS = {
  uiLanguage: 'zh-CN', // 'zh-CN' | 'en' (strictly defaults to 'zh-CN' for full backward compatibility)
  hotkeys: { point: 'Alt+`', pointAlt: 'F8' },
  pointBack: true,
  wiggle: false,
  naturalWheel: false, // invert wheel direction when stepping through snap scopes
  launchAtLogin: false, // start automatically on OS login when packaged
  maxImageEdge: 1024,
  local: {
    mode: 'managed', // 'managed': the bundled llama.cpp runtime; 'external': a local server the user already runs
    directory: '', // empty: the default local directory under userData
    modelId: '', // empty: automatic resource-based choice; a supported id is an explicit override
    source: 'huggingface',
    variant: 'auto', // 'auto' | 'vulkan'
    adapter: 'auto', // 'auto': mount v0.6 LoRA adapters when present; 'off': never
    locate: 'precise',
    groundPixels: 0,
    ghMirror: '',
    binaryPath: '',
    extraArgs: [],
    externalUrl: 'http://127.0.0.1:11434/v1',
    externalModel: '',
    externalKey: '',
    externalPreset: 'ollama',
    externalVision: 'auto',
  },
  // Hybrid Computer Use & layer/process interaction settings (v0.6)
  computerUse: {
    mode: 'confirm', // 'confirm' (visual preview + step confirmation) | 'autonomous' (opt-in bounded loop)
    maxSteps: 8,
    mouseInterruptPx: 24,
    preferUia: true,
  },
  // Running-file classification & close-triggered auto-archiving (v0.6+, explicit opt-in)
  archive: {
    enabled: false,
    rootDir: '', // empty -> <Documents>/ZhiDian-Archive
    countdownSec: 8,
    pollMs: 3500,
    ignoredApps: '',
    ignoredPaths: [],
  },
  // Local ONNX image processing models (`rmbg-1.4`, `realesrgan-x4`, `lama-inpaint`)
  imageModels: {
    enabled: true,
    source: 'huggingface',
  },
  // Modular Skills registry toggles
  skills: {
    disabled: [],
  },
  // Office actions: when files or text are selected in another application, offer what can be
  // done with them (organize, merge to PDF, make slides, AI image studio, tidy text ...)
  actions: {
    ambient: true,
    compact: true, // show a tiny non-intrusive pill first; hover or click expands the full panel
    ignoredApps: '', // comma- or newline-separated foreground app names to ignore
    translateTo: 'auto', // 'auto' | 'en' | 'zh' | 'ja' | 'ko' | 'fr' | 'de'
    template: 'business',
  },
  // Optional: a model service on the network, for what the local model answers badly. Off by
  // default; with it off the app contacts no model service at all.
  cloud: {
    enabled: false,
    byDefault: false,
    provider: 'anthropic',
    presetId: 'anthropic',
    vision: 'auto',
    model: '',
    baseUrl: '',
    effort: 'low',
    webSearch: false,
    key: '',
    keyHost: '',
    keyHint: '',
  },
  apiProfiles: [],
  activeApiProfile: '',
  apiProfilesMigrated: false,
  mcp: { enabled: true, port: 47600, token: '' },
  seenIntro: false,
};

let cache = null;
const file = () => path.join(userDataDir(), 'settings.json');

export function resetForTest() {
  cache = null;
}

function merge(base, over) {
  const out = { ...base };
  for (const [k, v] of Object.entries(over ?? {})) {
    if (!(k in base)) continue; // cleanly drops legacy keys such as removed `voice`
    out[k] = v && typeof v === 'object' && !Array.isArray(v) ? merge(base[k] ?? {}, v) : v;
  }
  return out;
}

export function load() {
  if (cache) return cache;
  let stored = {};
  try {
    stored = JSON.parse(fs.readFileSync(file(), 'utf8'));
  } catch {
    // First run, or an unreadable file: start from defaults.
  }
  const needsMigration = !stored.apiProfilesMigrated;
  cache = migrateLegacyProfiles(merge(DEFAULTS, stored));
  if (!stored.cloud?.presetId) cache.cloud.presetId = cache.cloud.provider === 'anthropic' ? 'anthropic' : 'custom';
  if (!cache.mcp.token) {
    cache.mcp.token = crypto.randomBytes(24).toString('hex');
    save();
  } else if (needsMigration) save();
  return cache;
}

export function save() {
  const destination = file();
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  const temporary = `${destination}.${crypto.randomUUID()}.tmp`;
  let fd;
  let created = false;
  try {
    fd = fs.openSync(temporary, 'wx', 0o600);
    created = true;
    fs.writeFileSync(fd, JSON.stringify(cache, null, 2));
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(temporary, destination);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    if (created && fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}

export function update(patch) {
  const previous = load();
  cache = merge(DEFAULTS, merge(load(), patch));
  try { save(); }
  catch (err) { cache = previous; throw err; }
  return cache;
}

/** Where the runtime and the model files are kept. */
export function localDir() {
  return process.env.ZHIDIAN_LOCAL_DIR || load().local.directory || defaultLocalDir();
}

export function defaultLocalDir() {
  return path.join(userDataDir(), 'local');
}

/** Discovery file for the stdio bridge (bin/zhidian-mcp.mjs). */
export function writeDiscovery(port, { dir = path.join(os.homedir(), '.zhidian') } = {}) {
  let dirSt = null;
  try { dirSt = fs.lstatSync(dir); } catch (err) { if (err?.code !== 'ENOENT') throw err; }
  if (dirSt) {
    if (dirSt.isSymbolicLink() || !dirSt.isDirectory()) {
      throw new Error('Refusing to write MCP discovery into symlink or non-directory');
    }
  } else {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const createdSt = fs.lstatSync(dir);
    if (createdSt.isSymbolicLink() || !createdSt.isDirectory()) {
      throw new Error('Refusing to write MCP discovery into symlink or non-directory');
    }
  }
  const dest = path.join(dir, 'mcp.json');
  try {
    if (fs.lstatSync(dest).isSymbolicLink()) {
      throw new Error('Refusing to overwrite symlinked MCP discovery file');
    }
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err;
  }
  const temporary = `${dest}.${crypto.randomUUID()}.tmp`;
  let fd;
  let created = false;
  try {
    fd = fs.openSync(temporary, 'wx', 0o600);
    created = true;
    fs.writeFileSync(fd, JSON.stringify({ port, token: load().mcp.token, pid: process.pid }));
    fs.closeSync(fd);
    fd = undefined;
    try {
      if (fs.lstatSync(dest).isSymbolicLink()) {
        throw new Error('Refusing to overwrite symlinked MCP discovery file');
      }
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err;
    }
    fs.renameSync(temporary, dest);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    if (created && fs.existsSync(temporary)) {
      try { fs.unlinkSync(temporary); } catch {}
    }
  }
}

/** Remove discovery file on clean exit, only when it belongs to this process and is not a symlink. */
export function removeDiscovery({ dir = path.join(os.homedir(), '.zhidian'), pid = process.pid } = {}) {
  try {
    const dirSt = fs.lstatSync(dir);
    if (dirSt.isSymbolicLink() || !dirSt.isDirectory()) return false;
    const dest = path.join(dir, 'mcp.json');
    const st = fs.lstatSync(dest);
    if (st.isSymbolicLink() || !st.isFile()) return false;
    const data = JSON.parse(fs.readFileSync(dest, 'utf8'));
    if (data && data.pid === pid) {
      fs.unlinkSync(dest);
      return true;
    }
  } catch {
    // Missing or unreadable discovery file: nothing to remove.
  }
  return false;
}
