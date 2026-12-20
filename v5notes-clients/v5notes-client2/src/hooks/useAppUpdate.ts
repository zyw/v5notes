import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { getVersion } from '@tauri-apps/api/app'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { relaunch } from '@tauri-apps/plugin-process'
import { currentLocale } from '../i18n'
import {
  initialUpdateState,
  loadAutoUpdatePref,
  messageForCheckFailure,
  messageForTransferFailure,
  notesToShowOnLaunch,
  parsePendingNotes,
  reduceUpdate,
  resolveInstalledNotes,
  saveAutoUpdatePref,
  shouldAutoPrompt,
  shouldCheckSilently,
  SILENT_CHECK_DELAY_MS,
  UPDATE_CHECKED_AT_KEY,
  UPDATE_DISMISSED_KEY,
  UPDATE_NOTES_KEY,
  type BundledReleaseNotes,
  type HostOs,
  type PendingReleaseNotes,
  type ReleaseOffer,
  type UpdateEvent,
  type UpdateState,
} from '../models/appUpdate'

function updatesSupported(): boolean {
  return isTauri() && !import.meta.env.DEV
}

function errorText(cause: unknown): string {
  if (cause instanceof Error) return cause.message
  return typeof cause === 'string' ? cause : ''
}

interface RemoteOffer {
  version: string
  notes?: string | null
  date?: string | null
}

function guessOs(): HostOs {
  const agent = navigator.userAgent
  if (/Windows/i.test(agent)) return 'windows'
  if (/Mac/i.test(agent)) return 'macos'
  return 'linux'
}

export function useAppUpdate(options: {
  canReveal: () => boolean
  prepareToInstall: () => Promise<boolean>
}) {
  const state = ref<UpdateState>(initialUpdateState())
  const installedNotes = ref<PendingReleaseNotes | null>(null)
  const currentVersion = ref('')
  const autoUpdateEnabled = ref(loadAutoUpdatePref())
  /** 后台静默下载完成后，在角落提示“新版本已就绪，点击重启安装”。 */
  const readyNoticeVisible = ref(false)
  let updateReady = false
  let checkToken = 0
  let hostOs: HostOs = guessOs()
  let silentTimer: number | undefined
  let downloadCancelled = false
  let waitingToReveal = false

  const updateChecking = computed(() => state.value.phase.kind === 'checking')
  const updateDownloading = computed(() => state.value.phase.kind === 'downloading')
  const offeredVersion = computed(() => state.value.offer?.version ?? null)
  const updateReadyVersion = computed(() => (state.value.offer?.downloaded ? state.value.offer.version : null))
  const releaseNotesAvailable = computed(() => installedNotes.value?.version === currentVersion.value && currentVersion.value !== '')

  function setAutoUpdateEnabled(enabled: boolean): void {
    autoUpdateEnabled.value = enabled
    saveAutoUpdatePref(enabled)
    if (!enabled && silentTimer !== undefined) {
      window.clearTimeout(silentTimer)
      silentTimer = undefined
    }
  }

  function apply(event: UpdateEvent): void {
    state.value = reduceUpdate(state.value, event)
  }

  async function readHostOs(): Promise<void> {
    if (!isTauri()) return
    try {
      const value = await invoke<string>('update_host_os')
      if (value === 'windows' || value === 'linux' || value === 'macos') hostOs = value
    } catch {
      hostOs = guessOs()
    }
  }

  async function releaseUpdate(): Promise<void> {
    updateReady = false
    if (!isTauri()) return
    try {
      await invoke('app_update_close')
    } catch {
      // 丢掉这次检查结果后，继续使用当前版本。
    }
  }

  async function runCheck(manual: boolean): Promise<void> {
    if (!updatesSupported()) {
      if (manual) apply({ type: 'unsupported' })
      return
    }
    const token = ++checkToken
    apply(manual ? { type: 'manual-check' } : { type: 'silent-check' })
    try {
      const update = await invoke<RemoteOffer | null>('app_update_check')
      if (token !== checkToken) {
        await releaseUpdate()
        return
      }
      localStorage.setItem(UPDATE_CHECKED_AT_KEY, new Date().toISOString())
      if (!update) {
        updateReady = false
        apply({ type: 'up-to-date' })
        return
      }
      updateReady = true
      const dismissed = localStorage.getItem(UPDATE_DISMISSED_KEY)
      if (dismissed && dismissed !== update.version) localStorage.removeItem(UPDATE_DISMISSED_KEY)
      const offer: ReleaseOffer = {
        version: update.version,
        notes: update.notes ?? '',
        date: update.date ?? undefined,
        downloaded: false,
      }
      const prompt = shouldAutoPrompt(localStorage.getItem(UPDATE_DISMISSED_KEY), update.version)
      if (!manual && autoUpdateEnabled.value && prompt) {
        waitingToReveal = false
        apply({ type: 'available', offer, reveal: false })
        void downloadUpdate({ silent: true })
        return
      }
      const reveal = manual || (prompt && options.canReveal())
      waitingToReveal = !manual && prompt && !reveal
      apply({ type: 'available', offer, reveal })
    } catch (cause) {
      if (token !== checkToken) return
      await releaseUpdate()
      apply({ type: 'check-failed', message: messageForCheckFailure(errorText(cause), hostOs) })
    }
  }

  function requestUpdateCheck(): void {
    const kind = state.value.phase.kind
    if (kind === 'downloading' && !state.value.visible) {
      apply({ type: 'reopen' })
      return
    }
    if (kind === 'checking' || kind === 'downloading' || kind === 'installing') return
    if (state.value.offer) {
      readyNoticeVisible.value = false
      apply({ type: 'reopen' })
      return
    }
    void runCheck(true)
  }

  async function downloadUpdate(opts?: { silent?: boolean }): Promise<void> {
    const silent = opts?.silent === true
    if (state.value.phase.kind !== 'available') return
    if (!updateReady) {
      if (silent) return
      await runCheck(true)
    }
    if (!updateReady || state.value.phase.kind !== 'available') return
    downloadCancelled = false
    apply({ type: 'download', silent })
    let received = 0
    let total: number | undefined
    let unlisten: UnlistenFn | undefined
    try {
      unlisten = await listen<{ received: number; total?: number | null }>('update-download-progress', event => {
        received += event.payload.received
        if (typeof event.payload.total === 'number') total = event.payload.total
        if (!downloadCancelled) apply({ type: 'progress', received, total })
      })
      await invoke('app_update_download')
      if (downloadCancelled) return
      apply({ type: 'downloaded' })
      if (silent) {
        if (!state.value.visible) readyNoticeVisible.value = true
      } else {
        await installReadyUpdate()
      }
    } catch (cause) {
      if (downloadCancelled) return
      apply({ type: 'failed', message: messageForTransferFailure(errorText(cause)), retry: 'download', silent })
    } finally {
      unlisten?.()
    }
  }

  async function installReadyUpdate(): Promise<void> {
    readyNoticeVisible.value = false
    if (state.value.phase.kind === 'idle' && state.value.offer?.downloaded) {
      apply({ type: 'reopen' })
    }
    const kind = state.value.phase.kind
    if (kind !== 'ready' && kind !== 'downloading') return
    let allowed = false
    try {
      allowed = await options.prepareToInstall()
    } catch {
      allowed = false
    }
    if (!allowed) {
      apply({ type: 'install-deferred' })
      return
    }
    const offer = state.value.offer ?? (state.value.phase.kind === 'ready' || state.value.phase.kind === 'downloading' ? state.value.phase.offer : null)
    if (offer) {
      const pending: PendingReleaseNotes = { version: offer.version, notes: offer.notes, pubDate: offer.date, seen: false }
      localStorage.setItem(UPDATE_NOTES_KEY, JSON.stringify(pending))
      installedNotes.value = pending
    }
    apply({ type: 'install' })
    try {
      await invoke('app_update_install')
      if (hostOs !== 'windows') await relaunch()
    } catch (cause) {
      apply({ type: 'failed', message: messageForTransferFailure(errorText(cause)), retry: 'download' })
    }
  }

  async function cancelUpdateDownload(): Promise<void> {
    downloadCancelled = true
    apply({ type: 'cancel-download' })
    try {
      await invoke('app_update_cancel')
    } catch {
      // 取消之后继续使用当前版本。
    }
  }

  async function retryUpdate(): Promise<void> {
    if (state.value.phase.kind !== 'error') return
    if (state.value.phase.retry === 'check') {
      await runCheck(true)
      return
    }
    apply({ type: 'cancel-download' })
    await downloadUpdate()
  }

  function dismissUpdateLater(): void {
    const offer = state.value.offer
    if (offer) localStorage.setItem(UPDATE_DISMISSED_KEY, offer.version)
    readyNoticeVisible.value = false
    waitingToReveal = false
    apply({ type: 'close' })
  }

  function dismissReadyNotice(): void {
    const offer = state.value.offer
    if (offer) localStorage.setItem(UPDATE_DISMISSED_KEY, offer.version)
    readyNoticeVisible.value = false
  }

  function closeUpdate(): void {
    if (state.value.phase.kind === 'checking') checkToken += 1
    if (state.value.phase.kind === 'installed-notes' && installedNotes.value) {
      const seen = { ...installedNotes.value, seen: true }
      installedNotes.value = seen
      localStorage.setItem(UPDATE_NOTES_KEY, JSON.stringify(seen))
    }
    apply({ type: 'close' })
  }

  function pickBundledNotes(): BundledReleaseNotes | null {
    const raw = typeof __BUNDLED_RELEASE_NOTES__ !== 'undefined' ? __BUNDLED_RELEASE_NOTES__ ?? null : null
    if (!raw) return null
    const notes = currentLocale() === 'en' ? (raw.notesEn || raw.notesZh) : (raw.notesZh || raw.notesEn)
    return { version: raw.version, notes, pubDate: raw.pubDate }
  }

  function showInstalledNotes(): void {
    const resolved = resolveInstalledNotes(installedNotes.value, pickBundledNotes(), currentVersion.value)
    if (!resolved || resolved.version !== currentVersion.value) return
    installedNotes.value = resolved
    apply({ type: 'show-installed', offer: { version: resolved.version, notes: resolved.notes, date: resolved.pubDate, downloaded: true } })
  }

  watch(() => options.canReveal(), ready => {
    if (!ready || !waitingToReveal || state.value.phase.kind !== 'available' || state.value.visible) return
    waitingToReveal = false
    apply({ type: 'reveal' })
  })

  onMounted(() => {
    void (async () => {
      await readHostOs()
      if (!isTauri()) return
      try {
        const version = await getVersion()
        currentVersion.value = version
        const pending = parsePendingNotes(localStorage.getItem(UPDATE_NOTES_KEY))
        const resolved = resolveInstalledNotes(pending, pickBundledNotes(), version)
        if (resolved) installedNotes.value = resolved
        const unseen = notesToShowOnLaunch(resolved, version)
        if (unseen) {
          apply({ type: 'show-installed', offer: { version: unseen.version, notes: unseen.notes, date: unseen.pubDate, downloaded: true } })
        }
      } catch {
        currentVersion.value = ''
      }
      if (
        !autoUpdateEnabled.value ||
        !updatesSupported() ||
        !shouldCheckSilently(localStorage.getItem(UPDATE_CHECKED_AT_KEY), Date.now())
      ) {
        return
      }
      silentTimer = window.setTimeout(() => {
        if (!autoUpdateEnabled.value) return
        void runCheck(false)
      }, SILENT_CHECK_DELAY_MS)
    })()
  })

  onBeforeUnmount(() => {
    if (silentTimer !== undefined) window.clearTimeout(silentTimer)
  })

  return {
    updateState: state,
    currentVersion,
    updateChecking,
    updateDownloading,
    offeredVersion,
    updateReadyVersion,
    autoUpdateEnabled,
    readyNoticeVisible,
    releaseNotesAvailable,
    setAutoUpdateEnabled,
    requestUpdateCheck,
    showInstalledNotes,
    downloadUpdate,
    installReadyUpdate,
    retryUpdate,
    dismissUpdateLater,
    dismissReadyNotice,
    closeUpdate,
    cancelUpdateDownload,
  }
}
