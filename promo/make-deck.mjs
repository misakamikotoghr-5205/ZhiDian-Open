// Builds the presentation: promo/zhidian-deck.pptx (16:9, 13 slides, Chinese, with speaker notes).
// Text, tables and the chart are native PowerPoint objects, so everything can be edited; the
// screenshots are frames of the real footage in promo/assets/shots/.
//
//   node promo/make-deck.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PptxGenJS from 'pptxgenjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const Pptx = PptxGenJS.default ?? PptxGenJS;
const pptx = new Pptx();
pptx.layout = 'LAYOUT_WIDE'; // 13.33 x 7.5 in
pptx.title = '指点 · 智能指针';
pptx.author = '指点';
pptx.company = '';

const W = 13.333, H = 7.5;
const FONT = 'Microsoft YaHei';
const C = { bg: '0B0C10', panel: '14151C', line: '2A2C38', text: 'F2F3F7', soft: 'D9DCEA', dim: '9AA0B4', me: '7CFFB2', ai: 'B49CFF', warn: 'FFCF6B', bad: 'FF7A85', ink: '06281A' };
const asset = (name) => path.join(here, 'assets', name);

pptx.defineSlideMaster({
  title: 'DARK',
  background: { color: C.bg },
  objects: [{ rect: { x: 0, y: 0, w: W, h: 0.06, fill: { color: C.me } } }],
  slideNumber: { x: W - 0.9, y: H - 0.45, w: 0.6, h: 0.3, fontSize: 10, color: C.dim, fontFace: FONT, align: 'right' },
});

const T = (slide, text, o) => slide.addText(text, { fontFace: FONT, color: C.text, valign: 'top', margin: 0, ...o });
const run = (text, options = {}) => ({ text, options });

/** The corner badge: a letter and the part's name. */
function badge(slide, letter, name, en, color = C.me) {
  slide.addShape(pptx.ShapeType.roundRect, { x: 0.6, y: 0.45, w: 0.62, h: 0.62, fill: { color }, line: { color, width: 0 }, rectRadius: 0.12 });
  T(slide, letter, { x: 0.6, y: 0.45, w: 0.62, h: 0.62, fontSize: 28, bold: true, color: color === C.ai ? '1A1240' : C.ink, align: 'center', valign: 'middle' });
  T(slide, [run(name, { fontSize: 18, bold: true, breakLine: true }), run(en, { fontSize: 10, color: C.dim, charSpacing: 2 })], { x: 1.36, y: 0.45, w: 3, h: 0.62, valign: 'middle' });
}
const title = (slide, runs, o = {}) => T(slide, runs, { x: 0.6, y: 1.3, w: W - 1.2, h: 0.9, fontSize: 34, bold: true, valign: 'middle', ...o });
function card(slide, x, y, w, h, o = {}) {
  slide.addShape(pptx.ShapeType.roundRect, { x, y, w, h, fill: { color: o.fill ?? C.panel }, line: { color: o.line ?? C.line, width: 0.75 }, rectRadius: 0.14 });
}
function pill(slide, text, x, y, w, color = C.bad) {
  slide.addShape(pptx.ShapeType.roundRect, { x, y, w, h: 0.5, fill: { color: C.panel }, line: { color, width: 1 }, rectRadius: 0.25 });
  T(slide, text, { x, y, w, h: 0.5, fontSize: 15, align: 'center', valign: 'middle', color: C.soft });
}
/** A screenshot with a thin frame; the picture keeps its proportions inside the box. */
function shot(slide, file, x, y, w, h) {
  slide.addShape(pptx.ShapeType.rect, { x: x - 0.03, y: y - 0.03, w: w + 0.06, h: h + 0.06, fill: { color: '111111' }, line: { color: '3A3D4C', width: 0.75 } });
  slide.addImage({ path: asset(file), x, y, w, h });
}
const cell = (text, o = {}) => ({ text, options: { fontFace: FONT, fontSize: 13, color: C.soft, valign: 'middle', fill: { color: C.panel }, ...o } });
const tableOpts = (o) => ({ border: { type: 'solid', color: C.line, pt: 0.75 }, margin: [0.07, 0.12, 0.07, 0.12], ...o });
const add = (master = 'DARK') => pptx.addSlide({ masterName: master });

// ---------------------------------------------------------------- 1 · cover
{
  const s = add();
  s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 0.28, h: H, fill: { color: C.me }, line: { color: C.me, width: 0 } });
  T(s, '一个关于鼠标指针的开源项目', { x: 1.0, y: 1.5, w: 9, h: 0.4, fontSize: 16, color: C.dim, charSpacing: 3 });
  T(s, [run('指点', { color: C.me }), run(' · 智能指针')], { x: 1.0, y: 2.1, w: 11, h: 1.2, fontSize: 66, bold: true, valign: 'middle' });
  T(s, '让所有人都能用上更简单的 AI', { x: 1.0, y: 3.5, w: 11, h: 0.8, fontSize: 34, bold: true, valign: 'middle' });
  T(s, '指一下，问一句；选中了，点一下。模型和工具都跑在你自己的电脑上。', { x: 1.0, y: 4.5, w: 11, h: 0.5, fontSize: 18, color: C.soft });
  T(s, '开源 · Apache-2.0　github.com/misakamikotoghr-5205/ZhiDian-Open', { x: 1.0, y: 6.5, w: 11, h: 0.4, fontSize: 13, color: C.dim });
  s.addNotes('大家好。这个项目叫"指点"：指，是指着问；点，是选中了点一下。我们想做的事情只有一句话——让所有人都能用上更简单的 AI。接下来我按需求、方法、收益、竞争四个角度讲为什么要做它。');
}

// ---------------------------------------------------------------- 2 · the problem in one picture
{
  const s = add();
  T(s, [run('AI 已经很聪明了。', { breakLine: true }), run('但对大多数人来说，', { color: C.me }), run('它还是太难用。')], { x: 0.9, y: 1.2, w: 11.5, h: 2.6, fontSize: 48, bold: true, valign: 'middle', lineSpacingMultiple: 1.15 });
  T(s, '想问屏幕上的一个东西，今天要这样做：', { x: 0.9, y: 4.3, w: 11, h: 0.4, fontSize: 16, color: C.dim });
  const steps = ['截图', '切到聊天窗口', '粘贴', '琢磨提示词', '等回答', '再切回来'];
  let x = 0.9;
  steps.forEach((label, i) => {
    const w = 0.5 + label.length * 0.26;
    pill(s, label, x, 4.95, w);
    x += w;
    if (i < steps.length - 1) {
      T(s, '→', { x, y: 4.95, w: 0.45, h: 0.5, fontSize: 16, color: C.dim, align: 'center', valign: 'middle' });
      x += 0.45;
    }
  });
  s.addNotes('AI 已经很聪明了，但对大多数人来说它还是太难用。想问屏幕上的一个东西，你得截图、切到聊天窗口、粘贴、琢磨提示词怎么写、等回答、再切回来。六步。');
}

// ---------------------------------------------------------------- 3 · N
{
  const s = add();
  badge(s, 'N', '需求', 'NEED');
  title(s, [run('难的不是 AI，是'), run('用上', { color: C.me }), run(' AI 的那几步')]);
  const pains = [
    ['要会写提示词', '说不清楚，就得不到好答案。会用的人越用越顺，不会的人被挡在门外。', ''],
    ['要联网，要上传', '屏幕上的合同、报表、聊天记录，要先发到别人的服务器上。', ''],
    ['要新电脑', 'Windows 自带的同类功能要求 Copilot+ PC：40 TOPS 的 NPU、16 GB 内存。', '来源：Microsoft 支持文档 · Click to Do'],
  ];
  pains.forEach(([head, body, src], i) => {
    const x = 0.6 + i * 4.11;
    card(s, x, 2.5, 3.9, 2.5);
    T(s, head, { x: x + 0.3, y: 2.72, w: 3.3, h: 0.5, fontSize: 22, bold: true, color: C.warn });
    T(s, body, { x: x + 0.3, y: 3.32, w: 3.3, h: 1.2, fontSize: 15, color: C.soft, lineSpacingMultiple: 1.25 });
    if (src) T(s, src, { x: x + 0.3, y: 4.55, w: 3.3, h: 0.3, fontSize: 10, color: C.dim });
  });
  T(s, [run('而办公室里最常见的需求其实很朴素：', { breakLine: true }), run('“把这几个文件合成一个 PDF”　“这段话帮我排一下版”', { color: C.me })], { x: 0.6, y: 5.4, w: W - 1.2, h: 1.3, fontSize: 24, bold: true, lineSpacingMultiple: 1.3 });
  s.addNotes('难的不是 AI 本身，是用上它的那几步。第一，你得会写提示词。第二，你得联网，把屏幕上的东西传出去。第三，系统自带的同类功能还要你先买一台带 NPU 的新电脑——微软的 Click to Do 要求 40 TOPS 的 NPU 和 16 GB 内存。可办公室里最常见的需求很朴素：把这几个文件合成一个 PDF，这段话帮我排一下版。这些事需要的不是一个会聊天的模型，而是一个不用学就会用的入口。');
}

// ---------------------------------------------------------------- 4 · A overview
{
  const s = add();
  badge(s, 'A', '方法', 'APPROACH', C.ai);
  title(s, [run('把 AI 装进每个人都会用的东西：'), run('鼠标指针', { color: C.me })]);
  const halves = [
    ['指着问', C.me, '按热键，鼠标停在哪，对话框就出现在哪。', '右键固定，左键点一个选项或者直接打字。', 'AI 用它自己的光标在屏幕上指出“就是这里”。'],
    ['选中就办', C.ai, '选中文件或文字，鼠标旁边就列出能做的事。', '合并 PDF、做成 PPT、Word 一键排版、转格式、自动排版……', '点一下就做完，结果放在原文件旁边，原文件不动。'],
  ];
  halves.forEach(([head, color, a, b, c], i) => {
    const x = 0.6 + i * 6.17;
    card(s, x, 2.5, 5.96, 3.6, { line: color });
    T(s, head, { x: x + 0.4, y: 2.75, w: 5, h: 0.7, fontSize: 32, bold: true, color });
    T(s, [a, b, c].map((line) => run(line, { bullet: true, breakLine: true })), { x: x + 0.4, y: 3.6, w: 5.2, h: 2.3, fontSize: 17, color: C.soft, paraSpaceAfter: 10, lineSpacingMultiple: 1.2 });
  });
  T(s, '底下：0.8B 的本地视觉模型 + 自己训练的 LoRA 指针适配器 · 纯 CPU · 离线 · 不装任何原生模块', { x: 0.6, y: 6.4, w: W - 1.2, h: 0.4, fontSize: 14, color: C.dim });
  s.addNotes('所以我们把 AI 装进了每个人都会用的东西——鼠标指针。它做两件事。第一件，指着问：鼠标停在哪就问哪，AI 再用它自己的光标指回来。第二件，选中就办：选中文件或文字，旁边就列出能做的事，点一下就做完。');
}

// ---------------------------------------------------------------- 5 · A: point and ask
{
  const s = add();
  badge(s, 'A', '方法 · 指着问', 'POINT AND ASK', C.ai);
  shot(s, 'shots/ask-answer.jpg', 0.6, 1.35, 7.7, 4.805);
  T(s, '真实界面录屏。回答、坐标和耗时取自 CI 上真实模型的运行记录（4 核 CPU，无显卡），界面上标着“回放”。', { x: 0.6, y: 6.3, w: 7.7, h: 0.5, fontSize: 10, color: C.dim });
  const steps = [['停住', '对话框自己出现在指着的内容旁边'], ['右键', '固定它。要读入的只有框住的这一小块'], ['左键 / 打字', '点一个选项，或者直接问'], ['AI 光标', '回答的同时指回屏幕：就是这一格']];
  steps.forEach(([k, v], i) => {
    const y = 1.45 + i * 1.2;
    s.addShape(pptx.ShapeType.roundRect, { x: 8.7, y, w: 1.55, h: 0.55, fill: { color: i === 3 ? '2A2247' : '143326' }, line: { color: i === 3 ? C.ai : C.me, width: 1 }, rectRadius: 0.12 });
    T(s, k, { x: 8.7, y, w: 1.55, h: 0.55, fontSize: 16, bold: true, color: i === 3 ? C.ai : C.me, align: 'center', valign: 'middle' });
    T(s, v, { x: 10.4, y: y - 0.05, w: 2.5, h: 0.9, fontSize: 14, color: C.soft, valign: 'middle', lineSpacingMultiple: 1.2 });
  });
  T(s, '可以连着右键固定两样东西，问“哪个更便宜”；回答之后接着打字就是追问。', { x: 8.7, y: 6.25, w: 4.2, h: 0.6, fontSize: 12, color: C.dim, lineSpacingMultiple: 1.2 });
  s.addNotes('这是真实界面。按下热键，鼠标停住，对话框自己出现。右键把它固定——要读入的只有框住的这一小块。打字，或者左键点一个选项。回答出来的同时，紫色的 AI 光标飞到屏幕上它说的那个位置：第二季度，1,902，就是这一格。说明一下：做这段录屏的机器跑不了模型，所以回答是回放，内容和耗时来自 CI 上一台没有显卡的 4 核电脑的真实运行记录。');
}

// ---------------------------------------------------------------- 6 · A: select and do
{
  const s = add();
  badge(s, 'A', '方法 · 选中就办', 'SELECT AND DO', C.ai);
  shot(s, 'shots/act-done.jpg', 0.6, 1.35, 6.2, 3.869);
  T(s, '真实界面录屏，不经过模型。Linux 上录制，文件夹是示意界面；Windows 上由读取资源管理器的助手读出选中项（已在 CI 验证）。', { x: 0.6, y: 5.35, w: 6.2, h: 0.6, fontSize: 10, color: C.dim, lineSpacingMultiple: 1.2 });
  const rows = [
    [cell('选中了什么', { bold: true, color: C.dim, fontSize: 11 }), cell('面板上能点的（共 33 个动作）', { bold: true, color: C.dim, fontSize: 11 })],
    [cell('一段文字'), cell('自动排版 · 解释 · 翻译 · 数字求和 · 字数统计 · 润色')],
    [cell('几个文件'), cell('合并成 PDF · 做成 PPT · 打包成 ZIP · 文件名清单')],
    [cell('一个 Word'), cell('转成 PDF · 一键排版 · 字数统计 · 做成 PPT · 转 Markdown · 导出图片')],
    [cell('一个 PDF'), cell('转成 Word · 拆成单页 · 每页存成图片 · 做成 PPT · 提取文字 · 加页码')],
    [cell('图片'), cell('转成 PDF · 压缩 · 拼成长图 · 识别文字 · 转 JPG / PNG')],
    [cell('表格'), cell('CSV ↔ Excel · 复制为 Markdown 表格 · 合并成一个 Excel')],
  ];
  s.addTable(rows, tableOpts({ x: 7.1, y: 1.35, w: 5.65, colW: [1.25, 4.4], fontSize: 12 }));
  T(s, [run('结果永远是新文件或者剪贴板，'), run('原文件一个字节都不动', { color: C.me, bold: true }), run('。')], { x: 0.6, y: 6.2, w: W - 1.2, h: 0.5, fontSize: 18 });
  s.addNotes('另一半不用热键。选中一段文字，面板出现在鼠标旁；点"自动排版"，粘贴，空格、标点、断行都理顺了，一个字没改。选中几个文件，点"合并成 PDF"，新文件出现在原文件旁边；再点"做成 PPT"。一共 33 个这样的动作，覆盖文字、Word、PDF、图片和表格。它们的共同点是：结果永远是新文件或剪贴板，原文件一个字节都不动。');
}

// ---------------------------------------------------------------- 7 · A: real output
{
  const s = add();
  badge(s, 'A', '方法 · 真实产出', 'WHAT IT MAKES', C.ai);
  T(s, [run('Word 一键排版　'), run('左：原文件　右：排版后（文字逐字相同）', { fontSize: 12, color: C.dim, bold: false })], { x: 0.6, y: 1.35, w: 6, h: 0.4, fontSize: 18, bold: true });
  s.addShape(pptx.ShapeType.rect, { x: 0.6, y: 1.85, w: 6.0, h: 4.25, fill: { color: 'FFFFFF' }, line: { color: C.line, width: 0.75 } });
  s.addImage({ path: asset('word-before.png'), x: 0.7, y: 1.92, w: 2.9, h: 4.1 });
  s.addImage({ path: asset('word-after.png'), x: 3.62, y: 1.92, w: 2.9, h: 4.1 });
  T(s, [run('几个文件 → 一份 PPT　'), run('PDF、图片一页一张，文档按标题分页', { fontSize: 12, color: C.dim, bold: false })], { x: 6.95, y: 1.35, w: 6, h: 0.4, fontSize: 18, bold: true });
  s.addImage({ path: asset('deck.png'), x: 6.95, y: 1.85, w: 5.78, h: 4.43 });
  T(s, [run('这些动作是'), run('确定的本地程序', { color: C.me, bold: true }), run('，不是让模型去猜。做了什么、哪里没做到，面板会如实告诉你。')], { x: 0.6, y: 6.45, w: W - 1.2, h: 0.5, fontSize: 17 });
  s.addNotes('这是它真实做出来的文件。左边是原来的 Word——字体、字号、颜色乱七八糟；右边是一键排版之后，宋体小四、1.5 倍行距、首行缩进、标题用黑体，文字逐字相同。右边这份 PPT 来自刚才选中的那几个文件。这些动作是确定的本地程序，不是让模型去猜，所以不会改错一个字。');
}

// ---------------------------------------------------------------- 8 · A: how it works
{
  const s = add();
  badge(s, 'A', '方法 · 它是怎么工作的', 'UNDER THE HOOD', C.ai);
  const box = (text, x, y, w, color = C.line, fill = C.panel, textColor = C.soft) => {
    s.addShape(pptx.ShapeType.roundRect, { x, y, w, h: 0.78, fill: { color: fill }, line: { color, width: 1 }, rectRadius: 0.12 });
    T(s, text, { x: x + 0.08, y, w: w - 0.16, h: 0.78, fontSize: 13, color: textColor, align: 'center', valign: 'middle', lineSpacingMultiple: 1.1 });
  };
  const arrow = (x, y, color = C.dim) => T(s, '→', { x, y, w: 0.38, h: 0.78, fontSize: 18, color, align: 'center', valign: 'middle' });
  T(s, '指着问', { x: 0.6, y: 1.45, w: 2, h: 0.4, fontSize: 18, bold: true, color: C.me });
  const top = [['热键', 1.0], ['截一帧屏幕\n（只此一次）', 1.75], ['本地吸附\n纯算法，不用模型', 1.95], ['右键固定为 @n\n只取这一小块', 1.9], ['本机 llama-server\n0.8B + LoRA', 2.0], ['回答 + 坐标\n→ AI 光标', 1.6]];
  let x = 0.6;
  top.forEach(([label, w], i) => {
    box(label, x, 1.95, w, i === 4 ? C.ai : i === 5 ? C.ai : C.me, i >= 4 ? '1D1836' : '10261C');
    x += w;
    if (i < top.length - 1) {
      arrow(x, 1.95);
      x += 0.38;
    }
  });
  T(s, '选中就办', { x: 0.6, y: 3.25, w: 2, h: 0.4, fontSize: 18, bold: true, color: C.ai });
  const bottom = [['选中文件 / 文字', 1.85], ['系统自带接口读出\n选中了什么', 2.3], ['面板列出\n适用的动作', 1.85], ['本机转换\npdf-lib · PptxGenJS · OOXML', 2.75], ['新文件 / 剪贴板', 1.8]];
  x = 0.6;
  bottom.forEach(([label, w], i) => {
    box(label, x, 3.75, w, C.line);
    x += w;
    if (i < bottom.length - 1) {
      arrow(x, 3.75);
      x += 0.38;
    }
  });
  const facts = [
    ['只看你指的那一块', '截屏只在按下热键的那一刻发生；交给模型的只有框住的那一小块。'],
    ['模型不出本机', 'llama.cpp 运行时只监听 127.0.0.1，每次启动随机密钥，启动参数带 --offline。'],
    ['内容变了它知道', '钉住时记下那块区域的签名；之后变了就标成“悬空”，不再往现在的屏幕上指。'],
  ];
  facts.forEach(([head, body], i) => {
    const fx = 0.6 + i * 4.11;
    card(s, fx, 5.0, 3.9, 1.75);
    T(s, head, { x: fx + 0.25, y: 5.15, w: 3.4, h: 0.4, fontSize: 16, bold: true, color: C.me });
    T(s, body, { x: fx + 0.25, y: 5.6, w: 3.4, h: 1.0, fontSize: 12, color: C.soft, lineSpacingMultiple: 1.25 });
  });
  s.addNotes('底下是这样的。指着问：热键触发，截一帧屏幕——只此一次；吸附是纯算法，不用模型；右键固定的那一小块交给本机的 llama-server，里面是 0.8B 的 Qwen 模型加上我们训练的 LoRA 适配器，它一趟给出回答和坐标，AI 光标飞过去。选中就办：用系统自带的接口读出选中了什么，面板列出适用的动作，转换在本机完成。整个过程没有一个字节离开这台电脑。');
}

// ---------------------------------------------------------------- 9 · B
{
  const s = add();
  badge(s, 'B', '收益', 'BENEFIT');
  title(s, '对用的人来说，这意味着');
  const stats = [
    ['0', '行提示词', '停住、右键、左键。\n会用鼠标，就会用它。', C.me],
    ['0', '字节上传', '截屏、模型、文件转换都在本机。\n断网照常用。', C.me],
    ['0.74', 'GB 模型', '运行时内存 1–2 GB，\n没有显卡的普通笔记本就能跑。', C.me],
    ['7', '秒 · 一趟给出回答和位置', '小模型原本要两趟、17–25 秒。\n靠的是我们训练的适配器。', C.ai],
    ['33', '个办公动作', '一次点击。\n原文件一个字节都不动。', C.me],
    ['3', '个系统', '每次提交都在 Windows / macOS / Linux\n上自动装模型、提问、转换文件。', C.me],
  ];
  stats.forEach(([num, unit, label, color], i) => {
    const x = 0.6 + (i % 3) * 4.11, y = 2.4 + Math.floor(i / 3) * 2.3;
    card(s, x, y, 3.9, 2.1);
    T(s, [run(num, { fontSize: 50, bold: true, color }), run(' ' + unit, { fontSize: 15, bold: true, color })], { x: x + 0.3, y: y + 0.12, w: 3.4, h: 0.95, valign: 'bottom' });
    T(s, label, { x: x + 0.3, y: y + 1.15, w: 3.4, h: 0.85, fontSize: 13, color: C.soft, lineSpacingMultiple: 1.25 });
  });
  T(s, '数字来源：CI 实测（4 核 CPU，Windows / Linux）、离线评测与自动化测试，见仓库 docs/benchmarks.md', { x: 0.6, y: 6.95, w: W - 2, h: 0.3, fontSize: 10, color: C.dim });
  s.addNotes('对用的人来说：零行提示词，会用鼠标就会用；零字节上传，断网照常用；模型不到 1 GB，普通笔记本就能跑。原来小模型要两趟、二十秒才能说出答案在哪，现在一趟、七秒。三十三个办公动作一次点击，原文件不动。每次提交，都在三个系统上自动实测。');
}

// ---------------------------------------------------------------- 10 · the adapter in numbers
{
  const s = add();
  badge(s, 'B', '收益 · 我们训练的 LoRA', 'THE POINTER ADAPTER');
  title(s, [run('和慢的办法一样准，'), run('时间是它的三分之一', { color: C.ai })], { fontSize: 30 });
  s.addChart(
    pptx.ChartType.bar,
    [
      { name: '原版 · 精确定位（两趟）', labels: ['Windows · 4 核', 'Linux · 4 核'], values: [24.8, 16.8] },
      { name: '带适配器（一趟）', labels: ['Windows · 4 核', 'Linux · 4 核'], values: [7.1, 6.6] },
    ],
    {
      x: 0.6, y: 2.3, w: 6.3, h: 4.1, barDir: 'col', barGapWidthPct: 60, chartColors: ['6B7280', 'B49CFF'],
      showLegend: true, legendPos: 'b', legendColor: 'D9DCEA', legendFontFace: FONT, legendFontSize: 11,
      catAxisLabelColor: 'D9DCEA', catAxisLabelFontFace: FONT, catAxisLabelFontSize: 11, valAxisLabelColor: '9AA0B4', valAxisLabelFontSize: 10,
      valGridLine: { color: '2A2C38', width: 0.5 }, catGridLine: { style: 'none' },
      showValue: true, dataLabelColor: 'F2F3F7', dataLabelFontSize: 11, dataLabelFormatCode: '0.0"秒"',
      showTitle: true, title: '每题耗时（秒，8 题的中位数）', titleColor: '9AA0B4', titleFontFace: FONT, titleFontSize: 12,
    },
  );
  const rows = [
    [cell('', { fontSize: 11 }), cell('每题耗时', { bold: true, color: C.dim, fontSize: 11 }), cell('8 题里指对', { bold: true, color: C.dim, fontSize: 11 })],
    [cell('原版 · 快速定位'), cell('8–10 秒'), cell('0', { color: C.bad, bold: true })],
    [cell('原版 · 精确定位'), cell('17–25 秒'), cell('4–5')],
    [cell('带适配器 · 一趟', { color: C.ai, bold: true }), cell('6.6–7.1 秒', { color: C.ai, bold: true }), cell('4–5', { color: C.ai, bold: true })],
  ];
  s.addTable(rows, tableOpts({ x: 7.2, y: 2.3, w: 5.55, colW: [2.35, 1.7, 1.5] }));
  card(s, 7.2, 4.45, 5.55, 1.95);
  T(s, [run('离线评测（各 120 条，点落在正确元素内）', { fontSize: 11, color: C.dim, breakLine: true }), run('没见过的界面类型　', { fontSize: 14, color: C.soft }), run('10% → 72.5%', { fontSize: 20, bold: true, color: C.ai, breakLine: true }), run('见过的类型　　　　', { fontSize: 14, color: C.soft }), run('5% → 94.2%', { fontSize: 20, bold: true, color: C.ai })], { x: 7.45, y: 4.6, w: 5.1, h: 1.7, lineSpacingMultiple: 1.25, valign: 'middle' });
  T(s, '同一台机器、同一次运行、同一组 8 题（CI 第 11、12 次运行）。它没有比“精确定位”更准，也会答错；训练数据是程序合成的界面。', { x: 0.6, y: 6.65, w: W - 2, h: 0.5, fontSize: 10, color: C.dim, lineSpacingMultiple: 1.2 });
  s.addNotes('这是我们自己训练的 LoRA 适配器的效果。小模型原生做不到回答的同时说出答案在哪：要么回答完再追问，快，但八道题一道都指不对；要么把截图放大单独再问一次，能指对一半，但要十七到二十五秒。加上适配器，一趟七秒，指对的题数和慢的办法一样。离线评测里，在训练中没见过的界面类型上，指对的比例从百分之十到百分之七十二点五。要说清楚的是：它没有比慢的办法更准，它也会答错。');
}

// ---------------------------------------------------------------- 11 · C
{
  const s = add();
  badge(s, 'C', '竞争', 'COMPETITION');
  title(s, '大厂也在做“AI 指针”，但都要你先换点什么', { fontSize: 30 });
  const us = { color: 'EAFFF3', bold: true, fill: { color: '10261C' } };
  const head = { bold: true, color: C.dim, fontSize: 12 };
  const rows = [
    [cell('', head), cell('Google Magic Pointer', head), cell('Windows Click to Do', head), cell('聊天框式 AI 助手', head), cell('指点', { ...us, color: C.me, fontSize: 14 })],
    [cell('需要的电脑', { color: C.dim }), cell('Googlebook'), cell('Copilot+ PC\n40 TOPS NPU · 16 GB 内存'), cell('不限，但要联网和账号'), cell('普通笔记本，纯 CPU', us)],
    [cell('内容去哪里', { color: C.dim }), cell('交给 Gemini（云端）'), cell('屏幕分析在本机；\n问 Copilot 时联网'), cell('上传到云端'), cell('不出本机', us)],
    [cell('怎么开口', { color: C.dim }), cell('晃鼠标、圈选'), cell('快捷键 + 点选'), cell('截图、粘贴、写提示词'), cell('停住或选中，点一下', us)],
    [cell('指回屏幕', { color: C.dim }), cell('没有', { color: C.bad }), cell('没有', { color: C.bad }), cell('没有', { color: C.bad }), cell('AI 光标指给你看', us)],
    [cell('文件与排版', { color: C.dim }), cell('交给云端模型'), cell('文字、图片的若干动作'), cell('靠对话来回试'), cell('确定的本地工具，不改原文件', us)],
  ];
  s.addTable(rows, tableOpts({ x: 0.6, y: 2.25, w: W - 1.2, colW: [1.6, 2.5, 2.75, 2.55, 2.73], fontSize: 13 }));
  T(s, [run('我们的取舍：'), run('不要求新电脑，不要求联网，不要求会写提示词。', { color: C.me })], { x: 0.6, y: 6.1, w: W - 1.2, h: 0.5, fontSize: 22, bold: true });
  T(s, '竞品信息来自各自的官方文档与公开报道（2026 年 11 月查阅），出处见 docs/promo-script.md。', { x: 0.6, y: 6.75, w: W - 2, h: 0.3, fontSize: 10, color: C.dim });
  s.addNotes('大厂也在做 AI 指针。Google 的 Magic Pointer 只在 Googlebook 上，选中的内容交给云端的 Gemini；微软的 Click to Do 要 Copilot+ PC；聊天框式的助手要你截图、粘贴、写提示词。它们都要你先换点什么——换电脑、换习惯、或者交出数据。我们的取舍是：不要求新电脑，不要求联网，不要求会写提示词。');
}

// ---------------------------------------------------------------- 12 · how far it is verified
{
  const s = add();
  badge(s, '✓', '验证到了什么程度', 'WHAT IS VERIFIED');
  const ok = { color: C.me, bold: true }, no = { color: C.bad };
  const head = { bold: true, color: C.dim, fontSize: 12 };
  const rows = [
    [cell('', head), cell('Linux (X11)', head), cell('Windows', head), cell('macOS', head)],
    [cell('安装运行时和模型、本地模型回答'), cell('✓ CI', ok), cell('✓ CI', ok), cell('✓ CI', ok)],
    [cell('指向模式一个来回（截屏、叠加层、钉住、退出）'), cell('✓ CI', ok), cell('✓ CI', ok), cell('✓ CI', ok)],
    [cell('办公动作（结果重新打开核对）'), cell('✓ CI', ok), cell('✓ CI', ok), cell('✓ CI', ok)],
    [cell('真实鼠标键盘的完整交互'), cell('✓ CI，25 步', ok), cell('没有测', no), cell('没有测', no)],
    [cell('读出文件管理器里选中的文件'), cell('不支持，用“选择文件”'), cell('✓ CI，真实资源管理器', ok), cell('脚本没有在真机跑过', no)],
    [cell('有人坐在电脑前实际用过'), cell('没有', no), cell('没有', no), cell('没有', no)],
  ];
  s.addTable(rows, tableOpts({ x: 0.6, y: 1.5, w: W - 1.2, colW: [5.0, 2.4, 2.4, 2.33], fontSize: 13 }));
  T(s, [run('这是早期开源原型记录。', { bold: true, color: C.warn }), run('上述早期验证为自动化脚本在云端虚拟机上运行；最新版本实测数据见 docs/benchmarks.md。')], { x: 0.6, y: 5.75, w: W - 1.2, h: 1.0, fontSize: 15, color: C.soft, lineSpacingMultiple: 1.3 });
  s.addNotes('最后说清楚它早期验证到了什么程度。安装、模型、指向模式、办公动作，在三个系统的 CI 上都自动跑过；完整的鼠标键盘交互在 Linux 上测过；Windows 上读取资源管理器选中项验证过。最新版本进展与测试请查看 docs/benchmarks.md。');
}

// ---------------------------------------------------------------- 13 · close
{
  const s = add();
  T(s, [run('让所有人都能用上', { breakLine: true }), run('更简单的 AI', { color: C.me })], { x: 0, y: 1.7, w: W, h: 2.6, fontSize: 60, bold: true, align: 'center', valign: 'middle', lineSpacingMultiple: 1.15 });
  T(s, '指点 · 智能指针', { x: 0, y: 4.5, w: W, h: 0.6, fontSize: 26, bold: true, align: 'center' });
  T(s, '开源 · Apache-2.0　github.com/misakamikotoghr-5205/ZhiDian-Open', { x: 0, y: 5.2, w: W, h: 0.4, fontSize: 15, color: C.dim, align: 'center' });
  T(s, '介绍片 promo/zhidian-promo.mp4　·　流程图动画 promo/flow/　·　实测数据 docs/benchmarks.md', { x: 0, y: 6.6, w: W, h: 0.3, fontSize: 11, color: C.dim, align: 'center' });
  s.addNotes('让所有人都能用上更简单的 AI。这就是"指点"。谢谢大家。');
}

const out = path.join(here, 'zhidian-deck.pptx');
await pptx.writeFile({ fileName: out });
console.log(`wrote ${out}: ${(fs.statSync(out).size / 1e6).toFixed(1)} MB`);
