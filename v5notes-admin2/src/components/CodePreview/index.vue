<template>
  <div class="code-preview" :class="{ 'is-dark': isDark }">
    <pre v-if="showLineNumbers" class="code-preview__gutter" aria-hidden="true">{{ gutter }}</pre>
    <pre class="code-preview__pre"><code class="code-preview__code" :class="codeClass" v-html="result.html" /></pre>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useThemeMode } from '@/composables/useThemeMode';
import {
  buildLineNumberGutter,
  highlightCode,
  resolveCodeLanguage,
  type HighlightLanguage
} from '@/utils/codeHighlight';

const props = withDefaults(
  defineProps<{
    code: string;
    fileName?: string;
    suffix?: string;
    mimeType?: string;
    language?: HighlightLanguage | null;
    showLineNumbers?: boolean;
  }>(),
  {
    showLineNumbers: true
  }
);

const { resolved } = useThemeMode();
const isDark = computed(() => resolved.value === 'dark');

const effectiveLanguage = computed<HighlightLanguage | null>(() => {
  if (props.language !== undefined) return props.language;
  return resolveCodeLanguage(props.fileName, props.suffix, props.mimeType);
});

const result = computed(() => highlightCode(props.code, effectiveLanguage.value));
const gutter = computed(() => (props.showLineNumbers ? buildLineNumberGutter(props.code) : ''));
const codeClass = computed(() => (result.value.highlighted && result.value.language ? `hljs language-${result.value.language}` : ''));
</script>

<style scoped lang="scss">
.code-preview {
  display: grid;
  grid-template-columns: auto 1fr;
  width: 100%;
  height: 100%;
  overflow: auto;
  border: 1px solid #e4eae7;
  border-radius: 10px;
  background: #fbfcfb;
  color: #1f2937;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace;
  font-size: 12.5px;
  line-height: 1.6;
}

.code-preview__gutter {
  margin: 0;
  padding: 12px 10px;
  min-width: 44px;
  text-align: right;
  color: #9aa59e;
  user-select: none;
  border-right: 1px solid #ebefed;
  background: #f4f7f5;
  white-space: pre;
}

.code-preview__pre {
  margin: 0;
  padding: 12px 14px;
  min-width: 0;
  white-space: pre;
  overflow: visible;
}

.code-preview__code {
  display: block;
  padding: 0 !important;
  background: transparent !important;
  color: inherit !important;
  font-family: inherit;
  font-size: inherit;
  line-height: inherit;
}

/* 浅色模式语法配色（覆盖全局 atom-one-dark，贴合后台浅色视觉） */
.code-preview:not(.is-dark) {
  :deep(.hljs-attr),
  :deep(.hljs-property) {
    color: #0f5132;
  }

  :deep(.hljs-string),
  :deep(.hljs-regexp),
  :deep(.hljs-template-tag) {
    color: #b45309;
  }

  :deep(.hljs-number),
  :deep(.hljs-literal),
  :deep(.hljs-variable.constant_) {
    color: #0369a1;
  }

  :deep(.hljs-keyword),
  :deep(.hljs-selector-tag),
  :deep(.hljs-built_in) {
    color: #7c3aed;
  }

  :deep(.hljs-title),
  :deep(.hljs-title.function_),
  :deep(.hljs-title.class_) {
    color: #1d4ed8;
  }

  :deep(.hljs-comment),
  :deep(.hljs-quote) {
    color: #7c8b83;
    font-style: italic;
  }

  :deep(.hljs-punctuation) {
    color: #64748b;
  }

  :deep(.hljs-params),
  :deep(.hljs-variable) {
    color: #1f2937;
  }
}

/* 深色模式适配 */
.code-preview.is-dark {
  border-color: var(--el-border-color-light);
  background: #1e2228;
  color: #abb2bf;

  .code-preview__gutter {
    border-right-color: #2d333c;
    background: #181b20;
    color: #636d83;
  }
}
</style>
