package xin.v5ai.vault.domain.vo;

import lombok.Data;

import java.util.Map;

/**
 * 附件预签名直传响应（支持 instant 秒传 / direct 直传 / proxy 代理回退三种模式）。
 */
@Data
public class VaultAssetPresignUploadVo {

    public static final String MODE_INSTANT = "instant";
    public static final String MODE_DIRECT = "direct";
    public static final String MODE_PROXY = "proxy";

    /** instant | direct | proxy */
    private String mode;

    /** instant 模式：已存在的资产 ID（Sync 为 basics_file.id，Publish 为 vault_publish_asset.id）。 */
    private String assetId;

    /** instant 模式：已存在资产的规范化哈希。 */
    private String sha256;

    /** instant 模式：已存在资产大小。 */
    private Long sizeBytes;

    /** instant 模式（Publish）：已存在资产的 CDN URL（若有）。 */
    private String cdnUrl;

    /** direct 模式：待确认会话 ID。 */
    private String uploadId;

    /** direct 模式：HTTP 方法（固定 PUT）。 */
    private String method;

    /** direct 模式：预签名上传 URL。 */
    private String url;

    /** direct 模式：客户端必须原样透传的签名头。 */
    private Map<String, String> headers;

    /** direct 模式：预签名有效秒数。 */
    private Long expiresIn;

    /** direct 模式：目标对象键。 */
    private String storageKey;

    /** proxy 模式：建议回退的代理上传路径。 */
    private String fallbackUrl;

    public static VaultAssetPresignUploadVo instant(String assetId, String sha256, long sizeBytes) {
        VaultAssetPresignUploadVo vo = new VaultAssetPresignUploadVo();
        vo.setMode(MODE_INSTANT);
        vo.setAssetId(assetId);
        vo.setSha256(sha256);
        vo.setSizeBytes(sizeBytes);
        return vo;
    }

    public static VaultAssetPresignUploadVo direct(String uploadId, String url, Map<String, String> headers,
                                                   long expiresIn, String storageKey) {
        VaultAssetPresignUploadVo vo = new VaultAssetPresignUploadVo();
        vo.setMode(MODE_DIRECT);
        vo.setUploadId(uploadId);
        vo.setMethod("PUT");
        vo.setUrl(url);
        vo.setHeaders(headers);
        vo.setExpiresIn(expiresIn);
        vo.setStorageKey(storageKey);
        return vo;
    }

    public static VaultAssetPresignUploadVo proxy(String fallbackUrl) {
        VaultAssetPresignUploadVo vo = new VaultAssetPresignUploadVo();
        vo.setMode(MODE_PROXY);
        vo.setFallbackUrl(fallbackUrl);
        return vo;
    }
}
