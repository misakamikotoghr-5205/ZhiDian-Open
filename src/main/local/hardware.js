import os from 'node:os';

const GiB = 1024 ** 3;

/**
 * Hardware-aware dual-tier model slot recommendation (v0.6):
 * - High-RAM (>= 24 GiB total, >= 12 GiB free): basic default `qwen3.5-4b`, advanced tier `qwen3.5-9b`
 * - Standard (>= 12 GiB total, >= 5 GiB free): basic default `qwen3.5-4b`, advanced tier `qwen3.5-9b-pruned`
 * - Low-RAM (< 12 GiB total or < 5 GiB free): recommends `qwen2.5-vl-3b` (replaces legacy 0.8B)
 */
export function hardwareProfile({ totalMemory = os.totalmem(), freeMemory = os.freemem() } = {}) {
  const pro = totalMemory >= 24 * GiB && freeMemory >= 12 * GiB;
  const standard = totalMemory >= 12 * GiB && freeMemory >= 5 * GiB;
  if (pro) {
    return {
      totalMemory,
      freeMemory,
      tier: 'large',
      recommended: 'qwen3.5-4b',
      advancedRecommended: 'qwen3.5-9b',
      computerUseRecommended: 'qwen3.5-9b',
      fusedRecommended: 'qwen3.5-9b-fused',
      reason: '内存充裕，基础档默认 Qwen3.5-4B，可随时切换高级档 Qwen3.5-9B（含 9B 双 LoRA / 裁剪版）',
    };
  }
  if (standard) {
    return {
      totalMemory,
      freeMemory,
      tier: 'large',
      recommended: 'qwen3.5-4b',
      advancedRecommended: 'qwen3.5-9b-pruned',
      computerUseRecommended: 'qwen3.5-4b',
      fusedRecommended: 'qwen3.5-9b-fused',
      reason: '内存余量足够，基础档默认 Qwen3.5-4B，高阶任务可选 Qwen3.5-9B-Pruned 裁剪版',
    };
  }
  return {
    totalMemory,
    freeMemory,
    tier: 'small',
    recommended: 'qwen2.5-vl-3b',
    advancedRecommended: 'qwen3.5-4b-pruned',
    computerUseRecommended: 'qwen3.5-4b-pruned',
    fusedRecommended: 'qwen3.5-4b-fused',
    reason: '内存偏紧，优先推荐裁剪版 Qwen3.5-4B 或轻量视觉模型 Qwen2.5-VL-3B',
  };
}
