// Verified on-demand ONNX image processing models for ZhiDian v0.6 (`image-studio` Skill).
// Revisions, byte sizes, and SHA-256 hashes were fetched from Hugging Face on 2026-11-22.
// Downloaded on demand into `<localDir>/image-models/` and verified before inference.

export const IMAGE_MODELS = [
  {
    id: 'rmbg-1.4',
    actionId: 'image.rmbg',
    label: 'RMBG-1.4（智能抠图去背景）',
    blurb: '轻量量化 ONNX 抠图模型（约 44 MB），CPU/GPU 秒级输出透明底 PNG',
    task: 'matting',
    inputSize: 1024,
    repo: 'briaai/RMBG-1.4',
    revision: 'da1d078376e6691105a5530a374a010627fc60b5',
    file: {
      name: 'onnx/model_quantized.onnx',
      saveAs: 'rmbg-1.4-quantized.onnx',
      size: 44403226,
      sha256: 'a6648479275dfd0ede0f3a8abc20aa5c437b394681b05e5af6d268250aaf40f3',
    },
  },
  {
    id: 'realesrgan-x4',
    actionId: 'image.upscale',
    label: 'Real-ESRGAN x4（高清超分修复）',
    blurb: '4 倍无损细节高清放大（约 69 MB），支持自动分块推理防爆内存',
    task: 'upscale',
    scale: 4,
    tileSize: 128,
    overlap: 16,
    repo: 'mhmtaufiq/realesrgan-onnx',
    revision: 'c524eb8bdc8563e03d66e332a22886af1b08be21',
    file: {
      name: 'RealESRGAN_x4plus.onnx',
      saveAs: 'realesrgan-x4plus.onnx',
      size: 68811310,
      sha256: '3767c17388381cfca3d7196a4a517737fefc22b57c9fd98d3bae78e98e2bebc9',
    },
  },
  {
    id: 'lama-inpaint',
    actionId: 'image.inpaint',
    label: 'LaMa（智能去水印 / 消除物体）',
    blurb: '结构感知图像补全模型（约 208 MB），支持框选或指定角落智能去水印',
    task: 'inpaint',
    inputSize: 512,
    repo: 'Carve/LaMa-ONNX',
    revision: 'c3c0c9e468934d62e79c329e35d82dd09ff8c444',
    file: {
      name: 'lama_fp32.onnx',
      saveAs: 'lama-inpaint-fp32.onnx',
      size: 208044816,
      sha256: '1faef5301d78db7dda502fe59966957ec4b79dd64e16f03ed96913c7a4eb68d6',
    },
  },
];

export const getImageModel = (id) => IMAGE_MODELS.find((m) => m.id === id) ?? null;

export const IMAGE_SOURCES = {
  huggingface: {
    label: 'Hugging Face',
    url: (m) => `https://huggingface.co/${m.repo}/resolve/${m.revision}/${m.file.name}`,
  },
  hfmirror: {
    label: 'hf-mirror（国内镜像）',
    url: (m) => `https://hf-mirror.com/${m.repo}/resolve/${m.revision}/${m.file.name}`,
  },
  modelscope: {
    label: 'ModelScope 魔搭',
    url: (m) => `https://modelscope.cn/models/${m.repo}/resolve/master/${m.file.name}`,
  },
};
