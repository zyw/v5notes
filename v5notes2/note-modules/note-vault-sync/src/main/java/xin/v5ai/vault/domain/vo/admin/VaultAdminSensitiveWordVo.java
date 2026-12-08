package xin.v5ai.vault.domain.vo.admin;

import lombok.Data;

import java.util.Date;

/**
 * 管理端敏感词列表项。
 */
@Data
public class VaultAdminSensitiveWordVo {

    private String wordId;

    private String word;

    /** block / review */
    private String action;

    /** illegal / porn / scam / abuse / general */
    private String category;

    private boolean enabled;

    private String remark;

    private Date createTime;

    private Date updateTime;
}
