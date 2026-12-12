export { createVaultSyncApi, isVaultNotFoundError, VaultSyncApiError, type VaultSyncApi } from './api'
export { pullCloudVault, type PullCloudVaultParams } from './cloudPull'
export {
  deleteCloudVault,
  findUnsyncedCloudVaults,
  listCloudVaults,
  pruneLocalCloudMap,
  renameCloudVault,
} from './cloudVaults'
export {
  attachmentBadgeLabel,
  classifyFileKind,
  isAttachmentTooLarge,
  prefersTextBody,
} from './attachments'
export { planBootstrap, bootstrapModeLabel } from './bootstrap'
export { buildConflictCopyPath, formatConflictStamp, replicaShort } from './conflict'
export {
  applySyncIgnore,
  classifySyncPath,
  matchSyncIgnore,
  parseSyncIgnore,
  shouldSyncPath,
} from './exclude'
export { createSyncEngine, type SyncEngine, type SyncEngineDeps } from './engine'
export { useSyncCoordinator, type SyncCoordinatorHandles } from './coordinator'
export {
  describeWorkspaceSyncButton,
  workspaceSyncToastMessage,
  type WorkspaceSyncButtonInput,
  type WorkspaceSyncButtonState,
  type WorkspaceSyncTone,
} from './workspaceSyncAction'
export {
  buildDeviceLabel,
  buildVaultDeviceLabel,
  describeDeviceLabel,
  detectPlatform,
  formatReplicaDisplayName,
  LABEL_SEPARATOR,
  type DeviceLabelParts,
  type DevicePlatform,
} from './deviceLabel'
export {
  bindLabelForVault,
  localDeviceNames,
  rememberLocalDeviceName,
  type LocalDeviceName,
} from './localDeviceNames'
export { describeFileHash, formatHashReport, type FileHashReport } from './diagnostics'
export { normalizeContentHash, sha256Hex } from './hash'
export {
  CLOUD_REPLICA_LIMIT,
  REPLICA_IDLE_WINDOW_MS,
  kickBlockedLabel,
  kickBlockedReason,
  type KickBlockedReason,
} from './kickable'
export { VaultQuotaRules } from './limits'
export {
  cloudQuotaHelp,
  noteLimitMessage,
  vaultLimitMessage,
  formatVaultQuotaLine,
  overQuotaPushMessage,
  vaultSyncQuotaHelp,
} from './quotaCopy'
export {
  createRetryQueue,
  isRetryableError,
  RETRY_QUEUE_REL,
  type RetryQueue,
  type RetryQueueItem,
} from './retryQueue'
export type {
  BootstrapPlan,
  SyncEngineStatus,
  SyncStatus,
  VaultReplicaInfo,
  VaultFileVersion,
  VaultQuota,
  VaultSpaceSummary,
} from './types'
