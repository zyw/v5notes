package xin.v5ai.vault.domain.vo;

import lombok.Data;

import java.util.Date;

@Data
public class VaultPublicPageVo {

    private String relPath;

    private String permalink;

    private String title;

    private String content;

    private Date publishedAt;
}
