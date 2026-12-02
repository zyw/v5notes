package xin.v5ai.vault.domain.vo;

import lombok.Data;

@Data
public class VaultPublicAssetVo {

    private String relPath;

    private String contentHash;

    private String mimeType;

    private Long sizeBytes;

    private String url;
}
