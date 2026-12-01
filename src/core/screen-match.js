// Background full-screen template matching & Z-order window layer attribution.
// Pure, zero-dependency, deterministic algorithms operating on 4-bpp RGBA/BGRA bitmaps
// (matching Electron nativeImage.toBitmap() / dipBitmap()) and OS window rectangles.

function validRect(r) {
  return Boolean(r && Number.isFinite(r.x) && Number.isFinite(r.y) && Number.isFinite(r.w) && Number.isFinite(r.h) && r.w > 0 && r.h > 0);
}

/** Convert 4-bpp RGBA/BGRA bitmap to 1-byte luma array (order-agnostic approximation via B+2G+R >> 2). */
function toLuma(bitmap) {
  const { data, width, height } = bitmap;
  const n = width * height;
  const out = new Uint8Array(n);
  for (let i = 0, o = 0; i < n; i++, o += 4) {
    out[i] = (data[o] + (data[o + 1] << 1) + data[o + 2]) >> 2;
  }
  return out;
}

/** Box-filter downsample a luma image by integer factor `f` (2 or 4). */
function downsampleLuma(luma, width, height, factor) {
  const dw = Math.max(1, Math.floor(width / factor));
  const dh = Math.max(1, Math.floor(height / factor));
  const out = new Uint8Array(dw * dh);
  const area = factor * factor;
  for (let y = 0; y < dh; y++) {
    const sy0 = y * factor;
    for (let x = 0; x < dw; x++) {
      const sx0 = x * factor;
      let sum = 0;
      for (let dy = 0; dy < factor; dy++) {
        const row = (sy0 + dy) * width + sx0;
        for (let dx = 0; dx < factor; dx++) sum += luma[row + dx];
      }
      out[y * dw + x] = (sum / area) | 0;
    }
  }
  return { data: out, width: dw, height: dh };
}

/** Bilinear resize a luma buffer for multi-scale DPI matching. */
function resizeLuma(luma, sw, sh, dw, dh) {
  const out = new Uint8Array(dw * dh);
  for (let y = 0; y < dh; y++) {
    const gy = (y + 0.5) * (sh / dh) - 0.5;
    const y0 = Math.max(0, Math.min(sh - 1, Math.floor(gy)));
    const y1 = Math.min(sh - 1, y0 + 1);
    const fy = Math.max(0, Math.min(1, gy - y0));
    for (let x = 0; x < dw; x++) {
      const gx = (x + 0.5) * (sw / dw) - 0.5;
      const x0 = Math.max(0, Math.min(sw - 1, Math.floor(gx)));
      const x1 = Math.min(sw - 1, x0 + 1);
      const fx = Math.max(0, Math.min(1, gx - x0));
      const v00 = luma[y0 * sw + x0];
      const v10 = luma[y0 * sw + x1];
      const v01 = luma[y1 * sw + x0];
      const v11 = luma[y1 * sw + x1];
      const top = v00 + (v10 - v00) * fx;
      const bot = v01 + (v11 - v01) * fx;
      out[y * dw + x] = Math.round(top + (bot - top) * fy);
    }
  }
  return out;
}

/** Pick deterministic probe coordinates (combining uniform grid + high-gradient edges). */
function selectProbes(luma, w, h, maxProbes = 96) {
  const gridCols = Math.max(2, Math.min(8, w));
  const gridRows = Math.max(2, Math.min(8, h));
  const chosen = new Map();
  for (let r = 0; r < gridRows; r++) {
    const y = Math.min(h - 1, Math.floor(((r + 0.5) * h) / gridRows));
    for (let c = 0; c < gridCols; c++) {
      const x = Math.min(w - 1, Math.floor(((c + 0.5) * w) / gridCols));
      const idx = y * w + x;
      chosen.set(idx, { x, y, v: luma[idx], grad: 0 });
    }
  }
  if (w >= 3 && h >= 3) {
    const edges = [];
    const stepX = Math.max(1, Math.floor(w / 16));
    const stepY = Math.max(1, Math.floor(h / 16));
    for (let y = 1; y < h - 1; y += stepY) {
      for (let x = 1; x < w - 1; x += stepX) {
        const idx = y * w + x;
        const gx = Math.abs(luma[idx + 1] - luma[idx - 1]);
        const gy = Math.abs(luma[idx + w] - luma[idx - w]);
        const g = gx + gy;
        if (g > 12) edges.push({ idx, x, y, v: luma[idx], grad: g });
      }
    }
    edges.sort((a, b) => b.grad - a.grad);
    for (const e of edges) {
      if (chosen.size >= maxProbes) break;
      if (!chosen.has(e.idx)) chosen.set(e.idx, { x: e.x, y: e.y, v: e.v, grad: e.grad });
    }
  }
  return [...chosen.values()];
}

/** Score exact template placement at (ox, oy) using both MAE and normalized cross-correlation (NCC). */
function evaluatePlacement(cropLuma, cw, ch, fullLuma, fw, ox, oy) {
  const stepX = Math.max(1, Math.floor(cw / 28));
  const stepY = Math.max(1, Math.floor(ch / 28));
  let n = 0;
  let sumAbs = 0;
  let sumA = 0, sumB = 0, sumAA = 0, sumBB = 0, sumAB = 0;
  for (let y = 0; y < ch; y += stepY) {
    const cRow = y * cw;
    const fRow = (oy + y) * fw + ox;
    for (let x = 0; x < cw; x += stepX) {
      const a = cropLuma[cRow + x];
      const b = fullLuma[fRow + x];
      sumAbs += Math.abs(a - b);
      sumA += a;
      sumB += b;
      sumAA += a * a;
      sumBB += b * b;
      sumAB += a * b;
      n++;
    }
  }
  if (!n) return { mae: 255, ncc: 0, confidence: 0 };
  const mae = sumAbs / n;
  const meanA = sumA / n;
  const meanB = sumB / n;
  const varA = Math.max(0, sumAA / n - meanA * meanA);
  const varB = Math.max(0, sumBB / n - meanB * meanB);
  let ncc;
  if (varA < 1e-4 && varB < 1e-4) {
    // Both flat patches: rely on MAE similarity.
    ncc = Math.max(0, 1 - mae / 64);
  } else if (varA < 1e-4 || varB < 1e-4) {
    ncc = 0;
  } else {
    const cov = sumAB / n - meanA * meanB;
    ncc = Math.max(-1, Math.min(1, cov / Math.sqrt(varA * varB)));
  }
  const maeScore = Math.max(0, 1 - mae / 48);
  const nccScore = Math.max(0, (ncc + 1) / 2);
  const confidence = Math.max(0, Math.min(1, maeScore * 0.65 + nccScore * 0.35));
  return { mae, ncc, confidence };
}

function searchSingleScale(cropLuma, cw, ch, fullLuma, fw, fh) {
  if (cw > fw || ch > fh || cw < 2 || ch < 2) return null;
  const factor = cw >= 24 && ch >= 24 && fw >= 64 && fh >= 64 ? 4 : cw >= 10 && ch >= 10 ? 2 : 1;
  const topCandidates = [];

  if (factor > 1) {
    const cSmall = downsampleLuma(cropLuma, cw, ch, factor);
    const fSmall = downsampleLuma(fullLuma, fw, fh, factor);
    const probes = selectProbes(cSmall.data, cSmall.width, cSmall.height, 64);
    const maxX = fSmall.width - cSmall.width;
    const maxY = fSmall.height - cSmall.height;
    const keepK = 10;
    let worstKept = Infinity;

    for (let y = 0; y <= maxY; y++) {
      for (let x = 0; x <= maxX; x++) {
        let sad = 0;
        const limit = topCandidates.length >= keepK ? worstKept : Infinity;
        for (let i = 0; i < probes.length; i++) {
          const p = probes[i];
          sad += Math.abs(p.v - fSmall.data[(y + p.y) * fSmall.width + (x + p.x)]);
          if (sad >= limit) break;
        }
        if (sad < limit) {
          topCandidates.push({ x: x * factor, y: y * factor, sad });
          topCandidates.sort((a, b) => a.sad - b.sad);
          if (topCandidates.length > keepK) topCandidates.pop();
          worstKept = topCandidates[topCandidates.length - 1].sad;
        }
      }
    }
  } else {
    const probes = selectProbes(cropLuma, cw, ch, 48);
    const maxX = fw - cw;
    const maxY = fh - ch;
    let best = { x: 0, y: 0, sad: Infinity };
    for (let y = 0; y <= maxY; y++) {
      for (let x = 0; x <= maxX; x++) {
        let sad = 0;
        for (let i = 0; i < probes.length; i++) {
          const p = probes[i];
          sad += Math.abs(p.v - fullLuma[(y + p.y) * fw + (x + p.x)]);
          if (sad >= best.sad) break;
        }
        if (sad < best.sad) best = { x, y, sad };
      }
    }
    topCandidates.push(best);
  }

  let bestResult = null;
  const radius = factor > 1 ? factor + 1 : 0;
  const maxOx = fw - cw;
  const maxOy = fh - ch;
  const visited = new Set();

  for (const cand of topCandidates) {
    const x0 = Math.max(0, cand.x - radius);
    const x1 = Math.min(maxOx, cand.x + radius);
    const y0 = Math.max(0, cand.y - radius);
    const y1 = Math.min(maxOy, cand.y + radius);
    for (let oy = y0; oy <= y1; oy++) {
      for (let ox = x0; ox <= x1; ox++) {
        const key = oy * fw + ox;
        if (visited.has(key)) continue;
        visited.add(key);
        const score = evaluatePlacement(cropLuma, cw, ch, fullLuma, fw, ox, oy);
        if (!bestResult || score.confidence > bestResult.confidence || (score.confidence === bestResult.confidence && score.mae < bestResult.mae)) {
          bestResult = { x: ox, y: oy, w: cw, h: ch, ...score };
        }
      }
    }
  }
  return bestResult;
}

/**
 * Locate a small screenshot (`crop`) inside a background full-screen screenshot (`fullScreen`).
 * Supports optional multi-scale probing when an external screenshot has a different DPI factor.
 *
 * @param {{ data: Uint8Array|Buffer, width: number, height: number }} crop
 * @param {{ data: Uint8Array|Buffer, width: number, height: number }} fullScreen
 * @param {{ minConfidence?: number, scales?: number[] }} [opts]
 */
export function matchTemplateInScreen(crop, fullScreen, { minConfidence = 0.72, scales = [1] } = {}) {
  const t0 = Date.now();
  if (!crop?.data || !fullScreen?.data || crop.width < 2 || crop.height < 2 || fullScreen.width < 2 || fullScreen.height < 2) {
    return { matched: false, box: null, scale: 1, confidence: 0, mae: 255, ncc: 0, elapsedMs: Date.now() - t0 };
  }
  const cropLuma = toLuma(crop);
  const fullLuma = toLuma(fullScreen);
  let best = null;

  for (const s of scales) {
    if (!Number.isFinite(s) || s <= 0) continue;
    const tw = Math.round(crop.width * s);
    const th = Math.round(crop.height * s);
    if (tw < 2 || th < 2 || tw > fullScreen.width || th > fullScreen.height) continue;
    const scaledCrop = s === 1 ? cropLuma : resizeLuma(cropLuma, crop.width, crop.height, tw, th);
    const hit = searchSingleScale(scaledCrop, tw, th, fullLuma, fullScreen.width, fullScreen.height);
    if (hit && (!best || hit.confidence > best.confidence)) {
      best = { ...hit, scale: s };
      if (hit.confidence >= 0.985 && hit.mae <= 1.5) break;
    }
  }

  if (!best) {
    return { matched: false, box: null, scale: 1, confidence: 0, mae: 255, ncc: 0, elapsedMs: Date.now() - t0 };
  }
  const matched = best.confidence >= minConfidence;
  return {
    matched,
    box: matched ? { x: best.x, y: best.y, w: best.w, h: best.h } : null,
    candidateBox: { x: best.x, y: best.y, w: best.w, h: best.h },
    scale: best.scale,
    confidence: Number(best.confidence.toFixed(4)),
    mae: Number(best.mae.toFixed(2)),
    ncc: Number(best.ncc.toFixed(4)),
    elapsedMs: Date.now() - t0,
  };
}

// ------------------------------------------------------------------ Z-Order Window Layer Solver

export function rectIntersection(a, b) {
  if (!validRect(a) || !validRect(b)) return null;
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  return x2 > x1 && y2 > y1 ? { x: x1, y: y1, w: x2 - x1, h: y2 - y1 } : null;
}

/** Exact 2D rectangle subtraction: returns 0..4 non-overlapping rectangles covering `base \ cut`. */
export function subtractRect(base, cut) {
  const inter = rectIntersection(base, cut);
  if (!inter) return [base];
  const out = [];
  const bx2 = base.x + base.w;
  const by2 = base.y + base.h;
  const ix2 = inter.x + inter.w;
  const iy2 = inter.y + inter.h;
  // Top strip
  if (inter.y > base.y) out.push({ x: base.x, y: base.y, w: base.w, h: inter.y - base.y });
  // Bottom strip
  if (iy2 < by2) out.push({ x: base.x, y: iy2, w: base.w, h: by2 - iy2 });
  // Left middle strip
  if (inter.x > base.x) out.push({ x: base.x, y: inter.y, w: inter.x - base.x, h: inter.h });
  // Right middle strip
  if (ix2 < bx2) out.push({ x: ix2, y: inter.y, w: bx2 - ix2, h: inter.h });
  return out;
}

function areaOf(rects) {
  let total = 0;
  for (const r of rects) total += r.w * r.h;
  return total;
}

/**
 * Attribute a screen-space crop rectangle `box` to the true visible owning window/process
 * given a top-to-bottom Z-order list of OS windows (`layers`).
 *
 * Handles partial & complete occlusion accurately: higher-Z windows mask out lower-Z windows
 * before overlap area is credited, so a background window behind a foreground dialog is never
 * misattributed.
 *
 * @param {{ x: number, y: number, w: number, h: number }} box
 * @param {Array<{ hwnd?: string, windowId?: string, pid: number, app: string, title?: string, exePath?: string, bounds: { x: number, y: number, w: number, h: number }, visible?: boolean, minimized?: boolean, cloaked?: boolean, className?: string }>} layers
 * @param {{ excludePid?: number, excludeWindowIds?: string[], minVisibleRatio?: number }} [opts]
 */
export function resolveWindowLayer(box, layers = [], { excludePid = 0, excludeWindowIds = [], minVisibleRatio = 0.05 } = {}) {
  if (!validRect(box) || !Array.isArray(layers) || !layers.length) {
    return { found: false, primary: null, layersHit: [], occludedBy: [], overlappingLayers: [] };
  }
  const excludedIds = new Set((excludeWindowIds ?? []).map(String));
  const boxArea = box.w * box.h;
  let uncovered = [{ x: box.x, y: box.y, w: box.w, h: box.h }];
  const hits = [];
  const overlappingLayers = [];

  for (let idx = 0; idx < layers.length; idx++) {
    const win = layers[idx];
    if (!win || !validRect(win.bounds)) continue;
    if (win.visible === false || win.minimized === true || win.cloaked === true) continue;
    const wid = String(win.hwnd ?? win.windowId ?? '');
    if (excludePid && Number(win.pid) === Number(excludePid)) continue;
    if (wid && excludedIds.has(wid)) continue;
    if (win.bounds.w < 16 || win.bounds.h < 16) continue;

    const rawInter = rectIntersection(box, win.bounds);
    if (!rawInter) continue;

    // Intersect remaining uncovered strips of `box` with this window.
    let visibleArea = 0;
    if (uncovered.length) {
      const visiblePieces = [];
      const nextUncovered = [];
      for (const piece of uncovered) {
        const hit = rectIntersection(piece, win.bounds);
        if (hit) visiblePieces.push(hit);
        for (const rem of subtractRect(piece, win.bounds)) nextUncovered.push(rem);
      }
      visibleArea = areaOf(visiblePieces);
      uncovered = nextUncovered;
    }

    const visibleRatio = visibleArea / boxArea;
    const rawOverlapArea = rawInter.w * rawInter.h;
    const rawOverlapRatio = rawOverlapArea / boxArea;
    const entry = {
      hwnd: wid,
      windowId: wid,
      pid: Number(win.pid) || 0,
      app: String(win.app || ''),
      title: String(win.title || ''),
      exePath: String(win.exePath || ''),
      className: String(win.className || ''),
      layerIndex: idx,
      windowBounds: { ...win.bounds },
      relativeBox: {
        x: Math.round(box.x - win.bounds.x),
        y: Math.round(box.y - win.bounds.y),
        w: Math.round(box.w),
        h: Math.round(box.h),
      },
      visibleBox: { ...rawInter },
      overlapArea: Math.round(visibleArea),
      visibleRatio: Number(visibleRatio.toFixed(4)),
    };

    overlappingLayers.push({
      ...entry,
      rawOverlapArea: Math.round(rawOverlapArea),
      rawOverlapRatio: Number(rawOverlapRatio.toFixed(4)),
      fullyOccluded: visibleArea === 0,
    });

    if (visibleArea > 0) {
      hits.push(entry);
    }
  }

  if (!hits.length) {
    return { found: false, primary: null, layersHit: [], occludedBy: [], overlappingLayers };
  }

  // Primary owning process: the layer with the largest visible area inside the crop
  // (ties broken by higher Z-order, i.e. lower layerIndex).
  const ranked = [...hits].sort((a, b) => (b.overlapArea - a.overlapArea) || (a.layerIndex - b.layerIndex));
  const primary = ranked[0];
  if (primary.visibleRatio < minVisibleRatio) {
    return { found: false, primary: null, layersHit: ranked, occludedBy: [], overlappingLayers };
  }
  const occludedBy = hits.filter((h) => h.layerIndex < primary.layerIndex);
  return { found: true, primary, layersHit: ranked, occludedBy, overlappingLayers };
}
