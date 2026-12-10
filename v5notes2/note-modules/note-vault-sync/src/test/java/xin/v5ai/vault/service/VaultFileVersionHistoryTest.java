package xin.v5ai.vault.service;

import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.apache.ibatis.session.Configuration;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.beans.BeansException;
import org.springframework.beans.factory.ObjectProvider;
import xin.v5ai.vault.domain.VaultChange;
import xin.v5ai.vault.domain.VaultFile;
import xin.v5ai.vault.domain.VaultFileVersion;
import xin.v5ai.vault.domain.VaultSpace;
import xin.v5ai.vault.domain.bo.VaultFilePutBo;
import xin.v5ai.vault.domain.vo.VaultFileContentVo;
import xin.v5ai.vault.domain.vo.VaultFileVersionVo;
import xin.v5ai.vault.exception.VaultConflictException;
import xin.v5ai.vault.mapper.VaultChangeMapper;
import xin.v5ai.vault.mapper.VaultFileMapper;
import xin.v5ai.vault.mapper.VaultFileVersionMapper;
import xin.v5ai.vault.mapper.VaultReplicaMapper;
import xin.v5ai.vault.mapper.VaultSpaceMapper;
import xin.v5ai.vault.service.impl.VaultSyncServiceImpl;
import xin.v5ai.vault.util.VaultContentHash;

import java.util.Date;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class VaultFileVersionHistoryTest {

    @BeforeAll
    static void initTableInfo() {
        Configuration cfg = new Configuration();
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(cfg, ""), VaultFile.class);
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(cfg, ""), VaultFileVersion.class);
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
    @Mock
    private VaultFileVersionMapper versionMapper;

    private VaultSyncServiceImpl service(int maxVersionsPerFile) {
        ObjectProvider<VaultFileVersionMapper> provider = new ObjectProvider<>() {
            @Override
            public VaultFileVersionMapper getObject(Object... args) throws BeansException {
                return versionMapper;
            }

            @Override
            public VaultFileVersionMapper getIfAvailable() throws BeansException {
                return versionMapper;
            }

            @Override
            public VaultFileVersionMapper getIfUnique() throws BeansException {
                return versionMapper;
            }

            @Override
            public VaultFileVersionMapper getObject() throws BeansException {
                return versionMapper;
            }
        };
        return new VaultSyncServiceImpl(
            spaceMapper,
            replicaMapper,
            fileMapper,
            changeMapper,
            assetService,
            null,
            null,
            provider,
            maxVersionsPerFile
        );
    }

    private void stubOwnedVault(long userId, long vaultId) {
        VaultSpace space = new VaultSpace();
        space.setId(vaultId);
        space.setUserId(userId);
        space.setUsedBytes(0L);
        lenient().when(spaceMapper.selectById(vaultId)).thenReturn(space);
    }

    @Test
    void capturesSnapshotAndPrunesExcessVersionsBeyondRetentionLimit() throws Exception {
        stubOwnedVault(7L, 1L);
        String body = "# v3 content";
        VaultFilePutBo bo = new VaultFilePutBo();
        bo.setPath("notes/a.md");
        bo.setType("note");
        bo.setBody(body);
        bo.setHash(VaultContentHash.ofText(body));

        when(fileMapper.selectOne(any())).thenReturn(null);
        doAnswer(inv -> {
            ((VaultFile) inv.getArgument(0)).setId(99L);
            return 1;
        }).when(fileMapper).insert(any(VaultFile.class));
        doAnswer(inv -> {
            ((VaultChange) inv.getArgument(0)).setId(1001L);
            return 1;
        }).when(changeMapper).insert(any(VaultChange.class));

        VaultFileVersion v3 = new VaultFileVersion();
        v3.setId(300L);
        v3.setRev(3L);
        VaultFileVersion v2 = new VaultFileVersion();
        v2.setId(200L);
        v2.setRev(2L);
        VaultFileVersion v1 = new VaultFileVersion();
        v1.setId(100L);
        v1.setRev(1L);
        when(versionMapper.selectList(any())).thenReturn(List.of(v3, v2, v1));

        service(2).putFile(7L, 1L, bo);

        ArgumentCaptor<VaultFileVersion> inserted = ArgumentCaptor.forClass(VaultFileVersion.class);
        verify(versionMapper).insert(inserted.capture());
        assertEquals(99L, inserted.getValue().getFileId());
        assertEquals(1L, inserted.getValue().getRev());
        assertEquals(body, inserted.getValue().getContent());

        // With maxVersionsPerFile = 2 and 3 returned rows, the oldest excess version is pruned.
        verify(versionMapper).delete(any());
    }

    @Test
    void listsPersistedVersionsAndReadsHistoricalRevContent() {
        stubOwnedVault(7L, 1L);
        VaultFile live = new VaultFile();
        live.setId(99L);
        live.setVaultId(1L);
        live.setPath("notes/a.md");
        live.setIdentityKey("notes/a.md");
        live.setFileType("note");
        live.setRev(3L);
        live.setSizeBytes(20L);
        when(fileMapper.selectOne(any())).thenReturn(live);

        VaultFileVersion rev3 = new VaultFileVersion();
        rev3.setId(300L);
        rev3.setVaultId(1L);
        rev3.setFileId(99L);
        rev3.setRev(3L);
        rev3.setFileType("note");
        rev3.setContentHash("sha256:" + "3".repeat(64));
        rev3.setSizeBytes(20L);
        rev3.setCapturedAt(new Date(3000L));

        VaultFileVersion rev1 = new VaultFileVersion();
        rev1.setId(100L);
        rev1.setVaultId(1L);
        rev1.setFileId(99L);
        rev1.setRev(1L);
        rev1.setFileType("note");
        rev1.setContentHash("sha256:" + "1".repeat(64));
        rev1.setSizeBytes(12L);
        rev1.setCapturedAt(new Date(1000L));

        when(versionMapper.selectList(any())).thenReturn(List.of(rev3, rev1));

        List<VaultFileVersionVo> versions = service(20).listFileVersions(7L, 1L, "notes/a.md");
        assertEquals(2, versions.size());
        assertEquals(3L, versions.get(0).getRev());
        assertEquals("99", versions.get(0).getFileId());
        assertEquals(1L, versions.get(1).getRev());

        when(versionMapper.selectOne(any())).thenReturn(rev1).thenReturn(null);
        when(versionMapper.selectContentById(100L)).thenReturn("# old rev 1");

        VaultFileContentVo historical = service(20).getContent(7L, 1L, "notes/a.md", 1L);
        assertEquals(1L, historical.getRemoteRev());
        assertEquals("# old rev 1", historical.getBody());
        assertEquals(rev1.getContentHash(), historical.getContentHash());

        // Unknown / pruned rev still throws conflict so manifest replay stays safe.
        assertThrows(VaultConflictException.class, () -> service(20).getContent(7L, 1L, "notes/a.md", 99L));
    }

    @Test
    void backfillsMissingPreviousVersionSnapshotBeforeOverwriting() {
        stubOwnedVault(7L, 1L);
        String oldBody = "# old v2 content";
        String newBody = "# new v3 content";

        VaultFile existing = new VaultFile();
        existing.setId(99L);
        existing.setVaultId(1L);
        existing.setPath("notes/a.md");
        existing.setIdentityKey("notes/a.md");
        existing.setFileType("note");
        existing.setContentHash(VaultContentHash.ofText(oldBody));
        existing.setSizeBytes((long) oldBody.length());
        existing.setRev(2L);
        existing.setDeleted(0);
        existing.setUpdateTime(new Date(2000L));

        VaultFilePutBo bo = new VaultFilePutBo();
        bo.setFileId("99");
        bo.setBaseRev(2L);
        bo.setPath("notes/a.md");
        bo.setType("note");
        bo.setBody(newBody);
        bo.setHash(VaultContentHash.ofText(newBody));

        when(fileMapper.selectOne(any())).thenReturn(existing);
        when(fileMapper.selectById(99L)).thenReturn(existing);
        when(versionMapper.selectOne(any())).thenReturn(null);
        when(fileMapper.selectContentById(99L)).thenReturn(oldBody);
        when(fileMapper.update(isNull(), any())).thenReturn(1);
        doAnswer(inv -> {
            ((VaultChange) inv.getArgument(0)).setId(1002L);
            return 1;
        }).when(changeMapper).insert(any(VaultChange.class));
        when(versionMapper.selectList(any())).thenReturn(List.of());

        service(20).putFile(7L, 1L, bo);

        ArgumentCaptor<VaultFileVersion> inserted = ArgumentCaptor.forClass(VaultFileVersion.class);
        verify(versionMapper, times(2)).insert(inserted.capture());
        List<VaultFileVersion> snapshots = inserted.getAllValues();
        assertEquals(2L, snapshots.get(0).getRev());
        assertEquals(oldBody, snapshots.get(0).getContent());
        assertEquals(3L, snapshots.get(1).getRev());
        assertEquals(newBody, snapshots.get(1).getContent());
    }
}
