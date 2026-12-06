import { describe, expect, it } from 'vitest'
import { buildSitePageHref, parsePublishRoute } from './router'

describe('parsePublishRoute', () => {
  it('parses single-note share routes', () => {
    expect(parsePublishRoute('/s/abc123XYZ')).toEqual({ kind: 'share', token: 'abc123XYZ' })
  })

  it('parses site root and nested page routes', () => {
    expect(parsePublishRoute('/p/research-notes')).toEqual({
      kind: 'site',
      slug: 'research-notes',
      pagePath: null,
    })
    expect(parsePublishRoute('/p/research-notes/%E6%96%87%E7%8C%AE/intro.md')).toEqual({
      kind: 'site',
      slug: 'research-notes',
      pagePath: '文献/intro.md',
    })
  })

  it('builds encoded site page hrefs', () => {
    expect(buildSitePageHref('my-site', '文献/读书笔记.md')).toBe(
      '/p/my-site/%E6%96%87%E7%8C%AE/%E8%AF%BB%E4%B9%A6%E7%AC%94%E8%AE%B0.md',
    )
    expect(buildSitePageHref('my-site', '文献/读书笔记.md', true)).toBe(
      '/%E6%96%87%E7%8C%AE/%E8%AF%BB%E4%B9%A6%E7%AC%94%E8%AE%B0.md',
    )
    expect(buildSitePageHref('my-site', '文献/读书笔记.md', false, 'SecRetKey123')).toBe(
      '/p/my-site/%E6%96%87%E7%8C%AE/%E8%AF%BB%E4%B9%A6%E7%AC%94%E8%AE%B0.md?key=SecRetKey123',
    )
  })
})
