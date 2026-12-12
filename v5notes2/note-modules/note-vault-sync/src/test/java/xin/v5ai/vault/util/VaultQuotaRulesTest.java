package xin.v5ai.vault.util;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class VaultQuotaRulesTest {

    @Test
    void capacityRejectsPushWhenOverAndAllowsUnlimited() {
        assertTrue(VaultQuotaRules.wouldExceedCapacity(1000, 1, 1000));
        assertFalse(VaultQuotaRules.wouldExceedCapacity(900, 50, 1000));
        assertFalse(VaultQuotaRules.wouldExceedCapacity(10_000_000, 1_000_000, 0));
    }

    @Test
    void vaultLimitAllowsUnlimitedAndRejectsWhenReached() {
        assertFalse(VaultQuotaRules.wouldExceedVaults(1, 2));
        assertTrue(VaultQuotaRules.wouldExceedVaults(2, 2));
        assertFalse(VaultQuotaRules.wouldExceedVaults(100, 0));
    }

    @Test
    void noteLimitAllowsUnlimitedAndRejectsWhenReached() {
        assertFalse(VaultQuotaRules.wouldExceedNotes(4, 5));
        assertTrue(VaultQuotaRules.wouldExceedNotes(5, 5));
        assertFalse(VaultQuotaRules.wouldExceedNotes(100, 0));
    }

    @Test
    void defaultLimitsMatchFreeTierSpec() {
        assertEquals(512L * 1024 * 1024, VaultQuotaRules.DEFAULT_QUOTA_BYTES);
        assertEquals(2, VaultQuotaRules.DEFAULT_VAULT_LIMIT);
        assertEquals(5, VaultQuotaRules.DEFAULT_NOTE_LIMIT);
        assertEquals(10L * 1024 * 1024, VaultQuotaRules.DEFAULT_MAX_FILE_BYTES);
    }

    @Test
    void fileTooLargeAllowsUnlimitedWhenLimitIsZero() {
        assertTrue(VaultQuotaRules.tooLarge(VaultQuotaRules.DEFAULT_MAX_FILE_BYTES + 1,
            VaultQuotaRules.DEFAULT_MAX_FILE_BYTES));
        assertFalse(VaultQuotaRules.tooLarge(10, VaultQuotaRules.DEFAULT_MAX_FILE_BYTES));
        assertFalse(VaultQuotaRules.tooLarge(500L * 1024 * 1024, 0));
    }
}
