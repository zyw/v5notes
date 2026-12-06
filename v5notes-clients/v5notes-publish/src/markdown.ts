import type { PublicAsset, PublicPageMeta } from './api'

export interface OutlineItem {
  level: number
  text: string
  id: string
}

export interface RenderMarkdownOptions {
  currentRelPath?: string
  assets?: PublicAsset[] | null
  publishedPages?: PublicPageMeta[] | null
  siteSlug?: string
  unlockToken?: string
  accessKey?: string
}

export interface RenderedMarkdown {
  html: string
  outline: OutlineItem[]
}

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function stripFrontmatter(markdown: string): string {
  const normalized = (markdown || '').replace(/\r\n/g, '\n')
  if (!normalized.startsWith('---\n')) return normalized
  const endIdx = normalized.indexOf('\n---\n', 4)
  if (endIdx !== -1) return normalized.slice(endIdx + 5)
  if (normalized.endsWith('\n---')) return ''
  return normalized
}

function safeDecodePath(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

function resolveRelativePath(baseRelPath: string | undefined, target: string): string {
  const cleanTarget = safeDecodePath(target.split('#')[0].split('?')[0].trim()).replace(/\\/g, '/')
  if (!cleanTarget) return ''
  if (cleanTarget.startsWith('/')) return cleanTarget.replace(/^\/+/, '')
  const dirParts = (baseRelPath || '').replace(/\\/g, '/').split('/').slice(0, -1)
  const stack = [...dirParts]
  for (const seg of cleanTarget.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') {
      if (stack.length > 0) stack.pop()
    } else {
      stack.push(seg)
    }
  }
  return stack.join('/')
}

function findAssetUrl(target: string, options: RenderMarkdownOptions): string | null {
  const assets = options.assets || []
  if (assets.length === 0) return null
  const decodedTarget = safeDecodePath(target.split('#')[0].split('?')[0].trim()).replace(/\\/g, '/')
  const resolved = resolveRelativePath(options.currentRelPath, decodedTarget)
  const fileName = resolved.split('/').pop() || decodedTarget
  const hit =
    assets.find(a => a.relPath === resolved)
    || assets.find(a => a.relPath === decodedTarget)
    || assets.find(a => a.relPath === target)
    || assets.find(a => a.relPath.endsWith(`/${fileName}`) || a.relPath === fileName)
  if (!hit) return null
  const params: string[] = []
  if (options.unlockToken) params.push(`unlock=${encodeURIComponent(options.unlockToken)}`)
  if (options.accessKey) params.push(`key=${encodeURIComponent(options.accessKey)}`)
  if (params.length === 0) return hit.url
  const sep = hit.url.includes('?') ? '&' : '?'
  return `${hit.url}${sep}${params.join('&')}`
}

function findPublishedPage(target: string, options: RenderMarkdownOptions): PublicPageMeta | null {
  const pages = options.publishedPages || []
  if (pages.length === 0) return null
  const clean = target.split('#')[0].split('?')[0].trim()
  const resolved = resolveRelativePath(options.currentRelPath, clean)
  const withMd = /\.[a-z0-9]+$/i.test(clean) ? clean : `${clean}.md`
  const resolvedMd = /\.[a-z0-9]+$/i.test(resolved) ? resolved : `${resolved}.md`
  return (
    pages.find(
      p =>
        p.relPath === resolved
        || p.relPath === resolvedMd
        || p.relPath === clean
        || p.relPath === withMd
        || p.permalink === clean
        || p.title === clean,
    ) || null
  )
}

function isSafeHttpUrl(url: string): boolean {
  const lower = url.trim().toLowerCase()
  return lower.startsWith('http://') || lower.startsWith('https://') || lower.startsWith('#')
}

function detectMediaKind(target: string, mimeType?: string): 'video' | 'audio' | null {
  const mime = (mimeType || '').toLowerCase()
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('audio/')) return 'audio'
  const clean = target.split('#')[0].split('?')[0].trim().toLowerCase()
  if (/\.(mp4|webm|mov|ogv|m4v)$/.test(clean)) return 'video'
  if (/\.(mp3|m4a|wav|ogg|flac|aac)$/.test(clean)) return 'audio'
  return null
}

function sanitizeCssDimension(raw?: string): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (/^\d+(?:\.\d+)?(?:px|%|vw|vh|rem|em)?$/i.test(trimmed)) {
    return /^\d+(?:\.\d+)?$/.test(trimmed) ? `${trimmed}px` : trimmed
  }
  return null
}

function resolveMediaUrl(rawTarget: string, options: RenderMarkdownOptions): string | null {
  const trimmed = rawTarget.trim()
  if (!trimmed) return null
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  return findAssetUrl(trimmed, options)
}

function parseMediaBlockAttrs(rawBody: string): { attrs: Record<string, string>; flags: Set<string> } {
  const attrs: Record<string, string> = {}
  const flags = new Set<string>()
  const body = (rawBody || '').trim()
  if (!body) return { attrs, flags }

  const attrRe = /([a-zA-Z_-]+)\s*(?:=|:)\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))/g
  let matchedAny = false
  for (const m of body.matchAll(attrRe)) {
    matchedAny = true
    const key = m[1].toLowerCase()
    const val = (m[2] ?? m[3] ?? m[4] ?? '').trim()
    attrs[key] = val
  }

  const stripped = body.replace(attrRe, ' ')
  for (const token of stripped.split(/\s+/)) {
    const lower = token.trim().toLowerCase()
    if (lower === 'loop' || lower === 'muted' || lower === 'autoplay' || lower === 'controls') {
      flags.add(lower)
    }
  }

  if (!matchedAny) {
    const firstLine = body.split(/\r?\n/)[0]?.trim() || ''
    if (firstLine) attrs.src = firstLine
  }

  return { attrs, flags }
}

function renderMediaBlock(kind: 'video' | 'audio', rawBody: string, options: RenderMarkdownOptions): string {
  const { attrs, flags } = parseMediaBlockAttrs(rawBody)
  const rawSrc = attrs.src || ''
  const title = attrs.title || ''
  const resolvedSrc = resolveMediaUrl(rawSrc, options)
  if (!resolvedSrc) {
    const label = escapeHtml(title || rawSrc || (kind === 'video' ? '视频' : '音频'))
    return `<figure class="pub-media pub-media-missing"><div class="pub-media-placeholder">[${kind === 'video' ? '视频' : '音频'}未包含: ${label}]</div></figure>`
  }

  const styleDecls: string[] = []
  const w = sanitizeCssDimension(attrs.width)
  const h = sanitizeCssDimension(attrs.height)
  if (w) styleDecls.push(`width:${w}`)
  if (h) styleDecls.push(`height:${h}`)
  const styleAttr = styleDecls.length ? ` style="${styleDecls.join(';')}"` : ''
  const loopAttr = flags.has('loop') || attrs.loop === 'true' ? ' loop' : ''
  const mutedAttr = flags.has('muted') || attrs.muted === 'true' ? ' muted' : ''
  const autoplayAttr = flags.has('autoplay') || attrs.autoplay === 'true' ? ' autoplay' : ''
  const captionHtml = title ? `<figcaption class="pub-media-caption">${escapeHtml(title)}</figcaption>` : ''

  if (kind === 'video') {
    const resolvedPoster = attrs.poster ? resolveMediaUrl(attrs.poster, options) : null
    const posterAttr = resolvedPoster ? ` poster="${escapeHtml(resolvedPoster)}"` : ''
    return `<figure class="pub-media pub-media-video"><video controls playsinline preload="metadata" src="${escapeHtml(resolvedSrc)}"${posterAttr}${styleAttr}${loopAttr}${mutedAttr}${autoplayAttr}></video>${captionHtml}</figure>`
  }

  return `<figure class="pub-media pub-media-audio"><audio controls preload="metadata" src="${escapeHtml(resolvedSrc)}"${styleAttr}${loopAttr}${mutedAttr}${autoplayAttr}></audio>${captionHtml}</figure>`
}

interface ParsedImageTarget {
  href: string
  width?: string
  height?: string
}

function parseImageTarget(rawHref: string): ParsedImageTarget {
  const trimmed = rawHref.trim()
  let href = ''
  let rest = ''
  if (trimmed.startsWith('<') && trimmed.includes('>')) {
    const closeIdx = trimmed.indexOf('>')
    href = trimmed.slice(1, closeIdx).trim()
    rest = trimmed.slice(closeIdx + 1).trim()
  } else {
    const suffixIdx = trimmed.search(/\s+(?:["']|=(?:\d+%?x\d*%?|\d*%?x\d+%?)(?:\s|$))/i)
    if (suffixIdx > 0) {
      href = trimmed.slice(0, suffixIdx).trim()
      rest = trimmed.slice(suffixIdx).trim()
    } else {
      href = trimmed
    }
  }
  const sizeMatch = /(?:^|\s)=(\d+%?)?x(\d+%?)?(?:\s|$)/i.exec(rest)
  const width = sizeMatch?.[1] || undefined
  const height = sizeMatch?.[2] || undefined
  return { href, width, height }
}

function buildImageSizeStyle(width?: string, height?: string): string {
  const decls: string[] = []
  if (width) decls.push(`width:${width.endsWith('%') ? width : `${width}px`}`)
  if (height) decls.push(`height:${height.endsWith('%') ? height : `${height}px`}`)
  else if (width) decls.push('height:auto')
  return decls.length ? ` style="${decls.join(';')}"` : ''
}

function renderInline(raw: string, options: RenderMarkdownOptions): string {
  const placeholders: string[] = []
  const stash = (html: string): string => {
    const idx = placeholders.length
    placeholders.push(html)
    return `\u0000PH_${idx}\u0000`
  }

  let text = raw
  // 1. Inline code
  text = text.replace(/`([^`\n]+)`/g, (_m, code: string) => stash(`<code>${escapeHtml(code)}</code>`))

  // 2. Wiki embeds ![[asset]]
  text = text.replace(/!\[\[([^\]|#\n]+)(?:#[^\]|\n]+)?(?:\|([^\]]*))?\]\]/g, (_m, target: string, alias?: string) => {
    const trimmedTarget = target.trim()
    const label = escapeHtml((alias || trimmedTarget).trim())
    const assetUrl = findAssetUrl(trimmedTarget, options)
    if (!assetUrl) {
      return stash(`<span class="missing-asset">[附件不可用: ${label}]</span>`)
    }
    const mediaKind = detectMediaKind(trimmedTarget)
    if (mediaKind === 'video') {
      return stash(`<video class="pub-inline-video" controls playsinline preload="metadata" src="${escapeHtml(assetUrl)}"></video>`)
    }
    if (mediaKind === 'audio') {
      return stash(`<audio class="pub-inline-audio" controls preload="metadata" src="${escapeHtml(assetUrl)}"></audio>`)
    }
    return stash(`<img src="${escapeHtml(assetUrl)}" alt="${label}" loading="lazy" />`)
  })

  // 3. Markdown images & media embeds ![alt](url)
  text = text.replace(/!\[([^\]]*)\]\(([^)\n]+)\)/g, (_m, alt: string, rawHref: string) => {
    const { href, width, height } = parseImageTarget(rawHref)
    const sizeAttr = buildImageSizeStyle(width, height)
    const label = escapeHtml(alt.trim())
    const mediaKind = detectMediaKind(href)
    if (isSafeHttpUrl(href)) {
      if (mediaKind === 'video') {
        return stash(`<video class="pub-inline-video" controls playsinline preload="metadata" src="${escapeHtml(href)}"${sizeAttr}></video>`)
      }
      if (mediaKind === 'audio') {
        return stash(`<audio class="pub-inline-audio" controls preload="metadata" src="${escapeHtml(href)}"></audio>`)
      }
      return stash(`<img src="${escapeHtml(href)}" alt="${label}"${sizeAttr} loading="lazy" referrerpolicy="no-referrer" />`)
    }
    const assetUrl = findAssetUrl(href, options)
    if (!assetUrl) {
      const kindLabel = mediaKind === 'video' ? '视频未包含' : mediaKind === 'audio' ? '音频未包含' : '图片未包含'
      return stash(`<span class="missing-asset">[${kindLabel}: ${label || escapeHtml(href)}]</span>`)
    }
    if (mediaKind === 'video') {
      return stash(`<video class="pub-inline-video" controls playsinline preload="metadata" src="${escapeHtml(assetUrl)}"${sizeAttr}></video>`)
    }
    if (mediaKind === 'audio') {
      return stash(`<audio class="pub-inline-audio" controls preload="metadata" src="${escapeHtml(assetUrl)}"></audio>`)
    }
    return stash(`<img src="${escapeHtml(assetUrl)}" alt="${label}"${sizeAttr} loading="lazy" />`)
  })

  const keySuffix = options.accessKey ? `?key=${encodeURIComponent(options.accessKey)}` : ''

  // 4. Wikilinks [[Target|Label]]
  text = text.replace(/\[\[([^\]|#\n]+)(?:#[^\]|\n]+)?(?:\|([^\]]*))?\]\]/g, (_m, target: string, alias?: string) => {
    const label = escapeHtml((alias || target).trim())
    const page = findPublishedPage(target.trim(), options)
    if (page && options.siteSlug) {
      return stash(
        `<a class="internal-link" data-site-path="${escapeHtml(page.relPath)}" href="/p/${encodeURIComponent(options.siteSlug)}/${page.relPath.split('/').map(encodeURIComponent).join('/')}${keySuffix}">${label}</a>`,
      )
    }
    return stash(`<span class="unpublished-link" title="未发布文档">${label}</span>`)
  })

  // 5. Markdown links [label](href)
  text = text.replace(/\[([^\]]+)\]\(([^)\n]+)\)/g, (_m, label: string, rawHref: string) => {
    const href = rawHref.trim().split(/\s+["']/)[0].replace(/^<|>$/g, '')
    const safeLabel = escapeHtml(label)
    if (href.startsWith('#')) {
      return stash(`<a href="${escapeHtml(href)}">${safeLabel}</a>`)
    }
    if (isSafeHttpUrl(href)) {
      return stash(`<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${safeLabel}</a>`)
    }
    const page = findPublishedPage(href, options)
    if (page && options.siteSlug) {
      return stash(
        `<a class="internal-link" data-site-path="${escapeHtml(page.relPath)}" href="/p/${encodeURIComponent(options.siteSlug)}/${page.relPath.split('/').map(encodeURIComponent).join('/')}${keySuffix}">${safeLabel}</a>`,
      )
    }
    const assetUrl = findAssetUrl(href, options)
    if (assetUrl) {
      return stash(`<a href="${escapeHtml(assetUrl)}" target="_blank" rel="noopener noreferrer">${safeLabel}</a>`)
    }
    return stash(`<span class="unpublished-link" title="未发布文档">${safeLabel}</span>`)
  })

  text = escapeHtml(text)
  text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  text = text.replace(/~~([^~]+)~~/g, '<del>$1</del>')
  text = text.replace(/\*([^*]+)\*/g, '<em>$1</em>')

  return text.replace(/\u0000PH_(\d+)\u0000/g, (_m, idx: string) => placeholders[Number(idx)] || '')
}

function slugifyHeading(text: string, index: number): string {
  const base = text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '')
  return base ? `h-${base}-${index}` : `h-sec-${index}`
}

export function renderMarkdown(rawMarkdown: string, options: RenderMarkdownOptions = {}): RenderedMarkdown {
  const lines = stripFrontmatter(rawMarkdown).split('\n')
  const outline: OutlineItem[] = []
  const chunks: string[] = []
  let i = 0
  let headingSeq = 0

  while (i < lines.length) {
    const line = lines[i]
    const trimmed = line.trim()

    if (!trimmed) {
      i += 1
      continue
    }

    // Fenced code block (including ```video / ```audio media blocks)
    if (trimmed.startsWith('```')) {
      const rawLang = trimmed.slice(3).trim()
      const lowerLang = rawLang.toLowerCase()
      const codeLines: string[] = []
      i += 1
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i])
        i += 1
      }
      i += 1
      if (lowerLang === 'video' || lowerLang === 'audio') {
        chunks.push(renderMediaBlock(lowerLang, codeLines.join('\n'), options))
        continue
      }
      const lang = escapeHtml(rawLang)
      const langAttr = lang ? ` class="language-${lang}"` : ''
      chunks.push(`<pre><code${langAttr}>${escapeHtml(codeLines.join('\n'))}</code></pre>`)
      continue
    }

    // Horizontal rule
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      chunks.push('<hr />')
      i += 1
      continue
    }

    // Headings h1-h4
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed)
    if (headingMatch) {
      const level = headingMatch[1].length
      const rawTitle = headingMatch[2].trim()
      headingSeq += 1
      const id = slugifyHeading(rawTitle, headingSeq)
      outline.push({ level, text: rawTitle, id })
      chunks.push(`<h${level} id="${escapeHtml(id)}">${renderInline(rawTitle, options)}</h${level}>`)
      i += 1
      continue
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = []
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''))
        i += 1
      }
      chunks.push(`<blockquote><p>${quoteLines.map(l => renderInline(l, options)).join('<br />')}</p></blockquote>`)
      continue
    }

    // Simple pipe table
    if (trimmed.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])) {
      const splitRow = (row: string) =>
        row
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map(cell => cell.trim())
      const headers = splitRow(trimmed)
      i += 2
      const bodyRows: string[][] = []
      while (i < lines.length && lines[i].trim().includes('|')) {
        bodyRows.push(splitRow(lines[i]))
        i += 1
      }
      const thead = `<thead><tr>${headers.map(h => `<th>${renderInline(h, options)}</th>`).join('')}</tr></thead>`
      const tbody = bodyRows.length
        ? `<tbody>${bodyRows.map(r => `<tr>${r.map(c => `<td>${renderInline(c, options)}</td>`).join('')}</tr>`).join('')}</tbody>`
        : ''
      chunks.push(`<table>${thead}${tbody}</table>`)
      continue
    }

    // Unordered / task list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = []
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        const body = lines[i].trim().replace(/^[-*+]\s+/, '')
        const taskMatch = /^\[( |x|X)\]\s+(.*)$/.exec(body)
        if (taskMatch) {
          const checked = taskMatch[1].toLowerCase() === 'x'
          items.push(
            `<li class="task-item"><input type="checkbox" disabled ${checked ? 'checked' : ''} /><span>${renderInline(taskMatch[2], options)}</span></li>`,
          )
        } else {
          items.push(`<li>${renderInline(body, options)}</li>`)
        }
        i += 1
      }
      chunks.push(`<ul>${items.join('')}</ul>`)
      continue
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = []
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        const body = lines[i].trim().replace(/^\d+\.\s+/, '')
        items.push(`<li>${renderInline(body, options)}</li>`)
        i += 1
      }
      chunks.push(`<ol>${items.join('')}</ol>`)
      continue
    }

    // Paragraph (collect consecutive plain lines)
    const paraLines: string[] = [trimmed]
    i += 1
    while (
      i < lines.length
      && lines[i].trim() !== ''
      && !lines[i].trim().startsWith('#')
      && !lines[i].trim().startsWith('>')
      && !lines[i].trim().startsWith('```')
      && !/^[-*+]\s+/.test(lines[i].trim())
      && !/^\d+\.\s+/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim())
      i += 1
    }
    chunks.push(`<p>${paraLines.map(l => renderInline(l, options)).join(' ')}</p>`)
  }

  return {
    html: chunks.join('\n'),
    outline,
  }
}
