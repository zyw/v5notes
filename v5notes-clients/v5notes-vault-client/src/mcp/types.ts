export type McpHttpAccessLevel = 'observe' | 'ask' | 'allow-all'
export type McpStdioPermission = 'read-only' | 'write-notes' | 'allow-all'
export type McpStdioVaultPolicy = 'deny' | 'follow-vault' | 'allow-all'

export interface McpSettings {
  httpEnabled: boolean
  httpPort: number | null
  httpAccessLevel: McpHttpAccessLevel
  stdioPermission: McpStdioPermission
  stdioVaultPolicy: McpStdioVaultPolicy
  allowedTransferDirs: string[]
  vaultAccessOverrides: Record<string, boolean>
}

export interface McpStatusPayload {
  running: boolean
  endpoint: string | null
  port: number | null
  tokenPreview: string
  binaryPath: string
  dataDir: string
  settings: McpSettings
}

export interface McpAuditEntry {
  id: string
  timestamp: string
  mode: 'http' | 'stdio' | string
  tool: string
  risk: 'low' | 'medium' | 'high' | string
  vaultName?: string | null
  targetPath?: string | null
  decision: 'allowed' | 'approved' | 'denied' | 'error' | string
  durationMs: number
  detail?: string | null
}

export interface McpApprovalRequest {
  id: string
  tool: string
  risk: 'low' | 'medium' | 'high' | string
  vaultName?: string | null
  targetPath?: string | null
  summary: string
  createdAt: string
}

export const DEFAULT_MCP_SETTINGS: McpSettings = {
  httpEnabled: false,
  httpPort: null,
  httpAccessLevel: 'observe',
  stdioPermission: 'read-only',
  stdioVaultPolicy: 'follow-vault',
  allowedTransferDirs: [],
  vaultAccessOverrides: {},
}
