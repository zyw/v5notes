package xin.v5ai.vault.domain.bo;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.Data;

/**
 * Sync 附件直传完成确认请求参数。
 */
@Data
public class VaultAssetCommitBo {

    @NotBlank(message = "uploadId 不能为空")
    @Size(max = 64, message = "uploadId 长度无效")
    private String uploadId;

    @Size(max = 128, message = "etag 长度无效")
    private String etag;

    @Size(max = 256, message = "fileName 最长 256 字符")
    private String fileName;
}
