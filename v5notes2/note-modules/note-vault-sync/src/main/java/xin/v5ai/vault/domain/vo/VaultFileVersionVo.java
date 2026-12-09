package xin.v5ai.vault.domain.vo;

import lombok.Data;

import java.util.Date;

/**
 * Historical version metadata for note/config files (design §8.3).
 */
@Data
public class VaultFileVersionVo {

    private String fileId;

    private long rev;

    private String contentHash;

    private long size;

    private Date capturedAt;
}
