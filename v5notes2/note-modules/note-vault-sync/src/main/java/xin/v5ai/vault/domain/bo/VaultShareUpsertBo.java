package xin.v5ai.vault.domain.bo;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import lombok.Data;

import java.util.List;

@Data
public class VaultShareUpsertBo {

    private String vaultId;

    @NotBlank(message = "localVaultKey 不能为空")
    @Size(max = 128, message = "localVaultKey 最长 128 字符")
    private String localVaultKey;

    @Size(max = 128, message = "vaultName 最长 128 字符")
    private String vaultName;

    @NotBlank(message = "sourcePath 不能为空")
    @Size(max = 1024, message = "sourcePath 最长 1024 字符")
    private String sourcePath;

    @NotBlank(message = "title 不能为空")
    @Size(max = 255, message = "title 最长 255 字符")
    private String title;

    @NotNull(message = "content 不能为空")
    private String content;

    /** keep | set | clear */
    private String passwordAction;

    @Size(max = 64, message = "密码最长 64 字符")
    private String password;

    /** 7d | 30d | never */
    private String expiresIn;

    @Valid
    private List<VaultPublishAssetUploadBo> assets;
}
