export interface PublishAssetUploadPayload {
  relPath: string
  contentHash?: string
  mimeType: string
  contentBase64: string
}

export interface PublishFeatures {
  shareEnabled: boolean
  sitePublishEnabled: boolean
  reviewRequired?: boolean
  publishBanned?: boolean
  publishBanReason?: string | null
  publishBanUntil?: string | null
}

export type ShareExpiresIn = '7d' | '30d' | 'never'
export type PasswordAction = 'keep' | 'set' | 'clear'
export type SiteVisibility = 'private' | 'unlisted' | 'public'
export type PublishReviewStatus = 'approved' | 'pending' | 'rejected'

export interface VaultShareItem {
  shareId: string
  vaultId: string | null
  localVaultKey: string
  vaultName?: string | null
  sourcePath: string
  title: string
  shareToken: string
  shareUrl: string
  contentHash: string
  sizeBytes: number
  hasPassword: boolean
  expiresAt: string | null
  expired?: boolean
  viewCount: number
  lastSyncedAt: string
  createTime?: string | null
  reviewStatus?: PublishReviewStatus
  reviewRemark?: string | null
  reviewedAt?: string | null
}

export interface VaultShareUpsertPayload {
  vaultId?: string | null
  localVaultKey: string
  vaultName?: string | null
  sourcePath: string
  title: string
  content: string
  passwordAction?: PasswordAction
  password?: string
  expiresIn?: ShareExpiresIn
  assets?: PublishAssetUploadPayload[]
}

export interface VaultSharePatchPayload {
  passwordAction?: PasswordAction
  password?: string
  expiresIn?: ShareExpiresIn
}

export interface VaultPublishPageMeta {
  pageId: string
  relPath: string
  permalink: string | null
  title: string
  contentHash: string
  sizeBytes: number
  sortOrder: number
  publishedAt: string
}

export interface VaultPublishSiteItem {
  siteId: string
  vaultId: string | null
  localVaultKey: string
  slug: string
  title: string
  description: string | null
  visibility: SiteVisibility
  accessKey: string | null
  hasPassword: boolean
  homePath: string | null
  publishedCount: number
  totalBytes: number
  lastPublishAt: string | null
  publicUrl: string
  customDomain: string | null
  domainVerifyToken: string | null
  domainVerified: boolean
  domainVerifiedAt: string | null
  reviewStatus?: PublishReviewStatus
  reviewRemark?: string | null
  reviewedAt?: string | null
  pages: VaultPublishPageMeta[]
}

export interface VaultPublishReleaseItem {
  releaseId: string
  versionNo: number
  summary: string
  publishedCount: number
  totalBytes: number
  createTime: string
}

export interface VaultPublishStatsDailyPoint {
  date: string
  views: number
}

export interface VaultPublishStats {
  totalViews: number
  todayViews: number
  last7DaysViews: number
  daily: VaultPublishStatsDailyPoint[]
}

export interface VaultPublishSiteUpsertPayload {
  vaultId?: string | null
  localVaultKey: string
  slug: string
  title: string
  description?: string
  visibility: SiteVisibility
  passwordAction?: PasswordAction
  password?: string
  homePath?: string
}

export interface VaultSitePublishPagePayload {
  relPath: string
  permalink?: string
  title: string
  content: string
  sortOrder?: number
}

export interface VaultSitePublishBatchPayload {
  upsertPages: VaultSitePublishPagePayload[]
  deletePaths: string[]
  assets?: PublishAssetUploadPayload[]
}

export interface VaultSitePublishResult {
  siteId: string
  publishedCount: number
  removedCount: number
  totalBytes: number
  publicUrl: string
  lastPublishAt: string
  reviewStatus?: PublishReviewStatus
  reviewRemark?: string | null
  pages: VaultPublishPageMeta[]
}

export class PublishApiError extends Error {
  readonly httpStatus: number
  readonly businessCode: string | null

  constructor(message: string, httpStatus: number, businessCode: string | null) {
    super(message)
    this.name = 'PublishApiError'
    this.httpStatus = httpStatus
    this.businessCode = businessCode
  }
}

export interface PublishRequestContext {
  server: string
  clientId: string
  token: string
}

interface Envelope<T> {
  code: number
  msg?: string
  data: T
}

function quoteLargeIntegers(raw: string): string {
  return raw.replace(
    /("(?:\\.|[^"\\])*")|(:[\s]*)(-?\d{16,})(?=[,\s}\]])/g,
    (match, str: string | undefined, colon: string | undefined, num: string | undefined) => {
      if (str !== undefined) return str
      return `${colon}"${num}"`
    },
  )
}

function normalizeIds(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalizeIds)
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (typeof v === 'number' && !Number.isSafeInteger(v)) {
        out[k] = String(v)
      } else {
        out[k] = normalizeIds(v)
      }
    }
    return out
  }
  return value
}

async function parseJsonPreservingIds(response: Response): Promise<unknown> {
  if (typeof response.text === 'function') {
    const raw = await response.text()
    try {
      return normalizeIds(JSON.parse(quoteLargeIntegers(raw)))
    } catch {
      throw new PublishApiError(`服务端返回非 JSON 响应（HTTP ${response.status}）`, response.status, null)
    }
  }
  return normalizeIds(await response.json())
}

export function createPublishApi(
  getContext: () => PublishRequestContext,
  onUnauthorized: () => void,
  fetchImpl: typeof fetch = fetch,
) {
  async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const ctx = getContext()
    const base = ctx.server.replace(/\/+$/, '')
    if (!base) throw new PublishApiError('请先配置服务器地址', 0, null)
    if (!ctx.token) throw new PublishApiError('请先登录 V5Notes 账号', 401, 'auth.unauthorized')

    const headers: Record<string, string> = {
      Authorization: `Bearer ${ctx.token}`,
      clientid: ctx.clientId,
    }
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json'
    }

    let response: Response
    try {
      response = await fetchImpl(`${base}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      })
    } catch {
      throw new PublishApiError('网络请求失败，请检查网络连接', 0, null)
    }

    if (response.status === 401) {
      onUnauthorized()
      throw new PublishApiError('登录已过期，请重新登录', 401, 'auth.unauthorized')
    }

    const parsed = (await parseJsonPreservingIds(response)) as Envelope<T> | null
    if (!response.ok || !parsed || (parsed.code !== 200 && parsed.code !== 0)) {
      const code =
        parsed && parsed.data && typeof parsed.data === 'object' && 'code' in parsed.data
          ? String((parsed.data as Record<string, unknown>).code)
          : null
      const msg = parsed?.msg || `请求失败（HTTP ${response.status}）`
      const httpStatus = parsed && parsed.code >= 400 ? parsed.code : response.status
      throw new PublishApiError(msg, httpStatus, code)
    }

    return parsed.data
  }

  return {
    getFeatures(): Promise<PublishFeatures> {
      return request<PublishFeatures>('GET', '/vault/v1/publish/features')
    },
    listShares(localVaultKey?: string): Promise<VaultShareItem[]> {
      const query = localVaultKey ? `?localVaultKey=${encodeURIComponent(localVaultKey)}` : ''
      return request<VaultShareItem[]>('GET', `/vault/v1/shares${query}`)
    },
    upsertShare(payload: VaultShareUpsertPayload): Promise<VaultShareItem> {
      return request<VaultShareItem>('POST', '/vault/v1/shares', payload)
    },
    patchShare(shareId: string, payload: VaultSharePatchPayload): Promise<VaultShareItem> {
      return request<VaultShareItem>('PATCH', `/vault/v1/shares/${encodeURIComponent(shareId)}`, payload)
    },
    revokeShare(shareId: string): Promise<void> {
      return request<void>('DELETE', `/vault/v1/shares/${encodeURIComponent(shareId)}`)
    },
    batchRevokeShares(shareIds: string[]): Promise<{ revokedCount: number }> {
      return request<{ revokedCount: number }>('POST', '/vault/v1/shares/batch-revoke', { shareIds })
    },
    getSiteByVault(localVaultKey: string): Promise<VaultPublishSiteItem | null> {
      return request<VaultPublishSiteItem | null>(
        'GET',
        `/vault/v1/sites/by-vault?localVaultKey=${encodeURIComponent(localVaultKey)}`,
      )
    },
    upsertSite(payload: VaultPublishSiteUpsertPayload): Promise<VaultPublishSiteItem> {
      return request<VaultPublishSiteItem>('PUT', '/vault/v1/sites', payload)
    },
    publishSiteBatch(siteId: string, payload: VaultSitePublishBatchPayload): Promise<VaultSitePublishResult> {
      return request<VaultSitePublishResult>('POST', `/vault/v1/sites/${encodeURIComponent(siteId)}/publish`, payload)
    },
    deleteSite(siteId: string): Promise<void> {
      return request<void>('DELETE', `/vault/v1/sites/${encodeURIComponent(siteId)}`)
    },
    resetSiteAccessKey(siteId: string): Promise<VaultPublishSiteItem> {
      return request<VaultPublishSiteItem>('POST', `/vault/v1/sites/${encodeURIComponent(siteId)}/reset-access-key`)
    },
    updateSiteDomain(siteId: string, customDomain: string | null): Promise<VaultPublishSiteItem> {
      return request<VaultPublishSiteItem>('PUT', `/vault/v1/sites/${encodeURIComponent(siteId)}/domain`, {
        customDomain: customDomain || '',
      })
    },
    verifySiteDomain(siteId: string): Promise<VaultPublishSiteItem> {
      return request<VaultPublishSiteItem>('POST', `/vault/v1/sites/${encodeURIComponent(siteId)}/domain/verify`)
    },
    listSiteReleases(siteId: string): Promise<VaultPublishReleaseItem[]> {
      return request<VaultPublishReleaseItem[]>('GET', `/vault/v1/sites/${encodeURIComponent(siteId)}/releases`)
    },
    rollbackSiteRelease(siteId: string, releaseId: string): Promise<VaultSitePublishResult> {
      return request<VaultSitePublishResult>(
        'POST',
        `/vault/v1/sites/${encodeURIComponent(siteId)}/releases/${encodeURIComponent(releaseId)}/rollback`,
      )
    },
    getSiteStats(siteId: string, days = 14): Promise<VaultPublishStats> {
      return request<VaultPublishStats>('GET', `/vault/v1/sites/${encodeURIComponent(siteId)}/stats?days=${days}`)
    },
    getShareStats(shareId: string, days = 14): Promise<VaultPublishStats> {
      return request<VaultPublishStats>('GET', `/vault/v1/shares/${encodeURIComponent(shareId)}/stats?days=${days}`)
    },
  }
}
