package xin.v5ai.vault.controller.admin;

import cn.dev33.satoken.annotation.SaCheckPermission;
import lombok.RequiredArgsConstructor;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import xin.v5ai.common.core.domain.R;
import xin.v5ai.common.log.annotation.Log;
import xin.v5ai.common.log.enums.BusinessType;
import xin.v5ai.common.redis.annotation.RepeatSubmit;
import xin.v5ai.common.web.core.BaseController;
import xin.v5ai.vault.domain.vo.admin.VaultCleanupResultVo;
import xin.v5ai.vault.domain.vo.admin.VaultMaintenanceStatsVo;
import xin.v5ai.vault.service.IVaultAdminService;

/**
 * 管理端 Vault 存储维护（孤儿附件与过期墓碑清理，P2）。
 */
@Validated
@RequiredArgsConstructor
@RestController
@RequestMapping("/vault/admin/maintenance")
public class VaultAdminMaintenanceController extends BaseController {

    private final IVaultAdminService adminService;
    private final org.springframework.beans.factory.ObjectProvider<xin.v5ai.vault.service.IVaultAssetService> assetServiceProvider;
    private final org.springframework.beans.factory.ObjectProvider<xin.v5ai.vault.service.IVaultPublishService> publishServiceProvider;

    @SaCheckPermission("vault:maintenance:run")
    @GetMapping("/stats")
    public R<VaultMaintenanceStatsVo> stats() {
        return R.ok(adminService.getMaintenanceStats());
    }

    @SaCheckPermission("vault:maintenance:run")
    @Log(title = "Vault孤儿附件回收", businessType = BusinessType.CLEAN)
    @RepeatSubmit()
    @PostMapping("/cleanup-orphan-assets")
    public R<VaultCleanupResultVo> cleanupOrphanAssets() {
        return R.ok(adminService.cleanupOrphanAssets());
    }

    @SaCheckPermission("vault:maintenance:run")
    @Log(title = "Vault过期墓碑清理", businessType = BusinessType.CLEAN)
    @RepeatSubmit()
    @PostMapping("/cleanup-tombstones")
    public R<VaultCleanupResultVo> cleanupTombstones() {
        return R.ok(adminService.cleanupExpiredTombstones());
    }

    @SaCheckPermission("vault:maintenance:run")
    @Log(title = "Vault直传待确认记录清理", businessType = BusinessType.CLEAN)
    @RepeatSubmit()
    @PostMapping("/cleanup-pending-uploads")
    public R<java.util.Map<String, Integer>> cleanupPendingUploads() {
        xin.v5ai.vault.service.IVaultAssetService assetService = assetServiceProvider.getIfAvailable();
        int cleaned = assetService == null ? 0 : assetService.cleanExpiredPendingUploads();
        return R.ok(java.util.Map.of("cleanedCount", cleaned));
    }

    @SaCheckPermission("vault:maintenance:run")
    @Log(title = "Vault公开附件迁移至对象存储", businessType = BusinessType.UPDATE)
    @RepeatSubmit()
    @PostMapping("/migrate-publish-assets")
    public R<xin.v5ai.vault.service.IVaultPublishService.PublishAssetMigrationResult> migratePublishAssets(
        @org.springframework.web.bind.annotation.RequestParam(value = "batchSize", defaultValue = "100") int batchSize) {
        xin.v5ai.vault.service.IVaultPublishService publishService = publishServiceProvider.getIfAvailable();
        if (publishService == null) {
            return R.ok(new xin.v5ai.vault.service.IVaultPublishService.PublishAssetMigrationResult(0, 0, 0));
        }
        return R.ok(publishService.migrateDbAssetsToOss(batchSize));
    }
}
