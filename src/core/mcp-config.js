// These are client configuration documents, not commands executed by the application.
export function buildMcpConfigs({ port, token, bridgePath, lang = 'zh' }) {
  const en = String(lang || '').toLowerCase().startsWith('en');
  const url = `http://127.0.0.1:${port}/mcp`;
  const headers = { Authorization: `Bearer ${token}` };
  const stdio = { command: 'node', args: [bridgePath] };
  const standaloneStdio = { command: 'node', args: [bridgePath, '--standalone'] };
  const items = [
    {
      id: 'cursor',
      label: 'Cursor',
      labelEn: 'Cursor',
      description: '添加到 Cursor 的 MCP 设置或 .cursor/mcp.json。',
      descriptionEn: 'Add to Cursor MCP settings or .cursor/mcp.json to connect over local loopback HTTP.',
      config: { mcpServers: { zhidian: { url, headers } } },
    },
    {
      id: 'vscode',
      label: 'VS Code / Copilot',
      labelEn: 'VS Code / Copilot',
      description: '保存到工作区 .vscode/mcp.json，然后在 MCP 服务器列表中启动。',
      descriptionEn: 'Save into workspace .vscode/mcp.json, then start the server from the MCP list.',
      config: { servers: { zhidian: { type: 'http', url, headers } } },
    },
    {
      id: 'claude-code',
      label: 'Claude Code',
      labelEn: 'Claude Code',
      description: '在终端运行 claude mcp add 连接运行中的指点（实时桌面 HTTP），或使用 standaloneCommand 以零 Electron 纯离线模式接入 6 大确定性工坊。',
      descriptionEn: 'Run claude mcp add to connect to live ZhiDian Desktop (HTTP), or use standaloneCommand for Electron-free cross-platform studio tools.',
      config: {
        command: `claude mcp add --transport http zhidian ${url} --header "Authorization: Bearer ${token}"`,
        standaloneCommand: `claude mcp add --transport stdio zhidian -- node ${bridgePath} --standalone`,
        mcpServers: { zhidian: { type: 'http', url, headers } },
      },
    },
    {
      id: 'claude-desktop',
      label: 'Claude Desktop',
      labelEn: 'Claude Desktop',
      description: '合并到 Claude Desktop 的 MCP 配置。需要本机安装 Node.js，并先启动指点。',
      descriptionEn: 'Merge into Claude Desktop MCP config. Requires Node.js with ZhiDian running locally.',
      config: { mcpServers: { zhidian: stdio } },
    },
    {
      id: 'hermes',
      label: 'Hermes Agent',
      labelEn: 'Hermes Agent',
      description: '添加到 Hermes Agent 的 MCP 配置（默认使用 --standalone 跨平台只读工坊模式，无需桌面端；如需连接实时桌面端可移除 --standalone）。',
      descriptionEn: 'Add to Hermes Agent MCP config (defaults to --standalone cross-platform read-only studios; omit --standalone or use liveDesktop for Windows desktop layers).',
      config: {
        mcp_servers: {
          zhidian: standaloneStdio,
        },
        liveDesktop: {
          transport: 'streamable-http',
          url,
          headers,
        },
      },
    },
    {
      id: 'stdio',
      label: '通用 stdio 客户端',
      labelEn: 'Generic stdio Client',
      description: '适用于支持启动本地 MCP 命令的客户端。需要 Node.js；请按客户端要求填入 command 和 args。',
      descriptionEn: 'For any MCP client that spawns local stdio commands. Requires Node.js; configure command and args.',
      config: stdio,
    },
    {
      id: 'http',
      label: '通用 HTTP 客户端',
      labelEn: 'Generic HTTP Client',
      description: '使用 Streamable HTTP 连接，填入以下地址及认证头。指点必须保持运行。',
      descriptionEn: 'Connect via Streamable HTTP using the loopback URL and Authorization header below while ZhiDian is running.',
      config: { transport: 'streamable-http', url, headers },
    },
  ];
  return items.map((item) => (en ? { ...item, label: item.labelEn, description: item.descriptionEn } : item));
}
