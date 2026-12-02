import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isIgnoredSystemOrTempPath } from '../src/core/file-classifier.js';
import { ActiveFileMonitor } from '../src/main/context/active-files.js';
import { AutoArchiver } from '../src/main/archive/auto-archiver.js';

test('isIgnoredSystemOrTempPath filters lock/temp/system/archive paths while keeping real user documents', () => {
  const archiveRoot = '/home/user/Documents/ZhidianArchive';
  assert.equal(isIgnoredSystemOrTempPath('/home/user/Desktop/~$年度合同.docx', { archiveRoot }), true);
  assert.equal(isIgnoredSystemOrTempPath('/home/user/Desktop/report.tmp', { archiveRoot }), true);
  assert.equal(isIgnoredSystemOrTempPath('/home/user/Downloads/file.crdownload', { archiveRoot }), true);
  assert.equal(isIgnoredSystemOrTempPath('C:\\Users\\demo\\AppData\\Local\\Temp\\doc.docx', { archiveRoot }), true);
  assert.equal(isIgnoredSystemOrTempPath('C:\\Windows\\System32\\note.txt', { archiveRoot }), true);
  assert.equal(isIgnoredSystemOrTempPath('/var/folders/ab/cdefgh12345/T/zhidian-tmp-skip-xyz/temp_note.txt', { archiveRoot }), true);
  assert.equal(isIgnoredSystemOrTempPath('/private/var/folders/ab/cdefgh12345/T/draft.docx', { archiveRoot }), true);
  assert.equal(isIgnoredSystemOrTempPath('/Users/demo/Library/Caches/com.example/tmp.txt', { archiveRoot }), true);
  assert.equal(isIgnoredSystemOrTempPath(`${archiveRoot}/合同协议/2026-11/已归档.docx`, { archiveRoot }), true);
  assert.equal(isIgnoredSystemOrTempPath('/home/user/Desktop/星辰季度汇报.pptx', { archiveRoot }), false);
  assert.equal(isIgnoredSystemOrTempPath('/Users/demo/Desktop/星辰季度汇报.pptx', { archiveRoot }), false);
});

test('ActiveFileMonitor classifies running documents live, ignores temp/ignored apps, and debounces close via missThreshold', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.homedir(), '.zhidian-test-active-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const docFile = path.join(dir, '青禾合作协议.docx');
  const lockFile = path.join(dir, '~$青禾合作协议.docx');
  const ignoredAppFile = path.join(dir, '临时草稿.txt');
  fs.writeFileSync(docFile, 'PK_FAKE_DOCX');
  fs.writeFileSync(lockFile, 'LOCK');
  fs.writeFileSync(ignoredAppFile, 'hello');

  let probeRows = [
    { app: 'WINWORD', pid: 1001, title: '青禾合作协议.docx', path: docFile },
    { app: 'WINWORD', pid: 1001, title: '~$青禾合作协议.docx', path: lockFile },
    { app: 'Notepad', pid: 1002, title: '临时草稿.txt', path: ignoredAppFile },
  ];

  const opened = [];
  const closed = [];
  const monitor = new ActiveFileMonitor({
    probeImpl: async () => probeRows,
    getConfig: () => ({ enabled: true, rootDir: path.join(dir, 'Archive'), ignoredApps: 'Notepad' }),
    missThreshold: 2,
  });
  monitor.on('file-opened', (e) => opened.push(e));
  monitor.on('file-closed', (e) => closed.push(e));

  // Poll 1: real doc detected & classified as 合同协议; lock file & Notepad ignored
  const list1 = await monitor.pollOnce();
  assert.equal(list1.length, 1);
  assert.equal(list1[0].name, '青禾合作协议.docx');
  assert.equal(list1[0].category, '合同协议');
  assert.equal(opened.length, 1);

  // Poll 2: transient single miss must NOT trigger file-closed yet
  probeRows = [];
  await monitor.pollOnce();
  assert.equal(closed.length, 0);
  assert.equal(monitor.list().length, 1);

  // Poll 3: second consecutive miss reliably triggers file-closed
  await monitor.pollOnce();
  assert.equal(closed.length, 1);
  assert.equal(closed[0].path, docFile);
  assert.equal(closed[0].category, '合同协议');
  assert.equal(monitor.list().length, 0);
});

test('AutoArchiver enforces lock check, supports countdown override/cancel, archives to <root>/<category>/<YYYY-MM>/ and 1-click Undo', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.homedir(), '.zhidian-test-archive-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const archiveRoot = path.join(dir, 'Archive');
  const historyFile = path.join(dir, 'archive-history.json');
  const f1 = path.join(dir, '星辰财务报表.xlsx');
  const f2 = path.join(dir, '不归档备忘.txt');
  fs.writeFileSync(f1, 'SHEET_DATA');
  fs.writeFileSync(f2, 'KEEP_ME');

  let unlocked = false;
  const fixedTs = Date.UTC(2026, 10, 22, 12, 0, 0); // 2026-11
  const archiver = new AutoArchiver({
    getConfig: () => ({ enabled: true, rootDir: archiveRoot, countdownSec: 8 }),
    defaultRootDir: archiveRoot,
    historyFile,
    lockCheck: () => unlocked,
    now: () => fixedTs,
  });

  // 1. Locked file must be skipped safely
  const lockedRes = archiver.scheduleFromClosed({ path: f1, app: 'EXCEL', category: '财务表格' });
  assert.equal(lockedRes.ok, false);
  assert.equal(lockedRes.skipped, true);
  assert.equal(fs.existsSync(f1), true);

  // 2. Unlocked file schedules countdown; user overrides category before archiving immediately
  unlocked = true;
  const sched1 = archiver.scheduleFromClosed({ path: f1, app: 'EXCEL', category: '文档资料' });
  assert.equal(sched1.ok, true);
  assert.equal(archiver.listPending().length, 1);

  const changed = archiver.changeCategory(sched1.job.jobId, '财务表格');
  assert.equal(changed.ok, true);
  assert.equal(changed.job.category, '财务表格');

  const done = archiver.archiveNow(sched1.job.jobId);
  assert.equal(done.ok, true);
  assert.equal(fs.existsSync(f1), false);
  const expectedDest = path.join(archiveRoot, '财务表格', '2026-11', '星辰财务报表.xlsx');
  assert.equal(done.entry.to, expectedDest);
  assert.equal(fs.existsSync(expectedDest), true);

  // 3. Cancel pending job leaves file untouched
  const sched2 = archiver.scheduleFromClosed({ path: f2, app: 'Code', category: '文档资料' });
  assert.equal(sched2.ok, true);
  const cancelled = archiver.cancelPending(sched2.job.jobId);
  assert.equal(cancelled.ok, true);
  assert.equal(archiver.listPending().length, 0);
  assert.equal(fs.existsSync(f2), true);

  // 4. Ledger reloads cleanly across instances and 1-click Undo restores exact file
  const reloaded = new AutoArchiver({
    getConfig: () => ({ enabled: true, rootDir: archiveRoot, countdownSec: 8 }),
    defaultRootDir: archiveRoot,
    historyFile,
    now: () => fixedTs + 5000,
  });
  assert.equal(reloaded.listHistory().length, 1);
  const undone = reloaded.undoArchive(done.entry.id);
  assert.equal(undone.ok, true);
  assert.equal(fs.existsSync(f1), true);
  assert.equal(fs.existsSync(expectedDest), false);
});
