import { computed, ref } from 'vue'
import type { useAccount } from '../account/useAccount'
import { VaultErrorCode } from '../models/errors'
import {
  createPublishApi,
  preparePublishAssetsWithPresign,
  PublishApiError,
  type PublishFeatures,
  type VaultPublishReleaseItem,
  type VaultPublishSiteItem,
  type VaultPublishSiteUpsertPayload,
  type VaultPublishStats,
  type VaultShareItem,
  type VaultSharePatchPayload,
  type VaultShareUpsertPayload,
  type VaultSitePublishBatchPayload,
  type VaultSitePublishResult,
} from './api'
import { diffPublishGovernanceStatus, hasPendingPublishReviews } from './reviewNotifications'

type AccountHandle = ReturnType<typeof useAccount>

export function computeLocalVaultKey(rootPath: string | null | undefined): string {
  const normalized = (rootPath || '').trim().replace(/\\/g, '/').replace(/\/+$/, '')
  if (!normalized) return ''
  // Deterministic 64-bit FNV-1a hex key so local vaults work without cloud binding
  let h1 = 0x811c9dc5
  let h2 = 0x811c9dc5
  for (let i = 0; i < normalized.length; i += 1) {
    const c = normalized.charCodeAt(i)
    h1 ^= c
    h1 = Math.imul(h1, 0x01000193)
    h2 ^= (c + i) & 0xff
    h2 = Math.imul(h2, 0x01000193)
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0')
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0')
  return `lv-${part1}${part2}`
}

export function resolvePublicUrlWithBase(
  relativePath: string,
  shareBaseUrl?: string | null,
  serverUrl?: string | null,
): string {
  const trimmedPath = (relativePath || '').trim()
  if (/^https?:\/\//i.test(trimmedPath)) {
    return trimmedPath
  }
  const preferredBase = (shareBaseUrl || '').trim().replace(/\/+$/, '')
  const fallbackBase = (serverUrl || '').trim().replace(/\/+$/, '')
  const base = preferredBase || fallbackBase
  const cleanRel = trimmedPath.startsWith('/') ? trimmedPath : `/${trimmedPath}`
  return base ? `${base}${cleanRel}` : cleanRel
}

export function isShareExpired(item: Pick<VaultShareItem, 'expired' | 'expiresAt'>): boolean {
  if (typeof item.expired === 'boolean') return item.expired
  if (!item.expiresAt) return false
  const ts = Date.parse(item.expiresAt)
  return Number.isFinite(ts) && ts < Date.now()
}

export function usePublish(account: AccountHandle) {
  const features = ref<PublishFeatures>({
    shareEnabled: false,
    sitePublishEnabled: false,
    reviewRequired: false,
    publishBanned: false,
    publishBanReason: null,
    publishBanUntil: null,
  })
  const featuresProbed = ref(false)
  const loading = ref(false)
  const sharesByPath = ref<Record<string, VaultShareItem>>({})
  const allShares = ref<VaultShareItem[]>([])
  const allSharesLoading = ref(false)
  const site = ref<VaultPublishSiteItem | null>(null)
  const activeVaultKey = ref('')
  const activeCloudVaultId = ref<string | null>(null)

  const clientId = import.meta.env.VITE_CLIENT_ID || '428a8310cd442757ae699df5d894f051'

  const api = createPublishApi(
    () => ({
      server: account.server.value,
      clientId,
      token: account.token.value,
    }),
    () => {
      account.handleUnauthorized()
    },
    fetch,
    () => account.refreshSession(),
  )

  const sharedPaths = computed(() => new Set(Object.keys(sharesByPath.value)))
  const publishedPaths = computed(() => new Set((site.value?.pages || []).map(p => p.relPath)))

  function resolvePublicUrl(relativePath: string): string {
    return resolvePublicUrlWithBase(
      relativePath,
      import.meta.env.VITE_SHARE_BASE_URL,
      account.server.value,
    )
  }

  async function probeFeatures(): Promise<PublishFeatures> {
    if (!account.loggedIn.value || !account.server.value.trim()) {
      features.value = {
        shareEnabled: false,
        sitePublishEnabled: false,
        reviewRequired: false,
        publishBanned: false,
        publishBanReason: null,
        publishBanUntil: null,
      }
      featuresProbed.value = false
      return features.value
    }
    try {
      const next = await api.getFeatures()
      features.value = {
        shareEnabled: Boolean(next?.shareEnabled),
        sitePublishEnabled: Boolean(next?.sitePublishEnabled),
        reviewRequired: Boolean(next?.reviewRequired),
        publishBanned: Boolean(next?.publishBanned),
        publishBanReason: next?.publishBanReason ?? null,
        publishBanUntil: next?.publishBanUntil ?? null,
      }
      featuresProbed.value = true
    } catch {
      features.value = {
        shareEnabled: false,
        sitePublishEnabled: false,
        reviewRequired: false,
        publishBanned: false,
        publishBanReason: null,
        publishBanUntil: null,
      }
      featuresProbed.value = false
    }
    return features.value
  }

  async function refreshVaultState(
    rootPath: string | null | undefined,
    cloudVaultId?: string | null,
  ): Promise<void> {
    const vaultKey = computeLocalVaultKey(rootPath)
    const normalizedCloudId = cloudVaultId?.trim() || null
    activeVaultKey.value = vaultKey
    activeCloudVaultId.value = normalizedCloudId
    if (!vaultKey || !account.loggedIn.value) {
      sharesByPath.value = {}
      site.value = null
      return
    }
    loading.value = true
    try {
      const [shareRes, siteRes] = await Promise.allSettled([
        features.value.shareEnabled
          ? api.listShares(vaultKey, normalizedCloudId)
          : Promise.resolve([] as VaultShareItem[]),
        features.value.sitePublishEnabled
          ? api.getSiteByVault(vaultKey, normalizedCloudId)
          : Promise.resolve(null),
      ])
      if (activeVaultKey.value !== vaultKey) return
      if (shareRes.status === 'fulfilled') {
        const nextMap: Record<string, VaultShareItem> = {}
        for (const item of shareRes.value) {
          nextMap[item.sourcePath] = item
          upsertAllSharesItem(item)
        }
        sharesByPath.value = nextMap
      }
      if (siteRes.status === 'fulfilled') {
        site.value = siteRes.value
      }
    } finally {
      if (activeVaultKey.value === vaultKey) {
        loading.value = false
      }
    }
  }

  async function refreshAllShares(): Promise<VaultShareItem[]> {
    if (!account.loggedIn.value || !account.server.value.trim()) {
      allShares.value = []
      return []
    }
    allSharesLoading.value = true
    try {
      const list = await api.listShares()
      allShares.value = list
      if (activeVaultKey.value) {
        const nextMap: Record<string, VaultShareItem> = {}
        for (const item of list) {
          if (
            item.localVaultKey === activeVaultKey.value ||
            (activeCloudVaultId.value && item.vaultId === activeCloudVaultId.value)
          ) {
            nextMap[item.sourcePath] = item
          }
        }
        sharesByPath.value = nextMap
      }
      return list
    } finally {
      allSharesLoading.value = false
    }
  }

  function clearVaultState(): void {
    activeVaultKey.value = ''
    activeCloudVaultId.value = null
    sharesByPath.value = {}
    allShares.value = []
    site.value = null
  }

  function handleDisabledError(error: unknown): void {
    if (error instanceof PublishApiError && error.httpStatus === 403) {
      if (error.businessCode === 'vault.share.disabled') {
        features.value = { ...features.value, shareEnabled: false }
      } else if (error.businessCode === 'vault.publish.site-disabled') {
        features.value = { ...features.value, sitePublishEnabled: false }
      } else if (error.businessCode === VaultErrorCode.PUBLISH_USER_BANNED) {
        features.value = { ...features.value, publishBanned: true, publishBanReason: error.message }
      }
    }
  }

  function upsertAllSharesItem(item: VaultShareItem): void {
    const idx = allShares.value.findIndex(s => s.shareId === item.shareId)
    if (idx >= 0) {
      const next = [...allShares.value]
      next[idx] = item
      allShares.value = next
    } else {
      allShares.value = [item, ...allShares.value]
    }
  }

  async function upsertShare(payload: Omit<VaultShareUpsertPayload, 'localVaultKey'>, rootPath: string): Promise<VaultShareItem> {
    const localVaultKey = computeLocalVaultKey(rootPath)
    try {
      const existingShareId =
        sharesByPath.value[payload.sourcePath]?.shareId
        ?? allShares.value.find(
          s => s.localVaultKey === localVaultKey && s.sourcePath === payload.sourcePath,
        )?.shareId
      const preparedAssets =
        existingShareId && payload.assets?.length
          ? await preparePublishAssetsWithPresign(api, 'share', existingShareId, payload.assets)
          : payload.assets
      const item = await api.upsertShare({
        ...payload,
        assets: preparedAssets,
        localVaultKey,
      })
      if (!activeVaultKey.value || activeVaultKey.value === localVaultKey) {
        sharesByPath.value = { ...sharesByPath.value, [item.sourcePath]: item }
      }
      upsertAllSharesItem(item)
      return item
    } catch (error) {
      handleDisabledError(error)
      throw error
    }
  }

  async function patchShare(shareId: string, sourcePath: string | null, payload: VaultSharePatchPayload): Promise<VaultShareItem> {
    try {
      const item = await api.patchShare(shareId, payload)
      const keyPath = sourcePath || item.sourcePath
      if (item.localVaultKey === activeVaultKey.value && keyPath) {
        sharesByPath.value = { ...sharesByPath.value, [keyPath]: item }
      }
      upsertAllSharesItem(item)
      return item
    } catch (error) {
      handleDisabledError(error)
      throw error
    }
  }

  async function revokeShare(shareId: string, sourcePath?: string | null): Promise<void> {
    await api.revokeShare(shareId)
    allShares.value = allShares.value.filter(s => s.shareId !== shareId)
    const next = { ...sharesByPath.value }
    if (sourcePath && next[sourcePath]?.shareId === shareId) {
      delete next[sourcePath]
      sharesByPath.value = next
    } else {
      let changed = false
      for (const [k, v] of Object.entries(next)) {
        if (v.shareId === shareId) {
          delete next[k]
          changed = true
        }
      }
      if (changed) sharesByPath.value = next
    }
  }

  async function batchRevokeShares(shareIds: string[]): Promise<number> {
    const unique = Array.from(new Set(shareIds.filter(Boolean)))
    if (!unique.length) return 0
    const res = await api.batchRevokeShares(unique)
    const idSet = new Set(unique)
    allShares.value = allShares.value.filter(s => !idSet.has(s.shareId))
    let changed = false
    const next = { ...sharesByPath.value }
    for (const [k, v] of Object.entries(next)) {
      if (idSet.has(v.shareId)) {
        delete next[k]
        changed = true
      }
    }
    if (changed) sharesByPath.value = next
    return res?.revokedCount ?? unique.length
  }

  async function upsertSite(payload: Omit<VaultPublishSiteUpsertPayload, 'localVaultKey'>, rootPath: string): Promise<VaultPublishSiteItem> {
    const localVaultKey = computeLocalVaultKey(rootPath)
    try {
      const saved = await api.upsertSite({ ...payload, localVaultKey })
      site.value = saved
      return saved
    } catch (error) {
      handleDisabledError(error)
      throw error
    }
  }

  async function publishSiteBatch(siteId: string, payload: VaultSitePublishBatchPayload): Promise<VaultSitePublishResult> {
    try {
      const preparedAssets = await preparePublishAssetsWithPresign(api, 'site', siteId, payload.assets)
      const result = await api.publishSiteBatch(siteId, {
        ...payload,
        assets: preparedAssets,
      })
      if (site.value && site.value.siteId === siteId) {
        site.value = {
          ...site.value,
          publishedCount: result.publishedCount,
          totalBytes: result.totalBytes,
          publicUrl: result.publicUrl,
          lastPublishAt: result.lastPublishAt,
          reviewStatus: result.reviewStatus ?? site.value.reviewStatus,
          reviewRemark: result.reviewRemark ?? null,
          pages: result.pages,
        }
      }
      return result
    } catch (error) {
      handleDisabledError(error)
      throw error
    }
  }

  async function deleteSite(siteId: string): Promise<void> {
    await api.deleteSite(siteId)
    if (site.value?.siteId === siteId) {
      site.value = null
    }
  }

  async function resetSiteAccessKey(siteId: string): Promise<VaultPublishSiteItem> {
    try {
      const next = await api.resetSiteAccessKey(siteId)
      site.value = next
      return next
    } catch (error) {
      handleDisabledError(error)
      throw error
    }
  }

  async function updateSiteDomain(siteId: string, customDomain: string | null): Promise<VaultPublishSiteItem> {
    try {
      const next = await api.updateSiteDomain(siteId, customDomain)
      site.value = next
      return next
    } catch (error) {
      handleDisabledError(error)
      throw error
    }
  }

  async function verifySiteDomain(siteId: string): Promise<VaultPublishSiteItem> {
    try {
      const next = await api.verifySiteDomain(siteId)
      site.value = next
      return next
    } catch (error) {
      handleDisabledError(error)
      throw error
    }
  }

  function listSiteReleases(siteId: string): Promise<VaultPublishReleaseItem[]> {
    return api.listSiteReleases(siteId)
  }

  async function rollbackSiteRelease(siteId: string, releaseId: string): Promise<VaultSitePublishResult> {
    try {
      const result = await api.rollbackSiteRelease(siteId, releaseId)
      if (site.value && site.value.siteId === siteId) {
        site.value = {
          ...site.value,
          publishedCount: result.publishedCount,
          totalBytes: result.totalBytes,
          publicUrl: result.publicUrl,
          lastPublishAt: result.lastPublishAt,
          reviewStatus: result.reviewStatus ?? site.value.reviewStatus,
          reviewRemark: result.reviewRemark ?? null,
          pages: result.pages,
        }
      }
      return result
    } catch (error) {
      handleDisabledError(error)
      throw error
    }
  }

  function getSiteStats(siteId: string, days = 14): Promise<VaultPublishStats> {
    return api.getSiteStats(siteId, days)
  }

  function getShareStats(shareId: string, days = 14): Promise<VaultPublishStats> {
    return api.getShareStats(shareId, days)
  }

  const hasPendingReviews = computed(() =>
    hasPendingPublishReviews(allShares.value, site.value),
  )

  async function checkGovernanceUpdates(
    rootPath?: string | null,
    cloudVaultId?: string | null,
  ): Promise<string[]> {
    if (!account.loggedIn.value || !account.server.value.trim()) {
      return []
    }
    const prevSnapshot = {
      features: {
        publishBanned: features.value.publishBanned,
        publishBanReason: features.value.publishBanReason,
      },
      shares: allShares.value.map(item => ({ ...item })),
      site: site.value ? { ...site.value } : null,
    }

    const vaultKey = rootPath ? computeLocalVaultKey(rootPath) : activeVaultKey.value
    const normalizedCloudId =
      cloudVaultId !== undefined ? (cloudVaultId?.trim() || null) : activeCloudVaultId.value

    const [featRes, sharesRes, siteRes] = await Promise.allSettled([
      api.getFeatures(),
      api.listShares(),
      vaultKey && features.value.sitePublishEnabled
        ? api.getSiteByVault(vaultKey, normalizedCloudId)
        : Promise.resolve(site.value),
    ])

    if (featRes.status === 'fulfilled' && featRes.value) {
      features.value = {
        shareEnabled: Boolean(featRes.value.shareEnabled),
        sitePublishEnabled: Boolean(featRes.value.sitePublishEnabled),
        reviewRequired: Boolean(featRes.value.reviewRequired),
        publishBanned: Boolean(featRes.value.publishBanned),
        publishBanReason: featRes.value.publishBanReason ?? null,
        publishBanUntil: featRes.value.publishBanUntil ?? null,
      }
      featuresProbed.value = true
    }

    if (sharesRes.status === 'fulfilled') {
      allShares.value = sharesRes.value
      if (activeVaultKey.value) {
        const nextMap: Record<string, VaultShareItem> = {}
        for (const item of sharesRes.value) {
          if (
            item.localVaultKey === activeVaultKey.value ||
            (activeCloudVaultId.value && item.vaultId === activeCloudVaultId.value)
          ) {
            nextMap[item.sourcePath] = item
          }
        }
        sharesByPath.value = nextMap
      }
    }

    if (siteRes.status === 'fulfilled' && (!vaultKey || vaultKey === activeVaultKey.value)) {
      site.value = siteRes.value
    }

    return diffPublishGovernanceStatus(prevSnapshot, {
      features: {
        publishBanned: features.value.publishBanned,
        publishBanReason: features.value.publishBanReason,
      },
      shares: allShares.value,
      site: site.value,
    })
  }

  return {
    features,
    featuresProbed,
    loading,
    sharesByPath,
    allShares,
    allSharesLoading,
    site,
    sharedPaths,
    publishedPaths,
    hasPendingReviews,
    resolvePublicUrl,
    probeFeatures,
    refreshVaultState,
    refreshAllShares,
    checkGovernanceUpdates,
    clearVaultState,
    upsertShare,
    patchShare,
    revokeShare,
    batchRevokeShares,
    upsertSite,
    publishSiteBatch,
    deleteSite,
    resetSiteAccessKey,
    updateSiteDomain,
    verifySiteDomain,
    listSiteReleases,
    rollbackSiteRelease,
    getSiteStats,
    getShareStats,
  }
}

export type PublishHandle = ReturnType<typeof usePublish>
