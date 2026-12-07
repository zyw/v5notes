package xin.v5ai.vault.domain.vo.admin;

import lombok.Data;

import java.util.Date;

/**
 * 管理端统一审批列表项（涵盖单篇分享与官方站点）。
 */
@Data
public class VaultAdminReviewItemVo {

    /** share / site */
    private String ownerType;

    /** shareId 或 siteId */
    private String ownerId;

    private String userId;

    private String userName;

    private String nickName;

    private String title;

    /** 单篇分享为 sourcePath，站点为 slug */
    private String targetRef;

    /** 仅站点有值：public / unlisted / private */
    private String visibility;

    private String publicUrl;

    /** pending / approved / rejected */
    private String reviewStatus;

    private String reviewRemark;

    private Date submittedAt;

    private Date reviewedAt;

    private int publishedCount;

    private long sizeBytes;

    private long assetCount;
}
