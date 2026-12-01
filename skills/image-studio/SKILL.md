---
name: image-studio
title: 本地 AI 图片处理工坊
description: 基于轻量 ONNX 端侧视觉模型提供离线智能抠图去背景（RMBG-1.4）、4× 高清超分修复（Real-ESRGAN）、智能去水印消除（LaMa），并整合离线像素修图（image.edit）、压缩、拼长图与格式转换。
category: image
version: 1.0.0
models:
  - rmbg-1.4
  - realesrgan-x4
  - lama-inpaint
  - qwen3.5-9b-fused
  - qwen3.5-4b-fused
triggers:
  - 抠图
  - 去背景
  - 超分
  - 高清修复
  - 去水印
  - 修图
  - 改图
  - 像素修图
  - 裁剪图片
  - 旋转图片
---

# Local ONNX Image Studio Skill

Runs lightweight, on-demand downloadable ONNX image models and deterministic RGBA pixel editing directly on the user's machine (CPU/DirectML/CoreML):
- `image.edit`: Offline pixel-level image editor (rotate, flip, white-border trim, aspect-ratio crop, resize/scale, brightness/contrast/saturation, grayscale/sepia/warm/cool/invert, sharpen/blur/border).
- `image.rmbg` (`RMBG-1.4`): Salient object matting -> lossless transparent PNG.
- `image.upscale` (`Real-ESRGAN x4plus`): Tiled overlapped 4× super-resolution without memory spikes.
- `image.inpaint` (`LaMa`): Mask-guided watermark / object removal with feathered compositing.
- Plus deterministic lossless tools (`images.shrink`, `images.long`, `image.jpg`, `image.webp`, `image.png`).
