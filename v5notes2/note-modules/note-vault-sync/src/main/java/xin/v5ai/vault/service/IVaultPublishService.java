package xin.v5ai.vault.service;

import xin.v5ai.vault.domain.VaultPublishAsset;
import xin.v5ai.vault.domain.bo.VaultPublishSiteUpsertBo;
import xin.v5ai.vault.domain.bo.VaultSharePatchBo;
import xin.v5ai.vault.domain.bo.VaultShareUpsertBo;
import xin.v5ai.vault.domain.bo.VaultSitePublishBatchBo;
import xin.v5ai.vault.domain.vo.VaultPublicPageVo;
import xin.v5ai.vault.domain.vo.VaultPublicShareVo;
import xin.v5ai.vault.domain.vo.VaultPublicSiteVo;
import xin.v5ai.vault.domain.vo.VaultPublicUnlockVo;
import xin.v5ai.vault.domain.vo.VaultPublishFeaturesVo;
import xin.v5ai.vault.domain.vo.VaultPublishSiteVo;
import xin.v5ai.vault.domain.vo.VaultShareVo;
import xin.v5ai.vault.domain.vo.VaultSitePublishResultVo;

import java.util.List;

public interface IVaultPublishService {

    VaultPublishFeaturesVo getFeatures();

    List<VaultShareVo> listShares(Long userId, String localVaultKey);

    VaultShareVo upsertShare(Long userId, VaultShareUpsertBo bo);

    VaultShareVo patchShare(Long userId, Long shareId, VaultSharePatchBo bo);

    void revokeShare(Long userId, Long shareId);

    VaultPublishSiteVo getSiteByVault(Long userId, String localVaultKey);

    VaultPublishSiteVo upsertSite(Long userId, VaultPublishSiteUpsertBo bo);

    VaultSitePublishResultVo publishSiteBatch(Long userId, Long siteId, VaultSitePublishBatchBo bo);

    void deleteSite(Long userId, Long siteId);

    VaultPublicShareVo getPublicShare(String token, String unlockToken);

    VaultPublicUnlockVo unlockPublicShare(String token, String password);

    VaultPublicSiteVo getPublicSite(String slug, String unlockToken, Long viewerUserId);

    VaultPublicUnlockVo unlockPublicSite(String slug, String password);

    VaultPublicPageVo getPublicSitePage(String slug, String path, String unlockToken, Long viewerUserId);

    VaultPublishAsset getPublicAsset(String ownerType, Long ownerId, String contentHash, String unlockToken, Long viewerUserId);
}
