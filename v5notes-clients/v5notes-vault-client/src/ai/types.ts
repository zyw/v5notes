export type AiApiType = 'openai-compatible' | 'anthropic'
export type AiRequestFormat = 'chat-completions' | 'responses'
export type AiThinkingMode = 'auto' | 'on' | 'off'
export type AiThinkingLevel = 'off' | 'default' | 'high'
export type AiRiskLevel = 'low' | 'medium' | 'high'
export type AiNoteContextMode = 'off' | '60' | '120' | 'full'
export type AiSendKey = 'enter' | 'mod-enter'

export type AiGenerationMode =
  | 'chat'
  | 'markdown'
  | 'mindmap-file'
  | 'mindmap-block'
  | 'mermaid'

export interface AiProviderPublic {
  id: string
  preset: string
  name: string
  apiType: AiApiType
  baseUrl: string
  modelsUrl?: string | null
  proxyUrl?: string | null
  requestFormat: AiRequestFormat
  enabled: boolean
  models: string[]
  customModels?: string[]
  disabledModels: string[]
  modelThinking?: Record<string, AiThinkingMode>
  defaultModel?: string | null
  hasApiKey: boolean
  createdAt: string
  updatedAt: string
}

export interface AiProviderSaveInput {
  id?: string
  preset: string
  name: string
  apiType: AiApiType
  baseUrl: string
  modelsUrl?: string | null
  proxyUrl?: string | null
  requestFormat: AiRequestFormat
  enabled?: boolean
  models?: string[]
  customModels?: string[]
  disabledModels?: string[]
  modelThinking?: Record<string, AiThinkingMode>
  defaultModel?: string | null
  apiKey?: string
}

export interface AiBehaviorSettings {
  autoExecRisk: AiRiskLevel
  maxSteps: number
  maxReferencedNotes: number
  activeNoteContext: AiNoteContextMode
  maxTextAttachmentMib: number
  sendKey: AiSendKey
  redactSecrets: boolean
  saveHistory: boolean
  activeProviderId?: string | null
  activeModel?: string | null
  thinkingLevel?: AiThinkingLevel
}

export interface AiChatImage {
  mimeType: string
  dataBase64: string
  name?: string
}

export interface AiChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
  images?: AiChatImage[]
}

export interface AiMessageAttachment {
  id: string
  name: string
  kind: 'image' | 'text'
  mimeType: string
  size: number
  previewUrl?: string
}

export type AiSelectionAction = 'rewrite' | 'expand'

export interface AiSelectionSnapshot {
  notePath: string
  from: number
  to: number
  text: string
  surroundingBefore?: string
  surroundingAfter?: string
}

export interface AiSelectionTarget {
  notePath: string
  from: number
  to: number
  originalText: string
  action?: AiSelectionAction
}

export interface AiSelectionApplyPayload {
  notePath: string
  from: number
  to: number
  originalText: string
  replacement: string
  mode: 'replace' | 'insertAfter'
}

export interface AiStoredMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  thinking?: string
  thinkingDurationMs?: number
  mode: AiGenerationMode
  createdAt: string
  attachments?: AiMessageAttachment[]
  artifact?: {
    kind: 'markdown' | 'mindmap-file' | 'mindmap-block' | 'mermaid'
    title: string
    payload: string
    valid: boolean
    warning?: string
    selectionTarget?: AiSelectionTarget
  }
}

export interface AiProviderPreset {
  id: string
  label: string
  apiType: AiApiType
  baseUrl: string
  requestFormat: AiRequestFormat
  defaultModels: string[]
}

export interface SkippedImportItem {
  name: string
  sourceLabel: string
  reason: string
}

export interface AiProviderImportCandidate {
  preset: string
  name: string
  apiType: AiApiType
  baseUrl: string
  modelsUrl?: string | null
  proxyUrl?: string | null
  requestFormat: AiRequestFormat
  models: string[]
  defaultModel?: string | null
  apiKey?: string | null
  hasKey: boolean
  sourceLabel: string
  isGateway: boolean
  note?: string | null
}

export interface LocalImportSourceStatus {
  id: string
  label: string
  found: boolean
  totalCount: number
  importableCount: number
  sourcePath?: string | null
  providers: AiProviderImportCandidate[]
  skipped: SkippedImportItem[]
}

export interface ParsedImportResult {
  totalCount: number
  importableCount: number
  providers: AiProviderImportCandidate[]
  skipped: SkippedImportItem[]
}

export interface AiImportExecutionReport {
  createdCount: number
  updatedCount: number
  providers: AiProviderPublic[]
}

export interface AiModelProbeResult {
  model: string
  ok: boolean
  latencyMs: number
  error?: string | null
}

export const AI_PROVIDER_PRESETS: readonly AiProviderPreset[] = [
  {
    id: 'custom',
    label: '自定义',
    apiType: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    requestFormat: 'chat-completions',
    defaultModels: [],
  },
  {
    id: 'openai',
    label: 'OpenAI',
    apiType: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    requestFormat: 'responses',
    defaultModels: ['gpt-4.1', 'gpt-4.1-mini', 'o4-mini'],
  },
  {
    id: 'anthropic',
    label: 'Anthropic Claude',
    apiType: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    requestFormat: 'chat-completions',
    defaultModels: ['claude-sonnet-4-20250514', 'claude-3-7-sonnet-20250219', 'claude-3-5-haiku-20241022'],
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    apiType: 'openai-compatible',
    baseUrl: 'https://api.deepseek.com/v1',
    requestFormat: 'chat-completions',
    defaultModels: ['deepseek-chat', 'deepseek-reasoner'],
  },
  {
    id: 'ollama',
    label: 'Ollama（本机）',
    apiType: 'openai-compatible',
    baseUrl: 'http://localhost:11434/v1',
    requestFormat: 'chat-completions',
    defaultModels: ['qwen2.5:14b', 'llama3.3', 'deepseek-r1:14b'],
  },
]

export const DEFAULT_AI_BEHAVIOR: AiBehaviorSettings = {
  autoExecRisk: 'low',
  maxSteps: 30,
  maxReferencedNotes: 7,
  activeNoteContext: '60',
  maxTextAttachmentMib: 4,
  sendKey: 'enter',
  redactSecrets: true,
  saveHistory: true,
  activeProviderId: null,
  activeModel: null,
  thinkingLevel: 'default',
}
