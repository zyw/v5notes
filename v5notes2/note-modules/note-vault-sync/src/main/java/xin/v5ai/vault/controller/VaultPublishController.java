package xin.v5ai.vault.controller;

import cn.dev33.satoken.annotation.SaCheckLogin;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import xin.v5ai.common.core.constant.HttpStatus;
import xin.v5ai.common.core.domain.R;
import xin.v5ai.common.satoken.utils.LoginHelper;
import xin.v5ai.common.web.core.BaseController;
import xin.v5ai.vault.VaultErrorCodes;
import xin.v5ai.vault.domain.bo.VaultPublishSiteUpsertBo;
import xin.v5ai.vault.domain.bo.VaultShareBatchRevokeBo;
import xin.v5ai.vault.domain.bo.VaultSharePatchBo;
import xin.v5ai.vault.domain.bo.VaultShareUpsertBo;
import xin.v5ai.vault.domain.bo.VaultSiteDomainBo;
import xin.v5ai.vault.domain.bo.VaultSitePublishBatchBo;
import xin.v5ai.vault.domain.vo.VaultPublishFeaturesVo;
import xin.v5ai.vault.domain.vo.VaultPublishReleaseVo;
import xin.v5ai.vault.domain.vo.VaultPublishSiteVo;
import xin.v5ai.vault.domain.vo.VaultPublishStatsVo;
import xin.v5ai.vault.domain.vo.VaultShareVo;
import xin.v5ai.vault.domain.vo.VaultSitePublishResultVo;
import xin.v5ai.vault.exception.VaultBusinessException;
import xin.v5ai.vault.service.IVaultPublishService;

import java.util.List;
import java.util.Map;

@SaCheckLogin
@RequiredArgsConstructor
@RestController
@RequestMapping("/vault/v1")
public class VaultPublishController extends BaseController {

    private final IVaultPublishService publishService;

    @GetMapping("/publish/features")
    public R<VaultPublishFeaturesVo> features() {
        return R.ok(publishService.getFeatures(LoginHelper.getUserId()));
    }

    @GetMapping("/shares")
    public R<List<VaultShareVo>> listShares(@RequestParam(value = "localVaultKey", required = false) String localVaultKey,
                                            @RequestParam(value = "vaultId", required = false) String vaultId) {
        return R.ok(publishService.listShares(LoginHelper.getUserId(), localVaultKey, parseOptionalId(vaultId, "vaultId")));
    }

    @PostMapping("/shares")
    public R<VaultShareVo> upsertShare(@Valid @RequestBody VaultShareUpsertBo bo) {
        return R.ok(publishService.upsertShare(LoginHelper.getUserId(), bo));
    }

    @PatchMapping("/shares/{shareId}")
    public R<VaultShareVo> patchShare(@PathVariable String shareId, @Valid @RequestBody VaultSharePatchBo bo) {
        return R.ok(publishService.patchShare(LoginHelper.getUserId(), parseId(shareId, "shareId"), bo));
    }

    @DeleteMapping("/shares/{shareId}")
    public R<Void> revokeShare(@PathVariable String shareId) {
        publishService.revokeShare(LoginHelper.getUserId(), parseId(shareId, "shareId"));
        return R.ok();
    }

    @PostMapping("/shares/batch-revoke")
    public R<Map<String, Integer>> batchRevokeShares(@Valid @RequestBody VaultShareBatchRevokeBo bo) {
        List<Long> ids = bo.getShareIds().stream().map(id -> parseId(id, "shareIds")).toList();
        int revoked = publishService.batchRevokeShares(LoginHelper.getUserId(), ids);
        return R.ok(Map.of("revokedCount", revoked));
    }

    @GetMapping("/sites/by-vault")
    public R<VaultPublishSiteVo> getSiteByVault(@RequestParam("localVaultKey") String localVaultKey,
                                                @RequestParam(value = "vaultId", required = false) String vaultId) {
        return R.ok(publishService.getSiteByVault(LoginHelper.getUserId(), localVaultKey, parseOptionalId(vaultId, "vaultId")));
    }

    @PutMapping("/sites")
    public R<VaultPublishSiteVo> upsertSite(@Valid @RequestBody VaultPublishSiteUpsertBo bo) {
        return R.ok(publishService.upsertSite(LoginHelper.getUserId(), bo));
    }

    @PostMapping("/sites/{siteId}/publish")
    public R<VaultSitePublishResultVo> publishSiteBatch(@PathVariable String siteId,
                                                        @Valid @RequestBody VaultSitePublishBatchBo bo) {
        return R.ok(publishService.publishSiteBatch(LoginHelper.getUserId(), parseId(siteId, "siteId"), bo));
    }

    @DeleteMapping("/sites/{siteId}")
    public R<Void> deleteSite(@PathVariable String siteId) {
        publishService.deleteSite(LoginHelper.getUserId(), parseId(siteId, "siteId"));
        return R.ok();
    }

    @PostMapping("/sites/{siteId}/reset-access-key")
    public R<VaultPublishSiteVo> resetSiteAccessKey(@PathVariable String siteId) {
        return R.ok(publishService.resetSiteAccessKey(LoginHelper.getUserId(), parseId(siteId, "siteId")));
    }

    @PutMapping("/sites/{siteId}/domain")
    public R<VaultPublishSiteVo> updateSiteDomain(@PathVariable String siteId, @Valid @RequestBody VaultSiteDomainBo bo) {
        return R.ok(publishService.updateSiteDomain(LoginHelper.getUserId(), parseId(siteId, "siteId"), bo.getCustomDomain()));
    }

    @PostMapping("/sites/{siteId}/domain/verify")
    public R<VaultPublishSiteVo> verifySiteDomain(@PathVariable String siteId) {
        return R.ok(publishService.verifySiteDomain(LoginHelper.getUserId(), parseId(siteId, "siteId")));
    }

    @GetMapping("/sites/{siteId}/releases")
    public R<List<VaultPublishReleaseVo>> listSiteReleases(@PathVariable String siteId) {
        return R.ok(publishService.listSiteReleases(LoginHelper.getUserId(), parseId(siteId, "siteId")));
    }

    @PostMapping("/sites/{siteId}/releases/{releaseId}/rollback")
    public R<VaultSitePublishResultVo> rollbackSiteRelease(@PathVariable String siteId, @PathVariable String releaseId) {
        return R.ok(publishService.rollbackSiteRelease(
            LoginHelper.getUserId(),
            parseId(siteId, "siteId"),
            parseId(releaseId, "releaseId")
        ));
    }

    @GetMapping("/sites/{siteId}/stats")
    public R<VaultPublishStatsVo> getSiteStats(@PathVariable String siteId,
                                               @RequestParam(value = "days", defaultValue = "14") int days) {
        return R.ok(publishService.getSiteStats(LoginHelper.getUserId(), parseId(siteId, "siteId"), days));
    }

    @GetMapping("/shares/{shareId}/stats")
    public R<VaultPublishStatsVo> getShareStats(@PathVariable String shareId,
                                                @RequestParam(value = "days", defaultValue = "14") int days) {
        return R.ok(publishService.getShareStats(LoginHelper.getUserId(), parseId(shareId, "shareId"), days));
    }

    /**
     * 申请公开资源（单篇分享 / 站点发布）的对象存储预签名直传。
     */
    @PostMapping("/publish/assets/presign")
    public R<xin.v5ai.vault.domain.vo.VaultAssetPresignUploadVo> presignPublishAsset(
        @Valid @RequestBody xin.v5ai.vault.domain.bo.VaultPublishAssetPresignBo bo) throws Exception {
        return R.ok(publishService.presignPublishAsset(LoginHelper.getUserId(), bo));
    }

    /**
     * 确认公开资源直传完成并落库元数据。
     */
    @PostMapping("/publish/assets/commit")
    public R<xin.v5ai.vault.domain.vo.VaultPublicAssetVo> commitPublishAsset(
        @Valid @RequestBody xin.v5ai.vault.domain.bo.VaultPublishAssetCommitBo bo) throws Exception {
        return R.ok(publishService.commitPublishAsset(LoginHelper.getUserId(), bo));
    }

    private static Long parseId(String raw, String field) {
        try {
            return Long.parseLong(raw);
        } catch (NumberFormatException ex) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, field + " 无效");
        }
    }

    private static Long parseOptionalId(String raw, String field) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        return parseId(raw.trim(), field);
    }
}
