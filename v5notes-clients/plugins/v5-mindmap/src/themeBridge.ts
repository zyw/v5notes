/**
 * 将宿主 Vault 主题 CSS 变量映射到 SimpleMindMap 主题配置，
 * 让思维导图画布随林墨、晚晴、深色等主题自动协调配色。
 */

export interface MindMapThemeConfig {
  backgroundColor: string
  lineColor: string
  lineWidth: number
  root: Record<string, unknown>
  second: Record<string, unknown>
  node: Record<string, unknown>
  generalization: Record<string, unknown>
}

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

export function buildMindMapThemeConfig(
  cssVars: Record<string, string>,
  themeHint?: string,
): MindMapThemeConfig {
  const bg = pickVar(cssVars, ['--bg', '--v5-bg'], themeHint === 'dark' ? '#181a1b' : '#faf9f6')
  const panel = pickVar(cssVars, ['--panel', '--surface'], isDarkColor(bg) ? '#232629' : '#ffffff')
  const ink = pickVar(cssVars, ['--ink', '--v5-ink'], isDarkColor(bg) ? '#e8eaed' : '#24292e')
  const line = pickVar(cssVars, ['--line', '--border'], isDarkColor(bg) ? '#3c4248' : '#cbd5e1')
  const accent = pickVar(cssVars, ['--accent', '--primary'], '#2f6f4e')
  const dark = isDarkColor(bg)

  return {
    backgroundColor: bg,
    lineColor: dark ? '#64748b' : '#94a3b8',
    lineWidth: 2,
    root: {
      fillColor: accent,
      color: '#ffffff',
      borderColor: accent,
      borderWidth: 0,
      fontSize: 16,
      fontWeight: '600',
      borderRadius: 8,
      active: {
        borderColor: dark ? '#93c5fd' : '#1e293b',
        borderWidth: 2,
      },
    },
    second: {
      fillColor: panel,
      color: ink,
      borderColor: line,
      borderWidth: 1,
      fontSize: 14,
      fontWeight: '500',
      borderRadius: 6,
      active: {
        borderColor: accent,
        borderWidth: 2,
      },
    },
    node: {
      fillColor: 'transparent',
      color: ink,
      fontSize: 13,
      borderRadius: 4,
      active: {
        borderColor: accent,
        borderWidth: 2,
      },
    },
    generalization: {
      fillColor: panel,
      color: ink,
      borderColor: accent,
      borderWidth: 1,
      fontSize: 13,
      borderRadius: 4,
    },
  }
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
