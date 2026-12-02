package xin.v5ai.vault.domain.vo;

import lombok.Data;

import java.util.Date;

@Data
public class VaultPublishPageMetaVo {

    private String pageId;

    private String relPath;

    private String permalink;

    private String title;

    private String contentHash;

    private Long sizeBytes;

    private Integer sortOrder;

    private Date publishedAt;
}
