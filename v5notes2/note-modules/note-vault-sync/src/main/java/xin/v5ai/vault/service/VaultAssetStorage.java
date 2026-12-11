package xin.v5ai.vault.service;

import xin.v5ai.vault.service.model.VaultAssetCapability;
import xin.v5ai.vault.service.model.VaultStoredObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;

/**
 * Byte storage for attachment objects, kept behind an SPI so {@code note-vault-sync} never
 * depends on {@code note-base-file} (design §4.3).
 *
 * <p><b>Every read takes the {@code configId} recorded on the reference.</b> Never resolve the
 * current master config here: after a backend switch, older attachments still live in the
 * previous one (design §7.4).</p>
 */
public interface VaultAssetStorage {

    /**
     * Presigned direct PUT descriptor returned to clients.
     */
    record PresignPutDescriptor(
        String url,
        Map<String, String> headers,
        long expiresInSeconds,
        Long configId,
        String objectKey
    ) {
    }

    /**
     * Result of checking whether a direct-uploaded object exists in storage.
     */
    record StoredObjectStat(boolean exists, long sizeBytes, String eTag) {
        public static StoredObjectStat missing() {
            return new StoredObjectStat(false, 0L, null);
        }
    }

    /**
     * Stores one object, streaming the body straight into the backend.
     *
     * @param vaultId  owning vault id, used to isolate object keys per vault
     * @param configId backend to write to; callers pass {@link #targetConfigId()}
     * @param mimeType content type, may be null
     * @return the stored object descriptor, including the id the client references later
     */
    VaultStoredObject store(Long vaultId, Long configId, InputStream content, long sizeBytes, String mimeType) throws Exception;

    /**
     * Stores one object while preserving the caller's original filename for display metadata.
     */
    default VaultStoredObject store(Long vaultId, Long configId, InputStream content, long sizeBytes,
                                    String mimeType, String originalFileName) throws Exception {
        return store(vaultId, configId, content, sizeBytes, mimeType);
    }

    /**
     * Looks up a previously uploaded (not yet committed) object by its storage assetId,
     * scoped to {@code userId} and {@code vaultId}. Enables multi-instance or post-restart commits.
     */
    default Optional<VaultStoredObject> lookup(Long userId, Long vaultId, String assetId) {
        return Optional.empty();
    }

    /**
     * Presigned direct URL for {@code objectKey}, when the backend supports it.
     * Returns {@link Optional#empty()} for proxy backends (FTP / local / DB / SFTP).
     */
    Optional<String> presign(Long configId, String objectKey, int ttlSeconds) throws Exception;

    /**
     * Streams the object into {@code out}, honouring {@code offset}/{@code length} for {@code Range}
     * requests. {@code length < 0} means "to the end".
     */
    void streamTo(Long configId, String objectKey, long offset, long length, OutputStream out) throws Exception;

    /** Deletes the stored object; called only when the last reference disappears. */
    void delete(Long configId, String objectKey) throws Exception;

    /**
     * Removes an unreferenced orphan object and its underlying file metadata row.
     */
    default void deleteOrphan(Long assetId, Long configId, String objectKey) throws Exception {
        delete(configId, objectKey);
    }

    /** Backend used for new attachments. */
    VaultAssetCapability capability();

    /** File config every new attachment is written to. */
    Long targetConfigId();

    /** Whether the current VAULT_ASSET backend supports S3-compatible presigned PUT direct uploads. */
    default boolean supportsDirectUpload() {
        return false;
    }

    /** Builds the deterministic content-addressed object key for a sync attachment. */
    default String buildSyncObjectKey(Long userId, Long vaultId, String sha256Hex) {
        String user = userId == null ? "anonymous" : String.valueOf(userId);
        String vault = vaultId == null ? "0" : String.valueOf(vaultId);
        String two = sha256Hex != null && sha256Hex.length() >= 2 ? sha256Hex.substring(0, 2) : "00";
        return user + "/vault/" + vault + "/" + two + "/" + sha256Hex;
    }

    /**
     * Generates a presigned PUT URL for direct upload to the given config/bucket.
     * Returns {@link Optional#empty()} when the backend does not support presigned PUT.
     */
    default Optional<PresignPutDescriptor> presignPutInBucket(Long configId, String bucket, String objectKey,
                                                              long sizeBytes, String mimeType, int ttlSeconds) throws Exception {
        return Optional.empty();
    }

    /**
     * Generates a presigned GET URL for an object in an explicit bucket (falling back to default bucket when blank).
     */
    default Optional<String> presignGetInBucket(Long configId, String bucket, String objectKey, int ttlSeconds) throws Exception {
        return presign(configId, objectKey, ttlSeconds);
    }

    /**
     * Checks whether a direct-uploaded object exists in storage and returns its byte size / ETag.
     */
    default StoredObjectStat statObject(Long configId, String bucket, String objectKey) throws Exception {
        return StoredObjectStat.missing();
    }

    /**
     * Registers metadata for a sync attachment already uploaded directly to object storage,
     * returning a {@link VaultStoredObject} with a persistent {@code assetId}.
     */
    default VaultStoredObject registerDirectObject(Long userId, Long vaultId, Long configId,
                                                   String objectKey, String sha256Prefixed,
                                                   long sizeBytes, String mimeType, String originalFileName) throws Exception {
        throw new UnsupportedOperationException("Direct upload registration is not supported by this storage backend");
    }

    /**
     * Uploads bytes server-side into an explicit bucket (used by DB→OSS migration and publish fallback).
     */
    default void putBytesInBucket(Long configId, String bucket, String objectKey, byte[] content, String mimeType) throws Exception {
        throw new UnsupportedOperationException("Bucket byte upload is not supported by this storage backend");
    }

    /**
     * Streams an object from an explicit bucket into {@code out}.
     */
    default void streamFromBucket(Long configId, String bucket, String objectKey, long offset, long length, OutputStream out) throws Exception {
        streamTo(configId, objectKey, offset, length, out);
    }

    /**
     * Deletes an object from an explicit bucket.
     */
    default void deleteFromBucket(Long configId, String bucket, String objectKey) throws Exception {
        delete(configId, objectKey);
    }

    /**
     * Copies an object from {@code sourceBucket} to {@code targetBucket} under the same {@code objectKey}.
     * Used when a published site/share switches between public and private buckets.
     */
    default void copyBetweenBuckets(Long configId, String sourceBucket, String targetBucket,
                                    String objectKey, String mimeType) throws Exception {
        if (Objects.equals(sourceBucket, targetBucket)) {
            return;
        }
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        streamFromBucket(configId, sourceBucket, objectKey, 0L, -1L, out);
        putBytesInBucket(configId, targetBucket, objectKey, out.toByteArray(), mimeType);
    }
}
