<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { resolveVaultColor } from '../appearance/vaultColors'
import { disambiguateVaultPaths, resolveVaultBadge } from '../appearance/vaultBadge'
import type { VaultRegistryEntry } from '../vault/types'
import VaultBadge from './VaultBadge.vue'

const props = defineProps<{
  open: boolean
  entries: readonly VaultRegistryEntry[]
  activeRootPath: string | null
  missingPaths: ReadonlySet<string>
}>()

const emit = defineEmits<{
  close: []
  select: [rootPath: string]
}>()

const query = ref('')
const focusedIndex = ref(0)
const inputRef = ref<HTMLInputElement | null>(null)

const disambiguated = computed(() => disambiguateVaultPaths(props.entries))

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  const ordered = [
    ...props.entries.filter(entry => entry.pinned),
    ...props.entries.filter(entry => !entry.pinned),
  ]
  if (!q) return ordered
  return ordered.filter(
    entry =>
      entry.name.toLowerCase().includes(q) || entry.rootPath.toLowerCase().includes(q),
  )
})

watch(
  () => props.open,
  async isOpen => {
    if (!isOpen) return
    query.value = ''
    focusedIndex.value = 0
    await nextTick()
    inputRef.value?.focus()
  },
)

watch(filtered, list => {
  if (focusedIndex.value >= list.length) {
    focusedIndex.value = Math.max(0, list.length - 1)
  }
})

function onKeydown(event: KeyboardEvent) {
  const list = filtered.value
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    if (list.length) focusedIndex.value = (focusedIndex.value + 1) % list.length
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    if (list.length) focusedIndex.value = (focusedIndex.value - 1 + list.length) % list.length
  } else if (event.key === 'Enter') {
    const chosen = list[focusedIndex.value]
    if (chosen) {
      event.preventDefault()
      emit('select', chosen.rootPath)
    }
  } else if (event.key === 'Escape') {
    event.preventDefault()
    emit('close')
  }
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="modal-root cmd-switcher-root"
      role="dialog"
      aria-modal="true"
      aria-label="快速切换库"
    >
      <button type="button" class="modal-backdrop" aria-label="关闭" @click="emit('close')" />
      <div class="modal-card cmd-switcher-card">
        <div class="cmd-switcher-head">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <input
            ref="inputRef"
            v-model="query"
            type="text"
            placeholder="输入库名或路径快速切换…"
            autocomplete="off"
            @keydown="onKeydown"
          />
          <kbd>Esc</kbd>
        </div>

        <div class="cmd-switcher-list" role="listbox" aria-label="库列表">
          <button
            v-for="(entry, index) in filtered"
            :key="entry.rootPath"
            type="button"
            role="option"
            class="qp-row"
            :class="{
              active: entry.rootPath === activeRootPath,
              focused: index === focusedIndex,
            }"
            :aria-selected="entry.rootPath === activeRootPath"
            :style="{ '--row-color': resolveVaultColor(entry.rootPath).color }"
            @mouseenter="focusedIndex = index"
            @click="emit('select', entry.rootPath)"
          >
            <span class="qp-strip" aria-hidden="true" />
            <VaultBadge
              :name="entry.name"
              :color="resolveVaultColor(entry.rootPath).color"
              :badge="resolveVaultBadge(entry.rootPath)"
              size="sm"
            />
            <span class="qp-copy">
              <span class="qp-name">{{ entry.name }}</span>
              <span class="qp-path">{{ disambiguated.get(entry.rootPath) || entry.rootPath }}</span>
            </span>
            <span class="qp-meta">
              <span v-if="missingPaths.has(entry.rootPath)" class="qp-missing">失效</span>
              <span v-if="entry.rootPath === activeRootPath" class="qp-check">当前</span>
            </span>
          </button>

          <p v-if="!filtered.length" class="qp-empty">没有找到匹配的库</p>
        </div>
      </div>
    </div>
  </Teleport>
</template>
