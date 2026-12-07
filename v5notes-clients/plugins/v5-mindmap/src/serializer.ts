import type { EditorOutlineEntry } from '@v5notes/vault-plugin-api'

export const MINDMAP_SCHEMA_VERSION = 1

export type MindMapLayout =
  | 'logicalStructure'
  | 'mindMap'
  | 'organizationStructure'
  | 'catalogOrganization'
  | 'timeline'
  | 'fishbone'

export interface MindMapNodeData {
  text: string
  uid?: string
  expand?: boolean
  image?: string
  imageTitle?: string
  imageSize?: { width: number; height: number }
  hyperlink?: string
  hyperlinkTitle?: string
  note?: string
  tag?: string[]
  [key: string]: unknown
}

export interface MindMapNode {
  data: MindMapNodeData
  children?: MindMapNode[]
}

export interface MindMapThemeState {
  template: string
  config: Record<string, unknown>
}

export interface MindMapDocument {
  schemaVersion: number
  layout: MindMapLayout
  theme: MindMapThemeState
  root: MindMapNode
  view?: Record<string, unknown> | null
}

export const SUPPORTED_LAYOUTS: readonly { id: MindMapLayout; label: string }[] = [
  { id: 'logicalStructure', label: '逻辑结构图' },
  { id: 'mindMap', label: '思维导图' },
  { id: 'organizationStructure', label: '组织结构图' },
  { id: 'catalogOrganization', label: '目录组织图' },
  { id: 'timeline', label: '时间轴' },
  { id: 'fishbone', label: '鱼骨图' },
]

export function createDefaultMindMap(title = '中心主题'): MindMapDocument {
  const rootText = title.trim() || '中心主题'
  return {
    schemaVersion: MINDMAP_SCHEMA_VERSION,
    layout: 'logicalStructure',
    theme: {
      template: 'default',
      config: {},
    },
    root: {
      data: { text: rootText },
      children: [
        { data: { text: '分支主题 1' }, children: [] },
        { data: { text: '分支主题 2' }, children: [] },
      ],
    },
  }
}

export function initialMindMapContent(): string {
  return serializeMindMapDocument(createDefaultMindMap('{title}'))
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function normalizeNode(raw: unknown): MindMapNode | null {
  if (!isPlainObject(raw)) return null
  const dataRaw = raw.data
  if (!isPlainObject(dataRaw)) return null
  const text = typeof dataRaw.text === 'string' ? dataRaw.text : String(dataRaw.text ?? '')
  const childrenRaw = Array.isArray(raw.children) ? raw.children : []
  const children: MindMapNode[] = []
  for (const child of childrenRaw) {
    const normalized = normalizeNode(child)
    if (normalized) children.push(normalized)
  }
  return {
    data: { ...dataRaw, text },
    children,
  }
}

function isValidLayout(value: unknown): value is MindMapLayout {
  return typeof value === 'string' && SUPPORTED_LAYOUTS.some((item) => item.id === value)
}

export type ParseMindMapResult =
  | { ok: true; doc: MindMapDocument }
  | { ok: false; error: string }

/**
 * 解析 .mind 文本内容：
 * - 空白内容返回默认导图；
 * - 合法 JSON（带 root 字段，或直接就是 root 节点）返回标准化文档；
 * - 损坏 JSON 返回错误，避免静默覆盖用户数据。
 */
export function parseMindMapDocument(raw: string): ParseMindMapResult {
  const trimmed = raw.trim()
  if (!trimmed) {
    return { ok: true, doc: createDefaultMindMap() }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { ok: false, error: `思维导图 JSON 解析失败：${message}` }
  }
  if (!isPlainObject(parsed)) {
    return { ok: false, error: '思维导图文件内容必须是 JSON 对象' }
  }

  const rootCandidate = isPlainObject(parsed.root) ? parsed.root : parsed
  const root = normalizeNode(rootCandidate)
  if (!root) {
    return { ok: false, error: '思维导图缺少有效的根节点（root.data）' }
  }

  const layout: MindMapLayout = isValidLayout(parsed.layout) ? parsed.layout : 'logicalStructure'
  const themeRaw = isPlainObject(parsed.theme) ? parsed.theme : {}
  const theme: MindMapThemeState = {
    template: typeof themeRaw.template === 'string' && themeRaw.template ? themeRaw.template : 'default',
    config: isPlainObject(themeRaw.config) ? { ...themeRaw.config } : {},
  }
  const view = isPlainObject(parsed.view) ? { ...parsed.view } : null

  return {
    ok: true,
    doc: {
      schemaVersion: MINDMAP_SCHEMA_VERSION,
      layout,
      theme,
      root,
      ...(view ? { view } : {}),
    },
  }
}

export function serializeMindMapDocument(doc: MindMapDocument): string {
  const payload: MindMapDocument = {
    schemaVersion: MINDMAP_SCHEMA_VERSION,
    layout: isValidLayout(doc.layout) ? doc.layout : 'logicalStructure',
    theme: {
      template: doc.theme?.template || 'default',
      config: isPlainObject(doc.theme?.config) ? doc.theme.config : {},
    },
    root: doc.root,
  }
  if (doc.view && isPlainObject(doc.view)) {
    payload.view = doc.view
  }
  return JSON.stringify(payload, null, 2) + '\n'
}

/** 去除简单 HTML 标签（兼容富文本节点），提取纯文本。 */
export function stripHtmlText(text: string): string {
  return text
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim()
}

export interface IndexedMindMapNode {
  index: number
  depth: number
  text: string
  uid?: string
}

/** 深度优先遍历导图节点，生成大纲索引列表。 */
export function flattenMindMapNodes(root: MindMapNode): IndexedMindMapNode[] {
  const result: IndexedMindMapNode[] = []
  let index = 0
  const walk = (node: MindMapNode, depth: number) => {
    const plain = stripHtmlText(node.data?.text ?? '') || '未命名节点'
    result.push({
      index,
      depth: Math.min(6, depth),
      text: plain,
      uid: typeof node.data?.uid === 'string' ? node.data.uid : undefined,
    })
    index += 1
    for (const child of node.children ?? []) {
      walk(child, depth + 1)
    }
  }
  walk(root, 1)
  return result
}

/** 转换为宿主右侧大纲面板使用的 EditorOutlineEntry[]。 */
export function extractOutline(root: MindMapNode): EditorOutlineEntry[] {
  return flattenMindMapNodes(root).map((item) => ({
    depth: item.depth,
    text: item.text,
    start: item.index,
  }))
}

/** 将导图树转换为 Markdown 大纲文本（便于导出和复用）。 */
export function mindMapToMarkdown(root: MindMapNode): string {
  const lines: string[] = []
  const walk = (node: MindMapNode, depth: number) => {
    const text = stripHtmlText(node.data?.text ?? '') || '未命名节点'
    if (depth === 1) {
      lines.push(`# ${text}`, '')
    } else if (depth === 2) {
      lines.push(`## ${text}`, '')
    } else if (depth === 3) {
      lines.push(`### ${text}`, '')
    } else {
      const indent = '  '.repeat(depth - 4)
      lines.push(`${indent}- ${text}`)
    }
    for (const child of node.children ?? []) {
      walk(child, depth + 1)
    }
    if (depth === 3) lines.push('')
  }
  walk(root, 1)
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n'
}

/** 深拷贝节点树，并对节点上的图片 URL 应用映射函数（相对路径 <-> 展示 URL）。 */
export function mapNodeImages(
  node: MindMapNode,
  mapper: (image: string, data: MindMapNodeData) => { image: string; vaultPath?: string },
): MindMapNode {
  const nextData: MindMapNodeData = { ...node.data }
  if (typeof nextData.image === 'string' && nextData.image.trim()) {
    const mapped = mapper(nextData.image, nextData)
    nextData.image = mapped.image
    if (mapped.vaultPath !== undefined) {
      nextData._vaultImagePath = mapped.vaultPath
    } else if ('_vaultImagePath' in nextData) {
      delete nextData._vaultImagePath
    }
  }
  const nextChildren = (node.children ?? []).map((child) => mapNodeImages(child, mapper))
  return { data: nextData, children: nextChildren }
}

/** 持久化前把展示用 asset URL 还原回 vault 相对路径，避免把临时 URL 写入文件。 */
export function restoreVaultImagePaths(root: MindMapNode): MindMapNode {
  return mapNodeImages(root, (image, data) => {
    const saved = typeof data._vaultImagePath === 'string' ? data._vaultImagePath : ''
    return { image: saved || image, vaultPath: undefined }
  })
}

/** 判断图片路径是否为库内相对路径（非 http/https/data/blob）。 */
export function isVaultRelativeImage(source: string): boolean {
  const trimmed = source.trim()
  if (!trimmed) return false
  return !/^(https?:|data:|blob:|asset:|tauri:)/i.test(trimmed)
}
