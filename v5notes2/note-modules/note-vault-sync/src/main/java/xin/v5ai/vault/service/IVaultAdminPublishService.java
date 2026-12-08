package xin.v5ai.vault.service;

import xin.v5ai.common.core.domain.PageResult;
import xin.v5ai.common.mybatis.core.page.PageQuery;
import xin.v5ai.vault.domain.VaultPublishAsset;
import xin.v5ai.vault.domain.bo.admin.*;
import xin.v5ai.vault.domain.vo.VaultPublishStatsVo;
import xin.v5ai.vault.domain.vo.admin.*;

import java.util.List;
import java.util.Map;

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

    PageResult<VaultAdminReviewItemVo> listReviews(String ownerType, String reviewStatus, String keyword, PageQuery pageQuery);

    void approveReview(String ownerType, Long ownerId, Long reviewerId);

    void rejectReview(String ownerType, Long ownerId, String reason, Long reviewerId);

    PageResult<VaultAdminReportVo> listReports(String status, String ownerType, String reasonType, String keyword, PageQuery pageQuery);

    void handleReport(Long reportId, VaultAdminReportHandleBo bo, Long handlerId);

    void updateUserPublishBan(Long userId, VaultAdminUserBanBo bo, Long operatorId);

    PageResult<VaultAdminSensitiveWordVo> listSensitiveWords(
        String keyword, String action, String category, Boolean enabled, PageQuery pageQuery);

    VaultAdminSensitiveWordVo createSensitiveWord(VaultAdminSensitiveWordBo bo);

    Map<String, Object> batchImportSensitiveWords(VaultAdminSensitiveWordBatchBo bo);

    VaultAdminSensitiveWordVo updateSensitiveWord(Long wordId, VaultAdminSensitiveWordBo bo);

    void deleteSensitiveWord(Long wordId);
}
