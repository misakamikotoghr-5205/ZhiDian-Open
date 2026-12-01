import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { PDFDocument, StandardFonts } from 'pdf-lib';

import {
  buildRiskTriagePrompt,
  classifyHunkRisk,
  detectSemanticShifts,
  DIFF_REPORT_CSP,
  diffDocuments,
  diffSequence,
  diffTokens,
  escapeHtml,
  MAX_LCS_PARAGRAPHS,
  MAX_LCS_TOKENS,
  mergeModelRiskTriage,
  renderRedlineHtml,
  renderRedlineMarkdown,
  splitClauses,
  tokenizeClause,
} from '../src/core/doc-diff.js';
import { DocDiffService, extractDocumentText } from '../src/main/office/diff-service.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP_DIRS = [];

function makeTmpDir(prefix = 'zhidian-diff-test-') {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  TMP_DIRS.push(d);
  return d;
}

after(() => {
  for (const d of TMP_DIRS) {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function xmlEscape(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

async function makeRealDocx(filePath, paragraphs, tableRows = null) {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '</Types>',
  );
  zip.file(
    '_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
      '</Relationships>',
  );
  const pXml = paragraphs
    .map((p) => `<w:p><w:r><w:t>${xmlEscape(p)}</w:t></w:r></w:p>`)
    .join('');
  let tblXml = '';
  if (Array.isArray(tableRows) && tableRows.length) {
    tblXml = '<w:tbl>' + tableRows.map((row) =>
      '<w:tr>' + row.map((cell) => `<w:tc><w:p><w:r><w:t>${xmlEscape(cell)}</w:t></w:r></w:p></w:tc>`).join('') + '</w:tr>',
    ).join('') + '</w:tbl>';
  }
  zip.file(
    'word/document.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      `<w:body>${pXml}${tblXml}</w:body></w:document>`,
  );
  const buf = await zip.generateAsync({ type: 'nodebuffer' });
  fs.writeFileSync(filePath, buf);
  return buf;
}

async function makeRealPdf(filePath, lines) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage([595, 842]);
  let y = 780;
  for (const line of lines) {
    page.drawText(line, { x: 48, y, size: 12, font });
    y -= 24;
  }
  const bytes = Buffer.from(await pdf.save());
  fs.writeFileSync(filePath, bytes);
  return bytes;
}

describe('Track 3: Browser-Safety & Electron-Free Static Guards', () => {
  it('src/core/doc-diff.js has zero Node/Electron/Buffer/process/DOM-sink references', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/core/doc-diff.js'), 'utf8');
    assert.equal(
      /from ['"](node:|electron)|\b(Buffer|process)\b|innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/.test(src),
      false,
      'doc-diff.js must remain 100% browser-safe',
    );
  });

  it('src/main/office/diff-service.js has zero electron imports', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/main/office/diff-service.js'), 'utf8');
    assert.equal(/from ['"]electron|import\(['"]electron/.test(src), false, 'diff-service.js must be Electron-free');
  });
});

describe('Track 3: Core Bounded-LCS Redline Diff, Tokenizer & Risk Triage', () => {
  it('tokenizeClause preserves exact round-trip join invariant across Chinese, English, dates, currency & emoji', () => {
    const samples = [
      '2026年1月1日签署，合同总价款为人民币 120 万元，违约金为 5%，由乙方承担。',
      'Party A shall pay USD 1,250.50 within 15 business days after 2026-06-30.',
      '合同编号🚀 #A-100（含税价 ¥99,800.00元）',
    ];
    for (const s of samples) {
      const toks = tokenizeClause(s);
      assert.equal(toks.join(''), s);
    }
    assert.ok(tokenizeClause('违约金 5% 提高至 15%').includes('5%'));
    assert.ok(tokenizeClause('交付周期为 30日').includes('30日'));
  });

  it('detects percentage, currency, party-flip, deadline, wording, insert & delete shifts with high-risk-first sorting', () => {
    const contractA = [
      '第一条 总则：本协议自双方盖章之日起生效。',
      '第二条 价格条款：合同总价款为人民币 120 万元，按季度结算。',
      '第三条 违约责任：2026年1月1日签署生效，任意一方违约需支付合同总额 5% 的违约金。',
      '第四条 税费承担：因履行本合同产生的全部税费与违约责任由乙方承担。',
      '第五条 交付周期：系统验收交付周期为 30日。',
      '第六条 保密义务：双方应对合作期间获知的商业秘密承担严格保密责任。',
      '第七条 争议解决：因本合同产生的争议提交北京仲裁委员会仲裁。',
    ].join('\n');

    const contractB = [
      '第一条 总则：本合同自双方盖章签字之日起生效。',
      '第二条 价格条款：合同总价款为人民币 180 万元，按季度结算。',
      '第三条 违约责任：2026年1月1日签署生效，任意一方违约需支付合同总额 15% 的违约金。',
      '第四条 税费承担：因履行本合同产生的全部税费与违约责任由甲方承担。',
      '第五条 交付周期：系统验收交付周期为 15日。',
      '第七条 争议解决：因本合同产生的争议提交北京仲裁委员会仲裁。',
      '第八条 知识产权：项目交付成果的全部知识产权归甲方独占所有。',
    ].join('\n');

    const res = diffDocuments(contractA, contractB);
    assert.equal(res.stats.unchanged, 1); // 第七条 unchanged
    assert.equal(res.stats.total, 7);
    assert.equal(res.stats.usedFallback, false);
    assert.equal(res.stats.paragraphAlgorithm, 'lcs');

    // Strictly monotonic high -> medium -> low sorting
    const rank = { high: 0, medium: 1, low: 2 };
    for (let i = 1; i < res.hunks.length; i++) {
      assert.ok(rank[res.hunks[i - 1].risk] <= rank[res.hunks[i].risk], 'hunks must be sorted high-risk first');
    }

    // Verify each key hunk
    const hParty = res.hunks.find((h) => h.before.includes('第四条'));
    assert.equal(hParty.risk, 'high');
    assert.ok(hParty.tags.includes('责任主体翻转'));

    const hCurrency = res.hunks.find((h) => h.before.includes('第二条'));
    assert.equal(hCurrency.risk, 'high');
    assert.ok(hCurrency.tags.includes('金额变动'));

    const hPct = res.hunks.find((h) => h.before.includes('第三条'));
    assert.equal(hPct.risk, 'high');
    assert.ok(hPct.tags.includes('百分比变化'));
    // Multiset precision check: unchanged '2026年1月1日' MUST NOT trigger false date shift!
    assert.equal(hPct.shifts.dates.changed, false);
    assert.ok(!hPct.categories.includes('date'));

    const hDeadline = res.hunks.find((h) => h.before.includes('第五条'));
    assert.equal(hDeadline.risk, 'medium');
    assert.ok(hDeadline.tags.includes('周期压缩'));

    const hWording = res.hunks.find((h) => h.before.includes('第一条'));
    assert.equal(hWording.risk, 'low');

    const hDeletedLegal = res.hunks.find((h) => h.kind === 'delete' && h.before.includes('保密'));
    assert.equal(hDeletedLegal.risk, 'high');
    assert.ok(hDeletedLegal.tags.includes('关键条款删除'));

    const hInsertedLegal = res.hunks.find((h) => h.kind === 'insert' && h.after.includes('知识产权'));
    assert.equal(hInsertedLegal.risk, 'high');
    assert.ok(hInsertedLegal.tags.includes('关键条款新增'));
  });

  it('enforces 400-paragraph and 200-token complexity caps with fast deterministic sliding-window fallback', () => {
    // Paragraph cap > 400
    const parasA = [];
    const parasB = [];
    for (let i = 0; i < 500; i++) {
      parasA.push(`第 ${i + 1} 条标准条款内容保持稳定。`);
      parasB.push(`第 ${i + 1} 条标准条款内容保持稳定。`);
    }
    parasB[3] = '第 4 条标准条款金额调整为 500 万元。';
    parasB[250] = '第 251 条标准条款违约金改为 12%。';
    parasB[496] = '第 497 条标准条款交付期限压缩至 7日。';

    const t0 = Date.now();
    const res = diffDocuments(parasA.join('\n'), parasB.join('\n'));
    const elapsed = Date.now() - t0;

    assert.equal(res.stats.usedFallback, true);
    assert.equal(res.stats.paragraphAlgorithm, 'sliding-window');
    assert.equal(res.stats.total, 3);
    assert.ok(elapsed < 500, `sliding-window diff took ${elapsed}ms (expected < 500ms)`);

    // Token cap > 200 in a single clause
    const words = Array.from({ length: 260 }, (_, i) => `clause${i}`);
    const longA = words.join(' ');
    const wordsB = [...words];
    wordsB[250] = 'REVISED_TOKEN';
    const longB = wordsB.join(' ');

    const tokRes = diffDocuments(longA, longB);
    assert.equal(tokRes.stats.usedFallback, true);
    assert.ok(tokRes.stats.tokenFallbackCount >= 1);
    const delTok = tokRes.hunks[0].tokens.find((t) => t.op === 'delete');
    const insTok = tokRes.hunks[0].tokens.find((t) => t.op === 'insert');
    assert.ok(delTok && delTok.text.includes('clause250'));
    assert.ok(insTok && insTok.text.includes('REVISED_TOKEN'));
  });

  it('mergeModelRiskTriage strips <think>/fences, escalates subtle risk, and enforces monotone safety floor', () => {
    const diff = diffDocuments(
      '第一条 违约金为 5%。\n第二条 本协议项下所有正式通知均应当以书面形式有效送达。',
      '第一条 违约金为 15%。\n第二条 本协议项下所有正式通知均应当以口头形式有效送达。',
    );
    const highHunk = diff.hunks.find((h) => h.before.includes('5%'));
    const lowHunk = diff.hunks.find((h) => h.before.includes('书面'));
    assert.equal(highHunk.risk, 'high');
    assert.equal(lowHunk.risk, 'low');

    const rawModel = `<think>分析中...</think>\n\`\`\`json\n[
      {"id": "${highHunk.id}", "risk": "low", "reason": "尝试错误降级高危违约金", "tags": ["误判"]},
      {"id": "${lowHunk.id}", "risk": "high", "reason": "取消书面通知改为口头送达存在重大举证风险", "tags": ["举证风险"]}
    ]\n\`\`\``;

    const merged = mergeModelRiskTriage(diff.hunks, rawModel);
    assert.equal(merged.applied, 2);
    // Safety floor: hard percentage shift CANNOT be downgraded below high!
    const afterHigh = merged.hunks.find((h) => h.id === highHunk.id);
    assert.equal(afterHigh.risk, 'high');
    // Subtle wording risk CAN be escalated by 9B model
    const afterLow = merged.hunks.find((h) => h.id === lowHunk.id);
    assert.equal(afterLow.risk, 'high');
    assert.equal(afterLow.source, 'model');
    assert.ok(afterLow.tags.includes('举证风险'));

    // Malformed JSON degrades softly
    const bad = mergeModelRiskTriage(diff.hunks, 'not valid json at all');
    assert.equal(bad.applied, 0);
  });

  it('escapes all 5 HTML metacharacters & embeds strict CSP with zero <script> tags in HTML/MD reports', () => {
    const xssPayload = '<script>alert(1)</script><img src=x onerror=alert(1)>"><svg onload=evil()></svg>';
    const diff = diffDocuments(
      `条款一：价格为 100 万元 ${xssPayload}`,
      `条款一：价格为 200 万元 ${xssPayload} 'quoted' & "double"`,
    );
    const reportObj = {
      ...diff,
      fileA: { name: '合同<img src=x onerror=alert(1)>.docx' },
      fileB: { name: '修订"><script>evil()</script>.docx' },
    };

    const html = renderRedlineHtml(reportObj);
    assert.ok(html.includes(`<meta http-equiv="Content-Security-Policy" content="${DIFF_REPORT_CSP}">`));
    assert.ok(!/<script\b/i.test(html), 'HTML report must contain ZERO <script> tags');
    assert.ok(!/<img\b/i.test(html), 'HTML report must contain ZERO raw <img> tags');
    assert.ok(!/<svg\b/i.test(html), 'HTML report must contain ZERO raw <svg> tags');
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(html.includes('&quot;') && html.includes('&#39;') && html.includes('&amp;'));
    assert.ok(html.includes('<del>') && html.includes('<ins>'));

    const md = renderRedlineMarkdown(reportObj);
    assert.ok(!/<script\b/i.test(md));
    assert.ok(md.includes('<del>') && md.includes('<ins>'));
    assert.ok(md.includes('&lt;script&gt;'));
  });
});

describe('Track 3: DocDiffService Multi-Format Compare, 3-Tier Export & Contract B PPT Slides', () => {
  it('compares real OOXML .docx vs .docx (paragraphs + tables), exports HTML/MD/CJK-PDF & builds Contract B PPT slides', async () => {
    const dir = makeTmpDir('zhidian-diff-docx-');
    const docA = path.join(dir, '合作协议_v1.docx');
    const docB = path.join(dir, '合作协议_v2.docx');

    const bufA = await makeRealDocx(
      docA,
      [
        '第一条 合同总价款为人民币 120 万元。',
        '第二条 任意一方违约需支付 5% 违约金。',
        '第三条 验收周期为 30日。',
        '第四条 全部税费由乙方承担。',
      ],
      [['阶段', '金额'], ['首付款', '60万元']],
    );
    const bufB = await makeRealDocx(
      docB,
      [
        '第一条 合同总价款为人民币 160 万元。',
        '第二条 任意一方违约需支付 15% 违约金。',
        '第三条 验收周期为 15日。',
        '第四条 全部税费由甲方承担。',
      ],
      [['阶段', '金额'], ['首付款', '80万元']],
    );

    const svc = new DocDiffService({ outputDir: dir });
    const cmp = await svc.compare({ fileA: docA, fileB: docB });
    assert.equal(cmp.ok, true);
    assert.ok(cmp.diffId);
    assert.equal(cmp.fileA.kind, 'word');
    assert.equal(cmp.fileB.kind, 'word');
    assert.ok(cmp.stats.total >= 5); // 4 paragraphs + table row change
    assert.ok(cmp.stats.high >= 4);

    // Original files untouched
    assert.equal(sha256(fs.readFileSync(docA)), sha256(bufA));
    assert.equal(sha256(fs.readFileSync(docB)), sha256(bufB));

    // Export HTML with selectedIds + collision-safe repeat export
    const top2Ids = cmp.hunks.slice(0, 2).map((h) => h.id);
    const html1 = await svc.exportReport({ diffId: cmp.diffId, format: 'html', selectedIds: top2Ids });
    const html2 = await svc.exportReport({ diffId: cmp.diffId, format: 'html', selectedIds: top2Ids });
    assert.equal(html1.ok, true);
    assert.equal(html1.hunkCount, 2);
    assert.ok(fs.existsSync(html1.path));
    assert.notEqual(html1.path, html2.path);
    const htmlContent = fs.readFileSync(html1.path, 'utf8');
    assert.ok(htmlContent.includes(DIFF_REPORT_CSP));
    assert.ok(htmlContent.includes('<del>') && htmlContent.includes('<ins>'));

    // Export Markdown
    const mdRes = await svc.exportReport({ diffId: cmp.diffId, format: 'md' });
    assert.equal(mdRes.ok, true);
    assert.ok(fs.existsSync(mdRes.path));
    assert.ok(fs.readFileSync(mdRes.path, 'utf8').includes('高风险条款'));

    // Export PDF (pure-Node offline fallback with CJK hunks — zero WinAnsi crash!)
    const pdfRes = await svc.exportReport({ diffId: cmp.diffId, format: 'pdf' });
    assert.equal(pdfRes.ok, true);
    assert.ok(fs.existsSync(pdfRes.path));
    const pdfBytes = fs.readFileSync(pdfRes.path);
    assert.equal(pdfBytes.subarray(0, 5).toString('ascii'), '%PDF-');
    const loadedPdf = await PDFDocument.load(pdfBytes);
    assert.ok(loadedPdf.getPageCount() >= 1);

    // Export PDF with injected htmlToPdf callback (Tier 1)
    let receivedHtml = '';
    const stubPdf = Buffer.from(await (await PDFDocument.create()).save());
    const pdfInjected = await svc.exportReport({
      diffId: cmp.diffId,
      format: 'pdf',
      htmlToPdf: async (html) => {
        receivedHtml = html;
        return stubPdf;
      },
    });
    assert.equal(pdfInjected.ok, true);
    assert.ok(receivedHtml.includes(DIFF_REPORT_CSP));
    assert.equal(sha256(fs.readFileSync(pdfInjected.path)), sha256(stubPdf));

    // Contract B PPT Slides
    const ppt = svc.toPptSlides({ diffId: cmp.diffId });
    assert.equal(ppt.ok, true);
    assert.equal(ppt.sourceFiles.length, 2);
    assert.deepEqual(ppt.slides.map((s) => s.layout).slice(0, 2), ['kpi-wall', 'compare']);
    assert.equal(ppt.slides[ppt.slides.length - 1].layout, 'table');
    for (const sl of ppt.slides) {
      assert.ok(sl.id && sl.enabled === true && sl.title && Array.isArray(sl.sourceRefs));
    }
    // Filtered PPT slides
    const pptFiltered = svc.toPptSlides({ diffId: cmp.diffId, selectedIds: top2Ids });
    assert.equal(pptFiltered.ok, true);
    assert.equal(pptFiltered.slides[pptFiltered.slides.length - 1].table.rows.length, 2);
  });

  it('compares real .pdf vs .pdf via pure-Node pdfjs-dist AND supports injected openPdf with close()', async () => {
    const dir = makeTmpDir('zhidian-diff-pdf-');
    const pdfA = path.join(dir, 'contract_a.pdf');
    const pdfB = path.join(dir, 'contract_b.pdf');
    await makeRealPdf(pdfA, [
      'Service Agreement Version 1',
      'Penalty fee is 5% of total contract price USD 10000.',
      'Delivery deadline is 30 days.',
    ]);
    await makeRealPdf(pdfB, [
      'Service Agreement Version 2',
      'Penalty fee is 15% of total contract price USD 15000.',
      'Delivery deadline is 14 days.',
    ]);

    // Pure-Node pdfjs-dist (no openPdf injected)
    const svc = new DocDiffService({ outputDir: dir });
    const cmp = await svc.compare({ fileA: pdfA, fileB: pdfB });
    assert.equal(cmp.ok, true);
    assert.equal(cmp.fileA.kind, 'pdf');
    assert.equal(cmp.stats.total, 3);
    assert.ok(cmp.stats.high >= 1);

    // Injected openPdf verifies close() is always invoked
    let closeCalls = 0;
    const svcOpen = new DocDiffService({
      outputDir: dir,
      openPdf: async (fp) => ({
        pages: 1,
        async pageText() {
          return fp === pdfA ? 'Penalty is 5%.' : 'Penalty is 10%.';
        },
        async close() {
          closeCalls++;
        },
      }),
    });
    const cmp2 = await svcOpen.compare({ fileA: pdfA, fileB: pdfB });
    assert.equal(cmp2.ok, true);
    assert.equal(closeCalls, 2);
  });

  it('handles cross-format .md vs .txt, identical files, optional 9B complete + graceful fallback, abort, and errors', async () => {
    const dir = makeTmpDir('zhidian-diff-misc-');
    const mdFile = path.join(dir, 'policy.md');
    const txtFile = path.join(dir, 'policy.txt');
    const sameText = '本条款自发布之日起生效。\n违约金比例为 5%。';
    fs.writeFileSync(mdFile, sameText, 'utf8');
    fs.writeFileSync(txtFile, sameText, 'utf8');

    const svc = new DocDiffService({ outputDir: dir });

    // Identical files -> 0 hunks, clean HTML/MD/PDF export & 1-slide PPT overview
    const same = await svc.compare({ fileA: mdFile, fileB: txtFile });
    assert.equal(same.ok, true);
    assert.equal(same.stats.total, 0);
    assert.deepEqual(same.hunks, []);
    const samePpt = svc.toPptSlides({ diffId: same.diffId });
    assert.equal(samePpt.ok, true);
    assert.equal(samePpt.slides.length, 1);
    assert.equal((await svc.exportReport({ diffId: same.diffId, format: 'pdf' })).ok, true);

    // Optional complete callback + non-abort error graceful degradation
    const txt2 = path.join(dir, 'policy_v2.txt');
    fs.writeFileSync(txt2, '本条款自发布之日起生效。\n口头通知即可解除合同。', 'utf8');
    let calledWith = null;
    const withModel = await svc.compare({
      fileA: mdFile,
      fileB: txt2,
      complete: async (req) => {
        calledWith = req;
        return '[{"id":"hunk_1","risk":"high","reason":"口头解除风险极高","tags":["解约风险"]}]';
      },
    });
    assert.equal(withModel.ok, true);
    assert.ok(calledWith && calledWith.system && calledWith.prompt);
    assert.equal(withModel.hunks[0].source, 'model');

    const degraded = await svc.compare({
      fileA: mdFile,
      fileB: txt2,
      complete: async () => { throw new Error('temporary network error'); },
    });
    assert.equal(degraded.ok, true);
    assert.equal(degraded.hunks[0].source, 'rules');

    // AbortSignal cancellation
    const ac = new AbortController();
    ac.abort();
    await assert.rejects(
      () => svc.compare({ fileA: mdFile, fileB: txt2, signal: ac.signal }),
      /已取消/,
    );

    // Error handling: missing file, unsupported .png, OLE2 .doc magic bytes, invalid diffId/format
    assert.equal((await svc.compare({ fileA: path.join(dir, 'none.txt'), fileB: txtFile })).ok, false);

    const pngFile = path.join(dir, 'img.png');
    fs.writeFileSync(pngFile, Buffer.from([137, 80, 78, 71]));
    assert.equal((await svc.compare({ fileA: pngFile, fileB: txtFile })).ok, false);

    const oleDocx = path.join(dir, 'old.docx');
    fs.writeFileSync(oleDocx, Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0x00, 0x00]));
    const oleRes = await svc.compare({ fileA: oleDocx, fileB: txtFile });
    assert.equal(oleRes.ok, false);
    assert.match(oleRes.error, /加密|旧版/);

    assert.equal((await svc.exportReport({ diffId: 'nope', format: 'html' })).ok, false);
    assert.equal((await svc.exportReport({ diffId: same.diffId, format: 'exe' })).ok, false);
    assert.equal(svc.toPptSlides({ diffId: 'nope' }).ok, false);
  });
});

describe('Track 3: Iteration 2 Performance, Security & Semantic Regressions', () => {
  it('Item 3: bounds pairChangeBlock runtime (< 500ms) on 600 disjoint paragraphs & 1,000 shifted paragraphs, with strict > tie-breaking', () => {
    // 600 completely disjoint paragraphs
    const disA = Array.from({ length: 600 }, (_, i) => `旧合同条目ALPHA-${i + 1}：涵盖业务范围甲组说明${i * 19}。`);
    const disB = Array.from({ length: 600 }, (_, i) => `新协议段落OMEGA-${i + 1}：补充合规审查乙类要求${i * 23}。`);
    const t0 = performance.now();
    const resDis = diffDocuments(disA.join('\n'), disB.join('\n'));
    const msDis = performance.now() - t0;
    assert.equal(resDis.stats.usedFallback, true);
    assert.equal(resDis.stats.paragraphAlgorithm, 'sliding-window');
    assert.ok(msDis < 500, `600 disjoint paragraphs took ${msDis.toFixed(1)}ms (expected < 500ms)`);

    // 1,000 paragraphs shifted by 30 preface paragraphs
    const base1000 = Array.from({ length: 1000 }, (_, i) => `条款编号${i + 1}：固定模板协议内容，甲方与乙方共同确认执行标准${i * 13}。`);
    const shifted30 = [
      ...Array.from({ length: 30 }, (_, i) => `新增序言段落${i + 1}：补充背景说明与前置声明${i * 17}。`),
      ...base1000,
    ];
    const t1 = performance.now();
    const resShift = diffDocuments(base1000.join('\n'), shifted30.join('\n'));
    const msShift = performance.now() - t1;
    assert.equal(resShift.stats.usedFallback, true);
    assert.equal(resShift.stats.unchanged, 1000);
    assert.equal(resShift.stats.total, 30);
    assert.ok(msShift < 500, `1,000 paragraphs shifted by 30 took ${msShift.toFixed(1)}ms (expected < 500ms)`);

    // 500 paragraphs shifted by 200 preface paragraphs (beyond resyncSpan) still bounded < 500ms
    const base500 = base1000.slice(0, 500);
    const shifted200 = [
      ...Array.from({ length: 200 }, (_, i) => `超长序言条款${i + 1}：独立背景描述编号${i * 29}。`),
      ...base500,
    ];
    const t2 = performance.now();
    const resShift200 = diffDocuments(base500.join('\n'), shifted200.join('\n'));
    const msShift200 = performance.now() - t2;
    assert.equal(resShift200.stats.usedFallback, true);
    assert.ok(msShift200 < 500, `500 paragraphs shifted by 200 took ${msShift200.toFixed(1)}ms (expected < 500ms)`);

    // Tie-breaking: earlier equal-similarity insert must be paired rather than skipped
    const tieA = [
      '条目甲：测试样本核心正文内容一',
      '条目乙：测试样本核心正文内容二',
      '条目丙：测试样本核心正文内容三',
      '条目丁：测试样本核心正文内容四',
      '条目戊：测试样本核心正文内容五',
    ].join('\n');
    const tieB = [
      '条目甲：测试样本核心正文内容一修改版',
      '条目甲：测试样本核心正文内容一修改版',
      '条目乙：测试样本核心正文内容二修改版',
      '条目丙：测试样本核心正文内容三修改版',
      '条目丁：测试样本核心正文内容四修改版',
      '条目戊：测试样本核心正文内容五修改版',
    ].join('\n');
    const tieRes = diffDocuments(tieA, tieB);
    const firstReplace = tieRes.hunks.find((h) => h.before.includes('条目甲'));
    assert.equal(firstReplace.kind, 'replace');
    assert.equal(firstReplace.indexB, 0, 'strict > tie-breaking must keep earlier closer match indexB=0');
  });

  it('Item 4 & Item 10: sanitizes diffResult.stats.unchanged XSS sink and blocks prototype lookup leaks in HTML/MD reports', () => {
    const crafted = {
      fileA: { name: 'a.txt' },
      fileB: { name: 'b.txt' },
      stats: { unchanged: '<script>alert("unchanged")</script>' },
      hunks: [
        {
          id: 'hunk_proto',
          kind: 'constructor',
          risk: 'toString',
          before: '原文',
          after: '新文',
          tags: ['测试'],
          reason: '测试原因',
        },
      ],
    };

    const html = renderRedlineHtml(crafted);
    assert.ok(!/<script\b/i.test(html), 'HTML must have ZERO raw <script> tags');
    assert.ok(html.includes('未变更 0 段'));
    assert.ok(!html.includes('function toString') && !html.includes('function Object'));
    assert.ok(html.includes('低风险') && html.includes('修改'));

    const md = renderRedlineMarkdown(crafted);
    assert.ok(!/<script\b/i.test(md), 'Markdown must have ZERO raw <script> tags');
    assert.ok(md.includes('| 未变更段落 | 0 |'));
    assert.ok(!md.includes('function toString') && !md.includes('function Object'));

    // Negative / float coercion
    assert.ok(renderRedlineHtml({ ...crafted, stats: { unchanged: -10 } }).includes('未变更 0 段'));
    assert.ok(renderRedlineHtml({ ...crafted, stats: { unchanged: 4.9 } }).includes('未变更 4 段'));
  });

  it('Item 8: masks DATE_RE before DURATION_RE so calendar date edits never fire false 周期压缩 tags', () => {
    const a = '合同签署日期为 2026年3月30日。';
    const b = '合同签署日期为 2026年3月15日。';
    const shifts = detectSemanticShifts(a, b);
    assert.equal(shifts.dates.changed, true);
    assert.equal(shifts.durations.changed, false);
    assert.equal(shifts.durations.direction, null);

    const risk = classifyHunkRisk({ before: a, after: b, kind: 'replace' });
    assert.ok(risk.tags.includes('日期/期限变动'));
    assert.ok(!risk.tags.includes('周期压缩'), 'calendar date edit must NOT emit 周期压缩');

    // Genuine duration shift alongside unchanged calendar date still triggers 周期压缩
    const durA = '本协议于 2026年1月1日签署，交付周期为 30日。';
    const durB = '本协议于 2026年1月1日签署，交付周期为 15日。';
    const durShifts = detectSemanticShifts(durA, durB);
    assert.equal(durShifts.dates.changed, false);
    assert.equal(durShifts.durations.changed, true);
    assert.equal(durShifts.durations.direction, 'shortened');
    assert.ok(classifyHunkRisk({ before: durA, after: durB, kind: 'replace' }).tags.includes('周期压缩'));
  });

  it('Item 9: splitClauses strips edge whitespace/tabs before replacing internal tabs (no phantom "|" clauses)', () => {
    assert.deepEqual(splitClauses('   \t\r\n\u200b\ufeff  '), []);
    assert.deepEqual(splitClauses('\u00a0\u3000\t\t\u200b\ufeff'), []);
    assert.equal(diffDocuments('第一条\n\t\n第二条', '第一条\n\n第二条').hunks.length, 0);
    assert.deepEqual(splitClauses('  \t服务费\t100万元\t5%\t  '), ['服务费 | 100万元 | 5%']);
  });

  it('Item 15: Tier 1 htmlToPdf throw degrades cleanly to Tier 2/3 PDF, compare bullets are numbered, and .get() accepts string or object', async () => {
    const dir = makeTmpDir('zhidian-diff-polish-');
    const fA = path.join(dir, 'v1.txt');
    const fB = path.join(dir, 'v2.txt');
    fs.writeFileSync(fA, '第一条 总则保持不变。', 'utf8');
    fs.writeFileSync(
      fB,
      [
        '第一条 总则保持不变。',
        '第二条 保密义务：双方应当对所有核心技术资料承担严格保密责任。',
        '第三条 违约赔偿：任意一方违反保密约定应当承担全部赔偿责任。',
      ].join('\n'),
      'utf8',
    );

    const svc = new DocDiffService({ outputDir: dir });
    const cmp = await svc.compare({ fileA: fA, fileB: fB });
    assert.equal(cmp.ok, true);

    // .get() accepts both string and object
    assert.equal(svc.get(cmp.diffId)?.diffId, cmp.diffId);
    assert.equal(svc.get({ diffId: cmp.diffId })?.diffId, cmp.diffId);

    // Tier 1 htmlToPdf throwing MUST degrade cleanly to pure-Node Tier 2/3 PDF!
    const pdfRes = await svc.exportReport({
      diffId: cmp.diffId,
      format: 'pdf',
      htmlToPdf: async () => {
        throw new Error('Chromium printToPDF crashed');
      },
    });
    assert.equal(pdfRes.ok, true);
    assert.ok(fs.existsSync(pdfRes.path));
    const pdfBytes = fs.readFileSync(pdfRes.path);
    assert.equal(pdfBytes.subarray(0, 5).toString('ascii'), '%PDF-');
    const loaded = await PDFDocument.load(pdfBytes);
    assert.ok(loaded.getPageCount() >= 1);

    // Compare slide bullets prefixed with 1. / 2. so identical placeholder tags never collapse unevenly
    const ppt = svc.toPptSlides({ diffId: cmp.diffId });
    assert.equal(ppt.ok, true);
    const compareSlide = ppt.slides.find((s) => s.layout === 'compare');
    assert.ok(compareSlide);
    assert.equal(compareSlide.leftPoints.length, 2);
    assert.equal(compareSlide.rightPoints.length, 2);
    assert.match(compareSlide.leftPoints[0], /^1\. /);
    assert.match(compareSlide.leftPoints[1], /^2\. /);
    assert.notEqual(compareSlide.leftPoints[0], compareSlide.leftPoints[1]);
  });
});

describe('Track 3: Iteration 3 Adversarial Regressions (Items 8 & 9)', () => {
  it('Iter3-Item8: rejects non-PDF Tier 1 htmlToPdf outputs (HTML, truncated %PDF, random bytes) and degrades cleanly to Tier 2/3 valid PDF', async () => {
    const dir = makeTmpDir('zhidian-diff-pdf-magic-');
    const fA = path.join(dir, 'a.txt');
    const fB = path.join(dir, 'b.txt');
    fs.writeFileSync(fA, '第一条 违约金为 5%。', 'utf8');
    fs.writeFileSync(fB, '第一条 违约金为 15%。', 'utf8');

    const svc = new DocDiffService({ outputDir: dir });
    const cmp = await svc.compare({ fileA: fA, fileB: fB });
    assert.equal(cmp.ok, true);

    const badPayloads = [
      Buffer.from('<html>500 Internal Server Error</html>'),
      Buffer.from('%PDF'),
      new Uint8Array([0, 1, 2, 3, 4, 5]),
      Buffer.alloc(0),
      null,
      'not-bytes',
    ];

    for (const payload of badPayloads) {
      const res = await svc.exportReport({
        diffId: cmp.diffId,
        format: 'pdf',
        htmlToPdf: async () => payload,
      });
      assert.equal(res.ok, true);
      const bytes = fs.readFileSync(res.path);
      assert.equal(bytes.subarray(0, 5).toString('ascii'), '%PDF-', 'must degrade to valid %PDF- bytes');
      const loaded = await PDFDocument.load(bytes);
      assert.ok(loaded.getPageCount() >= 1);
    }

    // Valid Uint8Array PDF from Tier 1 is still accepted verbatim
    const validU8 = await (await PDFDocument.create()).save();
    const okRes = await svc.exportReport({
      diffId: cmp.diffId,
      format: 'pdf',
      htmlToPdf: async () => validU8,
    });
    assert.equal(okRes.ok, true);
    assert.equal(sha256(fs.readFileSync(okRes.path)), sha256(Buffer.from(validU8)));
  });

  it('Iter3-Item9: masks Chinese year-month & 4-digit calendar years before DURATION_RE and clamps Infinity in stats.unchanged', async () => {
    // 1. Chinese year-month calendar date edit
    const ymA = '本协议自2026年6月起正式生效。';
    const ymB = '本协议自2026年3月起正式生效。';
    const sYm = detectSemanticShifts(ymA, ymB);
    assert.equal(sYm.dates.changed, true);
    assert.equal(sYm.durations.changed, false);
    const rYm = classifyHunkRisk({ before: ymA, after: ymB, kind: 'replace' });
    assert.ok(rYm.tags.includes('日期/期限变动'));
    assert.ok(!rYm.tags.includes('周期压缩'), 'year-month date must NOT emit 周期压缩');

    // 2. 4-digit calendar year / 年度 edit
    for (const [yA, yB] of [
      ['适用范围为2026年度服务计划。', '适用范围为2025年度服务计划。'],
      ['项目计划于2026年上线运行。', '项目计划于2025年上线运行。'],
    ]) {
      const sY = detectSemanticShifts(yA, yB);
      assert.equal(sY.dates.changed, true);
      assert.equal(sY.durations.changed, false);
      const rY = classifyHunkRisk({ before: yA, after: yB, kind: 'replace' });
      assert.ok(!rY.tags.includes('周期压缩'), `calendar year "${yA}" must NOT emit 周期压缩`);
    }

    // 3. Genuine durations still trigger 周期压缩
    for (const [dA, dB] of [
      ['质保期为3年。', '质保期为1年。'],
      ['服务周期为6个月。', '服务周期为3个月。'],
      ['交付周期为30日。', '交付周期为15日。'],
    ]) {
      const sD = detectSemanticShifts(dA, dB);
      assert.equal(sD.durations.changed, true);
      assert.equal(sD.durations.direction, 'shortened');
      const rD = classifyHunkRisk({ before: dA, after: dB, kind: 'replace' });
      assert.ok(rD.tags.includes('周期压缩'), `genuine duration "${dA}" -> "${dB}" must emit 周期压缩`);
    }

    // 4. Infinity / 'Infinity' in stats.unchanged clamps cleanly to 0 across HTML, Markdown, and toPptSlides
    for (const badUnchanged of [Infinity, 'Infinity', -Infinity, NaN]) {
      const crafted = { fileA: { name: 'a.txt' }, fileB: { name: 'b.txt' }, stats: { unchanged: badUnchanged }, hunks: [] };
      const html = renderRedlineHtml(crafted);
      const md = renderRedlineMarkdown(crafted);
      assert.ok(html.includes('未变更 0 段'), `HTML must clamp ${String(badUnchanged)} to 0`);
      assert.ok(!html.includes('Infinity'));
      assert.ok(md.includes('| 未变更段落 | 0 |'), `Markdown must clamp ${String(badUnchanged)} to 0`);
      assert.ok(!md.includes('Infinity'));
    }

    const dir = makeTmpDir('zhidian-diff-inf-ppt-');
    const fA = path.join(dir, 'x1.txt');
    const fB = path.join(dir, 'x2.txt');
    fs.writeFileSync(fA, '第一条 条款。', 'utf8');
    fs.writeFileSync(fB, '第一条 条款。', 'utf8');
    const svc = new DocDiffService({ outputDir: dir });
    const cmp = await svc.compare({ fileA: fA, fileB: fB });
    svc.sessions.get(cmp.diffId).stats.unchanged = Infinity;
    const ppt = svc.toPptSlides({ diffId: cmp.diffId });
    assert.equal(ppt.ok, true);
    const totalKpi = ppt.slides[0].kpis.find((k) => k.label === '变更总计');
    assert.equal(totalKpi.delta, '未变更 0 段');
    assert.ok(!totalKpi.delta.includes('Infinity'));
  });
});


