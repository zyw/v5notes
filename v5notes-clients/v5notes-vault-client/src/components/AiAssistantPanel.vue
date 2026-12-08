<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  buildMermaidRepairPrompt,
  buildSystemPrompt,
  DEFAULT_AI_BEHAVIOR,
  extractArtifactFromResponse,
  extractMermaidSource,
  getAiBehaviorSettings,
  listAiProviders,
  loadAiHistory,
  sanitizeNoteFilename,
  saveAiBehaviorSettings,
  saveAiHistory,
  startAiChatStream,
  type AiBehaviorSettings,
  type AiChatMessage,
  type AiGenerationMode,
  type AiProviderPublic,
  type AiStoredMessage,
  type AiStreamController,
  type AiThinkingLevel,
} from '../ai'
import {
  respondMcpApproval,
  type McpApprovalRequest,
} from '../mcp'

const props = defineProps<{
  vaultId: string
  activeNotePath: string | null
  activeNoteContent: string
  vaultNotes?: string[]
  readNoteText?: (path: string) => Promise<string | null>
  pendingApprovals: McpApprovalRequest[]
}>()

const emit = defineEmits<{
  openSettings: []
  insertIntoNote: [markdown: string]
  createNoteFile: [payload: { filename: string; content: string; openAfter: boolean }]
  approvalHandled: [id: string]
}>()

const providers = ref<AiProviderPublic[]>([])
const behavior = ref<AiBehaviorSettings>({ ...DEFAULT_AI_BEHAVIOR })
const mode = ref<AiGenerationMode>('chat')
const messages = ref<AiStoredMessage[]>([])
const draft = ref('')
const textareaRef = ref<HTMLTextAreaElement | null>(null)
const streaming = ref(false)
const streamText = ref('')
const errorText = ref<string | null>(null)
const notice = ref<string | null>(null)
let activeController: AiStreamController | null = null

/* ---------- 模型级联选择与思考水平弹出菜单 ---------- */
const modelTriggerRef = ref<HTMLButtonElement | null>(null)
const thinkingTriggerRef = ref<HTMLButtonElement | null>(null)
const providerMenuRef = ref<HTMLDivElement | null>(null)
const modelSubmenuRef = ref<HTMLDivElement | null>(null)
const thinkingMenuRef = ref<HTMLDivElement | null>(null)

const modelMenuOpen = ref(false)
const thinkingMenuOpen = ref(false)
const hoveredProviderId = ref<string | null>(null)

const providerMenuStyle = ref<Record<string, string>>({})
const modelSubmenuStyle = ref<Record<string, string>>({})
const thinkingMenuStyle = ref<Record<string, string>>({})

const THINKING_LEVEL_OPTIONS: readonly { id: AiThinkingLevel; label: string }[] = [
  { id: 'off', label: '关闭' },
  { id: 'default', label: '默认' },
  { id: 'high', label: '高' },
]

/* ---------- @ 提及当前库笔记自动补全 ---------- */
const mentionOpen = ref(false)
const mentionQuery = ref('')
const mentionStart = ref(-1)
const mentionEnd = ref(-1)
const mentionIndex = ref(0)

const mentionCandidates = computed(() => {
  if (!mentionOpen.value) return []
  const list = props.vaultNotes ?? []
  const q = mentionQuery.value.trim().toLowerCase()
  const filtered = q
    ? list.filter(p => p.toLowerCase().includes(q))
    : list
  return filtered.slice(0, 12)
})

const MODE_OPTIONS: readonly { id: AiGenerationMode; label: string; placeholder: string }[] = [
  { id: 'chat', label: '对话', placeholder: '输入问题，@ 可引用当前库笔记…' },
  { id: 'markdown', label: 'Markdown', placeholder: '描述主题，生成 Markdown 笔记（@ 可引用笔记）…' },
  { id: 'mindmap-file', label: '导图 .mind', placeholder: '描述主题，生成原生 .mind 思维导图…' },
  { id: 'mindmap-block', label: '内嵌导图', placeholder: '描述主题，生成 ```mindmap 嵌入块…' },
  { id: 'mermaid', label: 'Mermaid', placeholder: '描述流程或架构，生成 Mermaid 流程图…' },
]

function showNotice(msg: string) {
  notice.value = msg
  setTimeout(() => {
    if (notice.value === msg) notice.value = null
  }, 2400)
}

async function loadConfig() {
  try {
    const [list, cfg] = await Promise.all([listAiProviders(), getAiBehaviorSettings()])
    providers.value = list
    behavior.value = {
      ...DEFAULT_AI_BEHAVIOR,
      ...cfg,
      thinkingLevel: cfg.thinkingLevel ?? 'default',
    }
  } catch {
    /* ignore */
  }
}

function closeAllMenus() {
  modelMenuOpen.value = false
  thinkingMenuOpen.value = false
  hoveredProviderId.value = null
}

function onDocumentPointerDown(event: PointerEvent) {
  if (!modelMenuOpen.value && !thinkingMenuOpen.value) return
  const target = event.target as Node | null
  if (!target) return
  if (
    modelTriggerRef.value?.contains(target) ||
    thinkingTriggerRef.value?.contains(target) ||
    providerMenuRef.value?.contains(target) ||
    modelSubmenuRef.value?.contains(target) ||
    thinkingMenuRef.value?.contains(target)
  ) {
    return
  }
  closeAllMenus()
}

function onWindowKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && (modelMenuOpen.value || thinkingMenuOpen.value)) {
    event.stopPropagation()
    closeAllMenus()
  }
}

onMounted(() => {
  void loadConfig()
  messages.value = loadAiHistory(props.vaultId)
  document.addEventListener('pointerdown', onDocumentPointerDown, true)
  window.addEventListener('keydown', onWindowKeydown)
  window.addEventListener('resize', closeAllMenus)
})

watch(
  () => props.vaultId,
  nextId => {
    messages.value = loadAiHistory(nextId)
  },
)

onBeforeUnmount(() => {
  void activeController?.cancel()
  document.removeEventListener('pointerdown', onDocumentPointerDown, true)
  window.removeEventListener('keydown', onWindowKeydown)
  window.removeEventListener('resize', closeAllMenus)
})

const enabledProviders = computed(() => providers.value.filter(p => p.enabled !== false))

const selectedProvider = computed(() => {
  if (!enabledProviders.value.length) return null
  return (
    enabledProviders.value.find(p => p.id === behavior.value.activeProviderId) ??
    enabledProviders.value[0]
  )
})

function getProviderEnabledModels(provider: AiProviderPublic): string[] {
  const disabled = new Set(provider.disabledModels ?? [])
  const list = provider.models.filter(m => !disabled.has(m))
  if (provider.defaultModel && !disabled.has(provider.defaultModel) && !list.includes(provider.defaultModel)) {
    list.unshift(provider.defaultModel)
  }
  if (
    behavior.value.activeProviderId === provider.id &&
    behavior.value.activeModel &&
    !list.includes(behavior.value.activeModel)
  ) {
    list.unshift(behavior.value.activeModel)
  }
  return list
}

const selectedModel = computed(() => {
  const p = selectedProvider.value
  if (!p) return ''
  const models = getProviderEnabledModels(p)
  if (behavior.value.activeProviderId === p.id && behavior.value.activeModel) {
    return behavior.value.activeModel
  }
  return p.defaultModel || models[0] || ''
})

const hoveredProvider = computed(() => {
  if (!hoveredProviderId.value) return null
  return enabledProviders.value.find(p => p.id === hoveredProviderId.value) ?? null
})

const hoveredProviderModels = computed(() =>
  hoveredProvider.value ? getProviderEnabledModels(hoveredProvider.value) : [],
)

const thinkingLevel = computed<AiThinkingLevel>(() => {
  const val = behavior.value.thinkingLevel
  return val === 'off' || val === 'high' ? val : 'default'
})

const thinkingLevelLabel = computed(
  () => THINKING_LEVEL_OPTIONS.find(o => o.id === thinkingLevel.value)?.label ?? '默认',
)

function computeAnchorAbove(triggerEl: HTMLElement | null, estimatedWidth: number): Record<string, string> {
  if (!triggerEl) return {}
  const rect = triggerEl.getBoundingClientRect()
  const margin = 8
  const maxLeft = Math.max(margin, window.innerWidth - estimatedWidth - margin)
  const left = Math.min(Math.max(margin, rect.left), maxLeft)
  const bottom = Math.max(margin, window.innerHeight - rect.top + 8)
  return {
    left: `${Math.round(left)}px`,
    bottom: `${Math.round(bottom)}px`,
  }
}

function positionModelSubmenu() {
  const menuEl = providerMenuRef.value
  if (!menuEl) return
  const rect = menuEl.getBoundingClientRect()
  const subWidth = 236
  const gap = 4
  const margin = 8
  const fitsRight = rect.right + gap + subWidth + margin <= window.innerWidth
  const left = fitsRight
    ? rect.right + gap
    : Math.max(margin, rect.left - subWidth - gap)
  const bottom = Math.max(margin, window.innerHeight - rect.bottom)
  modelSubmenuStyle.value = {
    left: `${Math.round(left)}px`,
    bottom: `${Math.round(bottom)}px`,
    width: `${subWidth}px`,
  }
}

async function toggleModelMenu() {
  if (modelMenuOpen.value) {
    closeAllMenus()
    return
  }
  thinkingMenuOpen.value = false
  hoveredProviderId.value = null
  providerMenuStyle.value = computeAnchorAbove(modelTriggerRef.value, 244)
  modelMenuOpen.value = true
  void loadConfig()
  await nextTick()
  if (providerMenuRef.value) {
    const actualWidth = providerMenuRef.value.offsetWidth || 244
    providerMenuStyle.value = computeAnchorAbove(modelTriggerRef.value, actualWidth)
  }
}

async function toggleThinkingMenu() {
  if (thinkingMenuOpen.value) {
    closeAllMenus()
    return
  }
  modelMenuOpen.value = false
  hoveredProviderId.value = null
  thinkingMenuStyle.value = computeAnchorAbove(thinkingTriggerRef.value, 148)
  thinkingMenuOpen.value = true
  await nextTick()
  if (thinkingMenuRef.value) {
    const actualWidth = thinkingMenuRef.value.offsetWidth || 148
    thinkingMenuStyle.value = computeAnchorAbove(thinkingTriggerRef.value, actualWidth)
  }
}

async function openProviderSubmenu(providerId: string) {
  hoveredProviderId.value = providerId
  await nextTick()
  positionModelSubmenu()
}

async function handleSelectProviderModel(providerId: string, model: string) {
  closeAllMenus()
  behavior.value = await saveAiBehaviorSettings({
    ...behavior.value,
    activeProviderId: providerId,
    activeModel: model || null,
  })
}

async function handleThinkingLevelChange(level: AiThinkingLevel) {
  closeAllMenus()
  behavior.value = await saveAiBehaviorSettings({
    ...behavior.value,
    thinkingLevel: level,
  })
}

function handleOpenSettingsFromMenu() {
  closeAllMenus()
  emit('openSettings')
}

const activePlaceholder = computed(
  () => MODE_OPTIONS.find(m => m.id === mode.value)?.placeholder ?? '输入提示词…',
)

function updateMentionState() {
  const el = textareaRef.value
  if (!el) {
    mentionOpen.value = false
    return
  }
  const cursor = el.selectionStart ?? draft.value.length
  const before = draft.value.slice(0, cursor)
  const match = /(?:^|\s)@([^\s@]*)$/.exec(before)
  if (!match) {
    mentionOpen.value = false
    return
  }
  const atPos = cursor - match[1].length - 1
  mentionStart.value = atPos
  mentionEnd.value = cursor
  mentionQuery.value = match[1]
  mentionIndex.value = 0
  mentionOpen.value = true
}

async function selectMention(notePath: string) {
  if (mentionStart.value < 0) return
  const before = draft.value.slice(0, mentionStart.value)
  const after = draft.value.slice(mentionEnd.value)
  const inserted = `@${notePath} `
  draft.value = `${before}${inserted}${after}`
  mentionOpen.value = false
  await nextTick()
  const el = textareaRef.value
  if (el) {
    const pos = before.length + inserted.length
    el.focus()
    el.setSelectionRange(pos, pos)
  }
}

function extractMentionedPaths(prompt: string): string[] {
  const available = new Set(props.vaultNotes ?? [])
  if (!available.size) return []
  const found: string[] = []
  const seen = new Set<string>()
  const re = /(?:^|\s)@([^\s@]+)/g
  let match: RegExpExecArray | null
  while ((match = re.exec(prompt)) !== null) {
    const candidate = match[1]
    if (available.has(candidate) && !seen.has(candidate)) {
      seen.add(candidate)
      found.push(candidate)
    }
  }
  return found
}

async function buildContextPrefix(userPrompt: string): Promise<string> {
  const parts: string[] = []
  const maxRefs = Math.max(1, behavior.value.maxReferencedNotes || 7)
  const maxBytes = Math.max(1, behavior.value.maxTextAttachmentMib || 4) * 1024 * 1024
  let usedRefs = 0

  if (props.activeNotePath && props.activeNoteContent && behavior.value.activeNoteContext !== 'off') {
    const lines = props.activeNoteContent.split(/\r?\n/)
    let snippet = props.activeNoteContent
    if (behavior.value.activeNoteContext === '60') {
      snippet = lines.slice(0, 60).join('\n')
    } else if (behavior.value.activeNoteContext === '120') {
      snippet = lines.slice(0, 120).join('\n')
    }
    if (snippet.length > maxBytes) {
      snippet = snippet.slice(0, maxBytes)
    }
    parts.push(`[当前打开笔记：${props.activeNotePath}]\n${snippet}`)
    usedRefs += 1
  }

  const mentioned = extractMentionedPaths(userPrompt)
  if (mentioned.length && props.readNoteText) {
    for (const path of mentioned) {
      if (usedRefs >= maxRefs) break
      if (path === props.activeNotePath && behavior.value.activeNoteContext === 'full') continue
      const text = await props.readNoteText(path)
      if (text == null) continue
      const clipped = text.length > maxBytes ? text.slice(0, maxBytes) : text
      parts.push(`[引用笔记：${path}]\n${clipped}`)
      usedRefs += 1
    }
  }

  return parts.length ? `${parts.join('\n\n')}\n\n---\n` : ''
}

async function runGeneration(
  userPrompt: string,
  targetMode: AiGenerationMode,
  isRepair = false,
) {
  const provider = selectedProvider.value
  const model = selectedModel.value.trim()
  if (!provider || !model) {
    errorText.value = '请先在下方选择或配置 AI 服务商与模型。'
    return
  }

  errorText.value = null
  const now = new Date().toISOString()

  if (!isRepair) {
    messages.value.push({
      id: `u_${Date.now()}`,
      role: 'user',
      content: userPrompt,
      mode: targetMode,
      createdAt: now,
    })
    saveAiHistory(props.vaultId, messages.value, behavior.value.saveHistory)
  }

  const contextPrefix = isRepair ? '' : await buildContextPrefix(userPrompt)
  const recentHistory: AiChatMessage[] = isRepair
    ? [{ role: 'user', content: userPrompt }]
    : messages.value.slice(-10).map((m, idx, arr) => ({
        role: m.role,
        content: idx === arr.length - 1 && m.role === 'user' ? `${contextPrefix}${m.content}` : m.content,
      }))

  streaming.value = true
  streamText.value = ''

  try {
    const controller = startAiChatStream({
      providerId: provider.id,
      model,
      systemPrompt: buildSystemPrompt(targetMode),
      messages: recentHistory,
      thinkingLevel: thinkingLevel.value,
      onDelta(delta) {
        streamText.value += delta
      },
    })
    activeController = controller
    const fullText = await controller.promise
    const artifact = await extractArtifactFromResponse(targetMode, fullText)

    messages.value.push({
      id: `a_${Date.now()}`,
      role: 'assistant',
      content: fullText,
      mode: targetMode,
      createdAt: new Date().toISOString(),
      artifact,
    })
    saveAiHistory(props.vaultId, messages.value, behavior.value.saveHistory)
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : String(error)
  } finally {
    streaming.value = false
    streamText.value = ''
    activeController = null
  }
}

async function handleSend() {
  const text = draft.value.trim()
  if (!text || streaming.value) return
  mentionOpen.value = false
  closeAllMenus()
  draft.value = ''
  await runGeneration(text, mode.value)
}

function handleKeydown(ev: KeyboardEvent) {
  if (ev.isComposing) return

  if (mentionOpen.value && mentionCandidates.value.length) {
    if (ev.key === 'ArrowDown') {
      ev.preventDefault()
      mentionIndex.value = (mentionIndex.value + 1) % mentionCandidates.value.length
      return
    }
    if (ev.key === 'ArrowUp') {
      ev.preventDefault()
      mentionIndex.value =
        (mentionIndex.value - 1 + mentionCandidates.value.length) % mentionCandidates.value.length
      return
    }
    if (ev.key === 'Enter' || ev.key === 'Tab') {
      ev.preventDefault()
      const chosen = mentionCandidates.value[mentionIndex.value] ?? mentionCandidates.value[0]
      if (chosen) void selectMention(chosen)
      return
    }
    if (ev.key === 'Escape') {
      ev.preventDefault()
      mentionOpen.value = false
      return
    }
  }

  if (behavior.value.sendKey === 'mod-enter') {
    if ((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter') {
      ev.preventDefault()
      void handleSend()
    }
  } else if (ev.key === 'Enter' && !ev.shiftKey) {
    ev.preventDefault()
    void handleSend()
  }
}

async function handleStop() {
  await activeController?.cancel()
}

async function handleRepairMermaid(msg: AiStoredMessage) {
  if (!msg.artifact || streaming.value) return
  const ext = extractMermaidSource(msg.artifact.payload)
  const repairPrompt = buildMermaidRepairPrompt(
    ext.source,
    msg.artifact.warning || '语法校验失败',
  )
  await runGeneration(repairPrompt, 'mermaid', true)
}

function handleSaveArtifactAsFile(msg: AiStoredMessage) {
  if (!msg.artifact) return
  const base = sanitizeNoteFilename(msg.artifact.title)
  const ext = msg.artifact.kind === 'mindmap-file' ? '.mind' : '.md'
  emit('createNoteFile', {
    filename: `${base}${ext}`,
    content: msg.artifact.payload,
    openAfter: true,
  })
  showNotice(`已创建 ${base}${ext}`)
}

function handleInsertArtifact(msg: AiStoredMessage) {
  if (!msg.artifact) return
  emit('insertIntoNote', `\n${msg.artifact.payload}\n`)
  showNotice('已插入当前笔记')
}

async function handleCopy(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    showNotice('已复制到剪贴板')
  } catch {
    showNotice('复制失败')
  }
}

async function handleApproval(id: string, approved: boolean) {
  await respondMcpApproval(id, approved)
  emit('approvalHandled', id)
  showNotice(approved ? '已批准外部代理调用' : '已拒绝外部代理调用')
}
</script>

<template>
  <div class="ai-panel">
    <!-- 待审批的 MCP 外部代理请求 -->
    <div v-if="pendingApprovals.length" class="ai-approvals">
      <div v-for="req in pendingApprovals" :key="req.id" class="ai-approval-card">
        <div class="ai-approval-head">
          <span class="ai-risk-badge" :class="req.risk">MCP 审批 · {{ req.risk.toUpperCase() }}</span>
          <strong>{{ req.tool }}</strong>
        </div>
        <p class="ai-approval-desc">{{ req.summary }}</p>
        <div class="ai-approval-actions">
          <button type="button" class="ai-mini-btn danger" @click="handleApproval(req.id, false)">
            拒绝
          </button>
          <button type="button" class="ai-mini-btn primary" @click="handleApproval(req.id, true)">
            批准执行
          </button>
        </div>
      </div>
    </div>

    <!-- 生成模式切换 -->
    <div class="ai-mode-bar" role="tablist" aria-label="生成模式">
      <button
        v-for="opt in MODE_OPTIONS"
        :key="opt.id"
        type="button"
        class="ai-mode-chip"
        :class="{ active: mode === opt.id }"
        @click="mode = opt.id"
      >
        {{ opt.label }}
      </button>
    </div>

    <!-- 消息列表 -->
    <div class="ai-messages">
      <div v-if="!messages.length && !streaming" class="ai-empty">
        <p class="ai-empty-title">在侧栏直接生成笔记与图表</p>
        <p class="ai-empty-sub">支持 Markdown 笔记、原生 <code>.mind</code> 思维导图、内嵌 <code>mindmap</code> 块与 <code>Mermaid</code> 流程图。输入 <code>@</code> 可引用库内笔记。</p>
      </div>

      <article v-for="msg in messages" :key="msg.id" class="ai-msg" :class="msg.role">
        <div class="ai-msg-body">{{ msg.content }}</div>

        <div v-if="msg.artifact" class="ai-artifact-bar">
          <span class="ai-artifact-tag" :class="{ invalid: !msg.artifact.valid }">
            {{
              msg.artifact.kind === 'mindmap-file'
                ? '原生 .mind 导图'
                : msg.artifact.kind === 'mindmap-block'
                  ? '内嵌 mindmap'
                  : msg.artifact.kind === 'mermaid'
                    ? msg.artifact.valid
                      ? 'Mermaid 校验通过'
                      : 'Mermaid 语法待修复'
                    : 'Markdown 笔记'
            }}
          </span>
          <div class="ai-artifact-actions">
            <button
              v-if="msg.artifact.kind === 'mermaid' && !msg.artifact.valid"
              type="button"
              class="ai-mini-btn primary"
              :disabled="streaming"
              @click="handleRepairMermaid(msg)"
            >
              自动修复
            </button>
            <button
              v-if="msg.artifact.kind !== 'mindmap-file' && activeNotePath"
              type="button"
              class="ai-mini-btn"
              @click="handleInsertArtifact(msg)"
            >
              插入当前笔记
            </button>
            <button
              v-if="msg.artifact.kind === 'markdown' || msg.artifact.kind === 'mindmap-file'"
              type="button"
              class="ai-mini-btn primary"
              @click="handleSaveArtifactAsFile(msg)"
            >
              {{ msg.artifact.kind === 'mindmap-file' ? '存为 .mind' : '新建 .md' }}
            </button>
            <button
              type="button"
              class="ai-mini-btn"
              @click="handleCopy(msg.artifact.payload)"
            >
              复制
            </button>
          </div>
        </div>
      </article>

      <article v-if="streaming" class="ai-msg assistant streaming">
        <div class="ai-msg-body">{{ streamText || '正在生成…' }}</div>
      </article>

      <p v-if="errorText" class="ai-error">{{ errorText }}</p>
      <p v-if="notice" class="ai-toast">{{ notice }}</p>
    </div>

    <!-- 输入区 -->
    <div class="ai-composer">
      <!-- @ 笔记提示列表 -->
      <div v-if="mentionOpen" class="ai-mention-popover" role="listbox" aria-label="引用当前库笔记">
        <div class="ai-mention-head">选择要引用的笔记</div>
        <div v-if="!mentionCandidates.length" class="ai-mention-empty">没有匹配的笔记</div>
        <button
          v-for="(notePath, idx) in mentionCandidates"
          :key="notePath"
          type="button"
          role="option"
          class="ai-mention-item"
          :class="{ active: idx === mentionIndex }"
          :aria-selected="idx === mentionIndex"
          @mouseenter="mentionIndex = idx"
          @mousedown.prevent="selectMention(notePath)"
        >
          <span class="ai-mention-at">@</span>
          <span class="ai-mention-path">{{ notePath }}</span>
        </button>
      </div>

      <div v-if="activeNotePath && behavior.activeNoteContext !== 'off'" class="ai-ctx-pill">
        上下文：{{ activeNotePath }}（{{ behavior.activeNoteContext === 'full' ? '全文' : `${behavior.activeNoteContext} 行` }}）
      </div>
      <textarea
        ref="textareaRef"
        v-model="draft"
        rows="3"
        class="ai-textarea"
        :placeholder="activePlaceholder"
        @input="updateMentionState"
        @click="updateMentionState"
        @keydown="handleKeydown"
      />
      <div class="ai-composer-foot">
        <div class="ai-foot-left">
          <button
            ref="modelTriggerRef"
            type="button"
            class="ai-pill-btn ai-model-pill"
            :class="{ open: modelMenuOpen }"
            aria-haspopup="menu"
            :aria-expanded="modelMenuOpen"
            :title="selectedProvider && selectedModel ? `${selectedProvider.name} · ${selectedModel}` : '选择模型'"
            @click="toggleModelMenu"
          >
            <svg class="ai-pill-icon" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0V8ZM12 17v4" />
            </svg>
            <span class="ai-pill-text">{{ selectedModel || '选择模型' }}</span>
            <svg class="ai-pill-caret" viewBox="0 0 16 16" aria-hidden="true">
              <path d="m4.2 6.2 3.8 3.8 3.8-3.8" />
            </svg>
          </button>

          <button
            ref="thinkingTriggerRef"
            type="button"
            class="ai-pill-btn ai-thinking-pill"
            :class="{ open: thinkingMenuOpen }"
            aria-haspopup="menu"
            :aria-expanded="thinkingMenuOpen"
            :title="`思考水平：${thinkingLevelLabel}`"
            @click="toggleThinkingMenu"
          >
            <svg class="ai-pill-icon" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 6h16M4 12h16M4 18h16" />
              <path d="M9 3.5v5M15 9.5v5M10 15.5v5" />
            </svg>
            <span class="ai-pill-text">思考水平: {{ thinkingLevelLabel }}</span>
            <svg class="ai-pill-caret" viewBox="0 0 16 16" aria-hidden="true">
              <path d="m4.2 6.2 3.8 3.8 3.8-3.8" />
            </svg>
          </button>
        </div>

        <button
          v-if="streaming"
          type="button"
          class="ai-send-btn stop"
          title="停止生成"
          aria-label="停止生成"
          @click="handleStop"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="7" y="7" width="10" height="10" rx="1.8" fill="currentColor" stroke="none" />
          </svg>
        </button>
        <button
          v-else
          type="button"
          class="ai-send-btn"
          :disabled="!draft.trim()"
          title="发送"
          aria-label="发送"
          @click="handleSend"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 19V5" />
            <path d="m6 11 6-6 6 6" />
          </svg>
        </button>
      </div>
    </div>

    <!-- 模型级联菜单（一级：服务商） -->
    <Teleport to="body">
      <div
        v-if="modelMenuOpen"
        ref="providerMenuRef"
        class="ai-float-menu ai-provider-menu"
        :style="providerMenuStyle"
        role="menu"
        aria-label="选择 AI 服务商"
      >
        <template v-if="enabledProviders.length">
          <button
            v-for="p in enabledProviders"
            :key="p.id"
            type="button"
            role="menuitem"
            aria-haspopup="menu"
            class="ai-float-item has-sub"
            :class="{ hovered: hoveredProviderId === p.id }"
            @mouseenter="openProviderSubmenu(p.id)"
            @focus="openProviderSubmenu(p.id)"
            @click="openProviderSubmenu(p.id)"
          >
            <svg class="ai-float-icon" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0V8ZM12 17v4" />
            </svg>
            <span class="ai-float-label">{{ p.name }}</span>
            <svg class="ai-float-arrow" viewBox="0 0 16 16" aria-hidden="true">
              <path d="m6.2 4.2 3.8 3.8-3.8 3.8" />
            </svg>
          </button>
        </template>
        <div v-else class="ai-float-empty">暂无已启用的服务商</div>

        <button
          type="button"
          role="menuitem"
          class="ai-float-item ai-manage-item"
          @mouseenter="hoveredProviderId = null"
          @click="handleOpenSettingsFromMenu"
        >
          <svg class="ai-float-icon" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.09a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.09a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
          <span class="ai-float-label">管理模型...</span>
        </button>
      </div>

      <!-- 模型级联菜单（二级：模型列表） -->
      <div
        v-if="modelMenuOpen && hoveredProvider"
        ref="modelSubmenuRef"
        class="ai-float-menu ai-model-submenu"
        :style="modelSubmenuStyle"
        role="menu"
        :aria-label="`${hoveredProvider.name} 模型列表`"
      >
        <div v-if="!hoveredProviderModels.length" class="ai-float-empty">
          暂无可用模型
        </div>
        <button
          v-for="m in hoveredProviderModels"
          :key="m"
          type="button"
          role="menuitemradio"
          :aria-checked="hoveredProvider.id === selectedProvider?.id && m === selectedModel"
          class="ai-float-item"
          :class="{ selected: hoveredProvider.id === selectedProvider?.id && m === selectedModel }"
          @click="handleSelectProviderModel(hoveredProvider.id, m)"
        >
          <span class="ai-float-label">{{ m }}</span>
          <svg
            v-if="hoveredProvider.id === selectedProvider?.id && m === selectedModel"
            class="ai-float-check"
            viewBox="0 0 16 16"
            aria-hidden="true"
          >
            <path d="m3.5 8.2 3 3 6-6.2" />
          </svg>
        </button>
      </div>

      <!-- 思考水平菜单 -->
      <div
        v-if="thinkingMenuOpen"
        ref="thinkingMenuRef"
        class="ai-float-menu ai-thinking-menu"
        :style="thinkingMenuStyle"
        role="menu"
        aria-label="选择思考水平"
      >
        <button
          v-for="opt in THINKING_LEVEL_OPTIONS"
          :key="opt.id"
          type="button"
          role="menuitemradio"
          :aria-checked="thinkingLevel === opt.id"
          class="ai-float-item"
          :class="{ selected: thinkingLevel === opt.id }"
          @click="handleThinkingLevelChange(opt.id)"
        >
          <span class="ai-float-label">{{ opt.label }}</span>
          <svg
            v-if="thinkingLevel === opt.id"
            class="ai-float-check"
            viewBox="0 0 16 16"
            aria-hidden="true"
          >
            <path d="m3.5 8.2 3 3 6-6.2" />
          </svg>
        </button>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.ai-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  font-size: 12.5px;
}
.ai-approvals {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--line, #e5e7eb);
  background: rgba(245, 158, 11, 0.08);
}
.ai-approval-card {
  background: var(--panel, #fff);
  border: 1px solid rgba(245, 158, 11, 0.45);
  border-radius: 8px;
  padding: 8px 10px;
}
.ai-approval-head {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
}
.ai-risk-badge {
  font-size: 10px;
  font-weight: 700;
  padding: 2px 6px;
  border-radius: 4px;
  background: rgba(245, 158, 11, 0.16);
  color: #b45309;
}
.ai-risk-badge.high {
  background: rgba(220, 38, 38, 0.14);
  color: var(--danger, #dc2626);
}
.ai-approval-desc {
  margin: 5px 0 8px;
  font-size: 11.5px;
  color: var(--muted, #6b7280);
}
.ai-approval-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}
.ai-mode-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--line, #e5e7eb);
}
.ai-mode-chip {
  border: 1px solid var(--line, #e5e7eb);
  border-radius: 999px;
  background: transparent;
  color: var(--muted, #6b7280);
  padding: 2px 8px;
  font-size: 11px;
  cursor: pointer;
}
.ai-mode-chip.active {
  background: var(--ink, #111827);
  color: var(--panel, #fff);
  border-color: transparent;
}
.ai-messages {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.ai-empty {
  padding: 20px 8px;
  text-align: center;
  color: var(--muted, #6b7280);
}
.ai-empty-title {
  margin: 0 0 6px;
  font-weight: 600;
  color: var(--ink, #111827);
}
.ai-empty-sub {
  margin: 0;
  font-size: 11.5px;
  line-height: 1.5;
}
.ai-msg {
  border-radius: 8px;
  padding: 8px 10px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
}
.ai-msg.user {
  background: var(--bg, #f3f4f6);
  align-self: flex-end;
  max-width: 92%;
}
.ai-msg.assistant {
  background: var(--panel, #fff);
  border: 1px solid var(--line, #e5e7eb);
}
.ai-artifact-bar {
  margin-top: 8px;
  padding-top: 7px;
  border-top: 1px dashed var(--line, #e5e7eb);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.ai-artifact-tag {
  font-size: 11px;
  color: #15803d;
  font-weight: 600;
}
.ai-artifact-tag.invalid {
  color: var(--danger, #dc2626);
}
.ai-artifact-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.ai-mini-btn {
  border: 1px solid var(--line, #d1d5db);
  border-radius: 6px;
  background: var(--panel, #fff);
  color: var(--ink, #111827);
  padding: 3px 8px;
  font-size: 11px;
  cursor: pointer;
}
.ai-mini-btn.primary {
  background: var(--ink, #111827);
  color: var(--panel, #fff);
  border-color: transparent;
}
.ai-mini-btn.danger {
  color: var(--danger, #dc2626);
}
.ai-mini-btn:disabled {
  opacity: 0.5;
  cursor: default;
}
.ai-error {
  margin: 0;
  font-size: 11.5px;
  color: var(--danger, #dc2626);
}
.ai-toast {
  margin: 0;
  font-size: 11.5px;
  color: var(--accent, #2563eb);
}
.ai-composer {
  position: relative;
  border-top: 1px solid var(--line, #e5e7eb);
  padding: 8px 10px 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.ai-mention-popover {
  position: absolute;
  left: 10px;
  right: 10px;
  bottom: calc(100% + 4px);
  max-height: 220px;
  overflow-y: auto;
  background: var(--panel, #fff);
  border: 1px solid var(--line, #d1d5db);
  border-radius: 9px;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.14);
  padding: 4px;
  z-index: 40;
}
.ai-mention-head {
  font-size: 10.5px;
  color: var(--muted, #6b7280);
  padding: 4px 8px 3px;
}
.ai-mention-empty {
  font-size: 11.5px;
  color: var(--muted, #9ca3af);
  padding: 8px;
  text-align: center;
}
.ai-mention-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 5px;
  border: none;
  background: transparent;
  color: var(--ink, #111827);
  padding: 5px 8px;
  border-radius: 6px;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}
.ai-mention-item.active,
.ai-mention-item:hover {
  background: var(--bg, #f3f4f6);
}
.ai-mention-at {
  color: var(--accent, #2563eb);
  font-weight: 600;
}
.ai-mention-path {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ai-ctx-pill {
  font-size: 11px;
  color: var(--muted, #6b7280);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ai-textarea {
  width: 100%;
  box-sizing: border-box;
  resize: none;
  border: 1px solid var(--line, #d1d5db);
  border-radius: 8px;
  background: var(--bg, #f9fafb);
  color: var(--ink, #111827);
  padding: 7px 9px;
  font-size: 12.5px;
  font-family: inherit;
  outline: none;
}
.ai-textarea:focus {
  border-color: var(--accent, #2563eb);
}
.ai-composer-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.ai-foot-left {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 1;
}
.ai-pill-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 9px;
  border: none;
  border-radius: 999px;
  background: var(--surface, #eceef1);
  color: var(--ink, #374151);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  min-width: 0;
  transition: background 0.14s ease, color 0.14s ease;
}
.ai-pill-btn:hover,
.ai-pill-btn.open {
  background: color-mix(in srgb, var(--surface, #e5e7eb) 78%, var(--line, #cbd5e1));
  color: var(--ink, #111827);
}
.ai-model-pill {
  flex: 1 1 88px;
  max-width: 240px;
}
.ai-thinking-pill {
  flex: 0 0 auto;
}
.ai-pill-icon {
  width: 13.5px;
  height: 13.5px;
  flex-shrink: 0;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.75;
  stroke-linecap: round;
  stroke-linejoin: round;
  opacity: 0.78;
}
.ai-pill-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ai-pill-caret {
  width: 12px;
  height: 12px;
  flex-shrink: 0;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
  opacity: 0.65;
}
.ai-send-btn {
  width: 30px;
  height: 30px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 50%;
  background: var(--ink, #111827);
  color: var(--panel, #fff);
  cursor: pointer;
  transition: opacity 0.14s ease, transform 0.1s ease;
}
.ai-send-btn:hover:not(:disabled) {
  opacity: 0.88;
}
.ai-send-btn:active:not(:disabled) {
  transform: scale(0.95);
}
.ai-send-btn:disabled {
  opacity: 0.35;
  cursor: default;
}
.ai-send-btn.stop {
  background: var(--danger, #dc2626);
}
.ai-send-btn svg {
  width: 15px;
  height: 15px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2.2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
</style>

<style>
.ai-float-menu {
  position: fixed;
  z-index: 1200;
  background: var(--panel, #ffffff);
  color: var(--ink, #111827);
  border: 1px solid color-mix(in srgb, var(--line, #e5e7eb) 88%, transparent);
  border-radius: 12px;
  box-shadow:
    0 12px 32px rgba(0, 0, 0, 0.12),
    0 2px 8px rgba(0, 0, 0, 0.06);
  padding: 5px;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.ai-provider-menu {
  min-width: 224px;
  max-width: 300px;
}
.ai-model-submenu {
  max-height: min(440px, calc(100vh - 24px));
  overflow-y: auto;
}
.ai-thinking-menu {
  min-width: 136px;
}
.ai-float-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--ink, #1f2937);
  padding: 7px 10px;
  font-size: 12.5px;
  font-weight: 450;
  line-height: 1.3;
  text-align: left;
  cursor: pointer;
  transition: background 0.1s ease;
}
.ai-float-item:hover,
.ai-float-item.hovered {
  background: var(--surface, #f0f2f5);
  color: var(--ink, #111827);
}
.ai-float-item.selected {
  font-weight: 500;
}
.ai-float-icon {
  width: 15px;
  height: 15px;
  flex-shrink: 0;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
  opacity: 0.8;
}
.ai-float-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ai-float-arrow {
  width: 13px;
  height: 13px;
  flex-shrink: 0;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
  opacity: 0.55;
}
.ai-float-check {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.ai-manage-item {
  margin-top: 2px;
}
.ai-float-empty {
  padding: 8px 10px;
  font-size: 12px;
  color: var(--muted, #6b7280);
}
</style>
