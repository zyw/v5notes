/**
 * SyncEngine — Phase 5 hardening (retry queue, attachments, idle background sync).
 * Design §9 + Phase 5 checklist.
 */

import { join } from '@tauri-apps/api/path'
import { readDir, readTextFile, stat as fsStat, writeTextFile } from '@tauri-apps/plugin-fs'
import { VaultErrorCode } from '../models/errors'
import type { SyncFileEntry, SyncStateJson } from '../models/sync-state'
import { SYNC_STATE_SCHEMA_VERSION } from '../models/sync-state'
import type { VaultJson } from '../models/vault'
import { toIdentityKey, normalizeVaultPath } from '../path/identity'
import { DOC_KINDS, type DocKindSpec } from '../vault/docKinds'
import { SYNC_STATE_REL, SYNCIGNORE_REL, VAULT_JSON_REL } from '../vault/skeleton'
import type { VaultFs } from '../vault/vaultFs'
import { vaultFs as defaultVaultFs } from '../vault/vaultFs'
import { createVaultSyncApi, toNumericBytes, VaultSyncApiError, type VaultSyncApi } from './api'
import {
  attachmentBadgeLabel,
  classifyFileKind,
  isAttachmentTooLarge,
  prefersTextBody,
} from './attachments'
import { downloadAttachment, DownloadError } from './download'
import { planBootstrap } from './bootstrap'
import { buildConflictCopyPath, isConflictCopyPath } from './conflict'
import { describeFileHash as describeHash } from './diagnostics'
import { getDeviceId } from '../account/deviceIdentity'
import { bindLabelForVault, rememberLocalDeviceName } from './localDeviceNames'
import { applySyncIgnore, parseSyncIgnore } from './exclude'
import { normalizeContentHash, sha256Hex } from './hash'
import { VaultQuotaRules } from './limits'
import { noteLimitMessage, overQuotaPushMessage } from './quotaCopy'
import {
  createRetryQueue,
  isRetryableError,
  RETRY_QUEUE_REL,
  type RetryQueue,
  type RetryQueueSnapshot,
} from './retryQueue'
import type {
  BootstrapPlan,
  LocalScanFile,
  SyncEngineStatus,
  SyncStatus,
  VaultChange,
  VaultReplicaInfo,
  VaultFileContent,
  VaultFileVersion,
  VaultQuota,
} from './types'

/** Leaf name of a vault path, used as the multipart filename. */
function leafName(path: string): string {
  return path.includes('/') ? path.slice(path.lastIndexOf('/') + 1) : path
}

/** Absolute prefix for proxy download paths returned by the server. */
function v3UrlPrefix(server: string): string {
  return server.replace(/\/+$/, '')
}

export interface SyncEngineDeps {
  rootPath: string
  getAuth: () => { server: string; clientId: string; token: string }
  onUnauthorized: () => void
  refresh?: () => Promise<boolean>
  fs?: VaultFs
  api?: VaultSyncApi
  transport?: typeof fetch
  /** Injected for tests; defaults to navigator.onLine / true. */
  isOnline?: () => boolean
  /** Idle background sync interval (ms). 0 disables. Default 60s. */
  backgroundIntervalMs?: number
  /**
   * Core plus plugin-declared document kinds. Notes sync and conflict-copy as
   * text; everything else is an asset. Defaults to the core kinds.
   */
  docKinds?: () => readonly DocKindSpec[]
  /** Initial known binding from OpenedVault so status snapshots never drop cloudVaultId before first read. */
  initialBinding?: {
    cloudVaultId?: string | null
    lastCursor?: string | null
  } | null
}

const DEFAULT_BG_INTERVAL_MS = 60_000

type VaultJsonWithLegacyBinding = VaultJson & {
  binding: VaultJson['binding'] & { deviceId?: string }
}

/**
 * A vault.json written before the replica field was renamed may still carry the
 * id under its old name. Map it once, in the one place every reader goes
 * through, so a bound vault keeps its binding row instead of looking unbound
 * and taking a new id at the next bind.
 */
function migrateBindingDeviceId(config: VaultJsonWithLegacyBinding): VaultJson {
  if (!config.binding) return config
  if (!config.binding.replicaId && config.binding.deviceId) {
    config.binding.replicaId = config.binding.deviceId
  }
  delete config.binding.deviceId
  return config
}

/** Replica id of the open vault, minted when the file has none. */
function ensureReplicaId(config: VaultJson): string {
  if (!config.binding.replicaId) config.binding.replicaId = crypto.randomUUID()
  return config.binding.replicaId
}

export function createSyncEngine(deps: SyncEngineDeps) {
  const fs = deps.fs ?? defaultVaultFs
  const api = deps.api ?? createVaultSyncApi(deps.getAuth, deps.onUnauthorized, deps.transport, deps.refresh)
  const retryQueue: RetryQueue = createRetryQueue()
  const isOnline = deps.isOnline ?? (() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false)
  const backgroundIntervalMs = deps.backgroundIntervalMs ?? DEFAULT_BG_INTERVAL_MS
  const docKinds = () => deps.docKinds?.() ?? DOC_KINDS

  let status: SyncStatus = 'idle'
  let message = '未同步'
  let lastErrorCode: string | null = null
  let knownCloudVaultId: string | null = deps.initialBinding?.cloudVaultId ?? null
  let knownLastCursor: string | null = deps.initialBinding?.lastCursor ?? null
  let overQuota = false
  let conflictPaths: string[] = []
  let skippedTooLarge: string[] = []
  let maxFileBytes = VaultQuotaRules.DEFAULT_MAX_FILE_BYTES
  let listeners = new Set<(s: SyncEngineStatus) => void>()
  let bgTimer: ReturnType<typeof setInterval> | null = null
  let syncInFlight = false
  let queueHydrated = false

  function syncBindingCache(config: VaultJson): VaultJson {
    knownCloudVaultId = config.binding?.cloudVaultId ?? null
    knownLastCursor = config.binding?.lastCursor ?? null
    return config
  }

  function emit() {
    const snap = getStatusSnapshot()
    for (const listener of listeners) listener(snap)
  }

  function setStatus(next: SyncStatus, msg: string, code: string | null = null) {
    status = next
    message = msg
    lastErrorCode = code
    emit()
  }

  async function readVaultJson(): Promise<VaultJson> {
    const raw = await readTextFile(await join(deps.rootPath, VAULT_JSON_REL))
    return syncBindingCache(migrateBindingDeviceId(JSON.parse(raw) as VaultJsonWithLegacyBinding))
  }

  async function writeVaultJson(config: VaultJson): Promise<void> {
    syncBindingCache(config)
    await writeTextFile(await join(deps.rootPath, VAULT_JSON_REL), `${JSON.stringify(config, null, 2)}\n`)
  }

  async function readSyncStateWithExistence(): Promise<{ state: SyncStateJson; existed: boolean }> {
    try {
      const raw = await readTextFile(await join(deps.rootPath, SYNC_STATE_REL))
      return { state: JSON.parse(raw) as SyncStateJson, existed: true }
    } catch {
      return { state: { schemaVersion: SYNC_STATE_SCHEMA_VERSION, files: {} }, existed: false }
    }
  }

  async function readSyncState(): Promise<SyncStateJson> {
    const { state } = await readSyncStateWithExistence()
    return state
  }

  async function writeSyncState(state: SyncStateJson): Promise<void> {
    await writeTextFile(await join(deps.rootPath, SYNC_STATE_REL), `${JSON.stringify(state, null, 2)}\n`)
  }

  async function persistRetryQueue(): Promise<void> {
    const snap = retryQueue.snapshot()
    await writeTextFile(
      await join(deps.rootPath, RETRY_QUEUE_REL),
      `${JSON.stringify(snap, null, 2)}\n`,
    )
  }

  async function hydrateRetryQueue(): Promise<void> {
    if (queueHydrated) return
    queueHydrated = true
    try {
      const raw = await readTextFile(await join(deps.rootPath, RETRY_QUEUE_REL))
      retryQueue.load(JSON.parse(raw) as RetryQueueSnapshot)
    } catch {
      retryQueue.load(null)
    }
  }

  async function readIgnorePatterns(): Promise<string[]> {
    try {
      const text = await readTextFile(await join(deps.rootPath, SYNCIGNORE_REL))
      return parseSyncIgnore(text)
    } catch {
      return []
    }
  }

  async function safeStatVaultFile(relativePath: string): Promise<{ size: number; mtimeMs: number } | null> {
    if (typeof fs.stat !== 'function') return null
    try {
      return await fs.stat(deps.rootPath, relativePath)
    } catch {
      return null
    }
  }

  async function safeStatMetaFile(absPath: string): Promise<{ size: number; mtimeMs: number } | null> {
    if (typeof fsStat !== 'function') return null
    try {
      const info = await fsStat(absPath)
      const mtimeMs = info.mtime ? new Date(info.mtime).getTime() : 0
      return { size: info.size, mtimeMs: Number.isFinite(mtimeMs) ? mtimeMs : 0 }
    } catch {
      return null
    }
  }

  function canReuseCleanScanEntry(
    prevEntry: SyncFileEntry | undefined,
    meta: { size: number; mtimeMs: number } | null,
  ): prevEntry is SyncFileEntry & { localHash: string } {
    return Boolean(
      meta
      && meta.mtimeMs > 0
      && prevEntry
      && prevEntry.status === 'clean'
      && prevEntry.fileId
      && prevEntry.remoteRev != null
      && prevEntry.localHash
      && prevEntry.size === meta.size
      && prevEntry.mtimeMs === meta.mtimeMs,
    )
  }

  async function listSyncableFiles(previousState?: SyncStateJson): Promise<LocalScanFile[]> {
    const patterns = await readIgnorePatterns()
    const tree = await fs.listTree(deps.rootPath, docKinds(), { includeAttachments: true })
    const files: LocalScanFile[] = []
    const prevByIdentity = new Map<string, SyncFileEntry>()
    if (previousState) {
      for (const entry of Object.values(previousState.files)) {
        if (entry.identityKey) prevByIdentity.set(entry.identityKey, entry)
      }
    }

    async function walk(nodes: Awaited<ReturnType<VaultFs['listTree']>>) {
      for (const node of nodes) {
        if (node.kind === 'dir') {
          if (node.children) await walk(node.children)
          continue
        }
        if (node.kind !== 'file' && node.kind !== 'note') continue
        const decision = applySyncIgnore(node.path, patterns)
        if (!decision.sync) continue

        const kind = decision.reason === 'intent-config'
          ? 'config' as const
          : classifyFileKind(node.path, docKinds())
        // Backend requires all `asset` files (including .svg/.json/.csv) to go through
        // multipart `/assets` upload + asset reference commit (design §4.2.1 / D5).
        const useText = kind === 'note' || kind === 'config'

        try {
          const meta = await safeStatVaultFile(node.path)
          // Reject oversized files from stat metadata before reading them into WebView memory.
          if (meta && isAttachmentTooLarge(meta.size, maxFileBytes)) {
            files.push({
              displayPath: node.path,
              identityKey: node.identityKey,
              hash: '',
              size: meta.size,
              mtimeMs: meta.mtimeMs || Date.now(),
              kind,
              tooLarge: true,
            })
            continue
          }

          const prevEntry = previousState?.files[node.path] ?? prevByIdentity.get(node.identityKey)
          if (canReuseCleanScanEntry(prevEntry, meta)) {
            files.push({
              displayPath: node.path,
              identityKey: node.identityKey,
              hash: normalizeContentHash(prevEntry.localHash),
              size: meta!.size,
              mtimeMs: meta!.mtimeMs,
              kind,
              tooLarge: false,
            })
            continue
          }

          if (useText) {
            const content = await fs.readText(deps.rootPath, node.path)
            const encoded = new TextEncoder().encode(content)
            const size = encoded.length
            const tooLarge = isAttachmentTooLarge(size, maxFileBytes)
            files.push({
              displayPath: node.path,
              identityKey: node.identityKey,
              content,
              hash: await sha256Hex(content),
              size,
              mtimeMs: meta?.mtimeMs || Date.now(),
              kind,
              tooLarge,
            })
          } else {
            const bytes = await fs.readBytes(deps.rootPath, node.path)
            const size = bytes.byteLength
            const tooLarge = isAttachmentTooLarge(size, maxFileBytes)
            const hash = tooLarge ? '' : await sha256Hex(bytes)
            // Do not retain raw attachment bytes in the scan array: pushOne reads one
            // attachment on demand when actually uploading, preventing WebView OOM.
            files.push({
              displayPath: node.path,
              identityKey: node.identityKey,
              hash,
              size,
              mtimeMs: meta?.mtimeMs || Date.now(),
              kind: 'asset',
              tooLarge,
            })
          }
        } catch {
          // Unreadable file — skip this cycle; watcher/next sync may recover.
        }
      }
    }

    await walk(tree)

    const configCandidates = ['.v5notes/appearance.json']
    try {
      const pluginDirs = await readDir(await join(deps.rootPath, '.v5notes', 'plugins'))
      for (const dir of pluginDirs) {
        if (dir.isDirectory && dir.name && !dir.name.startsWith('.')) {
          configCandidates.push(`.v5notes/plugins/${dir.name}/data.json`)
        }
      }
    } catch {
      // .v5notes/plugins is optional
    }

    for (const rel of configCandidates) {
      if (!applySyncIgnore(rel, patterns).sync) continue
      try {
        const absPath = await join(deps.rootPath, rel)
        const normalized = normalizeVaultPath(rel)
        const meta = await safeStatMetaFile(absPath)
        const prevEntry = previousState?.files[normalized.displayPath] ?? prevByIdentity.get(normalized.identityKey)
        if (canReuseCleanScanEntry(prevEntry, meta)) {
          files.push({
            displayPath: normalized.displayPath,
            identityKey: normalized.identityKey,
            hash: normalizeContentHash(prevEntry.localHash),
            size: meta!.size,
            mtimeMs: meta!.mtimeMs,
            kind: 'config',
          })
          continue
        }
        const content = await readTextFile(absPath)
        files.push({
          displayPath: normalized.displayPath,
          identityKey: normalized.identityKey,
          content,
          hash: await sha256Hex(content),
          size: new TextEncoder().encode(content).length,
          mtimeMs: meta?.mtimeMs || Date.now(),
          kind: 'config',
        })
      } catch {
        // optional
      }
    }

    return files
  }

  async function refreshQuota(): Promise<VaultQuota | null> {
    try {
      const raw = await api.quota()
      // normalizeIds can stringify >2^53 numbers; coerce byte sizes back to
      // numeric so guards never degrade into NaN comparisons (silent pass).
      const quotaBytes = toNumericBytes(raw.quotaBytes)
      const usedBytes = toNumericBytes(raw.usedBytes)
      const maxFile = toNumericBytes(raw.maxFileBytes ?? undefined)
      overQuota = Boolean(raw.overQuota || (quotaBytes > 0 && usedBytes >= quotaBytes))
      if (raw.limited === false && maxFile <= 0) {
        maxFileBytes = 0
      } else if (maxFile > 0) {
        maxFileBytes = maxFile
      }
      // Hand the UI numeric sizes so display never sees stringified numbers.
      return { ...raw, usedBytes, quotaBytes, maxFileBytes: maxFile > 0 ? maxFile : (raw.limited === false ? 0 : undefined) }
    } catch {
      return null
    }
  }

  /**
   * Bind local vault to cloud (create cloud vault if needed). Requires login token.
   */
  async function bind(options?: { vaultName?: string; existingVaultId?: string | null }): Promise<BootstrapPlan> {
    const auth = deps.getAuth()
    if (!auth.token) {
      setStatus('error', '请先登录后再绑定同步', 'auth.unauthorized')
      throw new VaultSyncApiError('请先登录', 401, 'auth.unauthorized')
    }
    setStatus('binding', '正在绑定云端库…')
    const config = await readVaultJson()
    const replicaId = ensureReplicaId(config)
    config.binding.server = auth.server

    const vaultName = options?.vaultName || config.name
    let vaultId = options?.existingVaultId || config.binding.cloudVaultId
    if (!vaultId) {
      const created = await api.createVault(vaultName)
      vaultId = created.vaultId
    }
    try {
      const userAgent = typeof navigator === 'undefined' ? null : navigator.userAgent
      const deviceId = getDeviceId()
      const label = bindLabelForVault(vaultName, deviceId, userAgent)
      const bindResult = await api.bind(vaultId, {
        replicaId,
        deviceId,
        clientInfo: label,
      })
      // Remembered so this machine can recognise its own row when bound devices
      // are listed (the server never says which row is the caller's).
      rememberLocalDeviceName(auth.server, bindResult.vaultId, label)
      const prevCloudVaultId = config.binding.cloudVaultId
      config.binding.cloudVaultId = bindResult.vaultId
      if (prevCloudVaultId !== bindResult.vaultId) {
        config.binding.lastCursor = null
        await writeSyncState({ schemaVersion: SYNC_STATE_SCHEMA_VERSION, files: {} })
      }
      await writeVaultJson(config)

      const localFiles = await listSyncableFiles()
      const plan = planBootstrap({
        cloudHasContent: Boolean(bindResult.cloudHasContent),
        localSyncableFileCount: localFiles.length,
      })
      overQuota = Boolean(bindResult.quota?.overQuota)
      const bindMaxFile = toNumericBytes(bindResult.quota?.maxFileBytes)
      if (bindResult.quota?.limited === false && bindMaxFile <= 0) {
        maxFileBytes = 0
      } else if (bindMaxFile > 0) {
        maxFileBytes = bindMaxFile
      }
      setStatus('idle', `已绑定 · ${plan.mode}`)
      return plan
    } catch (err) {
      if (err instanceof VaultSyncApiError && err.isQuota) {
        setStatus('over-quota', err.message || '同步副本数已达上限', err.businessCode)
      } else {
        const code = err instanceof VaultSyncApiError ? err.businessCode : null
        const msg = err instanceof Error ? err.message : String(err)
        setStatus('error', msg, code)
      }
      throw err
    }
  }

  async function pushOne(
    vaultId: string,
    file: LocalScanFile,
    entry: SyncFileEntry | undefined,
  ): Promise<SyncFileEntry> {
    // Assets travel as multipart first, then commit a reference (design §4.1). A retry after a
    // failed commit is cheap: the server deduplicates by content hash and returns the same id.
    let asset: { assetId: string; sizeBytes: number } | undefined
    let body = file.content
    if (file.kind === 'asset') {
      const bytes = file.bytes ?? await fs.readBytes(deps.rootPath, file.displayPath)
      const uploadPayload = {
        bytes,
        sha256: file.hash,
        fileName: leafName(file.displayPath),
      }
      const uploaded = typeof api.uploadAssetSmart === 'function'
        ? await api.uploadAssetSmart(vaultId, uploadPayload)
        : await api.uploadAsset(vaultId, uploadPayload)
      asset = { assetId: uploaded.assetId, sizeBytes: uploaded.sizeBytes }
    } else if (body === undefined) {
      body = await fs.readText(deps.rootPath, file.displayPath)
    }

    const meta = await api.putFile(vaultId, {
      path: file.displayPath,
      fileId: entry?.fileId,
      baseRev: entry?.remoteRev ?? 0,
      hash: file.hash,
      type: file.kind,
      body,
      asset,
    })
    return {
      fileId: meta.fileId,
      identityKey: file.identityKey,
      localHash: normalizeContentHash(meta.contentHash),
      remoteRev: meta.remoteRev,
      status: 'clean',
      size: meta.size,
      mtimeMs: file.mtimeMs,
    }
  }

  /** Hash an untracked on-disk file (text or binary) for bootstrap comparison. */
  async function hashUntrackedFile(path: string): Promise<string> {
    if (prefersTextBody(path, docKinds())) {
      return sha256Hex(await fs.readText(deps.rootPath, path))
    }
    return sha256Hex(await fs.readBytes(deps.rootPath, path))
  }

  /** Build an identityKey → relPath index of all on-disk files (including attachments) once per pull. */
  async function buildOnDiskIdentityIndex(): Promise<Map<string, string>> {
    const index = new Map<string, string>()
    try {
      const tree = await fs.listTree(deps.rootPath, docKinds(), { includeAttachments: true })
      const stack = [...tree]
      while (stack.length > 0) {
        const node = stack.pop()!
        if (node.kind === 'dir') {
          if (node.children) stack.push(...node.children)
          continue
        }
        if (node.kind === 'file' || node.kind === 'note') {
          index.set(node.identityKey, node.path)
        }
      }
    } catch {
      // unreadable tree
    }
    return index
  }

  async function ensureOnDiskIndex(ref: { current: Map<string, string> | null }): Promise<Map<string, string>> {
    if (!ref.current) {
      ref.current = await buildOnDiskIdentityIndex()
    }
    return ref.current
  }

  async function applyRemoteUpsert(
    vaultId: string,
    change: VaultChange,
    state: SyncStateJson,
    occupied: Set<string>,
    replicaId: string | null,
    onDiskIndexRef: { current: Map<string, string> | null },
  ): Promise<void> {
    if (!change.path) return
    let content
    try {
      content = await api.getContent(vaultId, change.path, change.remoteRev)
    } catch (err) {
      // Requested rev is no longer current (design §8.2 / §9.2): skip this change
      // without writing stale bytes to disk; the newer rev in this or next cycle lands cleanly.
      // When replaying a full manifest from cursor=null, older upserts for files deleted later
      // return 404 — skip them so replay continues to the final delete/state.
      if (
        err instanceof VaultSyncApiError
        && (err.isConflict || err.httpStatus === 404 || err.businessCode === VaultErrorCode.FILE_NOT_FOUND)
      ) {
        return
      }
      throw err
    }
    const identityKey = toIdentityKey(change.path)
    const localEntry = Object.entries(state.files).find(([, e]) => e.identityKey === identityKey
      || (e.fileId && e.fileId === change.fileId))
    const localPath = localEntry?.[0]
    const local = localEntry?.[1]

    const isAsset = Boolean(content.download)
    const remoteHash = change.contentHash
      ? normalizeContentHash(change.contentHash)
      : content.contentHash
        ? normalizeContentHash(content.contentHash)
        : null

    const localDirty = local && (local.status === 'dirty' || local.status === 'conflict')
    const hashMismatch = local?.localHash
      && remoteHash
      && normalizeContentHash(local.localHash) !== remoteHash

    // Bootstrap merge (design §9.3 "两端都有内容"): a local file exists on disk but has
    // no sync-state entry yet (first bind). If its content differs from the remote
    // baseline, the local copy must be preserved as a conflict copy — never silently
    // overwritten by the cloud baseline pull.
    let localExistsUntracked = false
    let untrackedLocalPath: string | null = null
    if (!localPath) {
      try {
        if (await fs.exists(deps.rootPath, change.path)) {
          localExistsUntracked = true
          untrackedLocalPath = change.path
        } else {
          // Case-variant display path (including attachments) may exist on disk for the same identity key.
          const matched = (await ensureOnDiskIndex(onDiskIndexRef)).get(identityKey)
          if (matched) {
            localExistsUntracked = true
            untrackedLocalPath = matched
          }
        }
      } catch {
        // Unreadable tree — treat as no local file; pull proceeds.
      }
    }
    // Same content on both sides is not a conflict: the cloud baseline simply
    // adopts the existing local file without a copy.
    const untrackedMatchesRemote = localExistsUntracked
      && remoteHash != null
      && untrackedLocalPath != null
      && (await hashUntrackedFile(untrackedLocalPath)) === remoteHash
    const bootstrapConflict = localExistsUntracked && !untrackedMatchesRemote && remoteHash != null

    if (bootstrapConflict || (localDirty && hashMismatch && localPath)) {
      // Conflict-copy source: the tracked dirty path, or the on-disk case-variant path
      // when bootstrapping against an untracked local file.
      const sourcePath = localPath
        ?? untrackedLocalPath
        ?? (await ensureOnDiskIndex(onDiskIndexRef)).get(identityKey) ?? change.path
      const copyPath = buildConflictCopyPath(sourcePath, replicaId, occupied, toIdentityKey)
      const copyIdentityKey = toIdentityKey(copyPath)
      occupied.add(copyIdentityKey)
      onDiskIndexRef.current?.set(copyIdentityKey, copyPath)
      if (prefersTextBody(sourcePath, docKinds())) {
        const localContent = await fs.readText(deps.rootPath, sourcePath)
        await fs.writeText(deps.rootPath, copyPath, localContent)
        state.files[copyPath] = {
          fileId: null,
          identityKey: copyIdentityKey,
          localHash: await sha256Hex(localContent),
          remoteRev: null,
          status: 'dirty',
          size: new TextEncoder().encode(localContent).length,
          mtimeMs: Date.now(),
        }
      } else {
        const localBytes = await fs.readBytes(deps.rootPath, sourcePath)
        await fs.writeBytes(deps.rootPath, copyPath, localBytes)
        state.files[copyPath] = {
          fileId: null,
          identityKey: copyIdentityKey,
          localHash: await sha256Hex(localBytes),
          remoteRev: null,
          status: 'dirty',
          size: localBytes.byteLength,
          mtimeMs: Date.now(),
        }
      }
      conflictPaths.push(copyPath)
    }

    if (isAsset && content.download) {
      // Follow the descriptor: direct presigned link, or the vault proxy endpoint (design §3.3).
      const auth = deps.getAuth()
      const bytes = await downloadAttachment(content.download, {
        baseUrl: v3UrlPrefix(auth.server),
        token: auth.token,
        getToken: () => deps.getAuth().token,
        clientId: auth.clientId,
        onUnauthorized: deps.onUnauthorized,
        refresh: deps.refresh,
        refreshDirectUrl: async () => {
          const latest = await api.getContent(vaultId, change.path!, change.remoteRev)
          return latest.download ?? null
        },
        transport: deps.transport,
      })
      const actualHash = normalizeContentHash(await sha256Hex(bytes))
      if (remoteHash && actualHash !== remoteHash) {
        throw new DownloadError('附件下载内容哈希校验失败，已中止写入', true)
      }
      await fs.writeBytes(deps.rootPath, change.path, bytes)
      const writtenStat = await safeStatVaultFile(change.path)
      occupied.add(identityKey)
      onDiskIndexRef.current?.set(identityKey, change.path)
      state.files[change.path] = {
        fileId: change.fileId,
        identityKey,
        localHash: remoteHash ?? actualHash,
        remoteRev: change.remoteRev,
        status: 'clean',
        size: writtenStat?.size ?? change.size ?? bytes.byteLength,
        mtimeMs: writtenStat?.mtimeMs || Date.now(),
      }
    } else {
      const body = content.body ?? ''
      await fs.writeText(deps.rootPath, change.path, body)
      const writtenStat = await safeStatVaultFile(change.path)
      occupied.add(identityKey)
      onDiskIndexRef.current?.set(identityKey, change.path)
      state.files[change.path] = {
        fileId: change.fileId,
        identityKey,
        localHash: remoteHash ?? await sha256Hex(body),
        remoteRev: change.remoteRev,
        status: 'clean',
        size: writtenStat?.size ?? change.size ?? new TextEncoder().encode(body).length,
        mtimeMs: writtenStat?.mtimeMs || Date.now(),
      }
    }
    if (localPath && localPath !== change.path) {
      delete state.files[localPath]
    }
  }

  function markPushRetryResolved(path: string): void {
    for (const item of retryQueue.list()) {
      if (item.kind === 'push' && item.path === path) {
        retryQueue.markSuccess(item.id)
      }
    }
  }

  async function resolvePushConflict(
    vaultId: string,
    file: LocalScanFile,
    entry: SyncFileEntry | undefined,
    conflictErr: VaultSyncApiError,
    state: SyncStateJson,
    occupied: Set<string>,
    replicaId: string,
  ): Promise<void> {
    const errData = conflictErr.data
    const remotePath = errData
      && typeof errData === 'object'
      && typeof (errData as { path?: unknown }).path === 'string'
      && (errData as { path: string }).path.length > 0
      ? (errData as { path: string }).path
      : file.displayPath

    const markUnresolvedConflict = () => {
      state.files[file.displayPath] = {
        fileId: entry?.fileId ?? null,
        identityKey: file.identityKey,
        localHash: file.hash,
        remoteRev: entry?.remoteRev ?? null,
        status: 'conflict',
        size: file.size,
        mtimeMs: file.mtimeMs,
      }
      conflictPaths.push(file.displayPath)
    }

    let remote
    try {
      remote = await api.getContent(vaultId, remotePath)
    } catch (err) {
      if (
        err instanceof VaultSyncApiError
        && (err.httpStatus === 404 || err.businessCode === VaultErrorCode.FILE_NOT_FOUND)
      ) {
        // Remote file was deleted between 409 and getContent; leave dirty so next cycle re-uploads.
        state.files[file.displayPath] = {
          fileId: null,
          identityKey: file.identityKey,
          localHash: file.hash,
          remoteRev: null,
          status: 'dirty',
          size: file.size,
          mtimeMs: file.mtimeMs,
        }
        return
      }
      markUnresolvedConflict()
      return
    }

    const remoteHash = remote.contentHash ? normalizeContentHash(remote.contentHash) : null
    const localHash = normalizeContentHash(file.hash)
    const targetPath = remote.path || file.displayPath
    const targetIdentity = toIdentityKey(targetPath)

    if (remoteHash != null && remoteHash === localHash) {
      occupied.add(targetIdentity)
      if (targetPath !== file.displayPath) {
        delete state.files[file.displayPath]
      }
      state.files[targetPath] = {
        fileId: remote.fileId,
        identityKey: targetIdentity,
        localHash: remoteHash,
        remoteRev: remote.remoteRev,
        status: 'clean',
        size: remote.size ?? file.size,
        mtimeMs: file.mtimeMs,
      }
      markPushRetryResolved(file.displayPath)
      return
    }

    let remoteBytes: Uint8Array | null = null
    let remoteBody = ''
    let actualRemoteHash: string
    try {
      if (remote.download) {
        const auth = deps.getAuth()
        const downloaded = await downloadAttachment(remote.download, {
          baseUrl: v3UrlPrefix(auth.server),
          token: auth.token,
          getToken: () => deps.getAuth().token,
          clientId: auth.clientId,
          onUnauthorized: deps.onUnauthorized,
          refresh: deps.refresh,
          refreshDirectUrl: async () => {
            const latest = await api.getContent(vaultId, remotePath)
            return latest.download ?? null
          },
          transport: deps.transport,
        })
        const downloadedHash = normalizeContentHash(await sha256Hex(downloaded))
        if (remoteHash && downloadedHash !== remoteHash) {
          throw new DownloadError('附件下载内容哈希校验失败，已中止写入', true)
        }
        remoteBytes = downloaded
        actualRemoteHash = remoteHash ?? downloadedHash
      } else {
        remoteBody = remote.body ?? ''
        actualRemoteHash = remoteHash ?? normalizeContentHash(await sha256Hex(remoteBody))
      }
    } catch {
      markUnresolvedConflict()
      return
    }

    const copyPath = buildConflictCopyPath(file.displayPath, replicaId, occupied, toIdentityKey)
    const copyIdentity = toIdentityKey(copyPath)
    occupied.add(copyIdentity)

    const copyKind = classifyFileKind(copyPath, docKinds())
    let copyContent: string | undefined = file.content
    let copyBytes: Uint8Array | undefined = file.bytes

    if (copyContent !== undefined) {
      await fs.writeText(deps.rootPath, copyPath, copyContent)
    } else if (copyBytes !== undefined) {
      await fs.writeBytes(deps.rootPath, copyPath, copyBytes)
    } else if (prefersTextBody(file.displayPath, docKinds())) {
      copyContent = await fs.readText(deps.rootPath, file.displayPath)
      await fs.writeText(deps.rootPath, copyPath, copyContent)
    } else {
      copyBytes = await fs.readBytes(deps.rootPath, file.displayPath)
      await fs.writeBytes(deps.rootPath, copyPath, copyBytes)
    }

    const copyNow = Date.now()
    state.files[copyPath] = {
      fileId: null,
      identityKey: copyIdentity,
      localHash: file.hash,
      remoteRev: null,
      status: 'dirty',
      size: file.size,
      mtimeMs: copyNow,
    }

    if (remoteBytes !== null) {
      await fs.writeBytes(deps.rootPath, targetPath, remoteBytes)
    } else {
      await fs.writeText(deps.rootPath, targetPath, remoteBody)
    }
    occupied.add(targetIdentity)
    if (targetPath !== file.displayPath) {
      delete state.files[file.displayPath]
    }
    state.files[targetPath] = {
      fileId: remote.fileId,
      identityKey: targetIdentity,
      localHash: actualRemoteHash,
      remoteRev: remote.remoteRev,
      status: 'clean',
      size: remote.size ?? (remoteBytes !== null ? remoteBytes.byteLength : new TextEncoder().encode(remoteBody).length),
      mtimeMs: Date.now(),
    }
    markPushRetryResolved(file.displayPath)
    conflictPaths.push(copyPath)

    if (!overQuota) {
      if (copyKind === 'asset' && copyBytes === undefined && copyContent !== undefined) {
        copyBytes = new TextEncoder().encode(copyContent)
      } else if (copyKind !== 'asset' && copyContent === undefined && copyBytes !== undefined) {
        copyContent = new TextDecoder().decode(copyBytes)
      }
      const copyFile: LocalScanFile = {
        displayPath: copyPath,
        identityKey: copyIdentity,
        ...(copyKind === 'asset' ? { bytes: copyBytes } : { content: copyContent }),
        hash: file.hash,
        size: file.size,
        mtimeMs: copyNow,
        kind: copyKind,
      }
      try {
        state.files[copyPath] = await pushOne(vaultId, copyFile, undefined)
      } catch {
        // Leave dirty for next cycle.
      }
    }
  }

  async function enqueueTransientFailure(
    err: unknown,
    kind: 'push' | 'cycle',
    path?: string,
  ): Promise<void> {
    await hydrateRetryQueue()
    const errorCode = err instanceof VaultSyncApiError ? err.businessCode : null
    const httpStatus = err instanceof VaultSyncApiError ? err.httpStatus : 0
    // Permanent items are never retried, so appending another one only grows
    // the list: a fixed defect that keeps hitting the same file would otherwise
    // pile up one dead entry per cycle.
    if (!isRetryableError(errorCode, httpStatus)) {
      const duplicate = retryQueue.list().some(item =>
        item.kind === kind
        && item.path === path
        && item.lastErrorCode === errorCode)
      if (duplicate) return
    }
    retryQueue.enqueue({
      kind,
      path,
      error: err instanceof Error ? err.message : String(err),
      errorCode,
      httpStatus,
    })
    await persistRetryQueue()
  }

  /**
   * Drops queue entries that a cycle reaching its end has already resolved.
   *
   * Dead entries are never retried, so without this they outlive the failure that
   * created them and keep resurfacing as the cycle's error message even after the
   * file synced (e.g. pulled from another replica, or the server defect was fixed).
   * - `cycle`: this cycle ran pull and push to completion, so earlier whole-cycle
   *   failures no longer describe the vault.
   * - `push`: the path is clean in sync-state and its on-disk hash matches, or the
   *   path is gone from both disk and sync-state.
   */
  function pruneResolvedRetryItems(state: SyncStateJson, localFiles: LocalScanFile[]): void {
    const localByPath = new Map(localFiles.map(f => [f.displayPath, f]))
    for (const item of retryQueue.list()) {
      if (item.kind === 'cycle') {
        retryQueue.markSuccess(item.id)
        continue
      }
      if (item.kind !== 'push' || !item.path) continue
      const entry = state.files[item.path]
      const local = localByPath.get(item.path)
      if (!entry && !local) {
        retryQueue.markSuccess(item.id)
        continue
      }
      if (
        entry && local
        && entry.fileId
        && entry.status === 'clean'
        && entry.localHash
        && normalizeContentHash(entry.localHash) === normalizeContentHash(local.hash)
      ) {
        retryQueue.markSuccess(item.id)
      }
    }
  }

  /**
   * One sync cycle: pull manifest, merge with conflict copies, push local dirty/new.
   */
  async function pushPull(): Promise<SyncEngineStatus> {
    await hydrateRetryQueue()
    const auth = deps.getAuth()
    if (!auth.token) {
      setStatus('error', '未登录，本地编辑仍可用', 'auth.unauthorized')
      return getStatusSnapshot()
    }
    if (!isOnline()) {
      setStatus('offline', '网络不可用，变更已入重试队列', null)
      retryQueue.enqueue({ kind: 'cycle', error: 'offline', httpStatus: 0 })
      await persistRetryQueue()
      return getStatusSnapshot()
    }

    if (syncInFlight) return getStatusSnapshot()
    syncInFlight = true
    conflictPaths = []
    skippedTooLarge = []
    setStatus('syncing', '同步中…')
    try {
      const config = await readVaultJson()
      const vaultId = config.binding.cloudVaultId
      if (!vaultId) {
        setStatus('error', '尚未绑定云端库', 'vault.not.found')
        return getStatusSnapshot(config)
      }
      // The server indexes this copy by replica id; a snapshot without one
      // (hand-edited, or written before the field existed) must not sync, or
      // every later bind would create a fresh binding row.
      const replicaId = config.binding.replicaId
      if (!replicaId) {
        setStatus('error', '本地副本标识缺失，请重新绑定', 'vault.replica.missing')
        return getStatusSnapshot(config)
      }

      await refreshQuota()
      const { state, existed: syncStateExisted } = await readSyncStateWithExistence()
      if (!syncStateExisted && config.binding.lastCursor) {
        config.binding.lastCursor = null
      }
      const cursor = config.binding.lastCursor

      // Pull — page through manifest until exhausted (design §8.2 pagination).
      const occupied = new Set(
        Object.values(state.files).map(e => e.identityKey).filter(Boolean) as string[],
      )
      let pullCursor: string | null = cursor
      const onDiskIndexRef: { current: Map<string, string> | null } = { current: null }
      // Conflict-copy paths are local-only records of earlier protections;
      // they must never be treated as a remote change's own state reference.
      const isCopyPath = isConflictCopyPath
      for (;;) {
        const manifest = await api.manifest(vaultId, pullCursor)
        for (const change of manifest.changes) {
          if (change.op === 'upsert') {
            await applyRemoteUpsert(vaultId, change, state, occupied, config.binding.replicaId, onDiskIndexRef)
          } else if (change.op === 'delete' && change.path) {
            const identityKey = toIdentityKey(change.path)
            const localEntry = Object.entries(state.files).find(
              ([path, e]) => (e.identityKey === identityKey || toIdentityKey(path) === identityKey) && !isCopyPath(path),
            )
            if (localEntry && (localEntry[1].status === 'dirty' || localEntry[1].status === 'conflict')) {
              // §9.3 删改冲突：改胜于删。Keep the edited content at its original
              // path and drop the sync-state reference to the tombstoned file.
              // The push phase then sees the surviving disk file as untracked and
              // re-uploads it under a NEW fileId (§8.2: recreate after tombstone
              // gets a new identity reference). No rename, no conflict copy —
              // the user keeps editing hot.md without noticing the churn, and
              // version history follows the new fileId per spec.
            } else if (localEntry && !localEntry[1].fileId) {
              // Untracked ghost entry (no fileId): nothing was ever uploaded
              // under this identity, so the cloud tombstone is not ours to
              // apply — keep the local file; the push phase uploads it as new.
            } else {
              try {
                await fs.delete(deps.rootPath, change.path)
              } catch {
                // already gone
              }
              onDiskIndexRef.current?.delete(identityKey)
              if (localEntry) delete state.files[localEntry[0]]
            }
            // Drop any stray non-copy records still pointing at the tombstoned
            // identity (e.g. case-variant display paths). The protected branch
            // above intentionally keeps the file on disk and lets the push
            // phase re-upload it, so its record is deleted here too.
            for (const [path, e] of Object.entries(state.files)) {
              if (!isCopyPath(path) && e.identityKey === identityKey) delete state.files[path]
            }
          } else if (change.op === 'rename' && change.from && change.path) {
            const fromKey = toIdentityKey(change.from)
            // Conflict-copy paths are local-only records; never treat one as
            // the renamed file's own state entry.
            const entry = Object.entries(state.files).find(
              ([path, e]) => !isCopyPath(path) && (e.identityKey === fromKey || toIdentityKey(path) === fromKey),
            )
            // Preserve local edits BEFORE moving change.from away (§9.3 rename×edit);
            // checking change.from after fs.rename would always see it missing.
            if (entry) {
              const [, meta] = entry
              if ((meta.status === 'dirty' || meta.status === 'conflict') && meta.fileId) {
                try {
                  if (await fs.exists(deps.rootPath, change.from)) {
                    const copyPath = buildConflictCopyPath(change.from, config.binding.replicaId, occupied, toIdentityKey)
                    occupied.add(toIdentityKey(copyPath))
                    if (prefersTextBody(change.from, docKinds())) {
                      const localContent = await fs.readText(deps.rootPath, change.from)
                      await fs.writeText(deps.rootPath, copyPath, localContent)
                      state.files[copyPath] = {
                        fileId: null,
                        identityKey: toIdentityKey(copyPath),
                        localHash: await sha256Hex(localContent),
                        remoteRev: null,
                        status: 'dirty',
                        size: new TextEncoder().encode(localContent).length,
                        mtimeMs: Date.now(),
                      }
                    } else {
                      const localBytes = await fs.readBytes(deps.rootPath, change.from)
                      await fs.writeBytes(deps.rootPath, copyPath, localBytes)
                      state.files[copyPath] = {
                        fileId: null,
                        identityKey: toIdentityKey(copyPath),
                        localHash: await sha256Hex(localBytes),
                        remoteRev: null,
                        status: 'dirty',
                        size: localBytes.byteLength,
                        mtimeMs: Date.now(),
                      }
                    }
                    conflictPaths.push(copyPath)
                  }
                } catch {
                  // unreadable source — proceed; nothing is lost from the cloud side
                }
              }
            }
            try {
              await fs.rename(deps.rootPath, change.from, change.path)
            } catch {
              // may already be at target after prior pull
            }
            if (entry) {
              const [, meta] = entry
              const preservedStatus = (meta.status === 'dirty' || meta.status === 'conflict') ? meta.status : 'clean'
              const renamedStat = await safeStatVaultFile(change.path)
              delete state.files[entry[0]]
              state.files[change.path] = {
                ...meta,
                identityKey: toIdentityKey(change.path),
                remoteRev: change.remoteRev,
                status: preservedStatus,
                ...(renamedStat ? { size: renamedStat.size, mtimeMs: renamedStat.mtimeMs } : {}),
              }
            }
          }
        }
        if (manifest.hasMore && manifest.changes.length > 0) {
          pullCursor = manifest.cursor
          continue
        }
        // Final page (or stale hasMore with an empty page): commit sync-state before cursor
        // so an interruption during push never advances lastCursor ahead of sync-state.json.
        config.binding.lastCursor = manifest.cursor
        break
      }
      await writeSyncState(state)
      await writeVaultJson(config)

      // Push local
      const localFiles = await listSyncableFiles(state)
      for (const f of localFiles) {
        occupied.add(f.identityKey)
      }
      const remoteIdentity = new Set(
        Object.values(state.files)
          .filter(e => e.fileId && e.status === 'clean')
          .map(e => e.identityKey),
      )

      // Local renames and deletes must propagate as explicit rename/tombstone ops,
      // never as silent delete+create (design §6.2 / §9.4).
      const localIdentity = new Set(localFiles.map(f => f.identityKey))
      const renamedLocally = new Set<string>() // identity keys already claimed by a rename this cycle
      for (const [path, entry] of Object.entries(state.files)) {
        if (!entry.fileId || entry.status !== 'clean') continue
        if (localIdentity.has(entry.identityKey)) continue
        // Tracked clean file vanished from disk since last cycle.
        if (overQuota) break
        // Look for a candidate untracked local file that plausibly is the rename target:
        // same kind (note→.md, asset→non-md), not already in sync-state under any path
        // with a fileId, and not the source of another rename.
        const renameTarget = localFiles.find(candidate => {
          if (candidate.tooLarge) return false
          if (candidate.kind !== classifyFileKind(path, docKinds())) return false
          if (renamedLocally.has(candidate.identityKey)) return false
          // Require matching content hash so delete A + create unrelated B is never
          // misclassified as a rename that silently drops B's body.
          if (entry.localHash && normalizeContentHash(candidate.hash) !== normalizeContentHash(entry.localHash)) {
            return false
          }
          const candidateEntry = state.files[candidate.displayPath]
            || Object.values(state.files).find(e => e.identityKey === candidate.identityKey)
          // Untracked only: a tracked-but-dirty file is an edit, not a rename target.
          return !candidateEntry || (!candidateEntry.fileId && candidateEntry.status !== 'conflict')
        })
        try {
          if (renameTarget) {
            const renamedMeta = await api.rename(vaultId, {
              from: path,
              to: renameTarget.displayPath,
              baseRev: entry.remoteRev ?? 0,
            })
            renamedLocally.add(renameTarget.identityKey)
            delete state.files[path]
            state.files[renameTarget.displayPath] = {
              fileId: entry.fileId,
              identityKey: renameTarget.identityKey,
              localHash: renameTarget.hash,
              remoteRev: renamedMeta?.remoteRev ?? entry.remoteRev,
              status: 'clean',
              size: renameTarget.size,
              mtimeMs: renameTarget.mtimeMs,
            }
          } else {
            await api.deleteFile(vaultId, { path, baseRev: entry.remoteRev ?? 0 })
            delete state.files[path]
          }
        } catch (err) {
          if (err instanceof VaultSyncApiError && err.isConflict) {
            // Remote moved on while we deleted/renamed locally; surface for user review.
            state.files[path] = { ...entry, status: 'conflict' }
            conflictPaths.push(path)
            continue
          }
          if (err instanceof VaultSyncApiError && err.isRetryable) {
            await enqueueTransientFailure(err, 'push', path)
            continue
          }
          if (err instanceof VaultSyncApiError && err.isQuota) {
            overQuota = true
            setStatus('over-quota', err.message || overQuotaPushMessage(), err.businessCode)
            break
          }
          await enqueueTransientFailure(err, 'push', path)
        }
      }

      type DirtyPushItem = { file: LocalScanFile; entry: SyncFileEntry | undefined }
      const dirtyItems: DirtyPushItem[] = []

      for (const file of localFiles) {
        if (file.tooLarge) {
          skippedTooLarge.push(attachmentBadgeLabel(file.displayPath, maxFileBytes))
          continue
        }

        const entry = state.files[file.displayPath]
          || Object.values(state.files).find(e => e.identityKey === file.identityKey)
        const dirty = !entry
          || entry.status === 'dirty'
          || entry.status === 'conflict'
          || !entry.localHash
          || normalizeContentHash(entry.localHash) !== normalizeContentHash(file.hash)
          || entry.remoteRev == null

        if (!dirty && remoteIdentity.has(file.identityKey)) continue
        if (!dirty) continue
        dirtyItems.push({ file, entry })
      }

      let noteLimitErrorMessage: string | null = null

      const pushSingleItem = async ({ file, entry }: DirtyPushItem): Promise<'ok' | 'quota'> => {
        try {
          state.files[file.displayPath] = await pushOne(vaultId, file, entry)
          markPushRetryResolved(file.displayPath)
          return 'ok'
        } catch (err) {
          if (err instanceof VaultSyncApiError && err.isQuota) {
            if (err.businessCode === VaultErrorCode.QUOTA_NOTES_EXCEEDED) {
              noteLimitErrorMessage = err.message || noteLimitMessage()
              return 'ok'
            }
            overQuota = true
            setStatus('over-quota', err.message || overQuotaPushMessage(), err.businessCode)
            return 'quota'
          }
          if (err instanceof VaultSyncApiError && err.isTooLarge) {
            skippedTooLarge.push(attachmentBadgeLabel(file.displayPath, maxFileBytes))
            return 'ok'
          }
          if (err instanceof VaultSyncApiError && err.isConflict) {
            await resolvePushConflict(vaultId, file, entry, err, state, occupied, replicaId)
            return 'ok'
          }
          if (err instanceof VaultSyncApiError && err.isRetryable) {
            await enqueueTransientFailure(err, 'push', file.displayPath)
            return 'ok'
          }
          // Unknown / network — queue and continue other files
          await enqueueTransientFailure(err, 'push', file.displayPath)
          return 'ok'
        }
      }

      const MAX_BATCH_FILES = 20
      const MAX_BATCH_BYTES = 2 * 1024 * 1024
      let idx = 0
      while (idx < dirtyItems.length) {
        if (overQuota) {
          setStatus('over-quota', overQuotaPushMessage(), 'vault.quota.exceeded')
          break
        }

        const current = dirtyItems[idx]
        if (current.file.kind === 'asset' || typeof api.putBatch !== 'function') {
          const outcome = await pushSingleItem(current)
          if (outcome === 'quota') break
          idx++
          continue
        }

        const batch: DirtyPushItem[] = []
        let batchBytes = 0
        while (idx + batch.length < dirtyItems.length && batch.length < MAX_BATCH_FILES) {
          const next = dirtyItems[idx + batch.length]
          if (next.file.kind === 'asset') break
          if (batch.length > 0 && batchBytes + next.file.size > MAX_BATCH_BYTES) break
          batch.push(next)
          batchBytes += next.file.size
        }

        if (batch.length < 2) {
          const outcome = await pushSingleItem(batch[0])
          if (outcome === 'quota') break
          idx += batch.length
          continue
        }

        let batchHandled = false
        try {
          const metas = await api.putBatch(
            vaultId,
            batch.map(({ file, entry }) => ({
              path: file.displayPath,
              fileId: entry?.fileId,
              baseRev: entry?.remoteRev ?? 0,
              hash: file.hash,
              type: file.kind,
              body: file.content,
            })),
          )
          if (Array.isArray(metas) && metas.length === batch.length) {
            for (let i = 0; i < batch.length; i++) {
              const { file } = batch[i]
              const meta = metas[i]
              state.files[file.displayPath] = {
                fileId: meta.fileId,
                identityKey: file.identityKey,
                localHash: normalizeContentHash(meta.contentHash),
                remoteRev: meta.remoteRev,
                status: 'clean',
                size: meta.size,
                mtimeMs: file.mtimeMs,
              }
              markPushRetryResolved(file.displayPath)
            }
            batchHandled = true
          }
        } catch (err) {
          if (err instanceof VaultSyncApiError && err.isQuota && err.businessCode !== VaultErrorCode.QUOTA_NOTES_EXCEEDED) {
            overQuota = true
            setStatus('over-quota', err.message || overQuotaPushMessage(), err.businessCode)
            break
          }
          // Fall back to per-file pushOne so conflicts, oversized items, note-limit splits, or unmocked batch endpoints degrade cleanly.
        }

        if (!batchHandled) {
          for (const item of batch) {
            if (overQuota) {
              setStatus('over-quota', overQuotaPushMessage(), 'vault.quota.exceeded')
              break
            }
            const outcome = await pushSingleItem(item)
            if (outcome === 'quota') break
          }
          if (overQuota) break
        }

        idx += batch.length
      }

      await writeSyncState(state)
      pruneResolvedRetryItems(state, localFiles)
      await persistRetryQueue()

      if (conflictPaths.length) {
        setStatus('conflict', `同步完成，有 ${conflictPaths.length} 个冲突副本`, 'vault.conflict.rev')
      } else if (noteLimitErrorMessage && !overQuota) {
        setStatus('over-quota', noteLimitErrorMessage, VaultErrorCode.QUOTA_NOTES_EXCEEDED)
      } else if (skippedTooLarge.length && !overQuota) {
        setStatus('idle', `同步完成（${skippedTooLarge.length} 个附件超限已跳过）`)
      } else if (retryQueue.pendingCount() > 0 && !overQuota) {
        setStatus('retrying', `部分失败，已入重试队列（${retryQueue.pendingCount()}）`)
      } else if (retryQueue.deadItems().length > 0 && !overQuota) {
        const dead = retryQueue.deadItems()
        setStatus(
          'error',
          dead[0]?.lastError || `部分文件同步失败（${dead.length}）`,
          dead[0]?.lastErrorCode ?? null,
        )
      } else if (!overQuota) {
        setStatus('idle', '同步完成')
      }
      return getStatusSnapshot(config)
    } catch (err) {
      const code = err instanceof VaultSyncApiError ? err.businessCode : null
      const msg = err instanceof Error ? err.message : String(err)
      const retryable = err instanceof VaultSyncApiError
        ? err.isRetryable || err.httpStatus === 0
        : err instanceof DownloadError
          ? err.retryable
          : true
      if (retryable) {
        await enqueueTransientFailure(err, 'cycle')
        setStatus(isOnline() ? 'retrying' : 'offline', msg, code)
      } else {
        setStatus('error', msg, code)
      }
      return getStatusSnapshot()
    } finally {
      syncInFlight = false
    }
  }

  async function flushRetryQueue(): Promise<SyncEngineStatus> {
    await hydrateRetryQueue()
    if (!isOnline()) {
      setStatus('offline', '网络不可用，等待重连后重试', null)
      return getStatusSnapshot()
    }
    const ready = retryQueue.ready()
    if (ready.length === 0 && retryQueue.pendingCount() === 0) {
      return pushPull()
    }
    setStatus('retrying', `重试队列 ${ready.length || retryQueue.pendingCount()} 项…`)
    // Run the cycle first; only clear ready items on success so exponential backoff
    // and maxAttempts are preserved across consecutive failures.
    const snap = await pushPull()
    if (snap.status === 'idle' || snap.status === 'conflict') {
      for (const item of ready) {
        retryQueue.markSuccess(item.id)
      }
      await persistRetryQueue()
    } else if (ready.length > 0) {
      for (const item of ready) {
        retryQueue.markFailure(item.id, snap.message || '重试失败')
      }
      await persistRetryQueue()
    }
    return snap
  }

  function startBackgroundSync(): () => void {
    stopBackgroundSync()
    if (backgroundIntervalMs <= 0) return () => {}
    bgTimer = setInterval(() => {
      if (!isOnline()) return
      if (syncInFlight) return
      const auth = deps.getAuth()
      if (!auth.token) return
      void (async () => {
        await hydrateRetryQueue()
        // Only items whose backoff elapsed may drive the timer; dead items are
        // listed in the UI but must not make the engine retry on their own.
        if (retryQueue.ready().length > 0) {
          await flushRetryQueue()
        } else {
          // Idle opportunistic sync when already bound.
          try {
            const config = await readVaultJson()
            if (config.binding.cloudVaultId) await pushPull()
          } catch {
            /* ignore idle failures */
          }
        }
      })()
    }, backgroundIntervalMs)
    return stopBackgroundSync
  }

  function stopBackgroundSync(): void {
    if (bgTimer) {
      clearInterval(bgTimer)
      bgTimer = null
    }
  }

  /** Read-only: how this note would be hashed and sent right now. */
  async function describeFileHash(relativePath: string) {
    return describeHash(deps.rootPath, relativePath, fs)
  }

  async function listReplicas(): Promise<VaultReplicaInfo[]> {
    const config = await readVaultJson()
    const vaultId = config.binding.cloudVaultId
    if (!vaultId) return []
    return api.listReplicas(vaultId)
  }

  async function kickReplica(replicaId: string): Promise<void> {
    const config = await readVaultJson()
    const vaultId = config.binding.cloudVaultId
    if (!vaultId) throw new VaultSyncApiError('尚未绑定云端库', 404, 'vault.not.found')
    await api.kickReplica(vaultId, replicaId)
  }

  async function listFileVersions(path: string): Promise<VaultFileVersion[]> {
    const config = await readVaultJson()
    const vaultId = config.binding.cloudVaultId
    if (!vaultId) return []
    return api.listVersions(vaultId, path)
  }

  async function getFileVersionContent(path: string, rev: number): Promise<VaultFileContent | null> {
    const config = await readVaultJson()
    const vaultId = config.binding.cloudVaultId
    if (!vaultId) return null
    return api.getContent(vaultId, path, rev)
  }

  async function unbindLocal(): Promise<SyncEngineStatus> {
    await hydrateRetryQueue()
    const config = await readVaultJson()
    config.binding.cloudVaultId = null
    config.binding.lastCursor = null
    await writeVaultJson(config)
    await writeSyncState({ schemaVersion: SYNC_STATE_SCHEMA_VERSION, files: {} })
    retryQueue.load(null)
    await persistRetryQueue()
    overQuota = false
    conflictPaths = []
    skippedTooLarge = []
    setStatus('idle', '已解除云端绑定', null)
    return getStatusSnapshot(config)
  }

  function getStatusSnapshot(config?: VaultJson): SyncEngineStatus {
    if (config) syncBindingCache(config)
    return {
      status,
      message,
      lastCursor: knownLastCursor,
      cloudVaultId: knownCloudVaultId,
      overQuota,
      lastErrorCode,
      conflictPaths: [...conflictPaths],
      skippedTooLarge: [...skippedTooLarge],
      retryQueueSize: retryQueue.size(),
      online: isOnline(),
    }
  }

  return {
    bind,
    unbindLocal,
    pushPull,
    flushRetryQueue,
    startBackgroundSync,
    stopBackgroundSync,
    refreshQuota,
    listVaults: () => api.listVaults(),
    listSyncableFiles,
    listReplicas,
    kickReplica,
    describeFileHash,
    listFileVersions,
    getFileVersionContent,
    getRetryQueue: () => retryQueue.list(),
    getStatus: () => getStatusSnapshot(),
    subscribe(listener: (s: SyncEngineStatus) => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}

export type SyncEngine = ReturnType<typeof createSyncEngine>
