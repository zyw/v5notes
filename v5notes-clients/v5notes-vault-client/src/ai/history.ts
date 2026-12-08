import type { AiStoredMessage } from './types'

const HISTORY_PREFIX = 'v5notes.vault.ai.history.v1.'
const MAX_MESSAGES_PER_VAULT = 80

function storageKey(vaultId: string): string {
  return `${HISTORY_PREFIX}${vaultId || 'default'}`
}

export function loadAiHistory(vaultId: string): AiStoredMessage[] {
  try {
    if (typeof localStorage === 'undefined') return []
    const raw = localStorage.getItem(storageKey(vaultId))
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed as AiStoredMessage[]
  } catch {
    return []
  }
}

export function saveAiHistory(vaultId: string, messages: AiStoredMessage[], enabled: boolean): void {
  if (!enabled) return
  try {
    if (typeof localStorage === 'undefined') return
    const trimmed = messages.slice(-MAX_MESSAGES_PER_VAULT).map(msg =>
      msg.attachments?.length
        ? {
            ...msg,
            attachments: msg.attachments.map(({ previewUrl: _omit, ...rest }) => rest),
          }
        : msg,
    )
    localStorage.setItem(storageKey(vaultId), JSON.stringify(trimmed))
  } catch {
    /* ignore storage quota errors */
  }
}

export function clearVaultAiHistory(vaultId: string): void {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.removeItem(storageKey(vaultId))
  } catch {
    /* ignore */
  }
}

export function clearAllAiHistory(): number {
  let removed = 0
  try {
    if (typeof localStorage === 'undefined') return 0
    const keys: string[] = []
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i)
      if (key && key.startsWith(HISTORY_PREFIX)) {
        keys.push(key)
      }
    }
    for (const key of keys) {
      localStorage.removeItem(key)
      removed += 1
    }
  } catch {
    /* ignore */
  }
  return removed
}
