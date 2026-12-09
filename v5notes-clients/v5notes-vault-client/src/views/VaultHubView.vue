<script setup lang="ts">
import { computed, ref } from 'vue'
import { formatBytes } from '../account'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import VaultBadge from '../components/VaultBadge.vue'
import { resolveCloudVaultColor, resolveVaultColor } from '../appearance/vaultColors'
import { disambiguateVaultPaths, resolveVaultBadge } from '../appearance/vaultBadge'
import { findUnsyncedCloudVaults, type VaultSpaceSummary } from '../sync'
import type { OpenedVault, VaultRegistryEntry } from '../vault/types'

type HubFilter = 'all' | 'pinned' | 'cloud' | 'missing'
type HubSort = 'recent' | 'name'

const props = defineProps<{
  entries: readonly VaultRegistryEntry[]
  activeVault: OpenedVault | null
  syncVaultPath?: string | null
  syncStatus?: string
  missingPaths: ReadonlySet<string>
  probing?: boolean
  colorRevision?: number
  loggedIn?: boolean
  cloudVaults?: readonly VaultSpaceSummary[]
  localCloudMap?: ReadonlyMap<string, string>
  shareCounts?: ReadonlyMap<string, number>
  cloudActionBusy?: boolean
}>()

const emit = defineEmits<{
  back: []
  create: []
  'pull-cloud': [cloudVaultId?: string]
  'rename-cloud': [vault: VaultSpaceSummary]
  'delete-cloud': [vault: VaultSpaceSummary]
  'open-existing': []
  scan: []
  reprobe: []
  'open-vault': [rootPath: string]
  'open-vault-sync': [rootPath: string]
  'open-vault-shares': [rootPath: string]
  'toggle-pin': [rootPath: string]
  'toggle-hidden': [rootPath: string]
  'edit-appearance': [entry: VaultRegistryEntry]
  unregister: [rootPath: string]
}>()

const searchQuery = ref('')
const filter = ref<HubFilter>('all')
const sortBy = ref<HubSort>('recent')
const unregisterTarget = ref<VaultRegistryEntry | null>(null)

const disambiguated = computed(() => disambiguateVaultPaths(props.entries))

const localSyncedPaths = computed(() => {
  const set = new Set<string>()
  if (props.localCloudMap) {
    for (const rootPath of props.localCloudMap.values()) set.add(rootPath)
  }
  return set
})

const filteredEntries = computed(() => {
  void props.colorRevision
  const q = searchQuery.value.trim().toLowerCase()
  const list = props.entries.filter(entry => {
    if (filter.value === 'pinned' && !entry.pinned) return false
    if (filter.value === 'cloud' && !localSyncedPaths.value.has(entry.rootPath) && !isSyncing(entry.rootPath)) {
      return false
    }
    if (filter.value === 'missing' && !props.missingPaths.has(entry.rootPath)) return false
    if (q && !entry.name.toLowerCase().includes(q) && !entry.rootPath.toLowerCase().includes(q)) {
      return false
    }
    return true
  })

  if (sortBy.value === 'name') {
    return [...list].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
  }
  return [
    ...list.filter(entry => entry.pinned),
    ...list.filter(entry => !entry.pinned),
  ]
})

const unsyncedCloudVaults = computed(() => {
  if (!props.loggedIn) return []
  if (filter.value !== 'all' && filter.value !== 'cloud') return []
  return findUnsyncedCloudVaults(
    props.cloudVaults ?? [],
    props.localCloudMap ?? new Map(),
    searchQuery.value,
  )
})

function colorOf(rootPath: string): string {
  void props.colorRevision
  return resolveVaultColor(rootPath).color
}

function formatOpenedAt(iso: string): string {
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return iso
  const diffMin = Math.floor((Date.now() - ts) / 60000)
  if (diffMin < 1) return '刚刚'
  if (diffMin < 60) return `${diffMin} 分钟前`
  const diffHour = Math.floor(diffMin / 60)
  if (diffHour < 24) return `${diffHour} 小时前`
  const diffDay = Math.floor(diffHour / 24)
  if (diffDay < 30) return `${diffDay} 天前`
  return new Date(ts).toLocaleDateString('zh-CN')
}

function isSyncing(rootPath: string): boolean {
  return props.syncVaultPath === rootPath && props.syncStatus === 'syncing'
}

function onCardClick(event: MouseEvent, entry: VaultRegistryEntry) {
  if ((event.target as HTMLElement).closest('button')) return
  emit('open-vault', entry.rootPath)
}

function onCloudCardClick(event: MouseEvent, cv: VaultSpaceSummary) {
  if ((event.target as HTMLElement).closest('button')) return
  emit('pull-cloud', cv.vaultId)
}

function confirmUnregister() {
  if (!unregisterTarget.value) return
  emit('unregister', unregisterTarget.value.rootPath)
  unregisterTarget.value = null
}
</script>

<template>
  <section class="hub-view" aria-labelledby="hub-title">
    <header class="hub-header">
      <div class="hub-top">
        <h1 id="hub-title" class="hub-title">
          全部库
          <span class="hub-count">{{ filteredEntries.length }} / {{ entries.length }}</span>
        </h1>
        <div class="hub-top-spacer" />
        <button v-if="activeVault" type="button" class="hub-btn" @click="emit('back')">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6" /></svg>
          返回「{{ activeVault.name }}」
        </button>
        <button type="button" class="hub-btn" :disabled="probing" @click="emit('reprobe')">
          {{ probing ? '检查中…' : '检查路径' }}
        </button>
        <button type="button" class="hub-btn" @click="emit('pull-cloud')">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M7 18a4.6 4.4 0 0 1-.8-8.7A5.5 5.5 0 0 1 17 7.6 4.2 4.2 0 0 1 18.2 16M12 12v8m0 0-3-3m3 3 3-3" />
          </svg>
          从云端同步
        </button>
        <button type="button" class="hub-btn" @click="emit('scan')">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          扫描找回
        </button>
        <button type="button" class="hub-btn" @click="emit('open-existing')">
          打开文件夹…
        </button>
        <button type="button" class="hub-btn primary" @click="emit('create')">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
          新建库
        </button>
      </div>

      <div class="hub-toolbar">
        <div class="hub-search">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <input
            v-model="searchQuery"
            type="search"
            placeholder="按库名或路径搜索…"
            aria-label="按库名或路径搜索"
            autocomplete="off"
          />
        </div>

        <div class="hub-filter-pills" role="group" aria-label="筛选">
          <button type="button" :class="{ active: filter === 'all' }" @click="filter = 'all'">全部</button>
          <button type="button" :class="{ active: filter === 'pinned' }" @click="filter = 'pinned'">已置顶</button>
          <button type="button" :class="{ active: filter === 'cloud' }" @click="filter = 'cloud'">云同步</button>
          <button type="button" :class="{ active: filter === 'missing' }" @click="filter = 'missing'">路径失效</button>
        </div>

        <select v-model="sortBy" class="hub-sort" aria-label="排序">
          <option value="recent">最近使用</option>
          <option value="name">按名称</option>
        </select>
      </div>
    </header>

    <div class="hub-body">
      <div v-if="filteredEntries.length" class="hub-grid">
        <article
          v-for="entry in filteredEntries"
          :key="entry.rootPath"
          class="vault-card"
          :class="{
            active: activeVault?.rootPath === entry.rootPath,
            missing: missingPaths.has(entry.rootPath),
          }"
          :style="{ '--card-color': colorOf(entry.rootPath) }"
          @click="onCardClick($event, entry)"
        >
          <div class="vc-top">
            <VaultBadge
              :name="entry.name"
              :color="colorOf(entry.rootPath)"
              :badge="resolveVaultBadge(entry.rootPath)"
              size="md"
            />
            <div class="vc-title-wrap">
              <div class="vc-name-row">
                <span class="vc-name">{{ entry.name }}</span>
                <span v-if="activeVault?.rootPath === entry.rootPath" class="vc-pill current">当前</span>
                <span v-if="isSyncing(entry.rootPath)" class="vc-pill syncing">同步中</span>
                <button
                  v-else-if="localSyncedPaths.has(entry.rootPath)"
                  type="button"
                  class="vc-pill cloud"
                  title="管理该库的云同步（重命名 / 仅删除云端库）"
                  @click.stop="emit('open-vault-sync', entry.rootPath)"
                >
                  云同步
                </button>
                <button
                  v-if="(shareCounts?.get(entry.rootPath) ?? 0) > 0"
                  type="button"
                  class="vc-pill cloud"
                  title="管理该库的单篇分享链接"
                  @click.stop="emit('open-vault-shares', entry.rootPath)"
                >
                  {{ shareCounts?.get(entry.rootPath) }} 篇分享
                </button>
                <span v-if="missingPaths.has(entry.rootPath)" class="vc-pill missing">路径不存在</span>
                <span v-if="entry.hidden" class="vc-pill hidden-rail">轨道已隐藏</span>
              </div>
              <div class="vc-path" :title="entry.rootPath">
                {{ disambiguated.get(entry.rootPath) ? `${disambiguated.get(entry.rootPath)} · ${entry.rootPath}` : entry.rootPath }}
              </div>
            </div>
          </div>

          <div class="vc-foot">
            <span>{{ formatOpenedAt(entry.openedAt) }}</span>
            <div class="vc-actions">
              <button
                type="button"
                class="vc-act"
                :class="{ pinned: entry.pinned }"
                :title="entry.pinned ? '取消置顶' : '置顶到左侧轨道'"
                :aria-label="entry.pinned ? '取消置顶' : '置顶到左侧轨道'"
                @click.stop="emit('toggle-pin', entry.rootPath)"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    d="M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"
                    :fill="entry.pinned ? 'currentColor' : 'none'"
                  />
                </svg>
              </button>
              <button
                type="button"
                class="vc-act"
                title="库外观与短标"
                aria-label="库外观与短标"
                @click.stop="emit('edit-appearance', entry)"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
                </svg>
              </button>
              <button
                type="button"
                class="vc-act"
                :title="entry.hidden ? '在轨道显示' : '从轨道隐藏'"
                :aria-label="entry.hidden ? '在轨道显示' : '从轨道隐藏'"
                @click.stop="emit('toggle-hidden', entry.rootPath)"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z" />
                  <circle cx="12" cy="12" r="2.5" />
                  <path v-if="entry.hidden" d="m4 20 16-16" />
                </svg>
              </button>
              <button
                type="button"
                class="vc-act danger-act"
                title="清除记录"
                aria-label="清除记录"
                @click.stop="unregisterTarget = entry"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />
                </svg>
              </button>
              <button
                type="button"
                class="vc-open-text"
                @click.stop="emit('open-vault', entry.rootPath)"
              >
                {{ activeVault?.rootPath === entry.rootPath ? '回到工作区' : '进入' }}
              </button>
            </div>
          </div>
        </article>
      </div>
      <p v-else-if="!unsyncedCloudVaults.length" class="hub-empty">没有符合条件的库记录。</p>

      <template v-if="unsyncedCloudVaults.length">
        <h2 class="hub-section-title">
          <span>云端库（未拉取）</span>
          <span class="hub-count">{{ unsyncedCloudVaults.length }}</span>
        </h2>
        <div class="hub-grid">
          <article
            v-for="cv in unsyncedCloudVaults"
            :key="cv.vaultId"
            class="vault-card cloud-remote"
            :style="{ '--card-color': resolveCloudVaultColor(cv.vaultId) }"
            @click="onCloudCardClick($event, cv)"
          >
            <div class="vc-top">
              <VaultBadge
                :name="cv.name"
                :color="resolveCloudVaultColor(cv.vaultId)"
                :badge="{ badgeType: 'auto' }"
                size="md"
              />
              <div class="vc-title-wrap">
                <div class="vc-name-row">
                  <span class="vc-name">{{ cv.name }}</span>
                  <span class="vc-pill cloud">{{ cv.empty ? '空云端库' : '云端' }}</span>
                </div>
                <div class="vc-path">
                  {{ cv.empty ? '空库 · 可绑定或拉取' : formatBytes(cv.usedBytes) }}
                </div>
              </div>
            </div>
            <div class="vc-foot">
              <span>云端 ID · {{ cv.vaultId.slice(-6) }}</span>
              <div class="vc-actions">
                <button
                  type="button"
                  class="vc-act"
                  title="重命名云端库"
                  :aria-label="`重命名云端库 ${cv.name}`"
                  :disabled="cloudActionBusy"
                  @click.stop="emit('rename-cloud', cv)"
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
                  </svg>
                </button>
                <button
                  type="button"
                  class="vc-act danger-act"
                  title="删除云端库"
                  :aria-label="`删除云端库 ${cv.name}`"
                  :disabled="cloudActionBusy"
                  @click.stop="emit('delete-cloud', cv)"
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />
                  </svg>
                </button>
                <button
                  type="button"
                  class="vc-open-text"
                  :disabled="cloudActionBusy"
                  @click.stop="emit('pull-cloud', cv.vaultId)"
                >
                  拉取到本地
                </button>
              </div>
            </div>
          </article>
        </div>
      </template>
    </div>

    <ConfirmDialog
      :open="unregisterTarget !== null"
      :title="`清除「${unregisterTarget?.name ?? ''}」的记录？`"
      message="仅从应用记录中移除，不会删除本地文件夹中的任何笔记。"
      confirm-label="清除记录"
      danger
      @cancel="unregisterTarget = null"
      @confirm="confirmUnregister"
    />
  </section>
</template>
