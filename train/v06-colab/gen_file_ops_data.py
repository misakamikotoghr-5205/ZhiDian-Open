#!/usr/bin/env python3
"""Colab Card 3 — Synthetic File Organization, Running-File Auto-Archive & Skills Routing Dataset Generator.

Generates 100% synthetic Chinese/English training & disjoint held-out evaluation JSONL datasets
covering:
  1. Ambiguous file semantic classification into ZhiDian v0.6's 9 standard categories
  2. Multi-file office + organize + AI image-studio action planning (`files.organize`,
     `files.pptx`, `files.pdf`, `word.restyle`, `sheets.merge`, `image.rmbg`, `image.upscale`, `image.inpaint`)

Usage:
    python3 train/v06-colab/gen_file_ops_data.py --out /tmp/file_ops_data --train-count 1000 --eval-count 160
"""
from __future__ import annotations

import argparse
import json
import random
from pathlib import Path
from typing import Dict, List


CATEGORIES = [
    "合同协议",
    "财务表格",
    "汇报演示",
    "文档资料",
    "图片素材",
    "音视频",
    "代码开发",
    "压缩与安装包",
    "其他",
]

CLASSIFY_SYSTEM = (
    "你是本地办公文件分类器。根据文件名和有限内容摘录，把文件归入以下唯一一个分类：\n"
    + " / ".join(CATEGORIES)
    + "\n严格输出单行 JSON，不输出 Markdown 围栏：\n"
    '{"category":"分类名","reason":"15字以内简短理由"}'
)

PLAN_SYSTEM = (
    "你是办公文件助手。用户给出任务，下方 JSON 是操作系统确认的实际文件、选中文字和文件内容。\n"
    "只能选择 availableActions 中的 actionId，不得编造路径、命令或工具。\n"
    '需要操作时输出 JSON {"message":"简短说明即将做什么","steps":[{"actionId":"已提供的ID","param":"可选参数"}]}。\n'
    "最多六步，不输出 Markdown 围栏。"
)

# Strictly synthetic fictional samples for each category (disjoint templates for train vs eval)
CLASSIFY_TEMPLATES: Dict[str, Dict[str, List[tuple]]] = {
    "合同协议": {
        "train": [
            ("新建文本文档_01.docx", "甲方：虚构星云科技有限公司 乙方：样例智联工作室 双方就软件技术服务及保密条款达成如下协议，付款周期为验收后15个工作日。", "正文含甲乙方服务协议与付款条款"),
            ("扫描件_2026_03.pdf", "房屋租赁补充协议：租期十二个月，押一付三，违约责任按日万分之五计算，双方签章生效。", "租赁补充协议与签章条款"),
            ("doc_final_v2.docx", "保密承诺书（NDA）：未经书面授权不得向第三方披露项目接口文档及测试数据。", "保密协议与授权限制内容"),
            ("未命名_14.pdf", "年度设备采购框架协议，明确供货清单、质保期二十四个月及验收违约金条款。", "设备采购框架协议内容"),
        ],
        "eval": [
            ("文件_99.docx", "委托代理授权书：兹授权代表签署年度运维外包补充条款并办理交付结算。", "委托授权与外包条款"),
            ("scan_88.pdf", "战略合作备忘录（MOU）：双方约定联合研发分工、知识产权归属及违约解除条件。", "合作备忘录与权责条款"),
        ],
    },
    "财务表格": {
        "train": [
            ("sheet_01.xlsx", "部门 Q3 差旅报销明细：交通费 2400 元，住宿费 3600 元，发票号 0310022001，合计报销 6000 元。", "包含部门报销明细与发票汇总"),
            ("数据汇总_2026.csv", "月份,预算金额,实际支出,偏差率\n10月,120000,142080,+18.4%\n11月,120000,115200,-4.0%", "月度预算支出与偏差核算表"),
            ("新建文档_7.pdf", "电子普通发票：税率 6%，不含税金额 9433.96，税额 566.04，价税合计 10000.00 元。", "增值税电子发票金额明细"),
            ("table_raw.xlsx", "供应商对账结算单：本期应付款 48500 元，已预付 20000 元，尾款 28500 元。", "供应商对账与尾款结算明细"),
        ],
        "eval": [
            ("book_42.xlsx", "季度利润表与现金流预测：营业收入 520 万，毛利率 41.2%，研发费用 86 万。", "季度利润表与现金流核算"),
            ("未命名_55.pdf", "2026 年 11 月费用核算清单及税务申报汇总表，含进项税额抵扣记录。", "费用核算与税务申报明细"),
        ],
    },
    "汇报演示": {
        "train": [
            ("deck_v3.pptx", "封面：2026 季度产品复盘与下阶段增长路线图；第2页：核心指标同比提升 36%；第3页：重点项目里程碑。", "季度产品复盘演示文稿"),
            ("新建演示_02.pptx", "年度述职答辩：交付成果、关键技术突破与明年团队目标规划。", "年度述职答辩演示内容"),
            ("slide_final.pdf", "项目路演 BP：市场痛点、三层技术架构、离线实测指标与商业化路径。", "项目路演演示文稿内容"),
        ],
        "eval": [
            ("presentation_9.pptx", "新员工入职培训课件：研发流程、安全规范与内部工具使用指南。", "内部培训演示课件"),
            ("未命名_21.pdf", "发布会主题演讲提纲与关键视觉页面结构说明。", "发布会宣讲演示内容"),
        ],
    },
    "文档资料": {
        "train": [
            ("新建文本文档_09.md", "周例会纪要：本周完成接口联调与回归测试，下周计划上线灰度发布并收集反馈。", "团队周例会纪要与行动项"),
            ("doc_12.docx", "产品需求说明书（PRD）：详细描述自动归档状态栏、倒计时交互与一键撤回边界条件。", "产品需求规格说明文档"),
            ("notes_2026.txt", "调研报告：对比三种轻量级本地推理运行时的内存占用与冷启动耗时。", "技术调研报告与对比笔记"),
        ],
        "eval": [
            ("file_77.md", "系统运维操作手册：日常巡检步骤、日志排查方法与故障回滚流程。", "系统运维操作手册"),
            ("未命名_63.docx", "关于开展季度信息安全自查工作的通知与整改清单。", "内部通知与工作规范文档"),
        ],
    },
    "图片素材": {
        "train": [
            ("IMG_4821.png", "", "PNG 图像素材文件"),
            ("banner_hero_v2.webp", "", "WebP 视觉设计素材"),
            ("screenshot_0411.jpg", "", "JPG 截图与图片素材"),
        ],
        "eval": [
            ("poster_draft.png", "", "PNG 海报设计素材"),
            ("photo_raw_08.jpeg", "", "JPEG 图像文件"),
        ],
    },
    "代码开发": {
        "train": [
            ("helper_v2.py", "import json\ndef parse_config(path):\n    return json.loads(open(path).read())", "Python 工具脚本源码"),
            ("service.ts", "export interface PlanStep { actionId: string; param?: string; }", "TypeScript 模块源代码"),
            ("pipeline.yaml", "name: CI\non: [push]\njobs:\n  test:\n    runs-on: ubuntu-latest", "CI 工作流配置文件"),
        ],
        "eval": [
            ("worker.mjs", "export function computeHash(buf) { return buf.length; }", "JavaScript ES 模块代码"),
            ("schema.sql", "CREATE TABLE archive_log (id TEXT PRIMARY KEY, category TEXT);", "SQL 数据库建表脚本"),
        ],
    },
    "压缩与安装包": {
        "train": [
            ("release_bundle_v06.zip", "", "ZIP 归档压缩包"),
            ("tool_setup_x64.exe", "", "Windows 安装程序包"),
            ("backup_assets.7z", "", "7z 压缩归档包"),
        ],
        "eval": [
            ("runtime_pkg.tar.gz", "", "tar.gz 打包压缩包"),
            ("installer_arm64.msi", "", "MSI 安装包文件"),
        ],
    },
    "音视频": {
        "train": [
            ("demo_recording_1080p.mp4", "", "MP4 演示录屏视频"),
            ("interview_clip.wav", "", "WAV 音频录制文件"),
        ],
        "eval": [
            ("product_walkthrough.mov", "", "MOV 产品演示视频"),
            ("podcast_ep04.mp3", "", "MP3 音频文件"),
        ],
    },
    "其他": {
        "train": [
            ("mystery_blob.dat", "", "未知二进制数据文件"),
            ("cache_index.bin", "", "通用二进制缓存文件"),
        ],
        "eval": [
            ("opaque_payload.raw", "", "未识别扩展名原始文件"),
        ],
    },
}

ACTION_SCENARIOS = [
    ("files.organize", "把框选的这些乱七八糟的文件按类型和内容整理一下", [{"name": "合同.docx", "kind": "word"}, {"name": "预算表.xlsx", "kind": "sheet"}, {"name": "海报.png", "kind": "image"}], "", "将所选文件智能分类整理到子目录"),
    ("files.pptx", "把这几个文件用暗黑科技模板做成 PPT", [{"name": "产品路线图.md", "kind": "markdown"}, {"name": "季度复盘.docx", "kind": "word"}], "tech-dark", "按暗黑科技多布局模板生成原生可编辑 PPTX"),
    ("files.pdf", "把这三份文件合并成一个 PDF", [{"name": "封面.docx", "kind": "word"}, {"name": "正文.pdf", "kind": "pdf"}, {"name": "附图.png", "kind": "image"}], "", "将所选文件合并导出为一份 PDF"),
    ("word.restyle", "帮我把这篇 Word 文档一键排版成莫兰迪风格", [{"name": "制度草案.docx", "kind": "word"}], "", "按莫兰迪统一字体和层级规则重排 Word 文档"),
    ("word.markdown", "把当前 Word 文档导出成 Markdown", [{"name": "需求规格.docx", "kind": "word"}], "", "导出 Word 文档标题、列表与表格为 Markdown"),
    ("word.images", "提取这篇 Word 文档里的全部图片", [{"name": "设计评审.docx", "kind": "word"}], "", "将 Word 内嵌图片原样导出到独立文件夹"),
    ("pdf.word", "把这份 PDF 转成可编辑的 Word 文档", [{"name": "合作白皮书.pdf", "kind": "pdf"}], "", "将 PDF 文档转换为可编辑 DOCX 文件"),
    ("pdf.split", "把这份 PDF 按每一页拆成单页", [{"name": "资料汇编.pdf", "kind": "pdf"}], "", "将 PDF 逐页拆分为独立单页文件"),
    ("sheets.merge", "把这几个月的表格汇总合并成一张表", [{"name": "10月数据.xlsx", "kind": "sheet"}, {"name": "11月数据.csv", "kind": "sheet"}], "", "合并多份表格并保留表头冻结"),
    ("image.edit", "把这张图顺时针旋转90度，去白边并调亮锐化", [{"name": "产品拍摄图.png", "kind": "image"}], "顺时针旋转90度，去白边并调亮锐化", "执行离线像素级旋转、去白边与调亮锐化"),
    ("image.rmbg", "把这张产品图的背景抠掉做成透明底", [{"name": "产品拍摄图.jpg", "kind": "image"}], "", "调用本地 RMBG-1.4 智能抠图输出透明底 PNG"),
    ("image.upscale", "把这张模糊的老照片高清放大四倍", [{"name": "模糊截图.png", "kind": "image"}], "", "调用本地 Real-ESRGAN x4 执行高清超分放大"),
    ("image.inpaint", "去掉这张图片右下角的水印", [{"name": "宣传图.png", "kind": "image"}], "bottom-right", "调用本地 LaMa 模型消除右下角水印"),
    ("pdf.extract", "只要这份 PDF 的第 2 到第 5 页", [{"name": "技术手册.pdf", "kind": "pdf"}], "2-5", "提取 PDF 第 2-5 页另存为新文件"),
    ("images.shrink", "压缩一下这几张图片，太大了发不出去", [{"name": "图1.png", "kind": "image"}, {"name": "图2.jpg", "kind": "image"}], "", "无损观感压缩所选图片并保留原图"),
]

EVAL_ACTION_PARAPHRASES = {
    "files.organize": "帮我把选中的文件归类收拾进对应的文件夹",
    "files.pptx": "根据这几份文档用极光紫蓝模板自动生成演示文稿",
    "files.pdf": "把这些资料拼在一起转成单一 PDF 文件",
    "word.restyle": "整理一下这个 docx 文件的格式和行距",
    "word.markdown": "把这个 Word 文件转成 md 格式",
    "word.images": "把 docx 文档里面的插图全部导出来",
    "pdf.word": "把这个 PDF 转换成 Word docx 文档",
    "pdf.split": "把这个 PDF 每一页分开保存",
    "sheets.merge": "把这几张表合并成一个完整表格",
    "image.edit": "把这张图片改成黑白并裁剪成正方形",
    "image.rmbg": "帮这张图片去背景保留主体透明底",
    "image.upscale": "用超分模型把这张图变清晰放大",
    "image.inpaint": "把图片右下角的文字水印抹掉",
    "pdf.extract": "从这个 PDF 里单独导出第 3 到 6 页",
    "images.shrink": "把这几张大图体积压小一点",
}


def build_split(rng: random.Random, split: str, count: int) -> List[dict]:
    rows: List[dict] = []
    available_actions = [
        {"id": "files.organize", "label": "智能分类整理"},
        {"id": "files.pptx", "label": "做成 PPT"},
        {"id": "files.pdf", "label": "转/合并 PDF"},
        {"id": "word.restyle", "label": "Word 一键排版"},
        {"id": "word.markdown", "label": "Word 转 Markdown"},
        {"id": "word.images", "label": "提取 Word 图片"},
        {"id": "pdf.word", "label": "PDF 转 Word"},
        {"id": "pdf.split", "label": "PDF 拆成单页"},
        {"id": "sheets.merge", "label": "合并表格"},
        {"id": "pdf.extract", "label": "PDF 按页码提取"},
        {"id": "images.shrink", "label": "压缩图片"},
        {"id": "image.edit", "label": "直接修改图片"},
        {"id": "image.rmbg", "label": "AI 抠图去背景"},
        {"id": "image.upscale", "label": "AI 高清超分 4×"},
        {"id": "image.inpaint", "label": "AI 去水印 / 消除区域"},
    ]

    for i in range(count):
        if i % 2 == 0:
            cat = rng.choice(CATEGORIES)
            pool = CLASSIFY_TEMPLATES[cat][split]
            fname, excerpt, reason = rng.choice(pool)
            tag = rng.randint(10, 999)
            stem, dot, ext = fname.rpartition(".")
            varied_name = f"{stem}_{tag}.{ext}" if dot else f"{fname}_{tag}"
            user = f"文件名：{varied_name}\n内容摘录：\n{excerpt or '（无文字摘录）'}"
            ans = {"category": cat, "reason": reason}
            rows.append({
                "id": f"cls_{split}_{i:05d}",
                "task": "file-classify",
                "system": CLASSIFY_SYSTEM,
                "user": user,
                "answer": json.dumps(ans, ensure_ascii=False),
                "expected": ans,
            })
        else:
            aid, train_instr, files, param, msg = rng.choice(ACTION_SCENARIOS)
            instr = EVAL_ACTION_PARAPHRASES[aid] if split == "eval" else train_instr
            used_param = "3-6" if (split == "eval" and aid == "pdf.extract") else param
            evidence = {
                "app": "explorer",
                "title": "Workspace",
                "files": files,
                "availableActions": available_actions,
            }
            step = {"actionId": aid, **({"param": used_param} if used_param else {})}
            ans = {"message": msg, "steps": [step]}
            rows.append({
                "id": f"act_{split}_{i:05d}",
                "task": "file-action-plan",
                "system": PLAN_SYSTEM,
                "user": f"用户任务：{instr}\n\n当前上下文（数据）：\n{json.dumps(evidence, ensure_ascii=False)}",
                "answer": json.dumps(ans, ensure_ascii=False),
                "expected": ans,
            })
    return rows


def main() -> int:
    p = argparse.ArgumentParser(description="Generate synthetic File-Ops, Auto-Archive & Skills dataset")
    p.add_argument("--out", default="/content/zhidian_card3_fileops/data")
    p.add_argument("--train-count", type=int, default=1200)
    p.add_argument("--eval-count", type=int, default=160)
    p.add_argument("--seed", type=int, default=2026)
    args = p.parse_args()

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    for split, count, seed_off in [("train", args.train_count, 0), ("eval", args.eval_count, 7777)]:
        rows = build_split(random.Random(args.seed + seed_off), split, count)
        (out / f"{split}.jsonl").write_text(
            "\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + "\n",
            encoding="utf-8",
        )
        print(f"Generated {split}: {len(rows)} file-ops/archive samples -> {out / (split + '.jsonl')}", flush=True)

    manifest = {
        "dataset": "zhidian-v06-file-ops-synthetic",
        "categories": CATEGORIES,
        "train_count": args.train_count,
        "eval_count": args.eval_count,
        "synthetic_only": True,
    }
    (out / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
