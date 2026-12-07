package xin.v5ai.vault.domain.vo.admin;

import lombok.Data;

import java.util.List;

/**
 * 管理端单篇分享只读正文快照与关联附件。
 */
@Data
public class VaultAdminShareContentVo {

    private String shareId;

    private String title;

    private String sourcePath;

    private String shareToken;

    private String contentHash;

    private long sizeBytes;

    private String content;

    private String reviewStatus;

    private String reviewRemark;

    private java.util.Date submittedAt;

    private java.util.Date reviewedAt;

    private List<VaultAdminPublishAssetVo> assets;
}
