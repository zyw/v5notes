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
  vaultName?: string | null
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
  openShareManager: []
}>()

const busy = ref(false)
const refreshing = ref(false)
const error = ref('')
const notice = ref('')
const copied = ref(false)
const passwordEnabled = ref(false)
const passwordInput = ref('')
const showPassword = ref(false)
const expiresIn = ref<ShareExpiresIn>('30d')
const includeAssets = ref(true)
const localContentHash = ref('')

let copiedTimer: ReturnType<typeof setTimeout> | null = null
let noticeTimer: ReturnType<typeof setTimeout> | null = null

const existingShare = computed<VaultShareItem | null>(() => {
  return props.publish.sharesByPath.value[props.notePath] ?? null
})

const publishBanned = computed(() => Boolean(props.publish.features.value.publishBanned))
const publishBanReason = computed(() => props.publish.features.value.publishBanReason || '你的发布与分享权限已被管理员禁用')

const scannedDeps = computed(() => scanMarkdownDependencies(props.notePath, props.noteContent))

const shareUrl = computed(() => {
  if (!existingShare.value) return ''
  return props.publish.resolvePublicUrl(existingShare.value.shareUrl)
})

const snapshotDirty = computed(() => {
  if (!existingShare.value || !localContentHash.value) return false
  return existingShare.value.contentHash !== localContentHash.value
})

const syncedAtText = computed(() => {
  if (!existingShare.value?.lastSyncedAt) return ''
  return new Date(existingShare.value.lastSyncedAt).toLocaleString()
})

const expiresHint = computed(() => {
  if (!existingShare.value) return ''
  if (!existingShare.value.expiresAt) return '永久有效'
  const date = new Date(existingShare.value.expiresAt)
  if (Number.isNaN(date.getTime())) return ''
  return `有效期至 ${date.toLocaleDateString()}`
})

function inferExpiresIn(share: VaultShareItem | null): ShareExpiresIn {
  if (!share) return '30d'
  if (!share.expiresAt) return 'never'
  const expiresMs = new Date(share.expiresAt).getTime()
  const baseMs = new Date(share.lastSyncedAt || Date.now()).getTime()
  if (Number.isNaN(expiresMs) || Number.isNaN(baseMs)) return '30d'
  const diffDays = (expiresMs - baseMs) / (1000 * 60 * 60 * 24)
  return diffDays <= 10 ? '7d' : '30d'
}

function flashNotice(message: string) {
  notice.value = message
  if (noticeTimer) clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => {
    notice.value = ''
  }, 2400)
}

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

async function refreshShareStatus() {
  if (!props.open || !props.account.loggedIn.value || !props.rootPath || refreshing.value) return
  refreshing.value = true
  try {
    if (!props.publish.featuresProbed.value) {
      await props.publish.probeFeatures()
    }
    await props.publish.refreshVaultState(props.rootPath, props.cloudVaultId || null)
  } catch {
    // Keep existing cached state if network refresh fails
  } finally {
    refreshing.value = false
  }
}

watch(
  () => props.open,
  (open) => {
    if (!open) return
    void refreshShareStatus()
  },
  { immediate: true },
)

watch(
  () => [props.open, existingShare.value?.shareId],
  () => {
    if (!props.open) return
    error.value = ''
    notice.value = ''
    copied.value = false
    showPassword.value = false
    passwordEnabled.value = Boolean(existingShare.value?.hasPassword)
    passwordInput.value = ''
    expiresIn.value = inferExpiresIn(existingShare.value)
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
    error.value = '已开启访问密码，请填写密码'
    return
  }
  const wasExisting = Boolean(existingShare.value)
  busy.value = true
  try {
    const assets = await collectAssets()
    const passwordAction = passwordEnabled.value
      ? (passwordInput.value.trim() ? 'set' : 'keep')
      : (existingShare.value?.hasPassword ? 'clear' : 'keep')

    const saved = await props.publish.upsertShare(
      {
        vaultId: props.cloudVaultId || null,
        vaultName: props.vaultName || null,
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
    showPassword.value = false
    if (saved.reviewStatus === 'pending') {
      flashNotice('已提交，等待管理员审批通过后即可公开访问')
    } else {
      flashNotice(wasExisting ? '分享快照已更新' : '已生成单篇公开链接')
    }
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
    showPassword.value = false
    flashNotice('权限设置已保存')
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
    flashNotice('已撤销公开链接')
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    busy.value = false
  }
}

function togglePasswordEnabled() {
  if (busy.value) return
  passwordEnabled.value = !passwordEnabled.value
  if (!passwordEnabled.value) {
    passwordInput.value = ''
    showPassword.value = false
  }
}

async function copyShareLink() {
  if (!shareUrl.value) return
  try {
    await navigator.clipboard.writeText(shareUrl.value)
    copied.value = true
    if (copiedTimer) clearTimeout(copiedTimer)
    copiedTimer = setTimeout(() => {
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

function selectShareInput(event: FocusEvent) {
  const input = event.target as HTMLInputElement | null
  input?.select()
}

function onKeydown(event: KeyboardEvent) {
  if (!props.open || busy.value) return
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('close')
  }
}

function onWindowFocus() {
  if (props.open && !busy.value) {
    void refreshShareStatus()
  }
}

function onVisibilityChange() {
  if (document.visibilityState === 'visible' && props.open && !busy.value) {
    void refreshShareStatus()
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('focus', onWindowFocus)
  document.addEventListener('visibilitychange', onVisibilityChange)
})
onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('focus', onWindowFocus)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  if (copiedTimer) clearTimeout(copiedTimer)
  if (noticeTimer) clearTimeout(noticeTimer)
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="modal-root share-modal-root"
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-dialog-title"
    >
      <button type="button" class="modal-backdrop" aria-label="关闭" :disabled="busy" @click="emit('close')" />
      <div class="modal-card share-dialog-card">
        <header class="share-head">
          <div class="share-head-lead">
            <span class="share-head-ico" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <circle cx="18" cy="5" r="2.75" />
                <circle cx="6" cy="12" r="2.75" />
                <circle cx="18" cy="19" r="2.75" />
                <path d="M8.5 10.7 15.5 6.3M8.5 13.3l7 4.4" />
              </svg>
            </span>
            <div class="share-head-copy">
              <h2 id="share-dialog-title" :title="noteTitle">分享「{{ noteTitle }}」</h2>
              <span class="share-head-sub">单篇只读快照 · 仅共享当前笔记</span>
            </div>
          </div>
          <button type="button" class="share-close" :disabled="busy" aria-label="关闭" @click="emit('close')">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
          </button>
        </header>

        <div class="share-body">
          <div v-if="!account.loggedIn.value" class="share-auth-card">
            <span class="share-auth-ico" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <rect x="4" y="11" width="16" height="10" rx="2.5" />
                <path d="M8 11V7.5a4 4 0 0 1 8 0V11" />
              </svg>
            </span>
            <div class="share-auth-copy">
              <strong>登录后生成单篇分享链接</strong>
              <p>纯本地库无需开启整库云同步，登录即可为当前笔记创建只读分享快照。</p>
            </div>
            <button type="button" class="share-btn share-btn--primary" @click="emit('openLogin')">
              去登录
            </button>
          </div>

          <template v-else>
            <p v-if="publishBanned" class="share-feedback share-feedback--err" role="alert">
              <span>{{ publishBanReason }}</span>
            </p>

            <!-- 主开关状态卡 -->
            <section class="share-hero-card" :class="{ 'is-live': Boolean(existingShare) }">
              <div class="share-hero-main">
                <div class="share-hero-title-row">
                  <strong>单篇公开链接</strong>
                  <span
                    class="share-status-pill"
                    :class="{
                      'is-live': Boolean(existingShare) && existingShare?.reviewStatus !== 'pending' && existingShare?.reviewStatus !== 'rejected',
                      'is-pending': existingShare?.reviewStatus === 'pending',
                      'is-rejected': existingShare?.reviewStatus === 'rejected',
                    }"
                  >
                    <i aria-hidden="true" />
                    {{
                      !existingShare
                        ? '未开启'
                        : existingShare.reviewStatus === 'pending'
                          ? '待审批'
                          : existingShare.reviewStatus === 'rejected'
                            ? '已驳回'
                            : '已公开'
                    }}
                  </span>
                </div>
                <div v-if="existingShare" class="share-hero-meta">
                  <span class="share-meta-item">
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <circle cx="8" cy="8" r="5.8" />
                      <path d="M8 4.8V8l2.2 1.4" />
                    </svg>
                    快照更新于 {{ syncedAtText }}
                  </span>
                  <span class="share-meta-sep" aria-hidden="true">·</span>
                  <span class="share-meta-item">
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M1.8 8s2.4-4.2 6.2-4.2S14.2 8 14.2 8s-2.4 4.2-6.2 4.2S1.8 8 1.8 8Z" />
                      <circle cx="8" cy="8" r="1.7" />
                    </svg>
                    累计阅读 {{ existingShare.viewCount ?? 0 }} 次
                  </span>
                </div>
                <p v-else class="share-hero-desc">
                  开启后仅分享当前笔记快照，不影响库内其他文件
                </p>
              </div>
              <button
                type="button"
                class="share-switch"
                :class="{ on: Boolean(existingShare) }"
                role="switch"
                :aria-checked="Boolean(existingShare)"
                aria-label="开启单篇分享"
                :disabled="busy || (!existingShare && publishBanned)"
                @click="toggleShare"
              >
                <span />
              </button>
            </section>

            <template v-if="existingShare">
              <!-- 分享链接操作条 -->
              <section class="share-section">
                <div class="share-section-head">
                  <label class="share-label" for="share-url-readonly">分享链接</label>
                  <span v-if="expiresHint" class="share-hint-chip">{{ expiresHint }}</span>
                </div>
                <div class="share-url-row">
                  <div class="share-url-input-wrap">
                    <svg class="share-url-ico" viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M6.8 9.2 9.2 6.8M5.4 7.4l-1.5 1.5a2.4 2.4 0 1 0 3.4 3.4l1.5-1.5M10.6 8.6l1.5-1.5a2.4 2.4 0 1 0-3.4-3.4L7.2 5.2" />
                    </svg>
                    <input
                      id="share-url-readonly"
                      type="text"
                      readonly
                      :value="shareUrl"
                      @focus="selectShareInput"
                    />
                  </div>
                  <button
                    type="button"
                    class="share-btn share-btn--ghost"
                    :class="{ 'is-copied': copied }"
                    :disabled="busy"
                    @click="copyShareLink"
                  >
                    <svg v-if="copied" viewBox="0 0 16 16" aria-hidden="true"><path d="m3.5 8.4 3 3 6-6.4" /></svg>
                    <svg v-else viewBox="0 0 16 16" aria-hidden="true">
                      <rect x="5.5" y="5.5" width="7.5" height="7.5" rx="1.5" />
                      <path d="M3.5 10.5H3a1.2 1.2 0 0 1-1.2-1.2V3A1.2 1.2 0 0 1 3 1.8h6.3A1.2 1.2 0 0 1 10.5 3v.5" />
                    </svg>
                    <span>{{ copied ? '已复制' : '复制' }}</span>
                  </button>
                  <button
                    type="button"
                    class="share-btn share-btn--primary"
                    :disabled="busy"
                    @click="openShareInBrowser"
                  >
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M9.5 2.5h4v4M13.5 2.5 7.5 8.5M12 9.2v3.1a1.2 1.2 0 0 1-1.2 1.2H3.7a1.2 1.2 0 0 1-1.2-1.2V5.2A1.2 1.2 0 0 1 3.7 4h3.1" />
                    </svg>
                    <span>打开</span>
                  </button>
                </div>
              </section>

              <!-- 审批状态提示条 -->
              <div v-if="existingShare.reviewStatus === 'pending'" class="share-dirty-banner">
                <div class="share-dirty-copy">
                  <span>等待管理员审批通过后即可公开访问</span>
                </div>
                <button
                  type="button"
                  class="share-btn share-btn--ghost share-btn--sm"
                  :disabled="busy || refreshing"
                  @click="refreshShareStatus"
                >
                  {{ refreshing ? '刷新中…' : '刷新状态' }}
                </button>
              </div>
              <div v-else-if="existingShare.reviewStatus === 'rejected'" class="share-feedback share-feedback--err" role="alert">
                <span>审批未通过{{ existingShare.reviewRemark ? `：${existingShare.reviewRemark}` : '' }}</span>
              </div>

              <!-- 内容变更提示条 -->
              <div v-if="snapshotDirty" class="share-dirty-banner">
                <div class="share-dirty-copy">
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M8 2.4 14 13H2L8 2.4Z" />
                    <path d="M8 6.4v3M8 11.2h.01" />
                  </svg>
                  <span>本地正文已修改，外网仍显示旧快照</span>
                </div>
                <button
                  type="button"
                  class="share-btn share-btn--amber"
                  :disabled="busy || publishBanned"
                  @click="createOrUpdateShare(true)"
                >
                  更新快照
                </button>
              </div>

              <!-- 权限与安全设置卡片 -->
              <section class="share-settings-card" aria-label="权限设置">
                <div class="share-setting-row">
                  <div class="share-setting-copy">
                    <strong>有效期</strong>
                    <span>链接过期后外部将无法访问</span>
                  </div>
                  <div class="share-seg" role="group" aria-label="分享有效期">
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

                <div class="share-setting-row share-setting-row--col">
                  <div class="share-setting-top">
                    <div class="share-setting-copy">
                      <strong>访问密码</strong>
                      <span>
                        {{
                          passwordEnabled
                            ? (existingShare.hasPassword ? '已启用密码保护，留空则保持原密码' : '访问者需输入密码后才能查看')
                            : '持有链接即可直接查看'
                        }}
                      </span>
                    </div>
                    <button
                      type="button"
                      class="share-switch share-switch--sm"
                      :class="{ on: passwordEnabled }"
                      role="switch"
                      :aria-checked="passwordEnabled"
                      aria-label="启用访问密码"
                      :disabled="busy"
                      @click="togglePasswordEnabled"
                    >
                      <span />
                    </button>
                  </div>

                  <div v-if="passwordEnabled" class="share-pwd-field">
                    <input
                      v-model="passwordInput"
                      :type="showPassword ? 'text' : 'password'"
                      autocomplete="new-password"
                      :placeholder="existingShare.hasPassword ? '输入新密码（留空保持原密码）' : '设置访问密码'"
                      :disabled="busy"
                    />
                    <button
                      type="button"
                      class="share-pwd-eye"
                      :aria-label="showPassword ? '隐藏密码' : '显示密码'"
                      :title="showPassword ? '隐藏密码' : '显示密码'"
                      @click="showPassword = !showPassword"
                    >
                      <svg v-if="showPassword" viewBox="0 0 16 16" aria-hidden="true">
                        <path d="M2 8s2.2-4 6-4 6 4 6 4-2.2 4-6 4-6-4-6-4Z" />
                        <circle cx="8" cy="8" r="1.6" />
                      </svg>
                      <svg v-else viewBox="0 0 16 16" aria-hidden="true">
                        <path d="M2.2 2.2 13.8 13.8M6.6 6.7a1.7 1.7 0 0 0 2.7 2.1M4.3 4.8C2.9 5.9 2 8 2 8s2.2 4 6 4c1.3 0 2.4-.4 3.4-1.1M7 4.1c.3 0 .7-.1 1-.1 3.8 0 6 4 6 4a11 11 0 0 1-1.6 2.1" />
                      </svg>
                    </button>
                  </div>
                </div>

                <div v-if="scannedDeps.assetPaths.length > 0" class="share-setting-row">
                  <div class="share-setting-copy">
                    <strong>本地附件</strong>
                    <span>包含本文引用的 {{ scannedDeps.assetPaths.length }} 个本地附件</span>
                  </div>
                  <button
                    type="button"
                    class="share-switch share-switch--sm"
                    :class="{ on: includeAssets }"
                    role="switch"
                    :aria-checked="includeAssets"
                    aria-label="包含本地附件"
                    :disabled="busy"
                    @click="includeAssets = !includeAssets"
                  >
                    <span />
                  </button>
                </div>
              </section>
            </template>

            <!-- 站点联动提示 -->
            <div v-if="inSite" class="share-site-row">
              <div class="share-site-copy">
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <circle cx="8" cy="8" r="5.8" />
                  <path d="M2.5 8h11M8 2.2c1.6 1.6 2.3 3.7 2.3 5.8S9.6 12.2 8 13.8M8 2.2C6.4 3.8 5.7 5.9 5.7 8s.7 4.2 2.3 5.8" />
                </svg>
                <span>本文已纳入当前库的公开站点</span>
              </div>
              <button type="button" class="share-btn share-btn--ghost share-btn--sm" @click="emit('openSiteSettings')">
                查看站点
              </button>
            </div>

            <p v-if="notice" class="share-feedback share-feedback--ok" role="status">
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3.5 8.4 3 3 6-6.4" /></svg>
              <span>{{ notice }}</span>
            </p>
            <p v-if="error" class="share-feedback share-feedback--err" role="alert">
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <circle cx="8" cy="8" r="5.8" />
                <path d="M8 5v3.5M8 10.8h.01" />
              </svg>
              <span>{{ error }}</span>
            </p>
          </template>
        </div>

        <footer class="share-foot">
          <div class="share-foot-left">
            <button
              v-if="account.loggedIn.value && existingShare"
              type="button"
              class="share-btn share-btn--danger-ghost"
              :disabled="busy"
              @click="toggleShare"
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M3 4.5h10M6.2 4.5V3.2h3.6v1.3M4.4 4.5l.6 8a1 1 0 0 0 1 .9h4a1 1 0 0 0 1-.9l.6-8" />
              </svg>
              <span>撤销链接</span>
            </button>
            <button
              v-if="account.loggedIn.value"
              type="button"
              class="share-btn share-btn--link"
              :disabled="busy"
              @click="emit('openShareManager')"
            >
              <span>管理全部链接</span>
            </button>
          </div>
          <div class="share-foot-right">
            <button
              v-if="account.loggedIn.value && existingShare"
              type="button"
              class="share-btn share-btn--primary"
              :disabled="busy"
              @click="applySettingsPatch"
            >
              {{ busy ? '保存中…' : '保存设置' }}
            </button>
            <button type="button" class="share-btn share-btn--ghost" :disabled="busy" @click="emit('close')">
              完成
            </button>
          </div>
        </footer>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.share-modal-root {
  font-family: var(--font-ui);
}

.share-dialog-card {
  width: min(520px, 100%);
  padding: 0;
  border-radius: 16px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  background: var(--panel);
  border: 1px solid color-mix(in srgb, var(--line) 92%, transparent);
  box-shadow:
    0 24px 64px rgba(24, 34, 28, 0.22),
    0 2px 10px rgba(24, 34, 28, 0.08);
}

:root[data-color-mode='dark'] .share-dialog-card {
  box-shadow:
    0 28px 72px rgba(0, 0, 0, 0.55),
    0 2px 10px rgba(0, 0, 0, 0.35);
}

/* Header */
.share-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 18px 20px 14px;
  border-bottom: 1px solid color-mix(in srgb, var(--line) 68%, transparent);
  background: linear-gradient(
    180deg,
    color-mix(in srgb, var(--surface) 45%, var(--panel)) 0%,
    var(--panel) 100%
  );
}

.share-head-lead {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
  flex: 1;
}

.share-head-ico {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  flex: 0 0 34px;
  display: grid;
  place-items: center;
  background: color-mix(in srgb, var(--accent) 12%, var(--panel));
  border: 1px solid color-mix(in srgb, var(--accent) 24%, var(--line));
  color: var(--accent);
}

.share-head-ico svg {
  width: 17px;
  height: 17px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.75;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.share-head-copy {
  min-width: 0;
  display: grid;
  gap: 2px;
}

.share-head-copy h2 {
  margin: 0;
  font-family: var(--font-display);
  font-size: 1.06rem;
  font-weight: 700;
  line-height: 1.3;
  letter-spacing: -0.015em;
  color: var(--ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.share-head-sub {
  font-size: 0.72rem;
  color: var(--muted);
  line-height: 1.2;
}

.share-close {
  width: 30px;
  height: 30px;
  border-radius: 8px;
  flex: 0 0 30px;
  display: grid;
  place-items: center;
  color: var(--muted);
  transition: background 0.14s ease, color 0.14s ease;
}

.share-close:hover:not(:disabled) {
  background: color-mix(in srgb, var(--ink) 7%, transparent);
  color: var(--ink);
}

.share-close:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--accent) 55%, transparent);
  outline-offset: 1px;
}

.share-close svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.85;
  stroke-linecap: round;
}

/* Body */
.share-body {
  padding: 16px 20px 18px;
  display: grid;
  gap: 14px;
  max-height: min(68vh, 540px);
  overflow-y: auto;
}

/* Auth card */
.share-auth-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 10px;
  padding: 24px 18px;
  border-radius: 12px;
  border: 1px dashed color-mix(in srgb, var(--line) 95%, transparent);
  background: var(--bg);
}

.share-auth-ico {
  width: 42px;
  height: 42px;
  border-radius: 12px;
  display: grid;
  place-items: center;
  background: color-mix(in srgb, var(--accent) 12%, var(--panel));
  color: var(--accent);
}

.share-auth-ico svg {
  width: 20px;
  height: 20px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.share-auth-copy {
  display: grid;
  gap: 4px;
  max-width: 340px;
}

.share-auth-copy strong {
  font-size: 0.9rem;
  font-weight: 650;
  color: var(--ink);
}

.share-auth-copy p {
  margin: 0;
  font-size: 0.78rem;
  line-height: 1.55;
  color: var(--muted);
}

/* Hero Switch Card */
.share-hero-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 13px 15px;
  border-radius: 12px;
  border: 1px solid var(--line);
  background: var(--bg);
  transition: border-color 0.16s ease, background 0.16s ease;
}

.share-hero-card.is-live {
  border-color: color-mix(in srgb, var(--accent) 34%, var(--line));
  background: color-mix(in srgb, var(--accent) 5%, var(--bg));
}

.share-hero-main {
  min-width: 0;
  display: grid;
  gap: 4px;
}

.share-hero-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.share-hero-title-row strong {
  font-size: 0.88rem;
  font-weight: 650;
  color: var(--ink);
}

.share-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 0.68rem;
  font-weight: 600;
  background: color-mix(in srgb, var(--ink) 7%, transparent);
  color: var(--muted);
}

.share-status-pill i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
  opacity: 0.65;
}

.share-status-pill.is-live {
  background: color-mix(in srgb, var(--accent) 14%, var(--panel));
  color: var(--accent);
}

.share-status-pill.is-pending {
  background: color-mix(in srgb, #b8732a 14%, var(--panel));
  color: #b8732a;
}

.share-status-pill.is-rejected {
  background: var(--danger-bg);
  color: var(--danger);
}

.share-status-pill.is-live i,
.share-status-pill.is-pending i,
.share-status-pill.is-rejected i {
  opacity: 1;
}

.share-hero-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 0.75rem;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}

.share-meta-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.share-meta-item svg {
  width: 12.5px;
  height: 12.5px;
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
  opacity: 0.8;
}

.share-meta-sep {
  opacity: 0.55;
}

.share-hero-desc {
  margin: 0;
  font-size: 0.76rem;
  color: var(--muted);
  line-height: 1.45;
}

/* Switch */
.share-switch {
  position: relative;
  width: 40px;
  height: 22px;
  flex: 0 0 40px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--muted) 36%, var(--line));
  box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.12);
  transition: background 0.16s ease;
}

.share-switch span {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: #fffefa;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.2);
  transition: transform 0.18s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.share-switch.on {
  background: var(--accent);
}

.share-switch.on span {
  transform: translateX(18px);
}

.share-switch--sm {
  width: 34px;
  height: 19px;
  flex-basis: 34px;
}

.share-switch--sm span {
  width: 15px;
  height: 15px;
}

.share-switch--sm.on span {
  transform: translateX(15px);
}

.share-switch:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--accent) 55%, transparent);
  outline-offset: 2px;
}

/* Share URL Section */
.share-section {
  display: grid;
  gap: 7px;
}

.share-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.share-label {
  font-size: 0.78rem;
  font-weight: 650;
  color: var(--ink);
}

.share-hint-chip {
  font-size: 0.7rem;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}

.share-url-row {
  display: flex;
  align-items: center;
  gap: 7px;
}

.share-url-input-wrap {
  flex: 1;
  min-width: 0;
  height: 36px;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 0 10px;
  border-radius: 9px;
  border: 1px solid var(--line);
  background: var(--bg);
  transition: border-color 0.14s ease, box-shadow 0.14s ease;
}

.share-url-input-wrap:focus-within {
  border-color: color-mix(in srgb, var(--accent) 60%, var(--line));
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 12%, transparent);
}

.share-url-ico {
  width: 14px;
  height: 14px;
  flex: none;
  fill: none;
  stroke: var(--muted);
  stroke-width: 1.65;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.share-url-input-wrap input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--ink);
  font-family: var(--font-mono);
  font-size: 0.76rem;
}

/* Dirty banner */
.share-dirty-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid color-mix(in srgb, #b8732a 40%, var(--line));
  background: color-mix(in srgb, #b8732a 9%, var(--panel));
  font-size: 0.78rem;
  color: var(--ink);
}

.share-dirty-copy {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.share-dirty-copy svg {
  width: 15px;
  height: 15px;
  flex: none;
  fill: none;
  stroke: #b8732a;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
}

/* Settings Card */
.share-settings-card {
  border-radius: 12px;
  border: 1px solid var(--line);
  background: var(--bg);
  overflow: hidden;
}

.share-setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 12px 14px;
}

.share-setting-row + .share-setting-row {
  border-top: 1px solid color-mix(in srgb, var(--line) 72%, transparent);
}

.share-setting-row--col {
  flex-direction: column;
  align-items: stretch;
  gap: 10px;
}

.share-setting-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
}

.share-setting-copy {
  min-width: 0;
  display: grid;
  gap: 2px;
}

.share-setting-copy strong {
  font-size: 0.82rem;
  font-weight: 600;
  color: var(--ink);
}

.share-setting-copy span {
  font-size: 0.73rem;
  color: var(--muted);
  line-height: 1.4;
}

/* Segmented Control */
.share-seg {
  display: inline-grid;
  grid-template-columns: repeat(3, minmax(52px, 1fr));
  padding: 3px;
  border-radius: 9px;
  border: 1px solid color-mix(in srgb, var(--line) 85%, transparent);
  background: color-mix(in srgb, var(--surface) 65%, var(--bg));
  flex: none;
}

.share-seg button {
  height: 27px;
  padding: 0 10px;
  border-radius: 6px;
  font-size: 0.75rem;
  font-weight: 550;
  color: var(--muted);
  white-space: nowrap;
  transition: background 0.14s ease, color 0.14s ease, box-shadow 0.14s ease;
}

.share-seg button:hover:not(.active):not(:disabled) {
  color: var(--ink);
}

.share-seg button.active {
  background: var(--panel);
  color: var(--ink);
  font-weight: 650;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.09);
}

/* Password Field */
.share-pwd-field {
  position: relative;
  display: flex;
  align-items: center;
}

.share-pwd-field input {
  width: 100%;
  height: 36px;
  padding: 0 36px 0 11px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--panel);
  color: var(--ink);
  font-family: var(--font-ui);
  font-size: 0.8rem;
  outline: none;
  transition: border-color 0.14s ease, box-shadow 0.14s ease;
}

.share-pwd-field input:focus {
  border-color: color-mix(in srgb, var(--accent) 60%, var(--line));
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 12%, transparent);
}

.share-pwd-eye {
  position: absolute;
  right: 5px;
  width: 26px;
  height: 26px;
  border-radius: 6px;
  display: grid;
  place-items: center;
  color: var(--muted);
}

.share-pwd-eye:hover {
  background: color-mix(in srgb, var(--ink) 6%, transparent);
  color: var(--ink);
}

.share-pwd-eye svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.65;
  stroke-linecap: round;
  stroke-linejoin: round;
}

/* Site notice row */
.share-site-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 13px;
  border-radius: 10px;
  border: 1px solid color-mix(in srgb, var(--accent) 24%, var(--line));
  background: color-mix(in srgb, var(--accent) 6%, var(--panel));
  font-size: 0.78rem;
  color: var(--ink);
}

.share-site-copy {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.share-site-copy svg {
  width: 15px;
  height: 15px;
  flex: none;
  fill: none;
  stroke: var(--accent);
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}

/* Feedback banners */
.share-feedback {
  margin: 0;
  padding: 8px 11px;
  border-radius: 9px;
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 0.78rem;
  line-height: 1.4;
}

.share-feedback svg {
  width: 14px;
  height: 14px;
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.share-feedback--ok {
  background: color-mix(in srgb, var(--accent) 11%, var(--panel));
  border: 1px solid color-mix(in srgb, var(--accent) 28%, var(--line));
  color: var(--accent);
}

.share-feedback--err {
  background: var(--danger-bg);
  border: 1px solid color-mix(in srgb, var(--danger) 35%, var(--line));
  color: var(--danger);
}

/* Buttons */
.share-btn {
  height: 36px;
  padding: 0 13px;
  border-radius: 9px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-family: var(--font-ui);
  font-size: 0.78rem;
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
  flex: none;
  transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease, box-shadow 0.14s ease;
}

.share-btn svg {
  width: 13.5px;
  height: 13.5px;
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.75;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.share-btn:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--accent) 55%, transparent);
  outline-offset: 2px;
}

.share-btn--sm {
  height: 28px;
  padding: 0 10px;
  border-radius: 7px;
  font-size: 0.74rem;
}

.share-btn--primary {
  background: var(--accent);
  border: 1px solid var(--accent);
  color: #fffefa;
  box-shadow: 0 1px 2px rgba(24, 34, 28, 0.14);
}

.share-btn--primary:hover:not(:disabled) {
  background: var(--accent-hover);
  border-color: var(--accent-hover);
  box-shadow: 0 2px 6px rgba(24, 34, 28, 0.18);
}

:root[data-color-mode='dark'] .share-btn--primary {
  color: #10231b;
}

.share-btn--ghost {
  background: var(--panel);
  border: 1px solid var(--line);
  color: var(--ink);
}

.share-btn--ghost:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--accent) 42%, var(--line));
  background: color-mix(in srgb, var(--ink) 4%, var(--panel));
}

.share-btn--ghost.is-copied {
  border-color: color-mix(in srgb, var(--accent) 48%, var(--line));
  background: color-mix(in srgb, var(--accent) 10%, var(--panel));
  color: var(--accent);
}

.share-btn--amber {
  height: 30px;
  padding: 0 11px;
  border-radius: 8px;
  font-size: 0.74rem;
  background: #b8732a;
  border: 1px solid #b8732a;
  color: #fffefa;
}

.share-btn--amber:hover:not(:disabled) {
  filter: brightness(0.92);
}

.share-btn--danger-ghost {
  height: 32px;
  padding: 0 10px;
  border-radius: 8px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--danger);
  font-size: 0.76rem;
}

.share-btn--danger-ghost:hover:not(:disabled) {
  background: var(--danger-bg);
  border-color: color-mix(in srgb, var(--danger) 32%, var(--line));
}

/* Footer */
.share-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 20px 15px;
  border-top: 1px solid color-mix(in srgb, var(--line) 68%, transparent);
  background: color-mix(in srgb, var(--surface) 30%, var(--panel));
}

.share-foot-left {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.share-btn--link {
  height: 32px;
  padding: 0 8px;
  border-radius: 8px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--muted);
  font-size: 0.76rem;
}

.share-btn--link:hover:not(:disabled) {
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 8%, transparent);
}

.share-foot-right {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 8px;
}

.share-foot-right .share-btn {
  height: 32px;
  padding: 0 14px;
  border-radius: 999px;
  font-size: 0.76rem;
}

@media (max-width: 520px) {
  .share-url-row {
    flex-wrap: wrap;
  }
  .share-url-input-wrap {
    flex: 1 0 100%;
  }
  .share-setting-row:not(.share-setting-row--col) {
    flex-direction: column;
    align-items: flex-start;
  }
  .share-seg {
    width: 100%;
  }
}
</style>
