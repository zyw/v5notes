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
            :model-value="renderedContent"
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
const renderedContent = ref('');
const assetRev = ref(0);
let activeObjectUrls: string[] = [];
let loadSeq = 0;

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
const previewKey = computed(
  () => `${props.mode}:${props.shareId ?? ''}:${props.siteId ?? ''}:${props.pageId ?? ''}:${meta.value?.contentHash ?? ''}:${assetRev.value}`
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

const revokeActiveObjectUrls = () => {
  for (const url of activeObjectUrls) {
    URL.revokeObjectURL(url);
  }
  activeObjectUrls = [];
};

const safeDecodePath = (raw: string): string => {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
};

const resolveRelativePath = (baseRelPath: string | undefined, target: string): string => {
  const cleanTarget = safeDecodePath(target.split('#')[0].split('?')[0].trim()).replace(/\\/g, '/');
  if (!cleanTarget) return '';
  if (cleanTarget.startsWith('/')) return cleanTarget.replace(/^\/+/, '');
  const dirParts = (baseRelPath || '').replace(/\\/g, '/').split('/').slice(0, -1);
  const stack = [...dirParts];
  for (const seg of cleanTarget.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (stack.length > 0) stack.pop();
    } else {
      stack.push(seg);
    }
  }
  return stack.join('/');
};

const isExternalUrl = (raw: string): boolean => /^(?:https?:|data:|blob:|\/)/i.test(raw.trim());

const findMatchingAsset = (
  target: string,
  baseRelPath: string | undefined,
  candidateAssets: VaultAdminPublishAsset[]
): VaultAdminPublishAsset | undefined => {
  if (!target || isExternalUrl(target) || candidateAssets.length === 0) return undefined;
  const decodedTarget = safeDecodePath(target.split('#')[0].split('?')[0].trim()).replace(/\\/g, '/');
  if (!decodedTarget) return undefined;
  const resolved = resolveRelativePath(baseRelPath, decodedTarget);
  const fileName = resolved.split('/').pop() || decodedTarget;
  return (
    candidateAssets.find((a) => a.relPath === resolved) ||
    candidateAssets.find((a) => a.relPath === decodedTarget) ||
    candidateAssets.find((a) => a.relPath === target) ||
    candidateAssets.find((a) => a.relPath.endsWith(`/${fileName}`) || a.relPath === fileName)
  );
};

const splitImageTargetAndSuffix = (rawHref: string): { href: string; suffix: string } => {
  const trimmed = rawHref.trim();
  if (trimmed.startsWith('<') && trimmed.includes('>')) {
    const closeIdx = trimmed.indexOf('>');
    return {
      href: trimmed.slice(1, closeIdx).trim(),
      suffix: trimmed.slice(closeIdx + 1)
    };
  }
  const suffixIdx = trimmed.search(/\s+(?:["']|=(?:\d+%?x\d*%?|\d*%?x\d+%?)(?:\s|$))/i);
  if (suffixIdx > 0) {
    return {
      href: trimmed.slice(0, suffixIdx).trim(),
      suffix: trimmed.slice(suffixIdx)
    };
  }
  return { href: trimmed, suffix: '' };
};

const resolveMarkdownAssets = async (
  rawMarkdown: string,
  baseRelPath: string | undefined,
  candidateAssets: VaultAdminPublishAsset[],
  seq: number
): Promise<string> => {
  if (!rawMarkdown || candidateAssets.length === 0) {
    return rawMarkdown;
  }

  const matchedAssets = new Map<string, VaultAdminPublishAsset>();
  const collect = (rawTarget: string) => {
    const hit = findMatchingAsset(rawTarget, baseRelPath, candidateAssets);
    if (hit) {
      matchedAssets.set(hit.assetId, hit);
    }
  };

  for (const m of rawMarkdown.matchAll(/!\[[^\]]*\]\(([^)\n]+)\)/g)) {
    const { href } = splitImageTargetAndSuffix(m[1]);
    collect(href);
  }
  for (const m of rawMarkdown.matchAll(/!\[\[([^\]|#\n]+)(?:#[^\]|\n]+)?(?:\|[^\]]*)?\]\]/g)) {
    collect(m[1].trim());
  }

  if (matchedAssets.size === 0) {
    return rawMarkdown;
  }

  const blobUrlByAssetId = new Map<string, string>();
  const createdUrls: string[] = [];
  await Promise.allSettled(
    Array.from(matchedAssets.values()).map(async (asset) => {
      try {
        const blob = (await downloadVaultPublishAssetBlob(asset.assetId)) as unknown as Blob;
        const url = URL.createObjectURL(blob);
        createdUrls.push(url);
        blobUrlByAssetId.set(asset.assetId, url);
      } catch {
        // 单个附件拉取失败时不阻断正文预览
      }
    })
  );

  if (seq !== loadSeq) {
    for (const url of createdUrls) {
      URL.revokeObjectURL(url);
    }
    return rawMarkdown;
  }

  activeObjectUrls.push(...createdUrls);

  let rewritten = rawMarkdown.replace(/!\[([^\]]*)\]\(([^)\n]+)\)/g, (full, alt: string, rawHref: string) => {
    const { href, suffix } = splitImageTargetAndSuffix(rawHref);
    const hit = findMatchingAsset(href, baseRelPath, candidateAssets);
    const blobUrl = hit ? blobUrlByAssetId.get(hit.assetId) : undefined;
    if (!blobUrl) return full;
    return `![${alt}](${blobUrl}${suffix})`;
  });

  rewritten = rewritten.replace(/!\[\[([^\]|#\n]+)(?:#[^\]|\n]+)?(?:\|([^\]]*))?\]\]/g, (full, target: string, alias?: string) => {
    const hit = findMatchingAsset(target.trim(), baseRelPath, candidateAssets);
    const blobUrl = hit ? blobUrlByAssetId.get(hit.assetId) : undefined;
    if (!blobUrl) return full;
    const alt = (alias || target).trim();
    return `![${alt}](${blobUrl})`;
  });

  return rewritten;
};

const load = async () => {
  const seq = ++loadSeq;
  revokeActiveObjectUrls();
  loading.value = true;
  meta.value = null;
  assets.value = [];
  renderedContent.value = '';
  try {
    let previewAssets: VaultAdminPublishAsset[] = [];
    if (props.mode === 'share' && props.shareId) {
      const res = await getVaultShareContent(props.shareId);
      if (seq !== loadSeq) return;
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
      previewAssets = assets.value;
    } else if (props.mode === 'page' && props.siteId && props.pageId) {
      const res = await getVaultSitePageContent(props.siteId, props.pageId);
      if (seq !== loadSeq) return;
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
      previewAssets = data.assets || [];
    }
    if (meta.value?.content && !isMindMapPath(meta.value.path)) {
      renderedContent.value = await resolveMarkdownAssets(meta.value.content, meta.value.path, previewAssets, seq);
      if (seq === loadSeq) {
        assetRev.value += 1;
      }
    }
  } finally {
    if (seq === loadSeq) {
      loading.value = false;
    }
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
