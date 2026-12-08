// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { createPluginHost, type PluginHostDeps, type VaultPluginPackage } from './PluginHost'
import type { CommunityPluginsFile } from './communityPlugins'
import { createMarkdownBlockBridge } from './core/markdownBlockBridge'

function makeHostDeps(packages: VaultPluginPackage[], enabled: string[]): PluginHostDeps {
  let community: CommunityPluginsFile = { schemaVersion: 1, enabled: [...enabled], userEnableSeen: {} }
  return {
    vault: {
      list: async () => [],
      read: async () => '',
      write: async () => {},
      delete: async () => {},
      rename: async () => {},
      exists: async () => false,
    },
    workspace: {
      openNotice: () => {},
      getActiveFile: () => null,
    },
    theme: {
      list: () => [],
      getActive: () => 'default',
      setActive: async () => {},
      getCssVariables: () => ({}),
    },
    readCommunityPlugins: async () => community,
    writeCommunityPlugins: async (next) => {
      community = next
    },
    loadPluginData: async () => null,
    savePluginData: async () => {},
    listVaultPlugins: async () => packages,
  }
}

describe('editor:extend markdown blocks', () => {
  it('registers markdown blocks for plugins with editor:extend and cleans up on disable', async () => {
    const pkg: VaultPluginPackage = {
      id: 'demo-mindmap',
      manifest: {
        id: 'demo-mindmap',
        name: 'Demo Mindmap',
        version: '1.0.0',
        permissions: ['editor:extend'],
        main: 'main.js',
      },
      mainSource: `
        class DemoMindmap extends Plugin {
          onload() {
            this.registerMarkdownBlock({
              id: 'mindmap',
              lang: 'MindMap',
              mount(container, ctx) {
                container.textContent = ctx.source
                return { destroy() { container.textContent = '' } }
              },
            })
          }
        }
        module.exports = DemoMindmap
      `,
    }

    const host = createPluginHost(makeHostDeps([pkg], ['demo-mindmap']))
    await host.start()

    const blocks = host.listMarkdownBlocks().filter((b) => b.pluginId === 'demo-mindmap')
    expect(blocks).toHaveLength(1)
    expect(blocks[0].pluginId).toBe('demo-mindmap')
    expect(blocks[0].id).toBe('mindmap')
    expect(blocks[0].lang).toEqual(['mindmap'])

    await host.setEnabled('demo-mindmap', false)
    expect(host.listMarkdownBlocks().filter((b) => b.pluginId === 'demo-mindmap')).toHaveLength(0)
  })

  it('rejects registerMarkdownBlock when editor:extend permission is missing', async () => {
    const pkg: VaultPluginPackage = {
      id: 'ungranted-ext',
      manifest: {
        id: 'ungranted-ext',
        name: 'Ungranted',
        version: '1.0.0',
        permissions: ['ui:commands'],
        main: 'main.js',
      },
      mainSource: `
        class BadPlugin extends Plugin {
          onload() {
            this.registerMarkdownBlock({
              id: 'mindmap',
              lang: 'mindmap',
              mount() { return { destroy() {} } },
            })
          }
        }
        module.exports = BadPlugin
      `,
    }

    const host = createPluginHost(makeHostDeps([pkg], ['ungranted-ext']))
    await host.start()

    expect(host.listMarkdownBlocks().filter((b) => b.pluginId === 'ungranted-ext')).toHaveLength(0)
    const info = host.list().find((item) => item.id === 'ungranted-ext')
    expect(info?.status).toBe('failed')
    expect(info?.error).toContain('editor:extend')
  })

  it('bridges HostMarkdownBlock lifecycle (render, hydrate, update, theme change, destroy)', async () => {
    const updates: string[] = []
    const destroySpy = vi.fn()

    const bridge = createMarkdownBlockBridge(
      [
        {
          pluginId: 'v5-mindmap',
          id: 'mindmap',
          lang: ['mindmap'],
          mount(container, ctx) {
            container.textContent = `${ctx.source}|${ctx.theme}|${ctx.notePath}`
            return {
              update(nextCtx) {
                updates.push(`${nextCtx.source}|${nextCtx.theme}`)
                container.textContent = `${nextCtx.source}|${nextCtx.theme}|${nextCtx.notePath}`
              },
              destroy: destroySpy,
            }
          },
        },
      ],
      {
        getTheme: () => 'paper',
        getNotePath: () => 'docs/guide.md',
        readVaultFile: async () => null,
        resolveVaultAsset: async () => '',
        openVaultFile: async () => {},
      },
    )

    expect(bridge.plugins).toHaveLength(1)
    const renderer = bridge.plugins[0].blocks![0]
    const hostEl = document.createElement('div')
    document.body.appendChild(hostEl)
    const mockNode = {
      type: 'code',
      start: 0,
      end: 25,
      lang: 'mindmap',
      children: [{ type: 'text', start: 11, end: 21, text: 'src=a.mind', children: [] }],
    } as never
    const shell = renderer.render({
      node: mockNode,
      doc: '```mindmap\nsrc=a.mind\n```',
      source: 'src=a.mind',
      lang: 'mindmap',
      editable: false,
      sourceMode: false,
      active: false,
      host: hostEl,
    })
    hostEl.appendChild(shell)

    const controller = new AbortController()
    await renderer.hydrate!({
      node: {} as never,
      doc: '',
      source: 'src=a.mind',
      lang: 'mindmap',
      editable: false,
      sourceMode: false,
      active: false,
      host: hostEl,
      element: shell,
      isCurrent: () => true,
      signal: controller.signal,
    })

    const slot = shell.querySelector<HTMLElement>('[data-void="widget"]')!
    expect(slot.textContent).toBe('src=a.mind|paper|docs/guide.md')

    bridge.notifyThemeChange('tokyo-night')
    expect(updates).toEqual(['src=a.mind|tokyo-night'])

    await renderer.update!({
      node: {} as never,
      doc: '',
      source: 'src=b.mind',
      lang: 'mindmap',
      editable: false,
      sourceMode: false,
      active: false,
      host: hostEl,
      element: shell,
      previous: slot,
      isCurrent: () => true,
      signal: controller.signal,
    })
    expect(slot.textContent).toBe('src=b.mind|paper|docs/guide.md')

    renderer.destroy!({ element: shell, lang: 'mindmap', rendererId: renderer.id })
    expect(destroySpy).toHaveBeenCalledTimes(1)
    hostEl.remove()
  })
})
