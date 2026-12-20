import { describe, expect, it } from 'vitest'
import {
  formatReleaseDate,
  hasSubstantiveReleaseNotes,
  initialUpdateState,
  loadAutoUpdatePref,
  messageForCheckFailure,
  messageForTransferFailure,
  notesToShowOnLaunch,
  parsePendingNotes,
  progressLabel,
  reduceUpdate,
  resolveInstalledNotes,
  saveAutoUpdatePref,
  shouldAutoPrompt,
  shouldCheckSilently,
  SILENT_CHECK_INTERVAL_MS,
  UPDATE_AUTO_DOWNLOAD_KEY,
  updateActionLabel,
  updateTitle,
  type ReleaseOffer,
} from './appUpdate'

const offer: ReleaseOffer = { version: '2.1.0', notes: '说明', date: '2026-11-10T00:00:00Z', downloaded: false }

describe('reduceUpdate', () => {
  it('opens a manual check and ignores a second one while it is running', () => {
    const checking = reduceUpdate(initialUpdateState(), { type: 'manual-check' })
    expect(checking).toMatchObject({ visible: true, phase: { kind: 'checking' } })
    expect(reduceUpdate(checking, { type: 'manual-check' })).toBe(checking)
  })

  it('keeps a silent miss invisible and shows a manual miss', () => {
    const silent = reduceUpdate(initialUpdateState(), { type: 'silent-check' })
    expect(reduceUpdate(silent, { type: 'up-to-date' }).phase.kind).toBe('idle')
    const manual = reduceUpdate(initialUpdateState(), { type: 'manual-check' })
    expect(reduceUpdate(manual, { type: 'up-to-date' }).phase.kind).toBe('current')
  })

  it('hides a silent failure and shows a manual failure', () => {
    const silent = reduceUpdate(initialUpdateState(), { type: 'silent-check' })
    expect(reduceUpdate(silent, { type: 'check-failed', message: '离线' }).visible).toBe(false)
    const manual = reduceUpdate(initialUpdateState(), { type: 'manual-check' })
    const failed = reduceUpdate(manual, { type: 'check-failed', message: '离线' })
    expect(failed.phase).toMatchObject({ kind: 'error', message: '离线', retry: 'check' })
  })

  it('reveals an available update only when asked, and can reopen it after dismissal', () => {
    const found = reduceUpdate(initialUpdateState(), { type: 'available', offer, reveal: false })
    expect(found.visible).toBe(false)
    expect(found.offer?.version).toBe('2.1.0')
    const opened = reduceUpdate(found, { type: 'reopen' })
    expect(opened.visible).toBe(true)
    expect(opened.phase.kind).toBe('available')
    const closed = reduceUpdate(opened, { type: 'close' })
    expect(closed.visible).toBe(false)
    expect(closed.offer?.version).toBe('2.1.0')
  })

  it('moves through download, a blocked install, and install', () => {
    const available = reduceUpdate(initialUpdateState(), { type: 'available', offer, reveal: true })
    const downloading = reduceUpdate(available, { type: 'download' })
    expect(downloading.phase.kind === 'downloading' && downloading.phase.received).toBe(0)
    const progressed = reduceUpdate(downloading, { type: 'progress', received: 50, total: 100 })
    expect(progressed.phase).toMatchObject({ kind: 'downloading', received: 50, total: 100 })
    const ready = reduceUpdate(progressed, { type: 'install-deferred' })
    expect(ready.phase.kind).toBe('ready')
    expect(ready.offer?.downloaded).toBe(true)
    expect(reduceUpdate(ready, { type: 'install' }).phase.kind).toBe('installing')
  })

  it('does not close while installing or downloading', () => {
    const available = reduceUpdate(initialUpdateState(), { type: 'available', offer, reveal: true })
    const downloading = reduceUpdate(available, { type: 'download' })
    expect(reduceUpdate(downloading, { type: 'close' })).toBe(downloading)
    const installing = reduceUpdate(reduceUpdate(downloading, { type: 'downloaded' }), { type: 'install' })
    expect(reduceUpdate(installing, { type: 'close' })).toBe(installing)
  })

  it('returns to the offer when a download is cancelled', () => {
    const available = reduceUpdate(initialUpdateState(), { type: 'available', offer, reveal: true })
    const cancelled = reduceUpdate(reduceUpdate(available, { type: 'download' }), { type: 'cancel-download' })
    expect(cancelled.phase.kind).toBe('available')
    expect(cancelled.offer?.downloaded).toBe(false)
  })

  it('surfaces a download failure with a download retry', () => {
    const available = reduceUpdate(initialUpdateState(), { type: 'available', offer, reveal: true })
    const failed = reduceUpdate(reduceUpdate(available, { type: 'download' }), {
      type: 'failed',
      message: '断网',
      retry: 'download',
    })
    expect(failed).toMatchObject({ visible: true, phase: { kind: 'error', message: '断网', retry: 'download' } })
  })

  it('reports installed notes once and closes without touching the offer', () => {
    const shown = reduceUpdate(initialUpdateState(), { type: 'show-installed', offer: { ...offer, downloaded: true } })
    expect(shown.phase.kind).toBe('installed-notes')
    expect(reduceUpdate(shown, { type: 'close' }).visible).toBe(false)
  })

  it('supports silent background download without opening the dialog until reopened', () => {
    const found = reduceUpdate(initialUpdateState(), { type: 'available', offer, reveal: false })
    const downloading = reduceUpdate(found, { type: 'download', silent: true })
    expect(downloading.visible).toBe(false)
    expect(downloading.phase).toMatchObject({ kind: 'downloading', received: 0 })

    const progressed = reduceUpdate(downloading, { type: 'progress', received: 40, total: 100 })
    expect(progressed.visible).toBe(false)
    expect(progressed.phase).toMatchObject({ kind: 'downloading', received: 40, total: 100 })

    // Reopening during background download reveals the live progress dialog.
    const revealed = reduceUpdate(progressed, { type: 'reopen' })
    expect(revealed.visible).toBe(true)
    expect(revealed.phase).toMatchObject({ kind: 'downloading', received: 40, total: 100 })

    // Finishing a silent download stays non-intrusive and marks the offer ready.
    const ready = reduceUpdate(progressed, { type: 'downloaded' })
    expect(ready.visible).toBe(false)
    expect(ready.phase.kind).toBe('ready')
    expect(ready.offer?.downloaded).toBe(true)
  })

  it('keeps silent download failures quiet and restores the offer for manual retry', () => {
    const found = reduceUpdate(initialUpdateState(), { type: 'available', offer, reveal: false })
    const downloading = reduceUpdate(found, { type: 'download', silent: true })
    const failed = reduceUpdate(downloading, { type: 'failed', message: '断网', retry: 'download', silent: true })
    expect(failed.visible).toBe(false)
    expect(failed.phase.kind).toBe('available')
    expect(failed.offer?.downloaded).toBe(false)

    // If the user already opened the progress dialog, surface the error there.
    const visibleDownloading = reduceUpdate(downloading, { type: 'reopen' })
    const visibleFailed = reduceUpdate(visibleDownloading, { type: 'failed', message: '断网', retry: 'download', silent: true })
    expect(visibleFailed.visible).toBe(true)
    expect(visibleFailed.phase).toMatchObject({ kind: 'error', message: '断网', retry: 'download' })
  })
})

describe('auto update preference', () => {
  it('defaults to enabled and persists toggles', () => {
    const map = new Map<string, string>()
    const store = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v)
      },
    }
    expect(loadAutoUpdatePref(store)).toBe(true)
    saveAutoUpdatePref(false, store)
    expect(map.get(UPDATE_AUTO_DOWNLOAD_KEY)).toBe('false')
    expect(loadAutoUpdatePref(store)).toBe(false)
    saveAutoUpdatePref(true, store)
    expect(map.get(UPDATE_AUTO_DOWNLOAD_KEY)).toBe('true')
    expect(loadAutoUpdatePref(store)).toBe(true)
  })
})

describe('update reminders', () => {
  it('checks again after six hours', () => {
    const now = Date.parse('2026-11-10T12:00:00Z')
    expect(shouldCheckSilently(null, now)).toBe(true)
    expect(shouldCheckSilently('not-a-date', now)).toBe(true)
    expect(shouldCheckSilently(new Date(now - SILENT_CHECK_INTERVAL_MS + 1000).toISOString(), now)).toBe(false)
    expect(shouldCheckSilently(new Date(now - SILENT_CHECK_INTERVAL_MS).toISOString(), now)).toBe(true)
  })

  it('suppresses the same dismissed version and shows a different one', () => {
    expect(shouldAutoPrompt('2.1.0', '2.1.0')).toBe(false)
    expect(shouldAutoPrompt('2.1.0', '2.2.0')).toBe(true)
    expect(shouldAutoPrompt(null, '2.1.0')).toBe(true)
  })

  it('shows stored notes once for the version that just launched', () => {
    const pending = { version: '2.1.0', notes: '新功能', seen: false }
    expect(notesToShowOnLaunch(pending, '2.1.0')).toEqual(pending)
    expect(notesToShowOnLaunch({ ...pending, seen: true }, '2.1.0')).toBeNull()
    expect(notesToShowOnLaunch(pending, '2.0.0')).toBeNull()
    expect(parsePendingNotes('{')).toBeNull()
    expect(parsePendingNotes(JSON.stringify(pending))?.notes).toBe('新功能')
  })

  it('falls back to bundled notes when stored notes are missing, empty, or placeholder-only', () => {
    const bundled = { version: '3.0.2', notes: '# V5Notes 3.0.2\n\n- 升级更新体验', pubDate: '2026-12-19' }
    expect(hasSubstantiveReleaseNotes('', '3.0.2')).toBe(false)
    expect(hasSubstantiveReleaseNotes('v5notes 3.0.2', '3.0.2')).toBe(false)
    expect(hasSubstantiveReleaseNotes(bundled.notes, '3.0.2')).toBe(true)

    expect(resolveInstalledNotes(null, bundled, '3.0.2')).toEqual({
      version: '3.0.2',
      notes: bundled.notes,
      pubDate: '2026-12-19',
      seen: true,
    })
    expect(resolveInstalledNotes({ version: '3.0.2', notes: '', pubDate: '2026-12-19T13:00:00Z', seen: false }, bundled, '3.0.2')).toEqual({
      version: '3.0.2',
      notes: bundled.notes,
      pubDate: '2026-12-19T13:00:00Z',
      seen: false,
    })
    expect(resolveInstalledNotes({ version: '3.0.2', notes: 'v5notes 3.0.2', seen: true }, bundled, '3.0.2')).toEqual({
      version: '3.0.2',
      notes: bundled.notes,
      pubDate: '2026-12-19',
      seen: true,
    })
  })
})

describe('update copy', () => {
  it('formats progress and dates', () => {
    expect(progressLabel(18.6 * 1024 * 1024, 44.2 * 1024 * 1024)).toBe('42% · 18.6 MB / 44.2 MB')
    expect(progressLabel(1024 * 1024)).toBe('1.0 MB')
    expect(progressLabel(0)).toBe('0.0 MB')
    expect(formatReleaseDate('2026-11-10T00:00:00Z')).toBe('2026-11-10')
    expect(formatReleaseDate()).toBe('')
  })

  it('separates a failed check from a missing platform and a bad signature', () => {
    expect(messageForCheckFailure('404', 'macos')).toBe('暂时无法检查更新，请稍后重试')
    expect(messageForCheckFailure('unsupported platform darwin-x86_64', 'macos')).toBe('当前没有适用于这台 Mac 的更新包')
    expect(messageForCheckFailure('target windows-x86_64 not found', 'windows')).toBe('当前没有适用于这台 Windows 的更新包')
    expect(messageForCheckFailure('signature mismatch', 'macos')).toBe('更新包校验失败，已取消安装')
    expect(messageForTransferFailure('signature mismatch')).toBe('更新包校验失败，已取消安装')
    expect(messageForTransferFailure('No space left on device')).toBe('No space left on device')
    expect(messageForTransferFailure('  ')).toBe('下载中断，请重试')
  })

  it('names the dialog from the current phase', () => {
    expect(updateTitle({ kind: 'available', offer })).toBe('发现新版本 2.1.0')
    expect(updateTitle({ kind: 'current' })).toBe('当前已是最新版本')
    expect(updateTitle({ kind: 'checking' })).toBe('正在检查更新')
    expect(updateActionLabel({ kind: 'available', offer })).toBe('下载并更新')
    expect(updateActionLabel({ kind: 'ready', offer: { ...offer, downloaded: true } })).toBe('完成更新并重启')
    expect(updateActionLabel({ kind: 'error', message: 'x', retry: 'check' })).toBe('重试')
  })
})
