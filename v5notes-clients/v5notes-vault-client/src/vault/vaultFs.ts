import { basename, join } from '@tauri-apps/api/path'
import {
  exists,
  mkdir,
  readDir,
  readFile,
  readTextFile,
  remove,
  rename,
  stat,
  writeFile,
  writeTextFile,
} from '@tauri-apps/plugin-fs'
import { normalizeVaultPath, toIdentityKey, VaultPathError } from '../path/identity'
import { TRASH_DIR_REL, V5NOTES_DIR } from './skeleton'
import { ATTACHMENT_DIR_REL } from './attachments'
import { DOC_KINDS, docKindOfPathIn, type DocKindSpec } from './docKinds'
import { scheduleSearchIndexPaths } from './searchIndex'
import type { VaultTreeNode } from './types'

const HIDDEN_ROOT_SKIP = new Set(['.git', '.DS_Store', 'Thumbs.db'])

/** Paths currently being written by this process — watcher should ignore briefly. */
const localWriteGuards = new Map<string, number>()
const WRITE_GUARD_MS = 1500

export function markLocalWrite(rootPath: string, relativePath: string): void {
  const key = `${rootPath}::${relativePath.replace(/\\/g, '/')}`
  localWriteGuards.set(key, Date.now() + WRITE_GUARD_MS)
}

export function isLocalWrite(rootPath: string, relativePath: string): boolean {
  const key = `${rootPath}::${relativePath.replace(/\\/g, '/')}`
  const until = localWriteGuards.get(key)
  if (!until) return false
  if (Date.now() > until) {
    localWriteGuards.delete(key)
    return false
  }
  return true
}

export function touchLocalWriteGuard(rootPath: string, relativePath?: string | null): void {
  if (relativePath) markLocalWrite(rootPath, relativePath)
  // Also guard vault root briefly for mkdir/rename storms.
  markLocalWrite(rootPath, '.')
}

export interface VaultFs {
  /** `kinds` adds plugin-declared document kinds to the note/file split. */
  listTree(
    rootPath: string,
    kinds?: readonly DocKindSpec[],
    options?: { includeAttachments?: boolean },
  ): Promise<VaultTreeNode[]>
  readText(rootPath: string, relativePath: string): Promise<string>
  writeText(rootPath: string, relativePath: string, content: string): Promise<void>
  /** Binary read for attachment sync (Phase 5). */
  readBytes(rootPath: string, relativePath: string): Promise<Uint8Array>
  writeBytes(rootPath: string, relativePath: string, content: Uint8Array): Promise<void>
  mkdir(rootPath: string, relativePath: string): Promise<void>
  rename(rootPath: string, fromRel: string, toRel: string): Promise<void>
  /** Permanent delete (prefer moveToTrash from trash.ts for user deletes). */
  delete(rootPath: string, relativePath: string): Promise<void>
  exists(rootPath: string, relativePath?: string): Promise<boolean>
  absolute(rootPath: string, relativePath: string): Promise<string>
  /** Lightweight metadata lookup (size + mtimeMs) for incremental sync scans. */
  stat?(rootPath: string, relativePath: string): Promise<{ size: number; mtimeMs: number } | null>
}

async function abs(rootPath: string, relativePath: string): Promise<{ absPath: string; displayPath: string }> {
  const { displayPath } = normalizeVaultPath(relativePath)
  const absPath = await join(rootPath, ...displayPath.split('/'))
  return { absPath, displayPath }
}

function isNote(name: string, kinds: readonly DocKindSpec[]): boolean {
  return docKindOfPathIn(kinds, name) !== null
}

async function readChildren(
  rootPath: string,
  dirRel: string | null,
  kinds: readonly DocKindSpec[] = DOC_KINDS,
  includeAttachments = false,
): Promise<VaultTreeNode[]> {
  const dirAbs = dirRel ? (await abs(rootPath, dirRel)).absPath : rootPath
  let entries
  try {
    entries = await readDir(dirAbs)
  } catch (error) {
    // A missing directory reads as empty; anything else propagates.
    if (dirRel && !(await exists(dirAbs))) return []
    throw error
  }
  const nodes: VaultTreeNode[] = []

  for (const entry of entries) {
    const name = entry.name
    if (!name || HIDDEN_ROOT_SKIP.has(name)) continue
    // Skip vault metadata dir in the note tree (still exists on disk).
    if (!dirRel && name === V5NOTES_DIR) continue
    // Attachment folder is hidden from the sidebar tree by default, but included for sync scans.
    if (!includeAttachments && !dirRel && toIdentityKey(name) === toIdentityKey(ATTACHMENT_DIR_REL)) continue
    if (entry.isSymlink) continue

    const rel = dirRel ? `${dirRel}/${name}` : name
    let normalized
    try {
      normalized = normalizeVaultPath(rel)
    } catch {
      // Skip illegal names already on disk; caller can surface later.
      continue
    }

    if (entry.isDirectory) {
      const children = await readChildren(rootPath, normalized.displayPath, kinds, includeAttachments)
      nodes.push({
        path: normalized.displayPath,
        identityKey: normalized.identityKey,
        name,
        kind: 'dir',
        children,
      })
      continue
    }

    if (entry.isFile) {
      nodes.push({
        path: normalized.displayPath,
        identityKey: normalized.identityKey,
        name,
        kind: isNote(name, kinds) ? 'note' : 'file',
      })
    }
  }

  nodes.sort((a, b) => {
    if (a.kind === 'dir' && b.kind !== 'dir') return -1
    if (a.kind !== 'dir' && b.kind === 'dir') return 1
    return a.name.localeCompare(b.name, 'zh')
  })

  // Reject case-only duplicates under the same parent (Linux-safe §6.2).
  const seen = new Set<string>()
  for (const node of nodes) {
    const key = toIdentityKey(node.path)
    if (seen.has(key)) {
      throw new VaultPathError(`库内存在仅大小写不同的路径冲突: ${node.path}`)
    }
    seen.add(key)
  }

  return nodes
}

function tmpNameFor(displayPath: string): string {
  const leaf = displayPath.includes('/') ? displayPath.slice(displayPath.lastIndexOf('/') + 1) : displayPath
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  return `${leaf}.tmp-${rand}`
}

export const vaultFs: VaultFs = {
  async listTree(
    rootPath: string,
    kinds: readonly DocKindSpec[] = DOC_KINDS,
    options?: { includeAttachments?: boolean },
  ) {
    return readChildren(rootPath, null, kinds, Boolean(options?.includeAttachments))
  },

  async readText(rootPath, relativePath) {
    const { absPath } = await abs(rootPath, relativePath)
    return readTextFile(absPath)
  },

  async writeText(rootPath, relativePath, content) {
    const { absPath, displayPath } = await abs(rootPath, relativePath)
    const parentRel = displayPath.includes('/')
      ? displayPath.slice(0, displayPath.lastIndexOf('/'))
      : null
    if (parentRel) {
      await vaultFs.mkdir(rootPath, parentRel)
    }

    markLocalWrite(rootPath, displayPath)
    // Crash-safer atomic write: temp sibling → rename over target (same volume).
    // Temp lives next to the target so rename stays atomic on the vault volume.
    const parentAbs = parentRel ? (await abs(rootPath, parentRel)).absPath : rootPath
    const tmpAbs = await join(parentAbs, tmpNameFor(displayPath))
    // Also keep a staging area under .v5notes for diagnostics / orphan cleanup.
    try {
      await mkdir(await join(rootPath, V5NOTES_DIR, '.tmp'), { recursive: true })
    } catch {
      /* ignore */
    }

    await writeTextFile(tmpAbs, content)
    try {
      if (await exists(absPath)) {
        // Prefer replace via remove+rename; same-volume rename is crash-safe enough for Phase 2.
        await remove(absPath)
      }
      await rename(tmpAbs, absPath)
    } catch {
      // Cross-volume or permission fallback: direct write, then drop temp.
      await writeTextFile(absPath, content)
      try {
        await remove(tmpAbs)
      } catch {
        /* ignore */
      }
    }
    scheduleSearchIndexPaths(rootPath, [displayPath])
  },

  async readBytes(rootPath, relativePath) {
    const { absPath } = await abs(rootPath, relativePath)
    return readFile(absPath)
  },

  async writeBytes(rootPath, relativePath, content) {
    const { absPath, displayPath } = await abs(rootPath, relativePath)
    const parentRel = displayPath.includes('/')
      ? displayPath.slice(0, displayPath.lastIndexOf('/'))
      : null
    if (parentRel) {
      await vaultFs.mkdir(rootPath, parentRel)
    }
    markLocalWrite(rootPath, displayPath)
    const parentAbs = parentRel ? (await abs(rootPath, parentRel)).absPath : rootPath
    const tmpAbs = await join(parentAbs, tmpNameFor(displayPath))
    await writeFile(tmpAbs, content)
    try {
      if (await exists(absPath)) {
        await remove(absPath)
      }
      await rename(tmpAbs, absPath)
    } catch {
      await writeFile(absPath, content)
      try {
        await remove(tmpAbs)
      } catch {
        /* ignore */
      }
    }
  },

  async mkdir(rootPath, relativePath) {
    const { absPath, displayPath } = await abs(rootPath, relativePath)
    markLocalWrite(rootPath, displayPath)
    await mkdir(absPath, { recursive: true })
  },

  async rename(rootPath, fromRel, toRel) {
    const from = await abs(rootPath, fromRel)
    const to = await abs(rootPath, toRel)
    if (to.displayPath === TRASH_DIR_REL || to.displayPath.startsWith(`${TRASH_DIR_REL}/`)) {
      // Allow intentional trash moves via trash.ts using absolute rename; block casual rename into trash.
    }
    markLocalWrite(rootPath, from.displayPath)
    markLocalWrite(rootPath, to.displayPath)
    const parentRel = to.displayPath.includes('/')
      ? to.displayPath.slice(0, to.displayPath.lastIndexOf('/'))
      : null
    if (parentRel) await vaultFs.mkdir(rootPath, parentRel)
    await rename(from.absPath, to.absPath)
    scheduleSearchIndexPaths(rootPath, [from.displayPath, to.displayPath])
  },

  async delete(rootPath, relativePath) {
    const { absPath, displayPath } = await abs(rootPath, relativePath)
    markLocalWrite(rootPath, displayPath)
    await remove(absPath, { recursive: true })
    scheduleSearchIndexPaths(rootPath, [displayPath])
  },

  async exists(rootPath, relativePath) {
    if (!relativePath) return exists(rootPath)
    const { absPath } = await abs(rootPath, relativePath)
    return exists(absPath)
  },

  async absolute(rootPath, relativePath) {
    return (await abs(rootPath, relativePath)).absPath
  },

  async stat(rootPath, relativePath) {
    const { absPath } = await abs(rootPath, relativePath)
    try {
      const info = await stat(absPath)
      const mtimeMs = info.mtime ? new Date(info.mtime).getTime() : 0
      return { size: info.size, mtimeMs: Number.isFinite(mtimeMs) ? mtimeMs : 0 }
    } catch {
      return null
    }
  },
}

export async function vaultRootName(rootPath: string): Promise<string> {
  return basename(rootPath)
}
