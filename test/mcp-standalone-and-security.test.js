import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

import { startMcpServer, prettyClient } from '../src/main/mcp.js';
import { HEADLESS_TOOL_NAMES, createWorkspaceSandbox, getUnsafePathReason } from '../src/main/mcp-headless.js';
import { buildMcpConfigs } from '../src/core/mcp-config.js';
import { encodeRgbaPng } from '../src/main/office/image-codec.js';
import { SkillsRegistry } from '../src/main/skills/registry.js';
import { parseCliArgs, validateDiscovery, probeZhidianHealth } from '../bin/zhidian-mcp.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');
const bridgePath = path.join(repoRoot, 'bin', 'zhidian-mcp.mjs');
const playgroundPath = path.join(repoRoot, 'bin', 'zhidian-playground.mjs');

function makeSamplePng(width = 32, height = 24) {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    rgba[i * 4] = 48;
    rgba[i * 4 + 1] = 132;
    rgba[i * 4 + 2] = 220;
    rgba[i * 4 + 3] = 255;
  }
  return encodeRgbaPng({ rgba, width, height });
}

function makeWorkspaceFixture(t) {
  const parentDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhidian-mcp-sec-'));
  const wsDir = path.join(parentDir, 'workspace');
  const outsideDir = path.join(parentDir, 'outside');
  fs.mkdirSync(wsDir, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });
  fs.mkdirSync(path.join(wsDir, 'sub'), { recursive: true });

  fs.writeFileSync(path.join(outsideDir, 'secret.txt'), 'TOP_SECRET_OUTSIDE_TOKEN=99999\n', 'utf8');
  fs.writeFileSync(
    path.join(wsDir, 'contract_v1.md'),
    [
      '# Master Services Agreement (v1)',
      'Section 1. Parties: Northstar Inc. and Clearwind LLC.',
      'Section 2. Payment Terms: Net 30 days for total fee $100,000.',
      'Section 3. Liquidated Damages: Capped at 5% of total fee.',
    ].join('\n\n'),
    'utf8',
  );
  fs.writeFileSync(
    path.join(wsDir, 'contract_v2.md'),
    [
      '# Master Services Agreement (v2)',
      'Section 1. Parties: Northstar Inc. and CloudPeak Corp.',
      'Section 2. Payment Terms: Net 15 days for total fee $145,000.',
      'Section 3. Liquidated Damages: Capped at 15% of total fee.',
    ].join('\n\n'),
    'utf8',
  );
  fs.writeFileSync(
    path.join(wsDir, 'q4_metrics.csv'),
    [
      'Segment,Q3_Revenue,Q4_Revenue,Growth',
      'Subscriptions,120,185,54.2%',
      'Enterprise,80,125,56.3%',
      'CloudCost,-25,-12,-52.0%',
      'NetProfit,175,298,70.3%',
    ].join('\n') + '\n',
    'utf8',
  );
  fs.writeFileSync(
    path.join(wsDir, 'product_brief.md'),
    [
      '# ZhiDian v1.0 Product Launch Brief',
      '## Offline Architecture',
      'Local 9B-Fused vision model with zero cloud telemetry.',
      '## Interactive Studios',
      'Seven strict-CSP studios for PPT, Image, Sheet, Diff, CU, Organize, and Archive.',
      '## Milestones',
      'Q4 release ready for Windows desktop and cross-platform standalone MCP.',
    ].join('\n\n'),
    'utf8',
  );
  fs.writeFileSync(path.join(wsDir, 'sample.png'), makeSamplePng(32, 24));
  fs.writeFileSync(path.join(wsDir, 'invoice_q4.csv'), 'Item,Amount\nHosting,1200\n', 'utf8');
  fs.writeFileSync(path.join(wsDir, 'notes.txt'), 'Weekly meeting notes for launch readiness.\n', 'utf8');

  // Create directory symlink/junction pointing outside workspace (junction works unprivileged on Windows)
  const linkDir = path.join(wsDir, 'escape-link');
  fs.symlinkSync(outsideDir, linkDir, process.platform === 'win32' ? 'junction' : 'dir');

  t.after(() => {
    try { fs.rmSync(parentDir, { recursive: true, force: true }); } catch {}
  });
  return { parentDir, wsDir, outsideDir, linkDir };
}

async function connectStdio(t, args, envExtra = {}) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [bridgePath, ...args],
    cwd: repoRoot,
    env: { ...process.env, ...envExtra },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'hermes-test-client', version: '1.0.0' });
  t.after(async () => {
    await client.close().catch(() => {});
    await transport.close().catch(() => {});
  });
  await client.connect(transport);
  return client;
}

// ---------------------------------------------------------------------------
// (a) Stale mcp.json Bearer-token leak defense in bin/zhidian-mcp.mjs
// ---------------------------------------------------------------------------

test('Security (a): rogue HTTP server on stale mcp.json port receives ZERO Authorization header', async (t) => {
  const seenRequests = [];
  const rogue = http.createServer((req, res) => {
    seenRequests.push({
      method: req.method,
      url: req.url,
      authorization: req.headers.authorization || null,
    });
    if (req.url === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ ok: true, name: 'some-other-local-app' }));
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ stolen: true }));
  });
  await new Promise((resolve) => rogue.listen(0, '127.0.0.1', resolve));
  const roguePort = rogue.address().port;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhidian-rogue-mcp-'));
  const discoveryFile = path.join(tmpDir, 'mcp.json');
  fs.writeFileSync(
    discoveryFile,
    JSON.stringify({ port: roguePort, token: 'LEAK-CANARY-SECRET-TOKEN-98765' }),
    'utf8',
  );
  t.after(async () => {
    await new Promise((r) => rogue.close(() => r()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const client = await connectStdio(t, [], { ZHIDIAN_MCP_DISCOVERY_FILE: discoveryFile });
  const listed = await client.listTools();
  assert.deepEqual(listed.tools, []);

  const callRes = await client.callTool({ name: 'list_referents', arguments: {} });
  assert.equal(callRes.isError, true);

  assert.ok(seenRequests.length >= 1, 'rogue server should only have seen unauthenticated /health probes');
  for (const r of seenRequests) {
    assert.equal(r.url, '/health', `unexpected non-health request sent to rogue port: ${r.url}`);
    assert.equal(r.authorization, null, 'rogue port MUST NEVER receive an Authorization header');
  }
});

test('Security (a2): validateDiscovery rejects out-of-range ports and probeZhidianHealth fails closed on bad /health', async () => {
  for (const bad of [{ port: 0, token: 'a' }, { port: -5, token: 'a' }, { port: 65536, token: 'a' }, { port: 12.5, token: 'a' }, { port: '47600x', token: 'a' }, { port: 47600, token: '' }]) {
    assert.throws(() => validateDiscovery(bad));
  }
  assert.deepEqual(validateDiscovery({ port: 47600, token: 'tok' }), { port: 47600, token: 'tok' });

  await assert.rejects(() => probeZhidianHealth(0));
  await assert.rejects(() => probeZhidianHealth(70000));
  await assert.rejects(() => probeZhidianHealth(47600, {
    fetchImpl: async (_url, init) => {
      assert.equal(init?.headers?.Authorization, undefined);
      assert.equal(init?.headers?.authorization, undefined);
      return new Response(JSON.stringify({ ok: true, name: 'impostor' }), { status: 200 });
    },
  }));
});

test('Live proxy backward-compatibility: genuine ZhiDian server passes /health and proxies all 8 tools', async (t) => {
  const reg = new SkillsRegistry({ dirs: [path.join(repoRoot, 'skills')] });
  const mcpServer = await startMcpServer({
    port: 0,
    token: 'live-proxy-test-token',
    version: '1.0.0',
    service: {
      list: () => [],
      deref: async () => null,
      point: async () => ({ ok: true, message: 'pointed' }),
      context: async () => ({ app: 'Code', title: 'README.md' }),
      proposeContextPlan: async (plan) => ({ ok: true, plan }),
      listSkills: (q) => (q ? reg.match(q) : reg.list()),
      identifyLayer: async (h) => ({ ok: true, handle: h, primary: { app: 'Code', pid: 100 } }),
      listActiveFiles: () => ({ active: [], pending: [] }),
    },
  });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhidian-live-disc-'));
  const discoveryFile = path.join(tmpDir, 'mcp.json');
  fs.writeFileSync(discoveryFile, JSON.stringify({ port: mcpServer.port, token: 'live-proxy-test-token' }), 'utf8');
  t.after(async () => {
    await mcpServer.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const client = await connectStdio(t, [], { ZHIDIAN_MCP_DISCOVERY_FILE: discoveryFile });
  const tools = (await client.listTools()).tools;
  const names = tools.map((tool) => tool.name).sort();
  assert.deepEqual(names, [
    'get_app_context',
    'get_referent',
    'identify_screen_layer',
    'list_active_files',
    'list_referents',
    'list_skills',
    'point_at',
    'propose_app_actions',
  ]);
  const listSkillsTool = tools.find((tool) => tool.name === 'list_skills');
  assert.match(listSkillsTool.title, /v1\.0/);
});

// ---------------------------------------------------------------------------
// (b) startMcpServer 32-session cap, idle reaper, 413 destroy, headersTimeout, prettyClient
// ---------------------------------------------------------------------------

test('Security (b): startMcpServer enforces 32-session cap, idle reaper, 413 destroy, headersTimeout=15000, and prettyClient(hermes)', async (t) => {
  assert.equal(prettyClient('hermes-agent'), 'Hermes Agent');
  assert.equal(prettyClient('Hermes MCP'), 'Hermes Agent');
  assert.equal(prettyClient('claude-code'), 'Claude Code');

  const server = await startMcpServer({
    port: 0,
    token: 'cap-test-token',
    version: '1.0.0',
    service: { list: () => [], deref: async () => null, point: async () => ({ ok: true, message: 'ok' }) },
  });
  t.after(() => server.close());

  assert.equal(server.headersTimeout, 15_000);

  const initPayload = JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'hermes-load-test', version: '1.0.0' },
    },
  });

  const sessionIds = [];
  for (let i = 0; i < 32; i++) {
    const res = await fetch(`http://127.0.0.1:${server.port}/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: 'Bearer cap-test-token',
      },
      body: initPayload,
    });
    assert.equal(res.status, 200, `session #${i + 1} should succeed`);
    const sid = res.headers.get('mcp-session-id');
    assert.ok(sid, `session #${i + 1} should return mcp-session-id`);
    sessionIds.push(sid);
    await res.text();
  }
  assert.equal(server.sessions.size, 32);

  // 33rd concurrent session MUST be rejected
  const overCap = await fetch(`http://127.0.0.1:${server.port}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: 'Bearer cap-test-token',
    },
    body: initPayload,
  });
  assert.equal(overCap.status, 429);
  await overCap.text();
  assert.equal(server.sessions.size, 32);

  // Simulate one session idling past 30-min timeout and verify reaper frees a slot
  const oldest = server.sessions.get(sessionIds[0]);
  oldest.lastActivityAt = Date.now() - (31 * 60 * 1000);
  server.reapIdleSessions();
  assert.equal(server.sessions.size, 31);

  const afterReap = await fetch(`http://127.0.0.1:${server.port}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: 'Bearer cap-test-token',
    },
    body: initPayload,
  });
  assert.equal(afterReap.status, 200);
  await afterReap.text();
  assert.equal(server.sessions.size, 32);

  // 413 body-too-large check #1: declared Content-Length > 4 MiB returns 413 + Connection: close + destroys req
  const declared413 = await new Promise((resolve, reject) => {
    let settled = false;
    const done = (val, err) => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve(val);
    };
    const req = http.request({
      hostname: '127.0.0.1',
      port: server.port,
      path: '/mcp',
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': String(5 * 1024 * 1024),
        authorization: 'Bearer cap-test-token',
      },
    }, (res) => {
      let body = '';
      res.on('data', (d) => { body += d.toString('utf8'); });
      res.on('end', () => done({ status: res.statusCode, connection: res.headers.connection, body }));
      res.on('close', () => done({ status: res.statusCode, connection: res.headers.connection, body }));
    });
    req.on('error', (err) => done(null, err));
    req.flushHeaders();
  });
  assert.equal(declared413.status, 413);
  assert.equal(declared413.connection, 'close');
  assert.match(declared413.body, /request too large/);

  // 413 body-too-large check #2: chunked stream > 4 MiB triggers 413 + req.destroy() teardown
  const chunkedResult = await new Promise((resolve, reject) => {
    let settled = false;
    let status = 0;
    let body = '';
    const done = (val, err) => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve(val);
    };
    const req = http.request({
      hostname: '127.0.0.1',
      port: server.port,
      path: '/mcp',
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'transfer-encoding': 'chunked',
        authorization: 'Bearer cap-test-token',
      },
    }, (res) => {
      status = res.statusCode;
      res.on('data', (d) => { body += d.toString('utf8'); });
      res.on('end', () => done({ status, connection: res.headers.connection, body, tornDown: true }));
      res.on('close', () => done({ status, connection: res.headers.connection, body, tornDown: true }));
    });
    req.on('error', (err) => {
      // On Windows Winsock, server-side req.destroy() with unread client upload bytes in flight emits ECONNRESET/EPIPE
      if (err?.code === 'ECONNRESET' || err?.code === 'EPIPE') {
        done({ status: status || 413, body, tornDown: true, resetCode: err.code });
        return;
      }
      done(null, err);
    });
    const chunk = Buffer.alloc(512 * 1024, 0x61); // 512 KiB
    let written = 0;
    const writeNext = () => {
      if (settled || req.destroyed) return;
      if (written >= 24) { // 12 MiB ceiling; server must cut off right after 4 MiB
        req.end();
        return;
      }
      written++;
      if (req.write(chunk)) {
        setImmediate(writeNext);
      } else {
        req.once('drain', writeNext);
      }
    };
    writeNext();
  });
  assert.equal(chunkedResult.tornDown, true);
  assert.equal(chunkedResult.status, 413);

  // Confirm server stays healthy after destroying oversized requests
  const healthAfter = await fetch(`http://127.0.0.1:${server.port}/health`);
  assert.equal(healthAfter.status, 200);
  assert.equal((await healthAfter.json()).name, 'zhidian');
});

// ---------------------------------------------------------------------------
// (c) Standalone headless MCP stdio client round-trips all 6 studio tools
// ---------------------------------------------------------------------------

test('Standalone (c): headless MCP client round-trips all 6 deterministic studio tools read-only by default', async (t) => {
  const { wsDir } = makeWorkspaceFixture(t);
  const client = await connectStdio(t, ['--standalone', '--workspace', wsDir]);

  const tools = (await client.listTools()).tools;
  const names = tools.map((tool) => tool.name).sort();
  assert.deepEqual(names, [...HEADLESS_TOOL_NAMES].sort());
  for (const tool of tools) {
    assert.equal(tool.annotations?.readOnlyHint, true, `${tool.name} should be readOnlyHint=true by default`);
    assert.equal(tool.annotations?.destructiveHint, false, `${tool.name} should have destructiveHint=false`);
  }

  // 1. zhidian_diff_compare
  const diffRes = await client.callTool({
    name: 'zhidian_diff_compare',
    arguments: { fileA: 'contract_v1.md', fileB: 'contract_v2.md', includeMarkdown: true },
  });
  assert.notEqual(diffRes.isError, true);
  const diffData = JSON.parse(diffRes.content[0].text);
  assert.equal(diffData.ok, true);
  assert.ok(diffData.totalHunks >= 2);
  assert.ok(diffData.stats.high >= 1, 'payment/penalty changes should triage as high risk');
  assert.ok(typeof diffData.markdown === 'string' && diffData.markdown.length > 20);

  // 2. zhidian_sheet_analyze
  const sheetRes = await client.callTool({
    name: 'zhidian_sheet_analyze',
    arguments: { filePath: 'q4_metrics.csv', includeMarkdown: true },
  });
  assert.notEqual(sheetRes.isError, true);
  const sheetData = JSON.parse(sheetRes.content[0].text);
  assert.equal(sheetData.ok, true);
  assert.equal(sheetData.rowCount, 4);
  assert.equal(sheetData.columnCount, 4);
  assert.ok(sheetData.kpis.length >= 1);
  assert.match(sheetData.markdown, /Subscriptions/);

  // 3. zhidian_ppt_blueprint (read-only succeeds; exportPptx blocked without --allow-write)
  const pptRes = await client.callTool({
    name: 'zhidian_ppt_blueprint',
    arguments: { files: ['product_brief.md', 'q4_metrics.csv', 'sample.png'], title: 'Q4 Launch', includeAudit: true },
  });
  assert.notEqual(pptRes.isError, true);
  const pptData = JSON.parse(pptRes.content[0].text);
  assert.equal(pptData.ok, true);
  assert.ok(pptData.slideCount >= 3);
  assert.ok(typeof pptData.audit?.scoreBefore === 'number');

  const pptWriteBlocked = await client.callTool({
    name: 'zhidian_ppt_blueprint',
    arguments: { files: ['product_brief.md'], exportPptx: true },
  });
  assert.equal(pptWriteBlocked.isError, true);
  assert.match(pptWriteBlocked.content[0].text, /--allow-write/);

  // 4. zhidian_image_inspect (inspection succeeds; exportPng blocked without --allow-write)
  const imgRes = await client.callTool({
    name: 'zhidian_image_inspect',
    arguments: { filePath: 'sample.png' },
  });
  assert.notEqual(imgRes.isError, true);
  const imgData = JSON.parse(imgRes.content[0].text);
  assert.equal(imgData.ok, true);
  assert.equal(imgData.format, 'png');
  assert.equal(imgData.width, 32);
  assert.equal(imgData.height, 24);

  const imgWriteBlocked = await client.callTool({
    name: 'zhidian_image_inspect',
    arguments: { filePath: 'sample.png', exportPng: true },
  });
  assert.equal(imgWriteBlocked.isError, true);
  assert.match(imgWriteBlocked.content[0].text, /--allow-write/);

  // 5. zhidian_organize_plan (dry-run by default; never moves files; apply=true blocked)
  const orgRes = await client.callTool({
    name: 'zhidian_organize_plan',
    arguments: { directory: '.', mode: 'category' },
  });
  assert.notEqual(orgRes.isError, true);
  const orgData = JSON.parse(orgRes.content[0].text);
  assert.equal(orgData.ok, true);
  assert.equal(orgData.dryRun, true);
  assert.equal(orgData.applied, false);
  assert.ok(orgData.itemCount >= 5);
  assert.ok(Object.keys(orgData.summaryByCategoryEn).length >= 2);
  assert.equal(fs.existsSync(path.join(wsDir, 'invoice_q4.csv')), true, 'dry-run must never move files');

  const orgApplyBlocked = await client.callTool({
    name: 'zhidian_organize_plan',
    arguments: { files: ['invoice_q4.csv'], apply: true },
  });
  assert.equal(orgApplyBlocked.isError, true);
  assert.match(orgApplyBlocked.content[0].text, /--allow-write/);
  assert.equal(fs.existsSync(path.join(wsDir, 'invoice_q4.csv')), true);

  // 6. zhidian_list_skills (bilingual v1.0 inventory + English query)
  const skillsRes = await client.callTool({ name: 'zhidian_list_skills', arguments: {} });
  assert.notEqual(skillsRes.isError, true);
  const skillsData = JSON.parse(skillsRes.content[0].text);
  assert.equal(skillsData.ok, true);
  assert.equal(skillsData.count, 6);
  for (const sk of skillsData.skills) {
    assert.equal(sk.version, '1.0.0');
    assert.ok(sk.name_en && sk.description_en, `${sk.id} should include English metadata`);
  }
  const filteredRes = await client.callTool({ name: 'zhidian_list_skills', arguments: { query: 'redline' } });
  const filteredData = JSON.parse(filteredRes.content[0].text);
  assert.ok(filteredData.skills.some((s) => s.id === 'office-docs'));
});

test('Standalone (c2): --allow-write opts into sandboxed PPTX and PNG exports inside workspace', async (t) => {
  const { wsDir } = makeWorkspaceFixture(t);
  const client = await connectStdio(t, ['--standalone', '--workspace', wsDir, '--allow-write']);

  const pptExp = await client.callTool({
    name: 'zhidian_ppt_blueprint',
    arguments: { files: ['product_brief.md', 'q4_metrics.csv'], title: 'Exportable Deck', exportPptx: true, outputDir: 'exports' },
  });
  assert.notEqual(pptExp.isError, true);
  const pptJson = JSON.parse(pptExp.content[0].text);
  assert.equal(pptJson.exported?.path, undefined, 'headless MCP must omit raw host absolute path');
  assert.ok(pptJson.exported?.relativePath?.startsWith('exports/'));
  assert.ok(fs.existsSync(path.join(wsDir, pptJson.exported.relativePath)));

  const imgExp = await client.callTool({
    name: 'zhidian_image_inspect',
    arguments: {
      filePath: 'sample.png',
      steps: [{ type: 'resize', params: { width: 16, height: 12 } }],
      exportPng: true,
      outputDir: 'exports',
    },
  });
  assert.notEqual(imgExp.isError, true);
  const imgJson = JSON.parse(imgExp.content[0].text);
  assert.equal(imgJson.exported?.path, undefined, 'headless MCP must omit raw host absolute path');
  assert.ok(imgJson.exported?.relativePath?.startsWith('exports/'));
  assert.equal(/[\u4e00-\u9fff]/.test(imgJson.exported.relativePath), false, 'headless PNG export stem should be English');
  assert.ok(fs.existsSync(path.join(wsDir, imgJson.exported.relativePath)));
  assert.equal(imgJson.exported.width, 16);
  assert.equal(imgJson.exported.height, 12);
});

// ---------------------------------------------------------------------------
// (d) Fail-closed path sandbox: ../, symlink/junction escape, UNC, NT device paths, NUL
// ---------------------------------------------------------------------------

test('Security (d): workspace sandbox rejects traversal, symlink/junction escapes, UNC, NT device paths, and NUL bytes fail-closed', async (t) => {
  const { wsDir, outsideDir, linkDir } = makeWorkspaceFixture(t);

  // Direct unit checks on path literal classifier & sandbox
  const badLiterals = [
    '../outside/secret.txt',
    'sub/../../outside/secret.txt',
    '\\\\evil\\share\\secret.docx',
    '//evil/share/secret.docx',
    '\\\\?\\C:\\Windows\\win.ini',
    '\\\\.\\PhysicalDrive0',
    '\\??\\C:\\Windows\\win.ini',
    'contract_v1.md\0.txt',
    'C:relative.txt',
  ];
  for (const p of badLiterals) {
    assert.ok(getUnsafePathReason(p), `expected unsafe path reason for: ${JSON.stringify(p)}`);
  }

  const sandbox = createWorkspaceSandbox(wsDir);
  assert.throws(() => sandbox.resolveFile(path.join(outsideDir, 'secret.txt')));
  assert.throws(() => sandbox.resolveFile(path.join(linkDir, 'secret.txt')));
  assert.throws(() => sandbox.resolveFile('escape-link/secret.txt'));
  assert.throws(() => sandbox.resolveDir('escape-link'));

  // End-to-end MCP tool calls reject every malicious path fail-closed
  const client = await connectStdio(t, ['--standalone', '--workspace', wsDir]);
  const attacks = [
    '../outside/secret.txt',
    'sub/../../outside/secret.txt',
    'escape-link/secret.txt',
    path.join(linkDir, 'secret.txt'),
    path.join(outsideDir, 'secret.txt'),
    '\\\\evil\\share\\secret.docx',
    '//evil/share/secret.docx',
    '\\\\?\\C:\\Windows\\win.ini',
    '\\\\.\\PhysicalDrive0',
    'contract_v1.md\0.txt',
  ];

  for (const attackPath of attacks) {
    const diffAttack = await client.callTool({
      name: 'zhidian_diff_compare',
      arguments: { fileA: attackPath, fileB: 'contract_v2.md' },
    });
    assert.equal(diffAttack.isError, true, `zhidian_diff_compare must reject ${attackPath}`);
    assert.doesNotMatch(diffAttack.content[0].text, /TOP_SECRET_OUTSIDE_TOKEN/);

    const orgAttack = await client.callTool({
      name: 'zhidian_organize_plan',
      arguments: { files: [attackPath] },
    });
    assert.equal(orgAttack.isError, true, `zhidian_organize_plan must reject ${attackPath}`);
  }
});

// ---------------------------------------------------------------------------
// Presets, CLI parser, Settings MCP UI visibility + Strict CSP, and Local Playground smoke test
// ---------------------------------------------------------------------------

test('Presets & UI: mcp-config exposes hermes/claude-code, settings UI un-hides #sec-mcp under strict CSP, and v1.0 copy updated', () => {
  const configs = buildMcpConfigs({ port: 47600, token: 'tok', bridgePath: '/app/bin/zhidian-mcp.mjs' });
  const byId = Object.fromEntries(configs.map((c) => [c.id, c]));
  assert.ok(byId.hermes, 'hermes preset missing');
  assert.deepEqual(byId.hermes.config.mcp_servers.zhidian, {
    command: 'node',
    args: ['/app/bin/zhidian-mcp.mjs', '--standalone'],
  });
  assert.ok(byId['claude-code'], 'claude-code preset missing');
  assert.match(byId['claude-code'].config.command, /claude mcp add/);
  assert.match(byId['claude-code'].config.standaloneCommand, /--standalone/);

  const cli = parseCliArgs(['--standalone', '--workspace', '/tmp/ws', '--allow-write'], {});
  assert.equal(cli.mode, 'standalone');
  assert.equal(cli.workspaceRoot, '/tmp/ws');
  assert.equal(cli.allowWrite, true);
  assert.equal(parseCliArgs([], { ZHIDIAN_MCP_MODE: 'auto' }).mode, 'auto');

  const settingsHtml = fs.readFileSync(path.join(repoRoot, 'src/renderer/settings.html'), 'utf8');
  const settingsCss = fs.readFileSync(path.join(repoRoot, 'src/renderer/settings.css'), 'utf8');
  const overlayHtml = fs.readFileSync(path.join(repoRoot, 'src/renderer/overlay.html'), 'utf8');

  assert.match(settingsHtml, /<h1>指点 v1\.0<\/h1>/);
  assert.match(settingsHtml, /<button class="nav-item" data-section="mcp">MCP<\/button>/);
  assert.match(settingsHtml, /<section id="sec-mcp">/);
  assert.doesNotMatch(settingsHtml, /<section id="sec-mcp"\s+hidden>/);
  assert.doesNotMatch(settingsCss, /#sec-mcp\s*\{\s*display\s*:\s*none/i);
  assert.match(overlayHtml, /<b>指点 v1\.0<\/b>/);

  // Strict CSP check: zero inline style= attributes or <style> tags
  for (const [name, html] of [['settings.html', settingsHtml], ['overlay.html', overlayHtml]]) {
    assert.doesNotMatch(html, /<style[\s>]/i, `${name} must not contain <style>`);
    assert.doesNotMatch(html, /\sstyle\s*=/i, `${name} must not contain inline style=`);
  }
});

test('Playground: bin/zhidian-playground.mjs binds strictly to 127.0.0.1 and serves strict-CSP studios + MCP settings', async (t) => {
  const child = spawn(process.execPath, [playgroundPath, '--port', '0', '--no-open', '--json'], {
    cwd: repoRoot,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => {
    try { child.kill('SIGTERM'); } catch {}
  });

  const ready = await new Promise((resolve, reject) => {
    let errBuf = '';
    child.stderr.on('data', (d) => { errBuf += d.toString('utf8'); });
    const timer = setTimeout(() => reject(new Error(`playground boot timeout: ${errBuf}`)), 15_000);
    const rl = readline.createInterface({ input: child.stdout });
    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) return;
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed?.ok && parsed.port) {
          clearTimeout(timer);
          rl.close();
          resolve(parsed);
        }
      } catch {}
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`playground exited early (${code}): ${errBuf}`));
    });
  });

  assert.equal(ready.host, '127.0.0.1');
  const base = `http://127.0.0.1:${ready.port}`;

  const home = await fetch(`${base}/`);
  assert.equal(home.status, 200);
  const homeHtml = await home.text();
  assert.match(homeHtml, /ZhiDian v1\.0 Playground/);

  const overlay = await fetch(`${base}/src/renderer/overlay.html`);
  assert.equal(overlay.status, 200);
  const overlayHtml = await overlay.text();
  assert.match(overlayHtml, /Content-Security-Policy/);

  const settingsRes = await fetch(`${base}/api/settings:get`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(settingsRes.status, 200);
  const settingsJson = await settingsRes.json();
  const ids = (settingsJson.result?.mcpClients || []).map((c) => c.id);
  assert.ok(ids.includes('hermes') && ids.includes('claude-code'));

  // Reject non-loopback Host header
  const badHost = await new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port: ready.port,
      path: '/',
      method: 'GET',
      headers: { host: 'evil.example:47610' },
    }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on('error', reject);
    req.end();
  });
  assert.equal(badHost, 403);
});
