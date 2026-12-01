import type { OpenedVault } from '../vault/types'
import type { SyncEngine } from './engine'

export interface PullCloudVaultParams {
  parentDir: string
  cloudVault: { vaultId: string; name: string }
  server: string
  createVault: (parentDir: string, name: string) => Promise<OpenedVault>
  registerVault: (opened: OpenedVault) => void
  discardVault: (rootPath: string) => Promise<void>
  createEngine: (rootPath: string) => Pick<SyncEngine, 'bind' | 'pushPull' | 'kickReplica'>
  onProgress?: (progress: number, stageText: string) => void
}

/**
 * Create a local vault directory, bind it to an existing cloud vault, and pull
 * its content. Rolls back both the server replica registration (when bound)
 * and the newly created local vault folder if any step fails before completion.
 */
export async function pullCloudVault(params: PullCloudVaultParams): Promise<OpenedVault> {
  const {
    parentDir,
    cloudVault,
    server,
    createVault,
    registerVault,
    discardVault,
    createEngine,
    onProgress,
  } = params

  let opened: OpenedVault | null = null
  let engine: Pick<SyncEngine, 'bind' | 'pushPull' | 'kickReplica'> | null = null
  let boundReplicaId: string | null = null
  let succeeded = false

  try {
    onProgress?.(20, '正在创建本地库目录…')
    opened = await createVault(parentDir, cloudVault.name)

    onProgress?.(45, '正在登记本机副本…')
    engine = createEngine(opened.rootPath)
    await engine.bind({ existingVaultId: cloudVault.vaultId })
    boundReplicaId = opened.config.binding.replicaId ?? null

    onProgress?.(75, '正在拉取云端笔记与附件…')
    const status = await engine.pushPull()
    if (status.status === 'error' || status.status === 'over-quota') {
      throw new Error(status.message || '同步失败')
    }

    const syncedOpened: OpenedVault = {
      ...opened,
      config: {
        ...opened.config,
        binding: {
          ...opened.config.binding,
          server,
          cloudVaultId: cloudVault.vaultId,
          lastCursor: status.lastCursor,
        },
      },
    }
    registerVault(syncedOpened)
    succeeded = true
    onProgress?.(100, '拉取完成，正在打开工作区…')
    return syncedOpened
  } finally {
    if (!succeeded) {
      if (boundReplicaId && engine) {
        try {
          await engine.kickReplica(boundReplicaId)
        } catch {
          // Best-effort cleanup so a failed initial pull does not leak a replica slot.
        }
      }
      if (opened) {
        try {
          await discardVault(opened.rootPath)
        } catch {
          // Best-effort cleanup so retrying does not hit "目标已存在 Vault".
        }
      }
    }
  }
}
