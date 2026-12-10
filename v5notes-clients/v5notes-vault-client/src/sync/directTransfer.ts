import { invoke, isTauri } from '@tauri-apps/api/core'

export interface DirectPutResponse {
  status: number
  etag?: string | null
}

export interface DirectGetResponse {
  status: number
  bytes: Uint8Array
  contentRange?: string | null
  etag?: string | null
}

function sanitizeHeaders(headers?: Record<string, string>): Record<string, string> {
  const cleanHeaders: Record<string, string> = {}
  if (headers) {
    for (const [k, v] of Object.entries(headers)) {
      if (k && v !== undefined && v !== null) {
        cleanHeaders[k] = String(v)
      }
    }
  }
  return cleanHeaders
}

/**
 * Decodes the binary frame returned by Rust {@code vault_http_get_bytes}:
 * {@code [4-byte big-endian metaLen][UTF-8 JSON meta][raw body bytes]}.
 */
export function decodeDirectGetFrame(raw: ArrayBuffer | Uint8Array): DirectGetResponse {
  const view = raw instanceof Uint8Array ? raw : new Uint8Array(raw)
  if (view.byteLength < 4) {
    throw new Error('直连下载响应帧格式无效（缺少长度头）')
  }
  const metaLen = new DataView(view.buffer, view.byteOffset, view.byteLength).getUint32(0, false)
  if (4 + metaLen > view.byteLength) {
    throw new Error('直连下载响应帧格式无效（元数据越界）')
  }
  const metaJson = new TextDecoder().decode(view.subarray(4, 4 + metaLen))
  const meta = JSON.parse(metaJson) as {
    status: number
    contentRange?: string | null
    etag?: string | null
  }
  return {
    status: meta.status,
    bytes: view.subarray(4 + metaLen),
    contentRange: meta.contentRange ?? null,
    etag: meta.etag ?? null,
  }
}

/**
 * Uploads raw bytes to an object-storage presigned PUT URL.
 *
 * <p>In Tauri desktop/mobile builds, uses the native Rust {@code reqwest} command with Tauri v2
 * raw binary IPC so S3/OSS buckets do not require WebView CORS configuration and large payloads
 * avoid JSON array serialization overhead. Never attaches V5Notes auth headers — only headers
 * explicitly signed by the backend are sent.</p>
 */
export async function putPresignedBytes(
  url: string,
  headers: Record<string, string> | undefined,
  bytes: Uint8Array,
  transport?: typeof fetch,
): Promise<DirectPutResponse> {
  const cleanHeaders = sanitizeHeaders(headers)

  // Respect explicit injected transport in unit tests before checking Tauri runtime.
  if (!transport && isTauri()) {
    try {
      const res = await invoke<{ status: number; etag?: string | null }>(
        'vault_http_put_bytes',
        bytes,
        {
          headers: {
            'x-vault-url': encodeURIComponent(url),
            'x-vault-headers': encodeURIComponent(JSON.stringify(cleanHeaders)),
          },
        },
      )
      return { status: res.status, etag: res.etag ?? null }
    } catch {
      // Fall through to fetch if command is unavailable in dev preview.
    }
  }

  const fetchImpl = transport ?? fetch
  const body = new Blob([new Uint8Array(bytes)], {
    type: cleanHeaders['Content-Type'] || cleanHeaders['content-type'] || 'application/octet-stream',
  })
  const resp = await fetchImpl(url, {
    method: 'PUT',
    headers: cleanHeaders,
    body,
  })
  const rawEtag = resp.headers?.get?.('etag') ?? null
  return {
    status: resp.status,
    etag: rawEtag ? rawEtag.replace(/^"+|"+$/g, '') : null,
  }
}

/**
 * Downloads raw bytes from an object-storage presigned GET URL (supports optional Range header).
 *
 * <p>In Tauri desktop/mobile builds, uses the native Rust {@code vault_http_get_bytes} command
 * returning a raw binary IPC frame to bypass WebView CORS restrictions without JSON array bloat.
 * Falls back to {@code fetch} in browser/test environments or when a custom transport is injected.</p>
 */
export async function getPresignedBytes(
  url: string,
  headers?: Record<string, string>,
  transport?: typeof fetch,
): Promise<DirectGetResponse> {
  const cleanHeaders = sanitizeHeaders(headers)

  if (!transport && isTauri()) {
    try {
      const raw = await invoke<ArrayBuffer | Uint8Array>('vault_http_get_bytes', {
        url,
        headers: cleanHeaders,
      })
      return decodeDirectGetFrame(raw)
    } catch {
      // Fall through to fetch if command is unavailable in dev preview.
    }
  }

  const fetchImpl = transport ?? fetch
  const resp = await fetchImpl(url, {
    method: 'GET',
    headers: cleanHeaders,
  })
  const bytes = new Uint8Array(await resp.arrayBuffer())
  const rawEtag = resp.headers?.get?.('etag') ?? null
  return {
    status: resp.status,
    bytes,
    contentRange: resp.headers?.get?.('content-range') ?? null,
    etag: rawEtag ? rawEtag.replace(/^"+|"+$/g, '') : null,
  }
}

/**
 * Decodes a base64 string into bytes (supports both browser atob and Node Buffer).
 */
export function decodeBase64ToBytes(base64: string): Uint8Array {
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    const buf = Buffer.from(base64, 'base64')
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
  }
  const binary = atob(base64)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i)
  }
  return out
}
