import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FILE_CATEGORIES, classifyFileHybrid, classifyFileRule } from '../src/core/file-classifier.js';
import { applyOrganize, listOrganizeHistory, planOrganize, undoOrganize } from '../src/main/office/organize.js';

test('classifyFileRule maps all 9 standard Chinese categories deterministically', () => {
  assert.equal(FILE_CATEGORIES.length, 9);
  assert.equal(classifyFileRule({ name: '云溪科技采购合同_签署版.pdf' }).category, '合同协议');
  assert.equal(classifyFileRule({ name: '2026Q3预算与报销明细.xlsx' }).category, '财务表格');
  assert.equal(classifyFileRule({ name: '产品发布会路演方案.pptx' }).category, '汇报演示');
  assert.equal(classifyFileRule({ name: '周会纪要_第12周.docx' }).category, '文档资料');
  assert.equal(classifyFileRule({ name: '首页Banner海报.png' }).category, '图片素材');
  assert.equal(classifyFileRule({ name: '演示录屏剪辑.mp4' }).category, '音视频');
  assert.equal(classifyFileRule({ name: 'screen_matcher.py' }).category, '代码开发');
  assert.equal(classifyFileRule({ name: '桌面安装包_v0.6.zip' }).category, '压缩与安装包');
  assert.equal(classifyFileRule({ name: 'mystery_blob.dat' }).category, '其他');
});

test('classifyFileHybrid uses local model fallback only for ambiguous files and preserves deterministic wins', async () => {
  let modelCalls = 0;
  const mockComplete = async () => {
    modelCalls++;
    return JSON.stringify({ category: '财务表格', reason: '正文包含发票金额与报销明细' });
  };

  // Unambiguous high-confidence file: model MUST NOT be invoked
  const clear = await classifyFileHybrid({ name: '年度保密协议.docx', excerpt: '甲方乙方保密条款', complete: mockComplete });
  assert.equal(clear.category, '合同协议');
  assert.equal(clear.method, 'rule');
  assert.equal(modelCalls, 0);

  // Ambiguous filename & excerpt without explicit rule keywords: model refines category
  const ambig = await classifyFileHybrid({
    name: '新建文档_final_2.dat',
    excerpt: '星辰研发组第三季度数字汇总：A区 3420 元，B区 1890 元，请于周五前确认。',
    complete: mockComplete,
  });
  assert.equal(ambig.category, '财务表格');
  assert.equal(ambig.method, 'model');
  assert.equal(modelCalls, 1);
});

test('planOrganize, applyOrganize (with overrides, exclusions & collision safety), and 1-click undoOrganize', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zhidian-org-'));
  const historyDir = path.join(root, '.history');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const fContract = path.join(root, '星辰供应商协议.txt');
  const fSheet = path.join(root, '第四季度发票汇总.csv');
  const fCode = path.join(root, 'helper_tool.js');
  const fSkip = path.join(root, '保留在桌面.png');
  fs.writeFileSync(fContract, '甲方与乙方签署年度服务合同协议。');
  fs.writeFileSync(fSheet, '科目,金额\n办公耗材,1200\n');
  fs.writeFileSync(fCode, 'export const ok = true;\n');
  fs.writeFileSync(fSkip, 'PNGDATA');

  // Pre-create a colliding file in destination to verify collision-safe naming!
  fs.mkdirSync(path.join(root, '合同协议'), { recursive: true });
  const existingCollision = path.join(root, '合同协议', '星辰供应商协议.txt');
  fs.writeFileSync(existingCollision, 'ALREADY_THERE');

  // 1. Plan does NOT mutate disk
  const plan = await planOrganize([fContract, fSheet, fCode, fSkip], { baseDir: root });
  assert.equal(plan.items.length, 4);
  assert.equal(fs.existsSync(fContract), true);
  assert.equal(fs.existsSync(fSheet), true);
  assert.equal(fs.existsSync(fCode), true);

  const itemContract = plan.items.find((i) => i.name === '星辰供应商协议.txt');
  const itemSheet = plan.items.find((i) => i.name === '第四季度发票汇总.csv');
  const itemCode = plan.items.find((i) => i.name === 'helper_tool.js');
  const itemSkip = plan.items.find((i) => i.name === '保留在桌面.png');
  assert.equal(itemContract.category, '合同协议');
  assert.equal(itemSheet.category, '财务表格');
  assert.equal(itemCode.category, '代码开发');
  assert.equal(itemSkip.category, '图片素材');

  // 2. Apply with user category override (move helper_tool.js into 文档资料) & exclude fSkip
  const applied = applyOrganize(plan, {
    overrides: { [itemCode.id]: '文档资料' },
    excludedIds: [itemSkip.id],
    historyDir,
  });
  assert.equal(applied.ok, true);
  assert.equal(applied.movedCount, 3);
  assert.equal(fs.existsSync(fSkip), true, 'excluded file stays in place');
  assert.equal(fs.existsSync(fContract), false);
  assert.equal(fs.readFileSync(existingCollision, 'utf8'), 'ALREADY_THERE', 'existing destination file never overwritten');

  const movedContract = applied.moved.find((m) => m.name === '星辰供应商协议.txt');
  assert.match(path.basename(movedContract.to), /星辰供应商协议 \(2\)\.txt/);
  assert.equal(fs.existsSync(path.join(root, '文档资料', 'helper_tool.js')), true);

  // History lists transaction
  const hist = listOrganizeHistory({ historyDir });
  assert.equal(hist.length, 1);
  assert.equal(hist[0].txId, applied.txId);

  // 3. 1-click Undo restores all moved files, removes newly created empty folders, keeps pre-existing folder intact
  const undone = undoOrganize(applied.txId, { historyDir });
  assert.equal(undone.ok, true);
  assert.equal(undone.restoredCount, 3);
  assert.equal(fs.existsSync(fContract), true);
  assert.equal(fs.existsSync(fSheet), true);
  assert.equal(fs.existsSync(fCode), true);
  assert.equal(fs.readFileSync(existingCollision, 'utf8'), 'ALREADY_THERE');
  assert.equal(fs.existsSync(path.join(root, '财务表格')), false, 'newly created empty category folder removed on undo');
  assert.equal(fs.existsSync(path.join(root, '文档资料')), false, 'newly created override folder removed on undo');

  // Double-undo rejected safely
  const secondUndo = undoOrganize(applied.txId, { historyDir });
  assert.equal(secondUndo.ok, false);
});
