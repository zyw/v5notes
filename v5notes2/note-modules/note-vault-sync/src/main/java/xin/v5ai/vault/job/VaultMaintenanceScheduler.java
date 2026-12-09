package xin.v5ai.vault.job;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import xin.v5ai.vault.domain.vo.admin.VaultCleanupResultVo;
import xin.v5ai.vault.service.IVaultAdminService;

/**
 * 定时回收 Vault 孤儿附件与过期墓碑，避免仅依赖管理端手动清理导致存储持续增长。
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class VaultMaintenanceScheduler {

    private final IVaultAdminService adminService;

    @Value("${v5notes.vault.maintenance.auto-cleanup-enabled:true}")
    private boolean autoCleanupEnabled;

    /** 每日凌晨 03:30 执行孤儿附件与过期墓碑回收（避开 03:10 笔记回收站清理）。 */
    @Scheduled(cron = "${v5notes.vault.maintenance.cleanup-cron:0 30 3 * * ?}")
    public void runDailyCleanup() {
        if (!autoCleanupEnabled) {
            return;
        }
        try {
            VaultCleanupResultVo orphans = adminService.cleanupOrphanAssets();
            log.info("[VaultMaintenanceScheduler] 孤儿附件回收完成: cleaned={}, failed={}, freedBytes={}",
                orphans.getCleanedCount(), orphans.getFailedCount(), orphans.getFreedBytes());
        } catch (Exception ex) {
            log.warn("[VaultMaintenanceScheduler] 孤儿附件回收异常: {}", ex.getMessage(), ex);
        }
        try {
            VaultCleanupResultVo tombstones = adminService.cleanupExpiredTombstones();
            log.info("[VaultMaintenanceScheduler] 过期墓碑清理完成: cleaned={}, failed={}",
                tombstones.getCleanedCount(), tombstones.getFailedCount());
        } catch (Exception ex) {
            log.warn("[VaultMaintenanceScheduler] 过期墓碑清理异常: {}", ex.getMessage(), ex);
        }
    }
}
