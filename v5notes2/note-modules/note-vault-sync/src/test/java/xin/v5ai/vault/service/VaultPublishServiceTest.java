package xin.v5ai.vault.service;

import cn.hutool.crypto.digest.BCrypt;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.dao.DataIntegrityViolationException;
import tools.jackson.databind.json.JsonMapper;
import xin.v5ai.vault.VaultErrorCodes;
import xin.v5ai.vault.domain.VaultPublishDailyStat;
import xin.v5ai.vault.domain.VaultPublishPage;
import xin.v5ai.vault.domain.VaultPublishRelease;
import xin.v5ai.vault.domain.VaultPublishSite;
import xin.v5ai.vault.domain.VaultShareNote;
import xin.v5ai.vault.domain.bo.VaultPublishAssetUploadBo;
import xin.v5ai.vault.domain.bo.VaultPublishSiteUpsertBo;
import xin.v5ai.vault.domain.bo.VaultSharePatchBo;
import xin.v5ai.vault.domain.bo.VaultShareUpsertBo;
import xin.v5ai.vault.domain.bo.VaultSitePublishBatchBo;
import xin.v5ai.vault.domain.vo.VaultDomainResolveVo;
import xin.v5ai.vault.domain.vo.VaultPublicSearchHitVo;
import xin.v5ai.vault.domain.vo.VaultPublicShareVo;
import xin.v5ai.vault.domain.vo.VaultPublicSiteVo;
import xin.v5ai.vault.domain.vo.VaultPublicUnlockVo;
import xin.v5ai.vault.domain.vo.VaultPublishFeaturesVo;
import xin.v5ai.vault.domain.vo.VaultPublishReleaseVo;
import xin.v5ai.vault.domain.vo.VaultPublishSiteVo;
import xin.v5ai.vault.domain.vo.VaultPublishStatsVo;
import xin.v5ai.vault.domain.vo.VaultShareVo;
import xin.v5ai.vault.domain.vo.VaultSitePublishResultVo;
import xin.v5ai.vault.exception.VaultBusinessException;
import xin.v5ai.vault.mapper.VaultAdminMapper;
import xin.v5ai.vault.mapper.VaultPublishAssetMapper;
import xin.v5ai.vault.mapper.VaultPublishDailyStatMapper;
import xin.v5ai.vault.mapper.VaultPublishPageMapper;
import xin.v5ai.vault.mapper.VaultPublishReleaseMapper;
import xin.v5ai.vault.mapper.VaultPublishSiteMapper;
import xin.v5ai.vault.mapper.VaultShareNoteMapper;
import xin.v5ai.vault.service.impl.VaultPublishServiceImpl;
import xin.v5ai.vault.util.VaultDomainDnsVerifier;

import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.Date;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class VaultPublishServiceTest {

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

    private void mockConfig(boolean shareEnabled, boolean siteEnabled, boolean blockPublic) {
        service.invalidatePublishConfigCache();
        when(adminMapper.selectSysConfigsByPrefix("vault.")).thenReturn(List.of(
            Map.of("configKey", VaultPublishServiceImpl.KEY_SHARE_ENABLE, "configValue", String.valueOf(shareEnabled)),
            Map.of("configKey", VaultPublishServiceImpl.KEY_SITE_PUBLISH_ENABLE, "configValue", String.valueOf(siteEnabled)),
            Map.of("configKey", VaultPublishServiceImpl.KEY_BLOCK_PUBLIC_WHEN_DISABLED, "configValue", String.valueOf(blockPublic))
        ));
    }

    @Test
    void featuresReflectSysConfigSwitches() {
        when(adminMapper.selectSysConfigsByPrefix("vault.")).thenReturn(List.of());
        VaultPublishFeaturesVo defaults = service.getFeatures();
        assertFalse(defaults.isShareEnabled());
        assertFalse(defaults.isSitePublishEnabled());

        mockConfig(true, false, true);
        VaultPublishFeaturesVo partial = service.getFeatures();
        assertTrue(partial.isShareEnabled());
        assertFalse(partial.isSitePublishEnabled());
    }

    @Test
    void upsertShareBlockedWhenDisabledButRevokeStillAllowed() {
        mockConfig(false, false, true);
        VaultShareUpsertBo bo = new VaultShareUpsertBo();
        bo.setLocalVaultKey("vault-a");
        bo.setSourcePath("notes/hello.md");
        bo.setTitle("Hello");
        bo.setContent("# Hello");

        VaultBusinessException ex = assertThrows(VaultBusinessException.class, () -> service.upsertShare(100L, bo));
        assertEquals(403, ex.getHttpStatus());
        assertEquals(VaultErrorCodes.SHARE_DISABLED, ex.getBusinessCode());

        VaultShareNote existing = new VaultShareNote();
        existing.setId(901L);
        existing.setUserId(100L);
        existing.setStatus("1");
        when(shareNoteMapper.selectById(901L)).thenReturn(existing);

        assertDoesNotThrow(() -> service.revokeShare(100L, 901L));
        assertEquals("0", existing.getStatus());
        verify(shareNoteMapper).updateById(existing);
    }

    @Test
    void upsertShareCreatesSnapshotAndAssetsAndSupportsPasswordUnlock() {
        mockConfig(true, true, true);
        when(shareNoteMapper.selectOne(any())).thenReturn(null);
        when(shareNoteMapper.selectCount(any())).thenReturn(0L);
        doAnswer(inv -> {
            VaultShareNote n = inv.getArgument(0);
            n.setId(555L);
            return 1;
        }).when(shareNoteMapper).insert(any(VaultShareNote.class));

        VaultShareUpsertBo bo = new VaultShareUpsertBo();
        bo.setLocalVaultKey("vault-local-1");
        bo.setSourcePath("docs/guide.md");
        bo.setTitle("使用指南");
        bo.setContent("# 使用指南\n\n![图](assets/pic.png)");
        bo.setPasswordAction("set");
        bo.setPassword("secret99");
        bo.setExpiresIn("7d");
        VaultPublishAssetUploadBo assetBo = new VaultPublishAssetUploadBo();
        assetBo.setRelPath("assets/pic.png");
        assetBo.setMimeType("image/png");
        assetBo.setContentBase64(Base64.getEncoder().encodeToString("pngdata".getBytes(StandardCharsets.UTF_8)));
        bo.setAssets(List.of(assetBo));

        VaultShareVo vo = service.upsertShare(42L, bo);
        assertEquals("555", vo.getShareId());
        assertNotNull(vo.getShareToken());
        assertEquals(16, vo.getShareToken().length());
        assertTrue(Boolean.TRUE.equals(vo.getHasPassword()));
        assertNotNull(vo.getExpiresAt());
        verify(publishAssetMapper).insert(any(xin.v5ai.vault.domain.VaultPublishAsset.class));

        ArgumentCaptor<VaultShareNote> captor = ArgumentCaptor.forClass(VaultShareNote.class);
        verify(shareNoteMapper).insert(captor.capture());
        VaultShareNote stored = captor.getValue();
        stored.setId(555L);
        when(shareNoteMapper.selectOne(any())).thenReturn(stored);
        when(publishAssetMapper.selectList(any())).thenReturn(List.of());

        VaultPublicShareVo lockedView = service.getPublicShare(stored.getShareToken(), null);
        assertTrue(Boolean.TRUE.equals(lockedView.getLocked()));
        assertNull(lockedView.getContent());

        VaultBusinessException wrongPwd = assertThrows(
            VaultBusinessException.class,
            () -> service.unlockPublicShare(stored.getShareToken(), "bad", "127.0.0.1")
        );
        assertEquals(VaultErrorCodes.UNLOCK_FAILED, wrongPwd.getBusinessCode());

        VaultPublicUnlockVo unlockVo = service.unlockPublicShare(stored.getShareToken(), "secret99", "127.0.0.1");
        assertFalse(unlockVo.getUnlockToken().isBlank());

        VaultPublicShareVo unlockedView = service.getPublicShare(stored.getShareToken(), unlockVo.getUnlockToken());
        assertFalse(Boolean.TRUE.equals(unlockedView.getLocked()));
        assertEquals("# 使用指南\n\n![图](assets/pic.png)", unlockedView.getContent());
    }

    @Test
    void expiredShareReturns410() {
        mockConfig(true, true, true);
        VaultShareNote expired = new VaultShareNote();
        expired.setId(77L);
        expired.setShareToken("expiredtoken1234");
        expired.setStatus("1");
        expired.setExpiresAt(new Date(System.currentTimeMillis() - 60_000L));
        when(shareNoteMapper.selectOne(any())).thenReturn(expired);

        VaultBusinessException ex = assertThrows(
            VaultBusinessException.class,
            () -> service.getPublicShare("expiredtoken1234", null)
        );
        assertEquals(410, ex.getHttpStatus());
        assertEquals(VaultErrorCodes.SHARE_EXPIRED, ex.getBusinessCode());
    }

    @Test
    void patchShareUpdatesPasswordAndExpiry() {
        mockConfig(true, true, true);
        VaultShareNote existing = new VaultShareNote();
        existing.setId(88L);
        existing.setUserId(10L);
        existing.setLocalVaultKey("k1");
        existing.setSourcePath("a.md");
        existing.setTitle("A");
        existing.setShareToken("tok1234567890123");
        existing.setPasswordHash(BCrypt.hashpw("old"));
        existing.setStatus("1");
        when(shareNoteMapper.selectById(88L)).thenReturn(existing);

        VaultSharePatchBo patch = new VaultSharePatchBo();
        patch.setPasswordAction("clear");
        patch.setExpiresIn("30d");

        VaultShareVo vo = service.patchShare(10L, 88L, patch);
        assertFalse(Boolean.TRUE.equals(vo.getHasPassword()));
        assertNotNull(vo.getExpiresAt());
    }

    @Test
    void siteSlugValidationAndBatchPublish() {
        mockConfig(true, true, true);
        VaultPublishSiteUpsertBo invalidSlug = new VaultPublishSiteUpsertBo();
        invalidSlug.setLocalVaultKey("v1");
        invalidSlug.setSlug("admin");
        invalidSlug.setTitle("Bad");
        VaultBusinessException badEx = assertThrows(
            VaultBusinessException.class,
            () -> service.upsertSite(1L, invalidSlug)
        );
        assertEquals(VaultErrorCodes.SLUG_INVALID, badEx.getBusinessCode());

        VaultPublishSiteUpsertBo valid = new VaultPublishSiteUpsertBo();
        valid.setLocalVaultKey("v1");
        valid.setSlug("research-notes");
        valid.setTitle("研究笔记");
        valid.setVisibility("public");
        when(publishSiteMapper.selectOne(any())).thenReturn(null);
        doAnswer(inv -> {
            VaultPublishSite s = inv.getArgument(0);
            s.setId(300L);
            return 1;
        }).when(publishSiteMapper).insert(any(VaultPublishSite.class));

        VaultPublishSiteVo siteVo = service.upsertSite(1L, valid);
        assertEquals("300", siteVo.getSiteId());
        assertEquals("/p/research-notes", siteVo.getPublicUrl());

        VaultPublishSite site = new VaultPublishSite();
        site.setId(300L);
        site.setUserId(1L);
        site.setSlug("research-notes");
        site.setTitle("研究笔记");
        site.setVisibility("public");
        when(publishSiteMapper.selectById(300L)).thenReturn(site);
        when(publishPageMapper.selectOne(any())).thenReturn(null);

        VaultPublishPage savedPage = new VaultPublishPage();
        savedPage.setId(301L);
        savedPage.setSiteId(300L);
        savedPage.setRelPath("notes/intro.md");
        savedPage.setTitle("Intro");
        savedPage.setContentHash("sha256:abc");
        savedPage.setSizeBytes(12L);
        when(publishPageMapper.selectList(any())).thenReturn(List.of(savedPage));
        when(publishAssetMapper.selectList(any())).thenReturn(List.of());

        VaultSitePublishBatchBo batch = new VaultSitePublishBatchBo();
        VaultSitePublishBatchBo.PageItem item = new VaultSitePublishBatchBo.PageItem();
        item.setRelPath("notes/intro.md");
        item.setTitle("Intro");
        item.setContent("# Intro");
        batch.setUpsertPages(List.of(item));
        batch.setDeletePaths(List.of("notes/old.md"));

        VaultSitePublishResultVo res = service.publishSiteBatch(1L, 300L, batch);
        assertEquals(1, res.getPublishedCount());
        assertEquals("/p/research-notes", res.getPublicUrl());

        when(publishSiteMapper.selectOne(any())).thenReturn(site);
        when(publishPageMapper.selectOne(any())).thenReturn(savedPage);
        when(publishPageMapper.selectContentById(301L)).thenReturn("# Intro");
        VaultPublicSiteVo pubSite = service.getPublicSite("research-notes", null, null, null);
        assertFalse(Boolean.TRUE.equals(pubSite.getLocked()));
        assertEquals(1, pubSite.getPages().size());
        assertEquals("# Intro", pubSite.getHomePage().getContent());
    }

    @Test
    void publicReadBlockedWhenConfigDisabledAndBlockFlagTrue() {
        mockConfig(false, false, true);
        VaultBusinessException ex = assertThrows(
            VaultBusinessException.class,
            () -> service.getPublicShare("anytoken", null)
        );
        assertEquals(403, ex.getHttpStatus());
        assertEquals(VaultErrorCodes.SHARE_DISABLED, ex.getBusinessCode());
    }

    @Test
    void unlockRateLimiterBlocksAfterTenFailedAttempts() {
        mockConfig(true, true, true);
        VaultShareNote share = new VaultShareNote();
        share.setId(909L);
        share.setShareToken("ratelimittok1234");
        share.setStatus("1");
        share.setPasswordHash(BCrypt.hashpw("correct"));
        when(shareNoteMapper.selectOne(any())).thenReturn(share);

        for (int i = 0; i < 10; i++) {
            VaultBusinessException wrong = assertThrows(
                VaultBusinessException.class,
                () -> service.unlockPublicShare("ratelimittok1234", "wrong", "10.0.0.5")
            );
            assertEquals(403, wrong.getHttpStatus());
        }

        VaultBusinessException blocked = assertThrows(
            VaultBusinessException.class,
            () -> service.unlockPublicShare("ratelimittok1234", "correct", "10.0.0.5")
        );
        assertEquals(429, blocked.getHttpStatus());
        assertEquals(VaultErrorCodes.RATE_LIMITED, blocked.getBusinessCode());
    }

    @Test
    void customDomainBindVerifyAndResolve() {
        mockConfig(true, true, true);
        VaultPublishSite site = new VaultPublishSite();
        site.setId(401L);
        site.setUserId(1L);
        site.setSlug("notes-hub");
        site.setTitle("Notes Hub");
        site.setVisibility("public");
        when(publishSiteMapper.selectById(401L)).thenReturn(site);
        when(publishSiteMapper.selectOne(any())).thenReturn(null);
        when(publishPageMapper.selectList(any())).thenReturn(List.of());

        VaultPublishSiteVo bound = service.updateSiteDomain(1L, 401L, "Notes.Example.COM");
        assertEquals("notes.example.com", bound.getCustomDomain());
        assertNotNull(bound.getDomainVerifyToken());
        assertTrue(bound.getDomainVerifyToken().startsWith("v5notes-verify-"));
        assertFalse(Boolean.TRUE.equals(bound.getDomainVerified()));

        when(dnsVerifier.verifyTxt("notes.example.com", bound.getDomainVerifyToken())).thenReturn(false);
        VaultBusinessException failVerify = assertThrows(
            VaultBusinessException.class,
            () -> service.verifySiteDomain(1L, 401L)
        );
        assertEquals(VaultErrorCodes.DOMAIN_VERIFY_FAILED, failVerify.getBusinessCode());

        when(dnsVerifier.verifyTxt("notes.example.com", bound.getDomainVerifyToken())).thenReturn(true);
        VaultPublishSiteVo verified = service.verifySiteDomain(1L, 401L);
        assertTrue(Boolean.TRUE.equals(verified.getDomainVerified()));
        assertNotNull(verified.getDomainVerifiedAt());

        when(publishSiteMapper.selectOne(any())).thenReturn(site);
        VaultDomainResolveVo resolved = service.resolveCustomDomain("Notes.Example.COM:443");
        assertEquals("notes-hub", resolved.getSlug());
    }

    @Test
    void releaseHistoryAndRollbackRestoreSnapshot() {
        mockConfig(true, true, true);
        VaultPublishSite site = new VaultPublishSite();
        site.setId(501L);
        site.setUserId(1L);
        site.setSlug("garden");
        site.setTitle("Garden");
        site.setVisibility("public");
        when(publishSiteMapper.selectById(501L)).thenReturn(site);

        VaultPublishRelease r1 = new VaultPublishRelease();
        r1.setId(510L);
        r1.setSiteId(501L);
        r1.setVersionNo(1);
        r1.setSummary("更新 1 篇");
        r1.setPublishedCount(1);
        r1.setTotalBytes(10L);
        when(publishReleaseMapper.selectList(any())).thenReturn(List.of(r1));

        List<VaultPublishReleaseVo> list = service.listSiteReleases(1L, 501L);
        assertEquals(1, list.size());
        assertEquals(1, list.get(0).getVersionNo());

        when(publishReleaseMapper.selectById(510L)).thenReturn(r1);
        when(publishReleaseMapper.selectSnapshotJsonById(510L)).thenReturn(
            "[{\"relPath\":\"intro.md\",\"permalink\":\"intro\",\"title\":\"Intro V1\",\"content\":\"# V1\",\"sortOrder\":1}]"
        );
        VaultPublishPage restoredPage = new VaultPublishPage();
        restoredPage.setId(511L);
        restoredPage.setSiteId(501L);
        restoredPage.setRelPath("intro.md");
        restoredPage.setTitle("Intro V1");
        restoredPage.setContentHash("sha256:v1");
        restoredPage.setSizeBytes(4L);
        when(publishPageMapper.selectList(any())).thenReturn(List.of(restoredPage));
        when(publishAssetMapper.selectList(any())).thenReturn(List.of());
        when(publishPageMapper.selectContentById(511L)).thenReturn("# V1");
        when(publishReleaseMapper.selectOne(any())).thenReturn(r1);

        VaultSitePublishResultVo rollbackResult = service.rollbackSiteRelease(1L, 501L, 510L);
        assertEquals(1, rollbackResult.getPublishedCount());
        verify(publishPageMapper).insert(any(VaultPublishPage.class));

        ArgumentCaptor<VaultPublishRelease> releaseCaptor = ArgumentCaptor.forClass(VaultPublishRelease.class);
        verify(publishReleaseMapper).insert(releaseCaptor.capture());
        assertEquals(2, releaseCaptor.getValue().getVersionNo());
        assertEquals("回滚至 v1", releaseCaptor.getValue().getSummary());
    }

    @Test
    void dailyStatsAggregatesLast7DaysAndToday() {
        VaultPublishSite site = new VaultPublishSite();
        site.setId(601L);
        site.setUserId(1L);
        when(publishSiteMapper.selectById(601L)).thenReturn(site);

        LocalDate today = LocalDate.now(ZoneOffset.UTC);
        VaultPublishDailyStat sToday = new VaultPublishDailyStat();
        sToday.setStatDate(today.toString());
        sToday.setViewCount(5L);
        VaultPublishDailyStat sOld = new VaultPublishDailyStat();
        sOld.setStatDate(today.minusDays(10).toString());
        sOld.setViewCount(12L);
        when(publishDailyStatMapper.selectList(any())).thenReturn(List.of(sOld, sToday));

        VaultPublishStatsVo stats = service.getSiteStats(1L, 601L, 14);
        assertEquals(17L, stats.getTotalViews());
        assertEquals(5L, stats.getTodayViews());
        assertEquals(5L, stats.getLast7DaysViews());
        assertEquals(14, stats.getDaily().size());
    }

    @Test
    void configuredUnlockSecretSurvivesRestartAcrossInstances() {
        mockConfig(true, true, true);
        VaultPublishServiceImpl nodeA = new VaultPublishServiceImpl(
            shareNoteMapper,
            publishSiteMapper,
            publishPageMapper,
            publishAssetMapper,
            publishReleaseMapper,
            publishDailyStatMapper,
            adminMapper,
            JsonMapper.builder().build(),
            dnsVerifier,
            null,
            "shared-cluster-secret-key"
        );
        VaultPublishServiceImpl nodeB = new VaultPublishServiceImpl(
            shareNoteMapper,
            publishSiteMapper,
            publishPageMapper,
            publishAssetMapper,
            publishReleaseMapper,
            publishDailyStatMapper,
            adminMapper,
            JsonMapper.builder().build(),
            dnsVerifier,
            null,
            "shared-cluster-secret-key"
        );

        VaultShareNote share = new VaultShareNote();
        share.setId(777L);
        share.setShareToken("clustertok123456");
        share.setStatus("1");
        share.setTitle("Cluster");
        share.setContent("# Shared");
        share.setPasswordHash(BCrypt.hashpw("pass123"));
        when(shareNoteMapper.selectOne(any())).thenReturn(share);
        when(publishAssetMapper.selectList(any())).thenReturn(List.of());

        VaultPublicUnlockVo unlock = nodeA.unlockPublicShare("clustertok123456", "pass123", "127.0.0.1");
        VaultPublicShareVo readOnNodeB = nodeB.getPublicShare("clustertok123456", unlock.getUnlockToken());
        assertFalse(Boolean.TRUE.equals(readOnNodeB.getLocked()));
        assertEquals("# Shared", readOnNodeB.getContent());
    }

    @Test
    void replaceOwnerAssetsSkipsUnchangedAndDeletesOnlyRemovedOrChanged() throws Exception {
        mockConfig(true, true, true);
        VaultShareNote existingShare = new VaultShareNote();
        existingShare.setId(801L);
        existingShare.setUserId(10L);
        existingShare.setLocalVaultKey("kv1");
        existingShare.setSourcePath("doc.md");
        existingShare.setShareToken("tokasset12345678");
        existingShare.setStatus("1");
        when(shareNoteMapper.selectOne(any())).thenReturn(existingShare);

        byte[] unchangedBytes = "same-png".getBytes(StandardCharsets.UTF_8);
        java.security.MessageDigest md = java.security.MessageDigest.getInstance("SHA-256");
        byte[] digest = md.digest(unchangedBytes);
        StringBuilder hex = new StringBuilder("sha256:");
        for (byte b : digest) {
            hex.append(Character.forDigit((b >>> 4) & 0x0f, 16));
            hex.append(Character.forDigit(b & 0x0f, 16));
        }

        xin.v5ai.vault.domain.VaultPublishAsset kept = new xin.v5ai.vault.domain.VaultPublishAsset();
        kept.setId(1L);
        kept.setRelPath("img/same.png");
        kept.setContentHash(hex.toString());
        kept.setMimeType("image/png");

        xin.v5ai.vault.domain.VaultPublishAsset removed = new xin.v5ai.vault.domain.VaultPublishAsset();
        removed.setId(2L);
        removed.setRelPath("img/old.png");
        removed.setContentHash("sha256:old");
        removed.setMimeType("image/png");

        when(publishAssetMapper.selectList(any())).thenReturn(List.of(kept, removed));

        VaultPublishAssetUploadBo sameUpload = new VaultPublishAssetUploadBo();
        sameUpload.setRelPath("img/same.png");
        sameUpload.setMimeType("image/png");
        sameUpload.setContentBase64(Base64.getEncoder().encodeToString(unchangedBytes));

        VaultPublishAssetUploadBo newUpload = new VaultPublishAssetUploadBo();
        newUpload.setRelPath("img/new.png");
        newUpload.setMimeType("image/png");
        newUpload.setContentBase64(Base64.getEncoder().encodeToString("new-png".getBytes(StandardCharsets.UTF_8)));

        VaultShareUpsertBo bo = new VaultShareUpsertBo();
        bo.setLocalVaultKey("kv1");
        bo.setSourcePath("doc.md");
        bo.setTitle("Doc");
        bo.setContent("# Doc");
        bo.setAssets(List.of(sameUpload, newUpload));

        service.upsertShare(10L, bo);

        verify(publishAssetMapper, never()).deleteById(1L);
        verify(publishAssetMapper).deleteById(2L);
        ArgumentCaptor<xin.v5ai.vault.domain.VaultPublishAsset> inserted =
            ArgumentCaptor.forClass(xin.v5ai.vault.domain.VaultPublishAsset.class);
        verify(publishAssetMapper, times(1)).insert(inserted.capture());
        assertEquals("img/new.png", inserted.getValue().getRelPath());
    }

    @Test
    void publishEntitiesAllowClearingNullFieldsAndPhysicalSiteDelete() throws Exception {
        assertNull(VaultPublishSite.class.getDeclaredField("delFlag").getAnnotation(
            com.baomidou.mybatisplus.annotation.TableLogic.class));
        assertEquals(
            com.baomidou.mybatisplus.annotation.FieldStrategy.ALWAYS,
            VaultPublishSite.class.getDeclaredField("customDomain").getAnnotation(
                com.baomidou.mybatisplus.annotation.TableField.class).updateStrategy()
        );
        assertEquals(
            com.baomidou.mybatisplus.annotation.FieldStrategy.ALWAYS,
            VaultShareNote.class.getDeclaredField("passwordHash").getAnnotation(
                com.baomidou.mybatisplus.annotation.TableField.class).updateStrategy()
        );
        assertEquals(
            com.baomidou.mybatisplus.annotation.FieldStrategy.ALWAYS,
            VaultShareNote.class.getDeclaredField("expiresAt").getAnnotation(
                com.baomidou.mybatisplus.annotation.TableField.class).updateStrategy()
        );
    }

    @Test
    void unlistedSiteGeneratesAccessKeyEnforcesKeyAndSupportsReset() {
        mockConfig(true, true, true);
        VaultPublishSiteUpsertBo bo = new VaultPublishSiteUpsertBo();
        bo.setLocalVaultKey("v-unlisted");
        bo.setSlug("secret-notes");
        bo.setTitle("私密读书笔记");
        bo.setVisibility("unlisted");
        when(publishSiteMapper.selectOne(any())).thenReturn(null);
        doAnswer(inv -> {
            VaultPublishSite s = inv.getArgument(0);
            s.setId(901L);
            return 1;
        }).when(publishSiteMapper).insert(any(VaultPublishSite.class));

        VaultPublishSiteVo created = service.upsertSite(1L, bo);
        assertNotNull(created.getAccessKey());
        assertEquals(20, created.getAccessKey().length());
        assertEquals("/p/secret-notes?key=" + created.getAccessKey(), created.getPublicUrl());

        VaultPublishSite stored = new VaultPublishSite();
        stored.setId(901L);
        stored.setUserId(1L);
        stored.setSlug("secret-notes");
        stored.setTitle("私密读书笔记");
        stored.setVisibility("unlisted");
        stored.setAccessKey(created.getAccessKey());
        when(publishSiteMapper.selectOne(any())).thenReturn(stored);
        when(publishPageMapper.selectList(any())).thenReturn(List.of());
        when(publishAssetMapper.selectList(any())).thenReturn(List.of());

        VaultBusinessException missingKey = assertThrows(
            VaultBusinessException.class,
            () -> service.getPublicSite("secret-notes", null, null, null)
        );
        assertEquals(404, missingKey.getHttpStatus());

        VaultBusinessException wrongKey = assertThrows(
            VaultBusinessException.class,
            () -> service.getPublicSite("secret-notes", null, "wrongkey123456789012", null)
        );
        assertEquals(404, wrongKey.getHttpStatus());

        VaultPublicSiteVo ok = service.getPublicSite("secret-notes", null, created.getAccessKey(), null);
        assertEquals("secret-notes", ok.getSlug());

        when(publishSiteMapper.selectById(901L)).thenReturn(stored);
        String oldKey = created.getAccessKey();
        VaultPublishSiteVo resetVo = service.resetSiteAccessKey(1L, 901L);
        assertNotNull(resetVo.getAccessKey());
        assertNotEquals(oldKey, resetVo.getAccessKey());
        assertEquals("/p/secret-notes?key=" + resetVo.getAccessKey(), resetVo.getPublicUrl());

        assertThrows(
            VaultBusinessException.class,
            () -> service.getPublicSite("secret-notes", null, oldKey, null)
        );
        VaultPublicSiteVo okAfterReset = service.getPublicSite("secret-notes", null, resetVo.getAccessKey(), null);
        assertEquals("secret-notes", okAfterReset.getSlug());
    }

    @Test
    void searchPublicSiteRanksMatchesExtractsSnippetsAndEnforcesPassword() {
        mockConfig(true, true, true);
        VaultPublishSite site = new VaultPublishSite();
        site.setId(950L);
        site.setUserId(1L);
        site.setSlug("kb-site");
        site.setTitle("知识库");
        site.setVisibility("public");
        site.setPasswordHash(BCrypt.hashpw("open123"));
        when(publishSiteMapper.selectOne(any())).thenReturn(site);

        VaultBusinessException lockedEx = assertThrows(
            VaultBusinessException.class,
            () -> service.searchPublicSite("kb-site", "docker", 20, null, null, null)
        );
        assertEquals(401, lockedEx.getHttpStatus());
        assertEquals(VaultErrorCodes.UNLOCK_REQUIRED, lockedEx.getBusinessCode());

        VaultPublicUnlockVo unlock = service.unlockPublicSite("kb-site", "open123", null, "127.0.0.1");

        VaultPublishPage bodyMatchPage = new VaultPublishPage();
        bodyMatchPage.setId(951L);
        bodyMatchPage.setSiteId(950L);
        bodyMatchPage.setRelPath("ops/deploy.md");
        bodyMatchPage.setTitle("部署手册");
        bodyMatchPage.setContent("---\ntags: [ops]\n---\n# 部署流程\n\n## 容器编排\n使用 **Docker** 与 Nginx 完成反向代理配置。");
        bodyMatchPage.setSortOrder(1);

        VaultPublishPage titleMatchPage = new VaultPublishPage();
        titleMatchPage.setId(952L);
        titleMatchPage.setSiteId(950L);
        titleMatchPage.setRelPath("guides/docker-nginx.md");
        titleMatchPage.setTitle("Docker 与 Nginx 最佳实践");
        titleMatchPage.setContent("# 概览\n快速上手指南。");
        titleMatchPage.setSortOrder(2);

        VaultPublishPage partialPage = new VaultPublishPage();
        partialPage.setId(953L);
        partialPage.setSiteId(950L);
        partialPage.setRelPath("misc/only-docker.md");
        partialPage.setTitle("Docker 基础");
        partialPage.setContent("只有容器介绍，不包含代理。");
        partialPage.setSortOrder(3);

        when(publishPageMapper.searchPagesBySiteId(eq(950L), anyString()))
            .thenReturn(List.of(bodyMatchPage, titleMatchPage, partialPage));

        List<VaultPublicSearchHitVo> hits = service.searchPublicSite("kb-site", "docker nginx", 20, unlock.getUnlockToken(), null, null);
        assertEquals(2, hits.size());
        assertEquals("guides/docker-nginx.md", hits.get(0).getRelPath());
        assertEquals("title", hits.get(0).getMatchType());

        assertEquals("ops/deploy.md", hits.get(1).getRelPath());
        assertEquals("content", hits.get(1).getMatchType());
        assertEquals("容器编排", hits.get(1).getHeading());
        assertTrue(hits.get(1).getSnippet().contains("Docker"));
        assertFalse(hits.get(1).getSnippet().contains("**"));

        assertTrue(service.searchPublicSite("kb-site", "   ", 20, unlock.getUnlockToken(), null, null).isEmpty());
    }

    @Test
    void listSharesSupportsCrossVaultQueryVaultNameAndExpiredFlag() {
        VaultShareNote active = new VaultShareNote();
        active.setId(1001L);
        active.setUserId(42L);
        active.setLocalVaultKey("lv-aaa");
        active.setVaultName("工作库");
        active.setSourcePath("docs/spec.md");
        active.setTitle("设计规范");
        active.setShareToken("tokactive1234567");
        active.setStatus("1");
        active.setExpiresAt(new Date(System.currentTimeMillis() + 86_400_000L));

        VaultShareNote expired = new VaultShareNote();
        expired.setId(1002L);
        expired.setUserId(42L);
        expired.setLocalVaultKey("lv-bbb");
        expired.setVaultName("读书笔记");
        expired.setSourcePath("books/ddd.md");
        expired.setTitle("领域驱动设计");
        expired.setShareToken("tokexpired123456");
        expired.setStatus("1");
        expired.setExpiresAt(new Date(System.currentTimeMillis() - 60_000L));

        when(shareNoteMapper.selectList(any())).thenReturn(List.of(active, expired));

        List<VaultShareVo> all = service.listShares(42L, null);
        assertEquals(2, all.size());
        assertEquals("工作库", all.get(0).getVaultName());
        assertFalse(Boolean.TRUE.equals(all.get(0).getExpired()));
        assertEquals("读书笔记", all.get(1).getVaultName());
        assertTrue(Boolean.TRUE.equals(all.get(1).getExpired()));
    }

    @Test
    void batchRevokeSharesRevokesOnlyOwnedActiveSharesAndCleansAssets() {
        VaultShareNote s1 = new VaultShareNote();
        s1.setId(2001L);
        s1.setUserId(42L);
        s1.setStatus("1");

        VaultShareNote s2 = new VaultShareNote();
        s2.setId(2002L);
        s2.setUserId(42L);
        s2.setStatus("1");

        when(shareNoteMapper.selectList(any())).thenReturn(List.of(s1, s2));

        int revoked = service.batchRevokeShares(42L, List.of(2001L, 2002L, 2001L));
        assertEquals(2, revoked);
        assertEquals("0", s1.getStatus());
        assertEquals("0", s2.getStatus());
        verify(shareNoteMapper, times(2)).updateById(any(VaultShareNote.class));
        verify(publishAssetMapper, times(2)).delete(any());
    }

    @Test
    void getSiteByVaultFallsBackToCloudVaultIdAcrossDevices() {
        VaultPublishSite existing = new VaultPublishSite();
        existing.setId(3001L);
        existing.setUserId(42L);
        existing.setVaultId(99001L);
        existing.setLocalVaultKey("lv-device-a");
        existing.setSlug("cross-device-site");
        existing.setTitle("跨设备站点");
        existing.setVisibility("public");

        when(publishSiteMapper.selectOne(any())).thenReturn(null, existing);
        when(publishPageMapper.selectList(any())).thenReturn(List.of());

        VaultPublishSiteVo found = service.getSiteByVault(42L, "lv-device-b", 99001L);
        assertNotNull(found);
        assertEquals("3001", found.getSiteId());
        assertEquals("cross-device-site", found.getSlug());
        verify(publishSiteMapper, times(2)).selectOne(any());
    }

    @Test
    void publishConfigMapIsCachedWithinTtlAndReloadsAfterInvalidation() {
        mockConfig(true, true, true);
        assertTrue(service.getFeatures().isShareEnabled());
        assertTrue(service.getFeatures().isSitePublishEnabled());
        assertTrue(service.getFeatures().isShareEnabled());
        verify(adminMapper, times(1)).selectSysConfigsByPrefix("vault.");

        service.invalidatePublishConfigCache();
        assertTrue(service.getFeatures().isShareEnabled());
        verify(adminMapper, times(2)).selectSysConfigsByPrefix("vault.");
    }

    @Test
    void recordDailyViewRetriesAtomicUpdateWhenConcurrentInsertRaces() {
        mockConfig(true, true, true);
        VaultShareNote share = new VaultShareNote();
        share.setId(4001L);
        share.setUserId(1L);
        share.setShareToken("racetok123456789");
        share.setTitle("Race");
        share.setContent("# Body");
        share.setStatus("1");
        when(shareNoteMapper.selectOne(any())).thenReturn(share);
        when(publishAssetMapper.selectList(any())).thenReturn(List.of());
        when(publishDailyStatMapper.update(isNull(), any())).thenReturn(0, 1);
        when(publishDailyStatMapper.insert(any(VaultPublishDailyStat.class)))
            .thenThrow(new DataIntegrityViolationException("duplicate key"));

        VaultPublicShareVo vo = service.getPublicShare("racetok123456789", null);
        assertEquals("# Body", vo.getContent());
        verify(publishDailyStatMapper, times(2)).update(isNull(), any());
        verify(publishDailyStatMapper, times(1)).insert(any(VaultPublishDailyStat.class));
    }

    @Test
    void searchPublicSiteEnforcesPerIpSlidingWindowRateLimit() {
        mockConfig(true, true, true);
        VaultPublishSite site = new VaultPublishSite();
        site.setId(4002L);
        site.setUserId(1L);
        site.setSlug("rate-site");
        site.setTitle("Rate Site");
        site.setVisibility("public");
        when(publishSiteMapper.selectOne(any())).thenReturn(site);

        for (int i = 0; i < 60; i++) {
            assertTrue(service.searchPublicSite("rate-site", "   ", 10, null, null, null, "203.0.113.9").isEmpty());
        }
        VaultBusinessException blocked = assertThrows(
            VaultBusinessException.class,
            () -> service.searchPublicSite("rate-site", "   ", 10, null, null, null, "203.0.113.9")
        );
        assertEquals(429, blocked.getHttpStatus());
        assertEquals(VaultErrorCodes.RATE_LIMITED, blocked.getBusinessCode());
    }

    @Test
    void publishSiteBatchUsesSingleQueryForReleaseSnapshot() {
        mockConfig(true, true, true);
        VaultPublishSite site = new VaultPublishSite();
        site.setId(4003L);
        site.setUserId(1L);
        site.setSlug("snap-site");
        site.setTitle("Snap");
        site.setVisibility("public");
        when(publishSiteMapper.selectById(4003L)).thenReturn(site);
        when(publishPageMapper.selectOne(any())).thenReturn(null);

        VaultPublishPage page = new VaultPublishPage();
        page.setId(4010L);
        page.setSiteId(4003L);
        page.setRelPath("index.md");
        page.setTitle("Home");
        page.setContent("# Home");
        page.setSizeBytes(6L);
        page.setSortOrder(1);
        when(publishPageMapper.selectList(any())).thenReturn(List.of(page));
        when(publishPageMapper.selectPagesWithContentBySiteId(4003L)).thenReturn(List.of(page));
        when(publishAssetMapper.selectList(any())).thenReturn(List.of());

        VaultSitePublishBatchBo batch = new VaultSitePublishBatchBo();
        VaultSitePublishBatchBo.PageItem item = new VaultSitePublishBatchBo.PageItem();
        item.setRelPath("index.md");
        item.setTitle("Home");
        item.setContent("# Home");
        batch.setUpsertPages(List.of(item));

        service.publishSiteBatch(1L, 4003L, batch);

        verify(publishPageMapper, times(1)).selectPagesWithContentBySiteId(4003L);
        verify(publishPageMapper, never()).selectContentById(any());
    }
}
