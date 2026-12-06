import type { PublicPageMeta } from './api'

export interface PageTreeDirNode {
  kind: 'dir'
  name: string
  path: string
  children: PageTreeNode[]
  sortOrder: number
}

export interface PageTreeFileNode {
  kind: 'page'
  name: string
  path: string
  page: PublicPageMeta
  sortOrder: number
}

export type PageTreeNode = PageTreeDirNode | PageTreeFileNode

function splitRelPath(relPath: string): string[] {
  return relPath
    .replace(/\\/g, '/')
    .split('/')
    .map(seg => seg.trim())
    .filter(Boolean)
}

export function getAncestorDirPaths(relPath: string | null | undefined): string[] {
  if (!relPath) return []
  const segments = splitRelPath(relPath)
  if (segments.length <= 1) return []
  const dirs: string[] = []
  let current = ''
  for (let i = 0; i < segments.length - 1; i += 1) {
    current = current ? `${current}/${segments[i]}` : segments[i]
    dirs.push(current)
  }
  return dirs
}

function compareNodes(a: PageTreeNode, b: PageTreeNode): number {
  if (a.kind !== b.kind) {
    return a.kind === 'dir' ? -1 : 1
  }
  if (a.sortOrder !== b.sortOrder) {
    return a.sortOrder - b.sortOrder
  }
  return a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true, sensitivity: 'base' })
}

function sortTree(nodes: PageTreeNode[]): PageTreeNode[] {
  for (const node of nodes) {
    if (node.kind === 'dir') {
      sortTree(node.children)
    }
  }
  nodes.sort(compareNodes)
  return nodes
}

export function buildPageTree(pages: PublicPageMeta[]): PageTreeNode[] {
  const root: PageTreeNode[] = []
  const dirMap = new Map<string, PageTreeDirNode>()

  for (let index = 0; index < pages.length; index += 1) {
    const page = pages[index]
    const order = Number.isFinite(page.sortOrder) ? page.sortOrder : index
    const segments = splitRelPath(page.relPath)

    if (segments.length <= 1) {
      root.push({
        kind: 'page',
        name: page.title || segments[0] || page.relPath,
        path: page.relPath,
        page,
        sortOrder: order,
      })
      continue
    }

    let parentChildren = root
    let currentDirPath = ''

    for (let i = 0; i < segments.length - 1; i += 1) {
      const seg = segments[i]
      currentDirPath = currentDirPath ? `${currentDirPath}/${seg}` : seg
      let dirNode = dirMap.get(currentDirPath)
      if (!dirNode) {
        dirNode = {
          kind: 'dir',
          name: seg,
          path: currentDirPath,
          children: [],
          sortOrder: order,
        }
        dirMap.set(currentDirPath, dirNode)
        parentChildren.push(dirNode)
      } else if (order < dirNode.sortOrder) {
        dirNode.sortOrder = order
      }
      parentChildren = dirNode.children
    }

    parentChildren.push({
      kind: 'page',
      name: page.title || segments[segments.length - 1] || page.relPath,
      path: page.relPath,
      page,
      sortOrder: order,
    })
  }

  return sortTree(root)
}
