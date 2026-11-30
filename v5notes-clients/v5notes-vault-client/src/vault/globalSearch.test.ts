// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  GLOBAL_SEARCH_RECENT_KEY,
  buildHighlightParts,
  extractAttachmentReferences,
  extractMarkdownHeadings,
  loadRecentSearchQueries,
  parseGlobalQuery,
  rememberSearchQuery,
  removeRecentSearchQuery,
  searchGlobalSnapshots,
  type GlobalSearchActionItem,
  type VaultSearchSnapshot,
} from './globalSearch'

function makeSnapshots(): VaultSearchSnapshot[] {
  return [
    {
      rootPath: '/Users/demo/Work/notes',
      name: 'notes',
      openedAt: '2026-11-30T08:00:00Z',
      pinned: true,
      missing: false,
      syncLabel: '云同步',
      notes: [
        {
          path: '架构/同步状态机.md',
          identityKey: '架构/同步状态机.md',
          title: '同步状态机',
          ext: '.md',
          parentPath: '架构',
          body: '# 同步状态机\n\n## 冲突恢复\n\n本地草稿优先落盘。\n\n![flow](attachments/sync-flow.svg)',
          headings: [
            { level: 1, text: '同步状态机', line: 1 },
            { level: 2, text: '冲突恢复', line: 3 },
          ],
        },
        {
          path: 'bench.txt',
          identityKey: 'bench.txt',
          title: 'bench',
          ext: '.txt',
          parentPath: '',
          body: 'search_scan_ms=14\n跨库全文搜索基准',
          headings: [],
        },
      ],
      dirs: [
        {
          path: '架构',
          identityKey: '架构',
          name: '架构',
          noteCount: 1,
          childrenPreview: [{ name: '同步状态机', path: '架构/同步状态机.md', kind: 'note', ext: '.md' }],
        },
      ],
      attachments: [
        {
          rel: 'attachments/sync-flow.svg',
          name: 'sync-flow.svg',
          ext: '.svg',
          kind: 'image',
          sizeBytes: 4200,
          modifiedAt: 1732920000000,
          referencedBy: ['架构/同步状态机.md'],
        },
      ],
      trashLoaded: true,
      trash: [
        {
          entry: {
            trashRel: '.v5notes/trash/2026-11-29T10-00-00-000Z/旧草稿.md',
            originalPath: '旧草稿.md',
            deletedAt: '2026-11-29T10:00:00.000Z',
            kind: 'note',
            name: '旧草稿.md',
          },
          title: '旧草稿',
          ext: '.md',
          contentPreview: '# 旧草稿\n\n早期的同步草稿记录',
        },
      ],
    },
    {
      rootPath: '/Users/demo/Personal/notes',
      name: 'notes',
      openedAt: '2026-11-29T08:00:00Z',
      pinned: false,
      missing: false,
      syncLabel: '仅本地',
      notes: [
        {
          path: '日记/2026-11-29.md',
          identityKey: '日记/2026-11-29.md',
          title: '2026-11-29',
          ext: '.md',
          parentPath: '日记',
          body: '# 2026-11-29\n\n整理了跨库全局搜索想法。',
          headings: [{ level: 1, text: '2026-11-29', line: 1 }],
        },
      ],
      dirs: [
        {
          path: '日记',
          identityKey: '日记',
          name: '日记',
          noteCount: 1,
          childrenPreview: [{ name: '2026-11-29', path: '日记/2026-11-29.md', kind: 'note', ext: '.md' }],
        },
      ],
      attachments: [],
      trashLoaded: true,
      trash: [],
    },
    {
      rootPath: '/Volumes/Missing/archive',
      name: '归档库',
      openedAt: '2026-10-01T08:00:00Z',
      pinned: false,
      missing: true,
      notes: [],
      dirs: [],
      attachments: [],
      trashLoaded: false,
      trash: [],
    },
  ]
}

const SAMPLE_ACTIONS: GlobalSearchActionItem[] = [
  {
    id: 'cmd.sync',
    subType: 'command',
    title: '立即同步当前库',
    subtitle: '云同步',
    keywords: '同步 sync',
    shortcut: '⌘⇧S',
    run: vi.fn(),
  },
  {
    id: 'set.shortcuts',
    subType: 'setting',
    title: '设置 · 快捷键',
    subtitle: '全局设置',
    keywords: '快捷键 shortcuts',
    settingsScope: 'global',
    sectionId: 'g-shortcuts',
    run: vi.fn(),
  },
]

describe('parseGlobalQuery', () => {
  it('extracts structured prefixes and preserves remaining terms', () => {
    expect(parseGlobalQuery('vault:Work ext:txt in:title is:trash 同步 状态')).toEqual({
      commandPrefix: false,
      vaultFilter: 'work',
      extFilter: '.txt',
      inTitle: true,
      isTrash: true,
      terms: ['同步', '状态'],
      cleanQuery: '同步 状态',
    })
    expect(parseGlobalQuery('> 快捷键')).toEqual({
      commandPrefix: true,
      vaultFilter: '',
      extFilter: '',
      inTitle: false,
      isTrash: false,
      terms: ['快捷键'],
      cleanQuery: '快捷键',
    })
  })
})

describe('extractMarkdownHeadings & extractAttachmentReferences', () => {
  it('extracts headings while ignoring fenced code blocks', () => {
    const body = [
      '# 一级标题',
      '```bash',
      '# code comment',
      '```',
      '## 二级标题 ##',
      '~~~',
      '## ignored',
      '~~~',
      '### 三级标题',
    ].join('\n')
    expect(extractMarkdownHeadings(body)).toEqual([
      { level: 1, text: '一级标题', line: 1 },
      { level: 2, text: '二级标题', line: 5 },
      { level: 3, text: '三级标题', line: 9 },
    ])
  })

  it('extracts relative attachment references from markdown and HTML', () => {
    const body = '![图](attachments/a.png) <video src="attachments/demo.mp4"></video> 附件/old.jpg'
    expect(extractAttachmentReferences(body)).toEqual([
      'attachments/a.png',
      'attachments/demo.mp4',
      '附件/old.jpg',
    ])
  })
})

describe('buildHighlightParts', () => {
  it('splits text into highlighted and plain segments', () => {
    expect(buildHighlightParts('Sync 引擎 sync', ['sync'], false)).toEqual([
      { text: 'Sync', mark: true },
      { text: ' 引擎 ', mark: false },
      { text: 'sync', mark: true },
    ])
    expect(buildHighlightParts('Sync 引擎 sync', ['sync'], true)).toEqual([
      { text: 'Sync 引擎 ', mark: false },
      { text: 'sync', mark: true },
    ])
  })
})

describe('searchGlobalSnapshots', () => {
  it('searches across vaults, disambiguates duplicate names, and skips missing vaults', () => {
    const outcome = searchGlobalSnapshots(makeSnapshots(), {
      query: '同步',
      scope: 'all',
      tab: 'all',
      activeVaultRootPath: '/Users/demo/Work/notes',
      caseSensitive: false,
      titleOnly: false,
      includeTrash: false,
      actions: SAMPLE_ACTIONS,
    })
    expect(outcome.hasQuery).toBe(true)
    expect(outcome.availableVaultCount).toBe(2)
    expect(outcome.skippedMissingVaults).toHaveLength(1)
    expect(outcome.visibleHits.some(hit => hit.type === 'note' && hit.title === '同步状态机')).toBe(true)
    expect(outcome.visibleHits.some(hit => hit.type === 'action' && hit.title === '立即同步当前库')).toBe(true)
    expect(outcome.visibleHits.some(hit => hit.type === 'trash')).toBe(false)
    const noteHit = outcome.visibleHits.find(hit => hit.type === 'note' && hit.title === '同步状态机')
    expect(noteHit?.vaultLabel).toContain('Work/notes')
  })

  it('matches headings, directories, attachments, ext filters, and trash on demand', () => {
    const snapshots = makeSnapshots()
    const headingRes = searchGlobalSnapshots(snapshots, {
      query: '冲突恢复',
      scope: 'all',
      tab: 'heading',
      activeVaultRootPath: '/Users/demo/Work/notes',
      caseSensitive: false,
      titleOnly: false,
      includeTrash: false,
      actions: SAMPLE_ACTIONS,
    })
    expect(headingRes.visibleHits).toHaveLength(1)
    expect(headingRes.visibleHits[0].ext).toBe('H2')

    const txtRes = searchGlobalSnapshots(snapshots, {
      query: 'ext:txt',
      scope: 'all',
      tab: 'all',
      activeVaultRootPath: '/Users/demo/Work/notes',
      caseSensitive: false,
      titleOnly: false,
      includeTrash: false,
      actions: SAMPLE_ACTIONS,
    })
    expect(txtRes.visibleHits.every(hit => hit.ext === '.txt')).toBe(true)

    const trashRes = searchGlobalSnapshots(snapshots, {
      query: 'is:trash 同步',
      scope: 'all',
      tab: 'all',
      activeVaultRootPath: '/Users/demo/Work/notes',
      caseSensitive: false,
      titleOnly: false,
      includeTrash: false,
      actions: SAMPLE_ACTIONS,
    })
    expect(trashRes.effectiveTab).toBe('trash')
    expect(trashRes.visibleHits).toHaveLength(1)
    expect(trashRes.visibleHits[0].title).toBe('旧草稿')
  })

  it('supports command prefix > and current-vault scoping', () => {
    const snapshots = makeSnapshots()
    const cmdRes = searchGlobalSnapshots(snapshots, {
      query: '> 快捷键',
      scope: 'all',
      tab: 'all',
      activeVaultRootPath: '/Users/demo/Work/notes',
      caseSensitive: false,
      titleOnly: false,
      includeTrash: false,
      actions: SAMPLE_ACTIONS,
    })
    expect(cmdRes.effectiveTab).toBe('action')
    expect(cmdRes.visibleHits).toHaveLength(1)
    expect(cmdRes.visibleHits[0].action?.id).toBe('set.shortcuts')

    const currentOnly = searchGlobalSnapshots(snapshots, {
      query: '全局搜索',
      scope: 'current',
      tab: 'note',
      activeVaultRootPath: '/Users/demo/Work/notes',
      caseSensitive: false,
      titleOnly: false,
      includeTrash: false,
      actions: SAMPLE_ACTIONS,
    })
    expect(currentOnly.visibleHits).toHaveLength(0)
  })
})

describe('recent search queries persistence', () => {
  beforeEach(() => {
    localStorage.removeItem(GLOBAL_SEARCH_RECENT_KEY)
  })

  it('deduplicates, caps, and removes recent queries', () => {
    rememberSearchQuery('同步')
    rememberSearchQuery('架构')
    rememberSearchQuery('同步')
    expect(loadRecentSearchQueries()).toEqual(['同步', '架构'])
    removeRecentSearchQuery('同步')
    expect(loadRecentSearchQueries()).toEqual(['架构'])
  })
})
