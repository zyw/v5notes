import { describe, expect, it, vi } from 'vitest'
import { createPluginHost, V5_MERMAID_ID } from '../index'
import { saveSafeMode } from '../safeMode'
import type { ThemeApi, VaultAdapter, WorkspaceApi } from '@v5notes/vault-plugin-api'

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

describe('v5-mermaid core plugin', () => {
  it('loads by default and registers mermaid markdown block + insert command', async () => {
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
    expect(mermaidBlock?.slash?.some(s => s.id === 'mermaid')).toBe(true)

    const inserted: string[] = []
    mermaidBlock?.commands?.['insert-mermaid']?.run({
      insertText: text => {
        inserted.push(text)
        return true
      },
      replaceSelection: () => true,
      focus: () => {},
      notePath: 'demo.md',
    })
    expect(inserted[0]).toContain('```mermaid')
    await host.stop()
  })
})
