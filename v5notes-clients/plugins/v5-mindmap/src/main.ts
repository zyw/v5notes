// @ts-nocheck -- Plugin 由宿主在加载时注入，源码里没有它的值。
import type {
  EditorMountOptions,
  MarkdownBlockCommandContext,
  MarkdownBlockContext,
  PluginManifest,
} from '@v5notes/vault-plugin-api'
import { initialMindMapContent } from './serializer'
import { mountMindMapEditor } from './mountMindMap'
import { mountEmbeddedMindMap } from './embedMindMap'

const MINDMAP_KIND = 'mindmap'
const MINDMAP_PROVIDER_ID = 'v5-mindmap'

const MINDMAP_TOOLBAR_ICON =
  '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="5" cy="12" r="2.2"/><circle cx="19" cy="6" r="2"/><circle cx="19" cy="12" r="2"/><circle cx="19" cy="18" r="2"/><path d="M7.2 12h4.2c1.6 0 2-6 5.6-6M7.2 12h9.8M7.2 12h4.2c1.6 0 2 6 5.6 6"/></svg>'

const INLINE_MINDMAP_TEMPLATE = [
  '```mindmap',
  '# 中心主题',
  '## 分支主题 1',
  '### 子主题 1.1',
  '### 子主题 1.2',
  '## 分支主题 2',
  '### 子主题 2.1',
  '```',
].join('\n')

function formatMindRefBlock(path: string): string {
  const needsQuotes = /\s/.test(path)
  const srcValue = needsQuotes ? `"${path}"` : path
  return ['```mindmap', `src=${srcValue}`, '```'].join('\n')
}

/**
 * 思维导图编辑器插件（.mind）
 *
 * - 通过 registerEditorProvider + docKindSpec 向宿主声明 `.mind` 原生文档类型；
 * - 通过 registerMarkdownBlock 向 Markdown 编辑器提供 ` ```mindmap ` 嵌入渲染能力，
 *   同时支持引用同库 `.mind` 文件与内联 Markdown 标题树导图。
 */
class V5MindmapPlugin extends Plugin {
  manifest: PluginManifest

  async onload() {
    this.registerEditorProvider({
      id: MINDMAP_PROVIDER_ID,
      name: '思维导图',
      docKind: MINDMAP_KIND,
      docKindSpec: {
        id: MINDMAP_KIND,
        label: '思维导图',
        newLabel: '新建思维导图',
        extension: '.mind',
        initialContent: initialMindMapContent(),
      },
      mount: (container: HTMLElement, options: EditorMountOptions) => {
        return mountMindMapEditor(this.app, container, options)
      },
    })

    this.registerMarkdownBlock({
      id: 'mindmap',
      lang: 'mindmap',
      toolbar: [
        {
          id: 'mindmap.pick',
          command: 'mindmap.pick',
          label: '插入思维导图',
          icon: MINDMAP_TOOLBAR_ICON,
          group: 'insert',
          order: 65,
        },
      ],
      slash: [
        {
          id: 'mindmap.pick',
          title: '引用思维导图（.mind）',
          command: 'mindmap.pick',
          keywords: ['mindmap', 'mind', '导图', '思维导图', '引用'],
          order: 60,
        },
        {
          id: 'mindmap.inline',
          title: '内联思维导图（Markdown 树）',
          command: 'mindmap.inline',
          keywords: ['mindmap', 'inline', '导图', '思维导图', '内联'],
          order: 61,
        },
      ],
      commands: {
        'mindmap.pick': {
          run: async (ctx: MarkdownBlockCommandContext) => {
            if (!ctx.pickVaultFile) {
              ctx.insertText(`\n${INLINE_MINDMAP_TEMPLATE}\n`)
              ctx.focus()
              return true
            }
            const picked = await ctx.pickVaultFile({
              extension: '.mind',
              title: '选择库内思维导图',
              emptyMessage: '当前库中还没有 .mind 思维导图文件，可先在左侧新建思维导图',
            })
            if (!picked) return false
            ctx.insertText(`\n${formatMindRefBlock(picked)}\n`)
            ctx.focus()
            return true
          },
        },
        'mindmap.inline': {
          run: (ctx: MarkdownBlockCommandContext) => {
            ctx.insertText(`\n${INLINE_MINDMAP_TEMPLATE}\n`)
            ctx.focus()
            return true
          },
        },
      },
      mount: (container: HTMLElement, ctx: MarkdownBlockContext) => {
        return mountEmbeddedMindMap(this.app, container, ctx)
      },
    })

    this.addCommand({
      id: 'mindmap-shortcuts-help',
      name: '思维导图：查看常用快捷键',
      callback: () => {
        this.app.workspace.openNotice('Tab 添加子节点 · Enter 添加同级 · 双击编辑 · ⌘Z 撤销')
      },
    })
  }

  onunload() {
    // 宿主自动拆除 editorProvider、markdownBlock 与 command；实例销毁由会话 destroy() 完成。
  }
}

export default V5MindmapPlugin
