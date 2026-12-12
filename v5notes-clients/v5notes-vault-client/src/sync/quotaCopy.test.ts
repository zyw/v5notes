import { describe, expect, it } from 'vitest'
import {
  cloudQuotaHelp,
  noteLimitMessage,
  vaultLimitMessage,
  formatVaultQuotaLine,
  overQuotaPushMessage,
  vaultSyncQuotaHelp,
} from './quotaCopy'

describe('quota copy', () => {
  it('keeps Cloud and Vault messaging distinct', () => {
    expect(cloudQuotaHelp()).toContain('Cloud')
    expect(cloudQuotaHelp()).toContain('Vault')
    expect(vaultSyncQuotaHelp()).toContain('Vault')
    expect(vaultSyncQuotaHelp()).toContain('笔记数量')
    expect(vaultSyncQuotaHelp()).toContain('本地编辑')
  })

  it('formats vault line with vault count, note count, and over-quota policy', () => {
    const line = formatVaultQuotaLine({
      usedBytes: 1024,
      quotaBytes: 2048,
      vaultUsed: 2,
      vaultLimit: 2,
      noteUsed: 3,
      noteLimit: 5,
      overQuota: true,
      maxFileBytes: 10 * 1024 * 1024,
    })
    expect(line).toContain('云端库 2/2')
    expect(line).toContain('笔记 3/5')
    expect(line).toContain('push 拒绝')
    expect(overQuotaPushMessage()).toContain('pull')
    expect(vaultLimitMessage()).toContain('云端库')
    expect(noteLimitMessage()).toContain('笔记数量')
  })

  it('formats unlimited vault and note counts without denominator', () => {
    const line = formatVaultQuotaLine({
      usedBytes: 1024,
      quotaBytes: 2048,
      vaultUsed: 3,
      vaultLimit: 0,
      noteUsed: 12,
      noteLimit: 0,
      maxFileBytes: 10 * 1024 * 1024,
    })
    expect(line).toContain('云端库 3')
    expect(line).not.toContain('3/0')
    expect(line).toContain('笔记 12')
    expect(line).not.toContain('12/0')
  })

  it('formats unrestricted admin-added account cleanly', () => {
    const line = formatVaultQuotaLine({
      limited: false,
      usedBytes: 4096,
      quotaBytes: 0,
      vaultUsed: 2,
      vaultLimit: 0,
      noteUsed: 20,
      noteLimit: 0,
      maxFileBytes: 0,
    })
    expect(line).toContain('4.0 KB / 不限')
    expect(line).toContain('单文件不限')
    expect(line).not.toContain('0 B')
  })
})
