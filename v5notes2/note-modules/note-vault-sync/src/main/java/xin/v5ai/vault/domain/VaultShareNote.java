package xin.v5ai.vault.domain;

import com.baomidou.mybatisplus.annotation.FieldStrategy;
import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.io.Serial;
import java.io.Serializable;
import java.util.Date;

@Data
@TableName("vault_share_note")
public class VaultShareNote implements Serializable {

    @Serial
    private static final long serialVersionUID = 1L;

    @TableId(value = "id", type = IdType.ASSIGN_ID)
    private Long id;

    private Long userId;

    private Long vaultId;

    private String localVaultKey;

    private String vaultName;

    private String sourcePath;

    private String title;

    private String shareToken;

    private String contentHash;

    private String content;

    private Long sizeBytes;

    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private String passwordHash;

    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private Date expiresAt;

    /** 1 = active, 0 = revoked. */
    private String status;

    /** approved / pending / rejected */
    private String reviewStatus;

    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private String reviewRemark;

    private Date submittedAt;

    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private Long reviewedBy;

    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private Date reviewedAt;

    private Long viewCount;

    private Date lastSyncedAt;

    private Date createTime;

    private Date updateTime;
}
