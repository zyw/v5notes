/**
 * 在线升级的纯逻辑：状态机、提醒节奏、错误文案和更新说明解析。
 *
 * 网络与安装留在 `useAppUpdate`，这里只决定界面该停在哪、下一次该不该打扰。
 */

export type HostOs = 'macos' | 'windows' | 'linux'

export interface ReleaseOffer {
  version: string
  notes: string
  date?: string
  /** 更新包已下载到本机，只剩安装与重启。 */
  downloaded: boolean
}

export type UpdatePhase =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'current' }
  | { kind: 'available'; offer: ReleaseOffer }
  | { kind: 'downloading'; offer: ReleaseOffer; received: number; total?: number }
  | { kind: 'ready'; offer: ReleaseOffer }
  | { kind: 'installing'; offer: ReleaseOffer }
  | { kind: 'error'; message: string; retry: 'check' | 'download' }
  | { kind: 'unsupported' }
  | { kind: 'installed-notes'; offer: ReleaseOffer }

export interface UpdateState {
  phase: UpdatePhase
  visible: boolean
  /** 已发现、尚未安装的版本。对话框关掉后，设置页仍要能重新打开它。 */
  offer: ReleaseOffer | null
}

export type UpdateEvent =
  | { type: 'manual-check' }
  | { type: 'silent-check' }
  | { type: 'reopen' }
  | { type: 'up-to-date' }
  | { type: 'available'; offer: ReleaseOffer; reveal: boolean }
  | { type: 'reveal' }
  | { type: 'check-failed'; message: string }
  | { type: 'download'; silent?: boolean }
  | { type: 'progress'; received: number; total?: number }
  | { type: 'downloaded' }
  | { type: 'install-deferred' }
  | { type: 'install' }
  | { type: 'failed'; message: string; retry: 'check' | 'download'; silent?: boolean }
  | { type: 'cancel-download' }
  | { type: 'unsupported' }
  | { type: 'show-installed'; offer: ReleaseOffer }
  | { type: 'close' }

export interface PendingReleaseNotes {
  version: string
  notes: string
  pubDate?: string
  seen: boolean
}

export const UPDATE_CHECKED_AT_KEY = 'v5notes-vault-update-checked-at'
export const UPDATE_DISMISSED_KEY = 'v5notes-vault-update-dismissed-version'
export const UPDATE_NOTES_KEY = 'v5notes-vault-pending-release-notes'
export const UPDATE_AUTO_DOWNLOAD_KEY = 'v5notes-vault-update-auto-download'
export const SILENT_CHECK_DELAY_MS = 8_000
export const SILENT_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000

export function loadAutoUpdatePref(storage?: Pick<Storage, 'getItem'> | null): boolean {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null)
    if (!store) return true
    return store.getItem(UPDATE_AUTO_DOWNLOAD_KEY) !== 'false'
  } catch {
    return true
  }
}

export function saveAutoUpdatePref(enabled: boolean, storage?: Pick<Storage, 'setItem'> | null): void {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null)
    store?.setItem(UPDATE_AUTO_DOWNLOAD_KEY, enabled ? 'true' : 'false')
  } catch {
    // 忽略受限存储环境的写入错误。
  }
}

export function initialUpdateState(): UpdateState {
  return { phase: { kind: 'idle' }, visible: false, offer: null }
}

function busy(phase: UpdatePhase): boolean {
  return phase.kind === 'checking' || phase.kind === 'downloading' || phase.kind === 'installing'
}

function phaseForOffer(offer: ReleaseOffer): UpdatePhase {
  return offer.downloaded ? { kind: 'ready', offer } : { kind: 'available', offer }
}

export function reduceUpdate(state: UpdateState, event: UpdateEvent): UpdateState {
  switch (event.type) {
    case 'manual-check':
    case 'silent-check':
      if (busy(state.phase)) return state
      return { ...state, visible: event.type === 'manual-check' ? true : state.visible, phase: { kind: 'checking' } }
    case 'reopen':
      if (!state.offer) return state
      if (state.phase.kind === 'downloading') return state.visible ? state : { ...state, visible: true }
      if (busy(state.phase)) return state
      return { ...state, visible: true, phase: phaseForOffer(state.offer) }
    case 'up-to-date':
      return { ...state, offer: null, phase: state.visible ? { kind: 'current' } : { kind: 'idle' } }
    case 'available':
      return { offer: event.offer, visible: state.visible || event.reveal, phase: { kind: 'available', offer: event.offer } }
    case 'reveal':
      if (state.phase.kind !== 'available' || state.visible) return state
      return { ...state, visible: true }
    case 'check-failed':
      if (!state.visible) return { ...state, phase: state.offer ? phaseForOffer(state.offer) : { kind: 'idle' } }
      return { ...state, phase: { kind: 'error', message: event.message, retry: 'check' } }
    case 'unsupported':
      return { ...state, visible: true, phase: { kind: 'unsupported' } }
    case 'download':
      if (state.phase.kind !== 'available') return state
      return {
        ...state,
        visible: event.silent ? state.visible : true,
        phase: { kind: 'downloading', offer: state.phase.offer, received: 0 },
      }
    case 'progress':
      if (state.phase.kind !== 'downloading') return state
      return { ...state, phase: { ...state.phase, received: event.received, total: event.total } }
    case 'downloaded':
      if (state.phase.kind !== 'downloading') return state
      return {
        ...state,
        offer: { ...state.phase.offer, downloaded: true },
        phase: { kind: 'ready', offer: { ...state.phase.offer, downloaded: true } },
      }
    case 'install-deferred':
      if (state.phase.kind !== 'downloading' && state.phase.kind !== 'ready') return state
      return {
        ...state,
        offer: { ...state.phase.offer, downloaded: true },
        visible: true,
        phase: { kind: 'ready', offer: { ...state.phase.offer, downloaded: true } },
      }
    case 'install':
      if (state.phase.kind !== 'ready' && state.phase.kind !== 'downloading') return state
      return { ...state, visible: true, phase: { kind: 'installing', offer: { ...state.phase.offer, downloaded: true } } }
    case 'failed':
      if (event.silent && !state.visible) {
        return {
          ...state,
          phase: state.offer ? { kind: 'available', offer: { ...state.offer, downloaded: false } } : { kind: 'idle' },
        }
      }
      return { ...state, visible: true, phase: { kind: 'error', message: event.message, retry: event.retry } }
    case 'cancel-download':
      if (!state.offer) return { ...state, phase: { kind: 'idle' }, visible: state.visible }
      return {
        ...state,
        offer: { ...state.offer, downloaded: false },
        visible: true,
        phase: { kind: 'available', offer: { ...state.offer, downloaded: false } },
      }
    case 'show-installed':
      return { ...state, visible: true, phase: { kind: 'installed-notes', offer: event.offer } }
    case 'close':
      if (state.phase.kind === 'installing' || state.phase.kind === 'downloading') return state
      return { ...state, visible: false, phase: { kind: 'idle' } }
  }
}

export function shouldCheckSilently(checkedAt: string | null, now: number): boolean {
  if (!checkedAt) return true
  const then = Date.parse(checkedAt)
  if (Number.isNaN(then)) return true
  return now - then >= SILENT_CHECK_INTERVAL_MS
}

/** 同一个版本点过「稍后」之后，静默检查不再弹出；手动检查不受影响。 */
export function shouldAutoPrompt(dismissedVersion: string | null, availableVersion: string): boolean {
  return dismissedVersion !== availableVersion
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0.0 MB'
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function progressLabel(received: number, total?: number): string {
  const done = formatBytes(received)
  if (!total || total <= 0) return done
  const percent = Math.min(100, Math.floor((received / total) * 100))
  return `${percent}% · ${done} / ${formatBytes(total)}`
}

export function formatReleaseDate(value?: string): string {
  if (!value) return ''
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim())
  return match ? match[1] : value.trim()
}

export function parsePendingNotes(raw: string | null): PendingReleaseNotes | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Partial<PendingReleaseNotes>
    if (!parsed || typeof parsed.version !== 'string' || typeof parsed.notes !== 'string') return null
    return {
      version: parsed.version,
      notes: parsed.notes,
      pubDate: typeof parsed.pubDate === 'string' ? parsed.pubDate : undefined,
      seen: parsed.seen === true,
    }
  } catch {
    return null
  }
}

export interface BundledReleaseNotes {
  version: string
  notes: string
  pubDate?: string
}

/** 过滤空字符串或仅含版本号的占位说明（如 "v5notes 3.0.2"）。 */
export function hasSubstantiveReleaseNotes(notes: string, version: string): boolean {
  const trimmed = notes.trim()
  if (!trimmed) return false
  if (trimmed.includes('\n')) return true
  const escaped = version.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (!escaped) return true
  const placeholder = new RegExp(`^(?:#+\\s*)?(?:v5notes(?:\\s+(?:vault|cloud))?\\s+)?v?${escaped}$`, 'i')
  return !placeholder.test(trimmed)
}

export function resolveInstalledNotes(
  stored: PendingReleaseNotes | null,
  bundled: BundledReleaseNotes | null,
  currentVersion: string,
): PendingReleaseNotes | null {
  if (!currentVersion) return null
  const matchingStored = stored?.version === currentVersion ? stored : null
  const matchingBundled = bundled?.version === currentVersion ? bundled : null

  if (matchingStored && hasSubstantiveReleaseNotes(matchingStored.notes, currentVersion)) {
    return {
      ...matchingStored,
      pubDate: matchingStored.pubDate || matchingBundled?.pubDate,
    }
  }
  if (matchingBundled && hasSubstantiveReleaseNotes(matchingBundled.notes, currentVersion)) {
    return {
      version: currentVersion,
      notes: matchingBundled.notes,
      pubDate: matchingStored?.pubDate || matchingBundled.pubDate,
      seen: matchingStored ? matchingStored.seen : true,
    }
  }
  return matchingStored
}

export function notesToShowOnLaunch(notes: PendingReleaseNotes | null, currentVersion: string): PendingReleaseNotes | null {
  if (!notes || notes.seen || notes.version !== currentVersion) return null
  return notes
}

export function messageForCheckFailure(raw: string, os: HostOs): string {
  if (isSignatureFailure(raw)) return '更新包校验失败，已取消安装'
  if (isMissingPlatform(raw)) {
    return os === 'windows' ? '当前没有适用于这台 Windows 的更新包' : '当前没有适用于这台 Mac 的更新包'
  }
  return '暂时无法检查更新，请稍后重试'
}

export function messageForTransferFailure(raw: string): string {
  if (isSignatureFailure(raw)) return '更新包校验失败，已取消安装'
  const trimmed = raw.trim()
  return trimmed || '下载中断，请重试'
}

function isSignatureFailure(raw: string): boolean {
  return /signature|minisign|checksum|校验/i.test(raw)
}

function isMissingPlatform(raw: string): boolean {
  return /platform|target|unsupported|not supported|架构/i.test(raw)
}

/** 主按钮上的动作名：同一个按钮在可用、已下载、出错三种状态下都按现在能做的事命名。 */
export function updateActionLabel(phase: UpdatePhase): string {
  switch (phase.kind) {
    case 'available': return '下载并更新'
    case 'downloading': return '取消下载'
    case 'ready': return '完成更新并重启'
    case 'installing': return '正在安装…'
    case 'error': return '重试'
    case 'checking': return '取消'
    default: return '关闭'
  }
}

export function updateTitle(phase: UpdatePhase): string {
  switch (phase.kind) {
    case 'checking': return '正在检查更新'
    case 'current': return '当前已是最新版本'
    case 'available': return `发现新版本 ${phase.offer.version}`
    case 'downloading': return '正在下载更新'
    case 'ready': return '已下载，等待重启'
    case 'installing': return '正在安装更新'
    case 'error': return '更新没有完成'
    case 'unsupported': return '当前是开发运行，不能在应用内更新'
    case 'installed-notes': return '本版更新'
    default: return '检查更新'
  }
}
