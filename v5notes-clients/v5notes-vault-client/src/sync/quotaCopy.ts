/**
 * Quota / plan copy that keeps Cloud vs Vault buckets distinct (Phase 5).
 */

import { formatBytes } from '../account/quota'
import type { NumericByteSize } from './api'
import type { VaultQuota } from './types'
import { VaultQuotaRules } from './limits'
import { toNumericBytes } from './api'

export function cloudQuotaHelp(): string {
  return 'Cloud 笔记额度仅用于云端目录树客户端（v5notes-client2），与本机 Vault 库无关。'
}

export function vaultSyncQuotaHelp(): string {
  return 'Vault 同步额度仅统计云端库数、笔记数量、同步总容量与单文件上限；本地编辑不消耗、也不受此额度阻断。'
}

export function formatVaultQuotaLine(quota: {
  limited?: boolean
  usedBytes: NumericByteSize
  quotaBytes: NumericByteSize
  vaultUsed?: number
  vaultLimit?: number
  noteUsed?: number
  noteLimit?: number
  overQuota?: boolean
  maxFileBytes?: NumericByteSize
}): string {
  const quotaBytes = toNumericBytes(quota.quotaBytes)
  const capacity = quotaBytes > 0
    ? `${formatBytes(toNumericBytes(quota.usedBytes))} / ${formatBytes(quotaBytes)}`
    : `${formatBytes(toNumericBytes(quota.usedBytes))} / 不限`
  const vaultUsed = quota.vaultUsed ?? 0
  const vaultLimit = quota.vaultLimit ?? 0
  const vaults = vaultLimit > 0
    ? `云端库 ${vaultUsed}/${vaultLimit}`
    : `云端库 ${vaultUsed}`
  const noteUsed = quota.noteUsed ?? 0
  const noteLimit = quota.noteLimit ?? 0
  const notes = noteLimit > 0
    ? `笔记 ${noteUsed}/${noteLimit}`
    : `笔记 ${noteUsed}`
  const rawMaxFile = toNumericBytes(quota.maxFileBytes)
  const maxFileText = quota.limited === false && rawMaxFile <= 0
    ? '单文件不限'
    : `单文件上限 ${formatBytes(rawMaxFile || VaultQuotaRules.DEFAULT_MAX_FILE_BYTES)}`
  const over = quota.overQuota ? ' · 已超额（push 拒绝，pull 只读，本地可继续编辑）' : ''
  return `${capacity} · ${vaults} · ${notes} · ${maxFileText}${over}`
}

export function overQuotaPushMessage(): string {
  return 'Vault 同步容量已超额：已跳过 push；仍可 pull 与本地编辑。可删除云端文件或升级套餐。'
}

export function vaultLimitMessage(): string {
  return '云端库数已达上限。可绑定已有云端库、删除闲置云端库或升级套餐。'
}

export function noteLimitMessage(): string {
  return '笔记数量已达上限。可删除闲置笔记或升级套餐，已有笔记的编辑与 pull 不受影响。'
}

export function summarizeQuotaForStatus(quota: VaultQuota | null | undefined): string | null {
  if (!quota?.available) return null
  return formatVaultQuotaLine(quota)
}
