import hljs from 'highlight.js/lib/core';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import { normalizeSuffix } from '@/utils/filePreview';

export type HighlightLanguage = 'json' | 'javascript';

export interface HighlightResult {
  html: string;
  language: HighlightLanguage | null;
  highlighted: boolean;
  truncated: boolean;
}

const MAX_HIGHLIGHT_CHARS = 200_000;

const EXT_TO_LANG: Record<string, HighlightLanguage> = {
  json: 'json',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript'
};

const MIME_TO_LANG: Record<string, HighlightLanguage> = {
  'application/json': 'json',
  'text/json': 'json',
  'application/javascript': 'javascript',
  'text/javascript': 'javascript'
};

let languagesRegistered = false;

function ensureLanguagesRegistered() {
  if (languagesRegistered) return;
  languagesRegistered = true;
  hljs.registerLanguage('json', json);
  hljs.registerLanguage('javascript', javascript);
}

export function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function resolveCodeLanguage(
  fileName?: string | null,
  suffix?: string | null,
  mimeType?: string | null
): HighlightLanguage | null {
  const ext = normalizeSuffix(suffix, fileName, mimeType);
  if (ext && ext in EXT_TO_LANG) {
    return EXT_TO_LANG[ext];
  }
  const normalizedMime = String(mimeType || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (normalizedMime && normalizedMime in MIME_TO_LANG) {
    return MIME_TO_LANG[normalizedMime];
  }
  return null;
}

export function highlightCode(code: string, language: HighlightLanguage | null): HighlightResult {
  const normalized = String(code ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!language || !normalized) {
    return {
      html: escapeHtml(normalized),
      language,
      highlighted: false,
      truncated: false
    };
  }
  if (normalized.length > MAX_HIGHLIGHT_CHARS) {
    return {
      html: escapeHtml(normalized),
      language,
      highlighted: false,
      truncated: true
    };
  }
  ensureLanguagesRegistered();
  try {
    const result = hljs.highlight(normalized, { language, ignoreIllegals: true });
    return {
      html: result.value,
      language,
      highlighted: true,
      truncated: false
    };
  } catch {
    return {
      html: escapeHtml(normalized),
      language,
      highlighted: false,
      truncated: false
    };
  }
}

export function buildLineNumberGutter(code: string): string {
  const normalized = String(code ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.length ? normalized.split('\n').length : 0;
  if (!lines) return '';
  let gutter = '';
  for (let i = 1; i <= lines; i += 1) {
    gutter += (i === 1 ? '' : '\n') + i;
  }
  return gutter;
}
