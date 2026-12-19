
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type { Editor } from '@v5md/view'
import { t } from '../i18n'
import { createApi, type Note, type NoteRevision, type NoteTrashItem, type TreeNode } from '../service/api'
import { ConflictError } from '../service/request'
import { Draft } from '../models/draft'
import { findTreeNode, listDirectories, readNoteGroup, readNoteSort, type NoteGroupMode, type NoteSortMode } from '../models/sidebarBrowse'
import { OFFICIAL_SERVER, normalizeServer, readServerSettings, writeServerSettings } from '../models/serverSettings'
import {
  clearSocialCallbackUrl,
  clearSocialOAuthIntent,
  isSocialCodeConsumed,
  mapSocialLoginErrorKey,
  markSocialCodeConsumed,
  peekSocialOAuthIntent,
  readSocialCallbackParams,
  setSocialOAuthIntent,
} from '../models/socialAuth'
import { resolveDirty, type DirtyChoice } from './useDirtyNavigation'
import { openExternalUrl } from '../utils/openExternal'
import { setDirtyCheck, watchClose } from '../utils/window'
import { useProfile } from './useProfile'
import { useAppUpdate } from './useAppUpdate'
import { useGithubStar } from './useGithubStar'
import { usePushMessages } from './usePushMessages'

/** 同一 webview 生命周期内只消费一次 getCurrent()，避免 remount 重放旧 deep link。 */
let deepLinkColdStartApplied = false

export function useWorkspace() {
type DialogState =
  | { kind: 'name'; entity: 'note' | 'directory'; action: 'create' | 'rename'; title: string; parentId?: string; directory?: TreeNode }
  | { kind: 'move'; title: string; noteId: string; noteName: string; currentDirId: string }
  | { kind: 'confirm'; title: string; message: string; confirmLabel: string; danger: boolean; action: () => Promise<void> }

const clientId = import.meta.env.VITE_CLIENT_ID || 'd9df3c0228c05e5c61db46348bcadf6e'
const storedServerSettings = readServerSettings()
const server = ref(storedServerSettings.server)
/** true 表示使用代码里的官方地址；页面上只显示"官方服务器"，不渲染 URL。 */
const useOfficialServer = ref(storedServerSettings.official)
const username = ref(localStorage.getItem('v5notes-username') || '')
const password = ref('')
const token = ref(localStorage.getItem('v5notes-token') || '')
const refreshToken = ref(localStorage.getItem('v5notes-refresh-token') || '')
const sessionExpired = ref(false)
const busy = ref(false)
const error = ref('')
const authMode = ref<'login' | 'register'>('login')
const registerEnabled = ref(false)
const socialLoginEnabled = ref(false)
const enteringAfterRegister = ref(false)
const email = ref('')
const emailCode = ref('')
const codeBusy = ref(false)
const codeWait = ref(0)
const trialExpired = ref(false)
let codeTimer: number | undefined
let unlistenDeepLink: (() => void) | undefined
const query = ref('')
const searching = ref(false)
let searchTimer: number | undefined
const defaultDirectoryVisible = ref(localStorage.getItem('v5notes-default-directory-visible') !== 'false')
const directoryVisible = ref(defaultDirectoryVisible.value)
const defaultTreeExpanded = ref(localStorage.getItem('v5notes-default-tree-expanded') !== 'false')
const focusMode = ref(false)
const editorMode = ref<'preview' | 'edit'>('preview')
const sourceMode = ref(false)
const defaultOutlineVisible = ref(localStorage.getItem('v5notes-default-outline-visible') !== 'false')
const outlineVisible = ref(defaultOutlineVisible.value)
const toolbarVisible = ref(localStorage.getItem('v5notes-toolbar-visible') !== 'false')
const sidebarSearchVisible = ref(false)
const workspaceMenuOpen = ref(false)
const storedNoteGroup = localStorage.getItem('v5notes-note-group')
const noteGroup = ref<NoteGroupMode>(readNoteGroup(storedNoteGroup))
if (storedNoteGroup !== noteGroup.value) localStorage.setItem('v5notes-note-group', noteGroup.value)
const noteSort = ref<NoteSortMode>(readNoteSort(localStorage.getItem('v5notes-note-sort')))
const settingsDialogOpen = ref(false)
const activeActionMenu = ref<'note' | 'view' | null>(null)
const sidebarWidth = ref(Number(localStorage.getItem('v5notes-sidebar-width')) || 286)
const resizingSidebar = ref(false)
const selectedDir = ref(localStorage.getItem('v5notes-last-dir') || '0')
const selectedId = ref('')
const total = ref(0)
const directories = ref<TreeNode[]>([])
const notes = ref<Note[]>([])
const draft = reactive(new Draft())
const editorInstance = shallowRef<Editor | null>(null)
const promptVisible = ref(false)
const historyOpen = ref(false)
const restoreTarget = ref<NoteRevision | null>(null)
const trashOpen = ref(false)
const trashRows = ref<NoteTrashItem[]>([])
const trashTotal = ref(0)
const trashPage = ref(1)
const notice = ref('')
const conflict = ref<null | { message: string; contentHash?: string; updateTime?: string; action: 'save' | 'restore'; revisionId?: string }>(null)
const dialog = ref<DialogState | null>(null)
const dialogValue = ref('')
const dialogError = ref('')
const dialogBusy = ref(false)
let answer: ((choice: DirtyChoice) => void) | undefined
let loadSequence = 0
let unwatchClose: (() => void) | undefined
let unlistenTrayExit: (() => void) | undefined

let stopPushMessages = async (): Promise<void> => {}

const api = createApi(
  () => ({ server: server.value, clientId, token: token.value, refreshToken: refreshToken.value }),
  () => {
    sessionExpired.value = true
    refreshToken.value = ''
    localStorage.removeItem('v5notes-token')
    localStorage.removeItem('v5notes-refresh-token')
    void stopPushMessages()
  },
  fetch,
  (accessToken: string, newRefreshToken: string) => {
    token.value = accessToken
    refreshToken.value = newRefreshToken
    localStorage.setItem('v5notes-token', accessToken)
    localStorage.setItem('v5notes-refresh-token', newRefreshToken)
  },
)

const {
  currentUser, profileDialogOpen, profileBusy, avatarBusy, profileError,
  profileAvatarUrl, profileForm, accountQuota, cloudPlanKind, cloudStorageLabel,
  cloudStoragePercent, cloudExpireLabel, socialBindings, socialBusy, profileThirdPartyEnabled,
  bindableProviders, refreshProfile, refreshSocialBindings, openProfile, closeProfile,
  uploadProfileAvatar, removeProfileAvatar, saveProfile, startBindSocial, unbindSocial,
  completeBindSocial,
} = useProfile(api)

const {
  messages,
  panelOpen: messagePanelOpen,
  unreadCount: messageUnreadCount,
  start: startPushMessages,
  stop: stopPushMessagesImpl,
  markRead: markMessageRead,
  markAllRead: markAllMessagesRead,
} = usePushMessages({
  getConnection: () => ({ server: server.value, clientId, token: token.value }),
  getUserId: () => currentUser.value?.userId || '',
  loadBox: () => api.messageBox(),
  closeRemote: () => api.closeMessage(),
})
stopPushMessages = stopPushMessagesImpl
const content = computed({
  get: () => draft.note?.content ?? '',
  set: (value: string) => {
    if (editorMode.value === 'preview') {
      void commitPreviewChange(value)
      return
    }
    draft.edit(value)
  },
})

function report(cause: unknown): void {
  error.value = cause instanceof Error ? cause.message : t('common.requestFailed')
}

function resizeSidebarStart(event: PointerEvent): void {
  if (window.innerWidth <= 700) return
  resizingSidebar.value = true
  const move = (moveEvent: PointerEvent) => {
    if (!resizingSidebar.value) return
    sidebarWidth.value = Math.max(220, Math.min(480, moveEvent.clientX))
  }
  const stop = () => {
    resizingSidebar.value = false
    localStorage.setItem('v5notes-sidebar-width', String(sidebarWidth.value))
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', stop)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', stop, { once: true })
  event.preventDefault()
}

function toggleSidebar(): void {
  if (focusMode.value) {
    focusMode.value = false
    directoryVisible.value = true
    return
  }
  directoryVisible.value = !directoryVisible.value
}

function openSettings(): void {
  settingsDialogOpen.value = true
}

function setDefaultOutlineVisible(visible: boolean): void {
  defaultOutlineVisible.value = visible
  outlineVisible.value = visible
  localStorage.setItem('v5notes-default-outline-visible', String(visible))
}

function setDefaultDirectoryVisible(visible: boolean): void {
  defaultDirectoryVisible.value = visible
  directoryVisible.value = visible
  localStorage.setItem('v5notes-default-directory-visible', String(visible))
}

function setDefaultTreeExpanded(expanded: boolean): void {
  defaultTreeExpanded.value = expanded
  localStorage.setItem('v5notes-default-tree-expanded', String(expanded))
}

/**
 * 保存「服务器」设置。未登录时立即生效；已登录且地址变化时，
 * 旧 token 在新服务器上一定无效，所以确认后退出登录重新来。
 */
function saveServerSettings(address: string, official: boolean): void {
  let normalized: string
  try {
    normalized = official ? OFFICIAL_SERVER : normalizeServer(address)
  } catch {
    return
  }
  const changed = normalized !== server.value || official !== useOfficialServer.value
  const apply = (): void => {
    server.value = normalized
    useOfficialServer.value = official
    writeServerSettings({ server: normalized, official })
  }
  if (!changed || !token.value) {
    apply()
    return
  }
  settingsDialogOpen.value = false
  requestDelete(
    t('dialogs.changeServer'),
    t('dialogs.changeServerMessage'),
    t('dialogs.changeServerConfirm'),
    async () => {
      apply()
      await stopPushMessages()
      token.value = ''
      refreshToken.value = ''
      password.value = ''
      sessionExpired.value = false
      currentUser.value = null
      localStorage.removeItem('v5notes-token')
      localStorage.removeItem('v5notes-refresh-token')
      localStorage.removeItem('v5notes-last-note')
      localStorage.removeItem('v5notes-last-dir')
      selectedId.value = ''
      editorInstance.value = null
      selectedDir.value = '0'
      draft.clear()
      notes.value = []
      directories.value = []
      trashOpen.value = false
      trashRows.value = []
      notice.value = ''
      error.value = ''
      directoryVisible.value = defaultDirectoryVisible.value
      focusMode.value = false
    },
    false,
  )
}

function setNoteGroup(mode: NoteGroupMode): void {
  noteGroup.value = mode
  localStorage.setItem('v5notes-note-group', mode)
}

function setNoteSort(mode: NoteSortMode): void {
  noteSort.value = mode
  localStorage.setItem('v5notes-note-sort', mode)
}

function syncActionMenu(name: 'note' | 'view', event: Event): void {
  const opened = (event.currentTarget as HTMLDetailsElement).open
  activeActionMenu.value = opened ? name : activeActionMenu.value === name ? null : activeActionMenu.value
  document.querySelectorAll<HTMLDetailsElement>('.action-menu').forEach((menu) => {
    if (menu !== event.currentTarget) menu.open = false
  })
}

function closePopovers(event: PointerEvent | KeyboardEvent | FocusEvent): void {
  if (event instanceof KeyboardEvent && event.key !== 'Escape') return
  const target = event.target as Element | null
  const all = Array.from(document.querySelectorAll<HTMLDetailsElement>('.workspace-menu, .action-menu, .tree-menu, .profile-menu, .message-menu'))
  const focusedPopover = event instanceof KeyboardEvent ? null : target?.closest('details.workspace-menu, details.action-menu, details.tree-menu, details.profile-menu, details.message-menu')
  for (const menu of all) {
    if (menu !== focusedPopover) menu.open = false
  }
  const actionMenu = focusedPopover?.getAttribute('data-action-menu')
  activeActionMenu.value = actionMenu === 'note' || actionMenu === 'view' ? actionMenu : null
}

function openNameDialog(entity: 'note' | 'directory', action: 'create' | 'rename', initialValue = '', parentId = '0', directory?: TreeNode): void {
  dialogValue.value = initialValue
  dialogError.value = ''
  dialog.value = {
    kind: 'name', entity, action,
    title: t(action === 'create'
      ? (entity === 'note' ? 'dialogs.createNote' : 'dialogs.createDirectory')
      : (entity === 'note' ? 'dialogs.renameNote' : 'dialogs.renameDirectory')),
    parentId, directory,
  }
}

function closeDialog(): void {
  if (dialogBusy.value) return
  dialog.value = null
  dialogError.value = ''
}

function requestDelete(title: string, message: string, confirmLabel: string, action: () => Promise<void>, danger = true): void {
  dialogError.value = ''
  dialog.value = { kind: 'confirm', title, message, confirmLabel, danger, action }
}

async function submitNameDialog(): Promise<void> {
  const current = dialog.value
  if (!current || current.kind !== 'name' || dialogBusy.value) return
  const name = dialogValue.value.trim()
  if (!name) {
    dialogError.value = t('common.nameRequired')
    return
  }
  if (name.length > 100) {
    dialogError.value = t('common.nameTooLong')
    return
  }

  dialogBusy.value = true
  dialogError.value = ''
  try {
    if (current.entity === 'note') {
      if (current.action === 'create') {
        const dirId = current.parentId || '0'
        const id = await api.create({ name, dirId, content: '' })
        dialog.value = null
        try { await refreshDirectories() } catch (cause) { report(cause) }
        await openNote(id, true, 'edit')
      } else if (draft.note) {
        if (draft.dirty) {
          const saved = await persistDraft()
          if (!saved) {
            if (conflict.value) dialog.value = null
            else throw new Error(t('dialogs.saveContentFirst'))
            return
          }
        }
        if (name === draft.note.name) {
          dialog.value = null
          return
        }
        const renamed = { ...draft.note, name }
        const saved = await api.update(renamed)
        draft.note = { ...renamed, contentHash: saved.contentHash || renamed.contentHash }
        dialog.value = null
        try { await refreshDirectories() } catch (cause) { report(cause) }
      }
    } else if (current.action === 'create') {
      await api.addDirectory(name, current.parentId || '0')
      dialog.value = null
      try { await refreshDirectories() } catch (cause) { report(cause) }
    } else if (current.directory) {
      if (name === current.directory.label) {
        dialog.value = null
        return
      }
      await api.renameDirectory(current.directory.id, name, current.directory.pid)
      dialog.value = null
      try { await refreshDirectories() } catch (cause) { report(cause) }
    }
  } catch (cause) {
    if (showConflict(cause, 'save')) dialog.value = null
    else if (dialog.value?.kind === 'name') dialogError.value = cause instanceof Error ? cause.message : t('common.operationFailed')
    else report(cause)
  } finally {
    dialogBusy.value = false
  }
}

const moveDirectoryOptions = computed(() => listDirectories(directories.value))

function openMoveNote(id: string): void {
  const node = findTreeNode(directories.value, id)
  if (!node || node.type !== 2) return
  dialogError.value = ''
  dialogValue.value = node.pid || '0'
  dialog.value = {
    kind: 'move',
    title: t('dialogs.moveNote'),
    noteId: node.id,
    noteName: node.label,
    currentDirId: node.pid || '0',
  }
}

/** 将笔记移到目标目录；`0` 表示根目录（目录外）。 */
async function moveNoteTo(noteId: string, targetDirId: string): Promise<void> {
  const normalizedTarget = targetDirId || '0'
  let note: Note
  if (draft.note?.id === noteId) {
    if (draft.dirty) {
      const saved = await persistDraft()
      if (!saved) {
        if (conflict.value) return
        throw new Error(t('dialogs.saveBeforeMove'))
      }
    }
    if (!draft.note) return
    if ((draft.note.dirId || '0') === normalizedTarget) return
    note = { ...draft.note, dirId: normalizedTarget }
  } else {
    note = await api.read(noteId)
    if ((note.dirId || '0') === normalizedTarget) return
    note = { ...note, dirId: normalizedTarget }
  }
  // 仅改目录，正文未变；skipHistory 避免无谓占历史配额
  const saved = await api.update(note, false, true)
  if (draft.note?.id === noteId) {
    draft.note = {
      ...draft.note,
      dirId: normalizedTarget,
      contentHash: saved.contentHash || draft.note.contentHash,
    }
    selectedDir.value = normalizedTarget
    localStorage.setItem('v5notes-last-dir', normalizedTarget)
  }
  try { await refreshDirectories() } catch (cause) { report(cause) }
}

async function submitMoveDialog(): Promise<void> {
  const current = dialog.value
  if (!current || current.kind !== 'move' || dialogBusy.value) return
  const targetDirId = dialogValue.value || '0'
  if (targetDirId === (current.currentDirId || '0')) {
    dialog.value = null
    return
  }
  dialogBusy.value = true
  dialogError.value = ''
  try {
    await moveNoteTo(current.noteId, targetDirId)
    dialog.value = null
  } catch (cause) {
    if (showConflict(cause, 'save')) dialog.value = null
    else if (dialog.value?.kind === 'move') dialogError.value = cause instanceof Error ? cause.message : t('common.operationFailed')
    else report(cause)
  } finally {
    dialogBusy.value = false
  }
}

async function dropNoteOnDirectory(noteId: string, targetDirId: string): Promise<void> {
  try {
    await moveNoteTo(noteId, targetDirId)
  } catch (cause) {
    if (!showConflict(cause, 'save')) report(cause)
  }
}

async function confirmDialog(): Promise<void> {
  const current = dialog.value
  if (!current || current.kind !== 'confirm') return
  dialog.value = null
  try { await current.action() } catch (cause) {
    dialog.value = current
    dialogError.value = cause instanceof Error ? cause.message : t('common.operationFailed')
  }
}

function collectDirectoryIds(node: TreeNode): Set<string> {
  const ids = new Set([node.id])
  for (const child of node.children || []) {
    for (const id of collectDirectoryIds(child)) ids.add(id)
  }
  return ids
}

function applyEditorMode(instance = editorInstance.value): void {
  if (!instance) return
  const editing = editorMode.value === 'edit'
  if (!editing) sourceMode.value = false
  const source = editing && sourceMode.value
  instance.setSourceMode(source)
  instance.setToolbarVisible(editing && !source && toolbarVisible.value)
  // The workspace has its own outline sidebar. Keep the editor's built-in
  // outline disabled independently of that sidebar's visibility.
  instance.setOutlineVisible(false)
  instance.setEditable(editing)
}

function toggleSourceMode(): void {
  if (editorMode.value !== 'edit') return
  sourceMode.value = !sourceMode.value
  applyEditorMode()
  editorInstance.value?.focus()
}

/** View preference, persisted per machine: the formatting toolbar can be hidden. */
function toggleToolbar(): void {
  toolbarVisible.value = !toolbarVisible.value
  localStorage.setItem('v5notes-toolbar-visible', String(toolbarVisible.value))
  applyEditorMode()
  if (toolbarVisible.value) editorInstance.value?.focus()
}

function editorReady(instance: Editor): void {
  editorInstance.value = instance
  applyEditorMode(instance)
}

watch(editorMode, () => applyEditorMode(), { flush: 'post' })

function chooseDirectory(id: string): void {
  trashOpen.value = false
  selectedDir.value = id
  localStorage.setItem('v5notes-last-dir', id)
}

async function applyAuthSuccess(
  result: { access_token: string; refresh_token?: string },
  accountLabel: string,
  options: { clearLastSelection: boolean } = { clearLastSelection: false },
): Promise<void> {
  if (options.clearLastSelection) {
    localStorage.removeItem('v5notes-last-note')
    localStorage.removeItem('v5notes-last-dir')
    selectedDir.value = '0'
  }
  token.value = result.access_token
  refreshToken.value = result.refresh_token || ''
  password.value = ''
  sessionExpired.value = false
  writeServerSettings({ server: server.value, official: useOfficialServer.value })
  if (accountLabel) {
    username.value = accountLabel
    localStorage.setItem('v5notes-username', accountLabel)
  }
  localStorage.setItem('v5notes-token', result.access_token)
  if (result.refresh_token) localStorage.setItem('v5notes-refresh-token', result.refresh_token)
  else localStorage.removeItem('v5notes-refresh-token')
  await Promise.all([refreshDirectories(), refreshNotes(), refreshProfile(), refreshQuota()])
  const profileName = currentUser.value?.userName || currentUser.value?.nickName
  if (profileName) {
    username.value = profileName
    localStorage.setItem('v5notes-username', profileName)
  }
  await startPushMessages()
  const lastNoteId = localStorage.getItem('v5notes-last-note')
  if (lastNoteId) await openNote(lastNoteId, true)
}

function reportSocial(cause: unknown): void {
  const raw = cause instanceof Error ? cause.message : ''
  const key = mapSocialLoginErrorKey(raw)
  error.value = key ? t(key) : (raw || t('login.socialFailed'))
}

async function login(): Promise<void> {
  error.value = ''
  busy.value = true
  try {
    const parsed = new URL(server.value)
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error(t('login.protocol'))
    const sameAccount = localStorage.getItem('v5notes-server')?.replace(/\/+$/, '') === server.value.replace(/\/+$/, '')
      && localStorage.getItem('v5notes-username') === username.value
    if (!sameAccount && draft.note) {
      requestDelete(t('dialogs.switchAccount'), t('dialogs.switchAccountMessage'), t('dialogs.switchAccountConfirm'), async () => {
        selectedId.value = ''
        draft.clear()
        localStorage.removeItem('v5notes-last-note')
        localStorage.removeItem('v5notes-last-dir')
        selectedDir.value = '0'
        await login()
      })
      return
    }
    await api.ping()
    const result = await api.login(username.value, password.value)
    await applyAuthSuccess(result, username.value, { clearLastSelection: !sameAccount })
  } catch (cause) { report(cause) } finally { busy.value = false }
}

/** 登录页发起第三方授权：拉 authorizeUrl 后跳转（Tauri 走系统浏览器）。 */
async function startSocialLogin(source: string): Promise<void> {
  error.value = ''
  if (!socialLoginEnabled.value) {
    error.value = t('login.socialOff')
    return
  }
  busy.value = true
  try {
    const parsed = new URL(server.value)
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error(t('login.protocol'))
    await api.ping()
    const authUrl = await api.socialAuthUrl(source, 'client')
    if (!authUrl || typeof authUrl !== 'string') throw new Error(t('login.socialFailed'))
    setSocialOAuthIntent('login', source)
    await openExternalUrl(authUrl)
    if (!isTauri()) busy.value = false
  } catch (cause) {
    reportSocial(cause)
    busy.value = false
  }
}

/** OAuth 回调：已登录且 intent=bind 则加绑，否则换票登录。 */
async function handleSocialCallback(source: string, socialCode: string, socialState: string): Promise<void> {
  // getCurrent / 刷新会重放同一 deep link；code+state 一次性，已消费则静默跳过
  if (isSocialCodeConsumed(socialCode, socialState)) {
    clearSocialCallbackUrl()
    return
  }
  markSocialCodeConsumed(socialCode, socialState)
  const intent = peekSocialOAuthIntent()
  if (token.value && intent === 'bind') {
    busy.value = true
    try {
      await completeBindSocial(source, socialCode, socialState)
      clearSocialOAuthIntent()
    } catch (cause) {
      const raw = cause instanceof Error ? cause.message : ''
      const key = mapSocialLoginErrorKey(raw)
      profileError.value = key ? t(key) : (raw || t('login.socialFailed'))
    } finally {
      busy.value = false
      clearSocialCallbackUrl()
    }
    return
  }
  await completeSocialLogin(source, socialCode, socialState)
}

/** OAuth 回调页：用 code/state 换票并进入 workspace。 */
async function completeSocialLogin(source: string, socialCode: string, socialState: string): Promise<void> {
  error.value = ''
  busy.value = true
  authMode.value = 'login'
  try {
    await api.ping()
    const previousUser = localStorage.getItem('v5notes-username') || ''
    const result = await api.loginSocial({ source, socialCode, socialState })
    await applyAuthSuccess(result, previousUser, { clearLastSelection: false })
    const nextUser = currentUser.value?.userName || ''
    if (previousUser && nextUser && previousUser !== nextUser) {
      localStorage.removeItem('v5notes-last-note')
      localStorage.removeItem('v5notes-last-dir')
      selectedDir.value = '0'
      selectedId.value = ''
      draft.clear()
    }
    clearSocialOAuthIntent()
  } catch (cause) {
    reportSocial(cause)
  } finally {
    busy.value = false
    clearSocialCallbackUrl()
  }
}

function requestUnbindSocial(binding: { id: string; source: string; userName?: string }): void {
  const label = binding.userName || binding.source
  requestDelete(
    t('profile.socialUnbind'),
    t('profile.socialUnbindMessage', { name: label }),
    t('profile.socialUnbindConfirm'),
    async () => {
      await unbindSocial(binding.id)
    },
  )
}

async function loadRegisterEnabled(): Promise<void> {
  try {
    registerEnabled.value = await api.registerEnabled()
  } catch {
    registerEnabled.value = false
  }
}

async function loadSocialLoginEnabled(): Promise<void> {
  try {
    socialLoginEnabled.value = await api.thirdPartyLoginEnabled()
  } catch {
    socialLoginEnabled.value = false
  }
}

async function loadAuthOptions(): Promise<void> {
  await Promise.all([loadRegisterEnabled(), loadSocialLoginEnabled()])
}

async function refreshQuota(): Promise<void> {
  try {
    const quota = await api.quota()
    trialExpired.value = Boolean(quota?.limited && quota.expired)
  } catch {
    trialExpired.value = false
  }
}

function showRegister(): void {
  error.value = ''
  enteringAfterRegister.value = false
  // 登录框已填邮箱时带入注册表单
  if (!email.value && username.value.includes('@')) email.value = username.value
  authMode.value = 'register'
}

function showLogin(): void {
  error.value = ''
  enteringAfterRegister.value = false
  authMode.value = 'login'
}

async function sendRegisterCode(): Promise<void> {
  error.value = ''
  codeBusy.value = true
  try {
    await api.sendRegisterCode(email.value.trim())
    // 与后端 CAPTCHA_EXPIRATION（2 分钟）及邮件发送限流一致
    codeWait.value = 120
    if (codeTimer !== undefined) window.clearInterval(codeTimer)
    codeTimer = window.setInterval(() => {
      codeWait.value -= 1
      if (codeWait.value <= 0 && codeTimer !== undefined) {
        window.clearInterval(codeTimer)
        codeTimer = undefined
      }
    }, 1000)
  } catch (cause) {
    report(cause)
  } finally {
    codeBusy.value = false
  }
}

async function registerAccount(): Promise<void> {
  error.value = ''
  busy.value = true
  enteringAfterRegister.value = false
  try {
    const parsed = new URL(server.value)
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error(t('login.protocol'))
    await api.ping()
    const accountEmail = email.value.trim()
    await api.register({
      password: password.value,
      email: accountEmail,
      emailCode: emailCode.value.trim(),
    })
    // 注册成功后以邮箱作为登录名自动进入
    username.value = accountEmail
    emailCode.value = ''
    enteringAfterRegister.value = true
    authMode.value = 'login'
  } catch (cause) {
    report(cause)
    busy.value = false
    enteringAfterRegister.value = false
    return
  }
  // 保持 busy，交给 login 收尾，避免注册成功后闪回空闲态
  try {
    await login()
  } finally {
    enteringAfterRegister.value = false
  }
}

async function restoreSession(): Promise<void> {
  if (!token.value) return
  try {
    await Promise.all([refreshDirectories(), refreshNotes(), refreshProfile(), refreshQuota()])
    await startPushMessages()
    const lastNoteId = localStorage.getItem('v5notes-last-note')
    if (lastNoteId) await openNote(lastNoteId, true)
  } catch (cause) { report(cause) }
}

async function refreshDirectories(): Promise<void> {
  directories.value = await api.tree()
}

async function refreshNotes(): Promise<void> {
  if (!searching.value || !query.value.trim()) {
    notes.value = []
    total.value = 0
    return
  }
  notes.value = await api.search(query.value.trim())
  total.value = notes.value.length
}

function choose(): Promise<DirtyChoice> {
  promptVisible.value = true
  return new Promise(resolve => { answer = resolve })
}

function respond(choice: DirtyChoice): void {
  promptVisible.value = false
  answer?.(choice)
  answer = undefined
}

async function mayLeave(): Promise<boolean> {
  try {
    const allowed = await resolveDirty(draft, choose, note => api.update(note))
    if (!allowed && !promptVisible.value && !conflict.value) error.value = t('dialogs.unsavedRetry')
    return allowed
  } catch (cause) {
    if (showConflict(cause, 'save')) return false
    error.value = t('dialogs.unsavedRetry')
    return false
  }
}

async function openNote(id: string, skipGuard = false, initialMode: 'preview' | 'edit' = 'preview'): Promise<void> {
  if (id === selectedId.value) {
    trashOpen.value = false
    if (initialMode === 'edit') editorMode.value = 'edit'
    else await finishEditing()
    if (window.innerWidth <= 700) directoryVisible.value = false
    return
  }
  if (!skipGuard && !(await mayLeave())) return
  const current = ++loadSequence
  error.value = ''
  try {
    const note = await api.read(id)
    if (current !== loadSequence) return
    trashOpen.value = false
    editorInstance.value = null
    draft.load(note)
    sourceMode.value = false
    selectedId.value = note.id
    selectedDir.value = note.dirId
    localStorage.setItem('v5notes-last-dir', note.dirId)
    localStorage.setItem('v5notes-last-note', note.id)
    editorMode.value = initialMode
    if (window.innerWidth <= 700) directoryVisible.value = false
  } catch (cause) {
    if (current === loadSequence) {
      if (localStorage.getItem('v5notes-last-note') === id) localStorage.removeItem('v5notes-last-note')
      report(cause)
    }
  }
}

function showConflict(cause: unknown, action: 'save' | 'restore', revisionId?: string): boolean {
  if (!(cause instanceof ConflictError)) return false
  conflict.value = { message: cause.message, contentHash: cause.contentHash, updateTime: cause.updateTime, action, revisionId }
  return true
}

async function commitPreviewChange(value: string): Promise<void> {
  try {
    await draft.commit(value, note => api.update(note, false, true))
  } catch (cause) {
    if (!showConflict(cause, 'save')) report(cause)
    return
  }
  if (draft.dirty) return
  try { await refreshDirectories() } catch (cause) { report(cause) }
}

async function persistDraft(force = false): Promise<boolean> {
  try {
    await draft.save(note => api.update(note, force))
    return !draft.dirty
  } catch (cause) {
    if (!force && showConflict(cause, 'save')) return false
    report(cause)
    return false
  }
}

async function save(): Promise<void> {
  if (await persistDraft()) {
    try { await refreshDirectories() } catch (cause) { report(cause) }
  }
}

async function finishEditing(): Promise<boolean> {
  if (draft.dirty) {
    if (!(await persistDraft())) return false
    try { await refreshDirectories() } catch (cause) { report(cause) }
  }
  editorMode.value = 'preview'
  return true
}

async function openHistory(): Promise<void> {
  if (draft.dirty && !(await persistDraft())) return
  historyOpen.value = true
}

async function reloadSelectedNote(): Promise<void> {
  const id = selectedId.value
  if (!id) return
  const mode = editorMode.value
  const note = await api.read(id)
  draft.load(note)
  editorMode.value = mode
}

async function reloadAfterConflict(): Promise<void> {
  if (draft.dirty) {
    const choice = await choose()
    if (choice === 'cancel') return
    if (choice === 'save' && !(await persistDraft())) return
  }
  conflict.value = null
  historyOpen.value = false
  restoreTarget.value = null
  try { await reloadSelectedNote() } catch (cause) { report(cause) }
}

async function overwriteConflict(): Promise<void> {
  const current = conflict.value
  if (!current || !draft.note) return
  try {
    if (current.action === 'restore' && current.revisionId) {
      const restored = await api.restoreRevision(draft.note.id, current.revisionId, draft.note.contentHash ?? '', true)
      draft.load({ ...draft.note, content: restored.content, contentHash: restored.contentHash, updateTime: restored.updateTime })
      historyOpen.value = false
      restoreTarget.value = null
    } else if (!(await persistDraft(true))) {
      return
    }
    conflict.value = null
  } catch (cause) {
    if (showConflict(cause, current.action, current.revisionId)) return
    report(cause)
  }
}

function clearSearchTimer(): void {
  if (searchTimer !== undefined) {
    window.clearTimeout(searchTimer)
    searchTimer = undefined
  }
}

function exitSearch(): void {
  clearSearchTimer()
  query.value = ''
  searching.value = false
  notes.value = []
  total.value = 0
}

function scheduleSearch(): void {
  const q = query.value.trim()
  if (!q) {
    clearSearchTimer()
    searching.value = false
    notes.value = []
    total.value = 0
    return
  }
  searching.value = true
  clearSearchTimer()
  searchTimer = window.setTimeout(() => {
    searchTimer = undefined
    void refreshNotes().catch(report)
  }, 250)
}

async function runSearch(): Promise<void> {
  clearSearchTimer()
  const q = query.value.trim()
  searching.value = Boolean(q)
  if (!q) {
    notes.value = []
    total.value = 0
    return
  }
  try { await refreshNotes() } catch (cause) { report(cause) }
}

async function newNote(): Promise<void> {
  if (!(await mayLeave())) return
  openNameDialog('note', 'create', '', selectedDir.value === '1' ? '0' : selectedDir.value)
}

async function addNoteInDirectory(id: string): Promise<void> {
  if (!(await mayLeave())) return
  openNameDialog('note', 'create', '', id)
}

async function copyNoteContent(): Promise<void> {
  try {
    await navigator.clipboard.writeText(draft.note?.content || '')
  } catch {
    error.value = t('dialogs.clipboard')
  }
}

async function openTreeNoteActions(id: string, action: 'rename' | 'delete' | 'move' = 'rename'): Promise<void> {
  if (action === 'move') {
    openMoveNote(id)
    return
  }
  await openNote(id)
  if (selectedId.value !== id) return
  if (action === 'rename') renameNote()
  if (action === 'delete') deleteNote()
}

function deleteNote(): void {
  const note = draft.note
  if (!note) return
  requestDelete(t('dialogs.deleteNote'), t('dialogs.deleteNoteMessage', { name: note.name }), t('dialogs.moveToTrash'), async () => {
    if (!(await mayLeave())) return
    await api.remove(note.id)
    localStorage.removeItem('v5notes-last-note')
    selectedId.value = ''
    editorInstance.value = null
    draft.clear()
    try { await refreshDirectories(); await refreshNotes() } catch (cause) { report(cause) }
  }, false)
}

function renameNote(): void {
  if (!draft.note) return
  openNameDialog('note', 'rename', draft.note.name)
}

function addDirectory(pid = '0'): void {
  openNameDialog('directory', 'create', '', pid)
}

function editDirectory(dir: TreeNode): void {
  openNameDialog('directory', 'rename', dir.label, dir.pid, dir)
}

function deleteDirectory(dir: TreeNode): void {
  requestDelete(t('dialogs.deleteDirectory'), t('dialogs.deleteDirectoryMessage', { name: dir.label }), t('dialogs.moveToTrash'), async () => {
    if (!(await mayLeave())) return
    await api.removeDirectory(dir.id)
    const removedIds = collectDirectoryIds(dir)
    if (removedIds.has(selectedDir.value)) {
      selectedDir.value = '0'
      localStorage.setItem('v5notes-last-dir', '0')
    }
    if (draft.note && removedIds.has(draft.note.dirId)) {
      selectedId.value = ''
      editorInstance.value = null
      draft.clear()
      localStorage.removeItem('v5notes-last-note')
    }
    try { await Promise.all([refreshDirectories(), refreshNotes()]) } catch (cause) { report(cause) }
  }, false)
}

function nodeVisible(id: string, type: number, nodes: TreeNode[] = directories.value): boolean {
  for (const node of nodes) {
    if (node.type === type && node.id === id) return true
    if (node.children && nodeVisible(id, type, node.children)) return true
  }
  return false
}

function clearMissingSelection(): void {
  if (selectedDir.value !== '0' && !nodeVisible(selectedDir.value, 1)) {
    selectedDir.value = '0'
    localStorage.setItem('v5notes-last-dir', '0')
  }
  if (draft.note && !nodeVisible(draft.note.id, 2)) {
    selectedId.value = ''
    editorInstance.value = null
    draft.clear()
    localStorage.removeItem('v5notes-last-note')
  }
}

async function loadTrash(): Promise<void> {
  const page = await api.trash(trashPage.value)
  trashRows.value = page?.rows ?? []
  trashTotal.value = page?.total ?? 0
  if (!trashRows.value.length && trashPage.value > 1) {
    trashPage.value -= 1
    const previous = await api.trash(trashPage.value)
    trashRows.value = previous?.rows ?? []
    trashTotal.value = previous?.total ?? 0
  }
}

async function openTrash(): Promise<void> {
  if (!(await mayLeave())) return
  historyOpen.value = false
  restoreTarget.value = null
  notice.value = ''
  trashPage.value = 1
  trashOpen.value = true
  try { await loadTrash() } catch (cause) { report(cause) }
}

async function changeTrashPage(page: number): Promise<void> {
  trashPage.value = page
  try { await loadTrash() } catch (cause) { report(cause) }
}

function restoreTrashItem(item: NoteTrashItem): void {
  requestDelete(t('dialogs.restore'), t('dialogs.restoreMessage', { name: item.name }), t('dialogs.restore'), async () => {
    const restored = await api.restoreTrash(item.id)
    notice.value = restored.relocated ? t('dialogs.restoredToRoot') : ''
    trashOpen.value = false
    try {
      await refreshDirectories()
      if (restored.objectType === '1') await openNote(restored.objectId, true)
      else {
        selectedId.value = ''
        editorInstance.value = null
        draft.clear()
        localStorage.removeItem('v5notes-last-note')
        selectedDir.value = restored.objectId
        localStorage.setItem('v5notes-last-dir', restored.objectId)
      }
    } catch (cause) { report(cause) }
  }, false)
}

function purgeTrashItem(item: NoteTrashItem): void {
  requestDelete(t('dialogs.purge'), t('dialogs.purgeMessage', { name: item.name }), t('dialogs.purge'), async () => {
    await api.purgeTrash(item.id)
    try {
      await refreshDirectories()
      clearMissingSelection()
      await loadTrash()
    } catch (cause) { report(cause) }
  })
}

function emptyTrash(): void {
  requestDelete(t('dialogs.emptyTrash'), t('dialogs.emptyTrashMessage'), t('dialogs.emptyTrash'), async () => {
    const result = await api.emptyTrash()
    try {
      await refreshDirectories()
      clearMissingSelection()
      trashPage.value = 1
      await loadTrash()
    } catch (cause) { report(cause) }
    if (result?.failed) error.value = t('dialogs.purgeFailed', { count: result.failed })
  })
}

async function logout(): Promise<void> {
  if (!(await mayLeave())) return
  requestDelete(t('dialogs.logout'), t('dialogs.logoutMessage'), t('dialogs.logout'), async () => {
  await stopPushMessages()
  token.value = ''
  refreshToken.value = ''
  currentUser.value = null
  localStorage.removeItem('v5notes-token')
  localStorage.removeItem('v5notes-refresh-token')
  localStorage.removeItem('v5notes-last-note')
  localStorage.removeItem('v5notes-last-dir')
  selectedId.value = ''
  editorInstance.value = null
  selectedDir.value = '0'
  draft.clear()
  notes.value = []
  trashOpen.value = false
  trashRows.value = []
  notice.value = ''
  trialExpired.value = false
  authMode.value = 'login'
  void loadAuthOptions()
  directoryVisible.value = defaultDirectoryVisible.value
  focusMode.value = false
  })
}

function reauthenticate(): void {
  void stopPushMessages()
  localStorage.removeItem('v5notes-token')
  localStorage.removeItem('v5notes-refresh-token')
  token.value = ''
  refreshToken.value = ''
  sessionExpired.value = false
  trialExpired.value = false
  authMode.value = 'login'
  void loadAuthOptions()
}

function keydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    if (updateState.value.visible) return
    if (settingsDialogOpen.value) settingsDialogOpen.value = false
    else if (conflict.value) conflict.value = null
    else if (restoreTarget.value) restoreTarget.value = null
    else if (historyOpen.value) historyOpen.value = false
    else if (dialog.value && !dialogBusy.value) closeDialog()
    else if (promptVisible.value) respond('cancel')
  }
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
    event.preventDefault()
    void save()
  }
}

onMounted(async () => {
  document.addEventListener('pointerdown', closePopovers)
  document.addEventListener('focusin', closePopovers)
  document.addEventListener('keydown', closePopovers)
  setDirtyCheck(() => draft.dirty)
  window.addEventListener('keydown', keydown)
  unwatchClose = await watchClose(mayLeave)
  if ('__TAURI_INTERNALS__' in window) {
    unlistenTrayExit = await listen('app-exit-requested', async () => {
      if (await mayLeave()) await invoke('exit_app')
    })
  }
  // OAuth HTTP 回调由 v5notes-oauth-landing 唤起 v5notes://；本客户端不在浏览器 SPA 换票、也不做 handoff。
  // 仅桌面端通过 deep link（及 Tauri 内若落地到回调 URL）完成换票。
  if (isTauri()) {
    const socialCallback = readSocialCallbackParams()
    if (socialCallback) {
      await handleSocialCallback(socialCallback.source, socialCallback.code, socialCallback.state)
    }
    try {
      const { getCurrent, onOpenUrl } = await import('@tauri-apps/plugin-deep-link')
      const applyDeepLink = async (urls: string[]) => {
        for (const href of urls) {
          const params = readSocialCallbackParams(href)
          if (params) {
            await handleSocialCallback(params.source, params.code, params.state)
            break
          }
        }
      }
      // getCurrent 在每次 webview 刷新仍可能返回旧 deep link；只处理一次 cold-start，
      // 且 handleSocialCallback 内用 localStorage 去重，避免 Illegal state / 重复换票。
      if (!deepLinkColdStartApplied) {
        deepLinkColdStartApplied = true
        const coldStart = await getCurrent().catch(() => null)
        if (coldStart?.length) await applyDeepLink(coldStart)
      }
      unlistenDeepLink = await onOpenUrl((urls) => { void applyDeepLink(urls) })
    } catch {
      // 插件未安装或权限不足时忽略；HTTP 中转页负责唤起
    }
  }
  if (!token.value) await loadAuthOptions()
  await restoreSession()
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', closePopovers)
  document.removeEventListener('focusin', closePopovers)
  document.removeEventListener('keydown', closePopovers)
  window.removeEventListener('keydown', keydown)
  unwatchClose?.()
  unlistenTrayExit?.()
  unlistenDeepLink?.()
  if (codeTimer !== undefined) window.clearInterval(codeTimer)
  clearSearchTimer()
  if (answer) respond('cancel')
})


const {
  updateState, currentVersion, updateChecking, updateDownloading, offeredVersion, updateReadyVersion,
  autoUpdateEnabled, readyNoticeVisible, releaseNotesAvailable, setAutoUpdateEnabled,
  requestUpdateCheck, showInstalledNotes, downloadUpdate, installReadyUpdate, retryUpdate,
  dismissUpdateLater, dismissReadyNotice, closeUpdate, cancelUpdateDownload,
} = useAppUpdate({
  canReveal: () => !dialog.value && !promptVisible.value && !conflict.value && !profileDialogOpen.value && !historyOpen.value && !restoreTarget.value && !settingsDialogOpen.value,
  prepareToInstall: () => mayLeave(),
})

const {
  starVisible, ghAvailable: starGhAvailable, starBusy, starFailed,
  starInApp, openInBrowser: openStarInBrowser, promptLater: starPromptLater,
} = useGithubStar({
  canReveal: () => !!token.value && !dialog.value && !promptVisible.value && !conflict.value && !profileDialogOpen.value && !historyOpen.value && !restoreTarget.value && !settingsDialogOpen.value && !updateState.value.visible,
})

return { updateState, currentVersion, updateChecking, updateDownloading, offeredVersion, updateReadyVersion, autoUpdateEnabled, readyNoticeVisible, releaseNotesAvailable, setAutoUpdateEnabled, requestUpdateCheck, showInstalledNotes, downloadUpdate, installReadyUpdate, retryUpdate, dismissUpdateLater, dismissReadyNotice, closeUpdate, cancelUpdateDownload, starVisible, starGhAvailable, starBusy, starFailed, starInApp, openStarInBrowser, starPromptLater, clientId, server, useOfficialServer, saveServerSettings, username, password, email, emailCode, authMode, registerEnabled, socialLoginEnabled, enteringAfterRegister, codeBusy, codeWait, trialExpired, showRegister, showLogin, sendRegisterCode, registerAccount, startSocialLogin, token, refreshToken, sessionExpired, busy, error, query, searching, directoryVisible, defaultDirectoryVisible, defaultTreeExpanded, focusMode, editorMode, sourceMode, toggleSourceMode, toolbarVisible, toggleToolbar, outlineVisible, defaultOutlineVisible, sidebarSearchVisible, workspaceMenuOpen, noteGroup, noteSort, setNoteGroup, setNoteSort, settingsDialogOpen, activeActionMenu, sidebarWidth, resizingSidebar, selectedDir, selectedId, total, directories, notes, draft, editorInstance, promptVisible, dialog, dialogValue, dialogError, dialogBusy, answer, loadSequence, unwatchClose, unlistenTrayExit, api, content, report, resizeSidebarStart, toggleSidebar, openSettings, setDefaultDirectoryVisible, setDefaultTreeExpanded, setDefaultOutlineVisible, syncActionMenu, closePopovers, openNameDialog, closeDialog, requestDelete, submitNameDialog, submitMoveDialog, moveDirectoryOptions, openMoveNote, moveNoteTo, dropNoteOnDirectory, confirmDialog, collectDirectoryIds, applyEditorMode, editorReady, chooseDirectory, login, restoreSession, refreshDirectories, refreshNotes, choose, respond, mayLeave, openNote, save, finishEditing, openHistory, historyOpen, restoreTarget, conflict, reloadAfterConflict, overwriteConflict, scheduleSearch, runSearch, exitSearch, newNote, addNoteInDirectory, copyNoteContent, openTreeNoteActions, deleteNote, renameNote, addDirectory, editDirectory, deleteDirectory, logout, reauthenticate, keydown, trashOpen, trashRows, trashTotal, trashPage, notice, openTrash, changeTrashPage, restoreTrashItem, purgeTrashItem, emptyTrash, currentUser, profileDialogOpen, profileBusy, avatarBusy, profileError, profileAvatarUrl, profileForm, accountQuota, cloudPlanKind, cloudStorageLabel, cloudStoragePercent, cloudExpireLabel, socialBindings, socialBusy, profileThirdPartyEnabled, bindableProviders, refreshProfile, refreshSocialBindings, openProfile, closeProfile, uploadProfileAvatar, removeProfileAvatar, saveProfile, startBindSocial, requestUnbindSocial, messages, messagePanelOpen, messageUnreadCount, markMessageRead, markAllMessagesRead }
}
