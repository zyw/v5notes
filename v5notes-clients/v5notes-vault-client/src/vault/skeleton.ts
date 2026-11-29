import type { VaultJson } from '../models/vault'
import { VAULT_JSON_SCHEMA_VERSION } from '../models/vault'
import welcomeNoteTemplate from './welcome-note.md?raw'

export const V5NOTES_DIR = '.v5notes'
export const VAULT_JSON_REL = `${V5NOTES_DIR}/vault.json`
export const SYNCIGNORE_REL = `${V5NOTES_DIR}/syncignore`
export const APPEARANCE_REL = `${V5NOTES_DIR}/appearance.json`
export const SYNC_STATE_REL = `${V5NOTES_DIR}/sync-state.json`
export const TRASH_DIR_REL = `${V5NOTES_DIR}/trash`
// Extensions are app-level (see extension/appStorage); a vault no longer holds
// plugin or theme packages.
export const WELCOME_NOTE_REL = '欢迎.md'

export const DEFAULT_SYNCIGNORE = `# V5Notes Vault default syncignore (user content only; §6.4 hard table still wins)
.git/
.DS_Store
Thumbs.db
*~
.*.swp
`

export function newLocalId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

export function buildVaultJson(name: string, localVaultId = newLocalId()): VaultJson {
  return {
    schemaVersion: VAULT_JSON_SCHEMA_VERSION,
    localVaultId,
    name,
    createdAt: new Date().toISOString(),
    binding: {
      server: null,
      cloudVaultId: null,
      replicaId: newLocalId(),
      lastCursor: null,
    },
  }
}

export function buildAppearanceJson(): { schemaVersion: 1; theme: string; colorMode: string } {
  return {
    schemaVersion: 1,
    theme: 'default',
    colorMode: 'system',
  }
}

export function buildEmptySyncState(): { schemaVersion: 1; files: Record<string, never> } {
  return { schemaVersion: 1, files: {} }
}

export function buildWelcomeNoteMarkdown(vaultName: string): string {
  return welcomeNoteTemplate.replace(/\{\{vaultName\}\}/g, vaultName)
}
