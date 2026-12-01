// Active running document monitor: detects real user files currently open in Office/WPS/PDF/Editors,
// classifies each running file live via file-classifier.js, and emits `file-closed` once an open
// document leaves active processes reliably (avoiding false triggers on brief focus switches).
import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { classifyFileHybrid, isIgnoredSystemOrTempPath } from '../../core/file-classifier.js';
import { readBoundedSnippet } from '../office/organize.js';
import { POWERSHELL_ARGS, powershellPath } from './watch.js';

export const WINDOWS_ACTIVE_FILES_HELPER = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
$items = New-Object System.Collections.ArrayList

function Add-Item($app, $procId, $title, $filePath) {
  if (-not $filePath) { return }
  $clean = [string]$filePath
  $clean = $clean.Trim().Trim('"')
  if ($clean -match '^[A-Za-z]:\\') {
    if ([IO.File]::Exists($clean)) {
      [void]$items.Add(@{ app = [string]$app; pid = [int]$procId; title = [string]$title; path = $clean })
    }
  }
}

# 1. Microsoft Office active documents via Running Object Table (attach-only, never launches Office)
foreach ($entry in @(
  @{ app = 'WINWORD'; prog = 'Word.Application'; prop = 'Documents' },
  @{ app = 'EXCEL'; prog = 'Excel.Application'; prop = 'Workbooks' },
  @{ app = 'POWERPNT'; prog = 'PowerPoint.Application'; prop = 'Presentations' }
)) {
  $com = $null
  try {
    $com = [Runtime.InteropServices.Marshal]::GetActiveObject($entry.prog)
    $col = $com.($entry.prop)
    foreach ($doc in $col) {
      try {
        if ($doc.Path -and $doc.FullName) { Add-Item $entry.app 0 ([string]$doc.Name) ([string]$doc.FullName) }
      } catch {}
    }
  } catch {} finally {
    if ($com -and [Runtime.InteropServices.Marshal]::IsComObject($com)) { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($com) }
  }
}

# 2. WPS / PDF Readers / Image Viewers / LibreOffice / Text & Code Editors via process command line real file arguments
$targets = @('wps', 'et', 'wpp', 'acrobat', 'acrord32', 'foxitpdfreader', 'foxitreader', 'sumatrapdf', 'notepad', 'notepad++', 'code', 'obsidian', 'typora', 'soffice', 'swriter', 'scalc', 'simpress', 'i_view64', 'i_view32', 'irfanview', 'honeyview', 'xnview', 'xnviewmp', 'mspaint', 'photoshop', 'gimp')
try {
  $procs = Get-CimInstance Win32_Process | Where-Object { $_.CommandLine }
  foreach ($p in $procs) {
    $name = ([IO.Path]::GetFileNameWithoutExtension([string]$p.Name)).ToLowerInvariant()
    if ($targets -notcontains $name) { continue }
    $cmd = [string]$p.CommandLine
    $matches = [regex]::Matches($cmd, '"([A-Za-z]:\\[^"<>|*?\r\n]+?\.[A-Za-z0-9]{1,8})"|(?<=\s)([A-Za-z]:\\[^\s"<>|*?\r\n]+?\.[A-Za-z0-9]{1,8})')
    foreach ($m in $matches) {
      $fp = if ($m.Groups[1].Success) { $m.Groups[1].Value } else { $m.Groups[2].Value }
      if ($fp -and ($fp -notmatch '\\Program Files|\\Windows\\|\\AppData\\')) {
        Add-Item $name ([int]$p.ProcessId) ([IO.Path]::GetFileName($fp)) $fp
      }
    }
  }
} catch {}

$json = @{ items = @($items.ToArray()) } | ConvertTo-Json -Depth 6 -Compress
$bytes = [Text.Encoding]::UTF8.GetBytes($json + [char]10)
$stdout = [Console]::OpenStandardOutput()
$stdout.Write($bytes, 0, $bytes.Length)
$stdout.Flush()
`;

function probeWindowsActiveFiles(timeoutMs = 5000) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhidian-active-'));
  const file = path.join(dir, 'active.ps1');
  fs.writeFileSync(file, '\uFEFF' + WINDOWS_ACTIVE_FILES_HELPER, { encoding: 'utf8', mode: 0o600 });
  return new Promise((resolve) => {
    let stdout = '';
    let settled = false;
    const child = spawn(powershellPath(), [...POWERSHELL_ARGS, file], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const done = (rows) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fs.rmSync(dir, { recursive: true, force: true });
      resolve(rows);
    };
    const timer = setTimeout(() => { child.kill(); done([]); }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => { stdout += d; });
    child.once('error', () => done([]));
    child.once('close', () => {
      try {
        const line = stdout.trim().split(/\r?\n/).reverse().find((s) => s.startsWith('{'));
        if (!line) return done([]);
        const parsed = JSON.parse(line);
        done(Array.isArray(parsed.items) ? parsed.items : []);
      } catch {
        done([]);
      }
    });
  });
}

async function defaultProbe(platform = process.platform) {
  if (platform === 'win32') return probeWindowsActiveFiles();
  return [];
}

export class ActiveFileMonitor extends EventEmitter {
  /**
   * @param {object} o
   * @param {() => Promise<Array<{ app: string, pid: number, title?: string, path: string }>>} [o.probeImpl]
   * @param {() => { enabled?: boolean, rootDir?: string, ignoredPaths?: string[], ignoredApps?: string }} [o.getConfig]
   * @param {Function} [o.complete]
   * @param {number} [o.pollMs]
   * @param {number} [o.missThreshold]
   */
  constructor({ probeImpl = null, getConfig = () => ({}), complete = null, pollMs = 3500, missThreshold = 2, now = Date.now } = {}) {
    super();
    this.probeImpl = probeImpl ?? (() => defaultProbe());
    this.getConfig = getConfig;
    this.complete = complete;
    this.pollMs = pollMs;
    this.missThreshold = Math.max(1, missThreshold);
    this.now = now;
    this.timer = null;
    this.polling = false;
    this.active = new Map(); // normKey -> { key, path, name, app, pid, title, category, confidence, reason, openedAt, lastSeenAt, misses }
    this.classifyCache = new Map(); // `${key}:${mtimeMs}` -> classification
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.pollOnce(); }, this.pollMs);
    this.timer.unref?.();
    void this.pollOnce();
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  list() {
    return [...this.active.values()].map((x) => ({
      path: x.path,
      name: x.name,
      app: x.app,
      pid: x.pid,
      title: x.title,
      category: x.category,
      confidence: x.confidence,
      reason: x.reason,
      openedAt: x.openedAt,
      lastSeenAt: x.lastSeenAt,
    }));
  }

  async #classifyCached(filePath) {
    let mtimeMs = 0;
    try { mtimeMs = Math.round(fs.statSync(filePath).mtimeMs); } catch { mtimeMs = 0; }
    const cacheKey = `${filePath.toLowerCase()}:${mtimeMs}`;
    if (this.classifyCache.has(cacheKey)) return this.classifyCache.get(cacheKey);
    const excerpt = await readBoundedSnippet(filePath, 900);
    const cls = await classifyFileHybrid({
      filePath,
      name: path.basename(filePath),
      excerpt,
      complete: this.complete,
    });
    this.classifyCache.set(cacheKey, cls);
    if (this.classifyCache.size > 300) {
      const oldest = this.classifyCache.keys().next().value;
      this.classifyCache.delete(oldest);
    }
    return cls;
  }

  /** Run a single scan cycle (also callable directly in tests or on-demand IPC). */
  async pollOnce() {
    if (this.polling) return this.list();
    this.polling = true;
    try {
      const cfg = this.getConfig?.() ?? {};
      const ignoredApps = new Set(
        String(cfg.ignoredApps ?? '')
          .split(/[,\n;]/)
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean),
      );
      const rawRows = (await this.probeImpl()) ?? [];
      const seenNow = new Set();
      const ts = this.now();
      let changed = false;

      for (const row of rawRows) {
        const fp = String(row?.path ?? '').trim();
        if (!fp) continue;
        const appName = String(row?.app ?? '').trim();
        if (appName && ignoredApps.has(appName.toLowerCase())) continue;
        if (isIgnoredSystemOrTempPath(fp, { archiveRoot: cfg.rootDir, ignoredPaths: cfg.ignoredPaths })) continue;
        try {
          if (!fs.statSync(fp).isFile()) continue;
        } catch {
          continue;
        }
        const key = fp.toLowerCase();
        seenNow.add(key);

        const existing = this.active.get(key);
        if (existing) {
          existing.lastSeenAt = ts;
          existing.misses = 0;
          if (appName) existing.app = appName;
          if (row.pid) existing.pid = row.pid;
          continue;
        }

        const cls = await this.#classifyCached(fp);
        const record = {
          key,
          path: fp,
          name: path.basename(fp),
          app: appName || 'Unknown',
          pid: Number(row.pid) || 0,
          title: String(row.title || path.basename(fp)),
          category: cls.category,
          confidence: cls.confidence,
          reason: cls.reason,
          openedAt: ts,
          lastSeenAt: ts,
          misses: 0,
        };
        this.active.set(key, record);
        changed = true;
        this.emit('file-opened', { ...record });
      }

      // Detect closed files after `missThreshold` consecutive polls where the file is no longer open.
      for (const [key, rec] of [...this.active.entries()]) {
        if (seenNow.has(key)) continue;
        rec.misses += 1;
        if (rec.misses >= this.missThreshold) {
          this.active.delete(key);
          changed = true;
          this.emit('file-closed', {
            path: rec.path,
            name: rec.name,
            app: rec.app,
            pid: rec.pid,
            title: rec.title,
            category: rec.category,
            confidence: rec.confidence,
            reason: rec.reason,
            openedAt: rec.openedAt,
            closedAt: ts,
          });
        }
      }

      if (changed) this.emit('update', this.list());
      return this.list();
    } finally {
      this.polling = false;
    }
  }
}
