#!/usr/bin/env node
// Dual-mode stdio MCP entrypoint for ZhiDian v1.0:
//   - Default (live proxy): forwards tools/list and tools/call to the running ZhiDian desktop app
//     over 127.0.0.1 AFTER validating port (1..65535) and probing GET /health (1.5s timeout,
//     verifying { ok: true, name: 'zhidian' }) BEFORE sending any Authorization: Bearer header.
//   - Standalone (`--standalone` or `ZHIDIAN_MCP_MODE=standalone`): runs ZhiDian's pure-Node,
//     Electron-free deterministic studio MCP server (`src/main/mcp-headless.js`) inside a strict
//     workspace sandbox (`--workspace <dir>` / `ZHIDIAN_MCP_ROOT`), read-only / dry-run by default
//     unless `--allow-write` is passed.
//   - Auto (`ZHIDIAN_MCP_MODE=auto`): always serves the 6 standalone studio tools AND merges the
//     8 live desktop tools whenever a verified ZhiDian desktop instance is running locally.
// Nothing is written to stdout except MCP protocol frames; diagnostics go to stderr.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

import {
  HEADLESS_INSTRUCTIONS,
  HEADLESS_TOOL_NAMES,
  createHeadlessMcpServer,
  startHeadlessMcpStdio,
} from '../src/main/mcp-headless.js';

const NOT_RUNNING =
  'Zhidian is not running. Ask the user to start the Zhidian app, or launch zhidian-mcp with --standalone for offline studio tools.';

export const HEALTH_TIMEOUT_MS = 1500;

const pkgVersion = (() => {
  try {
    return JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version || '1.0.0';
  } catch {
    return '1.0.0';
  }
})();

export function parseCliArgs(argv = process.argv.slice(2), env = process.env) {
  let standalone = false;
  let allowWrite = /^(?:1|true|yes)$/i.test(String(env.ZHIDIAN_MCP_ALLOW_WRITE || '').trim());
  let workspaceRoot = String(env.ZHIDIAN_MCP_ROOT || '').trim();
  let mode = String(env.ZHIDIAN_MCP_MODE || '').trim().toLowerCase();
  let help = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--standalone') {
      standalone = true;
    } else if (arg === '--allow-write') {
      allowWrite = true;
    } else if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--workspace') {
      const next = argv[i + 1];
      if (!next || next.startsWith('-')) {
        throw new Error('--workspace requires a directory path');
      }
      workspaceRoot = next;
      i++;
    } else if (arg.startsWith('--workspace=')) {
      workspaceRoot = arg.slice('--workspace='.length);
      if (!workspaceRoot) throw new Error('--workspace requires a directory path');
    } else if (arg === '--mode') {
      const next = argv[i + 1];
      if (!next) throw new Error('--mode requires standalone|auto|proxy');
      mode = next.toLowerCase();
      i++;
    } else if (arg.startsWith('--mode=')) {
      mode = arg.slice('--mode='.length).toLowerCase();
    }
  }

  if (standalone) {
    mode = 'standalone';
  } else if (mode !== 'standalone' && mode !== 'auto') {
    mode = 'proxy';
  }

  return {
    mode,
    standalone: mode === 'standalone',
    allowWrite,
    workspaceRoot: workspaceRoot || process.cwd(),
    help,
  };
}

export function getDiscoveryPath(env = process.env) {
  if (env.ZHIDIAN_MCP_DISCOVERY_FILE && String(env.ZHIDIAN_MCP_DISCOVERY_FILE).trim()) {
    return path.resolve(String(env.ZHIDIAN_MCP_DISCOVERY_FILE).trim());
  }
  return path.join(os.homedir(), '.zhidian', 'mcp.json');
}

export function validateDiscovery(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Invalid mcp.json format');
  }
  const port = Number(raw.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid port in mcp.json: ${String(raw.port)} (expected integer 1..65535)`);
  }
  const token = typeof raw.token === 'string' ? raw.token.trim() : '';
  if (!token) {
    throw new Error('Missing bearer token in mcp.json');
  }
  return { port, token };
}

export function readDiscoveryFile(env = process.env) {
  const file = getDiscoveryPath(env);
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  return validateDiscovery(raw);
}

/**
 * Probe `GET http://127.0.0.1:<port>/health` with NO Authorization header BEFORE ever sending
 * a bearer token. Prevents stale `mcp.json` files from leaking tokens to unrelated local servers.
 */
export async function probeZhidianHealth(port, { timeoutMs = HEALTH_TIMEOUT_MS, fetchImpl = fetch } = {}) {
  const numericPort = Number(port);
  if (!Number.isInteger(numericPort) || numericPort < 1 || numericPort > 65535) {
    throw new Error(`Refusing health probe for invalid port: ${String(port)}`);
  }
  const res = await fetchImpl(`http://127.0.0.1:${numericPort}/health`, {
    method: 'GET',
    headers: { accept: 'application/json' },
    redirect: 'manual',
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`ZhiDian health probe failed with HTTP ${res.status}`);
  }
  let json;
  try {
    json = await res.json();
  } catch {
    throw new Error('ZhiDian health probe returned non-JSON response');
  }
  if (!json || json.ok !== true || json.name !== 'zhidian') {
    throw new Error('Local server on mcp.json port did not identify as ZhiDian');
  }
  return json;
}

function createLiveConnector({ env = process.env, fetchImpl = fetch } = {}) {
  let upstream = null;
  let upstreamInstructions = '';

  async function connect(clientName) {
    if (upstream) return upstream;
    const { port, token } = readDiscoveryFile(env);
    // CRITICAL: Verify identity via unauthenticated /health probe before sending Bearer token!
    await probeZhidianHealth(port, { timeoutMs: HEALTH_TIMEOUT_MS, fetchImpl });

    const client = new Client({ name: clientName || 'zhidian-bridge', version: pkgVersion });
    const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    });
    transport.onclose = () => { upstream = null; };
    transport.onerror = () => { upstream = null; };
    await client.connect(transport);
    upstreamInstructions = client.getInstructions() ?? '';
    upstream = client;
    return client;
  }

  async function withUpstream(clientName, fn) {
    try {
      return await fn(await connect(clientName));
    } catch (first) {
      upstream = null; // the app may have restarted: reconnect once
      try {
        return await fn(await connect(clientName));
      } catch (err) {
        process.stderr.write(`[zhidian-mcp] ${err?.message ?? err} (after: ${first?.message ?? first})\n`);
        throw err;
      }
    }
  }

  return {
    connect,
    withUpstream,
    getInstructions: () => upstreamInstructions,
    reset: () => { upstream = null; },
  };
}

function printUsage() {
  process.stderr.write(
    [
      `zhidian-mcp v${pkgVersion} — ZhiDian Local & Standalone MCP Server`,
      '',
      'Usage:',
      '  zhidian-mcp                              Proxy to running ZhiDian desktop app (default)',
      '  zhidian-mcp --standalone [options]       Run Electron-free standalone studio MCP server',
      '',
      'Options:',
      '  --standalone          Run pure-Node studio tools (no Electron / no desktop app needed)',
      '  --workspace <dir>     Sandbox root directory for studio tools (or ZHIDIAN_MCP_ROOT, default: cwd)',
      '  --allow-write         Opt in to disk writes (PPTX/PNG export, organize apply); dry-run by default',
      '  --mode <mode>         standalone | auto | proxy (or ZHIDIAN_MCP_MODE)',
      '  -h, --help            Show this help',
      '',
    ].join('\n'),
  );
}

export async function runBridge(argv = process.argv.slice(2), env = process.env) {
  const opts = parseCliArgs(argv, env);
  if (opts.help) {
    printUsage();
    return;
  }

  // Mode 1: Pure-Node standalone studio server
  if (opts.mode === 'standalone') {
    await startHeadlessMcpStdio({
      workspaceRoot: opts.workspaceRoot,
      allowWrite: opts.allowWrite,
      version: pkgVersion,
    });
    return;
  }

  const live = createLiveConnector({ env });
  try {
    await live.connect();
  } catch {
    live.reset();
  }

  // Mode 2: Auto (standalone studio tools always available + live desktop tools when running)
  if (opts.mode === 'auto') {
    const headless = createHeadlessMcpServer({
      workspaceRoot: opts.workspaceRoot,
      allowWrite: opts.allowWrite,
      version: pkgVersion,
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await headless.server.connect(serverTransport);
    const headlessClient = new Client({ name: 'zhidian-auto-local', version: pkgVersion });
    await headlessClient.connect(clientTransport);
    const headlessSet = new Set(HEADLESS_TOOL_NAMES);

    const combinedInstructions = [live.getInstructions(), HEADLESS_INSTRUCTIONS].filter(Boolean).join('\n\n');
    const server = new Server(
      { name: 'zhidian', version: pkgVersion },
      { capabilities: { tools: {} }, instructions: combinedInstructions || undefined },
    );

    server.setRequestHandler(ListToolsRequestSchema, async () => {
      const localRes = await headlessClient.listTools();
      const merged = [...(localRes.tools || [])];
      const seen = new Set(merged.map((t) => t.name));
      try {
        const liveRes = await live.withUpstream(server.getClientVersion()?.name, (c) => c.listTools());
        for (const tool of liveRes.tools || []) {
          if (!seen.has(tool.name)) {
            seen.add(tool.name);
            merged.push(tool);
          }
        }
      } catch {
        // Desktop app offline; standalone studio tools remain available.
      }
      return { tools: merged };
    });

    server.setRequestHandler(CallToolRequestSchema, async (req) => {
      const name = req.params.name;
      const args = req.params.arguments ?? {};
      if (headlessSet.has(name)) {
        return headlessClient.callTool({ name, arguments: args });
      }
      try {
        return await live.withUpstream(server.getClientVersion()?.name, (c) => c.callTool({ name, arguments: args }));
      } catch {
        return { isError: true, content: [{ type: 'text', text: NOT_RUNNING }] };
      }
    });

    await server.connect(new StdioServerTransport());
    return;
  }

  // Mode 3: Default live-desktop proxy (backward-compatible)
  const server = new Server(
    { name: 'zhidian', version: pkgVersion },
    { capabilities: { tools: {} }, instructions: live.getInstructions() || undefined },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    try {
      return await live.withUpstream(server.getClientVersion()?.name, (c) => c.listTools());
    } catch {
      return { tools: [] };
    }
  });

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    try {
      return await live.withUpstream(
        server.getClientVersion()?.name,
        (c) => c.callTool({ name: req.params.name, arguments: req.params.arguments ?? {} }),
      );
    } catch {
      return { isError: true, content: [{ type: 'text', text: NOT_RUNNING }] };
    }
  });

  await server.connect(new StdioServerTransport());
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  await runBridge();
}
