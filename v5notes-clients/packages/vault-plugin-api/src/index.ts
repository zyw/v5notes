/**
 * @v5notes/vault-plugin-api — stable types for Vault Client plugins (Phase 6–7).
 * Host injects runtime; plugins must not bundle this package into main.js.
 */

export type PluginPermission =
  | 'vault:read'
  | 'vault:write'
  | 'ui:commands'
  | 'ui:ribbon'
  | 'ui:status'
  | 'ui:settings'
  | 'ui:views'
  | 'ui:theme'
  | 'editor:extend'
  | 'editor:provide'
  | 'network:safe'
  | 'clipboard'

/** Never granted to third parties. */
export type ForbiddenPermission =
  | 'network'
  | 'publish'
  | 'publish:*'
  | 'sync:control'
  | 'fs:arbitrary'
  | 'shell'

export type PluginKind = 'plugin' | 'theme'

/**
 * Where a plugin's own settings belong.
 *
 * - 'vault'  (default) follows the notes of the vault that is open: per-vault
 *   templates, last opened note, anything naming content that lives here.
 * - 'global' follows the app: one copy shared by every vault, e.g. how the
 *   plugin itself behaves or a user-configured endpoint.
 */
export type PluginDataScope = 'global' | 'vault'

export interface PluginManifest {
  id: string
  name: string
  kind?: PluginKind
  version: string
  minAppVersion?: string
  description?: string
  author?: string
  authorUrl?: string
  isDesktopOnly?: boolean
  permissions?: PluginPermission[]
  main?: string
  theme?: string
  themeMeta?: string
  /** Required when requesting `network:safe` (exact host or `*.example.com`). */
  networkAllowlist?: string[]
  /** Catalog / review tags; host rejects `publishing`. */
  tags?: string[]
}

export interface PluginCommand {
  id: string
  name: string
  callback: () => void | Promise<void>
}

export interface ThemeInfo {
  id: string
  name: string
  version?: string
  description?: string
  author?: string
  builtin: boolean
  source: 'builtin' | 'vault' | 'core'
}

export interface ThemeApi {
  list(): ThemeInfo[]
  getActive(): string
  setActive(id: string): Promise<void>
  getCssVariables(): Record<string, string>
}

export interface VaultAdapter {
  list(path: string): Promise<string[]>
  read(path: string): Promise<string>
  write(path: string, data: string): Promise<void>
  delete(path: string): Promise<void>
  rename(from: string, to: string): Promise<void>
  exists(path: string): Promise<boolean>
}

export interface WorkspaceApi {
  openNotice(message: string): void
  getActiveFile(): { path: string } | null
  openFile?(path: string): Promise<void>
}

export interface AppPluginsApi {
  getEnabledIds(): string[]
  isSafeMode(): boolean
}

/** Phase 7: host-proxied fetch under `network:safe`. */
export type SafeRequestMethod = 'GET' | 'HEAD' | 'POST'

export interface SafeRequestOptions {
  method?: SafeRequestMethod
  headers?: Record<string, string>
  /** POST body only; size-capped by host; must not be a silent full-vault dump. */
  body?: string
}

export interface SafeRequestResult {
  ok: boolean
  status: number
  headers: Record<string, string>
  /** Text body truncated to host max response size. */
  text: string
}

export interface NetworkSafeApi {
  request(url: string, options?: SafeRequestOptions): Promise<SafeRequestResult>
}

export interface App {
  vault: VaultAdapter
  workspace: WorkspaceApi
  theme: ThemeApi
  plugins: AppPluginsApi
  /** Present only when plugin was granted `network:safe`. */
  network?: NetworkSafeApi
}

export type Disposer = () => void

export interface RibbonIconSpec {
  id: string
  title: string
  /** Short label shown in host ribbon (emoji/text ok; host may map to SVG later). */
  icon: string
  callback: () => void | Promise<void>
}

export interface SettingTabSpec {
  id: string
  name: string
  /** Host mounts a container element; plugin fills it. */
  display: (containerEl: HTMLElement) => void | Promise<void>
}

export interface ViewSpec {
  type: string
  name: string
  /** Host mounts a leaf container; plugin fills it. */
  mount: (containerEl: HTMLElement) => void | Promise<void>
  unmount?: () => void
}

export interface EditorOutlineEntry {
  depth: number
  text: string
  start: number
}

export interface EditorFindOptions {
  caseSensitive?: boolean
  wholeWord?: boolean
  regexp?: boolean
}

export interface EditorFindResult {
  hit: { from: number; to: number; index: number; total: number } | null
  error: string | null
}

export interface VaultFilePickOptions {
  /** File extension filter including the dot, e.g. `.mind`. */
  extension?: string
  /** Dialog title shown to the user. */
  title?: string
  /** Message displayed when no matching files exist in the vault. */
  emptyMessage?: string
}

export interface EditorMountOptions {
  markdown: string
  editable: boolean
  placeholder?: string
  locale?: string
  theme?: string
  onChange: (markdown: string) => void
  onFindRequest?: () => void
  /** Store an image and return a URL usable inside the note's Markdown. */
  onUploadImage?: (file: File) => string | Promise<string>
  /** Handles the toolbar image button; return false to keep the system file picker. */
  onPickImage?: () => void | false
  /** Handles the toolbar video button; return false to fall back to the default insert command. */
  onPickVideo?: () => void | false
  /** Handles the toolbar audio button; return false to fall back to the default insert command. */
  onPickAudio?: () => void | false
  /** Resolve a vault-relative resource path to a displayable URL, or '' when missing. */
  resolveVaultAsset?: (relativePath: string) => Promise<string>
  /** Returns the active note's vault-relative path (evaluated live when switching notes). */
  getNotePath?: () => string | null
  /** Read a UTF-8 text file in the current vault by vault-relative path, or null if missing. */
  readVaultText?: (relativePath: string) => Promise<string | null>
  /** Open another note/document in the current vault by vault-relative path. */
  openVaultFile?: (relativePath: string) => Promise<void>
  /** List vault-relative file paths in the current vault, optionally filtered by extension. */
  listVaultFiles?: (extension?: string) => Promise<string[]>
  /** Prompt the user to select a file from the current vault, returning its relative path or null. */
  pickVaultFile?: (options?: VaultFilePickOptions) => Promise<string | null>
  onReady?: () => void
}

/** A stored image the host offers for insertion (vault attachment manager). */
export interface PickedImage {
  /** Alt text shown in the inserted Markdown link. */
  name: string
  /** Markdown URL text — relative (`attachments/x.png`) or absolute. */
  url: string
}

/** A stored video or audio asset the host offers for insertion. */
export interface PickedMedia {
  kind: 'video' | 'audio'
  /** Display title written into the block metadata. */
  name: string
  /** Vault-relative (`attachments/x.mp4`) or absolute media URL. */
  url: string
}

export interface EditorSelectionRange {
  from: number
  to: number
  text: string
}

/**
 * One mounted note editor. The host toggles preview/edit via `setEditable`
 * and must not remount, so undo history stays on this instance.
 */
export interface EditorSession {
  getMarkdown(): string
  setMarkdown(markdown: string): void
  setEditable(editable: boolean): void
  /** Optional: swap between the rendered view and the Markdown source. */
  setSourceMode?(enabled: boolean): void
  isSourceMode?(): boolean
  focus(): void
  focusAt(offset: number): void
  /** Optional: return the current non-empty selection range in Markdown offsets, or null. */
  getSelection?(): EditorSelectionRange | null
  /** Optional: replace a Markdown offset range [from, to) in place, preserving undo history. */
  replaceRange?(from: number, to: number, text: string): boolean
  /** Insert an image at the caret; hosts may offer this after a pick dialog. */
  insertImage(image: PickedImage): void
  /** Optional: insert a video or audio block at the caret. */
  insertMedia?(media: PickedMedia): void
  getOutline(): EditorOutlineEntry[]
  selectFindMatch(from: number, to: number): void
  replaceNextMatch(query: string, replacement: string, options?: EditorFindOptions): EditorFindResult
  replaceAllMatches(query: string, replacement: string, options?: EditorFindOptions): EditorFindResult
  /** Optional: switch the v5md theme without remounting the instance. */
  setTheme?(theme: string): void
  /** Optional: the rendered note body, for export snapshots. */
  getContentElement?(): HTMLElement | null
  /** Optional: resolve once visible images have loaded (or the wait times out). */
  waitForImages?(timeoutMs?: number): Promise<void>
  destroy(): void
}

/**
 * A document kind a plugin introduces, e.g. CSV tables. Core kinds (Markdown,
 * plain text) are already registered; a plugin may only define a new one.
 */
export interface DocKindDeclaration {
  /** Stable id, shared with `EditorProviderSpec.docKind`. Core ids are reserved. */
  id: string
  /** Row label in settings, e.g. `CSV 表格`. */
  label: string
  /** Create-action label, e.g. `新建 CSV 表格`. */
  newLabel: string
  /** Path suffix including the dot, e.g. `.csv`. Core suffixes are reserved. */
  extension: string
  /** Initial body for a freshly created file. `{title}` becomes the leaf name. */
  initialContent?: string
}

/**
 * Requires `editor:provide`. One active provider paints the note canvas per
 * document kind; different kinds get their own create-note entry.
 */
export interface EditorProviderSpec {
  id: string
  name: string
  /**
   * Document kind this provider owns. Providers sharing a kind compete for one
   * active slot. Defaults to `'markdown'` so existing plugins keep working.
   */
  docKind?: string
  /**
   * Declares the kind for plugin-defined kinds so the host can offer a create
   * entry for it. Rejected when it collides with a core kind or suffix.
   */
  docKindSpec?: DocKindDeclaration
  mount(container: HTMLElement, options: EditorMountOptions): EditorSession | Promise<EditorSession>
}

export interface MarkdownBlockToolbarItem {
  id?: string
  command: string
  label: string
  /** Trusted inline SVG markup for the editor toolbar button. */
  icon: string
  group?: string
  order?: number
}

export interface MarkdownBlockSlashItem {
  id?: string
  title: string
  command: string
  keywords?: string[]
  order?: number
}

export interface MarkdownBlockCommandContext {
  insertText(text: string): boolean
  replaceSelection(text: string): boolean
  focus(): void
  /** Vault-relative path of the active Markdown note, or null. */
  notePath: string | null
  listVaultFiles?(extension?: string): Promise<string[]>
  pickVaultFile?(options?: VaultFilePickOptions): Promise<string | null>
}

export interface MarkdownBlockCommand {
  run(ctx: MarkdownBlockCommandContext, ...args: unknown[]): unknown | Promise<unknown>
}

export interface MarkdownBlockContext {
  /** Raw fenced code block body without opening/closing fence lines. */
  source: string
  /** Normalized lowercase fence language (e.g. `mindmap`). */
  lang: string
  editable: boolean
  /** Active editor visual theme name (e.g. `paper`, `tokyo-night`). */
  theme: string
  /** Active note's vault-relative path, used to resolve relative references. */
  notePath: string | null
  /** Aborted when superseded by a newer render pass or unmount. */
  signal: AbortSignal
  /** Read a UTF-8 text file in the current vault, or null if missing. */
  readVaultFile(relativePath: string): Promise<string | null>
  /** Resolve a vault-relative attachment path to a displayable URL. */
  resolveVaultAsset(relativePath: string): Promise<string>
  /** Open a vault-relative file in the workspace. */
  openVaultFile(relativePath: string): Promise<void>
}

export interface MarkdownBlockHandle {
  /** Optional incremental update when source/theme/editable changes on a live slot. */
  update?(ctx: MarkdownBlockContext): void | Promise<void>
  /** Clean up observers, listeners, and canvas instances. */
  destroy(): void
}

/**
 * Requires `editor:extend`. Contributes a custom fenced-code block renderer
 * (plus optional toolbar/slash insert commands) to the Markdown editor.
 */
export interface MarkdownBlockSpec {
  /** Stable id within the plugin, e.g. `mindmap`. */
  id: string
  /** Fenced code language(s), e.g. `'mindmap'`. */
  lang: string | string[]
  toolbar?: MarkdownBlockToolbarItem[]
  slash?: MarkdownBlockSlashItem[]
  commands?: Record<string, MarkdownBlockCommand>
  mount(container: HTMLElement, ctx: MarkdownBlockContext): MarkdownBlockHandle | Promise<MarkdownBlockHandle>
}

export abstract class Plugin {
  readonly app: App
  readonly manifest: PluginManifest
  private readonly _disposers: Disposer[] = []
  private readonly _commands: PluginCommand[] = []
  private readonly _ribbons: RibbonIconSpec[] = []
  private readonly _settingTabs: SettingTabSpec[] = []
  private readonly _views: ViewSpec[] = []
  private readonly _editors: EditorProviderSpec[] = []
  private readonly _markdownBlocks: MarkdownBlockSpec[] = []

  constructor(app: App, manifest: PluginManifest) {
    this.app = app
    this.manifest = manifest
  }

  abstract onload(): void | Promise<void>

  onunload(): void {
    /* optional */
  }

  /** Optional: first enable on this machine (not every open, not per vault). */
  onUserEnable?(): void | Promise<void>

  register(disposer: Disposer): void {
    this._disposers.push(disposer)
  }

  addCommand(command: PluginCommand): void {
    this._commands.push(command)
  }

  /** Requires `ui:ribbon`. */
  addRibbonIcon(spec: RibbonIconSpec): void {
    this._ribbons.push(spec)
  }

  /** Requires `ui:settings`. */
  addSettingTab(spec: SettingTabSpec): void {
    this._settingTabs.push(spec)
  }

  /** Requires `ui:views`. */
  registerView(spec: ViewSpec): void {
    this._views.push(spec)
  }

  /** Requires `editor:provide`. Replaces the note canvas when the user selects this id. */
  registerEditorProvider(spec: EditorProviderSpec): void {
    this._editors.push(spec)
  }

  /** Requires `editor:extend`. Registers a custom Markdown fenced-code block renderer. */
  registerMarkdownBlock(spec: MarkdownBlockSpec): void {
    this._markdownBlocks.push(spec)
  }

  /** Host-only: registered commands before unload. */
  getRegisteredCommands(): readonly PluginCommand[] {
    return this._commands
  }

  /** Host-only. */
  getRegisteredRibbons(): readonly RibbonIconSpec[] {
    return this._ribbons
  }

  /** Host-only. */
  getRegisteredSettingTabs(): readonly SettingTabSpec[] {
    return this._settingTabs
  }

  /** Host-only. */
  getRegisteredViews(): readonly ViewSpec[] {
    return this._views
  }

  /** Host-only. */
  getRegisteredEditorProviders(): readonly EditorProviderSpec[] {
    return this._editors
  }

  /** Host-only. */
  getRegisteredMarkdownBlocks(): readonly MarkdownBlockSpec[] {
    return this._markdownBlocks
  }

  /** Host-only: run all disposers. */
  __disposeAll(): void {
    while (this._disposers.length) {
      try {
        this._disposers.pop()?.()
      } catch {
        /* ignore disposer errors */
      }
    }
  }

  /** Settings for the open vault. Null when nothing is saved or no vault is open. */
  async loadData<T = unknown>(_scope: PluginDataScope = 'vault'): Promise<T | null> {
    throw new Error('loadData is provided by the host')
  }

  /** Saved per vault by default; pass 'global' for app-wide settings. */
  async saveData(_data: unknown, _scope: PluginDataScope = 'vault'): Promise<void> {
    throw new Error('saveData is provided by the host')
  }
}
