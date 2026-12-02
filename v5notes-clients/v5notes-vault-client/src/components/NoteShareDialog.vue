<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import type { useAccount } from '../account/useAccount'
import { openExternalUrl } from '../account/openExternal'
import {
  bytesToBase64,
  guessMimeType,
  scanMarkdownDependencies,
  type PublishAssetUploadPayload,
  type PublishHandle,
  type ShareExpiresIn,
  type VaultShareItem,
} from '../publish'
import { sha256Hex } from '../sync/hash'
import { vaultFs } from '../vault/vaultFs'

const props = defineProps<{
  open: boolean
  rootPath: string
  cloudVaultId?: string | null
  notePath: string
  noteTitle: string
  noteContent: string
  account: ReturnType<typeof useAccount>
  publish: PublishHandle
  inSite?: boolean
}>()

const emit = defineEmits<{
  close: []
  openLogin: []
  openSiteSettings: []
}>()

const busy = ref(false)
const error = ref('')
const copied = ref(false)
const passwordEnabled = ref(false)
const passwordInput = ref('')
const expiresIn = ref<ShareExpiresIn>('30d')
const includeAssets = ref(true)
const localContentHash = ref('')

const existingShare = computed<VaultShareItem | null>(() => {
  return props.publish.sharesByPath.value[props.notePath] ?? null
})

const scannedDeps = computed(() => scanMarkdownDependencies(props.notePath, props.noteContent))

const shareUrl = computed(() => {
  if (!existingShare.value) return ''
  return props.publish.resolvePublicUrl(existingShare.value.shareUrl)
})

const snapshotDirty = computed(() => {
  if (!existingShare.value || !localContentHash.value) return false
  return existingShare.value.contentHash !== localContentHash.value
})

async function syncLocalHash() {
  if (!props.open) return
  localContentHash.value = await sha256Hex(props.noteContent || '')
}

watch(
  () => [props.open, props.notePath, props.noteContent],
  () => {
    void syncLocalHash()
  },
  { immediate: true },
)

watch(
  () => [props.open, existingShare.value?.shareId],
  () => {
    if (!props.open) return
    error.value = ''
    copied.value = false
    passwordEnabled.value = Boolean(existingShare.value?.hasPassword)
    passwordInput.value = ''
  },
  { immediate: true },
)

async function collectAssets(): Promise<PublishAssetUploadPayload[]> {
  if (!includeAssets.value || scannedDeps.value.assetPaths.length === 0) return []
  const items: PublishAssetUploadPayload[] = []
  for (const relPath of scannedDeps.value.assetPaths) {
    try {
      const bytes = await vaultFs.readBytes(props.rootPath, relPath)
      const contentHash = await sha256Hex(bytes)
      items.push({
        relPath,
        contentHash,
        mimeType: guessMimeType(relPath),
        contentBase64: bytesToBase64(bytes),
      })
    } catch {
      // Skip missing local asset files so broken references do not block note sharing
    }
  }
  return items
}

async function createOrUpdateShare(forceSnapshotUpdate = false) {
  error.value = ''
  if (passwordEnabled.value && !existingShare.value?.hasPassword && !passwordInput.value.trim()) {
    error.value = '已勾选访问密码，请填写密码'
    return
  }
  busy.value = true
  try {
    const assets = await collectAssets()
    const passwordAction = passwordEnabled.value
      ? (passwordInput.value.trim() ? 'set' : 'keep')
      : (existingShare.value?.hasPassword ? 'clear' : 'keep')

    await props.publish.upsertShare(
      {
        vaultId: props.cloudVaultId || null,
        sourcePath: props.notePath,
        title: props.noteTitle || props.notePath,
        content: props.noteContent,
        passwordAction,
        password: passwordInput.value.trim() || undefined,
        expiresIn: expiresIn.value,
        assets: forceSnapshotUpdate || !existingShare.value ? assets : assets,
      },
      props.rootPath,
    )
    passwordInput.value = ''
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    busy.value = false
  }
}

async function applySettingsPatch() {
  if (!existingShare.value) return
  error.value = ''
  if (passwordEnabled.value && !existingShare.value.hasPassword && !passwordInput.value.trim()) {
    error.value = '请输入要设置的访问密码'
    return
  }
  busy.value = true
  try {
    const passwordAction = passwordEnabled.value
      ? (passwordInput.value.trim() ? 'set' : 'keep')
      : (existingShare.value.hasPassword ? 'clear' : 'keep')
    await props.publish.patchShare(existingShare.value.shareId, props.notePath, {
      passwordAction,
      password: passwordInput.value.trim() || undefined,
      expiresIn: expiresIn.value,
    })
    passwordInput.value = ''
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    busy.value = false
  }
}

async function toggleShare() {
  if (!existingShare.value) {
    await createOrUpdateShare(true)
    return
  }
  busy.value = true
  error.value = ''
  try {
    await props.publish.revokeShare(existingShare.value.shareId, props.notePath)
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    busy.value = false
  }
}

async function copyShareLink() {
  if (!shareUrl.value) return
  try {
    await navigator.clipboard.writeText(shareUrl.value)
    copied.value = true
    setTimeout(() => {
      copied.value = false
    }, 1800)
  } catch {
    error.value = '无法写入剪贴板，请手动复制链接'
  }
}

async function openShareInBrowser() {
  if (!shareUrl.value) return
  try {
    await openExternalUrl(shareUrl.value)
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  }
}

function onKeydown(event: KeyboardEvent) {
  if (!props.open || busy.value) return
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('close')
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onUnmounted(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div
    v-if="open"
    class="modal-root"
    role="dialog"
    aria-modal="true"
    aria-labelledby="share-dialog-title"
  >
    <button type="button" class="modal-backdrop" aria-label="关闭" :disabled="busy" @click="emit('close')" />
    <div class="modal-card cloud-dialog-card">
      <div class="cloud-dialog-head">
        <h2 id="share-dialog-title">分享「{{ noteTitle }}」</h2>
        <button type="button" class="ghost compact" :disabled="busy" aria-label="关闭" @click="emit('close')">关闭</button>
      </div>

      <div class="cloud-dialog-body">
        <div v-if="!account.loggedIn.value" class="pub-auth-box">
          <strong>登录后生成单篇分享链接</strong>
          <p class="pub-muted-note">纯本地库无需开启整库云同步，登录即可为当前笔记创建只读分享快照。</p>
          <div>
            <button type="button" class="primary" @click="emit('openLogin')">去登录</button>
          </div>
        </div>

        <template v-else>
          <div class="pub-switch-row">
            <div>
              <strong>单篇公开链接</strong>
              <p class="pub-muted-note">
                {{
                  existingShare
                    ? `快照更新于 ${new Date(existingShare.lastSyncedAt).toLocaleString()} · 累计阅读 ${existingShare.viewCount ?? 0} 次`
                    : '开启后仅分享当前笔记快照，不影响库内其他文件'
                }}
              </p>
            </div>
            <button
              type="button"
              class="pub-switch-btn"
              :class="{ on: Boolean(existingShare) }"
              role="switch"
              :aria-checked="Boolean(existingShare)"
              aria-label="开启单篇分享"
              :disabled="busy"
              @click="toggleShare"
            />
          </div>

          <template v-if="existingShare">
            <div>
              <label class="cloud-label" for="share-url-readonly">分享链接</label>
              <div class="pub-link-row">
                <input id="share-url-readonly" type="text" readonly :value="shareUrl" />
                <button type="button" class="ghost" :disabled="busy" @click="copyShareLink">
                  {{ copied ? '已复制' : '复制' }}
                </button>
                <button type="button" class="primary" :disabled="busy" @click="openShareInBrowser">打开</button>
              </div>
            </div>

            <div v-if="snapshotDirty" class="pub-dirty-banner">
              <span>本地正文已修改，外网仍显示旧快照</span>
              <button type="button" class="primary compact" :disabled="busy" @click="createOrUpdateShare(true)">
                更新快照
              </button>
            </div>

            <div class="pub-grid-two">
              <div>
                <span class="cloud-label">有效期</span>
                <div class="pub-seg" role="group" aria-label="分享有效期">
                  <button
                    v-for="opt in ([
                      { id: '7d', label: '7 天' },
                      { id: '30d', label: '30 天' },
                      { id: 'never', label: '永久' },
                    ] as const)"
                    :key="opt.id"
                    type="button"
                    :class="{ active: expiresIn === opt.id }"
                    :disabled="busy"
                    @click="expiresIn = opt.id"
                  >
                    {{ opt.label }}
                  </button>
                </div>
              </div>

              <div>
                <span class="cloud-label">访问密码</span>
                <div class="pub-pwd-inline">
                  <label class="pub-check-inline">
                    <input v-model="passwordEnabled" type="checkbox" :disabled="busy">
                    <span>密码</span>
                  </label>
                  <input
                    v-if="passwordEnabled"
                    v-model="passwordInput"
                    type="password"
                    autocomplete="new-password"
                    :placeholder="existingShare.hasPassword ? '留空保持原密码' : '设置访问密码'"
                    :disabled="busy"
                  >
                  <span v-else class="pub-muted-note">持有链接即可查看</span>
                </div>
              </div>
            </div>

            <label v-if="scannedDeps.assetPaths.length > 0" class="pub-switch-row">
              <span>包含本文引用的 {{ scannedDeps.assetPaths.length }} 个本地附件</span>
              <input v-model="includeAssets" type="checkbox" :disabled="busy">
            </label>
          </template>

          <div v-if="inSite" class="pub-switch-row">
            <span>本文已纳入当前库的公开站点</span>
            <button type="button" class="ghost compact" @click="emit('openSiteSettings')">查看站点</button>
          </div>

          <p v-if="error" class="pub-error" role="alert">{{ error }}</p>
        </template>
      </div>

      <div class="modal-actions">
        <button
          v-if="account.loggedIn.value && existingShare"
          type="button"
          class="danger"
          style="margin-right:auto;"
          :disabled="busy"
          @click="toggleShare"
        >
          撤销链接
        </button>
        <button
          v-if="account.loggedIn.value && existingShare"
          type="button"
          class="primary"
          :disabled="busy"
          @click="applySettingsPatch"
        >
          应用权限设置
        </button>
        <button type="button" class="ghost" :disabled="busy" @click="emit('close')">完成</button>
      </div>
    </div>
  </div>
</template>
