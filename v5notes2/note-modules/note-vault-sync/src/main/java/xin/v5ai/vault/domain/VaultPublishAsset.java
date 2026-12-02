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

    @TableId(value = "id", type = IdType.ASSIGN_ID)
    private Long id;

    /** share / site */
    private String ownerType;

    private Long ownerId;

    private String relPath;

    private String contentHash;

    private String mimeType;

    private Long sizeBytes;

    @TableField(select = false)
    private byte[] content;

    private Date createTime;
}
