<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import {
  AI_PROVIDER_PRESETS,
  type AiApiType,
  type AiProviderPublic,
  type AiProviderSaveInput,
  type AiRequestFormat,
} from '../ai'

const props = defineProps<{
  open: boolean
  editing?: AiProviderPublic | null
  busy?: boolean
  error?: string | null
}>()

const emit = defineEmits<{
  close: []
  save: [input: AiProviderSaveInput]
}>()

const showKey = ref(false)
const presetMenuOpen = ref(false)
const presetDropdownRef = ref<HTMLElement | null>(null)

const form = reactive<{
  id?: string
  preset: string
  name: string
  apiType: AiApiType
  baseUrl: string
  modelsUrl: string
  proxyUrl: string
  requestFormat: AiRequestFormat
  apiKey: string
  models: string[]
}>({
  preset: 'custom',
  name: '',
  apiType: 'openai-compatible',
  baseUrl: 'https://api.openai.com/v1',
  modelsUrl: '',
  proxyUrl: '',
  requestFormat: 'chat-completions',
  apiKey: '',
  models: [],
})

const currentPreset = computed(
  () => AI_PROVIDER_PRESETS.find(item => item.id === form.preset) ?? AI_PROVIDER_PRESETS[0],
)

watch(
  () => [props.open, props.editing] as const,
  ([open, editing]) => {
    if (!open) {
      presetMenuOpen.value = false
      return
    }
    showKey.value = false
    presetMenuOpen.value = false
    if (editing) {
      form.id = editing.id
      form.preset = editing.preset || 'custom'
      form.name = editing.name
      form.apiType = editing.apiType
      form.baseUrl = editing.baseUrl
      form.modelsUrl = editing.modelsUrl ?? ''
      form.proxyUrl = editing.proxyUrl ?? ''
      form.requestFormat = editing.requestFormat
      form.apiKey = ''
      form.models = [...editing.models]
    } else {
      form.id = undefined
      form.preset = 'custom'
      form.name = ''
      form.apiType = 'openai-compatible'
      form.baseUrl = 'https://api.openai.com/v1'
      form.modelsUrl = ''
      form.proxyUrl = ''
      form.requestFormat = 'chat-completions'
      form.apiKey = ''
      form.models = []
    }
  },
  { immediate: true },
)

function onPresetChange(presetId: string) {
  form.preset = presetId
  presetMenuOpen.value = false
  const preset = AI_PROVIDER_PRESETS.find(item => item.id === presetId)
  if (!preset) return
  if (!form.id && presetId !== 'custom') {
    form.name = preset.label
  }
  form.apiType = preset.apiType
  form.baseUrl = preset.baseUrl
  form.requestFormat = preset.requestFormat
  if (preset.defaultModels.length) {
    form.models = [...preset.defaultModels]
  }
}

function handleDocumentClick(ev: MouseEvent) {
  if (!presetMenuOpen.value) return
  const target = ev.target as Node | null
  if (presetDropdownRef.value && target && !presetDropdownRef.value.contains(target)) {
    presetMenuOpen.value = false
  }
}

function handleDocumentKeydown(ev: KeyboardEvent) {
  if (ev.key === 'Escape' && presetMenuOpen.value) {
    presetMenuOpen.value = false
  }
}

onMounted(() => {
  document.addEventListener('mousedown', handleDocumentClick)
  document.addEventListener('keydown', handleDocumentKeydown)
})

onBeforeUnmount(() => {
  document.removeEventListener('mousedown', handleDocumentClick)
  document.removeEventListener('keydown', handleDocumentKeydown)
})

const endpointHint = computed(() => {
  if (form.apiType === 'anthropic') {
    return '请求发往 <基础地址>/messages'
  }
  return form.requestFormat === 'responses'
    ? '请求发往 <基础地址>/responses'
    : '请求发往 <基础地址>/chat/completions'
})

function submit() {
  emit('save', {
    id: form.id,
    preset: form.preset,
    name: form.name.trim() || '我的服务商',
    apiType: form.apiType,
    baseUrl: form.baseUrl.trim() || 'https://api.openai.com/v1',
    modelsUrl: form.modelsUrl.trim() || null,
    proxyUrl: form.proxyUrl.trim() || null,
    requestFormat: form.requestFormat,
    models: form.models,
    apiKey: form.apiKey.trim() || undefined,
  })
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="ai-dialog-backdrop" @click.self="emit('close')">
      <div class="ai-dialog" role="dialog" aria-modal="true" aria-label="添加服务商">
        <header class="ai-dialog-head">
          <div>
            <h3>{{ editing ? '编辑服务商' : '添加服务商' }}</h3>
            <p>密钥只保存在这台电脑的本地受限凭据文件（0600）中。</p>
          </div>
          <button type="button" class="ai-icon-btn" aria-label="关闭" @click="emit('close')">
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M5 5l10 10M15 5 5 15" />
            </svg>
          </button>
        </header>

        <form class="ai-dialog-body" @submit.prevent="submit">
          <div class="ai-field">
            <label>服务商</label>
            <div ref="presetDropdownRef" class="ai-select-box" :class="{ open: presetMenuOpen }">
              <button
                type="button"
                class="ai-select-trigger"
                aria-haspopup="listbox"
                :aria-expanded="presetMenuOpen"
                @click="presetMenuOpen = !presetMenuOpen"
              >
                <span class="ai-select-value">{{ currentPreset.label }}</span>
                <svg class="ai-select-chevron" viewBox="0 0 20 20" aria-hidden="true">
                  <path d="m6 8 4 4 4-4" />
                </svg>
              </button>

              <div v-if="presetMenuOpen" class="ai-select-menu" role="listbox" aria-label="选择服务商预设">
                <button
                  v-for="p in AI_PROVIDER_PRESETS"
                  :key="p.id"
                  type="button"
                  role="option"
                  class="ai-select-option"
                  :class="{ active: form.preset === p.id }"
                  :aria-selected="form.preset === p.id"
                  @click="onPresetChange(p.id)"
                >
                  <div class="ai-select-option-copy">
                    <span class="ai-select-option-label">{{ p.label }}</span>
                    <span class="ai-select-option-sub">
                      {{ p.id === 'custom' ? '自由配置接口与地址' : p.baseUrl }}
                    </span>
                  </div>
                  <svg
                    v-if="form.preset === p.id"
                    class="ai-select-check"
                    viewBox="0 0 20 20"
                    aria-hidden="true"
                  >
                    <path d="m5 10.5 3.2 3.2L15 6.8" />
                  </svg>
                </button>
              </div>
            </div>
          </div>

          <div class="ai-field">
            <label>名称</label>
            <input
              v-model="form.name"
              type="text"
              class="ai-input"
              placeholder="我的服务商"
              required
            />
          </div>

          <div class="ai-field">
            <label>接口类型</label>
            <div class="ai-seg">
              <button
                type="button"
                class="ai-seg-btn"
                :class="{ active: form.apiType === 'openai-compatible' }"
                @click="form.apiType = 'openai-compatible'"
              >
                OpenAI 兼容
              </button>
              <button
                type="button"
                class="ai-seg-btn"
                :class="{ active: form.apiType === 'anthropic' }"
                @click="form.apiType = 'anthropic'"
              >
                Anthropic
              </button>
            </div>
          </div>

          <div class="ai-field">
            <label>基础地址</label>
            <input
              v-model="form.baseUrl"
              type="url"
              class="ai-input"
              placeholder="https://api.openai.com/v1（默认）"
              required
            />
          </div>

          <div class="ai-field">
            <label>模型列表地址</label>
            <input
              v-model="form.modelsUrl"
              type="text"
              class="ai-input"
              placeholder="留空则默认使用基础地址"
            />
          </div>

          <div class="ai-field">
            <label>代理</label>
            <input
              v-model="form.proxyUrl"
              type="text"
              class="ai-input"
              placeholder="socks5://用户名:密码@localhost:1080"
            />
            <span class="ai-hint">支持 http、https、socks5；留空则跟随系统代理。</span>
          </div>

          <div v-if="form.apiType === 'openai-compatible'" class="ai-field">
            <label>请求格式</label>
            <div class="ai-seg">
              <button
                type="button"
                class="ai-seg-btn"
                :class="{ active: form.requestFormat === 'chat-completions' }"
                @click="form.requestFormat = 'chat-completions'"
              >
                Chat Completions
              </button>
              <button
                type="button"
                class="ai-seg-btn"
                :class="{ active: form.requestFormat === 'responses' }"
                @click="form.requestFormat = 'responses'"
              >
                Responses
              </button>
            </div>
            <span class="ai-hint">{{ endpointHint }}</span>
          </div>

          <div class="ai-field">
            <label>API 密钥</label>
            <div class="ai-key-wrap">
              <input
                v-model="form.apiKey"
                :type="showKey ? 'text' : 'password'"
                class="ai-input"
                :placeholder="editing?.hasApiKey ? '已保存于本机凭据文件（留空保持不变）' : '粘贴密钥'"
                autocomplete="off"
              />
              <button
                type="button"
                class="ai-eye-btn"
                :aria-label="showKey ? '隐藏密钥' : '显示密钥'"
                @click="showKey = !showKey"
              >
                {{ showKey ? '隐藏' : '显示' }}
              </button>
            </div>
          </div>

          <p v-if="error" class="ai-error">{{ error }}</p>

          <footer class="ai-dialog-foot">
            <button type="button" class="ai-btn secondary" @click="emit('close')">取消</button>
            <button type="submit" class="ai-btn primary" :disabled="busy">
              {{ busy ? '保存中…' : editing ? '保存' : '添加' }}
            </button>
          </footer>
        </form>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.ai-dialog-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1200;
  background: rgba(15, 23, 42, 0.42);
  backdrop-filter: blur(2px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}
.ai-dialog {
  width: min(468px, 100%);
  max-height: 90vh;
  overflow-y: auto;
  background: var(--panel, #fff);
  color: var(--ink, #111827);
  border: 1px solid var(--line, #e5e7eb);
  border-radius: 16px;
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.22);
  padding: 22px 24px 20px;
}
.ai-dialog-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 16px;
}
.ai-dialog-head h3 {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
}
.ai-dialog-head p {
  margin: 4px 0 0;
  font-size: 12.5px;
  color: var(--muted, #6b7280);
}
.ai-icon-btn {
  width: 28px;
  height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  background: transparent;
  color: var(--muted, #6b7280);
  cursor: pointer;
  border-radius: 7px;
  transition: background 0.14s ease, color 0.14s ease;
}
.ai-icon-btn:hover {
  background: var(--surface, #f3f4f6);
  color: var(--ink, #111827);
}
.ai-icon-btn svg {
  width: 15px;
  height: 15px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
}
.ai-dialog-body {
  display: flex;
  flex-direction: column;
  gap: 13px;
}
.ai-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.ai-field label {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ink, #111827);
}
.ai-select-box {
  position: relative;
}
.ai-select-trigger {
  width: 100%;
  height: 38px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 0 12px;
  border: 1px solid color-mix(in srgb, var(--line, #d1d5db) 95%, transparent);
  border-radius: 9px;
  background: var(--bg, #f9fafb);
  color: var(--ink, #111827);
  font-size: 13px;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
  transition: border-color 0.14s ease, background 0.14s ease, box-shadow 0.14s ease;
}
.ai-select-trigger:hover {
  border-color: color-mix(in srgb, var(--muted, #6b7280) 55%, var(--line, #d1d5db));
  background: color-mix(in srgb, var(--panel, #fff) 65%, var(--bg, #f9fafb));
}
.ai-select-box.open .ai-select-trigger,
.ai-select-trigger:focus-visible {
  outline: none;
  border-color: var(--accent, #2563eb);
  background: var(--panel, #fff);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent, #2563eb) 14%, transparent);
}
.ai-select-value {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ai-select-chevron {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  fill: none;
  stroke: var(--muted, #6b7280);
  stroke-width: 1.9;
  stroke-linecap: round;
  stroke-linejoin: round;
  transition: transform 0.16s ease, stroke 0.14s ease;
}
.ai-select-box.open .ai-select-chevron {
  transform: rotate(180deg);
  stroke: var(--ink, #111827);
}
.ai-select-menu {
  position: absolute;
  left: 0;
  right: 0;
  top: calc(100% + 6px);
  z-index: 30;
  background: var(--panel, #fff);
  border: 1px solid color-mix(in srgb, var(--line, #e5e7eb) 95%, transparent);
  border-radius: 11px;
  box-shadow: 0 14px 34px rgba(15, 23, 42, 0.14), 0 2px 6px rgba(15, 23, 42, 0.06);
  padding: 5px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.ai-select-option {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--ink, #111827);
  text-align: left;
  cursor: pointer;
  transition: background 0.12s ease;
}
.ai-select-option:hover {
  background: var(--surface, #f3f4f6);
}
.ai-select-option.active {
  background: color-mix(in srgb, var(--accent, #2563eb) 9%, var(--surface, #f3f4f6));
}
.ai-select-option-copy {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}
.ai-select-option-label {
  font-size: 13px;
  font-weight: 500;
  color: var(--ink, #111827);
}
.ai-select-option.active .ai-select-option-label {
  font-weight: 600;
}
.ai-select-option-sub {
  font-size: 11.5px;
  color: var(--muted, #6b7280);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ai-select-check {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  fill: none;
  stroke: var(--accent, #2563eb);
  stroke-width: 2.1;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.ai-input {
  width: 100%;
  height: 38px;
  box-sizing: border-box;
  border: 1px solid color-mix(in srgb, var(--line, #d1d5db) 95%, transparent);
  border-radius: 9px;
  background: var(--bg, #f9fafb);
  color: var(--ink, #111827);
  padding: 0 12px;
  font-size: 13px;
  outline: none;
  transition: border-color 0.14s ease, background 0.14s ease, box-shadow 0.14s ease;
}
.ai-input:hover {
  border-color: color-mix(in srgb, var(--muted, #6b7280) 50%, var(--line, #d1d5db));
}
.ai-input:focus {
  border-color: var(--accent, #2563eb);
  background: var(--panel, #fff);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent, #2563eb) 14%, transparent);
}
.ai-hint {
  font-size: 11.5px;
  color: var(--muted, #6b7280);
}
.ai-seg {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px;
  padding: 3px;
  border-radius: 10px;
  background: var(--bg, #f3f4f6);
  border: 1px solid var(--line, #e5e7eb);
}
.ai-seg-btn {
  border: none;
  background: transparent;
  color: var(--muted, #6b7280);
  padding: 6px 10px;
  border-radius: 7px;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.14s ease, color 0.14s ease, box-shadow 0.14s ease;
}
.ai-seg-btn.active {
  background: var(--panel, #fff);
  color: var(--ink, #111827);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}
.ai-key-wrap {
  display: flex;
  gap: 8px;
}
.ai-eye-btn {
  flex-shrink: 0;
  height: 38px;
  border: 1px solid color-mix(in srgb, var(--line, #d1d5db) 95%, transparent);
  border-radius: 9px;
  background: var(--panel, #fff);
  color: var(--muted, #6b7280);
  padding: 0 13px;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease;
}
.ai-eye-btn:hover {
  background: var(--surface, #f3f4f6);
  color: var(--ink, #111827);
  border-color: color-mix(in srgb, var(--muted, #6b7280) 45%, var(--line, #d1d5db));
}
.ai-error {
  margin: 0;
  font-size: 12px;
  color: var(--danger, #dc2626);
}
.ai-dialog-foot {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 10px;
  margin-top: 8px;
  padding-top: 12px;
  border-top: 1px solid color-mix(in srgb, var(--line, #e5e7eb) 75%, transparent);
}
.ai-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 34px;
  min-width: 74px;
  padding: 0 16px;
  border-radius: 9px;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.14s ease, border-color 0.14s ease, box-shadow 0.14s ease, transform 0.1s ease, filter 0.14s ease;
}
.ai-btn.secondary {
  border: 1px solid color-mix(in srgb, var(--line, #d1d5db) 95%, transparent);
  background: linear-gradient(
    180deg,
    var(--panel, #fff),
    color-mix(in srgb, var(--surface, #f3f4f6) 65%, var(--panel, #fff))
  );
  color: var(--ink, #111827);
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
}
.ai-btn.secondary:hover:not(:disabled) {
  background: var(--surface, #f3f4f6);
  border-color: color-mix(in srgb, var(--muted, #6b7280) 45%, var(--line, #d1d5db));
}
.ai-btn.primary {
  border: 1px solid color-mix(in srgb, var(--ink, #111827) 88%, #000 12%);
  background: linear-gradient(
    180deg,
    color-mix(in srgb, var(--ink, #111827) 88%, #fff 12%),
    var(--ink, #111827)
  );
  color: var(--panel, #fff);
  font-weight: 600;
  padding: 0 18px;
  box-shadow:
    0 2px 6px rgba(15, 23, 42, 0.16),
    inset 0 1px 0 rgba(255, 255, 255, 0.14);
}
.ai-btn.primary:hover:not(:disabled) {
  filter: brightness(1.08);
  box-shadow:
    0 4px 10px rgba(15, 23, 42, 0.2),
    inset 0 1px 0 rgba(255, 255, 255, 0.18);
}
.ai-btn:active:not(:disabled) {
  transform: translateY(0.5px);
}
.ai-btn:disabled {
  opacity: 0.52;
  cursor: default;
  box-shadow: none;
}
</style>
