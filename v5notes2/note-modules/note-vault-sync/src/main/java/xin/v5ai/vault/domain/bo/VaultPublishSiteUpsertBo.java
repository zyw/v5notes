package xin.v5ai.vault.domain.bo;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.Data;

@Data
public class VaultPublishSiteUpsertBo {

    private String vaultId;

    @NotBlank(message = "localVaultKey 不能为空")
    @Size(max = 128, message = "localVaultKey 最长 128 字符")
    private String localVaultKey;

    @NotBlank(message = "slug 不能为空")
    @Size(min = 3, max = 64, message = "slug 长度需在 3~64 字符之间")
    private String slug;

    @NotBlank(message = "title 不能为空")
    @Size(max = 100, message = "站点标题最长 100 字符")
    private String title;

    @Size(max = 300, message = "站点简介最长 300 字符")
    private String description;

    /** private | unlisted | public */
    private String visibility;

    /** keep | set | clear */
    private String passwordAction;

    @Size(max = 64, message = "密码最长 64 字符")
    private String password;

    @Size(max = 1024, message = "homePath 最长 1024 字符")
    private String homePath;
}
