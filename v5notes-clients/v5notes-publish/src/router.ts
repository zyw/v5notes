export type PublishRoute =
  | { kind: 'share'; token: string }
  | { kind: 'site'; slug: string; pagePath: string | null }
  | { kind: 'home' }

function decodeSegment(seg: string): string {
  try {
    return decodeURIComponent(seg)
  } catch {
    return seg
  }
}

export function parsePublishRoute(pathname: string): PublishRoute {
  const clean = (pathname || '/').replace(/\/+$/, '') || '/'
  if (clean === '/') return { kind: 'home' }

  const parts = clean.slice(1).split('/').map(decodeSegment)
  if (parts[0] === 's' && parts[1]) {
    return { kind: 'share', token: parts[1] }
  }
  if (parts[0] === 'p' && parts[1]) {
    const pagePath = parts.length > 2 ? parts.slice(2).join('/') : null
    return { kind: 'site', slug: parts[1], pagePath: pagePath || null }
  }
  return { kind: 'home' }
}

export function buildSitePageHref(
  slug: string,
  relPath: string,
  customDomainMode = false,
  accessKey?: string,
): string {
  const encodedPath = relPath
    .split('/')
    .filter(Boolean)
    .map(seg => encodeURIComponent(seg))
    .join('/')
  const base = customDomainMode ? `/${encodedPath}` : `/p/${encodeURIComponent(slug)}/${encodedPath}`
  const key = (accessKey || '').trim()
  return key ? `${base}?key=${encodeURIComponent(key)}` : base
}
