import { describe, expect, it, vi } from 'vitest'
import { decodeDirectGetFrame } from './directTransfer'
import { DownloadError, downloadAttachment } from './download'

function bodyOf(text: string): ArrayBuffer {
  return new TextEncoder().encode(text).buffer as ArrayBuffer
}

describe('downloadAttachment', () => {
  it('fetches a direct link without the bearer token or clientid', async () => {
    const calls: Array<{ url: string; headers: Record<string, string> }> = []
    const transport = (async (url: string, init?: RequestInit) => {
      calls.push({ url, headers: (init?.headers as Record<string, string>) ?? {} })
      return new Response(bodyOf('hello'), { status: 200 })
    }) as unknown as typeof fetch

    const bytes = await downloadAttachment(
      { mode: 'direct', url: 'https://oss.example/a.png' },
      { transport, token: 'secret', clientId: 'cid-1' },
    )

    expect(new TextDecoder().decode(bytes)).toBe('hello')
    expect(calls[0].url).toBe('https://oss.example/a.png')
    // Direct links carry their own signature; sending our token or clientid would leak them to the bucket host.
    expect(calls[0].headers.Authorization).toBeUndefined()
    expect(calls[0].headers.clientid).toBeUndefined()
  })

  it('authenticates proxy requests with token and clientid and resolves relative paths (H4)', async () => {
    const calls: Array<{ url: string; headers: Record<string, string> }> = []
    const transport = (async (url: string, init?: RequestInit) => {
      calls.push({ url, headers: (init?.headers as Record<string, string>) ?? {} })
      return new Response(bodyOf('proxied'), { status: 200 })
    }) as unknown as typeof fetch

    await downloadAttachment(
      { mode: 'proxy', url: '/vault/v1/vaults/1/assets/9/content' },
      { transport, token: 'tok', clientId: 'cid-1', baseUrl: 'https://api.example' },
    )

    expect(calls[0].url).toBe('https://api.example/vault/v1/vaults/1/assets/9/content')
    expect(calls[0].headers.Authorization).toBe('Bearer tok')
    expect(calls[0].headers.clientid).toBe('cid-1')
  })

  it('treats proxy HTTP 200 JSON 401 envelope as non-retryable auth failure', async () => {
    let attempts = 0
    const onUnauthorized = vi.fn()
    const transport = (async () => {
      attempts += 1
      return new Response(JSON.stringify({ code: 401, msg: '认证失败，无法访问系统资源', data: null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }) as unknown as typeof fetch

    let caught: unknown
    try {
      await downloadAttachment(
        { mode: 'proxy', url: '/vault/v1/vaults/1/assets/9/content' },
        { transport, token: 'tok', clientId: 'cid-1', baseUrl: 'https://api.example', onUnauthorized },
      )
    } catch (err) {
      caught = err
    }

    expect(caught).toBeInstanceOf(DownloadError)
    expect((caught as DownloadError).message).toBe('认证失败，无法访问系统资源')
    expect((caught as DownloadError).retryable).toBe(false)
    expect(onUnauthorized).toHaveBeenCalledTimes(1)
    expect(attempts).toBe(1)
  })

  it('returns genuine JSON attachment bytes when X-Content-Hash header is present', async () => {
    const payload = JSON.stringify({ code: 401 })
    const onUnauthorized = vi.fn()
    const transport = (async () => {
      return new Response(bodyOf(payload), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'X-Content-Hash': '0'.repeat(64),
        },
      })
    }) as unknown as typeof fetch

    const bytes = await downloadAttachment(
      { mode: 'proxy', url: '/vault/v1/vaults/1/assets/9/content' },
      { transport, token: 'tok', clientId: 'cid-1', baseUrl: 'https://api.example', onUnauthorized },
    )

    expect(new TextDecoder().decode(bytes)).toBe(payload)
    expect(onUnauthorized).not.toHaveBeenCalled()
  })

  it('resumes from the partial bytes with a Range header (H5)', async () => {
    const calls: Array<{ headers: Record<string, string> }> = []
    const transport = (async (_url: string, init?: RequestInit) => {
      const headers = (init?.headers as Record<string, string>) ?? {}
      calls.push({ headers })
      return new Response(bodyOf('world'), { status: 206 })
    }) as unknown as typeof fetch

    const bytes = await downloadAttachment(
      { mode: 'proxy', url: '/x', supportsRange: true },
      { transport, token: 't', baseUrl: 'https://api', previous: new TextEncoder().encode('hello ') },
    )

    expect(calls[0].headers.Range).toBe('bytes=6-')
    expect(new TextDecoder().decode(bytes)).toBe('hello world')
  })

  it('does not ask for a range when the descriptor forbids it', async () => {
    let sawRange = false
    const transport = (async (_url: string, init?: RequestInit) => {
      const headers = (init?.headers as Record<string, string>) ?? {}
      sawRange = Boolean(headers.Range)
      return new Response(bodyOf('full'), { status: 200 })
    }) as unknown as typeof fetch

    await downloadAttachment(
      { mode: 'proxy', url: '/x', supportsRange: false },
      { transport, token: 't', baseUrl: 'https://api', previous: new TextEncoder().encode('hello ') },
    )

    expect(sawRange).toBe(false)
  })

  it('restarts from scratch when the backend rejects the range (416)', async () => {
    let attempt = 0
    const transport = (async (_url: string, init?: RequestInit) => {
      attempt += 1
      const headers = (init?.headers as Record<string, string>) ?? {}
      if (headers.Range) return new Response('', { status: 416 })
      return new Response(bodyOf('restarted'), { status: 200 })
    }) as unknown as typeof fetch

    const bytes = await downloadAttachment(
      { mode: 'proxy', url: '/x', supportsRange: true },
      { transport, token: 't', baseUrl: 'https://api', previous: new TextEncoder().encode('stale') },
    )

    expect(attempt).toBe(2)
    expect(new TextDecoder().decode(bytes)).toBe('restarted')
  })

  it('gives up after the configured retries on server errors (H6)', async () => {
    let attempts = 0
    const transport = (async () => {
      attempts += 1
      return new Response('boom', { status: 500 })
    }) as unknown as typeof fetch

    await expect(
      downloadAttachment({ mode: 'proxy', url: '/x' }, { transport, token: 't', baseUrl: 'https://api' }),
    ).rejects.toThrow()
    expect(attempts).toBe(3)
  })

  it('does not retry a permanent client error', async () => {
    let attempts = 0
    const transport = (async () => {
      attempts += 1
      return new Response('gone', { status: 404 })
    }) as unknown as typeof fetch

    await expect(
      downloadAttachment({ mode: 'proxy', url: '/x' }, { transport, token: 't', baseUrl: 'https://api' }),
    ).rejects.toThrow()
    expect(attempts).toBe(1)
  })

  it('refreshes token and retries once on proxy HTTP 401', async () => {
    let token = 'expired'
    const seenTokens: string[] = []
    const onUnauthorized = vi.fn()
    const refresh = vi.fn(async () => {
      token = 'fresh'
      return true
    })
    const transport = (async (_url: string, init?: RequestInit) => {
      const headers = (init?.headers as Record<string, string>) ?? {}
      seenTokens.push(headers.Authorization ?? '')
      if (headers.Authorization === 'Bearer expired') {
        return new Response('unauthorized', { status: 401 })
      }
      return new Response(bodyOf('refreshed-bytes'), { status: 200 })
    }) as unknown as typeof fetch

    const bytes = await downloadAttachment(
      { mode: 'proxy', url: '/vault/v1/vaults/1/assets/9/content' },
      {
        transport,
        token,
        getToken: () => token,
        clientId: 'cid-1',
        baseUrl: 'https://api.example',
        onUnauthorized,
        refresh,
      },
    )

    expect(new TextDecoder().decode(bytes)).toBe('refreshed-bytes')
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(onUnauthorized).not.toHaveBeenCalled()
    expect(seenTokens).toEqual(['Bearer expired', 'Bearer fresh'])
  })

  it('refreshes token and retries once on proxy HTTP 200 JSON 401 envelope', async () => {
    let token = 'expired'
    const onUnauthorized = vi.fn()
    const refresh = vi.fn(async () => {
      token = 'fresh'
      return true
    })
    const transport = (async (_url: string, init?: RequestInit) => {
      const headers = (init?.headers as Record<string, string>) ?? {}
      if (headers.Authorization === 'Bearer expired') {
        return new Response(JSON.stringify({ code: 401, msg: '登录已过期', data: null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response(bodyOf('ok-after-refresh'), { status: 200 })
    }) as unknown as typeof fetch

    const bytes = await downloadAttachment(
      { mode: 'proxy', url: '/vault/v1/vaults/1/assets/9/content' },
      {
        transport,
        token,
        getToken: () => token,
        clientId: 'cid-1',
        baseUrl: 'https://api.example',
        onUnauthorized,
        refresh,
      },
    )

    expect(new TextDecoder().decode(bytes)).toBe('ok-after-refresh')
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(onUnauthorized).not.toHaveBeenCalled()
  })

  it('calls onUnauthorized when refresh fails on proxy 401', async () => {
    const onUnauthorized = vi.fn()
    const refresh = vi.fn(async () => false)
    const transport = (async () => new Response('unauthorized', { status: 401 })) as unknown as typeof fetch

    await expect(
      downloadAttachment(
        { mode: 'proxy', url: '/vault/v1/vaults/1/assets/9/content' },
        { transport, token: 'expired', baseUrl: 'https://api.example', onUnauthorized, refresh },
      ),
    ).rejects.toThrow('登录已过期')
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(onUnauthorized).toHaveBeenCalledTimes(1)
  })

  it('refreshes direct presigned URL once on HTTP 403 and succeeds', async () => {
    const seenUrls: string[] = []
    const refreshDirectUrl = vi.fn(async () => ({
      mode: 'direct' as const,
      url: 'https://oss.example/a.png?sig=fresh',
      supportsRange: true,
    }))
    const transport = (async (url: string) => {
      seenUrls.push(url)
      if (url.includes('sig=expired')) {
        return new Response('SignatureDoesNotMatch', { status: 403 })
      }
      return new Response(bodyOf('direct-ok'), { status: 200 })
    }) as unknown as typeof fetch

    const bytes = await downloadAttachment(
      { mode: 'direct', url: 'https://oss.example/a.png?sig=expired', supportsRange: true },
      { transport, refreshDirectUrl },
    )

    expect(new TextDecoder().decode(bytes)).toBe('direct-ok')
    expect(refreshDirectUrl).toHaveBeenCalledTimes(1)
    expect(seenUrls).toEqual([
      'https://oss.example/a.png?sig=expired',
      'https://oss.example/a.png?sig=fresh',
    ])
  })

  it('decodes Rust direct-get binary IPC frames without JSON array overhead', () => {
    const metaBytes = new TextEncoder().encode(
      JSON.stringify({ status: 206, contentRange: 'bytes 0-3/8', etag: 'e1' }),
    )
    const body = new Uint8Array([10, 20, 30, 40])
    const frame = new Uint8Array(4 + metaBytes.byteLength + body.byteLength)
    new DataView(frame.buffer).setUint32(0, metaBytes.byteLength, false)
    frame.set(metaBytes, 4)
    frame.set(body, 4 + metaBytes.byteLength)

    const decoded = decodeDirectGetFrame(frame.buffer)
    expect(decoded.status).toBe(206)
    expect(decoded.contentRange).toBe('bytes 0-3/8')
    expect(decoded.etag).toBe('e1')
    expect(Array.from(decoded.bytes)).toEqual([10, 20, 30, 40])
  })
})
