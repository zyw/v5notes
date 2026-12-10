package xin.v5ai.vault.config;

import lombok.Data;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;

/**
 * Vault 附件与公开资源对象存储直传及 CDN 分发配置（设计 docs/vault-oss-direct-cdn-design.md）。
 *
 * <p>默认 {@code directUploadEnabled = false}，保持既有代理上传与 DB 兜底行为完全向后兼容。</p>
 */
@Data
@Component
@ConfigurationProperties(prefix = "vault.storage")
public class VaultStorageProperties {

    /** 是否开启客户端对象存储预签名直传（默认关闭，灰度开启）。 */
    private boolean directUploadEnabled = false;

    /** PUT 预签名 URL 有效期（秒），默认 15 分钟。 */
    private int presignPutExpireSeconds = 900;

    /** GET 预签名 URL 有效期（秒），默认 5 分钟。 */
    private int presignGetExpireSeconds = 300;

    /** 同步附件专用私有桶名称（为空时使用 VAULT_ASSET 文件配置的默认桶）。 */
    private String syncBucket;

    /** 公开阅读非公开（unlisted / password）资源专用私有桶名称（为空时使用默认桶）。 */
    private String publishPrivateBucket;

    /** 公开阅读公开（public）资源专用公开桶名称（为空时使用默认桶）。 */
    private String publishPublicBucket;

    /** 公开阅读 public 桶绑定的 CDN 域名（例如 https://cdn.example.com），为空时回退后端路由。 */
    private String publishCdnDomain;

    /** 孤儿 pending 直传记录清理任务 Cron 表达式，默认每日 03:00。 */
    private String pendingGcCron = "0 0 3 * * ?";

    /** pending 记录过期后宽限期（秒），默认 1 小时，避免误删临界点完成上传的对象。 */
    private int pendingGcGraceSeconds = 3600;

    public int effectivePutExpireSeconds() {
        return presignPutExpireSeconds > 0 ? Math.min(presignPutExpireSeconds, 3600) : 900;
    }

    public int effectiveGetExpireSeconds() {
        return presignGetExpireSeconds > 0 ? Math.min(presignGetExpireSeconds, 3600) : 300;
    }

    public int effectivePendingGcGraceSeconds() {
        return pendingGcGraceSeconds >= 0 ? pendingGcGraceSeconds : 3600;
    }

    public String normalizedPublishCdnDomain() {
        if (publishCdnDomain == null || publishCdnDomain.isBlank()) {
            return null;
        }
        String trimmed = publishCdnDomain.trim();
        while (trimmed.endsWith("/")) {
            trimmed = trimmed.substring(0, trimmed.length() - 1);
        }
        return trimmed.isEmpty() ? null : trimmed;
    }

    public boolean hasPublishCdn() {
        return normalizedPublishCdnDomain() != null;
    }

    public String buildPublicCdnUrl(String storageKey) {
        String domain = normalizedPublishCdnDomain();
        if (domain == null || storageKey == null || storageKey.isBlank()) {
            return null;
        }
        String key = storageKey.startsWith("/") ? storageKey.substring(1) : storageKey;
        return domain + "/" + key;
    }
}
