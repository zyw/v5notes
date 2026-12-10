package xin.v5ai.vault.domain.bo;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.Data;

@Data
public class VaultPublishAssetUploadBo {

    @NotBlank(message = "relPath 不能为空")
    @Size(max = 1024, message = "relPath 最长 1024 字符")
    private String relPath;

    @Size(max = 80, message = "contentHash 最长 80 字符")
    private String contentHash;

    @Size(max = 128, message = "mimeType 最长 128 字符")
    private String mimeType;

    /**
     * 附件 Base64 内容；当客户端已通过 /vault/v1/publish/assets/presign + commit 完成 OSS 直传时可省略，
     * 服务端按 (ownerType, ownerId, relPath, contentHash) 保留已落库的 OSS 资产。
     */
    private String contentBase64;
}
