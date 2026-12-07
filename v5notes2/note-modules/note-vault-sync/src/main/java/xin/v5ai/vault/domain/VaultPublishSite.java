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
@TableName("vault_publish_site")
public class VaultPublishSite implements Serializable {

    @Serial
    private static final long serialVersionUID = 1L;

    @TableId(value = "id", type = IdType.ASSIGN_ID)
    private Long id;

    private Long userId;

    private Long vaultId;

    private String localVaultKey;

    private String slug;

    private String title;

    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private String description;

    /** private / unlisted / public */
    private String visibility;

    /** approved / pending / rejected */
    private String reviewStatus;

    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private String reviewRemark;

    private Date submittedAt;

    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private Long reviewedBy;

    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private Date reviewedAt;

    /** 不公开链接（unlisted）随机访问密钥 */
    private String accessKey;

    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private String passwordHash;

    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private String homePath;

    private Integer publishedCount;

    private Long totalBytes;

    private Date lastPublishAt;

    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private String customDomain;

    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private String domainVerifyToken;

    private Boolean domainVerified;

    @TableField(updateStrategy = FieldStrategy.ALWAYS)
    private Date domainVerifiedAt;

    /** 删除站点时执行物理删除以释放 slug/localVaultKey/customDomain 唯一约束，保留字段兼容历史查询。 */
    private String delFlag;

    private Date createTime;

    private Date updateTime;
}
