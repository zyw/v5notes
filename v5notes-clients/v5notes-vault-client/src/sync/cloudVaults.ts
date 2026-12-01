import type { AccountState } from '../account'
import { DEFAULT_CLIENT_ID } from '../account/constants'
import { createVaultSyncApi } from './api'
import type { VaultSpaceSummary } from './types'

/**
 * Fetch the authenticated user's cloud vaults (`GET /vault/v1/vaults`).
 * Returns an empty list when signed out so callers can treat login state uniformly.
 */
export async function listCloudVaults(account: AccountState): Promise<VaultSpaceSummary[]> {
  if (!account.loggedIn.value || !account.token.value) {
    return []
  }
  const api = createVaultSyncApi(
    () => ({
      server: account.server.value,
      clientId: account.clientId || DEFAULT_CLIENT_ID,
      token: account.token.value,
    }),
    () => {
      void account.logout()
    },
  )
  return api.listVaults()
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
