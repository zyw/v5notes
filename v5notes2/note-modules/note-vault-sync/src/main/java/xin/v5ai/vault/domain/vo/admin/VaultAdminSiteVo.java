package xin.v5ai.vault.domain.vo.admin;

import lombok.Data;

import java.util.Date;

/**
 * 管理端官方发布站点列表与详情项。
 */
@Data
public class VaultAdminSiteVo {

    private String siteId;

    private String userId;

    private String userName;

    private String nickName;

    private boolean userPublishBanned;

    private String vaultId;

    private String vaultName;

    private String localVaultKey;

    private String slug;

    private String publicUrl;

    private String title;

    private String description;

    private String visibility;

    private String reviewStatus;

    private String reviewRemark;

    private Date submittedAt;

    private Date reviewedAt;

    private boolean hasPassword;

    private String homePath;

    private int publishedCount;

    private long totalBytes;

    private long assetCount;

    private long totalViews;

    private String customDomain;

    private boolean domainVerified;

    private Date domainVerifiedAt;

    private Date lastPublishAt;

    private Date createTime;

    private Date updateTime;
}
