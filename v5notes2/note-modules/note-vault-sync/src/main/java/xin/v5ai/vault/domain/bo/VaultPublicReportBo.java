package xin.v5ai.vault.domain.bo;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.Data;

/**
 * 公开阅读端匿名举报请求体。
 */
@Data
public class VaultPublicReportBo {

    /** share / site */
    @NotBlank(message = "ownerType 不能为空")
    private String ownerType;

    /** 单篇分享的 shareToken 或站点的 slug */
    @NotBlank(message = "targetKey 不能为空")
    @Size(max = 128, message = "targetKey 长度无效")
    private String targetKey;

    /** 站点内具体页面路径（可选） */
    @Size(max = 1024, message = "pagePath 长度不能超过 1024")
    private String pagePath;

    /** illegal / porn / scam / copyright / other */
    @NotBlank(message = "请选择举报原因")
    private String reasonType;

    @Size(max = 1000, message = "补充说明不能超过 1000 字")
    private String description;
}
