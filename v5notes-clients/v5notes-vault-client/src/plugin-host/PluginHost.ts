import {
  Plugin,
  type EditorProviderSpec,
  type MarkdownBlockCommand,
  type MarkdownBlockSlashItem,
  type MarkdownBlockSpec,
  type MarkdownBlockToolbarItem,
  type PluginCommand,
  type PluginDataScope,
  type PluginManifest,
  type RibbonIconSpec,
  type SettingTabSpec,
  type ThemeApi,
  type VaultAdapter,
  type ViewSpec,
  type WorkspaceApi,
} from '@v5notes/vault-plugin-api'
import { attachDataMethods, createPluginApi } from './createPluginApi'
import { emptyCommunityPlugins, parseCommunityPlugins, type CommunityPluginsFile } from './communityPlugins'
import { DailyNotesPlugin, DAILY_NOTES_MANIFEST } from './core/dailyNotes'
import { V5MermaidPlugin, V5_MERMAID_ID, V5_MERMAID_MANIFEST } from './core/mermaidBlock'
import { PlainEditorPlugin, PLAIN_EDITOR_MANIFEST } from './core/plainEditor'
import { TemplatesPlugin, TEMPLATES_MANIFEST } from './core/templates'
import { V5EditorPlugin, V5_EDITOR_ID, V5_EDITOR_MANIFEST } from './core/v5Editor'
import { parseManifestJson, satisfiesMinAppVersion } from './manifest'
import { loadSafeMode, saveSafeMode } from './safeMode'
import {
  DOC_KINDS,
  MARKDOWN_KIND,
  docKindById,
  sortKinds,
  toCustomKind,
  type DocKindSpec,
} from '../vault/docKinds'

const APP_VERSION = '2.1.0'
export const ACTIVE_EDITOR_STORAGE_KEY = 'v5notes.vault.active-editor'
/** Per-kind active editor ids, `{ markdown: 'v5-editor', text: 'plain-text' }`. */
export const ACTIVE_EDITORS_STORAGE_KEY = 'v5notes.vault.active-editors'

export type PluginStatus = 'loaded' | 'failed' | 'disabled' | 'skipped-safe-mode'

export interface PluginRuntimeInfo {
  id: string
  name: string
  version: string
  core: boolean
  status: PluginStatus
  error?: string
  permissions: string[]
}

export interface HostCommand {
  pluginId: string
  id: string
  name: string
  run: () => void | Promise<void>
}

export interface HostRibbon {
  pluginId: string
  id: string
  title: string
  icon: string
  run: () => void | Promise<void>
}

export interface HostSettingTab {
  pluginId: string
  id: string
  name: string
  display: (containerEl: HTMLElement) => void | Promise<void>
}

export interface HostView {
  pluginId: string
  type: string
  name: string
  mount: (containerEl: HTMLElement) => void | Promise<void>
  unmount?: () => void
}

export interface HostEditorProvider {
  pluginId: string
  id: string
  name: string
  /** Document kind this provider owns; `markdown` for plugins that omit it. */
  docKind: string
  mount: EditorProviderSpec['mount']
}

export interface HostMarkdownBlock {
  pluginId: string
  id: string
  lang: string[]
  toolbar?: MarkdownBlockToolbarItem[]
  slash?: MarkdownBlockSlashItem[]
  commands?: Record<string, MarkdownBlockCommand>
  mount: MarkdownBlockSpec['mount']
}

/** One row per document kind with a loaded provider: the kind's active editor. */
export interface HostEditorKind {
  docKind: string
  /** Active provider for this kind. */
  active: HostEditorProvider
  /** Every loaded provider for this kind; `active` always belongs here. */
  providers: HostEditorProvider[]
}

export interface VaultPluginPackage {
  id: string
  manifest: PluginManifest
  /** Raw main.js source (CJS style for Function loader). */
  mainSource?: string
}

export interface PluginHostDeps {
  vault: VaultAdapter
  workspace: WorkspaceApi
  theme: ThemeApi
  readCommunityPlugins: () => Promise<CommunityPluginsFile>
  writeCommunityPlugins: (file: CommunityPluginsFile) => Promise<void>
  loadPluginData: (scope: PluginDataScope, pluginId: string) => Promise<unknown>
  savePluginData: (scope: PluginDataScope, pluginId: string, data: unknown) => Promise<void>
  listVaultPlugins: () => Promise<VaultPluginPackage[]>
  onNotice?: (message: string) => void
}

type CoreFactory = new (app: import('@v5notes/vault-plugin-api').App, manifest: PluginManifest) => Plugin

const CORE_REGISTRY: { manifest: PluginManifest; Factory: CoreFactory }[] = [
  { manifest: V5_EDITOR_MANIFEST, Factory: V5EditorPlugin },
  { manifest: V5_MERMAID_MANIFEST, Factory: V5MermaidPlugin },
  { manifest: PLAIN_EDITOR_MANIFEST, Factory: PlainEditorPlugin },
  { manifest: DAILY_NOTES_MANIFEST, Factory: DailyNotesPlugin },
  { manifest: TEMPLATES_MANIFEST, Factory: TemplatesPlugin },
]

const ALWAYS_ON_CORE = new Set<string>([V5_EDITOR_ID, V5_MERMAID_ID])

type ActiveEditorMap = Record<string, string>

function readActiveEditorMap(): ActiveEditorMap {
  try {
    const raw = localStorage.getItem(ACTIVE_EDITORS_STORAGE_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: ActiveEditorMap = {}
    for (const [kind, id] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof id === 'string' && id) out[kind] = id
    }
    return out
  } catch {
    return {}
  }
}

function storeActiveEditorMap(map: ActiveEditorMap) {
  try {
    localStorage.setItem(ACTIVE_EDITORS_STORAGE_KEY, JSON.stringify(map))
  } catch {
    /* private mode / non-browser tests */
  }
}

/** Pre-per-kind builds stored one id; keep it so the first run can migrate. */
export function readLegacyEditorId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_EDITOR_STORAGE_KEY)
  } catch {
    return null
  }
}

function clearLegacyEditorId() {
  try {
    localStorage.removeItem(ACTIVE_EDITOR_STORAGE_KEY)
  } catch {
    /* ignore */
  }
}

/** First loaded provider for a kind, preferring that kind's built-in provider. */
function defaultProviderFor(docKind: string, all: Iterable<HostEditorProvider>): HostEditorProvider | null {
  const spec = docKindById(docKind)
  let fallback: HostEditorProvider | null = null
  for (const editor of all) {
    if (editor.docKind !== docKind) continue
    if (spec && editor.id === spec.builtinProviderId) return editor
    fallback ??= editor
  }
  return fallback
}

/** Built-in kinds first (Markdown, then text), plugin kinds after by id. */
function kindOrder(docKind: string): number {
  const builtin = ['markdown', 'text']
  const index = builtin.indexOf(docKind)
  return index === -1 ? builtin.length : index
}

/** Stored pick when it is still loaded for this kind, else that kind's default. */
function resolveActive(docKind: string, all: Iterable<HostEditorProvider>): HostEditorProvider | null {
  const stored = readActiveEditorMap()[docKind]
  if (stored) {
    const match = [...all].find(editor => editor.id === stored && editor.docKind === docKind)
    if (match) return match
  }
  return defaultProviderFor(docKind, all)
}

function loadCjsPluginClass(source: string): typeof Plugin {
  const module = { exports: {} as { default?: typeof Plugin } & typeof Plugin }
  const exports = module.exports
  // Plugin is injected; sample main.js uses `extends Plugin` + module.exports = class
  const fn = new Function(
    'Plugin',
    'module',
    'exports',
    `${source}\n;return module.exports.default || module.exports;`,
  )
  const exported = fn(Plugin, module, exports)
  if (typeof exported !== 'function') {
    throw new Error('main.js 必须导出 Plugin 子类')
  }
  return exported as typeof Plugin
}

export interface PluginHost {
  start(): Promise<void>
  stop(): Promise<void>
  list(): PluginRuntimeInfo[]
  listCommands(): HostCommand[]
  listRibbons(): HostRibbon[]
  listSettingTabs(): HostSettingTab[]
  listViews(): HostView[]
  listEditorProviders(): HostEditorProvider[]
  listMarkdownBlocks(): HostMarkdownBlock[]
  /** Core kinds plus plugin-declared kinds that currently have a live editor. */
  listDocKinds(): DocKindSpec[]
  /** Plugin-declared kinds with the owning plugin id, for durable remembering. */
  listDeclaredKinds(): (DocKindSpec & { pluginId: string })[]
  /** One row per document kind that has a loaded provider, with its active editor. */
  listEditorKinds(): HostEditorKind[]
  getActiveEditor(docKind?: string): HostEditorProvider | null
  getActiveEditorId(docKind?: string): string | null
  setActiveEditor(id: string): void
  setSafeMode(enabled: boolean): Promise<void>
  isSafeMode(): boolean
  getEnabledIds(): string[]
  setEnabled(pluginId: string, enabled: boolean): Promise<void>
  /** Stop one plugin and drop what it registered; used before its files go away. */
  unload(pluginId: string): Promise<void>
  enableCoreDefaults(): Promise<void>
  installSampleHelloWorld(source: { manifestJson: string; mainJs: string }): Promise<void>
}

export function createPluginHost(deps: PluginHostDeps): PluginHost {
  let safeMode = loadSafeMode()
  let community = emptyCommunityPlugins()
  const instances = new Map<string, Plugin>()
  const infos = new Map<string, PluginRuntimeInfo>()
  const commands = new Map<string, HostCommand>()
  const ribbons = new Map<string, HostRibbon>()
  const settingTabs = new Map<string, HostSettingTab>()
  const views = new Map<string, HostView>()
  const editors = new Map<string, HostEditorProvider>()
  const markdownBlocks = new Map<string, HostMarkdownBlock>()
  /** Document kinds introduced by plugins, keyed by plugin id. */
  const customKinds = new Map<string, DocKindSpec>()

  function clearSurfaceFor(pluginId: string) {
    for (const key of [...commands.keys()]) {
      if (key.startsWith(`${pluginId}:`)) commands.delete(key)
    }
    for (const key of [...ribbons.keys()]) {
      if (key.startsWith(`${pluginId}:`)) ribbons.delete(key)
    }
    for (const key of [...settingTabs.keys()]) {
      if (key.startsWith(`${pluginId}:`)) settingTabs.delete(key)
    }
    for (const key of [...views.keys()]) {
      if (key.startsWith(`${pluginId}:`)) views.delete(key)
    }
    for (const [key, editor] of [...editors.entries()]) {
      if (editor.pluginId === pluginId) editors.delete(key)
    }
    for (const [key, block] of [...markdownBlocks.entries()]) {
      if (block.pluginId === pluginId) markdownBlocks.delete(key)
    }
    customKinds.delete(pluginId)
  }

  async function unloadOne(id: string) {
    const inst = instances.get(id)
    if (!inst) return
    try {
      inst.onunload()
    } catch {
      /* ignore */
    }
    for (const view of inst.getRegisteredViews()) {
      try {
        view.unmount?.()
      } catch {
        /* ignore */
      }
    }
    inst.__disposeAll()
    instances.delete(id)
    clearSurfaceFor(id)
  }

  async function unloadAll() {
    for (const id of [...instances.keys()]) {
      await unloadOne(id)
    }
  }

  function hooks() {
    return {
      vault: deps.vault,
      workspace: deps.workspace,
      theme: deps.theme,
      getEnabledIds: () => [...community.enabled],
      isSafeMode: () => safeMode,
      loadData: deps.loadPluginData,
      saveData: deps.savePluginData,
      registerCommand: (pluginId: string, command: PluginCommand) => {
        const namespaced = `${pluginId}:${command.id}`
        commands.set(namespaced, {
          pluginId,
          id: command.id,
          name: command.name,
          run: command.callback,
        })
      },
      registerRibbon: (pluginId: string, spec: RibbonIconSpec) => {
        ribbons.set(`${pluginId}:${spec.id}`, {
          pluginId,
          id: spec.id,
          title: spec.title,
          icon: spec.icon,
          run: spec.callback,
        })
      },
      registerSettingTab: (pluginId: string, spec: SettingTabSpec) => {
        settingTabs.set(`${pluginId}:${spec.id}`, {
          pluginId,
          id: spec.id,
          name: spec.name,
          display: spec.display,
        })
      },
      registerView: (pluginId: string, spec: ViewSpec) => {
        views.set(`${pluginId}:${spec.type}`, {
          pluginId,
          type: spec.type,
          name: spec.name,
          mount: spec.mount,
          unmount: spec.unmount,
        })
      },
      registerEditorProvider: (pluginId: string, spec: EditorProviderSpec) => {
        // A provider owns exactly one document kind; plugins that omit it are Markdown.
        const docKind = spec.docKind ?? MARKDOWN_KIND
        // A plugin may only introduce a new kind; collisions with core kinds or
        // suffixes are refused so `.md`/`.txt` files never change hands.
        if (spec.docKindSpec) {
          const result = toCustomKind(spec.docKindSpec)
          if ('error' in result) throw new Error(result.error)
          if (result.kind.id !== docKind) {
            throw new Error(`文档类型声明 ${result.kind.id} 与 docKind ${docKind} 不一致`)
          }
          for (const [ownerId, existing] of customKinds.entries()) {
            if (ownerId === pluginId) continue
            if (existing.id === result.kind.id || existing.extension.toLowerCase() === result.kind.extension.toLowerCase()) {
              throw new Error(`文档类型 ${result.kind.id}（${result.kind.extension}）已被插件 ${ownerId} 占用`)
            }
          }
          customKinds.set(pluginId, result.kind)
        }
        editors.set(spec.id, {
          pluginId,
          id: spec.id,
          name: spec.name,
          docKind,
          mount: spec.mount,
        })
      },
      registerMarkdownBlock: (pluginId: string, spec: MarkdownBlockSpec) => {
        const id = spec.id?.trim()
        if (!id) throw new Error('Markdown 块扩展缺少 id')
        const langs = (Array.isArray(spec.lang) ? spec.lang : [spec.lang])
          .map((item) => String(item || '').trim().toLowerCase())
          .filter(Boolean)
        if (!langs.length) throw new Error(`Markdown 块扩展 ${id} 至少需要声明一个 lang`)
        markdownBlocks.set(`${pluginId}:${id}`, {
          pluginId,
          id,
          lang: langs,
          toolbar: spec.toolbar,
          slash: spec.slash,
          commands: spec.commands,
          mount: spec.mount,
        })
      },
    }
  }

  async function loadInstance(
    manifest: PluginManifest,
    Factory: typeof Plugin | (new (app: import('@v5notes/vault-plugin-api').App, m: PluginManifest) => Plugin),
    core: boolean,
  ) {
    const frozenPermissions = manifest.permissions ? Object.freeze([...manifest.permissions]) : undefined
    const frozenManifest: PluginManifest = Object.freeze({
      ...manifest,
      permissions: frozenPermissions as PluginManifest['permissions'],
      networkAllowlist: manifest.networkAllowlist ? Object.freeze([...manifest.networkAllowlist]) as string[] : undefined,
      tags: manifest.tags ? Object.freeze([...manifest.tags]) as string[] : undefined,
    })
    const app = createPluginApi(hooks(), frozenManifest)
    const instance = new (Factory as new (
      app: import('@v5notes/vault-plugin-api').App,
      m: PluginManifest,
    ) => Plugin)(app, frozenManifest)
    attachDataMethods(instance, hooks(), frozenManifest.id, frozenPermissions)

    const seen = community.userEnableSeen?.[manifest.id]
    if (!seen && typeof instance.onUserEnable === 'function') {
      await instance.onUserEnable()
      community = {
        ...community,
        userEnableSeen: { ...(community.userEnableSeen || {}), [manifest.id]: true },
      }
      await deps.writeCommunityPlugins(community)
    }

    await instance.onload()
    instances.set(manifest.id, instance)
    infos.set(manifest.id, {
      id: manifest.id,
      name: manifest.name,
      version: manifest.version,
      core,
      status: 'loaded',
      permissions: [...(manifest.permissions || [])],
    })
  }

  async function loadCore() {
    for (const { manifest, Factory } of CORE_REGISTRY) {
      const alwaysOn = ALWAYS_ON_CORE.has(manifest.id)
      if (!alwaysOn && !community.enabled.includes(manifest.id)) {
        infos.set(manifest.id, {
          id: manifest.id,
          name: manifest.name,
          version: manifest.version,
          core: true,
          status: 'disabled',
          permissions: [...(manifest.permissions || [])],
        })
        continue
      }
      if (safeMode) {
        // Safe Mode still allows core plugins.
      }
      try {
        await loadInstance(manifest, Factory, true)
      } catch (error) {
        infos.set(manifest.id, {
          id: manifest.id,
          name: manifest.name,
          version: manifest.version,
          core: true,
          status: 'failed',
          error: error instanceof Error ? error.message : String(error),
          permissions: [...(manifest.permissions || [])],
        })
        deps.onNotice?.(`核心插件 ${manifest.id} 加载失败`)
      }
    }
  }

  async function loadVaultPlugins() {
    const packages = await deps.listVaultPlugins()
    for (const pkg of packages.sort((a, b) => a.id.localeCompare(b.id))) {
      const { manifest } = pkg
      if (manifest.kind === 'theme') continue
      if (CORE_REGISTRY.some((c) => c.manifest.id === manifest.id)) continue

      if (safeMode) {
        infos.set(manifest.id, {
          id: manifest.id,
          name: manifest.name,
          version: manifest.version,
          core: false,
          status: 'skipped-safe-mode',
          permissions: [...(manifest.permissions || [])],
        })
        continue
      }

      if (!community.enabled.includes(manifest.id)) {
        infos.set(manifest.id, {
          id: manifest.id,
          name: manifest.name,
          version: manifest.version,
          core: false,
          status: 'disabled',
          permissions: [...(manifest.permissions || [])],
        })
        continue
      }

      try {
        if (!satisfiesMinAppVersion(manifest.minAppVersion, APP_VERSION)) {
          throw new Error(`需要应用版本 >= ${manifest.minAppVersion}`)
        }
        // Re-validate permissions (Phase 7 allows network:safe with allowlist; still forbids publish/fs:arbitrary).
        parseManifestJson(manifest)
        if (!pkg.mainSource) throw new Error('缺少 main.js')
        const Factory = loadCjsPluginClass(pkg.mainSource)
        await loadInstance(manifest, Factory, false)
      } catch (error) {
        infos.set(manifest.id, {
          id: manifest.id,
          name: manifest.name,
          version: manifest.version,
          core: false,
          status: 'failed',
          error: error instanceof Error ? error.message : String(error),
          permissions: [...(manifest.permissions || [])],
        })
        deps.onNotice?.(`插件 ${manifest.id} 已禁用: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }

  /**
   * Moves a pre-per-kind `active-editor` id into that provider's kind slot,
   * then drops the old key. Runs once; an id that no longer loads is discarded.
   */
  function migrateLegacyActiveEditor() {
    const legacyId = readLegacyEditorId()
    if (!legacyId) return
    const editor = editors.get(legacyId)
    if (editor) {
      const map = readActiveEditorMap()
      if (!map[editor.docKind]) {
        map[editor.docKind] = legacyId
        storeActiveEditorMap(map)
      }
    }
    clearLegacyEditorId()
  }

  async function reload() {
    await unloadAll()
    infos.clear()
    commands.clear()
    ribbons.clear()
    settingTabs.clear()
    views.clear()
    editors.clear()
    markdownBlocks.clear()
    community = await deps.readCommunityPlugins()
    await loadCore()
    await loadVaultPlugins()
  }

  return {
    async start() {
      safeMode = loadSafeMode()
      await reload()
      migrateLegacyActiveEditor()
    },
    async stop() {
      await unloadAll()
      infos.clear()
      commands.clear()
      ribbons.clear()
      settingTabs.clear()
      views.clear()
      editors.clear()
      markdownBlocks.clear()
    },
    list() {
      return [...infos.values()].sort((a, b) => Number(b.core) - Number(a.core) || a.id.localeCompare(b.id))
    },
    listCommands() {
      return [...commands.values()]
    },
    listRibbons() {
      return [...ribbons.values()]
    },
    listSettingTabs() {
      return [...settingTabs.values()]
    },
    listViews() {
      return [...views.values()]
    },
    listEditorProviders() {
      return [...editors.values()].sort((a, b) => Number(b.id === V5_EDITOR_ID) - Number(a.id === V5_EDITOR_ID) || a.name.localeCompare(b.name))
    },
    listMarkdownBlocks() {
      return [...markdownBlocks.values()]
    },
    listDeclaredKinds() {
      return [...customKinds.entries()].map(([pluginId, kind]) => ({ ...kind, pluginId }))
    },
    listDocKinds() {
      const live = new Set([...editors.values()].map((editor) => editor.docKind))
      const all = [...DOC_KINDS, ...customKinds.values()].filter((kind) => live.has(kind.id))
      return sortKinds(all)
    },
    listEditorKinds() {
      const kinds = new Map<string, HostEditorProvider[]>()
      for (const editor of editors.values()) {
        const list = kinds.get(editor.docKind) ?? []
        list.push(editor)
        kinds.set(editor.docKind, list)
      }
      return [...kinds.entries()]
        .map(([docKind, providers]) => ({
          docKind,
          active: resolveActive(docKind, providers)!,
          providers,
        }))
        .sort((a, b) => kindOrder(a.docKind) - kindOrder(b.docKind) || a.docKind.localeCompare(b.docKind))
    },
    getActiveEditor(docKind: string = MARKDOWN_KIND) {
      return resolveActive(docKind, editors.values())
    },
    getActiveEditorId(docKind: string = MARKDOWN_KIND) {
      return resolveActive(docKind, editors.values())?.id ?? null
    },
    setActiveEditor(id: string) {
      const editor = editors.get(id)
      if (!editor) throw new Error(`没有编辑器 ${id}`)
      const map = readActiveEditorMap()
      map[editor.docKind] = id
      storeActiveEditorMap(map)
    },
    isSafeMode() {
      return safeMode
    },
    async setSafeMode(enabled: boolean) {
      safeMode = enabled
      saveSafeMode(enabled)
      await reload()
      if (enabled) {
        deps.onNotice?.('安全模式：仅核心插件；主题回退内置')
      }
    },
    getEnabledIds() {
      return [...community.enabled]
    },
    async unload(pluginId: string) {
      await unloadOne(pluginId)
      infos.delete(pluginId)
    },
    async setEnabled(pluginId: string, enabled: boolean) {
      if (pluginId === V5_EDITOR_ID && !enabled) {
        deps.onNotice?.('默认编辑器不能禁用')
        return
      }
      const set = new Set(community.enabled)
      if (enabled) set.add(pluginId)
      else set.delete(pluginId)
      community = { ...community, enabled: [...set] }
      await deps.writeCommunityPlugins(community)
      await reload()
    },
    async enableCoreDefaults() {
      const set = new Set(community.enabled)
      for (const { manifest } of CORE_REGISTRY) {
        if (manifest.id === PLAIN_EDITOR_MANIFEST.id) continue
        set.add(manifest.id)
      }
      community = { ...community, enabled: [...set] }
      await deps.writeCommunityPlugins(community)
      await reload()
    },
    async installSampleHelloWorld(source) {
      // Discovery is caller's job (write files); here we just enable after parse check.
      const manifest = parseManifestJson(source.manifestJson)
      if (manifest.id !== 'hello-world') {
        throw new Error('示例插件 id 必须为 hello-world')
      }
      await this.setEnabled('hello-world', true)
    },
  }
}

export { CORE_REGISTRY, parseCommunityPlugins, emptyCommunityPlugins }
