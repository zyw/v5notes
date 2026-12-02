export interface VaultAdminPublishConfig {
  shareEnabled: boolean;
  sitePublishEnabled: boolean;
  blockPublicReadWhenDisabled: boolean;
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
