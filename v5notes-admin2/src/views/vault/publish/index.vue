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
            <el-tag size="small" :type="config?.reviewEnabled ? 'warning' : 'info'" disable-transitions>
              {{ $t('vault.publish.tabReviews') }}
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
            <el-table-column :label="$t('vault.publish.owner')" min-width="165" :show-overflow-tooltip="true">
              <template #default="{ row }">
                <div class="stack-cell">
                  <div class="owner-line">
                    <span class="primary-line">{{ row.nickName || row.userName || row.userId }}</span>
                    <el-tag v-if="row.userPublishBanned" size="small" type="danger">{{ $t('vault.publish.userBannedTag') }}</el-tag>
                  </div>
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
            <el-table-column :label="$t('vault.publish.reviewStatus')" width="96" align="center">
              <template #default="{ row }">
                <el-tooltip v-if="row.reviewRemark" :content="row.reviewRemark" placement="top">
                  <el-tag size="small" :type="reviewTagType(row.reviewStatus)">{{ reviewLabel(row.reviewStatus) }}</el-tag>
                </el-tooltip>
                <el-tag v-else size="small" :type="reviewTagType(row.reviewStatus)">{{ reviewLabel(row.reviewStatus) }}</el-tag>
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
            <el-table-column :label="$t('common.operate')" width="156" align="center" class-name="small-padding fixed-width">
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
                <el-tooltip :content="row.userPublishBanned ? $t('vault.publish.unbanUser') : $t('vault.publish.banUser')" placement="top">
                  <el-button
                    v-hasPermi="['vault:publish:manage']"
                    link
                    :type="row.userPublishBanned ? 'success' : 'danger'"
                    :icon="row.userPublishBanned ? 'Unlock' : 'Lock'"
                    :aria-label="row.userPublishBanned ? $t('vault.publish.unbanUser') : $t('vault.publish.banUser')"
                    @click="handleToggleUserBan(row.userId, row.nickName || row.userName || row.userId, Boolean(row.userPublishBanned))"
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
            <el-table-column :label="$t('vault.publish.owner')" min-width="165" :show-overflow-tooltip="true">
              <template #default="{ row }">
                <div class="stack-cell">
                  <div class="owner-line">
                    <span class="primary-line">{{ row.nickName || row.userName || row.userId }}</span>
                    <el-tag v-if="row.userPublishBanned" size="small" type="danger">{{ $t('vault.publish.userBannedTag') }}</el-tag>
                  </div>
                  <span class="sub-line">{{ row.vaultName || $t('vault.publish.localVaultOnly') }}</span>
                </div>
              </template>
            </el-table-column>
            <el-table-column :label="$t('vault.publish.visibility')" width="110" align="center">
              <template #default="{ row }">
                <el-tag size="small" :type="visibilityTagType(row.visibility)">{{ visibilityLabel(row.visibility) }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column :label="$t('vault.publish.reviewStatus')" width="96" align="center">
              <template #default="{ row }">
                <el-tooltip v-if="row.reviewRemark" :content="row.reviewRemark" placement="top">
                  <el-tag size="small" :type="reviewTagType(row.reviewStatus)">{{ reviewLabel(row.reviewStatus) }}</el-tag>
                </el-tooltip>
                <el-tag v-else size="small" :type="reviewTagType(row.reviewStatus)">{{ reviewLabel(row.reviewStatus) }}</el-tag>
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
            <el-table-column :label="$t('common.operate')" width="162" align="center" class-name="small-padding fixed-width">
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
                <el-tooltip :content="row.userPublishBanned ? $t('vault.publish.unbanUser') : $t('vault.publish.banUser')" placement="top">
                  <el-button
                    v-hasPermi="['vault:publish:manage']"
                    link
                    :type="row.userPublishBanned ? 'success' : 'danger'"
                    :icon="row.userPublishBanned ? 'Unlock' : 'Lock'"
                    :aria-label="row.userPublishBanned ? $t('vault.publish.unbanUser') : $t('vault.publish.banUser')"
                    @click="handleToggleUserBan(row.userId, row.nickName || row.userName || row.userId, Boolean(row.userPublishBanned))"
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

        <!-- 3. 待审批 -->
        <el-tab-pane name="reviews">
          <template #label>
            <span class="tab-badge-label">
              {{ $t('vault.publish.tabReviews') }}
              <el-badge v-if="(config?.pendingReviewCount || 0) > 0" :value="config?.pendingReviewCount" :max="99" class="tab-badge" />
            </span>
          </template>

          <el-form ref="reviewQueryFormRef" :model="reviewQuery" :inline="true" class="query-form">
            <el-form-item :label="$t('vault.publish.shareKeyword')" prop="keyword">
              <el-input
                v-model="reviewQuery.keyword"
                :placeholder="$t('vault.publish.reviewKeywordPh')"
                clearable
                style="width: 240px"
                @keyup.enter="searchReviews"
              />
            </el-form-item>
            <el-form-item :label="$t('vault.publish.reviewType')" prop="ownerType">
              <el-select
                v-model="reviewQuery.ownerType"
                :placeholder="$t('vault.publish.reviewTypeAll')"
                clearable
                style="width: 130px"
                @change="searchReviews"
              >
                <el-option :label="$t('vault.publish.reviewTypeShare')" value="share" />
                <el-option :label="$t('vault.publish.reviewTypeSite')" value="site" />
              </el-select>
            </el-form-item>
            <el-form-item :label="$t('vault.publish.reviewStatus')" prop="reviewStatus">
              <el-select
                v-model="reviewQuery.reviewStatus"
                :placeholder="$t('vault.publish.reviewAll')"
                clearable
                style="width: 130px"
                @change="searchReviews"
              >
                <el-option :label="$t('vault.publish.reviewPending')" value="pending" />
                <el-option :label="$t('vault.publish.reviewRejected')" value="rejected" />
                <el-option :label="$t('vault.publish.reviewApproved')" value="approved" />
              </el-select>
            </el-form-item>
            <el-form-item>
              <el-button type="primary" icon="Search" @click="searchReviews">{{ $t('common.search') }}</el-button>
              <el-button icon="Refresh" @click="resetReviews">{{ $t('common.reset') }}</el-button>
            </el-form-item>
          </el-form>

          <error-state
            v-if="reviewErrorInfo"
            :kind="reviewErrorInfo.kind"
            :title="reviewErrorInfo.title"
            :message="reviewErrorInfo.message"
            @retry="loadReviews"
          />
          <el-table v-else v-loading="reviewLoading && reviews.length > 0" :data="reviews" class="data-table">
            <el-table-column :label="$t('vault.publish.reviewType')" width="110" align="center">
              <template #default="{ row }">
                <el-tag size="small" :type="row.ownerType === 'site' ? 'primary' : 'info'">
                  {{ row.ownerType === 'site' ? $t('vault.publish.reviewTypeSite') : $t('vault.publish.reviewTypeShare') }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column :label="$t('vault.publish.noteTitle')" min-width="220" :show-overflow-tooltip="true">
              <template #default="{ row }">
                <div class="stack-cell">
                  <span class="primary-line">{{ row.title }}</span>
                  <span class="sub-line">{{ row.targetRef }}</span>
                </div>
              </template>
            </el-table-column>
            <el-table-column :label="$t('vault.publish.owner')" min-width="145" :show-overflow-tooltip="true">
              <template #default="{ row }">{{ row.nickName || row.userName || row.userId }}</template>
            </el-table-column>
            <el-table-column :label="$t('vault.publish.reviewStatus')" width="100" align="center">
              <template #default="{ row }">
                <el-tooltip v-if="row.reviewRemark" :content="row.reviewRemark" placement="top">
                  <el-tag size="small" :type="reviewTagType(row.reviewStatus)">{{ reviewLabel(row.reviewStatus) }}</el-tag>
                </el-tooltip>
                <el-tag v-else size="small" :type="reviewTagType(row.reviewStatus)">{{ reviewLabel(row.reviewStatus) }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column :label="$t('vault.publish.pagesAndBytes')" width="145" align="center">
              <template #default="{ row }">
                <div class="stack-cell is-center">
                  <span class="primary-line">{{ row.publishedCount }} · {{ formatBytes(row.sizeBytes) }}</span>
                  <span v-if="row.assetCount > 0" class="sub-line">{{ $t('vault.publish.assetsCount', { count: row.assetCount }) }}</span>
                </div>
              </template>
            </el-table-column>
            <el-table-column :label="$t('vault.publish.submittedAt')" width="165" align="center">
              <template #default="{ row }">{{ parseTime(row.submittedAt) || '-' }}</template>
            </el-table-column>
            <el-table-column :label="$t('common.operate')" width="136" align="center" class-name="small-padding fixed-width">
              <template #default="{ row }">
                <el-tooltip :content="$t('vault.publish.preview')" placement="top">
                  <el-button
                    v-hasPermi="['vault:publish:content']"
                    link
                    type="primary"
                    icon="View"
                    :aria-label="$t('vault.publish.preview')"
                    @click="openReviewTarget(row)"
                  />
                </el-tooltip>
                <el-tooltip v-if="row.reviewStatus !== 'approved'" :content="$t('vault.publish.approve')" placement="top">
                  <el-button
                    v-hasPermi="['vault:publish:review']"
                    link
                    type="success"
                    icon="Select"
                    :aria-label="$t('vault.publish.approve')"
                    @click="handleApproveReview(row)"
                  />
                </el-tooltip>
                <el-tooltip v-if="row.reviewStatus !== 'rejected'" :content="$t('vault.publish.reject')" placement="top">
                  <el-button
                    v-hasPermi="['vault:publish:review']"
                    link
                    type="danger"
                    icon="CloseBold"
                    :aria-label="$t('vault.publish.reject')"
                    @click="handleRejectReview(row)"
                  />
                </el-tooltip>
              </template>
            </el-table-column>
            <template #empty>
              <table-skeleton v-if="reviewLoading" :rows="6" />
              <div v-else class="empty-hint">{{ $t('common.noData') }}</div>
            </template>
          </el-table>
          <pagination
            v-show="reviewTotal > 0 && !reviewErrorInfo"
            :total="reviewTotal"
            v-model:page="reviewQuery.pageNum"
            v-model:limit="reviewQuery.pageSize"
            @pagination="loadReviews"
          />
        </el-tab-pane>

        <!-- 4. 内容举报 -->
        <el-tab-pane name="reports">
          <template #label>
            <span class="tab-badge-label">
              {{ $t('vault.publish.tabReports') }}
              <el-badge v-if="(config?.pendingReportCount || 0) > 0" :value="config?.pendingReportCount" :max="99" class="tab-badge" />
            </span>
          </template>

          <el-form ref="reportQueryFormRef" :model="reportQuery" :inline="true" class="query-form">
            <el-form-item :label="$t('vault.publish.shareKeyword')" prop="keyword">
              <el-input
                v-model="reportQuery.keyword"
                :placeholder="$t('vault.publish.reportKeywordPh')"
                clearable
                style="width: 240px"
                @keyup.enter="searchReports"
              />
            </el-form-item>
            <el-form-item :label="$t('vault.publish.reportStatus')" prop="status">
              <el-select
                v-model="reportQuery.status"
                :placeholder="$t('vault.publish.allStatus')"
                clearable
                style="width: 120px"
                @change="searchReports"
              >
                <el-option :label="$t('vault.publish.reportPending')" value="pending" />
                <el-option :label="$t('vault.publish.reportResolved')" value="resolved" />
                <el-option :label="$t('vault.publish.reportIgnored')" value="ignored" />
              </el-select>
            </el-form-item>
            <el-form-item :label="$t('vault.publish.reportReason')" prop="reasonType">
              <el-select
                v-model="reportQuery.reasonType"
                :placeholder="$t('vault.publish.reportReasonAll')"
                clearable
                style="width: 130px"
                @change="searchReports"
              >
                <el-option :label="$t('vault.publish.reasonIllegal')" value="illegal" />
                <el-option :label="$t('vault.publish.reasonPorn')" value="porn" />
                <el-option :label="$t('vault.publish.reasonScam')" value="scam" />
                <el-option :label="$t('vault.publish.reasonCopyright')" value="copyright" />
                <el-option :label="$t('vault.publish.reasonOther')" value="other" />
              </el-select>
            </el-form-item>
            <el-form-item>
              <el-button type="primary" icon="Search" @click="searchReports">{{ $t('common.search') }}</el-button>
              <el-button icon="Refresh" @click="resetReports">{{ $t('common.reset') }}</el-button>
            </el-form-item>
          </el-form>

          <error-state
            v-if="reportErrorInfo"
            :kind="reportErrorInfo.kind"
            :title="reportErrorInfo.title"
            :message="reportErrorInfo.message"
            @retry="loadReports"
          />
          <el-table v-else v-loading="reportLoading && reports.length > 0" :data="reports" class="data-table">
            <el-table-column :label="$t('vault.publish.reportTarget')" min-width="220" :show-overflow-tooltip="true">
              <template #default="{ row }">
                <div class="stack-cell">
                  <div class="owner-line">
                    <el-tag size="small" :type="row.ownerType === 'site' ? 'primary' : 'info'">
                      {{ row.ownerType === 'site' ? $t('vault.publish.reviewTypeSite') : $t('vault.publish.reviewTypeShare') }}
                    </el-tag>
                    <span class="primary-line">{{ row.targetTitle || row.ownerId }}</span>
                  </div>
                  <span class="sub-line">{{ row.pagePath || row.targetRef || '-' }}</span>
                </div>
              </template>
            </el-table-column>
            <el-table-column :label="$t('vault.publish.owner')" min-width="155" :show-overflow-tooltip="true">
              <template #default="{ row }">
                <div class="owner-line">
                  <span class="primary-line">{{ row.authorNickName || row.authorUserName || row.authorUserId || '-' }}</span>
                  <el-tag v-if="row.authorPublishBanned" size="small" type="danger">{{ $t('vault.publish.userBannedTag') }}</el-tag>
                </div>
              </template>
            </el-table-column>
            <el-table-column :label="$t('vault.publish.reportReason')" width="110" align="center">
              <template #default="{ row }">
                <el-tag size="small" type="danger">{{ reportReasonLabel(row.reasonType) }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column :label="$t('vault.publish.reportDetail')" min-width="210" :show-overflow-tooltip="true">
              <template #default="{ row }">
                <div class="stack-cell">
                  <span class="primary-line">{{ row.description || '-' }}</span>
                  <span class="sub-line">IP: {{ row.reporterIp || '-' }}</span>
                </div>
              </template>
            </el-table-column>
            <el-table-column :label="$t('vault.publish.reportStatus')" width="100" align="center">
              <template #default="{ row }">
                <el-tag size="small" :type="reportStatusTag(row.status)">{{ reportStatusLabel(row.status) }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column :label="$t('vault.publish.reportTime')" width="165" align="center">
              <template #default="{ row }">{{ parseTime(row.createTime) || '-' }}</template>
            </el-table-column>
            <el-table-column :label="$t('common.operate')" width="168" align="center" class-name="small-padding fixed-width">
              <template #default="{ row }">
                <el-tooltip :content="$t('vault.publish.preview')" placement="top">
                  <el-button
                    v-hasPermi="['vault:publish:content']"
                    link
                    type="primary"
                    icon="View"
                    :aria-label="$t('vault.publish.preview')"
                    @click="openReportTarget(row)"
                  />
                </el-tooltip>
                <template v-if="row.status === 'pending'">
                  <el-tooltip :content="$t('vault.publish.reportIgnore')" placement="top">
                    <el-button
                      v-hasPermi="['vault:publish:report']"
                      link
                      type="info"
                      icon="Close"
                      :aria-label="$t('vault.publish.reportIgnore')"
                      @click="handleReportAction(row, 'ignore')"
                    />
                  </el-tooltip>
                  <el-tooltip :content="$t('vault.publish.reportTakedown')" placement="top">
                    <el-button
                      v-hasPermi="['vault:publish:report']"
                      link
                      type="warning"
                      icon="CircleClose"
                      :aria-label="$t('vault.publish.reportTakedown')"
                      @click="handleReportAction(row, 'takedown')"
                    />
                  </el-tooltip>
                  <el-tooltip :content="$t('vault.publish.reportTakedownAndBan')" placement="top">
                    <el-button
                      v-hasPermi="['vault:publish:report']"
                      link
                      type="danger"
                      icon="Lock"
                      :aria-label="$t('vault.publish.reportTakedownAndBan')"
                      @click="handleReportAction(row, 'takedown_and_ban')"
                    />
                  </el-tooltip>
                </template>
              </template>
            </el-table-column>
            <template #empty>
              <table-skeleton v-if="reportLoading" :rows="6" />
              <div v-else class="empty-hint">{{ $t('common.noData') }}</div>
            </template>
          </el-table>
          <pagination
            v-show="reportTotal > 0 && !reportErrorInfo"
            :total="reportTotal"
            v-model:page="reportQuery.pageNum"
            v-model:limit="reportQuery.pageSize"
            @pagination="loadReports"
          />
        </el-tab-pane>

        <!-- 5. 敏感词库 -->
        <el-tab-pane :label="$t('vault.publish.tabWords')" name="words">
          <el-form ref="wordQueryFormRef" :model="wordQuery" :inline="true" class="query-form">
            <el-form-item :label="$t('vault.publish.shareKeyword')" prop="keyword">
              <el-input
                v-model="wordQuery.keyword"
                :placeholder="$t('vault.publish.wordKeywordPh')"
                clearable
                style="width: 210px"
                @keyup.enter="searchWords"
              />
            </el-form-item>
            <el-form-item :label="$t('vault.publish.wordAction')" prop="action">
              <el-select
                v-model="wordQuery.action"
                :placeholder="$t('vault.publish.wordActionAll')"
                clearable
                style="width: 130px"
                @change="searchWords"
              >
                <el-option :label="$t('vault.publish.wordActionBlock')" value="block" />
                <el-option :label="$t('vault.publish.wordActionReview')" value="review" />
              </el-select>
            </el-form-item>
            <el-form-item :label="$t('vault.publish.wordCategory')" prop="category">
              <el-select
                v-model="wordQuery.category"
                :placeholder="$t('vault.publish.wordCategoryAll')"
                clearable
                style="width: 120px"
                @change="searchWords"
              >
                <el-option :label="$t('vault.publish.wordCatIllegal')" value="illegal" />
                <el-option :label="$t('vault.publish.wordCatPorn')" value="porn" />
                <el-option :label="$t('vault.publish.wordCatScam')" value="scam" />
                <el-option :label="$t('vault.publish.wordCatAbuse')" value="abuse" />
                <el-option :label="$t('vault.publish.wordCatGeneral')" value="general" />
              </el-select>
            </el-form-item>
            <el-form-item :label="$t('vault.publish.wordEnabled')" prop="enabled">
              <el-select
                v-model="wordQuery.enabled"
                :placeholder="$t('vault.publish.wordEnabledAll')"
                clearable
                style="width: 110px"
                @change="searchWords"
              >
                <el-option :label="$t('vault.publish.wordEnabledYes')" :value="true" />
                <el-option :label="$t('vault.publish.wordEnabledNo')" :value="false" />
              </el-select>
            </el-form-item>
            <el-form-item>
              <el-button type="primary" icon="Search" @click="searchWords">{{ $t('common.search') }}</el-button>
              <el-button icon="Refresh" @click="resetWords">{{ $t('common.reset') }}</el-button>
              <el-button v-hasPermi="['vault:publish:config']" type="primary" plain icon="Plus" @click="openWordDialog()">
                {{ $t('vault.publish.wordAdd') }}
              </el-button>
              <el-button v-hasPermi="['vault:publish:config']" plain icon="Upload" @click="openBatchDialog">
                {{ $t('vault.publish.wordBatchImport') }}
              </el-button>
            </el-form-item>
          </el-form>

          <error-state
            v-if="wordErrorInfo"
            :kind="wordErrorInfo.kind"
            :title="wordErrorInfo.title"
            :message="wordErrorInfo.message"
            @retry="loadWords"
          />
          <el-table v-else v-loading="wordLoading && words.length > 0" :data="words" class="data-table">
            <el-table-column :label="$t('vault.publish.wordText')" min-width="180" :show-overflow-tooltip="true">
              <template #default="{ row }">
                <span class="primary-line">{{ row.word }}</span>
              </template>
            </el-table-column>
            <el-table-column :label="$t('vault.publish.wordAction')" width="120" align="center">
              <template #default="{ row }">
                <el-tag size="small" :type="row.action === 'review' ? 'warning' : 'danger'">
                  {{ row.action === 'review' ? $t('vault.publish.wordActionReview') : $t('vault.publish.wordActionBlock') }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column :label="$t('vault.publish.wordCategory')" width="110" align="center">
              <template #default="{ row }">
                <el-tag size="small" type="info">{{ wordCategoryLabel(row.category) }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column :label="$t('vault.publish.wordEnabled')" width="100" align="center">
              <template #default="{ row }">
                <el-switch
                  :model-value="row.enabled"
                  @change="(val: string | number | boolean) => handleToggleWordEnabled(row, Boolean(val))"
                />
              </template>
            </el-table-column>
            <el-table-column :label="$t('vault.publish.wordRemark')" min-width="180" :show-overflow-tooltip="true">
              <template #default="{ row }">{{ row.remark || '-' }}</template>
            </el-table-column>
            <el-table-column :label="$t('vault.publish.lastSyncedAt')" width="165" align="center">
              <template #default="{ row }">{{ parseTime(row.updateTime || row.createTime) || '-' }}</template>
            </el-table-column>
            <el-table-column :label="$t('common.operate')" width="110" align="center" class-name="small-padding fixed-width">
              <template #default="{ row }">
                <el-tooltip :content="$t('common.edit')" placement="top">
                  <el-button
                    v-hasPermi="['vault:publish:config']"
                    link
                    type="primary"
                    icon="Edit"
                    :aria-label="$t('common.edit')"
                    @click="openWordDialog(row)"
                  />
                </el-tooltip>
                <el-tooltip :content="$t('common.delete')" placement="top">
                  <el-button
                    v-hasPermi="['vault:publish:config']"
                    link
                    type="danger"
                    icon="Delete"
                    :aria-label="$t('common.delete')"
                    @click="handleDeleteWord(row)"
                  />
                </el-tooltip>
              </template>
            </el-table-column>
            <template #empty>
              <table-skeleton v-if="wordLoading" :rows="6" />
              <div v-else class="empty-hint">{{ $t('common.noData') }}</div>
            </template>
          </el-table>
          <pagination
            v-show="wordTotal > 0 && !wordErrorInfo"
            :total="wordTotal"
            v-model:page="wordQuery.pageNum"
            v-model:limit="wordQuery.pageSize"
            @pagination="loadWords"
          />
        </el-tab-pane>

        <!-- 6. 功能开关 -->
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
            <el-form-item :label="$t('vault.publish.reviewEnableLabel')">
              <el-switch v-model="configForm.reviewEnabled" />
            </el-form-item>
            <el-form-item :label="$t('vault.publish.reviewNotifyEmailLabel')">
              <el-input
                v-model="configForm.reviewNotifyAdminEmail"
                :placeholder="$t('vault.publish.reviewNotifyEmailPh')"
                clearable
              />
            </el-form-item>
            <el-form-item :label="$t('vault.publish.adminBaseUrlLabel')">
              <el-input
                v-model="configForm.adminBaseUrl"
                :placeholder="$t('vault.publish.adminBaseUrlPh')"
                clearable
              />
            </el-form-item>
            <el-form-item :label="$t('vault.publish.allowedAssetMimesLabel')">
              <el-input
                v-model="configForm.allowedAssetMimes"
                type="textarea"
                :rows="2"
                :placeholder="$t('vault.publish.allowedAssetMimesPh')"
              />
            </el-form-item>
            <el-form-item :label="$t('vault.publish.sensitiveWordEnableLabel')">
              <el-switch v-model="configForm.sensitiveWordEnabled" />
            </el-form-item>
            <el-form-item :label="$t('vault.publish.disclaimerZhLabel')">
              <el-input
                v-model="configForm.disclaimerZh"
                :placeholder="$t('vault.publish.disclaimerZhPh')"
                maxlength="500"
                clearable
              />
            </el-form-item>
            <el-form-item :label="$t('vault.publish.disclaimerEnLabel')">
              <el-input
                v-model="configForm.disclaimerEn"
                :placeholder="$t('vault.publish.disclaimerEnPh')"
                maxlength="500"
                clearable
              />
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
      @reviewed="onReviewed"
    />

    <el-dialog v-model="banDialogOpen" :title="$t('vault.publish.banDialogTitle')" width="460px" destroy-on-close>
      <el-form :model="banForm" label-position="top">
        <el-form-item :label="$t('vault.publish.owner')">
          <el-tag type="info">{{ banTargetName }}</el-tag>
        </el-form-item>
        <el-form-item :label="$t('vault.publish.banReasonLabel')" required>
          <el-input
            v-model="banForm.reason"
            type="textarea"
            :rows="3"
            :placeholder="$t('vault.publish.banReasonPh')"
            maxlength="500"
            show-word-limit
          />
        </el-form-item>
        <el-form-item>
          <el-checkbox v-model="banForm.takedownExisting">{{ $t('vault.publish.banTakedownLabel') }}</el-checkbox>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="banDialogOpen = false">{{ $t('common.cancel') }}</el-button>
        <el-button type="danger" :loading="banSubmitting" @click="submitUserBan">{{ $t('common.confirm') }}</el-button>
      </template>
    </el-dialog>

    <el-dialog
      v-model="wordDialogOpen"
      :title="wordEditingId ? $t('vault.publish.wordEdit') : $t('vault.publish.wordAdd')"
      width="460px"
      destroy-on-close
    >
      <el-form :model="wordForm" label-position="top">
        <el-form-item :label="$t('vault.publish.wordText')" required>
          <el-input v-model="wordForm.word" :placeholder="$t('vault.publish.wordTextPh')" maxlength="128" />
        </el-form-item>
        <el-form-item :label="$t('vault.publish.wordAction')">
          <el-radio-group v-model="wordForm.action">
            <el-radio value="block">{{ $t('vault.publish.wordActionBlock') }}</el-radio>
            <el-radio value="review">{{ $t('vault.publish.wordActionReview') }}</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item :label="$t('vault.publish.wordCategory')">
          <el-select v-model="wordForm.category" style="width: 100%">
            <el-option :label="$t('vault.publish.wordCatIllegal')" value="illegal" />
            <el-option :label="$t('vault.publish.wordCatPorn')" value="porn" />
            <el-option :label="$t('vault.publish.wordCatScam')" value="scam" />
            <el-option :label="$t('vault.publish.wordCatAbuse')" value="abuse" />
            <el-option :label="$t('vault.publish.wordCatGeneral')" value="general" />
          </el-select>
        </el-form-item>
        <el-form-item :label="$t('vault.publish.wordEnabled')">
          <el-switch v-model="wordForm.enabled" />
        </el-form-item>
        <el-form-item :label="$t('vault.publish.wordRemark')">
          <el-input v-model="wordForm.remark" :placeholder="$t('vault.publish.wordRemarkPh')" maxlength="255" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="wordDialogOpen = false">{{ $t('common.cancel') }}</el-button>
        <el-button type="primary" :loading="wordSubmitting" @click="submitWordForm">{{ $t('common.confirm') }}</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="batchDialogOpen" :title="$t('vault.publish.wordBatchImport')" width="500px" destroy-on-close>
      <el-form :model="batchForm" label-position="top">
        <el-form-item :label="$t('vault.publish.wordAction')">
          <el-radio-group v-model="batchForm.action">
            <el-radio value="block">{{ $t('vault.publish.wordActionBlock') }}</el-radio>
            <el-radio value="review">{{ $t('vault.publish.wordActionReview') }}</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item :label="$t('vault.publish.wordCategory')">
          <el-select v-model="batchForm.category" style="width: 100%">
            <el-option :label="$t('vault.publish.wordCatIllegal')" value="illegal" />
            <el-option :label="$t('vault.publish.wordCatPorn')" value="porn" />
            <el-option :label="$t('vault.publish.wordCatScam')" value="scam" />
            <el-option :label="$t('vault.publish.wordCatAbuse')" value="abuse" />
            <el-option :label="$t('vault.publish.wordCatGeneral')" value="general" />
          </el-select>
        </el-form-item>
        <el-form-item :label="$t('vault.publish.wordBatchLabel')" required>
          <el-input
            v-model="batchForm.wordsText"
            type="textarea"
            :rows="6"
            :placeholder="$t('vault.publish.wordBatchPh')"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="batchDialogOpen = false">{{ $t('common.cancel') }}</el-button>
        <el-button type="primary" :loading="batchSubmitting" @click="submitBatchImport">{{ $t('common.confirm') }}</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts" name="VaultPublish">
import { Lock } from '@element-plus/icons-vue';
import { useI18n } from 'vue-i18n';
import ErrorState from '@/components/ErrorState/ErrorState.vue';
import TableSkeleton from '@/components/Skeleton/TableSkeleton.vue';
import {
  approveVaultReview,
  batchImportVaultSensitiveWords,
  createVaultSensitiveWord,
  deleteVaultSensitiveWord,
  deleteVaultShare,
  deleteVaultSite,
  getVaultPublishConfig,
  getVaultSite,
  handleVaultReport,
  listVaultReports,
  listVaultReviews,
  listVaultSensitiveWords,
  listVaultShares,
  listVaultSites,
  rejectVaultReview,
  revokeVaultShare,
  updateVaultPublishConfig,
  updateVaultSensitiveWord,
  updateVaultSiteVisibility,
  updateVaultUserBan
} from '@/api/vault/publish';
import type {
  VaultAdminPublishConfig,
  VaultAdminPublishConfigForm,
  VaultAdminReport,
  VaultAdminReportQuery,
  VaultAdminReviewItem,
  VaultAdminReviewQuery,
  VaultAdminSensitiveWord,
  VaultAdminSensitiveWordBatchForm,
  VaultAdminSensitiveWordForm,
  VaultAdminSensitiveWordQuery,
  VaultAdminShare,
  VaultAdminShareQuery,
  VaultAdminSite,
  VaultAdminSiteQuery,
  VaultReportHandleAction
} from '@/api/vault/publish/types';
import { classifyRequestError } from '@/utils/errorKind';
import type { ErrorInfo } from '@/utils/errorKind';
import { parseTime } from '@/utils/ruoyi';
import PublishPreviewDialog from './publish-preview-dialog.vue';
import SiteDetailDrawer from './site-detail-drawer.vue';

const { t } = useI18n();
const route = useRoute();
const { proxy } = getCurrentInstance() as ComponentInternalInstance;

const activeTab = ref<'shares' | 'sites' | 'reviews' | 'reports' | 'words' | 'config'>('shares');

const configLoading = ref(false);
const configSaving = ref(false);
const config = ref<VaultAdminPublishConfig | null>(null);
const configForm = ref<VaultAdminPublishConfigForm>({
  shareEnabled: false,
  sitePublishEnabled: false,
  blockPublicReadWhenDisabled: true,
  reviewEnabled: false,
  reviewNotifyAdminEmail: '',
  adminBaseUrl: '',
  allowedAssetMimes: '',
  sensitiveWordEnabled: false,
  disclaimerZh: '',
  disclaimerEn: ''
});

const reviewLoading = ref(false);
const reviewErrorInfo = ref<ErrorInfo | null>(null);
const reviews = ref<VaultAdminReviewItem[]>([]);
const reviewTotal = ref(0);
const reviewQueryFormRef = ref<ElFormInstance>();
const reviewQuery = ref<VaultAdminReviewQuery>({
  pageNum: 1,
  pageSize: 20,
  ownerType: undefined,
  reviewStatus: 'pending',
  keyword: undefined
});

const reportLoading = ref(false);
const reportErrorInfo = ref<ErrorInfo | null>(null);
const reports = ref<VaultAdminReport[]>([]);
const reportTotal = ref(0);
const reportQueryFormRef = ref<ElFormInstance>();
const reportQuery = ref<VaultAdminReportQuery>({
  pageNum: 1,
  pageSize: 20,
  status: 'pending',
  ownerType: undefined,
  reasonType: undefined,
  keyword: undefined
});

const wordLoading = ref(false);
const wordErrorInfo = ref<ErrorInfo | null>(null);
const words = ref<VaultAdminSensitiveWord[]>([]);
const wordTotal = ref(0);
const wordQueryFormRef = ref<ElFormInstance>();
const wordQuery = ref<VaultAdminSensitiveWordQuery>({
  pageNum: 1,
  pageSize: 20,
  keyword: undefined,
  action: undefined,
  category: undefined,
  enabled: undefined
});

const wordDialogOpen = ref(false);
const wordSubmitting = ref(false);
const wordEditingId = ref<string | null>(null);
const wordForm = ref<VaultAdminSensitiveWordForm>({
  word: '',
  action: 'block',
  category: 'general',
  enabled: true,
  remark: ''
});

const batchDialogOpen = ref(false);
const batchSubmitting = ref(false);
const batchForm = ref<VaultAdminSensitiveWordBatchForm>({
  wordsText: '',
  action: 'block',
  category: 'general'
});

const banDialogOpen = ref(false);
const banSubmitting = ref(false);
const banTargetUserId = ref('');
const banTargetName = ref('');
const banForm = ref({
  reason: '',
  takedownExisting: true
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

const loadConfig = async () => {
  configLoading.value = true;
  try {
    const res = await getVaultPublishConfig();
    config.value = res.data;
    configForm.value = {
      shareEnabled: res.data.shareEnabled,
      sitePublishEnabled: res.data.sitePublishEnabled,
      blockPublicReadWhenDisabled: res.data.blockPublicReadWhenDisabled,
      reviewEnabled: Boolean(res.data.reviewEnabled),
      reviewNotifyAdminEmail: res.data.reviewNotifyAdminEmail || '',
      adminBaseUrl: res.data.adminBaseUrl || '',
      allowedAssetMimes: res.data.allowedAssetMimes || '',
      sensitiveWordEnabled: Boolean(res.data.sensitiveWordEnabled),
      disclaimerZh: res.data.disclaimerZh ?? '',
      disclaimerEn: res.data.disclaimerEn ?? ''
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

const loadReviews = async () => {
  reviewLoading.value = true;
  try {
    const res = await listVaultReviews(reviewQuery.value);
    reviews.value = res.data.rows || [];
    reviewTotal.value = res.data.total || 0;
    reviewErrorInfo.value = null;
  } catch (err) {
    reviewErrorInfo.value = classifyRequestError(err);
  } finally {
    reviewLoading.value = false;
  }
};

const searchReviews = () => {
  reviewQuery.value.pageNum = 1;
  loadReviews();
};

const resetReviews = () => {
  reviewQueryFormRef.value?.resetFields();
  reviewQuery.value.keyword = undefined;
  reviewQuery.value.ownerType = undefined;
  reviewQuery.value.reviewStatus = 'pending';
  searchReviews();
};

const openReviewTarget = async (raw: any) => {
  const row = raw as VaultAdminReviewItem;
  if (row.ownerType === 'share') {
    previewMode.value = 'share';
    previewShareId.value = row.ownerId;
    previewSiteId.value = undefined;
    previewPageId.value = undefined;
    previewOpen.value = true;
  } else {
    const res = await getVaultSite(row.ownerId);
    activeSite.value = res.data;
    drawerOpen.value = true;
  }
};

const handleApproveReview = async (raw: any) => {
  const row = raw as VaultAdminReviewItem;
  try {
    await ElMessageBox.confirm(t('vault.publish.approveConfirm', { title: row.title }), t('common.warning'), {
      confirmButtonText: t('common.confirm'),
      cancelButtonText: t('common.cancel'),
      type: 'info'
    });
  } catch {
    return;
  }
  await approveVaultReview(row.ownerType, row.ownerId);
  proxy?.$modal.msgSuccess(t('vault.publish.approveSuccess'));
  await Promise.all([loadReviews(), loadConfig()]);
};

const handleRejectReview = async (raw: any) => {
  const row = raw as VaultAdminReviewItem;
  let reason = '';
  try {
    const res = await ElMessageBox.prompt(
      t('vault.publish.rejectPrompt', { title: row.title }),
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
  await rejectVaultReview(row.ownerType, row.ownerId, reason);
  proxy?.$modal.msgSuccess(t('vault.publish.rejectSuccess'));
  await Promise.all([loadReviews(), loadConfig()]);
};

const reportReasonLabel = (reason?: string) => {
  if (reason === 'illegal') return t('vault.publish.reasonIllegal');
  if (reason === 'porn') return t('vault.publish.reasonPorn');
  if (reason === 'scam') return t('vault.publish.reasonScam');
  if (reason === 'copyright') return t('vault.publish.reasonCopyright');
  return t('vault.publish.reasonOther');
};

const reportStatusTag = (status?: string) => {
  if (status === 'pending') return 'warning';
  if (status === 'resolved') return 'success';
  return 'info';
};

const reportStatusLabel = (status?: string) => {
  if (status === 'pending') return t('vault.publish.reportPending');
  if (status === 'resolved') return t('vault.publish.reportResolved');
  return t('vault.publish.reportIgnored');
};

const loadReports = async () => {
  reportLoading.value = true;
  try {
    const res = await listVaultReports(reportQuery.value);
    reports.value = res.data.rows || [];
    reportTotal.value = res.data.total || 0;
    reportErrorInfo.value = null;
  } catch (err) {
    reportErrorInfo.value = classifyRequestError(err);
  } finally {
    reportLoading.value = false;
  }
};

const searchReports = () => {
  reportQuery.value.pageNum = 1;
  loadReports();
};

const resetReports = () => {
  reportQueryFormRef.value?.resetFields();
  reportQuery.value.keyword = undefined;
  reportQuery.value.status = 'pending';
  reportQuery.value.reasonType = undefined;
  searchReports();
};

const openReportTarget = async (raw: any) => {
  const row = raw as VaultAdminReport;
  if (row.ownerType === 'share') {
    previewMode.value = 'share';
    previewShareId.value = row.ownerId;
    previewSiteId.value = undefined;
    previewPageId.value = undefined;
    previewOpen.value = true;
  } else {
    const res = await getVaultSite(row.ownerId);
    activeSite.value = res.data;
    drawerOpen.value = true;
  }
};

const handleReportAction = async (raw: any, action: VaultReportHandleAction) => {
  const row = raw as VaultAdminReport;
  const msgKey =
    action === 'ignore'
      ? 'vault.publish.reportIgnoreConfirm'
      : action === 'takedown'
        ? 'vault.publish.reportTakedownConfirm'
        : 'vault.publish.reportTakedownAndBanConfirm';
  try {
    await ElMessageBox.confirm(t(msgKey), t('common.warning'), {
      confirmButtonText: t('common.confirm'),
      cancelButtonText: t('common.cancel'),
      confirmButtonClass: action === 'ignore' ? undefined : 'el-button--danger',
      type: action === 'ignore' ? 'info' : 'warning'
    });
  } catch {
    return;
  }
  await handleVaultReport(row.reportId, { action });
  proxy?.$modal.msgSuccess(t('vault.publish.reportHandledSuccess'));
  await Promise.all([loadReports(), loadConfig()]);
};

const handleToggleUserBan = async (userId: string, displayName: string, currentlyBanned: boolean) => {
  if (currentlyBanned) {
    try {
      await ElMessageBox.confirm(t('vault.publish.unbanConfirm', { name: displayName }), t('common.warning'), {
        confirmButtonText: t('common.confirm'),
        cancelButtonText: t('common.cancel'),
        type: 'info'
      });
    } catch {
      return;
    }
    await updateVaultUserBan(userId, { banned: false });
    proxy?.$modal.msgSuccess(t('vault.publish.unbanSuccess'));
    await Promise.all([loadShares(), loadSites(), loadConfig()]);
    return;
  }
  banTargetUserId.value = userId;
  banTargetName.value = displayName;
  banForm.value = { reason: '', takedownExisting: true };
  banDialogOpen.value = true;
};

const submitUserBan = async () => {
  const reason = banForm.value.reason.trim();
  if (!reason) {
    proxy?.$modal.msgWarning(t('vault.publish.banReasonRequired'));
    return;
  }
  banSubmitting.value = true;
  try {
    await updateVaultUserBan(banTargetUserId.value, {
      banned: true,
      reason,
      takedownExisting: banForm.value.takedownExisting
    });
    banDialogOpen.value = false;
    proxy?.$modal.msgSuccess(t('vault.publish.banSuccess'));
    await Promise.all([loadShares(), loadSites(), loadConfig()]);
  } finally {
    banSubmitting.value = false;
  }
};

const wordCategoryLabel = (cat?: string) => {
  if (cat === 'illegal') return t('vault.publish.wordCatIllegal');
  if (cat === 'porn') return t('vault.publish.wordCatPorn');
  if (cat === 'scam') return t('vault.publish.wordCatScam');
  if (cat === 'abuse') return t('vault.publish.wordCatAbuse');
  return t('vault.publish.wordCatGeneral');
};

const loadWords = async () => {
  wordLoading.value = true;
  try {
    const res = await listVaultSensitiveWords(wordQuery.value);
    words.value = res.data.rows || [];
    wordTotal.value = res.data.total || 0;
    wordErrorInfo.value = null;
  } catch (err) {
    wordErrorInfo.value = classifyRequestError(err);
  } finally {
    wordLoading.value = false;
  }
};

const searchWords = () => {
  wordQuery.value.pageNum = 1;
  loadWords();
};

const resetWords = () => {
  wordQueryFormRef.value?.resetFields();
  wordQuery.value.keyword = undefined;
  wordQuery.value.action = undefined;
  wordQuery.value.category = undefined;
  wordQuery.value.enabled = undefined;
  searchWords();
};

const openWordDialog = (raw?: any) => {
  if (raw) {
    const row = raw as VaultAdminSensitiveWord;
    wordEditingId.value = row.wordId;
    wordForm.value = {
      word: row.word,
      action: row.action || 'block',
      category: row.category || 'general',
      enabled: Boolean(row.enabled),
      remark: row.remark || ''
    };
  } else {
    wordEditingId.value = null;
    wordForm.value = {
      word: '',
      action: 'block',
      category: 'general',
      enabled: true,
      remark: ''
    };
  }
  wordDialogOpen.value = true;
};

const submitWordForm = async () => {
  const word = wordForm.value.word.trim();
  if (!word) {
    proxy?.$modal.msgWarning(t('vault.publish.wordRequired'));
    return;
  }
  wordSubmitting.value = true;
  try {
    const payload: VaultAdminSensitiveWordForm = {
      word,
      action: wordForm.value.action,
      category: wordForm.value.category,
      enabled: wordForm.value.enabled,
      remark: wordForm.value.remark?.trim() || undefined
    };
    if (wordEditingId.value) {
      await updateVaultSensitiveWord(wordEditingId.value, payload);
    } else {
      await createVaultSensitiveWord(payload);
    }
    wordDialogOpen.value = false;
    proxy?.$modal.msgSuccess(t('vault.publish.wordSaveSuccess'));
    await loadWords();
  } finally {
    wordSubmitting.value = false;
  }
};

const handleToggleWordEnabled = async (raw: any, nextEnabled: boolean) => {
  const row = raw as VaultAdminSensitiveWord;
  await updateVaultSensitiveWord(row.wordId, {
    word: row.word,
    action: row.action,
    category: row.category,
    enabled: nextEnabled,
    remark: row.remark
  });
  row.enabled = nextEnabled;
  proxy?.$modal.msgSuccess(t('vault.publish.wordSaveSuccess'));
};

const handleDeleteWord = async (raw: any) => {
  const row = raw as VaultAdminSensitiveWord;
  try {
    await ElMessageBox.confirm(t('vault.publish.wordDeleteConfirm', { word: row.word }), t('common.warning'), {
      confirmButtonText: t('common.confirm'),
      cancelButtonText: t('common.cancel'),
      confirmButtonClass: 'el-button--danger',
      type: 'warning'
    });
  } catch {
    return;
  }
  await deleteVaultSensitiveWord(row.wordId);
  proxy?.$modal.msgSuccess(t('vault.publish.wordDeleteSuccess'));
  await loadWords();
};

const openBatchDialog = () => {
  batchForm.value = {
    wordsText: '',
    action: 'block',
    category: 'general'
  };
  batchDialogOpen.value = true;
};

const submitBatchImport = async () => {
  const wordsText = batchForm.value.wordsText.trim();
  if (!wordsText) {
    proxy?.$modal.msgWarning(t('vault.publish.wordBatchRequired'));
    return;
  }
  batchSubmitting.value = true;
  try {
    const res = await batchImportVaultSensitiveWords({
      wordsText,
      action: batchForm.value.action,
      category: batchForm.value.category
    });
    batchDialogOpen.value = false;
    proxy?.$modal.msgSuccess(
      t('vault.publish.wordBatchSuccess', {
        inserted: res.data?.insertedCount ?? 0,
        skipped: res.data?.skippedCount ?? 0
      })
    );
    await loadWords();
  } finally {
    batchSubmitting.value = false;
  }
};

const switchTab = (name: 'shares' | 'sites' | 'reviews' | 'reports' | 'words' | 'config') => {
  if (activeTab.value === name) return;
  activeTab.value = name;
  onTabChange(name);
};

const onTabChange = (name: string | number) => {
  if (name === 'shares') loadShares();
  else if (name === 'sites') loadSites();
  else if (name === 'reviews') loadReviews();
  else if (name === 'reports') loadReports();
  else if (name === 'words') loadWords();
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
  } catch {
    return;
  }
  await revokeVaultShare(row.shareId);
  proxy?.$modal.msgSuccess(t('vault.publish.revokeSuccess'));
  await Promise.all([loadShares(), loadConfig()]);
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
  } catch {
    return;
  }
  await deleteVaultShare(row.shareId);
  proxy?.$modal.msgSuccess(t('vault.publish.deleteShareSuccess'));
  await Promise.all([loadShares(), loadConfig()]);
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
  } catch {
    return;
  }
  await updateVaultSiteVisibility(row.siteId, 'private');
  proxy?.$modal.msgSuccess(t('vault.publish.visibilityUpdated'));
  await Promise.all([loadSites(), loadConfig()]);
};

const handleDeleteSite = async (raw: any) => {
  const row = raw as VaultAdminSite;
  let value: string | undefined;
  try {
    const res = await ElMessageBox.prompt(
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
    value = res.value;
  } catch {
    return;
  }
  if (value?.trim() !== row.slug) return;
  await deleteVaultSite(row.siteId);
  proxy?.$modal.msgSuccess(t('vault.publish.deleteSiteSuccess'));
  if (activeSite.value?.siteId === row.siteId) {
    drawerOpen.value = false;
  }
  await Promise.all([loadSites(), loadConfig()]);
};

const onDrawerChanged = async () => {
  await Promise.all([loadSites(), loadConfig(), activeTab.value === 'reviews' ? loadReviews() : Promise.resolve()]);
};

const onReviewed = async () => {
  await Promise.all([loadConfig(), loadShares(), activeTab.value === 'reviews' ? loadReviews() : Promise.resolve()]);
};

const applyTabFromQuery = (rawTab: unknown, fallbackToShares = false) => {
  const tabParam = String(rawTab || '').toLowerCase();
  if (tabParam === 'review' || tabParam === 'reviews') {
    activeTab.value = 'reviews';
    loadReviews();
  } else if (tabParam === 'report' || tabParam === 'reports') {
    activeTab.value = 'reports';
    loadReports();
  } else if (tabParam === 'word' || tabParam === 'words') {
    activeTab.value = 'words';
    loadWords();
  } else if (tabParam === 'sites') {
    activeTab.value = 'sites';
    loadSites();
  } else if (tabParam === 'config') {
    activeTab.value = 'config';
    loadConfig();
  } else if (fallbackToShares) {
    loadShares();
  }
};

watch(
  () => route.query?.tab,
  (nextTab) => {
    if (nextTab) {
      loadConfig();
      applyTabFromQuery(nextTab);
    }
  }
);

onMounted(() => {
  loadConfig();
  applyTabFromQuery(route.query?.tab, true);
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

.owner-line {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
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
