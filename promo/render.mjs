// Renders promo/film.html to an MP4, one frame at a time: seek, screenshot, pipe to ffmpeg.
//
//   node promo/render.mjs [out.mp4] [--from 0] [--to 999] [--still 12.5 out.png]
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const out = args[0] && !args[0].startsWith('--') ? args[0] : path.join(here, 'zhidian-promo.mp4');

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
await page.goto(pathToFileURL(path.join(here, 'film.html')).toString());
await page.waitForFunction(() => window.film);
const { total, fps } = await page.evaluate(() => ({ total: window.film.total, fps: window.film.fps }));

if (args.includes('--still')) {
  const i = args.indexOf('--still');
  await page.evaluate((t) => window.film.seek(t), Number(args[i + 1]));
  await page.screenshot({ path: args[i + 2] ?? 'still.png' });
  await browser.close();
  process.exit(0);
}

const from = Number(opt('--from', 0)), to = Math.min(total, Number(opt('--to', total)));
const ffmpeg = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'mjpeg', '-i', '-', '-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-r', String(fps), out], { stdio: ['pipe', 'inherit', 'inherit'] });
const frames = Math.round((to - from) * fps);
const t0 = Date.now();
for (let i = 0; i < frames; i++) {
  await page.evaluate((t) => window.film.seek(t), from + i / fps);
  const shot = await page.screenshot({ type: 'jpeg', quality: 95 });
  if (!ffmpeg.stdin.write(shot)) await new Promise((r) => ffmpeg.stdin.once('drain', r));
  if (i % 150 === 0) console.log(`frame ${i}/${frames}  ${(from + i / fps).toFixed(1)} s  (${((Date.now() - t0) / 1000).toFixed(0)} s elapsed)`);
}
ffmpeg.stdin.end();
await new Promise((r) => ffmpeg.once('close', r));
await browser.close();
console.log(`wrote ${out}: ${(to - from).toFixed(1)} s, ${(fs.statSync(out).size / 1e6).toFixed(1)} MB`);
