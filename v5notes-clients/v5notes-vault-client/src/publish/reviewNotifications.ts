import type { PublishFeatures, VaultPublishSiteItem, VaultShareItem } from './api'

export interface PublishGovernanceSnapshot {
  features: Pick<PublishFeatures, 'publishBanned' | 'publishBanReason'>
  shares: readonly VaultShareItem[]
  site: VaultPublishSiteItem | null
}

function normalizeReviewStatus(raw: string | null | undefined): 'approved' | 'pending' | 'rejected' {
  if (raw === 'pending' || raw === 'rejected') return raw
  return 'approved'
}

export function hasPendingPublishReviews(
  shares: readonly VaultShareItem[],
  site: VaultPublishSiteItem | null,
): boolean {
  if (site && site.reviewStatus === 'pending') return true
  return shares.some(item => item.reviewStatus === 'pending')
}

/**
 * 对比前后两次拉取到的发布治理状态，生成作者侧状态变更提示文案。
 * 仅在明确状态跃迁时触发，避免首次加载或用户本地主动撤销产生误报。
 */
export function diffPublishGovernanceStatus(
  prev: PublishGovernanceSnapshot,
  next: PublishGovernanceSnapshot,
): string[] {
  const notices: string[] = []

  const prevBanned = Boolean(prev.features.publishBanned)
  const nextBanned = Boolean(next.features.publishBanned)
  if (!prevBanned && nextBanned) {
    const reason = next.features.publishBanReason?.trim()
    notices.push(
      reason
        ? `你的发布与分享权限已被管理员禁用：${reason}`
        : '你的发布与分享权限已被管理员禁用，请联系管理员处理',
    )
  } else if (prevBanned && !nextBanned) {
    notices.push('你的发布与分享权限已恢复正常')
  }

  const prevShares = new Map(prev.shares.map(item => [item.shareId, item]))
  for (const item of next.shares) {
    const before = prevShares.get(item.shareId)
    if (!before) continue
    const prevStatus = normalizeReviewStatus(before.reviewStatus)
    const nextStatus = normalizeReviewStatus(item.reviewStatus)
    if (prevStatus === nextStatus) continue
    const title = item.title?.trim() || item.sourcePath || '未命名笔记'
    if (prevStatus === 'pending' && nextStatus === 'approved') {
      notices.push(`单篇分享「${title}」已通过审核，现已可公开访问`)
    } else if (nextStatus === 'rejected') {
      const remark = item.reviewRemark?.trim()
      notices.push(
        remark
          ? `单篇分享「${title}」审核未通过：${remark}`
          : `单篇分享「${title}」审核未通过或已被下架`,
      )
    }
  }

  if (prev.site && next.site && prev.site.siteId === next.site.siteId) {
    const prevStatus = normalizeReviewStatus(prev.site.reviewStatus)
    const nextStatus = normalizeReviewStatus(next.site.reviewStatus)
    if (prevStatus !== nextStatus) {
      const title = next.site.title?.trim() || next.site.slug || '发布站点'
      if (prevStatus === 'pending' && nextStatus === 'approved') {
        notices.push(`发布站点「${title}」已通过审核，现已可公开访问`)
      } else if (nextStatus === 'rejected') {
        const remark = next.site.reviewRemark?.trim()
        notices.push(
          remark
            ? `发布站点「${title}」审核未通过：${remark}`
            : `发布站点「${title}」审核未通过或已被下架`,
        )
      }
    }
  }

  return notices
}
