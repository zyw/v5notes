import { parseJsonPreservingIds } from '../account/httpJson'
import { VaultErrorCode } from '../models/errors'
import { putPresignedBytes } from './directTransfer'
import type {
  DownloadDescriptor,
  VaultBindResult,
  VaultReplicaInfo,
  VaultFileContent,
  VaultFileMeta,
  VaultFileVersion,
  VaultManifest,
  VaultQuota,
  VaultSpaceSummary,
} from './types'

export interface VaultAssetPresignUploadResponse {
  mode: 'instant' | 'direct' | 'proxy'
  assetId?: string
  sha256?: string
  sizeBytes?: number
  cdnUrl?: string | null
  uploadId?: string
  method?: string
  url?: string
  headers?: Record<string, string>
  expiresIn?: number
  storageKey?: string
  fallbackUrl?: string | null
}

export interface VaultUploadedAssetResult {
  assetId: string
  sha256: string
  sizeBytes: number
  deduped: boolean
}

export class VaultSyncApiError extends Error {
  readonly httpStatus: number
  readonly businessCode: string | null
  readonly data: unknown

  constructor(message: string, httpStatus: number, businessCode: string | null, data?: unknown) {
    super(message)
    this.name = 'VaultSyncApiError'
    this.httpStatus = httpStatus
    this.businessCode = businessCode
    this.data = data
  }

  get isConflict(): boolean {
    return this.httpStatus === 409
      || this.businessCode === VaultErrorCode.CONFLICT_REV
      || this.businessCode === VaultErrorCode.CONFLICT_PATH_EXISTS
  }

  get isQuota(): boolean {
    return this.httpStatus === 402 || this.httpStatus === 403
      || this.businessCode === VaultErrorCode.QUOTA_EXCEEDED
      || this.businessCode === VaultErrorCode.QUOTA_DEVICES_EXCEEDED
      || this.businessCode === VaultErrorCode.QUOTA_VAULTS_EXCEEDED
      || this.businessCode === VaultErrorCode.QUOTA_NOTES_EXCEEDED
  }

  get isTooLarge(): boolean {
    return this.httpStatus === 413 || this.businessCode === VaultErrorCode.FILE_TOO_LARGE
  }

  /**
   * A declared hash that does not match the uploaded bytes is deterministic:
   * re-sending the same body can never succeed, so retrying only grows the queue.
   */
  get isHashMismatch(): boolean {
    return this.businessCode === VaultErrorCode.HASH_MISMATCH
  }

  /**
   * A missing asset reference can never succeed on retry (design §7.6): the body is gone, so the
   * same request would fail identically and only grow the queue.
   */
  get isAssetRequired(): boolean {
    return this.businessCode === VaultErrorCode.ASSET_REQUIRED
  }

  /**
   * Bound cloud vault no longer exists on the server (deleted remotely or owned by another account).
   */
  get isVaultNotFound(): boolean {
    return this.businessCode === VaultErrorCode.NOT_FOUND
      || (this.httpStatus === 404 && this.businessCode === null && /云端库不存在/.test(this.message))
  }

  get isRetryable(): boolean {
    if (this.isQuota || this.isTooLarge || this.isConflict || this.isHashMismatch) return false
    if (this.isAssetRequired || this.isVaultNotFound) return false
    if (this.businessCode === VaultErrorCode.PATH_INVALID) return false
    if (this.httpStatus === 401) return false
    return this.httpStatus === 0 || this.httpStatus === 429 || this.httpStatus >= 500
  }
}

export function isVaultNotFoundError(err: unknown): boolean {
  return err instanceof VaultSyncApiError && err.isVaultNotFound
}

export type NumericByteSize = number | string

/**
 * `normalizeIds` stringifies numbers above 2^53 (snowflake-safe IDs). Byte-size
 * fields must stay numeric for comparisons; coerce back so a future server that
 * returns a >2^53 limit cannot poison the guard into NaN (silent pass-through).
 */
export function toNumericBytes(value: NumericByteSize | null | undefined): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const n = Number(value)
    return Number.isFinite(n) ? n : 0
  }
  return 0
}

interface Envelope<T> {
  code: number
  msg?: string
  data: T
}

export interface SyncApiConnection {
  server: string
  clientId: string
  token: string
}

export function createVaultSyncApi(
  config: () => SyncApiConnection,
  onUnauthorized: () => void,
  transport: typeof fetch = fetch,
  refresh?: () => Promise<boolean>,
) {
  function parseSyncJson(response: Response): Promise<unknown> {
    return parseJsonPreservingIds(
      response,
      status => new VaultSyncApiError(`服务端返回非 JSON 响应（HTTP ${status}）`, status, null),
    )
  }

  async function call<T>(path: string, init: RequestInit = {}, retried = false): Promise<T> {
    const { server, clientId, token } = config()
    if (!token) {
      throw new VaultSyncApiError('未登录', 401, VaultErrorCode.AUTH_UNAUTHORIZED)
    }
    const headers: Record<string, string> = {
      'Content-Language': 'zh_CN',
      clientid: clientId,
      Authorization: `Bearer ${token}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    }
    const response = await transport(`${server.replace(/\/+$/, '')}${path}`, {
      ...init,
      headers: { ...headers, ...(init.headers as Record<string, string> | undefined) },
    })
    const result = await parseSyncJson(response) as Envelope<T> & {
      data?: { code?: string } | null
    }
    if (response.status === 401 || result.code === 401) {
      if (refresh && !retried) {
        const refreshed = await refresh()
        if (refreshed) {
          return call<T>(path, init, true)
        }
      }
      onUnauthorized()
      throw new VaultSyncApiError(result.msg || '登录已过期', 401, VaultErrorCode.AUTH_UNAUTHORIZED)
    }
    if (!response.ok || result.code !== 200) {
      const nested = result.data && typeof result.data === 'object'
        ? (result.data as { code?: string }).code ?? null
        : null
      const business =
        nested
        || (result.code === 409 ? VaultErrorCode.CONFLICT_REV : null)
        || (result.code === 402 || result.code === 403 ? VaultErrorCode.QUOTA_EXCEEDED : null)
        || (result.code === 413 ? VaultErrorCode.FILE_TOO_LARGE : null)
      throw new VaultSyncApiError(
        result.msg || `请求失败（${response.status || result.code}）`,
        typeof result.code === 'number' ? result.code : response.status,
        business,
        result.data,
      )
    }
    return result.data as T
  }

  /**
   * Multipart variant of {@link call}.
   *
   * <p>{@code call} sets {@code Content-Type: application/json} whenever a body is present, which
   * would break the multipart boundary. Everything else — auth header, error envelope, 401 hook —
   * stays identical so callers see the same {@link VaultSyncApiError} shapes.</p>
   */
  async function callMultipart<T>(path: string, form: FormData, retried = false): Promise<T> {
    const { server, clientId, token } = config()
    if (!token) {
      throw new VaultSyncApiError('未登录', 401, VaultErrorCode.AUTH_UNAUTHORIZED)
    }
    const response = await transport(`${server.replace(/\/+$/, '')}${path}`, {
      method: 'POST',
      headers: {
        'Content-Language': 'zh_CN',
        clientid: clientId,
        Authorization: `Bearer ${token}`,
      },
      body: form,
    })
    const result = await parseSyncJson(response) as Envelope<T> & {
      data?: { code?: string } | null
    }
    if (response.status === 401 || result.code === 401) {
      if (refresh && !retried) {
        const refreshed = await refresh()
        if (refreshed) {
          return callMultipart<T>(path, form, true)
        }
      }
      onUnauthorized()
      throw new VaultSyncApiError(result.msg || '登录已过期', 401, VaultErrorCode.AUTH_UNAUTHORIZED)
    }
    if (!response.ok || result.code !== 200) {
      const nested = result.data && typeof result.data === 'object'
        ? (result.data as { code?: string }).code ?? null
        : null
      const business =
        nested
        || (result.code === 409 ? VaultErrorCode.CONFLICT_REV : null)
        || (result.code === 402 || result.code === 403 ? VaultErrorCode.QUOTA_EXCEEDED : null)
        || (result.code === 413 ? VaultErrorCode.FILE_TOO_LARGE : null)
      throw new VaultSyncApiError(
        result.msg || `请求失败（${response.status || result.code}）`,
        typeof result.code === 'number' ? result.code : response.status,
        business,
        result.data,
      )
    }
    return result.data as T
  }

  return {
    createVault: (name: string) =>
      call<VaultSpaceSummary>('/vault/v1/vaults', {
        method: 'POST',
        body: JSON.stringify({ name }),
      }),
    listVaults: () => call<VaultSpaceSummary[]>('/vault/v1/vaults'),
    renameVault: (vaultId: string, name: string) =>
      call<VaultSpaceSummary>(`/vault/v1/vaults/${encodeURIComponent(vaultId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ name }),
      }),
    deleteVault: (vaultId: string) =>
      call<null>(`/vault/v1/vaults/${encodeURIComponent(vaultId)}`, {
        method: 'DELETE',
      }),
    bind: (vaultId: string, body: { replicaId: string; deviceId: string; clientInfo?: string }) =>
      call<VaultBindResult>(`/vault/v1/vaults/${encodeURIComponent(vaultId)}/bind`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    listReplicas: (vaultId: string) =>
      call<VaultReplicaInfo[]>(`/vault/v1/vaults/${encodeURIComponent(vaultId)}/replicas`),
    kickReplica: (vaultId: string, replicaId: string) =>
      call<null>(
        `/vault/v1/vaults/${encodeURIComponent(vaultId)}/replicas/${encodeURIComponent(replicaId)}`,
        { method: 'DELETE' },
      ),
    manifest: (vaultId: string, since?: string | null) => {
      const q = since ? `?since=${encodeURIComponent(since)}` : ''
      return call<VaultManifest>(`/vault/v1/vaults/${encodeURIComponent(vaultId)}/manifest${q}`)
    },
    putFile: (
      vaultId: string,
      body: {
        path: string
        fileId?: string | null
        baseRev?: number | null
        hash: string
        type?: string
        body?: string
        /** Required when type is 'asset' (design D5); bytes are uploaded separately. */
        asset?: { assetId: string; sizeBytes: number }
      },
    ) =>
      call<VaultFileMeta>(`/vault/v1/vaults/${encodeURIComponent(vaultId)}/files`, {
        method: 'PUT',
        body: JSON.stringify(body),
      }),
    /**
     * Sequential transactional batch (design §8.2): all items apply or none do.
     * Not yet wired into SyncEngine's per-file retry/conflict loop; bootstrap
     * upload may adopt it once item-level rollback semantics are proven safe.
     */
    putBatch: (
      vaultId: string,
      files: Array<{
        path: string
        fileId?: string | null
        baseRev?: number | null
        hash: string
        type?: string
        body?: string
        asset?: { assetId: string; sizeBytes: number }
      }>,
    ) =>
      call<VaultFileMeta[]>(`/vault/v1/vaults/${encodeURIComponent(vaultId)}/files/batch`, {
        method: 'POST',
        body: JSON.stringify({ files }),
      }),
    getContent: (vaultId: string, path: string, rev?: number | null) => {
      const params = new URLSearchParams({ path })
      if (rev != null) params.set('rev', String(rev))
      return call<VaultFileContent>(
        `/vault/v1/vaults/${encodeURIComponent(vaultId)}/files/content?${params}`,
      )
    },
    listVersions: (vaultId: string, path: string) => {
      const params = new URLSearchParams({ path })
      return call<VaultFileVersion[]>(
        `/vault/v1/vaults/${encodeURIComponent(vaultId)}/files/versions?${params}`,
      )
    },
    deleteFile: (vaultId: string, body: { path: string; baseRev: number }) =>
      call<VaultFileMeta>(`/vault/v1/vaults/${encodeURIComponent(vaultId)}/files`, {
        method: 'DELETE',
        body: JSON.stringify(body),
      }),
    rename: (vaultId: string, body: { from: string; to: string; baseRev: number }) =>
      call<VaultFileMeta>(`/vault/v1/vaults/${encodeURIComponent(vaultId)}/renames`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    /**
     * Uploads one attachment body (design §4.3.1).
     *
     * <p>Multipart rather than JSON: a 25MB asset must not become a 33MB base64 string, and the
     * server hashes the stream instead of buffering it. Re-uploading identical bytes returns the
     * same {@code assetId} with {@code deduped: true}, so a retried push is idempotent.</p>
     */
    uploadAsset: (vaultId: string, body: { bytes: Uint8Array; sha256: string; fileName?: string }) => {
      const form = new FormData()
      // Copy into a fresh buffer: TypeScript's Uint8Array may be a view over a larger ArrayBuffer.
      const blob = new Blob([new Uint8Array(body.bytes)], { type: 'application/octet-stream' })
      form.append('file', blob, body.fileName || 'attachment')
      form.append('sha256', body.sha256)
      return callMultipart<VaultUploadedAssetResult>(
        `/vault/v1/vaults/${encodeURIComponent(vaultId)}/assets`,
        form,
      )
    },
    presignUpload: (
      vaultId: string,
      body: { sha256: string; sizeBytes: number; mimeType?: string; fileName?: string },
    ) =>
      call<VaultAssetPresignUploadResponse>(
        `/vault/v1/vaults/${encodeURIComponent(vaultId)}/assets/presign-upload`,
        {
          method: 'POST',
          body: JSON.stringify({
            sha256: body.sha256,
            sizeBytes: body.sizeBytes,
            mimeType: body.mimeType || 'application/octet-stream',
            fileName: body.fileName,
          }),
        },
      ),
    commitAsset: (
      vaultId: string,
      body: { uploadId: string; etag?: string | null; fileName?: string },
    ) =>
      call<VaultUploadedAssetResult>(
        `/vault/v1/vaults/${encodeURIComponent(vaultId)}/assets/commit`,
        {
          method: 'POST',
          body: JSON.stringify({
            uploadId: body.uploadId,
            etag: body.etag || undefined,
            fileName: body.fileName,
          }),
        },
      ),
    presignDownload: (vaultId: string, assetId: string) =>
      call<DownloadDescriptor>(
        `/vault/v1/vaults/${encodeURIComponent(vaultId)}/assets/${encodeURIComponent(assetId)}/presign-download`,
      ),
    /**
     * Smart attachment upload: tries presigned direct upload (instant / direct + commit / proxy)
     * with automatic 403 re-presign retry and transparent fallback to multipart proxy upload.
     */
    async uploadAssetSmart(
      vaultId: string,
      body: { bytes: Uint8Array; sha256: string; mimeType?: string; fileName?: string },
    ): Promise<VaultUploadedAssetResult> {
      const proxyFallback = () => {
        const form = new FormData()
        const blob = new Blob([new Uint8Array(body.bytes)], { type: 'application/octet-stream' })
        form.append('file', blob, body.fileName || 'attachment')
        form.append('sha256', body.sha256)
        return callMultipart<VaultUploadedAssetResult>(
          `/vault/v1/vaults/${encodeURIComponent(vaultId)}/assets`,
          form,
        )
      }

      const requestPresign = () =>
        call<VaultAssetPresignUploadResponse>(
          `/vault/v1/vaults/${encodeURIComponent(vaultId)}/assets/presign-upload`,
          {
            method: 'POST',
            body: JSON.stringify({
              sha256: body.sha256,
              sizeBytes: body.bytes.byteLength,
              mimeType: body.mimeType || 'application/octet-stream',
              fileName: body.fileName,
            }),
          },
        )

      let presign: VaultAssetPresignUploadResponse
      try {
        presign = await requestPresign()
      } catch (err) {
        // Older servers without /presign-upload return 404/405/501 — fall back transparently.
        if (err instanceof VaultSyncApiError && (err.httpStatus === 404 || err.httpStatus === 405 || err.httpStatus === 501)) {
          return proxyFallback()
        }
        throw err
      }

      if (presign.mode === 'instant' && presign.assetId) {
        return {
          assetId: presign.assetId,
          sha256: presign.sha256 || body.sha256,
          sizeBytes: toNumericBytes(presign.sizeBytes) || body.bytes.byteLength,
          deduped: true,
        }
      }

      if (presign.mode !== 'direct' || !presign.url || !presign.uploadId) {
        return proxyFallback()
      }

      const directTransport = transport !== fetch ? transport : undefined
      let activePresign = presign
      for (let attempt = 0; attempt < 2; attempt += 1) {
        let putRes: { status: number; etag?: string | null }
        try {
          putRes = await putPresignedBytes(
            activePresign.url!,
            activePresign.headers,
            body.bytes,
            directTransport,
          )
        } catch {
          return proxyFallback()
        }

        if (putRes.status >= 200 && putRes.status < 300) {
          return call<VaultUploadedAssetResult>(
            `/vault/v1/vaults/${encodeURIComponent(vaultId)}/assets/commit`,
            {
              method: 'POST',
              body: JSON.stringify({
                uploadId: activePresign.uploadId,
                etag: putRes.etag || undefined,
                fileName: body.fileName,
              }),
            },
          )
        }

        // 403 from OSS/S3 typically means the presigned URL expired; re-presign once.
        if (putRes.status === 403 && attempt === 0) {
          const refreshed = await requestPresign()
          if (refreshed.mode === 'instant' && refreshed.assetId) {
            return {
              assetId: refreshed.assetId,
              sha256: refreshed.sha256 || body.sha256,
              sizeBytes: toNumericBytes(refreshed.sizeBytes) || body.bytes.byteLength,
              deduped: true,
            }
          }
          if (refreshed.mode !== 'direct' || !refreshed.url || !refreshed.uploadId) {
            return proxyFallback()
          }
          activePresign = refreshed
          continue
        }

        return proxyFallback()
      }

      return proxyFallback()
    },
    quota: () => call<VaultQuota>('/vault/v1/quota'),
  }
}

export type VaultSyncApi = ReturnType<typeof createVaultSyncApi>