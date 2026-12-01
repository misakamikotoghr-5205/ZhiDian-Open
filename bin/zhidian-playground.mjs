#!/usr/bin/env node
// Local-only (127.0.0.1) 15-second browser playground launcher (`npm run demo`).
// Reuses `test/e2e/studio-e2e-server.mjs` with bilingual English + Chinese sample fixtures
// so visitors can try all 7 strict-CSP studios + Settings/MCP locally with zero Electron or GPU.
// SECURITY: Strictly binds to loopback 127.0.0.1 ONLY — NEVER 0.0.0.0.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';

import { buildMcpConfigs } from '../src/core/mcp-config.js';
import { encodeRgbaPng } from '../src/main/office/image-codec.js';

let canvasModPromise = null;
async function loadCanvasModule() {
  if (!canvasModPromise) {
    canvasModPromise = import('@napi-rs/canvas').catch(() => null);
  }
  return canvasModPromise;
}

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');
const e2eServerScript = path.join(repoRoot, 'test', 'e2e', 'studio-e2e-server.mjs');
const bridgeScript = path.join(repoRoot, 'bin', 'zhidian-mcp.mjs');

const argv = process.argv.slice(2);
function getArg(flag, fallback = '') {
  const idx = argv.indexOf(flag);
  if (idx >= 0 && argv[idx + 1] && !argv[idx + 1].startsWith('-')) return argv[idx + 1];
  const eq = argv.find((a) => a.startsWith(`${flag}=`));
  return eq ? eq.slice(flag.length + 1) : fallback;
}

if (argv.includes('--help') || argv.includes('-h')) {
  process.stdout.write(
    [
      'ZhiDian Local Browser Playground (127.0.0.1 only, zero Electron, zero GPU)',
      '',
      'Usage: npm run demo [-- --port 47610 --no-open]',
      '  --port <n>    Loopback port (default: 47610; falls back automatically if busy, or 0 for ephemeral)',
      '  --no-open     Do not automatically launch the system browser',
      '  --json        Emit single-line JSON readiness info to stdout',
      '',
    ].join('\n'),
  );
  process.exit(0);
}

const rawPort = getArg('--port', '47610');
const parsedPort = Number(rawPort);
const requestedPort = rawPort === '0'
  ? 0
  : (Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535 ? parsedPort : 47610);
const noOpen = argv.includes('--no-open') || Boolean(process.env.CI);
const jsonMode = argv.includes('--json');

const scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhidian-playground-'));
let backendProc = null;
let playgroundServer = null;
let cleaning = false;

async function cleanup(exitCode = 0) {
  if (cleaning) return;
  cleaning = true;
  try { playgroundServer?.closeAllConnections?.(); } catch {}
  try { playgroundServer?.close?.(); } catch {}
  if (backendProc && backendProc.exitCode === null) {
    const exited = new Promise((resolve) => {
      backendProc.once('exit', resolve);
      setTimeout(() => {
        try { backendProc.kill('SIGKILL'); } catch {}
        resolve();
      }, 1500).unref?.();
    });
    try { backendProc.kill('SIGTERM'); } catch {}
    await exited;
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      fs.rmSync(scratchDir, { recursive: true, force: true });
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 40));
    }
  }
  process.exit(exitCode);
}

process.on('SIGINT', () => { void cleanup(0); });
process.on('SIGTERM', () => { void cleanup(0); });

function xmlEsc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

async function createDocx(filePath, title, paragraphs) {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`);
  const body = [
    `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>${xmlEsc(title)}</w:t></w:r></w:p>`,
    ...paragraphs.map((p) => `<w:p><w:r><w:t>${xmlEsc(p)}</w:t></w:r></w:p>`),
  ].join('');
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr/></w:body></w:document>`);
  fs.writeFileSync(filePath, await zip.generateAsync({ type: 'nodebuffer' }));
  return filePath;
}

function synthesizeStudioHeroRgba(W, H) {
  const rgba = new Uint8Array(W * H * 4);
  const fillRect = (x0, y0, w, h, r, g, b, a = 255) => {
    const sx = Math.max(0, Math.round(x0));
    const sy = Math.max(0, Math.round(y0));
    const ex = Math.min(W, Math.round(x0 + w));
    const ey = Math.min(H, Math.round(y0 + h));
    for (let y = sy; y < ey; y++) {
      for (let x = sx; x < ex; x++) {
        const idx = (y * W + x) * 4;
        if (a >= 255) {
          rgba[idx] = r;
          rgba[idx + 1] = g;
          rgba[idx + 2] = b;
          rgba[idx + 3] = 255;
        } else {
          const alpha = a / 255;
          const inv = 1 - alpha;
          rgba[idx] = Math.round(r * alpha + rgba[idx] * inv);
          rgba[idx + 1] = Math.round(g * alpha + rgba[idx + 1] * inv);
          rgba[idx + 2] = Math.round(b * alpha + rgba[idx + 2] * inv);
          rgba[idx + 3] = 255;
        }
      }
    }
  };
  const fillCircle = (cx, cy, rad, r, g, b) => {
    const r2 = rad * rad;
    const sx = Math.max(0, Math.floor(cx - rad));
    const ex = Math.min(W - 1, Math.ceil(cx + rad));
    const sy = Math.max(0, Math.floor(cy - rad));
    const ey = Math.min(H - 1, Math.ceil(cy + rad));
    for (let y = sy; y <= ey; y++) {
      const dy = y - cy;
      for (let x = sx; x <= ex; x++) {
        const dx = x - cx;
        if (dx * dx + dy * dy <= r2) {
          const idx = (y * W + x) * 4;
          rgba[idx] = r;
          rgba[idx + 1] = g;
          rgba[idx + 2] = b;
          rgba[idx + 3] = 255;
        }
      }
    }
  };

  // Light-blue studio backdrop gradient (#eef3fb -> #cddcf2) + subtle 32px grid
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const t = (x / W + y / H) * 0.5;
      let r = Math.round(238 + (205 - 238) * t);
      let g = Math.round(243 + (220 - 243) * t);
      let b = Math.round(251 + (242 - 251) * t);
      if ((x > 0 && x % 32 === 0) || (y > 0 && y % 32 === 0)) {
        r = Math.round(r * 0.94 + 37 * 0.06);
        g = Math.round(g * 0.94 + 99 * 0.06);
        b = Math.round(b * 0.94 + 235 * 0.06);
      }
      const idx = (y * W + x) * 4;
      rgba[idx] = r;
      rgba[idx + 1] = g;
      rgba[idx + 2] = b;
      rgba[idx + 3] = 255;
    }
  }

  // Centered obsidian product card (128, 78, 512, 344) with light-blue border
  const cx = 128;
  const cy = 78;
  const cw = 512;
  const ch = 344;
  fillRect(cx - 2, cy - 2, cw + 4, ch + 4, 147, 197, 253, 120);
  for (let y = cy; y < cy + ch; y++) {
    for (let x = cx; x < cx + cw; x++) {
      const t = ((x - cx) / cw + (y - cy) / ch) * 0.5;
      const idx = (y * W + x) * 4;
      rgba[idx] = Math.round(15 + (30 - 15) * t);
      rgba[idx + 1] = Math.round(23 + (58 - 23) * t);
      rgba[idx + 2] = Math.round(42 + (95 - 42) * t);
      rgba[idx + 3] = 255;
    }
  }

  // Top chrome bar + 3 traffic-light dots
  fillRect(cx + 16, cy + 16, cw - 32, 34, 255, 255, 255, 16);
  fillCircle(cx + 34, cy + 33, 5, 248, 113, 113);
  fillCircle(cx + 50, cy + 33, 5, 251, 191, 36);
  fillCircle(cx + 66, cy + 33, 5, 52, 211, 153);

  // Cyan-blue accent badge (160, 152, 62, 62) + headline bars
  for (let y = cy + 74; y < cy + 136; y++) {
    for (let x = cx + 32; x < cx + 94; x++) {
      const t = ((x - (cx + 32)) / 62 + (y - (cy + 74)) / 62) * 0.5;
      const idx = (y * W + x) * 4;
      rgba[idx] = Math.round(37 + (6 - 37) * t);
      rgba[idx + 1] = Math.round(99 + (182 - 99) * t);
      rgba[idx + 2] = Math.round(235 + (212 - 235) * t);
      rgba[idx + 3] = 255;
    }
  }
  fillRect(cx + 52, cy + 94, 22, 22, 255, 255, 255, 235);
  fillRect(cx + 112, cy + 84, 210, 18, 248, 250, 252, 240);
  fillRect(cx + 112, cy + 112, 280, 10, 147, 197, 253, 210);

  // 3 metric tile cards (#38bdf8, #34d399, #a78bfa)
  const tileColors = [
    [56, 189, 248],
    [52, 211, 153],
    [167, 139, 250],
  ];
  tileColors.forEach(([r, g, b], i) => {
    const tx = cx + 32 + i * 154;
    const ty = cy + 162;
    fillRect(tx, ty, 140, 74, 255, 255, 255, 20);
    fillRect(tx + 14, ty + 16, 62, 8, 148, 163, 184, 210);
    fillRect(tx + 14, ty + 38, 92, 18, r, g, b, 255);
  });

  // 10 analytical waveform bars
  const bars = [44, 62, 52, 78, 68, 94, 86, 110, 96, 122];
  bars.forEach((bh, idx) => {
    const bx = cx + 34 + idx * 45;
    const hPx = Math.round(bh * 0.52);
    const by = cy + 318 - hPx;
    if (idx >= 7) fillRect(bx, by, 30, hPx, 52, 211, 153, 255);
    else fillRect(bx, by, 30, hPx, 96, 165, 250, 255);
  });

  return rgba;
}

async function createStudioProductPng(filePath, { lang = 'en' } = {}) {
  const W = 768;
  const H = 512;
  const canvasMod = await loadCanvasModule();
  if (typeof canvasMod?.createCanvas === 'function') {
    try {
      const canvas = canvasMod.createCanvas(W, H);
      const ctx = canvas.getContext('2d');

      // Clean studio neutral backdrop gradient
      const bg = ctx.createLinearGradient(0, 0, W, H);
      bg.addColorStop(0, '#eef3fb');
      bg.addColorStop(0.55, '#dfe9f8');
      bg.addColorStop(1, '#cddcf2');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      // Subtle architectural grid
      ctx.strokeStyle = 'rgba(37, 99, 235, 0.06)';
      ctx.lineWidth = 1;
      for (let x = 32; x < W; x += 32) {
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
      }
      for (let y = 32; y < H; y += 32) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
      }

      // Soft studio rim glow behind hardware card
      const glow = ctx.createRadialGradient(W * 0.52, H * 0.46, 30, W * 0.52, H * 0.46, 260);
      glow.addColorStop(0, 'rgba(59, 130, 246, 0.34)');
      glow.addColorStop(0.55, 'rgba(14, 165, 233, 0.14)');
      glow.addColorStop(1, 'rgba(59, 130, 246, 0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, W, H);

      const roundRect = (x, y, w, h, r) => {
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.arcTo(x + w, y, x + w, y + h, r);
        ctx.arcTo(x + w, y + h, x, y + h, r);
        ctx.arcTo(x, y + h, x, y, r);
        ctx.arcTo(x, y, x + w, y, r);
        ctx.closePath();
      };

      // Floor contact shadow
      ctx.save();
      ctx.fillStyle = 'rgba(15, 23, 42, 0.16)';
      ctx.beginPath();
      ctx.ellipse(W / 2, H - 62, 236, 22, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Main obsidian matte product card (centered hero subject for cutout/recolor/crop)
      const cx = 128;
      const cy = 78;
      const cw = 512;
      const ch = 344;
      ctx.save();
      roundRect(cx, cy, cw, ch, 24);
      const cardGrad = ctx.createLinearGradient(cx, cy, cx + cw, cy + ch);
      cardGrad.addColorStop(0, '#0f172a');
      cardGrad.addColorStop(0.55, '#162447');
      cardGrad.addColorStop(1, '#1e3a5f');
      ctx.fillStyle = cardGrad;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(147, 197, 253, 0.42)';
      ctx.stroke();
      ctx.restore();

      // Top chrome bar inside hero card
      ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
      roundRect(cx + 16, cy + 16, cw - 32, 34, 10);
      ctx.fill();
      const dots = ['#f87171', '#fbbf24', '#34d399'];
      dots.forEach((col, idx) => {
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(cx + 34 + idx * 16, cy + 33, 4.5, 0, Math.PI * 2);
        ctx.fill();
      });

      // Accent emblem badge
      const badgeGrad = ctx.createLinearGradient(cx + 32, cy + 76, cx + 100, cy + 144);
      badgeGrad.addColorStop(0, '#2563eb');
      badgeGrad.addColorStop(1, '#06b6d4');
      roundRect(cx + 32, cy + 74, 62, 62, 16);
      ctx.fillStyle = badgeGrad;
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(cx + 76, cy + 90);
      ctx.lineTo(cx + 48, cy + 104);
      ctx.lineTo(cx + 62, cy + 109);
      ctx.lineTo(cx + 67, cy + 123);
      ctx.closePath();
      ctx.fill();

      // Hero headline
      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 28px "Segoe UI", "Microsoft YaHei", sans-serif';
      ctx.fillText(lang === 'en' ? 'Northstar Studio' : 'Northstar 旗舰工坊', cx + 112, cy + 104);
      ctx.fillStyle = '#93c5fd';
      ctx.font = '600 14px "Segoe UI", "Microsoft YaHei", sans-serif';
      ctx.fillText(lang === 'en' ? 'LOCAL-FIRST MULTIMODAL WORKBENCH · v1.0' : '本机离线多模态办公工坊 · v1.0', cx + 112, cy + 128);

      // Metric tiles inside product card
      const tiles = lang === 'en'
        ? [
            { k: 'MODEL', v: '9B-Fused', c: '#38bdf8' },
            { k: 'CLOUD CALLS', v: '0 bytes', c: '#34d399' },
            { k: 'STUDIOS', v: '7 Active', c: '#a78bfa' },
          ]
        : [
            { k: '本地引擎', v: '9B-Fused', c: '#38bdf8' },
            { k: '数据出网', v: '0 bytes', c: '#34d399' },
            { k: '交互工坊', v: '7 Studios', c: '#a78bfa' },
          ];
      tiles.forEach((tile, i) => {
        const tx = cx + 32 + i * 154;
        const ty = cy + 162;
        roundRect(tx, ty, 140, 74, 12);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.07)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = '#94a3b8';
        ctx.font = '600 11px "Segoe UI", "Microsoft YaHei", sans-serif';
        ctx.fillText(tile.k, tx + 14, ty + 24);
        ctx.fillStyle = tile.c;
        ctx.font = 'bold 20px "Segoe UI", "Microsoft YaHei", sans-serif';
        ctx.fillText(tile.v, tx + 14, ty + 54);
      });

      // Analytical waveform bars at bottom of card
      const bars = [44, 62, 52, 78, 68, 94, 86, 110, 96, 122];
      bars.forEach((bh, idx) => {
        const bx = cx + 34 + idx * 45;
        const by = cy + 318 - bh * 0.52;
        roundRect(bx, by, 30, bh * 0.52, 6);
        const barGrad = ctx.createLinearGradient(bx, by, bx, cy + 318);
        barGrad.addColorStop(0, idx >= 7 ? '#34d399' : '#60a5fa');
        barGrad.addColorStop(1, 'rgba(37, 99, 235, 0.32)');
        ctx.fillStyle = barGrad;
        ctx.fill();
      });

      fs.writeFileSync(filePath, canvas.toBuffer('image/png'));
      return filePath;
    } catch {
      // Fall through to pure-Node zlib PNG generator
    }
  }
  const rgba = synthesizeStudioHeroRgba(W, H);
  fs.writeFileSync(filePath, encodeRgbaPng({ rgba, width: W, height: H }));
  return filePath;
}

async function seedEnglishFixtures(fixturesDir) {
  const enBrief = await createDocx(
    path.join(fixturesDir, 'Northstar_Q4_Launch_Brief.docx'),
    'Northstar Q4 Local-First Product Launch Brief',
    [
      '1. Offline Engine: Powered by Qwen3.5-9B-Fused (3.89 GB) with zero cloud telemetry.',
      '2. Seven Interactive Studios: PPT Blueprint, Image Studio, Formula Sheet, Redline Diff, Computer Use, Smart Organizer, and Archive Memory.',
      '3. Delivery Milestones: November release candidate freeze, December enterprise rollout.',
    ],
  );
  const enContractV1 = await createDocx(
    path.join(fixturesDir, 'Master_Services_Agreement_v1.docx'),
    'Master Services Agreement (Draft v1)',
    [
      'Section 1. Parties: Northstar Systems Inc. (Client) and Clearwind Data LLC (Vendor).',
      'Section 2. Payment Terms: Full invoice amount of $120,000 is payable within 30 days of acceptance.',
      'Section 3. Liquidated Damages: Late delivery triggers a penalty capped at 5% of total contract value.',
      'Section 4. Governing Law: Disputes shall be resolved in good faith before arbitration.',
    ],
  );
  const enContractV2 = await createDocx(
    path.join(fixturesDir, 'Master_Services_Agreement_v2.docx'),
    'Master Services Agreement (Revised v2)',
    [
      'Section 1. Parties: Northstar Systems Inc. (Client) and CloudPeak AI Corp. (Vendor).',
      'Section 2. Payment Terms: Full invoice amount of $145,000 is payable within 15 days of acceptance.',
      'Section 3. Liquidated Damages: Late delivery triggers a penalty capped at 15% of total contract value.',
      'Section 4. Governing Law: Disputes shall be resolved in good faith before binding arbitration.',
    ],
  );
  const enSheetCsv = path.join(fixturesDir, 'Q4_Revenue_Metrics.csv');
  fs.writeFileSync(
    enSheetCsv,
    [
      'Segment,Q3_Revenue_USD,Q4_Revenue_USD,YoY_Growth',
      'Pro Subscriptions,128500,186200,44.9%',
      'Enterprise Offline Licenses,84000,119800,42.6%',
      'Cloud Inference Cost,-22400,-11200,-50.0%',
      'Net Operating Profit,190100,294800,55.1%',
    ].join('\n') + '\n',
    'utf8',
  );
  const enNotesMd = path.join(fixturesDir, 'Engineering_Release_Notes.md');
  fs.writeFileSync(
    enNotesMd,
    '# ZhiDian v1.0 Release Notes\n\n- 7 strict-CSP interactive studios running in pure Node.\n- Cross-platform headless MCP server (`--standalone`) with strict workspace sandbox.\n',
    'utf8',
  );
  const enHeroPng = await createStudioProductPng(path.join(fixturesDir, 'Northstar_Studio_Hero.png'), { lang: 'en' });
  const zhHeroPng = await createStudioProductPng(path.join(fixturesDir, '星辰旗舰产品主图.png'), { lang: 'zh' });
  return { enBrief, enContractV1, enContractV2, enSheetCsv, enNotesMd, enHeroPng, zhHeroPng };
}

function startBackendServer() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [e2eServerScript, '--port', '0', '--scratch', scratchDir], {
      cwd: repoRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderrBuf = '';
    child.stderr.on('data', (chunk) => { stderrBuf += chunk.toString('utf8'); });
    child.once('error', reject);
    child.once('exit', (code) => {
      reject(new Error(`studio-e2e-server exited early (code ${code}): ${stderrBuf}`));
    });
    const rl = readline.createInterface({ input: child.stdout });
    const timer = setTimeout(() => {
      rl.close();
      child.kill();
      reject(new Error('Timed out waiting for studio-e2e-server startup'));
    }, 15_000);
    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) return;
      try {
        const info = JSON.parse(trimmed);
        if (info && info.port) {
          clearTimeout(timer);
          rl.close();
          child.removeAllListeners('exit');
          resolve({ child, info });
        }
      } catch {
        // ignore non-JSON preamble
      }
    });
  });
}

async function backendPost(backendPort, channel, payload = {}) {
  const res = await fetch(`http://127.0.0.1:${backendPort}/api/${channel}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return res.json();
}

const SHELL_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>ZhiDian v1.0 — 7-Studio Interactive Browser Playground</title>
<link rel="stylesheet" href="/__playground_shell.css">
</head>
<body>
<header class="pg-bar">
  <div class="pg-brand">
    <span class="pg-logo">↗</span>
    <div>
      <strong>ZhiDian v1.0 Playground</strong>
      <small>127.0.0.1 local-only · Zero Electron · Zero GPU · Strict CSP</small>
    </div>
  </div>
  <div class="pg-lang">
    <label for="pgLocale">Fixtures:</label>
    <select id="pgLocale">
      <option value="en">English (EN)</option>
      <option value="zh">中文 (ZH)</option>
    </select>
  </div>
</header>
<nav class="pg-tabs" id="pgTabs" aria-label="Interactive Studios">
  <button type="button" data-studio="ppt" class="active">1. PPT Blueprint</button>
  <button type="button" data-studio="image">2. Image Studio</button>
  <button type="button" data-studio="sheet">3. Formula Sheet</button>
  <button type="button" data-studio="diff">4. Redline Diff</button>
  <button type="button" data-studio="cu">5. Multi-Step CU</button>
  <button type="button" data-studio="organize">6. Smart Organizer</button>
  <button type="button" data-studio="archive">7. Archive Memory</button>
  <button type="button" data-studio="settings">⚙ Settings &amp; MCP</button>
</nav>
<p class="pg-status" id="pgStatus" role="status">Booting strict-CSP studio engine…</p>
<main class="pg-stage">
  <iframe id="pgFrame" title="ZhiDian Interactive Studio" src="/src/renderer/overlay.html?lang=en"></iframe>
</main>
<script src="/__playground_shell.js"></script>
</body>
</html>`;

const SHELL_CSS = `:root { color-scheme: light; --bg: #0f172a; --panel: #1e293b; --line: #334155; --text: #f8fafc; --dim: #94a3b8; --accent: #3b82f6; }
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; font: 13px/1.5 -apple-system, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif; background: var(--bg); color: var(--text); display: flex; flex-direction: column; }
.pg-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 18px; background: var(--panel); border-bottom: 1px solid var(--line); }
.pg-brand { display: flex; align-items: center; gap: 10px; }
.pg-logo { width: 30px; height: 30px; border-radius: 8px; background: var(--accent); color: #fff; display: grid; place-items: center; font-weight: 700; font-size: 16px; }
.pg-brand small { display: block; color: var(--dim); font-size: 11px; }
.pg-lang { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--dim); }
.pg-lang select { background: var(--bg); color: var(--text); border: 1px solid var(--line); border-radius: 6px; padding: 4px 8px; }
.pg-tabs { display: flex; flex-wrap: wrap; gap: 6px; padding: 10px 18px; background: #131d33; border-bottom: 1px solid var(--line); }
.pg-tabs button { background: var(--panel); color: #cbd5e1; border: 1px solid var(--line); border-radius: 8px; padding: 6px 12px; font-size: 12px; cursor: pointer; }
.pg-tabs button:hover { border-color: #60a5fa; color: #fff; }
.pg-tabs button.active { background: var(--accent); border-color: var(--accent); color: #fff; font-weight: 600; }
.pg-status { margin: 0; padding: 6px 18px; font-size: 11.5px; color: var(--dim); background: #0b1222; border-bottom: 1px solid var(--line); }
.pg-stage { flex: 1; min-height: 0; padding: 12px 18px 18px; display: flex; }
#pgFrame { width: 100%; height: 100%; border: 1px solid var(--line); border-radius: 12px; background: #eef2ff; }
`;

const EMBED_CSS = `/* Playground-only stage centering & framing (strict CSP same-origin stylesheet). */
html, body {
  background: radial-gradient(circle at 50% 0%, #eef2ff 0%, #f1f5f9 55%, #e2e8f0 100%) !important;
}
#frame, #veil, #halo, #snap, #hint {
  display: none !important;
}
body.pointing {
  cursor: default;
}
#ask:not([hidden]):not([data-moved]) {
  left: 0 !important;
  right: 0 !important;
  top: 0 !important;
  bottom: 0 !important;
  margin: auto !important;
  height: fit-content;
  box-shadow: 0 22px 54px rgba(15, 23, 42, 0.14), 0 4px 12px rgba(15, 23, 42, 0.06);
}
#ask.studio-active {
  width: min(880px, calc(100vw - 48px));
  max-height: calc(100vh - 36px);
}
#ask.studio-active .img-preview-box img {
  max-height: 360px;
}
.page {
  max-width: 960px;
  margin: 0 auto;
}
`;

const IFRAME_BRIDGE_JS = `(function () {
  if (!window.parent || !window.parent.__playgroundHost) return;
  var kind = location.pathname.indexOf('settings.html') >= 0 ? 'settings' : 'overlay';
  window.zhidian = window.parent.__playgroundHost.createBridge(kind);
})();`;

const SHELL_JS = `(function () {
  const listeners = { overlay: new Map(), settings: new Map() };
  let pgInfo = null;
  let currentStudio = 'ppt';
  let openSeq = 0;
  let booted = false;
  let recoveringExit = false;

  const BLANK_FRAME_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

  const frame = document.getElementById('pgFrame');
  const statusEl = document.getElementById('pgStatus');
  const localeEl = document.getElementById('pgLocale');
  const tabsEl = document.getElementById('pgTabs');

  function currentLocale() {
    return localeEl && localeEl.value === 'zh' ? 'zh' : 'en';
  }

  function emit(kind, channel, payload) {
    const map = listeners[kind];
    const set = map && map.get(channel);
    if (!set) return;
    for (const fn of set) {
      try { fn(payload); } catch (err) { console.error('[playground]', channel, err); }
    }
  }

  function buildCuDemoTarget(lang) {
    const isZh = lang === 'zh';
    const layer1 = {
      hwnd: '0xPG01',
      windowId: '0xPG01',
      pid: 4108,
      app: 'Chrome',
      title: isZh ? '发布评审清单 — Chrome' : 'Release Checklist — Chrome',
      layerIndex: 0,
      windowBounds: { x: 120, y: 80, w: 920, h: 600 },
      visibleRatio: 1.0,
      rawOverlapRatio: 1.0,
      fullyOccluded: false,
    };
    const layer2 = {
      hwnd: '0xPG02',
      windowId: '0xPG02',
      pid: 4242,
      app: 'Code',
      title: 'package.json — ZhiDian',
      layerIndex: 1,
      windowBounds: { x: 120, y: 80, w: 920, h: 600 },
      visibleRatio: 0.0,
      rawOverlapRatio: 1.0,
      fullyOccluded: true,
    };
    const layer3 = {
      hwnd: '0xPG03',
      windowId: '0xPG03',
      pid: 4388,
      app: isZh ? 'WeChat' : 'Slack',
      title: isZh ? '项目发布群 — 微信' : '#launch-room — Slack',
      layerIndex: 2,
      windowBounds: { x: 140, y: 100, w: 860, h: 560 },
      visibleRatio: 0.0,
      rawOverlapRatio: 0.92,
      fullyOccluded: true,
    };
    return {
      id: 'pg-stacked-cu',
      capturedAt: Date.now(),
      matchedBy: 'region',
      primary: layer2,
      layersHit: [layer1, layer2],
      occludedBy: [layer1],
      overlappingLayers: [layer1, layer2, layer3],
      files: [],
      fileNames: [],
      fileKinds: [],
      fileSource: 'none',
      displayOriginPx: { x: 0, y: 0 },
      displayScale: 1,
    };
  }

  async function rpc(channel, payload, { seq } = {}) {
    const res = await fetch('/api/' + encodeURIComponent(channel), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-zhidian-lang': currentLocale(),
      },
      body: JSON.stringify(payload === undefined ? {} : payload),
    });
    const data = await res.json();
    if (data && data.__envelope) {
      if (seq === undefined || seq === openSeq) {
        for (const ev of data.events || []) {
          emit('overlay', ev.channel, ev.payload);
          emit('settings', ev.channel, ev.payload);
        }
      }
      return data.result;
    }
    return data;
  }

  function enterInteractivePointing(lang) {
    const vw = frame.clientWidth || 1280;
    const vh = frame.clientHeight || 720;
    emit('overlay', 'display', { id: 1, w: vw, h: vh });
    emit('overlay', 'mode', {
      mode: 'pointing',
      display: { id: 1, w: vw, h: vh },
      frame: BLANK_FRAME_PNG,
      bitmap: { data: new Uint8ClampedArray([241, 245, 249, 255]), width: 1, height: 1 },
      cursor: { x: Math.round(vw / 2), y: Math.round(vh / 2) },
    });
    const ov = frame.contentWindow?.__overlay;
    if (ov?.S) {
      clearTimeout(ov.S.dwellTimer);
      ov.S.phase = 'fixed';
      ov.el?.snap?.classList?.remove('on');
      if (ov.el?.hint) ov.el.hint.hidden = true;
      if (ov.el?.ask) {
        ov.el.ask.hidden = false;
        ov.el.ask.classList.remove('quiet');
      }
    }
    if (pgInfo?.config) {
      emit('overlay', 'config', { ...pgInfo.config, uiLanguage: lang === 'en' ? 'en' : 'zh-CN' });
    }
  }

  function createBridge(kind) {
    const map = listeners[kind];
    map.clear();
    return {
      on(channel, fn) {
        if (!map.has(channel)) map.set(channel, new Set());
        map.get(channel).add(fn);
        return () => map.get(channel)?.delete(fn);
      },
      rpcDone: () => {},
      pin: (p) => rpc('pin', p),
      ask: () => {},
      ocr: () => {},
      captureCopy: () => Promise.resolve({ ok: true }),
      captureSave: () => Promise.resolve({ ok: true }),
      stop: () => {},
      contextRun: (req) => rpc('context:run', req),
      resolveFiles: (req) => rpc('context:resolveFiles', req),
      contextExecute: (id) => rpc('context:execute', id),
      contextCancel: () => {},
      local: { switchInstalledModel: (m) => rpc('local:switchInstalledModel', m) },
      ppt: {
        draft: (req) => rpc('ppt:draft', req),
        refine: (req) => rpc('ppt:refine', req),
        audit: (req) => rpc('ppt:audit', req),
        attachImage: (req) => rpc('ppt:attachImage', req),
        appendSlides: (req) => rpc('ppt:appendSlides', req),
        undo: (req) => rpc('ppt:undo', req),
        export: (req) => rpc('ppt:export', req),
      },
      imgstudio: {
        open: (req) => rpc('imgstudio:open', req),
        preview: (req) => rpc('imgstudio:preview', req),
        undo: (req) => rpc('imgstudio:undo', req),
        export: (req) => rpc('imgstudio:export', req),
        sendToPpt: (req) => rpc('imgstudio:sendToPpt', req),
      },
      sheetstudio: {
        open: (req) => rpc('sheetstudio:open', req),
        transform: (req) => rpc('sheetstudio:transform', req),
        undo: (req) => rpc('sheetstudio:undo', req),
        exportXlsx: (req) => rpc('sheetstudio:exportXlsx', req),
        sendToPpt: (req) => rpc('sheetstudio:sendToPpt', req),
      },
      diff: {
        compare: (req) => rpc('diff:compare', req),
        export: (req) => rpc('diff:export', req),
        sendToPpt: (req) => rpc('diff:sendToPpt', req),
      },
      layer: {
        identifyBox: (box) => rpc('layer:identifyBox', box),
        matchClipboard: () => rpc('layer:matchClipboard'),
        select: (req) => rpc('layer:select', req),
      },
      computerUse: {
        plan: (req) => rpc('cu:plan', req),
        approve: (id) => rpc('cu:approve', id),
        cancel: () => {},
        autonomous: (req) => rpc('cu:planWorkflow', req),
        stop: () => emit('overlay', 'cu:stopped', { reason: 'Stopped by user' }),
        planWorkflow: (req) => rpc('cu:planWorkflow', req),
        updateWorkflowStep: (reqOrId, stepIndex, patch) => rpc(
          'cu:updateWorkflowStep',
          (reqOrId && typeof reqOrId === 'object' && !Array.isArray(reqOrId))
            ? reqOrId
            : { workflowId: reqOrId, stepIndex, ...(patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {}) },
        ),
        runWorkflowStep: (a, b, c) => rpc(
          'cu:runWorkflowStep',
          (a && typeof a === 'object' && !Array.isArray(a)) ? a : { workflowId: a, stepIndex: b, allowHighRisk: (c?.allowHighRisk ?? c) === true },
        ),
        runWorkflowAll: (a, b) => rpc(
          'cu:runWorkflowAll',
          (a && typeof a === 'object' && !Array.isArray(a)) ? a : { workflowId: a, ...(b && typeof b === 'object' && !Array.isArray(b) ? b : {}) },
        ),
      },
      organize: {
        plan: (arg) => rpc('organize:plan', arg),
        apply: (req) => rpc('organize:apply', req),
        undo: (txId) => rpc('organize:undo', txId),
        history: () => rpc('organize:history'),
      },
      archive: {
        activeFiles: () => rpc('archive:activeFiles'),
        pending: () => rpc('archive:pending'),
        history: () => rpc('archive:history'),
        now: (jobId) => rpc('archive:now', jobId),
        changeCategory: (jobId, category) => rpc('archive:changeCategory', { jobId, category }),
        cancel: (jobId) => rpc('archive:cancel', jobId),
        undo: (entryId) => rpc('archive:undo', entryId),
        pickRootDir: () => Promise.resolve({ ok: false }),
        query: (req) => rpc('archive:query', { locale: currentLocale(), ...(req || {}) }),
        digestToPpt: (req) => rpc('archive:digestToPpt', {
          title: currentLocale() === 'en' ? 'Weekly Archive Digest Deck' : '本周归档资料周报汇总',
          ...(req || {}),
        }),
      },
      skills: {
        list: () => rpc('skills:list'),
        toggle: (id, enabled) => rpc('skills:toggle', { id, enabled }),
        save: (spec) => rpc('skills:save', spec),
        delete: (id) => rpc('skills:delete', id),
      },
      imageModels: {
        status: async () => (await rpc('settings:get')).imageModels.status,
        install: () => Promise.resolve({ ok: true }),
        cancel: () => {},
        remove: () => Promise.resolve({ ok: true }),
      },
      unpin: () => {},
      clear: () => {},
      newThread: () => {},
      via: () => {},
      reask: () => {},
      exit: () => {
        const ov = frame.contentWindow?.__overlay;
        if (ov?.S?.activeStudio && typeof ov.studios?.closeStudio === 'function') {
          ov.studios.closeStudio();
          setStatus('Studio closed — pick a tab above or enter a command below.');
          return;
        }
        if (recoveringExit) return;
        recoveringExit = true;
        setTimeout(() => {
          recoveringExit = false;
          if (currentStudio === 'settings') return;
          const lang = currentLocale();
          enterInteractivePointing(lang);
          if (currentStudio === 'cu') {
            const cuTarget = buildCuDemoTarget(lang);
            void rpc('layer:identifyBox', { target: cuTarget });
            emit('overlay', 'layer:identified', cuTarget);
          }
          emit('overlay', 'toast', {
            text: lang === 'zh'
              ? 'Playground 保持激活 — 可点上方标签切换工坊或在下方继续输入指令。'
              : 'Playground stays active — pick a tab above or enter a command below.',
            kind: 'info',
          });
        }, 0);
      },
      beat: () => {},
      rects: () => {},
      idleContent: () => {},
      copy: (text) => { try { navigator.clipboard?.writeText(String(text || '')); } catch {} },
      openSettings: () => openStudio('settings'),
      referentImage: () => Promise.resolve(null),
      act: { run: () => {}, open: () => {}, reveal: () => {}, copy: () => {}, dismiss: () => {} },
      settings: {
        get: () => rpc('settings:get'),
        update: (patch) => rpc('settings:update', patch),
        install: () => Promise.resolve({ ok: true }),
        removeModel: () => Promise.resolve({ ok: true }),
        openLocalDir: () => {},
        pickLocalDir: () => Promise.resolve({ canceled: true }),
        setLocalDir: () => Promise.resolve({ ok: true }),
        cancelInstall: () => {},
        start: () => Promise.resolve({ ok: true }),
        probe: () => Promise.resolve({ ok: true, models: [] }),
        openPermission: () => {},
        seen: () => {},
        tryPointing: () => openStudio('ppt'),
        pickFiles: () => {},
        dropFiles: () => Promise.resolve({ ok: true }),
        actClipboard: () => Promise.resolve({ ok: true }),
        cloud: {
          update: () => rpc('settings:get').then((view) => ({ ok: true, view })),
          test: () => Promise.resolve({ ok: true, message: 'Playground offline mode' }),
          profile: () => rpc('settings:get').then((view) => ({ ok: true, view })),
          models: () => Promise.resolve({ ok: true, models: [] }),
        },
      },
    };
  }

  window.__playgroundHost = { createBridge };

  function setStatus(msg) { statusEl.textContent = msg; }
  function setActiveTab(studio) {
    currentStudio = studio;
    for (const btn of tabsEl.querySelectorAll('button[data-studio]')) {
      btn.classList.toggle('active', btn.dataset.studio === studio);
    }
  }

  function waitForFrameReady(kind, timeoutMs = 5000) {
    return new Promise((resolve) => {
      const start = Date.now();
      const poll = () => {
        const ready = kind === 'settings'
          ? frame.contentDocument?.readyState === 'complete'
          : Boolean(
              frame.contentWindow?.__overlay
              && listeners.overlay.has('mode')
              && listeners.overlay.has('layer:identified'),
            );
        if (ready || Date.now() - start >= timeoutMs) {
          resolve();
          return;
        }
        setTimeout(poll, 20);
      };
      poll();
    });
  }

  async function ensureFrameUrl(targetPath) {
    const kind = targetPath.includes('settings.html') ? 'settings' : 'overlay';
    const cur = new URL(frame.src, location.origin);
    const want = new URL(targetPath, location.origin);
    if (cur.pathname !== want.pathname || cur.search !== want.search || cur.hash !== want.hash) {
      await new Promise((resolve) => {
        frame.addEventListener('load', () => resolve(), { once: true });
        frame.src = targetPath;
      });
    }
    await waitForFrameReady(kind);
  }

  async function initOverlay(lang) {
    if (!pgInfo) {
      pgInfo = await (await fetch('/__control/info')).json();
    }
    enterInteractivePointing(lang);
  }

  async function openStudio(studio) {
    const mySeq = ++openSeq;
    booted = true;
    setActiveTab(studio);
    if (!pgInfo) {
      pgInfo = await (await fetch('/__control/info')).json();
    }
    if (mySeq !== openSeq) return;
    const lang = currentLocale();
    const fx = pgInfo.fixtures;
    const en = pgInfo.englishFixtures || {};

    if (studio === 'settings') {
      setStatus('Opening Settings & MCP Integration (strict CSP)…');
      await ensureFrameUrl('/src/renderer/settings.html?lang=' + lang + '#mcp');
      if (mySeq !== openSeq) return;
      setStatus('Settings & MCP tab ready — inspect Hermes Agent, Claude Code, Cursor, and VS Code presets.');
      return;
    }

    await ensureFrameUrl('/src/renderer/overlay.html?lang=' + lang);
    if (mySeq !== openSeq) return;
    await initOverlay(lang);
    if (mySeq !== openSeq) return;

    if (studio === 'ppt') {
      setStatus('Synthesizing multi-modal PPT Blueprint…');
      const files = lang === 'en' && en.enBrief
        ? [en.enBrief, en.enSheetCsv, en.enHeroPng || fx.posterPng]
        : [fx.briefDocx, fx.finXlsx, en.zhHeroPng || fx.posterPng];
      const title = lang === 'en' ? 'Northstar Q4 Launch Deck' : '星辰科技 Q4 旗舰发布汇报';
      const res = await rpc('ppt:draft', { files, title, template: 'business' }, { seq: mySeq });
      if (mySeq !== openSeq) return;
      setStatus(res?.ok ? 'PPT Blueprint Studio ready (' + res.blueprint.slides.length + ' slides). Switch themes, refine, audit, or export .pptx.' : 'PPT error: ' + (res?.error || 'unknown'));
    } else if (studio === 'image') {
      setStatus('Opening Image Studio (pure-Node RGBA pipeline)…');
      const filePath = lang === 'en' ? (en.enHeroPng || fx.posterPng) : (en.zhHeroPng || fx.posterPng);
      const res = await rpc('imgstudio:open', { filePath }, { seq: mySeq });
      if (mySeq !== openSeq) return;
      setStatus(res?.ok ? 'Image Studio ready (' + res.width + '×' + res.height + '). Apply RGBA edits, preview split-screen, or undo.' : 'Image error: ' + (res?.error || 'unknown'));
    } else if (studio === 'sheet') {
      setStatus('Profiling Q4 Financial Sheet…');
      const filePath = lang === 'en' && en.enSheetCsv ? en.enSheetCsv : fx.finXlsx;
      const res = await rpc('sheetstudio:open', { filePath }, { seq: mySeq });
      if (mySeq !== openSeq) return;
      setStatus(res?.ok ? 'Formula Sheet Studio ready (' + res.rows.length + ' rows, ' + res.kpis.length + ' KPIs). Sort, derive columns, undo, or export formula .xlsx.' : 'Sheet error: ' + (res?.error || 'unknown'));
    } else if (studio === 'diff') {
      setStatus('Comparing contract v1 vs v2 with redline risk triage…');
      const fileA = lang === 'en' && en.enContractV1 ? en.enContractV1 : fx.contractV1;
      const fileB = lang === 'en' && en.enContractV2 ? en.enContractV2 : fx.contractV2;
      const res = await rpc('diff:compare', { fileA, fileB }, { seq: mySeq });
      if (mySeq !== openSeq) return;
      setStatus(res?.ok ? 'Redline Diff Studio ready (' + (res.hunks?.length || 0) + ' risk-triaged hunks). Export HTML/MD/PDF or send to PPT.' : 'Diff error: ' + (res?.error || 'unknown'));
    } else if (studio === 'cu') {
      setStatus('Planning 3-step Computer Use workflow with stacked-layer target…');
      const cuTarget = buildCuDemoTarget(lang);
      await rpc('layer:identifyBox', { target: cuTarget }, { seq: mySeq });
      if (mySeq !== openSeq) return;
      emit('overlay', 'layer:identified', cuTarget);
      const res = await rpc('cu:planWorkflow', {
        target: cuTarget,
        instruction: lang === 'en' ? 'Bump version from 0.9.9 to 1.0.0 and save with Ctrl+S' : '将版本号从 0.9.9 更新为 1.0.0 并按 Ctrl+S 保存',
        lang,
      }, { seq: mySeq });
      if (mySeq !== openSeq) return;
      setStatus(res?.ok ? 'Multi-Step CU Planner ready (' + (res.workflow?.steps?.length || 0) + ' steps, 3 stacked layers). Hover steps, click ← Back to switch layers or toggle AI Control.' : 'CU error: ' + (res?.error || 'unknown'));
    } else if (studio === 'organize') {
      setStatus('Generating 4-mode dry-run organization plan…');
      const files = lang === 'en' && en.enBrief
        ? [en.enBrief, en.enSheetCsv, en.enContractV1, en.enNotesMd, en.enHeroPng]
        : [fx.briefDocx, fx.finXlsx, fx.contractV1, fx.weeklyMd, en.zhHeroPng || fx.posterPng];
      const res = await rpc('organize:plan', { files, mode: 'category' }, { seq: mySeq });
      if (mySeq !== openSeq) return;
      setStatus(res?.ok ? 'Smart File Organizer ready (' + res.plan.items.length + ' files classified in sandbox). Preview modes or apply & undo.' : 'Organize error: ' + (res?.error || 'unknown'));
    } else if (studio === 'archive') {
      setStatus('Querying Archive Memory Hub…');
      const res = await rpc('archive:query', { locale: lang }, { seq: mySeq });
      if (mySeq !== openSeq) return;
      setStatus(res?.ok ? 'Archive Memory Hub ready (' + (res.items?.length || 0) + ' archived docs). Search excerpts or generate a Weekly Digest PPT.' : 'Archive error: ' + (res?.error || 'unknown'));
    }
  }

  tabsEl.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-studio]');
    if (!btn) return;
    void openStudio(btn.dataset.studio);
  });
  localeEl.addEventListener('change', () => void openStudio(currentStudio));
  function bootOnce() {
    if (booted) return;
    booted = true;
    setTimeout(() => {
      if (openSeq === 0) void openStudio(currentStudio);
    }, 120);
  }
  frame.addEventListener('load', () => {
    if (frame.src.includes('overlay.html')) bootOnce();
  }, { once: true });
  setTimeout(() => {
    if (!booted && frame.contentWindow?.__overlay) bootOnce();
  }, 350);
})();`;

let backendPort = 0;
let englishFixtures = {};
try {
  const started = await startBackendServer();
  backendProc = started.child;
  backendPort = started.info.port;
  englishFixtures = await seedEnglishFixtures(started.info.fixturesDir);
} catch (err) {
  process.stderr.write(`[zhidian-playground] Startup failed: ${err?.message || err}\n`);
  await cleanup(1);
}

// Pre-seed 2 realistic EN + 2 realistic ZH archived docs directly into archiveRootDir
try {
  await fetch(`http://127.0.0.1:${backendPort}/__control/seed-archive`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      items: [
        {
          fileName: 'Northstar_Q4_Board_Summary.docx',
          title: 'Northstar Q4 Executive Board Summary',
          category: '文档资料',
          app: 'Word',
          locale: 'en',
          paragraphs: [
            'Q4 net operating profit reached $294.8K (+55.1% YoY) while cloud inference spend dropped 50%.',
            'Local Qwen3.5-9B-Fused runs at 3.89 GB footprint with zero external telemetry.',
          ],
          excerpt: 'Q4 net operating profit reached $294.8K (+55.1% YoY) while cloud inference spend dropped 50%. Local Qwen3.5-9B-Fused runs at 3.89 GB with zero telemetry.',
        },
        {
          fileName: 'Engineering_Weekly_Digest.md',
          category: '文档资料',
          app: 'Code',
          locale: 'en',
          content: '# Weekly Engineering Digest\nCompleted ZhiDian v1.0 7-Studio integration, strict-CSP EN/ZH localization, and headless MCP server for Hermes Agent.\n',
          excerpt: 'Completed ZhiDian v1.0 7-Studio integration, strict-CSP EN/ZH localization, and headless MCP server for Hermes Agent.',
        },
        {
          fileName: '星辰Q4经营复盘纪要.docx',
          title: '星辰科技 Q4 经营复盘会议纪要',
          category: '文档资料',
          app: 'Word',
          locale: 'zh',
          paragraphs: [
            'Q4 净利润达到 294.8 万元（同比 +55.1%），云端推理成本下降 50%。',
            '本机离线 Qwen3.5-9B-Fused 仅占 3.89 GB 显存，全链路数据零出网。',
          ],
          excerpt: 'Q4 净利润达到 294.8 万元（同比 +55.1%），云端推理成本下降 50%。本机离线 Qwen3.5-9B-Fused 仅占 3.89 GB，数据零出网。',
        },
        {
          fileName: '本周工程研发周报.md',
          category: '文档资料',
          app: 'Code',
          locale: 'zh',
          content: '# 本周工程研发周报\n已完成指点 v1.0 七大交互式工坊联调、严格 CSP 校验以及无头 MCP 服务接入。\n',
          excerpt: '已完成指点 v1.0 七大交互式工坊联调、严格 CSP 校验以及无头 MCP 服务接入。',
        },
      ],
    }),
  });
} catch {
  // non-fatal
}

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > 8 * 1024 * 1024) {
        req.destroy();
        reject(new Error('Body too large'));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const SHELL_CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-src 'self'";

playgroundServer = http.createServer(async (req, res) => {
  try {
    const host = String(req.headers.host || '').replace(/:\d+$/, '');
    if (host && host !== '127.0.0.1' && host !== 'localhost') {
      res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
      return res.end('Forbidden host (127.0.0.1 loopback only)');
    }

    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = decodeURIComponent(url.pathname);

    if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': SHELL_CSP });
      return res.end(SHELL_HTML);
    }
    if (req.method === 'GET' && pathname === '/__playground_shell.css') {
      res.writeHead(200, { 'content-type': 'text/css; charset=utf-8' });
      return res.end(SHELL_CSS);
    }
    if (req.method === 'GET' && pathname === '/__playground_embed.css') {
      res.writeHead(200, { 'content-type': 'text/css; charset=utf-8' });
      return res.end(EMBED_CSS);
    }
    if (req.method === 'GET' && pathname === '/__playground_shell.js') {
      res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' });
      return res.end(SHELL_JS);
    }
    if (req.method === 'GET' && pathname === '/__playground_bridge.js') {
      res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' });
      return res.end(IFRAME_BRIDGE_JS);
    }

    if (req.method === 'GET' && pathname === '/__control/info') {
      const upstream = await fetch(`http://127.0.0.1:${backendPort}/__control/info`);
      const info = await upstream.json();
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ...info, englishFixtures }));
    }

    // Serve real unmodified strict-CSP renderer HTML with ONLY same-origin parent bridge & Playground framing stylesheet
    if (req.method === 'GET' && (pathname === '/src/renderer/overlay.html' || pathname === '/src/renderer/settings.html')) {
      const diskPath = path.join(repoRoot, pathname.replace(/^\/+/, ''));
      let html = fs.readFileSync(diskPath, 'utf8');
      html = html.replace('</head>', '<link rel="stylesheet" href="/__playground_embed.css">\n</head>');
      const targetScript = pathname.endsWith('overlay.html')
        ? '<script type="module" src="overlay.js"></script>'
        : '<script type="module" src="settings.js"></script>';
      html = html.replace(targetScript, `<script src="/__playground_bridge.js"></script>\n${targetScript}`);
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(html);
    }

    // Proxy SSE event stream without buffering
    if (req.method === 'GET' && pathname === '/api/events') {
      const proxyReq = http.request(
        { hostname: '127.0.0.1', port: backendPort, path: '/api/events', method: 'GET' },
        (proxyRes) => {
          res.writeHead(proxyRes.statusCode || 200, proxyRes.headers);
          proxyRes.pipe(res);
        },
      );
      proxyReq.on('error', () => { if (!res.headersSent) res.writeHead(502).end(); });
      req.on('close', () => proxyReq.destroy());
      proxyReq.end();
      return;
    }

    // Proxy API calls to studio-e2e-server (enriching settings MCP presets with masked token & active language)
    if (pathname.startsWith('/api/') || pathname.startsWith('/__verify/')) {
      const body = req.method === 'POST' ? await readRawBody(req) : undefined;
      const upstream = await fetch(`http://127.0.0.1:${backendPort}${req.url}`, {
        method: req.method,
        headers: req.method === 'POST' ? { 'content-type': 'application/json' } : {},
        body,
      });
      const text = await upstream.text();
      if (req.method === 'POST' && (pathname === '/api/settings:get' || pathname === '/api/settings:update')) {
        try {
          const parsed = JSON.parse(text);
          const hdrLang = String(req.headers['x-zhidian-lang'] || '').toLowerCase();
          const reqLang = hdrLang === 'zh' ? 'zh' : (hdrLang === 'en' ? 'en' : (parsed?.result?.uiLanguage === 'en' ? 'en' : 'zh'));
          const applyDemoMcp = (viewObj) => {
            if (!viewObj || typeof viewObj !== 'object') return;
            viewObj.version = '1.0.0';
            if (pathname === '/api/settings:get') {
              viewObj.uiLanguage = reqLang === 'en' ? 'en' : 'zh-CN';
            }
            const effLang = viewObj.uiLanguage === 'en' ? 'en' : 'zh';
            if (Array.isArray(viewObj.archive?.history)) {
              viewObj.archive.history = viewObj.archive.history.filter((it) => !it?.locale || it.locale === effLang);
            }
            viewObj.mcpPort = 47600;
            viewObj.mcpClients = buildMcpConfigs({
              port: 47600,
              token: 'zhidian-demo-local-token',
              bridgePath: bridgeScript,
              lang: effLang,
            });
            viewObj.commands = {
              claudeCode: `claude mcp add --transport stdio zhidian -- node "${bridgeScript}" --standalone`,
              claudeDesktop: JSON.stringify({ mcpServers: { zhidian: { command: 'node', args: [bridgeScript, '--standalone'] } } }, null, 2),
            };
          };
          applyDemoMcp(parsed?.result);
          if (Array.isArray(parsed?.events)) {
            for (const ev of parsed.events) {
              if (ev?.channel === 'settings:changed') applyDemoMcp(ev.payload);
            }
          }
          res.writeHead(upstream.status, { 'content-type': 'application/json; charset=utf-8' });
          return res.end(JSON.stringify(parsed));
        } catch {
          // fall through to raw proxy
        }
      }
      res.writeHead(upstream.status, { 'content-type': upstream.headers.get('content-type') || 'application/json; charset=utf-8' });
      return res.end(text);
    }

    // Proxy remaining static renderer/core assets from backend
    const upstream = await fetch(`http://127.0.0.1:${backendPort}${req.url}`);
    const buf = Buffer.from(await upstream.arrayBuffer());
    res.writeHead(upstream.status, { 'content-type': upstream.headers.get('content-type') || 'application/octet-stream' });
    return res.end(buf);
  } catch (err) {
    if (!res.headersSent) {
      res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: err?.message || String(err) }));
    }
  }
});

function listenLoopback(server, port) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      server.removeListener('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.removeListener('error', onError);
      resolve(server.address().port);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, '127.0.0.1');
  });
}

async function bindPlaygroundPort(server, desiredPort) {
  try {
    const port = await listenLoopback(server, desiredPort);
    return { port, fellBackFrom: null };
  } catch (err) {
    if (err?.code === 'EADDRINUSE' && desiredPort !== 0) {
      const port = await listenLoopback(server, 0);
      return { port, fellBackFrom: desiredPort };
    }
    throw err;
  }
}

playgroundServer.headersTimeout = 15_000;
try {
  const { port, fellBackFrom } = await bindPlaygroundPort(playgroundServer, requestedPort);
  playgroundServer.on('error', (err) => {
    process.stderr.write(`[zhidian-playground] Server error: ${err?.message || err}\n`);
  });
  const url = `http://127.0.0.1:${port}/`;
  if (jsonMode) {
    process.stdout.write(JSON.stringify({
      ok: true,
      host: '127.0.0.1',
      port,
      url,
      backendPort,
      scratchDir,
      ...(fellBackFrom != null ? { requestedPort: fellBackFrom, portFallback: true } : {}),
    }) + '\n');
  } else {
    const lines = [
      '',
      '  ZhiDian v1.0 Local Browser Playground (127.0.0.1 loopback only)',
      `  Open: ${url}`,
    ];
    if (fellBackFrom != null) {
      lines.push(`  Note: Port ${fellBackFrom} is in use; automatically fell back to 127.0.0.1:${port}`);
    }
    lines.push(
      '  Includes all 7 strict-CSP studios + Settings/MCP tab (zero Electron, zero GPU)',
      '  Press Ctrl+C to stop and clean up temporary sandbox fixtures.',
      '',
    );
    process.stdout.write(lines.join('\n'));
  }

  if (!noOpen) {
    try {
      if (process.platform === 'win32') {
        spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
      } else if (process.platform === 'darwin') {
        spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
      } else {
        spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
      }
    } catch {
      // ignore auto-open errors
    }
  }
} catch (err) {
  process.stderr.write(`[zhidian-playground] Failed to bind loopback port: ${err?.message || err}\n`);
  await cleanup(1);
}
