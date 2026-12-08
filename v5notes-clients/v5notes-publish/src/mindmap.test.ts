import { describe, expect, it } from 'vitest'
import {
  buildMindMapThemeConfig,
  countMindMapNodes,
  isMindMapEntry,
  isMindMapPath,
  looksLikeMindMapContent,
  parseMindMapContent,
} from './mindmap'

const SAMPLE_MIND_JSON = JSON.stringify({
  schemaVersion: 1,
  layout: 'logicalStructure',
  theme: { template: 'default', config: {} },
  root: {
    data: { text: '第一个思维导图', expand: true, uid: 'root-1' },
    children: [
      { data: { text: '分支主题 1', uid: 'n-1' }, children: [] },
      {
        data: { text: '二级节点', uid: 'n-2' },
        children: [{ data: { text: '三级节点', uid: 'n-3' }, children: [] }],
      },
    ],
  },
})

describe('mindmap helpers', () => {
  it('detects .mind paths case-insensitively', () => {
    expect(isMindMapPath('第一个思维导图.mind')).toBe(true)
    expect(isMindMapPath('folder/diagram.MIND')).toBe(true)
    expect(isMindMapPath('notes/welcome.md')).toBe(false)
    expect(isMindMapPath('')).toBe(false)
    expect(isMindMapPath(null)).toBe(false)
  })

  it('sniffs mindmap JSON content for pathless shares without false positives', () => {
    expect(looksLikeMindMapContent(SAMPLE_MIND_JSON)).toBe(true)
    expect(looksLikeMindMapContent('# Markdown Heading\n\nhello')).toBe(false)
    expect(looksLikeMindMapContent('{"foo":"bar"}')).toBe(false)
    expect(isMindMapEntry('自定义分享标题', SAMPLE_MIND_JSON, true)).toBe(true)
    expect(isMindMapEntry('notes/doc.md', SAMPLE_MIND_JSON, false)).toBe(false)
  })

  it('parses valid mindmap documents and counts nodes', () => {
    const res = parseMindMapContent(SAMPLE_MIND_JSON)
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.doc.layout).toBe('logicalStructure')
      expect(res.doc.root.data.text).toBe('第一个思维导图')
      expect(countMindMapNodes(res.doc.root)).toBe(4)
    }
  })

  it('returns structured errors for empty or malformed content', () => {
    expect(parseMindMapContent('   ')).toEqual({ ok: false, error: 'empty' })
    const bad = parseMindMapContent('{invalid json')
    expect(bad.ok).toBe(false)
    const missingRoot = parseMindMapContent('{"schemaVersion":1}')
    expect(missingRoot.ok).toBe(false)
  })

  it('builds light and dark theme configs safely outside DOM', () => {
    const light = buildMindMapThemeConfig(false)
    const dark = buildMindMapThemeConfig(true)
    expect(light.backgroundColor).toBeTruthy()
    expect(dark.backgroundColor).toBeTruthy()
    expect(light.backgroundColor).not.toBe(dark.backgroundColor)
  })
})
