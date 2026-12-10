import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { mockInvoke, mockIsTauri, mockListTree, mockReadText } = vi.hoisted(() => ({
  mockInvoke: vi.fn(),
  mockIsTauri: vi.fn(() => true),
  mockListTree: vi.fn(),
  mockReadText: vi.fn(),
}))

vi.mock('@tauri-apps/api/core', () => ({
  invoke: mockInvoke,
  isTauri: mockIsTauri,
}))

vi.mock('./vaultFs', () => ({
  vaultFs: {
    listTree: mockListTree,
    readText: mockReadText,
  },
}))

import {
  mergeIndexedGlobalHits,
  searchGlobalSnapshots,
  type VaultSearchSnapshot,
} from './globalSearch'
import { vaultSearch } from './search'
import {
  clearScheduledSearchIndexPaths,
  extensionsFromKinds,
  scheduleSearchIndexPaths,
  type MultiVaultSearchResponse,
} from './searchIndex'

describe('searchIndex bridge & integration', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockIsTauri.mockReturnValue(true)
    clearScheduledSearchIndexPaths()
  })

  afterEach(() => {
    clearScheduledSearchIndexPaths()
    vi.useRealTimers()
  })

  it('normalizes extensions from doc kinds', () => {
    expect(
      extensionsFromKinds([
        { id: 'md', extension: '.MD', label: 'Markdown', newLabel: '新建笔记', initialContent: '' },
        { id: 'txt', extension: 'txt', label: 'Text', newLabel: '新建文本', initialContent: '' },
        { id: 'dup', extension: '.md', label: 'Dup', newLabel: '新建', initialContent: '' },
      ]),
    ).toEqual(['.md', '.txt'])
    expect(extensionsFromKinds([])).toEqual(['.md'])
  })

  it('uses native SQLite FTS5 query in vaultSearch when available', async () => {
    const nativeResp: MultiVaultSearchResponse = {
      noteHits: [
        {
          vaultRootPath: '/vaults/work',
          path: 'guide/architecture.md',
          identityKey: 'guide/architecture.md',
          title: 'architecture',
          ext: '.md',
          snippet: 'SQLite FTS5 trigram 全文搜索架构',
          score: 105,
          matchCount: 2,
        },
      ],
      headingHits: [],
      docCounts: { '/vaults/work': 12 },
      elapsedMs: 2,
    }
    mockInvoke.mockResolvedValueOnce(nativeResp)

    const hits = await vaultSearch.search('/vaults/work', 'FTS5 搜索')
    expect(mockInvoke).toHaveBeenCalledWith(
      'vault_search_query',
      expect.objectContaining({
        args: expect.objectContaining({
          rootPaths: ['/vaults/work'],
          terms: ['FTS5', '搜索'],
          cleanQuery: 'FTS5 搜索',
        }),
      }),
    )
    expect(mockListTree).not.toHaveBeenCalled()
    expect(hits).toEqual([
      {
        path: 'guide/architecture.md',
        identityKey: 'guide/architecture.md',
        title: 'architecture',
        snippet: 'SQLite FTS5 trigram 全文搜索架构',
        score: 105,
      },
    ])
  })

  it('falls back to scanning when native FTS5 invoke fails or outside Tauri', async () => {
    mockInvoke.mockRejectedValueOnce(new Error('sqlite busy'))
    mockListTree.mockResolvedValueOnce([
      {
        path: 'notes/design.md',
        identityKey: 'notes/design.md',
        name: 'design.md',
        kind: 'note',
      },
    ])
    mockReadText.mockResolvedValueOnce('本地全文索引设计文档')

    const hits = await vaultSearch.search('/vaults/work', '全文索引')
    expect(mockListTree).toHaveBeenCalledTimes(1)
    expect(hits).toHaveLength(1)
    expect(hits[0].path).toBe('notes/design.md')
    expect(hits[0].snippet).toContain('全文索引')

    mockIsTauri.mockReturnValue(false)
    mockListTree.mockResolvedValueOnce([
      {
        path: 'notes/fallback.md',
        identityKey: 'notes/fallback.md',
        name: 'fallback.md',
        kind: 'note',
      },
    ])
    mockReadText.mockResolvedValueOnce('浏览器降级测试')

    const webHits = await vaultSearch.search('/vaults/work', '降级')
    expect(webHits).toHaveLength(1)
    expect(webHits[0].path).toBe('notes/fallback.md')
  })

  it('debounces and deduplicates incremental path sync while skipping .v5notes/', async () => {
    vi.useFakeTimers()
    mockInvoke.mockResolvedValue({ updated: 2, removed: 0 })

    scheduleSearchIndexPaths('/vaults/work', ['a.md', '.v5notes/index.sqlite', 'dir\\b.md'])
    scheduleSearchIndexPaths('/vaults/work', ['a.md', 'c.md'])

    expect(mockInvoke).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(260)

    expect(mockInvoke).toHaveBeenCalledTimes(1)
    expect(mockInvoke).toHaveBeenCalledWith('vault_search_sync_paths', {
      rootPath: '/vaults/work',
      relPaths: ['a.md', 'dir/b.md', 'c.md'],
      extensions: ['.md', '.txt'],
    })
  })

  it('merges indexed note & heading hits with snapshot dirs/vaults and recomputes counts', () => {
    const snapshots: VaultSearchSnapshot[] = [
      {
        rootPath: '/vaults/work',
        name: '工作库',
        openedAt: '2026-12-01T00:00:00Z',
        pinned: true,
        missing: false,
        indexed: true,
        indexedNoteCount: 25,
        notes: [],
        dirs: [
          {
            path: 'sync',
            identityKey: 'sync',
            name: 'sync',
            noteCount: 3,
            childrenPreview: [],
          },
        ],
        attachments: [],
        trashLoaded: false,
        trash: [],
      },
    ]

    const base = searchGlobalSnapshots(snapshots, {
      query: 'sync',
      scope: 'all',
      tab: 'all',
      activeVaultRootPath: '/vaults/work',
      caseSensitive: false,
      titleOnly: false,
      includeTrash: false,
      actions: [],
    })
    // Snapshot dir hit exists, notes were skipped because snapshot is indexed
    expect(base.allHits.some(hit => hit.type === 'dir')).toBe(true)
    expect(base.allHits.some(hit => hit.type === 'note')).toBe(false)

    const indexedResp: MultiVaultSearchResponse = {
      noteHits: [
        {
          vaultRootPath: '/vaults/work',
          path: 'sync/protocol.md',
          identityKey: 'sync/protocol.md',
          title: 'sync protocol',
          ext: '.md',
          snippet: '端到端 sync 协议说明',
          score: 112,
          matchCount: 3,
        },
      ],
      headingHits: [
        {
          vaultRootPath: '/vaults/work',
          path: 'sync/protocol.md',
          identityKey: 'sync/protocol.md',
          noteTitle: 'sync protocol',
          level: 2,
          text: 'Sync 冲突处理',
          line: 14,
          score: 73,
        },
      ],
      docCounts: { '/vaults/work': 28 },
      elapsedMs: 1,
    }

    const merged = mergeIndexedGlobalHits(base, snapshots, indexedResp, {
      tab: 'all',
      includeTrash: false,
      limit: 120,
    })

    expect(merged.counts.all).toBe(3)
    expect(merged.counts.note).toBe(1)
    expect(merged.counts.heading).toBe(1)
    expect(merged.counts.dir).toBe(1)
    expect(merged.visibleHits[0].type).toBe('note')
    expect(merged.visibleHits[0].noteBody).toBeUndefined()
    expect(merged.visibleHits[1].type).toBe('heading')
    expect(merged.visibleHits[1].ext).toBe('H2')

    const noteTabOnly = mergeIndexedGlobalHits(base, snapshots, indexedResp, {
      tab: 'note',
      includeTrash: false,
      limit: 120,
    })
    expect(noteTabOnly.visibleHits).toHaveLength(1)
    expect(noteTabOnly.visibleHits[0].type).toBe('note')
  })
})
