import { escapeHtml } from './markdown'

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

export type ParseMindMapResult =
  | { ok: true; doc: MindMapDocument }
  | { ok: false; error: string }

export interface MindMapViewerController {
  updateTheme: () => void
  destroy: () => void
}

const SUPPORTED_LAYOUTS = new Set<MindMapLayout>([
  'logicalStructure',
  'mindMap',
  'organizationStructure',
  'catalogOrganization',
  'timeline',
  'fishbone',
])

const MINDMAP_ICONS = {
  zoomOut:
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/><path d="M8 11h6"/></svg>',
  zoomIn:
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/><path d="M11 8v6M8 11h6"/></svg>',
  fitView:
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V5a1 1 0 0 1 1-1h4"/><path d="M20 9V5a1 1 0 0 0-1-1h-4"/><path d="M4 15v4a1 1 0 0 0 1 1h4"/><path d="M20 15v4a1 1 0 0 1-1 1h-4"/><circle cx="12" cy="12" r="2"/></svg>',
  expandAll:
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"/></svg>',
  collapseAll:
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/></svg>',
  fullscreen:
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/></svg>',
  exitFullscreen:
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3v3a2 2 0 0 1-2 2H3"/><path d="M21 8h-3a2 2 0 0 1-2-2V3"/><path d="M3 16h3a2 2 0 0 1 2 2v3"/><path d="M16 21v-3a2 2 0 0 1 2-2h3"/></svg>',
}

export function isMindMapPath(path?: string | null): boolean {
  return /\.mind$/i.test(String(path || '').trim())
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/**
 * 嗅探无路径信息的内容（如单篇分享）是否为 V5Notes 思维导图 JSON 文档。
 * 要求必须同时包含数字型 schemaVersion 与合法 root.data 对象，避免误判普通文本。
 */
export function looksLikeMindMapContent(raw?: string | null): boolean {
  const trimmed = String(raw || '').trim()
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return false
  try {
    const parsed: unknown = JSON.parse(trimmed)
    if (!isPlainObject(parsed)) return false
    if (typeof parsed.schemaVersion !== 'number') return false
    if (!isPlainObject(parsed.root) || !isPlainObject(parsed.root.data)) return false
    return typeof parsed.root.data.text === 'string'
  } catch {
    return false
  }
}

export function isMindMapEntry(
  pathOrTitle?: string | null,
  content?: string | null,
  allowContentSniff = false,
): boolean {
  if (isMindMapPath(pathOrTitle)) return true
  return allowContentSniff && looksLikeMindMapContent(content)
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
  return typeof value === 'string' && SUPPORTED_LAYOUTS.has(value as MindMapLayout)
}

export function parseMindMapContent(raw: string): ParseMindMapResult {
  const trimmed = String(raw || '').trim()
  if (!trimmed) {
    return { ok: false, error: 'empty' }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { ok: false, error: message }
  }

  if (!isPlainObject(parsed)) {
    return { ok: false, error: 'Root value must be a JSON object' }
  }

  const rootCandidate = isPlainObject(parsed.root) ? parsed.root : parsed
  const root = normalizeNode(rootCandidate)
  if (!root) {
    return { ok: false, error: 'Missing valid root node (root.data)' }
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

export function countMindMapNodes(root: MindMapNode): number {
  let count = 1
  if (Array.isArray(root.children)) {
    for (const child of root.children) {
      count += countMindMapNodes(child)
    }
  }
  return count
}

function readCssVar(name: string, fallback: string): string {
  if (typeof document === 'undefined' || typeof getComputedStyle === 'undefined') {
    return fallback
  }
  const val = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return val || fallback
}

export type MindMapThemeId =
  | 'default'
  | 'markmap'
  | 'rainbowCurve'
  | 'minimalLine'
  | 'oceanBusiness'
  | 'warmPaper'
  | 'cyberDark'

export interface MindMapExpandBtnOptions {
  alwaysShowExpandBtn: boolean
  expandBtnSize: number
  expandBtnStyle: {
    color: string
    fill: string
    fontSize: number
    strokeColor: string
    fontColor: string
  }
  expandBtnIcon: {
    open: string
    close: string
  }
}

export interface MindMapThemeBundle {
  id: MindMapThemeId
  themeConfig: Record<string, unknown>
  rainbowLines: { open: boolean; colorsList: string[] }
  expandBtn: MindMapExpandBtnOptions
}

const MARKMAP_HOLLOW_RING_SVG =
  '<svg viewBox="0 0 16 16"><path fill-rule="evenodd" d="M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1zm0 2.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9z"/></svg>'

function buildDefaultExpandBtn(dark: boolean): MindMapExpandBtnOptions {
  return {
    alwaysShowExpandBtn: false,
    expandBtnSize: 20,
    expandBtnStyle: {
      color: '#808080',
      fill: dark ? '#232629' : '#ffffff',
      fontSize: 13,
      strokeColor: dark ? '#94a3b8' : '#333333',
      fontColor: dark ? '#e2e8f0' : '#333333',
    },
    expandBtnIcon: { open: '', close: '' },
  }
}

function buildMarkmapExpandBtn(dark: boolean): MindMapExpandBtnOptions {
  return {
    alwaysShowExpandBtn: true,
    expandBtnSize: 13,
    expandBtnStyle: {
      color: dark ? '#fb923c' : '#f97316',
      fill: dark ? '#14171a' : '#f8fafc',
      fontSize: 10,
      strokeColor: dark ? '#fb923c' : '#f97316',
      fontColor: dark ? '#fdba74' : '#ea580c',
    },
    expandBtnIcon: { open: '', close: MARKMAP_HOLLOW_RING_SVG },
  }
}

const SUPPORTED_THEME_IDS = new Set<string>([
  'default',
  'markmap',
  'rainbowCurve',
  'minimalLine',
  'oceanBusiness',
  'warmPaper',
  'cyberDark',
])

const FONT_FAMILY =
  '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif'

const MARKMAP_RAINBOW_COLORS = [
  '#f97316', '#ec4899', '#06b6d4', '#3b82f6', '#10b981', '#8b5cf6', '#8c564b', '#ef4444',
]
const XMIND_RAINBOW_COLORS = [
  '#3b82f6', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6', '#06b6d4', '#ef4444',
]
const CYBER_RAINBOW_COLORS = [
  '#38bdf8', '#a78bfa', '#34d399', '#fb7185', '#fbbf24', '#22d3ee',
]

export function normalizeMindMapThemeId(value?: string | null): MindMapThemeId {
  const key = String(value || '').trim()
  return SUPPORTED_THEME_IDS.has(key) ? (key as MindMapThemeId) : 'default'
}

export function buildMindMapThemeBundle(dark: boolean, templateId?: string): MindMapThemeBundle {
  const id = normalizeMindMapThemeId(templateId)
  if (id === 'markmap') {
    const bg = dark ? '#14171a' : '#f8fafc'
    const ink = dark ? '#e2e8f0' : '#1e293b'
    return {
      id,
      rainbowLines: { open: true, colorsList: MARKMAP_RAINBOW_COLORS },
      expandBtn: buildMarkmapExpandBtn(dark),
      themeConfig: {
        backgroundColor: bg,
        lineColor: '#f97316',
        lineWidth: 2.5,
        lineStyle: 'curve',
        rootLineKeepSameInCurve: true,
        rootLineStartPositionKeepSameInCurve: true,
        nodeUseLineStyle: true,
        paddingX: 10,
        paddingY: 5,
        root: {
          shape: 'rectangle', fillColor: dark ? '#1e242b' : '#ffffff', color: ink,
          borderColor: '#ef4444', borderWidth: 2, fontFamily: FONT_FAMILY,
          fontSize: 17, fontWeight: '600', borderRadius: 8, gradientStyle: false,
        },
        second: {
          shape: 'rectangle', fillColor: 'transparent', color: ink,
          borderColor: 'transparent', borderWidth: 0, fontFamily: FONT_FAMILY,
          fontSize: 15, fontWeight: '500', borderRadius: 4, marginX: 60, marginY: 22,
        },
        node: {
          shape: 'rectangle', fillColor: 'transparent', color: ink,
          borderColor: 'transparent', borderWidth: 0, fontFamily: FONT_FAMILY,
          fontSize: 14, fontWeight: '400', borderRadius: 4, marginX: 52, marginY: 10,
        },
        generalization: {
          shape: 'rectangle', fillColor: dark ? '#1e242b' : '#ffffff', color: ink,
          borderColor: '#f97316', borderWidth: 1.5, fontFamily: FONT_FAMILY, fontSize: 13, borderRadius: 6,
        },
      },
    }
  }
  if (id === 'rainbowCurve') {
    const bg = dark ? '#15181e' : '#ffffff'
    const panel = dark ? '#1f242d' : '#f8fafc'
    const ink = dark ? '#f1f5f9' : '#0f172a'
    const border = dark ? '#334155' : '#e2e8f0'
    return {
      id,
      rainbowLines: { open: true, colorsList: XMIND_RAINBOW_COLORS },
      expandBtn: buildDefaultExpandBtn(dark),
      themeConfig: {
        backgroundColor: bg,
        lineColor: '#3b82f6',
        lineWidth: 2.5,
        lineStyle: 'curve',
        nodeUseLineStyle: false,
        paddingX: 16,
        paddingY: 7,
        root: {
          shape: 'rectangle', fillColor: '#3b82f6', gradientStyle: true, startColor: '#2563eb',
          endColor: '#6366f1', startDir: [0, 0], endDir: [1, 1], color: '#ffffff',
          borderColor: 'transparent', borderWidth: 0, fontFamily: FONT_FAMILY,
          fontSize: 17, fontWeight: '600', borderRadius: 20,
        },
        second: {
          shape: 'rectangle', fillColor: panel, color: ink, borderColor: border, borderWidth: 1.5,
          fontFamily: FONT_FAMILY, fontSize: 14, fontWeight: '500', borderRadius: 12, marginX: 76, marginY: 28,
        },
        node: {
          shape: 'rectangle', fillColor: 'transparent', color: ink, borderColor: 'transparent', borderWidth: 0,
          fontFamily: FONT_FAMILY, fontSize: 13.5, fontWeight: '400', borderRadius: 6, marginX: 48, marginY: 8,
        },
        generalization: {
          shape: 'rectangle', fillColor: panel, color: ink, borderColor: '#6366f1',
          borderWidth: 1.5, fontFamily: FONT_FAMILY, fontSize: 13, borderRadius: 10,
        },
      },
    }
  }
  if (id === 'minimalLine') {
    const bg = dark ? '#161718' : '#fcfcfd'
    const ink = dark ? '#e5e7eb' : '#1f2937'
    const lineColor = dark ? '#6b7280' : '#64748b'
    return {
      id,
      rainbowLines: { open: false, colorsList: [] },
      expandBtn: buildDefaultExpandBtn(dark),
      themeConfig: {
        backgroundColor: bg,
        lineColor,
        lineWidth: 1.75,
        lineStyle: 'curve',
        rootLineKeepSameInCurve: true,
        rootLineStartPositionKeepSameInCurve: true,
        nodeUseLineStyle: true,
        paddingX: 10,
        paddingY: 5,
        root: {
          shape: 'rectangle', fillColor: dark ? '#f3f4f6' : '#111827', color: dark ? '#111827' : '#ffffff',
          borderColor: 'transparent', borderWidth: 0, fontFamily: FONT_FAMILY,
          fontSize: 16, fontWeight: '600', borderRadius: 6, gradientStyle: false,
        },
        second: {
          shape: 'rectangle', fillColor: 'transparent', color: ink, borderColor: 'transparent', borderWidth: 0,
          fontFamily: FONT_FAMILY, fontSize: 14.5, fontWeight: '500', borderRadius: 4, marginX: 58, marginY: 20,
        },
        node: {
          shape: 'rectangle', fillColor: 'transparent', color: dark ? '#cbd5e1' : '#374151',
          borderColor: 'transparent', borderWidth: 0, fontFamily: FONT_FAMILY,
          fontSize: 13.5, fontWeight: '400', borderRadius: 4, marginX: 48, marginY: 8,
        },
        generalization: {
          shape: 'rectangle', fillColor: dark ? '#22252a' : '#f1f5f9', color: ink,
          borderColor: lineColor, borderWidth: 1, fontFamily: FONT_FAMILY, fontSize: 13, borderRadius: 4,
        },
      },
    }
  }
  if (id === 'oceanBusiness') {
    const bg = dark ? '#0f172a' : '#f4f7fb'
    const secondBg = dark ? '#1e293b' : '#eff6ff'
    const ink = dark ? '#e2e8f0' : '#0f172a'
    return {
      id,
      rainbowLines: { open: false, colorsList: [] },
      expandBtn: buildDefaultExpandBtn(dark),
      themeConfig: {
        backgroundColor: bg,
        lineColor: dark ? '#60a5fa' : '#3b82f6',
        lineWidth: 2,
        lineStyle: 'straight',
        lineRadius: 8,
        nodeUseLineStyle: false,
        paddingX: 16,
        paddingY: 7,
        root: {
          shape: 'rectangle', fillColor: '#1d4ed8', gradientStyle: true, startColor: '#1e40af',
          endColor: '#2563eb', startDir: [0, 0], endDir: [1, 0], color: '#ffffff',
          borderColor: '#1d4ed8', borderWidth: 0, fontFamily: FONT_FAMILY, fontSize: 16, fontWeight: '600', borderRadius: 8,
        },
        second: {
          shape: 'rectangle', fillColor: secondBg, color: dark ? '#dbeafe' : '#1e3a8a',
          borderColor: dark ? '#3b82f6' : '#93c5fd', borderWidth: 1.5, fontFamily: FONT_FAMILY,
          fontSize: 14, fontWeight: '600', borderRadius: 6, marginX: 80, marginY: 30,
        },
        node: {
          shape: 'rectangle', fillColor: dark ? '#172033' : '#ffffff', color: ink,
          borderColor: dark ? '#334155' : '#cbd5e1', borderWidth: 1, fontFamily: FONT_FAMILY,
          fontSize: 13, fontWeight: '400', borderRadius: 5, marginX: 48, marginY: 10,
        },
        generalization: {
          shape: 'rectangle', fillColor: secondBg, color: ink, borderColor: '#2563eb',
          borderWidth: 1.5, fontFamily: FONT_FAMILY, fontSize: 13, borderRadius: 6,
        },
      },
    }
  }
  if (id === 'warmPaper') {
    const bg = dark ? '#211c17' : '#fdf6ec'
    const secondBg = dark ? '#2d261f' : '#fffaf2'
    const ink = dark ? '#f3e7d8' : '#3d2c20'
    return {
      id,
      rainbowLines: { open: false, colorsList: [] },
      expandBtn: buildDefaultExpandBtn(dark),
      themeConfig: {
        backgroundColor: bg,
        lineColor: dark ? '#c49066' : '#b5835a',
        lineWidth: 2,
        lineStyle: 'curve',
        nodeUseLineStyle: false,
        paddingX: 16,
        paddingY: 7,
        root: {
          shape: 'rectangle', fillColor: '#c2593f', gradientStyle: false, color: '#fffaf2',
          borderColor: '#c2593f', borderWidth: 0, fontFamily: FONT_FAMILY, fontSize: 16, fontWeight: '600', borderRadius: 14,
        },
        second: {
          shape: 'rectangle', fillColor: secondBg, color: ink, borderColor: dark ? '#6e5642' : '#e2c7a8',
          borderWidth: 1.5, fontFamily: FONT_FAMILY, fontSize: 14, fontWeight: '500', borderRadius: 10, marginX: 74, marginY: 28,
        },
        node: {
          shape: 'rectangle', fillColor: 'transparent', color: dark ? '#dfd0be' : '#574030',
          borderColor: 'transparent', borderWidth: 0, fontFamily: FONT_FAMILY,
          fontSize: 13.5, fontWeight: '400', borderRadius: 6, marginX: 48, marginY: 8,
        },
        generalization: {
          shape: 'rectangle', fillColor: secondBg, color: ink, borderColor: '#c2593f',
          borderWidth: 1.5, fontFamily: FONT_FAMILY, fontSize: 13, borderRadius: 8,
        },
      },
    }
  }
  if (id === 'cyberDark') {
    return {
      id,
      rainbowLines: { open: true, colorsList: CYBER_RAINBOW_COLORS },
      expandBtn: buildDefaultExpandBtn(true),
      themeConfig: {
        backgroundColor: '#0f172a',
        lineColor: '#38bdf8',
        lineWidth: 2.25,
        lineStyle: 'curve',
        nodeUseLineStyle: false,
        paddingX: 16,
        paddingY: 7,
        root: {
          shape: 'rectangle', fillColor: '#0284c7', gradientStyle: true, startColor: '#0284c7',
          endColor: '#6366f1', startDir: [0, 0], endDir: [1, 1], color: '#f8fafc',
          borderColor: '#38bdf8', borderWidth: 1.5, fontFamily: FONT_FAMILY, fontSize: 16.5, fontWeight: '600', borderRadius: 14,
        },
        second: {
          shape: 'rectangle', fillColor: '#1e293b', color: '#f1f5f9', borderColor: '#334155',
          borderWidth: 1.5, fontFamily: FONT_FAMILY, fontSize: 14, fontWeight: '500', borderRadius: 10, marginX: 76, marginY: 28,
        },
        node: {
          shape: 'rectangle', fillColor: 'transparent', color: '#cbd5e1', borderColor: 'transparent',
          borderWidth: 0, fontFamily: FONT_FAMILY, fontSize: 13.5, fontWeight: '400', borderRadius: 6, marginX: 48, marginY: 8,
        },
        generalization: {
          shape: 'rectangle', fillColor: '#1e293b', color: '#e2e8f0', borderColor: '#a78bfa',
          borderWidth: 1.5, fontFamily: FONT_FAMILY, fontSize: 13, borderRadius: 8,
        },
      },
    }
  }

  const bg = readCssVar('--panel', dark ? '#181a1b' : '#faf9f6')
  const panel = readCssVar('--bg', dark ? '#232629' : '#ffffff')
  const ink = readCssVar('--ink', dark ? '#e8eaed' : '#24292e')
  const line = readCssVar('--line', dark ? '#3c4248' : '#cbd5e1')
  const accent = readCssVar('--accent', dark ? '#7ab390' : '#2f6f4e')
  const accentInk = readCssVar('--accent-ink', '#ffffff')

  return {
    id: 'default',
    rainbowLines: { open: false, colorsList: [] },
    expandBtn: buildDefaultExpandBtn(dark),
    themeConfig: {
      backgroundColor: bg,
      lineColor: dark ? '#64748b' : '#94a3b8',
      lineWidth: 2,
      lineStyle: 'straight',
      lineRadius: 5,
      nodeUseLineStyle: false,
      root: {
        fillColor: accent,
        color: accentInk,
        borderColor: accent,
        borderWidth: 0,
        fontFamily: FONT_FAMILY,
        fontSize: 16,
        fontWeight: '600',
        borderRadius: 8,
      },
      second: {
        fillColor: panel,
        color: ink,
        borderColor: line,
        borderWidth: 1,
        fontFamily: FONT_FAMILY,
        fontSize: 14,
        fontWeight: '500',
        borderRadius: 6,
      },
      node: {
        fillColor: 'transparent',
        color: ink,
        fontFamily: FONT_FAMILY,
        fontSize: 13,
        borderRadius: 4,
      },
      generalization: {
        fillColor: panel,
        color: ink,
        borderColor: accent,
        borderWidth: 1,
        fontFamily: FONT_FAMILY,
        fontSize: 13,
        borderRadius: 4,
      },
    },
  }
}

export function buildMindMapThemeConfig(dark: boolean, templateId?: string): Record<string, unknown> {
  return buildMindMapThemeBundle(dark, templateId).themeConfig
}

export function renderMindMapShell(content: string): { html: string; parsed: ParseMindMapResult } {
  const parsed = parseMindMapContent(content)
  if (!parsed.ok) {
    if (parsed.error === 'empty') {
      return {
        parsed,
        html: '<div class="pub-mindmap-empty">该思维导图暂无内容</div>',
      }
    }
    return {
      parsed,
      html: `
        <div class="pub-mindmap-fallback">
          <div class="pub-mindmap-fallback-alert" role="alert">思维导图解析失败：${escapeHtml(parsed.error)}</div>
          <pre class="pub-mindmap-fallback-code">${escapeHtml(content)}</pre>
        </div>
      `,
    }
  }

  return {
    parsed,
    html: `
      <div class="pub-mindmap-shell" id="pub-mindmap-shell">
        <div class="pub-mindmap-stage">
          <div class="pub-mindmap-loading" id="pub-mindmap-loading">正在渲染思维导图…</div>
          <div class="pub-mindmap-canvas" id="pub-mindmap-canvas"></div>
          <div class="pub-mindmap-toolbar" id="pub-mindmap-toolbar" aria-label="思维导图操作栏">
            <button type="button" class="pub-mindmap-tool-btn" data-mm-action="zoom-out" title="缩小" aria-label="缩小">${MINDMAP_ICONS.zoomOut}</button>
            <button type="button" class="pub-mindmap-tool-btn pub-mindmap-tool-zoom" data-mm-action="reset-zoom" title="重置缩放" aria-label="重置缩放">100%</button>
            <button type="button" class="pub-mindmap-tool-btn" data-mm-action="zoom-in" title="放大" aria-label="放大">${MINDMAP_ICONS.zoomIn}</button>
            <span class="pub-mindmap-tool-divider" aria-hidden="true"></span>
            <button type="button" class="pub-mindmap-tool-btn" data-mm-action="fit" title="适应画布" aria-label="适应画布">${MINDMAP_ICONS.fitView}</button>
            <button type="button" class="pub-mindmap-tool-btn" data-mm-action="expand-all" title="展开全部节点" aria-label="展开全部节点">${MINDMAP_ICONS.expandAll}</button>
            <button type="button" class="pub-mindmap-tool-btn" data-mm-action="collapse-all" title="收起至一级节点" aria-label="收起至一级节点">${MINDMAP_ICONS.collapseAll}</button>
            <span class="pub-mindmap-tool-divider" aria-hidden="true"></span>
            <button type="button" class="pub-mindmap-tool-btn" data-mm-action="fullscreen" title="全屏查看" aria-label="全屏查看">${MINDMAP_ICONS.fullscreen}</button>
          </div>
        </div>
      </div>
    `,
  }
}

let pluginRegistered = false

export function mountMindMapViewer(
  shellEl: HTMLElement,
  doc: MindMapDocument,
  getIsDark: () => boolean,
): MindMapViewerController {
  const canvasEl = shellEl.querySelector<HTMLElement>('#pub-mindmap-canvas')
  const loadingEl = shellEl.querySelector<HTMLElement>('#pub-mindmap-loading')
  const zoomBtn = shellEl.querySelector<HTMLButtonElement>('[data-mm-action="reset-zoom"]')
  const fullscreenBtn = shellEl.querySelector<HTMLButtonElement>('[data-mm-action="fullscreen"]')

  let destroyed = false
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let instance: any = null
  let resizeObserver: ResizeObserver | null = null
  let resizeTimer: number | null = null
  let isFullscreen = false

  const fitView = () => {
    instance?.view?.fit?.()
  }

  const applyTheme = () => {
    if (!instance || destroyed) return
    const bundle = buildMindMapThemeBundle(getIsDark(), doc.theme.template)
    instance.opt.rainbowLinesConfig = {
      open: bundle.rainbowLines.open,
      colorsList: [...bundle.rainbowLines.colorsList],
    }
    instance.opt.alwaysShowExpandBtn = bundle.expandBtn.alwaysShowExpandBtn
    instance.opt.expandBtnSize = bundle.expandBtn.expandBtnSize
    instance.opt.expandBtnStyle = { ...bundle.expandBtn.expandBtnStyle }
    instance.opt.expandBtnIcon = { ...bundle.expandBtn.expandBtnIcon }
    if (bundle.id === 'markmap') {
      instance.setThemeConfig({ ...bundle.themeConfig, ...doc.theme.config }, true)
      instance.reRender()
    } else {
      instance.setThemeConfig({
        ...bundle.themeConfig,
        ...doc.theme.config,
      })
    }
  }

  const setFullscreen = (next: boolean) => {
    if (isFullscreen === next) return
    isFullscreen = next
    shellEl.classList.toggle('is-fullscreen', isFullscreen)
    document.body.classList.toggle('pub-mindmap-fullscreen-lock', isFullscreen)
    if (fullscreenBtn) {
      fullscreenBtn.innerHTML = isFullscreen ? MINDMAP_ICONS.exitFullscreen : MINDMAP_ICONS.fullscreen
      fullscreenBtn.title = isFullscreen ? '退出全屏 (Esc)' : '全屏查看'
      fullscreenBtn.setAttribute('aria-label', isFullscreen ? '退出全屏' : '全屏查看')
    }
    window.requestAnimationFrame(() => {
      if (destroyed || !instance) return
      instance.resize()
      fitView()
    })
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && isFullscreen) {
      setFullscreen(false)
    }
  }
  document.addEventListener('keydown', onKeyDown)

  const onToolbarClick = (e: Event) => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-mm-action]')
    if (!btn) return
    const action = btn.dataset.mmAction
    if (action === 'fullscreen') {
      setFullscreen(!isFullscreen)
      return
    }
    if (!instance) return
    if (action === 'zoom-out') {
      instance.view?.narrow?.()
    } else if (action === 'zoom-in') {
      instance.view?.enlarge?.()
    } else if (action === 'reset-zoom') {
      instance.view?.setScale?.(1)
    } else if (action === 'fit') {
      fitView()
    } else if (action === 'expand-all') {
      instance.execCommand?.('EXPAND_ALL')
      window.requestAnimationFrame(fitView)
    } else if (action === 'collapse-all') {
      instance.execCommand?.('UNEXPAND_TO_LEVEL', 1)
      window.requestAnimationFrame(fitView)
    }
  }
  shellEl.addEventListener('click', onToolbarClick)

  if (canvasEl) {
    void Promise.all([
      import('simple-mind-map'),
      import('simple-mind-map/src/plugins/AssociativeLine.js'),
      import('simple-mind-map/src/plugins/RainbowLines.js'),
    ])
      .then(([{ default: MindMap }, { default: AssociativeLine }, { default: RainbowLines }]) => {
        if (destroyed || !canvasEl.isConnected) return

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const MindMapCtor = MindMap as any
        if (!pluginRegistered) {
          pluginRegistered = true
          MindMapCtor.usePlugin(AssociativeLine).usePlugin(RainbowLines)
        }

        const bundle = buildMindMapThemeBundle(getIsDark(), doc.theme.template)
        instance = new MindMapCtor({
          el: canvasEl,
          data: doc.root,
          layout: doc.layout,
          theme: 'default',
          themeConfig: {
            ...bundle.themeConfig,
            ...doc.theme.config,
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

        instance.on('scale', (scale: number) => {
          if (zoomBtn && typeof scale === 'number' && Number.isFinite(scale)) {
            zoomBtn.textContent = `${Math.round(scale * 100)}%`
          }
        })

        if (typeof ResizeObserver !== 'undefined') {
          let hasFittedAfterSize = false
          resizeObserver = new ResizeObserver(entries => {
            const rect = entries[0]?.contentRect
            if (!rect || rect.width <= 0 || rect.height <= 0) return
            if (resizeTimer !== null) window.clearTimeout(resizeTimer)
            resizeTimer = window.setTimeout(() => {
              resizeTimer = null
              if (destroyed || !instance) return
              instance.resize()
              if (!hasFittedAfterSize) {
                hasFittedAfterSize = true
                fitView()
              }
            }, 60)
          })
          resizeObserver.observe(canvasEl)
        }

        window.requestAnimationFrame(() => {
          if (destroyed || !instance) return
          instance.resize()
          fitView()
        })

        if (loadingEl) loadingEl.remove()
      })
      .catch(err => {
        if (destroyed) return
        if (loadingEl) {
          const msg = err instanceof Error ? err.message : '加载失败'
          loadingEl.textContent = `思维导图渲染失败：${msg}`
          loadingEl.classList.add('is-error')
        }
      })
  }

  return {
    updateTheme: applyTheme,
    destroy: () => {
      if (destroyed) return
      destroyed = true
      if (isFullscreen) {
        document.body.classList.remove('pub-mindmap-fullscreen-lock')
      }
      document.removeEventListener('keydown', onKeyDown)
      shellEl.removeEventListener('click', onToolbarClick)
      if (resizeTimer !== null) {
        window.clearTimeout(resizeTimer)
        resizeTimer = null
      }
      resizeObserver?.disconnect()
      resizeObserver = null
      if (instance) {
        try {
          instance.destroy()
        } catch {
          /* ignore cleanup errors */
        }
        instance = null
      }
      if (canvasEl) {
        canvasEl.innerHTML = ''
      }
    },
  }
}
