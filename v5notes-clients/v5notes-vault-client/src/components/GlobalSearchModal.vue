<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { AttachmentKind } from '../vault/attachments'
import type { DocKindSpec } from '../vault/docKinds'
import {
  buildHighlightParts,
  buildVaultSnapshot,
  formatAttachmentSize,
  hydrateVaultTrash,
  loadRecentSearchQueries,
  mergeIndexedGlobalHits,
  rememberSearchQuery,
  removeRecentSearchQuery,
  searchGlobalSnapshots,
  type GlobalSearchActionItem,
  type GlobalSearchHit,
  type GlobalSearchItemType,
  type GlobalSearchScope,
  type GlobalSearchTab,
  type HighlightPart,
  type VaultSearchSnapshot,
} from '../vault/globalSearch'
import { queryVaultSearchIndex, type MultiVaultSearchResponse } from '../vault/searchIndex'
import type { TrashEntry } from '../vault/trash'
import type { VaultRegistryEntry } from '../vault/types'
import { vaultFs } from '../vault/vaultFs'

const props = defineProps<{
  open: boolean
  initialScope?: GlobalSearchScope
  entries: readonly VaultRegistryEntry[]
  activeVaultRootPath: string | null
  activeVaultName?: string | null
  missingPaths: ReadonlySet<string>
  syncVaultPath?: string | null
  syncStatus?: string
  kinds: readonly DocKindSpec[]
  actions: readonly GlobalSearchActionItem[]
}>()

const emit = defineEmits<{
  close: []
  'open-note': [payload: { rootPath: string; path: string; edit: boolean; headingText?: string; query?: string }]
  'open-dir': [payload: { rootPath: string; path: string }]
  'open-attachment': [payload: { rootPath: string; rel: string; kind: AttachmentKind }]
  'open-vault': [rootPath: string]
  'restore-trash': [payload: { rootPath: string; entry: TrashEntry }]
  'open-missing-hub': []
  'copy-notice': [message: string]
}>()

interface PreviewBlock {
  kind: 'h1' | 'h2' | 'h3' | 'quote' | 'li' | 'p'
  text: string
  isTarget: boolean
}

const TYPE_TABS: ReadonlyArray<{ id: GlobalSearchTab; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'note', label: '笔记' },
  { id: 'heading', label: '标题' },
  { id: 'dir', label: '目录' },
  { id: 'attachment', label: '附件' },
  { id: 'vault', label: '库' },
  { id: 'action', label: '命令与设置' },
]

const GROUP_ORDER: readonly GlobalSearchItemType[] = [
  'note',
  'heading',
  'dir',
  'attachment',
  'vault',
  'trash',
  'action',
]

const GROUP_LABELS: Record<GlobalSearchItemType, string> = {
  note: '笔记',
  heading: '文内标题',
  dir: '目录',
  attachment: '附件',
  vault: '笔记库',
  trash: '回收站',
  action: '命令与设置',
}

const query = ref('')
const scope = ref<GlobalSearchScope>('all')
const activeTab = ref<GlobalSearchTab>('all')
const caseSensitive = ref(false)
const titleOnly = ref(false)
const includeTrash = ref(false)
const focusIndex = ref(0)
const loading = ref(false)
const trashLoading = ref(false)
const snapshots = ref<VaultSearchSnapshot[]>([])
const indexedResponse = ref<MultiVaultSearchResponse | null>(null)
const lazyBodies = ref<Record<string, string>>({})
const recentQueries = ref<string[]>(loadRecentSearchQueries())
const inputRef = ref<HTMLInputElement | null>(null)
const resultsRef = ref<HTMLElement | null>(null)
const previewBodyRef = ref<HTMLElement | null>(null)

let loadToken = 0
let searchToken = 0
let searchDebounceTimer: ReturnType<typeof setTimeout> | null = null

const availableVaultEntries = computed(() =>
  props.entries.filter(entry => !props.missingPaths.has(entry.rootPath)),
)

const baseOutcome = computed(() =>
  searchGlobalSnapshots(snapshots.value, {
    query: query.value,
    scope: scope.value,
    tab: activeTab.value,
    activeVaultRootPath: props.activeVaultRootPath,
    caseSensitive: caseSensitive.value,
    titleOnly: titleOnly.value,
    includeTrash: includeTrash.value,
    actions: props.actions,
  }),
)

const outcome = computed(() =>
  mergeIndexedGlobalHits(baseOutcome.value, snapshots.value, indexedResponse.value, {
    tab: activeTab.value,
    includeTrash: includeTrash.value,
    limit: 120,
  }),
)

const effectiveTab = computed<GlobalSearchTab>(() =>
  outcome.value.hasQuery ? outcome.value.effectiveTab : activeTab.value,
)

const showTrashTab = computed(
  () => includeTrash.value || outcome.value.parsed.isTrash,
)

const visibleTabs = computed(() =>
  showTrashTab.value ? [...TYPE_TABS, { id: 'trash' as const, label: '回收站' }] : TYPE_TABS,
)

const groupedDisplay = computed(() => {
  const hits = outcome.value.visibleHits
  if (!outcome.value.hasQuery || effectiveTab.value !== 'all') {
    return {
      grouped: false,
      groups: [] as Array<{ type: GlobalSearchItemType; label: string; items: Array<{ hit: GlobalSearchHit; index: number }> }>,
      flat: hits,
    }
  }
  const groups: Array<{ type: GlobalSearchItemType; label: string; items: Array<{ hit: GlobalSearchHit; index: number }> }> = []
  const flat: GlobalSearchHit[] = []
  for (const type of GROUP_ORDER) {
    const bucket = hits.filter(hit => hit.type === type)
    if (!bucket.length) continue
    const items = bucket.map(hit => {
      const index = flat.length
      flat.push(hit)
      return { hit, index }
    })
    groups.push({ type, label: GROUP_LABELS[type], items })
  }
  return { grouped: true, groups, flat }
})

const flatHits = computed(() => groupedDisplay.value.flat)

const focusedHit = computed<GlobalSearchHit | null>(
  () => flatHits.value[focusIndex.value] ?? null,
)

const highlightTerms = computed(() => outcome.value.parsed.terms)

const firstVaultHint = computed(() => {
  const candidate = props.activeVaultName || availableVaultEntries.value[0]?.name
  return candidate ? `vault:${candidate} ` : 'vault:'
})

function partsFor(text: string): HighlightPart[] {
  return buildHighlightParts(text, highlightTerms.value, caseSensitive.value)
}

function parseMarkdownBlocks(body: string, targetHeading?: string): PreviewBlock[] {
  const blocks: PreviewBlock[] = []
  const lines = body.split(/\r?\n/)
  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (!trimmed) continue
    if (trimmed.startsWith('### ')) {
      const text = trimmed.slice(4).trim()
      blocks.push({ kind: 'h3', text, isTarget: Boolean(targetHeading && text === targetHeading) })
    } else if (trimmed.startsWith('## ')) {
      const text = trimmed.slice(3).trim()
      blocks.push({ kind: 'h2', text, isTarget: Boolean(targetHeading && text === targetHeading) })
    } else if (trimmed.startsWith('# ')) {
      const text = trimmed.slice(2).trim()
      blocks.push({ kind: 'h1', text, isTarget: Boolean(targetHeading && text === targetHeading) })
    } else if (trimmed.startsWith('> ')) {
      blocks.push({ kind: 'quote', text: trimmed.slice(2).trim(), isTarget: false })
    } else if (/^[-*+]\s+/.test(trimmed)) {
      blocks.push({ kind: 'li', text: trimmed.replace(/^[-*+]\s+/, ''), isTarget: false })
    } else {
      blocks.push({ kind: 'p', text: trimmed, isTarget: false })
    }
    if (blocks.length >= 160) break
  }
  return blocks
}

function previewBodyFor(hit: GlobalSearchHit): string {
  if (hit.noteBody !== undefined) return hit.noteBody
  if (!hit.vaultRootPath || !hit.notePath) return ''
  return lazyBodies.value[`${hit.vaultRootPath}::${hit.notePath}`] ?? ''
}

const previewMarkdownBlocks = computed(() => {
  const hit = focusedHit.value
  if (!hit || (hit.type !== 'note' && hit.type !== 'heading') || hit.ext !== '.md') return []
  return parseMarkdownBlocks(previewBodyFor(hit), hit.headingText)
})

function syncLabelFor(rootPath: string): string {
  if (props.syncVaultPath === rootPath) {
    if (props.syncStatus === 'syncing') return '同步中'
    return '云同步'
  }
  return '仅本地'
}

async function loadSnapshots() {
  const token = ++loadToken
  loading.value = true
  try {
    const built = await Promise.all(
      props.entries.map(entry =>
        buildVaultSnapshot(entry, {
          kinds: props.kinds,
          missing: props.missingPaths.has(entry.rootPath),
          syncLabel: syncLabelFor(entry.rootPath),
        }),
      ),
    )
    if (token !== loadToken) return
    snapshots.value = built
    if (includeTrash.value || outcome.value.parsed.isTrash) {
      await ensureTrashHydrated(token)
    }
  } finally {
    if (token === loadToken) loading.value = false
  }
}

async function ensureTrashHydrated(token = loadToken) {
  const pending = snapshots.value.filter(item => !item.missing && !item.trashLoaded)
  if (!pending.length) return
  trashLoading.value = true
  try {
    await Promise.all(pending.map(item => hydrateVaultTrash(item, props.kinds)))
    if (token !== loadToken) return
    snapshots.value = [...snapshots.value]
  } finally {
    if (token === loadToken) trashLoading.value = false
  }
}

watch(
  () => props.open,
  async isOpen => {
    if (!isOpen) {
      loadToken += 1
      searchToken += 1
      if (searchDebounceTimer) {
        clearTimeout(searchDebounceTimer)
        searchDebounceTimer = null
      }
      snapshots.value = []
      indexedResponse.value = null
      lazyBodies.value = {}
      return
    }
    recentQueries.value = loadRecentSearchQueries()
    focusIndex.value = 0
    if (props.initialScope) {
      scope.value =
        props.initialScope === 'current' && !props.activeVaultRootPath ? 'all' : props.initialScope
    } else if (props.entries.length <= 1 && props.activeVaultRootPath) {
      scope.value = 'current'
    } else {
      scope.value = 'all'
    }
    await nextTick()
    inputRef.value?.focus()
    inputRef.value?.select()
    void loadSnapshots()
  },
)

watch(
  [() => props.open, query, scope, caseSensitive, titleOnly, snapshots],
  () => {
    if (searchDebounceTimer) {
      clearTimeout(searchDebounceTimer)
      searchDebounceTimer = null
    }
    const parsed = baseOutcome.value.parsed
    if (!props.open || !query.value.trim() || parsed.commandPrefix || parsed.isTrash) {
      searchToken += 1
      indexedResponse.value = null
      return
    }
    let scoped = snapshots.value.filter(snap => snap.indexed && !snap.missing)
    if (scope.value === 'current' && props.activeVaultRootPath) {
      scoped = scoped.filter(snap => snap.rootPath === props.activeVaultRootPath)
    } else if (scope.value !== 'all' && scope.value !== 'current') {
      scoped = scoped.filter(snap => snap.rootPath === scope.value)
    }
    if (parsed.vaultFilter) {
      scoped = scoped.filter(
        snap =>
          snap.name.toLowerCase().includes(parsed.vaultFilter) ||
          snap.rootPath.toLowerCase().includes(parsed.vaultFilter),
      )
    }
    if (!scoped.length) {
      searchToken += 1
      indexedResponse.value = null
      return
    }
    const token = ++searchToken
    const rootPaths = scoped.map(snap => snap.rootPath)
    searchDebounceTimer = setTimeout(async () => {
      const res = await queryVaultSearchIndex({
        rootPaths,
        activeVaultRootPath: props.activeVaultRootPath,
        terms: parsed.terms,
        cleanQuery: parsed.cleanQuery,
        extFilter: parsed.extFilter,
        inTitle: titleOnly.value || parsed.inTitle,
        caseSensitive: caseSensitive.value,
        limit: 120,
        kinds: props.kinds,
      })
      if (token !== searchToken) return
      indexedResponse.value = res
    }, 60)
  },
)

watch([includeTrash, () => outcome.value.parsed.isTrash], ([flag, syntaxFlag]) => {
  if (props.open && (flag || syntaxFlag)) {
    void ensureTrashHydrated()
  }
})

watch(flatHits, list => {
  if (focusIndex.value >= list.length) {
    focusIndex.value = Math.max(0, list.length - 1)
  }
})

watch(focusedHit, async hit => {
  if (hit && (hit.type === 'note' || hit.type === 'heading') && hit.noteBody === undefined && hit.vaultRootPath && hit.notePath) {
    const key = `${hit.vaultRootPath}::${hit.notePath}`
    if (!(key in lazyBodies.value)) {
      try {
        const text = await vaultFs.readText(hit.vaultRootPath, hit.notePath)
        lazyBodies.value = { ...lazyBodies.value, [key]: text }
      } catch {
        lazyBodies.value = { ...lazyBodies.value, [key]: '' }
      }
    }
  }
  await nextTick()
  const target = previewBodyRef.value?.querySelector<HTMLElement>('.is-target, mark')
  target?.scrollIntoView({ block: 'center' })
})

function onWindowKeydown(event: KeyboardEvent) {
  if (!props.open) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    emit('close')
  }
}

onMounted(() => window.addEventListener('keydown', onWindowKeydown, true))
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onWindowKeydown, true)
  if (searchDebounceTimer) {
    clearTimeout(searchDebounceTimer)
    searchDebounceTimer = null
  }
})

function selectTab(tab: GlobalSearchTab) {
  if (tab !== 'action' && query.value.trim().startsWith('>')) {
    query.value = query.value.replace(/^\s*>\s*/, '')
  }
  activeTab.value = tab
  focusIndex.value = 0
  inputRef.value?.focus()
}

function fillQuery(value: string) {
  query.value = value
  focusIndex.value = 0
  inputRef.value?.focus()
}

function deleteRecent(value: string) {
  recentQueries.value = removeRecentSearchQuery(value)
}

function clearQuery() {
  query.value = ''
  focusIndex.value = 0
  inputRef.value?.focus()
}

function onInputKeydown(event: KeyboardEvent) {
  const list = flatHits.value
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    if (!list.length) return
    focusIndex.value = (focusIndex.value + 1) % list.length
    void nextTick(() => {
      resultsRef.value?.querySelector<HTMLElement>('.gs-row.focused')?.scrollIntoView({ block: 'nearest' })
    })
    return
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault()
    if (!list.length) return
    focusIndex.value = (focusIndex.value - 1 + list.length) % list.length
    void nextTick(() => {
      resultsRef.value?.querySelector<HTMLElement>('.gs-row.focused')?.scrollIntoView({ block: 'nearest' })
    })
    return
  }
  if (event.key === 'Enter') {
    const chosen = list[focusIndex.value]
    if (!chosen) return
    event.preventDefault()
    activateHit(chosen, event.metaKey || event.ctrlKey)
    return
  }
  if (event.key === 'Tab') {
    event.preventDefault()
    const tabs = visibleTabs.value.map(item => item.id)
    const currentIndex = Math.max(0, tabs.indexOf(effectiveTab.value))
    const nextIndex = (currentIndex + (event.shiftKey ? -1 : 1) + tabs.length) % tabs.length
    selectTab(tabs[nextIndex])
  }
}

function activateHit(hit: GlobalSearchHit, secondaryAction = false) {
  if (query.value.trim()) {
    recentQueries.value = rememberSearchQuery(query.value)
  }
  const cleanQuery = outcome.value.parsed.cleanQuery

  if (hit.type === 'action' && hit.action) {
    emit('close')
    void hit.action.run()
    return
  }
  if (hit.type === 'vault' && hit.vaultRootPath) {
    emit('close')
    emit('open-vault', hit.vaultRootPath)
    return
  }
  if ((hit.type === 'note' || hit.type === 'heading') && hit.vaultRootPath && hit.notePath) {
    emit('close')
    emit('open-note', {
      rootPath: hit.vaultRootPath,
      path: hit.notePath,
      edit: secondaryAction,
      headingText: hit.headingText,
      query: cleanQuery || undefined,
    })
    return
  }
  if (hit.type === 'dir' && hit.vaultRootPath && hit.dirPath) {
    emit('close')
    emit('open-dir', { rootPath: hit.vaultRootPath, path: hit.dirPath })
    return
  }
  if (hit.type === 'attachment' && hit.vaultRootPath && hit.attachmentRel) {
    emit('close')
    emit('open-attachment', {
      rootPath: hit.vaultRootPath,
      rel: hit.attachmentRel,
      kind: hit.attachmentKind ?? 'image',
    })
    return
  }
  if (hit.type === 'trash' && hit.vaultRootPath && hit.trashEntry) {
    emit('close')
    emit('restore-trash', { rootPath: hit.vaultRootPath, entry: hit.trashEntry })
  }
}

function openChildNote(rootPath: string | undefined, path: string) {
  if (!rootPath) return
  emit('close')
  emit('open-note', { rootPath, path, edit: false })
}

async function copyAttachmentMarkdown(hit: GlobalSearchHit) {
  if (!hit.attachmentRel) return
  const mdRef =
    hit.attachmentKind === 'image'
      ? `![${hit.title}](${hit.attachmentRel})`
      : `[${hit.title}](${hit.attachmentRel})`
  try {
    await navigator.clipboard.writeText(mdRef)
    emit('copy-notice', `已复制 ${mdRef}`)
  } catch {
    emit('copy-notice', mdRef)
  }
}

function isCrossVault(hit: GlobalSearchHit): boolean {
  return Boolean(hit.vaultRootPath && hit.vaultRootPath !== props.activeVaultRootPath)
}

function formatDateShort(ts: number | null | undefined): string {
  if (!ts) return ''
  const date = new Date(ts)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="modal-root gs-modal-root"
      role="dialog"
      aria-modal="true"
      aria-label="全局搜索"
    >
      <button type="button" class="modal-backdrop" aria-label="关闭" @click="emit('close')" />
      <div class="gs-card">
        <div class="gs-head">
          <svg class="gs-head-icon" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <input
            ref="inputRef"
            v-model="query"
            type="text"
            class="gs-input"
            placeholder="搜索全部库的笔记、标题、目录、附件、库或命令…"
            autocomplete="off"
            spellcheck="false"
            aria-label="全局搜索关键词"
            @keydown="onInputKeydown"
          />
          <button
            v-if="query"
            type="button"
            class="gs-clear-btn"
            aria-label="清空输入"
            title="清空输入"
            @click="clearQuery"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
          </button>
          <div class="gs-opts" role="group" aria-label="匹配选项">
            <button
              type="button"
              class="gs-opt-btn mono"
              :aria-pressed="caseSensitive"
              title="区分大小写"
              @click="caseSensitive = !caseSensitive; focusIndex = 0; inputRef?.focus()"
            >
              Aa
            </button>
            <button
              type="button"
              class="gs-opt-btn"
              :aria-pressed="titleOnly || outcome.parsed.inTitle"
              title="仅匹配标题、名称与路径"
              @click="titleOnly = !titleOnly; focusIndex = 0; inputRef?.focus()"
            >
              仅标题
            </button>
            <button
              type="button"
              class="gs-opt-btn"
              :aria-pressed="includeTrash || outcome.parsed.isTrash"
              title="包含本地回收站条目"
              @click="includeTrash = !includeTrash; focusIndex = 0; inputRef?.focus()"
            >
              含回收站
            </button>
          </div>
          <kbd>Esc</kbd>
        </div>

        <div class="gs-bar">
          <select v-model="scope" class="gs-scope-select" aria-label="搜索范围" @change="focusIndex = 0">
            <option v-if="entries.length > 1" value="all">
              全部库 ({{ availableVaultEntries.length }})
            </option>
            <option v-if="activeVaultRootPath" value="current">
              当前库 · {{ activeVaultName || '当前' }}
            </option>
            <template v-if="entries.length > 1">
              <option
                v-for="entry in availableVaultEntries"
                v-show="entry.rootPath !== activeVaultRootPath"
                :key="entry.rootPath"
                :value="entry.rootPath"
              >
                仅「{{ entry.name }}」
              </option>
            </template>
            <option v-if="!entries.length" value="all">全局命令与设置</option>
          </select>

          <span class="gs-bar-sep" aria-hidden="true" />

          <div class="gs-tabs" role="tablist" aria-label="结果分类">
            <button
              v-for="tab in visibleTabs"
              :key="tab.id"
              type="button"
              role="tab"
              class="gs-tab"
              :class="{ active: effectiveTab === tab.id }"
              :aria-selected="effectiveTab === tab.id"
              @click="selectTab(tab.id)"
            >
              <span>{{ tab.label }}</span>
              <span v-if="outcome.hasQuery" class="gs-tab-count">{{ outcome.counts[tab.id] ?? 0 }}</span>
            </button>
          </div>

          <button
            v-if="outcome.skippedMissingVaults.length && scope === 'all'"
            type="button"
            class="gs-missing-pill"
            title="前往全部库总览处理失效路径"
            @click="emit('close'); emit('open-missing-hub')"
          >
            已跳过 {{ outcome.skippedMissingVaults.length }} 个失效库
          </button>
        </div>

        <div class="gs-body">
          <div ref="resultsRef" class="gs-results" role="listbox" aria-label="搜索结果">
            <div v-if="loading && !snapshots.length" class="gs-empty">
              <span class="gs-empty-title">正在索引本地库…</span>
            </div>

            <template v-else-if="!outcome.hasQuery">
              <div v-if="recentQueries.length" class="gs-zero-section">
                <div class="gs-group-head"><span>最近搜索</span></div>
                <div class="gs-chip-row">
                  <span v-for="recent in recentQueries" :key="recent" class="gs-chip">
                    <button type="button" @click="fillQuery(recent)">{{ recent }}</button>
                    <button type="button" class="gs-chip-x" aria-label="移除" @click.stop="deleteRecent(recent)">×</button>
                  </span>
                </div>
              </div>

              <div class="gs-zero-section">
                <div class="gs-group-head"><span>筛选语法</span></div>
                <div class="gs-chip-row">
                  <button type="button" class="gs-chip syntax" @click="fillQuery(firstVaultHint)">{{ firstVaultHint.trim() }}</button>
                  <button type="button" class="gs-chip syntax" @click="fillQuery('ext:txt')">ext:txt</button>
                  <button type="button" class="gs-chip syntax" @click="fillQuery('in:title ')">in:title</button>
                  <button type="button" class="gs-chip syntax" @click="fillQuery('is:trash ')">is:trash</button>
                  <button type="button" class="gs-chip syntax" @click="fillQuery('>')">> 命令</button>
                </div>
              </div>

              <template v-if="flatHits.length">
                <div class="gs-group-head">
                  <span>库内笔记</span>
                  <span>{{ flatHits.length }}</span>
                </div>
                <button
                  v-for="(hit, idx) in flatHits"
                  :key="hit.id"
                  type="button"
                  role="option"
                  class="gs-row"
                  :class="{ focused: idx === focusIndex }"
                  :aria-selected="idx === focusIndex"
                  :style="{ '--row-color': hit.color }"
                  @mouseenter="focusIndex = idx"
                  @click="activateHit(hit, false)"
                >
                  <span class="gs-row-strip" aria-hidden="true" />
                  <span class="gs-row-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24"><path d="M6 3h8l4 4v14H6zM14 3v4h4" /></svg>
                  </span>
                  <span class="gs-row-main">
                    <span class="gs-row-title">
                      <span class="gs-row-title-text">{{ hit.title }}</span>
                      <span v-if="hit.ext" class="gs-ext-tag">{{ hit.ext }}</span>
                    </span>
                    <span class="gs-row-meta">
                      <span v-if="hit.vaultLabel" class="gs-vault-chip">
                        <span class="gs-vault-dot" />{{ hit.vaultLabel }}
                      </span>
                      <span class="gs-row-path">{{ hit.path }}</span>
                    </span>
                    <span v-if="hit.snippet" class="gs-snippet">{{ hit.snippet }}</span>
                  </span>
                  <span class="gs-row-aside" />
                </button>
              </template>
              <div v-else class="gs-empty">
                <span class="gs-empty-sub">输入关键词跨库搜索，或输入 > 执行命令</span>
              </div>
            </template>

            <div v-else-if="!flatHits.length" class="gs-empty">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.5-3.5" />
              </svg>
              <span class="gs-empty-title">
                {{ trashLoading ? '正在扫描回收站…' : '没有找到匹配结果' }}
              </span>
              <div v-if="!trashLoading" class="gs-empty-actions">
                <button
                  v-if="scope !== 'all' && entries.length > 1"
                  type="button"
                  class="gs-pv-btn is-primary"
                  @click="scope = 'all'; focusIndex = 0"
                >
                  在全部库中搜索
                </button>
                <button
                  v-if="titleOnly"
                  type="button"
                  class="gs-pv-btn"
                  @click="titleOnly = false; focusIndex = 0"
                >
                  改为搜全文
                </button>
                <button
                  v-if="!includeTrash && !outcome.parsed.isTrash"
                  type="button"
                  class="gs-pv-btn"
                  @click="includeTrash = true; focusIndex = 0"
                >
                  包含回收站重搜
                </button>
                <button
                  v-if="effectiveTab !== 'all'"
                  type="button"
                  class="gs-pv-btn"
                  @click="selectTab('all')"
                >
                  查看全部分类
                </button>
              </div>
            </div>

            <template v-else-if="groupedDisplay.grouped">
              <template v-for="group in groupedDisplay.groups" :key="group.type">
                <div class="gs-group-head">
                  <span>{{ group.label }}</span>
                  <span>{{ group.items.length }}</span>
                </div>
                <button
                  v-for="entry in group.items"
                  :key="entry.hit.id"
                  type="button"
                  role="option"
                  class="gs-row"
                  :class="{ focused: entry.index === focusIndex }"
                  :aria-selected="entry.index === focusIndex"
                  :style="{ '--row-color': entry.hit.color }"
                  @mouseenter="focusIndex = entry.index"
                  @click="activateHit(entry.hit, false)"
                >
                  <span class="gs-row-strip" aria-hidden="true" />
                  <span class="gs-row-icon" aria-hidden="true">
                    <svg v-if="entry.hit.type === 'note'" viewBox="0 0 24 24"><path d="M6 3h8l4 4v14H6zM14 3v4h4" /></svg>
                    <svg v-else-if="entry.hit.type === 'heading'" viewBox="0 0 24 24"><path d="M5 6v12M13 6v12M5 12h8M17 10h2v8" /></svg>
                    <svg v-else-if="entry.hit.type === 'dir'" viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>
                    <svg v-else-if="entry.hit.type === 'attachment' && entry.hit.attachmentKind === 'audio'" viewBox="0 0 24 24"><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></svg>
                    <svg v-else-if="entry.hit.type === 'attachment' && entry.hit.attachmentKind === 'video'" viewBox="0 0 24 24"><rect x="3" y="5" width="14" height="14" rx="2" /><path d="m17 10 4-2.5v9L17 14" /></svg>
                    <svg v-else-if="entry.hit.type === 'attachment'" viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><circle cx="9" cy="10" r="1.6" /><path d="m4.5 17 4.4-4.4 3 3L15.5 12l4 4.5" /></svg>
                    <svg v-else-if="entry.hit.type === 'vault'" viewBox="0 0 24 24"><rect x="4" y="4" width="6.5" height="6.5" rx="1.5" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" /><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" /></svg>
                    <svg v-else-if="entry.hit.type === 'trash'" viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></svg>
                    <svg v-else-if="entry.hit.action?.subType === 'setting'" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1Z" /></svg>
                    <svg v-else viewBox="0 0 24 24"><path d="m7 9 4 3-4 3M13 15h4" /><rect x="3" y="4" width="18" height="16" rx="2" /></svg>
                  </span>
                  <span class="gs-row-main">
                    <span class="gs-row-title">
                      <span class="gs-row-title-text">
                        <template v-for="(part, partIndex) in partsFor(entry.hit.title)" :key="partIndex">
                          <mark v-if="part.mark">{{ part.text }}</mark>
                          <template v-else>{{ part.text }}</template>
                        </template>
                      </span>
                      <span v-if="entry.hit.type === 'trash'" class="gs-ext-tag trash">回收站</span>
                      <span v-else-if="entry.hit.ext" class="gs-ext-tag">{{ entry.hit.ext }}</span>
                    </span>
                    <span class="gs-row-meta">
                      <span v-if="entry.hit.vaultLabel && entry.hit.type !== 'vault'" class="gs-vault-chip">
                        <span class="gs-vault-dot" />{{ entry.hit.vaultLabel }}
                      </span>
                      <span class="gs-row-path">
                        <template v-for="(part, partIndex) in partsFor(entry.hit.path)" :key="partIndex">
                          <mark v-if="part.mark">{{ part.text }}</mark>
                          <template v-else>{{ part.text }}</template>
                        </template>
                      </span>
                    </span>
                    <span v-if="entry.hit.snippet && entry.hit.type !== 'action'" class="gs-snippet">
                      <template v-for="(part, partIndex) in partsFor(entry.hit.snippet)" :key="partIndex">
                        <mark v-if="part.mark">{{ part.text }}</mark>
                        <template v-else>{{ part.text }}</template>
                      </template>
                    </span>
                  </span>
                  <span class="gs-row-aside">
                    <span v-if="entry.hit.matchCount > 0" class="gs-hit-badge">{{ entry.hit.matchCount }} 处</span>
                    <kbd v-else-if="entry.hit.action?.shortcut">{{ entry.hit.action.shortcut }}</kbd>
                  </span>
                </button>
              </template>
            </template>

            <template v-else>
              <button
                v-for="(hit, idx) in flatHits"
                :key="hit.id"
                type="button"
                role="option"
                class="gs-row"
                :class="{ focused: idx === focusIndex }"
                :aria-selected="idx === focusIndex"
                :style="{ '--row-color': hit.color }"
                @mouseenter="focusIndex = idx"
                @click="activateHit(hit, false)"
              >
                <span class="gs-row-strip" aria-hidden="true" />
                <span class="gs-row-icon" aria-hidden="true">
                  <svg v-if="hit.type === 'note'" viewBox="0 0 24 24"><path d="M6 3h8l4 4v14H6zM14 3v4h4" /></svg>
                  <svg v-else-if="hit.type === 'heading'" viewBox="0 0 24 24"><path d="M5 6v12M13 6v12M5 12h8M17 10h2v8" /></svg>
                  <svg v-else-if="hit.type === 'dir'" viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>
                  <svg v-else-if="hit.type === 'attachment' && hit.attachmentKind === 'audio'" viewBox="0 0 24 24"><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></svg>
                  <svg v-else-if="hit.type === 'attachment' && hit.attachmentKind === 'video'" viewBox="0 0 24 24"><rect x="3" y="5" width="14" height="14" rx="2" /><path d="m17 10 4-2.5v9L17 14" /></svg>
                  <svg v-else-if="hit.type === 'attachment'" viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><circle cx="9" cy="10" r="1.6" /><path d="m4.5 17 4.4-4.4 3 3L15.5 12l4 4.5" /></svg>
                  <svg v-else-if="hit.type === 'vault'" viewBox="0 0 24 24"><rect x="4" y="4" width="6.5" height="6.5" rx="1.5" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" /><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" /></svg>
                  <svg v-else-if="hit.type === 'trash'" viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></svg>
                  <svg v-else-if="hit.action?.subType === 'setting'" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1Z" /></svg>
                  <svg v-else viewBox="0 0 24 24"><path d="m7 9 4 3-4 3M13 15h4" /><rect x="3" y="4" width="18" height="16" rx="2" /></svg>
                </span>
                <span class="gs-row-main">
                  <span class="gs-row-title">
                    <span class="gs-row-title-text">
                      <template v-for="(part, partIndex) in partsFor(hit.title)" :key="partIndex">
                        <mark v-if="part.mark">{{ part.text }}</mark>
                        <template v-else>{{ part.text }}</template>
                      </template>
                    </span>
                    <span v-if="hit.type === 'trash'" class="gs-ext-tag trash">回收站</span>
                    <span v-else-if="hit.ext" class="gs-ext-tag">{{ hit.ext }}</span>
                  </span>
                  <span class="gs-row-meta">
                    <span v-if="hit.vaultLabel && hit.type !== 'vault'" class="gs-vault-chip">
                      <span class="gs-vault-dot" />{{ hit.vaultLabel }}
                    </span>
                    <span class="gs-row-path">
                      <template v-for="(part, partIndex) in partsFor(hit.path)" :key="partIndex">
                        <mark v-if="part.mark">{{ part.text }}</mark>
                        <template v-else>{{ part.text }}</template>
                      </template>
                    </span>
                  </span>
                  <span v-if="hit.snippet && hit.type !== 'action'" class="gs-snippet">
                    <template v-for="(part, partIndex) in partsFor(hit.snippet)" :key="partIndex">
                      <mark v-if="part.mark">{{ part.text }}</mark>
                      <template v-else>{{ part.text }}</template>
                    </template>
                  </span>
                </span>
                <span class="gs-row-aside">
                  <span v-if="hit.matchCount > 0" class="gs-hit-badge">{{ hit.matchCount }} 处</span>
                  <kbd v-else-if="hit.action?.shortcut">{{ hit.action.shortcut }}</kbd>
                </span>
              </button>
            </template>
          </div>

          <aside class="gs-preview" aria-label="结果预览">
            <div v-if="!focusedHit" class="gs-empty">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <rect x="3" y="4" width="18" height="16" rx="2" />
                <path d="M9 4v16" />
              </svg>
              <span class="gs-empty-sub">选中左侧条目在此预览</span>
            </div>

            <template v-else-if="focusedHit.type === 'note' || focusedHit.type === 'heading'">
              <div class="gs-pv-head">
                <div class="gs-pv-title-block">
                  <div class="gs-pv-crumb">
                    <span v-if="focusedHit.vaultLabel" class="gs-vault-chip" :style="{ '--row-color': focusedHit.color }">
                      <span class="gs-vault-dot" />{{ focusedHit.vaultLabel }}
                    </span>
                    <span class="gs-row-path">{{ focusedHit.path }}</span>
                  </div>
                  <h3 class="gs-pv-title">{{ focusedHit.type === 'heading' ? focusedHit.headingText : focusedHit.title }}</h3>
                </div>
                <div class="gs-pv-actions">
                  <button type="button" class="gs-pv-btn" @click="activateHit(focusedHit, true)">编辑</button>
                  <button type="button" class="gs-pv-btn is-primary" @click="activateHit(focusedHit, false)">
                    {{ isCrossVault(focusedHit) ? '切库打开' : '打开' }}
                  </button>
                </div>
              </div>
              <div ref="previewBodyRef" class="gs-pv-body">
                <div v-if="focusedHit.ext === '.md'" class="gs-pv-md">
                  <template v-for="(block, blockIdx) in previewMarkdownBlocks" :key="blockIdx">
                    <h1 v-if="block.kind === 'h1'" :class="{ 'is-target': block.isTarget }">
                      <template v-for="(part, partIdx) in partsFor(block.text)" :key="partIdx">
                        <mark v-if="part.mark">{{ part.text }}</mark>
                        <template v-else>{{ part.text }}</template>
                      </template>
                    </h1>
                    <h2 v-else-if="block.kind === 'h2'" :class="{ 'is-target': block.isTarget }">
                      <template v-for="(part, partIdx) in partsFor(block.text)" :key="partIdx">
                        <mark v-if="part.mark">{{ part.text }}</mark>
                        <template v-else>{{ part.text }}</template>
                      </template>
                    </h2>
                    <h3 v-else-if="block.kind === 'h3'" :class="{ 'is-target': block.isTarget }">
                      <template v-for="(part, partIdx) in partsFor(block.text)" :key="partIdx">
                        <mark v-if="part.mark">{{ part.text }}</mark>
                        <template v-else>{{ part.text }}</template>
                      </template>
                    </h3>
                    <blockquote v-else-if="block.kind === 'quote'">
                      <template v-for="(part, partIdx) in partsFor(block.text)" :key="partIdx">
                        <mark v-if="part.mark">{{ part.text }}</mark>
                        <template v-else>{{ part.text }}</template>
                      </template>
                    </blockquote>
                    <p v-else-if="block.kind === 'li'" class="gs-pv-li">
                      •
                      <template v-for="(part, partIdx) in partsFor(block.text)" :key="partIdx">
                        <mark v-if="part.mark">{{ part.text }}</mark>
                        <template v-else>{{ part.text }}</template>
                      </template>
                    </p>
                    <p v-else>
                      <template v-for="(part, partIdx) in partsFor(block.text)" :key="partIdx">
                        <mark v-if="part.mark">{{ part.text }}</mark>
                        <template v-else>{{ part.text }}</template>
                      </template>
                    </p>
                  </template>
                  <p v-if="!previewMarkdownBlocks.length" class="gs-empty-sub">空白笔记</p>
                </div>
                <pre v-else class="gs-pv-plain"><template v-for="(part, partIdx) in partsFor(previewBodyFor(focusedHit))" :key="partIdx"><mark v-if="part.mark">{{ part.text }}</mark><template v-else>{{ part.text }}</template></template></pre>
              </div>
            </template>

            <template v-else-if="focusedHit.type === 'dir'">
              <div class="gs-pv-head">
                <div class="gs-pv-title-block">
                  <div class="gs-pv-crumb">
                    <span v-if="focusedHit.vaultLabel" class="gs-vault-chip" :style="{ '--row-color': focusedHit.color }">
                      <span class="gs-vault-dot" />{{ focusedHit.vaultLabel }}
                    </span>
                    <span class="gs-row-path">{{ focusedHit.path }}</span>
                  </div>
                  <h3 class="gs-pv-title">{{ focusedHit.title }}</h3>
                </div>
                <div class="gs-pv-actions">
                  <button type="button" class="gs-pv-btn is-primary" @click="activateHit(focusedHit, false)">
                    {{ isCrossVault(focusedHit) ? '切库定位' : '定位目录' }}
                  </button>
                </div>
              </div>
              <div ref="previewBodyRef" class="gs-pv-body">
                <div v-if="focusedHit.dirChildren?.length" class="gs-pv-list">
                  <button
                    v-for="child in focusedHit.dirChildren"
                    :key="child.path"
                    type="button"
                    class="gs-pv-list-item"
                    @click="child.kind === 'note' ? openChildNote(focusedHit.vaultRootPath, child.path) : activateHit(focusedHit, false)"
                  >
                    <span>{{ child.name }}</span>
                    <span class="gs-ext-tag">{{ child.kind === 'dir' ? '目录' : (child.ext || '文件') }}</span>
                  </button>
                </div>
                <p v-else class="gs-empty-sub">空目录</p>
              </div>
            </template>

            <template v-else-if="focusedHit.type === 'attachment'">
              <div class="gs-pv-head">
                <div class="gs-pv-title-block">
                  <div class="gs-pv-crumb">
                    <span v-if="focusedHit.vaultLabel" class="gs-vault-chip" :style="{ '--row-color': focusedHit.color }">
                      <span class="gs-vault-dot" />{{ focusedHit.vaultLabel }}
                    </span>
                    <span class="gs-row-path">{{ focusedHit.path }}</span>
                  </div>
                  <h3 class="gs-pv-title">{{ focusedHit.title }}</h3>
                </div>
                <div class="gs-pv-actions">
                  <button type="button" class="gs-pv-btn" @click="copyAttachmentMarkdown(focusedHit)">复制引用</button>
                  <button type="button" class="gs-pv-btn is-primary" @click="activateHit(focusedHit, false)">
                    {{ isCrossVault(focusedHit) ? '切库查看' : '打开附件' }}
                  </button>
                </div>
              </div>
              <div ref="previewBodyRef" class="gs-pv-body">
                <div class="gs-pv-attach-box">
                  <svg v-if="focusedHit.attachmentKind === 'audio'" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></svg>
                  <svg v-else-if="focusedHit.attachmentKind === 'video'" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="14" height="14" rx="2" /><path d="m17 10 4-2.5v9L17 14" /></svg>
                  <svg v-else viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><circle cx="9" cy="10" r="1.6" /><path d="m4.5 17 4.4-4.4 3 3L15.5 12l4 4.5" /></svg>
                  <span class="gs-empty-sub">
                    {{ focusedHit.attachmentKind === 'video' ? '视频附件' : focusedHit.attachmentKind === 'audio' ? '音频附件' : '图片附件' }}
                    · {{ formatAttachmentSize(focusedHit.attachmentSizeBytes ?? 0) }}
                    <template v-if="focusedHit.attachmentModifiedAt"> · {{ formatDateShort(focusedHit.attachmentModifiedAt) }}</template>
                  </span>
                </div>
                <div class="gs-group-head gs-group-head-flush"><span>引用此附件的笔记</span></div>
                <div v-if="focusedHit.attachmentRefs?.length" class="gs-pv-list">
                  <button
                    v-for="refPath in focusedHit.attachmentRefs"
                    :key="refPath"
                    type="button"
                    class="gs-pv-list-item"
                    @click="openChildNote(focusedHit.vaultRootPath, refPath)"
                  >
                    <span class="gs-row-path">{{ refPath }}</span>
                  </button>
                </div>
                <p v-else class="gs-empty-sub">暂无笔记引用</p>
              </div>
            </template>

            <template v-else-if="focusedHit.type === 'vault'">
              <div class="gs-pv-head">
                <div class="gs-pv-title-block">
                  <div class="gs-pv-crumb"><span class="gs-row-path">{{ focusedHit.vaultRootPath }}</span></div>
                  <h3 class="gs-pv-title">{{ focusedHit.title }}</h3>
                </div>
                <div class="gs-pv-actions">
                  <button type="button" class="gs-pv-btn is-primary" @click="activateHit(focusedHit, false)">
                    {{ focusedHit.vaultMissing ? '处理失效路径' : isCrossVault(focusedHit) ? '切换至此库' : '回到当前库' }}
                  </button>
                </div>
              </div>
              <div ref="previewBodyRef" class="gs-pv-body">
                <div class="gs-pv-meta-grid">
                  <div class="gs-pv-stat">
                    <span>笔记数</span>
                    <strong>{{ focusedHit.vaultNoteCount ?? 0 }} 篇</strong>
                  </div>
                  <div class="gs-pv-stat">
                    <span>状态</span>
                    <strong>{{ focusedHit.vaultMissing ? '路径不存在' : (focusedHit.vaultSyncLabel || '仅本地') }}</strong>
                  </div>
                </div>
                <div v-if="!focusedHit.vaultMissing && focusedHit.vaultRecentNotes?.length" class="gs-pv-list">
                  <button
                    v-for="noteItem in focusedHit.vaultRecentNotes"
                    :key="noteItem.path"
                    type="button"
                    class="gs-pv-list-item"
                    @click="openChildNote(focusedHit.vaultRootPath, noteItem.path)"
                  >
                    <span>{{ noteItem.name }}</span>
                    <span class="gs-ext-tag">{{ noteItem.ext }}</span>
                  </button>
                </div>
              </div>
            </template>

            <template v-else-if="focusedHit.type === 'trash' && focusedHit.trashEntry">
              <div class="gs-pv-head">
                <div class="gs-pv-title-block">
                  <div class="gs-pv-crumb">
                    <span v-if="focusedHit.vaultLabel" class="gs-vault-chip" :style="{ '--row-color': focusedHit.color }">
                      <span class="gs-vault-dot" />{{ focusedHit.vaultLabel }}
                    </span>
                    <span class="gs-ext-tag trash">回收站</span>
                  </div>
                  <h3 class="gs-pv-title">{{ focusedHit.title }}</h3>
                </div>
                <div class="gs-pv-actions">
                  <button type="button" class="gs-pv-btn is-primary" @click="activateHit(focusedHit, true)">
                    还原到原路径
                  </button>
                </div>
              </div>
              <div ref="previewBodyRef" class="gs-pv-body">
                <div class="gs-pv-stat gs-pv-stat-gap">
                  <span>原路径</span>
                  <strong class="gs-row-path">{{ focusedHit.trashEntry.originalPath }}</strong>
                </div>
                <pre v-if="focusedHit.trashPreview" class="gs-pv-plain"><template v-for="(part, partIdx) in partsFor(focusedHit.trashPreview)" :key="partIdx"><mark v-if="part.mark">{{ part.text }}</mark><template v-else>{{ part.text }}</template></template></pre>
              </div>
            </template>

            <template v-else-if="focusedHit.action">
              <div class="gs-pv-head">
                <div class="gs-pv-title-block">
                  <div class="gs-pv-crumb">
                    <span>{{ focusedHit.action.subType === 'setting' ? '设置分区' : '可执行命令' }}</span>
                    <kbd v-if="focusedHit.action.shortcut">{{ focusedHit.action.shortcut }}</kbd>
                  </div>
                  <h3 class="gs-pv-title">{{ focusedHit.title }}</h3>
                </div>
                <div class="gs-pv-actions">
                  <button type="button" class="gs-pv-btn is-primary" @click="activateHit(focusedHit, false)">
                    {{ focusedHit.action.subType === 'setting' ? '前往设置' : '执行' }}
                  </button>
                </div>
              </div>
              <div ref="previewBodyRef" class="gs-pv-body">
                <div class="gs-pv-stat">
                  <span>所属模块</span>
                  <strong>{{ focusedHit.action.subtitle }}</strong>
                </div>
              </div>
            </template>
          </aside>
        </div>

        <div class="gs-foot">
          <div class="gs-foot-keys">
            <span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>
            <span><kbd>↵</kbd> 打开</span>
            <span><kbd>⌘↵</kbd> 直接编辑</span>
            <span><kbd>Tab</kbd> 切分类</span>
          </div>
          <span>
            {{
              outcome.hasQuery
                ? `共 ${flatHits.length} 项 · ${outcome.availableVaultCount} 个可用库`
                : `${outcome.availableVaultCount} 个可用库可检索`
            }}
          </span>
        </div>
      </div>
    </div>
  </Teleport>
</template>
