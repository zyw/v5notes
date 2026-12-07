package xin.v5ai.vault.domain.vo;

import lombok.Data;

import java.util.Date;

@Data
public class VaultShareVo {

    private String shareId;

    private String vaultId;

    private String localVaultKey;

    private String vaultName;

    private String sourcePath;

    private String title;

    private String shareToken;

    private String shareUrl;

    private String contentHash;

    private Long sizeBytes;

    private Boolean hasPassword;

    private Date expiresAt;

    private Boolean expired;

    private Long viewCount;

    private Date lastSyncedAt;

    private Date createTime;

    private String reviewStatus;

    private String reviewRemark;

    private Date reviewedAt;
}
