// Direct offline pixel-level image editor action (`image.edit`):
// Supports rotation, flip, white-border trim, aspect-ratio crop, resize/scale, brightness,
// contrast, saturation, grayscale, vintage sepia, warm/cool tone, invert, sharpen, blur, border,
// plus pure-RGBA background compositing and rounded corners.
// Strictly Electron-free: works in pure Node 22 (PNG, JPEG, WebP, GIF, BMP) and packaged hosts.
import path from 'node:path';
import { resultName } from '../../core/office-kinds.js';
import { applyImageEditOps, describeImageEditOps, parseImageEditOps } from '../../core/image-ops.js';
import {
  assertPixelBatchWithinBounds,
  describePipelineSteps,
  executeImagePipeline,
  parseImagePipelinePatch,
} from '../../core/image-pipeline.js';
import {
  decodeImageRgba,
  decodePngRgba,
  encodeImagePng,
  encodeRgbaPng,
  MAX_EXPORT_PIXELS,
} from './image-codec.js';

// Preserve direct exports required by unit tests and walkthrough tooling.
export { decodePngRgba, encodeRgbaPng };

const pictures = (ctx) => ctx.kind === 'files' && ctx.files.length > 0 && ctx.files.every((f) => f.kind === 'image');

export const actions = [
  {
    id: 'image.edit',
    label: '直接修改图片',
    hint: '离线修改图片：旋转、镜像、调亮调暗、对比度/饱和度、黑白/复古、锐化/模糊、去白边、16:9裁剪、改尺寸',
    rank: 25,
    param: {
      kind: 'text',
      label: '修改指令',
      required: false,
      defaultValue: '调亮并锐化',
      submitLabel: '立即修改',
      placeholder: '如：顺时针旋转90度、调亮、锐化、黑白、去白边、缩放到800宽',
    },
    applies: (ctx) => pictures(ctx),
    async run(ctx, env) {
      const instruction = String(env.param ?? '').trim() || '调亮并锐化';
      const ops = parseImageEditOps(instruction);
      const patch = parseImagePipelinePatch(instruction, []);
      const rgbaExtraSteps = patch.steps.filter(
        (s) => s.type === 'compositeBackground' || s.type === 'roundedCorners',
      );
      const usePipeline = rgbaExtraSteps.length > 0;
      const pipelineSteps = usePipeline
        ? patch.steps.filter((s) => s.type !== 'inpaint' && s.type !== 'rmbg' && s.type !== 'upscale')
        : [];
      if (!ops.length && !usePipeline) {
        throw new Error('请描述具体修改方式，例如：顺时针旋转90度、调亮、锐化、黑白、去白边、裁剪16:9 或 缩放到800宽。');
      }
      const desc = usePipeline ? describePipelineSteps(pipelineSteps) : describeImageEditOps(ops);
      const outputs = [];
      for (let i = 0; i < ctx.files.length; i++) {
        if (env.signal?.aborted) throw new Error('已取消');
        const file = ctx.files[i];
        env.step?.(i, ctx.files.length, file.name);
        const decoded = await decodeImageRgba(file.path, env);
        if (!usePipeline) {
          assertPixelBatchWithinBounds(decoded.width, decoded.height, ops, MAX_EXPORT_PIXELS);
        }
        const edited = usePipeline
          ? await executeImagePipeline(decoded, pipelineSteps, { maxPixels: MAX_EXPORT_PIXELS })
          : applyImageEditOps(decoded, ops);
        const png = await encodeImagePng(edited, env);
        const outPath = env.save(resultName([file], '（已修改）', 'png'), png);
        outputs.push({ outPath, width: edited.width, height: edited.height, bytes: png.length });
      }
      env.step?.(ctx.files.length, ctx.files.length, '');
      const first = outputs[0];
      return {
        kind: 'file',
        path: first.outPath,
        outputs: outputs.map((o) => o.outPath),
        width: first.width,
        height: first.height,
        ops: usePipeline
          ? pipelineSteps.map((s) => ({ op: s.type, ...(s.params || {}) }))
          : ops,
        message: outputs.length === 1
          ? `已完成图片修改（${desc}）：${first.width}×${first.height} 像素，另存为 ${path.basename(first.outPath)}（原图未改动）。`
          : `已对 ${outputs.length} 张图片完成修改（${desc}），原图均未改动。`,
      };
    },
  },
];
