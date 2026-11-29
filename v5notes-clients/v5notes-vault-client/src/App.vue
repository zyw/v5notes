<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { useAccount } from './account'
import { useSyncCoordinator } from './sync'
import WelcomeView from './views/WelcomeView.vue'
import VaultHubView from './views/VaultHubView.vue'
import SettingsView from './views/SettingsView.vue'
import WorkspaceView from './views/WorkspaceView.vue'
import VaultBadge from './components/VaultBadge.vue'
import CreateVaultDialog from './components/CreateVaultDialog.vue'
import VaultAppearanceDialog from './components/VaultAppearanceDialog.vue'
import VaultQuickSwitcher from './components/VaultQuickSwitcher.vue'
import VaultRegistryDialog from './components/VaultRegistryDialog.vue'
import UpdateDialog from './components/UpdateDialog.vue'
import type { OpenedVault, VaultRegistryEntry } from './vault/types'
import { applyAppearance, loadAppearancePrefs } from './appearance/themes'
import {
  applyVaultColorForPath,
  resolveVaultColor,
  setVaultColor,
  setVaultColorFromVault,
} from './appearance/vaultColors'
import {
  disambiguateVaultPaths,
  resolveVaultBadge,
  setVaultBadge,
  setVaultBadgeFromVault,
  type VaultBadgeConfig,
} from './appearance/vaultBadge'
import { readAppearanceFile, updateAppearanceFile } from './theme-host'
import {
  hydrateRecentVaults,
  hydrateVaultRegistry,
  listVaultRegistry,
  setVaultHidden,
  setVaultPinned,
  unregisterVault,
} from './vault/recent'
import { vaultWorkspace } from './vault/workspace'
import { attachExtensionRuntimeVault, getThemeHost } from './extension/runtime'
import { useAppUpdate } from './update'
import { applyColorModeChange, isValidColorMode, syncTrayColorMode } from './desktop/traySettings'
import {
  VAULT_SLOT_CHORD_PREFIX,
  formatVaultSlotShortcut,
  getFormattedShortcut,
  getShortcutChord,
  isChordBoundToAction,
  isRecordingShortcut,
  matchVaultSlotShortcut,
  matchesShortcut,
} from './models/shortcuts'

type Page = 'launch' | 'workspace' | 'hub' | 'settings'

const page = ref<Page>('launch')
const vault = ref<OpenedVault | null>(null)
const banner = ref<string | null>(null)
const workspaceDirty = ref(false)
const busy = ref(false)

const registryEntries = ref<VaultRegistryEntry[]>([])
const missingPaths = ref<Set<string>>(new Set())
const probingRegistry = ref(false)
const colorRevision = ref(0)

const createOpen = ref(false)
const createError = ref<string | null>(null)
const scanDialogOpen = ref(false)
const quickSwitcherOpen = ref(false)
const addMenuOpen = ref(false)
const appearanceTarget = ref<{ rootPath: string; name: string } | null>(null)

const hoveredVaultId = ref<string | null>(null)
const tooltipTop = ref(0)
const sysStatusOpen = ref(false)
const sysStatusTop = ref(10)

const settingsRef = ref<{
  clearSwitching: () => void
  reportSwitchFailure: (message: string) => void
  refreshAppearance: () => void
} | null>(null)
const workspaceRef = ref<{
  isDirty: () => boolean
  save: () => Promise<boolean>
  requestClose: () => void
} | null>(null)

const account = useAccount()
const sync = useSyncCoordinator(account)

/**
 * 设置页当前正在看哪个库。它可以是没在工作区打开的那个库：
 * 看某个库的设置不等于进入它，所以不碰最近列表、不碰工作区状态。
 */
const settingsVault = ref<OpenedVault | null>(null)
const settingsVaultHandles = computed<OpenedVault | null>(() =>
  page.value === 'settings' ? settingsVault.value : null,
)
watch(page, next => {
  if (next !== 'settings') {
    settingsVault.value = null
    return
  }
  if (!settingsVault.value) settingsVault.value = vault.value
})

const disambiguated = computed(() => disambiguateVaultPaths(registryEntries.value))

/** Option A: 置顶库固定在最上方 + 其余未隐藏库保持当前会话内顺序（启动时按最近使用初始化）。 */
const railSections = computed(() => {
  const visible = registryEntries.value.filter(entry => !entry.hidden)
  const pinned = visible.filter(entry => entry.pinned)
  const recent = visible.filter(entry => !entry.pinned)
  return { pinned, recent, all: [...pinned, ...recent] }
})

const railShortcutMap = computed(() => {
  const map = new Map<string, number>()
  railSections.value.all.slice(0, 9).forEach((entry, index) => {
    map.set(entry.rootPath, index + 1)
  })
  return map
})

const hoveredVault = computed(() => {
  if (!hoveredVaultId.value) return null
  return registryEntries.value.find(entry => entry.rootPath === hoveredVaultId.value) ?? null
})

const sessionOrder = new Map<string, number>()
let nextSessionOrder = 0

function refreshRegistryList() {
  const raw = listVaultRegistry()
  if (sessionOrder.size === 0) {
    const initial = [...raw].sort((a, b) => b.openedAt.localeCompare(a.openedAt))
    for (const entry of initial) {
      if (!sessionOrder.has(entry.rootPath)) {
        sessionOrder.set(entry.rootPath, nextSessionOrder++)
      }
    }
  } else {
    for (const entry of raw) {
      if (!sessionOrder.has(entry.rootPath)) {
        sessionOrder.set(entry.rootPath, nextSessionOrder++)
      }
    }
  }
  registryEntries.value = [...raw].sort(
    (a, b) => (sessionOrder.get(a.rootPath) ?? 0) - (sessionOrder.get(b.rootPath) ?? 0),
  )
}

function explain(errorValue: unknown): string {
  return errorValue instanceof Error ? errorValue.message : String(errorValue)
}

async function hydrateEntryAppearance(rootPath: string): Promise<void> {
  try {
    const appearance = await readAppearanceFile(rootPath)
    setVaultColorFromVault(appearance?.vaultColor, rootPath)
    setVaultBadgeFromVault(appearance, rootPath)
    colorRevision.value += 1
  } catch {
    /* 离线/未授权时沿用本机回退 */
  }
}

async function hydrateAllAppearances(entries: readonly VaultRegistryEntry[]): Promise<void> {
  await Promise.all(entries.map(entry => hydrateEntryAppearance(entry.rootPath)))
}

async function probeAllEntries(): Promise<void> {
  if (probingRegistry.value || !registryEntries.value.length || !isTauri()) return
  probingRegistry.value = true
  try {
    const entries = [...registryEntries.value]
    const results = await Promise.all(entries.map(entry => vaultWorkspace.probeVaultRoot(entry.rootPath)))
    const nextMissing = new Set<string>()
    entries.forEach((entry, index) => {
      const result = results[index]
      if (!result?.ok) {
        nextMissing.add(entry.rootPath)
      } else if (result.name && result.name !== entry.name) {
        vaultWorkspace.renameRegisteredVault(entry.rootPath, result.name)
      }
    })
    missingPaths.value = nextMissing
    refreshRegistryList()
  } finally {
    probingRegistry.value = false
  }
}

watch(
  () => vault.value?.rootPath,
  async path => {
    let storedColor: string | undefined
    let appearance: Awaited<ReturnType<typeof readAppearanceFile>> = null
    if (path) {
      try {
        appearance = await readAppearanceFile(path)
        storedColor = appearance?.vaultColor
      } catch {
        storedColor = undefined
      }
    }
    if (path !== vault.value?.rootPath) return
    setVaultColorFromVault(storedColor, path)
    setVaultBadgeFromVault(appearance, path)
    applyVaultColorForPath(path)
    colorRevision.value += 1
    sync.vault.value = vault.value
  },
  { immediate: true },
)

async function ensureSavedBeforeSwitch(): Promise<boolean> {
  if (vault.value && workspaceDirty.value && workspaceRef.value) {
    const ok = await workspaceRef.value.save()
    if (!ok) {
      banner.value = '当前笔记保存失败，暂不切换库'
      return false
    }
  }
  return true
}

function onOpened(opened: OpenedVault) {
  vault.value = opened
  banner.value = null
  const nextMissing = new Set(missingPaths.value)
  nextMissing.delete(opened.rootPath)
  missingPaths.value = nextMissing
  refreshRegistryList()
  void hydrateEntryAppearance(opened.rootPath)
  page.value = 'workspace'
}

async function switchToVault(rootPath: string): Promise<void> {
  addMenuOpen.value = false
  hoveredVaultId.value = null
  if (vault.value?.rootPath === rootPath) {
    page.value = 'workspace'
    return
  }
  if (!isTauri()) {
    banner.value = '请通过桌面应用打开本地文件夹'
    return
  }
  if (!(await ensureSavedBeforeSwitch())) return
  busy.value = true
  banner.value = null
  try {
    const opened = await vaultWorkspace.openRecent(rootPath)
    onOpened(opened)
  } catch (error) {
    const nextMissing = new Set(missingPaths.value)
    nextMissing.add(rootPath)
    missingPaths.value = nextMissing
    banner.value = explain(error)
  } finally {
    busy.value = false
  }
}

function closeVault() {
  attachExtensionRuntimeVault(null)
  vault.value = null
  workspaceDirty.value = false
  refreshRegistryList()
  page.value = registryEntries.value.length > 0 ? 'hub' : 'launch'
}

function openCreateDialog() {
  addMenuOpen.value = false
  createError.value = null
  createOpen.value = true
}

async function submitCreate(payload: { name: string; colorId: string; badge: VaultBadgeConfig; welcomeNote: boolean }) {
  if (!isTauri()) {
    createError.value = '请通过桌面应用（tauri dev / 安装包）打开，浏览器预览无法访问本地文件夹。'
    return
  }
  if (!(await ensureSavedBeforeSwitch())) {
    createOpen.value = false
    return
  }
  createError.value = null
  busy.value = true
  try {
    const opened = await vaultWorkspace.pickAndCreateVault(payload.name, { welcomeNote: payload.welcomeNote })
    if (opened) {
      setVaultColor(opened.rootPath, payload.colorId)
      setVaultBadge(opened.rootPath, payload.badge)
      await updateAppearanceFile(opened.rootPath, {
        vaultColor: payload.colorId,
        badgeType: payload.badge.badgeType,
        badgeText: payload.badge.badgeText ?? '',
        badgeIcon: payload.badge.badgeIcon,
      }).catch(() => {
        /* 写不进去时保留本机缓存 */
      })
      createOpen.value = false
      onOpened(opened)
    }
  } catch (error) {
    createError.value = explain(error)
  } finally {
    busy.value = false
  }
}

async function openExistingVault() {
  addMenuOpen.value = false
  if (!isTauri()) {
    banner.value = '请通过桌面应用打开本地文件夹'
    return
  }
  if (!(await ensureSavedBeforeSwitch())) return
  busy.value = true
  banner.value = null
  try {
    const opened = await vaultWorkspace.pickAndOpenVault()
    if (opened) {
      if (page.value === 'settings') settingsVault.value = opened
      onOpened(opened)
    }
  } catch (error) {
    banner.value = explain(error)
  } finally {
    busy.value = false
  }
}

async function openDefaultVault() {
  addMenuOpen.value = false
  if (!isTauri()) {
    banner.value = '请通过桌面应用打开本地文件夹'
    return
  }
  if (!(await ensureSavedBeforeSwitch())) return
  busy.value = true
  banner.value = null
  try {
    const opened = await vaultWorkspace.openDefaultVault()
    onOpened(opened)
  } catch (error) {
    banner.value = explain(error)
  } finally {
    busy.value = false
  }
}

function openScanDialog() {
  addMenuOpen.value = false
  scanDialogOpen.value = true
}

function handleScanClose() {
  scanDialogOpen.value = false
  refreshRegistryList()
  void hydrateAllAppearances(registryEntries.value)
  void probeAllEntries()
}

async function handleOpenFromScan(rootPath: string) {
  scanDialogOpen.value = false
  await switchToVault(rootPath)
}

function openHub() {
  addMenuOpen.value = false
  if (!registryEntries.value.length) {
    page.value = 'launch'
    return
  }
  page.value = page.value === 'hub' && vault.value ? 'workspace' : 'hub'
  if (page.value === 'hub') void probeAllEntries()
}

async function goSettings() {
  addMenuOpen.value = false
  if (page.value === 'settings') {
    page.value = vault.value ? 'workspace' : registryEntries.value.length ? 'hub' : 'launch'
    return
  }
  if (page.value === 'workspace' && workspaceDirty.value && workspaceRef.value) {
    const ok = await workspaceRef.value.save()
    if (!ok) {
      banner.value = '请先保存当前笔记再进入设置'
      return
    }
  }
  page.value = 'settings'
}

async function openSettingsFromTray() {
  addMenuOpen.value = false
  if (page.value === 'settings') return
  if (page.value === 'workspace' && workspaceDirty.value && workspaceRef.value) {
    const ok = await workspaceRef.value.save()
    if (!ok) {
      banner.value = '请先保存当前笔记再进入设置'
      return
    }
  }
  page.value = 'settings'
}

/** 设置页库列表：仅切换设置面板看的库，不打乱工作区与最近顺序。 */
async function switchVaultFromSettings(rootPath: string) {
  const settings = settingsRef.value
  if (workspaceRef.value && workspaceDirty.value) {
    const saved = await workspaceRef.value.save()
    if (!saved) {
      settings?.reportSwitchFailure('当前笔记保存失败，暂不切换库')
      return
    }
  }
  try {
    const opened = await vaultWorkspace.openForSettings(rootPath)
    settingsVault.value = opened
    sync.vault.value = opened
  } catch (error) {
    settings?.reportSwitchFailure(explain(error))
  }
}

function onVaultDeletedFromSettings(rootPath: string) {
  if (vault.value?.rootPath === rootPath) {
    closeVault()
    return
  }
  settingsVault.value = null
  refreshRegistryList()
  page.value = registryEntries.value.length ? 'hub' : 'launch'
}

function togglePin(rootPath: string) {
  const entry = registryEntries.value.find(item => item.rootPath === rootPath)
  if (!entry) return
  setVaultPinned(rootPath, !entry.pinned)
  refreshRegistryList()
}

function toggleHidden(rootPath: string) {
  const entry = registryEntries.value.find(item => item.rootPath === rootPath)
  if (!entry) return
  setVaultHidden(rootPath, !entry.hidden)
  refreshRegistryList()
}

function handleUnregister(rootPath: string) {
  unregisterVault(rootPath)
  if (vault.value?.rootPath === rootPath) {
    closeVault()
    return
  }
  refreshRegistryList()
  if (!registryEntries.value.length) page.value = 'launch'
}

function openAppearanceFor(entry: { rootPath: string; name: string }) {
  appearanceTarget.value = entry
}

function handleAppearanceSaved(payload: { rootPath: string }) {
  appearanceTarget.value = null
  colorRevision.value += 1
  if (vault.value?.rootPath === payload.rootPath) {
    applyVaultColorForPath(payload.rootPath)
  }
}

function railColor(rootPath: string): string {
  void colorRevision.value
  return resolveVaultColor(rootPath).color
}

function isRailSyncing(rootPath: string): boolean {
  return sync.vault.value?.rootPath === rootPath && sync.syncing.value
}

function showTooltip(event: MouseEvent | FocusEvent, rootPath: string) {
  const target = event.currentTarget as HTMLElement | null
  if (!target) return
  sysStatusOpen.value = false
  const rect = target.getBoundingClientRect()
  tooltipTop.value = Math.max(12, Math.min(window.innerHeight - 80, rect.top - 4))
  hoveredVaultId.value = rootPath
}

function hideTooltip() {
  hoveredVaultId.value = null
}

function showSysStatus(event: MouseEvent | FocusEvent) {
  const target = event.currentTarget as HTMLElement | null
  if (!target) return
  hoveredVaultId.value = null
  const rect = target.getBoundingClientRect()
  sysStatusTop.value = Math.max(10, Math.min(window.innerHeight - 220, rect.top))
  sysStatusOpen.value = true
}

function hideSysStatus() {
  sysStatusOpen.value = false
}

function onBeforeUnload(event: BeforeUnloadEvent) {
  if (!workspaceDirty.value) return
  event.preventDefault()
  event.returnValue = ''
}

function dismissReauth() {
  account.dismissSessionExpired()
}

async function savePristine(): Promise<boolean> {
  if (!workspaceDirty.value || !workspaceRef.value) return true
  const saved = await workspaceRef.value.save()
  if (!saved) banner.value = '当前笔记保存失败，已暂停安装更新'
  return saved
}

const {
  updateState,
  currentVersion,
  updateChecking,
  offeredVersion,
  releaseNotesAvailable,
  requestUpdateCheck,
  showInstalledNotes,
  downloadUpdate,
  installReadyUpdate,
  retryUpdate,
  dismissUpdateLater,
  closeUpdate,
  cancelUpdateDownload,
} = useAppUpdate({
  currentVault: () => (page.value === 'workspace' ? vault.value : null),
  savePristine,
})

const settingsShortcut = computed(() => getFormattedShortcut('app.settings'))
const quickSwitchShortcut = computed(() => getFormattedShortcut('vault.quickSwitch'))
const hubShortcut = computed(() => getFormattedShortcut('vault.hub'))

const systemStatus = computed(() => {
  void sysStatusOpen.value
  void colorRevision.value

  const statusObj = sync.syncStatus.value
  const syncCode = statusObj?.status ?? null
  const isSyncing =
    sync.syncing.value || syncCode === 'syncing' || syncCode === 'binding' || syncCode === 'retrying'
  const syncError = syncCode === 'error' || syncCode === 'over-quota' || syncCode === 'conflict'
  const missingCount = missingPaths.value.size

  let pillClass: 'ok' | 'syncing' | 'warning' = 'ok'
  let pillText = '运行正常'
  if (isSyncing) {
    pillClass = 'syncing'
    pillText = '同步中'
  } else if (account.sessionExpired.value) {
    pillClass = 'warning'
    pillText = '登录过期'
  } else if (syncError) {
    pillClass = 'warning'
    pillText = '同步异常'
  } else if (missingCount > 0) {
    pillClass = 'warning'
    pillText = `${missingCount} 个库异常`
  }

  let syncLabel = account.loggedIn.value ? '未开启云同步' : '仅本地运行'
  let syncWarn = false
  if (sync.syncing.value || syncCode === 'syncing') {
    syncLabel = '正在同步…'
  } else if (syncCode === 'binding') {
    syncLabel = '正在绑定云端库…'
  } else if (syncCode === 'retrying') {
    syncLabel = '等待重试同步'
  } else if (syncCode === 'offline') {
    syncLabel = '离线（已暂停同步）'
  } else if (syncCode === 'conflict') {
    syncLabel = `存在冲突（${statusObj?.conflictPaths.length ?? 0}）`
    syncWarn = true
  } else if (syncCode === 'over-quota') {
    syncLabel = '云端空间已满'
    syncWarn = true
  } else if (syncCode === 'error') {
    syncLabel = '同步出错'
    syncWarn = true
  } else if (syncCode === 'idle') {
    syncLabel = statusObj?.cloudVaultId ? '已开启云同步' : '未绑定云端库'
  }

  let accountLabel = '未登录'
  let accountWarn = false
  if (account.sessionExpired.value) {
    accountLabel = '登录已过期'
    accountWarn = true
  } else if (account.loggedIn.value) {
    accountLabel = `已登录 · ${account.profile.value?.nickName || account.username.value || '用户'}`
  }

  const totalVaults = registryEntries.value.length
  let vaultLabel = '尚未添加库'
  let vaultWarn = false
  if (totalVaults > 0) {
    if (missingCount > 0) {
      vaultLabel = `${totalVaults} 个库（${missingCount} 缺失）`
      vaultWarn = true
    } else {
      vaultLabel = vault.value ? `${totalVaults} 个库 · 当前 ${vault.value.name}` : `${totalVaults} 个库`
    }
  }

  const runtimeLabel = isTauri() ? '托盘常驻 · 单实例' : '浏览器预览'
  const footLeft = offeredVersion.value
    ? `发现新版本 v${offeredVersion.value}`
    : vault.value
      ? '本地文件监听正常'
      : '就绪'
  const footRight =
    typeof document !== 'undefined' && document.documentElement.dataset.colorMode === 'dark'
      ? '深色外观'
      : '浅色外观'

  return {
    version: currentVersion.value ? `v${currentVersion.value}` : 'v2.1.0',
    pillClass,
    pillText,
    syncLabel,
    syncWarn,
    accountLabel,
    accountWarn,
    vaultLabel,
    vaultWarn,
    runtimeLabel,
    dirty: workspaceDirty.value,
    footLeft,
    footRight,
  }
})

function shortcutLabelFor(rootPath: string): string {
  const num = railShortcutMap.value.get(rootPath)
  return num ? formatVaultSlotShortcut(num) : ''
}

function onWindowKeydown(event: KeyboardEvent) {
  if (isRecordingShortcut() || event.isComposing) return

  if (matchesShortcut(event, getShortcutChord('vault.quickSwitch'))) {
    if (registryEntries.value.length > 0) {
      event.preventDefault()
      quickSwitcherOpen.value = true
    }
    return
  }

  if (matchesShortcut(event, getShortcutChord('vault.hub'))) {
    if (registryEntries.value.length > 0) {
      event.preventDefault()
      if (page.value === 'hub' && vault.value) {
        page.value = 'workspace'
      } else {
        openHub()
      }
    }
    return
  }

  const slot = matchVaultSlotShortcut(event)
  if (slot !== null && !isChordBoundToAction(`${VAULT_SLOT_CHORD_PREFIX}${slot}`)) {
    const target = railSections.value.all[slot - 1]
    if (target) {
      event.preventDefault()
      void switchToVault(target.rootPath)
    }
    return
  }

  if (page.value !== 'settings' && matchesShortcut(event, getShortcutChord('app.settings'))) {
    event.preventDefault()
    void goSettings()
    return
  }

  if (
    event.key === 'Escape' &&
    !createOpen.value &&
    !scanDialogOpen.value &&
    !quickSwitcherOpen.value &&
    !appearanceTarget.value
  ) {
    if (addMenuOpen.value) {
      addMenuOpen.value = false
      return
    }
    if ((page.value === 'hub' || page.value === 'settings') && vault.value) {
      event.preventDefault()
      page.value = 'workspace'
    }
  }
}

function onDocumentClick(event: MouseEvent) {
  const target = event.target as HTMLElement | null
  if (addMenuOpen.value && !target?.closest('.rail-add-menu') && !target?.closest('.rail-add-btn')) {
    addMenuOpen.value = false
  }
}

let unlistenTrayExit: UnlistenFn | null = null
let unlistenTrayOpenSettings: UnlistenFn | null = null
let unlistenTrayCheckUpdate: UnlistenFn | null = null
let unlistenTrayColorMode: UnlistenFn | null = null

onMounted(async () => {
  const initialAppearance = loadAppearancePrefs()
  applyAppearance(initialAppearance)
  void syncTrayColorMode(initialAppearance.colorMode)
  window.addEventListener('beforeunload', onBeforeUnload)
  window.addEventListener('keydown', onWindowKeydown)
  document.addEventListener('click', onDocumentClick)

  if (isTauri()) {
    unlistenTrayExit = await listen('app-exit-requested', async () => {
      if (workspaceDirty.value && workspaceRef.value) {
        const saved = await workspaceRef.value.save()
        if (!saved) {
          await invoke('show_main_window_cmd')
          banner.value = '当前笔记保存失败，已取消退出'
          return
        }
      }
      await invoke('exit_app')
    })
    unlistenTrayOpenSettings = await listen('tray-open-settings', () => {
      void openSettingsFromTray()
    })
    unlistenTrayCheckUpdate = await listen('tray-check-update', () => {
      void requestUpdateCheck()
    })
    unlistenTrayColorMode = await listen<string>('tray-color-mode-changed', async (event) => {
      if (!isValidColorMode(event.payload)) return
      await applyColorModeChange(event.payload, getThemeHost())
      settingsRef.value?.refreshAppearance()
    })
  }

  await Promise.all([hydrateVaultRegistry(), hydrateRecentVaults()])
  refreshRegistryList()

  if (!registryEntries.value.length) {
    page.value = 'launch'
    return
  }

  void hydrateAllAppearances(registryEntries.value)

  // 自动打开上次使用的未隐藏库，跳过旧欢迎页直达工作区。
  const preferred =
    railSections.value.all[0] ??
    [...registryEntries.value].sort((a, b) => b.openedAt.localeCompare(a.openedAt))[0]

  if (preferred && isTauri()) {
    try {
      const opened = await vaultWorkspace.openRecent(preferred.rootPath)
      onOpened(opened)
      void probeAllEntries()
      return
    } catch {
      const nextMissing = new Set(missingPaths.value)
      nextMissing.add(preferred.rootPath)
      missingPaths.value = nextMissing
      page.value = 'hub'
      void probeAllEntries()
      return
    }
  }

  page.value = 'hub'
})

onUnmounted(() => {
  unlistenTrayExit?.()
  unlistenTrayExit = null
  unlistenTrayOpenSettings?.()
  unlistenTrayOpenSettings = null
  unlistenTrayCheckUpdate?.()
  unlistenTrayCheckUpdate = null
  unlistenTrayColorMode?.()
  unlistenTrayColorMode = null
  window.removeEventListener('beforeunload', onBeforeUnload)
  window.removeEventListener('keydown', onWindowKeydown)
  document.removeEventListener('click', onDocumentClick)
})
</script>

<template>
  <div
    class="shell"
    :class="{
      'is-workspace': page === 'workspace',
      'is-welcome': page === 'launch',
      'is-hub': page === 'hub',
      'is-settings': page === 'settings',
    }"
  >
    <aside class="vault-rail" aria-label="库轨道">
      <div
        class="rail-brand"
        tabindex="0"
        aria-label="V5Notes Vault 系统状态"
        aria-describedby="sys-status-card"
        @mouseenter="showSysStatus"
        @focus="showSysStatus"
        @mouseleave="hideSysStatus"
        @blur="hideSysStatus"
      >
        <img class="ribbon-mark" src="./assets/brand-icon.png" width="34" height="34" alt="" />
      </div>

      <nav v-if="registryEntries.length" class="rail-scroll" aria-label="已打开与置顶的库">
        <div
          v-for="entry in railSections.pinned"
          :key="entry.rootPath"
          class="rail-vault-wrap"
          :class="{
            active: page === 'workspace' && vault?.rootPath === entry.rootPath,
            missing: missingPaths.has(entry.rootPath),
          }"
          :style="{ '--item-color': railColor(entry.rootPath) }"
        >
          <button
            type="button"
            class="rail-vault-btn"
            :aria-label="entry.name"
            :aria-current="page === 'workspace' && vault?.rootPath === entry.rootPath ? 'page' : undefined"
            @click="switchToVault(entry.rootPath)"
            @mouseenter="showTooltip($event, entry.rootPath)"
            @focus="showTooltip($event, entry.rootPath)"
            @mouseleave="hideTooltip"
            @blur="hideTooltip"
          >
            <VaultBadge
              :name="entry.name"
              :color="railColor(entry.rootPath)"
              :badge="resolveVaultBadge(entry.rootPath)"
              size="rail"
            />
            <span v-if="missingPaths.has(entry.rootPath)" class="rail-status-dot missing" aria-hidden="true" />
            <span v-else-if="isRailSyncing(entry.rootPath)" class="rail-status-dot syncing" aria-hidden="true" />
          </button>
        </div>

        <div v-if="railSections.pinned.length && railSections.recent.length" class="rail-divider" aria-hidden="true" />

        <div
          v-for="entry in railSections.recent"
          :key="entry.rootPath"
          class="rail-vault-wrap"
          :class="{
            active: page === 'workspace' && vault?.rootPath === entry.rootPath,
            missing: missingPaths.has(entry.rootPath),
          }"
          :style="{ '--item-color': railColor(entry.rootPath) }"
        >
          <button
            type="button"
            class="rail-vault-btn"
            :aria-label="entry.name"
            :aria-current="page === 'workspace' && vault?.rootPath === entry.rootPath ? 'page' : undefined"
            @click="switchToVault(entry.rootPath)"
            @mouseenter="showTooltip($event, entry.rootPath)"
            @focus="showTooltip($event, entry.rootPath)"
            @mouseleave="hideTooltip"
            @blur="hideTooltip"
          >
            <VaultBadge
              :name="entry.name"
              :color="railColor(entry.rootPath)"
              :badge="resolveVaultBadge(entry.rootPath)"
              size="rail"
            />
            <span v-if="missingPaths.has(entry.rootPath)" class="rail-status-dot missing" aria-hidden="true" />
            <span v-else-if="isRailSyncing(entry.rootPath)" class="rail-status-dot syncing" aria-hidden="true" />
          </button>
        </div>
      </nav>
      <div v-else class="rail-spacer" />

      <div class="rail-footer">
        <button
          v-if="registryEntries.length"
          type="button"
          class="ribbon-btn"
          :title="hubShortcut ? `全部库总览（${hubShortcut}）` : '全部库总览'"
          :aria-label="hubShortcut ? `全部库总览（${hubShortcut}）` : '全部库总览'"
          :aria-current="page === 'hub' ? 'page' : undefined"
          @click="openHub"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="4" y="4" width="6.5" height="6.5" rx="1.5" />
            <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" />
            <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" />
            <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" />
          </svg>
        </button>

        <button
          type="button"
          class="ribbon-btn rail-add-btn"
          :class="{ open: addMenuOpen }"
          title="添加或打开库"
          aria-label="添加或打开库"
          aria-haspopup="menu"
          :aria-expanded="addMenuOpen"
          @click.stop="addMenuOpen = !addMenuOpen"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>

        <button
          type="button"
          class="ribbon-btn"
          :title="settingsShortcut ? `设置（${settingsShortcut}）` : '设置'"
          :aria-label="settingsShortcut ? `设置（${settingsShortcut}）` : '设置'"
          :aria-current="page === 'settings' ? 'page' : undefined"
          @click="goSettings"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M19.43 12.98c.04-.32.07-.64.07-.98s-.03-.66-.07-.98l2.11-1.65a.5.5 0 0 0 .12-.64l-2-3.46a.5.5 0 0 0-.61-.22l-2.49 1a7.28 7.28 0 0 0-1.73-1l-.38-2.65A.49.49 0 0 0 14 2h-4a.49.49 0 0 0-.49.42l-.38 2.65a7.28 7.28 0 0 0-1.73 1l-2.49-1a.5.5 0 0 0-.61.22l-2 3.46a.5.5 0 0 0 .12.64l2.11 1.65c-.04.32-.07.65-.07.98s.03.66.07.98l-2.11 1.65a.5.5 0 0 0-.12.64l2 3.46a.5.5 0 0 0 .61.22l2.49-1c.52.4 1.09.73 1.73 1l.38 2.65c.04.24.25.42.49.42h4c.24 0 .46-.18.49-.42l.38-2.65a7.28 7.28 0 0 0 1.73-1l2.49 1a.5.5 0 0 0 .61-.22l2-3.46a.5.5 0 0 0-.12-.64zM12 15.6A3.6 3.6 0 1 1 12 8.4a3.6 3.6 0 0 1 0 7.2" />
          </svg>
        </button>

        <span
          v-if="account.loggedIn.value"
          class="ribbon-account"
          :title="account.username.value || undefined"
        >
          {{ (account.profile.value?.nickName || account.username.value || '已登录').slice(0, 1) }}
        </span>
      </div>
    </aside>

    <div class="shell-body">
      <p v-if="account.sessionExpired.value" class="app-banner reauth-banner" role="status">
        登录已过期，令牌已清除。本地未保存内容仍保留——可继续编辑，或
        <button type="button" class="linkish" @click="goSettings">重新登录</button>
        。
        <button type="button" class="linkish" @click="dismissReauth">知道了</button>
      </p>
      <p v-else-if="banner" class="app-banner" role="status">{{ banner }}</p>

      <main class="main main-fill">
        <WelcomeView
          v-if="page === 'launch'"
          :busy="busy"
          :error="banner"
          @create="openCreateDialog"
          @open-existing="openExistingVault"
          @open-default="openDefaultVault"
          @scan="openScanDialog"
        />

        <VaultHubView
          v-else-if="page === 'hub'"
          :entries="registryEntries"
          :active-vault="vault"
          :sync-vault-path="sync.vault.value?.rootPath"
          :sync-status="sync.syncing.value ? 'syncing' : (sync.syncStatus.value?.status ?? '')"
          :missing-paths="missingPaths"
          :probing="probingRegistry"
          :color-revision="colorRevision"
          @back="page = 'workspace'"
          @create="openCreateDialog"
          @open-existing="openExistingVault"
          @scan="openScanDialog"
          @reprobe="probeAllEntries"
          @open-vault="switchToVault"
          @toggle-pin="togglePin"
          @toggle-hidden="toggleHidden"
          @edit-appearance="openAppearanceFor"
          @unregister="handleUnregister"
        />

        <SettingsView
          v-else-if="page === 'settings'"
          ref="settingsRef"
          :account="account"
          :vault="settingsVaultHandles"
          :sync="sync"
          :current-version="currentVersion"
          :update-checking="updateChecking"
          :offered-version="offeredVersion"
          :release-notes-available="releaseNotesAvailable"
          @check-update="requestUpdateCheck"
          @show-release-notes="showInstalledNotes"
          @open-vault="openExistingVault"
          @open-registry="openHub"
          @switch-vault="switchVaultFromSettings"
          @delete-vault="onVaultDeletedFromSettings"
          @appearance-changed="colorRevision += 1"
        />

        <WorkspaceView
          v-if="vault"
          v-show="page === 'workspace'"
          :key="vault.rootPath"
          ref="workspaceRef"
          :vault="vault"
          :sync="sync"
          :registry-entries="registryEntries"
          :missing-paths="missingPaths"
          :color-revision="colorRevision"
          :quick-switch-shortcut="quickSwitchShortcut"
          @close="closeVault"
          @error="banner = $event"
          @dirty-change="workspaceDirty = $event"
          @settings="goSettings"
          @switch-vault="switchToVault"
          @open-hub="openHub"
          @create-vault="openCreateDialog"
          @edit-appearance="openAppearanceFor({ rootPath: vault.rootPath, name: vault.name })"
          @open-quick-switcher="quickSwitcherOpen = true"
        />
      </main>
    </div>

    <Teleport to="body">
      <div
        v-if="sysStatusOpen"
        id="sys-status-card"
        class="sys-status-card show"
        :style="{ top: `${sysStatusTop}px` }"
        role="tooltip"
      >
        <div class="sys-st-head">
          <div class="sys-st-brand">
            <span class="sys-st-title">V5Notes Vault</span>
            <span class="sys-st-ver">{{ systemStatus.version }}</span>
          </div>
          <span class="sys-st-pill" :class="systemStatus.pillClass">
            <span class="sys-st-dot" aria-hidden="true" />
            <span>{{ systemStatus.pillText }}</span>
          </span>
        </div>
        <div class="sys-st-rows">
          <div class="sys-st-row">
            <span class="sys-st-label">云同步</span>
            <span class="sys-st-val" :class="{ warn: systemStatus.syncWarn }">{{ systemStatus.syncLabel }}</span>
          </div>
          <div class="sys-st-row">
            <span class="sys-st-label">账户</span>
            <span class="sys-st-val" :class="{ warn: systemStatus.accountWarn }">{{ systemStatus.accountLabel }}</span>
          </div>
          <div class="sys-st-row">
            <span class="sys-st-label">本地库</span>
            <span class="sys-st-val" :class="{ warn: systemStatus.vaultWarn }">{{ systemStatus.vaultLabel }}</span>
          </div>
          <div class="sys-st-row">
            <span class="sys-st-label">后台驻留</span>
            <span class="sys-st-val">{{ systemStatus.runtimeLabel }}</span>
          </div>
          <div v-if="systemStatus.dirty" class="sys-st-row">
            <span class="sys-st-label">编辑状态</span>
            <span class="sys-st-val warn">有未保存更改</span>
          </div>
        </div>
        <div class="sys-st-foot">
          <span>{{ systemStatus.footLeft }}</span>
          <span>{{ systemStatus.footRight }}</span>
        </div>
      </div>

      <div
        v-if="hoveredVault"
        class="rail-tooltip show"
        :style="{ top: `${tooltipTop}px` }"
        role="tooltip"
      >
        <div class="rail-tt-head">
          <span>{{ hoveredVault.name }}</span>
          <span v-if="shortcutLabelFor(hoveredVault.rootPath)" class="rail-tt-kbd">
            {{ shortcutLabelFor(hoveredVault.rootPath) }}
          </span>
        </div>
        <div class="rail-tt-path">
          {{ disambiguated.get(hoveredVault.rootPath) || hoveredVault.rootPath }}
        </div>
        <span v-if="missingPaths.has(hoveredVault.rootPath)" class="rail-tt-status missing">路径不存在</span>
        <span v-else-if="isRailSyncing(hoveredVault.rootPath)" class="rail-tt-status syncing">同步中…</span>
      </div>

      <div
        v-if="addMenuOpen"
        class="rail-add-menu"
        role="menu"
        aria-label="添加库"
      >
        <button type="button" class="rail-add-item" role="menuitem" @click="openCreateDialog">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
          <span>创建新库…</span>
        </button>
        <button type="button" class="rail-add-item" role="menuitem" @click="openExistingVault">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>
          <span>打开已有文件夹…</span>
        </button>
        <button type="button" class="rail-add-item" role="menuitem" @click="openScanDialog">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <span>扫描目录找回…</span>
        </button>
      </div>
    </Teleport>

    <CreateVaultDialog
      :open="createOpen"
      :busy="busy"
      :error="createError"
      @cancel="createOpen = false"
      @submit="submitCreate"
    />

    <VaultAppearanceDialog
      :open="appearanceTarget !== null"
      :root-path="appearanceTarget?.rootPath ?? ''"
      :vault-name="appearanceTarget?.name ?? ''"
      @cancel="appearanceTarget = null"
      @saved="handleAppearanceSaved"
    />

    <VaultQuickSwitcher
      :open="quickSwitcherOpen"
      :entries="registryEntries"
      :active-root-path="vault?.rootPath ?? null"
      :missing-paths="missingPaths"
      @close="quickSwitcherOpen = false"
      @select="quickSwitcherOpen = false; switchToVault($event)"
    />

    <VaultRegistryDialog
      :is-open="scanDialogOpen"
      @cancel="handleScanClose"
      @open-vault="handleOpenFromScan"
    />

    <UpdateDialog
      v-if="updateState.visible"
      :phase="updateState.phase"
      :current-version="currentVersion"
      @download="downloadUpdate"
      @install="installReadyUpdate"
      @retry="retryUpdate"
      @later="dismissUpdateLater"
      @close="closeUpdate"
      @cancel="cancelUpdateDownload"
    />
  </div>
</template>
