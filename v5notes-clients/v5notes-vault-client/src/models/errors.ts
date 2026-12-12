/**
 * Draft Vault Sync business error codes (design §8.2).
 * Keep in sync with `xin.v5ai.vault.VaultErrorCodes` on the backend.
 */

export const VaultErrorCode = {
  AUTH_UNAUTHORIZED: 'auth.unauthorized',
  QUOTA_EXCEEDED: 'vault.quota.exceeded',
  NOT_FOUND: 'vault.not.found',
  FILE_NOT_FOUND: 'vault.file.not.found',
  CONFLICT_REV: 'vault.conflict.rev',
  /** Rename target identity already live (conflict family). */
  CONFLICT_PATH_EXISTS: 'vault.conflict.path-exists',
  /** Declared contentHash does not match uploaded bytes. */
  HASH_MISMATCH: 'vault.hash.mismatch',
  /** Cloud vault count exceeded on createVault (capacity quota keeps QUOTA_EXCEEDED). */
  QUOTA_VAULTS_EXCEEDED: 'vault.quota.vaults-exceeded',
  /** Live cloud note count exceeded on creating a new note. */
  QUOTA_NOTES_EXCEEDED: 'vault.quota.notes-exceeded',
  /** Legacy device-count exceeded code kept for backward compatibility. */
  QUOTA_DEVICES_EXCEEDED: 'vault.quota.devices-exceeded',
  FILE_TOO_LARGE: 'vault.file.too.large',
  RATE_LIMITED: 'vault.rate.limited',
  PATH_INVALID: 'vault.path.invalid',
  /** type=asset without an asset reference (design D5); permanent, never retried. */
  ASSET_REQUIRED: 'vault.asset.required',
  /** Referenced attachment object is missing or owned by someone else. */
  ASSET_NOT_FOUND: 'vault.asset.not.found',
  /** Attachment storage backend is not configured; retryable later. */
  ASSET_STORAGE_UNAVAILABLE: 'vault.asset.storage-unavailable',
  SHARE_DISABLED: 'vault.share.disabled',
  SITE_PUBLISH_DISABLED: 'vault.publish.site-disabled',
  SLUG_INVALID: 'vault.publish.slug-invalid',
  SLUG_CONFLICT: 'vault.publish.slug-conflict',
  SHARE_EXPIRED: 'vault.share.expired',
  UNLOCK_REQUIRED: 'vault.publish.unlock-required',
  UNLOCK_FAILED: 'vault.publish.unlock-failed',
  DOMAIN_INVALID: 'vault.publish.domain-invalid',
  DOMAIN_CONFLICT: 'vault.publish.domain-conflict',
  DOMAIN_VERIFY_FAILED: 'vault.publish.domain-verify-failed',
  PUBLISH_PENDING_REVIEW: 'VAULT_PUBLISH_PENDING_REVIEW',
  PUBLISH_REJECTED: 'VAULT_PUBLISH_REJECTED',
  PUBLISH_USER_BANNED: 'VAULT_PUBLISH_USER_BANNED',
  PUBLISH_CONTENT_BLOCKED: 'VAULT_PUBLISH_CONTENT_BLOCKED',
  ASSET_MIME_NOT_ALLOWED: 'vault.publish.asset-mime-not-allowed',
  SHARE_QUOTA_EXCEEDED: 'vault.publish.share-quota-exceeded',
} as const

export type VaultErrorCode = (typeof VaultErrorCode)[keyof typeof VaultErrorCode]

/** Suggested HTTP status for each business code (draft). */
export const VaultErrorHttpStatus: Record<VaultErrorCode, number> = {
  [VaultErrorCode.AUTH_UNAUTHORIZED]: 401,
  [VaultErrorCode.QUOTA_EXCEEDED]: 402,
  [VaultErrorCode.QUOTA_VAULTS_EXCEEDED]: 403,
  [VaultErrorCode.QUOTA_NOTES_EXCEEDED]: 402,
  [VaultErrorCode.QUOTA_DEVICES_EXCEEDED]: 403,
  [VaultErrorCode.NOT_FOUND]: 404,
  [VaultErrorCode.FILE_NOT_FOUND]: 404,
  [VaultErrorCode.CONFLICT_REV]: 409,
  [VaultErrorCode.CONFLICT_PATH_EXISTS]: 409,
  [VaultErrorCode.HASH_MISMATCH]: 400,
  [VaultErrorCode.FILE_TOO_LARGE]: 413,
  [VaultErrorCode.RATE_LIMITED]: 429,
  [VaultErrorCode.PATH_INVALID]: 400,
  [VaultErrorCode.ASSET_REQUIRED]: 400,
  [VaultErrorCode.ASSET_NOT_FOUND]: 404,
  [VaultErrorCode.ASSET_STORAGE_UNAVAILABLE]: 503,
  [VaultErrorCode.SHARE_DISABLED]: 403,
  [VaultErrorCode.SITE_PUBLISH_DISABLED]: 403,
  [VaultErrorCode.SLUG_INVALID]: 400,
  [VaultErrorCode.SLUG_CONFLICT]: 409,
  [VaultErrorCode.SHARE_EXPIRED]: 410,
  [VaultErrorCode.UNLOCK_REQUIRED]: 401,
  [VaultErrorCode.UNLOCK_FAILED]: 403,
  [VaultErrorCode.DOMAIN_INVALID]: 400,
  [VaultErrorCode.DOMAIN_CONFLICT]: 409,
  [VaultErrorCode.DOMAIN_VERIFY_FAILED]: 400,
  [VaultErrorCode.PUBLISH_PENDING_REVIEW]: 403,
  [VaultErrorCode.PUBLISH_REJECTED]: 403,
  [VaultErrorCode.PUBLISH_USER_BANNED]: 403,
  [VaultErrorCode.PUBLISH_CONTENT_BLOCKED]: 400,
  [VaultErrorCode.ASSET_MIME_NOT_ALLOWED]: 400,
  [VaultErrorCode.SHARE_QUOTA_EXCEEDED]: 403,
}
