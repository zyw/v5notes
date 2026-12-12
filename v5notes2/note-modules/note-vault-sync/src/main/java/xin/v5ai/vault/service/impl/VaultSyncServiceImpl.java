package xin.v5ai.vault.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.baomidou.mybatisplus.core.toolkit.IdWorker;
import org.redisson.api.RLock;
import org.redisson.api.RedissonClient;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import xin.v5ai.common.core.constant.HttpStatus;
import xin.v5ai.vault.VaultErrorCodes;
import xin.v5ai.vault.domain.*;
import xin.v5ai.vault.domain.bo.*;
import xin.v5ai.vault.domain.vo.*;
import xin.v5ai.vault.exception.VaultBusinessException;
import xin.v5ai.vault.exception.VaultConflictException;
import xin.v5ai.vault.mapper.VaultChangeMapper;
import xin.v5ai.vault.mapper.VaultFileMapper;
import xin.v5ai.vault.mapper.VaultFileVersionMapper;
import xin.v5ai.vault.mapper.VaultReplicaMapper;
import xin.v5ai.vault.mapper.VaultSpaceMapper;
import xin.v5ai.vault.service.IVaultAssetService;
import xin.v5ai.vault.service.IVaultQuotaService;
import xin.v5ai.vault.service.IVaultSyncService;
import xin.v5ai.vault.service.model.ResolvedVaultQuota;
import xin.v5ai.vault.util.VaultContentHash;
import xin.v5ai.vault.util.VaultPathRules;
import xin.v5ai.vault.util.VaultQuotaRules;

import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.util.*;
import java.util.concurrent.TimeUnit;

@Service
public class VaultSyncServiceImpl implements IVaultSyncService {

    /** Max changes per manifest page; client pages via hasMore until exhausted (design §8.2). */
    public static final int MANIFEST_PAGE_LIMIT = 500;

    /** Default per-file retained version snapshots when not configured. */
    public static final int DEFAULT_MAX_VERSIONS_PER_FILE = 20;

    /** Fixed-size striped locks as local fallback when Redisson is unavailable. */
    private static final int USER_CREATE_LOCK_STRIPES = 256;
    private static final String CREATE_VAULT_LOCK_PREFIX = "vault:space:create:user:";
    private static final long CREATE_VAULT_LOCK_WAIT_SECONDS = 10L;
    private static final long CREATE_VAULT_LOCK_LEASE_SECONDS = 30L;
    private final Object[] userCreateLocks = initLockStripes(USER_CREATE_LOCK_STRIPES);

    private final VaultSpaceMapper spaceMapper;
    private final VaultReplicaMapper replicaMapper;
    private final VaultFileMapper fileMapper;
    private final VaultChangeMapper changeMapper;
    private final IVaultAssetService assetService;
    private final ObjectProvider<TransactionTemplate> transactionTemplateProvider;
    private final ObjectProvider<IVaultQuotaService> quotaServiceProvider;
    private final ObjectProvider<VaultFileVersionMapper> fileVersionMapperProvider;
    private final ObjectProvider<RedissonClient> redissonClientProvider;
    private final int maxVersionsPerFile;

    public VaultSyncServiceImpl(VaultSpaceMapper spaceMapper,
                                VaultReplicaMapper replicaMapper,
                                VaultFileMapper fileMapper,
                                VaultChangeMapper changeMapper,
                                IVaultAssetService assetService) {
        this(spaceMapper, replicaMapper, fileMapper, changeMapper, assetService, null, null);
    }

    public VaultSyncServiceImpl(VaultSpaceMapper spaceMapper,
                                VaultReplicaMapper replicaMapper,
                                VaultFileMapper fileMapper,
                                VaultChangeMapper changeMapper,
                                IVaultAssetService assetService,
                                ObjectProvider<TransactionTemplate> transactionTemplateProvider,
                                ObjectProvider<IVaultQuotaService> quotaServiceProvider) {
        this(spaceMapper, replicaMapper, fileMapper, changeMapper, assetService,
            transactionTemplateProvider, quotaServiceProvider, null, DEFAULT_MAX_VERSIONS_PER_FILE);
    }

    public VaultSyncServiceImpl(VaultSpaceMapper spaceMapper,
                                VaultReplicaMapper replicaMapper,
                                VaultFileMapper fileMapper,
                                VaultChangeMapper changeMapper,
                                IVaultAssetService assetService,
                                ObjectProvider<TransactionTemplate> transactionTemplateProvider,
                                ObjectProvider<IVaultQuotaService> quotaServiceProvider,
                                ObjectProvider<VaultFileVersionMapper> fileVersionMapperProvider,
                                int maxVersionsPerFile) {
        this(spaceMapper, replicaMapper, fileMapper, changeMapper, assetService,
            transactionTemplateProvider, quotaServiceProvider, fileVersionMapperProvider, null, maxVersionsPerFile);
    }

    @Autowired
    public VaultSyncServiceImpl(VaultSpaceMapper spaceMapper,
                                VaultReplicaMapper replicaMapper,
                                VaultFileMapper fileMapper,
                                VaultChangeMapper changeMapper,
                                IVaultAssetService assetService,
                                ObjectProvider<TransactionTemplate> transactionTemplateProvider,
                                ObjectProvider<IVaultQuotaService> quotaServiceProvider,
                                ObjectProvider<VaultFileVersionMapper> fileVersionMapperProvider,
                                ObjectProvider<RedissonClient> redissonClientProvider,
                                @Value("${v5notes.vault.version-history.max-per-file:20}") int maxVersionsPerFile) {
        this.spaceMapper = spaceMapper;
        this.replicaMapper = replicaMapper;
        this.fileMapper = fileMapper;
        this.changeMapper = changeMapper;
        this.assetService = assetService;
        this.transactionTemplateProvider = transactionTemplateProvider;
        this.quotaServiceProvider = quotaServiceProvider;
        this.fileVersionMapperProvider = fileVersionMapperProvider;
        this.redissonClientProvider = redissonClientProvider;
        this.maxVersionsPerFile = Math.max(1, maxVersionsPerFile);
    }

    @Override
    public VaultSpaceVo createVault(Long userId, VaultCreateBo bo) {
        String name = bo.getName() == null ? "" : bo.getName().trim();
        if (name.isEmpty() || name.length() > 100) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, "库名称无效");
        }
        RedissonClient redisson = redissonClientProvider == null ? null : redissonClientProvider.getIfAvailable();
        if (redisson != null) {
            RLock distributedLock = redisson.getLock(CREATE_VAULT_LOCK_PREFIX + userId);
            boolean acquired = false;
            try {
                acquired = distributedLock.tryLock(CREATE_VAULT_LOCK_WAIT_SECONDS, CREATE_VAULT_LOCK_LEASE_SECONDS, TimeUnit.SECONDS);
            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
                throw new VaultBusinessException(503, VaultErrorCodes.RATE_LIMITED, "创建云端库被中断，请稍后重试");
            } catch (RuntimeException ex) {
                // 仅在获取 Redis 锁异常时降级为本机分段锁，不吞掉业务或数据库异常
                return executeCreateVaultLocalLocked(userId, name);
            }
            if (!acquired) {
                throw new VaultBusinessException(429, VaultErrorCodes.RATE_LIMITED, "正在创建云端库，请稍后重试");
            }
            try {
                return executeCreateVaultTx(userId, name);
            } finally {
                if (distributedLock.isHeldByCurrentThread()) {
                    try {
                        distributedLock.unlock();
                    } catch (Exception ignored) {
                    }
                }
            }
        }
        return executeCreateVaultLocalLocked(userId, name);
    }

    private VaultSpaceVo executeCreateVaultLocalLocked(Long userId, String name) {
        Object lock = userCreateLocks[Math.floorMod(Long.hashCode(userId), USER_CREATE_LOCK_STRIPES)];
        synchronized (lock) {
            return executeCreateVaultTx(userId, name);
        }
    }

    private VaultSpaceVo executeCreateVaultTx(Long userId, String name) {
        TransactionTemplate txTemplate = transactionTemplateProvider == null
            ? null : transactionTemplateProvider.getIfAvailable();
        if (txTemplate != null) {
            return txTemplate.execute(status -> createVaultInternal(userId, name));
        }
        return createVaultInternal(userId, name);
    }

    private VaultSpaceVo createVaultInternal(Long userId, String name) {
        ResolvedVaultQuota resolvedQuota = resolveQuota(userId);
        if (resolvedQuota.vaultLimit() > 0) {
            List<VaultSpace> existingSpaces = spaceMapper.selectList(new LambdaQueryWrapper<VaultSpace>()
                .eq(VaultSpace::getUserId, userId)
                .last("FOR UPDATE"));
            long existingCount = existingSpaces == null ? 0L : existingSpaces.size();
            if (VaultQuotaRules.wouldExceedVaults(existingCount, resolvedQuota.vaultLimit())) {
                throw new VaultBusinessException(403, VaultErrorCodes.QUOTA_VAULTS_EXCEEDED,
                    "云端库数已达上限（" + resolvedQuota.vaultLimit() + " 个），请删除闲置云端库或升级套餐");
            }
        }
        VaultSpace space = new VaultSpace();
        space.setUserId(userId);
        space.setName(name);
        space.setUsedBytes(0L);
        spaceMapper.insert(space);
        return toSpaceVo(space, true);
    }

    @Override
    public List<VaultSpaceVo> listVaults(Long userId) {
        List<VaultSpace> spaces = spaceMapper.selectList(new LambdaQueryWrapper<VaultSpace>()
            .eq(VaultSpace::getUserId, userId)
            .orderByDesc(VaultSpace::getCreateTime));
        if (spaces.isEmpty()) {
            return List.of();
        }
        List<Long> spaceIds = spaces.stream().map(VaultSpace::getId).filter(Objects::nonNull).toList();
        Set<Long> nonEmptyVaultIds = findVaultIdsWithLiveFiles(spaceIds);
        List<VaultSpaceVo> out = new ArrayList<>(spaces.size());
        for (VaultSpace space : spaces) {
            out.add(toSpaceVo(space, !nonEmptyVaultIds.contains(space.getId())));
        }
        return out;
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public VaultSpaceVo renameVault(Long userId, Long vaultId, VaultCreateBo bo) {
        String name = bo.getName() == null ? "" : bo.getName().trim();
        if (name.isEmpty() || name.length() > 100) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, "库名称无效");
        }
        VaultSpace space = lockOwnedVault(userId, vaultId);
        space.setName(name);
        space.setUpdateTime(LocalDateTime.now());
        spaceMapper.updateById(space);
        return toSpaceVo(space, !hasLiveFiles(space.getId()));
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public void deleteVault(Long userId, Long vaultId) {
        VaultSpace space = lockOwnedVault(userId, vaultId);
        replicaMapper.delete(new LambdaQueryWrapper<VaultReplica>().eq(VaultReplica::getVaultId, vaultId));
        List<VaultFile> liveAssets = fileMapper.selectList(new LambdaQueryWrapper<VaultFile>()
            .select(VaultFile::getId, VaultFile::getFileType)
            .eq(VaultFile::getVaultId, vaultId)
            .eq(VaultFile::getDeleted, 0)
            .eq(VaultFile::getFileType, "asset"));
        Date now = new Date();
        fileMapper.update(null, new LambdaUpdateWrapper<VaultFile>()
            .eq(VaultFile::getVaultId, vaultId)
            .eq(VaultFile::getDeleted, 0)
            .set(VaultFile::getDeleted, 1)
            .setSql("rev = COALESCE(rev, 0) + 1")
            .set(VaultFile::getContent, null)
            .set(VaultFile::getUpdateTime, now));
        if (liveAssets != null) {
            for (VaultFile file : liveAssets) {
                if ("asset".equals(file.getFileType())) {
                    assetService.releaseReference(file.getId(), assetService.findByFileId(file.getId()));
                }
            }
        }
        changeMapper.delete(new LambdaQueryWrapper<VaultChange>().eq(VaultChange::getVaultId, vaultId));
        VaultFileVersionMapper versionMapper = fileVersionMapper();
        if (versionMapper != null) {
            versionMapper.delete(new LambdaQueryWrapper<VaultFileVersion>().eq(VaultFileVersion::getVaultId, vaultId));
        }
        space.setUsedBytes(0L);
        space.setUpdateTime(LocalDateTime.now());
        spaceMapper.updateById(space);
        spaceMapper.deleteById(vaultId);
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public VaultBindVo bind(Long userId, Long vaultId, VaultBindBo bo) {
        VaultSpace space = requireOwnedVault(userId, vaultId);
        String replicaId = bo.getReplicaId().trim();
        String deviceId = bo.getDeviceId().trim();
        VaultReplica existing = replicaMapper.selectOne(new LambdaQueryWrapper<VaultReplica>()
            .eq(VaultReplica::getVaultId, vaultId)
            .eq(VaultReplica::getReplicaId, replicaId));
        Date now = new Date();
        if (existing == null) {
            VaultReplica replica = new VaultReplica();
            replica.setVaultId(vaultId);
            replica.setUserId(userId);
            replica.setReplicaId(replicaId);
            replica.setDeviceId(deviceId);
            replica.setClientInfo(bo.getClientInfo());
            replica.setLastSeenAt(now);
            replica.setCreateTime(now);
            replica.setUpdateTime(now);
            replicaMapper.insert(replica);
        } else {
            // The replica moved to a machine (or its data was restored there):
            // follow it, so the listing never points at a machine it left.
            existing.setDeviceId(deviceId);
            existing.setClientInfo(bo.getClientInfo());
            existing.setLastSeenAt(now);
            existing.setUpdateTime(now);
            replicaMapper.updateById(existing);
        }
        VaultBindVo vo = new VaultBindVo();
        vo.setVaultId(String.valueOf(space.getId()));
        vo.setReplicaId(replicaId);
        vo.setCloudHasContent(hasLiveFiles(vaultId));
        vo.setQuota(buildQuota(userId));
        return vo;
    }

    @Override
    public List<VaultReplicaVo> listReplicas(Long userId, Long vaultId) {
        requireOwnedVault(userId, vaultId);
        List<VaultReplica> replicas = replicaMapper.selectList(new LambdaQueryWrapper<VaultReplica>()
            .eq(VaultReplica::getVaultId, vaultId)
            .orderByDesc(VaultReplica::getLastSeenAt));
        List<VaultReplicaVo> out = new ArrayList<>(replicas.size());
        for (VaultReplica replica : replicas) {
            out.add(toReplicaVo(replica));
        }
        return out;
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public void kickReplica(Long userId, Long vaultId, String replicaId) {
        requireOwnedVault(userId, vaultId);
        if (replicaId == null || replicaId.isBlank()) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, "replicaId 无效");
        }
        VaultReplica existing = replicaMapper.selectOne(new LambdaQueryWrapper<VaultReplica>()
            .eq(VaultReplica::getVaultId, vaultId)
            .eq(VaultReplica::getReplicaId, replicaId.trim()));
        if (existing == null) {
            throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.NOT_FOUND, "副本未绑定");
        }
        replicaMapper.deleteById(existing.getId());
    }

    @Override
    public VaultManifestVo manifest(Long userId, Long vaultId, String sinceCursor) {
        requireOwnedVault(userId, vaultId);
        long since = parseCursor(sinceCursor);
        List<VaultChange> changes = changeMapper.selectList(new LambdaQueryWrapper<VaultChange>()
            .eq(VaultChange::getVaultId, vaultId)
            .gt(VaultChange::getId, since)
            .orderByAsc(VaultChange::getId)
            .last("LIMIT " + (MANIFEST_PAGE_LIMIT + 1)));
        // Page limit + 1 probe: an extra row means more pages remain (design §8.2 pagination).
        boolean hasMore = changes.size() > MANIFEST_PAGE_LIMIT;
        if (hasMore) {
            changes = changes.subList(0, MANIFEST_PAGE_LIMIT);
        }
        VaultManifestVo vo = new VaultManifestVo();
        vo.setEmpty(!hasLiveFiles(vaultId));
        List<VaultChangeVo> items = new ArrayList<>(changes.size());
        long maxCursor = since;
        // One query for the whole page instead of one per change: the per-change lookup used to
        // read a full row (now including the note body) 500 times per page.
        Map<Long, String> fileTypes = loadFileTypes(changes);
        for (VaultChange change : changes) {
            items.add(toChangeVo(change, fileTypes));
            maxCursor = Math.max(maxCursor, change.getId());
        }
        vo.setChanges(items);
        vo.setCursor(String.valueOf(maxCursor));
        vo.setHasMore(hasMore);
        return vo;
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public VaultFileMetaVo putFile(Long userId, Long vaultId, VaultFilePutBo bo) {
        return putFileInternal(userId, vaultId, bo);
    }

    /**
     * Applies a batch of file writes.
     *
     * <p>Pure text batches (notes and configs, which perform no remote storage I/O) execute
     * inside a single transaction so any failure rolls back earlier items cleanly and prevents
     * partial-commit 409 conflicts when clients fall back to single-item retries. Batches that
     * include asset references still run per item to avoid holding a DB transaction open across
     * remote object-storage lookups.</p>
     */
    @Override
    public List<VaultFileMetaVo> putBatch(Long userId, Long vaultId, List<VaultFilePutBo> files) {
        if (files == null || files.isEmpty()) {
            return List.of();
        }
        TransactionTemplate txTemplate = transactionTemplateProvider == null
            ? null : transactionTemplateProvider.getIfAvailable();
        boolean hasAsset = files.stream().anyMatch(bo ->
            "asset".equals(resolveType(bo.getType(), bo.getPath() == null ? "" : bo.getPath())));
        if (!hasAsset && txTemplate != null) {
            return txTemplate.execute(status -> {
                List<VaultFileMetaVo> out = new ArrayList<>(files.size());
                for (VaultFilePutBo bo : files) {
                    out.add(putFileInternal(userId, vaultId, bo));
                }
                return out;
            });
        }
        List<VaultFileMetaVo> out = new ArrayList<>(files.size());
        for (VaultFilePutBo bo : files) {
            if (txTemplate != null) {
                out.add(txTemplate.execute(status -> putFileInternal(userId, vaultId, bo)));
            } else {
                out.add(putFileInternal(userId, vaultId, bo));
            }
        }
        return out;
    }

    private VaultFileMetaVo putFileInternal(Long userId, Long vaultId, VaultFilePutBo bo) {
        LockedUserSpaces lockedSpaces = lockUserSpacesForWrite(userId, vaultId);
        VaultSpace space = lockedSpaces.target();
        VaultPathRules.NormalizedVaultPath normalized;
        try {
            normalized = VaultPathRules.normalize(bo.getPath());
        } catch (IllegalArgumentException ex) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, ex.getMessage());
        }
        String type = resolveType(bo.getType(), normalized.displayPath());
        String hash;
        try {
            hash = VaultContentHash.normalize(bo.getHash());
        } catch (IllegalArgumentException ex) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, ex.getMessage());
        }

        // Assets carry bytes by reference (design D5); notes/config still travel as inline text.
        boolean isAsset = "asset".equals(type);
        byte[] bytes = null;
        long size;
        VaultAssetRef assetRef = null;
        if (isAsset) {
            VaultFilePutBo.AssetRef refBo = bo.getAsset();
            if (refBo == null || refBo.getAssetId() == null || refBo.getAssetId().isBlank()) {
                throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.ASSET_REQUIRED,
                    "附件必须通过 /vault/v1/vaults/{vaultId}/assets 上传后再提交引用");
            }
            assetRef = assetService.resolveForCommit(userId, vaultId, refBo.getAssetId(), hash);
            if (assetRef == null) {
                throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.ASSET_NOT_FOUND,
                    "附件对象不存在，请先上传");
            }
            size = assetRef.getSizeBytes() == null ? 0L : assetRef.getSizeBytes();
        } else {
            bytes = decodeBody(bo);
            size = bytes.length;
            String computed = VaultContentHash.ofBytes(bytes);
            if (!VaultContentHash.equalsNormalized(hash, computed)) {
                throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.HASH_MISMATCH, "contentHash 与正文不一致");
            }
        }
        ResolvedVaultQuota resolvedQuota = resolveQuota(userId);
        if (VaultQuotaRules.tooLarge(size, resolvedQuota.maxFileBytes())) {
            throw new VaultBusinessException(413, VaultErrorCodes.FILE_TOO_LARGE, "单文件超过上限");
        }

        VaultFile liveByIdentity = findLiveByIdentity(vaultId, normalized.identityKey());
        VaultFile byFileId = null;
        if (bo.getFileId() != null && !bo.getFileId().isBlank()) {
            byFileId = fileMapper.selectById(parseId(bo.getFileId(), "fileId"));
            if (byFileId == null || !Objects.equals(byFileId.getVaultId(), vaultId)) {
                throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.FILE_NOT_FOUND, "文件不存在");
            }
        }

        long baseRev = bo.getBaseRev() == null ? 0L : bo.getBaseRev();
        if (byFileId != null) {
            if (byFileId.getDeleted() != null && byFileId.getDeleted() == 1) {
                // Tombstone then recreate same path → new fileId (design §8.2).
                byFileId = null;
            } else if (!Objects.equals(byFileId.getRev(), baseRev)) {
                throw conflict(byFileId);
            }
        } else if (liveByIdentity != null) {
            // First upload of identity that already exists remotely.
            if (baseRev == 0L) {
                throw conflict(liveByIdentity);
            }
            if (!Objects.equals(liveByIdentity.getRev(), baseRev)) {
                throw conflict(liveByIdentity);
            }
            byFileId = liveByIdentity;
        }

        long previousSize = byFileId == null ? 0L : nullToZero(byFileId.getSizeBytes());
        long delta = size - previousSize;
        long used = nullToZero(space.getUsedBytes());
        long userTotalUsed = Math.max(used, lockedSpaces.totalUsedBytes());
        if (VaultQuotaRules.wouldExceedCapacity(userTotalUsed, delta, resolvedQuota.quotaBytes())) {
            throw new VaultBusinessException(402, VaultErrorCodes.QUOTA_EXCEEDED,
                "同步容量已超额；仍可 pull，本地编辑不受影响");
        }
        boolean createsNewNote = "note".equals(type) && (byFileId == null || !"note".equals(byFileId.getFileType()));
        if (createsNewNote && resolvedQuota.noteLimit() > 0) {
            long noteUsed = countUserLiveNotes(lockedSpaces.spaceIds());
            if (VaultQuotaRules.wouldExceedNotes(noteUsed, resolvedQuota.noteLimit())) {
                throw new VaultBusinessException(402, VaultErrorCodes.QUOTA_NOTES_EXCEEDED,
                    "笔记数量已达上限（" + resolvedQuota.noteLimit() + " 篇），请删除闲置笔记或升级套餐");
            }
        }

        boolean wasAsset = byFileId != null && "asset".equals(byFileId.getFileType());
        Date now = new Date();
        VaultFile file;
        VaultFileVersion backfillPreviousSnapshot = null;
        if (byFileId == null) {
            if (liveByIdentity != null && (liveByIdentity.getDeleted() == null || liveByIdentity.getDeleted() == 0)) {
                throw conflict(liveByIdentity);
            }
            // Re-check under the vault_space row lock already acquired by lockOwnedVault:
            // two devices first-uploading the same identity concurrently must not both insert.
            VaultFile concurrent = findLiveByIdentity(vaultId, normalized.identityKey());
            if (concurrent != null) {
                throw conflict(concurrent);
            }
            file = new VaultFile();
            file.setVaultId(vaultId);
            file.setPath(normalized.displayPath());
            file.setIdentityKey(normalized.identityKey());
            file.setFileType(type);
            file.setContentHash(hash);
            file.setSizeBytes(size);
            file.setRev(1L);
            file.setDeleted(0);
            // Text body lives on the row (design §4.2.1); assets keep content null.
            file.setContent(isAsset ? null : new String(bytes, StandardCharsets.UTF_8));
            file.setCreateTime(now);
            file.setUpdateTime(now);
            fileMapper.insert(file);
        } else {
            file = byFileId;
            long expectedRev = file.getRev();
            long nextRev = expectedRev + 1;
            // Backfill the pre-existing rev before overwriting vault_file.content if it was created
            // before version history existed (otherwise the previous version would be lost on first edit).
            if (!isAsset && !"asset".equals(file.getFileType()) && fileVersionMapper() != null
                && findFileVersion(vaultId, file.getId(), expectedRev) == null) {
                String previousBody = fileMapper.selectContentById(file.getId());
                if (previousBody != null) {
                    VaultFileVersion prev = new VaultFileVersion();
                    prev.setId(IdWorker.getId());
                    prev.setVaultId(vaultId);
                    prev.setFileId(file.getId());
                    prev.setRev(expectedRev);
                    prev.setFileType(file.getFileType());
                    prev.setContentHash(file.getContentHash());
                    prev.setSizeBytes(file.getSizeBytes());
                    prev.setContent(previousBody);
                    prev.setCapturedAt(file.getUpdateTime() != null
                        ? file.getUpdateTime()
                        : (file.getCreateTime() != null ? file.getCreateTime() : now));
                    backfillPreviousSnapshot = prev;
                }
            }
            String textContent = isAsset ? null : new String(bytes, StandardCharsets.UTF_8);
            file.setPath(normalized.displayPath());
            file.setIdentityKey(normalized.identityKey());
            file.setFileType(type);
            file.setContentHash(hash);
            file.setSizeBytes(size);
            file.setRev(nextRev);
            file.setDeleted(0);
            file.setContent(textContent);
            file.setUpdateTime(now);
            int updated = fileMapper.update(null, new LambdaUpdateWrapper<VaultFile>()
                .eq(VaultFile::getId, file.getId())
                .eq(VaultFile::getRev, expectedRev)
                .eq(VaultFile::getDeleted, 0)
                .set(VaultFile::getPath, file.getPath())
                .set(VaultFile::getIdentityKey, file.getIdentityKey())
                .set(VaultFile::getFileType, file.getFileType())
                .set(VaultFile::getContentHash, file.getContentHash())
                .set(VaultFile::getSizeBytes, file.getSizeBytes())
                .set(VaultFile::getRev, nextRev)
                .set(VaultFile::getDeleted, 0)
                .set(VaultFile::getContent, textContent)
                .set(VaultFile::getUpdateTime, now));
            if (updated == 0) {
                throw conflictOrNotFound(file.getId());
            }
        }

        if (isAsset) {
            // Keep existing link untouched when the asset object did not change;
            // releasing before re-linking the same sole reference would delete the physical object.
            VaultAssetRef previous = assetService.findByFileId(file.getId());
            if (previous == null) {
                assetService.link(file.getId(), vaultId, assetRef);
            } else if (!Objects.equals(previous.getAssetId(), assetRef.getAssetId())) {
                assetService.releaseReference(file.getId(), previous);
                assetService.link(file.getId(), vaultId, assetRef);
            }
        } else if (wasAsset) {
            // File switched from asset to text/config: release its previous attachment reference.
            VaultAssetRef previous = assetService.findByFileId(file.getId());
            if (previous != null) {
                assetService.releaseReference(file.getId(), previous);
            }
        }

        space.setUsedBytes(Math.max(0, used + delta));
        spaceMapper.updateById(space);

        if (!isAsset) {
            if (backfillPreviousSnapshot != null) {
                fileVersionMapper().insert(backfillPreviousSnapshot);
            }
            recordFileVersionSnapshot(file, new String(bytes, StandardCharsets.UTF_8), now);
        }

        VaultChange change = appendChange(vaultId, file.getId(), "upsert", file.getPath(), null,
            file.getContentHash(), file.getSizeBytes(), file.getRev());
        return toMeta(file, change.getId());
    }

    @Override
    public VaultFileContentVo getContent(Long userId, Long vaultId, String path, Long rev) {
        requireOwnedVault(userId, vaultId);
        VaultPathRules.NormalizedVaultPath normalized;
        try {
            normalized = VaultPathRules.normalize(path);
        } catch (IllegalArgumentException ex) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, ex.getMessage());
        }
        VaultFile file = findLiveByIdentity(vaultId, normalized.identityKey());
        if (file == null) {
            throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.FILE_NOT_FOUND, "文件不存在");
        }
        if (rev != null && !Objects.equals(file.getRev(), rev)) {
            VaultFileVersion snapshot = findFileVersion(vaultId, file.getId(), rev);
            if (snapshot != null && !"asset".equals(snapshot.getFileType())) {
                VaultFileContentVo historical = new VaultFileContentVo();
                historical.setFileId(String.valueOf(file.getId()));
                historical.setPath(file.getPath());
                historical.setRemoteRev(snapshot.getRev());
                historical.setContentHash(snapshot.getContentHash());
                historical.setSize(snapshot.getSizeBytes());
                historical.setType(snapshot.getFileType());
                String snapshotBody = fileVersionMapper().selectContentById(snapshot.getId());
                historical.setBody(snapshotBody == null ? "" : snapshotBody);
                return historical;
            }
            // Requested rev no longer current and no retained snapshot (design §8.2):
            // surface live metadata so sync clients refetch instead of writing stale bytes.
            throw conflict(file);
        }
        VaultFileContentVo vo = new VaultFileContentVo();
        vo.setFileId(String.valueOf(file.getId()));
        vo.setPath(file.getPath());
        vo.setRemoteRev(file.getRev());
        vo.setContentHash(file.getContentHash());
        vo.setSize(file.getSizeBytes());
        vo.setType(file.getFileType());

        if ("asset".equals(file.getFileType())) {
            // Bytes live in the attachment backend; hand the client a fetch descriptor (design §3.3).
            VaultAssetRef ref = assetService.findByFileId(file.getId());
            if (ref == null) {
                throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.ASSET_NOT_FOUND,
                    "附件对象不存在");
            }
            vo.setDownload(assetService.download(vaultId, ref));
            return vo;
        }

        // Notes and configs read straight off the row (design §4.2.1). The body is fetched with
        // a dedicated projection because the entity never loads it by default.
        String body = fileMapper.selectContentById(file.getId());
        vo.setBody(body == null ? "" : body);
        return vo;
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public VaultFileMetaVo deleteFile(Long userId, Long vaultId, VaultFileDeleteBo bo) {
        VaultSpace space = lockOwnedVault(userId, vaultId);
        VaultPathRules.NormalizedVaultPath normalized;
        try {
            normalized = VaultPathRules.normalize(bo.getPath());
        } catch (IllegalArgumentException ex) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, ex.getMessage());
        }
        VaultFile file = findLiveByIdentity(vaultId, normalized.identityKey());
        if (file == null) {
            throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.FILE_NOT_FOUND, "文件不存在");
        }
        if (!Objects.equals(file.getRev(), bo.getBaseRev())) {
            throw conflict(file);
        }
        long size = nullToZero(file.getSizeBytes());
        long expectedRev = file.getRev();
        long nextRev = expectedRev + 1;
        Date now = new Date();
        file.setDeleted(1);
        file.setRev(nextRev);
        // Drop the text body with the row's tombstone; it is no longer readable once deleted.
        file.setContent(null);
        file.setUpdateTime(now);
        int updated = fileMapper.update(null, new LambdaUpdateWrapper<VaultFile>()
            .eq(VaultFile::getId, file.getId())
            .eq(VaultFile::getRev, expectedRev)
            .eq(VaultFile::getDeleted, 0)
            .set(VaultFile::getDeleted, 1)
            .set(VaultFile::getRev, nextRev)
            .set(VaultFile::getContent, null)
            .set(VaultFile::getUpdateTime, now));
        if (updated == 0) {
            throw conflictOrNotFound(file.getId());
        }
        // Storage is only released when the last reference disappears (design §6.1).
        if ("asset".equals(file.getFileType())) {
            assetService.releaseReference(file.getId(), assetService.findByFileId(file.getId()));
        }
        space.setUsedBytes(Math.max(0, nullToZero(space.getUsedBytes()) - size));
        spaceMapper.updateById(space);
        VaultChange change = appendChange(vaultId, file.getId(), "delete", file.getPath(), null,
            file.getContentHash(), 0L, file.getRev());
        return toMeta(file, change.getId());
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public VaultFileMetaVo rename(Long userId, Long vaultId, VaultRenameBo bo) {
        lockOwnedVault(userId, vaultId);
        VaultPathRules.NormalizedVaultPath from;
        VaultPathRules.NormalizedVaultPath to;
        try {
            from = VaultPathRules.normalize(bo.getFrom());
            to = VaultPathRules.normalize(bo.getTo());
        } catch (IllegalArgumentException ex) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, ex.getMessage());
        }
        VaultFile file = findLiveByIdentity(vaultId, from.identityKey());
        if (file == null) {
            throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.FILE_NOT_FOUND, "文件不存在");
        }
        if (!Objects.equals(file.getRev(), bo.getBaseRev())) {
            throw conflict(file);
        }
        VaultFile target = findLiveByIdentity(vaultId, to.identityKey());
        if (target != null && !Objects.equals(target.getId(), file.getId())) {
            // Target path taken: conflict family, not a malformed-path error (design §8.2).
            throw new VaultConflictException(conflictVo(VaultErrorCodes.CONFLICT_PATH_EXISTS, target));
        }
        String oldPath = file.getPath();
        long expectedRev = file.getRev();
        long nextRev = expectedRev + 1;
        Date now = new Date();
        file.setPath(to.displayPath());
        file.setIdentityKey(to.identityKey());
        file.setRev(nextRev);
        file.setUpdateTime(now);
        int updated = fileMapper.update(null, new LambdaUpdateWrapper<VaultFile>()
            .eq(VaultFile::getId, file.getId())
            .eq(VaultFile::getRev, expectedRev)
            .eq(VaultFile::getDeleted, 0)
            .set(VaultFile::getPath, file.getPath())
            .set(VaultFile::getIdentityKey, file.getIdentityKey())
            .set(VaultFile::getRev, nextRev)
            .set(VaultFile::getUpdateTime, now));
        if (updated == 0) {
            throw conflictOrNotFound(file.getId());
        }
        VaultChange change = appendChange(vaultId, file.getId(), "rename", file.getPath(), oldPath,
            file.getContentHash(), file.getSizeBytes(), file.getRev());
        return toMeta(file, change.getId());
    }

    @Override
    public VaultQuotaVo quota(Long userId) {
        return buildQuota(userId);
    }

    @Override
    public List<VaultFileVersionVo> listFileVersions(Long userId, Long vaultId, String path) {
        requireOwnedVault(userId, vaultId);
        VaultPathRules.NormalizedVaultPath normalized;
        try {
            normalized = VaultPathRules.normalize(path);
        } catch (IllegalArgumentException ex) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, ex.getMessage());
        }
        VaultFile file = findLiveByIdentity(vaultId, normalized.identityKey());
        if (file == null) {
            return List.of();
        }
        VaultFileVersionMapper versionMapper = fileVersionMapper();
        if (versionMapper == null) {
            return List.of();
        }
        List<VaultFileVersion> rows = versionMapper.selectList(new LambdaQueryWrapper<VaultFileVersion>()
            .eq(VaultFileVersion::getVaultId, vaultId)
            .eq(VaultFileVersion::getFileId, file.getId())
            .orderByDesc(VaultFileVersion::getRev));
        if (rows == null || rows.isEmpty()) {
            if ("asset".equals(file.getFileType())) {
                return List.of();
            }
            VaultFileVersionVo currentOnly = new VaultFileVersionVo();
            currentOnly.setFileId(String.valueOf(file.getId()));
            currentOnly.setRev(nullToZero(file.getRev()));
            currentOnly.setContentHash(file.getContentHash());
            currentOnly.setSize(nullToZero(file.getSizeBytes()));
            currentOnly.setCapturedAt(file.getUpdateTime() != null ? file.getUpdateTime() : file.getCreateTime());
            return List.of(currentOnly);
        }
        List<VaultFileVersionVo> out = new ArrayList<>(rows.size());
        for (VaultFileVersion row : rows) {
            VaultFileVersionVo vo = new VaultFileVersionVo();
            vo.setFileId(String.valueOf(row.getFileId()));
            vo.setRev(nullToZero(row.getRev()));
            vo.setContentHash(row.getContentHash());
            vo.setSize(nullToZero(row.getSizeBytes()));
            vo.setCapturedAt(row.getCapturedAt());
            out.add(vo);
        }
        return out;
    }

    private VaultFileVersionMapper fileVersionMapper() {
        return fileVersionMapperProvider == null ? null : fileVersionMapperProvider.getIfAvailable();
    }

    private VaultFileVersion findFileVersion(Long vaultId, Long fileId, Long rev) {
        VaultFileVersionMapper versionMapper = fileVersionMapper();
        if (versionMapper == null) {
            return null;
        }
        return versionMapper.selectOne(new LambdaQueryWrapper<VaultFileVersion>()
            .eq(VaultFileVersion::getVaultId, vaultId)
            .eq(VaultFileVersion::getFileId, fileId)
            .eq(VaultFileVersion::getRev, rev)
            .last("LIMIT 1"));
    }

    private void recordFileVersionSnapshot(VaultFile file, String textContent, Date capturedAt) {
        VaultFileVersionMapper versionMapper = fileVersionMapper();
        if (versionMapper == null || file.getId() == null || file.getRev() == null) {
            return;
        }
        VaultFileVersion snapshot = new VaultFileVersion();
        snapshot.setId(IdWorker.getId());
        snapshot.setVaultId(file.getVaultId());
        snapshot.setFileId(file.getId());
        snapshot.setRev(file.getRev());
        snapshot.setFileType(file.getFileType());
        snapshot.setContentHash(file.getContentHash());
        snapshot.setSizeBytes(file.getSizeBytes());
        snapshot.setContent(textContent);
        snapshot.setCapturedAt(capturedAt);
        versionMapper.insert(snapshot);

        List<VaultFileVersion> retained = versionMapper.selectList(new LambdaQueryWrapper<VaultFileVersion>()
            .select(VaultFileVersion::getId, VaultFileVersion::getRev)
            .eq(VaultFileVersion::getVaultId, file.getVaultId())
            .eq(VaultFileVersion::getFileId, file.getId())
            .orderByDesc(VaultFileVersion::getRev));
        if (retained != null && retained.size() > maxVersionsPerFile) {
            List<Long> excessIds = retained.subList(maxVersionsPerFile, retained.size()).stream()
                .map(VaultFileVersion::getId)
                .filter(Objects::nonNull)
                .toList();
            if (!excessIds.isEmpty()) {
                versionMapper.delete(new LambdaQueryWrapper<VaultFileVersion>()
                    .in(VaultFileVersion::getId, excessIds));
            }
        }
    }

    private VaultQuotaVo buildQuota(Long userId) {
        List<VaultSpace> spaces = spaceMapper.selectList(new LambdaQueryWrapper<VaultSpace>()
            .eq(VaultSpace::getUserId, userId));
        long used = spaces.stream().mapToLong(s -> nullToZero(s.getUsedBytes())).sum();
        // Quota counts replicas: each bound library directory is one slot. The
        // machine count is reported alongside it for display only.
        int replicas = 0;
        int devices = 0;
        long noteUsed = 0L;
        if (!spaces.isEmpty()) {
            List<Long> spaceIds = spaces.stream().map(VaultSpace::getId).filter(Objects::nonNull).toList();
            noteUsed = countUserLiveNotes(spaceIds);
            List<VaultReplica> bound = spaceIds.isEmpty() ? List.of() : replicaMapper.selectList(new LambdaQueryWrapper<VaultReplica>()
                .in(VaultReplica::getVaultId, spaceIds));
            if (bound != null) {
                replicas = bound.size();
                devices = (int) bound.stream()
                    .map(VaultReplica::getDeviceId)
                    .filter(Objects::nonNull)
                    .distinct()
                    .count();
            }
        }
        ResolvedVaultQuota resolvedQuota = resolveQuota(userId);
        VaultQuotaVo vo = new VaultQuotaVo();
        vo.setAvailable(true);
        vo.setLimited(resolvedQuota.limited());
        vo.setUsedBytes(used);
        vo.setQuotaBytes(resolvedQuota.quotaBytes());
        vo.setVaultLimit(resolvedQuota.vaultLimit());
        vo.setVaultUsed(spaces.size());
        vo.setNoteLimit(resolvedQuota.noteLimit());
        vo.setNoteUsed((int) Math.min(Integer.MAX_VALUE, noteUsed));
        vo.setReplicaLimit(0);
        vo.setReplicaUsed(replicas);
        vo.setDeviceUsed(devices);
        vo.setPlanName(resolvedQuota.planName());
        vo.setOverQuota(resolvedQuota.quotaBytes() > 0 && used >= resolvedQuota.quotaBytes());
        vo.setMaxFileBytes(resolvedQuota.maxFileBytes());
        // Capability tells clients whether downloads are direct or proxied (design §5.3).
        // An unconfigured backend leaves it null instead of failing /quota, so the client can
        // still sync notes and report the attachment misconfiguration separately.
        try {
            vo.setAssetStorage(assetService.capability());
        } catch (VaultBusinessException ex) {
            vo.setAssetStorage(null);
        }
        return vo;
    }

    private VaultChange appendChange(Long vaultId, Long fileId, String op, String path, String fromPath,
                                     String contentHash, Long sizeBytes, Long remoteRev) {
        VaultChange change = new VaultChange();
        change.setId(IdWorker.getId());
        change.setVaultId(vaultId);
        change.setFileId(fileId);
        change.setOp(op);
        change.setPath(path);
        change.setFromPath(fromPath);
        change.setContentHash(contentHash);
        change.setSizeBytes(sizeBytes);
        change.setRemoteRev(remoteRev);
        change.setCreateTime(new Date());
        changeMapper.insert(change);
        return change;
    }

    private VaultFile findLiveByIdentity(Long vaultId, String identityKey) {
        return fileMapper.selectOne(new LambdaQueryWrapper<VaultFile>()
            .eq(VaultFile::getVaultId, vaultId)
            .eq(VaultFile::getIdentityKey, identityKey)
            .eq(VaultFile::getDeleted, 0)
            .last("LIMIT 1"));
    }

    private static Object[] initLockStripes(int count) {
        Object[] stripes = new Object[count];
        for (int i = 0; i < count; i++) {
            stripes[i] = new Object();
        }
        return stripes;
    }

    private boolean hasLiveFiles(Long vaultId) {
        return fileMapper.selectCount(new LambdaQueryWrapper<VaultFile>()
            .eq(VaultFile::getVaultId, vaultId)
            .eq(VaultFile::getDeleted, 0)) > 0;
    }

    private Set<Long> findVaultIdsWithLiveFiles(List<Long> vaultIds) {
        if (vaultIds == null || vaultIds.isEmpty()) {
            return Set.of();
        }
        List<VaultFile> rows = fileMapper.selectList(new LambdaQueryWrapper<VaultFile>()
            .select(VaultFile::getVaultId)
            .in(VaultFile::getVaultId, vaultIds)
            .eq(VaultFile::getDeleted, 0)
            .groupBy(VaultFile::getVaultId));
        if (rows == null || rows.isEmpty()) {
            return Set.of();
        }
        Set<Long> out = new HashSet<>(rows.size());
        for (VaultFile row : rows) {
            if (row != null && row.getVaultId() != null) {
                out.add(row.getVaultId());
            }
        }
        return out;
    }

    private VaultSpace requireOwnedVault(Long userId, Long vaultId) {
        VaultSpace space = spaceMapper.selectById(vaultId);
        if (space == null || !Objects.equals(space.getUserId(), userId)) {
            throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.NOT_FOUND, "云端库不存在");
        }
        return space;
    }

    /**
     * Acquires a row-level {@code FOR UPDATE} lock on the owned {@code vault_space} row so
     * concurrent file writes/deletes/renames serialize {@code used_bytes} updates and quota checks.
     * Falls back to {@link #requireOwnedVault} when the lock query is unstubbed in unit tests.
     */
    private record LockedUserSpaces(VaultSpace target, long totalUsedBytes, List<Long> spaceIds) {
    }

    private long countUserLiveNotes(List<Long> spaceIds) {
        if (spaceIds == null || spaceIds.isEmpty()) {
            return 0L;
        }
        Long count = fileMapper.selectCount(new LambdaQueryWrapper<VaultFile>()
            .in(VaultFile::getVaultId, spaceIds)
            .eq(VaultFile::getDeleted, 0)
            .eq(VaultFile::getFileType, "note"));
        return count == null ? 0L : count;
    }

    /**
     * Locks all {@code vault_space} rows owned by {@code userId} in deterministic {@code id ASC}
     * order ({@code FOR UPDATE}) so cross-vault writes serialize total capacity quota checks
     * without deadlocks. Falls back to single-row lock when unstubbed in unit tests.
     */
    private LockedUserSpaces lockUserSpacesForWrite(Long userId, Long vaultId) {
        List<VaultSpace> userSpaces = spaceMapper.selectList(new LambdaQueryWrapper<VaultSpace>()
            .eq(VaultSpace::getUserId, userId)
            .orderByAsc(VaultSpace::getId)
            .last("FOR UPDATE"));
        if (userSpaces != null && !userSpaces.isEmpty()) {
            VaultSpace target = null;
            long totalUsed = 0L;
            List<Long> spaceIds = new ArrayList<>(userSpaces.size());
            for (VaultSpace s : userSpaces) {
                if (s == null) continue;
                totalUsed += nullToZero(s.getUsedBytes());
                if (s.getId() != null) {
                    spaceIds.add(s.getId());
                }
                if (Objects.equals(s.getId(), vaultId)) {
                    target = s;
                }
            }
            if (target == null) {
                throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.NOT_FOUND, "云端库不存在");
            }
            return new LockedUserSpaces(target, totalUsed, spaceIds);
        }
        VaultSpace fallback = lockOwnedVault(userId, vaultId);
        List<Long> fallbackIds = fallback.getId() == null ? List.of() : List.of(fallback.getId());
        return new LockedUserSpaces(fallback, nullToZero(fallback.getUsedBytes()), fallbackIds);
    }

    private VaultSpace lockOwnedVault(Long userId, Long vaultId) {
        VaultSpace locked = spaceMapper.selectOne(new LambdaQueryWrapper<VaultSpace>()
            .eq(VaultSpace::getId, vaultId)
            .last("FOR UPDATE"));
        if (locked != null) {
            if (!Objects.equals(locked.getUserId(), userId)) {
                throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.NOT_FOUND, "云端库不存在");
            }
            return locked;
        }
        return requireOwnedVault(userId, vaultId);
    }

    private RuntimeException conflictOrNotFound(Long fileId) {
        VaultFile latest = fileMapper.selectById(fileId);
        if (latest != null && (latest.getDeleted() == null || latest.getDeleted() == 0)) {
            return conflict(latest);
        }
        return new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.FILE_NOT_FOUND, "文件不存在");
    }

    private VaultConflictException conflict(VaultFile file) {
        return new VaultConflictException(conflictVo(VaultErrorCodes.CONFLICT_REV, file));
    }

    /** Conflict payload for the given live file (design §8.2: body carries server metadata). */
    private VaultConflictVo conflictVo(String code, VaultFile file) {
        VaultConflictVo vo = new VaultConflictVo();
        vo.setCode(code);
        vo.setPath(file.getPath());
        vo.setFileId(String.valueOf(file.getId()));
        vo.setRemoteRev(file.getRev());
        vo.setContentHash(file.getContentHash());
        vo.setSize(file.getSizeBytes());
        return vo;
    }

    private VaultSpaceVo toSpaceVo(VaultSpace space, boolean empty) {
        VaultSpaceVo vo = new VaultSpaceVo();
        vo.setVaultId(String.valueOf(space.getId()));
        vo.setName(space.getName());
        vo.setUsedBytes(nullToZero(space.getUsedBytes()));
        vo.setEmpty(empty);
        vo.setCreatedAt(space.getCreateTime());
        return vo;
    }

    private VaultReplicaVo toReplicaVo(VaultReplica replica) {
        VaultReplicaVo vo = new VaultReplicaVo();
        vo.setId(String.valueOf(replica.getId()));
        vo.setVaultId(String.valueOf(replica.getVaultId()));
        vo.setReplicaId(replica.getReplicaId());
        vo.setDeviceId(replica.getDeviceId());
        vo.setClientInfo(replica.getClientInfo());
        vo.setLastSeenAt(replica.getLastSeenAt());
        vo.setBoundAt(replica.getCreateTime());
        return vo;
    }

    /**
     * File types for every file referenced by this manifest page, in one query.
     *
     * <p>The projection names only the two columns needed, so the {@code content} column is
     * never read while building a manifest.</p>
     */
    private Map<Long, String> loadFileTypes(List<VaultChange> changes) {
        List<Long> ids = changes.stream()
            .filter(c -> "upsert".equals(c.getOp()) || "rename".equals(c.getOp()))
            .map(VaultChange::getFileId)
            .filter(Objects::nonNull)
            .distinct()
            .toList();
        if (ids.isEmpty()) {
            return Map.of();
        }
        List<VaultFile> rows = fileMapper.selectList(new LambdaQueryWrapper<VaultFile>()
            .select(VaultFile::getId, VaultFile::getFileType)
            .in(VaultFile::getId, ids));
        Map<Long, String> out = new HashMap<>(rows.size());
        for (VaultFile row : rows) {
            out.put(row.getId(), row.getFileType());
        }
        return out;
    }

    private VaultChangeVo toChangeVo(VaultChange change, Map<Long, String> fileTypes) {
        VaultChangeVo vo = new VaultChangeVo();
        vo.setOp(change.getOp());
        vo.setPath(change.getPath());
        vo.setFrom(change.getFromPath());
        vo.setFileId(String.valueOf(change.getFileId()));
        vo.setRemoteRev(change.getRemoteRev());
        vo.setContentHash(change.getContentHash());
        vo.setSize(change.getSizeBytes());
        if ("upsert".equals(change.getOp()) || "rename".equals(change.getOp())) {
            vo.setType(fileTypes.get(change.getFileId()));
        }
        return vo;
    }

    private VaultFileMetaVo toMeta(VaultFile file, Long cursor) {
        VaultFileMetaVo vo = new VaultFileMetaVo();
        vo.setFileId(String.valueOf(file.getId()));
        vo.setPath(file.getPath());
        vo.setRemoteRev(file.getRev());
        vo.setContentHash(file.getContentHash());
        vo.setSize(file.getSizeBytes());
        vo.setType(file.getFileType());
        vo.setCursor(String.valueOf(cursor));
        return vo;
    }

    /**
     * Text bodies only. Assets never travel inline (design D5), so a missing {@code body}
     * on a non-asset is a plain parameter error rather than a fallback to base64.
     */
    private static byte[] decodeBody(VaultFilePutBo bo) {
        if (bo.getBody() != null) {
            return bo.getBody().getBytes(StandardCharsets.UTF_8);
        }
        throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, "缺少文件正文");
    }

    private static String resolveType(String type, String path) {
        if (type != null && !type.isBlank()) {
            return type.trim().toLowerCase(Locale.ROOT);
        }
        String lower = path.toLowerCase(Locale.ROOT);
        if (lower.startsWith(".v5notes/")) {
            return "config";
        }
        if (lower.endsWith(".md")) {
            return "note";
        }
        return "asset";
    }

    private static long parseCursor(String since) {
        if (since == null || since.isBlank() || "0".equals(since)) {
            return 0L;
        }
        try {
            return Long.parseLong(since.trim());
        } catch (NumberFormatException ex) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, "cursor 无效");
        }
    }

    private static Long parseId(String raw, String label) {
        try {
            return Long.parseLong(raw.trim());
        } catch (Exception ex) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, label + " 无效");
        }
    }

    private ResolvedVaultQuota resolveQuota(Long userId) {
        IVaultQuotaService quotaService = quotaServiceProvider == null ? null : quotaServiceProvider.getIfAvailable();
        if (quotaService != null) {
            return quotaService.resolveForUser(userId);
        }
        return new ResolvedVaultQuota(
            VaultQuotaRules.DEFAULT_QUOTA_BYTES,
            VaultQuotaRules.DEFAULT_VAULT_LIMIT,
            VaultQuotaRules.DEFAULT_NOTE_LIMIT,
            VaultQuotaRules.DEFAULT_MAX_FILE_BYTES,
            "vault-default",
            false
        );
    }

    private static long nullToZero(Long value) {
        return value == null ? 0L : value;
    }

}
