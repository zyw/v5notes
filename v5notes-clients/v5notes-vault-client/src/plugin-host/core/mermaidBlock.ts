import {
  Plugin,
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

const DEFAULT_MERMAID_SNIPPET = [
  '```mermaid',
  'flowchart TD',
  '  A["开始"] --> B{"是否已配置？"}',
  '  B -- "是" --> C["执行任务"]',
  '  B -- "否" --> D["打开设置"]',
  '  C --> E["完成"]',
  '  D --> C',
  '```',
].join('\n')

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

export async function renderMermaidToSvg(source: string, themeName: string): Promise<string> {
  const trimmed = source.trim()
  if (!trimmed) return ''
  const mod = await import('mermaid')
  const mermaid = mod.default ?? mod
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: resolveMermaidTheme(themeName),
    flowchart: { htmlLabels: true, curve: 'basis' },
  })
  renderCounter += 1
  const id = `v5_mermaid_${renderCounter}_${Math.random().toString(36).slice(2, 7)}`
  const { svg } = await mermaid.render(id, trimmed)
  return svg
}

function downloadSvg(svg: string, filename = 'mermaid-diagram.svg'): void {
  if (typeof document === 'undefined' || !svg) return
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function mountMermaidBlock(container: HTMLElement, initialCtx: MarkdownBlockContext): MarkdownBlockHandle {
  let destroyed = false
  let currentSvg = ''
  let renderSeq = 0

  container.classList.add('v5-mermaid-host')
  container.innerHTML = ''

  const toolbar = document.createElement('div')
  toolbar.className = 'v5-mermaid-toolbar'
  toolbar.style.cssText =
    'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 10px;border-bottom:1px solid var(--line, #e5e7eb);font-size:11px;color:var(--muted, #6b7280);'

  const label = document.createElement('span')
  label.textContent = 'Mermaid 图表'
  label.style.fontWeight = '600'

  const actions = document.createElement('div')
  actions.style.cssText = 'display:flex;gap:6px;align-items:center;'

  const copyBtn = document.createElement('button')
  copyBtn.type = 'button'
  copyBtn.textContent = '复制 SVG'
  copyBtn.style.cssText =
    'border:1px solid var(--line, #d1d5db);background:transparent;color:inherit;border-radius:5px;padding:2px 8px;font-size:11px;cursor:pointer;'
  copyBtn.addEventListener('click', () => {
    if (!currentSvg) return
    void navigator.clipboard?.writeText(currentSvg).then(() => {
      copyBtn.textContent = '已复制'
      setTimeout(() => {
        copyBtn.textContent = '复制 SVG'
      }, 1400)
    })
  })

  const exportBtn = document.createElement('button')
  exportBtn.type = 'button'
  exportBtn.textContent = '导出 SVG'
  exportBtn.style.cssText = copyBtn.style.cssText
  exportBtn.addEventListener('click', () => {
    if (!currentSvg) return
    downloadSvg(currentSvg)
  })

  actions.append(copyBtn, exportBtn)
  toolbar.append(label, actions)

  const stage = document.createElement('div')
  stage.className = 'v5-mermaid-stage'
  stage.style.cssText =
    'padding:14px 12px;overflow:auto;display:flex;justify-content:center;align-items:center;min-height:80px;'

  container.append(toolbar, stage)

  async function render(ctx: MarkdownBlockContext) {
    const seq = ++renderSeq
    const src = ctx.source.trim()
    if (!src) {
      currentSvg = ''
      stage.innerHTML = '<div style="font-size:12px;color:var(--muted,#6b7280);">空 Mermaid 代码块</div>'
      return
    }
    try {
      const svg = await renderMermaidToSvg(src, ctx.theme)
      if (destroyed || seq !== renderSeq || ctx.signal.aborted) return
      currentSvg = svg
      stage.innerHTML = svg
      const svgEl = stage.querySelector('svg')
      if (svgEl) {
        svgEl.style.maxWidth = '100%'
        svgEl.style.height = 'auto'
      }
    } catch (error) {
      if (destroyed || seq !== renderSeq || ctx.signal.aborted) return
      currentSvg = ''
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
      container.innerHTML = ''
    },
  }
}

export class V5MermaidPlugin extends Plugin {
  async onload() {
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
      slash: [
        {
          id: 'mermaid',
          title: 'Mermaid 流程图',
          command: 'insert-mermaid',
          keywords: ['mermaid', 'flowchart', 'sequence', 'diagram', '流程图', '时序图', '图表'],
          order: 62,
        },
      ],
      commands: {
        'insert-mermaid': {
          run(ctx) {
            ctx.insertText(`\n${DEFAULT_MERMAID_SNIPPET}\n`)
            ctx.focus()
          },
        },
      },
      mount(container, ctx) {
        return mountMermaidBlock(container, ctx)
      },
    })
  }
}
