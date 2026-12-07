export type VaultReviewStatus = 'approved' | 'pending' | 'rejected' | string;

export interface VaultAdminPublishConfig {
  shareEnabled: boolean;
  sitePublishEnabled: boolean;
  blockPublicReadWhenDisabled: boolean;
  reviewEnabled: boolean;
  reviewNotifyAdminEmail: string;
  adminBaseUrl: string;
  allowedAssetMimes: string;
  sensitiveWordEnabled: boolean;
  pendingReviewCount: number;
  activeShareCount: number;
  revokedShareCount: number;
  siteCount: number;
  publicSiteCount: number;
  totalPublishedPages: number;
  totalShareViews: number;
  totalSiteViews: number;
  totalBytes: number;
}

export interface VaultAdminPublishConfigForm {
  shareEnabled: boolean;
  sitePublishEnabled: boolean;
  blockPublicReadWhenDisabled: boolean;
  reviewEnabled: boolean;
  reviewNotifyAdminEmail: string;
  adminBaseUrl: string;
  allowedAssetMimes: string;
  sensitiveWordEnabled: boolean;
}

export interface VaultAdminPublishAsset {
  assetId: string;
  ownerType: 'share' | 'site' | string;
  ownerId: string;
  relPath: string;
  contentHash: string;
  mimeType: string;
  sizeBytes: number;
  createTime?: string;
}

export interface VaultAdminShare {
  shareId: string;
  userId: string;
  userName?: string;
  nickName?: string;
  vaultId?: string;
  vaultName?: string;
  localVaultKey: string;
  sourcePath: string;
  title: string;
  shareToken: string;
  shareUrl: string;
  sizeBytes: number;
  hasPassword: boolean;
  expiresAt?: string;
  expired: boolean;
  status: string;
  reviewStatus?: VaultReviewStatus;
  reviewRemark?: string;
  submittedAt?: string;
  reviewedAt?: string;
  viewCount: number;
  assetCount: number;
  lastSyncedAt?: string;
  createTime?: string;
  updateTime?: string;
}

export interface VaultAdminShareQuery {
  pageNum: number;
  pageSize: number;
  keyword?: string;
  status?: string;
  hasPassword?: boolean;
}

export interface VaultAdminShareContent {
  shareId: string;
  title: string;
  sourcePath: string;
  shareToken: string;
  contentHash: string;
  sizeBytes: number;
  content: string;
  reviewStatus?: VaultReviewStatus;
  reviewRemark?: string;
  submittedAt?: string;
  reviewedAt?: string;
  assets: VaultAdminPublishAsset[];
}

export interface VaultAdminSite {
  siteId: string;
  userId: string;
  userName?: string;
  nickName?: string;
  vaultId?: string;
  vaultName?: string;
  localVaultKey: string;
  slug: string;
  publicUrl: string;
  title: string;
  description?: string;
  visibility: 'private' | 'unlisted' | 'public' | string;
  reviewStatus?: VaultReviewStatus;
  reviewRemark?: string;
  submittedAt?: string;
  reviewedAt?: string;
  hasPassword: boolean;
  homePath?: string;
  publishedCount: number;
  totalBytes: number;
  assetCount: number;
  totalViews: number;
  customDomain?: string;
  domainVerified: boolean;
  domainVerifiedAt?: string;
  lastPublishAt?: string;
  createTime?: string;
  updateTime?: string;
}

export interface VaultAdminSiteQuery {
  pageNum: number;
  pageSize: number;
  keyword?: string;
  visibility?: string;
}

export interface VaultAdminSitePage {
  pageId: string;
  siteId: string;
  relPath: string;
  permalink?: string;
  title: string;
  contentHash: string;
  sizeBytes: number;
  sortOrder: number;
  publishedAt?: string;
  updateTime?: string;
}

export interface VaultAdminSitePageQuery {
  pageNum: number;
  pageSize: number;
  keyword?: string;
}

export interface VaultAdminSitePageContent {
  pageId: string;
  siteId: string;
  relPath: string;
  permalink?: string;
  title: string;
  contentHash: string;
  sizeBytes: number;
  content: string;
}

export interface VaultAdminPublishAssetQuery {
  pageNum: number;
  pageSize: number;
  keyword?: string;
}

export interface VaultAdminSiteRelease {
  releaseId: string;
  siteId: string;
  versionNo: number;
  summary?: string;
  publishedCount: number;
  totalBytes: number;
  createTime?: string;
}

export interface VaultAdminSiteStatsPoint {
  date: string;
  views: number;
}

export interface VaultAdminSiteStats {
  totalViews: number;
  todayViews: number;
  last7DaysViews: number;
  daily: VaultAdminSiteStatsPoint[];
}

export interface VaultAdminReviewItem {
  ownerType: 'share' | 'site';
  ownerId: string;
  userId: string;
  userName?: string;
  nickName?: string;
  title: string;
  targetRef: string;
  visibility?: string;
  publicUrl: string;
  reviewStatus: VaultReviewStatus;
  reviewRemark?: string;
  submittedAt?: string;
  reviewedAt?: string;
  publishedCount: number;
  sizeBytes: number;
  assetCount: number;
}

export interface VaultAdminReviewQuery {
  pageNum: number;
  pageSize: number;
  ownerType?: string;
  reviewStatus?: string;
  keyword?: string;
}
