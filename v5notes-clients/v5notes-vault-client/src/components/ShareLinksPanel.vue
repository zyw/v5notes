<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import type { AccountState } from '../account'
import { openExternalUrl } from '../account/openExternal'
import type { VaultSpaceSummary } from '../sync'
import { vaultFs } from '../vault/vaultFs'
import {
  computeLocalVaultKey,
  countShareStatuses,
  filterShares,
  filterSharesForVault,
  groupSharesByVault,
  isShareExpired,
  type PublishHandle,
  type ShareExpiresIn,
  type ShareFilterStatus,
  type ShareVaultEntry,
  type ShareVaultGroup,
  type VaultPublishStats,
  type VaultShareItem,
} from '../publish'
import ConfirmDialog from './ConfirmDialog.vue'

const props = defineProps<{
  mode: 'global' | 'vault'
  account: AccountState
  publish: PublishHandle
  registryEntries: readonly ShareVaultEntry[]
  cloudVaults?: readonly VaultSpaceSummary[]
  localCloudMap?: ReadonlyMap<string, string>
  missingPaths?: ReadonlySet<string>
  activeRootPath?: string | null
  /** Only used when mode === 'vault' */
  vaultRootPath?: string | null
  vaultCloudId?: string | null
}>()

const emit = defineEmits<{
  'open-note': [payload: { rootPath: string; path: string }]
}>()

const searchQuery = ref('')
const statusFilter = ref<ShareFilterStatus>('all')
const collapsedGroups = ref<Set<string>>(new Set())
const copiedShareId = ref<string | null>(null)
const rowErrors = ref<Record<string, string>>({})
const panelError = ref('')
const panelNotice = ref('')
const busyShareId = ref<string | null>(null)
const batchBusy = ref(false)

const revokeTarget = ref<VaultShareItem | null>(null)
const cleanExpiredOpen = ref(false)

/** Inline permission editor state for a single share row */
const editingShareId = ref<string | null>(null)
/** Inline visit stats drawer state for a single share row */
const statsOpenShareId = ref<string | null>(null)
const statsCache = ref<Record<string, VaultPublishStats>>({})
const statsLoadingId = ref<string | null>(null)
const statsErrors = ref<Record<string, string>>({})
const editExpiresIn = ref<ShareExpiresIn>('30d')
const editPwdEnabled = ref(false)
const editPwdInput = ref('')

let copiedTimer: ReturnType<typeof setTimeout> | null = null
let noticeTimer: ReturnType<typeof setTimeout> | null = null

const shareEnabled = computed(() => Boolean(props.publish.features.value.shareEnabled))

const vaultLocalKey = computed(() =>
  props.mode === 'vault' ? computeLocalVaultKey(props.vaultRootPath) : '',
)

const scopedShares = computed<VaultShareItem[]>(() => {
  const all = props.publish.allShares.value
  if (props.mode === 'global') return all
  return filterSharesForVault(all, vaultLocalKey.value, props.vaultCloudId)
})

const counts = computed(() => countShareStatuses(scopedShares.value))

const filteredShares = computed(() =>
  filterShares(scopedShares.value, searchQuery.value, statusFilter.value),
)

const vaultGroups = computed<ShareVaultGroup[]>(() => {
  if (props.mode !== 'global') return []
  return groupSharesByVault(filteredShares.value, {
    registryEntries: props.registryEntries,
    cloudVaults: props.cloudVaults,
    localCloudMap: props.localCloudMap,
    missingPaths: props.missingPaths,
    activeRootPath: props.activeRootPath,
  })
})

const expiredShareIds = computed(() =>
  scopedShares.value.filter(item => isShareExpired(item)).map(item => item.shareId),
)

function flashNotice(message: string) {
  panelNotice.value = message
  if (noticeTimer) clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => {
    panelNotice.value = ''
  }, 2400)
}

function toggleGroup(groupKey: string) {
  const next = new Set(collapsedGroups.value)
  if (next.has(groupKey)) next.delete(groupKey)
  else next.add(groupKey)
  collapsedGroups.value = next
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) return ''
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return ''
  return new Date(ts).toLocaleDateString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
}

function formatRelative(iso: string | null | undefined): string {
  if (!iso) return ''
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return ''
  const diffMin = Math.floor((Date.now() - ts) / 60000)
  if (diffMin < 1) return '刚刚'
  if (diffMin < 60) return `${diffMin} 分钟前`
  const diffHour = Math.floor(diffMin / 60)
  if (diffHour < 24) return `${diffHour} 小时前`
  const diffDay = Math.floor(diffHour / 24)
  if (diffDay < 30) return `${diffDay} 天前`
  return formatDate(iso)
}

function inferExpiresIn(share: VaultShareItem): ShareExpiresIn {
  if (!share.expiresAt) return 'never'
  const expiresMs = Date.parse(share.expiresAt)
  const baseMs = Date.parse(share.lastSyncedAt || '') || Date.now()
  if (!Number.isFinite(expiresMs)) return '30d'
  const diffDays = (expiresMs - baseMs) / (1000 * 60 * 60 * 24)
  return diffDays <= 10 ? '7d' : '30d'
}

function fullShareUrl(item: VaultShareItem): string {
  return props.publish.resolvePublicUrl(item.shareUrl)
}

async function copyLink(item: VaultShareItem) {
  rowErrors.value = { ...rowErrors.value, [item.shareId]: '' }
  try {
    await navigator.clipboard.writeText(fullShareUrl(item))
    copiedShareId.value = item.shareId
    if (copiedTimer) clearTimeout(copiedTimer)
    copiedTimer = setTimeout(() => {
      if (copiedShareId.value === item.shareId) copiedShareId.value = null
    }, 1800)
  } catch {
    rowErrors.value = { ...rowErrors.value, [item.shareId]: '无法写入剪贴板' }
  }
}

async function openInBrowser(item: VaultShareItem) {
  rowErrors.value = { ...rowErrors.value, [item.shareId]: '' }
  try {
    await openExternalUrl(fullShareUrl(item))
  } catch (error) {
    rowErrors.value = {
      ...rowErrors.value,
      [item.shareId]: error instanceof Error ? error.message : String(error),
    }
  }
}

async function locateSourceNote(item: VaultShareItem, rootPath: string | null) {
  if (!rootPath) return
  rowErrors.value = { ...rowErrors.value, [item.shareId]: '' }
  try {
    const exists = await vaultFs.exists(rootPath, item.sourcePath)
    if (!exists) {
      rowErrors.value = {
        ...rowErrors.value,
        [item.shareId]: '原文件已移动或删除，线上仍保留历史快照，可直接撤销',
      }
      return
    }
    emit('open-note', { rootPath, path: item.sourcePath })
  } catch (error) {
    rowErrors.value = {
      ...rowErrors.value,
      [item.shareId]: error instanceof Error ? error.message : '无法定位原文件',
    }
  }
}

function toggleEdit(item: VaultShareItem) {
  if (editingShareId.value === item.shareId) {
    editingShareId.value = null
    return
  }
  statsOpenShareId.value = null
  editingShareId.value = item.shareId
  editExpiresIn.value = inferExpiresIn(item)
  editPwdEnabled.value = Boolean(item.hasPassword)
  editPwdInput.value = ''
  rowErrors.value = { ...rowErrors.value, [item.shareId]: '' }
}

async function fetchShareStats(shareId: string, force = false) {
  if (!force && statsCache.value[shareId]) return
  statsLoadingId.value = shareId
  statsErrors.value = { ...statsErrors.value, [shareId]: '' }
  try {
    const data = await props.publish.getShareStats(shareId, 14)
    statsCache.value = { ...statsCache.value, [shareId]: data }
  } catch (error) {
    statsErrors.value = {
      ...statsErrors.value,
      [shareId]: error instanceof Error ? error.message : '无法加载访问统计',
    }
  } finally {
    if (statsLoadingId.value === shareId) statsLoadingId.value = null
  }
}

function toggleStats(item: VaultShareItem) {
  if (statsOpenShareId.value === item.shareId) {
    statsOpenShareId.value = null
    return
  }
  editingShareId.value = null
  statsOpenShareId.value = item.shareId
  void fetchShareStats(item.shareId)
}

function statsBarHeight(stats: VaultPublishStats, views: number): string {
  const max = Math.max(1, ...stats.daily.map(point => point.views))
  if (views <= 0) return '2px'
  return `${Math.max(4, Math.round((views / max) * 28))}px`
}

async function saveEdit(item: VaultShareItem) {
  rowErrors.value = { ...rowErrors.value, [item.shareId]: '' }
  if (editPwdEnabled.value && !item.hasPassword && !editPwdInput.value.trim()) {
    rowErrors.value = { ...rowErrors.value, [item.shareId]: '请输入访问密码' }
    return
  }
  busyShareId.value = item.shareId
  try {
    const passwordAction = editPwdEnabled.value
      ? (editPwdInput.value.trim() ? 'set' : 'keep')
      : (item.hasPassword ? 'clear' : 'keep')
    await props.publish.patchShare(item.shareId, item.sourcePath, {
      passwordAction,
      password: editPwdInput.value.trim() || undefined,
      expiresIn: editExpiresIn.value,
    })
    editingShareId.value = null
    editPwdInput.value = ''
    flashNotice(`已更新「${item.title}」的访问权限`)
  } catch (error) {
    rowErrors.value = {
      ...rowErrors.value,
      [item.shareId]: error instanceof Error ? error.message : String(error),
    }
  } finally {
    busyShareId.value = null
  }
}

async function confirmRevoke() {
  const target = revokeTarget.value
  if (!target) return
  busyShareId.value = target.shareId
  panelError.value = ''
  try {
    await props.publish.revokeShare(target.shareId, target.sourcePath)
    if (editingShareId.value === target.shareId) editingShareId.value = null
    if (statsOpenShareId.value === target.shareId) statsOpenShareId.value = null
    revokeTarget.value = null
    flashNotice(`已撤销「${target.title}」的分享链接`)
  } catch (error) {
    panelError.value = error instanceof Error ? error.message : String(error)
    revokeTarget.value = null
  } finally {
    busyShareId.value = null
  }
}

async function confirmCleanExpired() {
  const ids = [...expiredShareIds.value]
  if (!ids.length) {
    cleanExpiredOpen.value = false
    return
  }
  batchBusy.value = true
  panelError.value = ''
  try {
    const count = await props.publish.batchRevokeShares(ids)
    cleanExpiredOpen.value = false
    flashNotice(`已清理 ${count} 条过期分享`)
  } catch (error) {
    panelError.value = error instanceof Error ? error.message : String(error)
    cleanExpiredOpen.value = false
  } finally {
    batchBusy.value = false
  }
}

onBeforeUnmount(() => {
  if (copiedTimer) clearTimeout(copiedTimer)
  if (noticeTimer) clearTimeout(noticeTimer)
})
</script>

<template>
  <div class="slp-root">
    <div v-if="!account.loggedIn.value" class="slp-empty">
      <span>登录 V5Notes 账号后可查看并管理单篇分享链接</span>
    </div>

    <template v-else>
      <div class="slp-toolbar">
        <div class="slp-search">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="7" cy="7" r="4.6" />
            <path d="m10.6 10.6 3 3" />
          </svg>
          <input
            v-model="searchQuery"
            type="search"
            placeholder="搜索标题或路径…"
            aria-label="搜索分享链接"
            autocomplete="off"
          />
        </div>

        <div class="slp-filters" role="group" aria-label="按状态筛选">
          <button
            v-for="tab in ([
              { id: 'all', label: '全部', count: counts.all },
              { id: 'active', label: '生效中', count: counts.active },
              { id: 'protected', label: '加密', count: counts.protected },
              { id: 'expired', label: '已过期', count: counts.expired },
            ] as const)"
            :key="tab.id"
            type="button"
            class="slp-pill"
            :class="{ on: statusFilter === tab.id, 'is-warn': tab.id === 'expired' && tab.count > 0 }"
            :aria-pressed="statusFilter === tab.id"
            @click="statusFilter = tab.id"
          >
            <span>{{ tab.label }}</span>
            <span class="slp-pill-cnt">{{ tab.count }}</span>
          </button>
        </div>

        <button
          v-if="counts.expired > 0"
          type="button"
          class="slp-clean-btn"
          :disabled="batchBusy"
          @click="cleanExpiredOpen = true"
        >
          清理已过期（{{ counts.expired }}）
        </button>
      </div>

      <p v-if="panelNotice" class="slp-feedback slp-feedback--ok" role="status">{{ panelNotice }}</p>
      <p v-if="panelError" class="slp-feedback slp-feedback--err" role="alert">{{ panelError }}</p>

      <div v-if="publish.allSharesLoading.value && !scopedShares.length" class="slp-skeleton" role="status" aria-label="正在加载分享列表">
        <div class="slp-skel-row" />
        <div class="slp-skel-row" />
      </div>

      <div v-else-if="!scopedShares.length" class="slp-empty">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M10 13a5 5 0 0 0 7.5.5l2.5-2.5a5 5 0 0 0-7.1-7.1l-1.4 1.4" />
          <path d="M14 11a5 5 0 0 0-7.5-.5L4 13a5 5 0 0 0 7.1 7.1l1.4-1.4" />
        </svg>
        <span>{{ mode === 'global' ? '暂无单篇分享链接' : '当前库暂无单篇分享链接' }}</span>
      </div>

      <div v-else-if="!filteredShares.length" class="slp-empty">
        <span>没有符合筛选条件的分享链接</span>
      </div>

      <!-- 全局模式：按库分组 -->
      <div v-else-if="mode === 'global'" class="slp-groups">
        <section
          v-for="group in vaultGroups"
          :key="group.groupKey"
          class="slp-group"
        >
          <button
            type="button"
            class="slp-group-head"
            :aria-expanded="!collapsedGroups.has(group.groupKey)"
            @click="toggleGroup(group.groupKey)"
          >
            <span class="slp-group-bar" :style="{ background: group.color }" aria-hidden="true" />
            <strong class="slp-group-name">{{ group.vaultName }}</strong>
            <span v-if="group.isCurrent" class="slp-tag slp-tag--accent">当前库</span>
            <span v-else-if="group.originNote" class="slp-tag">{{ group.originNote }}</span>
            <span class="slp-group-count">{{ group.shares.length }}</span>
            <span
              class="slp-group-chevron"
              :class="{ open: !collapsedGroups.has(group.groupKey) }"
              aria-hidden="true"
            >
              <svg viewBox="0 0 16 16"><path d="m6 4 4 4-4 4" /></svg>
            </span>
          </button>

          <ul v-show="!collapsedGroups.has(group.groupKey)" class="slp-list">
            <li
              v-for="item in group.shares"
              :key="item.shareId"
              class="slp-row"
              :class="{ 'is-expired': isShareExpired(item) }"
            >
              <div class="slp-row-top">
                <div class="slp-row-main">
                  <div class="slp-row-title-line">
                    <strong :title="item.title">{{ item.title }}</strong>
                    <span v-if="isShareExpired(item)" class="slp-badge slp-badge--danger">已过期</span>
                    <span v-if="item.hasPassword" class="slp-badge" title="已启用访问密码">
                      <svg viewBox="0 0 16 16" aria-hidden="true">
                        <rect x="3.5" y="7.5" width="9" height="6" rx="1.2" />
                        <path d="M5.5 7.5V5.5a2.5 2.5 0 0 1 5 0v2" />
                      </svg>
                      密码
                    </span>
                  </div>
                  <div class="slp-row-meta">
                    <code class="slp-path" :title="item.sourcePath">{{ item.sourcePath }}</code>
                    <span aria-hidden="true">·</span>
                    <span>{{ item.expiresAt ? (isShareExpired(item) ? `已于 ${formatDate(item.expiresAt)} 过期` : `至 ${formatDate(item.expiresAt)}`) : '永久' }}</span>
                    <span aria-hidden="true">·</span>
                    <span>{{ item.viewCount ?? 0 }} 次阅读</span>
                    <span aria-hidden="true">·</span>
                    <span :title="item.lastSyncedAt">更新于 {{ formatRelative(item.lastSyncedAt) }}</span>
                  </div>
                </div>

                <div class="slp-row-actions">
                  <button
                    type="button"
                    class="slp-act"
                    :class="{ 'is-copied': copiedShareId === item.shareId }"
                    :disabled="busyShareId === item.shareId"
                    :aria-label="copiedShareId === item.shareId ? '已复制链接' : `复制 ${item.title} 的链接`"
                    :title="copiedShareId === item.shareId ? '已复制' : '复制链接'"
                    @click="copyLink(item)"
                  >
                    <svg v-if="copiedShareId === item.shareId" viewBox="0 0 16 16" aria-hidden="true">
                      <path d="m3.5 8.4 3 3 6-6.4" />
                    </svg>
                    <svg v-else viewBox="0 0 16 16" aria-hidden="true">
                      <rect x="5.5" y="5.5" width="7.5" height="7.5" rx="1.4" />
                      <path d="M3.5 10.5H3a1.2 1.2 0 0 1-1.2-1.2V3A1.2 1.2 0 0 1 3 1.8h6.3A1.2 1.2 0 0 1 10.5 3v.5" />
                    </svg>
                  </button>

                  <button
                    type="button"
                    class="slp-act"
                    :disabled="busyShareId === item.shareId"
                    :aria-label="`在浏览器打开 ${item.title}`"
                    title="在浏览器打开"
                    @click="openInBrowser(item)"
                  >
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M9.5 2.5h4v4M13.5 2.5 7.5 8.5M12 9.2v3.1a1.2 1.2 0 0 1-1.2 1.2H3.7a1.2 1.2 0 0 1-1.2-1.2V5.2A1.2 1.2 0 0 1 3.7 4h3.1" />
                    </svg>
                  </button>

                  <button
                    v-if="group.rootPath"
                    type="button"
                    class="slp-act"
                    :disabled="busyShareId === item.shareId"
                    :aria-label="`定位原笔记 ${item.title}`"
                    title="定位原笔记"
                    @click="locateSourceNote(item, group.rootPath)"
                  >
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M4 2.5h5.5L13 6v7.5H4z" />
                      <path d="M9.5 2.5V6H13" />
                    </svg>
                  </button>

                  <button
                    type="button"
                    class="slp-act"
                    :class="{ active: statsOpenShareId === item.shareId }"
                    :disabled="busyShareId === item.shareId"
                    :aria-label="`查看 ${item.title} 的访问统计`"
                    :aria-expanded="statsOpenShareId === item.shareId"
                    title="访问统计"
                    @click="toggleStats(item)"
                  >
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M3 13V9.5M6.5 13V6M10 13V8M13.5 13V3.5" />
                    </svg>
                  </button>

                  <button
                    v-if="shareEnabled"
                    type="button"
                    class="slp-act"
                    :class="{ active: editingShareId === item.shareId }"
                    :disabled="busyShareId === item.shareId"
                    :aria-label="`修改 ${item.title} 的权限设置`"
                    :aria-expanded="editingShareId === item.shareId"
                    title="密码与有效期"
                    @click="toggleEdit(item)"
                  >
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <circle cx="8" cy="8" r="2" />
                      <path d="M8 2.5v1.4M8 12.1v1.4M2.5 8h1.4M12.1 8h1.4M4.1 4.1l1 1M10.9 10.9l1 1M11.9 4.1l-1 1M5.1 10.9l-1 1" />
                    </svg>
                  </button>

                  <button
                    type="button"
                    class="slp-act slp-act--danger"
                    :disabled="busyShareId === item.shareId"
                    :aria-label="`撤销 ${item.title} 的分享`"
                    title="撤销链接"
                    @click="revokeTarget = item"
                  >
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M3 4.5h10M6.2 4.5V3.2h3.6v1.3M4.4 4.5l.6 8a1 1 0 0 0 1 .9h4a1 1 0 0 0 1-.9l.6-8" />
                    </svg>
                  </button>
                </div>
              </div>

              <div v-if="statsOpenShareId === item.shareId" class="slp-stats-drawer">
                <div class="slp-stats-head">
                  <span class="slp-stats-title">近 14 天访问统计</span>
                  <button
                    type="button"
                    class="slp-stats-refresh"
                    :disabled="statsLoadingId === item.shareId"
                    :aria-label="`刷新 ${item.title} 的访问统计`"
                    title="刷新统计"
                    @click="fetchShareStats(item.shareId, true)"
                  >
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M12.8 8a4.8 4.8 0 1 1-1.4-3.4" />
                      <path d="M12.8 2.8v2.9H9.9" />
                    </svg>
                  </button>
                </div>
                <p v-if="statsLoadingId === item.shareId && !statsCache[item.shareId]" class="slp-stats-hint">加载中…</p>
                <p v-else-if="statsErrors[item.shareId]" class="slp-row-err" role="alert">{{ statsErrors[item.shareId] }}</p>
                <template v-else-if="statsCache[item.shareId]">
                  <div class="slp-stats-metrics">
                    <div class="slp-stat-box">
                      <span>总访问</span>
                      <strong>{{ statsCache[item.shareId].totalViews }}</strong>
                    </div>
                    <div class="slp-stat-box">
                      <span>今日</span>
                      <strong>{{ statsCache[item.shareId].todayViews }}</strong>
                    </div>
                    <div class="slp-stat-box">
                      <span>近 7 天</span>
                      <strong>{{ statsCache[item.shareId].last7DaysViews }}</strong>
                    </div>
                  </div>
                  <div v-if="statsCache[item.shareId].daily.length" class="slp-stats-bars" aria-label="近 14 天访问趋势">
                    <span
                      v-for="point in statsCache[item.shareId].daily"
                      :key="point.date"
                      class="slp-stats-bar"
                      :style="{ height: statsBarHeight(statsCache[item.shareId], point.views) }"
                      :title="`${point.date}：${point.views} 次`"
                    />
                  </div>
                </template>
              </div>

              <div v-if="editingShareId === item.shareId" class="slp-edit-drawer">
                <div class="slp-edit-row">
                  <span class="slp-edit-label">有效期</span>
                  <div class="slp-seg" role="group" aria-label="有效期">
                    <button
                      v-for="opt in ([
                        { id: '7d', label: '7 天' },
                        { id: '30d', label: '30 天' },
                        { id: 'never', label: '永久' },
                      ] as const)"
                      :key="opt.id"
                      type="button"
                      :class="{ on: editExpiresIn === opt.id }"
                      :disabled="busyShareId === item.shareId"
                      @click="editExpiresIn = opt.id"
                    >{{ opt.label }}</button>
                  </div>
                </div>
                <div class="slp-edit-row">
                  <label class="slp-edit-check">
                    <input v-model="editPwdEnabled" type="checkbox" :disabled="busyShareId === item.shareId" />
                    <span>访问密码</span>
                  </label>
                  <input
                    v-if="editPwdEnabled"
                    v-model="editPwdInput"
                    type="password"
                    class="slp-edit-input"
                    autocomplete="new-password"
                    :placeholder="item.hasPassword ? '留空保持原密码' : '输入访问密码'"
                    :disabled="busyShareId === item.shareId"
                  />
                  <div class="slp-edit-actions">
                    <button
                      type="button"
                      class="slp-btn slp-btn--ghost"
                      :disabled="busyShareId === item.shareId"
                      @click="editingShareId = null"
                    >取消</button>
                    <button
                      type="button"
                      class="slp-btn slp-btn--primary"
                      :disabled="busyShareId === item.shareId"
                      @click="saveEdit(item)"
                    >{{ busyShareId === item.shareId ? '保存中…' : '保存' }}</button>
                  </div>
                </div>
              </div>

              <p v-if="rowErrors[item.shareId]" class="slp-row-err" role="alert">{{ rowErrors[item.shareId] }}</p>
            </li>
          </ul>
        </section>
      </div>

      <!-- 单库模式：直接平铺 -->
      <ul v-else class="slp-list slp-list--flat">
        <li
          v-for="item in filteredShares"
          :key="item.shareId"
          class="slp-row"
          :class="{ 'is-expired': isShareExpired(item) }"
        >
          <div class="slp-row-top">
            <div class="slp-row-main">
              <div class="slp-row-title-line">
                <strong :title="item.title">{{ item.title }}</strong>
                <span v-if="isShareExpired(item)" class="slp-badge slp-badge--danger">已过期</span>
                <span v-if="item.hasPassword" class="slp-badge" title="已启用访问密码">
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <rect x="3.5" y="7.5" width="9" height="6" rx="1.2" />
                    <path d="M5.5 7.5V5.5a2.5 2.5 0 0 1 5 0v2" />
                  </svg>
                  密码
                </span>
              </div>
              <div class="slp-row-meta">
                <code class="slp-path" :title="item.sourcePath">{{ item.sourcePath }}</code>
                <span aria-hidden="true">·</span>
                <span>{{ item.expiresAt ? (isShareExpired(item) ? `已于 ${formatDate(item.expiresAt)} 过期` : `至 ${formatDate(item.expiresAt)}`) : '永久' }}</span>
                <span aria-hidden="true">·</span>
                <span>{{ item.viewCount ?? 0 }} 次阅读</span>
                <span aria-hidden="true">·</span>
                <span :title="item.lastSyncedAt">更新于 {{ formatRelative(item.lastSyncedAt) }}</span>
              </div>
            </div>

            <div class="slp-row-actions">
              <button
                type="button"
                class="slp-act"
                :class="{ 'is-copied': copiedShareId === item.shareId }"
                :disabled="busyShareId === item.shareId"
                :aria-label="copiedShareId === item.shareId ? '已复制链接' : `复制 ${item.title} 的链接`"
                :title="copiedShareId === item.shareId ? '已复制' : '复制链接'"
                @click="copyLink(item)"
              >
                <svg v-if="copiedShareId === item.shareId" viewBox="0 0 16 16" aria-hidden="true">
                  <path d="m3.5 8.4 3 3 6-6.4" />
                </svg>
                <svg v-else viewBox="0 0 16 16" aria-hidden="true">
                  <rect x="5.5" y="5.5" width="7.5" height="7.5" rx="1.4" />
                  <path d="M3.5 10.5H3a1.2 1.2 0 0 1-1.2-1.2V3A1.2 1.2 0 0 1 3 1.8h6.3A1.2 1.2 0 0 1 10.5 3v.5" />
                </svg>
              </button>

              <button
                type="button"
                class="slp-act"
                :disabled="busyShareId === item.shareId"
                :aria-label="`在浏览器打开 ${item.title}`"
                title="在浏览器打开"
                @click="openInBrowser(item)"
              >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M9.5 2.5h4v4M13.5 2.5 7.5 8.5M12 9.2v3.1a1.2 1.2 0 0 1-1.2 1.2H3.7a1.2 1.2 0 0 1-1.2-1.2V5.2A1.2 1.2 0 0 1 3.7 4h3.1" />
                </svg>
              </button>

              <button
                v-if="vaultRootPath"
                type="button"
                class="slp-act"
                :disabled="busyShareId === item.shareId"
                :aria-label="`定位原笔记 ${item.title}`"
                title="定位原笔记"
                @click="locateSourceNote(item, vaultRootPath)"
              >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M4 2.5h5.5L13 6v7.5H4z" />
                  <path d="M9.5 2.5V6H13" />
                </svg>
              </button>

              <button
                type="button"
                class="slp-act"
                :class="{ active: statsOpenShareId === item.shareId }"
                :disabled="busyShareId === item.shareId"
                :aria-label="`查看 ${item.title} 的访问统计`"
                :aria-expanded="statsOpenShareId === item.shareId"
                title="访问统计"
                @click="toggleStats(item)"
              >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M3 13V9.5M6.5 13V6M10 13V8M13.5 13V3.5" />
                </svg>
              </button>

              <button
                v-if="shareEnabled"
                type="button"
                class="slp-act"
                :class="{ active: editingShareId === item.shareId }"
                :disabled="busyShareId === item.shareId"
                :aria-label="`修改 ${item.title} 的权限设置`"
                :aria-expanded="editingShareId === item.shareId"
                title="密码与有效期"
                @click="toggleEdit(item)"
              >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <circle cx="8" cy="8" r="2" />
                  <path d="M8 2.5v1.4M8 12.1v1.4M2.5 8h1.4M12.1 8h1.4M4.1 4.1l1 1M10.9 10.9l1 1M11.9 4.1l-1 1M5.1 10.9l-1 1" />
                </svg>
              </button>

              <button
                type="button"
                class="slp-act slp-act--danger"
                :disabled="busyShareId === item.shareId"
                :aria-label="`撤销 ${item.title} 的分享`"
                title="撤销链接"
                @click="revokeTarget = item"
              >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M3 4.5h10M6.2 4.5V3.2h3.6v1.3M4.4 4.5l.6 8a1 1 0 0 0 1 .9h4a1 1 0 0 0 1-.9l.6-8" />
                </svg>
              </button>
            </div>
          </div>

          <div v-if="statsOpenShareId === item.shareId" class="slp-stats-drawer">
            <div class="slp-stats-head">
              <span class="slp-stats-title">近 14 天访问统计</span>
              <button
                type="button"
                class="slp-stats-refresh"
                :disabled="statsLoadingId === item.shareId"
                :aria-label="`刷新 ${item.title} 的访问统计`"
                title="刷新统计"
                @click="fetchShareStats(item.shareId, true)"
              >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M12.8 8a4.8 4.8 0 1 1-1.4-3.4" />
                  <path d="M12.8 2.8v2.9H9.9" />
                </svg>
              </button>
            </div>
            <p v-if="statsLoadingId === item.shareId && !statsCache[item.shareId]" class="slp-stats-hint">加载中…</p>
            <p v-else-if="statsErrors[item.shareId]" class="slp-row-err" role="alert">{{ statsErrors[item.shareId] }}</p>
            <template v-else-if="statsCache[item.shareId]">
              <div class="slp-stats-metrics">
                <div class="slp-stat-box">
                  <span>总访问</span>
                  <strong>{{ statsCache[item.shareId].totalViews }}</strong>
                </div>
                <div class="slp-stat-box">
                  <span>今日</span>
                  <strong>{{ statsCache[item.shareId].todayViews }}</strong>
                </div>
                <div class="slp-stat-box">
                  <span>近 7 天</span>
                  <strong>{{ statsCache[item.shareId].last7DaysViews }}</strong>
                </div>
              </div>
              <div v-if="statsCache[item.shareId].daily.length" class="slp-stats-bars" aria-label="近 14 天访问趋势">
                <span
                  v-for="point in statsCache[item.shareId].daily"
                  :key="point.date"
                  class="slp-stats-bar"
                  :style="{ height: statsBarHeight(statsCache[item.shareId], point.views) }"
                  :title="`${point.date}：${point.views} 次`"
                />
              </div>
            </template>
          </div>

          <div v-if="editingShareId === item.shareId" class="slp-edit-drawer">
            <div class="slp-edit-row">
              <span class="slp-edit-label">有效期</span>
              <div class="slp-seg" role="group" aria-label="有效期">
                <button
                  v-for="opt in ([
                    { id: '7d', label: '7 天' },
                    { id: '30d', label: '30 天' },
                    { id: 'never', label: '永久' },
                  ] as const)"
                  :key="opt.id"
                  type="button"
                  :class="{ on: editExpiresIn === opt.id }"
                  :disabled="busyShareId === item.shareId"
                  @click="editExpiresIn = opt.id"
                >{{ opt.label }}</button>
              </div>
            </div>
            <div class="slp-edit-row">
              <label class="slp-edit-check">
                <input v-model="editPwdEnabled" type="checkbox" :disabled="busyShareId === item.shareId" />
                <span>访问密码</span>
              </label>
              <input
                v-if="editPwdEnabled"
                v-model="editPwdInput"
                type="password"
                class="slp-edit-input"
                autocomplete="new-password"
                :placeholder="item.hasPassword ? '留空保持原密码' : '输入访问密码'"
                :disabled="busyShareId === item.shareId"
              />
              <div class="slp-edit-actions">
                <button
                  type="button"
                  class="slp-btn slp-btn--ghost"
                  :disabled="busyShareId === item.shareId"
                  @click="editingShareId = null"
                >取消</button>
                <button
                  type="button"
                  class="slp-btn slp-btn--primary"
                  :disabled="busyShareId === item.shareId"
                  @click="saveEdit(item)"
                >{{ busyShareId === item.shareId ? '保存中…' : '保存' }}</button>
              </div>
            </div>
          </div>

          <p v-if="rowErrors[item.shareId]" class="slp-row-err" role="alert">{{ rowErrors[item.shareId] }}</p>
        </li>
      </ul>
    </template>

    <ConfirmDialog
      :open="revokeTarget !== null"
      :title="`撤销「${revokeTarget?.title ?? ''}」的分享链接？`"
      message="外部公开链接将立即失效，关联快照会被清除；本地笔记文件不会被删除或改动。"
      confirm-label="确认撤销"
      danger
      :busy="busyShareId !== null"
      @cancel="revokeTarget = null"
      @confirm="confirmRevoke"
    />

    <ConfirmDialog
      :open="cleanExpiredOpen"
      :title="`清理 ${expiredShareIds.length} 条已过期分享？`"
      message="将撤销这些已过期的分享记录并清理云端快照；本地笔记文件不受影响。"
      confirm-label="确认清理"
      danger
      :busy="batchBusy"
      @cancel="cleanExpiredOpen = false"
      @confirm="confirmCleanExpired"
    />
  </div>
</template>

<style scoped>
.slp-root {
  display: grid;
  gap: 12px;
}

.slp-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.slp-search {
  position: relative;
  flex: 1 1 180px;
  min-width: 160px;
  display: flex;
  align-items: center;
}

.slp-search svg {
  position: absolute;
  left: 9px;
  width: 13px;
  height: 13px;
  fill: none;
  stroke: var(--muted);
  stroke-width: 1.65;
  stroke-linecap: round;
  pointer-events: none;
}

.slp-search input {
  width: 100%;
  height: 30px;
  padding: 0 10px 0 28px;
  border: 1px solid color-mix(in srgb, var(--line) 92%, transparent);
  border-radius: 7px;
  background: var(--bg);
  color: var(--ink);
  font-size: 11.5px;
}

.slp-search input:focus {
  outline: none;
  border-color: color-mix(in srgb, var(--accent) 55%, var(--line));
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 14%, transparent);
}

.slp-filters {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 2px;
  border-radius: 7px;
  background: color-mix(in srgb, var(--surface) 60%, var(--panel));
}

.slp-pill {
  height: 26px;
  padding: 0 9px;
  border-radius: 5px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 10.5px;
  color: var(--muted);
  white-space: nowrap;
  transition: background 0.14s ease, color 0.14s ease;
}

.slp-pill:hover:not(.on) {
  color: var(--ink);
}

.slp-pill.on {
  background: var(--panel);
  color: var(--ink);
  font-weight: 600;
  box-shadow: 0 1px 2px color-mix(in srgb, #000 8%, transparent);
}

.slp-pill.is-warn:not(.on) {
  color: var(--danger);
}

.slp-pill-cnt {
  font-family: var(--font-mono);
  font-size: 9.5px;
  opacity: 0.78;
}

.slp-clean-btn {
  height: 28px;
  padding: 0 10px;
  margin-left: auto;
  border-radius: 7px;
  border: 1px solid color-mix(in srgb, var(--danger) 36%, var(--line));
  background: transparent;
  color: var(--danger);
  font-size: 10.5px;
  font-weight: 600;
  white-space: nowrap;
}

.slp-clean-btn:hover:not(:disabled) {
  background: color-mix(in srgb, var(--danger) 10%, var(--panel));
}

.slp-feedback {
  margin: 0;
  padding: 7px 10px;
  border-radius: 7px;
  font-size: 11px;
}

.slp-feedback--ok {
  background: color-mix(in srgb, var(--accent) 10%, var(--panel));
  color: var(--accent);
}

.slp-feedback--err {
  background: color-mix(in srgb, var(--danger) 10%, var(--panel));
  color: var(--danger);
}

.slp-skeleton {
  display: grid;
  gap: 8px;
}

.slp-skel-row {
  height: 46px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--surface) 75%, var(--panel));
}

.slp-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 24px 12px;
  border-radius: 9px;
  border: 1px dashed color-mix(in srgb, var(--line) 90%, transparent);
  color: var(--muted);
  font-size: 11.5px;
}

.slp-empty svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
  opacity: 0.7;
}

.slp-groups {
  display: grid;
  gap: 10px;
}

.slp-group {
  border: 1px solid color-mix(in srgb, var(--line) 82%, transparent);
  border-radius: 10px;
  background: color-mix(in srgb, var(--bg) 55%, var(--panel));
  overflow: hidden;
}

.slp-group-head {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 12px;
  text-align: left;
  background: transparent;
  transition: background 0.14s ease;
}

.slp-group-head:hover {
  background: color-mix(in srgb, var(--accent) 5%, transparent);
}

.slp-group-bar {
  width: 4px;
  height: 16px;
  border-radius: 2px;
  flex: none;
}

.slp-group-name {
  font-size: 12px;
  font-weight: 600;
  color: var(--ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.slp-tag {
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 9.5px;
  color: var(--muted);
  background: color-mix(in srgb, var(--surface) 75%, var(--panel));
  flex: none;
}

.slp-tag--accent {
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 12%, var(--panel));
}

.slp-group-count {
  margin-left: auto;
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--muted);
}

.slp-group-chevron {
  width: 14px;
  height: 14px;
  display: grid;
  place-items: center;
  color: var(--muted);
  transition: transform 0.15s ease;
}

.slp-group-chevron svg {
  width: 11px;
  height: 11px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.slp-group-chevron.open {
  transform: rotate(90deg);
}

.slp-list {
  list-style: none;
  margin: 0;
  padding: 0;
  border-top: 1px solid color-mix(in srgb, var(--line) 72%, transparent);
}

.slp-list--flat {
  border: 1px solid color-mix(in srgb, var(--line) 82%, transparent);
  border-radius: 10px;
  background: color-mix(in srgb, var(--bg) 55%, var(--panel));
  overflow: hidden;
}

.slp-row {
  padding: 9px 12px;
  display: grid;
  gap: 8px;
  transition: background 0.14s ease;
}

.slp-row + .slp-row {
  border-top: 1px solid color-mix(in srgb, var(--line) 64%, transparent);
}

.slp-row:hover {
  background: color-mix(in srgb, var(--accent) 4%, transparent);
}

.slp-row.is-expired .slp-row-title-line strong {
  color: var(--muted);
}

.slp-row-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-width: 0;
}

.slp-row-main {
  min-width: 0;
  flex: 1;
  display: grid;
  gap: 3px;
}

.slp-row-title-line {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.slp-row-title-line strong {
  font-size: 12px;
  font-weight: 600;
  color: var(--ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.slp-badge {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 9.5px;
  font-weight: 600;
  flex: none;
  background: color-mix(in srgb, var(--surface) 78%, var(--panel));
  color: var(--muted);
}

.slp-badge svg {
  width: 10px;
  height: 10px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.slp-badge--danger {
  background: color-mix(in srgb, var(--danger) 12%, var(--panel));
  color: var(--danger);
}

.slp-row-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  font-size: 10px;
  color: var(--muted);
  min-width: 0;
}

.slp-path {
  font-family: var(--font-mono);
  font-size: 9.5px;
  color: color-mix(in srgb, var(--muted) 92%, var(--ink));
  max-width: 240px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.slp-row-actions {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex: none;
}

.slp-act {
  width: 26px;
  height: 26px;
  border-radius: 6px;
  display: grid;
  place-items: center;
  color: var(--muted);
  transition: background 0.14s ease, color 0.14s ease;
}

.slp-act svg {
  width: 13.5px;
  height: 13.5px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.65;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.slp-act:hover:not(:disabled),
.slp-act.active {
  background: color-mix(in srgb, var(--accent) 12%, var(--panel));
  color: var(--accent);
}

.slp-act.is-copied {
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 14%, var(--panel));
}

.slp-act--danger:hover:not(:disabled) {
  background: color-mix(in srgb, var(--danger) 12%, var(--panel));
  color: var(--danger);
}

.slp-act:disabled {
  opacity: 0.45;
  cursor: default;
}

.slp-edit-drawer {
  padding: 10px 11px;
  border-radius: 8px;
  border: 1px solid color-mix(in srgb, var(--line) 85%, transparent);
  background: var(--panel);
  display: grid;
  gap: 8px;
}

.slp-edit-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.slp-edit-label {
  font-size: 10.5px;
  color: var(--muted);
}

.slp-seg {
  display: inline-flex;
  gap: 2px;
  padding: 2px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--surface) 65%, var(--panel));
}

.slp-seg button {
  height: 24px;
  padding: 0 9px;
  border-radius: 4px;
  font-size: 10.5px;
  color: var(--muted);
}

.slp-seg button.on {
  background: var(--panel);
  color: var(--ink);
  font-weight: 600;
  box-shadow: 0 1px 2px color-mix(in srgb, #000 8%, transparent);
}

.slp-edit-check {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  color: var(--ink);
}

.slp-edit-input {
  flex: 1 1 140px;
  min-width: 130px;
  height: 28px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid color-mix(in srgb, var(--line) 92%, transparent);
  background: var(--bg);
  color: var(--ink);
  font-size: 11px;
}

.slp-edit-actions {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.slp-btn {
  height: 26px;
  padding: 0 11px;
  border-radius: 6px;
  font-size: 10.5px;
  font-weight: 600;
}

.slp-btn--ghost {
  border: 1px solid color-mix(in srgb, var(--line) 92%, transparent);
  background: var(--panel);
  color: var(--ink);
}

.slp-btn--primary {
  background: var(--accent);
  color: #fffefa;
}

:root[data-color-mode='dark'] .slp-btn--primary {
  color: #10231b;
}

.slp-stats-drawer {
  padding: 10px 11px;
  border-radius: 8px;
  border: 1px solid color-mix(in srgb, var(--line) 85%, transparent);
  background: var(--panel);
  display: grid;
  gap: 8px;
}

.slp-stats-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.slp-stats-title {
  font-size: 10.5px;
  font-weight: 600;
  color: var(--muted);
}

.slp-stats-refresh {
  width: 22px;
  height: 22px;
  border-radius: 5px;
  display: grid;
  place-items: center;
  color: var(--muted);
}

.slp-stats-refresh svg {
  width: 12px;
  height: 12px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.slp-stats-refresh:hover:not(:disabled) {
  background: color-mix(in srgb, var(--accent) 10%, var(--panel));
  color: var(--accent);
}

.slp-stats-hint {
  margin: 0;
  font-size: 10.5px;
  color: var(--muted);
}

.slp-stats-metrics {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}

.slp-stat-box {
  padding: 6px 8px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--surface) 60%, var(--panel));
  display: grid;
  gap: 2px;
}

.slp-stat-box span {
  font-size: 9.5px;
  color: var(--muted);
}

.slp-stat-box strong {
  font-family: var(--font-mono);
  font-size: 13px;
  color: var(--ink);
}

.slp-stats-bars {
  display: flex;
  align-items: flex-end;
  gap: 3px;
  height: 30px;
  padding-top: 2px;
}

.slp-stats-bar {
  flex: 1;
  min-width: 4px;
  border-radius: 2px 2px 0 0;
  background: color-mix(in srgb, var(--accent) 72%, var(--panel));
}

.slp-row-err {
  margin: 0;
  font-size: 10.5px;
  color: var(--danger);
}
</style>
