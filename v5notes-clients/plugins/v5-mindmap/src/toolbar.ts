import { SUPPORTED_LAYOUTS, type MindMapLayout } from './serializer'
import { SUPPORTED_THEMES, type MindMapThemeId } from './themeBridge'
import type { MindMapExportFormat } from './exportHelper'

export interface ToolbarActions {
  onUndo: () => void
  onRedo: () => void
  onAddChild: () => void
  onAddSibling: () => void
  onRemoveNode: () => void
  onPickImage?: () => void
  onChangeLayout: (layout: MindMapLayout) => void
  onChangeTheme: (theme: MindMapThemeId) => void
  onFitView: () => void
  onZoomIn: () => void
  onZoomOut: () => void
  onResetZoom: () => void
  onExpandAll: () => void
  onCollapseAll: () => void
  onExport: (format: MindMapExportFormat) => void
}

export interface ToolbarController {
  element: HTMLElement
  setHistoryState: (canUndo: boolean, canRedo: boolean) => void
  setSelectionState: (hasActiveNode: boolean, isRootOnly: boolean) => void
  setZoomPercent: (percent: number) => void
  setLayout: (layout: MindMapLayout) => void
  setTheme: (theme: MindMapThemeId) => void
  closeMenus: () => void
  destroy: () => void
}

const ICONS = {
  undo: '<svg viewBox="0 0 24 24"><path d="M9 14 4 9l5-5"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg>',
  redo: '<svg viewBox="0 0 24 24"><path d="m15 14 5-5-5-5"/><path d="M4 20v-7a4 4 0 0 1 4-4h12"/></svg>',
  child: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="7" height="6" rx="1.5"/><rect x="14" y="14" width="7" height="6" rx="1.5"/><path d="M6.5 10v5a2 2 0 0 0 2 2H14"/></svg>',
  sibling: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="6" rx="1.5"/><rect x="4" y="14" width="16" height="6" rx="1.5"/></svg>',
  remove: '<svg viewBox="0 0 24 24"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg>',
  image: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m21 15-5-5L5 20"/></svg>',
  layout: '<svg viewBox="0 0 24 24"><rect x="3" y="9" width="6" height="6" rx="1.5"/><rect x="15" y="4" width="6" height="5" rx="1.5"/><rect x="15" y="15" width="6" height="5" rx="1.5"/><path d="M9 12h3m0-5.5V17.5m0-11h3m-3 11h3"/></svg>',
  theme: '<svg viewBox="0 0 24 24"><circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/></svg>',
  fit: '<svg viewBox="0 0 24 24"><path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M16 3h3a2 2 0 0 1 2 2v3"/><path d="M8 21H5a2 2 0 0 1-2-2v-3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/></svg>',
  zoomOut: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.35-4.35"/><path d="M8 11h6"/></svg>',
  zoomIn: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.35-4.35"/><path d="M11 8v6M8 11h6"/></svg>',
  expand: '<svg viewBox="0 0 24 24"><path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/></svg>',
  export: '<svg viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/></svg>',
} as const

function createIconButton(opts: {
  icon: string
  label: string
  title?: string
  editOnly?: boolean
  onClick: () => void
}): HTMLButtonElement {
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.className = opts.editOnly ? 'v5mm-btn v5mm-edit-only' : 'v5mm-btn'
  btn.setAttribute('aria-label', opts.label)
  btn.title = opts.title ?? opts.label
  btn.innerHTML = opts.icon
  btn.addEventListener('click', (event) => {
    event.stopPropagation()
    opts.onClick()
  })
  return btn
}

function createSeparator(editOnly = false): HTMLSpanElement {
  const sep = document.createElement('span')
  sep.className = editOnly ? 'v5mm-sep v5mm-edit-only' : 'v5mm-sep'
  sep.setAttribute('aria-hidden', 'true')
  return sep
}

export function createMindMapToolbar(actions: ToolbarActions): ToolbarController {
  const bar = document.createElement('div')
  bar.className = 'v5mm-toolbar'
  bar.setAttribute('role', 'toolbar')
  bar.setAttribute('aria-label', '思维导图工具条')

  const undoBtn = createIconButton({
    icon: ICONS.undo,
    label: '撤销',
    title: '撤销 (⌘Z)',
    editOnly: true,
    onClick: actions.onUndo,
  })
  const redoBtn = createIconButton({
    icon: ICONS.redo,
    label: '重做',
    title: '重做 (⇧⌘Z)',
    editOnly: true,
    onClick: actions.onRedo,
  })
  undoBtn.disabled = true
  redoBtn.disabled = true

  const addChildBtn = createIconButton({
    icon: ICONS.child,
    label: '添加子节点',
    title: '添加子节点 (Tab)',
    editOnly: true,
    onClick: actions.onAddChild,
  })
  const addSiblingBtn = createIconButton({
    icon: ICONS.sibling,
    label: '添加同级节点',
    title: '添加同级节点 (Enter)',
    editOnly: true,
    onClick: actions.onAddSibling,
  })
  const removeBtn = createIconButton({
    icon: ICONS.remove,
    label: '删除节点',
    title: '删除节点 (Delete)',
    editOnly: true,
    onClick: actions.onRemoveNode,
  })
  addChildBtn.disabled = true
  addSiblingBtn.disabled = true
  removeBtn.disabled = true

  const imageBtn = actions.onPickImage
    ? createIconButton({
        icon: ICONS.image,
        label: '插入图片',
        title: '从附件库插入图片',
        editOnly: true,
        onClick: actions.onPickImage,
      })
    : null
  if (imageBtn) imageBtn.disabled = true

  // 布局弹出菜单
  const layoutAnchor = document.createElement('div')
  layoutAnchor.className = 'v5mm-popover-anchor v5mm-edit-only'
  const layoutMenu = document.createElement('div')
  layoutMenu.className = 'v5mm-menu'
  layoutMenu.setAttribute('role', 'menu')
  const layoutButtons = new Map<MindMapLayout, HTMLButtonElement>()
  for (const item of SUPPORTED_LAYOUTS) {
    const opt = document.createElement('button')
    opt.type = 'button'
    opt.className = 'v5mm-menu-item'
    opt.setAttribute('role', 'menuitemradio')
    opt.setAttribute('aria-checked', 'false')
    opt.textContent = item.label
    opt.addEventListener('click', (event) => {
      event.stopPropagation()
      closeMenus()
      actions.onChangeLayout(item.id)
    })
    layoutButtons.set(item.id, opt)
    layoutMenu.appendChild(opt)
  }
  const layoutBtn = createIconButton({
    icon: ICONS.layout,
    label: '切换布局',
    title: '切换布局',
    editOnly: true,
    onClick: () => {
      const open = layoutMenu.getAttribute('data-open') === 'true'
      closeMenus()
      layoutMenu.setAttribute('data-open', open ? 'false' : 'true')
    },
  })
  layoutAnchor.append(layoutBtn, layoutMenu)

  // 主题样式弹出菜单
  const themeAnchor = document.createElement('div')
  themeAnchor.className = 'v5mm-popover-anchor v5mm-edit-only'
  const themeMenu = document.createElement('div')
  themeMenu.className = 'v5mm-menu v5mm-theme-menu'
  themeMenu.setAttribute('role', 'menu')
  const themeButtons = new Map<MindMapThemeId, HTMLButtonElement>()
  for (const item of SUPPORTED_THEMES) {
    const opt = document.createElement('button')
    opt.type = 'button'
    opt.className = 'v5mm-menu-item v5mm-theme-item'
    opt.setAttribute('role', 'menuitemradio')
    opt.setAttribute('aria-checked', 'false')
    opt.title = item.description

    const swatch = document.createElement('span')
    swatch.className = 'v5mm-theme-swatch'
    swatch.setAttribute('aria-hidden', 'true')
    for (const color of item.swatches) {
      const dot = document.createElement('span')
      dot.className = 'v5mm-theme-dot'
      dot.style.backgroundColor = color
      swatch.appendChild(dot)
    }

    const meta = document.createElement('span')
    meta.className = 'v5mm-theme-meta'
    const name = document.createElement('span')
    name.className = 'v5mm-theme-name'
    name.textContent = item.label
    const desc = document.createElement('span')
    desc.className = 'v5mm-theme-desc'
    desc.textContent = item.description
    meta.append(name, desc)

    opt.append(swatch, meta)
    opt.addEventListener('click', (event) => {
      event.stopPropagation()
      closeMenus()
      actions.onChangeTheme(item.id)
    })
    themeButtons.set(item.id, opt)
    themeMenu.appendChild(opt)
  }
  const themeBtn = createIconButton({
    icon: ICONS.theme,
    label: '切换主题样式',
    title: '切换主题样式',
    editOnly: true,
    onClick: () => {
      const open = themeMenu.getAttribute('data-open') === 'true'
      closeMenus()
      themeMenu.setAttribute('data-open', open ? 'false' : 'true')
    },
  })
  themeAnchor.append(themeBtn, themeMenu)

  // 视图控制
  const fitBtn = createIconButton({
    icon: ICONS.fit,
    label: '适应画布',
    title: '适应画布',
    onClick: actions.onFitView,
  })
  const zoomOutBtn = createIconButton({
    icon: ICONS.zoomOut,
    label: '缩小',
    title: '缩小',
    onClick: actions.onZoomOut,
  })
  const zoomLabelBtn = document.createElement('button')
  zoomLabelBtn.type = 'button'
  zoomLabelBtn.className = 'v5mm-btn v5mm-zoom-label'
  zoomLabelBtn.setAttribute('aria-label', '重置缩放比例')
  zoomLabelBtn.title = '点击重置为 100%'
  zoomLabelBtn.textContent = '100%'
  zoomLabelBtn.addEventListener('click', (event) => {
    event.stopPropagation()
    actions.onResetZoom()
  })
  const zoomInBtn = createIconButton({
    icon: ICONS.zoomIn,
    label: '放大',
    title: '放大',
    onClick: actions.onZoomIn,
  })

  // 展开/折叠切换
  let expandedAll = true
  const toggleExpandBtn = createIconButton({
    icon: ICONS.expand,
    label: '展开或折叠节点',
    title: '折叠/展开所有分支',
    onClick: () => {
      if (expandedAll) {
        actions.onCollapseAll()
        expandedAll = false
      } else {
        actions.onExpandAll()
        expandedAll = true
      }
    },
  })

  // 导出弹出菜单
  const exportAnchor = document.createElement('div')
  exportAnchor.className = 'v5mm-popover-anchor'
  const exportMenu = document.createElement('div')
  exportMenu.className = 'v5mm-menu'
  exportMenu.setAttribute('role', 'menu')
  const exportOptions: { format: MindMapExportFormat; label: string }[] = [
    { format: 'png', label: '导出 PNG 图片' },
    { format: 'svg', label: '导出 SVG 矢量图' },
    { format: 'md', label: '导出 Markdown 大纲' },
    { format: 'xmind', label: '导出 XMind 文件' },
    { format: 'json', label: '导出 JSON (.mind)' },
  ]
  for (const item of exportOptions) {
    const opt = document.createElement('button')
    opt.type = 'button'
    opt.className = 'v5mm-menu-item'
    opt.setAttribute('role', 'menuitem')
    opt.textContent = item.label
    opt.addEventListener('click', (event) => {
      event.stopPropagation()
      closeMenus()
      actions.onExport(item.format)
    })
    exportMenu.appendChild(opt)
  }
  const exportBtn = createIconButton({
    icon: ICONS.export,
    label: '导出思维导图',
    title: '导出思维导图',
    onClick: () => {
      const open = exportMenu.getAttribute('data-open') === 'true'
      closeMenus()
      exportMenu.setAttribute('data-open', open ? 'false' : 'true')
    },
  })
  exportAnchor.append(exportBtn, exportMenu)

  bar.append(
    undoBtn,
    redoBtn,
    createSeparator(true),
    addChildBtn,
    addSiblingBtn,
    removeBtn,
    ...(imageBtn ? [imageBtn] : []),
    layoutAnchor,
    themeAnchor,
    createSeparator(true),
    fitBtn,
    zoomOutBtn,
    zoomLabelBtn,
    zoomInBtn,
    toggleExpandBtn,
    createSeparator(false),
    exportAnchor,
  )

  function closeMenus() {
    layoutMenu.setAttribute('data-open', 'false')
    themeMenu.setAttribute('data-open', 'false')
    exportMenu.setAttribute('data-open', 'false')
  }

  const onDocumentClick = () => closeMenus()
  const onDocumentKeydown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') closeMenus()
  }
  document.addEventListener('click', onDocumentClick)
  document.addEventListener('keydown', onDocumentKeydown)

  return {
    element: bar,
    setHistoryState(canUndo, canRedo) {
      undoBtn.disabled = !canUndo
      redoBtn.disabled = !canRedo
    },
    setSelectionState(hasActiveNode, isRootOnly) {
      addChildBtn.disabled = !hasActiveNode
      addSiblingBtn.disabled = !hasActiveNode || isRootOnly
      removeBtn.disabled = !hasActiveNode || isRootOnly
      if (imageBtn) imageBtn.disabled = !hasActiveNode
    },
    setZoomPercent(percent) {
      zoomLabelBtn.textContent = `${Math.round(percent)}%`
    },
    setLayout(layout) {
      for (const [id, btn] of layoutButtons.entries()) {
        btn.setAttribute('aria-checked', id === layout ? 'true' : 'false')
      }
    },
    setTheme(theme) {
      for (const [id, btn] of themeButtons.entries()) {
        btn.setAttribute('aria-checked', id === theme ? 'true' : 'false')
      }
    },
    closeMenus,
    destroy() {
      document.removeEventListener('click', onDocumentClick)
      document.removeEventListener('keydown', onDocumentKeydown)
      bar.remove()
    },
  }
}
