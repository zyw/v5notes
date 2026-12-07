import { describe, expect, it, vi } from 'vitest'
import type { AccountState } from '../account'
import { findUnsyncedCloudVaults, listCloudVaults, pruneLocalCloudMap } from './cloudVaults'
import type { VaultSpaceSummary } from './types'

const SAMPLE_CLOUD: VaultSpaceSummary[] = [
  { vaultId: '2124471526135001090', name: '研究库', usedBytes: 2048, empty: false },
  { vaultId: '2124471526135001098', name: '读书笔记', usedBytes: 5120, empty: false },
  { vaultId: '2124471526135001105', name: '灵感碎片', usedBytes: 0, empty: true },
]

describe('findUnsyncedCloudVaults', () => {
  it('excludes cloud vaults already mapped to a local root', () => {
    const localMap = new Map([['2124471526135001090', '/Users/test/research']])
    const unsynced = findUnsyncedCloudVaults(SAMPLE_CLOUD, localMap)
    expect(unsynced.map(v => v.vaultId)).toEqual([
      '2124471526135001098',
      '2124471526135001105',
    ])
  })

  it('filters by query case-insensitively on vault name', () => {
    const localMap = new Map<string, string>()
    const hits = findUnsyncedCloudVaults(SAMPLE_CLOUD, localMap, '读书')
    expect(hits.map(v => v.name)).toEqual(['读书笔记'])
  })
})

describe('pruneLocalCloudMap', () => {
  it('removes mappings whose local root was unregistered', () => {
    const localMap = new Map([
      ['2124471526135001090', '/Users/test/research'],
      ['2124471526135001098', '/Users/test/reading'],
    ])
    const pruned = pruneLocalCloudMap(localMap, ['/Users/test/reading'])
    expect(pruned).not.toBe(localMap)
    expect([...pruned.entries()]).toEqual([['2124471526135001098', '/Users/test/reading']])
  })

  it('clears all mappings when every local vault has been removed', () => {
    const localMap = new Map([
      ['2124471526135001090', '/Users/test/research'],
      ['2124471526135001098', '/Users/test/reading'],
    ])
    const pruned = pruneLocalCloudMap(localMap, [])
    expect(pruned.size).toBe(0)
    expect(findUnsyncedCloudVaults(SAMPLE_CLOUD, pruned).map(v => v.vaultId)).toEqual(
      SAMPLE_CLOUD.map(v => v.vaultId),
    )
  })

  it('returns the same map instance when all mapped roots remain registered', () => {
    const localMap = new Map([['2124471526135001090', '/Users/test/research']])
    const pruned = pruneLocalCloudMap(localMap, ['/Users/test/research', '/Users/test/other'])
    expect(pruned).toBe(localMap)
  })
})

describe('listCloudVaults', () => {
  it('returns empty array when logged out without calling fetch', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const account = {
      loggedIn: { value: false },
      token: { value: '' },
      server: { value: 'https://notes.v5ai.xin' },
      clientId: 'test-client',
      logout: vi.fn(),
    } as unknown as AccountState

    const result = await listCloudVaults(account)
    expect(result).toEqual([])
    expect(fetchSpy).not.toHaveBeenCalled()
    fetchSpy.mockRestore()
  })

  it('fetches /vault/v1/vaults with bearer token and preserves snowflake IDs', async () => {
    const rawBody = JSON.stringify({
      code: 200,
      data: [{ vaultId: '2124471526135001098', name: '读书笔记', usedBytes: 1024, empty: false }],
    })
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(rawBody, { status: 200, headers: { 'Content-Type': 'application/json' } }),
    )
    const account = {
      loggedIn: { value: true },
      token: { value: 'tok-123' },
      server: { value: 'https://notes.v5ai.xin' },
      clientId: 'client-id-1',
      logout: vi.fn(),
    } as unknown as AccountState

    const result = await listCloudVaults(account)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(fetchSpy.mock.calls[0]?.[0]).toBe('https://notes.v5ai.xin/vault/v1/vaults')
    expect(result).toEqual([
      { vaultId: '2124471526135001098', name: '读书笔记', usedBytes: 1024, empty: false },
    ])
    fetchSpy.mockRestore()
  })
})
