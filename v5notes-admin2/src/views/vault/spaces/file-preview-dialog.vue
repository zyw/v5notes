<template>
  <el-dialog
    :model-value="modelValue"
    :title="content?.path || $t('vault.files.previewTitle')"
    :width="isMindMapContent ? '920px' : '760px'"
    append-to-body
    destroy-on-close
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div v-loading="loading" class="preview-body">
      <template v-if="content">
        <el-descriptions :column="2" border size="small" class="meta-desc">
          <el-descriptions-item :label="$t('vault.files.type')">{{ content.fileType }}</el-descriptions-item>
          <el-descriptions-item :label="$t('vault.files.rev')">{{ content.rev }}</el-descriptions-item>
          <el-descriptions-item :label="$t('vault.files.size')">{{ formatBytes(content.sizeBytes) }}</el-descriptions-item>
          <el-descriptions-item :label="$t('vault.files.state')">
            {{ content.deleted ? $t('vault.files.stateDeleted') : $t('vault.files.stateLive') }}
          </el-descriptions-item>
          <el-descriptions-item :label="$t('vault.files.hash')" :span="2">{{ content.contentHash || '-' }}</el-descriptions-item>
          <template v-if="content.fileType === 'asset'">
            <el-descriptions-item :label="$t('vault.files.mimeType')">{{ content.mimeType || '-' }}</el-descriptions-item>
            <el-descriptions-item :label="$t('vault.files.backend')">{{ content.backend || '-' }}</el-descriptions-item>
            <el-descriptions-item :label="$t('vault.files.configId')">{{ content.configId || '-' }}</el-descriptions-item>
            <el-descriptions-item :label="$t('vault.files.storageKey')">{{ content.storageKey || '-' }}</el-descriptions-item>
          </template>
        </el-descriptions>

        <div v-if="content.deleted" class="empty-state">{{ $t('vault.files.deletedNotice') }}</div>
        <div v-else-if="content.fileType === 'asset'" class="asset-actions">
          <el-button v-if="content.assetId" type="primary" icon="Download" @click="downloadAsset">
            {{ $t('vault.files.downloadAsset') }}
          </el-button>
        </div>
        <div v-else-if="isMindMapContent && content.body" class="mindmap-box">
          <MindMapPreview
            :key="`${content.vaultId}:${content.fileId}:${content.rev}`"
            :content="content.body"
          />
        </div>
        <div v-else-if="isMindMapContent" class="empty-state">{{ $t('vault.files.emptyBody') }}</div>
        <div v-else-if="isMarkdownContent && content.body" class="markdown-box" aria-readonly="true">
          <V5Editor
            :key="`${content.vaultId}:${content.fileId}:${content.rev}:${assetRev}`"
            :model-value="renderedBody"
            :locale="v5mdLocale"
            :theme="v5mdTheme"
            :editable="false"
            :plugins="v5mdPlugins"
            placeholder=""
          />
        </div>
        <div v-else-if="isMarkdownContent" class="empty-state">{{ $t('vault.files.emptyBody') }}</div>
        <div v-else-if="codeLanguage && content.body" class="code-preview-box">
          <CodePreview :code="content.body" :file-name="content.path" :language="codeLanguage" />
        </div>
        <pre v-else class="code-box">{{ content.body || $t('vault.files.emptyBody') }}</pre>
      </template>
    </div>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { V5Editor } from '@v5md/vue';
import CodePreview from '@/components/CodePreview/index.vue';
import MindMapPreview from '@/components/MindMapPreview/index.vue';
import { downloadVaultAssetBlob, getVaultFileContent, listVaultAssets } from '@/api/vault/spaces';
import type { VaultAdminFileContent } from '@/api/vault/spaces/types';
import { useV5md } from '@/composables/useV5md';
import { resolveCodeLanguage } from '@/utils/codeHighlight';
import { hasLocalMarkdownImageRef, resolveMarkdownImageAssets } from '@/utils/markdownAssetPreview';
import { isMindMapPath } from '@/utils/mindMap';

const { v5mdLocale, v5mdTheme, v5mdPlugins } = useV5md();

const props = defineProps<{
  modelValue: boolean;
  vaultId: string;
  fileId: string;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
}>();

const loading = ref(false);
const content = ref<VaultAdminFileContent | null>(null);
const renderedBody = ref('');
const assetRev = ref(0);
let activeObjectUrls: string[] = [];
let loadSeq = 0;
const isMindMapContent = computed(() => {
  if (!content.value) return false;
  return isMindMapPath(content.value.path);
});
const isMarkdownContent = computed(() => {
  if (!content.value || isMindMapContent.value) return false;
  return content.value.fileType === 'note' || /\.(md|markdown)$/i.test(content.value.path || '');
});
const codeLanguage = computed(() => {
  if (!content.value || isMindMapContent.value || isMarkdownContent.value) return null;
  return resolveCodeLanguage(content.value.path, undefined, content.value.mimeType);
});

const formatBytes = (value?: number) => {
  const bytes = Number(value) || 0;
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = bytes / 1024;
  let idx = 0;
  while (v >= 1024 && idx < units.length - 1) {
    v /= 1024;
    idx += 1;
  }
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${units[idx]}`;
};

const revokeActiveObjectUrls = () => {
  for (const url of activeObjectUrls) {
    URL.revokeObjectURL(url);
  }
  activeObjectUrls = [];
};

const load = async () => {
  if (!props.vaultId || !props.fileId) return;
  const seq = ++loadSeq;
  revokeActiveObjectUrls();
  loading.value = true;
  content.value = null;
  renderedBody.value = '';
  try {
    const res = await getVaultFileContent(props.vaultId, props.fileId);
    if (seq !== loadSeq) return;
    content.value = res.data;
    const rawBody = res.data?.body || '';
    renderedBody.value = rawBody;
    const isMd = !res.data?.deleted && !isMindMapPath(res.data?.path) && (res.data?.fileType === 'note' || /\.(md|markdown)$/i.test(res.data?.path || ''));
    if (isMd && rawBody && hasLocalMarkdownImageRef(rawBody)) {
      try {
        const assetsRes = await listVaultAssets(props.vaultId, { pageNum: 1, pageSize: 500 });
        if (seq !== loadSeq) return;
        const candidates = (assetsRes.data?.rows || []).map((a) => ({
          id: a.assetId,
          relPath: a.samplePath,
          fileName: a.fileName
        }));
        const { markdown, createdUrls } = await resolveMarkdownImageAssets(
          rawBody,
          res.data.path,
          candidates,
          async (assetId) => (await downloadVaultAssetBlob(props.vaultId, assetId)) as unknown as Blob
        );
        if (seq !== loadSeq) {
          for (const url of createdUrls) URL.revokeObjectURL(url);
          return;
        }
        activeObjectUrls.push(...createdUrls);
        renderedBody.value = markdown;
        assetRev.value += 1;
      } catch {
        // 附件列表拉取失败时保留原始正文展示
      }
    }
  } finally {
    if (seq === loadSeq) {
      loading.value = false;
    }
  }
};

const downloadAsset = async () => {
  if (!content.value?.assetId) return;
  const blob = (await downloadVaultAssetBlob(props.vaultId, content.value.assetId)) as unknown as Blob;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const leaf = content.value.path.includes('/') ? content.value.path.slice(content.value.path.lastIndexOf('/') + 1) : content.value.path;
  a.href = url;
  a.download = leaf || content.value.assetId;
  a.click();
  URL.revokeObjectURL(url);
};

watch(
  () => [props.modelValue, props.vaultId, props.fileId] as const,
  ([open]) => {
    if (open) {
      load();
    } else {
      ++loadSeq;
      revokeActiveObjectUrls();
    }
  }
);

onBeforeUnmount(() => {
  ++loadSeq;
  revokeActiveObjectUrls();
});
</script>

<style scoped lang="scss">
.preview-body {
  min-height: 160px;
}

.meta-desc {
  margin-bottom: 12px;
}

.mindmap-box {
  height: 520px;
  border: 1px solid var(--el-border-color-light);
  border-radius: 8px;
  overflow: hidden;
}

.markdown-box {
  max-height: 460px;
  overflow: auto;
  border: 1px solid var(--el-border-color-light);
  border-radius: 8px;
  background: var(--el-bg-color);

  :deep(.v5md-host) {
    width: 100%;
  }

  :deep(.v5md) {
    display: block;
  }

  :deep(.v5md .v5-toolbar),
  :deep(.v5md .v5-outline) {
    display: none !important;
  }

  :deep(.v5md .v5-doc) {
    min-height: 0;
    padding: 16px 20px 28px;
  }
}

.code-preview-box {
  max-height: 460px;
  height: 460px;
}

.code-box {
  margin: 0;
  padding: 12px;
  max-height: 460px;
  overflow: auto;
  border-radius: 6px;
  background: var(--el-fill-color-light);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 13px;
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-word;
}

.asset-actions {
  display: flex;
  justify-content: flex-end;
  padding-top: 8px;
}

.empty-state {
  padding: 20px;
  text-align: center;
  color: var(--el-text-color-secondary);
}
</style>
