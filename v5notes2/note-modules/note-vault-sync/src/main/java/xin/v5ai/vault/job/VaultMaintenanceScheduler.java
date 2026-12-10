package xin.v5ai.vault.job;

import lombok.extern.slf4j.Slf4j;
import org.redisson.api.RLock;
import org.redisson.api.RedissonClient;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import xin.v5ai.vault.domain.vo.admin.VaultCleanupResultVo;
import xin.v5ai.vault.service.IVaultAdminService;

import java.util.concurrent.TimeUnit;

/**
 * 定时回收 Vault 孤儿附件与过期墓碑，避免仅依赖管理端手动清理导致存储持续增长。
 */
@Slf4j
@Component
public class VaultMaintenanceScheduler {

    private static final String DAILY_CLEANUP_LOCK_KEY = "vault:maintenance:daily-cleanup";

    private final IVaultAdminService adminService;
    private final ObjectProvider<RedissonClient> redissonClientProvider;

    public VaultMaintenanceScheduler(IVaultAdminService adminService) {
        this(adminService, null);
    }

    @Autowired
    public VaultMaintenanceScheduler(IVaultAdminService adminService,
                                     ObjectProvider<RedissonClient> redissonClientProvider) {
        this.adminService = adminService;
        this.redissonClientProvider = redissonClientProvider;
    }

    @Value("${v5notes.vault.maintenance.auto-cleanup-enabled:true}")
    private boolean autoCleanupEnabled;

    /** 每日凌晨 03:30 执行孤儿附件与过期墓碑回收（避开 03:10 笔记回收站清理）。 */
    @Scheduled(cron = "${v5notes.vault.maintenance.cleanup-cron:0 30 3 * * ?}")
    public void runDailyCleanup() {
        if (!autoCleanupEnabled) {
            return;
        }
        RedissonClient redisson = redissonClientProvider == null ? null : redissonClientProvider.getIfAvailable();
        RLock lock = redisson == null ? null : redisson.getLock(DAILY_CLEANUP_LOCK_KEY);
        boolean locked = false;
        if (lock != null) {
            try {
                locked = lock.tryLock(0, 30, TimeUnit.MINUTES);
                if (!locked) {
                    log.debug("[VaultMaintenanceScheduler] 其他实例正在执行日常清理，跳过本轮");
                    return;
                }
            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
                return;
            } catch (Exception ex) {
                log.warn("[VaultMaintenanceScheduler] 获取分布式锁异常，跳过本轮: {}", ex.getMessage());
                return;
            }
        }
        try {
            try {
                VaultCleanupResultVo orphans = adminService.cleanupOrphanAssets();
                log.info("[VaultMaintenanceScheduler] 孤儿附件回收完成: deleted={}, failed={}, freedBytes={}",
                    orphans.getDeletedCount(), orphans.getFailedCount(), orphans.getFreedBytes());
            } catch (Exception ex) {
                log.warn("[VaultMaintenanceScheduler] 孤儿附件回收异常: {}", ex.getMessage(), ex);
            }
            try {
                VaultCleanupResultVo tombstones = adminService.cleanupExpiredTombstones();
                log.info("[VaultMaintenanceScheduler] 过期墓碑清理完成: deleted={}, failed={}",
                    tombstones.getDeletedCount(), tombstones.getFailedCount());
            } catch (Exception ex) {
                log.warn("[VaultMaintenanceScheduler] 过期墓碑清理异常: {}", ex.getMessage(), ex);
            }
        } finally {
            if (locked && lock != null && lock.isHeldByCurrentThread()) {
                try {
                    lock.unlock();
                } catch (Exception ignored) {
                }
            }
        }
    }
}
