package xin.v5ai.vault.domain;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.io.Serializable;
import java.util.Date;

/**
 * 附件对象存储直传待确认记录（设计 docs/vault-oss-direct-cdn-design.md）。
 *
 * <p>用于追踪客户端申请预签名 PUT 但尚未 commit 的对象，既在 commit 时校验归属与元数据，
 * 也作为孤儿对象定时 GC 的依据。</p>
 */
@Data
@TableName("vault_asset_upload_pending")
public class VaultAssetUploadPending implements Serializable {

    private static final long serialVersionUID = 1L;

    public static final String SCOPE_SYNC = "sync";
    public static final String SCOPE_PUBLISH = "publish";

    public static final String STATUS_PENDING = "pending";
    public static final String STATUS_COMMITTED = "committed";
    public static final String STATUS_EXPIRED = "expired";
    public static final String STATUS_ABORTED = "aborted";

    @TableId(type = IdType.INPUT)
    private String uploadId;

    private Long userId;

    private Long vaultId;

    private String scope;

    private String ownerType;

    private Long ownerId;

    private String relPath;

    private String sha256;

    private Long sizeBytes;

    private String mimeType;

    private Long configId;

    private String storageKey;

    private String visibilityBucket;

    private String status;

    private Date expiresAt;

    private Date createTime;
}
