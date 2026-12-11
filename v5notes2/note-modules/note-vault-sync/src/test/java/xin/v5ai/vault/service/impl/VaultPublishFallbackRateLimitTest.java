package xin.v5ai.vault.service.impl;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import tools.jackson.databind.json.JsonMapper;
import xin.v5ai.vault.VaultErrorCodes;
import xin.v5ai.vault.exception.VaultBusinessException;
import xin.v5ai.vault.mapper.VaultAdminMapper;
import xin.v5ai.vault.mapper.VaultPublishAssetMapper;
import xin.v5ai.vault.mapper.VaultPublishDailyStatMapper;
import xin.v5ai.vault.mapper.VaultPublishPageMapper;
import xin.v5ai.vault.mapper.VaultPublishReleaseMapper;
import xin.v5ai.vault.mapper.VaultPublishSiteMapper;
import xin.v5ai.vault.mapper.VaultShareNoteMapper;
import xin.v5ai.vault.util.VaultDomainDnsVerifier;

import static org.junit.jupiter.api.Assertions.*;

@ExtendWith(MockitoExtension.class)
class VaultPublishFallbackRateLimitTest {

    @Mock
    private VaultShareNoteMapper shareNoteMapper;
    @Mock
    private VaultPublishSiteMapper publishSiteMapper;
    @Mock
    private VaultPublishPageMapper publishPageMapper;
    @Mock
    private VaultPublishAssetMapper publishAssetMapper;
    @Mock
    private VaultPublishReleaseMapper publishReleaseMapper;
    @Mock
    private VaultPublishDailyStatMapper publishDailyStatMapper;
    @Mock
    private VaultAdminMapper adminMapper;
    @Mock
    private VaultDomainDnsVerifier dnsVerifier;

    private VaultPublishServiceImpl service;

    @BeforeEach
    void setUp() {
        service = new VaultPublishServiceImpl(
            shareNoteMapper,
            publishSiteMapper,
            publishPageMapper,
            publishAssetMapper,
            publishReleaseMapper,
            publishDailyStatMapper,
            adminMapper,
            JsonMapper.builder().build(),
            dnsVerifier
        );
    }

    @Test
    void enforcesSlidingWindowAndRecoversAfterWindowExpires() {
        long t0 = 1_000_000L;
        service.enforceFallbackSlidingWindow("k1", 2, 1_000L, t0, "too fast");
        service.enforceFallbackSlidingWindow("k1", 2, 1_000L, t0 + 500L, "too fast");

        VaultBusinessException ex = assertThrows(
            VaultBusinessException.class,
            () -> service.enforceFallbackSlidingWindow("k1", 2, 1_000L, t0 + 900L, "too fast")
        );
        assertEquals(429, ex.getHttpStatus());
        assertEquals(VaultErrorCodes.RATE_LIMITED, ex.getBusinessCode());

        // Past the 1000ms window from t0, the oldest entry expires and the request succeeds.
        assertDoesNotThrow(() -> service.enforceFallbackSlidingWindow("k1", 2, 1_000L, t0 + 1_001L, "too fast"));
    }

    @Test
    void prunesExpiredAndCapsFallbackRateWindowKeys() {
        long base = 10_000_000L;
        int maxKeys = VaultPublishServiceImpl.MAX_FALLBACK_RATE_KEYS;

        // Fill up to capacity with short-lived entries.
        for (int i = 0; i < maxKeys; i++) {
            service.enforceFallbackSlidingWindow("expired:" + i, 5, 1_000L, base, "too fast");
        }
        assertEquals(maxKeys, service.getFallbackRateWindowSize());

        // Inserting a new key after expiration should prune all expired buckets.
        service.enforceFallbackSlidingWindow("fresh:1", 5, 60_000L, base + 5_000L, "too fast");
        assertEquals(1, service.getFallbackRateWindowSize());

        // Fill beyond capacity with active (non-expired) keys; size must stay bounded.
        for (int i = 0; i < maxKeys + 128; i++) {
            service.enforceFallbackSlidingWindow("active:" + i, 5, 60_000L, base + 5_000L + i, "too fast");
        }
        assertTrue(
            service.getFallbackRateWindowSize() <= maxKeys,
            "fallbackRateWindows size should stay bounded by MAX_FALLBACK_RATE_KEYS"
        );
    }
}
