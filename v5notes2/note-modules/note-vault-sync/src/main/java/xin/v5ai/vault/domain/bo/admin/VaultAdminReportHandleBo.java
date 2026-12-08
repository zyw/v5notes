package xin.v5ai.vault.domain.bo.admin;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.Data;

/**
 * 管理端处置内容举报请求体。
 */
@Data
public class VaultAdminReportHandleBo {

    /** ignore / takedown / takedown_and_ban */
    @NotBlank(message = "action 不能为空")
    private String action;

    @Size(max = 500, message = "处理备注不能超过 500 字")
    private String remark;

    @Size(max = 255, message = "封禁原因不能超过 255 字")
    private String banReason;

    /** 封禁作者时是否同步下线其所有存量公开分享与站点 */
    private Boolean takedownAllOfUser;
}
