import { resolveCloudVaultColor, resolveVaultColor } from '../appearance/vaultColors'
import type { VaultSpaceSummary } from '../sync'
import type { VaultShareItem } from './api'
import { computeLocalVaultKey, isShareExpired } from './usePublish'

export interface ShareVaultEntry {
  rootPath: string
  name: string
}

export type ShareFilterStatus = 'all' | 'active' | 'protected' | 'expired'

export interface ShareStatusCounts {
  all: number
  active: number
  protected: number
  expired: number
}

export interface ShareVaultGroup {
  groupKey: string
  vaultName: string
  rootPath: string | null
  missingLocal: boolean
  isCurrent: boolean
  color: string
  originNote: string | null
  shares: VaultShareItem[]
}

export interface GroupSharesOptions {
  registryEntries: readonly ShareVaultEntry[]
  cloudVaults?: readonly VaultSpaceSummary[]
  localCloudMap?: ReadonlyMap<string, string>
  missingPaths?: ReadonlySet<string>
  activeRootPath?: string | null
}

export function filterShares(
  shares: readonly VaultShareItem[],
  query: string,
  status: ShareFilterStatus,
): VaultShareItem[] {
  const q = query.trim().toLowerCase()
  return shares.filter((item) => {
    const expired = isShareExpired(item)
    if (status === 'active' && expired) return false
    if (status === 'protected' && !item.hasPassword) return false
    if (status === 'expired' && !expired) return false
    if (q) {
      const inTitle = (item.title || '').toLowerCase().includes(q)
      const inPath = (item.sourcePath || '').toLowerCase().includes(q)
      const inVault = (item.vaultName || '').toLowerCase().includes(q)
      if (!inTitle && !inPath && !inVault) return false
    }
    return true
  })
}

export function countShareStatuses(shares: readonly VaultShareItem[]): ShareStatusCounts {
  let active = 0
  let protectedCount = 0
  let expired = 0
  for (const item of shares) {
    if (isShareExpired(item)) {
      expired += 1
    } else {
      active += 1
    }
    if (item.hasPassword) {
      protectedCount += 1
    }
  }
  return {
    all: shares.length,
    active,
    protected: protectedCount,
    expired,
  }
}

export function groupSharesByVault(
  shares: readonly VaultShareItem[],
  options: GroupSharesOptions,
): ShareVaultGroup[] {
  const entryByRoot = new Map<string, ShareVaultEntry>()
  const entryByKey = new Map<string, ShareVaultEntry>()
  for (const entry of options.registryEntries) {
    entryByRoot.set(entry.rootPath, entry)
    const key = computeLocalVaultKey(entry.rootPath)
    if (key) entryByKey.set(key, entry)
  }

  const cloudById = new Map<string, VaultSpaceSummary>()
  for (const cv of options.cloudVaults ?? []) {
    cloudById.set(cv.vaultId, cv)
  }

  const groups = new Map<string, ShareVaultGroup>()

  for (const item of shares) {
    const cloudMappedRoot = item.vaultId ? options.localCloudMap?.get(item.vaultId) : undefined
    const localEntry =
      (cloudMappedRoot ? entryByRoot.get(cloudMappedRoot) : undefined) ??
      entryByKey.get(item.localVaultKey)
    const cloudVault = item.vaultId ? cloudById.get(item.vaultId) : undefined

    const groupKey = item.vaultId
      ? `cloud:${item.vaultId}`
      : localEntry
        ? `local:${computeLocalVaultKey(localEntry.rootPath)}`
        : `local:${item.localVaultKey}`

    let group = groups.get(groupKey)
    if (!group) {
      const isMissingOnDisk = localEntry ? Boolean(options.missingPaths?.has(localEntry.rootPath)) : true
      let vaultName = item.vaultName?.trim() || '未识别的库'
      let rootPath: string | null = null
      let missingLocal = true
      let originNote: string | null = '其他设备或路径已变更'
      let color = '#7b8781'

      if (localEntry && !isMissingOnDisk) {
        vaultName = localEntry.name
        rootPath = localEntry.rootPath
        missingLocal = false
        originNote = null
        color = resolveVaultColor(localEntry.rootPath).color
      } else if (localEntry && isMissingOnDisk) {
        vaultName = localEntry.name
        rootPath = null
        missingLocal = true
        originNote = '本地路径不存在'
        color = resolveVaultColor(localEntry.rootPath).color
      } else if (cloudVault) {
        vaultName = cloudVault.name
        rootPath = null
        missingLocal = true
        originNote = '云端库（未在本机打开）'
        color = resolveCloudVaultColor(cloudVault.vaultId)
      }

      group = {
        groupKey,
        vaultName,
        rootPath,
        missingLocal,
        isCurrent: Boolean(rootPath && options.activeRootPath && rootPath === options.activeRootPath),
        color,
        originNote,
        shares: [],
      }
      groups.set(groupKey, group)
    }

    if (!group.vaultName || group.vaultName === '未识别的库') {
      const candidate = item.vaultName?.trim()
      if (candidate) group.vaultName = candidate
    }
    group.shares.push(item)
  }

  const latestTs = (group: ShareVaultGroup): number => {
    let max = 0
    for (const item of group.shares) {
      const ts = Date.parse(item.lastSyncedAt || '')
      if (Number.isFinite(ts) && ts > max) max = ts
    }
    return max
  }

  return Array.from(groups.values()).sort((a, b) => {
    if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1
    if (a.missingLocal !== b.missingLocal) return a.missingLocal ? 1 : -1
    return latestTs(b) - latestTs(a)
  })
}

export function filterSharesForVault(
  shares: readonly VaultShareItem[],
  localVaultKey: string,
  cloudVaultId?: string | null,
): VaultShareItem[] {
  if (!localVaultKey && !cloudVaultId) return []
  return shares.filter((item) => {
    if (localVaultKey && item.localVaultKey === localVaultKey) return true
    if (cloudVaultId && item.vaultId && item.vaultId === cloudVaultId) return true
    return false
  })
}

export function countActiveSharesByRootPath(
  shares: readonly VaultShareItem[],
  registryEntries: readonly ShareVaultEntry[],
  localCloudMap?: ReadonlyMap<string, string>,
): Map<string, number> {
  const rootByKey = new Map<string, string>()
  for (const entry of registryEntries) {
    const key = computeLocalVaultKey(entry.rootPath)
    if (key) rootByKey.set(key, entry.rootPath)
  }
  const counts = new Map<string, number>()
  for (const item of shares) {
    if (isShareExpired(item)) continue
    const root =
      (item.vaultId ? localCloudMap?.get(item.vaultId) : undefined) ??
      rootByKey.get(item.localVaultKey)
    if (!root) continue
    counts.set(root, (counts.get(root) ?? 0) + 1)
  }
  return counts
}
