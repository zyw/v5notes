<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { isHttpLink, parseReleaseNotes } from '../models/releaseNotes'

const { t } = useI18n()
const props = defineProps<{ source: string }>()
const blocks = computed(() => parseReleaseNotes(props.source))

async function openLink(href: string): Promise<void> {
  if (!isHttpLink(href) || !isTauri()) return
  await invoke('open_external_url', { url: href })
}
</script>

<template>
  <div class="update-notes">
    <p v-if="blocks.length === 0">{{ t('update.emptyNotes') }}</p>
    <template v-for="(block, index) in blocks" :key="index">
      <h3 v-if="block.kind === 'heading'">
        <template v-for="(inline, inlineIndex) in block.inlines" :key="inlineIndex">
          <code v-if="inline.kind === 'code'">{{ inline.text }}</code>
          <strong v-else-if="inline.kind === 'strong'">{{ inline.text }}</strong>
          <a v-else-if="inline.kind === 'link'" :href="inline.href" @click.prevent="openLink(inline.href)">{{ inline.text }}</a>
          <template v-else>{{ inline.text }}</template>
        </template>
      </h3>
      <p v-else-if="block.kind === 'paragraph'">
        <template v-for="(inline, inlineIndex) in block.inlines" :key="inlineIndex">
          <code v-if="inline.kind === 'code'">{{ inline.text }}</code>
          <strong v-else-if="inline.kind === 'strong'">{{ inline.text }}</strong>
          <a v-else-if="inline.kind === 'link'" :href="inline.href" @click.prevent="openLink(inline.href)">{{ inline.text }}</a>
          <template v-else>{{ inline.text }}</template>
        </template>
      </p>
      <table v-else-if="block.kind === 'table'" class="update-notes-table">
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
      <component :is="block.ordered ? 'ol' : 'ul'" v-else>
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
