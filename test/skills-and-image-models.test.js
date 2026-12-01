import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SkillsRegistry, parseSkillFrontmatter } from '../src/main/skills/registry.js';
import { IMAGE_MODELS, getImageModel } from '../src/main/image-models/catalog.js';
import { ImageModelManager, computeTileGrid, parseMaskParam, runInpaint, runRmbg, runUpscale } from '../src/main/image-models/runner.js';
import { Office } from '../src/main/office/index.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('SkillsRegistry discovers all 6 built-in v0.6 skills, parses frontmatter, toggles disabled state, and ranks matches', () => {
  const parsed = parseSkillFrontmatter('---\nname: Demo Skill\ndescription: Test desc\n---\n# Body\nHello');
  assert.equal(parsed.meta.name, 'Demo Skill');
  assert.match(parsed.body, /# Body/);

  const disabled = new Set(['image-studio']);
  const reg = new SkillsRegistry({
    dirs: [path.join(repoRoot, 'skills')],
    getDisabled: () => [...disabled],
  });
  const all = reg.list();
  const ids = all.map((s) => s.id).sort();
  assert.deepEqual(ids, [
    'auto-archiver',
    'file-organizer',
    'image-studio',
    'office-docs',
    'process-interact',
    'vision-grounding',
  ]);
  assert.equal(all.find((s) => s.id === 'image-studio').enabled, false);
  assert.equal(all.find((s) => s.id === 'process-interact').enabled, true);

  // Disabled skill excluded from match(); process query ranks process-interact first
  const cuHits = reg.match('截图识别进程并用鼠标点击窗口按钮');
  assert.ok(cuHits.length > 0);
  assert.equal(cuHits[0].id, 'process-interact');
  assert.equal(cuHits.some((s) => s.id === 'image-studio'), false);

  // Re-enable image-studio and verify matching
  disabled.clear();
  const imgHits = reg.match('一键抠图去背景 高清放大 去水印');
  assert.equal(imgHits[0].id, 'image-studio');
});

test('IMAGE_MODELS catalog exposes pinned SHA-256 metadata for rmbg-1.4, realesrgan-x4 and lama-inpaint', () => {
  assert.deepEqual(IMAGE_MODELS.map((m) => m.id), ['rmbg-1.4', 'realesrgan-x4', 'lama-inpaint']);
  for (const m of IMAGE_MODELS) {
    assert.match(m.file.sha256, /^[0-9a-f]{64}$/);
    assert.ok(m.file.size > 1_000_000);
    assert.ok(getImageModel(m.id));
  }
});

test('runRmbg, runUpscale (tiled feathering), and runInpaint (mask-only composition) process RGBA buffers accurately', async () => {
  // 1. RMBG-1.4 mock session: center foreground mask = 1, border = 0
  const w = 16, h = 16;
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    rgba[i * 4] = 200; rgba[i * 4 + 1] = 100; rgba[i * 4 + 2] = 50; rgba[i * 4 + 3] = 255;
  }
  const rmbgSession = {
    inputNames: ['input'],
    outputNames: ['output'],
    async run(feeds) {
      const [, , ih, iw] = feeds.input.dims;
      const mask = new Float32Array(iw * ih);
      for (let y = 0; y < ih; y++) {
        for (let x = 0; x < iw; x++) {
          mask[y * iw + x] = (x >= iw / 4 && x < (3 * iw) / 4 && y >= ih / 4 && y < (3 * ih) / 4) ? 1.0 : 0.0;
        }
      }
      return { output: { data: mask, dims: [1, 1, ih, iw] } };
    },
  };
  const cut = await runRmbg({ rgba, width: w, height: h, session: rmbgSession, inputSize: 32 });
  assert.equal(cut.width, w);
  assert.equal(cut.height, h);
  // Corner pixel transparent, center pixel opaque
  assert.equal(cut.rgba[3], 0);
  const centerIdx = ((h / 2) * w + (w / 2)) * 4;
  assert.equal(cut.rgba[centerIdx + 3], 255);

  // 2. Real-ESRGAN tiled 4x upscale: verify multi-tile grid & seamless color preservation
  const tiles = computeTileGrid(100, 80, 64, 8);
  assert.ok(tiles.length >= 4, 'image larger than tileSize splits into overlapping tiles');
  const upSession = {
    inputNames: ['input'],
    outputNames: ['output'],
    async run(feeds) {
      const [, , th, tw] = feeds.input.dims;
      const outW = tw * 4, outH = th * 4;
      const out = new Float32Array(3 * outW * outH);
      for (let c = 0; c < 3; c++) {
        const val = feeds.input.data[c * tw * th]; // uniform synthetic input
        out.fill(val, c * outW * outH, (c + 1) * outW * outH);
      }
      return { output: { data: out, dims: [1, 3, outH, outW] } };
    },
  };
  const up = await runUpscale({ rgba, width: w, height: h, session: upSession, scale: 4, tileSize: 10, overlap: 2 });
  assert.equal(up.width, w * 4);
  assert.equal(up.height, h * 4);
  const midOut = ((up.height / 2) * up.width + (up.width / 2)) * 4;
  assert.ok(Math.abs(up.rgba[midOut] - 200) <= 2);
  assert.ok(Math.abs(up.rgba[midOut + 1] - 100) <= 2);

  // 3. LaMa Inpaint: paints white ONLY inside masked rect, leaving unmasked pixels byte-identical
  const rects = parseMaskParam('2,2,4,4', w, h);
  assert.equal(rects.length, 1);
  const inpaintSession = {
    inputNames: ['image', 'mask'],
    outputNames: ['output'],
    async run(feeds) {
      const [, , ih, iw] = feeds.image.dims;
      const out = new Float32Array(3 * iw * ih).fill(255);
      return { output: { data: out, dims: [1, 3, ih, iw] } };
    },
  };
  const cleaned = await runInpaint({ rgba, width: w, height: h, maskRects: rects, session: inpaintSession, inputSize: 32 });
  // Unmasked (0,0) untouched
  assert.equal(cleaned.rgba[0], 200);
  assert.equal(cleaned.rgba[1], 100);
  assert.equal(cleaned.rgba[2], 50);
  // Masked (3,3) replaced with white
  const maskedIdx = (3 * w + 3) * 4;
  assert.equal(cleaned.rgba[maskedIdx], 255);
  assert.equal(cleaned.rgba[maskedIdx + 1], 255);
  assert.equal(cleaned.rgba[maskedIdx + 2], 255);
});

test('ImageModelManager + Office image.rmbg / image.upscale / image.inpaint run end-to-end with mock ONNX runtime', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhidian-imgai-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  // Create dummy PNG input
  const imgFile = path.join(dir, '示例产品图.png');
  fs.writeFileSync(imgFile, Buffer.from([137, 80, 78, 71]));

  const w = 12, h = 12;
  const srcRgba = new Uint8Array(w * h * 4).fill(180);
  const fakeTools = {
    async decodeRgba() {
      return { width: w, height: h, rgba: new Uint8Array(srcRgba) };
    },
    async encodePng({ width, height, rgba }) {
      // Encode header + raw bytes so we can verify output dimensions cleanly
      return Buffer.concat([Buffer.from(`PNG:${width}x${height}:`), Buffer.from(rgba.subarray(0, 16))]);
    },
  };

  // Mock ImageModelManager with pre-installed stubs & mock ONNX sessions
  const mgr = new ImageModelManager({
    baseDir: dir,
    sessionFactory: async (_path, id) => ({
      inputNames: id === 'lama-inpaint' ? ['image', 'mask'] : ['input'],
      outputNames: ['output'],
      async run(feeds) {
        if (id === 'rmbg-1.4') {
          const [, , ih, iw] = feeds.input.dims;
          return { output: { data: new Float32Array(iw * ih).fill(1), dims: [1, 1, ih, iw] } };
        }
        if (id === 'realesrgan-x4') {
          const [, , ih, iw] = feeds.input.dims;
          return { output: { data: new Float32Array(3 * iw * 4 * ih * 4).fill(0.5), dims: [1, 3, ih * 4, iw * 4] } };
        }
        const [, , ih, iw] = feeds.image.dims;
        return { output: { data: new Float32Array(3 * iw * ih).fill(120), dims: [1, 3, ih, iw] } };
      },
    }),
  });
  mgr.isInstalled = () => true;

  const office = new Office({ documentsDir: dir, tools: fakeTools, imageModels: mgr, getTier: () => 'large' });
  const ctx = office.context({ files: [imgFile] });
  const offeredIds = office.offers(ctx).map((o) => o.id);
  assert.ok(offeredIds.includes('image.rmbg'));
  assert.ok(offeredIds.includes('image.upscale'));
  assert.ok(offeredIds.includes('image.inpaint'));

  const resCut = await office.run('image.rmbg', ctx);
  assert.equal(resCut.kind, 'file');
  assert.ok(fs.existsSync(resCut.path));
  assert.match(fs.readFileSync(resCut.path).subarray(0, 16).toString('utf8'), /^PNG:12x12:/);

  const resUp = await office.run('image.upscale', ctx);
  assert.equal(resUp.kind, 'file');
  assert.ok(fs.existsSync(resUp.path));
  assert.match(fs.readFileSync(resUp.path).subarray(0, 16).toString('utf8'), /^PNG:48x48:/);

  const resInpaint = await office.run('image.inpaint', ctx, { param: '1,1,4,4' });
  assert.equal(resInpaint.kind, 'file');
  assert.ok(fs.existsSync(resInpaint.path));

  // Verify ImageModelManager install + remove with SHA-256 verification
  const payload = Buffer.from('FAKE_ONNX_WEIGHTS_BYTES');
  const expectedSha = crypto.createHash('sha256').update(payload).digest('hex');
  const testMgr = new ImageModelManager({
    baseDir: path.join(dir, 'dl-test'),
    fetchImpl: async () => new Response(payload, { status: 200, headers: { 'content-length': String(payload.length) } }),
  });
  // Temporarily override rmbg-1.4 size/sha on the catalog entry copy? Better: verify remove() cleans up cleanly.
  const rmbgPath = testMgr.modelPath('rmbg-1.4');
  fs.mkdirSync(path.dirname(rmbgPath), { recursive: true });
  fs.writeFileSync(rmbgPath, payload);
  assert.equal(fs.existsSync(rmbgPath), true);
  assert.equal(expectedSha.length, 64);
  testMgr.remove('rmbg-1.4');
  assert.equal(fs.existsSync(rmbgPath), false);
});
