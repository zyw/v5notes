<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  VAULT_COLOR_PALETTE,
  resolveVaultColor,
  setVaultColor,
} from '../appearance/vaultColors'
import {
  VAULT_BADGE_ICONS,
  clampBadgeText,
  resolveVaultBadge,
  setVaultBadge,
  type VaultBadgeConfig,
  type VaultBadgeIconId,
  type VaultBadgeType,
} from '../appearance/vaultBadge'
import { updateAppearanceFile } from '../theme-host'
import VaultBadge from './VaultBadge.vue'

const props = defineProps<{
  open: boolean
  rootPath: string
  vaultName: string
}>()

const emit = defineEmits<{
  cancel: []
  saved: [payload: { rootPath: string; colorId: string; badge: VaultBadgeConfig }]
}>()

const badgeType = ref<VaultBadgeType>('auto')
const badgeText = ref('')
const badgeIcon = ref<VaultBadgeIconId>('book')
const isComposingBadge = ref(false)
const colorId = ref(VAULT_COLOR_PALETTE[0]!.id)
const busy = ref(false)
const error = ref<string | null>(null)

watch(
  () => [props.open, props.rootPath] as const,
  ([isOpen, path]) => {
    if (!isOpen || !path) return
    error.value = null
    const swatch = resolveVaultColor(path)
    colorId.value = swatch.id
    const current = resolveVaultBadge(path)
    badgeType.value = current.badgeType
    badgeText.value = current.badgeText ?? ''
    badgeIcon.value = current.badgeIcon ?? 'book'
    isComposingBadge.value = false
  },
  { immediate: true },
)

watch(badgeType, () => {
  isComposingBadge.value = false
})

const selectedColor = computed(
  () => VAULT_COLOR_PALETTE.find(s => s.id === colorId.value)?.color ?? VAULT_COLOR_PALETTE[0]!.color,
)

const previewBadge = computed<VaultBadgeConfig>(() => ({
  badgeType: badgeType.value,
  badgeText: clampBadgeText(badgeText.value),
  badgeIcon: badgeIcon.value,
}))

function applyBadgeTextInput(input: HTMLInputElement) {
  const clamped = clampBadgeText(input.value)
  badgeText.value = clamped
  if (input.value !== clamped) input.value = clamped
}

function onBadgeCompositionStart() {
  isComposingBadge.value = true
}

function onBadgeCompositionEnd(event: CompositionEvent) {
  isComposingBadge.value = false
  applyBadgeTextInput(event.target as HTMLInputElement)
}

function onBadgeTextInput(event: Event) {
  const input = event.target as HTMLInputElement
  if (isComposingBadge.value || (event as InputEvent).isComposing) return
  applyBadgeTextInput(input)
}

async function submit() {
  if (busy.value || !props.rootPath) return
  busy.value = true
  error.value = null
  const badge: VaultBadgeConfig = {
    badgeType: badgeType.value,
    ...(badgeType.value === 'text' ? { badgeText: clampBadgeText(badgeText.value) } : {}),
    ...(badgeType.value === 'icon' ? { badgeIcon: badgeIcon.value } : {}),
  }
  setVaultColor(props.rootPath, colorId.value)
  setVaultBadge(props.rootPath, badge)
  try {
    await updateAppearanceFile(props.rootPath, {
      vaultColor: colorId.value,
      badgeType: badge.badgeType,
      badgeText: badge.badgeText ?? '',
      badgeIcon: badge.badgeIcon,
    })
  } catch {
    /* 库内文件写不进去时保留本机回退缓存，不阻塞外观保存 */
  } finally {
    busy.value = false
  }
  emit('saved', { rootPath: props.rootPath, colorId: colorId.value, badge })
}

function onKeydown(event: KeyboardEvent) {
  if (!props.open) return
  if (event.key === 'Escape' && !busy.value && !event.isComposing && !isComposingBadge.value) {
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
      aria-labelledby="vault-appearance-title"
    >
      <button type="button" class="modal-backdrop" aria-label="关闭" :disabled="busy" @click="emit('cancel')" />
      <div class="modal-card vault-appearance-card">
        <div class="va-head">
          <h2 id="vault-appearance-title">库外观与短标</h2>
          <button type="button" class="va-close" aria-label="关闭" :disabled="busy" @click="emit('cancel')">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
          </button>
        </div>

        <div class="va-preview-box">
          <div class="va-preview-slot" :style="{ '--pv-color': selectedColor }">
            <VaultBadge :name="vaultName" :color="selectedColor" :badge="previewBadge" size="preview" />
          </div>
          <div class="va-preview-copy">
            <strong>{{ vaultName }}</strong>
            <span :title="rootPath">{{ rootPath }}</span>
          </div>
        </div>

        <div class="va-section">
          <span class="va-label">轨道短标 / 图标</span>
          <div class="va-seg" role="group" aria-label="短标类型">
            <button type="button" :class="{ active: badgeType === 'auto' }" @click="badgeType = 'auto'">自动首字</button>
            <button type="button" :class="{ active: badgeType === 'text' }" @click="badgeType = 'text'">自定义短标 (1–2字)</button>
            <button type="button" :class="{ active: badgeType === 'icon' }" @click="badgeType = 'icon'">极简图标</button>
          </div>

          <input
            v-if="badgeType === 'text'"
            :value="badgeText"
            type="text"
            class="va-text-input"
            placeholder="输入 1–2 个字符（如：研、AI）"
            autocomplete="off"
            @compositionstart="onBadgeCompositionStart"
            @compositionend="onBadgeCompositionEnd"
            @input="onBadgeTextInput"
          />

          <div v-else-if="badgeType === 'icon'" class="va-icon-grid" role="radiogroup" aria-label="极简图标">
            <button
              v-for="icon in VAULT_BADGE_ICONS"
              :key="icon.id"
              type="button"
              class="va-icon-btn"
              :class="{ active: badgeIcon === icon.id }"
              :aria-label="icon.label"
              :title="icon.label"
              role="radio"
              :aria-checked="badgeIcon === icon.id"
              @click="badgeIcon = icon.id"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" v-html="icon.svg" />
            </button>
          </div>
        </div>

        <div class="va-section">
          <span class="va-label">节气库色</span>
          <div class="va-swatch-grid" role="radiogroup" aria-label="节气库色">
            <button
              v-for="swatch in VAULT_COLOR_PALETTE"
              :key="swatch.id"
              type="button"
              class="va-swatch-btn"
              :class="{ active: colorId === swatch.id }"
              :style="{ '--swatch': swatch.color }"
              role="radio"
              :aria-checked="colorId === swatch.id"
              @click="colorId = swatch.id"
            >
              <span class="va-swatch-chip" aria-hidden="true" />
              <span>{{ swatch.term }} · {{ swatch.name }}</span>
            </button>
          </div>
        </div>

        <p v-if="error" class="field-error" role="alert">{{ error }}</p>

        <div class="modal-actions">
          <button type="button" class="ghost action-btn" :disabled="busy" @click="emit('cancel')">取消</button>
          <button type="button" class="primary action-btn" :disabled="busy" @click="submit">
            {{ busy ? '保存中…' : '保存' }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
