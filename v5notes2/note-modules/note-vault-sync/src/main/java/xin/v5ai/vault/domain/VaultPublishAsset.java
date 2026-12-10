package xin.v5ai.vault.domain;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.io.Serial;
import java.io.Serializable;
import java.util.Date;

@Data
@TableName("vault_publish_asset")
public class VaultPublishAsset implements Serializable {

    @Serial
    private static final long serialVersionUID = 1L;

    public static final String BACKEND_DB = "db";
    public static final String BACKEND_OSS = "oss";

    public static final String BUCKET_PRIVATE = "private";
    public static final String BUCKET_PUBLIC = "public";

    @TableId(value = "id", type = IdType.ASSIGN_ID)
    private Long id;

    /** share / site */
    private String ownerType;

    private Long ownerId;

    private String relPath;

    private String contentHash;

    private String mimeType;

    private Long sizeBytes;

    /** db / oss */
    private String storageBackend;

    /** OSS 存储配置 ID（storage_backend=oss 时非空） */
    private Long configId;

    /** OSS 对象键 */
    private String storageKey;

    /** private / public */
    private String visibilityBucket;

    /** CDN 完整 URL（仅 public 桶且配置了 CDN 域名时非空） */
    private String cdnUrl;

    @TableField(select = false)
    private byte[] content;

    private Date createTime;
}
