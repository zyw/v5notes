package xin.v5ai.vault.service.impl;

import cn.hutool.crypto.digest.BCrypt;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import org.redisson.api.RAtomicLong;
import org.redisson.api.RedissonClient;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;
import xin.v5ai.common.core.constant.HttpStatus;
import xin.v5ai.vault.VaultErrorCodes;
import xin.v5ai.vault.config.VaultStorageProperties;
import xin.v5ai.vault.domain.*;
import xin.v5ai.vault.domain.bo.*;
import xin.v5ai.vault.domain.vo.*;
import xin.v5ai.vault.exception.VaultBusinessException;
import xin.v5ai.vault.mapper.*;
import xin.v5ai.vault.moderation.ModerationRequest;
import xin.v5ai.vault.moderation.ModerationResult;
import xin.v5ai.vault.moderation.VaultContentModerationService;
import xin.v5ai.vault.service.IVaultPublishService;
import xin.v5ai.vault.service.VaultAssetStorage;
import xin.v5ai.vault.util.VaultDomainDnsVerifier;
import xin.v5ai.vault.util.VaultUnlockRateLimiter;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import javax.sql.DataSource;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;

@Service
public class VaultPublishServiceImpl implements IVaultPublishService {

    public static final String KEY_SHARE_ENABLE = "vault.share.enable";
    public static final String KEY_SITE_PUBLISH_ENABLE = "vault.publish.site.enable";
    public static final String KEY_BLOCK_PUBLIC_WHEN_DISABLED = "vault.publish.blockPublicReadWhenDisabled";
    public static final String KEY_REVIEW_ENABLE = "vault.publish.review.enable";
    public static final String KEY_REVIEW_NOTIFY_ADMIN_EMAIL = "vault.publish.review.notifyAdminEmail";
    public static final String KEY_ADMIN_BASE_URL = "vault.publish.adminBaseUrl";
    public static final String KEY_ALLOWED_ASSET_MIMES = "vault.publish.allowedAssetMimes";
    public static final String KEY_SENSITIVE_WORD_ENABLE = "vault.publish.sensitiveWord.enable";
    public static final String KEY_DISCLAIMER_ZH = "vault.publish.disclaimer.zh";
    public static final String KEY_DISCLAIMER_EN = "vault.publish.disclaimer.en";
    public static final String DEFAULT_DISCLAIMER_ZH = "本文由用户自行发布，不代表 V5Notes 立场";
    public static final String DEFAULT_DISCLAIMER_EN = "Published by the user. Views expressed do not represent V5Notes.";
    public static final String DEFAULT_ALLOWED_ASSET_MIMES =
        "image/png,image/jpeg,image/webp,image/gif,image/avif,application/pdf,audio/mpeg,audio/mp4,audio/ogg,audio/wav,video/mp4,video/webm";
    public static final String REVIEW_APPROVED = "approved";
    public static final String REVIEW_PENDING = "pending";
    public static final String REVIEW_REJECTED = "rejected";
    private static final String CONFIG_PREFIX = "vault.";

    private static final String OWNER_SHARE = "share";
    private static final String OWNER_SITE = "site";
    private static final String STATUS_ACTIVE = "1";
    private static final String STATUS_REVOKED = "0";

    private static final long MAX_ASSET_BYTES = 10L * 1024L * 1024L;
    private static final long UNLOCK_TTL_MS = 12L * 60L * 60L * 1000L;
    private static final Pattern SLUG_PATTERN = Pattern.compile("^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$");
    private static final Set<String> RESERVED_SLUGS = Set.of(
        "admin", "api", "auth", "assets", "public", "vault", "settings", "login", "register", "s", "p"
    );
    private static final Set<String> ALLOWED_VISIBILITIES = Set.of("private", "unlisted", "public");
    private static final Set<String> BLOCKED_ASSET_EXTENSIONS = Set.of(
        "html", "htm", "xhtml", "svg", "svgz", "js", "mjs", "cjs", "jsx", "ts", "tsx",
        "exe", "dll", "bat", "cmd", "sh", "bash", "zsh", "ps1", "php", "jsp", "asp", "aspx", "xml"
    );

    private static final int MAX_RELEASES_PER_SITE = 20;
    private static final int PUBLISH_RATE_LIMIT_PER_HOUR = 30;
    private static final long PUBLISH_RATE_WINDOW_MS = 60L * 60L * 1000L;
    private static final long DEFAULT_MAX_ACTIVE_SHARES = 200L;
    private static final int REPORT_RATE_LIMIT_PER_WINDOW = 3;
    private static final long REPORT_RATE_WINDOW_MS = 10L * 60L * 1000L;
    private static final int SEARCH_RATE_LIMIT_PER_MINUTE = 60;
    private static final long SEARCH_RATE_WINDOW_MS = 60L * 1000L;
    private static final long CONFIG_CACHE_TTL_MS = 30_000L;
    private static final Set<String> ALLOWED_REPORT_REASONS = Set.of("illegal", "porn", "scam", "copyright", "other");
    private static final Pattern DOMAIN_PATTERN = Pattern.compile(
        "^(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}$"
    );

    private static final char[] BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz".toCharArray();
    private static final SecureRandom RANDOM = new SecureRandom();

    private final VaultShareNoteMapper shareNoteMapper;
    private final VaultPublishSiteMapper publishSiteMapper;
    private final VaultPublishPageMapper publishPageMapper;
    private final VaultPublishAssetMapper publishAssetMapper;
    private final VaultPublishReleaseMapper publishReleaseMapper;
    private final VaultPublishDailyStatMapper publishDailyStatMapper;
    private final VaultAdminMapper adminMapper;
    private final JsonMapper jsonMapper;
    private final VaultDomainDnsVerifier dnsVerifier;
    private final RedissonClient redissonClient;
    private final VaultUnlockRateLimiter unlockRateLimiter;
    private final byte[] unlockHmacSecret;
    private final VaultPublishReviewNotifier reviewNotifier;
    private final VaultPublishReviewLogMapper reviewLogMapper;
    private final VaultUserQuotaMapper userQuotaMapper;
    private static final Logger log = LoggerFactory.getLogger(VaultPublishServiceImpl.class);
    static final int MAX_FALLBACK_RATE_KEYS = 4096;

    private final VaultPublishReportMapper reportMapper;
    private final VaultContentModerationService moderationService;
    private final DataSource dataSource;
    private final VaultAssetStorage assetStorage;
    private final VaultAssetUploadPendingMapper pendingMapper;
    private final VaultStorageProperties storageProperties;
    private final TransactionTemplate transactionTemplate;
    private final ConcurrentHashMap<String, FallbackRateBucket> fallbackRateWindows = new ConcurrentHashMap<>();
    private volatile CachedPublishConfig cachedPublishConfig;

    @Autowired
    public VaultPublishServiceImpl(
        VaultShareNoteMapper shareNoteMapper,
        VaultPublishSiteMapper publishSiteMapper,
        VaultPublishPageMapper publishPageMapper,
        VaultPublishAssetMapper publishAssetMapper,
        VaultPublishReleaseMapper publishReleaseMapper,
        VaultPublishDailyStatMapper publishDailyStatMapper,
        VaultAdminMapper adminMapper,
        ObjectProvider<JsonMapper> jsonMapperProvider,
        ObjectProvider<RedissonClient> redissonClientProvider,
        ObjectProvider<VaultPublishReviewNotifier> reviewNotifierProvider,
        ObjectProvider<VaultPublishReviewLogMapper> reviewLogMapperProvider,
        ObjectProvider<VaultUserQuotaMapper> userQuotaMapperProvider,
        ObjectProvider<VaultPublishReportMapper> reportMapperProvider,
        ObjectProvider<VaultContentModerationService> moderationServiceProvider,
        ObjectProvider<DataSource> dataSourceProvider,
        ObjectProvider<VaultAssetStorage> assetStorageProvider,
        ObjectProvider<VaultAssetUploadPendingMapper> pendingMapperProvider,
        ObjectProvider<VaultStorageProperties> storagePropertiesProvider,
        ObjectProvider<TransactionTemplate> transactionTemplateProvider,
        @Value("${v5notes.vault.publish.unlock-secret:${sa-token.jwt-secret-key:}}") String configuredUnlockSecret
    ) {
        this(
            shareNoteMapper,
            publishSiteMapper,
            publishPageMapper,
            publishAssetMapper,
            publishReleaseMapper,
            publishDailyStatMapper,
            adminMapper,
            jsonMapperProvider != null && jsonMapperProvider.getIfAvailable() != null
                ? jsonMapperProvider.getIfAvailable()
                : JsonMapper.builder().build(),
            VaultDomainDnsVerifier.jndiDefault(),
            redissonClientProvider != null ? redissonClientProvider.getIfAvailable() : null,
            configuredUnlockSecret,
            reviewNotifierProvider != null ? reviewNotifierProvider.getIfAvailable() : null,
            reviewLogMapperProvider != null ? reviewLogMapperProvider.getIfAvailable() : null,
            userQuotaMapperProvider != null ? userQuotaMapperProvider.getIfAvailable() : null,
            reportMapperProvider != null ? reportMapperProvider.getIfAvailable() : null,
            moderationServiceProvider != null ? moderationServiceProvider.getIfAvailable() : null,
            dataSourceProvider != null ? dataSourceProvider.getIfAvailable() : null,
            assetStorageProvider != null ? assetStorageProvider.getIfAvailable() : null,
            pendingMapperProvider != null ? pendingMapperProvider.getIfAvailable() : null,
            storagePropertiesProvider != null ? storagePropertiesProvider.getIfAvailable() : null,
            transactionTemplateProvider != null ? transactionTemplateProvider.getIfAvailable() : null
        );
    }

    public VaultPublishServiceImpl(
        VaultShareNoteMapper shareNoteMapper,
        VaultPublishSiteMapper publishSiteMapper,
        VaultPublishPageMapper publishPageMapper,
        VaultPublishAssetMapper publishAssetMapper,
        VaultPublishReleaseMapper publishReleaseMapper,
        VaultPublishDailyStatMapper publishDailyStatMapper,
        VaultAdminMapper adminMapper,
        JsonMapper jsonMapper,
        VaultDomainDnsVerifier dnsVerifier
    ) {
        this(
            shareNoteMapper,
            publishSiteMapper,
            publishPageMapper,
            publishAssetMapper,
            publishReleaseMapper,
            publishDailyStatMapper,
            adminMapper,
            jsonMapper,
            dnsVerifier,
            null,
            null,
            null,
            null,
            null,
            null,
            null
        );
    }

    public VaultPublishServiceImpl(
        VaultShareNoteMapper shareNoteMapper,
        VaultPublishSiteMapper publishSiteMapper,
        VaultPublishPageMapper publishPageMapper,
        VaultPublishAssetMapper publishAssetMapper,
        VaultPublishReleaseMapper publishReleaseMapper,
        VaultPublishDailyStatMapper publishDailyStatMapper,
        VaultAdminMapper adminMapper,
        JsonMapper jsonMapper,
        VaultDomainDnsVerifier dnsVerifier,
        RedissonClient redissonClient,
        String configuredUnlockSecret
    ) {
        this(
            shareNoteMapper,
            publishSiteMapper,
            publishPageMapper,
            publishAssetMapper,
            publishReleaseMapper,
            publishDailyStatMapper,
            adminMapper,
            jsonMapper,
            dnsVerifier,
            redissonClient,
            configuredUnlockSecret,
            null,
            null,
            null,
            null,
            null
        );
    }

    public VaultPublishServiceImpl(
        VaultShareNoteMapper shareNoteMapper,
        VaultPublishSiteMapper publishSiteMapper,
        VaultPublishPageMapper publishPageMapper,
        VaultPublishAssetMapper publishAssetMapper,
        VaultPublishReleaseMapper publishReleaseMapper,
        VaultPublishDailyStatMapper publishDailyStatMapper,
        VaultAdminMapper adminMapper,
        JsonMapper jsonMapper,
        VaultDomainDnsVerifier dnsVerifier,
        RedissonClient redissonClient,
        String configuredUnlockSecret,
        VaultPublishReviewNotifier reviewNotifier,
        VaultPublishReviewLogMapper reviewLogMapper
    ) {
        this(
            shareNoteMapper,
            publishSiteMapper,
            publishPageMapper,
            publishAssetMapper,
            publishReleaseMapper,
            publishDailyStatMapper,
            adminMapper,
            jsonMapper,
            dnsVerifier,
            redissonClient,
            configuredUnlockSecret,
            reviewNotifier,
            reviewLogMapper,
            null,
            null,
            null
        );
    }

    public VaultPublishServiceImpl(
        VaultShareNoteMapper shareNoteMapper,
        VaultPublishSiteMapper publishSiteMapper,
        VaultPublishPageMapper publishPageMapper,
        VaultPublishAssetMapper publishAssetMapper,
        VaultPublishReleaseMapper publishReleaseMapper,
        VaultPublishDailyStatMapper publishDailyStatMapper,
        VaultAdminMapper adminMapper,
        JsonMapper jsonMapper,
        VaultDomainDnsVerifier dnsVerifier,
        RedissonClient redissonClient,
        String configuredUnlockSecret,
        VaultPublishReviewNotifier reviewNotifier,
        VaultPublishReviewLogMapper reviewLogMapper,
        VaultUserQuotaMapper userQuotaMapper,
        VaultPublishReportMapper reportMapper
    ) {
        this(
            shareNoteMapper,
            publishSiteMapper,
            publishPageMapper,
            publishAssetMapper,
            publishReleaseMapper,
            publishDailyStatMapper,
            adminMapper,
            jsonMapper,
            dnsVerifier,
            redissonClient,
            configuredUnlockSecret,
            reviewNotifier,
            reviewLogMapper,
            userQuotaMapper,
            reportMapper,
            null
        );
    }

    public VaultPublishServiceImpl(
        VaultShareNoteMapper shareNoteMapper,
        VaultPublishSiteMapper publishSiteMapper,
        VaultPublishPageMapper publishPageMapper,
        VaultPublishAssetMapper publishAssetMapper,
        VaultPublishReleaseMapper publishReleaseMapper,
        VaultPublishDailyStatMapper publishDailyStatMapper,
        VaultAdminMapper adminMapper,
        JsonMapper jsonMapper,
        VaultDomainDnsVerifier dnsVerifier,
        RedissonClient redissonClient,
        String configuredUnlockSecret,
        VaultPublishReviewNotifier reviewNotifier,
        VaultPublishReviewLogMapper reviewLogMapper,
        VaultUserQuotaMapper userQuotaMapper,
        VaultPublishReportMapper reportMapper,
        VaultContentModerationService moderationService
    ) {
        this(
            shareNoteMapper,
            publishSiteMapper,
            publishPageMapper,
            publishAssetMapper,
            publishReleaseMapper,
            publishDailyStatMapper,
            adminMapper,
            jsonMapper,
            dnsVerifier,
            redissonClient,
            configuredUnlockSecret,
            reviewNotifier,
            reviewLogMapper,
            userQuotaMapper,
            reportMapper,
            moderationService,
            null
        );
    }

    public VaultPublishServiceImpl(
        VaultShareNoteMapper shareNoteMapper,
        VaultPublishSiteMapper publishSiteMapper,
        VaultPublishPageMapper publishPageMapper,
        VaultPublishAssetMapper publishAssetMapper,
        VaultPublishReleaseMapper publishReleaseMapper,
        VaultPublishDailyStatMapper publishDailyStatMapper,
        VaultAdminMapper adminMapper,
        JsonMapper jsonMapper,
        VaultDomainDnsVerifier dnsVerifier,
        RedissonClient redissonClient,
        String configuredUnlockSecret,
        VaultPublishReviewNotifier reviewNotifier,
        VaultPublishReviewLogMapper reviewLogMapper,
        VaultUserQuotaMapper userQuotaMapper,
        VaultPublishReportMapper reportMapper,
        VaultContentModerationService moderationService,
        DataSource dataSource
    ) {
        this(
            shareNoteMapper,
            publishSiteMapper,
            publishPageMapper,
            publishAssetMapper,
            publishReleaseMapper,
            publishDailyStatMapper,
            adminMapper,
            jsonMapper,
            dnsVerifier,
            redissonClient,
            configuredUnlockSecret,
            reviewNotifier,
            reviewLogMapper,
            userQuotaMapper,
            reportMapper,
            moderationService,
            dataSource,
            null,
            null,
            null
        );
    }

    public VaultPublishServiceImpl(
        VaultShareNoteMapper shareNoteMapper,
        VaultPublishSiteMapper publishSiteMapper,
        VaultPublishPageMapper publishPageMapper,
        VaultPublishAssetMapper publishAssetMapper,
        VaultPublishReleaseMapper publishReleaseMapper,
        VaultPublishDailyStatMapper publishDailyStatMapper,
        VaultAdminMapper adminMapper,
        JsonMapper jsonMapper,
        VaultDomainDnsVerifier dnsVerifier,
        RedissonClient redissonClient,
        String configuredUnlockSecret,
        VaultPublishReviewNotifier reviewNotifier,
        VaultPublishReviewLogMapper reviewLogMapper,
        VaultUserQuotaMapper userQuotaMapper,
        VaultPublishReportMapper reportMapper,
        VaultContentModerationService moderationService,
        DataSource dataSource,
        VaultAssetStorage assetStorage,
        VaultAssetUploadPendingMapper pendingMapper,
        VaultStorageProperties storageProperties
    ) {
        this(
            shareNoteMapper,
            publishSiteMapper,
            publishPageMapper,
            publishAssetMapper,
            publishReleaseMapper,
            publishDailyStatMapper,
            adminMapper,
            jsonMapper,
            dnsVerifier,
            redissonClient,
            configuredUnlockSecret,
            reviewNotifier,
            reviewLogMapper,
            userQuotaMapper,
            reportMapper,
            moderationService,
            dataSource,
            assetStorage,
            pendingMapper,
            storageProperties,
            null
        );
    }

    public VaultPublishServiceImpl(
        VaultShareNoteMapper shareNoteMapper,
        VaultPublishSiteMapper publishSiteMapper,
        VaultPublishPageMapper publishPageMapper,
        VaultPublishAssetMapper publishAssetMapper,
        VaultPublishReleaseMapper publishReleaseMapper,
        VaultPublishDailyStatMapper publishDailyStatMapper,
        VaultAdminMapper adminMapper,
        JsonMapper jsonMapper,
        VaultDomainDnsVerifier dnsVerifier,
        RedissonClient redissonClient,
        String configuredUnlockSecret,
        VaultPublishReviewNotifier reviewNotifier,
        VaultPublishReviewLogMapper reviewLogMapper,
        VaultUserQuotaMapper userQuotaMapper,
        VaultPublishReportMapper reportMapper,
        VaultContentModerationService moderationService,
        DataSource dataSource,
        VaultAssetStorage assetStorage,
        VaultAssetUploadPendingMapper pendingMapper,
        VaultStorageProperties storageProperties,
        TransactionTemplate transactionTemplate
    ) {
        this.shareNoteMapper = shareNoteMapper;
        this.publishSiteMapper = publishSiteMapper;
        this.publishPageMapper = publishPageMapper;
        this.publishAssetMapper = publishAssetMapper;
        this.publishReleaseMapper = publishReleaseMapper;
        this.publishDailyStatMapper = publishDailyStatMapper;
        this.adminMapper = adminMapper;
        this.jsonMapper = jsonMapper != null ? jsonMapper : JsonMapper.builder().build();
        this.dnsVerifier = dnsVerifier != null ? dnsVerifier : VaultDomainDnsVerifier.jndiDefault();
        this.redissonClient = redissonClient;
        this.unlockRateLimiter = new VaultUnlockRateLimiter(redissonClient);
        this.unlockHmacSecret = resolveUnlockSecret(configuredUnlockSecret);
        this.reviewNotifier = reviewNotifier;
        this.reviewLogMapper = reviewLogMapper;
        this.userQuotaMapper = userQuotaMapper;
        this.reportMapper = reportMapper;
        this.moderationService = moderationService;
        this.dataSource = dataSource;
        this.assetStorage = assetStorage;
        this.pendingMapper = pendingMapper;
        this.storageProperties = storageProperties != null ? storageProperties : new VaultStorageProperties();
        this.transactionTemplate = transactionTemplate;
    }

    private static byte[] resolveUnlockSecret(String configuredSecret) {
        if (configuredSecret != null && !configuredSecret.isBlank()) {
            try {
                MessageDigest md = MessageDigest.getInstance("SHA-256");
                return md.digest(("v5notes-vault-unlock:" + configuredSecret.trim()).getBytes(StandardCharsets.UTF_8));
            } catch (Exception ex) {
                throw new IllegalStateException("SHA-256 unavailable", ex);
            }
        }
        log.warn("v5notes.vault.publish.unlock-secret 未配置，当前使用进程内随机密钥签发解锁凭证；重启或多实例部署将导致既有解锁凭证失效");
        byte[] bytes = new byte[32];
        new SecureRandom().nextBytes(bytes);
        return bytes;
    }

    @Override
    public VaultPublishFeaturesVo getFeatures() {
        return getFeatures(null);
    }

    @Override
    public VaultPublishFeaturesVo getFeatures(Long userId) {
        Map<String, String> cfg = readPublishConfigMap();
        VaultPublishFeaturesVo vo = new VaultPublishFeaturesVo();
        vo.setShareEnabled(parseBool(cfg.get(KEY_SHARE_ENABLE), false));
        vo.setSitePublishEnabled(parseBool(cfg.get(KEY_SITE_PUBLISH_ENABLE), false));
        vo.setReviewRequired(parseBool(cfg.get(KEY_REVIEW_ENABLE), false));
        VaultUserQuota ban = findActivePublishBan(userId);
        if (ban != null) {
            vo.setPublishBanned(true);
            vo.setPublishBanReason(ban.getPublishBanReason());
            vo.setPublishBanUntil(ban.getPublishBanUntil());
        }
        return vo;
    }

    @Override
    public List<VaultShareVo> listShares(Long userId, String localVaultKey) {
        return listShares(userId, localVaultKey, null);
    }

    @Override
    public List<VaultShareVo> listShares(Long userId, String localVaultKey, Long vaultId) {
        LambdaQueryWrapper<VaultShareNote> wrapper = new LambdaQueryWrapper<VaultShareNote>()
            .eq(VaultShareNote::getUserId, userId)
            .eq(VaultShareNote::getStatus, STATUS_ACTIVE);
        boolean hasKey = localVaultKey != null && !localVaultKey.isBlank();
        if (hasKey && vaultId != null) {
            String trimmedKey = localVaultKey.trim();
            wrapper.and(w -> w.eq(VaultShareNote::getLocalVaultKey, trimmedKey).or().eq(VaultShareNote::getVaultId, vaultId));
        } else if (hasKey) {
            wrapper.eq(VaultShareNote::getLocalVaultKey, localVaultKey.trim());
        } else if (vaultId != null) {
            wrapper.eq(VaultShareNote::getVaultId, vaultId);
        }
        wrapper.orderByDesc(VaultShareNote::getLastSyncedAt);
        List<VaultShareNote> rows = shareNoteMapper.selectList(wrapper);
        return rows.stream().map(this::toShareVo).toList();
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public VaultShareVo upsertShare(Long userId, VaultShareUpsertBo bo) {
        requireShareEnabled();
        assertUserCanPublish(userId);
        enforcePublishRateLimit(userId);
        String key = normalizeVaultKey(bo.getLocalVaultKey());
        String vaultName = trimToNull(bo.getVaultName());
        String sourcePath = normalizeRelPath(bo.getSourcePath());
        Long vaultId = parseOptionalId(bo.getVaultId());
        String content = bo.getContent() == null ? "" : bo.getContent();
        byte[] bytes = content.getBytes(StandardCharsets.UTF_8);
        String contentHash = sha256Prefixed(bytes);
        Date now = new Date();

        VaultShareNote existing = shareNoteMapper.selectOne(new LambdaQueryWrapper<VaultShareNote>()
            .eq(VaultShareNote::getUserId, userId)
            .eq(VaultShareNote::getLocalVaultKey, key)
            .eq(VaultShareNote::getSourcePath, sourcePath)
            .eq(VaultShareNote::getStatus, STATUS_ACTIVE)
            .last("LIMIT 1"));

        ModerationResult moderation = moderateOrThrow(OWNER_SHARE, userId, bo.getTitle(), content);
        boolean moderationReview = moderation.requiresReview();
        boolean reviewEnabled = isReviewEnabled();
        if (existing == null) {
            enforceActiveShareQuota(userId);
            boolean needReview = reviewEnabled || moderationReview;
            VaultShareNote entity = new VaultShareNote();
            entity.setUserId(userId);
            entity.setVaultId(vaultId);
            entity.setLocalVaultKey(key);
            entity.setVaultName(vaultName);
            entity.setSourcePath(sourcePath);
            entity.setTitle(bo.getTitle().trim());
            entity.setShareToken(generateUniqueShareToken());
            entity.setContentHash(contentHash);
            entity.setContent(content);
            entity.setSizeBytes((long) bytes.length);
            entity.setPasswordHash(resolvePasswordHash(null, bo.getPasswordAction(), bo.getPassword()));
            entity.setExpiresAt(resolveExpiresAt(bo.getExpiresIn(), now));
            entity.setStatus(STATUS_ACTIVE);
            entity.setReviewStatus(needReview ? REVIEW_PENDING : REVIEW_APPROVED);
            entity.setReviewRemark(null);
            entity.setSubmittedAt(needReview ? now : null);
            entity.setViewCount(0L);
            entity.setLastSyncedAt(now);
            entity.setCreateTime(now);
            entity.setUpdateTime(now);
            shareNoteMapper.insert(entity);
            if (bo.getAssets() != null && !bo.getAssets().isEmpty()) {
                replaceOwnerAssets(OWNER_SHARE, entity.getId(), bo.getAssets());
            }
            if (needReview) {
                int assetCount = bo.getAssets() == null ? 0 : bo.getAssets().size();
                String summary = assetCount > 0 ? "新建单篇分享（含 " + assetCount + " 个附件）" : "新建单篇分享";
                summary = appendModerationSummary(summary, moderation);
                onReviewSubmitted(OWNER_SHARE, entity.getId(), userId, entity.getTitle(), entity.getSourcePath(),
                    null, summary, content, now);
            }
            return toShareVo(entity);
        }

        String newTitle = bo.getTitle().trim();
        boolean titleOrBodyChanged = !Objects.equals(existing.getTitle(), newTitle)
            || !Objects.equals(existing.getContentHash(), contentHash);
        boolean assetsChanged = bo.getAssets() != null
            && replaceOwnerAssets(OWNER_SHARE, existing.getId(), bo.getAssets());
        boolean contentChanged = titleOrBodyChanged || assetsChanged;

        existing.setVaultId(vaultId);
        if (vaultName != null) {
            existing.setVaultName(vaultName);
        }
        existing.setTitle(newTitle);
        existing.setContentHash(contentHash);
        existing.setContent(content);
        existing.setSizeBytes((long) bytes.length);
        existing.setPasswordHash(resolvePasswordHash(existing.getPasswordHash(), bo.getPasswordAction(), bo.getPassword()));
        if (bo.getExpiresIn() != null && !bo.getExpiresIn().isBlank()) {
            existing.setExpiresAt(resolveExpiresAt(bo.getExpiresIn(), now));
        }
        boolean submittedForReview = false;
        if (moderationReview) {
            existing.setReviewStatus(REVIEW_PENDING);
            existing.setReviewRemark(null);
            existing.setSubmittedAt(now);
            submittedForReview = true;
        } else if (reviewEnabled) {
            if (contentChanged || REVIEW_REJECTED.equals(existing.getReviewStatus())) {
                existing.setReviewStatus(REVIEW_PENDING);
                existing.setReviewRemark(null);
                existing.setSubmittedAt(now);
                submittedForReview = true;
            } else if (existing.getReviewStatus() == null || existing.getReviewStatus().isBlank()) {
                existing.setReviewStatus(REVIEW_APPROVED);
            }
        } else {
            existing.setReviewStatus(REVIEW_APPROVED);
            existing.setReviewRemark(null);
        }
        existing.setLastSyncedAt(now);
        existing.setUpdateTime(now);
        shareNoteMapper.updateById(existing);
        syncShareAssetVisibilityAfterUpdate(existing);
        if (submittedForReview) {
            int assetCount = bo.getAssets() == null ? 0 : bo.getAssets().size();
            String summary = assetCount > 0 ? "更新单篇分享快照（含 " + assetCount + " 个附件）" : "更新单篇分享快照";
            summary = appendModerationSummary(summary, moderation);
            onReviewSubmitted(OWNER_SHARE, existing.getId(), userId, existing.getTitle(), existing.getSourcePath(),
                null, summary, content, now);
        }
        return toShareVo(existing);
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public VaultShareVo patchShare(Long userId, Long shareId, VaultSharePatchBo bo) {
        requireShareEnabled();
        VaultShareNote share = requireOwnedShare(userId, shareId);
        Date now = new Date();
        share.setPasswordHash(resolvePasswordHash(share.getPasswordHash(), bo.getPasswordAction(), bo.getPassword()));
        if (bo.getExpiresIn() != null && !bo.getExpiresIn().isBlank()) {
            share.setExpiresAt(resolveExpiresAt(bo.getExpiresIn(), now));
        }
        share.setUpdateTime(now);
        shareNoteMapper.updateById(share);
        syncShareAssetVisibilityAfterUpdate(share);
        return toShareVo(share);
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public void revokeShare(Long userId, Long shareId) {
        // 撤销操作在功能关闭时依然放行，确保作者可清理存量公开链接
        VaultShareNote share = requireOwnedShare(userId, shareId);
        share.setStatus(STATUS_REVOKED);
        share.setUpdateTime(new Date());
        shareNoteMapper.updateById(share);
        deleteOwnerAssetsAndBackingObjects(OWNER_SHARE, share.getId());
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public int batchRevokeShares(Long userId, List<Long> shareIds) {
        if (shareIds == null || shareIds.isEmpty()) {
            return 0;
        }
        Set<Long> uniqueIds = new LinkedHashSet<>();
        for (Long id : shareIds) {
            if (id != null) uniqueIds.add(id);
        }
        if (uniqueIds.isEmpty()) {
            return 0;
        }
        List<VaultShareNote> owned = shareNoteMapper.selectList(new LambdaQueryWrapper<VaultShareNote>()
            .eq(VaultShareNote::getUserId, userId)
            .eq(VaultShareNote::getStatus, STATUS_ACTIVE)
            .in(VaultShareNote::getId, uniqueIds));
        if (owned == null || owned.isEmpty()) {
            return 0;
        }
        Date now = new Date();
        for (VaultShareNote share : owned) {
            share.setStatus(STATUS_REVOKED);
            share.setUpdateTime(now);
            shareNoteMapper.updateById(share);
            deleteOwnerAssetsAndBackingObjects(OWNER_SHARE, share.getId());
        }
        return owned.size();
    }

    @Override
    public VaultPublishSiteVo getSiteByVault(Long userId, String localVaultKey) {
        return getSiteByVault(userId, localVaultKey, null);
    }

    @Override
    public VaultPublishSiteVo getSiteByVault(Long userId, String localVaultKey, Long vaultId) {
        String key = normalizeVaultKey(localVaultKey);
        VaultPublishSite site = findOwnedSiteByVaultKeyOrVaultId(userId, key, vaultId);
        if (site == null) {
            return null;
        }
        List<VaultPublishPageMetaVo> pages = listSitePageMetas(site.getId());
        return toSiteVo(site, pages);
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public VaultPublishSiteVo upsertSite(Long userId, VaultPublishSiteUpsertBo bo) {
        requireSitePublishEnabled();
        assertUserCanPublish(userId);
        String key = normalizeVaultKey(bo.getLocalVaultKey());
        String slug = normalizeAndValidateSlug(bo.getSlug());
        String visibility = normalizeVisibility(bo.getVisibility());
        Long vaultId = parseOptionalId(bo.getVaultId());
        String homePath = bo.getHomePath() == null || bo.getHomePath().isBlank() ? null : normalizeRelPath(bo.getHomePath());

        VaultPublishSite existing = findOwnedSiteByVaultKeyOrVaultId(userId, key, vaultId);
        VaultPublishSite slugOwner = publishSiteMapper.selectOne(new LambdaQueryWrapper<VaultPublishSite>()
            .eq(VaultPublishSite::getSlug, slug)
            .last("LIMIT 1"));
        if (slugOwner != null && (existing == null || !Objects.equals(slugOwner.getId(), existing.getId()))) {
            throw new VaultBusinessException(HttpStatus.CONFLICT, VaultErrorCodes.SLUG_CONFLICT, "该站点路径已被占用");
        }

        Date now = new Date();
        boolean reviewEnabled = isReviewEnabled();
        boolean publicFacing = !"private".equals(visibility);
        ModerationResult moderation = publicFacing
            ? moderateOrThrow(OWNER_SITE, userId, bo.getTitle(), bo.getDescription())
            : ModerationResult.pass();
        boolean moderationReview = moderation.requiresReview();
        if (existing == null) {
            boolean needReview = publicFacing && (reviewEnabled || moderationReview);
            VaultPublishSite site = new VaultPublishSite();
            site.setUserId(userId);
            site.setVaultId(vaultId);
            site.setLocalVaultKey(key);
            site.setSlug(slug);
            site.setTitle(bo.getTitle().trim());
            site.setDescription(trimToNull(bo.getDescription()));
            site.setVisibility(visibility);
            site.setReviewStatus(needReview ? REVIEW_PENDING : REVIEW_APPROVED);
            site.setReviewRemark(null);
            site.setSubmittedAt(needReview ? now : null);
            if ("unlisted".equals(visibility)) {
                site.setAccessKey(randomBase62(20));
            }
            site.setPasswordHash(resolvePasswordHash(null, bo.getPasswordAction(), bo.getPassword()));
            site.setHomePath(homePath);
            site.setPublishedCount(0);
            site.setTotalBytes(0L);
            site.setDelFlag("0");
            site.setCreateTime(now);
            site.setUpdateTime(now);
            publishSiteMapper.insert(site);
            if (needReview) {
                String summary = appendModerationSummary("创建发布站点（" + visibility + "）", moderation);
                onReviewSubmitted(OWNER_SITE, site.getId(), userId, site.getTitle(), site.getSlug(),
                    site.getVisibility(), summary, site.getDescription(), now);
            }
            return toSiteVo(site, List.of());
        }

        String newTitle = bo.getTitle().trim();
        String newDesc = trimToNull(bo.getDescription());
        boolean switchedFromPrivate = "private".equals(existing.getVisibility()) && publicFacing;
        boolean metaChanged = !Objects.equals(existing.getTitle(), newTitle)
            || !Objects.equals(existing.getDescription(), newDesc)
            || !Objects.equals(existing.getSlug(), slug);
        boolean submittedForReview = false;

        existing.setVaultId(vaultId);
        existing.setSlug(slug);
        existing.setTitle(newTitle);
        existing.setDescription(newDesc);
        existing.setVisibility(visibility);
        if ("unlisted".equals(visibility) && (existing.getAccessKey() == null || existing.getAccessKey().isBlank())) {
            existing.setAccessKey(randomBase62(20));
        }
        existing.setPasswordHash(resolvePasswordHash(existing.getPasswordHash(), bo.getPasswordAction(), bo.getPassword()));
        existing.setHomePath(homePath);
        if (!publicFacing) {
            existing.setReviewStatus(REVIEW_APPROVED);
            existing.setReviewRemark(null);
        } else if (moderationReview) {
            existing.setReviewStatus(REVIEW_PENDING);
            existing.setReviewRemark(null);
            existing.setSubmittedAt(now);
            submittedForReview = true;
        } else if (!reviewEnabled) {
            existing.setReviewStatus(REVIEW_APPROVED);
            existing.setReviewRemark(null);
        } else if (switchedFromPrivate || metaChanged || REVIEW_REJECTED.equals(existing.getReviewStatus())) {
            existing.setReviewStatus(REVIEW_PENDING);
            existing.setReviewRemark(null);
            existing.setSubmittedAt(now);
            submittedForReview = true;
        } else if (existing.getReviewStatus() == null || existing.getReviewStatus().isBlank()) {
            existing.setReviewStatus(REVIEW_APPROVED);
        }
        existing.setUpdateTime(now);
        publishSiteMapper.updateById(existing);
        syncSiteAssetVisibilityAfterUpdate(existing);
        if (submittedForReview) {
            String summary = switchedFromPrivate ? "站点可见性切换为 " + visibility : "更新站点基础信息（标题/简介/路径）";
            summary = appendModerationSummary(summary, moderation);
            onReviewSubmitted(OWNER_SITE, existing.getId(), userId, existing.getTitle(), existing.getSlug(),
                existing.getVisibility(), summary, existing.getDescription(), now);
        }
        return toSiteVo(existing, listSitePageMetas(existing.getId()));
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public VaultSitePublishResultVo publishSiteBatch(Long userId, Long siteId, VaultSitePublishBatchBo bo) {
        requireSitePublishEnabled();
        assertUserCanPublish(userId);
        enforcePublishRateLimit(userId);
        VaultPublishSite site = requireOwnedSite(userId, siteId);
        Date now = new Date();
        int removedCount = 0;

        if (bo.getDeletePaths() != null && !bo.getDeletePaths().isEmpty()) {
            for (String rawPath : bo.getDeletePaths()) {
                if (rawPath == null || rawPath.isBlank()) continue;
                String relPath = normalizeRelPath(rawPath);
                removedCount += publishPageMapper.delete(new LambdaQueryWrapper<VaultPublishPage>()
                    .eq(VaultPublishPage::getSiteId, site.getId())
                    .eq(VaultPublishPage::getRelPath, relPath));
            }
        }

        boolean publicFacing = !"private".equals(site.getVisibility());
        ModerationResult firstModerationReview = ModerationResult.pass();
        boolean hasPageUpserts = false;
        String firstPageExcerpt = null;
        if (bo.getUpsertPages() != null && !bo.getUpsertPages().isEmpty()) {
            hasPageUpserts = true;
            for (VaultSitePublishBatchBo.PageItem item : bo.getUpsertPages()) {
                String relPath = normalizeRelPath(item.getRelPath());
                String content = item.getContent() == null ? "" : item.getContent();
                if (publicFacing) {
                    ModerationResult pageMod = moderateOrThrow(OWNER_SITE, userId, item.getTitle(), content);
                    if (pageMod.requiresReview() && !firstModerationReview.requiresReview()) {
                        firstModerationReview = pageMod;
                    }
                }
                if (firstPageExcerpt == null && !content.isBlank()) {
                    firstPageExcerpt = content;
                }
                byte[] bytes = content.getBytes(StandardCharsets.UTF_8);
                String hash = sha256Prefixed(bytes);
                String permalink = trimToNull(item.getPermalink());

                VaultPublishPage existing = publishPageMapper.selectOne(new LambdaQueryWrapper<VaultPublishPage>()
                    .eq(VaultPublishPage::getSiteId, site.getId())
                    .eq(VaultPublishPage::getRelPath, relPath)
                    .last("LIMIT 1"));

                if (existing == null) {
                    VaultPublishPage page = new VaultPublishPage();
                    page.setSiteId(site.getId());
                    page.setRelPath(relPath);
                    page.setPermalink(permalink);
                    page.setTitle(item.getTitle().trim());
                    page.setContentHash(hash);
                    page.setContent(content);
                    page.setSizeBytes((long) bytes.length);
                    page.setSortOrder(item.getSortOrder() == null ? 0 : item.getSortOrder());
                    page.setPublishedAt(now);
                    page.setUpdateTime(now);
                    publishPageMapper.insert(page);
                } else {
                    existing.setPermalink(permalink);
                    existing.setTitle(item.getTitle().trim());
                    existing.setContentHash(hash);
                    existing.setContent(content);
                    existing.setSizeBytes((long) bytes.length);
                    existing.setSortOrder(item.getSortOrder() == null ? existing.getSortOrder() : item.getSortOrder());
                    existing.setPublishedAt(now);
                    existing.setUpdateTime(now);
                    publishPageMapper.updateById(existing);
                }
            }
        }

        boolean hasAssetUpserts = false;
        if (bo.getAssets() != null) {
            hasAssetUpserts = replaceOwnerAssets(OWNER_SITE, site.getId(), bo.getAssets());
        }

        List<VaultPublishPageMetaVo> currentPages = listSitePageMetas(site.getId());
        long pageBytes = currentPages.stream().mapToLong(p -> p.getSizeBytes() == null ? 0L : p.getSizeBytes()).sum();
        List<VaultPublishAsset> siteAssets = publishAssetMapper.selectList(new LambdaQueryWrapper<VaultPublishAsset>()
            .eq(VaultPublishAsset::getOwnerType, OWNER_SITE)
            .eq(VaultPublishAsset::getOwnerId, site.getId()));
        long assetBytes = siteAssets.stream().mapToLong(a -> a.getSizeBytes() == null ? 0L : a.getSizeBytes()).sum();

        boolean reviewEnabled = isReviewEnabled();
        boolean moderationReview = publicFacing && firstModerationReview.requiresReview();
        boolean submittedForReview = false;
        if (moderationReview) {
            site.setReviewStatus(REVIEW_PENDING);
            site.setReviewRemark(null);
            site.setSubmittedAt(now);
            submittedForReview = true;
        } else if (reviewEnabled && publicFacing && (hasPageUpserts || hasAssetUpserts || REVIEW_REJECTED.equals(site.getReviewStatus()))) {
            site.setReviewStatus(REVIEW_PENDING);
            site.setReviewRemark(null);
            site.setSubmittedAt(now);
            submittedForReview = true;
        } else if (!reviewEnabled) {
            site.setReviewStatus(REVIEW_APPROVED);
            site.setReviewRemark(null);
        }

        site.setPublishedCount(currentPages.size());
        site.setTotalBytes(pageBytes + assetBytes);
        site.setLastPublishAt(now);
        site.setUpdateTime(now);
        publishSiteMapper.updateById(site);

        String summary = buildPublishSummary(bo, removedCount, currentPages.size());
        recordReleaseSnapshot(site, summary, now);
        if (submittedForReview) {
            int assetCount = bo.getAssets() == null ? 0 : bo.getAssets().size();
            String fullSummary = assetCount > 0 ? summary + " · 附件 " + assetCount + " 个" : summary;
            fullSummary = appendModerationSummary(fullSummary, firstModerationReview);
            onReviewSubmitted(OWNER_SITE, site.getId(), userId, site.getTitle(), site.getSlug(),
                site.getVisibility(), fullSummary, firstPageExcerpt != null ? firstPageExcerpt : site.getDescription(), now);
        }

        VaultSitePublishResultVo result = new VaultSitePublishResultVo();
        result.setSiteId(String.valueOf(site.getId()));
        result.setPublishedCount(currentPages.size());
        result.setRemovedCount(removedCount);
        result.setTotalBytes(site.getTotalBytes());
        result.setPublicUrl(buildPublicSiteUrl(site));
        result.setLastPublishAt(now);
        result.setReviewStatus(effectiveReviewStatus(site.getReviewStatus()));
        result.setReviewRemark(site.getReviewRemark());
        result.setPages(currentPages);
        return result;
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public void deleteSite(Long userId, Long siteId) {
        // 下线/删除站点在功能关闭时依然放行
        VaultPublishSite site = requireOwnedSite(userId, siteId);
        publishPageMapper.delete(new LambdaQueryWrapper<VaultPublishPage>().eq(VaultPublishPage::getSiteId, site.getId()));
        publishReleaseMapper.delete(new LambdaQueryWrapper<VaultPublishRelease>().eq(VaultPublishRelease::getSiteId, site.getId()));
        publishDailyStatMapper.delete(new LambdaQueryWrapper<VaultPublishDailyStat>()
            .eq(VaultPublishDailyStat::getOwnerType, OWNER_SITE)
            .eq(VaultPublishDailyStat::getOwnerId, site.getId()));
        deleteOwnerAssetsAndBackingObjects(OWNER_SITE, site.getId());
        publishSiteMapper.deleteById(site.getId());
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public VaultPublishSiteVo resetSiteAccessKey(Long userId, Long siteId) {
        requireSitePublishEnabled();
        VaultPublishSite site = requireOwnedSite(userId, siteId);
        site.setAccessKey(randomBase62(20));
        site.setUpdateTime(new Date());
        publishSiteMapper.updateById(site);
        return toSiteVo(site, listSitePageMetas(site.getId()));
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public VaultPublishSiteVo updateSiteDomain(Long userId, Long siteId, String customDomain) {
        requireSitePublishEnabled();
        VaultPublishSite site = requireOwnedSite(userId, siteId);
        String normalized = trimToNull(customDomain);
        Date now = new Date();
        if (normalized == null) {
            site.setCustomDomain(null);
            site.setDomainVerifyToken(null);
            site.setDomainVerified(false);
            site.setDomainVerifiedAt(null);
            site.setUpdateTime(now);
            publishSiteMapper.updateById(site);
            return toSiteVo(site, listSitePageMetas(site.getId()));
        }

        String fqdn = normalized.toLowerCase(Locale.ROOT);
        if (!DOMAIN_PATTERN.matcher(fqdn).matches()) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.DOMAIN_INVALID, "请输入合法的自定义域名（如 notes.example.com）");
        }
        VaultPublishSite conflict = publishSiteMapper.selectOne(new LambdaQueryWrapper<VaultPublishSite>()
            .eq(VaultPublishSite::getCustomDomain, fqdn)
            .last("LIMIT 1"));
        if (conflict != null && !Objects.equals(conflict.getId(), site.getId())) {
            throw new VaultBusinessException(HttpStatus.CONFLICT, VaultErrorCodes.DOMAIN_CONFLICT, "该自定义域名已被其他站点绑定");
        }

        boolean domainChanged = !fqdn.equals(site.getCustomDomain());
        site.setCustomDomain(fqdn);
        if (domainChanged || site.getDomainVerifyToken() == null || site.getDomainVerifyToken().isBlank()) {
            site.setDomainVerifyToken("v5notes-verify-" + randomBase62(16));
            site.setDomainVerified(false);
            site.setDomainVerifiedAt(null);
        }
        site.setUpdateTime(now);
        publishSiteMapper.updateById(site);
        return toSiteVo(site, listSitePageMetas(site.getId()));
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public VaultPublishSiteVo verifySiteDomain(Long userId, Long siteId) {
        requireSitePublishEnabled();
        VaultPublishSite site = requireOwnedSite(userId, siteId);
        if (site.getCustomDomain() == null || site.getDomainVerifyToken() == null) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.DOMAIN_INVALID, "请先保存要绑定的自定义域名");
        }
        boolean ok = dnsVerifier.verifyTxt(site.getCustomDomain(), site.getDomainVerifyToken());
        if (!ok) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.DOMAIN_VERIFY_FAILED,
                "未检测到有效的 DNS TXT 验证记录，请确认解析生效后再试");
        }
        site.setDomainVerified(true);
        site.setDomainVerifiedAt(new Date());
        site.setUpdateTime(site.getDomainVerifiedAt());
        publishSiteMapper.updateById(site);
        return toSiteVo(site, listSitePageMetas(site.getId()));
    }

    @Override
    public List<VaultPublishReleaseVo> listSiteReleases(Long userId, Long siteId) {
        VaultPublishSite site = requireOwnedSite(userId, siteId);
        List<VaultPublishRelease> rows = publishReleaseMapper.selectList(new LambdaQueryWrapper<VaultPublishRelease>()
            .eq(VaultPublishRelease::getSiteId, site.getId())
            .orderByDesc(VaultPublishRelease::getVersionNo));
        return rows.stream().map(r -> {
            VaultPublishReleaseVo vo = new VaultPublishReleaseVo();
            vo.setReleaseId(String.valueOf(r.getId()));
            vo.setVersionNo(r.getVersionNo());
            vo.setSummary(r.getSummary());
            vo.setPublishedCount(r.getPublishedCount());
            vo.setTotalBytes(r.getTotalBytes());
            vo.setCreateTime(r.getCreateTime());
            return vo;
        }).toList();
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public VaultSitePublishResultVo rollbackSiteRelease(Long userId, Long siteId, Long releaseId) {
        requireSitePublishEnabled();
        assertUserCanPublish(userId);
        VaultPublishSite site = requireOwnedSite(userId, siteId);
        VaultPublishRelease release = publishReleaseMapper.selectById(releaseId);
        if (release == null || !Objects.equals(release.getSiteId(), site.getId())) {
            throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.NOT_FOUND, "历史发布版本不存在");
        }
        String snapshotJson = publishReleaseMapper.selectSnapshotJsonById(release.getId());
        List<ReleasePageSnapshot> snapshotPages = deserializeSnapshot(snapshotJson);
        boolean publicFacing = !"private".equals(site.getVisibility());
        ModerationResult firstModerationReview = ModerationResult.pass();
        if (publicFacing) {
            for (ReleasePageSnapshot snap : snapshotPages) {
                ModerationResult pageMod = moderateOrThrow(OWNER_SITE, userId, snap.title(), snap.content());
                if (pageMod.requiresReview() && !firstModerationReview.requiresReview()) {
                    firstModerationReview = pageMod;
                }
            }
        }

        publishPageMapper.delete(new LambdaQueryWrapper<VaultPublishPage>()
            .eq(VaultPublishPage::getSiteId, site.getId()));

        Date now = new Date();
        for (ReleasePageSnapshot snap : snapshotPages) {
            String body = snap.content() == null ? "" : snap.content();
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            VaultPublishPage page = new VaultPublishPage();
            page.setSiteId(site.getId());
            page.setRelPath(snap.relPath());
            page.setPermalink(snap.permalink());
            page.setTitle(snap.title());
            page.setContentHash(sha256Prefixed(bytes));
            page.setContent(body);
            page.setSizeBytes((long) bytes.length);
            page.setSortOrder(snap.sortOrder() == null ? 0 : snap.sortOrder());
            page.setPublishedAt(now);
            page.setUpdateTime(now);
            publishPageMapper.insert(page);
        }

        List<VaultPublishPageMetaVo> currentPages = listSitePageMetas(site.getId());
        long pageBytes = currentPages.stream().mapToLong(p -> p.getSizeBytes() == null ? 0L : p.getSizeBytes()).sum();
        List<VaultPublishAsset> siteAssets = publishAssetMapper.selectList(new LambdaQueryWrapper<VaultPublishAsset>()
            .eq(VaultPublishAsset::getOwnerType, OWNER_SITE)
            .eq(VaultPublishAsset::getOwnerId, site.getId()));
        long assetBytes = siteAssets.stream().mapToLong(a -> a.getSizeBytes() == null ? 0L : a.getSizeBytes()).sum();

        boolean reviewEnabled = isReviewEnabled();
        boolean moderationReview = publicFacing && firstModerationReview.requiresReview();
        boolean submittedForReview = false;
        if (moderationReview || (reviewEnabled && publicFacing)) {
            site.setReviewStatus(REVIEW_PENDING);
            site.setReviewRemark(null);
            site.setSubmittedAt(now);
            submittedForReview = true;
        } else if (!reviewEnabled) {
            site.setReviewStatus(REVIEW_APPROVED);
            site.setReviewRemark(null);
        }
        site.setPublishedCount(currentPages.size());
        site.setTotalBytes(pageBytes + assetBytes);
        site.setLastPublishAt(now);
        site.setUpdateTime(now);
        publishSiteMapper.updateById(site);

        String rollbackSummary = "回滚至 v" + release.getVersionNo();
        recordReleaseSnapshot(site, rollbackSummary, now);
        if (submittedForReview) {
            String excerpt = snapshotPages.isEmpty() ? site.getDescription() : snapshotPages.get(0).content();
            String notifySummary = appendModerationSummary(rollbackSummary, firstModerationReview);
            onReviewSubmitted(OWNER_SITE, site.getId(), userId, site.getTitle(), site.getSlug(),
                site.getVisibility(), notifySummary, excerpt, now);
        }

        VaultSitePublishResultVo result = new VaultSitePublishResultVo();
        result.setSiteId(String.valueOf(site.getId()));
        result.setPublishedCount(currentPages.size());
        result.setRemovedCount(0);
        result.setTotalBytes(site.getTotalBytes());
        result.setPublicUrl(buildPublicSiteUrl(site));
        result.setLastPublishAt(now);
        result.setReviewStatus(effectiveReviewStatus(site.getReviewStatus()));
        result.setReviewRemark(site.getReviewRemark());
        result.setPages(currentPages);
        return result;
    }

    @Override
    public VaultPublishStatsVo getSiteStats(Long userId, Long siteId, int days) {
        VaultPublishSite site = requireOwnedSite(userId, siteId);
        return buildStatsVo(OWNER_SITE, site.getId(), days);
    }

    @Override
    public VaultPublishStatsVo getShareStats(Long userId, Long shareId, int days) {
        VaultShareNote share = requireOwnedShare(userId, shareId);
        return buildStatsVo(OWNER_SHARE, share.getId(), days);
    }

    @Override
    public VaultDomainResolveVo resolveCustomDomain(String host) {
        enforcePublicReadSwitch(KEY_SITE_PUBLISH_ENABLE, VaultErrorCodes.SITE_PUBLISH_DISABLED, "站点发布服务暂未开放");
        String cleanHost = trimToNull(host);
        if (cleanHost == null) {
            throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.NOT_FOUND, "未绑定站点");
        }
        String fqdn = cleanHost.replaceFirst(":\\d+$", "").toLowerCase(Locale.ROOT);
        VaultPublishSite site = publishSiteMapper.selectOne(new LambdaQueryWrapper<VaultPublishSite>()
            .eq(VaultPublishSite::getCustomDomain, fqdn)
            .eq(VaultPublishSite::getDomainVerified, true)
            .ne(VaultPublishSite::getVisibility, "private")
            .last("LIMIT 1"));
        if (site == null) {
            throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.NOT_FOUND, "未找到已验证的自定义域名站点");
        }
        enforceReviewApprovedForPublic(site.getReviewStatus(), false);
        return new VaultDomainResolveVo(site.getSlug());
    }

    @Override
    public VaultPublicShareVo getPublicShare(String token, String unlockToken) {
        return getPublicShare(token, unlockToken, null);
    }

    @Override
    public VaultPublicShareVo getPublicShare(String token, String unlockToken, Long viewerUserId) {
        enforcePublicReadSwitch(KEY_SHARE_ENABLE, VaultErrorCodes.SHARE_DISABLED, "单篇分享服务暂未开放");
        VaultShareNote share = requireActivePublicShare(token);
        boolean isOwner = viewerUserId != null && Objects.equals(share.getUserId(), viewerUserId);
        enforceReviewApprovedForPublic(share.getReviewStatus(), isOwner);
        boolean locked = !isOwner
            && share.getPasswordHash() != null
            && !verifyUnlockToken(unlockToken, OWNER_SHARE, share.getId(), share.getPasswordHash());

        VaultPublicShareVo vo = new VaultPublicShareVo();
        vo.setTitle(share.getTitle());
        vo.setUpdatedAt(share.getLastSyncedAt());
        vo.setExpiresAt(share.getExpiresAt());
        vo.setLocked(locked);
        if (locked) {
            return vo;
        }
        if (!isOwner) {
            shareNoteMapper.update(null, new LambdaUpdateWrapper<VaultShareNote>()
                .eq(VaultShareNote::getId, share.getId())
                .setSql("view_count = COALESCE(view_count, 0) + 1"));
            recordDailyView(OWNER_SHARE, share.getId());
        }
        vo.setContent(share.getContent());
        vo.setAssets(listPublicAssets(OWNER_SHARE, share.getId()));
        Map<String, String> cfg = readPublishConfigMap();
        vo.setDisclaimerZh(cfg.getOrDefault(KEY_DISCLAIMER_ZH, DEFAULT_DISCLAIMER_ZH));
        vo.setDisclaimerEn(cfg.getOrDefault(KEY_DISCLAIMER_EN, DEFAULT_DISCLAIMER_EN));
        return vo;
    }

    @Override
    public VaultPublicUnlockVo unlockPublicShare(String token, String password, String clientIp) {
        enforcePublicReadSwitch(KEY_SHARE_ENABLE, VaultErrorCodes.SHARE_DISABLED, "单篇分享服务暂未开放");
        String rateKey = "share:" + token + "::" + (clientIp == null ? "unknown" : clientIp);
        long nowMs = System.currentTimeMillis();
        if (unlockRateLimiter.isBlocked(rateKey, nowMs)) {
            throw new VaultBusinessException(429, VaultErrorCodes.RATE_LIMITED, "密码尝试次数过多，请 1 分钟后再试");
        }
        VaultShareNote share = requireActivePublicShare(token);
        enforceReviewApprovedForPublic(share.getReviewStatus(), false);
        if (share.getPasswordHash() == null) {
            return new VaultPublicUnlockVo("");
        }
        if (password == null || !BCrypt.checkpw(password, share.getPasswordHash())) {
            unlockRateLimiter.recordFailure(rateKey, nowMs);
            throw new VaultBusinessException(HttpStatus.FORBIDDEN, VaultErrorCodes.UNLOCK_FAILED, "访问密码不正确");
        }
        unlockRateLimiter.clear(rateKey);
        return new VaultPublicUnlockVo(signUnlockToken(OWNER_SHARE, share.getId(), share.getPasswordHash()));
    }

    @Override
    public VaultPublicSiteVo getPublicSite(String slug, String unlockToken, String accessKey, Long viewerUserId) {
        enforcePublicReadSwitch(KEY_SITE_PUBLISH_ENABLE, VaultErrorCodes.SITE_PUBLISH_DISABLED, "站点发布服务暂未开放");
        VaultPublishSite site = requireReadableSite(slug, accessKey, viewerUserId);
        boolean isOwner = viewerUserId != null && Objects.equals(site.getUserId(), viewerUserId);
        boolean locked = !isOwner
            && site.getPasswordHash() != null
            && !verifyUnlockToken(unlockToken, OWNER_SITE, site.getId(), site.getPasswordHash());

        VaultPublicSiteVo vo = new VaultPublicSiteVo();
        vo.setSlug(site.getSlug());
        vo.setTitle(site.getTitle());
        vo.setDescription(site.getDescription());
        vo.setVisibility(site.getVisibility());
        vo.setHomePath(site.getHomePath());
        vo.setLocked(locked);
        if (locked) {
            return vo;
        }

        List<VaultPublishPageMetaVo> pages = listSitePageMetas(site.getId());
        vo.setPages(pages);
        vo.setAssets(listPublicAssets(OWNER_SITE, site.getId()));
        if (!pages.isEmpty()) {
            String targetPath = site.getHomePath();
            VaultPublishPageMetaVo homeMeta = targetPath == null ? pages.get(0)
                : pages.stream().filter(p -> p.getRelPath().equals(targetPath)).findFirst().orElse(pages.get(0));
            vo.setHomePage(loadPublicPageVo(site.getId(), homeMeta.getRelPath()));
        }
        Map<String, String> cfg = readPublishConfigMap();
        vo.setDisclaimerZh(cfg.getOrDefault(KEY_DISCLAIMER_ZH, DEFAULT_DISCLAIMER_ZH));
        vo.setDisclaimerEn(cfg.getOrDefault(KEY_DISCLAIMER_EN, DEFAULT_DISCLAIMER_EN));
        if (!isOwner) {
            recordDailyView(OWNER_SITE, site.getId());
        }
        return vo;
    }

    @Override
    public VaultPublicUnlockVo unlockPublicSite(String slug, String password, String accessKey, String clientIp) {
        enforcePublicReadSwitch(KEY_SITE_PUBLISH_ENABLE, VaultErrorCodes.SITE_PUBLISH_DISABLED, "站点发布服务暂未开放");
        String rateKey = "site:" + slug + "::" + (clientIp == null ? "unknown" : clientIp);
        long nowMs = System.currentTimeMillis();
        if (unlockRateLimiter.isBlocked(rateKey, nowMs)) {
            throw new VaultBusinessException(429, VaultErrorCodes.RATE_LIMITED, "密码尝试次数过多，请 1 分钟后再试");
        }
        VaultPublishSite site = requireReadableSite(slug, accessKey, null);
        if (site.getPasswordHash() == null) {
            return new VaultPublicUnlockVo("");
        }
        if (password == null || !BCrypt.checkpw(password, site.getPasswordHash())) {
            unlockRateLimiter.recordFailure(rateKey, nowMs);
            throw new VaultBusinessException(HttpStatus.FORBIDDEN, VaultErrorCodes.UNLOCK_FAILED, "访问密码不正确");
        }
        unlockRateLimiter.clear(rateKey);
        return new VaultPublicUnlockVo(signUnlockToken(OWNER_SITE, site.getId(), site.getPasswordHash()));
    }

    @Override
    public VaultPublicPageVo getPublicSitePage(String slug, String path, String unlockToken, String accessKey, Long viewerUserId) {
        enforcePublicReadSwitch(KEY_SITE_PUBLISH_ENABLE, VaultErrorCodes.SITE_PUBLISH_DISABLED, "站点发布服务暂未开放");
        VaultPublishSite site = requireReadableSite(slug, accessKey, viewerUserId);
        boolean isOwner = viewerUserId != null && Objects.equals(site.getUserId(), viewerUserId);
        if (!isOwner && site.getPasswordHash() != null
            && !verifyUnlockToken(unlockToken, OWNER_SITE, site.getId(), site.getPasswordHash())) {
            throw new VaultBusinessException(HttpStatus.UNAUTHORIZED, VaultErrorCodes.UNLOCK_REQUIRED, "请先输入站点访问密码");
        }
        VaultPublicPageVo page = loadPublicPageVo(site.getId(), path);
        if (page == null) {
            throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.FILE_NOT_FOUND, "页面未发布或不存在");
        }
        if (!isOwner) {
            recordDailyView(OWNER_SITE, site.getId());
        }
        return page;
    }

    @Override
    public List<VaultPublicSearchHitVo> searchPublicSite(String slug, String query, Integer limit, String unlockToken, String accessKey, Long viewerUserId) {
        return searchPublicSite(slug, query, limit, unlockToken, accessKey, viewerUserId, null);
    }

    @Override
    public List<VaultPublicSearchHitVo> searchPublicSite(String slug, String query, Integer limit, String unlockToken, String accessKey, Long viewerUserId, String clientIp) {
        enforcePublicReadSwitch(KEY_SITE_PUBLISH_ENABLE, VaultErrorCodes.SITE_PUBLISH_DISABLED, "站点发布服务暂未开放");
        String normalizedSlug = slug == null ? "" : slug.trim().toLowerCase(Locale.ROOT);
        String normalizedIp = trimToNull(clientIp) == null ? "anon" : clientIp.trim();
        String searchRateKey = "vault:publish:search:rate:" + normalizedIp + ":" + normalizedSlug;
        enforceSlidingWindowLimit(searchRateKey, SEARCH_RATE_LIMIT_PER_MINUTE, SEARCH_RATE_WINDOW_MS,
            "搜索请求过于频繁，请稍后再试");
        VaultPublishSite site = requireReadableSite(slug, accessKey, viewerUserId);
        boolean isOwner = viewerUserId != null && Objects.equals(site.getUserId(), viewerUserId);
        if (!isOwner && site.getPasswordHash() != null
            && !verifyUnlockToken(unlockToken, OWNER_SITE, site.getId(), site.getPasswordHash())) {
            throw new VaultBusinessException(HttpStatus.UNAUTHORIZED, VaultErrorCodes.UNLOCK_REQUIRED, "请先输入站点访问密码");
        }

        List<String> terms = parseSearchTerms(query);
        if (terms.isEmpty()) {
            return List.of();
        }
        int effectiveLimit = limit == null ? 20 : Math.max(1, Math.min(50, limit));
        String fullQueryLower = String.join(" ", terms);
        String primaryTerm = terms.stream().max(Comparator.comparingInt(String::length)).orElse(terms.get(0));
        String likePattern = "%" + escapeSqlLike(primaryTerm) + "%";

        List<VaultPublishPage> candidates = publishPageMapper.searchPagesBySiteId(site.getId(), likePattern);
        if (candidates == null || candidates.isEmpty()) {
            return List.of();
        }

        List<ScoredSearchHit> scored = new ArrayList<>();
        for (VaultPublishPage page : candidates) {
            ScoredSearchHit hit = scoreSearchCandidate(page, terms, fullQueryLower);
            if (hit != null) {
                scored.add(hit);
            }
        }

        scored.sort(Comparator
            .comparingInt(ScoredSearchHit::score).reversed()
            .thenComparingInt(ScoredSearchHit::sortOrder)
            .thenComparing(s -> s.hit().getRelPath(), Comparator.nullsLast(String::compareTo)));

        return scored.stream().limit(effectiveLimit).map(ScoredSearchHit::hit).toList();
    }

    private record ScoredSearchHit(VaultPublicSearchHitVo hit, int score, int sortOrder) {
    }

    private static List<String> parseSearchTerms(String rawQuery) {
        if (rawQuery == null) return List.of();
        String trimmed = rawQuery.trim();
        if (trimmed.isEmpty()) return List.of();
        if (trimmed.length() > 120) {
            trimmed = trimmed.substring(0, 120);
        }
        String[] parts = trimmed.toLowerCase(Locale.ROOT).split("\\s+");
        Set<String> unique = new LinkedHashSet<>();
        for (String part : parts) {
            if (!part.isBlank()) {
                unique.add(part);
                if (unique.size() >= 5) break;
            }
        }
        return new ArrayList<>(unique);
    }

    private static String escapeSqlLike(String raw) {
        return raw.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_");
    }

    private static ScoredSearchHit scoreSearchCandidate(VaultPublishPage page, List<String> terms, String fullQueryLower) {
        String title = page.getTitle() == null ? "" : page.getTitle();
        String relPath = page.getRelPath() == null ? "" : page.getRelPath();
        String body = stripFrontmatter(page.getContent() == null ? "" : page.getContent());

        String titleLower = title.toLowerCase(Locale.ROOT);
        String pathLower = relPath.toLowerCase(Locale.ROOT);
        String bodyLower = body.toLowerCase(Locale.ROOT);

        for (String term : terms) {
            if (!titleLower.contains(term) && !pathLower.contains(term) && !bodyLower.contains(term)) {
                return null;
            }
        }

        int score = 0;
        boolean titleMatched = false;
        if (titleLower.contains(fullQueryLower)) {
            score += 160;
            titleMatched = true;
        }
        for (String term : terms) {
            if (titleLower.contains(term)) {
                score += 70;
                titleMatched = true;
            }
            if (pathLower.contains(term)) {
                score += 25;
            }
        }

        String currentHeading = null;
        String firstMatchHeading = null;
        String firstMatchLine = null;
        String firstPreviewLine = null;
        boolean headingMatched = false;
        boolean contentMatched = false;
        int totalMatches = 0;

        String[] lines = body.split("\n");
        for (String rawLine : lines) {
            String trimmed = rawLine.trim();
            if (trimmed.isEmpty() || trimmed.startsWith("```")) {
                continue;
            }
            boolean isHeading = trimmed.matches("^#{1,6}\\s+.+$");
            String cleaned = cleanMarkdownLine(trimmed);
            if (cleaned.isEmpty()) {
                continue;
            }
            if (isHeading) {
                currentHeading = cleaned;
            } else if (firstPreviewLine == null) {
                firstPreviewLine = cleaned;
            }

            String cleanedLower = cleaned.toLowerCase(Locale.ROOT);
            int lineHits = 0;
            for (String term : terms) {
                lineHits += countOccurrences(cleanedLower, term);
            }
            if (lineHits > 0) {
                totalMatches += lineHits;
                if (isHeading) {
                    headingMatched = true;
                    if (firstMatchLine == null) {
                        firstMatchLine = cleaned;
                        firstMatchHeading = cleaned;
                    }
                } else {
                    contentMatched = true;
                    if (firstMatchLine == null || Objects.equals(firstMatchLine, firstMatchHeading)) {
                        firstMatchLine = cleaned;
                        firstMatchHeading = currentHeading;
                    }
                }
            }
        }

        if (headingMatched) {
            score += 55;
        }
        if (contentMatched) {
            score += 20 + Math.min(15, totalMatches) * 2;
        }
        if (score == 0) {
            score = 10;
        }

        String matchType;
        if (titleMatched) {
            matchType = "title";
        } else if (headingMatched) {
            matchType = "heading";
        } else if (contentMatched) {
            matchType = "content";
        } else {
            matchType = "path";
        }

        String snippet;
        if (firstMatchLine != null) {
            snippet = buildSnippet(firstMatchLine, terms);
        } else if (firstPreviewLine != null) {
            snippet = firstPreviewLine.length() > 100 ? firstPreviewLine.substring(0, 100) + "…" : firstPreviewLine;
        } else {
            snippet = relPath;
        }

        VaultPublicSearchHitVo vo = new VaultPublicSearchHitVo();
        vo.setRelPath(relPath);
        vo.setPermalink(page.getPermalink());
        vo.setTitle(title);
        vo.setMatchType(matchType);
        vo.setHeading(firstMatchHeading);
        vo.setSnippet(snippet);
        vo.setMatchCount(Math.max(1, totalMatches));
        vo.setPublishedAt(page.getPublishedAt());
        int order = page.getSortOrder() == null ? 0 : page.getSortOrder();
        return new ScoredSearchHit(vo, score, order);
    }

    private static String stripFrontmatter(String markdown) {
        String normalized = markdown.replace("\r\n", "\n");
        if (!normalized.startsWith("---\n")) return normalized;
        int endIdx = normalized.indexOf("\n---\n", 4);
        if (endIdx != -1) return normalized.substring(endIdx + 5);
        if (normalized.endsWith("\n---")) return "";
        return normalized;
    }

    private static String cleanMarkdownLine(String line) {
        String s = line
            .replaceFirst("^#{1,6}\\s+", "")
            .replaceFirst("^>\\s?", "")
            .replaceFirst("^[-*+]\\s+(?:\\[[ xX]\\]\\s+)?", "")
            .replaceFirst("^\\d+\\.\\s+", "");
        s = s.replaceAll("!\\[([^\\]]*)\\]\\([^)]*\\)", "$1");
        s = s.replaceAll("\\[([^\\]]+)\\]\\([^)]*\\)", "$1");
        s = s.replaceAll("!?\\[\\[(?:[^\\]|]+\\|)?([^\\]]+)\\]\\]", "$1");
        s = s.replaceAll("[`*_~]+", "");
        s = s.replaceAll("\\s+", " ").trim();
        return s;
    }

    private static int countOccurrences(String haystack, String needle) {
        int count = 0;
        int idx = 0;
        while ((idx = haystack.indexOf(needle, idx)) >= 0) {
            count++;
            idx += needle.length();
            if (count >= 20) break;
        }
        return count;
    }

    private static String buildSnippet(String line, List<String> terms) {
        String lower = line.toLowerCase(Locale.ROOT);
        int bestIdx = -1;
        int matchLen = 0;
        for (String term : terms) {
            int idx = lower.indexOf(term);
            if (idx >= 0 && (bestIdx < 0 || idx < bestIdx)) {
                bestIdx = idx;
                matchLen = term.length();
            }
        }
        if (bestIdx < 0) {
            return line.length() > 110 ? line.substring(0, 110) + "…" : line;
        }
        int start = Math.max(0, bestIdx - 28);
        int end = Math.min(line.length(), bestIdx + matchLen + 72);
        return (start > 0 ? "…" : "") + line.substring(start, end) + (end < line.length() ? "…" : "");
    }

    @Override
    public VaultPublishAsset getPublicAsset(String ownerType, Long ownerId, String contentHash, String unlockToken, String accessKey, Long viewerUserId) {
        VaultPublishAsset asset = getPublicAssetMeta(ownerType, ownerId, contentHash, unlockToken, accessKey, viewerUserId);
        if (asset.getContent() == null) {
            asset.setContent(publishAssetMapper.selectContentById(asset.getId()));
        }
        return asset;
    }

    @Override
    public VaultPublishAsset getPublicAssetMeta(String ownerType, Long ownerId, String contentHash, String unlockToken, String accessKey, Long viewerUserId) {
        if (OWNER_SHARE.equals(ownerType)) {
            enforcePublicReadSwitch(KEY_SHARE_ENABLE, VaultErrorCodes.SHARE_DISABLED, "单篇分享服务暂未开放");
            VaultShareNote share = shareNoteMapper.selectById(ownerId);
            if (share == null || !STATUS_ACTIVE.equals(share.getStatus())) {
                throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.NOT_FOUND, "分享不存在或已撤销");
            }
            if (share.getExpiresAt() != null && share.getExpiresAt().before(new Date())) {
                throw new VaultBusinessException(410, VaultErrorCodes.SHARE_EXPIRED, "分享已过期");
            }
            boolean isOwner = viewerUserId != null && Objects.equals(share.getUserId(), viewerUserId);
            enforceReviewApprovedForPublic(share.getReviewStatus(), isOwner);
            if (!isOwner && share.getPasswordHash() != null
                && !verifyUnlockToken(unlockToken, OWNER_SHARE, share.getId(), share.getPasswordHash())) {
                throw new VaultBusinessException(HttpStatus.UNAUTHORIZED, VaultErrorCodes.UNLOCK_REQUIRED, "请先解锁后访问附件");
            }
        } else if (OWNER_SITE.equals(ownerType)) {
            enforcePublicReadSwitch(KEY_SITE_PUBLISH_ENABLE, VaultErrorCodes.SITE_PUBLISH_DISABLED, "站点发布服务暂未开放");
            VaultPublishSite site = publishSiteMapper.selectById(ownerId);
            if (site == null) {
                throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.NOT_FOUND, "站点不存在");
            }
            boolean isOwner = viewerUserId != null && Objects.equals(site.getUserId(), viewerUserId);
            if (!isOwner && "private".equals(site.getVisibility())) {
                throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.NOT_FOUND, "站点未公开");
            }
            if (!isOwner && "unlisted".equals(site.getVisibility()) && !matchesAccessKey(site.getAccessKey(), accessKey)) {
                throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.NOT_FOUND, "站点不存在或访问链接无效");
            }
            enforceReviewApprovedForPublic(site.getReviewStatus(), isOwner);
            if (!isOwner && site.getPasswordHash() != null
                && !verifyUnlockToken(unlockToken, OWNER_SITE, site.getId(), site.getPasswordHash())) {
                throw new VaultBusinessException(HttpStatus.UNAUTHORIZED, VaultErrorCodes.UNLOCK_REQUIRED, "请先解锁后访问附件");
            }
        } else {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, "无效的附件归属类型");
        }

        VaultPublishAsset asset = publishAssetMapper.selectOne(new LambdaQueryWrapper<VaultPublishAsset>()
            .eq(VaultPublishAsset::getOwnerType, ownerType)
            .eq(VaultPublishAsset::getOwnerId, ownerId)
            .eq(VaultPublishAsset::getContentHash, contentHash)
            .last("LIMIT 1"));
        if (asset == null) {
            throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.ASSET_NOT_FOUND, "附件不存在");
        }
        return asset;
    }

    @Override
    public void streamPublicAsset(VaultPublishAsset asset, long offset, long length, OutputStream out) throws IOException {
        if (asset == null || length <= 0) {
            return;
        }
        if (VaultPublishAsset.BACKEND_OSS.equals(asset.getStorageBackend())
            && asset.getStorageKey() != null && !asset.getStorageKey().isBlank()
            && assetStorage != null) {
            try {
                String bucket = resolvePublishBucket(asset.getVisibilityBucket());
                assetStorage.streamFromBucket(asset.getConfigId(), bucket, asset.getStorageKey(), offset, length, out);
                return;
            } catch (IOException ex) {
                throw ex;
            } catch (Exception ex) {
                throw new IOException("流式读取 OSS 公开附件失败 assetId=" + asset.getId(), ex);
            }
        }
        byte[] inMemory = asset.getContent();
        if (inMemory != null) {
            writeByteArraySlice(inMemory, offset, length, out);
            return;
        }
        if (dataSource != null && asset.getId() != null) {
            try (Connection conn = dataSource.getConnection();
                 PreparedStatement ps = conn.prepareStatement("SELECT content FROM vault_publish_asset WHERE id = ?")) {
                ps.setLong(1, asset.getId());
                try (ResultSet rs = ps.executeQuery()) {
                    if (!rs.next()) {
                        return;
                    }
                    try (InputStream in = rs.getBinaryStream(1)) {
                        if (in != null) {
                            copyStreamSlice(in, offset, length, out);
                        }
                    }
                }
                return;
            } catch (SQLException ex) {
                throw new IOException("流式读取公开附件失败 assetId=" + asset.getId(), ex);
            }
        }
        byte[] fallback = asset.getId() == null ? null : publishAssetMapper.selectContentById(asset.getId());
        if (fallback != null) {
            writeByteArraySlice(fallback, offset, length, out);
        }
    }

    private static void writeByteArraySlice(byte[] data, long offset, long length, OutputStream out) throws IOException {
        if (offset >= data.length || length <= 0) {
            return;
        }
        int pos = (int) Math.max(0L, offset);
        int remaining = (int) Math.min(length, data.length - pos);
        int chunkSize = 16 * 1024;
        while (remaining > 0) {
            int toWrite = Math.min(chunkSize, remaining);
            out.write(data, pos, toWrite);
            pos += toWrite;
            remaining -= toWrite;
        }
    }

    private static void copyStreamSlice(InputStream in, long offset, long length, OutputStream out) throws IOException {
        long toSkip = Math.max(0L, offset);
        byte[] buf = new byte[16 * 1024];
        while (toSkip > 0) {
            long skipped = in.skip(toSkip);
            if (skipped > 0) {
                toSkip -= skipped;
            } else {
                int r = in.read(buf, 0, (int) Math.min(buf.length, toSkip));
                if (r < 0) {
                    return;
                }
                toSkip -= r;
            }
        }
        long remaining = length;
        while (remaining > 0) {
            int read = in.read(buf, 0, (int) Math.min(buf.length, remaining));
            if (read < 0) {
                break;
            }
            out.write(buf, 0, read);
            remaining -= read;
        }
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public void submitPublicReport(VaultPublicReportBo bo, String clientIp) {
        if (reportMapper == null) {
            throw new VaultBusinessException(HttpStatus.ERROR, VaultErrorCodes.NOT_FOUND, "举报服务暂不可用");
        }
        String ownerType = bo.getOwnerType() == null ? "" : bo.getOwnerType().trim().toLowerCase(Locale.ROOT);
        if (!OWNER_SHARE.equals(ownerType) && !OWNER_SITE.equals(ownerType)) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, "不支持的举报类型");
        }
        String reasonType = bo.getReasonType() == null ? "" : bo.getReasonType().trim().toLowerCase(Locale.ROOT);
        if (!ALLOWED_REPORT_REASONS.contains(reasonType)) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, "请选择有效的举报原因");
        }
        String targetKey = trimToNull(bo.getTargetKey());
        if (targetKey == null) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, "缺少举报目标标识");
        }

        Long ownerId;
        String targetTitle;
        String targetRef;
        if (OWNER_SHARE.equals(ownerType)) {
            VaultShareNote share = shareNoteMapper.selectOne(new LambdaQueryWrapper<VaultShareNote>()
                .eq(VaultShareNote::getShareToken, targetKey)
                .eq(VaultShareNote::getStatus, STATUS_ACTIVE)
                .last("LIMIT 1"));
            if (share == null) {
                throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.NOT_FOUND, "举报的分享内容不存在或已下线");
            }
            ownerId = share.getId();
            targetTitle = share.getTitle();
            targetRef = share.getSourcePath();
        } else {
            VaultPublishSite site = publishSiteMapper.selectOne(new LambdaQueryWrapper<VaultPublishSite>()
                .eq(VaultPublishSite::getSlug, targetKey.toLowerCase(Locale.ROOT))
                .last("LIMIT 1"));
            if (site == null || "private".equals(site.getVisibility())) {
                throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.NOT_FOUND, "举报的站点不存在或未公开");
            }
            ownerId = site.getId();
            targetTitle = site.getTitle();
            targetRef = site.getSlug();
        }

        String normalizedIp = trimToNull(clientIp) == null ? "unknown" : clientIp.trim();
        String rateKey = "vault:publish:report:rate:" + normalizedIp + ":" + ownerType + ":" + ownerId;
        enforceSlidingWindowLimit(rateKey, REPORT_RATE_LIMIT_PER_WINDOW, REPORT_RATE_WINDOW_MS,
            "提交举报过于频繁，请 10 分钟后再试");

        Date now = new Date();
        VaultPublishReport report = new VaultPublishReport();
        report.setOwnerType(ownerType);
        report.setOwnerId(ownerId);
        report.setPagePath(trimToNull(bo.getPagePath()));
        report.setReasonType(reasonType);
        report.setDescription(trimToNull(bo.getDescription()));
        report.setReporterIp(normalizedIp);
        report.setStatus("pending");
        report.setCreateTime(now);
        reportMapper.insert(report);

        if (reviewNotifier != null) {
            reviewNotifier.notifyReport(new VaultPublishReviewNotifier.ReportNotifyPayload(
                ownerType, ownerId, targetTitle, targetRef, report.getPagePath(),
                reasonType, report.getDescription(), normalizedIp, now
            ));
        }
    }

    private VaultUserQuota findActivePublishBan(Long userId) {
        if (userId == null || userQuotaMapper == null) {
            return null;
        }
        VaultUserQuota quota = userQuotaMapper.selectById(userId);
        if (quota == null || !Boolean.TRUE.equals(quota.getPublishBanned())) {
            return null;
        }
        if (quota.getPublishBanUntil() != null && !quota.getPublishBanUntil().after(new Date())) {
            return null;
        }
        return quota;
    }

    private ModerationResult moderateOrThrow(String ownerType, Long userId, String title, String content) {
        if (moderationService == null) {
            return ModerationResult.pass();
        }
        ModerationResult result = moderationService.moderate(ModerationRequest.ofText(ownerType, userId, title, content));
        if (result == null) {
            return ModerationResult.pass();
        }
        if (result.isBlocked()) {
            String msg = trimToNull(result.reason()) != null
                ? result.reason()
                : "内容包含违规敏感信息，禁止公开发布";
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PUBLISH_CONTENT_BLOCKED, msg);
        }
        return result;
    }

    private static String appendModerationSummary(String baseSummary, ModerationResult moderation) {
        if (moderation == null || !moderation.requiresReview() || moderation.reason() == null || moderation.reason().isBlank()) {
            return baseSummary;
        }
        return baseSummary + " · 机审转人工：" + moderation.reason();
    }

    private void assertUserCanPublish(Long userId) {
        VaultUserQuota ban = findActivePublishBan(userId);
        if (ban == null) {
            return;
        }
        String reason = trimToNull(ban.getPublishBanReason());
        String msg = reason != null
            ? "你的发布与分享权限已被管理员禁用：" + reason
            : "你的发布与分享权限已被管理员禁用，请联系管理员处理";
        throw new VaultBusinessException(HttpStatus.FORBIDDEN, VaultErrorCodes.PUBLISH_USER_BANNED, msg);
    }

    private void enforcePublishRateLimit(Long userId) {
        if (userId == null) {
            return;
        }
        String key = "vault:publish:rate:user:" + userId;
        enforceSlidingWindowLimit(key, PUBLISH_RATE_LIMIT_PER_HOUR, PUBLISH_RATE_WINDOW_MS,
            "发布与分享操作过于频繁（每小时最多 " + PUBLISH_RATE_LIMIT_PER_HOUR + " 次），请稍后再试");
    }

    private void enforceActiveShareQuota(Long userId) {
        Long count = shareNoteMapper.selectCount(new LambdaQueryWrapper<VaultShareNote>()
            .eq(VaultShareNote::getUserId, userId)
            .eq(VaultShareNote::getStatus, STATUS_ACTIVE)
            .and(w -> w.isNull(VaultShareNote::getExpiresAt).or().ge(VaultShareNote::getExpiresAt, new Date())));
        if (count != null && count >= DEFAULT_MAX_ACTIVE_SHARES) {
            throw new VaultBusinessException(HttpStatus.FORBIDDEN, VaultErrorCodes.SHARE_QUOTA_EXCEEDED,
                "有效单篇分享数量已达上限（" + DEFAULT_MAX_ACTIVE_SHARES + " 篇），请先撤销部分旧分享");
        }
    }

    private void enforceSlidingWindowLimit(String key, int limit, long windowMs, String message) {
        if (redissonClient != null) {
            try {
                RAtomicLong counter = redissonClient.getAtomicLong(key);
                long current = counter.incrementAndGet();
                if (current == 1L) {
                    counter.expire(Duration.ofMillis(windowMs));
                }
                if (current > limit) {
                    throw new VaultBusinessException(429, VaultErrorCodes.RATE_LIMITED, message);
                }
                return;
            } catch (VaultBusinessException ex) {
                throw ex;
            } catch (Exception ignored) {
                // Redis 不可用时降级为进程内滑动窗口限流
            }
        }
        enforceFallbackSlidingWindow(key, limit, windowMs, System.currentTimeMillis(), message);
    }

    void enforceFallbackSlidingWindow(String key, int limit, long windowMs, long now, String message) {
        if (fallbackRateWindows.size() >= MAX_FALLBACK_RATE_KEYS && !fallbackRateWindows.containsKey(key)) {
            pruneFallbackRateWindows(now);
        }
        FallbackRateBucket bucket = fallbackRateWindows.computeIfAbsent(key, k -> new FallbackRateBucket(windowMs, now));
        synchronized (bucket) {
            bucket.windowMs = windowMs;
            bucket.lastAccessMs = now;
            while (!bucket.timestamps.isEmpty() && now - bucket.timestamps.peekFirst() > windowMs) {
                bucket.timestamps.pollFirst();
            }
            if (bucket.timestamps.size() >= limit) {
                throw new VaultBusinessException(429, VaultErrorCodes.RATE_LIMITED, message);
            }
            bucket.timestamps.addLast(now);
        }
    }

    int getFallbackRateWindowSize() {
        return fallbackRateWindows.size();
    }

    private void pruneFallbackRateWindows(long now) {
        for (Map.Entry<String, FallbackRateBucket> entry : fallbackRateWindows.entrySet()) {
            FallbackRateBucket bucket = entry.getValue();
            boolean emptyAfterPrune;
            synchronized (bucket) {
                while (!bucket.timestamps.isEmpty() && now - bucket.timestamps.peekFirst() > bucket.windowMs) {
                    bucket.timestamps.pollFirst();
                }
                emptyAfterPrune = bucket.timestamps.isEmpty();
            }
            if (emptyAfterPrune) {
                fallbackRateWindows.remove(entry.getKey(), bucket);
            }
        }
        int excess = fallbackRateWindows.size() - (MAX_FALLBACK_RATE_KEYS - 1);
        if (excess <= 0) {
            return;
        }
        List<Map.Entry<String, FallbackRateBucket>> entries = new ArrayList<>(fallbackRateWindows.entrySet());
        entries.sort(Comparator.comparingLong(e -> e.getValue().lastAccessMs));
        for (int i = 0; i < excess && i < entries.size(); i++) {
            Map.Entry<String, FallbackRateBucket> victim = entries.get(i);
            fallbackRateWindows.remove(victim.getKey(), victim.getValue());
        }
    }

    private static final class FallbackRateBucket {
        final Deque<Long> timestamps = new ArrayDeque<>();
        volatile long windowMs;
        volatile long lastAccessMs;

        FallbackRateBucket(long windowMs, long lastAccessMs) {
            this.windowMs = windowMs;
            this.lastAccessMs = lastAccessMs;
        }
    }

    private void requireShareEnabled() {
        Map<String, String> cfg = readPublishConfigMap();
        if (!parseBool(cfg.get(KEY_SHARE_ENABLE), false)) {
            throw new VaultBusinessException(HttpStatus.FORBIDDEN, VaultErrorCodes.SHARE_DISABLED, "管理员暂未开启单篇分享功能");
        }
    }

    private void requireSitePublishEnabled() {
        Map<String, String> cfg = readPublishConfigMap();
        if (!parseBool(cfg.get(KEY_SITE_PUBLISH_ENABLE), false)) {
            throw new VaultBusinessException(HttpStatus.FORBIDDEN, VaultErrorCodes.SITE_PUBLISH_DISABLED, "管理员暂未开启站点发布功能");
        }
    }

    private void enforcePublicReadSwitch(String enableKey, String errorCode, String message) {
        Map<String, String> cfg = readPublishConfigMap();
        boolean featureEnabled = parseBool(cfg.get(enableKey), false);
        boolean blockPublic = parseBool(cfg.get(KEY_BLOCK_PUBLIC_WHEN_DISABLED), true);
        if (!featureEnabled && blockPublic) {
            throw new VaultBusinessException(HttpStatus.FORBIDDEN, errorCode, message);
        }
    }

    public void invalidatePublishConfigCache() {
        this.cachedPublishConfig = null;
    }

    private record CachedPublishConfig(Map<String, String> values, long expiresAtMs) {
    }

    private Map<String, String> readPublishConfigMap() {
        long now = System.currentTimeMillis();
        CachedPublishConfig cached = this.cachedPublishConfig;
        if (cached != null && now < cached.expiresAtMs()) {
            return cached.values();
        }
        List<Map<String, Object>> rows = adminMapper.selectSysConfigsByPrefix(CONFIG_PREFIX);
        Map<String, String> map = new HashMap<>();
        if (rows != null) {
            for (Map<String, Object> row : rows) {
                if (row == null) continue;
                Object k = row.containsKey("configKey") ? row.get("configKey") : row.get("configkey");
                Object v = row.containsKey("configValue") ? row.get("configValue") : row.get("configvalue");
                if (k != null && v != null) {
                    map.put(String.valueOf(k), String.valueOf(v));
                }
            }
        }
        Map<String, String> immutable = Collections.unmodifiableMap(map);
        this.cachedPublishConfig = new CachedPublishConfig(immutable, now + CONFIG_CACHE_TTL_MS);
        return immutable;
    }

    private static boolean parseBool(String raw, boolean fallback) {
        if (raw == null || raw.isBlank()) return fallback;
        String trimmed = raw.trim().toLowerCase(Locale.ROOT);
        if ("true".equals(trimmed) || "1".equals(trimmed) || "y".equals(trimmed)) return true;
        if ("false".equals(trimmed) || "0".equals(trimmed) || "n".equals(trimmed)) return false;
        return fallback;
    }

    private VaultShareNote requireOwnedShare(Long userId, Long shareId) {
        VaultShareNote share = shareNoteMapper.selectById(shareId);
        if (share == null || !Objects.equals(share.getUserId(), userId)) {
            throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.NOT_FOUND, "分享记录不存在");
        }
        return share;
    }

    private VaultShareNote requireActivePublicShare(String token) {
        if (token == null || token.isBlank()) {
            throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.NOT_FOUND, "分享不存在或已撤销");
        }
        VaultShareNote share = shareNoteMapper.selectOne(new LambdaQueryWrapper<VaultShareNote>()
            .eq(VaultShareNote::getShareToken, token.trim())
            .eq(VaultShareNote::getStatus, STATUS_ACTIVE)
            .last("LIMIT 1"));
        if (share == null) {
            throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.NOT_FOUND, "分享不存在或已撤销");
        }
        if (share.getExpiresAt() != null && share.getExpiresAt().before(new Date())) {
            throw new VaultBusinessException(410, VaultErrorCodes.SHARE_EXPIRED, "该分享链接已过期");
        }
        return share;
    }

    private VaultPublishSite findOwnedSiteByVaultKey(Long userId, String localVaultKey) {
        return publishSiteMapper.selectOne(new LambdaQueryWrapper<VaultPublishSite>()
            .eq(VaultPublishSite::getUserId, userId)
            .eq(VaultPublishSite::getLocalVaultKey, localVaultKey)
            .last("LIMIT 1"));
    }

    private VaultPublishSite findOwnedSiteByVaultKeyOrVaultId(Long userId, String localVaultKey, Long vaultId) {
        VaultPublishSite byKey = findOwnedSiteByVaultKey(userId, localVaultKey);
        if (byKey != null || vaultId == null) {
            return byKey;
        }
        return publishSiteMapper.selectOne(new LambdaQueryWrapper<VaultPublishSite>()
            .eq(VaultPublishSite::getUserId, userId)
            .eq(VaultPublishSite::getVaultId, vaultId)
            .last("LIMIT 1"));
    }

    private VaultPublishSite requireOwnedSite(Long userId, Long siteId) {
        VaultPublishSite site = publishSiteMapper.selectById(siteId);
        if (site == null || !Objects.equals(site.getUserId(), userId)) {
            throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.NOT_FOUND, "站点不存在");
        }
        return site;
    }

    private VaultPublishSite requireReadableSite(String slug, String accessKey, Long viewerUserId) {
        if (slug == null || slug.isBlank()) {
            throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.NOT_FOUND, "站点不存在");
        }
        VaultPublishSite site = publishSiteMapper.selectOne(new LambdaQueryWrapper<VaultPublishSite>()
            .eq(VaultPublishSite::getSlug, slug.trim().toLowerCase(Locale.ROOT))
            .last("LIMIT 1"));
        if (site == null) {
            throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.NOT_FOUND, "站点不存在");
        }
        boolean isOwner = viewerUserId != null && Objects.equals(site.getUserId(), viewerUserId);
        if (!isOwner && "private".equals(site.getVisibility())) {
            throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.NOT_FOUND, "站点不存在或未公开");
        }
        if (!isOwner && "unlisted".equals(site.getVisibility()) && !matchesAccessKey(site.getAccessKey(), accessKey)) {
            throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.NOT_FOUND, "站点不存在或访问链接无效");
        }
        enforceReviewApprovedForPublic(site.getReviewStatus(), isOwner);
        return site;
    }

    private static String buildPublicSiteUrl(VaultPublishSite site) {
        String base = "/p/" + site.getSlug();
        if ("unlisted".equals(site.getVisibility()) && site.getAccessKey() != null && !site.getAccessKey().isBlank()) {
            return base + "?key=" + site.getAccessKey();
        }
        return base;
    }

    private static boolean matchesAccessKey(String expected, String provided) {
        if (expected == null || expected.isBlank() || provided == null || provided.isBlank()) {
            return false;
        }
        return MessageDigest.isEqual(
            expected.trim().getBytes(StandardCharsets.UTF_8),
            provided.trim().getBytes(StandardCharsets.UTF_8)
        );
    }

    private List<VaultPublishPageMetaVo> listSitePageMetas(Long siteId) {
        List<VaultPublishPage> rows = publishPageMapper.selectList(new LambdaQueryWrapper<VaultPublishPage>()
            .eq(VaultPublishPage::getSiteId, siteId)
            .orderByAsc(VaultPublishPage::getSortOrder)
            .orderByAsc(VaultPublishPage::getRelPath));
        List<VaultPublishPageMetaVo> metas = new ArrayList<>(rows.size());
        for (VaultPublishPage row : rows) {
            VaultPublishPageMetaVo vo = new VaultPublishPageMetaVo();
            vo.setPageId(String.valueOf(row.getId()));
            vo.setRelPath(row.getRelPath());
            vo.setPermalink(row.getPermalink());
            vo.setTitle(row.getTitle());
            vo.setContentHash(row.getContentHash());
            vo.setSizeBytes(row.getSizeBytes());
            vo.setSortOrder(row.getSortOrder());
            vo.setPublishedAt(row.getPublishedAt());
            metas.add(vo);
        }
        return metas;
    }

    private VaultPublicPageVo loadPublicPageVo(Long siteId, String pathOrPermalink) {
        if (pathOrPermalink == null || pathOrPermalink.isBlank()) return null;
        String clean = pathOrPermalink.trim().replace('\\', '/').replaceAll("^/+", "");
        VaultPublishPage page = publishPageMapper.selectOne(new LambdaQueryWrapper<VaultPublishPage>()
            .eq(VaultPublishPage::getSiteId, siteId)
            .and(w -> w.eq(VaultPublishPage::getRelPath, clean).or().eq(VaultPublishPage::getPermalink, clean))
            .last("LIMIT 1"));
        if (page == null) return null;
        String body = publishPageMapper.selectContentById(page.getId());
        VaultPublicPageVo vo = new VaultPublicPageVo();
        vo.setRelPath(page.getRelPath());
        vo.setPermalink(page.getPermalink());
        vo.setTitle(page.getTitle());
        vo.setContent(body == null ? "" : body);
        vo.setPublishedAt(page.getPublishedAt());
        return vo;
    }

    private boolean replaceOwnerAssets(String ownerType, Long ownerId, List<VaultPublishAssetUploadBo> assets) {
        if (assets == null || assets.isEmpty()) {
            return deleteOwnerAssetsAndBackingObjects(ownerType, ownerId) > 0;
        }

        List<VaultPublishAsset> existingRows = publishAssetMapper.selectList(new LambdaQueryWrapper<VaultPublishAsset>()
            .eq(VaultPublishAsset::getOwnerType, ownerType)
            .eq(VaultPublishAsset::getOwnerId, ownerId));
        Map<String, VaultPublishAsset> existingByPath = new HashMap<>();
        if (existingRows != null) {
            for (VaultPublishAsset row : existingRows) {
                if (row.getRelPath() != null) {
                    existingByPath.put(row.getRelPath(), row);
                }
            }
        }

        List<String> allowedMimes = resolveAllowedAssetMimes();
        Set<String> retainedPaths = new HashSet<>();
        boolean changed = false;
        Date now = new Date();
        for (VaultPublishAssetUploadBo item : assets) {
            String relPath = normalizeRelPath(item.getRelPath());
            VaultPublishAsset existing = existingByPath.get(relPath);

            // 客户端已通过预签名直传 + commit 落库 OSS 附件时，允许省略 contentBase64 直接保留引用
            if (item.getContentBase64() == null || item.getContentBase64().isBlank()) {
                if (existing != null
                    && VaultPublishAsset.BACKEND_OSS.equals(existing.getStorageBackend())
                    && (item.getContentHash() == null || item.getContentHash().isBlank()
                        || normalizeSha256Prefixed(item.getContentHash()).equalsIgnoreCase(existing.getContentHash()))) {
                    retainedPaths.add(relPath);
                    continue;
                }
                throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, "附件 Base64 内容不能为空");
            }

            byte[] decoded;
            try {
                decoded = Base64.getDecoder().decode(item.getContentBase64());
            } catch (IllegalArgumentException ex) {
                throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, "附件 Base64 内容无效");
            }
            if (decoded.length > MAX_ASSET_BYTES) {
                throw new VaultBusinessException(413, VaultErrorCodes.FILE_TOO_LARGE, "单个发布附件不能超过 10MB");
            }
            String actualHash = sha256Prefixed(decoded);
            if (item.getContentHash() != null && !item.getContentHash().isBlank()
                && !actualHash.equalsIgnoreCase(item.getContentHash().trim())) {
                throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.HASH_MISMATCH, "附件内容校验失败");
            }
            String mimeType = trimToNull(item.getMimeType()) == null ? "application/octet-stream" : item.getMimeType().trim();
            validatePublishAssetSecurity(relPath, mimeType, decoded, allowedMimes);
            retainedPaths.add(relPath);

            if (existing != null
                && actualHash.equalsIgnoreCase(existing.getContentHash())
                && Objects.equals(mimeType, existing.getMimeType())) {
                continue;
            }
            if (existing != null && existing.getId() != null) {
                publishAssetMapper.deleteById(existing.getId());
                deleteBackingOssIfUnreferenced(existing);
            }
            VaultPublishAsset asset = new VaultPublishAsset();
            asset.setOwnerType(ownerType);
            asset.setOwnerId(ownerId);
            asset.setRelPath(relPath);
            asset.setContentHash(actualHash);
            asset.setMimeType(mimeType);
            asset.setSizeBytes((long) decoded.length);
            asset.setStorageBackend(VaultPublishAsset.BACKEND_DB);
            asset.setContent(decoded);
            asset.setCreateTime(now);
            publishAssetMapper.insert(asset);
            changed = true;
        }

        for (Map.Entry<String, VaultPublishAsset> entry : existingByPath.entrySet()) {
            if (!retainedPaths.contains(entry.getKey()) && entry.getValue().getId() != null) {
                publishAssetMapper.deleteById(entry.getValue().getId());
                deleteBackingOssIfUnreferenced(entry.getValue());
                changed = true;
            }
        }
        return changed;
    }

    private boolean isReviewEnabled() {
        Map<String, String> cfg = readPublishConfigMap();
        return parseBool(cfg.get(KEY_REVIEW_ENABLE), false);
    }

    private static String effectiveReviewStatus(String raw) {
        return (raw == null || raw.isBlank()) ? REVIEW_APPROVED : raw;
    }

    private static void enforceReviewApprovedForPublic(String reviewStatus, boolean isOwner) {
        if (isOwner) {
            return;
        }
        String effective = effectiveReviewStatus(reviewStatus);
        if (REVIEW_PENDING.equals(effective)) {
            throw new VaultBusinessException(HttpStatus.FORBIDDEN, VaultErrorCodes.PUBLISH_PENDING_REVIEW,
                "内容审核中，暂不可公开访问");
        }
        if (REVIEW_REJECTED.equals(effective)) {
            throw new VaultBusinessException(HttpStatus.FORBIDDEN, VaultErrorCodes.PUBLISH_REJECTED,
                "内容审核未通过，暂不可公开访问");
        }
    }

    private void onReviewSubmitted(String ownerType, Long ownerId, Long userId, String title, String targetRef,
                                   String visibility, String summary, String contentExcerpt, Date now) {
        if (reviewLogMapper != null) {
            xin.v5ai.vault.domain.VaultPublishReviewLog log = new xin.v5ai.vault.domain.VaultPublishReviewLog();
            log.setOwnerType(ownerType);
            log.setOwnerId(ownerId);
            log.setAction("submit");
            log.setOperatorId(userId);
            log.setRemark(summary);
            log.setCreateTime(now);
            reviewLogMapper.insert(log);
        }
        if (reviewNotifier != null) {
            reviewNotifier.notifyPending(new VaultPublishReviewNotifier.ReviewNotifyPayload(
                ownerType, ownerId, userId, title, targetRef, visibility, summary, contentExcerpt, now
            ));
        }
    }

    private List<String> resolveAllowedAssetMimes() {
        Map<String, String> cfg = readPublishConfigMap();
        String raw = cfg.get(KEY_ALLOWED_ASSET_MIMES);
        if (raw == null || raw.isBlank()) {
            raw = DEFAULT_ALLOWED_ASSET_MIMES;
        }
        List<String> list = new ArrayList<>();
        for (String part : raw.split("[,;\\s]+")) {
            String trimmed = part.trim().toLowerCase(Locale.ROOT);
            if (!trimmed.isEmpty()) {
                list.add(trimmed);
            }
        }
        return list;
    }

    private static void validatePublishAssetSecurity(String relPath, String rawMime, byte[] bytes, List<String> allowedMimes) {
        int slash = relPath.lastIndexOf('/');
        String fileName = slash >= 0 ? relPath.substring(slash + 1) : relPath;
        int dot = fileName.lastIndexOf('.');
        if (dot >= 0 && dot < fileName.length() - 1) {
            String ext = fileName.substring(dot + 1).toLowerCase(Locale.ROOT);
            if (BLOCKED_ASSET_EXTENSIONS.contains(ext)) {
                throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.ASSET_MIME_NOT_ALLOWED,
                    "不允许公开发布该类型附件：." + ext);
            }
        }

        String mime = rawMime.trim().toLowerCase(Locale.ROOT);
        int semi = mime.indexOf(';');
        if (semi >= 0) {
            mime = mime.substring(0, semi).trim();
        }
        if (mime.contains("html") || mime.contains("svg") || mime.contains("xml")
            || mime.contains("javascript") || mime.contains("ecmascript")) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.ASSET_MIME_NOT_ALLOWED,
                "不允许公开发布高危脚本或标记类型附件：" + mime);
        }

        boolean matched = false;
        for (String rule : allowedMimes) {
            if (rule.equals(mime)) {
                matched = true;
                break;
            }
            if (rule.endsWith("/*")) {
                String prefix = rule.substring(0, rule.length() - 1);
                if (mime.startsWith(prefix)) {
                    matched = true;
                    break;
                }
            }
        }
        if (!matched) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.ASSET_MIME_NOT_ALLOWED,
                "附件类型不在允许公开的白名单内：" + mime);
        }

        if (looksLikeActiveMarkupOrScript(bytes)) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.ASSET_MIME_NOT_ALLOWED,
                "检测到高危 HTML/SVG/脚本内容，已拒绝上传");
        }
    }

    private static boolean looksLikeActiveMarkupOrScript(byte[] bytes) {
        if (bytes == null || bytes.length == 0) {
            return false;
        }
        int offset = 0;
        if (bytes.length >= 3 && (bytes[0] & 0xFF) == 0xEF && (bytes[1] & 0xFF) == 0xBB && (bytes[2] & 0xFF) == 0xBF) {
            offset = 3;
        }
        int len = Math.min(bytes.length - offset, 256);
        if (len <= 0) {
            return false;
        }
        String head = new String(bytes, offset, len, StandardCharsets.UTF_8).trim().toLowerCase(Locale.ROOT);
        return head.startsWith("<!doctype html")
            || head.startsWith("<html")
            || head.startsWith("<svg")
            || head.startsWith("<script")
            || head.startsWith("<?xml");
    }

    private List<VaultPublicAssetVo> listPublicAssets(String ownerType, Long ownerId) {
        List<VaultPublishAsset> rows = publishAssetMapper.selectList(new LambdaQueryWrapper<VaultPublishAsset>()
            .eq(VaultPublishAsset::getOwnerType, ownerType)
            .eq(VaultPublishAsset::getOwnerId, ownerId));
        return rows.stream().map(a -> toPublicAssetVo(ownerType, ownerId, a)).toList();
    }

    private VaultPublicAssetVo toPublicAssetVo(String ownerType, Long ownerId, VaultPublishAsset a) {
        VaultPublicAssetVo vo = new VaultPublicAssetVo();
        vo.setRelPath(a.getRelPath());
        vo.setContentHash(a.getContentHash());
        vo.setMimeType(a.getMimeType());
        vo.setSizeBytes(a.getSizeBytes());
        if (VaultPublishAsset.BACKEND_OSS.equals(a.getStorageBackend())
            && VaultPublishAsset.BUCKET_PUBLIC.equals(a.getVisibilityBucket())
            && a.getCdnUrl() != null && !a.getCdnUrl().isBlank()) {
            vo.setUrl(a.getCdnUrl());
        } else {
            vo.setUrl("/public/v1/assets/" + ownerType + "/" + ownerId + "/" + a.getContentHash());
        }
        return vo;
    }

    // =========================================================================
    // Track B: 公开资源对象存储预签名直传 + CDN 分发 + 存量 DB→OSS 迁移
    // =========================================================================

    @Override
    @Transactional(rollbackFor = Exception.class)
    public VaultAssetPresignUploadVo presignPublishAsset(Long userId, VaultPublishAssetPresignBo bo) throws Exception {
        String ownerType = bo.getOwnerType() == null ? "" : bo.getOwnerType().trim().toLowerCase(Locale.ROOT);
        Long ownerId = parseRequiredOwnerId(bo.getOwnerId());
        boolean publicEligible;
        if (OWNER_SHARE.equals(ownerType)) {
            requireShareEnabled();
            assertUserCanPublish(userId);
            VaultShareNote share = requireOwnedShare(userId, ownerId);
            publicEligible = share.getPasswordHash() == null && share.getExpiresAt() == null;
        } else if (OWNER_SITE.equals(ownerType)) {
            requireSitePublishEnabled();
            assertUserCanPublish(userId);
            VaultPublishSite site = requireOwnedSite(userId, ownerId);
            publicEligible = "public".equals(site.getVisibility()) && site.getPasswordHash() == null;
        } else {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, "不支持的 ownerType");
        }

        if (bo.getSizeBytes() < 0 || bo.getSizeBytes() > MAX_ASSET_BYTES) {
            throw new VaultBusinessException(413, VaultErrorCodes.FILE_TOO_LARGE, "单个发布附件不能超过 10MB");
        }
        String relPath = normalizeRelPath(bo.getRelPath());
        String normalizedHash = normalizeSha256Prefixed(bo.getContentHash());
        String mimeType = trimToNull(bo.getMimeType()) == null ? "application/octet-stream" : bo.getMimeType().trim();
        validatePublishAssetSecurity(relPath, mimeType, null, resolveAllowedAssetMimes());

        // 同归属 + 同路径 + 同内容且已在 OSS，直接秒传
        VaultPublishAsset existing = publishAssetMapper.selectOne(new LambdaQueryWrapper<VaultPublishAsset>()
            .eq(VaultPublishAsset::getOwnerType, ownerType)
            .eq(VaultPublishAsset::getOwnerId, ownerId)
            .eq(VaultPublishAsset::getRelPath, relPath)
            .eq(VaultPublishAsset::getContentHash, normalizedHash)
            .eq(VaultPublishAsset::getStorageBackend, VaultPublishAsset.BACKEND_OSS)
            .last("LIMIT 1"));
        if (existing != null) {
            VaultAssetPresignUploadVo vo = VaultAssetPresignUploadVo.instant(
                String.valueOf(existing.getId()),
                existing.getContentHash(),
                existing.getSizeBytes() == null ? bo.getSizeBytes() : existing.getSizeBytes()
            );
            vo.setCdnUrl(existing.getCdnUrl());
            return vo;
        }

        if (assetStorage == null || pendingMapper == null
            || !storageProperties.isDirectUploadEnabled()
            || !assetStorage.supportsDirectUpload()) {
            return VaultAssetPresignUploadVo.proxy(null);
        }

        String visibilityBucket = publicEligible ? VaultPublishAsset.BUCKET_PUBLIC : VaultPublishAsset.BUCKET_PRIVATE;
        String targetBucket = resolvePublishBucket(visibilityBucket);
        String storageKey = buildPublishObjectKey(ownerType, ownerId, normalizedHash, relPath);
        Long configId = assetStorage.targetConfigId();
        int ttl = storageProperties.effectivePutExpireSeconds();

        Optional<VaultAssetStorage.PresignPutDescriptor> presignOpt = assetStorage.presignPutInBucket(
            configId, targetBucket, storageKey, bo.getSizeBytes(), mimeType, ttl);
        if (presignOpt.isEmpty()) {
            return VaultAssetPresignUploadVo.proxy(null);
        }
        VaultAssetStorage.PresignPutDescriptor desc = presignOpt.get();
        String uploadId = UUID.randomUUID().toString().replace("-", "");
        Date now = new Date();
        Date expiresAt = new Date(now.getTime() + desc.expiresInSeconds() * 1000L);

        VaultAssetUploadPending pending = new VaultAssetUploadPending();
        pending.setUploadId(uploadId);
        pending.setUserId(userId);
        pending.setScope(VaultAssetUploadPending.SCOPE_PUBLISH);
        pending.setOwnerType(ownerType);
        pending.setOwnerId(ownerId);
        pending.setRelPath(relPath);
        pending.setSha256(normalizedHash);
        pending.setSizeBytes(bo.getSizeBytes());
        pending.setMimeType(mimeType);
        pending.setConfigId(desc.configId() != null ? desc.configId() : configId);
        pending.setStorageKey(desc.objectKey() != null ? desc.objectKey() : storageKey);
        pending.setVisibilityBucket(visibilityBucket);
        pending.setStatus(VaultAssetUploadPending.STATUS_PENDING);
        pending.setExpiresAt(expiresAt);
        pending.setCreateTime(now);
        pendingMapper.insert(pending);

        return VaultAssetPresignUploadVo.direct(
            uploadId, desc.url(), desc.headers(), desc.expiresInSeconds(), pending.getStorageKey());
    }

    @Override
    public VaultPublicAssetVo commitPublishAsset(Long userId, VaultPublishAssetCommitBo bo) throws Exception {
        if (assetStorage == null || pendingMapper == null) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.NOT_FOUND, "当前未启用对象存储直传");
        }
        VaultAssetUploadPending pending = pendingMapper.selectById(bo.getUploadId().trim());
        if (pending == null
            || !Objects.equals(pending.getUserId(), userId)
            || !VaultAssetUploadPending.SCOPE_PUBLISH.equals(pending.getScope())) {
            throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.NOT_FOUND, "上传会话不存在或无权访问");
        }

        if (VaultAssetUploadPending.STATUS_COMMITTED.equals(pending.getStatus())) {
            VaultPublishAsset committed = publishAssetMapper.selectOne(new LambdaQueryWrapper<VaultPublishAsset>()
                .eq(VaultPublishAsset::getOwnerType, pending.getOwnerType())
                .eq(VaultPublishAsset::getOwnerId, pending.getOwnerId())
                .eq(VaultPublishAsset::getRelPath, pending.getRelPath())
                .last("LIMIT 1"));
            if (committed != null) {
                return toPublicAssetVo(pending.getOwnerType(), pending.getOwnerId(), committed);
            }
        }
        if (!VaultAssetUploadPending.STATUS_PENDING.equals(pending.getStatus())) {
            throw new VaultBusinessException(HttpStatus.CONFLICT, VaultErrorCodes.ASSET_NOT_FOUND, "上传会话已失效");
        }
        if (pending.getExpiresAt() != null && pending.getExpiresAt().before(new Date())) {
            pending.setStatus(VaultAssetUploadPending.STATUS_EXPIRED);
            pendingMapper.updateById(pending);
            throw new VaultBusinessException(410, VaultErrorCodes.NOT_FOUND, "预签名上传已过期，请重新申请");
        }

        String targetBucket = resolvePublishBucket(pending.getVisibilityBucket());
        VaultAssetStorage.StoredObjectStat stat = assetStorage.statObject(
            pending.getConfigId(), targetBucket, pending.getStorageKey());
        if (stat == null || !stat.exists()) {
            throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.ASSET_NOT_FOUND, "对象尚未上传到存储端");
        }
        if (stat.sizeBytes() >= 0 && pending.getSizeBytes() != null && stat.sizeBytes() != pending.getSizeBytes()) {
            pending.setStatus(VaultAssetUploadPending.STATUS_ABORTED);
            pendingMapper.updateById(pending);
            try {
                assetStorage.deleteFromBucket(pending.getConfigId(), targetBucket, pending.getStorageKey());
            } catch (Exception ex) {
                log.warn("清理大小不匹配的公开直传对象失败 key={}: {}", pending.getStorageKey(), ex.getMessage());
            }
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.HASH_MISMATCH, "上传对象大小与声明不符");
        }
        String clientEtag = normalizeEtag(bo.getEtag());
        String storedEtag = normalizeEtag(stat.eTag());
        if (clientEtag != null && storedEtag != null && !clientEtag.equalsIgnoreCase(storedEtag)) {
            pending.setStatus(VaultAssetUploadPending.STATUS_ABORTED);
            pendingMapper.updateById(pending);
            try {
                assetStorage.deleteFromBucket(pending.getConfigId(), targetBucket, pending.getStorageKey());
            } catch (Exception ex) {
                log.warn("清理 ETag 不匹配的公开直传对象失败 key={}: {}", pending.getStorageKey(), ex.getMessage());
            }
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.HASH_MISMATCH, "上传对象 ETag 校验失败");
        }

        // 嗅探对象前 256 字节，拦截伪装成图片/文档的高危 HTML/SVG/脚本载荷
        ByteArrayOutputStream headOut = new ByteArrayOutputStream(256);
        try {
            assetStorage.streamFromBucket(pending.getConfigId(), targetBucket, pending.getStorageKey(), 0L, 256L, headOut);
        } catch (Exception ex) {
            log.warn("读取公开直传对象头部内容失败 key={}: {}", pending.getStorageKey(), ex.getMessage());
        }
        if (looksLikeActiveMarkupOrScript(headOut.toByteArray())) {
            pending.setStatus(VaultAssetUploadPending.STATUS_ABORTED);
            pendingMapper.updateById(pending);
            try {
                assetStorage.deleteFromBucket(pending.getConfigId(), targetBucket, pending.getStorageKey());
            } catch (Exception ex) {
                log.warn("清理高危脚本公开直传对象失败 key={}: {}", pending.getStorageKey(), ex.getMessage());
            }
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.ASSET_MIME_NOT_ALLOWED,
                "检测到高危 HTML/SVG/脚本内容，已拒绝上传");
        }

        if (transactionTemplate != null) {
            return transactionTemplate.execute(status -> commitPublishAssetRecord(pending));
        }
        return commitPublishAssetRecord(pending);
    }

    private VaultPublicAssetVo commitPublishAssetRecord(VaultAssetUploadPending pending) {
        int claimed = pendingMapper.update(null, new LambdaUpdateWrapper<VaultAssetUploadPending>()
            .eq(VaultAssetUploadPending::getUploadId, pending.getUploadId())
            .eq(VaultAssetUploadPending::getStatus, VaultAssetUploadPending.STATUS_PENDING)
            .set(VaultAssetUploadPending::getStatus, VaultAssetUploadPending.STATUS_COMMITTED));
        if (claimed == 0) {
            VaultPublishAsset committed = publishAssetMapper.selectOne(new LambdaQueryWrapper<VaultPublishAsset>()
                .eq(VaultPublishAsset::getOwnerType, pending.getOwnerType())
                .eq(VaultPublishAsset::getOwnerId, pending.getOwnerId())
                .eq(VaultPublishAsset::getRelPath, pending.getRelPath())
                .last("LIMIT 1"));
            if (committed != null) {
                return toPublicAssetVo(pending.getOwnerType(), pending.getOwnerId(), committed);
            }
            throw new VaultBusinessException(HttpStatus.CONFLICT, VaultErrorCodes.ASSET_NOT_FOUND, "上传会话已处理或失效");
        }
        pending.setStatus(VaultAssetUploadPending.STATUS_COMMITTED);

        VaultPublishAsset existing = publishAssetMapper.selectOne(new LambdaQueryWrapper<VaultPublishAsset>()
            .eq(VaultPublishAsset::getOwnerType, pending.getOwnerType())
            .eq(VaultPublishAsset::getOwnerId, pending.getOwnerId())
            .eq(VaultPublishAsset::getRelPath, pending.getRelPath())
            .last("LIMIT 1"));
        if (existing != null && existing.getId() != null) {
            publishAssetMapper.deleteById(existing.getId());
            if (!Objects.equals(existing.getStorageKey(), pending.getStorageKey())) {
                deleteBackingOssIfUnreferenced(existing);
            }
        }

        String cdnUrl = VaultPublishAsset.BUCKET_PUBLIC.equals(pending.getVisibilityBucket())
            ? storageProperties.buildPublicCdnUrl(pending.getStorageKey())
            : null;

        VaultPublishAsset asset = new VaultPublishAsset();
        asset.setOwnerType(pending.getOwnerType());
        asset.setOwnerId(pending.getOwnerId());
        asset.setRelPath(pending.getRelPath());
        asset.setContentHash(pending.getSha256());
        asset.setMimeType(pending.getMimeType());
        asset.setSizeBytes(pending.getSizeBytes());
        asset.setStorageBackend(VaultPublishAsset.BACKEND_OSS);
        asset.setConfigId(pending.getConfigId());
        asset.setStorageKey(pending.getStorageKey());
        asset.setVisibilityBucket(pending.getVisibilityBucket());
        asset.setCdnUrl(cdnUrl);
        asset.setContent(null);
        asset.setCreateTime(new Date());
        publishAssetMapper.insert(asset);

        return toPublicAssetVo(pending.getOwnerType(), pending.getOwnerId(), asset);
    }

    @Override
    public Optional<PublicAssetRedirect> resolvePublicAssetRedirect(VaultPublishAsset asset) {
        if (asset == null
            || !VaultPublishAsset.BACKEND_OSS.equals(asset.getStorageBackend())
            || asset.getStorageKey() == null || asset.getStorageKey().isBlank()) {
            return Optional.empty();
        }
        if (VaultPublishAsset.BUCKET_PUBLIC.equals(asset.getVisibilityBucket())
            && asset.getCdnUrl() != null && !asset.getCdnUrl().isBlank()) {
            return Optional.of(new PublicAssetRedirect(asset.getCdnUrl(), true));
        }
        if (assetStorage == null) {
            return Optional.empty();
        }
        try {
            String bucket = resolvePublishBucket(asset.getVisibilityBucket());
            int ttl = storageProperties.effectiveGetExpireSeconds();
            Optional<String> signed = assetStorage.presignGetInBucket(
                asset.getConfigId(), bucket, asset.getStorageKey(), ttl);
            return signed
                .filter(VaultPublishServiceImpl::isBrowserReachableHttpsUrl)
                .map(url -> new PublicAssetRedirect(url, false));
        } catch (Exception ex) {
            log.warn("生成公开附件预签名跳转 URL 失败 assetId={}, key={}: {}",
                asset.getId(), asset.getStorageKey(), ex.getMessage());
            return Optional.empty();
        }
    }

    /**
     * 仅当预签名 URL 为公网浏览器可直接访问的 HTTPS 地址时才返回 302 跳转；
     * 若对象存储配置为内网 IP（如 192.168.x.x）、容器内部主机名或纯 HTTP，
     * 浏览器会因不可达或 HTTPS Mixed Content 拦截图片，此时回退由后端流式代理输出。
     */
    static boolean isBrowserReachableHttpsUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.isBlank()) {
            return false;
        }
        java.net.URI uri;
        try {
            uri = java.net.URI.create(rawUrl.trim());
        } catch (IllegalArgumentException ex) {
            return false;
        }
        if (!"https".equalsIgnoreCase(uri.getScheme())) {
            return false;
        }
        String host = uri.getHost();
        if (host == null || host.isBlank()) {
            return false;
        }
        String lower = host.toLowerCase(Locale.ROOT);
        if (lower.startsWith("[") && lower.endsWith("]")) {
            lower = lower.substring(1, lower.length() - 1);
        }
        if ("localhost".equals(lower) || lower.endsWith(".local") || lower.endsWith(".internal")) {
            return false;
        }
        if (isPrivateOrLocalIpLiteral(lower)) {
            return false;
        }
        // 单段主机名（如 Docker 内部服务名 minio）无法被公网浏览器解析
        return lower.indexOf('.') > 0;
    }

    private static boolean isPrivateOrLocalIpLiteral(String host) {
        // IPv4 字面量检查（避免触发 DNS 解析）
        if (host.matches("^\\d{1,3}(?:\\.\\d{1,3}){3}$")) {
            String[] parts = host.split("\\.");
            int a = Integer.parseInt(parts[0]);
            int b = Integer.parseInt(parts[1]);
            int c = Integer.parseInt(parts[2]);
            int d = Integer.parseInt(parts[3]);
            if (a > 255 || b > 255 || c > 255 || d > 255) {
                return true;
            }
            if (a == 0 || a == 10 || a == 127) {
                return true;
            }
            if (a == 169 && b == 254) {
                return true;
            }
            if (a == 172 && b >= 16 && b <= 31) {
                return true;
            }
            if (a == 192 && b == 168) {
                return true;
            }
            if (a == 100 && b >= 64 && b <= 127) {
                return true;
            }
            return false;
        }
        // IPv6 字面量检查
        if (host.indexOf(':') >= 0) {
            if ("::1".equals(host) || "::".equals(host)
                || host.startsWith("fe80:") || host.startsWith("fc") || host.startsWith("fd")) {
                return true;
            }
            try {
                java.net.InetAddress addr = java.net.InetAddress.getByName(host);
                return addr.isAnyLocalAddress()
                    || addr.isLoopbackAddress()
                    || addr.isLinkLocalAddress()
                    || addr.isSiteLocalAddress();
            } catch (Exception ex) {
                return true;
            }
        }
        return false;
    }

    @Override
    public PublishAssetMigrationResult migrateDbAssetsToOss(int batchSize) {
        if (assetStorage == null || !assetStorage.supportsDirectUpload()) {
            return new PublishAssetMigrationResult(0, 0, 0);
        }
        int limit = Math.max(1, Math.min(200, batchSize <= 0 ? 50 : batchSize));
        List<VaultPublishAsset> rows = publishAssetMapper.selectList(new LambdaQueryWrapper<VaultPublishAsset>()
            .and(w -> w.eq(VaultPublishAsset::getStorageBackend, VaultPublishAsset.BACKEND_DB)
                .or().isNull(VaultPublishAsset::getStorageBackend))
            .last("LIMIT " + limit));
        if (rows == null || rows.isEmpty()) {
            return new PublishAssetMigrationResult(0, 0, 0);
        }
        int scanned = rows.size();
        int migrated = 0;
        int failed = 0;
        Long configId = assetStorage.targetConfigId();
        for (VaultPublishAsset row : rows) {
            try {
                byte[] content = publishAssetMapper.selectContentById(row.getId());
                if (content == null) {
                    failed++;
                    continue;
                }
                boolean publicEligible = isOwnerPublicEligible(row.getOwnerType(), row.getOwnerId());
                String visibilityBucket = publicEligible ? VaultPublishAsset.BUCKET_PUBLIC : VaultPublishAsset.BUCKET_PRIVATE;
                String targetBucket = resolvePublishBucket(visibilityBucket);
                String storageKey = buildPublishObjectKey(row.getOwnerType(), row.getOwnerId(), row.getContentHash(), row.getRelPath());
                String mimeType = trimToNull(row.getMimeType()) == null ? "application/octet-stream" : row.getMimeType().trim();
                assetStorage.putBytesInBucket(configId, targetBucket, storageKey, content, mimeType);

                String cdnUrl = VaultPublishAsset.BUCKET_PUBLIC.equals(visibilityBucket)
                    ? storageProperties.buildPublicCdnUrl(storageKey)
                    : null;
                publishAssetMapper.update(null, new LambdaUpdateWrapper<VaultPublishAsset>()
                    .eq(VaultPublishAsset::getId, row.getId())
                    .set(VaultPublishAsset::getStorageBackend, VaultPublishAsset.BACKEND_OSS)
                    .set(VaultPublishAsset::getConfigId, configId)
                    .set(VaultPublishAsset::getStorageKey, storageKey)
                    .set(VaultPublishAsset::getVisibilityBucket, visibilityBucket)
                    .set(VaultPublishAsset::getCdnUrl, cdnUrl)
                    .set(VaultPublishAsset::getContent, null));
                migrated++;
            } catch (Exception ex) {
                failed++;
                log.warn("迁移公开附件到 OSS 失败 assetId={}: {}", row.getId(), ex.getMessage());
            }
        }
        return new PublishAssetMigrationResult(scanned, migrated, failed);
    }

    private int deleteOwnerAssetsAndBackingObjects(String ownerType, Long ownerId) {
        List<VaultPublishAsset> existing = publishAssetMapper.selectList(new LambdaQueryWrapper<VaultPublishAsset>()
            .eq(VaultPublishAsset::getOwnerType, ownerType)
            .eq(VaultPublishAsset::getOwnerId, ownerId));
        int deleted = publishAssetMapper.delete(new LambdaQueryWrapper<VaultPublishAsset>()
            .eq(VaultPublishAsset::getOwnerType, ownerType)
            .eq(VaultPublishAsset::getOwnerId, ownerId));
        if (existing != null) {
            for (VaultPublishAsset asset : existing) {
                deleteBackingOssIfUnreferenced(asset);
            }
        }
        return deleted;
    }

    private static String normalizeEtag(String raw) {
        if (raw == null) {
            return null;
        }
        String trimmed = raw.trim();
        if (trimmed.startsWith("W/")) {
            trimmed = trimmed.substring(2).trim();
        }
        if (trimmed.length() >= 2 && trimmed.startsWith("\"") && trimmed.endsWith("\"")) {
            trimmed = trimmed.substring(1, trimmed.length() - 1).trim();
        }
        return trimmed.isEmpty() ? null : trimmed;
    }

    private void deleteBackingOssIfUnreferenced(VaultPublishAsset asset) {
        if (asset == null
            || assetStorage == null
            || !VaultPublishAsset.BACKEND_OSS.equals(asset.getStorageBackend())
            || asset.getStorageKey() == null || asset.getStorageKey().isBlank()) {
            return;
        }
        Long remaining = publishAssetMapper.selectCount(new LambdaQueryWrapper<VaultPublishAsset>()
            .eq(VaultPublishAsset::getStorageBackend, VaultPublishAsset.BACKEND_OSS)
            .eq(VaultPublishAsset::getStorageKey, asset.getStorageKey()));
        if (remaining != null && remaining > 0L) {
            return;
        }
        final Long configId = asset.getConfigId();
        final String bucket = resolvePublishBucket(asset.getVisibilityBucket());
        final String storageKey = asset.getStorageKey();
        if (TransactionSynchronizationManager.isActualTransactionActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    deleteBackingOssObject(configId, bucket, storageKey);
                }
            });
        } else {
            deleteBackingOssObject(configId, bucket, storageKey);
        }
    }

    private void deleteBackingOssObject(Long configId, String bucket, String storageKey) {
        try {
            assetStorage.deleteFromBucket(configId, bucket, storageKey);
        } catch (Exception ex) {
            log.warn("删除公开附件 OSS 对象失败 key={}: {}", storageKey, ex.getMessage());
        }
    }

    private void syncShareAssetVisibilityAfterUpdate(VaultShareNote share) {
        if (share == null || share.getId() == null) {
            return;
        }
        boolean publicEligible = share.getPasswordHash() == null && share.getExpiresAt() == null;
        syncOwnerOssAssetVisibility(OWNER_SHARE, share.getId(), publicEligible);
    }

    private void syncSiteAssetVisibilityAfterUpdate(VaultPublishSite site) {
        if (site == null || site.getId() == null) {
            return;
        }
        boolean publicEligible = "public".equals(site.getVisibility()) && site.getPasswordHash() == null;
        syncOwnerOssAssetVisibility(OWNER_SITE, site.getId(), publicEligible);
    }

    private void syncOwnerOssAssetVisibility(String ownerType, Long ownerId, boolean publicEligible) {
        List<VaultPublishAsset> ossAssets = publishAssetMapper.selectList(new LambdaQueryWrapper<VaultPublishAsset>()
            .eq(VaultPublishAsset::getOwnerType, ownerType)
            .eq(VaultPublishAsset::getOwnerId, ownerId)
            .eq(VaultPublishAsset::getStorageBackend, VaultPublishAsset.BACKEND_OSS));
        if (ossAssets == null || ossAssets.isEmpty()) {
            return;
        }
        String publicBucket = trimToNull(storageProperties.getPublishPublicBucket());
        String privateBucket = trimToNull(storageProperties.getPublishPrivateBucket());
        boolean sameBucket = Objects.equals(publicBucket, privateBucket);
        for (VaultPublishAsset asset : ossAssets) {
            if (!publicEligible) {
                boolean wasPublic = VaultPublishAsset.BUCKET_PUBLIC.equals(asset.getVisibilityBucket());
                if (wasPublic || (asset.getCdnUrl() != null && !asset.getCdnUrl().isBlank())) {
                    boolean needsBucketMove = !sameBucket
                        && wasPublic
                        && assetStorage != null
                        && asset.getStorageKey() != null
                        && !asset.getStorageKey().isBlank();
                    if (needsBucketMove) {
                        migrateOssObjectBetweenBuckets(
                            asset.getConfigId(), publicBucket, privateBucket, asset.getStorageKey(), asset.getMimeType());
                    }
                    publishAssetMapper.update(null, new LambdaUpdateWrapper<VaultPublishAsset>()
                        .eq(VaultPublishAsset::getId, asset.getId())
                        .set(VaultPublishAsset::getVisibilityBucket, VaultPublishAsset.BUCKET_PRIVATE)
                        .set(VaultPublishAsset::getCdnUrl, null));
                    if (needsBucketMove) {
                        scheduleDeleteBucketIfUnreferenced(
                            asset.getConfigId(), publicBucket, VaultPublishAsset.BUCKET_PUBLIC, asset.getStorageKey());
                    }
                }
            } else {
                boolean wasPrivate = !VaultPublishAsset.BUCKET_PUBLIC.equals(asset.getVisibilityBucket());
                boolean needsBucketMove = !sameBucket
                    && wasPrivate
                    && assetStorage != null
                    && asset.getStorageKey() != null
                    && !asset.getStorageKey().isBlank();
                if (needsBucketMove) {
                    migrateOssObjectBetweenBuckets(
                        asset.getConfigId(), privateBucket, publicBucket, asset.getStorageKey(), asset.getMimeType());
                }
                String newCdnUrl = storageProperties.hasPublishCdn()
                    ? storageProperties.buildPublicCdnUrl(asset.getStorageKey())
                    : null;
                if (needsBucketMove
                    || (sameBucket && storageProperties.hasPublishCdn()
                        && (wasPrivate || !Objects.equals(asset.getCdnUrl(), newCdnUrl)))) {
                    publishAssetMapper.update(null, new LambdaUpdateWrapper<VaultPublishAsset>()
                        .eq(VaultPublishAsset::getId, asset.getId())
                        .set(VaultPublishAsset::getVisibilityBucket, VaultPublishAsset.BUCKET_PUBLIC)
                        .set(VaultPublishAsset::getCdnUrl, newCdnUrl));
                }
                if (needsBucketMove) {
                    scheduleDeleteBucketIfUnreferenced(
                        asset.getConfigId(), privateBucket, VaultPublishAsset.BUCKET_PRIVATE, asset.getStorageKey());
                }
            }
        }
    }

    private void migrateOssObjectBetweenBuckets(Long configId, String sourceBucket, String targetBucket,
                                                String storageKey, String mimeType) {
        try {
            assetStorage.copyBetweenBuckets(configId, sourceBucket, targetBucket, storageKey, mimeType);
        } catch (Exception ex) {
            try {
                VaultAssetStorage.StoredObjectStat targetStat = assetStorage.statObject(configId, targetBucket, storageKey);
                if (targetStat != null && targetStat.exists()) {
                    return;
                }
            } catch (Exception ignored) {
                // fall through to throw original migration error
            }
            throw new VaultBusinessException(HttpStatus.ERROR, VaultErrorCodes.ASSET_STORAGE_UNAVAILABLE,
                "公开附件跨存储桶迁移失败，请稍后重试: " + ex.getMessage());
        }
    }

    private void scheduleDeleteBucketIfUnreferenced(Long configId, String physicalBucket,
                                                    String visibilityBucket, String storageKey) {
        Long remaining = publishAssetMapper.selectCount(new LambdaQueryWrapper<VaultPublishAsset>()
            .eq(VaultPublishAsset::getStorageBackend, VaultPublishAsset.BACKEND_OSS)
            .eq(VaultPublishAsset::getVisibilityBucket, visibilityBucket)
            .eq(VaultPublishAsset::getStorageKey, storageKey));
        if (remaining != null && remaining > 0L) {
            return;
        }
        if (TransactionSynchronizationManager.isActualTransactionActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    deleteBackingOssObject(configId, physicalBucket, storageKey);
                }
            });
        } else {
            deleteBackingOssObject(configId, physicalBucket, storageKey);
        }
    }

    private boolean isOwnerPublicEligible(String ownerType, Long ownerId) {
        if (OWNER_SHARE.equals(ownerType)) {
            VaultShareNote share = shareNoteMapper.selectById(ownerId);
            return share != null && share.getPasswordHash() == null && share.getExpiresAt() == null;
        }
        if (OWNER_SITE.equals(ownerType)) {
            VaultPublishSite site = publishSiteMapper.selectById(ownerId);
            return site != null && "public".equals(site.getVisibility()) && site.getPasswordHash() == null;
        }
        return false;
    }

    private String resolvePublishBucket(String visibilityBucket) {
        if (VaultPublishAsset.BUCKET_PUBLIC.equals(visibilityBucket)) {
            return trimToNull(storageProperties.getPublishPublicBucket());
        }
        return trimToNull(storageProperties.getPublishPrivateBucket());
    }

    private static String buildPublishObjectKey(String ownerType, Long ownerId, String contentHash, String relPath) {
        String hex = stripSha256Prefix(contentHash);
        String two = hex.length() >= 2 ? hex.substring(0, 2) : "00";
        String ext = extractSafeExtension(relPath);
        return "publish/" + ownerType + "/" + ownerId + "/" + two + "/" + hex + ext;
    }

    private static String extractSafeExtension(String relPath) {
        if (relPath == null || relPath.isBlank()) {
            return "";
        }
        int slash = relPath.lastIndexOf('/');
        String fileName = slash >= 0 ? relPath.substring(slash + 1) : relPath;
        int dot = fileName.lastIndexOf('.');
        if (dot <= 0 || dot >= fileName.length() - 1) {
            return "";
        }
        String ext = fileName.substring(dot + 1).toLowerCase(Locale.ROOT);
        if (ext.length() > 12 || !ext.matches("^[a-z0-9]+$")) {
            return "";
        }
        return "." + ext;
    }

    private static Long parseRequiredOwnerId(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, "ownerId 不能为空");
        }
        try {
            return Long.parseLong(raw.trim());
        } catch (NumberFormatException ex) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, "ownerId 格式无效");
        }
    }

    private static String normalizeSha256Prefixed(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.HASH_MISMATCH, "contentHash 不能为空");
        }
        String trimmed = raw.trim().toLowerCase(Locale.ROOT);
        String hex = trimmed.startsWith("sha256:") ? trimmed.substring(7) : trimmed;
        if (hex.length() != 64 || !hex.matches("^[0-9a-f]{64}$")) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.HASH_MISMATCH, "contentHash 必须为 64 位 SHA-256 十六进制");
        }
        return "sha256:" + hex;
    }

    private static String stripSha256Prefix(String raw) {
        if (raw == null) return "00";
        String trimmed = raw.trim().toLowerCase(Locale.ROOT);
        return trimmed.startsWith("sha256:") ? trimmed.substring(7) : trimmed;
    }

    private VaultShareVo toShareVo(VaultShareNote share) {
        VaultShareVo vo = new VaultShareVo();
        vo.setShareId(String.valueOf(share.getId()));
        vo.setVaultId(share.getVaultId() == null ? null : String.valueOf(share.getVaultId()));
        vo.setLocalVaultKey(share.getLocalVaultKey());
        vo.setVaultName(share.getVaultName());
        vo.setSourcePath(share.getSourcePath());
        vo.setTitle(share.getTitle());
        vo.setShareToken(share.getShareToken());
        vo.setShareUrl("/s/" + share.getShareToken());
        vo.setContentHash(share.getContentHash());
        vo.setSizeBytes(share.getSizeBytes());
        vo.setHasPassword(share.getPasswordHash() != null);
        vo.setExpiresAt(share.getExpiresAt());
        vo.setExpired(share.getExpiresAt() != null && share.getExpiresAt().before(new Date()));
        vo.setViewCount(share.getViewCount());
        vo.setLastSyncedAt(share.getLastSyncedAt());
        vo.setCreateTime(share.getCreateTime());
        vo.setReviewStatus(effectiveReviewStatus(share.getReviewStatus()));
        vo.setReviewRemark(share.getReviewRemark());
        vo.setReviewedAt(share.getReviewedAt());
        return vo;
    }

    private VaultPublishSiteVo toSiteVo(VaultPublishSite site, List<VaultPublishPageMetaVo> pages) {
        VaultPublishSiteVo vo = new VaultPublishSiteVo();
        vo.setSiteId(String.valueOf(site.getId()));
        vo.setVaultId(site.getVaultId() == null ? null : String.valueOf(site.getVaultId()));
        vo.setLocalVaultKey(site.getLocalVaultKey());
        vo.setSlug(site.getSlug());
        vo.setTitle(site.getTitle());
        vo.setDescription(site.getDescription());
        vo.setVisibility(site.getVisibility());
        vo.setAccessKey(site.getAccessKey());
        vo.setHasPassword(site.getPasswordHash() != null);
        vo.setHomePath(site.getHomePath());
        vo.setPublishedCount(site.getPublishedCount());
        vo.setTotalBytes(site.getTotalBytes());
        vo.setLastPublishAt(site.getLastPublishAt());
        vo.setPublicUrl(buildPublicSiteUrl(site));
        vo.setCustomDomain(site.getCustomDomain());
        vo.setDomainVerifyToken(site.getDomainVerifyToken());
        vo.setDomainVerified(Boolean.TRUE.equals(site.getDomainVerified()));
        vo.setDomainVerifiedAt(site.getDomainVerifiedAt());
        vo.setReviewStatus(effectiveReviewStatus(site.getReviewStatus()));
        vo.setReviewRemark(site.getReviewRemark());
        vo.setReviewedAt(site.getReviewedAt());
        vo.setPages(pages);
        return vo;
    }

    private record ReleasePageSnapshot(String relPath, String permalink, String title, String content, Integer sortOrder) {
    }

    private static String buildPublishSummary(VaultSitePublishBatchBo bo, int removedCount, int totalCount) {
        int upserts = bo.getUpsertPages() == null ? 0 : bo.getUpsertPages().size();
        if (upserts == 0 && removedCount == 0) {
            return "全量同步（" + totalCount + " 篇）";
        }
        List<String> parts = new ArrayList<>();
        if (upserts > 0) parts.add("更新 " + upserts + " 篇");
        if (removedCount > 0) parts.add("下线 " + removedCount + " 篇");
        return String.join(" · ", parts);
    }

    private void recordReleaseSnapshot(VaultPublishSite site, String summary, Date now) {
        List<VaultPublishPage> pagesWithContent = publishPageMapper.selectPagesWithContentBySiteId(site.getId());
        List<ReleasePageSnapshot> snapshots;
        if (pagesWithContent != null && !pagesWithContent.isEmpty()) {
            snapshots = new ArrayList<>(pagesWithContent.size());
            for (VaultPublishPage page : pagesWithContent) {
                snapshots.add(new ReleasePageSnapshot(
                    page.getRelPath(),
                    page.getPermalink(),
                    page.getTitle(),
                    page.getContent() == null ? "" : page.getContent(),
                    page.getSortOrder()
                ));
            }
        } else {
            List<VaultPublishPage> pages = publishPageMapper.selectList(new LambdaQueryWrapper<VaultPublishPage>()
                .eq(VaultPublishPage::getSiteId, site.getId())
                .orderByAsc(VaultPublishPage::getSortOrder)
                .orderByAsc(VaultPublishPage::getRelPath));
            snapshots = new ArrayList<>(pages.size());
            for (VaultPublishPage page : pages) {
                String body = publishPageMapper.selectContentById(page.getId());
                snapshots.add(new ReleasePageSnapshot(
                    page.getRelPath(),
                    page.getPermalink(),
                    page.getTitle(),
                    body == null ? "" : body,
                    page.getSortOrder()
                ));
            }
        }

        String json;
        try {
            json = jsonMapper.writeValueAsString(snapshots);
        } catch (Exception ex) {
            throw new IllegalStateException("序列化发布快照失败", ex);
        }

        VaultPublishRelease latest = publishReleaseMapper.selectOne(new LambdaQueryWrapper<VaultPublishRelease>()
            .eq(VaultPublishRelease::getSiteId, site.getId())
            .orderByDesc(VaultPublishRelease::getVersionNo)
            .last("LIMIT 1"));
        int nextVersion = latest == null || latest.getVersionNo() == null ? 1 : latest.getVersionNo() + 1;

        VaultPublishRelease release = new VaultPublishRelease();
        release.setSiteId(site.getId());
        release.setVersionNo(nextVersion);
        release.setSummary(summary);
        release.setPublishedCount(site.getPublishedCount());
        release.setTotalBytes(site.getTotalBytes());
        release.setSnapshotJson(json);
        release.setCreateTime(now);
        publishReleaseMapper.insert(release);

        List<VaultPublishRelease> allReleases = publishReleaseMapper.selectList(new LambdaQueryWrapper<VaultPublishRelease>()
            .eq(VaultPublishRelease::getSiteId, site.getId())
            .orderByDesc(VaultPublishRelease::getVersionNo));
        if (allReleases.size() > MAX_RELEASES_PER_SITE) {
            for (int i = MAX_RELEASES_PER_SITE; i < allReleases.size(); i++) {
                publishReleaseMapper.deleteById(allReleases.get(i).getId());
            }
        }
    }

    private List<ReleasePageSnapshot> deserializeSnapshot(String snapshotJson) {
        if (snapshotJson == null || snapshotJson.isBlank()) return List.of();
        try {
            return jsonMapper.readValue(snapshotJson, new TypeReference<List<ReleasePageSnapshot>>() {
            });
        } catch (Exception ex) {
            throw new VaultBusinessException(HttpStatus.ERROR, VaultErrorCodes.NOT_FOUND, "历史版本快照损坏，无法回滚");
        }
    }

    private void recordDailyView(String ownerType, Long ownerId) {
        try {
            String today = LocalDate.now(ZoneOffset.UTC).toString();
            Date now = new Date();
            int updated = publishDailyStatMapper.update(null, new LambdaUpdateWrapper<VaultPublishDailyStat>()
                .eq(VaultPublishDailyStat::getOwnerType, ownerType)
                .eq(VaultPublishDailyStat::getOwnerId, ownerId)
                .eq(VaultPublishDailyStat::getStatDate, today)
                .setSql("view_count = COALESCE(view_count, 0) + 1")
                .set(VaultPublishDailyStat::getUpdateTime, now));
            if (updated > 0) {
                return;
            }
            VaultPublishDailyStat stat = new VaultPublishDailyStat();
            stat.setOwnerType(ownerType);
            stat.setOwnerId(ownerId);
            stat.setStatDate(today);
            stat.setViewCount(1L);
            stat.setUpdateTime(now);
            try {
                publishDailyStatMapper.insert(stat);
            } catch (DataIntegrityViolationException race) {
                publishDailyStatMapper.update(null, new LambdaUpdateWrapper<VaultPublishDailyStat>()
                    .eq(VaultPublishDailyStat::getOwnerType, ownerType)
                    .eq(VaultPublishDailyStat::getOwnerId, ownerId)
                    .eq(VaultPublishDailyStat::getStatDate, today)
                    .setSql("view_count = COALESCE(view_count, 0) + 1")
                    .set(VaultPublishDailyStat::getUpdateTime, now));
            }
        } catch (Exception ignored) {
            // 统计写入失败不影响正常公开阅读
        }
    }

    private VaultPublishStatsVo buildStatsVo(String ownerType, Long ownerId, int rawDays) {
        int days = Math.max(1, Math.min(90, rawDays <= 0 ? 14 : rawDays));
        LocalDate end = LocalDate.now(ZoneOffset.UTC);
        LocalDate start = end.minusDays(days - 1L);
        String startStr = start.toString();

        List<VaultPublishDailyStat> allRows = publishDailyStatMapper.selectList(new LambdaQueryWrapper<VaultPublishDailyStat>()
            .eq(VaultPublishDailyStat::getOwnerType, ownerType)
            .eq(VaultPublishDailyStat::getOwnerId, ownerId)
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
            String d = start.plusDays(i).toString();
            long v = byDate.getOrDefault(d, 0L);
            daily.add(new VaultPublishStatsVo.DailyPoint(d, v));
            if (todayStr.equals(d)) todayViews = v;
            if (d.compareTo(last7Start) >= 0) last7Views += v;
        }

        VaultPublishStatsVo vo = new VaultPublishStatsVo();
        vo.setTotalViews(totalViews);
        vo.setTodayViews(todayViews);
        vo.setLast7DaysViews(last7Views);
        vo.setDaily(daily);
        return vo;
    }

    private static String randomBase62(int len) {
        StringBuilder sb = new StringBuilder(len);
        for (int i = 0; i < len; i++) {
            sb.append(BASE62[RANDOM.nextInt(BASE62.length)]);
        }
        return sb.toString();
    }

    private String generateUniqueShareToken() {
        for (int attempt = 0; attempt < 5; attempt++) {
            StringBuilder sb = new StringBuilder(16);
            for (int i = 0; i < 16; i++) {
                sb.append(BASE62[RANDOM.nextInt(BASE62.length)]);
            }
            String token = sb.toString();
            Long count = shareNoteMapper.selectCount(new LambdaQueryWrapper<VaultShareNote>()
                .eq(VaultShareNote::getShareToken, token));
            if (count == null || count == 0L) {
                return token;
            }
        }
        throw new VaultBusinessException(HttpStatus.ERROR, VaultErrorCodes.NOT_FOUND, "生成分享链接失败，请重试");
    }

    private static String resolvePasswordHash(String existingHash, String action, String rawPassword) {
        String normalizedAction = action == null ? "keep" : action.trim().toLowerCase(Locale.ROOT);
        if ("clear".equals(normalizedAction)) {
            return null;
        }
        if ("set".equals(normalizedAction)) {
            if (rawPassword == null || rawPassword.isBlank()) {
                throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, "访问密码不能为空");
            }
            return BCrypt.hashpw(rawPassword.trim());
        }
        return existingHash;
    }

    private static Date resolveExpiresAt(String expiresIn, Date base) {
        if (expiresIn == null || expiresIn.isBlank() || "never".equalsIgnoreCase(expiresIn.trim())) {
            return null;
        }
        String val = expiresIn.trim().toLowerCase(Locale.ROOT);
        long days = switch (val) {
            case "7d" -> 7L;
            case "30d" -> 30L;
            default -> throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, "不支持的有效期选项");
        };
        return new Date(base.getTime() + days * 24L * 60L * 60L * 1000L);
    }

    private static String normalizeAndValidateSlug(String rawSlug) {
        String slug = rawSlug == null ? "" : rawSlug.trim().toLowerCase(Locale.ROOT);
        if (!SLUG_PATTERN.matcher(slug).matches() || RESERVED_SLUGS.contains(slug)) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.SLUG_INVALID,
                "站点路径需为 3~64 位小写字母、数字或连字符，且不能使用保留词");
        }
        return slug;
    }

    private static String normalizeVisibility(String raw) {
        if (raw == null || raw.isBlank()) return "private";
        String val = raw.trim().toLowerCase(Locale.ROOT);
        if (!ALLOWED_VISIBILITIES.contains(val)) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, "可见性参数无效");
        }
        return val;
    }

    private static String normalizeVaultKey(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, "localVaultKey 不能为空");
        }
        return raw.trim();
    }

    private static String normalizeRelPath(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, "文件路径不能为空");
        }
        String normalized = raw.trim().replace('\\', '/').replaceAll("^/+", "");
        if (normalized.isEmpty() || normalized.contains("..")) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, "文件路径不合法");
        }
        return normalized;
    }

    private static Long parseOptionalId(String raw) {
        if (raw == null || raw.isBlank()) return null;
        try {
            return Long.parseLong(raw.trim());
        } catch (NumberFormatException ex) {
            throw new VaultBusinessException(HttpStatus.BAD_REQUEST, VaultErrorCodes.PATH_INVALID, "vaultId 格式无效");
        }
    }

    private static String trimToNull(String raw) {
        if (raw == null) return null;
        String trimmed = raw.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    private static String sha256Prefixed(byte[] bytes) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest(bytes);
            StringBuilder sb = new StringBuilder(7 + digest.length * 2);
            sb.append("sha256:");
            for (byte b : digest) {
                sb.append(Character.forDigit((b >>> 4) & 0x0f, 16));
                sb.append(Character.forDigit(b & 0x0f, 16));
            }
            return sb.toString();
        } catch (Exception ex) {
            throw new IllegalStateException("SHA-256 unavailable", ex);
        }
    }

    private String signUnlockToken(String ownerType, Long ownerId, String passwordHash) {
        long exp = System.currentTimeMillis() + UNLOCK_TTL_MS;
        String pwdSalt = passwordHash.length() >= 12 ? passwordHash.substring(passwordHash.length() - 12) : passwordHash;
        String payload = ownerType + ":" + ownerId + ":" + exp + ":" + pwdSalt;
        String sig = hmacHex(payload);
        return Base64.getUrlEncoder().withoutPadding()
            .encodeToString((ownerType + ":" + ownerId + ":" + exp + ":" + sig).getBytes(StandardCharsets.UTF_8));
    }

    private boolean verifyUnlockToken(String token, String ownerType, Long ownerId, String passwordHash) {
        if (token == null || token.isBlank() || passwordHash == null) return false;
        try {
            String decoded = new String(Base64.getUrlDecoder().decode(token.trim()), StandardCharsets.UTF_8);
            String[] parts = decoded.split(":");
            if (parts.length != 4) return false;
            if (!ownerType.equals(parts[0])) return false;
            if (!String.valueOf(ownerId).equals(parts[1])) return false;
            long exp = Long.parseLong(parts[2]);
            if (exp < System.currentTimeMillis()) return false;
            String pwdSalt = passwordHash.length() >= 12 ? passwordHash.substring(passwordHash.length() - 12) : passwordHash;
            String expectedSig = hmacHex(ownerType + ":" + ownerId + ":" + exp + ":" + pwdSalt);
            return MessageDigest.isEqual(
                expectedSig.getBytes(StandardCharsets.UTF_8),
                parts[3].getBytes(StandardCharsets.UTF_8)
            );
        } catch (Exception ex) {
            return false;
        }
    }

    private String hmacHex(String payload) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(unlockHmacSecret, "HmacSHA256"));
            byte[] raw = mac.doFinal(payload.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder(raw.length * 2);
            for (byte b : raw) {
                sb.append(Character.forDigit((b >>> 4) & 0x0f, 16));
                sb.append(Character.forDigit(b & 0x0f, 16));
            }
            return sb.toString();
        } catch (Exception ex) {
            throw new IllegalStateException("HMAC unavailable", ex);
        }
    }
}
