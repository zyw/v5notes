import './style.css'
import {
  fetchPublicShare,
  fetchPublicSite,
  fetchPublicSitePage,
  getStoredUnlockToken,
  PublicApiError,
  resolveCustomDomain,
  unlockPublicShare,
  unlockPublicSite,
  type PublicPageMeta,
  type PublicPagePayload,
  type PublicSharePayload,
  type PublicSitePayload,
} from './api'
import { escapeHtml, renderMarkdown, type OutlineItem } from './markdown'
import { buildSitePageHref, parsePublishRoute } from './router'

const THEME_STORAGE_KEY = 'v5notes.publish.theme'
const app = document.getElementById('app')!

interface AppState {
  theme: 'light' | 'dark'
  mobileNavOpen: boolean
  searchQuery: string
  loading: boolean
  errorTitle: string
  errorBody: string
  unlockBusy: boolean
  unlockError: string
  shareToken: string
  share: PublicSharePayload | null
  siteSlug: string
  customDomainMode: boolean
  site: PublicSitePayload | null
  activePage: PublicPagePayload | null
}

const state: AppState = {
  theme: loadInitialTheme(),
  mobileNavOpen: false,
  searchQuery: '',
  loading: false,
  errorTitle: '',
  errorBody: '',
  unlockBusy: false,
  unlockError: '',
  shareToken: '',
  share: null,
  siteSlug: '',
  customDomainMode: false,
  site: null,
  activePage: null,
}

function loadInitialTheme(): 'light' | 'dark' {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY)
    if (saved === 'dark' || saved === 'light') return saved
  } catch {
    /* ignore */
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function applyTheme(): void {
  document.documentElement.dataset.theme = state.theme
}

function setRobotsMeta(allowIndex: boolean): void {
  let meta = document.querySelector('meta[name="robots"]')
  if (!meta) {
    meta = document.createElement('meta')
    meta.setAttribute('name', 'robots')
    document.head.appendChild(meta)
  }
  meta.setAttribute('content', allowIndex ? 'index, follow' : 'noindex, nofollow')
}

function toggleTheme(): void {
  state.theme = state.theme === 'dark' ? 'light' : 'dark'
  try {
    localStorage.setItem(THEME_STORAGE_KEY, state.theme)
  } catch {
    /* ignore */
  }
  applyTheme()
  render()
}

function formatError(err: unknown): { title: string; body: string } {
  if (err instanceof PublicApiError) {
    if (err.status === 410) return { title: '分享链接已过期', body: '该内容已超过作者设定的有效期，无法继续查看。' }
    if (err.status === 403) return { title: '服务暂未开放', body: err.message || '管理员已关闭当前公开访问能力。' }
    if (err.status === 404) return { title: '内容不存在或已下线', body: '链接可能已被作者撤销，或该站点设为私有。' }
    if (err.status === 429) return { title: '尝试次数过多', body: '请稍后再试。' }
    return { title: '加载失败', body: err.message }
  }
  return { title: '加载失败', body: err instanceof Error ? err.message : '未知错误' }
}

async function loadCurrentRoute(): Promise<void> {
  const route = parsePublishRoute(window.location.pathname)
  state.loading = true
  state.errorTitle = ''
  state.errorBody = ''
  state.unlockError = ''
  state.share = null
  state.site = null
  state.activePage = null
  state.mobileNavOpen = false
  render()

  try {
    if (route.kind === 'home') {
      const host = window.location.hostname
      if (host && host !== 'localhost' && host !== '127.0.0.1') {
        try {
          const resolved = await resolveCustomDomain(host)
          if (resolved?.slug) {
            const rawPath = window.location.pathname.replace(/^\/+|\/+$/g, '')
            state.siteSlug = resolved.slug
            state.customDomainMode = true
            state.shareToken = ''
            const site = await fetchPublicSite(resolved.slug)
            state.site = site
            setRobotsMeta(site.visibility === 'public')
            document.title = site.title || 'V5Notes 站点'
            if (!site.locked) {
              if (rawPath) {
                const page = await fetchPublicSitePage(resolved.slug, decodeURIComponent(rawPath))
                state.activePage = page
                document.title = `${page.title} · ${site.title}`
              } else if (site.homePage) {
                state.activePage = site.homePage
              } else if (site.pages && site.pages.length > 0) {
                state.activePage = await fetchPublicSitePage(resolved.slug, site.pages[0].relPath)
              }
            }
            return
          }
        } catch {
          /* fall through to guide screen if host is not bound */
        }
      }
      setRobotsMeta(false)
      document.title = 'V5Notes Publish'
      state.errorTitle = 'V5Notes Publish'
      state.errorBody = '请通过单篇分享链接（/s/...）或公开站点地址（/p/...）访问已发布内容。'
      return
    }

    if (route.kind === 'share') {
      state.shareToken = route.token
      state.siteSlug = ''
      state.customDomainMode = false
      setRobotsMeta(false)
      const data = await fetchPublicShare(route.token)
      state.share = data
      document.title = data.title ? `${data.title} · V5Notes` : 'V5Notes 分享'
      return
    }

    state.siteSlug = route.slug
    state.customDomainMode = false
    state.shareToken = ''
    const site = await fetchPublicSite(route.slug)
    state.site = site
    setRobotsMeta(site.visibility === 'public')
    document.title = site.title || 'V5Notes 站点'

    if (!site.locked) {
      if (route.pagePath) {
        const page = await fetchPublicSitePage(route.slug, route.pagePath)
        state.activePage = page
        document.title = `${page.title} · ${site.title}`
      } else if (site.homePage) {
        state.activePage = site.homePage
      } else if (site.pages && site.pages.length > 0) {
        const first = await fetchPublicSitePage(route.slug, site.pages[0].relPath)
        state.activePage = first
      }
    }
  } catch (err) {
    const info = formatError(err)
    state.errorTitle = info.title
    state.errorBody = info.body
  } finally {
    state.loading = false
    render()
  }
}

async function switchSitePage(relPath: string, pushHistory = true): Promise<void> {
  if (!state.site || state.site.locked) return
  if (pushHistory) {
    const href = buildSitePageHref(state.site.slug, relPath, state.customDomainMode)
    window.history.pushState({}, '', href)
  }
  state.loading = true
  state.mobileNavOpen = false
  render()
  try {
    const page = await fetchPublicSitePage(state.site.slug, relPath)
    state.activePage = page
    document.title = `${page.title} · ${state.site.title}`
    window.scrollTo({ top: 0 })
  } catch (err) {
    const info = formatError(err)
    state.errorTitle = info.title
    state.errorBody = info.body
  } finally {
    state.loading = false
    render()
  }
}

function renderHeader(title: string, showSiteTools: boolean): string {
  return `
    <header class="pub-header">
      ${showSiteTools ? '<button type="button" class="pub-icon-btn pub-mobile-menu-btn" id="pub-menu-btn">目录</button>' : ''}
      <div class="pub-brand">
        <span class="pub-brand-dot" aria-hidden="true"></span>
        <span>${escapeHtml(title)}</span>
      </div>
      <div class="pub-header-spacer"></div>
      ${
        showSiteTools
          ? `<input type="search" id="pub-site-search" class="pub-search-input" placeholder="筛选已发布页面…" value="${escapeHtml(state.searchQuery)}" aria-label="筛选已发布页面" />`
          : ''
      }
      <button type="button" class="pub-icon-btn" id="pub-theme-btn">${state.theme === 'dark' ? '浅色' : '深色'}</button>
    </header>
  `
}

function renderOutlineHtml(outline: OutlineItem[]): string {
  return `
    <aside class="pub-outline" aria-label="大纲">
      <p class="pub-outline-title">大纲</p>
      ${
        outline.length
          ? outline
              .map(
                item =>
                  `<a class="pub-outline-link" href="#${escapeHtml(item.id)}" style="padding-left:${(item.level - 1) * 12}px;">${escapeHtml(item.text)}</a>`,
              )
              .join('')
          : '<p style="font-size:0.8rem;color:var(--muted);margin:0;">暂无标题</p>'
      }
    </aside>
  `
}

function renderPasswordGate(title: string): string {
  return `
    <main class="pub-center-state">
      <form class="pub-card" id="pub-unlock-form">
        <h1>${escapeHtml(title)}</h1>
        <p>作者已设置访问密码保护，请输入密码解锁阅读。</p>
        <input type="password" id="pub-pwd-input" placeholder="输入访问密码" autocomplete="off" autofocus />
        ${state.unlockError ? `<p class="pub-err-msg" role="alert">${escapeHtml(state.unlockError)}</p>` : ''}
        <button type="submit" class="pub-primary-btn" ${state.unlockBusy ? 'disabled' : ''}>
          ${state.unlockBusy ? '验证中…' : '解锁阅读'}
        </button>
      </form>
    </main>
  `
}

function buildTreeHtml(pages: PublicPageMeta[], slug: string, activePath: string | null): string {
  const q = state.searchQuery.trim().toLowerCase()
  const filtered = q
    ? pages.filter(p => p.title.toLowerCase().includes(q) || p.relPath.toLowerCase().includes(q))
    : pages

  if (filtered.length === 0) {
    return '<p style="font-size:0.82rem;color:var(--muted);padding:8px;">暂无匹配页面</p>'
  }

  let lastGroup = ''
  return filtered
    .map(p => {
      const idx = p.relPath.lastIndexOf('/')
      const group = idx >= 0 ? p.relPath.slice(0, idx) : ''
      const groupRow =
        group && group !== lastGroup ? `<div class="pub-tree-group">${escapeHtml(group)}</div>` : ''
      if (group) lastGroup = group
      const active = activePath === p.relPath ? 'active' : ''
      const href = buildSitePageHref(slug, p.relPath, state.customDomainMode)
      return `${groupRow}<a class="pub-tree-link ${active}" data-site-path="${escapeHtml(p.relPath)}" href="${escapeHtml(href)}">${escapeHtml(p.title)}</a>`
    })
    .join('')
}

function render(): void {
  applyTheme()

  if (state.loading && !state.share && !state.site) {
    app.innerHTML = `${renderHeader('V5Notes Publish', false)}<main class="pub-center-state"><div class="pub-card"><h1>正在加载…</h1><p>正在拉取已发布快照。</p></div></main>`
    bindCommonEvents()
    return
  }

  if (state.errorTitle) {
    app.innerHTML = `${renderHeader('V5Notes Publish', false)}<main class="pub-center-state"><div class="pub-card"><h1>${escapeHtml(state.errorTitle)}</h1><p>${escapeHtml(state.errorBody)}</p></div></main>`
    bindCommonEvents()
    return
  }

  if (state.share) {
    if (state.share.locked) {
      app.innerHTML = `${renderHeader(state.share.title || '受保护的分享', false)}${renderPasswordGate(state.share.title || '受保护的分享')}`
      bindCommonEvents()
      bindUnlockForm('share', state.shareToken)
      return
    }
    const unlockToken = getStoredUnlockToken('share', state.shareToken)
    const rendered = renderMarkdown(state.share.content || '', {
      assets: state.share.assets,
      unlockToken,
    })
    const updatedText = state.share.updatedAt ? new Date(state.share.updatedAt).toLocaleString() : ''
    app.innerHTML = `
      ${renderHeader(state.share.title, false)}
      <main class="pub-layout-single">
        <article class="pub-article-inner">
          ${updatedText ? `<div class="pub-article-meta">快照更新于 ${escapeHtml(updatedText)}</div>` : ''}
          <div class="pub-prose">${rendered.html}</div>
        </article>
        ${renderOutlineHtml(rendered.outline)}
      </main>
    `
    bindCommonEvents()
    return
  }

  if (state.site) {
    if (state.site.locked) {
      app.innerHTML = `${renderHeader(state.site.title, false)}${renderPasswordGate(state.site.title)}`
      bindCommonEvents()
      bindUnlockForm('site', state.siteSlug)
      return
    }

    const pages = state.site.pages || []
    const page = state.activePage
    const unlockToken = getStoredUnlockToken('site', state.siteSlug)
    const rendered = page
      ? renderMarkdown(page.content || '', {
          currentRelPath: page.relPath,
          assets: state.site.assets,
          publishedPages: pages,
          siteSlug: state.site.slug,
          unlockToken,
        })
      : { html: '<p>该站点暂未发布任何页面。</p>', outline: [] }

    app.innerHTML = `
      ${renderHeader(state.site.title, true)}
      <div class="pub-layout-site">
        <aside class="pub-sidebar ${state.mobileNavOpen ? 'open' : ''}" id="pub-sidebar" aria-label="已发布目录">
          ${state.site.description ? `<p class="pub-sidebar-desc">${escapeHtml(state.site.description)}</p>` : ''}
          <nav id="pub-site-nav">${buildTreeHtml(pages, state.site.slug, page?.relPath || null)}</nav>
        </aside>
        <main class="pub-article-wrap">
          <article class="pub-article-inner">
            ${page?.publishedAt ? `<div class="pub-article-meta">发布于 ${escapeHtml(new Date(page.publishedAt).toLocaleString())}</div>` : ''}
            <div class="pub-prose" id="pub-prose">${rendered.html}</div>
          </article>
        </main>
        ${renderOutlineHtml(rendered.outline)}
      </div>
    `
    bindCommonEvents()
    bindSiteEvents()
  }
}

function bindCommonEvents(): void {
  document.getElementById('pub-theme-btn')?.addEventListener('click', toggleTheme)
  document.getElementById('pub-menu-btn')?.addEventListener('click', () => {
    state.mobileNavOpen = !state.mobileNavOpen
    document.getElementById('pub-sidebar')?.classList.toggle('open', state.mobileNavOpen)
  })
}

function bindUnlockForm(kind: 'share' | 'site', targetId: string): void {
  document.getElementById('pub-unlock-form')?.addEventListener('submit', async e => {
    e.preventDefault()
    const pwd = (document.getElementById('pub-pwd-input') as HTMLInputElement | null)?.value || ''
    if (!pwd.trim()) {
      state.unlockError = '请输入访问密码'
      render()
      return
    }
    state.unlockBusy = true
    state.unlockError = ''
    render()
    try {
      if (kind === 'share') await unlockPublicShare(targetId, pwd)
      else await unlockPublicSite(targetId, pwd)
      await loadCurrentRoute()
    } catch (err) {
      state.unlockError = err instanceof Error ? err.message : '解锁失败'
    } finally {
      state.unlockBusy = false
      render()
    }
  })
}

function bindSiteEvents(): void {
  const searchEl = document.getElementById('pub-site-search') as HTMLInputElement | null
  searchEl?.addEventListener('input', () => {
    state.searchQuery = searchEl.value
    const nav = document.getElementById('pub-site-nav')
    if (nav && state.site) {
      nav.innerHTML = buildTreeHtml(state.site.pages || [], state.site.slug, state.activePage?.relPath || null)
      bindSiteLinkClicks(nav)
    }
  })
  const navEl = document.getElementById('pub-site-nav')
  if (navEl) bindSiteLinkClicks(navEl)
  const proseEl = document.getElementById('pub-prose')
  if (proseEl) bindSiteLinkClicks(proseEl)
}

function bindSiteLinkClicks(container: HTMLElement): void {
  container.querySelectorAll<HTMLAnchorElement>('a[data-site-path]').forEach(link => {
    link.addEventListener('click', e => {
      e.preventDefault()
      const relPath = link.dataset.sitePath
      if (relPath) void switchSitePage(relPath, true)
    })
  })
}

window.addEventListener('popstate', () => {
  void loadCurrentRoute()
})

void loadCurrentRoute()
