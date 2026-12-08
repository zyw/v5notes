import { describe, expect, it } from 'vitest';
import { buildMindMapThemeConfig, isMindMapPath, parseMindMapContent } from './mindMap';

describe('mindMap utils', () => {
  it('detects .mind paths case-insensitively', () => {
    expect(isMindMapPath('第一个思维导图.mind')).toBe(true);
    expect(isMindMapPath('folder/plan.MIND')).toBe(true);
    expect(isMindMapPath('notes/readme.md')).toBe(false);
    expect(isMindMapPath('')).toBe(false);
    expect(isMindMapPath(null)).toBe(false);
  });

  it('parses standard .mind documents', () => {
    const raw = JSON.stringify({
      schemaVersion: 1,
      layout: 'mindMap',
      theme: { template: 'default', config: { lineWidth: 3 } },
      root: {
        data: { text: '中心主题' },
        children: [{ data: { text: '分支 1' }, children: [] }]
      }
    });

    const result = parseMindMapContent(raw);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.doc.layout).toBe('mindMap');
      expect(result.doc.theme.template).toBe('default');
      expect(result.doc.theme.config).toEqual({ lineWidth: 3 });
      expect(result.doc.root.data.text).toBe('中心主题');
      expect(result.doc.root.children).toHaveLength(1);
    }
  });

  it('accepts bare root node JSON and falls back unknown layout to logicalStructure', () => {
    const raw = JSON.stringify({
      layout: 'unknownLayout',
      data: { text: '根节点' },
      children: [{ data: { text: '子节点' } }]
    });

    const result = parseMindMapContent(raw);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.doc.layout).toBe('logicalStructure');
      expect(result.doc.root.data.text).toBe('根节点');
      expect(result.doc.root.children?.[0]?.children).toEqual([]);
    }
  });

  it('returns structured errors for empty or invalid content', () => {
    expect(parseMindMapContent('   ')).toEqual({ ok: false, error: 'empty' });
    expect(parseMindMapContent('{bad json').ok).toBe(false);
    expect(parseMindMapContent('[]').ok).toBe(false);
    expect(parseMindMapContent('{"foo":"bar"}').ok).toBe(false);
  });

  it('builds distinct light and dark theme configs', () => {
    const light = buildMindMapThemeConfig(false);
    const dark = buildMindMapThemeConfig(true);
    expect(light.backgroundColor).not.toBe(dark.backgroundColor);
  });
});
