package xin.v5ai.vault.domain.vo;

import lombok.Data;

import java.util.List;

@Data
public class VaultPublicSiteVo {

    private Boolean locked;

    private String slug;

    private String title;

    private String description;

    private String visibility;

    private String homePath;

    private List<VaultPublishPageMetaVo> pages;

    private VaultPublicPageVo homePage;

    private List<VaultPublicAssetVo> assets;

    private String disclaimerZh;

    private String disclaimerEn;
}
