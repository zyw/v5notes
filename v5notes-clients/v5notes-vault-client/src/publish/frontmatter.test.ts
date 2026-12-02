import { describe, expect, it } from 'vitest'
import { parsePublishFrontmatter } from './frontmatter'

describe('parsePublishFrontmatter', () => {
  it('parses publish, permalink, and title from leading YAML block', () => {
    const md = [
      '---',
      'title: "读书指南"',
      'publish: true',
      'permalink: /guides/reading/',
      '---',
      '# 正文',
    ].join('\n')

    expect(parsePublishFrontmatter(md)).toEqual({
      publish: true,
      permalink: 'guides/reading',
      title: '读书指南',
    })
  })

  it('respects explicit publish: false and handles missing frontmatter', () => {
    expect(parsePublishFrontmatter('---\npublish: false\n---\nhi')).toEqual({
      publish: false,
      permalink: null,
      title: null,
    })
    expect(parsePublishFrontmatter('# 普通笔记')).toEqual({
      publish: null,
      permalink: null,
      title: null,
    })
  })
})
