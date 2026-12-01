---
name: file-organizer
title: 框选文件智能整理
description: F8 框选一批桌面或文件夹图标后，按规则+本地 9B/4B 模型内容语义自动归类到标准分类子目录，预览确认后安全移动并支持一键撤销还原。
category: files
version: 1.0.0
models:
  - qwen3.5-9b-fused
  - qwen3.5-9b-pruned
  - qwen3.5-9b
  - qwen3.5-4b-fused
  - qwen3.5-4b
  - qwen3.5-4b-pruned
triggers:
  - 整理文件
  - 分类
  - 归类
  - organize
---

# Box-Select Intelligent File Organizer Skill

1. Inspect boxed files via `src/core/file-classifier.js` (deterministic rules for extension + keywords + header excerpt, with optional Qwen3.5-9B-Fused / Qwen3.5-4B local-model semantic disambiguation for ambiguous filenames).
2. Present a structured category preview tree (`合同协议`, `财务表格`, `汇报演示`, `文档资料`, `图片素材`, `音视频`, `代码开发`, `压缩与安装包`, `其他`).
3. Move files safely with collision protection (`freePath`) and persist a transaction rollback manifest supporting 1-click Undo.
