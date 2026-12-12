/**
 * 套餐售卖形态 B：一账号、双配额字段（cloud_* / vault_sync_*）。
 */

export interface CloudQuotaBucket {
  limited: boolean
  expired: boolean
  usedBytes: number
  quotaBytes: number
  planName?: string | null
  expireAt?: string | null
}

export interface VaultSyncQuotaBucket {
  /** false 表示后端尚未下发 Vault 同步额度。 */
  available: boolean
  /** false 表示无配额限制（例如管理端添加的用户）。 */
  limited: boolean
  usedBytes: number
  quotaBytes: number
  vaultLimit: number
  vaultUsed: number
  noteLimit: number
  noteUsed: number
  replicaLimit: number
  replicaUsed: number
  planName?: string | null
  overQuota?: boolean
  maxFileBytes?: number
}

export interface AccountPlan {
  shape: 'B'
  cloud: CloudQuotaBucket | null
  vaultSync: VaultSyncQuotaBucket
}

export function emptyVaultSyncQuota(): VaultSyncQuotaBucket {
  return {
    available: false,
    limited: true,
    usedBytes: 0,
    quotaBytes: 0,
    vaultLimit: 0,
    vaultUsed: 0,
    noteLimit: 0,
    noteUsed: 0,
    replicaLimit: 0,
    replicaUsed: 0,
    planName: null,
    overQuota: false,
  }
}

export function mapVaultQuota(raw: {
  available?: boolean
  limited?: boolean
  usedBytes?: number
  quotaBytes?: number
  vaultLimit?: number
  vaultUsed?: number
  noteLimit?: number
  noteUsed?: number
  replicaLimit?: number
  replicaUsed?: number
  planName?: string | null
  overQuota?: boolean
  maxFileBytes?: number
} | null | undefined): VaultSyncQuotaBucket {
  if (!raw) return emptyVaultSyncQuota()
  const quotaBytes = raw.quotaBytes ?? 0
  const vaultLimit = raw.vaultLimit ?? 0
  const noteLimit = raw.noteLimit ?? 0
  const maxFileBytes = raw.maxFileBytes
  const limited = raw.limited !== undefined
    ? Boolean(raw.limited)
    : (quotaBytes > 0 || vaultLimit > 0 || noteLimit > 0 || (maxFileBytes ?? 0) > 0)
  return {
    available: raw.available !== false,
    limited,
    usedBytes: raw.usedBytes ?? 0,
    quotaBytes,
    vaultLimit,
    vaultUsed: raw.vaultUsed ?? 0,
    noteLimit,
    noteUsed: raw.noteUsed ?? 0,
    replicaLimit: raw.replicaLimit ?? 0,
    replicaUsed: raw.replicaUsed ?? 0,
    planName: raw.planName ?? null,
    overQuota: Boolean(raw.overQuota),
    maxFileBytes,
  }
}

export function mapCloudQuotaToPlan(
  cloud: {
    limited: boolean
    expired: boolean
    usedBytes: number
    quotaBytes: number
    expireAt?: string | null
    planName?: string | null
  } | null,
  vaultSync?: VaultSyncQuotaBucket | null,
): AccountPlan {
  return {
    shape: 'B',
    cloud: cloud
      ? {
          limited: cloud.limited,
          expired: cloud.expired,
          usedBytes: cloud.usedBytes,
          quotaBytes: cloud.quotaBytes,
          planName: cloud.planName ?? null,
          expireAt: cloud.expireAt ?? null,
        }
      : null,
    vaultSync: vaultSync ?? emptyVaultSyncQuota(),
  }
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let i = 0
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024
    i += 1
  }
  return `${value < 10 && i > 0 ? value.toFixed(1) : Math.round(value)} ${units[i]}`
}
