<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { VAULT_COLOR_PALETTE, getPendingWelcomeColor } from '../appearance/vaultColors'
import {
  VAULT_BADGE_ICONS,
  clampBadgeText,
  type VaultBadgeConfig,
  type VaultBadgeIconId,
  type VaultBadgeType,
} from '../appearance/vaultBadge'
import VaultBadge from './VaultBadge.vue'
import { loadCreateWelcomeNotePref } from '../vault/welcomePref'

const props = defineProps<{
  open: boolean
  busy?: boolean
  error?: string | null
}>()

const emit = defineEmits<{
  cancel: []
  submit: [payload: { name: string; colorId: string; badge: VaultBadgeConfig; welcomeNote: boolean }]
}>()

const name = ref('MyVault')
const colorId = ref(getPendingWelcomeColor().id)
const badgeType = ref<VaultBadgeType>('auto')
const badgeText = ref('')
const badgeIcon = ref<VaultBadgeIconId>('book')
const isComposingBadge = ref(false)
const welcomeNote = ref(loadCreateWelcomeNotePref())
const inputRef = ref<HTMLInputElement | null>(null)

watch(
  () => props.open,
  async open => {
    if (open) {
      name.value = 'MyVault'
      colorId.value = getPendingWelcomeColor().id
      badgeType.value = 'auto'
      badgeText.value = ''
      badgeIcon.value = 'book'
      isComposingBadge.value = false
      welcomeNote.value = loadCreateWelcomeNotePref()
      await nextTick()
      inputRef.value?.focus()
      inputRef.value?.select()
    }
  },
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

function onKeydown(event: KeyboardEvent) {
  if (!props.open) return
  if (event.key === 'Escape' && !props.busy && !event.isComposing && !isComposingBadge.value) {
    event.preventDefault()
    emit('cancel')
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onUnmounted(() => window.removeEventListener('keydown', onKeydown))

function submit() {
  if (props.busy) return
  const badge: VaultBadgeConfig = {
    badgeType: badgeType.value,
    ...(badgeType.value === 'text' ? { badgeText: clampBadgeText(badgeText.value) } : {}),
    ...(badgeType.value === 'icon' ? { badgeIcon: badgeIcon.value } : {}),
  }
  emit('submit', { name: name.value, colorId: colorId.value, badge, welcomeNote: welcomeNote.value })
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="modal-root"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-vault-title"
    >
      <button type="button" class="modal-backdrop" aria-label="关闭" :disabled="busy" @click="emit('cancel')" />
      <div class="modal-card vault-appearance-card">
        <div class="va-head">
          <h2 id="create-vault-title">创建新库</h2>
          <button type="button" class="va-close" aria-label="关闭" :disabled="busy" @click="emit('cancel')">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
          </button>
        </div>

        <div class="va-preview-box">
          <div class="va-preview-slot" :style="{ '--pv-color': selectedColor }">
            <VaultBadge :name="name.trim() || '新库'" :color="selectedColor" :badge="previewBadge" size="preview" />
          </div>
          <div class="va-preview-copy">
            <strong>{{ name.trim() || '新库' }}</strong>
            <span>选择父目录并写入 .v5notes 骨架</span>
          </div>
        </div>

        <label class="field">
          <span>库名称</span>
          <input
            ref="inputRef"
            v-model="name"
            maxlength="100"
            autocomplete="off"
            :disabled="busy"
            @keydown.enter.prevent="submit"
          />
        </label>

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

        <div class="va-toggle-row">
          <span class="va-label">创建欢迎笔记</span>
          <button
            class="va-switch"
            :class="{ on: welcomeNote }"
            type="button"
            role="switch"
            :aria-checked="welcomeNote"
            aria-label="创建欢迎笔记"
            :disabled="busy"
            @click="welcomeNote = !welcomeNote"
          ><span></span></button>
        </div>

        <p v-if="error" class="field-error" role="alert">{{ error }}</p>

        <div class="modal-actions">
          <button type="button" class="ghost action-btn" :disabled="busy" @click="emit('cancel')">取消</button>
          <button type="button" class="primary action-btn" :disabled="busy" @click="submit">
            {{ busy ? '创建中…' : '选择父目录并创建' }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
