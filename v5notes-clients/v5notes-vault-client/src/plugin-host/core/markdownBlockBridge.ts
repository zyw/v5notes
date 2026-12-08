import type {
  BlockRenderContext,
  V5mdBlockRenderer,
  V5mdCommand,
  V5mdPlugin,
  V5mdSlashItem,
  V5mdToolbarItem,
} from '@v5md/view'
import type {
  MarkdownBlockCommandContext,
  MarkdownBlockContext,
  MarkdownBlockHandle,
  VaultFilePickOptions,
} from '@v5notes/vault-plugin-api'
import type { HostMarkdownBlock } from '../PluginHost'

export interface MarkdownBlockBridgeOptions {
  getTheme: () => string
  getNotePath: () => string | null
  readVaultFile: (relativePath: string) => Promise<string | null>
  resolveVaultAsset: (relativePath: string) => Promise<string>
  openVaultFile: (relativePath: string) => Promise<void>
  listVaultFiles?: (extension?: string) => Promise<string[]>
  pickVaultFile?: (options?: VaultFilePickOptions) => Promise<string | null>
  /** Optional factory (e.g. `@v5md/view`'s `createFencedWidgetShell`) to build the fenced block shell. */
  createFencedShell?: (node: BlockRenderContext['node'], spec: { blockClass: string; previewClass: string }) => { root: HTMLElement }
}

interface MountedBlockRecord {
  slot: HTMLElement
  handle: MarkdownBlockHandle
  lastCtx: MarkdownBlockContext
}

export interface MarkdownBlockBridge {
  plugins: V5mdPlugin[]
  notifyThemeChange(theme: string): void
  destroyAll(): void
}

function findWidgetSlot(element: HTMLElement): HTMLElement | null {
  return element.querySelector<HTMLElement>('[data-void="widget"]')
}

/**
 * Adapts host-registered `MarkdownBlockSpec` extensions (`editor:extend`) into
 * `@v5md/view` plugins so third-party plugins never couple to `@v5md` internals.
 */
export function createMarkdownBlockBridge(
  blocks: readonly HostMarkdownBlock[],
  options: MarkdownBlockBridgeOptions,
): MarkdownBlockBridge {
  const mounted = new Map<HTMLElement, MountedBlockRecord>()

  function buildContext(
    source: string,
    lang: string,
    editable: boolean,
    signal: AbortSignal,
    themeOverride?: string,
  ): MarkdownBlockContext {
    return {
      source,
      lang,
      editable,
      theme: themeOverride ?? options.getTheme(),
      notePath: options.getNotePath(),
      signal,
      readVaultFile: options.readVaultFile,
      resolveVaultAsset: options.resolveVaultAsset,
      openVaultFile: options.openVaultFile,
    }
  }

  function destroySlot(slot: HTMLElement | null): void {
    if (!slot) return
    const record = mounted.get(slot)
    if (!record) return
    mounted.delete(slot)
    try {
      record.handle.destroy()
    } catch (error) {
      console.error('[v5md] markdown block destroy failed', error)
    }
  }

  const plugins: V5mdPlugin[] = blocks.map((block) => {
    const rendererId = `${block.pluginId}:${block.id}`
    const renderer: V5mdBlockRenderer = {
      id: rendererId,
      lang: [...block.lang],
      render(ctx) {
        if (options.createFencedShell) {
          const { root } = options.createFencedShell(ctx.node, {
            blockClass: `v5-md-block v5-md-block-${block.id}`,
            previewClass: `v5-widget-preview v5-md-block-preview-${block.id}`,
          })
          return root
        }
        const shell = document.createElement('div')
        shell.className = `v5-md-block v5-md-block-${block.id}`
        const slot = document.createElement('div')
        slot.className = `v5-widget-preview v5-md-block-preview-${block.id}`
        slot.setAttribute('data-void', 'widget')
        shell.appendChild(slot)
        return shell
      },
      async hydrate(ctx) {
        const slot = findWidgetSlot(ctx.element)
        if (!slot || !ctx.isCurrent() || ctx.signal.aborted) return
        destroySlot(slot)
        const blockCtx = buildContext(ctx.source, ctx.lang, ctx.editable, ctx.signal)
        const handle = await block.mount(slot, blockCtx)
        if (!ctx.isCurrent() || ctx.signal.aborted || !slot.isConnected) {
          try {
            handle.destroy()
          } catch {
            /* ignore cleanup error on superseded render */
          }
          return
        }
        mounted.set(slot, { slot, handle, lastCtx: blockCtx })
      },
      async update(ctx) {
        const slot = ctx.previous
        if (!slot || !ctx.isCurrent() || ctx.signal.aborted) return
        const blockCtx = buildContext(ctx.source, ctx.lang, ctx.editable, ctx.signal)
        const existing = mounted.get(slot)
        if (existing?.handle.update) {
          existing.lastCtx = blockCtx
          await existing.handle.update(blockCtx)
          return
        }
        destroySlot(slot)
        const handle = await block.mount(slot, blockCtx)
        if (!ctx.isCurrent() || ctx.signal.aborted || !slot.isConnected) {
          try {
            handle.destroy()
          } catch {
            /* ignore cleanup error on superseded render */
          }
          return
        }
        mounted.set(slot, { slot, handle, lastCtx: blockCtx })
      },
      destroy(ctx) {
        destroySlot(findWidgetSlot(ctx.element))
      },
    }

    const commands: Record<string, V5mdCommand> = {}
    for (const [cmdId, cmd] of Object.entries(block.commands ?? {})) {
      commands[cmdId] = {
        isEnabled: (state) => state.editable && !state.sourceMode,
        run: (v5Ctx, ...args) => {
          const cmdCtx: MarkdownBlockCommandContext = {
            insertText: (text) => v5Ctx.insertText(text),
            replaceSelection: (text) => v5Ctx.replaceSelection(text),
            focus: () => v5Ctx.focus(),
            notePath: options.getNotePath(),
            listVaultFiles: options.listVaultFiles,
            pickVaultFile: options.pickVaultFile,
          }
          return cmd.run(cmdCtx, ...args)
        },
      }
    }

    const toolbar: V5mdToolbarItem[] | undefined = block.toolbar?.map((item) => ({
      id: item.id,
      command: item.command,
      label: item.label,
      icon: item.icon,
      group: item.group ?? 'insert',
      order: item.order,
      type: 'action',
    }))

    const slash: V5mdSlashItem[] | undefined = block.slash?.map((item) => ({
      id: item.id,
      title: item.title,
      command: item.command,
      keywords: item.keywords,
      order: item.order,
    }))

    return {
      name: `vault-block:${rendererId}`,
      blocks: [renderer],
      ...(Object.keys(commands).length ? { commands } : {}),
      ...(toolbar?.length ? { toolbar } : {}),
      ...(slash?.length ? { slash } : {}),
    }
  })

  return {
    plugins,
    notifyThemeChange(theme: string) {
      for (const record of mounted.values()) {
        if (!record.slot.isConnected) continue
        const nextCtx: MarkdownBlockContext = {
          ...record.lastCtx,
          theme,
        }
        record.lastCtx = nextCtx
        try {
          void Promise.resolve(record.handle.update?.(nextCtx)).catch((error) => {
            console.error('[v5md] markdown block theme update failed', error)
          })
        } catch (error) {
          console.error('[v5md] markdown block theme update failed', error)
        }
      }
    },
    destroyAll() {
      for (const slot of [...mounted.keys()]) {
        destroySlot(slot)
      }
    },
  }
}
