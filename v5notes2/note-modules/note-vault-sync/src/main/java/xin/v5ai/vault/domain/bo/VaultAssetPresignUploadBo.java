package xin.v5ai.vault.domain.bo;

import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.Data;

/**
 * Sync 附件申请预签名直传请求参数。
 */
@Data
public class VaultAssetPresignUploadBo {

    @NotBlank(message = "sha256 不能为空")
    @Size(max = 80, message = "sha256 长度无效")
    private String sha256;

    @Min(value = 0, message = "sizeBytes 不能为负数")
    private long sizeBytes;

    @Size(max = 128, message = "mimeType 最长 128 字符")
    private String mimeType;

    @Size(max = 256, message = "fileName 最长 256 字符")
    private String fileName;
}
