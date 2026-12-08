import type { AiGenerationMode } from './types'

export const VALID_MINDMAP_LAYOUTS = new Set([
  'logicalStructure',
  'mindMap',
  'organizationStructure',
  'catalogOrganization',
  'timeline',
  'fishbone',
])

export interface MindMapNode {
  data: { text: string; [key: string]: unknown }
  children?: MindMapNode[]
}

export interface MindMapDocument {
  schemaVersion: 1
  layout: string
  theme: { template: string; config: Record<string, unknown> }
  root: MindMapNode
}

export interface ExtractedArtifact {
  kind: 'markdown' | 'mindmap-file' | 'mindmap-block' | 'mermaid'
  title: string
  payload: string
  valid: boolean
  warning?: string
}

/** Extract the first fenced block matching any of the provided languages. */
export function extractFencedBlock(raw: string, langs: string[]): string | null {
  const escaped = langs.map(l => l.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
  const re = new RegExp(`\`\`\`(?:${escaped})\\s*\\r?\\n([\\s\\S]*?)\`\`\``, 'i')
  const match = raw.match(re)
  return match ? match[1].trim() : null
}

function normalizeMindMapNode(raw: unknown): MindMapNode | null {
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Record<string, unknown>
  let text = ''
  if (record.data && typeof record.data === 'object') {
    const dataText = (record.data as Record<string, unknown>).text
    if (typeof dataText === 'string') text = dataText.trim()
  } else if (typeof record.text === 'string') {
    text = record.text.trim()
  } else if (typeof record.title === 'string') {
    text = record.title.trim()
  }
  if (!text) text = '未命名节点'

  const baseData: { text: string; [key: string]: unknown } =
    record.data && typeof record.data === 'object'
      ? { ...(record.data as Record<string, unknown>), text }
      : { text }

  const rawChildren = Array.isArray(record.children) ? record.children : []
  const children = rawChildren
    .map(normalizeMindMapNode)
    .filter((item): item is MindMapNode => item !== null)

  return children.length ? { data: baseData, children } : { data: baseData }
}

/** Validate and normalize a `.mind` JSON string to SimpleMindMap schemaVersion 1. */
export function normalizeMindMapDocumentJson(raw: string): {
  doc: MindMapDocument
  json: string
  title: string
} {
  const fenced = extractFencedBlock(raw, ['json', 'mind']) ?? raw.trim()
  // Also tolerate leading/trailing text around a JSON object
  const firstBrace = fenced.indexOf('{')
  const lastBrace = fenced.lastIndexOf('}')
  const candidate =
    firstBrace >= 0 && lastBrace > firstBrace ? fenced.slice(firstBrace, lastBrace + 1) : fenced

  const parsed = JSON.parse(candidate) as Record<string, unknown>
  const rawRoot = parsed.root ?? parsed
  const root = normalizeMindMapNode(rawRoot)
  if (!root) {
    throw new Error('思维导图 JSON 缺少有效的 root 节点')
  }

  const rawLayout = typeof parsed.layout === 'string' ? parsed.layout : 'logicalStructure'
  const layout = VALID_MINDMAP_LAYOUTS.has(rawLayout) ? rawLayout : 'logicalStructure'

  const rawTheme =
    parsed.theme && typeof parsed.theme === 'object'
      ? (parsed.theme as Record<string, unknown>)
      : {}
  const theme = {
    template: typeof rawTheme.template === 'string' && rawTheme.template ? rawTheme.template : 'default',
    config:
      rawTheme.config && typeof rawTheme.config === 'object' && !Array.isArray(rawTheme.config)
        ? (rawTheme.config as Record<string, unknown>)
        : {},
  }

  const doc: MindMapDocument = {
    schemaVersion: 1,
    layout,
    theme,
    root,
  }
  return {
    doc,
    json: `${JSON.stringify(doc, null, 2)}\n`,
    title: root.data.text || '思维导图',
  }
}

/** Extract and normalize an inline ```mindmap fenced block. */
export function normalizeMindMapBlock(raw: string): {
  fenced: string
  source: string
  title: string
} {
  const body = extractFencedBlock(raw, ['mindmap']) ?? raw.trim()
  const lines = body
    .split(/\r?\n/)
    .map(l => l.trimEnd())
    .filter(l => l.trim().length > 0)

  const titleLine = lines.find(l => l.trim().startsWith('#'))
  const title = titleLine ? titleLine.replace(/^#+\s*/, '').trim() || '思维导图' : '思维导图'
  const source = lines.join('\n')
  const fenced = `\`\`\`mindmap\n${source}\n\`\`\``
  return { fenced, source, title }
}

/** Extract Mermaid source from AI output and return fenced + raw source. */
export function extractMermaidSource(raw: string): {
  source: string
  fenced: string
  title: string
} {
  const body = extractFencedBlock(raw, ['mermaid']) ?? raw.trim()
  const source = body.replace(/^```mermaid\s*/i, '').replace(/```\s*$/, '').trim()
  const firstLine = source.split(/\r?\n/)[0]?.trim() || '流程图'
  const title = firstLine.startsWith('sequenceDiagram')
    ? '时序图'
    : firstLine.startsWith('erDiagram')
      ? 'ER 图'
      : firstLine.startsWith('stateDiagram')
        ? '状态图'
        : firstLine.startsWith('gantt')
          ? '甘特图'
          : '流程图'
  return {
    source,
    fenced: `\`\`\`mermaid\n${source}\n\`\`\``,
    title,
  }
}

/** Extract title from a generated Markdown note. */
export function extractMarkdownTitle(raw: string): string {
  const match = raw.match(/^#\s+(.+)$/m)
  return match ? match[1].trim() : 'AI 生成笔记'
}

/** Sanitize a title into a safe vault filename (without extension). */
export function sanitizeNoteFilename(title: string, fallback = 'AI-笔记'): string {
  const cleaned = title
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64)
  return cleaned || fallback
}

/** Validate Mermaid code via dynamic mermaid.parse() (returns null when valid, or error string). */
export async function validateMermaidSyntax(source: string): Promise<string | null> {
  if (!source.trim()) return 'Mermaid 代码为空'
  try {
    const mod = await import('mermaid')
    const mermaid = mod.default ?? mod
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict' })
    await mermaid.parse(source)
    return null
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

/** Parse assistant response into a structured artifact based on active generation mode. */
export async function extractArtifactFromResponse(
  mode: AiGenerationMode,
  raw: string,
): Promise<ExtractedArtifact | undefined> {
  if (mode === 'chat') {
    const mermaid = extractFencedBlock(raw, ['mermaid'])
    if (mermaid) {
      const err = await validateMermaidSyntax(mermaid)
      return {
        kind: 'mermaid',
        title: '流程图',
        payload: `\`\`\`mermaid\n${mermaid}\n\`\`\``,
        valid: err === null,
        warning: err ?? undefined,
      }
    }
    const mindmap = extractFencedBlock(raw, ['mindmap'])
    if (mindmap) {
      const norm = normalizeMindMapBlock(`\`\`\`mindmap\n${mindmap}\n\`\`\``)
      return {
        kind: 'mindmap-block',
        title: norm.title,
        payload: norm.fenced,
        valid: true,
      }
    }
    return undefined
  }

  if (mode === 'markdown') {
    const cleaned = extractFencedBlock(raw, ['markdown', 'md']) ?? raw.trim()
    return {
      kind: 'markdown',
      title: extractMarkdownTitle(cleaned),
      payload: cleaned,
      valid: cleaned.length > 0,
    }
  }

  if (mode === 'mindmap-file') {
    try {
      const norm = normalizeMindMapDocumentJson(raw)
      return {
        kind: 'mindmap-file',
        title: norm.title,
        payload: norm.json,
        valid: true,
      }
    } catch (error) {
      return {
        kind: 'mindmap-file',
        title: '思维导图',
        payload: raw.trim(),
        valid: false,
        warning: error instanceof Error ? error.message : String(error),
      }
    }
  }

  if (mode === 'mindmap-block') {
    const norm = normalizeMindMapBlock(raw)
    return {
      kind: 'mindmap-block',
      title: norm.title,
      payload: norm.fenced,
      valid: norm.source.length > 0,
    }
  }

  if (mode === 'mermaid') {
    const ext = extractMermaidSource(raw)
    const err = await validateMermaidSyntax(ext.source)
    return {
      kind: 'mermaid',
      title: ext.title,
      payload: ext.fenced,
      valid: err === null,
      warning: err ?? undefined,
    }
  }

  return undefined
}
