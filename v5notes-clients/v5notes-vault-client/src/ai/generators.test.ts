// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import {
  clearAllAiHistory,
  extractMarkdownTitle,
  extractMermaidSource,
  extractMindMapPreviewSource,
  loadAiHistory,
  mindMapDocumentToBlockSource,
  normalizeMindMapBlock,
  normalizeMindMapDocumentJson,
  parseMindMapOutlineTree,
  redactSensitiveText,
  sanitizeNoteFilename,
  saveAiHistory,
} from './index'

describe('AI redaction & generators', () => {
  it('redacts API keys, Bearer tokens, PEM blocks, and passwords', () => {
    const sample = [
      'OPENAI_API_KEY=sk-1234567890abcdef123456',
      'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
      'password: SuperSecretPassword',
      '-----BEGIN PRIVATE KEY-----\nabc123\n-----END PRIVATE KEY-----',
    ].join('\n')

    const redacted = redactSensitiveText(sample)
    expect(redacted).not.toContain('sk-1234567890')
    expect(redacted).not.toContain('eyJhbGciOiJI')
    expect(redacted).not.toContain('SuperSecretPassword')
    expect(redacted).not.toContain('abc123')
    expect(redacted).toContain('[REDACTED:SECRET]')
    expect(redacted).toContain('[REDACTED:BEARER]')
    expect(redacted).toContain('[REDACTED:PRIVATE_KEY]')
  })

  it('normalizes native .mind JSON to SimpleMindMap schemaVersion 1', () => {
    const raw = [
      '```json',
      JSON.stringify({
        layout: 'mindMap',
        root: {
          data: { text: '架构总览' },
          children: [{ text: '前端层' }, { data: { text: '后端层' } }],
        },
      }),
      '```',
    ].join('\n')

    const res = normalizeMindMapDocumentJson(raw)
    expect(res.doc.schemaVersion).toBe(1)
    expect(res.doc.layout).toBe('mindMap')
    expect(res.title).toBe('架构总览')
    expect(res.doc.root.children).toHaveLength(2)
    expect(res.doc.root.children?.[0].data.text).toBe('前端层')
  })

  it('extracts and normalizes inline ```mindmap block', () => {
    const raw = '```mindmap\nlayout=logicalStructure\n# 学习计划\n## 第一阶段\n- 基础\n```'
    const res = normalizeMindMapBlock(raw)
    expect(res.title).toBe('学习计划')
    expect(res.fenced).toContain('```mindmap')
    expect(res.source).toContain('# 学习计划')
  })

  it('extracts Mermaid diagram source and detects title', () => {
    const raw = '```mermaid\nsequenceDiagram\n  A->>B: Hello\n```'
    const res = extractMermaidSource(raw)
    expect(res.title).toBe('时序图')
    expect(res.source).toContain('sequenceDiagram')
    expect(res.fenced.startsWith('```mermaid')).toBe(true)
  })

  it('extracts Markdown title and sanitizes filenames', () => {
    expect(extractMarkdownTitle('# 产品设计：AI/MCP\n\n正文')).toBe('产品设计：AI/MCP')
    expect(sanitizeNoteFilename('测试/路径:非法*字符?')).toBe('测试-路径-非法-字符-')
  })

  it('persists and clears local AI chat history', () => {
    clearAllAiHistory()
    saveAiHistory(
      'vault-test',
      [{ id: '1', role: 'user', content: 'hi', mode: 'chat', createdAt: '2026-12-08T00:00:00Z' }],
      true,
    )
    expect(loadAiHistory('vault-test')).toHaveLength(1)
    expect(clearAllAiHistory()).toBeGreaterThanOrEqual(1)
    expect(loadAiHistory('vault-test')).toHaveLength(0)
  })

  it('extracts preview source for both mindmap-block and mindmap-file artifacts', () => {
    const blockSrc = extractMindMapPreviewSource({
      kind: 'mindmap-block',
      title: '欢迎来到 MyVault-1129',
      payload: '```mindmap\nlayout=logicalStructure\n# 欢迎来到 MyVault-1129\n## 什么是 Vault\n- 本地笔记库\n```',
      valid: true,
    })
    expect(blockSrc).toContain('layout=logicalStructure')
    expect(blockSrc).toContain('# 欢迎来到 MyVault-1129')

    const { doc, json } = normalizeMindMapDocumentJson(
      JSON.stringify({
        layout: 'mindMap',
        root: {
          data: { text: '架构总览' },
          children: [
            {
              data: { text: '前端层' },
              children: [{ data: { text: 'Vue 3' } }],
            },
          ],
        },
      }),
    )
    expect(mindMapDocumentToBlockSource(doc)).toBe('layout=mindMap\n# 架构总览\n## 前端层\n- Vue 3')
    const fileSrc = extractMindMapPreviewSource({
      kind: 'mindmap-file',
      title: '架构总览',
      payload: json,
      valid: true,
    })
    expect(fileSrc).toBe('layout=mindMap\n# 架构总览\n## 前端层\n- Vue 3')
    expect(
      extractMindMapPreviewSource({
        kind: 'markdown',
        title: '普通笔记',
        payload: '# Hello',
        valid: true,
      }),
    ).toBeNull()
  })

  it('parses inline mindmap directives, headings, and nested lists into a tree', () => {
    const tree = parseMindMapOutlineTree(
      [
        'layout=logicalStructure',
        '# 欢迎来到 MyVault-1129',
        '## 什么是 Vault',
        '- 本地笔记库',
        '  - 笔记 = .md 文件',
        '  - 可在左侧树浏览',
        '## 附加能力',
        '- 支持思维导图',
      ].join('\n'),
    )
    expect(tree?.data.text).toBe('欢迎来到 MyVault-1129')
    expect(tree?.children).toHaveLength(2)
    expect(tree?.children?.[0].data.text).toBe('什么是 Vault')
    expect(tree?.children?.[0].children?.[0].data.text).toBe('本地笔记库')
    expect(tree?.children?.[0].children?.[0].children?.map(n => n.data.text)).toEqual([
      '笔记 = .md 文件',
      '可在左侧树浏览',
    ])
  })
})
