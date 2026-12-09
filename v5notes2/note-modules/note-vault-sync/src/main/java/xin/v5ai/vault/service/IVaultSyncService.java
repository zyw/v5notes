package xin.v5ai.vault.service;

import xin.v5ai.vault.domain.bo.*;
import xin.v5ai.vault.domain.vo.*;

import java.util.List;

public interface IVaultSyncService {

    VaultSpaceVo createVault(Long userId, VaultCreateBo bo);

    List<VaultSpaceVo> listVaults(Long userId);

    VaultSpaceVo renameVault(Long userId, Long vaultId, VaultCreateBo bo);

    void deleteVault(Long userId, Long vaultId);

    VaultBindVo bind(Long userId, Long vaultId, VaultBindBo bo);

    List<VaultReplicaVo> listReplicas(Long userId, Long vaultId);

    /**
     * Remove a bound replica so a new bind slot frees up (design §8.3).
     * Does not wipe cloud file history; only the replica binding row.
     *
     * @param replicaId copy identity, not a machine id: one machine running two
     *                  libraries holds two replicas and loses only the kicked one
     */
    void kickReplica(Long userId, Long vaultId, String replicaId);

    VaultManifestVo manifest(Long userId, Long vaultId, String sinceCursor);

    VaultFileMetaVo putFile(Long userId, Long vaultId, VaultFilePutBo bo);

    /**
     * Sequential transactional apply of {@link #putFile} (design §8.2 batch endpoint).
     * Any item failure rolls the whole batch back; response lists items in request order.
     */
    List<VaultFileMetaVo> putBatch(Long userId, Long vaultId, List<VaultFilePutBo> files);

    VaultFileContentVo getContent(Long userId, Long vaultId, String path, Long rev);

    VaultFileMetaVo deleteFile(Long userId, Long vaultId, VaultFileDeleteBo bo);

    VaultFileMetaVo rename(Long userId, Long vaultId, VaultRenameBo bo);

    VaultQuotaVo quota(Long userId);

    /**
     * Phase 5 stub: version history not persisted yet; always empty.
     */
    List<VaultFileVersionVo> listFileVersions(Long userId, Long vaultId, String path);
}
