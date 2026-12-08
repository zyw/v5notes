<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'

const props = defineProps<{
  open: boolean
  title: string
  files: string[]
  emptyMessage?: string
}>()

const emit = defineEmits<{
  cancel: []
  select: [path: string]
}>()

const query = ref('')
const activeIndex = ref(0)
const inputRef = ref<HTMLInputElement | null>(null)

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return props.files
  return props.files.filter((item) => item.toLowerCase().includes(q))
})

watch(filtered, (list) => {
  if (activeIndex.value >= list.length) activeIndex.value = Math.max(0, list.length - 1)
})

watch(
  () => props.open,
  async (open) => {
    if (!open) return
    query.value = ''
    activeIndex.value = 0
    await nextTick()
    inputRef.value?.focus()
  },
)

function fileNameOf(path: string): string {
  const leaf = path.split('/').pop() ?? path
  return leaf.replace(/\.[^.]+$/, '')
}

function dirOf(path: string): string {
  const idx = path.lastIndexOf('/')
  return idx >= 0 ? path.slice(0, idx) : '库根目录'
}

function choose(path: string) {
  emit('select', path)
}

function onKeydown(event: KeyboardEvent) {
  if (!props.open) return
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('cancel')
    return
  }
  const list = filtered.value
  if (!list.length) return
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    activeIndex.value = (activeIndex.value + 1) % list.length
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    activeIndex.value = (activeIndex.value - 1 + list.length) % list.length
  } else if (event.key === 'Enter') {
    event.preventDefault()
    const target = list[activeIndex.value]
    if (target) choose(target)
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onUnmounted(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div
    v-if="open"
    class="modal-root"
    role="dialog"
    aria-modal="true"
    aria-labelledby="vault-file-picker-title"
  >
    <button type="button" class="modal-backdrop" aria-label="关闭" @click="emit('cancel')" />
    <div class="modal-card vfp-card">
      <h2 id="vault-file-picker-title">{{ title }}</h2>
      <label class="field vfp-search">
        <input
          ref="inputRef"
          v-model="query"
          type="search"
          placeholder="筛选文件名或路径…"
          autocomplete="off"
        />
      </label>
      <div class="vfp-list" role="listbox" :aria-label="title">
        <button
          v-for="(file, idx) in filtered"
          :key="file"
          type="button"
          role="option"
          class="vfp-row"
          :class="{ active: idx === activeIndex }"
          :aria-selected="idx === activeIndex"
          @mouseenter="activeIndex = idx"
          @click="choose(file)"
        >
          <span class="vfp-name">{{ fileNameOf(file) }}</span>
          <span class="vfp-path">{{ dirOf(file) }}</span>
        </button>
        <p v-if="!filtered.length" class="vfp-empty">
          {{ files.length ? '没有匹配的文件' : (emptyMessage || '当前库中还没有可引用的文件') }}
        </p>
      </div>
      <div class="modal-actions">
        <button type="button" class="ghost action-btn" @click="emit('cancel')">取消</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.vfp-card {
  width: min(460px, calc(100vw - 32px));
}

.vfp-search {
  margin-top: 8px;
}

.vfp-list {
  margin-top: 10px;
  max-height: 280px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 4px;
  background: var(--bg);
}

.vfp-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  padding: 8px 10px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--ink);
  text-align: left;
  cursor: pointer;
}

.vfp-row:hover,
.vfp-row.active {
  background: color-mix(in srgb, var(--accent) 12%, transparent);
}

.vfp-name {
  font-size: 13px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.vfp-path {
  font-size: 11px;
  color: var(--muted);
  font-family: var(--font-mono);
  flex-shrink: 0;
  max-width: 55%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.vfp-empty {
  margin: 0;
  padding: 24px 12px;
  text-align: center;
  font-size: 12.5px;
  color: var(--muted);
}
</style>
