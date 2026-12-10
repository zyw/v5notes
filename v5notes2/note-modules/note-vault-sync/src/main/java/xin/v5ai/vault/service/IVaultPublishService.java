package xin.v5ai.vault.service;

import xin.v5ai.vault.domain.VaultPublishAsset;
import xin.v5ai.vault.domain.bo.*;
import xin.v5ai.vault.domain.vo.*;

import java.io.IOException;
import java.io.OutputStream;
import java.util.List;

public interface IVaultPublishService {

    VaultPublishFeaturesVo getFeatures();

    default VaultPublishFeaturesVo getFeatures(Long userId) {
        return getFeatures();
    }

    List<VaultShareVo> listShares(Long userId, String localVaultKey);

    default List<VaultShareVo> listShares(Long userId, String localVaultKey, Long vaultId) {
        return listShares(userId, localVaultKey);
    }

    VaultShareVo upsertShare(Long userId, VaultShareUpsertBo bo);

    VaultShareVo patchShare(Long userId, Long shareId, VaultSharePatchBo bo);

    void revokeShare(Long userId, Long shareId);

    int batchRevokeShares(Long userId, List<Long> shareIds);

    VaultPublishSiteVo getSiteByVault(Long userId, String localVaultKey);

    default VaultPublishSiteVo getSiteByVault(Long userId, String localVaultKey, Long vaultId) {
        return getSiteByVault(userId, localVaultKey);
    }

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

    default VaultPublishAsset getPublicAssetMeta(String ownerType, Long ownerId, String contentHash, String unlockToken, String accessKey, Long viewerUserId) {
        return getPublicAsset(ownerType, ownerId, contentHash, unlockToken, accessKey, viewerUserId);
    }

    default void streamPublicAsset(VaultPublishAsset asset, long offset, long length, OutputStream out) throws IOException {
        if (asset == null || length <= 0) {
            return;
        }
        byte[] data = asset.getContent();
        if (data == null || offset >= data.length) {
            return;
        }
        int start = (int) Math.max(0L, offset);
        int remaining = (int) Math.min(length, data.length - start);
        int chunkSize = 16 * 1024;
        while (remaining > 0) {
            int toWrite = Math.min(chunkSize, remaining);
            out.write(data, start, toWrite);
            start += toWrite;
            remaining -= toWrite;
        }
    }

    void submitPublicReport(VaultPublicReportBo bo, String clientIp);
}
