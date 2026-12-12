package xin.v5ai.vault.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;
import xin.v5ai.common.core.constant.CacheNames;
import xin.v5ai.common.core.constant.HttpStatus;
import xin.v5ai.common.core.domain.PageResult;
import xin.v5ai.common.mybatis.core.page.PageQuery;
import xin.v5ai.common.redis.utils.CacheUtils;
import xin.v5ai.vault.VaultErrorCodes;
import xin.v5ai.vault.config.VaultStorageProperties;
import xin.v5ai.vault.domain.*;
import xin.v5ai.vault.domain.bo.admin.VaultAdminPublishConfigBo;
import xin.v5ai.vault.domain.vo.VaultPublishStatsVo;
import xin.v5ai.vault.domain.vo.admin.*;
import xin.v5ai.vault.exception.VaultBusinessException;
import xin.v5ai.vault.mapper.*;
import xin.v5ai.vault.moderation.VaultContentModerationService;
import xin.v5ai.vault.service.IVaultAdminPublishService;
import xin.v5ai.vault.service.VaultAssetStorage;

import java.io.ByteArrayOutputStream;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.*;

/**
 * 管理端 Vault 发布与分享治理服务实现。
 */
@Service
public class VaultAdminPublishServiceImpl implements IVaultAdminPublishService {

    private static final String CONFIG_PREFIX = "vault.";
    private static final String OWNER_SHARE = "share";
    private static final String OWNER_SITE = "site";
    private static final String STATUS_REVOKED = "0";
    private static final Set<String> ALLOWED_SHARE_STATUS = Set.of("active", "expired", "revoked");
    private static final Set<String> ALLOWED_VISIBILITIES = Set.of("private", "unlisted", "public");
    private static final Set<String> ALLOWED_OWNER_TYPES = Set.of(OWNER_SHARE, OWNER_SITE);
    private static final Set<String> ALLOWED_REVIEW_STATUS = Set.of(
        VaultPublishServiceImpl.REVIEW_PENDING,
        VaultPublishServiceImpl.REVIEW_APPROVED,
        VaultPublishServiceImpl.REVIEW_REJECTED
    );
    private static final Set<String> ALLOWED_REPORT_STATUS = Set.of("pending", "resolved", "ignored");
    private static final Set<String> ALLOWED_REPORT_REASONS = Set.of("illegal", "porn", "scam", "copyright", "other");
    private static final Set<String> ALLOWED_REPORT_ACTIONS = Set.of("ignore", "takedown", "takedown_and_ban");
    private static final Set<String> ALLOWED_WORD_ACTIONS = Set.of("block", "review");
    private static final Set<String> ALLOWED_WORD_CATEGORIES = Set.of("illegal", "porn", "scam", "abuse", "general");

    private final VaultAdminMapper adminMapper;
    private final VaultShareNoteMapper shareNoteMapper;
    private final VaultPublishSiteMapper publishSiteMapper;
    private final VaultPublishPageMapper publishPageMapper;
    private final VaultPublishAssetMapper publishAssetMapper;
    private final VaultPublishReleaseMapper publishReleaseMapper;
    private final VaultPublishDailyStatMapper publishDailyStatMapper;
    private final JsonMapper jsonMapper;
    private final VaultPublishReviewLogMapper reviewLogMapper;
    private final VaultPublishReportMapper reportMapper;
    private final VaultUserQuotaMapper userQuotaMapper;
    private final VaultSensitiveWordMapper sensitiveWordMapper;
    private final VaultContentModerationService moderationService;
    private final VaultPublishReviewNotifier reviewNotifier;
    private final VaultAssetStorage assetStorage;
    private final VaultStorageProperties storageProperties;

    @Autowired
    public VaultAdminPublishServiceImpl(
        VaultAdminMapper adminMapper,
        VaultShareNoteMapper shareNoteMapper,
        VaultPublishSiteMapper publishSiteMapper,
        VaultPublishPageMapper publishPageMapper,
        VaultPublishAssetMapper publishAssetMapper,
        VaultPublishReleaseMapper publishReleaseMapper,
        VaultPublishDailyStatMapper publishDailyStatMapper,
        ObjectProvider<JsonMapper> jsonMapperProvider,
        ObjectProvider<VaultPublishReviewLogMapper> reviewLogMapperProvider,
        ObjectProvider<VaultPublishReportMapper> reportMapperProvider,
        ObjectProvider<VaultUserQuotaMapper> userQuotaMapperProvider,
        ObjectProvider<VaultSensitiveWordMapper> sensitiveWordMapperProvider,
        ObjectProvider<VaultContentModerationService> moderationServiceProvider,
        ObjectProvider<VaultPublishReviewNotifier> reviewNotifierProvider,
        ObjectProvider<VaultAssetStorage> assetStorageProvider,
        ObjectProvider<VaultStorageProperties> storagePropertiesProvider
    ) {
        this(
            adminMapper,
            shareNoteMapper,
            publishSiteMapper,
            publishPageMapper,
            publishAssetMapper,
            publishReleaseMapper,
            publishDailyStatMapper,
            jsonMapperProvider != null && jsonMapperProvider.getIfAvailable() != null
                ? jsonMapperProvider.getIfAvailable()
                : JsonMapper.builder().build(),
            reviewLogMapperProvider != null ? reviewLogMapperProvider.getIfAvailable() : null,
            reportMapperProvider != null ? reportMapperProvider.getIfAvailable() : null,
            userQuotaMapperProvider != null ? userQuotaMapperProvider.getIfAvailable() : null,
            sensitiveWordMapperProvider != null ? sensitiveWordMapperProvider.getIfAvailable() : null,
            moderationServiceProvider != null ? moderationServiceProvider.getIfAvailable() : null,
            reviewNotifierProvider != null ? reviewNotifierProvider.getIfAvailable() : null,
            assetStorageProvider != null ? assetStorageProvider.getIfAvailable() : null,
            storagePropertiesProvider != null ? storagePropertiesProvider.getIfAvailable() : null
        );
    }

    public VaultAdminPublishServiceImpl(
        VaultAdminMapper adminMapper,
        VaultShareNoteMapper shareNoteMapper,
        VaultPublishSiteMapper publishSiteMapper,
        VaultPublishPageMapper publishPageMapper,
        VaultPublishAssetMapper publishAssetMapper,
        VaultPublishReleaseMapper publishReleaseMapper,
        VaultPublishDailyStatMapper publishDailyStatMapper
    ) {
        this(
            adminMapper,
            shareNoteMapper,
            publishSiteMapper,
            publishPageMapper,
            publishAssetMapper,
            publishReleaseMapper,
            publishDailyStatMapper,
            JsonMapper.builder().build(),
            null,
            null,
            null,
            null,
            null
        );
    }

    public VaultAdminPublishServiceImpl(
        VaultAdminMapper adminMapper,
        VaultShareNoteMapper shareNoteMapper,
        VaultPublishSiteMapper publishSiteMapper,
        VaultPublishPageMapper publishPageMapper,
        VaultPublishAssetMapper publishAssetMapper,
        VaultPublishReleaseMapper publishReleaseMapper,
        VaultPublishDailyStatMapper publishDailyStatMapper,
        JsonMapper jsonMapper
    ) {
        this(
            adminMapper,
            shareNoteMapper,
            publishSiteMapper,
            publishPageMapper,
            publishAssetMapper,
            publishReleaseMapper,
            publishDailyStatMapper,
            jsonMapper,
            null,
            null,
            null,
            null,
            null
        );
    }

    public VaultAdminPublishServiceImpl(
        VaultAdminMapper adminMapper,
        VaultShareNoteMapper shareNoteMapper,
        VaultPublishSiteMapper publishSiteMapper,
        VaultPublishPageMapper publishPageMapper,
        VaultPublishAssetMapper publishAssetMapper,
        VaultPublishReleaseMapper publishReleaseMapper,
        VaultPublishDailyStatMapper publishDailyStatMapper,
        JsonMapper jsonMapper,
        VaultPublishReviewLogMapper reviewLogMapper
    ) {
        this(
            adminMapper,
            shareNoteMapper,
            publishSiteMapper,
            publishPageMapper,
            publishAssetMapper,
            publishReleaseMapper,
            publishDailyStatMapper,
            jsonMapper,
            reviewLogMapper,
            null,
            null,
            null,
            null
        );
    }

    public VaultAdminPublishServiceImpl(
        VaultAdminMapper adminMapper,
        VaultShareNoteMapper shareNoteMapper,
        VaultPublishSiteMapper publishSiteMapper,
        VaultPublishPageMapper publishPageMapper,
        VaultPublishAssetMapper publishAssetMapper,
        VaultPublishReleaseMapper publishReleaseMapper,
        VaultPublishDailyStatMapper publishDailyStatMapper,
        JsonMapper jsonMapper,
        VaultPublishReviewLogMapper reviewLogMapper,
        VaultPublishReportMapper reportMapper,
        VaultUserQuotaMapper userQuotaMapper
    ) {
        this(
            adminMapper,
            shareNoteMapper,
            publishSiteMapper,
            publishPageMapper,
            publishAssetMapper,
            publishReleaseMapper,
            publishDailyStatMapper,
            jsonMapper,
            reviewLogMapper,
            reportMapper,
            userQuotaMapper,
            null,
            null
        );
    }

    public VaultAdminPublishServiceImpl(
        VaultAdminMapper adminMapper,
        VaultShareNoteMapper shareNoteMapper,
        VaultPublishSiteMapper publishSiteMapper,
        VaultPublishPageMapper publishPageMapper,
        VaultPublishAssetMapper publishAssetMapper,
        VaultPublishReleaseMapper publishReleaseMapper,
        VaultPublishDailyStatMapper publishDailyStatMapper,
        JsonMapper jsonMapper,
        VaultPublishReviewLogMapper reviewLogMapper,
        VaultPublishReportMapper reportMapper,
        VaultUserQuotaMapper userQuotaMapper,
        VaultSensitiveWordMapper sensitiveWordMapper,
        VaultContentModerationService moderationService
    ) {
        this(
            adminMapper,
            shareNoteMapper,
            publishSiteMapper,
            publishPageMapper,
            publishAssetMapper,
            publishReleaseMapper,
            publishDailyStatMapper,
            jsonMapper,
            reviewLogMapper,
            reportMapper,
            userQuotaMapper,
            sensitiveWordMapper,
            moderationService,
            null
        );
    }

    public VaultAdminPublishServiceImpl(
        VaultAdminMapper adminMapper,
        VaultShareNoteMapper shareNoteMapper,
        VaultPublishSiteMapper publishSiteMapper,
        VaultPublishPageMapper publishPageMapper,
        VaultPublishAssetMapper publishAssetMapper,
        VaultPublishReleaseMapper publishReleaseMapper,
        VaultPublishDailyStatMapper publishDailyStatMapper,
        JsonMapper jsonMapper,
        VaultPublishReviewLogMapper reviewLogMapper,
        VaultPublishReportMapper reportMapper,
        VaultUserQuotaMapper userQuotaMapper,
        VaultSensitiveWordMapper sensitiveWordMapper,
        VaultContentModerationService moderationService,
        VaultPublishReviewNotifier reviewNotifier
    ) {
        this(
            adminMapper,
            shareNoteMapper,
            publishSiteMapper,
            publishPageMapper,
            publishAssetMapper,
            publishReleaseMapper,
            publishDailyStatMapper,
            jsonMapper,
            reviewLogMapper,
            reportMapper,
            userQuotaMapper,
            sensitiveWordMapper,
            moderationService,
            reviewNotifier,
            null,
            null
        );
    }

    public VaultAdminPublishServiceImpl(
        VaultAdminMapper adminMapper,
        VaultShareNoteMapper shareNoteMapper,
        VaultPublishSiteMapper publishSiteMapper,
        VaultPublishPageMapper publishPageMapper,
        VaultPublishAssetMapper publishAssetMapper,
        VaultPublishReleaseMapper publishReleaseMapper,
        VaultPublishDailyStatMapper publishDailyStatMapper,
        JsonMapper jsonMapper,
        VaultPublishReviewLogMapper reviewLogMapper,
        VaultPublishReportMapper reportMapper,
        VaultUserQuotaMapper userQuotaMapper,
        VaultSensitiveWordMapper sensitiveWordMapper,
        VaultContentModerationService moderationService,
        VaultPublishReviewNotifier reviewNotifier,
        VaultAssetStorage assetStorage,
        VaultStorageProperties storageProperties
    ) {
        this.adminMapper = adminMapper;
        this.shareNoteMapper = shareNoteMapper;
        this.publishSiteMapper = publishSiteMapper;
        this.publishPageMapper = publishPageMapper;
        this.publishAssetMapper = publishAssetMapper;
        this.publishReleaseMapper = publishReleaseMapper;
        this.publishDailyStatMapper = publishDailyStatMapper;
        this.jsonMapper = jsonMapper != null ? jsonMapper : JsonMapper.builder().build();
        this.reviewLogMapper = reviewLogMapper;
        this.reportMapper = reportMapper;
        this.userQuotaMapper = userQuotaMapper;
        this.sensitiveWordMapper = sensitiveWordMapper;
        this.moderationService = moderationService;
        this.reviewNotifier = reviewNotifier;
        this.assetStorage = assetStorage;
        this.storageProperties = storageProperties != null ? storageProperties : new VaultStorageProperties();
    }

    @Override
    public VaultAdminPublishConfigVo getConfig() {
        Map<String, String> cfg = readPublishConfigMap();
        Map<String, Object> counts = adminMapper.selectPublishOverviewCounts();

        VaultAdminPublishConfigVo vo = new VaultAdminPublishConfigVo();
        vo.setShareEnabled(parseBool(cfg.get(VaultPublishServiceImpl.KEY_SHARE_ENABLE), false));
        vo.setSitePublishEnabled(parseBool(cfg.get(VaultPublishServiceImpl.KEY_SITE_PUBLISH_ENABLE), false));
        vo.setBlockPublicReadWhenDisabled(parseBool(cfg.get(VaultPublishServiceImpl.KEY_BLOCK_PUBLIC_WHEN_DISABLED), true));
        vo.setReviewEnabled(parseBool(cfg.get(VaultPublishServiceImpl.KEY_REVIEW_ENABLE), false));
        vo.setReviewNotifyAdminEmail(cfg.getOrDefault(VaultPublishServiceImpl.KEY_REVIEW_NOTIFY_ADMIN_EMAIL, ""));
        vo.setAdminBaseUrl(cfg.getOrDefault(VaultPublishServiceImpl.KEY_ADMIN_BASE_URL, ""));
        vo.setAllowedAssetMimes(cfg.getOrDefault(VaultPublishServiceImpl.KEY_ALLOWED_ASSET_MIMES,
            VaultPublishServiceImpl.DEFAULT_ALLOWED_ASSET_MIMES));
        vo.setSensitiveWordEnabled(parseBool(cfg.get(VaultPublishServiceImpl.KEY_SENSITIVE_WORD_ENABLE), false));
        vo.setDisclaimerZh(cfg.getOrDefault(VaultPublishServiceImpl.KEY_DISCLAIMER_ZH,
            VaultPublishServiceImpl.DEFAULT_DISCLAIMER_ZH));
        vo.setDisclaimerEn(cfg.getOrDefault(VaultPublishServiceImpl.KEY_DISCLAIMER_EN,
            VaultPublishServiceImpl.DEFAULT_DISCLAIMER_EN));
        vo.setPendingReviewCount(toLong(counts, "pendingReviewCount"));
        vo.setPendingReportCount(toLong(counts, "pendingReportCount"));
        vo.setActiveShareCount(toLong(counts, "activeShareCount"));
        vo.setRevokedShareCount(toLong(counts, "revokedShareCount"));
        vo.setSiteCount(toLong(counts, "siteCount"));
        vo.setPublicSiteCount(toLong(counts, "publicSiteCount"));
        vo.setTotalPublishedPages(toLong(counts, "totalPublishedPages"));
        vo.setTotalShareViews(toLong(counts, "totalShareViews"));
        vo.setTotalSiteViews(toLong(counts, "totalSiteViews"));
        vo.setTotalBytes(toLong(counts, "totalBytes"));
        return vo;
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public VaultAdminPublishConfigVo updateConfig(VaultAdminPublishConfigBo bo) {
        adminMapper.updateSysConfigValue(VaultPublishServiceImpl.KEY_SHARE_ENABLE,
            String.valueOf(Boolean.TRUE.equals(bo.getShareEnabled())));
        adminMapper.updateSysConfigValue(VaultPublishServiceImpl.KEY_SITE_PUBLISH_ENABLE,
            String.valueOf(Boolean.TRUE.equals(bo.getSitePublishEnabled())));
        adminMapper.updateSysConfigValue(VaultPublishServiceImpl.KEY_BLOCK_PUBLIC_WHEN_DISABLED,
            String.valueOf(Boolean.TRUE.equals(bo.getBlockPublicReadWhenDisabled())));
        evictSysConfigCache(VaultPublishServiceImpl.KEY_SHARE_ENABLE);
        evictSysConfigCache(VaultPublishServiceImpl.KEY_SITE_PUBLISH_ENABLE);
        evictSysConfigCache(VaultPublishServiceImpl.KEY_BLOCK_PUBLIC_WHEN_DISABLED);
        if (bo.getReviewEnabled() != null) {
            adminMapper.updateSysConfigValue(VaultPublishServiceImpl.KEY_REVIEW_ENABLE,
                String.valueOf(Boolean.TRUE.equals(bo.getReviewEnabled())));
            evictSysConfigCache(VaultPublishServiceImpl.KEY_REVIEW_ENABLE);
        }
        if (bo.getReviewNotifyAdminEmail() != null) {
            adminMapper.updateSysConfigValue(VaultPublishServiceImpl.KEY_REVIEW_NOTIFY_ADMIN_EMAIL,
                bo.getReviewNotifyAdminEmail().trim());
            evictSysConfigCache(VaultPublishServiceImpl.KEY_REVIEW_NOTIFY_ADMIN_EMAIL);
        }
        if (bo.getAdminBaseUrl() != null) {
            adminMapper.updateSysConfigValue(VaultPublishServiceImpl.KEY_ADMIN_BASE_URL,
                bo.getAdminBaseUrl().trim());
            evictSysConfigCache(VaultPublishServiceImpl.KEY_ADMIN_BASE_URL);
        }
        if (bo.getAllowedAssetMimes() != null) {
            adminMapper.updateSysConfigValue(VaultPublishServiceImpl.KEY_ALLOWED_ASSET_MIMES,
                bo.getAllowedAssetMimes().trim());
            evictSysConfigCache(VaultPublishServiceImpl.KEY_ALLOWED_ASSET_MIMES);
        }
        if (bo.getSensitiveWordEnabled() != null) {
            adminMapper.updateSysConfigValue(VaultPublishServiceImpl.KEY_SENSITIVE_WORD_ENABLE,
                String.valueOf(Boolean.TRUE.equals(bo.getSensitiveWordEnabled())));
            evictSysConfigCache(VaultPublishServiceImpl.KEY_SENSITIVE_WORD_ENABLE);
        }
        if (bo.getDisclaimerZh() != null) {
            adminMapper.updateSysConfigValue(VaultPublishServiceImpl.KEY_DISCLAIMER_ZH,
                bo.getDisclaimerZh().trim());
            evictSysConfigCache(VaultPublishServiceImpl.KEY_DISCLAIMER_ZH);
        }
        if (bo.getDisclaimerEn() != null) {
            adminMapper.updateSysConfigValue(VaultPublishServiceImpl.KEY_DISCLAIMER_EN,
                bo.getDisclaimerEn().trim());
            evictSysConfigCache(VaultPublishServiceImpl.KEY_DISCLAIMER_EN);
        }
        return getConfig();
    }

    @Override
    public PageResult<VaultAdminShareVo> listShares(String keyword, String status, Boolean hasPassword, PageQuery pageQuery) {
        String normalizedStatus = normalizeFilter(status, ALLOWED_SHARE_STATUS, "status 无效");
        Page<VaultAdminShareVo> page = adminMapper.selectSharePage(
            pageQuery.build(),
            blankToNull(keyword),
            normalizedStatus,
            hasPassword
        );
        List<VaultAdminShareVo> records = page.getRecords();
        if (records != null) {
            for (VaultAdminShareVo item : records) {
                if (item.getShareToken() != null) {
                    item.setShareUrl("/s/" + item.getShareToken());
                }
            }
        }
        return PageResult.build(records, page.getTotal());
    }

    @Override
    public VaultAdminShareContentVo getShareContent(Long shareId) {
        VaultShareNote share = requireShare(shareId);
        List<VaultPublishAsset> assets = publishAssetMapper.selectList(new LambdaQueryWrapper<VaultPublishAsset>()
            .eq(VaultPublishAsset::getOwnerType, OWNER_SHARE)
            .eq(VaultPublishAsset::getOwnerId, share.getId())
            .orderByAsc(VaultPublishAsset::getRelPath));

        VaultAdminShareContentVo vo = new VaultAdminShareContentVo();
        vo.setShareId(String.valueOf(share.getId()));
        vo.setTitle(share.getTitle());
        vo.setSourcePath(share.getSourcePath());
        vo.setShareToken(share.getShareToken());
        vo.setContentHash(share.getContentHash());
        vo.setSizeBytes(share.getSizeBytes() == null ? 0L : share.getSizeBytes());
        vo.setContent(share.getContent() == null ? "" : share.getContent());
        vo.setReviewStatus(share.getReviewStatus() == null ? VaultPublishServiceImpl.REVIEW_APPROVED : share.getReviewStatus());
        vo.setReviewRemark(share.getReviewRemark());
        vo.setSubmittedAt(share.getSubmittedAt());
        vo.setReviewedAt(share.getReviewedAt());
        vo.setAssets(assets.stream().map(VaultAdminPublishServiceImpl::toAssetVo).toList());
        return vo;
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public void revokeShare(Long shareId) {
        VaultShareNote share = requireShare(shareId);
        share.setStatus(STATUS_REVOKED);
        share.setUpdateTime(new Date());
        shareNoteMapper.updateById(share);
        publishAssetMapper.delete(new LambdaQueryWrapper<VaultPublishAsset>()
            .eq(VaultPublishAsset::getOwnerType, OWNER_SHARE)
            .eq(VaultPublishAsset::getOwnerId, share.getId()));
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public void deleteShare(Long shareId) {
        VaultShareNote share = requireShare(shareId);
        publishAssetMapper.delete(new LambdaQueryWrapper<VaultPublishAsset>()
            .eq(VaultPublishAsset::getOwnerType, OWNER_SHARE)
            .eq(VaultPublishAsset::getOwnerId, share.getId()));
        publishDailyStatMapper.delete(new LambdaQueryWrapper<VaultPublishDailyStat>()
            .eq(VaultPublishDailyStat::getOwnerType, OWNER_SHARE)
            .eq(VaultPublishDailyStat::getOwnerId, share.getId()));
        shareNoteMapper.deleteById(share.getId());
    }

    @Override
    public PageResult<VaultAdminSiteVo> listSites(String keyword, String visibility, PageQuery pageQuery) {
        String normalizedVisibility = normalizeFilter(visibility, ALLOWED_VISIBILITIES, "visibility 无效");
        Page<VaultAdminSiteVo> page = adminMapper.selectSitePage(
            pageQuery.build(),
            blankToNull(keyword),
            normalizedVisibility
        );
        List<VaultAdminSiteVo> records = page.getRecords();
        if (records != null) {
            for (VaultAdminSiteVo item : records) {
                if (item.getSlug() != null) {
                    item.setPublicUrl("/p/" + item.getSlug());
                }
            }
        }
        return PageResult.build(records, page.getTotal());
    }

    @Override
    public VaultAdminSiteVo getSite(Long siteId) {
        VaultAdminSiteVo vo = adminMapper.selectSiteById(siteId);
        if (vo == null) {
            throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.NOT_FOUND, "站点不存在");
        }
        if (vo.getSlug() != null) {
            vo.setPublicUrl("/p/" + vo.getSlug());
        }
        return vo;
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public VaultAdminSiteVo updateSiteVisibility(Long siteId, String visibility) {
        String normalized = normalizeRequiredVisibility(visibility);
        VaultPublishSite site = requireSite(siteId);
        site.setVisibility(normalized);
        site.setUpdateTime(new Date());
        publishSiteMapper.updateById(site);
        return getSite(siteId);
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public VaultAdminSiteVo clearSiteDomain(Long siteId) {
        requireSite(siteId);
        publishSiteMapper.update(null, new LambdaUpdateWrapper<VaultPublishSite>()
            .eq(VaultPublishSite::getId, siteId)
            .set(VaultPublishSite::getCustomDomain, null)
            .set(VaultPublishSite::getDomainVerifyToken, null)
            .set(VaultPublishSite::getDomainVerified, false)
            .set(VaultPublishSite::getDomainVerifiedAt, null)
            .set(VaultPublishSite::getUpdateTime, new Date()));
        return getSite(siteId);
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public void deleteSite(Long siteId) {
        VaultPublishSite site = requireSite(siteId);
        publishPageMapper.delete(new LambdaQueryWrapper<VaultPublishPage>()
            .eq(VaultPublishPage::getSiteId, site.getId()));
        publishReleaseMapper.delete(new LambdaQueryWrapper<VaultPublishRelease>()
            .eq(VaultPublishRelease::getSiteId, site.getId()));
        publishDailyStatMapper.delete(new LambdaQueryWrapper<VaultPublishDailyStat>()
            .eq(VaultPublishDailyStat::getOwnerType, OWNER_SITE)
            .eq(VaultPublishDailyStat::getOwnerId, site.getId()));
        publishAssetMapper.delete(new LambdaQueryWrapper<VaultPublishAsset>()
            .eq(VaultPublishAsset::getOwnerType, OWNER_SITE)
            .eq(VaultPublishAsset::getOwnerId, site.getId()));
        publishSiteMapper.deleteById(site.getId());
    }

    @Override
    public PageResult<VaultAdminSitePageVo> listSitePages(Long siteId, String keyword, PageQuery pageQuery) {
        requireSite(siteId);
        String kw = blankToNull(keyword);
        LambdaQueryWrapper<VaultPublishPage> wrapper = new LambdaQueryWrapper<VaultPublishPage>()
            .eq(VaultPublishPage::getSiteId, siteId);
        if (kw != null) {
            wrapper.and(w -> w.like(VaultPublishPage::getRelPath, kw)
                .or().like(VaultPublishPage::getTitle, kw)
                .or().like(VaultPublishPage::getPermalink, kw));
        }
        wrapper.orderByAsc(VaultPublishPage::getSortOrder)
            .orderByAsc(VaultPublishPage::getRelPath);
        Page<VaultPublishPage> page = publishPageMapper.selectPage(pageQuery.build(), wrapper);
        List<VaultAdminSitePageVo> records = page.getRecords().stream()
            .map(VaultAdminPublishServiceImpl::toPageVo)
            .toList();
        return PageResult.build(records, page.getTotal());
    }

    @Override
    public VaultAdminSitePageContentVo getSitePageContent(Long siteId, Long pageId) {
        requireSite(siteId);
        VaultPublishPage page = publishPageMapper.selectById(pageId);
        if (page == null || !Objects.equals(page.getSiteId(), siteId)) {
            throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.NOT_FOUND, "站点页面不存在");
        }
        String body = publishPageMapper.selectContentById(page.getId());
        if (body == null) {
            body = page.getContent();
        }
        List<VaultPublishAsset> siteAssets = publishAssetMapper.selectList(new LambdaQueryWrapper<VaultPublishAsset>()
            .eq(VaultPublishAsset::getOwnerType, OWNER_SITE)
            .eq(VaultPublishAsset::getOwnerId, siteId)
            .orderByAsc(VaultPublishAsset::getRelPath));

        VaultAdminSitePageContentVo vo = new VaultAdminSitePageContentVo();
        vo.setPageId(String.valueOf(page.getId()));
        vo.setSiteId(String.valueOf(page.getSiteId()));
        vo.setRelPath(page.getRelPath());
        vo.setPermalink(page.getPermalink());
        vo.setTitle(page.getTitle());
        vo.setContentHash(page.getContentHash());
        vo.setSizeBytes(page.getSizeBytes() == null ? 0L : page.getSizeBytes());
        vo.setContent(body == null ? "" : body);
        vo.setAssets(siteAssets == null ? List.of() : siteAssets.stream().map(VaultAdminPublishServiceImpl::toAssetVo).toList());
        return vo;
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public void removeSitePage(Long siteId, Long pageId) {
        VaultPublishSite site = requireSite(siteId);
        VaultPublishPage page = publishPageMapper.selectById(pageId);
        if (page == null || !Objects.equals(page.getSiteId(), siteId)) {
            throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.NOT_FOUND, "站点页面不存在");
        }
        String removedRelPath = page.getRelPath();
        publishPageMapper.deleteById(page.getId());

        List<VaultPublishPage> remainingPages = publishPageMapper.selectList(new LambdaQueryWrapper<VaultPublishPage>()
            .eq(VaultPublishPage::getSiteId, siteId));
        long pageBytes = remainingPages.stream()
            .mapToLong(p -> p.getSizeBytes() == null ? 0L : p.getSizeBytes())
            .sum();
        List<VaultPublishAsset> siteAssets = publishAssetMapper.selectList(new LambdaQueryWrapper<VaultPublishAsset>()
            .eq(VaultPublishAsset::getOwnerType, OWNER_SITE)
            .eq(VaultPublishAsset::getOwnerId, siteId));
        long assetBytes = siteAssets.stream()
            .mapToLong(a -> a.getSizeBytes() == null ? 0L : a.getSizeBytes())
            .sum();

        if (removedRelPath != null && removedRelPath.equals(site.getHomePath())) {
            site.setHomePath(null);
        }
        site.setPublishedCount(remainingPages.size());
        site.setTotalBytes(pageBytes + assetBytes);
        site.setUpdateTime(new Date());
        publishSiteMapper.updateById(site);

        if (removedRelPath != null && !removedRelPath.isBlank()) {
            scrubPageFromReleases(siteId, removedRelPath, assetBytes);
        }
    }

    private record ReleasePageSnapshot(String relPath, String permalink, String title, String content, Integer sortOrder) {
    }

    private void scrubPageFromReleases(Long siteId, String removedRelPath, long assetBytes) {
        List<VaultPublishRelease> releases = publishReleaseMapper.selectList(new LambdaQueryWrapper<VaultPublishRelease>()
            .eq(VaultPublishRelease::getSiteId, siteId));
        if (releases == null || releases.isEmpty()) {
            return;
        }
        for (VaultPublishRelease release : releases) {
            String snapshotJson = publishReleaseMapper.selectSnapshotJsonById(release.getId());
            if (snapshotJson == null || snapshotJson.isBlank()) {
                continue;
            }
            List<ReleasePageSnapshot> pages;
            try {
                pages = jsonMapper.readValue(snapshotJson, new TypeReference<List<ReleasePageSnapshot>>() {
                });
            } catch (Exception ignored) {
                continue;
            }
            List<ReleasePageSnapshot> filtered = pages.stream()
                .filter(p -> !removedRelPath.equals(p.relPath()))
                .toList();
            if (filtered.size() == pages.size()) {
                continue;
            }
            try {
                release.setSnapshotJson(jsonMapper.writeValueAsString(filtered));
                release.setPublishedCount(filtered.size());
                long filteredPageBytes = filtered.stream()
                    .mapToLong(p -> p.content() == null ? 0L : p.content().getBytes(java.nio.charset.StandardCharsets.UTF_8).length)
                    .sum();
                release.setTotalBytes(filteredPageBytes + assetBytes);
                publishReleaseMapper.updateById(release);
            } catch (Exception ignored) {
                // Best-effort snapshot scrub.
            }
        }
    }

    private static void evictSysConfigCache(String configKey) {
        try {
            CacheUtils.evict(CacheNames.SYS_CONFIG, configKey);
        } catch (Exception ignored) {
            // Ignore when running outside a full Spring cache context (e.g. unit tests).
        }
    }

    @Override
    public PageResult<VaultAdminPublishAssetVo> listSiteAssets(Long siteId, String keyword, PageQuery pageQuery) {
        requireSite(siteId);
        String kw = blankToNull(keyword);
        LambdaQueryWrapper<VaultPublishAsset> wrapper = new LambdaQueryWrapper<VaultPublishAsset>()
            .eq(VaultPublishAsset::getOwnerType, OWNER_SITE)
            .eq(VaultPublishAsset::getOwnerId, siteId);
        if (kw != null) {
            wrapper.and(w -> w.like(VaultPublishAsset::getRelPath, kw)
                .or().like(VaultPublishAsset::getMimeType, kw)
                .or().like(VaultPublishAsset::getContentHash, kw));
        }
        wrapper.orderByDesc(VaultPublishAsset::getCreateTime).orderByDesc(VaultPublishAsset::getId);
        Page<VaultPublishAsset> page = publishAssetMapper.selectPage(pageQuery.build(), wrapper);
        List<VaultAdminPublishAssetVo> records = page.getRecords().stream()
            .map(VaultAdminPublishServiceImpl::toAssetVo)
            .toList();
        return PageResult.build(records, page.getTotal());
    }

    @Override
    public List<VaultAdminSiteReleaseVo> listSiteReleases(Long siteId) {
        requireSite(siteId);
        List<VaultPublishRelease> rows = publishReleaseMapper.selectList(new LambdaQueryWrapper<VaultPublishRelease>()
            .eq(VaultPublishRelease::getSiteId, siteId)
            .orderByDesc(VaultPublishRelease::getVersionNo));
        return rows.stream().map(r -> {
            VaultAdminSiteReleaseVo vo = new VaultAdminSiteReleaseVo();
            vo.setReleaseId(String.valueOf(r.getId()));
            vo.setSiteId(String.valueOf(r.getSiteId()));
            vo.setVersionNo(r.getVersionNo() == null ? 0 : r.getVersionNo());
            vo.setSummary(r.getSummary());
            vo.setPublishedCount(r.getPublishedCount() == null ? 0 : r.getPublishedCount());
            vo.setTotalBytes(r.getTotalBytes() == null ? 0L : r.getTotalBytes());
            vo.setCreateTime(r.getCreateTime());
            return vo;
        }).toList();
    }

    @Override
    public VaultPublishStatsVo getSiteStats(Long siteId, int rawDays) {
        requireSite(siteId);
        int days = rawDays <= 0 ? 14 : Math.max(7, Math.min(90, rawDays));
        LocalDate end = LocalDate.now(ZoneOffset.UTC);
        LocalDate start = end.minusDays(days - 1L);
        String startStr = start.toString();

        List<VaultPublishDailyStat> allRows = publishDailyStatMapper.selectList(
            new LambdaQueryWrapper<VaultPublishDailyStat>()
                .eq(VaultPublishDailyStat::getOwnerType, OWNER_SITE)
                .eq(VaultPublishDailyStat::getOwnerId, siteId)
                .orderByAsc(VaultPublishDailyStat::getStatDate));

        long totalViews = 0L;
        Map<String, Long> byDate = new HashMap<>();
        for (VaultPublishDailyStat row : allRows) {
            long views = row.getViewCount() == null ? 0L : row.getViewCount();
            totalViews += views;
            if (row.getStatDate() != null && row.getStatDate().compareTo(startStr) >= 0) {
                byDate.put(row.getStatDate(), views);
            }
        }

        List<VaultPublishStatsVo.DailyPoint> daily = new ArrayList<>(days);
        long todayViews = 0L;
        long last7Views = 0L;
        String todayStr = end.toString();
        String last7Start = end.minusDays(6).toString();
        for (int i = 0; i < days; i++) {
            String day = start.plusDays(i).toString();
            long views = byDate.getOrDefault(day, 0L);
            daily.add(new VaultPublishStatsVo.DailyPoint(day, views));
            if (todayStr.equals(day)) {
                todayViews = views;
            }
            if (day.compareTo(last7Start) >= 0) {
                last7Views += views;
            }
        }

        VaultPublishStatsVo vo = new VaultPublishStatsVo();
        vo.setTotalViews(totalViews);
        vo.setTodayViews(todayViews);
        vo.setLast7DaysViews(last7Views);
        vo.setDaily(daily);
        return vo;
    }

    @Override
    public VaultPublishAsset requirePublishAssetForAdminRead(Long assetId) {
        VaultPublishAsset asset = publishAssetMapper.selectById(assetId);
        if (asset == null) {
            throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.ASSET_NOT_FOUND, "发布附件不存在");
        }
        if (VaultPublishAsset.BACKEND_OSS.equals(asset.getStorageBackend())
            && asset.getStorageKey() != null && !asset.getStorageKey().isBlank()
            && assetStorage != null) {
            try {
                String bucket = VaultPublishAsset.BUCKET_PUBLIC.equals(asset.getVisibilityBucket())
                    ? blankToNull(storageProperties.getPublishPublicBucket())
                    : blankToNull(storageProperties.getPublishPrivateBucket());
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                assetStorage.streamFromBucket(asset.getConfigId(), bucket, asset.getStorageKey(), 0L, -1L, out);
                asset.setContent(out.toByteArray());
                return asset;
            } catch (Exception ex) {
                throw new VaultBusinessException(HttpStatus.ERROR, VaultErrorCodes.ASSET_STORAGE_UNAVAILABLE,
                    "读取对象存储附件失败: " + ex.getMessage());
            }
        }
        if (asset.getContent() == null) {
            asset.setContent(publishAssetMapper.selectContentById(asset.getId()));
        }
        if (asset.getContent() == null) {
            throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.ASSET_NOT_FOUND, "附件内容为空");
        }
        return asset;
    }

    @Override
    public PageResult<xin.v5ai.vault.domain.vo.admin.VaultAdminReviewItemVo> listReviews(
        String ownerType, String reviewStatus, String keyword, PageQuery pageQuery) {
        String normalizedType = normalizeFilter(ownerType, ALLOWED_OWNER_TYPES, "ownerType 无效");
        String normalizedStatus = normalizeFilter(reviewStatus, ALLOWED_REVIEW_STATUS, "reviewStatus 无效");
        Page<xin.v5ai.vault.domain.vo.admin.VaultAdminReviewItemVo> page = adminMapper.selectReviewPage(
            pageQuery.build(),
            normalizedType,
            normalizedStatus,
            blankToNull(keyword)
        );
        return PageResult.build(page.getRecords(), page.getTotal());
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public void approveReview(String ownerType, Long ownerId, Long reviewerId) {
        String normalizedType = normalizeRequiredOwnerType(ownerType);
        Date now = new Date();
        Long authorUserId;
        String title;
        String targetRef;
        if (OWNER_SHARE.equals(normalizedType)) {
            VaultShareNote share = requireShare(ownerId);
            authorUserId = share.getUserId();
            title = share.getTitle();
            targetRef = share.getSourcePath();
            share.setReviewStatus(VaultPublishServiceImpl.REVIEW_APPROVED);
            share.setReviewRemark(null);
            share.setReviewedBy(reviewerId);
            share.setReviewedAt(now);
            share.setUpdateTime(now);
            shareNoteMapper.updateById(share);
        } else {
            VaultPublishSite site = requireSite(ownerId);
            authorUserId = site.getUserId();
            title = site.getTitle();
            targetRef = site.getSlug();
            site.setReviewStatus(VaultPublishServiceImpl.REVIEW_APPROVED);
            site.setReviewRemark(null);
            site.setReviewedBy(reviewerId);
            site.setReviewedAt(now);
            site.setUpdateTime(now);
            publishSiteMapper.updateById(site);
        }
        recordReviewLog(normalizedType, ownerId, "approve", reviewerId, null, now);
        if (reviewNotifier != null && authorUserId != null) {
            reviewNotifier.notifyReviewResult(new VaultPublishReviewNotifier.ReviewResultNotifyPayload(
                normalizedType, ownerId, authorUserId, title, targetRef, "approve", null, now
            ));
        }
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public void rejectReview(String ownerType, Long ownerId, String reason, Long reviewerId) {
        String normalizedType = normalizeRequiredOwnerType(ownerType);
        String cleanReason = blankToNull(reason);
        if (cleanReason == null) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, "驳回原因不能为空");
        }
        Date now = new Date();
        Long authorUserId;
        String title;
        String targetRef;
        if (OWNER_SHARE.equals(normalizedType)) {
            VaultShareNote share = requireShare(ownerId);
            authorUserId = share.getUserId();
            title = share.getTitle();
            targetRef = share.getSourcePath();
            share.setReviewStatus(VaultPublishServiceImpl.REVIEW_REJECTED);
            share.setReviewRemark(cleanReason);
            share.setReviewedBy(reviewerId);
            share.setReviewedAt(now);
            share.setUpdateTime(now);
            shareNoteMapper.updateById(share);
        } else {
            VaultPublishSite site = requireSite(ownerId);
            authorUserId = site.getUserId();
            title = site.getTitle();
            targetRef = site.getSlug();
            site.setReviewStatus(VaultPublishServiceImpl.REVIEW_REJECTED);
            site.setReviewRemark(cleanReason);
            site.setReviewedBy(reviewerId);
            site.setReviewedAt(now);
            site.setUpdateTime(now);
            publishSiteMapper.updateById(site);
        }
        recordReviewLog(normalizedType, ownerId, "reject", reviewerId, cleanReason, now);
        if (reviewNotifier != null && authorUserId != null) {
            reviewNotifier.notifyReviewResult(new VaultPublishReviewNotifier.ReviewResultNotifyPayload(
                normalizedType, ownerId, authorUserId, title, targetRef, "reject", cleanReason, now
            ));
        }
    }

    private void recordReviewLog(String ownerType, Long ownerId, String action, Long operatorId, String remark, Date now) {
        if (reviewLogMapper == null) {
            return;
        }
        xin.v5ai.vault.domain.VaultPublishReviewLog log = new xin.v5ai.vault.domain.VaultPublishReviewLog();
        log.setOwnerType(ownerType);
        log.setOwnerId(ownerId);
        log.setAction(action);
        log.setOperatorId(operatorId);
        log.setRemark(remark);
        log.setCreateTime(now);
        reviewLogMapper.insert(log);
    }

    private static String normalizeRequiredOwnerType(String raw) {
        String clean = blankToNull(raw);
        if (clean == null) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, "ownerType 不能为空");
        }
        String lower = clean.toLowerCase(Locale.ROOT);
        if (!ALLOWED_OWNER_TYPES.contains(lower)) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, "ownerType 无效");
        }
        return lower;
    }

    @Override
    public PageResult<xin.v5ai.vault.domain.vo.admin.VaultAdminReportVo> listReports(
        String status, String ownerType, String reasonType, String keyword, PageQuery pageQuery) {
        String normalizedStatus = normalizeFilter(status, ALLOWED_REPORT_STATUS, "status 无效");
        String normalizedType = normalizeFilter(ownerType, ALLOWED_OWNER_TYPES, "ownerType 无效");
        String normalizedReason = normalizeFilter(reasonType, ALLOWED_REPORT_REASONS, "reasonType 无效");
        Page<xin.v5ai.vault.domain.vo.admin.VaultAdminReportVo> page = adminMapper.selectReportPage(
            pageQuery.build(),
            normalizedStatus,
            normalizedType,
            normalizedReason,
            blankToNull(keyword)
        );
        return PageResult.build(page.getRecords(), page.getTotal());
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public void handleReport(Long reportId, xin.v5ai.vault.domain.bo.admin.VaultAdminReportHandleBo bo, Long handlerId) {
        if (reportMapper == null) {
            throw new VaultBusinessException(HttpStatus.ERROR, VaultErrorCodes.NOT_FOUND, "举报模块未初始化");
        }
        xin.v5ai.vault.domain.VaultPublishReport report = reportMapper.selectById(reportId);
        if (report == null) {
            throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.NOT_FOUND, "举报记录不存在");
        }
        String action = blankToNull(bo.getAction());
        if (action == null || !ALLOWED_REPORT_ACTIONS.contains(action.toLowerCase(Locale.ROOT))) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, "处置动作无效");
        }
        String normalizedAction = action.toLowerCase(Locale.ROOT);
        String remark = blankToNull(bo.getRemark());
        Date now = new Date();

        if ("ignore".equals(normalizedAction)) {
            report.setStatus("ignored");
            report.setHandleAction("ignore");
            report.setHandleRemark(remark);
            report.setHandledBy(handlerId);
            report.setHandledAt(now);
            reportMapper.updateById(report);
            return;
        }

        String takedownReason = remark != null ? remark : "因用户举报被管理员下架";
        Long authorUserId = null;
        String targetTitle = null;
        String targetRef = null;
        if (OWNER_SHARE.equals(report.getOwnerType())) {
            VaultShareNote share = shareNoteMapper.selectById(report.getOwnerId());
            if (share != null) {
                authorUserId = share.getUserId();
                targetTitle = share.getTitle();
                targetRef = share.getSourcePath();
                share.setStatus(STATUS_REVOKED);
                share.setReviewStatus(VaultPublishServiceImpl.REVIEW_REJECTED);
                share.setReviewRemark(takedownReason);
                share.setReviewedBy(handlerId);
                share.setReviewedAt(now);
                share.setUpdateTime(now);
                shareNoteMapper.updateById(share);
                publishAssetMapper.delete(new LambdaQueryWrapper<VaultPublishAsset>()
                    .eq(VaultPublishAsset::getOwnerType, OWNER_SHARE)
                    .eq(VaultPublishAsset::getOwnerId, share.getId()));
            }
        } else if (OWNER_SITE.equals(report.getOwnerType())) {
            VaultPublishSite site = publishSiteMapper.selectById(report.getOwnerId());
            if (site != null) {
                authorUserId = site.getUserId();
                targetTitle = site.getTitle();
                targetRef = site.getSlug();
                site.setVisibility("private");
                site.setReviewStatus(VaultPublishServiceImpl.REVIEW_REJECTED);
                site.setReviewRemark(takedownReason);
                site.setReviewedBy(handlerId);
                site.setReviewedAt(now);
                site.setUpdateTime(now);
                publishSiteMapper.updateById(site);
            }
        }
        recordReviewLog(report.getOwnerType(), report.getOwnerId(), "reject", handlerId, takedownReason, now);

        report.setStatus("resolved");
        report.setHandleAction(normalizedAction);
        report.setHandleRemark(remark);
        report.setHandledBy(handlerId);
        report.setHandledAt(now);
        reportMapper.updateById(report);

        reportMapper.update(null, new LambdaUpdateWrapper<xin.v5ai.vault.domain.VaultPublishReport>()
            .eq(xin.v5ai.vault.domain.VaultPublishReport::getOwnerType, report.getOwnerType())
            .eq(xin.v5ai.vault.domain.VaultPublishReport::getOwnerId, report.getOwnerId())
            .eq(xin.v5ai.vault.domain.VaultPublishReport::getStatus, "pending")
            .set(xin.v5ai.vault.domain.VaultPublishReport::getStatus, "resolved")
            .set(xin.v5ai.vault.domain.VaultPublishReport::getHandleAction, normalizedAction)
            .set(xin.v5ai.vault.domain.VaultPublishReport::getHandleRemark, remark)
            .set(xin.v5ai.vault.domain.VaultPublishReport::getHandledBy, handlerId)
            .set(xin.v5ai.vault.domain.VaultPublishReport::getHandledAt, now));

        if (reviewNotifier != null && authorUserId != null) {
            reviewNotifier.notifyReviewResult(new VaultPublishReviewNotifier.ReviewResultNotifyPayload(
                report.getOwnerType(), report.getOwnerId(), authorUserId, targetTitle, targetRef, "takedown", takedownReason, now
            ));
        }

        if ("takedown_and_ban".equals(normalizedAction) && authorUserId != null) {
            xin.v5ai.vault.domain.bo.admin.VaultAdminUserBanBo banBo = new xin.v5ai.vault.domain.bo.admin.VaultAdminUserBanBo();
            banBo.setBanned(true);
            banBo.setReason(blankToNull(bo.getBanReason()) != null ? blankToNull(bo.getBanReason()) : takedownReason);
            banBo.setTakedownExisting(Boolean.TRUE.equals(bo.getTakedownAllOfUser()));
            updateUserPublishBan(authorUserId, banBo, handlerId);
        }
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public void updateUserPublishBan(Long userId, xin.v5ai.vault.domain.bo.admin.VaultAdminUserBanBo bo, Long operatorId) {
        if (userQuotaMapper == null) {
            throw new VaultBusinessException(HttpStatus.ERROR, VaultErrorCodes.NOT_FOUND, "用户配额模块未初始化");
        }
        if (adminMapper.existsUserById(userId) <= 0) {
            throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.NOT_FOUND, "目标用户不存在");
        }
        boolean banned = Boolean.TRUE.equals(bo.getBanned());
        String reason = banned ? blankToNull(bo.getReason()) : null;
        Date banUntil = banned ? bo.getBanUntil() : null;
        boolean takedownExisting = banned && Boolean.TRUE.equals(bo.getTakedownExisting());
        Date now = new Date();

        xin.v5ai.vault.domain.VaultUserQuota quota = userQuotaMapper.selectById(userId);
        if (quota == null) {
            quota = new xin.v5ai.vault.domain.VaultUserQuota();
            quota.setUserId(userId);
            quota.setPublishBanned(banned ? "1" : "0");
            quota.setPublishBanReason(reason);
            quota.setPublishBanUntil(banUntil);
            quota.setCreateBy(operatorId);
            quota.setCreateTime(now);
            quota.setUpdateBy(operatorId);
            quota.setUpdateTime(now);
            userQuotaMapper.insert(quota);
        } else {
            quota.setPublishBanned(banned ? "1" : "0");
            quota.setPublishBanReason(reason);
            quota.setPublishBanUntil(banUntil);
            quota.setUpdateBy(operatorId);
            quota.setUpdateTime(now);
            userQuotaMapper.updateById(quota);
        }

        if (takedownExisting) {
            List<VaultShareNote> activeShares = shareNoteMapper.selectList(new LambdaQueryWrapper<VaultShareNote>()
                .eq(VaultShareNote::getUserId, userId)
                .eq(VaultShareNote::getStatus, "1"));
            if (activeShares != null) {
                for (VaultShareNote share : activeShares) {
                    share.setStatus(STATUS_REVOKED);
                    share.setUpdateTime(now);
                    shareNoteMapper.updateById(share);
                    publishAssetMapper.delete(new LambdaQueryWrapper<VaultPublishAsset>()
                        .eq(VaultPublishAsset::getOwnerType, OWNER_SHARE)
                        .eq(VaultPublishAsset::getOwnerId, share.getId()));
                }
            }
            publishSiteMapper.update(null, new LambdaUpdateWrapper<VaultPublishSite>()
                .eq(VaultPublishSite::getUserId, userId)
                .eq(VaultPublishSite::getDelFlag, "0")
                .ne(VaultPublishSite::getVisibility, "private")
                .set(VaultPublishSite::getVisibility, "private")
                .set(VaultPublishSite::getUpdateTime, now));
        }

        if (reviewNotifier != null) {
            reviewNotifier.notifyUserPublishBan(new VaultPublishReviewNotifier.UserBanNotifyPayload(
                userId, banned, reason, banUntil, takedownExisting, now
            ));
        }
    }

    @Override
    public PageResult<xin.v5ai.vault.domain.vo.admin.VaultAdminSensitiveWordVo> listSensitiveWords(
        String keyword, String action, String category, Boolean enabled, PageQuery pageQuery) {
        if (sensitiveWordMapper == null) {
            return PageResult.build(List.of(), 0L);
        }
        String normalizedAction = normalizeFilter(action, ALLOWED_WORD_ACTIONS, "action 无效");
        String normalizedCategory = normalizeFilter(category, ALLOWED_WORD_CATEGORIES, "category 无效");
        String kw = blankToNull(keyword);
        LambdaQueryWrapper<xin.v5ai.vault.domain.VaultSensitiveWord> wrapper =
            new LambdaQueryWrapper<xin.v5ai.vault.domain.VaultSensitiveWord>();
        if (kw != null) {
            wrapper.and(w -> w.like(xin.v5ai.vault.domain.VaultSensitiveWord::getWord, kw)
                .or().like(xin.v5ai.vault.domain.VaultSensitiveWord::getRemark, kw));
        }
        if (normalizedAction != null) {
            wrapper.eq(xin.v5ai.vault.domain.VaultSensitiveWord::getAction, normalizedAction);
        }
        if (normalizedCategory != null) {
            wrapper.eq(xin.v5ai.vault.domain.VaultSensitiveWord::getCategory, normalizedCategory);
        }
        if (enabled != null) {
            wrapper.eq(xin.v5ai.vault.domain.VaultSensitiveWord::getEnabled, enabled ? "1" : "0");
        }
        wrapper.orderByDesc(xin.v5ai.vault.domain.VaultSensitiveWord::getUpdateTime)
            .orderByDesc(xin.v5ai.vault.domain.VaultSensitiveWord::getId);
        Page<xin.v5ai.vault.domain.VaultSensitiveWord> page = sensitiveWordMapper.selectPage(pageQuery.build(), wrapper);
        List<xin.v5ai.vault.domain.vo.admin.VaultAdminSensitiveWordVo> records = page.getRecords().stream()
            .map(VaultAdminPublishServiceImpl::toSensitiveWordVo)
            .toList();
        return PageResult.build(records, page.getTotal());
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public xin.v5ai.vault.domain.vo.admin.VaultAdminSensitiveWordVo createSensitiveWord(
        xin.v5ai.vault.domain.bo.admin.VaultAdminSensitiveWordBo bo) {
        requireSensitiveWordMapper();
        String word = normalizeSensitiveWord(bo.getWord());
        String action = normalizeWordAction(bo.getAction());
        String category = normalizeWordCategory(bo.getCategory());
        boolean enabled = bo.getEnabled() == null || Boolean.TRUE.equals(bo.getEnabled());

        Long dup = sensitiveWordMapper.selectCount(new LambdaQueryWrapper<xin.v5ai.vault.domain.VaultSensitiveWord>()
            .eq(xin.v5ai.vault.domain.VaultSensitiveWord::getWord, word));
        if (dup != null && dup > 0L) {
            throw new VaultBusinessException(HttpStatus.CONFLICT, VaultErrorCodes.PATH_INVALID, "该敏感词已存在：" + word);
        }

        Date now = new Date();
        xin.v5ai.vault.domain.VaultSensitiveWord entity = new xin.v5ai.vault.domain.VaultSensitiveWord();
        entity.setWord(word);
        entity.setAction(action);
        entity.setCategory(category);
        entity.setEnabled(enabled ? "1" : "0");
        entity.setRemark(blankToNull(bo.getRemark()));
        entity.setCreateTime(now);
        entity.setUpdateTime(now);
        sensitiveWordMapper.insert(entity);
        reloadSensitiveWords();
        return toSensitiveWordVo(entity);
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public Map<String, Object> batchImportSensitiveWords(xin.v5ai.vault.domain.bo.admin.VaultAdminSensitiveWordBatchBo bo) {
        requireSensitiveWordMapper();
        String action = normalizeWordAction(bo.getAction());
        String category = normalizeWordCategory(bo.getCategory());
        String rawText = bo.getWordsText() == null ? "" : bo.getWordsText();
        String[] parts = rawText.split("[\\r\\n,，;；]+");

        java.util.LinkedHashSet<String> candidates = new java.util.LinkedHashSet<>();
        for (String part : parts) {
            String trimmed = blankToNull(part);
            if (trimmed == null) continue;
            if (trimmed.length() > 128) {
                trimmed = trimmed.substring(0, 128);
            }
            if (!xin.v5ai.vault.moderation.DfaSensitiveWordMatcher.normalizeWord(trimmed).isEmpty()) {
                candidates.add(trimmed);
            }
        }
        if (candidates.isEmpty()) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, "未解析到有效的敏感词");
        }

        List<xin.v5ai.vault.domain.VaultSensitiveWord> existingRows = sensitiveWordMapper.selectList(
            new LambdaQueryWrapper<xin.v5ai.vault.domain.VaultSensitiveWord>()
                .in(xin.v5ai.vault.domain.VaultSensitiveWord::getWord, candidates));
        java.util.Set<String> existingWords = new java.util.HashSet<>();
        if (existingRows != null) {
            for (xin.v5ai.vault.domain.VaultSensitiveWord row : existingRows) {
                if (row.getWord() != null) {
                    existingWords.add(row.getWord().toLowerCase(Locale.ROOT));
                }
            }
        }

        Date now = new Date();
        int insertedCount = 0;
        int skippedCount = 0;
        for (String word : candidates) {
            if (existingWords.contains(word.toLowerCase(Locale.ROOT))) {
                skippedCount++;
                continue;
            }
            xin.v5ai.vault.domain.VaultSensitiveWord entity = new xin.v5ai.vault.domain.VaultSensitiveWord();
            entity.setWord(word);
            entity.setAction(action);
            entity.setCategory(category);
            entity.setEnabled("1");
            entity.setCreateTime(now);
            entity.setUpdateTime(now);
            sensitiveWordMapper.insert(entity);
            existingWords.add(word.toLowerCase(Locale.ROOT));
            insertedCount++;
        }

        if (insertedCount > 0) {
            reloadSensitiveWords();
        }
        Map<String, Object> result = new HashMap<>();
        result.put("insertedCount", insertedCount);
        result.put("skippedCount", skippedCount);
        result.put("totalParsed", candidates.size());
        return result;
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public xin.v5ai.vault.domain.vo.admin.VaultAdminSensitiveWordVo updateSensitiveWord(
        Long wordId, xin.v5ai.vault.domain.bo.admin.VaultAdminSensitiveWordBo bo) {
        requireSensitiveWordMapper();
        xin.v5ai.vault.domain.VaultSensitiveWord entity = sensitiveWordMapper.selectById(wordId);
        if (entity == null) {
            throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.NOT_FOUND, "敏感词记录不存在");
        }
        String word = normalizeSensitiveWord(bo.getWord());
        if (!word.equalsIgnoreCase(entity.getWord())) {
            Long dup = sensitiveWordMapper.selectCount(new LambdaQueryWrapper<xin.v5ai.vault.domain.VaultSensitiveWord>()
                .eq(xin.v5ai.vault.domain.VaultSensitiveWord::getWord, word)
                .ne(xin.v5ai.vault.domain.VaultSensitiveWord::getId, wordId));
            if (dup != null && dup > 0L) {
                throw new VaultBusinessException(HttpStatus.CONFLICT, VaultErrorCodes.PATH_INVALID, "该敏感词已存在：" + word);
            }
        }
        entity.setWord(word);
        if (bo.getAction() != null && !bo.getAction().isBlank()) {
            entity.setAction(normalizeWordAction(bo.getAction()));
        }
        if (bo.getCategory() != null && !bo.getCategory().isBlank()) {
            entity.setCategory(normalizeWordCategory(bo.getCategory()));
        }
        if (bo.getEnabled() != null) {
            entity.setEnabled(Boolean.TRUE.equals(bo.getEnabled()) ? "1" : "0");
        }
        entity.setRemark(blankToNull(bo.getRemark()));
        entity.setUpdateTime(new Date());
        sensitiveWordMapper.updateById(entity);
        reloadSensitiveWords();
        return toSensitiveWordVo(entity);
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public void deleteSensitiveWord(Long wordId) {
        requireSensitiveWordMapper();
        xin.v5ai.vault.domain.VaultSensitiveWord entity = sensitiveWordMapper.selectById(wordId);
        if (entity == null) {
            throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.NOT_FOUND, "敏感词记录不存在");
        }
        sensitiveWordMapper.deleteById(wordId);
        reloadSensitiveWords();
    }

    private void requireSensitiveWordMapper() {
        if (sensitiveWordMapper == null) {
            throw new VaultBusinessException(HttpStatus.ERROR, VaultErrorCodes.NOT_FOUND, "敏感词模块未初始化");
        }
    }

    private void reloadSensitiveWords() {
        if (moderationService != null) {
            moderationService.reloadLocalDictionary();
        }
    }

    private static String normalizeSensitiveWord(String raw) {
        String clean = blankToNull(raw);
        if (clean == null || xin.v5ai.vault.moderation.DfaSensitiveWordMatcher.normalizeWord(clean).isEmpty()) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, "敏感词不能为空或仅包含分隔符号");
        }
        return clean;
    }

    private static String normalizeWordAction(String raw) {
        String clean = blankToNull(raw);
        if (clean == null) {
            return "block";
        }
        String lower = clean.toLowerCase(Locale.ROOT);
        if (!ALLOWED_WORD_ACTIONS.contains(lower)) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, "处置方式仅支持 block / review");
        }
        return lower;
    }

    private static String normalizeWordCategory(String raw) {
        String clean = blankToNull(raw);
        if (clean == null) {
            return "general";
        }
        String lower = clean.toLowerCase(Locale.ROOT);
        if (!ALLOWED_WORD_CATEGORIES.contains(lower)) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, "敏感词分类无效");
        }
        return lower;
    }

    private static xin.v5ai.vault.domain.vo.admin.VaultAdminSensitiveWordVo toSensitiveWordVo(
        xin.v5ai.vault.domain.VaultSensitiveWord row) {
        xin.v5ai.vault.domain.vo.admin.VaultAdminSensitiveWordVo vo =
            new xin.v5ai.vault.domain.vo.admin.VaultAdminSensitiveWordVo();
        vo.setWordId(String.valueOf(row.getId()));
        vo.setWord(row.getWord());
        vo.setAction(row.getAction() == null ? "block" : row.getAction());
        vo.setCategory(row.getCategory() == null ? "general" : row.getCategory());
        vo.setEnabled("1".equals(row.getEnabled()));
        vo.setRemark(row.getRemark());
        vo.setCreateTime(row.getCreateTime());
        vo.setUpdateTime(row.getUpdateTime());
        return vo;
    }

    private VaultShareNote requireShare(Long shareId) {
        VaultShareNote share = shareNoteMapper.selectById(shareId);
        if (share == null) {
            throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.NOT_FOUND, "分享记录不存在");
        }
        return share;
    }

    private VaultPublishSite requireSite(Long siteId) {
        VaultPublishSite site = publishSiteMapper.selectById(siteId);
        if (site == null) {
            throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.NOT_FOUND, "站点不存在");
        }
        return site;
    }

    private Map<String, String> readPublishConfigMap() {
        List<Map<String, Object>> rows = adminMapper.selectSysConfigsByPrefix(CONFIG_PREFIX);
        Map<String, String> map = new HashMap<>();
        if (rows == null) {
            return map;
        }
        for (Map<String, Object> row : rows) {
            if (row == null) {
                continue;
            }
            Object k = row.containsKey("configKey") ? row.get("configKey") : row.get("configkey");
            Object v = row.containsKey("configValue") ? row.get("configValue") : row.get("configvalue");
            if (k != null && v != null) {
                map.put(String.valueOf(k), String.valueOf(v));
            }
        }
        return map;
    }

    private static VaultAdminSitePageVo toPageVo(VaultPublishPage page) {
        VaultAdminSitePageVo vo = new VaultAdminSitePageVo();
        vo.setPageId(String.valueOf(page.getId()));
        vo.setSiteId(String.valueOf(page.getSiteId()));
        vo.setRelPath(page.getRelPath());
        vo.setPermalink(page.getPermalink());
        vo.setTitle(page.getTitle());
        vo.setContentHash(page.getContentHash());
        vo.setSizeBytes(page.getSizeBytes() == null ? 0L : page.getSizeBytes());
        vo.setSortOrder(page.getSortOrder() == null ? 0 : page.getSortOrder());
        vo.setPublishedAt(page.getPublishedAt());
        vo.setUpdateTime(page.getUpdateTime());
        return vo;
    }

    private static VaultAdminPublishAssetVo toAssetVo(VaultPublishAsset asset) {
        VaultAdminPublishAssetVo vo = new VaultAdminPublishAssetVo();
        vo.setAssetId(String.valueOf(asset.getId()));
        vo.setOwnerType(asset.getOwnerType());
        vo.setOwnerId(String.valueOf(asset.getOwnerId()));
        vo.setRelPath(asset.getRelPath());
        vo.setContentHash(asset.getContentHash());
        vo.setMimeType(asset.getMimeType());
        vo.setSizeBytes(asset.getSizeBytes() == null ? 0L : asset.getSizeBytes());
        vo.setCreateTime(asset.getCreateTime());
        return vo;
    }

    private static String normalizeFilter(String raw, Set<String> allowed, String errMsg) {
        String clean = blankToNull(raw);
        if (clean == null) {
            return null;
        }
        String lower = clean.toLowerCase(Locale.ROOT);
        if (!allowed.contains(lower)) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, errMsg);
        }
        return lower;
    }

    private static String normalizeRequiredVisibility(String raw) {
        String clean = blankToNull(raw);
        if (clean == null) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, "visibility 不能为空");
        }
        String lower = clean.toLowerCase(Locale.ROOT);
        if (!ALLOWED_VISIBILITIES.contains(lower)) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, "visibility 无效");
        }
        return lower;
    }

    private static String blankToNull(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        return raw.trim();
    }

    private static boolean parseBool(String raw, boolean fallback) {
        if (raw == null || raw.isBlank()) {
            return fallback;
        }
        String trimmed = raw.trim().toLowerCase(Locale.ROOT);
        if ("true".equals(trimmed) || "1".equals(trimmed) || "y".equals(trimmed)) {
            return true;
        }
        if ("false".equals(trimmed) || "0".equals(trimmed) || "n".equals(trimmed)) {
            return false;
        }
        return fallback;
    }

    private static long toLong(Map<String, Object> row, String key) {
        if (row == null) {
            return 0L;
        }
        Object val = row.get(key);
        if (val instanceof Number number) {
            return number.longValue();
        }
        if (val != null) {
            try {
                return Long.parseLong(val.toString());
            } catch (NumberFormatException ignored) {
                return 0L;
            }
        }
        return 0L;
    }
}
