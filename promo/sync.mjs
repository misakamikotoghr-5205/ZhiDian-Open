// After recording footage again, the moments in it fall a little earlier or later. This puts
// the film's cuts back on those moments: it reads when things happened in each recording
// (promo/frames/<clip>.json) and rewrites the time maps in film.html.
//
//   node promo/sync.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const load = (clip) => JSON.parse(fs.readFileSync(path.join(here, 'frames', `${clip}.json`), 'utf8'));
const when = (rec, start, nth = 1) => {
  const found = rec.events.filter((e) => e.name.startsWith(start))[nth - 1];
  if (!found) throw new Error(`${rec.clip}: no event starting with "${start}"`);
  return found.t;
};

// [time in the scene, time in the recording] pairs: what the viewer should see when.
const MAPS = {
  ask: (r) => [
    [0, when(r, 'hotkey') - 1.8],
    [1.6, when(r, 'hotkey') + 0.1],
    [3.6, when(r, 'scope widened') + 0.2],
    [5.0, when(r, 'right-click: pinned') + 0.5],
    [6.6, when(r, 'asked')],
    [7.6, when(r, 'first words') - 0.05], // the wait for the first words, fast-forwarded
    [11.2, when(r, 'answer complete')],
    [14.2, when(r, 'AI cursor has pointed') + 0.5],
    [16.6, when(r, 'pinned the first card') + 0.1],
    [18.6, when(r, 'pinned the second card') + 0.1],
    [20.0, when(r, 'asked which is cheaper')],
    [21.0, when(r, 'first words (2)') - 0.05],
    [25.4, when(r, 'answer complete (2)')],
    [28.4, when(r, 'AI cursor has pointed (2)') + 0.1],
    [30.0, when(r, 'Esc') + 0.6],
    [31.6, when(r, 'end') - 0.3],
  ],
  act: (r) => [
    [0, 0.8],
    [2.6, when(r, 'panel appears') + 0.3],
    [4.6, when(r, 'clicked 自动排版') + 0.3],
    [7.2, when(r, 'pasted') + 1.2],
    [8.2, when(r, 'files selected') - 3.6],
    [10.6, when(r, 'files selected') + 0.4],
    [12.8, when(r, 'clicked 合并成 PDF') + 0.2],
    [14.6, when(r, 'done', 1) + 0.3],
    [16.6, when(r, 'done', 1) + 2.7],
    [17.6, when(r, 'panel appears (files, second time)') + 0.1],
    [19.4, when(r, 'clicked 做成 PPT') + 0.2],
    [22.6, when(r, 'end') - 0.2],
  ],
};

const file = path.join(here, 'film.html');
let html = fs.readFileSync(file, 'utf8');
for (const [clip, make] of Object.entries(MAPS)) {
  const rec = load(clip);
  const map = make(rec).map(([s, c]) => [s, Number(Math.max(0, c).toFixed(2))]);
  for (let i = 1; i < map.length; i++) if (map[i][1] < map[i - 1][1]) throw new Error(`${clip}: the recording runs backwards between ${map[i - 1]} and ${map[i]}`);
  const re = new RegExp(`(data-clip="${clip}" data-frames=")\\d+("\\s+data-map=")[^"]*(")`);
  if (!re.test(html)) throw new Error(`film.html has no clip "${clip}"`);
  html = html.replace(re, `$1${rec.frames}$2${JSON.stringify(map)}$3`);
  console.log(`${clip}: ${rec.frames} frames, ${map.length} cuts`);
}
fs.writeFileSync(file, html);
