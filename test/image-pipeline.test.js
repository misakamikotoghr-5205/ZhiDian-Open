import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

import {
  assertPixelBatchWithinBounds,
  BACKGROUND_PRESETS,
  compositeBackground,
  describePipelineSteps,
  executeImagePipeline,
  fallbackInpaintRgba,
  fallbackRmbgRgba,
  normalizePipelineSteps,
  orderPipelineSteps,
  parseColorRgba,
  parseImagePipelinePatch,
  roundedCorners,
} from '../src/core/image-pipeline.js';
import {
  decodeImageRgba,
  decodePngRgba,
  encodeImageFormat,
  encodeImagePng,
  encodeRgbaPng,
  MAX_EXPORT_PIXELS,
  MAX_PREVIEW_EDGE,
  sniffImageFormat,
} from '../src/main/office/image-codec.js';
import { ImageStudioService } from '../src/main/office/image-studio.js';
import { ImageModelManager } from '../src/main/image-models/runner.js';
import { Office } from '../src/main/office/index.js';
import { describeFiles } from '../src/core/office-kinds.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEMO_DIR = path.join(ROOT, 'promo', 'deck', 'public', 'v06-demo');
const TMP_DIRS = [];

function makeTmpDir(prefix = 'zhidian-img-pipe-') {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  TMP_DIRS.push(d);
  return d;
}

after(() => {
  for (const d of TMP_DIRS) {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function dataUrlToBuffer(dataUrl) {
  const m = /^data:image\/png;base64,(.+)$/.exec(String(dataUrl ?? ''));
  assert.ok(m, 'expected PNG data URL');
  return Buffer.from(m[1], 'base64');
}

function makeSolidWithCenterSubject(width, height, bg = [240, 240, 240, 255], fg = [200, 40, 40, 255]) {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const inside = x >= Math.floor(width * 0.25) && x < Math.ceil(width * 0.75)
        && y >= Math.floor(height * 0.25) && y < Math.ceil(height * 0.75);
      const c = inside ? fg : bg;
      const i = (y * width + x) * 4;
      rgba[i] = c[0];
      rgba[i + 1] = c[1];
      rgba[i + 2] = c[2];
      rgba[i + 3] = c[3];
    }
  }
  return { rgba, width, height };
}

function makeOversizedPngHeader(width, height) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const len = Buffer.alloc(4);
  len.writeUInt32BE(13, 0);
  const type = Buffer.from('IHDR', 'ascii');
  const crc = Buffer.alloc(4);
  const idat = zlib.deflateSync(Buffer.from([0, 0, 0, 0, 0]));
  const idatLen = Buffer.alloc(4);
  idatLen.writeUInt32BE(idat.length, 0);
  return Buffer.concat([
    sig, len, type, ihdr, crc,
    idatLen, Buffer.from('IDAT', 'ascii'), idat, Buffer.alloc(4),
    Buffer.alloc(4), Buffer.from('IEND', 'ascii'), Buffer.alloc(4),
  ]);
}

describe('Track 1: Browser-Safety & Electron-Free Static Guards', () => {
  it('src/core/image-pipeline.js has zero Node/Electron/Buffer/process/DOM-sink references', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/core/image-pipeline.js'), 'utf8');
    assert.equal(
      /from ['"](node:|electron)|\b(Buffer|process)\b|innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/.test(src),
      false,
      'image-pipeline.js must stay 100% browser-safe',
    );
  });

  it('image-codec.js, image-studio.js, tools-image-edit.js, tools-image-ai.js have zero electron imports', () => {
    for (const rel of [
      'src/main/office/image-codec.js',
      'src/main/office/image-studio.js',
      'src/main/office/tools-image-edit.js',
      'src/main/office/tools-image-ai.js',
    ]) {
      const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      assert.equal(/from ['"]electron|import\(['"]electron/.test(src), false, `${rel} must be Electron-free`);
    }
  });
});

describe('Track 1: Core RGBA Compositing, Rounded Corners & Pipeline Ordering', () => {
  it('parseColorRgba parses #RGB, #RRGGBB, #RRGGBBAA, and array inputs cleanly', () => {
    assert.deepEqual(parseColorRgba('#0F8'), [0, 255, 136, 255]);
    assert.deepEqual(parseColorRgba('#060B16'), [6, 11, 22, 255]);
    assert.deepEqual(parseColorRgba('#2B6CB080'), [43, 108, 176, 128]);
    assert.deepEqual(parseColorRgba([10, 20, 30]), [10, 20, 30, 255]);
  });

  it('compositeBackground handles transparent, solid, and 135deg multi-stop gradient with exact Porter-Duff blending', () => {
    const w = 20;
    const h = 10;
    const rgba = new Uint8Array(w * h * 4);
    // Exterior alpha = 0; semi-transparent pixel at (5, 5) alpha = 128; opaque subject at (10, 5)
    const semiIdx = (5 * w + 5) * 4;
    rgba[semiIdx] = 200; rgba[semiIdx + 1] = 100; rgba[semiIdx + 2] = 50; rgba[semiIdx + 3] = 128;
    const opaqueIdx = (5 * w + 10) * 4;
    rgba[opaqueIdx] = 250; rgba[opaqueIdx + 1] = 20; rgba[opaqueIdx + 2] = 30; rgba[opaqueIdx + 3] = 255;
    const originalCopy = new Uint8Array(rgba);

    // Transparent returns immutable clone
    const trans = compositeBackground(rgba, w, h, { style: 'transparent' });
    assert.notEqual(trans, rgba);
    assert.equal(trans[3], 0);
    assert.equal(trans[opaqueIdx], 250);

    // Solid (#2B6CB0 -> 43, 108, 176)
    const solid = compositeBackground(rgba, w, h, { style: 'solid', colors: ['#2B6CB0'] });
    assert.deepEqual([...solid.subarray(0, 4)], [43, 108, 176, 255]);
    assert.deepEqual([...solid.subarray(opaqueIdx, opaqueIdx + 4)], [250, 20, 30, 255]);
    // Semi-transparent blended cleanly: 200*(128/255) + 43*(127/255) ≈ 122
    assert.ok(Math.abs(solid[semiIdx] - 122) <= 1);
    assert.equal(solid[semiIdx + 3], 255);

    // Gradient 135deg (#060B16 -> #0EA5E9)
    const grad = compositeBackground(rgba, w, h, { preset: 'tech-dark' });
    // Top-left (0, 0) -> dark navy (6, 11, 22, 255)
    assert.deepEqual([...grad.subarray(0, 4)], [6, 11, 22, 255]);
    // Bottom-right (19, 9) -> bright cyan (14, 165, 233, 255)
    const br = ((h - 1) * w + (w - 1)) * 4;
    assert.deepEqual([...grad.subarray(br, br + 4)], [14, 165, 233, 255]);
    // Opaque subject untouched
    assert.deepEqual([...grad.subarray(opaqueIdx, opaqueIdx + 4)], [250, 20, 30, 255]);
    // Input never mutated
    assert.deepEqual(rgba, originalCopy);
  });

  it('roundedCorners zeros all 4 outer corners, preserves center & edge midpoints, and produces smooth AA', () => {
    const w = 40;
    const h = 40;
    const rgba = new Uint8Array(w * h * 4);
    for (let i = 0; i < rgba.length; i += 4) {
      rgba[i] = 100; rgba[i + 1] = 150; rgba[i + 2] = 200; rgba[i + 3] = 255;
    }
    const out = roundedCorners(rgba, w, h, 10);
    // Input untouched
    assert.equal(rgba[3], 255);
    // All 4 outer corners fully transparent
    assert.equal(out[(0 * w + 0) * 4 + 3], 0);
    assert.equal(out[(0 * w + (w - 1)) * 4 + 3], 0);
    assert.equal(out[((h - 1) * w + 0) * 4 + 3], 0);
    assert.equal(out[((h - 1) * w + (w - 1)) * 4 + 3], 0);
    // Edge midpoints & center remain opaque
    assert.equal(out[(0 * w + 20) * 4 + 3], 255);
    assert.equal(out[(20 * w + 20) * 4 + 3], 255);
    // Anti-aliased transition pixels exist near arc
    let aaCount = 0;
    for (let y = 0; y < 10; y++) {
      for (let x = 0; x < 10; x++) {
        const a = out[(y * w + x) * 4 + 3];
        if (a > 0 && a < 255) aaCount++;
      }
    }
    assert.ok(aaCount > 0, 'expected smooth anti-aliased edge pixels');
  });

  it('orderPipelineSteps enforces Phase 1 AI -> Phase 2 BG -> Phase 3 Pixel -> Phase 4 Rounded (zero snap-back)', async () => {
    const reversed = [
      { type: 'roundedCorners', params: { radius: 8 } },
      { type: 'cropAspect', params: { w: 16, h: 9 } },
      { type: 'brightness', params: { delta: 0.2 } },
      { type: 'compositeBackground', params: { preset: 'tech-dark' } },
      { type: 'rmbg' },
    ];
    const ordered = orderPipelineSteps(reversed);
    assert.deepEqual(
      ordered.map((s) => s.type),
      ['rmbg', 'compositeBackground', 'cropAspect', 'brightness', 'roundedCorners'],
    );

    const src = makeSolidWithCenterSubject(64, 64, [245, 245, 245, 255], [120, 60, 40, 255]);
    const res = await executeImagePipeline(src, reversed);
    // 64x64 cropped to 16:9 -> 64x36
    assert.equal(res.width, 64);
    assert.equal(res.height, 36);
    // Outer corners transparent from Phase 4 roundedCorners
    assert.equal(res.rgba[3], 0);
    assert.equal(res.rgba[((res.height - 1) * res.width + (res.width - 1)) * 4 + 3], 0);
    // Edge pixel inside rounded top edge (32, 0) has composited tech-dark gradient (not original light gray 245)
    const topMid = (0 * res.width + 32) * 4;
    assert.ok(res.rgba[topMid] < 140, `expected dark gradient bg, got R=${res.rgba[topMid]}`);
    assert.equal(res.rgba[topMid + 3], 255);
    // Center subject pixel brightened (120 + 0.2*255 = 171)
    const center = (Math.floor(res.height / 2) * res.width + Math.floor(res.width / 2)) * 4;
    assert.ok(res.rgba[center] > 155, `expected brightened subject, got R=${res.rgba[center]}`);
  });

  it('parseImagePipelinePatch handles multi-turn additive edits, overrides, negations, and reset', () => {
    // Turn 1
    const t1 = parseImagePipelinePatch('抠图换暗黑科技蓝渐变底，调亮20%并锐化', []);
    assert.equal(t1.matched, true);
    assert.equal(t1.reset, false);
    const t1Types = t1.steps.map((s) => s.type);
    assert.ok(t1Types.includes('rmbg'));
    assert.ok(t1Types.includes('compositeBackground'));
    assert.ok(t1Types.includes('brightness'));
    assert.ok(t1Types.includes('sharpen'));
    assert.equal(t1.steps.find((s) => s.type === 'compositeBackground').params.preset, 'tech-dark');
    assert.equal(t1.steps.find((s) => s.type === 'brightness').params.delta, 0.2);

    // Turn 2: additive crop + rounded corners
    const t2 = parseImagePipelinePatch('裁成16:9，加圆角16px', t1.steps);
    assert.equal(t2.matched, true);
    const t2Types = t2.steps.map((s) => s.type);
    assert.ok(t2Types.includes('rmbg'));
    assert.ok(t2Types.includes('compositeBackground'));
    assert.ok(t2Types.includes('brightness'));
    assert.ok(t2Types.includes('sharpen'));
    assert.ok(t2Types.includes('cropAspect'));
    assert.ok(t2Types.includes('roundedCorners'));
    assert.deepEqual(t2.steps.find((s) => s.type === 'cropAspect').params, { w: 16, h: 9 });
    assert.equal(t2.steps.find((s) => s.type === 'roundedCorners').params.radius, 16);

    // Turn 3: cancel rmbg, switch to solid white bg while keeping other steps
    const t3 = parseImagePipelinePatch('取消抠图，换成纯白底', t2.steps);
    assert.equal(t3.matched, true);
    assert.ok(!t3.steps.some((s) => s.type === 'rmbg'));
    const bg3 = t3.steps.find((s) => s.type === 'compositeBackground');
    assert.equal(bg3.params.style, 'solid');
    assert.deepEqual(bg3.params.colors, ['#FFFFFF']);
    assert.ok(t3.steps.some((s) => s.type === 'brightness'));
    assert.ok(t3.steps.some((s) => s.type === 'roundedCorners'));

    // Turn 4: inpaint top-right watermark
    const t4 = parseImagePipelinePatch('去右上角水印', t3.steps);
    const inp = t4.steps.find((s) => s.type === 'inpaint');
    assert.ok(inp);
    assert.equal(inp.params.region, 'top-right');

    // Turn 5: reset
    const t5 = parseImagePipelinePatch('重置', t4.steps);
    assert.equal(t5.matched, true);
    assert.equal(t5.reset, true);
    assert.deepEqual(t5.steps, []);
    assert.match(describePipelineSteps([]), /原图/);
  });

  it('fallbackInpaintRgba mutates strictly inside mask and preserves exterior bytes identically', () => {
    const img = makeSolidWithCenterSubject(32, 32, [40, 80, 120, 255], [40, 80, 120, 255]);
    // Paint bright watermark in explicit box (4, 4, 8, 6)
    for (let y = 4; y < 10; y++) {
      for (let x = 4; x < 12; x++) {
        const i = (y * 32 + x) * 4;
        img.rgba[i] = 255; img.rgba[i + 1] = 255; img.rgba[i + 2] = 255;
      }
    }
    const out = fallbackInpaintRgba(img.rgba, 32, 32, { region: '4,4,8,6' });
    // Center of watermark replaced by surrounding blue-gray (40, 80, 120)
    const mid = (7 * 32 + 8) * 4;
    assert.ok(Math.abs(out[mid] - 40) <= 2);
    assert.ok(Math.abs(out[mid + 1] - 80) <= 2);
    // Exterior pixels untouched
    assert.deepEqual([...out.subarray(0, 4)], [40, 80, 120, 255]);
    assert.equal(out[(31 * 32 + 31) * 4], 40);
  });
});

describe('Track 1: Pure-Node Codec (PNG/JPEG/WebP + 40 MP Guard) & Office Actions', () => {
  it('encodes & decodes JPEG and WebP in pure Node without Electron, and image.edit works on both', async () => {
    const dir = makeTmpDir('zhidian-codec-');
    const src = makeSolidWithCenterSubject(48, 32, [20, 60, 180, 255], [220, 180, 40, 255]);

    const jpgBuf = await encodeImageFormat(src, 'jpeg', { quality: 0.95 });
    const webpBuf = await encodeImageFormat(src, 'webp', { quality: 0.95 });
    assert.equal(sniffImageFormat(jpgBuf), 'jpeg');
    assert.equal(sniffImageFormat(webpBuf), 'webp');

    const jpgPath = path.join(dir, 'sample.jpg');
    const webpPath = path.join(dir, 'sample.webp');
    fs.writeFileSync(jpgPath, jpgBuf);
    fs.writeFileSync(webpPath, webpBuf);

    const decJpg = await decodeImageRgba(jpgPath, null);
    const decWebp = await decodeImageRgba(webpPath, null);
    assert.equal(decJpg.width, 48);
    assert.equal(decJpg.height, 32);
    assert.equal(decWebp.width, 48);
    assert.equal(decWebp.height, 32);
    // Verify blue corner & yellow center survive lossy codec closely
    assert.ok(decJpg.rgba[2] > 140 && decJpg.rgba[0] < 60);
    const center = (16 * 48 + 24) * 4;
    assert.ok(decWebp.rgba[center] > 180 && decWebp.rgba[center + 1] > 140);

    // Run Office image.edit directly on real .jpg and .webp in pure Node
    const office = new Office({ documentsDir: dir, tools: {}, getTier: () => 'large' });
    const resJpg = await office.run('image.edit', { kind: 'files', files: describeFiles([jpgPath]) }, { param: '顺时针旋转90度，调亮20%' });
    assert.equal(resJpg.kind, 'file');
    assert.equal(resJpg.width, 32);
    assert.equal(resJpg.height, 48);
    assert.ok(fs.existsSync(resJpg.path));

    const resWebp = await office.run('image.edit', { kind: 'files', files: describeFiles([webpPath]) }, { param: '圆角8px' });
    assert.equal(resWebp.kind, 'file');
    const decEditedWebp = decodePngRgba(fs.readFileSync(resWebp.path));
    assert.equal(decEditedWebp.rgba[3], 0);
  });

  it('rejects >40 MP PNG header BEFORE allocating or inflating (IMAGE_TOO_LARGE)', async () => {
    const oversized = makeOversizedPngHeader(10_000, 10_000); // 100 MP > 40 MP
    assert.throws(
      () => decodePngRgba(oversized),
      (err) => err?.code === 'IMAGE_TOO_LARGE',
    );
    await assert.rejects(
      () => decodeImageRgba(oversized, null),
      (err) => err?.code === 'IMAGE_TOO_LARGE',
    );
  });

  it('tools-image-ai saves atomically without ..png bug and supports pure-Node PNG without env.tools mocks', async () => {
    const dir = makeTmpDir('zhidian-ai-atomic-');
    const src = makeSolidWithCenterSubject(16, 16, [255, 255, 255, 255], [40, 120, 220, 255]);
    const srcPath = path.join(dir, 'poster.png');
    fs.writeFileSync(srcPath, encodeRgbaPng(src));

    const mgr = new ImageModelManager({
      baseDir: dir,
      sessionFactory: async () => ({
        inputNames: ['input'],
        outputNames: ['output'],
        async run() {
          const data = new Float32Array(1024 * 1024).fill(0.9);
          return { output: { data, dims: [1, 1, 1024, 1024] } };
        },
      }),
    });
    mgr.isInstalled = () => true;

    const office = new Office({ documentsDir: dir, tools: {}, imageModels: mgr, getTier: () => 'large' });
    const ctx = { kind: 'files', files: describeFiles([srcPath]) };
    const r1 = await office.run('image.rmbg', ctx);
    const r2 = await office.run('image.rmbg', ctx);
    assert.ok(r1.path.endsWith('.png') && !r1.path.endsWith('..png'));
    assert.notEqual(r1.path, r2.path, 'atomic save must not overwrite previous output');
    assert.ok(fs.existsSync(r1.path) && fs.existsSync(r2.path));
  });
});

describe('Track 1: ImageStudioService Full Contract C Lifecycle', () => {
  it('opens real demo asset with baseOverridePath, composites gradient, crops 16:9 + rounded corners, undoes, and exports PNG', async () => {
    const beforePath = path.join(DEMO_DIR, 'ai_rmbg_before.png');
    const afterPath = path.join(DEMO_DIR, 'ai_rmbg_after.png');
    assert.ok(fs.existsSync(beforePath), 'demo ai_rmbg_before.png must exist');
    assert.ok(fs.existsSync(afterPath), 'demo ai_rmbg_after.png must exist');

    const beforeBytes = fs.readFileSync(beforePath);
    const afterBytes = fs.readFileSync(afterPath);
    const outDir = makeTmpDir('zhidian-studio-demo-');
    const svc = new ImageStudioService({ documentsDir: outDir });

    const opened = await svc.open({ filePath: beforePath, baseOverridePath: afterPath });
    assert.equal(opened.ok, true);
    assert.equal(opened.width, 960);
    assert.equal(opened.height, 600);
    assert.ok(opened.originalDataUrl.startsWith('data:image/png;base64,'));
    assert.equal(opened.onnxStatus.runtimeAvailable, false);
    assert.equal(opened.onnxStatus.available, false);
    assert.equal(opened.hasBaseOverride, true);

    // Turn 1: rmbg + dark-tech gradient + brighten + sharpen
    const p1 = await svc.preview({
      sessionId: opened.sessionId,
      instruction: '抠图换暗黑科技蓝渐变底，调亮并锐化',
    });
    assert.equal(p1.ok, true);
    assert.equal(p1.width, 960);
    assert.equal(p1.height, 600);
    assert.ok(p1.usedFallbackLabel && p1.usedFallbackLabel.length > 0, 'must honestly report sample base label');
    const p1Buf = dataUrlToBuffer(p1.previewDataUrl);
    assert.notEqual(sha256(p1Buf), sha256(beforeBytes));
    assert.notEqual(sha256(p1Buf), sha256(afterBytes));

    const p1Dec = decodePngRgba(p1Buf);
    // Top-left corner (0,0) reflects dark navy brightened, bottom-right reflects bright cyan
    const tlB = p1Dec.rgba[2];
    const brB = p1Dec.rgba[((p1Dec.height - 1) * p1Dec.width + (p1Dec.width - 1)) * 4 + 2];
    assert.ok(brB > tlB + 80, `expected gradient contrast TL B=${tlB} vs BR B=${brB}`);

    // Turn 2: 16:9 crop + 20px rounded corners
    const p2 = await svc.preview({
      sessionId: opened.sessionId,
      instruction: '裁成16:9，加圆角20px',
    });
    assert.equal(p2.ok, true);
    assert.equal(p2.width, 960);
    assert.equal(p2.height, 540);
    assert.equal(p2.canUndo, true);
    const p2Dec = decodePngRgba(dataUrlToBuffer(p2.previewDataUrl));
    assert.equal(p2Dec.rgba[3], 0, 'top-left corner must be transparent');

    // Undo restores Turn 1 (960x600)
    const undone = await svc.undo({ sessionId: opened.sessionId });
    assert.equal(undone.ok, true);
    assert.equal(undone.undone, true);
    assert.equal(undone.width, 960);
    assert.equal(undone.height, 600);
    assert.ok(!undone.steps.some((s) => s.type === 'cropAspect'));

    // Export lossless PNG to disk without touching original
    const exp = await svc.exportPng({ sessionId: opened.sessionId, outputDir: outDir });
    assert.equal(exp.ok, true);
    assert.ok(fs.existsSync(exp.path));
    assert.notEqual(exp.path, beforePath);
    assert.equal(exp.width, 960);
    assert.equal(exp.height, 600);
    assert.equal(sha256(fs.readFileSync(beforePath)), sha256(beforeBytes), 'original file must remain untouched');
    const expDec = decodePngRgba(fs.readFileSync(exp.path));
    assert.equal(expDec.width, 960);
    assert.equal(expDec.height, 600);
  });

  it('uses honest pure-RGBA border fallback when neither ONNX nor baseOverridePath is available', async () => {
    const dir = makeTmpDir('zhidian-studio-fallback-');
    const src = makeSolidWithCenterSubject(60, 40, [20, 200, 20, 255], [200, 30, 30, 255]);
    const filePath = path.join(dir, 'green-screen.png');
    fs.writeFileSync(filePath, encodeRgbaPng(src));

    const svc = new ImageStudioService({ documentsDir: dir });
    const opened = await svc.open({ filePath });
    assert.equal(opened.ok, true);

    const p1 = await svc.preview({ sessionId: opened.sessionId, instruction: '抠图换纯白底' });
    assert.equal(p1.ok, true);
    assert.match(p1.usedFallbackLabel, /RGBA/);
    const dec = decodePngRgba(dataUrlToBuffer(p1.previewDataUrl));
    // Exterior green corner replaced with solid white (255, 255, 255, 255)
    assert.deepEqual([...dec.rgba.subarray(0, 4)], [255, 255, 255, 255]);
    // Interior red subject preserved
    const mid = (20 * 60 + 30) * 4;
    assert.ok(dec.rgba[mid] > 180 && dec.rgba[mid + 1] < 50);
  });

  it('executes live mock ONNX path cleanly with usedFallbackLabel === null when sessionFactory & model ready', async () => {
    const dir = makeTmpDir('zhidian-studio-onnx-');
    const src = makeSolidWithCenterSubject(24, 24, [10, 10, 10, 255], [220, 220, 220, 255]);
    const filePath = path.join(dir, 'product.png');
    fs.writeFileSync(filePath, encodeRgbaPng(src));

    let onnxInvoked = 0;
    const mgr = new ImageModelManager({
      baseDir: dir,
      sessionFactory: async () => ({
        inputNames: ['input'],
        outputNames: ['output'],
        async run() {
          onnxInvoked++;
          const data = new Float32Array(1024 * 1024);
          // Alpha 1 in center, 0 outside
          for (let y = 256; y < 768; y++) {
            for (let x = 256; x < 768; x++) data[y * 1024 + x] = 1.0;
          }
          return { output: { data, dims: [1, 1, 1024, 1024] } };
        },
      }),
    });
    mgr.isInstalled = (id) => id === 'rmbg-1.4';

    const svc = new ImageStudioService({ imageModels: mgr, documentsDir: dir });
    const opened = await svc.open({ filePath });
    assert.equal(opened.ok, true);
    assert.equal(opened.onnxStatus.runtimeAvailable, true);
    assert.equal(opened.onnxStatus.available, true);
    assert.equal(opened.onnxStatus.models['rmbg-1.4'].ready, true);

    const p1 = await svc.preview({ sessionId: opened.sessionId, instruction: '抠图换证件蓝' });
    assert.equal(p1.ok, true);
    assert.equal(onnxInvoked, 1);
    assert.equal(p1.usedFallbackLabel, null);
    const dec = decodePngRgba(dataUrlToBuffer(p1.previewDataUrl));
    assert.deepEqual([...dec.rgba.subarray(0, 4)], [43, 108, 176, 255]);
  });

  it('clamps preview to 1600px longest edge while preserving full 2000x1000 resolution on exportPng', async () => {
    const dir = makeTmpDir('zhidian-studio-hi-res-');
    const w = 2000;
    const h = 1000;
    const rgba = new Uint8Array(w * h * 4);
    for (let i = 0; i < rgba.length; i += 4) {
      rgba[i] = 80; rgba[i + 1] = 120; rgba[i + 2] = 160; rgba[i + 3] = 255;
    }
    const filePath = path.join(dir, 'large.png');
    fs.writeFileSync(filePath, encodeRgbaPng({ rgba, width: w, height: h }));

    const svc = new ImageStudioService({ documentsDir: dir, maxPreviewEdge: MAX_PREVIEW_EDGE });
    const opened = await svc.open({ filePath });
    assert.equal(opened.ok, true);
    assert.equal(opened.width, 2000);
    assert.equal(opened.height, 1000);
    assert.equal(opened.previewWidth, 1600);
    assert.equal(opened.previewHeight, 800);

    const prev = await svc.preview({ sessionId: opened.sessionId, instruction: '调亮10%' });
    assert.equal(prev.ok, true);
    assert.equal(prev.width, 1600);
    assert.equal(prev.height, 800);

    const exp = await svc.exportPng({ sessionId: opened.sessionId, outputDir: dir });
    assert.equal(exp.ok, true);
    assert.equal(exp.width, 2000);
    assert.equal(exp.height, 1000);
    const expDec = decodePngRgba(fs.readFileSync(exp.path));
    assert.equal(expDec.width, 2000);
    assert.equal(expDec.height, 1000);
  });

  it('returns clean { ok: false, error } on invalid sessionId, missing filePath, and >40MP input', async () => {
    const dir = makeTmpDir('zhidian-studio-err-');
    const badPng = path.join(dir, 'huge.png');
    fs.writeFileSync(badPng, makeOversizedPngHeader(10_000, 10_000));

    const svc = new ImageStudioService({ documentsDir: dir });
    const rMissing = await svc.open({ filePath: path.join(dir, 'nope.png') });
    assert.equal(rMissing.ok, false);
    assert.ok(rMissing.error);

    const rHuge = await svc.open({ filePath: badPng });
    assert.equal(rHuge.ok, false);
    assert.match(rHuge.error, /超出安全上限/);

    const rBadSession = await svc.preview({ sessionId: 'nonexistent', instruction: '调亮' });
    assert.equal(rBadSession.ok, false);

    const rBadUndo = await svc.undo({ sessionId: 'nonexistent' });
    assert.equal(rBadUndo.ok, false);

    const rBadExport = await svc.exportPng({ sessionId: 'nonexistent' });
    assert.equal(rBadExport.ok, false);
  });
});

describe('Track 1: Iteration 2 Security, Robustness & Edge-Case Regressions', () => {
  it('Item 5: decodeImageRgba rejects corrupted & truncated PNGs instead of silently resolving all-zero garbage via canvas', async () => {
    // Build a noisy 16x16 RGBA PNG and corrupt bytes inside IDAT payload
    const w = 16;
    const h = 16;
    const rgba = new Uint8Array(w * h * 4);
    for (let i = 0; i < rgba.length; i += 4) {
      rgba[i] = (i * 37) & 0xff;
      rgba[i + 1] = (i * 73) & 0xff;
      rgba[i + 2] = (i * 109) & 0xff;
      rgba[i + 3] = 255;
    }
    const validPng = encodeRgbaPng({ rgba, width: w, height: h });
    const idatPos = validPng.indexOf(Buffer.from('IDAT', 'ascii'));
    assert.ok(idatPos > 0);

    const corrupted = Buffer.from(validPng);
    corrupted[idatPos + 10] ^= 0xff;
    corrupted[idatPos + 12] ^= 0xaa;
    corrupted[idatPos + 14] ^= 0x55;
    assert.throws(() => decodePngRgba(corrupted));
    await assert.rejects(() => decodeImageRgba(corrupted, null));

    const truncated = validPng.subarray(0, idatPos + 20);
    assert.throws(() => decodePngRgba(truncated));
    await assert.rejects(() => decodeImageRgba(truncated, null));

    const badMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    await assert.rejects(
      () => decodeImageRgba(badMagic, null),
      (err) => /[\u4e00-\u9fff]/.test(String(err?.message)) && !/Unsupported image type/i.test(String(err?.message)),
    );
  });

  it('Item 6: rejects >40MP fallback upscale & pre-checks scale/resize/border BEFORE large allocation', async () => {
    const dir = makeTmpDir('zhidian-40mp-guard-');
    // 2000x2000 (4MP): 4x upscale = 8000x8000 = 64MP > 40MP
    const w = 2000;
    const h = 2000;
    const big = new Uint8Array(w * h * 4);
    big.fill(120);
    const bigPath = path.join(dir, 'sq2000.png');
    fs.writeFileSync(bigPath, encodeRgbaPng({ rgba: big, width: w, height: h }));

    const svc = new ImageStudioService({ documentsDir: dir });
    const opened = await svc.open({ filePath: bigPath });
    assert.equal(opened.ok, true);

    // Fallback upscale 4x: preview succeeds (clamped to 1600px), export MUST reject 64MP > 40MP!
    const pUp = await svc.preview({ sessionId: opened.sessionId, instruction: '4倍超分' });
    assert.equal(pUp.ok, true);
    const expUp = await svc.exportPng({ sessionId: opened.sessionId, outputDir: dir });
    assert.equal(expUp.ok, false);
    assert.match(expUp.error, /40MP 安全上限/);

    // Pre-allocation guard on scale 4x in export mode rejects rapidly (< 250ms)
    const pScale = await svc.preview({
      sessionId: opened.sessionId,
      steps: [{ type: 'scale', params: { factor: 4 } }],
    });
    assert.equal(pScale.ok, true);
    assert.equal(pScale.width, 1600);
    const t0 = Date.now();
    const expScale = await svc.exportPng({ sessionId: opened.sessionId, outputDir: dir });
    const elapsedScale = Date.now() - t0;
    assert.equal(expScale.ok, false);
    assert.match(expScale.error, /40MP 安全上限/);
    assert.ok(elapsedScale < 250, `scale 4x export guard took ${elapsedScale}ms (expected < 250ms pre-alloc)`);

    // Direct executeImagePipeline pre-allocation guard on resize 8000x8000 and border overflow
    const tiny = makeSolidWithCenterSubject(16, 16);
    const t1 = Date.now();
    await assert.rejects(
      () => executeImagePipeline(tiny, [{ type: 'resize', params: { width: 8000, height: 8000 } }], { maxPixels: MAX_EXPORT_PIXELS }),
      (err) => err?.code === 'IMAGE_TOO_LARGE' && /40MP 安全上限/.test(err.message),
    );
    assert.ok(Date.now() - t1 < 150, 'resize 8000x8000 must reject before allocating');

    const img100 = makeSolidWithCenterSubject(100, 100);
    await assert.rejects(
      () => executeImagePipeline(img100, [{ type: 'border', params: { size: 50 } }], { maxPixels: 30_000 }),
      (err) => err?.code === 'IMAGE_TOO_LARGE',
    );
  });

  it('Item 11: baseOverrideStep inferred from filename & consumed at most once (no hijack or multi-AI clobber)', async () => {
    const beforePath = path.join(DEMO_DIR, 'ai_rmbg_before.png');
    const afterPath = path.join(DEMO_DIR, 'ai_rmbg_after.png');
    const dir = makeTmpDir('zhidian-override-step-');

    const svc = new ImageStudioService({ documentsDir: dir });
    const opened = await svc.open({ filePath: beforePath, baseOverridePath: afterPath });
    assert.equal(opened.ok, true);

    // Unrelated upscale step MUST NOT be hijacked by ai_rmbg_after.png cutout!
    const onlyUpscale = await svc.preview({
      sessionId: opened.sessionId,
      steps: [{ type: 'upscale', params: { factor: 2 } }],
    });
    assert.equal(onlyUpscale.ok, true);
    assert.equal(onlyUpscale.width, 1600);
    assert.equal(onlyUpscale.height, 1000);
    assert.ok(!String(onlyUpscale.usedFallbackLabel || '').includes('预生成 ONNX 样本基底'));
    const upDec = decodePngRgba(dataUrlToBuffer(onlyUpscale.previewDataUrl));
    assert.equal(upDec.rgba[3], 255, 'upscale-only must preserve opaque original corner (not rmbg cutout)');

    // Chained rmbg + upscale: rmbg consumes baseOverride once, upscale scales cutout cleanly
    const chained = await svc.preview({
      sessionId: opened.sessionId,
      steps: [],
      instruction: '抠图并高清放大4倍',
    });
    assert.equal(chained.ok, true);
    assert.equal(chained.width, 1600);
    assert.equal(chained.height, 1000);
    assert.match(chained.usedFallbackLabel, /预生成 ONNX 样本基底/);
    const chDec = decodePngRgba(dataUrlToBuffer(chained.previewDataUrl));
    assert.equal(chDec.rgba[3], 0, 'cutout transparency must survive chained upscale');

    const expChained = await svc.exportPng({ sessionId: opened.sessionId, outputDir: dir });
    assert.equal(expChained.ok, true);
    assert.equal(expChained.width, 1920);
    assert.equal(expChained.height, 1200);

    // Filename inference for upscale & inpaint overrides
    const small = makeSolidWithCenterSubject(16, 16, [10, 20, 30, 255], [200, 50, 50, 255]);
    const rawP = path.join(dir, 'raw.png');
    const upOverride = path.join(dir, 'sample_esrgan_after.png');
    const inpOverride = path.join(dir, 'sample_lama_after.png');
    fs.writeFileSync(rawP, encodeRgbaPng(small));
    fs.writeFileSync(upOverride, encodeRgbaPng(makeSolidWithCenterSubject(32, 32, [0, 255, 0, 255], [0, 255, 0, 255])));
    fs.writeFileSync(inpOverride, encodeRgbaPng(makeSolidWithCenterSubject(16, 16, [0, 0, 255, 255], [0, 0, 255, 255])));

    const oUp = await svc.open({ filePath: rawP, baseOverridePath: upOverride });
    const rRmbgOnUp = await svc.preview({ sessionId: oUp.sessionId, steps: [{ type: 'rmbg' }] });
    assert.equal(rRmbgOnUp.width, 16, 'esrgan override must NOT hijack rmbg');
    const rUpOnUp = await svc.preview({ sessionId: oUp.sessionId, steps: [{ type: 'upscale', params: { factor: 2 } }] });
    assert.equal(rUpOnUp.width, 32, 'esrgan override must apply to upscale');

    const oInp = await svc.open({ filePath: rawP, baseOverridePath: inpOverride });
    const rRmbgOnInp = await svc.preview({ sessionId: oInp.sessionId, steps: [{ type: 'rmbg' }] });
    assert.ok(!String(rRmbgOnInp.usedFallbackLabel || '').includes('预生成 ONNX 样本基底'));
    const rInpOnInp = await svc.preview({ sessionId: oInp.sessionId, steps: [{ type: 'inpaint' }] });
    assert.match(rInpOnInp.usedFallbackLabel, /预生成 ONNX 样本基底/);
  });

  it('Item 12: negBg removes color/preset backgrounds, preserves 去白边->trim, 去背景色->transparent, 圆角0px->remove, and clampByte rounding', () => {
    const withWhiteBg = [{ type: 'compositeBackground', params: { preset: 'white' } }];
    for (const phrase of [
      '取消白底',
      '不要白底',
      '去掉纯白底',
      '取消蓝底',
      '不要证件蓝',
      '不要红底',
      '不要黑底',
      '取消渐变',
      '取消纯色',
    ]) {
      const res = parseImagePipelinePatch(phrase, withWhiteBg);
      assert.equal(res.matched, true, `expected match for "${phrase}"`);
      assert.deepEqual(res.steps, [], `expected "${phrase}" to remove compositeBackground`);
      assert.ok(res.removedTypes.includes('compositeBackground'), `expected removedTypes for "${phrase}"`);
    }

    // Compound remove + switch
    const switched = parseImagePipelinePatch('取消白底，换成证件蓝', withWhiteBg);
    assert.equal(switched.steps.length, 1);
    assert.equal(switched.steps[0].params.preset, 'id-blue');

    // 去白边 / 去掉白边 MUST still map strictly to trim (never compositeBackground!)
    for (const trimPhrase of ['去白边', '去掉白边']) {
      const t = parseImagePipelinePatch(trimPhrase, []);
      assert.deepEqual(t.steps.map((s) => s.type), ['trim'], `"${trimPhrase}" must map strictly to trim`);
    }

    // 去背景色 -> transparent background (not rmbg), while 去背景 -> rmbg
    const bgColor = parseImagePipelinePatch('去背景色', []);
    assert.deepEqual(bgColor.steps.map((s) => s.type), ['compositeBackground']);
    assert.equal(bgColor.steps[0].params.preset, 'transparent');
    const rmbg = parseImagePipelinePatch('去背景', []);
    assert.deepEqual(rmbg.steps.map((s) => s.type), ['rmbg']);

    // 圆角0px removes roundedCorners instead of clamping 0 -> 2
    const r0Existing = parseImagePipelinePatch('圆角0px', [{ type: 'roundedCorners', params: { radius: 24 } }]);
    assert.equal(r0Existing.matched, true);
    assert.deepEqual(r0Existing.steps, []);
    assert.ok(r0Existing.removedTypes.includes('roundedCorners'));
    const r0Empty = parseImagePipelinePatch('圆角0px', []);
    assert.deepEqual(r0Empty.steps, []);

    // fgA === 0 gradient midpoint rounds via clampByte (127.5 -> 128, not truncated to 127)
    const trans3x1 = new Uint8Array(3 * 1 * 4); // all alpha 0
    const grad = compositeBackground(trans3x1, 3, 1, {
      style: 'gradient',
      colors: ['#000000', '#FFFFFF'],
      angle: 90,
    });
    assert.deepEqual([...grad.subarray(4, 8)], [128, 128, 128, 255]);

    // Prototype keys on preset never crash or leak
    const protoSafe = compositeBackground(trans3x1, 3, 1, { preset: 'toString' });
    assert.equal(protoSafe.length, 12);
    const normProto = normalizePipelineSteps([{ type: 'compositeBackground', preset: 'constructor' }]);
    assert.equal(normProto[0].params.style, 'transparent');
  });

  it('Item 13: tools-image-edit applies compositeBackground & roundedCorners even when combined with pixel ops', async () => {
    const dir = makeTmpDir('zhidian-img-edit-combo-');
    // Transparent outer border, opaque red center
    const rgba = new Uint8Array(32 * 32 * 4);
    for (let y = 8; y < 24; y++) {
      for (let x = 8; x < 24; x++) {
        const i = (y * 32 + x) * 4;
        rgba[i] = 180; rgba[i + 1] = 40; rgba[i + 2] = 40; rgba[i + 3] = 255;
      }
    }
    const pngPath = path.join(dir, 'cutout.png');
    fs.writeFileSync(pngPath, encodeRgbaPng({ rgba, width: 32, height: 32 }));

    const office = new Office({ documentsDir: dir, tools: {}, getTier: () => 'large' });
    const res1 = await office.run('image.edit', { kind: 'files', files: describeFiles([pngPath]) }, {
      param: '换暗黑科技蓝渐变底并调亮',
    });
    assert.equal(res1.kind, 'file');
    const dec1 = decodePngRgba(fs.readFileSync(res1.path));
    // Outer corner is now opaque composited+brightened gradient (not alpha 0!)
    assert.equal(dec1.rgba[3], 255);
    assert.ok(dec1.rgba[0] > 30, `expected brightened dark-tech TL R>30, got ${dec1.rgba[0]}`);
    const br = (31 * 32 + 31) * 4;
    assert.ok(dec1.rgba[br + 2] > dec1.rgba[2] + 80, 'expected gradient contrast from TL to BR');

    // Combined brightness + roundedCorners on opaque image
    const opqPath = path.join(dir, 'opaque.png');
    fs.writeFileSync(opqPath, encodeRgbaPng(makeSolidWithCenterSubject(32, 32, [100, 100, 100, 255], [100, 100, 100, 255])));
    const res2 = await office.run('image.edit', { kind: 'files', files: describeFiles([opqPath]) }, {
      param: '调亮并加圆角10px',
    });
    const dec2 = decodePngRgba(fs.readFileSync(res2.path));
    assert.equal(dec2.rgba[3], 0, 'rounded corner must be transparent');
    const center = (16 * 32 + 16) * 4;
    assert.ok(dec2.rgba[center] > 130, 'center must be brightened');
  });

  it('Item 15: ImageStudioService undo() is atomic on failure & .get() accepts both string and object', async () => {
    const dir = makeTmpDir('zhidian-img-atomic-undo-');
    const imgPath = path.join(dir, 'card.png');
    fs.writeFileSync(imgPath, encodeRgbaPng(makeSolidWithCenterSubject(24, 24)));

    let failEncode = false;
    const svc = new ImageStudioService({
      documentsDir: dir,
      tools: {
        encodePng: async (img) => {
          if (failEncode) throw new Error('simulated encode failure');
          return encodeRgbaPng(img);
        },
      },
    });

    const opened = await svc.open({ filePath: imgPath });
    assert.equal(opened.ok, true);
    // .get() accepts both string and object
    assert.equal(svc.get(opened.sessionId)?.sessionId, opened.sessionId);
    assert.equal(svc.get({ sessionId: opened.sessionId })?.sessionId, opened.sessionId);

    const p1 = await svc.preview({ sessionId: opened.sessionId, instruction: '调亮20%' });
    assert.equal(p1.ok, true);
    assert.equal(p1.canUndo, true);
    assert.equal(p1.steps.length, 1);

    // Failed undo must NOT pop history or corrupt steps
    failEncode = true;
    const failedUndo = await svc.undo({ sessionId: opened.sessionId });
    assert.equal(failedUndo.ok, false);
    const snapAfterFail = svc.get(opened.sessionId);
    assert.equal(snapAfterFail.canUndo, true);
    assert.equal(snapAfterFail.steps.length, 1);

    // Succeeding undo afterwards cleanly restores []
    failEncode = false;
    const okUndo = await svc.undo({ sessionId: opened.sessionId });
    assert.equal(okUndo.ok, true);
    assert.equal(okUndo.undone, true);
    assert.deepEqual(okUndo.steps, []);
    assert.equal(okUndo.canUndo, false);

    assert.equal(svc.close({ sessionId: opened.sessionId }), true);
    assert.equal(svc.get(opened.sessionId), null);
  });
});

describe('Track 1: Iteration 3 Adversarial Regressions (Items 4 & 5)', () => {
  it('Iter3-Item4: sanitizes invalid numeric pixel step params without NaN dims, Uint8Array(0), all-black corruption, or RangeError', async () => {
    const tiny = { rgba: new Uint8Array(20 * 20 * 4).fill(120), width: 20, height: 20 };

    // 1. resize {} -> dropped cleanly (no NaN x NaN, no Uint8Array(0))
    assert.deepEqual(normalizePipelineSteps([{ type: 'resize', params: {} }]), []);
    assert.deepEqual(normalizePipelineSteps([{ type: 'resize', params: { width: 'abc', height: 'def' } }]), []);
    assert.deepEqual(normalizePipelineSteps([{ type: 'resize', params: { width: -5, height: 0 } }]), []);

    const rEmpty = await executeImagePipeline(tiny, [{ type: 'resize', params: {} }]);
    assert.equal(rEmpty.width, 20);
    assert.equal(rEmpty.height, 20);
    assert.equal(rEmpty.rgba.length, 20 * 20 * 4);

    // 2. Partial invalid resize discards only invalid dimension
    const rBadW = await executeImagePipeline(tiny, [{ type: 'resize', params: { width: 'abc', height: 10 } }]);
    assert.equal(rBadW.width, 10);
    assert.equal(rBadW.height, 10);
    assert.equal(rBadW.rgba.length, 10 * 10 * 4);

    const rBadH = await executeImagePipeline(tiny, [{ type: 'resize', params: { width: 10, height: 'abc' } }]);
    assert.equal(rBadH.width, 10);
    assert.equal(rBadH.height, 10);
    assert.equal(rBadH.rgba.length, 10 * 10 * 4);

    // Also in preview mode (maxEdge: 1600)
    const rBadWPrev = await executeImagePipeline(tiny, [{ type: 'resize', params: { width: 'abc', height: 10 } }], { maxEdge: 1600 });
    assert.equal(rBadWPrev.width, 10);
    assert.equal(rBadWPrev.height, 10);

    // 3. border { size: 'abc' } and invalid/hex colors never throw RangeError
    const rBadBorder = await executeImagePipeline(tiny, [{ type: 'border', params: { size: 'abc', color: 'not-a-color' } }]);
    assert.equal(rBadBorder.width, 20 + 24 * 2);
    assert.equal(rBadBorder.height, 20 + 24 * 2);
    assert.equal(rBadBorder.rgba.length, rBadBorder.width * rBadBorder.height * 4);
    assert.deepEqual([...rBadBorder.rgba.subarray(0, 4)], [255, 255, 255, 255]);

    const rHexBorder = await executeImagePipeline(tiny, [{ type: 'border', params: { size: 4, color: '#ff0000' } }]);
    assert.equal(rHexBorder.width, 28);
    assert.deepEqual([...rHexBorder.rgba.subarray(0, 4)], [255, 0, 0, 255]);

    // 4. All other pixel ops with non-finite/string garbage stay finite and never zero-out image to black
    const junkSteps = [
      { type: 'scale', params: { factor: 'abc' } },
      { type: 'scale', params: { factor: Infinity } },
      { type: 'cropAspect', params: { w: 'abc', h: 9 } },
      { type: 'cropAspect', params: { w: 16, h: 0 } },
      { type: 'rotate', params: { deg: 'abc' } },
      { type: 'blur', params: { radius: 'abc' } },
      { type: 'sharpen', params: { amount: 'abc' } },
      { type: 'brightness', params: { delta: 'abc' } },
      { type: 'contrast', params: { factor: 'abc' } },
      { type: 'saturation', params: { factor: 'abc' } },
    ];
    const rAll = await executeImagePipeline(tiny, junkSteps);
    assert.equal(Number.isInteger(rAll.width) && rAll.width > 0, true);
    assert.equal(Number.isInteger(rAll.height) && rAll.height > 0, true);
    assert.equal(rAll.rgba.length, rAll.width * rAll.height * 4);
    assert.ok(rAll.rgba[0] > 50, `blur/sharpen invalid params must not zero pixels to black (got ${rAll.rgba[0]})`);
  });

  it('Iter3-Item5: enforces pre-allocation 40MP bounds in tools-image-edit.js (< 200ms) and upfront in tools-image-ai.js (0 ONNX calls)', async () => {
    const dir = makeTmpDir('zhidian-tools-40mp-');

    // Direct export verification
    assert.throws(
      () => assertPixelBatchWithinBounds(16, 16, [{ op: 'resize', width: 8000, height: 8000 }], MAX_EXPORT_PIXELS),
      (err) => err?.code === 'IMAGE_TOO_LARGE' && /40MP 安全上限/.test(err.message),
    );

    // 1. tools-image-edit.js pure pixel-op path: 16x16 + "缩放到8000x8000" rejects pre-allocation (< 200ms)
    const tiny16Path = path.join(dir, 'tiny16.png');
    fs.writeFileSync(tiny16Path, encodeRgbaPng(makeSolidWithCenterSubject(16, 16)));
    const officeEdit = new Office({ documentsDir: dir, tools: {}, getTier: () => 'large' });

    const t0 = Date.now();
    await assert.rejects(
      () => officeEdit.run('image.edit', { kind: 'files', files: describeFiles([tiny16Path]) }, { param: '缩放到8000x8000' }),
      (err) => err?.code === 'IMAGE_TOO_LARGE' && /40MP 安全上限/.test(err.message),
    );
    const ms1 = Date.now() - t0;
    assert.ok(ms1 < 200, `tools-image-edit 8000x8000 took ${ms1}ms (expected < 200ms pre-alloc)`);

    // 2. tools-image-edit.js pure pixel-op path: 4000x4000 + "放大2倍" rejects pre-allocation (< 200ms)
    const fake4000Path = path.join(dir, 'sq4000.png');
    fs.writeFileSync(fake4000Path, encodeRgbaPng(makeSolidWithCenterSubject(8, 8)));
    const officeEdit4k = new Office({
      documentsDir: dir,
      tools: {
        decodeRgba: async () => ({ rgba: new Uint8Array(4000 * 4000 * 4), width: 4000, height: 4000 }),
      },
      getTier: () => 'large',
    });
    const t1 = Date.now();
    await assert.rejects(
      () => officeEdit4k.run('image.edit', { kind: 'files', files: describeFiles([fake4000Path]) }, { param: '放大2倍' }),
      (err) => err?.code === 'IMAGE_TOO_LARGE' && /40MP 安全上限/.test(err.message),
    );
    const ms2 = Date.now() - t1;
    assert.ok(ms2 < 200, `tools-image-edit 4000x4000 scale 2x took ${ms2}ms (expected < 200ms pre-alloc)`);

    // 3. tools-image-ai.js image.upscale on 2000x2000 rejects upfront BEFORE invoking imageModels.process() (0 calls)
    const sq2000Path = path.join(dir, 'sq2000.png');
    fs.writeFileSync(sq2000Path, encodeRgbaPng({ rgba: new Uint8Array(2000 * 2000 * 4).fill(100), width: 2000, height: 2000 }));
    let invoked = 0;
    const officeAi = new Office({
      documentsDir: dir,
      tools: {},
      getTier: () => 'large',
      imageModels: {
        async process() {
          invoked++;
          return { rgba: new Uint8Array(4), width: 1, height: 1 };
        },
      },
    });
    await assert.rejects(
      () => officeAi.run('image.upscale', { kind: 'files', files: describeFiles([sq2000Path]) }),
      (err) => err?.code === 'IMAGE_TOO_LARGE' && /40MP 安全上限/.test(err.message),
    );
    assert.equal(invoked, 0, 'imageModels.process must be invoked 0 times when 4x upscale exceeds 40MP');
  });
});


