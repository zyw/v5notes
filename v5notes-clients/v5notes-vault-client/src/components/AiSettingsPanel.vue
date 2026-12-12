<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  clearAllAiHistory,
  DEFAULT_AI_BEHAVIOR,
  deleteAiProvider,
  fetchAiProviderModels,
  getAiBehaviorSettings,
  listAiProviders,
  probeAiProviderModel,
  probeAiProviderModels,
  saveAiBehaviorSettings,
  saveAiProvider,
  type AiBehaviorSettings,
  type AiModelProbeResult,
  type AiProviderPublic,
  type AiProviderSaveInput,
  type AiThinkingMode,
} from '../ai'
import AiImportDialog from './AiImportDialog.vue'
import AiProviderDialog from './AiProviderDialog.vue'
import ConfirmDialog from './ConfirmDialog.vue'

type ModelFilterTab = 'all' | 'ok' | 'failed' | 'enabled'
type ModelSortMode = 'default' | 'name' | 'latency' | 'enabled'

interface DefaultModelCandidate {
  key: string
  provider: AiProviderPublic
  model: string
}

const providers = ref<AiProviderPublic[]>([])
const behavior = ref<AiBehaviorSettings>({ ...DEFAULT_AI_BEHAVIOR })
const loading = ref(false)
const dialogOpen = ref(false)
const editingProvider = ref<AiProviderPublic | null>(null)
const savingProvider = ref(false)
const dialogError = ref<string | null>(null)
const fetchingId = ref<string | null>(null)
const probingId = ref<string | null>(null)
const probingSingleKey = ref<string | null>(null)
const probeResultsByProvider = ref<Record<string, Record<string, AiModelProbeResult>>>({})
const modelStatusByProvider = ref<Record<string, string>>({})
const selectedProviderId = ref<string | null>(null)
const modelSearchQuery = ref('')
const modelFilterTab = ref<ModelFilterTab>('all')
const modelSortMode = ref<ModelSortMode>('default')
const newModelName = ref('')
const notice = ref<string | null>(null)
const confirmClearOpen = ref(false)
const importDialogOpen = ref(false)
const deletingProvider = ref<AiProviderPublic | null>(null)
const deletingProviderBusy = ref(false)

const defaultModelOpen = ref(false)
const defaultModelSearch = ref('')
const defaultModelHighlight = ref(0)
const defaultModelDropdownRef = ref<HTMLElement | null>(null)
const defaultModelSearchInputRef = ref<HTMLInputElement | null>(null)

function showNotice(msg: string) {
  notice.value = msg
  setTimeout(() => {
    if (notice.value === msg) notice.value = null
  }, 2800)
}

async function refresh() {
  loading.value = true
  try {
    const [list, cfg] = await Promise.all([listAiProviders(), getAiBehaviorSettings()])
    providers.value = list
    behavior.value = cfg
    if (!selectedProviderId.value || !list.some(p => p.id === selectedProviderId.value)) {
      selectedProviderId.value =
        list.find(p => p.id === cfg.activeProviderId)?.id ?? list[0]?.id ?? null
    }
  } catch (error) {
    showNotice(error instanceof Error ? error.message : String(error))
  } finally {
    loading.value = false
  }
}

function handleDocumentMouseDown(ev: MouseEvent) {
  if (!defaultModelOpen.value) return
  const target = ev.target as Node | null
  if (defaultModelDropdownRef.value && target && !defaultModelDropdownRef.value.contains(target)) {
    defaultModelOpen.value = false
  }
}

function handleDocumentKeyDown(ev: KeyboardEvent) {
  if (ev.key === 'Escape' && defaultModelOpen.value) {
    defaultModelOpen.value = false
  }
}

onMounted(() => {
  void refresh()
  document.addEventListener('mousedown', handleDocumentMouseDown)
  document.addEventListener('keydown', handleDocumentKeyDown)
})

onBeforeUnmount(() => {
  document.removeEventListener('mousedown', handleDocumentMouseDown)
  document.removeEventListener('keydown', handleDocumentKeyDown)
})

const defaultModelCandidates = computed<DefaultModelCandidate[]>(() => {
  const items: DefaultModelCandidate[] = []
  for (const provider of providers.value) {
    if (!provider.enabled) continue
    const disabled = new Set(provider.disabledModels)
    for (const model of provider.models) {
      if (disabled.has(model)) continue
      items.push({
        key: `${provider.id}::${model}`,
        provider,
        model,
      })
    }
  }
  return items
})

const filteredDefaultModels = computed<DefaultModelCandidate[]>(() => {
  const q = defaultModelSearch.value.trim().toLowerCase()
  if (!q) return defaultModelCandidates.value
  return defaultModelCandidates.value.filter(
    item =>
      item.model.toLowerCase().includes(q) || item.provider.name.toLowerCase().includes(q),
  )
})

const activeDefaultEntry = computed<DefaultModelCandidate | null>(() => {
  const pid = behavior.value.activeProviderId
  const mid = behavior.value.activeModel
  if (pid && mid) {
    const exact = defaultModelCandidates.value.find(
      item => item.provider.id === pid && item.model === mid,
    )
    if (exact) return exact
    const p = providers.value.find(item => item.id === pid)
    if (p) {
      return { key: `${p.id}::${mid}`, provider: p, model: mid }
    }
  }
  return defaultModelCandidates.value[0] ?? null
})

function toggleDefaultModelMenu() {
  defaultModelOpen.value = !defaultModelOpen.value
  if (defaultModelOpen.value) {
    defaultModelSearch.value = ''
    defaultModelHighlight.value = 0
    void nextTick(() => {
      defaultModelSearchInputRef.value?.focus()
    })
  }
}

function onDefaultModelKeyDown(ev: KeyboardEvent) {
  const list = filteredDefaultModels.value
  if (!list.length) return
  if (ev.key === 'ArrowDown') {
    ev.preventDefault()
    defaultModelHighlight.value = (defaultModelHighlight.value + 1) % list.length
  } else if (ev.key === 'ArrowUp') {
    ev.preventDefault()
    defaultModelHighlight.value = (defaultModelHighlight.value - 1 + list.length) % list.length
  } else if (ev.key === 'Enter') {
    ev.preventDefault()
    const picked = list[defaultModelHighlight.value]
    if (picked) {
      void selectDefaultModel(picked)
    }
  }
}

async function selectDefaultModel(item: DefaultModelCandidate) {
  defaultModelOpen.value = false
  await handleSetDefaultModel(item.provider, item.model)
}

const selectedProvider = computed(() => {
  if (!providers.value.length) return null
  return (
    providers.value.find(p => p.id === selectedProviderId.value) ??
    providers.value.find(p => p.id === behavior.value.activeProviderId) ??
    providers.value[0]
  )
})

const selectedDisabledSet = computed(
  () => new Set(selectedProvider.value?.disabledModels ?? []),
)

const selectedCustomSet = computed(
  () => new Set(selectedProvider.value?.customModels ?? []),
)

const selectedEnabledModelCount = computed(() => {
  const p = selectedProvider.value
  if (!p) return 0
  return p.models.filter(m => !selectedDisabledSet.value.has(m)).length
})

const selectedProbeMap = computed(() => {
  const p = selectedProvider.value
  if (!p) return {} as Record<string, AiModelProbeResult>
  return probeResultsByProvider.value[p.id] ?? {}
})

const selectedStatusText = computed(() => {
  const p = selectedProvider.value
  if (!p) return ''
  return modelStatusByProvider.value[p.id] ?? ''
})

const okModelCount = computed(() => {
  const p = selectedProvider.value
  if (!p) return 0
  const map = selectedProbeMap.value
  return p.models.filter(m => map[m]?.ok === true).length
})

const failedModelCount = computed(() => {
  const p = selectedProvider.value
  if (!p) return 0
  const map = selectedProbeMap.value
  return p.models.filter(m => map[m] && !map[m].ok).length
})

const filteredModels = computed(() => {
  const p = selectedProvider.value
  if (!p) return []
  const query = modelSearchQuery.value.trim().toLowerCase()
  const disabled = selectedDisabledSet.value
  const probeMap = selectedProbeMap.value

  let list = p.models.filter(model => {
    if (query && !model.toLowerCase().includes(query)) return false
    if (modelFilterTab.value === 'ok') return probeMap[model]?.ok === true
    if (modelFilterTab.value === 'failed') return Boolean(probeMap[model] && !probeMap[model].ok)
    if (modelFilterTab.value === 'enabled') return !disabled.has(model)
    return true
  })

  if (modelSortMode.value === 'name') {
    list = [...list].sort((a, b) => a.localeCompare(b))
  } else if (modelSortMode.value === 'latency') {
    list = [...list].sort((a, b) => {
      const pa = probeMap[a]
      const pb = probeMap[b]
      const la = pa?.ok ? pa.latencyMs : Number.MAX_SAFE_INTEGER
      const lb = pb?.ok ? pb.latencyMs : Number.MAX_SAFE_INTEGER
      return la - lb || a.localeCompare(b)
    })
  } else if (modelSortMode.value === 'enabled') {
    list = [...list].sort((a, b) => {
      const ea = disabled.has(a) ? 1 : 0
      const eb = disabled.has(b) ? 1 : 0
      return ea - eb || a.localeCompare(b)
    })
  }

  return list
})

function providerBrandKind(p: AiProviderPublic): 'deepseek' | 'qwen' | 'plug' {
  const hay = `${p.preset} ${p.name} ${p.baseUrl}`.toLowerCase()
  if (hay.includes('deepseek')) return 'deepseek'
  if (hay.includes('qwen') || hay.includes('dashscope') || hay.includes('qianwen')) return 'qwen'
  return 'plug'
}

function providerShortSub(p: AiProviderPublic): string {
  const keyText = p.hasApiKey ? '已配密钥' : '无密钥'
  return `${p.models.length} 个模型 · ${keyText}`
}

function providerMetaLine(p: AiProviderPublic): string {
  const parts: string[] = [
    p.apiType === 'anthropic' ? 'Anthropic' : 'OpenAI 兼容',
    p.baseUrl,
  ]
  if (p.hasApiKey) {
    parts.push('已保存密钥')
  } else {
    parts.push('未保存密钥')
  }
  return parts.join(' · ')
}

function selectProvider(p: AiProviderPublic) {
  selectedProviderId.value = p.id
  modelSearchQuery.value = ''
  modelFilterTab.value = 'all'
  newModelName.value = ''
}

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

function buildProviderSavePayload(
  provider: AiProviderPublic,
  overrides: Partial<AiProviderSaveInput> = {},
): AiProviderSaveInput {
  return {
    id: provider.id,
    preset: provider.preset,
    name: provider.name,
    apiType: provider.apiType,
    baseUrl: provider.baseUrl,
    modelsUrl: provider.modelsUrl ?? null,
    proxyUrl: provider.proxyUrl ?? null,
    requestFormat: provider.requestFormat,
    enabled: provider.enabled,
    models: provider.models,
    customModels: provider.customModels ?? [],
    disabledModels: provider.disabledModels,
    modelThinking: provider.modelThinking ?? {},
    defaultModel: provider.defaultModel ?? null,
    ...overrides,
  }
}

async function handleSaveProvider(input: AiProviderSaveInput) {
  savingProvider.value = true
  dialogError.value = null
  try {
    const saved = await saveAiProvider(input)
    await refresh()
    selectedProviderId.value = saved.id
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

async function handleToggleProviderEnabled(provider: AiProviderPublic, enabled: boolean) {
  try {
    await saveAiProvider(buildProviderSavePayload(provider, { enabled }))
    await refresh()
  } catch (error) {
    showNotice(error instanceof Error ? error.message : String(error))
  }
}

function requestDeleteProvider(provider: AiProviderPublic) {
  deletingProvider.value = provider
}

async function confirmDeleteProvider() {
  const provider = deletingProvider.value
  if (!provider || deletingProviderBusy.value) return
  deletingProviderBusy.value = true
  try {
    await deleteAiProvider(provider.id)
    deletingProvider.value = null
    await refresh()
    showNotice(`已移除服务商「${provider.name}」`)
  } catch (error) {
    showNotice(error instanceof Error ? error.message : String(error))
  } finally {
    deletingProviderBusy.value = false
  }
}

async function handleFetchModels(provider: AiProviderPublic) {
  fetchingId.value = provider.id
  try {
    const models = await fetchAiProviderModels(provider.id)
    await refresh()
    const customCount = provider.customModels?.length ?? 0
    modelStatusByProvider.value = {
      ...modelStatusByProvider.value,
      [provider.id]:
        customCount > 0
          ? `已获取 ${models.length} 个模型（已保留 ${customCount} 个手动添加的模型）。`
          : `找到 ${models.length} 个模型。`,
    }
    showNotice(`已获取 ${models.length} 个模型`)
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    modelStatusByProvider.value = {
      ...modelStatusByProvider.value,
      [provider.id]: `获取模型失败：${msg}`,
    }
    showNotice(msg)
  } finally {
    fetchingId.value = null
  }
}

async function handleProbeAllModels(provider: AiProviderPublic) {
  if (!provider.models.length) return
  probingId.value = provider.id
  try {
    const results = await probeAiProviderModels(provider.id)
    const map: Record<string, AiModelProbeResult> = {}
    let okCount = 0
    for (const r of results) {
      map[r.model] = r
      if (r.ok) okCount += 1
    }
    probeResultsByProvider.value = {
      ...probeResultsByProvider.value,
      [provider.id]: map,
    }
    const failCount = results.length - okCount
    modelStatusByProvider.value = {
      ...modelStatusByProvider.value,
      [provider.id]: `探测完成：可用 ${okCount} 个，失败 ${failCount} 个。`,
    }
    showNotice(`探测完成：${okCount}/${results.length} 个模型可用`)
  } catch (error) {
    showNotice(error instanceof Error ? error.message : String(error))
  } finally {
    probingId.value = null
  }
}

async function handleProbeSingleModel(provider: AiProviderPublic, model: string) {
  const key = `${provider.id}:${model}`
  probingSingleKey.value = key
  try {
    const result = await probeAiProviderModel(provider.id, model)
    probeResultsByProvider.value = {
      ...probeResultsByProvider.value,
      [provider.id]: {
        ...(probeResultsByProvider.value[provider.id] ?? {}),
        [model]: result,
      },
    }
    showNotice(
      result.ok
        ? `「${model}」可用（${result.latencyMs}ms）`
        : `「${model}」测速失败：${result.error || '不可用'}`,
    )
  } catch (error) {
    showNotice(error instanceof Error ? error.message : String(error))
  } finally {
    if (probingSingleKey.value === key) {
      probingSingleKey.value = null
    }
  }
}

function getThinkingMode(provider: AiProviderPublic, model: string): AiThinkingMode {
  const mode = provider.modelThinking?.[model]
  return mode === 'on' || mode === 'off' ? mode : 'auto'
}

function thinkingModeLabel(mode: AiThinkingMode): string {
  if (mode === 'on') return '思考: 开启'
  if (mode === 'off') return '思考: 关闭'
  return '思考: 自动'
}

async function handleCycleThinkingMode(provider: AiProviderPublic, model: string) {
  const current = getThinkingMode(provider, model)
  const next: AiThinkingMode = current === 'auto' ? 'on' : current === 'on' ? 'off' : 'auto'
  const nextMap: Record<string, AiThinkingMode> = {
    ...(provider.modelThinking ?? {}),
    [model]: next,
  }
  try {
    await saveAiProvider(buildProviderSavePayload(provider, { modelThinking: nextMap }))
    await refresh()
  } catch (error) {
    showNotice(error instanceof Error ? error.message : String(error))
  }
}

async function handleToggleModelEnabled(provider: AiProviderPublic, model: string, enabled: boolean) {
  const nextDisabled = new Set(provider.disabledModels)
  if (enabled) nextDisabled.delete(model)
  else nextDisabled.add(model)
  try {
    await saveAiProvider(
      buildProviderSavePayload(provider, { disabledModels: Array.from(nextDisabled) }),
    )
    await refresh()
  } catch (error) {
    showNotice(error instanceof Error ? error.message : String(error))
  }
}

async function handleSetDefaultModel(provider: AiProviderPublic, model: string) {
  try {
    const nextDisabled = provider.disabledModels.filter(m => m !== model)
    await saveAiProvider(
      buildProviderSavePayload(provider, {
        enabled: true,
        disabledModels: nextDisabled,
        defaultModel: model,
      }),
    )
    await persistBehavior({
      ...behavior.value,
      activeProviderId: provider.id,
      activeModel: model,
    })
    await refresh()
    showNotice(`已设「${model}」为默认模型`)
  } catch (error) {
    showNotice(error instanceof Error ? error.message : String(error))
  }
}

async function handleAddCustomModel(provider: AiProviderPublic) {
  const name = newModelName.value.trim()
  if (!name) return
  if (provider.models.includes(name)) {
    if (!(provider.customModels ?? []).includes(name)) {
      const nextCustom = [...(provider.customModels ?? []), name]
      await saveAiProvider(buildProviderSavePayload(provider, { customModels: nextCustom }))
      await refresh()
      showNotice(`已将「${name}」标记为手动保留模型`)
    } else {
      showNotice(`模型「${name}」已存在`)
    }
    newModelName.value = ''
    return
  }
  const nextModels = [...provider.models, name]
  const nextCustom = Array.from(new Set([...(provider.customModels ?? []), name]))
  const nextDisabled = provider.disabledModels.filter(m => m !== name)
  try {
    await saveAiProvider(
      buildProviderSavePayload(provider, {
        models: nextModels,
        customModels: nextCustom,
        disabledModels: nextDisabled,
        defaultModel: provider.defaultModel ?? name,
      }),
    )
    newModelName.value = ''
    await refresh()
    modelStatusByProvider.value = {
      ...modelStatusByProvider.value,
      [provider.id]: `已添加自定义模型「${name}」（刷新模型列表时会自动保留）。`,
    }
  } catch (error) {
    showNotice(error instanceof Error ? error.message : String(error))
  }
}

async function handleRemoveCustomModel(provider: AiProviderPublic, model: string) {
  const nextModels = provider.models.filter(m => m !== model)
  const nextCustom = (provider.customModels ?? []).filter(m => m !== model)
  const nextDisabled = provider.disabledModels.filter(m => m !== model)
  const nextDefault = provider.defaultModel === model ? (nextModels[0] ?? null) : provider.defaultModel
  try {
    await saveAiProvider(
      buildProviderSavePayload(provider, {
        models: nextModels,
        customModels: nextCustom,
        disabledModels: nextDisabled,
        defaultModel: nextDefault ?? null,
      }),
    )
    if (behavior.value.activeProviderId === provider.id && behavior.value.activeModel === model) {
      await persistBehavior({
        ...behavior.value,
        activeModel: nextDefault ?? null,
      })
    }
    await refresh()
    showNotice(`已移除自定义模型「${model}」`)
  } catch (error) {
    showNotice(error instanceof Error ? error.message : String(error))
  }
}

function isDefaultModel(provider: AiProviderPublic, model: string): boolean {
  if (behavior.value.activeProviderId === provider.id && behavior.value.activeModel) {
    return behavior.value.activeModel === model
  }
  return provider.defaultModel === model
}

async function handleImported(count: number) {
  await refresh()
  if (count > 0) {
    showNotice(`已导入 ${count} 个服务商`)
  }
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
      <div class="ai-group-title">默认回复模型</div>
      <div class="ai-card ai-default-card">
        <div class="ai-row ai-default-row">
          <div class="ai-row-info">
            <div class="ai-row-title">当前默认模型</div>
            <div class="ai-muted">新建 AI 对话时默认使用此模型，也可在对话框底部临时切换。</div>
          </div>

          <div ref="defaultModelDropdownRef" class="ai-combobox" :class="{ open: defaultModelOpen }">
            <button
              type="button"
              class="ai-combobox-trigger"
              aria-haspopup="listbox"
              :aria-expanded="defaultModelOpen"
              :disabled="!defaultModelCandidates.length"
              @click="toggleDefaultModelMenu"
            >
              <span v-if="activeDefaultEntry" class="ai-combobox-current" :title="`${activeDefaultEntry.model} · ${activeDefaultEntry.provider.name}`">
                <span
                  class="ai-brand-dot"
                  :class="providerBrandKind(activeDefaultEntry.provider)"
                  aria-hidden="true"
                />
                <span class="ai-combobox-copy">
                  <span class="ai-combobox-model">{{ activeDefaultEntry.model }}</span>
                  <span class="ai-combobox-provider">{{ activeDefaultEntry.provider.name }}</span>
                </span>
              </span>
              <span v-else class="ai-combobox-placeholder">
                {{ providers.length ? '请先启用至少一个模型' : '请先添加服务商' }}
              </span>
              <svg class="ai-combobox-chevron" viewBox="0 0 20 20" aria-hidden="true">
                <path d="m6 8 4 4 4-4" />
              </svg>
            </button>

            <div
              v-if="defaultModelOpen"
              class="ai-combobox-menu"
              role="listbox"
              aria-label="选择默认回复模型"
            >
              <div class="ai-combobox-search">
                <svg viewBox="0 0 20 20" aria-hidden="true">
                  <circle cx="9" cy="9" r="5.5" />
                  <path d="m13.5 13.5 3.2 3.2" />
                </svg>
                <input
                  ref="defaultModelSearchInputRef"
                  v-model="defaultModelSearch"
                  type="text"
                  placeholder="搜索模型或服务商…"
                  aria-label="搜索默认模型"
                  @input="defaultModelHighlight = 0"
                  @keydown="onDefaultModelKeyDown"
                />
              </div>

              <div class="ai-combobox-list">
                <div v-if="!filteredDefaultModels.length" class="ai-combobox-empty">
                  没有匹配的已启用模型
                </div>
                <button
                  v-for="(item, idx) in filteredDefaultModels"
                  :key="item.key"
                  type="button"
                  role="option"
                  class="ai-combobox-option"
                  :class="{
                    active:
                      behavior.activeProviderId === item.provider.id &&
                      behavior.activeModel === item.model,
                    highlighted: idx === defaultModelHighlight,
                  }"
                  :aria-selected="
                    behavior.activeProviderId === item.provider.id &&
                    behavior.activeModel === item.model
                  "
                  @mouseenter="defaultModelHighlight = idx"
                  @click="selectDefaultModel(item)"
                >
                  <span class="ai-combobox-opt-left">
                    <span
                      class="ai-brand-dot"
                      :class="providerBrandKind(item.provider)"
                      aria-hidden="true"
                    />
                    <span class="ai-combobox-opt-copy">
                      <span class="ai-combobox-opt-model">{{ item.model }}</span>
                      <span class="ai-combobox-opt-provider">{{ item.provider.name }}</span>
                    </span>
                  </span>
                  <svg
                    v-if="
                      behavior.activeProviderId === item.provider.id &&
                      behavior.activeModel === item.model
                    "
                    class="ai-combobox-check"
                    viewBox="0 0 20 20"
                    aria-hidden="true"
                  >
                    <path d="m5 10.5 3.2 3.2L15 6.8" />
                  </svg>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="ai-group">
      <div class="ai-group-title">服务商与模型</div>
      <div class="ai-workbench">
        <aside class="ai-card ai-master-pane" aria-label="服务商列表">
          <div class="ai-pane-head">
            <span class="ai-pane-title">服务商 ({{ providers.length }})</span>
          </div>

          <div v-if="!providers.length" class="ai-master-empty">
            <span class="ai-muted">还没有服务商，添加一个即可使用助手。</span>
          </div>
          <div v-else class="ai-provider-list">
            <div
              v-for="p in providers"
              :key="p.id"
              class="ai-provider-item"
              :class="{ selected: selectedProvider?.id === p.id, disabled: !p.enabled }"
              @click="selectProvider(p)"
            >
              <span class="ai-brand-icon" :class="providerBrandKind(p)" aria-hidden="true">
                <svg v-if="providerBrandKind(p) === 'deepseek'" viewBox="0 0 24 24">
                  <path d="M4 13.5c1.6-4.4 5.5-7 10.5-6.5 2.4.2 4.3 1.4 5.5 3.3-1.4.2-2.6.8-3.4 1.8.8.4 1.4 1.2 1.6 2.2-1.8 2.4-5.1 3.7-8.7 3.2-2.6-.3-4.6-1.8-5.5-4Z" />
                  <circle cx="13.5" cy="11.2" r="1" fill="currentColor" stroke="none" />
                </svg>
                <svg v-else-if="providerBrandKind(p) === 'qwen'" viewBox="0 0 24 24">
                  <polygon points="12,3 20,7.5 20,16.5 12,21 4,16.5 4,7.5" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
                <svg v-else viewBox="0 0 24 24">
                  <path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0V8ZM12 17v4" />
                </svg>
              </span>

              <div class="ai-provider-meta">
                <div class="ai-provider-name" :title="p.name">
                  <strong>{{ p.name }}</strong>
                </div>
                <div class="ai-provider-sub">{{ providerShortSub(p) }}</div>
              </div>

              <div class="ai-provider-item-actions" @click.stop>
                <label class="ai-switch small" :title="p.enabled ? '已启用' : '已停用'">
                  <input
                    type="checkbox"
                    :checked="p.enabled"
                    @change="
                      handleToggleProviderEnabled(p, ($event.target as HTMLInputElement).checked)
                    "
                  />
                  <span class="ai-slider" />
                </label>
              </div>
            </div>
          </div>

          <div class="ai-master-footer">
            <button type="button" class="ai-btn soft" @click="importDialogOpen = true">导入</button>
            <button type="button" class="ai-btn dark" @click="openAdd">添加服务商</button>
          </div>
        </aside>

        <div class="ai-card ai-detail-pane" aria-label="模型管理">
          <div v-if="!selectedProvider" class="ai-detail-empty">
            <span class="ai-muted">在左侧选择或添加一个服务商后，即可管理其模型。</span>
          </div>
          <template v-else>
            <div class="ai-detail-head">
              <div class="ai-row-info">
                <div class="ai-detail-title-row">
                  <div class="ai-row-title" :title="selectedProvider.name">{{ selectedProvider.name }}</div>
                  <div class="ai-detail-title-actions">
                    <button
                      type="button"
                      class="ai-icon-mini"
                      title="编辑服务商"
                      aria-label="编辑服务商"
                      @click="openEdit(selectedProvider)"
                    >
                      <svg viewBox="0 0 20 20" aria-hidden="true">
                        <path d="m13.5 3.5 3 3-9.2 9.2H4.3v-3l9.2-9.2Z" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      class="ai-icon-mini is-danger"
                      title="删除服务商"
                      aria-label="删除服务商"
                      @click="requestDeleteProvider(selectedProvider)"
                    >
                      <svg viewBox="0 0 20 20" aria-hidden="true">
                        <path d="M4.5 6h11M8 6V4.2h4V6M6 6l.7 10a1 1 0 0 0 1 .9h4.6a1 1 0 0 0 1-.9L14 6" />
                      </svg>
                    </button>
                  </div>
                </div>
                <div class="ai-muted ai-detail-sub" :title="providerMetaLine(selectedProvider)">
                  {{ providerMetaLine(selectedProvider) }} · 共 {{ selectedProvider.models.length }} 个模型，已启用 {{ selectedEnabledModelCount }} 个
                </div>
              </div>
              <div class="ai-row-actions">
                <button
                  type="button"
                  class="ai-btn soft compact"
                  :disabled="probingId === selectedProvider.id || !selectedProvider.models.length"
                  @click="handleProbeAllModels(selectedProvider)"
                >
                  {{ probingId === selectedProvider.id ? '探测中…' : '探测全部' }}
                </button>
                <button
                  type="button"
                  class="ai-btn soft compact"
                  :disabled="fetchingId === selectedProvider.id"
                  @click="handleFetchModels(selectedProvider)"
                >
                  {{ fetchingId === selectedProvider.id ? '获取中…' : '获取模型' }}
                </button>
              </div>
            </div>

            <div v-if="selectedStatusText" class="ai-model-status">
              {{ selectedStatusText }}
            </div>

            <div v-if="selectedProvider.models.length" class="ai-model-toolbar">
              <div class="ai-model-search">
                <svg viewBox="0 0 20 20" aria-hidden="true">
                  <circle cx="9" cy="9" r="5.5" />
                  <path d="m13.5 13.5 3.2 3.2" />
                </svg>
                <input
                  v-model="modelSearchQuery"
                  type="text"
                  placeholder="搜索当前服务商的模型"
                  aria-label="搜索模型"
                />
              </div>

              <div class="ai-model-filter-row">
                <div class="ai-filter-tabs" role="tablist" aria-label="模型筛选">
                  <button
                    type="button"
                    class="ai-filter-tab"
                    :class="{ active: modelFilterTab === 'all' }"
                    @click="modelFilterTab = 'all'"
                  >
                    全部 ({{ selectedProvider.models.length }})
                  </button>
                  <button
                    type="button"
                    class="ai-filter-tab"
                    :class="{ active: modelFilterTab === 'ok' }"
                    @click="modelFilterTab = 'ok'"
                  >
                    可用 ({{ okModelCount }})
                  </button>
                  <button
                    type="button"
                    class="ai-filter-tab"
                    :class="{ active: modelFilterTab === 'failed' }"
                    @click="modelFilterTab = 'failed'"
                  >
                    失败 ({{ failedModelCount }})
                  </button>
                  <button
                    type="button"
                    class="ai-filter-tab"
                    :class="{ active: modelFilterTab === 'enabled' }"
                    @click="modelFilterTab = 'enabled'"
                  >
                    已启用
                  </button>
                </div>

                <select
                  v-model="modelSortMode"
                  class="ai-sort-select"
                  aria-label="模型排序"
                >
                  <option value="default">默认</option>
                  <option value="name">名称 A-Z</option>
                  <option value="latency">速度最快</option>
                  <option value="enabled">已启用优先</option>
                </select>
              </div>
            </div>

            <div v-if="selectedProvider.models.length" class="ai-model-list">
              <div v-if="!filteredModels.length" class="ai-model-empty">
                没有匹配的模型
              </div>
              <div
                v-for="model in filteredModels"
                :key="model"
                class="ai-model-row"
                :class="{ muted: selectedDisabledSet.has(model) }"
              >
                <div class="ai-model-left">
                  <span class="ai-model-id">{{ model }}</span>
                  <span
                    v-if="selectedCustomSet.has(model)"
                    class="ai-tag custom"
                    title="手动添加的模型，刷新模型列表时会自动保留"
                  >
                    手动
                  </span>
                  <button
                    type="button"
                    class="ai-think-pill"
                    :class="getThinkingMode(selectedProvider, model)"
                    title="点击切换思考模式（自动 / 开启 / 关闭）"
                    @click="handleCycleThinkingMode(selectedProvider, model)"
                  >
                    {{ thinkingModeLabel(getThinkingMode(selectedProvider, model)) }}
                  </button>
                  <span
                    v-if="selectedProbeMap[model]"
                    class="ai-tag"
                    :class="selectedProbeMap[model].ok ? 'ok' : 'err'"
                    :title="selectedProbeMap[model].error || ''"
                  >
                    {{
                      selectedProbeMap[model].ok
                        ? `${selectedProbeMap[model].latencyMs}ms`
                        : '失败'
                    }}
                  </span>
                </div>
                <div class="ai-row-actions">
                  <button
                    type="button"
                    class="ai-btn soft compact"
                    :disabled="
                      probingId === selectedProvider.id ||
                      probingSingleKey === `${selectedProvider.id}:${model}`
                    "
                    @click="handleProbeSingleModel(selectedProvider, model)"
                  >
                    {{
                      probingSingleKey === `${selectedProvider.id}:${model}`
                        ? '测速中…'
                        : '测速'
                    }}
                  </button>
                  <button
                    type="button"
                    class="ai-btn soft compact"
                    :class="{ 'default-active': isDefaultModel(selectedProvider, model) }"
                    :disabled="isDefaultModel(selectedProvider, model)"
                    @click="handleSetDefaultModel(selectedProvider, model)"
                  >
                    {{ isDefaultModel(selectedProvider, model) ? '默认模型' : '设为默认' }}
                  </button>
                  <button
                    v-if="selectedCustomSet.has(model)"
                    type="button"
                    class="ai-icon-mini is-danger"
                    title="移除手动添加的模型"
                    aria-label="移除手动添加的模型"
                    @click="handleRemoveCustomModel(selectedProvider, model)"
                  >
                    <svg viewBox="0 0 20 20" aria-hidden="true">
                      <path d="M5 5l10 10M15 5 5 15" />
                    </svg>
                  </button>
                  <label class="ai-switch small">
                    <input
                      type="checkbox"
                      :checked="!selectedDisabledSet.has(model)"
                      @change="
                        handleToggleModelEnabled(
                          selectedProvider,
                          model,
                          ($event.target as HTMLInputElement).checked,
                        )
                      "
                    />
                    <span class="ai-slider" />
                  </label>
                </div>
              </div>
            </div>
            <div v-else class="ai-detail-no-models">
              <span>暂无模型，点击右上角「获取模型」或直接在下方手动添加。</span>
            </div>

            <form
              class="ai-model-add-row"
              @submit.prevent="handleAddCustomModel(selectedProvider)"
            >
              <input
                v-model="newModelName"
                type="text"
                class="ai-model-add-input"
                placeholder="输入模型名称（刷新模型列表时会自动保留）"
                aria-label="模型名称"
              />
              <button
                type="submit"
                class="ai-btn soft"
                :disabled="!newModelName.trim()"
              >
                添加模型
              </button>
            </form>
          </template>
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

    <ConfirmDialog
      :open="!!deletingProvider"
      title="删除服务商"
      :message="
        deletingProvider
          ? `确定要删除服务商「${deletingProvider.name}」吗？其保存在本机凭据文件中的 API 密钥和模型配置也会一并移除，此操作不可撤销。`
          : ''
      "
      confirm-label="删除"
      :danger="true"
      :busy="deletingProviderBusy"
      @cancel="deletingProvider = null"
      @confirm="confirmDeleteProvider"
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
.ai-default-card {
  overflow: visible;
}
.ai-default-row {
  flex-wrap: wrap;
}
.ai-combobox {
  position: relative;
  width: min(380px, 100%);
  flex-shrink: 0;
}
.ai-combobox-trigger {
  width: 100%;
  min-height: 44px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 6px 12px;
  border-radius: 9px;
  border: 1px solid color-mix(in srgb, var(--line, #d1d5db) 92%, transparent);
  background: var(--surface, #f9fafb);
  color: var(--ink, #111827);
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
  transition: border-color 0.14s ease, background 0.14s ease, box-shadow 0.14s ease;
}
.ai-combobox-trigger:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--muted, #6b7280) 45%, var(--line, #d1d5db));
  background: var(--panel, #fff);
}
.ai-combobox.open .ai-combobox-trigger {
  border-color: var(--accent, #2563eb);
  background: var(--panel, #fff);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent, #2563eb) 14%, transparent);
}
.ai-combobox-trigger:disabled {
  opacity: 0.6;
  cursor: default;
}
.ai-combobox-current {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
}
.ai-combobox-copy {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  flex: 1;
}
.ai-combobox-model {
  font-weight: 600;
  line-height: 1.3;
  color: var(--ink, #111827);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ai-combobox-provider {
  font-size: 11px;
  line-height: 1.25;
  color: var(--muted, #6b7280);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ai-combobox-placeholder {
  color: var(--muted, #6b7280);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ai-combobox-chevron {
  width: 15px;
  height: 15px;
  flex-shrink: 0;
  fill: none;
  stroke: var(--muted, #6b7280);
  stroke-width: 1.9;
  stroke-linecap: round;
  stroke-linejoin: round;
  transition: transform 0.16s ease;
}
.ai-combobox.open .ai-combobox-chevron {
  transform: rotate(180deg);
}
.ai-combobox-menu {
  position: absolute;
  right: 0;
  top: calc(100% + 6px);
  width: max(100%, 400px);
  z-index: 40;
  background: var(--panel, #fff);
  border: 1px solid color-mix(in srgb, var(--line, #e5e7eb) 95%, transparent);
  border-radius: 11px;
  box-shadow: 0 14px 34px rgba(15, 23, 42, 0.14), 0 2px 6px rgba(15, 23, 42, 0.06);
  overflow: hidden;
}
.ai-combobox-search {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 11px;
  border-bottom: 1px solid var(--line, #e5e7eb);
  color: var(--muted, #6b7280);
}
.ai-combobox-search svg {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
}
.ai-combobox-search input {
  flex: 1;
  min-width: 0;
  border: none;
  background: transparent;
  color: var(--ink, #111827);
  font-size: 12.5px;
  outline: none;
}
.ai-combobox-list {
  max-height: 294px;
  overflow-y: auto;
  padding: 4px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.ai-combobox-empty {
  padding: 16px 12px;
  text-align: center;
  font-size: 12px;
  color: var(--muted, #6b7280);
}
.ai-combobox-option {
  width: 100%;
  min-height: 42px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 6px 10px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--ink, #111827);
  text-align: left;
  cursor: pointer;
  transition: background 0.1s ease;
}
.ai-combobox-option.highlighted,
.ai-combobox-option:hover {
  background: var(--surface, #f3f4f6);
}
.ai-combobox-option.active {
  background: color-mix(in srgb, var(--accent, #2563eb) 9%, var(--surface, #f3f4f6));
}
.ai-combobox-opt-left {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
  flex: 1;
}
.ai-combobox-opt-copy {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  flex: 1;
}
.ai-combobox-opt-model {
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.3;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ai-combobox-option.active .ai-combobox-opt-model {
  font-weight: 600;
}
.ai-combobox-opt-provider {
  font-size: 11px;
  line-height: 1.25;
  color: var(--muted, #6b7280);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ai-combobox-check {
  width: 15px;
  height: 15px;
  flex-shrink: 0;
  fill: none;
  stroke: var(--accent, #2563eb);
  stroke-width: 2.1;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.ai-brand-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
  background: #64748b;
}
.ai-brand-dot.deepseek {
  background: #3b82f6;
}
.ai-brand-dot.qwen {
  background: #6366f1;
}

.ai-workbench {
  display: grid;
  grid-template-columns: 304px minmax(0, 1fr);
  gap: 14px;
  align-items: stretch;
}
.ai-master-pane {
  display: flex;
  flex-direction: column;
  min-height: 380px;
}
.ai-pane-head {
  padding: 11px 14px;
  border-bottom: 1px solid var(--line, #e5e7eb);
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.ai-pane-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ink, #111827);
}
.ai-provider-list {
  flex: 1;
  max-height: 440px;
  overflow-y: auto;
}
.ai-master-empty {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px 14px;
  text-align: center;
}
.ai-provider-item {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 10px 12px;
  cursor: pointer;
  border-bottom: 1px solid color-mix(in srgb, var(--line, #e5e7eb) 70%, transparent);
  transition: background 0.12s ease;
}
.ai-provider-item:last-child {
  border-bottom: none;
}
.ai-provider-item:hover {
  background: color-mix(in srgb, var(--surface, #f3f4f6) 65%, transparent);
}
.ai-provider-item.selected {
  background: color-mix(in srgb, var(--accent, #2563eb) 7%, var(--surface, #f3f4f6));
}
.ai-provider-item.disabled {
  opacity: 0.6;
}
.ai-provider-item-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}
.ai-icon-mini {
  width: 26px;
  height: 26px;
  padding: 0;
  flex-shrink: 0;
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--muted, #6b7280);
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease;
}
.ai-icon-mini:hover {
  background: var(--surface, #e5e7eb);
  color: var(--ink, #111827);
}
.ai-icon-mini.is-danger:hover {
  background: rgba(220, 38, 38, 0.1);
  color: var(--danger, #dc2626);
}
.ai-icon-mini svg {
  width: 13.5px;
  height: 13.5px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.75;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.ai-master-footer {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 8px;
  padding: 10px 12px;
  border-top: 1px solid var(--line, #e5e7eb);
}
.ai-detail-pane {
  display: flex;
  flex-direction: column;
  min-height: 380px;
}
.ai-detail-empty,
.ai-detail-no-models {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 28px 18px;
  text-align: center;
  font-size: 12.5px;
  color: var(--muted, #6b7280);
}
.ai-detail-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 16px;
}
.ai-detail-title-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.ai-detail-title-row .ai-row-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ai-detail-title-actions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}
.ai-detail-sub {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 12px 16px;
}
.ai-list-card > .ai-row + .ai-row,
.ai-model-status,
.ai-model-toolbar,
.ai-model-list,
.ai-model-add-row {
  border-top: 1px solid var(--line, #e5e7eb);
}
.ai-brand-icon {
  width: 22px;
  height: 22px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--ink, #374151);
}
.ai-brand-icon.deepseek {
  color: #3b82f6;
}
.ai-brand-icon.qwen {
  color: #6366f1;
}
.ai-brand-icon svg {
  width: 17px;
  height: 17px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.75;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.ai-provider-meta,
.ai-row-info {
  min-width: 0;
  flex: 1;
}
.ai-provider-name strong {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.35;
  color: var(--ink, #111827);
  overflow: hidden;
  word-break: break-word;
}
.ai-provider-sub {
  font-size: 11.5px;
  color: var(--muted, #6b7280);
  margin-top: 2px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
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
.ai-model-status {
  padding: 9px 16px;
  font-size: 12px;
  color: var(--muted, #6b7280);
}
.ai-model-toolbar {
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding: 10px 16px;
}
.ai-model-search {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 33px;
  padding: 0 11px;
  border-radius: 8px;
  background: var(--surface, #f3f4f6);
  border: 1px solid color-mix(in srgb, var(--line, #e5e7eb) 85%, transparent);
  color: var(--muted, #6b7280);
}
.ai-model-search:focus-within {
  border-color: var(--accent, #2563eb);
  background: var(--panel, #fff);
}
.ai-model-search svg {
  width: 15px;
  height: 15px;
  flex-shrink: 0;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.ai-model-search input {
  flex: 1;
  min-width: 0;
  border: none;
  background: transparent;
  color: var(--ink, #111827);
  font-size: 12.5px;
  outline: none;
}
.ai-model-filter-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.ai-filter-tabs {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border-radius: 9px;
  background: var(--surface, #f3f4f6);
  border: 1px solid color-mix(in srgb, var(--line, #e5e7eb) 85%, transparent);
}
.ai-filter-tab {
  border: none;
  background: transparent;
  color: var(--muted, #6b7280);
  padding: 4px 8px;
  border-radius: 6px;
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.14s ease, color 0.14s ease, box-shadow 0.14s ease;
}
.ai-filter-tab.active {
  background: var(--panel, #fff);
  color: var(--ink, #111827);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}
.ai-sort-select {
  height: 29px;
  padding: 0 9px;
  border-radius: 8px;
  border: 1px solid color-mix(in srgb, var(--line, #d1d5db) 85%, transparent);
  background: var(--surface, #f3f4f6);
  color: var(--ink, #111827);
  font-size: 12px;
  outline: none;
  cursor: pointer;
}
.ai-model-list {
  flex: 1;
  max-height: 320px;
  overflow-y: auto;
}
.ai-model-empty {
  padding: 16px;
  text-align: center;
  font-size: 12px;
  color: var(--muted, #6b7280);
}
.ai-model-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 16px;
  border-top: 1px solid color-mix(in srgb, var(--line, #e5e7eb) 70%, transparent);
}
.ai-model-row:first-child {
  border-top: none;
}
.ai-model-row.muted {
  opacity: 0.72;
}
.ai-model-left {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  flex-wrap: wrap;
}
.ai-model-id {
  font-size: 12.5px;
  color: var(--ink, #111827);
  word-break: break-all;
}
.ai-think-pill {
  border: 1px solid color-mix(in srgb, var(--line, #d1d5db) 85%, transparent);
  border-radius: 999px;
  background: var(--surface, #f3f4f6);
  color: var(--muted, #4b5563);
  padding: 2px 7px;
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}
.ai-think-pill:hover {
  border-color: color-mix(in srgb, var(--muted, #6b7280) 45%, var(--line, #d1d5db));
  color: var(--ink, #111827);
}
.ai-think-pill.on {
  background: rgba(37, 99, 235, 0.1);
  border-color: rgba(37, 99, 235, 0.25);
  color: #1d4ed8;
}
.ai-think-pill.off {
  background: var(--bg, #f9fafb);
  color: var(--muted, #9ca3af);
}
.ai-model-add-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 16px;
  margin-top: auto;
}
.ai-model-add-input {
  flex: 1;
  min-width: 0;
  height: 32px;
  padding: 0 11px;
  border-radius: 8px;
  border: 1px solid color-mix(in srgb, var(--line, #e5e7eb) 88%, transparent);
  background: var(--surface, #f3f4f6);
  color: var(--ink, #111827);
  font-size: 12.5px;
  outline: none;
}
.ai-model-add-input:focus {
  border-color: var(--accent, #2563eb);
  background: var(--panel, #fff);
}
.ai-tag {
  font-size: 11px;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--surface, #f3f4f6);
  color: var(--muted, #4b5563);
}
.ai-tag.custom {
  color: #7c3aed;
  background: rgba(124, 58, 237, 0.1);
}
.ai-tag.ok {
  color: #15803d;
  background: rgba(21, 128, 61, 0.1);
}
.ai-tag.err {
  color: var(--danger, #dc2626);
  background: rgba(220, 38, 38, 0.1);
}
.ai-row-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.ai-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 31px;
  padding: 0 13px;
  border-radius: 8px;
  border: 1px solid color-mix(in srgb, var(--line, #d1d5db) 92%, transparent);
  background: var(--panel, #fff);
  color: var(--ink, #111827);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.14s ease, border-color 0.14s ease, box-shadow 0.14s ease;
}
.ai-btn.compact {
  height: 27px;
  padding: 0 10px;
  font-size: 11.5px;
}
.ai-btn.default-active {
  background: rgba(21, 128, 61, 0.1);
  border-color: rgba(21, 128, 61, 0.25);
  color: #15803d;
  opacity: 1;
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
  background: var(--surface, #f3f4f6);
  border-color: color-mix(in srgb, var(--line, #d1d5db) 75%, transparent);
}
.ai-btn.soft:hover:not(:disabled) {
  background: color-mix(in srgb, var(--surface, #e5e7eb) 85%, var(--line, #d1d5db));
}
.ai-btn.dark {
  background: #1f2937;
  color: #fff;
  border-color: #1f2937;
  font-weight: 600;
}
.ai-btn.dark:hover:not(:disabled) {
  background: #111827;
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
  opacity: 0.45;
  cursor: default;
}
.ai-btn.default-active:disabled {
  opacity: 1;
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
  width: 38px;
  height: 22px;
}
.ai-switch.small {
  width: 34px;
  height: 19px;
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
.ai-switch.small .ai-slider::before {
  width: 15px;
  height: 15px;
}
.ai-switch input:checked + .ai-slider {
  background: #16a34a;
}
.ai-switch input:checked + .ai-slider::before {
  transform: translateX(16px);
}
.ai-switch.small input:checked + .ai-slider::before {
  transform: translateX(15px);
}

.ai-combobox-list::-webkit-scrollbar,
.ai-provider-list::-webkit-scrollbar,
.ai-model-list::-webkit-scrollbar {
  width: 8px;
}
.ai-combobox-list::-webkit-scrollbar-track,
.ai-provider-list::-webkit-scrollbar-track,
.ai-model-list::-webkit-scrollbar-track {
  margin: 6px 0;
  background: transparent;
}
.ai-combobox-list::-webkit-scrollbar-thumb,
.ai-provider-list::-webkit-scrollbar-thumb,
.ai-model-list::-webkit-scrollbar-thumb {
  border: 2px solid transparent;
  border-radius: 999px;
  background-color: color-mix(in srgb, var(--ink, #111827) 10%, transparent);
  background-clip: content-box;
}
.ai-combobox-list:hover::-webkit-scrollbar-thumb,
.ai-provider-list:hover::-webkit-scrollbar-thumb,
.ai-model-list:hover::-webkit-scrollbar-thumb {
  background-color: color-mix(in srgb, var(--ink, #111827) 22%, transparent);
}
.ai-combobox-list::-webkit-scrollbar-thumb:hover,
.ai-provider-list::-webkit-scrollbar-thumb:hover,
.ai-model-list::-webkit-scrollbar-thumb:hover {
  background-color: color-mix(in srgb, var(--ink, #111827) 38%, transparent);
}
.ai-combobox-list::-webkit-scrollbar-thumb:active,
.ai-provider-list::-webkit-scrollbar-thumb:active,
.ai-model-list::-webkit-scrollbar-thumb:active {
  background-color: color-mix(in srgb, var(--accent, #2563eb) 52%, transparent);
}

@media (max-width: 720px) {
  .ai-workbench {
    grid-template-columns: 1fr;
  }
  .ai-master-pane,
  .ai-detail-pane {
    min-height: 0;
  }
  .ai-combobox {
    width: 100%;
  }
  .ai-combobox-menu {
    width: 100%;
  }
}
</style>
