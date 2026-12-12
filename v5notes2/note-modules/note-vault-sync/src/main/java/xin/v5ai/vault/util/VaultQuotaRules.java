package xin.v5ai.vault.util;

/**
 * Vault sync quota policy (design §8.3).
 * Defaults keep sync usable for smoke; full billing field persistence remains deferred.
 */
public final class VaultQuotaRules {

    /** Default sync capacity when no plan row exists (512 MB). */
    public static final long DEFAULT_QUOTA_BYTES = 512L * 1024 * 1024;

    /** Default max cloud vaults per user (0 means unlimited). */
    public static final int DEFAULT_VAULT_LIMIT = 2;

    /** Default max cloud notes per user (0 means unlimited). */
    public static final int DEFAULT_NOTE_LIMIT = 5;

    /** Single-file soft limit (10 MB). */
    public static final long DEFAULT_MAX_FILE_BYTES = 10L * 1024 * 1024;

    private VaultQuotaRules() {
    }

    public static boolean wouldExceedCapacity(long usedBytes, long incomingDelta, long quotaBytes) {
        if (quotaBytes <= 0) {
            return false;
        }
        long next = usedBytes + Math.max(0, incomingDelta);
        return next > quotaBytes;
    }

    /** Returns true when creating another cloud vault would exceed the user's vault limit (0 = unlimited). */
    public static boolean wouldExceedVaults(long vaultUsed, int vaultLimit) {
        if (vaultLimit <= 0) {
            return false;
        }
        return vaultUsed >= vaultLimit;
    }

    /** Returns true when creating another cloud note would exceed the user's note limit (0 = unlimited). */
    public static boolean wouldExceedNotes(long noteUsed, int noteLimit) {
        if (noteLimit <= 0) {
            return false;
        }
        return noteUsed >= noteLimit;
    }

    public static boolean tooLarge(long sizeBytes, long maxFileBytes) {
        if (maxFileBytes <= 0) {
            return false;
        }
        return sizeBytes > maxFileBytes;
    }
}
