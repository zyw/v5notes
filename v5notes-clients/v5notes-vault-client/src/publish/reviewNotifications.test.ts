import { describe, expect, it } from 'vitest'
import type { VaultPublishSiteItem, VaultShareItem } from './api'
import { diffPublishGovernanceStatus, hasPendingPublishReviews } from './reviewNotifications'

function makeShare(overrides: Partial<VaultShareItem> = {}): VaultShareItem {
  return {
    shareId: '1',
    vaultId: null,
    localVaultKey: 'lv-1',
    sourcePath: 'notes/demo.md',
    title: '架构笔记',
    shareToken: 'tok1',
    shareUrl: '/s/tok1',
    contentHash: 'sha256:1',
    sizeBytes: 120,
    hasPassword: false,
    expiresAt: null,
    viewCount: 0,
    lastSyncedAt: '2026-12-10T00:00:00Z',
    reviewStatus: 'approved',
    reviewRemark: null,
    ...overrides,
  }
}

function makeSite(overrides: Partial<VaultPublishSiteItem> = {}): VaultPublishSiteItem {
  return {
    siteId: '10',
    vaultId: null,
    localVaultKey: 'lv-1',
    slug: 'my-docs',
    title: '技术文档站',
    description: null,
    visibility: 'public',
    accessKey: null,
    hasPassword: false,
    homePath: null,
    publishedCount: 3,
    totalBytes: 1024,
    lastPublishAt: '2026-12-10T00:00:00Z',
    publicUrl: '/p/my-docs',
    customDomain: null,
    domainVerifyToken: null,
    domainVerified: false,
    domainVerifiedAt: null,
    reviewStatus: 'approved',
    reviewRemark: null,
    pages: [],
    ...overrides,
  }
}

describe('publish reviewNotifications', () => {
  it('detects pending reviews across shares and site', () => {
    expect(hasPendingPublishReviews([makeShare()], makeSite())).toBe(false)
    expect(hasPendingPublishReviews([makeShare({ reviewStatus: 'pending' })], makeSite())).toBe(true)
    expect(hasPendingPublishReviews([makeShare()], makeSite({ reviewStatus: 'pending' }))).toBe(true)
  })

  it('emits notices when share or site review status changes', () => {
    const prev = {
      features: { publishBanned: false, publishBanReason: null },
      shares: [
        makeShare({ shareId: '1', title: '笔记A', reviewStatus: 'pending' }),
        makeShare({ shareId: '2', title: '笔记B', reviewStatus: 'pending' }),
      ],
      site: makeSite({ siteId: '10', title: '我的站', reviewStatus: 'pending' }),
    }
    const next = {
      features: { publishBanned: false, publishBanReason: null },
      shares: [
        makeShare({ shareId: '1', title: '笔记A', reviewStatus: 'approved' }),
        makeShare({ shareId: '2', title: '笔记B', reviewStatus: 'rejected', reviewRemark: '包含敏感词' }),
      ],
      site: makeSite({ siteId: '10', title: '我的站', reviewStatus: 'approved' }),
    }

    const notices = diffPublishGovernanceStatus(prev, next)
    expect(notices).toEqual([
      '单篇分享「笔记A」已通过审核，现已可公开访问',
      '单篇分享「笔记B」审核未通过：包含敏感词',
      '发布站点「我的站」已通过审核，现已可公开访问',
    ])
  })

  it('emits notices when user publish ban is enabled or lifted', () => {
    const bannedNotices = diffPublishGovernanceStatus(
      { features: { publishBanned: false, publishBanReason: null }, shares: [], site: null },
      { features: { publishBanned: true, publishBanReason: '违规推广' }, shares: [], site: null },
    )
    expect(bannedNotices).toEqual(['你的发布与分享权限已被管理员禁用：违规推广'])

    const liftedNotices = diffPublishGovernanceStatus(
      { features: { publishBanned: true, publishBanReason: '违规推广' }, shares: [], site: null },
      { features: { publishBanned: false, publishBanReason: null }, shares: [], site: null },
    )
    expect(liftedNotices).toEqual(['你的发布与分享权限已恢复正常'])
  })

  it('ignores unchanged statuses and newly added items', () => {
    const notices = diffPublishGovernanceStatus(
      { features: { publishBanned: false, publishBanReason: null }, shares: [], site: null },
      {
        features: { publishBanned: false, publishBanReason: null },
        shares: [makeShare({ shareId: '3', reviewStatus: 'rejected', reviewRemark: '旧驳回' })],
        site: makeSite({ reviewStatus: 'approved' }),
      },
    )
    expect(notices).toEqual([])
  })
})
