import { describe, expect, it } from 'vitest'
import type { PublicPageMeta, PublicSearchHit } from './api'
import { extractSnippet, highlightTerms, matchesAllTerms, mergeSiteSearchHits, splitSearchTerms } from './search'

describe('search helpers', () => {
  it('splits and deduplicates multi-term queries', () => {
    expect(splitSearchTerms('  Docker   nginx  docker  ')).toEqual(['docker', 'nginx'])
    expect(splitSearchTerms('   ')).toEqual([])
  })

  it('matches all terms case-insensitively', () => {
    const terms = splitSearchTerms('docker nginx')
    expect(matchesAllTerms('Using Docker with NGINX proxy', terms)).toBe(true)
    expect(matchesAllTerms('Only Docker here', terms)).toBe(false)
  })

  it('highlights multiple terms while escaping HTML', () => {
    expect(highlightTerms('<b>Docker</b> & Nginx', 'docker nginx')).toBe(
      '&lt;b&gt;<mark>Docker</mark>&lt;/b&gt; &amp; <mark>Nginx</mark>',
    )
  })

  it('extracts contextual snippets around the earliest matched term', () => {
    const text = '这是一段很长的前置背景介绍文字用于测试摘要截取功能，随后提到 Docker 容器与 Nginx 反向代理配置细节。'
    const snippet = extractSnippet(text, 'docker')
    expect(snippet).toContain('Docker')
    expect(snippet.startsWith('…')).toBe(true)
  })

  it('merges remote full-text hits ahead of local page metadata without duplicates', () => {
    const pages: PublicPageMeta[] = [
      {
        pageId: '1',
        relPath: 'guides/docker.md',
        permalink: null,
        title: 'Docker 指南',
        contentHash: 'sha256:1',
        sizeBytes: 100,
        sortOrder: 1,
        publishedAt: '2026-12-06T00:00:00Z',
      },
      {
        pageId: '2',
        relPath: 'ops/deploy.md',
        permalink: null,
        title: '部署手册',
        contentHash: 'sha256:2',
        sizeBytes: 200,
        sortOrder: 2,
        publishedAt: '2026-12-06T00:00:00Z',
      },
    ]

    const remoteHits: PublicSearchHit[] = [
      {
        relPath: 'ops/deploy.md',
        permalink: null,
        title: '部署手册',
        matchType: 'content',
        heading: '容器编排',
        snippet: '使用 Docker 启动服务',
        matchCount: 3,
        publishedAt: '2026-12-06T00:00:00Z',
      },
    ]

    const merged = mergeSiteSearchHits(pages, 'docker', remoteHits)
    expect(merged).toHaveLength(2)
    expect(merged[0]).toMatchObject({
      relPath: 'ops/deploy.md',
      matchType: 'content',
      heading: '容器编排',
      matchCount: 3,
    })
    expect(merged[1]).toMatchObject({
      relPath: 'guides/docker.md',
      matchType: 'title',
    })
  })
})
