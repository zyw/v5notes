import { describe, expect, it } from 'vitest'
import {
  buildHttpClientSnippet,
  buildStdioClientSnippet,
  MCP_CLIENTS,
} from './clientTemplates'

describe('MCP client configuration templates', () => {
  it('supports all 15 external MCP clients', () => {
    expect(MCP_CLIENTS).toHaveLength(15)
    const labels = MCP_CLIENTS.map(c => c.label)
    expect(labels).toContain('Claude Code')
    expect(labels).toContain('Cursor')
    expect(labels).toContain('CodeBuddy Code CLI')
    expect(labels).toContain('VS Code')
    expect(labels).toContain('Codex')
    expect(labels).toContain('OpenCode')
    expect(labels).toContain('Antigravity')
  })

  it('generates valid HTTP config snippets for CLI, JSON, and TOML clients', () => {
    const endpoint = 'http://localhost:28471/mcp'
    const token = 'v5m_testtoken123456'

    const claude = buildHttpClientSnippet('claude-code', endpoint, token)
    expect(claude.content).toContain('claude mcp add --transport http v5notes-vault')
    expect(claude.content).toContain(`Bearer ${token}`)

    const vscode = buildHttpClientSnippet('vscode', endpoint, token)
    const parsedVs = JSON.parse(vscode.content)
    expect(parsedVs.servers['v5notes-vault'].type).toBe('http')
    expect(parsedVs.servers['v5notes-vault'].url).toBe(endpoint)

    const cursor = buildHttpClientSnippet('cursor', endpoint, token)
    const parsedCursor = JSON.parse(cursor.content)
    expect(parsedCursor.mcpServers['v5notes-vault'].url).toBe(endpoint)

    const codex = buildHttpClientSnippet('codex', endpoint, token)
    expect(codex.content).toContain('[mcp_servers.v5notes-vault]')
    expect(codex.content).toContain(`url = "${endpoint}"`)
  })

  it('generates valid Stdio config snippets with mcp-serve --data-dir', () => {
    const bin = '/Applications/V5Notes Vault.app/Contents/MacOS/v5notes-vault'
    const dataDir = '/tmp/v5notes-data'

    const claude = buildStdioClientSnippet('claude-code', bin, dataDir)
    expect(claude.content).toContain('mcp-serve --data-dir')
    expect(claude.content).toContain(`'${bin}'`)

    const opencode = buildStdioClientSnippet('opencode', bin, dataDir)
    const parsed = JSON.parse(opencode.content)
    expect(parsed.mcp['v5notes-vaults'].type).toBe('local')
    expect(parsed.mcp['v5notes-vaults'].command).toEqual([bin, 'mcp-serve', '--data-dir', dataDir])
  })
})
