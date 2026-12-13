package xin.v5ai.vault.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import lombok.extern.slf4j.Slf4j;
import org.redisson.api.RLock;
import org.redisson.api.RedissonClient;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import xin.v5ai.common.core.constant.HttpStatus;
import xin.v5ai.vault.VaultErrorCodes;
import xin.v5ai.vault.VaultHttpStatus;
import xin.v5ai.vault.config.VaultStorageProperties;
import xin.v5ai.vault.domain.VaultAssetRef;
import xin.v5ai.vault.domain.VaultAssetUploadPending;
import xin.v5ai.vault.domain.VaultPublishAsset;
import xin.v5ai.vault.domain.VaultSpace;
import xin.v5ai.vault.domain.bo.VaultAssetCommitBo;
import xin.v5ai.vault.domain.bo.VaultAssetPresignUploadBo;
import xin.v5ai.vault.domain.vo.VaultAssetPresignUploadVo;
import xin.v5ai.vault.exception.VaultBusinessException;
import xin.v5ai.vault.mapper.VaultAssetRefMapper;
import xin.v5ai.vault.mapper.VaultAssetUploadPendingMapper;
import xin.v5ai.vault.mapper.VaultPublishAssetMapper;
import xin.v5ai.vault.mapper.VaultSpaceMapper;
import xin.v5ai.vault.service.IVaultAssetService;
import xin.v5ai.vault.service.IVaultQuotaService;
import xin.v5ai.vault.service.VaultAssetStorage;
import xin.v5ai.vault.service.model.VaultAssetCapability;
import xin.v5ai.vault.service.model.VaultAssetDownload;
import xin.v5ai.vault.service.model.VaultStoredObject;
import xin.v5ai.vault.util.VaultContentHash;
import xin.v5ai.vault.util.VaultQuotaRules;

import java.io.InputStream;
import java.io.OutputStream;
import java.util.Date;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;

/**
 * Attachment objects: content-addressed storage with per-vault dedup (design §4.1).
 *
 * <p>Dedup is decided on {@code (vault_id, sha256)} in {@code vault_asset_ref}; a hit skips the
 * backend entirely, which is what makes retrying a half-finished push cheap.</p>
 */
@Slf4j
@Service
public class VaultAssetServiceImpl implements IVaultAssetService {

    private static final int MAX_STAGED_REFS = 4096;
    private static final int PENDING_GC_BATCH_SIZE = 200;
    private static final int MAX_PENDING_GC_BATCHES = 20;
    private static final String PENDING_GC_LOCK_KEY = "vault:maintenance:pending-gc";

    private final VaultAssetRefMapper refMapper;
    private final VaultSpaceMapper spaceMapper;
    private final ObjectProvider<VaultAssetStorage> storageProvider;
    private final ObjectProvider<IVaultQuotaService> quotaServiceProvider;
    private final ObjectProvider<VaultAssetUploadPendingMapper> pendingMapperProvider;
    private final ObjectProvider<VaultStorageProperties> storagePropertiesProvider;
    private final ObjectProvider<RedissonClient> redissonClientProvider;
    private final ObjectProvider<VaultPublishAssetMapper> publishAssetMapperProvider;

    public VaultAssetServiceImpl(VaultAssetRefMapper refMapper,
                                 VaultSpaceMapper spaceMapper,
                                 ObjectProvider<VaultAssetStorage> storageProvider) {
        this(refMapper, spaceMapper, storageProvider, null, null, null, null, null);
    }

    public VaultAssetServiceImpl(VaultAssetRefMapper refMapper,
                                 VaultSpaceMapper spaceMapper,
                                 ObjectProvider<VaultAssetStorage> storageProvider,
                                 ObjectProvider<IVaultQuotaService> quotaServiceProvider) {
        this(refMapper, spaceMapper, storageProvider, quotaServiceProvider, null, null, null, null);
    }

    public VaultAssetServiceImpl(VaultAssetRefMapper refMapper,
                                 VaultSpaceMapper spaceMapper,
                                 ObjectProvider<VaultAssetStorage> storageProvider,
                                 ObjectProvider<IVaultQuotaService> quotaServiceProvider,
                                 ObjectProvider<VaultAssetUploadPendingMapper> pendingMapperProvider,
                                 ObjectProvider<VaultStorageProperties> storagePropertiesProvider) {
        this(refMapper, spaceMapper, storageProvider, quotaServiceProvider, pendingMapperProvider, storagePropertiesProvider, null, null);
    }

    public VaultAssetServiceImpl(VaultAssetRefMapper refMapper,
                                 VaultSpaceMapper spaceMapper,
                                 ObjectProvider<VaultAssetStorage> storageProvider,
                                 ObjectProvider<IVaultQuotaService> quotaServiceProvider,
                                 ObjectProvider<VaultAssetUploadPendingMapper> pendingMapperProvider,
                                 ObjectProvider<VaultStorageProperties> storagePropertiesProvider,
                                 ObjectProvider<RedissonClient> redissonClientProvider) {
        this(refMapper, spaceMapper, storageProvider, quotaServiceProvider, pendingMapperProvider, storagePropertiesProvider, redissonClientProvider, null);
    }

    @Autowired
    public VaultAssetServiceImpl(VaultAssetRefMapper refMapper,
                                 VaultSpaceMapper spaceMapper,
                                 ObjectProvider<VaultAssetStorage> storageProvider,
                                 ObjectProvider<IVaultQuotaService> quotaServiceProvider,
                                 ObjectProvider<VaultAssetUploadPendingMapper> pendingMapperProvider,
                                 ObjectProvider<VaultStorageProperties> storagePropertiesProvider,
                                 ObjectProvider<RedissonClient> redissonClientProvider,
                                 ObjectProvider<VaultPublishAssetMapper> publishAssetMapperProvider) {
        this.refMapper = refMapper;
        this.spaceMapper = spaceMapper;
        this.storageProvider = storageProvider;
        this.quotaServiceProvider = quotaServiceProvider;
        this.pendingMapperProvider = pendingMapperProvider;
        this.storagePropertiesProvider = storagePropertiesProvider;
        this.redissonClientProvider = redissonClientProvider;
        this.publishAssetMapperProvider = publishAssetMapperProvider;
    }

    /**
     * Bridges {@code POST /assets} (or direct-upload {@code POST /assets/commit}) and {@code PUT /files}
     * on the same node before {@code file_id} exists; cross-node or post-restart commits fall back
     * to {@link VaultAssetStorage#lookup}.
     */
    private final Map<String, VaultAssetRef> stagedRefs = new ConcurrentHashMap<>();

    @Override
    public StoredResult upload(Long userId, Long vaultId, InputStream content, long sizeBytes,
                               String declaredSha256, String mimeType) throws Exception {
        return upload(userId, vaultId, content, sizeBytes, declaredSha256, mimeType, null);
    }

    @Override
    public StoredResult upload(Long userId, Long vaultId, InputStream content, long sizeBytes,
                               String declaredSha256, String mimeType, String originalFileName) throws Exception {
        requireOwnedVault(userId, vaultId);
        long maxFileBytes = resolveMaxFileBytes(userId);
        if (VaultQuotaRules.tooLarge(sizeBytes, maxFileBytes)) {
            throw new VaultBusinessException(VaultHttpStatus.PAYLOAD_TOO_LARGE, VaultErrorCodes.FILE_TOO_LARGE,
                "单文件超过上限");
        }
        String declared = normalizeDeclared(declaredSha256);

        // Dedup first: identical bytes never need to reach the backend again.
        VaultAssetRef existing = findByHash(vaultId, declared);
        if (existing != null) {
            return new StoredResult(String.valueOf(existing.getAssetId()), declared,
                existing.getSizeBytes() == null ? sizeBytes : existing.getSizeBytes(), true);
        }
        enforceCapacityQuota(userId, sizeBytes);

        VaultAssetStorage storage = requireStorage();
        Long configId = storage.targetConfigId();

        // The storage layer hashes exactly the bytes it wrote, which is the only implementation
        // that stays correct no matter how a backend consumes the stream.
        VaultStoredObject stored = (originalFileName != null && !originalFileName.isBlank())
            ? storage.store(vaultId, configId, content, sizeBytes, mimeType, originalFileName)
            : storage.store(vaultId, configId, content, sizeBytes, mimeType);
        String actual = VaultContentHash.normalize(stored.sha256());

        if (!actual.equalsIgnoreCase(declared)) {
            // Bytes are already in the backend; drop them rather than leave a lie behind.
            safeDelete(storage, configId, stored.objectKey());
            throw new VaultBusinessException(HttpStatus.CONFLICT, VaultErrorCodes.HASH_MISMATCH,
                "声明的内容哈希与实际字节不一致");
        }

        String resolvedMime = (stored.mimeType() != null && !stored.mimeType().isBlank())
            ? stored.mimeType()
            : mimeType;

        stageRef(vaultId, stored.assetId(), actual, stored.sizeBytes(), resolvedMime, stored.objectKey(), configId, backendFor(storage));
        return new StoredResult(stored.assetId(), actual, stored.sizeBytes(), false);
    }

    @Override
    public VaultAssetPresignUploadVo presignUpload(Long userId, Long vaultId, VaultAssetPresignUploadBo bo) throws Exception {
        requireOwnedVault(userId, vaultId);
        long maxFileBytes = resolveMaxFileBytes(userId);
        if (VaultQuotaRules.tooLarge(bo.getSizeBytes(), maxFileBytes)) {
            throw new VaultBusinessException(VaultHttpStatus.PAYLOAD_TOO_LARGE, VaultErrorCodes.FILE_TOO_LARGE,
                "单文件超过上限");
        }
        String declared = normalizeDeclared(bo.getSha256());
        VaultAssetRef existing = findByHash(vaultId, declared);
        if (existing != null) {
            return VaultAssetPresignUploadVo.instant(
                String.valueOf(existing.getAssetId()),
                declared,
                existing.getSizeBytes() == null ? bo.getSizeBytes() : existing.getSizeBytes()
            );
        }
        enforceCapacityQuota(userId, bo.getSizeBytes());

        String fallbackUrl = "/vault/v1/vaults/" + vaultId + "/assets";
        VaultStorageProperties props = storageProperties();
        VaultAssetUploadPendingMapper pendingMapper = pendingMapper();
        VaultAssetStorage storage = storageProvider == null ? null : storageProvider.getIfAvailable();
        if (props == null || !props.isDirectUploadEnabled() || pendingMapper == null || storage == null || !storage.supportsDirectUpload()) {
            return VaultAssetPresignUploadVo.proxy(fallbackUrl);
        }

        String sha256Hex = stripSha256Prefix(declared);
        Long configId = storage.targetConfigId();
        String objectKey = storage.buildSyncObjectKey(userId, vaultId, sha256Hex);
        int ttlSeconds = props.effectivePutExpireSeconds();
        Optional<VaultAssetStorage.PresignPutDescriptor> presigned = storage.presignPutInBucket(
            configId, props.getSyncBucket(), objectKey, bo.getSizeBytes(), bo.getMimeType(), ttlSeconds);
        if (presigned.isEmpty()) {
            return VaultAssetPresignUploadVo.proxy(fallbackUrl);
        }

        VaultAssetStorage.PresignPutDescriptor desc = presigned.get();
        Date now = new Date();
        Date expiresAt = new Date(now.getTime() + desc.expiresInSeconds() * 1000L);
        String uploadId = UUID.randomUUID().toString();

        VaultAssetUploadPending pending = new VaultAssetUploadPending();
        pending.setUploadId(uploadId);
        pending.setUserId(userId);
        pending.setVaultId(vaultId);
        pending.setScope(VaultAssetUploadPending.SCOPE_SYNC);
        pending.setSha256(declared);
        pending.setSizeBytes(bo.getSizeBytes());
        pending.setMimeType(bo.getMimeType());
        pending.setConfigId(desc.configId());
        pending.setStorageKey(desc.objectKey());
        pending.setVisibilityBucket("private");
        pending.setStatus(VaultAssetUploadPending.STATUS_PENDING);
        pending.setExpiresAt(expiresAt);
        pending.setCreateTime(now);
        pendingMapper.insert(pending);

        return VaultAssetPresignUploadVo.direct(
            uploadId, desc.url(), desc.headers(), desc.expiresInSeconds(), desc.objectKey());
    }

    @Override
    public StoredResult commitDirectUpload(Long userId, Long vaultId, VaultAssetCommitBo bo) throws Exception {
        requireOwnedVault(userId, vaultId);
        VaultAssetUploadPendingMapper pendingMapper = pendingMapper();
        if (pendingMapper == null) {
            throw new VaultBusinessException(VaultHttpStatus.SERVICE_UNAVAILABLE,
                VaultErrorCodes.ASSET_STORAGE_UNAVAILABLE, "直传确认服务不可用");
        }
        String uploadId = bo.getUploadId() == null ? "" : bo.getUploadId().trim();
        VaultAssetUploadPending pending = pendingMapper.selectById(uploadId);
        if (pending == null
            || !VaultAssetUploadPending.SCOPE_SYNC.equals(pending.getScope())
            || !Objects.equals(pending.getUserId(), userId)
            || !Objects.equals(pending.getVaultId(), vaultId)) {
            throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.ASSET_NOT_FOUND,
                "直传会话不存在或无权访问");
        }

        VaultAssetRef existing = findByHash(vaultId, pending.getSha256());
        if (existing != null) {
            if (VaultAssetUploadPending.STATUS_PENDING.equals(pending.getStatus())) {
                pending.setStatus(VaultAssetUploadPending.STATUS_COMMITTED);
                pendingMapper.updateById(pending);
            }
            return new StoredResult(
                String.valueOf(existing.getAssetId()),
                pending.getSha256(),
                existing.getSizeBytes() == null ? pending.getSizeBytes() : existing.getSizeBytes(),
                true
            );
        }

        if (!VaultAssetUploadPending.STATUS_PENDING.equals(pending.getStatus())) {
            throw new VaultBusinessException(HttpStatus.CONFLICT, VaultErrorCodes.ASSET_NOT_FOUND,
                "直传会话已过期或已中止，请重新申请预签名");
        }
        if (pending.getExpiresAt() != null && pending.getExpiresAt().before(new Date())) {
            pending.setStatus(VaultAssetUploadPending.STATUS_EXPIRED);
            pendingMapper.updateById(pending);
            throw new VaultBusinessException(410, VaultErrorCodes.ASSET_NOT_FOUND,
                "预签名上传已过期，请重新申请");
        }

        VaultAssetStorage storage = requireStorage();
        VaultStorageProperties props = storageProperties();
        String syncBucket = props == null ? null : props.getSyncBucket();
        VaultAssetStorage.StoredObjectStat stat = storage.statObject(
            pending.getConfigId(), syncBucket, pending.getStorageKey());
        if (!stat.exists()) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.ASSET_NOT_FOUND,
                "对象存储中未检测到已上传文件，请重新上传");
        }
        if (pending.getSizeBytes() != null && pending.getSizeBytes() >= 0 && stat.sizeBytes() != pending.getSizeBytes()) {
            safeDeleteBucket(storage, pending.getConfigId(), syncBucket, pending.getStorageKey());
            pending.setStatus(VaultAssetUploadPending.STATUS_ABORTED);
            pendingMapper.updateById(pending);
            throw new VaultBusinessException(HttpStatus.CONFLICT, VaultErrorCodes.HASH_MISMATCH,
                "实际上传文件大小与声明不一致");
        }
        String declaredEtag = normalizeEtag(bo.getEtag());
        String actualEtag = normalizeEtag(stat.eTag());
        if (declaredEtag != null && actualEtag != null && !declaredEtag.equalsIgnoreCase(actualEtag)) {
            safeDeleteBucket(storage, pending.getConfigId(), syncBucket, pending.getStorageKey());
            pending.setStatus(VaultAssetUploadPending.STATUS_ABORTED);
            pendingMapper.updateById(pending);
            throw new VaultBusinessException(HttpStatus.CONFLICT, VaultErrorCodes.HASH_MISMATCH,
                "对象存储 ETag 与客户端上传结果不一致");
        }

        // Atomically claim pending -> committed before registering to prevent duplicate concurrent commits.
        int claimed = pendingMapper.update(null, new LambdaUpdateWrapper<VaultAssetUploadPending>()
            .eq(VaultAssetUploadPending::getUploadId, pending.getUploadId())
            .eq(VaultAssetUploadPending::getStatus, VaultAssetUploadPending.STATUS_PENDING)
            .set(VaultAssetUploadPending::getStatus, VaultAssetUploadPending.STATUS_COMMITTED));
        if (claimed == 0) {
            VaultAssetRef raced = findByHash(vaultId, pending.getSha256());
            if (raced != null) {
                return new StoredResult(
                    String.valueOf(raced.getAssetId()),
                    pending.getSha256(),
                    raced.getSizeBytes() == null ? pending.getSizeBytes() : raced.getSizeBytes(),
                    true
                );
            }
            throw new VaultBusinessException(HttpStatus.CONFLICT, VaultErrorCodes.ASSET_NOT_FOUND,
                "直传会话已被其他请求处理或已失效");
        }
        pending.setStatus(VaultAssetUploadPending.STATUS_COMMITTED);

        VaultStoredObject stored;
        try {
            stored = storage.registerDirectObject(
                userId,
                vaultId,
                pending.getConfigId(),
                pending.getStorageKey(),
                pending.getSha256(),
                stat.sizeBytes(),
                pending.getMimeType(),
                bo.getFileName()
            );
        } catch (Exception ex) {
            // Revert pending status on registration failure so the client can safely retry.
            pendingMapper.update(null, new LambdaUpdateWrapper<VaultAssetUploadPending>()
                .eq(VaultAssetUploadPending::getUploadId, pending.getUploadId())
                .eq(VaultAssetUploadPending::getStatus, VaultAssetUploadPending.STATUS_COMMITTED)
                .set(VaultAssetUploadPending::getStatus, VaultAssetUploadPending.STATUS_PENDING));
            throw ex;
        }
        stageRef(vaultId, stored.assetId(), pending.getSha256(), stored.sizeBytes(),
            stored.mimeType(), stored.objectKey(), stored.configId(), backendFor(storage));

        return new StoredResult(stored.assetId(), pending.getSha256(), stored.sizeBytes(), false);
    }

    private static String normalizeEtag(String raw) {
        if (raw == null) {
            return null;
        }
        String trimmed = raw.trim().replace("\"", "");
        return trimmed.isEmpty() ? null : trimmed;
    }

    @Override
    @Scheduled(cron = "${vault.storage.pending-gc-cron:0 0 3 * * ?}")
    public int cleanExpiredPendingUploads() {
        VaultAssetUploadPendingMapper pendingMapper = pendingMapper();
        if (pendingMapper == null) {
            return 0;
        }
        RedissonClient redisson = redissonClientProvider == null ? null : redissonClientProvider.getIfAvailable();
        RLock lock = redisson == null ? null : redisson.getLock(PENDING_GC_LOCK_KEY);
        boolean locked = false;
        if (lock != null) {
            try {
                locked = lock.tryLock(0, 10, TimeUnit.MINUTES);
                if (!locked) {
                    log.debug("[cleanExpiredPendingUploads] 其他实例正在执行清理，跳过本轮");
                    return 0;
                }
            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
                return 0;
            } catch (Exception ex) {
                log.warn("[cleanExpiredPendingUploads] 获取分布式锁异常，跳过本轮: {}", ex.getMessage());
                return 0;
            }
        }
        try {
            VaultStorageProperties props = storageProperties();
            long graceMs = (props == null ? 3600L : props.effectivePendingGcGraceSeconds()) * 1000L;
            Date cutoff = new Date(System.currentTimeMillis() - graceMs);
            VaultAssetStorage storage = storageProvider == null ? null : storageProvider.getIfAvailable();
            int totalCleaned = 0;
            for (int batch = 0; batch < MAX_PENDING_GC_BATCHES; batch++) {
                List<VaultAssetUploadPending> expired = pendingMapper.selectList(
                    new LambdaQueryWrapper<VaultAssetUploadPending>()
                        .eq(VaultAssetUploadPending::getStatus, VaultAssetUploadPending.STATUS_PENDING)
                        .lt(VaultAssetUploadPending::getExpiresAt, cutoff)
                        .last("LIMIT " + PENDING_GC_BATCH_SIZE)
                );
                if (expired == null || expired.isEmpty()) {
                    break;
                }
                for (VaultAssetUploadPending row : expired) {
                    boolean stillReferenced = isPendingStillReferenced(row);
                    if (!stillReferenced && storage != null && row.getStorageKey() != null && !row.getStorageKey().isBlank()) {
                        String bucket = resolveBucketForPending(row, props);
                        safeDeleteBucket(storage, row.getConfigId(), bucket, row.getStorageKey());
                    }
                    row.setStatus(VaultAssetUploadPending.STATUS_EXPIRED);
                    pendingMapper.updateById(row);
                    totalCleaned++;
                }
                if (expired.size() < PENDING_GC_BATCH_SIZE) {
                    break;
                }
            }
            if (totalCleaned > 0) {
                log.info("[cleanExpiredPendingUploads][清理过期直传 pending 记录][count({})]", totalCleaned);
            }
            return totalCleaned;
        } finally {
            if (locked && lock != null && lock.isHeldByCurrentThread()) {
                try {
                    lock.unlock();
                } catch (Exception ignored) {
                }
            }
        }
    }

    @Override
    public VaultAssetRef resolveForCommit(Long userId, Long vaultId, String assetId, String sha256) {
        VaultAssetRef committed = findByHash(vaultId, sha256);
        if (committed != null) {
            return committed;
        }
        if (assetId == null || assetId.isBlank()) {
            return null;
        }
        String trimmedAssetId = assetId.trim();
        VaultAssetRef staged = stagedRefs.get(stagingKey(vaultId, trimmedAssetId));
        if (staged != null && sha256 != null && sha256.equalsIgnoreCase(staged.getSha256())) {
            return staged;
        }
        VaultAssetStorage storage = storageProvider.getIfAvailable();
        if (storage == null) {
            return null;
        }
        Optional<VaultStoredObject> lookedUp = storage.lookup(userId, vaultId, trimmedAssetId);
        if (lookedUp.isEmpty()) {
            return null;
        }
        VaultStoredObject stored = lookedUp.get();
        String storedHash;
        try {
            storedHash = VaultContentHash.normalize(stored.sha256());
        } catch (IllegalArgumentException ex) {
            return null;
        }
        if (sha256 == null || !sha256.equalsIgnoreCase(storedHash)) {
            return null;
        }
        VaultAssetRef ref = new VaultAssetRef();
        ref.setVaultId(vaultId);
        ref.setAssetId(Long.parseLong(stored.assetId()));
        ref.setSha256(storedHash);
        ref.setSizeBytes(stored.sizeBytes());
        ref.setMimeType(stored.mimeType());
        ref.setStorageKey(stored.objectKey());
        ref.setConfigId(stored.configId());
        ref.setBackend(backendFor(storage));
        return ref;
    }

    @Override
    public VaultAssetRef findByHash(Long vaultId, String sha256) {
        if (sha256 == null || sha256.isBlank()) {
            return null;
        }
        return refMapper.selectOne(new LambdaQueryWrapper<VaultAssetRef>()
            .eq(VaultAssetRef::getVaultId, vaultId)
            .eq(VaultAssetRef::getSha256, sha256)
            .last("LIMIT 1"));
    }

    @Override
    public VaultAssetRef findByFileId(Long fileId) {
        return fileId == null ? null : refMapper.selectById(fileId);
    }

    @Override
    public VaultAssetRef findByAssetIdForRead(Long vaultId, String assetId) {
        return findByAssetId(vaultId, assetId);
    }

    @Override
    public void requireOwned(Long userId, Long vaultId, String assetId) {
        requireOwnedVault(userId, vaultId);
        VaultAssetRef ref = findByAssetId(vaultId, assetId);
        if (ref == null) {
            throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.ASSET_NOT_FOUND,
                "附件对象不存在");
        }
    }

    @Override
    public VaultAssetDownload download(Long vaultId, VaultAssetRef ref) {
        VaultAssetStorage storage = requireStorage();
        VaultStorageProperties props = storageProperties();
        int ttl = props == null ? VaultAssetDownload.DEFAULT_TTL_SECONDS : props.effectiveGetExpireSeconds();
        String syncBucket = props == null ? null : props.getSyncBucket();
        String proxyPath = "/vault/v1/vaults/" + vaultId + "/assets/" + ref.getAssetId() + "/content";
        try {
            Optional<String> direct = (syncBucket != null && !syncBucket.isBlank())
                ? storage.presignGetInBucket(ref.getConfigId(), syncBucket, ref.getStorageKey(), ttl)
                : storage.presign(ref.getConfigId(), ref.getStorageKey(), ttl);
            if (direct.isPresent()) {
                return VaultAssetDownload.direct(direct.get(), ttl);
            }
        } catch (Exception ex) {
            // A presign failure must not block the read: proxy always works while the token is valid.
            log.warn("[download][presign 失败，回退 proxy][configId({}) key({})] {}",
                ref.getConfigId(), ref.getStorageKey(), ex.getMessage());
        }
        return VaultAssetDownload.proxy(proxyPath);
    }

    @Override
    public void streamTo(VaultAssetRef ref, long offset, long length, OutputStream out) throws Exception {
        VaultStorageProperties props = storageProperties();
        String syncBucket = props == null ? null : props.getSyncBucket();
        if (syncBucket != null && !syncBucket.isBlank()) {
            try {
                requireStorage().streamFromBucket(ref.getConfigId(), syncBucket, ref.getStorageKey(), offset, length, out);
                return;
            } catch (Exception ex) {
                // 兼容开启 sync-bucket 之前上传到默认桶的历史同步附件
                log.debug("[streamTo][syncBucket 读取失败，回退默认桶][bucket({}) key({})] {}",
                    syncBucket, ref.getStorageKey(), ex.getMessage());
            }
        }
        requireStorage().streamTo(ref.getConfigId(), ref.getStorageKey(), offset, length, out);
    }

    @Override
    public void releaseReference(Long fileId, VaultAssetRef ref) {
        if (ref == null || fileId == null) {
            return;
        }
        refMapper.deleteById(fileId);
        Long remaining = refMapper.selectCount(new LambdaQueryWrapper<VaultAssetRef>()
            .eq(VaultAssetRef::getAssetId, ref.getAssetId()));
        if (remaining != null && remaining > 0) {
            return;
        }
        // Last reference gone: the object itself may be removed (design §6.1).
        VaultAssetStorage storage = storageProvider.getIfAvailable();
        if (storage == null) {
            log.warn("[releaseReference][存储未配置，跳过对象删除][assetId({})]", ref.getAssetId());
            return;
        }
        VaultStorageProperties props = storageProperties();
        String syncBucket = props == null ? null : props.getSyncBucket();
        Runnable deleteAction = () -> {
            try {
                if (syncBucket != null && !syncBucket.isBlank()) {
                    storage.deleteFromBucket(ref.getConfigId(), syncBucket, ref.getStorageKey());
                } else {
                    storage.delete(ref.getConfigId(), ref.getStorageKey());
                }
            } catch (Exception ex) {
                // Metadata is already gone; an orphan sweep reclaims the object later (§6.3).
                log.warn("[releaseReference][对象删除失败，留给孤儿回收][assetId({}) key({})] {}",
                    ref.getAssetId(), ref.getStorageKey(), ex.getMessage());
            }
        };
        if (TransactionSynchronizationManager.isActualTransactionActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    deleteAction.run();
                }
            });
        } else {
            deleteAction.run();
        }
    }

    @Override
    public VaultAssetCapability capability() {
        return requireStorage().capability();
    }

    @Override
    public void link(Long fileId, Long vaultId, VaultAssetRef ref) {
        VaultAssetRef row = new VaultAssetRef();
        row.setFileId(fileId);
        row.setAssetId(ref.getAssetId());
        row.setVaultId(vaultId);
        row.setSha256(ref.getSha256());
        row.setSizeBytes(ref.getSizeBytes());
        row.setMimeType(ref.getMimeType());
        row.setStorageKey(ref.getStorageKey());
        row.setConfigId(ref.getConfigId());
        row.setBackend(ref.getBackend());
        refMapper.insert(row);
        if (ref.getAssetId() != null) {
            stagedRefs.remove(stagingKey(vaultId, String.valueOf(ref.getAssetId())));
        }
    }

    private void stageRef(Long vaultId, String assetId, String sha256, long sizeBytes,
                          String mimeType, String storageKey, Long configId, String backend) {
        VaultAssetRef ref = new VaultAssetRef();
        ref.setVaultId(vaultId);
        ref.setAssetId(Long.parseLong(assetId));
        ref.setSha256(sha256);
        ref.setSizeBytes(sizeBytes);
        ref.setMimeType(mimeType);
        ref.setStorageKey(storageKey);
        ref.setConfigId(configId);
        ref.setBackend(backend);
        if (stagedRefs.size() >= MAX_STAGED_REFS) {
            stagedRefs.clear();
        }
        stagedRefs.put(stagingKey(vaultId, assetId), ref);
    }

    private VaultAssetUploadPendingMapper pendingMapper() {
        return pendingMapperProvider == null ? null : pendingMapperProvider.getIfAvailable();
    }

    private VaultPublishAssetMapper publishAssetMapper() {
        return publishAssetMapperProvider == null ? null : publishAssetMapperProvider.getIfAvailable();
    }

    private boolean isPendingStillReferenced(VaultAssetUploadPending row) {
        if (VaultAssetUploadPending.SCOPE_SYNC.equals(row.getScope())) {
            return row.getVaultId() != null && findByHash(row.getVaultId(), row.getSha256()) != null;
        }
        if (VaultAssetUploadPending.SCOPE_PUBLISH.equals(row.getScope())) {
            if (row.getStorageKey() == null || row.getStorageKey().isBlank()) {
                return false;
            }
            VaultPublishAssetMapper publishMapper = publishAssetMapper();
            if (publishMapper == null) {
                // Fail-safe: never delete a published OSS object if reference lookup is unavailable.
                log.warn("[cleanExpiredPendingUploads] VaultPublishAssetMapper 不可用，跳过物理删除 publish 对象 key={}",
                    row.getStorageKey());
                return true;
            }
            Long count = publishMapper.selectCount(new LambdaQueryWrapper<VaultPublishAsset>()
                .eq(VaultPublishAsset::getStorageBackend, VaultPublishAsset.BACKEND_OSS)
                .eq(VaultPublishAsset::getStorageKey, row.getStorageKey()));
            return count != null && count > 0L;
        }
        return false;
    }

    private VaultStorageProperties storageProperties() {
        return storagePropertiesProvider == null ? null : storagePropertiesProvider.getIfAvailable();
    }

    private static String resolveBucketForPending(VaultAssetUploadPending row, VaultStorageProperties props) {
        if (props == null) {
            return null;
        }
        if (VaultAssetUploadPending.SCOPE_PUBLISH.equals(row.getScope())) {
            return "public".equals(row.getVisibilityBucket())
                ? props.getPublishPublicBucket()
                : props.getPublishPrivateBucket();
        }
        return props.getSyncBucket();
    }

    private void requireOwnedVault(Long userId, Long vaultId) {
        VaultSpace space = vaultId == null ? null : spaceMapper.selectById(vaultId);
        if (space == null || !Objects.equals(space.getUserId(), userId)) {
            throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.NOT_FOUND, "云端库不存在");
        }
    }

    private static String stagingKey(Long vaultId, String assetId) {
        return vaultId + ":" + assetId;
    }

    private static String stripSha256Prefix(String normalized) {
        if (normalized == null) {
            return "";
        }
        return normalized.startsWith("sha256:") ? normalized.substring("sha256:".length()) : normalized;
    }

    private VaultAssetRef findByAssetId(Long vaultId, String assetId) {
        if (assetId == null || assetId.isBlank()) {
            return null;
        }
        Long id;
        try {
            id = Long.parseLong(assetId.trim());
        } catch (NumberFormatException ex) {
            return null;
        }
        return refMapper.selectOne(new LambdaQueryWrapper<VaultAssetRef>()
            .eq(VaultAssetRef::getVaultId, vaultId)
            .eq(VaultAssetRef::getAssetId, id)
            .last("LIMIT 1"));
    }

    private long resolveMaxFileBytes(Long userId) {
        IVaultQuotaService quotaService = quotaServiceProvider == null ? null : quotaServiceProvider.getIfAvailable();
        return quotaService == null ? VaultQuotaRules.DEFAULT_MAX_FILE_BYTES : quotaService.resolveForUser(userId).maxFileBytes();
    }

    private void enforceCapacityQuota(Long userId, long incomingBytes) {
        if (incomingBytes <= 0L) {
            return;
        }
        IVaultQuotaService quotaService = quotaServiceProvider == null ? null : quotaServiceProvider.getIfAvailable();
        long quotaBytes = quotaService == null
            ? VaultQuotaRules.DEFAULT_QUOTA_BYTES
            : quotaService.resolveForUser(userId).quotaBytes();
        long usedBytes = sumUserSpacesUsedBytes(userId);
        if (VaultQuotaRules.wouldExceedCapacity(usedBytes, incomingBytes, quotaBytes)) {
            throw new VaultBusinessException(402, VaultErrorCodes.QUOTA_EXCEEDED,
                "同步容量已超额；仍可 pull，本地编辑不受影响");
        }
    }

    private long sumUserSpacesUsedBytes(Long userId) {
        List<VaultSpace> spaces = spaceMapper.selectList(new LambdaQueryWrapper<VaultSpace>()
            .eq(VaultSpace::getUserId, userId));
        if (spaces == null || spaces.isEmpty()) {
            return 0L;
        }
        long total = 0L;
        for (VaultSpace space : spaces) {
            if (space != null && space.getUsedBytes() != null) {
                total += space.getUsedBytes();
            }
        }
        return total;
    }

    private VaultAssetStorage requireStorage() {
        VaultAssetStorage storage = storageProvider.getIfAvailable();
        if (storage == null) {
            throw new VaultBusinessException(VaultHttpStatus.SERVICE_UNAVAILABLE,
                VaultErrorCodes.ASSET_STORAGE_UNAVAILABLE, "附件存储未配置");
        }
        return storage;
    }

    private static String backendFor(VaultAssetStorage storage) {
        try {
            return storage.capability().backend();
        } catch (RuntimeException ex) {
            return VaultAssetCapability.BACKEND_LOCAL;
        }
    }

    private static String normalizeDeclared(String declaredSha256) {
        try {
            return VaultContentHash.normalize(declaredSha256);
        } catch (IllegalArgumentException ex) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID,
                "sha256 参数无效");
        }
    }

    private static void safeDelete(VaultAssetStorage storage, Long configId, String key) {
        try {
            storage.delete(configId, key);
        } catch (Exception ex) {
            log.warn("[safeDelete][清理失败][key({})] {}", key, ex.getMessage());
        }
    }

    private static void safeDeleteBucket(VaultAssetStorage storage, Long configId, String bucket, String key) {
        try {
            if (bucket != null && !bucket.isBlank()) {
                storage.deleteFromBucket(configId, bucket, key);
            } else {
                storage.delete(configId, key);
            }
        } catch (Exception ex) {
            log.warn("[safeDeleteBucket][清理失败][bucket({}) key({})] {}", bucket, key, ex.getMessage());
        }
    }

    /** Equality helper for callers that need to compare stored hashes safely. */
    public static boolean sameHash(String a, String b) {
        return Objects.equals(normalizeQuietly(a), normalizeQuietly(b));
    }

    private static String normalizeQuietly(String value) {
        try {
            return VaultContentHash.normalize(value);
        } catch (IllegalArgumentException ex) {
            return value == null ? null : value.toLowerCase();
        }
    }
}
