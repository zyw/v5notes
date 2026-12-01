import { describe, expect, it, vi } from 'vitest'
import type { OpenedVault } from '../vault/types'
import { VaultSyncApiError } from './api'
import { pullCloudVault } from './cloudPull'
import type { SyncEngineStatus } from './types'

function makeOpenedVault(rootPath = '/tmp/vaults/测试4', replicaId = 'rep-1'): OpenedVault {
  return {
    rootPath,
    name: '测试4',
    config: {
      schemaVersion: 1,
      localVaultId: 'local-1',
      name: '测试4',
      createdAt: '2026-12-01T00:00:00Z',
      binding: {
        server: null,
        cloudVaultId: null,
        replicaId,
        lastCursor: null,
      },
    },
  }
}

function makeStatus(overrides: Partial<SyncEngineStatus> = {}): SyncEngineStatus {
  return {
    status: 'idle',
    message: '同步完成',
    lastCursor: '42',
    cloudVaultId: 'cloud-4',
    overQuota: false,
    lastErrorCode: null,
    conflictPaths: [],
    skippedTooLarge: [],
    retryQueueSize: 0,
    online: true,
    ...overrides,
  }
}

describe('pullCloudVault', () => {
  it('discards created local vault when bind hits replica quota limit and allows retry', async () => {
    const existingRoots = new Set<string>()
    const createVault = vi.fn(async (parentDir: string, name: string) => {
      const rootPath = `${parentDir}/${name}`
      if (existingRoots.has(rootPath)) {
        throw new Error(`目标已存在 Vault: ${rootPath}`)
      }
      existingRoots.add(rootPath)
      return makeOpenedVault(rootPath, 'rep-1')
    })
    const registerVault = vi.fn()
    const discardVault = vi.fn(async (rootPath: string) => {
      existingRoots.delete(rootPath)
    })
    const kickReplica = vi.fn(async () => undefined)
    const bind = vi
      .fn()
      .mockRejectedValueOnce(
        new VaultSyncApiError(
          '同步副本数已达上限，请停止旧副本的同步或升级套餐',
          403,
          'vault.quota.devices-exceeded',
        ),
      )
      .mockResolvedValueOnce({ mode: 'pull-cloud' as const, localFileCount: 0, cloudHasContent: true })
    const pushPull = vi.fn(async () => makeStatus())

    await expect(
      pullCloudVault({
        parentDir: '/tmp/vaults',
        cloudVault: { vaultId: 'cloud-4', name: '测试4' },
        server: 'https://notes.example.com',
        createVault,
        registerVault,
        discardVault,
        createEngine: () => ({ bind, pushPull, kickReplica }),
      }),
    ).rejects.toThrow('同步副本数已达上限，请停止旧副本的同步或升级套餐')

    expect(discardVault).toHaveBeenCalledWith('/tmp/vaults/测试4')
    expect(kickReplica).not.toHaveBeenCalled()
    expect(registerVault).not.toHaveBeenCalled()
    expect(existingRoots.has('/tmp/vaults/测试4')).toBe(false)

    // Retrying after freeing a replica slot succeeds without "目标已存在 Vault".
    const result = await pullCloudVault({
      parentDir: '/tmp/vaults',
      cloudVault: { vaultId: 'cloud-4', name: '测试4' },
      server: 'https://notes.example.com',
      createVault,
      registerVault,
      discardVault,
      createEngine: () => ({ bind, pushPull, kickReplica }),
    })

    expect(result.config.binding.cloudVaultId).toBe('cloud-4')
    expect(result.config.binding.lastCursor).toBe('42')
    expect(registerVault).toHaveBeenCalledTimes(1)
  })

  it('kicks replica and discards local vault when pushPull returns error or over-quota', async () => {
    const createVault = vi.fn(async () => makeOpenedVault('/tmp/vaults/测试4', 'rep-abc'))
    const registerVault = vi.fn()
    const discardVault = vi.fn(async () => undefined)
    const kickReplica = vi.fn(async () => undefined)
    const bind = vi.fn(async () => ({ mode: 'pull-cloud' as const, localFileCount: 0, cloudHasContent: true }))
    const pushPull = vi.fn(async () => makeStatus({ status: 'error', message: '拉取失败' }))

    await expect(
      pullCloudVault({
        parentDir: '/tmp/vaults',
        cloudVault: { vaultId: 'cloud-4', name: '测试4' },
        server: 'https://notes.example.com',
        createVault,
        registerVault,
        discardVault,
        createEngine: () => ({ bind, pushPull, kickReplica }),
      }),
    ).rejects.toThrow('拉取失败')

    expect(kickReplica).toHaveBeenCalledWith('rep-abc')
    expect(discardVault).toHaveBeenCalledWith('/tmp/vaults/测试4')
    expect(registerVault).not.toHaveBeenCalled()
  })

  it('kicks replica and discards local vault when pushPull throws', async () => {
    const createVault = vi.fn(async () => makeOpenedVault('/tmp/vaults/测试4', 'rep-xyz'))
    const registerVault = vi.fn()
    const discardVault = vi.fn(async () => undefined)
    const kickReplica = vi.fn(async () => undefined)
    const bind = vi.fn(async () => ({ mode: 'pull-cloud' as const, localFileCount: 0, cloudHasContent: true }))
    const pushPull = vi.fn(async () => {
      throw new Error('网络中断')
    })

    await expect(
      pullCloudVault({
        parentDir: '/tmp/vaults',
        cloudVault: { vaultId: 'cloud-4', name: '测试4' },
        server: 'https://notes.example.com',
        createVault,
        registerVault,
        discardVault,
        createEngine: () => ({ bind, pushPull, kickReplica }),
      }),
    ).rejects.toThrow('网络中断')

    expect(kickReplica).toHaveBeenCalledWith('rep-xyz')
    expect(discardVault).toHaveBeenCalledWith('/tmp/vaults/测试4')
    expect(registerVault).not.toHaveBeenCalled()
  })

  it('does not discard target directory when createVault itself fails', async () => {
    const createVault = vi.fn(async () => {
      throw new Error('目标已存在 Vault: /tmp/vaults/测试4')
    })
    const registerVault = vi.fn()
    const discardVault = vi.fn(async () => undefined)
    const kickReplica = vi.fn(async () => undefined)
    const bind = vi.fn()
    const pushPull = vi.fn()

    await expect(
      pullCloudVault({
        parentDir: '/tmp/vaults',
        cloudVault: { vaultId: 'cloud-4', name: '测试4' },
        server: 'https://notes.example.com',
        createVault,
        registerVault,
        discardVault,
        createEngine: () => ({ bind, pushPull, kickReplica }),
      }),
    ).rejects.toThrow('目标已存在 Vault')

    expect(discardVault).not.toHaveBeenCalled()
    expect(kickReplica).not.toHaveBeenCalled()
    expect(registerVault).not.toHaveBeenCalled()
  })

  it('registers vault with cloudVaultId and lastCursor on success', async () => {
    const progressCalls: Array<[number, string]> = []
    const createVault = vi.fn(async () => makeOpenedVault('/tmp/vaults/测试4', 'rep-1'))
    const registerVault = vi.fn()
    const discardVault = vi.fn(async () => undefined)
    const kickReplica = vi.fn(async () => undefined)
    const bind = vi.fn(async () => ({ mode: 'pull-cloud' as const, localFileCount: 0, cloudHasContent: true }))
    const pushPull = vi.fn(async () => makeStatus({ lastCursor: '99' }))

    const opened = await pullCloudVault({
      parentDir: '/tmp/vaults',
      cloudVault: { vaultId: 'cloud-4', name: '测试4' },
      server: 'https://notes.example.com',
      createVault,
      registerVault,
      discardVault,
      createEngine: () => ({ bind, pushPull, kickReplica }),
      onProgress: (p, text) => progressCalls.push([p, text]),
    })

    expect(opened.config.binding).toMatchObject({
      server: 'https://notes.example.com',
      cloudVaultId: 'cloud-4',
      replicaId: 'rep-1',
      lastCursor: '99',
    })
    expect(registerVault).toHaveBeenCalledWith(opened)
    expect(discardVault).not.toHaveBeenCalled()
    expect(kickReplica).not.toHaveBeenCalled()
    expect(progressCalls.at(-1)?.[0]).toBe(100)
  })
})
