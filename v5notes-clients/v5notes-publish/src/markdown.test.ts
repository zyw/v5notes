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

  it('resolves local and external images with size suffixes and URL-encoded filenames', () => {
    const md = [
      '![逻辑节点->列表](attachments/d3fdb793-172a-436e-bb86-5c8b19b7e452.webp =1020x)',
      '![中文图](attachments/%E7%85%A7%E7%89%87%201.png =800x600)',
      '![外链图](https://example.com/demo.png =640x)',
    ].join('\n\n')
    const res = renderMarkdown(md, {
      currentRelPath: 'notes/sub/jpom.md',
      assets: [
        {
          relPath: 'attachments/d3fdb793-172a-436e-bb86-5c8b19b7e452.webp',
          contentHash: 'sha256:aa',
          mimeType: 'image/webp',
          sizeBytes: 2048,
          url: '/public/v1/assets/share/1/sha256:aa',
        },
        {
          relPath: 'attachments/照片 1.png',
          contentHash: 'sha256:bb',
          mimeType: 'image/png',
          sizeBytes: 1024,
          url: '/public/v1/assets/share/1/sha256:bb',
        },
      ],
    })

    expect(res.html).not.toContain('图片未包含')
    expect(res.html).toContain('src="/public/v1/assets/share/1/sha256:aa" alt="逻辑节点-&gt;列表" style="width:1020px;height:auto"')
    expect(res.html).toContain('src="/public/v1/assets/share/1/sha256:bb" alt="中文图" style="width:800px;height:600px"')
    expect(res.html).toContain('src="https://example.com/demo.png" alt="外链图" style="width:640px;height:auto"')
  })

  it('renders fenced video and audio blocks and media embeds as HTML5 players', () => {
    const md = [
      '```video',
      'src=attachments/video.mp4 poster=/samples/missing.jpg title="v5md 使用手册 · 功能演示"',
      '```',
      '',
      '```audio',
      'src=attachments/voice.mp3 title="语音备忘"',
      '```',
      '',
      '![演示](attachments/video.mp4)',
    ].join('\n')

    const res = renderMarkdown(md, {
      currentRelPath: 'notes/demo.md',
      unlockToken: 'tok1',
      assets: [
        {
          relPath: 'attachments/video.mp4',
          contentHash: 'sha256:vid',
          mimeType: 'video/mp4',
          sizeBytes: 4096,
          url: '/public/v1/assets/share/1/sha256:vid',
        },
        {
          relPath: 'attachments/voice.mp3',
          contentHash: 'sha256:aud',
          mimeType: 'audio/mpeg',
          sizeBytes: 1024,
          url: '/public/v1/assets/share/1/sha256:aud',
        },
      ],
    })

    expect(res.html).not.toContain('language-video')
    expect(res.html).toContain('<video controls playsinline preload="metadata" src="/public/v1/assets/share/1/sha256:vid?unlock=tok1"></video>')
    expect(res.html).not.toContain('poster=')
    expect(res.html).toContain('<figcaption class="pub-media-caption">v5md 使用手册 · 功能演示</figcaption>')
    expect(res.html).toContain('<audio controls preload="metadata" src="/public/v1/assets/share/1/sha256:aud?unlock=tok1"></audio>')
    expect(res.html).toContain('<video class="pub-inline-video" controls playsinline preload="metadata" src="/public/v1/assets/share/1/sha256:vid?unlock=tok1"></video>')
  })
})
