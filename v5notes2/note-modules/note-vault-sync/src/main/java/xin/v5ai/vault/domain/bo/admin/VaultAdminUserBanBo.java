package xin.v5ai.vault.domain.bo.admin;

import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import lombok.Data;

import java.util.Date;

/**
 * 管理端用户发布权限封禁/解封请求体。
 */
@Data
public class VaultAdminUserBanBo {

    @NotNull(message = "banned 不能为空")
    private Boolean banned;

    @Size(max = 255, message = "封禁原因不能超过 255 字")
    private String reason;

    /** 封禁截止时间（为空表示永久封禁） */
    private Date banUntil;

    /** 封禁时是否同时下线该用户所有存量公开分享与站点 */
    private Boolean takedownExisting;
}
