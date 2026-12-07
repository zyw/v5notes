package xin.v5ai.vault.domain.vo;

import lombok.Data;

import java.util.Date;
import java.util.List;

@Data
public class VaultSitePublishResultVo {

    private String siteId;

    private Integer publishedCount;

    private Integer removedCount;

    private Long totalBytes;

    private String publicUrl;

    private Date lastPublishAt;

    private String reviewStatus;

    private String reviewRemark;

    private List<VaultPublishPageMetaVo> pages;
}
