package xin.v5ai.vault.domain.vo;

import lombok.Data;

import java.util.Date;

@Data
public class VaultPublicSearchHitVo {

    private String relPath;

    private String permalink;

    private String title;

    private String matchType;

    private String heading;

    private String snippet;

    private Integer matchCount;

    private Date publishedAt;
}
