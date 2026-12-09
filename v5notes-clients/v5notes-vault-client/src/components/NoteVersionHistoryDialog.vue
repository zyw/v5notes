<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { computeLineDiff } from '../sync/diff'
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

let listReqSeq = 0
let contentReqSeq = 0

const selectedVersion = computed(() =>
  versions.value.find((item) => item.rev === selectedRev.value) ?? null,
)

const selectedContent = computed<VaultFileContent | null>(() => {
  if (selectedRev.value == null) return null
  return previewCache.value[selectedRev.value] ?? null
})

const sameAsCurrent = computed(() => {
  if (!selectedContent.value) return false
  return (selectedContent.value.body ?? '') === props.currentContent
})

const diffResult = computed(() => {
  if (!selectedContent.value) return null
  return computeLineDiff(props.currentContent, selectedContent.value.body ?? '')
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
  return hash.slice(0, 8)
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
  if (!selectedContent.value || selectedRev.value == null) return
  const restoredBody = selectedContent.value.body ?? ''
  if (sameAsCurrent.value) {
    emit('restore', restoredBody, selectedRev.value)
    return
  }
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
    <div v-if="open" class="modal-root" role="dialog" aria-modal="true" aria-label="笔记版本历史">
      <div class="modal-backdrop" @click="emit('close')" />
      <div class="modal-card history-card">
        <header class="history-header">
          <div class="history-title-group">
            <h3>版本历史</h3>
            <p class="history-subtitle" :title="notePath">{{ noteTitle || notePath }}</p>
          </div>
          <div class="history-header-actions">
            <button
              v-if="loggedIn && cloudVaultId"
              type="button"
              class="btn-ghost"
              :disabled="loadingList"
              @click="loadVersions"
            >
              {{ loadingList ? '刷新中…' : '刷新' }}
            </button>
            <button type="button" class="icon-close" aria-label="关闭" @click="emit('close')">
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M4 4l8 8M12 4l-8 8" />
              </svg>
            </button>
          </div>
        </header>

        <div v-if="!loggedIn || !cloudVaultId" class="history-empty-state">
          <p class="empty-title">{{ !loggedIn ? '请先登录云端账号' : '当前笔记库尚未开启云同步' }}</p>
          <p class="empty-desc">
            版本历史由云端同步服务自动记录，开启同步并上传笔记后即可随时预览与恢复历史快照。
          </p>
          <button type="button" class="btn-primary" @click="emit('open-settings')">
            前往同步设置
          </button>
        </div>

        <div v-else-if="loadingList && versions.length === 0" class="history-empty-state">
          <p class="empty-title">正在加载版本历史…</p>
        </div>

        <div v-else-if="listError" class="history-empty-state">
          <p class="empty-title error-text">{{ listError }}</p>
          <button type="button" class="btn-ghost" @click="loadVersions">重试</button>
        </div>

        <div v-else-if="versions.length === 0" class="history-empty-state">
          <p class="empty-title">暂无历史版本</p>
          <p class="empty-desc">
            当前笔记在云端还没有可回溯的历史快照；后续同步产生变更后将在此显示。
          </p>
        </div>

        <div v-else class="history-body">
          <aside class="version-list" aria-label="历史版本列表">
            <button
              v-for="item in versions"
              :key="item.rev"
              type="button"
              class="version-item"
              :class="{ active: item.rev === selectedRev }"
              @click="selectVersion(item.rev)"
            >
              <div class="version-item-top">
                <span class="version-rev">v{{ item.rev }}</span>
                <span class="version-size">{{ formatBytes(item.size) }}</span>
              </div>
              <div class="version-time">{{ formatTime(item.capturedAt) }}</div>
              <div v-if="item.contentHash" class="version-hash">#{{ shortHash(item.contentHash) }}</div>
            </button>
          </aside>

          <section class="version-preview">
            <div class="preview-bar">
              <div class="preview-meta">
                <template v-if="selectedVersion">
                  <strong>版本 v{{ selectedVersion.rev }}</strong>
                  <span class="meta-sep">·</span>
                  <span>{{ formatTime(selectedVersion.capturedAt) }}</span>
                  <span v-if="sameAsCurrent" class="badge-same">与当前内容一致</span>
                  <template v-else-if="diffResult">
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
                  <span class="confirm-hint">覆盖当前编辑器内容并保存？</span>
                  <button type="button" class="btn-ghost" @click="confirmingRestore = false">
                    取消
                  </button>
                  <button type="button" class="btn-danger" @click="triggerRestore">
                    确认恢复
                  </button>
                </template>
                <button
                  v-else
                  type="button"
                  class="btn-primary"
                  :disabled="!selectedContent || loadingContent"
                  @click="triggerRestore"
                >
                  {{ sameAsCurrent ? '已是此版本' : '恢复此版本' }}
                </button>
              </div>
            </div>

            <div v-if="loadingContent" class="preview-state">正在读取版本内容…</div>
            <div v-else-if="contentError" class="preview-state error-text">
              <span>{{ contentError }}</span>
              <button
                v-if="selectedRev != null"
                type="button"
                class="btn-ghost"
                @click="selectVersion(selectedRev)"
              >
                重试
              </button>
            </div>
            <div v-else-if="selectedContent && viewMode === 'diff' && diffResult" class="diff-view">
              <div class="diff-legend">
                <span class="legend-del">- 当前编辑器</span>
                <span class="legend-add">+ 历史版本 v{{ selectedVersion?.rev }}</span>
              </div>
              <div
                v-for="(line, idx) in diffResult.lines"
                :key="idx"
                class="diff-line"
                :class="line.kind"
              >
                <span class="diff-ln">{{ line.oldLine ?? '' }}</span>
                <span class="diff-ln">{{ line.newLine ?? '' }}</span>
                <span class="diff-sign">{{ line.kind === 'add' ? '+' : line.kind === 'remove' ? '-' : ' ' }}</span>
                <span class="diff-text">{{ line.text || ' ' }}</span>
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
.modal-root {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.modal-backdrop {
  position: absolute;
  inset: 0;
  background: rgba(18, 16, 14, 0.42);
  backdrop-filter: blur(2px);
}

.history-card {
  position: relative;
  z-index: 1;
  width: min(860px, 94vw);
  height: min(600px, 84vh);
  display: flex;
  flex-direction: column;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 14px;
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.24);
  overflow: hidden;
  color: var(--ink);
  font-family: var(--font-ui);
}

.history-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 18px;
  border-bottom: 1px solid var(--line);
  background: var(--surface);
}

.history-title-group {
  min-width: 0;
}

.history-title-group h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  font-family: var(--font-display);
}

.history-subtitle {
  margin: 2px 0 0;
  font-size: 12px;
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

.icon-close {
  width: 28px;
  height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
}

.icon-close:hover {
  background: var(--bg);
  color: var(--ink);
}

.icon-close svg {
  width: 14px;
  height: 14px;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  fill: none;
}

.history-empty-state {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 32px;
  text-align: center;
}

.empty-title {
  margin: 0;
  font-size: 14px;
  font-weight: 500;
  color: var(--ink);
}

.empty-desc {
  margin: 0;
  max-width: 380px;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--muted);
}

.history-body {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 220px 1fr;
}

.version-list {
  border-right: 1px solid var(--line);
  overflow-y: auto;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  background: var(--surface);
}

.version-item {
  width: 100%;
  text-align: left;
  padding: 9px 10px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: var(--ink);
  cursor: pointer;
  transition: background 0.12s ease, border-color 0.12s ease;
}

.version-item:hover {
  background: var(--bg);
}

.version-item.active {
  background: var(--bg);
  border-color: var(--accent);
}

.version-item-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.version-rev {
  font-size: 13px;
  font-weight: 600;
  font-family: var(--font-mono);
}

.version-size {
  font-size: 11px;
  color: var(--muted);
}

.version-time {
  margin-top: 3px;
  font-size: 11.5px;
  color: var(--muted);
}

.version-hash {
  margin-top: 2px;
  font-size: 11px;
  font-family: var(--font-mono);
  color: var(--muted);
  opacity: 0.78;
}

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
  gap: 12px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--line);
  background: var(--panel);
  flex-wrap: wrap;
}

.preview-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  color: var(--muted);
}

.preview-meta strong {
  color: var(--ink);
  font-family: var(--font-mono);
}

.meta-sep {
  opacity: 0.5;
}

.badge-same {
  margin-left: 4px;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 11px;
  background: var(--surface);
  border: 1px solid var(--line);
  color: var(--muted);
}

.preview-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.confirm-hint {
  font-size: 12px;
  color: var(--danger);
}

.preview-code {
  flex: 1;
  margin: 0;
  padding: 16px 18px;
  overflow: auto;
  font-family: var(--font-mono);
  font-size: 13px;
  line-height: 1.65;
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
  font-size: 13px;
  color: var(--muted);
}

.error-text {
  color: var(--danger);
}

.btn-primary,
.btn-ghost,
.btn-danger {
  padding: 6px 12px;
  border-radius: 7px;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  border: 1px solid transparent;
  transition: background 0.12s ease, opacity 0.12s ease;
}

.btn-primary {
  background: var(--accent);
  color: #fff;
}

.btn-primary:hover:not(:disabled) {
  background: var(--accent-hover);
}

.btn-primary:disabled,
.btn-ghost:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.btn-ghost {
  background: transparent;
  border-color: var(--line);
  color: var(--ink);
}

.btn-ghost:hover:not(:disabled) {
  background: var(--surface);
}

.btn-danger {
  background: var(--danger);
  color: #fff;
}

.btn-danger:hover {
  opacity: 0.92;
}

.mode-switch {
  display: inline-flex;
  padding: 2px;
  border-radius: 7px;
  border: 1px solid var(--line);
  background: var(--surface);
}

.mode-tab {
  border: none;
  background: transparent;
  color: var(--muted);
  font-size: 11.5px;
  padding: 4px 9px;
  border-radius: 5px;
  cursor: pointer;
}

.mode-tab.active {
  background: var(--panel);
  color: var(--ink);
  font-weight: 500;
}

.badge-diff-add,
.badge-diff-del {
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 11px;
  font-family: var(--font-mono);
}

.badge-diff-add {
  background: rgba(34, 197, 94, 0.14);
  color: #15803d;
}

.badge-diff-del {
  background: rgba(239, 68, 68, 0.14);
  color: #b91c1c;
}

.diff-view {
  flex: 1;
  overflow: auto;
  font-family: var(--font-mono);
  font-size: 12.5px;
  line-height: 1.6;
}

.diff-legend {
  display: flex;
  gap: 14px;
  padding: 8px 14px;
  font-size: 11.5px;
  border-bottom: 1px solid var(--line);
  background: var(--surface);
}

.legend-del {
  color: #b91c1c;
}

.legend-add {
  color: #15803d;
}

.diff-line {
  display: grid;
  grid-template-columns: 42px 42px 18px 1fr;
  padding: 0 12px;
  white-space: pre-wrap;
  word-break: break-word;
}

.diff-line.add {
  background: rgba(34, 197, 94, 0.12);
}

.diff-line.remove {
  background: rgba(239, 68, 68, 0.12);
}

.diff-ln {
  color: var(--muted);
  opacity: 0.7;
  user-select: none;
  text-align: right;
  padding-right: 8px;
}

.diff-sign {
  user-select: none;
  font-weight: 600;
  color: var(--muted);
}

.diff-line.add .diff-sign {
  color: #15803d;
}

.diff-line.remove .diff-sign {
  color: #b91c1c;
}
</style>
