import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import JSZip from 'jszip';
import { DOMParser } from '@xmldom/xmldom';
import { PDFDocument, StandardFonts } from 'pdf-lib';

import { DOCUMENT_THEMES, documentTheme } from '../src/core/document-themes.js';
import { describeFiles } from '../src/core/office-kinds.js';
import {
  SLIDE_LAYOUTS,
  DECK_AUDIENCES,
  DECK_PRESETS,
  CHART_TYPES,
  normalizeBlueprint,
  validateBlueprint,
  adaptSlideToLayout,
  parseNumericValue,
  extractChartFromTable,
  applyBlueprintPatch,
  createBlueprintHistory,
  parseBlueprintInstruction,
  buildBlueprintPatchPrompt,
  extractFirstJsonValue,
  parseLlmBlueprintPatches,
  stripInvalidXmlChars,
} from '../src/core/ppt-blueprint.js';
import { scoreBlueprint, auditBlueprint, refineAuditWithLlm } from '../src/core/ppt-audit.js';
import { blueprintToPptx } from '../src/main/office/pptx-blueprint.js';
import { inspectPptx } from '../src/main/office/pptx-inspect.js';
import { PptStudioService } from '../src/main/office/ppt-studio.js';
import { filesToPptx, readDirectImage } from '../src/main/office/pptx.js';
import { outlineOf } from '../src/main/office/convert.js';
import { writeXlsx } from '../src/main/office/sheet.js';
import { actions as basicActions } from '../src/main/office/tools-basic.js';

// ---------------------------------------------------------------------------
// Zero-fake real binary fixture helpers (PNG, DOCX, XLSX, CSV, MD, PDF)
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    tbl[n] = c >>> 0;
  }
  return tbl;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const tag = Buffer.from(type, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([tag, data])), 0);
  return Buffer.concat([len, tag, data, crc]);
}

/** Build a genuine, format-valid 8-bit RGBA gradient PNG buffer. */
function makeGradientPng(width = 120, height = 80, seed = 0) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const rowOff = y * stride;
    raw[rowOff] = 0; // filter None
    for (let x = 0; x < width; x++) {
      const p = rowOff + 1 + x * 4;
      raw[p] = (Math.round((x / width) * 200) + 30 + seed) & 0xff;
      raw[p + 1] = (Math.round((y / height) * 180) + 50 + seed * 2) & 0xff;
      raw[p + 2] = (220 - Math.round((x / width) * 120)) & 0xff;
      raw[p + 3] = 255;
    }
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

async function makeRealDocx(filePath) {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`);
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>星火 2026 Q4 业务复盘</w:t></w:r></w:p>
    <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>核心业绩突破</w:t></w:r></w:p>
    <w:p><w:r><w:t>销售额 1,467万元，同比实现高速增长</w:t></w:r></w:p>
    <w:p><w:r><w:t>客户续约率 91%，核心行业标杆持续复购</w:t></w:r></w:p>
    <w:p><w:r><w:t>满意度 4.6分，端侧离线推理延迟降至 380ms</w:t></w:r></w:p>
    <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>2027 演进路线图</w:t></w:r></w:p>
    <w:p><w:r><w:t>Q1：完成端侧 9B 模型全量灰度上线</w:t></w:r></w:p>
    <w:p><w:r><w:t>Q2：打通表格与文档跨工坊联动闭环</w:t></w:r></w:p>
    <w:p><w:r><w:t>Q3：发布企业级私有化知识库协同能力</w:t></w:r></w:p>
    <w:tbl>
      <w:tr><w:tc><w:p><w:r><w:t>产品线</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Q3营收</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Q4营收</w:t></w:r></w:p></w:tc></w:tr>
      <w:tr><w:tc><w:p><w:r><w:t>桌面助手</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>420</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>580</w:t></w:r></w:p></w:tc></w:tr>
      <w:tr><w:tc><w:p><w:r><w:t>文档工坊</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>310</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>465</w:t></w:r></w:p></w:tc></w:tr>
    </w:tbl>
  </w:body>
</w:document>`);
  const buf = await zip.generateAsync({ type: 'nodebuffer' });
  fs.writeFileSync(filePath, buf);
}

async function makeRealAsciiPdf(filePath) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const p1 = doc.addPage([600, 400]);
  p1.drawText('Q4 Architecture Brief', { x: 48, y: 340, size: 20, font });
  p1.drawText('- Local 9B fused model achieves 98.44% accuracy', { x: 48, y: 300, size: 12, font });
  p1.drawText('- Zero cloud dependency for offline desktop workflows', { x: 48, y: 276, size: 12, font });
  const p2 = doc.addPage([600, 400]);
  p2.drawText('Competitive Comparison', { x: 48, y: 340, size: 20, font });
  p2.drawText('- Legacy single-shot export lacks iterative refinement', { x: 48, y: 300, size: 12, font });
  p2.drawText('- Interactive Blueprint Studio supports live themes and audit', { x: 48, y: 276, size: 12, font });
  const bytes = await doc.save();
  fs.writeFileSync(filePath, Buffer.from(bytes));
}

// ---------------------------------------------------------------------------
// 1. Browser-Safety & Electron-Free Static Boundaries
// ---------------------------------------------------------------------------

test('static boundaries: core modules are browser-safe and main office modules are Electron-free', () => {
  const coreFiles = ['src/core/ppt-blueprint.js', 'src/core/ppt-audit.js'];
  const coreForbidden = /from\s+['"](?:node:|electron|jszip|pptxgenjs)|\b(?:Buffer|process)\b|innerHTML|outerHTML|insertAdjacentHTML|\beval\(|new\s+Function/;
  for (const rel of coreFiles) {
    const src = fs.readFileSync(rel, 'utf8');
    assert.equal(coreForbidden.test(src), false, `${rel} must be strictly browser-safe`);
  }

  const mainFiles = [
    'src/main/office/pptx-blueprint.js',
    'src/main/office/pptx-inspect.js',
    'src/main/office/ppt-studio.js',
    'src/main/office/pptx.js',
  ];
  const mainForbidden = /from\s+['"]electron['"]|require\(['"]electron['"]\)|render\.js/;
  for (const rel of mainFiles) {
    const src = fs.readFileSync(rel, 'utf8');
    assert.equal(mainForbidden.test(src), false, `${rel} must be strictly Electron-free`);
  }
});

// ---------------------------------------------------------------------------
// 2. Schema, Numeric/Chart Extraction & Layout Adaptation (11 Layouts x 8 Themes)
// ---------------------------------------------------------------------------

test('schema normalization, validation, numeric/chart extractors, and all-layout adaptation', () => {
  assert.equal(SLIDE_LAYOUTS.length, 11);
  assert.equal(DOCUMENT_THEMES.length, 8);
  assert.deepEqual([...DECK_AUDIENCES], ['executive', 'pitch', 'detailed']);
  assert.deepEqual([...DECK_PRESETS], ['default', 'weekly-report', 'legal-review']);
  assert.deepEqual([...CHART_TYPES], ['bar', 'line', 'pie', 'doughnut']);

  // Coercion & duplicate slide ID deduplication
  const bp = normalizeBlueprint({
    title: '测试汇报',
    template: 'nonexistent-theme',
    audience: 'unknown-role',
    preset: 'unknown-preset',
    slides: [
      { id: 'dup', layout: 'cover', title: '封面' },
      { id: 'dup', layout: 'pillars', title: '要点', points: ['A：100万', 'B：150万', 'C：220万'] },
    ],
  });
  assert.equal(bp.template, 'business');
  assert.equal(bp.audience, 'executive');
  assert.equal(bp.preset, 'default');
  assert.notEqual(bp.slides[0].id, bp.slides[1].id);
  assert.equal(validateBlueprint(bp).ok, true);

  // parseNumericValue edge cases
  assert.equal(parseNumericValue('1,467')?.num, 1467);
  assert.equal(parseNumericValue('¥294.8万')?.num, 294.8);
  assert.equal(parseNumericValue('+55.1%')?.isPercent, true);
  assert.equal(parseNumericValue('-18.5')?.num, -18.5);
  assert.equal(parseNumericValue('(42.5)')?.num, -42.5);
  assert.equal(parseNumericValue('00123'), null);
  assert.equal(parseNumericValue('2026-04-01'), null);
  assert.equal(parseNumericValue('13800138000'), null);

  // extractChartFromTable filters summary rows & prefers magnitude over % column
  const barChart = extractChartFromTable(
    ['区域', 'Q3(万)', 'Q4(万)', '同比'],
    [
      ['华东', '128.4', '168.5', '+31.2%'],
      ['华北', '95.0', '112.0', '+17.9%'],
      ['华南', '88.6', '98.2', '+10.8%'],
      ['合计', '312.0', '378.7', '+21.4%'],
    ],
  );
  assert.equal(barChart.type, 'bar');
  assert.deepEqual(barChart.categories, ['华东', '华北', '华南']);
  assert.equal(barChart.series.length, 2);
  assert.deepEqual(barChart.series[1].values, [168.5, 112, 98.2]);

  // Temporal categories auto-select line chart
  const lineChart = extractChartFromTable(
    ['季度', '营收'],
    [['Q1', '120'], ['Q2', '155'], ['Q3', '192'], ['Q4', '248']],
  );
  assert.equal(lineChart.type, 'line');

  // Share column auto-selects doughnut
  const donutChart = extractChartFromTable(
    ['渠道', '市场占比'],
    [['直销', '48%'], ['渠道', '32%'], ['生态', '20%']],
  );
  assert.equal(donutChart.type, 'doughnut');

  // adaptSlideToLayout guarantees zero empty skeletons
  const baseSlide = {
    id: 's-adapt',
    enabled: true,
    layout: 'pillars',
    title: '增长引擎',
    points: ['华东区：销售额 168.5万', '华北区：销售额 112.0万', '华南区：销售额 98.2万', '西南区：销售额 71.4万'],
  };
  for (const target of ['compare', 'timeline', 'kpi-wall', 'chart', 'table', 'bento', 'agenda', 'hero-image', 'closing']) {
    const adapted = adaptSlideToLayout(baseSlide, target, { chartType: target === 'chart' ? 'line' : undefined });
    const check = validateBlueprint({ ...bp, slides: [bp.slides[0], adapted] });
    assert.equal(check.ok, true, `adaptSlideToLayout(${target}) must pass validation: ${check.errors.join(', ')}`);
  }
});

// ---------------------------------------------------------------------------
// 3. Immutable Patches, History Undo, Compound CN/EN NL Parser & 9B Parser
// ---------------------------------------------------------------------------

test('immutable patch engine, undo history, quote-preserving compound CN/EN NL parser & 9B parser', () => {
  const initial = normalizeBlueprint({
    title: '初始文稿',
    template: 'business',
    audience: 'executive',
    slides: [
      { id: 's-1', layout: 'cover', title: '初始文稿', subtitle: '初版副标题' },
      { id: 's-2', layout: 'pillars', title: '核心能力', points: ['能力一', '能力二', '能力三'] },
      { id: 's-3', layout: 'bento', title: '场景矩阵', points: ['办公', '金融', '法务', '设计'] },
      {
        id: 's-4',
        layout: 'table',
        title: '区域营收',
        table: {
          headers: ['区域', 'Q3', 'Q4'],
          rows: [['华东', '128', '168'], ['华北', '95', '112'], ['华南', '88', '98']],
        },
      },
      { id: 's-5', layout: 'closing', title: '感谢聆听', subtitle: 'THANK YOU FOR WATCHING' },
    ],
  });

  const beforeJson = JSON.stringify(initial);
  const history = createBlueprintHistory(initial);

  // Compound CN instruction: convert table slide 4 to bar chart + add roadmap + switch theme
  const compoundPatches = parseBlueprintInstruction('把第4页改成柱状图，加一页执行路线图，换成暗黑科技风', initial);
  assert.equal(compoundPatches.length, 3);
  assert.equal(compoundPatches[0].op, 'convertTableToChart');
  assert.equal(compoundPatches[0].slideId, 's-4');
  assert.equal(compoundPatches[1].op, 'addSlide');
  assert.equal(compoundPatches[1].slide.layout, 'timeline');
  assert.equal(compoundPatches[2].op, 'setTheme');
  assert.equal(compoundPatches[2].template, 'tech-dark');

  const r1 = applyBlueprintPatch(initial, compoundPatches);
  // Original object MUST remain 100% unmutated
  assert.equal(JSON.stringify(initial), beforeJson);
  assert.equal(r1.appliedCount, 3);
  assert.equal(r1.blueprint.revision, 2);
  assert.equal(r1.blueprint.template, 'tech-dark');
  assert.equal(r1.blueprint.slides.find((s) => s.id === 's-4').layout, 'chart');
  assert.equal(r1.blueprint.slides.some((s) => s.layout === 'timeline'), true);
  assert.ok(r1.diffSummary.length > 0);

  const committed1 = history.commit(r1.blueprint);
  assert.equal(committed1.canUndo, true);

  // Quote-preserving title edit with comma inside quotes + audience switch + Chinese numeral reorder
  const quotedPatches = parseBlueprintInstruction(
    '把封面标题改成「2026 年度增长，全力冲刺」，副标题改为「端侧 9B 离线工坊」，改成路演风格',
    committed1,
  );
  const r2 = applyBlueprintPatch(committed1, quotedPatches);
  assert.equal(r2.blueprint.title, '2026 年度增长，全力冲刺');
  assert.equal(r2.blueprint.slides[0].subtitle, '端侧 9B 离线工坊');
  assert.equal(r2.blueprint.audience, 'pitch');
  const committed2 = history.commit(r2.blueprint);

  // English compound instruction + Chinese numeral hide/restore/reorder
  const enPatches = parseBlueprintInstruction('switch slide 3 to compare and change theme to aurora', committed2);
  assert.equal(enPatches.length, 2);
  const r3 = applyBlueprintPatch(committed2, enPatches);
  assert.equal(r3.blueprint.template, 'aurora');
  assert.equal(r3.blueprint.slides[2].layout, 'compare');

  const cnSlideOps = parseBlueprintInstruction('把第五页移到第二页，隐藏第三页，把第四页删掉', r3.blueprint);
  assert.equal(cnSlideOps.length, 3);
  assert.equal(cnSlideOps[0].op, 'reorderSlide');
  assert.equal(cnSlideOps[0].toIndex, 1);
  assert.equal(cnSlideOps[1].op, 'toggleSlide');
  assert.equal(cnSlideOps[1].enabled, false);
  assert.equal(cnSlideOps[2].op, 'removeSlide');
  assert.equal(cnSlideOps[2].slideId, r3.blueprint.slides[3].id);

  // Undo back to revision 1
  const undo1 = history.undo();
  assert.equal(undo1.revision, 2);
  assert.equal(undo1.canUndo, true);
  const undo2 = history.undo();
  assert.equal(undo2.revision, 1);
  assert.equal(undo2.canUndo, false);
  assert.equal(undo2.template, 'business');
  assert.equal(history.undo(), null);

  // Guardrails: cannot delete last slide or disable last enabled slide
  const singleDeck = normalizeBlueprint({ title: '单页', slides: [{ id: 'only', layout: 'cover', title: '单页' }] });
  const guardDel = applyBlueprintPatch(singleDeck, { op: 'removeSlide', slideId: 'only' });
  assert.equal(guardDel.appliedCount, 0);
  const guardDis = applyBlueprintPatch(singleDeck, { op: 'toggleSlide', slideId: 'only', enabled: false });
  assert.equal(guardDis.appliedCount, 0);

  // 9B prompt & tolerant parser (<think> blocks + markdown fences + garbage safety)
  const promptPack = buildBlueprintPatchPrompt(initial, '把第三页改成对比页');
  assert.ok(promptPack.system.includes('setSlideLayout'));
  assert.ok(promptPack.prompt.includes('id=s-3'));

  const llmRaw = `<think>分析用户指令，需要把第3页改成对比并切换极光紫蓝主题。</think>
\`\`\`json
{"patches":[{"op":"setSlideLayout","slideId":"s-3","layout":"compare"},{"op":"setTheme","template":"aurora"},{"op":"evilOp","foo":1}]}
\`\`\``;
  const llmParsed = parseLlmBlueprintPatches(llmRaw, initial);
  assert.equal(llmParsed.length, 2);
  assert.equal(llmParsed[0].layout, 'compare');
  assert.equal(llmParsed[1].template, 'aurora');

  assert.deepEqual(parseLlmBlueprintPatches('<think>unclosed thinking', initial), []);
  assert.deepEqual(parseLlmBlueprintPatches('not json at all', initial), []);
});

// ---------------------------------------------------------------------------
// 4. Deterministic Self-Critique Audit & Monotonic Score Improvement Proof
// ---------------------------------------------------------------------------

test('ppt-audit scores flawed deck, guarantees monotonic improvement, and refines phrasing safely', async () => {
  const longBullet = '端侧离线大模型在企业办公场景中能够实现零云端依赖的本地文档融合、图表自动抽取与多轮交互式精修并保持极高的数据隐私安全保障能力';
  const flawed = normalizeBlueprint({
    title: '季度经营汇报',
    template: 'business',
    sourceFiles: [{ path: '/tmp/report.docx', name: '季度经营报告.docx', kind: 'word' }],
    slides: [
      { id: 's-1', layout: 'cover', title: '季度经营汇报' },
      {
        id: 's-2',
        layout: 'pillars',
        title: '核心业务进展汇总',
        points: [
          `华东区销售额 1,467万元：${longBullet}`,
          `客户续约率 91%：${longBullet}`,
          `客户满意度 4.6分：${longBullet}`,
          `推理耗时 380ms：${longBullet}`,
          `新增企业客户 128家：${longBullet}`,
          `项目回款率 95%：${longBullet}`,
          `成本下降 18%：${longBullet}`,
        ],
      },
      {
        id: 's-3',
        layout: 'pillars',
        title: '渠道拓展策略',
        points: ['直销团队扩大覆盖', '伙伴体系分层激励', '标杆案例联合推广'],
      },
      {
        id: 's-4',
        layout: 'table',
        title: '区域季度营收对比',
        table: {
          headers: ['区域', 'Q3(万)', 'Q4(万)', '同比'],
          rows: [
            ['华东', '128.4', '168.5', '+31.2%'],
            ['华北', '95.0', '112.0', '+17.9%'],
            ['华南', '88.6', '98.2', '+10.8%'],
            ['西南', '52.0', '71.4', '+37.3%'],
          ],
        },
      },
    ],
  });

  const beforeAudit = auditBlueprint(flawed);
  assert.ok(beforeAudit.scoreBefore <= 72, `expected low initial score, got ${beforeAudit.scoreBefore}`);
  assert.ok(beforeAudit.suggestions.length >= 4, `expected >= 4 suggestions, got ${beforeAudit.suggestions.length}`);
  assert.ok(beforeAudit.scoreAfterProjected > beforeAudit.scoreBefore);

  // Applying all suggestions MUST satisfy updatedAudit.scoreBefore === originalAudit.scoreAfterProjected
  const applied = applyBlueprintPatch(flawed, beforeAudit.suggestions.map((s) => s.patch));
  const afterAudit = auditBlueprint(applied.blueprint);
  assert.equal(afterAudit.scoreBefore, beforeAudit.scoreAfterProjected);
  assert.ok(afterAudit.scoreBefore >= beforeAudit.scoreBefore + 15);
  assert.equal(scoreBlueprint(applied.blueprint).score, beforeAudit.scoreAfterProjected);

  // Optional 9B phrasing refinement preserves executable patches verbatim
  const targetId = beforeAudit.suggestions[0].id;
  const origPatches = JSON.stringify(beforeAudit.suggestions.map((s) => s.patch));
  const refined = await refineAuditWithLlm(beforeAudit, flawed, {
    complete: async () => `<think>润色建议</think>{"refinements":[{"id":"${targetId}","title":"提炼第 2 页高密度文案","reason":"释放留白并保留完整数据至备注"}]}`,
  });
  assert.equal(refined.refinedByModel, true);
  assert.equal(refined.suggestions[0].title, '提炼第 2 页高密度文案');
  assert.equal(JSON.stringify(refined.suggestions.map((s) => s.patch)), origPatches);

  // Offline / failing complete degrades gracefully
  const fallback = await refineAuditWithLlm(beforeAudit, flawed, {
    complete: async () => { throw new Error('offline'); },
  });
  assert.equal(fallback.refinedByModel, false);
  assert.equal(fallback.suggestions.length, beforeAudit.suggestions.length);
});

// ---------------------------------------------------------------------------
// 5. All 11 Layouts x 4 Chart Types (incl. Negatives & CN) x 8 Themes + inspectPptx
// ---------------------------------------------------------------------------

test('blueprintToPptx compiles all 11 layouts, 4 chart types, negatives, disabled slide, notes & 8 themes verified by JSZip + inspectPptx', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhidian-ppt-11layouts-'));
  try {
    const pngPath = path.join(tmpDir, 'hero-visual.png');
    const pngBuf = makeGradientPng(120, 80, 12);
    fs.writeFileSync(pngPath, pngBuf);
    assert.deepEqual(readDirectImage(pngBuf), { mime: 'image/png', w: 120, h: 80 });

    const masterBlueprint = normalizeBlueprint({
      title: '全能 11 版式演示总览',
      subtitle: '覆盖全部版式与 4 类原生图表',
      template: 'tech-dark',
      audience: 'executive',
      sourceFiles: [
        { path: pngPath, name: 'hero-visual.png', kind: 'image' },
        { path: path.join(tmpDir, 'finance.xlsx'), name: 'finance.xlsx', kind: 'sheet' },
      ],
      slides: [
        { id: 's-1', layout: 'cover', title: '全能 11 版式演示总览', subtitle: '端侧 9B 离线工坊', sourceRefs: ['finance.xlsx'], notes: '封面演讲备注' },
        { id: 's-2', layout: 'agenda', title: '内容目录', points: ['核心支柱', 'Bento卡片', '方案对比', 'KPI指标', '路线图', '数据图表'] },
        { id: 's-3', layout: 'pillars', title: '三大核心支柱', points: ['端侧推理：毫秒级响应', '原生图表：可编辑 OOXML', '视觉自检：一键提分'], notes: '支柱页备注', sourceRefs: ['report.docx'] },
        { id: 's-4', layout: 'bento', title: 'Bento 能力矩阵', points: ['核心优势：零云端依赖', '多模态融合：文档表格图片合一', '主题换肤：8 套专业美学'] },
        { id: 's-5', layout: 'compare', title: '升级前后对比', leftTitle: 'v0.5 单次生成', leftPoints: ['固定模板不可微调', '表格不支持原生图表'], rightTitle: 'v0.6 交互蓝图工坊', rightPoints: ['多轮自然语言精修', '原生 4 类图表与自检评分'] },
        { id: 's-6', layout: 'kpi-wall', title: '核心经营 KPI', kpis: [{ label: 'Q4 营收', value: '450.1万', delta: '+31.2%' }, { label: '续约率', value: '91.5%', delta: '+4.2%' }, { label: '异常波动', value: '-8.4%', delta: '-8.4%' }], points: ['华东区贡献最大增量，西南区增速领跑'] },
        { id: 's-7', layout: 'timeline', title: '季度推进路线图', milestones: [{ phase: 'Q1', title: '架构升级', detail: '完成 9B 融合模型适配' }, { phase: 'Q2', title: '工坊闭环', detail: '打通 PPT/表格/图像联动' }, { phase: 'Q3', title: '全面交付', detail: '发布离线桌面套件' }] },
        {
          id: 's-8',
          layout: 'chart',
          title: '净增长柱状图（含负值与小数）',
          chart: {
            type: 'bar',
            categories: ['华东', '华北', '华南', '西北'],
            series: [{ name: '净增量(万)', values: [120.5, 64.2, -18.5, 42.0] }],
          },
          points: ['华东净增 120.5 万领先', '西北受季节因素短暂回落 -18.5 万'],
          sourceRefs: ['finance.xlsx'],
        },
        {
          id: 's-9',
          layout: 'chart',
          title: '月度营收趋势折线图',
          chart: {
            type: 'line',
            categories: ['1月', '2月', '3月', '4月'],
            series: [
              { name: '实际营收', values: [105, 132, 168, 214.5] },
              { name: '目标营收', values: [100, 125, 160, 200] },
            ],
          },
        },
        {
          id: 's-10',
          layout: 'chart',
          title: '区域份额饼图',
          chart: {
            type: 'pie',
            categories: ['华东', '华北', '华南', '其他'],
            series: [{ name: '占比', values: [45, 25, 20, 10] }],
          },
        },
        {
          id: 's-11',
          layout: 'chart',
          title: '渠道构成环形图',
          chart: {
            type: 'doughnut',
            categories: ['直销', '渠道', '生态'],
            series: [{ name: '份额', values: [50, 30, 20] }],
          },
        },
        {
          id: 's-12',
          layout: 'table',
          title: '部门预算明细表',
          table: {
            headers: ['部门', '预算(万)', '实际(万)', '达成率'],
            rows: [
              ['研发部', '320', '305', '95.3%'],
              ['市场部', '180', '210', '116.7%'],
            ],
          },
        },
        {
          id: 's-13',
          layout: 'hero-image',
          title: '产品视觉主图',
          imagePath: pngPath,
          imageCaption: '实时 RGBA 渲染样张',
          points: ['高对比度暗黑质感', '保持原始宽高比不拉伸'],
        },
        {
          id: 's-disabled',
          enabled: false,
          layout: 'bento',
          title: '已停用的隐藏页不应导出',
          points: ['隐藏内容'],
        },
        {
          id: 's-14',
          layout: 'closing',
          title: '感谢聆听',
          subtitle: 'THANK YOU FOR WATCHING',
          points: ['启动 Q1 试点', '收集用户反馈'],
        },
      ],
    });

    const masterBefore = JSON.stringify(masterBlueprint);
    const compiled = await blueprintToPptx(masterBlueprint);
    assert.equal(JSON.stringify(masterBlueprint), masterBefore, 'blueprintToPptx must never mutate caller blueprint');
    assert.equal(compiled.slides, 14);
    assert.equal(compiled.skippedSlides, 1);
    assert.equal(compiled.charts, 4);
    assert.equal(compiled.media, 1);

    // Raw JSZip verification (dynamic chart*.xml matching, zero NaN/undefined)
    const zip = await JSZip.loadAsync(compiled.buffer);
    const chartParts = Object.keys(zip.files).filter((k) => /^ppt\/charts\/chart\d+\.xml$/.test(k));
    assert.equal(chartParts.length, 4);
    for (const [name, entry] of Object.entries(zip.files)) {
      if (!entry.dir && name.endsWith('.xml')) {
        const xml = await entry.async('string');
        assert.equal(/\bNaN\b|\bundefined\b/.test(xml), false, `XML ${name} must not contain NaN or undefined`);
      }
    }

    // Pure-Node inspectPptx verification (including numeric ordering past slide 10)
    const insp = await inspectPptx(compiled.buffer);
    assert.equal(insp.slideCount, 14);
    assert.deepEqual(insp.slides.map((s) => s.index), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
    assert.ok(insp.slides[13].texts.some((t) => t.includes('感谢聆听')));
    assert.equal(insp.charts.length, 4);
    assert.equal(insp.media.length, 1);
    assert.equal(insp.slides.some((s) => s.texts.some((t) => t.includes('已停用的隐藏页'))), false);

    // Inherited dark theme bgColor on CONTENT slides & explicit cover bgColor
    const darkTheme = documentTheme('tech-dark');
    assert.equal(insp.slides[0].bgColor, darkTheme.cover);
    assert.equal(insp.slides[2].bgColor, darkTheme.slideBg);
    assert.ok(insp.slides[2].colors.includes(darkTheme.surface), 'dark content slide must preserve theme.surface token');

    // Verify all 4 chart types, CN categories (multiLvlStrCache & strCache), floats & negatives
    const byType = new Map(insp.charts.map((c) => [c.type, c]));
    assert.deepEqual(byType.get('bar').categories, ['华东', '华北', '华南', '西北']);
    assert.deepEqual(byType.get('bar').series[0].values, [120.5, 64.2, -18.5, 42]);
    assert.equal(byType.get('bar').barDir, 'col');

    assert.deepEqual(byType.get('line').categories, ['1月', '2月', '3月', '4月']);
    assert.equal(byType.get('line').series.length, 2);
    assert.deepEqual(byType.get('line').series[0].values, [105, 132, 168, 214.5]);

    assert.deepEqual(byType.get('pie').categories, ['华东', '华北', '华南', '其他']);
    assert.deepEqual(byType.get('pie').series[0].values, [45, 25, 20, 10]);
    assert.ok(byType.get('pie').series[0].sliceColors.length >= 4);

    assert.deepEqual(byType.get('doughnut').categories, ['直销', '渠道', '生态']);
    assert.equal(byType.get('doughnut').holeSize, 55);

    // Table slide inspection
    const tableSlide = insp.slides[11];
    assert.equal(tableSlide.hasTable, true);
    assert.equal(tableSlide.tableRows.length, 3);
    assert.equal(tableSlide.tableRows[1][0], '研发部');
    assert.ok(tableSlide.tables[0].bounds.wPct > 70);

    // Hero-image inspection (no directory entry leak, valid dataUrl & bounds)
    assert.equal(insp.media[0].mime, 'image/png');
    assert.ok(insp.media[0].bytes > 50);
    assert.ok(insp.media[0].dataUrl.startsWith('data:image/png;base64,'));
    const imgSlide = insp.slides[12];
    assert.equal(imgSlide.mediaRefs.length, 1);
    assert.equal(imgSlide.images.length, 1);
    assert.ok(imgSlide.images[0].bounds.wPct > 10 && imgSlide.images[0].bounds.hPct > 10);

    // Speaker notes body-only extraction (must include notes & sourceRefs, must NOT leak slide number "3")
    const pillarsSlide = insp.slides[2];
    assert.ok(pillarsSlide.notes.includes('支柱页备注'));
    assert.ok(pillarsSlide.notes.includes('report.docx'));
    assert.equal(/^\s*3\s*$/.test(pillarsSlide.notes), false);

    // Pie with negative value honestly falls back to bar with warning
    const negPieDeck = normalizeBlueprint({
      title: '负值饼图降级测试',
      slides: [{
        id: 'neg-pie',
        layout: 'chart',
        title: '盈亏构成',
        chart: { type: 'pie', categories: ['业务A', '业务B'], series: [{ name: '利润', values: [80, -25] }] },
      }],
    });
    const negPieCompiled = await blueprintToPptx(negPieDeck);
    assert.ok(negPieCompiled.warnings.some((w) => w.slideId === 'neg-pie'));
    const negPieInsp = await inspectPptx(negPieCompiled.buffer);
    assert.equal(negPieInsp.charts[0].type, 'bar');

    // All 8 DOCUMENT_THEMES compile cleanly with distinct cover/slideBg/accent tokens
    for (const theme of DOCUMENT_THEMES) {
      const themed = await blueprintToPptx({
        title: `${theme.label}测试`,
        template: theme.id,
        slides: [
          { id: 'c', layout: 'cover', title: `${theme.label}封面` },
          { id: 'p', layout: 'pillars', title: '要点', points: ['一：清晰层次', '二：专业配色', '三：结构平衡'] },
        ],
      });
      const tInsp = await inspectPptx(themed.buffer);
      assert.equal(tInsp.slideCount, 2);
      assert.equal(tInsp.slides[0].bgColor, theme.cover);
      assert.equal(tInsp.slides[1].bgColor, theme.slideBg);
      assert.ok(tInsp.slides[1].colors.includes(theme.accent), `theme ${theme.id} missing accent ${theme.accent}`);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 6. Full PptStudioService Multi-Modal Lifecycle, Presets, Handoffs & Post-Export Persistence
// ---------------------------------------------------------------------------

test('PptStudioService end-to-end: multi-modal draft (docx+xlsx+pdf+md+png+CJK PDF), refine, audit, export, persist, handoffs & undo', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhidian-ppt-studio-e2e-'));
  const outDir = path.join(tmpDir, 'exports');
  try {
    const docxPath = path.join(tmpDir, '季度总结.docx');
    const xlsxPath = path.join(tmpDir, '区域营收.xlsx');
    const csvPath = path.join(tmpDir, '部门预算.csv');
    const mdPath = path.join(tmpDir, '发布计划.md');
    const pdfPath = path.join(tmpDir, 'brief.pdf');
    const png1Path = path.join(tmpDir, '主视觉.png');
    const png2Path = path.join(tmpDir, '修图成品.png');

    await makeRealDocx(docxPath);
    const xlsxBuf = await writeXlsx([{
      name: '区域营收',
      rows: [
        ['区域', 'Q3(万)', 'Q4(万)', '同比'],
        ['华东', '128.4', '168.5', '+31.2%'],
        ['华北', '95.0', '112.0', '+17.9%'],
        ['华南', '88.6', '98.2', '+10.8%'],
        ['西南', '52.0', '71.4', '+37.3%'],
      ],
    }]);
    fs.writeFileSync(xlsxPath, xlsxBuf);
    fs.writeFileSync(csvPath, '部门,预算,实际,达成率\n研发,320,305,95.3%\n市场,180,210,116.7%\n', 'utf8');
    fs.writeFileSync(mdPath, '# 发布计划\n\n## 核心亮点\n- 9B 端侧融合模型 3.89GB 轻量部署\n- 多工坊原生联动一键出稿\n\n## 风险与对策\n- 模型内存波动：启用按需上下文预算\n- 弱网离线场景：全量确定性引擎兜底\n', 'utf8');
    await makeRealAsciiPdf(pdfPath);
    fs.writeFileSync(png1Path, makeGradientPng(120, 80, 5));
    fs.writeFileSync(png2Path, makeGradientPng(160, 100, 77));

    const studio = new PptStudioService({ documentsDir: tmpDir });

    // Multi-modal draft from 5 genuine files
    const drafted = await studio.draft({
      files: [docxPath, xlsxPath, pdfPath, mdPath, png1Path],
      template: 'business',
      audience: 'executive',
    });
    assert.equal(drafted.ok, true);
    const bp = drafted.blueprint;
    assert.equal(bp.sourceFiles.length, 5);
    assert.equal(bp.slides[0].layout, 'cover');
    assert.equal(bp.slides.some((s) => s.layout === 'agenda'), true);
    assert.equal(bp.slides.some((s) => s.layout === 'kpi-wall'), true);
    assert.equal(bp.slides.some((s) => s.layout === 'chart'), true);
    assert.equal(bp.slides.some((s) => s.layout === 'hero-image'), true);
    assert.equal(bp.slides[bp.slides.length - 1].layout, 'closing');
    for (const s of bp.slides.filter((x) => x.layout !== 'cover' && x.layout !== 'closing')) {
      assert.ok(Array.isArray(s.sourceRefs) && s.sourceRefs.length >= 1, `slide ${s.id} must track sourceRefs`);
    }

    // Export v1 + path-string inspectPptx verification
    const exp1 = await studio.exportPptx({ blueprintId: bp.id, outputDir: outDir });
    assert.equal(exp1.ok, true);
    assert.equal(fs.existsSync(exp1.path), true);
    assert.ok(exp1.slides >= 6);
    assert.ok(exp1.charts >= 1);
    assert.ok(exp1.media >= 1);
    assert.equal(exp1.inspection.slideCount, exp1.slides);
    const diskInsp = await inspectPptx(exp1.path);
    assert.equal(diskInsp.slideCount, exp1.slides);
    assert.equal(diskInsp.charts.length, exp1.charts);
    const v1Bytes = fs.readFileSync(exp1.path);

    // CRITICAL: Session MUST persist after export for cross-studio handoffs & re-theming!
    assert.notEqual(studio.get({ blueprintId: bp.id }), null);

    // 9B LLM fallback path in PptStudioService.refine() for open-ended instruction
    const llmRefined = await studio.refine({
      blueprintId: bp.id,
      instruction: '让整套文稿更有杂志高级感',
      complete: async () => '<think>切到杂志风</think>{"patches":[{"op":"setTheme","template":"editorial"}]}',
    });
    assert.equal(llmRefined.ok, true);
    assert.equal(llmRefined.blueprint.template, 'editorial');
    const backToBusiness = studio.undo({ blueprintId: bp.id });
    assert.equal(backToBusiness.ok, true);
    assert.equal(backToBusiness.blueprint.template, 'business');

    // Service-level audit + 1-click patch application loop on a dense draft
    const denseDraft = await studio.draft({
      files: [],
      title: '密集评审测试',
      extraSlides: [
        {
          id: 'd-1',
          layout: 'pillars',
          title: '密集要点页',
          points: [
            '核心指标营收增长达到 1,467万元，并且覆盖全国主要大区客户群体的多轮深度交付与续约追踪分析',
            '续约率提升至 91%，体现了离线本地化部署在政企客户中的高信任度与高留存率优势特征',
            '端侧模型响应延迟降低至 380ms，显著缩短了日常桌面文件整理和文稿生成等待时间',
            '研发团队完成 8 套高定主题视觉系统落地，支持一键实时换肤与深浅色自适应对比度',
            '表格工坊原生支持公式写入与图表自动推断，实现跨文件一键汇总为高管决策简报',
            '视觉自检引擎内置可验证打分闭环，确保每条建议都可一键应用并稳定抬升呈现评分',
          ],
        },
        { id: 'd-2', layout: 'pillars', title: '重复版式页', points: ['要点一', '要点二', '要点三'] },
      ],
    });
    assert.equal(denseDraft.ok, true);
    const svcAudit1 = await studio.audit({ blueprintId: denseDraft.blueprint.id });
    assert.equal(svcAudit1.ok, true);
    assert.ok(svcAudit1.suggestions.length >= 2);
    assert.ok(svcAudit1.scoreAfterProjected > svcAudit1.scoreBefore);
    const svcFixed = await studio.refine({
      blueprintId: denseDraft.blueprint.id,
      patch: svcAudit1.suggestions.map((s) => s.patch),
    });
    assert.equal(svcFixed.ok, true);
    const svcAudit2 = await studio.audit({ blueprintId: denseDraft.blueprint.id });
    assert.equal(svcAudit2.scoreBefore, svcAudit1.scoreAfterProjected);

    // Cross-studio handoff 1: Image Studio attachImage (sync)
    const attached = studio.attachImage({ blueprintId: bp.id, imagePath: png2Path, caption: '精修渐变海报' });
    assert.equal(attached.ok, true);
    assert.equal(attached.blueprint.canUndo, true);
    assert.ok(attached.blueprint.slides.some((s) => s.imagePath === png2Path && s.imageCaption === '精修渐变海报'));

    // Cross-studio handoff 2: Sheet Studio / Diff Studio appendSlides (sync, inserts before closing)
    const appended = studio.appendSlides({
      blueprintId: bp.id,
      slides: [{
        layout: 'chart',
        title: '预算执行追加图',
        chart: { type: 'bar', categories: ['研发', '市场'], series: [{ name: '实际', values: [305, 210] }] },
      }],
      sourceFiles: [{ path: csvPath, name: '部门预算.csv', kind: 'sheet' }],
    });
    assert.equal(appended.ok, true);
    assert.equal(appended.blueprint.slides[appended.blueprint.slides.length - 1].layout, 'closing');
    assert.equal(appended.blueprint.slides[appended.blueprint.slides.length - 2].title, '预算执行追加图');

    // Re-theme via refine & re-export v2 (collision-safe path, never overwrites v1!)
    const rethemed = await studio.refine({ blueprintId: bp.id, instruction: '换成极光紫蓝模板，加一页上线保障清单' });
    assert.equal(rethemed.ok, true);
    assert.equal(rethemed.blueprint.template, 'aurora');
    assert.ok(rethemed.diffSummary.includes('极光紫蓝'));

    const exp2 = await studio.exportPptx({ blueprintId: bp.id, outputDir: outDir });
    assert.equal(exp2.ok, true);
    assert.notEqual(exp2.path, exp1.path, 're-export must use collision-safe freePath and never overwrite v1');
    assert.deepEqual(fs.readFileSync(exp1.path), v1Bytes, 'v1 file must remain completely untouched');
    assert.equal(exp2.inspection.slides[0].bgColor, documentTheme('aurora').cover);
    assert.ok(exp2.charts >= exp1.charts + 1);

    // Undo restores pre-retheme revision cleanly
    const undone = studio.undo({ blueprintId: bp.id });
    assert.equal(undone.ok, true);
    assert.equal(undone.blueprint.template, 'business');

    // Pure-Node CJK PDF ingestion using real repo fixture promo/fixtures/销售数据.pdf
    const cjkPdfPath = path.resolve('promo/fixtures/销售数据.pdf');
    if (fs.existsSync(cjkPdfPath)) {
      const cjkDraft = await studio.draft({ files: [cjkPdfPath], template: 'morandi' });
      assert.equal(cjkDraft.ok, true);
      const allText = JSON.stringify(cjkDraft.blueprint.slides);
      assert.ok(/第\s*1\s*页|报告/.test(allText), 'pure-Node pdfjs-dist must extract CJK text from 销售数据.pdf');
    }

    // Presets: weekly-report & legal-review (including extraSlides-only draft with empty files)
    const weekly = await studio.draft({ files: [mdPath], preset: 'weekly-report' });
    assert.equal(weekly.ok, true);
    assert.ok(weekly.blueprint.slides[0].eyebrow.includes('WEEKLY DIGEST'));

    const legal = await studio.draft({
      files: [],
      preset: 'legal-review',
      title: '服务协议法务评审',
      extraSlides: [{
        layout: 'compare',
        title: '违约金条款差异',
        leftTitle: '原版',
        leftPoints: ['违约金上限 10%'],
        rightTitle: '修订版',
        rightPoints: ['违约金上限 30%（高风险）'],
      }],
    });
    assert.equal(legal.ok, true);
    assert.ok(legal.blueprint.slides[0].eyebrow.includes('LEGAL REVIEW'));
    assert.equal(legal.blueprint.slides.some((s) => s.title === '违约金条款差异'), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 7. Additive Sheet Support in filesToPptx() + Trap T1 Guard
// ---------------------------------------------------------------------------

test('filesToPptx supports native sheet (.xlsx & .csv) slides while Trap T1 keeps tools-basic unchanged', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhidian-pptx-sheet-'));
  try {
    const xlsxPath = path.join(tmpDir, 'sales.xlsx');
    const csvPath = path.join(tmpDir, 'costs.csv');
    fs.writeFileSync(xlsxPath, await writeXlsx([{
      name: 'Q4明细',
      rows: [['产品', '销量', '毛利'], ['指点Pro', '1280', '86.5万'], ['指点Lite', '2450', '64.2万']],
    }]));
    fs.writeFileSync(csvPath, '科目,预算,实际\n算力,120,108\n人力,450,445\n', 'utf8');

    const sheetFiles = describeFiles([xlsxPath, csvPath]);
    const deck = await filesToPptx(sheetFiles, { outlineOf }, { title: '财务汇总', template: 'business' });
    assert.ok(deck.slides >= 4);
    assert.deepEqual(deck.used, ['sales.xlsx', 'costs.csv']);

    const insp = await inspectPptx(deck.buffer);
    const allTexts = insp.slides.flatMap((s) => s.texts).join(' ');
    assert.ok(allTexts.includes('指点Pro'));
    assert.ok(allTexts.includes('86.5万'));
    assert.ok(allTexts.includes('算力'));
    assert.ok(insp.slides.some((s) => s.hasTable));

    // Trap T1 verification: tools-basic.js files.pptx MUST NOT apply to standalone .xlsx or .csv!
    const pptxAction = basicActions.find((a) => a.id === 'files.pptx');
    assert.ok(pptxAction);
    assert.equal(pptxAction.applies({ kind: 'files', files: describeFiles([xlsxPath]), has: {} }), false);
    assert.equal(pptxAction.applies({ kind: 'files', files: describeFiles([csvPath]), has: {} }), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 8. Iteration 2 Regression Suite (Defects #1 - #13)
// ---------------------------------------------------------------------------

function wcagLuminance(hex) {
  const c = String(hex || '000000').replace(/^#/, '').toUpperCase();
  const rgb = [0, 2, 4].map((o) => {
    const s = parseInt(c.slice(o, o + 2), 16) / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

function wcagContrast(hexA, hexB) {
  const l1 = wcagLuminance(hexA);
  const l2 = wcagLuminance(hexB);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

async function assertAllZipXmlWellFormed(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const illegalCtrl = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/;
  const loneSurrogate = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
  let checked = 0;
  for (const [name, entry] of Object.entries(zip.files)) {
    if (entry.dir || (!name.endsWith('.xml') && !name.endsWith('.rels'))) continue;
    const xml = await entry.async('string');
    assert.equal(illegalCtrl.test(xml), false, `${name} contains illegal XML 1.0 control char`);
    assert.equal(loneSurrogate.test(xml), false, `${name} contains lone UTF-16 surrogate`);
    assert.equal(xml.includes('\uFFFD'), false, `${name} contains U+FFFD mojibake from lone surrogate`);
    const errs = [];
    new DOMParser({
      onError: (level, msg) => {
        if (level === 'error' || level === 'fatalError') errs.push(`${level}: ${msg}`);
      },
    }).parseFromString(xml, 'text/xml');
    assert.deepEqual(errs, [], `${name} failed strict XML parsing: ${errs.join('; ')}`);
    checked++;
  }
  assert.ok(checked >= 5, 'expected multiple OOXML XML parts to be validated');
}

function assertAuditInvariants(bp, label) {
  const res = auditBlueprint(bp);
  assert.ok(res.suggestions.length >= 1, `${label}: expected >= 1 suggestion, got 0 (scoreBefore=${res.scoreBefore})`);
  assert.ok(
    res.scoreAfterProjected > res.scoreBefore,
    `${label}: expected scoreAfterProjected (${res.scoreAfterProjected}) > scoreBefore (${res.scoreBefore})`,
  );
  // Exact batch re-score identity
  const batch = applyBlueprintPatch(bp, res.suggestions.map((s) => s.patch));
  const batchScore = scoreBlueprint(batch.blueprint).score;
  assert.equal(batchScore, res.scoreAfterProjected, `${label}: batch re-score must equal scoreAfterProjected`);
  // Every single suggestion applied individually must NEVER regress scoreBefore
  for (const sug of res.suggestions) {
    const single = applyBlueprintPatch(bp, sug.patch);
    assert.ok(single.appliedCount > 0, `${label}: suggestion ${sug.id} must apply cleanly`);
    const singleScore = scoreBlueprint(single.blueprint).score;
    assert.ok(
      singleScore >= res.scoreBefore,
      `${label}: individual suggestion ${sug.id} regressed score ${res.scoreBefore} -> ${singleScore}`,
    );
  }
  return res;
}

test('defect #1: audit resolves cap-saturation, score-0 mega-deck, individual splitSlide non-regression & 11-12 bullet condense', async () => {
  const longText = '端侧离线大模型在企业办公场景中能够实现零云端依赖的本地文档融合、图表自动抽取与多轮交互式精修并保持极高的数据隐私安全保障能力';
  const makeTableSlide = (id, title) => ({
    id,
    layout: 'table',
    title,
    table: {
      headers: ['区域', 'Q3(万)', 'Q4(万)'],
      rows: [['华东', '128', '168'], ['华北', '95', '112'], ['华南', '88', '98']],
    },
  });

  // 1a. 4 overly dense slides
  const dense4 = normalizeBlueprint({
    title: '四页长文案',
    slides: [
      { id: 's-1', layout: 'cover', title: '四页长文案' },
      { id: 's-2', layout: 'pillars', title: '一', points: [longText, longText] },
      { id: 's-3', layout: 'bento', title: '二', points: [longText, longText] },
      { id: 's-4', layout: 'pillars', title: '三', points: [longText, longText] },
      { id: 's-5', layout: 'bento', title: '四', points: [longText, longText] },
      { id: 's-6', layout: 'closing', title: '感谢聆听' },
    ],
  });
  const resDense4 = assertAuditInvariants(dense4, 'dense4');
  assert.ok(resDense4.suggestions.some((s) => s.patch.op === 'condenseSlide'));

  // 1b. 6 consecutive identical pillars layouts
  const repeat6 = normalizeBlueprint({
    title: '六连相同版式',
    slides: [
      { id: 's-1', layout: 'cover', title: '六连相同版式' },
      ...Array.from({ length: 6 }, (_, i) => ({
        id: `s-${i + 2}`,
        layout: 'pillars',
        title: `章节 ${i + 1}`,
        points: ['简短要点一', '简短要点二', '简短要点三'],
      })),
      { id: 's-8', layout: 'closing', title: '感谢聆听' },
    ],
  });
  const resRepeat6 = assertAuditInvariants(repeat6, 'repeat6');
  assert.ok(resRepeat6.suggestions.some((s) => s.patch.op === 'setSlideLayout'));

  // 1c. 3 chartable numeric tables (0 charts)
  const tables3 = normalizeBlueprint({
    title: '三张数值表',
    slides: [
      { id: 's-1', layout: 'cover', title: '三张数值表' },
      makeTableSlide('s-2', '营收表A'),
      { id: 's-3', layout: 'pillars', title: '说明', points: ['简短说明一', '简短说明二'] },
      makeTableSlide('s-4', '营收表B'),
      { id: 's-5', layout: 'bento', title: '策略', points: ['简短策略一', '简短策略二'] },
      makeTableSlide('s-6', '营收表C'),
      { id: 's-7', layout: 'closing', title: '感谢聆听' },
    ],
  });
  const resTables3 = assertAuditInvariants(tables3, 'tables3');
  const chartSugs = resTables3.suggestions.filter((s) => s.patch.op === 'convertTableToChart');
  assert.equal(chartSugs.length, 2, '3 chartable tables should emit 2 chart upgrade suggestions');

  // 1d. 4 overloaded 7-bullet slides
  const over4 = normalizeBlueprint({
    title: '四页过密要点',
    slides: [
      { id: 's-1', layout: 'cover', title: '四页过密要点' },
      ...Array.from({ length: 4 }, (_, i) => ({
        id: `s-${i + 2}`,
        layout: i % 2 === 0 ? 'pillars' : 'bento',
        title: `过密页 ${i + 1}`,
        points: Array.from({ length: 7 }, (_, j) => `要点 ${j + 1}：简短描述`),
      })),
      { id: 's-6', layout: 'closing', title: '感谢聆听' },
    ],
  });
  const resOver4 = assertAuditInvariants(over4, 'over4');
  assert.ok(resOver4.suggestions.some((s) => s.patch.op === 'splitSlide'));

  // 1e. 15-slide mega-dense overloaded deck (score-0 / near-0 paralysis regression)
  const mega15 = normalizeBlueprint({
    title: '超载十五页汇报',
    sourceFiles: [{ path: '/tmp/mega.docx', name: 'mega.docx', kind: 'word' }],
    slides: [
      { id: 's-1', layout: 'cover', title: '超载十五页汇报' },
      ...Array.from({ length: 5 }, (_, i) => ({
        id: `p-${i + 1}`,
        layout: 'pillars',
        title: `密集支柱 ${i + 1}`,
        points: Array.from({ length: 8 }, (_, j) => `指标${j + 1}销售额 ${100 + j * 10}万：${longText}`),
      })),
      makeTableSlide('t-1', '数值表 1'),
      makeTableSlide('t-2', '数值表 2'),
      makeTableSlide('t-3', '数值表 3'),
      ...Array.from({ length: 6 }, (_, i) => ({
        id: `b-${i + 1}`,
        layout: 'bento',
        title: `密集卡片 ${i + 1}`,
        points: Array.from({ length: 8 }, (_, j) => `卡片要点 ${j + 1}：${longText}`),
      })),
    ],
  });
  const resMega = assertAuditInvariants(mega15, 'mega15');
  assert.ok(resMega.suggestions.length >= 3, `expected >= 3 suggestions on mega15, got ${resMega.suggestions.length}`);

  // Literal score-0 saturation check (every content slide saturated across all dimensions)
  const scoreZeroDeck = normalizeBlueprint({
    title: '绝对零分饱和文稿',
    sourceFiles: [{ path: '/tmp/zero.docx', name: 'zero.docx', kind: 'word' }],
    slides: [
      { id: 'z-cover', layout: 'cover', title: '绝对零分饱和文稿' },
      ...Array.from({ length: 12 }, (_, i) => ({
        id: `zp-${i + 1}`,
        layout: 'pillars',
        title: `饱和页 ${i + 1}`,
        points: Array.from({ length: 8 }, (_, j) => `销售额 ${200 + j}万：${longText}`),
      })),
      { ...makeTableSlide('zt-1', '饱和表1'), points: Array.from({ length: 7 }, (_, j) => `附注${j}`) },
      { ...makeTableSlide('zt-2', '饱和表2'), points: Array.from({ length: 7 }, (_, j) => `附注${j}`) },
    ],
  });
  const resZero = assertAuditInvariants(scoreZeroDeck, 'scoreZeroDeck');
  assert.equal(resZero.scoreBefore, 0, 'scoreZeroDeck should exercise true scoreBefore === 0');
  assert.ok(resZero.suggestions.length >= 3);

  // 1f. Individual splitSlide non-regression when followed by bento slide
  const deckB4 = normalizeBlueprint({
    title: '单独拆分不回退测试',
    slides: [
      { id: 's-1', layout: 'cover', title: '单独拆分不回退测试' },
      {
        id: 's-2',
        layout: 'pillars',
        title: '长要点页',
        points: Array.from({ length: 8 }, (_, i) => `核心要点 ${i + 1}：${longText}`),
      },
      { id: 's-3', layout: 'bento', title: '后续卡片页', points: ['简短结论一', '简短结论二'] },
      { id: 's-4', layout: 'closing', title: '感谢聆听' },
    ],
  });
  const resB4 = assertAuditInvariants(deckB4, 'deckB4');
  const splitSug = resB4.suggestions.find((s) => s.patch.op === 'splitSlide');
  assert.ok(splitSug, 'expected splitSlide suggestion on deckB4');
  const afterSoloSplit = applyBlueprintPatch(deckB4, splitSug.patch).blueprint;
  const contSlide = afterSoloSplit.slides.find((s) => s.id.startsWith('s-2-cont'));
  assert.ok(contSlide);
  assert.notEqual(contSlide.layout, 'pillars');
  assert.notEqual(contSlide.layout, 'bento', 'splitSlide must avoid next enabled slide layout (bento)');

  // 1g. condenseSlide handles 11 and 12 long bullets below 210 totalChars threshold
  for (const count of [11, 12]) {
    const bpMany = normalizeBlueprint({
      title: `${count}条长要点`,
      slides: [
        { id: 's-1', layout: 'cover', title: '封面' },
        {
          id: 's-2',
          layout: 'bento',
          title: '密集条目',
          points: Array.from({ length: count }, (_, i) => `第${i + 1}条非常冗长的说明内容用于验证十一条和十二条要点压缩后总字数必然低于两百一十字阈值`),
        },
      ],
    });
    const condensed = applyBlueprintPatch(bpMany, { op: 'condenseSlide', slideId: 's-2', maxChars: 42 });
    const pts = condensed.blueprint.slides[1].points;
    const total = pts.reduce((sum, p) => sum + [...p].length, 0);
    assert.ok(total <= 210, `condenseSlide on ${count} bullets left ${total} chars (> 210)`);
    assert.ok(condensed.blueprint.slides[1].notes.includes('精简前原文'));
  }

  // 1h. Clean deck stays 100 / 0 suggestions; non-numeric/date/semver/phone/leading-zero tables never suggest charts;
  // refineAuditWithLlm ignores tampered patch/slideId/severity/scores
  const cleanDeck = normalizeBlueprint({
    title: '洁净文稿',
    slides: [
      { id: 's-1', layout: 'cover', title: '洁净文稿' },
      { id: 's-2', layout: 'pillars', title: '核心方案', points: ['清晰简洁一', '清晰简洁二', '清晰简洁三'] },
      {
        id: 's-3',
        layout: 'table',
        title: '版本与联系方式清单',
        table: {
          headers: ['项目', '发布日期', '版本号', '联系电话', '工单编号'],
          rows: [
            ['核心引擎', '2026-01-15', 'v1.2.3', '13800138000', '00123'],
            ['文档工坊', '2026-02-20', 'v1.3.0', '13900139000', '00456'],
          ],
        },
      },
      { id: 's-4', layout: 'closing', title: '感谢聆听' },
    ],
  });
  const cleanAudit = auditBlueprint(cleanDeck);
  assert.equal(cleanAudit.scoreBefore, 100);
  assert.deepEqual(cleanAudit.suggestions, []);

  const tampered = await refineAuditWithLlm(resB4, deckB4, {
    complete: async () => JSON.stringify({
      scoreBefore: 99,
      scoreAfterProjected: 100,
      refinements: [{
        id: resB4.suggestions[0].id,
        slideId: 's-999',
        severity: 'low',
        patch: { op: 'removeSlide', slideId: 's-1' },
        title: '精简核心文案',
        reason: '压缩冗长表述提升可读性',
      }],
    }),
  });
  assert.equal(tampered.scoreBefore, resB4.scoreBefore);
  assert.equal(tampered.scoreAfterProjected, resB4.scoreAfterProjected);
  assert.equal(tampered.suggestions[0].slideId, resB4.suggestions[0].slideId);
  assert.equal(tampered.suggestions[0].severity, resB4.suggestions[0].severity);
  assert.deepEqual(tampered.suggestions[0].patch, resB4.suggestions[0].patch);
});

test('defect #2: exportPptx blocks path-traversal in EEXIST fallback & sanitizes Windows reserved multi-dot names', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhidian-ppt-sec-'));
  const nestedDir = path.join(tmpDir, 'nested', 'out');
  fs.mkdirSync(nestedDir, { recursive: true });
  const origDateNow = Date.now;
  try {
    const studio = new PptStudioService({ documentsDir: tmpDir });

    // 2a. Force EEXIST through all 5 freePath attempts with frozen timestamp and traversal title
    const travDraft = await studio.draft({
      files: [],
      title: '../../escape_test',
      extraSlides: [{ layout: 'pillars', title: '安全页', points: ['校验路径边界'] }],
    });
    assert.equal(travDraft.ok, true);

    const frozenTs = 1700000000000;
    const sanitizedStem = '_._escape_test';
    fs.writeFileSync(path.join(nestedDir, `${sanitizedStem}.pptx`), 'lock');
    for (let i = 2; i < 500; i++) {
      fs.writeFileSync(path.join(nestedDir, `${sanitizedStem} (${i}).pptx`), 'lock');
    }
    fs.writeFileSync(path.join(nestedDir, `${sanitizedStem}-${frozenTs}.pptx`), 'lock');

    Date.now = () => frozenTs;
    const travExp = await studio.exportPptx({ blueprintId: travDraft.blueprint.id, outputDir: nestedDir });
    Date.now = origDateNow;

    assert.equal(travExp.ok, true, `expected safe fallback export, got: ${travExp.error}`);
    const rel = path.relative(path.resolve(nestedDir), path.resolve(travExp.path));
    assert.ok(rel && !rel.startsWith('..') && !path.isAbsolute(rel), `exported path escaped nestedDir: ${travExp.path}`);
    assert.equal(fs.existsSync(path.join(tmpDir, `escape_test-${frozenTs}.pptx`)), false);

    // 2b. Windows reserved multi-dot filenames (CON.txt x2 collision, nul.report, COM1.v2)
    for (const badTitle of ['CON.txt', 'nul.report', 'COM1.v2']) {
      const resDraft = await studio.draft({
        files: [],
        title: badTitle,
        extraSlides: [{ layout: 'pillars', title: '保留名', points: ['测试'] }],
      });
      const exp = await studio.exportPptx({ blueprintId: resDraft.blueprint.id, outputDir: tmpDir });
      assert.equal(exp.ok, true);
      const base = path.basename(exp.path);
      assert.ok(base.startsWith('_'), `Windows reserved multi-dot name must be prefixed with _: got ${base}`);
      assert.equal(base.toLowerCase().startsWith(`${badTitle.split('.')[0].toLowerCase()}.`), false);
      if (badTitle === 'CON.txt') {
        const exp2 = await studio.exportPptx({ blueprintId: resDraft.blueprint.id, outputDir: tmpDir });
        assert.equal(exp2.ok, true);
        assert.equal(path.basename(exp2.path), '_CON.txt (2).pptx');
      }
    }
  } finally {
    Date.now = origDateNow;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('defect #3: inspectPptx respects namespace-aware r:id ordering in sldIdLst & custom slide XML filenames', async () => {
  const compiled = await blueprintToPptx({
    title: '顺序与自定义文件名测试',
    slides: [
      { id: 's-1', layout: 'cover', title: 'FIRST_SLIDE' },
      { id: 's-2', layout: 'pillars', title: 'SECOND_SLIDE', points: ['A', 'B'] },
      { id: 's-3', layout: 'closing', title: 'THIRD_SLIDE' },
    ],
  });

  // 3a. Reorder <p:sldIdLst> to [slide3, slide1, slide2]
  const zip1 = await JSZip.loadAsync(compiled.buffer);
  const presXml = await zip1.file('ppt/presentation.xml').async('string');
  const sldIds = [...presXml.matchAll(/<p:sldId\b[^>]*\/>/g)].map((m) => m[0]);
  assert.equal(sldIds.length, 3);
  const reorderedPres = presXml.replace(
    /<p:sldIdLst>[\s\S]*?<\/p:sldIdLst>/,
    `<p:sldIdLst>${sldIds[2]}${sldIds[0]}${sldIds[1]}</p:sldIdLst>`,
  );
  zip1.file('ppt/presentation.xml', reorderedPres);
  const bufReordered = await zip1.generateAsync({ type: 'nodebuffer' });

  const inspReordered = await inspectPptx(bufReordered);
  assert.equal(inspReordered.slideCount, 3);
  assert.ok(inspReordered.slides[0].texts.some((t) => t.includes('THIRD_SLIDE')));
  assert.ok(inspReordered.slides[1].texts.some((t) => t.includes('FIRST_SLIDE')));
  assert.ok(inspReordered.slides[2].texts.some((t) => t.includes('SECOND_SLIDE')));

  // 3b. Rename ppt/slides/slide1.xml -> ppt/slides/custom_first.xml
  const zip2 = await JSZip.loadAsync(compiled.buffer);
  const s1Xml = await zip2.file('ppt/slides/slide1.xml').async('string');
  const s1Rels = await zip2.file('ppt/slides/_rels/slide1.xml.rels').async('string');
  zip2.remove('ppt/slides/slide1.xml');
  zip2.remove('ppt/slides/_rels/slide1.xml.rels');
  zip2.file('ppt/slides/custom_first.xml', s1Xml);
  zip2.file('ppt/slides/_rels/custom_first.xml.rels', s1Rels);
  const presRels = await zip2.file('ppt/_rels/presentation.xml.rels').async('string');
  zip2.file('ppt/_rels/presentation.xml.rels', presRels.replace('slides/slide1.xml', 'slides/custom_first.xml'));
  const bufCustom = await zip2.generateAsync({ type: 'nodebuffer' });

  const inspCustom = await inspectPptx(bufCustom);
  assert.equal(inspCustom.slideCount, 3);
  assert.equal(inspCustom.slides[0].part, 'ppt/slides/custom_first.xml');
  assert.ok(inspCustom.slides[0].texts.some((t) => t.includes('FIRST_SLIDE')));
});

test('defect #4: preserves >1024-char PNG data URLs & imageDataUrl, cleans sourceRefs, and degrades malformed data URLs safely', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhidian-ppt-dataurl-'));
  try {
    const bigPng = makeGradientPng(180, 120, 33);
    const dataUrl = `data:image/png;base64,${bigPng.toString('base64')}`;
    assert.ok(dataUrl.length > 2000, `expected >2000 char PNG dataUrl, got ${dataUrl.length}`);

    // 4a. PptStudioService.attachImage with >1024-char PNG data URL
    const studio = new PptStudioService({ documentsDir: tmpDir });
    const drafted = await studio.draft({
      files: [],
      title: '内嵌图片导出测试',
      extraSlides: [{ layout: 'pillars', title: '概览', points: ['测试要点'] }],
    });
    const att = studio.attachImage({
      blueprintId: drafted.blueprint.id,
      imagePath: dataUrl,
      caption: '高清样张',
    });
    assert.equal(att.ok, true);
    const imgSlide = att.blueprint.slides.find((s) => s.layout === 'hero-image');
    assert.ok(imgSlide);
    assert.equal(imgSlide.imagePath.length, dataUrl.length, 'dataUrl must not be truncated at 1024 chars');
    assert.deepEqual(imgSlide.sourceRefs, ['高清样张']);
    assert.equal(att.blueprint.sourceFiles.some((f) => f.path.startsWith('data:')), false);

    const exp = await studio.exportPptx({ blueprintId: drafted.blueprint.id, outputDir: tmpDir });
    assert.equal(exp.ok, true, `exportPptx failed: ${exp.error}`);
    assert.equal(exp.media, 1);
    assert.equal(exp.inspection.media.length, 1);
    assert.equal(exp.inspection.media[0].mime, 'image/png');
    assert.equal(exp.inspection.media[0].bytes, bigPng.length);

    // 4b. slide.imageDataUrl preservation through normalizeBlueprint -> blueprintToPptx
    const bpDataUrl = normalizeBlueprint({
      title: 'imageDataUrl直传',
      slides: [{ id: 's-1', layout: 'hero-image', title: '直传图', imageDataUrl: dataUrl, imageCaption: '直传图注' }],
    });
    assert.equal(bpDataUrl.slides[0].imageDataUrl, dataUrl);
    const compDataUrl = await blueprintToPptx(bpDataUrl);
    assert.equal(compDataUrl.media, 1);

    // 4c. Malformed base64 & valid base64 with non-image bytes degrade cleanly (never throw)
    const badComp = await blueprintToPptx({
      title: '异常图片兜底',
      slides: [
        { id: 'bad-1', layout: 'hero-image', title: '非法Base64', imagePath: 'data:image/png;base64,!!!NOT_VALID_BASE64!!!' },
        { id: 'bad-2', layout: 'hero-image', title: '非图片字节', imageDataUrl: 'data:image/png;base64,AAAA' },
      ],
    });
    assert.equal(badComp.media, 0);
    assert.ok(badComp.warnings.some((w) => w.slideId === 'bad-1'));
    assert.ok(badComp.warnings.some((w) => w.slideId === 'bad-2'));
    await assertAllZipXmlWellFormed(badComp.buffer);

    // 4d. Local image > 50MB size cap rejected cleanly before fs.readFileSync (sparse file)
    const hugeImgPath = path.join(tmpDir, 'oversize-51mb.png');
    const fd = fs.openSync(hugeImgPath, 'w');
    fs.ftruncateSync(fd, 51 * 1024 * 1024);
    fs.closeSync(fd);
    const hugeComp = await blueprintToPptx({
      title: '超大图片保护',
      slides: [{ id: 'big-1', layout: 'hero-image', title: '超大图片', imagePath: hugeImgPath }],
    });
    assert.equal(hugeComp.media, 0);
    assert.ok(hugeComp.warnings.some((w) => w.slideId === 'big-1' && w.why.includes('50MB')));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('defect #5: strips XML 1.0 illegal control characters in blueprintToPptx, PptStudioService, and filesToPptx', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhidian-ppt-xmlctrl-'));
  try {
    const toxic = '正常\x00文本\x08换行\x0B换页\x0C控制\x1F非字符\uFFFE\uFFFF结尾';
    const compiled = await blueprintToPptx({
      title: `标题${toxic}`,
      subtitle: `副标${toxic}`,
      slides: [
        { id: 's-1', layout: 'cover', title: `封面${toxic}`, subtitle: `子标题${toxic}`, notes: `备注${toxic}` },
        { id: 's-2', layout: 'pillars', title: `要点${toxic}`, points: [`要点一：${toxic}`, `要点二：${toxic}`], notes: toxic },
        {
          id: 's-3',
          layout: 'chart',
          title: `图表${toxic}`,
          chart: { type: 'bar', categories: [`甲${toxic}`, `乙${toxic}`], series: [{ name: `序列${toxic}`, values: [10, 20] }] },
        },
        {
          id: 's-4',
          layout: 'table',
          title: `表格${toxic}`,
          table: { headers: [`列A${toxic}`, `列B${toxic}`], rows: [[`值1${toxic}`, `值2${toxic}`]] },
        },
      ],
    });
    await assertAllZipXmlWellFormed(compiled.buffer);

    // Real .txt containing \x0C form feed & \x0B vertical tab through both PptStudioService and filesToPptx
    const txtPath = path.join(tmpDir, 'pagebreak.txt');
    fs.writeFileSync(txtPath, '第一章 总结\n核心成果\x0B副行内容\n\x0C第二章 计划\n下季度安排\x00落地\n', 'utf8');

    const studio = new PptStudioService({ documentsDir: tmpDir });
    const d = await studio.draft({ files: [txtPath] });
    assert.equal(d.ok, true);
    const exp = await studio.exportPptx({ blueprintId: d.blueprint.id, outputDir: tmpDir });
    assert.equal(exp.ok, true);
    await assertAllZipXmlWellFormed(fs.readFileSync(exp.path));

    const direct = await filesToPptx(describeFiles([txtPath]), { outlineOf });
    await assertAllZipXmlWellFormed(direct.buffer);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('defects #6, #7, #8: hardened LLM sanitizer, NL quote/ref/out-of-range parser & multi-fence/THINK extractor', () => {
  const deck = normalizeBlueprint({
    title: '测试文稿',
    slides: [
      { id: 's-1', layout: 'cover', title: '封面' },
      { id: 's-2', layout: 'agenda', title: '目录', points: ['一', '二'] },
      { id: 's-3', layout: 'pillars', title: '核心页', points: ['A', 'B'] },
      { id: 's-4', layout: 'table', title: '数据表', table: { headers: ['项', '值'], rows: [['A', '10'], ['B', '20']] } },
      { id: 's-5', layout: 'closing', title: '感谢聆听' },
    ],
  });

  // Defect #6: LLM sanitizer strips imagePath/imageDataUrl/__proto__/arrays & rejects empty patches
  assert.deepEqual(
    parseLlmBlueprintPatches('{"patches":[{"op":"updateSlide","slideIndex":0,"patch":{"imagePath":"/etc/passwd"}}]}', deck),
    [],
  );
  assert.deepEqual(
    parseLlmBlueprintPatches('{"patches":[{"op":"updateSlide","slideIndex":0,"patch":{"__proto__":{"polluted":true}}}]}', deck),
    [],
  );
  assert.equal(({}).polluted, undefined);
  assert.deepEqual(
    parseLlmBlueprintPatches('{"patches":[{"op":"updateSlide","slideIndex":0,"patch":[]},{"op":"addSlide","slide":[]}]}', deck),
    [],
  );
  const safeAdd = parseLlmBlueprintPatches(
    '{"patches":[{"op":"addSlide","slide":{"layout":"hero-image","title":"安全新增","imagePath":"/etc/passwd","imageDataUrl":"data:image/png;base64,AAAA"}}]}',
    deck,
  );
  assert.equal(safeAdd.length, 1);
  assert.equal(safeAdd[0].slide.title, '安全新增');
  assert.equal('imagePath' in safeAdd[0].slide, false);
  assert.equal('imageDataUrl' in safeAdd[0].slide, false);

  // Defect #7: NL quoted title verbs, numeric-over-named precedence, target-clause isolation & out-of-range sentinel
  const titleVerbCases = [
    ['把第2页标题改为「删除冗余步骤」', 's-2', '删除冗余步骤'],
    ['把第2页标题改为「开启9B离线时代」', 's-2', '开启9B离线时代'],
    ['把第2页标题改为「去掉人工冗余环节」', 's-2', '去掉人工冗余环节'],
    ['把第2页标题改为「上移增长中枢」', 's-2', '上移增长中枢'],
    ['把第3页标题改成「封面设计与目录规范」', 's-3', '封面设计与目录规范'],
    ['把第3页标题改成「数据删除与合规审计」', 's-3', '数据删除与合规审计'],
    ['把封面标题改成「系统恢复与高可用架构」', 's-1', '系统恢复与高可用架构'],
    ['把第3页标题改成「隐私隐藏与加密方案」', 's-3', '隐私隐藏与加密方案'],
  ];
  for (const [cmd, expectedSlideId, expectedTitle] of titleVerbCases) {
    const p = parseBlueprintInstruction(cmd, deck);
    assert.equal(p.length, 1, `expected 1 patch for "${cmd}", got ${JSON.stringify(p)}`);
    assert.equal(p[0].op, 'updateSlide', `wrong op for "${cmd}": ${JSON.stringify(p[0])}`);
    assert.equal(p[0].slideId, expectedSlideId, `wrong slideId for "${cmd}"`);
    assert.equal(p[0].patch.title, expectedTitle, `wrong title for "${cmd}"`);
  }

  const toClosing = parseBlueprintInstruction('把第3页改成结尾页', deck);
  assert.deepEqual(toClosing, [{ op: 'setSlideLayout', slideId: 's-3', layout: 'closing' }]);
  const toAgenda = parseBlueprintInstruction('把第3页改成目录', deck);
  assert.deepEqual(toAgenda, [{ op: 'setSlideLayout', slideId: 's-3', layout: 'agenda' }]);

  for (const oor of [
    '第0页改成柱状图',
    '把第99页改成折线图',
    '把第99页标题改成「劫持封面」',
    '把第0页标题改成「劫持封面」',
    '把第99页精简',
  ]) {
    assert.deepEqual(parseBlueprintInstruction(oor, deck), [], `out-of-range "${oor}" must return []`);
  }

  // Defect #8: uppercase unclosed <THINK> + nested backticks + multi-fence extraction
  assert.deepEqual(
    parseLlmBlueprintPatches('<THINK>I am thinking {"patches":[{"op":"setTheme","template":"aurora"}]}', deck),
    [],
  );
  const nestedBackticks = '```json\n{"patches":[{"op":"updateSlide","slideIndex":0,"patch":{"title":"新封面","notes":"代码:\\n```js\\nconst a = 1;\\n```"}}]}\n```';
  const parsedNested = parseLlmBlueprintPatches(nestedBackticks, deck);
  assert.equal(parsedNested.length, 1);
  assert.equal(parsedNested[0].patch.title, '新封面');
  assert.ok(parsedNested[0].patch.notes.includes('const a = 1;'));

  const outerMarkdown = '````markdown\n```json\n{"patches":[{"op":"setTheme","template":"aurora"}]}\n```\n````';
  assert.equal(parseLlmBlueprintPatches(outerMarkdown, deck)[0]?.template, 'aurora');

  const multiFence = '说明:\n```text\ns-1\n```\n最终结果:\n```json\n{"patches":[{"op":"setTheme","template":"morandi"}]}\n```';
  assert.equal(parseLlmBlueprintPatches(multiFence, deck)[0]?.template, 'morandi');
});

test('defects #9 & #10: editorial WCAG contrast, headerless/ragged tables & renderKpiWall deduplication', async () => {
  // Defect #9: editorial theme closing subtitle & 3-point bento hero tag contrast >= 4.5 on #141413
  const edCompiled = await blueprintToPptx({
    title: '极简杂志对比度测试',
    template: 'editorial',
    slides: [
      { id: 's-1', layout: 'cover', title: '杂志封面', subtitle: '副标题' },
      { id: 's-2', layout: 'bento', title: '三要点英雄卡', points: ['核心一：高对比度', '要点二：清晰层次', '要点三：专业质感'] },
      { id: 's-3', layout: 'closing', title: '感谢聆听', subtitle: 'THANK YOU FOR WATCHING' },
    ],
  });
  const edInsp = await inspectPptx(edCompiled.buffer);
  const bentoHeroTag = edInsp.slides[1].shapes.find((sh) => sh.text.includes('核心洞察 · 01'));
  assert.ok(bentoHeroTag);
  const bentoTagColor = bentoHeroTag.paragraphs[0]?.runs[0]?.color;
  assert.notEqual(bentoTagColor, '111827');
  assert.ok(wcagContrast('141413', bentoTagColor) >= 4.5, `editorial bento hero tag contrast too low: ${bentoTagColor}`);

  const closingSub = edInsp.slides[2].shapes.find((sh) => sh.text.includes('THANK YOU FOR WATCHING'));
  assert.ok(closingSub);
  const closingSubColor = closingSub.paragraphs[0]?.runs[0]?.color;
  assert.notEqual(closingSubColor, '111827');
  assert.ok(wcagContrast('141413', closingSubColor) >= 4.5, `editorial closing subtitle contrast too low: ${closingSubColor}`);

  // Defect #10: headerless table, ragged wide table, and kpi-wall empty-kpis deduplication
  const tblKpiBp = normalizeBlueprint({
    title: '表格与指标墙边界',
    slides: [
      { id: 't-1', layout: 'table', title: '无表头表', table: { headers: [], rows: [['ROW1_A', 'ROW1_B'], ['ROW2_A', 'ROW2_B']] } },
      { id: 't-2', layout: 'table', title: '不规则宽行', table: { headers: ['H1', 'H2'], rows: [['ONLY_1'], ['A', 'B', 'EXTRA_COL_3', 'EXTRA_COL_4']] } },
      { id: 'k-1', layout: 'kpi-wall', title: '空KPI有要点', kpis: [], points: ['指标甲：100', '指标乙：200'] },
    ],
  });
  assert.deepEqual(tblKpiBp.slides[0].table.headers, ['列1', '列2']);
  assert.equal(tblKpiBp.slides[1].table.headers.length, 4);

  const tblKpiComp = await blueprintToPptx(tblKpiBp);
  const tblKpiInsp = await inspectPptx(tblKpiComp.buffer);
  assert.equal(tblKpiInsp.slides[0].hasTable, true);
  assert.ok(tblKpiInsp.slides[0].texts.includes('ROW1_A'));
  assert.ok(tblKpiInsp.slides[0].texts.includes('ROW2_B'));
  assert.equal(tblKpiInsp.slides[1].hasTable, true);
  assert.ok(tblKpiInsp.slides[1].texts.includes('EXTRA_COL_3'));
  assert.ok(tblKpiInsp.slides[1].texts.includes('EXTRA_COL_4'));
  assert.equal(
    tblKpiInsp.slides[2].texts.some((t) => t.includes('• 指标甲：100')),
    false,
    'renderKpiWall must not duplicate points as takeaway box when kpis is empty',
  );
});

test('defects #11, #12, #13: same-ms true LRU, .tsv path fallback, whitespace-only xlsx filtering & hardening nits', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhidian-ppt-lru-tsv-'));
  const origDateNow = Date.now;
  try {
    // Defect #11: O(1) Map-order true LRU within identical millisecond
    Date.now = () => 1700000000123;
    const lruStudio = new PptStudioService({ documentsDir: tmpDir, maxSessions: 3 });
    const d0 = await lruStudio.draft({ files: [], title: 'S0', extraSlides: [{ layout: 'pillars', title: 'A', points: ['1'] }] });
    const d1 = await lruStudio.draft({ files: [], title: 'S1', extraSlides: [{ layout: 'pillars', title: 'B', points: ['2'] }] });
    const d2 = await lruStudio.draft({ files: [], title: 'S2', extraSlides: [{ layout: 'pillars', title: 'C', points: ['3'] }] });
    assert.notEqual(lruStudio.get(d0.blueprint.id), null); // Touch S0 -> S1 is now true LRU!
    const d3 = await lruStudio.draft({ files: [], title: 'S3', extraSlides: [{ layout: 'pillars', title: 'D', points: ['4'] }] });
    assert.notEqual(lruStudio.get(d0.blueprint.id), null, 'recently touched S0 must survive LRU eviction');
    assert.equal(lruStudio.get(d1.blueprint.id), null, 'least-recently-used S1 must be evicted');
    assert.notEqual(lruStudio.get(d2.blueprint.id), null);
    assert.notEqual(lruStudio.get(d3.blueprint.id), null);
    Date.now = origDateNow;

    // Defect #12a: .tsv path detection fallback without file.ext
    const tsvPath = path.join(tmpDir, 'commas.tsv');
    fs.writeFileSync(tsvPath, 'Item,Name\tTags,List,Extra\nA,1\tx,y,z\nB,2\tp,q,r\n', 'utf8');
    const tsvDeck = await filesToPptx(
      [{ path: tsvPath, name: 'commas.tsv', kind: 'sheet' }],
      { outlineOf },
    );
    const tsvInsp = await inspectPptx(tsvDeck.buffer);
    const tsvSlide = tsvInsp.slides.find((s) => s.hasTable);
    assert.ok(tsvSlide);
    assert.equal(tsvSlide.tableRows[0].length, 2, 'TSV must split on tab even when file.ext is omitted');
    assert.equal(tsvSlide.tableRows[0][0], 'Item,Name');
    assert.equal(tsvSlide.tableRows[1][1], 'x,y,z');

    // Defect #12b: whitespace-only .xlsx sheet filtered in both filesToPptx and PptStudioService
    const wsXlsxPath = path.join(tmpDir, 'ws-empty.xlsx');
    fs.writeFileSync(wsXlsxPath, await writeXlsx([
      { name: 'EmptySheet', rows: [['', ''], ['   ', '\t']] },
      { name: 'ValidSheet', rows: [['项目', '金额'], ['A', '100'], ['B', '200']] },
    ]));
    const wsDirect = await filesToPptx(describeFiles([wsXlsxPath]), { outlineOf });
    const wsDirectInsp = await inspectPptx(wsDirect.buffer);
    assert.equal(wsDirectInsp.slides.some((s) => s.texts.some((t) => t.includes('EmptySheet'))), false);
    assert.equal(wsDirectInsp.slides.filter((s) => s.hasTable).length, 1);

    const wsStudioDraft = await lruStudio.draft({ files: [wsXlsxPath] });
    assert.equal(wsStudioDraft.ok, true);
    assert.equal(wsStudioDraft.blueprint.slides.some((s) => s.title.includes('EmptySheet')), false);

    // Defect #13: minor hardening nits
    const nitBp = normalizeBlueprint({
      title: '加固测试',
      template: 'aurora',
      slides: [{ id: 'only', layout: 'cover', title: '唯一页' }],
    });
    // setTheme ignores unknown template ID
    const badTheme = applyBlueprintPatch(nitBp, { op: 'setTheme', template: 'bogus-theme' });
    assert.equal(badTheme.appliedCount, 0);
    assert.equal(badTheme.blueprint.template, 'aurora');

    // updateSlide guards last enabled slide
    const disableLast = applyBlueprintPatch(nitBp, { op: 'updateSlide', slideId: 'only', patch: { enabled: false } });
    assert.equal(disableLast.appliedCount, 0);
    assert.equal(disableLast.blueprint.slides[0].enabled, true);

    // appendSlides rejects all-invalid / array elements without phantom commit
    const nitDraft = await lruStudio.draft({
      files: [],
      title: '追加校验',
      extraSlides: [{ layout: 'pillars', title: '初始', points: ['一'] }],
    });
    const revBefore = nitDraft.blueprint.revision;
    const badAppend = lruStudio.appendSlides({
      blueprintId: nitDraft.blueprint.id,
      slides: [null, 'bad', 123, [], undefined],
    });
    assert.equal(badAppend.ok, false);
    assert.equal(lruStudio.get(nitDraft.blueprint.id).revision, revBefore);
    assert.equal(lruStudio.get(nitDraft.blueprint.id).canUndo, false);

    // parseNumericValue supports sign-before-currency
    assert.equal(parseNumericValue('-¥120万')?.num, -120);
    assert.equal(parseNumericValue('¥-120万')?.num, -120);
    assert.equal(parseNumericValue('+$88.5')?.num, 88.5);

    // Mid-PDF AbortSignal cancels cleanly and still runs pdf.close()
    const fakePdfPath = path.join(tmpDir, 'abort.pdf');
    fs.writeFileSync(fakePdfPath, '%PDF-1.4\n', 'utf8');
    const ac = new AbortController();
    let pdfClosed = false;
    let pagesRead = 0;
    const abortStudio = new PptStudioService({
      documentsDir: tmpDir,
      tools: {
        openPdf: async () => ({
          pages: 5,
          text: async (p) => {
            pagesRead = p;
            if (p === 2) ac.abort();
            return `Page ${p} body`;
          },
          close: async () => { pdfClosed = true; },
        }),
      },
    });
    const aborted = await abortStudio.draft({ files: [fakePdfPath], signal: ac.signal });
    assert.equal(aborted.ok, false);
    assert.equal(pdfClosed, true, 'pdf.close() must run in finally on mid-PDF abort');
    assert.equal(pagesRead, 2, 'must abort promptly after page 2 without reading remaining pages');
  } finally {
    Date.now = origDateNow;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 9. Iteration 3 Regression Suite (R2-BUG-1..R2-BUG-4, N1, N2 & Polish)
// ---------------------------------------------------------------------------

test('R2-BUG-1: eliminates audit paralysis on >=9 all-long-title decks, 3->4 overloaded cliff, and 25+/40+ single-category decks', () => {
  const longTitle = '这是一段非常冗长而且包含过多修饰语导致投屏必定折行挤压的超长页面标题示例';
  const longText = '端侧离线大模型在企业办公场景中能够实现零云端依赖的本地文档融合、图表自动抽取与多轮交互式精修并保持极高的数据隐私安全保障能力';

  // 1a. All-long-title decks (N=9, 10, 12, 20) — both N/N and (N-1)/N
  for (const n of [9, 10, 12, 20]) {
    for (const badCount of [n, n - 1]) {
      const bp = normalizeBlueprint({
        title: `长标题_${n}_${badCount}`,
        slides: [
          { id: 'c', layout: 'cover', title: '封面' },
          ...Array.from({ length: n }, (_, i) => ({
            id: `lt-${i + 1}`,
            layout: i % 2 === 0 ? 'pillars' : 'bento',
            title: i < badCount ? `${longTitle}${i + 1}` : `短标题 ${i + 1}`,
            points: ['简短要点一', '简短要点二'],
          })),
          { id: 'cl', layout: 'closing', title: '感谢聆听' },
        ],
      });
      const res = assertAuditInvariants(bp, `allLongTitle_${n}_${badCount}`);
      assert.ok(res.suggestions.some((s) => s.patch.op === 'condenseSlide'));
    }
  }

  // 1b. 3-slide overloaded decks crossing 3 -> 4 structural threshold (both 2-overloaded & 1-overloaded w/ KPIs & no closing)
  const cross2 = normalizeBlueprint({
    title: '三页双超载',
    slides: [
      { id: 's-1', layout: 'cover', title: '三页双超载' },
      { id: 's-2', layout: 'pillars', title: '核心业绩', points: Array.from({ length: 8 }, (_, i) => `大区${i + 1}销售额 ${120 + i * 15}万，增长 ${12 + i}%`) },
      { id: 's-3', layout: 'bento', title: '执行动作', points: Array.from({ length: 8 }, (_, i) => `推进项${i + 1}：明确负责人`) },
    ],
  });
  const resCross2 = assertAuditInvariants(cross2, 'deckCross3to4_2over');
  assert.ok(resCross2.suggestions.some((s) => s.patch.op === 'splitSlide'));

  const cross1 = normalizeBlueprint({
    title: '三页单超载',
    slides: [
      { id: 's-1', layout: 'cover', title: '三页单超载' },
      { id: 's-2', layout: 'pillars', title: '核心业绩', points: Array.from({ length: 8 }, (_, i) => `大区${i + 1}销售额 ${120 + i * 15}万，增长 ${12 + i}%`) },
      { id: 's-3', layout: 'bento', title: '下步计划', points: ['简短计划一', '简短计划二'] },
    ],
  });
  const resCross1 = assertAuditInvariants(cross1, 'deckCross3to4_1over');
  assert.ok(resCross1.suggestions.some((s) => s.patch.op === 'splitSlide'));

  // Clean 3-slide deck with numeric KPIs and no closing MUST stay 100 / 0 suggestions
  const clean3 = normalizeBlueprint({
    title: '洁净三页',
    slides: [
      { id: 's-1', layout: 'cover', title: '洁净三页' },
      { id: 's-2', layout: 'pillars', title: '业绩', points: ['销售额 1200万', '续约率 92%'] },
      { id: 's-3', layout: 'bento', title: '计划', points: ['推进一', '推进二'] },
    ],
  });
  const resClean3 = auditBlueprint(clean3);
  assert.equal(resClean3.scoreBefore, 100);
  assert.deepEqual(resClean3.suggestions, []);

  // 1c. 25-slide provenance decks (25/25 and 24/25)
  for (const missingCount of [25, 24]) {
    const bpProv = normalizeBlueprint({
      title: `来源溯源_${missingCount}`,
      sourceFiles: [{ path: '/tmp/source.docx', name: 'source.docx', kind: 'word' }],
      slides: [
        { id: 'c', layout: 'cover', title: '封面' },
        ...Array.from({ length: 25 }, (_, i) => ({
          id: `p-${i + 1}`,
          layout: i % 2 === 0 ? 'pillars' : 'bento',
          title: `章节 ${i + 1}`,
          points: ['要点一', '要点二'],
          ...(i >= missingCount ? { sourceRefs: ['source.docx'], notes: '已标注来源' } : {}),
        })),
        { id: 'cl', layout: 'closing', title: '感谢聆听' },
      ],
    });
    assertAuditInvariants(bpProv, `deckProv25_${missingCount}`);
  }

  // 1d. 40-slide dense long-text decks (40/40 and 39/40)
  for (const denseCount of [40, 39]) {
    const bpDense40 = normalizeBlueprint({
      title: `四十页长文案_${denseCount}`,
      slides: [
        { id: 'c', layout: 'cover', title: '封面' },
        ...Array.from({ length: 40 }, (_, i) => ({
          id: `d-${i + 1}`,
          layout: i % 2 === 0 ? 'pillars' : 'bento',
          title: `章节 ${i + 1}`,
          points: i < denseCount ? [longText, longText] : ['简短要点一', '简短要点二'],
        })),
        { id: 'cl', layout: 'closing', title: '感谢聆听' },
      ],
    });
    assertAuditInvariants(bpDense40, `deckLongText40_${denseCount}`);
  }
});

test('R2-BUG-2, R2-BUG-3, R2-BUG-4: negative/fractional slide refs, matched-pair quotes & afterVerb priority, and O(N) resilient JSON extraction', () => {
  const deck = normalizeBlueprint({
    title: '解析器边界测试',
    slides: [
      { id: 's-1', layout: 'cover', title: '封面' },
      { id: 's-2', layout: 'pillars', title: '第二页', points: ['A', 'B'] },
      { id: 's-3', layout: 'bento', title: '第三页', points: ['C', 'D'] },
      { id: 's-4', layout: 'table', title: '数据表', table: { headers: ['项', '值'], rows: [['甲', '10'], ['乙', '20']] } },
      { id: 's-5', layout: 'closing', title: '感谢聆听' },
    ],
  });

  // R2-BUG-2: negative, fractional, and negative Chinese explicit refs must NEVER hijack slides
  const oorCommands = [
    '把第-1页改成柱状图',
    '把第-1页标题改成「劫持封面」',
    '把第-1页精简',
    'slide -1 rename to "Hijack"',
    'condense slide -1',
    '把第1.5页标题改成「劫持」',
    '第-1页加一条：精简全稿',
    '把第-2页副标题改成「劫持副标题」',
    '把第负一页标题改成「劫持」',
    '把第2页移到第-1页',
    'move slide 2 to -1',
  ];
  for (const cmd of oorCommands) {
    assert.deepEqual(parseBlueprintInstruction(cmd, deck), [], `out-of-range command "${cmd}" must return []`);
  }

  // R2-BUG-3: matched-pair quotes with inner apostrophes/quotes, afterVerb priority, and quote-safe addBullet
  assert.deepEqual(parseBlueprintInstruction("把第3页标题改成「Q4's 营收复盘」", deck), [
    { op: 'updateSlide', slideId: 's-3', patch: { title: "Q4's 营收复盘" } },
  ]);
  assert.deepEqual(parseBlueprintInstruction('把第3页标题改成「"AI"时代重构」', deck), [
    { op: 'updateSlide', slideId: 's-3', patch: { title: '"AI"时代重构' } },
  ]);
  assert.deepEqual(parseBlueprintInstruction('把第3页标题改成"What\'s New in 9B"', deck), [
    { op: 'updateSlide', slideId: 's-3', patch: { title: "What's New in 9B" } },
  ]);
  assert.deepEqual(parseBlueprintInstruction('把「旧标题」第3页标题改成「新标题」', deck), [
    { op: 'updateSlide', slideId: 's-3', patch: { title: '新标题' } },
  ]);
  assert.deepEqual(parseBlueprintInstruction('把「旧副标」第3页副标题改成「新副标」', deck), [
    { op: 'updateSlide', slideId: 's-3', patch: { subtitle: '新副标' } },
  ]);
  assert.equal(parseBlueprintInstruction("新增一页「Q4's 核心目标」", deck)[0]?.slide?.title, "Q4's 核心目标");
  assert.deepEqual(parseBlueprintInstruction('把第2页标题改为「加一条：新增长引擎」', deck), [
    { op: 'updateSlide', slideId: 's-2', patch: { title: '加一条：新增长引擎' } },
  ]);
  assert.deepEqual(parseBlueprintInstruction('第2页加一条：强化离线安全', deck), [
    { op: 'updateSlide', slideId: 's-2', patch: { points: ['A', 'B', '强化离线安全'] } },
  ]);

  // R2-BUG-4: nested fence with [1,2,3], prose [1] before JSON, preceding text-fence JSON, and O(N) 10K braces speed
  const nestedFenceWithArray = '```json\n{"patches":[{"op":"updateSlide","slideId":"s-1","patch":{"title":"数组示例","notes":"配置 [1, 2, 3]\\n```js\\nconst a = 1;\\n```"}}]}\n```';
  const parsedNested = parseLlmBlueprintPatches(nestedFenceWithArray, deck);
  assert.equal(parsedNested.length, 1);
  assert.equal(parsedNested[0].patch.title, '数组示例');
  assert.ok(parsedNested[0].patch.notes.includes('[1, 2, 3]'));
  assert.ok(parsedNested[0].patch.notes.includes('const a = 1;'));

  const proseInlineBracket = '已检查第 [1] 页，修改如下：\n{"patches":[{"op":"setTheme","template":"aurora"}]}';
  assert.deepEqual(parseLlmBlueprintPatches(proseInlineBracket, deck), [{ op: 'setTheme', template: 'aurora' }]);

  const precedingTextFence = '旧配置：\n```text\n{"old":true}\n```\n新修改：\n{"patches":[{"op":"setTheme","template":"morandi"}]}';
  assert.deepEqual(parseLlmBlueprintPatches(precedingTextFence, deck), [{ op: 'setTheme', template: 'morandi' }]);

  const t0 = performance.now();
  assert.equal(extractFirstJsonValue('{'.repeat(10000)), null);
  const elapsed = performance.now() - t0;
  assert.ok(elapsed < 100, `pathological 10K '{' scan must stay fast (<100ms), got ${elapsed.toFixed(1)}ms`);
});

test('N1, N2 & Polish: strips lone UTF-16 surrogates (keeping 🚀/𠀀 & exact disk path), rejects SVG bombs, bounds WebP transcode, Strict OOXML NS & ctrl-only sheet filter', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhidian-ppt-n1n2-'));
  try {
    // N1: Lone surrogates stripped while valid surrogate pairs (🚀, CJK Ext-B 𠀀) survive untouched
    assert.equal(stripInvalidXmlChars('X_HI\uD800_LO\uDFFF_REV\uDFFF\uD800_END🚀𠀀'), 'X_HI_LO_REV_END🚀𠀀');

    const studio = new PptStudioService({ documentsDir: tmpDir });
    const surrDraft = await studio.draft({
      files: [],
      title: 'Dup_\uD800_Deck🚀𠀀',
      extraSlides: [{
        layout: 'pillars',
        title: '页\uD800标题\uDFFF🚀',
        points: ['要点\uDFFF\uD800内容𠀀', '第二条🚀'],
        notes: '备注\uD800结尾\uDFFF',
      }],
    });
    assert.equal(surrDraft.ok, true);
    const surrExp = await studio.exportPptx({ blueprintId: surrDraft.blueprint.id, outputDir: tmpDir });
    assert.equal(surrExp.ok, true);
    const filesOnDisk = fs.readdirSync(tmpDir);
    assert.equal(
      filesOnDisk.includes(path.basename(surrExp.path)),
      true,
      `exportPptx().path basename must match disk byte-for-byte: ${path.basename(surrExp.path)} vs ${JSON.stringify(filesOnDisk)}`,
    );
    await assertAllZipXmlWellFormed(fs.readFileSync(surrExp.path));
    assert.ok(surrExp.inspection.slides[0].texts.join(' ').includes('🚀𠀀'));

    // N1 in filesToPptx as well
    const surrTxt = path.join(tmpDir, 'surr.txt');
    fs.writeFileSync(surrTxt, '标题🚀𠀀\n要点内容\n', 'utf8');
    const directSurr = await filesToPptx(
      [{ path: surrTxt, name: 'surr.txt', ext: 'txt', kind: 'text' }],
      {
        outlineOf: async () => ({
          title: '直出\uD800封面🚀',
          sections: [{ title: '章节\uDFFF标题𠀀', blocks: [{ type: 'text', text: '正文\uD800\uD800内容🚀' }] }],
        }),
      },
    );
    await assertAllZipXmlWellFormed(directSurr.buffer);

    // N2: SVG data URL, 14000x14000 SVG pixel-bomb, and SVG disguised as PNG data URL all rejected fast (<1s)
    const normalSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="120" height="80" fill="#2563EB"/></svg>';
    const bombSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="14000" height="14000"><rect width="14000" height="14000" fill="red"/></svg>';
    const svgPath = path.join(tmpDir, 'disguised.png');
    fs.writeFileSync(svgPath, `<!-- comment -->${bombSvg}`, 'utf8');

    const tSvg = performance.now();
    const svgComp = await blueprintToPptx({
      title: 'SVG 安全拒绝',
      slides: [
        { id: 'svg-1', layout: 'hero-image', title: 'Normal SVG', imageDataUrl: `data:image/svg+xml;base64,${Buffer.from(normalSvg).toString('base64')}` },
        { id: 'svg-2', layout: 'hero-image', title: 'Bomb SVG 14000x14000', imageDataUrl: `data:image/svg+xml;base64,${Buffer.from(bombSvg).toString('base64')}` },
        { id: 'svg-3', layout: 'hero-image', title: 'Disguised PNG DU', imageDataUrl: `data:image/png;base64,${Buffer.from(bombSvg).toString('base64')}` },
        { id: 'svg-4', layout: 'hero-image', title: 'Disguised File', imagePath: svgPath },
      ],
    });
    const svgElapsed = performance.now() - tSvg;
    assert.equal(svgComp.media, 0, 'all SVG data URLs & disguised SVG files must degrade to placeholder');
    assert.ok(svgComp.warnings.length >= 4);
    assert.ok(svgElapsed < 1000, `SVG bomb rejection must be fast (<1s), got ${svgElapsed.toFixed(1)}ms`);
    await assertAllZipXmlWellFormed(svgComp.buffer);

    // N2: Oversized WebP (>8192) rejected cleanly without OOM
    const bombWebp = Buffer.alloc(32);
    bombWebp.write('RIFF', 0, 'latin1');
    bombWebp.writeUInt32LE(24, 4);
    bombWebp.write('WEBP', 8, 'latin1');
    bombWebp.write('VP8X', 12, 'latin1');
    bombWebp.writeUInt32LE(10, 16);
    const bigDim = 10000 - 1;
    bombWebp[24] = bigDim & 0xff;
    bombWebp[25] = (bigDim >> 8) & 0xff;
    bombWebp[26] = (bigDim >> 16) & 0xff;
    bombWebp[27] = bigDim & 0xff;
    bombWebp[28] = (bigDim >> 8) & 0xff;
    bombWebp[29] = (bigDim >> 16) & 0xff;
    const webpBombComp = await blueprintToPptx({
      title: 'WebP 超大尺寸保护',
      slides: [{ id: 'wb-1', layout: 'hero-image', title: 'Bomb WebP', imageDataUrl: `data:image/webp;base64,${bombWebp.toString('base64')}` }],
    });
    assert.equal(webpBombComp.media, 0);
    assert.ok(webpBombComp.warnings.some((w) => w.slideId === 'wb-1'));

    // N2: Valid large raster WebP (3200x1600) transcodes to PNG and downscales output edge to <=2560px preserving aspect ratio
    const canvasMod = await import('@napi-rs/canvas');
    const createCanvas = canvasMod.createCanvas || canvasMod.default?.createCanvas;
    if (typeof createCanvas === 'function') {
      const c = createCanvas(3200, 1600);
      c.getContext('2d').fillStyle = '#2563EB';
      c.getContext('2d').fillRect(0, 0, 3200, 1600);
      const largeWebp = await c.encode('webp');
      const webpOk = await blueprintToPptx({
        title: 'WebP 合理缩放',
        slides: [{ id: 'wb-ok', layout: 'hero-image', title: 'Large WebP', imageDataUrl: `data:image/webp;base64,${largeWebp.toString('base64')}` }],
      });
      assert.equal(webpOk.media, 1);
      const webpInsp = await inspectPptx(webpOk.buffer);
      const outPng = Buffer.from(webpInsp.media[0].dataUrl.split(',')[1], 'base64');
      assert.equal(outPng.readUInt32BE(16), 2560);
      assert.equal(outPng.readUInt32BE(20), 1280);
    }

    // Polish #1: ISO/IEC 29500 Strict OOXML relationships namespace in inspectPptx
    const strictZip = await JSZip.loadAsync(svgComp.buffer);
    const presXml = await strictZip.file('ppt/presentation.xml').async('string');
    const sldIds = [...presXml.matchAll(/<p:sldId\b[^>]*\/>/g)].map((m) => m[0]);
    const rId1 = /r:id="([^"]+)"/.exec(sldIds[0])[1];
    const rId2 = /r:id="([^"]+)"/.exec(sldIds[1])[1];
    strictZip.file(
      'ppt/presentation.xml',
      presXml.replace(
        /<p:sldIdLst>[\s\S]*?<\/p:sldIdLst>/,
        `<p:sldIdLst xmlns:foo="urn:decoy" xmlns:srel="http://purl.oclc.org/ooxml/officeDocument/relationships"><p:sldId id="256" foo:id="rId999" srel:id="${rId2}"/><p:sldId id="257" foo:id="rId888" srel:id="${rId1}"/></p:sldIdLst>`,
      ),
    );
    const strictInsp = await inspectPptx(await strictZip.generateAsync({ type: 'nodebuffer' }));
    assert.equal(strictInsp.slideCount, 2);
    assert.ok(strictInsp.slides[0].texts.some((t) => t.includes('Bomb SVG 14000x14000')));
    assert.ok(strictInsp.slides[1].texts.some((t) => t.includes('Normal SVG')));

    // Polish #2: Control-char-only / lone-surrogate-only sheet filtered out cleanly
    const ctrlSheetPath = path.join(tmpDir, 'ctrl.xlsx');
    fs.writeFileSync(ctrlSheetPath, 'stub');
    const ctrlSheetDeck = await filesToPptx(
      [{ path: ctrlSheetPath, name: 'ctrl.xlsx', ext: 'xlsx', kind: 'sheet' }],
      {
        outlineOf,
        readSheet: async () => [
          { name: 'CtrlOnlySheet', rows: [['\x00', '\x08'], ['\uD800', '\x1F']] },
          { name: 'RealSheet', rows: [['指标', '值'], ['增速', '42%']] },
        ],
      },
    );
    const ctrlSheetInsp = await inspectPptx(ctrlSheetDeck.buffer);
    assert.equal(ctrlSheetInsp.slides.some((s) => s.texts.some((t) => t.includes('CtrlOnlySheet'))), false);
    assert.equal(ctrlSheetInsp.slides.some((s) => s.texts.some((t) => t.includes('42%'))), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});


