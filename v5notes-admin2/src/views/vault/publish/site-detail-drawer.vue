<template>
  <el-drawer
    :model-value="modelValue"
    size="74%"
    destroy-on-close
    @update:model-value="emit('update:modelValue', $event)"
  >
    <template #header>
      <div v-if="currentSite" class="drawer-title">
        <span class="title-name">{{ currentSite.title }}</span>
        <el-tag size="small" type="info">{{ currentSite.publicUrl }}</el-tag>
        <el-tag size="small" type="info">{{ currentSite.nickName || currentSite.userName || currentSite.userId }}</el-tag>
        <el-tag v-if="currentSite.userPublishBanned" size="small" type="danger">
          {{ $t('vault.publish.userBannedTag') }}
        </el-tag>
        <el-select
          v-if="canManage"
          :model-value="currentSite.visibility"
          size="small"
          style="width: 118px"
          :loading="visibilitySaving"
          @change="handleVisibilityChange"
        >
          <el-option :label="$t('vault.publish.visPublic')" value="public" />
          <el-option :label="$t('vault.publish.visUnlisted')" value="unlisted" />
          <el-option :label="$t('vault.publish.visPrivate')" value="private" />
        </el-select>
        <el-tag v-else size="small" :type="visibilityTagType(currentSite.visibility)">
          {{ visibilityLabel(currentSite.visibility) }}
        </el-tag>
        <el-tooltip v-if="currentSite.reviewRemark" :content="currentSite.reviewRemark" placement="top">
          <el-tag size="small" :type="reviewTagType(currentSite.reviewStatus)">
            {{ reviewLabel(currentSite.reviewStatus) }}
          </el-tag>
        </el-tooltip>
        <el-tag v-else-if="currentSite.reviewStatus" size="small" :type="reviewTagType(currentSite.reviewStatus)">
          {{ reviewLabel(currentSite.reviewStatus) }}
        </el-tag>

        <template v-if="currentSite.customDomain">
          <el-tag size="small" :type="currentSite.domainVerified ? 'success' : 'warning'">
            {{ currentSite.customDomain }} ·
            {{ currentSite.domainVerified ? $t('vault.publish.domainVerified') : $t('vault.publish.domainPending') }}
          </el-tag>
          <el-tooltip v-if="canManage" :content="$t('vault.publish.unbindDomain')" placement="top">
            <el-button
              link
              type="danger"
              icon="Link"
              :aria-label="$t('vault.publish.unbindDomain')"
              @click="handleUnbindDomain"
            />
          </el-tooltip>
        </template>
      </div>
    </template>

    <el-tabs v-if="currentSite" v-model="activeTab" @tab-change="onTabChange">
      <!-- 1. 已发布页面 -->
      <el-tab-pane :label="$t('vault.publish.tabPages')" name="pages">
        <el-form :inline="true" class="tab-filter">
          <el-form-item>
            <el-input
              v-model="pageQuery.keyword"
              :placeholder="$t('vault.publish.pagePathPh')"
              clearable
              style="width: 240px"
              @keyup.enter="searchPages"
            />
          </el-form-item>
          <el-form-item>
            <el-button type="primary" icon="Search" @click="searchPages">{{ $t('common.search') }}</el-button>
          </el-form-item>
        </el-form>

        <el-table v-loading="pageLoading" :data="pages" class="data-table">
          <el-table-column :label="$t('vault.publish.pagePath')" prop="relPath" min-width="220" :show-overflow-tooltip="true" />
          <el-table-column :label="$t('vault.publish.noteTitle')" prop="title" min-width="160" :show-overflow-tooltip="true" />
          <el-table-column :label="$t('vault.publish.permalink')" min-width="140" :show-overflow-tooltip="true">
            <template #default="{ row }">{{ row.permalink || '-' }}</template>
          </el-table-column>
          <el-table-column :label="$t('vault.files.size')" width="100" align="right">
            <template #default="{ row }">{{ formatBytes(row.sizeBytes) }}</template>
          </el-table-column>
          <el-table-column :label="$t('vault.publish.publishedAt')" width="165" align="center">
            <template #default="{ row }">{{ parseTime(row.publishedAt) || '-' }}</template>
          </el-table-column>
          <el-table-column :label="$t('common.operate')" width="96" align="center">
            <template #default="{ row }">
              <el-tooltip :content="$t('vault.publish.preview')" placement="top">
                <el-button
                  v-hasPermi="['vault:publish:content']"
                  link
                  type="primary"
                  icon="View"
                  :aria-label="$t('vault.publish.preview')"
                  @click="emit('preview-page', { siteId: currentSite.siteId, pageId: row.pageId })"
                />
              </el-tooltip>
              <el-tooltip :content="$t('vault.publish.removePage')" placement="top">
                <el-button
                  v-hasPermi="['vault:publish:remove']"
                  link
                  type="danger"
                  icon="Delete"
                  :aria-label="$t('vault.publish.removePage')"
                  @click="handleRemovePage(row)"
                />
              </el-tooltip>
            </template>
          </el-table-column>
          <template #empty>
            <div class="empty-hint">{{ $t('common.noData') }}</div>
          </template>
        </el-table>
        <pagination
          v-show="pageTotal > 0"
          :total="pageTotal"
          v-model:page="pageQuery.pageNum"
          v-model:limit="pageQuery.pageSize"
          @pagination="loadPages"
        />
      </el-tab-pane>

      <!-- 2. 关联附件 -->
      <el-tab-pane :label="$t('vault.publish.tabAssets')" name="assets">
        <el-form :inline="true" class="tab-filter">
          <el-form-item>
            <el-input
              v-model="assetQuery.keyword"
              :placeholder="$t('vault.publish.assetKeywordPh')"
              clearable
              style="width: 240px"
              @keyup.enter="searchAssets"
            />
          </el-form-item>
          <el-form-item>
            <el-button type="primary" icon="Search" @click="searchAssets">{{ $t('common.search') }}</el-button>
          </el-form-item>
        </el-form>

        <el-table v-loading="assetLoading" :data="assets" class="data-table">
          <el-table-column :label="$t('vault.publish.assetPath')" prop="relPath" min-width="220" :show-overflow-tooltip="true" />
          <el-table-column :label="$t('vault.publish.mimeType')" prop="mimeType" min-width="140" :show-overflow-tooltip="true" />
          <el-table-column :label="$t('vault.files.size')" width="100" align="right">
            <template #default="{ row }">{{ formatBytes(row.sizeBytes) }}</template>
          </el-table-column>
          <el-table-column :label="$t('vault.files.hash')" prop="contentHash" min-width="180" :show-overflow-tooltip="true" />
          <el-table-column :label="$t('common.createTime')" width="165" align="center">
            <template #default="{ row }">{{ parseTime(row.createTime) }}</template>
          </el-table-column>
          <el-table-column :label="$t('common.operate')" width="84" align="center">
            <template #default="{ row }">
              <el-tooltip :content="$t('vault.publish.downloadAsset')" placement="top">
                <el-button
                  v-hasPermi="['vault:publish:content']"
                  link
                  type="primary"
                  icon="Download"
                  :aria-label="$t('vault.publish.downloadAsset')"
                  @click="handleDownloadAsset(row)"
                />
              </el-tooltip>
            </template>
          </el-table-column>
          <template #empty>
            <div class="empty-hint">{{ $t('common.noData') }}</div>
          </template>
        </el-table>
        <pagination
          v-show="assetTotal > 0"
          :total="assetTotal"
          v-model:page="assetQuery.pageNum"
          v-model:limit="assetQuery.pageSize"
          @pagination="loadAssets"
        />
      </el-tab-pane>

      <!-- 3. 发布历史 -->
      <el-tab-pane :label="$t('vault.publish.tabReleases')" name="releases">
        <el-table v-loading="releaseLoading" :data="releases" class="data-table">
          <el-table-column :label="$t('vault.publish.version')" width="100" align="center">
            <template #default="{ row }">
              <el-tag size="small" type="info">v{{ row.versionNo }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column :label="$t('vault.publish.summary')" prop="summary" min-width="240" :show-overflow-tooltip="true">
            <template #default="{ row }">{{ row.summary || '-' }}</template>
          </el-table-column>
          <el-table-column :label="$t('vault.publish.pageCount')" prop="publishedCount" width="100" align="center" />
          <el-table-column :label="$t('vault.publish.totalBytes')" width="110" align="right">
            <template #default="{ row }">{{ formatBytes(row.totalBytes) }}</template>
          </el-table-column>
          <el-table-column :label="$t('common.createTime')" width="170" align="center">
            <template #default="{ row }">{{ parseTime(row.createTime) }}</template>
          </el-table-column>
          <template #empty>
            <div class="empty-hint">{{ $t('common.noData') }}</div>
          </template>
        </el-table>
      </el-tab-pane>

      <!-- 4. 访问趋势 -->
      <el-tab-pane :label="$t('vault.publish.tabStats')" name="stats">
        <div class="stats-toolbar">
          <div class="stats-chips">
            <el-tag size="small" type="info">{{ $t('vault.publish.statsTotal', { count: stats?.totalViews ?? 0 }) }}</el-tag>
            <el-tag size="small" type="success">{{ $t('vault.publish.statsToday', { count: stats?.todayViews ?? 0 }) }}</el-tag>
            <el-tag size="small">{{ $t('vault.publish.stats7d', { count: stats?.last7DaysViews ?? 0 }) }}</el-tag>
          </div>
          <el-radio-group v-model="statsDays" size="small" @change="loadStats">
            <el-radio-button :value="7">{{ $t('vault.publish.statsRange7') }}</el-radio-button>
            <el-radio-button :value="14">{{ $t('vault.publish.statsRange14') }}</el-radio-button>
            <el-radio-button :value="30">{{ $t('vault.publish.statsRange30') }}</el-radio-button>
            <el-radio-button :value="90">{{ $t('vault.publish.statsRange90') }}</el-radio-button>
          </el-radio-group>
        </div>
        <div v-loading="statsLoading" class="stats-chart-wrap">
          <div v-show="(stats?.daily?.length ?? 0) > 0" ref="chartRef" class="stats-chart" />
          <div v-if="!statsLoading && !(stats?.daily?.length ?? 0)" class="empty-hint">{{ $t('common.noData') }}</div>
        </div>
      </el-tab-pane>
    </el-tabs>
    <template v-if="currentSite && currentSite.visibility !== 'private' && currentSite.reviewStatus !== 'approved'" #footer>
      <el-button v-hasPermi="['vault:publish:review']" type="danger" plain :loading="reviewBusy" @click="handleRejectSite">
        {{ $t('vault.publish.reject') }}
      </el-button>
      <el-button v-hasPermi="['vault:publish:review']" type="primary" :loading="reviewBusy" @click="handleApproveSite">
        {{ $t('vault.publish.approve') }}
      </el-button>
    </template>
  </el-drawer>
</template>

<script setup lang="ts">
import * as echarts from 'echarts';
import type { EChartsOption } from 'echarts';
import { useI18n } from 'vue-i18n';
import {
  approveVaultReview,
  clearVaultSiteDomain,
  rejectVaultReview,
  downloadVaultPublishAssetBlob,
  getVaultSite,
  getVaultSiteStats,
  listVaultSiteAssets,
  listVaultSitePages,
  listVaultSiteReleases,
  removeVaultSitePage,
  updateVaultSiteVisibility
} from '@/api/vault/publish';
import type {
  VaultAdminPublishAsset,
  VaultAdminPublishAssetQuery,
  VaultAdminSite,
  VaultAdminSitePage,
  VaultAdminSitePageQuery,
  VaultAdminSiteRelease,
  VaultAdminSiteStats
} from '@/api/vault/publish/types';
import { checkPermi } from '@/utils/permission';
import { parseTime } from '@/utils/ruoyi';

const props = defineProps<{
  modelValue: boolean;
  site: VaultAdminSite | null;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
  (e: 'changed'): void;
  (e: 'preview-page', payload: { siteId: string; pageId: string }): void;
}>();

const { t } = useI18n();
const { proxy } = getCurrentInstance() as ComponentInternalInstance;

const canManage = computed(() => checkPermi(['vault:publish:manage']));

const currentSite = ref<VaultAdminSite | null>(null);
const activeTab = ref('pages');
const visibilitySaving = ref(false);
const reviewBusy = ref(false);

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

const handleApproveSite = async () => {
  if (!currentSite.value) return;
  reviewBusy.value = true;
  try {
    await approveVaultReview('site', currentSite.value.siteId);
    proxy?.$modal.msgSuccess(t('vault.publish.approveSuccess'));
    await refreshSiteHeader();
    emit('changed');
  } finally {
    reviewBusy.value = false;
  }
};

const handleRejectSite = async () => {
  if (!currentSite.value) return;
  let reason = '';
  try {
    const res = await ElMessageBox.prompt(
      t('vault.publish.rejectPrompt', { title: currentSite.value.title }),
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
    await rejectVaultReview('site', currentSite.value.siteId, reason);
    proxy?.$modal.msgSuccess(t('vault.publish.rejectSuccess'));
    await refreshSiteHeader();
    emit('changed');
  } finally {
    reviewBusy.value = false;
  }
};

const pageLoading = ref(false);
const pages = ref<VaultAdminSitePage[]>([]);
const pageTotal = ref(0);
const pageQuery = ref<VaultAdminSitePageQuery>({ pageNum: 1, pageSize: 15, keyword: undefined });

const assetLoading = ref(false);
const assets = ref<VaultAdminPublishAsset[]>([]);
const assetTotal = ref(0);
const assetQuery = ref<VaultAdminPublishAssetQuery>({ pageNum: 1, pageSize: 15, keyword: undefined });

const releaseLoading = ref(false);
const releases = ref<VaultAdminSiteRelease[]>([]);

const statsLoading = ref(false);
const statsDays = ref(14);
const stats = ref<VaultAdminSiteStats | null>(null);
const chartRef = ref<HTMLElement | null>(null);
let chartInstance: echarts.ECharts | null = null;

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

const visibilityLabel = (v: string) => {
  if (v === 'public') return t('vault.publish.visPublic');
  if (v === 'unlisted') return t('vault.publish.visUnlisted');
  return t('vault.publish.visPrivate');
};

const visibilityTagType = (v: string) => {
  if (v === 'public') return 'success';
  if (v === 'unlisted') return 'warning';
  return 'info';
};

const refreshSiteHeader = async () => {
  if (!currentSite.value) return;
  const res = await getVaultSite(currentSite.value.siteId);
  currentSite.value = res.data;
};

const loadPages = async () => {
  if (!currentSite.value) return;
  pageLoading.value = true;
  try {
    const res = await listVaultSitePages(currentSite.value.siteId, {
      pageNum: pageQuery.value.pageNum,
      pageSize: pageQuery.value.pageSize,
      keyword: pageQuery.value.keyword || undefined
    });
    pages.value = res.data.rows || [];
    pageTotal.value = res.data.total || 0;
  } finally {
    pageLoading.value = false;
  }
};

const searchPages = () => {
  pageQuery.value.pageNum = 1;
  loadPages();
};

const loadAssets = async () => {
  if (!currentSite.value) return;
  assetLoading.value = true;
  try {
    const res = await listVaultSiteAssets(currentSite.value.siteId, {
      pageNum: assetQuery.value.pageNum,
      pageSize: assetQuery.value.pageSize,
      keyword: assetQuery.value.keyword || undefined
    });
    assets.value = res.data.rows || [];
    assetTotal.value = res.data.total || 0;
  } finally {
    assetLoading.value = false;
  }
};

const searchAssets = () => {
  assetQuery.value.pageNum = 1;
  loadAssets();
};

const loadReleases = async () => {
  if (!currentSite.value) return;
  releaseLoading.value = true;
  try {
    const res = await listVaultSiteReleases(currentSite.value.siteId);
    releases.value = res.data || [];
  } finally {
    releaseLoading.value = false;
  }
};

const renderStatsChart = () => {
  if (!chartRef.value || !stats.value?.daily?.length) return;
  if (!chartInstance) {
    chartInstance = echarts.init(chartRef.value, undefined, { renderer: 'canvas' });
  }
  const points = stats.value.daily;
  const option: EChartsOption = {
    animationDuration: 450,
    grid: { left: 10, right: 20, top: 18, bottom: 10, containLabel: true },
    tooltip: { trigger: 'axis' },
    xAxis: {
      type: 'category',
      boundaryGap: false,
      data: points.map((p) => p.date.slice(5))
    },
    yAxis: {
      type: 'value',
      minInterval: 1
    },
    series: [
      {
        name: t('vault.publish.views'),
        type: 'line',
        smooth: 0.25,
        showSymbol: false,
        areaStyle: { opacity: 0.14 },
        data: points.map((p) => p.views)
      }
    ]
  };
  chartInstance.setOption(option, true);
};

const loadStats = async () => {
  if (!currentSite.value) return;
  statsLoading.value = true;
  try {
    const res = await getVaultSiteStats(currentSite.value.siteId, statsDays.value);
    stats.value = res.data;
    await nextTick();
    renderStatsChart();
  } finally {
    statsLoading.value = false;
  }
};

const onTabChange = (name: string | number) => {
  if (name === 'pages') loadPages();
  else if (name === 'assets') loadAssets();
  else if (name === 'releases') loadReleases();
  else if (name === 'stats') loadStats();
};

const handleVisibilityChange = async (value: string) => {
  if (!currentSite.value || value === currentSite.value.visibility) return;
  visibilitySaving.value = true;
  try {
    const res = await updateVaultSiteVisibility(currentSite.value.siteId, value);
    currentSite.value = res.data;
    proxy?.$modal.msgSuccess(t('vault.publish.visibilityUpdated'));
    emit('changed');
  } finally {
    visibilitySaving.value = false;
  }
};

const handleUnbindDomain = async () => {
  if (!currentSite.value?.customDomain) return;
  try {
    await ElMessageBox.confirm(
      t('vault.publish.unbindDomainConfirm', {
        title: currentSite.value.title,
        domain: currentSite.value.customDomain
      }),
      t('common.warning'),
      {
        confirmButtonText: t('common.confirm'),
        cancelButtonText: t('common.cancel'),
        confirmButtonClass: 'el-button--danger',
        type: 'warning'
      }
    );
  } catch {
    return;
  }
  const res = await clearVaultSiteDomain(currentSite.value.siteId);
  currentSite.value = res.data;
  proxy?.$modal.msgSuccess(t('vault.publish.unbindDomainSuccess'));
  emit('changed');
};

const handleRemovePage = async (raw: any) => {
  const row = raw as VaultAdminSitePage;
  if (!currentSite.value) return;
  try {
    await ElMessageBox.confirm(t('vault.publish.removePageConfirm', { path: row.relPath }), t('common.warning'), {
      confirmButtonText: t('common.confirm'),
      cancelButtonText: t('common.cancel'),
      confirmButtonClass: 'el-button--danger',
      type: 'warning'
    });
  } catch {
    return;
  }
  await removeVaultSitePage(currentSite.value.siteId, row.pageId);
  proxy?.$modal.msgSuccess(t('vault.publish.removePageSuccess'));
  await Promise.all([loadPages(), refreshSiteHeader()]);
  emit('changed');
};

const handleDownloadAsset = async (raw: any) => {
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

const handleResize = () => {
  chartInstance?.resize();
};

watch(
  () => [props.modelValue, props.site?.siteId] as const,
  ([open, siteId]) => {
    if (!open || !siteId) {
      chartInstance?.dispose();
      chartInstance = null;
      return;
    }
    currentSite.value = props.site;
    activeTab.value = 'pages';
    pageQuery.value = { pageNum: 1, pageSize: 15, keyword: undefined };
    assetQuery.value = { pageNum: 1, pageSize: 15, keyword: undefined };
    statsDays.value = 14;
    loadPages();
  }
);

onMounted(() => {
  window.addEventListener('resize', handleResize);
});

onBeforeUnmount(() => {
  window.removeEventListener('resize', handleResize);
  chartInstance?.dispose();
  chartInstance = null;
});
</script>

<style scoped lang="scss">
.drawer-title {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;

  .title-name {
    font-size: 16px;
    font-weight: 600;
  }
}

.tab-filter {
  margin-bottom: 8px;
}

.stats-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}

.stats-chips {
  display: flex;
  align-items: center;
  gap: 8px;
}

.stats-chart-wrap {
  min-height: 280px;
}

.stats-chart {
  width: 100%;
  height: 280px;
}

.empty-hint {
  padding: 24px 0;
  color: var(--el-text-color-secondary);
}
</style>
