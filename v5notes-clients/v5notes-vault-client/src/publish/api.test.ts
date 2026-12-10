import { describe, expect, it, vi } from 'vitest'
import { createPublishApi, PublishApiError, upsertShareWithDirectAssets, type VaultShareItem } from './api'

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

function makeShareItem(overrides: Partial<VaultShareItem> = {}): VaultShareItem {
  return {
    shareId: '9001',
    vaultId: null,
    localVaultKey: 'lv-1',
    sourcePath: 'notes/demo.md',
    title: 'Demo',
    shareToken: 'tok-abc',
    shareUrl: '/s/tok-abc',
    contentHash: 'sha256:' + 'a'.repeat(64),
    sizeBytes: 12,
    hasPassword: false,
    expiresAt: null,
    viewCount: 0,
    createTime: '2026-12-10T01:00:00Z',
    lastSyncedAt: '2026-12-10T01:00:00Z',
    ...overrides,
  }
}

describe('upsertShareWithDirectAssets', () => {
  const sampleAsset = {
    relPath: 'assets/pic.png',
    contentHash: 'sha256:' + 'b'.repeat(64),
    mimeType: 'image/png',
    contentBase64: 'AQIDBA==',
  }

  it('creates a brand-new share without base64, uploads assets directly to OSS, and skips a second upsert', async () => {
    const created = makeShareItem()
    const upsertShare = vi.fn().mockResolvedValue(created)
    const presignPublishAsset = vi.fn().mockResolvedValue({
      mode: 'direct',
      uploadId: 'up-1',
      url: 'https://oss.example/put-1',
      headers: { 'Content-Type': 'image/png' },
      expiresInSeconds: 900,
    })
    const commitPublishAsset = vi.fn().mockResolvedValue({
      relPath: sampleAsset.relPath,
      contentHash: sampleAsset.contentHash,
      mimeType: sampleAsset.mimeType,
      sizeBytes: 4,
      url: 'https://cdn.example/pic.png',
    })
    const putTransport = vi.fn().mockResolvedValue(new Response(null, { status: 200, headers: { ETag: '"etag-1"' } }))
    const onShareCreated = vi.fn()

    const res = await upsertShareWithDirectAssets(
      { upsertShare, presignPublishAsset, commitPublishAsset },
      {
        localVaultKey: 'lv-1',
        sourcePath: 'notes/demo.md',
        title: 'Demo',
        content: '![pic](assets/pic.png)',
        assets: [sampleAsset],
      },
      null,
      onShareCreated,
      putTransport as unknown as typeof fetch,
    )

    expect(res).toBe(created)
    expect(upsertShare).toHaveBeenCalledTimes(1)
    expect(upsertShare.mock.calls[0][0].assets).toBeUndefined()
    expect(onShareCreated).toHaveBeenCalledWith(created)
    expect(presignPublishAsset).toHaveBeenCalledWith(expect.objectContaining({
      ownerType: 'share',
      ownerId: '9001',
      relPath: 'assets/pic.png',
      sizeBytes: 4,
    }))
    expect(putTransport).toHaveBeenCalledTimes(1)
    expect(commitPublishAsset).toHaveBeenCalledWith({ uploadId: 'up-1', etag: 'etag-1' })
  })

  it('falls back to a follow-up upsertShare with passwordAction=keep when server returns proxy mode on first creation', async () => {
    const created = makeShareItem({ hasPassword: true })
    const updated = makeShareItem({ hasPassword: true, lastSyncedAt: '2026-12-10T01:00:05Z' })
    const upsertShare = vi.fn().mockResolvedValueOnce(created).mockResolvedValueOnce(updated)
    const presignPublishAsset = vi.fn().mockResolvedValue({ mode: 'proxy' })
    const commitPublishAsset = vi.fn()

    const res = await upsertShareWithDirectAssets(
      { upsertShare, presignPublishAsset, commitPublishAsset },
      {
        localVaultKey: 'lv-1',
        sourcePath: 'notes/demo.md',
        title: 'Demo',
        content: 'body',
        passwordAction: 'set',
        password: 'secret',
        assets: [sampleAsset],
      },
      null,
    )

    expect(res).toBe(updated)
    expect(upsertShare).toHaveBeenCalledTimes(2)
    expect(upsertShare.mock.calls[0][0]).toMatchObject({ passwordAction: 'set', password: 'secret', assets: undefined })
    expect(upsertShare.mock.calls[1][0]).toMatchObject({
      passwordAction: 'keep',
      password: undefined,
      assets: [sampleAsset],
    })
    expect(commitPublishAsset).not.toHaveBeenCalled()
  })

  it('presigns and strips base64 before upsertShare when existingShareId is known', async () => {
    const updated = makeShareItem({ lastSyncedAt: '2026-12-10T02:00:00Z' })
    const upsertShare = vi.fn().mockResolvedValue(updated)
    const presignPublishAsset = vi.fn().mockResolvedValue({
      mode: 'instant',
      assetId: 'a1',
      sha256: sampleAsset.contentHash,
      sizeBytes: 4,
    })
    const commitPublishAsset = vi.fn()

    const res = await upsertShareWithDirectAssets(
      { upsertShare, presignPublishAsset, commitPublishAsset },
      {
        localVaultKey: 'lv-1',
        sourcePath: 'notes/demo.md',
        title: 'Demo',
        content: 'body',
        assets: [sampleAsset],
      },
      '9001',
    )

    expect(res).toBe(updated)
    expect(presignPublishAsset).toHaveBeenCalledWith(expect.objectContaining({ ownerType: 'share', ownerId: '9001' }))
    expect(upsertShare).toHaveBeenCalledTimes(1)
    expect(upsertShare.mock.calls[0][0].assets).toEqual([
      { relPath: sampleAsset.relPath, contentHash: sampleAsset.contentHash, mimeType: sampleAsset.mimeType },
    ])
  })

  it('issues a reconciling follow-up upsertShare when local cache missed an already-existing server share', async () => {
    const existingOnServer = makeShareItem({
      createTime: '2026-12-09T10:00:00Z',
      lastSyncedAt: '2026-12-10T01:00:00Z',
    })
    const reconciled = makeShareItem({
      createTime: '2026-12-09T10:00:00Z',
      lastSyncedAt: '2026-12-10T01:00:02Z',
    })
    const upsertShare = vi.fn().mockResolvedValueOnce(existingOnServer).mockResolvedValueOnce(reconciled)
    const presignPublishAsset = vi.fn().mockResolvedValue({
      mode: 'instant',
      assetId: 'a1',
      sha256: sampleAsset.contentHash,
      sizeBytes: 4,
    })
    const commitPublishAsset = vi.fn()

    const res = await upsertShareWithDirectAssets(
      { upsertShare, presignPublishAsset, commitPublishAsset },
      {
        localVaultKey: 'lv-1',
        sourcePath: 'notes/demo.md',
        title: 'Demo',
        content: 'body',
        assets: [sampleAsset],
      },
      null,
    )

    expect(res).toBe(reconciled)
    expect(upsertShare).toHaveBeenCalledTimes(2)
    expect(upsertShare.mock.calls[1][0].assets).toEqual([
      { relPath: sampleAsset.relPath, contentHash: sampleAsset.contentHash, mimeType: sampleAsset.mimeType },
    ])
  })
})
