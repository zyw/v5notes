<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { listMatches, type FindOptions, type OutlineEntry } from '@v5md/core'
import type { EditorSelectionRange, EditorSession, VaultFilePickOptions } from '@v5notes/vault-plugin-api'
import { extractSurroundingContext, type AiSelectionApplyPayload, type AiSelectionSnapshot } from '../ai'
import AiAssistantPanel from '../components/AiAssistantPanel.vue'
import AttachmentPickerDialog from '../components/AttachmentPickerDialog.vue'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import EditorContextMenu, { type EditorContextMenuAction } from '../components/EditorContextMenu.vue'
import { listPendingMcpApprovals, subscribeMcpApprovals, type McpApprovalRequest } from '../mcp'
import EditorModeDock from '../components/EditorModeDock.vue'
import EditorPalette from '../components/EditorPalette.vue'
import NoteShareDialog from '../components/NoteShareDialog.vue'
import NoteVersionHistoryDialog from '../components/NoteVersionHistoryDialog.vue'
import VaultBadge from '../components/VaultBadge.vue'
import type { useAccount } from '../account/useAccount'
import type { PublishHandle } from '../publish'
import {
  DEFAULT_FONT_SIZE,
  buildEditorCommands,
  modeChipLabel,
  buildPluginCommands,
  clampFontSize,
  modeSwitchLabel,
  type CommandActions,
  type CommandContext,
  type EditorCommand,
  type EditorMode,
  type ExportFormat,
} from '../models/editorCommands'
import { useEditorTheme } from '../editor/useEditorTheme'
import {
  buildMarkdownDocument,
  buildRenderedDocument,
  exportFileName,
  renderNotePdf,
  renderNotePng,
  rewriteImageSources,
  snapshotRenderedHtml,
} from '../vault/exportFile'
import { saveExportFile, type FileFilter } from '../vault/fileSave'
import NameDialog from '../components/NameDialog.vue'
import MoveDialog, { type MoveTargetOption } from '../components/MoveDialog.vue'
import VaultFilePickerDialog from '../components/VaultFilePickerDialog.vue'
import TreeIcon from '../components/TreeIcon.vue'
import { closeTreeMenu } from '../components/treeMenu'
import VaultTree from '../components/VaultTree.vue'
import { normalizeVaultPath, VaultPathError } from '../path/identity'
import {
  MARKDOWN_KIND,
  displayNameOfIn,
  docKindById,
  docKindOfPath,
  docKindOfPathIn,
  initialContentFor,
  type DocKindSpec,
} from '../vault/docKinds'
import { APPEARANCE_REL } from '../vault/skeleton'
import {
  attachmentUrlText,
  deleteVaultAttachment,
  importAttachmentFileToVault,
  listVaultAttachments,
  saveImageToVault,
  vaultAssetUrl,
  type AttachmentKind,
  type VaultAttachment,
} from '../vault/attachments'
import { emptyTrash, listTrash, moveToTrash, restoreFromTrash, type TrashEntry } from '../vault/trash'
import type { OpenedVault, VaultRegistryEntry, VaultTreeNode } from '../vault/types'
import { scheduleSearchIndexPaths } from '../vault/searchIndex'
import { vaultFs } from '../vault/vaultFs'
import { watchVaultRoot } from '../vault/watcher'
import { DEFAULT_OUTLINE_OPEN_EVENT, loadDefaultOutlineOpenPref } from '../models/workspacePrefs'
import {
  applyAppearance,
  loadAppearancePrefs,
  type AppearancePrefs,
} from '../appearance/themes'
import { applyVaultColorForPath, resolveVaultColor, type VaultColorSwatch } from '../appearance/vaultColors'
import { disambiguateVaultPaths, resolveVaultBadge } from '../appearance/vaultBadge'
import {
  docKindsRevision,
  getActiveEditorProvider,
  listDocKinds,
  liveDocKinds,
  listHostRibbons,
  setExtensionNoticeHandler,
  setExtensionWorkspaceHandlers,
  attachExtensionRuntimeVault,
  getPluginHost,
  listHostCommands,
  startExtensionRuntime,
} from '../extension/runtime'
import type { HostRibbon } from '../plugin-host'
import { isEditorReserialization } from './editorReserialization'
import {
  getFormattedShortcut,
  getFormattedShortcutParts,
  getShortcutChord,
  isRecordingShortcut,
  matchesShortcut,
} from '../models/shortcuts'
import {
  describeWorkspaceSyncButton,
  workspaceSyncToastMessage,
  type SyncCoordinatorHandles,
} from '../sync'
import { join } from '@tauri-apps/api/path'
import { writeTextFile } from '@tauri-apps/plugin-fs'

const props = defineProps<{
  vault: OpenedVault
  sync?: SyncCoordinatorHandles | null
  account?: ReturnType<typeof useAccount> | null
  publish?: PublishHandle | null
  registryEntries?: readonly VaultRegistryEntry[]
  missingPaths?: ReadonlySet<string>
  colorRevision?: number
  quickSwitchShortcut?: string
}>()

const emit = defineEmits<{
  close: []
  error: [message: string]
  dirtyChange: [dirty: boolean]
  settings: []
  'switch-vault': [rootPath: string]
  'open-hub': []
  'create-vault': []
  'edit-appearance': []
  'open-quick-switcher': []
  'open-global-search': [scope: 'all' | 'current']
  'open-login': []
  'open-ai-settings': []
  'open-site-settings': []
  'open-share-manager': []
}>()

const shareDialogOpen = ref(false)
const versionHistoryOpen = ref(false)

const resolvedCloudVaultId = computed(() => {
  const status = props.sync?.syncStatus.value
  if (status && props.sync?.vault.value?.rootPath === props.vault.rootPath) {
    return status.cloudVaultId || null
  }
  return props.vault.config.binding?.cloudVaultId || null
})

async function handleRestoreVersion(restoredContent: string, rev: number) {
  if (!selectedPath.value) return
  if (restoredContent === content.value) {
    versionHistoryOpen.value = false
    showToast(`当前内容已与版本 v${rev} 一致`)
    return
  }
  content.value = restoredContent
  const saved = await saveCurrent()
  if (saved) {
    versionHistoryOpen.value = false
    showToast(`已恢复到版本 v${rev}`)
  }
}
const currentNotePublished = computed(() => {
  if (!selectedPath.value || !props.publish) return false
  return Boolean(
    props.publish.sharedPaths.value.has(selectedPath.value)
    || props.publish.publishedPaths.value.has(selectedPath.value),
  )
})
const currentNoteInSite = computed(() => {
  if (!selectedPath.value || !props.publish) return false
  return props.publish.publishedPaths.value.has(selectedPath.value)
})

const tree = ref<VaultTreeNode[]>([])
const selectedPath = ref<string | null>(null)
const content = ref('')
const savedContent = ref('')
/** Preview is read-only; edit either renders the note or shows its Markdown source. */
const editorMode = ref<EditorMode>('preview')
const sourceMode = ref(false)
const busy = ref(false)
const status = ref('')
const sidebarOpen = ref(true)
const SIDEBAR_WIDTH_KEY = 'v5notes.vault.sidebar-width.v1'
const sidebarWidth = ref(readSidebarWidth())
const resizingSidebar = ref(false)
const OUTLINE_WIDTH_KEY = 'v5notes.vault.outline-width.v1'
const OUTLINE_MIN_WIDTH = 220
const OUTLINE_HARD_MAX_WIDTH = 1200
const outlineMaxWidth = ref(computeMaxOutlineWidth())
const outlineWidth = ref(readOutlineWidth())
const resizingOutline = ref(false)
const externalNotice = ref<string | null>(null)
/* ---------- 附件选择对话框（编辑器工具栏「图片 / 视频 / 音频」入口） ---------- */
const attachmentPickerRef = ref<InstanceType<typeof AttachmentPickerDialog> | null>(null)
const attachmentOpen = ref(false)
const attachmentKind = ref<AttachmentKind>('image')
const attachmentBusy = ref(false)
const attachmentList = ref<VaultAttachment[]>([])
/** Attachments the open note references — stale rows warn that a delete broke them. */
const referencedAttachments = computed(() => {
  const refs = new Set<string>()
  const pattern = /(?:src\s*=\s*"((?:attachments|附件)\/[^"]+)"|src\s*=\s*'((?:attachments|附件)\/[^']+)'|!\[[^\]]*\]\(([^)\s]+)|(?:^|[\s(])((?:attachments|附件)\/[^\s"')>]+))/gm
  let match: RegExpExecArray | null
  while ((match = pattern.exec(content.value)) !== null) {
    const raw = match[1] ?? match[2] ?? match[3] ?? match[4]
    if (!raw) continue
    try {
      const rel = decodeURIComponent(raw)
      if (rel.startsWith('attachments/') || rel.startsWith('附件/')) refs.add(rel)
    } catch {
      /* leave malformed links untracked */
    }
  }
  return refs
})

function clampSidebarWidth(width: number): number {
  return Math.max(220, Math.min(480, Math.round(width)))
}

function readSidebarWidth(): number {
  const raw = localStorage.getItem(SIDEBAR_WIDTH_KEY)
  if (!raw) return 286
  const parsed = Number(raw)
  return Number.isFinite(parsed) ? clampSidebarWidth(parsed) : 286
}

function persistSidebarWidth(): void {
  localStorage.setItem(SIDEBAR_WIDTH_KEY, String(sidebarWidth.value))
}

function resizeSidebarStart(event: PointerEvent): void {
  if (window.innerWidth <= 800) return
  resizingSidebar.value = true
  const startX = event.clientX
  const startWidth = sidebarWidth.value
  const move = (moveEvent: PointerEvent) => {
    if (!resizingSidebar.value) return
    sidebarWidth.value = clampSidebarWidth(startWidth + (moveEvent.clientX - startX))
  }
  const stop = () => {
    resizingSidebar.value = false
    persistSidebarWidth()
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', stop)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', stop, { once: true })
  event.preventDefault()
}

function keyboardResizeSidebar(event: KeyboardEvent): void {
  if (window.innerWidth <= 800) return
  const step = event.shiftKey ? 24 : 12
  if (event.key === 'ArrowLeft') {
    sidebarWidth.value = clampSidebarWidth(sidebarWidth.value - step)
    persistSidebarWidth()
    event.preventDefault()
  } else if (event.key === 'ArrowRight') {
    sidebarWidth.value = clampSidebarWidth(sidebarWidth.value + step)
    persistSidebarWidth()
    event.preventDefault()
  }
}

function computeMaxOutlineWidth(): number {
  if (typeof window === 'undefined') return 960
  const leftOccupied = 48 + (sidebarOpen.value ? sidebarWidth.value : 0)
  const minEditorWidth = 280
  const available = window.innerWidth - leftOccupied - minEditorWidth
  return Math.max(520, Math.min(OUTLINE_HARD_MAX_WIDTH, Math.round(available)))
}

function clampOutlineWidth(width: number): number {
  const max = computeMaxOutlineWidth()
  outlineMaxWidth.value = max
  return Math.max(OUTLINE_MIN_WIDTH, Math.min(max, Math.round(width)))
}

function syncOutlineMaxWidth(): void {
  const max = computeMaxOutlineWidth()
  outlineMaxWidth.value = max
  if (outlineWidth.value > max) {
    outlineWidth.value = max
  }
}

function readOutlineWidth(): number {
  try {
    const raw = localStorage.getItem(OUTLINE_WIDTH_KEY)
    if (!raw) return 268
    const parsed = Number(raw)
    return Number.isFinite(parsed) ? clampOutlineWidth(parsed) : 268
  } catch {
    return 268
  }
}

function persistOutlineWidth(): void {
  try {
    localStorage.setItem(OUTLINE_WIDTH_KEY, String(outlineWidth.value))
  } catch {
    /* ignore */
  }
}

function resizeOutlineStart(event: PointerEvent): void {
  if (window.innerWidth <= 1000) return
  resizingOutline.value = true
  const startX = event.clientX
  const startWidth = outlineWidth.value
  const move = (moveEvent: PointerEvent) => {
    if (!resizingOutline.value) return
    outlineWidth.value = clampOutlineWidth(startWidth + (startX - moveEvent.clientX))
  }
  const stop = () => {
    resizingOutline.value = false
    persistOutlineWidth()
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', stop)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', stop, { once: true })
  event.preventDefault()
}

function keyboardResizeOutline(event: KeyboardEvent): void {
  if (window.innerWidth <= 1000) return
  const step = event.shiftKey ? 24 : 12
  if (event.key === 'ArrowLeft') {
    outlineWidth.value = clampOutlineWidth(outlineWidth.value + step)
    persistOutlineWidth()
    event.preventDefault()
  } else if (event.key === 'ArrowRight') {
    outlineWidth.value = clampOutlineWidth(outlineWidth.value - step)
    persistOutlineWidth()
    event.preventDefault()
  }
}

const showTrash = ref(false)
const trashEntries = ref<TrashEntry[]>([])
const pluginRibbons = ref<HostRibbon[]>([])

type NoteGroup = 'tree' | 'list'
type NoteSort = 'name' | 'updated'
const NOTE_VIEW_KEY = 'v5notes.vault.note-view.v1'
const NOTE_RECENCY_KEY = 'v5notes.vault.note-recency.v1'

function readViewPrefs(): { group: NoteGroup; sort: NoteSort } {
  try {
    const raw = localStorage.getItem(NOTE_VIEW_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as { group?: string; sort?: string }
      return {
        group: parsed.group === 'list' ? 'list' : 'tree',
        sort: parsed.sort === 'updated' ? 'updated' : 'name',
      }
    }
  } catch {
    /* ignore */
  }
  return { group: 'tree', sort: 'name' }
}

function readRecency(): Record<string, number> {
  try {
    const raw = localStorage.getItem(NOTE_RECENCY_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const out: Record<string, number> = {}
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'number' && Number.isFinite(value)) out[key] = value
    }
    return out
  } catch {
    return {}
  }
}

const initialView = readViewPrefs()
const noteGroup = ref<NoteGroup>(initialView.group)
const noteSort = ref<NoteSort>(initialView.sort)
const noteRecency = ref<Record<string, number>>(readRecency())
const sidebarMenuOpen = ref(false)

watch([noteGroup, noteSort], () => {
  try {
    localStorage.setItem(
      NOTE_VIEW_KEY,
      JSON.stringify({ group: noteGroup.value, sort: noteSort.value }),
    )
  } catch {
    /* ignore */
  }
})

const recencyPrefix = computed(() => `${props.vault.rootPath}::`)

function recencyOf(path: string): number {
  return noteRecency.value[`${recencyPrefix.value}${path}`] ?? 0
}

function touchNoteRecency(path: string) {
  const key = `${recencyPrefix.value}${path}`
  noteRecency.value = { ...noteRecency.value, [key]: Date.now() }
  try {
    localStorage.setItem(NOTE_RECENCY_KEY, JSON.stringify(noteRecency.value))
  } catch {
    /* ignore */
  }
}

function nameCompare(a: VaultTreeNode, b: VaultTreeNode): number {
  return a.name.localeCompare(b.name, 'zh')
}

function sortTree(nodes: VaultTreeNode[]): VaultTreeNode[] {
  const dirs = nodes.filter(node => node.kind === 'dir').sort(nameCompare)
  const entries = nodes.filter(node => node.kind !== 'dir')
  entries.sort((a, b) => {
    if (noteSort.value === 'updated') {
      const diff = recencyOf(b.path) - recencyOf(a.path)
      if (diff !== 0) return diff
    }
    return nameCompare(a, b)
  })
  return [
    ...dirs.map(dir => ({
      ...dir,
      children: dir.children ? sortTree(dir.children) : undefined,
    })),
    ...entries,
  ]
}

const orderedTree = computed(() => sortTree(tree.value))
const flatNotes = computed(() => {
  const out: VaultTreeNode[] = []
  const walk = (nodes: VaultTreeNode[]) => {
    for (const node of nodes) {
      if (node.kind === 'dir') walk(node.children ?? [])
      else if (node.kind === 'note') out.push(node)
    }
  }
  walk(tree.value)
  out.sort((a, b) => {
    if (noteSort.value === 'updated') {
      const diff = recencyOf(b.path) - recencyOf(a.path)
      if (diff !== 0) return diff
    }
    return nameCompare(a, b)
  })
  return out
})

function toggleSidebarMenu() {
  sidebarMenuOpen.value = !sidebarMenuOpen.value
  if (sidebarMenuOpen.value) {
    createMenuOpen.value = false
    closeTreeMenu()
  }
}

const isNonDefaultView = computed(() => noteGroup.value !== 'tree' || noteSort.value !== 'name')

function chooseGroup(group: NoteGroup) {
  noteGroup.value = group
}

function chooseSort(sort: NoteSort) {
  noteSort.value = sort
}

function onTreeAddNote(payload: { parent: VaultTreeNode | null; docKind?: string }) {
  openCreateNote(payload.parent, payload.docKind ?? creatableKinds.value[0]?.id ?? MARKDOWN_KIND)
}

const editorMountEl = ref<HTMLElement | null>(null)
const editorSession = shallowRef<EditorSession | null>(null)
let mountedEditorId: string | null = null
let applyingFromEditor = false
let findHandledByEditor = false
const outlineOpen = ref(loadDefaultOutlineOpenPref())
const outlineTab = ref<'outline' | 'find' | 'ai'>('outline')
const pendingMcpApprovals = ref<McpApprovalRequest[]>([])
let unlistenMcpApprovals: (() => void) | null = null
const outlineEntries = ref<OutlineEntry[]>([])
const findQuery = ref('')
const findHits = ref<FindHitView[]>([])
const findStatus = ref('')
const findCurrent = ref(-1)
const findInput = ref<HTMLInputElement | null>(null)
const replaceExpanded = ref(false)
const replacement = ref('')
const caseSensitive = ref(false)
const wholeWord = ref(false)
const useRegexp = ref(false)
const findOptions = computed<FindOptions>(() => ({
  caseSensitive: caseSensitive.value,
  wholeWord: wholeWord.value,
  regexp: useRegexp.value,
}))
const canReplace = computed(
  () => editorMode.value !== 'preview' && findHits.value.length > 0 && !busy.value,
)
const paletteOpen = ref(false)
const exporting = ref(false)
const FONT_SIZE_KEY = 'v5notes.vault.editor-font-size.v1'
const fontSize = ref(readFontSize())
const { preference: editorThemePreference, theme: editorTheme, setPreference: setEditorThemePreference, syncAppScheme } = useEditorTheme()
const pluginCommands = ref<Awaited<ReturnType<typeof listHostCommands>>>([])

function readFontSize(): number {
  try {
    const raw = Number(localStorage.getItem(FONT_SIZE_KEY))
    return Number.isFinite(raw) && raw > 0 ? clampFontSize(raw) : DEFAULT_FONT_SIZE
  } catch {
    return DEFAULT_FONT_SIZE
  }
}

function applyFontSize(size: number): void {
  fontSize.value = clampFontSize(size)
  try {
    localStorage.setItem(FONT_SIZE_KEY, String(fontSize.value))
  } catch {
    /* private mode: the size still applies for this session */
  }
}

const syncShortcut = computed(() => getFormattedShortcut('app.sync'))
const globalSearchShortcut = computed(() => getFormattedShortcut('app.globalSearch'))
const newShortcut = computed(() => getFormattedShortcut('file.new'))
const shareShortcut = computed(() => getFormattedShortcut('file.share'))
const historyShortcut = computed(() => getFormattedShortcut('file.history'))
const paletteShortcut = computed(() => getFormattedShortcut('palette.open'))
const sidebarShortcut = computed(() => getFormattedShortcut('view.sidebar'))
const outlineShortcut = computed(() => getFormattedShortcut('view.outline'))
const aiShortcut = computed(() => getFormattedShortcut('view.ai'))
const saveShortcutParts = computed(() => getFormattedShortcutParts('file.save'))
const newShortcutParts = computed(() => getFormattedShortcutParts('file.new'))
const newChooserShortcutParts = computed(() => getFormattedShortcutParts('file.newChooser'))

const syncButtonState = computed(() =>
  describeWorkspaceSyncButton({
    loggedIn: Boolean(props.sync?.loggedIn.value),
    syncing: Boolean(props.sync?.syncing.value),
    status: props.sync?.syncStatus.value ?? null,
    lastMessage: props.sync?.lastSyncMessage.value,
    shortcut: syncShortcut.value || undefined,
  }),
)

const commandContext = computed<CommandContext>(() => ({
  mode: editorMode.value,
  hasNote: Boolean(selectedPath.value),
  dirty: dirty.value,
  busy: busy.value,
  sidebarOpen: sidebarOpen.value,
  outlineOpen: outlineOpen.value,
  outlineTab: outlineTab.value,
  trashOpen: showTrash.value,
  fontSize: fontSize.value,
  syncAvailable: Boolean(props.sync),
  syncing: Boolean(props.sync?.syncing.value),
  syncBadge: syncButtonState.value.badge,
  shareAvailable: Boolean(props.publish?.features.value.shareEnabled),
}))

const commandActions: CommandActions = {
  enterEdit: () => { void enterEdit() },
  enterSource: () => { void enterSource() },
  leaveEdit: () => { void leaveEdit() },
  saveNote: () => { void saveCurrent() },
  toggleSidebar: () => { sidebarOpen.value = !sidebarOpen.value },
  toggleOutline: () => toggleOutlinePanel(),
  toggleFind: () => toggleFindPanel(),
  toggleAi: () => toggleAiPanel(),
  toggleTrash: () => { sidebarOpen.value = true; void toggleTrashPanel() },
  openAttachments: () => { void openAttachmentDialog() },
  changeFontSize: delta => applyFontSize(fontSize.value + delta),
  exportNote: format => { void exportNote(format) },
  copyMarkdown: () => { void copyNoteMarkdown() },
  openShare: () => { if (props.publish?.features.value.shareEnabled && selectedPath.value) shareDialogOpen.value = true },
  openHistory: () => { if (props.sync && selectedPath.value) versionHistoryOpen.value = true },
  syncVault: () => { void triggerSync() },
  openSettings: () => emit('settings'),
}

const commands = computed<EditorCommand[]>(() =>
  buildEditorCommands(commandActions).concat(buildPluginCommands(pluginCommands.value)),
)

function runEditorCommand(command: EditorCommand): void {
  // Repeatable commands (font size) stay in the palette so they can be repeated.
  if (!command.keepOpen) paletteOpen.value = false
  Promise.resolve()
    .then(() => command.run())
    .catch(error => { status.value = error instanceof Error ? error.message : String(error) })
}

function toggleRightSidebar(): void {
  outlineOpen.value = !outlineOpen.value
}

function toggleOutlinePanel(): void {
  if (outlineOpen.value && outlineTab.value === 'outline') {
    outlineOpen.value = false
    return
  }
  outlineOpen.value = true
  setOutlineTab('outline')
}

function toggleFindPanel(): void {
  if (outlineOpen.value && outlineTab.value === 'find') {
    outlineOpen.value = false
    return
  }
  openFind()
}

function toggleAiPanel(): void {
  if (outlineOpen.value && outlineTab.value === 'ai') {
    outlineOpen.value = false
    return
  }
  outlineOpen.value = true
  setOutlineTab('ai')
}

const aiPanelRef = ref<InstanceType<typeof AiAssistantPanel> | null>(null)
const editorContextMenu = ref<{
  open: boolean
  x: number
  y: number
  selection: EditorSelectionRange | null
}>({
  open: false,
  x: 0,
  y: 0,
  selection: null,
})

function closeEditorContextMenu(): void {
  editorContextMenu.value.open = false
}

function onEditorContextMenu(event: MouseEvent): void {
  if (event.defaultPrevented || !selectedPath.value) return
  const selection = editorSession.value?.getSelection?.() ?? null
  if (!selection || !selection.text.trim()) {
    editorContextMenu.value.open = false
    return
  }
  event.preventDefault()
  editorContextMenu.value = {
    open: true,
    x: event.clientX,
    y: event.clientY,
    selection,
  }
}

function buildSelectionSnapshot(selection: EditorSelectionRange): AiSelectionSnapshot | null {
  const path = selectedPath.value
  if (!path) return null
  const doc = editorSession.value?.getMarkdown() ?? content.value
  const { before, after } = extractSurroundingContext(doc, selection.from, selection.to)
  return {
    notePath: path,
    from: selection.from,
    to: selection.to,
    text: selection.text,
    surroundingBefore: before || undefined,
    surroundingAfter: after || undefined,
  }
}

async function handleEditorContextMenuAction(action: EditorContextMenuAction): Promise<void> {
  const selection = editorContextMenu.value.selection
  if (!selection) return

  if (action === 'copy') {
    try {
      await navigator.clipboard.writeText(selection.text)
      showToast('已复制选中内容')
    } catch {
      showToast('复制失败')
    }
    return
  }

  if (action === 'cut') {
    if (editorMode.value === 'preview') return
    try {
      await navigator.clipboard.writeText(selection.text)
    } catch {
      showToast('剪切失败')
      return
    }
    const ok = editorSession.value?.replaceRange?.(selection.from, selection.to, '') ?? false
    if (!ok) {
      content.value = `${content.value.slice(0, selection.from)}${content.value.slice(selection.to)}`
    }
    showToast('已剪切选中内容')
    return
  }

  const snapshot = buildSelectionSnapshot(selection)
  if (!snapshot) return
  outlineOpen.value = true
  setOutlineTab('ai')
  await nextTick()

  if (action === 'send-to-ai') {
    aiPanelRef.value?.attachSelection(snapshot)
    return
  }
  if (action === 'ai-rewrite') {
    void aiPanelRef.value?.runSelectionAction('rewrite', snapshot)
    return
  }
  if (action === 'ai-expand') {
    void aiPanelRef.value?.runSelectionAction('expand', snapshot)
  }
}

async function handleAiApplySelection(payload: AiSelectionApplyPayload): Promise<void> {
  if (!selectedPath.value || selectedPath.value !== payload.notePath) {
    showToast('当前已切换笔记，未自动替换原选区，请手动复制')
    return
  }
  const currentDoc = editorSession.value?.getMarkdown() ?? content.value
  if (currentDoc.slice(payload.from, payload.to) !== payload.originalText) {
    showToast('原选区内容已变更，未自动覆盖，请手动复制')
    return
  }
  if (editorMode.value === 'preview') {
    await enterEdit()
    await nextTick()
  }
  const nextSlice = payload.mode === 'insertAfter'
    ? `${payload.originalText}\n\n${payload.replacement}`
    : payload.replacement
  const applied = editorSession.value?.replaceRange?.(payload.from, payload.to, nextSlice) ?? false
  if (!applied) {
    content.value = `${currentDoc.slice(0, payload.from)}${nextSlice}${currentDoc.slice(payload.to)}`
  }
  showToast(payload.mode === 'insertAfter' ? '已插入到选区后' : '已替换选中内容')
}

async function handleAiInsertIntoNote(markdown: string): Promise<void> {
  if (!selectedPath.value) return
  if (editorMode.value === 'preview') {
    await enterEdit()
  }
  const sep = content.value.endsWith('\n') || !content.value ? '' : '\n'
  content.value = `${content.value}${sep}${markdown}`
}

async function handleAiCreateNoteFile(payload: { filename: string; content: string; openAfter: boolean }): Promise<void> {
  try {
    const { displayPath } = normalizeVaultPath(payload.filename)
    let target = displayPath
    let idx = 1
    while (await vaultFs.exists(props.vault.rootPath, target)) {
      const dot = displayPath.lastIndexOf('.')
      target = dot > 0 ? `${displayPath.slice(0, dot)}-${idx}${displayPath.slice(dot)}` : `${displayPath}-${idx}`
      idx += 1
    }
    await vaultFs.writeText(props.vault.rootPath, target, payload.content)
    await refreshTree()
    if (payload.openAfter) {
      await openNoteByPath(target)
    }
    status.value = `已创建 ${target}`
  } catch (error) {
    emit('error', error instanceof Error ? error.message : String(error))
  }
}

const vaultNotePaths = computed(() => flatNotes.value.map(item => item.path))

async function readVaultNoteText(path: string): Promise<string | null> {
  try {
    const normalized = normalizeVaultPath(path).displayPath
    if (!(await vaultFs.exists(props.vault.rootPath, normalized))) return null
    return await vaultFs.readText(props.vault.rootPath, normalized)
  } catch {
    return null
  }
}

function handleMcpApprovalDone(id: string): void {
  pendingMcpApprovals.value = pendingMcpApprovals.value.filter(item => item.id !== id)
}

function showModeToast(mode: EditorMode): void {
  showToast(modeSwitchLabel(mode))
}

/** The vault has no server, so relative attachment links resolve locally. */
function resolveExportAsset(source: string): string {
  const match = /^(attachments|附件)\//.exec(source)
  if (!match) return source
  return new URL(`${match[1]}/${source.slice(match[0].length)}`, `${window.location.origin}/`).href
}

function exportFilters(format: ExportFormat): FileFilter[] {
  if (format === 'image') return [{ name: 'PNG 图片', extensions: ['png'] }]
  if (format === 'markdown') return [{ name: 'Markdown', extensions: ['md'] }]
  if (format === 'html') return [{ name: 'HTML 网页', extensions: ['html'] }]
  return [{ name: 'PDF', extensions: ['pdf'] }]
}

/**
 * Export the open note. A dirty draft is saved first so the file matches the
 * editor; a failed save cancels the export instead of shipping stale content.
 */
async function exportNote(format: ExportFormat): Promise<void> {
  if (!selectedPath.value || exporting.value) return
  exporting.value = true
  status.value = ''
  try {
    if (dirty.value) {
      const ok = await saveCurrent()
      if (!ok || dirty.value) {
        status.value = '保存失败，已取消导出'
        return
      }
    }
    if (!editorSession.value) await ensureEditorMounted()
    // Source mode renders Markdown, not the note: rasterise from the formatted
    // view so the export still shows the note the way it reads.
    if (sourceMode.value && (format === 'pdf' || format === 'image')) {
      sourceMode.value = false
      syncEditorSurface()
      await nextTick()
      await new Promise(resolve => setTimeout(resolve, 60))
    }
    const markdown = editorSession.value?.getMarkdown() ?? content.value
    const payload = {
      name: noteTitle.value,
      markdown,
      html: rewriteImageSources(
        snapshotRenderedHtml(editorSession.value?.getContentElement?.() ?? null),
        resolveExportAsset,
      ),
    }
    const fileName = exportFileName(noteTitle.value, format === 'markdown' ? 'md' : format === 'image' ? 'png' : format)
    let result: 'saved' | 'canceled'
    let missing = 0
    let pages = 0
    if (format === 'markdown') {
      result = await saveExportFile(fileName, buildMarkdownDocument(payload), exportFilters(format))
    } else if (format === 'html') {
      result = await saveExportFile(
        fileName,
        buildRenderedDocument(payload.name, payload.html, editorTheme.value),
        exportFilters(format),
      )
    } else {
      // Rasterising needs the rendered note; images must settle first or the
      // snapshot would carry empty boxes.
      await nextTick()
      await editorSession.value?.waitForImages?.()
      const rendered = format === 'image'
        ? await renderNotePng(payload.html, { theme: editorTheme.value, resolveAsset: resolveExportAsset })
        : await renderNotePdf(payload.html, { theme: editorTheme.value, resolveAsset: resolveExportAsset })
      missing = rendered.missingImages
      pages = format === 'pdf' ? ('pages' in rendered ? Number(rendered.pages) : 0) : 0
      result = await saveExportFile(
        fileName,
        new Uint8Array(await rendered.blob.arrayBuffer()),
        exportFilters(format),
      )
    }
    if (result === 'canceled') return
    if (missing) status.value = `已导出 ${fileName}，${missing} 张外链图片未能嵌入`
    else if (pages) status.value = `已导出 ${fileName}（${pages} 页）`
    else status.value = `已导出 ${fileName}`
  } catch (error) {
    status.value = error instanceof Error ? error.message : '导出失败'
  } finally {
    exporting.value = false
  }
}

async function copyNoteMarkdown(): Promise<void> {
  try {
    const markdown = editorSession.value?.getMarkdown() ?? content.value
    await navigator.clipboard.writeText(markdown)
    status.value = '已复制 Markdown'
  } catch (error) {
    status.value = `复制失败：${error instanceof Error ? error.message : String(error)}`
  }
}

const toast = ref<string | null>(null)

interface FindHitView {
  from: number
  to: number
  index: number
  before: string
  match: string
  after: string
}

function refreshRibbons() {
  pluginRibbons.value = listHostRibbons()
}

async function runRibbon(r: HostRibbon) {
  try {
    await r.run()
  } catch (error) {
    status.value = error instanceof Error ? error.message : String(error)
  }
}

async function triggerSync(): Promise<void> {
  if (!props.sync || props.sync.syncing.value) return
  if (!props.sync.loggedIn.value) {
    showToast('请先登录账号后再同步')
    emit('settings')
    return
  }
  if (dirty.value) {
    const saved = await saveCurrent()
    if (!saved || dirty.value) {
      showToast('当前笔记保存失败，已取消同步')
      return
    }
  }
  try {
    const result = await props.sync.syncNow()
    if (result) {
      showToast(workspaceSyncToastMessage(result))
      if (result.status === 'idle') void refreshTree()
    }
  } catch (error) {
    showToast(error instanceof Error ? error.message : '同步失败')
  }
}

const nameDialog = ref<{
  mode: 'note' | 'dir' | 'rename'
  parentPath: string | null
  target: VaultTreeNode | null
  error: string | null
  /** Note kind being created; only meaningful when mode is 'note'. */
  docKind?: string
} | null>(null)
const moveDialog = ref<{
  node: VaultTreeNode
  error: string | null
  submitting: boolean
} | null>(null)
const confirmDialog = ref<{
  mode: 'delete' | 'empty-trash' | 'close-dirty' | 'external-reload'
  node?: VaultTreeNode | null
  message: string
  title: string
} | null>(null)

const vaultFilePicker = ref<{
  title: string
  files: string[]
  emptyMessage?: string
  resolve: (path: string | null) => void
} | null>(null)

function collectFilesFromTree(nodes: VaultTreeNode[], extension?: string): string[] {
  const suffix = extension ? extension.trim().toLowerCase() : ''
  const out: string[] = []
  const walk = (list: VaultTreeNode[]) => {
    for (const node of list) {
      if (node.kind === 'dir') {
        walk(node.children ?? [])
      } else if (!suffix || node.path.toLowerCase().endsWith(suffix)) {
        out.push(node.path)
      }
    }
  }
  walk(nodes)
  out.sort((a, b) => a.localeCompare(b, 'zh'))
  return out
}

async function listVaultFilesByExtension(extension?: string): Promise<string[]> {
  const latestTree = await vaultFs.listTree(props.vault.rootPath, noteKinds.value)
  return collectFilesFromTree(latestTree, extension)
}

async function openVaultFilePicker(pickOptions?: VaultFilePickOptions): Promise<string | null> {
  if (vaultFilePicker.value) {
    vaultFilePicker.value.resolve(null)
    vaultFilePicker.value = null
  }
  const files = await listVaultFilesByExtension(pickOptions?.extension)
  return new Promise<string | null>((resolve) => {
    vaultFilePicker.value = {
      title: pickOptions?.title || '选择库内文件',
      files,
      emptyMessage: pickOptions?.emptyMessage,
      resolve,
    }
  })
}

function closeVaultFilePicker(picked: string | null) {
  const current = vaultFilePicker.value
  vaultFilePicker.value = null
  current?.resolve(picked)
}

const dirty = computed(() => selectedPath.value != null && content.value !== savedContent.value)
const vaultColor = computed<VaultColorSwatch>(() => {
  void props.colorRevision
  return resolveVaultColor(props.vault.rootPath)
})
const vaultBadge = computed(() => {
  void props.colorRevision
  return resolveVaultBadge(props.vault.rootPath)
})
const disambiguatedVaults = computed(() => disambiguateVaultPaths(props.registryEntries ?? []))
const vaultSubPath = computed(() => disambiguatedVaults.value.get(props.vault.rootPath) ?? '')

const vaultPopoverOpen = ref(false)
const vaultSearchQuery = ref('')
const vaultFocusIndex = ref(0)
const vaultSearchInput = ref<HTMLInputElement | null>(null)

const filteredQuickVaults = computed(() => {
  const entries = props.registryEntries ?? []
  const q = vaultSearchQuery.value.trim().toLowerCase()
  const ordered = [
    ...entries.filter(entry => entry.pinned),
    ...entries.filter(entry => !entry.pinned),
  ]
  if (!q) return ordered
  return ordered.filter(
    entry => entry.name.toLowerCase().includes(q) || entry.rootPath.toLowerCase().includes(q),
  )
})

const quickVaultPinned = computed(() => filteredQuickVaults.value.filter(entry => entry.pinned))
const quickVaultOther = computed(() => filteredQuickVaults.value.filter(entry => !entry.pinned))

async function toggleVaultPopover() {
  vaultPopoverOpen.value = !vaultPopoverOpen.value
  if (!vaultPopoverOpen.value) return
  vaultSearchQuery.value = ''
  vaultFocusIndex.value = 0
  await nextTick()
  vaultSearchInput.value?.focus()
}

function selectQuickVault(rootPath: string) {
  vaultPopoverOpen.value = false
  emit('switch-vault', rootPath)
}

function onQuickVaultKeydown(event: KeyboardEvent) {
  const list = [...quickVaultPinned.value, ...quickVaultOther.value]
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    if (list.length) vaultFocusIndex.value = (vaultFocusIndex.value + 1) % list.length
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    if (list.length) vaultFocusIndex.value = (vaultFocusIndex.value - 1 + list.length) % list.length
  } else if (event.key === 'Enter') {
    const chosen = list[vaultFocusIndex.value]
    if (chosen) {
      event.preventDefault()
      selectQuickVault(chosen.rootPath)
    }
  } else if (event.key === 'Escape') {
    event.preventDefault()
    vaultPopoverOpen.value = false
  }
}

function quickColor(rootPath: string): string {
  void props.colorRevision
  return resolveVaultColor(rootPath).color
}

const LAST_NOTE_KEY = 'v5notes.vault.last-note.v1'

function readLastNotePath(rootPath: string): string | null {
  try {
    const raw = localStorage.getItem(LAST_NOTE_KEY)
    if (!raw) return null
    const map = JSON.parse(raw) as Record<string, string>
    return typeof map?.[rootPath] === 'string' ? map[rootPath] : null
  } catch {
    return null
  }
}

function saveLastNotePath(rootPath: string, path: string): void {
  try {
    const raw = localStorage.getItem(LAST_NOTE_KEY)
    const map = raw ? (JSON.parse(raw) as Record<string, string>) : {}
    map[rootPath] = path
    localStorage.setItem(LAST_NOTE_KEY, JSON.stringify(map))
  } catch {
    /* ignore */
  }
}

function findNoteByPath(nodes: VaultTreeNode[], notePath: string): VaultTreeNode | null {
  for (const node of nodes) {
    if (node.kind === 'note' && node.path === notePath) return node
    if (node.children) {
      const hit = findNoteByPath(node.children, notePath)
      if (hit) return hit
    }
  }
  return null
}

async function restoreLastNote() {
  if (selectedPath.value) return
  const savedPath = readLastNotePath(props.vault.rootPath)
  if (!savedPath) return
  const hit = findNoteByPath(tree.value, savedPath)
  if (hit) await openNote(hit)
}

const noteTitle = computed(() => {
  if (!selectedPath.value) return ''
  const name = selectedPath.value.split('/').pop() ?? selectedPath.value
  return displayNameOfIn(creatableKinds.value, name)
})

watch(
  () => props.vault.rootPath,
  path => {
    applyVaultColorForPath(path)
  },
  { immediate: true },
)

let unwatch: (() => void) | null = null
let pendingClose = false
let narrowQuery: MediaQueryList | null = null
let narrowOutlineQuery: MediaQueryList | null = null

function onNarrowChange(event: MediaQueryListEvent) {
  if (event.matches) sidebarOpen.value = false
}

function onNarrowOutlineChange(event: MediaQueryListEvent) {
  if (event.matches) outlineOpen.value = false
}

watch(dirty, value => emit('dirtyChange', value), { immediate: true })

// Enabling or disabling a plugin can change which kinds count as notes.
watch(docKindsRevision, () => {
  void refreshTree()
  // A note opened before its editor registered shows as unavailable; retry now.
  if (selectedPath.value && editorUnavailable.value) void ensureEditorMounted()
})

watch(sidebarOpen, open => {
  if (!open) {
    closeTreeMenu()
    sidebarMenuOpen.value = false
  }
  syncOutlineMaxWidth()
})

watch(sidebarWidth, () => {
  syncOutlineMaxWidth()
})

/* ---------- 编辑器实例 / 大纲 / 查找 ---------- */

let outlineTimer: ReturnType<typeof setTimeout> | null = null
let findTimer: ReturnType<typeof setTimeout> | null = null
let toastTimer: ReturnType<typeof setTimeout> | null = null

function refreshOutline() {
  if (outlineTimer) clearTimeout(outlineTimer)
  outlineTimer = setTimeout(() => {
    outlineTimer = null
    outlineEntries.value = selectedPath.value ? (editorSession.value?.getOutline() ?? []) : []
    if (outlineOpen.value && outlineTab.value === 'find' && findQuery.value.trim()) {
      runFind(false)
    }
  }, 140)
}

/** A remembered kind whose plugin is gone has files but no editor to open them. */
const editorUnavailable = ref(false)

function destroyEditorSession() {
  editorSession.value?.destroy()
  editorSession.value = null
  mountedEditorId = null
}

async function ensureEditorMounted() {
  const path = selectedPath.value
  if (!path) {
    editorUnavailable.value = false
    destroyEditorSession()
    return
  }
  const kind = docKindOfPathIn(listDocKinds(), path)
  const provider = kind ? getActiveEditorProvider(kind.id) : null
  editorUnavailable.value = !provider
  if (!provider) {
    destroyEditorSession()
    return
  }
  await nextTick()
  const el = editorMountEl.value
  if (!el) {
    destroyEditorSession()
    return
  }
  if (editorSession.value && mountedEditorId === provider.id) {
    syncEditorSurface()
    return
  }
  destroyEditorSession()
  const rootPath = props.vault.rootPath
  const session = await provider.mount(el, {
    markdown: content.value,
    editable: editorMode.value !== 'preview',
    locale: 'zh-CN',
    theme: editorTheme.value,
    placeholder: '开始写作…',
    onChange: (markdown) => {
      if (markdown === content.value) return
      applyingFromEditor = true
      content.value = markdown
    },
    onUploadImage: async (file) => {
      try {
        return await saveImageToVault(rootPath, file)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        status.value = message
        emit('error', message)
        return ''
      }
    },
    onPickImage: () => {
      // Toolbar media buttons → the vault attachment picker, never the OS dialog.
      void openAttachmentDialog('image')
    },
    onPickVideo: () => {
      void openAttachmentDialog('video')
    },
    onPickAudio: () => {
      void openAttachmentDialog('audio')
    },
    resolveVaultAsset: async (relativePath) => {
      try {
        if (!(await vaultFs.exists(rootPath, relativePath))) return ''
        return await vaultAssetUrl(rootPath, relativePath)
      } catch {
        return ''
      }
    },
    getNotePath: () => selectedPath.value,
    readVaultText: async (relativePath) => {
      try {
        const normalized = normalizeVaultPath(relativePath).displayPath
        if (!(await vaultFs.exists(props.vault.rootPath, normalized))) return null
        return await vaultFs.readText(props.vault.rootPath, normalized)
      } catch {
        return null
      }
    },
    openVaultFile: async (relativePath) => {
      await openNoteByPath(relativePath)
    },
    listVaultFiles: (extension) => listVaultFilesByExtension(extension),
    pickVaultFile: (pickOptions) => openVaultFilePicker(pickOptions),
    onFindRequest: () => {
      findHandledByEditor = true
      queueMicrotask(() => { findHandledByEditor = false })
      toggleFindPanel()
    },
    onReady: () => refreshOutline(),
  })
  if (selectedPath.value !== path) {
    session.destroy()
    return
  }
  editorSession.value = session
  mountedEditorId = provider.id
  syncEditorSurface()
}

/* ---------- 附件选择对话框 ---------- */

async function refreshAttachments() {
  try {
    attachmentList.value = await listVaultAttachments(props.vault.rootPath, attachmentKind.value)
  } catch (error) {
    emit('error', error instanceof Error ? error.message : String(error))
  }
}

async function openAttachmentDialog(kind: AttachmentKind = 'image') {
  if (attachmentOpen.value && attachmentKind.value === kind) return
  attachmentKind.value = kind
  attachmentOpen.value = true
  closeTreeMenu()
  await refreshAttachments()
}

function closeAttachmentDialog() {
  attachmentOpen.value = false
}

async function onAttachmentLoadUrl(item: VaultAttachment) {
  const picker = attachmentPickerRef.value
  if (!picker) return
  try {
    const url = await vaultAssetUrl(props.vault.rootPath, item.rel)
    picker.setPreview(item.rel, url)
  } catch (error) {
    picker.fail(`无法预览「${item.name}」：${error instanceof Error ? error.message : String(error)}`)
  }
}

async function onAttachmentInsert(item: VaultAttachment) {
  const kind = attachmentKind.value
  const kindLabel = kind === 'video' ? '视频' : kind === 'audio' ? '音频' : '图片'
  if (!selectedPath.value) {
    status.value = `请先打开一篇笔记再插入${kindLabel}`
    return
  }
  // The stored file is the source of truth — a missing file must not leave a
  // dangling reference behind.
  if (!(await vaultFs.exists(props.vault.rootPath, item.rel))) {
    attachmentPickerRef.value?.fail(`「${item.name}」已不在附件目录中`)
    await refreshAttachments()
    return
  }
  const url = attachmentUrlText(item.rel)
  const name = item.name.replace(/\.[^.]+$/, '')
  if (editorMode.value === 'preview' && selectedPath.value) {
    // No caret in preview: switch to edit so the media lands where the user
    // was reading, not at a forced end-of-document position.
    await enterEdit()
  }
  if (editorMode.value !== 'preview' && editorSession.value) {
    if (kind === 'image') {
      // Focus returns to the caret inside insertImageUrl — no manual refocus.
      editorSession.value.insertImage({ name, url })
      attachmentOpen.value = false
      return
    }
    if (editorSession.value.insertMedia) {
      editorSession.value.insertMedia({ kind, name, url })
      attachmentOpen.value = false
      return
    }
    status.value = `当前编辑器不支持插入${kindLabel}`
    return
  }
  status.value = `无法进入编辑模式，未插入${kindLabel}`
}

async function onAttachmentRemove(item: VaultAttachment) {
  const picker = attachmentPickerRef.value
  attachmentBusy.value = true
  try {
    await deleteVaultAttachment(props.vault.rootPath, item.rel)
    picker?.deleteDone(true)
    status.value = `已移入回收站：${item.name}`
  } catch (error) {
    picker?.deleteDone(false, error instanceof Error ? error.message : String(error))
  } finally {
    attachmentBusy.value = false
  }
}

async function onAttachmentImportFiles(files: File[]) {
  const picker = attachmentPickerRef.value
  const kind = attachmentKind.value
  attachmentBusy.value = true
  const failures: string[] = []
  try {
    for (const file of files) {
      try {
        await importAttachmentFileToVault(props.vault.rootPath, file, kind)
      } catch (error) {
        failures.push(`${file.name}：${error instanceof Error ? error.message : String(error)}`)
      }
    }
  } finally {
    attachmentBusy.value = false
  }
  await refreshAttachments()
  // Imports only land in the list; inserting stays an explicit user action.
  if (failures.length === files.length && failures.length) {
    picker?.fail(failures.join('；'))
    picker?.importDone(false)
    return
  }
  if (failures.length) picker?.fail(`部分导入失败：${failures.join('；')}`)
  picker?.importDone(true)
  const unit = kind === 'video' ? '个视频' : kind === 'audio' ? '段音频' : '张图片'
  status.value = `已导入 ${files.length - failures.length} ${unit}`
}

watch(content, (value) => {
  refreshOutline()
  if (applyingFromEditor) {
    applyingFromEditor = false
    return
  }
  editorSession.value?.setMarkdown(value)
})
// Source mode is editable as well; only preview is read-only.
watch(editorMode, () => {
  syncEditorSurface()
})
// Theme changes reach the live editor instance; they never remount it.
watch(editorTheme, (theme) => {
  editorSession.value?.setTheme?.(theme)
})
watch(selectedPath, (path) => {
  if (!path) {
    outlineEntries.value = []
    destroyEditorSession()
    return
  }
  void ensureEditorMounted()
})
// The note canvas mounts on demand; re-apply the body size once it exists.
watch(editorMountEl, el => {
  el?.style.setProperty('--note-font-size', `${fontSize.value}px`)
})

// Keep the plain-text fallback editor in step with the same setting: it inherits
// from its container, so the shared variable is written there too.
watch(fontSize, size => {
  editorMountEl.value?.style.setProperty('--note-font-size', `${size}px`)
}, { immediate: true })

function focusOutline(start: number) {
  editorSession.value?.focusAt(start)
}

function setOutlineTab(tab: 'outline' | 'find' | 'ai') {
  outlineTab.value = tab
  if (tab === 'find') void nextTick(() => findInput.value?.focus())
}

function openFind() {
  if (!selectedPath.value) return
  outlineOpen.value = true
  setOutlineTab('find')
}

function onFindRequest() {
  openFind()
}

function runFind(reset = true) {
  const query = findQuery.value
  if (!selectedPath.value || !query.trim()) {
    findHits.value = []
    findStatus.value = ''
    findCurrent.value = -1
    return
  }
  const { matches, error } = listMatches(content.value, query, findOptions.value)
  if (error) {
    findHits.value = []
    findStatus.value = error
    findCurrent.value = -1
    return
  }
  findHits.value = matches.map(hit => {
    const lineStart = content.value.lastIndexOf('\n', hit.from - 1) + 1
    const lineEndRaw = content.value.indexOf('\n', hit.to)
    const lineEnd = lineEndRaw === -1 ? content.value.length : lineEndRaw
    return {
      from: hit.from,
      to: hit.to,
      index: hit.index,
      before: content.value.slice(lineStart, hit.from).slice(-28),
      match: hit.text,
      after: content.value.slice(hit.to, lineEnd).slice(0, 36),
    }
  })
  findStatus.value = findHits.value.length ? `${findHits.value.length} 个匹配` : '未找到匹配'
  if (reset) {
    findCurrent.value = findHits.value.length ? 0 : -1
    if (findHits.value.length) selectFindHit(0)
  } else if (findCurrent.value >= findHits.value.length) {
    findCurrent.value = findHits.value.length - 1
  }
}

function selectFindHit(index: number) {
  const hit = findHits.value[index]
  if (!hit) return
  findCurrent.value = index
  editorSession.value?.selectFindMatch(hit.from, hit.to)
}

function findStep(direction: 1 | -1) {
  if (!findHits.value.length) return
  const next = (findCurrent.value + direction + findHits.value.length) % findHits.value.length
  selectFindHit(next)
}

watch([caseSensitive, wholeWord, useRegexp], () => {
  if (findQuery.value.trim()) runFind(true)
})

function replaceOne() {
  if (!canReplace.value || !editorSession.value) return
  const index = findCurrent.value >= 0 ? findCurrent.value : 0
  selectFindHit(index)
  const result = editorSession.value.replaceNextMatch(
    findQuery.value,
    replacement.value,
    findOptions.value,
  )
  if (result.error) {
    findStatus.value = result.error
    return
  }
  window.setTimeout(() => runFind(true), 80)
}

function replaceEvery() {
  if (!canReplace.value || !editorSession.value) return
  const result = editorSession.value.replaceAllMatches(
    findQuery.value,
    replacement.value,
    findOptions.value,
  )
  if (result.error) {
    findStatus.value = result.error
    return
  }
  window.setTimeout(() => runFind(true), 80)
}

watch(findQuery, () => {
  if (findTimer) clearTimeout(findTimer)
  findTimer = setTimeout(() => runFind(true), 160)
})

/* ---------- 菜单 / 轻提示 ---------- */

function onDocumentPointer(event: PointerEvent) {
  const target = event.target instanceof Element ? event.target : null
  if (
    createMenuOpen.value &&
    !target?.closest('.create-menu') &&
    !target?.closest('.sidebar-create-split')
  ) {
    createMenuOpen.value = false
  }
  if (
    vaultPopoverOpen.value &&
    !target?.closest('.vault-quick-popover') &&
    !target?.closest('.vault-switcher-btn')
  ) {
    vaultPopoverOpen.value = false
  }
  if (!sidebarMenuOpen.value) return
  if (target?.closest('.sidebar-menu') || target?.closest('.sidebar-menu-btn')) return
  sidebarMenuOpen.value = false
}

function showToast(message: string) {
  toast.value = message
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    toast.value = null
    toastTimer = null
  }, 3200)
}

watch(status, value => {
  if (value && value !== '已保存') showToast(value)
})

// Closing a dialog returns the caret to the editor so typing continues.
watch([nameDialog, moveDialog, confirmDialog, attachmentOpen], ([name, move, confirm, picker], previous) => {
  if (name || move || confirm || picker) {
    closeTreeMenu()
    return
  }
  const wasOpen = previous ? !!previous[0] || !!previous[1] || !!previous[2] || !!previous[3] : false
  if (wasOpen && selectedPath.value && editorMode.value !== 'preview') {
    void nextTick(() => editorSession.value?.focus())
  }
})


async function refreshTree() {
  tree.value = await vaultFs.listTree(props.vault.rootPath, noteKinds.value)
}

function findTreeNode(nodes: VaultTreeNode[], identityKey: string): VaultTreeNode | null {
  for (const node of nodes) {
    if (node.identityKey === identityKey) return node
    const hit = node.children ? findTreeNode(node.children, identityKey) : null
    if (hit) return hit
  }
  return null
}

async function refreshTrash() {
  trashEntries.value = await listTrash(props.vault.rootPath, noteKinds.value)
}

async function openNote(node: VaultTreeNode) {
  if (node.kind !== 'note') return
  if (dirty.value) {
    const ok = await saveCurrent()
    if (!ok) return
  }
  // Plugin openFile() gets a path, not a tree node; a note written just now may
  // not be listed yet, so re-read the tree before selecting it.
  if (!findTreeNode(tree.value, node.identityKey)) {
    await refreshTree()
    if (!findTreeNode(tree.value, node.identityKey)) {
      status.value = '笔记未在目录中找到'
      return
    }
  }
  busy.value = true
  status.value = ''
  externalNotice.value = null
  try {
    const text = await vaultFs.readText(props.vault.rootPath, node.path)
    selectedPath.value = node.path
    saveLastNotePath(props.vault.rootPath, node.path)
    content.value = text
    savedContent.value = text
    editorMode.value = 'preview'
    touchNoteRecency(node.path)
    outlineTab.value = 'outline'
    sidebarMenuOpen.value = false
    if (window.matchMedia('(max-width: 800px)').matches) sidebarOpen.value = false
  } catch (error) {
    emit('error', error instanceof Error ? error.message : String(error))
  } finally {
    busy.value = false
  }
}

async function saveCurrent(): Promise<boolean> {
  // An unopenable note's in-memory copy is not authoritative; never write it back.
  if (editorUnavailable.value) return true
  if (!selectedPath.value || !dirty.value) return true
  // The model only differs from disk because the editor re-serialised it: writing
  // it would change the file (and therefore its sync hash) without a user edit.
  if (isEditorReserialization(content.value, savedContent.value)) {
    content.value = savedContent.value
    return true
  }
  busy.value = true
  status.value = ''
  try {
    await vaultFs.writeText(props.vault.rootPath, selectedPath.value, content.value)
    savedContent.value = content.value
    touchNoteRecency(selectedPath.value)
    status.value = '已保存'
    return true
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    status.value = message
    emit('error', message)
    return false
  } finally {
    busy.value = false
  }
}

async function enterEdit() {
  enterWritableMode('edit')
}

async function enterSource() {
  enterWritableMode('source')
}

/**
 * Put the live editor into one mode. Both surfaces being writable is what makes
 * the switches work: source mode is editable too, and the editor reports its
 * editable flag separately from its view.
 */
function syncEditorSurface(): void {
  editorSession.value?.setEditable(editorMode.value !== 'preview')
  editorSession.value?.setSourceMode?.(sourceMode.value)
}

/** Undo history and the Markdown model survive a mode switch: no remount. */
function enterWritableMode(mode: Exclude<EditorMode, 'preview'>): void {
  // Nothing can accept keystrokes without an editor for this note's kind.
  if (editorUnavailable.value) return
  if (editorMode.value === mode) return
  editorMode.value = mode
  sourceMode.value = mode === 'source'
  syncEditorSurface()
  showModeToast(mode)
}

/** Preview only reports success once the save lands; a failure keeps edit mode. */
async function leaveEdit() {
  if (editorMode.value === 'preview') return
  if (dirty.value) {
    const ok = await saveCurrent()
    if (!ok) return
  }
  editorMode.value = 'preview'
  sourceMode.value = false
  syncEditorSurface()
  showModeToast('preview')
}

function parentOf(path: string | null): string | null {
  if (!path) return null
  return path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : null
}

function formatDeletedAt(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString('zh-CN', { hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

function openCreateNote(parent: VaultTreeNode | null, docKind: string = MARKDOWN_KIND) {
  closeTreeMenu()
  nameDialog.value = {
    mode: 'note',
    parentPath: parent?.path ?? null,
    target: null,
    error: null,
    docKind,
  }
}

function openCreateDir(parent: VaultTreeNode | null) {
  closeTreeMenu()
  nameDialog.value = {
    mode: 'dir',
    parentPath: parent?.path ?? null,
    target: null,
    error: null,
  }
}

function openRename(node: VaultTreeNode) {
  closeTreeMenu()
  nameDialog.value = {
    mode: 'rename',
    parentPath: parentOf(node.path),
    target: node,
    error: null,
  }
}

function openDelete(node: VaultTreeNode) {
  closeTreeMenu()
  const isDir = node.kind === 'dir'
  confirmDialog.value = {
    mode: 'delete',
    node,
    title: isDir ? '删除目录' : '删除笔记',
    message: isDir
      ? `将「${node.name}」及其子目录与笔记移入本地回收站（.v5notes/trash，永不同步）。可稍后还原。`
      : `将「${displayNameOfIn(creatableKinds.value, node.name)}」移入本地回收站（永不同步）。可稍后还原。`,
  }
}

/* ---------- 移动目录 / 笔记 ---------- */

function parentDirOf(path: string): string {
  const index = path.lastIndexOf('/')
  return index >= 0 ? path.slice(0, index) : ''
}

function isUnder(path: string, ancestor: string): boolean {
  return ancestor === '' || path === ancestor || path.startsWith(`${ancestor}/`)
}

/** Every directory in the vault, depth-first, so the picker mirrors the tree order. */
const directoryOptions = computed<MoveTargetOption[]>(() => {
  const out: MoveTargetOption[] = [{ path: '', label: '库根目录', depth: 0 }]
  const walk = (nodes: VaultTreeNode[], depth: number) => {
    for (const node of nodes) {
      if (node.kind !== 'dir') continue
      out.push({ path: node.path, label: node.name, depth })
      walk(node.children ?? [], depth + 1)
    }
  }
  walk(tree.value, 1)
  return out
})

const moveTargets = computed<MoveTargetOption[]>(() => {
  const node = moveDialog.value?.node
  if (!node) return directoryOptions.value
  const current = parentDirOf(node.path)
  return directoryOptions.value.map(target => ({
    ...target,
    current: target.path === current,
    blocked: node.kind === 'dir' && isUnder(target.path, node.path),
  }))
})

function openMove(node: VaultTreeNode) {
  closeTreeMenu()
  moveDialog.value = { node, error: null, submitting: false }
}

async function submitMove(targetDir: string) {
  const dialog = moveDialog.value
  if (!dialog || dialog.submitting) return
  const node = dialog.node
  const fromDir = parentDirOf(node.path)
  if (targetDir === fromDir || (node.kind === 'dir' && isUnder(targetDir, node.path))) {
    moveDialog.value = null
    return
  }
  const leaf = node.name
  const toRel = targetDir ? `${targetDir}/${leaf}` : leaf
  let destination: string
  try {
    destination = normalizeVaultPath(toRel).displayPath
  } catch (error) {
    dialog.error = error instanceof Error ? error.message : String(error)
    return
  }
  dialog.submitting = true
  busy.value = true
  dialog.error = null
  try {
    if (dirty.value && isUnder(selectedPath.value ?? '', node.path)) {
      const ok = await saveCurrent()
      if (!ok) {
        dialog.error = status.value || '移动前需要先保存当前笔记'
        return
      }
    }
    if (await vaultFs.exists(props.vault.rootPath, destination)) {
      throw new VaultPathError(`目标目录中已有同名的${node.kind === 'dir' ? '目录' : '笔记'}`)
    }
    await vaultFs.rename(props.vault.rootPath, node.path, destination)
    if (selectedPath.value && isUnder(selectedPath.value, node.path)) {
      selectedPath.value = `${destination}${selectedPath.value.slice(node.path.length)}`
    }
    moveDialog.value = null
    await refreshTree()
    status.value = '已移动'
  } catch (error) {
    dialog.error = error instanceof Error ? error.message : String(error)
  } finally {
    dialog.submitting = false
    busy.value = false
  }
}

async function submitName(raw: string) {
  if (!nameDialog.value) return
  const dialog = nameDialog.value
  busy.value = true
  dialog.error = null
  try {
    if (dialog.mode === 'note') {
      if (dirty.value) {
        const ok = await saveCurrent()
        if (!ok) return
      }
      const kind =
        creatableKinds.value.find(candidate => candidate.id === dialog.docKind) ??
        docKindById(MARKDOWN_KIND)!
      const leaf = displayNameOfIn(creatableKinds.value, raw.trim()) || raw.trim()
      const fileName = `${leaf}${kind.extension}`
      const rel = dialog.parentPath ? `${dialog.parentPath}/${fileName}` : fileName
      const { displayPath } = normalizeVaultPath(rel)
      if (await vaultFs.exists(props.vault.rootPath, displayPath)) {
        throw new VaultPathError('同名笔记已存在')
      }
      await vaultFs.writeText(props.vault.rootPath, displayPath, initialContentFor(kind, leaf))
      nameDialog.value = null
      await refreshTree()
      await openNote({
        path: displayPath,
        identityKey: displayPath.toLowerCase(),
        name: fileName,
        kind: 'note',
      })
      editorMode.value = 'edit'
      return
    }

    if (dialog.mode === 'dir') {
      const rel = dialog.parentPath ? `${dialog.parentPath}/${raw.trim()}` : raw.trim()
      const { displayPath } = normalizeVaultPath(rel)
      if (await vaultFs.exists(props.vault.rootPath, displayPath)) {
        throw new VaultPathError('同名目录已存在')
      }
      await vaultFs.mkdir(props.vault.rootPath, displayPath)
      nameDialog.value = null
      await refreshTree()
      return
    }

    if (dialog.mode === 'rename' && dialog.target) {
      if (dirty.value && selectedPath.value === dialog.target.path) {
        const ok = await saveCurrent()
        if (!ok) return
      }
      const target = dialog.target
      const targetKind = docKindOfPathIn(creatableKinds.value, target.name)
      const newLeaf =
        target.kind === 'note'
          ? `${displayNameOfIn(creatableKinds.value, raw.trim()) || raw.trim()}${targetKind?.extension ?? '.md'}`
          : raw.trim()
      const toRel = dialog.parentPath ? `${dialog.parentPath}/${newLeaf}` : newLeaf
      const { displayPath } = normalizeVaultPath(toRel)
      if (displayPath === target.path) {
        nameDialog.value = null
        return
      }
      if (await vaultFs.exists(props.vault.rootPath, displayPath)) {
        throw new VaultPathError('目标名称已存在')
      }
      await vaultFs.rename(props.vault.rootPath, target.path, displayPath)
      if (selectedPath.value === target.path) {
        selectedPath.value = displayPath
      }
      nameDialog.value = null
      await refreshTree()
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (nameDialog.value) nameDialog.value.error = message
    else emit('error', message)
  } finally {
    busy.value = false
  }
}

async function confirmAction() {
  if (!confirmDialog.value) return
  const dialog = confirmDialog.value
  busy.value = true
  try {
    if (dialog.mode === 'delete' && dialog.node) {
      if (dirty.value && selectedPath.value === dialog.node.path) {
        // Discard or save? Destructive delete of current — clear dirty after trash.
      }
      await moveToTrash(props.vault.rootPath, dialog.node.path)
      if (
        selectedPath.value === dialog.node.path ||
        (dialog.node.kind === 'dir' && selectedPath.value?.startsWith(`${dialog.node.path}/`))
      ) {
        selectedPath.value = null
        content.value = ''
        savedContent.value = ''
      }
      confirmDialog.value = null
      await refreshTree()
      if (showTrash.value) await refreshTrash()
      status.value = '已移入回收站'
      return
    }
    if (dialog.mode === 'empty-trash') {
      await emptyTrash(props.vault.rootPath)
      confirmDialog.value = null
      await refreshTrash()
      return
    }
    if (dialog.mode === 'external-reload' && selectedPath.value) {
      const text = await vaultFs.readText(props.vault.rootPath, selectedPath.value)
      content.value = text
      savedContent.value = text
      externalNotice.value = null
      confirmDialog.value = null
      return
    }
    if (dialog.mode === 'close-dirty') {
      const ok = await saveCurrent()
      if (!ok) return
      confirmDialog.value = null
      if (pendingClose) {
        pendingClose = false
        emit('close')
      }
    }
  } catch (error) {
    emit('error', error instanceof Error ? error.message : String(error))
  } finally {
    busy.value = false
  }
}

function requestClose() {
  if (!dirty.value) {
    emit('close')
    return
  }
  pendingClose = true
  confirmDialog.value = {
    mode: 'close-dirty',
    title: '未保存的更改',
    message: '切换库前需要先保存当前笔记。保存失败将留在编辑状态。',
  }
}

/**
 * Document kinds the user can create right now, core first then plugin kinds.
 * `listDocKinds()` reads the (non-reactive) plugin host, so depend on the
 * revision explicitly; otherwise the empty table cached before the extension
 * runtime starts would stick for the whole session.
 */
const creatableKinds = computed<DocKindSpec[]>(() => {
  void docKindsRevision.value
  return listDocKinds()
})

/**
 * Kinds that make a file a note for tree / trash / search. Falls back to the
 * core kinds while the extension runtime is still loading, so `.md` files are
 * never shown as unopenable assets on first launch.
 */
const noteKinds = computed<DocKindSpec[]>(() => {
  void docKindsRevision.value
  return liveDocKinds()
})

const createMenuOpen = ref(false)

function closeCreateMenu() {
  createMenuOpen.value = false
}

const LAST_KIND_KEY = 'v5notes.vault.last-note-kind'

function readLastKind(): string | null {
  try {
    return localStorage.getItem(LAST_KIND_KEY)
  } catch {
    return null
  }
}

function rememberKind(docKind: string) {
  try {
    localStorage.setItem(LAST_KIND_KEY, docKind)
  } catch {
    /* private mode */
  }
}

/** Last created kind when it is still creatable, else the first one on offer. */
const preferredKind = computed(() => {
  const last = readLastKind()
  const kinds = creatableKinds.value
  return kinds.find(kind => kind.id === last) ?? kinds[0] ?? null
})

/**
 * ⌘N repeats the last kind; ⌘⇧N (and the sidebar button) opens the chooser.
 * With a single kind there is nothing to choose, so every entry creates it.
 */
async function createNoteRoot() {
  if (creatableKinds.value.length > 1) {
    openCreateMenu()
    return
  }
  createNoteOfKind(creatableKinds.value[0]?.id ?? MARKDOWN_KIND)
}

function openCreateMenu() {
  sidebarMenuOpen.value = false
  closeTreeMenu()
  createMenuOpen.value = true
}

function toggleCreateMenu() {
  if (createMenuOpen.value) {
    createMenuOpen.value = false
    return
  }
  openCreateMenu()
}

function openCreateDirFromMenu() {
  createMenuOpen.value = false
  openCreateDir(null)
}

function createNoteOfKind(docKind: string) {
  createMenuOpen.value = false
  rememberKind(docKind)
  openCreateNote(null, docKind)
}

/** ⌘N path: same vault location rules as the chooser, no menu. */
function createNoteWithPreferredKind() {
  createMenuOpen.value = false
  const kind = preferredKind.value
  rememberKind(kind?.id ?? MARKDOWN_KIND)
  openCreateNote(null, kind?.id ?? MARKDOWN_KIND)
}

async function onExternalChange() {
  try {
    await refreshTree()
    if (!selectedPath.value) return
    const stillExists = await vaultFs.exists(props.vault.rootPath, selectedPath.value)
    if (!stillExists) {
      externalNotice.value = '当前笔记已被外部删除或移走'
      return
    }
    const disk = await vaultFs.readText(props.vault.rootPath, selectedPath.value)
    // Compare against what was last read from / written to disk, not against the
    // editor's model: the editor normalises Markdown (line endings, fences), so
    // a re-rendered copy that differs from disk is not a local edit.
    if (disk === savedContent.value) {
      // Same note newer on disk (typically a sync pull): show it, never save it
      // back — writing the re-serialised copy would change the bytes on disk.
      if (disk !== content.value) {
        content.value = disk
        status.value = '已从磁盘重新加载'
      }
      return
    }
    if (!dirty.value) {
      content.value = disk
      savedContent.value = disk
      status.value = '已从磁盘重新加载'
      return
    }
    externalNotice.value = '磁盘上的笔记与未保存内容不一致'
  } catch (error) {
    emit('error', error instanceof Error ? error.message : String(error))
  }
}

async function persistAppearanceIntent(prefs: AppearancePrefs) {
  try {
    const abs = await join(props.vault.rootPath, ...APPEARANCE_REL.split('/'))
    await writeTextFile(
      abs,
      `${JSON.stringify({ schemaVersion: 1, theme: prefs.theme, colorMode: prefs.colorMode }, null, 2)}\n`,
    )
  } catch {
    /* appearance intent is best-effort in workspace */
  }
}

function onKeydown(event: KeyboardEvent) {
  if (isRecordingShortcut() || event.isComposing) return
  if (event.key === 'Escape') {
    if (sidebarMenuOpen.value) sidebarMenuOpen.value = false
    if (createMenuOpen.value) closeCreateMenu()
  }
  const modalBlocking = !!nameDialog.value || !!confirmDialog.value || attachmentOpen.value || !!vaultFilePicker.value || shareDialogOpen.value || versionHistoryOpen.value
  if (!modalBlocking && matchesShortcut(event, getShortcutChord('app.sync'))) {
    event.preventDefault()
    void triggerSync()
    return
  }
  if (matchesShortcut(event, getShortcutChord('file.save'))) {
    event.preventDefault()
    void saveCurrent()
    return
  }
  if (!modalBlocking && matchesShortcut(event, getShortcutChord('file.newChooser'))) {
    event.preventDefault()
    openCreateMenu()
    return
  }
  if (!modalBlocking && matchesShortcut(event, getShortcutChord('file.new'))) {
    event.preventDefault()
    createNoteWithPreferredKind()
    return
  }
  if (!modalBlocking && matchesShortcut(event, getShortcutChord('palette.open'))) {
    event.preventDefault()
    paletteOpen.value = !paletteOpen.value
    return
  }
  if (!modalBlocking && matchesShortcut(event, getShortcutChord('view.sidebar'))) {
    event.preventDefault()
    sidebarOpen.value = !sidebarOpen.value
    return
  }
  if (!modalBlocking && matchesShortcut(event, getShortcutChord('view.ai'))) {
    event.preventDefault()
    toggleAiPanel()
    return
  }
  if (selectedPath.value && !modalBlocking) {
    if (props.publish?.features.value.shareEnabled && matchesShortcut(event, getShortcutChord('file.share'))) {
      event.preventDefault()
      shareDialogOpen.value = true
      return
    }
    if (props.sync && matchesShortcut(event, getShortcutChord('file.history'))) {
      event.preventDefault()
      versionHistoryOpen.value = true
      return
    }
    if (matchesShortcut(event, getShortcutChord('mode.edit'))) {
      event.preventDefault()
      void enterEdit()
      return
    }
    if (matchesShortcut(event, getShortcutChord('mode.source'))) {
      event.preventDefault()
      void enterSource()
      return
    }
    if (matchesShortcut(event, getShortcutChord('mode.preview'))) {
      event.preventDefault()
      void leaveEdit()
      return
    }
    if (matchesShortcut(event, getShortcutChord('view.find'))) {
      event.preventDefault()
      if (!findHandledByEditor) toggleFindPanel()
      return
    }
    if (matchesShortcut(event, getShortcutChord('view.outline'))) {
      event.preventDefault()
      toggleOutlinePanel()
      return
    }
    if (matchesShortcut(event, getShortcutChord('font.increase'))) {
      event.preventDefault()
      applyFontSize(fontSize.value + 1)
      return
    }
    if (matchesShortcut(event, getShortcutChord('font.decrease'))) {
      event.preventDefault()
      applyFontSize(fontSize.value - 1)
    }
  }
}

watch(
  () => props.vault.rootPath,
  async () => {
    selectedPath.value = null
    content.value = ''
    savedContent.value = ''
    showTrash.value = false
    sidebarMenuOpen.value = false
    createMenuOpen.value = false
    outlineTab.value = 'outline'
    outlineEntries.value = []
    findQuery.value = ''
    findHits.value = []
    await refreshTree()
    await restoreLastNote()
    await setupWatcher()
  },
)

async function setupWatcher() {
  if (unwatch) {
    unwatch()
    unwatch = null
  }
  try {
    unwatch = await watchVaultRoot(props.vault.rootPath, (info) => {
      const rootNorm = props.vault.rootPath.replace(/\\/g, '/').replace(/\/+$/, '')
      const rels = info.paths
        .map(abs => {
          const unified = abs.replace(/\\/g, '/')
          if (!unified.startsWith(rootNorm)) return ''
          return unified.slice(rootNorm.length).replace(/^\/+/, '')
        })
        .filter(Boolean)
      if (rels.length) {
        scheduleSearchIndexPaths(props.vault.rootPath, rels, noteKinds.value)
      }
      void onExternalChange()
    })
  } catch (error) {
    // Watcher optional in constrained environments.
    console.warn('vault watch unavailable', error)
  }
}

// The shell writes data-color-mode on <html>; keep `auto` following it.
const appearanceObserver = typeof MutationObserver === 'undefined'
  ? null
  : new MutationObserver(() => syncAppScheme())

function onDefaultOutlineOpenChanged(event: Event) {
  const enabled = Boolean((event as CustomEvent<boolean>).detail)
  outlineOpen.value = enabled && !(narrowOutlineQuery?.matches ?? false)
  if (outlineOpen.value) {
    outlineTab.value = 'outline'
  }
}

onMounted(async () => {
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('resize', syncOutlineMaxWidth)
  window.addEventListener(DEFAULT_OUTLINE_OPEN_EVENT, onDefaultOutlineOpenChanged)
  appearanceObserver?.observe(document.documentElement, { attributes: true, attributeFilter: ['data-color-mode'] })
  narrowQuery = window.matchMedia('(max-width: 800px)')
  if (narrowQuery.matches) sidebarOpen.value = false
  narrowQuery.addEventListener('change', onNarrowChange)
  narrowOutlineQuery = window.matchMedia('(max-width: 1000px)')
  if (narrowOutlineQuery.matches) outlineOpen.value = false
  narrowOutlineQuery.addEventListener('change', onNarrowOutlineChange)
  document.addEventListener('pointerdown', onDocumentPointer, true)
  void listPendingMcpApprovals().then(list => {
    pendingMcpApprovals.value = list
  }).catch(() => {})
  void subscribeMcpApprovals({
    onRequest(req) {
      if (!pendingMcpApprovals.value.some(x => x.id === req.id)) {
        pendingMcpApprovals.value = [...pendingMcpApprovals.value, req]
      }
      outlineOpen.value = true
      setOutlineTab('ai')
    },
    onResolved(payload) {
      pendingMcpApprovals.value = pendingMcpApprovals.value.filter(x => x.id !== payload.id)
    },
  }).then(unlisten => {
    unlistenMcpApprovals = unlisten
  }).catch(() => {})
  try {
    await refreshTree()
    await setupWatcher()
    setExtensionNoticeHandler((message) => {
      status.value = message
    })
    setExtensionWorkspaceHandlers({
      getActivePath: () => selectedPath.value,
      openFile: async (path) => {
        // Plugins may hand over a just-written path the tree has not listed yet;
        // staging it keeps the sidebar in sync until the watcher catches up.
        const { displayPath, identityKey } = normalizeVaultPath(path)
        const node: VaultTreeNode = {
          path: displayPath,
          identityKey,
          name: displayPath.split('/').pop() || displayPath,
          kind: 'note',
        }
        const parent = displayPath.includes('/')
          ? findTreeNode(tree.value, normalizeVaultPath(displayPath.slice(0, displayPath.lastIndexOf('/'))).identityKey)
          : null
        if (parent?.kind === 'dir') {
          parent.children = [...(parent.children ?? []), node]
          tree.value = [...tree.value]
        }
        await openNote(node)
        await refreshTree()
      },
    })
    // Extensions stay running across vaults; only the vault they read changes.
    attachExtensionRuntimeVault(props.vault.rootPath)
    if (!getPluginHost()) await startExtensionRuntime(props.vault.rootPath)
    refreshRibbons()
    pluginCommands.value = listHostCommands()
    await restoreLastNote()
    if (selectedPath.value) void ensureEditorMounted()
    const prefs = loadAppearancePrefs()
    applyAppearance(prefs)
    void persistAppearanceIntent(prefs)
  } catch (error) {
    emit('error', error instanceof Error ? error.message : String(error))
  }
})

onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('resize', syncOutlineMaxWidth)
  window.removeEventListener(DEFAULT_OUTLINE_OPEN_EVENT, onDefaultOutlineOpenChanged)
  appearanceObserver?.disconnect()
  document.removeEventListener('pointerdown', onDocumentPointer, true)
  narrowQuery?.removeEventListener('change', onNarrowChange)
  narrowOutlineQuery?.removeEventListener('change', onNarrowOutlineChange)
  narrowQuery = null
  narrowOutlineQuery = null
  if (unlistenMcpApprovals) unlistenMcpApprovals()
  if (unwatch) unwatch()
  if (outlineTimer) clearTimeout(outlineTimer)
  if (findTimer) clearTimeout(findTimer)
  if (toastTimer) clearTimeout(toastTimer)
  destroyEditorSession()
  // The app-level extension host outlives this vault view.
  attachExtensionRuntimeVault(null)
  emit('dirtyChange', false)
})

async function toggleTrashPanel() {
  sidebarMenuOpen.value = false
  createMenuOpen.value = false
  showTrash.value = !showTrash.value
  if (showTrash.value) {
    await refreshTrash()
  }
}

async function restoreEntry(entry: TrashEntry) {
  busy.value = true
  try {
    await restoreFromTrash(props.vault.rootPath, entry)
    await refreshTrash()
    await refreshTree()
    status.value = `已还原 ${entry.originalPath}`
  } catch (error) {
    emit('error', error instanceof Error ? error.message : String(error))
  } finally {
    busy.value = false
  }
}

function requestEmptyTrash() {
  confirmDialog.value = {
    mode: 'empty-trash',
    title: '清空回收站',
    message: '将永久删除本地回收站中的全部项目。回收站永不同步，此操作不可撤销。',
  }
}

function reloadExternal() {
  confirmDialog.value = {
    mode: 'external-reload',
    title: '加载磁盘版本',
    message: '将丢弃未保存的编辑，并用磁盘上的内容替换编辑器。',
  }
}

async function openNoteByPath(
  path: string,
  options?: { edit?: boolean; headingText?: string; query?: string },
): Promise<void> {
  const normalized = normalizeVaultPath(path)
  let node = findTreeNode(tree.value, normalized.identityKey)
  if (!node) {
    await refreshTree()
    node = findTreeNode(tree.value, normalized.identityKey)
  }
  if (!node) {
    node = {
      path: normalized.displayPath,
      identityKey: normalized.identityKey,
      name: normalized.displayPath.split('/').pop() || normalized.displayPath,
      kind: 'note',
    }
  }
  showTrash.value = false
  await openNote(node)
  await ensureEditorMounted()
  await nextTick()
  if (options?.edit) {
    enterWritableMode('edit')
  }
  if (options?.headingText) {
    const targetText = options.headingText.trim()
    const outline = editorSession.value?.getOutline() ?? []
    const matched = outline.find(entry => entry.text.trim() === targetText)
      ?? outline.find(entry => entry.text.trim().toLowerCase() === targetText.toLowerCase())
    if (matched) {
      focusOutline(matched.start)
    } else {
      const idx = content.value.indexOf(targetText)
      if (idx >= 0) focusOutline(idx)
    }
  } else if (options?.query?.trim()) {
    const trimmed = options.query.trim()
    const firstTerm = trimmed.split(/\s+/)[0] || trimmed
    if (content.value.toLowerCase().includes(firstTerm.toLowerCase())) {
      findQuery.value = firstTerm
      openFind()
      await nextTick()
      runFind(true)
    }
  }
}

async function revealDirectory(path: string): Promise<void> {
  showTrash.value = false
  sidebarOpen.value = true
  if (noteGroup.value !== 'tree') {
    noteGroup.value = 'tree'
  }
  await refreshTree()
  status.value = `已定位目录 ${path}`
}

async function openAttachments(kind: AttachmentKind = 'image'): Promise<void> {
  await openAttachmentDialog(kind)
}

async function refreshAfterTrashRestore(restoredPath?: string): Promise<void> {
  await refreshTrash()
  await refreshTree()
  if (restoredPath && docKindOfPathIn(noteKinds.value, restoredPath)) {
    await openNoteByPath(restoredPath)
  }
}

defineExpose({
  isDirty: () => dirty.value,
  save: saveCurrent,
  requestClose,
  openNoteByPath,
  revealDirectory,
  openAttachments,
  refreshAfterTrashRestore,
})
</script>

<template>
  <div
    class="workspace"
    :class="{ 'sidebar-collapsed': !sidebarOpen, 'is-resizing': resizingSidebar || resizingOutline }"
    :style="{ '--sidebar-width': `${sidebarWidth}px`, '--ws-outline-width': `${outlineWidth}px` }"
  >
    <aside
      class="sidebar"
      :class="{ collapsed: !sidebarOpen }"
      :aria-hidden="!sidebarOpen"
      :inert="!sidebarOpen"
      aria-label="库目录"
    >
      <div class="sidebar-vault-head">
        <button
          type="button"
          class="vault-switcher-btn"
          :title="vault.rootPath"
          aria-haspopup="dialog"
          :aria-expanded="vaultPopoverOpen"
          @click.stop="toggleVaultPopover"
        >
          <VaultBadge
            :name="vault.name"
            :color="vaultColor.color"
            :badge="vaultBadge"
            size="sm"
          />
          <span class="vault-switcher-meta">
            <span class="vault-switcher-name">{{ vault.name }}</span>
            <span v-if="vaultSubPath" class="vault-switcher-sub">{{ vaultSubPath }}</span>
          </span>
          <svg class="vault-switcher-caret" viewBox="0 0 24 24" aria-hidden="true">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>
        <button
          type="button"
          class="sidebar-close"
          aria-label="收起侧栏"
          title="收起侧栏"
          @click="sidebarOpen = false"
        >
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <rect x="2.8" y="3.8" width="14.4" height="12.4" rx="2.2" />
            <path d="M8 4v12" />
          </svg>
        </button>

        <div
          v-if="vaultPopoverOpen"
          class="vault-quick-popover"
          role="dialog"
          aria-label="快速切换库"
          @click.stop
        >
          <div class="qp-search">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            <input
              ref="vaultSearchInput"
              v-model="vaultSearchQuery"
              type="text"
              placeholder="筛选库名称或路径…"
              autocomplete="off"
              @input="vaultFocusIndex = 0"
              @keydown="onQuickVaultKeydown"
            />
          </div>

          <div class="qp-list">
            <template v-if="quickVaultPinned.length">
              <div class="qp-group-label">已置顶</div>
              <button
                v-for="(entry, idx) in quickVaultPinned"
                :key="entry.rootPath"
                type="button"
                class="qp-row"
                :class="{
                  active: entry.rootPath === vault.rootPath,
                  focused: idx === vaultFocusIndex,
                }"
                :style="{ '--row-color': quickColor(entry.rootPath) }"
                @mouseenter="vaultFocusIndex = idx"
                @click="selectQuickVault(entry.rootPath)"
              >
                <span class="qp-strip" aria-hidden="true" />
                <VaultBadge
                  :name="entry.name"
                  :color="quickColor(entry.rootPath)"
                  :badge="resolveVaultBadge(entry.rootPath)"
                  size="sm"
                />
                <span class="qp-copy">
                  <span class="qp-name">{{ entry.name }}</span>
                  <span class="qp-path">{{ disambiguatedVaults.get(entry.rootPath) || entry.rootPath }}</span>
                </span>
                <span class="qp-meta">
                  <span v-if="missingPaths?.has(entry.rootPath)" class="qp-missing">失效</span>
                  <span v-if="entry.rootPath === vault.rootPath" class="qp-check">✓</span>
                </span>
              </button>
            </template>

            <template v-if="quickVaultOther.length">
              <div class="qp-group-label">其他库</div>
              <button
                v-for="(entry, idx) in quickVaultOther"
                :key="entry.rootPath"
                type="button"
                class="qp-row"
                :class="{
                  active: entry.rootPath === vault.rootPath,
                  focused: quickVaultPinned.length + idx === vaultFocusIndex,
                }"
                :style="{ '--row-color': quickColor(entry.rootPath) }"
                @mouseenter="vaultFocusIndex = quickVaultPinned.length + idx"
                @click="selectQuickVault(entry.rootPath)"
              >
                <span class="qp-strip" aria-hidden="true" />
                <VaultBadge
                  :name="entry.name"
                  :color="quickColor(entry.rootPath)"
                  :badge="resolveVaultBadge(entry.rootPath)"
                  size="sm"
                />
                <span class="qp-copy">
                  <span class="qp-name">{{ entry.name }}</span>
                  <span class="qp-path">{{ disambiguatedVaults.get(entry.rootPath) || entry.rootPath }}</span>
                </span>
                <span class="qp-meta">
                  <span v-if="missingPaths?.has(entry.rootPath)" class="qp-missing">失效</span>
                  <span v-if="entry.rootPath === vault.rootPath" class="qp-check">✓</span>
                </span>
              </button>
            </template>

            <p v-if="!quickVaultPinned.length && !quickVaultOther.length" class="qp-empty">
              没有匹配的库
            </p>
          </div>

          <div class="qp-foot">
            <button
              type="button"
              class="qp-foot-btn"
              @click="vaultPopoverOpen = false; emit('edit-appearance')"
            >
              <span>
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
                </svg>
                外观与短标…
              </span>
            </button>
            <button
              type="button"
              class="qp-foot-btn"
              @click="vaultPopoverOpen = false; emit('create-vault')"
            >
              <span>
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M12 5v14M5 12h14" />
                </svg>
                新建库…
              </span>
            </button>
            <button
              type="button"
              class="qp-foot-btn"
              @click="vaultPopoverOpen = false; emit('open-hub')"
            >
              <span>
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <rect x="4" y="4" width="6.5" height="6.5" rx="1.5" />
                  <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" />
                  <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" />
                  <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" />
                </svg>
                全部库总览
              </span>
              <span class="qp-count">{{ registryEntries?.length ?? 0 }}</span>
            </button>
          </div>
        </div>
      </div>

      <div class="sidebar-head">
        <div class="tree-heading">
          <span class="tree-heading-label">{{ showTrash ? '回收站' : '笔记' }}</span>
          <div class="tree-controls">
            <template v-if="showTrash">
              <button type="button" class="tree-control" title="返回笔记" aria-label="返回笔记" @click="toggleTrashPanel">
                <svg viewBox="0 0 20 20" aria-hidden="true">
                  <path d="M15.5 10h-11M9 4.8 3.8 10 9 15.2" />
                </svg>
              </button>
            </template>
            <template v-else>
              <button
                type="button"
                class="tree-control"
                :title="globalSearchShortcut ? `搜索当前库（${globalSearchShortcut}）` : '搜索当前库'"
                :aria-label="globalSearchShortcut ? `搜索当前库（${globalSearchShortcut}）` : '搜索当前库'"
                @click="emit('open-global-search', 'current')"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <circle cx="10.8" cy="10.8" r="6.8" />
                  <path d="m16 16 4.4 4.4" />
                </svg>
              </button>
              <button
                type="button"
                class="tree-control sidebar-menu-btn"
                title="视图与排序"
                aria-label="视图与排序"
                aria-haspopup="menu"
                :aria-expanded="sidebarMenuOpen"
                @click.stop="toggleSidebarMenu"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M4 6h16M4 12h16M4 18h16" />
                  <circle cx="9" cy="6" r="2" />
                  <circle cx="15" cy="12" r="2" />
                  <circle cx="8" cy="18" r="2" />
                </svg>
                <span v-if="isNonDefaultView" class="sidebar-active-dot" aria-hidden="true" />
              </button>
              <div class="sidebar-create-split" :class="{ open: createMenuOpen }">
                <button
                  type="button"
                  class="sidebar-create-main"
                  :title="`${preferredKind?.newLabel || '新建笔记'}${newShortcut ? `（${newShortcut}）` : ''}`"
                  :aria-label="`${preferredKind?.newLabel || '新建笔记'}${newShortcut ? `（${newShortcut}）` : ''}`"
                  @click="createNoteWithPreferredKind"
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M12 5v14M5 12h14" />
                  </svg>
                </button>
                <button
                  type="button"
                  class="sidebar-create-caret"
                  title="更多新建选项"
                  aria-label="更多新建选项"
                  aria-haspopup="menu"
                  :aria-expanded="createMenuOpen"
                  @click.stop="toggleCreateMenu"
                >
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <path d="m4.5 6.5 3.5 3.5 3.5-3.5" />
                  </svg>
                </button>
              </div>
            </template>
          </div>
        </div>

        <div
          v-if="createMenuOpen && !showTrash"
          class="sidebar-menu create-menu"
          role="menu"
          aria-label="新建"
          @click.stop
        >
          <button
            v-for="kind in creatableKinds"
            :key="kind.id"
            type="button"
            role="menuitem"
            class="sidebar-menu-item"
            @click="createNoteOfKind(kind.id)"
          >
            <svg v-if="kind.extension === '.txt'" viewBox="0 0 20 20" aria-hidden="true">
              <path d="M5 2.5h6l4 4V17H5zM11 2.8v4h3.7M7.5 10h5M7.5 13h3.5" />
            </svg>
            <svg v-else viewBox="0 0 20 20" aria-hidden="true">
              <path d="M5 2.5h6l4 4V17H5zM11 2.8v4h3.7M7.2 13.5V9.5l2.2 2.2 2.2-2.2v4" />
            </svg>
            <span class="create-menu-item-label">{{ kind.newLabel }}</span>
            <span class="create-menu-ext">{{ kind.extension }}</span>
          </button>
          <div class="sidebar-menu-sep" role="separator" />
          <button
            type="button"
            role="menuitem"
            class="sidebar-menu-item"
            @click="openCreateDirFromMenu"
          >
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M2.5 6h5.8L10 8h7.5v8H2.5zM13.5 3v5M11 5.5h5" />
            </svg>
            <span class="create-menu-item-label">新建目录</span>
          </button>
        </div>

        <div
          v-if="sidebarMenuOpen && !showTrash"
          class="sidebar-menu sidebar-view-pop"
          role="dialog"
          aria-label="视图与排序"
          @click.stop
        >
          <div class="sidebar-pop-section">
            <div class="sidebar-pop-label">分组方式</div>
            <div class="sidebar-seg" role="radiogroup" aria-label="分组方式">
              <button
                type="button"
                role="radio"
                :aria-checked="noteGroup === 'tree'"
                @click="chooseGroup('tree')"
              >
                <svg viewBox="0 0 20 20" aria-hidden="true">
                  <path d="M4 5h5M4 10h5M4 15h5M9 5v10M12 5h4M12 10h4M12 15h4" />
                </svg>
                <span>目录树</span>
              </button>
              <button
                type="button"
                role="radio"
                :aria-checked="noteGroup === 'list'"
                @click="chooseGroup('list')"
              >
                <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 5.5h12M4 10h12M4 14.5h12" /></svg>
                <span>单列表</span>
              </button>
            </div>
          </div>
          <div class="sidebar-pop-section">
            <div class="sidebar-pop-label">排序方式</div>
            <div class="sidebar-seg" role="radiogroup" aria-label="排序方式">
              <button
                type="button"
                role="radio"
                :aria-checked="noteSort === 'name'"
                @click="chooseSort('name')"
              >
                <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 6h12M4 10h9M4 14h6" /></svg>
                <span>按名称</span>
              </button>
              <button
                type="button"
                role="radio"
                :aria-checked="noteSort === 'updated'"
                @click="chooseSort('updated')"
              >
                <svg viewBox="0 0 20 20" aria-hidden="true">
                  <circle cx="10" cy="10" r="6.2" />
                  <path d="M10 6.8V10l2.2 1.6" />
                </svg>
                <span>最近更新</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <div v-if="showTrash" class="tree-scroll trash-panel">
        <div class="trash-head">
          <p>回收站只保留在本机，永不同步。</p>
          <button
            type="button"
            class="trash-clear"
            aria-label="清空回收站"
            :disabled="!trashEntries.length || busy"
            @click="requestEmptyTrash"
          >
            清空
          </button>
        </div>
        <ul v-if="trashEntries.length" class="trash-list">
          <li v-for="entry in trashEntries" :key="entry.trashRel" class="trash-entry-row">
            <TreeIcon :kind="entry.kind === 'dir' ? 'folder' : 'note'" />
            <span class="trash-copy">
              <strong>{{ displayNameOfIn(creatableKinds, entry.name) }}</strong>
              <span
                v-if="entry.originalPath !== entry.name && entry.originalPath !== displayNameOfIn(creatableKinds, entry.name)"
              >{{ entry.originalPath }}</span>
              <span>{{ formatDeletedAt(entry.deletedAt) }}</span>
            </span>
            <button
              type="button"
              class="trash-restore"
              :aria-label="`还原 ${entry.name}`"
              :disabled="busy"
              @click="restoreEntry(entry)"
            >
              还原
            </button>
          </li>
        </ul>
        <p v-else class="empty-tree">回收站为空</p>
      </div>

      <div v-else class="tree-scroll">
        <VaultTree
          :nodes="noteGroup === 'list' ? flatNotes : orderedTree"
          :selected-path="selectedPath"
          :show-hint="noteGroup === 'list'"
          :kinds="creatableKinds"
          :shared-paths="props.publish?.features.value.shareEnabled ? props.publish.sharedPaths.value : undefined"
          :published-paths="props.publish?.features.value.sitePublishEnabled ? props.publish.publishedPaths.value : undefined"
          @open="openNote"
          @add-note="onTreeAddNote"
          @add-dir="openCreateDir"
          @rename="openRename"
          @move="openMove"
          @remove="openDelete"
        />
        <div v-if="noteGroup === 'list' ? !flatNotes.length : !tree.length" class="tree-empty">
          <span class="tree-empty-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24">
              <path d="M12 6.4C9.9 5.2 7.3 4.8 4.6 5.2v13c2.7-.4 5.3 0 7.4 1.2 2.1-1.2 4.7-1.6 7.4-1.2v-13c-2.7-.4-5.3 0-7.4 1.2Z" />
              <path d="M12 6.4v13" />
            </svg>
          </span>
          <p>库内还没有笔记。<br />点上方的新建按钮写下第一篇。</p>
        </div>
      </div>

      <footer class="sidebar-footer">
        <button
          type="button"
          class="trash-entry"
          :class="{ active: showTrash }"
          :aria-pressed="showTrash"
          @click="toggleTrashPanel"
        >
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="M4.2 6h11.6M8 6V4.2h4V6M5.6 6l.8 11h7.2l.8-11M8.4 9v5M11.6 9v5" />
          </svg>
          <span>回收站</span>
        </button>
      </footer>
      <div
        class="sidebar-resize"
        role="separator"
        aria-label="调整侧栏宽度"
        aria-orientation="vertical"
        :aria-valuemin="220"
        :aria-valuemax="480"
        :aria-valuenow="sidebarWidth"
        tabindex="0"
        @pointerdown="resizeSidebarStart"
        @keydown="keyboardResizeSidebar"
      />
    </aside>

    <section
      class="editor-pane"
      :class="{ editing: editorMode !== 'preview' }"
      :style="{ '--note-font-size': `${fontSize}px` }"
    >
      <div class="editor-main">
        <header class="editor-toolbar">
          <button
            type="button"
            class="toolbar-icon sidebar-toggle"
            :aria-pressed="sidebarOpen"
            :aria-label="sidebarOpen ? '隐藏侧栏' : '显示侧栏'"
            :title="(sidebarOpen ? '隐藏侧栏' : '显示侧栏') + (sidebarShortcut ? `（${sidebarShortcut}）` : '')"
            @click="sidebarOpen = !sidebarOpen"
          >
            <svg v-if="sidebarOpen" viewBox="0 0 20 20" aria-hidden="true">
              <rect class="panel-fill" x="3.2" y="4.2" width="4.8" height="11.6" rx="1.4" />
              <rect x="2.6" y="3.6" width="14.8" height="12.8" rx="2.4" />
              <path d="M8.2 3.8v12.4" />
              <path d="m14.2 7.8-2.4 2.2 2.4 2.2" />
            </svg>
            <svg v-else viewBox="0 0 20 20" aria-hidden="true">
              <rect x="2.6" y="3.6" width="14.8" height="12.8" rx="2.4" />
              <path d="M6.6 3.8v12.4" />
              <path d="m10.4 7.8 2.4 2.2-2.4 2.2" />
            </svg>
          </button>

          <div class="editor-title">
            <strong :title="selectedPath || undefined">{{ selectedPath ? noteTitle : '未打开笔记' }}</strong>
            <span v-if="selectedPath" class="mode-indicator">
              <svg v-if="editorMode === 'preview'" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M1.8 8s2.3-4 6.2-4 6.2 4 6.2 4-2.3 4-6.2 4S1.8 8 1.8 8Z" />
                <circle cx="8" cy="8" r="1.8" />
              </svg>
              <svg v-else-if="editorMode === 'source'" viewBox="0 0 16 16" aria-hidden="true">
                <path d="m5.6 4.6-3 3.4 3 3.4M10.4 4.6l3 3.4-3 3.4" />
              </svg>
              <svg v-else viewBox="0 0 16 16" aria-hidden="true">
                <path d="M3 12.7 4.2 9 11 2.2l2.5 2.5-6.8 6.8z" />
                <path d="m9.6 3.8 2.4 2.4" />
              </svg>
              {{ modeChipLabel(editorMode) }}
            </span>
            <span
              v-if="dirty && editorMode === 'preview'"
              class="dirty-dot"
              title="有未保存的更改"
              aria-label="有未保存的更改"
            />
          </div>

          <div class="editor-actions">
            <div v-if="pluginRibbons.length" class="plugin-ribbon" role="toolbar" aria-label="插件 Ribbon">
              <button
                v-for="r in pluginRibbons"
                :key="`${r.pluginId}:${r.id}`"
                type="button"
                class="plugin-btn"
                :title="r.title"
                @click="runRibbon(r)"
              >
                {{ r.icon || r.title }}
              </button>
            </div>

            <button
              v-if="props.publish?.features.value.shareEnabled && selectedPath"
              type="button"
              class="toolbar-icon share-btn"
              :aria-label="(currentNotePublished ? '分享笔记（已分享）' : '分享笔记') + (shareShortcut ? `（${shareShortcut}）` : '')"
              :title="(currentNotePublished ? '分享笔记（已在线分享或发布）' : '分享笔记') + (shareShortcut ? `（${shareShortcut}）` : '')"
              @click="shareDialogOpen = true"
            >
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <path d="M16.8 3.2 3.2 8.7l6.1 2 2 6.1 5.5-13.6Z" />
                <path d="M16.8 3.2 9.3 10.7" />
              </svg>
              <span v-if="currentNotePublished" class="sync-btn-dot share-live" aria-hidden="true" />
            </button>

            <button
              v-if="props.sync && selectedPath"
              type="button"
              class="toolbar-icon history-btn"
              :aria-label="historyShortcut ? `版本历史（${historyShortcut}）` : '版本历史'"
              :title="historyShortcut ? `查看云端版本历史（${historyShortcut}）` : '查看云端版本历史'"
              @click="versionHistoryOpen = true"
            >
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <path d="M4.2 10a5.8 5.8 0 1 0 1.7-4.1L4 7.8" />
                <path d="M4 4.5v3.3h3.3" />
                <path d="M10 6.8v3.5l2.4 1.5" />
              </svg>
            </button>

            <button
              v-if="props.sync"
              type="button"
              class="toolbar-icon sync-btn"
              :class="`is-${syncButtonState.tone}`"
              :disabled="syncButtonState.tone === 'spinning'"
              :aria-busy="syncButtonState.tone === 'spinning' || undefined"
              :aria-label="syncButtonState.ariaLabel"
              :title="syncButtonState.title"
              @click="triggerSync"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M4.25 12a7.75 7.75 0 0 1 14.1-4.45" />
                <path d="M18.35 3.8v3.75h-3.75" />
                <path d="M19.75 12a7.75 7.75 0 0 1-14.1 4.45" />
                <path d="M5.65 20.2v-3.75h3.75" />
              </svg>
              <span
                v-if="syncButtonState.tone === 'danger' || syncButtonState.tone === 'warn'"
                class="sync-btn-dot"
                aria-hidden="true"
              />
            </button>

            <button
              type="button"
              class="command-btn"
              aria-haspopup="dialog"
              :aria-expanded="paletteOpen"
              :aria-label="paletteShortcut ? `命令面板（${paletteShortcut}）` : '命令面板'"
              :title="paletteShortcut ? `命令面板（${paletteShortcut}）` : '命令面板'"
              @click.stop="paletteOpen = true"
            >
              <svg class="command-btn-ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.6"/><path d="m15.6 15.6 4 4"/></svg>
              命令 <kbd v-if="paletteShortcut">{{ paletteShortcut }}</kbd>
            </button>

            <button
              v-if="selectedPath"
              type="button"
              class="toolbar-icon outline-toggle"
              :aria-pressed="outlineOpen"
              :title="(outlineOpen ? '隐藏右边栏' : '显示右边栏') + (outlineShortcut ? `（${outlineShortcut}）` : '')"
              :aria-label="outlineOpen ? '隐藏右边栏' : '显示右边栏'"
              @click="toggleRightSidebar"
            >
              <svg v-if="outlineOpen" viewBox="0 0 20 20" aria-hidden="true">
                <rect class="panel-fill" x="12" y="4.2" width="4.8" height="11.6" rx="1.4" />
                <rect x="2.6" y="3.6" width="14.8" height="12.8" rx="2.4" />
                <path d="M11.8 3.8v12.4" />
                <path d="m5.8 7.8 2.4 2.2-2.4 2.2" />
              </svg>
              <svg v-else viewBox="0 0 20 20" aria-hidden="true">
                <rect x="2.6" y="3.6" width="14.8" height="12.8" rx="2.4" />
                <path d="M13.4 3.8v12.4" />
                <path d="m9.6 7.8-2.4 2.2 2.4 2.2" />
              </svg>
            </button>
          </div>
        </header>

        <p v-if="externalNotice" class="external-banner" role="status">
          <span>{{ externalNotice }}</span>
          <button v-if="dirty" type="button" class="ghost compact" @click="reloadExternal">加载磁盘版本</button>
        </p>

        <div v-if="selectedPath && editorUnavailable" class="editor-empty" role="status">
          <span class="empty-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24">
              <path d="M6 3.5h8l4 4v13H6z" />
              <path d="M14 3.8v4h3.8" />
              <path d="M9 13h6" />
            </svg>
          </span>
          <p>当前笔记类型没有可用编辑器。</p>
          <p class="book-small">启用提供该类型的扩展后即可打开；文件内容不受影响。</p>
        </div>

        <div v-else-if="selectedPath" ref="editorMountEl" class="editor-body" @contextmenu="onEditorContextMenu"></div>

        <div v-else class="editor-empty">
          <span class="empty-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24">
              <path d="M12 6.4C9.9 5.2 7.3 4.8 4.6 5.2v13c2.7-.4 5.3 0 7.4 1.2 2.1-1.2 4.7-1.6 7.4-1.2v-13c-2.7-.4-5.3 0-7.4 1.2Z" />
              <path d="M12 6.4v13" />
            </svg>
          </span>
          <p class="eyebrow">V5NOTES · VAULT</p>
          <h2>从左侧打开一篇笔记</h2>
          <p class="empty-lede">打开后为只读预览；点「编辑」开始写作，切回预览前会先保存。</p>
          <div class="empty-actions">
            <template v-if="creatableKinds.length > 1">
              <button
                v-for="kind in creatableKinds"
                :key="kind.id"
                type="button"
                class="primary"
                @click="createNoteOfKind(kind.id)"
              >{{ kind.newLabel }}</button>
            </template>
            <button v-else type="button" class="primary" @click="createNoteRoot">新建笔记</button>
            <button type="button" class="secondary" @click="openCreateDir(null)">新建目录</button>
          </div>
          <p class="empty-shortcuts">
            <template v-if="saveShortcutParts.length">
              <kbd v-for="(part, idx) in saveShortcutParts" :key="`save-${idx}`">{{ part }}</kbd> 保存
            </template>
            <template v-if="saveShortcutParts.length && newShortcutParts.length">
              <span>·</span>
            </template>
            <template v-if="newShortcutParts.length">
              <kbd v-for="(part, idx) in newShortcutParts" :key="`new-${idx}`">{{ part }}</kbd> 新建
            </template>
            <button
              v-if="creatableKinds.length > 1 && newChooserShortcutParts.length"
              type="button"
              class="shortcut-choice"
              @click="openCreateMenu"
            >
              <kbd v-for="(part, idx) in newChooserShortcutParts" :key="`chooser-${idx}`">{{ part }}</kbd> 选择类型
            </button>
          </p>
        </div>

        <EditorModeDock
          v-if="selectedPath && !externalNotice"
          :mode="editorMode === 'preview' ? 'preview' : 'edit'"
          :source-mode="sourceMode"
          :dirty="dirty"
          :busy="busy"
          @edit="enterEdit"
          @save="saveCurrent"
          @done="leaveEdit"
        />

        <Transition name="workspace-toast">
          <div v-if="toast" class="workspace-toast" role="status" aria-live="polite">
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m4.5 10.5 3.4 3.4 7.6-7.6" /></svg>
            <span>{{ toast }}</span>
          </div>
        </Transition>

        <EditorPalette
          :open="paletteOpen"
          :commands="commands"
          :context="commandContext"
          :editor-theme="editorThemePreference"
          :resolved-theme="editorTheme"
          @close="paletteOpen = false"
          @run="runEditorCommand"
          @theme="setEditorThemePreference"
        />
      </div>

      <aside
        v-show="!!selectedPath || outlineTab === 'ai'"
        class="outline-sidebar"
        :class="{ collapsed: !outlineOpen }"
        :aria-hidden="!outlineOpen"
        :inert="!outlineOpen"
        aria-label="大纲、查找与 AI 助手"
      >
        <div
          class="outline-resize"
          role="separator"
          aria-label="调整右侧栏宽度"
          aria-orientation="vertical"
          :aria-valuemin="OUTLINE_MIN_WIDTH"
          :aria-valuemax="outlineMaxWidth"
          :aria-valuenow="outlineWidth"
          tabindex="0"
          @pointerdown="resizeOutlineStart"
          @keydown="keyboardResizeOutline"
        />
        <header class="outline-header">
          <div class="outline-tabs" role="tablist" aria-label="侧栏视图">
            <button
              type="button"
              role="tab"
              :aria-selected="outlineTab === 'outline'"
              @click="setOutlineTab('outline')"
            >
              <svg class="outline-tab-ic" viewBox="0 0 20 20" aria-hidden="true">
                <path d="M4 5.5h12M4 10h9M7.5 14.5h8.5" />
              </svg>
              <span>大纲</span>
            </button>
            <button
              type="button"
              role="tab"
              :aria-selected="outlineTab === 'find'"
              @click="setOutlineTab('find')"
            >
              <svg class="outline-tab-ic" viewBox="0 0 20 20" aria-hidden="true">
                <circle cx="9" cy="9" r="5.2" />
                <path d="m13 13 3.4 3.4" />
              </svg>
              <span>查找</span>
            </button>
            <button
              type="button"
              role="tab"
              :aria-selected="outlineTab === 'ai'"
              :title="aiShortcut ? `AI 助手（${aiShortcut}）` : 'AI 助手'"
              @click="setOutlineTab('ai')"
            >
              <svg class="outline-tab-ic" viewBox="0 0 20 20" aria-hidden="true">
                <path d="M10 2.8 11.7 7.6 16.5 9.3 11.7 11 10 15.8 8.3 11 3.5 9.3 8.3 7.6Z" />
                <path d="M15.4 3.2v2.4M14.2 4.4h2.4" />
              </svg>
              <span>AI 助手</span>
              <span
                v-if="pendingMcpApprovals.length"
                style="display:inline-block;width:6px;height:6px;border-radius:50%;background:var(--danger,#dc2626);margin-left:2px;vertical-align:middle"
                :title="`${pendingMcpApprovals.length} 条待审批 MCP 请求`"
              />
            </button>
          </div>
        </header>

        <div class="outline-body">
          <nav v-show="outlineTab === 'outline'" class="outline-list" aria-label="大纲">
            <button
              v-for="entry in outlineEntries"
              :key="`${entry.start}-${entry.text}`"
              type="button"
              :style="{ paddingLeft: `${(entry.depth - 1) * 12 + 8}px` }"
              @click="focusOutline(entry.start)"
            >{{ entry.text }}</button>
            <p v-if="!outlineEntries.length" class="outline-empty">暂无标题</p>
          </nav>

          <div v-show="outlineTab === 'find'" class="find-panel" role="tabpanel" aria-label="查找">
            <div class="find-fields">
              <button
                type="button"
                class="find-expand"
                :aria-expanded="replaceExpanded"
                :aria-label="replaceExpanded ? '收起替换' : '展开替换'"
                :title="replaceExpanded ? '收起替换' : '展开替换'"
                @click="replaceExpanded = !replaceExpanded"
              >
                <svg viewBox="0 0 20 20" aria-hidden="true">
                  <path
                    :d="replaceExpanded ? 'm5.5 7.5 4.5 4.5 4.5-4.5' : 'm7.5 5.5 4.5 4.5-4.5 4.5'"
                  />
                </svg>
              </button>
              <div class="find-field-stack">
                <div class="find-query-row">
                  <input
                    ref="findInput"
                    v-model="findQuery"
                    class="find-query"
                    type="search"
                    placeholder="查找"
                    aria-label="查找"
                    @keydown.enter.prevent="findStep($event.shiftKey ? -1 : 1)"
                    @keydown.esc.stop="findQuery = ''; runFind(true)"
                  />
                  <div class="find-options">
                    <button
                      type="button"
                      class="find-toggle"
                      :class="{ 'is-on': caseSensitive }"
                      :aria-pressed="caseSensitive"
                      title="区分大小写"
                      aria-label="区分大小写"
                      @click="caseSensitive = !caseSensitive"
                    >Aa</button>
                    <button
                      type="button"
                      class="find-toggle"
                      :class="{ 'is-on': wholeWord }"
                      :aria-pressed="wholeWord"
                      title="全词匹配"
                      aria-label="全词匹配"
                      @click="wholeWord = !wholeWord"
                    >ab</button>
                    <button
                      type="button"
                      class="find-toggle"
                      :class="{ 'is-on': useRegexp }"
                      :aria-pressed="useRegexp"
                      title="正则表达式"
                      aria-label="正则表达式"
                      @click="useRegexp = !useRegexp"
                    >.*</button>
                    <button type="button" class="find-step" title="上一个" aria-label="上一个" @click="findStep(-1)">
                      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5.5 12 4.5-4.5 4.5 4.5" /></svg>
                    </button>
                    <button type="button" class="find-step" title="下一个" aria-label="下一个" @click="findStep(1)">
                      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5.5 8 4.5 4.5L14.5 8" /></svg>
                    </button>
                  </div>
                </div>
                <div v-if="replaceExpanded" class="find-replace-row">
                  <input
                    v-model="replacement"
                    class="find-replace"
                    type="text"
                    placeholder="替换为"
                    aria-label="替换为"
                    :disabled="editorMode === 'preview'"
                  />
                  <button type="button" class="find-replace-action" :disabled="!canReplace" @click="replaceOne">
                    替换
                  </button>
                  <button type="button" class="find-replace-action" :disabled="!canReplace" @click="replaceEvery">
                    全部替换
                  </button>
                </div>
              </div>
            </div>
            <p class="find-status">{{ findStatus }}</p>
            <ul v-if="findHits.length" class="find-hits" aria-label="匹配结果">
              <li v-for="(hit, index) in findHits" :key="`${hit.from}-${hit.to}`">
                <button
                  type="button"
                  :class="{ current: index === findCurrent }"
                  :aria-current="index === findCurrent ? 'true' : undefined"
                  @click="selectFindHit(index)"
                >
                  <span class="find-index">{{ hit.index }}</span>
                  <span class="find-line">{{ hit.before }}<mark>{{ hit.match }}</mark>{{ hit.after }}</span>
                </button>
              </li>
            </ul>
          </div>

          <div v-show="outlineTab === 'ai'" style="height:100%;min-height:0" role="tabpanel" aria-label="AI 助手">
            <AiAssistantPanel
              ref="aiPanelRef"
              :vault-id="vault.config.localVaultId || vault.rootPath"
              :active-note-path="selectedPath"
              :active-note-content="content"
              :vault-notes="vaultNotePaths"
              :read-note-text="readVaultNoteText"
              :pending-approvals="pendingMcpApprovals"
              @open-settings="emit('open-ai-settings')"
              @insert-into-note="handleAiInsertIntoNote"
              @apply-selection="handleAiApplySelection"
              @create-note-file="handleAiCreateNoteFile"
              @approval-handled="handleMcpApprovalDone"
            />
          </div>
        </div>
      </aside>
    </section>

    <NameDialog
      :open="!!nameDialog"
      :title="
        nameDialog?.mode === 'note'
          ? (creatableKinds.find(k => k.id === (nameDialog?.docKind ?? MARKDOWN_KIND))?.newLabel
              ?? docKindById(nameDialog.docKind ?? MARKDOWN_KIND)?.newLabel
              ?? '新建笔记')
          : nameDialog?.mode === 'dir'
            ? '新建目录'
            : '重命名'
      "
      :label="nameDialog?.mode === 'dir' ? '目录名' : '名称'"
      :initial-value="
        nameDialog?.mode === 'rename' && nameDialog.target
          ? displayNameOfIn(creatableKinds, nameDialog.target.name)
          : nameDialog?.mode === 'note'
            ? '未命名'
            : '新建文件夹'
      "
      :busy="busy"
      :error="nameDialog?.error"
      :submit-label="nameDialog?.mode === 'rename' ? '重命名' : '创建'"
      @cancel="nameDialog = null"
      @submit="submitName"
    />

    <MoveDialog
      :open="!!moveDialog"
      :title="moveDialog?.node.kind === 'dir' ? '移动目录' : '移动笔记'"
      :subject="
        moveDialog
          ? moveDialog.node.kind === 'dir'
            ? moveDialog.node.name
            : displayNameOfIn(creatableKinds, moveDialog.node.name)
          : ''
      "
      :targets="moveTargets"
      :initial-path="moveDialog ? parentDirOf(moveDialog.node.path) : ''"
      :busy="!!moveDialog?.submitting"
      :error="moveDialog?.error"
      @cancel="moveDialog = null"
      @submit="submitMove"
    />

    <VaultFilePickerDialog
      :open="!!vaultFilePicker"
      :title="vaultFilePicker?.title || '选择库内文件'"
      :files="vaultFilePicker?.files || []"
      :empty-message="vaultFilePicker?.emptyMessage"
      @cancel="closeVaultFilePicker(null)"
      @select="closeVaultFilePicker($event)"
    />

    <ConfirmDialog
      :open="!!confirmDialog"
      :title="confirmDialog?.title || ''"
      :message="confirmDialog?.message || ''"
      :danger="confirmDialog?.mode === 'delete' || confirmDialog?.mode === 'empty-trash'"
      :confirm-label="
        confirmDialog?.mode === 'close-dirty'
          ? '保存并切换'
          : confirmDialog?.mode === 'external-reload'
            ? '加载磁盘版本'
            : '确认'
      "
      :busy="busy"
      @cancel="confirmDialog = null; pendingClose = false"
      @confirm="confirmAction"
    />

    <AttachmentPickerDialog
      ref="attachmentPickerRef"
      :is-open="attachmentOpen"
      :kind="attachmentKind"
      :busy="attachmentBusy"
      :attachments="attachmentList"
      :referenced="referencedAttachments"
      @cancel="closeAttachmentDialog"
      @insert="onAttachmentInsert"
      @remove="onAttachmentRemove"
      @import-files="onAttachmentImportFiles"
      @load-url="onAttachmentLoadUrl"
      @refresh="refreshAttachments"
    />

    <NoteShareDialog
      v-if="props.account && props.publish && selectedPath"
      :open="shareDialogOpen"
      :root-path="props.vault.rootPath"
      :vault-name="props.vault.name"
      :cloud-vault-id="resolvedCloudVaultId"
      :note-path="selectedPath"
      :note-title="noteTitle"
      :note-content="content"
      :account="props.account"
      :publish="props.publish"
      :in-site="currentNoteInSite"
      @close="shareDialogOpen = false"
      @open-login="shareDialogOpen = false; emit('open-login')"
      @open-site-settings="shareDialogOpen = false; emit('open-site-settings')"
      @open-share-manager="shareDialogOpen = false; emit('open-share-manager')"
    />

    <NoteVersionHistoryDialog
      v-if="props.sync && selectedPath"
      :open="versionHistoryOpen"
      :engine="props.sync.currentEngine()"
      :logged-in="Boolean(props.sync.loggedIn.value)"
      :cloud-vault-id="resolvedCloudVaultId"
      :note-path="selectedPath"
      :note-title="noteTitle"
      :current-content="content"
      @close="versionHistoryOpen = false"
      @restore="handleRestoreVersion"
      @open-settings="versionHistoryOpen = false; emit('settings')"
    />

    <EditorContextMenu
      :open="editorContextMenu.open"
      :x="editorContextMenu.x"
      :y="editorContextMenu.y"
      :editable="editorMode !== 'preview'"
      @action="handleEditorContextMenuAction"
      @close="closeEditorContextMenu"
    />
  </div>
</template>
