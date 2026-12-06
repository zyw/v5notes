import { describe, expect, it } from 'vitest'
import type { VaultShareItem } from './api'
import { computeLocalVaultKey } from './usePublish'
import {
  countActiveSharesByRootPath,
  countShareStatuses,
  filterShares,
  filterSharesForVault,
  groupSharesByVault,
} from './shareGroups'

function makeShare(overrides: Partial<VaultShareItem>): VaultShareItem {
  return {
    shareId: '1',
    vaultId: null,
    localVaultKey: 'lv-default',
    vaultName: null,
    sourcePath: 'notes/a.md',
    title: 'Note A',
    shareToken: 'tok1234567890123',
    shareUrl: '/s/tok1234567890123',
    contentHash: 'sha256:abc',
    sizeBytes: 120,
    hasPassword: false,
    expiresAt: null,
    expired: false,
    viewCount: 3,
    lastSyncedAt: '2026-12-06T10:00:00Z',
    ...overrides,
  }
}

describe('shareGroups', () => {
  it('merges cross-device shares of the same cloud vault and orders current vault first', () => {
    const workRoot = '/Users/me/work-vault'
    const readRoot = '/Users/me/reading-vault'
    const workKey = computeLocalVaultKey(workRoot)
    const readKey = computeLocalVaultKey(readRoot)

    const shares = [
      makeShare({
        shareId: '1',
        vaultId: '9001',
        localVaultKey: 'lv-windows-other-path',
        vaultName: '工作库-Win',
        title: '来自 Windows 的分享',
        lastSyncedAt: '2026-12-06T12:00:00Z',
      }),
      makeShare({
        shareId: '2',
        vaultId: '9001',
        localVaultKey: workKey,
        vaultName: '工作库',
        title: '来自 macOS 的分享',
        lastSyncedAt: '2026-12-06T11:00:00Z',
      }),
      makeShare({
        shareId: '3',
        localVaultKey: readKey,
        vaultName: '读书笔记',
        title: '书摘',
        lastSyncedAt: '2026-12-06T13:00:00Z',
      }),
      makeShare({
        shareId: '4',
        localVaultKey: 'lv-orphan',
        vaultName: '旧电脑库',
        title: '孤儿分享',
        lastSyncedAt: '2026-12-06T14:00:00Z',
      }),
    ]

    const groups = groupSharesByVault(shares, {
      registryEntries: [
        { rootPath: workRoot, name: '工作库', openedAt: '2026-12-06T00:00:00Z' },
        { rootPath: readRoot, name: '读书笔记', openedAt: '2026-12-06T00:00:00Z' },
      ],
      localCloudMap: new Map([['9001', workRoot]]),
      activeRootPath: workRoot,
    })

    expect(groups.map(g => g.vaultName)).toEqual(['工作库', '读书笔记', '旧电脑库'])
    expect(groups[0]!.isCurrent).toBe(true)
    expect(groups[0]!.shares).toHaveLength(2)
    expect(groups[0]!.missingLocal).toBe(false)
    expect(groups[2]!.missingLocal).toBe(true)
    expect(groups[2]!.originNote).toBe('其他设备或路径已变更')
  })

  it('filters and counts active, protected, and expired shares accurately', () => {
    const shares = [
      makeShare({ shareId: '1', title: '公开指南', hasPassword: false, expired: false }),
      makeShare({ shareId: '2', title: '加密文档', hasPassword: true, expired: false }),
      makeShare({ shareId: '3', title: '过期文档', hasPassword: true, expired: true }),
    ]

    expect(countShareStatuses(shares)).toEqual({
      all: 3,
      active: 2,
      protected: 2,
      expired: 1,
    })
    expect(filterShares(shares, '', 'active').map(s => s.shareId)).toEqual(['1', '2'])
    expect(filterShares(shares, '', 'protected').map(s => s.shareId)).toEqual(['2', '3'])
    expect(filterShares(shares, '', 'expired').map(s => s.shareId)).toEqual(['3'])
    expect(filterShares(shares, '加密', 'all').map(s => s.shareId)).toEqual(['2'])
  })

  it('filters shares for a specific vault by localVaultKey or cloudVaultId and counts active per root', () => {
    const rootA = '/tmp/vault-a'
    const keyA = computeLocalVaultKey(rootA)
    const shares = [
      makeShare({ shareId: '1', localVaultKey: keyA, expired: false }),
      makeShare({ shareId: '2', localVaultKey: 'lv-other', vaultId: '777', expired: false }),
      makeShare({ shareId: '3', localVaultKey: keyA, expired: true }),
    ]

    expect(filterSharesForVault(shares, keyA, '777').map(s => s.shareId)).toEqual(['1', '2', '3'])

    const counts = countActiveSharesByRootPath(
      shares,
      [{ rootPath: rootA, name: 'A', openedAt: '2026-12-06T00:00:00Z' }],
      new Map([['777', rootA]]),
    )
    expect(counts.get(rootA)).toBe(2)
  })
})
