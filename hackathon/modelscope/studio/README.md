---
title: 指点 ZhiDian · 在线轻量化交互体验沙盒
emoji: 🎯
colorFrom: green
colorTo: blue
sdk: gradio
sdk_version: 6.29.1
python_version: "3.10"
app_file: app.py
license: apache-2.0
tags:
  - AI+Agent
  - Qwen3.5-4B
  - 离线办公助手
  - MCP
---

# 指点 ZhiDian · 在线轻量化交互体验沙盒（ModelScope Gradio Studio）

> **版本边界说明（诚实声明）**：本 Gradio 创空间是基于指点早期 v0.5 桌面办公原型构建的**在线轻量化浏览器体验沙盒**（内置 25+ 项确定性文件/PDF/表格/PPT 动作与本地 `Qwen3.5-4B` 预览），方便用户在不安装 Electron 的情况下直接在浏览器试玩。
>
> 如需体验完整的 **指点 ZhiDian v1.0.0**（七大严格 CSP 交互式工坊、全叠放窗口 `overlappingLayers` / `.layer-switch` 图层切换、截图后自然语言免切换 AI 执行与「AI 指令操控」、`Qwen3.5 4B / 9B` 双档 LoRA 适配器以及跨平台无头 MCP 服务），请前往开源主仓库 **[`ZhiDian-Open`](https://github.com/misakamikotoghr-5205/ZhiDian-Open)** 在本地 15 秒启动 `npm run demo` 或运行 Windows 11 离线桌面客户端。
>
> **隐私与测试数据声明**：本体验台内置的所有初始示例文件（PDF / Excel / Word / Markdown / CSV / 扫描图）均为每次会话**纯随机合成的虚拟占位测试样本**（如 `虚拟示例甲方_Alpha-XXX`、`虚拟示例乙方_Beta-XXX`），不包含任何真实机构、地点或个人信息。

## 本在线沙盒实机功能（100% 真实读写执行）

1. **↗ 单击即出蓝色小箭头（`#actpill`）与窗口划词触发**：在空闲桌面单击任意文件图标，或在窗口内涂黑划选任意文字，目标右上肩即刻弹出无遮挡蓝色小箭头；点击或悬停展开 376px 原生办公动作卡（`#act`），支持母版主题切换、内联参数输入、原地预览与下载。
2. **🖥️ F8 桌面框选与窗口防遮挡示例**：按 `F8` 进入指点模式（蓝色取景框 `#veil` + 光标环 `#halo` + 三级范围吸附 `#snap`），左键拖拽框选多份示例文件；支持右键点击任意文件建立 `@1`、`@2` 多指代暂存，并支持直接上传本地文件上桌处理。
3. **⚙️ 25+ 项确定性 Office / PDF / 表格 / 图像动作原地落盘**：
   - **PPTX / DOCX**：三套原生可编辑母版（商务蓝 / 极简灰 / 暖调纸）`.pptx`（含长表格自动续表头分页）、公文规范化排版 `.docx`、全文计数与提取图片；
   - **PDF 全家桶**：中文页码范围提取（如 `1-2, 末页`）、多文件合并、逐页拆分、加页码、旋转、压缩、转 Word / 提取图片；
   - **表格核查与跨文档审计**：`.xlsx`/`.csv` 互转（严格保留前导零与长编号）、多表合并（自动附带 `来源文件` 列）、结算表异常审计与 **`@1` 协议 × `@2` 结算表跨文档核查**；
   - **原地生成 & 双击预览 & 原文件名下载**：所有新生成文件直接出现在桌面，双击即可打开窗口预览并一键下载。
4. **🎯 副光标（`#aicursor`）异常直飞与 `Qwen3.5-4B` 本地多模态预览**：后台挂载 `llama-server` + `Qwen3.5-4B-Q4_K_M.gguf` + `mmproj-F16.gguf`，支持自然语言总结、翻译、润色及跨文档异常分析，驱动屏幕副光标直飞超支异常行。

- **开源协议**：Apache-2.0
- **v1.0.0 开源主仓库**：https://github.com/misakamikotoghr-5205/ZhiDian-Open
