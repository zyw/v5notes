package xin.v5ai.vault.domain.vo.admin;

import lombok.Data;

import java.util.Date;

/**
 * 管理端站点已发布页面清单项。
 */
@Data
public class VaultAdminSitePageVo {

    private String pageId;

    private String siteId;

    private String relPath;

    private String permalink;

    private String title;

    private String contentHash;

    private long sizeBytes;

    private int sortOrder;

    private Date publishedAt;

    private Date updateTime;
}
