package xin.v5ai.vault.domain.bo;

import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.Data;

/**
 * 公开资源（单篇分享 / 站点发布）申请对象存储预签名直传请求参数。
 */
@Data
public class VaultPublishAssetPresignBo {

    /** share | site */
    @NotBlank(message = "ownerType 不能为空")
    @Size(max = 16, message = "ownerType 长度无效")
    private String ownerType;

    @NotBlank(message = "ownerId 不能为空")
    @Size(max = 32, message = "ownerId 长度无效")
    private String ownerId;

    @NotBlank(message = "relPath 不能为空")
    @Size(max = 1024, message = "relPath 最长 1024 字符")
    private String relPath;

    @NotBlank(message = "contentHash 不能为空")
    @Size(max = 80, message = "contentHash 最长 80 字符")
    private String contentHash;

    @Min(value = 0, message = "sizeBytes 不能为负数")
    private long sizeBytes;

    @Size(max = 128, message = "mimeType 最长 128 字符")
    private String mimeType;
}
