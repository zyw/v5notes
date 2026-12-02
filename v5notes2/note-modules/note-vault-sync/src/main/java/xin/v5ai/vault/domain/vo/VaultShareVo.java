package xin.v5ai.vault.domain.vo;

import lombok.Data;

import java.util.Date;

@Data
public class VaultShareVo {

    private String shareId;

    private String vaultId;

    private String localVaultKey;

    private String sourcePath;

    private String title;

    private String shareToken;

    private String shareUrl;

    private String contentHash;

    private Long sizeBytes;

    private Boolean hasPassword;

    private Date expiresAt;

    private Long viewCount;

    private Date lastSyncedAt;
}
