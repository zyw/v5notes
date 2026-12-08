<script setup lang="ts">
import { computed, defineComponent, h, onBeforeUnmount, onMounted, ref, watch, type PropType, type VNode } from 'vue'
import type { MarkdownBlockContext, MarkdownBlockHandle } from '@v5notes/vault-plugin-api'
import { parseMindMapOutlineTree, type MindMapNode } from '../ai'
import { listHostMarkdownBlocks, markdownBlocksRevision } from '../extension/runtime'

const props = defineProps<{
  source: string
  theme?: string
  notePath?: string | null
  readNoteText?: (path: string) => Promise<string | null>
}>()

const hostRef = ref<HTMLDivElement | null>(null)
const usingPlugin = ref(false)
const pluginError = ref<string | null>(null)

const BRANCH_COLORS = ['#2563eb', '#059669', '#d97706', '#7c3aed', '#db2777', '#0891b2']

const effectiveSource = computed(() => {
  const trimmed = (props.source ?? '').trim()
  if (!trimmed) return ''
  if (trimmed.startsWith('{') || /^\s*height\s*=/im.test(trimmed)) {
    return trimmed
  }
  return `height=280px\n${trimmed}`
})

const fallbackTree = computed(() => parseMindMapOutlineTree(props.source ?? ''))

const FallbackBranch = defineComponent({
  name: 'FallbackMindMapBranch',
  props: {
    node: { type: Object as PropType<MindMapNode>, required: true },
    depth: { type: Number, default: 1 },
    color: { type: String, required: true },
  },
  setup(branchProps) {
    const renderBranch = (): VNode => {
      const children = branchProps.node.children ?? []
      return h(
        'li',
        {
          class: ['ai-mm-fb-item', `depth-${Math.min(branchProps.depth, 4)}`],
          style: { '--branch-color': branchProps.color },
        },
        [
          h('span', { class: 'ai-mm-fb-node' }, branchProps.node.data.text),
          children.length
            ? h(
                'ul',
                { class: 'ai-mm-fb-children' },
                children.map((child, idx) =>
                  h(FallbackBranch, {
                    key: `${branchProps.depth}-${idx}-${child.data.text}`,
                    node: child,
                    depth: branchProps.depth + 1,
                    color: branchProps.color,
                  }),
                ),
              )
            : null,
        ],
      )
    }
    return renderBranch
  },
})

let activeHandle: MarkdownBlockHandle | null = null
let activeAbort: AbortController | null = null
let activePluginKey: string | null = null
let mountSeq = 0
let unmounted = false

function buildBlockContext(signal: AbortSignal): MarkdownBlockContext {
  return {
    source: effectiveSource.value,
    lang: 'mindmap',
    editable: false,
    theme: props.theme || 'default',
    notePath: props.notePath ?? null,
    signal,
    readVaultFile: (relativePath: string) => props.readNoteText?.(relativePath) ?? Promise.resolve(null),
    resolveVaultAsset: () => Promise.resolve(''),
    openVaultFile: () => Promise.resolve(),
  }
}

function teardownHandle() {
  activeAbort?.abort()
  activeAbort = null
  if (activeHandle) {
    try {
      activeHandle.destroy()
    } catch {
      /* ignore cleanup error */
    }
    activeHandle = null
  }
  activePluginKey = null
}

async function syncMindMapPreview(forceRemount = false) {
  const seq = ++mountSeq
  const container = hostRef.value
  const src = effectiveSource.value

  if (!container || !src) {
    teardownHandle()
    usingPlugin.value = false
    return
  }

  const block = listHostMarkdownBlocks().find(b => b.lang.includes('mindmap'))
  if (!block) {
    teardownHandle()
    usingPlugin.value = false
    pluginError.value = null
    return
  }

  const pluginKey = `${block.pluginId}:${block.id}`
  if (!forceRemount && activeHandle && activePluginKey === pluginKey && activeHandle.update) {
    activeAbort?.abort()
    const controller = new AbortController()
    activeAbort = controller
    try {
      usingPlugin.value = true
      pluginError.value = null
      await activeHandle.update(buildBlockContext(controller.signal))
      return
    } catch (error) {
      if (seq !== mountSeq || unmounted) return
      pluginError.value = error instanceof Error ? error.message : String(error)
      teardownHandle()
      usingPlugin.value = false
      return
    }
  }

  teardownHandle()
  const controller = new AbortController()
  activeAbort = controller
  usingPlugin.value = true
  pluginError.value = null

  try {
    const handle = await block.mount(container, buildBlockContext(controller.signal))
    if (seq !== mountSeq || unmounted || controller.signal.aborted) {
      try {
        handle.destroy()
      } catch {
        /* ignore */
      }
      return
    }
    activeHandle = handle
    activePluginKey = pluginKey
  } catch (error) {
    if (seq !== mountSeq || unmounted) return
    pluginError.value = error instanceof Error ? error.message : String(error)
    teardownHandle()
    usingPlugin.value = false
  }
}

onMounted(() => {
  void syncMindMapPreview(true)
})

watch([effectiveSource, () => props.theme], () => {
  void syncMindMapPreview(false)
})

watch(markdownBlocksRevision, () => {
  void syncMindMapPreview(true)
})

onBeforeUnmount(() => {
  unmounted = true
  mountSeq += 1
  teardownHandle()
})
</script>

<template>
  <div class="ai-mindmap-preview" aria-label="思维导图预览">
    <div
      ref="hostRef"
      class="ai-mindmap-plugin-host"
      v-show="usingPlugin"
    />
    <div v-if="!usingPlugin && fallbackTree" class="ai-mm-fb">
      <div class="ai-mm-fb-head">
        <span class="ai-mm-fb-badge">思维导图预览</span>
        <span v-if="pluginError" class="ai-mm-fb-hint" :title="pluginError">已回退结构视图</span>
      </div>
      <div class="ai-mm-fb-body">
        <div class="ai-mm-fb-root">{{ fallbackTree.data.text }}</div>
        <ul v-if="fallbackTree.children?.length" class="ai-mm-fb-branches">
          <FallbackBranch
            v-for="(branch, idx) in fallbackTree.children"
            :key="`b-${idx}-${branch.data.text}`"
            :node="branch"
            :depth="1"
            :color="BRANCH_COLORS[idx % BRANCH_COLORS.length]"
          />
        </ul>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ai-mindmap-preview {
  margin-top: 8px;
  white-space: normal;
  word-break: normal;
}
.ai-mindmap-plugin-host {
  width: 100%;
}
.ai-mindmap-plugin-host :deep(.v5mm-embed) {
  margin: 0;
  border-radius: 7px;
}
.ai-mm-fb {
  border: 1px solid var(--line, #e5e7eb);
  border-radius: 7px;
  background: var(--bg, #f9fafb);
  overflow: hidden;
}
.ai-mm-fb-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 10px;
  border-bottom: 1px solid var(--line, #e5e7eb);
  background: color-mix(in srgb, var(--surface, #eceef1) 55%, var(--bg, #f9fafb));
  font-size: 10.5px;
  color: var(--muted, #6b7280);
}
.ai-mm-fb-badge {
  font-weight: 600;
}
.ai-mm-fb-hint {
  opacity: 0.85;
}
.ai-mm-fb-body {
  padding: 10px 12px;
  overflow-x: auto;
  max-height: 300px;
  overflow-y: auto;
}
.ai-mm-fb-root {
  display: inline-block;
  padding: 4px 10px;
  border-radius: 6px;
  background: var(--ink, #111827);
  color: var(--panel, #ffffff);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
}
.ai-mm-fb-branches {
  margin: 8px 0 0 8px;
  padding: 0 0 0 12px;
  list-style: none;
  border-left: 2px solid var(--line, #d1d5db);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.ai-mm-fb-body :deep(.ai-mm-fb-item) {
  position: relative;
  font-size: 11.5px;
  line-height: 1.45;
  color: var(--ink, #111827);
}
.ai-mm-fb-body :deep(.ai-mm-fb-item::before) {
  content: '';
  position: absolute;
  left: -12px;
  top: 9px;
  width: 9px;
  height: 2px;
  background: var(--branch-color, #2563eb);
  border-radius: 1px;
}
.ai-mm-fb-body :deep(.ai-mm-fb-item.depth-1 > .ai-mm-fb-node) {
  display: inline-block;
  padding: 1px 7px;
  border-radius: 5px;
  border: 1px solid color-mix(in srgb, var(--branch-color, #2563eb) 38%, transparent);
  background: color-mix(in srgb, var(--branch-color, #2563eb) 10%, var(--panel, #ffffff));
  font-weight: 600;
}
.ai-mm-fb-body :deep(.ai-mm-fb-children) {
  margin: 4px 0 0 8px;
  padding: 0 0 0 12px;
  list-style: none;
  border-left: 1.5px solid color-mix(in srgb, var(--branch-color, #2563eb) 45%, var(--line, #d1d5db));
  display: flex;
  flex-direction: column;
  gap: 3px;
}
</style>
