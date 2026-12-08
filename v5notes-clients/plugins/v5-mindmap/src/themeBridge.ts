/**
 * 思维导图样式主题系统：
 * - `default`：跟随宿主 Vault 主题 CSS 变量（林墨、晚晴、深色等）自动协调配色；
 * - 其余 6 套内置视觉主题（含 Markmap 彩虹下划线、XMind 彩色曲线、极简线条、商务蓝调、暖纸手账、霓虹暗夜），
 *   通过 SimpleMindMap 的 themeConfig 与 RainbowLines 插件实现丰富且高辨识度的导图风格。
 */

export type MindMapThemeId =
  | 'default'
  | 'markmap'
  | 'rainbowCurve'
  | 'minimalLine'
  | 'oceanBusiness'
  | 'warmPaper'
  | 'cyberDark'

export interface MindMapThemePresetMeta {
  id: MindMapThemeId
  label: string
  description: string
  swatches: readonly [string, string, string]
}

export const SUPPORTED_THEMES: readonly MindMapThemePresetMeta[] = [
  {
    id: 'default',
    label: '跟随宿主',
    description: '自动适配当前界面主题',
    swatches: ['#2f6f4e', '#94a3b8', '#faf9f6'],
  },
  {
    id: 'markmap',
    label: '彩虹下划线',
    description: 'Markmap 风格彩色底线曲线',
    swatches: ['#f97316', '#ec4899', '#06b6d4'],
  },
  {
    id: 'rainbowCurve',
    label: '彩色曲线',
    description: 'XMind 风格彩虹分支与圆角卡片',
    swatches: ['#3b82f6', '#10b981', '#f59e0b'],
  },
  {
    id: 'minimalLine',
    label: '极简线条',
    description: '单色无边框底线，清爽大纲风',
    swatches: ['#334155', '#94a3b8', '#f8fafc'],
  },
  {
    id: 'oceanBusiness',
    label: '商务蓝调',
    description: '圆角折线与蓝白卡片，适合汇报',
    swatches: ['#1d4ed8', '#60a5fa', '#eff6ff'],
  },
  {
    id: 'warmPaper',
    label: '暖纸手账',
    description: '暖米色画布与柔和曲线',
    swatches: ['#c2593f', '#d99b66', '#fdf6ec'],
  },
  {
    id: 'cyberDark',
    label: '霓虹暗夜',
    description: '深色画布与霓虹彩虹分支',
    swatches: ['#38bdf8', '#a78bfa', '#0f172a'],
  },
] as const

const SUPPORTED_THEME_IDS = new Set<string>(SUPPORTED_THEMES.map((item) => item.id))

export function normalizeMindMapThemeId(value?: string | null): MindMapThemeId {
  const key = String(value || '').trim()
  return SUPPORTED_THEME_IDS.has(key) ? (key as MindMapThemeId) : 'default'
}

export interface RainbowLinesConfig {
  open: boolean
  colorsList: string[]
}

export interface MindMapThemeConfig {
  backgroundColor: string
  lineColor: string
  lineWidth: number
  lineStyle?: 'straight' | 'curve' | 'direct'
  lineRadius?: number
  rootLineKeepSameInCurve?: boolean
  rootLineStartPositionKeepSameInCurve?: boolean
  nodeUseLineStyle?: boolean
  paddingX?: number
  paddingY?: number
  root: Record<string, unknown>
  second: Record<string, unknown>
  node: Record<string, unknown>
  generalization: Record<string, unknown>
  [key: string]: unknown
}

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
  themeConfig: MindMapThemeConfig
  rainbowLines: RainbowLinesConfig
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
    expandBtnIcon: {
      open: '',
      close: '',
    },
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
    expandBtnIcon: {
      open: '',
      close: MARKMAP_HOLLOW_RING_SVG,
    },
  }
}

const MARKMAP_RAINBOW_COLORS = [
  '#f97316',
  '#ec4899',
  '#06b6d4',
  '#3b82f6',
  '#10b981',
  '#8b5cf6',
  '#8c564b',
  '#ef4444',
]

const XMIND_RAINBOW_COLORS = [
  '#3b82f6',
  '#10b981',
  '#f59e0b',
  '#ec4899',
  '#8b5cf6',
  '#06b6d4',
  '#ef4444',
]

const CYBER_RAINBOW_COLORS = [
  '#38bdf8',
  '#a78bfa',
  '#34d399',
  '#fb7185',
  '#fbbf24',
  '#22d3ee',
]

const FONT_FAMILY =
  '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif'

function parseHexRgb(color: string): [number, number, number] | null {
  const raw = color.trim()
  const short = /^#([0-9a-f]{3})$/i.exec(raw)
  if (short) {
    const [r, g, b] = short[1].split('').map((c) => Number.parseInt(c + c, 16))
    return [r, g, b]
  }
  const full = /^#([0-9a-f]{6})$/i.exec(raw)
  if (full) {
    const hex = full[1]
    return [
      Number.parseInt(hex.slice(0, 2), 16),
      Number.parseInt(hex.slice(2, 4), 16),
      Number.parseInt(hex.slice(4, 6), 16),
    ]
  }
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(raw)
  if (rgb) {
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])]
  }
  return null
}

export function isDarkColor(color: string): boolean {
  const rgb = parseHexRgb(color)
  if (!rgb) return false
  const [r, g, b] = rgb
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255
  return luminance < 0.5
}

function pickVar(vars: Record<string, string>, keys: string[], fallback: string): string {
  for (const key of keys) {
    const val = vars[key]?.trim()
    if (val) return val
  }
  return fallback
}

function buildDefaultTheme(
  cssVars: Record<string, string>,
  themeHint?: string,
): MindMapThemeBundle {
  const bg = pickVar(cssVars, ['--bg', '--v5-bg'], themeHint === 'dark' ? '#181a1b' : '#faf9f6')
  const dark = isDarkColor(bg)
  const panel = pickVar(cssVars, ['--panel', '--surface'], dark ? '#232629' : '#ffffff')
  const ink = pickVar(cssVars, ['--ink', '--v5-ink'], dark ? '#e8eaed' : '#24292e')
  const line = pickVar(cssVars, ['--line', '--border'], dark ? '#3c4248' : '#cbd5e1')
  const accent = pickVar(cssVars, ['--accent', '--primary'], '#2f6f4e')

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
      paddingX: 15,
      paddingY: 6,
      root: {
        shape: 'rectangle',
        fillColor: accent,
        color: '#ffffff',
        borderColor: accent,
        borderWidth: 0,
        fontFamily: FONT_FAMILY,
        fontSize: 16,
        fontWeight: '600',
        borderRadius: 8,
        gradientStyle: false,
        hoverRectColor: dark ? '#93c5fd' : '#1e293b',
      },
      second: {
        shape: 'rectangle',
        fillColor: panel,
        color: ink,
        borderColor: line,
        borderWidth: 1,
        fontFamily: FONT_FAMILY,
        fontSize: 14,
        fontWeight: '500',
        borderRadius: 6,
        marginX: 80,
        marginY: 32,
        hoverRectColor: accent,
      },
      node: {
        shape: 'rectangle',
        fillColor: 'transparent',
        color: ink,
        borderColor: 'transparent',
        borderWidth: 0,
        fontFamily: FONT_FAMILY,
        fontSize: 13,
        fontWeight: '400',
        borderRadius: 4,
        marginX: 48,
        marginY: 6,
        hoverRectColor: accent,
      },
      generalization: {
        shape: 'rectangle',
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

export function buildMindMapThemeBundle(
  templateId: string | undefined,
  cssVars: Record<string, string>,
  themeHint?: string,
): MindMapThemeBundle {
  const id = normalizeMindMapThemeId(templateId)
  if (id === 'default') {
    return buildDefaultTheme(cssVars, themeHint)
  }

  const hostBg = pickVar(cssVars, ['--bg', '--v5-bg'], themeHint === 'dark' ? '#181a1b' : '#faf9f6')
  const dark = themeHint === 'dark' || isDarkColor(hostBg)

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
          shape: 'rectangle',
          fillColor: dark ? '#1e242b' : '#ffffff',
          color: ink,
          borderColor: '#ef4444',
          borderWidth: 2,
          fontFamily: FONT_FAMILY,
          fontSize: 17,
          fontWeight: '600',
          borderRadius: 8,
          gradientStyle: false,
          hoverRectColor: '#ef4444',
        },
        second: {
          shape: 'rectangle',
          fillColor: 'transparent',
          color: ink,
          borderColor: 'transparent',
          borderWidth: 0,
          fontFamily: FONT_FAMILY,
          fontSize: 15,
          fontWeight: '500',
          borderRadius: 4,
          marginX: 60,
          marginY: 22,
          hoverRectColor: '#f97316',
        },
        node: {
          shape: 'rectangle',
          fillColor: 'transparent',
          color: ink,
          borderColor: 'transparent',
          borderWidth: 0,
          fontFamily: FONT_FAMILY,
          fontSize: 14,
          fontWeight: '400',
          borderRadius: 4,
          marginX: 52,
          marginY: 10,
          hoverRectColor: '#06b6d4',
        },
        generalization: {
          shape: 'rectangle',
          fillColor: dark ? '#1e242b' : '#ffffff',
          color: ink,
          borderColor: '#f97316',
          borderWidth: 1.5,
          fontFamily: FONT_FAMILY,
          fontSize: 13,
          borderRadius: 6,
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
        rootLineKeepSameInCurve: false,
        rootLineStartPositionKeepSameInCurve: false,
        nodeUseLineStyle: false,
        paddingX: 16,
        paddingY: 7,
        root: {
          shape: 'rectangle',
          fillColor: '#3b82f6',
          gradientStyle: true,
          startColor: '#2563eb',
          endColor: '#6366f1',
          startDir: [0, 0],
          endDir: [1, 1],
          color: '#ffffff',
          borderColor: 'transparent',
          borderWidth: 0,
          fontFamily: FONT_FAMILY,
          fontSize: 17,
          fontWeight: '600',
          borderRadius: 20,
          hoverRectColor: '#60a5fa',
        },
        second: {
          shape: 'rectangle',
          fillColor: panel,
          color: ink,
          borderColor: border,
          borderWidth: 1.5,
          fontFamily: FONT_FAMILY,
          fontSize: 14,
          fontWeight: '500',
          borderRadius: 12,
          marginX: 76,
          marginY: 28,
          hoverRectColor: '#3b82f6',
        },
        node: {
          shape: 'rectangle',
          fillColor: 'transparent',
          color: ink,
          borderColor: 'transparent',
          borderWidth: 0,
          fontFamily: FONT_FAMILY,
          fontSize: 13.5,
          fontWeight: '400',
          borderRadius: 6,
          marginX: 48,
          marginY: 8,
          hoverRectColor: '#3b82f6',
        },
        generalization: {
          shape: 'rectangle',
          fillColor: panel,
          color: ink,
          borderColor: '#6366f1',
          borderWidth: 1.5,
          fontFamily: FONT_FAMILY,
          fontSize: 13,
          borderRadius: 10,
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
          shape: 'rectangle',
          fillColor: dark ? '#f3f4f6' : '#111827',
          color: dark ? '#111827' : '#ffffff',
          borderColor: 'transparent',
          borderWidth: 0,
          fontFamily: FONT_FAMILY,
          fontSize: 16,
          fontWeight: '600',
          borderRadius: 6,
          gradientStyle: false,
          hoverRectColor: lineColor,
        },
        second: {
          shape: 'rectangle',
          fillColor: 'transparent',
          color: ink,
          borderColor: 'transparent',
          borderWidth: 0,
          fontFamily: FONT_FAMILY,
          fontSize: 14.5,
          fontWeight: '500',
          borderRadius: 4,
          marginX: 58,
          marginY: 20,
          hoverRectColor: lineColor,
        },
        node: {
          shape: 'rectangle',
          fillColor: 'transparent',
          color: dark ? '#cbd5e1' : '#374151',
          borderColor: 'transparent',
          borderWidth: 0,
          fontFamily: FONT_FAMILY,
          fontSize: 13.5,
          fontWeight: '400',
          borderRadius: 4,
          marginX: 48,
          marginY: 8,
          hoverRectColor: lineColor,
        },
        generalization: {
          shape: 'rectangle',
          fillColor: dark ? '#22252a' : '#f1f5f9',
          color: ink,
          borderColor: lineColor,
          borderWidth: 1,
          fontFamily: FONT_FAMILY,
          fontSize: 13,
          borderRadius: 4,
        },
      },
    }
  }

  if (id === 'oceanBusiness') {
    const bg = dark ? '#0f172a' : '#f4f7fb'
    const secondBg = dark ? '#1e293b' : '#eff6ff'
    const secondBorder = dark ? '#3b82f6' : '#93c5fd'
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
          shape: 'rectangle',
          fillColor: '#1d4ed8',
          gradientStyle: true,
          startColor: '#1e40af',
          endColor: '#2563eb',
          startDir: [0, 0],
          endDir: [1, 0],
          color: '#ffffff',
          borderColor: '#1d4ed8',
          borderWidth: 0,
          fontFamily: FONT_FAMILY,
          fontSize: 16,
          fontWeight: '600',
          borderRadius: 8,
          hoverRectColor: '#60a5fa',
        },
        second: {
          shape: 'rectangle',
          fillColor: secondBg,
          color: dark ? '#dbeafe' : '#1e3a8a',
          borderColor: secondBorder,
          borderWidth: 1.5,
          fontFamily: FONT_FAMILY,
          fontSize: 14,
          fontWeight: '600',
          borderRadius: 6,
          marginX: 80,
          marginY: 30,
          hoverRectColor: '#2563eb',
        },
        node: {
          shape: 'rectangle',
          fillColor: dark ? '#172033' : '#ffffff',
          color: ink,
          borderColor: dark ? '#334155' : '#cbd5e1',
          borderWidth: 1,
          fontFamily: FONT_FAMILY,
          fontSize: 13,
          fontWeight: '400',
          borderRadius: 5,
          marginX: 48,
          marginY: 10,
          hoverRectColor: '#3b82f6',
        },
        generalization: {
          shape: 'rectangle',
          fillColor: secondBg,
          color: ink,
          borderColor: '#2563eb',
          borderWidth: 1.5,
          fontFamily: FONT_FAMILY,
          fontSize: 13,
          borderRadius: 6,
        },
      },
    }
  }

  if (id === 'warmPaper') {
    const bg = dark ? '#211c17' : '#fdf6ec'
    const secondBg = dark ? '#2d261f' : '#fffaf2'
    const secondBorder = dark ? '#6e5642' : '#e2c7a8'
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
        rootLineKeepSameInCurve: false,
        rootLineStartPositionKeepSameInCurve: false,
        nodeUseLineStyle: false,
        paddingX: 16,
        paddingY: 7,
        root: {
          shape: 'rectangle',
          fillColor: '#c2593f',
          gradientStyle: false,
          color: '#fffaf2',
          borderColor: '#c2593f',
          borderWidth: 0,
          fontFamily: FONT_FAMILY,
          fontSize: 16,
          fontWeight: '600',
          borderRadius: 14,
          hoverRectColor: '#e07a5f',
        },
        second: {
          shape: 'rectangle',
          fillColor: secondBg,
          color: ink,
          borderColor: secondBorder,
          borderWidth: 1.5,
          fontFamily: FONT_FAMILY,
          fontSize: 14,
          fontWeight: '500',
          borderRadius: 10,
          marginX: 74,
          marginY: 28,
          hoverRectColor: '#c2593f',
        },
        node: {
          shape: 'rectangle',
          fillColor: 'transparent',
          color: dark ? '#dfd0be' : '#574030',
          borderColor: 'transparent',
          borderWidth: 0,
          fontFamily: FONT_FAMILY,
          fontSize: 13.5,
          fontWeight: '400',
          borderRadius: 6,
          marginX: 48,
          marginY: 8,
          hoverRectColor: '#c2593f',
        },
        generalization: {
          shape: 'rectangle',
          fillColor: secondBg,
          color: ink,
          borderColor: '#c2593f',
          borderWidth: 1.5,
          fontFamily: FONT_FAMILY,
          fontSize: 13,
          borderRadius: 8,
        },
      },
    }
  }

  // cyberDark：专属深色科技画布（无论宿主浅色/深色均保持暗夜霓虹视觉）
  return {
    id: 'cyberDark',
    rainbowLines: { open: true, colorsList: CYBER_RAINBOW_COLORS },
    expandBtn: buildDefaultExpandBtn(true),
    themeConfig: {
      backgroundColor: '#0f172a',
      lineColor: '#38bdf8',
      lineWidth: 2.25,
      lineStyle: 'curve',
      rootLineKeepSameInCurve: false,
      rootLineStartPositionKeepSameInCurve: false,
      nodeUseLineStyle: false,
      paddingX: 16,
      paddingY: 7,
      root: {
        shape: 'rectangle',
        fillColor: '#0284c7',
        gradientStyle: true,
        startColor: '#0284c7',
        endColor: '#6366f1',
        startDir: [0, 0],
        endDir: [1, 1],
        color: '#f8fafc',
        borderColor: '#38bdf8',
        borderWidth: 1.5,
        fontFamily: FONT_FAMILY,
        fontSize: 16.5,
        fontWeight: '600',
        borderRadius: 14,
        hoverRectColor: '#38bdf8',
      },
      second: {
        shape: 'rectangle',
        fillColor: '#1e293b',
        color: '#f1f5f9',
        borderColor: '#334155',
        borderWidth: 1.5,
        fontFamily: FONT_FAMILY,
        fontSize: 14,
        fontWeight: '500',
        borderRadius: 10,
        marginX: 76,
        marginY: 28,
        hoverRectColor: '#38bdf8',
      },
      node: {
        shape: 'rectangle',
        fillColor: 'transparent',
        color: '#cbd5e1',
        borderColor: 'transparent',
        borderWidth: 0,
        fontFamily: FONT_FAMILY,
        fontSize: 13.5,
        fontWeight: '400',
        borderRadius: 6,
        marginX: 48,
        marginY: 8,
        hoverRectColor: '#a78bfa',
      },
      generalization: {
        shape: 'rectangle',
        fillColor: '#1e293b',
        color: '#e2e8f0',
        borderColor: '#a78bfa',
        borderWidth: 1.5,
        fontFamily: FONT_FAMILY,
        fontSize: 13,
        borderRadius: 8,
      },
    },
  }
}

export function buildMindMapThemeConfig(
  cssVars: Record<string, string>,
  themeHint?: string,
  templateId?: string,
): MindMapThemeConfig {
  return buildMindMapThemeBundle(templateId, cssVars, themeHint).themeConfig
}

export function readLiveCssVariables(): Record<string, string> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return {}
  const style = window.getComputedStyle(document.documentElement)
  const keys = ['--bg', '--panel', '--surface', '--ink', '--muted', '--line', '--accent', '--accent-hover']
  const out: Record<string, string> = {}
  for (const key of keys) {
    const value = style.getPropertyValue(key).trim()
    if (value) out[key] = value
  }
  return out
}
