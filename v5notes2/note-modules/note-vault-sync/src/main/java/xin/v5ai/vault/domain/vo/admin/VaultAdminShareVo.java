package xin.v5ai.vault.domain.vo.admin;

import lombok.Data;

import java.util.Date;

/**
 * 管理端单篇分享列表项。
 */
@Data
public class VaultAdminShareVo {

    private String shareId;

    private String userId;

    private String userName;

    private String nickName;

    private boolean userPublishBanned;

    private String vaultId;

    private String vaultName;

    private String localVaultKey;

    private String sourcePath;

    private String title;

    private String shareToken;

    private String shareUrl;

    private long sizeBytes;

    private boolean hasPassword;

    private Date expiresAt;

    private boolean expired;

    private String status;

    private String reviewStatus;

    private String reviewRemark;

    private Date submittedAt;

    private Date reviewedAt;

    private long viewCount;

    private long assetCount;

    private Date lastSyncedAt;

    private Date createTime;

    private Date updateTime;
}
