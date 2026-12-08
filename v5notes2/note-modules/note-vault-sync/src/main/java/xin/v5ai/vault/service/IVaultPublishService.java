package xin.v5ai.vault.service;

import xin.v5ai.vault.domain.VaultPublishAsset;
import xin.v5ai.vault.domain.bo.VaultPublishSiteUpsertBo;
import xin.v5ai.vault.domain.bo.VaultSharePatchBo;
import xin.v5ai.vault.domain.bo.VaultShareUpsertBo;
import xin.v5ai.vault.domain.bo.VaultSitePublishBatchBo;
import xin.v5ai.vault.domain.vo.VaultDomainResolveVo;
import xin.v5ai.vault.domain.vo.VaultPublicPageVo;
import xin.v5ai.vault.domain.vo.VaultPublicSearchHitVo;
import xin.v5ai.vault.domain.vo.VaultPublicShareVo;
import xin.v5ai.vault.domain.vo.VaultPublicSiteVo;
import xin.v5ai.vault.domain.vo.VaultPublicUnlockVo;
import xin.v5ai.vault.domain.vo.VaultPublishFeaturesVo;
import xin.v5ai.vault.domain.vo.VaultPublishReleaseVo;
import xin.v5ai.vault.domain.vo.VaultPublishSiteVo;
import xin.v5ai.vault.domain.vo.VaultPublishStatsVo;
import xin.v5ai.vault.domain.vo.VaultShareVo;
import xin.v5ai.vault.domain.vo.VaultSitePublishResultVo;

import java.util.List;

public interface IVaultPublishService {

    VaultPublishFeaturesVo getFeatures();

    default VaultPublishFeaturesVo getFeatures(Long userId) {
        return getFeatures();
    }

    List<VaultShareVo> listShares(Long userId, String localVaultKey);

    VaultShareVo upsertShare(Long userId, VaultShareUpsertBo bo);

    VaultShareVo patchShare(Long userId, Long shareId, VaultSharePatchBo bo);

    void revokeShare(Long userId, Long shareId);

    int batchRevokeShares(Long userId, List<Long> shareIds);

    VaultPublishSiteVo getSiteByVault(Long userId, String localVaultKey);

    VaultPublishSiteVo upsertSite(Long userId, VaultPublishSiteUpsertBo bo);

    VaultSitePublishResultVo publishSiteBatch(Long userId, Long siteId, VaultSitePublishBatchBo bo);

    void deleteSite(Long userId, Long siteId);

    VaultPublishSiteVo resetSiteAccessKey(Long userId, Long siteId);

    VaultPublishSiteVo updateSiteDomain(Long userId, Long siteId, String customDomain);

    VaultPublishSiteVo verifySiteDomain(Long userId, Long siteId);

    List<VaultPublishReleaseVo> listSiteReleases(Long userId, Long siteId);

    VaultSitePublishResultVo rollbackSiteRelease(Long userId, Long siteId, Long releaseId);

    VaultPublishStatsVo getSiteStats(Long userId, Long siteId, int days);

    VaultPublishStatsVo getShareStats(Long userId, Long shareId, int days);

    VaultDomainResolveVo resolveCustomDomain(String host);

    VaultPublicShareVo getPublicShare(String token, String unlockToken);

    default VaultPublicShareVo getPublicShare(String token, String unlockToken, Long viewerUserId) {
        return getPublicShare(token, unlockToken);
    }

    VaultPublicUnlockVo unlockPublicShare(String token, String password, String clientIp);

    VaultPublicSiteVo getPublicSite(String slug, String unlockToken, String accessKey, Long viewerUserId);

    VaultPublicUnlockVo unlockPublicSite(String slug, String password, String accessKey, String clientIp);

    VaultPublicPageVo getPublicSitePage(String slug, String path, String unlockToken, String accessKey, Long viewerUserId);

    List<VaultPublicSearchHitVo> searchPublicSite(String slug, String query, Integer limit, String unlockToken, String accessKey, Long viewerUserId);

    VaultPublishAsset getPublicAsset(String ownerType, Long ownerId, String contentHash, String unlockToken, String accessKey, Long viewerUserId);

    void submitPublicReport(xin.v5ai.vault.domain.bo.VaultPublicReportBo bo, String clientIp);
}
