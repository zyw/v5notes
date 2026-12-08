package xin.v5ai.vault.domain;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.io.Serial;
import java.io.Serializable;
import java.util.Date;

/**
 * Vault 发布敏感词库实体。
 */
@Data
@TableName("vault_sensitive_word")
public class VaultSensitiveWord implements Serializable {

    @Serial
    private static final long serialVersionUID = 1L;

    @TableId(value = "id", type = IdType.ASSIGN_ID)
    private Long id;

    private String word;

    /** block=直接拦截 / review=强制转人工审批 */
    private String action;

    /** illegal / porn / scam / abuse / general */
    private String category;

    /** 1启用 / 0停用 */
    private String enabled;

    private String remark;

    private Date createTime;

    private Date updateTime;
}
