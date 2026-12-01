// Manages the built-in local model: installs the llama.cpp runtime and the model files once,
// then runs llama-server as a child process bound to 127.0.0.1 with a per-launch key.
// After installation nothing here needs the network: the server is started with --offline.
import { EventEmitter } from 'node:events';
import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { MODELS, RUNTIME, SOURCES, getModel, localName, modelBytes, runtimeAsset } from './catalog.js';
import { download, sha256File } from './download.js';
import { hardwareProfile } from './hardware.js';
import { getModelBudgets } from '../../core/model-budgets.js';

const exe = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server';

const BLOCKED_EXTRA_VALUE_FLAGS = new Set(['--host', '--port', '--api-key', '--api-key-file', '--webui-config', '--webui-config-file']);
const BLOCKED_EXTRA_BOOL_FLAGS = new Set(['--webui', '--webui-mcp-proxy']);

/** Validate optional GitHub release mirror prefix (empty / 'direct' -> direct GitHub; otherwise strict https://). */
export function normalizeGhMirror(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed || trimmed.toLowerCase() === 'direct') return '';
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('GitHub 镜像地址无效，仅支持 https:// 开头或留空直连。');
  }
  if (parsed.protocol !== 'https:' || !parsed.hostname || parsed.username || parsed.password) {
    throw new Error('GitHub 镜像地址仅支持 https:// 协议。');
  }
  return trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
}

/** Strip security-critical flags (--host, --port, --api-key, --webui) from user extraArgs. */
export function sanitizeExtraArgs(extraArgs) {
  if (!Array.isArray(extraArgs)) return [];
  const out = [];
  for (let i = 0; i < extraArgs.length; i++) {
    const raw = extraArgs[i];
    if (typeof raw !== 'string' || !raw || raw.includes('\0')) continue;
    const lower = raw.toLowerCase();
    const eqIdx = lower.indexOf('=');
    const flag = eqIdx >= 0 ? lower.slice(0, eqIdx) : lower;
    if (BLOCKED_EXTRA_VALUE_FLAGS.has(flag)) {
      if (eqIdx < 0 && i + 1 < extraArgs.length) i++;
      continue;
    }
    if (BLOCKED_EXTRA_BOOL_FLAGS.has(flag)) {
      continue;
    }
    out.push(raw);
  }
  return out;
}

function findBinary(dir, depth = 0) {
  if (!fs.existsSync(dir) || depth > 3) return null;
  const direct = path.join(dir, exe);
  if (fs.existsSync(direct)) return direct;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const found = findBinary(path.join(dir, entry.name), depth + 1);
    if (found) return found;
  }
  return null;
}

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, ...opts }, (err, stdout, stderr) => {
      if (err) reject(new Error(`${cmd} 失败：${String(stderr || err.message).trim().slice(0, 300)}`));
      else resolve(stdout);
    });
  });
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

export class LocalRuntime extends EventEmitter {
  /**
   * @param {object} o
   * @param {string} o.baseDir            app-owned directory for the runtime and the models
   * @param {() => object} o.getConfig    returns settings.local
   * @param {typeof fetch} [o.fetchImpl]
   */
  constructor({ baseDir, getConfig, fetchImpl, bundleDir, resources, spawnImpl = spawn }) {
    super();
    this.baseDir = baseDir;
    this.bundleDir = bundleDir; // read in place; never copy bundled model weights into userData
    this.hardware = hardwareProfile(resources);
    this.getConfig = getConfig;
    this.fetchImpl = fetchImpl;
    this.spawnImpl = spawnImpl;
    this.child = null;
    this.server = { state: 'stopped', port: 0, key: '', error: '', modelId: '', startedMs: 0 };
    this.logTail = [];
    this.installing = null; // { abort, progress }
    this.starting = null; // { epoch, promise }
    this.epoch = 0; // bumped by stop(): a start from an older epoch has been cancelled
  }

  // ------------------------------------------------------------ what is on disk

  /** Change storage without moving or deleting existing files. Downloads must finish first. */
  setBaseDir(directory) {
    if (this.installing) throw new Error('正在下载或安装模型，请完成或取消后再更换目录。');
    if (this.baseDir === directory) return;
    this.stop(); // also invalidates an in-flight start before it can use paths from the new directory
    this.baseDir = directory;
    this.logTail = [];
    this.emit('change');
  }

  runtimeDir(variant = this.getConfig().variant) {
    return path.join(this.baseDir, 'runtime', `${RUNTIME.tag}-${variant === 'vulkan' ? 'vulkan' : 'default'}`);
  }

  binaryPath(variant = this.getConfig().variant) {
    const custom = this.getConfig().binaryPath;
    if (custom && fs.existsSync(custom)) return custom;
    // The packaged runtime is the default build, not the optional Vulkan build.
    return findBinary(this.runtimeDir(variant)) || (variant !== 'vulkan' && this.bundleDir && findBinary(path.join(this.bundleDir, 'runtime', `${process.platform}-${process.arch}`))) || null;
  }

  /** Keep new downloads alongside existing direct weights, including interrupted downloads. */
  modelDir() {
    const direct = path.basename(this.baseDir).toLowerCase() === 'models' || MODELS.some(m => m.files.some(f =>
      ['', '.part'].some(suffix => fs.existsSync(path.join(this.baseDir, localName(f) + suffix)))));
    return direct ? this.baseDir : path.join(this.baseDir, 'models');
  }

  modelPath(model, role) {
    const f = model.files.find((x) => x.role === role);
    if (!f) return null;
    const direct = path.join(this.baseDir, localName(f));
    const user = path.join(this.baseDir, 'models', localName(f));
    const bundled = this.bundleDir && path.join(this.bundleDir, localName(f));
    // Accept both the storage root and an existing directory containing GGUF files.
    if (this.fileMatches(direct, f)) return direct;
    if (this.fileMatches(user, f)) return user;
    return bundled && this.fileMatches(bundled, f) ? bundled : path.join(this.modelDir(), localName(f));
  }

  fileMatches(file, info) {
    try {
      const st = fs.statSync(file);
      if (!st.isFile()) return false;
      return info.size > 0 ? st.size === info.size : st.size > 1024 * 1024;
    } catch {
      return false;
    }
  }

  modelInstalled(model) {
    return model.files.every((f) => {
      return this.fileMatches(this.modelPath(model, f.role), f);
    });
  }

  installedModels() {
    return MODELS.filter((m) => this.modelInstalled(m)).map((m) => m.id);
  }

  /** Explicit preferences win; automatic mode prefers installed pruned/recommended/primary models. */
  activeModel() {
    const explicit = getModel(this.getConfig().modelId);
    if (explicit) return this.modelInstalled(explicit) ? explicit : null;
    const order = [
      this.hardware.recommended,
      'qwen3.5-4b-fused',
      'qwen3.5-4b-pruned',
      'qwen3.5-4b',
      'qwen3.5-9b-fused',
      'qwen3.5-9b-pruned',
      'qwen3.5-9b',
      'qwen2.5-vl-3b',
      'ui-tars-1.5-7b',
      'qwen2.5-vl-7b',
    ];
    for (const id of order) {
      const m = getModel(id);
      if (m && this.modelInstalled(m)) return m;
    }
    return null;
  }

  tier() {
    const active = this.activeModel();
    if (!active) return this.hardware?.tier ?? 'large';
    return active.id === 'qwen2.5-vl-3b' ? 'small' : 'large';
  }

  modelTier() {
    const active = this.activeModel();
    if (!active) return this.hardware?.tier === 'small' ? 'small' : 'basic';
    return getModelBudgets(active).modelTier;
  }

  budgets() {
    const active = this.activeModel();
    if (!active) return getModelBudgets(this.hardware?.tier === 'small' ? { tier: 'small' } : null);
    return getModelBudgets(active);
  }

  ready() {
    return Boolean(this.binaryPath() && this.activeModel());
  }

  /** Resolve installed LoRA adapters for a model (v0.6 modular computer-use & file-ops slots). */
  adapterPaths(model = this.activeModel(), task = 'auto') {
    if (!model || this.getConfig().adapter === 'off') return [];
    const slotNames = [];
    if (model.adapters) {
      if (task === 'computer-use') slotNames.push(model.adapters.computerUse);
      else if (task === 'file-ops') slotNames.push(model.adapters.fileOps);
      else slotNames.push(model.adapters.computerUse, model.adapters.fileOps);
    }
    if (model.officeAdapter) slotNames.push(model.officeAdapter);
    if (model.adapter) slotNames.push(model.adapter);
    const found = [];
    for (const name of [...new Set(slotNames.filter(Boolean))]) {
      const candidates = [
        this.bundleDir && path.join(this.bundleDir, name),
        path.join(this.baseDir, 'models', name),
        path.join(this.baseDir, name),
      ];
      const hit = candidates.find((p) => p && fs.existsSync(p) && fs.statSync(p).size > 0);
      if (hit) found.push(hit);
    }
    return found;
  }

  /** Primary adapter path (backwards-compatible helper). */
  adapterPath(model = this.activeModel(), task = 'auto') {
    return this.adapterPaths(model, task)[0] ?? null;
  }

  /** True when the running (or to-be-started) model has a grounding/computer-use adapter loaded or fused natively. */
  pointerMode() {
    if (this.server.state === 'ready') return Boolean(this.server.pointerAdapter);
    const active = this.activeModel();
    if (active?.fusedCapabilities?.includes('computerUse')) return true;
    const first = this.adapterPath(active, 'computer-use');
    return Boolean(first && active?.adapters?.computerUse && path.basename(first) === active.adapters.computerUse);
  }

  status() {
    const cfg = this.getConfig();
    const asset = runtimeAsset(process.platform, process.arch, cfg.variant);
    const explicit = getModel(cfg.modelId);
    const active = this.activeModel();
    const modelPath = active ? this.modelPath(active, 'model') : null;
    const bundledModels = MODELS.filter((m) => m.bundledDefault);
    return {
      mode: cfg.mode,
      runtimeInstalled: Boolean(this.binaryPath()),
      runtimeTag: RUNTIME.tag,
      runtimeAsset: asset?.name ?? null,
      accel: asset?.gpu ?? 'CPU',
      installedModels: this.installedModels(),
      activeModel: active?.id ?? null,
      selectionMode: explicit ? 'manual' : 'auto',
      configuredModel: explicit?.id ?? '',
      selectionReason: explicit ? (active ? `手动指定 ${explicit.label}` : `手动指定的 ${explicit.label} 文件不完整，请检查模型目录；不会自动切换到其他模型。`) : this.hardware.reason,
      modelPath,
      recommended: this.hardware.recommended,
      advancedRecommended: this.hardware.advancedRecommended,
      computerUseRecommended: this.hardware.computerUseRecommended,
      fusedRecommended: this.hardware.fusedRecommended,
      tier: this.tier(),
      modelTier: this.modelTier(),
      budgets: this.budgets(),
      hardware: { ...this.hardware },
      bundled: Boolean(this.bundleDir && bundledModels.length > 0 && bundledModels.every(m => m.files.every(f => this.fileMatches(path.join(this.bundleDir, localName(f)), f)))),
      models: MODELS.map((m) => {
        const b = getModelBudgets(m);
        return {
          id: m.id,
          tier: m.tier ?? 'basic',
          modelTier: b.modelTier,
          label: m.label,
          blurb: m.blurb,
          role: m.role,
          localOnly: Boolean(m.localOnly),
          capabilities: [...(m.capabilities ?? [])],
          fusedCapabilities: [...(m.fusedCapabilities ?? [])],
          ram: m.ram,
          bytes: modelBytes(m),
          installed: this.modelInstalled(m),
          passRate: m.passRate ?? null,
          shortBadge: b.shortBadge,
          contextChars: b.contextChars,
          maxOutputTokens: b.maxOutputTokens,
          evidenceBudget: b.evidenceBudget,
          llamaCtx: b.llamaCtx,
        };
      }),
      sources: Object.entries(SOURCES).map(([id, s]) => ({ id, label: s.label })),
      server: { state: this.server.state, error: this.server.error, modelId: this.server.modelId, startedMs: this.server.startedMs },
      adapter: Boolean(this.adapterPath()),
      adapters: this.adapterPaths().map((p) => path.basename(p)),
      installing: this.installing ? this.installing.progress : null,
      dir: this.baseDir,
      modelDir: this.modelDir(),
      log: this.logTail.slice(-12),
    };
  }

  // ------------------------------------------------------------ install

  /**
   * Download the runtime (if missing) and one model. Safe to call again after a failure or a
   * cancel: finished files are kept and partial files resume.
   */
  async install({ modelId, source = 'huggingface', variant } = {}) {
    if (this.installing) throw new Error('已经在安装中');
    const cfg = this.getConfig();
    const model = modelId ? getModel(modelId) : getModel(cfg.modelId) ?? getModel(this.hardware.recommended);
    if (!model) throw new Error('没有找到这个模型，请重新选择要下载的模型。');
    if (model.localOnly || !model.repo) throw new Error('该裁剪版权重需先通过 train/v06-colab 管线生成并放入模型目录，暂不支持在线直接下载。');
    const src = SOURCES[source] ?? SOURCES.huggingface;
    const useVariant = variant ?? cfg.variant;
    const asset = runtimeAsset(process.platform, process.arch, useVariant);
    if (!asset) throw new Error(`暂不支持这个平台：${process.platform} ${process.arch}`);

    const abort = new AbortController();
    const needRuntime = !this.binaryPath(useVariant);
    const modelDir = this.modelDir();
    const steps = [
      ...(needRuntime ? [{ key: 'runtime', label: `llama.cpp 运行时（${asset.gpu}）`, received: 0, total: asset.size ?? 0 }] : []),
      ...model.files.map((f) => ({ key: f.role, label: f.role === 'model' ? `${model.label} 模型` : '视觉投影器', received: 0, total: f.size })),
    ];
    this.installing = { abort, progress: { modelId: model.id, steps, current: steps[0]?.key ?? '', phase: 'download', error: '' } };
    this.emit('progress', this.installing.progress);
    const tick = (key, p) => {
      const step = steps.find((s) => s.key === key);
      if (step) {
        step.received = p.received;
        if (p.total) step.total = p.total;
      }
      this.installing.progress.current = key;
      this.emit('progress', this.installing.progress);
    };

    try {
      if (needRuntime) {
        const dir = this.runtimeDir(useVariant);
        const archive = path.join(this.baseDir, 'runtime', asset.name);
        const base = normalizeGhMirror(cfg.ghMirror);
        // The archive is a program this app will run: it is accepted only with the pinned size
        // and hash, whichever mirror it came through.
        await download({
          url: base + RUNTIME.url(asset.name),
          dest: archive,
          size: asset.size,
          sha256: asset.sha256,
          onProgress: (p) => tick('runtime', p),
          signal: abort.signal,
          fetchImpl: this.fetchImpl,
        });
        this.installing.progress.phase = 'unpack';
        this.emit('progress', this.installing.progress);
        // Unpack next to the final place and move it there in one step, so an unpack that was
        // interrupted half way is never taken for an installed runtime.
        const tmp = dir + '.unpacking';
        fs.rmSync(tmp, { recursive: true, force: true });
        fs.mkdirSync(tmp, { recursive: true });
        try {
          await this.#unpack(archive, tmp);
          if (!findBinary(tmp)) throw new Error('运行时解压后没有找到 llama-server');
          fs.rmSync(dir, { recursive: true, force: true });
          fs.renameSync(tmp, dir);
        } catch (err) {
          fs.rmSync(tmp, { recursive: true, force: true });
          throw err;
        } finally {
          fs.rmSync(archive, { force: true });
        }
        this.installing.progress.phase = 'download';
      }
      for (const f of model.files) {
        const existing = this.modelPath(model, f.role);
        // Verify reused files as well as new downloads. Read bundled weights in place;
        // a damaged bundled file is replaced in the selected writable directory only.
        if (this.fileMatches(existing, f) && (!f.sha256 || await sha256File(existing, { signal: abort.signal }) === f.sha256.toLowerCase())) {
          tick(f.role, { received: f.size, total: f.size });
          continue;
        }
        await download({
          url: src.url(model, f),
          dest: path.join(modelDir, localName(f)),
          size: f.size,
          sha256: f.sha256,
          onProgress: (p) => tick(f.role, p),
          signal: abort.signal,
          fetchImpl: this.fetchImpl,
        });
      }
      return { ok: true, modelId: model.id };
    } finally {
      this.installing = null;
      this.emit('progress', null);
      this.emit('change');
    }
  }

  cancelInstall() {
    this.installing?.abort.abort();
  }

  /**
   * Delete an installed model's files (unless another installed model shares the same file).
   * Stops llama-server first if it is currently serving this model.
   */
  removeModel(modelId) {
    const model = getModel(modelId);
    if (!model) throw new Error('没有找到这个模型');
    if (this.installing && this.installing.progress?.modelId === model.id) {
      throw new Error('这个模型正在下载中，请先取消下载');
    }
    if (this.server.modelId === model.id && this.server.state !== 'stopped') {
      this.stop();
    }
    const others = MODELS.filter((m) => m.id !== model.id && this.modelInstalled(m));
    const sharedNames = new Set(others.flatMap((m) => m.files.map((f) => localName(f))));
    let removedBytes = 0;
    for (const f of model.files) {
      const name = localName(f);
      if (sharedNames.has(name)) continue;
      for (const suffix of ['', '.part']) {
        const p = path.join(this.baseDir, 'models', name + suffix);
        try {
          if (fs.existsSync(p)) {
            removedBytes += fs.statSync(p).size;
            fs.rmSync(p, { force: true });
          }
        } catch {
          // ignore already-removed files
        }
      }
    }
    this.emit('change');
    return { ok: true, modelId: model.id, removedBytes };
  }

  async #unpack(archive, dir) {
    // tar is present on macOS, Linux and Windows 10+ (bsdtar, which also reads .zip).
    try {
      await run('tar', ['-xf', archive, '-C', dir]);
    } catch (err) {
      if (process.platform !== 'win32') throw err;
      await run('powershell', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${archive.replace(/'/g, "''")}' -DestinationPath '${dir.replace(/'/g, "''")}' -Force`]);
    }
    if (process.platform === 'darwin') {
      // A browser-downloaded archive would carry the quarantine flag; ours does not, but
      // clearing it is harmless and saves a confusing Gatekeeper refusal.
      await run('xattr', ['-dr', 'com.apple.quarantine', dir]).catch(() => {});
    }
    const bin = findBinary(dir);
    if (bin && process.platform !== 'win32') fs.chmodSync(bin, 0o755);
  }

  // ------------------------------------------------------------ server process

  /**
   * Start llama-server if it is not running with the model that should be running.
   * Resolves to { baseUrl, apiKey, model }.
   */
  async ensureStarted() {
    const want = this.activeModel();
    if (this.server.state === 'ready' && this.child && this.server.modelId === want?.id) return this.endpoint();
    if (this.starting) {
      if (this.starting.epoch === this.epoch) return this.starting.promise;
      // stop() cancelled that start and it is still winding down: wait, then start afresh.
      await this.starting.promise.catch(() => {});
      return this.ensureStarted();
    }
    this.stop(); // a server for another model, or one that died
    const epoch = this.epoch;
    // If the first start fails (most often a GPU backend that does not initialise on this
    // machine), try once more on the CPU alone before giving up. Being stopped on purpose is
    // not a failure and is not retried.
    const promise = this.#start(false, epoch)
      .catch((err) => {
        if (err.cancelled || this.installing) throw err;
        this.logTail.push(`first start failed: ${err.message}; retrying on CPU only`);
        return this.#start(true, epoch);
      })
      .finally(() => {
        if (this.starting?.promise === promise) this.starting = null;
      });
    this.starting = { epoch, promise };
    return promise;
  }

  endpoint() {
    return { baseUrl: `http://127.0.0.1:${this.server.port}/v1`, apiKey: this.server.key, model: this.server.modelId };
  }

  /** Build llama-server CLI arguments with model-adaptive context size (-c 8192 for 9B/7B, 4096 for 3B/4B). */
  serverArgs(model, { port, key, cpuOnly = false, adapters = this.adapterPaths(model) } = {}) {
    const ctxSize = String(getModelBudgets(model).llamaCtx || 4096);
    return [
      '--host', '127.0.0.1',
      '--port', String(port),
      '-m', this.modelPath(model, 'model'),
      '--mmproj', this.modelPath(model, 'mmproj'),
      '-c', ctxSize,
      '-np', '1',
      '--api-key', key,
      '--no-webui',
      '--offline',
      '--reasoning', 'off',
      // The model's own preprocessor never shows it an image smaller than 64 tokens (65,536
      // pixels); this vision file does not carry that limit, so llama.cpp would feed tiny
      // crops as they are. Say it explicitly: same picture as in training, for the adapter too.
      '--image-min-tokens', '64',
      ...adapters.flatMap((a) => ['--lora', a]),
      ...(cpuOnly ? ['-ngl', '0'] : []),
      ...sanitizeExtraArgs(this.getConfig().extraArgs),
    ];
  }

  async #start(cpuOnly, epoch) {
    const cancelled = () => Object.assign(new Error('本地模型的启动被取消了'), { cancelled: true });
    const bin = this.binaryPath();
    const model = this.activeModel();
    if (!bin || !model) throw new Error('本地模型还没有安装');
    this.#kill();
    const port = await freePort();
    if (epoch !== this.epoch) throw cancelled();
    const key = crypto.randomBytes(18).toString('hex');
    const adapters = this.adapterPaths(model);
    const args = this.serverArgs(model, { port, key, cpuOnly, adapters });
    const t0 = Date.now();
    if (!cpuOnly) this.logTail = [];
    const hasComputerUseLora = Boolean(
      model.fusedCapabilities?.includes('computerUse')
      || adapters.some((a) => model.adapters?.computerUse && path.basename(a) === model.adapters.computerUse)
    );
    this.server = { state: 'starting', port, key, error: '', modelId: model.id, startedMs: 0, adapter: adapters.length > 0 || Boolean(model.fusedCapabilities?.length), pointerAdapter: hasComputerUseLora };
    this.emit('change');

    const binDir = path.dirname(bin);
    const childEnv = { ...process.env };
    if (process.platform === 'linux') childEnv.LD_LIBRARY_PATH = [binDir, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':');
    else if (process.platform === 'darwin') childEnv.DYLD_LIBRARY_PATH = [binDir, process.env.DYLD_LIBRARY_PATH].filter(Boolean).join(':');
    const child = this.spawnImpl(bin, args, { cwd: binDir, env: childEnv, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    this.child = child;
    const keep = (buf) => {
      for (const line of String(buf).split(/\r?\n/)) {
        if (!line.trim()) continue;
        this.logTail.push(line.slice(0, 300));
        if (this.logTail.length > 80) this.logTail.shift();
      }
    };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    let exited = null;
    child.once('exit', (code, signal) => {
      exited = { code, signal };
      if (this.child === child) {
        this.child = null;
        if (this.server.state !== 'stopped') {
          this.server = { ...this.server, state: 'error', error: `llama-server 已退出（${signal ?? code}）` };
          this.emit('change');
        }
      }
    });
    child.once('error', (err) => {
      exited = { code: -1, signal: null, err };
    });

    // The model can take a while to load from a cold disk; /health answers 503 until it has.
    const deadline = Date.now() + 180_000;
    for (;;) {
      // stop() was called while this model was loading (the settings changed, the app is
      // quitting): whatever state there is now belongs to someone else.
      if (epoch !== this.epoch) throw cancelled();
      if (exited) {
        const why = exited.err?.message ?? this.logTail.slice(-4).join(' | ');
        this.server = { ...this.server, state: 'error', error: `本地模型启动失败：${why}` };
        this.emit('change');
        throw new Error(this.server.error);
      }
      try {
        const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1500) });
        if (res.status === 200) break;
      } catch {
        // not listening yet
      }
      if (Date.now() > deadline) {
        this.#kill();
        this.server = { ...this.server, state: 'error', error: '本地模型加载超时（3 分钟）' };
        this.emit('change');
        throw new Error(this.server.error);
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    if (epoch !== this.epoch) throw cancelled();
    this.server = { ...this.server, state: 'ready', startedMs: Date.now() - t0 };
    this.emit('change');
    return this.endpoint();
  }

  /** Stop the server, and cancel a start that is in progress. */
  stop() {
    this.epoch++;
    this.#kill();
    if (this.server.state !== 'stopped') {
      this.server = { state: 'stopped', port: 0, key: '', error: '', modelId: '', startedMs: 0 };
      this.emit('change');
    }
  }

  #kill() {
    const child = this.child;
    this.child = null;
    if (child && child.exitCode === null) {
      child.kill();
      // Some builds ignore SIGTERM while loading: make sure nothing is left holding the model.
      setTimeout(() => {
        if (child.exitCode === null) child.kill('SIGKILL');
      }, 2000).unref();
    }
  }
}
