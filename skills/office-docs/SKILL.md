---
name: office-docs
title: 确定性本地办公文档引擎
description: 本地离线将框选文件转换为 8 套精美多布局主题原生 PPTX、标准排版 Word、PDF 合并/拆分/提取与表格汇总，零云端上传、不覆盖原文件。
category: office
version: 1.0.0
models:
  - qwen3.5-9b-fused
  - qwen3.5-9b-pruned
  - qwen3.5-9b
  - qwen3.5-4b-fused
  - qwen3.5-4b
  - qwen3.5-4b-pruned
triggers:
  - PPT
  - PDF
  - Word
  - 表格
  - 排版
  - 合并
---

# Deterministic Offline Office Engine Skill

Runs deterministic local converters for PPTX, DOCX, PDF, XLSX/CSV, and text typesetting, writing collision-safe outputs beside originals without modifying source files.

Supported 8 designer presentation & document themes (`src/core/document-themes.js`):
- `business`（商务深蓝）— 深海军蓝封面 + 钴蓝几何棱镜 + 清晰数据卡片
- `tech-dark`（暗黑科技）— 深曜石暗色画布 + 霓虹薄荷/电光青 Bento 卡片
- `editorial`（极简杂志）— 瑞士画报留白 + 绯红细线撞色 + 醒目大字序数
- `morandi`（莫兰迪雅灰）— 鼠尾草墨绿封面 + 柔和米砂卡片 + 浅金点缀
- `aurora`（极光紫蓝）— 深空靛蓝封面 + 鸢尾紫与冰青双色高光
- `executive-red`（典雅政务红）— 深绛红封面 + 香槟金飘带 + 庄重衬线层次
- `clean`（极简灰）— 北欧建筑灰黑网格 + 翡翠细节点缀
- `warm`（暖调纸）— 陶土红棕 + 羊皮暖纸 + 书卷衬线排印
