package xin.v5ai.vault.domain.vo;

import lombok.Data;

import java.util.Date;

@Data
public class VaultPublishReleaseVo {

    private String releaseId;

    private Integer versionNo;

    private String summary;

    private Integer publishedCount;

    private Long totalBytes;

    private Date createTime;
}
