export const MINDMAP_SCHEMA_VERSION = 1;

export type MindMapLayout =
  | 'logicalStructure'
  | 'mindMap'
  | 'organizationStructure'
  | 'catalogOrganization'
  | 'timeline'
  | 'fishbone';

export interface MindMapNodeData {
  text: string;
  uid?: string;
  expand?: boolean;
  image?: string;
  imageTitle?: string;
  imageSize?: { width: number; height: number };
  hyperlink?: string;
  hyperlinkTitle?: string;
  note?: string;
  tag?: string[];
  [key: string]: unknown;
}

export interface MindMapNode {
  data: MindMapNodeData;
  children?: MindMapNode[];
}

export interface MindMapThemeState {
  template: string;
  config: Record<string, unknown>;
}

export interface MindMapDocument {
  schemaVersion: number;
  layout: MindMapLayout;
  theme: MindMapThemeState;
  root: MindMapNode;
  view?: Record<string, unknown> | null;
}

export type ParseMindMapResult =
  | { ok: true; doc: MindMapDocument }
  | { ok: false; error: string };

const SUPPORTED_LAYOUTS = new Set<MindMapLayout>([
  'logicalStructure',
  'mindMap',
  'organizationStructure',
  'catalogOrganization',
  'timeline',
  'fishbone'
]);

export function isMindMapPath(path?: string | null): boolean {
  return /\.mind$/i.test(String(path || '').trim());
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeNode(raw: unknown): MindMapNode | null {
  if (!isPlainObject(raw)) return null;
  const dataRaw = raw.data;
  if (!isPlainObject(dataRaw)) return null;
  const text = typeof dataRaw.text === 'string' ? dataRaw.text : String(dataRaw.text ?? '');
  const childrenRaw = Array.isArray(raw.children) ? raw.children : [];
  const children: MindMapNode[] = [];
  for (const child of childrenRaw) {
    const normalized = normalizeNode(child);
    if (normalized) children.push(normalized);
  }
  return {
    data: { ...dataRaw, text },
    children
  };
}

function isValidLayout(value: unknown): value is MindMapLayout {
  return typeof value === 'string' && SUPPORTED_LAYOUTS.has(value as MindMapLayout);
}

/**
 * 解析 .mind 文本内容：
 * - 合法 JSON（带 root 字段，或直接就是 root 节点）返回标准化文档；
 * - 空内容或非法 JSON 返回错误，供预览组件回退展示。
 */
export function parseMindMapContent(raw: string): ParseMindMapResult {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    return { ok: false, error: 'empty' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: message };
  }

  if (!isPlainObject(parsed)) {
    return { ok: false, error: 'Root value must be a JSON object' };
  }

  const rootCandidate = isPlainObject(parsed.root) ? parsed.root : parsed;
  const root = normalizeNode(rootCandidate);
  if (!root) {
    return { ok: false, error: 'Missing valid root node (root.data)' };
  }

  const layout: MindMapLayout = isValidLayout(parsed.layout) ? parsed.layout : 'logicalStructure';
  const themeRaw = isPlainObject(parsed.theme) ? parsed.theme : {};
  const theme: MindMapThemeState = {
    template: typeof themeRaw.template === 'string' && themeRaw.template ? themeRaw.template : 'default',
    config: isPlainObject(themeRaw.config) ? { ...themeRaw.config } : {}
  };
  const view = isPlainObject(parsed.view) ? { ...parsed.view } : null;

  return {
    ok: true,
    doc: {
      schemaVersion: MINDMAP_SCHEMA_VERSION,
      layout,
      theme,
      root,
      ...(view ? { view } : {})
    }
  };
}

export type MindMapThemeId =
  | 'default'
  | 'markmap'
  | 'rainbowCurve'
  | 'minimalLine'
  | 'oceanBusiness'
  | 'warmPaper'
  | 'cyberDark';

export interface MindMapExpandBtnOptions {
  alwaysShowExpandBtn: boolean;
  expandBtnSize: number;
  expandBtnStyle: {
    color: string;
    fill: string;
    fontSize: number;
    strokeColor: string;
    fontColor: string;
  };
  expandBtnIcon: {
    open: string;
    close: string;
  };
}

export interface MindMapThemeBundle {
  id: MindMapThemeId;
  themeConfig: Record<string, unknown>;
  rainbowLines: { open: boolean; colorsList: string[] };
  expandBtn: MindMapExpandBtnOptions;
}

const MARKMAP_HOLLOW_RING_SVG =
  '<svg viewBox="0 0 16 16"><path fill-rule="evenodd" d="M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1zm0 2.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9z"/></svg>';

function buildDefaultExpandBtn(dark: boolean): MindMapExpandBtnOptions {
  return {
    alwaysShowExpandBtn: false,
    expandBtnSize: 20,
    expandBtnStyle: {
      color: '#808080',
      fill: dark ? '#232629' : '#ffffff',
      fontSize: 13,
      strokeColor: dark ? '#94a3b8' : '#333333',
      fontColor: dark ? '#e2e8f0' : '#333333'
    },
    expandBtnIcon: { open: '', close: '' }
  };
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
      fontColor: dark ? '#fdba74' : '#ea580c'
    },
    expandBtnIcon: { open: '', close: MARKMAP_HOLLOW_RING_SVG }
  };
}

const SUPPORTED_THEME_IDS = new Set<string>([
  'default',
  'markmap',
  'rainbowCurve',
  'minimalLine',
  'oceanBusiness',
  'warmPaper',
  'cyberDark'
]);

const FONT_FAMILY =
  '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

const MARKMAP_RAINBOW_COLORS = [
  '#f97316', '#ec4899', '#06b6d4', '#3b82f6', '#10b981', '#8b5cf6', '#8c564b', '#ef4444'
];
const XMIND_RAINBOW_COLORS = [
  '#3b82f6', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6', '#06b6d4', '#ef4444'
];
const CYBER_RAINBOW_COLORS = [
  '#38bdf8', '#a78bfa', '#34d399', '#fb7185', '#fbbf24', '#22d3ee'
];

export function normalizeMindMapThemeId(value?: string | null): MindMapThemeId {
  const key = String(value || '').trim();
  return SUPPORTED_THEME_IDS.has(key) ? (key as MindMapThemeId) : 'default';
}

export function buildMindMapThemeBundle(dark: boolean, templateId?: string): MindMapThemeBundle {
  const id = normalizeMindMapThemeId(templateId);
  if (id === 'markmap') {
    const bg = dark ? '#14171a' : '#f8fafc';
    const ink = dark ? '#e2e8f0' : '#1e293b';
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
          fontSize: 17, fontWeight: '600', borderRadius: 8, gradientStyle: false
        },
        second: {
          shape: 'rectangle', fillColor: 'transparent', color: ink,
          borderColor: 'transparent', borderWidth: 0, fontFamily: FONT_FAMILY,
          fontSize: 15, fontWeight: '500', borderRadius: 4, marginX: 60, marginY: 22
        },
        node: {
          shape: 'rectangle', fillColor: 'transparent', color: ink,
          borderColor: 'transparent', borderWidth: 0, fontFamily: FONT_FAMILY,
          fontSize: 14, fontWeight: '400', borderRadius: 4, marginX: 52, marginY: 10
        },
        generalization: {
          shape: 'rectangle', fillColor: dark ? '#1e242b' : '#ffffff', color: ink,
          borderColor: '#f97316', borderWidth: 1.5, fontFamily: FONT_FAMILY, fontSize: 13, borderRadius: 6
        }
      }
    };
  }
  if (id === 'rainbowCurve') {
    const bg = dark ? '#15181e' : '#ffffff';
    const panel = dark ? '#1f242d' : '#f8fafc';
    const ink = dark ? '#f1f5f9' : '#0f172a';
    const border = dark ? '#334155' : '#e2e8f0';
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
          fontSize: 17, fontWeight: '600', borderRadius: 20
        },
        second: {
          shape: 'rectangle', fillColor: panel, color: ink, borderColor: border, borderWidth: 1.5,
          fontFamily: FONT_FAMILY, fontSize: 14, fontWeight: '500', borderRadius: 12, marginX: 76, marginY: 28
        },
        node: {
          shape: 'rectangle', fillColor: 'transparent', color: ink, borderColor: 'transparent', borderWidth: 0,
          fontFamily: FONT_FAMILY, fontSize: 13.5, fontWeight: '400', borderRadius: 6, marginX: 48, marginY: 8
        },
        generalization: {
          shape: 'rectangle', fillColor: panel, color: ink, borderColor: '#6366f1',
          borderWidth: 1.5, fontFamily: FONT_FAMILY, fontSize: 13, borderRadius: 10
        }
      }
    };
  }
  if (id === 'minimalLine') {
    const bg = dark ? '#161718' : '#fcfcfd';
    const ink = dark ? '#e5e7eb' : '#1f2937';
    const lineColor = dark ? '#6b7280' : '#64748b';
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
          fontSize: 16, fontWeight: '600', borderRadius: 6, gradientStyle: false
        },
        second: {
          shape: 'rectangle', fillColor: 'transparent', color: ink, borderColor: 'transparent', borderWidth: 0,
          fontFamily: FONT_FAMILY, fontSize: 14.5, fontWeight: '500', borderRadius: 4, marginX: 58, marginY: 20
        },
        node: {
          shape: 'rectangle', fillColor: 'transparent', color: dark ? '#cbd5e1' : '#374151',
          borderColor: 'transparent', borderWidth: 0, fontFamily: FONT_FAMILY,
          fontSize: 13.5, fontWeight: '400', borderRadius: 4, marginX: 48, marginY: 8
        },
        generalization: {
          shape: 'rectangle', fillColor: dark ? '#22252a' : '#f1f5f9', color: ink,
          borderColor: lineColor, borderWidth: 1, fontFamily: FONT_FAMILY, fontSize: 13, borderRadius: 4
        }
      }
    };
  }
  if (id === 'oceanBusiness') {
    const bg = dark ? '#0f172a' : '#f4f7fb';
    const secondBg = dark ? '#1e293b' : '#eff6ff';
    const ink = dark ? '#e2e8f0' : '#0f172a';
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
          borderColor: '#1d4ed8', borderWidth: 0, fontFamily: FONT_FAMILY, fontSize: 16, fontWeight: '600', borderRadius: 8
        },
        second: {
          shape: 'rectangle', fillColor: secondBg, color: dark ? '#dbeafe' : '#1e3a8a',
          borderColor: dark ? '#3b82f6' : '#93c5fd', borderWidth: 1.5, fontFamily: FONT_FAMILY,
          fontSize: 14, fontWeight: '600', borderRadius: 6, marginX: 80, marginY: 30
        },
        node: {
          shape: 'rectangle', fillColor: dark ? '#172033' : '#ffffff', color: ink,
          borderColor: dark ? '#334155' : '#cbd5e1', borderWidth: 1, fontFamily: FONT_FAMILY,
          fontSize: 13, fontWeight: '400', borderRadius: 5, marginX: 48, marginY: 10
        },
        generalization: {
          shape: 'rectangle', fillColor: secondBg, color: ink, borderColor: '#2563eb',
          borderWidth: 1.5, fontFamily: FONT_FAMILY, fontSize: 13, borderRadius: 6
        }
      }
    };
  }
  if (id === 'warmPaper') {
    const bg = dark ? '#211c17' : '#fdf6ec';
    const secondBg = dark ? '#2d261f' : '#fffaf2';
    const ink = dark ? '#f3e7d8' : '#3d2c20';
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
          borderColor: '#c2593f', borderWidth: 0, fontFamily: FONT_FAMILY, fontSize: 16, fontWeight: '600', borderRadius: 14
        },
        second: {
          shape: 'rectangle', fillColor: secondBg, color: ink, borderColor: dark ? '#6e5642' : '#e2c7a8',
          borderWidth: 1.5, fontFamily: FONT_FAMILY, fontSize: 14, fontWeight: '500', borderRadius: 10, marginX: 74, marginY: 28
        },
        node: {
          shape: 'rectangle', fillColor: 'transparent', color: dark ? '#dfd0be' : '#574030',
          borderColor: 'transparent', borderWidth: 0, fontFamily: FONT_FAMILY,
          fontSize: 13.5, fontWeight: '400', borderRadius: 6, marginX: 48, marginY: 8
        },
        generalization: {
          shape: 'rectangle', fillColor: secondBg, color: ink, borderColor: '#c2593f',
          borderWidth: 1.5, fontFamily: FONT_FAMILY, fontSize: 13, borderRadius: 8
        }
      }
    };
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
          borderColor: '#38bdf8', borderWidth: 1.5, fontFamily: FONT_FAMILY, fontSize: 16.5, fontWeight: '600', borderRadius: 14
        },
        second: {
          shape: 'rectangle', fillColor: '#1e293b', color: '#f1f5f9', borderColor: '#334155',
          borderWidth: 1.5, fontFamily: FONT_FAMILY, fontSize: 14, fontWeight: '500', borderRadius: 10, marginX: 76, marginY: 28
        },
        node: {
          shape: 'rectangle', fillColor: 'transparent', color: '#cbd5e1', borderColor: 'transparent',
          borderWidth: 0, fontFamily: FONT_FAMILY, fontSize: 13.5, fontWeight: '400', borderRadius: 6, marginX: 48, marginY: 8
        },
        generalization: {
          shape: 'rectangle', fillColor: '#1e293b', color: '#e2e8f0', borderColor: '#a78bfa',
          borderWidth: 1.5, fontFamily: FONT_FAMILY, fontSize: 13, borderRadius: 8
        }
      }
    };
  }

  const bg = dark ? '#181a1b' : '#faf9f6';
  const panel = dark ? '#232629' : '#ffffff';
  const ink = dark ? '#e8eaed' : '#24292e';
  const line = dark ? '#3c4248' : '#cbd5e1';
  const accent = '#2f6f4e';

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
        color: '#ffffff',
        borderColor: accent,
        borderWidth: 0,
        fontFamily: FONT_FAMILY,
        fontSize: 16,
        fontWeight: '600',
        borderRadius: 8
      },
      second: {
        fillColor: panel,
        color: ink,
        borderColor: line,
        borderWidth: 1,
        fontFamily: FONT_FAMILY,
        fontSize: 14,
        fontWeight: '500',
        borderRadius: 6
      },
      node: {
        fillColor: 'transparent',
        color: ink,
        fontFamily: FONT_FAMILY,
        fontSize: 13,
        borderRadius: 4
      },
      generalization: {
        fillColor: panel,
        color: ink,
        borderColor: accent,
        borderWidth: 1,
        fontFamily: FONT_FAMILY,
        fontSize: 13,
        borderRadius: 4
      }
    }
  };
}

export function buildMindMapThemeConfig(dark: boolean, templateId?: string): Record<string, unknown> {
  return buildMindMapThemeBundle(dark, templateId).themeConfig;
}
