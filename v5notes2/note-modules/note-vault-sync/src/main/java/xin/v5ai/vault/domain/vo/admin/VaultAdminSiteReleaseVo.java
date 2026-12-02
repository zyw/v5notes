package xin.v5ai.vault.domain.vo.admin;

import lombok.Data;

import java.util.Date;

/**
 * 管理端站点发布历史版本项。
 */
@Data
public class VaultAdminSiteReleaseVo {

    private String releaseId;

    private String siteId;

    private int versionNo;

    private String summary;

    private int publishedCount;

    private long totalBytes;

    private Date createTime;
}
