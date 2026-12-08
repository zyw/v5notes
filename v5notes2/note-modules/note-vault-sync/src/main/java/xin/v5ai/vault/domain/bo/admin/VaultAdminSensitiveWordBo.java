package xin.v5ai.vault.domain.bo.admin;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.Data;

/**
 * 管理端新增/编辑单条敏感词请求体。
 */
@Data
public class VaultAdminSensitiveWordBo {

    @NotBlank(message = "敏感词不能为空")
    @Size(max = 128, message = "敏感词长度不能超过 128")
    private String word;

    /** block / review */
    private String action;

    /** illegal / porn / scam / abuse / general */
    private String category;

    /** true / false */
    private Boolean enabled;

    @Size(max = 255, message = "备注长度不能超过 255")
    private String remark;
}
