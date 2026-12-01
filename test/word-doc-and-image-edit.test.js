// Tests for universal Word/WPS/PDF/Excel/Photo-viewer active document binding
// and direct offline pixel-level image editing (`image.edit` + `image-ops.js`).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import {
  isDocumentOrMediaLayer,
  matchActiveFilesForLayer,
  parseDirectFileIntent,
} from '../src/core/file-intent.js';
import {
  applyImageEditOps,
  describeImageEditOps,
  parseImageEditOps,
} from '../src/core/image-ops.js';
import { DesktopContextService } from '../src/main/context/service.js';
import { Office } from '../src/main/office/index.js';
import { decodePngRgba, encodeRgbaPng } from '../src/main/office/tools-image-edit.js';

function tmpDir(t, prefix = 'zhidian-doc-img-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Build a valid minimal OOXML .docx buffer for offline Word restyle/markdown/pptx tests. */
async function createMinimalDocx(filePath, title, paragraphs) {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`,
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`,
  );
  const body = [
    `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>${title}</w:t></w:r></w:p>`,
    ...paragraphs.map((p) => `<w:p><w:r><w:t>${p}</w:t></w:r></w:p>`),
  ].join('');
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>${body}<w:sectPr/></w:body>
</w:document>`,
  );
  const buf = await zip.generateAsync({ type: 'nodebuffer' });
  fs.writeFileSync(filePath, buf);
}

/** Create a synthetic RGBA image with a white outer border around a colored inner rectangle. */
function makeBorderedTestRgba() {
  const width = 40;
  const height = 24;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const inInner = x >= 4 && x < 36 && y >= 4 && y < 20;
      if (inInner) {
        rgba[i] = 40;   // R
        rgba[i + 1] = 120; // G
        rgba[i + 2] = 220; // B
        rgba[i + 3] = 255; // A
      } else {
        rgba[i] = 255;
        rgba[i + 1] = 255;
        rgba[i + 2] = 255;
        rgba[i + 3] = 255;
      }
    }
  }
  return { rgba, width, height };
}

test('isDocumentOrMediaLayer and matchActiveFilesForLayer resolve Word, WPS, PDF, Excel, and Photo-viewer windows accurately', () => {
  assert.equal(isDocumentOrMediaLayer({ primary: { app: 'WINWORD.exe' } }), true);
  assert.equal(isDocumentOrMediaLayer({ primary: { app: 'wps' } }), true);
  assert.equal(isDocumentOrMediaLayer({ primary: { app: 'EXCEL' } }), true);
  assert.equal(isDocumentOrMediaLayer({ primary: { app: 'Acrobat' } }), true);
  assert.equal(isDocumentOrMediaLayer({ primary: { app: 'i_view64.exe' } }), true);
  assert.equal(isDocumentOrMediaLayer({ primary: { app: 'Microsoft.Photos' } }), true);
  assert.equal(isDocumentOrMediaLayer({ primary: { app: 'chrome' } }), false);

  const activeList = [
    { app: 'WINWORD', pid: 0, title: '星火合作方案.docx', path: 'D:\\docs\\星火合作方案.docx' },
    { app: 'WINWORD', pid: 0, title: '季度预算表说明.docx', path: 'D:\\docs\\季度预算表说明.docx' },
    { app: 'EXCEL', pid: 0, title: 'Q2财务汇总.xlsx', path: 'D:\\finance\\Q2财务汇总.xlsx' },
    { app: 'acrobat', pid: 5510, title: '白皮书终版.pdf', path: 'D:\\pdf\\白皮书终版.pdf' },
    { app: 'i_view64', pid: 7788, title: '主视觉海报.png', path: 'D:\\design\\主视觉海报.png' },
  ];

  // Disambiguate two open Word docs by window title
  assert.deepEqual(
    matchActiveFilesForLayer({ primary: { app: 'WINWORD', pid: 9012, title: '星火合作方案.docx - Word' } }, activeList),
    ['D:\\docs\\星火合作方案.docx'],
  );
  // Single open Excel doc matches by app family even if title omits extension
  assert.deepEqual(
    matchActiveFilesForLayer({ primary: { app: 'EXCEL.EXE', pid: 4321, title: 'Q2财务汇总 - Excel' } }, activeList),
    ['D:\\finance\\Q2财务汇总.xlsx'],
  );
  // PDF reader matches by exact PID
  assert.deepEqual(
    matchActiveFilesForLayer({ primary: { app: 'Acrobat', pid: 5510, title: '白皮书终版.pdf - Adobe Acrobat' } }, activeList),
    ['D:\\pdf\\白皮书终版.pdf'],
  );
  // Image viewer matches open picture file
  assert.deepEqual(
    matchActiveFilesForLayer({ primary: { app: 'i_view64', pid: 7788, title: '主视觉海报.png - IrfanView' } }, activeList),
    ['D:\\design\\主视觉海报.png'],
  );
  // Unrelated browser returns empty
  assert.deepEqual(
    matchActiveFilesForLayer({ primary: { app: 'chrome', pid: 1234, title: 'New Tab - Google Chrome' } }, activeList),
    [],
  );
});

test('parseDirectFileIntent handles Word, PDF, Sheet, and Image pixel-edit intents with extracted params', () => {
  const pdfExtract = parseDirectFileIntent('把这份pdf提取第1-3页');
  assert.equal(pdfExtract?.actionId, 'pdf.extract');
  assert.equal(pdfExtract?.param, '1-3');

  const pdfRotate = parseDirectFileIntent('把pdf顺时针旋转90度');
  assert.equal(pdfRotate?.actionId, 'pdf.rotate');
  assert.equal(pdfRotate?.param, '90');

  assert.equal(parseDirectFileIntent('把这个pdf转成word')?.actionId, 'pdf.word');
  assert.equal(parseDirectFileIntent('把pdf拆成单页')?.actionId, 'pdf.split');
  assert.equal(parseDirectFileIntent('把这个word一键排版成莫兰迪模板')?.actionId, 'word.restyle');
  assert.equal(parseDirectFileIntent('把这个word一键排版成莫兰迪模板')?.template, 'morandi');
  assert.equal(parseDirectFileIntent('把文档转成markdown')?.actionId, 'word.markdown');
  assert.equal(parseDirectFileIntent('提取word里的图片')?.actionId, 'word.images');
  assert.equal(parseDirectFileIntent('把表格转成csv')?.actionId, 'sheet.csv');

  // Direct image modification intents mark allowsScreenImage: true
  const inpaint = parseDirectFileIntent('去掉右上角水印');
  assert.equal(inpaint?.actionId, 'image.inpaint');
  assert.equal(inpaint?.param, 'top-right');
  assert.equal(inpaint?.allowsScreenImage, true);

  const editImg = parseDirectFileIntent('把这张图顺时针旋转90度，调亮20%并锐化');
  assert.equal(editImg?.actionId, 'image.edit');
  assert.equal(editImg?.allowsScreenImage, true);
  assert.equal(editImg?.autoExecute, true);
});

test('DesktopContextService directly executes Word document commands offline (restyle, markdown, PPTX, count)', async (t) => {
  const dir = tmpDir(t, 'zhidian-word-');
  const docxPath = path.join(dir, '星火产品规划书.docx');
  await createMinimalDocx(docxPath, '星火智联产品规划', [
    '核心目标：实现文件夹、Word 文档与屏幕图像的本地直达处理。',
    '视觉体验：内置 8 套设计师级多布局 PPT 模板，开箱即用。',
    '安全保障：全部敏感办公文件在本地完成解析与输出。',
  ]);

  const shown = [];
  let llmCalls = 0;
  const office = new Office({ documentsDir: dir, organizeHistoryDir: path.join(dir, '.org'), tools: {} });
  const service = new DesktopContextService({
    office,
    openPdf: async () => { throw new Error('unused'); },
    executeControl: async () => ({ ok: false }),
    modelAvailable: () => false,
    modelName: () => '',
    where: () => 'local',
    template: () => 'business',
    complete: async () => { llmCalls++; throw new Error('must not call LLM'); },
    copy: async () => {},
    beforeControl: async () => {},
    openFile: async () => {},
    askImages: async () => {},
    showResult: async (result, label) => { shown.push({ result, label }); },
  });

  service.set({
    id: 'word-snap-1',
    capturedAt: Date.now(),
    app: 'WINWORD',
    title: '星火产品规划书.docx - Word',
    files: [docxPath],
    selectedText: '',
    controls: [],
    warnings: [],
  });

  // 1. Word -> 莫兰迪 PPTX (offline!)
  const pptRes = await service.run({ instruction: '把这篇文档做成莫兰迪风格ppt' });
  assert.equal(pptRes.ok, true, pptRes.error);
  assert.equal(pptRes.executedDirectly, true);
  assert.equal(pptRes.template, 'morandi');
  assert.ok(pptRes.path?.endsWith('.pptx') && fs.existsSync(pptRes.path));

  // 2. Word -> 一键排版 (offline!)
  const restyleRes = await service.run({ instruction: '用典雅政务红模板一键排版' });
  assert.equal(restyleRes.ok, true, restyleRes.error);
  assert.equal(restyleRes.executedDirectly, true);
  assert.ok(restyleRes.path?.endsWith('.docx') && fs.existsSync(restyleRes.path));

  // 3. Word -> Markdown (offline!)
  const mdRes = await service.run({ instruction: '把这个文档转成markdown' });
  assert.equal(mdRes.ok, true, mdRes.error);
  assert.ok(mdRes.path?.endsWith('.md') && fs.existsSync(mdRes.path));
  assert.match(fs.readFileSync(mdRes.path, 'utf8'), /星火智联产品规划/);

  // 4. Word -> 字数统计 (offline!)
  const cntRes = await service.run({ instruction: '统计字数' });
  assert.equal(cntRes.ok, true, cntRes.error);
  assert.match(cntRes.message, /字数/);
  assert.equal(llmCalls, 0);
  assert.equal(shown.length, 3);
});

test('image-ops.js and image.edit directly transform real PNG pixels offline without touching the original file', async (t) => {
  const dir = tmpDir(t, 'zhidian-img-edit-');
  const srcPath = path.join(dir, '示例海报.png');
  const originalRgba = makeBorderedTestRgba();
  const originalPng = encodeRgbaPng(originalRgba);
  fs.writeFileSync(srcPath, originalPng);

  // Unit check: parse + apply trim + rotate 90 + grayscale + invert + border
  const ops = parseImageEditOps('去白边、顺时针旋转90度、变成黑白');
  assert.deepEqual(ops.map((o) => o.op), ['rotate', 'trim', 'grayscale']);
  assert.match(describeImageEditOps(ops), /顺时针旋转 90°.*自动裁除纯色白边.*黑白灰度滤镜/);

  const transformed = applyImageEditOps(originalRgba, ops);
  // Original 40x24 -> rotate 90 => 24x40 -> trim 4px border on each side => 16x32
  assert.equal(transformed.width, 16);
  assert.equal(transformed.height, 32);
  assert.equal(transformed.rgba[0], transformed.rgba[1]);
  assert.equal(transformed.rgba[1], transformed.rgba[2]);

  // Verify invert + resize + cropAspect
  const sq = applyImageEditOps(originalRgba, parseImageEditOps('裁成正方形，缩放到12宽，反色'));
  assert.equal(sq.width, 12);
  assert.equal(sq.height, 12);

  // End-to-end offline DesktopContextService execution on the real PNG file
  const shown = [];
  let llmCalls = 0;
  const office = new Office({ documentsDir: dir, organizeHistoryDir: path.join(dir, '.org'), tools: {} });
  const service = new DesktopContextService({
    office,
    openPdf: async () => { throw new Error('unused'); },
    executeControl: async () => ({ ok: false }),
    modelAvailable: () => false,
    modelName: () => '',
    where: () => 'local',
    template: () => 'business',
    complete: async () => { llmCalls++; throw new Error('must not call LLM'); },
    copy: async () => {},
    beforeControl: async () => {},
    openFile: async () => {},
    askImages: async () => {},
    showResult: async (result, label) => { shown.push({ result, label }); },
  });

  service.set({
    id: 'img-snap-1',
    capturedAt: Date.now(),
    app: 'i_view64',
    title: '示例海报.png - IrfanView',
    files: [srcPath],
    selectedText: '',
    controls: [],
    warnings: [],
  });

  const editRes = await service.run({ instruction: '把这张图去白边，顺时针旋转90度并调亮20%变成黑白' });
  assert.equal(editRes.ok, true, editRes.error);
  assert.equal(editRes.executedDirectly, true);
  assert.equal(editRes.actionId, 'image.edit');
  assert.equal(llmCalls, 0);
  assert.ok(editRes.path && editRes.path.endsWith('.png') && fs.existsSync(editRes.path));
  assert.notEqual(editRes.path, srcPath, 'must never overwrite original image');
  assert.deepEqual(fs.readFileSync(srcPath), originalPng, 'original image bytes remain identical');
  assert.equal(shown.length, 1);

  const decodedOut = decodePngRgba(fs.readFileSync(editRes.path));
  assert.equal(decodedOut.width, 16);
  assert.equal(decodedOut.height, 32);
  assert.equal(decodedOut.rgba[0], decodedOut.rgba[1]);
  assert.equal(decodedOut.rgba[1], decodedOut.rgba[2]);
  assert.ok(decodedOut.rgba[0] > 140, `brightened grayscale value (${decodedOut.rgba[0]}) should exceed raw luminance`);
});
