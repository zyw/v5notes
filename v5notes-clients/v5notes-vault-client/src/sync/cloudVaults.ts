import type { AccountState } from '../account'
import { DEFAULT_CLIENT_ID } from '../account/constants'
import { createVaultSyncApi } from './api'
import type { VaultSpaceSummary } from './types'

function buildSyncApi(account: AccountState) {
  return createVaultSyncApi(
    () => ({
      server: account.server.value,
      clientId: account.clientId || DEFAULT_CLIENT_ID,
      token: account.token.value,
    }),
    () => {
      account.handleUnauthorized?.()
    },
    fetch,
    account.refreshSession ? () => account.refreshSession() : undefined,
  )
}

/**
 * Fetch the authenticated user's cloud vaults (`GET /vault/v1/vaults`).
 * Returns an empty list when signed out so callers can treat login state uniformly.
 */
export async function listCloudVaults(account: AccountState): Promise<VaultSpaceSummary[]> {
  if (!account.loggedIn.value || !account.token.value) {
    return []
  }
  return buildSyncApi(account).listVaults()
}

/** Rename an owned cloud vault (`PATCH /vault/v1/vaults/{vaultId}`). */
export async function renameCloudVault(
  account: AccountState,
  vaultId: string,
  name: string,
): Promise<VaultSpaceSummary> {
  return buildSyncApi(account).renameVault(vaultId, name)
}

/** Delete an owned cloud vault (`DELETE /vault/v1/vaults/{vaultId}`). */
export async function deleteCloudVault(
  account: AccountState,
  vaultId: string,
): Promise<void> {
  await buildSyncApi(account).deleteVault(vaultId)
}

/**
 * Filter cloud vaults that are not yet bound to any known local vault on this device.
 */
export function findUnsyncedCloudVaults(
  cloudVaults: readonly VaultSpaceSummary[],
  localCloudMap: ReadonlyMap<string, string>,
  query = '',
): VaultSpaceSummary[] {
  const q = query.trim().toLowerCase()
  return cloudVaults.filter(cv => {
    if (localCloudMap.has(cv.vaultId)) return false
    if (q && !cv.name.toLowerCase().includes(q)) return false
    return true
  })
}

/**
 * Keep only `cloudVaultId -> rootPath` mappings whose local root is still registered.
 * Returns the original map reference when nothing needs to be pruned.
 */
export function pruneLocalCloudMap(
  localCloudMap: ReadonlyMap<string, string>,
  registeredRootPaths: Iterable<string>,
): Map<string, string> {
  const registered = new Set(registeredRootPaths)
  let changed = false
  for (const rootPath of localCloudMap.values()) {
    if (!registered.has(rootPath)) {
      changed = true
      break
    }
  }
  if (!changed) {
    return localCloudMap instanceof Map ? localCloudMap : new Map(localCloudMap)
  }
  const next = new Map<string, string>()
  for (const [cloudVaultId, rootPath] of localCloudMap) {
    if (registered.has(rootPath)) {
      next.set(cloudVaultId, rootPath)
    }
  }
  return next
}
