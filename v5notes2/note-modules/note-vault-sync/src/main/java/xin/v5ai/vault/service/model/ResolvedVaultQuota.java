package xin.v5ai.vault.service.model;

/**
 * 解析后的用户生效配额（全局默认 + 未过期用户覆盖）。
 */
public record ResolvedVaultQuota(
    long quotaBytes,
    int vaultLimit,
    int noteLimit,
    long maxFileBytes,
    String planName,
    boolean overridden,
    boolean limited
) {
    public ResolvedVaultQuota(
        long quotaBytes,
        int vaultLimit,
        int noteLimit,
        long maxFileBytes,
        String planName,
        boolean overridden
    ) {
        this(
            quotaBytes,
            vaultLimit,
            noteLimit,
            maxFileBytes,
            planName,
            overridden,
            quotaBytes > 0 || vaultLimit > 0 || noteLimit > 0 || maxFileBytes > 0
        );
    }
}
