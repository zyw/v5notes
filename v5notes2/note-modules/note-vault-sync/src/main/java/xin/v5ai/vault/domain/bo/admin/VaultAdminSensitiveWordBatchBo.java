package xin.v5ai.vault.domain.bo.admin;

import jakarta.validation.constraints.NotBlank;
import lombok.Data;

/**
 * 管理端批量导入敏感词请求体。
 */
@Data
public class VaultAdminSensitiveWordBatchBo {

    /** 换行或逗号分隔的敏感词文本 */
    @NotBlank(message = "导入内容不能为空")
    private String wordsText;

    /** block / review */
    private String action;

    /** illegal / porn / scam / abuse / general */
    private String category;
}
