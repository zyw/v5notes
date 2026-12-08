package xin.v5ai.vault.domain;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.io.Serial;
import java.io.Serializable;
import java.util.Date;

/**
 * Vault 公开内容举报记录实体。
 */
@Data
@TableName("vault_publish_report")
public class VaultPublishReport implements Serializable {

    @Serial
    private static final long serialVersionUID = 1L;

    @TableId(value = "id", type = IdType.ASSIGN_ID)
    private Long id;

    /** share / site */
    private String ownerType;

    private Long ownerId;

    private String pagePath;

    /** illegal / porn / scam / copyright / other */
    private String reasonType;

    private String description;

    private String reporterIp;

    /** pending / resolved / ignored */
    private String status;

    /** ignore / takedown / takedown_and_ban */
    private String handleAction;

    private String handleRemark;

    private Long handledBy;

    private Date handledAt;

    private Date createTime;
}
