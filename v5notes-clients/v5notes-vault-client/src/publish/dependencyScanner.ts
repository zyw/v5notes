export interface ScanDependenciesResult {
  /** Vault-relative asset paths referenced via markdown or wikilink embeds. */
  assetPaths: string[]
  /** Vault-relative note paths or wikilink targets referenced from markdown. */
  noteLinks: string[]
}

const MD_LINK_RE = /(!?)\[[^\]]*\]\(([^)\n]+)\)/g
const WIKI_EMBED_RE = /!\[\[([^\]|#\n]+)(?:#[^\]|\n]+)?(?:\|[^\]]*)?\]\]/g
const WIKI_LINK_RE = /(?<!!)\[\[([^\]|#\n]+)(?:#[^\]|\n]+)?(?:\|[^\]]*)?\]\]/g

function isExternalUrl(target: string): boolean {
  const lower = target.trim().toLowerCase()
  return (
    lower.startsWith('http://')
    || lower.startsWith('https://')
    || lower.startsWith('data:')
    || lower.startsWith('mailto:')
    || lower.startsWith('tel:')
    || lower.startsWith('#')
  )
}

function stripOptionalTitleAndSize(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed.startsWith('<') && trimmed.includes('>')) {
    return trimmed.slice(1, trimmed.indexOf('>')).trim()
  }
  // Strip optional Markdown title ("..." / '...') and/or image size suffix (=WxH, =Wx, =xH)
  const suffixIdx = trimmed.search(/\s+(?:["']|=(?:\d+%?x\d*%?|\d*%?x\d+%?)(?:\s|$))/i)
  return suffixIdx > 0 ? trimmed.slice(0, suffixIdx).trim() : trimmed
}

function safeDecodePath(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

export function resolveVaultRelativePath(sourceNotePath: string, rawTarget: string): string | null {
  const cleaned = stripOptionalTitleAndSize(rawTarget).split('#')[0].split('?')[0].trim()
  if (!cleaned || isExternalUrl(cleaned)) return null

  const normalizedSource = sourceNotePath.replace(/\\/g, '/').replace(/^\/+/, '')
  const sourceDirParts = normalizedSource.split('/').slice(0, -1)
  const target = safeDecodePath(cleaned).replace(/\\/g, '/')
  const isVaultRootAttachment =
    target === 'attachments'
    || target.startsWith('attachments/')
    || target === '附件'
    || target.startsWith('附件/')

  const baseParts = (target.startsWith('/') || isVaultRootAttachment) ? [] : [...sourceDirParts]
  for (const seg of target.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') {
      if (baseParts.length === 0) return null
      baseParts.pop()
    } else {
      baseParts.push(seg)
    }
  }
  return baseParts.length ? baseParts.join('/') : null
}

function isLikelyAsset(relPath: string): boolean {
  const lower = relPath.toLowerCase()
  return !lower.endsWith('.md') && !lower.endsWith('.txt')
}

export function scanMarkdownDependencies(sourceNotePath: string, markdown: string): ScanDependenciesResult {
  const assets = new Set<string>()
  const notes = new Set<string>()
  const text = markdown || ''

  for (const match of text.matchAll(MD_LINK_RE)) {
    const isEmbed = match[1] === '!'
    const rawTarget = match[2]
    const resolved = resolveVaultRelativePath(sourceNotePath, rawTarget)
    if (!resolved) continue
    if (isEmbed || isLikelyAsset(resolved)) {
      assets.add(resolved)
    } else {
      notes.add(resolved)
    }
  }

  for (const match of text.matchAll(WIKI_EMBED_RE)) {
    const target = match[1].trim()
    if (!target || isExternalUrl(target)) continue
    const resolved = target.includes('/')
      ? resolveVaultRelativePath(sourceNotePath, target)
      : target
    if (resolved) assets.add(resolved)
  }

  for (const match of text.matchAll(WIKI_LINK_RE)) {
    const target = match[1].trim()
    if (!target || isExternalUrl(target)) continue
    const withExt = /\.[a-z0-9]+$/i.test(target) ? target : `${target}.md`
    const resolved = target.includes('/')
      ? resolveVaultRelativePath(sourceNotePath, withExt)
      : withExt
    if (resolved) notes.add(resolved)
  }

  return {
    assetPaths: [...assets],
    noteLinks: [...notes],
  }
}

export function guessMimeType(relPath: string): string {
  const lower = relPath.toLowerCase()
  if (lower.endsWith('.png')) return 'image/png'
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg'
  if (lower.endsWith('.gif')) return 'image/gif'
  if (lower.endsWith('.webp')) return 'image/webp'
  if (lower.endsWith('.svg')) return 'image/svg+xml'
  if (lower.endsWith('.pdf')) return 'application/pdf'
  if (lower.endsWith('.mp4')) return 'video/mp4'
  if (lower.endsWith('.mp3')) return 'audio/mpeg'
  if (lower.endsWith('.m4a')) return 'audio/mp4'
  return 'application/octet-stream'
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize)
    binary += String.fromCharCode(...chunk)
  }
  return btoa(binary)
}
