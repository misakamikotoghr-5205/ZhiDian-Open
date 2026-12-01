import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundle } from '@remotion/bundler';
import { renderStill, selectComposition } from '@remotion/renderer';
import PptxGenJS from '../../node_modules/pptxgenjs/dist/pptxgen.es.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const slidesDir = path.join(__dirname, 'out-slides');
const outPptx = path.resolve(__dirname, '../zhidian-hackathon-deck.pptx');

fs.mkdirSync(slidesDir, { recursive: true });
for (const f of fs.readdirSync(slidesDir)) {
  if (f.endsWith('.png')) fs.unlinkSync(path.join(slidesDir, f));
}

const NOTES = [
  '【第1页 · 开场封面 · 20秒】大家好！今天带来开源桌面项目《指点 ZhiDian》：按一下 F8，圈住屏幕上的文件或窗口就能原地办完事，零公网上传、100% 本地离线可用。',
  '【第2页 · 痛点破局与双光标交互 · 30秒】传统聊天框逼着办公族做 6 步跨窗口搬运工，涉密内网一旦上传公有云更是直接违规。指点把它压缩为 3 秒两步原地闭环：F8 左键框选立办、右键跨窗口暂存 @1 合同与 @2 结算单。同时自研定位适配器驱动人机双光标——不抢你的物理鼠标，屏幕副光标直接飞向报表里超支 18.4% 的异常单元格！',
  '【第3页 · 三层确定性底层架构 · 35秒】纯截图 Agent 遇到桌面截断文件名必猜错。指点第一层直连 Windows Shell COM 几何命中并做顶层 HWND Z-Order 遮挡裁剪，被上层窗口挡住的图标绝不误抓；第二层内置确定性 Office/PDF 原生引擎，输出可编辑母版 PPTX 与规范公文 DOCX，零算术幻觉；第三层搭载 Qwen3.5 双档本地推理与轻量 GGUF LoRA 适配器，并通过标准 MCP Server 赋能外部生态。',
  '【第4页 · 工程架构分工与竞争护城河 · 30秒】工程实现上划分为三大核心模块协同推进：桌面极简交互与双光标微动效、Windows HWND Z-Order 几何求交与防竞态状态机、以及自动化渲染版面审查与评测闭环。全仓自动化单元测试、渲染不变量与桌面 E2E 套件全部通过，建立了清晰的技术壁垒。',
  '【第5页 · 技术演进路线 · 35秒】核心突破是从“桌面文件感知”升级为“截图自动识别底层运行的进程并直接操控”：用户在屏幕任意位置框选截图，系统通过窗口 Z-order 与 PID 锁定背后运行的进程，优先挂载原生 UIA/COM 接口精准操作，告别脆弱的盲点模拟点击。',
  '【第6页 · 场景落地与开源交付 · 25秒】无论是物理隔离内网公文汇编、财务法务零幻觉跨表核查，还是弱网移动办公多语种资料处理，指点都能开箱即跑。项目代码、离线包与 GGUF LoRA 适配器已在 GitHub ZhiDian-Open 及开源模型库发布。指你所见，点即成事——谢谢大家！',
];

const browserExecutable = fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined;

console.log('Bundling Remotion 6-slide Bento deck...');
const bundleLocation = await bundle({
  entryPoint: path.join(__dirname, 'src/index.jsx'),
  publicDir: path.join(__dirname, 'public'),
});

const slidePaths = [];
for (let i = 1; i <= 6; i++) {
  const compId = `Slide${String(i).padStart(2, '0')}`;
  const outPng = path.join(slidesDir, `slide-${String(i).padStart(2, '0')}.png`);
  console.log(`Rendering ${compId} -> ${outPng} ...`);
  const composition = await selectComposition({
    serveUrl: bundleLocation,
    id: compId,
    browserExecutable,
    chromiumOptions: { gl: 'angle' },
  });
  await renderStill({
    composition,
    serveUrl: bundleLocation,
    output: outPng,
    frame: 180,
    imageFormat: 'png',
    browserExecutable,
    chromiumOptions: { gl: 'angle' },
  });
  slidePaths.push(outPng);
}

console.log('Building 16:9 6-slide PPTX with speaker notes and author metadata...');
const pptx = new PptxGenJS();
pptx.layout = 'LAYOUT_WIDE'; // 13.333 x 7.5 in (16:9)
pptx.author = 'misakamikotoghr-5205';
pptx.company = '指点 ZhiDian';
pptx.subject = '指点 ZhiDian · 屏幕原生离线办公智能体';
pptx.title = '指点 ZhiDian — 屏幕原生离线办公智能体';

for (let i = 0; i < slidePaths.length; i++) {
  const slide = pptx.addSlide();
  slide.background = { color: '06080D' };
  slide.addImage({
    path: slidePaths[i],
    x: 0,
    y: 0,
    w: '100%',
    h: '100%',
  });
  if (NOTES[i]) {
    slide.addNotes(NOTES[i]);
  }
}

await pptx.writeFile({ fileName: outPptx });
console.log(`Successfully generated 6-slide PPTX: ${outPptx}`);
