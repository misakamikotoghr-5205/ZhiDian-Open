// Strictly Electron-free pure-Node image codec with pre-inflate 40 MP / zip-bomb protection,
// fast exact-alpha pure-Node PNG encode/decode, and lazy @napi-rs/canvas fallback for
// JPEG / WebP / GIF / BMP / indexed / interlaced / 16-bit PNGs.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { applyImageEditOps } from '../../core/image-ops.js';

export const MAX_PREVIEW_EDGE = 1600;
export const MAX_EXPORT_PIXELS = 40_000_000; // 40 MP OOM/DoS guard
const MAX_DIMENSION = 32_768;

let canvasModulePromise = null;
async function loadCanvasModule() {
  if (!canvasModulePromise) {
    canvasModulePromise = import('@napi-rs/canvas').catch(() => null);
  }
  return canvasModulePromise;
}

function makeTooLargeError(width, height, maxPixels) {
  const err = new Error(`图像分辨率 ${width}×${height} 超出安全上限（最大 ${Math.round(maxPixels / 1_000_000)}MP）`);
  err.code = 'IMAGE_TOO_LARGE';
  return err;
}

/** Sniff binary magic header to identify image container format. */
export function sniffImageFormat(buf) {
  if (!buf || buf.length < 4) return '';
  if (buf.length >= 8
    && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
    && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) {
    return 'png';
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.length >= 12
    && buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46
    && buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50) {
    return 'webp';
  }
  if (buf.length >= 6
    && buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38
    && (buf[4] === 0x37 || buf[4] === 0x39) && buf[5] === 0x61) {
    return 'gif';
  }
  if (buf[0] === 0x42 && buf[1] === 0x4d) return 'bmp';
  return '';
}

// ---------------------------------------------------------------- Pure-Node lossless PNG codec

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/** Encode straight RGBA Uint8Array into a lossless 8-bit RGBA PNG Buffer (fastest, zero alpha drift). */
export function encodeRgbaPng({ rgba, width, height }) {
  if (!rgba || !(width > 0) || !(height > 0) || rgba.length < width * height * 4) {
    throw new Error('无效的 RGBA 图像数据，无法编码为 PNG');
  }
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  const view = rgba instanceof Uint8Array ? rgba : new Uint8Array(rgba);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter None
    raw.set(view.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const idat = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

/**
 * Decode standard non-interlaced 8-bit Gray/RGB/GA/RGBA PNG Buffer to { rgba, width, height }.
 * Enforces pre-inflate IHDR dimension & 40 MP guard + zlib maxOutputLength zip-bomb guard.
 */
export function decodePngRgba(buf, { maxPixels = MAX_EXPORT_PIXELS } = {}) {
  const dataBuf = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  if (dataBuf.length < 24 || dataBuf.readUInt32BE(0) !== 0x89504e47 || dataBuf.readUInt32BE(4) !== 0x0d0a1a0a) {
    throw new Error('不是有效的 PNG 图像');
  }
  let width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0;
  let seenIhdr = false;
  const idats = [];
  let off = 8;
  while (off + 12 <= dataBuf.length) {
    const len = dataBuf.readUInt32BE(off);
    const type = dataBuf.toString('ascii', off + 4, off + 8);
    if (off + 12 + len > dataBuf.length) break;
    const data = dataBuf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR' && len >= 13) {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
      seenIhdr = true;
      // Pre-inflate 40 MP & dimension guard (blocks OOM / zip-bombs before allocation)
      if (width <= 0 || height <= 0 || width > MAX_DIMENSION || height > MAX_DIMENSION || width * height > maxPixels) {
        throw makeTooLargeError(width, height, maxPixels);
      }
    } else if (type === 'IDAT') {
      idats.push(data);
    } else if (type === 'IEND') {
      break;
    }
    off += 12 + len;
  }

  if (!seenIhdr || !width || !height) {
    throw new Error('不是有效的 PNG 图像');
  }
  if (bitDepth !== 8 || interlace !== 0 || ![0, 2, 4, 6].includes(colorType)) {
    const err = new Error('此 PNG 色彩格式需要扩展解码器');
    err.code = 'PNG_NEEDS_CANVAS';
    throw err;
  }
  if (!idats.length) {
    throw new Error('PNG 缺少图像数据块');
  }

  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : 1;
  const stride = width * bpp;
  const expectedBytes = height * (stride + 1);
  let inflated;
  try {
    inflated = zlib.inflateSync(Buffer.concat(idats), { maxOutputLength: expectedBytes + 64 });
  } catch (err) {
    if (err?.code === 'ERR_BUFFER_TOO_LARGE') {
      const bombErr = new Error('PNG 压缩数据超过预期大小上限（拒绝解压）');
      bombErr.code = 'IMAGE_TOO_LARGE';
      throw bombErr;
    }
    throw new Error('PNG 图像数据损坏，无法解压');
  }
  if (inflated.length < expectedBytes) {
    throw new Error('PNG 图像数据不完整');
  }

  const recon = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = inflated[y * (stride + 1)];
    const rowOff = y * (stride + 1) + 1;
    const dstOff = y * stride;
    for (let x = 0; x < stride; x++) {
      const rawByte = inflated[rowOff + x];
      const a = x >= bpp ? recon[dstOff + x - bpp] : 0;
      const b = y > 0 ? recon[dstOff - stride + x] : 0;
      const c = (x >= bpp && y > 0) ? recon[dstOff - stride + x - bpp] : 0;
      let val = rawByte;
      if (filter === 1) val = (rawByte + a) & 0xff;
      else if (filter === 2) val = (rawByte + b) & 0xff;
      else if (filter === 3) val = (rawByte + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) val = (rawByte + paeth(a, b, c)) & 0xff;
      recon[dstOff + x] = val;
    }
  }

  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0, p = 0; i < width * height; i++, p += bpp) {
    const d = i * 4;
    if (colorType === 6) {
      rgba[d] = recon[p]; rgba[d + 1] = recon[p + 1]; rgba[d + 2] = recon[p + 2]; rgba[d + 3] = recon[p + 3];
    } else if (colorType === 2) {
      rgba[d] = recon[p]; rgba[d + 1] = recon[p + 1]; rgba[d + 2] = recon[p + 2]; rgba[d + 3] = 255;
    } else if (colorType === 4) {
      rgba[d] = recon[p]; rgba[d + 1] = recon[p]; rgba[d + 2] = recon[p]; rgba[d + 3] = recon[p + 1];
    } else {
      rgba[d] = recon[p]; rgba[d + 1] = recon[p]; rgba[d + 2] = recon[p]; rgba[d + 3] = 255;
    }
  }
  return { rgba, width, height };
}

// ---------------------------------------------------------------- Preview clamp & Data URL helpers

/** Downscale an RGBA image proportionally if its longest edge exceeds `maxEdge`. */
export function clampRgbaMaxEdge(img, maxEdge = MAX_PREVIEW_EDGE) {
  if (!img || !img.rgba || !(img.width > 0) || !(img.height > 0)) {
    throw new Error('无效的 RGBA 图像');
  }
  const cap = Number(maxEdge) > 0 ? Math.floor(Number(maxEdge)) : 0;
  const longest = Math.max(img.width, img.height);
  if (!cap || longest <= cap) {
    return {
      rgba: new Uint8Array(img.rgba.subarray(0, img.width * img.height * 4)),
      width: img.width,
      height: img.height,
    };
  }
  const ratio = cap / longest;
  const tw = Math.max(1, Math.round(img.width * ratio));
  const th = Math.max(1, Math.round(img.height * ratio));
  return applyImageEditOps(img, [{ op: 'resize', width: tw, height: th }]);
}

export function pngBufferToDataUrl(buf) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  return `data:image/png;base64,${b.toString('base64')}`;
}

// ---------------------------------------------------------------- Multi-format decode & encode

/**
 * Decode an image file path or Buffer into straight RGBA `{ rgba: Uint8Array, width, height }`.
 * Priority:
 *   1. `env.tools.decodeRgba(filePath)` (honors unit-test & host overrides)
 *   2. Pure-Node `decodePngRgba` for standard 8-bit non-interlaced PNGs (exact alpha, pre-inflate guard)
 *   3. Lazy `@napi-rs/canvas` for JPEG / WebP / GIF / BMP / indexed / interlaced / 16-bit PNG
 *   4. `env.tools.decodeImage(filePath, maxEdge)` fallback for packaged hosts without `@napi-rs/canvas`
 */
export async function decodeImageRgba(filePathOrBuffer, env = null, { maxPixels = MAX_EXPORT_PIXELS, maxEdge = 0 } = {}) {
  const isPath = typeof filePathOrBuffer === 'string';

  // 1. Caller / test injected decodeRgba hook FIRST
  if (isPath && typeof env?.tools?.decodeRgba === 'function') {
    const dec = await env.tools.decodeRgba(filePathOrBuffer);
    if (!dec || !dec.rgba || !(dec.width > 0) || !(dec.height > 0)) {
      throw new Error(`无法解码图片：${path.basename(filePathOrBuffer)}`);
    }
    if (dec.width * dec.height > maxPixels) {
      throw makeTooLargeError(dec.width, dec.height, maxPixels);
    }
    const normalized = {
      rgba: dec.rgba instanceof Uint8Array && !Buffer.isBuffer(dec.rgba)
        ? dec.rgba
        : new Uint8Array(dec.rgba),
      width: dec.width,
      height: dec.height,
    };
    return maxEdge > 0 ? clampRgbaMaxEdge(normalized, maxEdge) : normalized;
  }

  let buf;
  if (isPath) {
    buf = fs.readFileSync(filePathOrBuffer);
  } else if (Buffer.isBuffer(filePathOrBuffer)) {
    buf = filePathOrBuffer;
  } else if (filePathOrBuffer instanceof Uint8Array) {
    buf = Buffer.from(filePathOrBuffer.buffer, filePathOrBuffer.byteOffset, filePathOrBuffer.byteLength);
  } else {
    throw new Error('需要提供图片文件路径或二进制缓冲区');
  }

  if (!buf.length) {
    throw new Error(isPath ? `图片文件为空：${path.basename(filePathOrBuffer)}` : '图片数据为空');
  }

  const fmt = sniffImageFormat(buf);

  // 2. Fast exact-alpha pure-Node PNG decoder
  if (fmt === 'png') {
    try {
      const dec = decodePngRgba(buf, { maxPixels });
      return maxEdge > 0 ? clampRgbaMaxEdge(dec, maxEdge) : dec;
    } catch (err) {
      if (err?.code !== 'PNG_NEEDS_CANVAS') throw err;
      // Indexed / 16-bit / interlaced PNG continues to @napi-rs/canvas
    }
  }

  // 3. Pure-Node @napi-rs/canvas fallback (JPEG / WebP / GIF / BMP / indexed PNG)
  const canvasMod = await loadCanvasModule();
  if (canvasMod && typeof canvasMod.loadImage === 'function' && typeof canvasMod.createCanvas === 'function') {
    let img = null;
    try {
      img = await canvasMod.loadImage(buf);
    } catch {
      img = null;
    }
    if (img) {
      const srcW = Number(img.width) || 0;
      const srcH = Number(img.height) || 0;
      if (srcW <= 0 || srcH <= 0) {
        throw new Error(isPath ? `无法读取图片尺寸：${path.basename(filePathOrBuffer)}` : '无法读取图片尺寸');
      }
      if (srcW > MAX_DIMENSION || srcH > MAX_DIMENSION || srcW * srcH > maxPixels) {
        throw makeTooLargeError(srcW, srcH, maxPixels);
      }
      let tw = srcW;
      let th = srcH;
      if (maxEdge > 0 && Math.max(srcW, srcH) > maxEdge) {
        const ratio = maxEdge / Math.max(srcW, srcH);
        tw = Math.max(1, Math.round(srcW * ratio));
        th = Math.max(1, Math.round(srcH * ratio));
      }
      const canvas = canvasMod.createCanvas(tw, th);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, tw, th);
      const imgData = ctx.getImageData(0, 0, tw, th);
      return {
        rgba: new Uint8Array(imgData.data.buffer, imgData.data.byteOffset, imgData.data.byteLength).slice(),
        width: tw,
        height: th,
      };
    }
  }

  // 4. Optional host decodeImage hook (e.g., packaged Chromium worker returning PNG Buffer)
  if (isPath && typeof env?.tools?.decodeImage === 'function') {
    const dec = await env.tools.decodeImage(filePathOrBuffer, maxEdge || 4096);
    if (dec?.buffer) {
      const decoded = decodePngRgba(dec.buffer, { maxPixels });
      return maxEdge > 0 ? clampRgbaMaxEdge(decoded, maxEdge) : decoded;
    }
  }

  throw new Error(isPath
    ? `无法离线解码图片格式（${fmt || path.extname(filePathOrBuffer) || '未知'}）：${path.basename(filePathOrBuffer)}`
    : `无法离线解码图片格式：${fmt || '未知'}`);
}

/**
 * Encode straight RGBA `{ rgba, width, height }` into PNG Buffer.
 * Priority: `env.tools.encodePng` -> pure-Node `encodeRgbaPng` (fastest, exact straight alpha).
 */
export async function encodeImagePng({ rgba, width, height }, env = null, { maxPixels = MAX_EXPORT_PIXELS } = {}) {
  if (!rgba || !(width > 0) || !(height > 0) || rgba.length < width * height * 4) {
    throw new Error('无效的 RGBA 图像数据');
  }
  if (width > MAX_DIMENSION || height > MAX_DIMENSION || width * height > maxPixels) {
    throw makeTooLargeError(width, height, maxPixels);
  }
  if (typeof env?.tools?.encodePng === 'function') {
    return env.tools.encodePng({ rgba, width, height });
  }
  return encodeRgbaPng({ rgba, width, height });
}

/**
 * Encode RGBA into 'png' | 'jpeg' | 'webp' Buffer in pure Node (`@napi-rs/canvas` for JPEG/WebP).
 */
export async function encodeImageFormat({ rgba, width, height }, format = 'png', { quality = 0.92, maxPixels = MAX_EXPORT_PIXELS } = {}) {
  if (!rgba || !(width > 0) || !(height > 0) || rgba.length < width * height * 4) {
    throw new Error('无效的 RGBA 图像数据');
  }
  if (width > MAX_DIMENSION || height > MAX_DIMENSION || width * height > maxPixels) {
    throw makeTooLargeError(width, height, maxPixels);
  }
  const fmt = String(format ?? 'png').toLowerCase().replace(/^\./, '');
  if (fmt === 'png') {
    return encodeRgbaPng({ rgba, width, height });
  }
  if (fmt !== 'jpeg' && fmt !== 'jpg' && fmt !== 'webp') {
    throw new Error(`不支持的目标图像格式：${format}`);
  }

  const canvasMod = await loadCanvasModule();
  if (!canvasMod || typeof canvasMod.createCanvas !== 'function') {
    throw new Error(`缺少离线 ${fmt.toUpperCase()} 编码器 (@napi-rs/canvas)`);
  }
  const canvas = canvasMod.createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const clamped = new Uint8ClampedArray(rgba.subarray(0, width * height * 4));
  const imgData = typeof canvasMod.ImageData === 'function'
    ? new canvasMod.ImageData(clamped, width, height)
    : (() => {
        const d = ctx.createImageData(width, height);
        d.data.set(clamped);
        return d;
      })();
  ctx.putImageData(imgData, 0, 0);
  const q = Math.max(0.1, Math.min(1, Number(quality) || 0.92));
  const mime = fmt === 'webp' ? 'image/webp' : 'image/jpeg';
  // @napi-rs/canvas accepts quality as 0..100 integer for jpeg/webp
  return canvas.toBuffer(mime, Math.round(q * 100));
}
