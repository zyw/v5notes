package xin.v5ai.vault.service;

import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.apache.ibatis.session.Configuration;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import xin.v5ai.vault.VaultErrorCodes;
import xin.v5ai.vault.domain.VaultPublishAsset;
import xin.v5ai.vault.domain.VaultPublishDailyStat;
import xin.v5ai.vault.domain.VaultPublishPage;
import xin.v5ai.vault.domain.VaultPublishSite;
import xin.v5ai.vault.domain.VaultShareNote;
import xin.v5ai.vault.config.VaultStorageProperties;
import xin.v5ai.vault.domain.bo.admin.VaultAdminPublishConfigBo;
import xin.v5ai.vault.domain.vo.VaultPublishStatsVo;
import xin.v5ai.vault.domain.vo.admin.VaultAdminPublishConfigVo;
import xin.v5ai.vault.domain.vo.admin.VaultAdminSitePageContentVo;
import xin.v5ai.vault.domain.vo.admin.VaultAdminSiteVo;
import xin.v5ai.vault.service.VaultAssetStorage;
import xin.v5ai.vault.exception.VaultBusinessException;
import xin.v5ai.vault.mapper.VaultAdminMapper;
import xin.v5ai.vault.mapper.VaultPublishAssetMapper;
import xin.v5ai.vault.mapper.VaultPublishDailyStatMapper;
import xin.v5ai.vault.mapper.VaultPublishPageMapper;
import xin.v5ai.vault.mapper.VaultPublishReleaseMapper;
import xin.v5ai.vault.mapper.VaultPublishSiteMapper;
import xin.v5ai.vault.mapper.VaultShareNoteMapper;
import xin.v5ai.vault.service.impl.VaultAdminPublishServiceImpl;
import xin.v5ai.vault.service.impl.VaultPublishServiceImpl;

import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class VaultAdminPublishServiceTest {

    @Mock
    private VaultAdminMapper adminMapper;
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

    private VaultAdminPublishServiceImpl service;

    @BeforeAll
    static void initTableInfo() {
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(new Configuration(), ""), VaultPublishSite.class);
    }

    @BeforeEach
    void setUp() {
        service = new VaultAdminPublishServiceImpl(
            adminMapper,
            shareNoteMapper,
            publishSiteMapper,
            publishPageMapper,
            publishAssetMapper,
            publishReleaseMapper,
            publishDailyStatMapper
        );
    }

    @Test
    void getAndUpdateConfigReadsAndUpdatesAllThreeSysConfigs() {
        when(adminMapper.selectSysConfigsByPrefix("vault.")).thenReturn(List.of(
            Map.of("configKey", VaultPublishServiceImpl.KEY_SHARE_ENABLE, "configValue", "true"),
            Map.of("configKey", VaultPublishServiceImpl.KEY_SITE_PUBLISH_ENABLE, "configValue", "false"),
            Map.of("configKey", VaultPublishServiceImpl.KEY_BLOCK_PUBLIC_WHEN_DISABLED, "configValue", "true")
        ));
        when(adminMapper.selectPublishOverviewCounts()).thenReturn(Map.of(
            "activeShareCount", 4L,
            "revokedShareCount", 1L,
            "siteCount", 2L,
            "publicSiteCount", 1L,
            "totalPublishedPages", 15L,
            "totalShareViews", 42L,
            "totalSiteViews", 108L,
            "totalBytes", 20480L
        ));

        VaultAdminPublishConfigVo initial = service.getConfig();
        assertTrue(initial.isShareEnabled());
        assertFalse(initial.isSitePublishEnabled());
        assertTrue(initial.isBlockPublicReadWhenDisabled());
        assertEquals(VaultPublishServiceImpl.DEFAULT_DISCLAIMER_ZH, initial.getDisclaimerZh());
        assertEquals(VaultPublishServiceImpl.DEFAULT_DISCLAIMER_EN, initial.getDisclaimerEn());
        assertEquals(4L, initial.getActiveShareCount());
        assertEquals(15L, initial.getTotalPublishedPages());
        assertEquals(20480L, initial.getTotalBytes());

        VaultAdminPublishConfigBo bo = new VaultAdminPublishConfigBo();
        bo.setShareEnabled(false);
        bo.setSitePublishEnabled(true);
        bo.setBlockPublicReadWhenDisabled(false);
        bo.setDisclaimerZh("  自定义中文免责声明  ");
        bo.setDisclaimerEn("  Custom English disclaimer  ");

        service.updateConfig(bo);

        verify(adminMapper).updateSysConfigValue(VaultPublishServiceImpl.KEY_SHARE_ENABLE, "false");
        verify(adminMapper).updateSysConfigValue(VaultPublishServiceImpl.KEY_SITE_PUBLISH_ENABLE, "true");
        verify(adminMapper).updateSysConfigValue(VaultPublishServiceImpl.KEY_BLOCK_PUBLIC_WHEN_DISABLED, "false");
        verify(adminMapper).updateSysConfigValue(VaultPublishServiceImpl.KEY_DISCLAIMER_ZH, "自定义中文免责声明");
        verify(adminMapper).updateSysConfigValue(VaultPublishServiceImpl.KEY_DISCLAIMER_EN, "Custom English disclaimer");
    }

    @Test
    void revokeAndDeleteShareCleanUpAsExpected() {
        VaultShareNote share = new VaultShareNote();
        share.setId(101L);
        share.setStatus("1");
        when(shareNoteMapper.selectById(101L)).thenReturn(share);

        service.revokeShare(101L);

        ArgumentCaptor<VaultShareNote> captor = ArgumentCaptor.forClass(VaultShareNote.class);
        verify(shareNoteMapper).updateById(captor.capture());
        assertEquals("0", captor.getValue().getStatus());
        verify(publishAssetMapper).delete(any());

        service.deleteShare(101L);

        verify(publishDailyStatMapper).delete(any());
        verify(shareNoteMapper).deleteById(101L);
    }

    @Test
    void updateSiteVisibilityValidatesAndPersists() {
        VaultPublishSite site = new VaultPublishSite();
        site.setId(201L);
        site.setSlug("my-garden");
        site.setVisibility("public");
        when(publishSiteMapper.selectById(201L)).thenReturn(site);

        VaultAdminSiteVo vo = new VaultAdminSiteVo();
        vo.setSiteId("201");
        vo.setSlug("my-garden");
        vo.setVisibility("private");
        when(adminMapper.selectSiteById(201L)).thenReturn(vo);

        VaultAdminSiteVo updated = service.updateSiteVisibility(201L, "private");
        assertEquals("private", updated.getVisibility());
        assertEquals("/p/my-garden", updated.getPublicUrl());
        verify(publishSiteMapper).updateById(site);

        VaultBusinessException ex = assertThrows(VaultBusinessException.class,
            () -> service.updateSiteVisibility(201L, "friends-only"));
        assertEquals(VaultErrorCodes.PATH_INVALID, ex.getBusinessCode());
    }

    @Test
    void clearSiteDomainClearsDomainFieldsViaUpdateWrapper() {
        VaultPublishSite site = new VaultPublishSite();
        site.setId(202L);
        site.setSlug("docs");
        site.setCustomDomain("notes.example.com");
        when(publishSiteMapper.selectById(202L)).thenReturn(site);

        VaultAdminSiteVo vo = new VaultAdminSiteVo();
        vo.setSiteId("202");
        vo.setSlug("docs");
        vo.setCustomDomain(null);
        vo.setDomainVerified(false);
        when(adminMapper.selectSiteById(202L)).thenReturn(vo);

        VaultAdminSiteVo result = service.clearSiteDomain(202L);
        assertNull(result.getCustomDomain());
        assertFalse(result.isDomainVerified());
        verify(publishSiteMapper).update(isNull(), any());
    }

    @Test
    void removeSitePageRecalculatesCountsClearsHomePathAndScrubsReleases() {
        VaultPublishSite site = new VaultPublishSite();
        site.setId(301L);
        site.setHomePath("notes/bad.md");
        site.setPublishedCount(2);
        site.setTotalBytes(500L);
        when(publishSiteMapper.selectById(301L)).thenReturn(site);

        VaultPublishPage target = new VaultPublishPage();
        target.setId(401L);
        target.setSiteId(301L);
        target.setRelPath("notes/bad.md");
        target.setSizeBytes(300L);
        when(publishPageMapper.selectById(401L)).thenReturn(target);

        VaultPublishPage remaining = new VaultPublishPage();
        remaining.setId(402L);
        remaining.setSiteId(301L);
        remaining.setRelPath("notes/good.md");
        remaining.setSizeBytes(120L);
        when(publishPageMapper.selectList(any())).thenReturn(List.of(remaining));

        VaultPublishAsset asset = new VaultPublishAsset();
        asset.setId(501L);
        asset.setSizeBytes(80L);
        when(publishAssetMapper.selectList(any())).thenReturn(List.of(asset));

        xin.v5ai.vault.domain.VaultPublishRelease release = new xin.v5ai.vault.domain.VaultPublishRelease();
        release.setId(601L);
        release.setSiteId(301L);
        release.setVersionNo(1);
        when(publishReleaseMapper.selectList(any())).thenReturn(List.of(release));
        when(publishReleaseMapper.selectSnapshotJsonById(601L)).thenReturn(
            "[{\"relPath\":\"notes/bad.md\",\"permalink\":null,\"title\":\"Bad\",\"content\":\"bad\",\"sortOrder\":0},"
                + "{\"relPath\":\"notes/good.md\",\"permalink\":null,\"title\":\"Good\",\"content\":\"good\",\"sortOrder\":1}]"
        );

        service.removeSitePage(301L, 401L);

        verify(publishPageMapper).deleteById(401L);
        ArgumentCaptor<VaultPublishSite> siteCaptor = ArgumentCaptor.forClass(VaultPublishSite.class);
        verify(publishSiteMapper).updateById(siteCaptor.capture());
        assertEquals(1, siteCaptor.getValue().getPublishedCount());
        assertEquals(200L, siteCaptor.getValue().getTotalBytes());
        assertNull(siteCaptor.getValue().getHomePath());

        ArgumentCaptor<xin.v5ai.vault.domain.VaultPublishRelease> releaseCaptor =
            ArgumentCaptor.forClass(xin.v5ai.vault.domain.VaultPublishRelease.class);
        verify(publishReleaseMapper).updateById(releaseCaptor.capture());
        assertEquals(1, releaseCaptor.getValue().getPublishedCount());
        assertFalse(releaseCaptor.getValue().getSnapshotJson().contains("notes/bad.md"));
        assertTrue(releaseCaptor.getValue().getSnapshotJson().contains("notes/good.md"));
    }

    @Test
    void deleteSiteCascadesAllDependentTables() {
        VaultPublishSite site = new VaultPublishSite();
        site.setId(302L);
        when(publishSiteMapper.selectById(302L)).thenReturn(site);

        service.deleteSite(302L);

        verify(publishPageMapper).delete(any());
        verify(publishReleaseMapper).delete(any());
        verify(publishDailyStatMapper).delete(any());
        verify(publishAssetMapper).delete(any());
        verify(publishSiteMapper).deleteById(302L);
    }

    @Test
    void getSiteStatsFillsMissingDaysAndSumsTotalViews() {
        VaultPublishSite site = new VaultPublishSite();
        site.setId(303L);
        when(publishSiteMapper.selectById(303L)).thenReturn(site);

        LocalDate today = LocalDate.now(ZoneOffset.UTC);
        VaultPublishDailyStat s1 = new VaultPublishDailyStat();
        s1.setStatDate(today.minusDays(2).toString());
        s1.setViewCount(10L);
        VaultPublishDailyStat s2 = new VaultPublishDailyStat();
        s2.setStatDate(today.toString());
        s2.setViewCount(5L);
        when(publishDailyStatMapper.selectList(any())).thenReturn(List.of(s1, s2));

        VaultPublishStatsVo stats = service.getSiteStats(303L, 7);
        assertEquals(15L, stats.getTotalViews());
        assertEquals(5L, stats.getTodayViews());
        assertEquals(15L, stats.getLast7DaysViews());
        assertEquals(7, stats.getDaily().size());
        assertEquals(today.toString(), stats.getDaily().get(6).getDate());
        assertEquals(5L, stats.getDaily().get(6).getViews());
    }

    @Test
    void requirePublishAssetForAdminReadStreamsOssAssetsFromTargetBucket() throws Exception {
        VaultAssetStorage assetStorage = mock(VaultAssetStorage.class);
        VaultStorageProperties storageProperties = new VaultStorageProperties();
        storageProperties.setPublishPublicBucket("v5-pub-public");
        storageProperties.setPublishPrivateBucket("v5-pub-private");
        VaultAdminPublishServiceImpl ossService = new VaultAdminPublishServiceImpl(
            adminMapper, shareNoteMapper, publishSiteMapper, publishPageMapper,
            publishAssetMapper, publishReleaseMapper, publishDailyStatMapper,
            null, null, null, null, null, null, null,
            assetStorage, storageProperties
        );

        VaultPublishAsset pubAsset = new VaultPublishAsset();
        pubAsset.setId(801L);
        pubAsset.setConfigId(7L);
        pubAsset.setStorageBackend(VaultPublishAsset.BACKEND_OSS);
        pubAsset.setVisibilityBucket(VaultPublishAsset.BUCKET_PUBLIC);
        pubAsset.setStorageKey("publish/share/1/aa/home4.png");
        when(publishAssetMapper.selectById(801L)).thenReturn(pubAsset);
        doAnswer(inv -> {
            OutputStream out = inv.getArgument(5);
            out.write("png-public-bytes".getBytes(StandardCharsets.UTF_8));
            return null;
        }).when(assetStorage).streamFromBucket(eq(7L), eq("v5-pub-public"), eq("publish/share/1/aa/home4.png"), eq(0L), eq(-1L), any(OutputStream.class));

        VaultPublishAsset loadedPublic = ossService.requirePublishAssetForAdminRead(801L);
        assertArrayEquals("png-public-bytes".getBytes(StandardCharsets.UTF_8), loadedPublic.getContent());

        VaultPublishAsset privAsset = new VaultPublishAsset();
        privAsset.setId(802L);
        privAsset.setConfigId(7L);
        privAsset.setStorageBackend(VaultPublishAsset.BACKEND_OSS);
        privAsset.setVisibilityBucket(VaultPublishAsset.BUCKET_PRIVATE);
        privAsset.setStorageKey("publish/share/2/bb/secret.png");
        when(publishAssetMapper.selectById(802L)).thenReturn(privAsset);
        doAnswer(inv -> {
            OutputStream out = inv.getArgument(5);
            out.write("png-private-bytes".getBytes(StandardCharsets.UTF_8));
            return null;
        }).when(assetStorage).streamFromBucket(eq(7L), eq("v5-pub-private"), eq("publish/share/2/bb/secret.png"), eq(0L), eq(-1L), any(OutputStream.class));

        VaultPublishAsset loadedPrivate = ossService.requirePublishAssetForAdminRead(802L);
        assertArrayEquals("png-private-bytes".getBytes(StandardCharsets.UTF_8), loadedPrivate.getContent());
    }

    @Test
    void getSitePageContentReturnsSiteAssetsForPreview() {
        VaultPublishSite site = new VaultPublishSite();
        site.setId(901L);
        when(publishSiteMapper.selectById(901L)).thenReturn(site);

        VaultPublishPage page = new VaultPublishPage();
        page.setId(902L);
        page.setSiteId(901L);
        page.setRelPath("docs/intro.md");
        page.setTitle("Intro");
        page.setSizeBytes(64L);
        when(publishPageMapper.selectById(902L)).thenReturn(page);
        when(publishPageMapper.selectContentById(902L)).thenReturn("![home4](attachments/home4.png)");

        VaultPublishAsset asset = new VaultPublishAsset();
        asset.setId(903L);
        asset.setOwnerType("site");
        asset.setOwnerId(901L);
        asset.setRelPath("docs/attachments/home4.png");
        asset.setMimeType("image/png");
        asset.setSizeBytes(1234L);
        when(publishAssetMapper.selectList(any())).thenReturn(List.of(asset));

        VaultAdminSitePageContentVo vo = service.getSitePageContent(901L, 902L);
        assertNotNull(vo.getAssets());
        assertEquals(1, vo.getAssets().size());
        assertEquals("903", vo.getAssets().get(0).getAssetId());
        assertEquals("docs/attachments/home4.png", vo.getAssets().get(0).getRelPath());
    }
}
