// Capability policy for ZhiDian v0.6+.
// All v0.6+ local models (Qwen3.5-9B-Fused, Qwen3.5-9B-Pruned, Qwen3.5-9B, Qwen3.5-4B-Fused,
// Qwen3.5-4B-Pruned, Qwen3.5-4B, Qwen2.5-VL-3B/7B, UI-TARS-1.5-7B) support deterministic office
// actions, intelligent file organization, and local ONNX image studio tools.
// Small tier exposes the compact core set (13 IDs); large tier unlocks all 42 registered actions.
export const BASIC_ACTIONS = Object.freeze([
  'files.pdf', 'files.pptx', 'files.organize', 'word.restyle', 'pdf.split', 'pdf.extract',
  'sheets.merge', 'images.shrink', 'image.edit', 'image.rmbg', 'image.upscale', 'image.inpaint', 'text.typeset',
]);

export const ADVANCED_ACTIONS = Object.freeze([
  ...BASIC_ACTIONS,
  // Existing advanced actions (12)
  'pdf.word', 'pdf.text', 'word.text', 'word.markdown',
  'file.typeset', 'sheet.xlsx', 'sheet.csv', 'text.translate', 'text.polish',
  'text.summary', 'doc.summary', 'image.ocr',
  // Unblocked non-destructive actions (17) -> 42/42 total on large tier
  'text.explain',
  'pdf.images', 'pdf.rotate', 'pdf.compress', 'pdf.number',
  'images.long', 'image.jpg', 'image.webp', 'image.png',
  'sheet.markdown',
  'text.sum', 'text.count', 'text.oneline',
  'word.count', 'files.zip', 'word.images', 'files.names',
]);

const basic = new Set(BASIC_ACTIONS);
const advanced = new Set(ADVANCED_ACTIONS);

export function officeActionAllowed(id, tier = 'large') {
  return (tier === 'small' ? basic : advanced).has(id);
}
