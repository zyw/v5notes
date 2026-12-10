<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { computeLineDiff, type DiffLine } from '../sync/diff'
import type { SyncEngine } from '../sync/engine'
import type { VaultFileContent, VaultFileVersion } from '../sync/types'

const props = defineProps<{
  open: boolean
  engine: SyncEngine | null
  loggedIn: boolean
  cloudVaultId: string | null
  notePath: string
  noteTitle: string
  currentContent: string
}>()

const emit = defineEmits<{
  close: []
  restore: [content: string, rev: number]
  'open-settings': []
}>()

const loadingList = ref(false)
const listError = ref<string | null>(null)
const versions = ref<VaultFileVersion[]>([])

const selectedRev = ref<number | null>(null)
const loadingContent = ref(false)
const contentError = ref<string | null>(null)
const previewCache = ref<Record<number, VaultFileContent>>({})
const confirmingRestore = ref(false)
const viewMode = ref<'preview' | 'diff'>('preview')
const changesOnly = ref(false)

let listReqSeq = 0
let contentReqSeq = 0

const latestRev = computed(() => (versions.value.length > 0 ? versions.value[0].rev : null))

const selectedVersion = computed(() =>
  versions.value.find((item) => item.rev === selectedRev.value) ?? null,
)

const selectedContent = computed<VaultFileContent | null>(() => {
  if (selectedRev.value == null) return null
  return previewCache.value[selectedRev.value] ?? null
})

/**
 * Diff from the selected historical snapshot (old, `-`) to the current editor content (new, `+`),
 * matching standard version-control semantics: lines added since the snapshot are `+`, deleted are `-`.
 */
const diffResult = computed(() => {
  if (!selectedContent.value) return null
  return computeLineDiff(selectedContent.value.body ?? '', props.currentContent)
})

const sameAsCurrent = computed(() => {
  if (!diffResult.value) return false
  return diffResult.value.identical
})

type DiffDisplayRow =
  | { type: 'line'; line: DiffLine; key: string }
  | { type: 'fold'; skipped: number; key: string }

const CONTEXT_RADIUS = 3

const displayedDiffRows = computed<DiffDisplayRow[]>(() => {
  const result = diffResult.value
  if (!result) return []
  const lines = result.lines
  if (!changesOnly.value || result.identical) {
    return lines.map((line, idx) => ({ type: 'line', line, key: `l-${idx}` }))
  }

  const keep = new Uint8Array(lines.length)
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].kind !== 'context') {
      const start = Math.max(0, i - CONTEXT_RADIUS)
      const end = Math.min(lines.length - 1, i + CONTEXT_RADIUS)
      for (let k = start; k <= end; k++) keep[k] = 1
    }
  }

  const rows: DiffDisplayRow[] = []
  let i = 0
  while (i < lines.length) {
    if (keep[i]) {
      rows.push({ type: 'line', line: lines[i], key: `l-${i}` })
      i++
    } else {
      const start = i
      while (i < lines.length && !keep[i]) i++
      rows.push({ type: 'fold', skipped: i - start, key: `f-${start}` })
    }
  }
  return rows
})

function formatTime(iso: string | null | undefined): string {
  if (!iso) return '未知时间'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function shortHash(hash: string | null | undefined): string {
  if (!hash) return ''
  return hash.replace(/^sha256:/i, '').slice(0, 8)
}

async function loadVersions() {
  if (!props.open) return
  listError.value = null
  contentError.value = null
  confirmingRestore.value = false
  versions.value = []
  selectedRev.value = null
  previewCache.value = {}

  if (!props.loggedIn || !props.cloudVaultId || !props.engine || !props.notePath) {
    return
  }

  const reqId = ++listReqSeq
  loadingList.value = true
  try {
    const items = await props.engine.listFileVersions(props.notePath)
    if (reqId !== listReqSeq) return
    versions.value = [...items].sort((a, b) => b.rev - a.rev)
    if (versions.value.length > 0) {
      await selectVersion(versions.value[0].rev)
    }
  } catch (err) {
    if (reqId !== listReqSeq) return
    listError.value = err instanceof Error ? err.message : '加载版本历史失败'
  } finally {
    if (reqId === listReqSeq) {
      loadingList.value = false
    }
  }
}

async function selectVersion(rev: number) {
  selectedRev.value = rev
  confirmingRestore.value = false
  contentError.value = null

  if (previewCache.value[rev] || !props.engine || !props.notePath) return

  const reqId = ++contentReqSeq
  loadingContent.value = true
  try {
    const data = await props.engine.getFileVersionContent(props.notePath, rev)
    if (reqId !== contentReqSeq) return
    if (!data) {
      contentError.value = '当前笔记库未绑定云端，无法读取历史版本内容'
      return
    }
    previewCache.value = { ...previewCache.value, [rev]: data }
  } catch (err) {
    if (reqId !== contentReqSeq) return
    contentError.value = err instanceof Error ? err.message : '加载版本内容失败'
  } finally {
    if (reqId === contentReqSeq) {
      loadingContent.value = false
    }
  }
}

function triggerRestore() {
  if (!selectedContent.value || selectedRev.value == null || sameAsCurrent.value) return
  const restoredBody = selectedContent.value.body ?? ''
  if (!confirmingRestore.value) {
    confirmingRestore.value = true
    return
  }
  confirmingRestore.value = false
  emit('restore', restoredBody, selectedRev.value)
}

function onKeydown(e: KeyboardEvent) {
  if (!props.open) return
  if (e.key === 'Escape') {
    e.preventDefault()
    if (confirmingRestore.value) {
      confirmingRestore.value = false
    } else {
      emit('close')
    }
  }
}

watch(
  () => [props.open, props.notePath, props.cloudVaultId, props.loggedIn] as const,
  ([isOpen]) => {
    if (isOpen) {
      window.addEventListener('keydown', onKeydown)
      void loadVersions()
    } else {
      window.removeEventListener('keydown', onKeydown)
      confirmingRestore.value = false
    }
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="modal-root history-modal-root" role="dialog" aria-modal="true" aria-labelledby="history-dialog-title">
      <div class="modal-backdrop" @click="emit('close')" />
      <div class="modal-card history-card">
        <header class="history-header">
          <div class="history-head-lead">
            <span class="history-head-ico" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <path d="M3.5 12a8.5 8.5 0 1 0 2.5-6.05L3.5 8.5" />
                <path d="M3.5 4.2v4.3h4.3" />
                <path d="M12 7.5v4.8l3.2 1.9" />
              </svg>
            </span>
            <div class="history-title-group">
              <div class="history-title-row">
                <h3 id="history-dialog-title">版本历史</h3>
                <span v-if="versions.length > 0" class="history-count-pill">共 {{ versions.length }} 个版本</span>
              </div>
              <p class="history-subtitle" :title="notePath">{{ noteTitle || notePath }}</p>
            </div>
          </div>
          <div class="history-header-actions">
            <button
              v-if="loggedIn && cloudVaultId"
              type="button"
              class="hist-btn hist-btn--ghost"
              :disabled="loadingList"
              @click="loadVersions"
            >
              <svg class="refresh-ico" :class="{ spinning: loadingList }" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M13.5 8a5.5 5.5 0 1 1-1.45-3.72L13.5 5.7" />
                <path d="M13.5 2.8v2.9h-2.9" />
              </svg>
              <span>{{ loadingList ? '刷新中…' : '刷新' }}</span>
            </button>
            <button type="button" class="history-close" aria-label="关闭" @click="emit('close')">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="m6 6 12 12M18 6 6 18" />
              </svg>
            </button>
          </div>
        </header>

        <div v-if="!loggedIn || !cloudVaultId" class="history-empty-state">
          <span class="empty-ico" aria-hidden="true">
            <svg viewBox="0 0 24 24">
              <path d="M6.5 19h11a4 4 0 0 0 .8-7.92A5.5 5.5 0 0 0 7.6 9.5 3.75 3.75 0 0 0 6.5 19Z" />
            </svg>
          </span>
          <p class="empty-title">{{ !loggedIn ? '请先登录云端账号' : '当前笔记库尚未开启云同步' }}</p>
          <p class="empty-desc">
            版本历史由云端同步服务自动记录，开启同步并上传笔记后即可随时预览与恢复历史快照。
          </p>
          <button type="button" class="hist-btn hist-btn--primary" @click="emit('open-settings')">
            前往同步设置
          </button>
        </div>

        <div v-else-if="loadingList && versions.length === 0" class="history-empty-state">
          <span class="empty-ico" aria-hidden="true">
            <svg class="spinning" viewBox="0 0 24 24">
              <path d="M21 12a9 9 0 1 1-6.22-8.56" />
            </svg>
          </span>
          <p class="empty-title">正在加载版本历史…</p>
        </div>

        <div v-else-if="listError" class="history-empty-state">
          <span class="empty-ico empty-ico--danger" aria-hidden="true">
            <svg viewBox="0 0 24 24">
              <circle cx="12" cy="12" r="9" />
              <path d="M12 8v4.5M12 16h.01" />
            </svg>
          </span>
          <p class="empty-title error-text">{{ listError }}</p>
          <button type="button" class="hist-btn hist-btn--ghost" @click="loadVersions">重试</button>
        </div>

        <div v-else-if="versions.length === 0" class="history-empty-state">
          <span class="empty-ico" aria-hidden="true">
            <svg viewBox="0 0 24 24">
              <path d="M3.5 12a8.5 8.5 0 1 0 2.5-6.05L3.5 8.5" />
              <path d="M3.5 4.2v4.3h4.3" />
              <path d="M12 7.5v4.8l3.2 1.9" />
            </svg>
          </span>
          <p class="empty-title">暂无历史版本</p>
          <p class="empty-desc">
            当前笔记在云端还没有可回溯的历史快照；后续同步产生变更后将在此显示。
          </p>
        </div>

        <div v-else class="history-body">
          <aside class="version-list" aria-label="历史版本列表">
            <div class="version-list-head">
              <span>云端快照</span>
            </div>
            <div class="version-list-scroll">
              <button
                v-for="item in versions"
                :key="item.rev"
                type="button"
                class="version-item"
                :class="{ active: item.rev === selectedRev }"
                @click="selectVersion(item.rev)"
              >
                <span class="version-accent-bar" aria-hidden="true" />
                <div class="version-item-top">
                  <span class="version-rev-group">
                    <span class="version-rev">v{{ item.rev }}</span>
                    <span v-if="item.rev === latestRev" class="version-latest-tag">最新</span>
                  </span>
                  <span class="version-size">{{ formatBytes(item.size) }}</span>
                </div>
                <div class="version-time">{{ formatTime(item.capturedAt) }}</div>
                <div v-if="item.contentHash" class="version-hash">#{{ shortHash(item.contentHash) }}</div>
              </button>
            </div>
          </aside>

          <section class="version-preview">
            <div class="preview-bar">
              <div class="preview-meta">
                <template v-if="selectedVersion">
                  <strong class="preview-rev-label">v{{ selectedVersion.rev }}</strong>
                  <span class="meta-sep">·</span>
                  <span class="preview-time">{{ formatTime(selectedVersion.capturedAt) }}</span>
                  <span v-if="selectedContent && sameAsCurrent" class="badge-same">
                    <i aria-hidden="true" />
                    与当前一致
                  </span>
                  <template v-else-if="selectedContent && diffResult">
                    <span class="badge-diff-add">+{{ diffResult.added }}</span>
                    <span class="badge-diff-del">-{{ diffResult.removed }}</span>
                  </template>
                </template>
              </div>
              <div class="preview-actions">
                <div v-if="selectedContent" class="mode-switch" role="tablist" aria-label="查看模式">
                  <button
                    type="button"
                    role="tab"
                    class="mode-tab"
                    :class="{ active: viewMode === 'preview' }"
                    :aria-selected="viewMode === 'preview'"
                    @click="viewMode = 'preview'"
                  >
                    正文预览
                  </button>
                  <button
                    type="button"
                    role="tab"
                    class="mode-tab"
                    :class="{ active: viewMode === 'diff' }"
                    :aria-selected="viewMode === 'diff'"
                    @click="viewMode = 'diff'"
                  >
                    与当前对比
                  </button>
                </div>
                <template v-if="confirmingRestore">
                  <span class="confirm-hint">将覆盖当前内容并保存</span>
                  <button type="button" class="hist-btn hist-btn--ghost hist-btn--sm" @click="confirmingRestore = false">
                    取消
                  </button>
                  <button type="button" class="hist-btn hist-btn--danger hist-btn--sm" @click="triggerRestore">
                    确认恢复
                  </button>
                </template>
                <button
                  v-else
                  type="button"
                  class="hist-btn"
                  :class="sameAsCurrent ? 'hist-btn--muted' : 'hist-btn--primary'"
                  :disabled="!selectedContent || loadingContent || sameAsCurrent"
                  @click="triggerRestore"
                >
                  {{ sameAsCurrent ? '已是此版本' : '恢复此版本' }}
                </button>
              </div>
            </div>

            <div v-if="loadingContent" class="preview-state">
              <svg class="state-spinner spinning" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M21 12a9 9 0 1 1-6.22-8.56" />
              </svg>
              <span>正在读取版本内容…</span>
            </div>
            <div v-else-if="contentError" class="preview-state error-text">
              <span>{{ contentError }}</span>
              <button
                v-if="selectedRev != null"
                type="button"
                class="hist-btn hist-btn--ghost hist-btn--sm"
                @click="selectVersion(selectedRev)"
              >
                重试
              </button>
            </div>
            <div v-else-if="selectedContent && viewMode === 'diff' && diffResult" class="diff-view">
              <div class="diff-legend">
                <div class="diff-legend-items">
                  <span class="legend-chip legend-del">
                    <span class="legend-sign">-</span>
                    历史版本 v{{ selectedVersion?.rev }}
                  </span>
                  <span class="legend-chip legend-add">
                    <span class="legend-sign">+</span>
                    当前编辑器
                  </span>
                </div>
                <button
                  v-if="!diffResult.identical"
                  type="button"
                  class="diff-filter-btn"
                  :class="{ active: changesOnly }"
                  :aria-pressed="changesOnly"
                  @click="changesOnly = !changesOnly"
                >
                  {{ changesOnly ? '显示全部行' : '仅看变更' }}
                </button>
              </div>
              <div v-if="diffResult.identical" class="diff-identical-banner">
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="m3.5 8.4 3 3 6-6.4" />
                </svg>
                <span>当前编辑器内容与版本 v{{ selectedVersion?.rev }} 完全一致，无差异行</span>
              </div>
              <div class="diff-lines">
                <template v-for="row in displayedDiffRows" :key="row.key">
                  <div v-if="row.type === 'fold'" class="diff-fold-row">
                    <span>··· 省略 {{ row.skipped }} 行未变更内容 ···</span>
                  </div>
                  <div
                    v-else
                    class="diff-line"
                    :class="row.line.kind"
                  >
                    <span class="diff-ln">{{ row.line.oldLine ?? '' }}</span>
                    <span class="diff-ln diff-ln-new">{{ row.line.newLine ?? '' }}</span>
                    <span class="diff-sign">{{ row.line.kind === 'add' ? '+' : row.line.kind === 'remove' ? '-' : '' }}</span>
                    <span class="diff-text">{{ row.line.text || ' ' }}</span>
                  </div>
                </template>
              </div>
            </div>
            <pre v-else-if="selectedContent" class="preview-code">{{ selectedContent.body ?? '' }}</pre>
            <div v-else class="preview-state">选择一个版本以预览内容</div>
          </section>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.history-modal-root {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  font-family: var(--font-ui);
}

.modal-backdrop {
  position: absolute;
  inset: 0;
  background: rgba(18, 16, 14, 0.46);
  backdrop-filter: blur(3px);
}

.history-card {
  position: relative;
  z-index: 1;
  width: min(940px, 94vw);
  height: min(640px, 86vh);
  padding: 0;
  display: flex;
  flex-direction: column;
  background: var(--panel);
  border: 1px solid color-mix(in srgb, var(--line) 92%, transparent);
  border-radius: 16px;
  box-shadow:
    0 24px 64px rgba(24, 34, 28, 0.22),
    0 2px 10px rgba(24, 34, 28, 0.08);
  overflow: hidden;
  color: var(--ink);
  font-family: var(--font-ui);
}

:root[data-color-mode='dark'] .history-card {
  box-shadow:
    0 28px 72px rgba(0, 0, 0, 0.56),
    0 2px 10px rgba(0, 0, 0, 0.36);
}

/* Header */
.history-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 15px 18px 14px;
  border-bottom: 1px solid color-mix(in srgb, var(--line) 76%, transparent);
  background: linear-gradient(
    180deg,
    color-mix(in srgb, var(--surface) 48%, var(--panel)) 0%,
    var(--panel) 100%
  );
  flex-shrink: 0;
}

.history-head-lead {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
  flex: 1;
}

.history-head-ico {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  flex: 0 0 34px;
  display: grid;
  place-items: center;
  background: color-mix(in srgb, var(--accent) 12%, var(--panel));
  border: 1px solid color-mix(in srgb, var(--accent) 24%, var(--line));
  color: var(--accent);
}

.history-head-ico svg {
  width: 17px;
  height: 17px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.75;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.history-title-group {
  min-width: 0;
  display: grid;
  gap: 2px;
}

.history-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.history-title-group h3 {
  margin: 0;
  font-size: 1rem;
  font-weight: 700;
  font-family: var(--font-display);
  letter-spacing: -0.015em;
  line-height: 1.3;
  color: var(--ink);
}

.history-count-pill {
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 0.69rem;
  font-weight: 600;
  color: var(--muted);
  background: color-mix(in srgb, var(--ink) 6%, transparent);
  font-variant-numeric: tabular-nums;
}

.history-subtitle {
  margin: 0;
  font-size: 0.74rem;
  color: var(--muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.history-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.history-close {
  width: 30px;
  height: 30px;
  border-radius: 8px;
  border: none;
  background: transparent;
  display: grid;
  place-items: center;
  color: var(--muted);
  cursor: pointer;
  transition: background 0.14s ease, color 0.14s ease;
}

.history-close:hover {
  background: color-mix(in srgb, var(--ink) 7%, transparent);
  color: var(--ink);
}

.history-close svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.85;
  stroke-linecap: round;
}

/* Empty states */
.history-empty-state {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 36px 24px;
  text-align: center;
  background: var(--bg);
}

.empty-ico {
  width: 44px;
  height: 44px;
  border-radius: 12px;
  display: grid;
  place-items: center;
  background: color-mix(in srgb, var(--accent) 11%, var(--panel));
  border: 1px solid color-mix(in srgb, var(--accent) 20%, var(--line));
  color: var(--accent);
  margin-bottom: 2px;
}

.empty-ico--danger {
  background: var(--danger-bg);
  border-color: color-mix(in srgb, var(--danger) 30%, var(--line));
  color: var(--danger);
}

.empty-ico svg {
  width: 20px;
  height: 20px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.empty-title {
  margin: 0;
  font-size: 0.9rem;
  font-weight: 600;
  color: var(--ink);
}

.empty-desc {
  margin: 0;
  max-width: 380px;
  font-size: 0.78rem;
  line-height: 1.6;
  color: var(--muted);
}

/* Main two-column layout */
.history-body {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 236px 1fr;
}

/* Left version list */
.version-list {
  min-height: 0;
  display: flex;
  flex-direction: column;
  border-right: 1px solid color-mix(in srgb, var(--line) 80%, transparent);
  background: color-mix(in srgb, var(--surface) 65%, var(--panel));
}

.version-list-head {
  padding: 10px 14px 8px;
  font-size: 0.7rem;
  font-weight: 650;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--muted);
  border-bottom: 1px solid color-mix(in srgb, var(--line) 50%, transparent);
}

.version-list-scroll {
  flex: 1;
  overflow-y: auto;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.version-item {
  position: relative;
  width: 100%;
  text-align: left;
  padding: 10px 11px 10px 13px;
  border: 1px solid transparent;
  border-radius: 10px;
  background: transparent;
  color: var(--ink);
  cursor: pointer;
  transition: background 0.14s ease, border-color 0.14s ease, box-shadow 0.14s ease;
}

.version-accent-bar {
  position: absolute;
  left: 4px;
  top: 9px;
  bottom: 9px;
  width: 3px;
  border-radius: 999px;
  background: transparent;
  transition: background 0.14s ease;
}

.version-item:hover {
  background: color-mix(in srgb, var(--panel) 72%, transparent);
  border-color: color-mix(in srgb, var(--line) 75%, transparent);
}

.version-item.active {
  background: var(--panel);
  border-color: color-mix(in srgb, var(--accent) 42%, var(--line));
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.05);
}

.version-item.active .version-accent-bar {
  background: var(--accent);
}

.version-item-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.version-rev-group {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.version-rev {
  font-size: 0.82rem;
  font-weight: 700;
  font-family: var(--font-mono);
  color: var(--ink);
}

.version-latest-tag {
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 0.64rem;
  font-weight: 600;
  background: color-mix(in srgb, var(--accent) 13%, var(--panel));
  color: var(--accent);
}

.version-size {
  font-size: 0.7rem;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}

.version-time {
  margin-top: 4px;
  font-size: 0.72rem;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}

.version-hash {
  margin-top: 3px;
  font-size: 0.68rem;
  font-family: var(--font-mono);
  color: var(--muted);
  opacity: 0.75;
}

/* Right preview & diff area */
.version-preview {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--bg);
}

.preview-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 16px;
  border-bottom: 1px solid color-mix(in srgb, var(--line) 80%, transparent);
  background: var(--panel);
  flex-wrap: wrap;
  flex-shrink: 0;
}

.preview-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 0.76rem;
  color: var(--muted);
  flex-wrap: wrap;
}

.preview-rev-label {
  color: var(--ink);
  font-family: var(--font-mono);
  font-size: 0.82rem;
  font-weight: 700;
}

.preview-time {
  font-variant-numeric: tabular-nums;
}

.meta-sep {
  opacity: 0.45;
}

.badge-same {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-left: 2px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 0.69rem;
  font-weight: 600;
  background: color-mix(in srgb, var(--accent) 11%, var(--panel));
  color: var(--accent);
}

.badge-same i {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
}

.badge-diff-add,
.badge-diff-del {
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 0.7rem;
  font-weight: 600;
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}

.badge-diff-add {
  background: rgba(22, 163, 74, 0.14);
  color: #15803d;
}

.badge-diff-del {
  background: rgba(220, 38, 38, 0.13);
  color: #b91c1c;
}

:root[data-color-mode='dark'] .badge-diff-add {
  background: rgba(34, 197, 94, 0.18);
  color: #4ade80;
}

:root[data-color-mode='dark'] .badge-diff-del {
  background: rgba(248, 113, 113, 0.18);
  color: #f87171;
}

.preview-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.confirm-hint {
  font-size: 0.74rem;
  font-weight: 500;
  color: var(--danger);
}

/* Segmented mode switch */
.mode-switch {
  display: inline-flex;
  padding: 3px;
  border-radius: 9px;
  border: 1px solid color-mix(in srgb, var(--line) 85%, transparent);
  background: color-mix(in srgb, var(--surface) 70%, var(--bg));
}

.mode-tab {
  border: none;
  background: transparent;
  color: var(--muted);
  font-size: 0.73rem;
  font-weight: 550;
  padding: 4px 10px;
  border-radius: 6px;
  cursor: pointer;
  transition: background 0.14s ease, color 0.14s ease, box-shadow 0.14s ease;
}

.mode-tab:hover:not(.active) {
  color: var(--ink);
}

.mode-tab.active {
  background: var(--panel);
  color: var(--ink);
  font-weight: 650;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.09);
}

/* Buttons */
.hist-btn {
  height: 30px;
  padding: 0 12px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  font-family: var(--font-ui);
  font-size: 0.75rem;
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  border: 1px solid transparent;
  transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease, opacity 0.14s ease;
}

.hist-btn--sm {
  height: 28px;
  padding: 0 10px;
  font-size: 0.73rem;
}

.hist-btn--primary {
  background: var(--accent);
  border-color: var(--accent);
  color: #fffefa;
}

.hist-btn--primary:hover:not(:disabled) {
  background: var(--accent-hover);
  border-color: var(--accent-hover);
}

:root[data-color-mode='dark'] .hist-btn--primary {
  color: #10231b;
}

.hist-btn--muted {
  background: color-mix(in srgb, var(--surface) 75%, var(--panel));
  border-color: var(--line);
  color: var(--muted);
}

.hist-btn--ghost {
  background: var(--panel);
  border-color: var(--line);
  color: var(--ink);
}

.hist-btn--ghost:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--accent) 40%, var(--line));
  background: color-mix(in srgb, var(--ink) 4%, var(--panel));
}

.hist-btn--danger {
  background: var(--danger);
  border-color: var(--danger);
  color: #fff;
}

.hist-btn--danger:hover:not(:disabled) {
  opacity: 0.92;
}

.hist-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.refresh-ico {
  width: 13px;
  height: 13px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.75;
  stroke-linecap: round;
  stroke-linejoin: round;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.spinning {
  animation: spin 0.9s linear infinite;
}

/* Preview code */
.preview-code {
  flex: 1;
  margin: 0;
  padding: 18px 20px;
  overflow: auto;
  font-family: var(--font-mono);
  font-size: 13px;
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--ink);
}

.preview-state {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  font-size: 0.8rem;
  color: var(--muted);
}

.state-spinner {
  width: 20px;
  height: 20px;
  fill: none;
  stroke: var(--accent);
  stroke-width: 2;
  stroke-linecap: round;
}

.error-text {
  color: var(--danger);
}

/* Diff viewer */
.diff-view {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: auto;
  font-family: var(--font-mono);
  font-size: 12.5px;
  line-height: 1.65;
}

.diff-legend {
  position: sticky;
  top: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 7px 14px;
  font-family: var(--font-ui);
  font-size: 0.72rem;
  border-bottom: 1px solid color-mix(in srgb, var(--line) 80%, transparent);
  background: color-mix(in srgb, var(--surface) 78%, var(--panel));
  backdrop-filter: blur(4px);
}

.diff-legend-items {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.legend-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-weight: 550;
}

.legend-sign {
  font-family: var(--font-mono);
  font-weight: 700;
}

.legend-del {
  color: #b91c1c;
}

.legend-add {
  color: #15803d;
}

:root[data-color-mode='dark'] .legend-del {
  color: #f87171;
}

:root[data-color-mode='dark'] .legend-add {
  color: #4ade80;
}

.diff-filter-btn {
  padding: 2px 8px;
  border-radius: 6px;
  border: 1px solid var(--line);
  background: var(--panel);
  color: var(--muted);
  font-family: var(--font-ui);
  font-size: 0.7rem;
  font-weight: 550;
  cursor: pointer;
  transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease;
}

.diff-filter-btn:hover {
  color: var(--ink);
  border-color: color-mix(in srgb, var(--accent) 42%, var(--line));
}

.diff-filter-btn.active {
  background: color-mix(in srgb, var(--accent) 12%, var(--panel));
  border-color: color-mix(in srgb, var(--accent) 40%, var(--line));
  color: var(--accent);
}

.diff-identical-banner {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 10px 14px 4px;
  padding: 8px 12px;
  border-radius: 9px;
  border: 1px solid color-mix(in srgb, var(--accent) 26%, var(--line));
  background: color-mix(in srgb, var(--accent) 8%, var(--panel));
  color: var(--accent);
  font-family: var(--font-ui);
  font-size: 0.75rem;
  font-weight: 500;
}

.diff-identical-banner svg {
  width: 14px;
  height: 14px;
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.9;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.diff-lines {
  padding: 6px 0 14px;
}

.diff-fold-row {
  padding: 5px 14px;
  text-align: center;
  font-family: var(--font-ui);
  font-size: 0.7rem;
  color: var(--muted);
  background: color-mix(in srgb, var(--surface) 55%, var(--bg));
  border-top: 1px dashed color-mix(in srgb, var(--line) 70%, transparent);
  border-bottom: 1px dashed color-mix(in srgb, var(--line) 70%, transparent);
  margin: 4px 0;
}

.diff-line {
  display: grid;
  grid-template-columns: 44px 44px 20px 1fr;
  padding: 0 14px 0 4px;
  white-space: pre-wrap;
  word-break: break-word;
}

.diff-line.add {
  background: rgba(22, 163, 74, 0.11);
}

.diff-line.remove {
  background: rgba(220, 38, 38, 0.1);
}

:root[data-color-mode='dark'] .diff-line.add {
  background: rgba(34, 197, 94, 0.15);
}

:root[data-color-mode='dark'] .diff-line.remove {
  background: rgba(248, 113, 113, 0.15);
}

.diff-ln {
  color: var(--muted);
  opacity: 0.62;
  user-select: none;
  text-align: right;
  padding-right: 8px;
  font-variant-numeric: tabular-nums;
}

.diff-ln-new {
  border-right: 1px solid color-mix(in srgb, var(--line) 55%, transparent);
  margin-right: 6px;
}

.diff-sign {
  user-select: none;
  font-weight: 700;
  text-align: center;
  color: var(--muted);
}

.diff-line.add .diff-sign {
  color: #15803d;
}

.diff-line.remove .diff-sign {
  color: #b91c1c;
}

:root[data-color-mode='dark'] .diff-line.add .diff-sign {
  color: #4ade80;
}

:root[data-color-mode='dark'] .diff-line.remove .diff-sign {
  color: #f87171;
}

.diff-text {
  min-width: 0;
}

@media (max-width: 720px) {
  .history-body {
    grid-template-columns: 1fr;
    grid-template-rows: 170px 1fr;
  }

  .version-list {
    border-right: none;
    border-bottom: 1px solid color-mix(in srgb, var(--line) 80%, transparent);
  }
}
</style>
