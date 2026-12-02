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

    @NotBlank(message = "contentBase64 不能为空")
    private String contentBase64;
}
