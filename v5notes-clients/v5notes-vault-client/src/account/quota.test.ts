import { describe, expect, it } from 'vitest'
import { formatBytes, mapCloudQuotaToPlan, mapVaultQuota } from './quota'

describe('account plan shape B', () => {
  it('maps cloud quota and stubs vault_sync when missing', () => {
    const plan = mapCloudQuotaToPlan({
      limited: true,
      expired: false,
      usedBytes: 1024,
      quotaBytes: 2048,
      planName: 'trial',
      expireAt: null,
    })
    expect(plan.shape).toBe('B')
    expect(plan.cloud?.usedBytes).toBe(1024)
    expect(plan.vaultSync.available).toBe(false)
  })

  it('maps /vault/v1/quota into vault_sync bucket', () => {
    const plan = mapCloudQuotaToPlan(null, mapVaultQuota({
      available: true,
      usedBytes: 100,
      quotaBytes: 1024,
      vaultLimit: 2,
      vaultUsed: 1,
      noteLimit: 5,
      noteUsed: 3,
      replicaLimit: 0,
      replicaUsed: 1,
      overQuota: false,
      planName: 'vault-default',
    }))
    expect(plan.vaultSync.available).toBe(true)
    expect(plan.vaultSync.limited).toBe(true)
    expect(plan.vaultSync.vaultLimit).toBe(2)
    expect(plan.vaultSync.vaultUsed).toBe(1)
    expect(plan.vaultSync.noteLimit).toBe(5)
    expect(plan.vaultSync.noteUsed).toBe(3)
    expect(plan.vaultSync.planName).toBe('vault-default')
  })

  it('maps unrestricted admin-added vault quota with limited=false', () => {
    const bucket = mapVaultQuota({
      available: true,
      limited: false,
      usedBytes: 512,
      quotaBytes: 0,
      vaultLimit: 0,
      vaultUsed: 3,
      noteLimit: 0,
      noteUsed: 12,
      replicaLimit: 0,
      replicaUsed: 2,
      overQuota: false,
      maxFileBytes: 0,
      planName: 'vault-unlimited',
    })
    expect(bucket.available).toBe(true)
    expect(bucket.limited).toBe(false)
    expect(bucket.quotaBytes).toBe(0)
    expect(bucket.planName).toBe('vault-unlimited')
  })

  it('formats bytes', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(2048)).toBe('2.0 KB')
  })
})
