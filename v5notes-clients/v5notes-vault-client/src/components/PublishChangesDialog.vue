<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  bytesToBase64,
  guessMimeType,
  parsePublishFrontmatter,
  scanMarkdownDependencies,
  type PublishAssetUploadPayload,
  type PublishHandle,
  type VaultPublishSiteItem,
  type VaultSitePublishPagePayload,
} from '../publish'
import { sha256Hex } from '../sync/hash'
import { displayNameOf } from '../vault/docKinds'
import type { VaultTreeNode } from '../vault/types'
import { vaultFs } from '../vault/vaultFs'

interface FlatNoteEntry {
  path: string
  name: string
  contentHash: string
  content: string
  fmPublish: boolean | null
  permalink: string | null
  fmTitle: string | null
}

const props = defineProps<{
  open: boolean
  rootPath: string
  site: VaultPublishSiteItem | null
  tree: VaultTreeNode[]
  publish: PublishHandle
}>()

const emit = defineEmits<{
  close: []
  published: [message: string]
}>()

const loadingTree = ref(false)
const busy = ref(false)
const error = ref('')
const includeAssets = ref(true)
const selectedPaths = ref<Set<string>>(new Set())
const noteEntries = ref<Record<string, FlatNoteEntry>>({})

const existingPageMap = computed(() => {
  const map = new Map<string, string>()
  for (const page of props.site?.pages || []) {
    map.set(page.relPath, page.contentHash)
  }
  return map
})

interface TreeRow {
  kind: 'dir' | 'note'
  path: string
  name: string
  depth: number
  notePathsInDir?: string[]
}

function collectNotePaths(node: VaultTreeNode): string[] {
  if (node.kind === 'note') return [node.path]
  if (node.kind === 'dir') {
    const out: string[] = []
    for (const child of node.children || []) {
      out.push(...collectNotePaths(child))
    }
    return out
  }
  return []
}

function buildRows(nodes: VaultTreeNode[], depth = 0): TreeRow[] {
  const rows: TreeRow[] = []
  for (const node of nodes) {
    if (node.kind === 'dir') {
      const childNotes = collectNotePaths(node)
      if (childNotes.length === 0) continue
      rows.push({
        kind: 'dir',
        path: node.path,
        name: node.name,
        depth,
        notePathsInDir: childNotes,
      })
      rows.push(...buildRows(node.children || [], depth + 1))
    } else if (node.kind === 'note') {
      rows.push({
        kind: 'note',
        path: node.path,
        name: displayNameOf(node.name),
        depth,
      })
    }
  }
  return rows
}

const flatRows = computed(() => buildRows(props.tree))
const allNotePaths = computed(() => flatRows.value.filter(r => r.kind === 'note').map(r => r.path))

async function hydrateLocalNotes() {
  if (!props.open) return
  loadingTree.value = true
  error.value = ''
  const nextSelected = new Set(existingPageMap.value.keys())
  try {
    const map: Record<string, FlatNoteEntry> = {}
    for (const row of flatRows.value) {
      if (row.kind !== 'note') continue
      try {
        const text = await vaultFs.readText(props.rootPath, row.path)
        const contentHash = await sha256Hex(text)
        const fm = parsePublishFrontmatter(text)
        map[row.path] = {
          path: row.path,
          name: row.name,
          contentHash,
          content: text,
          fmPublish: fm.publish,
          permalink: fm.permalink,
          fmTitle: fm.title,
        }
        if (fm.publish === true) nextSelected.add(row.path)
        else if (fm.publish === false) nextSelected.delete(row.path)
      } catch {
        /* ignore unreadable files */
      }
    }
    noteEntries.value = map
    selectedPaths.value = nextSelected
  } finally {
    loadingTree.value = false
  }
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) void hydrateLocalNotes()
  },
  { immediate: true },
)

function noteStatus(relPath: string): 'new' | 'modified' | 'live' | 'remove' | 'idle' {
  const selected = selectedPaths.value.has(relPath)
  const remoteHash = existingPageMap.value.get(relPath)
  const localHash = noteEntries.value[relPath]?.contentHash
  if (selected && !remoteHash) return 'new'
  if (selected && remoteHash && localHash && remoteHash !== localHash) return 'modified'
  if (selected && remoteHash) return 'live'
  if (!selected && remoteHash) return 'remove'
  return 'idle'
}

const diffCounts = computed(() => {
  let added = 0
  let modified = 0
  let removed = 0
  for (const path of allNotePaths.value) {
    const st = noteStatus(path)
    if (st === 'new') added += 1
    else if (st === 'modified') modified += 1
    else if (st === 'remove') removed += 1
  }
  for (const oldPath of existingPageMap.value.keys()) {
    if (!allNotePaths.value.includes(oldPath) && !selectedPaths.value.has(oldPath)) {
      removed += 1
    }
  }
  return { added, modified, removed }
})

function toggleNote(path: string, checked: boolean) {
  const next = new Set(selectedPaths.value)
  if (checked) next.add(path)
  else next.delete(path)
  selectedPaths.value = next
}

function toggleDir(dirRow: TreeRow, checked: boolean) {
  const next = new Set(selectedPaths.value)
  for (const p of dirRow.notePathsInDir || []) {
    if (checked) next.add(p)
    else next.delete(p)
  }
  selectedPaths.value = next
}

function isDirAllChecked(dirRow: TreeRow): boolean {
  const list = dirRow.notePathsInDir || []
  return list.length > 0 && list.every(p => selectedPaths.value.has(p))
}

function isDirIndeterminate(dirRow: TreeRow): boolean {
  const list = dirRow.notePathsInDir || []
  if (list.length === 0) return false
  const checkedCount = list.filter(p => selectedPaths.value.has(p)).length
  return checkedCount > 0 && checkedCount < list.length
}

const totalChanges = computed(() => diffCounts.value.added + diffCounts.value.modified + diffCounts.value.removed)

function toggleSelectAll() {
  if (selectedPaths.value.size === allNotePaths.value.length) {
    selectedPaths.value = new Set()
  } else {
    selectedPaths.value = new Set(allNotePaths.value)
  }
}

async function commitPublish() {
  if (!props.site) {
    error.value = '请先保存站点基本信息'
    return
  }
  busy.value = true
  error.value = ''
  try {
    const upsertPages: VaultSitePublishPagePayload[] = []
    const assetRelSet = new Set<string>()
    let order = 0
    for (const path of allNotePaths.value) {
      if (!selectedPaths.value.has(path)) continue
      order += 1
      const entry = noteEntries.value[path]
      if (!entry) continue
      const st = noteStatus(path)
      if (st === 'new' || st === 'modified') {
        upsertPages.push({
          relPath: path,
          permalink: entry.permalink || undefined,
          title: entry.fmTitle || entry.name,
          content: entry.content,
          sortOrder: order,
        })
      }
      if (includeAssets.value) {
        const deps = scanMarkdownDependencies(path, entry.content)
        for (const a of deps.assetPaths) assetRelSet.add(a)
      }
    }

    const deletePaths: string[] = []
    for (const oldPath of existingPageMap.value.keys()) {
      if (!selectedPaths.value.has(oldPath)) deletePaths.push(oldPath)
    }

    const assets: PublishAssetUploadPayload[] = []
    if (includeAssets.value) {
      for (const relPath of assetRelSet) {
        try {
          const bytes = await vaultFs.readBytes(props.rootPath, relPath)
          const contentHash = await sha256Hex(bytes)
          assets.push({
            relPath,
            contentHash,
            mimeType: guessMimeType(relPath),
            contentBase64: bytesToBase64(bytes),
          })
        } catch {
          /* skip missing asset */
        }
      }
    }

    const result = await props.publish.publishSiteBatch(props.site.siteId, {
      upsertPages,
      deletePaths,
      assets,
    })
    emit(
      'published',
      result.reviewStatus === 'pending'
        ? '已提交，等待管理员审批通过后即可公开访问'
        : `已发布 ${result.publishedCount} 篇笔记至「${props.site.title}」`,
    )
    emit('close')
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    busy.value = false
  }
}

function onKeydown(event: KeyboardEvent) {
  if (!props.open || busy.value) return
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('close')
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onUnmounted(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div
    v-if="open"
    class="modal-root"
    role="dialog"
    aria-modal="true"
    aria-labelledby="publish-changes-dialog-title"
  >
    <button type="button" class="modal-backdrop" aria-label="关闭" :disabled="busy" @click="emit('close')" />
    <div class="modal-card cloud-dialog-card pub-changes-card">
      <div class="pub-dialog-head">
        <div class="pub-dialog-title-wrap">
          <h2 id="publish-changes-dialog-title">发布站点变更</h2>
          <span v-if="site?.title" class="pub-dialog-site">{{ site.title }}</span>
        </div>
        <button type="button" class="pub-dialog-close" aria-label="关闭" title="关闭" :disabled="busy" @click="emit('close')">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.2 4.2 11.8 11.8M11.8 4.2 4.2 11.8"/></svg>
        </button>
      </div>

      <div class="cloud-dialog-body pub-dialog-body">
        <div class="pub-diff-bar">
          <span class="pub-diff-count">已选 <strong>{{ selectedPaths.size }}</strong> / {{ allNotePaths.length }} 篇</span>
          <span v-if="diffCounts.added" class="pub-chip is-new">+{{ diffCounts.added }} 新增</span>
          <span v-if="diffCounts.modified" class="pub-chip is-mod">{{ diffCounts.modified }} 待更新</span>
          <span v-if="diffCounts.removed" class="pub-chip is-off">-{{ diffCounts.removed }} 待下线</span>
          <button
            type="button"
            class="pub-btn is-sm pub-select-all-btn"
            :disabled="busy || loadingTree || allNotePaths.length === 0"
            @click="toggleSelectAll"
          >
            {{ selectedPaths.size === allNotePaths.length && allNotePaths.length > 0 ? '取消全选' : '全选' }}
          </button>
        </div>

        <div class="pub-tree-box">
          <p v-if="loadingTree" class="pub-muted-note pub-tree-empty">正在扫描笔记与内容指纹…</p>
          <p v-else-if="flatRows.length === 0" class="pub-muted-note pub-tree-empty">当前库暂无可发布的笔记</p>
          <template v-else>
            <label
              v-for="row in flatRows"
              :key="row.path"
              class="pub-check-row"
              :class="[
                row.kind === 'dir' ? 'is-dir-row' : '',
                row.kind === 'note' ? `is-st-${noteStatus(row.path)}` : '',
              ]"
              :style="{ paddingLeft: `${10 + row.depth * 20}px` }"
            >
              <input
                v-if="row.kind === 'dir'"
                type="checkbox"
                class="pub-checkbox"
                :checked="isDirAllChecked(row)"
                :indeterminate="isDirIndeterminate(row)"
                :disabled="busy"
                @change="toggleDir(row, ($event.target as HTMLInputElement).checked)"
              >
              <input
                v-else
                type="checkbox"
                class="pub-checkbox"
                :checked="selectedPaths.has(row.path)"
                :disabled="busy"
                @change="toggleNote(row.path, ($event.target as HTMLInputElement).checked)"
              >
              <svg v-if="row.kind === 'dir'" class="pub-row-ico is-folder" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M2.2 4.6a1.2 1.2 0 0 1 1.2-1.2h3l1.3 1.4h4.9a1.2 1.2 0 0 1 1.2 1.2v5.4a1.2 1.2 0 0 1-1.2 1.2H3.4a1.2 1.2 0 0 1-1.2-1.2z"/>
              </svg>
              <svg v-else class="pub-row-ico" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M4.2 2.4h5l2.6 2.6v8.6H4.2z"/>
                <path d="M9.2 2.4V5h2.6M6 7.8h4M6 10.2h3"/>
              </svg>
              <span class="pub-check-name" :class="{ 'is-dir': row.kind === 'dir' }">{{ row.name }}</span>
              <span
                v-if="row.kind === 'note' && noteEntries[row.path]?.fmPublish === true"
                class="pub-chip is-fm"
                title="笔记 Frontmatter 设置了 publish: true"
              >FM</span>
              <span
                v-if="row.kind === 'note' && noteStatus(row.path) === 'new'"
                class="pub-chip is-new"
                title="尚未上线，本次发布将新增此笔记"
              >新增</span>
              <span
                v-else-if="row.kind === 'note' && noteStatus(row.path) === 'modified'"
                class="pub-chip is-mod"
                title="本地内容已修改，本次发布将更新"
              >待更新</span>
              <span
                v-else-if="row.kind === 'note' && noteStatus(row.path) === 'live'"
                class="pub-chip is-live"
                title="已发布上线，内容无变更"
              >已上线</span>
              <span
                v-else-if="row.kind === 'note' && noteStatus(row.path) === 'remove'"
                class="pub-chip is-off"
                title="已取消勾选，本次发布将从站点下线"
              >待下线</span>
            </label>
          </template>
        </div>

        <div class="pub-switch-row">
          <div class="pub-switch-copy">
            <strong>自动包含引用的本地附件</strong>
            <span>同步已选笔记引用的图片与文件，未发布内链将自动降级为纯文本</span>
          </div>
          <button
            type="button"
            role="switch"
            class="pub-switch-btn"
            :class="{ on: includeAssets }"
            :aria-checked="includeAssets"
            aria-label="自动包含引用的本地附件"
            :disabled="busy"
            @click="includeAssets = !includeAssets"
          />
        </div>

        <p v-if="error" class="pub-error" role="alert">{{ error }}</p>
      </div>

      <div class="pub-dialog-foot">
        <span class="pub-dialog-foot-hint">
          {{ totalChanges > 0 ? `共 ${totalChanges} 项待发布变更` : '当前所选与线上一致' }}
        </span>
        <div class="pub-dialog-foot-actions">
          <button type="button" class="pub-btn" :disabled="busy" @click="emit('close')">取消</button>
          <button type="button" class="pub-btn is-primary" :disabled="busy || loadingTree" @click="commitPublish">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 9.8V3.2M5.4 5.8 8 3.2l2.6 2.6M3.2 11.8h9.6"/></svg>
            {{ busy ? '正在发布…' : '发布所选变更' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
