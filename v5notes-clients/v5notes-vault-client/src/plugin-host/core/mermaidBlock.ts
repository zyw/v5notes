import {
  Plugin,
  type MarkdownBlockCommandContext,
  type MarkdownBlockContext,
  type MarkdownBlockHandle,
  type PluginManifest,
} from '@v5notes/vault-plugin-api'

export const V5_MERMAID_ID = 'v5-mermaid'

export const V5_MERMAID_MANIFEST: PluginManifest = {
  id: V5_MERMAID_ID,
  name: 'Mermaid 流程图',
  kind: 'plugin',
  version: '1.0.0',
  minAppVersion: '0.1.0',
  description: '在 Markdown 中原生渲染 Mermaid 流程图、时序图、甘特图与架构图（内置核心插件）',
  author: 'v5notes',
  permissions: ['editor:extend'],
  main: 'core',
}

export interface MermaidTemplateSpec {
  id: string
  command: string
  title: string
  keywords: string[]
  order: number
  snippet: string
}

export const MERMAID_TEMPLATES: readonly MermaidTemplateSpec[] = [
  {
    id: 'mermaid',
    command: 'insert-mermaid',
    title: 'Mermaid 流程图',
    keywords: ['mermaid', 'flowchart', 'diagram', '流程图', '图表'],
    order: 62,
    snippet: [
      '```mermaid',
      'flowchart TD',
      '  A["开始"] --> B{"是否已配置？"}',
      '  B -- "是" --> C["执行任务"]',
      '  B -- "否" --> D["打开设置"]',
      '  C --> E["完成"]',
      '  D --> C',
      '```',
    ].join('\n'),
  },
  {
    id: 'mermaid-sequence',
    command: 'insert-mermaid-sequence',
    title: 'Mermaid 时序图',
    keywords: ['mermaid', 'sequence', 'sequenceDiagram', '时序图', '序列图'],
    order: 63,
    snippet: [
      '```mermaid',
      'sequenceDiagram',
      '  participant U as 用户',
      '  participant C as 客户端',
      '  participant S as 服务端',
      '  U->>C: 发起请求',
      '  C->>S: 调用接口',
      '  S-->>C: 返回结果',
      '  C-->>U: 更新界面',
      '```',
    ].join('\n'),
  },
  {
    id: 'mermaid-state',
    command: 'insert-mermaid-state',
    title: 'Mermaid 状态图',
    keywords: ['mermaid', 'state', 'stateDiagram', '状态图'],
    order: 64,
    snippet: [
      '```mermaid',
      'stateDiagram-v2',
      '  [*] --> 草稿',
      '  草稿 --> 审核中: 提交',
      '  审核中 --> 已发布: 通过',
      '  审核中 --> 草稿: 退回修改',
      '  已发布 --> [*]',
      '```',
    ].join('\n'),
  },
  {
    id: 'mermaid-er',
    command: 'insert-mermaid-er',
    title: 'Mermaid ER 图',
    keywords: ['mermaid', 'er', 'erDiagram', 'ER图', '实体关系图'],
    order: 65,
    snippet: [
      '```mermaid',
      'erDiagram',
      '  VAULT ||--o{ NOTE : contains',
      '  NOTE ||--o{ TAG : labeled_with',
      '  VAULT {',
      '    string id PK',
      '    string name',
      '  }',
      '  NOTE {',
      '    string id PK',
      '    string title',
      '  }',
      '```',
    ].join('\n'),
  },
]

const MIN_ZOOM = 0.4
const MAX_ZOOM = 3.0
const ZOOM_STEP = 0.2

let renderCounter = 0

function resolveMermaidTheme(appTheme: string): 'dark' | 'default' {
  const lower = (appTheme || '').toLowerCase()
  if (lower.includes('dark') || lower.includes('night')) return 'dark'
  if (typeof document !== 'undefined') {
    const mode = document.documentElement.dataset.colorMode || document.documentElement.dataset.theme || ''
    if (mode.toLowerCase().includes('dark')) return 'dark'
    if (
      mode === 'system' &&
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-color-scheme: dark)').matches
    ) {
      return 'dark'
    }
  }
  return 'default'
}

function readCssVar(name: string): string {
  if (typeof document === 'undefined' || typeof window === 'undefined' || !window.getComputedStyle) {
    return ''
  }
  return window.getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

export interface MermaidThemeConfig {
  theme: 'base' | 'dark' | 'default'
  themeVariables?: Record<string, string | boolean>
}

/** Build Mermaid theme config linked to active Vault CSS variables when available. */
export function buildMermaidThemeConfig(appTheme: string): MermaidThemeConfig {
  const isDark = resolveMermaidTheme(appTheme) === 'dark'
  const bg = readCssVar('--bg')
  const panel = readCssVar('--panel')
  const ink = readCssVar('--ink')
  const muted = readCssVar('--muted')
  const line = readCssVar('--line')
  const accent = readCssVar('--accent')
  const surface = readCssVar('--surface')
  const fontUi = readCssVar('--font-ui')

  if (!ink || (!panel && !bg)) {
    return { theme: isDark ? 'dark' : 'default' }
  }

  const cardBg = panel || bg
  const nodeBg = surface || cardBg
  const borderAccent = accent || line || ink
  const subtleLine = line || muted || ink

  return {
    theme: 'base',
    themeVariables: {
      darkMode: isDark,
      background: cardBg,
      primaryColor: nodeBg,
      primaryTextColor: ink,
      primaryBorderColor: borderAccent,
      secondaryColor: bg || nodeBg,
      secondaryTextColor: ink,
      secondaryBorderColor: subtleLine,
      tertiaryColor: cardBg,
      tertiaryTextColor: ink,
      tertiaryBorderColor: subtleLine,
      lineColor: muted || subtleLine,
      textColor: ink,
      mainBkg: nodeBg,
      nodeBorder: borderAccent,
      clusterBkg: bg || cardBg,
      clusterBorder: subtleLine,
      edgeLabelBackground: cardBg,
      actorBkg: nodeBg,
      actorBorder: borderAccent,
      actorTextColor: ink,
      actorLineColor: muted || subtleLine,
      signalColor: ink,
      signalTextColor: ink,
      noteBkgColor: cardBg,
      noteTextColor: ink,
      noteBorderColor: subtleLine,
      ...(fontUi ? { fontFamily: fontUi } : {}),
    },
  }
}

export async function renderMermaidToSvg(source: string, themeName: string): Promise<string> {
  const trimmed = source.trim()
  if (!trimmed) return ''
  const mod = await import('mermaid')
  const mermaid = mod.default ?? mod
  const themeConfig = buildMermaidThemeConfig(themeName)
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    ...themeConfig,
    flowchart: { htmlLabels: true, curve: 'basis' },
  })
  renderCounter += 1
  const id = `v5_mermaid_${renderCounter}_${Math.random().toString(36).slice(2, 7)}`
  const { svg } = await mermaid.render(id, trimmed)
  return svg
}

function triggerDownload(url: string, filename: string, revokeAfter = false): void {
  if (typeof document === 'undefined') return
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  if (revokeAfter) {
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}

function downloadSvg(svg: string, filename = 'mermaid-diagram.svg'): void {
  if (typeof document === 'undefined' || !svg) return
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  triggerDownload(url, filename, true)
}

function parseSvgDimensions(svg: string): { width: number; height: number } {
  const viewBoxMatch = svg.match(/viewBox=["']\s*[\d.-]+\s+[\d.-]+\s+([\d.]+)\s+([\d.]+)\s*["']/i)
  if (viewBoxMatch) {
    const w = Number.parseFloat(viewBoxMatch[1])
    const h = Number.parseFloat(viewBoxMatch[2])
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
      return { width: Math.ceil(w), height: Math.ceil(h) }
    }
  }
  const widthMatch = svg.match(/\bwidth=["']([\d.]+)(?:px)?["']/i)
  const heightMatch = svg.match(/\bheight=["']([\d.]+)(?:px)?["']/i)
  const w = widthMatch ? Number.parseFloat(widthMatch[1]) : 800
  const h = heightMatch ? Number.parseFloat(heightMatch[1]) : 600
  return {
    width: Number.isFinite(w) && w > 0 ? Math.ceil(w) : 800,
    height: Number.isFinite(h) && h > 0 ? Math.ceil(h) : 600,
  }
}

export async function exportMermaidSvgAsPng(
  svg: string,
  filename = 'mermaid-diagram.png',
): Promise<boolean> {
  if (typeof document === 'undefined' || !svg) return false
  const { width, height } = parseSvgDimensions(svg)
  const scale = 2
  const normalizedSvg = svg.includes('xmlns=')
    ? svg
    : svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"')
  const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(normalizedSvg)}`

  return new Promise<boolean>((resolve) => {
    const img = new Image()
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = width * scale
        canvas.height = height * scale
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          resolve(false)
          return
        }
        const bgColor = readCssVar('--panel') || readCssVar('--bg') || '#ffffff'
        ctx.fillStyle = bgColor
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        ctx.scale(scale, scale)
        ctx.drawImage(img, 0, 0, width, height)

        if (typeof canvas.toBlob === 'function') {
          canvas.toBlob((blob) => {
            if (!blob) {
              resolve(false)
              return
            }
            const url = URL.createObjectURL(blob)
            triggerDownload(url, filename, true)
            resolve(true)
          }, 'image/png')
        } else {
          triggerDownload(canvas.toDataURL('image/png'), filename, false)
          resolve(true)
        }
      } catch {
        resolve(false)
      }
    }
    img.onerror = () => resolve(false)
    img.src = dataUrl
  })
}

function createToolbarButton(
  label: string,
  action: string,
  title?: string,
): HTMLButtonElement {
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.textContent = label
  btn.dataset.action = action
  if (title) btn.title = title
  btn.style.cssText =
    'border:1px solid var(--line, #d1d5db);background:transparent;color:inherit;border-radius:5px;padding:2px 7px;font-size:11px;line-height:1.4;cursor:pointer;'
  return btn
}

function mountMermaidBlock(container: HTMLElement, initialCtx: MarkdownBlockContext): MarkdownBlockHandle {
  let destroyed = false
  let currentSource = initialCtx.source.trim()
  let currentSvg = ''
  let renderSeq = 0
  let zoom = 1
  let fitMode = true
  let baseWidth = 0

  container.classList.add('v5-mermaid-host')
  container.innerHTML = ''

  const toolbar = document.createElement('div')
  toolbar.className = 'v5-mermaid-toolbar'
  toolbar.style.cssText =
    'display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;padding:6px 10px;border-bottom:1px solid var(--line, #e5e7eb);font-size:11px;color:var(--muted, #6b7280);'

  const label = document.createElement('span')
  label.textContent = 'Mermaid 图表'
  label.style.fontWeight = '600'

  const actions = document.createElement('div')
  actions.style.cssText = 'display:flex;flex-wrap:wrap;gap:5px;align-items:center;'

  const fitBtn = createToolbarButton('适应', 'fit', '适应画布宽度')
  const zoomOutBtn = createToolbarButton('−', 'zoom-out', '缩小')
  const zoomLabel = document.createElement('span')
  zoomLabel.className = 'v5-mermaid-zoom-label'
  zoomLabel.textContent = '100%'
  zoomLabel.style.cssText = 'min-width:34px;text-align:center;font-variant-numeric:tabular-nums;'
  const zoomInBtn = createToolbarButton('+', 'zoom-in', '放大')

  const copySourceBtn = createToolbarButton('复制源码', 'copy-source', '复制 Mermaid 源码')
  const copySvgBtn = createToolbarButton('复制 SVG', 'copy-svg', '复制 SVG 代码')
  const exportSvgBtn = createToolbarButton('导出 SVG', 'export-svg', '下载 SVG 文件')
  const exportPngBtn = createToolbarButton('导出 PNG', 'export-png', '下载 PNG 图片')

  const stage = document.createElement('div')
  stage.className = 'v5-mermaid-stage'
  stage.style.cssText =
    'padding:14px 12px;overflow:auto;display:flex;justify-content:center;align-items:flex-start;min-height:80px;'

  function applyZoom() {
    zoomLabel.textContent = `${Math.round(zoom * 100)}%`
    const svgEl = stage.querySelector('svg')
    if (!svgEl) return
    if (fitMode) {
      svgEl.style.maxWidth = '100%'
      svgEl.style.width = ''
      svgEl.style.height = 'auto'
      stage.style.justifyContent = 'center'
      return
    }
    const widthRef = baseWidth > 0 ? baseWidth : parseSvgDimensions(currentSvg).width
    svgEl.style.maxWidth = 'none'
    svgEl.style.width = `${Math.max(120, Math.round(widthRef * zoom))}px`
    svgEl.style.height = 'auto'
    stage.style.justifyContent = zoom > 1 ? 'flex-start' : 'center'
  }

  fitBtn.addEventListener('click', () => {
    zoom = 1
    fitMode = true
    applyZoom()
  })

  zoomOutBtn.addEventListener('click', () => {
    fitMode = false
    zoom = Math.max(MIN_ZOOM, Math.round((zoom - ZOOM_STEP) * 10) / 10)
    applyZoom()
  })

  zoomInBtn.addEventListener('click', () => {
    fitMode = false
    zoom = Math.min(MAX_ZOOM, Math.round((zoom + ZOOM_STEP) * 10) / 10)
    applyZoom()
  })

  copySourceBtn.addEventListener('click', () => {
    if (!currentSource) return
    void navigator.clipboard?.writeText(currentSource).then(() => {
      copySourceBtn.textContent = '已复制'
      setTimeout(() => {
        copySourceBtn.textContent = '复制源码'
      }, 1400)
    })
  })

  copySvgBtn.addEventListener('click', () => {
    if (!currentSvg) return
    void navigator.clipboard?.writeText(currentSvg).then(() => {
      copySvgBtn.textContent = '已复制'
      setTimeout(() => {
        copySvgBtn.textContent = '复制 SVG'
      }, 1400)
    })
  })

  exportSvgBtn.addEventListener('click', () => {
    if (!currentSvg) return
    downloadSvg(currentSvg)
  })

  exportPngBtn.addEventListener('click', () => {
    if (!currentSvg) return
    void exportMermaidSvgAsPng(currentSvg)
  })

  actions.append(
    fitBtn,
    zoomOutBtn,
    zoomLabel,
    zoomInBtn,
    copySourceBtn,
    copySvgBtn,
    exportSvgBtn,
    exportPngBtn,
  )
  toolbar.append(label, actions)
  container.append(toolbar, stage)

  async function render(ctx: MarkdownBlockContext) {
    const seq = ++renderSeq
    const src = ctx.source.trim()
    currentSource = src
    if (!src) {
      currentSvg = ''
      baseWidth = 0
      stage.innerHTML = '<div style="font-size:12px;color:var(--muted,#6b7280);">空 Mermaid 代码块</div>'
      return
    }
    try {
      const svg = await renderMermaidToSvg(src, ctx.theme)
      if (destroyed || seq !== renderSeq || ctx.signal.aborted) return
      currentSvg = svg
      baseWidth = parseSvgDimensions(svg).width
      stage.innerHTML = svg
      applyZoom()
    } catch (error) {
      if (destroyed || seq !== renderSeq || ctx.signal.aborted) return
      currentSvg = ''
      baseWidth = 0
      const message = error instanceof Error ? error.message : String(error)
      const errBox = document.createElement('pre')
      errBox.style.cssText =
        'margin:0;padding:10px 12px;border-radius:6px;background:rgba(220,38,38,0.08);color:var(--danger,#dc2626);font-size:12px;white-space:pre-wrap;width:100%;'
      errBox.textContent = `Mermaid 语法错误：${message}`
      stage.innerHTML = ''
      stage.appendChild(errBox)
    }
  }

  void render(initialCtx)

  return {
    async update(nextCtx: MarkdownBlockContext) {
      await render(nextCtx)
    },
    destroy() {
      destroyed = true
      currentSvg = ''
      currentSource = ''
      container.innerHTML = ''
    },
  }
}

export class V5MermaidPlugin extends Plugin {
  async onload() {
    const commands: Record<string, { run(ctx: MarkdownBlockCommandContext): void }> = {}
    for (const tpl of MERMAID_TEMPLATES) {
      commands[tpl.command] = {
        run(ctx) {
          ctx.insertText(`\n${tpl.snippet}\n`)
          ctx.focus()
        },
      }
    }

    this.registerMarkdownBlock({
      id: 'mermaid',
      lang: ['mermaid'],
      toolbar: [
        {
          id: 'insert-mermaid',
          command: 'insert-mermaid',
          label: 'Mermaid 流程图',
          icon: 'flowchart',
          group: 'insert',
          order: 62,
        },
      ],
      slash: MERMAID_TEMPLATES.map(tpl => ({
        id: tpl.id,
        title: tpl.title,
        command: tpl.command,
        keywords: tpl.keywords,
        order: tpl.order,
      })),
      commands,
      mount(container, ctx) {
        return mountMermaidBlock(container, ctx)
      },
    })
  }
}
