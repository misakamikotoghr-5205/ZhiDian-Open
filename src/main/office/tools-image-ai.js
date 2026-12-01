// Office actions for local ONNX AI image processing (`image-studio` Skill):
// - `image.rmbg`    (RMBG-1.4 background removal -> transparent PNG)
// - `image.upscale` (Real-ESRGAN x4 tiled super-resolution -> lossless PNG)
// - `image.inpaint` (LaMa watermark / region removal -> lossless PNG)
import fs from 'node:fs';
import path from 'node:path';
import { resultName } from '../../core/office-kinds.js';
import { decodeImageRgba, encodeImagePng, MAX_EXPORT_PIXELS } from './image-codec.js';

const pictures = (ctx) => ctx.kind === 'files' && ctx.files.length > 0 && ctx.files.every((f) => f.kind === 'image');

async function runImageAiBatch(ctx, env, { modelId, suffix, title }) {
  if (!env.imageModels) throw new Error('本地图片处理模型服务未初始化。');
  const outputs = [];
  for (let i = 0; i < ctx.files.length; i++) {
    if (env.signal?.aborted) throw new Error('已取消');
    const file = ctx.files[i];
    env.onProgress?.(`${title} (${i + 1}/${ctx.files.length})：${file.name}`);
    const decoded = await decodeImageRgba(file.path, env);
    if (modelId === 'realesrgan-x4') {
      const projW = decoded.width * 4;
      const projH = decoded.height * 4;
      if (projW > 32_768 || projH > 32_768 || projW * projH > MAX_EXPORT_PIXELS) {
        const err = new Error(
          `4× 超分后分辨率 ${projW}×${projH} 超过 ${Math.round(MAX_EXPORT_PIXELS / 1_000_000)}MP 安全上限 (${MAX_EXPORT_PIXELS})`,
        );
        err.code = 'IMAGE_TOO_LARGE';
        throw err;
      }
    }
    const processed = await env.imageModels.process(modelId, { ...decoded, param: env.param });
    const png = await encodeImagePng(processed, env);
    const outName = resultName([file], suffix, 'png');
    const outPath = typeof env.save === 'function'
      ? env.save(outName, png)
      : (() => {
          for (let attempt = 0; attempt < 20; attempt++) {
            const p = env.freePath(env.dir, outName);
            try {
              fs.writeFileSync(p, png, { flag: 'wx' });
              return p;
            } catch (err) {
              if (err?.code !== 'EEXIST') throw err;
            }
          }
          throw new Error('保存 AI 处理结果失败：目标文件名冲突');
        })();
    outputs.push({ outPath, width: processed.width, height: processed.height });
  }
  const first = outputs[0];
  return {
    kind: 'file',
    path: first.outPath,
    outputs: outputs.map((o) => o.outPath),
    message: outputs.length === 1
      ? `${title}完成（${first.width}×${first.height}）：${path.basename(first.outPath)}（原图未改动）`
      : `已对 ${outputs.length} 张图片完成${title}（原图未改动）`,
  };
}

export const actions = [
  {
    id: 'image.rmbg',
    label: 'AI 抠图去背景',
    hint: '离线 RMBG-1.4 ONNX 输出透明底 PNG',
    rank: 26,
    applies: (ctx) => pictures(ctx),
    run: (ctx, env) => runImageAiBatch(ctx, env, { modelId: 'rmbg-1.4', suffix: '抠图透明底', title: 'AI 抠图去背景' }),
  },
  {
    id: 'image.upscale',
    label: 'AI 高清超分 4×',
    hint: '离线 Real-ESRGAN x4 分块无损细节放大',
    rank: 27,
    applies: (ctx) => pictures(ctx),
    run: (ctx, env) => runImageAiBatch(ctx, env, { modelId: 'realesrgan-x4', suffix: '高清超分4x', title: 'AI 高清超分 4×' }),
  },
  {
    id: 'image.inpaint',
    label: 'AI 去水印 / 消除区域',
    hint: '离线 LaMa 模型去除水印或指定区域',
    rank: 28,
    param: {
      label: '消除区域',
      required: false,
      placeholder: '默认右下角，可填 bottom-right / top-right / x,y,w,h',
      options: [
        { value: 'bottom-right', label: '右下角水印（默认）' },
        { value: 'top-right', label: '右上角水印' },
        { value: 'bottom-left', label: '左下角水印' },
        { value: 'top-left', label: '左上角水印' },
        { value: 'center', label: '画面中央' },
      ],
    },
    applies: (ctx) => pictures(ctx),
    run: (ctx, env) => runImageAiBatch(ctx, env, { modelId: 'lama-inpaint', suffix: '去水印修复', title: 'AI 去水印修复' }),
  },
];
