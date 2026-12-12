<template>
  <div class="p-2 vault-overview">
    <error-state
      v-if="errorInfo"
      :kind="errorInfo.kind"
      :title="errorInfo.title"
      :message="errorInfo.message"
      @retry="loadAll"
    />

    <template v-else>
      <!-- 数据带：库 / 副本 / 文件 / 占用 / 附件存储 -->
      <section class="band" v-loading="loading && !overview">
        <div class="band-cell">
          <div class="lab"><i class="dot dot-primary" />{{ $t('vault.overview.totalSpaces') }}</div>
          <div class="band-row">
            <span class="v">{{ num(overview?.totalSpaces) }}</span>
            <span class="u">{{ $t('vault.overview.activeUsers') }} {{ num(overview?.activeUsers) }}</span>
          </div>
        </div>

        <div class="band-cell">
          <div class="lab"><i class="dot dot-success" />{{ $t('vault.overview.totalReplicas') }}</div>
          <div class="band-row">
            <span class="v">{{ num(overview?.totalReplicas) }}</span>
            <span class="u">{{ $t('vault.overview.uniqueDevices', { count: overview?.uniqueDevices ?? 0 }) }}</span>
          </div>
        </div>

        <div class="band-cell">
          <div class="lab"><i class="dot dot-info" />{{ $t('vault.overview.totalFiles') }}</div>
          <div class="band-row">
            <span class="v">{{ num(overview?.totalFiles) }}</span>
            <span class="u" :title="fileBreakdownLabel">{{ fileCaption }}</span>
          </div>
          <div class="file-bar" role="img" :aria-label="fileBreakdownLabel">
            <span
              v-for="part in fileParts"
              :key="part.key"
              :style="{ flexGrow: part.value, background: part.color }"
            />
          </div>
        </div>

        <div class="band-cell">
          <div class="lab"><i class="dot dot-warning" />{{ $t('vault.overview.totalUsed') }}</div>
          <div class="band-row">
            <span class="v">{{ usedDisplay.value }}</span>
            <span class="u">{{ usedDisplay.unit }}</span>
          </div>
          <div class="band-meta">{{ $t('vault.overview.assetBytes', { size: formatBytes(overview?.assetBytes) }) }}</div>
        </div>

        <div class="band-cell" :class="{ 'is-alert': overQuotaCount > 0 }">
          <div class="lab"><i class="dot" :class="overQuotaCount > 0 ? 'dot-danger' : 'dot-primary'" />{{ $t('vault.overview.overQuotaUsers') }}</div>
          <div class="band-row">
            <span class="v">{{ num(overview?.overQuotaUsers) }}</span>
            <span class="u">{{ $t('vault.overview.defaultQuota', { size: formatBytes(overview?.defaultQuotaBytes) }) }}</span>
          </div>
        </div>

        <div class="band-cell storage-cell">
          <div class="lab"><i class="dot dot-primary ring" />{{ $t('vault.overview.storageBackend') }}</div>
          <div class="storage-chips">
            <template v-if="overview?.assetStorage">
              <el-tag size="small" type="success" disable-transitions>
                {{ overview.assetStorage.backend.toUpperCase() }}
              </el-tag>
              <el-tag
                size="small"
                :type="overview.assetStorage.directDownload ? 'primary' : 'info'"
                disable-transitions
              >
                {{ overview.assetStorage.directDownload ? $t('vault.overview.modeDirect') : $t('vault.overview.modeProxy') }}
              </el-tag>
            </template>
            <el-tag v-else size="small" type="warning" disable-transitions>
              {{ $t('vault.overview.backendUnconfigured') }}
            </el-tag>
          </div>
          <div class="band-meta">
            <span v-if="overview?.assetStorage">
              {{ $t('vault.overview.maxFileSize', { size: formatBytes(overview.assetStorage.maxFileBytes) }) }}
            </span>
          </div>
          <div class="storage-links">
            <el-tooltip
              v-hasPermi="['vault:asset:list', 'vault:file:list']"
              :content="$t('vault.overview.viewAssets')"
              placement="top"
            >
              <el-button
                link
                icon="Picture"
                :aria-label="$t('vault.overview.viewAssets')"
                @click="goAssets"
              />
            </el-tooltip>
            <el-tooltip :content="$t('vault.overview.manageStorage')" placement="top">
              <el-button
                link
                icon="Setting"
                :aria-label="$t('vault.overview.manageStorage')"
                @click="goFileConfig"
              />
            </el-tooltip>
          </div>
        </div>
      </section>

      <div class="overview-main">
        <section class="panel" :aria-label="$t('vault.overview.trendTitle')">
          <div class="panel-head">
            <div class="t">
              <h2>{{ $t('vault.overview.trendTitle') }}</h2>
              <span class="k">{{ $t('vault.overview.kicker') }} · {{ range }}</span>
            </div>
            <div class="head-tools">
              <div class="legend-inline">
                <span v-for="item in seriesMeta" :key="item.key">
                  <i :style="{ background: item.color }" />{{ item.label }}
                </span>
              </div>
              <div class="seg" role="tablist" :aria-label="$t('vault.overview.trendTitle')">
                <button
                  v-for="item in ranges"
                  :key="item.value"
                  type="button"
                  role="tab"
                  :aria-selected="range === item.value"
                  :class="{ on: range === item.value }"
                  @click="changeRange(item.value)"
                >
                  {{ item.label }}
                </button>
              </div>
            </div>
          </div>
          <div v-loading="loading && !!overview" class="trend-body">
            <div v-show="hasTrend" ref="chartRef" class="trend-chart" />
            <div v-if="!hasTrend && !loading" class="panel-empty">
              <el-icon class="empty-icon"><DataLine /></el-icon>
              <span>{{ $t('common.noData') }}</span>
            </div>
          </div>
        </section>

        <section class="panel" :aria-label="$t('vault.overview.topTitle')">
          <div class="panel-head">
            <div class="t">
              <h2>{{ $t('vault.overview.topTitle') }}</h2>
              <span class="k">{{ $t('vault.overview.kicker') }}</span>
            </div>
            <div class="r">
              <a href="#" @click.prevent="goSpaces()">{{ $t('vault.overview.viewSpaces') }}</a>
            </div>
          </div>
          <div v-loading="loading && rankList.length === 0" class="rank-body">
            <div
              v-for="(row, index) in rankList"
              :key="row.userId"
              class="rank-row"
              :class="{ 'is-over': row.overQuota }"
            >
              <div class="rank-main">
                <span class="rank-idx">{{ String(index + 1).padStart(2, '0') }}</span>
                <span class="rank-name" :title="row.nickName || row.userName || row.userId">
                  {{ row.nickName || row.userName || row.userId }}
                </span>
                <el-tag v-if="row.overQuota" size="small" type="danger" disable-transitions>
                  {{ $t('vault.spaces.statusOverQuota') }}
                </el-tag>
                <el-button
                  link
                  icon="FolderOpened"
                  class="rank-go"
                  :aria-label="$t('vault.overview.viewSpaces')"
                  :title="$t('vault.overview.viewSpaces')"
                  @click="goSpaces(row.userName || row.nickName)"
                />
              </div>
              <div class="rank-sub">
                <span class="rank-meta">
                  {{ $t('vault.overview.totalSpaces') }} <b>{{ row.spaceCount }}</b>
                  <em>·</em>
                  {{ $t('vault.spaces.replicas') }} <b>{{ row.replicaCount }}</b>
                </span>
                <span class="rank-size">
                  <b>{{ formatBytes(row.usedBytes) }}</b>
                  <span class="quota-sep"> / {{ row.quotaBytes > 0 ? formatBytes(row.quotaBytes) : $t('vault.quota.unlimited') }}</span>
                </span>
              </div>
              <div class="usage-track" aria-hidden="true">
                <i
                  :class="{ 'is-over': row.overQuota }"
                  :style="{ width: usePercent(row) + '%' }"
                />
              </div>
            </div>
            <div v-if="!rankList.length && !loading" class="panel-empty is-plain">
              <span>{{ $t('common.noData') }}</span>
            </div>
          </div>
        </section>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts" name="VaultOverview">
import * as echarts from 'echarts';
import type { EChartsOption } from 'echarts';
import { DataLine } from '@element-plus/icons-vue';
import { useI18n } from 'vue-i18n';
import ErrorState from '@/components/ErrorState/ErrorState.vue';
import { getVaultOverview, getVaultStorageTop } from '@/api/vault/overview';
import type { VaultAdminOverview, VaultAdminStorageRank } from '@/api/vault/overview/types';
import { classifyRequestError } from '@/utils/errorKind';
import type { ErrorInfo } from '@/utils/errorKind';

const { t } = useI18n();
const router = useRouter();

const MONO = 'ui-monospace, SFMono-Regular, Menlo, monospace';

const loading = ref(true);
const errorInfo = ref<ErrorInfo | null>(null);
const range = ref(30);
const overview = ref<VaultAdminOverview | null>(null);
const rankList = ref<VaultAdminStorageRank[]>([]);
const chartRef = ref<HTMLElement | null>(null);
const themeTick = ref(0);
let chartInstance: echarts.ECharts | null = null;
let themeObserver: MutationObserver | undefined;

const ranges = computed(() => [
  { label: t('vault.overview.range7'), value: 7 },
  { label: t('vault.overview.range30'), value: 30 },
  { label: t('vault.overview.range90'), value: 90 }
]);

const overQuotaCount = computed(() => Number(overview.value?.overQuotaUsers) || 0);

/* ---------- 主题色：跟随浅色 / 暗色令牌 ---------- */
const cssVar = (name: string, fallback: string) => {
  if (typeof window === 'undefined') return fallback;
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
};

const isDarkTheme = computed(() => {
  void themeTick.value;
  return typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
});

/** #rrggbb → rgba()，用于在浅/暗两态下都得到正确的透明度 */
const withAlpha = (hex: string, alpha: number) => {
  const normalized = hex.replace('#', '').trim();
  if (normalized.length !== 6) return hex;
  const r = parseInt(normalized.slice(0, 2), 16);
  const g = parseInt(normalized.slice(2, 4), 16);
  const b = parseInt(normalized.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
};

const palette = computed(() => {
  void themeTick.value;
  const dark = isDarkTheme.value;
  return {
    primary: cssVar('--app-accent-strong', '#1c5a48'),
    soft: cssVar('--app-accent-soft', '#e8f2ec'),
    border: cssVar('--app-surface-border', '#e6ebe7'),
    surface: cssVar('--app-surface-bg', '#ffffff'),
    title: cssVar('--app-text-title', '#15241e'),
    muted: cssVar('--app-text-muted', '#5f7067'),
    success: cssVar('--el-color-success', '#2f9e6b'),
    info: cssVar('--el-color-info', '#64748b'),
    warning: cssVar('--el-color-warning', '#d9a33b'),
    dark
  };
});

/* ---------- 指标格式化 ---------- */
const num = (value?: number | null) => (Number(value) || 0).toLocaleString('en-US');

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

/** 大号读数拆成「数值 + 单位」，让单位以更小的字号跟在数字后 */
const usedDisplay = computed(() => {
  const parts = formatBytes(overview.value?.totalUsedBytes).split(' ');
  return { value: parts[0], unit: parts[1] || '' };
});

/** 活跃文件构成：笔记 / 附件 / 配置，以极细横条的分段比例呈现 */
const fileParts = computed(() => {
  const p = palette.value;
  return [
    { key: 'note', value: Number(overview.value?.noteFiles) || 0, color: p.primary },
    { key: 'asset', value: Number(overview.value?.assetFiles) || 0, color: withAlpha(p.primary, p.dark ? 0.42 : 0.34) },
    { key: 'config', value: Number(overview.value?.configFiles) || 0, color: withAlpha(p.primary, p.dark ? 0.2 : 0.16) }
  ];
});

/** 活跃文件构成读数：笔记 · 附件 · 配置 */
const fileCaption = computed(() =>
  [overview.value?.noteFiles, overview.value?.assetFiles, overview.value?.configFiles]
    .map((value) => num(value))
    .join(' · ')
);

const fileBreakdownLabel = computed(() =>
  t('vault.overview.fileBreakdown', {
    note: num(overview.value?.noteFiles),
    asset: num(overview.value?.assetFiles),
    config: num(overview.value?.configFiles)
  })
);

const usePercent = (row: VaultAdminStorageRank) => {
  if (!row.quotaBytes || row.quotaBytes <= 0) return 0;
  return Math.max(2, Math.min(100, Math.round((row.usedBytes / row.quotaBytes) * 100)));
};

const hasTrend = computed(() => (overview.value?.trend?.length ?? 0) > 0);

const seriesMeta = computed(() => {
  const p = palette.value;
  return [
    { key: 'upsert', label: t('vault.overview.opUpsert'), color: p.primary },
    { key: 'delete', label: t('vault.overview.opDelete'), color: p.success },
    { key: 'rename', label: t('vault.overview.opRename'), color: p.info }
  ];
});

/* ---------- 趋势图 ---------- */
const chartOption = computed<EChartsOption>(() => {
  const p = palette.value;
  const points = overview.value?.trend ?? [];
  const series = seriesMeta.value;
  const values = [
    points.map((item) => item.upsertCount),
    points.map((item) => item.deleteCount),
    points.map((item) => item.renameCount)
  ];
  // 长区间按等距抽稀刻度，并隐藏被抽掉的中间刻度，避免日期标签互相压叠
  const step = Math.max(1, Math.ceil(points.length / 8));
  const interval = step > 1 ? (index: number) => index % step === 0 : 0;

  return {
    animationDuration: 600,
    grid: { left: 4, right: 20, top: 18, bottom: 6, containLabel: true },
    tooltip: {
      trigger: 'axis',
      backgroundColor: p.surface,
      borderColor: p.border,
      borderWidth: 1,
      padding: [9, 12],
      textStyle: { color: p.title, fontSize: 12 },
      extraCssText: 'border-radius:10px;box-shadow:0 10px 24px rgba(20,40,30,.10);',
      axisPointer: { type: 'line', lineStyle: { color: p.border, width: 1 } }
    },
    xAxis: {
      type: 'category',
      data: points.map((item) => item.day.slice(5)),
      boundaryGap: false,
      axisLine: { lineStyle: { color: p.border } },
      axisTick: { show: false },
      axisLabel: {
        color: p.muted,
        fontSize: 11,
        fontFamily: MONO,
        interval,
        hideOverlap: true
      }
    },
    yAxis: {
      type: 'value',
      minInterval: 1,
      splitNumber: 4,
      splitLine: { lineStyle: { color: p.border, width: 1, type: [4, 4] } },
      axisLabel: { color: p.muted, fontSize: 11, fontFamily: MONO }
    },
    series: series.map((item, index) => ({
      name: item.label,
      type: 'line' as const,
      smooth: 0.22,
      symbol: 'circle',
      symbolSize: 6,
      showSymbol: false,
      data: values[index],
      lineStyle: { width: index === 0 ? 2 : 1.5, color: item.color },
      itemStyle: { color: item.color, borderColor: p.surface, borderWidth: 1.5 },
      emphasis: { scale: 1.4, focus: 'series' as const }
    }))
  };
});

const renderChart = () => {
  if (!chartRef.value || !hasTrend.value) return;
  if (!chartInstance) {
    chartInstance = echarts.init(chartRef.value, undefined, { renderer: 'canvas' });
  }
  chartInstance.setOption(chartOption.value, true);
};

const resetChart = () => {
  chartInstance?.dispose();
  chartInstance = null;
  renderChart();
};

/* ---------- 数据加载 ---------- */
const loadOverview = async () => {
  loading.value = true;
  try {
    const res = await getVaultOverview(range.value);
    overview.value = res.data;
    errorInfo.value = null;
    await nextTick();
    renderChart();
  } catch (err) {
    errorInfo.value = classifyRequestError(err);
  } finally {
    loading.value = false;
  }
};

const loadAll = async () => {
  loading.value = true;
  try {
    const [ovRes, rankRes] = await Promise.all([getVaultOverview(range.value), getVaultStorageTop(10)]);
    overview.value = ovRes.data;
    rankList.value = rankRes.data || [];
    errorInfo.value = null;
    await nextTick();
    renderChart();
  } catch (err) {
    errorInfo.value = classifyRequestError(err);
  } finally {
    loading.value = false;
  }
};

const changeRange = (value: number) => {
  if (range.value === value) return;
  range.value = value;
  loadOverview();
};

/* ---------- 导航 ---------- */
const goSpaces = (keyword?: string) => {
  router.push({ path: '/vault/spaces', query: keyword ? { keyword } : undefined });
};

const goAssets = () => {
  router.push({ path: '/vault/assets' });
};

const goFileConfig = () => {
  router.push({ path: '/basics/file-config/index' });
};

const onResize = () => chartInstance?.resize();

onMounted(() => {
  loadAll();
  window.addEventListener('resize', onResize);
  themeObserver = new MutationObserver(() => {
    themeTick.value += 1;
    nextTick(resetChart);
  });
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
});

onBeforeUnmount(() => {
  window.removeEventListener('resize', onResize);
  themeObserver?.disconnect();
  themeObserver = undefined;
  chartInstance?.dispose();
  chartInstance = null;
});
</script>

<style scoped lang="scss">
/* ================= 同步概览 · 指挥带 Cockpit（与首页同一设计语言） ================= */
.vault-overview {
  display: flex;
  flex-direction: column;
  gap: 12px;
  color: var(--app-text-title);
}

/* ---------- 数据带 ---------- */
.band {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr)) 1.2fr;
  overflow: hidden;
  background: var(--app-surface-bg);
  border: 1px solid var(--app-surface-border);
  border-radius: var(--app-radius-base);
  box-shadow: var(--app-shadow-sm);
}

.band-cell {
  position: relative;
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  gap: 8px;
  min-width: 0;
  padding: 15px 18px 14px;
  border-right: 1px solid var(--app-surface-border);

  &:last-child {
    border-right: 0;
  }

  &.is-alert {
    background: linear-gradient(180deg, rgba(180, 83, 75, 0.06), transparent 72%);
  }
}

.lab {
  display: flex;
  align-items: center;
  gap: 6px;
  overflow: hidden;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--app-text-muted);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.dot {
  display: block;
  flex: 0 0 auto;
  width: 5px;
  height: 5px;
  border-radius: 50%;
}

.dot-primary {
  background: var(--app-accent-strong);
}

.dot-success {
  background: var(--el-color-success);
}

.dot-info {
  background: var(--el-color-info);
}

.dot-warning {
  background: var(--el-color-warning);
}

.dot-danger {
  background: var(--el-color-danger);
}

.dot.ring {
  box-shadow: 0 0 0 3px rgba(28, 90, 72, 0.14);
}

.band-row {
  display: flex;
  align-items: flex-end;
  gap: 8px;
  min-width: 0;
}

.band-cell .v {
  flex: 0 0 auto;
  font-size: 28px;
  line-height: 1;
  font-weight: 640;
  letter-spacing: -0.045em;
  color: var(--app-text-title);
  font-variant-numeric: tabular-nums;
}

.band-cell .u {
  overflow: hidden;
  padding-bottom: 3px;
  font-size: 11.5px;
  line-height: 1.3;
  color: var(--app-text-muted);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.band-meta {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 11.5px;
  color: var(--app-text-muted);
  white-space: nowrap;
}

.is-alert .v {
  color: var(--el-color-danger);
}

/* 活跃文件构成：极细分段条 */
.file-bar {
  display: flex;
  gap: 2px;
  width: 100%;
  height: 3px;
  overflow: hidden;
  border-radius: 3px;

  span {
    min-width: 2px;
    height: 100%;
    border-radius: 3px;
    transition: flex-grow 0.3s ease;
  }

  span:only-child {
    flex-grow: 1 !important;
  }
}

/* 附件存储段 */
.storage-cell {
  gap: 10px;
}

.storage-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;

  :deep(.el-tag) {
    max-width: 100%;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
  }

  :deep(.el-tag__content) {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
}

.storage-links {
  display: flex;
  gap: 4px;
  margin-left: -6px;

  :deep(.el-button) {
    color: var(--app-text-muted);
  }

  :deep(.el-button:not(.is-disabled):hover) {
    color: var(--app-accent-strong);
    background: var(--app-accent-soft);
  }
}

/* ---------- 面板 ---------- */
.overview-main {
  display: grid;
  grid-template-columns: minmax(0, 2.05fr) minmax(300px, 1fr);
  gap: 12px;
  align-items: stretch;
}

.panel {
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow: hidden;
  background: var(--app-surface-bg);
  border: 1px solid var(--app-surface-border);
  border-radius: var(--app-radius-base);
  box-shadow: var(--app-shadow-sm);
}

.panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 13px 16px 10px;
  border-bottom: 1px solid var(--app-surface-border);

  .t {
    display: flex;
    align-items: baseline;
    gap: 9px;
    min-width: 0;
  }

  h2 {
    margin: 0;
    font-size: 13.5px;
    font-weight: 620;
    letter-spacing: -0.01em;
    color: var(--app-text-title);
    white-space: nowrap;
  }

  .k {
    overflow: hidden;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 10px;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--app-text-muted);
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .r a {
    font-size: 11.5px;
    font-weight: 600;
    color: var(--app-accent-strong);
    white-space: nowrap;

    &:hover {
      text-decoration: underline;
    }
  }
}

.head-tools {
  display: flex;
  align-items: center;
  gap: 16px;
  flex: 0 0 auto;
}

.legend-inline {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 11px;
  color: var(--app-text-muted);

  span {
    display: flex;
    align-items: center;
    gap: 5px;
    white-space: nowrap;
  }

  i {
    display: block;
    width: 8px;
    height: 2px;
    border-radius: 2px;
  }
}

/* 区间切换：与首页同一段控件外观 */
.seg {
  display: flex;
  padding: 2px;
  background: var(--app-surface-bg);
  border: 1px solid var(--app-surface-border);
  border-radius: 9px;
  box-shadow: var(--app-shadow-sm);

  button {
    height: 26px;
    padding: 0 11px;
    border: 0;
    border-radius: 7px;
    background: transparent;
    font-size: 12px;
    color: var(--app-text-muted);
    cursor: pointer;
    transition:
      background 0.15s ease,
      color 0.15s ease;

    &:hover {
      color: var(--app-text-title);
    }

    &:focus-visible {
      outline: 2px solid var(--app-accent-strong);
      outline-offset: -2px;
    }

    &.on {
      background: var(--app-accent-soft);
      color: var(--app-accent-strong);
      font-weight: 600;
    }
  }
}

/* ---------- 趋势 ---------- */
.trend-body {
  position: relative;
  flex: 1;
  min-height: 306px;
  padding: 6px 14px 12px 6px;
}

.trend-chart {
  width: 100%;
  height: 100%;
  min-height: 288px;
}

/* ---------- 排行 ---------- */
.rank-body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1;
  min-height: 306px;
  padding: 6px 10px 10px;
}

.rank-row {
  padding: 9px 8px 11px;
  border-radius: var(--app-radius-md);
  transition: background 0.15s ease;

  &:hover {
    background: var(--app-elevated-soft-bg);

    .rank-go {
      opacity: 1;
    }
  }

  &:focus-within .rank-go {
    opacity: 1;
  }
}

.rank-main {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.rank-idx {
  flex: 0 0 18px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10.5px;
  color: var(--app-text-muted);
}

.rank-name {
  overflow: hidden;
  font-size: 12.8px;
  font-weight: 550;
  color: var(--app-text-title);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.rank-go {
  margin-left: auto;
  opacity: 0;
  color: var(--app-text-muted);
  transition:
    opacity 0.15s ease,
    color 0.15s ease;

  &:hover {
    color: var(--app-accent-strong);
  }
}

.rank-sub {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 5px;
  padding-left: 26px;
  font-size: 11.5px;
  color: var(--app-text-muted);
}

.rank-meta {
  display: flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;

  b {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-weight: 550;
    color: var(--app-text-title);
  }

  em {
    font-style: normal;
    opacity: 0.6;
  }
}

.rank-size {
  white-space: nowrap;

  b {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11.5px;
    font-weight: 600;
    color: var(--app-text-title);
  }
}

.is-over .rank-main .rank-name,
.is-over .rank-size b {
  color: var(--el-color-danger);
}

.quota-sep {
  font-size: 11px;
  color: var(--app-text-muted);
}

.usage-track {
  height: 3px;
  margin: 8px 0 0 26px;
  overflow: hidden;
  border-radius: 3px;
  background: var(--app-elevated-soft-bg);

  i {
    display: block;
    height: 100%;
    border-radius: 3px;
    background: var(--app-accent-strong);
    opacity: 0.7;
    transition: width 0.3s ease;

    &.is-over {
      background: var(--el-color-danger);
      opacity: 0.85;
    }
  }
}

/* ---------- 空态 ---------- */
.panel-empty {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 240px;
  font-size: 12px;
  color: var(--app-text-muted);

  &.is-plain {
    min-height: 120px;
  }
}

.empty-icon {
  font-size: 22px;
  opacity: 0.5;
}

/* ---------- 响应式 ---------- */
@media (max-width: 1280px) {
  .band {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .band-cell {
    &:nth-child(3n) {
      border-right: 0;
    }

    &:nth-child(-n + 3) {
      border-bottom: 1px solid var(--app-surface-border);
    }
  }
}

@media (max-width: 1100px) {
  .overview-main {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 860px) {
  .band {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .band-cell {
    &:nth-child(3n) {
      border-right: 1px solid var(--app-surface-border);
    }

    &:nth-child(2n) {
      border-right: 0;
    }

    &:nth-child(-n + 4) {
      border-bottom: 1px solid var(--app-surface-border);
    }
  }

  .panel-head {
    flex-wrap: wrap;

    .head-tools {
      width: 100%;
      justify-content: space-between;
    }
  }
}

@media (max-width: 560px) {
  .band {
    grid-template-columns: minmax(0, 1fr);
  }

  .band-cell {
    border-right: 0;
    border-bottom: 1px solid var(--app-surface-border);

    &:last-child {
      border-bottom: 0;
    }
  }

  .legend-inline {
    display: none;
  }
}
</style>