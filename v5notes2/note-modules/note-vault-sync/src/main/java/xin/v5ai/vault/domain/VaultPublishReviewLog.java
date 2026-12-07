package xin.v5ai.vault.domain;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.io.Serial;
import java.io.Serializable;
import java.util.Date;

/**
 * Vault 发布审批审计日志实体。
 */
@Data
@TableName("vault_publish_review_log")
public class VaultPublishReviewLog implements Serializable {

    @Serial
    private static final long serialVersionUID = 1L;

    @TableId(value = "id", type = IdType.ASSIGN_ID)
    private Long id;

    /** share / site */
    private String ownerType;

    private Long ownerId;

    /** submit / approve / reject */
    private String action;

    private Long operatorId;

    private String remark;

    private Date createTime;
}
