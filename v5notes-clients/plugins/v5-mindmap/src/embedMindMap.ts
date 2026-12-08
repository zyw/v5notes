import MindMap from 'simple-mind-map'
import type { App, MarkdownBlockContext, MarkdownBlockHandle } from '@v5notes/vault-plugin-api'
import {
  parseMindMapBlockSource,
  parseMindMapDocument,
  resolveVaultRelativePath,
  type MindMapLayout,
  type MindMapNode,
} from './serializer'
import {
  buildMindMapThemeBundle,
  normalizeMindMapThemeId,
  readLiveCssVariables,
} from './themeBridge'
import { acquirePluginStyles } from './styles'
import { ensureMindMapPlugins, resolveTreeImages } from './mountMindMap'

interface ResolvedEmbedData {
  kind: 'file' | 'inline'
  label: string
  resolvedPath: string | null
  height: string
  layout: MindMapLayout
  themeTemplate: string
  themeOverrides: Record<string, unknown>
  root: MindMapNode
}

type ResolveEmbedOutcome =
  | { ok: true; data: ResolvedEmbedData }
  | { ok: false; height: string; message: string; pathHint?: string }

function fileDisplayName(path: string): string {
  const leaf = path.split('/').pop() ?? path
  return leaf.replace(/\.mind$/i, '') || leaf
}

async function resolveEmbedOutcome(ctx: MarkdownBlockContext): Promise<ResolveEmbedOutcome> {
  const parsed = parseMindMapBlockSource(ctx.source)
  if (parsed.kind === 'empty') {
    return {
      ok: false,
      height: '220px',
      message: '思维导图内容为空：可写 `src=路径/示例.mind` 引用库内导图，或直接写 Markdown 标题树（`# 主题`）',
    }
  }

  if (parsed.kind === 'inline') {
    return {
      ok: true,
      data: {
        kind: 'inline',
        label: '思维导图',
        resolvedPath: null,
        height: parsed.height,
        layout: parsed.layout,
        themeTemplate: normalizeMindMapThemeId(parsed.theme),
        themeOverrides: {},
        root: parsed.root,
      },
    }
  }

  const resolvedPath = resolveVaultRelativePath(ctx.notePath, parsed.target)
  if (!resolvedPath) {
    return {
      ok: false,
      height: parsed.height,
      message: '思维导图引用路径无效（仅支持当前库内相对路径）',
      pathHint: parsed.target,
    }
  }

  const raw = await ctx.readVaultFile(resolvedPath)
  if (raw == null) {
    return {
      ok: false,
      height: parsed.height,
      message: '未找到引用的库内思维导图文件',
      pathHint: resolvedPath,
    }
  }

  const docParsed = parseMindMapDocument(raw)
  if (!docParsed.ok) {
    return {
      ok: false,
      height: parsed.height,
      message: docParsed.error,
      pathHint: resolvedPath,
    }
  }

  const resolvedRoot = await resolveTreeImages(docParsed.doc.root, ctx.resolveVaultAsset)
  return {
    ok: true,
    data: {
      kind: 'file',
      label: fileDisplayName(resolvedPath),
      resolvedPath,
      height: parsed.height,
      layout: parsed.layout ?? docParsed.doc.layout,
      themeTemplate: normalizeMindMapThemeId(parsed.theme ?? docParsed.doc.theme.template),
      themeOverrides: parsed.theme ? {} : (docParsed.doc.theme.config || {}),
      root: resolvedRoot,
    },
  }
}

export async function mountEmbeddedMindMap(
  app: App,
  container: HTMLElement,
  initialCtx: MarkdownBlockContext,
): Promise<MarkdownBlockHandle> {
  ensureMindMapPlugins()
  const releaseStyles = acquirePluginStyles()

  const rootEl = document.createElement('div')
  rootEl.className = 'v5mm-embed'

  const canvasEl = document.createElement('div')
  canvasEl.className = 'v5mm-embed-canvas'

  const barEl = document.createElement('div')
  barEl.className = 'v5mm-embed-bar'

  const badgeEl = document.createElement('span')
  badgeEl.className = 'v5mm-embed-badge'

  const fitBtn = document.createElement('button')
  fitBtn.type = 'button'
  fitBtn.className = 'v5mm-embed-btn'
  fitBtn.title = '适应画布'
  fitBtn.textContent = '适应'

  const zoomOutBtn = document.createElement('button')
  zoomOutBtn.type = 'button'
  zoomOutBtn.className = 'v5mm-embed-btn'
  zoomOutBtn.title = '缩小'
  zoomOutBtn.textContent = '−'

  const zoomInBtn = document.createElement('button')
  zoomInBtn.type = 'button'
  zoomInBtn.className = 'v5mm-embed-btn'
  zoomInBtn.title = '放大'
  zoomInBtn.textContent = '+'

  const openBtn = document.createElement('button')
  openBtn.type = 'button'
  openBtn.className = 'v5mm-embed-btn is-primary'
  openBtn.title = '打开原思维导图编辑'
  openBtn.textContent = '打开编辑'
  openBtn.style.display = 'none'

  barEl.append(badgeEl, fitBtn, zoomOutBtn, zoomInBtn, openBtn)

  const statusEl = document.createElement('div')
  statusEl.className = 'v5mm-embed-status'
  statusEl.setAttribute('data-visible', 'false')

  rootEl.append(canvasEl, barEl, statusEl)
  container.replaceChildren(rootEl)

  let destroyed = false
  let mindMap: any = null
  let currentData: ResolvedEmbedData | null = null
  let currentCtx: MarkdownBlockContext = initialCtx
  let pendingThemeHint: string | undefined = initialCtx.theme
  let pendingSync = false
  let renderVersion = 0
  let pendingRaf: number | null = null

  function hasRenderableSize(): boolean {
    if (destroyed || !canvasEl.isConnected) return false
    const rect = canvasEl.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0
  }

  function safeResizeAndFit() {
    if (destroyed || !mindMap || !hasRenderableSize()) return
    try {
      mindMap.resize()
      mindMap.view.fit()
    } catch {
      /* ignore transient layout errors when container is hidden */
    }
  }

  function scheduleFit() {
    if (pendingRaf != null) cancelAnimationFrame(pendingRaf)
    pendingRaf = requestAnimationFrame(() => {
      pendingRaf = null
      safeResizeAndFit()
    })
  }

  const getCssVars = () => {
    try {
      const fromApi = app.theme?.getCssVariables?.()
      if (fromApi && Object.keys(fromApi).length > 0) return fromApi
    } catch {
      /* fallback to live computed style */
    }
    return readLiveCssVariables()
  }

  const resolveThemeBundle = (templateId: string, themeHint?: string) =>
    buildMindMapThemeBundle(templateId, getCssVars(), themeHint)

  function showStatus(message: string | null, options?: { isError?: boolean; pathHint?: string }) {
    if (!message) {
      statusEl.setAttribute('data-visible', 'false')
      statusEl.classList.remove('is-error')
      statusEl.replaceChildren()
      barEl.style.display = ''
      return
    }
    statusEl.setAttribute('data-visible', 'true')
    statusEl.classList.toggle('is-error', Boolean(options?.isError))
    statusEl.replaceChildren()
    const msgEl = document.createElement('div')
    msgEl.textContent = message
    statusEl.appendChild(msgEl)
    if (options?.pathHint) {
      const codeEl = document.createElement('code')
      codeEl.textContent = options.pathHint
      statusEl.appendChild(codeEl)
    }
    barEl.style.display = 'none'
  }

  function applyThemeToInstance(data: ResolvedEmbedData, themeHint?: string, forceReRender = false) {
    if (!mindMap) return
    const bundle = resolveThemeBundle(data.themeTemplate, themeHint)
    mindMap.opt.rainbowLinesConfig = {
      open: bundle.rainbowLines.open,
      colorsList: [...bundle.rainbowLines.colorsList],
    }
    mindMap.opt.alwaysShowExpandBtn = bundle.expandBtn.alwaysShowExpandBtn
    mindMap.opt.expandBtnSize = bundle.expandBtn.expandBtnSize
    mindMap.opt.expandBtnStyle = { ...bundle.expandBtn.expandBtnStyle }
    mindMap.opt.expandBtnIcon = { ...bundle.expandBtn.expandBtnIcon }
    const merged = {
      ...bundle.themeConfig,
      ...data.themeOverrides,
    }
    if (forceReRender) {
      mindMap.setThemeConfig(merged, true)
      mindMap.reRender()
    } else {
      mindMap.setThemeConfig(merged)
    }
  }

  function mountOrUpdateInstance(data: ResolvedEmbedData, themeHint?: string) {
    currentData = data
    pendingThemeHint = themeHint
    rootEl.style.height = data.height
    badgeEl.textContent = data.label
    badgeEl.title = data.resolvedPath || data.label
    openBtn.style.display = data.resolvedPath ? '' : 'none'
    showStatus(null)

    // 编辑器处于源码激活态（.v5-widget.v5-active）时预览槽 display: none（0×0），
    // SimpleMindMap 构造与 resize 在 0×0 容器上会抛「容器元素el的宽高不能为0」；
    // 延迟到容器恢复可见并获得非零尺寸时再挂载或同步。
    if (!hasRenderableSize()) {
      pendingSync = true
      return
    }

    pendingSync = false
    const bundle = resolveThemeBundle(data.themeTemplate, themeHint)

    if (!mindMap) {
      mindMap = new (MindMap as any)({
        el: canvasEl,
        data: data.root,
        layout: data.layout,
        theme: 'default',
        themeConfig: {
          ...bundle.themeConfig,
          ...data.themeOverrides,
        },
        rainbowLinesConfig: {
          ...bundle.rainbowLines,
        },
        alwaysShowExpandBtn: bundle.expandBtn.alwaysShowExpandBtn,
        expandBtnSize: bundle.expandBtn.expandBtnSize,
        expandBtnStyle: { ...bundle.expandBtn.expandBtnStyle },
        expandBtnIcon: { ...bundle.expandBtn.expandBtnIcon },
        readonly: true,
        fit: true,
        enableFreeDrag: false,
        mousewheelAction: 'zoom',
        mouseScaleCenterUseMousePosition: true,
        initRootNodePosition: ['center', 'center'],
      })
      scheduleFit()
      return
    }

    mindMap.setLayout(data.layout)
    applyThemeToInstance(data, themeHint, false)
    mindMap.setData(data.root)
    scheduleFit()
  }

  function flushPendingRender() {
    if (destroyed || !pendingSync || !currentData) return
    if (!hasRenderableSize()) return
    mountOrUpdateInstance(currentData, pendingThemeHint)
  }

  async function renderFromContext(ctx: MarkdownBlockContext) {
    const version = ++renderVersion
    currentCtx = ctx
    const outcome = await resolveEmbedOutcome(ctx)
    if (destroyed || ctx.signal.aborted || version !== renderVersion) return
    if (!outcome.ok) {
      rootEl.style.height = outcome.height
      currentData = null
      pendingSync = false
      showStatus(outcome.message, { isError: true, pathHint: outcome.pathHint })
      return
    }
    mountOrUpdateInstance(outcome.data, ctx.theme)
  }

  // 防滚轮劫持：普通滚轮留给外层 Markdown 文档滚动，按住 Cmd/Ctrl + 滚轮缩放导图
  const onWheelCapture = (event: WheelEvent) => {
    if (event.ctrlKey || event.metaKey) return
    event.stopPropagation()
  }
  canvasEl.addEventListener('wheel', onWheelCapture, true)

  // 工具栏点击阻止冒泡，避免编辑器抢焦切换到代码源码态
  const stopPointer = (event: Event) => {
    event.stopPropagation()
  }
  barEl.addEventListener('mousedown', stopPointer)
  barEl.addEventListener('click', stopPointer)

  fitBtn.addEventListener('click', () => {
    mindMap?.view?.fit?.()
  })
  zoomOutBtn.addEventListener('click', () => {
    mindMap?.view?.narrow?.()
  })
  zoomInBtn.addEventListener('click', () => {
    mindMap?.view?.enlarge?.()
  })
  openBtn.addEventListener('click', () => {
    const target = currentData?.resolvedPath
    if (!target) return
    void currentCtx.openVaultFile(target)
  })

  let resizeTimer: ReturnType<typeof setTimeout> | null = null
  const resizeObserver =
    typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => {
          if (destroyed) return
          if (!hasRenderableSize()) return
          if (pendingSync && currentData) {
            flushPendingRender()
            return
          }
          if (!mindMap) return
          if (resizeTimer) clearTimeout(resizeTimer)
          resizeTimer = setTimeout(() => {
            safeResizeAndFit()
          }, 80)
        })
      : null
  resizeObserver?.observe(canvasEl)

  // 兼容 WKWebView：当外层 .v5-widget 退出激活态（移除 .v5-active，预览槽由 display:none 恢复可见）时，
  // 立刻在下一帧检查并完成延迟挂载/同步，避免 ResizeObserver 遗漏或延迟。
  let visibilityRaf: number | null = null
  const widgetHost = rootEl.closest?.('.v5-widget') ?? null
  const classObserver =
    typeof MutationObserver !== 'undefined' && widgetHost
      ? new MutationObserver(() => {
          if (destroyed || !pendingSync) return
          if (visibilityRaf != null) cancelAnimationFrame(visibilityRaf)
          visibilityRaf = requestAnimationFrame(() => {
            visibilityRaf = null
            flushPendingRender()
          })
        })
      : null
  classObserver?.observe(widgetHost!, { attributes: true, attributeFilter: ['class'] })

  await renderFromContext(initialCtx)

  return {
    async update(nextCtx: MarkdownBlockContext) {
      if (destroyed || nextCtx.signal.aborted) return
      const sameSource =
        nextCtx.source === currentCtx.source && nextCtx.notePath === currentCtx.notePath
      const themeChanged = nextCtx.theme !== currentCtx.theme
      currentCtx = nextCtx
      if (sameSource && currentData) {
        pendingThemeHint = nextCtx.theme
        if (!hasRenderableSize()) {
          if (!mindMap || themeChanged) pendingSync = true
          return
        }
        if (!mindMap || pendingSync) {
          flushPendingRender()
          return
        }
        if (themeChanged) {
          applyThemeToInstance(currentData, nextCtx.theme, currentData.themeTemplate === 'markmap')
        } else {
          safeResizeAndFit()
        }
        return
      }
      await renderFromContext(nextCtx)
    },
    destroy() {
      if (destroyed) return
      destroyed = true
      renderVersion += 1
      if (pendingRaf != null) cancelAnimationFrame(pendingRaf)
      if (visibilityRaf != null) cancelAnimationFrame(visibilityRaf)
      if (resizeTimer) clearTimeout(resizeTimer)
      resizeObserver?.disconnect()
      classObserver?.disconnect()
      canvasEl.removeEventListener('wheel', onWheelCapture, true)
      barEl.removeEventListener('mousedown', stopPointer)
      barEl.removeEventListener('click', stopPointer)
      try {
        mindMap?.destroy?.()
      } catch {
        /* ignore cleanup errors */
      }
      mindMap = null
      currentData = null
      pendingSync = false
      rootEl.remove()
      releaseStyles()
    },
  }
}
