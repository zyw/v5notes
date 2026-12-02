export interface PublishFrontmatter {
  publish: boolean | null
  permalink: string | null
  title: string | null
}

function unquote(value: string): string {
  const trimmed = value.trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
    || (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim()
  }
  return trimmed
}

function normalizePermalink(raw: string): string | null {
  const cleaned = unquote(raw).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').trim()
  return cleaned || null
}

export function parsePublishFrontmatter(markdown: string): PublishFrontmatter {
  const normalized = (markdown || '').replace(/\r\n/g, '\n')
  if (!normalized.startsWith('---\n')) {
    return { publish: null, permalink: null, title: null }
  }
  const endIdx = normalized.indexOf('\n---\n', 4)
  const blockEnd = endIdx !== -1 ? endIdx : normalized.endsWith('\n---') ? normalized.length - 4 : -1
  if (blockEnd === -1) {
    return { publish: null, permalink: null, title: null }
  }
  const yamlBlock = normalized.slice(4, blockEnd)
  let publish: boolean | null = null
  let permalink: string | null = null
  let title: string | null = null

  for (const rawLine of yamlBlock.split('\n')) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const sepIdx = line.indexOf(':')
    if (sepIdx <= 0) continue
    const key = line.slice(0, sepIdx).trim().toLowerCase()
    const val = line.slice(sepIdx + 1).trim()
    if (key === 'publish') {
      const lower = unquote(val).toLowerCase()
      if (lower === 'true') publish = true
      else if (lower === 'false') publish = false
    } else if (key === 'permalink') {
      permalink = normalizePermalink(val)
    } else if (key === 'title') {
      const t = unquote(val)
      if (t) title = t.slice(0, 255)
    }
  }

  return { publish, permalink, title }
}
