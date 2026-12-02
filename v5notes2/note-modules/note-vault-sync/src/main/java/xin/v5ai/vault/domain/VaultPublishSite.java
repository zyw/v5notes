package xin.v5ai.vault.domain;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableLogic;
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

    private String description;

    /** private / unlisted / public */
    private String visibility;

    private String passwordHash;

    private String homePath;

    private Integer publishedCount;

    private Long totalBytes;

    private Date lastPublishAt;

    private String customDomain;

    private String domainVerifyToken;

    private Boolean domainVerified;

    private Date domainVerifiedAt;

    @TableLogic
    private String delFlag;

    private Date createTime;

    private Date updateTime;
}
