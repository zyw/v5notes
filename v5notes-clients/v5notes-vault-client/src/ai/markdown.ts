import { parse, plainText, type Align, type MdNode } from '@v5md/core'

const SAFE_URL_RE = /^(?:https?:|mailto:|#)/i

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function sanitizeUrl(url?: string | null): string | null {
  if (!url) return null
  const trimmed = url.trim()
  if (!trimmed || !SAFE_URL_RE.test(trimmed)) return null
  return trimmed
}

function renderChildren(node: MdNode): string {
  return node.children.map(renderNode).join('')
}

function renderTextWithBreaks(text: string): string {
  return escapeHtml(text).replace(/\n/g, '<br>')
}

function isEmptyParagraph(node: MdNode): boolean {
  if (node.type !== 'paragraph') return false
  return node.children.every(
    child =>
      child.type === 'marker' ||
      (child.type === 'text' && !(child.text ?? '').trim()),
  )
}

function renderTable(node: MdNode): string {
  const rows = node.children.filter(c => c.type === 'tableRow')
  if (!rows.length) return ''
  const aligns: Align[] = node.align ?? []

  const renderRow = (row: MdNode, tag: 'th' | 'td'): string => {
    const cells = row.children.filter(c => c.type === 'tableCell')
    const html = cells
      .map((cell, idx) => {
        const align = aligns[idx]
        const style = align ? ` style="text-align:${align}"` : ''
        return `<${tag}${style}>${renderChildren(cell)}</${tag}>`
      })
      .join('')
    return `<tr>${html}</tr>`
  }

  const [head, ...body] = rows
  const thead = `<thead>${renderRow(head, 'th')}</thead>`
  const tbody = body.length
    ? `<tbody>${body.map(r => renderRow(r, 'td')).join('')}</tbody>`
    : ''
  return `<div class="ai-md-table-wrap"><table>${thead}${tbody}</table></div>`
}

function renderCodeBlock(node: MdNode): string {
  const code = plainText(node).replace(/^\n+|\n+$/g, '')
  const lang = (node.lang ?? '').trim()
  const langLabel = lang ? `<span class="ai-md-code-lang">${escapeHtml(lang)}</span>` : '<span class="ai-md-code-lang">code</span>'
  const langClass = lang ? ` class="language-${escapeHtml(lang.replace(/[^a-zA-Z0-9_+-]/g, ''))}"` : ''
  return (
    `<div class="ai-md-code-block">` +
    `<div class="ai-md-code-head">${langLabel}` +
    `<button type="button" class="ai-md-code-copy" data-ai-copy-code="1">复制</button>` +
    `</div>` +
    `<pre><code${langClass}>${escapeHtml(code)}</code></pre>` +
    `</div>`
  )
}

function renderNode(node: MdNode): string {
  switch (node.type) {
    case 'root':
      return renderChildren(node)
    case 'marker':
      return ''
    case 'text':
      return renderTextWithBreaks(node.text ?? '')
    case 'hardBreak':
      return '<br>'
    case 'paragraph': {
      if (isEmptyParagraph(node)) return ''
      return `<p>${renderChildren(node)}</p>`
    }
    case 'heading': {
      const depth = Math.min(6, Math.max(1, node.depth ?? 1))
      return `<h${depth}>${renderChildren(node)}</h${depth}>`
    }
    case 'blockquote':
      return `<blockquote>${renderChildren(node)}</blockquote>`
    case 'list': {
      const tag = node.ordered ? 'ol' : 'ul'
      return `<${tag}>${renderChildren(node)}</${tag}>`
    }
    case 'listItem': {
      const inner = renderChildren(node)
      if (node.checked === true || node.checked === false) {
        const checkedAttr = node.checked ? ' checked' : ''
        return `<li class="ai-md-task"><input type="checkbox" disabled${checkedAttr} /><div class="ai-md-task-body">${inner}</div></li>`
      }
      return `<li>${inner}</li>`
    }
    case 'code':
      return renderCodeBlock(node)
    case 'inlineCode':
      return `<code>${escapeHtml(plainText(node))}</code>`
    case 'strong':
      return `<strong>${renderChildren(node)}</strong>`
    case 'emphasis':
      return `<em>${renderChildren(node)}</em>`
    case 'strikethrough':
      return `<del>${renderChildren(node)}</del>`
    case 'highlight':
      return `<mark>${renderChildren(node)}</mark>`
    case 'underline':
      return `<u>${renderChildren(node)}</u>`
    case 'thematicBreak':
      return '<hr>'
    case 'link': {
      const safeHref = sanitizeUrl(node.url)
      const label = renderChildren(node) || escapeHtml(node.url ?? '')
      if (!safeHref) return label
      const titleAttr = node.title ? ` title="${escapeHtml(node.title)}"` : ''
      return `<a href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer"${titleAttr}>${label}</a>`
    }
    case 'image': {
      const safeSrc = sanitizeUrl(node.url)
      const alt = escapeHtml(node.alt ?? '')
      if (!safeSrc) return alt
      const titleAttr = node.title ? ` title="${escapeHtml(node.title)}"` : ''
      return `<img src="${escapeHtml(safeSrc)}" alt="${alt}"${titleAttr} loading="lazy" />`
    }
    case 'table':
      return renderTable(node)
    case 'math':
      return `<pre class="ai-md-math"><code>${escapeHtml(node.value ?? plainText(node))}</code></pre>`
    case 'inlineMath':
      return `<code class="ai-md-inline-math">${escapeHtml(node.value ?? plainText(node))}</code>`
    case 'yaml':
      return `<pre class="ai-md-yaml"><code>${escapeHtml(node.value ?? plainText(node))}</code></pre>`
    case 'html':
      return escapeHtml(plainText(node))
    default:
      return renderChildren(node)
  }
}

export function renderAiMarkdown(markdown: string): string {
  const source = markdown ?? ''
  if (!source.trim()) return ''
  try {
    const ast = parse(source)
    return renderNode(ast)
  } catch {
    return `<p>${renderTextWithBreaks(source)}</p>`
  }
}
