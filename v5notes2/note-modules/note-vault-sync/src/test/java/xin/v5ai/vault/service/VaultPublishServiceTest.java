package xin.v5ai.vault.service;

import cn.hutool.crypto.digest.BCrypt;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import xin.v5ai.vault.VaultErrorCodes;
import xin.v5ai.vault.domain.VaultPublishPage;
import xin.v5ai.vault.domain.VaultPublishSite;
import xin.v5ai.vault.domain.VaultShareNote;
import xin.v5ai.vault.domain.bo.VaultPublishAssetUploadBo;
import xin.v5ai.vault.domain.bo.VaultPublishSiteUpsertBo;
import xin.v5ai.vault.domain.bo.VaultSharePatchBo;
import xin.v5ai.vault.domain.bo.VaultShareUpsertBo;
import xin.v5ai.vault.domain.bo.VaultSitePublishBatchBo;
import xin.v5ai.vault.domain.vo.VaultPublicShareVo;
import xin.v5ai.vault.domain.vo.VaultPublicSiteVo;
import xin.v5ai.vault.domain.vo.VaultPublicUnlockVo;
import xin.v5ai.vault.domain.vo.VaultPublishFeaturesVo;
import xin.v5ai.vault.domain.vo.VaultPublishSiteVo;
import xin.v5ai.vault.domain.vo.VaultShareVo;
import xin.v5ai.vault.domain.vo.VaultSitePublishResultVo;
import xin.v5ai.vault.exception.VaultBusinessException;
import xin.v5ai.vault.mapper.VaultAdminMapper;
import xin.v5ai.vault.mapper.VaultPublishAssetMapper;
import xin.v5ai.vault.mapper.VaultPublishPageMapper;
import xin.v5ai.vault.mapper.VaultPublishSiteMapper;
import xin.v5ai.vault.mapper.VaultShareNoteMapper;
import xin.v5ai.vault.service.impl.VaultPublishServiceImpl;

import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.Date;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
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
    private VaultAdminMapper adminMapper;

    private VaultPublishServiceImpl service;

    @BeforeEach
    void setUp() {
        service = new VaultPublishServiceImpl(
            shareNoteMapper,
            publishSiteMapper,
            publishPageMapper,
            publishAssetMapper,
            adminMapper
        );
    }

    private void mockConfig(boolean shareEnabled, boolean siteEnabled, boolean blockPublic) {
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
            () -> service.unlockPublicShare(stored.getShareToken(), "bad")
        );
        assertEquals(VaultErrorCodes.UNLOCK_FAILED, wrongPwd.getBusinessCode());

        VaultPublicUnlockVo unlockVo = service.unlockPublicShare(stored.getShareToken(), "secret99");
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
        VaultPublicSiteVo pubSite = service.getPublicSite("research-notes", null, null);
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
}
