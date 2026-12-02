<template>
  <el-dialog
    :model-value="modelValue"
    :title="dialogTitle"
    width="780px"
    append-to-body
    destroy-on-close
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div v-loading="loading" class="preview-body">
      <template v-if="meta">
        <el-descriptions :column="2" border size="small" class="meta-desc">
          <el-descriptions-item :label="$t('vault.publish.pagePath')">{{ meta.path || '-' }}</el-descriptions-item>
          <el-descriptions-item :label="meta.secondaryLabel">{{ meta.secondaryValue || '-' }}</el-descriptions-item>
          <el-descriptions-item :label="$t('vault.files.size')">{{ formatBytes(meta.sizeBytes) }}</el-descriptions-item>
          <el-descriptions-item :label="$t('vault.files.hash')">{{ meta.contentHash || '-' }}</el-descriptions-item>
        </el-descriptions>

        <pre class="code-box">{{ meta.content || $t('vault.publish.emptyBody') }}</pre>

        <div v-if="assets.length > 0" class="assets-section">
          <div class="section-label">{{ $t('vault.publish.shareAssetsTitle') }} ({{ assets.length }})</div>
          <el-table :data="assets" size="small" class="data-table">
            <el-table-column :label="$t('vault.publish.assetPath')" prop="relPath" min-width="220" :show-overflow-tooltip="true" />
            <el-table-column :label="$t('vault.publish.mimeType')" prop="mimeType" width="140" :show-overflow-tooltip="true" />
            <el-table-column :label="$t('vault.files.size')" width="100" align="right">
              <template #default="{ row }">{{ formatBytes(row.sizeBytes) }}</template>
            </el-table-column>
            <el-table-column :label="$t('common.operate')" width="84" align="center">
              <template #default="{ row }">
                <el-tooltip :content="$t('vault.publish.downloadAsset')" placement="top">
                  <el-button
                    link
                    type="primary"
                    icon="Download"
                    :aria-label="$t('vault.publish.downloadAsset')"
                    @click="downloadAsset(row)"
                  />
                </el-tooltip>
              </template>
            </el-table-column>
          </el-table>
        </div>
      </template>
    </div>
  </el-dialog>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { downloadVaultPublishAssetBlob, getVaultShareContent, getVaultSitePageContent } from '@/api/vault/publish';
import type { VaultAdminPublishAsset } from '@/api/vault/publish/types';

const props = defineProps<{
  modelValue: boolean;
  mode: 'share' | 'page';
  shareId?: string;
  siteId?: string;
  pageId?: string;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
}>();

const { t } = useI18n();
const loading = ref(false);
const assets = ref<VaultAdminPublishAsset[]>([]);
const meta = ref<{
  title: string;
  path: string;
  secondaryLabel: string;
  secondaryValue: string;
  sizeBytes: number;
  contentHash: string;
  content: string;
} | null>(null);

const dialogTitle = computed(() => meta.value?.title || t('vault.publish.previewTitle'));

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

const load = async () => {
  loading.value = true;
  meta.value = null;
  assets.value = [];
  try {
    if (props.mode === 'share' && props.shareId) {
      const res = await getVaultShareContent(props.shareId);
      const data = res.data;
      meta.value = {
        title: data.title,
        path: data.sourcePath,
        secondaryLabel: t('vault.publish.shareUrl'),
        secondaryValue: `/s/${data.shareToken}`,
        sizeBytes: data.sizeBytes,
        contentHash: data.contentHash,
        content: data.content
      };
      assets.value = data.assets || [];
    } else if (props.mode === 'page' && props.siteId && props.pageId) {
      const res = await getVaultSitePageContent(props.siteId, props.pageId);
      const data = res.data;
      meta.value = {
        title: data.title,
        path: data.relPath,
        secondaryLabel: t('vault.publish.permalink'),
        secondaryValue: data.permalink || '-',
        sizeBytes: data.sizeBytes,
        contentHash: data.contentHash,
        content: data.content
      };
    }
  } finally {
    loading.value = false;
  }
};

const downloadAsset = async (raw: any) => {
  const asset = raw as VaultAdminPublishAsset;
  const blob = (await downloadVaultPublishAssetBlob(asset.assetId)) as unknown as Blob;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const leaf = asset.relPath.includes('/') ? asset.relPath.slice(asset.relPath.lastIndexOf('/') + 1) : asset.relPath;
  a.href = url;
  a.download = leaf || asset.assetId;
  a.click();
  URL.revokeObjectURL(url);
};

watch(
  () => [props.modelValue, props.mode, props.shareId, props.siteId, props.pageId] as const,
  ([open]) => {
    if (open) load();
  }
);
</script>

<style scoped lang="scss">
.preview-body {
  min-height: 160px;
}

.meta-desc {
  margin-bottom: 12px;
}

.code-box {
  margin: 0;
  padding: 12px;
  max-height: 440px;
  overflow: auto;
  border-radius: 6px;
  background: var(--el-fill-color-light);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 13px;
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-word;
}

.assets-section {
  margin-top: 14px;
}

.section-label {
  font-size: 13px;
  font-weight: 600;
  margin-bottom: 8px;
}
</style>
