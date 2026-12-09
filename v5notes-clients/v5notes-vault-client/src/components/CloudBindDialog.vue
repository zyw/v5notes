<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { resolveCloudVaultColor } from '../appearance/vaultColors'
import { bootstrapModeLabel, planBootstrap, type VaultSpaceSummary } from '../sync'
import VaultBadge from './VaultBadge.vue'

type BindConfirmPayload =
  | { mode: 'existing'; cloudVaultId: string; cloudVaultName: string }
  | { mode: 'new'; vaultName: string }

const props = defineProps<{
  open: boolean
  vaultName: string
  localFileCount: number
  cloudVaults: readonly VaultSpaceSummary[]
  formatBytes: (n: number) => string
  loading?: boolean
  busy?: boolean
  error?: string | null
}>()

const emit = defineEmits<{
  cancel: []
  refresh: []
  confirm: [payload: BindConfirmPayload]
  rename: [vault: VaultSpaceSummary]
  delete: [vault: VaultSpaceSummary]
}>()

const mode = ref<'existing' | 'new'>('existing')
const selectedCloudId = ref<string | null>(null)
const newVaultName = ref('')
const localError = ref<string | null>(null)

function pickDefaultCloud() {
  if (!props.cloudVaults.length) {
    selectedCloudId.value = null
    return
  }
  const exact = props.cloudVaults.find(cv => cv.name === props.vaultName)
  selectedCloudId.value = exact?.vaultId ?? props.cloudVaults[0]!.vaultId
}

watch(
  () => props.open,
  open => {
    if (!open) return
    localError.value = null
    newVaultName.value = props.vaultName || 'MyVault'
    mode.value = props.cloudVaults.length ? 'existing' : 'new'
    pickDefaultCloud()
  },
)

watch(
  () => props.cloudVaults,
  list => {
    if (!props.open) return
    if (!list.length) {
      if (!props.loading) mode.value = 'new'
      selectedCloudId.value = null
      return
    }
    if (!selectedCloudId.value || !list.some(cv => cv.vaultId === selectedCloudId.value)) {
      pickDefaultCloud()
    }
  },
)

const selectedCloud = computed(
  () => props.cloudVaults.find(cv => cv.vaultId === selectedCloudId.value) ?? null,
)

const strategy = computed(() => {
  const cloudHasContent =
    mode.value === 'existing' && selectedCloud.value ? !selectedCloud.value.empty : false
  const plan = planBootstrap({
    cloudHasContent,
    localSyncableFileCount: props.localFileCount,
  })
  const cls =
    plan.mode === 'pull-cloud'
      ? 'is-pull'
      : plan.mode === 'merge-cloud-baseline'
        ? 'is-merge'
        : 'is-upload'
  return {
    cls,
    label: bootstrapModeLabel(plan.mode),
  }
})

const mergedError = computed(() => localError.value ?? props.error ?? null)

function submit() {
  if (props.busy) return
  localError.value = null
  if (mode.value === 'existing') {
    if (!selectedCloud.value) {
      localError.value = '请选择一个云端库'
      return
    }
    emit('confirm', {
      mode: 'existing',
      cloudVaultId: selectedCloud.value.vaultId,
      cloudVaultName: selectedCloud.value.name,
    })
    return
  }

  const trimmed = newVaultName.value.trim()
  if (!trimmed) {
    localError.value = '请输入云端库名称'
    return
  }
  if (trimmed.length > 100) {
    localError.value = '库名称不能超过 100 个字符'
    return
  }
  emit('confirm', { mode: 'new', vaultName: trimmed })
}

function onKeydown(event: KeyboardEvent) {
  if (!props.open) return
  if (event.key === 'Escape' && !props.busy) {
    event.preventDefault()
    emit('cancel')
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
      aria-labelledby="cloud-bind-title"
    >
      <button
        type="button"
        class="modal-backdrop"
        aria-label="关闭"
        :disabled="busy"
        @click="!busy && emit('cancel')"
      />
      <div class="modal-card cloud-dialog-card">
        <div class="cloud-dialog-head">
          <h2 id="cloud-bind-title">绑定云端库</h2>
          <div class="cloud-dialog-head-actions">
            <button
              v-if="mode === 'existing'"
              type="button"
              class="va-close"
              aria-label="刷新云端库列表"
              title="刷新云端库列表"
              :disabled="loading || busy"
              @click="emit('refresh')"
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
              :disabled="busy"
              @click="emit('cancel')"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
            </button>
          </div>
        </div>

        <div class="cloud-dialog-body">
          <div class="va-seg" role="tablist" aria-label="绑定方式">
            <button
              type="button"
              role="tab"
              :aria-selected="mode === 'existing'"
              :class="{ active: mode === 'existing' }"
              :disabled="busy"
              @click="mode = 'existing'; localError = null"
            >
              绑定已有云端库
            </button>
            <button
              type="button"
              role="tab"
              :aria-selected="mode === 'new'"
              :class="{ active: mode === 'new' }"
              :disabled="busy"
              @click="mode = 'new'; localError = null"
            >
              新建云端库
            </button>
          </div>

          <template v-if="mode === 'existing'">
            <div v-if="loading" class="cloud-empty-box">正在加载云端库…</div>
            <div v-else-if="!cloudVaults.length" class="cloud-empty-box">
              云端暂无已有库，可切换到「新建云端库」。
            </div>
            <div v-else class="cloud-list" role="radiogroup" aria-label="已有云端库">
              <div
                v-for="cv in cloudVaults"
                :key="cv.vaultId"
                class="cloud-row"
                :class="{ selected: cv.vaultId === selectedCloudId }"
                role="radio"
                :aria-checked="cv.vaultId === selectedCloudId"
                tabindex="0"
                @click="selectedCloudId = cv.vaultId"
                @keydown.enter.prevent="selectedCloudId = cv.vaultId"
                @keydown.space.prevent="selectedCloudId = cv.vaultId"
              >
                <span class="cloud-radio" aria-hidden="true" />
                <VaultBadge
                  :name="cv.name"
                  :color="resolveCloudVaultColor(cv.vaultId)"
                  :badge="{ badgeType: 'auto' }"
                  size="md"
                />
                <span class="cloud-copy">
                  <div class="cloud-name">{{ cv.name }}</div>
                  <div class="cloud-meta">
                    {{ cv.empty ? '空云端库' : formatBytes(cv.usedBytes) }}
                  </div>
                </span>
                <span v-if="cv.empty" class="cloud-pill empty">空库</span>
                <span v-else class="cloud-pill synced">可合并</span>
                <span class="cloud-row-actions" @click.stop>
                  <button
                    type="button"
                    class="cloud-row-act"
                    :aria-label="`重命名云端库 ${cv.name}`"
                    title="重命名云端库"
                    :disabled="busy"
                    @click="emit('rename', cv)"
                  >
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M11.3 2.7a1.5 1.5 0 0 1 2.1 2.1L6 12.2 3 13l.8-3z" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    class="cloud-row-act cloud-row-act--danger"
                    :aria-label="`删除云端库 ${cv.name}`"
                    title="删除云端库"
                    :disabled="busy"
                    @click="emit('delete', cv)"
                  >
                    <svg viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M3 4.5h10M6.2 4.5V3.2h3.6v1.3M4.4 4.5l.6 8a1 1 0 0 0 1 .9h4a1 1 0 0 0 1-.9l.6-8" />
                    </svg>
                  </button>
                </span>
              </div>
            </div>
          </template>

          <label v-else class="field">
            <span>新建云端库名称</span>
            <input
              v-model="newVaultName"
              type="text"
              maxlength="100"
              autocomplete="off"
              placeholder="输入云端库名称"
              :disabled="busy"
              @input="localError = null"
              @keydown.enter.prevent="submit"
            />
          </label>

          <div class="cloud-strategy" :class="strategy.cls">
            <strong>同步策略 · {{ localFileCount }} 个本地文件：</strong>{{ strategy.label }}
          </div>

          <p v-if="mergedError" class="field-error" role="alert">{{ mergedError }}</p>
        </div>

        <div class="modal-actions">
          <button type="button" class="ghost action-btn" :disabled="busy" @click="emit('cancel')">
            取消
          </button>
          <button
            type="button"
            class="primary action-btn"
            :disabled="busy || (mode === 'existing' && (loading || !selectedCloud))"
            @click="submit"
          >
            {{ busy ? '绑定同步中…' : '绑定并同步' }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.cloud-row-actions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex: none;
}

.cloud-row-act {
  width: 26px;
  height: 26px;
  border-radius: 6px;
  display: grid;
  place-items: center;
  color: var(--muted);
  transition: background 0.14s ease, color 0.14s ease;
}

.cloud-row-act svg {
  width: 13.5px;
  height: 13.5px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.65;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.cloud-row-act:hover:not(:disabled) {
  background: color-mix(in srgb, var(--accent) 12%, var(--panel));
  color: var(--accent);
}

.cloud-row-act--danger:hover:not(:disabled) {
  background: color-mix(in srgb, var(--danger) 12%, var(--panel));
  color: var(--danger);
}

.cloud-row-act:disabled {
  opacity: 0.45;
  cursor: default;
}
</style>
