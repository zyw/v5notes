<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { isTauri } from '@tauri-apps/api/core'
import type { AccountState } from '../account'
import { DEFAULT_CLIENT_ID } from '../account/constants'
import { resolveCloudVaultColor } from '../appearance/vaultColors'
import { resolveVaultBadge, type VaultBadgeConfig } from '../appearance/vaultBadge'
import { liveDocKinds } from '../extension/runtime'
import { createSyncEngine, listCloudVaults, type VaultSpaceSummary } from '../sync'
import type { OpenedVault } from '../vault/types'
import { vaultWorkspace } from '../vault/workspace'
import AccountPanel from './AccountPanel.vue'
import VaultBadge from './VaultBadge.vue'

const props = defineProps<{
  open: boolean
  account: AccountState
  localCloudMap: ReadonlyMap<string, string>
  preselectCloudId?: string | null
}>()

const emit = defineEmits<{
  close: []
  'open-local': [rootPath: string]
  pulled: [opened: OpenedVault]
}>()

const cloudVaults = ref<VaultSpaceSummary[]>([])
const loading = ref(false)
const error = ref<string | null>(null)
const selectedId = ref<string | null>(null)
const parentDir = ref('')
const pulling = ref(false)
const progress = ref(0)
const stageText = ref('')

const selectedCloud = computed(
  () => cloudVaults.value.find(cv => cv.vaultId === selectedId.value) ?? null,
)

const selectedLocalPath = computed(() => {
  const id = selectedCloud.value?.vaultId
  return id ? (props.localCloudMap.get(id) ?? null) : null
})

function pickDefaultSelection() {
  if (props.preselectCloudId && cloudVaults.value.some(cv => cv.vaultId === props.preselectCloudId)) {
    selectedId.value = props.preselectCloudId
    return
  }
  const firstUnsynced = cloudVaults.value.find(cv => !props.localCloudMap.has(cv.vaultId))
  selectedId.value = firstUnsynced?.vaultId ?? cloudVaults.value[0]?.vaultId ?? null
}

async function refreshList() {
  if (!props.account.loggedIn.value) {
    cloudVaults.value = []
    return
  }
  loading.value = true
  error.value = null
  try {
    cloudVaults.value = await listCloudVaults(props.account)
    if (!selectedId.value || !cloudVaults.value.some(cv => cv.vaultId === selectedId.value)) {
      pickDefaultSelection()
    }
  } catch (err) {
    error.value = err instanceof Error ? err.message : '无法加载云端库列表'
  } finally {
    loading.value = false
  }
}

watch(
  () => props.open,
  open => {
    if (!open) return
    error.value = null
    pulling.value = false
    progress.value = 0
    stageText.value = ''
    if (props.preselectCloudId) {
      selectedId.value = props.preselectCloudId
    }
    if (props.account.loggedIn.value) {
      void refreshList()
    }
  },
)

watch(
  () => props.account.loggedIn.value,
  loggedIn => {
    if (loggedIn && props.open) {
      void refreshList()
    } else if (!loggedIn) {
      cloudVaults.value = []
      selectedId.value = null
    }
  },
)

async function pickDirectory() {
  if (pulling.value) return
  if (!isTauri()) {
    error.value = '请通过桌面应用（tauri dev / 安装包）选择本地保存目录。'
    return
  }
  try {
    const picked = await vaultWorkspace.pickParentDirectory('选择保存云端库的父目录')
    if (picked) {
      parentDir.value = picked
      error.value = null
    }
  } catch (err) {
    error.value = err instanceof Error ? err.message : '无法打开目录选择器'
  }
}

async function startPull() {
  const cv = selectedCloud.value
  if (!cv || pulling.value) return
  if (selectedLocalPath.value) {
    emit('open-local', selectedLocalPath.value)
    return
  }
  if (!isTauri()) {
    error.value = '请通过桌面应用（tauri dev / 安装包）拉取云端库到本地。'
    return
  }

  let targetParent = parentDir.value.trim()
  if (!targetParent) {
    try {
      const picked = await vaultWorkspace.pickParentDirectory('选择保存云端库的父目录')
      if (!picked) return
      parentDir.value = picked
      targetParent = picked
    } catch (err) {
      error.value = err instanceof Error ? err.message : '无法打开目录选择器'
      return
    }
  }

  pulling.value = true
  error.value = null
  progress.value = 20
  stageText.value = '正在创建本地库目录…'

  try {
    const opened = await vaultWorkspace.createVaultInParent(targetParent, cv.name, {
      welcomeNote: false,
    })

    progress.value = 45
    stageText.value = '正在登记本机副本…'
    const engine = createSyncEngine({
      rootPath: opened.rootPath,
      getAuth: () => ({
        server: props.account.server.value,
        clientId: props.account.clientId || DEFAULT_CLIENT_ID,
        token: props.account.token.value,
      }),
      onUnauthorized: () => {
        void props.account.logout()
      },
      docKinds: () => liveDocKinds(),
    })

    await engine.bind({ existingVaultId: cv.vaultId })

    progress.value = 75
    stageText.value = '正在拉取云端笔记与附件…'
    const status = await engine.pushPull()
    if (status.status === 'error' || status.status === 'over-quota') {
      error.value = status.message || '同步失败'
      return
    }

    progress.value = 100
    stageText.value = '拉取完成，正在打开工作区…'
    const syncedOpened: OpenedVault = {
      ...opened,
      config: {
        ...opened.config,
        binding: {
          ...opened.config.binding,
          server: props.account.server.value,
          cloudVaultId: cv.vaultId,
          lastCursor: status.lastCursor,
        },
      },
    }
    emit('pulled', syncedOpened)
  } catch (err) {
    error.value = err instanceof Error ? err.message : '拉取云端库失败'
  } finally {
    pulling.value = false
  }
}

function badgeColorOf(cloudVaultId: string): string {
  return resolveCloudVaultColor(cloudVaultId, props.localCloudMap.get(cloudVaultId))
}

function badgeConfigOf(cloudVaultId: string): VaultBadgeConfig {
  const localRoot = props.localCloudMap.get(cloudVaultId)
  return localRoot ? resolveVaultBadge(localRoot) : { badgeType: 'auto' }
}

function onKeydown(event: KeyboardEvent) {
  if (!props.open) return
  if (event.key === 'Escape' && !pulling.value) {
    event.preventDefault()
    emit('close')
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onUnmounted(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="modal-root"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cloud-pull-title"
    >
      <button
        type="button"
        class="modal-backdrop"
        aria-label="关闭"
        :disabled="pulling"
        @click="!pulling && emit('close')"
      />
      <div class="modal-card cloud-dialog-card">
        <div class="cloud-dialog-head">
          <h2 id="cloud-pull-title">从云端同步库</h2>
          <div class="cloud-dialog-head-actions">
            <button
              v-if="account.loggedIn.value && !pulling"
              type="button"
              class="va-close"
              aria-label="刷新云端库列表"
              title="刷新云端库列表"
              :disabled="loading"
              @click="refreshList"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M20 12a8 8 0 1 1-2.34-5.66" />
                <path d="M20 4v5h-5" />
              </svg>
            </button>
            <button
              type="button"
              class="va-close"
              aria-label="关闭"
              :disabled="pulling"
              @click="emit('close')"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
            </button>
          </div>
        </div>

        <div class="cloud-dialog-body">
          <AccountPanel
            v-if="!account.loggedIn.value"
            :account="account"
            mode="account"
            subject="云同步"
          />

          <div v-else-if="pulling" class="cloud-progress" role="status">
            <div class="cloud-progress-head">
              <span>正在拉取「{{ selectedCloud?.name ?? '云端库' }}」</span>
              <span>{{ progress }}%</span>
            </div>
            <div class="cloud-progress-track">
              <div class="cloud-progress-fill" :style="{ width: `${progress}%` }" />
            </div>
            <div class="cloud-meta">{{ stageText }}</div>
            <div v-if="parentDir" class="cloud-meta">{{ parentDir }}</div>
          </div>

          <template v-else>
            <div v-if="loading" class="cloud-empty-box">正在加载云端库…</div>

            <div v-else-if="!cloudVaults.length" class="cloud-empty-box">
              云端还没有任何库，可以先在本地创建新库后绑定同步。
            </div>

            <div v-else>
              <span class="cloud-label">选择云端库（{{ cloudVaults.length }}）</span>
              <div class="cloud-list" role="radiogroup" aria-label="云端库列表">
                <div
                  v-for="cv in cloudVaults"
                  :key="cv.vaultId"
                  class="cloud-row"
                  :class="{
                    selected: cv.vaultId === selectedId,
                    'is-bound': localCloudMap.has(cv.vaultId),
                  }"
                  role="radio"
                  :aria-checked="cv.vaultId === selectedId"
                  tabindex="0"
                  @click="selectedId = cv.vaultId"
                  @keydown.enter.prevent="selectedId = cv.vaultId"
                  @keydown.space.prevent="selectedId = cv.vaultId"
                >
                  <span class="cloud-radio" aria-hidden="true" />
                  <VaultBadge
                    :name="cv.name"
                    :color="badgeColorOf(cv.vaultId)"
                    :badge="badgeConfigOf(cv.vaultId)"
                    size="md"
                  />
                  <span class="cloud-copy">
                    <div class="cloud-name">{{ cv.name }}</div>
                    <div class="cloud-meta">
                      {{ cv.empty ? '空云端库' : account.formatBytes(cv.usedBytes) }}
                    </div>
                  </span>
                  <button
                    v-if="localCloudMap.has(cv.vaultId)"
                    type="button"
                    class="cloud-open-btn"
                    @click.stop="emit('open-local', localCloudMap.get(cv.vaultId)!)"
                  >
                    本机已同步 · 打开
                  </button>
                  <span v-else-if="cv.empty" class="cloud-pill empty">空库</span>
                  <span v-else class="cloud-pill synced">可拉取</span>
                </div>
              </div>
            </div>

            <div v-if="selectedCloud && !selectedLocalPath && cloudVaults.length">
              <span class="cloud-label">本地保存位置</span>
              <div class="cloud-path-row">
                <div
                  class="cloud-path-box"
                  :class="{ 'is-placeholder': !parentDir }"
                  :title="parentDir || undefined"
                >
                  {{ parentDir || '点击右侧选择保存父目录' }}
                </div>
                <button type="button" class="ghost action-btn" @click="pickDirectory">
                  选择目录…
                </button>
              </div>
            </div>
          </template>

          <p v-if="error" class="field-error" role="alert">{{ error }}</p>
        </div>

        <div v-if="account.loggedIn.value" class="modal-actions">
          <button type="button" class="ghost action-btn" :disabled="pulling" @click="emit('close')">
            取消
          </button>
          <button
            v-if="pulling"
            type="button"
            class="primary action-btn"
            disabled
          >
            同步进行中…
          </button>
          <button
            v-else-if="selectedLocalPath"
            type="button"
            class="primary action-btn"
            @click="emit('open-local', selectedLocalPath)"
          >
            打开本地库
          </button>
          <button
            v-else
            type="button"
            class="primary action-btn"
            :disabled="loading || !selectedCloud"
            @click="startPull"
          >
            {{ parentDir ? '拉取并打开' : '选择目录并拉取' }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
