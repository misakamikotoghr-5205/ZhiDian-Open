// Records product footage for the introduction film: the real app on a real (virtual) desktop,
// driven by real mouse and keyboard events, captured with ffmpeg.
//
//   xvfb-run -a -s "-screen 0 1282x800x24" node promo/record.mjs ask|act
//
// "ask" replays answers recorded from the real model (promo/recording.json, made from a CI
// log by promo/make-recording.py): this machine cannot run the model. The app labels the
// answers as a replay. "act" involves no model at all.
// Output: promo/frames/<clip>/00001.jpg ... and promo/frames/<clip>.json (when things happened).
import { createRequire } from 'node:module';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium, _electron: electron } = require('playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const clip = process.argv[2] ?? 'ask';
const W = 1282, H = 800, FPS = 30;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const x = (...args) => execFileSync('xdotool', args.map(String), { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, LC_ALL: 'C.UTF-8', LANG: 'C.UTF-8' } }).toString();

// ---- a hand on the mouse: moves take time and ease in and out
let at = { x: 640, y: 620 };
async function glide(tx, ty, ms = 700, linear = false) {
  const from = { ...at };
  const steps = Math.max(2, Math.round(ms / 16));
  for (let i = 1; i <= steps; i++) {
    const p = i / steps;
    const e = linear ? p : p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
    x('mousemove', Math.round(from.x + (tx - from.x) * e), Math.round(from.y + (ty - from.y) * e));
    await sleep(14);
  }
  at = { x: tx, y: ty };
}
const click = async (button = 1) => {
  x('mousedown', button);
  await sleep(70);
  x('mouseup', button);
};

for (const bin of ['openbox', 'xcompmgr']) {
  try {
    spawn(bin, [], { stdio: 'ignore', detached: true }).unref();
  } catch {}
}
await sleep(800);
try {
  execFileSync('xsetroot', ['-solid', '#f4f5f7']);
} catch {}

// ---- the application the person is working in
const stagePage = clip === 'act' ? 'promo/desk.html' : 'test/e2e/stage.html';
// For "act": a folder of real files, copied from promo/fixtures so the originals stay as they are.
const folder = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'promo-files-'))), '季度汇报');
fs.mkdirSync(folder);
const FILES = ['季度总结.docx', '销售数据.pdf', '图表.png', '发布计划.md'];
if (clip === 'act') for (const n of FILES) fs.copyFileSync(path.join(here, 'fixtures', n), path.join(folder, n));
// A fresh browser profile that will not offer to translate the (Chinese) page.
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'promo-stage-'));
fs.mkdirSync(path.join(profile, 'Default'), { recursive: true });
fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({ translate: { enabled: false }, translate_blocked_languages: ['zh-CN', 'zh', 'zh-TW'], intl: { accept_languages: 'zh-CN,zh' } }));
const stage = await chromium.launchPersistentContext(profile, {
  env: { ...process.env, LANGUAGE: 'zh_CN', LANG: 'zh_CN.UTF-8' },
  headless: false,
  viewport: null,
  args: ['--no-sandbox', '--window-position=0,0', `--window-size=${W},${H}`, '--hide-scrollbars', '--lang=zh-CN', '--disable-features=Translate,TranslateUI', '--app=file://' + path.join(repo, stagePage)],
});
let page = null;
for (let i = 0; i < 100 && !page; i++) {
  page = stage.pages().find((p) => p.url().includes(path.basename(stagePage))) ?? null;
  if (!page) await sleep(200);
}
await page.waitForLoadState('load');
if (clip === 'act') await page.evaluate((names) => window.setFiles(names), FILES);
await sleep(900);
await page.evaluate(() => window.addEventListener('mousemove', (e) => (window.__off = { x: e.screenX - e.clientX, y: e.screenY - e.clientY })));
x('mousemove', 600, 400);
await sleep(200);
x('mousemove', 640, 620);
await sleep(300);
const off = (await page.evaluate(() => window.__off)) ?? { x: 1, y: 20 };
const inner = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
console.log(`stage content ${inner.w}x${inner.h} at ${off.x},${off.y}`);
const rectOf = (name) =>
  page.evaluate(([n, o]) => {
    const r = document.querySelector(`[data-target="${n}"]`).getBoundingClientRect();
    return { x: r.x + o.x, y: r.y + o.y, w: r.width, h: r.height };
  }, [name, off]);
const centre = (r) => [Math.round(r.x + r.w / 2), Math.round(r.y + r.h / 2)];

// ---- Zhidian
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'promo-ud-'));
fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({ seenIntro: true, mcp: { enabled: false } }));
const app = await electron.launch({
  executablePath: require('electron'),
  args: ['--no-sandbox', repo],
  env: { ...process.env, NODE_OPTIONS: '', ZHIDIAN_TEST: '1', ZHIDIAN_USER_DATA: userData, ZHIDIAN_LOCAL_DIR: path.join(userData, 'local'), ZHIDIAN_BRAIN: 'replay', ZHIDIAN_REPLAY: path.join(here, 'recording.json') },
});
const main = (fn, arg) => app.evaluate(fn, arg);
const overlay = await app.firstWindow();
await overlay.waitForLoadState('domcontentloaded');
const ui = (fn, arg) => overlay.evaluate(fn, arg);
await sleep(1500);

// ---- camera
const outDir = path.join(here, 'frames');
fs.mkdirSync(outDir, { recursive: true });
const video = path.join(outDir, `${clip}.mp4`);
const camera = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'x11grab', '-draw_mouse', '1', '-framerate', String(FPS), '-video_size', `${W}x${H}`, '-i', process.env.DISPLAY, '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '10', '-pix_fmt', 'yuv420p', video], { stdio: ['pipe', 'inherit', 'inherit'] });
await sleep(1200);
const t0 = Date.now();
const events = [];
const mark = (name) => {
  const t = (Date.now() - t0) / 1000;
  events.push({ t: Number(t.toFixed(2)), name });
  console.log(`${t.toFixed(2).padStart(6)}  ${name}`);
};

/** Wheel the scope until the box is (about) this rectangle. */
async function scopeTo(rect, which = 'target') {
  for (let i = 0; i < 10; i++) {
    const b = await ui((w) => (w === 'target' ? window.__overlay.S.target ?? window.__overlay.S.box : window.__overlay.S.box), which);
    if (b && Math.abs(b.x - rect.x) <= 4 && Math.abs(b.y - rect.y) <= 4 && Math.abs(b.w - rect.w) <= 8 && Math.abs(b.h - rect.h) <= 8) return true;
    x('click', 4);
    await sleep(420);
  }
  return false;
}
/** Type into the question field like a person, and make sure every character arrived. */
async function typeQuestion(text) {
  x('type', '--delay', '130', text);
  await sleep(350);
  const got = await ui(() => document.getElementById('q').value);
  if (got !== text) throw new Error(`typed "${text}" but the field holds "${got}": record again`);
}
const waitAnswer = async (id) => {
  await overlay.waitForFunction((n) => window.__overlay.S.answer?.id === n && window.__overlay.S.answer.done, id, { timeout: 60000 });
};

try {
  if (clip === 'ask') {
    const table = await rectOf('table'), q2 = await rectOf('q2');
    const cardA = await rectOf('cardA'), cardB = await rectOf('cardB');
    mark('start');
    await sleep(900);
    await glide(q2.x + q2.w * 0.3, q2.y - 34, 1100);
    await sleep(500);
    x('key', 'alt+grave');
    mark('hotkey');
    await overlay.waitForFunction(() => window.__overlay.S.mode === 'pointing', null, { timeout: 8000 });
    await sleep(250);
    await glide(at.x + 6, at.y + 3, 200);
    await overlay.waitForFunction(() => window.__overlay.S.phase === 'hover', null, { timeout: 4000 });
    mark('dialog appears by itself');
    await sleep(1500);
    console.log('  scope reached the whole table:', await scopeTo(table));
    mark('scope widened');
    await sleep(900);
    await click(3);
    await overlay.waitForFunction(() => window.__overlay.S.phase === 'fixed', null, { timeout: 4000 });
    mark('right-click: pinned');
    await sleep(1500);
    await typeQuestion('哪个季度的销售额最高？');
    mark('typed the question');
    await sleep(300);
    x('key', 'Return');
    mark('asked');
    await overlay.waitForFunction(() => (window.__overlay.S.answer?.text ?? '').length > 0, null, { timeout: 30000 });
    mark('first words');
    await waitAnswer(1);
    mark('answer complete');
    await sleep(2600);
    mark('AI cursor has pointed');
    await sleep(1800);

    // Two things at once.
    await glide(cardA.x + cardA.w * 0.5, cardA.y + 70, 1000);
    await overlay.waitForFunction(() => window.__overlay.S.phase === 'hover', null, { timeout: 4000 });
    console.log('  scope reached card A:', await scopeTo(cardA));
    await sleep(500);
    await click(3);
    await overlay.waitForFunction(() => window.__overlay.S.fresh.length === 1, null, { timeout: 4000 });
    mark('pinned the first card');
    await sleep(700);
    await glide(cardB.x + cardB.w * 0.5, cardB.y + 70, 900);
    await sleep(500);
    console.log('  scope reached card B:', await scopeTo(cardB, 'box'));
    await sleep(500);
    await click(3);
    await overlay.waitForFunction(() => window.__overlay.S.fresh.length === 2, null, { timeout: 4000 });
    mark('pinned the second card');
    await sleep(1100);
    await typeQuestion('哪个更便宜？');
    await sleep(200);
    x('key', 'Return');
    mark('asked which is cheaper');
    await overlay.waitForFunction(() => window.__overlay.S.answer?.id === 2 && (window.__overlay.S.answer.text ?? '').length > 0, null, { timeout: 30000 });
    mark('first words (2)');
    await waitAnswer(2);
    mark('answer complete (2)');
    await sleep(3000);
    mark('AI cursor has pointed (2)');
    await sleep(1500);
    x('key', 'Escape');
    mark('Esc: back to the live screen, the answer stays');
    await sleep(2500);
    mark('end');
  }

  if (clip === 'act') {
    const panelButton = (label) => ui((l) => {
      const b = [...document.querySelectorAll('#act button')].find((n) => n.textContent.trim() === l && n.offsetParent);
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)];
    }, label);
    const pressPanel = async (label, ms = 800) => {
      const p = await panelButton(label);
      if (!p) throw new Error(`no "${label}" button on the panel`);
      await glide(p[0], p[1], ms);
      // The idle overlay lets clicks through except over its panels: give it a moment to notice.
      for (let i = 0; i < 40 && (await main(() => globalThis.__zhidian.state.clickThrough)); i++) await sleep(50);
      await sleep(260);
      await click(1);
    };
    const actState = (state) => overlay.waitForFunction((st) => window.__overlay.S.act?.state === st, state, { timeout: 90000 });
    const stageWindow = x('search', '--name', '桌面（演示用）').trim().split('\n').pop();

    // ---- selected text
    const text = await rectOf('text');
    const first = await page.evaluate((o) => {
      const range = document.createRange();
      const node = document.getElementById('text').firstChild;
      range.setStart(node, 0);
      range.setEnd(node, 1);
      const a = range.getBoundingClientRect();
      range.setStart(node, node.length - 1);
      range.setEnd(node, node.length);
      const b = range.getBoundingClientRect();
      return { x1: a.left + o.x, y1: a.top + a.height / 2 + o.y, x2: b.right + o.x, y2: b.top + b.height / 2 + o.y };
    }, off);
    mark('start');
    await sleep(900);
    await glide(first.x1 + 1, first.y1, 1000);
    await sleep(300);
    x('mousedown', 1);
    await glide(first.x2 + 6, first.y2 + 2, 1100, true); // one steady drag, no pause on the way
    x('mouseup', 1);
    mark('text selected');
    await actState('offer');
    mark('panel appears');
    await sleep(1400);
    await pressPanel('自动排版');
    mark('clicked 自动排版');
    await actState('done');
    await sleep(1500);
    // Back to the editor (on Windows and macOS the panel never takes the focus away), paste.
    x('windowactivate', '--sync', stageWindow);
    await sleep(500);
    x('key', 'ctrl+v');
    mark('pasted: replaced in place');
    await sleep(2400);
    await pressPanel('好的', 700);
    await sleep(600);

    // ---- selected files
    const area = await rectOf('files');
    await glide(area.x + 14, area.y + 12, 900);
    await sleep(250);
    x('mousedown', 1);
    await glide(area.x + area.w - 30, area.y + 318, 1300);
    await sleep(200);
    x('mouseup', 1);
    const picked = await page.evaluate(() => window.__selected);
    mark(`files selected: ${picked.join(', ')}`);
    // What the helper process reports on Windows and macOS is handed to the app here.
    await main((_e, files) => globalThis.__zhidian.onSelection({ files, text: '' }), picked.map((n) => path.join(folder, n)));
    await actState('offer');
    mark('panel appears (files)');
    await sleep(1500);
    await pressPanel('合并成 PDF');
    mark('clicked 合并成 PDF');
    await actState('done');
    const pdf = fs.readdirSync(folder).find((n) => n.endsWith('.pdf') && n.includes('合并'));
    mark(`done: ${pdf}`);
    await page.evaluate((n) => window.addFile(n), pdf);
    await sleep(2600);
    await pressPanel('关闭', 600);
    await sleep(500);

    // again, this time slides
    await main(() => globalThis.__zhidian.onSelection({ files: [], text: '' }));
    await glide(area.x + 14, area.y + 12, 800);
    x('mousedown', 1);
    await glide(area.x + area.w - 30, area.y + 150, 1000);
    await sleep(200);
    x('mouseup', 1);
    const picked2 = await page.evaluate(() => window.__selected);
    await main((_e, files) => globalThis.__zhidian.onSelection({ files, text: '' }), picked2.map((n) => path.join(folder, n)));
    await actState('offer');
    mark('panel appears (files, second time)');
    await sleep(1100);
    await pressPanel('做成 PPT');
    mark('clicked 做成 PPT');
    await actState('done');
    const deck = fs.readdirSync(folder).find((n) => n.endsWith('.pptx'));
    mark(`done: ${deck}`);
    await page.evaluate((n) => window.addFile(n), deck);
    await sleep(3000);
    mark('end');
    // Keep what was made, for the film's "real output" scene.
    const keep = path.join(here, 'frames', 'act-output');
    fs.rmSync(keep, { recursive: true, force: true });
    fs.mkdirSync(keep, { recursive: true });
    for (const n of fs.readdirSync(folder)) fs.copyFileSync(path.join(folder, n), path.join(keep, n));
    fs.writeFileSync(path.join(keep, 'pasted.txt'), await page.evaluate(() => document.getElementById('text').innerText));
  }
} catch (err) {
  console.error('recording failed: ' + (err.stack ?? err));
  process.exitCode = 1;
} finally {
  camera.stdin.write('q');
  await new Promise((r) => camera.once('close', r));
  await app.close().catch(() => {});
  await stage.close().catch(() => {});
}
// Frames for the film's renderer.
const framesDir = path.join(outDir, clip);
fs.rmSync(framesDir, { recursive: true, force: true });
fs.mkdirSync(framesDir, { recursive: true });
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', video, '-q:v', '2', path.join(framesDir, '%05d.jpg')]);
const count = fs.readdirSync(framesDir).length;
fs.writeFileSync(path.join(outDir, `${clip}.json`), JSON.stringify({ clip, fps: FPS, frames: count, seconds: count / FPS, events }, null, 1));
console.log(`${count} frames (${(count / FPS).toFixed(1)} s) in ${framesDir}`);
process.exit(process.exitCode ?? 0);
