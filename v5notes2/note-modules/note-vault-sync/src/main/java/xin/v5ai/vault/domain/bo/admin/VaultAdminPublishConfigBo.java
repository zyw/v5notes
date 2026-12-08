package xin.v5ai.vault.domain.bo.admin;

import jakarta.validation.constraints.NotNull;
import lombok.Data;

/**
 * 管理端更新 Vault 发布与分享开关参数。
 */
@Data
public class VaultAdminPublishConfigBo {

    @NotNull(message = "shareEnabled 不能为空")
    private Boolean shareEnabled;

    @NotNull(message = "sitePublishEnabled 不能为空")
    private Boolean sitePublishEnabled;

    @NotNull(message = "blockPublicReadWhenDisabled 不能为空")
    private Boolean blockPublicReadWhenDisabled;

    private Boolean reviewEnabled;

    private String reviewNotifyAdminEmail;

    private String adminBaseUrl;

    private String allowedAssetMimes;

    private Boolean sensitiveWordEnabled;

    private String disclaimerZh;

    private String disclaimerEn;
}
