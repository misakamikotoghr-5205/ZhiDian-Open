// Strictly Electron-free Interactive Image Studio Service (Contract C).
// Manages multi-turn composable RGBA + optional ONNX image editing sessions with:
//   - Strict 4-phase ordered pipeline (AI -> compositeBackground -> image-ops -> roundedCorners)
//   - 1600px longest-edge live preview cap + full-resolution (up to 40 MP) lossless PNG export
//   - Honest ONNX availability reporting & explicit fallback labeling (zero fake claims)
//   - Multi-step Undo history + LRU session cap + collision-safe atomic wx disk export

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resultName } from '../../core/office-kinds.js';
import {
  describePipelineSteps,
  executeImagePipeline,
  normalizePipelineSteps,
  parseImagePipelinePatch,
} from '../../core/image-pipeline.js';
import {
  clampRgbaMaxEdge,
  decodeImageRgba,
  encodeImagePng,
  MAX_EXPORT_PIXELS,
  MAX_PREVIEW_EDGE,
  pngBufferToDataUrl,
} from './image-codec.js';

const AI_MODEL_MAP = Object.freeze(Object.assign(Object.create(null), {
  rmbg: 'rmbg-1.4',
  upscale: 'realesrgan-x4',
  inpaint: 'lama-inpaint',
}));

const MODEL_LABELS = Object.freeze(Object.assign(Object.create(null), {
  'rmbg-1.4': 'RMBG-1.4 抠图',
  'realesrgan-x4': 'Real-ESRGAN 4× 超分',
  'lama-inpaint': 'LaMa 去水印修复',
}));

const MAX_UNDO_HISTORY = 30;

// ---------------------------------------------------------------- Self-contained safe atomic path helper

function cleanFilenamePart(name, fallback = '结果') {
  let s = [...String(name ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_')
    .replace(/[. ]+$/, '')
    .trim()]
    .slice(0, 120)
    .join('')
    .replace(/[. ]+$/, '');
  if (!s || s === '.' || s === '..') s = fallback;
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s)) s = `_${s}`;
  return s;
}

function safeFreePath(dir, name) {
  const str = String(name ?? '');
  const ext = path.extname(str) || (/^\.[A-Za-z0-9]{1,8}$/.test(str) ? str : '');
  const rawStem = ext === str ? '' : str.slice(0, str.length - ext.length);
  const stem = cleanFilenamePart(rawStem, '结果');
  const safeExt = ext ? `.${cleanFilenamePart(ext.slice(1), 'out')}` : '';
  for (let i = 1; i < 500; i++) {
    const candidate = path.join(dir, i === 1 ? `${stem}${safeExt}` : `${stem} (${i})${safeExt}`);
    if (!fs.existsSync(candidate)) return candidate;
  }
  return path.join(dir, `${stem}-${Date.now()}${safeExt}`);
}

function saveFileAtomic(dir, name, data) {
  fs.mkdirSync(dir, { recursive: true });
  for (let attempt = 0; attempt < 25; attempt++) {
    const file = safeFreePath(dir, name);
    try {
      fs.writeFileSync(file, data, { flag: 'wx' });
      return file;
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err;
    }
  }
  throw new Error('保存文件失败：目标目录文件名冲突');
}

function cloneSteps(steps) {
  return JSON.parse(JSON.stringify(steps ?? []));
}

// ---------------------------------------------------------------- ImageStudioService

export class ImageStudioService {
  constructor({
    imageModels = null,
    tools = null,
    documentsDir = '',
    maxSessions = 16,
    maxPreviewEdge = MAX_PREVIEW_EDGE,
    maxExportPixels = MAX_EXPORT_PIXELS,
    checkOnnxRuntime = null,
  } = {}) {
    this.imageModels = imageModels;
    this.tools = tools;
    this.documentsDir = documentsDir;
    this.maxSessions = Math.max(1, Number(maxSessions) || 16);
    this.maxPreviewEdge = Math.max(64, Number(maxPreviewEdge) || MAX_PREVIEW_EDGE);
    this.maxExportPixels = Math.max(65_536, Number(maxExportPixels) || MAX_EXPORT_PIXELS);
    this.checkOnnxRuntime = typeof checkOnnxRuntime === 'function' ? checkOnnxRuntime : null;
    this._onnxProbePromise = null;
    this.sessions = new Map();
  }

  async _probeOnnxRuntime() {
    if (this.checkOnnxRuntime) {
      try {
        return Boolean(await this.checkOnnxRuntime());
      } catch {
        return false;
      }
    }
    if (!this._onnxProbePromise) {
      this._onnxProbePromise = import('onnxruntime-node')
        .then((mod) => Boolean(mod && (mod.InferenceSession || mod.default?.InferenceSession)))
        .catch(() => false);
    }
    return this._onnxProbePromise;
  }

  async getOnnxStatus() {
    const hasCustomFactory = typeof this.imageModels?.sessionFactory === 'function'
      && this.imageModels.sessionFactory.name !== 'defaultSessionFactory';
    const probed = hasCustomFactory ? true : await this._probeOnnxRuntime();
    const runtimeAvailable = Boolean(hasCustomFactory || probed);

    const models = {};
    let anyReady = false;
    for (const [modelId, label] of Object.entries(MODEL_LABELS)) {
      const installed = Boolean(this.imageModels?.isInstalled?.(modelId));
      const ready = runtimeAvailable && installed;
      if (ready) anyReady = true;
      models[modelId] = { installed, ready, label };
    }

    let note;
    if (anyReady) {
      note = '本地 ONNX 图像推理引擎就绪';
    } else if (!runtimeAvailable) {
      note = '当前环境未安装 onnxruntime-node 运行时，AI 步骤将使用并明确标注离线 RGBA 回退或样本基底预览';
    } else {
      note = '未检测到已安装的 ONNX 模型权重，AI 步骤将使用并明确标注离线 RGBA 回退或样本基底预览';
    }

    return {
      runtimeAvailable,
      available: anyReady,
      models,
      note,
    };
  }

  _evictIfNeeded() {
    while (this.sessions.size >= this.maxSessions) {
      const oldestKey = this.sessions.keys().next().value;
      if (oldestKey === undefined) break;
      this.sessions.delete(oldestKey);
    }
  }

  _touchSession(sessionId) {
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    // Refresh insertion order for LRU eviction
    this.sessions.delete(sessionId);
    this.sessions.set(sessionId, session);
    return session;
  }

  _makeAiRunner(session, onnxStatus, isFullRes) {
    const baseOverride = isFullRes ? session.fullBaseOverride : session.previewBaseOverride;
    let baseOverrideConsumed = false;
    return async (step, curImg) => {
      const modelId = AI_MODEL_MAP[step.type];
      const modelInfo = modelId ? onnxStatus.models[modelId] : null;

      // 1. Real ONNX inference if runtime & weights are genuinely ready
      if (modelId && modelInfo?.ready && typeof this.imageModels?.process === 'function') {
        if (step.type === 'upscale') {
          const requestedFactor = Math.max(1, Number(step.params?.factor) || 4);
          const projW = Math.round(curImg.width * requestedFactor);
          const projH = Math.round(curImg.height * requestedFactor);
          if (projW > 32_768 || projH > 32_768 || projW * projH > this.maxExportPixels) {
            const err = new Error(
              `${requestedFactor}× 超分后分辨率 ${projW}×${projH} 将超出 ${Math.round(this.maxExportPixels / 1_000_000)}MP 安全上限`,
            );
            err.code = 'IMAGE_TOO_LARGE';
            throw err;
          }
        }
        try {
          const res = await this.imageModels.process(modelId, {
            rgba: curImg.rgba,
            width: curImg.width,
            height: curImg.height,
            param: step.params?.region ?? step.params?.param,
          });
          if (res && res.rgba && res.width > 0 && res.height > 0) {
            return {
              rgba: res.rgba,
              width: res.width,
              height: res.height,
              fallbackLabel: null,
            };
          }
        } catch (err) {
          if (err?.code === 'IMAGE_TOO_LARGE') throw err;
          // Fall through honestly to override/RGBA fallback
        }
      }

      // 2. Explicit pre-generated sample base override (matches ONLY its own step type, consumed at most once)
      if (
        baseOverride
        && !baseOverrideConsumed
        && session.baseOverrideStep === step.type
      ) {
        baseOverrideConsumed = true;
        return {
          rgba: new Uint8Array(baseOverride.rgba),
          width: baseOverride.width,
          height: baseOverride.height,
          fallbackLabel: '预生成 ONNX 样本基底 + 实时 RGBA 合成',
        };
      }

      // 3. Return null -> executeImagePipeline uses honest deterministic pure-RGBA fallback
      return null;
    };
  }

  async open({ filePath, baseOverridePath, baseOverrideStep, initialSteps } = {}) {
    try {
      const targetPath = String(filePath ?? '').trim();
      if (!targetPath) {
        return { ok: false, error: '请提供有效的图片文件路径' };
      }
      if (!fs.existsSync(targetPath)) {
        return { ok: false, error: `找不到图片文件：${path.basename(targetPath)}` };
      }

      const env = this.tools ? { tools: this.tools } : null;
      const fullOriginal = await decodeImageRgba(targetPath, env, {
        maxPixels: this.maxExportPixels,
      });
      const previewOriginal = clampRgbaMaxEdge(fullOriginal, this.maxPreviewEdge);

      let fullBaseOverride = null;
      let previewBaseOverride = null;
      if (baseOverridePath && typeof baseOverridePath === 'string' && fs.existsSync(baseOverridePath)) {
        fullBaseOverride = await decodeImageRgba(baseOverridePath, env, {
          maxPixels: this.maxExportPixels,
        });
        previewBaseOverride = clampRgbaMaxEdge(fullBaseOverride, this.maxPreviewEdge);
      }

      const onnxStatus = await this.getOnnxStatus();
      const originalPreviewPng = await encodeImagePng(previewOriginal, env, {
        maxPixels: this.maxExportPixels,
      });
      const originalDataUrl = pngBufferToDataUrl(originalPreviewPng);

      let resolvedOverrideStep = null;
      if (fullBaseOverride) {
        if (typeof baseOverrideStep === 'string' && baseOverrideStep.trim()) {
          resolvedOverrideStep = baseOverrideStep.trim();
        } else {
          const lowerOverride = path.basename(String(baseOverridePath)).toLowerCase();
          if (/(?:upscale|esrgan)/.test(lowerOverride)) resolvedOverrideStep = 'upscale';
          else if (/(?:inpaint|lama)/.test(lowerOverride)) resolvedOverrideStep = 'inpaint';
          else resolvedOverrideStep = 'rmbg';
        }
      }

      const steps = normalizePipelineSteps(initialSteps || []);
      const sessionId = `img_${crypto.randomBytes(6).toString('hex')}`;
      const session = {
        sessionId,
        filePath: targetPath,
        fileName: path.basename(targetPath),
        fullOriginal,
        previewOriginal,
        fullBaseOverride,
        previewBaseOverride,
        baseOverrideStep: resolvedOverrideStep,
        steps,
        history: [],
        lastSummary: describePipelineSteps(steps),
        lastFallbackLabel: null,
        lastPreviewWidth: previewOriginal.width,
        lastPreviewHeight: previewOriginal.height,
        lastPreviewBytes: originalPreviewPng.length,
        lastPreviewDataUrl: originalDataUrl,
        createdAt: Date.now(),
      };

      if (steps.length > 0) {
        const result = await executeImagePipeline(session.previewOriginal, steps, {
          maxEdge: this.maxPreviewEdge,
          maxPixels: this.maxExportPixels,
          runAiStep: this._makeAiRunner(session, onnxStatus, false),
        });
        const png = await encodeImagePng(result, env, { maxPixels: this.maxExportPixels });
        session.lastSummary = result.summary;
        session.lastFallbackLabel = result.usedFallbackLabel;
        session.lastPreviewWidth = result.width;
        session.lastPreviewHeight = result.height;
        session.lastPreviewBytes = png.length;
        session.lastPreviewDataUrl = pngBufferToDataUrl(png);
      }

      this._evictIfNeeded();
      this.sessions.set(sessionId, session);

      return {
        ok: true,
        sessionId,
        filePath: session.filePath,
        fileName: session.fileName,
        width: fullOriginal.width,
        height: fullOriginal.height,
        previewWidth: session.lastPreviewWidth,
        previewHeight: session.lastPreviewHeight,
        bytes: session.lastPreviewBytes,
        originalDataUrl,
        previewDataUrl: session.lastPreviewDataUrl,
        steps: cloneSteps(session.steps),
        summary: session.lastSummary,
        canUndo: false,
        onnxStatus,
        hasBaseOverride: Boolean(fullBaseOverride),
        usedFallbackLabel: session.lastFallbackLabel,
      };
    } catch (err) {
      return { ok: false, error: err?.message || '打开图像工坊会话失败' };
    }
  }

  async preview({ sessionId, steps, instruction } = {}) {
    try {
      const session = this._touchSession(sessionId);
      if (!session) {
        return { ok: false, error: '找不到对应的图像工坊会话，请重新打开图片' };
      }

      let nextSteps = cloneSteps(session.steps);
      if (Array.isArray(steps)) {
        nextSteps = normalizePipelineSteps(steps);
      }
      if (typeof instruction === 'string' && instruction.trim()) {
        const patched = parseImagePipelinePatch(instruction, nextSteps);
        nextSteps = patched.steps;
      }

      const prevJson = JSON.stringify(session.steps);
      const nextJson = JSON.stringify(nextSteps);
      const changed = prevJson !== nextJson;

      const onnxStatus = await this.getOnnxStatus();
      const env = this.tools ? { tools: this.tools } : null;
      const result = await executeImagePipeline(session.previewOriginal, nextSteps, {
        maxEdge: this.maxPreviewEdge,
        maxPixels: this.maxExportPixels,
        runAiStep: this._makeAiRunner(session, onnxStatus, false),
      });
      const png = await encodeImagePng(result, env, { maxPixels: this.maxExportPixels });
      const previewDataUrl = pngBufferToDataUrl(png);

      if (changed) {
        session.history.push(cloneSteps(session.steps));
        if (session.history.length > MAX_UNDO_HISTORY) {
          session.history.shift();
        }
        session.steps = nextSteps;
      }

      session.lastSummary = result.summary;
      session.lastFallbackLabel = result.usedFallbackLabel;
      session.lastPreviewWidth = result.width;
      session.lastPreviewHeight = result.height;
      session.lastPreviewBytes = png.length;
      session.lastPreviewDataUrl = previewDataUrl;

      return {
        ok: true,
        sessionId: session.sessionId,
        width: result.width,
        height: result.height,
        bytes: png.length,
        previewDataUrl,
        steps: cloneSteps(session.steps),
        summary: result.summary,
        canUndo: session.history.length > 0,
        usedFallbackLabel: result.usedFallbackLabel,
      };
    } catch (err) {
      return { ok: false, error: err?.message || '预览图像管线失败' };
    }
  }

  async undo({ sessionId } = {}) {
    try {
      const session = this._touchSession(sessionId);
      if (!session) {
        return { ok: false, error: '找不到对应的图像工坊会话' };
      }
      if (!session.history.length) {
        return {
          ok: true,
          sessionId: session.sessionId,
          undone: false,
          width: session.lastPreviewWidth,
          height: session.lastPreviewHeight,
          bytes: session.lastPreviewBytes,
          previewDataUrl: session.lastPreviewDataUrl,
          steps: cloneSteps(session.steps),
          summary: session.lastSummary,
          canUndo: false,
          usedFallbackLabel: session.lastFallbackLabel,
        };
      }

      const prevSteps = session.history[session.history.length - 1];
      const onnxStatus = await this.getOnnxStatus();
      const env = this.tools ? { tools: this.tools } : null;
      const result = await executeImagePipeline(session.previewOriginal, prevSteps, {
        maxEdge: this.maxPreviewEdge,
        maxPixels: this.maxExportPixels,
        runAiStep: this._makeAiRunner(session, onnxStatus, false),
      });
      const png = await encodeImagePng(result, env, { maxPixels: this.maxExportPixels });
      const previewDataUrl = pngBufferToDataUrl(png);

      session.history.pop();
      session.steps = prevSteps;
      session.lastSummary = result.summary;
      session.lastFallbackLabel = result.usedFallbackLabel;
      session.lastPreviewWidth = result.width;
      session.lastPreviewHeight = result.height;
      session.lastPreviewBytes = png.length;
      session.lastPreviewDataUrl = previewDataUrl;

      return {
        ok: true,
        sessionId: session.sessionId,
        undone: true,
        width: result.width,
        height: result.height,
        bytes: png.length,
        previewDataUrl,
        steps: cloneSteps(session.steps),
        summary: result.summary,
        canUndo: session.history.length > 0,
        usedFallbackLabel: result.usedFallbackLabel,
      };
    } catch (err) {
      return { ok: false, error: err?.message || '撤销图像步骤失败' };
    }
  }

  async exportPng({ sessionId, outputDir, exportSuffix = '（图像工坊）' } = {}) {
    try {
      const session = this._touchSession(sessionId);
      if (!session) {
        return { ok: false, error: '找不到对应的图像工坊会话' };
      }

      const onnxStatus = await this.getOnnxStatus();
      const env = this.tools ? { tools: this.tools } : null;
      const result = await executeImagePipeline(session.fullOriginal, session.steps, {
        maxPixels: this.maxExportPixels,
        runAiStep: this._makeAiRunner(session, onnxStatus, true),
      });
      const png = await encodeImagePng(result, env, { maxPixels: this.maxExportPixels });

      const targetDir = (typeof outputDir === 'string' && outputDir.trim())
        ? outputDir.trim()
        : (session.filePath ? path.dirname(session.filePath) : (this.documentsDir || os.tmpdir()));
      const outName = resultName([{ name: session.fileName }], exportSuffix, 'png');
      const outPath = saveFileAtomic(targetDir, outName, png);

      return {
        ok: true,
        sessionId: session.sessionId,
        path: outPath,
        width: result.width,
        height: result.height,
        bytes: png.length,
        steps: cloneSteps(session.steps),
        summary: result.summary,
        usedFallbackLabel: result.usedFallbackLabel,
      };
    } catch (err) {
      return { ok: false, error: err?.message || '导出 PNG 失败' };
    }
  }

  get(arg) {
    const sessionId = typeof arg === 'string' ? arg : arg?.sessionId;
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    return {
      sessionId: session.sessionId,
      filePath: session.filePath,
      fileName: session.fileName,
      width: session.fullOriginal.width,
      height: session.fullOriginal.height,
      previewWidth: session.lastPreviewWidth,
      previewHeight: session.lastPreviewHeight,
      bytes: session.lastPreviewBytes,
      steps: cloneSteps(session.steps),
      summary: session.lastSummary,
      canUndo: session.history.length > 0,
      hasBaseOverride: Boolean(session.fullBaseOverride),
      usedFallbackLabel: session.lastFallbackLabel,
      createdAt: session.createdAt,
    };
  }

  close(arg) {
    const sessionId = typeof arg === 'string' ? arg : arg?.sessionId;
    return this.sessions.delete(sessionId);
  }
}
