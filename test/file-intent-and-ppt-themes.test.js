// Tests for folder-screenshot -> direct OS file execution routing and the 8 designer PPTX templates.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { isFolderLayer, parseDirectFileIntent, parseTemplateIntent } from '../src/core/file-intent.js';
import { DOCUMENT_THEMES } from '../src/core/document-themes.js';
import { describeFiles } from '../src/core/office-kinds.js';
import { DesktopContextService } from '../src/main/context/service.js';
import { Office } from '../src/main/office/index.js';
import { outlineOf } from '../src/main/office/convert.js';
import { filesToPptx } from '../src/main/office/pptx.js';

function tmpFolder(t, name = 'zhidian-folder-ppt-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), name));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function createFictionalProjectFiles(dir) {
  const f1 = path.join(dir, '星火产品路线图.md');
  const f2 = path.join(dir, '季度运营复盘.md');
  const f3 = path.join(dir, '系统架构说明.txt');

  fs.writeFileSync(
    f1,
    [
      '# 星火智联 2026 产品路线图',
      '',
      '## 核心战略支柱',
      '- 极速本地推理：端侧视觉理解延迟压缩至 380ms 以内，敏感文件全程不出本机。',
      '- 文件夹直达执行：框选任意文件夹截图即可直接生成 PPT、PDF 或一键归类整理。',
      '- 多模态工作流：内置 6 大场景技能与可扩展 MCP 接口，无缝衔接桌面工具链。',
      '',
      '## 阶段里程碑规划',
      '- 第一季度：完成多图层 Z-Order 窗口识别与全屏像素级模板比对引擎。',
      '- 第二季度：上线 8 套设计师级多布局 PPT 模板与离线图像超分/抠图套件。',
      '- 第三季度：推出团队私有知识库同步与自动化归档工作区。',
      '- 第四季度：开放插件生态市场，支持自定义文档主题与审批流。',
      '',
      '## 核心指标对比',
      '| 指标项 | v0.5 基准 | v0.6 目标 | 提升幅度 |',
      '| --- | --- | --- | --- |',
      '| 文件夹出稿耗时 | 45 秒 | 6 秒 | 7.5x |',
      '| 可编辑模板数量 | 3 套 | 8 套 | +167% |',
      '| 离线可用能力 | 60% | 95% | +35pt |',
    ].join('\n'),
    'utf8',
  );

  fs.writeFileSync(
    f2,
    [
      '# 第二季度星火运营复盘',
      '',
      '## 关键增长亮点',
      '- 活跃创作量：累计生成可编辑演示文稿 12,400 份，平均单次仅需 1 次框选。',
      '- 模板偏好度：暗黑科技与莫兰迪雅灰最受产品经理与咨询顾问欢迎。',
      '- 自动归档率：文档关闭后自动分类归档采纳率达到 84%，误判可一键撤销。',
      '',
      '## 五项改进清单',
      '- 优化长标题自适应缩放，避免窄屏投影换行溢出。',
      '- 增强扫描版 PDF 的文字提取与页眉页脚去噪逻辑。',
      '- 扩充自然语言意图词库，支持中英文混合指令识别。',
      '- 加速大文件夹图标缓存，将 300 文件视图解析控制在 120ms 内。',
      '- 新增暗色模式下的数据表格斑马纹高对比度配色。',
      '',
      '## 核心流水线代码示例',
      '```js',
      'export async function runLocalPipeline(files, themeId = "tech-dark") {',
      '  const deck = await filesToPptx(files, tools, { template: themeId });',
      '  return saveNextToOriginals(files, deck.buffer, ".pptx");',
      '}',
      '```',
    ].join('\n'),
    'utf8',
  );

  fs.writeFileSync(
    f3,
    [
      '星火本地执行引擎架构',
      '',
      '模块分层设计',
      '意图路由层：通过纯本地正则与语义规则在毫秒级识别 PPT、PDF 与整理指令。',
      '安全执行层：仅绑定操作系统真实文件路径，拒绝任何模型编造路径。',
    ].join('\n'),
    'utf8',
  );

  return [f1, f2, f3];
}

test('parseTemplateIntent and parseDirectFileIntent accurately route natural-language folder commands without hijacking Q&A', () => {
  // All 8 template aliases (Chinese + English)
  assert.equal(parseTemplateIntent('用暗黑科技风做一份ppt'), 'tech-dark');
  assert.equal(parseTemplateIntent('make a cyber dark deck'), 'tech-dark');
  assert.equal(parseTemplateIntent('极简杂志画报风格'), 'editorial');
  assert.equal(parseTemplateIntent('莫兰迪雅灰配色'), 'morandi');
  assert.equal(parseTemplateIntent('极光紫蓝渐变模板'), 'aurora');
  assert.equal(parseTemplateIntent('典雅政务红汇报'), 'executive-red');
  assert.equal(parseTemplateIntent('商务深蓝正式方案'), 'business');
  assert.equal(parseTemplateIntent('极简灰黑白文档'), 'clean');
  assert.equal(parseTemplateIntent('暖调纸感复古风'), 'warm');
  assert.equal(parseTemplateIntent('普通一句话没有模板词'), null);

  // Direct actionable file intents
  const pptPlain = parseDirectFileIntent('把这几个文件做成ppt');
  assert.equal(pptPlain?.actionId, 'files.pptx');
  assert.equal(pptPlain?.autoExecute, true);
  assert.equal(pptPlain?.template, null);

  const pptStyled = parseDirectFileIntent('把这几个文件用暗黑科技模板做成ppt');
  assert.equal(pptStyled?.actionId, 'files.pptx');
  assert.equal(pptStyled?.template, 'tech-dark');
  assert.equal(pptStyled?.autoExecute, true);

  const pptMorandi = parseDirectFileIntent('把这些材料生成莫兰迪风格的幻灯片');
  assert.equal(pptMorandi?.actionId, 'files.pptx');
  assert.equal(pptMorandi?.template, 'morandi');

  const pdfMerge = parseDirectFileIntent('帮我把这几个文件合并成PDF');
  assert.equal(pdfMerge?.actionId, 'files.pdf');
  assert.equal(pdfMerge?.autoExecute, true);

  const orgPreview = parseDirectFileIntent('把这几个文件分类整理一下');
  assert.equal(orgPreview?.actionId, 'files.organize');
  assert.equal(orgPreview?.interactivePreview, true);
  assert.equal(orgPreview?.autoExecute, false);

  const orgImmediate = parseDirectFileIntent('直接把这几个文件整理一下');
  assert.equal(orgImmediate?.actionId, 'files.organize');
  assert.equal(orgImmediate?.interactivePreview, false);
  assert.equal(orgImmediate?.autoExecute, true);

  assert.equal(parseDirectFileIntent('帮我一键抠图去背景')?.actionId, 'image.rmbg');
  assert.equal(parseDirectFileIntent('把这些图高清放大4倍')?.actionId, 'image.upscale');
  assert.equal(parseDirectFileIntent('把图片去水印')?.actionId, 'image.inpaint');
  assert.equal(parseDirectFileIntent('合并这些excel表格')?.actionId, 'sheets.merge');
  assert.equal(parseDirectFileIntent('把这几个文件打包成zip')?.actionId, 'files.zip');

  // Must NOT hijack pure Q&A questions or plain "排版"
  assert.equal(parseDirectFileIntent('这个ppt第3页讲了什么？'), null);
  assert.equal(parseDirectFileIntent('帮我总结一下这几个文件的核心观点'), null);
  assert.equal(parseDirectFileIntent('这里的报错是什么意思'), null);
  assert.equal(parseDirectFileIntent('把当前文件排版'), null);

  // Folder surface detection
  assert.equal(isFolderLayer({ primary: { app: 'explorer' } }), true);
  assert.equal(isFolderLayer({ primary: { app: 'Explorer.exe' } }), true);
  assert.equal(isFolderLayer({ primary: { app: 'Progman' } }), true);
  assert.equal(isFolderLayer({ fileSurface: { kind: 'explorer' } }), true);
  assert.equal(isFolderLayer({ primary: { app: 'chrome' } }), false);
  assert.equal(isFolderLayer({ primary: { app: 'Code' } }), false);
});

test('DesktopContextService directly executes folder-screenshot commands ("把这几个文件用暗黑科技模板做成ppt", organize, zip) 100% offline without calling any LLM', async (t) => {
  const dir = tmpFolder(t);
  const files = createFictionalProjectFiles(dir);
  const shown = [];
  const office = new Office({ documentsDir: dir, organizeHistoryDir: path.join(dir, '.org-history'), tools: {} });
  let llmCalls = 0;

  const service = new DesktopContextService({
    office,
    openPdf: async () => { throw new Error('unused'); },
    executeControl: async () => ({ ok: false }),
    modelAvailable: () => false,
    modelName: () => '',
    where: () => 'local',
    template: () => 'business',
    complete: async () => {
      llmCalls++;
      throw new Error('direct folder file commands must execute offline without calling LLM');
    },
    copy: async () => {},
    beforeControl: async () => {},
    openFile: async () => {},
    askImages: async () => {},
    showResult: async (result, label) => { shown.push({ result, label }); },
  });

  service.set({
    id: 'folder-snap-1',
    capturedAt: Date.now(),
    app: 'explorer',
    title: '星火项目资料',
    files,
    selectedText: '',
    controls: [],
    warnings: [],
  });

  // 1. Folder screenshot -> direct dark-tech PPTX creation (0 LLM calls!)
  const pptRes = await service.run({ instruction: '把这几个文件用暗黑科技模板做成ppt' });
  assert.equal(pptRes.ok, true, pptRes.error);
  assert.equal(pptRes.executedDirectly, true);
  assert.equal(pptRes.actionId, 'files.pptx');
  assert.equal(pptRes.template, 'tech-dark');
  assert.equal(llmCalls, 0);
  assert.ok(pptRes.path && pptRes.path.endsWith('.pptx') && fs.existsSync(pptRes.path), 'real .pptx written next to folder files');
  assert.match(pptRes.message, /暗黑科技/);
  assert.equal(shown.length, 1);
  assert.equal(shown[0].result.path, pptRes.path);

  // Inspect generated PPTX structure: Cover + Agenda + Chapter/Multi-layout Slides + Closing
  const zip = await JSZip.loadAsync(fs.readFileSync(pptRes.path));
  const slideNames = Object.keys(zip.files)
    .filter((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k))
    .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
  assert.ok(slideNames.length >= 9, `expected rich multi-file deck (>=9 slides), got ${slideNames.length}`);

  const coverXml = await zip.file(slideNames[0]).async('string');
  const agendaXml = await zip.file(slideNames[1]).async('string');
  const closingXml = await zip.file(slideNames[slideNames.length - 1]).async('string');
  const allSlidesXml = (await Promise.all(slideNames.map((n) => zip.file(n).async('string')))).join('\n');
  const layoutsXml = (
    await Promise.all(
      Object.keys(zip.files)
        .filter((k) => /^ppt\/slideLayouts\/slideLayout\d+\.xml$/.test(k))
        .map((k) => zip.file(k).async('string')),
    )
  ).join('\n');

  assert.ok(coverXml.includes('060B16'), 'tech-dark obsidian cover background');
  assert.ok(coverXml.includes('34F5C5'), 'tech-dark neon mint accent');
  assert.match(coverXml, /3 个文件.*暗黑科技精美模板/);
  assert.match(agendaXml, /内容目录/);
  assert.match(agendaXml, /星火产品路线图/);
  assert.match(agendaXml, /季度运营复盘/);
  assert.match(closingXml, /感谢聆听/);
  assert.match(closingXml, /THANK YOU FOR WATCHING/);
  assert.ok(layoutsXml.includes('0B1221'), 'dark slide master canvas in slideLayouts');
  assert.ok(allSlidesXml.includes('131E35'), 'dark Bento card surface');
  assert.ok(allSlidesXml.includes('EF4444') && allSlidesXml.includes('10B981'), 'terminal chrome dots for code block');
  assert.ok(allSlidesXml.includes('极速本地推理'), 'bold lead phrase preserved');
  assert.ok(!allSlidesXml.includes('NaN') && !allSlidesXml.includes('undefined'), 'clean OpenXML without NaN/undefined');

  // 2. Folder screenshot -> direct organize preview (0 LLM calls, non-destructive!)
  const orgRes = await service.run({ instruction: '把这几个文件整理一下' });
  assert.equal(orgRes.ok, true, orgRes.error);
  assert.equal(orgRes.executedDirectly, true);
  assert.equal(orgRes.actionId, 'files.organize');
  assert.equal(orgRes.organizePlan?.items?.length, 3);
  assert.equal(llmCalls, 0);
  assert.ok(files.every((f) => fs.existsSync(f)), 'preview mode must not move files before user confirms');

  // 3. Folder screenshot -> direct zip packaging (0 LLM calls!)
  const zipRes = await service.run({ instruction: '把这几个文件打包成zip' });
  assert.equal(zipRes.ok, true, zipRes.error);
  assert.equal(zipRes.executedDirectly, true);
  assert.equal(zipRes.actionId, 'files.zip');
  assert.equal(llmCalls, 0);
  assert.ok(zipRes.path && zipRes.path.endsWith('.zip') && fs.existsSync(zipRes.path));
});

test('all 8 designer DOCUMENT_THEMES generate distinct, structurally valid multi-layout PPTX decks', async (t) => {
  assert.equal(DOCUMENT_THEMES.length, 8);
  const dir = tmpFolder(t, 'zhidian-8themes-');
  const files = describeFiles(createFictionalProjectFiles(dir));
  const coverSignatures = new Set();

  for (const theme of DOCUMENT_THEMES) {
    // Word/PDF/Excel paper stays crisp light even when PPTX slideBg is dark
    assert.ok(theme.paper && /^[0-9A-F]{6}$/.test(theme.paper), `${theme.id} valid paper hex`);
    assert.ok(theme.coverStyle, `${theme.id} defines bespoke coverStyle`);

    const deck = await filesToPptx(files, { outlineOf }, { title: '星火年度方案', template: theme.id });
    assert.equal(deck.template, theme.id);
    assert.equal(deck.templateLabel, theme.label);
    assert.equal(deck.used.length, 3);
    assert.ok(deck.slides >= 9, `${theme.id} generated ${deck.slides} slides`);

    const zip = await JSZip.loadAsync(deck.buffer);
    const slide1 = await zip.file('ppt/slides/slide1.xml').async('string');
    const slide2 = await zip.file('ppt/slides/slide2.xml').async('string');
    const layouts = (
      await Promise.all(
        Object.keys(zip.files)
          .filter((k) => /^ppt\/slideLayouts\/slideLayout\d+\.xml$/.test(k))
          .map((k) => zip.file(k).async('string')),
      )
    ).join('\n');

    assert.ok(slide1.includes(theme.cover), `${theme.id} cover uses ${theme.cover}`);
    assert.ok(slide1.includes(theme.accent), `${theme.id} cover uses accent ${theme.accent}`);
    assert.ok(slide2.includes('内容目录'), `${theme.id} includes Agenda slide`);
    assert.ok(layouts.includes(theme.slideBg || theme.paper), `${theme.id} layout uses slideBg`);
    assert.ok(!slide1.includes('NaN') && !slide1.includes('undefined'), `${theme.id} valid XML`);

    coverSignatures.add(`${theme.coverStyle}:${theme.cover}:${theme.accent}`);
  }

  assert.equal(coverSignatures.size, 8, 'all 8 PPT templates have distinct cover compositions and palettes');
});
