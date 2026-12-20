<script setup lang="ts">
import { computed } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import { isHttpLink, parseReleaseNotes } from '../update/releaseNotes'

/** 更新说明来自远端清单或内置文档：只渲染由解析器产出的纯文本、加粗、代码与 http(s) 链接。 */
const props = defineProps<{ source: string }>()
const blocks = computed(() => parseReleaseNotes(props.source))

async function openLink(href: string): Promise<void> {
  if (!isHttpLink(href)) return
  try {
    await invoke('open_external_url', { url: href })
  } catch {
    // 打不开链接不影响阅读说明。
  }
}
</script>

<template>
  <div class="release-notes">
    <p v-if="blocks.length === 0" class="release-notes-empty">这个版本没有更新说明。</p>
    <template v-for="(block, index) in blocks" :key="index">
      <p v-if="block.kind === 'heading'" class="release-notes-heading" :class="'is-h' + block.level">
        <template v-for="(inline, inlineIndex) in block.inlines" :key="inlineIndex">
          <code v-if="inline.kind === 'code'">{{ inline.text }}</code>
          <strong v-else-if="inline.kind === 'strong'">{{ inline.text }}</strong>
          <a v-else-if="inline.kind === 'link'" :href="inline.href" @click.prevent="openLink(inline.href)">{{ inline.text }}</a>
          <template v-else>{{ inline.text }}</template>
        </template>
      </p>
      <p v-else-if="block.kind === 'paragraph'" class="release-notes-paragraph">
        <template v-for="(inline, inlineIndex) in block.inlines" :key="inlineIndex">
          <code v-if="inline.kind === 'code'">{{ inline.text }}</code>
          <strong v-else-if="inline.kind === 'strong'">{{ inline.text }}</strong>
          <a v-else-if="inline.kind === 'link'" :href="inline.href" @click.prevent="openLink(inline.href)">{{ inline.text }}</a>
          <template v-else>{{ inline.text }}</template>
        </template>
      </p>
      <table v-else-if="block.kind === 'table'" class="release-notes-table">
        <thead>
          <tr>
            <th v-for="(cell, cellIndex) in block.headers" :key="cellIndex">
              <template v-for="(inline, inlineIndex) in cell" :key="inlineIndex">
                <code v-if="inline.kind === 'code'">{{ inline.text }}</code>
                <strong v-else-if="inline.kind === 'strong'">{{ inline.text }}</strong>
                <a v-else-if="inline.kind === 'link'" :href="inline.href" @click.prevent="openLink(inline.href)">{{ inline.text }}</a>
                <template v-else>{{ inline.text }}</template>
              </template>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, rowIndex) in block.rows" :key="rowIndex">
            <td v-for="(cell, cellIndex) in row" :key="cellIndex">
              <template v-for="(inline, inlineIndex) in cell" :key="inlineIndex">
                <code v-if="inline.kind === 'code'">{{ inline.text }}</code>
                <strong v-else-if="inline.kind === 'strong'">{{ inline.text }}</strong>
                <a v-else-if="inline.kind === 'link'" :href="inline.href" @click.prevent="openLink(inline.href)">{{ inline.text }}</a>
                <template v-else>{{ inline.text }}</template>
              </template>
            </td>
          </tr>
        </tbody>
      </table>
      <component :is="block.ordered ? 'ol' : 'ul'" v-else class="release-notes-list">
        <li v-for="(item, itemIndex) in block.items" :key="itemIndex">
          <template v-for="(inline, inlineIndex) in item" :key="inlineIndex">
            <code v-if="inline.kind === 'code'">{{ inline.text }}</code>
            <strong v-else-if="inline.kind === 'strong'">{{ inline.text }}</strong>
            <a v-else-if="inline.kind === 'link'" :href="inline.href" @click.prevent="openLink(inline.href)">{{ inline.text }}</a>
            <template v-else>{{ inline.text }}</template>
          </template>
        </li>
      </component>
    </template>
  </div>
</template>

<style scoped>
.release-notes {
  max-height: min(52vh, 380px);
  overflow: auto;
  padding: 12px 14px;
  border: 1px solid color-mix(in srgb, var(--line) 92%, transparent);
  border-radius: 9px;
  background: color-mix(in srgb, var(--panel) 72%, var(--surface));
  font-family: var(--font-ui);
  font-size: 0.82rem;
  line-height: 1.65;
  color: var(--ink);
  overscroll-behavior: contain;
}

.release-notes-empty,
.release-notes-paragraph {
  margin: 0;
  color: var(--muted);
}
.release-notes-paragraph {
  color: var(--ink);
}
.release-notes > * + * {
  margin-top: 8px;
}

.release-notes-heading {
  margin: 0;
  font-weight: 600;
}
.release-notes-heading.is-h1 {
  font-size: 0.9rem;
}
.release-notes-heading.is-h2,
.release-notes-heading.is-h3 {
  font-size: 0.84rem;
}

.release-notes-list {
  margin: 0;
  padding-left: 18px;
  display: grid;
  gap: 3px;
}

.release-notes-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.78rem;
}
.release-notes-table th,
.release-notes-table td {
  padding: 5px 8px;
  border: 1px solid color-mix(in srgb, var(--line) 85%, transparent);
  text-align: left;
  vertical-align: top;
}
.release-notes-table th {
  font-weight: 600;
  background: color-mix(in srgb, var(--ink) 4%, transparent);
}

.release-notes code {
  padding: 1px 4px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--ink) 6%, transparent);
  font-family: var(--font-mono);
  font-size: 0.74rem;
}

.release-notes a {
  color: var(--accent);
  text-decoration: underline;
  text-underline-offset: 2px;
}
</style>
