package xin.v5ai.vault.service.impl;

import cn.hutool.crypto.digest.BCrypt;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import org.redisson.api.RedissonClient;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;
import xin.v5ai.common.core.constant.HttpStatus;
import xin.v5ai.vault.VaultErrorCodes;
import xin.v5ai.vault.domain.VaultPublishAsset;
import xin.v5ai.vault.domain.VaultPublishDailyStat;
import xin.v5ai.vault.domain.VaultPublishPage;
import xin.v5ai.vault.domain.VaultPublishRelease;
import xin.v5ai.vault.domain.VaultPublishSite;
import xin.v5ai.vault.domain.VaultShareNote;
import xin.v5ai.vault.domain.bo.VaultPublishAssetUploadBo;
import xin.v5ai.vault.domain.bo.VaultPublishSiteUpsertBo;
import xin.v5ai.vault.domain.bo.VaultSharePatchBo;
import xin.v5ai.vault.domain.bo.VaultShareUpsertBo;
import xin.v5ai.vault.domain.bo.VaultSitePublishBatchBo;
import xin.v5ai.vault.domain.vo.VaultDomainResolveVo;
import xin.v5ai.vault.domain.vo.VaultPublicAssetVo;
import xin.v5ai.vault.domain.vo.VaultPublicPageVo;
import xin.v5ai.vault.domain.vo.VaultPublicSearchHitVo;
import xin.v5ai.vault.domain.vo.VaultPublicShareVo;
import xin.v5ai.vault.domain.vo.VaultPublicSiteVo;
import xin.v5ai.vault.domain.vo.VaultPublicUnlockVo;
import xin.v5ai.vault.domain.vo.VaultPublishFeaturesVo;
import xin.v5ai.vault.domain.vo.VaultPublishPageMetaVo;
import xin.v5ai.vault.domain.vo.VaultPublishReleaseVo;
import xin.v5ai.vault.domain.vo.VaultPublishSiteVo;
import xin.v5ai.vault.domain.vo.VaultPublishStatsVo;
import xin.v5ai.vault.domain.vo.VaultShareVo;
import xin.v5ai.vault.domain.vo.VaultSitePublishResultVo;
import xin.v5ai.vault.exception.VaultBusinessException;
import xin.v5ai.vault.mapper.VaultAdminMapper;
import xin.v5ai.vault.mapper.VaultPublishAssetMapper;
import xin.v5ai.vault.mapper.VaultPublishDailyStatMapper;
import xin.v5ai.vault.mapper.VaultPublishPageMapper;
import xin.v5ai.vault.mapper.VaultPublishReleaseMapper;
import xin.v5ai.vault.mapper.VaultPublishSiteMapper;
import xin.v5ai.vault.mapper.VaultShareNoteMapper;
import xin.v5ai.vault.service.IVaultPublishService;
import xin.v5ai.vault.util.VaultDomainDnsVerifier;
import xin.v5ai.vault.util.VaultUnlockRateLimiter;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Comparator;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.regex.Pattern;

@Service
public class VaultPublishServiceImpl implements IVaultPublishService {

    public static final String KEY_SHARE_ENABLE = "vault.share.enable";
    public static final String KEY_SITE_PUBLISH_ENABLE = "vault.publish.site.enable";
    public static final String KEY_BLOCK_PUBLIC_WHEN_DISABLED = "vault.publish.blockPublicReadWhenDisabled";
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

    private static final int MAX_RELEASES_PER_SITE = 20;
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
    private final VaultUnlockRateLimiter unlockRateLimiter;
    private final byte[] unlockHmacSecret;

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
            configuredUnlockSecret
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
        this.shareNoteMapper = shareNoteMapper;
        this.publishSiteMapper = publishSiteMapper;
        this.publishPageMapper = publishPageMapper;
        this.publishAssetMapper = publishAssetMapper;
        this.publishReleaseMapper = publishReleaseMapper;
        this.publishDailyStatMapper = publishDailyStatMapper;
        this.adminMapper = adminMapper;
        this.jsonMapper = jsonMapper != null ? jsonMapper : JsonMapper.builder().build();
        this.dnsVerifier = dnsVerifier != null ? dnsVerifier : VaultDomainDnsVerifier.jndiDefault();
        this.unlockRateLimiter = new VaultUnlockRateLimiter(redissonClient);
        this.unlockHmacSecret = resolveUnlockSecret(configuredUnlockSecret);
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
        byte[] bytes = new byte[32];
        new SecureRandom().nextBytes(bytes);
        return bytes;
    }

    @Override
    public VaultPublishFeaturesVo getFeatures() {
        Map<String, String> cfg = readPublishConfigMap();
        VaultPublishFeaturesVo vo = new VaultPublishFeaturesVo();
        vo.setShareEnabled(parseBool(cfg.get(KEY_SHARE_ENABLE), false));
        vo.setSitePublishEnabled(parseBool(cfg.get(KEY_SITE_PUBLISH_ENABLE), false));
        return vo;
    }

    @Override
    public List<VaultShareVo> listShares(Long userId, String localVaultKey) {
        LambdaQueryWrapper<VaultShareNote> wrapper = new LambdaQueryWrapper<VaultShareNote>()
            .eq(VaultShareNote::getUserId, userId)
            .eq(VaultShareNote::getStatus, STATUS_ACTIVE);
        if (localVaultKey != null && !localVaultKey.isBlank()) {
            wrapper.eq(VaultShareNote::getLocalVaultKey, localVaultKey.trim());
        }
        wrapper.orderByDesc(VaultShareNote::getLastSyncedAt);
        List<VaultShareNote> rows = shareNoteMapper.selectList(wrapper);
        return rows.stream().map(this::toShareVo).toList();
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public VaultShareVo upsertShare(Long userId, VaultShareUpsertBo bo) {
        requireShareEnabled();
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

        if (existing == null) {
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
            entity.setViewCount(0L);
            entity.setLastSyncedAt(now);
            entity.setCreateTime(now);
            entity.setUpdateTime(now);
            shareNoteMapper.insert(entity);
            replaceOwnerAssets(OWNER_SHARE, entity.getId(), bo.getAssets());
            return toShareVo(entity);
        }

        existing.setVaultId(vaultId);
        if (vaultName != null) {
            existing.setVaultName(vaultName);
        }
        existing.setTitle(bo.getTitle().trim());
        existing.setContentHash(contentHash);
        existing.setContent(content);
        existing.setSizeBytes((long) bytes.length);
        existing.setPasswordHash(resolvePasswordHash(existing.getPasswordHash(), bo.getPasswordAction(), bo.getPassword()));
        if (bo.getExpiresIn() != null && !bo.getExpiresIn().isBlank()) {
            existing.setExpiresAt(resolveExpiresAt(bo.getExpiresIn(), now));
        }
        existing.setLastSyncedAt(now);
        existing.setUpdateTime(now);
        shareNoteMapper.updateById(existing);
        replaceOwnerAssets(OWNER_SHARE, existing.getId(), bo.getAssets());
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
        publishAssetMapper.delete(new LambdaQueryWrapper<VaultPublishAsset>()
            .eq(VaultPublishAsset::getOwnerType, OWNER_SHARE)
            .eq(VaultPublishAsset::getOwnerId, share.getId()));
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
            publishAssetMapper.delete(new LambdaQueryWrapper<VaultPublishAsset>()
                .eq(VaultPublishAsset::getOwnerType, OWNER_SHARE)
                .eq(VaultPublishAsset::getOwnerId, share.getId()));
        }
        return owned.size();
    }

    @Override
    public VaultPublishSiteVo getSiteByVault(Long userId, String localVaultKey) {
        String key = normalizeVaultKey(localVaultKey);
        VaultPublishSite site = findOwnedSiteByVaultKey(userId, key);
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
        String key = normalizeVaultKey(bo.getLocalVaultKey());
        String slug = normalizeAndValidateSlug(bo.getSlug());
        String visibility = normalizeVisibility(bo.getVisibility());
        Long vaultId = parseOptionalId(bo.getVaultId());
        String homePath = bo.getHomePath() == null || bo.getHomePath().isBlank() ? null : normalizeRelPath(bo.getHomePath());

        VaultPublishSite existing = findOwnedSiteByVaultKey(userId, key);
        VaultPublishSite slugOwner = publishSiteMapper.selectOne(new LambdaQueryWrapper<VaultPublishSite>()
            .eq(VaultPublishSite::getSlug, slug)
            .last("LIMIT 1"));
        if (slugOwner != null && (existing == null || !Objects.equals(slugOwner.getId(), existing.getId()))) {
            throw new VaultBusinessException(HttpStatus.CONFLICT, VaultErrorCodes.SLUG_CONFLICT, "该站点路径已被占用");
        }

        Date now = new Date();
        if (existing == null) {
            VaultPublishSite site = new VaultPublishSite();
            site.setUserId(userId);
            site.setVaultId(vaultId);
            site.setLocalVaultKey(key);
            site.setSlug(slug);
            site.setTitle(bo.getTitle().trim());
            site.setDescription(trimToNull(bo.getDescription()));
            site.setVisibility(visibility);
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
            return toSiteVo(site, List.of());
        }

        existing.setVaultId(vaultId);
        existing.setSlug(slug);
        existing.setTitle(bo.getTitle().trim());
        existing.setDescription(trimToNull(bo.getDescription()));
        existing.setVisibility(visibility);
        if ("unlisted".equals(visibility) && (existing.getAccessKey() == null || existing.getAccessKey().isBlank())) {
            existing.setAccessKey(randomBase62(20));
        }
        existing.setPasswordHash(resolvePasswordHash(existing.getPasswordHash(), bo.getPasswordAction(), bo.getPassword()));
        existing.setHomePath(homePath);
        existing.setUpdateTime(now);
        publishSiteMapper.updateById(existing);
        return toSiteVo(existing, listSitePageMetas(existing.getId()));
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public VaultSitePublishResultVo publishSiteBatch(Long userId, Long siteId, VaultSitePublishBatchBo bo) {
        requireSitePublishEnabled();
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

        if (bo.getUpsertPages() != null) {
            for (VaultSitePublishBatchBo.PageItem item : bo.getUpsertPages()) {
                String relPath = normalizeRelPath(item.getRelPath());
                String content = item.getContent() == null ? "" : item.getContent();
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

        if (bo.getAssets() != null) {
            replaceOwnerAssets(OWNER_SITE, site.getId(), bo.getAssets());
        }

        List<VaultPublishPageMetaVo> currentPages = listSitePageMetas(site.getId());
        long pageBytes = currentPages.stream().mapToLong(p -> p.getSizeBytes() == null ? 0L : p.getSizeBytes()).sum();
        List<VaultPublishAsset> siteAssets = publishAssetMapper.selectList(new LambdaQueryWrapper<VaultPublishAsset>()
            .eq(VaultPublishAsset::getOwnerType, OWNER_SITE)
            .eq(VaultPublishAsset::getOwnerId, site.getId()));
        long assetBytes = siteAssets.stream().mapToLong(a -> a.getSizeBytes() == null ? 0L : a.getSizeBytes()).sum();

        site.setPublishedCount(currentPages.size());
        site.setTotalBytes(pageBytes + assetBytes);
        site.setLastPublishAt(now);
        site.setUpdateTime(now);
        publishSiteMapper.updateById(site);

        String summary = buildPublishSummary(bo, removedCount, currentPages.size());
        recordReleaseSnapshot(site, summary, now);

        VaultSitePublishResultVo result = new VaultSitePublishResultVo();
        result.setSiteId(String.valueOf(site.getId()));
        result.setPublishedCount(currentPages.size());
        result.setRemovedCount(removedCount);
        result.setTotalBytes(site.getTotalBytes());
        result.setPublicUrl(buildPublicSiteUrl(site));
        result.setLastPublishAt(now);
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
        publishAssetMapper.delete(new LambdaQueryWrapper<VaultPublishAsset>()
            .eq(VaultPublishAsset::getOwnerType, OWNER_SITE)
            .eq(VaultPublishAsset::getOwnerId, site.getId()));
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
        VaultPublishSite site = requireOwnedSite(userId, siteId);
        VaultPublishRelease release = publishReleaseMapper.selectById(releaseId);
        if (release == null || !Objects.equals(release.getSiteId(), site.getId())) {
            throw new VaultBusinessException(HttpStatus.NOT_FOUND, VaultErrorCodes.NOT_FOUND, "历史发布版本不存在");
        }
        String snapshotJson = publishReleaseMapper.selectSnapshotJsonById(release.getId());
        List<ReleasePageSnapshot> snapshotPages = deserializeSnapshot(snapshotJson);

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

        site.setPublishedCount(currentPages.size());
        site.setTotalBytes(pageBytes + assetBytes);
        site.setLastPublishAt(now);
        site.setUpdateTime(now);
        publishSiteMapper.updateById(site);

        recordReleaseSnapshot(site, "回滚至 v" + release.getVersionNo(), now);

        VaultSitePublishResultVo result = new VaultSitePublishResultVo();
        result.setSiteId(String.valueOf(site.getId()));
        result.setPublishedCount(currentPages.size());
        result.setRemovedCount(0);
        result.setTotalBytes(site.getTotalBytes());
        result.setPublicUrl(buildPublicSiteUrl(site));
        result.setLastPublishAt(now);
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
        return new VaultDomainResolveVo(site.getSlug());
    }

    @Override
    public VaultPublicShareVo getPublicShare(String token, String unlockToken) {
        enforcePublicReadSwitch(KEY_SHARE_ENABLE, VaultErrorCodes.SHARE_DISABLED, "单篇分享服务暂未开放");
        VaultShareNote share = requireActivePublicShare(token);
        boolean locked = share.getPasswordHash() != null
            && !verifyUnlockToken(unlockToken, OWNER_SHARE, share.getId(), share.getPasswordHash());

        VaultPublicShareVo vo = new VaultPublicShareVo();
        vo.setTitle(share.getTitle());
        vo.setUpdatedAt(share.getLastSyncedAt());
        vo.setExpiresAt(share.getExpiresAt());
        vo.setLocked(locked);
        if (locked) {
            return vo;
        }
        shareNoteMapper.update(null, new LambdaUpdateWrapper<VaultShareNote>()
            .eq(VaultShareNote::getId, share.getId())
            .setSql("view_count = COALESCE(view_count, 0) + 1"));
        recordDailyView(OWNER_SHARE, share.getId());
        vo.setContent(share.getContent());
        vo.setAssets(listPublicAssets(OWNER_SHARE, share.getId()));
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
        enforcePublicReadSwitch(KEY_SITE_PUBLISH_ENABLE, VaultErrorCodes.SITE_PUBLISH_DISABLED, "站点发布服务暂未开放");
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
        if (asset.getContent() == null) {
            asset.setContent(publishAssetMapper.selectContentById(asset.getId()));
        }
        return asset;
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

    private Map<String, String> readPublishConfigMap() {
        List<Map<String, Object>> rows = adminMapper.selectSysConfigsByPrefix(CONFIG_PREFIX);
        Map<String, String> map = new HashMap<>();
        if (rows == null) return map;
        for (Map<String, Object> row : rows) {
            if (row == null) continue;
            Object k = row.get("configKey");
            Object v = row.get("configValue");
            if (k != null && v != null) {
                map.put(String.valueOf(k), String.valueOf(v));
            }
        }
        return map;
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

    private void replaceOwnerAssets(String ownerType, Long ownerId, List<VaultPublishAssetUploadBo> assets) {
        if (assets == null || assets.isEmpty()) {
            publishAssetMapper.delete(new LambdaQueryWrapper<VaultPublishAsset>()
                .eq(VaultPublishAsset::getOwnerType, ownerType)
                .eq(VaultPublishAsset::getOwnerId, ownerId));
            return;
        }

        List<VaultPublishAsset> existingRows = publishAssetMapper.selectList(new LambdaQueryWrapper<VaultPublishAsset>()
            .select(VaultPublishAsset::getId, VaultPublishAsset::getRelPath, VaultPublishAsset::getContentHash, VaultPublishAsset::getMimeType)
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

        Set<String> retainedPaths = new HashSet<>();
        Date now = new Date();
        for (VaultPublishAssetUploadBo item : assets) {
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
            String relPath = normalizeRelPath(item.getRelPath());
            String mimeType = trimToNull(item.getMimeType()) == null ? "application/octet-stream" : item.getMimeType().trim();
            retainedPaths.add(relPath);

            VaultPublishAsset existing = existingByPath.get(relPath);
            if (existing != null
                && actualHash.equalsIgnoreCase(existing.getContentHash())
                && Objects.equals(mimeType, existing.getMimeType())) {
                continue;
            }
            if (existing != null && existing.getId() != null) {
                publishAssetMapper.deleteById(existing.getId());
            }
            VaultPublishAsset asset = new VaultPublishAsset();
            asset.setOwnerType(ownerType);
            asset.setOwnerId(ownerId);
            asset.setRelPath(relPath);
            asset.setContentHash(actualHash);
            asset.setMimeType(mimeType);
            asset.setSizeBytes((long) decoded.length);
            asset.setContent(decoded);
            asset.setCreateTime(now);
            publishAssetMapper.insert(asset);
        }

        for (Map.Entry<String, VaultPublishAsset> entry : existingByPath.entrySet()) {
            if (!retainedPaths.contains(entry.getKey()) && entry.getValue().getId() != null) {
                publishAssetMapper.deleteById(entry.getValue().getId());
            }
        }
    }

    private List<VaultPublicAssetVo> listPublicAssets(String ownerType, Long ownerId) {
        List<VaultPublishAsset> rows = publishAssetMapper.selectList(new LambdaQueryWrapper<VaultPublishAsset>()
            .eq(VaultPublishAsset::getOwnerType, ownerType)
            .eq(VaultPublishAsset::getOwnerId, ownerId));
        return rows.stream().map(a -> {
            VaultPublicAssetVo vo = new VaultPublicAssetVo();
            vo.setRelPath(a.getRelPath());
            vo.setContentHash(a.getContentHash());
            vo.setMimeType(a.getMimeType());
            vo.setSizeBytes(a.getSizeBytes());
            vo.setUrl("/public/v1/assets/" + ownerType + "/" + ownerId + "/" + a.getContentHash());
            return vo;
        }).toList();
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
        List<VaultPublishPage> pages = publishPageMapper.selectList(new LambdaQueryWrapper<VaultPublishPage>()
            .eq(VaultPublishPage::getSiteId, site.getId())
            .orderByAsc(VaultPublishPage::getSortOrder)
            .orderByAsc(VaultPublishPage::getRelPath));
        List<ReleasePageSnapshot> snapshots = new ArrayList<>(pages.size());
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
            VaultPublishDailyStat existing = publishDailyStatMapper.selectOne(new LambdaQueryWrapper<VaultPublishDailyStat>()
                .eq(VaultPublishDailyStat::getOwnerType, ownerType)
                .eq(VaultPublishDailyStat::getOwnerId, ownerId)
                .eq(VaultPublishDailyStat::getStatDate, today)
                .last("LIMIT 1"));
            if (existing == null) {
                VaultPublishDailyStat stat = new VaultPublishDailyStat();
                stat.setOwnerType(ownerType);
                stat.setOwnerId(ownerId);
                stat.setStatDate(today);
                stat.setViewCount(1L);
                stat.setUpdateTime(new Date());
                publishDailyStatMapper.insert(stat);
            } else {
                publishDailyStatMapper.update(null, new LambdaUpdateWrapper<VaultPublishDailyStat>()
                    .eq(VaultPublishDailyStat::getId, existing.getId())
                    .setSql("view_count = COALESCE(view_count, 0) + 1"));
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
