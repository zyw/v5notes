export interface PublicAsset {
  relPath: string
  contentHash: string
  mimeType: string
  sizeBytes: number
  url: string
}

export interface PublicSharePayload {
  locked: boolean
  title: string
  content: string | null
  updatedAt: string | null
  expiresAt: string | null
  assets: PublicAsset[] | null
  disclaimerZh?: string | null
  disclaimerEn?: string | null
}

export interface PublicPageMeta {
  pageId: string
  relPath: string
  permalink: string | null
  title: string
  contentHash: string
  sizeBytes: number
  sortOrder: number
  publishedAt: string
}

export interface PublicPagePayload {
  relPath: string
  permalink: string | null
  title: string
  content: string
  publishedAt: string
}

export interface PublicSearchHit {
  relPath: string
  permalink: string | null
  title: string
  matchType: 'title' | 'heading' | 'content' | 'path'
  heading: string | null
  snippet: string
  matchCount: number
  publishedAt: string | null
}

export interface PublicSitePayload {
  locked: boolean
  slug: string
  title: string
  description: string | null
  visibility: 'private' | 'unlisted' | 'public'
  homePath: string | null
  pages: PublicPageMeta[] | null
  homePage: PublicPagePayload | null
  assets: PublicAsset[] | null
  disclaimerZh?: string | null
  disclaimerEn?: string | null
}

export class PublicApiError extends Error {
  readonly status: number
  readonly code: string | null

  constructor(message: string, status: number, code: string | null) {
    super(message)
    this.name = 'PublicApiError'
    this.status = status
    this.code = code
  }
}

interface Envelope<T> {
  code: number
  msg?: string
  data: T
}

const API_BASE = ((import.meta as { env?: Record<string, string> }).env?.VITE_API_BASE || '').replace(/\/+$/, '')

function storageKey(kind: 'share' | 'site', id: string): string {
  return `v5notes.publish.unlock.${kind}.${id}`
}

export function getStoredUnlockToken(kind: 'share' | 'site', id: string): string {
  try {
    return sessionStorage.getItem(storageKey(kind, id)) || ''
  } catch {
    return ''
  }
}

export function setStoredUnlockToken(kind: 'share' | 'site', id: string, token: string): void {
  try {
    if (token) sessionStorage.setItem(storageKey(kind, id), token)
    else sessionStorage.removeItem(storageKey(kind, id))
  } catch {
    /* ignore private mode storage errors */
  }
}

async function requestPublic<T>(
  path: string,
  init: RequestInit = {},
  unlockToken?: string,
  accessKey?: string,
): Promise<T> {
  const headers = new Headers(init.headers)
  if (unlockToken) {
    headers.set('X-Vault-Unlock-Token', unlockToken)
  }
  if (accessKey) {
    headers.set('X-Vault-Access-Key', accessKey)
  }
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  let response: Response
  try {
    response = await fetch(`${API_BASE}${path}`, { ...init, headers })
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err
    }
    throw new PublicApiError('网络连接失败，请稍后重试', 0, null)
  }

  let parsed: Envelope<T> | null = null
  try {
    parsed = (await response.json()) as Envelope<T>
  } catch {
    throw new PublicApiError(`服务响应异常（HTTP ${response.status}）`, response.status, null)
  }

  const businessCode =
    parsed && parsed.data && typeof parsed.data === 'object' && 'code' in parsed.data
      ? String((parsed.data as Record<string, unknown>).code)
      : null

  if (!response.ok || !parsed || (parsed.code !== 200 && parsed.code !== 0)) {
    const status = parsed && parsed.code >= 400 ? parsed.code : response.status
    throw new PublicApiError(parsed?.msg || `加载失败（HTTP ${status}）`, status, businessCode)
  }

  return parsed.data
}

export function fetchPublicShare(token: string): Promise<PublicSharePayload> {
  const unlockToken = getStoredUnlockToken('share', token)
  return requestPublic<PublicSharePayload>(`/public/v1/s/${encodeURIComponent(token)}`, {}, unlockToken)
}

export async function unlockPublicShare(token: string, password: string): Promise<string> {
  const data = await requestPublic<{ unlockToken: string }>(`/public/v1/s/${encodeURIComponent(token)}/unlock`, {
    method: 'POST',
    body: JSON.stringify({ password }),
  })
  setStoredUnlockToken('share', token, data.unlockToken)
  return data.unlockToken
}

export function fetchPublicSite(slug: string, accessKey?: string): Promise<PublicSitePayload> {
  const unlockToken = getStoredUnlockToken('site', slug)
  return requestPublic<PublicSitePayload>(`/public/v1/p/${encodeURIComponent(slug)}`, {}, unlockToken, accessKey)
}

export function resolveCustomDomain(host: string): Promise<{ slug: string }> {
  return requestPublic<{ slug: string }>(`/public/v1/resolve-domain?host=${encodeURIComponent(host)}`)
}

export async function unlockPublicSite(slug: string, password: string, accessKey?: string): Promise<string> {
  const data = await requestPublic<{ unlockToken: string }>(
    `/public/v1/p/${encodeURIComponent(slug)}/unlock`,
    {
      method: 'POST',
      body: JSON.stringify({ password }),
    },
    undefined,
    accessKey,
  )
  setStoredUnlockToken('site', slug, data.unlockToken)
  return data.unlockToken
}

export function fetchPublicSitePage(slug: string, pagePath: string, accessKey?: string): Promise<PublicPagePayload> {
  const unlockToken = getStoredUnlockToken('site', slug)
  return requestPublic<PublicPagePayload>(
    `/public/v1/p/${encodeURIComponent(slug)}/page?path=${encodeURIComponent(pagePath)}`,
    {},
    unlockToken,
    accessKey,
  )
}

export function searchPublicSite(
  slug: string,
  query: string,
  accessKey?: string,
  limit = 20,
  signal?: AbortSignal,
): Promise<PublicSearchHit[]> {
  const unlockToken = getStoredUnlockToken('site', slug)
  return requestPublic<PublicSearchHit[]>(
    `/public/v1/p/${encodeURIComponent(slug)}/search?q=${encodeURIComponent(query)}&limit=${encodeURIComponent(String(limit))}`,
    { signal },
    unlockToken,
    accessKey,
  )
}

export function buildAssetUrl(urlPath: string, unlockToken?: string, accessKey?: string): string {
  if (/^https?:\/\//i.test(urlPath)) {
    return urlPath
  }
  const baseUrl = `${API_BASE}${urlPath}`
  const params: string[] = []
  if (unlockToken) params.push(`unlock=${encodeURIComponent(unlockToken)}`)
  if (accessKey) params.push(`key=${encodeURIComponent(accessKey)}`)
  if (params.length === 0) return baseUrl
  const sep = baseUrl.includes('?') ? '&' : '?'
  return `${baseUrl}${sep}${params.join('&')}`
}

export type PublicReportReason = 'illegal' | 'porn' | 'scam' | 'copyright' | 'other'

export interface PublicReportPayload {
  ownerType: 'share' | 'site'
  targetKey: string
  pagePath?: string
  reasonType: PublicReportReason
  description?: string
}

export function submitPublicReport(payload: PublicReportPayload): Promise<void> {
  return requestPublic<void>('/public/v1/reports', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}
