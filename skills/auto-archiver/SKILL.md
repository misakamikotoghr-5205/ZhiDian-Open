---
name: auto-archiver
title: 运行中文件分类与自动归档
description: 实时监测正在运行的 Office/WPS/PDF/编辑器文档并用本地 9B/4B 模型判定分类；检测到文档关闭且句柄释放后弹出 8 秒非打扰倒计时，自动归档至标准目录并支持一键撤回。
category: archive
version: 1.0.0
models:
  - qwen3.5-9b-fused
  - qwen3.5-9b-pruned
  - qwen3.5-9b
  - qwen3.5-4b-fused
  - qwen3.5-4b
  - qwen3.5-4b-pruned
triggers:
  - 归档
  - 自动归档
  - 正在运行的文件
  - archive
---

# Active Running File Classification & Auto-Archive Skill

1. Monitor active documents via `ActiveFileMonitor` (Office COM + WPS/PDF/Editor command lines & window titles), ignoring temporary lock files (`~$*`, `*.tmp`, `Temp`, `AppData`) and files already inside the archive root.
2. Live-classify each running file into standard categories (rule-first with Qwen3.5-9B-Fused / Qwen3.5-4B semantic refinement) and surface a live status pill.
3. On document close + lock release verification, display an 8-second non-intrusive countdown bar (allowing immediate archive, category override, or cancel), then move into `<archiveRoot>/<category>/<YYYY-MM>/` with 1-click Undo ledger.
