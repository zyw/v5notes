export type McpClientId =
  | 'claude-code'
  | 'cursor'
  | 'codebuddy-cli'
  | 'zcode'
  | 'trae'
  | 'vscode'
  | 'windsurf'
  | 'codex'
  | 'deepseek-harness'
  | 'opencode'
  | 'cherry-studio'
  | 'qoder'
  | 'workbuddy'
  | 'pi-coding-agent'
  | 'antigravity'

export interface McpClientSpec {
  id: McpClientId
  label: string
  httpKind: 'cli' | 'json' | 'toml'
  stdioKind: 'cli' | 'json' | 'toml'
  httpHint: string
  stdioHint: string
}

export const MCP_CLIENTS: readonly McpClientSpec[] = [
  {
    id: 'claude-code',
    label: 'Claude Code',
    httpKind: 'cli',
    stdioKind: 'cli',
    httpHint: '在私有终端执行，将 V5Notes Vault 注册到 Claude Code。命令含令牌，会进入 shell 历史。',
    stdioHint: '在终端执行，客户端需要时会自动拉起 v5notes-vault mcp-serve，无需端口和令牌。',
  },
  {
    id: 'cursor',
    label: 'Cursor',
    httpKind: 'json',
    stdioKind: 'json',
    httpHint: '写入 Cursor 用户级 ~/.cursor/mcp.json 的 mcpServers 中。',
    stdioHint: '写入 Cursor 用户级 ~/.cursor/mcp.json 的 mcpServers 中。',
  },
  {
    id: 'codebuddy-cli',
    label: 'CodeBuddy Code CLI',
    httpKind: 'cli',
    stdioKind: 'cli',
    httpHint: '在终端执行以将 V5Notes Vault 注册到 CodeBuddy Code CLI。',
    stdioHint: '在终端执行以注册无窗口 Stdio 服务到 CodeBuddy Code CLI。',
  },
  {
    id: 'zcode',
    label: 'ZCode',
    httpKind: 'json',
    stdioKind: 'json',
    httpHint: '粘贴到 ZCode MCP 服务器配置中。',
    stdioHint: '粘贴到 ZCode MCP 服务器配置中。',
  },
  {
    id: 'trae',
    label: 'TRAE',
    httpKind: 'json',
    stdioKind: 'json',
    httpHint: '粘贴到 TRAE 的 MCP 配置文件（mcp.json）。',
    stdioHint: '粘贴到 TRAE 的 MCP 配置文件（mcp.json）。',
  },
  {
    id: 'vscode',
    label: 'VS Code',
    httpKind: 'json',
    stdioKind: 'json',
    httpHint: '粘贴到 VS Code 用户级 mcp.json 的 servers 中。',
    stdioHint: '粘贴到 VS Code 用户级 mcp.json 的 servers 中。',
  },
  {
    id: 'windsurf',
    label: 'Windsurf',
    httpKind: 'json',
    stdioKind: 'json',
    httpHint: '粘贴到 Windsurf 的 mcp_config.json 中。',
    stdioHint: '粘贴到 Windsurf 的 mcp_config.json 中。',
  },
  {
    id: 'codex',
    label: 'Codex',
    httpKind: 'toml',
    stdioKind: 'toml',
    httpHint: '追加到 Codex 的 ~/.codex/config.toml 配置文件中。',
    stdioHint: '追加到 Codex 的 ~/.codex/config.toml 配置文件中。',
  },
  {
    id: 'deepseek-harness',
    label: 'DeepSeek Harness',
    httpKind: 'json',
    stdioKind: 'json',
    httpHint: '粘贴到 DeepSeek Harness 的 MCP 服务器配置中。',
    stdioHint: '粘贴到 DeepSeek Harness 的 MCP 服务器配置中。',
  },
  {
    id: 'opencode',
    label: 'OpenCode',
    httpKind: 'json',
    stdioKind: 'json',
    httpHint: '粘贴到 OpenCode 的 opencode.json 的 mcp 字段中。',
    stdioHint: '粘贴到 OpenCode 的 opencode.json 的 mcp 字段中。',
  },
  {
    id: 'cherry-studio',
    label: 'Cherry Studio',
    httpKind: 'json',
    stdioKind: 'json',
    httpHint: '在 Cherry Studio 的 MCP 服务器设置中导入此 JSON。',
    stdioHint: '在 Cherry Studio 的 MCP 服务器设置中导入此 JSON。',
  },
  {
    id: 'qoder',
    label: 'Qoder',
    httpKind: 'json',
    stdioKind: 'json',
    httpHint: '粘贴到 Qoder 的 MCP 配置中。',
    stdioHint: '粘贴到 Qoder 的 MCP 配置中。',
  },
  {
    id: 'workbuddy',
    label: 'WorkBuddy',
    httpKind: 'json',
    stdioKind: 'json',
    httpHint: '粘贴到 WorkBuddy 的 MCP 服务器配置中。',
    stdioHint: '粘贴到 WorkBuddy 的 MCP 服务器配置中。',
  },
  {
    id: 'pi-coding-agent',
    label: 'Pi Coding Agent',
    httpKind: 'json',
    stdioKind: 'json',
    httpHint: '粘贴到 Pi Coding Agent 的 MCP 配置文件中。',
    stdioHint: '粘贴到 Pi Coding Agent 的 MCP 配置文件中。',
  },
  {
    id: 'antigravity',
    label: 'Antigravity',
    httpKind: 'json',
    stdioKind: 'json',
    httpHint: '粘贴到 Antigravity 的 mcp_config.json 中。',
    stdioHint: '粘贴到 Antigravity 的 mcp_config.json 中。',
  },
]

function shellQuote(arg: string): string {
  if (!arg) return "''"
  if (/^[A-Za-z0-9_./:-]+$/.test(arg)) return arg
  return `'${arg.replace(/'/g, "'\\''")}'`
}

export function buildHttpClientSnippet(
  clientId: McpClientId,
  endpoint: string,
  token: string,
): { title: string; content: string } {
  const authHeader = `Bearer ${token}`
  if (clientId === 'claude-code') {
    return {
      title: '命令',
      content: `claude mcp add --transport http v5notes-vault ${shellQuote(endpoint)} --header ${shellQuote(`Authorization: ${authHeader}`)}`,
    }
  }
  if (clientId === 'codebuddy-cli') {
    return {
      title: '命令',
      content: `codebuddy mcp add --transport http v5notes-vault ${shellQuote(endpoint)} --header ${shellQuote(`Authorization: ${authHeader}`)}`,
    }
  }
  if (clientId === 'codex') {
    return {
      title: 'TOML 配置',
      content: [
        '[mcp_servers.v5notes-vault]',
        `url = "${endpoint}"`,
        `http_headers = { Authorization = "${authHeader}" }`,
      ].join('\n'),
    }
  }
  if (clientId === 'vscode') {
    return {
      title: 'JSON 配置',
      content: JSON.stringify(
        {
          servers: {
            'v5notes-vault': {
              type: 'http',
              url: endpoint,
              headers: { Authorization: authHeader },
            },
          },
        },
        null,
        2,
      ),
    }
  }
  if (clientId === 'opencode') {
    return {
      title: 'JSON 配置',
      content: JSON.stringify(
        {
          mcp: {
            'v5notes-vault': {
              type: 'remote',
              url: endpoint,
              headers: { Authorization: authHeader },
            },
          },
        },
        null,
        2,
      ),
    }
  }
  return {
    title: 'JSON 配置',
    content: JSON.stringify(
      {
        mcpServers: {
          'v5notes-vault': {
            url: endpoint,
            headers: { Authorization: authHeader },
          },
        },
      },
      null,
      2,
    ),
  }
}

export function buildStdioClientSnippet(
  clientId: McpClientId,
  binaryPath: string,
  dataDir: string,
): { title: string; content: string } {
  const args = ['mcp-serve', '--data-dir', dataDir]
  if (clientId === 'claude-code') {
    return {
      title: '命令',
      content: `claude mcp add v5notes-vaults -- ${shellQuote(binaryPath)} mcp-serve --data-dir ${shellQuote(dataDir)}`,
    }
  }
  if (clientId === 'codebuddy-cli') {
    return {
      title: '命令',
      content: `codebuddy mcp add v5notes-vaults -- ${shellQuote(binaryPath)} mcp-serve --data-dir ${shellQuote(dataDir)}`,
    }
  }
  if (clientId === 'codex') {
    return {
      title: 'TOML 配置',
      content: [
        '[mcp_servers.v5notes-vaults]',
        `command = "${binaryPath.replace(/\\/g, '\\\\')}"`,
        `args = ["mcp-serve", "--data-dir", "${dataDir.replace(/\\/g, '\\\\')}"]`,
      ].join('\n'),
    }
  }
  if (clientId === 'vscode') {
    return {
      title: 'JSON 配置',
      content: JSON.stringify(
        {
          servers: {
            'v5notes-vaults': {
              type: 'stdio',
              command: binaryPath,
              args,
            },
          },
        },
        null,
        2,
      ),
    }
  }
  if (clientId === 'opencode') {
    return {
      title: 'JSON 配置',
      content: JSON.stringify(
        {
          mcp: {
            'v5notes-vaults': {
              type: 'local',
              command: [binaryPath, ...args],
            },
          },
        },
        null,
        2,
      ),
    }
  }
  return {
    title: 'JSON 配置',
    content: JSON.stringify(
      {
        mcpServers: {
          'v5notes-vaults': {
            command: binaryPath,
            args,
          },
        },
      },
      null,
      2,
    ),
  }
}
