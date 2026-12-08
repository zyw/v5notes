import type { PageResult } from '@/api/types';
import type { AxiosPromise } from '@/utils/api-types';
import request from '@/utils/request';
import type {
  VaultAdminPublishAsset,
  VaultAdminPublishAssetQuery,
  VaultAdminPublishConfig,
  VaultAdminPublishConfigForm,
  VaultAdminReport,
  VaultAdminReportHandleForm,
  VaultAdminReportQuery,
  VaultAdminReviewItem,
  VaultAdminReviewQuery,
  VaultAdminSensitiveWord,
  VaultAdminSensitiveWordBatchForm,
  VaultAdminSensitiveWordBatchResult,
  VaultAdminSensitiveWordForm,
  VaultAdminSensitiveWordQuery,
  VaultAdminUserBanForm,
  VaultAdminShare,
  VaultAdminShareContent,
  VaultAdminShareQuery,
  VaultAdminSite,
  VaultAdminSitePage,
  VaultAdminSitePageContent,
  VaultAdminSitePageQuery,
  VaultAdminSiteQuery,
  VaultAdminSiteRelease,
  VaultAdminSiteStats
} from './types';

export const getVaultPublishConfig = (): AxiosPromise<VaultAdminPublishConfig> => {
  return request({
    url: '/vault/admin/publish/config',
    method: 'get'
  });
};

export const updateVaultPublishConfig = (data: VaultAdminPublishConfigForm): AxiosPromise<VaultAdminPublishConfig> => {
  return request({
    url: '/vault/admin/publish/config',
    method: 'put',
    data
  });
};

export const listVaultShares = (query?: VaultAdminShareQuery): AxiosPromise<PageResult<VaultAdminShare>> => {
  return request({
    url: '/vault/admin/publish/shares',
    method: 'get',
    params: query
  });
};

export const getVaultShareContent = (shareId: string): AxiosPromise<VaultAdminShareContent> => {
  return request({
    url: `/vault/admin/publish/shares/${shareId}/content`,
    method: 'get'
  });
};

export const revokeVaultShare = (shareId: string) => {
  return request({
    url: `/vault/admin/publish/shares/${shareId}/revoke`,
    method: 'post'
  });
};

export const deleteVaultShare = (shareId: string) => {
  return request({
    url: `/vault/admin/publish/shares/${shareId}`,
    method: 'delete'
  });
};

export const listVaultSites = (query?: VaultAdminSiteQuery): AxiosPromise<PageResult<VaultAdminSite>> => {
  return request({
    url: '/vault/admin/publish/sites',
    method: 'get',
    params: query
  });
};

export const getVaultSite = (siteId: string): AxiosPromise<VaultAdminSite> => {
  return request({
    url: `/vault/admin/publish/sites/${siteId}`,
    method: 'get'
  });
};

export const updateVaultSiteVisibility = (siteId: string, visibility: string): AxiosPromise<VaultAdminSite> => {
  return request({
    url: `/vault/admin/publish/sites/${siteId}/visibility`,
    method: 'put',
    data: { visibility }
  });
};

export const clearVaultSiteDomain = (siteId: string): AxiosPromise<VaultAdminSite> => {
  return request({
    url: `/vault/admin/publish/sites/${siteId}/domain`,
    method: 'delete'
  });
};

export const deleteVaultSite = (siteId: string) => {
  return request({
    url: `/vault/admin/publish/sites/${siteId}`,
    method: 'delete'
  });
};

export const listVaultSitePages = (siteId: string, query?: VaultAdminSitePageQuery): AxiosPromise<PageResult<VaultAdminSitePage>> => {
  return request({
    url: `/vault/admin/publish/sites/${siteId}/pages`,
    method: 'get',
    params: query
  });
};

export const getVaultSitePageContent = (siteId: string, pageId: string): AxiosPromise<VaultAdminSitePageContent> => {
  return request({
    url: `/vault/admin/publish/sites/${siteId}/pages/${pageId}/content`,
    method: 'get'
  });
};

export const removeVaultSitePage = (siteId: string, pageId: string) => {
  return request({
    url: `/vault/admin/publish/sites/${siteId}/pages/${pageId}`,
    method: 'delete'
  });
};

export const listVaultSiteAssets = (
  siteId: string,
  query?: VaultAdminPublishAssetQuery
): AxiosPromise<PageResult<VaultAdminPublishAsset>> => {
  return request({
    url: `/vault/admin/publish/sites/${siteId}/assets`,
    method: 'get',
    params: query
  });
};

export const listVaultSiteReleases = (siteId: string): AxiosPromise<VaultAdminSiteRelease[]> => {
  return request({
    url: `/vault/admin/publish/sites/${siteId}/releases`,
    method: 'get'
  });
};

export const getVaultSiteStats = (siteId: string, days = 14): AxiosPromise<VaultAdminSiteStats> => {
  return request({
    url: `/vault/admin/publish/sites/${siteId}/stats`,
    method: 'get',
    params: { days }
  });
};

export const downloadVaultPublishAssetBlob = (assetId: string) => {
  return request({
    url: `/vault/admin/publish/assets/${assetId}/content`,
    method: 'get',
    responseType: 'blob'
  });
};

export const listVaultReviews = (query?: VaultAdminReviewQuery): AxiosPromise<PageResult<VaultAdminReviewItem>> => {
  return request({
    url: '/vault/admin/publish/reviews',
    method: 'get',
    params: query
  });
};

export const approveVaultReview = (ownerType: 'share' | 'site', ownerId: string) => {
  return request({
    url: `/vault/admin/publish/reviews/${ownerType}/${ownerId}/approve`,
    method: 'post'
  });
};

export const rejectVaultReview = (ownerType: 'share' | 'site', ownerId: string, reason: string) => {
  return request({
    url: `/vault/admin/publish/reviews/${ownerType}/${ownerId}/reject`,
    method: 'post',
    data: { reason }
  });
};

export const listVaultReports = (query?: VaultAdminReportQuery): AxiosPromise<PageResult<VaultAdminReport>> => {
  return request({
    url: '/vault/admin/publish/reports',
    method: 'get',
    params: query
  });
};

export const handleVaultReport = (reportId: string, data: VaultAdminReportHandleForm) => {
  return request({
    url: `/vault/admin/publish/reports/${reportId}/handle`,
    method: 'post',
    data
  });
};

export const updateVaultUserBan = (userId: string, data: VaultAdminUserBanForm) => {
  return request({
    url: `/vault/admin/publish/users/${userId}/ban`,
    method: 'put',
    data
  });
};

export const listVaultSensitiveWords = (
  query?: VaultAdminSensitiveWordQuery
): AxiosPromise<PageResult<VaultAdminSensitiveWord>> => {
  return request({
    url: '/vault/admin/publish/sensitive-words',
    method: 'get',
    params: query
  });
};

export const createVaultSensitiveWord = (data: VaultAdminSensitiveWordForm): AxiosPromise<VaultAdminSensitiveWord> => {
  return request({
    url: '/vault/admin/publish/sensitive-words',
    method: 'post',
    data
  });
};

export const batchImportVaultSensitiveWords = (
  data: VaultAdminSensitiveWordBatchForm
): AxiosPromise<VaultAdminSensitiveWordBatchResult> => {
  return request({
    url: '/vault/admin/publish/sensitive-words/batch',
    method: 'post',
    data
  });
};

export const updateVaultSensitiveWord = (
  wordId: string,
  data: VaultAdminSensitiveWordForm
): AxiosPromise<VaultAdminSensitiveWord> => {
  return request({
    url: `/vault/admin/publish/sensitive-words/${wordId}`,
    method: 'put',
    data
  });
};

export const deleteVaultSensitiveWord = (wordId: string) => {
  return request({
    url: `/vault/admin/publish/sensitive-words/${wordId}`,
    method: 'delete'
  });
};
