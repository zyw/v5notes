package xin.v5ai.vault;

/**
 * Draft Vault Sync business error codes (design §8.2).
 * Keep aligned with {@code v5notes-clients/v5notes-vault-client/src/models/errors.ts}.
 */
public final class VaultErrorCodes {

    public static final String AUTH_UNAUTHORIZED = "auth.unauthorized";
    public static final String QUOTA_EXCEEDED = "vault.quota.exceeded";
    /** Cloud vault count exceeded on createVault; distinct from capacity so clients can branch UI. */
    public static final String QUOTA_VAULTS_EXCEEDED = "vault.quota.vaults-exceeded";
    /** Cloud note count exceeded on putFile; distinct from capacity so clients can branch UI. */
    public static final String QUOTA_NOTES_EXCEEDED = "vault.quota.notes-exceeded";
    /** Legacy device-count exceeded code kept for backward compatibility. */
    public static final String QUOTA_DEVICES_EXCEEDED = "vault.quota.devices-exceeded";
    public static final String NOT_FOUND = "vault.not.found";
    public static final String FILE_NOT_FOUND = "vault.file.not.found";
    public static final String CONFLICT_REV = "vault.conflict.rev";
    /** Rename target identity already live (conflict family; design §8.2 error table). */
    public static final String CONFLICT_PATH_EXISTS = "vault.conflict.path-exists";
    /** Declared contentHash does not match the bytes uploaded. */
    public static final String HASH_MISMATCH = "vault.hash.mismatch";
    public static final String FILE_TOO_LARGE = "vault.file.too.large";
    public static final String RATE_LIMITED = "vault.rate.limited";
    public static final String PATH_INVALID = "vault.path.invalid";

    /**
     * {@code type=asset} arrived without an {@code asset} reference (design D5).
     * Retrying the same body can never succeed, so clients must not enqueue it.
     */
    public static final String ASSET_REQUIRED = "vault.asset.required";

    /** The asset object named by {@code asset.assetId} does not exist or is not owned by the caller. */
    public static final String ASSET_NOT_FOUND = "vault.asset.not.found";

    /** Attachment storage backend is not configured for this deployment (no VAULT_ASSET file config). */
    public static final String ASSET_STORAGE_UNAVAILABLE = "vault.asset.storage-unavailable";

    public static final String SHARE_DISABLED = "vault.share.disabled";
    public static final String SITE_PUBLISH_DISABLED = "vault.publish.site-disabled";
    public static final String SLUG_INVALID = "vault.publish.slug-invalid";
    public static final String SLUG_CONFLICT = "vault.publish.slug-conflict";
    public static final String SHARE_EXPIRED = "vault.share.expired";
    public static final String UNLOCK_REQUIRED = "vault.publish.unlock-required";
    public static final String UNLOCK_FAILED = "vault.publish.unlock-failed";
    public static final String DOMAIN_INVALID = "vault.publish.domain-invalid";
    public static final String DOMAIN_CONFLICT = "vault.publish.domain-conflict";
    public static final String DOMAIN_VERIFY_FAILED = "vault.publish.domain-verify-failed";
    public static final String PUBLISH_PENDING_REVIEW = "VAULT_PUBLISH_PENDING_REVIEW";
    public static final String PUBLISH_REJECTED = "VAULT_PUBLISH_REJECTED";
    public static final String PUBLISH_USER_BANNED = "VAULT_PUBLISH_USER_BANNED";
    public static final String PUBLISH_CONTENT_BLOCKED = "VAULT_PUBLISH_CONTENT_BLOCKED";
    public static final String ASSET_MIME_NOT_ALLOWED = "vault.publish.asset-mime-not-allowed";
    public static final String SHARE_QUOTA_EXCEEDED = "vault.publish.share-quota-exceeded";

    private VaultErrorCodes() {
    }
}
