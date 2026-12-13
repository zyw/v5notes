package xin.v5ai.vault.service.impl;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import tools.jackson.databind.json.JsonMapper;
import xin.v5ai.vault.VaultErrorCodes;
import xin.v5ai.vault.config.VaultStorageProperties;
import xin.v5ai.vault.domain.VaultAssetUploadPending;
import xin.v5ai.vault.domain.VaultPublishAsset;
import xin.v5ai.vault.domain.VaultPublishDailyStat;
import xin.v5ai.vault.domain.VaultPublishSite;
import xin.v5ai.vault.domain.VaultShareNote;
import xin.v5ai.vault.domain.bo.VaultPublishAssetCommitBo;
import xin.v5ai.vault.domain.bo.VaultPublishAssetPresignBo;
import xin.v5ai.vault.domain.bo.VaultSharePatchBo;
import xin.v5ai.vault.domain.bo.VaultShareUpsertBo;
import xin.v5ai.vault.domain.vo.VaultAssetPresignUploadVo;
import xin.v5ai.vault.domain.vo.VaultPublicAssetVo;
import xin.v5ai.vault.exception.VaultBusinessException;
import xin.v5ai.vault.mapper.*;
import xin.v5ai.vault.service.IVaultPublishService;
import xin.v5ai.vault.service.VaultAssetStorage;
import xin.v5ai.vault.util.VaultDomainDnsVerifier;

import org.springframework.transaction.annotation.Transactional;

import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Date;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class VaultPublishOssCdnTest {

    @BeforeAll
    static void initTableInfo() {
        MybatisConfiguration cfg = new MybatisConfiguration();
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(cfg, ""), VaultPublishAsset.class);
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(cfg, ""), VaultPublishDailyStat.class);
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(cfg, ""), VaultShareNote.class);
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(cfg, ""), VaultAssetUploadPending.class);
    }

    private static final Long USER_ID = 101L;
    private static final Long SITE_ID = 505L;
    private static final Long CONFIG_ID = 7L;
    private static final String HEX = "c".repeat(64);
    private static final String HASH = "sha256:" + HEX;

    private VaultShareNoteMapper shareNoteMapper;
    private VaultPublishSiteMapper publishSiteMapper;
    private VaultPublishPageMapper publishPageMapper;
    private VaultPublishAssetMapper publishAssetMapper;
    private VaultPublishReleaseMapper publishReleaseMapper;
    private VaultPublishDailyStatMapper publishDailyStatMapper;
    private VaultAdminMapper adminMapper;
    private VaultAssetStorage assetStorage;
    private VaultAssetUploadPendingMapper pendingMapper;
    private VaultStorageProperties storageProperties;
    private VaultPublishServiceImpl service;

    @BeforeEach
    void setUp() {
        shareNoteMapper = mock(VaultShareNoteMapper.class);
        publishSiteMapper = mock(VaultPublishSiteMapper.class);
        publishPageMapper = mock(VaultPublishPageMapper.class);
        publishAssetMapper = mock(VaultPublishAssetMapper.class);
        publishReleaseMapper = mock(VaultPublishReleaseMapper.class);
        publishDailyStatMapper = mock(VaultPublishDailyStatMapper.class);
        adminMapper = mock(VaultAdminMapper.class);
        assetStorage = mock(VaultAssetStorage.class);
        pendingMapper = mock(VaultAssetUploadPendingMapper.class);
        storageProperties = new VaultStorageProperties();
        storageProperties.setDirectUploadEnabled(true);
        storageProperties.setPublishPublicBucket("v5-pub-public");
        storageProperties.setPublishPrivateBucket("v5-pub-private");
        storageProperties.setPublishCdnDomain("https://cdn.v5notes.example");

        when(adminMapper.selectSysConfigsByPrefix(anyString())).thenReturn(List.of(
            Map.of("configKey", VaultPublishServiceImpl.KEY_SITE_PUBLISH_ENABLE, "configValue", "true"),
            Map.of("configKey", VaultPublishServiceImpl.KEY_SHARE_ENABLE, "configValue", "true")
        ));

        service = new VaultPublishServiceImpl(
            shareNoteMapper,
            publishSiteMapper,
            publishPageMapper,
            publishAssetMapper,
            publishReleaseMapper,
            publishDailyStatMapper,
            adminMapper,
            JsonMapper.builder().build(),
            mock(VaultDomainDnsVerifier.class),
            null,
            "test-secret",
            null,
            null,
            null,
            null,
            null,
            null,
            assetStorage,
            pendingMapper,
            storageProperties
        );
    }

    @Test
    void presignAndCommitPublishAsset_publicSiteGeneratesCdnUrl() throws Exception {
        VaultPublishSite site = new VaultPublishSite();
        site.setId(SITE_ID);
        site.setUserId(USER_ID);
        site.setVisibility("public");
        site.setPasswordHash(null);
        when(publishSiteMapper.selectById(SITE_ID)).thenReturn(site);

        String expectedKey = "publish/site/" + SITE_ID + "/cc/" + HEX + ".png";
        when(assetStorage.supportsDirectUpload()).thenReturn(true);
        when(assetStorage.targetConfigId()).thenReturn(CONFIG_ID);
        when(assetStorage.presignPutInBucket(eq(CONFIG_ID), eq("v5-pub-public"), eq(expectedKey), eq(1024L), eq("image/png"), anyInt()))
            .thenReturn(Optional.of(new VaultAssetStorage.PresignPutDescriptor(
                "https://oss.example/pub-put",
                Map.of("Content-Type", "image/png"),
                900L,
                CONFIG_ID,
                expectedKey
            )));

        VaultPublishAssetPresignBo presignBo = new VaultPublishAssetPresignBo();
        presignBo.setOwnerType("site");
        presignBo.setOwnerId(String.valueOf(SITE_ID));
        presignBo.setRelPath("assets/cover.png");
        presignBo.setContentHash(HASH);
        presignBo.setSizeBytes(1024L);
        presignBo.setMimeType("image/png");

        VaultAssetPresignUploadVo presignVo = service.presignPublishAsset(USER_ID, presignBo);
        assertEquals(VaultAssetPresignUploadVo.MODE_DIRECT, presignVo.getMode());
        assertEquals("https://oss.example/pub-put", presignVo.getUrl());
        verify(pendingMapper).insert(any(VaultAssetUploadPending.class));

        VaultAssetUploadPending pending = new VaultAssetUploadPending();
        pending.setUploadId(presignVo.getUploadId());
        pending.setUserId(USER_ID);
        pending.setScope(VaultAssetUploadPending.SCOPE_PUBLISH);
        pending.setOwnerType("site");
        pending.setOwnerId(SITE_ID);
        pending.setRelPath("assets/cover.png");
        pending.setSha256(HASH);
        pending.setSizeBytes(1024L);
        pending.setMimeType("image/png");
        pending.setConfigId(CONFIG_ID);
        pending.setStorageKey(expectedKey);
        pending.setVisibilityBucket(VaultPublishAsset.BUCKET_PUBLIC);
        pending.setStatus(VaultAssetUploadPending.STATUS_PENDING);
        pending.setExpiresAt(new Date(System.currentTimeMillis() + 600_000L));
        when(pendingMapper.selectById(presignVo.getUploadId())).thenReturn(pending);
        when(pendingMapper.update(isNull(), any())).thenReturn(1);
        when(assetStorage.statObject(CONFIG_ID, "v5-pub-public", expectedKey))
            .thenReturn(new VaultAssetStorage.StoredObjectStat(true, 1024L, "\"etag-1\""));

        VaultPublishAssetCommitBo commitBo = new VaultPublishAssetCommitBo();
        commitBo.setUploadId(presignVo.getUploadId());
        commitBo.setEtag("etag-1");

        VaultPublicAssetVo vo = service.commitPublishAsset(USER_ID, commitBo);
        assertEquals("https://cdn.v5notes.example/" + expectedKey, vo.getUrl());
        assertEquals(VaultAssetUploadPending.STATUS_COMMITTED, pending.getStatus());
        verify(publishAssetMapper).insert(any(VaultPublishAsset.class));
    }

    @Test
    void commitPublishAsset_abortsWhenEtagMismatches() throws Exception {
        String expectedKey = "publish/site/" + SITE_ID + "/cc/" + HEX + ".png";
        VaultAssetUploadPending pending = new VaultAssetUploadPending();
        pending.setUploadId("pub-etag-bad");
        pending.setUserId(USER_ID);
        pending.setScope(VaultAssetUploadPending.SCOPE_PUBLISH);
        pending.setOwnerType("site");
        pending.setOwnerId(SITE_ID);
        pending.setRelPath("assets/cover.png");
        pending.setSha256(HASH);
        pending.setSizeBytes(1024L);
        pending.setConfigId(CONFIG_ID);
        pending.setStorageKey(expectedKey);
        pending.setVisibilityBucket(VaultPublishAsset.BUCKET_PUBLIC);
        pending.setStatus(VaultAssetUploadPending.STATUS_PENDING);
        pending.setExpiresAt(new Date(System.currentTimeMillis() + 600_000L));
        when(pendingMapper.selectById("pub-etag-bad")).thenReturn(pending);
        when(assetStorage.statObject(CONFIG_ID, "v5-pub-public", expectedKey))
            .thenReturn(new VaultAssetStorage.StoredObjectStat(true, 1024L, "\"server-etag\""));

        VaultPublishAssetCommitBo commitBo = new VaultPublishAssetCommitBo();
        commitBo.setUploadId("pub-etag-bad");
        commitBo.setEtag("\"wrong-etag\"");

        VaultBusinessException ex = assertThrows(VaultBusinessException.class,
            () -> service.commitPublishAsset(USER_ID, commitBo));
        assertEquals(VaultErrorCodes.HASH_MISMATCH, ex.getBusinessCode());
        assertEquals(VaultAssetUploadPending.STATUS_ABORTED, pending.getStatus());
        verify(assetStorage).deleteFromBucket(CONFIG_ID, "v5-pub-public", expectedKey);
    }

    @Test
    void revokeShare_defersOssDeleteUntilTransactionAfterCommit() throws Exception {
        VaultShareNote share = new VaultShareNote();
        share.setId(707L);
        share.setUserId(USER_ID);
        share.setStatus("1");
        when(shareNoteMapper.selectById(707L)).thenReturn(share);

        VaultPublishAsset ossAsset = new VaultPublishAsset();
        ossAsset.setId(808L);
        ossAsset.setOwnerType("share");
        ossAsset.setOwnerId(707L);
        ossAsset.setStorageBackend(VaultPublishAsset.BACKEND_OSS);
        ossAsset.setVisibilityBucket(VaultPublishAsset.BUCKET_PUBLIC);
        ossAsset.setConfigId(CONFIG_ID);
        ossAsset.setStorageKey("publish/share/707/cc/" + HEX + ".png");
        when(publishAssetMapper.selectList(any())).thenReturn(List.of(ossAsset));
        when(publishAssetMapper.selectCount(any())).thenReturn(0L);

        TransactionSynchronizationManager.initSynchronization();
        TransactionSynchronizationManager.setActualTransactionActive(true);
        try {
            service.revokeShare(USER_ID, 707L);
            // 事务提交前不应触发物理删 OSS
            verify(assetStorage, never()).deleteFromBucket(any(), any(), any());
            for (TransactionSynchronization sync : TransactionSynchronizationManager.getSynchronizations()) {
                sync.afterCommit();
            }
            verify(assetStorage).deleteFromBucket(CONFIG_ID, "v5-pub-public", ossAsset.getStorageKey());
        } finally {
            TransactionSynchronizationManager.setActualTransactionActive(false);
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    @Test
    void resolvePublicAssetRedirect_distinguishesPublicCdnPrivatePresignAndDb() throws Exception {
        VaultPublishAsset pubOss = new VaultPublishAsset();
        pubOss.setStorageBackend(VaultPublishAsset.BACKEND_OSS);
        pubOss.setVisibilityBucket(VaultPublishAsset.BUCKET_PUBLIC);
        pubOss.setStorageKey("publish/site/1/cc/hash.png");
        pubOss.setCdnUrl("https://cdn.v5notes.example/publish/site/1/cc/hash.png");

        Optional<IVaultPublishService.PublicAssetRedirect> pubRedirect = service.resolvePublicAssetRedirect(pubOss);
        assertTrue(pubRedirect.isPresent());
        assertTrue(pubRedirect.get().immutablePublic());
        assertEquals("https://cdn.v5notes.example/publish/site/1/cc/hash.png", pubRedirect.get().location());

        VaultPublishAsset privOss = new VaultPublishAsset();
        privOss.setStorageBackend(VaultPublishAsset.BACKEND_OSS);
        privOss.setVisibilityBucket(VaultPublishAsset.BUCKET_PRIVATE);
        privOss.setConfigId(CONFIG_ID);
        privOss.setStorageKey("publish/site/1/dd/secret.png");
        when(assetStorage.presignGetInBucket(eq(CONFIG_ID), eq("v5-pub-private"), eq("publish/site/1/dd/secret.png"), anyInt()))
            .thenReturn(Optional.of("https://oss.example/signed-get?exp=300"));

        Optional<IVaultPublishService.PublicAssetRedirect> privRedirect = service.resolvePublicAssetRedirect(privOss);
        assertTrue(privRedirect.isPresent());
        assertFalse(privRedirect.get().immutablePublic());
        assertEquals("https://oss.example/signed-get?exp=300", privRedirect.get().location());

        VaultPublishAsset dbAsset = new VaultPublishAsset();
        dbAsset.setStorageBackend(VaultPublishAsset.BACKEND_DB);
        assertTrue(service.resolvePublicAssetRedirect(dbAsset).isEmpty());
    }

    @Test
    void migrateDbAssetsToOss_uploadsAndUpdatesMetadata() throws Exception {
        VaultPublishSite site = new VaultPublishSite();
        site.setId(SITE_ID);
        site.setVisibility("public");
        site.setPasswordHash(null);
        when(publishSiteMapper.selectById(SITE_ID)).thenReturn(site);

        VaultPublishAsset dbRow = new VaultPublishAsset();
        dbRow.setId(901L);
        dbRow.setOwnerType("site");
        dbRow.setOwnerId(SITE_ID);
        dbRow.setRelPath("img/a.png");
        dbRow.setContentHash(HASH);
        dbRow.setMimeType("image/png");
        dbRow.setStorageBackend(VaultPublishAsset.BACKEND_DB);

        when(assetStorage.supportsDirectUpload()).thenReturn(true);
        when(assetStorage.targetConfigId()).thenReturn(CONFIG_ID);
        when(publishAssetMapper.selectList(any())).thenReturn(List.of(dbRow));
        when(publishAssetMapper.selectContentById(901L)).thenReturn(new byte[]{1, 2, 3, 4});

        IVaultPublishService.PublishAssetMigrationResult result = service.migrateDbAssetsToOss(10);

        assertEquals(1, result.scanned());
        assertEquals(1, result.migrated());
        assertEquals(0, result.failed());
        verify(assetStorage).putBytesInBucket(
            eq(CONFIG_ID),
            eq("v5-pub-public"),
            eq("publish/site/" + SITE_ID + "/cc/" + HEX + ".png"),
            any(byte[].class),
            eq("image/png")
        );
        verify(publishAssetMapper).update(isNull(), any());
    }

    @Test
    void upsertShare_nullAssetsPreservesExistingOssAssets() {
        VaultShareNote existing = new VaultShareNote();
        existing.setId(707L);
        existing.setUserId(USER_ID);
        existing.setLocalVaultKey("lv-1");
        existing.setSourcePath("note.md");
        existing.setTitle("Old");
        existing.setContentHash("sha256:" + "a".repeat(64));
        existing.setShareToken("tok1234567890123");
        existing.setStatus("1");
        when(shareNoteMapper.selectOne(any())).thenReturn(existing);
        when(publishAssetMapper.selectList(any())).thenReturn(List.of());

        VaultShareUpsertBo bo = new VaultShareUpsertBo();
        bo.setLocalVaultKey("lv-1");
        bo.setSourcePath("note.md");
        bo.setTitle("New");
        bo.setContent("updated body");
        bo.setAssets(null);

        service.upsertShare(USER_ID, bo);

        verify(shareNoteMapper).updateById(any(VaultShareNote.class));
        verify(publishAssetMapper, never()).delete(any());
        verify(publishAssetMapper, never()).deleteById(any(Long.class));
    }

    @Test
    void patchShare_addingPasswordOrExpiryMigratesBucketClearsCdnAndDeletesPublicAfterCommit() throws Exception {
        VaultShareNote share = new VaultShareNote();
        share.setId(708L);
        share.setUserId(USER_ID);
        share.setStatus("1");
        share.setPasswordHash(null);
        share.setExpiresAt(null);
        when(shareNoteMapper.selectById(708L)).thenReturn(share);

        String key = "publish/share/708/cc/" + HEX + ".png";
        VaultPublishAsset publicOssAsset = new VaultPublishAsset();
        publicOssAsset.setId(910L);
        publicOssAsset.setOwnerType("share");
        publicOssAsset.setOwnerId(708L);
        publicOssAsset.setMimeType("image/png");
        publicOssAsset.setConfigId(CONFIG_ID);
        publicOssAsset.setStorageBackend(VaultPublishAsset.BACKEND_OSS);
        publicOssAsset.setVisibilityBucket(VaultPublishAsset.BUCKET_PUBLIC);
        publicOssAsset.setStorageKey(key);
        publicOssAsset.setCdnUrl("https://cdn.v5notes.example/" + key);
        when(publishAssetMapper.selectList(any())).thenReturn(List.of(publicOssAsset));
        when(publishAssetMapper.selectCount(any())).thenReturn(0L);

        TransactionSynchronizationManager.initSynchronization();
        TransactionSynchronizationManager.setActualTransactionActive(true);
        try {
            VaultSharePatchBo pwdBo = new VaultSharePatchBo();
            pwdBo.setPasswordAction("set");
            pwdBo.setPassword("secret123");
            service.patchShare(USER_ID, 708L, pwdBo);

            verify(assetStorage).copyBetweenBuckets(CONFIG_ID, "v5-pub-public", "v5-pub-private", key, "image/png");
            verify(publishAssetMapper, times(1)).update(isNull(), any());
            // 事务提交前不应删除公开桶原对象
            verify(assetStorage, never()).deleteFromBucket(any(), any(), any());
            for (TransactionSynchronization sync : TransactionSynchronizationManager.getSynchronizations()) {
                sync.afterCommit();
            }
            verify(assetStorage).deleteFromBucket(CONFIG_ID, "v5-pub-public", key);
        } finally {
            TransactionSynchronizationManager.setActualTransactionActive(false);
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    @Test
    void patchShare_clearingPasswordMigratesPrivateObjectBackToPublicBucket() throws Exception {
        VaultShareNote share = new VaultShareNote();
        share.setId(709L);
        share.setUserId(USER_ID);
        share.setStatus("1");
        share.setPasswordHash("$2a$10$dummyhash");
        share.setExpiresAt(null);
        when(shareNoteMapper.selectById(709L)).thenReturn(share);

        String key = "publish/share/709/cc/" + HEX + ".png";
        VaultPublishAsset privateOssAsset = new VaultPublishAsset();
        privateOssAsset.setId(911L);
        privateOssAsset.setOwnerType("share");
        privateOssAsset.setOwnerId(709L);
        privateOssAsset.setMimeType("image/png");
        privateOssAsset.setConfigId(CONFIG_ID);
        privateOssAsset.setStorageBackend(VaultPublishAsset.BACKEND_OSS);
        privateOssAsset.setVisibilityBucket(VaultPublishAsset.BUCKET_PRIVATE);
        privateOssAsset.setStorageKey(key);
        privateOssAsset.setCdnUrl(null);
        when(publishAssetMapper.selectList(any())).thenReturn(List.of(privateOssAsset));
        when(publishAssetMapper.selectCount(any())).thenReturn(0L);

        VaultSharePatchBo clearBo = new VaultSharePatchBo();
        clearBo.setPasswordAction("clear");
        service.patchShare(USER_ID, 709L, clearBo);

        verify(assetStorage).copyBetweenBuckets(CONFIG_ID, "v5-pub-private", "v5-pub-public", key, "image/png");
        verify(publishAssetMapper).update(isNull(), any());
        verify(assetStorage).deleteFromBucket(CONFIG_ID, "v5-pub-private", key);
    }

    @Test
    void patchShare_abortsWhenDualBucketMigrationFailsAndObjectMissingInTarget() throws Exception {
        VaultShareNote share = new VaultShareNote();
        share.setId(710L);
        share.setUserId(USER_ID);
        share.setStatus("1");
        share.setPasswordHash(null);
        share.setExpiresAt(null);
        when(shareNoteMapper.selectById(710L)).thenReturn(share);

        String key = "publish/share/710/cc/" + HEX + ".png";
        VaultPublishAsset publicOssAsset = new VaultPublishAsset();
        publicOssAsset.setId(912L);
        publicOssAsset.setOwnerType("share");
        publicOssAsset.setOwnerId(710L);
        publicOssAsset.setMimeType("image/png");
        publicOssAsset.setConfigId(CONFIG_ID);
        publicOssAsset.setStorageBackend(VaultPublishAsset.BACKEND_OSS);
        publicOssAsset.setVisibilityBucket(VaultPublishAsset.BUCKET_PUBLIC);
        publicOssAsset.setStorageKey(key);
        publicOssAsset.setCdnUrl("https://cdn.v5notes.example/" + key);
        when(publishAssetMapper.selectList(any())).thenReturn(List.of(publicOssAsset));
        doThrow(new RuntimeException("oss timeout"))
            .when(assetStorage).copyBetweenBuckets(CONFIG_ID, "v5-pub-public", "v5-pub-private", key, "image/png");
        when(assetStorage.statObject(CONFIG_ID, "v5-pub-private", key))
            .thenReturn(VaultAssetStorage.StoredObjectStat.missing());

        VaultSharePatchBo pwdBo = new VaultSharePatchBo();
        pwdBo.setPasswordAction("set");
        pwdBo.setPassword("secret123");

        VaultBusinessException ex = assertThrows(VaultBusinessException.class,
            () -> service.patchShare(USER_ID, 710L, pwdBo));
        assertEquals(VaultErrorCodes.ASSET_STORAGE_UNAVAILABLE, ex.getBusinessCode());
        verify(publishAssetMapper, never()).update(isNull(), any());
        verify(assetStorage, never()).deleteFromBucket(any(), any(), any());
    }

    @Test
    void commitPublishAsset_isNotAnnotatedTransactional() throws Exception {
        assertNull(VaultPublishServiceImpl.class
            .getMethod("commitPublishAsset", Long.class, VaultPublishAssetCommitBo.class)
            .getAnnotation(Transactional.class));
    }

    @Test
    void commitPublishAsset_abortsAndDeletesObjectWhenHeadSniffDetectsSvg() throws Exception {
        String expectedKey = "publish/site/" + SITE_ID + "/cc/" + HEX + ".png";
        VaultAssetUploadPending pending = new VaultAssetUploadPending();
        pending.setUploadId("pub-svg-spoof");
        pending.setUserId(USER_ID);
        pending.setScope(VaultAssetUploadPending.SCOPE_PUBLISH);
        pending.setOwnerType("site");
        pending.setOwnerId(SITE_ID);
        pending.setRelPath("assets/spoof.png");
        pending.setSha256(HASH);
        pending.setSizeBytes(64L);
        pending.setMimeType("image/png");
        pending.setConfigId(CONFIG_ID);
        pending.setStorageKey(expectedKey);
        pending.setVisibilityBucket(VaultPublishAsset.BUCKET_PUBLIC);
        pending.setStatus(VaultAssetUploadPending.STATUS_PENDING);
        pending.setExpiresAt(new Date(System.currentTimeMillis() + 600_000L));
        when(pendingMapper.selectById("pub-svg-spoof")).thenReturn(pending);
        when(assetStorage.statObject(CONFIG_ID, "v5-pub-public", expectedKey))
            .thenReturn(new VaultAssetStorage.StoredObjectStat(true, 64L, "\"etag-svg\""));
        doAnswer(inv -> {
            OutputStream out = inv.getArgument(5);
            out.write("<svg xmlns=\"http://www.w3.org/2000/svg\" onload=\"alert(1)\"></svg>".getBytes(StandardCharsets.UTF_8));
            return null;
        }).when(assetStorage).streamFromBucket(eq(CONFIG_ID), eq("v5-pub-public"), eq(expectedKey), eq(0L), eq(256L), any(OutputStream.class));

        VaultPublishAssetCommitBo commitBo = new VaultPublishAssetCommitBo();
        commitBo.setUploadId("pub-svg-spoof");
        commitBo.setEtag("etag-svg");

        VaultBusinessException ex = assertThrows(VaultBusinessException.class,
            () -> service.commitPublishAsset(USER_ID, commitBo));
        assertEquals(VaultErrorCodes.ASSET_MIME_NOT_ALLOWED, ex.getBusinessCode());
        assertEquals(VaultAssetUploadPending.STATUS_ABORTED, pending.getStatus());
        verify(pendingMapper).updateById(pending);
        verify(assetStorage).deleteFromBucket(CONFIG_ID, "v5-pub-public", expectedKey);
        verify(publishAssetMapper, never()).insert(any(VaultPublishAsset.class));
    }

    @Test
    void patchShare_dualBucketPublicAssetRefreshesCdnUrlWhenDomainConfiguredOrCleared() throws Exception {
        VaultShareNote share = new VaultShareNote();
        share.setId(711L);
        share.setUserId(USER_ID);
        share.setStatus("1");
        share.setPasswordHash(null);
        share.setExpiresAt(null);
        when(shareNoteMapper.selectById(711L)).thenReturn(share);

        String key = "publish/share/711/cc/" + HEX + ".png";
        VaultPublishAsset publicOssAsset = new VaultPublishAsset();
        publicOssAsset.setId(913L);
        publicOssAsset.setOwnerType("share");
        publicOssAsset.setOwnerId(711L);
        publicOssAsset.setMimeType("image/png");
        publicOssAsset.setConfigId(CONFIG_ID);
        publicOssAsset.setStorageBackend(VaultPublishAsset.BACKEND_OSS);
        publicOssAsset.setVisibilityBucket(VaultPublishAsset.BUCKET_PUBLIC);
        publicOssAsset.setStorageKey(key);
        publicOssAsset.setCdnUrl(null);
        when(publishAssetMapper.selectList(any())).thenReturn(List.of(publicOssAsset));

        VaultSharePatchBo bo = new VaultSharePatchBo();
        bo.setExpiresIn("never");
        service.patchShare(USER_ID, 711L, bo);

        verify(assetStorage, never()).copyBetweenBuckets(any(), any(), any(), any(), any());
        verify(assetStorage, never()).deleteFromBucket(any(), any(), any());
        verify(publishAssetMapper, times(1)).update(isNull(), any());

        // 清空 CDN 域名时应同步清空已存在的 cdn_url
        publicOssAsset.setCdnUrl("https://cdn.v5notes.example/" + key);
        storageProperties.setPublishCdnDomain(null);
        service.patchShare(USER_ID, 711L, bo);

        verify(assetStorage, never()).copyBetweenBuckets(any(), any(), any(), any(), any());
        verify(assetStorage, never()).deleteFromBucket(any(), any(), any());
        verify(publishAssetMapper, times(2)).update(isNull(), any());
    }
}
