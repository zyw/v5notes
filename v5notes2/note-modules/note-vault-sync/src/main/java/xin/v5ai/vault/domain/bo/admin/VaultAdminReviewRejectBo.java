package xin.v5ai.vault.domain.bo.admin;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.Data;

/**
 * 管理端审批驳回请求体。
 */
@Data
public class VaultAdminReviewRejectBo {

    @NotBlank(message = "驳回原因不能为空")
    @Size(max = 500, message = "驳回原因不能超过 500 字")
    private String reason;
}
