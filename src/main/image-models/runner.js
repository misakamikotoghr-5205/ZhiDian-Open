// Local ONNX image-processing pipeline (`rmbg-1.4`, `realesrgan-x4`, `lama-inpaint`).
// Pure JS pixel pre/post-processing + tiled inference + pluggable ONNX Runtime execution
// (dynamically loads `onnxruntime-node` when installed; supports injectable sessionFactory for tests).
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { IMAGE_MODELS, IMAGE_SOURCES, getImageModel } from './catalog.js';
import { download, sha256File } from '../local/download.js';

function clampByte(v) {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

/** Bilinear resize for 4-channel RGBA Uint8Array buffers. */
export function resizeRgbaBilinear(src, sw, sh, dw, dh) {
  if (sw === dw && sh === dh) return new Uint8Array(src);
  const out = new Uint8Array(dw * dh * 4);
  const scaleX = sw / dw;
  const scaleY = sh / dh;
  for (let y = 0; y < dh; y++) {
    const gy = (y + 0.5) * scaleY - 0.5;
    const y0 = Math.max(0, Math.min(sh - 1, Math.floor(gy)));
    const y1 = Math.min(sh - 1, y0 + 1);
    const fy = Math.max(0, Math.min(1, gy - y0));
    for (let x = 0; x < dw; x++) {
      const gx = (x + 0.5) * scaleX - 0.5;
      const x0 = Math.max(0, Math.min(sw - 1, Math.floor(gx)));
      const x1 = Math.min(sw - 1, x0 + 1);
      const fx = Math.max(0, Math.min(1, gx - x0));
      const i00 = (y0 * sw + x0) * 4;
      const i10 = (y0 * sw + x1) * 4;
      const i01 = (y1 * sw + x0) * 4;
      const i11 = (y1 * sw + x1) * 4;
      const o = (y * dw + x) * 4;
      for (let c = 0; c < 4; c++) {
        const top = src[i00 + c] + (src[i10 + c] - src[i00 + c]) * fx;
        const bot = src[i01 + c] + (src[i11 + c] - src[i01 + c]) * fx;
        out[o + c] = clampByte(top + (bot - top) * fy);
      }
    }
  }
  return out;
}

/** Resize a 1-channel Float32 alpha/mask map from (sw, sh) to (dw, dh). */
export function resizeSingleChannelBilinear(src, sw, sh, dw, dh) {
  if (sw === dw && sh === dh) return new Float32Array(src);
  const out = new Float32Array(dw * dh);
  const scaleX = sw / dw;
  const scaleY = sh / dh;
  for (let y = 0; y < dh; y++) {
    const gy = (y + 0.5) * scaleY - 0.5;
    const y0 = Math.max(0, Math.min(sh - 1, Math.floor(gy)));
    const y1 = Math.min(sh - 1, y0 + 1);
    const fy = Math.max(0, Math.min(1, gy - y0));
    for (let x = 0; x < dw; x++) {
      const gx = (x + 0.5) * scaleX - 0.5;
      const x0 = Math.max(0, Math.min(sw - 1, Math.floor(gx)));
      const x1 = Math.min(sw - 1, x0 + 1);
      const fx = Math.max(0, Math.min(1, gx - x0));
      const v00 = src[y0 * sw + x0];
      const v10 = src[y0 * sw + x1];
      const v01 = src[y1 * sw + x0];
      const v11 = src[y1 * sw + x1];
      const top = v00 + (v10 - v00) * fx;
      const bot = v01 + (v11 - v01) * fx;
      out[y * dw + x] = top + (bot - top) * fy;
    }
  }
  return out;
}

/** Convert RGBA Uint8Array into NCHW Float32Array `[1, 3, h, w]`. */
export function rgbaToNchwFloat32(rgba, w, h, { mean = [0, 0, 0], std = [1, 1, 1], scale = 1 / 255 } = {}) {
  const plane = w * h;
  const out = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) {
    const o = i * 4;
    out[i] = (rgba[o] * scale - mean[0]) / std[0];
    out[plane + i] = (rgba[o + 1] * scale - mean[1]) / std[1];
    out[2 * plane + i] = (rgba[o + 2] * scale - mean[2]) / std[2];
  }
  return out;
}

/** Convert NCHW Float32Array `[1, 3, h, w]` back to opaque RGBA Uint8Array. */
export function nchwFloat32ToRgba(data, w, h, { scale = 255 } = {}) {
  const plane = w * h;
  const out = new Uint8Array(plane * 4);
  for (let i = 0; i < plane; i++) {
    const o = i * 4;
    out[o] = clampByte(data[i] * scale);
    out[o + 1] = clampByte(data[plane + i] * scale);
    out[o + 2] = clampByte(data[2 * plane + i] * scale);
    out[o + 3] = 255;
  }
  return out;
}

/** Compute overlapping tile coordinates so large images can be upscaled with bounded RAM. */
export function computeTileGrid(width, height, tileSize = 128, overlap = 16) {
  const step = Math.max(16, tileSize - overlap * 2);
  const xs = [];
  const ys = [];
  for (let x = 0; x < width; x += step) {
    const tx = Math.min(x, Math.max(0, width - tileSize));
    if (!xs.length || xs[xs.length - 1] !== tx) xs.push(tx);
    if (tx + tileSize >= width) break;
  }
  for (let y = 0; y < height; y += step) {
    const ty = Math.min(y, Math.max(0, height - tileSize));
    if (!ys.length || ys[ys.length - 1] !== ty) ys.push(ty);
    if (ty + tileSize >= height) break;
  }
  const tiles = [];
  for (const y of ys) {
    for (const x of xs) {
      tiles.push({ x, y, w: Math.min(tileSize, width - x), h: Math.min(tileSize, height - y) });
    }
  }
  return tiles;
}

/** Parse watermark/inpaint region param (`bottom-right`, `top-right`, `bottom-left`, `top-left`, `center`, or `x,y,w,h`). */
export function parseMaskParam(param, width, height) {
  const s = String(param ?? '').trim().toLowerCase();
  const rectMatch = /^(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)$/.exec(s);
  if (rectMatch) {
    const maxW = Number.isFinite(width) && width > 0 ? width : Number.MAX_SAFE_INTEGER;
    const maxH = Number.isFinite(height) && height > 0 ? height : Number.MAX_SAFE_INTEGER;
    const x = Math.max(0, Math.min(maxW - 1, Number(rectMatch[1])));
    const y = Math.max(0, Math.min(maxH - 1, Number(rectMatch[2])));
    const w = Math.max(1, Math.min(maxW - x, Number(rectMatch[3])));
    const h = Math.max(1, Math.min(maxH - y, Number(rectMatch[4])));
    return [{ x, y, w, h }];
  }
  const mw = Math.max(16, Math.round(width * 0.24));
  const mh = Math.max(16, Math.round(height * 0.12));
  if (s === 'top-left') return [{ x: 0, y: 0, w: mw, h: mh }];
  if (s === 'top-right') return [{ x: width - mw, y: 0, w: mw, h: mh }];
  if (s === 'bottom-left') return [{ x: 0, y: height - mh, w: mw, h: mh }];
  if (s === 'center') return [{ x: Math.round((width - mw) / 2), y: Math.round((height - mh) / 2), w: mw, h: mh }];
  // Default: bottom-right corner (the most common watermark location)
  return [{ x: Math.max(0, width - mw), y: Math.max(0, height - mh), w: mw, h: mh }];
}

/** Build a single-channel binary Float32 mask (`1.0` inside masked rects, `0.0` outside). */
export function buildInpaintMask(width, height, rects) {
  const mask = new Float32Array(width * height);
  for (const r of rects ?? []) {
    const x0 = Math.max(0, Math.floor(r.x));
    const y0 = Math.max(0, Math.floor(r.y));
    const x1 = Math.min(width, Math.ceil(r.x + r.w));
    const y1 = Math.min(height, Math.ceil(r.y + r.h));
    for (let y = y0; y < y1; y++) {
      mask.fill(1, y * width + x0, y * width + x1);
    }
  }
  return mask;
}

/** Run RMBG-1.4 background removal on RGBA image using an ONNX session. */
export async function runRmbg({ rgba, width, height, session, inputSize = 1024 }) {
  const resized = resizeRgbaBilinear(rgba, width, height, inputSize, inputSize);
  const inputTensor = rgbaToNchwFloat32(resized, inputSize, inputSize, {
    mean: [0.5, 0.5, 0.5],
    std: [1.0, 1.0, 1.0],
    scale: 1 / 255,
  });
  const inputName = session.inputNames?.[0] || 'input';
  const outputs = await session.run({ [inputName]: { data: inputTensor, dims: [1, 3, inputSize, inputSize], type: 'float32' } });
  const firstOut = outputs[session.outputNames?.[0] || Object.keys(outputs)[0]];
  const matteRaw = firstOut.data;
  let minV = Infinity, maxV = -Infinity;
  for (let i = 0; i < matteRaw.length; i++) {
    if (matteRaw[i] < minV) minV = matteRaw[i];
    if (matteRaw[i] > maxV) maxV = matteRaw[i];
  }
  const span = maxV - minV > 1e-6 ? maxV - minV : 1;
  const norm = new Float32Array(inputSize * inputSize);
  for (let i = 0; i < norm.length; i++) norm[i] = Math.max(0, Math.min(1, (matteRaw[i] - minV) / span));
  const fullAlpha = resizeSingleChannelBilinear(norm, inputSize, inputSize, width, height);
  const out = new Uint8Array(rgba);
  for (let i = 0; i < width * height; i++) {
    out[i * 4 + 3] = clampByte(fullAlpha[i] * 255);
  }
  return { rgba: out, width, height };
}

/** Run Real-ESRGAN x4 tiled super-resolution on RGBA image using an ONNX session. */
export async function runUpscale({ rgba, width, height, session, scale = 4, tileSize = 128, overlap = 16 }) {
  const outW = width * scale;
  const outH = height * scale;
  const accum = new Float32Array(outW * outH * 3);
  const weightSum = new Float32Array(outW * outH);
  const tiles = computeTileGrid(width, height, tileSize, overlap);
  const inputName = session.inputNames?.[0] || 'input';

  for (const tile of tiles) {
    const tileRgba = new Uint8Array(tile.w * tile.h * 4);
    for (let y = 0; y < tile.h; y++) {
      const srcOff = ((tile.y + y) * width + tile.x) * 4;
      tileRgba.set(rgba.subarray(srcOff, srcOff + tile.w * 4), y * tile.w * 4);
    }
    const tensor = rgbaToNchwFloat32(tileRgba, tile.w, tile.h, { scale: 1 / 255 });
    const outputs = await session.run({ [inputName]: { data: tensor, dims: [1, 3, tile.h, tile.w], type: 'float32' } });
    const firstOut = outputs[session.outputNames?.[0] || Object.keys(outputs)[0]];
    const tw = tile.w * scale;
    const th = tile.h * scale;
    const plane = tw * th;
    const ox0 = tile.x * scale;
    const oy0 = tile.y * scale;
    const feather = Math.max(1, overlap * scale);

    for (let y = 0; y < th; y++) {
      const wy = Math.min(1, (y + 1) / feather, (th - y) / feather);
      for (let x = 0; x < tw; x++) {
        const wx = Math.min(1, (x + 1) / feather, (tw - x) / feather);
        const w = Math.max(0.05, wx * wy);
        const srcIdx = y * tw + x;
        const dstIdx = (oy0 + y) * outW + (ox0 + x);
        accum[dstIdx * 3] += Math.max(0, Math.min(1, firstOut.data[srcIdx])) * 255 * w;
        accum[dstIdx * 3 + 1] += Math.max(0, Math.min(1, firstOut.data[plane + srcIdx])) * 255 * w;
        accum[dstIdx * 3 + 2] += Math.max(0, Math.min(1, firstOut.data[2 * plane + srcIdx])) * 255 * w;
        weightSum[dstIdx] += w;
      }
    }
  }

  // Preserve alpha transparency (e.g. after RMBG cutout) by bilinearly upscaling the alpha matte.
  let hasTransparency = false;
  for (let i = 0; i < width * height; i++) {
    if (rgba[i * 4 + 3] < 255) {
      hasTransparency = true;
      break;
    }
  }
  let upAlpha = null;
  if (hasTransparency) {
    const srcAlpha = new Float32Array(width * height);
    for (let i = 0; i < width * height; i++) srcAlpha[i] = rgba[i * 4 + 3] / 255;
    upAlpha = resizeSingleChannelBilinear(srcAlpha, width, height, outW, outH);
  }

  const out = new Uint8Array(outW * outH * 4);
  for (let i = 0; i < outW * outH; i++) {
    const w = weightSum[i] || 1;
    out[i * 4] = clampByte(accum[i * 3] / w);
    out[i * 4 + 1] = clampByte(accum[i * 3 + 1] / w);
    out[i * 4 + 2] = clampByte(accum[i * 3 + 2] / w);
    out[i * 4 + 3] = upAlpha ? clampByte(upAlpha[i] * 255) : 255;
  }
  return { rgba: out, width: outW, height: outH };
}

/** Run LaMa mask-guided watermark/object removal on RGBA image using an ONNX session. */
export async function runInpaint({ rgba, width, height, maskRects, session, inputSize = 512 }) {
  const resizedImg = resizeRgbaBilinear(rgba, width, height, inputSize, inputSize);
  const fullMask = buildInpaintMask(width, height, maskRects);
  const resizedMask = resizeSingleChannelBilinear(fullMask, width, height, inputSize, inputSize);
  for (let i = 0; i < resizedMask.length; i++) resizedMask[i] = resizedMask[i] >= 0.25 ? 1 : 0;

  const imgTensor = rgbaToNchwFloat32(resizedImg, inputSize, inputSize, { scale: 1 / 255 });
  const imgName = session.inputNames?.[0] || 'image';
  const maskName = session.inputNames?.[1] || 'mask';
  const outputs = await session.run({
    [imgName]: { data: imgTensor, dims: [1, 3, inputSize, inputSize], type: 'float32' },
    [maskName]: { data: resizedMask, dims: [1, 1, inputSize, inputSize], type: 'float32' },
  });
  const firstOut = outputs[session.outputNames?.[0] || Object.keys(outputs)[0]];
  // LaMa ONNX outputs either [0..255] or [0..1]; auto-detect scale cleanly.
  let maxVal = 0;
  for (let i = 0; i < Math.min(2048, firstOut.data.length); i++) {
    if (firstOut.data[i] > maxVal) maxVal = firstOut.data[i];
  }
  const outScale = maxVal <= 1.5 ? 255 : 1;
  const inpaintedSmall = nchwFloat32ToRgba(firstOut.data, inputSize, inputSize, { scale: outScale });
  const inpaintedFull = resizeRgbaBilinear(inpaintedSmall, inputSize, inputSize, width, height);

  // Composite inpainted pixels strictly inside the masked region, keeping unmasked pixels untouched!
  const out = new Uint8Array(rgba);
  for (let i = 0; i < width * height; i++) {
    const a = fullMask[i];
    if (a <= 0) continue;
    const o = i * 4;
    out[o] = clampByte(out[o] * (1 - a) + inpaintedFull[o] * a);
    out[o + 1] = clampByte(out[o + 1] * (1 - a) + inpaintedFull[o + 1] * a);
    out[o + 2] = clampByte(out[o + 2] * (1 - a) + inpaintedFull[o + 2] * a);
  }
  return { rgba: out, width, height };
}

/** Default ONNX Runtime session loader using optional `onnxruntime-node`. */
async function defaultSessionFactory(modelPath) {
  let ort;
  try {
    ort = await import('onnxruntime-node');
  } catch {
    throw new Error('未检测到 onnxruntime-node 运行时，请先在项目目录执行 npm install onnxruntime-node 后再启用本地 ONNX 图片模型。');
  }
  const providers = process.platform === 'win32'
    ? ['dml', 'cpu']
    : process.platform === 'darwin'
      ? ['coreml', 'cpu']
      : ['cpu'];
  let session;
  try {
    session = await ort.InferenceSession.create(modelPath, { executionProviders: providers });
  } catch {
    session = await ort.InferenceSession.create(modelPath, { executionProviders: ['cpu'] });
  }
  return {
    inputNames: session.inputNames,
    outputNames: session.outputNames,
    async run(feeds) {
      const ortFeeds = {};
      for (const [k, v] of Object.entries(feeds)) {
        ortFeeds[k] = new ort.Tensor(v.type || 'float32', v.data, v.dims);
      }
      return session.run(ortFeeds);
    },
  };
}

export class ImageModelManager extends EventEmitter {
  constructor({ baseDir, fetchImpl, sessionFactory = defaultSessionFactory } = {}) {
    super();
    this.baseDir = baseDir;
    this.fetchImpl = fetchImpl;
    this.sessionFactory = sessionFactory;
    this.sessions = new Map();
    this.installing = null;
  }

  modelsDir() {
    return path.join(this.baseDir, 'image-models');
  }

  modelPath(id) {
    const m = getImageModel(id);
    if (!m) return null;
    return path.join(this.modelsDir(), m.file.saveAs);
  }

  isInstalled(id) {
    const m = getImageModel(id);
    if (!m) return false;
    const p = this.modelPath(id);
    try {
      const st = fs.statSync(p);
      return st.isFile() && (m.file.size ? st.size === m.file.size : st.size > 0);
    } catch {
      return false;
    }
  }

  status() {
    return {
      dir: this.modelsDir(),
      installing: this.installing ? this.installing.progress : null,
      models: IMAGE_MODELS.map((m) => ({
        id: m.id,
        actionId: m.actionId,
        label: m.label,
        blurb: m.blurb,
        task: m.task,
        bytes: m.file.size,
        installed: this.isInstalled(m.id),
        path: this.modelPath(m.id),
      })),
      sources: Object.entries(IMAGE_SOURCES).map(([id, s]) => ({ id, label: s.label })),
    };
  }

  async install(id, { source = 'huggingface' } = {}) {
    if (this.installing) throw new Error('正在下载另一个图片处理模型，请稍候。');
    const model = getImageModel(id);
    if (!model) throw new Error(`未知的图片处理模型：${id}`);
    const src = IMAGE_SOURCES[source] ?? IMAGE_SOURCES.huggingface;
    const dest = this.modelPath(id);
    const abort = new AbortController();
    this.installing = {
      abort,
      progress: { modelId: id, label: model.label, received: 0, total: model.file.size, phase: 'download' },
    };
    this.emit('progress', this.installing.progress);
    try {
      if (this.isInstalled(id) && await sha256File(dest, { signal: abort.signal }) === model.file.sha256) {
        return { ok: true, modelId: id, skipped: true };
      }
      await download({
        url: src.url(model),
        dest,
        size: model.file.size,
        sha256: model.file.sha256,
        signal: abort.signal,
        fetchImpl: this.fetchImpl,
        onProgress: (p) => {
          this.installing.progress.received = p.received;
          if (p.total) this.installing.progress.total = p.total;
          this.emit('progress', { ...this.installing.progress });
        },
      });
      return { ok: true, modelId: id, path: dest };
    } finally {
      this.installing = null;
      this.emit('progress', null);
      this.emit('change');
    }
  }

  cancelInstall() {
    this.installing?.abort.abort();
  }

  remove(id) {
    const p = this.modelPath(id);
    if (!p) throw new Error(`未知的图片处理模型：${id}`);
    this.sessions.delete(id);
    for (const suffix of ['', '.part']) {
      if (fs.existsSync(p + suffix)) fs.rmSync(p + suffix, { force: true });
    }
    this.emit('change');
    return { ok: true, modelId: id };
  }

  async #getSession(id) {
    if (this.sessions.has(id)) return this.sessions.get(id);
    if (!this.isInstalled(id)) {
      const m = getImageModel(id);
      throw new Error(`尚未下载「${m?.label || id}」，请前往 高级设置 → 图片处理模型 按需下载后再使用。`);
    }
    const session = await this.sessionFactory(this.modelPath(id), id);
    this.sessions.set(id, session);
    return session;
  }

  async process(id, { rgba, width, height, param } = {}) {
    const model = getImageModel(id);
    if (!model) throw new Error(`未知的图片处理模型：${id}`);
    const session = await this.#getSession(id);
    if (model.task === 'matting') return runRmbg({ rgba, width, height, session, inputSize: model.inputSize });
    if (model.task === 'upscale') return runUpscale({ rgba, width, height, session, scale: model.scale, tileSize: model.tileSize, overlap: model.overlap });
    if (model.task === 'inpaint') {
      const rects = parseMaskParam(param, width, height);
      return runInpaint({ rgba, width, height, maskRects: rects, session, inputSize: model.inputSize });
    }
    throw new Error(`不支持的图片任务：${model.task}`);
  }
}
