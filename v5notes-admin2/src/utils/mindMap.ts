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

export function buildMindMapThemeConfig(dark: boolean): Record<string, unknown> {
  const bg = dark ? '#181a1b' : '#faf9f6';
  const panel = dark ? '#232629' : '#ffffff';
  const ink = dark ? '#e8eaed' : '#24292e';
  const line = dark ? '#3c4248' : '#cbd5e1';
  const accent = '#2f6f4e';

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
      borderRadius: 8
    },
    second: {
      fillColor: panel,
      color: ink,
      borderColor: line,
      borderWidth: 1,
      fontSize: 14,
      fontWeight: '500',
      borderRadius: 6
    },
    node: {
      fillColor: 'transparent',
      color: ink,
      fontSize: 13,
      borderRadius: 4
    },
    generalization: {
      fillColor: panel,
      color: ink,
      borderColor: accent,
      borderWidth: 1,
      fontSize: 13,
      borderRadius: 4
    }
  };
}
