import './style.css'
import {
  fetchPublicShare,
  fetchPublicSite,
  fetchPublicSitePage,
  getStoredUnlockToken,
  PublicApiError,
  resolveCustomDomain,
  searchPublicSite,
  submitPublicReport,
  unlockPublicShare,
  unlockPublicSite,
  type PublicPageMeta,
  type PublicPagePayload,
  type PublicReportReason,
  type PublicSearchHit,
  type PublicSharePayload,
  type PublicSitePayload,
} from './api'
import { escapeHtml, renderMarkdown, stripFrontmatter, type OutlineItem } from './markdown'
import {
  countMindMapNodes,
  isMindMapEntry,
  isMindMapPath,
  mountMindMapViewer,
  renderMindMapShell,
  type MindMapViewerController,
} from './mindmap'
import { buildSitePageHref, parsePublishRoute } from './router'
import {
  extractSnippet,
  highlightTerms,
  matchesAllTerms,
  matchTypeLabel,
  mergeSiteSearchHits,
  splitSearchTerms,
} from './search'
import { buildPageTree, getAncestorDirPaths, type PageTreeNode } from './tree'

type PublishStyle = 'paper' | 'docs' | 'bento' | 'swiss'
type BrandLayout = 'sidebar-card' | 'stacked' | 'callout' | 'minimal'
type BrandIcon = 'book' | 'feather' | 'sparkles' | 'layers' | 'compass' | 'terminal' | 'leaf' | 'monogram'

interface StyleOption {
  id: PublishStyle
  name: string
  short: string
  desc: string
  swatch: string
}

interface BrandLayoutOption {
  id: BrandLayout
  name: string
  desc: string
  icon: string
}

interface BrandIconOption {
  id: BrandIcon
  name: string
  svg: string
}

const STYLE_OPTIONS: StyleOption[] = [
  { id: 'paper', name: '纸墨书卷', short: '纸墨', desc: '暖纸衬线 · 沉浸阅读', swatch: '#2e664b' },
  { id: 'docs', name: '极简文档', short: '文档', desc: '纯净高对比 · 技术手册', swatch: '#2563eb' },
  { id: 'bento', name: '晨雾画纸', short: '画纸', desc: '悬浮白卡 · 层次通透', swatch: '#0d9488' },
  { id: 'swiss', name: '瑞士极客', short: '极客', desc: '网格等宽 · 克制利落', swatch: '#c2410c' },
]

const BRAND_LAYOUT_OPTIONS: BrandLayoutOption[] = [
  {
    id: 'sidebar-card',
    name: '侧栏身份卡',
    desc: '通顶侧栏 · 标题简介合一',
    icon: '<svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="1.5" y="2" width="15" height="14" rx="2.5"/><path d="M7.5 2v14M7.5 5.5h9"/><rect x="3.2" y="4" width="2.6" height="3" rx="0.8" fill="currentColor" stroke="none"/></svg>',
  },
  {
    id: 'stacked',
    name: '顶栏双行',
    desc: '紧凑省空间 · 短简介首选',
    icon: '<svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="1.5" y="2" width="15" height="14" rx="2.5"/><path d="M1.5 7.5h15M7 7.5V16"/><path d="M4 4.3h5M4 6h7" stroke-linecap="round"/></svg>',
  },
  {
    id: 'callout',
    name: '柔和导语块',
    desc: '全宽顶栏 · 侧栏卡片导语',
    icon: '<svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="1.5" y="2" width="15" height="14" rx="2.5"/><path d="M1.5 6h15M7.5 6v10"/><rect x="3" y="7.8" width="3" height="3.2" rx="0.8" fill="currentColor" stroke="none"/></svg>',
  },
  {
    id: 'minimal',
    name: '极简气泡',
    desc: '顶部极简 · 悬浮查看简介',
    icon: '<svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="1.5" y="2" width="15" height="14" rx="2.5"/><path d="M1.5 6h15M7 6v10"/><circle cx="10.2" cy="4" r="1" fill="currentColor" stroke="none"/><path d="M3.2 13.8h2.6" stroke-linecap="round"/></svg>',
  },
]

const BRAND_ICON_OPTIONS: BrandIconOption[] = [
  {
    id: 'book',
    name: '书卷',
    svg: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>',
  },
  {
    id: 'feather',
    name: '羽笔',
    svg: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M20.24 12.24a6 6 0 0 0-8.49-8.49L5 10.5V19h8.5z"/><line x1="16" y1="8" x2="2" y2="22"/><line x1="17.5" y1="15" x2="9" y2="15"/></svg>',
  },
  {
    id: 'sparkles',
    name: '星火',
    svg: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/></svg>',
  },
  {
    id: 'layers',
    name: '叠层',
    svg: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>',
  },
  {
    id: 'compass',
    name: '罗盘',
    svg: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9.5"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/></svg>',
  },
  {
    id: 'terminal',
    name: '终端',
    svg: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>',
  },
  {
    id: 'leaf',
    name: '嫩叶',
    svg: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z"/><path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12"/></svg>',
  },
  {
    id: 'monogram',
    name: '首字',
    svg: '',
  },
]

const THEME_STORAGE_KEY = 'v5notes.publish.theme'
const STYLE_STORAGE_KEY = 'v5notes.publish.style'
const BRAND_LAYOUT_STORAGE_KEY = 'v5notes.publish.brandLayout'
const SITE_BRAND_ICON_STORAGE_KEY = 'v5notes.publish.siteBrandIcon'
const SHARE_BRAND_ICON_STORAGE_KEY = 'v5notes.publish.shareBrandIcon'
const app = document.getElementById('app')!
let lastLoadedPathname = window.location.pathname
let scrollSpyLockUntil = 0
let lastActiveOutlineId = ''
let activeJumpCleanup: (() => void) | null = null
let activeMindMap: MindMapViewerController | null = null
const HEADING_SCROLL_OFFSET = 76
let siteSearchTimer: number | null = null
let siteSearchAbort: AbortController | null = null
let siteSearchSeq = 0
const siteSearchCache = new Map<string, PublicSearchHit[]>()
let pendingSearchJump: { query: string; heading?: string | null } | null = null

interface SearchResultItem {
  kind: 'page' | 'block'
  title: string
  tag: string
  snippet: string
  meta?: string
  relPath?: string
  heading?: string | null
  element?: HTMLElement
}

interface AppState {
  theme: 'light' | 'dark'
  style: PublishStyle
  brandLayout: BrandLayout
  siteBrandIcon: BrandIcon
  shareBrandIcon: BrandIcon
  styleMenuOpen: boolean
  mobileNavOpen: boolean
  searchQuery: string
  searchResults: SearchResultItem[]
  searchActiveIndex: number
  siteSearchLoading: boolean
  siteSearchError: string
  siteSearchHits: PublicSearchHit[] | null
  loading: boolean
  errorTitle: string
  errorBody: string
  unlockBusy: boolean
  unlockError: string
  shareToken: string
  share: PublicSharePayload | null
  siteSlug: string
  accessKey: string
  customDomainMode: boolean
  site: PublicSitePayload | null
  activePage: PublicPagePayload | null
  collapsedDirs: Set<string>
}

const state: AppState = {
  theme: loadInitialTheme(),
  style: loadInitialStyle(),
  brandLayout: loadInitialBrandLayout(),
  siteBrandIcon: loadInitialBrandIcon(SITE_BRAND_ICON_STORAGE_KEY),
  shareBrandIcon: loadInitialBrandIcon(SHARE_BRAND_ICON_STORAGE_KEY),
  styleMenuOpen: false,
  mobileNavOpen: false,
  searchQuery: '',
  searchResults: [],
  searchActiveIndex: 0,
  siteSearchLoading: false,
  siteSearchError: '',
  siteSearchHits: null,
  loading: false,
  errorTitle: '',
  errorBody: '',
  unlockBusy: false,
  unlockError: '',
  shareToken: '',
  share: null,
  siteSlug: '',
  accessKey: '',
  customDomainMode: false,
  site: null,
  activePage: null,
  collapsedDirs: new Set<string>(),
}

const ICONS = {
  book: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>',
  search: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>',
  close: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
  sun: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>',
  moon: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>',
  menu: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h16"/></svg>',
  chevron: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>',
  chevronRight: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg>',
  folder: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>',
  folderOpen: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/></svg>',
  file: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4.2 2.4h5l2.6 2.6v8.6H4.2z"/><path d="M9.2 2.4V5h2.6M6 7.8h4M6 10.2h3"/></svg>',
  mindmap: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="3.5" cy="8" r="1.7"/><circle cx="12.5" cy="3.8" r="1.5"/><circle cx="12.5" cy="8" r="1.5"/><circle cx="12.5" cy="12.2" r="1.5"/><path d="M5.2 8h2.3m0 0c1 0 1.4-4.2 3.5-4.2M7.5 8h3.5M7.5 8c1 0 1.4 4.2 3.5 4.2"/></svg>',
  clock: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>',
  lock: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>',
  info: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>',
  infoSm: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>',
  arrowUp: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m18 15-6-6-6 6"/></svg>',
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

function loadInitialStyle(): PublishStyle {
  try {
    const saved = localStorage.getItem(STYLE_STORAGE_KEY)
    if (saved === 'paper' || saved === 'docs' || saved === 'bento' || saved === 'swiss') return saved
  } catch {
    /* ignore */
  }
  return 'paper'
}

function loadInitialBrandLayout(): BrandLayout {
  try {
    const saved = localStorage.getItem(BRAND_LAYOUT_STORAGE_KEY)
    if (saved === 'sidebar-card' || saved === 'stacked' || saved === 'callout' || saved === 'minimal') return saved
  } catch {
    /* ignore */
  }
  return 'sidebar-card'
}

function loadInitialBrandIcon(storageKey: string): BrandIcon {
  try {
    const saved = localStorage.getItem(storageKey)
    if (BRAND_ICON_OPTIONS.some(opt => opt.id === saved)) return saved as BrandIcon
  } catch {
    /* ignore */
  }
  return 'book'
}

function getBrandMonogram(title: string): string {
  const cleaned = title.trim()
  if (!cleaned) return 'V'
  const ch = Array.from(cleaned)[0] || 'V'
  return /[a-z]/i.test(ch) ? ch.toUpperCase() : ch
}

function renderBrandBadgeInner(title: string, iconId: BrandIcon = 'book'): string {
  if (iconId === 'monogram') {
    return `<span class="pub-brand-monogram">${escapeHtml(getBrandMonogram(title))}</span>`
  }
  const found = BRAND_ICON_OPTIONS.find(opt => opt.id === iconId)
  return found?.svg || ICONS.book
}

function applyAppearance(): void {
  document.documentElement.dataset.theme = state.theme
  document.documentElement.dataset.style = state.style
  document.documentElement.dataset.brandLayout = state.brandLayout
}

function getCurrentStyleOption(): StyleOption {
  return STYLE_OPTIONS.find(o => o.id === state.style) || STYLE_OPTIONS[0]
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
  applyAppearance()
  activeMindMap?.updateTheme()
  const btn = document.getElementById('pub-theme-btn')
  if (btn) {
    btn.innerHTML = `${state.theme === 'dark' ? ICONS.sun : ICONS.moon}<span class="pub-btn-label">${state.theme === 'dark' ? '浅色' : '深色'}</span>`
  }
}

function selectStyle(nextStyle: PublishStyle): void {
  state.style = nextStyle
  state.styleMenuOpen = false
  try {
    localStorage.setItem(STYLE_STORAGE_KEY, state.style)
  } catch {
    /* ignore */
  }
  applyAppearance()
  activeMindMap?.updateTheme()
  const opt = getCurrentStyleOption()
  const btn = document.getElementById('pub-style-btn')
  if (btn) {
    btn.innerHTML = `<span class="pub-style-swatch" style="background:${opt.swatch}"></span><span class="pub-btn-label">${escapeHtml(opt.short)}</span>${ICONS.chevron}`
  }
  const menu = document.getElementById('pub-style-menu')
  menu?.classList.remove('open')
  document.getElementById('pub-style-btn')?.setAttribute('aria-expanded', 'false')
  menu?.querySelectorAll<HTMLButtonElement>('.pub-style-option[data-style-id]').forEach(el => {
    const active = el.dataset.styleId === nextStyle
    el.classList.toggle('active', active)
    el.setAttribute('aria-checked', String(active))
  })
  const outlineTitle = document.querySelector<HTMLElement>('.pub-outline-title')
  if (outlineTitle) outlineTitle.textContent = nextStyle === 'swiss' ? 'OUTLINE / 大纲' : '大纲'
  const navLabel = document.querySelector<HTMLElement>('.pub-sidebar-nav-label')
  if (navLabel) navLabel.textContent = nextStyle === 'swiss' ? 'INDEX / 目录' : '目录'
}

function selectBrandLayout(nextLayout: BrandLayout): void {
  state.brandLayout = nextLayout
  state.styleMenuOpen = false
  try {
    localStorage.setItem(BRAND_LAYOUT_STORAGE_KEY, state.brandLayout)
  } catch {
    /* ignore */
  }
  applyAppearance()
  const menu = document.getElementById('pub-style-menu')
  menu?.classList.remove('open')
  document.getElementById('pub-style-btn')?.setAttribute('aria-expanded', 'false')
  menu?.querySelectorAll<HTMLButtonElement>('.pub-layout-option[data-layout-id]').forEach(el => {
    const active = el.dataset.layoutId === nextLayout
    el.classList.toggle('active', active)
    el.setAttribute('aria-checked', String(active))
  })
}

function selectBrandIcon(nextIcon: BrandIcon): void {
  const isSite = Boolean(state.site && !state.site.locked)
  if (isSite) {
    state.siteBrandIcon = nextIcon
    try {
      localStorage.setItem(SITE_BRAND_ICON_STORAGE_KEY, nextIcon)
    } catch {
      /* ignore */
    }
  } else {
    state.shareBrandIcon = nextIcon
    try {
      localStorage.setItem(SHARE_BRAND_ICON_STORAGE_KEY, nextIcon)
    } catch {
      /* ignore */
    }
  }
  const currentTitle = isSite ? state.site?.title || 'V5Notes' : state.share?.title || 'V5Notes'
  const inner = renderBrandBadgeInner(currentTitle, nextIcon)
  document.querySelectorAll<HTMLElement>('[data-brand-badge]').forEach(el => {
    el.innerHTML = inner
  })
  const menu = document.getElementById('pub-style-menu')
  menu?.querySelectorAll<HTMLButtonElement>('.pub-icon-grid-btn[data-icon-id]').forEach(el => {
    const active = el.dataset.iconId === nextIcon
    el.classList.toggle('active', active)
    el.setAttribute('aria-checked', String(active))
  })
}

function computeReadingStats(markdown: string): { words: number; minutes: number } {
  const plain = stripFrontmatter(markdown)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~|-]/g, ' ')
  const cjk = (plain.match(/[\u4e00-\u9fff]/g) || []).length
  const latin = (plain.replace(/[\u4e00-\u9fff]/g, ' ').match(/[A-Za-z0-9]+/g) || []).length
  const words = cjk + latin
  const minutes = Math.max(1, Math.round(words / 350))
  return { words, minutes }
}

function formatError(err: unknown): { title: string; body: string } {
  if (err instanceof PublicApiError) {
    if (err.code === 'VAULT_PUBLISH_PENDING_REVIEW') {
      return { title: '内容审核中', body: '该内容正在等待管理员审批，审批通过后即可公开访问。' }
    }
    if (err.code === 'VAULT_PUBLISH_REJECTED') {
      return { title: '内容暂不可访问', body: '该内容审核未通过，暂不对外公开。' }
    }
    if (err.status === 410) return { title: '分享链接已过期', body: '该内容已超过作者设定的有效期，无法继续查看。' }
    if (err.status === 403) return { title: '服务暂未开放', body: err.message || '管理员已关闭当前公开访问能力。' }
    if (err.status === 404) return { title: '内容不存在或已下线', body: '链接可能已被作者撤销，或该站点设为私有。' }
    if (err.status === 429) return { title: '尝试次数过多', body: '请稍后再试。' }
    return { title: '加载失败', body: err.message }
  }
  return { title: '加载失败', body: err instanceof Error ? err.message : '未知错误' }
}

async function loadCurrentRoute(): Promise<void> {
  lastLoadedPathname = window.location.pathname
  const route = parsePublishRoute(window.location.pathname)
  const urlKey = new URLSearchParams(window.location.search).get('key')?.trim() || ''
  state.accessKey = urlKey
  state.loading = true
  state.errorTitle = ''
  state.errorBody = ''
  state.unlockError = ''
  state.share = null
  state.site = null
  state.activePage = null
  state.collapsedDirs.clear()
  state.mobileNavOpen = false
  cancelPendingSiteSearch()
  siteSearchCache.clear()
  pendingSearchJump = null
  state.searchQuery = ''
  state.searchResults = []
  state.siteSearchLoading = false
  state.siteSearchError = ''
  state.siteSearchHits = null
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
            const site = await fetchPublicSite(resolved.slug, state.accessKey)
            state.site = site
            setRobotsMeta(site.visibility === 'public')
            document.title = site.title || 'V5Notes 站点'
            if (!site.locked) {
              if (rawPath) {
                const page = await fetchPublicSitePage(resolved.slug, decodeURIComponent(rawPath), state.accessKey)
                state.activePage = page
                document.title = `${page.title} · ${site.title}`
              } else if (site.homePage) {
                state.activePage = site.homePage
              } else if (site.pages && site.pages.length > 0) {
                state.activePage = await fetchPublicSitePage(resolved.slug, site.pages[0].relPath, state.accessKey)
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
    const site = await fetchPublicSite(route.slug, state.accessKey)
    state.site = site
    setRobotsMeta(site.visibility === 'public')
    document.title = site.title || 'V5Notes 站点'

    if (!site.locked) {
      if (route.pagePath) {
        const page = await fetchPublicSitePage(route.slug, route.pagePath, state.accessKey)
        state.activePage = page
        document.title = `${page.title} · ${site.title}`
      } else if (site.homePage) {
        state.activePage = site.homePage
      } else if (site.pages && site.pages.length > 0) {
        const first = await fetchPublicSitePage(route.slug, site.pages[0].relPath, state.accessKey)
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
    const href = buildSitePageHref(state.site.slug, relPath, state.customDomainMode, state.accessKey)
    window.history.pushState({}, '', href)
    lastLoadedPathname = window.location.pathname
  }
  state.loading = true
  state.mobileNavOpen = false
  render()
  try {
    const page = await fetchPublicSitePage(state.site.slug, relPath, state.accessKey)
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

function renderHeader(
  title: string,
  opts: {
    showSiteMenu: boolean
    showSearch: boolean
    description?: string | null
    showBrandLayout?: boolean
    showBrandIcon?: boolean
    brandIconScope?: 'site' | 'share'
  },
): string {
  const curStyle = getCurrentStyleOption()
  const isMac = /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent)
  const kbdHint = isMac ? '⌘K' : 'Ctrl K'
  const searchPlaceholder = opts.showSiteMenu ? '搜索全站…' : '搜索本文内容…'
  const desc = (opts.description || '').trim()
  const hasDesc = Boolean(desc)
  const activeIcon: BrandIcon =
    opts.brandIconScope === 'site'
      ? state.siteBrandIcon
      : opts.brandIconScope === 'share'
        ? state.shareBrandIcon
        : 'book'

  return `
    <div class="pub-progress" id="pub-progress" aria-hidden="true"></div>
    <header class="pub-header">
      ${
        opts.showSiteMenu
          ? `<button type="button" class="pub-icon-btn pub-mobile-menu-btn" id="pub-menu-btn" aria-label="展开目录">${ICONS.menu}<span class="pub-btn-label">目录</span></button>`
          : ''
      }
      <div class="pub-brand ${hasDesc ? 'has-desc' : ''}">
        <span class="pub-brand-badge" data-brand-badge aria-hidden="true">${renderBrandBadgeInner(title, activeIcon)}</span>
        <span class="pub-brand-text">
          <span class="pub-brand-title-row">
            <span class="pub-brand-title" title="${escapeHtml(title)}">${escapeHtml(title)}</span>
            ${
              hasDesc
                ? `<span class="pub-brand-info" tabindex="0" aria-label="查看站点简介">${ICONS.infoSm}<span class="pub-brand-popover" role="tooltip"><span class="pub-brand-popover-title">${escapeHtml(title)}</span><span class="pub-brand-popover-desc">${escapeHtml(desc)}</span></span></span>`
                : ''
            }
          </span>
          ${hasDesc ? `<span class="pub-brand-subtitle" title="${escapeHtml(desc)}">${escapeHtml(desc)}</span>` : ''}
        </span>
      </div>
      <div class="pub-header-spacer"></div>
      ${
        opts.showSearch
          ? `
            <div class="pub-search-wrap" id="pub-search-wrap">
              <span class="pub-search-icon" aria-hidden="true">${ICONS.search}</span>
              <input
                type="search"
                id="pub-search-input"
                class="pub-search-input"
                placeholder="${searchPlaceholder}"
                value="${escapeHtml(state.searchQuery)}"
                autocomplete="off"
                aria-label="${searchPlaceholder}"
              />
              <span class="pub-search-kbd" id="pub-search-kbd" ${state.searchQuery ? 'style="display:none"' : ''}>${kbdHint}</span>
              <button type="button" class="pub-search-clear ${state.searchQuery ? 'visible' : ''}" id="pub-search-clear" aria-label="清空搜索">${ICONS.close}</button>
              <div class="pub-search-dropdown" id="pub-search-dropdown" role="listbox"></div>
            </div>
          `
          : ''
      }
      <div class="pub-style-switcher" id="pub-style-switcher">
        <button type="button" class="pub-icon-btn" id="pub-style-btn" aria-haspopup="menu" aria-expanded="${state.styleMenuOpen}" title="切换主题风格与布局">
          <span class="pub-style-swatch" style="background:${curStyle.swatch}"></span>
          <span class="pub-btn-label">${escapeHtml(curStyle.short)}</span>
          ${ICONS.chevron}
        </button>
        <div class="pub-style-menu ${state.styleMenuOpen ? 'open' : ''}" id="pub-style-menu" role="menu">
          <div class="pub-menu-section-title">主题风格</div>
          <div class="pub-option-grid">
            ${STYLE_OPTIONS.map(
              opt => `
                <button type="button" class="pub-style-option ${opt.id === state.style ? 'active' : ''}" data-style-id="${opt.id}" role="menuitemradio" aria-checked="${opt.id === state.style}" title="${escapeHtml(opt.desc)}">
                  <span class="pub-style-option-swatch" style="background:${opt.swatch}"></span>
                  <span class="pub-style-option-meta">
                    <span class="pub-style-option-name">${escapeHtml(opt.name)}</span>
                    <span class="pub-style-option-desc">${escapeHtml(opt.desc)}</span>
                  </span>
                </button>
              `,
            ).join('')}
          </div>
          ${
            opts.showBrandLayout
              ? `
                <div class="pub-menu-divider" role="separator"></div>
                <div class="pub-menu-section-title">标题与简介布局</div>
                <div class="pub-option-grid">
                  ${BRAND_LAYOUT_OPTIONS.map(
                    opt => `
                      <button type="button" class="pub-style-option pub-layout-option ${opt.id === state.brandLayout ? 'active' : ''}" data-layout-id="${opt.id}" role="menuitemradio" aria-checked="${opt.id === state.brandLayout}" title="${escapeHtml(opt.desc)}">
                        <span class="pub-layout-option-icon" aria-hidden="true">${opt.icon}</span>
                        <span class="pub-style-option-meta">
                          <span class="pub-style-option-name">${escapeHtml(opt.name)}</span>
                          <span class="pub-style-option-desc">${escapeHtml(opt.desc)}</span>
                        </span>
                      </button>
                    `,
                  ).join('')}
                </div>
              `
              : ''
          }
          ${
            opts.showBrandIcon
              ? `
                <div class="pub-menu-divider" role="separator"></div>
                <div class="pub-menu-section-title">${opts.showBrandLayout ? '站点图标' : '标题图标'}</div>
                <div class="pub-icon-grid">
                  ${BRAND_ICON_OPTIONS.map(
                    opt => `
                      <button type="button" class="pub-icon-grid-btn ${opt.id === activeIcon ? 'active' : ''}" data-icon-id="${opt.id}" role="menuitemradio" aria-checked="${opt.id === activeIcon}" title="${escapeHtml(opt.name)}">
                        <span class="pub-icon-grid-glyph" aria-hidden="true">${renderBrandBadgeInner(title, opt.id)}</span>
                        <span class="pub-icon-grid-label">${escapeHtml(opt.name)}</span>
                      </button>
                    `,
                  ).join('')}
                </div>
              `
              : ''
          }
        </div>
      </div>
      <button type="button" class="pub-icon-btn" id="pub-theme-btn" title="切换浅色/深色模式">
        ${state.theme === 'dark' ? ICONS.sun : ICONS.moon}
        <span class="pub-btn-label">${state.theme === 'dark' ? '浅色' : '深色'}</span>
      </button>
    </header>
  `
}

function renderMetaBar(dateLabel: string | null, markdown: string, mindMapNodeCount?: number | null): string {
  const pills: string[] = []
  if (dateLabel) {
    pills.push(`<span class="pub-meta-pill">${ICONS.clock}<span>${escapeHtml(dateLabel)}</span></span>`)
  }
  if (mindMapNodeCount !== undefined) {
    pills.push('<span class="pub-meta-pill">思维导图</span>')
    if (typeof mindMapNodeCount === 'number' && mindMapNodeCount > 0) {
      pills.push(`<span class="pub-meta-pill">${mindMapNodeCount.toLocaleString()} 个节点</span>`)
    }
  } else {
    const stats = computeReadingStats(markdown)
    if (stats.words > 0) {
      pills.push(`<span class="pub-meta-pill">约 ${stats.minutes} 分钟阅读</span>`)
      pills.push(`<span class="pub-meta-pill">${stats.words.toLocaleString()} 字</span>`)
    }
  }
  return pills.length ? `<div class="pub-meta-bar">${pills.join('')}</div>` : ''
}

function renderOutlineHtml(outline: OutlineItem[]): string {
  const minLevel = outline.length ? Math.min(...outline.map(item => item.level)) : 1
  return `
    <aside class="pub-outline" aria-label="大纲">
      <p class="pub-outline-title">${state.style === 'swiss' ? 'OUTLINE / 大纲' : '大纲'}</p>
      ${
        outline.length
          ? `<div class="pub-outline-list">${outline
              .map((item, idx) => {
                const depth = Math.min(4, Math.max(0, item.level - minLevel))
                return `<a class="pub-outline-link ${idx === 0 ? 'active' : ''}" href="#${escapeHtml(item.id)}" data-outline-id="${escapeHtml(item.id)}" title="${escapeHtml(item.text)}" style="padding-left:${10 + depth * 12}px;">${escapeHtml(item.text)}</a>`
              })
              .join('')}</div>`
          : '<p style="font-size:0.8rem;color:var(--muted);margin:0;">暂无标题</p>'
      }
    </aside>
  `
}

function renderPasswordGate(title: string): string {
  return `
    <main class="pub-center-state">
      <form class="pub-card" id="pub-unlock-form">
        <div class="pub-state-icon" aria-hidden="true">${ICONS.lock}</div>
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

const DEFAULT_DISCLAIMER_ZH = '本文由用户自行发布，不代表 V5Notes 立场'
const DEFAULT_DISCLAIMER_EN = 'Published by the user. Views expressed do not represent V5Notes.'

function isChineseBrowserLocale(): boolean {
  const langs = navigator.languages?.length ? navigator.languages : [navigator.language]
  for (const raw of langs) {
    if (!raw) continue
    const lower = raw.trim().toLowerCase()
    if (lower.startsWith('zh')) return true
    if (lower) return false
  }
  return true
}

function resolveDisclaimerText(
  source?: { disclaimerZh?: string | null; disclaimerEn?: string | null } | null,
): string {
  const hasServerFields = source != null && (source.disclaimerZh !== undefined || source.disclaimerEn !== undefined)
  const zh = hasServerFields ? (source.disclaimerZh || '').trim() : DEFAULT_DISCLAIMER_ZH
  const en = hasServerFields ? (source.disclaimerEn || '').trim() : DEFAULT_DISCLAIMER_EN
  if (!zh && !en) return ''
  return isChineseBrowserLocale() ? zh || en : en || zh
}

function renderDisclaimerFooter(
  source?: { disclaimerZh?: string | null; disclaimerEn?: string | null } | null,
): string {
  const disclaimer = resolveDisclaimerText(source)
  const disclaimerHtml = disclaimer
    ? `<span>${escapeHtml(disclaimer)}</span>`
    : '<span aria-hidden="true"></span>'
  return `
    <footer class="pub-article-footer">
      ${disclaimerHtml}
      <button type="button" class="pub-report-trigger" id="pub-report-open">举报内容</button>
    </footer>
  `
}

function renderCommonOverlays(): string {
  return `
    <div class="pub-lightbox" id="pub-lightbox" role="dialog" aria-modal="true" aria-label="图片预览">
      <div class="pub-lightbox-content">
        <img id="pub-lightbox-img" src="" alt="" />
        <div class="pub-lightbox-caption" id="pub-lightbox-caption"></div>
      </div>
    </div>
    <div class="pub-report-modal" id="pub-report-modal" role="dialog" aria-modal="true" aria-labelledby="pub-report-title">
      <form class="pub-report-card" id="pub-report-form">
        <div class="pub-report-head">
          <h2 id="pub-report-title">举报违规内容</h2>
          <button type="button" class="pub-report-close" id="pub-report-close" aria-label="关闭">${ICONS.close}</button>
        </div>
        <div class="pub-report-reasons" role="radiogroup" aria-label="举报原因">
          <label class="pub-report-reason"><input type="radio" name="reasonType" value="illegal" checked />违法违规</label>
          <label class="pub-report-reason"><input type="radio" name="reasonType" value="porn" />色情低俗</label>
          <label class="pub-report-reason"><input type="radio" name="reasonType" value="scam" />诈骗引流</label>
          <label class="pub-report-reason"><input type="radio" name="reasonType" value="copyright" />侵权抄袭</label>
          <label class="pub-report-reason"><input type="radio" name="reasonType" value="other" />其他</label>
        </div>
        <textarea class="pub-report-textarea" id="pub-report-desc" maxlength="1000" placeholder="可选：补充具体违规位置或说明"></textarea>
        <p class="pub-report-msg" id="pub-report-msg" role="status"></p>
        <div class="pub-report-actions">
          <button type="button" class="pub-icon-btn" id="pub-report-cancel">取消</button>
          <button type="submit" class="pub-primary-btn" id="pub-report-submit">提交举报</button>
        </div>
      </form>
    </div>
    <button type="button" class="pub-back-top" id="pub-back-top" aria-label="返回顶部" title="返回顶部">
      ${ICONS.arrowUp}
    </button>
  `
}

function ensureActivePageExpanded(relPath: string | null | undefined): void {
  for (const dirPath of getAncestorDirPaths(relPath)) {
    state.collapsedDirs.delete(dirPath)
  }
}

function renderTreeNodesHtml(
  nodes: PageTreeNode[],
  slug: string,
  activePath: string | null,
  forceExpand: boolean,
): string {
  return nodes
    .map(node => {
      if (node.kind === 'dir') {
        const isCollapsed = !forceExpand && state.collapsedDirs.has(node.path)
        const expanded = !isCollapsed
        return `
          <li class="pub-tree-branch ${isCollapsed ? 'is-collapsed' : ''}" role="treeitem" aria-expanded="${expanded}">
            <button type="button" class="pub-tree-dir" data-tree-dir="${escapeHtml(node.path)}" aria-expanded="${expanded}" title="${escapeHtml(node.name)}">
              <span class="pub-tree-chevron" aria-hidden="true">${ICONS.chevronRight}</span>
              <span class="pub-tree-ico is-folder" aria-hidden="true"><span class="pub-tree-folder-open">${ICONS.folderOpen}</span><span class="pub-tree-folder-closed">${ICONS.folder}</span></span>
              <span class="pub-tree-label">${escapeHtml(node.name)}</span>
            </button>
            <ul class="pub-tree-list pub-tree-children" role="group">${renderTreeNodesHtml(node.children, slug, activePath, forceExpand)}</ul>
          </li>
        `
      }
      const isActive = activePath === node.page.relPath
      const href = buildSitePageHref(slug, node.page.relPath, state.customDomainMode, state.accessKey)
      const fileIcon = isMindMapPath(node.page.relPath) ? ICONS.mindmap : ICONS.file
      return `
        <li class="pub-tree-leaf" role="treeitem">
          <a class="pub-tree-link ${isActive ? 'active' : ''}" data-site-path="${escapeHtml(node.page.relPath)}" href="${escapeHtml(href)}" title="${escapeHtml(node.page.title)}"${isActive ? ' aria-current="page"' : ''}>
            <span class="pub-tree-ico is-file" aria-hidden="true">${fileIcon}</span>
            <span class="pub-tree-label">${escapeHtml(node.page.title)}</span>
          </a>
        </li>
      `
    })
    .join('')
}

function buildTreeHtml(pages: PublicPageMeta[], slug: string, activePath: string | null): string {
  const terms = splitSearchTerms(state.searchQuery)
  const remotePaths = new Set((state.siteSearchHits || []).map(h => h.relPath))
  const filtered = terms.length
    ? pages.filter(p => matchesAllTerms(`${p.title} ${p.relPath}`, terms) || remotePaths.has(p.relPath))
    : pages

  if (filtered.length === 0) {
    return '<p style="font-size:0.82rem;color:var(--muted);padding:8px;">暂无匹配页面</p>'
  }

  ensureActivePageExpanded(activePath)
  const treeNodes = buildPageTree(filtered)
  const forceExpand = terms.length > 0
  return `<ul class="pub-tree-list pub-tree-root" role="tree">${renderTreeNodesHtml(treeNodes, slug, activePath, forceExpand)}</ul>`
}

function enhanceProse(): void {
  const prose = document.getElementById('pub-prose')
  if (!prose) return

  // Wrap code blocks with language header & copy button
  prose.querySelectorAll<HTMLPreElement>('pre').forEach(pre => {
    if (pre.parentElement?.classList.contains('pub-code-block')) return
    const codeEl = pre.querySelector('code')
    const langMatch = codeEl?.className.match(/language-([\w-]+)/)
    const lang = langMatch ? langMatch[1] : 'code'

    const wrapper = document.createElement('div')
    wrapper.className = 'pub-code-block'

    const head = document.createElement('div')
    head.className = 'pub-code-head'
    head.innerHTML = `
      <span class="pub-code-lang">
        <span class="pub-code-dots" aria-hidden="true">
          <span class="pub-code-dot" style="background:#ef4444"></span>
          <span class="pub-code-dot" style="background:#f59e0b"></span>
          <span class="pub-code-dot" style="background:#10b981"></span>
        </span>
        <span>${escapeHtml(lang)}</span>
      </span>
      <button type="button" class="pub-copy-btn">复制</button>
    `

    const copyBtn = head.querySelector<HTMLButtonElement>('.pub-copy-btn')!
    copyBtn.addEventListener('click', () => {
      const text = codeEl?.textContent || pre.textContent || ''
      const onDone = () => {
        copyBtn.textContent = '已复制 ✓'
        window.setTimeout(() => {
          copyBtn.textContent = '复制'
        }, 1500)
      }
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(text).then(onDone).catch(() => {})
      } else {
        const ta = document.createElement('textarea')
        ta.value = text
        ta.style.position = 'fixed'
        ta.style.opacity = '0'
        document.body.appendChild(ta)
        ta.select()
        document.execCommand('copy')
        document.body.removeChild(ta)
        onDone()
      }
    })

    pre.parentNode?.insertBefore(wrapper, pre)
    wrapper.appendChild(head)
    wrapper.appendChild(pre)
  })

  // Wrap tables for horizontal scrolling
  prose.querySelectorAll<HTMLTableElement>('table').forEach(table => {
    if (table.parentElement?.classList.contains('pub-table-wrap')) return
    const wrap = document.createElement('div')
    wrap.className = 'pub-table-wrap'
    table.parentNode?.insertBefore(wrap, table)
    wrap.appendChild(table)
  })

  // Lightbox zoom on images
  const lightbox = document.getElementById('pub-lightbox')
  const lightboxImg = document.getElementById('pub-lightbox-img') as HTMLImageElement | null
  const lightboxCaption = document.getElementById('pub-lightbox-caption')
  prose.querySelectorAll<HTMLImageElement>('img').forEach(img => {
    img.addEventListener('click', () => {
      if (!lightbox || !lightboxImg) return
      lightboxImg.src = img.currentSrc || img.src
      lightboxImg.alt = img.alt || ''
      if (lightboxCaption) lightboxCaption.textContent = img.alt || ''
      lightbox.classList.add('open')
    })
  })
}

function cancelPendingSiteSearch(): void {
  if (siteSearchTimer !== null) {
    window.clearTimeout(siteSearchTimer)
    siteSearchTimer = null
  }
  if (siteSearchAbort) {
    siteSearchAbort.abort()
    siteSearchAbort = null
  }
}

function refreshSiteSidebarTree(): void {
  if (!state.site || state.site.locked) return
  const nav = document.getElementById('pub-site-nav')
  if (!nav) return
  nav.innerHTML = buildTreeHtml(state.site.pages || [], state.site.slug, state.activePage?.relPath || null)
  bindSiteTreeEvents(nav)
}

function pulseHighlightElement(el: HTMLElement): void {
  el.scrollIntoView({ behavior: 'smooth', block: 'center' })
  el.classList.remove('pub-search-hit')
  void el.offsetWidth
  el.classList.add('pub-search-hit')
  window.setTimeout(() => el.classList.remove('pub-search-hit'), 1900)
}

function jumpToFirstProseMatch(query: string, preferredHeading?: string | null): void {
  const prose = document.getElementById('pub-prose')
  if (!prose) return
  const terms = splitSearchTerms(query)
  const blocks = Array.from(
    prose.querySelectorAll<HTMLElement>('h1, h2, h3, h4, p, li, blockquote, pre code, td, th'),
  )
  const headingKey = (preferredHeading || '').trim().toLowerCase()

  let inPreferredSection = !headingKey
  let preferredBlock: HTMLElement | null = null
  let firstAllTermsBlock: HTMLElement | null = null
  let firstAnyTermBlock: HTMLElement | null = null
  let preferredHeadingEl: HTMLElement | null = null

  for (const el of blocks) {
    const txt = (el.textContent || '').trim()
    if (!txt) continue
    const isHeading = /^H[1-4]$/.test(el.tagName)
    const targetEl = el.tagName === 'CODE' && el.parentElement ? el.parentElement : el
    if (isHeading && headingKey) {
      const matchedHeading = txt.toLowerCase().includes(headingKey) || headingKey.includes(txt.toLowerCase())
      if (matchedHeading) {
        inPreferredSection = true
        if (!preferredHeadingEl) preferredHeadingEl = targetEl
      } else if (preferredHeadingEl) {
        inPreferredSection = false
      }
    }
    if (terms.length > 0 && matchesAllTerms(txt, terms)) {
      if (!firstAllTermsBlock) firstAllTermsBlock = targetEl
      if (inPreferredSection && !preferredBlock && (!isHeading || !headingKey)) {
        preferredBlock = targetEl
      }
    } else if (terms.length > 0 && !firstAnyTermBlock) {
      const lower = txt.toLowerCase()
      if (terms.some(t => lower.includes(t))) {
        firstAnyTermBlock = targetEl
      }
    }
  }

  const target = preferredBlock || firstAllTermsBlock || preferredHeadingEl || firstAnyTermBlock
  if (target) {
    pulseHighlightElement(target)
  }
}

function renderSearchDropdown(q: string): void {
  const dropdown = document.getElementById('pub-search-dropdown')
  if (!dropdown) return
  const terms = splitSearchTerms(q)
  if (!q || terms.length === 0) {
    state.searchResults = []
    state.searchActiveIndex = 0
    dropdown.classList.remove('open')
    dropdown.innerHTML = ''
    return
  }

  const results: SearchResultItem[] = []
  const isSiteMode = Boolean(state.site && !state.site.locked)

  // 1. Site-wide full-text + metadata matches
  if (isSiteMode && state.site) {
    const merged = mergeSiteSearchHits(state.site.pages || [], q, state.siteSearchHits)
    for (const entry of merged) {
      const metaParts = [entry.relPath]
      if (entry.heading) metaParts.push(entry.heading)
      if (entry.matchCount > 1) metaParts.push(`${entry.matchCount} 处匹配`)
      results.push({
        kind: 'page',
        title: entry.title,
        tag: matchTypeLabel(entry.matchType),
        snippet: entry.snippet,
        meta: metaParts.join(' · '),
        relPath: entry.relPath,
        heading: entry.heading,
      })
    }
  }

  // 2. Current article headings & blocks match
  const prose = document.getElementById('pub-prose')
  if (prose) {
    const blocks = prose.querySelectorAll<HTMLElement>('h1, h2, h3, h4, p, li, blockquote, pre code, td, th')
    let blockCount = 0
    for (const el of Array.from(blocks)) {
      if (blockCount >= 8) break
      const txt = (el.textContent || '').trim()
      if (!txt || !matchesAllTerms(txt, terms)) continue
      const isHeading = /^H[1-4]$/.test(el.tagName)
      const targetEl = el.tagName === 'CODE' && el.parentElement ? el.parentElement : el
      results.push({
        kind: 'block',
        title: isHeading ? txt : extractSnippet(txt, q),
        tag: isHeading ? '标题' : '正文',
        snippet: isHeading ? '点击跳转至该章节' : extractSnippet(txt, q),
        element: targetEl,
      })
      blockCount += 1
    }
  }

  state.searchResults = results
  if (state.searchActiveIndex >= results.length) {
    state.searchActiveIndex = 0
  }

  if (results.length === 0) {
    if (state.siteSearchLoading) {
      dropdown.innerHTML = `<div class="pub-search-status">正在搜索全站内容…</div>`
    } else if (state.siteSearchError) {
      dropdown.innerHTML = `<div class="pub-search-empty">${escapeHtml(state.siteSearchError)}</div>`
    } else {
      dropdown.innerHTML = `<div class="pub-search-empty">未找到与「${escapeHtml(q)}」相关的内容</div>`
    }
    dropdown.classList.add('open')
    return
  }

  const pageItems = results.map((item, idx) => ({ item, idx })).filter(x => x.item.kind === 'page')
  const blockItems = results.map((item, idx) => ({ item, idx })).filter(x => x.item.kind === 'block')

  const renderItem = ({ item, idx }: { item: SearchResultItem; idx: number }) => `
    <button type="button" class="pub-search-item ${idx === state.searchActiveIndex ? 'active' : ''}" data-search-idx="${idx}" role="option">
      <span class="pub-search-item-title">
        <span class="pub-search-item-tag">${escapeHtml(item.tag)}</span>
        <span class="pub-search-item-label">${highlightTerms(item.title, q)}</span>
      </span>
      ${item.meta ? `<span class="pub-search-item-meta">${highlightTerms(item.meta, q)}</span>` : ''}
      ${
        item.kind === 'page' && item.snippet && item.snippet !== item.relPath
          ? `<span class="pub-search-item-snippet">${highlightTerms(item.snippet, q)}</span>`
          : item.tag === '标题'
            ? `<span class="pub-search-item-snippet">${escapeHtml(item.snippet)}</span>`
            : ''
      }
    </button>
  `

  let html = ''
  if (isSiteMode && (pageItems.length || state.siteSearchLoading)) {
    const countBadge = state.siteSearchLoading ? '搜索中…' : String(pageItems.length)
    html += `<div class="pub-search-section"><span>全站匹配</span><span>${countBadge}</span></div>`
    html += pageItems.map(renderItem).join('')
    if (state.siteSearchLoading && pageItems.length === 0) {
      html += `<div class="pub-search-status">正在检索全站正文…</div>`
    }
  }
  if (blockItems.length) {
    html += `<div class="pub-search-section"><span>本文匹配</span><span>${blockItems.length}</span></div>`
    html += blockItems.map(renderItem).join('')
  }

  dropdown.innerHTML = html
  dropdown.classList.add('open')

  dropdown.querySelectorAll<HTMLButtonElement>('.pub-search-item').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.searchIdx)
      activateSearchResult(idx)
    })
  })
}

function runSearch(query: string): void {
  const q = query.trim()
  const kbd = document.getElementById('pub-search-kbd')
  const clearBtn = document.getElementById('pub-search-clear')

  if (kbd) kbd.style.display = q ? 'none' : ''
  if (clearBtn) clearBtn.classList.toggle('visible', Boolean(q))

  cancelPendingSiteSearch()

  if (!q) {
    state.siteSearchHits = null
    state.siteSearchLoading = false
    state.siteSearchError = ''
    refreshSiteSidebarTree()
    renderSearchDropdown('')
    return
  }

  state.searchActiveIndex = 0

  if (state.site && !state.site.locked) {
    const slug = state.site.slug
    const accessKey = state.accessKey
    const cacheKey = `${slug}::${q.toLowerCase()}`
    const cached = siteSearchCache.get(cacheKey)
    if (cached) {
      state.siteSearchHits = cached
      state.siteSearchLoading = false
      state.siteSearchError = ''
      refreshSiteSidebarTree()
      renderSearchDropdown(q)
      return
    }

    state.siteSearchHits = null
    state.siteSearchLoading = true
    state.siteSearchError = ''
    refreshSiteSidebarTree()
    renderSearchDropdown(q)

    const seq = ++siteSearchSeq
    siteSearchTimer = window.setTimeout(() => {
      siteSearchTimer = null
      const controller = new AbortController()
      siteSearchAbort = controller
      void searchPublicSite(slug, q, accessKey, 20, controller.signal)
        .then(hits => {
          if (seq !== siteSearchSeq || state.searchQuery.trim() !== q) return
          siteSearchCache.set(cacheKey, hits)
          state.siteSearchHits = hits
          state.siteSearchLoading = false
          state.siteSearchError = ''
          refreshSiteSidebarTree()
          renderSearchDropdown(q)
        })
        .catch(err => {
          if (err instanceof DOMException && err.name === 'AbortError') return
          if (seq !== siteSearchSeq || state.searchQuery.trim() !== q) return
          state.siteSearchLoading = false
          state.siteSearchError = err instanceof PublicApiError && err.status === 404 ? '' : '全站搜索暂不可用'
          renderSearchDropdown(q)
        })
    }, 180)
    return
  }

  renderSearchDropdown(q)
}

function activateSearchResult(idx: number): void {
  const item = state.searchResults[idx]
  if (!item) return
  const dropdown = document.getElementById('pub-search-dropdown')
  dropdown?.classList.remove('open')

  if (item.kind === 'page' && item.relPath) {
    const q = state.searchQuery.trim()
    if (state.activePage?.relPath === item.relPath) {
      if (q) jumpToFirstProseMatch(q, item.heading)
      return
    }
    if (q) {
      pendingSearchJump = { query: q, heading: item.heading }
    }
    void switchSitePage(item.relPath, true)
    return
  }

  if (item.element) {
    pulseHighlightElement(item.element)
  }
}

function updateSearchActiveUI(): void {
  const dropdown = document.getElementById('pub-search-dropdown')
  if (!dropdown) return
  dropdown.querySelectorAll<HTMLButtonElement>('.pub-search-item').forEach(btn => {
    const active = Number(btn.dataset.searchIdx) === state.searchActiveIndex
    btn.classList.toggle('active', active)
    if (active) btn.scrollIntoView({ block: 'nearest' })
  })
}

function updateScrollUI(): void {
  const progressEl = document.getElementById('pub-progress')
  const backTopEl = document.getElementById('pub-back-top')
  const doc = document.documentElement
  const maxScroll = doc.scrollHeight - doc.clientHeight

  if (progressEl) {
    const pct = maxScroll > 0 ? Math.min(100, Math.max(0, (window.scrollY / maxScroll) * 100)) : 0
    progressEl.style.width = `${pct}%`
  }

  if (backTopEl) {
    backTopEl.classList.toggle('visible', window.scrollY > 360)
  }

  // Outline Scroll Spy
  if (Date.now() < scrollSpyLockUntil) return
  const outlineLinks = document.querySelectorAll<HTMLAnchorElement>('.pub-outline-link[data-outline-id]')
  if (outlineLinks.length === 0) return
  let activeId = outlineLinks[0].dataset.outlineId || ''
  for (const link of Array.from(outlineLinks)) {
    const id = link.dataset.outlineId
    if (!id) continue
    const heading = document.getElementById(id)
    if (heading && heading.getBoundingClientRect().top <= 110) {
      activeId = id
    }
  }
  setActiveOutlineLink(activeId)
}

function setActiveOutlineLink(activeId: string): void {
  let activeEl: HTMLAnchorElement | null = null
  document.querySelectorAll<HTMLAnchorElement>('.pub-outline-link[data-outline-id]').forEach(link => {
    const isActive = link.dataset.outlineId === activeId
    link.classList.toggle('active', isActive)
    if (isActive) activeEl = link
  })
  if (activeId && activeId !== lastActiveOutlineId) {
    lastActiveOutlineId = activeId
    keepOutlineLinkInView(activeEl)
  }
}

function keepOutlineLinkInView(activeLink: HTMLElement | null): void {
  if (!activeLink) return
  const container = activeLink.closest<HTMLElement>('.pub-outline')
  if (!container || container.scrollHeight <= container.clientHeight) return
  const cRect = container.getBoundingClientRect()
  const lRect = activeLink.getBoundingClientRect()
  const pad = 28
  if (lRect.top < cRect.top + pad) {
    container.scrollTop -= cRect.top + pad - lRect.top
  } else if (lRect.bottom > cRect.bottom - pad) {
    container.scrollTop += lRect.bottom - (cRect.bottom - pad)
  }
}

function cancelActiveJump(): void {
  if (activeJumpCleanup) {
    activeJumpCleanup()
    activeJumpCleanup = null
  }
}

function getClampedHeadingTop(target: HTMLElement): number {
  const desired = Math.max(0, target.getBoundingClientRect().top + window.scrollY - HEADING_SCROLL_OFFSET)
  const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight)
  return Math.min(desired, maxScroll)
}

function scrollToHeading(rawId: string, opts: { instant?: boolean } = {}): void {
  cancelActiveJump()
  let id = rawId
  let target = document.getElementById(id)
  if (!target) {
    try {
      id = decodeURIComponent(rawId)
      target = document.getElementById(id)
    } catch {
      /* ignore */
    }
  }
  if (!target) return
  const headingEl = target

  // Eagerly load any lazy images above the target heading so they don't shift
  // layout mid-scroll and leave the viewport stranded on an earlier section.
  const prose = document.getElementById('pub-prose')
  const pendingImgs = new Set<HTMLImageElement>()
  if (prose) {
    prose.querySelectorAll<HTMLImageElement>('img').forEach(img => {
      if (
        !img.complete
        && (img.compareDocumentPosition(headingEl) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
      ) {
        img.loading = 'eager'
        pendingImgs.add(img)
      }
    })
  }

  const initialBehavior: ScrollBehavior = opts.instant ? 'instant' : 'smooth'
  let isInitialSmooth = initialBehavior === 'smooth'
  let lastProseHeight = prose ? prose.scrollHeight : 0
  scrollSpyLockUntil = Date.now() + 900
  window.scrollTo({ top: getClampedHeadingTop(headingEl), behavior: initialBehavior })
  setActiveOutlineLink(id)
  try {
    window.history.replaceState(null, '', `#${encodeURIComponent(id)}`)
  } catch {
    /* ignore */
  }

  let smoothTimer = 0
  let settleTimer = 0
  let hardTimer = 0
  let resizeObserver: ResizeObserver | null = null
  let finished = false

  const realign = (behavior: ScrollBehavior) => {
    if (finished || !headingEl.isConnected) return
    const nextTop = getClampedHeadingTop(headingEl)
    if (Math.abs(window.scrollY - nextTop) > 4) {
      scrollSpyLockUntil = Date.now() + (behavior === 'smooth' ? 700 : 400)
      window.scrollTo({ top: nextTop, behavior })
    }
    setActiveOutlineLink(id)
  }

  const scheduleSettle = (delayMs: number) => {
    window.clearTimeout(settleTimer)
    settleTimer = window.setTimeout(() => {
      isInitialSmooth = false
      realign('smooth')
      if (pendingImgs.size === 0) cleanup()
    }, delayMs)
  }

  const onLayoutShift = () => {
    if (finished) return
    if (prose) {
      const nextHeight = prose.scrollHeight
      if (nextHeight === lastProseHeight) return
      lastProseHeight = nextHeight
    }
    realign(isInitialSmooth ? 'smooth' : 'instant')
    scheduleSettle(isInitialSmooth ? 700 : 350)
  }

  const onImgDone = (e: Event) => {
    const img = e.currentTarget as HTMLImageElement
    pendingImgs.delete(img)
    if (prose) lastProseHeight = prose.scrollHeight
    realign(isInitialSmooth ? 'smooth' : 'instant')
    if (pendingImgs.size === 0) scheduleSettle(isInitialSmooth ? 700 : 250)
  }

  const onUserInterrupt = (e: Event) => {
    if (e.type === 'keydown') {
      const key = (e as KeyboardEvent).key
      if (!['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(key)) return
    }
    scrollSpyLockUntil = 0
    cleanup()
  }

  const cleanup = () => {
    if (finished) return
    finished = true
    window.clearTimeout(smoothTimer)
    window.clearTimeout(settleTimer)
    window.clearTimeout(hardTimer)
    resizeObserver?.disconnect()
    pendingImgs.forEach(img => {
      img.removeEventListener('load', onImgDone)
      img.removeEventListener('error', onImgDone)
    })
    pendingImgs.clear()
    window.removeEventListener('wheel', onUserInterrupt)
    window.removeEventListener('touchstart', onUserInterrupt)
    window.removeEventListener('keydown', onUserInterrupt)
    if (activeJumpCleanup === cleanup) activeJumpCleanup = null
  }

  activeJumpCleanup = cleanup

  pendingImgs.forEach(img => {
    img.addEventListener('load', onImgDone, { once: true })
    img.addEventListener('error', onImgDone, { once: true })
  })

  if (prose && typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(onLayoutShift)
    resizeObserver.observe(prose)
  }

  window.addEventListener('wheel', onUserInterrupt, { passive: true })
  window.addEventListener('touchstart', onUserInterrupt, { passive: true })
  window.addEventListener('keydown', onUserInterrupt)

  if (isInitialSmooth) {
    smoothTimer = window.setTimeout(() => {
      isInitialSmooth = false
    }, 650)
  }
  scheduleSettle(initialBehavior === 'smooth' ? 850 : 350)
  hardTimer = window.setTimeout(cleanup, 5000)
}

function destroyActiveMindMap(): void {
  if (activeMindMap) {
    activeMindMap.destroy()
    activeMindMap = null
  }
}

function render(): void {
  cancelActiveJump()
  destroyActiveMindMap()
  lastActiveOutlineId = ''
  applyAppearance()
  app.classList.remove('pub-is-site')

  if (state.loading && !state.share && !state.site) {
    app.innerHTML = `${renderHeader('V5Notes Publish', { showSiteMenu: false, showSearch: false })}<main class="pub-center-state"><div class="pub-card"><div class="pub-state-icon" aria-hidden="true">${ICONS.book}</div><h1>正在加载…</h1><p>正在拉取已发布快照。</p></div></main>`
    bindCommonEvents()
    return
  }

  if (state.errorTitle) {
    app.innerHTML = `${renderHeader('V5Notes Publish', { showSiteMenu: false, showSearch: false })}<main class="pub-center-state"><div class="pub-card"><div class="pub-state-icon" aria-hidden="true">${ICONS.info}</div><h1>${escapeHtml(state.errorTitle)}</h1><p>${escapeHtml(state.errorBody)}</p></div></main>`
    bindCommonEvents()
    return
  }

  if (state.share) {
    if (state.share.locked) {
      app.innerHTML = `${renderHeader(state.share.title || '受保护的分享', { showSiteMenu: false, showSearch: false })}${renderPasswordGate(state.share.title || '受保护的分享')}`
      bindCommonEvents()
      bindUnlockForm('share', state.shareToken)
      return
    }
    const unlockToken = getStoredUnlockToken('share', state.shareToken)
    const content = state.share.content || ''
    const isMindMap = isMindMapEntry(state.share.title, content, true)
    const updatedText = state.share.updatedAt ? `快照更新于 ${new Date(state.share.updatedAt).toLocaleString()}` : null

    if (isMindMap) {
      const mm = renderMindMapShell(content)
      const nodeCount = mm.parsed.ok ? countMindMapNodes(mm.parsed.doc.root) : null
      app.innerHTML = `
        ${renderHeader(state.share.title, { showSiteMenu: false, showSearch: false, showBrandIcon: true, brandIconScope: 'share' })}
        <main class="pub-layout-single is-mindmap">
          <article class="pub-article-inner is-mindmap">
            ${renderMetaBar(updatedText, content, nodeCount)}
            ${mm.html}
            ${renderDisclaimerFooter(state.share)}
          </article>
        </main>
        ${renderCommonOverlays()}
      `
      if (mm.parsed.ok) {
        const shellEl = document.getElementById('pub-mindmap-shell')
        if (shellEl) {
          activeMindMap = mountMindMapViewer(shellEl, mm.parsed.doc, () => state.theme === 'dark')
        }
      }
      bindCommonEvents()
      updateScrollUI()
      return
    }

    const rendered = renderMarkdown(content, {
      assets: state.share.assets,
      unlockToken,
    })
    app.innerHTML = `
      ${renderHeader(state.share.title, { showSiteMenu: false, showSearch: true, showBrandIcon: true, brandIconScope: 'share' })}
      <main class="pub-layout-single">
        <article class="pub-article-inner">
          ${renderMetaBar(updatedText, content)}
          <div class="pub-prose" id="pub-prose">${rendered.html}</div>
          ${renderDisclaimerFooter(state.share)}
        </article>
        ${renderOutlineHtml(rendered.outline)}
      </main>
      ${renderCommonOverlays()}
    `
    enhanceProse()
    bindCommonEvents()
    updateScrollUI()
    if (window.location.hash.length > 1) {
      const initialHash = window.location.hash.slice(1)
      window.requestAnimationFrame(() => scrollToHeading(initialHash, { instant: true }))
    }
    return
  }

  if (state.site) {
    if (state.site.locked) {
      app.innerHTML = `${renderHeader(state.site.title, { showSiteMenu: false, showSearch: false })}${renderPasswordGate(state.site.title)}`
      bindCommonEvents()
      bindUnlockForm('site', state.siteSlug)
      return
    }

    app.classList.add('pub-is-site')
    const pages = state.site.pages || []
    const page = state.activePage
    const siteDesc = (state.site.description || '').trim()
    const unlockToken = getStoredUnlockToken('site', state.siteSlug)
    const content = page?.content || ''
    const isMindMap = Boolean(page && isMindMapEntry(page.relPath, content, false))
    const publishedText = page?.publishedAt ? `发布于 ${new Date(page.publishedAt).toLocaleString()}` : null

    const mm = isMindMap ? renderMindMapShell(content) : null
    const rendered = !isMindMap
      ? page
        ? renderMarkdown(content, {
            currentRelPath: page.relPath,
            assets: state.site.assets,
            publishedPages: pages,
            siteSlug: state.site.slug,
            unlockToken,
            accessKey: state.accessKey,
          })
        : { html: '<p>该站点暂未发布任何页面。</p>', outline: [] }
      : null
    const nodeCount = mm ? (mm.parsed.ok ? countMindMapNodes(mm.parsed.doc.root) : null) : undefined

    app.innerHTML = `
      ${renderHeader(state.site.title, { showSiteMenu: true, showSearch: true, description: siteDesc, showBrandLayout: true, showBrandIcon: true, brandIconScope: 'site' })}
      <div class="pub-sidebar-backdrop ${state.mobileNavOpen ? 'open' : ''}" id="pub-sidebar-backdrop"></div>
      <div class="pub-layout-site ${isMindMap ? 'is-mindmap' : ''}">
        <aside class="pub-sidebar ${state.mobileNavOpen ? 'open' : ''}" id="pub-sidebar" aria-label="已发布目录">
          <div class="pub-sidebar-identity">
            <div class="pub-sidebar-brand-row">
              <span class="pub-brand-badge" data-brand-badge aria-hidden="true">${renderBrandBadgeInner(state.site.title, state.siteBrandIcon)}</span>
              <div class="pub-sidebar-brand-info">
                <span class="pub-sidebar-brand-title" title="${escapeHtml(state.site.title)}">${escapeHtml(state.site.title)}</span>
                <span class="pub-sidebar-meta">${pages.length} 篇文档</span>
              </div>
            </div>
            ${siteDesc ? `<p class="pub-sidebar-identity-desc">${escapeHtml(siteDesc)}</p>` : ''}
          </div>
          ${siteDesc ? `<div class="pub-sidebar-callout">${escapeHtml(siteDesc)}</div>` : ''}
          <div class="pub-sidebar-nav-label">${state.style === 'swiss' ? 'INDEX / 目录' : '目录'}</div>
          <nav id="pub-site-nav" class="pub-sidebar-nav">${buildTreeHtml(pages, state.site.slug, page?.relPath || null)}</nav>
          ${siteDesc ? `<footer class="pub-sidebar-footer"><div class="pub-sidebar-footer-label">关于本站</div><p class="pub-sidebar-footer-desc">${escapeHtml(siteDesc)}</p></footer>` : ''}
        </aside>
        <main class="pub-article-wrap">
          <article class="pub-article-inner ${isMindMap ? 'is-mindmap' : ''}">
            ${renderMetaBar(publishedText, content, nodeCount)}
            ${mm ? mm.html : `<div class="pub-prose" id="pub-prose">${rendered!.html}</div>`}
            ${renderDisclaimerFooter(state.site)}
          </article>
        </main>
        ${isMindMap ? '' : renderOutlineHtml(rendered!.outline)}
      </div>
      ${renderCommonOverlays()}
    `
    if (mm) {
      if (mm.parsed.ok) {
        const shellEl = document.getElementById('pub-mindmap-shell')
        if (shellEl) {
          activeMindMap = mountMindMapViewer(shellEl, mm.parsed.doc, () => state.theme === 'dark')
        }
      }
    } else {
      enhanceProse()
    }
    bindCommonEvents()
    bindSiteEvents()
    updateScrollUI()
    if (!isMindMap) {
      if (pendingSearchJump) {
        const jump = pendingSearchJump
        pendingSearchJump = null
        window.requestAnimationFrame(() => jumpToFirstProseMatch(jump.query, jump.heading))
      } else if (window.location.hash.length > 1) {
        const initialHash = window.location.hash.slice(1)
        window.requestAnimationFrame(() => scrollToHeading(initialHash, { instant: true }))
      }
    } else {
      pendingSearchJump = null
    }
  }
}

function bindCommonEvents(): void {
  document.getElementById('pub-theme-btn')?.addEventListener('click', toggleTheme)

  // Style switcher popover
  const styleBtn = document.getElementById('pub-style-btn')
  const styleMenu = document.getElementById('pub-style-menu')
  styleBtn?.addEventListener('click', e => {
    e.stopPropagation()
    state.styleMenuOpen = !state.styleMenuOpen
    styleMenu?.classList.toggle('open', state.styleMenuOpen)
    styleBtn.setAttribute('aria-expanded', String(state.styleMenuOpen))
  })
  styleMenu?.querySelectorAll<HTMLButtonElement>('.pub-style-option[data-style-id]').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.styleId as PublishStyle | undefined
      if (id) selectStyle(id)
    })
  })
  styleMenu?.querySelectorAll<HTMLButtonElement>('.pub-layout-option[data-layout-id]').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.layoutId as BrandLayout | undefined
      if (id) selectBrandLayout(id)
    })
  })
  styleMenu?.querySelectorAll<HTMLButtonElement>('.pub-icon-grid-btn[data-icon-id]').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.iconId as BrandIcon | undefined
      if (id) selectBrandIcon(id)
    })
  })

  // Mobile sidebar drawer
  const toggleMobileMenu = (open: boolean) => {
    state.mobileNavOpen = open
    document.getElementById('pub-sidebar')?.classList.toggle('open', open)
    document.getElementById('pub-sidebar-backdrop')?.classList.toggle('open', open)
  }
  document.getElementById('pub-menu-btn')?.addEventListener('click', () => toggleMobileMenu(!state.mobileNavOpen))
  document.getElementById('pub-sidebar-backdrop')?.addEventListener('click', () => toggleMobileMenu(false))

  // Unified search box
  const searchInput = document.getElementById('pub-search-input') as HTMLInputElement | null
  const clearBtn = document.getElementById('pub-search-clear')
  searchInput?.addEventListener('input', () => {
    state.searchQuery = searchInput.value
    runSearch(state.searchQuery)
  })
  searchInput?.addEventListener('focus', () => {
    if (state.searchQuery.trim()) runSearch(state.searchQuery)
  })
  searchInput?.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      document.getElementById('pub-search-dropdown')?.classList.remove('open')
      searchInput.blur()
      return
    }
    if (state.searchResults.length === 0) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      state.searchActiveIndex = (state.searchActiveIndex + 1) % state.searchResults.length
      updateSearchActiveUI()
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      state.searchActiveIndex = (state.searchActiveIndex - 1 + state.searchResults.length) % state.searchResults.length
      updateSearchActiveUI()
    } else if (e.key === 'Enter') {
      e.preventDefault()
      activateSearchResult(state.searchActiveIndex)
    }
  })
  clearBtn?.addEventListener('click', () => {
    state.searchQuery = ''
    if (searchInput) {
      searchInput.value = ''
      searchInput.focus()
    }
    runSearch('')
  })

  // Lightbox close
  document.getElementById('pub-lightbox')?.addEventListener('click', e => {
    ;(e.currentTarget as HTMLElement).classList.remove('open')
  })

  // Outline & in-page heading anchors
  document.querySelectorAll<HTMLAnchorElement>('.pub-outline-link[data-outline-id]').forEach(link => {
    link.addEventListener('click', e => {
      const id = link.dataset.outlineId
      if (!id) return
      e.preventDefault()
      scrollToHeading(id)
    })
  })
  document.querySelectorAll<HTMLAnchorElement>('#pub-prose a[href^="#"]').forEach(link => {
    link.addEventListener('click', e => {
      const hash = link.getAttribute('href')?.slice(1)
      if (!hash) return
      e.preventDefault()
      scrollToHeading(hash)
    })
  })

  // Back to top
  document.getElementById('pub-back-top')?.addEventListener('click', () => {
    window.scrollTo({ top: 0, behavior: 'smooth' })
  })

  // Content report modal
  const reportModal = document.getElementById('pub-report-modal')
  const reportForm = document.getElementById('pub-report-form') as HTMLFormElement | null
  const reportDesc = document.getElementById('pub-report-desc') as HTMLTextAreaElement | null
  const reportMsg = document.getElementById('pub-report-msg')
  const reportSubmit = document.getElementById('pub-report-submit') as HTMLButtonElement | null
  const closeReportModal = () => reportModal?.classList.remove('open')

  document.getElementById('pub-report-open')?.addEventListener('click', () => {
    if (reportMsg) {
      reportMsg.textContent = ''
      reportMsg.className = 'pub-report-msg'
    }
    if (reportDesc) reportDesc.value = ''
    if (reportSubmit) reportSubmit.disabled = false
    reportModal?.classList.add('open')
  })
  document.getElementById('pub-report-close')?.addEventListener('click', closeReportModal)
  document.getElementById('pub-report-cancel')?.addEventListener('click', closeReportModal)
  reportModal?.addEventListener('click', e => {
    if (e.target === reportModal) closeReportModal()
  })
  reportForm?.addEventListener('submit', async e => {
    e.preventDefault()
    const checked = reportForm.querySelector<HTMLInputElement>('input[name="reasonType"]:checked')
    const reasonType = (checked?.value || 'other') as PublicReportReason
    const isSite = Boolean(state.site && !state.site.locked)
    const ownerType: 'share' | 'site' = isSite ? 'site' : 'share'
    const targetKey = isSite ? state.siteSlug : state.shareToken
    if (!targetKey) return
    if (reportSubmit) reportSubmit.disabled = true
    if (reportMsg) {
      reportMsg.textContent = ''
      reportMsg.className = 'pub-report-msg'
    }
    try {
      await submitPublicReport({
        ownerType,
        targetKey,
        pagePath: isSite ? state.activePage?.relPath : undefined,
        reasonType,
        description: reportDesc?.value.trim() || undefined,
      })
      if (reportMsg) {
        reportMsg.textContent = '举报已提交，感谢反馈，管理员将尽快核查处理。'
        reportMsg.className = 'pub-report-msg is-ok'
      }
      window.setTimeout(closeReportModal, 1400)
    } catch (err) {
      if (reportSubmit) reportSubmit.disabled = false
      if (reportMsg) {
        reportMsg.textContent = err instanceof Error ? err.message : '提交失败，请稍后重试'
        reportMsg.className = 'pub-report-msg is-err'
      }
    }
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
      else await unlockPublicSite(targetId, pwd, state.accessKey)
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
  const navEl = document.getElementById('pub-site-nav')
  if (navEl) bindSiteTreeEvents(navEl)
  const proseEl = document.getElementById('pub-prose')
  if (proseEl) bindSiteLinkClicks(proseEl)
}

function bindSiteTreeEvents(nav: HTMLElement): void {
  bindSiteLinkClicks(nav)
  nav.querySelectorAll<HTMLButtonElement>('button.pub-tree-dir[data-tree-dir]').forEach(btn => {
    btn.addEventListener('click', () => {
      const dirPath = btn.dataset.treeDir
      if (!dirPath) return
      const branch = btn.closest<HTMLElement>('.pub-tree-branch')
      const isCollapsed = branch?.classList.contains('is-collapsed') ?? state.collapsedDirs.has(dirPath)
      const nextCollapsed = !isCollapsed
      if (nextCollapsed) state.collapsedDirs.add(dirPath)
      else state.collapsedDirs.delete(dirPath)
      branch?.classList.toggle('is-collapsed', nextCollapsed)
      branch?.setAttribute('aria-expanded', String(!nextCollapsed))
      btn.setAttribute('aria-expanded', String(!nextCollapsed))
    })
  })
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

// Global listeners (bound once)
document.addEventListener('click', e => {
  const target = e.target as Node | null
  const switcher = document.getElementById('pub-style-switcher')
  if (state.styleMenuOpen && switcher && target && !switcher.contains(target)) {
    state.styleMenuOpen = false
    document.getElementById('pub-style-menu')?.classList.remove('open')
    document.getElementById('pub-style-btn')?.setAttribute('aria-expanded', 'false')
  }
  const searchWrap = document.getElementById('pub-search-wrap')
  if (searchWrap && target && !searchWrap.contains(target)) {
    document.getElementById('pub-search-dropdown')?.classList.remove('open')
  }
})

document.addEventListener('keydown', e => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    const input = document.getElementById('pub-search-input') as HTMLInputElement | null
    if (input) {
      e.preventDefault()
      input.focus()
      input.select()
      if (state.searchQuery.trim()) runSearch(state.searchQuery)
    }
  } else if (e.key === 'Escape') {
    document.getElementById('pub-lightbox')?.classList.remove('open')
    if (state.styleMenuOpen) {
      state.styleMenuOpen = false
      document.getElementById('pub-style-menu')?.classList.remove('open')
    }
  }
})

window.addEventListener('scroll', updateScrollUI, { passive: true })

window.addEventListener('popstate', () => {
  if (window.location.pathname === lastLoadedPathname) {
    const hash = window.location.hash.slice(1)
    if (hash) scrollToHeading(hash)
    return
  }
  void loadCurrentRoute()
})

void loadCurrentRoute()
