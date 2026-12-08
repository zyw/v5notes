import { describe, expect, it } from 'vitest'
import { renderAiMarkdown } from './markdown'

describe('renderAiMarkdown', () => {
  it('renders headings, inline formatting, lists, and blockquotes', () => {
    const html = renderAiMarkdown(
      [
        '## 标题',
        '',
        '这是 **粗体**、*斜体*、`行内代码` 和 ~~删除线~~。',
        '',
        '- 第一项',
        '- [x] 已完成任务',
        '',
        '> 引用内容',
      ].join('\n'),
    )
    expect(html).toContain('<h2>标题</h2>')
    expect(html).toContain('<strong>粗体</strong>')
    expect(html).toContain('<em>斜体</em>')
    expect(html).toContain('<code>行内代码</code>')
    expect(html).toContain('<del>删除线</del>')
    expect(html).toContain('<ul>')
    expect(html).toContain('type="checkbox" disabled checked')
    expect(html).toContain('<blockquote>')
  })

  it('renders fenced code blocks with language badge and copy button, including unclosed streaming fences', () => {
    const html = renderAiMarkdown('```python\nprint("<hello>")\n```')
    expect(html).toContain('class="ai-md-code-block"')
    expect(html).toContain('<span class="ai-md-code-lang">python</span>')
    expect(html).toContain('data-ai-copy-code="1"')
    expect(html).toContain('&lt;hello&gt;')

    const streamingHtml = renderAiMarkdown('```ts\nconst x = 1')
    expect(streamingHtml).toContain('const x = 1')
    expect(streamingHtml).toContain('language-ts')
  })

  it('renders GFM tables with alignment', () => {
    const html = renderAiMarkdown('| 名称 | 数值 |\n| :--- | ---: |\n| A | 10 |')
    expect(html).toContain('<table>')
    expect(html).toContain('<th style="text-align:left">名称</th>')
    expect(html).toContain('<td style="text-align:right">10</td>')
  })

  it('sanitizes raw HTML and unsafe javascript links', () => {
    const html = renderAiMarkdown(
      '<script>alert(1)</script>\n\n[点我](javascript:alert(1)) [安全链接](https://example.com)',
    )
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;')
    expect(html).not.toContain('javascript:')
    expect(html).toContain('点我')
    expect(html).toContain('href="https://example.com"')
    expect(html).toContain('rel="noopener noreferrer"')
  })
})
