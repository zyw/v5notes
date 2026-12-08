package xin.v5ai.vault.service;

import xin.v5ai.common.core.domain.PageResult;
import xin.v5ai.common.mybatis.core.page.PageQuery;
import xin.v5ai.vault.domain.VaultPublishAsset;
import xin.v5ai.vault.domain.bo.admin.VaultAdminPublishConfigBo;
import xin.v5ai.vault.domain.vo.VaultPublishStatsVo;
import xin.v5ai.vault.domain.vo.admin.VaultAdminPublishAssetVo;
import xin.v5ai.vault.domain.vo.admin.VaultAdminPublishConfigVo;
import xin.v5ai.vault.domain.vo.admin.VaultAdminShareContentVo;
import xin.v5ai.vault.domain.vo.admin.VaultAdminShareVo;
import xin.v5ai.vault.domain.vo.admin.VaultAdminSitePageContentVo;
import xin.v5ai.vault.domain.vo.admin.VaultAdminSitePageVo;
import xin.v5ai.vault.domain.vo.admin.VaultAdminSiteReleaseVo;
import xin.v5ai.vault.domain.vo.admin.VaultAdminSiteVo;

import java.util.List;

/**
 * 管理端 Vault 发布与分享治理服务。
 */
public interface IVaultAdminPublishService {

    VaultAdminPublishConfigVo getConfig();

    VaultAdminPublishConfigVo updateConfig(VaultAdminPublishConfigBo bo);

    PageResult<VaultAdminShareVo> listShares(String keyword, String status, Boolean hasPassword, PageQuery pageQuery);

    VaultAdminShareContentVo getShareContent(Long shareId);

    void revokeShare(Long shareId);

    void deleteShare(Long shareId);

    PageResult<VaultAdminSiteVo> listSites(String keyword, String visibility, PageQuery pageQuery);

    VaultAdminSiteVo getSite(Long siteId);

    VaultAdminSiteVo updateSiteVisibility(Long siteId, String visibility);

    VaultAdminSiteVo clearSiteDomain(Long siteId);

    void deleteSite(Long siteId);

    PageResult<VaultAdminSitePageVo> listSitePages(Long siteId, String keyword, PageQuery pageQuery);

    VaultAdminSitePageContentVo getSitePageContent(Long siteId, Long pageId);

    void removeSitePage(Long siteId, Long pageId);

    PageResult<VaultAdminPublishAssetVo> listSiteAssets(Long siteId, String keyword, PageQuery pageQuery);

    List<VaultAdminSiteReleaseVo> listSiteReleases(Long siteId);

    VaultPublishStatsVo getSiteStats(Long siteId, int days);

    VaultPublishAsset requirePublishAssetForAdminRead(Long assetId);

    PageResult<xin.v5ai.vault.domain.vo.admin.VaultAdminReviewItemVo> listReviews(String ownerType, String reviewStatus, String keyword, PageQuery pageQuery);

    void approveReview(String ownerType, Long ownerId, Long reviewerId);

    void rejectReview(String ownerType, Long ownerId, String reason, Long reviewerId);

    PageResult<xin.v5ai.vault.domain.vo.admin.VaultAdminReportVo> listReports(String status, String ownerType, String reasonType, String keyword, PageQuery pageQuery);

    void handleReport(Long reportId, xin.v5ai.vault.domain.bo.admin.VaultAdminReportHandleBo bo, Long handlerId);

    void updateUserPublishBan(Long userId, xin.v5ai.vault.domain.bo.admin.VaultAdminUserBanBo bo, Long operatorId);

    PageResult<xin.v5ai.vault.domain.vo.admin.VaultAdminSensitiveWordVo> listSensitiveWords(
        String keyword, String action, String category, Boolean enabled, PageQuery pageQuery);

    xin.v5ai.vault.domain.vo.admin.VaultAdminSensitiveWordVo createSensitiveWord(
        xin.v5ai.vault.domain.bo.admin.VaultAdminSensitiveWordBo bo);

    java.util.Map<String, Object> batchImportSensitiveWords(
        xin.v5ai.vault.domain.bo.admin.VaultAdminSensitiveWordBatchBo bo);

    xin.v5ai.vault.domain.vo.admin.VaultAdminSensitiveWordVo updateSensitiveWord(
        Long wordId, xin.v5ai.vault.domain.bo.admin.VaultAdminSensitiveWordBo bo);

    void deleteSensitiveWord(Long wordId);
}
