import { describe, expect, it, vi } from 'vitest'
import { createVaultSyncApi } from './api'
import { preparePublishAssetsWithPresign } from '../publish/api'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('sync presigned direct upload', () => {
  const baseConfig = () => ({
    server: 'https://api.v5notes.test',
    clientId: 'test-client',
    token: 'tok-1',
  })

  it('returns instant dedup without PUT or proxy upload', async () => {
    const calls: string[] = []
    const transport: typeof fetch = vi.fn(async (input) => {
      const url = String(input)
      calls.push(url)
      if (url.endsWith('/assets/presign-upload')) {
        return jsonResponse({
          code: 200,
          data: {
            mode: 'instant',
            assetId: '5001',
            sha256: `sha256:${'a'.repeat(64)}`,
            sizeBytes: 128,
          },
        })
      }
      throw new Error(`unexpected url: ${url}`)
    })

    const api = createVaultSyncApi(baseConfig, () => {}, transport)
    const res = await api.uploadAssetSmart('99', {
      bytes: new Uint8Array([1, 2, 3]),
      sha256: `sha256:${'a'.repeat(64)}`,
      fileName: 'pic.png',
    })

    expect(res).toEqual({
      assetId: '5001',
      sha256: `sha256:${'a'.repeat(64)}`,
      sizeBytes: 128,
      deduped: true,
    })
    expect(calls).toEqual(['https://api.v5notes.test/vault/v1/vaults/99/assets/presign-upload'])
  })

  it('executes direct PUT without Authorization header and commits metadata', async () => {
    const putHeadersSeen: Record<string, string>[] = []
    const transport: typeof fetch = vi.fn(async (input, init) => {
      const url = String(input)
      if (url.endsWith('/assets/presign-upload')) {
        return jsonResponse({
          code: 200,
          data: {
            mode: 'direct',
            uploadId: 'up-1',
            method: 'PUT',
            url: 'https://oss.v5notes.test/put-obj-1?sig=abc',
            headers: { 'Content-Type': 'image/png' },
            expiresIn: 900,
            storageKey: '1/vault/99/aa/hash',
          },
        })
      }
      if (url.startsWith('https://oss.v5notes.test/put-obj-1')) {
        putHeadersSeen.push((init?.headers as Record<string, string>) || {})
        return new Response(null, { status: 200, headers: { etag: '"etag-ok"' } })
      }
      if (url.endsWith('/assets/commit')) {
        const parsed = JSON.parse(String(init?.body || '{}'))
        expect(parsed.uploadId).toBe('up-1')
        expect(parsed.etag).toBe('etag-ok')
        return jsonResponse({
          code: 200,
          data: {
            assetId: '7001',
            sha256: `sha256:${'b'.repeat(64)}`,
            sizeBytes: 4,
            deduped: false,
          },
        })
      }
      throw new Error(`unexpected url: ${url}`)
    })

    const api = createVaultSyncApi(baseConfig, () => {}, transport)
    const res = await api.uploadAssetSmart('99', {
      bytes: new Uint8Array([10, 20, 30, 40]),
      sha256: `sha256:${'b'.repeat(64)}`,
      mimeType: 'image/png',
      fileName: 'a.png',
    })

    expect(res.assetId).toBe('7001')
    expect(putHeadersSeen).toHaveLength(1)
    expect(putHeadersSeen[0].Authorization).toBeUndefined()
    expect(putHeadersSeen[0]['Content-Type']).toBe('image/png')
  })

  it('re-presigns once when OSS returns 403 on expired PUT URL', async () => {
    let presignCount = 0
    let putCount = 0
    const transport: typeof fetch = vi.fn(async (input) => {
      const url = String(input)
      if (url.endsWith('/assets/presign-upload')) {
        presignCount += 1
        return jsonResponse({
          code: 200,
          data: {
            mode: 'direct',
            uploadId: `up-${presignCount}`,
            method: 'PUT',
            url: `https://oss.v5notes.test/put-${presignCount}`,
            headers: { 'Content-Type': 'application/octet-stream' },
            expiresIn: 900,
          },
        })
      }
      if (url.startsWith('https://oss.v5notes.test/put-')) {
        putCount += 1
        return putCount === 1
          ? new Response(null, { status: 403 })
          : new Response(null, { status: 200, headers: { etag: '"etag-2"' } })
      }
      if (url.endsWith('/assets/commit')) {
        return jsonResponse({
          code: 200,
          data: { assetId: '8002', sha256: `sha256:${'c'.repeat(64)}`, sizeBytes: 2, deduped: false },
        })
      }
      throw new Error(`unexpected url: ${url}`)
    })

    const api = createVaultSyncApi(baseConfig, () => {}, transport)
    const res = await api.uploadAssetSmart('99', {
      bytes: new Uint8Array([7, 8]),
      sha256: `sha256:${'c'.repeat(64)}`,
    })

    expect(presignCount).toBe(2)
    expect(putCount).toBe(2)
    expect(res.assetId).toBe('8002')
  })

  it('falls back to proxy multipart upload when server returns proxy mode or 404', async () => {
    for (const modeOrStatus of ['proxy', 404] as const) {
      let proxyCalled = false
      const transport: typeof fetch = vi.fn(async (input) => {
        const url = String(input)
        if (url.endsWith('/assets/presign-upload')) {
          if (modeOrStatus === 404) {
            return jsonResponse({ code: 404, msg: 'not found', data: null }, 404)
          }
          return jsonResponse({
            code: 200,
            data: { mode: 'proxy', fallbackUrl: '/vault/v1/vaults/99/assets' },
          })
        }
        if (url.endsWith('/assets')) {
          proxyCalled = true
          return jsonResponse({
            code: 200,
            data: { assetId: '9001', sha256: `sha256:${'d'.repeat(64)}`, sizeBytes: 3, deduped: false },
          })
        }
        throw new Error(`unexpected url: ${url}`)
      })

      const api = createVaultSyncApi(baseConfig, () => {}, transport)
      const res = await api.uploadAssetSmart('99', {
        bytes: new Uint8Array([1, 2, 3]),
        sha256: `sha256:${'d'.repeat(64)}`,
      })

      expect(proxyCalled).toBe(true)
      expect(res.assetId).toBe('9001')
    }
  })
})

describe('publish presigned direct upload helper', () => {
  it('strips contentBase64 after direct PUT + commit and preserves base64 on proxy fallback', async () => {
    const presignPublishAsset = vi.fn()
      .mockResolvedValueOnce({
        mode: 'direct',
        uploadId: 'pub-1',
        url: 'https://oss.v5notes.test/pub-put-1',
        headers: { 'Content-Type': 'image/png' },
        expiresIn: 900,
      })
      .mockResolvedValueOnce({
        mode: 'proxy',
      })
    const commitPublishAsset = vi.fn().mockResolvedValue({
      relPath: 'img/a.png',
      contentHash: `sha256:${'e'.repeat(64)}`,
      mimeType: 'image/png',
      sizeBytes: 3,
      url: 'https://cdn.v5notes.test/publish/site/1/ee/hash.png',
    })
    const transport: typeof fetch = vi.fn(async () => new Response(null, { status: 200, headers: { etag: '"e1"' } }))

    const prepared = await preparePublishAssetsWithPresign(
      { presignPublishAsset, commitPublishAsset },
      'site',
      '1',
      [
        {
          relPath: 'img/a.png',
          contentHash: `sha256:${'e'.repeat(64)}`,
          mimeType: 'image/png',
          contentBase64: 'AQID',
        },
        {
          relPath: 'img/b.png',
          contentHash: `sha256:${'f'.repeat(64)}`,
          mimeType: 'image/png',
          contentBase64: 'BAUG',
        },
      ],
      transport,
    )

    expect(commitPublishAsset).toHaveBeenCalledTimes(1)
    expect(prepared).toEqual([
      {
        relPath: 'img/a.png',
        contentHash: `sha256:${'e'.repeat(64)}`,
        mimeType: 'image/png',
      },
      {
        relPath: 'img/b.png',
        contentHash: `sha256:${'f'.repeat(64)}`,
        mimeType: 'image/png',
        contentBase64: 'BAUG',
      },
    ])
  })
})
