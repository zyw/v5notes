<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  clearAllAiHistory,
  DEFAULT_AI_BEHAVIOR,
  deleteAiProvider,
  fetchAiProviderModels,
  getAiBehaviorSettings,
  listAiProviders,
  saveAiBehaviorSettings,
  saveAiProvider,
  type AiBehaviorSettings,
  type AiProviderPublic,
  type AiProviderSaveInput,
} from '../ai'
import AiImportDialog from './AiImportDialog.vue'
import AiProviderDialog from './AiProviderDialog.vue'

const providers = ref<AiProviderPublic[]>([])
const behavior = ref<AiBehaviorSettings>({ ...DEFAULT_AI_BEHAVIOR })
const loading = ref(false)
const dialogOpen = ref(false)
const editingProvider = ref<AiProviderPublic | null>(null)
const savingProvider = ref(false)
const dialogError = ref<string | null>(null)
const fetchingId = ref<string | null>(null)
const notice = ref<string | null>(null)
const confirmClearOpen = ref(false)
const importDialogOpen = ref(false)

function showNotice(msg: string) {
  notice.value = msg
  setTimeout(() => {
    if (notice.value === msg) notice.value = null
  }, 2600)
}

async function refresh() {
  loading.value = true
  try {
    const [list, cfg] = await Promise.all([listAiProviders(), getAiBehaviorSettings()])
    providers.value = list
    behavior.value = cfg
  } catch (error) {
    showNotice(error instanceof Error ? error.message : String(error))
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  void refresh()
})

const activeProvider = computed(() => {
  if (!providers.value.length) return null
  return (
    providers.value.find(p => p.id === behavior.value.activeProviderId) ?? providers.value[0]
  )
})

function openAdd() {
  editingProvider.value = null
  dialogError.value = null
  dialogOpen.value = true
}

function openEdit(provider: AiProviderPublic) {
  editingProvider.value = provider
  dialogError.value = null
  dialogOpen.value = true
}

async function handleSaveProvider(input: AiProviderSaveInput) {
  savingProvider.value = true
  dialogError.value = null
  try {
    const saved = await saveAiProvider(input)
    await refresh()
    if (!behavior.value.activeProviderId) {
      await persistBehavior({
        ...behavior.value,
        activeProviderId: saved.id,
        activeModel: saved.defaultModel ?? saved.models[0] ?? null,
      })
    }
    dialogOpen.value = false
    showNotice(`已保存服务商「${saved.name}」`)
  } catch (error) {
    dialogError.value = error instanceof Error ? error.message : String(error)
  } finally {
    savingProvider.value = false
  }
}

async function handleDeleteProvider(provider: AiProviderPublic) {
  try {
    await deleteAiProvider(provider.id)
    await refresh()
    showNotice(`已移除服务商「${provider.name}」`)
  } catch (error) {
    showNotice(error instanceof Error ? error.message : String(error))
  }
}

async function handleFetchModels(provider: AiProviderPublic) {
  fetchingId.value = provider.id
  try {
    const models = await fetchAiProviderModels(provider.id)
    await refresh()
    showNotice(`已拉取 ${models.length} 个可用模型`)
  } catch (error) {
    showNotice(error instanceof Error ? error.message : String(error))
  } finally {
    fetchingId.value = null
  }
}

async function handleImported(count: number) {
  await refresh()
  showNotice(`已导入 ${count} 个服务商`)
}

async function persistBehavior(next: AiBehaviorSettings) {
  behavior.value = next
  try {
    behavior.value = await saveAiBehaviorSettings(next)
  } catch (error) {
    showNotice(error instanceof Error ? error.message : String(error))
  }
}

function stepField(field: 'maxSteps' | 'maxReferencedNotes', delta: number, min: number, max: number) {
  const nextVal = Math.min(max, Math.max(min, behavior.value[field] + delta))
  void persistBehavior({ ...behavior.value, [field]: nextVal })
}

function handleClearHistory() {
  clearAllAiHistory()
  confirmClearOpen.value = false
  showNotice('已清除所有本地 AI 对话历史')
}
</script>

<template>
  <section id="g-ai" class="ai-settings">
    <header class="ai-head">
      <h2>AI 助手</h2>
      <span v-if="notice" class="ai-notice">{{ notice }}</span>
    </header>

    <div class="ai-group">
      <div class="ai-group-title">服务商</div>
      <div class="ai-card">
        <div v-if="!providers.length" class="ai-empty-row">
          <span class="ai-muted">还没有服务商，添加一个即可使用助手。</span>
          <div class="ai-row-actions">
            <button type="button" class="ai-btn soft" @click="importDialogOpen = true">
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <path d="M10 3.2v8.2M6.8 8.6 10 11.8l3.2-3.2M4 14.5v1.3a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-1.3" />
              </svg>
              导入
            </button>
            <button type="button" class="ai-btn primary" @click="openAdd">
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <path d="M10 4.5v11M4.5 10h11" />
              </svg>
              添加服务商
            </button>
          </div>
        </div>
        <template v-else>
          <div v-for="p in providers" :key="p.id" class="ai-provider-row">
            <div class="ai-provider-meta">
              <div class="ai-provider-name">
                <strong>{{ p.name }}</strong>
                <span class="ai-tag">{{ p.apiType === 'anthropic' ? 'Anthropic' : 'OpenAI 兼容' }}</span>
                <span v-if="p.hasApiKey" class="ai-tag ok">密钥已存钥匙串</span>
              </div>
              <div class="ai-muted">{{ p.baseUrl }}</div>
            </div>
            <div class="ai-row-actions">
              <button
                type="button"
                class="ai-btn soft"
                :disabled="fetchingId === p.id"
                @click="handleFetchModels(p)"
              >
                {{ fetchingId === p.id ? '拉取中…' : '拉取模型' }}
              </button>
              <button type="button" class="ai-btn soft" @click="openEdit(p)">编辑</button>
              <button type="button" class="ai-btn danger-soft" @click="handleDeleteProvider(p)">删除</button>
            </div>
          </div>
          <div class="ai-provider-footer">
            <button type="button" class="ai-btn soft" @click="importDialogOpen = true">
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <path d="M10 3.2v8.2M6.8 8.6 10 11.8l3.2-3.2M4 14.5v1.3a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-1.3" />
              </svg>
              导入
            </button>
            <button type="button" class="ai-btn primary" @click="openAdd">
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <path d="M10 4.5v11M4.5 10h11" />
              </svg>
              添加服务商
            </button>
          </div>
        </template>
      </div>
    </div>

    <div class="ai-group">
      <div class="ai-group-title">模型</div>
      <div class="ai-card">
        <div v-if="!activeProvider" class="ai-empty-row">
          <span class="ai-muted">添加服务商后即可管理其模型。</span>
        </div>
        <div v-else class="ai-row">
          <div class="ai-row-info">
            <div class="ai-row-title">默认模型</div>
            <div class="ai-muted">用于工作区右侧栏 AI 助手生成笔记、思维导图与流程图。</div>
          </div>
          <div class="ai-row-control ai-model-controls">
            <select
              class="ai-select"
              :value="activeProvider.id"
              @change="
                persistBehavior({
                  ...behavior,
                  activeProviderId: ($event.target as HTMLSelectElement).value,
                  activeModel:
                    providers.find(x => x.id === ($event.target as HTMLSelectElement).value)?.models[0] ?? null,
                })
              "
            >
              <option v-for="p in providers" :key="p.id" :value="p.id">{{ p.name }}</option>
            </select>
            <input
              class="ai-select"
              list="v5-ai-model-options"
              :value="behavior.activeModel || activeProvider.defaultModel || activeProvider.models[0] || ''"
              placeholder="输入或选择模型 ID"
              @change="
                persistBehavior({
                  ...behavior,
                  activeProviderId: activeProvider.id,
                  activeModel: ($event.target as HTMLInputElement).value.trim() || null,
                })
              "
            />
            <datalist id="v5-ai-model-options">
              <option v-for="m in activeProvider.models" :key="m" :value="m" />
            </datalist>
          </div>
        </div>
      </div>
    </div>

    <div class="ai-group">
      <div class="ai-group-title">助手行为</div>
      <div class="ai-card ai-list-card">
        <div class="ai-row">
          <div class="ai-row-info">
            <div class="ai-row-title">无需确认直接执行</div>
            <div class="ai-muted">不超过此风险等级的笔记操作自行执行；高危操作始终先询问。</div>
          </div>
          <div class="ai-seg-3">
            <button
              v-for="opt in [
                { id: 'low', label: '低' },
                { id: 'medium', label: '中' },
                { id: 'high', label: '高' },
              ] as const"
              :key="opt.id"
              type="button"
              class="ai-seg-btn"
              :class="{ active: behavior.autoExecRisk === opt.id }"
              @click="persistBehavior({ ...behavior, autoExecRisk: opt.id })"
            >
              {{ opt.label }}
            </button>
          </div>
        </div>

        <div class="ai-row">
          <div class="ai-row-info">
            <div class="ai-row-title">最大步数</div>
            <div class="ai-muted">回答一个问题时，代理最多可调用工具的次数。</div>
          </div>
          <div class="ai-stepper">
            <button type="button" @click="stepField('maxSteps', -1, 1, 100)">−</button>
            <span>{{ behavior.maxSteps }}</span>
            <button type="button" @click="stepField('maxSteps', 1, 1, 100)">+</button>
          </div>
        </div>

        <div class="ai-row">
          <div class="ai-row-info">
            <div class="ai-row-title">关联笔记上限</div>
            <div class="ai-muted">每个问题可引用的笔记总数，包含当前笔记与 @ 提及，范围 1–64。</div>
          </div>
          <div class="ai-stepper">
            <button type="button" @click="stepField('maxReferencedNotes', -1, 1, 64)">−</button>
            <span>{{ behavior.maxReferencedNotes }}</span>
            <button type="button" @click="stepField('maxReferencedNotes', 1, 1, 64)">+</button>
          </div>
        </div>

        <div class="ai-row">
          <div class="ai-row-info">
            <div class="ai-row-title">当前笔记上下文</div>
            <div class="ai-muted">在对话模式下，随问题自动附带的当前打开笔记范围。</div>
          </div>
          <div class="ai-seg-4">
            <button
              v-for="opt in [
                { id: 'off', label: '关闭' },
                { id: '60', label: '60 行' },
                { id: '120', label: '120 行' },
                { id: 'full', label: '全文' },
              ] as const"
              :key="opt.id"
              type="button"
              class="ai-seg-btn"
              :class="{ active: behavior.activeNoteContext === opt.id }"
              @click="persistBehavior({ ...behavior, activeNoteContext: opt.id })"
            >
              {{ opt.label }}
            </button>
          </div>
        </div>

        <div class="ai-row">
          <div class="ai-row-info">
            <div class="ai-row-title">文本附件上限</div>
            <div class="ai-muted">单个文本或文档提取文字的上限；模型仍可能拒绝过长内容。</div>
          </div>
          <div class="ai-seg-3">
            <button
              v-for="mib in [1, 4, 8]"
              :key="mib"
              type="button"
              class="ai-seg-btn"
              :class="{ active: behavior.maxTextAttachmentMib === mib }"
              @click="persistBehavior({ ...behavior, maxTextAttachmentMib: mib })"
            >
              {{ mib }} MiB
            </button>
          </div>
        </div>

        <div class="ai-row">
          <div class="ai-row-info">
            <div class="ai-row-title">发送键</div>
            <div class="ai-muted">在输入框按下此快捷键立即发送消息。</div>
          </div>
          <div class="ai-seg-2" role="group" aria-label="发送键">
            <button
              type="button"
              class="ai-seg-btn"
              :class="{ active: behavior.sendKey === 'enter' }"
              @click="persistBehavior({ ...behavior, sendKey: 'enter' })"
            >
              Enter
            </button>
            <button
              type="button"
              class="ai-seg-btn"
              :class="{ active: behavior.sendKey === 'mod-enter' }"
              @click="persistBehavior({ ...behavior, sendKey: 'mod-enter' })"
            >
              ⌘ + Enter
            </button>
          </div>
        </div>

        <div class="ai-row">
          <div class="ai-row-info">
            <div class="ai-row-title">隐藏敏感信息</div>
            <div class="ai-muted">发送给模型前，遮盖密码、密钥和令牌。</div>
          </div>
          <label class="ai-switch">
            <input
              type="checkbox"
              :checked="behavior.redactSecrets"
              @change="
                persistBehavior({
                  ...behavior,
                  redactSecrets: ($event.target as HTMLInputElement).checked,
                })
              "
            />
            <span class="ai-slider" />
          </label>
        </div>

        <div class="ai-row">
          <div class="ai-row-info">
            <div class="ai-row-title">保存历史</div>
            <div class="ai-muted">对话只保存在这台电脑。</div>
          </div>
          <label class="ai-switch">
            <input
              type="checkbox"
              :checked="behavior.saveHistory"
              @change="
                persistBehavior({
                  ...behavior,
                  saveHistory: ($event.target as HTMLInputElement).checked,
                })
              "
            />
            <span class="ai-slider" />
          </label>
        </div>

        <div class="ai-row">
          <div class="ai-row-info">
            <div class="ai-row-title">清除历史</div>
            <div class="ai-muted">删除所有已保存的对话。</div>
          </div>
          <button
            v-if="!confirmClearOpen"
            type="button"
            class="ai-btn danger-soft"
            @click="confirmClearOpen = true"
          >
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M4.2 6h11.6M8 6V4.2h4V6M5.8 6l.7 10.2a1 1 0 0 0 1 .9h5a1 1 0 0 0 1-.9L14.2 6" />
            </svg>
            清除历史
          </button>
          <div v-else class="ai-row-actions">
            <button type="button" class="ai-btn soft" @click="confirmClearOpen = false">取消</button>
            <button type="button" class="ai-btn danger-solid" @click="handleClearHistory">确认清除</button>
          </div>
        </div>
      </div>
    </div>

    <AiProviderDialog
      :open="dialogOpen"
      :editing="editingProvider"
      :busy="savingProvider"
      :error="dialogError"
      @close="dialogOpen = false"
      @save="handleSaveProvider"
    />

    <AiImportDialog
      :open="importDialogOpen"
      @close="importDialogOpen = false"
      @imported="handleImported"
    />
  </section>
</template>

<style scoped>
.ai-settings {
  display: flex;
  flex-direction: column;
  gap: 18px;
}
.ai-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.ai-head h2 {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
}
.ai-notice {
  font-size: 12px;
  color: var(--accent, #2563eb);
}
.ai-group {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.ai-group-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--ink, #111827);
}
.ai-card {
  background: var(--panel, #fff);
  border: 1px solid color-mix(in srgb, var(--line, #e5e7eb) 88%, transparent);
  border-radius: 12px;
  overflow: hidden;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.02);
}
.ai-empty-row,
.ai-provider-row,
.ai-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 13px 16px;
}
.ai-list-card > .ai-row + .ai-row,
.ai-provider-row + .ai-provider-row,
.ai-provider-footer {
  border-top: 1px solid var(--line, #e5e7eb);
}
.ai-provider-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 10px 16px;
}
.ai-provider-meta,
.ai-row-info {
  min-width: 0;
  flex: 1;
}
.ai-provider-name {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.ai-row-title {
  font-size: 13.5px;
  font-weight: 600;
}
.ai-muted {
  font-size: 12px;
  color: var(--muted, #6b7280);
  margin-top: 2px;
}
.ai-tag {
  font-size: 11px;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--surface, #f3f4f6);
  color: var(--muted, #4b5563);
}
.ai-tag.ok {
  color: #15803d;
  background: rgba(21, 128, 61, 0.1);
}
.ai-row-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.ai-model-controls {
  display: flex;
  gap: 8px;
}
.ai-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 32px;
  padding: 0 13px;
  border-radius: 8px;
  border: 1px solid color-mix(in srgb, var(--line, #d1d5db) 92%, transparent);
  background: var(--panel, #fff);
  color: var(--ink, #111827);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.14s ease, border-color 0.14s ease, box-shadow 0.14s ease, transform 0.1s ease;
}
.ai-btn svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.75;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.ai-btn.soft {
  background: linear-gradient(180deg, var(--panel, #fff), color-mix(in srgb, var(--surface, #f3f4f6) 55%, var(--panel, #fff)));
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.04);
}
.ai-btn.soft:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--muted, #6b7280) 50%, var(--line, #d1d5db));
  background: var(--surface, #f3f4f6);
}
.ai-btn.primary {
  background: linear-gradient(180deg, color-mix(in srgb, var(--accent, #2563eb) 90%, #fff 10%), var(--accent, #2563eb));
  color: #fff;
  border-color: color-mix(in srgb, var(--accent, #2563eb) 85%, #000 15%);
  font-weight: 600;
  box-shadow: 0 1px 3px color-mix(in srgb, var(--accent, #2563eb) 28%, transparent), inset 0 1px 0 rgba(255, 255, 255, 0.18);
}
.ai-btn.primary:hover:not(:disabled) {
  filter: brightness(0.96);
  transform: translateY(-0.5px);
}
.ai-btn.danger-soft {
  background: color-mix(in srgb, var(--danger, #dc2626) 6%, var(--panel, #fff));
  color: var(--danger, #dc2626);
  border-color: color-mix(in srgb, var(--danger, #dc2626) 28%, var(--line, #e5e7eb));
}
.ai-btn.danger-soft:hover:not(:disabled) {
  background: color-mix(in srgb, var(--danger, #dc2626) 12%, var(--panel, #fff));
  border-color: color-mix(in srgb, var(--danger, #dc2626) 48%, var(--line, #e5e7eb));
}
.ai-btn.danger-solid {
  background: var(--danger, #dc2626);
  color: #fff;
  border-color: var(--danger, #dc2626);
  font-weight: 600;
}
.ai-btn:disabled {
  opacity: 0.5;
  cursor: default;
}
.ai-select {
  height: 32px;
  border: 1px solid color-mix(in srgb, var(--line, #d1d5db) 92%, transparent);
  border-radius: 8px;
  background: var(--bg, #f9fafb);
  color: var(--ink, #111827);
  padding: 0 10px;
  font-size: 12.5px;
  min-width: 150px;
}
.ai-seg-2,
.ai-seg-3,
.ai-seg-4 {
  display: inline-grid;
  gap: 3px;
  padding: 3px;
  border-radius: 9px;
  background: var(--surface, #f3f4f6);
  border: 1px solid color-mix(in srgb, var(--line, #e5e7eb) 85%, transparent);
}
.ai-seg-2 {
  grid-template-columns: repeat(2, minmax(76px, 1fr));
}
.ai-seg-3 {
  grid-template-columns: repeat(3, minmax(56px, 1fr));
}
.ai-seg-4 {
  grid-template-columns: repeat(4, minmax(52px, 1fr));
}
.ai-seg-btn {
  border: none;
  background: transparent;
  color: var(--muted, #6b7280);
  padding: 5px 10px;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.14s ease, color 0.14s ease, box-shadow 0.14s ease;
}
.ai-seg-btn.active {
  background: var(--panel, #fff);
  color: var(--ink, #111827);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}
.ai-stepper {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.ai-stepper button {
  width: 28px;
  height: 28px;
  border: 1px solid var(--line, #d1d5db);
  border-radius: 7px;
  background: var(--panel, #fff);
  color: var(--ink, #111827);
  cursor: pointer;
}
.ai-stepper span {
  min-width: 36px;
  text-align: center;
  font-size: 13px;
  font-weight: 600;
}
.ai-switch {
  position: relative;
  display: inline-block;
  width: 40px;
  height: 22px;
}
.ai-switch input {
  opacity: 0;
  width: 0;
  height: 0;
}
.ai-slider {
  position: absolute;
  inset: 0;
  background: #cbd5e1;
  border-radius: 999px;
  cursor: pointer;
  transition: background 0.18s;
}
.ai-slider::before {
  content: '';
  position: absolute;
  width: 18px;
  height: 18px;
  left: 2px;
  top: 2px;
  background: #fff;
  border-radius: 50%;
  transition: transform 0.18s;
}
.ai-switch input:checked + .ai-slider {
  background: #16a34a;
}
.ai-switch input:checked + .ai-slider::before {
  transform: translateX(18px);
}
</style>
