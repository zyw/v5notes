// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildMermaidThemeConfig,
  createPluginHost,
  MERMAID_TEMPLATES,
  V5_MERMAID_ID,
} from '../index'
import { saveSafeMode } from '../safeMode'
import type { ThemeApi, VaultAdapter, WorkspaceApi } from '@v5notes/vault-plugin-api'

vi.mock('mermaid', () => ({
  default: {
    initialize: vi.fn(),
    render: vi.fn(async (_id: string, source: string) => ({
      svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200"><text>${source}</text></svg>`,
    })),
    parse: vi.fn(async () => true),
  },
}))

function stubVault(): VaultAdapter {
  return {
    async list() { return [] },
    async read() { return '' },
    async write() {},
    async delete() {},
    async rename() {},
    async exists() { return false },
  }
}

function stubWorkspace(): WorkspaceApi {
  return { openNotice: vi.fn(), getActiveFile: () => null }
}

function stubTheme(): ThemeApi {
  return {
    list: () => [{ id: 'default', name: '默认', builtin: true, source: 'builtin' }],
    getActive: () => 'default',
    setActive: vi.fn(async () => undefined),
    getCssVariables: () => ({}),
  }
}

afterEach(() => {
  document.documentElement.removeAttribute('style')
  delete document.documentElement.dataset.colorMode
  delete document.documentElement.dataset.theme
})

describe('v5-mermaid core plugin', () => {
  it('loads by default and registers mermaid block + all 4 slash templates', async () => {
    saveSafeMode(false)
    const host = createPluginHost({
      vault: stubVault(),
      workspace: stubWorkspace(),
      theme: stubTheme(),
      readCommunityPlugins: async () => ({
        schemaVersion: 1,
        enabled: [],
        versions: {},
        userEnableSeen: {},
      }),
      writeCommunityPlugins: async () => {},
      loadPluginData: async () => null,
      savePluginData: async () => {},
      listVaultPlugins: async () => [],
    })

    await host.start()
    expect(host.list().find(p => p.id === V5_MERMAID_ID)?.status).toBe('loaded')

    const mermaidBlock = host.listMarkdownBlocks().find(b => b.pluginId === V5_MERMAID_ID && b.id === 'mermaid')
    expect(mermaidBlock).toBeDefined()
    expect(mermaidBlock?.lang).toEqual(['mermaid'])

    // Verify all 4 templates (flowchart, sequence, state, er) are registered
    for (const tpl of MERMAID_TEMPLATES) {
      expect(mermaidBlock?.slash?.some(s => s.id === tpl.id && s.command === tpl.command)).toBe(true)
      const inserted: string[] = []
      mermaidBlock?.commands?.[tpl.command]?.run({
        insertText: text => {
          inserted.push(text)
          return true
        },
        replaceSelection: () => true,
        focus: () => {},
        notePath: 'demo.md',
      })
      expect(inserted[0]).toContain('```mermaid')
    }

    await host.stop()
  })

  it('builds Mermaid themeVariables from Vault CSS variables and falls back cleanly', () => {
    // Fallback when CSS vars are absent
    expect(buildMermaidThemeConfig('default')).toEqual({ theme: 'default' })
    expect(buildMermaidThemeConfig('dark')).toEqual({ theme: 'dark' })

    // Linked to Vault CSS variables
    document.documentElement.style.setProperty('--bg', '#f3efe4')
    document.documentElement.style.setProperty('--panel', '#fbf7ee')
    document.documentElement.style.setProperty('--ink', '#2a2924')
    document.documentElement.style.setProperty('--muted', '#7a7368')
    document.documentElement.style.setProperty('--line', '#d8d0c4')
    document.documentElement.style.setProperty('--accent', '#2f5b48')
    document.documentElement.style.setProperty('--surface', '#ebe4d4')

    const cfg = buildMermaidThemeConfig('default')
    expect(cfg.theme).toBe('base')
    expect(cfg.themeVariables?.background).toBe('#fbf7ee')
    expect(cfg.themeVariables?.primaryTextColor).toBe('#2a2924')
    expect(cfg.themeVariables?.primaryBorderColor).toBe('#2f5b48')
    expect(cfg.themeVariables?.darkMode).toBe(false)
  })

  it('mounts toolbar with zoom, fit, copy source/svg, and export svg/png controls', async () => {
    saveSafeMode(false)
    const host = createPluginHost({
      vault: stubVault(),
      workspace: stubWorkspace(),
      theme: stubTheme(),
      readCommunityPlugins: async () => ({
        schemaVersion: 1,
        enabled: [],
        versions: {},
        userEnableSeen: {},
      }),
      writeCommunityPlugins: async () => {},
      loadPluginData: async () => null,
      savePluginData: async () => {},
      listVaultPlugins: async () => [],
    })

    await host.start()
    const mermaidBlock = host.listMarkdownBlocks().find(b => b.pluginId === V5_MERMAID_ID && b.id === 'mermaid')!
    const container = document.createElement('div')
    const controller = new AbortController()

    const handle = await mermaidBlock.mount(container, {
      source: 'flowchart TD\n  A --> B',
      lang: 'mermaid',
      editable: true,
      theme: 'default',
      notePath: 'demo.md',
      signal: controller.signal,
      readVaultFile: async () => null,
      resolveVaultAsset: async p => p,
      openVaultFile: async () => {},
    })

    // Wait for async mermaid render microtask
    await new Promise(resolve => setTimeout(resolve, 10))

    const actions = Array.from(container.querySelectorAll('button[data-action]')).map(
      el => (el as HTMLButtonElement).dataset.action,
    )
    expect(actions).toEqual([
      'fit',
      'zoom-out',
      'zoom-in',
      'copy-source',
      'copy-svg',
      'export-svg',
      'export-png',
    ])

    const zoomLabel = container.querySelector('.v5-mermaid-zoom-label')!
    const zoomInBtn = container.querySelector<HTMLButtonElement>('button[data-action="zoom-in"]')!
    const zoomOutBtn = container.querySelector<HTMLButtonElement>('button[data-action="zoom-out"]')!
    const fitBtn = container.querySelector<HTMLButtonElement>('button[data-action="fit"]')!

    expect(zoomLabel.textContent).toBe('100%')
    zoomInBtn.click()
    expect(zoomLabel.textContent).toBe('120%')
    expect(container.querySelector('svg')?.style.width).toBe('480px')

    zoomOutBtn.click()
    expect(zoomLabel.textContent).toBe('100%')
    fitBtn.click()
    expect(container.querySelector('svg')?.style.maxWidth).toBe('100%')

    handle.destroy()
    await host.stop()
  })
})
