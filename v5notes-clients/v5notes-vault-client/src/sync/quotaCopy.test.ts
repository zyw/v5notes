import { describe, expect, it } from 'vitest'
import {
  cloudQuotaHelp,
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
    expect(vaultSyncQuotaHelp()).toContain('本地编辑')
  })

  it('formats vault line with vault count and over-quota policy', () => {
    const line = formatVaultQuotaLine({
      usedBytes: 1024,
      quotaBytes: 2048,
      vaultUsed: 2,
      vaultLimit: 5,
      overQuota: true,
      maxFileBytes: 25 * 1024 * 1024,
    })
    expect(line).toContain('云端库 2/5')
    expect(line).toContain('push 拒绝')
    expect(overQuotaPushMessage()).toContain('pull')
    expect(vaultLimitMessage()).toContain('云端库')
  })

  it('formats unlimited vault count without denominator', () => {
    const line = formatVaultQuotaLine({
      usedBytes: 1024,
      quotaBytes: 2048,
      vaultUsed: 3,
      vaultLimit: 0,
      maxFileBytes: 25 * 1024 * 1024,
    })
    expect(line).toContain('云端库 3')
    expect(line).not.toContain('3/0')
  })
})
