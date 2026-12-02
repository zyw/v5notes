import { describe, expect, it } from 'vitest'
import { renderMarkdown, stripFrontmatter } from './markdown'

describe('renderMarkdown', () => {
  it('strips YAML frontmatter and extracts outline headings', () => {
    const md = ['---', 'publish: true', 'permalink: intro', '---', '# 标题一', '## 小节二'].join('\n')
    expect(stripFrontmatter(md)).toBe('# 标题一\n## 小节二')

    const res = renderMarkdown(md)
    expect(res.outline).toHaveLength(2)
    expect(res.outline[0]).toMatchObject({ level: 1, text: '标题一' })
    expect(res.html).toContain('<h1 id=')
    expect(res.html).not.toContain('publish: true')
  })

  it('escapes raw HTML tags to prevent XSS', () => {
    const res = renderMarkdown('<script>alert(1)</script>\n\n**safe**')
    expect(res.html).not.toContain('<script>')
    expect(res.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(res.html).toContain('<strong>safe</strong>')
  })

  it('rewrites local asset URLs and degrades unpublished internal links to plain text', () => {
    const md = '![图](./assets/cover.png)\n\n[[Published Page]] and [[Secret Draft]]'
    const res = renderMarkdown(md, {
      currentRelPath: 'docs/start.md',
      siteSlug: 'my-site',
      unlockToken: 'utok',
      assets: [
        {
          relPath: 'docs/assets/cover.png',
          contentHash: 'sha256:11',
          mimeType: 'image/png',
          sizeBytes: 120,
          url: '/public/v1/assets/site/1/sha256:11',
        },
      ],
      publishedPages: [
        {
          pageId: '1',
          relPath: 'docs/Published Page.md',
          permalink: null,
          title: 'Published Page',
          contentHash: 'sha256:22',
          sizeBytes: 10,
          sortOrder: 1,
          publishedAt: '2026-12-02T00:00:00Z',
        },
      ],
    })

    expect(res.html).toContain('src="/public/v1/assets/site/1/sha256:11?unlock=utok"')
    expect(res.html).toContain('<a class="internal-link"')
    expect(res.html).toContain('<span class="unpublished-link" title="未发布文档">Secret Draft</span>')
  })
})
