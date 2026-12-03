<template>
  <div class="p-2 vault-publish">
    <!-- 汇总指标带 -->
    <section class="summary-band" v-loading="configLoading && !config">
      <button type="button" class="band-cell" @click="switchTab('shares')">
        <div class="lab"><i class="dot dot-primary" />{{ $t('vault.publish.kpiShares') }}</div>
        <div class="band-row">
          <span class="v">{{ num(config?.activeShareCount) }}</span>
          <span class="u">{{ $t('vault.publish.kpiRevokedShares', { count: num(config?.revokedShareCount) }) }}</span>
        </div>
      </button>

      <button type="button" class="band-cell" @click="switchTab('sites')">
        <div class="lab"><i class="dot dot-success" />{{ $t('vault.publish.kpiSites') }}</div>
        <div class="band-row">
          <span class="v">{{ num(config?.siteCount) }}</span>
          <span class="u">{{ $t('vault.publish.kpiPublicSites', { count: num(config?.publicSiteCount) }) }}</span>
        </div>
      </button>

      <button type="button" class="band-cell" @click="switchTab('sites')">
        <div class="lab"><i class="dot dot-info" />{{ $t('vault.publish.kpiPages') }}</div>
        <div class="band-row">
          <span class="v">{{ num(config?.totalPublishedPages) }}</span>
          <span class="u">{{ $t('vault.publish.kpiTotalViews', { count: num(totalViews) }) }}</span>
        </div>
      </button>

      <button type="button" class="band-cell" @click="switchTab('config')">
        <div class="lab"><i class="dot dot-warning" />{{ $t('vault.publish.kpiBytes') }}</div>
        <div class="band-row">
          <span class="v">{{ bytesDisplay.value }}</span>
          <span class="u">{{ bytesDisplay.unit }}</span>
        </div>
        <div class="band-meta">
          {{ $t('vault.publish.kpiViewsBreakdown', { share: num(config?.totalShareViews), site: num(config?.totalSiteViews) }) }}
        </div>
      </button>
    </section>

    <el-card shadow="hover" class="table-panel">
      <template #header>
        <div class="toolbar-shell">
          <div class="table-heading">
            <span class="panel-kicker">{{ $t('vault.publish.kicker') }}</span>
            <h3>{{ $t('vault.publish.title') }}</h3>
          </div>
          <div class="toolbar-actions">
            <el-tag size="small" :type="config?.shareEnabled ? 'success' : 'info'" disable-transitions>
              {{ $t('vault.publish.tabShares') }}
            </el-tag>
            <el-tag size="small" :type="config?.sitePublishEnabled ? 'success' : 'info'" disable-transitions>
              {{ $t('vault.publish.tabSites') }}
            </el-tag>
          </div>
        </div>
      </template>

      <el-tabs v-model="activeTab" @tab-change="onTabChange">
        <!-- 1. 单篇分享 -->
        <el-tab-pane :label="$t('vault.publish.tabShares')" name="shares">
          <el-form ref="shareQueryFormRef" :model="shareQuery" :inline="true" class="query-form">
            <el-form-item :label="$t('vault.publish.shareKeyword')" prop="keyword">
              <el-input
                v-model="shareQuery.keyword"
                :placeholder="$t('vault.publish.shareKeywordPh')"
                clearable
                style="width: 240px"
                @keyup.enter="searchShares"
              />
            </el-form-item>
            <el-form-item :label="$t('vault.publish.shareStatus')" prop="status">
              <el-select
                v-model="shareQuery.status"
                :placeholder="$t('vault.publish.allStatus')"
                clearable
                style="width: 130px"
                @change="searchShares"
              >
                <el-option :label="$t('vault.publish.statusActive')" value="active" />
                <el-option :label="$t('vault.publish.statusExpired')" value="expired" />
                <el-option :label="$t('vault.publish.statusRevoked')" value="revoked" />
              </el-select>
            </el-form-item>
            <el-form-item :label="$t('vault.publish.passwordFilter')" prop="hasPassword">
              <el-select
                v-model="shareQuery.hasPassword"
                :placeholder="$t('vault.publish.allPassword')"
                clearable
                style="width: 120px"
                @change="searchShares"
              >
                <el-option :label="$t('vault.publish.hasPasswordYes')" :value="true" />
                <el-option :label="$t('vault.publish.hasPasswordNo')" :value="false" />
              </el-select>
            </el-form-item>
            <el-form-item>
              <el-button type="primary" icon="Search" @click="searchShares">{{ $t('common.search') }}</el-button>
              <el-button icon="Refresh" @click="resetShares">{{ $t('common.reset') }}</el-button>
            </el-form-item>
          </el-form>

          <error-state
            v-if="shareErrorInfo"
            :kind="shareErrorInfo.kind"
            :title="shareErrorInfo.title"
            :message="shareErrorInfo.message"
            @retry="loadShares"
          />
          <el-table v-else v-loading="shareLoading && shares.length > 0" :data="shares" class="data-table">
            <el-table-column :label="$t('vault.publish.noteTitle')" min-width="210" :show-overflow-tooltip="true">
              <template #default="{ row }">
                <div class="stack-cell">
                  <span class="primary-line">{{ row.title }}</span>
                  <span class="sub-line">{{ row.sourcePath }}</span>
                </div>
              </template>
            </el-table-column>
            <el-table-column :label="$t('vault.publish.owner')" min-width="155" :show-overflow-tooltip="true">
              <template #default="{ row }">
                <div class="stack-cell">
                  <span class="primary-line">{{ row.nickName || row.userName || row.userId }}</span>
                  <span class="sub-line">{{ row.vaultName || $t('vault.publish.localVaultOnly') }}</span>
                </div>
              </template>
            </el-table-column>
            <el-table-column :label="$t('vault.publish.shareUrl')" min-width="190" :show-overflow-tooltip="true">
              <template #default="{ row }">
                <div class="path-cell">
                  <code class="mono-pill">{{ row.shareUrl }}</code>
                  <el-tooltip v-if="row.hasPassword" :content="$t('vault.publish.protected')" placement="top">
                    <el-icon class="lock-icon"><Lock /></el-icon>
                  </el-tooltip>
                  <el-tooltip :content="$t('common.copy')" placement="top">
                    <el-button
                      link
                      type="primary"
                      icon="CopyDocument"
                      :aria-label="$t('common.copy')"
                      @click="copyPath(row.shareUrl)"
                    />
                  </el-tooltip>
                </div>
              </template>
            </el-table-column>
            <el-table-column :label="$t('vault.publish.shareStatus')" width="96" align="center">
              <template #default="{ row }">
                <el-tag size="small" :type="shareStatusTag(row)">{{ shareStatusLabel(row) }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column :label="$t('vault.publish.views')" width="130" align="center">
              <template #default="{ row }">
                <div class="stack-cell is-center">
                  <span class="primary-line">{{ num(row.viewCount) }}</span>
                  <span class="sub-line">
                    {{ formatBytes(row.sizeBytes) }}
                    <template v-if="row.assetCount > 0"> · {{ $t('vault.publish.assetsCount', { count: row.assetCount }) }}</template>
                  </span>
                </div>
              </template>
            </el-table-column>
            <el-table-column :label="$t('vault.publish.expiresAt')" width="165" align="center">
              <template #default="{ row }">{{ row.expiresAt ? parseTime(row.expiresAt) : $t('vault.publish.permanent') }}</template>
            </el-table-column>
            <el-table-column :label="$t('vault.publish.lastSyncedAt')" width="165" align="center">
              <template #default="{ row }">{{ parseTime(row.lastSyncedAt) || '-' }}</template>
            </el-table-column>
            <el-table-column :label="$t('common.operate')" width="126" align="center" class-name="small-padding fixed-width">
              <template #default="{ row }">
                <el-tooltip :content="$t('vault.publish.preview')" placement="top">
                  <el-button
                    v-hasPermi="['vault:publish:content']"
                    link
                    type="primary"
                    icon="View"
                    :aria-label="$t('vault.publish.preview')"
                    @click="openSharePreview(row)"
                  />
                </el-tooltip>
                <el-tooltip v-if="row.status === '1'" :content="$t('vault.publish.revoke')" placement="top">
                  <el-button
                    v-hasPermi="['vault:publish:remove']"
                    link
                    type="warning"
                    icon="CircleClose"
                    :aria-label="$t('vault.publish.revoke')"
                    @click="handleRevokeShare(row)"
                  />
                </el-tooltip>
                <el-tooltip :content="$t('vault.publish.deleteShare')" placement="top">
                  <el-button
                    v-hasPermi="['vault:publish:remove']"
                    link
                    type="danger"
                    icon="Delete"
                    :aria-label="$t('vault.publish.deleteShare')"
                    @click="handleDeleteShare(row)"
                  />
                </el-tooltip>
              </template>
            </el-table-column>
            <template #empty>
              <table-skeleton v-if="shareLoading" :rows="6" />
              <div v-else class="empty-hint">{{ $t('common.noData') }}</div>
            </template>
          </el-table>
          <pagination
            v-show="shareTotal > 0 && !shareErrorInfo"
            :total="shareTotal"
            v-model:page="shareQuery.pageNum"
            v-model:limit="shareQuery.pageSize"
            @pagination="loadShares"
          />
        </el-tab-pane>

        <!-- 2. 站点发布 -->
        <el-tab-pane :label="$t('vault.publish.tabSites')" name="sites">
          <el-form ref="siteQueryFormRef" :model="siteQuery" :inline="true" class="query-form">
            <el-form-item :label="$t('vault.publish.siteKeyword')" prop="keyword">
              <el-input
                v-model="siteQuery.keyword"
                :placeholder="$t('vault.publish.siteKeywordPh')"
                clearable
                style="width: 240px"
                @keyup.enter="searchSites"
              />
            </el-form-item>
            <el-form-item :label="$t('vault.publish.visibility')" prop="visibility">
              <el-select
                v-model="siteQuery.visibility"
                :placeholder="$t('vault.publish.allVisibility')"
                clearable
                style="width: 140px"
                @change="searchSites"
              >
                <el-option :label="$t('vault.publish.visPublic')" value="public" />
                <el-option :label="$t('vault.publish.visUnlisted')" value="unlisted" />
                <el-option :label="$t('vault.publish.visPrivate')" value="private" />
              </el-select>
            </el-form-item>
            <el-form-item>
              <el-button type="primary" icon="Search" @click="searchSites">{{ $t('common.search') }}</el-button>
              <el-button icon="Refresh" @click="resetSites">{{ $t('common.reset') }}</el-button>
            </el-form-item>
          </el-form>

          <error-state
            v-if="siteErrorInfo"
            :kind="siteErrorInfo.kind"
            :title="siteErrorInfo.title"
            :message="siteErrorInfo.message"
            @retry="loadSites"
          />
          <el-table v-else v-loading="siteLoading && sites.length > 0" :data="sites" class="data-table">
            <el-table-column :label="$t('vault.publish.siteTitle')" min-width="200" :show-overflow-tooltip="true">
              <template #default="{ row }">
                <div class="stack-cell">
                  <span class="primary-line">{{ row.title }}</span>
                  <div class="path-cell">
                    <code class="mono-pill">{{ row.publicUrl }}</code>
                    <el-tooltip v-if="row.hasPassword" :content="$t('vault.publish.protected')" placement="top">
                      <el-icon class="lock-icon"><Lock /></el-icon>
                    </el-tooltip>
                    <el-tooltip :content="$t('common.copy')" placement="top">
                      <el-button
                        link
                        type="primary"
                        icon="CopyDocument"
                        :aria-label="$t('common.copy')"
                        @click="copyPath(row.publicUrl)"
                      />
                    </el-tooltip>
                  </div>
                </div>
              </template>
            </el-table-column>
            <el-table-column :label="$t('vault.publish.owner')" min-width="150" :show-overflow-tooltip="true">
              <template #default="{ row }">
                <div class="stack-cell">
                  <span class="primary-line">{{ row.nickName || row.userName || row.userId }}</span>
                  <span class="sub-line">{{ row.vaultName || $t('vault.publish.localVaultOnly') }}</span>
                </div>
              </template>
            </el-table-column>
            <el-table-column :label="$t('vault.publish.visibility')" width="110" align="center">
              <template #default="{ row }">
                <el-tag size="small" :type="visibilityTagType(row.visibility)">{{ visibilityLabel(row.visibility) }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column :label="$t('vault.publish.customDomain')" min-width="175" :show-overflow-tooltip="true">
              <template #default="{ row }">
                <div v-if="row.customDomain" class="domain-cell">
                  <span>{{ row.customDomain }}</span>
                  <el-tag size="small" :type="row.domainVerified ? 'success' : 'warning'">
                    {{ row.domainVerified ? $t('vault.publish.domainVerified') : $t('vault.publish.domainPending') }}
                  </el-tag>
                </div>
                <span v-else class="sub-line">-</span>
              </template>
            </el-table-column>
            <el-table-column :label="$t('vault.publish.pagesAndBytes')" width="150" align="center">
              <template #default="{ row }">
                <div class="stack-cell is-center">
                  <span class="primary-line">{{ row.publishedCount }} · {{ formatBytes(row.totalBytes) }}</span>
                  <span class="sub-line">{{ $t('vault.publish.views') }} {{ num(row.totalViews) }}</span>
                </div>
              </template>
            </el-table-column>
            <el-table-column :label="$t('vault.publish.lastPublishAt')" width="165" align="center">
              <template #default="{ row }">{{ parseTime(row.lastPublishAt) || '-' }}</template>
            </el-table-column>
            <el-table-column :label="$t('common.operate')" width="132" align="center" class-name="small-padding fixed-width">
              <template #default="{ row }">
                <el-tooltip :content="$t('vault.publish.detail')" placement="top">
                  <el-button
                    v-hasPermi="['vault:publish:query']"
                    link
                    type="primary"
                    icon="View"
                    :aria-label="$t('vault.publish.detail')"
                    @click="openSiteDetail(row)"
                  />
                </el-tooltip>
                <el-tooltip v-if="row.visibility !== 'private'" :content="$t('vault.publish.makePrivate')" placement="top">
                  <el-button
                    v-hasPermi="['vault:publish:manage']"
                    link
                    type="warning"
                    icon="Hide"
                    :aria-label="$t('vault.publish.makePrivate')"
                    @click="handleMakePrivate(row)"
                  />
                </el-tooltip>
                <el-tooltip :content="$t('vault.publish.deleteSite')" placement="top">
                  <el-button
                    v-hasPermi="['vault:publish:remove']"
                    link
                    type="danger"
                    icon="Delete"
                    :aria-label="$t('vault.publish.deleteSite')"
                    @click="handleDeleteSite(row)"
                  />
                </el-tooltip>
              </template>
            </el-table-column>
            <template #empty>
              <table-skeleton v-if="siteLoading" :rows="6" />
              <div v-else class="empty-hint">{{ $t('common.noData') }}</div>
            </template>
          </el-table>
          <pagination
            v-show="siteTotal > 0 && !siteErrorInfo"
            :total="siteTotal"
            v-model:page="siteQuery.pageNum"
            v-model:limit="siteQuery.pageSize"
            @pagination="loadSites"
          />
        </el-tab-pane>

        <!-- 3. 功能开关 -->
        <el-tab-pane :label="$t('vault.publish.tabConfig')" name="config">
          <el-form v-loading="configLoading" :model="configForm" label-width="220px" class="config-form">
            <el-form-item :label="$t('vault.publish.shareEnableLabel')">
              <el-switch v-model="configForm.shareEnabled" />
            </el-form-item>
            <el-form-item :label="$t('vault.publish.siteEnableLabel')">
              <el-switch v-model="configForm.sitePublishEnabled" />
            </el-form-item>
            <el-form-item :label="$t('vault.publish.blockReadLabel')">
              <el-switch v-model="configForm.blockPublicReadWhenDisabled" />
            </el-form-item>
            <el-form-item>
              <el-button
                v-hasPermi="['vault:publish:config']"
                type="primary"
                :loading="configSaving"
                @click="saveConfig"
              >
                {{ $t('vault.publish.saveConfig') }}
              </el-button>
            </el-form-item>
          </el-form>
        </el-tab-pane>
      </el-tabs>
    </el-card>

    <site-detail-drawer
      v-model="drawerOpen"
      :site="activeSite"
      @changed="onDrawerChanged"
      @preview-page="openPagePreview"
    />

    <publish-preview-dialog
      v-model="previewOpen"
      :mode="previewMode"
      :share-id="previewShareId"
      :site-id="previewSiteId"
      :page-id="previewPageId"
    />
  </div>
</template>

<script setup lang="ts" name="VaultPublish">
import { Lock } from '@element-plus/icons-vue';
import { useI18n } from 'vue-i18n';
import ErrorState from '@/components/ErrorState/ErrorState.vue';
import TableSkeleton from '@/components/Skeleton/TableSkeleton.vue';
import {
  deleteVaultShare,
  deleteVaultSite,
  getVaultPublishConfig,
  listVaultShares,
  listVaultSites,
  revokeVaultShare,
  updateVaultPublishConfig,
  updateVaultSiteVisibility
} from '@/api/vault/publish';
import type {
  VaultAdminPublishConfig,
  VaultAdminPublishConfigForm,
  VaultAdminShare,
  VaultAdminShareQuery,
  VaultAdminSite,
  VaultAdminSiteQuery
} from '@/api/vault/publish/types';
import { classifyRequestError } from '@/utils/errorKind';
import type { ErrorInfo } from '@/utils/errorKind';
import { parseTime } from '@/utils/ruoyi';
import PublishPreviewDialog from './publish-preview-dialog.vue';
import SiteDetailDrawer from './site-detail-drawer.vue';

const { t } = useI18n();
const { proxy } = getCurrentInstance() as ComponentInternalInstance;

const activeTab = ref<'shares' | 'sites' | 'config'>('shares');

const configLoading = ref(false);
const configSaving = ref(false);
const config = ref<VaultAdminPublishConfig | null>(null);
const configForm = ref<VaultAdminPublishConfigForm>({
  shareEnabled: false,
  sitePublishEnabled: false,
  blockPublicReadWhenDisabled: true
});

const shareLoading = ref(false);
const shareErrorInfo = ref<ErrorInfo | null>(null);
const shares = ref<VaultAdminShare[]>([]);
const shareTotal = ref(0);
const shareQueryFormRef = ref<ElFormInstance>();
const shareQuery = ref<VaultAdminShareQuery>({
  pageNum: 1,
  pageSize: 20,
  keyword: undefined,
  status: undefined,
  hasPassword: undefined
});

const siteLoading = ref(false);
const siteErrorInfo = ref<ErrorInfo | null>(null);
const sites = ref<VaultAdminSite[]>([]);
const siteTotal = ref(0);
const siteQueryFormRef = ref<ElFormInstance>();
const siteQuery = ref<VaultAdminSiteQuery>({
  pageNum: 1,
  pageSize: 20,
  keyword: undefined,
  visibility: undefined
});

const drawerOpen = ref(false);
const activeSite = ref<VaultAdminSite | null>(null);

const previewOpen = ref(false);
const previewMode = ref<'share' | 'page'>('share');
const previewShareId = ref<string | undefined>(undefined);
const previewSiteId = ref<string | undefined>(undefined);
const previewPageId = ref<string | undefined>(undefined);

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

const totalViews = computed(() => (Number(config.value?.totalShareViews) || 0) + (Number(config.value?.totalSiteViews) || 0));

const bytesDisplay = computed(() => {
  const parts = formatBytes(config.value?.totalBytes).split(' ');
  return { value: parts[0], unit: parts[1] || '' };
});

const shareStatusTag = (raw: any) => {
  const row = raw as VaultAdminShare;
  if (row.status === '0') return 'info';
  if (row.expired) return 'warning';
  return 'success';
};

const shareStatusLabel = (raw: any) => {
  const row = raw as VaultAdminShare;
  if (row.status === '0') return t('vault.publish.statusRevoked');
  if (row.expired) return t('vault.publish.statusExpired');
  return t('vault.publish.statusActive');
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

const loadConfig = async () => {
  configLoading.value = true;
  try {
    const res = await getVaultPublishConfig();
    config.value = res.data;
    configForm.value = {
      shareEnabled: res.data.shareEnabled,
      sitePublishEnabled: res.data.sitePublishEnabled,
      blockPublicReadWhenDisabled: res.data.blockPublicReadWhenDisabled
    };
  } finally {
    configLoading.value = false;
  }
};

const saveConfig = async () => {
  configSaving.value = true;
  try {
    const res = await updateVaultPublishConfig(configForm.value);
    config.value = res.data;
    proxy?.$modal.msgSuccess(t('vault.publish.configSaved'));
  } finally {
    configSaving.value = false;
  }
};

const loadShares = async () => {
  shareLoading.value = true;
  try {
    const res = await listVaultShares(shareQuery.value);
    shares.value = res.data.rows || [];
    shareTotal.value = res.data.total || 0;
    shareErrorInfo.value = null;
  } catch (err) {
    shareErrorInfo.value = classifyRequestError(err);
  } finally {
    shareLoading.value = false;
  }
};

const searchShares = () => {
  shareQuery.value.pageNum = 1;
  loadShares();
};

const resetShares = () => {
  shareQueryFormRef.value?.resetFields();
  shareQuery.value.keyword = undefined;
  shareQuery.value.status = undefined;
  shareQuery.value.hasPassword = undefined;
  searchShares();
};

const loadSites = async () => {
  siteLoading.value = true;
  try {
    const res = await listVaultSites(siteQuery.value);
    sites.value = res.data.rows || [];
    siteTotal.value = res.data.total || 0;
    siteErrorInfo.value = null;
  } catch (err) {
    siteErrorInfo.value = classifyRequestError(err);
  } finally {
    siteLoading.value = false;
  }
};

const searchSites = () => {
  siteQuery.value.pageNum = 1;
  loadSites();
};

const resetSites = () => {
  siteQueryFormRef.value?.resetFields();
  siteQuery.value.keyword = undefined;
  siteQuery.value.visibility = undefined;
  searchSites();
};

const switchTab = (name: 'shares' | 'sites' | 'config') => {
  if (activeTab.value === name) return;
  activeTab.value = name;
  onTabChange(name);
};

const onTabChange = (name: string | number) => {
  if (name === 'shares') loadShares();
  else if (name === 'sites') loadSites();
  else if (name === 'config') loadConfig();
};

const copyPath = async (value: string) => {
  if (!value) return;
  await navigator.clipboard?.writeText(value);
  proxy?.$modal.msgSuccess(t('vault.publish.copySuccess'));
};

const openSharePreview = (raw: any) => {
  const row = raw as VaultAdminShare;
  previewMode.value = 'share';
  previewShareId.value = row.shareId;
  previewSiteId.value = undefined;
  previewPageId.value = undefined;
  previewOpen.value = true;
};

const openPagePreview = (payload: { siteId: string; pageId: string }) => {
  previewMode.value = 'page';
  previewShareId.value = undefined;
  previewSiteId.value = payload.siteId;
  previewPageId.value = payload.pageId;
  previewOpen.value = true;
};

const handleRevokeShare = async (raw: any) => {
  const row = raw as VaultAdminShare;
  try {
    await ElMessageBox.confirm(t('vault.publish.revokeConfirm', { title: row.title }), t('common.warning'), {
      confirmButtonText: t('common.confirm'),
      cancelButtonText: t('common.cancel'),
      confirmButtonClass: 'el-button--danger',
      type: 'warning'
    });
    await revokeVaultShare(row.shareId);
    proxy?.$modal.msgSuccess(t('vault.publish.revokeSuccess'));
    await Promise.all([loadShares(), loadConfig()]);
  } catch {
    // cancelled
  }
};

const handleDeleteShare = async (raw: any) => {
  const row = raw as VaultAdminShare;
  try {
    await ElMessageBox.confirm(t('vault.publish.deleteShareConfirm', { title: row.title }), t('common.warning'), {
      confirmButtonText: t('common.confirm'),
      cancelButtonText: t('common.cancel'),
      confirmButtonClass: 'el-button--danger',
      type: 'warning'
    });
    await deleteVaultShare(row.shareId);
    proxy?.$modal.msgSuccess(t('vault.publish.deleteShareSuccess'));
    await Promise.all([loadShares(), loadConfig()]);
  } catch {
    // cancelled
  }
};

const openSiteDetail = (raw: any) => {
  activeSite.value = raw as VaultAdminSite;
  drawerOpen.value = true;
};

const handleMakePrivate = async (raw: any) => {
  const row = raw as VaultAdminSite;
  try {
    await ElMessageBox.confirm(t('vault.publish.makePrivateConfirm', { title: row.title }), t('common.warning'), {
      confirmButtonText: t('common.confirm'),
      cancelButtonText: t('common.cancel'),
      confirmButtonClass: 'el-button--warning',
      type: 'warning'
    });
    await updateVaultSiteVisibility(row.siteId, 'private');
    proxy?.$modal.msgSuccess(t('vault.publish.visibilityUpdated'));
    await Promise.all([loadSites(), loadConfig()]);
  } catch {
    // cancelled
  }
};

const handleDeleteSite = async (raw: any) => {
  const row = raw as VaultAdminSite;
  try {
    const { value } = await ElMessageBox.prompt(
      t('vault.publish.deleteSiteConfirm', { title: row.title, slug: row.slug }),
      t('vault.publish.deleteSiteTitle'),
      {
        confirmButtonText: t('common.confirm'),
        cancelButtonText: t('common.cancel'),
        confirmButtonClass: 'el-button--danger',
        type: 'warning',
        inputPlaceholder: row.slug,
        inputValidator: (input) => (input?.trim() === row.slug ? true : t('vault.publish.deleteSiteMismatch'))
      }
    );
    if (value?.trim() !== row.slug) return;
    await deleteVaultSite(row.siteId);
    proxy?.$modal.msgSuccess(t('vault.publish.deleteSiteSuccess'));
    if (activeSite.value?.siteId === row.siteId) {
      drawerOpen.value = false;
    }
    await Promise.all([loadSites(), loadConfig()]);
  } catch {
    // cancelled
  }
};

const onDrawerChanged = async () => {
  await Promise.all([loadSites(), loadConfig()]);
};

onMounted(() => {
  loadConfig();
  loadShares();
});
</script>

<style scoped lang="scss">
.vault-publish {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.summary-band {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}

@media (max-width: 1100px) {
  .summary-band {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.band-cell {
  text-align: left;
  background: var(--app-surface-bg, var(--el-bg-color));
  border: 1px solid var(--app-surface-border, var(--el-border-color-lighter));
  border-radius: 10px;
  padding: 14px 16px;
  cursor: pointer;
  transition: border-color 0.16s ease, box-shadow 0.16s ease;

  &:hover {
    border-color: var(--el-color-primary-light-5);
    box-shadow: 0 4px 14px rgba(15, 35, 25, 0.05);
  }
}

.lab {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
  margin-bottom: 6px;
}

.dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  display: inline-block;

  &.dot-primary {
    background: var(--el-color-primary);
  }
  &.dot-success {
    background: var(--el-color-success);
  }
  &.dot-info {
    background: var(--el-color-info);
  }
  &.dot-warning {
    background: var(--el-color-warning);
  }
}

.band-row {
  display: flex;
  align-items: baseline;
  gap: 8px;

  .v {
    font-size: 22px;
    font-weight: 600;
    color: var(--el-text-color-primary);
    font-variant-numeric: tabular-nums;
  }

  .u {
    font-size: 12px;
    color: var(--el-text-color-secondary);
  }
}

.band-meta {
  margin-top: 4px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.toolbar-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.stack-cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;

  &.is-center {
    align-items: center;
  }
}

.primary-line {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sub-line {
  font-size: 12px;
  color: var(--el-text-color-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.path-cell {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
}

.mono-pill {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--el-fill-color-light);
  color: var(--el-text-color-primary);
}

.lock-icon {
  color: var(--el-color-warning);
  flex-shrink: 0;
}

.domain-cell {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.query-form {
  margin-bottom: 14px;
}

.config-form {
  max-width: 560px;
  padding: 8px 0;
}

.empty-hint {
  padding: 24px 0;
  color: var(--el-text-color-secondary);
}
</style>
