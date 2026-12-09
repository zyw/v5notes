import { describe, expect, it, vi } from 'vitest'
import { createPublishApi, PublishApiError } from './api'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('createPublishApi', () => {
  it('preserves large snowflake IDs as strings and parses features', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response('{"code":200,"data":{"shareId":2124471526135001099,"vaultId":null,"localVaultKey":"lv-1","sourcePath":"a.md","title":"A","shareToken":"tok1","shareUrl":"/s/tok1","contentHash":"sha256:aa","sizeBytes":5,"hasPassword":false,"expiresAt":null,"viewCount":0,"lastSyncedAt":"2026-12-02T00:00:00Z"}}', {
        status: 200,
      }),
    )
    const api = createPublishApi(
      () => ({ server: 'https://api.example.com/', clientId: 'cid', token: 'tok' }),
      () => {},
      fetchMock as unknown as typeof fetch,
    )
    const share = await api.upsertShare({
      localVaultKey: 'lv-1',
      sourcePath: 'a.md',
      title: 'A',
      content: 'hello',
    })
    expect(share.shareId).toBe('2124471526135001099')
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.example.com/vault/v1/shares',
      expect.objectContaining({ method: 'POST' }),
    )
  })

  it('triggers onUnauthorized on 401 and surfaces business errors', async () => {
    const onUnauthorized = vi.fn()
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ code: 401, msg: 'expired' }, 401))
      .mockResolvedValueOnce(jsonResponse({ code: 403, msg: '已关闭', data: { code: 'vault.share.disabled' } }, 403))

    const api = createPublishApi(
      () => ({ server: 'https://api.example.com', clientId: 'cid', token: 'tok' }),
      onUnauthorized,
      fetchMock as unknown as typeof fetch,
    )

    await expect(api.getFeatures()).rejects.toMatchObject({ httpStatus: 401 })
    expect(onUnauthorized).toHaveBeenCalledTimes(1)

    await expect(api.upsertShare({ localVaultKey: 'lv', sourcePath: 'a.md', title: 'A', content: 'x' })).rejects.toEqual(
      new PublishApiError('已关闭', 403, 'vault.share.disabled'),
    )
  })

  it('retries once after silent refresh on HTTP 200 envelope code 401', async () => {
    let token = 'expired-tok'
    const onUnauthorized = vi.fn()
    const refresh = vi.fn(async () => {
      token = 'fresh-tok'
      return true
    })
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ code: 401, msg: '登录已过期', data: null }, 200))
      .mockResolvedValueOnce(jsonResponse({ code: 200, data: { shareEnabled: true, sitePublishEnabled: false } }, 200))

    const api = createPublishApi(
      () => ({ server: 'https://api.example.com', clientId: 'cid', token }),
      onUnauthorized,
      fetchMock as unknown as typeof fetch,
      refresh,
    )

    const features = await api.getFeatures()
    expect(features.shareEnabled).toBe(true)
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(onUnauthorized).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
