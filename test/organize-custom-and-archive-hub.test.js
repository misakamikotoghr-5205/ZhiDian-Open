import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import {
  ORGANIZE_MODES,
  applyOrganize,
  planOrganize,
  readBoundedSnippet,
  sanitizeSubfolder,
  undoOrganize,
} from '../src/main/office/organize.js';
import { AutoArchiver, isFileUnlocked } from '../src/main/archive/auto-archiver.js';
import { writeXlsx } from '../src/main/office/sheet.js';

const DIR_SYMLINK_TYPE = process.platform === 'win32' ? 'junction' : 'dir';

function tryFileSymlink(target, linkPath) {
  try {
    fs.symlinkSync(target, linkPath);
    return true;
  } catch (err) {
    if (process.platform === 'win32' && err?.code === 'EPERM') return false;
    throw err;
  }
}

function removeDirLink(p) {
  if (process.platform === 'win32') fs.rmdirSync(p);
  else fs.unlinkSync(p);
}

function makeTempDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/**
 * AutoArchiver legitimately filters `/tmp` via `isIgnoredSystemOrTempPath`; match
 * `test/active-files-and-archive.test.js` by creating isolated user-space dirs under `os.homedir()`
 * with strict `t.after` cleanup so `isIgnoredSystemOrTempPath` runs un-bypassed.
 */
function makeArchiveTestDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.homedir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/* ═══════════════ PART 1: 4-Mode Custom-Rule Organizer & Security #2 ═══════════════ */

test('Org-1. sanitizeSubfolder: rejects path traversal, absolute/UNC/drive paths, and control-char smuggling', () => {
  assert.deepEqual([...ORGANIZE_MODES], ['category', 'project', 'date', 'custom']);
  const attacks = [
    '../../.ssh',
    '../secret',
    'foo/../bar',
    'a/b/../../evil',
    '/etc/cron.d',
    '/',
    '\\windows\\system32',
    '\\\\server\\share',
    'C:\\Windows\\System32',
    'c:/users/admin',
    'D:relative',
    '\x00/etc/passwd',
    '\x01C:\\Windows\\System32',
    '..\x00/evil',
  ];
  for (const input of attacks) {
    assert.equal(sanitizeSubfolder(input), '其他', `expected fallback for ${JSON.stringify(input)}`);
  }
});

test('Org-2. sanitizeSubfolder: rejects Windows reserved device names while allowing non-reserved lookalikes', () => {
  const reserved = [
    'CON', 'PRN', 'AUX', 'NUL',
    'COM1', 'COM9', 'LPT1', 'LPT9',
    'con.txt', 'NUL.json', 'COM1.log', 'LPT9.doc', 'CON.',
    '项目A/CON', '项目A/con.txt',
  ];
  for (const input of reserved) {
    assert.equal(sanitizeSubfolder(input), '其他', `expected reserved rejection for ${JSON.stringify(input)}`);
  }

  for (const ok of ['contract', 'config', 'console', 'company']) {
    assert.equal(sanitizeSubfolder(ok), ok, `lookalike ${ok} must NOT be rejected`);
  }
});

test('Org-3. sanitizeSubfolder: normalizes trailing dots/spaces, control chars, and Windows-illegal chars', () => {
  for (const bad of ['.', '..', '...', '.ssh', '.git', '', '   ', null, undefined, 123, '\x00\x01', '<>:"|?*']) {
    assert.equal(sanitizeSubfolder(bad), '其他');
  }
  assert.equal(sanitizeSubfolder('folder.'), 'folder');
  assert.equal(sanitizeSubfolder('folder...  '), 'folder');
  assert.equal(sanitizeSubfolder('foo\x00bar\x1f'), 'foobar');
  assert.equal(sanitizeSubfolder('a<b>c:d"e|f?g*h'), 'abcdefgh');
});

test('Org-4. sanitizeSubfolder: clamps valid deep relative paths to max 2 segments and normalizes CJK/backslashes', () => {
  assert.equal(sanitizeSubfolder('a/b/c/d'), 'a/b');
  assert.equal(sanitizeSubfolder('项目A/文档'), '项目A/文档');
  assert.equal(sanitizeSubfolder('项目A\\文档'), '项目A/文档');
  assert.equal(sanitizeSubfolder('2026-11/财务表格'), '2026-11/财务表格');
  assert.equal(sanitizeSubfolder('星辰Q4交付'), '星辰Q4交付');
});

test('Org-5. planOrganize default "category" mode matches explicit mode="category" with backward-compatible fields', async (t) => {
  const root = makeTempDir(t, 'zhidian-org-cat-');
  const f1 = path.join(root, '供应商采购合同.txt');
  const f2 = path.join(root, '季度预算明细.csv');
  const f3 = path.join(root, 'app_helper.js');
  fs.writeFileSync(f1, '甲方乙方协议条款');
  fs.writeFileSync(f2, '科目,金额\n差旅,500\n');
  fs.writeFileSync(f3, 'export const x = 1;\n');

  const pDefault = await planOrganize([f1, f2, f3], { baseDir: root });
  const pExplicit = await planOrganize([f1, f2, f3], { baseDir: root, mode: 'category' });

  assert.equal(pDefault.mode, 'category');
  assert.equal(pExplicit.mode, 'category');
  assert.deepEqual(pDefault.summaryByCategory, pExplicit.summaryByCategory);
  assert.deepEqual(pDefault.summaryByFolder, pDefault.summaryByCategory);
  assert.deepEqual(pDefault.folders.sort(), ['代码开发', '合同协议', '财务表格']);
  for (const item of pDefault.items) {
    assert.equal(item.folder, item.category);
    assert.equal(item.baseCategory, item.category);
  }
});

test('Org-6. planOrganize "project" mode: offline deterministic clustering + optional sanitized LLM fallback', async (t) => {
  const root = makeTempDir(t, 'zhidian-org-proj-');
  const files = [
    ['星辰科技采购合同.pdf', 'PDFDATA'],
    ['星辰科技产品发布方案.docx', 'DOCXDATA'],
    ['【星辰科技】报价单.xlsx', 'XLSXDATA'],
    ['Alpha_设计稿.png', 'PNGDATA'],
    ['Alpha-需求文档.md', '# Alpha Spec'],
    ['新建文档.txt', '项目名称：星辰科技\n本周进度汇报'],
    ['mystery_blob.dat', 'opaque'],
  ].map(([name, body]) => {
    const p = path.join(root, name);
    fs.writeFileSync(p, body);
    return p;
  });

  const plan = await planOrganize(files, { baseDir: root, mode: 'project', complete: null });
  assert.equal(plan.mode, 'project');
  // Plan does NOT mutate disk
  for (const f of files) assert.equal(fs.existsSync(f), true);

  const byName = Object.fromEntries(plan.items.map((it) => [it.name, it.folder]));
  assert.equal(byName['星辰科技采购合同.pdf'], '星辰科技');
  assert.equal(byName['星辰科技产品发布方案.docx'], '星辰科技');
  assert.equal(byName['【星辰科技】报价单.xlsx'], '星辰科技');
  assert.equal(byName['新建文档.txt'], '星辰科技');
  assert.equal(byName['Alpha_设计稿.png'], 'Alpha');
  assert.equal(byName['Alpha-需求文档.md'], 'Alpha');
  assert.equal(byName['mystery_blob.dat'], '未归属项目');

  // Optional LLM refinement ONLY touches unresolved file & sanitizes malicious traversal output
  let llmCalls = 0;
  const planWithMaliciousLlm = await planOrganize(files, {
    baseDir: root,
    mode: 'project',
    complete: async () => {
      llmCalls++;
      return JSON.stringify({
        items: [{ id: 'org_7', folder: '../../evil', reason: 'malicious' }],
      });
    },
  });
  assert.equal(llmCalls, 1);
  const blobItem = planWithMaliciousLlm.items.find((i) => i.name === 'mystery_blob.dat');
  assert.ok(blobItem.folder === '未归属项目' || blobItem.folder === '其他');
  assert.equal(blobItem.folder.includes('..'), false);

  // LLM refining ambiguous file into an existing project cluster works cleanly
  const planWithGoodLlm = await planOrganize(files, {
    baseDir: root,
    mode: 'project',
    complete: async () => JSON.stringify({
      items: [{ id: 'org_7', folder: 'Alpha', reason: '归入 Alpha 项目' }],
    }),
  });
  assert.equal(planWithGoodLlm.items.find((i) => i.name === 'mystery_blob.dat').folder, 'Alpha');
});

test('Org-7. planOrganize "date" mode: filename dates, mtime fallback, and nested date/category subdivision', async (t) => {
  const root = makeTempDir(t, 'zhidian-org-date-');
  const f1 = path.join(root, '2025-08_报销单.xlsx');
  const f2 = path.join(root, '20260315_会议纪要.md');
  const f3 = path.join(root, '季度预算表.csv');
  fs.writeFileSync(f1, 'X');
  fs.writeFileSync(f2, '# 纪要');
  fs.writeFileSync(f3, '科目,金额\n办公,100\n');
  const novDate = new Date(2026, 10, 10, 12, 0, 0); // local 2026-11-10
  fs.utimesSync(f3, novDate, novDate);

  const plan = await planOrganize([f1, f2, f3], { baseDir: root, mode: 'date' });
  const byName = Object.fromEntries(plan.items.map((it) => [it.name, it.folder]));
  assert.equal(byName['2025-08_报销单.xlsx'], '2025-08');
  assert.equal(byName['20260315_会议纪要.md'], '2026-03');
  assert.equal(byName['季度预算表.csv'], '2026-11');

  const nestedPlan = await planOrganize([f3], { baseDir: root, mode: 'date', customRule: '按分类细分' });
  assert.equal(nestedPlan.items[0].folder, '2026-11/财务表格');
});

test('Org-8. planOrganize "custom" mode: deterministic NL rules, nested date+category, malicious rule fallback & LLM sanitization', async (t) => {
  const root = makeTempDir(t, 'zhidian-org-custom-');
  const files = [
    ['采购合同.txt', '甲方乙方合同'],
    ['季度报销表.csv', '科目,金额\n交通,300'],
    ['发布会海报.png', 'PNG'],
    ['worker.js', 'console.log(1);'],
    ['setup_v06.zip', 'ZIP'],
  ].map(([name, body]) => {
    const p = path.join(root, name);
    fs.writeFileSync(p, body);
    const novDate = new Date(2026, 10, 12, 12, 0, 0);
    fs.utimesSync(p, novDate, novDate);
    return p;
  });

  // Offline NL clause rule
  const pRule = await planOrganize(files, {
    baseDir: root,
    mode: 'custom',
    customRule: '把合同、报销表和海报都放进『星辰Q4交付』，代码和安装包按类型分',
  });
  const mapRule = Object.fromEntries(pRule.items.map((i) => [i.name, i.folder]));
  assert.equal(mapRule['采购合同.txt'], '星辰Q4交付');
  assert.equal(mapRule['季度报销表.csv'], '星辰Q4交付');
  assert.equal(mapRule['发布会海报.png'], '星辰Q4交付');
  assert.equal(mapRule['worker.js'], '代码开发');
  assert.equal(mapRule['setup_v06.zip'], '压缩与安装包');

  // Offline nested date + category rule
  const pNested = await planOrganize(files.slice(0, 2), {
    baseDir: root,
    mode: 'custom',
    customRule: '按年月和分类整理',
  });
  assert.equal(pNested.items[0].folder, '2026-11/合同协议');
  assert.equal(pNested.items[1].folder, '2026-11/财务表格');

  // Offline malicious rule falls back safely to '其他' strictly inside baseDir
  const pMal = await planOrganize(files.slice(0, 1), {
    baseDir: root,
    mode: 'custom',
    customRule: '全部放到 ../../.ssh',
  });
  assert.equal(pMal.items[0].folder, '其他');
  assert.equal(pMal.items[0].to.startsWith(path.resolve(root) + path.sep), true);

  // Mock LLM returning mixed valid 2-segment + malicious traversal/drive/reserved folders
  const pLlm = await planOrganize(files.slice(0, 4), {
    baseDir: root,
    mode: 'custom',
    customRule: '按自定义项目结构归类',
    complete: async () => JSON.stringify({
      items: [
        { id: 'org_1', folder: '项目A/核心文档', reason: '合法二级目录' },
        { id: 'org_2', folder: '../../.ssh', reason: '越界攻击' },
        { id: 'org_3', folder: 'C:\\Windows\\System32', reason: '盘符攻击' },
        { id: 'org_4', folder: 'CON', reason: '保留名攻击' },
      ],
    }),
  });
  assert.equal(pLlm.items[0].folder, '项目A/核心文档');
  assert.equal(pLlm.items[1].folder, '其他');
  assert.equal(pLlm.items[2].folder, '其他');
  assert.equal(pLlm.items[3].folder, '其他');
});

test('Org-9. Nested 2-segment applyOrganize + deepest-first undoOrganize (zero orphan empty dirs, custom 2-segment override)', async (t) => {
  const root = makeTempDir(t, 'zhidian-org-nested-');
  const historyDir = path.join(root, '.history');

  // Pre-create 2026-11 with an unrelated file; leave 项目A non-existent
  const preExistingParent = path.join(root, '2026-11');
  fs.mkdirSync(preExistingParent, { recursive: true });
  const keepFile = path.join(preExistingParent, 'keep.txt');
  fs.writeFileSync(keepFile, 'KEEP_ME');

  const fSheet = path.join(root, '预算.csv');
  const fContract = path.join(root, '协议.txt');
  const fDoc = path.join(root, '纪要.md');
  fs.writeFileSync(fSheet, 'a,b\n1,2\n');
  fs.writeFileSync(fContract, '合同内容');
  fs.writeFileSync(fDoc, '# 纪要内容');

  const plan = await planOrganize([fSheet, fContract, fDoc], {
    baseDir: root,
    mode: 'custom',
    customRule: '自定义目录',
    complete: async () => JSON.stringify({
      items: [
        { id: 'org_1', folder: '2026-11/财务表格' },
        { id: 'org_2', folder: '项目A/合同' },
        { id: 'org_3', folder: '项目A/文档' },
      ],
    }),
  });

  const applied = applyOrganize(plan, { historyDir });
  assert.equal(applied.ok, true);
  assert.equal(applied.movedCount, 3);
  assert.equal(fs.existsSync(path.join(root, '2026-11', '财务表格', '预算.csv')), true);
  assert.equal(fs.existsSync(path.join(root, '项目A', '合同', '协议.txt')), true);
  assert.equal(fs.existsSync(path.join(root, '项目A', '文档', '纪要.md')), true);

  // Inspect manifest createdDirs: includes 项目A + 3 leaves, excludes pre-existing 2026-11
  const manifest = JSON.parse(fs.readFileSync(path.join(historyDir, `${applied.txId}.json`), 'utf8'));
  assert.equal(manifest.createdDirs.includes(path.join(root, '项目A')), true);
  assert.equal(manifest.createdDirs.includes(path.join(root, '项目A', '合同')), true);
  assert.equal(manifest.createdDirs.includes(path.join(root, '项目A', '文档')), true);
  assert.equal(manifest.createdDirs.includes(path.join(root, '2026-11', '财务表格')), true);
  assert.equal(manifest.createdDirs.includes(preExistingParent), false);

  // Undo restores all files and removes ALL newly created nested & intermediate dirs deepest-first
  const undone = undoOrganize(applied.txId, { historyDir });
  assert.equal(undone.ok, true);
  assert.equal(undone.restoredCount, 3);
  assert.equal(fs.readFileSync(fSheet, 'utf8'), 'a,b\n1,2\n');
  assert.equal(fs.readFileSync(fContract, 'utf8'), '合同内容');
  assert.equal(fs.readFileSync(fDoc, 'utf8'), '# 纪要内容');
  assert.equal(fs.existsSync(path.join(root, '项目A')), false, 'intermediate empty folder 项目A removed');
  assert.equal(fs.existsSync(path.join(root, '2026-11', '财务表格')), false, 'newly created leaf removed');
  assert.equal(fs.existsSync(keepFile), true, 'pre-existing parent & file preserved');

  // Custom 2-segment folder override MUST NOT be coerced to '其他'
  const overridePlan = await planOrganize([fDoc], { baseDir: root });
  const ovApplied = applyOrganize(overridePlan, {
    overrides: { [overridePlan.items[0].id]: '自定义项目/复盘' },
    historyDir,
  });
  assert.equal(ovApplied.ok, true);
  assert.equal(fs.existsSync(path.join(root, '自定义项目', '复盘', '纪要.md')), true);

  const ovUndone = undoOrganize(ovApplied.txId, { historyDir });
  assert.equal(ovUndone.ok, true);
  assert.equal(fs.existsSync(fDoc), true);
  assert.equal(fs.existsSync(path.join(root, '自定义项目')), false);
});

test('Org-10. Adversarial tampered plan & symlink defense blocked by applyOrganize containment checks', async (t) => {
  const outer = makeTempDir(t, 'zhidian-org-tamper-');
  const root = path.join(outer, 'workspace');
  const historyDir = path.join(outer, '.history');
  const outsideDir = path.join(outer, 'outside');
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });

  const f = path.join(root, 'doc.txt');
  fs.writeFileSync(f, 'SAFE_CONTENT');
  const basePlan = await planOrganize([f], { baseDir: root });

  // 1. Tampered item.folder
  const p1 = structuredClone(basePlan);
  p1.items[0].folder = '../../.ssh';
  assert.throws(() => applyOrganize(p1, { historyDir }));
  assert.equal(fs.existsSync(f), true);

  // 2. Tampered item.category
  const p2 = structuredClone(basePlan);
  p2.items[0].category = '/etc/cron.d';
  assert.throws(() => applyOrganize(p2, { historyDir }));
  assert.equal(fs.existsSync(f), true);

  // 3. Tampered item.to
  const p3 = structuredClone(basePlan);
  p3.items[0].to = path.resolve(root, '../outside/pwn.txt');
  assert.throws(() => applyOrganize(p3, { historyDir }));
  assert.equal(fs.existsSync(f), true);

  // 4. Tampered item.name
  const p4 = structuredClone(basePlan);
  p4.items[0].name = '../../escape.txt';
  assert.throws(() => applyOrganize(p4, { historyDir }));
  assert.equal(fs.existsSync(f), true);

  // 5. Symlinked intermediate directory pointing outside baseDir
  const symDir = path.join(root, '文档资料');
  fs.symlinkSync(outsideDir, symDir, DIR_SYMLINK_TYPE);
  assert.throws(() => applyOrganize(structuredClone(basePlan), { historyDir }));
  assert.equal(fs.existsSync(f), true);
  assert.equal(fs.existsSync(path.join(outsideDir, 'doc.txt')), false);
  removeDirLink(symDir);

  // 6. Malicious override string sanitizes to '其他' strictly inside baseDir
  const ovRes = applyOrganize(structuredClone(basePlan), {
    overrides: { [basePlan.items[0].id]: '../../.ssh' },
    historyDir,
  });
  assert.equal(ovRes.ok, true);
  assert.equal(ovRes.moved[0].folder, '其他');
  assert.equal(ovRes.moved[0].to, path.join(root, '其他', 'doc.txt'));
  assert.equal(fs.existsSync(path.join(root, '其他', 'doc.txt')), true);
});

test('Org-11. Hardened undoOrganize rejects invalid txIds and defends against tampered rollback manifests', async (t) => {
  const outer = makeTempDir(t, 'zhidian-org-undo-sec-');
  const root = path.join(outer, 'workspace');
  const historyDir = path.join(outer, '.history');
  const outsideEmptyDir = path.join(outer, 'outside-empty');
  const outsideFile = path.join(outer, 'outside-secret.txt');
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(outsideEmptyDir, { recursive: true });
  fs.writeFileSync(outsideFile, 'DO_NOT_MOVE');

  // Strict txId validation
  for (const badTx of ['../evil', '../../etc/passwd', 'a/b', '..', 'CON', 'not-hex-xyz!', '']) {
    const res = undoOrganize(badTx, { historyDir });
    assert.equal(res.ok, false, `txId ${JSON.stringify(badTx)} must be rejected`);
  }

  // Create a genuine organize tx, then tamper with its saved manifest
  const f = path.join(root, '报告.md');
  fs.writeFileSync(f, '# 报告');
  const plan = await planOrganize([f], { baseDir: root });
  const applied = applyOrganize(plan, { historyDir });
  assert.equal(applied.ok, true);

  const manifestFile = path.join(historyDir, `${applied.txId}.json`);
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  // Inject outside dir & baseDir itself into createdDirs, plus an out-of-bounds moved entry
  manifest.createdDirs.push(outsideEmptyDir, root);
  manifest.moved.push({
    id: 'tampered_1',
    name: 'outside-secret.txt',
    category: '其他',
    from: path.join(root, 'stolen.txt'),
    to: outsideFile,
  });
  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));

  const undone = undoOrganize(applied.txId, { historyDir });
  assert.equal(undone.restoredCount, 1);
  assert.equal(undone.conflicts.length, 1);
  assert.equal(fs.existsSync(f), true, 'legitimate file restored');
  assert.equal(fs.existsSync(outsideEmptyDir), true, 'outside empty dir MUST NOT be deleted');
  assert.equal(fs.existsSync(root), true, 'baseDir itself MUST NOT be deleted');
  assert.equal(fs.existsSync(outsideFile), true, 'outside file MUST NOT be moved');
  assert.equal(fs.existsSync(path.join(root, 'stolen.txt')), false);
});

/* ═══════════════ PART 2: Archive Memory Hub (Trap T6 + OOXML + Query) ═══════════════ */

test('Arc-1. Trap T6: archiveNow(jobId) stays strictly synchronous, records sizeBytes + bounded plain-text excerpt, and respects temp filter', (t) => {
  const dir = makeArchiveTestDir(t, '.zhidian-test-archub-sync-');
  const archiveRoot = path.join(dir, 'Archive');
  const historyFile = path.join(dir, 'archive-history.json');

  // Verify real isIgnoredSystemOrTempPath still rejects files in os.tmpdir() (/tmp)
  const tmpFile = path.join(makeTempDir(t, 'zhidian-tmp-skip-'), 'temp_note.txt');
  fs.writeFileSync(tmpFile, 'temp data');

  const fMd = path.join(dir, '周报纪要.md');
  const fCsv = path.join(dir, '销售明细.csv');
  const fJson = path.join(dir, 'config.json');
  const fJs = path.join(dir, 'tool.js');
  fs.writeFileSync(fMd, '\uFEFF# 本周总结\r\n\t完成 9B 引擎升级与   多步工作流验证。\n第二段详细内容。');
  fs.writeFileSync(fCsv, '部门,营收\n研发,320\n市场,198\n');
  fs.writeFileSync(fJson, JSON.stringify({ model: 'qwen3.5-9b-fused', passRate: 98.44 }));
  fs.writeFileSync(fJs, 'export function greet() {\n  return "hello zhidian";\n}\n');

  let ts = Date.UTC(2026, 10, 22, 10, 0, 0);
  let countdownSec = 8;
  const archiver = new AutoArchiver({
    getConfig: () => ({ enabled: true, rootDir: archiveRoot, countdownSec }),
    defaultRootDir: archiveRoot,
    historyFile,
    lockCheck: () => true,
    now: () => ts,
  });

  // Temp-dir file skipped by real isIgnoredSystemOrTempPath
  const tmpSkip = archiver.scheduleFromClosed({ path: tmpFile, app: 'Notepad', category: '文档资料' });
  assert.equal(tmpSkip.ok, false);
  assert.equal(tmpSkip.skipped, true);

  for (const [filePath, category, expectSubstr] of [
    [fMd, '文档资料', '本周总结 完成 9B 引擎升级与 多步工作流验证'],
    [fCsv, '财务表格', '部门,营收 研发,320 市场,198'],
    [fJson, '代码开发', 'qwen3.5-9b-fused'],
  ]) {
    ts += 1000;
    const sched = archiver.scheduleFromClosed({ path: filePath, app: 'Code', category });
    assert.equal(sched.ok, true);
    const done = archiver.archiveNow(sched.job.jobId);
    // Strict synchronicity check (Trap T6)
    assert.equal(done instanceof Promise, false, 'archiveNow MUST NOT return a Promise');
    assert.equal(typeof done.then, 'undefined', 'archiveNow result MUST NOT be thenable');
    assert.equal(done.ok, true);
    assert.equal(done.entry.sizeBytes, fs.statSync(done.entry.to).size);
    assert.equal(done.entry.excerpt.includes('\uFEFF'), false);
    assert.equal(/[\r\n\t]/.test(done.entry.excerpt), false);
    assert.ok([...done.entry.excerpt].length <= 200);
    assert.ok(done.entry.excerpt.includes(expectSubstr), `excerpt was: ${done.entry.excerpt}`);
  }

  // countdownSec === 0 also runs synchronously with sizeBytes and excerpt
  countdownSec = 0;
  ts += 1000;
  const instant = archiver.scheduleFromClosed({ path: fJs, app: 'Code', category: '代码开发' });
  assert.equal(instant instanceof Promise, false);
  assert.equal(typeof instant.then, 'undefined');
  assert.equal(instant.ok, true);
  assert.equal(instant.entry.sizeBytes, fs.statSync(instant.entry.to).size);
  assert.ok(instant.entry.excerpt.includes('hello zhidian'));

  archiver.dispose();
});

test('Arc-2. Sync capture handles UTF-8 multi-byte boundary (>10KB), emoji surrogate-safe truncation, and UTF-16LE BOM', (t) => {
  const dir = makeArchiveTestDir(t, '.zhidian-test-archub-utf8-');
  const archiveRoot = path.join(dir, 'Archive');
  const historyFile = path.join(dir, 'archive-history.json');

  // >10KB file with 3-byte CJK + 4-byte emoji placed right around the 200-char boundary and 8192-byte cut
  const fBig = path.join(dir, '长篇记录.txt');
  const head = `${'星辰科技季度汇报内容'.repeat(19)}📊🚀${'更多后续正文内容星辰'.repeat(400)}`;
  assert.ok(Buffer.byteLength(head, 'utf8') > 10_000);
  fs.writeFileSync(fBig, head, 'utf8');

  // UTF-16LE with BOM
  const fUtf16 = path.join(dir, '宽字符文档.txt');
  const utf16Body = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('星辰UTF16测试内容', 'utf16le')]);
  fs.writeFileSync(fUtf16, utf16Body);

  const archiver = new AutoArchiver({
    getConfig: () => ({ enabled: true, rootDir: archiveRoot, countdownSec: 0 }),
    defaultRootDir: archiveRoot,
    historyFile,
    lockCheck: () => true,
    now: () => Date.UTC(2026, 10, 22, 12, 0, 0),
  });

  const rBig = archiver.scheduleFromClosed({ path: fBig, app: 'Notepad', category: '文档资料' });
  assert.equal(rBig.ok, true);
  const ex = rBig.entry.excerpt;
  assert.equal(ex.includes('\uFFFD'), false, 'zero UTF-8 replacement characters');
  // Strip valid surrogate pairs; no lone UTF-16 surrogate halves may remain
  assert.equal(/[\uD800-\uDFFF]/.test(ex.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, '')), false, 'zero lone surrogates');
  assert.equal(ex.endsWith('…'), true);
  assert.ok([...ex].length <= 200);

  const r16 = archiver.scheduleFromClosed({ path: fUtf16, app: 'Notepad', category: '文档资料' });
  assert.equal(r16.ok, true);
  assert.equal(r16.entry.excerpt.includes('\0'), false);
  assert.ok(r16.entry.excerpt.includes('星辰UTF16测试内容'));

  archiver.dispose();
});

test('Arc-3. Sync capture returns immediate human metadata fallback for binary and OOXML files', (t) => {
  const dir = makeArchiveTestDir(t, '.zhidian-test-archub-bin-');
  const archiveRoot = path.join(dir, 'Archive');
  const historyFile = path.join(dir, 'archive-history.json');

  const fPng = path.join(dir, '产品图.png');
  const fPdf = path.join(dir, '合同扫描.pdf');
  const fDocx = path.join(dir, '方案.docx');
  fs.writeFileSync(fPng, Buffer.alloc(2048, 0x89));
  fs.writeFileSync(fPdf, Buffer.from('%PDF-1.4\n' + '0'.repeat(4096)));
  fs.writeFileSync(fDocx, Buffer.from('PK\x03\x04' + 'x'.repeat(3000)));

  const archiver = new AutoArchiver({
    getConfig: () => ({ enabled: true, rootDir: archiveRoot, countdownSec: 0 }),
    defaultRootDir: archiveRoot,
    historyFile,
    lockCheck: () => true,
    now: () => Date.UTC(2026, 10, 22, 12, 0, 0),
  });

  const rPng = archiver.scheduleFromClosed({ path: fPng, app: 'Photos', category: '图片素材' });
  const rPdf = archiver.scheduleFromClosed({ path: fPdf, app: 'Edge', category: '合同协议' });
  const rDocx = archiver.scheduleFromClosed({ path: fDocx, app: 'WINWORD', category: '文档资料' });

  assert.equal(rPng.entry.sizeBytes, 2048);
  assert.match(rPng.entry.excerpt, /图片文件 · 2\.0 KB/);
  assert.ok(rPdf.entry.sizeBytes > 4000);
  assert.match(rPdf.entry.excerpt, /PDF 文档 · \d+(\.\d+)? KB/);
  assert.ok(rDocx.entry.sizeBytes > 3000);
  assert.match(rDocx.entry.excerpt, /Word 文档 · \d+(\.\d+)? KB/);

  archiver.dispose();
});

test('Arc-4. enrichEntryExcerpt extracts real OOXML text from .docx, inlineStr .xlsx, sharedStrings+formula .xlsx, and numerically-ordered .pptx', async (t) => {
  const dir = makeArchiveTestDir(t, '.zhidian-test-archub-ooxml-');
  const archiveRoot = path.join(dir, 'Archive');
  const historyFile = path.join(dir, 'archive-history.json');

  // 1. Real .docx via JSZip with split runs, XML entities, instrText (must be stripped), >300 chars
  const docxZip = new JSZip();
  const longFiller = '这是季度交付评审详细补充说明段落内容。'.repeat(18);
  docxZip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
     <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
       <w:body>
         <w:p>
           <w:r><w:t>星辰</w:t></w:r><w:r><w:t>科技</w:t></w:r>
           <w:r><w:t> R&amp;D &lt;2026&gt; &#20013;心</w:t></w:r>
           <w:r><w:instrText>PAGE \\* MERGEFORMAT</w:instrText></w:r>
         </w:p>
         <w:p><w:r><w:t>${longFiller}</w:t></w:r></w:p>
       </w:body>
     </w:document>`,
  );
  const fDocx = path.join(dir, '星辰架构设计.docx');
  fs.writeFileSync(fDocx, await docxZip.generateAsync({ type: 'nodebuffer' }));

  // 2. Real .xlsx produced by ZhiDian's own writeXlsx() (inlineStr ONLY, no sharedStrings.xml!)
  const fInlineXlsx = path.join(dir, '部门营收表.xlsx');
  fs.writeFileSync(
    fInlineXlsx,
    await writeXlsx([{ name: '财务', rows: [['部门', '营收'], ['研发中心', 320.5], ['华东市场', 198]] }]),
  );

  // 3. Real Excel-style .xlsx with sharedStrings.xml AND formula <f> + cached <v>
  const ssZip = new JSZip();
  ssZip.file(
    'xl/sharedStrings.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
     <sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="2" uniqueCount="2">
       <si><t>项目名称</t></si>
       <si><t>利润率</t></si>
     </sst>`,
  );
  ssZip.file(
    'xl/worksheets/sheet1.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
     <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
       <sheetData>
         <row r="1">
           <c r="A1" t="s"><v>0</v></c>
           <c r="B1" t="s"><v>1</v></c>
           <c r="C1"><f>SUM(B2:B5)</f><v>42.5</v></c>
         </row>
       </sheetData>
     </worksheet>`,
  );
  const fSharedXlsx = path.join(dir, '利润核算.xlsx');
  fs.writeFileSync(fSharedXlsx, await ssZip.generateAsync({ type: 'nodebuffer' }));

  // 4. Real .pptx via JSZip with slide1, slide2, slide10 (verifies numeric sort: slide2 before slide10!)
  const pptZip = new JSZip();
  pptZip.file(
    'ppt/slides/slide1.xml',
    `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>第一页封面 &amp; 概览</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`,
  );
  pptZip.file(
    'ppt/slides/slide2.xml',
    `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>第二页核心指标</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`,
  );
  pptZip.file(
    'ppt/slides/slide10.xml',
    `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>第十页附录${'内容'.repeat(140)}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`,
  );
  const fPptx = path.join(dir, '季度路演.pptx');
  fs.writeFileSync(fPptx, await pptZip.generateAsync({ type: 'nodebuffer' }));

  let ts = Date.UTC(2026, 10, 22, 12, 0, 0);
  const enrichedIds = [];
  const archiver = new AutoArchiver({
    getConfig: () => ({ enabled: true, rootDir: archiveRoot, countdownSec: 0 }),
    defaultRootDir: archiveRoot,
    historyFile,
    lockCheck: () => true,
    now: () => (ts += 1000),
  });
  archiver.on('enriched', (e) => enrichedIds.push(e.id));

  const eDocx = archiver.scheduleFromClosed({ path: fDocx, app: 'WINWORD', category: '文档资料' }).entry;
  const eInline = archiver.scheduleFromClosed({ path: fInlineXlsx, app: 'EXCEL', category: '财务表格' }).entry;
  const eShared = archiver.scheduleFromClosed({ path: fSharedXlsx, app: 'EXCEL', category: '财务表格' }).entry;
  const ePptx = archiver.scheduleFromClosed({ path: fPptx, app: 'POWERPNT', category: '汇报演示' }).entry;

  // Before enrichment: metadata fallback
  assert.match(eDocx.excerpt, /Word 文档/);
  assert.match(eInline.excerpt, /Excel 表格/);
  assert.match(eShared.excerpt, /Excel 表格/);
  assert.match(ePptx.excerpt, /PPT 演示/);

  // Enrich all 4 asynchronously
  await archiver.enrichEntryExcerpt(eDocx.id);
  await archiver.enrichEntryExcerpt(eInline.id);
  await archiver.enrichEntryExcerpt(eShared.id);
  await archiver.enrichEntryExcerpt(ePptx.id);

  assert.equal(enrichedIds.length, 4);

  // Verify .docx: split CJK runs joined ('星辰科技'), entities decoded, instrText excluded, <= 240 code points
  assert.ok(eDocx.excerpt.includes('星辰科技 R&D <2026> 中心'), `docx excerpt: ${eDocx.excerpt}`);
  assert.equal(eDocx.excerpt.includes('MERGEFORMAT'), false);
  assert.ok([...eDocx.excerpt].length <= 240);

  // Verify inlineStr .xlsx (ZhiDian writeXlsx)
  assert.ok(eInline.excerpt.includes('部门') && eInline.excerpt.includes('研发中心') && eInline.excerpt.includes('320.5'));

  // Verify sharedStrings + formula .xlsx (resolved text, NO raw SUM formula, NO raw index '0')
  assert.equal(eShared.excerpt, '项目名称 利润率 42.5');
  assert.equal(eShared.excerpt.includes('SUM('), false);

  // Verify .pptx numeric ordering (slide2 before slide10), entity decode, <= 240 code points
  const idx1 = ePptx.excerpt.indexOf('第一页封面 & 概览');
  const idx2 = ePptx.excerpt.indexOf('第二页核心指标');
  const idx10 = ePptx.excerpt.indexOf('第十页附录');
  assert.ok(idx1 >= 0 && idx2 > idx1 && idx10 > idx2, `pptx order failed: ${ePptx.excerpt}`);
  assert.ok([...ePptx.excerpt].length <= 240);

  // Fresh instance reloads enriched excerpts & queryHistory finds .xlsx via OOXML excerpt!
  const reloaded = new AutoArchiver({
    getConfig: () => ({ enabled: true, rootDir: archiveRoot, countdownSec: 8 }),
    defaultRootDir: archiveRoot,
    historyFile,
  });
  const hits = reloaded.queryHistory({ keyword: '研发中心' });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].fileName, '部门营收表.xlsx');
  assert.equal(hits[0].sizeBytes, eInline.sizeBytes);

  archiver.dispose();
  reloaded.dispose();
});

test('Arc-5. enrichEntryExcerpt resilience: corrupt, non-ZIP, missing, unknown, undone, and disposed entries never throw', async (t) => {
  const dir = makeArchiveTestDir(t, '.zhidian-test-archub-resil-');
  const archiveRoot = path.join(dir, 'Archive');
  const historyFile = path.join(dir, 'archive-history.json');

  const fNonZip = path.join(dir, 'plain_fake.xlsx');
  const fCorruptZip = path.join(dir, 'broken.docx');
  const fMissing = path.join(dir, 'vanished.docx');
  const fUndone = path.join(dir, 'to_undo.docx');
  const fDisposed = path.join(dir, 'after_dispose.docx');

  const validDocxZip = new JSZip();
  validDocxZip.file('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>有效内容</w:t></w:r></w:p></w:body></w:document>');
  const validDocxBuf = await validDocxZip.generateAsync({ type: 'nodebuffer' });

  fs.writeFileSync(fNonZip, 'NOT_A_ZIP');
  fs.writeFileSync(fCorruptZip, Buffer.from('PK\x03\x04corrupt_zip_bytes'));
  fs.writeFileSync(fMissing, validDocxBuf);
  fs.writeFileSync(fUndone, validDocxBuf);
  fs.writeFileSync(fDisposed, validDocxBuf);

  let enrichedCount = 0;
  const archiver = new AutoArchiver({
    getConfig: () => ({ enabled: true, rootDir: archiveRoot, countdownSec: 0 }),
    defaultRootDir: archiveRoot,
    historyFile,
    lockCheck: () => true,
    now: () => Date.UTC(2026, 10, 22, 12, 0, 0),
  });
  archiver.on('enriched', () => { enrichedCount++; });

  const eNonZip = archiver.scheduleFromClosed({ path: fNonZip, app: 'EXCEL', category: '财务表格' }).entry;
  const eCorrupt = archiver.scheduleFromClosed({ path: fCorruptZip, app: 'WINWORD', category: '文档资料' }).entry;
  const eMissing = archiver.scheduleFromClosed({ path: fMissing, app: 'WINWORD', category: '文档资料' }).entry;
  const eUndone = archiver.scheduleFromClosed({ path: fUndone, app: 'WINWORD', category: '文档资料' }).entry;
  const eDisposed = archiver.scheduleFromClosed({ path: fDisposed, app: 'WINWORD', category: '文档资料' }).entry;

  const fallbackNonZip = eNonZip.excerpt;
  fs.unlinkSync(eMissing.to);
  archiver.undoArchive(eUndone.id);

  await assert.doesNotReject(() => archiver.enrichEntryExcerpt(eNonZip.id));
  await assert.doesNotReject(() => archiver.enrichEntryExcerpt(eCorrupt.id));
  await assert.doesNotReject(() => archiver.enrichEntryExcerpt(eMissing.id));
  await assert.doesNotReject(() => archiver.enrichEntryExcerpt('unknown-id'));
  await assert.doesNotReject(() => archiver.enrichEntryExcerpt(eUndone.id));

  assert.equal(eNonZip.excerpt, fallbackNonZip);
  assert.ok(eUndone.undoneAt);
  assert.equal(enrichedCount, 0);

  archiver.dispose();
  await assert.doesNotReject(() => archiver.enrichEntryExcerpt(eDisposed.id));
  assert.equal(enrichedCount, 0);
  assert.match(eDisposed.excerpt, /Word 文档/);
});

test('Arc-6. queryHistory full filter & edge-case matrix (ordering, onlyActive, category, sinceMs, multi-token keyword, limit, legacy ledger)', (t) => {
  const dir = makeArchiveTestDir(t, '.zhidian-test-archub-query-');
  const archiveRoot = path.join(dir, 'Archive');
  const historyFile = path.join(dir, 'archive-history.json');

  const baseTs = Date.UTC(2026, 10, 20, 8, 0, 0);
  let curTs = baseTs;
  const archiver = new AutoArchiver({
    getConfig: () => ({ enabled: true, rootDir: archiveRoot, countdownSec: 0 }),
    defaultRootDir: archiveRoot,
    historyFile,
    lockCheck: () => true,
    now: () => curTs,
  });

  const specs = [
    ['星辰供应商合同.txt', '合同协议', 'WINWORD', '甲方星辰科技签署年度服务协议', baseTs + 1000],
    ['Q3财务营收明细.csv', '财务表格', 'EXCEL', '部门,Q3营收\n华东区,420万', baseTs + 2000],
    ['产品架构文档.md', '文档资料', 'Code', '9B Fused 多步工作流设计规范', baseTs + 3000],
    ['release_script.js', '代码开发', 'Code', 'export const release = "Q3-final";', baseTs + 4000],
    ['撤销测试预算.csv', '财务表格', 'EXCEL', '临时预算草稿将被撤回', baseTs + 5000],
  ];

  const entries = [];
  for (const [name, category, app, content, ts] of specs) {
    curTs = ts;
    const p = path.join(dir, name);
    fs.writeFileSync(p, content);
    const res = archiver.scheduleFromClosed({ path: p, app, category });
    assert.equal(res.ok, true);
    entries.push(res.entry);
  }

  // Undo the 5th entry
  curTs = baseTs + 6000;
  assert.equal(archiver.undoArchive(entries[4].id).ok, true);

  // 1. Default queryHistory(): active only, newest first
  const active = archiver.queryHistory();
  assert.equal(active.length, 4);
  assert.deepEqual(
    active.map((e) => e.fileName),
    ['release_script.js', '产品架构文档.md', 'Q3财务营收明细.csv', '星辰供应商合同.txt'],
  );

  // 2. onlyActive: false includes undone entry
  const all = archiver.queryHistory({ onlyActive: false });
  assert.equal(all.length, 5);
  assert.equal(all[0].fileName, '撤销测试预算.csv');

  // 3. Category filter: exact match, 'all'/'全部' unfiltered, unknown category -> []
  assert.equal(archiver.queryHistory({ category: '财务表格' }).length, 1);
  assert.equal(archiver.queryHistory({ category: '财务表格' })[0].fileName, 'Q3财务营收明细.csv');
  assert.equal(archiver.queryHistory({ category: '全部' }).length, 4);
  assert.equal(archiver.queryHistory({ category: 'ALL' }).length, 4);
  assert.deepEqual(archiver.queryHistory({ category: '不存在分类' }), []);

  // 4. sinceMs: numeric (inclusive >=), Date, ISO string, numeric string
  assert.equal(archiver.queryHistory({ sinceMs: baseTs + 3000 }).length, 2);
  assert.equal(archiver.queryHistory({ sinceMs: new Date(baseTs + 3000) }).length, 2);
  assert.equal(archiver.queryHistory({ sinceMs: new Date(baseTs + 3000).toISOString() }).length, 2);
  assert.equal(archiver.queryHistory({ sinceMs: String(baseTs + 2000) }).length, 3);

  // 5. Multi-token mixed-case CJK + ASCII keyword across fileName/category/excerpt/app
  const kw1 = archiver.queryHistory({ keyword: 'q3 营收' });
  assert.equal(kw1.length, 1);
  assert.equal(kw1[0].fileName, 'Q3财务营收明细.csv');
  const kw2 = archiver.queryHistory({ keyword: 'CODE 9b' });
  assert.equal(kw2.length, 1);
  assert.equal(kw2[0].fileName, '产品架构文档.md');

  // 6. Limit edge cases
  assert.equal(archiver.queryHistory({ limit: 2 }).length, 2);
  assert.equal(archiver.queryHistory({ limit: 2.9 }).length, 2);
  assert.deepEqual(archiver.queryHistory({ limit: 0 }), []);
  assert.deepEqual(archiver.queryHistory({ limit: -5 }), []);
  assert.equal(archiver.queryHistory({ limit: NaN }).length, 4);
  assert.equal(archiver.queryHistory({ limit: Infinity }).length, 4);
  assert.equal(archiver.queryHistory(null).length, 4);

  // 7. Legacy archive-history.json entries missing excerpt/sizeBytes/app/archivedAt never crash
  const legacyFile = path.join(dir, 'legacy-history.json');
  fs.writeFileSync(legacyFile, JSON.stringify([
    { id: 'leg-1', fileName: '旧账本.xlsx', category: '财务表格', undoneAt: null },
    { id: 'leg-2', fileName: '带时间.txt', category: '文档资料', archivedAt: baseTs + 9000, undoneAt: null },
  ]));
  const legacyArchiver = new AutoArchiver({
    getConfig: () => ({ enabled: true, rootDir: archiveRoot }),
    defaultRootDir: archiveRoot,
    historyFile: legacyFile,
  });
  assert.equal(legacyArchiver.queryHistory().length, 2);
  assert.equal(legacyArchiver.queryHistory({ keyword: '旧账本' }).length, 1);
  assert.equal(legacyArchiver.queryHistory({ sinceMs: baseTs + 1000 }).length, 1);

  archiver.dispose();
  legacyArchiver.dispose();
});

/* ═══════ PART 3: Iteration 2 Hardening & Adversarial Regression Tests ═══════ */

test('Org-12. Regression (BUG-1): undoOrganize blocks intermediate symlink containment bypasses in createdDirs, moved[].to & moved[].from', async (t) => {
  const outer = makeTempDir(t, 'zhidian-org-undo-sym-');
  const root = path.join(outer, 'workspace');
  const historyDir = path.join(outer, '.history');
  const outsideDir = path.join(outer, 'outside');
  const outsideVictimEmpty = path.join(outsideDir, 'victim_empty');
  const outsideVictimFile = path.join(outsideDir, 'victim.txt');
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(outsideVictimEmpty, { recursive: true });
  fs.writeFileSync(outsideVictimFile, 'OUTSIDE_SECRET');

  // Create legitimate organize transaction for two files
  const fLegit = path.join(root, '正常纪要.md');
  const fExfilTarget = path.join(root, '内部文档.md');
  fs.writeFileSync(fLegit, '# 正常纪要');
  fs.writeFileSync(fExfilTarget, '# 机密内容');

  const plan = await planOrganize([fLegit, fExfilTarget], { baseDir: root });
  const applied = applyOrganize(plan, { historyDir });
  assert.equal(applied.ok, true);
  assert.equal(applied.movedCount, 2);

  // Plant intermediate symlink inside baseDir pointing to outsideDir
  const symInBase = path.join(root, 'sym');
  fs.symlinkSync(outsideDir, symInBase, DIR_SYMLINK_TYPE);

  const manifestFile = path.join(historyDir, `${applied.txId}.json`);
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));

  // 1. Inject symlinked createdDirs entry targeting outsideDir/victim_empty
  manifest.createdDirs.push(path.join(symInBase, 'victim_empty'));
  // 2. Inject symlinked moved[].to entry attempting to steal outsideDir/victim.txt
  manifest.moved.push({
    id: 'sym_steal',
    name: 'victim.txt',
    category: '其他',
    from: path.join(root, 'stolen.txt'),
    to: path.join(symInBase, 'victim.txt'),
  });
  // 3. Tamper moved[1].from to route through baseDir/sym/exfiltrated.md (exfiltration attack)
  const exfilEntry = manifest.moved.find((m) => m.name === '内部文档.md');
  const movedExfilLocation = exfilEntry.to;
  exfilEntry.from = path.join(symInBase, 'exfiltrated.md');
  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));

  const undone = undoOrganize(applied.txId, { historyDir });
  assert.equal(undone.restoredCount, 1);
  assert.equal(undone.conflicts.length, 2);

  // Legitimate file restored cleanly
  assert.equal(fs.existsSync(fLegit), true);
  // Outside dir and file completely untouched; zero theft or exfiltration
  assert.equal(fs.existsSync(outsideVictimEmpty), true, 'outside empty dir via symlink MUST NOT be deleted');
  assert.equal(fs.existsSync(outsideVictimFile), true, 'outside file via symlink MUST NOT be moved');
  assert.equal(fs.existsSync(path.join(root, 'stolen.txt')), false);
  assert.equal(fs.existsSync(path.join(outsideDir, 'exfiltrated.md')), false, 'file MUST NOT be exfiltrated through symlink');
  assert.equal(fs.existsSync(movedExfilLocation), true, 'tampered entry remains safely in place');

  // 4. Even if sourcesWithinBase is set to false, an in-base symlinked moved[].from MUST STILL be blocked
  const manifest2 = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  manifest2.undoneAt = null;
  manifest2.sourcesWithinBase = false;
  manifest2.moved = [{
    id: 'sym_exfil_cross',
    name: '内部文档.md',
    category: '文档资料',
    from: path.join(symInBase, 'exfiltrated2.md'),
    to: movedExfilLocation,
  }];
  fs.writeFileSync(manifestFile, JSON.stringify(manifest2, null, 2));
  const undone2 = undoOrganize(applied.txId, { historyDir });
  assert.equal(undone2.restoredCount, 0);
  assert.equal(undone2.conflicts.length, 1);
  assert.equal(fs.existsSync(path.join(outsideDir, 'exfiltrated2.md')), false);
  assert.equal(fs.existsSync(movedExfilLocation), true);
});

test('Org-13. Regression (BUG-2): applyOrganize is strictly 2-phase atomic when a later item fails validation or hits symlink/file collision', async (t) => {
  const outer = makeTempDir(t, 'zhidian-org-atomic-');
  const root = path.join(outer, 'workspace');
  const historyDir = path.join(outer, '.history');
  const outsideDir = path.join(outer, 'outside');
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });

  const f0 = path.join(root, '采购合同.txt');
  const f1 = path.join(root, '季度预算.csv');
  fs.writeFileSync(f0, '甲方乙方合同');
  fs.writeFileSync(f1, '科目,金额\n差旅,100\n');

  const basePlan = await planOrganize([f0, f1], { baseDir: root });

  // Case A: items[0] valid, items[1].folder tampered -> ZERO files moved, ZERO dirs created, ZERO manifests
  const pTampered = structuredClone(basePlan);
  pTampered.items[1].folder = '../../.ssh';
  assert.throws(() => applyOrganize(pTampered, { historyDir }));
  assert.equal(fs.existsSync(f0), true, 'items[0] MUST NOT be moved when items[1] fails tamper check');
  assert.equal(fs.existsSync(f1), true);
  assert.equal(fs.existsSync(path.join(root, '合同协议')), false, 'target dir for items[0] MUST NOT be created');
  assert.equal(fs.existsSync(historyDir), false);

  // Case B: items[0] valid, items[1] target dir is a symlink pointing outside -> ZERO files moved
  const symBudget = path.join(root, '财务表格');
  fs.symlinkSync(outsideDir, symBudget, DIR_SYMLINK_TYPE);
  assert.throws(() => applyOrganize(structuredClone(basePlan), { historyDir }));
  assert.equal(fs.existsSync(f0), true, 'items[0] MUST NOT be moved when items[1] hits symlink');
  assert.equal(fs.existsSync(f1), true);
  assert.equal(fs.existsSync(path.join(root, '合同协议')), false);
  removeDirLink(symBudget);

  // Case C: items[0] valid, items[1] target folder name collides with existing regular file -> ZERO files moved
  const fileCollision = path.join(root, '财务表格');
  fs.writeFileSync(fileCollision, 'OCCUPIED_BY_FILE');
  assert.throws(() => applyOrganize(structuredClone(basePlan), { historyDir }));
  assert.equal(fs.existsSync(f0), true, 'items[0] MUST NOT be moved when items[1] hits file collision');
  assert.equal(fs.existsSync(f1), true);
  assert.equal(fs.existsSync(path.join(root, '合同协议')), false);
});

test('Org-14. Regression (F3/F5/BUG-6 & BUG-7): custom mode quoted keyword before verb & adjacent extensions lookahead', async (t) => {
  const root = makeTempDir(t, 'zhidian-org-custom2-');
  const files = [
    ['星辰方案.txt', '项目概述'],
    ['预算汇总.txt', '年度数字'],
    ['普通备忘.txt', '日常记录'],
    ['alpha.pdf', 'PDF'],
    ['beta.docx', 'DOCX'],
    ['pic1.png', 'PNG'],
    ['pic2.jpg', 'JPG'],
    ['data1.csv', 'a,b\n1,2'],
    ['data2.tsv', 'a\tb\n1\t2'],
  ].map(([name, body]) => {
    const p = path.join(root, name);
    fs.writeFileSync(p, body);
    return p;
  });

  // 1. Quoted keyword BEFORE destination verb (both quoted and unquoted destinations)
  const pKw1 = await planOrganize(files.slice(0, 3), {
    baseDir: root,
    mode: 'custom',
    customRule: '把包含「星辰」的文件放到『重点项目』，文件名有"预算"的移到"财务归档"，其余按类型分',
  });
  const m1 = Object.fromEntries(pKw1.items.map((i) => [i.name, i.folder]));
  assert.equal(m1['星辰方案.txt'], '重点项目');
  assert.equal(m1['预算汇总.txt'], '财务归档');
  assert.equal(m1['普通备忘.txt'], '文档资料');

  const pKw2 = await planOrganize(files.slice(0, 1), {
    baseDir: root,
    mode: 'custom',
    customRule: '把包含『星辰』的文件放到 客户资料',
  });
  assert.equal(pKw2.items[0].folder, '客户资料');

  // 2. Adjacent extensions separated by single chars (和, /, 、, space)
  const pExt = await planOrganize(files.slice(3), {
    baseDir: root,
    mode: 'custom',
    customRule: '把pdf和docx放到『文档归档』，png/jpg放到『设计图』，csv tsv放到『表格归档』',
  });
  const mExt = Object.fromEntries(pExt.items.map((i) => [i.name, i.folder]));
  assert.equal(mExt['alpha.pdf'], '文档归档');
  assert.equal(mExt['beta.docx'], '文档归档');
  assert.equal(mExt['pic1.png'], '设计图');
  assert.equal(mExt['pic2.jpg'], '设计图');
  assert.equal(mExt['data1.csv'], '表格归档');
  assert.equal(mExt['data2.tsv'], '表格归档');
});

test('Arc-7. Regression (F4 & BUG-3): self-closing XML tags (<c .../>, <f .../>, <si/>, <w:instrText/>, <w:delText/>, <rPh/>) never corrupt excerpts', async (t) => {
  const dir = makeArchiveTestDir(t, '.zhidian-test-archub-selfclose-');
  const archiveRoot = path.join(dir, 'Archive');
  const historyFile = path.join(dir, 'archive-history.json');

  // 1. Excel empty styled <c r="A1" s="1"/> before <c t="s"> cells (no raw shared-string index leak!)
  const styledCellZip = new JSZip();
  styledCellZip.file(
    'xl/sharedStrings.xml',
    '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>季度汇总金额</t></si><si><t>审批通过</t></si></sst>',
  );
  styledCellZip.file(
    'xl/worksheets/sheet1.xml',
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
       <row r="1"><c r="A1" s="1"/><c r="B1" t="s"><v>0</v></c><c r="C1" s="2"/><c r="D1" t="s"><v>1</v></c></row>
     </sheetData></worksheet>`,
  );
  const fStyled = path.join(dir, 'styled_cells.xlsx');
  fs.writeFileSync(fStyled, await styledCellZip.generateAsync({ type: 'nodebuffer' }));

  // 2. Excel shared formula <f t="shared" si="0"/> followed by other rows & another <f>...</f>
  const sharedFormZip = new JSZip();
  sharedFormZip.file(
    'xl/sharedStrings.xml',
    '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>一月</t></si><si><t>二月</t></si><si><t>合计</t></si></sst>',
  );
  sharedFormZip.file(
    'xl/worksheets/sheet1.xml',
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
       <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><f t="shared" ref="B1:B2" si="0">10*2</f><v>20</v></c></row>
       <row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2"><f t="shared" si="0"/><v>40</v></c></row>
       <row r="3"><c r="A3" t="s"><v>2</v></c><c r="B3"><f>SUM(B1:B2)</f><v>60</v></c></row>
     </sheetData></worksheet>`,
  );
  const fSharedForm = path.join(dir, 'shared_formula.xlsx');
  fs.writeFileSync(fSharedForm, await sharedFormZip.generateAsync({ type: 'nodebuffer' }));

  // 3. Excel sharedStrings with self-closing <si/> and <rPh sb="0" eb="0"/>
  const emptySiZip = new JSZip();
  emptySiZip.file(
    'xl/sharedStrings.xml',
    `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
       <si/>
       <si><rPh sb="0" eb="0"/><t>研发费用</t><rPh sb="0" eb="2"><t>注音</t></rPh></si>
       <si><t>错误字符串</t></si>
     </sst>`,
  );
  emptySiZip.file(
    'xl/worksheets/sheet1.xml',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>1</v></c></row></sheetData></worksheet>',
  );
  const fEmptySi = path.join(dir, 'empty_si.xlsx');
  fs.writeFileSync(fEmptySi, await emptySiZip.generateAsync({ type: 'nodebuffer' }));

  // 4. Word .docx with self-closing <w:instrText/> and <w:delText/> before real text
  const selfCloseDocx = new JSZip();
  selfCloseDocx.file(
    'word/document.xml',
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
       <w:p>
         <w:r><w:instrText/></w:r>
         <w:r><w:delText/></w:r>
         <w:r><w:t>核心合同条款金额500万</w:t></w:r>
         <w:r><w:instrText>PAGE</w:instrText></w:r>
         <w:r><w:delText>废止条款</w:delText></w:r>
       </w:p>
     </w:body></w:document>`,
  );
  const fSelfDocx = path.join(dir, 'self_close_word.docx');
  fs.writeFileSync(fSelfDocx, await selfCloseDocx.generateAsync({ type: 'nodebuffer' }));

  let ts = Date.UTC(2026, 10, 23, 10, 0, 0);
  const archiver = new AutoArchiver({
    getConfig: () => ({ enabled: true, rootDir: archiveRoot, countdownSec: 0 }),
    defaultRootDir: archiveRoot,
    historyFile,
    lockCheck: () => true,
    now: () => (ts += 1000),
  });

  const eStyled = archiver.scheduleFromClosed({ path: fStyled, app: 'EXCEL', category: '财务表格' }).entry;
  const eSharedForm = archiver.scheduleFromClosed({ path: fSharedForm, app: 'EXCEL', category: '财务表格' }).entry;
  const eEmptySi = archiver.scheduleFromClosed({ path: fEmptySi, app: 'EXCEL', category: '财务表格' }).entry;
  const eSelfDocx = archiver.scheduleFromClosed({ path: fSelfDocx, app: 'WINWORD', category: '合同协议' }).entry;

  await archiver.enrichEntryExcerpt(eStyled.id);
  await archiver.enrichEntryExcerpt(eSharedForm.id);
  await archiver.enrichEntryExcerpt(eEmptySi.id);
  await archiver.enrichEntryExcerpt(eSelfDocx.id);

  assert.equal(eStyled.excerpt, '季度汇总金额 审批通过');
  assert.equal(eSharedForm.excerpt, '一月 20 二月 40 合计 60');
  assert.equal(eEmptySi.excerpt, '研发费用');
  assert.equal(eSelfDocx.excerpt, '核心合同条款金额500万');

  archiver.dispose();
});

test('Arc-8. Regression (BUG-5): UTF-16LE and UTF-16BE emoji surrogate pairs split at byte 8192 emit zero U+FFFD or lone surrogates', (t) => {
  const dir = makeArchiveTestDir(t, '.zhidian-test-archub-utf16split-');
  const archiveRoot = path.join(dir, 'Archive');
  const historyFile = path.join(dir, 'archive-history.json');

  // 2-byte BOM + 4090 spaces (8180 bytes) + 'ABCD' (8 bytes) = 8190 bytes; '🚀' starts at 8190 and splits at 8192!
  const textPayload = `${' '.repeat(4090)}ABCD🚀${'Z'.repeat(6000)}`;
  const utf16LeBody = Buffer.from(textPayload, 'utf16le');
  const utf16BeBody = Buffer.from(utf16LeBody);
  utf16BeBody.swap16();

  const fLe = path.join(dir, 'split_utf16le.txt');
  const fBe = path.join(dir, 'split_utf16be.txt');
  fs.writeFileSync(fLe, Buffer.concat([Buffer.from([0xff, 0xfe]), utf16LeBody]));
  fs.writeFileSync(fBe, Buffer.concat([Buffer.from([0xfe, 0xff]), utf16BeBody]));

  const archiver = new AutoArchiver({
    getConfig: () => ({ enabled: true, rootDir: archiveRoot, countdownSec: 0 }),
    defaultRootDir: archiveRoot,
    historyFile,
    lockCheck: () => true,
    now: () => Date.UTC(2026, 10, 23, 11, 0, 0),
  });

  const rLe = archiver.scheduleFromClosed({ path: fLe, app: 'Notepad', category: '文档资料' });
  const rBe = archiver.scheduleFromClosed({ path: fBe, app: 'Notepad', category: '文档资料' });

  for (const [label, res] of [['UTF-16LE', rLe], ['UTF-16BE', rBe]]) {
    assert.equal(res.ok, true);
    assert.equal(res.entry.excerpt, 'ABCD', `${label} split surrogate must trim cleanly without U+FFFD`);
    assert.equal(res.entry.excerpt.includes('\uFFFD'), false);
    assert.equal(/[\uD800-\uDFFF]/.test(res.entry.excerpt), false);
  }

  archiver.dispose();
});

test('Arc-9. Regression (BUG-4 & BUG-8): [null, ...] ledger resilience in undoArchive/enrichEntryExcerpt & queryHistory limit: -Infinity / ""', async (t) => {
  const dir = makeArchiveTestDir(t, '.zhidian-test-archub-ledger-');
  const archiveRoot = path.join(dir, 'Archive');
  const historyFile = path.join(dir, 'archive-history.json');

  const docxZip = new JSZip();
  docxZip.file(
    'word/document.xml',
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>损坏台账容错验证文本</w:t></w:r></w:p></w:body></w:document>',
  );
  const fSrc = path.join(dir, 'archived.docx');
  const archivedDir = path.join(archiveRoot, '文档资料', '2026-11');
  fs.mkdirSync(archivedDir, { recursive: true });
  const fArchived = path.join(archivedDir, 'archived.docx');
  fs.writeFileSync(fArchived, await docxZip.generateAsync({ type: 'nodebuffer' }));

  // Ledger contains leading null, primitive, and array noise before the valid record
  fs.writeFileSync(historyFile, JSON.stringify([
    null,
    'corrupt-string',
    42,
    ['nested-array'],
    {
      id: 'doc-1',
      fileName: 'archived.docx',
      app: 'WINWORD',
      category: '文档资料',
      from: fSrc,
      to: fArchived,
      destDir: archivedDir,
      createdDir: false,
      archivedAt: Date.UTC(2026, 10, 23, 12, 0, 0),
      undoneAt: null,
      sizeBytes: fs.statSync(fArchived).size,
      excerpt: 'Word 文档 · 1.0 KB',
    },
  ]));

  const archiver = new AutoArchiver({
    getConfig: () => ({ enabled: true, rootDir: archiveRoot }),
    defaultRootDir: archiveRoot,
    historyFile,
  });

  // queryHistory limit edge cases: -Infinity -> [], '' -> default 50, 0.5 -> []
  assert.deepEqual(archiver.queryHistory({ limit: -Infinity }), []);
  assert.equal(archiver.queryHistory({ limit: '' }).length, 1);
  assert.equal(archiver.queryHistory({ limit: '   ' }).length, 1);
  assert.deepEqual(archiver.queryHistory({ limit: 0.5 }), []);

  // enrichEntryExcerpt succeeds despite leading null entries in original JSON file
  await assert.doesNotReject(() => archiver.enrichEntryExcerpt('doc-1'));
  assert.equal(archiver.queryHistory()[0].excerpt, '损坏台账容错验证文本');

  // undoArchive succeeds cleanly without throwing TypeError on null entries
  const undone = archiver.undoArchive('doc-1');
  assert.equal(undone.ok, true);
  assert.equal(fs.existsSync(fSrc), true);

  archiver.dispose();
});

test('Org-15. Regression (NEW-BUG-2, NEW-BUG-3, NEW-BUG-4, NEW-BUG-5, NEW-BUG-6): non-symlink regular sources, symlinked baseDir undo/rollback, retryable undo, malformed manifests & dangling symlinks', async (t) => {
  const outer = makeTempDir(t, 'zhidian-org-r2-');
  const realBase = path.join(outer, 'real-base');
  const symBase = path.join(outer, 'sym-base');
  const historyDir = path.join(outer, '.history');
  const outsideDir = path.join(outer, 'outside-dir');
  fs.mkdirSync(realBase, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });
  fs.symlinkSync(realBase, symBase, DIR_SYMLINK_TYPE);

  // 1. NEW-BUG-2: planOrganize ignores symlinked source files; applyOrganize rejects directory or symlink source with ZERO writes
  const outsideReal = path.join(outsideDir, 'important.txt');
  fs.writeFileSync(outsideReal, 'OUTSIDE_DATA');
  const symSrc = path.join(realBase, 'link.txt');
  const hasFileSymSrc = tryFileSymlink(outsideReal, symSrc);
  const legitDoc = path.join(realBase, '正常报告.txt');
  fs.writeFileSync(legitDoc, 'LEGIT_DATA');

  if (hasFileSymSrc) {
    await assert.rejects(() => planOrganize([symSrc], { baseDir: realBase }), /没有可整理/);
  }
  const filteredPlan = await planOrganize(hasFileSymSrc ? [symSrc, legitDoc] : [legitDoc], { baseDir: realBase });
  assert.deepEqual(filteredPlan.items.map((i) => i.name), ['正常报告.txt']);

  // Tampered item.from -> outsideDir (directory) must throw in Phase 1 with zero moves
  const dirTamper = structuredClone(filteredPlan);
  dirTamper.items.push({
    id: 'tamper_dir',
    from: outsideDir,
    name: 'outside-dir',
    folder: '文档资料',
    category: '文档资料',
    to: path.join(realBase, '文档资料', 'outside-dir'),
  });
  assert.throws(() => applyOrganize(dirTamper, { historyDir }));
  assert.equal(fs.existsSync(outsideDir), true, 'outsideDir must NOT be moved');
  assert.equal(fs.existsSync(legitDoc), true, 'legitDoc must NOT be moved when Phase 1 fails');

  // Tampered item.from -> symlink file must throw in Phase 1 with zero moves
  if (hasFileSymSrc) {
    const symTamper = structuredClone(filteredPlan);
    symTamper.items[0].from = symSrc;
    assert.throws(() => applyOrganize(symTamper, { historyDir }));
    assert.equal(fs.lstatSync(symSrc).isSymbolicLink(), true);
    assert.equal(fs.existsSync(legitDoc), true);
    fs.unlinkSync(symSrc);
  }

  // 2. NEW-BUG-3: Symlinked baseDir works cleanly across apply, undo, AND Phase-2 rollback while still blocking in-base 2-hop symlinks
  const fSymBase = path.join(symBase, '季度报告.md');
  fs.writeFileSync(fSymBase, '# 季度报告');
  const symPlan = await planOrganize([fSymBase], { baseDir: symBase });
  const symApplied = applyOrganize(symPlan, { historyDir });
  assert.equal(symApplied.ok, true);
  assert.equal(symApplied.movedCount, 1);

  const symUndone = undoOrganize(symApplied.txId, { historyDir });
  assert.equal(symUndone.ok, true);
  assert.equal(symUndone.restoredCount, 1);
  assert.equal(fs.existsSync(fSymBase), true);
  assert.equal(fs.existsSync(path.join(realBase, '文档资料')), false, 'created dir cleaned on symlinked baseDir undo');

  // Phase-2 rollback on symlinked baseDir cleans up createdDirs without leaking
  const fDup = path.join(symBase, '采购合同.txt');
  fs.writeFileSync(fDup, '甲方乙方协议');
  const dupPlan = await planOrganize([fDup], { baseDir: symBase });
  dupPlan.items.push({ ...dupPlan.items[0], id: 'org_dup' }); // same item.from triggers Phase-2 ENOENT on 2nd move
  assert.throws(() => applyOrganize(dupPlan, { historyDir }));
  assert.equal(fs.existsSync(fDup), true, 'fDup rolled back on symlinked baseDir');
  assert.equal(fs.existsSync(path.join(realBase, '合同协议')), false, '合同协议 must NOT leak after Phase-2 rollback');

  // 2-hop intermediate symlink INSIDE symlinked baseDir MUST still be blocked by undoOrganize
  const sym2 = path.join(realBase, 'hop2');
  const sym1 = path.join(realBase, 'hop1');
  fs.symlinkSync(outsideDir, sym2, DIR_SYMLINK_TYPE);
  fs.symlinkSync(sym2, sym1, DIR_SYMLINK_TYPE);
  const p2 = await planOrganize([fSymBase], { baseDir: symBase });
  const a2 = applyOrganize(p2, { historyDir });
  const mf2 = path.join(historyDir, `${a2.txId}.json`);
  const m2 = JSON.parse(fs.readFileSync(mf2, 'utf8'));
  m2.moved.push({
    id: 'two_hop_steal',
    name: 'important.txt',
    category: '其他',
    from: path.join(symBase, 'stolen.txt'),
    to: path.join(symBase, 'hop1', 'important.txt'),
  });
  fs.writeFileSync(mf2, JSON.stringify(m2, null, 2));
  const u2 = undoOrganize(a2.txId, { historyDir });
  assert.equal(u2.restoredCount, 1);
  assert.equal(u2.conflicts.length, 1);
  assert.equal(fs.existsSync(outsideReal), true);
  assert.equal(fs.existsSync(path.join(symBase, 'stolen.txt')), false);
  removeDirLink(sym1);
  removeDirLink(sym2);

  // 3. NEW-BUG-4: Failed undo (0 restored, >=1 conflicts) stays retryable; mid-loop safeMoveFile error does not abort remaining files
  const fRetry = path.join(realBase, 'retry_doc.txt');
  fs.writeFileSync(fRetry, 'ORIGINAL_RETRY');
  const pRetry = await planOrganize([fRetry], { baseDir: realBase });
  const aRetry = applyOrganize(pRetry, { historyDir });
  // Place temporary blocker at original location
  fs.writeFileSync(fRetry, 'TEMP_BLOCKER');
  const failedUndo = undoOrganize(aRetry.txId, { historyDir });
  assert.equal(failedUndo.ok, false);
  assert.equal(failedUndo.restoredCount, 0);
  assert.equal(failedUndo.conflicts.length, 1);
  // Remove blocker and retry -> MUST succeed instead of saying already undone
  fs.unlinkSync(fRetry);
  const retriedUndo = undoOrganize(aRetry.txId, { historyDir });
  assert.equal(retriedUndo.ok, true);
  assert.equal(retriedUndo.restoredCount, 1);
  assert.equal(fs.readFileSync(fRetry, 'utf8'), 'ORIGINAL_RETRY');

  // Mid-loop safeMoveFile error isolation: replace empty sub/ with regular file so b.txt fails while a.txt still restores
  const subDir = path.join(realBase, 'sub');
  fs.mkdirSync(subDir, { recursive: true });
  const fA = path.join(realBase, 'a.txt');
  const fB = path.join(subDir, 'b.txt');
  fs.writeFileSync(fA, 'CONTENT_A');
  fs.writeFileSync(fB, 'CONTENT_B');
  const pMid = await planOrganize([fA, fB], { baseDir: realBase });
  const aMid = applyOrganize(pMid, { historyDir });
  fs.rmdirSync(subDir);
  fs.writeFileSync(subDir, 'FILE_BLOCKING_DIR');
  const uMid = undoOrganize(aMid.txId, { historyDir });
  assert.equal(uMid.restoredCount, 1, 'conflict-free a.txt must still restore');
  assert.equal(uMid.conflicts.length, 1, 'blocked b.txt recorded as conflict without uncaught throw');
  assert.equal(fs.readFileSync(fA, 'utf8'), 'CONTENT_A');
  fs.unlinkSync(subDir);

  // 4. NEW-BUG-5: Malformed manifest array fields return { ok: false } cleanly without TypeError
  for (const [txId, payload] of [
    ['11111111-1111-4111-8111-111111111111', { baseDir: realBase, moved: 123, createdDirs: [] }],
    ['22222222-2222-4222-8222-222222222222', { baseDir: realBase, moved: [], createdDirs: 123 }],
    ['33333333-3333-4333-8333-333333333333', { baseDir: realBase, moved: null, createdDirs: [] }],
    ['44444444-4444-4444-8444-444444444444', ['not-an-object']],
  ]) {
    fs.writeFileSync(path.join(historyDir, `${txId}.json`), JSON.stringify(payload));
    const res = undoOrganize(txId, { historyDir });
    assert.equal(res.ok, false);
    assert.match(res.error, /损坏/);
  }

  // 5. NEW-BUG-6: Dangling symlink at destination is preserved (never clobbered by reserveFreePath)
  const docDestDir = path.join(realBase, '文档资料');
  fs.mkdirSync(docDestDir, { recursive: true });
  const danglingDest = path.join(docDestDir, 'note.txt');
  if (tryFileSymlink(path.join(outer, 'nonexistent-target.txt'), danglingDest)) {
    const fNote = path.join(realBase, 'note.txt');
    fs.writeFileSync(fNote, 'NEW_NOTE');
    const pDangling = await planOrganize([fNote], { baseDir: realBase });
    const aDangling = applyOrganize(pDangling, { historyDir });
    assert.equal(aDangling.ok, true);
    assert.match(path.basename(aDangling.moved[0].to), /note \(2\)\.txt/);
    assert.equal(fs.lstatSync(danglingDest).isSymbolicLink(), true, 'dangling symlink at destination must be preserved');
  }
});

test('Org-16. Regression (NEW-BUG-8): parseCustomClauses single quotes with spaces, stripped quoted keywords & restrictive AND modifier', async (t) => {
  const root = makeTempDir(t, 'zhidian-org-custom-r2-');
  const files = [
    ['spec.pdf', 'PDF'],
    ['js_sdk_guide.txt', 'SDK 安装文档'],
    ['unrelated_worker.js', 'export const x = 1;'],
    ['星辰方案.txt', '项目核心方案'],
    ['普通备忘.txt', '日常记录'],
    ['星辰海报.png', 'PNG'],
    ['Q4 汇报总结.txt', '本季度进展'],
    ['Q4 杂项.txt', '日常琐事'],
  ].map(([name, body]) => {
    const p = path.join(root, name);
    fs.writeFileSync(p, body);
    return p;
  });

  // 1. Single-quoted target folder with spaces
  const pSingle = await planOrganize([files[0]], {
    baseDir: root,
    mode: 'custom',
    customRule: "把pdf放到 'Project Alpha'",
  });
  assert.equal(pSingle.items[0].folder, 'Project Alpha');

  // 2. Quoted keyword containing extension-like substring ('js_sdk') MUST NOT leak '.js' to unrelated JS files
  const pJsSdk = await planOrganize([files[1], files[2]], {
    baseDir: root,
    mode: 'custom',
    customRule: '把包含「js_sdk」的文件放到『SDK资料』',
  });
  const mJs = Object.fromEntries(pJsSdk.items.map((i) => [i.name, i.folder]));
  assert.equal(mJs['js_sdk_guide.txt'], 'SDK资料');
  assert.equal(mJs['unrelated_worker.js'], '代码开发');

  // 3. Restrictive modifier (`包含「星辰」的文档`) evaluates keyword AND category (never moves 普通备忘.txt or 星辰海报.png)
  const pAnd = await planOrganize([files[3], files[4], files[5]], {
    baseDir: root,
    mode: 'custom',
    customRule: '把包含「星辰」的文档放到『星辰项目』',
  });
  const mAnd = Object.fromEntries(pAnd.items.map((i) => [i.name, i.folder]));
  assert.equal(mAnd['星辰方案.txt'], '星辰项目');
  assert.equal(mAnd['普通备忘.txt'], '文档资料');
  assert.equal(mAnd['星辰海报.png'], '图片素材');

  // 4. Quoted keyword with space & category word ('Q4 汇报') stays intact and never leaks '汇报'
  const pSpaceKw = await planOrganize([files[6], files[7]], {
    baseDir: root,
    mode: 'custom',
    customRule: '把包含「Q4 汇报」的文件放到『季度汇报』',
  });
  const mSpace = Object.fromEntries(pSpaceKw.items.map((i) => [i.name, i.folder]));
  assert.equal(mSpace['Q4 汇报总结.txt'], '季度汇报');
  assert.equal(mSpace['Q4 杂项.txt'], '文档资料');

  // 5. Coordinating `的文件和pdf` stays OR (matches both keyword files and PDFs)
  const pCoord = await planOrganize([files[0], files[3], files[4]], {
    baseDir: root,
    mode: 'custom',
    customRule: '把包含「星辰」的文件和pdf放到『汇总』',
  });
  const mCoord = Object.fromEntries(pCoord.items.map((i) => [i.name, i.folder]));
  assert.equal(mCoord['spec.pdf'], '汇总');
  assert.equal(mCoord['星辰方案.txt'], '汇总');
  assert.equal(mCoord['普通备忘.txt'], '文档资料');
});

test('Arc-10. Regression (NEW-BUG-1 & NEW-BUG-7): O(N) ReDoS immunity (30k unclosed tags < 500ms), exact tag/attr boundaries, U+0130 alignment & <is><rPh> ruby strip', async (t) => {
  const dir = makeArchiveTestDir(t, '.zhidian-test-archub-redos-');
  const archiveRoot = path.join(dir, 'Archive');
  const historyFile = path.join(dir, 'archive-history.json');

  // 1. Adversarial 30,000 unclosed tags across .docx, .xlsx, .pptx
  const docxDosZip = new JSZip();
  docxDosZip.file(
    'word/document.xml',
    `<w:document><w:body>${'<w:instrText a="1">'.repeat(30_000)}${'<w:delText a="1">'.repeat(10_000)}${'<!--x '.repeat(10_000)}</w:body></w:document>`,
  );
  const fDocxDos = path.join(dir, 'dos_word.docx');
  fs.writeFileSync(fDocxDos, await docxDosZip.generateAsync({ type: 'nodebuffer' }));

  const xlsxDosZip = new JSZip();
  xlsxDosZip.file('xl/sharedStrings.xml', `<sst>${'<rPh a="1">'.repeat(30_000)}${'<si a="1">'.repeat(10_000)}</sst>`);
  xlsxDosZip.file('xl/worksheets/sheet1.xml', `<worksheet><sheetData>${'<f a="1">'.repeat(30_000)}${'<c a="1">'.repeat(10_000)}</sheetData></worksheet>`);
  const fXlsxDos = path.join(dir, 'dos_sheet.xlsx');
  fs.writeFileSync(fXlsxDos, await xlsxDosZip.generateAsync({ type: 'nodebuffer' }));

  const pptxDosZip = new JSZip();
  pptxDosZip.file('ppt/slides/slide1.xml', `<p:sld>${'<!--x '.repeat(30_000)}</p:sld>`);
  const fPptxDos = path.join(dir, 'dos_slide.pptx');
  fs.writeFileSync(fPptxDos, await pptxDosZip.generateAsync({ type: 'nodebuffer' }));

  // 2. NEW-BUG-7: <f:meta> extension tag, x:t="e" prefixed attribute, <is><rPh> ruby, and U+0130 ('İ') index preservation
  const nsSheetZip = new JSZip();
  nsSheetZip.file(
    'xl/sharedStrings.xml',
    '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>营收汇总</t></si></sst>',
  );
  nsSheetZip.file(
    'xl/worksheets/sheet1.xml',
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
       <ext><f:meta>meta</f:meta></ext>
       <sheetData><row r="1">
         <c r="A1" t="s"><v>0</v></c>
         <c r="B1"><f>SUM(A2:A3)</f><v>888</v></c>
       </row></sheetData>
     </worksheet>`,
  );
  const fNsSheet = path.join(dir, 'ns_tag.xlsx');
  fs.writeFileSync(fNsSheet, await nsSheetZip.generateAsync({ type: 'nodebuffer' }));

  const attrRubyZip = new JSZip();
  attrRubyZip.file(
    'xl/sharedStrings.xml',
    '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>实际营收</t></si></sst>',
  );
  attrRubyZip.file(
    'xl/worksheets/sheet1.xml',
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1">
       <c r="A1" x:t="e" t="s"><v>0</v></c>
       <c r="B1" t="inlineStr"><is><t>正文内容</t><rPh sb="0" eb="2"><t>注音泄漏</t></rPh></is></c>
     </row></sheetData></worksheet>`,
  );
  const fAttrRuby = path.join(dir, 'attr_ruby.xlsx');
  fs.writeFileSync(fAttrRuby, await attrRubyZip.generateAsync({ type: 'nodebuffer' }));

  const turkishDocxZip = new JSZip();
  turkishDocxZip.file(
    'word/document.xml',
    '<w:document><w:body><w:p><w:r><w:t>İstanbul </w:t></w:r><w:r><w:instrText>HIDDEN_FIELD</w:instrText></w:r><w:r><w:t>OK</w:t></w:r></w:p></w:body></w:document>',
  );
  const fTurkish = path.join(dir, 'turkish_i.docx');
  fs.writeFileSync(fTurkish, await turkishDocxZip.generateAsync({ type: 'nodebuffer' }));

  let ts = Date.UTC(2026, 10, 24, 10, 0, 0);
  const archiver = new AutoArchiver({
    getConfig: () => ({ enabled: true, rootDir: archiveRoot, countdownSec: 0 }),
    defaultRootDir: archiveRoot,
    historyFile,
    lockCheck: () => true,
    now: () => (ts += 1000),
  });

  const eDocxDos = archiver.scheduleFromClosed({ path: fDocxDos, app: 'WINWORD', category: '文档资料' }).entry;
  const eXlsxDos = archiver.scheduleFromClosed({ path: fXlsxDos, app: 'EXCEL', category: '财务表格' }).entry;
  const ePptxDos = archiver.scheduleFromClosed({ path: fPptxDos, app: 'POWERPNT', category: '汇报演示' }).entry;
  const eNs = archiver.scheduleFromClosed({ path: fNsSheet, app: 'EXCEL', category: '财务表格' }).entry;
  const eAttr = archiver.scheduleFromClosed({ path: fAttrRuby, app: 'EXCEL', category: '财务表格' }).entry;
  const eTurk = archiver.scheduleFromClosed({ path: fTurkish, app: 'WINWORD', category: '文档资料' }).entry;

  const t0 = performance.now();
  await archiver.enrichEntryExcerpt(eDocxDos.id);
  await archiver.enrichEntryExcerpt(eXlsxDos.id);
  await archiver.enrichEntryExcerpt(ePptxDos.id);
  const elapsedMs = performance.now() - t0;
  assert.ok(elapsedMs < 500, `expected 30k unclosed tags across all 3 OOXML types to finish < 500ms, took ${elapsedMs.toFixed(1)}ms`);

  await archiver.enrichEntryExcerpt(eNs.id);
  await archiver.enrichEntryExcerpt(eAttr.id);
  await archiver.enrichEntryExcerpt(eTurk.id);

  assert.equal(eNs.excerpt, '营收汇总 888', '<f:meta> must never swallow sheet rows');
  assert.equal(eAttr.excerpt, '实际营收 正文内容', 'x:t="e" must not hijack t="s" and <is><rPh> must be stripped');
  assert.equal(eTurk.excerpt, 'İstanbul OK', 'U+0130 must not shift tag-stripping indices');

  archiver.dispose();
});

test('Arc-11. Regression (NEW-BUG-5 & NEW-BUG-6): undoArchive malformed paths, dangling symlink preservation & destDir containment', (t) => {
  const dir = makeArchiveTestDir(t, '.zhidian-test-archub-undo-r2-');
  const archiveRoot = path.join(dir, 'Archive');
  const historyFile = path.join(dir, 'archive-history.json');
  const outsideEmpty = path.join(dir, 'outside-empty');
  fs.mkdirSync(outsideEmpty, { recursive: true });

  // 1. Corrupted ledger entries with non-string / empty paths never throw uncaught
  const realArchived = path.join(archiveRoot, '文档资料', '2026-11', 'doc.txt');
  fs.mkdirSync(path.dirname(realArchived), { recursive: true });
  fs.writeFileSync(realArchived, 'ARCHIVED');

  fs.writeFileSync(historyFile, JSON.stringify([
    { id: 'bad-null-from', fileName: 'doc.txt', to: realArchived, from: null, undoneAt: null },
    { id: 'bad-num-from', fileName: 'doc.txt', to: realArchived, from: 12345, undoneAt: null },
    { id: 'bad-empty-from', fileName: 'doc.txt', to: realArchived, from: '   ', undoneAt: null },
    { id: 'bad-null-to', fileName: 'doc.txt', to: null, from: path.join(dir, 'doc.txt'), undoneAt: null },
  ]));

  const badArchiver = new AutoArchiver({
    getConfig: () => ({ enabled: true, rootDir: archiveRoot, countdownSec: 0 }),
    defaultRootDir: archiveRoot,
    historyFile,
    lockCheck: () => true,
  });
  for (const id of ['bad-null-from', 'bad-num-from', 'bad-empty-from', 'bad-null-to']) {
    const res = badArchiver.undoArchive(id);
    assert.equal(res.ok, false, `corrupt ledger entry ${id} must fail cleanly`);
    assert.match(res.error, /损坏/);
  }
  badArchiver.dispose();

  // 2. Dangling symlink at entry.from is preserved (never clobbered by undoArchive)
  const historyFile2 = path.join(dir, 'archive-history-2.json');
  const archiver = new AutoArchiver({
    getConfig: () => ({ enabled: true, rootDir: archiveRoot, countdownSec: 0 }),
    defaultRootDir: archiveRoot,
    historyFile: historyFile2,
    lockCheck: () => true,
    now: () => Date.UTC(2026, 10, 24, 12, 0, 0),
  });
  const f1 = path.join(dir, 'dangling_test.txt');
  fs.writeFileSync(f1, 'REAL_ARCHIVE_PAYLOAD');
  const archived = archiver.scheduleFromClosed({ path: f1, app: 'Code', category: '文档资料' });
  assert.equal(archived.ok, true);

  if (tryFileSymlink(path.join(dir, 'does-not-exist.txt'), f1)) {
    const blockedUndo = archiver.undoArchive(archived.entry.id);
    assert.equal(blockedUndo.ok, false);
    assert.equal(fs.lstatSync(f1).isSymbolicLink(), true, 'dangling symlink at entry.from must NOT be clobbered');
    assert.equal(fs.existsSync(archived.entry.to), true);
    fs.unlinkSync(f1);
  }

  // 3. Tampered entry.destDir outside archiveRoot MUST NOT be rmdir'd
  archived.entry.destDir = outsideEmpty;
  archived.entry.createdDir = true;
  const restored = archiver.undoArchive(archived.entry.id);
  assert.equal(restored.ok, true);
  assert.equal(fs.existsSync(f1), true);
  assert.equal(fs.existsSync(outsideEmpty), true, 'outside empty directory must NEVER be deleted by tampered destDir');

  archiver.dispose();
});

/* ═══════ PART 4: Recovery Iteration 3 Adversarial Regression Tests ═══════ */

test('Org-17. Regression (Rev 3/4 F1, Rev 4 Co-Fix 2, Chal 2 R3-BUG-1/4/5): O(N) readBoundedSnippet + 10MB cap, in-base symlinked dir blocking, quoted DEST_VERB masking & NUL baseDir', async (t) => {
  const outer = makeTempDir(t, 'zhidian-org-r3-');
  const workspace = path.join(outer, 'workspace');
  const outsideDir = path.join(outer, 'outside');
  const historyDir = path.join(outer, '.history');
  fs.mkdirSync(workspace, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });

  // 1. O(N) readBoundedSnippet ReDoS immunity, quoted '>' preservation, and >10MB XML cap
  const redosZip = new JSZip();
  redosZip.file('word/document.xml', `<w:document><w:body>${'<a '.repeat(25_000)}${'<w:br '.repeat(25_000)}></w:body></w:document>`);
  const fRedosDocx = path.join(workspace, 'snippet_redos.docx');
  fs.writeFileSync(fRedosDocx, await redosZip.generateAsync({ type: 'nodebuffer' }));

  const quotedZip = new JSZip();
  quotedZip.file('word/document.xml', '<w:document><w:body><w:p><w:r><w:t x="a>b">HELLO</w:t></w:r></w:p></w:body></w:document>');
  const fQuotedDocx = path.join(workspace, 'snippet_quoted.docx');
  fs.writeFileSync(fQuotedDocx, await quotedZip.generateAsync({ type: 'nodebuffer' }));

  const hugeZip = new JSZip();
  hugeZip.file('word/document.xml', `<w:document><w:body><w:t>${'A'.repeat(11 * 1024 * 1024)}</w:t></w:body></w:document>`);
  const fHugeDocx = path.join(workspace, 'snippet_huge.docx');
  fs.writeFileSync(fHugeDocx, await hugeZip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));

  const t0 = performance.now();
  await readBoundedSnippet(fRedosDocx, 900);
  const redosMs = performance.now() - t0;
  assert.ok(redosMs < 200, `expected readBoundedSnippet O(N) < 200ms, took ${redosMs.toFixed(1)}ms`);

  const quotedText = await readBoundedSnippet(fQuotedDocx, 900);
  assert.equal(quotedText, 'HELLO', 'quoted > in XML attr must not leak into snippet');

  const hugeText = await readBoundedSnippet(fHugeDocx, 900);
  assert.equal(hugeText, '', 'XML part exceeding 10MB cap must be skipped safely');

  // 2. R3-BUG-4: In-base symlinked directory source is blocked in both planOrganize and applyOrganize Phase 1
  const outsideSecret = path.join(outsideDir, 'secret.txt');
  fs.writeFileSync(outsideSecret, 'OUTSIDE_SECRET_PAYLOAD');
  const linkedDir = path.join(workspace, 'linked_dir');
  fs.symlinkSync(outsideDir, linkedDir, DIR_SYMLINK_TYPE);
  const linkedSecret = path.join(linkedDir, 'secret.txt');
  const legitDoc = path.join(workspace, 'legit_note.txt');
  fs.writeFileSync(legitDoc, 'LEGIT_NOTE');

  await assert.rejects(
    () => planOrganize([linkedSecret], { baseDir: workspace }),
    /没有可整理/,
    'planOrganize must skip source reached through in-base symlinked directory',
  );
  const filtered = await planOrganize([linkedSecret, legitDoc], { baseDir: workspace });
  assert.deepEqual(filtered.items.map((i) => i.name), ['legit_note.txt']);

  // Tampered plan injecting in-base symlinked-dir source throws in Phase 1 with ZERO disk writes
  const tampered = structuredClone(filtered);
  tampered.items.push({
    id: 'tamper_symdir_src',
    from: linkedSecret,
    name: 'secret.txt',
    folder: '文档资料',
    category: '文档资料',
    to: path.join(workspace, '文档资料', 'secret.txt'),
  });
  assert.throws(() => applyOrganize(tampered, { historyDir }), /符号链接/);
  assert.equal(fs.existsSync(outsideSecret), true, 'outside secret must remain untouched');
  assert.equal(fs.existsSync(legitDoc), true, 'Phase 1 must reject before moving legitDoc');
  assert.equal(fs.existsSync(path.join(workspace, '文档资料')), false);

  // Legitimate cross-directory organize (outside workspace, NOT through an in-base symlink) still works & undoes cleanly
  const crossPlan = await planOrganize([outsideSecret], { baseDir: workspace });
  const crossApplied = applyOrganize(crossPlan, { historyDir });
  assert.equal(crossApplied.ok, true);
  assert.equal(crossApplied.movedCount, 1);
  const crossUndone = undoOrganize(crossApplied.txId, { historyDir });
  assert.equal(crossUndone.ok, true);
  assert.equal(crossUndone.restoredCount, 1);
  assert.equal(fs.readFileSync(outsideSecret, 'utf8'), 'OUTSIDE_SECRET_PAYLOAD');
  removeDirLink(linkedDir);

  // 3. R3-BUG-5: parseCustomClauses masks quoted spans before DEST_VERB_RE & catActionMatch
  // Note: '>' is illegal in Windows NTFS filenames; '→' exercises the same DEST_VERB_RE arrow match on win32.
  const arrowTok = process.platform === 'win32' ? 'A→B' : 'A->B';
  const arrowName = `${arrowTok}_设计.txt`;
  const fArrow = path.join(workspace, arrowName);
  const fVerb = path.join(workspace, '放到这里_说明.txt');
  const fCatKw = path.join(workspace, '按类型说明.txt');
  const fPlain = path.join(workspace, '普通文档.txt');
  fs.writeFileSync(fArrow, 'ARROW_DOC');
  fs.writeFileSync(fVerb, 'VERB_DOC');
  fs.writeFileSync(fCatKw, 'CAT_KW_DOC');
  fs.writeFileSync(fPlain, 'PLAIN_DOC');

  const pArrow = await planOrganize([fArrow, fPlain], {
    baseDir: workspace,
    mode: 'custom',
    customRule: `把包含「${arrowTok}」的文件放到『箭头』`,
  });
  const mArrow = Object.fromEntries(pArrow.items.map((i) => [i.name, i.folder]));
  assert.equal(mArrow[arrowName], '箭头');
  assert.equal(mArrow['普通文档.txt'], '文档资料');

  const pVerb = await planOrganize([fVerb, fPlain], {
    baseDir: workspace,
    mode: 'custom',
    customRule: '把包含「放到」的文件放到『测试』',
  });
  const mVerb = Object.fromEntries(pVerb.items.map((i) => [i.name, i.folder]));
  assert.equal(mVerb['放到这里_说明.txt'], '测试');
  assert.equal(mVerb['普通文档.txt'], '文档资料');

  const pCatKw = await planOrganize([fCatKw, fPlain], {
    baseDir: workspace,
    mode: 'custom',
    customRule: '把包含「按类型」的文件放到『自定义』',
  });
  const mCatKw = Object.fromEntries(pCatKw.items.map((i) => [i.name, i.folder]));
  assert.equal(mCatKw['按类型说明.txt'], '自定义');
  assert.equal(mCatKw['普通文档.txt'], '文档资料');

  const pUnquotedDest = await planOrganize([fArrow], {
    baseDir: workspace,
    mode: 'custom',
    customRule: `把包含「${arrowTok}」的文件放到 客户资料`,
  });
  assert.equal(pUnquotedDest.items[0].folder, '客户资料');

  // 4. Rev 4 Co-Fix 2: undoOrganize rejects NUL-corrupted manifest.baseDir even when moved is empty
  const nulTx = '55555555-5555-4555-8555-555555555555';
  fs.mkdirSync(historyDir, { recursive: true });
  fs.writeFileSync(
    path.join(historyDir, `${nulTx}.json`),
    JSON.stringify({ txId: nulTx, baseDir: `${workspace}\0evil`, moved: [], createdDirs: [], undoneAt: null }),
  );
  const nulUndo = undoOrganize(nulTx, { historyDir });
  assert.equal(nulUndo.ok, false);
  assert.match(nulUndo.error, /根目录/);
});

test('Arc-12. Regression (Rev 3/4 F1 & Chal 2 R3-BUG-1): strictly O(N) quote-aware stripXmlTagsToText & getXmlAttr across 60k unclosed tags (< 1500ms)', async (t) => {
  const dir = makeArchiveTestDir(t, '.zhidian-test-archub-r3xml-');
  const archiveRoot = path.join(dir, 'Archive');
  const historyFile = path.join(dir, 'archive-history.json');

  const makeZipFile = async (fileName, partName, xml) => {
    const z = new JSZip();
    z.file(partName, xml);
    const out = path.join(dir, fileName);
    fs.writeFileSync(out, await z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
    return out;
  };

  // 1. 60,000 unclosed tags (both WITHOUT trailing '>' and WITH trailing '>') across .docx, .pptx, .xlsx
  const redosFiles = [
    [await makeZipFile('unclosed_wbr.docx', 'word/document.xml', `<w:document>${'<w:br '.repeat(60_000)}`), '文档资料'],
    [await makeZipFile('unclosed_wbr_gt.docx', 'word/document.xml', `<w:document>${'<w:br '.repeat(60_000)}>`), '文档资料'],
    [await makeZipFile('unclosed_wcr.docx', 'word/document.xml', `<w:document>${'<w:cr '.repeat(60_000)}`), '文档资料'],
    [await makeZipFile('unclosed_wtab.docx', 'word/document.xml', `<w:document>${'<w:tab '.repeat(60_000)}`), '文档资料'],
    [await makeZipFile('unclosed_closep.docx', 'word/document.xml', `<w:document>${'</w:p '.repeat(60_000)}`), '文档资料'],
    [await makeZipFile('unclosed_abr.pptx', 'ppt/slides/slide1.xml', `<p:sld>${'<a:br '.repeat(60_000)}`), '汇报演示'],
    [await makeZipFile('unclosed_abr_gt.pptx', 'ppt/slides/slide1.xml', `<p:sld>${'<a:br '.repeat(60_000)}>`), '汇报演示'],
    [await makeZipFile('unclosed_si.xlsx', 'xl/sharedStrings.xml', `<sst><si>${'<a '.repeat(60_000)}</si></sst>`), '财务表格'],
    [await makeZipFile('unclosed_is.xlsx', 'xl/worksheets/sheet1.xml', `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is>${'<a '.repeat(60_000)}</is></c></row></sheetData></worksheet>`), '财务表格'],
  ];

  // 2. Quoted '>' inside XML attribute (<w:t x="a>b">HELLO</w:t>) and quoted attr t='e' inside another attr
  const fQuotedGt = await makeZipFile(
    'quoted_gt.docx',
    'word/document.xml',
    '<w:document><w:body><w:p><w:r><w:t x="a>b">HELLO</w:t></w:r></w:p></w:body></w:document>',
  );
  const attrQuoteZip = new JSZip();
  attrQuoteZip.file('xl/sharedStrings.xml', '<sst><si><t>FIRST_CELL</t></si></sst>');
  attrQuoteZip.file(
    'xl/worksheets/sheet1.xml',
    '<worksheet><sheetData><row r="1"><c r="A1" custom="x t=\'e\'" t="s"><v>0</v></c><c r="B1"><v>42</v></c></row></sheetData></worksheet>',
  );
  const fQuotedAttr = path.join(dir, 'quoted_attr.xlsx');
  fs.writeFileSync(fQuotedAttr, await attrQuoteZip.generateAsync({ type: 'nodebuffer' }));

  let ts = Date.UTC(2026, 10, 25, 10, 0, 0);
  const archiver = new AutoArchiver({
    getConfig: () => ({ enabled: true, rootDir: archiveRoot, countdownSec: 0 }),
    defaultRootDir: archiveRoot,
    historyFile,
    lockCheck: () => true,
    now: () => (ts += 1000),
  });

  const redosEntries = redosFiles.map(([p, cat]) => archiver.scheduleFromClosed({ path: p, app: 'Office', category: cat }).entry);
  const eQuotedGt = archiver.scheduleFromClosed({ path: fQuotedGt, app: 'WINWORD', category: '文档资料' }).entry;
  const eQuotedAttr = archiver.scheduleFromClosed({ path: fQuotedAttr, app: 'EXCEL', category: '财务表格' }).entry;

  const t0 = performance.now();
  for (const e of redosEntries) {
    await archiver.enrichEntryExcerpt(e.id);
  }
  const elapsedMs = performance.now() - t0;
  assert.ok(elapsedMs < 1500, `expected all 9 x 60,000 unclosed tag OOXML parts < 1500ms total, took ${elapsedMs.toFixed(1)}ms`);

  await archiver.enrichEntryExcerpt(eQuotedGt.id);
  await archiver.enrichEntryExcerpt(eQuotedAttr.id);
  assert.equal(eQuotedGt.excerpt, 'HELLO', 'quoted > in XML attribute must not leak');
  assert.equal(eQuotedAttr.excerpt, 'FIRST_CELL 42', 'quoted t=\'e\' inside another attribute must not drop cell A1');

  archiver.dispose();
});

test('Arc-13. Regression (Chal 2 R3-BUG-2 & R3-BUG-3): non-symlink regular file enforcement, sync try/catch on ENOTDIR, write-dest & undoArchive containment + dangling symlink preservation', (t) => {
  const dir = makeArchiveTestDir(t, '.zhidian-test-archub-r3sec-');
  const archiveRoot = path.join(dir, 'Archive');
  const outsideDir = path.join(dir, 'outside');
  const historyFile = path.join(dir, 'archive-history.json');
  fs.mkdirSync(outsideDir, { recursive: true });

  // 1. Default isFileUnlocked & scheduleFromClosed refuse symlinks and directories
  const realTarget = path.join(dir, 'real_target.txt');
  fs.writeFileSync(realTarget, 'REAL_TARGET');
  const symSrc = path.join(dir, 'sym_src.txt');
  const hasSymSrc = tryFileSymlink(realTarget, symSrc);
  const subFolder = path.join(dir, 'user_folder');
  fs.mkdirSync(subFolder, { recursive: true });
  fs.writeFileSync(path.join(subFolder, 'inside.txt'), 'INSIDE');

  if (hasSymSrc) {
    assert.equal(isFileUnlocked(symSrc), false, 'default isFileUnlocked must reject symlinks');
  }
  assert.equal(isFileUnlocked(subFolder), false, 'default isFileUnlocked must reject directories');
  assert.equal(isFileUnlocked(realTarget), true);

  let ts = Date.UTC(2026, 10, 25, 11, 0, 0);
  const archiver = new AutoArchiver({
    getConfig: () => ({ enabled: true, rootDir: archiveRoot, countdownSec: 0 }),
    defaultRootDir: archiveRoot,
    historyFile,
    lockCheck: () => true,
    now: () => (ts += 1000),
  });

  if (hasSymSrc) {
    const symSkip = archiver.scheduleFromClosed({ path: symSrc, app: 'Code', category: '文档资料' });
    assert.equal(symSkip.ok, false);
    assert.equal(symSkip.skipped, true);
    assert.equal(fs.lstatSync(symSrc).isSymbolicLink(), true, 'symlink source must remain untouched');
  }

  const dirSkip = archiver.scheduleFromClosed({ path: subFolder, app: 'Explorer', category: '文档资料' });
  assert.equal(dirSkip.ok, false);
  assert.equal(dirSkip.skipped, true);
  assert.equal(fs.existsSync(path.join(subFolder, 'inside.txt')), true, 'directory source must remain untouched');

  // Post-schedule swap to symlink before archiveNow() is also refused synchronously
  const archiverDelayed = new AutoArchiver({
    getConfig: () => ({ enabled: true, rootDir: archiveRoot, countdownSec: 8 }),
    defaultRootDir: archiveRoot,
    historyFile,
    lockCheck: () => true,
    now: () => (ts += 1000),
  });
  const swapFile = path.join(dir, 'swap_src.txt');
  fs.writeFileSync(swapFile, 'BEFORE_SWAP');
  const swapSched = archiverDelayed.scheduleFromClosed({ path: swapFile, app: 'Code', category: '文档资料' });
  assert.equal(swapSched.ok, true);
  fs.unlinkSync(swapFile);
  if (tryFileSymlink(realTarget, swapFile)) {
    const swapRes = archiverDelayed.archiveNow(swapSched.job.jobId);
    assert.equal(swapRes instanceof Promise, false, 'Trap T6: archiveNow must stay strictly synchronous');
    assert.equal(swapRes.ok, false);
    assert.equal(fs.lstatSync(swapFile).isSymbolicLink(), true);
  } else {
    archiverDelayed.cancelPending(swapSched.job.jobId);
  }

  // 2. destDir file collision (ENOTDIR): archiveNow returns { ok: false } synchronously without uncaught throw
  fs.mkdirSync(archiveRoot, { recursive: true });
  const fileBlocker = path.join(archiveRoot, '合同协议');
  fs.writeFileSync(fileBlocker, 'BLOCKING_FILE');
  const fCollision = path.join(dir, 'contract_blocked.txt');
  fs.writeFileSync(fCollision, 'CONTRACT_DATA');
  const collRes = archiver.scheduleFromClosed({ path: fCollision, app: 'WINWORD', category: '合同协议' });
  assert.equal(collRes instanceof Promise, false, 'Trap T6: archiveNow error path must stay synchronous');
  assert.equal(collRes.ok, false);
  assert.equal(fs.existsSync(fCollision), true, 'source file must remain intact on destDir collision');
  fs.unlinkSync(fileBlocker);

  // 3. Symlinked destDir write exfiltration blocked cleanly (Archive/文档资料/2026-11 -> outsideDir)
  const docCatDir = path.join(archiveRoot, '文档资料');
  fs.mkdirSync(docCatDir, { recursive: true });
  const symYm = path.join(docCatDir, '2026-11');
  fs.symlinkSync(outsideDir, symYm, DIR_SYMLINK_TYPE);
  const fSecret = path.join(dir, 'secret_doc.txt');
  fs.writeFileSync(fSecret, 'SECRET_EXFIL_TEST');
  const exfilRes = archiver.scheduleFromClosed({ path: fSecret, app: 'Code', category: '文档资料' });
  assert.equal(exfilRes.ok, false, 'symlinked destDir must block archiving');
  assert.equal(fs.existsSync(fSecret), true, 'source file untouched when destDir is a symlink');
  assert.equal(fs.existsSync(path.join(outsideDir, 'secret_doc.txt')), false, 'zero exfiltration outside archiveRoot');
  removeDirLink(symYm);

  // 4. Dangling symlink at archive destination is preserved (picks 'report (2).txt')
  fs.mkdirSync(symYm, { recursive: true });
  const danglingAtDest = path.join(symYm, 'report.txt');
  const hasDanglingAtDest = tryFileSymlink(path.join(outsideDir, 'nonexistent-target.txt'), danglingAtDest);
  const fReport = path.join(dir, 'report.txt');
  fs.writeFileSync(fReport, 'REAL_REPORT');
  const repRes = archiver.scheduleFromClosed({ path: fReport, app: 'Code', category: '文档资料' });
  assert.equal(repRes.ok, true);
  if (hasDanglingAtDest) {
    assert.equal(path.basename(repRes.entry.to), 'report (2).txt');
    assert.equal(fs.lstatSync(danglingAtDest).isSymbolicLink(), true, 'dangling symlink at archive destination must be preserved');
  }

  // 5. undoArchive containment on tampered entry.to & relative entry.from/to + in-archive symlink entry.from
  const outsideVictim = path.join(outsideDir, 'outside_victim.txt');
  fs.writeFileSync(outsideVictim, 'DO_NOT_STEAL');
  const symEscape = path.join(archiveRoot, 'sym_escape');
  fs.symlinkSync(outsideDir, symEscape, DIR_SYMLINK_TYPE);

  const tamperedHistoryFile = path.join(dir, 'tampered-archive-history.json');
  fs.writeFileSync(tamperedHistoryFile, JSON.stringify([
    { id: 'steal-outside', fileName: 'outside_victim.txt', to: outsideVictim, from: path.join(dir, 'stolen1.txt'), undoneAt: null },
    { id: 'steal-via-sym', fileName: 'outside_victim.txt', to: path.join(symEscape, 'outside_victim.txt'), from: path.join(dir, 'stolen2.txt'), undoneAt: null },
    { id: 'rel-from', fileName: 'report (2).txt', to: repRes.entry.to, from: './relative_drop.txt', undoneAt: null },
    { id: 'rel-to', fileName: 'report (2).txt', to: './relative_to.txt', from: path.join(dir, 'drop3.txt'), undoneAt: null },
    { id: 'exfil-from-sym', fileName: 'report (2).txt', to: repRes.entry.to, from: path.join(symEscape, 'exfil_out.txt'), undoneAt: null },
  ]));

  const tamperedArchiver = new AutoArchiver({
    getConfig: () => ({ enabled: true, rootDir: archiveRoot, countdownSec: 8 }),
    defaultRootDir: archiveRoot,
    historyFile: tamperedHistoryFile,
  });
  for (const id of ['steal-outside', 'steal-via-sym', 'rel-from', 'rel-to', 'exfil-from-sym']) {
    const r = tamperedArchiver.undoArchive(id);
    assert.equal(r.ok, false, `tampered ledger entry ${id} must be rejected`);
  }
  assert.equal(fs.readFileSync(outsideVictim, 'utf8'), 'DO_NOT_STEAL');
  assert.equal(fs.existsSync(path.join(dir, 'stolen1.txt')), false);
  assert.equal(fs.existsSync(path.join(dir, 'stolen2.txt')), false);
  assert.equal(fs.existsSync(path.join(outsideDir, 'exfil_out.txt')), false);
  assert.equal(fs.existsSync(repRes.entry.to), true, 'legitimate archived file remains intact');

  // Legitimate undo still succeeds cleanly
  const legitUndo = archiver.undoArchive(repRes.entry.id);
  assert.equal(legitUndo.ok, true);
  assert.equal(fs.readFileSync(fReport, 'utf8'), 'REAL_REPORT');

  archiver.dispose();
  archiverDelayed.dispose();
  tamperedArchiver.dispose();
});



