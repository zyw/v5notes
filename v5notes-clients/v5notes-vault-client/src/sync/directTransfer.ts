import { invoke, isTauri } from '@tauri-apps/api/core'

export interface DirectPutResponse {
  status: number
  etag?: string | null
}

/**
 * Uploads raw bytes to an object-storage presigned PUT URL.
 *
 * <p>In Tauri desktop/mobile builds, uses the native Rust {@code reqwest} command so S3/OSS
 * buckets do not require WebView CORS configuration. In browser/test environments (or when a
 * custom {@code transport} is injected for unit tests), falls back to {@code fetch}. Never
 * attaches V5Notes auth headers — only headers explicitly signed by the backend are sent.</p>
 */
export async function putPresignedBytes(
  url: string,
  headers: Record<string, string> | undefined,
  bytes: Uint8Array,
  transport?: typeof fetch,
): Promise<DirectPutResponse> {
  const cleanHeaders: Record<string, string> = {}
  if (headers) {
    for (const [k, v] of Object.entries(headers)) {
      if (k && v !== undefined && v !== null) {
        cleanHeaders[k] = String(v)
      }
    }
  }

  // Respect explicit injected transport in unit tests before checking Tauri runtime.
  if (!transport && isTauri()) {
    try {
      const res = await invoke<{ status: number; etag?: string | null }>('vault_http_put_bytes', {
        url,
        headers: cleanHeaders,
        bytes: Array.from(bytes),
      })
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
