<template>
  <el-dialog
    :model-value="modelValue"
    :title="dialogTitle"
    :width="isMindMapContent ? '920px' : '780px'"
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
          <el-descriptions-item v-if="mode === 'share' && meta.reviewStatus" :label="$t('vault.publish.reviewStatus')">
            <el-tag size="small" :type="reviewTagType(meta.reviewStatus)">{{ reviewLabel(meta.reviewStatus) }}</el-tag>
          </el-descriptions-item>
          <el-descriptions-item v-if="mode === 'share' && meta.reviewRemark" :label="$t('vault.publish.reviewRemark')">
            {{ meta.reviewRemark }}
          </el-descriptions-item>
        </el-descriptions>

        <div v-if="isMindMapContent && meta.content" class="mindmap-box">
          <MindMapPreview :key="previewKey" :content="meta.content" />
        </div>
        <div v-else-if="meta.content" class="markdown-box" aria-readonly="true">
          <V5Editor
            :key="previewKey"
            :model-value="meta.content"
            :locale="v5mdLocale"
            :theme="v5mdTheme"
            :editable="false"
            :plugins="v5mdPlugins"
            placeholder=""
          />
        </div>
        <div v-else class="empty-state">{{ $t('vault.publish.emptyBody') }}</div>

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
    <template v-if="mode === 'share' && shareId && meta && meta.reviewStatus !== 'approved'" #footer>
      <el-button v-hasPermi="['vault:publish:review']" type="danger" plain :loading="reviewBusy" @click="handleReject">
        {{ $t('vault.publish.reject') }}
      </el-button>
      <el-button v-hasPermi="['vault:publish:review']" type="primary" :loading="reviewBusy" @click="handleApprove">
        {{ $t('vault.publish.approve') }}
      </el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { V5Editor } from '@v5md/vue';
import MindMapPreview from '@/components/MindMapPreview/index.vue';
import {
  approveVaultReview,
  downloadVaultPublishAssetBlob,
  getVaultShareContent,
  getVaultSitePageContent,
  rejectVaultReview
} from '@/api/vault/publish';
import type { VaultAdminPublishAsset } from '@/api/vault/publish/types';
import { useV5md } from '@/composables/useV5md';
import { isMindMapPath } from '@/utils/mindMap';

const props = defineProps<{
  modelValue: boolean;
  mode: 'share' | 'page';
  shareId?: string;
  siteId?: string;
  pageId?: string;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
  (e: 'reviewed'): void;
}>();

const { t } = useI18n();
const { v5mdLocale, v5mdTheme, v5mdPlugins } = useV5md();
const { proxy } = getCurrentInstance() as ComponentInternalInstance;
const loading = ref(false);
const reviewBusy = ref(false);
const assets = ref<VaultAdminPublishAsset[]>([]);
const meta = ref<{
  title: string;
  path: string;
  secondaryLabel: string;
  secondaryValue: string;
  sizeBytes: number;
  contentHash: string;
  content: string;
  reviewStatus?: string;
  reviewRemark?: string;
} | null>(null);

const reviewTagType = (status?: string) => {
  if (status === 'pending') return 'warning';
  if (status === 'rejected') return 'danger';
  return 'success';
};

const reviewLabel = (status?: string) => {
  if (status === 'pending') return t('vault.publish.reviewPending');
  if (status === 'rejected') return t('vault.publish.reviewRejected');
  return t('vault.publish.reviewApproved');
};

const dialogTitle = computed(() => meta.value?.title || t('vault.publish.previewTitle'));
const isMindMapContent = computed(() => isMindMapPath(meta.value?.path));
const previewKey = computed(() =>
  `${props.mode}:${props.shareId ?? ''}:${props.siteId ?? ''}:${props.pageId ?? ''}:${meta.value?.contentHash ?? ''}`
);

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
        content: data.content,
        reviewStatus: data.reviewStatus,
        reviewRemark: data.reviewRemark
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

const handleApprove = async () => {
  if (!props.shareId || !meta.value) return;
  reviewBusy.value = true;
  try {
    await approveVaultReview('share', props.shareId);
    proxy?.$modal.msgSuccess(t('vault.publish.approveSuccess'));
    emit('reviewed');
    emit('update:modelValue', false);
  } finally {
    reviewBusy.value = false;
  }
};

const handleReject = async () => {
  if (!props.shareId || !meta.value) return;
  let reason = '';
  try {
    const res = await ElMessageBox.prompt(
      t('vault.publish.rejectPrompt', { title: meta.value.title }),
      t('vault.publish.rejectTitle'),
      {
        confirmButtonText: t('common.confirm'),
        cancelButtonText: t('common.cancel'),
        confirmButtonClass: 'el-button--danger',
        type: 'warning',
        inputType: 'textarea',
        inputPlaceholder: t('vault.publish.rejectReasonPh'),
        inputValidator: (input) => (input?.trim() ? true : t('vault.publish.rejectReasonRequired'))
      }
    );
    reason = res.value.trim();
  } catch {
    return;
  }
  reviewBusy.value = true;
  try {
    await rejectVaultReview('share', props.shareId, reason);
    proxy?.$modal.msgSuccess(t('vault.publish.rejectSuccess'));
    emit('reviewed');
    emit('update:modelValue', false);
  } finally {
    reviewBusy.value = false;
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

.empty-state {
  padding: 20px;
  text-align: center;
  color: var(--el-text-color-secondary);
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
