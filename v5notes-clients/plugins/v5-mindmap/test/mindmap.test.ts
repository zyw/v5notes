import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  createDefaultMindMap,
  extractOutline,
  initialMindMapContent,
  isVaultRelativeImage,
  mindMapToMarkdown,
  normalizeEmbedHeight,
  parseMarkdownToMindMap,
  parseMindMapBlockSource,
  parseMindMapDocument,
  resolveVaultRelativePath,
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

  it('parses inline Markdown heading trees and nested lists into MindMapNode', () => {
    const tree = parseMarkdownToMindMap(`
# v5md
## 数据模型
### Markdown 唯一源
### 无私有 JSON
## 编辑体验
- 标记按需显形
- 中文输入法友好
  - 拼音不中断
`)
    expect(tree).not.toBeNull()
    expect(tree?.data.text).toBe('v5md')
    expect(tree?.children?.map((c) => c.data.text)).toEqual(['数据模型', '编辑体验'])
    expect(tree?.children?.[0].children?.map((c) => c.data.text)).toEqual(['Markdown 唯一源', '无私有 JSON'])
    expect(tree?.children?.[1].children?.[1].children?.[0].data.text).toBe('拼音不中断')
  })

  it('resolves vault-relative paths safely and rejects escaping above vault root', () => {
    expect(resolveVaultRelativePath('docs/sub/note.md', './arch.mind')).toBe('docs/sub/arch.mind')
    expect(resolveVaultRelativePath('docs/sub/note.md', '../maps/arch.mind')).toBe('docs/maps/arch.mind')
    expect(resolveVaultRelativePath('docs/sub/note.md', 'shared/arch.mind')).toBe('shared/arch.mind')
    expect(resolveVaultRelativePath('docs/note.md', '[[maps/arch.mind|架构]]')).toBe('maps/arch.mind')
    expect(resolveVaultRelativePath('note.md', '../outside.mind')).toBeNull()
  })

  it('parses mindmap fence blocks for both .mind file references and inline Markdown trees', () => {
    const bare = parseMindMapBlockSource('架构/v5md.mind')
    expect(bare.kind).toBe('file')
    if (bare.kind === 'file') {
      expect(bare.target).toBe('架构/v5md.mind')
      expect(bare.height).toBe('360px')
    }

    const singleLineDirective = parseMindMapBlockSource('src=./第一个思维导图.mind')
    expect(singleLineDirective.kind).toBe('file')
    if (singleLineDirective.kind === 'file') {
      expect(singleLineDirective.target).toBe('./第一个思维导图.mind')
      expect(resolveVaultRelativePath('欢迎.md', singleLineDirective.target)).toBe('第一个思维导图.mind')
    }

    const directive = parseMindMapBlockSource('src="架构/v5md 设计.mind"\nheight=480px\ntheme=rainbowCurve')
    expect(directive.kind).toBe('file')
    if (directive.kind === 'file') {
      expect(directive.target).toBe('架构/v5md 设计.mind')
      expect(directive.height).toBe('480px')
      expect(directive.theme).toBe('rainbowCurve')
    }

    const inline = parseMindMapBlockSource('height=420px\n# v5md\n## 插件生态\n### Mindmap 导图')
    expect(inline.kind).toBe('inline')
    if (inline.kind === 'inline') {
      expect(inline.theme).toBe('markmap')
      expect(inline.layout).toBe('logicalStructure')
      expect(inline.height).toBe('420px')
      expect(inline.root.data.text).toBe('v5md')
      expect(inline.root.children?.[0].children?.[0].data.text).toBe('Mindmap 导图')
    }

    expect(normalizeEmbedHeight('100')).toBe('200px')
    expect(normalizeEmbedHeight('1200px')).toBe('900px')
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

  it('provides 7 distinct theme presets including markmap rainbow underline style', () => {
    expect(SUPPORTED_THEMES.length).toBe(7)
    expect(normalizeMindMapThemeId('markmap')).toBe('markmap')
    expect(normalizeMindMapThemeId('unknown-theme')).toBe('default')

    const markmapLight = buildMindMapThemeBundle('markmap', {}, 'light')
    expect(markmapLight.id).toBe('markmap')
    expect(markmapLight.themeConfig.nodeUseLineStyle).toBe(true)
    expect(markmapLight.themeConfig.lineStyle).toBe('curve')
    expect(markmapLight.rainbowLines.open).toBe(true)
    expect(markmapLight.rainbowLines.colorsList.length).toBeGreaterThanOrEqual(6)
    expect(markmapLight.expandBtn.alwaysShowExpandBtn).toBe(true)
    expect(markmapLight.expandBtn.expandBtnIcon.close).toContain('<svg')

    const markmapDark = buildMindMapThemeBundle('markmap', {}, 'dark')
    expect(markmapDark.themeConfig.backgroundColor).not.toBe(markmapLight.themeConfig.backgroundColor)
    expect(markmapDark.expandBtn.expandBtnStyle.fill).toBe(markmapDark.themeConfig.backgroundColor)

    const minimal = buildMindMapThemeBundle('minimalLine', {}, 'light')
    expect(minimal.themeConfig.nodeUseLineStyle).toBe(true)
    expect(minimal.rainbowLines.open).toBe(false)
    expect(minimal.expandBtn.alwaysShowExpandBtn).toBe(false)

    const cyber = buildMindMapThemeBundle('cyberDark', {}, 'light')
    expect(cyber.themeConfig.backgroundColor).toBe('#0f172a')
    expect(cyber.rainbowLines.open).toBe(true)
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
    const registeredBlocks: any[] = []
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
      registerMarkdownBlock(spec: any) {
        registeredBlocks.push(spec)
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

      expect(registeredBlocks).toHaveLength(1)
      expect(registeredBlocks[0].id).toBe('mindmap')
      expect(registeredBlocks[0].lang).toBe('mindmap')
      expect(typeof registeredBlocks[0].mount).toBe('function')
      expect(registeredBlocks[0].toolbar?.length).toBe(1)
      expect(registeredBlocks[0].slash?.length).toBe(2)
      expect(registeredCommands).toHaveLength(1)
    } finally {
      if (typeof prevDoc === 'undefined') delete (globalThis as any).document
      if (typeof prevWin === 'undefined') delete (globalThis as any).window
    }
  })
})
