import { hardwareProfile } from './hardware.js';
import { getModelBudgets } from '../../core/model-budgets.js';

// Modular v0.6 dual-tier local VLM & Computer-Use model catalog:
//   - Basic tier (4B):    `qwen3.5-4b` (default bundled Q4_K_M), `qwen3.5-4b-pruned` (Colab pruned),
//                         `qwen3.5-4b-fused` (Colab pruned + fused Computer-Use/File-Ops + imatrix IQ3_XS + Q8_0 mmproj)
//   - Advanced tier (9B): `qwen3.5-9b` (on-demand Q4_K_M), `qwen3.5-9b-pruned` (Colab pruned),
//                         `qwen3.5-9b-fused` (Colab pruned + fused Computer-Use/File-Ops + imatrix IQ3_XS + Q8_0 mmproj)
// Legacy Qwen3.5-0.8B base weights and redundant separate 0.8B adapters have been stripped.
// Every remote file below is pinned to an exact Hugging Face commit, byte size, and SHA-256
// verified on 2026-11-23. Local pruned/fused slots mount weights produced by `train/v06-colab/`.
export const MODELS = [
  {
    id: 'qwen3.5-4b',
    tier: 'basic',
    label: 'Qwen3.5-4B（基础档 · 4B 量化主力）',
    blurb: '默认主力视觉与办公模型 · 支持挂载 v1.0 4B Computer-Use 与 File-Ops 双 LoRA',
    role: 'primary',
    bundledDefault: true,
    capabilities: ['vision', 'computerUse', 'office', 'organize'],
    adapters: {
      computerUse: 'zhidian-v06-computer-use-lora.gguf',
      fileOps: 'zhidian-v06-file-ops-lora.gguf',
    },
    ram: '约 4.5 GB',
    groundPixels: 1_050_000,
    repo: 'unsloth/Qwen3.5-4B-GGUF',
    revision: 'e87f176479d0855a907a41277aca2f8ee7a09523',
    files: [
      { role: 'model', name: 'Qwen3.5-4B-Q4_K_M.gguf', size: 2740937888, sha256: '00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4' },
      { role: 'mmproj', name: 'mmproj-F16.gguf', saveAs: 'Qwen3.5-4B-mmproj-F16.gguf', size: 672423616, sha256: 'cd88edcf8d031894960bb0c9c5b9b7e1fea6ebee02b9f7ce925a00d12891f864' },
    ],
  },
  {
    id: 'qwen3.5-4b-pruned',
    tier: 'basic',
    label: 'Qwen3.5-4B-Pruned（基础档 · 4B 裁剪瘦身版）',
    blurb: '由 Colab 4B 权重裁剪管线生成（中文优先词表 + 混合注意力整组剪枝），体积更小、推理更快',
    role: 'pruned',
    bundledDefault: false,
    localOnly: true,
    capabilities: ['vision', 'computerUse', 'office', 'organize'],
    adapters: {
      computerUse: 'zhidian-v06-4b-pruned-computer-use-lora.gguf',
      fileOps: 'zhidian-v06-4b-pruned-file-ops-lora.gguf',
    },
    ram: '约 2.8 GB',
    groundPixels: 1_050_000,
    repo: '',
    revision: '',
    files: [
      { role: 'model', name: 'Qwen3.5-4B-ZhiDian-Pruned-Q4_K_M.gguf', size: 2181308128, sha256: '85ad38c59779abffbd5655aff2683c7adcd42ef22be51952f538f2dea0032073' },
      { role: 'mmproj', name: 'Qwen3.5-4B-mmproj-F16.gguf', size: 672423616, sha256: 'cd88edcf8d031894960bb0c9c5b9b7e1fea6ebee02b9f7ce925a00d12891f864' },
    ],
  },
  {
    id: 'qwen3.5-4b-fused',
    tier: 'basic',
    label: 'Qwen3.5-4B-Fused-IQ3_XS（基础档 · 极简融合单文件版）',
    blurb: '28层裁剪 + Computer-Use/办公双能力原生融合 + imatrix IQ3_XS + Q8_0 视觉投影（总计 2.00 GB，零外挂 LoRA，64 样本实机门禁 100%）',
    role: 'fused-minimal',
    bundledDefault: false,
    localOnly: true,
    capabilities: ['vision', 'computerUse', 'office', 'organize'],
    fusedCapabilities: ['computerUse', 'fileOps'],
    passRate: 100,
    ram: '约 2.1 GB',
    groundPixels: 1_050_000,
    repo: '',
    revision: '',
    files: [
      { role: 'model', name: 'Qwen3.5-4B-ZhiDian-Fused-IQ3_XS.gguf', size: 1630492384, sha256: '0c2a6c40498d80133937b4288116693d6e60c9e4a91ded3e9c4d38f1df0005a7' },
      { role: 'mmproj', name: 'Qwen3.5-4B-mmproj-Q8_0.gguf', size: 366894112, sha256: 'db75fe14626a5a3595ae1b21db953d3cfb7ab3ada429420213c1daecbd17699e' },
    ],
  },
  {
    id: 'qwen3.5-9b',
    tier: 'advanced',
    label: 'Qwen3.5-9B（高级档 · 9B 量化旗舰）',
    blurb: '按需下载 · 16GB+ 内存高配机旗舰模型，复杂图文推理、长文档排版与跨进程 Computer Use（支持 9B 双 LoRA）',
    role: 'advanced',
    bundledDefault: false,
    capabilities: ['vision', 'computerUse', 'office', 'organize'],
    adapters: {
      computerUse: 'zhidian-v06-9b-computer-use-lora.gguf',
      fileOps: 'zhidian-v06-9b-file-ops-lora.gguf',
    },
    ram: '约 8.2 GB',
    groundPixels: 1_280_000,
    repo: 'unsloth/Qwen3.5-9B-GGUF',
    revision: '3885219b6810b007914f3a7950a8d1b469d598a5',
    files: [
      { role: 'model', name: 'Qwen3.5-9B-Q4_K_M.gguf', size: 5680522464, sha256: '03b74727a860a56338e042c4420bb3f04b2fec5734175f4cb9fa853daf52b7e8' },
      { role: 'mmproj', name: 'mmproj-F16.gguf', saveAs: 'Qwen3.5-9B-mmproj-F16.gguf', size: 918166080, sha256: 'f70dc3509053962b0d0d3ee8a7eacebf5d60aa560cad78254ae8698516ae029f' },
    ],
  },
  {
    id: 'qwen3.5-9b-pruned',
    tier: 'advanced',
    label: 'Qwen3.5-9B-Pruned（高级档 · 9B 裁剪版）',
    blurb: '由 Colab 9B 权重裁剪管线生成（中文优先词表 + 混合注意力整组剪枝），保留 9B 推理能力同时显著降低显存占用',
    role: 'pruned-advanced',
    bundledDefault: false,
    localOnly: true,
    capabilities: ['vision', 'computerUse', 'office', 'organize'],
    adapters: {
      computerUse: 'zhidian-v06-9b-pruned-computer-use-lora.gguf',
      fileOps: 'zhidian-v06-9b-pruned-file-ops-lora.gguf',
    },
    ram: '约 5.8 GB',
    groundPixels: 1_280_000,
    repo: '',
    revision: '',
    files: [
      { role: 'model', name: 'Qwen3.5-9B-ZhiDian-Pruned-Q4_K_M.gguf', size: 4423855872, sha256: '27d50ff2c6d5bb5c8290e59272daccdbe5ec19d2ef77da3595f3035bf414e426' },
      { role: 'mmproj', name: 'Qwen3.5-9B-mmproj-F16.gguf', size: 918166080, sha256: 'f70dc3509053962b0d0d3ee8a7eacebf5d60aa560cad78254ae8698516ae029f' },
    ],
  },
  {
    id: 'qwen3.5-9b-fused',
    tier: 'advanced',
    label: 'Qwen3.5-9B-Fused-IQ3_XS（高级档 · 9B 极简融合单文件版）',
    blurb: '28层裁剪 + Computer-Use/办公双能力原生融合 + imatrix IQ3_XS + Q8_0 视觉投影（总计 3.89 GB，零外挂 LoRA，64 样本实机门禁 98.44%）',
    role: 'fused-advanced',
    bundledDefault: false,
    localOnly: true,
    capabilities: ['vision', 'computerUse', 'office', 'organize'],
    fusedCapabilities: ['computerUse', 'fileOps'],
    passRate: 98.44,
    ram: '约 4.2 GB',
    groundPixels: 1_280_000,
    repo: '',
    revision: '',
    files: [
      { role: 'model', name: 'Qwen3.5-9B-ZhiDian-Fused-IQ3_XS.gguf', size: 3262744608, sha256: '5817692cd9e320572880a1130cce0fe9c6188bce6c6e96cd6af8f617fc9972be' },
      { role: 'mmproj', name: 'Qwen3.5-9B-mmproj-Q8_0.gguf', size: 624229184, sha256: 'a7caabb47ffd013923d5c38f1edd7e0f3b2412c2776810a919f51a2f41a095b1' },
    ],
  },
  {
    id: 'qwen2.5-vl-3b',
    tier: 'basic',
    label: 'Qwen2.5-VL-3B（轻量视觉）',
    blurb: '按需下载 · 8GB 内存轻薄本优选，替代旧 0.8B 兼顾识图与 GUI 定位',
    role: 'lightweight-vision',
    bundledDefault: false,
    capabilities: ['vision', 'computerUse', 'office', 'organize'],
    ram: '约 3.1 GB',
    groundPixels: 780_000,
    repo: 'ggml-org/Qwen2.5-VL-3B-Instruct-GGUF',
    revision: '5037fcf163dd95d1e41d1974465f0898ed108ca2',
    files: [
      { role: 'model', name: 'Qwen2.5-VL-3B-Instruct-Q4_K_M.gguf', size: 1929901056, sha256: 'd02fe9b69ad8cadbbd228e387667af66612c44bed29ffc8eb1e7caf9ac486c12' },
      { role: 'mmproj', name: 'mmproj-Qwen2.5-VL-3B-Instruct-Q8_0.gguf', size: 844757728, sha256: '980c9b2f78c04e6cff93d277ada09e768394f112d75db3b4e9dea8a69f9fb904' },
    ],
  },
  {
    id: 'ui-tars-1.5-7b',
    tier: 'advanced',
    label: 'UI-TARS-1.5-7B（开源 Computer Use 专精）',
    blurb: '按需下载 · 开源桌面 GUI 操控与视觉定位专精大模型，适合复杂跨进程交互',
    role: 'computer-use',
    bundledDefault: false,
    capabilities: ['vision', 'computerUse', 'office', 'organize'],
    ram: '约 6.5 GB',
    groundPixels: 1_280_000,
    repo: 'mradermacher/UI-TARS-1.5-7B-GGUF',
    revision: 'ae7049069016c5829821d9af687f144aef72068a',
    files: [
      { role: 'model', name: 'UI-TARS-1.5-7B.Q4_K_M.gguf', size: 4683073856, sha256: '3233f143243135ef458a3e18894c4d6883d384abcef23367a538a3a78003009b' },
      { role: 'mmproj', name: 'UI-TARS-1.5-7B.mmproj-Q8_0.gguf', size: 856130240, sha256: '31492401b0da4d2fc68e353c66bdcf3837818c68abb5265207ec1923abf738d3' },
    ],
  },
  {
    id: 'qwen2.5-vl-7b',
    tier: 'advanced',
    label: 'Qwen2.5-VL-7B（高精度视觉）',
    blurb: '按需下载 · 高精度文档 OCR、复杂图表理解与视觉问答大模型',
    role: 'vision-pro',
    bundledDefault: false,
    capabilities: ['vision', 'computerUse', 'office', 'organize'],
    ram: '约 6.5 GB',
    groundPixels: 1_280_000,
    repo: 'ggml-org/Qwen2.5-VL-7B-Instruct-GGUF',
    revision: '508edd0afaa66bb9e9f40587acc2184f02daf1f6',
    files: [
      { role: 'model', name: 'Qwen2.5-VL-7B-Instruct-Q4_K_M.gguf', size: 4683072032, sha256: '9258bf05b12686d097ff3b6b18d968ab393649780aa2b3cd67fec43d50554392' },
      { role: 'mmproj', name: 'mmproj-Qwen2.5-VL-7B-Instruct-Q8_0.gguf', size: 853119712, sha256: '2ddb555391bae966e412deab9e07b58afa18bcc06930ba0f1c78a3695ab9e506' },
    ],
  },
];

// Attach additive tier/context/output/evidence/badge budgets in place (keep items mutable for runtime tests).
for (const m of MODELS) Object.assign(m, getModelBudgets(m));

export const MODEL_TIERS = {
  basic: { label: '基础档（4B 量化 / 轻量）', defaultModelId: 'qwen3.5-4b', prunedModelId: 'qwen3.5-4b-pruned', fusedModelId: 'qwen3.5-4b-fused' },
  advanced: { label: '高级档（9B 量化 / 专精）', defaultModelId: 'qwen3.5-9b', prunedModelId: 'qwen3.5-9b-pruned', fusedModelId: 'qwen3.5-9b-fused' },
};

export const getModel = (id) => MODELS.find((m) => m.id === id) ?? null;
export const modelsByTier = (tier) => MODELS.filter((m) => m.tier === tier);
export const downloadableModels = () => MODELS.filter((m) => !m.localOnly && m.repo);
export const modelBytes = (m) => m.files.reduce((n, f) => n + (f.size || 0), 0);
export const localName = (f) => f.saveAs ?? f.name;

/** Where model files can come from. All three serve the same bytes; the hash is checked either way. */
export const SOURCES = {
  huggingface: {
    label: 'Hugging Face',
    url: (m, f) => `https://huggingface.co/${m.repo}/resolve/${m.revision}/${f.name}`,
  },
  hfmirror: {
    label: 'hf-mirror（国内镜像）',
    url: (m, f) => `https://hf-mirror.com/${m.repo}/resolve/${m.revision}/${f.name}`,
  },
  modelscope: {
    label: 'ModelScope 魔搭',
    url: (m, f) => `https://modelscope.cn/models/${m.repo}/resolve/master/${f.name}`,
  },
};

export const RUNTIME = {
  tag: 'b12110',
  repo: 'ggml-org/llama.cpp',
  url: (asset) => `https://github.com/ggml-org/llama.cpp/releases/download/b12110/${asset}`,
  assets: {
    'llama-b12110-bin-macos-arm64.tar.gz': { size: 16650691, sha256: '4f5b8de12e0b9516658ca6a5764c6ffb3d7c659c3dd538556b1413c7b4050662' },
    'llama-b12110-bin-macos-x64.tar.gz': { size: 12388601, sha256: 'c8094268b6bf62f4998f0e45656fd9f5e2d4afb6b1cd0044d761db64be1dd47d' },
    'llama-b12110-bin-ubuntu-x64.tar.gz': { size: 23051958, sha256: '368227edcc229be5f9bed16a2223d79b5e41d0ac2e19bcf5825e82291c060e55' },
    'llama-b12110-bin-ubuntu-arm64.tar.gz': { size: 18723578, sha256: '4758b51335e37b4346251f2687d64841ff1c07ecb27fc46323945bb2ec9c44d2' },
    'llama-b12110-bin-ubuntu-vulkan-x64.tar.gz': { size: 35858360, sha256: 'a5d741940956ec62e8783aee7e5a4c7c761af867d6f027c3277a51e1a3ac59b0' },
    'llama-b12110-bin-win-cpu-x64.zip': { size: 24708445, sha256: '98901e327c252875accaf2d1bf364e10e868843b0b63468baad1aa945cdc5da2' },
    'llama-b12110-bin-win-cpu-arm64.zip': { size: 13197637, sha256: 'f8d20fb07d0b499988ced8963afcd5ded2d2cdd9983b757fbc7e51c4abd722e8' },
    'llama-b12110-bin-win-vulkan-x64.zip': { size: 37661146, sha256: '9732a5e48887ca54d0bfe4af4324dc85fd56cd8cda19b52df3542fa6ebe6874f' },
  },
};

export function runtimeAsset(platform = process.platform, arch = process.arch, variant = 'auto') {
  const tag = RUNTIME.tag;
  const vulkan = variant === 'vulkan';
  const pick = (name, gpu) => ({ name, kind: name.endsWith('.zip') ? 'zip' : 'tar.gz', gpu, ...RUNTIME.assets[name] });
  if (platform === 'darwin') return pick(`llama-${tag}-bin-macos-${arch === 'arm64' ? 'arm64' : 'x64'}.tar.gz`, arch === 'arm64' ? 'Metal' : 'CPU');
  if (platform === 'win32') {
    if (arch === 'arm64') return pick(`llama-${tag}-bin-win-cpu-arm64.zip`, 'CPU');
    return vulkan ? pick(`llama-${tag}-bin-win-vulkan-x64.zip`, 'Vulkan') : pick(`llama-${tag}-bin-win-cpu-x64.zip`, 'CPU');
  }
  if (platform === 'linux') {
    if (arch === 'arm64') return pick(`llama-${tag}-bin-ubuntu-arm64.tar.gz`, 'CPU');
    return vulkan ? pick(`llama-${tag}-bin-ubuntu-vulkan-x64.tar.gz`, 'Vulkan') : pick(`llama-${tag}-bin-ubuntu-x64.tar.gz`, 'CPU');
  }
  return null;
}

export function recommendModel(resources) {
  return hardwareProfile(resources).recommended;
}
