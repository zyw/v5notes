package xin.v5ai.vault.domain.vo.admin;

import lombok.Data;

import java.util.Date;

/**
 * 管理端发布关联附件元数据。
 */
@Data
public class VaultAdminPublishAssetVo {

    private String assetId;

    private String ownerType;

    private String ownerId;

    private String relPath;

    private String contentHash;

    private String mimeType;

    private long sizeBytes;

    private Date createTime;
}
