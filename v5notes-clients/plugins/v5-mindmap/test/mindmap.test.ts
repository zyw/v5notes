import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  createDefaultMindMap,
  extractOutline,
  initialMindMapContent,
  isVaultRelativeImage,
  mindMapToMarkdown,
  parseMindMapDocument,
  restoreVaultImagePaths,
  serializeMindMapDocument,
} from '../src/serializer'
import {
  buildMindMapThemeBundle,
  buildMindMapThemeConfig,
  isDarkColor,
  normalizeMindMapThemeId,
  SUPPORTED_THEMES,
} from '../src/themeBridge'

describe('serializer', () => {
  it('generates valid initial content with {title} placeholder', () => {
    const raw = initialMindMapContent().replace('{title}', '项目架构')
    const parsed = parseMindMapDocument(raw)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.doc.root.data.text).toBe('项目架构')
    expect(parsed.doc.layout).toBe('logicalStructure')
    expect(parsed.doc.root.children?.length).toBe(2)
  })

  it('handles empty text gracefully and reports corrupted JSON without throwing', () => {
    const empty = parseMindMapDocument('   ')
    expect(empty.ok).toBe(true)

    const broken = parseMindMapDocument('{ not json')
    expect(broken.ok).toBe(false)

    const missingRoot = parseMindMapDocument(JSON.stringify({ hello: 'world' }))
    expect(missingRoot.ok).toBe(false)
  })

  it('round-trips serialized document and extracts outline entries', () => {
    const doc = createDefaultMindMap('产品路线')
    doc.root.children = [
      {
        data: { text: '<b>第一阶段</b>' },
        children: [{ data: { text: 'MVP 验证' }, children: [] }],
      },
      { data: { text: '第二阶段' }, children: [] },
    ]
    const raw = serializeMindMapDocument(doc)
    const reparsed = parseMindMapDocument(raw)
    expect(reparsed.ok).toBe(true)
    if (!reparsed.ok) return

    const outline = extractOutline(reparsed.doc.root)
    expect(outline).toEqual([
      { depth: 1, text: '产品路线', start: 0 },
      { depth: 2, text: '第一阶段', start: 1 },
      { depth: 3, text: 'MVP 验证', start: 2 },
      { depth: 2, text: '第二阶段', start: 3 },
    ])
  })

  it('exports mind map tree to clean Markdown outline', () => {
    const doc = createDefaultMindMap('知识库')
    doc.root.children = [
      {
        data: { text: '前端' },
        children: [
          {
            data: { text: 'Vue 3' },
            children: [{ data: { text: 'Composition API' }, children: [] }],
          },
        ],
      },
    ]
    const md = mindMapToMarkdown(doc.root)
    expect(md).toContain('# 知识库')
    expect(md).toContain('## 前端')
    expect(md).toContain('### Vue 3')
    expect(md).toContain('- Composition API')
  })

  it('restores vault-relative image paths before persistence', () => {
    expect(isVaultRelativeImage('attachments/pic.png')).toBe(true)
    expect(isVaultRelativeImage('https://example.com/a.png')).toBe(false)
    expect(isVaultRelativeImage('data:image/png;base64,abc')).toBe(false)

    const restored = restoreVaultImagePaths({
      data: {
        text: '图例',
        image: 'asset://localhost/attachments/pic.png',
        _vaultImagePath: 'attachments/pic.png',
      },
      children: [],
    })
    expect(restored.data.image).toBe('attachments/pic.png')
    expect('_vaultImagePath' in restored.data).toBe(false)
  })
})

describe('themeBridge', () => {
  it('detects light and dark colors and builds theme config', () => {
    expect(isDarkColor('#181a1b')).toBe(true)
    expect(isDarkColor('#faf9f6')).toBe(false)

    const darkCfg = buildMindMapThemeConfig({
      '--bg': '#181a1b',
      '--panel': '#232629',
      '--ink': '#e8eaed',
      '--accent': '#4ade80',
    })
    expect(darkCfg.backgroundColor).toBe('#181a1b')
    expect(darkCfg.root.fillColor).toBe('#4ade80')
  })
})

describe('built main.js host contract', () => {
  it('loads via host Function loader and registers .mind editor provider', async () => {
    const mainPath = resolve(__dirname, '../main.js')
    const source = readFileSync(mainPath, 'utf8')
    expect(source).not.toContain('@v5notes/vault-plugin-api')

    const prevDoc = (globalThis as any).document
    const prevWin = (globalThis as any).window
    if (typeof prevDoc === 'undefined') {
      ;(globalThis as any).document = { documentElement: {} }
    }
    if (typeof prevWin === 'undefined') {
      ;(globalThis as any).window = globalThis
    }

    const registeredEditors: any[] = []
    const registeredCommands: any[] = []

    class MockPlugin {
      app: any
      manifest: any
      constructor(app: any, manifest: any) {
        this.app = app
        this.manifest = manifest
      }
      registerEditorProvider(spec: any) {
        registeredEditors.push(spec)
      }
      addCommand(cmd: any) {
        registeredCommands.push(cmd)
      }
    }

    try {
      const moduleObj = { exports: {} as any }
      const fn = new Function(
        'Plugin',
        'module',
        'exports',
        `${source}\n;return module.exports.default || module.exports;`,
      )
      const PluginClass = fn(MockPlugin, moduleObj, moduleObj.exports)
      expect(typeof PluginClass).toBe('function')

      const instance = new PluginClass({ workspace: { openNotice: () => {} } }, { id: 'v5-mindmap' })
      await instance.onload()

      expect(registeredEditors).toHaveLength(1)
      expect(registeredEditors[0].id).toBe('v5-mindmap')
      expect(registeredEditors[0].docKind).toBe('mindmap')
      expect(registeredEditors[0].docKindSpec.extension).toBe('.mind')
      expect(typeof registeredEditors[0].mount).toBe('function')
      expect(registeredCommands).toHaveLength(1)
    } finally {
      if (typeof prevDoc === 'undefined') delete (globalThis as any).document
      if (typeof prevWin === 'undefined') delete (globalThis as any).window
    }
  })
})
