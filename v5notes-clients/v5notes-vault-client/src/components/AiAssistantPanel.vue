<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  buildMermaidRepairPrompt,
  buildSelectionSystemPrompt,
  buildSelectionUserPrompt,
  buildSystemPrompt,
  cleanSelectionModelOutput,
  DEFAULT_AI_BEHAVIOR,
  extractArtifactFromResponse,
  extractMermaidSource,
  extractMindMapPreviewSource,
  getAiBehaviorSettings,
  listAiProviders,
  loadAiHistory,
  renderAiMarkdown,
  sanitizeNoteFilename,
  saveAiBehaviorSettings,
  saveAiHistory,
  startAiChatStream,
  type AiBehaviorSettings,
  type AiChatImage,
  type AiChatMessage,
  type AiGenerationMode,
  type AiMessageAttachment,
  type AiProviderPublic,
  type AiSelectionAction,
  type AiSelectionApplyPayload,
  type AiSelectionSnapshot,
  type AiStoredMessage,
  type AiStreamController,
  type AiThinkingLevel,
} from '../ai'
import {
  respondMcpApproval,
  type McpApprovalRequest,
} from '../mcp'
import { renderMermaidToSvg } from '../plugin-host/core/mermaidBlock'
import AiMindMapPreview from './AiMindMapPreview.vue'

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
  applySelection: [payload: AiSelectionApplyPayload]
  createNoteFile: [payload: { filename: string; content: string; openAfter: boolean }]
  approvalHandled: [id: string]
}>()

const providers = ref<AiProviderPublic[]>([])
const behavior = ref<AiBehaviorSettings>({ ...DEFAULT_AI_BEHAVIOR })
const mode = ref<AiGenerationMode>('chat')
const messages = ref<AiStoredMessage[]>([])
const draft = ref('')
const messagesContainerRef = ref<HTMLDivElement | null>(null)
const textareaRef = ref<HTMLTextAreaElement | null>(null)
const streaming = ref(false)
const streamText = ref('')
const streamThinking = ref('')
const streamThinkingDone = ref(false)
const streamThinkingExpanded = ref(true)
const streamThinkingDurationMs = ref<number | null>(null)
const streamThinkingElapsedSec = ref(0)
const renderedStreamHtml = computed(() => renderAiMarkdown(streamText.value))
const renderedStreamThinkingHtml = computed(() => renderAiMarkdown(streamThinking.value))
const streamingThinkingLabel = computed(() =>
  streamThinkingElapsedSec.value > 0
    ? `思考中… ${streamThinkingElapsedSec.value} 秒`
    : '思考中…',
)
const expandedThinkingIds = ref<Record<string, boolean>>({})
const hoveredMessageId = ref<string | null>(null)
const copiedMessageId = ref<string | null>(null)
const repairStatusText = ref<string | null>(null)
const errorText = ref<string | null>(null)
const notice = ref<string | null>(null)
const mermaidSvgMap = ref<Record<string, string>>({})
const themeHint = ref(currentThemeHint())
let activeController: AiStreamController | null = null
let themeObserver: MutationObserver | null = null
let mermaidPreviewSeq = 0
let scrollRafId: number | null = null
let copiedMessageTimer: ReturnType<typeof setTimeout> | null = null
let thinkingElapsedTimer: ReturnType<typeof setInterval> | null = null

function startThinkingTimer(startedAt: number) {
  stopThinkingTimer()
  streamThinkingElapsedSec.value = 0
  thinkingElapsedTimer = setInterval(() => {
    streamThinkingElapsedSec.value = Math.max(1, Math.floor((Date.now() - startedAt) / 1000))
  }, 500)
}

function stopThinkingTimer() {
  if (thinkingElapsedTimer !== null) {
    clearInterval(thinkingElapsedTimer)
    thinkingElapsedTimer = null
  }
}

function toggleStreamThinking() {
  streamThinkingExpanded.value = !streamThinkingExpanded.value
}

function isMessageThinkingExpanded(id: string): boolean {
  return Boolean(expandedThinkingIds.value[id])
}

function toggleMessageThinking(id: string) {
  expandedThinkingIds.value = {
    ...expandedThinkingIds.value,
    [id]: !expandedThinkingIds.value[id],
  }
}

function formatThinkingDurationLabel(durationMs?: number | null): string {
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs <= 0) {
    return '已思考'
  }
  const seconds = Math.max(1, Math.round(durationMs / 1000))
  return `已思考（用时 ${seconds} 秒）`
}

function scrollMessagesToBottom() {
  const el = messagesContainerRef.value
  if (!el) return
  el.scrollTop = el.scrollHeight
}

function scheduleScrollToBottom() {
  if (typeof window === 'undefined') {
    scrollMessagesToBottom()
    return
  }
  if (scrollRafId !== null) return
  scrollRafId = window.requestAnimationFrame(() => {
    scrollRafId = null
    scrollMessagesToBottom()
  })
}

function currentThemeHint(): string {
  if (typeof document === 'undefined') return 'default'
  return document.documentElement.dataset.colorMode || document.documentElement.dataset.theme || 'default'
}

function getMindMapPreviewSource(msg: AiStoredMessage): string | null {
  return msg.artifact ? extractMindMapPreviewSource(msg.artifact) : null
}

async function renderMermaidPreviews(forceAll = false) {
  const seq = ++mermaidPreviewSeq
  const theme = currentThemeHint()
  const targets = messages.value.filter(
    m => m.artifact?.kind === 'mermaid' && m.artifact.valid && (forceAll || !mermaidSvgMap.value[m.id]),
  )
  if (!targets.length) return

  const nextMap: Record<string, string> = forceAll ? {} : { ...mermaidSvgMap.value }
  for (const msg of targets) {
    if (seq !== mermaidPreviewSeq) return
    const { source } = extractMermaidSource(msg.artifact!.payload)
    if (!source) continue
    try {
      const svg = await renderMermaidToSvg(source, theme)
      if (seq !== mermaidPreviewSeq) return
      if (svg) nextMap[msg.id] = svg
    } catch {
      /* ignore preview error; syntax badge still reflects validation */
    }
  }
  if (seq === mermaidPreviewSeq) {
    mermaidSvgMap.value = nextMap
    void nextTick(scrollMessagesToBottom)
  }
}

/* ---------- 模型级联选择、思考水平与上下文弹出菜单 ---------- */
const modelTriggerRef = ref<HTMLButtonElement | null>(null)
const thinkingTriggerRef = ref<HTMLButtonElement | null>(null)
const contextTriggerRef = ref<HTMLButtonElement | null>(null)
const providerMenuRef = ref<HTMLDivElement | null>(null)
const modelSubmenuRef = ref<HTMLDivElement | null>(null)
const thinkingMenuRef = ref<HTMLDivElement | null>(null)
const contextMenuRef = ref<HTMLDivElement | null>(null)
const contextSearchInputRef = ref<HTMLInputElement | null>(null)

const modelMenuOpen = ref(false)
const thinkingMenuOpen = ref(false)
const contextMenuOpen = ref(false)
const hoveredProviderId = ref<string | null>(null)
// null = 跟随当前打开笔记；'' = 已清空不使用上下文文件；非空字符串 = 手动选择的库内文件
const contextOverridePath = ref<string | null>(null)
const contextSearch = ref('')

const providerMenuStyle = ref<Record<string, string>>({})
const modelSubmenuStyle = ref<Record<string, string>>({})
const thinkingMenuStyle = ref<Record<string, string>>({})
const contextMenuStyle = ref<Record<string, string>>({})

const THINKING_LEVEL_OPTIONS: readonly { id: AiThinkingLevel; label: string }[] = [
  { id: 'off', label: '关闭' },
  { id: 'default', label: '默认' },
  { id: 'high', label: '高' },
]

/* ---------- 对话附件（图片 / 文本与代码文件） ---------- */
interface PendingAttachment extends AiMessageAttachment {
  dataBase64?: string
  textContent?: string
}

const MAX_ATTACHMENTS = 6
const MAX_IMAGE_ATTACHMENT_BYTES = 10 * 1024 * 1024
const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif)$/i

const pendingAttachments = ref<PendingAttachment[]>([])
const pendingSelection = ref<AiSelectionSnapshot | null>(null)
const fileInputRef = ref<HTMLInputElement | null>(null)
const draggingFiles = ref(false)

function formatSelectionPreview(text: string): string {
  const compact = text.replace(/\s+/g, ' ').trim()
  return compact.length > 42 ? `${compact.slice(0, 42)}…` : compact
}

function clearPendingSelection() {
  pendingSelection.value = null
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function isImageFile(file: File): boolean {
  if (file.type.startsWith('image/')) return true
  return IMAGE_EXT_RE.test(file.name)
}

function guessImageMime(file: File): string {
  if (file.type && file.type.startsWith('image/')) return file.type
  const lower = file.name.toLowerCase()
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg'
  if (lower.endsWith('.webp')) return 'image/webp'
  if (lower.endsWith('.gif')) return 'image/gif'
  return 'image/png'
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
    reader.onerror = () => reject(new Error(`读取文件失败：${file.name}`))
    reader.readAsDataURL(file)
  })
}

async function addAttachmentFiles(files: FileList | File[]) {
  const incoming = Array.from(files)
  if (!incoming.length) return
  errorText.value = null
  const maxTextBytes = Math.max(1, behavior.value.maxTextAttachmentMib || 4) * 1024 * 1024
  const errors: string[] = []

  for (const file of incoming) {
    if (pendingAttachments.value.length >= MAX_ATTACHMENTS) {
      errors.push(`单次最多添加 ${MAX_ATTACHMENTS} 个附件`)
      break
    }
    if (isImageFile(file)) {
      if (file.size > MAX_IMAGE_ATTACHMENT_BYTES) {
        errors.push(`${file.name} 超过 10 MB 图片大小限制`)
        continue
      }
      try {
        const dataUrl = await readFileAsDataUrl(file)
        const commaIdx = dataUrl.indexOf(',')
        const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : ''
        if (!base64) {
          errors.push(`无法解析图片：${file.name}`)
          continue
        }
        const mimeType = guessImageMime(file)
        pendingAttachments.value.push({
          id: `att_${Date.now()}_${Math.random().toString(16).slice(2, 7)}`,
          name: file.name || 'image.png',
          kind: 'image',
          mimeType,
          size: file.size,
          previewUrl: dataUrl,
          dataBase64: base64,
        })
      } catch (err) {
        errors.push(err instanceof Error ? err.message : `读取图片失败：${file.name}`)
      }
      continue
    }

    if (file.size > maxTextBytes) {
      errors.push(`${file.name} 超过 ${behavior.value.maxTextAttachmentMib || 4} MB 文本附件限制`)
      continue
    }
    try {
      const text = await file.text()
      if (text.includes('\u0000')) {
        errors.push(`暂不支持二进制文件：${file.name}（请选择图片、文本或代码文件）`)
        continue
      }
      pendingAttachments.value.push({
        id: `att_${Date.now()}_${Math.random().toString(16).slice(2, 7)}`,
        name: file.name,
        kind: 'text',
        mimeType: file.type || 'text/plain',
        size: file.size,
        textContent: text,
      })
    } catch (err) {
      errors.push(err instanceof Error ? err.message : `读取文件失败：${file.name}`)
    }
  }

  if (errors.length) {
    errorText.value = errors.join('；')
  }
}

function removePendingAttachment(id: string) {
  pendingAttachments.value = pendingAttachments.value.filter(a => a.id !== id)
}

function openAttachmentPicker() {
  if (streaming.value) return
  fileInputRef.value?.click()
}

async function handleFileInputChange(ev: Event) {
  const input = ev.target as HTMLInputElement | null
  if (!input?.files?.length) return
  await addAttachmentFiles(input.files)
  input.value = ''
}

function handleComposerPaste(ev: ClipboardEvent) {
  const files = ev.clipboardData?.files
  if (!files?.length) return
  const imageFiles = Array.from(files).filter(isImageFile)
  if (!imageFiles.length) return
  ev.preventDefault()
  void addAttachmentFiles(imageFiles)
}

function handleComposerDragOver(ev: DragEvent) {
  if (ev.dataTransfer?.types?.includes('Files')) {
    draggingFiles.value = true
  }
}

function handleComposerDragLeave(ev: DragEvent) {
  const current = ev.currentTarget as HTMLElement | null
  const related = ev.relatedTarget as Node | null
  if (current && related && current.contains(related)) return
  draggingFiles.value = false
}

function handleComposerDrop(ev: DragEvent) {
  draggingFiles.value = false
  const files = ev.dataTransfer?.files
  if (files?.length) {
    void addAttachmentFiles(files)
  }
}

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
  contextMenuOpen.value = false
  hoveredProviderId.value = null
}

function onDocumentPointerDown(event: PointerEvent) {
  if (!modelMenuOpen.value && !thinkingMenuOpen.value && !contextMenuOpen.value) return
  const target = event.target as Node | null
  if (!target) return
  if (
    modelTriggerRef.value?.contains(target) ||
    thinkingTriggerRef.value?.contains(target) ||
    contextTriggerRef.value?.contains(target) ||
    providerMenuRef.value?.contains(target) ||
    modelSubmenuRef.value?.contains(target) ||
    thinkingMenuRef.value?.contains(target) ||
    contextMenuRef.value?.contains(target)
  ) {
    return
  }
  closeAllMenus()
}

function onWindowKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && (modelMenuOpen.value || thinkingMenuOpen.value || contextMenuOpen.value)) {
    event.stopPropagation()
    closeAllMenus()
  }
}

function handleMessageEnter(id?: string) {
  hoveredMessageId.value = id || null
}

function handleMessageLeave(id?: string) {
  if (!id || hoveredMessageId.value === id) {
    hoveredMessageId.value = null
  }
}

function clearHoveredMessage() {
  hoveredMessageId.value = null
}

onMounted(() => {
  void loadConfig()
  messages.value = loadAiHistory(props.vaultId)
  void renderMermaidPreviews(true)
  void nextTick(scrollMessagesToBottom)
  document.addEventListener('pointerdown', onDocumentPointerDown, true)
  document.documentElement.addEventListener('mouseleave', clearHoveredMessage)
  window.addEventListener('keydown', onWindowKeydown)
  window.addEventListener('resize', closeAllMenus)
  window.addEventListener('blur', clearHoveredMessage)
  if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined') {
    themeObserver = new MutationObserver(() => {
      themeHint.value = currentThemeHint()
      void renderMermaidPreviews(true)
    })
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-color-mode'],
    })
  }
})

watch(
  () => props.vaultId,
  nextId => {
    messages.value = loadAiHistory(nextId)
    mermaidSvgMap.value = {}
    expandedThinkingIds.value = {}
    hoveredMessageId.value = null
    void renderMermaidPreviews(true)
    void nextTick(scrollMessagesToBottom)
    contextOverridePath.value = null
    closeAllMenus()
  },
)

watch(
  [() => messages.value.length, streamText, streamThinking, streaming, repairStatusText, errorText],
  () => {
    scheduleScrollToBottom()
  },
  { flush: 'post' },
)

onBeforeUnmount(() => {
  void activeController?.cancel()
  stopThinkingTimer()
  if (scrollRafId !== null && typeof window !== 'undefined') {
    window.cancelAnimationFrame(scrollRafId)
    scrollRafId = null
  }
  if (copiedMessageTimer !== null) {
    clearTimeout(copiedMessageTimer)
    copiedMessageTimer = null
  }
  themeObserver?.disconnect()
  themeObserver = null
  document.removeEventListener('pointerdown', onDocumentPointerDown, true)
  document.documentElement.removeEventListener('mouseleave', clearHoveredMessage)
  window.removeEventListener('keydown', onWindowKeydown)
  window.removeEventListener('resize', closeAllMenus)
  window.removeEventListener('blur', clearHoveredMessage)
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

function formatProviderDisplayName(name: string): string {
  return name.replace(/\s*\((?:OpenAI|Anthropic)\)\s*$/i, '').trim() || name
}

const selectedModelLabel = computed(() => {
  const provider = selectedProvider.value
  const model = selectedModel.value
  if (provider && model) {
    return `${formatProviderDisplayName(provider.name)}/${model}`
  }
  return model || '选择模型'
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

const effectiveContextPath = computed<string | null>(() => {
  if (contextOverridePath.value === '') return null
  if (contextOverridePath.value !== null) return contextOverridePath.value
  if (behavior.value.activeNoteContext === 'off') return null
  return props.activeNotePath
})

const contextRangeLabel = computed(() => {
  const modeVal = behavior.value.activeNoteContext
  if (modeVal === '60' || modeVal === '120') return `${modeVal} 行`
  return '全文'
})

const contextCandidates = computed(() => {
  const list = props.vaultNotes ?? []
  const q = contextSearch.value.trim().toLowerCase()
  if (!q) return list
  return list.filter(p => p.toLowerCase().includes(q))
})

async function toggleContextMenu() {
  if (contextMenuOpen.value) {
    closeAllMenus()
    return
  }
  modelMenuOpen.value = false
  thinkingMenuOpen.value = false
  hoveredProviderId.value = null
  contextSearch.value = ''
  contextMenuStyle.value = computeAnchorAbove(contextTriggerRef.value, 280)
  contextMenuOpen.value = true
  await nextTick()
  if (contextMenuRef.value) {
    const actualWidth = contextMenuRef.value.offsetWidth || 280
    contextMenuStyle.value = computeAnchorAbove(contextTriggerRef.value, actualWidth)
  }
  contextSearchInputRef.value?.focus()
}

function selectContextFile(path: string) {
  contextOverridePath.value =
    path === props.activeNotePath && behavior.value.activeNoteContext !== 'off' ? null : path
  closeAllMenus()
}

function followActiveContext() {
  contextOverridePath.value = null
  closeAllMenus()
}

function clearContextFile() {
  contextOverridePath.value = ''
  closeAllMenus()
}

async function toggleModelMenu() {
  if (modelMenuOpen.value) {
    closeAllMenus()
    return
  }
  thinkingMenuOpen.value = false
  contextMenuOpen.value = false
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
  contextMenuOpen.value = false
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

  const contextPath = effectiveContextPath.value
  if (contextPath) {
    let rawText: string | null = null
    if (contextPath === props.activeNotePath) {
      rawText = props.activeNoteContent
    } else if (props.readNoteText) {
      rawText = await props.readNoteText(contextPath)
    }
    if (rawText) {
      const lines = rawText.split(/\r?\n/)
      let snippet = rawText
      if (behavior.value.activeNoteContext === '60') {
        snippet = lines.slice(0, 60).join('\n')
      } else if (behavior.value.activeNoteContext === '120') {
        snippet = lines.slice(0, 120).join('\n')
      }
      if (snippet.length > maxBytes) {
        snippet = snippet.slice(0, maxBytes)
      }
      const label = contextPath === props.activeNotePath ? '当前打开笔记' : '上下文笔记'
      parts.push(`[${label}：${contextPath}]\n${snippet}`)
      usedRefs += 1
    }
  }

  const mentioned = extractMentionedPaths(userPrompt)
  if (mentioned.length && props.readNoteText) {
    for (const path of mentioned) {
      if (usedRefs >= maxRefs) break
      if (
        path === contextPath &&
        (behavior.value.activeNoteContext === 'full' || behavior.value.activeNoteContext === 'off')
      ) {
        continue
      }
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
  attachments: PendingAttachment[] = [],
  selectionContext: AiSelectionSnapshot | null = null,
) {
  const provider = selectedProvider.value
  const model = selectedModel.value.trim()
  if (!provider || !model) {
    errorText.value = '请先在下方选择或配置 AI 服务商与模型。'
    return
  }

  errorText.value = null
  const now = new Date().toISOString()

  const storedAttachments: AiMessageAttachment[] | undefined = attachments.length
    ? attachments.map(({ dataBase64: _b, textContent: _t, ...meta }) => meta)
    : undefined

  if (!isRepair) {
    messages.value.push({
      id: `u_${Date.now()}`,
      role: 'user',
      content: userPrompt,
      mode: targetMode,
      createdAt: now,
      attachments: storedAttachments,
    })
    saveAiHistory(props.vaultId, messages.value, behavior.value.saveHistory)
  }

  const contextPrefix = isRepair ? '' : await buildContextPrefix(userPrompt)
  const selectionPrefix = selectionContext
    ? `[选中片段（来自 ${selectionContext.notePath}）]\n${selectionContext.text}`
    : ''
  const textAttachmentPrefix = attachments
    .filter(a => a.kind === 'text' && a.textContent != null)
    .map(a => `[附件：${a.name}]\n${a.textContent}`)
    .join('\n\n')
  const combinedPrefix = [
    contextPrefix ? contextPrefix.replace(/\n\n---\n$/, '') : '',
    selectionPrefix,
    textAttachmentPrefix,
  ]
    .filter(Boolean)
    .join('\n\n')
  const finalPrefix = combinedPrefix ? `${combinedPrefix}\n\n---\n` : ''
  const imagePayload: AiChatImage[] = attachments
    .filter(a => a.kind === 'image' && a.dataBase64)
    .map(a => ({
      mimeType: a.mimeType,
      dataBase64: a.dataBase64!,
      name: a.name,
    }))

  const recentHistory: AiChatMessage[] = isRepair
    ? [{ role: 'user', content: userPrompt }]
    : messages.value.slice(-10).map((m, idx, arr) => {
        const isLatestUser = idx === arr.length - 1 && m.role === 'user'
        return {
          role: m.role,
          content: isLatestUser ? `${finalPrefix}${m.content}` : m.content,
          images: isLatestUser && imagePayload.length ? imagePayload : undefined,
        }
      })

  streaming.value = true
  streamText.value = ''
  streamThinking.value = ''
  streamThinkingDone.value = false
  streamThinkingExpanded.value = true
  streamThinkingDurationMs.value = null
  streamThinkingElapsedSec.value = 0
  repairStatusText.value = null
  let thinkingStartedAt: number | null = null

  const markThinkingComplete = () => {
    stopThinkingTimer()
    if (!streamThinking.value || streamThinkingDone.value) return
    streamThinkingDone.value = true
    streamThinkingDurationMs.value = thinkingStartedAt ? Date.now() - thinkingStartedAt : null
    streamThinkingExpanded.value = false
  }

  try {
    const controller = startAiChatStream({
      providerId: provider.id,
      model,
      systemPrompt: buildSystemPrompt(targetMode),
      messages: recentHistory,
      thinkingLevel: thinkingLevel.value,
      onThinkingDelta(delta) {
        if (!delta) return
        if (thinkingStartedAt === null) {
          thinkingStartedAt = Date.now()
          startThinkingTimer(thinkingStartedAt)
          streamThinkingExpanded.value = true
        }
        streamThinking.value += delta
      },
      onDelta(delta) {
        if (!delta) return
        markThinkingComplete()
        streamText.value += delta
      },
    })
    activeController = controller
    const streamResult = await controller.promise
    markThinkingComplete()
    let finalText = streamResult.text
    let finalThinking = streamResult.thinking || streamThinking.value
    let finalThinkingDurationMs = streamThinkingDurationMs.value
    let artifact = await extractArtifactFromResponse(targetMode, finalText)

    // Mermaid 语法校验失败时自动发起 1 次自修复重试
    if (!isRepair && artifact?.kind === 'mermaid' && !artifact.valid) {
      const ext = extractMermaidSource(artifact.payload)
      const repairPrompt = buildMermaidRepairPrompt(
        ext.source,
        artifact.warning || '语法校验失败',
      )
      repairStatusText.value = 'Mermaid 语法校验未通过，正在自动修复…'
      streamText.value = ''
      streamThinking.value = ''
      streamThinkingDone.value = false
      streamThinkingExpanded.value = true
      streamThinkingDurationMs.value = null
      streamThinkingElapsedSec.value = 0
      thinkingStartedAt = null
      stopThinkingTimer()
      try {
        const repairController = startAiChatStream({
          providerId: provider.id,
          model,
          systemPrompt: buildSystemPrompt('mermaid'),
          messages: [{ role: 'user', content: repairPrompt }],
          thinkingLevel: thinkingLevel.value,
          onThinkingDelta(delta) {
            if (!delta) return
            if (thinkingStartedAt === null) {
              thinkingStartedAt = Date.now()
              startThinkingTimer(thinkingStartedAt)
              streamThinkingExpanded.value = true
            }
            streamThinking.value += delta
          },
          onDelta(delta) {
            if (!delta) return
            markThinkingComplete()
            streamText.value += delta
          },
        })
        activeController = repairController
        const repairedResult = await repairController.promise
        markThinkingComplete()
        const repairedText = repairedResult.text
        const repairedArtifact = await extractArtifactFromResponse('mermaid', repairedText)
        if (repairedArtifact) {
          finalText = repairedText
          finalThinking = repairedResult.thinking || streamThinking.value
          finalThinkingDurationMs = streamThinkingDurationMs.value
          artifact = repairedArtifact
          if (repairedArtifact.valid) {
            showNotice('Mermaid 语法已自动修复')
          }
        }
      } catch {
        /* 保留首次生成结果，用户仍可手动点击“自动修复” */
      } finally {
        repairStatusText.value = null
      }
    }

    const cleanedThinking = finalThinking.trim() ? finalThinking : undefined
    if (selectionContext && finalText.trim()) {
      const cleanedPayload = cleanSelectionModelOutput(finalText)
      if (artifact) {
        artifact = {
          ...artifact,
          selectionTarget: {
            notePath: selectionContext.notePath,
            from: selectionContext.from,
            to: selectionContext.to,
            originalText: selectionContext.text,
          },
        }
      } else {
        artifact = {
          kind: 'markdown',
          title: '选区处理结果',
          payload: cleanedPayload,
          valid: cleanedPayload.length > 0,
          selectionTarget: {
            notePath: selectionContext.notePath,
            from: selectionContext.from,
            to: selectionContext.to,
            originalText: selectionContext.text,
          },
        }
      }
    }
    messages.value.push({
      id: `a_${Date.now()}`,
      role: 'assistant',
      content: finalText,
      thinking: cleanedThinking,
      thinkingDurationMs:
        cleanedThinking && finalThinkingDurationMs != null ? finalThinkingDurationMs : undefined,
      mode: targetMode,
      createdAt: new Date().toISOString(),
      artifact,
    })
    saveAiHistory(props.vaultId, messages.value, behavior.value.saveHistory)
    if (artifact?.kind === 'mermaid' && artifact.valid) {
      void renderMermaidPreviews()
    }
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : String(error)
  } finally {
    stopThinkingTimer()
    streaming.value = false
    streamText.value = ''
    streamThinking.value = ''
    streamThinkingDone.value = false
    streamThinkingExpanded.value = true
    streamThinkingDurationMs.value = null
    streamThinkingElapsedSec.value = 0
    repairStatusText.value = null
    activeController = null
  }
}

async function runSelectionAction(
  action: AiSelectionAction,
  snapshot: AiSelectionSnapshot,
) {
  if (streaming.value) {
    showNotice('当前正在生成，请先等待完成或停止')
    return
  }
  const provider = selectedProvider.value
  const model = selectedModel.value.trim()
  if (!provider || !model) {
    errorText.value = '请先在下方选择或配置 AI 服务商与模型。'
    return
  }

  errorText.value = null
  pendingSelection.value = null
  closeAllMenus()

  const actionLabel = action === 'expand' ? 'AI 扩写' : 'AI 改写'
  const previewSnippet = snapshot.text.length > 260
    ? `${snapshot.text.slice(0, 260)}…`
    : snapshot.text
  messages.value.push({
    id: `u_${Date.now()}`,
    role: 'user',
    content: `${actionLabel}选中片段（${snapshot.notePath}）：\n${previewSnippet}`,
    mode: 'markdown',
    createdAt: new Date().toISOString(),
  })
  saveAiHistory(props.vaultId, messages.value, behavior.value.saveHistory)

  streaming.value = true
  streamText.value = ''
  streamThinking.value = ''
  streamThinkingDone.value = false
  streamThinkingExpanded.value = true
  streamThinkingDurationMs.value = null
  streamThinkingElapsedSec.value = 0
  repairStatusText.value = null
  let thinkingStartedAt: number | null = null

  const markThinkingComplete = () => {
    stopThinkingTimer()
    if (!streamThinking.value || streamThinkingDone.value) return
    streamThinkingDone.value = true
    streamThinkingDurationMs.value = thinkingStartedAt ? Date.now() - thinkingStartedAt : null
    streamThinkingExpanded.value = false
  }

  try {
    const controller = startAiChatStream({
      providerId: provider.id,
      model,
      systemPrompt: buildSelectionSystemPrompt(action),
      messages: [
        {
          role: 'user',
          content: buildSelectionUserPrompt(action, snapshot),
        },
      ],
      thinkingLevel: thinkingLevel.value,
      onThinkingDelta(delta) {
        if (!delta) return
        if (thinkingStartedAt === null) {
          thinkingStartedAt = Date.now()
          startThinkingTimer(thinkingStartedAt)
          streamThinkingExpanded.value = true
        }
        streamThinking.value += delta
      },
      onDelta(delta) {
        if (!delta) return
        markThinkingComplete()
        streamText.value += delta
      },
    })
    activeController = controller
    const streamResult = await controller.promise
    markThinkingComplete()

    const cleaned = cleanSelectionModelOutput(streamResult.text)
    const finalThinking = streamResult.thinking || streamThinking.value
    const cleanedThinking = finalThinking.trim() ? finalThinking : undefined
    messages.value.push({
      id: `a_${Date.now()}`,
      role: 'assistant',
      content: cleaned || streamResult.text,
      thinking: cleanedThinking,
      thinkingDurationMs:
        cleanedThinking && streamThinkingDurationMs.value != null
          ? streamThinkingDurationMs.value
          : undefined,
      mode: 'markdown',
      createdAt: new Date().toISOString(),
      artifact: cleaned
        ? {
            kind: 'markdown',
            title: `${actionLabel}结果`,
            payload: cleaned,
            valid: true,
            selectionTarget: {
              notePath: snapshot.notePath,
              from: snapshot.from,
              to: snapshot.to,
              originalText: snapshot.text,
              action,
            },
          }
        : undefined,
    })
    saveAiHistory(props.vaultId, messages.value, behavior.value.saveHistory)
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : String(error)
  } finally {
    stopThinkingTimer()
    streaming.value = false
    streamText.value = ''
    streamThinking.value = ''
    streamThinkingDone.value = false
    streamThinkingExpanded.value = true
    streamThinkingDurationMs.value = null
    streamThinkingElapsedSec.value = 0
    repairStatusText.value = null
    activeController = null
  }
}

function attachSelection(snapshot: AiSelectionSnapshot) {
  errorText.value = null
  pendingSelection.value = snapshot
  closeAllMenus()
  showNotice('已附带选中片段到输入框')
  void nextTick(() => {
    textareaRef.value?.focus()
  })
}

async function handleSend() {
  const text = draft.value.trim()
  const attachments = [...pendingAttachments.value]
  const selectionCtx = pendingSelection.value
  if ((!text && !attachments.length && !selectionCtx) || streaming.value) return
  mentionOpen.value = false
  closeAllMenus()
  draft.value = ''
  pendingAttachments.value = []
  pendingSelection.value = null
  const fallbackPrompt = selectionCtx ? '请分析并优化这段选中内容' : '请分析附件内容'
  await runGeneration(text || fallbackPrompt, mode.value, false, attachments, selectionCtx)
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

function handleApplySelection(msg: AiStoredMessage, applyMode: 'replace' | 'insertAfter') {
  const target = msg.artifact?.selectionTarget
  if (!msg.artifact || !target) return
  emit('applySelection', {
    notePath: target.notePath,
    from: target.from,
    to: target.to,
    originalText: target.originalText,
    replacement: msg.artifact.payload,
    mode: applyMode,
  })
}

defineExpose({
  attachSelection,
  runSelectionAction,
})

async function handleCopy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    showNotice('已复制到剪贴板')
    return true
  } catch {
    showNotice('复制失败')
    return false
  }
}

async function handleCopyMessage(msg: AiStoredMessage) {
  if (!msg.content) return
  const ok = await handleCopy(msg.content)
  if (!ok) return
  copiedMessageId.value = msg.id
  if (copiedMessageTimer !== null) clearTimeout(copiedMessageTimer)
  copiedMessageTimer = setTimeout(() => {
    if (copiedMessageId.value === msg.id) copiedMessageId.value = null
    copiedMessageTimer = null
  }, 1800)
}

function handleMessagesClick(ev: MouseEvent) {
  const target = ev.target instanceof Element ? ev.target : null
  const copyBtn = target?.closest<HTMLButtonElement>('[data-ai-copy-code]')
  if (!copyBtn) return
  const block = copyBtn.closest('.ai-md-code-block')
  const codeText = block?.querySelector('pre code')?.textContent ?? ''
  if (!codeText) return
  void handleCopy(codeText)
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
          <button type="button" class="ai-mini-btn is-danger" @click="handleApproval(req.id, false)">
            拒绝
          </button>
          <button type="button" class="ai-mini-btn is-primary" @click="handleApproval(req.id, true)">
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
    <div
      ref="messagesContainerRef"
      class="ai-messages"
      @click="handleMessagesClick"
      @mouseleave="clearHoveredMessage"
      @pointerleave="clearHoveredMessage"
    >
      <div v-if="!messages.length && !streaming" class="ai-empty">
        <p class="ai-empty-title">在侧栏直接生成笔记与图表</p>
        <p class="ai-empty-sub">支持 Markdown 笔记、原生 <code>.mind</code> 思维导图、内嵌 <code>mindmap</code> 块与 <code>Mermaid</code> 流程图。输入 <code>@</code> 可引用库内笔记。</p>
      </div>

      <div
        v-for="msg in messages"
        :key="msg.id"
        class="ai-msg-item"
        :class="msg.role"
        @mouseenter="handleMessageEnter(msg.id)"
        @mouseleave="handleMessageLeave(msg.id)"
        @pointerleave="handleMessageLeave(msg.id)"
      >
        <article class="ai-msg" :class="msg.role">
          <div v-if="msg.attachments?.length" class="ai-msg-attachments">
            <div v-for="att in msg.attachments" :key="att.id" class="ai-msg-att-chip" :title="`${att.name} (${formatFileSize(att.size)})`">
              <img v-if="att.kind === 'image' && att.previewUrl" :src="att.previewUrl" :alt="att.name" class="ai-msg-att-thumb" />
              <svg v-else class="ai-msg-att-icon" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <path d="M14 2v6h6" />
              </svg>
              <span class="ai-msg-att-name">{{ att.name }}</span>
            </div>
          </div>
          <div v-if="msg.role === 'assistant' && msg.thinking" class="ai-thinking" :class="{ expanded: isMessageThinkingExpanded(msg.id) }">
            <button
              type="button"
              class="ai-thinking-toggle"
              :aria-expanded="isMessageThinkingExpanded(msg.id)"
              @click="toggleMessageThinking(msg.id)"
            >
              <svg class="ai-thinking-icon" viewBox="0 0 24 24" aria-hidden="true">
                <ellipse cx="12" cy="12" rx="9.5" ry="4" transform="rotate(-35 12 12)" />
                <ellipse cx="12" cy="12" rx="9.5" ry="4" transform="rotate(35 12 12)" />
                <circle cx="12" cy="12" r="1.7" fill="currentColor" stroke="none" />
              </svg>
              <span class="ai-thinking-label">{{ formatThinkingDurationLabel(msg.thinkingDurationMs) }}</span>
              <svg class="ai-thinking-caret" viewBox="0 0 16 16" aria-hidden="true">
                <path d="m4.2 6.2 3.8 3.8 3.8-3.8" />
              </svg>
            </button>
            <div class="ai-thinking-collapse" :aria-hidden="!isMessageThinkingExpanded(msg.id)">
              <div class="ai-thinking-collapse-inner">
                <div
                  class="ai-thinking-body ai-md"
                  v-html="renderAiMarkdown(msg.thinking)"
                />
              </div>
            </div>
          </div>
          <div
            v-if="msg.role === 'assistant'"
            class="ai-msg-body ai-md"
            v-html="renderAiMarkdown(msg.content)"
          />
          <div v-else class="ai-msg-body">{{ msg.content }}</div>

          <div
            v-if="msg.artifact?.kind === 'mermaid' && mermaidSvgMap[msg.id]"
            class="ai-mermaid-preview"
            aria-label="Mermaid 流程图预览"
            v-html="mermaidSvgMap[msg.id]"
          />

          <AiMindMapPreview
            v-if="getMindMapPreviewSource(msg)"
            :source="getMindMapPreviewSource(msg)!"
            :theme="themeHint"
            :note-path="activeNotePath"
            :read-note-text="readNoteText"
          />

          <div v-if="msg.artifact" class="ai-artifact-bar">
            <span class="ai-artifact-tag" :class="{ invalid: !msg.artifact.valid }">
              {{
                msg.artifact.selectionTarget
                  ? msg.artifact.selectionTarget.action === 'expand'
                    ? 'AI 扩写结果'
                    : msg.artifact.selectionTarget.action === 'rewrite'
                      ? 'AI 改写结果'
                      : '选区处理结果'
                  : msg.artifact.kind === 'mindmap-file'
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
              <template v-if="msg.artifact.selectionTarget">
                <button
                  type="button"
                  class="ai-mini-btn is-primary"
                  @click="handleApplySelection(msg, 'replace')"
                >
                  替换选中内容
                </button>
                <button
                  type="button"
                  class="ai-mini-btn"
                  @click="handleApplySelection(msg, 'insertAfter')"
                >
                  插入到选区后
                </button>
              </template>
              <template v-else>
                <button
                  v-if="msg.artifact.kind === 'mermaid' && !msg.artifact.valid"
                  type="button"
                  class="ai-mini-btn is-primary"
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
                  v-if="msg.artifact.kind === 'markdown' || msg.artifact.kind === 'mindmap-file' || msg.artifact.kind === 'mermaid'"
                  type="button"
                  class="ai-mini-btn is-primary"
                  @click="handleSaveArtifactAsFile(msg)"
                >
                  {{ msg.artifact.kind === 'mindmap-file' ? '存为 .mind' : '新建 .md' }}
                </button>
              </template>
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

        <div v-if="msg.content" class="ai-msg-actions">
          <button
            v-if="hoveredMessageId === msg.id"
            type="button"
            class="ai-msg-copy-btn"
            :class="{ copied: copiedMessageId === msg.id }"
            :aria-label="copiedMessageId === msg.id ? '已复制' : '复制消息'"
            :title="copiedMessageId === msg.id ? '已复制' : '复制'"
            @click="handleCopyMessage(msg)"
          >
            <svg v-if="copiedMessageId === msg.id" viewBox="0 0 24 24" aria-hidden="true">
              <path d="m5 12.5 4.5 4.5L19 7.5" />
            </svg>
            <svg v-else viewBox="0 0 24 24" aria-hidden="true">
              <rect x="9" y="9" width="11" height="11" rx="2" />
              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
            </svg>
          </button>
        </div>
      </div>

      <div v-if="streaming" class="ai-msg-item assistant">
        <article class="ai-msg assistant streaming">
          <div v-if="repairStatusText" class="ai-repair-hint">{{ repairStatusText }}</div>
          <div v-if="streamThinking" class="ai-thinking" :class="{ expanded: streamThinkingExpanded, active: !streamThinkingDone }">
            <button
              type="button"
              class="ai-thinking-toggle"
              :aria-expanded="streamThinkingExpanded"
              @click="toggleStreamThinking"
            >
              <svg class="ai-thinking-icon" :class="{ spinning: !streamThinkingDone }" viewBox="0 0 24 24" aria-hidden="true">
                <ellipse cx="12" cy="12" rx="9.5" ry="4" transform="rotate(-35 12 12)" />
                <ellipse cx="12" cy="12" rx="9.5" ry="4" transform="rotate(35 12 12)" />
                <circle cx="12" cy="12" r="1.7" fill="currentColor" stroke="none" />
              </svg>
              <span class="ai-thinking-label">
                {{ streamThinkingDone ? formatThinkingDurationLabel(streamThinkingDurationMs) : streamingThinkingLabel }}
              </span>
              <svg class="ai-thinking-caret" viewBox="0 0 16 16" aria-hidden="true">
                <path d="m4.2 6.2 3.8 3.8 3.8-3.8" />
              </svg>
            </button>
            <div class="ai-thinking-collapse" :aria-hidden="!streamThinkingExpanded">
              <div class="ai-thinking-collapse-inner">
                <div
                  class="ai-thinking-body ai-md"
                  v-html="renderedStreamThinkingHtml"
                />
              </div>
            </div>
          </div>
          <div
            v-if="streamText"
            class="ai-msg-body ai-md"
            v-html="renderedStreamHtml"
          />
          <div v-else-if="!streamThinking" class="ai-msg-body ai-stream-placeholder">正在生成…</div>
        </article>
      </div>

      <p v-if="errorText" class="ai-error">{{ errorText }}</p>
      <p v-if="notice" class="ai-toast">{{ notice }}</p>
    </div>

    <!-- 输入区 -->
    <div
      class="ai-composer"
      :class="{ 'is-dragover': draggingFiles }"
      @dragover.prevent="handleComposerDragOver"
      @dragleave="handleComposerDragLeave"
      @drop.prevent="handleComposerDrop"
    >
      <input
        ref="fileInputRef"
        type="file"
        multiple
        class="ai-file-input"
        aria-hidden="true"
        tabindex="-1"
        @change="handleFileInputChange"
      />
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

      <div class="ai-ctx-bar">
        <button
          ref="contextTriggerRef"
          type="button"
          class="ai-ctx-trigger"
          :class="{ open: contextMenuOpen, empty: !effectiveContextPath }"
          aria-haspopup="menu"
          :aria-expanded="contextMenuOpen"
          :title="effectiveContextPath ? `上下文：${effectiveContextPath}（${contextRangeLabel}），点击切换文件` : '点击选择上下文文件'"
          @click="toggleContextMenu"
        >
          <svg class="ai-ctx-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <path d="M14 2v6h6" />
          </svg>
          <span class="ai-ctx-text">
            <template v-if="effectiveContextPath">
              上下文：{{ effectiveContextPath }}（{{ contextRangeLabel }}）
            </template>
            <template v-else>
              上下文：无文件
            </template>
          </span>
          <svg class="ai-ctx-caret" viewBox="0 0 16 16" aria-hidden="true">
            <path d="m4.2 6.2 3.8 3.8 3.8-3.8" />
          </svg>
        </button>
        <button
          v-if="effectiveContextPath"
          type="button"
          class="ai-ctx-clear"
          title="清空上下文文件"
          aria-label="清空上下文文件"
          @click="clearContextFile"
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="m4.5 4.5 7 7M11.5 4.5l-7 7" />
          </svg>
        </button>
      </div>
      <div v-if="pendingSelection" class="ai-selection-bar" aria-label="已附带的编辑器选区">
        <div class="ai-selection-chip" :title="pendingSelection.text">
          <svg class="ai-selection-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M5 7h14M5 12h10M5 17h12" />
          </svg>
          <span class="ai-selection-text">
            选中片段：{{ formatSelectionPreview(pendingSelection.text) }}
          </span>
          <span class="ai-selection-len">{{ pendingSelection.text.length }} 字</span>
          <button
            type="button"
            class="ai-att-remove"
            aria-label="移除选中片段"
            title="移除选中片段"
            @click="clearPendingSelection"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="m4.5 4.5 7 7M11.5 4.5l-7 7" />
            </svg>
          </button>
        </div>
      </div>
      <div v-if="pendingAttachments.length" class="ai-attachments-bar" aria-label="已添加的附件">
        <div
          v-for="att in pendingAttachments"
          :key="att.id"
          class="ai-att-chip"
          :title="`${att.name} (${formatFileSize(att.size)})`"
        >
          <img
            v-if="att.kind === 'image' && att.previewUrl"
            :src="att.previewUrl"
            :alt="att.name"
            class="ai-att-thumb"
          />
          <svg v-else class="ai-att-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <path d="M14 2v6h6" />
          </svg>
          <span class="ai-att-meta">
            <span class="ai-att-name">{{ att.name }}</span>
            <span class="ai-att-size">{{ formatFileSize(att.size) }}</span>
          </span>
          <button
            type="button"
            class="ai-att-remove"
            :aria-label="`移除附件 ${att.name}`"
            title="移除附件"
            @click="removePendingAttachment(att.id)"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="m4.5 4.5 7 7M11.5 4.5l-7 7" />
            </svg>
          </button>
        </div>
      </div>
      <div class="ai-composer-box">
        <textarea
          ref="textareaRef"
          v-model="draft"
          rows="3"
          class="ai-textarea"
          :placeholder="activePlaceholder"
          @input="updateMentionState"
          @click="updateMentionState"
          @paste="handleComposerPaste"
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
              :title="selectedProvider && selectedModel ? `${selectedProvider.name}/${selectedModel}` : '选择模型'"
              @click="toggleModelMenu"
            >
              <svg class="ai-pill-icon" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0V8ZM12 17v4" />
              </svg>
              <span class="ai-pill-text">{{ selectedModelLabel }}</span>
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

          <div class="ai-foot-right">
            <button
              type="button"
              class="ai-attach-btn"
              :class="{ active: pendingAttachments.length > 0 }"
              :disabled="streaming"
              title="添加附件（图片、文本或代码文件）"
              aria-label="添加附件"
              @click="openAttachmentPicker"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
              </svg>
            </button>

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
              :disabled="!draft.trim() && !pendingAttachments.length && !pendingSelection"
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

      <!-- 上下文文件选择菜单 -->
      <div
        v-if="contextMenuOpen"
        ref="contextMenuRef"
        class="ai-float-menu ai-context-menu"
        :style="contextMenuStyle"
        role="menu"
        aria-label="选择上下文文件"
      >
        <div class="ai-context-search-wrap">
          <input
            ref="contextSearchInputRef"
            v-model="contextSearch"
            type="text"
            class="ai-context-search"
            placeholder="搜索当前库文件…"
            autocomplete="off"
            @keydown.escape.stop="closeAllMenus"
          />
        </div>

        <button
          type="button"
          role="menuitemradio"
          :aria-checked="!effectiveContextPath"
          class="ai-float-item"
          :class="{ selected: !effectiveContextPath }"
          @click="clearContextFile"
        >
          <span class="ai-float-label">不使用上下文文件</span>
          <svg v-if="!effectiveContextPath" class="ai-float-check" viewBox="0 0 16 16" aria-hidden="true">
            <path d="m3.5 8.2 3 3 6-6.2" />
          </svg>
        </button>

        <button
          v-if="activeNotePath && behavior.activeNoteContext !== 'off' && contextOverridePath !== null"
          type="button"
          role="menuitem"
          class="ai-float-item"
          @click="followActiveContext"
        >
          <span class="ai-float-label">跟随当前笔记（{{ activeNotePath }}）</span>
        </button>

        <div class="ai-float-sep" role="separator" />

        <div class="ai-context-list">
          <div v-if="!contextCandidates.length" class="ai-float-empty">
            {{ contextSearch.trim() ? '没有匹配的文件' : '当前库暂无笔记文件' }}
          </div>
          <button
            v-for="notePath in contextCandidates"
            :key="notePath"
            type="button"
            role="menuitemradio"
            :aria-checked="effectiveContextPath === notePath"
            class="ai-float-item"
            :class="{ selected: effectiveContextPath === notePath }"
            :title="notePath"
            @click="selectContextFile(notePath)"
          >
            <span class="ai-float-label">{{ notePath }}</span>
            <svg
              v-if="effectiveContextPath === notePath"
              class="ai-float-check"
              viewBox="0 0 16 16"
              aria-hidden="true"
            >
              <path d="m3.5 8.2 3 3 6-6.2" />
            </svg>
          </button>
        </div>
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
  padding: 14px 14px 18px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.ai-empty {
  padding: 28px 10px;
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
  line-height: 1.55;
}
.ai-msg-item {
  display: flex;
  flex-direction: column;
}
.ai-msg-item.user {
  align-self: flex-end;
  align-items: flex-end;
  max-width: 88%;
}
.ai-msg-item.assistant {
  align-items: stretch;
}
.ai-msg {
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
}
.ai-msg.user {
  border-radius: 14px;
  padding: 8px 14px;
  background: color-mix(in srgb, var(--surface, #eceef1) 76%, var(--bg, #f3f4f6));
  color: var(--ink, #111827);
  max-width: 100%;
}
.ai-msg.assistant {
  background: transparent;
  border: none;
  border-radius: 0;
  padding: 2px 0;
  color: var(--ink, #111827);
}
.ai-stream-placeholder {
  color: var(--muted, #6b7280);
  font-size: 12px;
}
.ai-thinking {
  margin-bottom: 10px;
}
.ai-thinking-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  margin-left: -6px;
  padding: 3px 7px 3px 6px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--muted, #6b7280);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.35;
  text-align: left;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}
.ai-thinking-toggle:hover {
  background: color-mix(in srgb, var(--surface, #eceef1) 80%, transparent);
  color: var(--ink, #111827);
}
.ai-thinking-icon {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.55;
  stroke-linecap: round;
  stroke-linejoin: round;
  opacity: 0.82;
}
.ai-thinking-icon.spinning {
  color: var(--accent, #2f5b48);
  opacity: 1;
  animation: ai-thinking-spin 2.2s linear infinite;
}
@keyframes ai-thinking-spin {
  to {
    transform: rotate(360deg);
  }
}
.ai-thinking-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ai-thinking.active .ai-thinking-label {
  background: linear-gradient(
    90deg,
    var(--muted, #6b7280) 0%,
    var(--ink, #111827) 45%,
    var(--muted, #6b7280) 90%
  );
  background-size: 220% 100%;
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  animation: ai-thinking-shimmer 1.8s linear infinite;
}
@keyframes ai-thinking-shimmer {
  0% {
    background-position: 100% 0;
  }
  100% {
    background-position: -100% 0;
  }
}
.ai-thinking-caret {
  width: 12px;
  height: 12px;
  flex-shrink: 0;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
  opacity: 0.65;
  transform: rotate(-90deg);
  transition: transform 0.24s cubic-bezier(0.22, 1, 0.36, 1);
}
.ai-thinking.expanded .ai-thinking-caret {
  transform: rotate(0deg);
}
.ai-thinking-collapse {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  transition:
    grid-template-rows 0.28s cubic-bezier(0.22, 1, 0.36, 1),
    opacity 0.22s ease;
}
.ai-thinking.expanded .ai-thinking-collapse {
  grid-template-rows: 1fr;
  opacity: 1;
}
.ai-thinking-collapse-inner {
  overflow: hidden;
  min-height: 0;
}
.ai-thinking-body {
  margin: 6px 0 4px 6px;
  padding: 2px 0 2px 12px;
  border-left: 2px solid color-mix(in srgb, var(--line, #d1d5db) 95%, transparent);
  font-size: 12px;
  line-height: 1.65;
  color: var(--muted, #6b7280);
}
.ai-msg-actions {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  padding-top: 4px;
  height: 24px;
}
.ai-msg-item.user .ai-msg-actions {
  justify-content: flex-end;
}
.ai-msg-copy-btn {
  width: 22px;
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  color: var(--muted, #6b7280);
  cursor: pointer;
  transition: background 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}
.ai-msg-copy-btn:hover {
  background: var(--surface, #eceef1);
  border-color: var(--line, #e5e7eb);
  color: var(--ink, #111827);
}
.ai-msg-copy-btn.copied {
  color: var(--accent, #2f5b48);
}
.ai-msg-copy-btn svg {
  width: 13.5px;
  height: 13.5px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.85;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.ai-md {
  white-space: normal;
  line-height: 1.62;
  overflow-wrap: anywhere;
}
.ai-md :deep(> :first-child) {
  margin-top: 0;
}
.ai-md :deep(> :last-child) {
  margin-bottom: 0;
}
.ai-md :deep(p) {
  margin: 0 0 0.55em;
}
.ai-md :deep(h1),
.ai-md :deep(h2),
.ai-md :deep(h3),
.ai-md :deep(h4),
.ai-md :deep(h5),
.ai-md :deep(h6) {
  margin: 0.85em 0 0.4em;
  font-weight: 650;
  line-height: 1.35;
  color: var(--ink, #111827);
}
.ai-md :deep(h1) {
  font-size: 1.25em;
}
.ai-md :deep(h2) {
  font-size: 1.15em;
}
.ai-md :deep(h3) {
  font-size: 1.05em;
}
.ai-md :deep(ul),
.ai-md :deep(ol) {
  margin: 0.35em 0 0.6em;
  padding-left: 1.45em;
}
.ai-md :deep(li) {
  margin: 0.2em 0;
}
.ai-md :deep(li > p) {
  margin: 0;
}
.ai-md :deep(li.ai-md-task) {
  list-style: none;
  margin-left: -1.25em;
  display: flex;
  align-items: flex-start;
  gap: 6px;
}
.ai-md :deep(li.ai-md-task > input[type='checkbox']) {
  margin-top: 3px;
  flex-shrink: 0;
}
.ai-md :deep(.ai-md-task-body) {
  min-width: 0;
  flex: 1;
}
.ai-md :deep(blockquote) {
  margin: 0.5em 0;
  padding: 4px 10px;
  border-left: 3px solid color-mix(in srgb, var(--accent, #2563eb) 45%, var(--line, #d1d5db));
  background: color-mix(in srgb, var(--bg, #f9fafb) 65%, transparent);
  color: var(--muted, #4b5563);
  border-radius: 0 6px 6px 0;
}
.ai-md :deep(code) {
  font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 0.9em;
  padding: 1px 4px;
  border-radius: 4px;
  background: var(--surface, #eceef1);
  color: var(--ink, #111827);
}
.ai-md :deep(.ai-md-code-block) {
  margin: 0.55em 0;
  border: 1px solid var(--line, #e5e7eb);
  border-radius: 7px;
  background: var(--bg, #f9fafb);
  overflow: hidden;
}
.ai-md :deep(.ai-md-code-head) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 8px;
  border-bottom: 1px solid var(--line, #e5e7eb);
  background: color-mix(in srgb, var(--surface, #eceef1) 60%, var(--bg, #f9fafb));
  font-size: 10.5px;
  color: var(--muted, #6b7280);
}
.ai-md :deep(.ai-md-code-lang) {
  font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  text-transform: lowercase;
}
.ai-md :deep(.ai-md-code-copy) {
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--muted, #6b7280);
  padding: 1px 6px;
  font-size: 10.5px;
  cursor: pointer;
}
.ai-md :deep(.ai-md-code-copy:hover) {
  background: var(--surface, #e5e7eb);
  color: var(--ink, #111827);
}
.ai-md :deep(pre) {
  margin: 0;
  padding: 8px 10px;
  overflow-x: auto;
  line-height: 1.5;
}
.ai-md :deep(pre code) {
  padding: 0;
  border-radius: 0;
  background: transparent;
  white-space: pre;
  font-size: 11.5px;
}
.ai-md :deep(.ai-md-table-wrap) {
  margin: 0.55em 0;
  overflow-x: auto;
}
.ai-md :deep(table) {
  width: 100%;
  border-collapse: collapse;
  font-size: 11.5px;
}
.ai-md :deep(th),
.ai-md :deep(td) {
  border: 1px solid var(--line, #e5e7eb);
  padding: 5px 8px;
  text-align: left;
}
.ai-md :deep(th) {
  background: color-mix(in srgb, var(--surface, #eceef1) 55%, var(--panel, #fff));
  font-weight: 600;
}
.ai-md :deep(hr) {
  border: none;
  border-top: 1px solid var(--line, #e5e7eb);
  margin: 0.75em 0;
}
.ai-md :deep(a) {
  color: var(--accent, #2563eb);
  text-decoration: underline;
  text-underline-offset: 2px;
}
.ai-md :deep(img) {
  max-width: 100%;
  height: auto;
  border-radius: 6px;
  display: block;
  margin: 0.4em 0;
}
.ai-mermaid-preview {
  margin-top: 8px;
  padding: 10px;
  border-radius: 7px;
  border: 1px solid var(--line, #e5e7eb);
  background: var(--bg, #f9fafb);
  overflow: auto;
  display: flex;
  justify-content: center;
}
.ai-mermaid-preview :deep(svg) {
  max-width: 100%;
  height: auto;
}
.ai-repair-hint {
  margin-bottom: 6px;
  font-size: 11px;
  font-weight: 600;
  color: var(--accent, #2563eb);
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
  align-items: center;
  gap: 6px;
}
.ai-mini-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-height: 0;
  height: 26px;
  padding: 0 10px;
  border: 1px solid var(--line, #d1d5db);
  border-radius: 6px;
  background: var(--panel, #fff);
  color: var(--ink, #111827);
  font-family: var(--font-ui, inherit);
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease;
}
.ai-mini-btn:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--accent, #2f5b48) 42%, var(--line, #d1d5db));
  background: color-mix(in srgb, var(--accent, #2f5b48) 7%, var(--panel, #fff));
  color: var(--accent, #2f5b48);
}
.ai-mini-btn.is-primary {
  border-color: color-mix(in srgb, var(--accent, #2f5b48) 85%, transparent);
  background: var(--accent, #2f5b48);
  color: var(--panel, #fffefa);
  font-weight: 600;
}
.ai-mini-btn.is-primary:hover:not(:disabled) {
  border-color: var(--accent-hover, #264c3b);
  background: var(--accent-hover, #264c3b);
  color: var(--panel, #fffefa);
}
.ai-mini-btn.is-danger {
  border-color: color-mix(in srgb, var(--danger, #dc2626) 36%, var(--line, #d1d5db));
  background: transparent;
  color: var(--danger, #dc2626);
}
.ai-mini-btn.is-danger:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--danger, #dc2626) 55%, var(--line, #d1d5db));
  background: color-mix(in srgb, var(--danger, #dc2626) 10%, transparent);
  color: var(--danger, #dc2626);
}
.ai-mini-btn:active:not(:disabled) {
  transform: translateY(0.5px);
}
.ai-mini-btn:disabled {
  opacity: 0.45;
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
.ai-msg-attachments {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-bottom: 6px;
}
.ai-msg-att-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  padding: 3px 7px 3px 4px;
  border-radius: 6px;
  border: 1px solid var(--line, #d1d5db);
  background: var(--panel, #fff);
  font-size: 11px;
  color: var(--ink, #111827);
}
.ai-msg-att-thumb {
  width: 24px;
  height: 24px;
  border-radius: 4px;
  object-fit: cover;
  flex-shrink: 0;
}
.ai-msg-att-icon {
  width: 13px;
  height: 13px;
  flex-shrink: 0;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.75;
  stroke-linecap: round;
  stroke-linejoin: round;
  opacity: 0.75;
}
.ai-msg-att-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 160px;
}
.ai-composer {
  position: relative;
  border-top: 1px solid color-mix(in srgb, var(--line, #e5e7eb) 65%, transparent);
  padding: 8px 12px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  transition: background 0.14s ease;
}
.ai-composer.is-dragover {
  background: color-mix(in srgb, var(--accent, #2563eb) 6%, transparent);
}
.ai-file-input {
  display: none;
}
.ai-selection-bar {
  display: flex;
  min-width: 0;
}
.ai-selection-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  min-width: 0;
  padding: 3px 4px 3px 7px;
  border: 1px solid color-mix(in srgb, var(--accent, #2f5b48) 38%, var(--line, #d1d5db));
  border-radius: 7px;
  background: color-mix(in srgb, var(--accent, #2f5b48) 7%, var(--panel, #fff));
  color: var(--ink, #111827);
  font-size: 11px;
}
.ai-selection-icon {
  width: 13px;
  height: 13px;
  flex-shrink: 0;
  fill: none;
  stroke: var(--accent, #2f5b48);
  stroke-width: 1.85;
  stroke-linecap: round;
}
.ai-selection-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}
.ai-selection-len {
  flex-shrink: 0;
  font-size: 10px;
  color: var(--muted, #6b7280);
}
.ai-attachments-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  max-height: 92px;
  overflow-y: auto;
}
.ai-att-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  padding: 3px 4px 3px 5px;
  border: 1px solid var(--line, #d1d5db);
  border-radius: 7px;
  background: var(--panel, #fff);
  color: var(--ink, #111827);
  font-size: 11px;
}
.ai-att-thumb {
  width: 26px;
  height: 26px;
  border-radius: 4px;
  object-fit: cover;
  flex-shrink: 0;
}
.ai-att-icon {
  width: 15px;
  height: 15px;
  flex-shrink: 0;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.75;
  stroke-linecap: round;
  stroke-linejoin: round;
  color: var(--muted, #6b7280);
}
.ai-att-meta {
  display: flex;
  flex-direction: column;
  min-width: 0;
  line-height: 1.25;
}
.ai-att-name {
  max-width: 140px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
}
.ai-att-size {
  font-size: 10px;
  color: var(--muted, #6b7280);
}
.ai-att-remove {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--muted, #6b7280);
  cursor: pointer;
}
.ai-att-remove:hover {
  background: var(--surface, #eceef1);
  color: var(--ink, #111827);
}
.ai-att-remove svg {
  width: 11px;
  height: 11px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.9;
  stroke-linecap: round;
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
.ai-ctx-bar {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
.ai-ctx-trigger {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  min-width: 0;
  padding: 2px 7px;
  margin-left: -4px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--muted, #6b7280);
  font-size: 11.5px;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease;
}
.ai-ctx-trigger:hover,
.ai-ctx-trigger.open {
  background: var(--surface, #eceef1);
  color: var(--ink, #111827);
}
.ai-ctx-trigger.empty {
  opacity: 0.78;
}
.ai-ctx-icon {
  width: 12.5px;
  height: 12.5px;
  flex-shrink: 0;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.75;
  stroke-linecap: round;
  stroke-linejoin: round;
  opacity: 0.8;
}
.ai-ctx-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ai-ctx-caret {
  width: 11px;
  height: 11px;
  flex-shrink: 0;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
  opacity: 0.6;
}
.ai-ctx-clear {
  width: 20px;
  height: 20px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--muted, #6b7280);
  cursor: pointer;
  transition: background 0.12s ease, color 0.12s ease;
}
.ai-ctx-clear:hover {
  background: var(--surface, #eceef1);
  color: var(--ink, #111827);
}
.ai-ctx-clear svg {
  width: 12px;
  height: 12px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
}
.ai-composer-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
  border: 1px solid var(--line, #d1d5db);
  border-radius: 16px;
  background: var(--panel, #fff);
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.04);
  padding: 8px 10px 8px;
  transition: border-color 0.16s ease, box-shadow 0.16s ease;
}
.ai-composer-box:focus-within {
  border-color: color-mix(in srgb, var(--accent, #2f5b48) 58%, var(--line, #d1d5db));
  box-shadow: 0 3px 14px rgba(0, 0, 0, 0.06);
}
.ai-textarea {
  width: 100%;
  box-sizing: border-box;
  resize: none;
  border: none;
  border-radius: 0;
  background: transparent;
  color: var(--ink, #111827);
  padding: 2px 4px 4px;
  font-size: 12.5px;
  line-height: 1.55;
  font-family: inherit;
  outline: none;
}
.ai-composer-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding-top: 2px;
}
.ai-foot-left {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 1;
}
.ai-foot-right {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.ai-attach-btn {
  width: 28px;
  height: 28px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 50%;
  background: var(--surface, #eceef1);
  color: var(--ink, #374151);
  cursor: pointer;
  transition: background 0.14s ease, color 0.14s ease;
}
.ai-attach-btn:hover:not(:disabled),
.ai-attach-btn.active {
  background: color-mix(in srgb, var(--surface, #e5e7eb) 78%, var(--line, #cbd5e1));
  color: var(--ink, #111827);
}
.ai-attach-btn:disabled {
  opacity: 0.4;
  cursor: default;
}
.ai-attach-btn svg {
  width: 15px;
  height: 15px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.85;
  stroke-linecap: round;
  stroke-linejoin: round;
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
  flex: 0 1 auto;
  min-width: 0;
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
.ai-context-menu {
  width: 280px;
  max-width: calc(100vw - 16px);
}
.ai-context-search-wrap {
  padding: 3px 4px 5px;
}
.ai-context-search {
  width: 100%;
  box-sizing: border-box;
  border: 1px solid var(--line, #d1d5db);
  border-radius: 7px;
  background: var(--bg, #f9fafb);
  color: var(--ink, #111827);
  padding: 5px 8px;
  font-size: 12px;
  font-family: inherit;
  outline: none;
}
.ai-context-search:focus {
  border-color: var(--accent, #2563eb);
}
.ai-float-sep {
  height: 1px;
  margin: 3px 6px;
  background: var(--line, #e5e7eb);
}
.ai-context-list {
  max-height: 240px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
</style>
