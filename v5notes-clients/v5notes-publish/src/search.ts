import type { PublicPageMeta, PublicSearchHit } from './api'
import { escapeHtml } from './markdown'

export interface SiteSearchEntry {
  relPath: string
  title: string
  matchType: PublicSearchHit['matchType']
  heading: string | null
  snippet: string
  matchCount: number
}

export function splitSearchTerms(query: string): string[] {
  const seen = new Set<string>()
  const terms: string[] = []
  for (const part of query.trim().toLowerCase().split(/\s+/)) {
    if (!part || seen.has(part)) continue
    seen.add(part)
    terms.push(part)
    if (terms.length >= 5) break
  }
  return terms
}

export function matchesAllTerms(text: string, terms: string[]): boolean {
  if (terms.length === 0) return false
  const lower = text.toLowerCase()
  return terms.every(term => lower.includes(term))
}

export function highlightTerms(text: string, query: string): string {
  const safe = escapeHtml(text)
  const terms = splitSearchTerms(query)
  if (terms.length === 0) return safe
  const pattern = [...terms]
    .sort((a, b) => b.length - a.length)
    .map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|')
  return safe.replace(new RegExp(`(${pattern})`, 'gi'), '<mark>$1</mark>')
}

export function extractSnippet(text: string, query: string): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  const terms = splitSearchTerms(query)
  if (terms.length === 0) return clean.slice(0, 96)
  const lower = clean.toLowerCase()
  let bestIdx = -1
  let matchLen = 0
  for (const term of terms) {
    const idx = lower.indexOf(term)
    if (idx >= 0 && (bestIdx < 0 || idx < bestIdx)) {
      bestIdx = idx
      matchLen = term.length
    }
  }
  if (bestIdx < 0) return clean.slice(0, 96)
  const start = Math.max(0, bestIdx - 26)
  const end = Math.min(clean.length, bestIdx + matchLen + 68)
  return `${start > 0 ? '…' : ''}${clean.slice(start, end)}${end < clean.length ? '…' : ''}`
}

export function matchTypeLabel(matchType: PublicSearchHit['matchType']): string {
  switch (matchType) {
    case 'title':
      return '标题'
    case 'heading':
      return '章节'
    case 'content':
      return '正文'
    default:
      return '页面'
  }
}

export function mergeSiteSearchHits(
  pages: PublicPageMeta[],
  query: string,
  remoteHits: PublicSearchHit[] | null,
): SiteSearchEntry[] {
  const terms = splitSearchTerms(query)
  if (terms.length === 0) return []

  const results: SiteSearchEntry[] = []
  const seenPaths = new Set<string>()

  if (remoteHits && remoteHits.length > 0) {
    for (const hit of remoteHits) {
      if (!hit.relPath || seenPaths.has(hit.relPath)) continue
      seenPaths.add(hit.relPath)
      results.push({
        relPath: hit.relPath,
        title: hit.title,
        matchType: hit.matchType || 'content',
        heading: hit.heading || null,
        snippet: hit.snippet || hit.relPath,
        matchCount: Math.max(1, hit.matchCount || 1),
      })
    }
  }

  for (const p of pages) {
    if (seenPaths.has(p.relPath)) continue
    const combined = `${p.title} ${p.relPath}`
    if (!matchesAllTerms(combined, terms)) continue
    seenPaths.add(p.relPath)
    const titleHit = matchesAllTerms(p.title, terms)
    results.push({
      relPath: p.relPath,
      title: p.title,
      matchType: titleHit ? 'title' : 'path',
      heading: null,
      snippet: p.relPath,
      matchCount: 1,
    })
  }

  return results.slice(0, 20)
}
