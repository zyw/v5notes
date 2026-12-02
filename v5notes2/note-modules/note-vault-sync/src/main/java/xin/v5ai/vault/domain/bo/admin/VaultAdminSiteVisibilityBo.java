package xin.v5ai.vault.domain.bo.admin;

import jakarta.validation.constraints.NotBlank;
import lombok.Data;

/**
 * 管理端调整站点可见性参数。
 */
@Data
public class VaultAdminSiteVisibilityBo {

    @NotBlank(message = "visibility 不能为空")
    private String visibility;
}
