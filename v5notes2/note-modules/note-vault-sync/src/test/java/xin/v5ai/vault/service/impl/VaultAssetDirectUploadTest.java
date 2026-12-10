package xin.v5ai.vault.service.impl;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import xin.v5ai.vault.VaultErrorCodes;
import xin.v5ai.vault.config.VaultStorageProperties;
import xin.v5ai.vault.domain.VaultAssetRef;
import xin.v5ai.vault.domain.VaultAssetUploadPending;
import xin.v5ai.vault.domain.VaultSpace;
import xin.v5ai.vault.domain.bo.VaultAssetCommitBo;
import xin.v5ai.vault.domain.bo.VaultAssetPresignUploadBo;
import xin.v5ai.vault.domain.vo.VaultAssetPresignUploadVo;
import xin.v5ai.vault.exception.VaultBusinessException;
import xin.v5ai.vault.mapper.VaultAssetRefMapper;
import xin.v5ai.vault.mapper.VaultAssetUploadPendingMapper;
import xin.v5ai.vault.mapper.VaultSpaceMapper;
import xin.v5ai.vault.service.IVaultAssetService;
import xin.v5ai.vault.service.VaultAssetStorage;
import xin.v5ai.vault.service.model.VaultAssetCapability;
import xin.v5ai.vault.service.model.VaultStoredObject;

import java.util.Date;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class VaultAssetDirectUploadTest {

    private static final Long USER_ID = 1001L;
    private static final Long VAULT_ID = 2002L;
    private static final Long CONFIG_ID = 9L;
    private static final String HEX = "a".repeat(64);
    private static final String HASH = "sha256:" + HEX;

    private VaultAssetRefMapper refMapper;
    private VaultSpaceMapper spaceMapper;
    private VaultAssetStorage storage;
    private VaultAssetUploadPendingMapper pendingMapper;
    private VaultStorageProperties storageProperties;
    private VaultAssetServiceImpl service;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        refMapper = mock(VaultAssetRefMapper.class);
        spaceMapper = mock(VaultSpaceMapper.class);
        storage = mock(VaultAssetStorage.class);
        pendingMapper = mock(VaultAssetUploadPendingMapper.class);
        storageProperties = new VaultStorageProperties();
        storageProperties.setDirectUploadEnabled(true);
        storageProperties.setSyncBucket("v5-sync-private");

        VaultSpace space = new VaultSpace();
        space.setId(VAULT_ID);
        space.setUserId(USER_ID);
        when(spaceMapper.selectById(VAULT_ID)).thenReturn(space);

        ObjectProvider<VaultAssetStorage> storageProvider = mock(ObjectProvider.class);
        when(storageProvider.getIfAvailable()).thenReturn(storage);
        ObjectProvider<VaultAssetUploadPendingMapper> pendingProvider = mock(ObjectProvider.class);
        when(pendingProvider.getIfAvailable()).thenReturn(pendingMapper);
        ObjectProvider<VaultStorageProperties> propsProvider = mock(ObjectProvider.class);
        when(propsProvider.getIfAvailable()).thenReturn(storageProperties);

        service = new VaultAssetServiceImpl(
            refMapper, spaceMapper, storageProvider, null, pendingProvider, propsProvider
        );
    }

    @Test
    void presignUpload_returnsInstantWhenHashAlreadyExistsInVault() throws Exception {
        VaultAssetRef existing = new VaultAssetRef();
        existing.setAssetId(88L);
        existing.setVaultId(VAULT_ID);
        existing.setSha256(HASH);
        existing.setSizeBytes(4096L);
        when(refMapper.selectOne(any())).thenReturn(existing);

        VaultAssetPresignUploadBo bo = new VaultAssetPresignUploadBo();
        bo.setSha256(HASH);
        bo.setSizeBytes(4096L);
        bo.setMimeType("image/png");

        VaultAssetPresignUploadVo vo = service.presignUpload(USER_ID, VAULT_ID, bo);

        assertEquals(VaultAssetPresignUploadVo.MODE_INSTANT, vo.getMode());
        assertEquals("88", vo.getAssetId());
        assertEquals(HASH, vo.getSha256());
        assertEquals(4096L, vo.getSizeBytes());
        verify(pendingMapper, never()).insert(any(VaultAssetUploadPending.class));
    }

    @Test
    void presignUpload_fallsBackToProxyWhenFlagDisabledOrNonS3() throws Exception {
        storageProperties.setDirectUploadEnabled(false);
        VaultAssetPresignUploadBo bo = new VaultAssetPresignUploadBo();
        bo.setSha256(HASH);
        bo.setSizeBytes(1024L);
        bo.setMimeType("application/pdf");

        VaultAssetPresignUploadVo vo = service.presignUpload(USER_ID, VAULT_ID, bo);

        assertEquals(VaultAssetPresignUploadVo.MODE_PROXY, vo.getMode());
        assertEquals("/vault/v1/vaults/" + VAULT_ID + "/assets", vo.getFallbackUrl());

        storageProperties.setDirectUploadEnabled(true);
        when(storage.supportsDirectUpload()).thenReturn(false);
        VaultAssetPresignUploadVo vo2 = service.presignUpload(USER_ID, VAULT_ID, bo);
        assertEquals(VaultAssetPresignUploadVo.MODE_PROXY, vo2.getMode());
    }

    @Test
    void presignAndCommit_directUploadSucceedsAndRegistersAsset() throws Exception {
        String key = USER_ID + "/vault/" + VAULT_ID + "/aa/" + HEX;
        when(storage.supportsDirectUpload()).thenReturn(true);
        when(storage.targetConfigId()).thenReturn(CONFIG_ID);
        when(storage.buildSyncObjectKey(USER_ID, VAULT_ID, HEX)).thenReturn(key);
        when(storage.presignPutInBucket(eq(CONFIG_ID), eq("v5-sync-private"), eq(key), eq(2048L), eq("image/png"), anyInt()))
            .thenReturn(Optional.of(new VaultAssetStorage.PresignPutDescriptor(
                "https://oss.v5notes.test/put-signed",
                Map.of("Content-Type", "image/png"),
                900L,
                CONFIG_ID,
                key
            )));

        VaultAssetPresignUploadBo presignBo = new VaultAssetPresignUploadBo();
        presignBo.setSha256(HASH);
        presignBo.setSizeBytes(2048L);
        presignBo.setMimeType("image/png");

        VaultAssetPresignUploadVo presignVo = service.presignUpload(USER_ID, VAULT_ID, presignBo);
        assertEquals(VaultAssetPresignUploadVo.MODE_DIRECT, presignVo.getMode());
        assertNotNull(presignVo.getUploadId());
        assertEquals("https://oss.v5notes.test/put-signed", presignVo.getUrl());
        verify(pendingMapper).insert(any(VaultAssetUploadPending.class));

        VaultAssetUploadPending pending = new VaultAssetUploadPending();
        pending.setUploadId(presignVo.getUploadId());
        pending.setUserId(USER_ID);
        pending.setVaultId(VAULT_ID);
        pending.setScope(VaultAssetUploadPending.SCOPE_SYNC);
        pending.setSha256(HASH);
        pending.setSizeBytes(2048L);
        pending.setMimeType("image/png");
        pending.setConfigId(CONFIG_ID);
        pending.setStorageKey(key);
        pending.setStatus(VaultAssetUploadPending.STATUS_PENDING);
        pending.setExpiresAt(new Date(System.currentTimeMillis() + 600_000L));
        when(pendingMapper.selectById(presignVo.getUploadId())).thenReturn(pending);

        when(pendingMapper.update(isNull(), any())).thenReturn(1);
        when(storage.statObject(CONFIG_ID, "v5-sync-private", key))
            .thenReturn(new VaultAssetStorage.StoredObjectStat(true, 2048L, "\"etag-123\""));
        when(storage.registerDirectObject(USER_ID, VAULT_ID, CONFIG_ID, key, HASH, 2048L, "image/png", "photo.png"))
            .thenReturn(new VaultStoredObject("777", key, CONFIG_ID, HASH, 2048L, "image/png"));
        when(storage.capability()).thenReturn(VaultAssetCapability.s3());

        VaultAssetCommitBo commitBo = new VaultAssetCommitBo();
        commitBo.setUploadId(presignVo.getUploadId());
        commitBo.setFileName("photo.png");
        commitBo.setEtag("etag-123");

        IVaultAssetService.StoredResult result = service.commitDirectUpload(USER_ID, VAULT_ID, commitBo);
        assertEquals("777", result.assetId());
        assertEquals(HASH, result.sha256());
        assertEquals(2048L, result.sizeBytes());
        assertFalse(result.deduplicated());
        assertEquals(VaultAssetUploadPending.STATUS_COMMITTED, pending.getStatus());
        verify(pendingMapper).update(isNull(), any());
    }

    @Test
    void commitDirectUpload_abortsAndDeletesObjectWhenEtagMismatches() throws Exception {
        String key = USER_ID + "/vault/" + VAULT_ID + "/aa/" + HEX;
        VaultAssetUploadPending pending = new VaultAssetUploadPending();
        pending.setUploadId("u-etag-bad");
        pending.setUserId(USER_ID);
        pending.setVaultId(VAULT_ID);
        pending.setScope(VaultAssetUploadPending.SCOPE_SYNC);
        pending.setSha256(HASH);
        pending.setSizeBytes(2048L);
        pending.setConfigId(CONFIG_ID);
        pending.setStorageKey(key);
        pending.setStatus(VaultAssetUploadPending.STATUS_PENDING);
        when(pendingMapper.selectById("u-etag-bad")).thenReturn(pending);
        when(storage.statObject(CONFIG_ID, "v5-sync-private", key))
            .thenReturn(new VaultAssetStorage.StoredObjectStat(true, 2048L, "\"server-etag\""));

        VaultAssetCommitBo bo = new VaultAssetCommitBo();
        bo.setUploadId("u-etag-bad");
        bo.setEtag("\"client-wrong-etag\"");

        VaultBusinessException ex = assertThrows(VaultBusinessException.class,
            () -> service.commitDirectUpload(USER_ID, VAULT_ID, bo));
        assertEquals(VaultErrorCodes.HASH_MISMATCH, ex.getErrorCode());
        assertEquals(VaultAssetUploadPending.STATUS_ABORTED, pending.getStatus());
        verify(storage).deleteFromBucket(CONFIG_ID, "v5-sync-private", key);
    }

    @Test
    void commitDirectUpload_returnsExistingAssetOnConcurrentClaimRace() throws Exception {
        String key = USER_ID + "/vault/" + VAULT_ID + "/aa/" + HEX;
        VaultAssetUploadPending pending = new VaultAssetUploadPending();
        pending.setUploadId("u-race");
        pending.setUserId(USER_ID);
        pending.setVaultId(VAULT_ID);
        pending.setScope(VaultAssetUploadPending.SCOPE_SYNC);
        pending.setSha256(HASH);
        pending.setSizeBytes(2048L);
        pending.setConfigId(CONFIG_ID);
        pending.setStorageKey(key);
        pending.setStatus(VaultAssetUploadPending.STATUS_PENDING);
        when(pendingMapper.selectById("u-race")).thenReturn(pending);
        when(storage.statObject(CONFIG_ID, "v5-sync-private", key))
            .thenReturn(new VaultAssetStorage.StoredObjectStat(true, 2048L, "etag-race"));
        when(pendingMapper.update(isNull(), any())).thenReturn(0);

        VaultAssetRef committedRef = new VaultAssetRef();
        committedRef.setAssetId(999L);
        committedRef.setVaultId(VAULT_ID);
        committedRef.setSha256(HASH);
        committedRef.setSizeBytes(2048L);
        committedRef.setMimeType("image/png");
        when(refMapper.selectOne(any())).thenReturn(committedRef);
        when(storage.capability()).thenReturn(VaultAssetCapability.s3());

        VaultAssetCommitBo bo = new VaultAssetCommitBo();
        bo.setUploadId("u-race");

        IVaultAssetService.StoredResult result = service.commitDirectUpload(USER_ID, VAULT_ID, bo);
        assertEquals("999", result.assetId());
        assertTrue(result.deduplicated());
        verify(storage, never()).registerDirectObject(any(), any(), any(), any(), any(), anyLong(), any(), any());
    }

    @Test
    void commitDirectUpload_abortsAndDeletesObjectWhenSizeMismatches() throws Exception {
        String key = USER_ID + "/vault/" + VAULT_ID + "/aa/" + HEX;
        VaultAssetUploadPending pending = new VaultAssetUploadPending();
        pending.setUploadId("u-mismatch");
        pending.setUserId(USER_ID);
        pending.setVaultId(VAULT_ID);
        pending.setScope(VaultAssetUploadPending.SCOPE_SYNC);
        pending.setSha256(HASH);
        pending.setSizeBytes(2048L);
        pending.setConfigId(CONFIG_ID);
        pending.setStorageKey(key);
        pending.setStatus(VaultAssetUploadPending.STATUS_PENDING);
        when(pendingMapper.selectById("u-mismatch")).thenReturn(pending);
        when(storage.statObject(CONFIG_ID, "v5-sync-private", key))
            .thenReturn(new VaultAssetStorage.StoredObjectStat(true, 9999L, "etag-bad"));

        VaultAssetCommitBo bo = new VaultAssetCommitBo();
        bo.setUploadId("u-mismatch");

        VaultBusinessException ex = assertThrows(VaultBusinessException.class,
            () -> service.commitDirectUpload(USER_ID, VAULT_ID, bo));
        assertEquals(VaultErrorCodes.HASH_MISMATCH, ex.getErrorCode());
        assertEquals(VaultAssetUploadPending.STATUS_ABORTED, pending.getStatus());
        verify(storage).deleteFromBucket(CONFIG_ID, "v5-sync-private", key);
    }

    @Test
    void cleanExpiredPendingUploads_deletesUnreferencedAndPreservesReferencedObjects() throws Exception {
        VaultAssetUploadPending unref = new VaultAssetUploadPending();
        unref.setUploadId("u-unref");
        unref.setScope(VaultAssetUploadPending.SCOPE_SYNC);
        unref.setVaultId(VAULT_ID);
        unref.setSha256(HASH);
        unref.setConfigId(CONFIG_ID);
        unref.setStorageKey("k/unref");
        unref.setStatus(VaultAssetUploadPending.STATUS_PENDING);

        VaultAssetUploadPending refed = new VaultAssetUploadPending();
        refed.setUploadId("u-refed");
        refed.setScope(VaultAssetUploadPending.SCOPE_SYNC);
        refed.setVaultId(VAULT_ID);
        refed.setSha256("sha256:" + "b".repeat(64));
        refed.setConfigId(CONFIG_ID);
        refed.setStorageKey("k/refed");
        refed.setStatus(VaultAssetUploadPending.STATUS_PENDING);

        when(pendingMapper.selectList(any())).thenReturn(List.of(unref, refed));
        VaultAssetRef existingRef = new VaultAssetRef();
        existingRef.setAssetId(123L);
        when(refMapper.selectOne(any())).thenReturn(null).thenReturn(existingRef);

        int cleaned = service.cleanExpiredPendingUploads();

        assertEquals(2, cleaned);
        verify(storage).deleteFromBucket(CONFIG_ID, "v5-sync-private", "k/unref");
        verify(storage, never()).deleteFromBucket(CONFIG_ID, "v5-sync-private", "k/refed");
        assertEquals(VaultAssetUploadPending.STATUS_EXPIRED, unref.getStatus());
        assertEquals(VaultAssetUploadPending.STATUS_EXPIRED, refed.getStatus());
    }
}
