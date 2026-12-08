<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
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

watch(
  () => [props.open, props.editing] as const,
  ([open, editing]) => {
    if (!open) return
    showKey.value = false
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
            <p>密钥只保存在这台电脑的系统钥匙串中。</p>
          </div>
          <button type="button" class="ai-icon-btn" aria-label="关闭" @click="emit('close')">×</button>
        </header>

        <form class="ai-dialog-body" @submit.prevent="submit">
          <div class="ai-field">
            <label>服务商</label>
            <select
              class="ai-input"
              :value="form.preset"
              @change="onPresetChange(($event.target as HTMLSelectElement).value)"
            >
              <option v-for="p in AI_PROVIDER_PRESETS" :key="p.id" :value="p.id">
                {{ p.label }}
              </option>
            </select>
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
                :placeholder="editing?.hasApiKey ? '已保存于钥匙串（留空保持不变）' : '粘贴密钥'"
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
            <button type="button" class="ai-btn" @click="emit('close')">取消</button>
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
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}
.ai-dialog {
  width: min(460px, 100%);
  max-height: 90vh;
  overflow-y: auto;
  background: var(--panel, #fff);
  color: var(--ink, #111827);
  border: 1px solid var(--line, #e5e7eb);
  border-radius: 14px;
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.22);
  padding: 20px 22px;
}
.ai-dialog-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 14px;
}
.ai-dialog-head h3 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}
.ai-dialog-head p {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--muted, #6b7280);
}
.ai-icon-btn {
  border: none;
  background: transparent;
  color: var(--muted, #6b7280);
  font-size: 20px;
  line-height: 1;
  cursor: pointer;
  padding: 2px 6px;
  border-radius: 6px;
}
.ai-icon-btn:hover {
  background: var(--line, #f3f4f6);
  color: var(--ink, #111827);
}
.ai-dialog-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.ai-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.ai-field label {
  font-size: 12.5px;
  font-weight: 600;
}
.ai-input {
  width: 100%;
  box-sizing: border-box;
  border: 1px solid var(--line, #d1d5db);
  border-radius: 8px;
  background: var(--bg, #f9fafb);
  color: var(--ink, #111827);
  padding: 8px 10px;
  font-size: 13px;
  outline: none;
}
.ai-input:focus {
  border-color: var(--accent, #2563eb);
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
  border-radius: 9px;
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
}
.ai-seg-btn.active {
  background: var(--panel, #fff);
  color: var(--ink, #111827);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}
.ai-key-wrap {
  display: flex;
  gap: 6px;
}
.ai-eye-btn {
  flex-shrink: 0;
  border: 1px solid var(--line, #d1d5db);
  border-radius: 8px;
  background: transparent;
  color: var(--muted, #6b7280);
  padding: 0 10px;
  font-size: 12px;
  cursor: pointer;
}
.ai-error {
  margin: 0;
  font-size: 12px;
  color: var(--danger, #dc2626);
}
.ai-dialog-foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 6px;
}
.ai-btn {
  border: 1px solid var(--line, #d1d5db);
  border-radius: 8px;
  background: var(--bg, #f3f4f6);
  color: var(--ink, #111827);
  padding: 7px 14px;
  font-size: 13px;
  cursor: pointer;
}
.ai-btn.primary {
  background: var(--ink, #111827);
  color: var(--panel, #fff);
  border-color: transparent;
}
.ai-btn:disabled {
  opacity: 0.6;
  cursor: default;
}
</style>
