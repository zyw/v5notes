import { invoke, isTauri } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import {
  DEFAULT_AI_BEHAVIOR,
  type AiBehaviorSettings,
  type AiChatMessage,
  type AiImportExecutionReport,
  type AiModelProbeResult,
  type AiProviderPublic,
  type AiProviderSaveInput,
  type AiThinkingLevel,
  type LocalImportSourceStatus,
  type ParsedImportResult,
} from './types'

const BROWSER_PROVIDERS_KEY = 'v5notes.vault.ai.providers.v1'
const BROWSER_BEHAVIOR_KEY = 'v5notes.vault.ai.behavior.v1'

function readBrowserProviders(): AiProviderPublic[] {
  try {
    const raw = localStorage.getItem(BROWSER_PROVIDERS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return (parsed as AiProviderPublic[]).map(p => ({
      ...p,
      enabled: p.enabled ?? true,
      disabledModels: Array.isArray(p.disabledModels) ? p.disabledModels : [],
    }))
  } catch {
    return []
  }
}

function writeBrowserProviders(list: AiProviderPublic[]): void {
  try {
    localStorage.setItem(BROWSER_PROVIDERS_KEY, JSON.stringify(list))
  } catch {
    /* ignore */
  }
}

export async function listAiProviders(): Promise<AiProviderPublic[]> {
  if (!isTauri()) return readBrowserProviders()
  return invoke<AiProviderPublic[]>('ai_provider_list')
}

export async function saveAiProvider(input: AiProviderSaveInput): Promise<AiProviderPublic> {
  if (!isTauri()) {
    const list = readBrowserProviders()
    const now = new Date().toISOString()
    const id = input.id?.trim() || `prov_${Math.random().toString(16).slice(2, 14)}`
    const idx = list.findIndex(p => p.id === id)
    const saved: AiProviderPublic = {
      id,
      preset: input.preset,
      name: input.name.trim(),
      apiType: input.apiType,
      baseUrl: input.baseUrl.trim().replace(/\/+$/, ''),
      modelsUrl: input.modelsUrl?.trim() || null,
      proxyUrl: input.proxyUrl?.trim() || null,
      requestFormat: input.requestFormat,
      enabled: input.enabled ?? (idx >= 0 ? list[idx].enabled : true),
      models: input.models?.length ? input.models : idx >= 0 ? list[idx].models : [],
      disabledModels: input.disabledModels ?? (idx >= 0 ? list[idx].disabledModels : []),
      modelThinking: input.modelThinking ?? (idx >= 0 ? list[idx].modelThinking : {}),
      defaultModel: input.defaultModel !== undefined ? input.defaultModel : idx >= 0 ? list[idx].defaultModel : null,
      hasApiKey: Boolean(input.apiKey?.trim()) || (idx >= 0 ? list[idx].hasApiKey : false),
      createdAt: idx >= 0 ? list[idx].createdAt : now,
      updatedAt: now,
    }
    if (idx >= 0) list[idx] = saved
    else list.push(saved)
    writeBrowserProviders(list)
    return saved
  }
  return invoke<AiProviderPublic>('ai_provider_save', { input })
}

export async function deleteAiProvider(id: string): Promise<void> {
  if (!isTauri()) {
    writeBrowserProviders(readBrowserProviders().filter(p => p.id !== id))
    return
  }
  await invoke('ai_provider_delete', { id })
}

export async function importAiProvidersJson(rawJson: string): Promise<AiImportExecutionReport> {
  if (!isTauri()) {
    const parsed = JSON.parse(rawJson) as AiProviderSaveInput[]
    const existing = readBrowserProviders()
    let createdCount = 0
    let updatedCount = 0
    const out: AiProviderPublic[] = []
    for (const item of parsed) {
      const normName = item.name.trim().toLowerCase()
      const normUrl = item.baseUrl.trim().replace(/\/+$/, '').toLowerCase()
      const matched = existing.find(
        p =>
          p.apiType === item.apiType &&
          p.baseUrl.trim().replace(/\/+$/, '').toLowerCase() === normUrl &&
          p.name.trim().toLowerCase() === normName,
      )
      if (matched) {
        updatedCount += 1
        out.push(await saveAiProvider({ ...item, id: matched.id }))
      } else {
        createdCount += 1
        out.push(await saveAiProvider(item))
      }
    }
    return { createdCount, updatedCount, providers: out }
  }
  return invoke<AiImportExecutionReport>('ai_provider_import_json', { rawJson })
}

export async function probeLocalAiSources(): Promise<LocalImportSourceStatus[]> {
  if (!isTauri()) {
    return [
      {
        id: 'magpie',
        label: 'magpie',
        found: false,
        totalCount: 0,
        importableCount: 0,
        sourcePath: null,
        providers: [],
        skipped: [],
      },
      {
        id: 'cc-switch',
        label: 'cc-switch',
        found: false,
        totalCount: 0,
        importableCount: 0,
        sourcePath: null,
        providers: [],
        skipped: [],
      },
    ]
  }
  return invoke<LocalImportSourceStatus[]>('ai_provider_probe_local')
}

export async function parseAiImportFile(path: string): Promise<ParsedImportResult> {
  if (!isTauri()) {
    return { totalCount: 0, importableCount: 0, providers: [], skipped: [] }
  }
  return invoke<ParsedImportResult>('ai_provider_parse_file', { path })
}

export async function fetchAiProviderModels(id: string): Promise<string[]> {
  if (!isTauri()) {
    const provider = readBrowserProviders().find(p => p.id === id)
    return provider?.models ?? []
  }
  return invoke<string[]>('ai_provider_fetch_models', { id })
}

export async function probeAiProviderModels(id: string): Promise<AiModelProbeResult[]> {
  if (!isTauri()) return []
  return invoke<AiModelProbeResult[]>('ai_provider_probe_models', { id })
}

export async function probeAiProviderModel(
  id: string,
  model: string,
): Promise<AiModelProbeResult> {
  if (!isTauri()) {
    return { model, ok: true, latencyMs: 120, error: null }
  }
  return invoke<AiModelProbeResult>('ai_provider_probe_model', { id, model })
}

export async function getAiBehaviorSettings(): Promise<AiBehaviorSettings> {
  if (!isTauri()) {
    try {
      const raw = localStorage.getItem(BROWSER_BEHAVIOR_KEY)
      if (!raw) return { ...DEFAULT_AI_BEHAVIOR }
      return { ...DEFAULT_AI_BEHAVIOR, ...(JSON.parse(raw) as Partial<AiBehaviorSettings>) }
    } catch {
      return { ...DEFAULT_AI_BEHAVIOR }
    }
  }
  return invoke<AiBehaviorSettings>('ai_behavior_get')
}

export async function saveAiBehaviorSettings(
  settings: AiBehaviorSettings,
): Promise<AiBehaviorSettings> {
  if (!isTauri()) {
    try {
      localStorage.setItem(BROWSER_BEHAVIOR_KEY, JSON.stringify(settings))
    } catch {
      /* ignore */
    }
    return settings
  }
  return invoke<AiBehaviorSettings>('ai_behavior_save', { settings })
}

export interface AiStreamOptions {
  providerId: string
  model: string
  messages: AiChatMessage[]
  systemPrompt?: string
  temperature?: number
  maxTokens?: number
  thinkingLevel?: AiThinkingLevel
  onDelta?: (delta: string) => void
  onThinkingDelta?: (delta: string) => void
}

export interface AiStreamResult {
  text: string
  thinking: string
}

export interface AiStreamController {
  requestId: string
  promise: Promise<AiStreamResult>
  cancel: () => Promise<void>
}

export function startAiChatStream(options: AiStreamOptions): AiStreamController {
  const requestId = `req_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`

  if (!isTauri()) {
    return {
      requestId,
      promise: Promise.reject(new Error('桌面端 Tauri 运行环境才支持调用真实 AI 接口')),
      cancel: async () => {},
    }
  }

  let finished = false
  const unlisteners: UnlistenFn[] = []

  const cleanup = () => {
    for (const unlisten of unlisteners.splice(0)) {
      try {
        unlisten()
      } catch {
        /* ignore */
      }
    }
  }

  const promise = new Promise<AiStreamResult>((resolve, reject) => {
    void (async () => {
      try {
        const uThinking = await listen<{ requestId: string; delta: string }>('ai-chat-thinking-chunk', event => {
          if (event.payload.requestId !== requestId || finished) return
          options.onThinkingDelta?.(event.payload.delta)
        })
        const uChunk = await listen<{ requestId: string; delta: string }>('ai-chat-chunk', event => {
          if (event.payload.requestId !== requestId || finished) return
          options.onDelta?.(event.payload.delta)
        })
        const uDone = await listen<{ requestId: string; fullText: string; fullThinking?: string }>('ai-chat-done', event => {
          if (event.payload.requestId !== requestId || finished) return
          finished = true
          cleanup()
          resolve({
            text: event.payload.fullText ?? '',
            thinking: event.payload.fullThinking ?? '',
          })
        })
        const uErr = await listen<{ requestId: string; error: string }>('ai-chat-error', event => {
          if (event.payload.requestId !== requestId || finished) return
          finished = true
          cleanup()
          reject(new Error(event.payload.error || 'AI 生成失败'))
        })
        unlisteners.push(uThinking, uChunk, uDone, uErr)

        await invoke('ai_chat_stream_start', {
          req: {
            requestId,
            providerId: options.providerId,
            model: options.model,
            messages: options.messages,
            systemPrompt: options.systemPrompt ?? null,
            temperature: options.temperature ?? null,
            maxTokens: options.maxTokens ?? null,
            thinkingLevel: options.thinkingLevel ?? 'default',
          },
        })
      } catch (error) {
        if (!finished) {
          finished = true
          cleanup()
          reject(error instanceof Error ? error : new Error(String(error)))
        }
      }
    })()
  })

  return {
    requestId,
    promise,
    cancel: async () => {
      if (finished) return
      try {
        await invoke('ai_chat_stream_cancel', { requestId })
      } catch {
        /* ignore */
      }
    },
  }
}
