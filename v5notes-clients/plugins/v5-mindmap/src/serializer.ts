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

const DEFAULT_EMBED_HEIGHT = '360px'

/** 规范化嵌入块高度，限制在 200px–900px 范围内防止撑爆页面。 */
export function normalizeEmbedHeight(raw?: string | number | null): string {
  if (raw == null) return DEFAULT_EMBED_HEIGHT
  const text = String(raw).trim()
  if (!text) return DEFAULT_EMBED_HEIGHT
  const pxMatch = /^(\d+(?:\.\d+)?)(?:px)?$/i.exec(text)
  if (pxMatch) {
    const num = Math.round(Number(pxMatch[1]))
    if (Number.isFinite(num)) {
      return `${Math.max(200, Math.min(900, num))}px`
    }
  }
  const vhMatch = /^(\d+(?:\.\d+)?)vh$/i.exec(text)
  if (vhMatch) {
    const num = Number(vhMatch[1])
    if (Number.isFinite(num) && num >= 15 && num <= 85) {
      return `${num}vh`
    }
  }
  return DEFAULT_EMBED_HEIGHT
}

/**
 * 将相对引用（如 `./arch.mind`、`../maps/a.mind`、`docs/a.mind`、`[[a.mind]]`）
 * 解析为库根相对路径（正斜杠、无首尾斜杠）；越界返回 null。
 */
export function resolveVaultRelativePath(notePath: string | null | undefined, rawTarget: string): string | null {
  let target = String(rawTarget || '').trim()
  if (!target) return null
  if (target.startsWith('[[') && target.endsWith(']]')) {
    target = target.slice(2, -2).trim()
    const pipeIdx = target.indexOf('|')
    if (pipeIdx >= 0) target = target.slice(0, pipeIdx).trim()
  }
  if (
    (target.startsWith('"') && target.endsWith('"')) ||
    (target.startsWith("'") && target.endsWith("'"))
  ) {
    target = target.slice(1, -1).trim()
  }
  try {
    target = decodeURIComponent(target)
  } catch {
    /* keep raw string if not percent-encoded */
  }
  target = target.replace(/\\/g, '/').trim()
  if (!target || /^[a-zA-Z]:/.test(target)) return null

  const isExplicitRelative = target.startsWith('./') || target.startsWith('../')
  const baseSegments: string[] = []
  if (isExplicitRelative && notePath) {
    const cleanNote = notePath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
    const parts = cleanNote.split('/').filter(Boolean)
    parts.pop() // drop active note filename
    baseSegments.push(...parts)
  }

  const rawSegments = target.replace(/^\/+/, '').split('/')
  const stack = [...baseSegments]
  for (const seg of rawSegments) {
    if (!seg || seg === '.') continue
    if (seg === '..') {
      if (stack.length === 0) return null
      stack.pop()
      continue
    }
    stack.push(seg)
  }
  return stack.length ? stack.join('/') : null
}

function cleanInlineMarkdownLabel(text: string): string {
  return text
    .trim()
    .replace(/\s+#+\s*$/, '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .trim()
}

/**
 * 将 Markdown 标题树（`#`–`######`）和/或缩进列表（`-`、`*`、`+`、`1.`）
 * 解析为 SimpleMindMap 的 MindMapNode 树结构。
 */
export function parseMarkdownToMindMap(source: string): MindMapNode | null {
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  const items: { level: number; text: string }[] = []
  let lastHeadingLevel = 0
  let listIndentUnit = 0

  for (const rawLine of lines) {
    if (!rawLine.trim()) continue

    const headingMatch = /^(#{1,6})\s+(.+?)\s*$/.exec(rawLine.trim())
    if (headingMatch) {
      const level = headingMatch[1].length
      const text = cleanInlineMarkdownLabel(headingMatch[2])
      if (text) {
        items.push({ level, text })
        lastHeadingLevel = level
      }
      continue
    }

    const listMatch = /^([ \t]*)(?:[-*+]|\d+[.)])\s+(.+?)\s*$/.exec(rawLine)
    if (listMatch) {
      const indentStr = listMatch[1].replace(/\t/g, '  ')
      const indentLen = indentStr.length
      if (indentLen > 0 && (listIndentUnit === 0 || indentLen < listIndentUnit)) {
        listIndentUnit = indentLen
      }
      const step = listIndentUnit > 0 ? listIndentUnit : 2
      const listDepth = Math.floor(indentLen / step)
      const level = (lastHeadingLevel > 0 ? lastHeadingLevel : 0) + 1 + listDepth
      const text = cleanInlineMarkdownLabel(listMatch[2])
      if (text) {
        items.push({ level, text })
      }
      continue
    }

    // 普通首行纯文本在没有标题/列表时也作为根节点兜底
    const plain = cleanInlineMarkdownLabel(rawLine)
    if (plain && items.length === 0) {
      items.push({ level: 1, text: plain })
      lastHeadingLevel = 1
    }
  }

  if (!items.length) return null

  const minLevel = Math.min(...items.map((item) => item.level))
  const topLevelCount = items.filter((item) => item.level === minLevel).length
  const virtualRoot: MindMapNode = { data: { text: '思维导图' }, children: [] }
  const stack: { level: number; node: MindMapNode }[] = [{ level: minLevel - 1, node: virtualRoot }]

  for (const item of items) {
    const node: MindMapNode = { data: { text: item.text }, children: [] }
    while (stack.length > 1 && stack[stack.length - 1].level >= item.level) {
      stack.pop()
    }
    const parent = stack[stack.length - 1].node
    parent.children = parent.children ?? []
    parent.children.push(node)
    stack.push({ level: item.level, node })
  }

  if (topLevelCount === 1 && virtualRoot.children && virtualRoot.children.length === 1) {
    return virtualRoot.children[0]
  }
  return virtualRoot
}

export type ParsedMindMapBlock =
  | {
      kind: 'file'
      target: string
      height: string
      theme?: string
      layout?: MindMapLayout
    }
  | {
      kind: 'inline'
      root: MindMapNode
      height: string
      theme: string
      layout: MindMapLayout
    }
  | { kind: 'empty' }

const DIRECTIVE_PAIR_RE = /^([a-zA-Z][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|(\S+))$/
const DIRECTIVE_TOKEN_RE = /([a-zA-Z][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|(\S+))/g
const KNOWN_DIRECTIVE_KEYS = new Set(['src', 'file', 'path', 'height', 'theme', 'layout'])

function looksLikeMindFileTarget(text: string): boolean {
  const clean = text.trim()
  if (!clean || clean.includes('\n')) return false
  if (/^\[\[[^\]]+\.mind(?:\|[^\]]+)?\]\]$/i.test(clean)) return true
  const unquoted = clean.replace(/^["']|["']$/g, '')
  return /\.mind$/i.test(unquoted) && !/^[#>\-*+]/.test(unquoted)
}

function parseDirectiveLine(line: string): Record<string, string> | null {
  const trimmed = line.trim()
  if (!trimmed || /^[#>\-*+]/.test(trimmed)) return null

  const single = DIRECTIVE_PAIR_RE.exec(trimmed)
  if (single) {
    const key = single[1].toLowerCase()
    if (!KNOWN_DIRECTIVE_KEYS.has(key)) return null
    return { [key]: single[2] ?? single[3] ?? single[4] ?? '' }
  }

  // 支持同一行多个 key=value（如 `src=a.mind height=420px`）
  const out: Record<string, string> = {}
  let consumed = ''
  let match: RegExpExecArray | null
  DIRECTIVE_TOKEN_RE.lastIndex = 0
  while ((match = DIRECTIVE_TOKEN_RE.exec(trimmed)) !== null) {
    const key = match[1].toLowerCase()
    if (!KNOWN_DIRECTIVE_KEYS.has(key)) return null
    out[key] = match[2] ?? match[3] ?? match[4] ?? ''
    consumed += match[0]
  }
  const rest = trimmed.replace(DIRECTIVE_TOKEN_RE, '').trim()
  if (!consumed || rest) return null
  return out
}

/**
 * 解析 Markdown ` ```mindmap ` 围栏代码块内容：
 * 1. JSON 对象：`{"src":"docs/arch.mind","height":"420px"}`
 * 2. 指令模式：`src=docs/arch.mind` + 可选 `height=` / `theme=` / `layout=`
 * 3. 单行裸路径：`docs/arch.mind`、`./arch.mind`、`[[arch.mind]]`
 * 4. 内联 Markdown 标题/列表树（可选前置 `height=` / `theme=` / `layout=` 指令，默认 `markmap` 彩虹下划线主题）
 */
export function parseMindMapBlockSource(source: string): ParsedMindMapBlock {
  const trimmed = source.trim()
  if (!trimmed) return { kind: 'empty' }

  // 1. JSON 格式引用
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed)
      if (isPlainObject(parsed)) {
        const src = String(parsed.src ?? parsed.file ?? parsed.path ?? '').trim()
        if (src) {
          return {
            kind: 'file',
            target: src,
            height: normalizeEmbedHeight(parsed.height as string | number | undefined),
            theme: typeof parsed.theme === 'string' && parsed.theme.trim() ? parsed.theme.trim() : undefined,
            layout: isValidLayout(parsed.layout) ? parsed.layout : undefined,
          }
        }
      }
    } catch {
      /* fall through to directive / markdown parser */
    }
  }

  // 2. 单行裸 .mind 路径
  if (looksLikeMindFileTarget(trimmed)) {
    return {
      kind: 'file',
      target: trimmed,
      height: DEFAULT_EMBED_HEIGHT,
    }
  }

  // 3. 逐行提取前置指令（src/file/path/height/theme/layout）
  const lines = trimmed.split(/\r?\n/)
  const directives: Record<string, string> = {}
  let bodyStart = 0
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim()
    if (!line) {
      bodyStart = i + 1
      continue
    }
    const parsedLine = parseDirectiveLine(line)
    if (parsedLine) {
      Object.assign(directives, parsedLine)
      bodyStart = i + 1
      continue
    }
    break
  }

  const fileTarget = (directives.src ?? directives.file ?? directives.path ?? '').trim()
  if (fileTarget) {
    return {
      kind: 'file',
      target: fileTarget,
      height: normalizeEmbedHeight(directives.height),
      theme: directives.theme?.trim() || undefined,
      layout: isValidLayout(directives.layout) ? directives.layout : undefined,
    }
  }

  // 4. 内联 Markdown 标题树 / 列表树
  const body = lines.slice(bodyStart).join('\n').trim()
  if (looksLikeMindFileTarget(body)) {
    return {
      kind: 'file',
      target: body,
      height: normalizeEmbedHeight(directives.height),
      theme: directives.theme?.trim() || undefined,
      layout: isValidLayout(directives.layout) ? directives.layout : undefined,
    }
  }

  const root = parseMarkdownToMindMap(body || trimmed)
  if (!root) return { kind: 'empty' }

  return {
    kind: 'inline',
    root,
    height: normalizeEmbedHeight(directives.height),
    theme: directives.theme?.trim() || 'markmap',
    layout: isValidLayout(directives.layout) ? directives.layout : 'logicalStructure',
  }
}
