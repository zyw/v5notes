<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import type { McpClientId, McpClientSpec } from '../mcp'

const props = defineProps<{
  modelValue: McpClientId
  options: readonly McpClientSpec[]
  mode: 'http' | 'stdio'
  ariaLabel?: string
}>()

const emit = defineEmits<{
  'update:modelValue': [value: McpClientId]
}>()

const open = ref(false)
const triggerRef = ref<HTMLButtonElement | null>(null)
const menuRef = ref<HTMLDivElement | null>(null)
const activeIndex = ref(0)
const menuStyle = ref<Record<string, string>>({})
const openUpward = ref(false)

const selectedOption = computed(
  () => props.options.find(item => item.id === props.modelValue) ?? props.options[0],
)

function kindLabel(spec: McpClientSpec): string {
  const kind = props.mode === 'http' ? spec.httpKind : spec.stdioKind
  return kind.toUpperCase()
}

function kindTone(spec: McpClientSpec): string {
  return props.mode === 'http' ? spec.httpKind : spec.stdioKind
}

function updateMenuPosition() {
  const trigger = triggerRef.value
  if (!trigger) return
  const rect = trigger.getBoundingClientRect()
  const maxMenuHeight = 280
  const gap = 6
  const spaceBelow = window.innerHeight - rect.bottom - gap - 12
  const spaceAbove = rect.top - gap - 12
  const flipUp = spaceBelow < 180 && spaceAbove > spaceBelow

  openUpward.value = flipUp
  const availableHeight = Math.max(120, Math.min(maxMenuHeight, flipUp ? spaceAbove : spaceBelow))

  if (flipUp) {
    menuStyle.value = {
      left: `${rect.left}px`,
      width: `${rect.width}px`,
      bottom: `${window.innerHeight - rect.top + gap}px`,
      maxHeight: `${availableHeight}px`,
    }
  } else {
    menuStyle.value = {
      left: `${rect.left}px`,
      width: `${rect.width}px`,
      top: `${rect.bottom + gap}px`,
      maxHeight: `${availableHeight}px`,
    }
  }
}

function scrollActiveIntoView() {
  const menu = menuRef.value
  if (!menu) return
  const el = menu.querySelector<HTMLElement>(`[data-option-index="${activeIndex.value}"]`)
  el?.scrollIntoView({ block: 'nearest' })
}

async function openMenu() {
  if (open.value) return
  const idx = props.options.findIndex(item => item.id === props.modelValue)
  activeIndex.value = idx >= 0 ? idx : 0
  updateMenuPosition()
  open.value = true
  await nextTick()
  updateMenuPosition()
  scrollActiveIntoView()
}

function closeMenu(restoreFocus = false) {
  if (!open.value) return
  open.value = false
  if (restoreFocus) {
    triggerRef.value?.focus()
  }
}

function toggleMenu() {
  if (open.value) closeMenu()
  else void openMenu()
}

function selectOption(id: McpClientId) {
  emit('update:modelValue', id)
  closeMenu(true)
}

function onTriggerKeydown(event: KeyboardEvent) {
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    if (!open.value) {
      void openMenu()
      return
    }
    const delta = event.key === 'ArrowDown' ? 1 : -1
    activeIndex.value = (activeIndex.value + delta + props.options.length) % props.options.length
    scrollActiveIntoView()
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    if (!open.value) {
      void openMenu()
    } else {
      const item = props.options[activeIndex.value]
      if (item) selectOption(item.id)
    }
  } else if (event.key === 'Escape') {
    if (open.value) {
      event.preventDefault()
      closeMenu(true)
    }
  } else if (event.key === 'Home' && open.value) {
    event.preventDefault()
    activeIndex.value = 0
    scrollActiveIntoView()
  } else if (event.key === 'End' && open.value) {
    event.preventDefault()
    activeIndex.value = Math.max(0, props.options.length - 1)
    scrollActiveIntoView()
  }
}

function onWindowPointerDown(event: PointerEvent) {
  if (!open.value) return
  const target = event.target as Node | null
  if (triggerRef.value?.contains(target) || menuRef.value?.contains(target)) return
  closeMenu()
}

function onWindowScroll(event: Event) {
  if (!open.value) return
  const target = event.target as Node | null
  if (target && menuRef.value?.contains(target)) return
  updateMenuPosition()
}

function onWindowResize() {
  if (!open.value) return
  updateMenuPosition()
}

watch(open, isOpen => {
  if (isOpen) {
    window.addEventListener('pointerdown', onWindowPointerDown, true)
    window.addEventListener('scroll', onWindowScroll, true)
    window.addEventListener('resize', onWindowResize)
  } else {
    window.removeEventListener('pointerdown', onWindowPointerDown, true)
    window.removeEventListener('scroll', onWindowScroll, true)
    window.removeEventListener('resize', onWindowResize)
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', onWindowPointerDown, true)
  window.removeEventListener('scroll', onWindowScroll, true)
  window.removeEventListener('resize', onWindowResize)
})
</script>

<template>
  <div class="mcp-dropdown">
    <button
      ref="triggerRef"
      type="button"
      class="mcp-dropdown-trigger"
      :class="{ 'is-open': open }"
      role="combobox"
      :aria-expanded="open"
      aria-haspopup="listbox"
      :aria-label="ariaLabel || '选择客户端'"
      @click="toggleMenu"
      @keydown="onTriggerKeydown"
    >
      <span class="mcp-dropdown-value">
        <span class="mcp-dropdown-dot" :class="`is-${kindTone(selectedOption)}`" aria-hidden="true" />
        <span class="mcp-dropdown-label">{{ selectedOption.label }}</span>
      </span>
      <span class="mcp-dropdown-right">
        <span class="mcp-kind-badge" :class="`is-${kindTone(selectedOption)}`">
          {{ kindLabel(selectedOption) }}
        </span>
        <svg class="mcp-dropdown-chevron" :class="{ open }" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M4.2 6.2 8 10l3.8-3.8" />
        </svg>
      </span>
    </button>

    <Teleport to="body">
      <Transition name="mcp-pop">
        <div
          v-if="open"
          ref="menuRef"
          class="mcp-dropdown-menu"
          :class="{ 'is-upward': openUpward }"
          :style="menuStyle"
          role="listbox"
          :aria-label="ariaLabel || '选择客户端'"
        >
          <button
            v-for="(item, idx) in options"
            :key="item.id"
            :data-option-index="idx"
            type="button"
            class="mcp-dropdown-option"
            :class="{
              'is-selected': item.id === modelValue,
              'is-active': idx === activeIndex,
            }"
            role="option"
            :aria-selected="item.id === modelValue"
            @mouseenter="activeIndex = idx"
            @click="selectOption(item.id)"
          >
            <span class="mcp-option-label">{{ item.label }}</span>
            <span class="mcp-option-meta">
              <span class="mcp-kind-badge" :class="`is-${kindTone(item)}`">
                {{ kindLabel(item) }}
              </span>
              <svg
                v-if="item.id === modelValue"
                class="mcp-option-check"
                viewBox="0 0 16 16"
                aria-hidden="true"
              >
                <path d="m3.4 8.3 3 3 6.2-6.6" />
              </svg>
              <span v-else class="mcp-option-check-spacer" aria-hidden="true" />
            </span>
          </button>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style scoped>
.mcp-dropdown {
  position: relative;
  width: 100%;
}

.mcp-dropdown-trigger {
  width: 100%;
  height: 36px;
  padding: 0 11px 0 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  border: 1px solid color-mix(in srgb, var(--line, #d1d5db) 94%, transparent);
  border-radius: 9px;
  background: var(--bg, #f9fafb);
  color: var(--ink, #111827);
  font-family: var(--font-ui, inherit);
  font-size: 13px;
  text-align: left;
  cursor: pointer;
  box-shadow: inset 0 1px 2px color-mix(in srgb, #000 3%, transparent);
  transition:
    border-color 0.14s ease,
    background 0.14s ease,
    box-shadow 0.14s ease;
}

.mcp-dropdown-trigger:hover {
  border-color: color-mix(in srgb, var(--accent, #2f5b48) 42%, var(--line, #d1d5db));
  background: color-mix(in srgb, var(--panel, #fff) 72%, var(--bg, #f9fafb));
}

.mcp-dropdown-trigger.is-open,
.mcp-dropdown-trigger:focus-visible {
  outline: none;
  border-color: color-mix(in srgb, var(--accent, #2f5b48) 65%, var(--line, #d1d5db));
  background: var(--panel, #fff);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent, #2f5b48) 14%, transparent);
}

.mcp-dropdown-value {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.mcp-dropdown-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex: none;
  background: var(--accent, #2f5b48);
  opacity: 0.85;
}

.mcp-dropdown-dot.is-json {
  background: color-mix(in srgb, var(--accent, #2f5b48) 72%, var(--muted, #6b7280));
}

.mcp-dropdown-dot.is-toml {
  background: #b8732a;
}

.mcp-dropdown-label {
  font-weight: 550;
  color: var(--ink, #111827);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mcp-dropdown-right {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex: none;
}

.mcp-kind-badge {
  display: inline-flex;
  align-items: center;
  height: 19px;
  padding: 0 6px;
  border-radius: 5px;
  font-family: var(--font-mono, ui-monospace, Menlo, monospace);
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.03em;
  background: color-mix(in srgb, var(--surface, #ebe4d4) 85%, var(--panel, #fff));
  color: var(--muted, #6b7280);
  border: 1px solid color-mix(in srgb, var(--line, #d8d0c4) 75%, transparent);
}

.mcp-kind-badge.is-cli {
  background: color-mix(in srgb, var(--accent, #2f5b48) 11%, var(--panel, #fff));
  border-color: color-mix(in srgb, var(--accent, #2f5b48) 26%, transparent);
  color: var(--accent, #2f5b48);
}

.mcp-kind-badge.is-toml {
  background: color-mix(in srgb, #b8732a 11%, var(--panel, #fff));
  border-color: color-mix(in srgb, #b8732a 26%, transparent);
  color: #9a5d1c;
}

:root[data-color-mode='dark'] .mcp-kind-badge.is-toml {
  color: #e4a862;
}

.mcp-dropdown-chevron {
  width: 14px;
  height: 14px;
  flex: none;
  fill: none;
  stroke: var(--muted, #6b7280);
  stroke-width: 1.75;
  stroke-linecap: round;
  stroke-linejoin: round;
  transition: transform 0.16s ease, stroke 0.14s ease;
}

.mcp-dropdown-trigger:hover .mcp-dropdown-chevron,
.mcp-dropdown-trigger.is-open .mcp-dropdown-chevron {
  stroke: var(--accent, #2f5b48);
}

.mcp-dropdown-chevron.open {
  transform: rotate(180deg);
}
</style>

<style>
.mcp-dropdown-menu {
  position: fixed;
  z-index: 1400;
  overflow-y: auto;
  padding: 5px;
  border: 1px solid color-mix(in srgb, var(--line, #d8d0c4) 95%, transparent);
  border-radius: 10px;
  background: var(--panel, #fbf7ee);
  box-shadow:
    0 12px 32px rgba(24, 34, 28, 0.14),
    0 2px 6px rgba(24, 34, 28, 0.06);
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-family: var(--font-ui, inherit);
}

:root[data-color-mode='dark'] .mcp-dropdown-menu {
  box-shadow:
    0 16px 40px rgba(0, 0, 0, 0.45),
    0 2px 8px rgba(0, 0, 0, 0.25);
}

.mcp-dropdown-option {
  width: 100%;
  min-height: 33px;
  padding: 0 9px 0 10px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--ink, #2a2924);
  font-family: inherit;
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
  transition: background 0.1s ease, color 0.1s ease;
}

.mcp-dropdown-option.is-active {
  background: color-mix(in srgb, var(--ink, #2a2924) 6%, transparent);
}

.mcp-dropdown-option.is-selected {
  background: color-mix(in srgb, var(--accent, #2f5b48) 12%, transparent);
  color: var(--accent, #2f5b48);
  font-weight: 600;
}

.mcp-dropdown-option.is-selected.is-active {
  background: color-mix(in srgb, var(--accent, #2f5b48) 16%, transparent);
}

.mcp-option-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mcp-option-meta {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex: none;
}

.mcp-dropdown-menu .mcp-kind-badge {
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 5px;
  border-radius: 4px;
  font-family: var(--font-mono, ui-monospace, Menlo, monospace);
  font-size: 9.5px;
  font-weight: 600;
  letter-spacing: 0.03em;
  background: color-mix(in srgb, var(--surface, #ebe4d4) 85%, var(--panel, #fff));
  color: var(--muted, #6b7280);
  border: 1px solid color-mix(in srgb, var(--line, #d8d0c4) 75%, transparent);
}

.mcp-dropdown-menu .mcp-kind-badge.is-cli {
  background: color-mix(in srgb, var(--accent, #2f5b48) 11%, var(--panel, #fff));
  border-color: color-mix(in srgb, var(--accent, #2f5b48) 26%, transparent);
  color: var(--accent, #2f5b48);
}

.mcp-dropdown-menu .mcp-kind-badge.is-toml {
  background: color-mix(in srgb, #b8732a 11%, var(--panel, #fff));
  border-color: color-mix(in srgb, #b8732a 26%, transparent);
  color: #9a5d1c;
}

:root[data-color-mode='dark'] .mcp-dropdown-menu .mcp-kind-badge.is-toml {
  color: #e4a862;
}

.mcp-option-check {
  width: 14px;
  height: 14px;
  flex: none;
  fill: none;
  stroke: var(--accent, #2f5b48);
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.mcp-option-check-spacer {
  width: 14px;
  height: 14px;
  flex: none;
}

.mcp-pop-enter-active,
.mcp-pop-leave-active {
  transition: opacity 0.12s ease, transform 0.12s ease;
}

.mcp-pop-enter-from,
.mcp-pop-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

.mcp-pop-enter-from.is-upward,
.mcp-pop-leave-to.is-upward {
  transform: translateY(4px);
}
</style>
