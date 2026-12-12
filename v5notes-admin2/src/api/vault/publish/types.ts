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
  disclaimerZh: string;
  disclaimerEn: string;
  pendingReviewCount: number;
  pendingReportCount: number;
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
  disclaimerZh: string;
  disclaimerEn: string;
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
  userPublishBanned?: boolean;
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
  userPublishBanned?: boolean;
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
  assets?: VaultAdminPublishAsset[];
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

export type VaultReportReason = 'illegal' | 'porn' | 'scam' | 'copyright' | 'other' | string;
export type VaultReportStatus = 'pending' | 'resolved' | 'ignored' | string;
export type VaultReportHandleAction = 'ignore' | 'takedown' | 'takedown_and_ban';

export interface VaultAdminReport {
  reportId: string;
  ownerType: 'share' | 'site';
  ownerId: string;
  pagePath?: string;
  targetTitle?: string;
  targetRef?: string;
  publicUrl?: string;
  authorUserId?: string;
  authorUserName?: string;
  authorNickName?: string;
  authorPublishBanned?: boolean;
  reasonType: VaultReportReason;
  description?: string;
  reporterIp?: string;
  status: VaultReportStatus;
  handleAction?: string;
  handleRemark?: string;
  handledAt?: string;
  createTime?: string;
}

export interface VaultAdminReportQuery {
  pageNum: number;
  pageSize: number;
  status?: string;
  ownerType?: string;
  reasonType?: string;
  keyword?: string;
}

export interface VaultAdminReportHandleForm {
  action: VaultReportHandleAction;
  remark?: string;
}

export interface VaultAdminUserBanForm {
  banned: boolean;
  reason?: string;
  banUntil?: string;
  takedownExisting?: boolean;
}

export type VaultSensitiveWordAction = 'block' | 'review' | string;
export type VaultSensitiveWordCategory = 'illegal' | 'porn' | 'scam' | 'abuse' | 'general' | string;

export interface VaultAdminSensitiveWord {
  wordId: string;
  word: string;
  action: VaultSensitiveWordAction;
  category: VaultSensitiveWordCategory;
  enabled: boolean;
  remark?: string;
  createTime?: string;
  updateTime?: string;
}

export interface VaultAdminSensitiveWordQuery {
  pageNum: number;
  pageSize: number;
  keyword?: string;
  action?: string;
  category?: string;
  enabled?: boolean;
}

export interface VaultAdminSensitiveWordForm {
  word: string;
  action: VaultSensitiveWordAction;
  category: VaultSensitiveWordCategory;
  enabled?: boolean;
  remark?: string;
}

export interface VaultAdminSensitiveWordBatchForm {
  wordsText: string;
  action: VaultSensitiveWordAction;
  category: VaultSensitiveWordCategory;
}

export interface VaultAdminSensitiveWordBatchResult {
  insertedCount: number;
  skippedCount: number;
  totalParsed: number;
}
