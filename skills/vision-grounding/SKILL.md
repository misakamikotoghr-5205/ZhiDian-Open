---
name: vision-grounding
title: 视觉问答与双光标屏幕定位
description: 结合 Qwen3.5-9B-Fused / Qwen3.5-9B / Qwen3.5-4B / Qwen2.5-VL / UI-TARS 视觉模型对单个或多个钉住区域（@1/@2）进行图文问答、OCR 提取，并驱动 AI 副光标直指目标元素。
category: vision
version: 1.0.0
models:
  - qwen3.5-9b-fused
  - qwen3.5-9b-pruned
  - qwen3.5-9b
  - qwen3.5-4b-fused
  - qwen3.5-4b
  - qwen2.5-vl-7b
  - ui-tars-1.5-7b
triggers:
  - 看图
  - 识图
  - 截图问答
  - 提取文字
  - OCR
  - 定位
---

# Vision Grounding & Dual-Cursor Skill

Inspects pinned screen crops (`@1`, `@2`) with multimodal vision-language models (including 1.28M-pixel grounding on `qwen3.5-9b-fused` / `qwen3.5-9b`), performs lossless OCR extraction, and flies the non-intrusive secondary AI cursor (`#aicursor`) directly to the exact visual target.
