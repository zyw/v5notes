import { invoke, isTauri } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import {
  DEFAULT_MCP_SETTINGS,
  type McpApprovalRequest,
  type McpAuditEntry,
  type McpSettings,
  type McpStatusPayload,
} from './types'

const BROWSER_MCP_SETTINGS_KEY = 'v5notes.vault.mcp.settings.v1'

function readBrowserMcpSettings(): McpSettings {
  try {
    const raw = localStorage.getItem(BROWSER_MCP_SETTINGS_KEY)
    if (!raw) return { ...DEFAULT_MCP_SETTINGS }
    return { ...DEFAULT_MCP_SETTINGS, ...(JSON.parse(raw) as Partial<McpSettings>) }
  } catch {
    return { ...DEFAULT_MCP_SETTINGS }
  }
}

function writeBrowserMcpSettings(settings: McpSettings): void {
  try {
    localStorage.setItem(BROWSER_MCP_SETTINGS_KEY, JSON.stringify(settings))
  } catch {
    /* ignore */
  }
}

function browserStatus(settings: McpSettings): McpStatusPayload {
  return {
    running: settings.httpEnabled,
    endpoint: settings.httpEnabled ? `http://localhost:${settings.httpPort || 28471}/mcp` : null,
    port: settings.httpEnabled ? settings.httpPort || 28471 : null,
    tokenPreview: 'v5m_de••••••••demo',
    binaryPath: 'v5notes-vault',
    dataDir: '<app-config-dir>',
    settings,
  }
}

export async function getMcpStatus(): Promise<McpStatusPayload> {
  if (!isTauri()) return browserStatus(readBrowserMcpSettings())
  return invoke<McpStatusPayload>('mcp_get_status')
}

export async function saveMcpSettings(settings: McpSettings): Promise<McpStatusPayload> {
  if (!isTauri()) {
    writeBrowserMcpSettings(settings)
    return browserStatus(settings)
  }
  return invoke<McpStatusPayload>('mcp_save_settings', { settings })
}

export async function toggleMcpHttp(enabled: boolean): Promise<McpStatusPayload> {
  if (!isTauri()) {
    const next = { ...readBrowserMcpSettings(), httpEnabled: enabled }
    writeBrowserMcpSettings(next)
    return browserStatus(next)
  }
  return invoke<McpStatusPayload>('mcp_toggle_http', { enabled })
}

export async function getMcpToken(): Promise<string> {
  if (!isTauri()) return 'v5m_demo_token_browser_preview'
  return invoke<string>('mcp_get_token')
}

export async function resetMcpToken(): Promise<McpStatusPayload> {
  if (!isTauri()) return browserStatus(readBrowserMcpSettings())
  return invoke<McpStatusPayload>('mcp_reset_token')
}

export async function setVaultMcpAccess(vaultRoot: string, allowed: boolean): Promise<McpSettings> {
  if (!isTauri()) {
    const cur = readBrowserMcpSettings()
    const next: McpSettings = {
      ...cur,
      vaultAccessOverrides: { ...cur.vaultAccessOverrides, [vaultRoot]: allowed },
    }
    writeBrowserMcpSettings(next)
    return next
  }
  return invoke<McpSettings>('mcp_set_vault_access', { vaultRoot, allowed })
}

export async function listMcpAudit(): Promise<McpAuditEntry[]> {
  if (!isTauri()) return []
  return invoke<McpAuditEntry[]>('mcp_list_audit')
}

export async function clearMcpAudit(): Promise<void> {
  if (!isTauri()) return
  await invoke('mcp_clear_audit')
}

export async function listPendingMcpApprovals(): Promise<McpApprovalRequest[]> {
  if (!isTauri()) return []
  return invoke<McpApprovalRequest[]>('mcp_list_pending_approvals')
}

export async function respondMcpApproval(id: string, approved: boolean): Promise<boolean> {
  if (!isTauri()) return true
  return invoke<boolean>('mcp_respond_approval', { id, approved })
}

export async function subscribeMcpApprovals(handlers: {
  onRequest: (req: McpApprovalRequest) => void
  onResolved: (payload: { id: string; approved: boolean }) => void
}): Promise<UnlistenFn> {
  if (!isTauri()) return () => {}
  const u1 = await listen<McpApprovalRequest>('mcp-approval-request', ev => {
    handlers.onRequest(ev.payload)
  })
  const u2 = await listen<{ id: string; approved: boolean }>('mcp-approval-resolved', ev => {
    handlers.onResolved(ev.payload)
  })
  return () => {
    u1()
    u2()
  }
}
