// Pure zero-dependency RGBA pixel-level image editing engine + Chinese/English natural-language
// edit instruction parser. Works offline in both Node (main process / tests) and sandboxed renderer.

const clampByte = (v) => (v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v));

/**
 * Parse natural-language image modification instructions into an ordered pipeline of pixel ops.
 * Example: "把这张图顺时针旋转90度，调亮一点再锐化，缩放到800宽"
 * -> [{ op: 'rotate', deg: 90 }, { op: 'brightness', delta: 0.18 }, { op: 'sharpen', amount: 0.65 }, { op: 'resize', width: 800 }]
 */
export function parseImageEditOps(instruction) {
  const s = String(instruction ?? '').trim();
  if (!s) return [];
  const ops = [];

  // 1. Rotation
  if (/(?:旋转\s*180|倒转|颠倒|rotate\s*180)/i.test(s)) {
    ops.push({ op: 'rotate', deg: 180 });
  } else if (/(?:逆时针|向左|左转|rotate\s*(?:-90|270|left|ccw))/i.test(s) && /(?:转|旋|rotate|90|270|left|ccw)/i.test(s)) {
    ops.push({ op: 'rotate', deg: 270 });
  } else if (/(?:顺时针|向右|右转|旋转\s*90|转\s*90\s*度|rotate\s*(?:90|right|cw)|横过来|竖过来)/i.test(s)) {
    ops.push({ op: 'rotate', deg: 90 });
  } else if (/旋转\s*270/.test(s)) {
    ops.push({ op: 'rotate', deg: 270 });
  }

  // 2. Flip / Mirror
  if (/(?:水平翻转|左右翻转|镜像|mirror|flip\s*h)/i.test(s)) {
    ops.push({ op: 'flipH' });
  }
  if (/(?:垂直翻转|上下翻转|flip\s*v)/i.test(s)) {
    ops.push({ op: 'flipV' });
  }

  // 3. Auto-trim uniform margins (white / solid border removal)
  if (/(?:去白边|裁掉白边|裁剪白边|去掉白边|去黑边|裁掉黑边|去边距|自动裁边|trim)/i.test(s)) {
    ops.push({ op: 'trim', tolerance: 24 });
  }

  // 4. Aspect-ratio center crop (1:1, 16:9, 9:16, 4:3, 3:4, 3:2)
  const aspectMatch = /(?:裁成?|裁剪成?|剪成|改成)\s*(16\s*[:：/]\s*9|9\s*[:：/]\s*16|4\s*[:：/]\s*3|3\s*[:：/]\s*4|3\s*[:：/]\s*2|1\s*[:：/]\s*1)/i.exec(s);
  if (aspectMatch) {
    const [rw, rh] = aspectMatch[1].split(/[:：/]/).map((n) => Number(n.trim()));
    if (rw > 0 && rh > 0) ops.push({ op: 'cropAspect', w: rw, h: rh });
  } else if (/(?:裁成?|裁剪成?|改成)\s*(?:正方形|方形|头像|square)/i.test(s)) {
    ops.push({ op: 'cropAspect', w: 1, h: 1 });
  }

  // 5. Resize / Scale
  const whMatch = /(?:缩放|调整|改[成到为]?|尺寸|resize|size)[^0-9]{0,8}(\d{2,4})\s*[xX×*]\s*(\d{2,4})/.exec(s);
  if (whMatch) {
    ops.push({ op: 'resize', width: Number(whMatch[1]), height: Number(whMatch[2]) });
  } else {
    const wMatch = /(?:宽[度]?[改成到为缩放到]*|缩放到|宽度)\s*(\d{2,4})\s*(?:px|像素|宽)?/i.exec(s)
      || /(\d{2,4})\s*(?:px|像素)?\s*宽/i.exec(s);
    const hMatch = /(?:高[度]?[改成到为缩放到]*|高度)\s*(\d{2,4})\s*(?:px|像素|高)?/i.exec(s)
      || /(\d{2,4})\s*(?:px|像素)?\s*高/i.exec(s);
    if (wMatch) ops.push({ op: 'resize', width: Number(wMatch[1]) });
    else if (hMatch) ops.push({ op: 'resize', height: Number(hMatch[1]) });
    else if (/(?:缩小一半|缩成一半|一半大小|50%|0\.5倍)/i.test(s)) ops.push({ op: 'scale', factor: 0.5 });
    else if (/(?:放大\s*2\s*倍|放大两倍|2倍大|200%)/i.test(s)) ops.push({ op: 'scale', factor: 2 });
  }

  // 6. Brightness
  const brightPct = /(?:调亮|变亮|提亮|加亮|亮度\s*\+|brighten)\s*(\d{1,2})\s*%?/i.exec(s);
  const darkPct = /(?:调暗|变暗|压暗|降低亮度|亮度\s*-|darken)\s*(\d{1,2})\s*%?/i.exec(s);
  if (brightPct) {
    ops.push({ op: 'brightness', delta: Math.min(0.65, Number(brightPct[1]) / 100) });
  } else if (/(?:调亮|变亮|提亮|加亮|亮一点|更亮|brighten)/i.test(s)) {
    ops.push({ op: 'brightness', delta: 0.18 });
  } else if (darkPct) {
    ops.push({ op: 'brightness', delta: -Math.min(0.65, Number(darkPct[1]) / 100) });
  } else if (/(?:调暗|变暗|压暗|暗一点|更暗|darken)/i.test(s)) {
    ops.push({ op: 'brightness', delta: -0.18 });
  }

  // 7. Contrast
  if (/(?:提高对比度|增强对比度|加对比度|对比度高|高对比|通透|增强质感|contrast\s*\+)/i.test(s)) {
    ops.push({ op: 'contrast', factor: 1.24 });
  } else if (/(?:降低对比度|柔和对比|减对比度|低对比|contrast\s*-)/i.test(s)) {
    ops.push({ op: 'contrast', factor: 0.8 });
  }

  // 8. Saturation / Color tone / Filters
  if (/(?:黑白|灰度|去色|变成灰色|grayscale|black\s*and\s*white|b&w)/i.test(s)) {
    ops.push({ op: 'grayscale' });
  } else {
    if (/(?:提高饱和度|增加饱和度|鲜艳|更鲜艳|色彩浓郁|saturat)/i.test(s)) {
      ops.push({ op: 'saturation', factor: 1.32 });
    } else if (/(?:降低饱和度|低饱和|淡雅|莫兰迪色|柔和色彩|desaturat)/i.test(s)) {
      ops.push({ op: 'saturation', factor: 0.68 });
    }
    if (/(?:复古|怀旧|老照片|胶片|sepia|vintage)/i.test(s)) {
      ops.push({ op: 'sepia', amount: 0.55 });
    } else if (/(?:暖色|暖调|变暖|warm)/i.test(s)) {
      ops.push({ op: 'warmth', delta: 18 });
    } else if (/(?:冷色|冷调|变冷|清冷|cool)/i.test(s)) {
      ops.push({ op: 'warmth', delta: -18 });
    }
  }

  // 9. Invert
  if (/(?:反色|底片|负片|颜色反转|invert)/i.test(s)) {
    ops.push({ op: 'invert' });
  }

  // 10. Sharpen / Blur
  if (/(?:锐化|更锐利|清晰一点|增强细节|sharpen)/i.test(s)) {
    ops.push({ op: 'sharpen', amount: 0.65 });
  }
  if (/(?:模糊|高斯模糊|柔化|虚化|打码|blur)/i.test(s)) {
    ops.push({ op: 'blur', radius: /(?:重度|强|打码)/.test(s) ? 5 : 2 });
  }

  // 11. Clean white border frame
  if (/(?:加白边|加相框|加边框|白框|border|frame)/i.test(s)) {
    ops.push({ op: 'border', size: 24, color: [255, 255, 255, 255] });
  }

  return ops;
}

export function describeImageEditOps(ops) {
  if (!Array.isArray(ops) || !ops.length) return '画面优化';
  return ops.map((op) => {
    switch (op.op) {
      case 'rotate': return op.deg === 270 ? '逆时针旋转 90°' : op.deg === 180 ? '旋转 180°' : '顺时针旋转 90°';
      case 'flipH': return '水平镜像翻转';
      case 'flipV': return '垂直翻转';
      case 'trim': return '自动裁除纯色白边';
      case 'cropAspect': return `居中裁剪 ${op.w}:${op.h}`;
      case 'resize': return op.width && op.height ? `缩放至 ${op.width}×${op.height}` : op.width ? `等比缩放至宽 ${op.width}px` : `等比缩放至高 ${op.height}px`;
      case 'scale': return `等比缩放 ${Math.round(op.factor * 100)}%`;
      case 'brightness': return op.delta >= 0 ? `提亮 +${Math.round(op.delta * 100)}%` : `调暗 ${Math.round(op.delta * 100)}%`;
      case 'contrast': return op.factor >= 1 ? '增强对比度' : '降低对比度';
      case 'saturation': return op.factor >= 1 ? '提升饱和度' : '柔和降饱和';
      case 'grayscale': return '黑白灰度滤镜';
      case 'sepia': return '复古胶片色调';
      case 'warmth': return op.delta >= 0 ? '暖色调校色' : '冷色调校色';
      case 'invert': return '反色底片';
      case 'sharpen': return '细节锐化';
      case 'blur': return `柔和模糊 (r=${op.radius})`;
      case 'border': return '添加纯白画框边框';
      default: return op.op;
    }
  }).join('、');
}

function rotateRgba({ rgba, width, height }, deg) {
  const d = ((deg % 360) + 360) % 360;
  if (d === 0) return { rgba: new Uint8Array(rgba), width, height };
  if (d === 180) {
    const out = new Uint8Array(rgba.length);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const si = (y * width + x) * 4;
        const di = ((height - 1 - y) * width + (width - 1 - x)) * 4;
        out[di] = rgba[si]; out[di + 1] = rgba[si + 1]; out[di + 2] = rgba[si + 2]; out[di + 3] = rgba[si + 3];
      }
    }
    return { rgba: out, width, height };
  }
  const nw = height, nh = width;
  const out = new Uint8Array(rgba.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const si = (y * width + x) * 4;
      const nx = d === 90 ? (height - 1 - y) : y;
      const ny = d === 90 ? x : (width - 1 - x);
      const di = (ny * nw + nx) * 4;
      out[di] = rgba[si]; out[di + 1] = rgba[si + 1]; out[di + 2] = rgba[si + 2]; out[di + 3] = rgba[si + 3];
    }
  }
  return { rgba: out, width: nw, height: nh };
}

function flipRgba({ rgba, width, height }, horizontal) {
  const out = new Uint8Array(rgba.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const si = (y * width + x) * 4;
      const nx = horizontal ? (width - 1 - x) : x;
      const ny = horizontal ? y : (height - 1 - y);
      const di = (ny * width + nx) * 4;
      out[di] = rgba[si]; out[di + 1] = rgba[si + 1]; out[di + 2] = rgba[si + 2]; out[di + 3] = rgba[si + 3];
    }
  }
  return { rgba: out, width, height };
}

function cropRgba({ rgba, width, height }, x0, y0, cw, ch) {
  const sx = Math.max(0, Math.min(width - 1, Math.round(x0)));
  const sy = Math.max(0, Math.min(height - 1, Math.round(y0)));
  const nw = Math.max(1, Math.min(width - sx, Math.round(cw)));
  const nh = Math.max(1, Math.min(height - sy, Math.round(ch)));
  const out = new Uint8Array(nw * nh * 4);
  for (let y = 0; y < nh; y++) {
    const srcOff = ((sy + y) * width + sx) * 4;
    out.set(rgba.subarray(srcOff, srcOff + nw * 4), y * nw * 4);
  }
  return { rgba: out, width: nw, height: nh };
}

function trimRgba(img, tolerance = 24) {
  const { rgba, width, height } = img;
  if (width < 4 || height < 4) return img;
  const br = rgba[0], bg = rgba[1], bb = rgba[2], ba = rgba[3];
  const isBg = (x, y) => {
    const i = (y * width + x) * 4;
    if (ba < 10 && rgba[i + 3] < 10) return true;
    return Math.abs(rgba[i] - br) <= tolerance
      && Math.abs(rgba[i + 1] - bg) <= tolerance
      && Math.abs(rgba[i + 2] - bb) <= tolerance
      && Math.abs(rgba[i + 3] - ba) <= tolerance;
  };
  let top = 0, bottom = height - 1, left = 0, right = width - 1;
  while (top < bottom) {
    let allBg = true;
    for (let x = 0; x < width; x++) { if (!isBg(x, top)) { allBg = false; break; } }
    if (!allBg) break;
    top++;
  }
  while (bottom > top) {
    let allBg = true;
    for (let x = 0; x < width; x++) { if (!isBg(x, bottom)) { allBg = false; break; } }
    if (!allBg) break;
    bottom--;
  }
  while (left < right) {
    let allBg = true;
    for (let y = top; y <= bottom; y++) { if (!isBg(left, y)) { allBg = false; break; } }
    if (!allBg) break;
    left++;
  }
  while (right > left) {
    let allBg = true;
    for (let y = top; y <= bottom; y++) { if (!isBg(right, y)) { allBg = false; break; } }
    if (!allBg) break;
    right--;
  }
  if (left === 0 && top === 0 && right === width - 1 && bottom === height - 1) return img;
  return cropRgba(img, left, top, right - left + 1, bottom - top + 1);
}

function resizeRgba({ rgba, width, height }, targetW, targetH) {
  const nw = Math.max(1, Math.min(8192, Math.round(targetW)));
  const nh = Math.max(1, Math.min(8192, Math.round(targetH)));
  if (nw === width && nh === height) return { rgba: new Uint8Array(rgba), width, height };
  const out = new Uint8Array(nw * nh * 4);
  const scaleX = width / nw;
  const scaleY = height / nh;
  for (let y = 0; y < nh; y++) {
    const sy = Math.min(height - 1, Math.max(0, (y + 0.5) * scaleY - 0.5));
    const y0 = Math.floor(sy), y1 = Math.min(height - 1, y0 + 1);
    const fy = sy - y0;
    for (let x = 0; x < nw; x++) {
      const sx = Math.min(width - 1, Math.max(0, (x + 0.5) * scaleX - 0.5));
      const x0 = Math.floor(sx), x1 = Math.min(width - 1, x0 + 1);
      const fx = sx - x0;
      const i00 = (y0 * width + x0) * 4;
      const i10 = (y0 * width + x1) * 4;
      const i01 = (y1 * width + x0) * 4;
      const i11 = (y1 * width + x1) * 4;
      const di = (y * nw + x) * 4;
      for (let c = 0; c < 4; c++) {
        const top = rgba[i00 + c] * (1 - fx) + rgba[i10 + c] * fx;
        const bot = rgba[i01 + c] * (1 - fx) + rgba[i11 + c] * fx;
        out[di + c] = clampByte(top * (1 - fy) + bot * fy);
      }
    }
  }
  return { rgba: out, width: nw, height: nh };
}

function blurRgba({ rgba, width, height }, radius = 2) {
  const r = Math.max(1, Math.min(12, Math.round(radius)));
  const tmp = new Uint8Array(rgba.length);
  const out = new Uint8Array(rgba.length);
  // Horizontal pass
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let s0 = 0, s1 = 0, s2 = 0, s3 = 0, cnt = 0;
      const xStart = Math.max(0, x - r), xEnd = Math.min(width - 1, x + r);
      for (let xx = xStart; xx <= xEnd; xx++) {
        const i = (y * width + xx) * 4;
        s0 += rgba[i]; s1 += rgba[i + 1]; s2 += rgba[i + 2]; s3 += rgba[i + 3]; cnt++;
      }
      const di = (y * width + x) * 4;
      tmp[di] = s0 / cnt; tmp[di + 1] = s1 / cnt; tmp[di + 2] = s2 / cnt; tmp[di + 3] = s3 / cnt;
    }
  }
  // Vertical pass
  for (let y = 0; y < height; y++) {
    const yStart = Math.max(0, y - r), yEnd = Math.min(height - 1, y + r);
    for (let x = 0; x < width; x++) {
      let s0 = 0, s1 = 0, s2 = 0, s3 = 0, cnt = 0;
      for (let yy = yStart; yy <= yEnd; yy++) {
        const i = (yy * width + x) * 4;
        s0 += tmp[i]; s1 += tmp[i + 1]; s2 += tmp[i + 2]; s3 += tmp[i + 3]; cnt++;
      }
      const di = (y * width + x) * 4;
      out[di] = clampByte(s0 / cnt); out[di + 1] = clampByte(s1 / cnt); out[di + 2] = clampByte(s2 / cnt); out[di + 3] = clampByte(s3 / cnt);
    }
  }
  return { rgba: out, width, height };
}

function sharpenRgba({ rgba, width, height }, amount = 0.65) {
  const blurred = blurRgba({ rgba, width, height }, 1).rgba;
  const out = new Uint8Array(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    out[i] = clampByte(rgba[i] + (rgba[i] - blurred[i]) * amount);
    out[i + 1] = clampByte(rgba[i + 1] + (rgba[i + 1] - blurred[i + 1]) * amount);
    out[i + 2] = clampByte(rgba[i + 2] + (rgba[i + 2] - blurred[i + 2]) * amount);
    out[i + 3] = rgba[i + 3];
  }
  return { rgba: out, width, height };
}

function addBorderRgba({ rgba, width, height }, size = 24, color = [255, 255, 255, 255]) {
  const pad = Math.max(2, Math.min(200, Math.round(size)));
  const nw = width + pad * 2;
  const nh = height + pad * 2;
  const out = new Uint8Array(nw * nh * 4);
  for (let i = 0; i < out.length; i += 4) {
    out[i] = color[0]; out[i + 1] = color[1]; out[i + 2] = color[2]; out[i + 3] = color[3];
  }
  for (let y = 0; y < height; y++) {
    const srcOff = y * width * 4;
    const dstOff = ((y + pad) * nw + pad) * 4;
    out.set(rgba.subarray(srcOff, srcOff + width * 4), dstOff);
  }
  return { rgba: out, width: nw, height: nh };
}

/** Apply an ordered list of image edit ops to an RGBA buffer, returning a new RGBA image. */
export function applyImageEditOps(input, ops = []) {
  let cur = {
    rgba: new Uint8Array(input.rgba),
    width: input.width,
    height: input.height,
  };

  for (const op of ops) {
    if (!op || !op.op) continue;
    switch (op.op) {
      case 'rotate':
        cur = rotateRgba(cur, op.deg ?? 90);
        break;
      case 'flipH':
        cur = flipRgba(cur, true);
        break;
      case 'flipV':
        cur = flipRgba(cur, false);
        break;
      case 'trim':
        cur = trimRgba(cur, op.tolerance ?? 24);
        break;
      case 'cropAspect': {
        const targetRatio = op.w / op.h;
        const curRatio = cur.width / cur.height;
        if (Math.abs(curRatio - targetRatio) > 0.005) {
          if (curRatio > targetRatio) {
            const nw = Math.max(1, Math.round(cur.height * targetRatio));
            cur = cropRgba(cur, Math.floor((cur.width - nw) / 2), 0, nw, cur.height);
          } else {
            const nh = Math.max(1, Math.round(cur.width / targetRatio));
            cur = cropRgba(cur, 0, Math.floor((cur.height - nh) / 2), cur.width, nh);
          }
        }
        break;
      }
      case 'resize': {
        const tw = op.width || Math.round((cur.width * op.height) / cur.height);
        const th = op.height || Math.round((cur.height * op.width) / cur.width);
        cur = resizeRgba(cur, tw, th);
        break;
      }
      case 'scale': {
        const f = Math.max(0.1, Math.min(4, Number(op.factor) || 1));
        cur = resizeRgba(cur, cur.width * f, cur.height * f);
        break;
      }
      case 'brightness': {
        const add = (Number(op.delta) || 0) * 255;
        const d = cur.rgba;
        for (let i = 0; i < d.length; i += 4) {
          d[i] = clampByte(d[i] + add);
          d[i + 1] = clampByte(d[i + 1] + add);
          d[i + 2] = clampByte(d[i + 2] + add);
        }
        break;
      }
      case 'contrast': {
        const f = Number(op.factor) || 1;
        const d = cur.rgba;
        for (let i = 0; i < d.length; i += 4) {
          d[i] = clampByte((d[i] - 128) * f + 128);
          d[i + 1] = clampByte((d[i + 1] - 128) * f + 128);
          d[i + 2] = clampByte((d[i + 2] - 128) * f + 128);
        }
        break;
      }
      case 'saturation': {
        const f = Number(op.factor) || 1;
        const d = cur.rgba;
        for (let i = 0; i < d.length; i += 4) {
          const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
          d[i] = clampByte(lum + (d[i] - lum) * f);
          d[i + 1] = clampByte(lum + (d[i + 1] - lum) * f);
          d[i + 2] = clampByte(lum + (d[i + 2] - lum) * f);
        }
        break;
      }
      case 'grayscale': {
        const d = cur.rgba;
        for (let i = 0; i < d.length; i += 4) {
          const lum = clampByte(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
          d[i] = lum; d[i + 1] = lum; d[i + 2] = lum;
        }
        break;
      }
      case 'sepia': {
        const a = Math.max(0, Math.min(1, Number(op.amount) || 0.55));
        const d = cur.rgba;
        for (let i = 0; i < d.length; i += 4) {
          const r = d[i], g = d[i + 1], b = d[i + 2];
          const sr = 0.393 * r + 0.769 * g + 0.189 * b;
          const sg = 0.349 * r + 0.686 * g + 0.168 * b;
          const sb = 0.272 * r + 0.534 * g + 0.131 * b;
          d[i] = clampByte(r * (1 - a) + sr * a);
          d[i + 1] = clampByte(g * (1 - a) + sg * a);
          d[i + 2] = clampByte(b * (1 - a) + sb * a);
        }
        break;
      }
      case 'warmth': {
        const delta = Number(op.delta) || 0;
        const d = cur.rgba;
        for (let i = 0; i < d.length; i += 4) {
          d[i] = clampByte(d[i] + delta);
          d[i + 1] = clampByte(d[i + 1] + delta * 0.25);
          d[i + 2] = clampByte(d[i + 2] - delta);
        }
        break;
      }
      case 'invert': {
        const d = cur.rgba;
        for (let i = 0; i < d.length; i += 4) {
          d[i] = 255 - d[i];
          d[i + 1] = 255 - d[i + 1];
          d[i + 2] = 255 - d[i + 2];
        }
        break;
      }
      case 'sharpen':
        cur = sharpenRgba(cur, op.amount ?? 0.65);
        break;
      case 'blur':
        cur = blurRgba(cur, op.radius ?? 2);
        break;
      case 'border':
        cur = addBorderRgba(cur, op.size ?? 24, op.color ?? [255, 255, 255, 255]);
        break;
      default:
        break;
    }
  }
  return cur;
}
