package xin.v5ai.vault.domain.vo.admin;

import lombok.Data;

import java.util.Date;

/**
 * 管理端内容举报列表项。
 */
@Data
public class VaultAdminReportVo {

    private String reportId;

    /** share / site */
    private String ownerType;

    private String ownerId;

    private String pagePath;

    private String targetTitle;

    private String targetRef;

    private String publicUrl;

    private String authorUserId;

    private String authorUserName;

    private String authorNickName;

    private boolean authorPublishBanned;

    private String reasonType;

    private String description;

    private String reporterIp;

    /** pending / resolved / ignored */
    private String status;

    private String handleAction;

    private String handleRemark;

    private Date handledAt;

    private Date createTime;
}
