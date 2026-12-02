package xin.v5ai.vault.domain.vo;

import lombok.Data;

import java.util.Date;
import java.util.List;

@Data
public class VaultPublishSiteVo {

    private String siteId;

    private String vaultId;

    private String localVaultKey;

    private String slug;

    private String title;

    private String description;

    private String visibility;

    private Boolean hasPassword;

    private String homePath;

    private Integer publishedCount;

    private Long totalBytes;

    private Date lastPublishAt;

    private String publicUrl;

    private List<VaultPublishPageMetaVo> pages;
}
