// @ts-nocheck -- Plugin 由宿主在加载时注入，源码里没有它的值。
import type { EditorMountOptions, PluginManifest } from '@v5notes/vault-plugin-api'
import { initialMindMapContent } from './serializer'
import { mountMindMapEditor } from './mountMindMap'

const MINDMAP_KIND = 'mindmap'
const MINDMAP_PROVIDER_ID = 'v5-mindmap'

/**
 * 思维导图编辑器插件（.mind）
 *
 * 通过 registerEditorProvider + docKindSpec 向宿主声明 `.mind` 文档类型，
 * 支持新建、预览/编辑复用实例、云同步、大纲定位、主题联动与多格式导出。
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

    this.addCommand({
      id: 'mindmap-shortcuts-help',
      name: '思维导图：查看常用快捷键',
      callback: () => {
        this.app.workspace.openNotice('Tab 添加子节点 · Enter 添加同级 · 双击编辑 · ⌘Z 撤销')
      },
    })
  }

  onunload() {
    // 宿主自动拆除 editorProvider 与 command；实例销毁由 EditorSession.destroy() 完成。
  }
}

export default V5MindmapPlugin
