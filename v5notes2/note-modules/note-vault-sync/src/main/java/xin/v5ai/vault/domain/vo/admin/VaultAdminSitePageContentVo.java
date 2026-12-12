package xin.v5ai.vault.domain.vo.admin;

import lombok.Data;

import java.util.List;

/**
 * 管理端站点页面只读正文快照。
 */
@Data
public class VaultAdminSitePageContentVo {

    private String pageId;

    private String siteId;

    private String relPath;

    private String permalink;

    private String title;

    private String contentHash;

    private long sizeBytes;

    private String content;

    private List<VaultAdminPublishAssetVo> assets;
}
