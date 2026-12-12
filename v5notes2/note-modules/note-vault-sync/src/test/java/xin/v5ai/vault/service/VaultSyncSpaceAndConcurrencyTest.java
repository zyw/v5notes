package xin.v5ai.vault.service;

import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.apache.ibatis.session.Configuration;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.redisson.api.RLock;
import org.redisson.api.RedissonClient;
import org.springframework.beans.factory.ObjectProvider;
import xin.v5ai.vault.VaultErrorCodes;
import xin.v5ai.vault.domain.VaultAssetRef;
import xin.v5ai.vault.domain.VaultChange;
import xin.v5ai.vault.domain.VaultFile;
import xin.v5ai.vault.domain.VaultReplica;
import xin.v5ai.vault.domain.VaultSpace;
import xin.v5ai.vault.domain.bo.VaultCreateBo;
import xin.v5ai.vault.domain.bo.VaultFileDeleteBo;
import xin.v5ai.vault.domain.bo.VaultFilePutBo;
import xin.v5ai.vault.domain.bo.VaultRenameBo;
import xin.v5ai.vault.domain.vo.VaultQuotaVo;
import xin.v5ai.vault.domain.vo.VaultSpaceVo;
import xin.v5ai.vault.exception.VaultBusinessException;
import xin.v5ai.vault.exception.VaultConflictException;
import xin.v5ai.vault.mapper.VaultChangeMapper;
import xin.v5ai.vault.mapper.VaultFileMapper;
import xin.v5ai.vault.mapper.VaultReplicaMapper;
import xin.v5ai.vault.mapper.VaultSpaceMapper;
import xin.v5ai.vault.service.impl.VaultSyncServiceImpl;
import xin.v5ai.vault.util.VaultContentHash;

import java.util.List;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class VaultSyncSpaceAndConcurrencyTest {

    @BeforeAll
    static void initTableInfo() {
        Configuration cfg = new Configuration();
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(cfg, ""), VaultFile.class);
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(cfg, ""), VaultSpace.class);
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(cfg, ""), VaultChange.class);
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(cfg, ""), VaultReplica.class);
    }

    @Mock
    private VaultSpaceMapper spaceMapper;
    @Mock
    private VaultReplicaMapper replicaMapper;
    @Mock
    private VaultFileMapper fileMapper;
    @Mock
    private VaultChangeMapper changeMapper;
    @Mock
    private IVaultAssetService assetService;

    private VaultSyncServiceImpl service() {
        return new VaultSyncServiceImpl(spaceMapper, replicaMapper, fileMapper, changeMapper, assetService);
    }

    private VaultSpace ownedSpace(long id, long userId, String name, long usedBytes) {
        VaultSpace space = new VaultSpace();
        space.setId(id);
        space.setUserId(userId);
        space.setName(name);
        space.setUsedBytes(usedBytes);
        lenient().when(spaceMapper.selectById(id)).thenReturn(space);
        return space;
    }

    @Test
    void renameVaultUpdatesNameAndReturnsSummary() {
        VaultSpace space = ownedSpace(10L, 7L, "OldName", 128L);
        when(fileMapper.selectCount(any())).thenReturn(1L);

        VaultCreateBo bo = new VaultCreateBo();
        bo.setName("  NewName  ");
        VaultSpaceVo vo = service().renameVault(7L, 10L, bo);

        assertEquals("10", vo.getVaultId());
        assertEquals("NewName", vo.getName());
        assertEquals("NewName", space.getName());
        verify(spaceMapper).updateById(space);
    }

    @Test
    void renameVaultRejectsNonOwner() {
        ownedSpace(10L, 99L, "Other", 0L);
        VaultCreateBo bo = new VaultCreateBo();
        bo.setName("Hacked");
        VaultBusinessException ex = assertThrows(VaultBusinessException.class,
            () -> service().renameVault(7L, 10L, bo));
        assertEquals(VaultErrorCodes.NOT_FOUND, ex.getBusinessCode());
    }

    @Test
    void deleteVaultClearsReplicasFilesAssetsAndSpace() {
        VaultSpace space = ownedSpace(10L, 7L, "TempVault", 500L);
        VaultFile assetFile = new VaultFile();
        assetFile.setId(101L);
        assetFile.setVaultId(10L);
        assetFile.setFileType("asset");
        assetFile.setRev(3L);
        assetFile.setDeleted(0);
        VaultAssetRef ref = new VaultAssetRef();
        ref.setAssetId(888L);
        when(fileMapper.selectList(any())).thenReturn(List.of(assetFile));
        when(assetService.findByFileId(101L)).thenReturn(ref);

        service().deleteVault(7L, 10L);

        verify(replicaMapper).delete(any());
        verify(fileMapper, times(1)).update(isNull(), any());
        verify(assetService).releaseReference(101L, ref);
        verify(changeMapper).delete(any());
        assertEquals(0L, space.getUsedBytes());
        verify(spaceMapper).updateById(space);
        verify(spaceMapper).deleteById(10L);
    }

    @Test
    void listVaultsChecksEmptyStatusInSingleBatchQuery() {
        VaultSpace s1 = ownedSpace(10L, 7L, "HasFiles", 100L);
        VaultSpace s2 = ownedSpace(20L, 7L, "EmptyOne", 0L);
        VaultSpace s3 = ownedSpace(30L, 7L, "EmptyTwo", 0L);
        when(spaceMapper.selectList(any())).thenReturn(List.of(s1, s2, s3));

        VaultFile liveMarker = new VaultFile();
        liveMarker.setVaultId(10L);
        when(fileMapper.selectList(any())).thenReturn(List.of(liveMarker));

        List<VaultSpaceVo> vos = service().listVaults(7L);
        assertEquals(3, vos.size());
        assertFalse(Boolean.TRUE.equals(vos.get(0).getEmpty()));
        assertTrue(Boolean.TRUE.equals(vos.get(1).getEmpty()));
        assertTrue(Boolean.TRUE.equals(vos.get(2).getEmpty()));
        verify(fileMapper, times(1)).selectList(any());
        verify(fileMapper, never()).selectCount(any());
    }

    @Test
    void quotaCountsDistinctDevicesGloballyAcrossSpacesInSingleQuery() {
        VaultSpace s1 = ownedSpace(10L, 7L, "Work", 100L);
        VaultSpace s2 = ownedSpace(20L, 7L, "Personal", 200L);
        when(spaceMapper.selectList(any())).thenReturn(List.of(s1, s2));

        VaultReplica r1 = new VaultReplica();
        r1.setVaultId(10L);
        r1.setDeviceId("mac-1");
        VaultReplica r2 = new VaultReplica();
        r2.setVaultId(20L);
        r2.setDeviceId("mac-1");
        VaultReplica r3 = new VaultReplica();
        r3.setVaultId(20L);
        r3.setDeviceId("win-2");
        when(replicaMapper.selectList(any())).thenReturn(List.of(r1, r2, r3));

        VaultQuotaVo vo = service().quota(7L);
        assertEquals(300L, vo.getUsedBytes());
        assertEquals(2, vo.getVaultUsed());
        assertEquals(3, vo.getReplicaUsed());
        assertEquals(2, vo.getDeviceUsed());
        verify(replicaMapper).selectList(any());
    }

    @Test
    void putFileThrowsConflictWhenOptimisticLockUpdateAffectsZeroRows() {
        ownedSpace(1L, 7L, "Main", 10L);
        VaultFile live = new VaultFile();
        live.setId(55L);
        live.setVaultId(1L);
        live.setPath("a.md");
        live.setFileType("note");
        live.setRev(2L);
        live.setDeleted(0);
        live.setSizeBytes(10L);

        VaultFile newer = new VaultFile();
        newer.setId(55L);
        newer.setVaultId(1L);
        newer.setPath("a.md");
        newer.setRev(3L);
        newer.setDeleted(0);
        newer.setContentHash("abc");

        when(fileMapper.selectOne(any())).thenReturn(live);
        when(fileMapper.update(any(), any())).thenReturn(0);
        when(fileMapper.selectById(55L)).thenReturn(newer);

        VaultFilePutBo bo = new VaultFilePutBo();
        bo.setPath("a.md");
        bo.setBaseRev(2L);
        bo.setBody("updated");
        bo.setHash(VaultContentHash.ofText("updated"));

        VaultConflictException ex = assertThrows(VaultConflictException.class,
            () -> service().putFile(7L, 1L, bo));
        assertEquals(3L, ex.getConflict().getRemoteRev());
    }

    @Test
    void deleteFileThrowsConflictWhenOptimisticLockUpdateAffectsZeroRows() {
        ownedSpace(1L, 7L, "Main", 10L);
        VaultFile live = new VaultFile();
        live.setId(55L);
        live.setVaultId(1L);
        live.setPath("a.md");
        live.setFileType("note");
        live.setRev(2L);
        live.setDeleted(0);
        live.setSizeBytes(10L);

        VaultFile newer = new VaultFile();
        newer.setId(55L);
        newer.setVaultId(1L);
        newer.setPath("a.md");
        newer.setRev(4L);
        newer.setDeleted(0);

        when(fileMapper.selectOne(any())).thenReturn(live);
        when(fileMapper.update(any(), any())).thenReturn(0);
        when(fileMapper.selectById(55L)).thenReturn(newer);

        VaultFileDeleteBo bo = new VaultFileDeleteBo();
        bo.setPath("a.md");
        bo.setBaseRev(2L);

        VaultConflictException ex = assertThrows(VaultConflictException.class,
            () -> service().deleteFile(7L, 1L, bo));
        assertEquals(4L, ex.getConflict().getRemoteRev());
    }

    @Test
    void renameThrowsConflictWhenOptimisticLockUpdateAffectsZeroRows() {
        ownedSpace(1L, 7L, "Main", 10L);
        VaultFile live = new VaultFile();
        live.setId(55L);
        live.setVaultId(1L);
        live.setPath("a.md");
        live.setFileType("note");
        live.setRev(2L);
        live.setDeleted(0);

        VaultFile newer = new VaultFile();
        newer.setId(55L);
        newer.setVaultId(1L);
        newer.setPath("a.md");
        newer.setRev(5L);
        newer.setDeleted(0);

        when(fileMapper.selectOne(any())).thenReturn(live).thenReturn(null);
        when(fileMapper.update(any(), any())).thenReturn(0);
        when(fileMapper.selectById(55L)).thenReturn(newer);

        VaultRenameBo bo = new VaultRenameBo();
        bo.setFrom("a.md");
        bo.setTo("b.md");
        bo.setBaseRev(2L);

        VaultConflictException ex = assertThrows(VaultConflictException.class,
            () -> service().rename(7L, 1L, bo));
        assertEquals(5L, ex.getConflict().getRemoteRev());
    }

    @Test
    @SuppressWarnings("unchecked")
    void createVaultUsesDistributedRedissonLockWhenAvailable() throws Exception {
        RedissonClient redisson = mock(RedissonClient.class);
        RLock lock = mock(RLock.class);
        when(redisson.getLock("vault:space:create:user:7")).thenReturn(lock);
        when(lock.tryLock(anyLong(), anyLong(), eq(TimeUnit.SECONDS))).thenReturn(true);
        when(lock.isHeldByCurrentThread()).thenReturn(true);
        when(spaceMapper.selectList(any())).thenReturn(List.of());
        ObjectProvider<RedissonClient> redissonProvider = mock(ObjectProvider.class);
        when(redissonProvider.getIfAvailable()).thenReturn(redisson);

        VaultSyncServiceImpl distributedService = new VaultSyncServiceImpl(
            spaceMapper, replicaMapper, fileMapper, changeMapper, assetService,
            null, null, null, redissonProvider, 20);

        VaultCreateBo bo = new VaultCreateBo();
        bo.setName("MultiNodeVault");
        VaultSpaceVo vo = distributedService.createVault(7L, bo);

        assertEquals("MultiNodeVault", vo.getName());
        verify(redisson).getLock("vault:space:create:user:7");
        verify(lock).tryLock(anyLong(), anyLong(), eq(TimeUnit.SECONDS));
        verify(lock).unlock();
    }

    @Test
    void putFileReleasesPreviousAssetRefWhenSwitchingFromAssetToNote() {
        ownedSpace(1L, 7L, "Main", 100L);
        VaultFile existingAsset = new VaultFile();
        existingAsset.setId(77L);
        existingAsset.setVaultId(1L);
        existingAsset.setPath("diagram.svg");
        existingAsset.setFileType("asset");
        existingAsset.setRev(1L);
        existingAsset.setDeleted(0);
        existingAsset.setSizeBytes(100L);

        VaultAssetRef oldRef = new VaultAssetRef();
        oldRef.setAssetId(999L);
        when(fileMapper.selectOne(any())).thenReturn(existingAsset);
        when(fileMapper.update(isNull(), any())).thenReturn(1);
        when(assetService.findByFileId(77L)).thenReturn(oldRef);

        VaultFilePutBo bo = new VaultFilePutBo();
        bo.setPath("diagram.svg");
        bo.setType("note");
        bo.setBaseRev(1L);
        bo.setBody("# converted to text");
        bo.setHash(VaultContentHash.ofText("# converted to text"));

        service().putFile(7L, 1L, bo);

        verify(assetService).releaseReference(77L, oldRef);
    }

    @Test
    void putFileRejectsCrossVaultQuotaOverflowUsingLockedUserSpaces() {
        VaultSpace s1 = ownedSpace(1L, 7L, "Work", 200L * 1024 * 1024);
        VaultSpace s2 = ownedSpace(2L, 7L, "Archive", xin.v5ai.vault.util.VaultQuotaRules.DEFAULT_QUOTA_BYTES - 200L * 1024 * 1024 - 5L);
        when(spaceMapper.selectList(any())).thenReturn(List.of(s1, s2));
        when(fileMapper.selectOne(any())).thenReturn(null);

        VaultFilePutBo bo = new VaultFilePutBo();
        bo.setPath("overflow.md");
        bo.setBody("1234567890");
        bo.setHash(VaultContentHash.ofText("1234567890"));

        VaultBusinessException ex = assertThrows(VaultBusinessException.class,
            () -> service().putFile(7L, 1L, bo));
        assertEquals(402, ex.getHttpStatus());
        assertEquals(VaultErrorCodes.QUOTA_EXCEEDED, ex.getBusinessCode());
        verify(fileMapper, never()).insert(any(VaultFile.class));
    }

    @Test
    void putFileRejectsNewNoteWhenNoteLimitReachedButAllowsUpdatingExistingNote() {
        VaultSpace s1 = ownedSpace(1L, 7L, "Main", 100L);
        when(spaceMapper.selectList(any())).thenReturn(List.of(s1));
        when(fileMapper.selectOne(any())).thenReturn(null);
        when(fileMapper.selectCount(any())).thenReturn((long) xin.v5ai.vault.util.VaultQuotaRules.DEFAULT_NOTE_LIMIT);

        VaultFilePutBo newNote = new VaultFilePutBo();
        newNote.setPath("sixth.md");
        newNote.setBody("# new");
        newNote.setHash(VaultContentHash.ofText("# new"));

        VaultBusinessException ex = assertThrows(VaultBusinessException.class,
            () -> service().putFile(7L, 1L, newNote));
        assertEquals(402, ex.getHttpStatus());
        assertEquals(VaultErrorCodes.QUOTA_NOTES_EXCEEDED, ex.getBusinessCode());
        verify(fileMapper, never()).insert(any(VaultFile.class));

        VaultFile existingNote = new VaultFile();
        existingNote.setId(88L);
        existingNote.setVaultId(1L);
        existingNote.setPath("first.md");
        existingNote.setFileType("note");
        existingNote.setRev(1L);
        existingNote.setDeleted(0);
        existingNote.setSizeBytes(10L);
        when(fileMapper.selectOne(any())).thenReturn(existingNote);
        when(fileMapper.update(isNull(), any())).thenReturn(1);

        VaultFilePutBo editExisting = new VaultFilePutBo();
        editExisting.setPath("first.md");
        editExisting.setBaseRev(1L);
        editExisting.setBody("# edited");
        editExisting.setHash(VaultContentHash.ofText("# edited"));

        service().putFile(7L, 1L, editExisting);
        verify(fileMapper, times(1)).update(isNull(), any());
    }
}
