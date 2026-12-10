import { isTauri } from '@tauri-apps/api/core'
import { disambiguateVaultPaths } from '../appearance/vaultBadge'
import { resolveVaultColor } from '../appearance/vaultColors'
import { toIdentityKey } from '../path/identity'
import {
  attachmentRelFromImageUrl,
  listVaultAttachments,
  type AttachmentKind,
  type VaultAttachment,
} from './attachments'
import { DOC_KINDS, displayNameOfIn, docKindOfPathIn, type DocKindSpec } from './docKinds'
import {
  getVaultAttachmentRefs,
  syncVaultSearchIndex,
  type MultiVaultSearchResponse,
} from './searchIndex'
import { listTrash, type TrashEntry } from './trash'
import type { VaultRegistryEntry, VaultTreeNode } from './types'
import { vaultFs } from './vaultFs'

export type GlobalSearchItemType =
  | 'note'
  | 'heading'
  | 'dir'
  | 'attachment'
  | 'vault'
  | 'trash'
  | 'action'

export type GlobalSearchTab = 'all' | GlobalSearchItemType

export type GlobalSearchScope = 'all' | 'current' | string

export interface ParsedGlobalQuery {
  commandPrefix: boolean
  vaultFilter: string
  extFilter: string
  inTitle: boolean
  isTrash: boolean
  terms: string[]
  cleanQuery: string
}

export interface HighlightPart {
  text: string
  mark: boolean
}

export interface MarkdownHeading {
  level: number
  text: string
  line: number
}

export interface SnapshotNoteItem {
  path: string
  identityKey: string
  title: string
  ext: string
  parentPath: string
  body: string
  headings: MarkdownHeading[]
}

export interface SnapshotDirItem {
  path: string
  identityKey: string
  name: string
  noteCount: number
  childrenPreview: Array<{
    name: string
    path: string
    kind: 'dir' | 'note' | 'file'
    ext?: string
  }>
}

export interface SnapshotAttachmentItem {
  rel: string
  name: string
  ext: string
  kind: AttachmentKind
  sizeBytes: number
  modifiedAt: number | null
  referencedBy: string[]
}

export interface SnapshotTrashItem {
  entry: TrashEntry
  title: string
  ext: string
  contentPreview: string
}

export interface VaultSearchSnapshot {
  rootPath: string
  name: string
  openedAt: string
  pinned: boolean
  missing: boolean
  syncLabel?: string
  indexed?: boolean
  indexedNoteCount?: number
  notes: SnapshotNoteItem[]
  dirs: SnapshotDirItem[]
  attachments: SnapshotAttachmentItem[]
  trashLoaded: boolean
  trash: SnapshotTrashItem[]
}

export interface GlobalSearchActionItem {
  id: string
  subType: 'command' | 'setting'
  title: string
  subtitle: string
  keywords: string
  shortcut?: string
  settingsScope?: 'global' | 'vault'
  sectionId?: string
  run: () => void | Promise<void>
}

export interface GlobalSearchHit {
  id: string
  type: GlobalSearchItemType
  title: string
  path: string
  snippet: string
  score: number
  matchCount: number
  color: string
  ext?: string
  vaultRootPath?: string
  vaultName?: string
  vaultLabel?: string
  vaultMissing?: boolean
  notePath?: string
  noteIdentityKey?: string
  noteBody?: string
  headingLevel?: number
  headingText?: string
  dirPath?: string
  dirChildren?: SnapshotDirItem['childrenPreview']
  attachmentRel?: string
  attachmentKind?: AttachmentKind
  attachmentSizeBytes?: number
  attachmentModifiedAt?: number | null
  attachmentRefs?: string[]
  vaultNoteCount?: number
  vaultAttachmentCount?: number
  vaultSyncLabel?: string
  vaultRecentNotes?: Array<{ name: string; path: string; ext: string }>
  trashEntry?: TrashEntry
  trashPreview?: string
  action?: GlobalSearchActionItem
}

export interface GlobalSearchOptions {
  query: string
  scope: GlobalSearchScope
  tab: GlobalSearchTab
  activeVaultRootPath: string | null
  caseSensitive: boolean
  titleOnly: boolean
  includeTrash: boolean
  actions: readonly GlobalSearchActionItem[]
  limit?: number
}

export interface GlobalSearchOutcome {
  hasQuery: boolean
  parsed: ParsedGlobalQuery
  allHits: GlobalSearchHit[]
  visibleHits: GlobalSearchHit[]
  counts: Partial<Record<GlobalSearchTab, number>>
  effectiveTab: GlobalSearchTab
  skippedMissingVaults: VaultSearchSnapshot[]
  availableVaultCount: number
}

export const GLOBAL_SEARCH_RECENT_KEY = 'v5notes.vault.globalSearch.recent.v1'
const MAX_RECENT_QUERIES = 6

export function loadRecentSearchQueries(): string[] {
  try {
    if (typeof localStorage === 'undefined') return []
    const raw = localStorage.getItem(GLOBAL_SEARCH_RECENT_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .slice(0, MAX_RECENT_QUERIES)
  } catch {
    return []
  }
}

export function rememberSearchQuery(query: string): string[] {
  const clean = query.trim()
  const existing = loadRecentSearchQueries()
  if (!clean) return existing
  const next = [clean, ...existing.filter(item => item !== clean)].slice(0, MAX_RECENT_QUERIES)
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(GLOBAL_SEARCH_RECENT_KEY, JSON.stringify(next))
    }
  } catch {
    /* ignore storage failures */
  }
  return next
}

export function removeRecentSearchQuery(query: string): string[] {
  const next = loadRecentSearchQueries().filter(item => item !== query)
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(GLOBAL_SEARCH_RECENT_KEY, JSON.stringify(next))
    }
  } catch {
    /* ignore storage failures */
  }
  return next
}

export function parseGlobalQuery(raw: string): ParsedGlobalQuery {
  const trimmed = raw.trim()
  const result: ParsedGlobalQuery = {
    commandPrefix: false,
    vaultFilter: '',
    extFilter: '',
    inTitle: false,
    isTrash: false,
    terms: [],
    cleanQuery: '',
  }
  if (!trimmed) return result

  let rest = trimmed
  if (rest.startsWith('>')) {
    result.commandPrefix = true
    rest = rest.slice(1).trim()
  }

  for (const part of rest.split(/\s+/).filter(Boolean)) {
    const lower = part.toLowerCase()
    if (lower.startsWith('vault:') && part.length > 6) {
      result.vaultFilter = part.slice(6).toLowerCase()
    } else if (lower.startsWith('ext:') && part.length > 4) {
      const ext = lower.slice(4)
      result.extFilter = ext.startsWith('.') ? ext : `.${ext}`
    } else if (lower === 'in:title') {
      result.inTitle = true
    } else if (lower === 'is:trash') {
      result.isTrash = true
    } else {
      result.terms.push(part)
    }
  }

  result.cleanQuery = result.terms.join(' ')
  return result
}

export function extractMarkdownHeadings(body: string): MarkdownHeading[] {
  const headings: MarkdownHeading[] = []
  const lines = body.split(/\r?\n/)
  let fenceChar: string | null = null

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const trimmed = lines[lineIndex].trim()
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/)
    if (fenceMatch) {
      const marker = fenceMatch[1][0]
      if (!fenceChar) fenceChar = marker
      else if (fenceChar === marker) fenceChar = null
      continue
    }
    if (fenceChar) continue

    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+?)\s*#*$/)
    if (headingMatch) {
      headings.push({
        level: headingMatch[1].length,
        text: headingMatch[2].trim(),
        line: lineIndex + 1,
      })
    }
  }
  return headings
}

const ATTACHMENT_REF_RE =
  /(?:src\s*=\s*"((?:attachments|附件)\/[^"]+)"|src\s*=\s*'((?:attachments|附件)\/[^']+)'|!\[[^\]]*\]\(([^)\s]+)|(?:^|[\s(])((?:attachments|附件)\/[^\s"')>]+))/gm

export function extractAttachmentReferences(body: string): string[] {
  const refs = new Set<string>()
  ATTACHMENT_REF_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = ATTACHMENT_REF_RE.exec(body)) !== null) {
    const raw = match[1] ?? match[2] ?? match[3] ?? match[4]
    if (!raw) continue
    const rel = attachmentRelFromImageUrl(raw)
    if (rel) refs.add(rel)
  }
  return [...refs]
}

function escapeRegExp(source: string): string {
  return source.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function buildHighlightParts(
  text: string,
  terms: readonly string[],
  caseSensitive = false,
): HighlightPart[] {
  if (!text) return []
  const cleanTerms = terms.map(term => term.trim()).filter(Boolean)
  if (!cleanTerms.length) return [{ text, mark: false }]

  const pattern = new RegExp(`(${cleanTerms.map(escapeRegExp).join('|')})`, caseSensitive ? 'g' : 'gi')
  const parts: HighlightPart[] = []
  let lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = pattern.exec(text)) !== null) {
    if (match[0].length === 0) {
      pattern.lastIndex += 1
      continue
    }
    if (match.index > lastIndex) {
      parts.push({ text: text.slice(lastIndex, match.index), mark: false })
    }
    parts.push({ text: match[0], mark: true })
    lastIndex = match.index + match[0].length
  }
  if (lastIndex < text.length) {
    parts.push({ text: text.slice(lastIndex), mark: false })
  }
  return parts
}

function matchesAllTerms(haystack: string, terms: readonly string[], caseSensitive: boolean): boolean {
  if (!terms.length) return true
  const normalized = caseSensitive ? haystack : haystack.toLowerCase()
  return terms.every(term => normalized.includes(caseSensitive ? term : term.toLowerCase()))
}

function countTermMatches(text: string, terms: readonly string[], caseSensitive: boolean): number {
  if (!text || !terms.length) return 0
  const pattern = new RegExp(terms.map(escapeRegExp).join('|'), caseSensitive ? 'g' : 'gi')
  return (text.match(pattern) ?? []).length
}

function createSnippet(body: string, terms: readonly string[], caseSensitive: boolean): string {
  const flat = body.replace(/\s+/g, ' ').trim()
  if (!flat) return ''
  if (!terms.length) return flat.slice(0, 100)

  const target = caseSensitive ? flat : flat.toLowerCase()
  let firstIndex = -1
  for (const term of terms) {
    const needle = caseSensitive ? term : term.toLowerCase()
    const index = target.indexOf(needle)
    if (index >= 0 && (firstIndex === -1 || index < firstIndex)) {
      firstIndex = index
    }
  }
  if (firstIndex < 0) return flat.slice(0, 100)
  const start = Math.max(0, firstIndex - 26)
  const end = Math.min(flat.length, firstIndex + 82)
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`
}

export function formatAttachmentSize(sizeBytes: number): string {
  if (sizeBytes < 1024) return `${sizeBytes} B`
  if (sizeBytes < 1024 * 1024) return `${Math.max(1, Math.round(sizeBytes / 1024))} KB`
  return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`
}

function extensionOfName(name: string): string {
  const dotIndex = name.lastIndexOf('.')
  return dotIndex > 0 ? name.slice(dotIndex).toLowerCase() : ''
}

function parentPathOf(path: string): string {
  const slashIndex = path.lastIndexOf('/')
  return slashIndex > 0 ? path.slice(0, slashIndex) : ''
}

function countTreeNotes(nodes: readonly VaultTreeNode[] | undefined): number {
  if (!nodes?.length) return 0
  let total = 0
  for (const node of nodes) {
    if (node.kind === 'note') total += 1
    else if (node.kind === 'dir') total += countTreeNotes(node.children)
  }
  return total
}

function collectTreeNodes(
  nodes: readonly VaultTreeNode[],
  kinds: readonly DocKindSpec[],
  dirsOut: SnapshotDirItem[],
  noteNodesOut: VaultTreeNode[],
): void {
  for (const node of nodes) {
    if (node.kind === 'dir') {
      dirsOut.push({
        path: node.path,
        identityKey: node.identityKey || toIdentityKey(node.path),
        name: node.name,
        noteCount: countTreeNotes(node.children),
        childrenPreview: (node.children ?? []).slice(0, 12).map(child => ({
          name: child.kind === 'note' ? displayNameOfIn(kinds, child.path) : child.name,
          path: child.path,
          kind: child.kind,
          ext:
            child.kind === 'note'
              ? (docKindOfPathIn(kinds, child.path)?.extension ?? extensionOfName(child.name))
              : undefined,
        })),
      })
      if (node.children?.length) {
        collectTreeNodes(node.children, kinds, dirsOut, noteNodesOut)
      }
    } else if (node.kind === 'note') {
      noteNodesOut.push(node)
    }
  }
}

async function mapWithConcurrency<TInput, TOutput>(
  items: readonly TInput[],
  concurrency: number,
  mapper: (item: TInput) => Promise<TOutput>,
): Promise<TOutput[]> {
  const results = new Array<TOutput>(items.length)
  let cursor = 0
  const workerCount = Math.min(concurrency, items.length)
  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      results[index] = await mapper(items[index])
    }
  })
  await Promise.all(workers)
  return results
}

export async function buildVaultSnapshot(
  entry: VaultRegistryEntry,
  options: {
    kinds?: readonly DocKindSpec[]
    missing?: boolean
    syncLabel?: string
  } = {},
): Promise<VaultSearchSnapshot> {
  const kinds = options.kinds ?? DOC_KINDS
  if (options.missing || !isTauri()) {
    return {
      rootPath: entry.rootPath,
      name: entry.name,
      openedAt: entry.openedAt,
      pinned: entry.pinned === true,
      missing: Boolean(options.missing),
      syncLabel: options.syncLabel,
      notes: [],
      dirs: [],
      attachments: [],
      trashLoaded: false,
      trash: [],
    }
  }

  let tree: VaultTreeNode[] = []
  try {
    tree = await vaultFs.listTree(entry.rootPath, kinds)
  } catch {
    return {
      rootPath: entry.rootPath,
      name: entry.name,
      openedAt: entry.openedAt,
      pinned: entry.pinned === true,
      missing: true,
      syncLabel: options.syncLabel,
      notes: [],
      dirs: [],
      attachments: [],
      trashLoaded: false,
      trash: [],
    }
  }

  const dirs: SnapshotDirItem[] = []
  const noteNodes: VaultTreeNode[] = []
  collectTreeNodes(tree, kinds, dirs, noteNodes)

  const syncStats = await syncVaultSearchIndex(entry.rootPath, kinds)
  const indexed = syncStats !== null

  const refMap = new Map<string, Set<string>>()
  let readResults: SnapshotNoteItem[] = []

  if (indexed) {
    const [indexRefs, previewNotes] = await Promise.all([
      getVaultAttachmentRefs(entry.rootPath),
      mapWithConcurrency(noteNodes.slice(0, 5), 5, async node => {
        let body = ''
        try {
          body = await vaultFs.readText(entry.rootPath, node.path)
        } catch {
          body = ''
        }
        const kindSpec = docKindOfPathIn(kinds, node.path)
        const ext = kindSpec?.extension ?? extensionOfName(node.name)
        const title = displayNameOfIn(kinds, node.path)
        return {
          path: node.path,
          identityKey: node.identityKey || toIdentityKey(node.path),
          title,
          ext,
          parentPath: parentPathOf(node.path),
          body,
          headings: [],
        } satisfies SnapshotNoteItem
      }),
    ])
    if (indexRefs) {
      for (const [rel, paths] of Object.entries(indexRefs)) {
        refMap.set(rel, new Set(paths))
      }
    }
    readResults = previewNotes
  } else {
    readResults = await mapWithConcurrency(noteNodes, 16, async node => {
      let body = ''
      try {
        body = await vaultFs.readText(entry.rootPath, node.path)
      } catch {
        body = ''
      }
      const kindSpec = docKindOfPathIn(kinds, node.path)
      const ext = kindSpec?.extension ?? extensionOfName(node.name)
      const title = displayNameOfIn(kinds, node.path)
      const headings = ext === '.md' ? extractMarkdownHeadings(body) : []
      for (const rel of extractAttachmentReferences(body)) {
        let bucket = refMap.get(rel)
        if (!bucket) {
          bucket = new Set<string>()
          refMap.set(rel, bucket)
        }
        bucket.add(node.path)
      }
      return {
        path: node.path,
        identityKey: node.identityKey || toIdentityKey(node.path),
        title,
        ext,
        parentPath: parentPathOf(node.path),
        body,
        headings,
      } satisfies SnapshotNoteItem
    })
  }

  const [images, videos, audios] = await Promise.all([
    listVaultAttachments(entry.rootPath, 'image').catch(() => [] as VaultAttachment[]),
    listVaultAttachments(entry.rootPath, 'video').catch(() => [] as VaultAttachment[]),
    listVaultAttachments(entry.rootPath, 'audio').catch(() => [] as VaultAttachment[]),
  ])

  const attachments: SnapshotAttachmentItem[] = [
    ...images.map(item => ({ ...item, kind: 'image' as const })),
    ...videos.map(item => ({ ...item, kind: 'video' as const })),
    ...audios.map(item => ({ ...item, kind: 'audio' as const })),
  ].map(item => ({
    rel: item.rel,
    name: item.name,
    ext: extensionOfName(item.name),
    kind: item.kind,
    sizeBytes: item.sizeBytes,
    modifiedAt: item.modifiedAt,
    referencedBy: [...(refMap.get(item.rel) ?? [])],
  }))

  return {
    rootPath: entry.rootPath,
    name: entry.name,
    openedAt: entry.openedAt,
    pinned: entry.pinned === true,
    missing: false,
    syncLabel: options.syncLabel,
    indexed,
    indexedNoteCount: indexed ? syncStats.totalDocs : undefined,
    notes: readResults,
    dirs,
    attachments,
    trashLoaded: false,
    trash: [],
  }
}

export async function hydrateVaultTrash(
  snapshot: VaultSearchSnapshot,
  kinds: readonly DocKindSpec[] = DOC_KINDS,
): Promise<VaultSearchSnapshot> {
  if (snapshot.trashLoaded || snapshot.missing || !isTauri()) return snapshot
  let entries: TrashEntry[] = []
  try {
    entries = await listTrash(snapshot.rootPath, kinds)
  } catch {
    entries = []
  }

  const items = await mapWithConcurrency(entries, 8, async entry => {
    let contentPreview = ''
    if (entry.kind === 'note') {
      try {
        contentPreview = (await vaultFs.readText(snapshot.rootPath, entry.trashRel)).slice(0, 1200)
      } catch {
        contentPreview = ''
      }
    }
    return {
      entry,
      title: entry.kind === 'note' ? displayNameOfIn(kinds, entry.originalPath) : entry.name,
      ext:
        entry.kind === 'note'
          ? (docKindOfPathIn(kinds, entry.originalPath)?.extension ?? extensionOfName(entry.name))
          : '',
      contentPreview,
    } satisfies SnapshotTrashItem
  })

  snapshot.trash = items
  snapshot.trashLoaded = true
  return snapshot
}

export function searchGlobalSnapshots(
  snapshots: readonly VaultSearchSnapshot[],
  options: GlobalSearchOptions,
): GlobalSearchOutcome {
  const parsed = parseGlobalQuery(options.query)
  const titleOnly = options.titleOnly || parsed.inTitle
  const includeTrash = options.includeTrash || parsed.isTrash
  const caseSensitive = options.caseSensitive
  const hasQuery = Boolean(options.query.trim())
  const limit = options.limit ?? 120

  const disambiguated = disambiguateVaultPaths(
    snapshots.map(item => ({ rootPath: item.rootPath, name: item.name })),
  )

  let scopedSnapshots = [...snapshots]
  if (options.scope === 'current' && options.activeVaultRootPath) {
    scopedSnapshots = scopedSnapshots.filter(item => item.rootPath === options.activeVaultRootPath)
  } else if (options.scope !== 'all' && options.scope !== 'current') {
    scopedSnapshots = scopedSnapshots.filter(item => item.rootPath === options.scope)
  }

  if (parsed.vaultFilter) {
    scopedSnapshots = scopedSnapshots.filter(
      item =>
        item.name.toLowerCase().includes(parsed.vaultFilter) ||
        item.rootPath.toLowerCase().includes(parsed.vaultFilter),
    )
  }

  const skippedMissingVaults = scopedSnapshots.filter(item => item.missing)
  const availableSnapshots = scopedSnapshots.filter(item => !item.missing)

  if (!hasQuery) {
    const recentNotes: GlobalSearchHit[] = []
    for (const vault of availableSnapshots) {
      const vaultColor = resolveVaultColor(vault.rootPath).color
      const disambig = disambiguated.get(vault.rootPath)
      const vaultLabel = disambig ? `${vault.name} · ${disambig}` : vault.name
      for (const note of vault.notes.slice(0, 3)) {
        recentNotes.push({
          id: `recent:${vault.rootPath}:${note.identityKey}`,
          type: 'note',
          title: note.title,
          path: note.path,
          snippet: createSnippet(note.body, [], false),
          score: vault.rootPath === options.activeVaultRootPath ? 20 : 10,
          matchCount: 0,
          color: vaultColor,
          ext: note.ext,
          vaultRootPath: vault.rootPath,
          vaultName: vault.name,
          vaultLabel,
          notePath: note.path,
          noteIdentityKey: note.identityKey,
          noteBody: note.body,
        })
      }
    }
    recentNotes.sort((left, right) => right.score - left.score)
    const zeroItems = recentNotes.slice(0, 8)
    return {
      hasQuery: false,
      parsed,
      allHits: zeroItems,
      visibleHits: zeroItems,
      counts: {},
      effectiveTab: options.tab,
      skippedMissingVaults,
      availableVaultCount: availableSnapshots.length,
    }
  }

  const hits: GlobalSearchHit[] = []
  const terms = parsed.terms
  const primaryTerm = parsed.cleanQuery
  const primaryNorm = caseSensitive ? primaryTerm : primaryTerm.toLowerCase()

  if (!parsed.commandPrefix) {
    if (!parsed.extFilter && !parsed.isTrash) {
      for (const vault of scopedSnapshots) {
        const syncText = vault.syncLabel ?? '本地'
        const statusText = vault.missing ? '失效 路径不存在' : ''
        const haystack = `${vault.name} ${vault.rootPath} ${syncText} ${statusText}`
        if (!matchesAllTerms(haystack, terms, caseSensitive)) continue

        const nameNorm = caseSensitive ? vault.name : vault.name.toLowerCase()
        let score = 45
        if (primaryNorm && nameNorm === primaryNorm) score = 115
        else if (primaryNorm && nameNorm.startsWith(primaryNorm)) score = 85
        if (vault.rootPath === options.activeVaultRootPath) score += 4

        const vaultColor = resolveVaultColor(vault.rootPath).color
        const disambig = disambiguated.get(vault.rootPath)
        const noteCount = vault.indexed ? (vault.indexedNoteCount ?? vault.notes.length) : vault.notes.length
        hits.push({
          id: `vault:${vault.rootPath}`,
          type: 'vault',
          title: vault.name,
          path: disambig || vault.rootPath,
          snippet: vault.missing
            ? '路径不存在 · 点击前往处理'
            : `${noteCount} 篇笔记 · ${vault.attachments.length} 个附件`,
          score,
          matchCount: 0,
          color: vaultColor,
          vaultRootPath: vault.rootPath,
          vaultName: vault.name,
          vaultLabel: disambig || vault.rootPath,
          vaultMissing: vault.missing,
          vaultNoteCount: noteCount,
          vaultAttachmentCount: vault.attachments.length,
          vaultSyncLabel: vault.syncLabel,
          vaultRecentNotes: vault.notes.slice(0, 5).map(note => ({
            name: note.title,
            path: note.path,
            ext: note.ext,
          })),
        })
      }
    }

    for (const vault of availableSnapshots) {
      const vaultColor = resolveVaultColor(vault.rootPath).color
      const disambig = disambiguated.get(vault.rootPath)
      const vaultLabel = disambig ? `${vault.name} · ${disambig}` : vault.name
      const activeBoost = vault.rootPath === options.activeVaultRootPath ? 5 : 0

      if (!parsed.isTrash) {
        const scanNotes = vault.indexed ? [] : vault.notes
        for (const note of scanNotes) {
          if (parsed.extFilter && note.ext.toLowerCase() !== parsed.extFilter) continue
          const titleHaystack = `${note.title} ${note.path}`
          const titleMatched = matchesAllTerms(titleHaystack, terms, caseSensitive)
          const fullMatched = titleOnly
            ? titleMatched
            : matchesAllTerms(`${titleHaystack}\n${note.body}`, terms, caseSensitive)
          if (!fullMatched) continue

          const titleNorm = caseSensitive ? note.title : note.title.toLowerCase()
          let score = 0
          if (primaryNorm && titleNorm === primaryNorm) score += 100
          else if (primaryNorm && titleNorm.startsWith(primaryNorm)) score += 65
          else if (primaryNorm && titleNorm.includes(primaryNorm)) score += 45
          if (titleMatched) score += 18
          const bodyMatches = titleOnly ? 0 : countTermMatches(note.body, terms, caseSensitive)
          if (bodyMatches > 0) score += 22 + Math.min(12, bodyMatches * 2)
          score += activeBoost

          hits.push({
            id: `note:${vault.rootPath}:${note.identityKey}`,
            type: 'note',
            title: note.title,
            path: note.path,
            snippet: createSnippet(note.body, terms, caseSensitive),
            score,
            matchCount: countTermMatches(`${note.title}\n${note.body}`, terms, caseSensitive),
            color: vaultColor,
            ext: note.ext,
            vaultRootPath: vault.rootPath,
            vaultName: vault.name,
            vaultLabel,
            notePath: note.path,
            noteIdentityKey: note.identityKey,
            noteBody: note.body,
          })

          if (note.ext === '.md' && terms.length > 0) {
            for (const heading of note.headings) {
              if (heading.level === 1 && heading.text === note.title) continue
              if (!matchesAllTerms(heading.text, terms, caseSensitive)) continue
              hits.push({
                id: `heading:${vault.rootPath}:${note.identityKey}:${heading.line}:${heading.text}`,
                type: 'heading',
                title: heading.text,
                path: note.path,
                snippet: `位于《${note.title}》`,
                score: 68 + activeBoost,
                matchCount: 1,
                color: vaultColor,
                ext: `H${heading.level}`,
                vaultRootPath: vault.rootPath,
                vaultName: vault.name,
                vaultLabel,
                notePath: note.path,
                noteIdentityKey: note.identityKey,
                noteBody: note.body,
                headingLevel: heading.level,
                headingText: heading.text,
              })
            }
          }
        }

        if (!parsed.extFilter) {
          for (const dir of vault.dirs) {
            if (!matchesAllTerms(`${dir.name} ${dir.path}`, terms, caseSensitive)) continue
            hits.push({
              id: `dir:${vault.rootPath}:${dir.identityKey}`,
              type: 'dir',
              title: dir.name,
              path: dir.path,
              snippet: `${dir.noteCount} 篇笔记`,
              score: 58 + activeBoost,
              matchCount: 0,
              color: vaultColor,
              vaultRootPath: vault.rootPath,
              vaultName: vault.name,
              vaultLabel,
              dirPath: dir.path,
              dirChildren: dir.childrenPreview,
            })
          }
        }

        for (const attachment of vault.attachments) {
          if (parsed.extFilter && attachment.ext !== parsed.extFilter) continue
          const kindKeywords =
            attachment.kind === 'video'
              ? '视频 video'
              : attachment.kind === 'audio'
                ? '音频 audio'
                : '图片 image'
          const haystack = `${attachment.name} ${attachment.rel} ${kindKeywords} ${attachment.referencedBy.join(' ')}`
          if (!matchesAllTerms(haystack, terms, caseSensitive)) continue

          hits.push({
            id: `att:${vault.rootPath}:${attachment.rel}`,
            type: 'attachment',
            title: attachment.name,
            path: attachment.rel,
            snippet: `${formatAttachmentSize(attachment.sizeBytes)} · ${
              attachment.referencedBy.length
                ? `被 ${attachment.referencedBy.length} 篇笔记引用`
                : '未被引用'
            }`,
            score: 52 + activeBoost,
            matchCount: 0,
            color: vaultColor,
            ext: attachment.ext,
            vaultRootPath: vault.rootPath,
            vaultName: vault.name,
            vaultLabel,
            attachmentRel: attachment.rel,
            attachmentKind: attachment.kind,
            attachmentSizeBytes: attachment.sizeBytes,
            attachmentModifiedAt: attachment.modifiedAt,
            attachmentRefs: attachment.referencedBy,
          })
        }
      }

      if (includeTrash) {
        for (const trashItem of vault.trash) {
          if (parsed.extFilter && trashItem.ext !== parsed.extFilter) continue
          const haystack = titleOnly
            ? `${trashItem.title} ${trashItem.entry.originalPath}`
            : `${trashItem.title} ${trashItem.entry.originalPath}\n${trashItem.contentPreview}`
          if (!matchesAllTerms(haystack, terms, caseSensitive)) continue

          hits.push({
            id: `trash:${vault.rootPath}:${trashItem.entry.trashRel}`,
            type: 'trash',
            title: trashItem.title,
            path: trashItem.entry.originalPath,
            snippet:
              createSnippet(trashItem.contentPreview, terms, caseSensitive) ||
              `删除于 ${trashItem.entry.deletedAt.slice(0, 16).replace('T', ' ')}`,
            score: 36,
            matchCount: countTermMatches(
              `${trashItem.title}\n${trashItem.contentPreview}`,
              terms,
              caseSensitive,
            ),
            color: vaultColor,
            ext: trashItem.ext || undefined,
            vaultRootPath: vault.rootPath,
            vaultName: vault.name,
            vaultLabel,
            trashEntry: trashItem.entry,
            trashPreview: trashItem.contentPreview,
          })
        }
      }
    }
  }

  if (!parsed.extFilter && !parsed.isTrash && !parsed.vaultFilter) {
    for (const action of options.actions) {
      const haystack = `${action.title} ${action.subtitle} ${action.keywords}`
      if (!matchesAllTerms(haystack, terms, caseSensitive)) continue
      hits.push({
        id: `action:${action.id}`,
        type: 'action',
        title: action.title,
        path: action.subtitle,
        snippet: action.subtitle,
        score: parsed.commandPrefix ? 100 : 42,
        matchCount: 0,
        color: 'var(--accent)',
        action,
      })
    }
  }

  hits.sort((left, right) => right.score - left.score || left.title.localeCompare(right.title, 'zh-CN'))
  const capped = hits.slice(0, limit)

  const counts: Partial<Record<GlobalSearchTab, number>> = { all: capped.length }
  for (const hit of capped) {
    counts[hit.type] = (counts[hit.type] ?? 0) + 1
  }

  let effectiveTab: GlobalSearchTab = options.tab
  if (parsed.commandPrefix) effectiveTab = 'action'
  else if (parsed.isTrash) effectiveTab = 'trash'
  else if (effectiveTab === 'trash' && !includeTrash) effectiveTab = 'all'

  const visibleHits =
    effectiveTab === 'all' ? capped : capped.filter(hit => hit.type === effectiveTab)

  return {
    hasQuery: true,
    parsed,
    allHits: capped,
    visibleHits,
    counts,
    effectiveTab,
    skippedMissingVaults,
    availableVaultCount: availableSnapshots.length,
  }
}

/**
 * Merge native SQLite FTS5 note & heading hits into a synchronous snapshot
 * search outcome, preserving dir/attachment/vault/trash/action hits and
 * recomputing tab counts, sorting, and limits.
 */
export function mergeIndexedGlobalHits(
  baseOutcome: GlobalSearchOutcome,
  snapshots: readonly VaultSearchSnapshot[],
  indexedResponse: MultiVaultSearchResponse | null,
  options: Pick<GlobalSearchOptions, 'tab' | 'includeTrash' | 'limit'>,
): GlobalSearchOutcome {
  if (
    !baseOutcome.hasQuery ||
    !indexedResponse ||
    baseOutcome.parsed.commandPrefix ||
    baseOutcome.parsed.isTrash
  ) {
    return baseOutcome
  }

  const snapshotByRoot = new Map<string, VaultSearchSnapshot>()
  for (const snap of snapshots) snapshotByRoot.set(snap.rootPath, snap)

  const disambiguated = disambiguateVaultPaths(
    snapshots.map(item => ({ rootPath: item.rootPath, name: item.name })),
  )

  const indexedRoots = new Set<string>(
    snapshots.filter(snap => snap.indexed && !snap.missing).map(snap => snap.rootPath),
  )

  const merged: GlobalSearchHit[] = baseOutcome.allHits
    .filter(hit => {
      if ((hit.type === 'note' || hit.type === 'heading') && hit.vaultRootPath && indexedRoots.has(hit.vaultRootPath)) {
        return false
      }
      return true
    })
    .map(hit => {
      if (hit.type === 'vault' && hit.vaultRootPath && hit.vaultRootPath in indexedResponse.docCounts) {
        const total = indexedResponse.docCounts[hit.vaultRootPath]
        return {
          ...hit,
          vaultNoteCount: total,
          snippet: hit.vaultMissing
            ? hit.snippet
            : `${total} 篇笔记 · ${hit.vaultAttachmentCount ?? 0} 个附件`,
        }
      }
      return hit
    })

  for (const hit of indexedResponse.noteHits) {
    const snap = snapshotByRoot.get(hit.vaultRootPath)
    if (!snap || snap.missing) continue
    const vaultColor = resolveVaultColor(snap.rootPath).color
    const disambig = disambiguated.get(snap.rootPath)
    const vaultLabel = disambig ? `${snap.name} · ${disambig}` : snap.name
    merged.push({
      id: `note:${snap.rootPath}:${hit.identityKey}`,
      type: 'note',
      title: hit.title,
      path: hit.path,
      snippet: hit.snippet,
      score: hit.score,
      matchCount: hit.matchCount,
      color: vaultColor,
      ext: hit.ext,
      vaultRootPath: snap.rootPath,
      vaultName: snap.name,
      vaultLabel,
      notePath: hit.path,
      noteIdentityKey: hit.identityKey,
    })
  }

  for (const hit of indexedResponse.headingHits) {
    const snap = snapshotByRoot.get(hit.vaultRootPath)
    if (!snap || snap.missing) continue
    const vaultColor = resolveVaultColor(snap.rootPath).color
    const disambig = disambiguated.get(snap.rootPath)
    const vaultLabel = disambig ? `${snap.name} · ${disambig}` : snap.name
    merged.push({
      id: `heading:${snap.rootPath}:${hit.identityKey}:${hit.line}:${hit.text}`,
      type: 'heading',
      title: hit.text,
      path: hit.path,
      snippet: `位于《${hit.noteTitle}》`,
      score: hit.score,
      matchCount: 1,
      color: vaultColor,
      ext: `H${hit.level}`,
      vaultRootPath: snap.rootPath,
      vaultName: snap.name,
      vaultLabel,
      notePath: hit.path,
      noteIdentityKey: hit.identityKey,
      headingLevel: hit.level,
      headingText: hit.text,
    })
  }

  merged.sort((left, right) => right.score - left.score || left.title.localeCompare(right.title, 'zh-CN'))
  const limit = options.limit ?? 120
  const capped = merged.slice(0, limit)

  const counts: Partial<Record<GlobalSearchTab, number>> = { all: capped.length }
  for (const hit of capped) {
    counts[hit.type] = (counts[hit.type] ?? 0) + 1
  }

  const includeTrash = options.includeTrash || baseOutcome.parsed.isTrash
  let effectiveTab: GlobalSearchTab = options.tab
  if (baseOutcome.parsed.commandPrefix) effectiveTab = 'action'
  else if (baseOutcome.parsed.isTrash) effectiveTab = 'trash'
  else if (effectiveTab === 'trash' && !includeTrash) effectiveTab = 'all'

  const visibleHits =
    effectiveTab === 'all' ? capped : capped.filter(hit => hit.type === effectiveTab)

  return {
    ...baseOutcome,
    allHits: capped,
    visibleHits,
    counts,
    effectiveTab,
  }
}
