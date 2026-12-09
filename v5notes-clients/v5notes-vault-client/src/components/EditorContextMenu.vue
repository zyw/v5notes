<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

export type EditorContextMenuAction =
  | 'send-to-ai'
  | 'ai-rewrite'
  | 'ai-expand'
  | 'copy'
  | 'cut'

const props = defineProps<{
  open: boolean
  x: number
  y: number
  editable: boolean
}>()

const emit = defineEmits<{
  action: [action: EditorContextMenuAction]
  close: []
}>()

const menuRef = ref<HTMLDivElement | null>(null)
const menuStyle = ref<Record<string, string>>({})

function updatePosition() {
  const margin = 8
  const el = menuRef.value
  const width = el?.offsetWidth || 196
  const height = el?.offsetHeight || 200
  const maxLeft = Math.max(margin, window.innerWidth - width - margin)
  const maxTop = Math.max(margin, window.innerHeight - height - margin)
  const left = Math.min(Math.max(margin, props.x), maxLeft)
  const top = Math.min(Math.max(margin, props.y), maxTop)
  menuStyle.value = {
    left: `${Math.round(left)}px`,
    top: `${Math.round(top)}px`,
  }
}

watch(
  () => [props.open, props.x, props.y] as const,
  async ([isOpen]) => {
    if (!isOpen) return
    updatePosition()
    await nextTick()
    updatePosition()
  },
  { immediate: true },
)

function onDocumentPointerDown(event: PointerEvent) {
  if (!props.open) return
  const target = event.target as Node | null
  if (target && menuRef.value?.contains(target)) return
  emit('close')
}

function onWindowKeydown(event: KeyboardEvent) {
  if (!props.open) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    emit('close')
  }
}

function onViewportChange() {
  if (props.open) emit('close')
}

function trigger(action: EditorContextMenuAction) {
  emit('action', action)
  emit('close')
}

onMounted(() => {
  document.addEventListener('pointerdown', onDocumentPointerDown, true)
  window.addEventListener('keydown', onWindowKeydown, true)
  window.addEventListener('resize', onViewportChange)
  window.addEventListener('scroll', onViewportChange, true)
})

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocumentPointerDown, true)
  window.removeEventListener('keydown', onWindowKeydown, true)
  window.removeEventListener('resize', onViewportChange)
  window.removeEventListener('scroll', onViewportChange, true)
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      ref="menuRef"
      class="editor-ctx-menu"
      :style="menuStyle"
      role="menu"
      aria-label="编辑器选区菜单"
      @contextmenu.prevent
    >
      <button
        type="button"
        role="menuitem"
        class="editor-ctx-item"
        @mousedown.prevent
        @click="trigger('send-to-ai')"
      >
        <svg class="editor-ctx-icon is-accent" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 3 14.1 8.9 20 11l-5.9 2.1L12 19l-2.1-5.9L4 11l5.9-2.1Z" />
          <path d="M19 3v3M17.5 4.5h3" />
        </svg>
        <span class="editor-ctx-label">发送到 AI 助手</span>
      </button>

      <button
        type="button"
        role="menuitem"
        class="editor-ctx-item"
        @mousedown.prevent
        @click="trigger('ai-rewrite')"
      >
        <svg class="editor-ctx-icon is-accent" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 20h9" />
          <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />
        </svg>
        <span class="editor-ctx-label">AI 改写</span>
      </button>

      <button
        type="button"
        role="menuitem"
        class="editor-ctx-item"
        @mousedown.prevent
        @click="trigger('ai-expand')"
      >
        <svg class="editor-ctx-icon is-accent" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 6h16M4 12h11M4 18h14" />
          <path d="M19 10v6M16 13h6" />
        </svg>
        <span class="editor-ctx-label">AI 扩写</span>
      </button>

      <div class="editor-ctx-sep" role="separator" />

      <button
        type="button"
        role="menuitem"
        class="editor-ctx-item"
        @mousedown.prevent
        @click="trigger('copy')"
      >
        <svg class="editor-ctx-icon" viewBox="0 0 24 24" aria-hidden="true">
          <rect x="9" y="9" width="11" height="11" rx="2" />
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
        </svg>
        <span class="editor-ctx-label">复制</span>
      </button>

      <button
        v-if="editable"
        type="button"
        role="menuitem"
        class="editor-ctx-item"
        @mousedown.prevent
        @click="trigger('cut')"
      >
        <svg class="editor-ctx-icon" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="6" cy="6" r="2.5" />
          <circle cx="6" cy="18" r="2.5" />
          <path d="M20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12" />
        </svg>
        <span class="editor-ctx-label">剪切</span>
      </button>
    </div>
  </Teleport>
</template>

<style>
.editor-ctx-menu {
  position: fixed;
  z-index: 1300;
  min-width: 184px;
  max-width: 240px;
  padding: 5px;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 2px;
  background: var(--panel, #ffffff);
  color: var(--ink, #111827);
  border: 1px solid color-mix(in srgb, var(--line, #e5e7eb) 88%, transparent);
  border-radius: 11px;
  box-shadow:
    0 12px 32px rgba(0, 0, 0, 0.14),
    0 2px 8px rgba(0, 0, 0, 0.06);
}

.editor-ctx-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--ink, #1f2937);
  padding: 7px 10px;
  font-family: var(--font-ui, inherit);
  font-size: 12.5px;
  font-weight: 450;
  line-height: 1.3;
  text-align: left;
  cursor: pointer;
  transition: background 0.1s ease, color 0.1s ease;
}

.editor-ctx-item:hover {
  background: var(--surface, #f0f2f5);
  color: var(--ink, #111827);
}

.editor-ctx-icon {
  width: 14.5px;
  height: 14.5px;
  flex-shrink: 0;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.75;
  stroke-linecap: round;
  stroke-linejoin: round;
  opacity: 0.78;
}

.editor-ctx-icon.is-accent {
  color: var(--accent, #2f5b48);
  opacity: 0.95;
}

.editor-ctx-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.editor-ctx-sep {
  height: 1px;
  margin: 3px 6px;
  background: var(--line, #e5e7eb);
}
</style>
