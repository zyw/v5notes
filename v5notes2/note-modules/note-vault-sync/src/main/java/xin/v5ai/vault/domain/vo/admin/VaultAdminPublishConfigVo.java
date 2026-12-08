package xin.v5ai.vault.domain.vo.admin;

import lombok.Data;

/**
 * 管理端发布与分享全局开关及汇总指标。
 */
@Data
public class VaultAdminPublishConfigVo {

    private boolean shareEnabled;

    private boolean sitePublishEnabled;

    private boolean blockPublicReadWhenDisabled;

    private boolean reviewEnabled;

    private String reviewNotifyAdminEmail;

    private String adminBaseUrl;

    private String allowedAssetMimes;

    private boolean sensitiveWordEnabled;

    private String disclaimerZh;

    private String disclaimerEn;

    private long pendingReviewCount;

    private long pendingReportCount;

    private long activeShareCount;

    private long revokedShareCount;

    private long siteCount;

    private long publicSiteCount;

    private long totalPublishedPages;

    private long totalShareViews;

    private long totalSiteViews;

    private long totalBytes;
}
