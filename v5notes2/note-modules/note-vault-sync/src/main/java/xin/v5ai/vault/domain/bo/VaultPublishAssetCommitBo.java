package xin.v5ai.vault.domain.bo;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.Data;

/**
 * 公开资源直传完成确认请求参数。
 */
@Data
public class VaultPublishAssetCommitBo {

    @NotBlank(message = "uploadId 不能为空")
    @Size(max = 64, message = "uploadId 长度无效")
    private String uploadId;

    @Size(max = 128, message = "etag 长度无效")
    private String etag;
}
