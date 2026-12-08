import MindMap from 'simple-mind-map'
import Drag from 'simple-mind-map/src/plugins/Drag.js'
import Select from 'simple-mind-map/src/plugins/Select.js'
import KeyboardNavigation from 'simple-mind-map/src/plugins/KeyboardNavigation.js'
import Search from 'simple-mind-map/src/plugins/Search.js'
import Export from 'simple-mind-map/src/plugins/Export.js'
import ExportXMind from 'simple-mind-map/src/plugins/ExportXMind.js'
import AssociativeLine from 'simple-mind-map/src/plugins/AssociativeLine.js'
import RainbowLines from 'simple-mind-map/src/plugins/RainbowLines.js'
import type {
  App,
  EditorFindResult,
  EditorMountOptions,
  EditorSession,
  PickedImage,
} from '@v5notes/vault-plugin-api'
import {
  createDefaultMindMap,
  extractOutline,
  isVaultRelativeImage,
  parseMindMapDocument,
  restoreVaultImagePaths,
  serializeMindMapDocument,
  stripHtmlText,
  type MindMapDocument,
  type MindMapLayout,
  type MindMapNode,
} from './serializer'
import {
  buildMindMapThemeBundle,
  normalizeMindMapThemeId,
  readLiveCssVariables,
  type MindMapThemeId,
} from './themeBridge'
import { acquirePluginStyles } from './styles'
import { createMindMapToolbar } from './toolbar'
import { exportMindMap, type MindMapExportFormat } from './exportHelper'

let pluginsRegistered = false

export function ensureMindMapPlugins() {
  if (pluginsRegistered) return
  pluginsRegistered = true
  MindMap.usePlugin(Drag)
    .usePlugin(Select)
    .usePlugin(KeyboardNavigation)
    .usePlugin(Search)
    .usePlugin(Export)
    .usePlugin(ExportXMind)
    .usePlugin(AssociativeLine)
    .usePlugin(RainbowLines)
}

export async function resolveTreeImages(
  node: MindMapNode,
  resolveVaultAsset?: (relativePath: string) => Promise<string>,
): Promise<MindMapNode> {
  const nextData = { ...node.data }
  if (resolveVaultAsset && typeof nextData.image === 'string' && isVaultRelativeImage(nextData.image)) {
    const relativePath = nextData.image
    const resolved = await resolveVaultAsset(relativePath).catch(() => '')
    if (resolved) {
      nextData.image = resolved
      nextData._vaultImagePath = relativePath
    }
  }
  const children = await Promise.all(
    (node.children ?? []).map((child) => resolveTreeImages(child, resolveVaultAsset)),
  )
  return { data: nextData, children }
}

/**
 * 安全执行导图「适应画布」：
 * simple-mind-map 的 view.fit() 会用 draw.rbox() 减去缓存的 mindMap.elRect.left/top，
 * 当外层文档滚动或侧栏调整改变容器视口位置但未触发 resize 时，elRect 会过期，
 * 导致导图被平移出可视区域。适应前先刷新 elRect，并统一用视口坐标计算目标位置。
 */
export function fitMindMapToCanvas(mindMap: any, canvasEl: HTMLElement): boolean {
  if (!mindMap || !canvasEl?.isConnected) return false
  const canvasRect = canvasEl.getBoundingClientRect()
  if (canvasRect.width <= 0 || canvasRect.height <= 0) return false
  try {
    if (typeof mindMap.resize === 'function') {
      mindMap.resize()
    } else if (typeof mindMap.getElRectInfo === 'function') {
      mindMap.getElRectInfo()
    }
    if (
      mindMap.view &&
      typeof mindMap.view.scale === 'number' &&
      (!Number.isFinite(mindMap.view.scale) || mindMap.view.scale <= 0)
    ) {
      mindMap.view.reset?.()
    }
    const drawNode = mindMap.draw?.node
    if (drawNode && typeof drawNode.getBoundingClientRect === 'function') {
      const box = drawNode.getBoundingClientRect()
      if (box.width <= 0 || box.height <= 0) return false
      mindMap.view?.fit?.(() => {
        const rect = drawNode.getBoundingClientRect()
        return { x: rect.left, y: rect.top, width: rect.width, height: rect.height }
      })
    } else {
      mindMap.view?.fit?.()
    }
    return true
  } catch {
    return false
  }
}

/** 根据大纲的深度优先索引在渲染树中定位对应节点实例。 */
function findRenderedNodeByIndex(renderRoot: any, targetIndex: number): any | null {
  if (!renderRoot || targetIndex < 0) return null
  let current = 0
  const stack: any[] = [renderRoot]
  while (stack.length) {
    const node = stack.pop()
    if (current === targetIndex) return node
    current += 1
    const children = Array.isArray(node.children) ? node.children : []
    for (let i = children.length - 1; i >= 0; i -= 1) {
      stack.push(children[i])
    }
  }
  return null
}

export async function mountMindMapEditor(
  app: App,
  container: HTMLElement,
  options: EditorMountOptions,
): Promise<EditorSession> {
  ensureMindMapPlugins()
  const releaseStyles = acquirePluginStyles()

  const rootEl = document.createElement('div')
  rootEl.className = 'v5mm-root'
  rootEl.tabIndex = -1
  rootEl.setAttribute('data-editable', options.editable ? 'true' : 'false')

  const canvasEl = document.createElement('div')
  canvasEl.className = 'v5mm-canvas'

  const errorBanner = document.createElement('div')
  errorBanner.className = 'v5mm-error-banner'
  errorBanner.setAttribute('role', 'alert')
  const errorText = document.createElement('span')
  const recoverBtn = document.createElement('button')
  recoverBtn.type = 'button'
  recoverBtn.className = 'v5mm-error-action'
  recoverBtn.textContent = '恢复默认导图'
  errorBanner.append(errorText, recoverBtn)

  rootEl.append(canvasEl, errorBanner)
  container.replaceChildren(rootEl)

  let destroyed = false
  let editable = options.editable
  let applyingExternal = false
  let hasParseError = false
  let currentRaw = options.markdown
  let currentDoc: MindMapDocument = createDefaultMindMap()
  let activeNodes: any[] = []
  let changeTimer: ReturnType<typeof setTimeout> | null = null

  function showParseError(message: string | null) {
    hasParseError = Boolean(message)
    if (message) {
      errorText.textContent = message
      errorBanner.setAttribute('data-visible', 'true')
    } else {
      errorBanner.setAttribute('data-visible', 'false')
    }
  }

  const initialParse = parseMindMapDocument(options.markdown)
  if (initialParse.ok) {
    currentDoc = initialParse.doc
  } else {
    showParseError(initialParse.error)
  }

  const resolvedInitialRoot = await resolveTreeImages(currentDoc.root, options.resolveVaultAsset)
  if (destroyed) {
    releaseStyles()
    return createNoopSession()
  }

  let hostThemeHint = options.theme

  const getCssVars = () => {
    try {
      const fromApi = app.theme?.getCssVariables?.()
      if (fromApi && Object.keys(fromApi).length > 0) return fromApi
    } catch {
      /* fallback to live computed style */
    }
    return readLiveCssVariables()
  }

  const resolveThemeBundle = (templateId?: string) =>
    buildMindMapThemeBundle(templateId, getCssVars(), hostThemeHint)

  const initialThemeBundle = resolveThemeBundle(currentDoc.theme.template)
  currentDoc = {
    ...currentDoc,
    theme: {
      template: initialThemeBundle.id,
      config: currentDoc.theme.config || {},
    },
  }

  const mindMap: any = new (MindMap as any)({
    el: canvasEl,
    data: resolvedInitialRoot,
    layout: currentDoc.layout,
    theme: 'default',
    themeConfig: {
      ...initialThemeBundle.themeConfig,
      ...currentDoc.theme.config,
    },
    rainbowLinesConfig: {
      ...initialThemeBundle.rainbowLines,
    },
    alwaysShowExpandBtn: initialThemeBundle.expandBtn.alwaysShowExpandBtn,
    expandBtnSize: initialThemeBundle.expandBtn.expandBtnSize,
    expandBtnStyle: { ...initialThemeBundle.expandBtn.expandBtnStyle },
    expandBtnIcon: { ...initialThemeBundle.expandBtn.expandBtnIcon },
    readonly: !editable,
    fit: true,
    enableFreeDrag: false,
    mousewheelAction: 'zoom',
    mouseScaleCenterUseMousePosition: true,
    initRootNodePosition: ['center', 'center'],
  })

  function syncThemeRuntimeOptions(bundle: ReturnType<typeof resolveThemeBundle>) {
    mindMap.opt.rainbowLinesConfig = {
      open: bundle.rainbowLines.open,
      colorsList: [...bundle.rainbowLines.colorsList],
    }
    mindMap.opt.alwaysShowExpandBtn = bundle.expandBtn.alwaysShowExpandBtn
    mindMap.opt.expandBtnSize = bundle.expandBtn.expandBtnSize
    mindMap.opt.expandBtnStyle = { ...bundle.expandBtn.expandBtnStyle }
    mindMap.opt.expandBtnIcon = { ...bundle.expandBtn.expandBtnIcon }
  }

  function applyThemeBundle(templateId: string, configOverrides: Record<string, unknown>, forceReRender = false) {
    const bundle = resolveThemeBundle(templateId)
    syncThemeRuntimeOptions(bundle)
    const mergedConfig = {
      ...bundle.themeConfig,
      ...configOverrides,
    }
    if (forceReRender) {
      mindMap.setThemeConfig(mergedConfig, true)
      mindMap.reRender()
    } else {
      mindMap.setThemeConfig(mergedConfig)
    }
  }

  function snapshotDocument(): MindMapDocument {
    const full = mindMap.getData(true)
    const rootNode: MindMapNode = full?.root ?? mindMap.getData(false) ?? currentDoc.root
    return {
      schemaVersion: 1,
      layout: (full?.layout as MindMapLayout) || currentDoc.layout,
      theme: {
        template: normalizeMindMapThemeId(currentDoc.theme.template),
        config: currentDoc.theme.config || {},
      },
      root: restoreVaultImagePaths(rootNode),
      ...(full?.view ? { view: full.view } : {}),
    }
  }

  function flushChangeNow() {
    if (changeTimer) {
      clearTimeout(changeTimer)
      changeTimer = null
    }
    if (destroyed || applyingExternal || hasParseError) return
    currentDoc = snapshotDocument()
    const serialized = serializeMindMapDocument(currentDoc)
    if (serialized === currentRaw) return
    currentRaw = serialized
    options.onChange(serialized)
  }

  function scheduleChange() {
    if (destroyed || applyingExternal || hasParseError) return
    if (changeTimer) clearTimeout(changeTimer)
    changeTimer = setTimeout(flushChangeNow, 220)
  }

  const toolbar = createMindMapToolbar({
    onUndo: () => mindMap.execCommand('BACK'),
    onRedo: () => mindMap.execCommand('FORWARD'),
    onAddChild: () => mindMap.execCommand('INSERT_CHILD_NODE'),
    onAddSibling: () => mindMap.execCommand('INSERT_NODE'),
    onRemoveNode: () => mindMap.execCommand('REMOVE_NODE'),
    onPickImage: options.onPickImage ? () => options.onPickImage?.() : undefined,
    onChangeLayout: (layout) => {
      mindMap.setLayout(layout)
      toolbar.setLayout(layout)
      currentDoc = { ...currentDoc, layout }
      scheduleChange()
    },
    onChangeTheme: (themeId: MindMapThemeId) => {
      const normalized = normalizeMindMapThemeId(themeId)
      currentDoc = {
        ...currentDoc,
        theme: {
          ...currentDoc.theme,
          template: normalized,
        },
      }
      toolbar.setTheme(normalized)
      applyThemeBundle(normalized, currentDoc.theme.config, true)
      scheduleChange()
    },
    onFitView: () => fitMindMapToCanvas(mindMap, canvasEl),
    onZoomIn: () => mindMap.view.enlarge(),
    onZoomOut: () => mindMap.view.narrow(),
    onResetZoom: () => mindMap.view.setScale(1),
    onExpandAll: () => mindMap.execCommand('EXPAND_ALL'),
    onCollapseAll: () => mindMap.execCommand('UNEXPAND_TO_LEVEL', 1),
    onExport: (format: MindMapExportFormat) => {
      const title = stripHtmlText(currentDoc.root.data.text) || '思维导图'
      void exportMindMap(mindMap, snapshotDocument(), format, title).catch((error) => {
        const msg = error instanceof Error ? error.message : String(error)
        app.workspace.openNotice(`导出失败：${msg}`)
      })
    },
  })
  toolbar.setLayout(currentDoc.layout)
  toolbar.setTheme(initialThemeBundle.id)
  rootEl.appendChild(toolbar.element)

  recoverBtn.addEventListener('click', () => {
    const fallback = createDefaultMindMap('思维导图')
    showParseError(null)
    currentDoc = fallback
    applyingExternal = true
    try {
      mindMap.setData(fallback.root)
      fitMindMapToCanvas(mindMap, canvasEl)
    } finally {
      applyingExternal = false
    }
    flushChangeNow()
  })

  // 监听导图事件
  mindMap.on('data_change', () => {
    scheduleChange()
  })

  mindMap.on('node_active', (_node: any, list: any[]) => {
    activeNodes = Array.isArray(list) ? list : []
    const isRootOnly = activeNodes.length > 0 && activeNodes.every((item) => item?.isRoot)
    toolbar.setSelectionState(activeNodes.length > 0, isRootOnly)
  })

  mindMap.on('back_forward', (index: number, len: number) => {
    toolbar.setHistoryState(index > 0, index < len - 1)
  })

  mindMap.on('scale', (scale: number) => {
    if (typeof scale === 'number' && Number.isFinite(scale)) {
      toolbar.setZoomPercent(scale * 100)
    }
  })

  // 监听宿主快捷键：Cmd/Ctrl + F 唤起查找栏
  const onKeyDown = (event: KeyboardEvent) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f') {
      event.preventDefault()
      options.onFindRequest?.()
    }
  }
  rootEl.addEventListener('keydown', onKeyDown)

  // 监听容器尺寸变化（侧栏展开/折叠、专注模式、窗口缩放）
  let resizeTimer: ReturnType<typeof setTimeout> | null = null
  const resizeObserver =
    typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => {
          if (destroyed) return
          if (resizeTimer) clearTimeout(resizeTimer)
          resizeTimer = setTimeout(() => {
            if (!destroyed) mindMap.resize()
          }, 60)
        })
      : null
  resizeObserver?.observe(canvasEl)

  // 首次渲染完成后自适应居中并通知宿主刷新大纲
  requestAnimationFrame(() => {
    if (destroyed) return
    fitMindMapToCanvas(mindMap, canvasEl)
    options.onReady?.()
  })

  async function applyExternalContent(raw: string) {
    currentRaw = raw
    const parsed = parseMindMapDocument(raw)
    if (!parsed.ok) {
      showParseError(parsed.error)
      return
    }
    showParseError(null)
    currentDoc = parsed.doc
    const resolvedRoot = await resolveTreeImages(parsed.doc.root, options.resolveVaultAsset)
    if (destroyed) return
    const nextThemeId = normalizeMindMapThemeId(parsed.doc.theme.template)
    currentDoc = {
      ...parsed.doc,
      theme: {
        ...parsed.doc.theme,
        template: nextThemeId,
      },
    }
    applyingExternal = true
    try {
      mindMap.setLayout(parsed.doc.layout)
      toolbar.setLayout(parsed.doc.layout)
      toolbar.setTheme(nextThemeId)
      const bundle = resolveThemeBundle(nextThemeId)
      syncThemeRuntimeOptions(bundle)
      mindMap.setThemeConfig({ ...bundle.themeConfig, ...parsed.doc.theme.config }, true)
      mindMap.setData(resolvedRoot)
      mindMap.clearHistory?.()
      toolbar.setHistoryState(false, false)
      fitMindMapToCanvas(mindMap, canvasEl)
    } finally {
      applyingExternal = false
    }
  }

  return {
    getMarkdown(): string {
      if (hasParseError) return currentRaw
      currentDoc = snapshotDocument()
      currentRaw = serializeMindMapDocument(currentDoc)
      return currentRaw
    },

    setMarkdown(markdown: string): void {
      if (markdown === currentRaw) return
      if (changeTimer) {
        clearTimeout(changeTimer)
        changeTimer = null
      }
      void applyExternalContent(markdown)
    },

    setEditable(nextEditable: boolean): void {
      editable = nextEditable
      rootEl.setAttribute('data-editable', editable ? 'true' : 'false')
      mindMap.setMode(editable ? 'edit' : 'readonly')
      toolbar.closeMenus()
    },

    focus(): void {
      rootEl.focus()
    },

    focusAt(offset: number): void {
      const target = findRenderedNodeByIndex(mindMap.renderer?.root, offset)
      if (!target) return
      mindMap.renderer.moveNodeToCenter(target)
      if (editable) {
        target.active?.()
      }
    },

    insertImage({ url, name }: PickedImage): void {
      if (!editable) return
      const targetNode = activeNodes[0] ?? mindMap.renderer?.root
      if (!targetNode) return
      const relative = url.trim()
      if (!relative) return
      const applyImage = (displayUrl: string) => {
        if (destroyed || !displayUrl) return
        targetNode.setImage({
          url: displayUrl,
          title: name,
          width: 180,
          height: 120,
        })
        targetNode.setData({ _vaultImagePath: relative })
        scheduleChange()
      }
      if (options.resolveVaultAsset && isVaultRelativeImage(relative)) {
        void options.resolveVaultAsset(relative).then((resolved) => applyImage(resolved || relative))
      } else {
        applyImage(relative)
      }
    },

    getOutline() {
      if (hasParseError) return []
      return extractOutline(currentDoc.root)
    },

    selectFindMatch(_from: number, _to: number): void {
      // 思维导图按节点搜索定位，由 replaceNextMatch / Search 插件高亮
    },

    replaceNextMatch(query: string, replacement: string): EditorFindResult {
      if (!query || !mindMap.search) return { hit: null, error: null }
      mindMap.search.search(query)
      const list = mindMap.search.matchNodeList ?? []
      if (!list.length) return { hit: null, error: null }
      if (editable && replacement !== query) {
        mindMap.search.replace(replacement, true)
        scheduleChange()
      }
      return {
        hit: { from: 0, to: query.length, index: Math.max(0, mindMap.search.currentIndex ?? 0), total: list.length },
        error: null,
      }
    },

    replaceAllMatches(query: string, replacement: string): EditorFindResult {
      if (!query || !editable || !mindMap.search) return { hit: null, error: null }
      mindMap.search.search(query)
      const count = mindMap.search.matchNodeList?.length ?? 0
      if (count > 0) {
        mindMap.search.replaceAll(replacement)
        scheduleChange()
      }
      return { hit: null, error: null }
    },

    setTheme(theme: string): void {
      hostThemeHint = theme
      applyThemeBundle(
        currentDoc.theme.template,
        currentDoc.theme.config,
        currentDoc.theme.template === 'markmap',
      )
    },

    getContentElement(): HTMLElement | null {
      return canvasEl
    },

    destroy(): void {
      if (destroyed) return
      destroyed = true
      if (changeTimer) clearTimeout(changeTimer)
      if (resizeTimer) clearTimeout(resizeTimer)
      resizeObserver?.disconnect()
      rootEl.removeEventListener('keydown', onKeyDown)
      toolbar.destroy()
      try {
        mindMap.destroy()
      } catch {
        /* ignore cleanup errors */
      }
      rootEl.remove()
      releaseStyles()
    },
  }
}

function createNoopSession(): EditorSession {
  return {
    getMarkdown: () => '',
    setMarkdown: () => {},
    setEditable: () => {},
    focus: () => {},
    focusAt: () => {},
    insertImage: () => {},
    getOutline: () => [],
    selectFindMatch: () => {},
    replaceNextMatch: () => ({ hit: null, error: null }),
    replaceAllMatches: () => ({ hit: null, error: null }),
    destroy: () => {},
  }
}
