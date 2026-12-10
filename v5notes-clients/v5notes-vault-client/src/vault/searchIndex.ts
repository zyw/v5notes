/**
 * TypeScript bridge for the local SQLite FTS5 search index (`.v5notes/index.sqlite`).
 * Safely degrades to `null` outside Tauri or if the native index is unavailable.
 */

import { invoke, isTauri } from '@tauri-apps/api/core'
import { DOC_KINDS, type DocKindSpec } from './docKinds'

export interface SyncIndexStats {
  scanned: number
  updated: number
  removed: number
  totalDocs: number
  elapsedMs: number
}

export interface SyncPathsStats {
  updated: number
  removed: number
}

export interface VaultSearchIndexStats {
  docCount: number
  headingCount: number
  attachmentRefCount: number
  dbSizeBytes: number
  lastSyncMs: number | null
  ready: boolean
}

export interface IndexedNoteHit {
  vaultRootPath: string
  path: string
  identityKey: string
  title: string
  ext: string
  snippet: string
  score: number
  matchCount: number
}

export interface IndexedHeadingHit {
  vaultRootPath: string
  path: string
  identityKey: string
  noteTitle: string
  level: number
  text: string
  line: number
  score: number
}

export interface MultiVaultSearchResponse {
  noteHits: IndexedNoteHit[]
  headingHits: IndexedHeadingHit[]
  docCounts: Record<string, number>
  elapsedMs: number
}

export interface MultiVaultSearchQueryArgs {
  rootPaths: string[]
  activeVaultRootPath?: string | null
  terms: string[]
  cleanQuery: string
  extFilter?: string
  inTitle?: boolean
  caseSensitive?: boolean
  limit?: number
  kinds?: readonly DocKindSpec[]
}

export function extensionsFromKinds(kinds: readonly DocKindSpec[] = DOC_KINDS): string[] {
  const seen = new Set<string>()
  for (const kind of kinds) {
    const ext = kind.extension.trim().toLowerCase()
    if (ext) seen.add(ext.startsWith('.') ? ext : `.${ext}`)
  }
  if (!seen.size) seen.add('.md')
  return [...seen]
}

export async function syncVaultSearchIndex(
  rootPath: string,
  kinds: readonly DocKindSpec[] = DOC_KINDS,
): Promise<SyncIndexStats | null> {
  if (!isTauri() || !rootPath) return null
  try {
    return await invoke<SyncIndexStats>('vault_search_sync_index', {
      rootPath,
      extensions: extensionsFromKinds(kinds),
    })
  } catch {
    return null
  }
}

export async function syncVaultSearchPaths(
  rootPath: string,
  relPaths: readonly string[],
  kinds: readonly DocKindSpec[] = DOC_KINDS,
): Promise<SyncPathsStats | null> {
  if (!isTauri() || !rootPath || !relPaths.length) return null
  try {
    return await invoke<SyncPathsStats>('vault_search_sync_paths', {
      rootPath,
      relPaths: [...relPaths],
      extensions: extensionsFromKinds(kinds),
    })
  } catch {
    return null
  }
}

export async function queryVaultSearchIndex(
  args: MultiVaultSearchQueryArgs,
): Promise<MultiVaultSearchResponse | null> {
  if (!isTauri() || !args.rootPaths.length) return null
  try {
    return await invoke<MultiVaultSearchResponse>('vault_search_query', {
      args: {
        rootPaths: args.rootPaths,
        activeVaultRootPath: args.activeVaultRootPath ?? null,
        terms: args.terms,
        cleanQuery: args.cleanQuery,
        extFilter: args.extFilter ?? '',
        inTitle: Boolean(args.inTitle),
        caseSensitive: Boolean(args.caseSensitive),
        limit: args.limit ?? 120,
        extensions: extensionsFromKinds(args.kinds),
      },
    })
  } catch {
    return null
  }
}

export async function getVaultAttachmentRefs(
  rootPath: string,
): Promise<Record<string, string[]> | null> {
  if (!isTauri() || !rootPath) return null
  try {
    return await invoke<Record<string, string[]>>('vault_search_attachment_refs', { rootPath })
  } catch {
    return null
  }
}

export async function rebuildVaultSearchIndex(
  rootPath: string,
  kinds: readonly DocKindSpec[] = DOC_KINDS,
): Promise<SyncIndexStats | null> {
  if (!isTauri() || !rootPath) return null
  try {
    return await invoke<SyncIndexStats>('vault_search_rebuild', {
      rootPath,
      extensions: extensionsFromKinds(kinds),
    })
  } catch {
    return null
  }
}

export async function getVaultSearchIndexStats(
  rootPath: string,
): Promise<VaultSearchIndexStats | null> {
  if (!isTauri() || !rootPath) return null
  try {
    return await invoke<VaultSearchIndexStats>('vault_search_stats', { rootPath })
  } catch {
    return null
  }
}

export async function closeVaultSearchIndex(rootPath: string): Promise<void> {
  if (!isTauri() || !rootPath) return
  try {
    await invoke('vault_search_close', { rootPath })
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------------------
// Debounced incremental path sync queue (coalesces rapid saves / watcher bursts)
// ---------------------------------------------------------------------------

interface PendingBucket {
  paths: Set<string>
  kinds: readonly DocKindSpec[]
  timer: ReturnType<typeof setTimeout> | null
}

const pendingByVault = new Map<string, PendingBucket>()
const INCREMENTAL_DEBOUNCE_MS = 250

export function scheduleSearchIndexPaths(
  rootPath: string,
  relPaths: readonly string[],
  kinds: readonly DocKindSpec[] = DOC_KINDS,
): void {
  if (!isTauri() || !rootPath || !relPaths.length) return
  let bucket = pendingByVault.get(rootPath)
  if (!bucket) {
    bucket = { paths: new Set(), kinds, timer: null }
    pendingByVault.set(rootPath, bucket)
  }
  bucket.kinds = kinds
  for (const rel of relPaths) {
    const clean = rel.replace(/\\/g, '/').replace(/^\/+/, '')
    if (clean && !clean.startsWith('.v5notes/')) {
      bucket.paths.add(clean)
    }
  }
  if (!bucket.paths.size) return
  if (bucket.timer) clearTimeout(bucket.timer)
  bucket.timer = setTimeout(() => {
    const current = pendingByVault.get(rootPath)
    if (!current) return
    const batch = [...current.paths]
    const batchKinds = current.kinds
    pendingByVault.delete(rootPath)
    void syncVaultSearchPaths(rootPath, batch, batchKinds)
  }, INCREMENTAL_DEBOUNCE_MS)
}

/** Flush/clear pending debounce timers (for tests). */
export function clearScheduledSearchIndexPaths(): void {
  for (const bucket of pendingByVault.values()) {
    if (bucket.timer) clearTimeout(bucket.timer)
  }
  pendingByVault.clear()
}
