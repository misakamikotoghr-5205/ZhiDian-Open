#!/usr/bin/env python3
"""Colab Card 2 — Synthetic Multi-Window Layered Desktop & Computer-Use Dataset Generator.

Renders realistic multi-window layered Windows desktop screenshots with PIL (100% synthetic,
fictional app titles & numbers, zero real user/company info) and outputs paired JSONL records
matching ZhiDian v0.6's `COMPUTER_USE_PROMPT` and normalized [0..1000] coordinate contract.

Usage:
    python3 train/v06-colab/gen_computer_use_data.py --out /tmp/cu_data --train-count 800 --eval-count 100
"""
from __future__ import annotations

import argparse
import json
import random
from pathlib import Path
from typing import Dict, List, Tuple

from PIL import Image, ImageDraw


SYSTEM_PROMPT = (
    "你是桌面图层进程交互智能体（ZhiDian Computer Use v0.6）。\n"
    "你会收到已由操作系统确认的目标进程信息（app、pid、title、窗口矩形、可选 UIA 控件列表）以及当前目标任务。\n"
    "规则：\n"
    "1. 只能操作当前已确认的目标进程，绝不编造外部路径或命令行。\n"
    "2. 若 controls 中存在匹配的 UIA 控件，优先使用 uia_invoke / uia_setvalue / uia_scroll；否则使用 mouse_click / mouse_double_click / mouse_right_click / mouse_drag / mouse_scroll / key_type / key_hotkey。\n"
    "3. 鼠标坐标使用目标窗口归一化坐标 [0..1000, 0..1000]（左上 [0,0]，右下 [1000,1000]），系统会自动映射到真实屏幕像素并检查边界。\n"
    "4. 仅输出单行严格 JSON，不要 Markdown 围栏：\n"
    '{"kind":"mouse_click|mouse_double_click|mouse_right_click|mouse_drag|mouse_scroll|key_type|key_hotkey|uia_invoke|uia_setvalue|uia_scroll|done","x":500,"y":500,"toX":500,"toY":500,"delta":-360,"text":"","keys":"Ctrl+S","controlId":"","direction":"down","reason":"简短中文说明","done":false}'
)

APPS = [
    ("EXCEL.EXE", "Q3_Budget_Sheet.xlsx - Excel", (22, 128, 72)),
    ("WINWORD.EXE", "Draft_Proposal_v2.docx - Word", (37, 99, 235)),
    ("explorer.exe", "Project_Assets - File Explorer", (202, 138, 4)),
    ("msedge.exe", "Portal Dashboard - Edge", (14, 116, 144)),
    ("PDFViewer.exe", "Sample_Report_2026.pdf - Viewer", (185, 28, 28)),
    ("Code.exe", "workspace - Code Editor", (79, 70, 229)),
]

BUTTON_LABELS = [
    ("Save", "保存", "Ctrl+S"),
    ("Export PDF", "导出 PDF", "Ctrl+E"),
    ("Filter", "筛选异常行", "Ctrl+Shift+L"),
    ("Confirm", "确认提交", "Enter"),
    ("Cancel", "取消", "Esc"),
    ("Refresh", "刷新视图", "F5"),
    ("Share", "生成分享链接", "Ctrl+Shift+S"),
    ("Organize", "按类型整理", "Ctrl+O"),
]

SEARCH_TERMS = ["Q3 budget", "invoice 2026", "summary", "milestone", "audit log", "report draft"]


def render_layered_scene(
    rng: random.Random,
    width: int = 960,
    height: int = 540,
) -> Tuple[Image.Image, dict, List[dict], dict]:
    """Render a 2-to-3 layered desktop scene with synthetic buttons, inputs, and an active target window."""
    img = Image.new("RGB", (width, height), (235, 240, 248))
    draw = ImageDraw.Draw(img)

    # Subtle desktop wallpaper grid
    for gx in range(0, width, 60):
        draw.line([(gx, 0), (gx, height)], fill=(224, 232, 244), width=1)
    for gy in range(0, height, 60):
        draw.line([(0, gy), (width, gy)], fill=(224, 232, 244), width=1)

    # Background decoy window (layer #2)
    bg_app, bg_title, bg_color = rng.choice(APPS)
    bx, by = rng.randint(12, 80), rng.randint(16, 60)
    bw, bh = rng.randint(520, 680), rng.randint(340, 420)
    draw.rectangle([bx, by, bx + bw, by + bh], fill=(248, 250, 252), outline=(180, 192, 210), width=2)
    draw.rectangle([bx, by, bx + bw, by + 30], fill=bg_color)
    draw.text((bx + 10, by + 8), bg_title, fill=(255, 255, 255))

    # Primary target window (layer #1)
    app, title, accent = rng.choice(APPS)
    wx = rng.randint(90, 260)
    wy = rng.randint(45, 110)
    ww = rng.randint(540, 660)
    wh = rng.randint(330, 400)
    pid = rng.randint(1200, 18000)

    draw.rectangle([wx + 4, wy + 6, wx + ww + 4, wy + wh + 6], fill=(195, 206, 222))
    draw.rectangle([wx, wy, wx + ww, wy + wh], fill=(255, 255, 255), outline=(100, 116, 139), width=2)
    draw.rectangle([wx, wy, wx + ww, wy + 34], fill=accent)
    draw.text((wx + 12, wy + 10), f"{app} | {title}", fill=(255, 255, 255))

    # Toolbar buttons inside primary window
    chosen_btns = rng.sample(BUTTON_LABELS, k=4)
    controls: List[dict] = []
    cx = wx + 18
    cy = wy + 50
    for idx, (en, zh, hk) in enumerate(chosen_btns):
        bw_btn = 112
        bh_btn = 32
        fill = accent if idx == 0 else (241, 245, 249)
        fg = (255, 255, 255) if idx == 0 else (30, 41, 59)
        draw.rectangle([cx, cy, cx + bw_btn, cy + bh_btn], fill=fill, outline=(148, 163, 184), width=1)
        draw.text((cx + 10, cy + 9), en, fill=fg)
        controls.append({
            "id": f"c{idx + 1}",
            "name": en,
            "zh": zh,
            "hotkey": hk,
            "role": "ControlType.Button",
            "actions": ["invoke", "focus"],
            "bounds": {"x": cx, "y": cy, "w": bw_btn, "h": bh_btn},
        })
        cx += bw_btn + 12

    # Search / text input field
    ix, iy, iw, ih = wx + 18, wy + 102, ww - 36, 34
    draw.rectangle([ix, iy, ix + iw, iy + ih], fill=(248, 250, 252), outline=(148, 163, 184), width=1)
    draw.text((ix + 10, iy + 10), "Search or enter value...", fill=(148, 163, 184))
    controls.append({
        "id": "c5",
        "name": "SearchInput",
        "zh": "搜索输入框",
        "role": "ControlType.Edit",
        "actions": ["setvalue", "focus"],
        "bounds": {"x": ix, "y": iy, "w": iw, "h": ih},
    })

    # Table rows area (for scroll / double-click / right-click)
    tx, ty, tw, th = wx + 18, wy + 154, ww - 36, wh - 174
    draw.rectangle([tx, ty, tx + tw, ty + th], fill=(252, 253, 255), outline=(203, 213, 225), width=1)
    row_h = 28
    for r in range(min(5, th // row_h)):
        ry = ty + r * row_h
        row_fill = (254, 242, 242) if r == 2 else ((248, 250, 252) if r % 2 else (255, 255, 255))
        draw.rectangle([tx + 1, ry + 1, tx + tw - 1, ry + row_h - 1], fill=row_fill)
        label = f"Row {r + 1}   Item-{(r + 1) * 104}   {'+18.4% ALERT' if r == 2 else 'OK'}"
        draw.text((tx + 10, ry + 8), label, fill=(185, 28, 28) if r == 2 else (51, 65, 85))

    win_meta = {
        "app": app,
        "pid": pid,
        "title": title,
        "layerIndex": 0,
        "windowBounds": {"x": wx, "y": wy, "w": ww, "h": wh},
        "relativeBox": {"x": 0, "y": 0, "w": ww, "h": wh},
    }
    table_meta = {"x": tx, "y": ty, "w": tw, "h": th, "alertRowY": ty + 2 * row_h + row_h // 2}
    return img, win_meta, controls, table_meta


def to_norm(px: float, py: float, wb: dict) -> Tuple[int, int]:
    nx = max(0, min(1000, round(((px - wb["x"]) / max(1, wb["w"] - 1)) * 1000)))
    ny = max(0, min(1000, round(((py - wb["y"]) / max(1, wb["h"] - 1)) * 1000)))
    return nx, ny


def make_example(rng: random.Random, idx: int, split: str, img_dir: Path) -> dict:
    img, win, controls, table = render_layered_scene(rng)
    wb = win["windowBounds"]
    crop = img.crop((wb["x"], wb["y"], wb["x"] + wb["w"], wb["y"] + wb["h"]))
    rel_img = f"images/{split}_{idx:05d}.png"
    out_img = img_dir / f"{split}_{idx:05d}.png"
    out_img.parent.mkdir(parents=True, exist_ok=True)
    crop.save(out_img)

    # Pick diverse Computer Use task archetypes
    task_kind = rng.choice([
        "uia_invoke",
        "mouse_click",
        "mouse_double_click",
        "mouse_right_click",
        "uia_setvalue",
        "mouse_scroll",
        "key_hotkey",
        "done",
    ])

    include_uia = task_kind in ("uia_invoke", "uia_setvalue") or rng.random() < 0.4
    exposed_controls = (
        [{"id": c["id"], "name": c["name"], "role": c["role"], "actions": c["actions"], "bounds": c["bounds"]} for c in controls]
        if include_uia else []
    )

    if task_kind == "uia_invoke":
        btn = rng.choice(controls[:4])
        instruction = f"在当前 {win['app']} 窗口中点击「{btn['zh']} ({btn['name']})」按钮"
        answer = {
            "kind": "uia_invoke",
            "controlId": btn["id"],
            "reason": f"通过 UIA 触发「{btn['zh']}」按钮",
            "done": False,
        }
    elif task_kind == "uia_setvalue":
        edit = controls[4]
        term = rng.choice(SEARCH_TERMS)
        instruction = f"在搜索输入框里填入「{term}」"
        answer = {
            "kind": "uia_setvalue",
            "controlId": edit["id"],
            "text": term,
            "reason": f"通过 UIA 向输入框填入 {term}",
            "done": False,
        }
    elif task_kind == "mouse_click":
        btn = rng.choice(controls[:4])
        b = btn["bounds"]
        nx, ny = to_norm(b["x"] + b["w"] / 2, b["y"] + b["h"] / 2, wb)
        exposed_controls = []  # Force visual coordinate SendInput fallback
        instruction = f"点击工具栏里的「{btn['zh']} ({btn['name']})」按钮"
        answer = {
            "kind": "mouse_click",
            "x": nx,
            "y": ny,
            "reason": f"点击「{btn['zh']}」按钮中心位置",
            "done": False,
        }
    elif task_kind == "mouse_double_click":
        nx, ny = to_norm(table["x"] + table["w"] * 0.4, table["alertRowY"], wb)
        exposed_controls = []
        instruction = "双击表格里标红的异常数据行以进入编辑"
        answer = {
            "kind": "mouse_double_click",
            "x": nx,
            "y": ny,
            "reason": "双击标红异常行进入编辑状态",
            "done": False,
        }
    elif task_kind == "mouse_right_click":
        nx, ny = to_norm(table["x"] + table["w"] * 0.35, table["alertRowY"], wb)
        exposed_controls = []
        instruction = "右键点击标红异常行打开快捷菜单"
        answer = {
            "kind": "mouse_right_click",
            "x": nx,
            "y": ny,
            "reason": "在标红异常行打开右键菜单",
            "done": False,
        }
    elif task_kind == "mouse_scroll":
        nx, ny = to_norm(table["x"] + table["w"] / 2, table["y"] + table["h"] / 2, wb)
        down = rng.random() < 0.7
        instruction = "向下滚动表格区域查看更多数据" if down else "向上滚动表格回到顶部"
        answer = {
            "kind": "mouse_scroll",
            "x": nx,
            "y": ny,
            "delta": -360 if down else 360,
            "reason": "在表格区域内滚动列表",
            "done": False,
        }
    elif task_kind == "key_hotkey":
        btn = rng.choice(controls[:4])
        instruction = f"用快捷键执行「{btn['zh']}」操作"
        answer = {
            "kind": "key_hotkey",
            "keys": btn["hotkey"],
            "reason": f"发送快捷键 {btn['hotkey']} 完成{btn['zh']}",
            "done": False,
        }
    else:
        instruction = "确认目标数据已刷新完毕，如已完成请结束交互"
        answer = {
            "kind": "done",
            "reason": "当前窗口状态已满足要求，结束本轮交互",
            "done": True,
        }

    ctx_payload = json.dumps({"process": win, "controls": exposed_controls}, ensure_ascii=False)
    user_text = f"目标任务：{instruction}\n\n目标进程上下文：\n{ctx_payload}"
    return {
        "id": f"cu_{split}_{idx:05d}",
        "task": "computer-use",
        "image": rel_img,
        "system": SYSTEM_PROMPT,
        "user": user_text,
        "answer": json.dumps(answer, ensure_ascii=False),
        "expected": answer,
    }


def main() -> int:
    p = argparse.ArgumentParser(description="Generate synthetic Computer Use & Layer Grounding dataset")
    p.add_argument("--out", default="/content/zhidian_card2_cu/data")
    p.add_argument("--train-count", type=int, default=800)
    p.add_argument("--eval-count", type=int, default=120)
    p.add_argument("--seed", type=int, default=2026)
    args = p.parse_args()

    out = Path(args.out)
    img_dir = out / "images"
    out.mkdir(parents=True, exist_ok=True)

    rng_train = random.Random(args.seed)
    rng_eval = random.Random(args.seed + 9999)

    for split, count, rng in [("train", args.train_count, rng_train), ("eval", args.eval_count, rng_eval)]:
        rows = [make_example(rng, i, split, img_dir) for i in range(count)]
        (out / f"{split}.jsonl").write_text(
            "\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + "\n",
            encoding="utf-8",
        )
        print(f"Generated {split}: {len(rows)} multimodal Computer Use samples -> {out / (split + '.jsonl')}", flush=True)

    manifest = {
        "dataset": "zhidian-v06-computer-use-synthetic",
        "train_count": args.train_count,
        "eval_count": args.eval_count,
        "seed": args.seed,
        "synthetic_only": True,
    }
    (out / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
