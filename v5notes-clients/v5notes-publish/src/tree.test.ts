import { describe, expect, it } from 'vitest'
import type { PublicPageMeta } from './api'
import { buildPageTree, getAncestorDirPaths } from './tree'

function makePage(relPath: string, title: string, sortOrder: number): PublicPageMeta {
  return {
    pageId: relPath,
    relPath,
    permalink: null,
    title,
    contentHash: 'hash',
    sizeBytes: 100,
    sortOrder,
    publishedAt: '2026-12-06T00:00:00Z',
  }
}

describe('buildPageTree', () => {
  it('separates folder children from root-level pages', () => {
    const pages = [
      makePage('日记/2026-11-21.md', '2026-11-21', 1),
      makePage('笔记-2026-11-21-0348.md', '笔记-2026-11-21-0348', 2),
      makePage('笔记-2026-11-21-0349.md', '笔记-2026-11-21-0349', 3),
      makePage('独挡.md', '独挡', 4),
      makePage('欢迎.md', '欢迎', 5),
    ]

    const tree = buildPageTree(pages)
    expect(tree).toHaveLength(5)
    expect(tree[0].kind).toBe('dir')
    if (tree[0].kind === 'dir') {
      expect(tree[0].name).toBe('日记')
      expect(tree[0].path).toBe('日记')
      expect(tree[0].children).toHaveLength(1)
      expect(tree[0].children[0].kind).toBe('page')
      expect(tree[0].children[0].name).toBe('2026-11-21')
    }
    expect(tree.slice(1).map(n => n.kind)).toEqual(['page', 'page', 'page', 'page'])
    expect(tree.slice(1).map(n => n.name)).toEqual([
      '笔记-2026-11-21-0348',
      '笔记-2026-11-21-0349',
      '独挡',
      '欢迎',
    ])
  })

  it('builds multi-level nested directories and places directories before sibling pages', () => {
    const pages = [
      makePage('欢迎.md', '欢迎', 1),
      makePage('指南/快速开始.md', '快速开始', 2),
      makePage('指南/进阶/配置.md', '配置', 3),
      makePage('指南/进阶/部署.md', '部署', 4),
    ]

    const tree = buildPageTree(pages)
    expect(tree.map(n => `${n.kind}:${n.name}`)).toEqual(['dir:指南', 'page:欢迎'])

    const guide = tree[0]
    expect(guide.kind).toBe('dir')
    if (guide.kind === 'dir') {
      expect(guide.children.map(n => `${n.kind}:${n.name}`)).toEqual(['dir:进阶', 'page:快速开始'])
      const adv = guide.children[0]
      expect(adv.kind).toBe('dir')
      if (adv.kind === 'dir') {
        expect(adv.path).toBe('指南/进阶')
        expect(adv.children.map(n => n.name)).toEqual(['配置', '部署'])
      }
    }
  })

  it('merges pages sharing the same folder even when non-contiguous in input', () => {
    const pages = [
      makePage('日记/2026-11-21.md', '2026-11-21', 1),
      makePage('欢迎.md', '欢迎', 2),
      makePage('日记/2026-11-22.md', '2026-11-22', 3),
    ]

    const tree = buildPageTree(pages)
    expect(tree.map(n => `${n.kind}:${n.name}`)).toEqual(['dir:日记', 'page:欢迎'])
    if (tree[0].kind === 'dir') {
      expect(tree[0].children.map(n => n.name)).toEqual(['2026-11-21', '2026-11-22'])
    }
  })
})

describe('getAncestorDirPaths', () => {
  it('returns all ancestor directory paths in top-down order', () => {
    expect(getAncestorDirPaths('指南/进阶/部署.md')).toEqual(['指南', '指南/进阶'])
    expect(getAncestorDirPaths('日记/2026-11-21.md')).toEqual(['日记'])
    expect(getAncestorDirPaths('欢迎.md')).toEqual([])
    expect(getAncestorDirPaths(null)).toEqual([])
  })
})
